-- Ping diario para que el plan gratis de Supabase no pause el proyecto por inactividad (unos 7 días sin
-- actividad). Lo llama la tarea programada de Vercel (api/mantener-activa.ts, vercel.json "crons").
-- No lee ni escribe ninguna tabla: solo hace que la base responda.
create or replace function public.ping()
returns integer
language sql
stable
set search_path = ''
as $$
  select 1;
$$;

revoke execute on function public.ping() from public;
grant execute on function public.ping() to anon, authenticated;
