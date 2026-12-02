# Runners de automatización (X y Facebook)

Scripts listos para migrar: no dependen de `%TEMP%` ni de rutas absolutas.
Todo se resuelve desde la carpeta del proyecto.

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
