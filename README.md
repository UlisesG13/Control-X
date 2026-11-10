# Control X

Automatización local para dar Like en X y reacciones en Facebook desde móviles
Android conectados por adb. El puente expone dos paneles web y una API HTTP.
En X trabaja con Brave (CDP) y Firefox (accesibilidad); en Facebook usa la app
nativa por accesibilidad.

## Arranque

```bat
iniciar.bat
```

o directamente:

```bat
node puente.js
```

Los paneles se abren en:

- X: `http://127.0.0.1:8787`
- Facebook: `http://127.0.0.1:8788`

Ambos son loopback. Si un puerto está ocupado, el puente se detiene con un
aviso.

## Panel

- Vista de lista o muro, búsqueda, filtros y orden por estado/navegador.
- Captura de pantalla y diagnóstico por equipo.
- Pausa/reanudar sin cortar la cuenta en curso.
- Historial de lotes (`history.json`) con repetir e informe.
- Informe final con motivos y desglose por navegador.
- Reintento de fallos por equipo o por cuenta.
- Cola editable, registro con filtros y atajos de teclado.
- Tema oscuro/claro/automático y densidad compacta.

## Panel de Facebook (8788)

- Reacciones seleccionables: Like, Love, Care, Haha, Wow, Sad, Angry (una por corrida).
  La API acepta `reactions` para alternar Like/Love por cuenta; “me encorazona” es Love.
- Cuentas leídas del selector de perfiles del móvil en cada corrida.
- Si una sesión está caducada o pide checkpoint, se omite y se vuelve a la
  cuenta inicial; dos bloqueos seguidos detienen el equipo.
- Captura, diagnóstico, historial e informe propios.
- Enlaces `share/p`, `posts`, `story.php` y `permalink.php`; los cortos se
  resuelven a la URL canónica antes de abrir.
- Soporta menú superior, gesto lateral o pestaña inferior `Menu`, interfaz en
  inglés o español y pantalla horizontal.
- Antes de cada corrida se bloquea la rotación en vertical (acelerómetro off,
  0°) y se refuerza cada pocos segundos mientras dura.
- En publicaciones tipo Reel o visor inmersivo, desplaza un poco para mostrar
  la barra de acciones; ancla la reacción por el texto del post y por el autor
  para no reaccionar a otra publicación.
- Si el menú de reacciones no abre, para Like se toca directamente el botón
  ya anclado; para Love se usa la pulsación larga.
- Cierra diálogos del sistema (ubicación, SMS, permisos, ANR) que tapan
  Facebook antes de abrir el menú o la publicación.
- Si el feed no muestra la barra de menú, abre el perfil y usa el selector
  de perfiles desde ahí.
- Si el móvil está en el selector de perfiles guardados, elige uno y continúa.
  Si pide contraseña o abre un gestor de credenciales, la cuenta se omite.
- Los equipos de Facebook se marcan con `"platform": "facebook"` en `devices.json`.

## Roles por PC (4 equipos)

- 2 PC para X: `iniciar-x.bat` (solo 8787).
- 2 PC para Facebook: `iniciar-facebook.bat` (solo 8788).
- `iniciar.bat`: ambos puertos, solo para desarrollo.

Cada PC abre únicamente su puerto, así que los procesos no chocan. El panel
de X oculta los equipos `platform: facebook`; el panel de Facebook oculta el
enlace a X cuando corre en rol `facebook`.

## Reparto de equipos

- **1–20**: `platform: "x"` → panel de X (8787).
- **21–40**: `platform: "facebook"` → panel de Facebook (8788). El #32 no existe en CXT.
- El **#9** quedó como equipo X; sus cuentas de Facebook de prueba siguen en
  el móvil, pero ya no aparece en el panel de Facebook.

## Orientación

- Los equipos 1–20 (X) y 21–40 (Facebook) trabajan en vertical: auto-rotación
  desactivada y 0°.
- El puente fuerza vertical al iniciar cada equipo, cada segundo durante una
  acción de X y revisa todos los equipos cada 3 s, en cualquier rol (X,
  facebook o both).
- Android 9 no permite bloquear una app que fuerce horizontal; el vigilante
  la devuelve a vertical en 3 s o menos.

## Estructura

- `puente.js`: entrada fina; arranca el servidor dual.
- `src/core/`: configuración, estado, logs, adb, CXT y suspensiones.
- `src/brave/`: flujo de Brave por CDP.
- `src/firefox/`: flujo de Firefox por accesibilidad.
- `src/facebook/`: flujo de Facebook (cuentas, post, reacciones, URL).
- `src/batch/`: ejecución por dispositivo y cola del lote.
- `src/http/`: servidor dual, API, SSE y archivos estáticos.
- `panel/`: panel de X.
- `panel-fb/`: panel de Facebook.
- `devices.json`: configuración por móvil (plataforma, navegadores y perfil).

## Requisitos

- Windows con Node.js y adb disponibles.
- CXT escuchando en `ws://127.0.0.1:22223`.

Sin dependencias npm ni proceso de build.
