// Sentido (b) del cruce: el pago llegó ANTES de la venta (segunda decisión de Juan, 2026-12-05)
import { describe, it, expect } from 'vitest'
import type { PagoRecibido, Venta } from '../../db/schema'
import {
  pagoEnVentana,
  cercaEnTiempo,
  pagosCandidatosParaVenta,
  ventasCercanasAPago,
  decidirCruceVenta,
  VENTANA_DEFAULT_MIN,
} from './cruce'

const VENTA = new Date('2026-12-05T10:30:00')
const seg = (n: number) => n * 1000
const min = (n: number) => n * 60_000
const antes = (ms: number) => new Date(VENTA.getTime() - ms)
const despues = (ms: number) => new Date(VENTA.getTime() + ms)

let siguienteId = 1
function pago(parcial: Partial<PagoRecibido> = {}): PagoRecibido {
  return {
    id: siguienteId++, fuente: 'nequi', monto: 10000, textoOriginal: 'Te enviaron $10.000.',
    recibidoEn: antes(min(2)), estado: 'sin_cruzar', ...parcial,
  }
}
function venta(parcial: Partial<Venta> = {}): Venta {
  return {
    id: siguienteId++, sesionCajaId: 1, subtotal: 10000, descuento: 0, total: 10000,
    tipoPago: 'transferencia', estado: 'completada', estadoPago: 'pendiente_verificacion',
    creadaEn: VENTA, ...parcial,
  }
}

describe('pagoEnVentana — el pago llegó antes de la venta (default 10 min)', () => {
  const V = VENTANA_DEFAULT_MIN
  it.each([
    ['pago exactamente 10 min antes de la venta', antes(min(10)), true],
    ['pago 10 min + 1 s antes (más viejo que la ventana, fuera)', antes(min(10) + seg(1)), false],
    ['pago 10 min − 1 s antes (dentro)', antes(min(10) - seg(1)), true],
    ['pago en el mismo instante de la venta', VENTA, true],
    ['pago 1 s antes de la venta', antes(seg(1)), true],
    ['pago 1 s después de la venta (lo cruza el sentido a, fuera)', despues(seg(1)), false],
  ])('%s → %s', (_c, recibidoEn, esperado) => {
    expect(pagoEnVentana(recibidoEn as Date, VENTA, V)).toBe(esperado)
  })

  it.each([5, 60])('con ventana de %i min: límite exacto dentro, ±1 s', (v) => {
    expect(pagoEnVentana(antes(min(v)), VENTA, v)).toBe(true)
    expect(pagoEnVentana(antes(min(v) + seg(1)), VENTA, v)).toBe(false)
    expect(pagoEnVentana(antes(min(v) - seg(1)), VENTA, v)).toBe(true)
  })
})

describe('cercaEnTiempo — cualquiera de los dos pudo llegar primero', () => {
  it.each([
    ['venta 10 min antes del pago', antes(min(10)), true],
    ['venta 10 min después del pago', despues(min(10)), true],
    ['venta 10 min + 1 s antes', antes(min(10) + seg(1)), false],
    ['venta 10 min + 1 s después', despues(min(10) + seg(1)), false],
  ])('%s → %s', (_c, creadaEn, esperado) => {
    expect(cercaEnTiempo(creadaEn as Date, VENTA, 10)).toBe(esperado)
  })
})

describe('pagosCandidatosParaVenta', () => {
  const v = { total: 10000, creadaEn: VENTA }

  it('monto exacto: un peso más o menos no es candidato', () => {
    const ok = pago()
    const menos = pago({ monto: 9999 })
    const mas = pago({ monto: 10001 })
    expect(pagosCandidatosParaVenta(v, [ok, menos, mas], 10).map((p) => p.id)).toEqual([ok.id])
  })

  it('excluye pagos ya cruzados, descartados, más viejos que la ventana y posteriores a la venta', () => {
    const bueno = pago()
    const excluidos = [
      pago({ estado: 'cruzado', ventaId: 99 }),
      pago({ estado: 'descartado' }),
      pago({ recibidoEn: antes(min(10) + seg(1)) }),
      pago({ recibidoEn: despues(seg(1)) }),
    ]
    expect(pagosCandidatosParaVenta(v, [...excluidos, bueno], 10).map((p) => p.id)).toEqual([bueno.id])
  })

  it('ordena del más reciente al más viejo', () => {
    const viejo = pago({ recibidoEn: antes(min(8)) })
    const nuevo = pago({ recibidoEn: antes(min(1)) })
    expect(pagosCandidatosParaVenta(v, [viejo, nuevo], 10).map((p) => p.id)).toEqual([nuevo.id, viejo.id])
  })
})

describe('ventasCercanasAPago (panel y desempate, los dos sentidos)', () => {
  const p = { monto: 10000, recibidoEn: VENTA }
  it('incluye ventas antes y después del pago dentro de la ventana; excluye las de fuera y las no elegibles', () => {
    const antesOk = venta({ creadaEn: antes(min(10)) })
    const despuesOk = venta({ creadaEn: despues(min(10)) })
    const excluidas = [
      venta({ creadaEn: despues(min(10) + seg(1)) }),
      venta({ creadaEn: antes(min(10) + seg(1)) }),
      venta({ estadoPago: 'verificado' }),
      venta({ estado: 'anulada' }),
      venta({ total: 10001 }),
    ]
    const conPago = venta()
    const r = ventasCercanasAPago(p, [antesOk, ...excluidas, conPago, despuesOk], 10, new Set([conPago.id!]))
    expect(r.map((x) => x.id)).toEqual([despuesOk.id, antesOk.id])
  })
})

describe('decidirCruceVenta', () => {
  it('ningún pago → sin_coincidencia', () => {
    expect(decidirCruceVenta([])).toEqual({ tipo: 'sin_coincidencia' })
  })
  it('un pago → unica', () => {
    const a = pago()
    expect(decidirCruceVenta([a])).toEqual({ tipo: 'unica', pagoId: a.id })
  })
  it('dos o más → empate (elige el encargado)', () => {
    const a = pago(); const b = pago()
    expect(decidirCruceVenta([a, b])).toEqual({ tipo: 'empate', pagoIds: [a.id, b.id] })
  })
})
