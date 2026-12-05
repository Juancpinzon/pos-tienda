// No regresión (D2, Juan 2026-12-05): con el aviso APAGADO la transferencia queda como hoy.
import { describe, it, expect } from 'vitest'
import { pantallaTrasTransferencia, estadoPagoInicial } from './flujo'

describe('pantalla después de cobrar por transferencia', () => {
  it.each([
    ['aviso ausente (instalaciones existentes)', undefined],
    ['aviso apagado', false],
  ])('%s → PantallaVerificacion de la Fase 38 ("Sí, llegó")', (_c, aviso) => {
    expect(pantallaTrasTransferencia(aviso)).toBe('verificacion_manual')
  })

  it('aviso encendido → pantalla de éxito con "Esperando pago"', () => {
    expect(pantallaTrasTransferencia(true)).toBe('esperando_aviso')
  })
})

describe('estadoPago inicial (igual con aviso encendido o apagado)', () => {
  it('transferencia nace pendiente_verificacion', () => {
    expect(estadoPagoInicial('transferencia')).toBe('pendiente_verificacion')
  })
  it.each(['efectivo', 'fiado', 'tarjeta', 'mixto'] as const)('%s no lleva estadoPago', (t) => {
    expect(estadoPagoInicial(t)).toBeUndefined()
  })
})
