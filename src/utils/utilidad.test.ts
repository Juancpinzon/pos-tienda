import { describe, it, expect } from 'vitest'
import { calcularUtilidad, textoProductosSinCosto, tieneCostoRegistrado, type LineaUtilidad } from './utilidad'

const l = (o: Partial<LineaUtilidad> & { subtotal: number }): LineaUtilidad => ({
  productoId: 1, nombreProducto: 'P', cantidad: 1, ...o,
})

describe('calcularUtilidad', () => {
  it('todas con costo: porcentaje sobre ventas y sin aviso', () => {
    const r = calcularUtilidad({
      lineas: [
        l({ productoId: 1, cantidad: 2, subtotal: 10_000, precioCompraSnapshot: 3_500 }),
        l({ productoId: 2, cantidad: 1, subtotal: 5_000, precioCompraSnapshot: 3_500 }),
      ],
      totalVentas: 15_000, gastos: 0, mermas: 0,
    })
    expect(r.sinCosto).toBe(false)
    expect(r.cogs).toBe(10_500)
    expect(r.utilidadBruta).toBe(4_500)
    expect(r.pctBruta).toBe(30)
    expect(r.utilidadNeta).toBe(4_500)
    expect(r.productosSinCosto).toBe(0)
    expect(r.pctSinCosto).toBe(0)
  })

  it('ninguna con costo: sin porcentaje ni monto (antes salía 100 %)', () => {
    const r = calcularUtilidad({
      lineas: [l({ subtotal: 7_400 }), l({ productoId: 2, subtotal: 17_500, precioCompraSnapshot: 0 })],
      totalVentas: 24_900, gastos: 0, mermas: 0,
    })
    expect(r.sinCosto).toBe(true)
    expect(r.pctNeta).toBeNull()
    expect(r.pctBruta).toBeNull()
    expect(r.utilidadNeta).toBeNull()
    expect(r.utilidadBruta).toBeNull()
    expect(r.productosSinCosto).toBe(2)
    expect(r.pctSinCosto).toBe(100)
  })

  it('mixto: porcentaje solo sobre la parte con costo y avisa productos distintos', () => {
    const r = calcularUtilidad({
      lineas: [
        l({ productoId: 1, subtotal: 10_000, precioCompraSnapshot: 7_000 }), // 30 %
        l({ productoId: 2, subtotal: 5_000 }),
        l({ productoId: 2, subtotal: 5_000 }),                                // mismo producto, 2 líneas
        l({ productoId: undefined, nombreProducto: 'Fantasma', subtotal: 2_000 }),
      ],
      totalVentas: 22_000, gastos: 0, mermas: 0,
    })
    expect(r.ventasConCosto).toBe(10_000)
    expect(r.pctBruta).toBe(30)
    expect(r.pctNeta).toBe(30)
    expect(r.itemsSinCosto).toBe(3)
    expect(r.productosSinCosto).toBe(2) // producto 2 + fantasma, no 3 líneas
    expect(r.pctSinCosto).toBe(55)      // 12.000 de 22.000
  })

  it('resta gastos y mermas de la utilidad con costo', () => {
    const r = calcularUtilidad({
      lineas: [l({ subtotal: 10_000, precioCompraSnapshot: 7_000 })],
      totalVentas: 10_000, gastos: 500, mermas: 500,
    })
    expect(r.utilidadBruta).toBe(3_000)
    expect(r.utilidadNeta).toBe(2_000)
    expect(r.pctNeta).toBe(20)
  })

  it('producto vendido cero veces: sin líneas no hay costo ni aviso', () => {
    const r = calcularUtilidad({ lineas: [], totalVentas: 0, gastos: 0, mermas: 0 })
    expect(r.sinCosto).toBe(true)
    expect(r.pctNeta).toBeNull()
    expect(r.productosSinCosto).toBe(0)
    expect(r.pctSinCosto).toBe(0)
  })

  it('costo cero explícito NO cuenta como registrado; 1 peso sí (borde)', () => {
    expect(tieneCostoRegistrado({ precioCompraSnapshot: 0 })).toBe(false)
    expect(tieneCostoRegistrado({ precioCompraSnapshot: undefined })).toBe(false)
    expect(tieneCostoRegistrado({ precioCompraSnapshot: 1 })).toBe(true)
  })

  it('costo fraccionado por gramo se redondea a peso entero', () => {
    const r = calcularUtilidad({
      lineas: [l({ cantidad: 250, subtotal: 2_000, precioCompraSnapshot: 6.5 })],
      totalVentas: 2_000, gastos: 0, mermas: 0,
    })
    expect(Number.isInteger(r.cogs)).toBe(true)
    expect(r.cogs).toBe(1_625)
    expect(r.utilidadBruta).toBe(375)
  })

  it('utilidad negativa se conserva (vender bajo costo)', () => {
    const r = calcularUtilidad({
      lineas: [l({ subtotal: 1_000, precioCompraSnapshot: 1_500 })],
      totalVentas: 1_000, gastos: 0, mermas: 0,
    })
    expect(r.utilidadBruta).toBe(-500)
    expect(r.pctBruta).toBe(-50)
  })
})

describe('textoProductosSinCosto', () => {
  it('singular y plural', () => {
    expect(textoProductosSinCosto(1)).toBe('1 producto sin costo registrado')
    expect(textoProductosSinCosto(3)).toBe('3 productos sin costo registrado')
  })
})
