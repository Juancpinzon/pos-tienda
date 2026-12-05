import { describe, it, expect } from 'vitest'
import type { Venta } from '../../db/schema'
import {
  candidatasParaPago,
  decidirCruce,
  esVentanaValida,
  normalizarVentanaMin,
  ventaEnVentana,
  VENTANA_DEFAULT_MIN,
} from './cruce'

const PAGO = new Date('2026-12-05T10:30:00')
const seg = (n: number) => n * 1000
const min = (n: number) => n * 60_000
const antes = (ms: number) => new Date(PAGO.getTime() - ms)
const despues = (ms: number) => new Date(PAGO.getTime() + ms)

let siguienteId = 1
function venta(parcial: Partial<Venta> = {}): Venta {
  return {
    id: siguienteId++, sesionCajaId: 1, subtotal: 10000, descuento: 0, total: 10000,
    tipoPago: 'transferencia', estado: 'completada', estadoPago: 'pendiente_verificacion',
    creadaEn: antes(min(2)), ...parcial,
  }
}

describe('ventana de tiempo (default 10 min) — bordes exactos y a 1 segundo', () => {
  const V = VENTANA_DEFAULT_MIN
  it.each([
    ['exactamente 10 min antes del pago', antes(min(10)), true],
    ['10 min + 1 s antes (fuera)', antes(min(10) + seg(1)), false],
    ['10 min − 1 s antes (dentro)', antes(min(10) - seg(1)), true],
    ['mismo instante del pago', PAGO, true],
    ['1 s antes del pago', antes(seg(1)), true],
    ['1 s después del pago (venta posterior al pago, fuera)', despues(seg(1)), false],
  ])('%s → %s', (_c, creadaEn, esperado) => {
    expect(ventaEnVentana(creadaEn as Date, PAGO, V)).toBe(esperado)
  })

  it.each([5, 60])('con ventana de %i min: límite exacto dentro, 1 s más fuera', (v) => {
    expect(ventaEnVentana(antes(min(v)), PAGO, v)).toBe(true)
    expect(ventaEnVentana(antes(min(v) + seg(1)), PAGO, v)).toBe(false)
    expect(ventaEnVentana(antes(min(v) - seg(1)), PAGO, v)).toBe(true)
  })
})

describe('configuración de la ventana: rango 5–60, default 10', () => {
  it.each([
    [4, false], [5, true], [6, true],
    [59, true], [60, true], [61, false],
    [10, true], [10.5, false], [0, false], [-5, false], [Number.NaN, false],
  ])('esVentanaValida(%s) → %s', (v, ok) => {
    expect(esVentanaValida(v)).toBe(ok)
  })

  it.each([
    [undefined, 10], [null, 10], ['15', 10], [Number.NaN, 10], [Number.POSITIVE_INFINITY, 10],
    [4, 5], [5, 5], [6, 6],
    [59, 59], [60, 60], [61, 60],
    [10, 10], [12.4, 12], [12.6, 13], [0, 5], [-3, 5],
  ])('normalizarVentanaMin(%s) → %i', (v, esperado) => {
    expect(normalizarVentanaMin(v)).toBe(esperado)
  })
})

describe('candidatasParaPago', () => {
  const pago = { monto: 10000, recibidoEn: PAGO }
  const V = VENTANA_DEFAULT_MIN

  it('monto exacto: un peso más o menos no es candidata', () => {
    const ok = venta({ total: 10000 })
    const menos = venta({ total: 9999 })
    const mas = venta({ total: 10001 })
    expect(candidatasParaPago(pago, [ok, menos, mas], V, new Set()).map((v) => v.id)).toEqual([ok.id])
  })

  it('excluye anuladas, otros métodos, ya confirmadas, ventas viejas sin estadoPago y ventas con pago asignado', () => {
    const buena = venta()
    const conPago = venta()
    const excluidas = [
      venta({ estado: 'anulada' }),
      venta({ tipoPago: 'efectivo', estadoPago: undefined }),
      venta({ tipoPago: 'fiado', estadoPago: undefined }),
      venta({ estadoPago: 'verificado' }),
      venta({ estadoPago: undefined }),
      venta({ creadaEn: antes(min(11)) }),
      venta({ creadaEn: despues(seg(1)) }),
      conPago,
    ]
    const r = candidatasParaPago(pago, [...excluidas, buena], V, new Set([conPago.id!]))
    expect(r.map((v) => v.id)).toEqual([buena.id])
  })

  it('ordena de la más reciente a la más vieja', () => {
    const vieja = venta({ creadaEn: antes(min(8)) })
    const nueva = venta({ creadaEn: antes(min(1)) })
    const media = venta({ creadaEn: antes(min(4)) })
    expect(candidatasParaPago(pago, [vieja, nueva, media], V, new Set()).map((v) => v.id))
      .toEqual([nueva.id, media.id, vieja.id])
  })
})

describe('decidirCruce', () => {
  it('ninguna candidata → sin_coincidencia', () => {
    expect(decidirCruce([])).toEqual({ tipo: 'sin_coincidencia' })
  })
  it('una candidata → unica', () => {
    const v = venta()
    expect(decidirCruce([v])).toEqual({ tipo: 'unica', ventaId: v.id })
  })
  it('dos o más → empate (elige el encargado), en el mismo orden', () => {
    const a = venta(); const b = venta(); const c = venta()
    expect(decidirCruce([a, b])).toEqual({ tipo: 'empate', ventaIds: [a.id, b.id] })
    expect(decidirCruce([a, b, c])).toEqual({ tipo: 'empate', ventaIds: [a.id, b.id, c.id] })
  })
})
