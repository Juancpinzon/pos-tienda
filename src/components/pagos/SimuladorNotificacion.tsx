// SOLO DESARROLLO (Fase 43, Paso A): simula la notificación de Nequi "Te enviaron $10.000".
// POSPage lo carga con lazy() detrás de import.meta.env.DEV: en el build de producción
// esa rama es código muerto y este archivo no entra al bundle (verificado buscando en dist/).

import { useState } from 'react'
import { FlaskConical, X } from 'lucide-react'
import { ingresarNotificacion, obtenerConfigAviso } from '../../hooks/usePagosRecibidos'
import { PAQUETE_NEQUI } from '../../lib/pagos/parser'
import { formatCOP, parsearEntero } from '../../utils/moneda'
import { anunciarResultado } from './anunciarPago'

/** Texto igual al real de Nequi: "$10.000" con punto de miles. */
function textoNequi(monto: number): string {
  return `Te enviaron ${formatCOP(monto)}. Entra a tu app y revisa tu saldo.`
}

export default function SimuladorNotificacion() {
  const [abierto, setAbierto] = useState(false)
  const [monto, setMonto] = useState('10000')
  const [ocupado, setOcupado] = useState(false)

  const valor = parsearEntero(monto)

  const simular = async (texto: string, titulo: string) => {
    if (ocupado) return
    setOcupado(true)
    try {
      const r = await ingresarNotificacion({ paquete: PAQUETE_NEQUI, titulo, texto })
      const { voz } = await obtenerConfigAviso()
      anunciarResultado(r, voz)
    } finally {
      setOcupado(false)
    }
  }

  if (!abierto) {
    return (
      <button
        type="button"
        onClick={() => setAbierto(true)}
        className="fixed left-3 bottom-24 md:bottom-4 z-30 h-12 px-3 rounded-full bg-gray-900 text-white text-xs font-bold shadow-lg flex items-center gap-1.5 active:scale-95"
        title="Simular notificación de pago (solo desarrollo)"
      >
        <FlaskConical size={16} /> Simular pago
      </button>
    )
  }

  return (
    <div className="fixed left-3 bottom-24 md:bottom-4 z-30 w-[300px] max-w-[calc(100vw-24px)] bg-gray-900 text-white rounded-2xl shadow-2xl p-4 flex flex-col gap-3">
      <div className="flex items-center justify-between">
        <p className="text-xs font-bold uppercase tracking-wider flex items-center gap-1.5">
          <FlaskConical size={14} /> Simulador (solo desarrollo)
        </p>
        <button type="button" onClick={() => setAbierto(false)} aria-label="Cerrar simulador" className="w-9 h-9 flex items-center justify-center rounded-lg hover:bg-white/10">
          <X size={16} />
        </button>
      </div>
      <label className="text-xs text-white/70" htmlFor="sim-monto">Monto de la notificación (Nequi Bre-B)</label>
      <input
        id="sim-monto"
        inputMode="numeric"
        value={monto}
        onChange={(e) => setMonto(e.target.value.replace(/\D/g, ''))}
        className="h-11 px-3 rounded-xl bg-white/10 border border-white/20 text-base moneda focus:outline-none focus:ring-2 focus:ring-white/40"
      />
      <button
        type="button"
        disabled={ocupado || valor <= 0}
        onClick={() => simular(textoNequi(valor), 'Te enviaron plata por Bre-B')}
        className="h-12 rounded-xl bg-white text-gray-900 font-bold text-sm active:scale-95 disabled:opacity-40"
      >
        Simular «Te enviaron {formatCOP(valor)}»
      </button>
      <button
        type="button"
        disabled={ocupado}
        onClick={() => simular('Tienes un nuevo mensaje. Entra a tu app.', 'Nequi')}
        className="h-10 rounded-xl border border-white/30 text-white/80 text-xs font-semibold active:scale-95 disabled:opacity-40"
      >
        Simular notificación que no es pago
      </button>
    </div>
  )
}
