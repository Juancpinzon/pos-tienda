// Modal de desempate (Fase 43): hay un pago sin cruzar y el encargado elige cuál venta pagó.
// Nequi no envía el nombre de quien paga. Lista las ventas cerca del pago (antes o después,
// dentro de la ventana); si no hay ninguna, las del mismo valor en la caja abierta, solo a mano.

import { useEffect, useState } from 'react'
import { X, Scale, Smartphone, CheckCircle2 } from 'lucide-react'
import toast from 'react-hot-toast'
import { useDesempate, asignarPagoAVenta, ErrorCrucePago } from '../../hooks/usePagosRecibidos'
import { formatCOP } from '../../utils/moneda'
import { fraseAviso, hablar } from '../../lib/pagos/anuncio'

const hora = (d: Date) => d.toLocaleTimeString('es-CO', { hour: '2-digit', minute: '2-digit' })

/** Dónde quedó la venta respecto al pago: el pago pudo llegar antes o después de la venta. */
function respectoAlPago(venta: Date, pago: Date): string {
  const min = Math.round((venta.getTime() - pago.getTime()) / 60_000)
  if (min === 0) return 'casi al mismo tiempo que el pago'
  return min < 0 ? `${-min} min antes del pago` : `${min} min después del pago`
}

interface Props {
  pagoId: number
  voz: boolean
  onClose: () => void
}

export function ModalDesempatePago({ pagoId, voz, onClose }: Props) {
  const datos = useDesempate(pagoId)
  const [guardando, setGuardando] = useState<number | null>(null)

  // Si el pago ya se cruzó o descartó (por ejemplo desde otra pantalla), cerrar
  useEffect(() => {
    if (datos === null) onClose()
  }, [datos, onClose])

  const elegir = async (ventaId: number, monto: number) => {
    if (guardando !== null) return
    setGuardando(ventaId)
    try {
      await asignarPagoAVenta(pagoId, ventaId)
      const frase = fraseAviso('cruzado', monto)
      toast.success(frase.texto)
      if (voz) hablar(frase.habla)
      onClose()
    } catch (err) {
      toast.error(err instanceof ErrorCrucePago ? err.message : 'No se pudo cruzar el pago')
      setGuardando(null)
    }
  }

  // Sin ventas dentro de la ventana: se ofrecen las del mismo valor en la caja abierta, solo a mano
  const soloFuera = !!datos && datos.candidatas.length === 0 && datos.fueraDeVentana.length > 0
  const lista = datos ? (soloFuera ? datos.fueraDeVentana : datos.candidatas) : []

  return (
    <div className="fixed inset-0 z-[60] flex items-end sm:items-center justify-center bg-black/50" onClick={onClose}>
      <div
        className="bg-white w-full sm:max-w-md rounded-t-2xl sm:rounded-2xl shadow-2xl flex flex-col max-h-[90vh]"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-label="Elegir la venta que se pagó"
      >
        <div className="flex items-center justify-between px-5 py-4 border-b border-borde shrink-0">
          <div className="flex items-center gap-2.5">
            <Scale size={20} className="text-acento" />
            <h2 className="font-display font-bold text-lg text-texto">¿Cuál venta pagaron?</h2>
          </div>
          <button type="button" onClick={onClose} aria-label="Cerrar"
            className="w-11 h-11 flex items-center justify-center rounded-xl text-suave hover:text-texto hover:bg-gray-100">
            <X size={20} />
          </button>
        </div>

        {!datos ? (
          <div className="p-8 flex justify-center">
            <div className="w-6 h-6 border-2 border-primario/30 border-t-primario rounded-full animate-spin" />
          </div>
        ) : (
          <>
            {/* Pago recibido */}
            <div className="px-5 py-4 bg-acento/8 border-b border-acento/20 shrink-0">
              <p className="text-xs text-suave">Pago recibido por {datos.pago.fuente === 'nequi' ? 'Nequi' : datos.pago.fuente} a las {hora(datos.pago.recibidoEn)}</p>
              <p className="moneda font-bold text-3xl text-texto">{formatCOP(datos.pago.monto)}</p>
              <p className="text-sm text-suave mt-1">
                {soloFuera
                  ? `Ninguna venta de este valor quedó cerca del pago. ${lista.length === 1 ? 'Esta venta de la caja abierta espera' : 'Estas ventas de la caja abierta esperan'} el mismo valor: elige solo si estás seguro.`
                  : lista.length === 1
                    ? 'Hay 1 venta esperando ese valor. Tócala para confirmarla.'
                    : `Hay ${lista.length} ventas esperando ese mismo valor. La notificación no dice quién pagó: toca la venta correcta.`}
              </p>
            </div>

            <div className="flex-1 overflow-y-auto p-3 flex flex-col gap-2">
              {lista.length === 0 && (
                <p className="text-sm text-suave text-center py-6">Ya no hay ventas esperando este valor.</p>
              )}
              {lista.map((v) => (
                <button
                  key={v.id}
                  type="button"
                  disabled={guardando !== null}
                  onClick={() => elegir(v.id!, datos.pago.monto)}
                  className="w-full min-h-[64px] px-4 py-3 rounded-xl border-2 border-borde bg-white text-left
                             flex items-center gap-3 hover:border-primario/50 active:scale-[0.98] transition-all disabled:opacity-50"
                >
                  <Smartphone size={20} className="text-primario shrink-0" />
                  <div className="flex-1 min-w-0">
                    <p className="font-semibold text-texto text-base">
                      Venta #{v.id} · {hora(v.creadaEn)}
                    </p>
                    <p className="text-sm text-suave">
                      {respectoAlPago(v.creadaEn, datos.pago.recibidoEn)}{v.notas ? ` · ${v.notas}` : ''}
                    </p>
                  </div>
                  <span className="moneda font-bold text-lg text-texto shrink-0">{formatCOP(v.total)}</span>
                  {guardando === v.id && <CheckCircle2 size={18} className="text-exito shrink-0" />}
                </button>
              ))}
            </div>

            <div className="p-4 border-t border-borde shrink-0">
              <button type="button" onClick={onClose}
                className="w-full h-14 border border-borde text-texto rounded-xl font-semibold hover:bg-fondo active:scale-95 transition-all">
                Decidir después (queda sin cruzar)
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  )
}
