// Cruce en los dos eventos contra la DB (fake-indexeddb): pago-primero y venta-primero.
import { describe, it, expect, beforeEach } from 'vitest'
import { db } from '../db/database'
import type { Venta } from '../db/schema'
import { PAQUETE_NEQUI } from '../lib/pagos/parser'
import {
  asignarPagoAVenta,
  cruzarVentaNueva,
  ingresarNotificacion,
  obtenerCandidatasDePago,
  registrarPagoRecibido,
} from './usePagosRecibidos'

const T = new Date('2026-12-05T10:30:00')
const seg = (n: number) => n * 1000
const min = (n: number) => n * 60_000
const en = (ms: number) => new Date(T.getTime() + ms)

const notifNequi = (montoTexto: string) => ({
  paquete: PAQUETE_NEQUI,
  titulo: 'Te enviaron plata por Bre-B',
  texto: `Te enviaron $${montoTexto}. Entra a tu app y revisa tu saldo.`,
})

/** Guarda una venta a transferencia esperando pago (como ModalCobro) y devuelve su id. */
async function guardarVenta(creadaEn: Date, total = 10000, parcial: Partial<Venta> = {}): Promise<number> {
  return (await db.ventas.add({
    sesionCajaId: 1, subtotal: total, descuento: 0, total, tipoPago: 'transferencia',
    estado: 'completada', estadoPago: 'pendiente_verificacion', notas: 'Nequi', creadaEn, ...parcial,
  })) as number
}

/** Un pago que llegó sin venta (quedó sin cruzar). */
function pagoPrevio(recibidoEn: Date, monto = 10000): Promise<number> {
  return registrarPagoRecibido({ fuente: 'nequi', monto, textoOriginal: 'Te enviaron', recibidoEn, sesionCajaId: 1 })
}

async function configurar(parcial: { avisoPagosActivo?: boolean; ventanaCruceMin?: number }) {
  await db.configTienda.put({
    id: 1, nombreTienda: 'Tienda de prueba', monedaSimbol: '$', impuestoIVA: 0,
    permitirStockNegativo: true, limiteFiadoPorDefecto: 0, ...parcial,
  })
}

const estadoVenta = async (id: number) => (await db.ventas.get(id))?.estadoPago
const pagoDe = (id: number) => db.pagosRecibidos.get(id)

beforeEach(async () => {
  await Promise.all([db.ventas.clear(), db.pagosRecibidos.clear(), db.sesionCaja.clear(), db.configTienda.clear()])
  await db.sesionCaja.add({ id: 1, montoApertura: 0, totalVentas: 0, totalEfectivo: 0, totalFiado: 0, totalGastos: 0, abiertaEn: en(-min(120)), estado: 'abierta' })
})

describe('aviso APAGADO — guardar una venta no cambia nada', () => {
  it.each([
    ['sin config guardada', null],
    ['avisoPagosActivo false', { avisoPagosActivo: false }],
  ])('%s → aviso_apagado; el pago sigue sin cruzar y la venta esperando', async (_c, cfg) => {
    if (cfg) await configurar(cfg)
    const pagoId = await pagoPrevio(en(-min(2)))
    const ventaId = await guardarVenta(T)
    expect(await cruzarVentaNueva(ventaId)).toEqual({ tipo: 'aviso_apagado' })
    expect((await pagoDe(pagoId))?.estado).toBe('sin_cruzar')
    expect(await estadoVenta(ventaId)).toBe('pendiente_verificacion')
  })
})

describe('aviso ENCENDIDO', () => {
  beforeEach(() => configurar({ avisoPagosActivo: true }))

  describe('los dos órdenes', () => {
    it('venta primero, luego el pago → cruza al llegar el pago (sentido a)', async () => {
      const ventaId = await guardarVenta(en(-min(3)))
      expect(await cruzarVentaNueva(ventaId)).toMatchObject({ tipo: 'sin_coincidencia', ventaId })
      const r = await ingresarNotificacion(notifNequi('10.000'), T)
      expect(r).toMatchObject({ tipo: 'cruzado', ventaId, monto: 10000 })
      expect(await estadoVenta(ventaId)).toBe('verificado')
    })

    it('pago primero, luego la venta → cruza al guardar la venta (sentido b)', async () => {
      const r1 = await ingresarNotificacion(notifNequi('10.000'), T)
      expect(r1).toMatchObject({ tipo: 'sin_cruzar' })
      const pagoId = (r1 as { pagoId: number }).pagoId
      const ventaId = await guardarVenta(en(min(3)))
      expect(await cruzarVentaNueva(ventaId)).toEqual({ tipo: 'cruzado', pagoId, ventaId, monto: 10000 })
      expect(await pagoDe(pagoId)).toMatchObject({ estado: 'cruzado', ventaId })
      expect(await estadoVenta(ventaId)).toBe('verificado')
    })
  })

  describe('ventana en el sentido (b): el pago no puede ser más viejo que la ventana', () => {
    it.each([
      ['exactamente 10 min antes de la venta', min(10), 'cruzado'],
      ['10 min − 1 s antes', min(10) - seg(1), 'cruzado'],
      ['10 min + 1 s antes', min(10) + seg(1), 'sin_coincidencia'],
    ])('pago %s → %s', async (_c, distancia, esperado) => {
      await pagoPrevio(en(-(distancia as number)))
      const ventaId = await guardarVenta(T)
      expect((await cruzarVentaNueva(ventaId)).tipo).toBe(esperado)
    })

    it.each([5, 60])('con ventana de %i min: límite exacto cruza, 1 s más no', async (v) => {
      await configurar({ avisoPagosActivo: true, ventanaCruceMin: v })
      await pagoPrevio(en(-min(v) - seg(1)))
      const fuera = await guardarVenta(T)
      expect((await cruzarVentaNueva(fuera)).tipo).toBe('sin_coincidencia')
      await db.pagosRecibidos.clear()
      await pagoPrevio(en(-min(v)))
      const dentro = await guardarVenta(T)
      // "fuera" también está cerca de ese pago (misma hora): es rival → empate, nadie cruza solo
      expect((await cruzarVentaNueva(dentro)).tipo).toBe('empate')
      await db.ventas.delete(fuera)
      expect((await cruzarVentaNueva(dentro)).tipo).toBe('cruzado')
    })

    it('un pago posterior a la venta no lo toma el sentido (b) (lo cruza el a)', async () => {
      await pagoPrevio(en(seg(1)))
      const ventaId = await guardarVenta(T)
      expect((await cruzarVentaNueva(ventaId)).tipo).toBe('sin_coincidencia')
    })
  })

  describe('ventana en el sentido (a): ±1 s', () => {
    it('venta 10 min − 1 s antes del pago → cruza', async () => {
      const ventaId = await guardarVenta(en(-min(10) + seg(1)))
      expect(await ingresarNotificacion(notifNequi('10.000'), T)).toMatchObject({ tipo: 'cruzado', ventaId })
    })
  })

  describe('empates', () => {
    it('sentido (b): dos pagos sin cruzar del mismo monto → empate, no cruza; el encargado elige', async () => {
      const p1 = await pagoPrevio(en(-min(4)))
      const p2 = await pagoPrevio(en(-min(2)))
      const ventaId = await guardarVenta(T)
      expect(await cruzarVentaNueva(ventaId)).toEqual({ tipo: 'empate', ventaId, pagoIds: [p2, p1], monto: 10000 })
      expect(await estadoVenta(ventaId)).toBe('pendiente_verificacion')
      // En el panel, cada pago ofrece esa venta para elegir
      expect((await obtenerCandidatasDePago(p1)).map((v) => v.id)).toEqual([ventaId])
      await asignarPagoAVenta(p1, ventaId)
      expect(await estadoVenta(ventaId)).toBe('verificado')
      expect((await pagoDe(p2))?.estado).toBe('sin_cruzar')
    })

    it('sentido (b): un solo pago pero otra venta esperando también le sirve → empate', async () => {
      const p = await pagoPrevio(en(-min(3)))
      const v1 = await guardarVenta(en(-min(1))) // guardada sin cruce (p. ej. con el aviso apagado)
      const v2 = await guardarVenta(T)
      expect(await cruzarVentaNueva(v2)).toEqual({ tipo: 'empate', ventaId: v2, pagoIds: [p], monto: 10000 })
      expect((await pagoDe(p))?.estado).toBe('sin_cruzar')
      // El panel ofrece elegir entre las dos (ventas posteriores al pago incluidas)
      expect((await obtenerCandidatasDePago(p)).map((v) => v.id)).toEqual([v2, v1])
    })

    it('sentido (a): una sola venta pero otro pago sin cruzar llegó antes de ella → empate', async () => {
      const previo = await pagoPrevio(en(-min(4)))
      const ventaId = await guardarVenta(en(-min(3))) // guardada sin cruce
      const r = await ingresarNotificacion(notifNequi('10.000'), T)
      expect(r).toMatchObject({ tipo: 'empate', ventaIds: [ventaId] })
      expect(await estadoVenta(ventaId)).toBe('pendiente_verificacion')
      expect((await pagoDe(previo))?.estado).toBe('sin_cruzar')
    })

    it('sentido (a): dos ventas → empate (como antes)', async () => {
      const a = await guardarVenta(en(-min(5)))
      const b = await guardarVenta(en(-min(1)))
      expect(await ingresarNotificacion(notifNequi('10.000'), T)).toMatchObject({ tipo: 'empate', ventaIds: [b, a] })
    })
  })

  describe('sin coincidencia y casos que no aplican', () => {
    it('monto distinto (±1 peso) → la venta sigue esperando y el pago sin cruzar', async () => {
      const p1 = await pagoPrevio(en(-min(1)), 9999)
      const p2 = await pagoPrevio(en(-min(1)), 10001)
      const ventaId = await guardarVenta(T)
      expect(await cruzarVentaNueva(ventaId)).toEqual({ tipo: 'sin_coincidencia', ventaId, monto: 10000 })
      expect((await pagoDe(p1))?.estado).toBe('sin_cruzar')
      expect((await pagoDe(p2))?.estado).toBe('sin_cruzar')
    })

    it('sin pagos → sin_coincidencia', async () => {
      const ventaId = await guardarVenta(T)
      expect((await cruzarVentaNueva(ventaId)).tipo).toBe('sin_coincidencia')
    })

    it('un pago ya asignado o descartado no se vuelve a usar', async () => {
      const usado = await pagoPrevio(en(-min(2)))
      const vieja = await guardarVenta(en(-min(3)))
      await asignarPagoAVenta(usado, vieja)
      const descartado = await pagoPrevio(en(-min(1)))
      await db.pagosRecibidos.update(descartado, { estado: 'descartado' })
      const ventaId = await guardarVenta(T)
      expect((await cruzarVentaNueva(ventaId)).tipo).toBe('sin_coincidencia')
      expect(await pagoDe(usado)).toMatchObject({ estado: 'cruzado', ventaId: vieja })
    })

    it('venta ya confirmada, anulada o en efectivo → no_aplica', async () => {
      await pagoPrevio(en(-min(1)))
      const confirmada = await guardarVenta(T, 10000, { estadoPago: 'verificado' })
      const anulada = await guardarVenta(T, 10000, { estado: 'anulada' })
      const efectivo = await guardarVenta(T, 10000, { tipoPago: 'efectivo', estadoPago: undefined })
      for (const id of [confirmada, anulada, efectivo]) {
        expect(await cruzarVentaNueva(id)).toEqual({ tipo: 'no_aplica' })
      }
    })
  })

  describe('sin doble cruce con eventos casi simultáneos', () => {
    it('la misma venta procesada dos veces a la vez: un cruce y un no_aplica', async () => {
      const p = await pagoPrevio(en(-min(1)))
      const ventaId = await guardarVenta(T)
      const tipos = (await Promise.all([cruzarVentaNueva(ventaId), cruzarVentaNueva(ventaId)])).map((r) => r.tipo).sort()
      expect(tipos).toEqual(['cruzado', 'no_aplica'])
      expect(await db.pagosRecibidos.where('ventaId').equals(ventaId).count()).toBe(1)
      expect((await pagoDe(p))?.ventaId).toBe(ventaId)
    })

    it('dos ventas iguales guardadas a la vez con un solo pago previo: nadie lo toma solo', async () => {
      const p = await pagoPrevio(en(-min(1)))
      const v1 = await guardarVenta(T)
      const v2 = await guardarVenta(T)
      const r = await Promise.all([cruzarVentaNueva(v1), cruzarVentaNueva(v2)])
      expect(r.map((x) => x.tipo)).toEqual(['empate', 'empate'])
      expect((await pagoDe(p))?.estado).toBe('sin_cruzar')
    })

    it('llega un pago mientras se guarda la venta: la venta termina con un solo pago', async () => {
      const previo = await pagoPrevio(en(-min(2)))
      const ventaId = await guardarVenta(T)
      const [rb, ra] = await Promise.all([
        cruzarVentaNueva(ventaId),
        ingresarNotificacion(notifNequi('10.000'), en(seg(30))),
      ])
      // Si corre primero (b): el pago previo cruza y el nuevo queda sin cruzar.
      // Si corre primero (a): el nuevo ve el pago previo de esa venta → empate; luego (b) cruza el previo.
      expect(rb.tipo).toBe('cruzado')
      expect(['sin_cruzar', 'empate']).toContain(ra.tipo)
      expect(await db.pagosRecibidos.where('ventaId').equals(ventaId).count()).toBe(1)
      expect((await pagoDe(previo))?.ventaId).toBe(ventaId)
      expect(await estadoVenta(ventaId)).toBe('verificado')
      expect(await db.pagosRecibidos.where('estado').equals('sin_cruzar').count()).toBe(1)
    })
  })
})
