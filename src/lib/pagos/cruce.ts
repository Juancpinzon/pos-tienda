// Cruce pago ↔ venta (Fase 43, Paso A) — lógica pura, sin DB.
//
// Nequi no envía el nombre de quien paga: el cruce es por MONTO EXACTO + VENTANA DE TIEMPO.
// Una venta es candidata para un pago si (decisión de Juan, 2026-12-05):
//   - tipoPago 'transferencia', estado 'completada', estadoPago 'pendiente_verificacion' (esperando)
//   - no tiene ya un pago asignado
//   - total === monto del pago (enteros COP, comparación exacta)
//   - recibidoEn − ventana ≤ creadaEn ≤ recibidoEn
// Una candidata → se cruza. Varias → empate: elige el encargado. Ninguna → el pago queda sin_cruzar.

import type { Venta } from '../../db/schema'

export const VENTANA_DEFAULT_MIN = 10
export const VENTANA_MIN_MIN = 5
export const VENTANA_MAX_MIN = 60

/** ¿Es un valor de ventana aceptable para guardar? Entero entre 5 y 60 minutos. */
export function esVentanaValida(min: number): boolean {
  return Number.isInteger(min) && min >= VENTANA_MIN_MIN && min <= VENTANA_MAX_MIN
}

/**
 * Ventana efectiva a partir de lo guardado en ConfigTienda.
 * Ausente o no numérica → 10. Fuera de rango → se lleva al límite (5 o 60). Decimales → redondeo.
 */
export function normalizarVentanaMin(valor: unknown): number {
  if (typeof valor !== 'number' || !Number.isFinite(valor)) return VENTANA_DEFAULT_MIN
  return Math.min(VENTANA_MAX_MIN, Math.max(VENTANA_MIN_MIN, Math.round(valor)))
}

/** ¿La venta se creó dentro de la ventana que termina en el momento del pago? Límites incluidos. */
export function ventaEnVentana(creadaEn: Date, recibidoEn: Date, ventanaMin: number): boolean {
  const fin = recibidoEn.getTime()
  const inicio = fin - ventanaMin * 60_000
  const t = creadaEn.getTime()
  return t >= inicio && t <= fin
}

export interface PagoParaCruce {
  monto: number
  recibidoEn: Date
}

/** Ventas candidatas para un pago, la más reciente primero. */
export function candidatasParaPago(
  pago: PagoParaCruce,
  ventas: Venta[],
  ventanaMin: number,
  ventasConPago: ReadonlySet<number>,
): Venta[] {
  return ventas
    .filter((v) =>
      v.id !== undefined &&
      v.tipoPago === 'transferencia' &&
      v.estado === 'completada' &&
      v.estadoPago === 'pendiente_verificacion' &&
      !ventasConPago.has(v.id) &&
      v.total === pago.monto &&
      ventaEnVentana(v.creadaEn, pago.recibidoEn, ventanaMin),
    )
    .sort((a, b) => b.creadaEn.getTime() - a.creadaEn.getTime())
}

export type DecisionCruce =
  | { tipo: 'unica'; ventaId: number }
  | { tipo: 'empate'; ventaIds: number[] }
  | { tipo: 'sin_coincidencia' }

/** Una candidata → cruzar; varias → el encargado elige; ninguna → sin cruzar. */
export function decidirCruce(candidatas: Venta[]): DecisionCruce {
  const ids = candidatas.map((v) => v.id).filter((id): id is number => id !== undefined)
  if (ids.length === 0) return { tipo: 'sin_coincidencia' }
  if (ids.length === 1) return { tipo: 'unica', ventaId: ids[0] }
  return { tipo: 'empate', ventaIds: ids }
}
