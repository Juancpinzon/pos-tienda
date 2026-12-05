// Entrada de notificaciones + cruce automático contra la DB (fake-indexeddb)
import { describe, it, expect, beforeEach } from 'vitest'
import { db } from '../db/database'
import type { Venta } from '../db/schema'
import { PAQUETE_NEQUI } from '../lib/pagos/parser'
import {
  ingresarNotificacion,
  obtenerCandidatasDePago,
  asignarPagoAVenta,
  obtenerConfigAviso,
} from './usePagosRecibidos'

const PAGO = new Date('2026-12-05T10:30:00')
const minAntes = (n: number) => new Date(PAGO.getTime() - n * 60_000)

const notifNequi = (montoTexto: string) => ({
  paquete: PAQUETE_NEQUI,
  titulo: 'Te enviaron plata por Bre-B',
  texto: `Te enviaron $${montoTexto}. Entra a tu app y revisa tu saldo.`,
})

function venta(parcial: Partial<Venta> = {}): Venta {
  return {
    sesionCajaId: 1, subtotal: 10000, descuento: 0, total: 10000,
    tipoPago: 'transferencia', estado: 'completada', estadoPago: 'pendiente_verificacion',
    notas: 'Nequi', creadaEn: minAntes(2), ...parcial,
  }
}

async function configurar(parcial: { avisoPagosActivo?: boolean; ventanaCruceMin?: number }) {
  await db.configTienda.put({
    id: 1, nombreTienda: 'Tienda de prueba', monedaSimbol: '$', impuestoIVA: 0,
    permitirStockNegativo: true, limiteFiadoPorDefecto: 0, ...parcial,
  })
}

beforeEach(async () => {
  await Promise.all([db.ventas.clear(), db.pagosRecibidos.clear(), db.sesionCaja.clear(), db.configTienda.clear()])
  await db.sesionCaja.add({ id: 1, montoApertura: 0, totalVentas: 0, totalEfectivo: 0, totalFiado: 0, totalGastos: 0, abiertaEn: minAntes(60), estado: 'abierta' })
})

describe('aviso de pagos APAGADO (default) — no cambia nada', () => {
  it.each([
    ['sin config guardada', null],
    ['avisoPagosActivo ausente', {}],
    ['avisoPagosActivo false', { avisoPagosActivo: false }],
  ])('%s → aviso_apagado, no guarda pagos y la venta sigue esperando', async (_c, cfg) => {
    if (cfg) await configurar(cfg)
    const ventaId = (await db.ventas.add(venta())) as number
    expect(await ingresarNotificacion(notifNequi('10.000'), PAGO)).toEqual({ tipo: 'aviso_apagado' })
    expect(await db.pagosRecibidos.count()).toBe(0)
    expect((await db.ventas.get(ventaId))?.estadoPago).toBe('pendiente_verificacion')
  })

  it('config por defecto: apagado y ventana de 10 min', async () => {
    expect(await obtenerConfigAviso()).toEqual({ activo: false, ventanaMin: 10, voz: false })
  })
})

describe('aviso de pagos ENCENDIDO', () => {
  beforeEach(() => configurar({ avisoPagosActivo: true }))

  it('texto que no es pago → ignorada, no guarda nada', async () => {
    expect(await ingresarNotificacion({ paquete: PAQUETE_NEQUI, texto: 'Tienes un mensaje nuevo' }, PAGO)).toEqual({ tipo: 'ignorada' })
    expect(await ingresarNotificacion({ ...notifNequi('10.000'), paquete: 'com.whatsapp' }, PAGO)).toEqual({ tipo: 'ignorada' })
    expect(await db.pagosRecibidos.count()).toBe(0)
  })

  it('una venta que coincide → cruzado y venta confirmada', async () => {
    const ventaId = (await db.ventas.add(venta())) as number
    const r = await ingresarNotificacion(notifNequi('10.000'), PAGO)
    expect(r).toMatchObject({ tipo: 'cruzado', ventaId, monto: 10000 })
    expect((await db.ventas.get(ventaId))?.estadoPago).toBe('verificado')
    const pago = await db.pagosRecibidos.get((r as { pagoId: number }).pagoId)
    expect(pago).toMatchObject({ estado: 'cruzado', ventaId, fuente: 'nequi', monto: 10000, sesionCajaId: 1 })
    expect(pago?.textoOriginal).toContain('Te enviaron $10.000')
  })

  it('dos ventas iguales → empate, ninguna se confirma sola; el encargado elige una', async () => {
    const a = (await db.ventas.add(venta({ creadaEn: minAntes(5) }))) as number
    const b = (await db.ventas.add(venta({ creadaEn: minAntes(1) }))) as number
    const r = await ingresarNotificacion(notifNequi('10.000'), PAGO)
    expect(r).toMatchObject({ tipo: 'empate', ventaIds: [b, a] }) // más reciente primero
    expect((await db.ventas.get(a))?.estadoPago).toBe('pendiente_verificacion')
    expect((await db.ventas.get(b))?.estadoPago).toBe('pendiente_verificacion')
    const pagoId = (r as { pagoId: number }).pagoId
    expect((await db.pagosRecibidos.get(pagoId))?.estado).toBe('sin_cruzar')
    expect((await obtenerCandidatasDePago(pagoId)).map((v) => v.id)).toEqual([b, a])

    await asignarPagoAVenta(pagoId, a)
    expect((await db.ventas.get(a))?.estadoPago).toBe('verificado')
    expect((await db.ventas.get(b))?.estadoPago).toBe('pendiente_verificacion')
    expect(await obtenerCandidatasDePago(pagoId)).toEqual([]) // ya no está sin cruzar
  })

  it('sin coincidencia (otro monto) → sin_cruzar', async () => {
    const ventaId = (await db.ventas.add(venta({ total: 12000, subtotal: 12000 }))) as number
    const r = await ingresarNotificacion(notifNequi('10.000'), PAGO)
    expect(r).toMatchObject({ tipo: 'sin_cruzar', monto: 10000 })
    expect((await db.ventas.get(ventaId))?.estadoPago).toBe('pendiente_verificacion')
  })

  it('venta fuera de la ventana de 10 min (10 min + 1 s) → sin_cruzar; en el límite exacto → cruza', async () => {
    const fuera = (await db.ventas.add(venta({ creadaEn: new Date(PAGO.getTime() - 600_000 - 1000) }))) as number
    expect(await ingresarNotificacion(notifNequi('10.000'), PAGO)).toMatchObject({ tipo: 'sin_cruzar' })
    const limite = (await db.ventas.add(venta({ creadaEn: new Date(PAGO.getTime() - 600_000) }))) as number
    expect(await ingresarNotificacion(notifNequi('10.000'), PAGO)).toMatchObject({ tipo: 'cruzado', ventaId: limite })
    expect((await db.ventas.get(fuera))?.estadoPago).toBe('pendiente_verificacion')
  })

  it('respeta la ventana configurada (5 min)', async () => {
    await configurar({ avisoPagosActivo: true, ventanaCruceMin: 5 })
    await db.ventas.add(venta({ creadaEn: minAntes(6) }))
    expect(await ingresarNotificacion(notifNequi('10.000'), PAGO)).toMatchObject({ tipo: 'sin_cruzar' })
  })

  it('una venta ya confirmada a mano no se vuelve a cruzar', async () => {
    await db.ventas.add(venta({ estadoPago: 'verificado' }))
    expect(await ingresarNotificacion(notifNequi('10.000'), PAGO)).toMatchObject({ tipo: 'sin_cruzar' })
  })

  it('dos pagos iguales seguidos con una sola venta: el primero cruza, el segundo queda sin cruzar', async () => {
    const ventaId = (await db.ventas.add(venta())) as number
    const [r1, r2] = await Promise.all([
      ingresarNotificacion(notifNequi('10.000'), PAGO),
      ingresarNotificacion(notifNequi('10.000'), PAGO),
    ])
    const tipos = [r1.tipo, r2.tipo].sort()
    expect(tipos).toEqual(['cruzado', 'sin_cruzar'])
    expect(await db.pagosRecibidos.where('ventaId').equals(ventaId).count()).toBe(1)
  })

  it('sin sesión de caja abierta el pago se guarda sin sesionCajaId (no crea sesión)', async () => {
    await db.sesionCaja.clear()
    const r = await ingresarNotificacion(notifNequi('7.500'), PAGO)
    expect(r).toMatchObject({ tipo: 'sin_cruzar', monto: 7500 })
    expect((await db.pagosRecibidos.toArray())[0].sesionCajaId).toBeUndefined()
    expect(await db.sesionCaja.count()).toBe(0)
  })
})
