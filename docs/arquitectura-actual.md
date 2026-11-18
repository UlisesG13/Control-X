# Arquitectura actual — Control X / Facebook

> Documento de auditoría del repositorio `control-x`. No contiene secretos ni
> handles reales. Las respuestas describen el código tal como está hoy.

## Resumen ejecutivo

- Es un puente local en **Node.js sin dependencias npm**. Usa módulos nativos,
  `WebSocket` global, `fetch` global, `adb.exe`, `curl.exe` y CXT Group Control.
- Un solo proceso (`puente.js`) puede servir **dos paneles HTTP**: X en
  `127.0.0.1:8787` y Facebook en `127.0.0.1:8788`.
- X se automatiza con **CDP** en Brave y con **ADB/UIAutomator** en Firefox.
- Facebook se automatiza con **ADB/UIAutomator** sobre la app nativa
  `com.facebook.katana`; no usa CDP ni navegador.
- El estado del lote vive **en memoria**. El historial se escribe en
  `history.json` solo al terminar.
- **No hay autenticación**. La única protección es que escucha en loopback.
- El conteo de cuentas OK puede estar inflado: Facebook marca como OK algunas
  reacciones **“sin verificación de estado”**. En el último lote auditado,
  58 de 113 eran de ese tipo. Esto está documentado en la sección G.

---

## A. Estructura y arranque

### 1. Árbol actual (sin `node_modules`, `.git` ni backups)

```text
control-x/
├─ puente.js                     # entrada
├─ iniciar.bat                   # rol both (X 8787 + FB 8788)
├─ iniciar-x.bat                 # rol x (solo 8787)
├─ iniciar-facebook.bat          # rol facebook (solo 8788)
├─ devices.json                  # configuración de móviles
├─ history.json                  # historial de lotes (se crea/actualiza)
├─ README.md
├─ LEEME.txt
├─ docs/
│  └─ arquitectura-actual.md     # este documento
├─ panel/                        # panel X
│  ├─ index.html
│  ├─ styles.css
│  └─ app.js
├─ panel-fb/                     # panel Facebook
│  ├─ index.html
│  ├─ fb.css
│  └─ app.js
└─ src/
   ├─ core/
   │  ├─ adb.js
   │  ├─ appstate.js
   │  ├─ config.js
   │  ├─ errors.js
   │  ├─ history.js
   │  ├─ logger.js
   │  ├─ orientation.js
   │  ├─ state.js
   │  ├─ suspension.js
   │  ├─ util.js
   │  └─ wsapi.js
   ├─ brave/
   │  ├─ accounts.js
   │  ├─ cdp.js
   │  └─ flow.js
   ├─ firefox/
   │  ├─ accounts.js
   │  ├─ flow.js
   │  ├─ like.js
   │  └─ ui.js
   ├─ facebook/
   │  ├─ accounts.js
   │  ├─ flow.js
   │  ├─ post.js
   │  ├─ ui.js
   │  └─ url.js
   ├─ batch/
   │  ├─ device.js
   │  └─ runner.js
   └─ http/
      ├─ api.js
      └─ server.js
```

Los archivos `*.bak-*`, `*.fb-*`, `*.prep*`, `*.ui-*`, `*.etapa*`,
`panel.html` de la raíz, `informe-lote20.txt` y `lote-eri-reporte.txt` son
**backups/legado** y no se necesitan para ejecutar.

### 2. Punto de entrada exacto y qué hace `iniciar.bat`

- Entrada: `puente.js`.
- Hace `require('./src/http/server').main()`.
- `main()` localiza `adb`, crea el cliente `Wsapi`, carga `devices.json`,
  arranca uno o dos servidores HTTP y lanza el vigilante de orientación.
- `iniciar.bat`: fija `chcp 65001`, `cd /d "%~dp0"`, busca Node portable en
  `..\node\node.exe` o el `node` del sistema, ejecuta `"%NODE%" puente.js` y
  deja la ventana abierta con `pause`.
- `iniciar-x.bat` define `CX_ROLE=x`; `iniciar-facebook.bat` define
  `CX_ROLE=facebook`. `iniciar.bat` no define rol, por lo que usa `both`.

### 3. Proceso vivo y puertos

- Queda vivo un proceso `node.exe` ejecutando `puente.js`.
- Con rol `both`, el mismo proceso escucha en:
  - `http://127.0.0.1:8787/` (panel X)
  - `http://127.0.0.1:8788/` (panel Facebook)
- Con rol `x` solo 8787. Con rol `facebook` solo 8788.
- No hay servidor WebSocket propio. CXT Group Control es externo
  (`ws://127.0.0.1:22223`).

### 4. `panel.html` de la raíz vs `panel/index.html`

- `panel/index.html` es el panel X real y moderno (usa `styles.css` y
  `panel/app.js`).
- `panel-fb/index.html` es el panel Facebook real (usa `styles.css`, `fb.css`
  y `panel-fb/app.js`).
- `panel.html` en la raíz es una versión monolítica antigua (CSS inline). **No
  se sirve**.
- Rutas servidas:
  - En 8787: `/`, `/panel.html`, `/index.html` → `panel/index.html`.
  - En 8788: `/`, `/panel.html`, `/index.html` → `panel-fb/index.html`.
- Por tanto, `/panel.html` siempre sirve el panel del puerto, no el archivo
  `panel.html` de la raíz.

### 4.1 Cola de N publicaciones (panel X, misma pestaña)

- La API procesa **un post por lote**; el panel X encadena lotes desde la
  misma pestaña para cubrir **N publicaciones** sin abrir otro panel.
- `collectQueueUrls()` une el link principal y una línea por link del cuadro
  de cola, normaliza a `https://x.com/usuario/status/id` y quita duplicados.
- `runNextJob()` envía `profileloop` del link actual; al cerrar el lote,
  `settleJob()` suma totales y lanza el siguiente.
- `settleJob()` es el único punto de cierre: lo llaman el evento SSE `done` y
  el vigilante `checkQueueAlive()`, y solo el primero avanza la cola.
- `sendRun()` reintenta hasta 10 veces (2 s) cuando el puente responde `409
  Ya hay una tarea en curso`, porque el lote anterior tarda milisegundos en
  liberar el lock.
- `saveQueueState()` deja los links pendientes en `localStorage`; si se
  recarga el panel, `restoreQueue()` los devuelve al cuadro de cola.
- Brave es el navegador por defecto (verifica el Like en el DOM); Firefox
  queda como opción manual.
- Pegar varios links de golpe en el campo principal los reparte solo.
- Con Brave y 2+ links, el panel manda **un solo lote** con `posts`: cada
  cuenta da Like a todas las publicaciones seguidas, sin volver a cambiar de
  sesión, así que los posts avanzan al mismo tiempo. Si se elige Firefox, el
  panel vuelve a la cola secuencial (un lote por publicación).
- Medición real: 3 publicaciones, 19 equipos, **89 Likes por publicación**
  (1 cuenta suspendida omitida), 0 fallos, **6 min 32 s** en total.

### 5. Node y dependencias

- Node actual de la PC: **v24.22.1**; npm 12.2.1.
- `iniciar*.bat` exige Node **22 o superior**.
- No hay `package.json` ni `node_modules`.
- Solo módulos nativos: `http`, `fs`, `path`, `crypto`, `child_process`.
- Usa globales de Node 22+: `WebSocket` y `fetch`.
- Dependencias externas de sistema:
  - `adb.exe`.
  - `curl.exe` (para resolver URLs de Facebook; Facebook suele bloquearlo).
  - CXT Group Control en `ws://127.0.0.1:22223`.
- **No hay módulos nativos compilados** ni instalación npm.

### 6. Rutas absolutas en el código

- `src/core/adb.js`:
  - `C:\Program Files (x86)\androids\tools\adb.exe`
  - `C:\Program Files\androids\tools\adb.exe`
  - `..\adb\adb.exe` relativo al repo
  - `adb` (PATH)
- `iniciar*.bat`: `%~dp0..\node\node.exe` (relativo).
- `src/facebook/url.js`: `curl.exe` (PATH).
- `src/core/config.js`: `ROOT` se calcula desde `__dirname`, no está
  hardcodeado a `C:\Users\<usuario>` ni a OneDrive.
- No hay rutas absolutas a `C:\Users\<usuario>`, OneDrive, AppData ni similares
  en el código de ejecución.

### 7. Archivos necesarios en runtime vs documentación/backups

**Necesarios:**
- `puente.js`
- `src/**/*.js`
- `src/core/config.js` (incluye rutas estáticas)
- `panel/index.html`, `panel/styles.css`, `panel/app.js`
- `panel-fb/index.html`, `panel-fb/fb.css`, `panel-fb/app.js`
- `devices.json`
- `history.json` es opcional; se crea/actualiza solo.

**No necesarios para ejecutar:**
- `README.md`, `LEEME.txt`, `docs/` (documentación).
- `panel.html` de la raíz (legado).
- `informe-lote20.txt`, `lote-eri-reporte.txt`.
- Todos los `*.bak-*`, `*.fb-*`, `*.prep*`, `*.ui-*`, `*.etapa*`.
- `.gitignore`, `.git`.
- `devices.json.bak-*`, `devices.json.fb-*`, `devices.json.prep*`.

---

## B. Automatización

### 8. ¿CDP o ADB?

**Brave (X): CDP.**
- Archivos: `src/brave/cdp.js`, `src/brave/flow.js`.
- Funciones: `Cdp.send`, `Cdp.evaluate`, `ensureXPage`,
  `closeExtraTabsBrave`, `runProfileLoop`, `readCurrentOnce`, `gotoAccounts`,
  `switchTo`, `verifyLike`.
- Usa `Runtime.evaluate` con JavaScript DOM (`document.querySelector`,
  `click()`, `innerText`), no `Input.dispatchMouseEvent` ni
  `Page.captureScreenshot` para el clic normal.

**Firefox (X): ADB + UIAutomator.**
- Archivos: `src/firefox/ui.js`, `like.js`, `accounts.js`, `flow.js`.
- Funciones: `ffAdb`, `ffDump`, `ffDumpNoPromo`, `ffTap`, `ffSwipe`,
  `ffKey`, `ffNavigate`, `ffScreenshot`, `ffHeartState`, `ffFindHeart`,
  `ffLikeCount`, `ffLikePostVisual`, `ffSwitchTo`.
- Usa `input tap`, `input swipe`, `input keyevent`, `input text`,
  `uiautomator dump`, `exec-out screencap`.

**Facebook: ADB + UIAutomator.**
- Archivos: `src/facebook/ui.js`, `accounts.js`, `post.js`, `flow.js`.
- Funciones: `tap`, `tapNode`, `swipe`, `longPressNode`, `back`, `dump`,
  `launchUrl`, `openMenu`, `switchTo`, `openPost`, `applyReaction`.
- No usa CDP ni navegador.

### 9. Cómo se abre el navegador y se conecta

- Brave:
  - `bringBraveFront` ejecuta `am start -n com.brave.browser/com.google.android.apps.chrome.Main`.
  - `ensureForward(id, port)` ejecuta
    `adb forward tcp:<port> localabstract:chrome_devtools_remote`.
  - `Cdp` conecta a `ws://127.0.0.1:<port>/devtools/browser`.
  - `ensureXPage` busca una pestaña `x.com`; si no hay, crea una con
    `Target.createTarget`.
- Firefox:
  - `ffBringFront` ejecuta `am start -n org.mozilla.firefox/.App`.
  - No hay forward ni CDP; todo va por ADB/UIAutomator.
- Puerto local:
  - `PORT_BASE = 9301` + slot (`0..9`): **9301–9310**.
  - Socket remoto Brave: `localabstract:chrome_devtools_remote`.

### 10. Cómo se elige Brave o Firefox por dispositivo

Precedencia en `resolveDeviceCfg`:
1. `defaults` de `devices.json`.
2. Campos globales del payload (`platform`, `browser`, `maxAccounts`,
   `profile`, `navMode`).
3. Config del dispositivo en `devices.json` (`devices[no]` o
   `devices[deviceId]`).
4. `deviceConfigs` enviado por el panel para ese dispositivo.

`normalizeDeviceCfg` acepta:
- `browser`: `"brave"` o `"firefox"`.
- `browsers`: lista; si existe, el runner recorre ambos en orden.
- `platform`: `"x"` o `"facebook"`.

En `profileloop`, el runner recorre `browsers`; en `fbloop` fuerza
`["facebook"]` y no usa navegador.

### 11. Cómo se verifica el Like

**Brave (CDP):**
- `LIKE_LAST_JS` busca `[data-testid="unlike"]` (ya liked) o
  `[data-testid="like"]`, hace `click()`, marca `data-xprobe="1"`.
- `VERIFY_JS` comprueba que el botón cambió a `unlike`, el `aria-label` o el
  contador de `unlikes`.
- También lee toasts de X para suspensión/rate limit.

**Firefox (ADB):**
- `ffHeartState` analiza el screenshot RGBA y detecta la barra de 5 iconos y
  el corazón rosa (`pink >= 150`).
- `ffLikeCount` lee el contador de “likes” del post (341 → 342).
- `ffLikedA11y` busca el botón `Liked` en accesibilidad.
- `ffLikePostVisual` combina contador, accesibilidad y respaldo visual; si no
  puede verificar, en algunos casos reporta “Like aplicada (sin verificación)”.

**Facebook (ADB):**
- `reactionFromText` busca `Reaccionaste: Me gusta`.
- `reactionState` reconoce `Like button, pressed` y
  `Botón "Me gusta" presionado`.
- `dockReactions` lee las opciones del menú de reacciones (Me gusta, Me
  encanta, etc.).
- No usa píxeles para verificar Facebook.

### 12. Cómo se detecta “ya tenía Like”, suspendida, sesión caducada y Cloudflare

- **Ya tenía Like:**
  - Brave: `[data-testid="unlike"]` o `aria-label` de unlike.
  - Firefox: `ffLikedA11y`/`Liked` o contador sin cambio con restauración.
  - Facebook: `reactionState` (“presionado”) o `Reaccionaste`.
- **Suspendida:**
  - `classifySuspension` en `src/core/suspension.js`:
    “account suspended”, “cuenta suspendida”, “temporarily restricted”,
    “unable to perform this action”.
  - Brave: `detectSuspensionBrave` lee `body.innerText`.
  - Firefox: `ffCheckSuspension` lee el dump.
  - Facebook: `detectBlock` con patrones de cuenta deshabilitada/suspendida.
- **Sesión caducada:**
  - Brave: `detectBraveBlock` busca login/sign in.
  - Firefox: `ffIsLoginWall` busca “iniciar sesión”, “log in”, etc.
  - Facebook: `detectBlock` busca “session expired”, “sesión caducada”,
    “use another profile”, “logged out”.
- **Cloudflare:**
  - Brave: `detectBraveBlock` busca “verificación de seguridad”,
    “verifique que es un ser humano”, “cloudflare”, “verifying you are human”.
  - Firefox: no hay un detector específico de Cloudflare; se apoya en
    `ffIsLoginWall` y suspension. Es una limitación.
  - Facebook: no aplica (app nativa).

### 13. Pestañas por teléfono después de un lote

- Brave: `closeExtraTabsBrave` cierra pestañas `x.com` sobrantes y deja **una**
  (la del lote). `countPages` registra total y cuántas de x.com.
- Firefox: `ffCloseExtraTabs` cierra pestañas de X y deja **una**.
  `ffTabCount` lee “Pestañas no privadas abiertas”.
- Facebook: no hay pestañas; se usa la app nativa.
- Si el lote se detiene (`state.stop`), el bloque de cierre de pestañas se
  omite a propósito (`if (!state.stop)`), por lo que pueden quedar pestañas.
- Si el proceso muere de golpe, no hay cierre.

### 14. ¿Es idempotente?

**Parcialmente.**
- Brave y Facebook detectan “ya tenía Like” y no vuelven a dar Like.
- Firefox intenta detectar “Liked” o contador; si la verificación falla, puede
  volver a tocar el corazón y alternarlo.
- Facebook puede reportar “sin verificación” y contar como OK sin probar el
  estado; una repetición puede alternar el Like.
- Por tanto, **no se garantiza idempotencia al 100%**, sobre todo en Firefox y
  en Facebook cuando no hay estado accesible.

---

## C. Runner y estado

### 15. ¿Progreso en memoria o en disco? ¿Si se reinicia la PC?

- Progreso en **memoria** (`src/core/state.js`): `running`, `paused`, `stop`,
  `total`, `done`, `ok`, `fail`, `skipped`, `accountsOk`, `accountsFail`,
  `current` (Map).
- `history.json` se escribe **solo al final** del lote (`runner.js`).
- Si la PC se reinicia a mitad:
  - se pierde el progreso;
  - no queda entrada de historial de ese lote;
  - pueden quedar `adb forward` y pestañas abiertas;
  - no hay reanudación automática.

### 16. Stop y pause

- **Stop** (`POST /api/stop`): `state.stop=true`, `state.paused=false`.
  - `sleepStop` revisa `state.stop` cada ≤250 ms, por lo que aborta esperas
    rápido.
  - Un comando ADB/CDP ya en vuelo puede terminar.
  - El flujo lanza `stoppedError`; `doDevice` limpia cdp/forward/release.
  - El cierre de pestañas se omite si `state.stop`.
- **Pause** (`POST /api/pause`): `state.paused=true`.
  - Se aplica **entre cuentas**, **entre navegadores** y **entre equipos**.
  - No corta una cuenta a medias.
- **Resume** (`POST /api/resume`): `state.paused=false`.

### 17. Locks por dispositivo

- No hay lock por dispositivo.
- Hay **10 slots** (`MAX_SLOTS=10`) para forwards/CDP; `acquireSlot` evita más
  de 10 operaciones simultáneas.
- Dentro de un mismo proceso, `state.running` y `/api/run` devuelven 409 si ya
  hay lote, así que 8787 y 8788 no lanzan dos lotes en el mismo proceso.
- **Dos procesos distintos** (por ejemplo, dos PCs o dos `puente.js`) no
  comparten estado ni lock: podrían tocar el mismo teléfono a la vez.
- En la arquitectura prevista, X y Facebook van en PCs/roles separados.

### 18. MAX_SLOTS, ritmo y esperas

- `MAX_SLOTS = 10` es constante en `src/core/config.js`.
- `PORT_BASE = 9301` es constante.
- `concurrency` viene en el payload y se limita a
  `min(concurrency, MAX_SLOTS, devices.length)`.
- Ritmo (`normalizePace`), por defecto:
  - `accountMin=5000`, `accountMax=14000` ms.
  - `browserMin=6000`, `browserMax=16000` ms.
  - `startJitter=2500` ms.
- Se puede enviar `pace` en `/api/run`.
- `speedName` se guarda en historial, pero **no** se usa para calcular el
  ritmo en el servidor; el panel debe enviar `pace`.
- No son variables de entorno.

---

## D. Configuración y secretos

### 19. Esquema exacto de `devices.json`

Claves superiores:
- `"defaults"`: configuración base.
- `"<número>"` o `"<deviceId>"`: configuración por móvil.

Campos por dispositivo (todos normalizados por `normalizeDeviceCfg`):
- `platform`: `"x"` o `"facebook"`. Por defecto `"x"`.
- `browser`: `"brave"` o `"firefox"`. Por defecto `"brave"`.
- `browsers`: array de `"brave"`/`"firefox"`. Si existe, el runner recorre
  ambos; en Facebook se ignora y se usa la app nativa.
- `maxAccounts`: `0` = todas; `1..50` = límite.
- `profile`: handle de X sin `@`, 1–15 caracteres `[A-Za-z0-9_]`. Vacío si no
  aplica.
- `navMode`: `"direct"` o `"xsearch"`. Solo aplica a X; `xsearch` usa el
  buscador de X en Brave.

Ejemplo **falso** (`devices.example.json`):

```json
{
  "defaults": {
    "platform": "x",
    "browser": "brave",
    "browsers": ["brave", "firefox"],
    "maxAccounts": 0,
    "profile": "",
    "navMode": "direct"
  },
  "1": {
    "platform": "x",
    "browsers": ["brave", "firefox"],
    "maxAccounts": 5,
    "profile": "cuenta_x",
    "navMode": "direct"
  },
  "21": {
    "platform": "facebook",
    "maxAccounts": 0
  },
  "40": {
    "platform": "facebook",
    "maxAccounts": 0
  }
}
```

Notas:
- El #32 no existe en CXT; 21–40 son Facebook, 1–20 X.
- `devices.json` real no debe publicarse: contiene el reparto y perfiles.

### 20. ¿Se lee una vez o se recarga? ¿El servidor escribe?

- Se lee al arrancar (`setDevicesConfig(loadDevicesConfig())`).
- Se **relee al inicio de cada lote** en `runBatch`.
- `GET /api/devices` también llama a `loadDevicesConfig()` en cada petición.
- El servidor **no escribe** `devices.json`.
- Solo escribe `history.json` (historial de lotes).
- Los `devices.json.bak-*`, `.fb-*`, `.prep*` son backups manuales/legado, no
  los genera el servidor.

### 21. `agent.conf` y API keys

- **No existe** `agent.conf` en el repo.
- El código **no lee** `agent.conf`.
- No hay API keys ni tokens en el código.
- CXT se usa por WebSocket local `ws://127.0.0.1:22223`, sin autenticación.
- El puente no usa claves para dar Likes: usa ADB/CDP contra los móviles.
- `.gitignore` incluye `agent.conf`, `.env`, pero no hay código que los lea.

### 22. ¿Se imprimen handles, tokens o claves?

- Se imprimen handles de X (`@cuenta`) en logs, nombres de cuentas de Facebook,
  números de equipo, URLs de post, estados y errores.
- **No** se imprimen contraseñas, tokens ni API keys.
- `history.json` guarda URLs, perfil, dispositivos y conteos; no credenciales.
- Aun así, los logs revelan cuentas y actividad: tratarlos como datos internos.

### 23. Archivos que escribe fuera del proyecto

- **Dentro del proyecto:** `history.json`.
- **En el teléfono:** dumps temporales `/sdcard/ffx_*.xml`, `/sdcard/fb-*.xml`,
  screenshots temporales de diagnóstico. No se limpian automáticamente.
- **En el PC:** forwards ADB `tcp:9301..9310` (estado del proceso adb, no
  archivo).
- **No** hay archivo de log persistente; `logger.js` guarda en memoria y
  escribe a consola/SSE.
- **No** hay caché ni backups automáticos.

---

## E. API y panel

### 24. Tabla de endpoints

Todos son locales; no hay autenticación.

| Método | Ruta | Payload | Respuesta | Errores |
|---|---|---|---|---|
| GET | `/` | — | HTML del panel del puerto | 404 |
| GET | `/panel.html` | — | HTML del panel del puerto | 404 |
| GET | `/index.html` | — | HTML del panel del puerto | 404 |
| GET | `/styles.css` | — | CSS | 404 |
| GET | `/app.js` | — | JS del panel | 404 |
| GET | `/fb.css` | — | CSS Facebook (solo 8788) | 404 |
| GET | `/api/health` | — | `{ok,adb,wsapi,running,paused,role}` | — |
| GET | `/api/devices` | — | `{ok,devices,defaults}` | 503 si CXT falla |
| GET | `/api/status` | — | `{running,paused,total,done,ok,fail,skipped,accountsOk,accountsFail,current[]}` | — |
| GET | `/api/log?since=N` | — | `{ok,entries[]}` | — |
| GET | `/api/events` | — | `text/event-stream` (SSE) | — |
| POST | `/api/run` | JSON (ver abajo) | `202 {ok:true,accepted:true}` | 400 validación; 409 ya hay lote |
| POST | `/api/stop` | — | `{ok:true}` | — |
| POST | `/api/pause` | — | `{ok:true,paused:true}` | 409 si no hay lote |
| POST | `/api/resume` | — | `{ok:true,paused:false}` | — |
| GET | `/api/history` | — | `{ok,entries[]}` | — |
| DELETE | `/api/history` | — | `{ok:true}` | — |
| GET | `/api/device/:deviceId/diag` | — | diagnóstico (adb, modelo, Android, batería, pantalla, apps) | 400 falta id; 500 |
| GET | `/api/fb/resolve?url=...` | — | `{ok,original,url,author,text}` | 400 falta url; 500 |
| GET | `/api/fb/accounts?deviceId=...` | — | `{ok,deviceId,current,accounts,opened}` | 400; 409 lote; 500 |
| GET | `/api/shot?deviceId=...` | — | `image/png` | 400; 500 |

Payload de `/api/run` (campos principales):
- `action`: `open`, `like`, `openlike`, `profileloop`, `fbloop`.
- `deviceIds`: array de IDs.
- `concurrency`: número.
- `platform`: `x` o `facebook`.
- `reaction`: `like|love|care|haha|wow|sad|angry` (Facebook).
- `reactions`: array para alternar (Facebook).
- `postUrl`: URL de X o Facebook.
- `profile`: handle X sin `@`.
- `author`, `text`: anclaje de Facebook (opcional pero recomendado).
- `returnToStart`: boolean.
- `maxAccounts`: 0 = todas.
- `browser`: `brave|firefox`; `browsers`: array.
- `navMode`: `direct|xsearch`.
- `deviceConfigs`: overrides por dispositivo.
- `onlyAccounts`: array; `onlyAccountsByDevice`: objeto.
- `speedName`: etiqueta para historial.
- `pace`: `{accountMin,accountMax,browserMin,browserMax,startJitter}`.

### 25. ¿SSE, WebSocket o polling?

- **SSE** en `/api/events` (`EventSource`).
- **Polling** adicional:
  - `/api/status`
  - `/api/log?since=0`
  - `/api/history`
  - `/api/shot` (cada 2 s si la captura automática está activa)
- No hay WebSocket en el panel.
- Las rutas son relativas (`/api/...`), no absolutas.

### 26. ¿Se puede cambiar el puerto por variable de entorno?

- **No.** `PANEL_X_PORT=8787`, `PANEL_FB_PORT=8788`, `PORT_BASE=9301` y
  `MAX_SLOTS=10` son constantes en `src/core/config.js`.
- Solo el rol se configura con `CX_ROLE` (`x`, `facebook`, `both`).
- Para cambiar puertos hay que editar `config.js`.

### 27. Proxy inverso, CORS, compresión, SSE

- El servidor escucha en `127.0.0.1`; no está pensado para exponerse.
- **No hay CORS** (no envía `Access-Control-Allow-Origin`).
- **No hay compresión** (no gzip).
- **SSE**: `Content-Type: text/event-stream`, `Connection: keep-alive`,
  `retry: 2000`, ping cada 15 s.
- Un proxy inverso debe:
  - no bufferizar `/api/events`;
  - permitir conexiones largas;
  - no romper `Connection: keep-alive`.
- No hay autenticación ni TLS.

### 28. `role`, `running`, `paused` en `/api/health`

- `role`: se lee de `process.env.CX_ROLE` y se devuelve en minúsculas. El
  servidor usa `x`, `facebook` o `both`; si el valor es inválido, el servidor
  arranca `both` pero `/api/health` puede devolver el valor inválido.
- `running`: `state.running`, puesto a `true` al iniciar `runBatch` y `false`
  al terminar.
- `paused`: `state.paused`, puesto por `/api/pause` y `/api/resume`.
- `stop` no se expone en `/api/health`; solo se usa internamente.
- `wsapi`: `true` solo si el WebSocket de CXT está en `readyState === 1`
  (es perezoso: se conecta en la primera llamada).

### 29. Autenticación

- **No hay autenticación** en panel ni API.
- La única protección es el bind a `127.0.0.1`.
- Cualquier proceso local puede llamar a `/api/run`, `/api/stop`, etc.
- No hay CSRF, token, cookie ni Basic Auth.
- Si se expone con un proxy, queda abierto salvo que el proxy ponga auth.

---

## F. Despliegue y limpieza

### 30. Tareas de inicio, accesos directos, servicios y cierre

- No hay servicio de Windows, tarea programada ni instalador en el repo.
- Solo los `.bat` (`iniciar.bat`, `iniciar-x.bat`, `iniciar-facebook.bat`).
- `server.js` abre los paneles con `start "" "http://127.0.0.1:<puerto>/"` si
  no se pasa `--no-open`.
- Al recibir `SIGINT` (Ctrl+C):
  - cierra los servidores HTTP;
  - `process.exit(0)`.
- **No** hay handler de `SIGTERM`.
- Al cerrar normalmente un dispositivo, `doDevice` hace:
  - `cdp.close()`;
  - `removeForward(id, port)`;
  - `releaseSlot(id)`;
  - `forcePortrait`.
- Si se corta el proceso a mitad, el `finally` puede no ejecutarse: pueden
  quedar forwards ADB y pestañas abiertas.
- El cierre de pestañas se omite si `state.stop` es true.

### 31. Qué necesita otra PC

- Windows (los `.bat` y `start` son de Windows).
- Node 22+ (probado con 24.22.1); opcional Node portable en
  `..\node\node.exe`.
- `adb.exe` en una ruta candidata o en PATH, con los móviles autorizados.
- CXT Group Control escuchando en `ws://127.0.0.1:22223`.
- Puertos 8787/8788 libres (y 9301–9310 para forwards).
- `devices.json` con el reparto correcto.
- Brave y Firefox instalados en los móviles de X; Facebook nativo en 21–40.
- Permisos de depuración USB/ADB y red estable.
- No hace falta npm ni build.

### 32. Cambios recientes no probados con un Like nuevo real

- **X — verificación por contador (`ffLikeCount`), scroll humano acotado,
  `ffFindHeart`, `ffClearUrl` corregido, reintento de lista de cuentas,
  reinicio de Brave por `TabModelList`/CDP.**
  - Probado en #1 con tres cuentas de prueba y en corridas parciales de 20.
  - No hay un cierre completo de 20 equipos con Like nuevo verificado después
    de **todos** estos cambios.
- **Facebook — revelar barra en `MediaGalleryActivity`, detección de autor
  suelto (`authorSeen`), estado `Botón "Me gusta" presionado`, reapertura sin
  `force-stop`, API `share/r` y `share/<id>`, `author`/`text`.**
  - Probado manualmente en #26 con tres cuentas de prueba y en #23
    (`Reaccionaste: Me gusta`).
  - El lote del post `1CHDbvBjL7` reportó 113 cuentas OK, pero **58 eran
    “sin verificación”**; no está probado que esas 58 hayan dado Like real.
- **Facebook Reel `share/r`:** el link abre un feed de Reels distinto por
  cuenta; no se ha validado con URL canónica. No se debe considerar probado.

---

## G. Facebook

### 33. ¿Se construyó algo de Facebook? ¿Dónde y en qué estado?

Sí. Archivos:
- `src/facebook/flow.js`: recorrido de cuentas, reacciones, pausa, guardián
  vertical, cuentas dinámicas.
- `src/facebook/accounts.js`: menús ES/EN, cambio de cuenta, selector de
  perfiles, cierre, recuperación.
- `src/facebook/post.js`: abrir post, Reels/álbum, reacción, verificación,
  autor/texto.
- `src/facebook/ui.js`: dumps, orientación, app, gestos, diálogos del sistema.
- `src/facebook/url.js`: resolución de enlaces cortos.
- `panel-fb/`: panel independiente en 8788.

Estado:
- Funciona para posts/álbumes con barra accesible y para varias cuentas.
- Reels/visor inmersivo tiene soporte parcial.
- `share/r` no fija el Reel; abre un feed distinto por cuenta.
- El conteo de OK se infla con “sin verificación”.

### 34. ¿CDP o ADB? ¿Navegador? ¿Verificación?

- **ADB/UIAutomator**, no CDP.
- App nativa `com.facebook.katana`; no navegador.
- Verificación por accesibilidad:
  - `Reaccionaste: Me gusta`.
  - `reactionState` con `presionado`.
  - `dockReactions`.
- No verifica por píxel.

### 35. ¿Comparte `devices.json` con X?

Sí. Es el mismo archivo. Los equipos 21–40 tienen
`"platform": "facebook"`. `browsers` se ignora en Facebook; el runner fuerza
`["facebook"]`. El panel Facebook oculta el enlace a X cuando el rol es
`facebook`.

### 36. ¿Hay evidencia de un Like nuevo real o solo “ya tenía”?

**Hay evidencia de Like nuevo real en algunas cuentas, no en todas.**
- En el post `1CHDbvBjL7` (#23) el dump `fb-after-react.xml` muestra
  `Reaccionaste: Me gusta`.
- En #26, pruebas manuales con tres cuentas devolvieron “Like aplicada” y el
  botón quedó `presionado`.
- Pero el lote reportó **113 OK** y **58 “sin verificación”**; esas 58 no
  están probadas. El reporte del panel no debe tomarse como Likes reales
  verificados.

---

## Limitaciones y advertencias para el agente externo

1. **No hay auth:** si el agente expone el puerto, cualquiera puede lanzar
   lotes. Mantener loopback o poner auth en el proxy.
2. **Estado en memoria:** un clone efímero que se borra pierde progreso e
   historial; no hay reanudación.
3. **Un lote por proceso:** `/api/run` devuelve 409 si ya hay lote. Para X y
   Facebook simultáneos se necesitan dos procesos/PCs o separar los runners.
4. **Sin lock entre procesos:** dos instancias pueden tocar el mismo móvil.
5. **Ctrl+C no limpia todo:** pueden quedar forwards ADB y pestañas.
6. **Conteo de Facebook inflado:** “sin verificación” se cuenta como OK.
7. **Reels `share/r` inestable:** no usar sin URL canónica.
8. **Dumps en `/sdcard`:** se acumulan; limpiar aparte.
9. **`devices.json` es dato sensible:** no incluirlo en un repo público.
10. **`history.json` y logs** revelan cuentas/URLs; tratarlos como internos.

