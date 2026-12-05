import { describe, it, expect } from 'vitest'
import { parsearNotificacion, textoAMonto, PAQUETE_NEQUI } from './parser'

const TITULO_REAL = 'Te enviaron plata por Bre-B'
const TEXTO_REAL = 'Te enviaron $10.000. Entra a tu app y revisa tu saldo.'

const nequi = (texto: string, titulo: string | undefined = TITULO_REAL) =>
  parsearNotificacion({ paquete: PAQUETE_NEQUI, titulo, texto })

describe('regla Nequi (Bre-B) — casos que SÍ son pago', () => {
  it('texto real de la prueba del 4 dic 2026 → 10000 entero, no 10', () => {
    expect(nequi(TEXTO_REAL)).toEqual({ fuente: 'nequi', monto: 10000 })
  })

  it.each([
    ['Te enviaron $85.000. Entra a tu app y revisa tu saldo.', 85000],
    ['Te enviaron $1.000.000. Entra a tu app y revisa tu saldo.', 1000000],
    ['Te enviaron $500. Entra a tu app y revisa tu saldo.', 500],
    ['Te enviaron $1. Entra a tu app y revisa tu saldo.', 1],
    ['Te enviaron $999. Entra a tu app.', 999],
    ['Te enviaron $1.000. Entra a tu app.', 1000],
    ['Te enviaron $10000. Entra a tu app.', 10000],            // sin punto de miles
    ['Te enviaron $ 10.000. Entra a tu app.', 10000],          // espacio tras el signo
    ['Te enviaron $10.000,00. Entra a tu app.', 10000],        // ",00" explícito
    ['Te enviaron $10.000', 10000],                            // fin de texto
    ['  te enviaron   $10.000. entra a tu app', 10000],        // mayúsculas y espacios
    ['Te enviaron $10.000. Entra a tu app.', 10000],      // espacio duro
  ])('%s → %i', (texto, monto) => {
    expect(nequi(texto)).toEqual({ fuente: 'nequi', monto })
  })

  it('sin título (captura que lo pierde) también lee el monto', () => {
    expect(nequi(TEXTO_REAL, undefined)).toEqual({ fuente: 'nequi', monto: 10000 })
    expect(nequi(TEXTO_REAL, '')).toEqual({ fuente: 'nequi', monto: 10000 })
  })
})

describe('regla Nequi — casos negativos (no es un pago reconocido)', () => {
  it.each([
    ['vacío', ''],
    ['solo espacios', '   '],
    ['pago enviado por mí', 'Enviaste $10.000 a una cuenta Bre-B.'],
    ['otra notificación de Nequi', 'Tienes un nuevo mensaje. Entra a tu app.'],
    ['"enviaron" sin monto', 'Te enviaron un código de seguridad.'],
    ['monto en medio del texto, no al inicio', 'Recuerda: Te enviaron $10.000. Entra a tu app.'],
    ['sin signo $', 'Te enviaron 10.000. Entra a tu app.'],
    ['decimal raro con punto', 'Te enviaron $10.5. Entra a tu app.'],
    ['decimal de dos cifras con punto', 'Te enviaron $1.00. Entra a tu app.'],
    ['formato gringo con coma de miles', 'Te enviaron $10,000. Entra a tu app.'],
    ['centavos distintos de ,00', 'Te enviaron $10.000,50. Entra a tu app.'],
    ['grupo de miles de 4 dígitos', 'Te enviaron $10.0000. Entra a tu app.'],
    ['grupo de miles de 2 dígitos', 'Te enviaron $10.00. Entra a tu app.'],
    ['cero', 'Te enviaron $0. Entra a tu app.'],
    ['cero a la izquierda', 'Te enviaron $010.000. Entra a tu app.'],
    ['negativo', 'Te enviaron $-10.000. Entra a tu app.'],
    ['monto que no cabe en un entero seguro', 'Te enviaron $100.000.000.000.000.000. Entra a tu app.'],
  ])('%s', (_caso, texto) => {
    expect(nequi(texto)).toBeNull()
  })

  it('título de otra notificación con texto válido → null', () => {
    expect(nequi(TEXTO_REAL, 'Pagaste con Nequi')).toBeNull()
    expect(nequi(TEXTO_REAL, '¡Recibiste plata por Bre-B!')).toBeNull() // asunto del correo, no del push
  })
})

describe('filtro por paquete (no por texto)', () => {
  it('el mismo texto desde otra app se ignora', () => {
    for (const paquete of ['com.whatsapp', 'com.google.android.apps.messaging', 'com.davivienda.daviplataapp', '', 'nequi']) {
      expect(parsearNotificacion({ paquete, titulo: TITULO_REAL, texto: TEXTO_REAL })).toBeNull()
    }
  })

  it('paquetes con nombre de propiedad de objeto no cuelan nada', () => {
    for (const paquete of ['constructor', '__proto__', 'toString', 'hasOwnProperty']) {
      expect(parsearNotificacion({ paquete, titulo: TITULO_REAL, texto: TEXTO_REAL })).toBeNull()
    }
  })
})

describe('textoAMonto', () => {
  it('quita los puntos de miles y devuelve entero', () => {
    expect(textoAMonto('10.000')).toBe(10000)
    expect(textoAMonto('1.234.567')).toBe(1234567)
    expect(textoAMonto('7')).toBe(7)
  })
  it('null si no es entero seguro positivo', () => {
    expect(textoAMonto('0')).toBeNull()
    expect(textoAMonto('100.000.000.000.000.000')).toBeNull()
  })
})
