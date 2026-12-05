// Qué pasa después de cobrar por transferencia (Fase 43) — lógica pura.
//
// Decisión de Juan (2026-12-05, D2): el flujo nuevo SOLO aplica con "Aviso de pagos" ENCENDIDO.
// Con el aviso APAGADO (default) todo queda exactamente como en la Fase 38:
// la venta nace 'pendiente_verificacion' y sale PantallaVerificacion ("Sí, llegó" / "Verificar después").

import type { Venta } from '../../db/schema'

export type PantallaTrasTransferencia =
  | 'verificacion_manual' // Fase 38: PantallaVerificacion
  | 'esperando_aviso'     // Fase 43: éxito con "Esperando pago" + "Ya llegó (confirmar a mano)"

export function pantallaTrasTransferencia(avisoPagosActivo: boolean | undefined): PantallaTrasTransferencia {
  return avisoPagosActivo === true ? 'esperando_aviso' : 'verificacion_manual'
}

/** estadoPago con que nace una venta. Igual con el aviso encendido o apagado. */
export function estadoPagoInicial(tipoPago: Venta['tipoPago']): Venta['estadoPago'] {
  return tipoPago === 'transferencia' ? 'pendiente_verificacion' : undefined
}
