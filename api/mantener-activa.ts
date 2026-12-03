/// <reference types="node" />
// Tarea programada de Vercel (vercel.json → "crons", una vez al día): llama a la función ping() de Supabase
// para que el plan gratis no pause el proyecto por inactividad. Si el proyecto ya estaba pausado, esto no lo
// reactiva: hay que restaurarlo en el dashboard.
//
// Vercel manda "Authorization: Bearer <CRON_SECRET>" en cada ejecución; sin esa clave responde 401, para que
// nadie más pueda dispararla.
export async function GET(request: Request): Promise<Response> {
  const secreto = process.env.CRON_SECRET
  if (!secreto || request.headers.get('authorization') !== `Bearer ${secreto}`) {
    return new Response('No autorizado', { status: 401 })
  }

  const url = process.env.VITE_SUPABASE_URL
  const clave = process.env.VITE_SUPABASE_ANON_KEY
  if (!url || !clave) {
    return new Response('Faltan VITE_SUPABASE_URL o VITE_SUPABASE_ANON_KEY', { status: 500 })
  }

  const respuesta = await fetch(`${url}/rest/v1/rpc/ping`, {
    method: 'POST',
    headers: { apikey: clave, 'Content-Type': 'application/json' },
    body: '{}',
  })
  const cuerpo = await respuesta.text()
  // Un error aquí queda en los logs de la función en Vercel.
  return new Response(`Supabase respondió ${respuesta.status}: ${cuerpo}`, { status: respuesta.ok ? 200 : 502 })
}
