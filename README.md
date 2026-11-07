# Control X

Automatización local para dar Like en X desde móviles Android conectados por
adb. El puente expone un panel web y una API HTTP, y trabaja con dos
navegadores por dispositivo: Brave (por CDP) y Firefox (por accesibilidad).

## Arranque

```bat
iniciar.bat
```

o directamente:

```bat
node puente.js
```

El panel se abre en `http://127.0.0.1:8787` (siempre ese puerto, solo
loopback). Si el puerto está ocupado, el puente se detiene con un aviso.

## Panel

- Vista de lista o muro, búsqueda, filtros y orden por estado/navegador.
- Captura de pantalla y diagnóstico por equipo.
- Pausa/reanudar sin cortar la cuenta en curso.
- Historial de lotes (`history.json`) con repetir e informe.
- Informe final con motivos y desglose por navegador.
- Reintento de fallos por equipo o por cuenta.
- Cola editable, registro con filtros y atajos de teclado.
- Tema oscuro/claro/automático y densidad compacta.

## Estructura

- `puente.js`: entrada fina; arranca el servidor.
- `src/core/`: configuración, estado, logs, adb, CXT y suspensiones.
- `src/brave/`: flujo de Brave por CDP.
- `src/firefox/`: flujo de Firefox por accesibilidad.
- `src/batch/`: ejecución por dispositivo y cola del lote.
- `src/http/`: servidor, API, SSE y archivos estáticos.
- `panel/`: interfaz web.
- `devices.json`: configuración por móvil (navegadores, cuentas y perfil).

## Requisitos

- Windows con Node.js y adb disponibles.
- CXT escuchando en `ws://127.0.0.1:22223`.

Sin dependencias npm ni proceso de build.
