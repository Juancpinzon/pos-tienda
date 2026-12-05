// Modal de desempate (Fase 43): llegó un pago y hay varias ventas esperando con el mismo monto.
// Nequi no envía el nombre de quien paga, así que el encargado elige cuál venta pagó.

import { useEffect, useState } from 'react'
import { X, Scale, Smartphone, CheckCircle2 } from 'lucide-react'
import toast from 'react-hot-toast'
import { useDesempate, asignarPagoAVenta, ErrorCrucePago } from '../../hooks/usePagosRecibidos'
import { formatCOP } from '../../utils/moneda'
import { fraseAviso, hablar } from '../../lib/pagos/anuncio'

const hora = (d: Date) => d.toLocaleTimeString('es-CO', { hour: '2-digit', minute: '2-digit' })

function haceMinutos(d: Date, ahora: Date): string {
  const min = Math.max(0, Math.round((ahora.getTime() - d.getTime()) / 60_000))
  return min === 0 ? 'hace menos de 1 min' : `hace ${min} min`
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

  const ahora = new Date()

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
                {datos.candidatas.length === 1
                  ? 'Hay 1 venta esperando ese valor. Tócala para confirmarla.'
                  : `Hay ${datos.candidatas.length} ventas esperando ese mismo valor. La notificación no dice quién pagó: toca la venta correcta.`}
              </p>
            </div>

            <div className="flex-1 overflow-y-auto p-3 flex flex-col gap-2">
              {datos.candidatas.length === 0 && (
                <p className="text-sm text-suave text-center py-6">Ya no hay ventas esperando este valor.</p>
              )}
              {datos.candidatas.map((v) => (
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
                      {haceMinutos(v.creadaEn, ahora)}{v.notas ? ` · ${v.notas}` : ''}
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
