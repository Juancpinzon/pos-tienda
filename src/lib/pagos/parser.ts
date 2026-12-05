// Lector de notificaciones de pago (Fase 43, Paso A) — lógica pura, sin DB.
//
// (app de origen, título, texto) → { fuente, monto } o null si no es un pago reconocido.
// Reglas de diseño (docs/aviso-pagos-transferencia.md):
// - Se filtra POR PAQUETE de la app, no por texto, para que nadie lo dispare desde otra app.
// - Del texto solo se extrae el número. La frase hablada la arma la app (anuncio.ts);
//   el texto crudo nunca se lee en voz alta ("$" lo lee como "dólares").
// - El monto de Nequi viene con punto de miles: "$10.000" = 10000 COP (entero, nunca decimal).
//   Ante cualquier formato dudoso ("$10.5", "$10,000", "$10.000,50") se devuelve null:
//   es preferible no cruzar a cruzar con un monto mal leído.

import type { FuentePago } from '../../db/schema'

export interface NotificacionEntrante {
  paquete: string // Paquete Android de la app que emitió la notificación
  titulo?: string
  texto: string
}

export interface PagoDetectado {
  fuente: FuentePago
  monto: number // Entero COP
}

/**
 * Paquetes Android reconocidos → fuente.
 * ⚠️ 'com.nequi.MobileApp' está POR VERIFICAR en un celular real (Paso B, lector nativo).
 * En el Paso A solo lo usa el simulador de desarrollo.
 */
export const PAQUETE_NEQUI = 'com.nequi.MobileApp'
export const PAQUETES_RECONOCIDOS: Readonly<Record<string, FuentePago>> = {
  [PAQUETE_NEQUI]: 'nequi',
}

// Monto colombiano: "$10.000", "$ 1.000.000", "$10000", opcional ",00".
// Sin ceros a la izquierda. El lookahead rechaza que siga otro dígito tras un separador
// (así "$10.5", "$10,000" o "$10.000,50" no se leen como 10 ni como 10000).
const MONTO = String.raw`\$\s?([1-9]\d{0,2}(?:\.\d{3})+|[1-9]\d*)(?:,00)?(?![\d.,]*\d)`

/** Convierte "10.000" → 10000. Devuelve null si no es un entero seguro positivo. */
export function textoAMonto(digitosConPuntos: string): number | null {
  const n = Number(digitosConPuntos.replace(/\./g, ''))
  return Number.isSafeInteger(n) && n > 0 ? n : null
}

// ─── Regla Nequi: pago recibido por Bre-B ─────────────────────────────────────
// Texto real (prueba del 3–4 dic 2026):
//   título: "Te enviaron plata por Bre-B"
//   texto:  "Te enviaron $10.000. Entra a tu app y revisa tu saldo."
// Ojo: NO dice "recib". Tampoco trae el nombre de quien paga.
const NEQUI_TITULO = /^\s*te enviaron plata\b/i
const NEQUI_TEXTO = new RegExp(String.raw`^\s*te enviaron\s+` + MONTO, 'i')

function reglaNequi(n: NotificacionEntrante): number | null {
  // El título es opcional (algunas capturas lo pierden), pero si viene debe ser el de pago recibido
  const titulo = n.titulo?.trim()
  if (titulo && !NEQUI_TITULO.test(titulo)) return null
  const m = NEQUI_TEXTO.exec(n.texto ?? '')
  return m ? textoAMonto(m[1]) : null
}

const REGLAS: Partial<Record<FuentePago, (n: NotificacionEntrante) => number | null>> = {
  nequi: reglaNequi,
  // daviplata, bancolombia, banco_bogota: pendientes — no hay texto real verificado todavía
}

/** Lee una notificación. null = no es un pago reconocido (se ignora). */
export function parsearNotificacion(n: NotificacionEntrante): PagoDetectado | null {
  // hasOwn: que un paquete llamado "constructor" o "__proto__" no cuele nada
  if (!Object.prototype.hasOwnProperty.call(PAQUETES_RECONOCIDOS, n.paquete)) return null
  const fuente = PAQUETES_RECONOCIDOS[n.paquete]
  const regla = REGLAS[fuente]
  if (!regla) return null
  const monto = regla(n)
  return monto === null ? null : { fuente, monto }
}
