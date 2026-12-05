// Cruce pago ↔ venta (Fase 43, Paso A) — lógica pura, sin DB.
//
// Nequi no envía el nombre de quien paga: el cruce es por MONTO EXACTO + VENTANA DE TIEMPO.
// Una venta y un pago solo se pueden cruzar si (decisiones de Juan, 2026-12-05):
//   - la venta es tipoPago 'transferencia', estado 'completada', estadoPago 'pendiente_verificacion'
//     (esperando) y no tiene ya un pago asignado
//   - el pago está 'sin_cruzar'
//   - total === monto (enteros COP, comparación exacta)
//   - entre la hora de la venta y la del pago hay como máximo la ventana (5–60 min, 10 por defecto)
//
// El cruce corre en DOS eventos y cada uno mira hacia atrás desde lo que acaba de llegar:
//   (a) Llega un pago (hora p): ventas creadas en [p − ventana, p]          → ventaEnVentana
//   (b) Se guarda una venta a transferencia (hora v): pagos recibidos en
//       [v − ventana, v] (el pago llegó ANTES de la venta)                   → pagoEnVentana
// Se cruza solo si la pareja es única (la revisión del otro lado está en usePagosRecibidos):
// varias ventas o varios pagos posibles → empate, elige el encargado. Ninguno → queda esperando / sin_cruzar.

import type { PagoRecibido, Venta } from '../../db/schema'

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

// ─── Sentido (b): pago ANTES de la venta (segunda decisión de Juan, 2026-12-05) ──

/**
 * ¿El pago llegó dentro de la ventana que termina cuando se guardó la venta? Límites incluidos.
 * creadaEn − ventana ≤ recibidoEn ≤ creadaEn: el pago no puede ser más viejo que la ventana
 * respecto a la venta, y un pago posterior a la venta lo cruza el sentido (a).
 */
export function pagoEnVentana(recibidoEn: Date, creadaEn: Date, ventanaMin: number): boolean {
  const fin = creadaEn.getTime()
  const inicio = fin - ventanaMin * 60_000
  const t = recibidoEn.getTime()
  return t >= inicio && t <= fin
}

/** ¿Venta y pago están a la ventana o menos de distancia, sin importar cuál fue primero? */
export function cercaEnTiempo(creadaEn: Date, recibidoEn: Date, ventanaMin: number): boolean {
  return ventaEnVentana(creadaEn, recibidoEn, ventanaMin) || pagoEnVentana(recibidoEn, creadaEn, ventanaMin)
}

export interface VentaParaCruce {
  total: number
  creadaEn: Date
}

/** Pagos sin cruzar candidatos para una venta recién guardada, el más reciente primero. */
export function pagosCandidatosParaVenta(
  venta: VentaParaCruce,
  pagos: PagoRecibido[],
  ventanaMin: number,
): PagoRecibido[] {
  return pagos
    .filter((p) =>
      p.id !== undefined &&
      p.estado === 'sin_cruzar' &&
      p.monto === venta.total &&
      pagoEnVentana(p.recibidoEn, venta.creadaEn, ventanaMin),
    )
    .sort((a, b) => b.recibidoEn.getTime() - a.recibidoEn.getTime())
}

/**
 * Pagos RIVALES de una venta para la regla de pareja única: sin cruzar, mismo monto y a la
 * ventana o menos de la venta, ANTES o DESPUÉS de ella. Si hay otro pago así además del que
 * se iba a cruzar, no se sabe cuál es: elige el encargado. El más reciente primero.
 * `llegaronAntesDe`: solo pagos recibidos estrictamente antes de esa hora (en el sentido (a),
 * los que ya existían cuando llegó el pago nuevo).
 */
export function pagosRivalesDeVenta(
  venta: VentaParaCruce,
  pagos: PagoRecibido[],
  ventanaMin: number,
  excluirPagoId: number,
  llegaronAntesDe?: Date,
): PagoRecibido[] {
  return pagos
    .filter((p) =>
      p.id !== undefined &&
      p.id !== excluirPagoId &&
      p.estado === 'sin_cruzar' &&
      p.monto === venta.total &&
      cercaEnTiempo(venta.creadaEn, p.recibidoEn, ventanaMin) &&
      (llegaronAntesDe === undefined || p.recibidoEn.getTime() < llegaronAntesDe.getTime()),
    )
    .sort((a, b) => b.recibidoEn.getTime() - a.recibidoEn.getTime())
}

/**
 * Ventas que le sirven a un pago en cualquiera de los dos sentidos (para el panel y el desempate):
 * mismas reglas de candidata, con |creadaEn − recibidoEn| ≤ ventana. La más reciente primero.
 */
export function ventasCercanasAPago(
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
      cercaEnTiempo(v.creadaEn, pago.recibidoEn, ventanaMin),
    )
    .sort((a, b) => b.creadaEn.getTime() - a.creadaEn.getTime())
}

export type DecisionCruceVenta =
  | { tipo: 'unica'; pagoId: number }
  | { tipo: 'empate'; pagoIds: number[] }
  | { tipo: 'sin_coincidencia' }

/** Un pago candidato → cruzar; varios → el encargado elige; ninguno → la venta sigue esperando. */
export function decidirCruceVenta(pagos: PagoRecibido[]): DecisionCruceVenta {
  const ids = pagos.map((p) => p.id).filter((id): id is number => id !== undefined)
  if (ids.length === 0) return { tipo: 'sin_coincidencia' }
  if (ids.length === 1) return { tipo: 'unica', pagoId: ids[0] }
  return { tipo: 'empate', pagoIds: ids }
}
