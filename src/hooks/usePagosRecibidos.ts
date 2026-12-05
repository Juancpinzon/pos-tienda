// Hook y funciones del Aviso de pagos por transferencia (Fase 43, Paso A)
//
// Toda la lectura/escritura de pagosRecibidos pasa por aquí (regla: a la DB solo por hooks).
// Reutiliza Venta.estadoPago de la Fase 38:
//   'pendiente_verificacion' = esperando el pago · 'verificado' = pago confirmado

import { useEffect, useState } from 'react'
import { liveQuery } from 'dexie'
import { db } from '../db/database'
import type { PagoRecibido, Venta } from '../db/schema'

// ─── Tipos ────────────────────────────────────────────────────────────────────

export type NuevoPagoRecibido = Omit<PagoRecibido, 'id' | 'estado' | 'ventaId'>

export interface TotalesGrupo {
  cantidad: number
  total: number // Entero COP
}

export interface ResumenTransferencias {
  confirmadas: TotalesGrupo // Ventas por transferencia con estadoPago 'verificado'
  esperando: TotalesGrupo   // Ventas por transferencia con estadoPago 'pendiente_verificacion'
  sinCruzar: TotalesGrupo   // Pagos recibidos que no se cruzaron con ninguna venta
}

/** Error de negocio al cruzar un pago con una venta (el mensaje es para el tendero). */
export class ErrorCrucePago extends Error {}

// ─── Reglas puras ─────────────────────────────────────────────────────────────

/** ¿La venta está esperando el pago de una transferencia? */
export function ventaEsperandoPago(v: Venta): boolean {
  return v.tipoPago === 'transferencia' && v.estado === 'completada' && v.estadoPago === 'pendiente_verificacion'
}

/** Suma confirmadas / esperando / sin cruzar. Las ventas anuladas no cuentan. */
export function resumirTransferencias(ventas: Venta[], pagos: PagoRecibido[]): ResumenTransferencias {
  const vacio = (): TotalesGrupo => ({ cantidad: 0, total: 0 })
  const r: ResumenTransferencias = { confirmadas: vacio(), esperando: vacio(), sinCruzar: vacio() }
  for (const v of ventas) {
    if (v.tipoPago !== 'transferencia' || v.estado !== 'completada') continue
    // Ventas viejas sin estadoPago (antes de la Fase 38) no se pueden clasificar: se omiten
    const grupo = v.estadoPago === 'verificado' ? r.confirmadas
      : v.estadoPago === 'pendiente_verificacion' ? r.esperando
      : null
    if (!grupo) continue
    grupo.cantidad += 1
    grupo.total += v.total
  }
  for (const p of pagos) {
    if (p.estado !== 'sin_cruzar') continue
    r.sinCruzar.cantidad += 1
    r.sinCruzar.total += p.monto
  }
  return r
}

// ─── Escritura ────────────────────────────────────────────────────────────────

/** Id de la sesión de caja abierta, si hay. No crea sesiones (eso solo lo hace el cobro). */
export async function obtenerSesionAbiertaId(): Promise<number | undefined> {
  const sesion = await db.sesionCaja.where('estado').equals('abierta').first()
  return sesion?.id
}

/** Guarda un pago recibido como 'sin_cruzar'. El monto debe ser entero COP positivo. */
export async function registrarPagoRecibido(datos: NuevoPagoRecibido): Promise<number> {
  if (!Number.isSafeInteger(datos.monto) || datos.monto <= 0) {
    throw new ErrorCrucePago('El monto del pago debe ser un entero positivo en pesos')
  }
  const id = await db.pagosRecibidos.add({ ...datos, estado: 'sin_cruzar' })
  return id as number
}

/** ¿Algún pago ya quedó cruzado con esta venta? */
export async function ventaTienePagoAsignado(ventaId: number): Promise<boolean> {
  const n = await db.pagosRecibidos
    .where('ventaId').equals(ventaId)
    .filter((p) => p.estado === 'cruzado')
    .count()
  return n > 0
}

/**
 * Cruza un pago con una venta (lo usa el cruce automático y el modal de desempate).
 * Atómico: valida y escribe dentro de una sola transacción para que dos pagos
 * no terminen en la misma venta ni un pago en dos ventas.
 */
export async function asignarPagoAVenta(pagoId: number, ventaId: number): Promise<void> {
  await db.transaction('rw', [db.pagosRecibidos, db.ventas], async () => {
    const pago = await db.pagosRecibidos.get(pagoId)
    if (!pago) throw new ErrorCrucePago('El pago ya no existe')
    if (pago.estado !== 'sin_cruzar') throw new ErrorCrucePago('Este pago ya fue cruzado o descartado')

    const venta = await db.ventas.get(ventaId)
    if (!venta) throw new ErrorCrucePago('La venta ya no existe')
    if (!ventaEsperandoPago(venta)) throw new ErrorCrucePago('La venta ya no está esperando pago')
    if (venta.total !== pago.monto) throw new ErrorCrucePago('El monto del pago no coincide con la venta')
    if (await ventaTienePagoAsignado(ventaId)) throw new ErrorCrucePago('La venta ya tiene un pago asignado')

    await db.pagosRecibidos.update(pagoId, { estado: 'cruzado', ventaId })
    await db.ventas.update(ventaId, { estadoPago: 'verificado' })
  })
}

/** Marca un pago sin cruzar como descartado (p. ej. una devolución o un pago personal). */
export async function descartarPago(pagoId: number): Promise<void> {
  await db.transaction('rw', db.pagosRecibidos, async () => {
    const pago = await db.pagosRecibidos.get(pagoId)
    if (!pago) throw new ErrorCrucePago('El pago ya no existe')
    if (pago.estado !== 'sin_cruzar') throw new ErrorCrucePago('Solo se descartan pagos sin cruzar')
    await db.pagosRecibidos.update(pagoId, { estado: 'descartado' })
  })
}

// ─── Lectura no reactiva ──────────────────────────────────────────────────────

export async function obtenerResumenTransferencias(sesionId: number): Promise<ResumenTransferencias> {
  const [ventas, pagos] = await Promise.all([
    db.ventas.where('sesionCajaId').equals(sesionId).toArray(),
    db.pagosRecibidos.where('sesionCajaId').equals(sesionId).toArray(),
  ])
  return resumirTransferencias(ventas, pagos)
}

// ─── Hooks reactivos ──────────────────────────────────────────────────────────

/** Suscripción liveQuery genérica; devuelve `inicial` mientras carga o si falla. */
function useConsultaViva<T>(consulta: () => Promise<T>, deps: unknown[], inicial: T): T {
  const [valor, setValor] = useState<T>(inicial)
  useEffect(() => {
    const sub = liveQuery(consulta).subscribe({
      next: setValor,
      error: (err) => {
        console.error('[usePagosRecibidos]', err)
        setValor(inicial)
      },
    })
    return () => sub.unsubscribe()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps)
  return valor
}

const RESUMEN_VACIO: ResumenTransferencias = {
  confirmadas: { cantidad: 0, total: 0 },
  esperando: { cantidad: 0, total: 0 },
  sinCruzar: { cantidad: 0, total: 0 },
}

/** Confirmadas / esperando / sin cruzar de una sesión de caja (para el cierre). */
export function useResumenTransferencias(sesionId: number | undefined): ResumenTransferencias {
  return useConsultaViva(
    async () => (sesionId ? obtenerResumenTransferencias(sesionId) : RESUMEN_VACIO),
    [sesionId],
    RESUMEN_VACIO,
  )
}

/** Ventas por transferencia esperando pago en la sesión abierta, más recientes primero. */
export function useVentasEsperando(): Venta[] {
  return useConsultaViva(
    async () => {
      const sesionId = await obtenerSesionAbiertaId()
      if (!sesionId) return []
      const ventas = await db.ventas.where('sesionCajaId').equals(sesionId).filter(ventaEsperandoPago).toArray()
      return ventas.sort((a, b) => b.creadaEn.getTime() - a.creadaEn.getTime())
    },
    [],
    [] as Venta[],
  )
}

/** Pagos recibidos sin cruzar (de cualquier sesión), más recientes primero. */
export function usePagosSinCruzar(): PagoRecibido[] {
  return useConsultaViva(
    async () => {
      const pagos = await db.pagosRecibidos.where('estado').equals('sin_cruzar').toArray()
      return pagos.sort((a, b) => b.recibidoEn.getTime() - a.recibidoEn.getTime())
    },
    [],
    [] as PagoRecibido[],
  )
}

/** estadoPago vivo de una venta (para que la pantalla de éxito cambie sola al llegar el pago). */
export function useEstadoPagoVenta(ventaId: number | undefined): Venta['estadoPago'] {
  return useConsultaViva(
    async () => (ventaId ? (await db.ventas.get(ventaId))?.estadoPago : undefined),
    [ventaId],
    undefined as Venta['estadoPago'],
  )
}
