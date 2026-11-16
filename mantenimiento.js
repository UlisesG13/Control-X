'use strict';

// Servidor de mantenimiento: ocupa 8787 y 8788 mientras el puente está apagado.
// Muestra un aviso fijo que no se puede cerrar desde la página.

const http = require('http');

const PORTS = [8787, 8788];

const HTML = `<!DOCTYPE html>
<html lang="es">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<meta name="color-scheme" content="dark">
<title>Servicio apagado</title>
<style>
  * { box-sizing: border-box; }
  html, body { margin: 0; padding: 0; height: 100%; background: #070910; }
  body {
    font-family: "Segoe UI", system-ui, -apple-system, sans-serif;
    color: #f8fafc;
    overflow: hidden;
  }
  #admin-off {
    position: fixed;
    inset: 0;
    z-index: 2147483647;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 32px;
    background:
      radial-gradient(900px 500px at 50% 0%, rgba(225, 29, 72, 0.22), transparent 65%),
      radial-gradient(700px 500px at 50% 100%, rgba(24, 119, 242, 0.15), transparent 65%),
      #070910;
  }
  .card {
    width: min(920px, 94vw);
    border: 1px solid rgba(248, 250, 252, 0.14);
    border-radius: 28px;
    padding: 54px 48px;
    text-align: center;
    background: rgba(15, 20, 32, 0.92);
    box-shadow: 0 30px 90px rgba(0, 0, 0, 0.55);
  }
  .icon {
    width: 112px;
    height: 112px;
    margin: 0 auto 28px;
    border-radius: 50%;
    display: flex;
    align-items: center;
    justify-content: center;
    background: rgba(225, 29, 72, 0.14);
    border: 2px solid rgba(225, 29, 72, 0.55);
    color: #fb7185;
    font-size: 58px;
    font-weight: 800;
    line-height: 1;
  }
  h1 {
    margin: 0 0 18px;
    font-size: clamp(34px, 5vw, 64px);
    line-height: 1.05;
    letter-spacing: -0.03em;
    font-weight: 800;
  }
  p {
    margin: 0 auto;
    max-width: 720px;
    font-size: clamp(17px, 2.1vw, 24px);
    line-height: 1.5;
    color: #cbd5e1;
  }
  .hint {
    margin-top: 28px;
    font-size: clamp(14px, 1.6vw, 17px);
    color: #94a3b8;
  }
  .bar {
    margin: 30px auto 0;
    width: min(520px, 80%);
    height: 6px;
    border-radius: 999px;
    background: linear-gradient(90deg, #e11d48, #f97316, #e11d48);
    opacity: 0.9;
  }
</style>
</head>
<body>
  <div id="admin-off" role="alertdialog" aria-modal="true" aria-label="Servicio apagado por el administrador">
    <div class="card">
      <div class="icon">!</div>
      <h1>Servicio apagado por el administrador</h1>
      <p>El puente está temporalmente fuera de servicio. No hay automatización ni acceso al panel en este momento.</p>
      <p class="hint">Esta pantalla no se puede cerrar desde la página. Solo cerrando la ventana o pestaña.</p>
      <div class="bar"></div>
    </div>
  </div>
  <script>
    (function () {
      // Bloquear Escape y cualquier intento de cierre por teclado.
      window.addEventListener('keydown', function (e) {
        if (e.key === 'Escape' || e.key === 'Esc') {
          e.preventDefault();
          e.stopPropagation();
        }
      }, true);
      // No hay botones ni cierre por clic: el aviso es permanente.
      document.addEventListener('contextmenu', function (e) { e.preventDefault(); });
    })();
  </script>
</body>
</html>`;

for (const port of PORTS) {
  const server = http.createServer((req, res) => {
    if (req.url && req.url.startsWith('/api/')) {
      const body = JSON.stringify({ ok: false, error: 'Servicio apagado por el administrador' });
      res.writeHead(503, {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
        'Content-Length': Buffer.byteLength(body)
      });
      res.end(body);
      return;
    }
    res.writeHead(200, {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store'
    });
    res.end(HTML);
  });
  server.on('error', e => {
    console.error(`Mantenimiento ${port}: ${e.message}`);
    process.exitCode = 1;
  });
  server.listen(port, '127.0.0.1', () => {
    console.log(`Mantenimiento en http://127.0.0.1:${port}/`);
  });
}
