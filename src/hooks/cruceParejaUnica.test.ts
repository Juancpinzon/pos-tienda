// Hallazgos de la verificación independiente del cruce en los dos sentidos:
// 1) la pareja única se revisa con pagos rivales ANTES y DESPUÉS de la venta;
// 2) un pago cuya hora quedó antes de la venta pero que entró a la base después del cruce (b)
//    lo encuentra el cruce al llegar el pago (a).
// Horas relativas al reloj real: el sentido (a) usa "ahora" como límite de las ventas posteriores al pago.
import { describe, it, expect, beforeEach } from 'vitest'
import { db } from '../db/database'
import type { Venta } from '../db/schema'
import { PAQUETE_NEQUI } from '../lib/pagos/parser'
import { cruzarVentaNueva, ingresarNotificacion, registrarPagoRecibido } from './usePagosRecibidos'

const seg = (n: number) => n * 1000
const min = (n: number) => n * 60_000
let T: Date
const en = (ms: number) => new Date(T.getTime() + ms)

const notifNequi = (montoTexto: string) => ({
  paquete: PAQUETE_NEQUI,
  titulo: 'Te enviaron plata por Bre-B',
  texto: `Te enviaron $${montoTexto}. Entra a tu app y revisa tu saldo.`,
})

async function guardarVenta(creadaEn: Date, total = 10000, parcial: Partial<Venta> = {}): Promise<number> {
  return (await db.ventas.add({
    sesionCajaId: 1, subtotal: total, descuento: 0, total, tipoPago: 'transferencia',
    estado: 'completada', estadoPago: 'pendiente_verificacion', notas: 'Nequi', creadaEn, ...parcial,
  })) as number
}

/** Un pago que quedó sin cruzar (por ejemplo, de un empate anterior). */
function pagoSinCruzar(recibidoEn: Date, monto = 10000): Promise<number> {
  return registrarPagoRecibido({ fuente: 'nequi', monto, textoOriginal: 'Te enviaron', recibidoEn, sesionCajaId: 1 })
}

const estadoVenta = async (id: number) => (await db.ventas.get(id))?.estadoPago
const pagoDe = (id: number) => db.pagosRecibidos.get(id)

beforeEach(async () => {
  // T = hace 20 min, para que "después del pago" siga siendo pasado respecto al reloj real
  T = new Date(Date.now() - min(20))
  await Promise.all([db.ventas.clear(), db.pagosRecibidos.clear(), db.sesionCaja.clear(), db.configTienda.clear()])
  await db.sesionCaja.add({ id: 1, montoApertura: 0, totalVentas: 0, totalEfectivo: 0, totalFiado: 0, totalGastos: 0, abiertaEn: en(-min(120)), estado: 'abierta' })
  await db.configTienda.put({
    id: 1, nombreTienda: 'Tienda de prueba', monedaSimbol: '$', impuestoIVA: 0,
    permitirStockNegativo: true, limiteFiadoPorDefecto: 0, avisoPagosActivo: true,
  })
})

describe('pareja única: pagos rivales antes y después de la venta', () => {
  it('(a) llega un pago y otro pago sin cruzar llegó DESPUÉS de la venta → empate, no cruza', async () => {
    const ventaId = await guardarVenta(en(-min(5)))
    const p1 = await pagoSinCruzar(en(-min(3))) // quedó sin cruzar (p. ej. empate ya resuelto en parte)
    const r = await ingresarNotificacion(notifNequi('10.000'), T)
    expect(r).toMatchObject({ tipo: 'empate', ventaIds: [ventaId] })
    expect(await estadoVenta(ventaId)).toBe('pendiente_verificacion')
    expect((await pagoDe(p1))?.estado).toBe('sin_cruzar')
  })

  it('(a) un pago rival fuera de la ventana de la venta no cuenta → cruza', async () => {
    const ventaId = await guardarVenta(en(-min(5)))
    await pagoSinCruzar(en(-min(15) - seg(1))) // 10 min + 1 s antes de la venta
    expect(await ingresarNotificacion(notifNequi('10.000'), T)).toMatchObject({ tipo: 'cruzado', ventaId })
  })

  it('(b) un pago antes y otro después de la venta, los dos sin cruzar → empate con los dos', async () => {
    const antes = await pagoSinCruzar(en(-min(2)))
    const ventaId = await guardarVenta(T)
    const despues = await pagoSinCruzar(en(min(1)))
    const r = await cruzarVentaNueva(ventaId)
    expect(r.tipo).toBe('empate')
    expect(r.tipo === 'empate' && [...r.pagoIds].sort()).toEqual([antes, despues].sort())
    expect(await estadoVenta(ventaId)).toBe('pendiente_verificacion')
  })

  it('(b) un pago posterior a la venta pero a más de la ventana no es rival → cruza el previo', async () => {
    const antes = await pagoSinCruzar(en(-min(2)))
    const ventaId = await guardarVenta(T)
    await pagoSinCruzar(en(min(10) + seg(1)))
    expect(await cruzarVentaNueva(ventaId)).toMatchObject({ tipo: 'cruzado', pagoId: antes, ventaId })
  })

  it('(a) y luego (b) en orden: el pago nuevo ve el previo → empate; la venta tampoco cruza sola', async () => {
    const previo = await pagoSinCruzar(en(-min(2)))
    const ventaId = await guardarVenta(T)
    const ra = await ingresarNotificacion(notifNequi('10.000'), en(seg(30)))
    expect(ra).toMatchObject({ tipo: 'empate', ventaIds: [ventaId] })
    expect((await cruzarVentaNueva(ventaId)).tipo).toBe('empate')
    expect((await pagoDe(previo))?.estado).toBe('sin_cruzar')
    expect(await estadoVenta(ventaId)).toBe('pendiente_verificacion')
  })
})

describe('pago con hora anterior a la venta que entra a la base después del cruce (b)', () => {
  it('(b) corre primero sin ver el pago; al llegar el pago (a) encuentra la venta posterior → cruza', async () => {
    const ventaId = await guardarVenta(T)
    expect((await cruzarVentaNueva(ventaId)).tipo).toBe('sin_coincidencia')
    const r = await ingresarNotificacion(notifNequi('10.000'), en(-seg(1)))
    expect(r).toMatchObject({ tipo: 'cruzado', ventaId })
    expect(await estadoVenta(ventaId)).toBe('verificado')
  })

  it('venta posterior al pago en el límite exacto de la ventana → cruza; 1 s más → no', async () => {
    const dentro = await guardarVenta(en(min(10)))
    expect(await ingresarNotificacion(notifNequi('10.000'), T)).toMatchObject({ tipo: 'cruzado', ventaId: dentro })
    await db.pagosRecibidos.clear()
    await db.ventas.clear()
    const fuera = await guardarVenta(en(min(10) + seg(1)))
    expect(await ingresarNotificacion(notifNequi('10.000'), T)).toMatchObject({ tipo: 'sin_cruzar' })
    expect(await estadoVenta(fuera)).toBe('pendiente_verificacion')
  })

  it('una venta con hora posterior a "ahora" (cuando se procesa el pago) no se toma', async () => {
    const ventaId = await guardarVenta(new Date(Date.now() + min(1)))
    expect(await ingresarNotificacion(notifNequi('10.000'), new Date())).toMatchObject({ tipo: 'sin_cruzar' })
    expect(await estadoVenta(ventaId)).toBe('pendiente_verificacion')
  })

  it('una venta posterior al pago y otra anterior, las dos en la ventana → empate', async () => {
    const a = await guardarVenta(en(-min(3)))
    const b = await guardarVenta(en(min(2)))
    const r = await ingresarNotificacion(notifNequi('10.000'), T)
    expect(r).toMatchObject({ tipo: 'empate', ventaIds: [b, a] })
  })
})

describe('ventana en el sentido (a): +1 s', () => {
  it('venta 10 min + 1 s antes del pago → sin_cruzar', async () => {
    const ventaId = await guardarVenta(en(-min(10) - seg(1)))
    expect(await ingresarNotificacion(notifNequi('10.000'), T)).toMatchObject({ tipo: 'sin_cruzar' })
    expect(await estadoVenta(ventaId)).toBe('pendiente_verificacion')
  })
})
