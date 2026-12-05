// Migración Dexie v18 → v19 con ventas ya existentes.
// Crea la base 'POSTienda' tal como queda en v18 (todas las tablas e índices
// acumulados de v1 a v18 en database.ts), guarda ventas y luego abre la app (v19).
import { describe, it, expect, beforeAll } from 'vitest'
import Dexie from 'dexie'

const ESQUEMA_V18: Record<string, string> = {
  categorias:       '++id, orden',
  productos:        '++id, categoriaId, nombre, codigoBarras, activo, esFantasma, fechaVencimiento',
  clientes:         '++id, nombre, activo',
  sesionCaja:       '++id, estado, abiertaEn',
  ventas:           '++id, sesionCajaId, clienteId, tipoPago, estado, creadaEn',
  detallesVenta:    '++id, ventaId, productoId',
  movimientosFiado: '++id, clienteId, ventaId, tipo, sesionCajaId, creadoEn',
  gastosCaja:       '++id, sesionCajaId, tipo',
  configTienda:     '++id',
  proveedores:      '++id, nombre, activo',
  comprasProveedor: '++id, proveedorId, sesionCajaId, creadaEn',
  detallesCompra:   '++id, compraId, productoId',
  pagosProveedor:   '++id, proveedorId, compraId, sesionCajaId, creadoEn',
  movimientosStock: '++id, productoId, tipo, ventaId, compraId, deviceId, sincronizado, creadoEn',
  mapeosSKU:        '++id, nombreProveedor, productoId, vecesUsado',
  configFiscal:     '++id',
  cuentasAbiertas:  '++id, estado, sesionCajaId, creadaEn',
  empleados:        '++id, activo, nombre',
  periodosNomina:   '++id, empleadoId, estado, fechaInicio',
  liquidacionesPrestaciones: '++id, empleadoId, tipo, periodo, estado',
  adelantosEmpleado: '++id, empleadoId, descontadoEn',
  pedidosDomicilio: '++id, ventaId, estado, sesionCajaId, creadoEn',
  catalogoPublico:  '++id',
  auditoriaAnulaciones: '++id, ventaId, usuarioRol, usuarioNombre, creadoEn',
  mermas:           '++id, productoId, tipo, sesionCajaId, creadoEn',
}

const ahora = new Date('2026-12-05T10:00:00')

beforeAll(async () => {
  const viejo = new Dexie('POSTienda')
  viejo.version(18).stores(ESQUEMA_V18)
  await viejo.open()
  await viejo.table('sesionCaja').add({ id: 1, montoApertura: 0, totalVentas: 0, totalEfectivo: 0, totalFiado: 0, totalGastos: 0, abiertaEn: ahora, estado: 'abierta' })
  await viejo.table('ventas').bulkAdd([
    // Efectivo: sin estadoPago
    { id: 1, sesionCajaId: 1, subtotal: 5000, descuento: 0, total: 5000, tipoPago: 'efectivo', estado: 'completada', creadaEn: ahora },
    // Transferencia de antes de la Fase 38: sin estadoPago
    { id: 2, sesionCajaId: 1, subtotal: 8000, descuento: 0, total: 8000, tipoPago: 'transferencia', estado: 'completada', creadaEn: ahora },
    // Transferencia ya verificada a mano
    { id: 3, sesionCajaId: 1, subtotal: 12000, descuento: 0, total: 12000, tipoPago: 'transferencia', estado: 'completada', estadoPago: 'verificado', notas: 'Nequi', creadaEn: ahora },
    // Transferencia pendiente de verificar
    { id: 4, sesionCajaId: 1, subtotal: 15000, descuento: 0, total: 15000, tipoPago: 'transferencia', estado: 'completada', estadoPago: 'pendiente_verificacion', notas: 'Nequi', creadaEn: ahora },
  ])
  await viejo.table('detallesVenta').add({ ventaId: 4, nombreProducto: 'Producto de prueba', cantidad: 1, precioUnitario: 15000, descuento: 0, subtotal: 15000, esProductoFantasma: false })
  viejo.close()
})

describe('migración Dexie v18 → v19', () => {
  it('abre en v19 sin perder ventas ni detalles', async () => {
    const { db } = await import('./database')
    await db.open()
    expect(db.verno).toBe(19)
    expect(await db.ventas.count()).toBe(4)
    expect(await db.detallesVenta.count()).toBe(1)
    expect(await db.sesionCaja.count()).toBe(1)
  })

  it('las ventas existentes conservan estadoPago tal cual (sin migración de datos)', async () => {
    const { db } = await import('./database')
    const ventas = await db.ventas.orderBy('id').toArray()
    expect(ventas.map((v) => [v.id, v.total, v.estadoPago])).toEqual([
      [1, 5000, undefined],
      [2, 8000, undefined],
      [3, 12000, 'verificado'],
      [4, 15000, 'pendiente_verificacion'],
    ])
  })

  it('crea la tabla pagosRecibidos vacía', async () => {
    const { db } = await import('./database')
    expect(await db.pagosRecibidos.count()).toBe(0)
  })

  it('el índice [estadoPago+total] cubre las ventas viejas que ya tenían estadoPago', async () => {
    const { db } = await import('./database')
    const esperando = await db.ventas.where('[estadoPago+total]').equals(['pendiente_verificacion', 15000]).toArray()
    expect(esperando.map((v) => v.id)).toEqual([4])
    const verificadas = await db.ventas.where('[estadoPago+total]').equals(['verificado', 12000]).toArray()
    expect(verificadas.map((v) => v.id)).toEqual([3])
    // Ventas sin estadoPago no entran al índice compuesto
    expect(await db.ventas.orderBy('[estadoPago+total]').count()).toBe(2)
  })
})
