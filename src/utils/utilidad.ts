// utilidad.ts — Cálculo puro de la utilidad estimada (sin base de datos, fácil de probar).
//
// Regla: la utilidad se calcula SOLO con las líneas que tienen costo registrado.
// Una línea «con costo» es la que guardó precioCompraSnapshot > 0 al venderse.
// Costo 0 o ausente = «sin costo registrado» (mismo criterio que ya usaban
// DashboardUtilidadNeta y el margen de ReportesPage; un costo 0 explícito no cuenta
// porque en la tienda 0 es el valor por defecto de un producto sin precio de compra).
//
// Sin costo en NINGUNA línea → no hay porcentaje ni monto: antes salía 100 %
// porque utilidad = ventas − 0.

export interface LineaUtilidad {
  productoId?: number
  nombreProducto: string
  cantidad: number
  subtotal: number
  precioCompraSnapshot?: number
}

export interface EntradaUtilidad {
  /** Líneas de las ventas COMPLETADAS (las anuladas no se pasan). */
  lineas: LineaUtilidad[]
  /** Total vendido de las ventas completadas (incluye líneas sin costo). */
  totalVentas: number
  gastos: number
  mermas: number
}

export interface ResultadoUtilidad {
  totalVentas: number
  /** Ventas de las líneas con costo registrado. */
  ventasConCosto: number
  /** Costo de ventas de esas mismas líneas. */
  cogs: number
  /** ventasConCosto − cogs. null si ninguna línea tiene costo. */
  utilidadBruta: number | null
  /** Entero 0–100 sobre ventasConCosto. null si ninguna línea tiene costo. */
  pctBruta: number | null
  /** utilidadBruta − gastos − mermas. null si ninguna línea tiene costo. */
  utilidadNeta: number | null
  /** Entero sobre ventasConCosto. null si ninguna línea tiene costo. */
  pctNeta: number | null
  gastos: number
  mermas: number
  itemsConCosto: number
  itemsSinCosto: number
  /** Productos DISTINTOS con al menos una línea sin costo (los fantasmas cuentan por nombre). */
  productosSinCosto: number
  /** % de las ventas que no tienen costo conocido (entero). */
  pctSinCosto: number
  /** true si ninguna línea tiene costo registrado. */
  sinCosto: boolean
}

export function tieneCostoRegistrado(l: Pick<LineaUtilidad, 'precioCompraSnapshot'>): boolean {
  return l.precioCompraSnapshot !== undefined && l.precioCompraSnapshot > 0
}

function clave(l: LineaUtilidad): string {
  return l.productoId ? `p${l.productoId}` : `f${l.nombreProducto.trim().toLowerCase()}`
}

export function calcularUtilidad({ lineas, totalVentas, gastos, mermas }: EntradaUtilidad): ResultadoUtilidad {
  let ventasConCosto = 0
  let cogs = 0
  let itemsConCosto = 0
  let itemsSinCosto = 0
  let ventasSinCosto = 0
  const sinCostoSet = new Set<string>()

  for (const l of lineas) {
    if (tieneCostoRegistrado(l)) {
      ventasConCosto += l.subtotal
      cogs += (l.precioCompraSnapshot as number) * l.cantidad
      itemsConCosto += 1
    } else {
      itemsSinCosto += 1
      ventasSinCosto += l.subtotal
      sinCostoSet.add(clave(l))
    }
  }

  const sinCosto = itemsConCosto === 0
  // Entero COP: el costo puede salir fraccionado en productos por gramo.
  const cogsEntero = Math.round(cogs)
  const utilidadBruta = sinCosto ? null : ventasConCosto - cogsEntero
  const utilidadNeta = utilidadBruta === null ? null : utilidadBruta - gastos - mermas
  const pct = (n: number | null) =>
    n === null || ventasConCosto <= 0 ? null : Math.round((n / ventasConCosto) * 100)

  return {
    totalVentas,
    ventasConCosto,
    cogs: cogsEntero,
    utilidadBruta,
    pctBruta: pct(utilidadBruta),
    utilidadNeta,
    pctNeta: pct(utilidadNeta),
    gastos,
    mermas,
    itemsConCosto,
    itemsSinCosto,
    productosSinCosto: sinCostoSet.size,
    pctSinCosto: totalVentas > 0 ? Math.round((ventasSinCosto / totalVentas) * 100) : 0,
    sinCosto,
  }
}

/** «1 producto sin costo registrado» / «3 productos sin costo registrado». */
export function textoProductosSinCosto(n: number): string {
  return `${n} ${n === 1 ? 'producto' : 'productos'} sin costo registrado`
}
