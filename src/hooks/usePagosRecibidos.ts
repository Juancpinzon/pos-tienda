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
import {
  candidatasParaPago,
  decidirCruce,
  decidirCruceVenta,
  normalizarVentanaMin,
  pagosCandidatosParaVenta,
  pagosRivalesDeVenta,
  ventasCercanasAPago,
} from '../lib/pagos/cruce'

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

/** Ventas esperando con ese monto (índice [estadoPago+total]) y las que ya tienen pago. */
async function ventasEsperandoDeMonto(monto: number): Promise<{ esperando: Venta[]; conPago: Set<number> }> {
  const esperando = await db.ventas.where('[estadoPago+total]').equals(['pendiente_verificacion', monto]).toArray()
  return { esperando, conPago: await ventasConPagoAsignado(esperando.map((v) => v.id as number)) }
}

/** Pagos sin cruzar de ese monto (índice [estado+monto]). */
function pagosSinCruzarDeMonto(monto: number): Promise<PagoRecibido[]> {
  return db.pagosRecibidos.where('[estado+monto]').equals(['sin_cruzar', monto]).toArray()
}

/**
 * Sentido (a): ventas candidatas para un pago que acaba de llegar: creadas en la ventana ANTES
 * del pago y, además, las guardadas DESPUÉS de la hora del pago pero antes de procesarlo
 * (`procesadoEn`, también dentro de la ventana). Esas últimas existen cuando la hora del pago se
 * tomó antes de que entrara a la base (notificación con retraso, o una venta guardada en ese
 * instante): el cruce al guardar la venta (b) no lo vio porque el pago aún no estaba.
 */
async function buscarCandidatas(monto: number, recibidoEn: Date, ventanaMin: number, procesadoEn: Date): Promise<Venta[]> {
  const { esperando, conPago } = await ventasEsperandoDeMonto(monto)
  const antes = candidatasParaPago({ monto, recibidoEn }, esperando, ventanaMin, conPago)
  const despues = ventasCercanasAPago({ monto, recibidoEn }, esperando, ventanaMin, conPago)
    .filter((v) => v.creadaEn.getTime() > recibidoEn.getTime() && v.creadaEn.getTime() <= procesadoEn.getTime())
  return [...despues, ...antes].sort((a, b) => b.creadaEn.getTime() - a.creadaEn.getTime())
}

/** Ventas que le sirven a un pago en cualquiera de los dos sentidos (panel y desempate). */
async function buscarVentasCercanas(monto: number, recibidoEn: Date, ventanaMin: number): Promise<Venta[]> {
  const { esperando, conPago } = await ventasEsperandoDeMonto(monto)
  return ventasCercanasAPago({ monto, recibidoEn }, esperando, ventanaMin, conPago)
}

/**
 * Ventas esperando del mismo monto en la caja abierta pero FUERA de la ventana: el encargado
 * puede elegirlas a mano si sabe que son esas (el cruce automático nunca las toma).
 */
async function buscarVentasFueraDeVentana(monto: number, cercanas: Venta[]): Promise<Venta[]> {
  const sesionId = await obtenerSesionAbiertaId()
  if (!sesionId) return []
  const { esperando, conPago } = await ventasEsperandoDeMonto(monto)
  const yaListadas = new Set(cercanas.map((v) => v.id))
  return esperando
    .filter((v) => v.sesionCajaId === sesionId && ventaEsperandoPago(v) && !conPago.has(v.id as number) && !yaListadas.has(v.id))
    .sort((a, b) => b.creadaEn.getTime() - a.creadaEn.getTime())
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
    const candidatas = await buscarCandidatas(detectado.monto, recibidoEn, config.ventanaMin, new Date())
    const decision = decidirCruce(candidatas)
    if (decision.tipo === 'unica') {
      // Pareja única también del lado de la venta: si otro pago sin cruzar del mismo monto, que
      // llegó antes que este, está a la ventana o menos de esa venta (antes o después de ella),
      // no se sabe cuál es: elige el encargado.
      const otrosPagos = pagosRivalesDeVenta(
        candidatas[0], await pagosSinCruzarDeMonto(detectado.monto), config.ventanaMin, pagoId, recibidoEn,
      )
      if (otrosPagos.length > 0) {
        return { tipo: 'empate' as const, pagoId, ventaIds: [decision.ventaId], monto: detectado.monto }
      }
      await asignarPagoAVenta(pagoId, decision.ventaId)
      return { tipo: 'cruzado' as const, pagoId, ventaId: decision.ventaId, monto: detectado.monto }
    }
    if (decision.tipo === 'empate') {
      return { tipo: 'empate' as const, pagoId, ventaIds: decision.ventaIds, monto: detectado.monto }
    }
    return { tipo: 'sin_cruzar' as const, pagoId, monto: detectado.monto }
  })
}

export type ResultadoCruceVenta =
  | { tipo: 'aviso_apagado' }                                    // "Aviso de pagos" apagado: no se toca nada
  | { tipo: 'no_aplica' }                                        // No es una venta esperando pago (o ya tiene uno)
  | { tipo: 'sin_coincidencia'; ventaId: number; monto: number } // Sigue esperando el pago
  | { tipo: 'cruzado'; pagoId: number; ventaId: number; monto: number }
  | { tipo: 'empate'; ventaId: number; pagoIds: number[]; monto: number }

/**
 * Sentido (b): se acaba de guardar una venta a transferencia y el pago pudo llegar ANTES.
 * Busca pagos sin cruzar del mismo monto recibidos en [creadaEn - ventana, creadaEn].
 * Cruza solo si hay uno y ese pago no le sirve también a otra venta esperando.
 * Con el aviso apagado no lee ni escribe nada más. Atómico con el sentido (a): las dos
 * transacciones usan ventas + pagosRecibidos en 'rw', así que no corren a la vez.
 */
export async function cruzarVentaNueva(ventaId: number): Promise<ResultadoCruceVenta> {
  const config = await obtenerConfigAviso()
  if (!config.activo) return { tipo: 'aviso_apagado' }

  return db.transaction('rw', [db.pagosRecibidos, db.ventas], async (): Promise<ResultadoCruceVenta> => {
    const venta = await db.ventas.get(ventaId)
    if (!venta || !ventaEsperandoPago(venta) || (await ventaTienePagoAsignado(ventaId))) return { tipo: 'no_aplica' }

    const monto = venta.total
    const sinCruzar = await pagosSinCruzarDeMonto(monto)
    const pagos = pagosCandidatosParaVenta(venta, sinCruzar, config.ventanaMin)
    const decision = decidirCruceVenta(pagos)
    if (decision.tipo === 'sin_coincidencia') return { tipo: 'sin_coincidencia', ventaId, monto }
    if (decision.tipo === 'empate') return { tipo: 'empate', ventaId, pagoIds: decision.pagoIds, monto }

    // Pareja única del lado de la venta: ¿otro pago sin cruzar cerca de ella, aunque haya llegado
    // DESPUÉS (por ejemplo uno que quedó en empate)? Entonces no se sabe cuál es: elige el encargado.
    const otrosPagos = pagosRivalesDeVenta(venta, sinCruzar, config.ventanaMin, decision.pagoId)
    if (otrosPagos.length > 0) {
      return { tipo: 'empate', ventaId, pagoIds: [decision.pagoId, ...otrosPagos.map((p) => p.id as number)], monto }
    }

    // Pareja única también del lado del pago: ¿otra venta esperando cerca de ese pago?
    const rivales = (await buscarVentasCercanas(monto, pagos[0].recibidoEn, config.ventanaMin))
      .filter((v) => v.id !== ventaId)
    if (rivales.length > 0) return { tipo: 'empate', ventaId, pagoIds: [decision.pagoId], monto }

    await asignarPagoAVenta(decision.pagoId, ventaId)
    return { tipo: 'cruzado', pagoId: decision.pagoId, ventaId, monto }
  })
}

/** Ventas que le sirven a un pago sin cruzar, en los dos sentidos (para el modal de desempate). */
export async function obtenerCandidatasDePago(pagoId: number): Promise<Venta[]> {
  const pago = await db.pagosRecibidos.get(pagoId)
  if (!pago || pago.estado !== 'sin_cruzar') return []
  const { ventanaMin } = await obtenerConfigAviso()
  return buscarVentasCercanas(pago.monto, pago.recibidoEn, ventanaMin)
}

/** Pago sin cruzar con sus ventas posibles: dentro de la ventana y, aparte, fuera de ella. */
async function pagoConCandidatas(pago: PagoRecibido, ventanaMin: number): Promise<PagoConCandidatas> {
  const candidatas = await buscarVentasCercanas(pago.monto, pago.recibidoEn, ventanaMin)
  return { pago, candidatas, fueraDeVentana: await buscarVentasFueraDeVentana(pago.monto, candidatas) }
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
  candidatas: Venta[]     // Dentro de la ventana (en los dos sentidos). 2+ = empate (elige el encargado)
  fueraDeVentana: Venta[] // Mismo monto, esperando, en la caja abierta, pero lejos en el tiempo: solo a mano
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
        res.push(await pagoConCandidatas(pago, ventanaMin))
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
      const { ventanaMin } = await obtenerConfigAviso()
      return pagoConCandidatas(pago, ventanaMin)
    },
    [pagoId],
    undefined as PagoConCandidatas | null | undefined,
  )
}
