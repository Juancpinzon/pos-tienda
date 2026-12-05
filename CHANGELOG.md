# CHANGELOG

## 2026-12-05
- Arreglo en `ModalCobro`: faltaban los imports de `toast` (react-hot-toast) y `ModalActivarBasico`. Con el modo demo agotado, el cobro abría un componente que no existía y la pantalla se caía. Commit independiente para poder subirlo solo.
- CLAUDE.md al día con el código (DB v18→v19, `Venta` con `tarjeta`/`subtipoTarjeta`/`deviceId`, campos de notificaciones en `ConfigTienda`) y con el diseño aprobado del Aviso de pagos — Paso A: tabla `pagosRecibidos`, significado de `Venta.estadoPago` (se reutiliza: `pendiente_verificacion` = esperando, `verificado` = confirmado) y Flujo 7. Se agrega `docs/aviso-pagos-transferencia.md` (diseño de Juan).
- Aviso de pagos, base de datos: Dexie v19 con la tabla `pagosRecibidos` y el índice `[estadoPago+total]` en `ventas` (solo índices, sin tocar datos), hook `usePagosRecibidos` (registrar, cruzar con validación atómica, descartar, resúmenes) y primer runner de pruebas del repo: `vitest` + `fake-indexeddb` (`npm test`), con prueba de la migración v18→v19 usando ventas existentes.
- Aviso de pagos, lector: `src/lib/pagos/parser.ts` reconoce la notificación real de Nequi por Bre-B («Te enviaron $10.000…») filtrando por paquete de la app; el monto sale como entero COP (punto de miles) y cualquier formato dudoso se ignora. 36 pruebas, incluidos casos negativos.
- Aviso de pagos, cruce: `src/lib/pagos/cruce.ts` cruza pago ↔ venta por monto exacto y ventana de tiempo (10 min por defecto, configurable de 5 a 60, decisión de Juan del 2026-12-05); una coincidencia cruza, empate deja elegir al encargado y sin coincidencia queda `sin_cruzar`. `ingresarNotificacion` en `usePagosRecibidos` lo hace en una transacción y no hace nada si el aviso está apagado.

## 2026-12-03
- Keepalive de Supabase: `api/mantener-activa.ts` + cron diario (`0 12 * * *`) en `vercel.json`, con el patrón de Bien Montado, para que el plan gratis no pause el proyecto. Usa `CRON_SECRET`, `VITE_SUPABASE_URL` y `VITE_SUPABASE_ANON_KEY` (variables de Vercel producción).
- Migración `20261203_crear_funcion_ping.sql` (función `public.ping()`): creada en el repo, NO aplicada; la aplica Juan.
