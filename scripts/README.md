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

