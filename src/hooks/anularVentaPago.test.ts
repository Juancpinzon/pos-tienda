// Anular una venta ya cruzada con un pago devuelve el pago a "sin_cruzar" (Fase 43)
import { describe, it, expect, beforeEach } from 'vitest'
import { db } from '../db/database'
import { anularVenta } from './useVentas'
import { registrarPagoRecibido, asignarPagoAVenta, obtenerResumenTransferencias } from './usePagosRecibidos'

const AHORA = new Date('2026-12-05T10:30:00')

beforeEach(async () => {
  await Promise.all([
    db.ventas.clear(), db.pagosRecibidos.clear(), db.detallesVenta.clear(),
    db.auditoriaAnulaciones.clear(), db.sesionCaja.clear(),
  ])
  await db.sesionCaja.add({ id: 1, montoApertura: 0, totalVentas: 0, totalEfectivo: 0, totalFiado: 0, totalGastos: 0, abiertaEn: AHORA, estado: 'abierta' })
})

async function ventaTransferencia(total: number) {
  return (await db.ventas.add({
    sesionCajaId: 1, subtotal: total, descuento: 0, total, tipoPago: 'transferencia',
    estado: 'completada', estadoPago: 'pendiente_verificacion', notas: 'Nequi', creadaEn: AHORA,
  })) as number
}

describe('anular venta con pago cruzado', () => {
  it('el pago vuelve a sin_cruzar, sin ventaId, y aparece en el resumen del cierre', async () => {
    const ventaId = await ventaTransferencia(8500)
    const pagoId = await registrarPagoRecibido({ fuente: 'nequi', monto: 8500, textoOriginal: 'x', recibidoEn: AHORA, sesionCajaId: 1 })
    await asignarPagoAVenta(pagoId, ventaId)

    await anularVenta(ventaId, 'Cliente devolvió el producto', 'Prueba', 'dueno')

    const pago = await db.pagosRecibidos.get(pagoId)
    expect(pago?.estado).toBe('sin_cruzar')
    expect(pago?.ventaId).toBeUndefined()
    expect((await db.ventas.get(ventaId))?.estado).toBe('anulada')
    const r = await obtenerResumenTransferencias(1)
    expect(r.sinCruzar).toEqual({ cantidad: 1, total: 8500 })
    expect(r.confirmadas.cantidad).toBe(0)
  })

  it('no toca pagos descartados ni pagos de otras ventas', async () => {
    const v1 = await ventaTransferencia(1000)
    const v2 = await ventaTransferencia(2000)
    const p2 = await registrarPagoRecibido({ fuente: 'nequi', monto: 2000, textoOriginal: 'x', recibidoEn: AHORA, sesionCajaId: 1 })
    await asignarPagoAVenta(p2, v2)
    const pDesc = await registrarPagoRecibido({ fuente: 'nequi', monto: 1000, textoOriginal: 'x', recibidoEn: AHORA, sesionCajaId: 1 })
    await db.pagosRecibidos.update(pDesc, { estado: 'descartado' })

    await anularVenta(v1, 'Venta registrada por error', 'Prueba', 'dueno')

    expect(await db.pagosRecibidos.get(p2)).toMatchObject({ estado: 'cruzado', ventaId: v2 })
    expect((await db.pagosRecibidos.get(pDesc))?.estado).toBe('descartado')
  })
})
