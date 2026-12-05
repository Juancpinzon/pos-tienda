// Indicador de pagos pendientes (Fase 43) — botón en el encabezado del POS + panel.
// Solo aparece con "Aviso de pagos" encendido y algo pendiente:
//   ventas por transferencia esperando pago, pagos sin cruzar y empates por resolver.
// Nunca bloquea: el tendero sigue vendiendo y lo resuelve cuando pueda.
// Dos variantes: "boton" va en la fila del buscador (desde sm); "banda" es una fila propia
// debajo del encabezado en celular, para no montarse sobre "Sin registrar".

import { useState } from 'react'
import { Hourglass, X, CheckCircle2, Scale, Trash2, Smartphone } from 'lucide-react'
import toast from 'react-hot-toast'
import {
  useVentasEsperando,
  usePagosSinCruzarConCandidatas,
  descartarPago,
  ErrorCrucePago,
} from '../../hooks/usePagosRecibidos'
import { marcarTransferenciaVerificada } from '../../hooks/useVentas'
import { useConfig } from '../../hooks/useConfig'
import { useAuthStore } from '../../stores/authStore'
import { supabaseConfigurado } from '../../lib/supabase'
import { formatCOP } from '../../utils/moneda'
import { ConfirmDialog } from '../shared/ConfirmDialog'
import { ModalDesempatePago } from './ModalDesempatePago'
import type { PagoRecibido } from '../../db/schema'

const hora = (d: Date) => d.toLocaleTimeString('es-CO', { hour: '2-digit', minute: '2-digit' })

const NOMBRE_FUENTE: Record<PagoRecibido['fuente'], string> = {
  nequi: 'Nequi', daviplata: 'Daviplata', bancolombia: 'Bancolombia', banco_bogota: 'Banco de Bogotá', otro: 'Otro',
}

export function IndicadorPagosPendientes({ variante = 'boton' }: { variante?: 'boton' | 'banda' }) {
  const config = useConfig()
  const ventas = useVentasEsperando()
  const pagos = usePagosSinCruzarConCandidatas()
  const [abierto, setAbierto] = useState(false)

  if (config?.avisoPagosActivo !== true) return null
  const total = ventas.length + pagos.length
  if (total === 0 && !abierto) return null

  const empates = pagos.filter((p) => p.candidatas.length > 0).length

  const panel = abierto && (
    <PanelPendientes voz={config.avisoPagosVoz === true} onClose={() => setAbierto(false)} />
  )

  if (variante === 'banda') {
    return (
      <>
        {total > 0 && (
          <button
            type="button"
            onClick={() => setAbierto(true)}
            className={[
              'sm:hidden w-full h-14 px-4 shrink-0 border-b text-sm font-semibold',
              'flex items-center gap-2 active:opacity-80',
              empates > 0
                ? 'bg-acento text-white border-acento'
                : 'bg-advertencia/10 text-advertencia border-advertencia/30',
            ].join(' ')}
            aria-label={`${total} pagos pendientes`}
          >
            <Hourglass size={18} className="shrink-0" />
            <span className="flex-1 text-left truncate">
              {empates > 0
                ? `${empates} pago${empates !== 1 ? 's' : ''} por asignar`
                : `${total} pago${total !== 1 ? 's' : ''} pendiente${total !== 1 ? 's' : ''}`}
            </span>
            <span className="shrink-0 underline">{empates > 0 ? 'Elegir venta' : 'Ver'}</span>
          </button>
        )}
        {panel}
      </>
    )
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setAbierto(true)}
        className={[
          'relative h-11 px-3 rounded-xl border text-sm font-semibold shrink-0',
          'hidden sm:flex items-center gap-1.5 transition-all active:scale-95',
          empates > 0
            ? 'bg-acento text-white border-acento'
            : 'bg-advertencia/10 text-advertencia border-advertencia/40',
        ].join(' ')}
        title="Pagos por transferencia pendientes"
        aria-label={`${total} pagos pendientes`}
      >
        <Hourglass size={17} />
        <span>{empates > 0 ? 'Elegir venta' : 'Pagos'}</span>
        <span className="absolute -top-1.5 -right-1.5 min-w-5 h-5 px-1 bg-peligro text-white text-[10px] font-bold rounded-full flex items-center justify-center">
          {total}
        </span>
      </button>

      {panel}
    </>
  )
}

// ─── Panel ────────────────────────────────────────────────────────────────────

function PanelPendientes({ voz, onClose }: { voz: boolean; onClose: () => void }) {
  const usuario = useAuthStore((s) => s.usuario)
  // Elegir la venta de un pago o descartarlo: dueño o encargado (Flujo 7). Sin Supabase: acceso total.
  // "Ya llegó" (confirmar a mano) sigue para todos, como en la Fase 38.
  const puedeResolver = !supabaseConfigurado || usuario?.rol === 'dueno' || usuario?.rol === 'encargado'
  const ventas = useVentasEsperando()
  const pagos = usePagosSinCruzarConCandidatas()
  const [desempate, setDesempate] = useState<number | null>(null)
  const [aDescartar, setADescartar] = useState<PagoRecibido | null>(null)
  const [confirmando, setConfirmando] = useState<number | null>(null)

  const confirmarManual = async (ventaId: number) => {
    setConfirmando(ventaId)
    try {
      await marcarTransferenciaVerificada(ventaId)
      toast.success('Pago confirmado a mano')
    } catch {
      toast.error('No se pudo confirmar el pago')
    } finally {
      setConfirmando(null)
    }
  }

  const descartar = async (pago: PagoRecibido) => {
    try {
      await descartarPago(pago.id!)
      toast('Pago descartado', { icon: '🗑️' })
    } catch (err) {
      toast.error(err instanceof ErrorCrucePago ? err.message : 'No se pudo descartar')
    } finally {
      setADescartar(null)
    }
  }

  const vacio = ventas.length === 0 && pagos.length === 0

  return (
    <>
      <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/50" onClick={onClose}>
        <div
          className="bg-white w-full sm:max-w-lg rounded-t-2xl sm:rounded-2xl shadow-2xl flex flex-col max-h-[88vh]"
          onClick={(e) => e.stopPropagation()}
          role="dialog"
          aria-label="Pagos pendientes"
        >
          <div className="flex items-center justify-between px-5 py-4 border-b border-borde shrink-0">
            <div className="flex items-center gap-2.5">
              <Hourglass size={20} className="text-advertencia" />
              <h2 className="font-display font-bold text-lg text-texto">Pagos pendientes</h2>
            </div>
            <button type="button" onClick={onClose} aria-label="Cerrar"
              className="w-11 h-11 flex items-center justify-center rounded-xl text-suave hover:text-texto hover:bg-gray-100">
              <X size={20} />
            </button>
          </div>

          <div className="flex-1 overflow-y-auto px-4 py-3 flex flex-col gap-5">
            {vacio && (
              <p className="text-sm text-suave text-center py-8">Todo al día: no hay pagos pendientes.</p>
            )}

            {pagos.length > 0 && (
              <section>
                <p className="text-xs font-semibold text-suave uppercase tracking-wider mb-2">
                  Pagos recibidos sin cruzar ({pagos.length})
                </p>
                <div className="flex flex-col gap-2">
                  {pagos.map(({ pago, candidatas, fueraDeVentana }) => (
                    <div key={pago.id} className="rounded-xl border border-borde bg-fondo p-3 flex flex-col gap-2">
                      <div className="flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <p className="moneda font-bold text-xl text-texto">{formatCOP(pago.monto)}</p>
                          <p className="text-xs text-suave">{NOMBRE_FUENTE[pago.fuente]} · {hora(pago.recibidoEn)}</p>
                        </div>
                        <span className={[
                          'text-[11px] font-bold px-2 py-1 rounded-full shrink-0',
                          candidatas.length > 1 ? 'bg-acento/15 text-acento'
                            : candidatas.length === 1 ? 'bg-primario/10 text-primario'
                            : 'bg-gray-100 text-suave',
                        ].join(' ')}>
                          {candidatas.length > 1 ? `Empate: ${candidatas.length} ventas`
                            : candidatas.length === 1 ? '1 venta posible'
                            : 'Sin venta que cuadre'}
                        </span>
                      </div>
                      {candidatas.length === 0 && fueraDeVentana.length > 0 && (
                        <p className="text-xs text-suave">
                          {fueraDeVentana.length === 1
                            ? 'Hay 1 venta del mismo valor esperando, pero lejos en el tiempo: puedes elegirla a mano.'
                            : `Hay ${fueraDeVentana.length} ventas del mismo valor esperando, pero lejos en el tiempo: puedes elegir a mano.`}
                        </p>
                      )}
                      {!puedeResolver && (
                        <p className="text-xs text-suave">El dueño o el encargado elige la venta o descarta este pago.</p>
                      )}
                      {puedeResolver && <div className="flex gap-2">
                        {(candidatas.length > 0 || fueraDeVentana.length > 0) && (
                          <button type="button" onClick={() => setDesempate(pago.id!)}
                            className="flex-1 h-14 bg-acento text-white rounded-xl font-semibold text-sm flex items-center justify-center gap-2 active:scale-95 transition-all">
                            <Scale size={16} /> Elegir venta
                          </button>
                        )}
                        <button type="button" onClick={() => setADescartar(pago)}
                          className="flex-1 h-14 border border-borde text-suave rounded-xl font-semibold text-sm flex items-center justify-center gap-2 hover:text-peligro active:scale-95 transition-all">
                          <Trash2 size={16} /> Descartar
                        </button>
                      </div>}
                    </div>
                  ))}
                </div>
              </section>
            )}

            {ventas.length > 0 && (
              <section>
                <p className="text-xs font-semibold text-suave uppercase tracking-wider mb-2">
                  Ventas esperando pago ({ventas.length})
                </p>
                <div className="flex flex-col gap-2">
                  {ventas.map((v) => (
                    <div key={v.id} className="rounded-xl border border-borde p-3 flex items-center gap-3">
                      <Smartphone size={20} className="text-primario shrink-0" />
                      <div className="flex-1 min-w-0">
                        <p className="moneda font-bold text-lg text-texto">{formatCOP(v.total)}</p>
                        <p className="text-xs text-suave">Venta #{v.id} · {hora(v.creadaEn)}{v.notas ? ` · ${v.notas}` : ''}</p>
                      </div>
                      <button type="button" onClick={() => confirmarManual(v.id!)} disabled={confirmando === v.id}
                        className="h-14 px-3 border border-exito/40 text-exito rounded-xl font-semibold text-sm flex items-center gap-1.5 hover:bg-exito/5 active:scale-95 transition-all disabled:opacity-50 shrink-0">
                        <CheckCircle2 size={16} /> Ya llegó
                      </button>
                    </div>
                  ))}
                </div>
                <p className="text-[11px] text-suave mt-2 leading-snug">
                  «Ya llegó» confirma a mano. Hazlo solo después de ver la plata en tu app, no en el celular del cliente.
                </p>
              </section>
            )}
          </div>
        </div>
      </div>

      {desempate !== null && (
        <ModalDesempatePago pagoId={desempate} voz={voz} onClose={() => setDesempate(null)} />
      )}

      {aDescartar && (
        <ConfirmDialog
          titulo="¿Descartar este pago?"
          mensaje={`El pago de ${formatCOP(aDescartar.monto)} no se cruzará con ninguna venta y saldrá de pendientes. Úsalo para plata que no es de una venta (por ejemplo, un pago personal).`}
          labelConfirmar="Descartar"
          onConfirmar={() => descartar(aDescartar)}
          onCancelar={() => setADescartar(null)}
        />
      )}
    </>
  )
}
