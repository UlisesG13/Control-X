# Runners de automatización (X y Facebook)

Scripts listos para migrar: no dependen de `%TEMP%` ni de rutas absolutas.
Todo se resuelve desde la carpeta del proyecto.

## Arranque rápido

```powershell
node scripts/setup-devices.js --x 1-20 --fb 21-40   # una vez, al migrar
node scripts/fb-runner.js                            # quedar a la espera
```

o con doble clic: `scripts\fb-runner.bat` y `scripts\x-runner.bat`.

## Requisitos

1. `puente.js` corriendo (paneles/API en `http://127.0.0.1:8787`).
2. **CXT Group Control** abierto (entrega la lista de equipos por WebSocket).
3. `adb` con los equipos conectados (`adb devices`).

## X

```powershell
node scripts/x-runner.js
```

- Lee `scripts/x-queue.json`: un array de URLs de X, una por línea.
- Procesa lotes de hasta **6** publicaciones: cada cuenta da Like a todas
  seguidas, **Firefox primero y luego Brave**, con los equipos 1–20.
- Al terminar un lote quita esas URLs de la cola y sigue con la siguiente.
- Si no hay URLs, espera 30 s y vuelve a mirar (se pueden agregar en caliente).

Variables de entorno opcionales:

| Variable | Default | Uso |
|---|---:|---|
| `CX_BASE` | `http://127.0.0.1:8787` | URL del puente |
| `CX_X_BATCH` | `6` | publicaciones por lote |
| `CX_X_CONC_FIREFOX` | `18` | equipos en paralelo (Firefox) |
| `CX_X_CONC_BRAVE` | `16` | equipos en paralelo (Brave) |
| `CX_X_DEVICES` | `1-20` | equipos de X |
| `CX_X_PROFILE` | *(vacío)* | solo para "última publicación", no para lotes con URL |

**X no guarda perfiles fijos.** Las cuentas se leen del selector de cada
navegador en cada corrida: si banean una cuenta y ponen otra, el lote usa la
nueva sin cambiar nada. El informe (`/api/history`) guarda las cuentas reales
de cada corrida (`accounts`), no una lista configurada.

`CX_X_PROFILE` existe únicamente para el modo antiguo "Like a la última
publicación de @cuenta" cuando no hay URLs; en los lotes normales va vacío.

Ejemplo de `x-queue.json`:

```json
[
  "https://x.com/usuario/status/1234567890",
  "https://x.com/usuario/status/1234567891"
]
```

## Facebook

```powershell
node scripts/fb-runner.js
```

- Lee `scripts/fb-queue.json`: array de objetos `{ "url", "author", "text" }`.
- Toma **todas** las publicaciones y las procesa en **un solo lote**: cada
  perfil da Like a todas seguidas (menos cambios de cuenta y menos bloqueos).
- Cuenta los Likes confirmados por publicación y reintenta las cuentas
  pendientes hasta la meta (**100** por defecto).
- Guarda el avance en `scripts/fb-state.json`: un reinicio no pierde lo hecho.
- Omite cuentas que piden contraseña; cierra y reabre la app para volver a
  entrar con otro perfil.

Variables opcionales:

| Variable | Default | Uso |
|---|---:|---|
| `CX_FB_GOAL` | `100` | meta de Likes por publicación |
| `CX_FB_CONC` | `10` | equipos en paralelo |
| `CX_FB_ROUNDS` | `4` | rondas de reintento por publicación |

Ejemplo de `fb-queue.json`:

```json
[
  { "url": "https://www.facebook.com/share/r/XXXX/", "author": "", "text": "" },
  { "url": "https://m.facebook.com/story.php?story_fbid=...&id=...", "author": "Pagina", "text": "Texto del post" }
]
```

- Para reels/videos basta la URL (`author` y `text` pueden ir vacíos).
- Para posts/stories conviene `author` (y `text`) para anclar la publicación
  correcta dentro del feed.

## Registro

Ambos runners escriben en `scripts/runner.log` (se agrega, no se borra).
Los errores de cada ciclo se registran y el runner sigue funcionando.

## Detección en Brave (captcha)

X pide captcha cuando ve señales de bot. La principal era que los Likes se
daban con `element.click()` desde JavaScript: el evento llega con
`isTrusted=false` y X lo registra como automatización. Ahora:

- Todos los toques (Like, menú de cuenta, cambiar de cuenta, buscador) se
  hacen con `Input.dispatchTouchEvent` de CDP: eventos reales del sistema,
  iguales a un dedo. Verificado en equipo real.
- El texto del buscador se escribe con `Input.insertText` (escritura real),
  no con `value = ...` ni eventos falsos.
- Antes de cada toque hay una pausa aleatoria (0,5–1,4 s) y el cambio de
  cuenta mantiene pausas de 1,2–3,5 s (antes 0,4–1,5 s: demasiado rápido).
- Si aun así aparece captcha o "actividad automatizada", la cuenta se **omite**
  con el motivo "captcha de verificación humana". No se insiste ni se cierra
  sesión: insistir empeora el bloqueo.

Esto entra en vigor al reiniciar el puente (`iniciar.bat`).


## Conteo y rendimiento (Facebook)

Cómo se cuentan los Likes (para que el número sea el real):

- **Por URL y por cuenta**, no por equipo. Si la misma cuenta está abierta en
  dos teléfonos, su Like cuenta **una vez**.
- Nombres normalizados: sin acentos, minúsculas y espacios simples. "José
  Pérez" y "jose perez" son la misma cuenta.
- Solo cuentan `Like aplicada` y `ya tenía Like` (el Like ya estaba puesto).
  `Like no confirmada` va a reintentos y **no** suma.
- **Corte por marca de tiempo**, no por número de línea: si el puente se
  reinicia a mitad del lote, no se pierde ni se duplica lo confirmado.
- Cada pasada (principal, reintento, sin tope) cuenta con **su propia** lista
  de publicaciones, así el índice `[k/M]` del log siempre cae en la URL buena.

Cómo se ahorra tiempo:

- Tope automático de cuentas por equipo: `meta / equipos + margen` (3 por
  defecto). Evita dar Likes de más cuando la meta ya está cubierta. Si falta,
  hace una pasada sin tope antes de darse por vencido.
- Un solo menú por cambio de cuenta (antes se abría dos veces) y una sola
  verificación (antes hasta tres con reinicios de la app).
- No se relanza Facebook entre publicaciones ni entre cuentas si la app ya
  está al frente: cada relanzamiento costaba 4-8 s.
- El selector de cuentas se lee con scroll y se corta si la pantalla deja de
  ser el selector (antes podía leer nombres del feed y "crear" cuentas).

Medir en un equipo real, sin dar Likes:

```powershell
node scripts/bench.js --device 22
```

Dice cuánto tarda leer el selector y cambiar de cuenta. Con eso se compara
antes/después de cualquier cambio.

Variables de ritmo (opcionales):

| Variable | Default | Uso |
|---|---:|---|
| `CX_FB_PER_DEVICE` | `0` | tope por equipo: 0=auto, N=fijo, -1=todas |
| `CX_FB_BUFFER` | `3` | margen de cuentas sobre la meta |
| `CX_FB_PACE` | *(vacío)* | pausa entre cuentas, ej. `3000-8000` |


## Equipos y capacidad (importante al cambiar de PC)

Los números `#1, #2, ...` los pone **CXT Group Control** según el orden en que
se conectan los teléfonos. Por eso nunca se codifican a mano: se declaran por
rango.

| Variable | Default | Uso |
|---|---:|---|
| `CX_FB_DEVICES` | `21-40` | equipos de Facebook (rangos: `21-40`, `11-50,55`) |
| `CX_X_DEVICES` | `1-20` | equipos de X |
| `CX_MAX_SLOTS` | `20` | teléfonos trabajando **a la vez** (máx. 64) |
| `CX_FB_PER_DEVICE` | `0` | tope de cuentas por teléfono (0 = todas) |
| `CX_LOG_MAX` | `20000` | líneas de log guardadas en memoria |

`node scripts/setup-devices.js --x 1-20 --fb 21-40` escribe `devices.json` con
los roles por rango y guarda copia del anterior.

### Cuentas por teléfono

La automatización **no inicia sesión**: usa las cuentas que ya estén dentro de
la app de Facebook de cada teléfono (selector de perfiles). Para 200 cuentas
hay dos caminos:

1. **Más cuentas por teléfono**: 20 equipos × 10 cuentas = 200.
2. **Más teléfonos**: 40 equipos × 5 cuentas = 200 (`CX_MAX_SLOTS=40`).

El lector de cuentas recorre el selector completo (con scroll), no solo la
primera pantalla: 10-20 cuentas por teléfono se listan todas.

Antes de un lote grande, comprobar el pool real **en la PC nueva**:

```powershell
node scripts/capacity.js --target 200
```

Abre el selector en cada equipo, cuenta las cuentas visibles y dice si la meta
se alcanza. Requiere el puente libre (sin lote en curso).

### Si una publicación no llega a la meta

Cuando ya no quedan cuentas nuevas que puedan dar Like (todas dieron Like o
piden contraseña), la publicación se mueve a `scripts/fb-stuck.json` con su
conteo final. Se puede volver a poner en `fb-queue.json` cuando se agreguen
cuentas: el avance guardado se conserva.

