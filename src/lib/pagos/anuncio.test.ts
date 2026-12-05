import { describe, it, expect } from 'vitest'
import { fraseAviso, hablar, vozDisponible } from './anuncio'

describe('frase del aviso (la arma la app, nunca el texto crudo)', () => {
  it('venta cruzada', () => {
    expect(fraseAviso('cruzado', 85000)).toEqual({ texto: 'Venta pagada, $85.000', habla: 'Venta pagada, 85000 pesos' })
  })
  it('pago sin cruzar', () => {
    expect(fraseAviso('sin_cruzar', 10000)).toEqual({ texto: 'Recibiste $10.000', habla: 'Recibiste 10000 pesos' })
  })
  it('empate', () => {
    expect(fraseAviso('empate', 10000).habla).toBe('Recibiste 10000 pesos. Elige la venta.')
  })
  it.each(['cruzado', 'sin_cruzar', 'empate'] as const)('%s: la voz no lleva "$" ni puntos de miles', (t) => {
    const { habla } = fraseAviso(t, 1250000)
    expect(habla).not.toMatch(/\$/)
    expect(habla).toContain('1250000 pesos')
    expect(habla).not.toMatch(/dólar/i)
  })
})

describe('voz sin navegador', () => {
  it('en Node no hay speechSynthesis: no hay voz y hablar() no lanza', () => {
    expect(vozDisponible()).toBe(false)
    expect(hablar('Venta pagada, 10000 pesos')).toBe(false)
  })
})
