// Muestra (toast) y, si está activa la voz, dice el resultado de una notificación de pago.
import toast from 'react-hot-toast'
import { fraseAviso, hablar } from '../../lib/pagos/anuncio'
import type { ResultadoNotificacion } from '../../hooks/usePagosRecibidos'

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
