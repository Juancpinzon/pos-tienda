# CHANGELOG

## 2026-12-03
- Keepalive de Supabase: `api/mantener-activa.ts` + cron diario (`0 12 * * *`) en `vercel.json`, con el patrón de Bien Montado, para que el plan gratis no pause el proyecto. Usa `CRON_SECRET`, `VITE_SUPABASE_URL` y `VITE_SUPABASE_ANON_KEY` (variables de Vercel producción).
- Migración `20261203_crear_funcion_ping.sql` (función `public.ping()`): creada en el repo, NO aplicada; la aplica Juan.
