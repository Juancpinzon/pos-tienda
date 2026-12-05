# Aviso de pagos por transferencia — diseño

Fecha: 3 de diciembre de 2026 (actualizado 5 dic 2026). Estado: **Paso A en producción desde el 5 dic 2026 (commit `05ac8e11`), con el aviso APAGADO por defecto.** Siguiente: **Paso B (complemento nativo Android)** cuando termine la prueba con MacroDroid, que sigue **funcionando** desde el 4 dic 2026.

## Nota para la obrera (5 dic 2026) — leer primero

- Este diseño se hizo leyendo una versión del CLAUDE.md de marzo de 2026. El CLAUDE.md del repo es más nuevo (1.601 líneas) y **manda sobre este documento**.
- El CLAUDE.md del repo **ya tiene un campo `estadoPago` en `Venta`** (línea 266 aprox.). Antes de agregar nada, revisar qué significa hoy ese campo y dónde se usa:
  - Si ya cubre "esperando / confirmado" para transferencias → reutilizarlo.
  - Si significa otra cosa → proponer otro nombre y **reportar antes de cambiar**.
- El CLAUDE.md del repo tiene una sección "Notificaciones en ConfigModal" (línea 751 aprox.). La sección "Aviso de pagos" debe ir junto a ella o integrarse ahí, sin duplicar.
- Cualquier diferencia entre este diseño y el código real: reportar antes de seguir.

## Objetivo

Reemplazar el datáfono Bold SonoQR (anuncia en voz alta el valor recibido por QR/Bre-B) sin pagar comisión, y cerrar el fraude del "pantallazo" falso de Nequi/Daviplata: el encargado entrega solo cuando el sistema confirma que la plata llegó.

Valor vendible: no es la voz, es el **control** (pago amarrado a la venta + cuadre de transferencias en el cierre de caja). La voz va incluida.

## Decisiones tomadas

- Va dentro del POS (`pos-tienda`), no en Admin-Negocio.
- Fuente del aviso: la **notificación push** de la app Nequi / Daviplata / banco en el celular Android del punto. Se descartó el correo del banco como fuente principal (más lento) y Callmebot/WhatsApp como control de seguridad (solo repite el mismo dato).
- Solo Android. iOS no permite leer notificaciones de otras apps.
- Las tarjetas siguen necesitando un adquirente con comisión; esto solo reemplaza QR/transferencias.
- Para Nequi, recomendado usar QR Negocios (sin comisión en QR, alertas SMS a empleados).
- Banco de Bogotá **no avisa** las transferencias recibidas con la configuración actual (ni push, ni correo, ni SMS). Como mucho ofrecería SMS, que se puede falsificar. Recomendación: recibir los pagos del punto en Nequi.

## Hallazgos de la prueba (3–4 dic 2026)

Transferencia de prueba de $10.000 por Bre-B a una cuenta Nequi:

- **Notificación de la app Nequi**
  - Título: `Te enviaron plata por Bre-B`
  - Texto: `Te enviaron $10.000. Entra a tu app y revisa tu saldo.`
  - **No dice "recib"**: el primer filtro de MacroDroid ("contiene recib") no disparó. Filtro corregido: "contiene enviaron".
  - **No trae el nombre de quien paga**, solo el monto. El cruce con la venta tiene que ser por **monto + hora**; la regla de que el encargado elija cuando hay empates pasa a ser obligatoria, y gana peso la opción de monto único.
  - El monto viene con punto de miles (`$10.000`): el lector debe interpretarlo como entero en COP, no como decimal.
- **El "$" se lee como "dólares"** con el motor de voz en español (España). Solución: extraer solo el número y armar la frase propia con "pesos". En el producto, la frase la arma la app (nunca leer el texto crudo de la notificación).
- **Nequi también manda correo** por cada pago Bre-B (asunto/texto: `¡Recibiste plata por Bre-B!`). Sirve como respaldo o verificación si la notificación push falla.
- Pendiente: texto de Nequi para pagos Nequi→Nequi por número y por QR (puede ser distinto al de Bre-B), Nequi Negocios (puede ser otra app) y Daviplata.

### Configuración de MacroDroid que funciona (4 dic 2026)

Macro "Aviso de pagos", versión gratuita:
1. **Disparador:** Notificación recibida — apps Nequi Colombia y Banco de Bogotá — contiene `enviaron`.
2. **Acción 1:** Manipulación de texto → Extraer texto. Origen `{notification}`, patrón `[0-9]+(\.[0-9]{3})*`, primera coincidencia → variable local `monto` (cadena).
3. **Acción 2:** Hablar texto `Recibiste {lv=monto} pesos` — español (España), encolar si ya está hablando, omitir emojis, sin dígitos individuales.
4. MacroDroid con acceso a notificaciones y sin optimización de batería.

Resultado: dice "Recibiste diez mil pesos".

## Diseño

### Captura
- Fase de prueba: MacroDroid (configuración de arriba). Sirve para medir confiabilidad y ver el texto exacto de cada notificación.
- Fase producto: complemento nativo de Capacitor con `NotificationListenerService` dentro del mismo APK del POS.
- Filtrar **por paquete de la app** (no por texto) para que nadie pueda hacerlo sonar desde fuera. El texto se usa solo para extraer el monto (misma expresión regular). No usar SMS como fuente del aviso por voz (falsificables).
- La voz y una cola de pagos deben vivir en la parte nativa: con el POS cerrado no corre el código de React. Al abrir el POS, la cola pasa a Dexie y se hace el cruce.
- El usuario debe quitarle la optimización de batería a la app.

### Datos (Dexie primero, Supabase opcional)
Cambios de schema — actualizar CLAUDE.md antes de implementar:
- Nueva tabla `pagosRecibidos`: `id`, `fuente` (nequi | daviplata | bancolombia | banco_bogota | otro), `monto`, `pagador?` (Nequi no lo envía), `textoOriginal`, `recibidoEn`, `ventaId?`, `estado` (sin_cruzar | cruzado | descartado), `sesionCajaId?`.
- `Venta`: estado de pago para ventas con `tipoPago = 'transferencia'` (`esperando` | `confirmado`). **Revisar primero el campo `estadoPago` que ya existe** (ver nota al inicio).

### Cruce pago ↔ venta (local, sin internet)
1. La venta por transferencia se registra de inmediato como `esperando` (nunca bloquea la venta).
2. Llega la notificación → se crea `PagoRecibido`.
3. Se busca una venta `esperando` con el mismo monto en una ventana de tiempo reciente.
   - Una coincidencia → se cruza, se marca `confirmado` y se anuncia en voz alta: "Venta pagada, 85.000 pesos".
   - Varias coincidencias → el encargado elige (obligatorio: no hay nombre del pagador para desempatar).
   - Ninguna → el pago queda `sin_cruzar` y se anuncia igual ("Recibiste 85.000 pesos").
4. Opción por evaluar: monto único (sumar unos pesos al cobro) para evitar empates; depende de que el cliente digite el monto exacto o de QR con monto incluido.

### Cierre de caja
`SesionCaja` suma: transferencias confirmadas, ventas por transferencia aún `esperando` y pagos `sin_cruzar`.

### Supabase
Sincroniza `pagosRecibidos` para que el dueño vea desde cualquier lado lo que entra en cada punto (multi-tienda). Depende del aislamiento por tienda (RLS, Fase 2).

## Plan de construcción

### Paso A — dentro de la app (React + Dexie), sin nada nativo
1. Verificar schema, ModalCobro, CerrarCaja y ConfigModal contra el CLAUDE.md del repo; reportar diferencias.
2. Actualizar CLAUDE.md: tabla `pagosRecibidos`, estado de pago de la venta, "Flujo 7: Venta por transferencia con aviso".
3. Dexie: nueva versión del schema + hook `usePagosRecibidos` (a la DB solo por hooks).
4. `src/lib/pagos/parser.ts`: (app de origen, texto) → `{ fuente, monto }`; regla de Nequi con el texto real; monto como entero COP; pruebas.
5. `src/lib/pagos/cruce.ts`: monto + ventana de tiempo; empate → elegir; sin coincidencia → `sin_cruzar`; pruebas.
6. UI: transferencia queda "esperando" sin bloquear; indicador de pendientes; modal de desempate; cierre de caja con confirmadas / esperando / sin cruzar; sección "Aviso de pagos" en ConfigModal. Distribución celular y PC/tablet.
7. Botón de simulación de notificación ("Te enviaron $10.000"), solo en desarrollo.

### Paso B — complemento nativo Android (Capacitor)
`NotificationListenerService` propio en `android/`: filtro por paquete, voz nativa, cola nativa que se vacía a Dexie al abrir el POS. Solo en el APK; oculto en la PWA (usar `useCapacitor()`).

**Nota para el Paso B (Juan, 5 dic 2026; NO cambia el Paso A):** con el aviso ENCENDIDO, la pregunta «¿Por cuál plataforma llegó la transferencia?» del cobro debería volverse **opcional**. La notificación ya dice de qué app viene, porque el filtro por paquete identifica la plataforma (`PagoRecibido.fuente`). Hoy el cobro por transferencia exige elegir plataforma (`ModalCobro`: `puedeConfirmar` pide `plataforma !== null`) y la guarda en `Venta.notas`. Esa regla no se toca en el Paso A. Al hacer el Paso B, decidir cómo se llena `Venta.notas` cuando el tendero no elige plataforma (por ejemplo, con la `fuente` del pago al cruzar). Con el aviso APAGADO la pregunta sigue obligatoria, como en la Fase 38.

### Paso C — Supabase
Tabla `pagos_recibidos` + sincronización, después de la Fase 2 (RLS).

**Nota para el Paso C (Juan, 5 dic 2026):** hoy `tieneDatafono` (`ConfigTienda`) **no se sincroniza entre dispositivos**: `pushConfigTienda` no lo envía y no hay pull de la configuración (`sync.ts`), así que cada celular o PC tiene el suyo y hay que encenderlo en cada uno. Debe resolverse en el Paso C **junto con** `estadoPago` (hoy solo local: `sync.ts` solo sube `tipo_pago`) y la tabla `pagosRecibidos`/`pagos_recibidos`.

## Riesgos y límites

- Depende del texto de la notificación: si Nequi/Daviplata lo cambian, hay que ajustar el lector (ya pasó en la prueba: el texto no era el esperado).
- Android puede matar el servicio en segundo plano.
- Verificar la política de Google Play sobre el permiso de acceso a notificaciones antes de la Fase 25 (Play Store).
- Si el celular del punto tiene la cuenta personal del dueño, el encargado tiene acceso a su plata → preferir Nequi Negocios con empleados.
- Si falla y pasa un fraude, el cliente culpa al proveedor del software: comunicarlo como ayuda de verificación, no como garantía.

## Pasos del negocio

1. Prueba con MacroDroid (3–4 semanas, desde el 4 dic 2026).
2. Medir: demora, caídas, notificaciones que no sonaron.
3. Hablar con 5–10 tenderos que usen Bold o QR (empezando por el tendero del piloto): ¿pagarían por registro + cuadre?
4. Si sale bien: Paso B y C. En paralelo, Fase 25 (Play Store), requisito para vender.

## Infraestructura (3 dic 2026)

- Proyecto Supabase `pos-tienda` (ref `kzyebyztrlupzoyvqyhq`, us-west-2) transferido de la organización "AI con Juan" (juancpinzonz) a la organización "cuatlo" (cuatlico44@gmail.com, Owner) y reactivado. La URL no cambió.
- cuatlo queda con dos activos: AgroNausa y pos-tienda (Cartera y Propiedad Horizontal pausados).
- Ping diario keepalive, respaldo en `respaldos-supabase` y matriz de cuentas en el Baúl: hechos (confirmado por Juan el 3 dic 2026).
