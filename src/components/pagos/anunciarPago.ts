// Muestra (toast) y, si está activa la voz, dice el resultado de una notificación de pago.
import toast from 'react-hot-toast'
import { fraseAviso, hablar } from '../../lib/pagos/anuncio'
import { formatCOP } from '../../utils/moneda'
import { obtenerConfig } from '../../hooks/useConfig'
import { cruzarVentaNueva } from '../../hooks/usePagosRecibidos'
import type { ResultadoCruceVenta, ResultadoNotificacion } from '../../hooks/usePagosRecibidos'

export function anunciarResultado(r: ResultadoNotificacion, voz: boolean): void {
  if (r.tipo === 'aviso_apagado') {
    toast('Aviso de pagos apagado: actívalo en Configuración', { icon: 'ℹ️' })
    return
  }
  if (r.tipo === 'ignorada') {
    toast('La notificación no es un pago reconocido', { icon: 'ℹ️' })
    return
  }
  const frase = fraseAviso(r.tipo, r.monto)
  if (r.tipo === 'cruzado') toast.success(frase.texto, { duration: 5000 })
  else toast(frase.texto, { icon: r.tipo === 'empate' ? '⚖️' : '💸', duration: 6000 })
  if (voz) hablar(frase.habla)
}

/**
 * Resultado del cruce al guardar una venta (el pago llegó antes que la venta).
 * Solo se avisa si cruzó o si hay que elegir; si no hay pago, la venta sigue «Esperando pago»
 * y la pantalla de éxito ya lo muestra.
 */
export function anunciarResultadoVenta(r: ResultadoCruceVenta, voz: boolean): void {
  if (r.tipo === 'cruzado') {
    const frase = fraseAviso('cruzado', r.monto)
    toast.success(frase.texto, { duration: 5000 })
    if (voz) hablar(frase.habla)
  } else if (r.tipo === 'empate') {
    // Sin voz: el pago ya se había anunciado al llegar; aquí solo falta que alguien elija
    const texto = r.pagoIds.length > 1
      ? `Llegaron ${r.pagoIds.length} pagos de ${formatCOP(r.monto)}: elige en Pagos pendientes`
      : `Llegó un pago de ${formatCOP(r.monto)} que puede ser de otra venta: elige en Pagos pendientes`
    toast(texto, { icon: '⚖️', duration: 6000 })
  }
}

/**
 * Corre el cruce de una venta recién guardada y avisa el resultado.
 * Se llama DESPUÉS de guardar y sin esperarlo: nunca bloquea ni tumba la venta.
 */
export async function cruzarYAnunciarVentaNueva(ventaId: number): Promise<void> {
  try {
    const r = await cruzarVentaNueva(ventaId)
    if (r.tipo !== 'cruzado' && r.tipo !== 'empate') return
    const voz = (await obtenerConfig()).avisoPagosVoz === true
    anunciarResultadoVenta(r, voz)
  } catch (err) {
    // La venta ya quedó guardada «Esperando pago»: se puede confirmar a mano o elegir en el panel
    console.error('[aviso de pagos] cruce al guardar la venta', err)
  }
}
