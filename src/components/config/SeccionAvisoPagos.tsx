// Sección "Aviso de pagos" de ConfigModal (Fase 43) — va justo debajo de "Notificaciones".
// Es aparte porque NO depende del permiso de notificaciones del navegador.
// Solo dueño (con Supabase: rol dueño; sin Supabase: acceso total, como el resto de la app offline).

import { useEffect, useState } from 'react'
import { Wallet, Volume2, Info } from 'lucide-react'
import toast from 'react-hot-toast'
import { useConfig, guardarConfig } from '../../hooks/useConfig'
import { useAuthStore } from '../../stores/authStore'
import { supabaseConfigurado } from '../../lib/supabase'
import {
  VENTANA_DEFAULT_MIN,
  VENTANA_MAX_MIN,
  VENTANA_MIN_MIN,
  esVentanaValida,
  normalizarVentanaMin,
} from '../../lib/pagos/cruce'
import { fraseAviso, hablar, vozDisponible } from '../../lib/pagos/anuncio'

function Interruptor({ activo, onClick, etiqueta }: { activo: boolean; onClick: () => void; etiqueta: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={activo}
      aria-label={etiqueta}
      onClick={onClick}
      className={['relative w-11 h-6 rounded-full transition-colors shrink-0', activo ? 'bg-primario' : 'bg-gray-200'].join(' ')}
    >
      <span className={['absolute left-0 top-0.5 w-5 h-5 rounded-full bg-white shadow transition-transform', activo ? 'translate-x-5' : 'translate-x-0.5'].join(' ')} />
    </button>
  )
}

export function SeccionAvisoPagos() {
  const usuario = useAuthStore((s) => s.usuario)
  const config = useConfig()
  const [ventana, setVentana] = useState<string>(String(VENTANA_DEFAULT_MIN))

  useEffect(() => {
    if (config) setVentana(String(normalizarVentanaMin(config.ventanaCruceMin)))
  }, [config])

  const esDueno = !supabaseConfigurado || usuario?.rol === 'dueno'
  if (!esDueno || !config) return null

  const activo = config.avisoPagosActivo === true
  const voz = config.avisoPagosVoz === true
  const ventanaNum = Number(ventana)
  const ventanaOk = ventana.trim() !== '' && esVentanaValida(ventanaNum)
  const ventanaGuardada = normalizarVentanaMin(config.ventanaCruceMin)

  const guardar = async (datos: Parameters<typeof guardarConfig>[0], mensaje: string) => {
    try {
      await guardarConfig(datos)
      toast.success(mensaje)
    } catch {
      toast.error('No se pudo guardar')
    }
  }

  return (
    <section>
      <p className="text-xs font-semibold text-suave uppercase tracking-wider mb-3 flex items-center gap-1.5">
        <Wallet size={13} />
        Aviso de pagos
      </p>

      <div className="flex flex-col gap-3">
        <div className="flex items-center justify-between gap-3 p-3 bg-fondo rounded-xl border border-borde">
          <div>
            <p className="text-sm font-medium text-texto">Confirmar transferencias con el aviso del banco</p>
            <p className="text-xs text-suave">
              {activo
                ? 'Las ventas por transferencia quedan «Esperando pago» hasta que llegue el aviso.'
                : 'Apagado: al cobrar por transferencia se pregunta «¿Ya llegó?» como siempre.'}
            </p>
          </div>
          <Interruptor
            activo={activo}
            etiqueta="Aviso de pagos"
            onClick={() => guardar({ avisoPagosActivo: !activo }, activo ? 'Aviso de pagos apagado' : 'Aviso de pagos encendido')}
          />
        </div>

        {activo && (
          <>
            {/* Ventana de cruce */}
            <div className="p-3 bg-fondo rounded-xl border border-borde flex flex-col gap-2">
              <label htmlFor="ventana-cruce" className="text-sm font-medium text-texto">
                Tiempo máximo entre la venta y el pago
              </label>
              <div className="flex items-center gap-2">
                <input
                  id="ventana-cruce"
                  type="number"
                  inputMode="numeric"
                  min={VENTANA_MIN_MIN}
                  max={VENTANA_MAX_MIN}
                  step={1}
                  value={ventana}
                  onChange={(e) => setVentana(e.target.value)}
                  // Enter no debe enviar el formulario de ConfigModal (que se cierra al guardar)
                  onKeyDown={(e) => { if (e.key === 'Enter') e.preventDefault() }}
                  className={`w-24 h-14 px-3 border rounded-xl text-base text-texto moneda focus:outline-none focus:ring-2 focus:ring-primario/40 ${ventanaOk ? 'border-borde' : 'border-peligro'}`}
                />
                <span className="text-sm text-suave">minutos</span>
                <button
                  type="button"
                  disabled={!ventanaOk || ventanaNum === ventanaGuardada}
                  onClick={() => guardar({ ventanaCruceMin: ventanaNum }, `Ventana de ${ventanaNum} minutos guardada`)}
                  className="ml-auto h-14 px-4 bg-primario text-white rounded-xl text-sm font-semibold hover:bg-primario-hover active:scale-95 transition-all disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  Guardar
                </button>
              </div>
              <p className={`text-xs ${ventanaOk ? 'text-suave' : 'text-peligro'}`}>
                {ventanaOk
                  ? `Un pago y una venta por transferencia del mismo valor se cruzan si entre los dos hay ${ventanaNum} minutos o menos (el pago puede llegar antes o después de la venta).`
                  : `Escribe un número entero entre ${VENTANA_MIN_MIN} y ${VENTANA_MAX_MIN}.`}
              </p>
            </div>

            {/* Voz */}
            <div className="flex items-center justify-between gap-3 p-3 bg-fondo rounded-xl border border-borde">
              <div>
                <p className="text-sm font-medium text-texto flex items-center gap-1.5"><Volume2 size={14} /> Anunciar en voz alta</p>
                <p className="text-xs text-suave">
                  {vozDisponible() ? '«Venta pagada, 85.000 pesos». Suena con el POS abierto.' : 'Este navegador no tiene voz.'}
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {voz && vozDisponible() && (
                  <button
                    type="button"
                    onClick={() => hablar(fraseAviso('cruzado', 10000).habla)}
                    className="h-12 px-3 border border-borde rounded-lg text-xs font-semibold text-texto hover:bg-white active:scale-95"
                  >
                    Probar
                  </button>
                )}
                <Interruptor
                  activo={voz}
                  etiqueta="Anunciar en voz alta"
                  onClick={() => guardar({ avisoPagosVoz: !voz }, voz ? 'Voz apagada' : 'Voz encendida')}
                />
              </div>
            </div>
          </>
        )}

        <div className="flex items-start gap-2 px-1">
          <Info size={13} className="text-suave shrink-0 mt-0.5" />
          <p className="text-[11px] text-suave/80 leading-snug">
            Lee las notificaciones de Nequi en el celular Android de la tienda. La lectura automática llega con la app
            Android; mientras tanto puedes confirmar a mano. Es una ayuda para verificar, no una garantía: revisa tu app ante cualquier duda.
          </p>
        </div>
      </div>
    </section>
  )
}
