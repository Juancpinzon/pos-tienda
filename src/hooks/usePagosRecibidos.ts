// Hook y funciones del Aviso de pagos por transferencia (Fase 43, Paso A)
//
// Toda la lectura/escritura de pagosRecibidos pasa por aquí (regla: a la DB solo por hooks).
// Reutiliza Venta.estadoPago de la Fase 38:
//   'pendiente_verificacion' = esperando el pago · 'verificado' = pago confirmado

import { useEffect, useState } from 'react'
import { liveQuery } from 'dexie'
import { db } from '../db/database'
import type { PagoRecibido, Venta } from '../db/schema'
import { parsearNotificacion, type NotificacionEntrante } from '../lib/pagos/parser'
import { candidatasParaPago, decidirCruce, normalizarVentanaMin } from '../lib/pagos/cruce'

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

// ─── Entrada de notificaciones + cruce automático ─────────────────────────────

export type ResultadoNotificacion =
  | { tipo: 'aviso_apagado' }                                  // "Aviso de pagos" apagado: no se guarda nada
  | { tipo: 'ignorada' }                                       // No es un pago reconocido
  | { tipo: 'cruzado'; pagoId: number; ventaId: number; monto: number }
  | { tipo: 'empate'; pagoId: number; ventaIds: number[]; monto: number }
  | { tipo: 'sin_cruzar'; pagoId: number; monto: number }

/** Configuración del aviso leída de ConfigTienda (con defaults). */
export async function obtenerConfigAviso(): Promise<{ activo: boolean; ventanaMin: number; voz: boolean }> {
  const cfg = await db.configTienda.get(1)
  return {
    activo: cfg?.avisoPagosActivo === true,
    ventanaMin: normalizarVentanaMin(cfg?.ventanaCruceMin),
    voz: cfg?.avisoPagosVoz === true,
  }
}

/** Ids de ventas (de la lista dada) que ya tienen un pago cruzado. */
async function ventasConPagoAsignado(ventaIds: number[]): Promise<Set<number>> {
  if (ventaIds.length === 0) return new Set()
  const pagos = await db.pagosRecibidos.where('ventaId').anyOf(ventaIds).filter((p) => p.estado === 'cruzado').toArray()
  return new Set(pagos.map((p) => p.ventaId as number))
}

/** Ventas candidatas para un pago (monto exacto + ventana). Usa el índice [estadoPago+total]. */
async function buscarCandidatas(monto: number, recibidoEn: Date, ventanaMin: number): Promise<Venta[]> {
  const esperando = await db.ventas.where('[estadoPago+total]').equals(['pendiente_verificacion', monto]).toArray()
  const conPago = await ventasConPagoAsignado(esperando.map((v) => v.id as number))
  return candidatasParaPago({ monto, recibidoEn }, esperando, ventanaMin, conPago)
}

/**
 * Punto de entrada de una notificación de pago (Paso A: simulador; Paso B: lector nativo).
 * Con el aviso apagado no hace nada. Si el texto es un pago reconocido, lo guarda y lo cruza
 * en una sola transacción (dos notificaciones simultáneas no cruzan la misma venta).
 */
export async function ingresarNotificacion(
  notificacion: NotificacionEntrante,
  recibidoEn: Date = new Date(),
): Promise<ResultadoNotificacion> {
  const config = await obtenerConfigAviso()
  if (!config.activo) return { tipo: 'aviso_apagado' }

  const detectado = parsearNotificacion(notificacion)
  if (!detectado) return { tipo: 'ignorada' }

  return db.transaction('rw', [db.pagosRecibidos, db.ventas, db.sesionCaja], async () => {
    const pagoId = await registrarPagoRecibido({
      fuente: detectado.fuente,
      monto: detectado.monto,
      textoOriginal: [notificacion.titulo, notificacion.texto].filter(Boolean).join(' — '),
      recibidoEn,
      sesionCajaId: await obtenerSesionAbiertaId(),
    })
    const decision = decidirCruce(await buscarCandidatas(detectado.monto, recibidoEn, config.ventanaMin))
    if (decision.tipo === 'unica') {
      await asignarPagoAVenta(pagoId, decision.ventaId)
      return { tipo: 'cruzado' as const, pagoId, ventaId: decision.ventaId, monto: detectado.monto }
    }
    if (decision.tipo === 'empate') {
      return { tipo: 'empate' as const, pagoId, ventaIds: decision.ventaIds, monto: detectado.monto }
    }
    return { tipo: 'sin_cruzar' as const, pagoId, monto: detectado.monto }
  })
}

/** Candidatas actuales para un pago sin cruzar (para el modal de desempate). */
export async function obtenerCandidatasDePago(pagoId: number): Promise<Venta[]> {
  const pago = await db.pagosRecibidos.get(pagoId)
  if (!pago || pago.estado !== 'sin_cruzar') return []
  const { ventanaMin } = await obtenerConfigAviso()
  return buscarCandidatas(pago.monto, pago.recibidoEn, ventanaMin)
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

export interface PagoConCandidatas {
  pago: PagoRecibido
  candidatas: Venta[] // 0 = no hay venta que cuadre; 2+ = empate (elige el encargado)
}

/** Pagos sin cruzar con sus ventas candidatas actuales (indicador de pendientes). */
export function usePagosSinCruzarConCandidatas(): PagoConCandidatas[] {
  return useConsultaViva(
    async () => {
      const { ventanaMin } = await obtenerConfigAviso()
      const pagos = await db.pagosRecibidos.where('estado').equals('sin_cruzar').toArray()
      pagos.sort((a, b) => b.recibidoEn.getTime() - a.recibidoEn.getTime())
      const res: PagoConCandidatas[] = []
      for (const pago of pagos) {
        res.push({ pago, candidatas: await buscarCandidatas(pago.monto, pago.recibidoEn, ventanaMin) })
      }
      return res
    },
    [],
    [] as PagoConCandidatas[],
  )
}

/** Pago + candidatas en vivo para el modal de desempate. undefined = cargando; null = el pago ya no está sin cruzar. */
export function useDesempate(pagoId: number | undefined): PagoConCandidatas | null | undefined {
  return useConsultaViva(
    async () => {
      if (!pagoId) return null
      const pago = await db.pagosRecibidos.get(pagoId)
      if (!pago || pago.estado !== 'sin_cruzar') return null
      return { pago, candidatas: await obtenerCandidatasDePago(pagoId) }
    },
    [pagoId],
    undefined as PagoConCandidatas | null | undefined,
  )
}
