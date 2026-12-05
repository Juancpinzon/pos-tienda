// Anuncio de pagos (Fase 43, Paso A): frase propia + voz del navegador.
//
// La frase la arma la app con el número; NUNCA se lee el texto crudo de la notificación
// (el motor de voz en español lee "$" como "dólares"). En el Paso A la voz es la del
// navegador (speechSynthesis) y solo suena con el POS abierto; la voz nativa es el Paso B.

import { formatCOP } from '../../utils/moneda'

export type TipoAnuncio = 'cruzado' | 'sin_cruzar' | 'empate'

export interface FraseAviso {
  texto: string // Para pantalla/toast: con formato COP ("$85.000")
  habla: string // Para la voz: solo dígitos y "pesos" ("85000 pesos"), sin "$" ni puntos
}

export function fraseAviso(tipo: TipoAnuncio, monto: number): FraseAviso {
  const pesos = `${Math.trunc(monto)} pesos`
  switch (tipo) {
    case 'cruzado':
      return { texto: `Venta pagada, ${formatCOP(monto)}`, habla: `Venta pagada, ${pesos}` }
    case 'empate':
      return { texto: `Recibiste ${formatCOP(monto)}: elige la venta`, habla: `Recibiste ${pesos}. Elige la venta.` }
    case 'sin_cruzar':
      return { texto: `Recibiste ${formatCOP(monto)}`, habla: `Recibiste ${pesos}` }
  }
}

/** ¿El navegador puede hablar? */
export function vozDisponible(): boolean {
  return typeof window !== 'undefined' && 'speechSynthesis' in window && typeof SpeechSynthesisUtterance !== 'undefined'
}

/**
 * Dice la frase con una voz en español (prefiere es-CO). Encola si ya está hablando.
 * Devuelve false si el navegador no tiene voz — nunca lanza error.
 */
export function hablar(frase: string): boolean {
  if (!vozDisponible()) return false
  try {
    const u = new SpeechSynthesisUtterance(frase)
    const voces = window.speechSynthesis.getVoices()
    const voz = voces.find((v) => v.lang === 'es-CO') ?? voces.find((v) => v.lang.startsWith('es'))
    if (voz) u.voice = voz
    u.lang = voz?.lang ?? 'es-CO'
    window.speechSynthesis.speak(u)
    return true
  } catch {
    return false
  }
}
