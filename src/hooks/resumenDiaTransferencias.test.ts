import { describe, it, expect } from 'vitest'
import type { Venta } from '../db/schema'
import { resumirTransferencias } from './usePagosRecibidos'

// «Resumen del día» (CajaPage) y el cierre (CerrarCaja) usan esta misma función.
const v = (p: Partial<Venta>): Venta => ({
  sesionCajaId: 1, subtotal: 0, descuento: 0, total: 0, tipoPago: 'transferencia',
  estado: 'completada', estadoPago: 'pendiente_verificacion', creadaEn: new Date('2026-12-05T10:00:00'), ...p,
})

describe('Resumen del día: transferencias confirmadas y esperando', () => {
  it('caso de Juan: 7.400 confirmadas + 17.500 esperando = 24.900', () => {
    const ventas = [
      v({ total: 7_400, estadoPago: 'verificado' }),
      v({ total: 17_500, estadoPago: 'pendiente_verificacion' }),
    ]
    const r = resumirTransferencias(ventas, [])
    expect(r.confirmadas).toEqual({ cantidad: 1, total: 7_400 })
    expect(r.esperando).toEqual({ cantidad: 1, total: 17_500 })
    expect(r.confirmadas.total + r.esperando.total).toBe(24_900)
  })

  it('las anuladas y los otros métodos no cuentan', () => {
    const r = resumirTransferencias([
      v({ total: 5_000, estado: 'anulada' }),
      v({ total: 9_000, tipoPago: 'efectivo' }),
    ], [])
    expect(r.confirmadas.total + r.esperando.total).toBe(0)
  })

  it('venta vieja sin estadoPago no entra en ninguno (mismo criterio que el cierre)', () => {
    const r = resumirTransferencias([v({ total: 3_000, estadoPago: undefined })], [])
    expect(r.confirmadas.cantidad + r.esperando.cantidad).toBe(0)
  })

  it('sin transferencias: ceros', () => {
    const r = resumirTransferencias([], [])
    expect(r.confirmadas).toEqual({ cantidad: 0, total: 0 })
    expect(r.esperando).toEqual({ cantidad: 0, total: 0 })
  })
})
