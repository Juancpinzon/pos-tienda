import { describe, it, expect, beforeEach } from 'vitest'
import { db } from '../db/database'
import type { Venta, PagoRecibido } from '../db/schema'
import {
  registrarPagoRecibido,
  asignarPagoAVenta,
  descartarPago,
  ventaTienePagoAsignado,
  resumirTransferencias,
  obtenerResumenTransferencias,
  obtenerSesionAbiertaId,
  ErrorCrucePago,
} from './usePagosRecibidos'

const T0 = new Date('2026-12-05T10:00:00')

function venta(parcial: Partial<Venta>): Venta {
  return {
    sesionCajaId: 1, subtotal: 10000, descuento: 0, total: 10000,
    tipoPago: 'transferencia', estado: 'completada', estadoPago: 'pendiente_verificacion',
    creadaEn: T0, ...parcial,
  }
}

async function nuevoPago(monto = 10000, sesionCajaId: number | undefined = 1): Promise<number> {
  return registrarPagoRecibido({
    fuente: 'nequi', monto, textoOriginal: 'Te enviaron $10.000. Entra a tu app y revisa tu saldo.',
    recibidoEn: T0, sesionCajaId,
  })
}

beforeEach(async () => {
  await Promise.all([db.ventas.clear(), db.pagosRecibidos.clear(), db.sesionCaja.clear()])
})

describe('registrarPagoRecibido', () => {
  it('guarda el pago como sin_cruzar', async () => {
    const id = await nuevoPago()
    const p = await db.pagosRecibidos.get(id)
    expect(p?.estado).toBe('sin_cruzar')
    expect(p?.monto).toBe(10000)
    expect(p?.ventaId).toBeUndefined()
  })

  it.each([0, -100, 10.5, Number.NaN])('rechaza monto inválido %s', async (monto) => {
    await expect(nuevoPago(monto)).rejects.toBeInstanceOf(ErrorCrucePago)
    expect(await db.pagosRecibidos.count()).toBe(0)
  })
})

describe('asignarPagoAVenta', () => {
  it('cruza: pago cruzado con ventaId y venta verificada', async () => {
    const ventaId = (await db.ventas.add(venta({}))) as number
    const pagoId = await nuevoPago()
    await asignarPagoAVenta(pagoId, ventaId)
    expect(await db.pagosRecibidos.get(pagoId)).toMatchObject({ estado: 'cruzado', ventaId })
    expect((await db.ventas.get(ventaId))?.estadoPago).toBe('verificado')
    expect(await ventaTienePagoAsignado(ventaId)).toBe(true)
  })

  const casosRechazo: Array<[string, Partial<Venta>]> = [
    ['monto distinto', { total: 10001 }],
    ['venta ya verificada', { estadoPago: 'verificado' }],
    ['venta anulada', { estado: 'anulada' }],
    ['venta en efectivo', { tipoPago: 'efectivo', estadoPago: undefined }],
  ]
  it.each(casosRechazo)('rechaza: %s, sin escribir nada', async (_n, parcial) => {
    const ventaId = (await db.ventas.add(venta(parcial))) as number
    const pagoId = await nuevoPago()
    await expect(asignarPagoAVenta(pagoId, ventaId)).rejects.toBeInstanceOf(ErrorCrucePago)
    expect((await db.pagosRecibidos.get(pagoId))?.estado).toBe('sin_cruzar')
    const estadoPagoOriginal = 'estadoPago' in parcial ? parcial.estadoPago : 'pendiente_verificacion'
    expect((await db.ventas.get(ventaId))?.estadoPago).toBe(estadoPagoOriginal)
  })

  it('rechaza un pago que ya está cruzado', async () => {
    const v1 = (await db.ventas.add(venta({}))) as number
    const v2 = (await db.ventas.add(venta({}))) as number
    const pagoId = await nuevoPago()
    await asignarPagoAVenta(pagoId, v1)
    await expect(asignarPagoAVenta(pagoId, v2)).rejects.toThrow('ya fue cruzado')
    expect((await db.ventas.get(v2))?.estadoPago).toBe('pendiente_verificacion')
  })

  it('rechaza una venta que ya tiene pago aunque siga esperando (dato inconsistente)', async () => {
    const ventaId = (await db.ventas.add(venta({}))) as number
    await db.pagosRecibidos.add({ fuente: 'nequi', monto: 10000, textoOriginal: 'x', recibidoEn: T0, estado: 'cruzado', ventaId })
    const pagoId = await nuevoPago()
    await expect(asignarPagoAVenta(pagoId, ventaId)).rejects.toThrow('ya tiene un pago')
  })

  it('dos pagos iguales en paralelo a la misma venta: solo uno la cruza', async () => {
    const ventaId = (await db.ventas.add(venta({}))) as number
    const [p1, p2] = [await nuevoPago(), await nuevoPago()]
    const resultados = await Promise.allSettled([asignarPagoAVenta(p1, ventaId), asignarPagoAVenta(p2, ventaId)])
    expect(resultados.filter((r) => r.status === 'fulfilled')).toHaveLength(1)
    expect(await db.pagosRecibidos.where('estado').equals('cruzado').count()).toBe(1)
  })
})

describe('descartarPago', () => {
  it('descarta un pago sin cruzar', async () => {
    const id = await nuevoPago()
    await descartarPago(id)
    expect((await db.pagosRecibidos.get(id))?.estado).toBe('descartado')
  })

  it('no descarta un pago ya cruzado', async () => {
    const ventaId = (await db.ventas.add(venta({}))) as number
    const id = await nuevoPago()
    await asignarPagoAVenta(id, ventaId)
    await expect(descartarPago(id)).rejects.toBeInstanceOf(ErrorCrucePago)
    expect((await db.pagosRecibidos.get(id))?.estado).toBe('cruzado')
  })
})

describe('resumen de transferencias', () => {
  it('suma confirmadas, esperando y sin cruzar; ignora anuladas, otros métodos y ventas sin estadoPago', () => {
    const ventas: Venta[] = [
      venta({ total: 10000, estadoPago: 'verificado' }),
      venta({ total: 20000, estadoPago: 'verificado' }),
      venta({ total: 5000 }),
      venta({ total: 7000, estado: 'anulada' }),
      venta({ total: 9000, tipoPago: 'efectivo', estadoPago: undefined }),
      venta({ total: 3000, estadoPago: undefined }), // transferencia vieja, antes de Fase 38
    ]
    const base = { fuente: 'nequi' as const, textoOriginal: 'x', recibidoEn: T0 }
    const pagos: PagoRecibido[] = [
      { ...base, monto: 4000, estado: 'sin_cruzar' },
      { ...base, monto: 10000, estado: 'cruzado', ventaId: 1 },
      { ...base, monto: 2000, estado: 'descartado' },
    ]
    expect(resumirTransferencias(ventas, pagos)).toEqual({
      confirmadas: { cantidad: 2, total: 30000 },
      esperando: { cantidad: 1, total: 5000 },
      sinCruzar: { cantidad: 1, total: 4000 },
    })
  })

  it('obtenerResumenTransferencias filtra por sesión', async () => {
    await db.ventas.bulkAdd([venta({ sesionCajaId: 1, total: 10000 }), venta({ sesionCajaId: 2, total: 99000 })])
    await nuevoPago(4000, 1)
    await nuevoPago(8000, 2)
    const r = await obtenerResumenTransferencias(1)
    expect(r.esperando).toEqual({ cantidad: 1, total: 10000 })
    expect(r.sinCruzar).toEqual({ cantidad: 1, total: 4000 })
  })
})

describe('obtenerSesionAbiertaId', () => {
  it('devuelve la sesión abierta o undefined; no crea sesiones', async () => {
    expect(await obtenerSesionAbiertaId()).toBeUndefined()
    expect(await db.sesionCaja.count()).toBe(0)
    const id = await db.sesionCaja.add({ montoApertura: 0, totalVentas: 0, totalEfectivo: 0, totalFiado: 0, totalGastos: 0, abiertaEn: T0, estado: 'abierta' })
    expect(await obtenerSesionAbiertaId()).toBe(id)
  })
})
