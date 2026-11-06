(function () {
  'use strict';

  // El panel solo funciona servido por el puente. Abierto como archivo
  // (file://) las llamadas /api/... no existen y el navegador las bloquea.
  if (location.protocol === 'file:') {
    document.body.innerHTML = `
      <main class="app" style="max-width:560px">
        <section class="panel">
          <div class="topbar" style="margin-bottom:14px">
            <div class="brand" aria-hidden="true">
              <svg viewBox="0 0 24 24"><path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z"/></svg>
            </div>
            <div class="titles"><h1>Abre el panel desde el puente</h1></div>
          </div>
          <p class="sub" style="margin:0 0 14px">
            Has abierto <code>panel.html</code> como archivo. Así el panel no puede
            hablar con el puente. Cierra esta pestaña y abre:
          </p>
          <p style="margin-bottom:16px">
            <a href="http://127.0.0.1:8787/" style="color:var(--accent-2);font-size:18px;font-weight:600">http://127.0.0.1:8787/</a>
          </p>
          <p class="sub" style="margin:0">
            Si no carga, arranca primero <b style="color:var(--text)">iniciar.bat</b>
            (o <code>node puente.js</code>) y espera a que el panel esté listo.
          </p>
        </section>
      </main>`;
    return;
  }

  const $ = id => document.getElementById(id);
  const app = $('app');
  const input = $('postUrl');
  const btn = $('btnRun');
  const btnLabel = $('btnLabel');
  const hint = $('hint');
  const devicesEl = $('devices');
  const logEl = $('log');
  const logBox = $('logBox');
  const logCount = $('logCount');
  const bannedPanel = $('bannedPanel');
  const speedName = $('speedName');
  const speedNote = $('speedNote');
  const bannedList = $('bannedList');
  const bannedCount = $('bannedCount');
  const chip = $('chip');
  const chipText = $('chipText');
  const handleChip = $('handleChip');
  const urlOk = $('urlOk');
  const devCount = $('devCount');
  const progress = $('progress');
  const progressLabel = $('progressLabel');
  const progressPct = $('progressPct');
  const progressFill = $('progressFill');
  const track = $('track');
  const queueBox = $('queueBox');
  const queueText = $('queueText');
  const queueCount = $('queueCount');
  const timingEl = $('timing');
  const elapsedEl = $('elapsed');
  const etaEl = $('eta');
  const rateEl = $('rate');
  const selAllBtn = $('selAll');
  const selNoneBtn = $('selNone');
  const retryBtn = $('btnRetry');
  const csvBtn = $('btnCsv');

  let configured = [];       // dispositivos con entrada propia en devices.json
  let connected = false;
  let running = false;
  let lastDone = 0;
  let lastTotal = 0;
  let devicesReady = false;
  let selectionInitialized = false;
  let lastStatus = null;
  const deviceBuffer = [];   // eventos 'device' recibidos antes de pintar los equipos
  const rows = new Map();    // deviceId -> { el, badge, counts, browsers, status }
  const selected = new Set();          // deviceIds marcados para el lote
  const browsersSel = new Set(['brave', 'firefox']);
  const accountsByDevice = new Map();  // "no|browser" -> [handles]
  const accountResults = new Map();    // "no|browser|handle" -> { status, detail }
  const rowByNo = new Map();          // no -> refs de la tarjeta
  let queueJobs = [];
  let queueIndex = 0;
  let queueStopped = false;
  let queueTotals = { ok: 0, skip: 0, fail: 0 };
  let currentJobLabel = '';
  let runStartedAt = 0;
  let timerId = null;
  let lastCounts = { ok: 0, skip: 0, fail: 0 };
  let lastErrorDevices = [];
  let lastPostUrl = '';

  const URL_RE = /^(?:https?:\/\/)?(?:www\.)?(?:x|twitter)\.com\/([A-Za-z0-9_]{1,15})\/status\/(\d+)(?:[/?#].*)?$/i;
  const BROWSER_SEG = /(Brave|Firefox):\s*(\d+)\s*OK,\s*(\d+)\s*omitidas,\s*(\d+)\s*fallos(?:\s*\(([^)]*)\))?/g;
  const BADGE = { run: 'Ejecutando', ok: 'Listo', skip: 'Con omitidas', stop: 'Detenido', err: 'Con error' };
  const SPEEDS = {
    fast: {
      name: 'Rápida', conc: 10,
      note: 'Máxima velocidad: más riesgo de baneo.',
      pace: { accountMin: 800, accountMax: 2500, browserMin: 1500, browserMax: 4000, startJitter: 600 }
    },
    normal: {
      name: 'Normal', conc: 6,
      note: 'Equilibrio entre rapidez y riesgo de baneo.',
      pace: { accountMin: 5000, accountMax: 14000, browserMin: 6000, browserMax: 16000, startJitter: 2500 }
    },
    safe: {
      name: 'Prudente', conc: 3,
      note: 'Más lenta: menor riesgo de baneo.',
      pace: { accountMin: 12000, accountMax: 28000, browserMin: 15000, browserMax: 35000, startJitter: 5000 }
    }
  };
  let speed = 'normal';
  const banned = new Map();      // "no|browser|handle" -> { no, browser, handle, reason }
  const browserByNo = new Map(); // no -> 'Brave' | 'Firefox'

  function normalizeUrl(raw) {
    const s = String(raw || '').trim();
    if (!s) return { ok: false, empty: true };
    const m = s.match(URL_RE);
    if (!m) return { ok: false };
    return { ok: true, url: 'https://x.com/' + m[1] + '/status/' + m[2], handle: m[1] };
  }

  function log(msg, level) {
    const line = document.createElement('div');
    line.className = 'log-line log-' + (level || 'info');
    const time = document.createElement('span');
    time.className = 'log-time';
    time.textContent = new Date().toLocaleTimeString('es-ES', { hour12: false });
    const text = document.createElement('span');
    text.textContent = msg;
    line.append(time, text);
    logEl.appendChild(line);
    while (logEl.childElementCount > 600) logEl.removeChild(logEl.firstChild);
    logEl.scrollTop = logEl.scrollHeight;
    logCount.textContent = logEl.childElementCount;
    parseBans(msg);
  }

  function setHint(msg, kind) {
    hint.textContent = msg || '';
    hint.className = 'hint' + (kind ? ' ' + kind : '');
  }

  function setConnected(ok) {
    connected = ok;
    chip.classList.toggle('on', ok);
    chip.classList.toggle('off', !ok);
    chipText.textContent = ok ? 'Puente conectado' : 'Sin conexión';
    renderButton();
  }

  function setBusy(b) {
    running = b;
    app.setAttribute('aria-busy', b ? 'true' : 'false');
    renderButton();
  }

  function setSpeed(s) {
    speed = SPEEDS[s] ? s : 'normal';
    document.querySelectorAll('.speed-btn').forEach(b =>
      b.classList.toggle('active', b.dataset.speed === speed));
    speedName.textContent = SPEEDS[speed].name;
    speedNote.textContent = SPEEDS[speed].note;
    updateDevCount();
    try { localStorage.setItem('cxSpeed', speed); } catch (e) { /* sin almacenamiento */ }
  }

  function renderButton() {
    const n = normalizeUrl(input.value);
    urlOk.classList.toggle('show', n.ok && !running);
    handleChip.hidden = !n.ok;
    if (n.ok) handleChip.textContent = '@' + n.handle;

    if (running) {
      btnLabel.textContent = 'Detener';
      btn.classList.add('is-stop');
      btn.disabled = false;
      input.disabled = true;
      return;
    }
    btnLabel.textContent = 'Dar Like';
    btn.classList.remove('is-stop');
    btn.disabled = !connected || !configured.length || !n.ok;
    input.disabled = false;
  }

  function setProgress(done, total, label) {
    lastDone = Number(done) || 0;
    lastTotal = Number(total) || 0;
    if (!lastTotal) { progress.hidden = true; return; }
    const pct = Math.max(0, Math.min(100, Math.round(lastDone / lastTotal * 100)));
    progress.hidden = false;
    progressFill.style.width = pct + '%';
    progressPct.textContent = pct + '%';
    progressLabel.textContent = (label || 'Equipos') + ' ' + lastDone + '/' + lastTotal;
    track.setAttribute('aria-valuenow', String(pct));
  }

  // Un dispositivo puede tener uno o los dos navegadores en devices.json.
  function browserList(config) {
    const cfg = config || {};
    const list = Array.isArray(cfg.browsers) && cfg.browsers.length
      ? cfg.browsers
      : [cfg.browser === 'firefox' ? 'firefox' : 'brave'];
    return list.map(b => b === 'firefox' ? 'firefox' : 'brave');
  }

  function browserLabel(config) {
    return browserList(config).map(b => b === 'firefox' ? 'Firefox' : 'Brave').join(' + ');
  }

  function countsHtml(c) {
    const skip = c.skip ? '<span class="warn">' + c.skip + ' omit.</span>' : '0 omit.';
    const fail = c.fail ? '<span class="bad">' + c.fail + ' fallos</span>' : '0 fallos';
    return '<b>' + c.ok + ' OK</b> · ' + skip + ' · ' + fail;
  }

  function parseSummary(msg) {
    const out = {};
    if (!msg) return out;
    BROWSER_SEG.lastIndex = 0;
    let m;
    while ((m = BROWSER_SEG.exec(msg))) {
      out[m[1].toLowerCase()] = {
        ok: Number(m[2]), skip: Number(m[3]), fail: Number(m[4]), reason: m[5] || ''
      };
    }
    return out;
  }

  function stripSummary(msg) {
    if (!msg) return '';
    BROWSER_SEG.lastIndex = 0;
    return msg.replace(BROWSER_SEG, ' ')
      .replace(/\s*[·•|]\s*/g, ' ')
      .replace(/\s{2,}/g, ' ')
      .replace(/^[-–—:;\s]+|[-–—:;\s]+$/g, '')
      .trim();
  }

  function updateDevCount() {
    if (!configured.length) { devCount.textContent = 'Sin equipos configurados'; return; }
    const conc = Math.min(Math.max(1, selected.size), SPEEDS[speed].conc);
    devCount.textContent = configured.length + ' configurados · ' + selected.size +
      ' seleccionados · ' + conc + ' a la vez';
  }

  function renderDevices() {
    devicesEl.innerHTML = '';
    rows.clear();
    rowByNo.clear();
    updateDevCount();

    if (!configured.length) {
      const d = document.createElement('div');
      d.className = 'device err';
      d.innerHTML = '<div class="device-top"><span class="dev-badge err">Sin equipos</span></div>' +
        '<div class="dev-status">No hay dispositivos configurados en devices.json.</div>';
      devicesEl.appendChild(d);
      return;
    }

    configured.forEach(dev => {
      const el = document.createElement('div');
      el.className = 'device';
      el.setAttribute('role', 'listitem');
      el.setAttribute('aria-label', 'Equipo ' + dev.no);

      const top = document.createElement('div');
      top.className = 'device-top';

      const check = document.createElement('input');
      check.type = 'checkbox';
      check.className = 'dev-check';
      check.checked = selected.has(dev.deviceId);
      check.setAttribute('aria-label', 'Seleccionar equipo ' + dev.no);
      check.addEventListener('change', () => {
        if (check.checked) selected.add(dev.deviceId);
        else selected.delete(dev.deviceId);
        updateDevCount();
      });

      const no = document.createElement('span');
      no.className = 'dev-no';
      no.textContent = '#' + dev.no;
      const badge = document.createElement('span');
      badge.className = 'dev-badge';
      badge.textContent = 'En espera';
      top.append(check, no, badge);

      const brows = document.createElement('div');
      brows.className = 'device-browsers';
      const counts = {};
      const accEls = {};
      const browsers = browserList(dev.config);
      browsers.forEach(name => {
        const row = document.createElement('div');
        row.className = 'brow';
        const tag = document.createElement('span');
        tag.className = 'tag ' + name;
        tag.textContent = name === 'brave' ? 'B' : 'F';
        const nameEl = document.createElement('span');
        nameEl.textContent = name === 'brave' ? 'Brave' : 'Firefox';
        const val = document.createElement('span');
        val.className = 'counts';
        val.textContent = '—';
        row.append(tag, nameEl, val);
        brows.appendChild(row);
        counts[name] = val;

        const acc = document.createElement('details');
        acc.className = 'acc-box';
        const sum = document.createElement('summary');
        sum.textContent = 'Cuentas';
        const list = document.createElement('div');
        list.className = 'acc-rows';
        acc.append(sum, list);
        brows.appendChild(acc);
        accEls[name] = { acc, sum, list };
      });

      const status = document.createElement('div');
      status.className = 'dev-status';
      status.hidden = true;

      el.append(top, brows, status);
      el.title = browserLabel(dev.config);
      devicesEl.appendChild(el);
      const refs = { el, badge, counts, browsers, status, no: String(dev.no), accEls };
      rows.set(dev.deviceId, refs);
      rowByNo.set(String(dev.no), refs);
    });

    configured.forEach(dev => renderAccountLists(dev.no));
  }

  // Pinta las cuentas conocidas (lista del navegador + resultados) de un equipo.
  function renderAccountLists(no) {
    const r = rowByNo.get(String(no));
    if (!r) return;
    for (const browser of r.browsers) {
      const box = r.accEls[browser];
      if (!box) continue;
      const key = `${no}|${browser}|`;
      const handles = accountsByDevice.get(`${no}|${browser}`) || [];
      const resultHandles = [...accountResults.keys()]
        .filter(k => k.startsWith(key))
        .map(k => k.slice(key.length));
      const all = [...new Set([...handles, ...resultHandles])].sort();
      box.sum.textContent = 'Cuentas (' + all.length + ')';
      box.list.innerHTML = '';
      for (const h of all) {
        const res = accountResults.get(key + h);
        const row = document.createElement('div');
        row.className = 'acc-row ' + (res ? res.status : '');
        const dot = document.createElement('span');
        dot.className = 'dot';
        const name = document.createElement('span');
        name.className = 'ah';
        name.textContent = '@' + h;
        const det = document.createElement('span');
        det.className = 'ad';
        det.textContent = res ? res.detail : 'pendiente';
        det.title = res ? res.detail : '';
        row.append(dot, name, det);
        box.list.appendChild(row);
      }
    }
  }

  function parseAccountEvent(e) {
    if (!e || !e.msg) return;
    const no = e.no != null ? String(e.no) : '';
    const msg = String(e.msg);

    const nav = msg.match(/navegador (Brave|Firefox)/);
    if (nav && no) { browserByNo.set(no, nav[1]); return; }

    const list = msg.match(/^Cuentas en (Brave|Firefox): (.*)$/);
    if (list && no) {
      const browser = list[1].toLowerCase();
      const handles = list[2].split(',')
        .map(s => s.trim().replace(/^@/, ''))
        .filter(h => /^[A-Za-z0-9_]+$/.test(h));
      accountsByDevice.set(`${no}|${browser}`, handles);
      renderAccountLists(no);
      return;
    }

    const cu = msg.match(/^Cuenta \d+\/\d+ @([A-Za-z0-9_]+): (.*)$/);
    if (cu && no) { accountOutcome(no, cu[1], cu[2]); return; }

    const bare = msg.match(/^@([A-Za-z0-9_]+): (.*)$/);
    if (bare && no) { accountOutcome(no, bare[1], bare[2]); }
  }

  function accountOutcome(no, handle, text) {
    const browser = (browserByNo.get(no) || '').toLowerCase();
    if (!browser) return;
    if (/^cambio verificado/.test(text)) return;
    let status = 'fail';
    if (/^ya tenía Like/.test(text)) status = 'already';
    else if (/^Like OK/.test(text)) status = 'ok';
    else if (/suspendida|sesión caducada|Cloudflare|rate limit|se omite/i.test(text)) status = 'skip';
    accountResults.set(`${no}|${browser}|${handle}`, { status, detail: text });
    renderAccountLists(no);
  }

  function setDeviceState(deviceId, state, msg) {
    const r = rows.get(deviceId);
    if (!r) return;
    const st = state || '';

    r.el.className = 'device' + (st ? ' ' + st : '');
    r.badge.className = 'dev-badge' + (st ? ' ' + st : '');
    r.badge.textContent = BADGE[st] || 'En espera';

    const parsed = parseSummary(msg);
    let shown = false;
    r.browsers.forEach(name => {
      const c = parsed[name];
      if (c) {
        r.counts[name].innerHTML = countsHtml(c);
        shown = true;
      }
    });

    const reasons = Object.keys(parsed)
      .filter(name => parsed[name].reason)
      .map(name => (name === 'brave' ? 'Brave' : 'Firefox') + ': ' + parsed[name].reason);
    const rest = reasons.length ? reasons.join(' · ') : stripSummary(msg);

    if (rest) {
      r.status.hidden = false;
      r.status.textContent = rest;
    } else if (!shown) {
      r.status.hidden = false;
      r.status.textContent = msg || (st === 'run' ? 'Ejecutando…' : '');
    } else {
      r.status.hidden = true;
      r.status.textContent = '';
    }

    if (msg) r.el.title = msg;
  }

  function setCounters(ok, skip, fail) {
    const o = Number(ok) || 0;
    const s = Number(skip) || 0;
    const f = Number(fail) || 0;
    $('statOK').textContent = o;
    $('statSkip').textContent = s;
    $('statFail').textContent = f;
    lastCounts = { ok: o, skip: s, fail: f };
  }

  // Recoge del registro las cuentas omitidas: dispositivo, navegador y motivo.
  function parseBans(msg) {
    if (!msg) return;
    const nav = msg.match(/^#(\d+) navegador (Brave|Firefox)/);
    if (nav) { browserByNo.set(nav[1], nav[2]); return; }

    const det = msg.match(/^#(\d+) .*? - omitidas: (.*?)(?: \| fallos: |$)/);
    if (det) {
      const no = det[1];
      const browser = browserByNo.get(no) || '';
      let changed = false;
      for (const part of det[2].split(' | ')) {
        const m = part.trim().match(/^@([A-Za-z0-9_]+): (.*)$/);
        if (!m) continue;
        banned.set(`${no}|${browser}|${m[1]}`, { no, browser, handle: m[1], reason: m[2] });
        changed = true;
      }
      if (changed) renderBanned();
      return;
    }

    const whole = msg.match(/^#(\d+) \d+ OK, \d+ omitidas, 0 fallos \(([^)]+)\)/);
    if (whole && /sesi[oó]n caducada|cloudflare|verificaci[oó]n/i.test(whole[2])) {
      const no = whole[1];
      const browser = browserByNo.get(no) || '';
      banned.set(`${no}|${browser}|__browser__`, {
        no, browser, handle: 'todo el navegador', reason: whole[2]
      });
      renderBanned();
      return;
    }

    // Omisión de todo el navegador en una sola línea: "#N sesión caducada, se omite"
    const bskip = msg.match(/^#(\d+) (.+), se omite$/);
    if (bskip) {
      const no = bskip[1];
      const browser = browserByNo.get(no) || '';
      banned.set(`${no}|${browser}|__browser__`, {
        no, browser, handle: 'todo el navegador', reason: bskip[2] + ', se omite'
      });
      renderBanned();
    }
  }

  function renderBanned() {
    const items = [...banned.values()].sort((a, b) =>
      Number(a.no) - Number(b.no) ||
      String(a.browser).localeCompare(String(b.browser)) ||
      a.handle.localeCompare(b.handle));

    bannedPanel.hidden = items.length === 0;
    bannedCount.textContent = String(items.length);
    bannedList.innerHTML = '';
    for (const it of items) {
      const row = document.createElement('div');
      row.className = 'banned-row';

      const no = document.createElement('span');
      no.className = 'bno';
      no.textContent = '#' + it.no;

      const tag = document.createElement('span');
      tag.className = 'tag ' + (it.browser === 'Firefox' ? 'firefox' : 'brave');
      tag.textContent = it.browser === 'Firefox' ? 'F' : 'B';

      const h = document.createElement('span');
      h.className = 'bh';
      h.textContent = it.handle;

      const r = document.createElement('span');
      r.className = 'br';
      r.textContent = it.reason;

      row.append(no, tag, h, r);
      bannedList.appendChild(row);
    }
  }

  function applyStatus(s) {
    if (!s || !s.running) return;
    setBusy(true);
    setCounters(s.accountsOk != null ? s.accountsOk : s.ok, s.skipped,
      s.accountsFail != null ? s.accountsFail : s.fail);
    setProgress(s.done, s.total, 'Equipos');
    setHint('Dando Like…');
    (s.current || []).forEach(c => setDeviceState(c.deviceId, c.state, c.msg));
  }

  async function loadDevices() {
    try {
      const r = await fetch('/api/devices', { cache: 'no-store' });
      const j = await r.json();
      if (!j.ok) throw new Error(j.error || 'Error');
      configured = (j.devices || []).filter(d => d.configured === true);
      if (!selectionInitialized && configured.length) {
        configured.forEach(d => selected.add(d.deviceId));
        selectionInitialized = true;
      }
      setConnected(true);
      renderDevices();
      devicesReady = true;
      if (lastStatus) applyStatus(lastStatus);
      while (deviceBuffer.length) {
        const m = deviceBuffer.shift();
        setDeviceState(m.deviceId, m.state, m.msg);
      }
      renderButton();
      const names = configured.map(d => '#' + d.no + ' ' + browserLabel(d.config));
      log('Dispositivos: ' + (names.length ? names.join(' · ') : 'ninguno configurado'), 'info');
    } catch (e) {
      connected = false;
      configured = [];
      chip.classList.remove('on');
      chip.classList.add('off');
      chipText.textContent = 'Sin conexión';
      renderDevices();
      renderButton();
      setHint('No se pudo conectar con el puente. ¿Está abierto?', 'err');
      log('No se pudo leer /api/devices: ' + e.message, 'err');
      setTimeout(loadDevices, 5000);
    }
  }

  async function start() {
    const q = collectQueueUrls();
    if (!q.ok) {
      input.classList.add('invalid');
      setHint('Link no válido en la cola: ' + q.bad, 'err');
      return;
    }
    if (!q.jobs.length) {
      input.classList.add('invalid');
      setHint('Pega un link válido de X, por ejemplo https://x.com/usuario/status/123', 'err');
      input.focus();
      return;
    }
    if (!configured.length) {
      setHint('No hay dispositivos configurados en devices.json.', 'err');
      return;
    }
    const devs = configured.filter(d => selected.has(d.deviceId));
    if (!devs.length) {
      setHint('Selecciona al menos un equipo.', 'err');
      return;
    }
    const browsers = [...browsersSel];
    if (!browsers.length) {
      setHint('Selecciona Brave, Firefox o ambos.', 'err');
      return;
    }

    input.value = q.jobs[0].url;
    input.classList.remove('invalid');
    logEl.innerHTML = '';
    logCount.textContent = '0';
    banned.clear();
    browserByNo.clear();
    renderBanned();
    accountsByDevice.clear();
    accountResults.clear();
    renderDevices();
    setCounters(0, 0, 0);

    queueJobs = q.jobs.map(j => ({
      url: j.url,
      profile: j.handle,
      deviceIds: devs.map(d => d.deviceId),
      deviceConfigs: buildDeviceConfigs(devs, browsers)
    }));
    queueIndex = 0;
    queueStopped = false;
    queueTotals = { ok: 0, skip: 0, fail: 0 };
    lastErrorDevices = [];
    retryBtn.hidden = true;
    setBusy(true);
    startTimer();
    requestNotify();
    runNextJob();
  }

  function collectQueueUrls() {
    const raw = [input.value, ...String(queueText.value || '').split(/\r?\n/)];
    const jobs = [];
    for (const s of raw) {
      const t = String(s || '').trim();
      if (!t) continue;
      const n = normalizeUrl(t);
      if (!n.ok) return { ok: false, bad: t };
      if (!jobs.some(j => j.url === n.url)) jobs.push(n);
    }
    return { ok: true, jobs };
  }

  function buildDeviceConfigs(devs, browsers) {
    const cfg = {};
    for (const d of devs) cfg[d.deviceId] = { browsers: [...browsers] };
    return cfg;
  }

  async function runNextJob() {
    if (queueStopped || queueIndex >= queueJobs.length) { finalizeQueue(); return; }
    const job = queueJobs[queueIndex];
    currentJobLabel = queueJobs.length > 1
      ? 'Publicación ' + (queueIndex + 1) + '/' + queueJobs.length + ' @' + job.profile
      : '@' + job.profile;
    lastPostUrl = job.url;
    setHint(currentJobLabel + ' · Dando Like…');
    setProgress(0, job.deviceIds.length, 'Equipos');
    lastDone = 0;
    lastTotal = job.deviceIds.length;
    try {
      const r = await fetch('/api/run', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'profileloop',
          deviceIds: job.deviceIds,
          concurrency: Math.min(job.deviceIds.length, SPEEDS[speed].conc),
          pace: SPEEDS[speed].pace,
          postUrl: job.url,
          profile: job.profile,
          returnToStart: true,
          deviceConfigs: job.deviceConfigs
        })
      });
      const j = await r.json();
      if (!j.ok) throw new Error(j.error || 'No aceptado');
    } catch (e) {
      queueStopped = true;
      log('No se pudo iniciar: ' + e.message, 'err');
      setHint('No se pudo iniciar: ' + e.message, 'err');
      logBox.open = true;
      finalizeQueue();
    }
  }

  async function finalizeQueue() {
    stopTimer();
    setBusy(false);
    const t = queueTotals;
    if (queueStopped) {
      setHint('Detenido.');
    } else {
      const msg = 'Cola terminada: ' + t.ok + ' OK, ' + t.skip + ' omitidas, ' + t.fail + ' fallos';
      setHint(msg, t.fail > 0 ? 'err' : 'ok');
      log(msg, t.fail > 0 ? 'err' : 'ok');
    }
    currentJobLabel = '';
    try {
      const s = await (await fetch('/api/status')).json();
      lastStatus = s;
      lastErrorDevices = (s.current || []).filter(d => d.state === 'err').map(d => d.deviceId);
      retryBtn.hidden = !lastErrorDevices.length || !lastPostUrl;
      if (lastErrorDevices.length) {
        setHint(hint.textContent + ' · ' + lastErrorDevices.length + ' equipo(s) para reintentar', 'err');
      }
    } catch (e) { /* sin estado */ }
    notifyDone();
  }

  function startTimer() {
    stopTimer();
    runStartedAt = Date.now();
    timingEl.hidden = false;
    elapsedEl.textContent = '00:00';
    timerId = setInterval(updateTiming, 1000);
    updateTiming();
  }

  function stopTimer() {
    if (timerId) clearInterval(timerId);
    timerId = null;
  }

  function fmtTime(sec) {
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return String(m).padStart(2, '0') + ':' + String(s).padStart(2, '0');
  }

  function updateTiming() {
    if (!runStartedAt) return;
    const el = Math.floor((Date.now() - runStartedAt) / 1000);
    elapsedEl.textContent = fmtTime(el);
    if (lastDone > 0 && lastTotal > 0 && lastDone < lastTotal) {
      const remaining = Math.round((el / lastDone) * (lastTotal - lastDone));
      etaEl.textContent = 'quedan ~' + fmtTime(remaining);
    } else if (lastTotal && lastDone >= lastTotal) {
      etaEl.textContent = 'completado';
    } else {
      etaEl.textContent = 'quedan ~--';
    }
    const accounts = lastCounts.ok + lastCounts.skip + lastCounts.fail;
    const mins = el / 60;
    rateEl.textContent = mins > 0 ? (accounts / mins).toFixed(1) + ' cuentas/min' : '0.0 cuentas/min';
    document.title = (running ? '⏳ ' + lastDone + '/' + lastTotal + ' · ' : '') + 'Control X — Dar Like';
  }

  async function requestNotify() {
    try {
      if ('Notification' in window && Notification.permission === 'default') {
        await Notification.requestPermission();
      }
    } catch (e) { /* sin permiso */ }
  }

  function notifyDone() {
    const t = queueTotals;
    try {
      if ('Notification' in window && Notification.permission === 'granted') {
        new Notification('Control X', {
          body: 'Cola terminada: ' + t.ok + ' OK, ' + t.skip + ' omitidas, ' + t.fail + ' fallos'
        });
      }
    } catch (e) { /* sin notificación */ }
    document.title = 'Control X — Dar Like';
  }

  async function stop() {
    queueStopped = true;
    queueJobs = [];
    try {
      await fetch('/api/stop', { method: 'POST' });
      setHint('Deteniendo…');
    } catch (e) {
      setHint('No se pudo detener: ' + e.message, 'err');
    }
  }

  btn.addEventListener('click', () => running ? stop() : start());

  document.querySelectorAll('.speed-btn').forEach(b =>
    b.addEventListener('click', () => setSpeed(b.dataset.speed)));

  selAllBtn.addEventListener('click', () => {
    configured.forEach(d => selected.add(d.deviceId));
    renderDevices();
  });

  selNoneBtn.addEventListener('click', () => {
    selected.clear();
    renderDevices();
  });

  document.querySelectorAll('.btoggle').forEach(b => {
    b.addEventListener('click', () => {
      const name = b.dataset.browser;
      if (browsersSel.has(name)) {
        if (browsersSel.size === 1) return;
        browsersSel.delete(name);
      } else {
        browsersSel.add(name);
      }
      b.classList.toggle('active', browsersSel.has(name));
    });
  });

  queueText.addEventListener('input', updateQueueCount);
  retryBtn.addEventListener('click', retryFailures);
  csvBtn.addEventListener('click', exportCsv);

  function updateQueueCount() {
    const n = String(queueText.value || '').split(/\r?\n/).filter(s => s.trim()).length;
    queueCount.textContent = String(n);
  }

  function retryFailures() {
    if (running || !lastErrorDevices.length || !lastPostUrl) return;
    const n = normalizeUrl(lastPostUrl);
    if (!n.ok) return;
    const devs = configured.filter(d => lastErrorDevices.includes(d.deviceId));
    if (!devs.length) return;
    const browsers = [...browsersSel];
    if (!browsers.length) return;

    queueJobs = [{
      url: n.url,
      profile: n.handle,
      deviceIds: devs.map(d => d.deviceId),
      deviceConfigs: buildDeviceConfigs(devs, browsers)
    }];
    queueIndex = 0;
    queueStopped = false;
    queueTotals = { ok: 0, skip: 0, fail: 0 };
    lastErrorDevices = [];
    retryBtn.hidden = true;
    setBusy(true);
    startTimer();
    requestNotify();
    runNextJob();
  }

  function exportCsv() {
    const out = [['dispositivo', 'navegador', 'cuenta', 'estado', 'detalle']];
    for (const d of configured) {
      for (const b of browserList(d.config)) {
        const key = `${d.no}|${b}|`;
        const handles = accountsByDevice.get(`${d.no}|${b}`) || [];
        const resultHandles = [...accountResults.keys()]
          .filter(k => k.startsWith(key))
          .map(k => k.slice(key.length));
        const all = [...new Set([...handles, ...resultHandles])].sort();
        for (const h of all) {
          const r = accountResults.get(key + h);
          out.push([d.no, b, '@' + h, r ? r.status : 'pendiente', r ? r.detail : '']);
        }
      }
    }
    const csv = out.map(r => r.map(v => '"' + String(v).replace(/"/g, '""') + '"').join(',')).join('\r\n');
    const blob = new Blob(['\ufeff' + csv], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'control-x-cuentas.csv';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  input.addEventListener('input', () => {
    input.classList.remove('invalid');
    if (!running) setHint('');
    renderButton();
  });

  input.addEventListener('blur', () => {
    const n = normalizeUrl(input.value);
    if (n.ok) input.value = n.url;
    else if (input.value.trim()) {
      input.classList.add('invalid');
      setHint('Ese link no parece una publicación de X.', 'err');
    }
  });

  input.addEventListener('paste', () => {
    setTimeout(() => {
      const n = normalizeUrl(input.value);
      if (n.ok) input.value = n.url;
      renderButton();
    }, 0);
  });

  input.addEventListener('keydown', e => {
    if (e.key === 'Enter' && !running) start();
  });

  const es = new EventSource('/api/events');

  es.addEventListener('message', ev => {
    let m;
    try { m = JSON.parse(ev.data); } catch (e) { return; }

    if (m.type === 'log') {
      log(m.msg, m.level);
      parseAccountEvent(m);
    } else if (m.type === 'device') {
      if (devicesReady) setDeviceState(m.deviceId, m.state, m.msg);
      else deviceBuffer.push(m);
    } else if (m.type === 'start') {
      setCounters(0, 0, 0);
      setProgress(0, m.total || configured.length, 'Equipos');
      setHint((currentJobLabel ? currentJobLabel + ' · ' : '') + 'Dando Like…');
      setBusy(true);
    } else if (m.type === 'progress') {
      setCounters(
        m.accountsOk != null ? m.accountsOk : m.ok,
        m.skipped,
        m.accountsFail != null ? m.accountsFail : m.fail
      );
      setProgress(m.done, m.total, 'Equipos');
      setHint((currentJobLabel ? currentJobLabel + ' · ' : '') + m.done + '/' + m.total);
    } else if (m.type === 'done') {
      const ok = m.accountsOk != null ? m.accountsOk : m.ok;
      const fail = m.accountsFail != null ? m.accountsFail : m.fail;
      setCounters(ok, m.skipped, fail);
      queueTotals.ok += Number(ok) || 0;
      queueTotals.skip += Number(m.skipped) || 0;
      queueTotals.fail += Number(fail) || 0;
      if (m.stopped) {
        queueStopped = true;
        progressLabel.textContent = 'Detenido · ' + lastDone + '/' + lastTotal;
        finalizeQueue();
      } else {
        queueIndex++;
        if (queueIndex < queueJobs.length) {
          setHint('Publicación ' + queueIndex + '/' + queueJobs.length + ' terminada. Siguiente…');
          setTimeout(runNextJob, 1200);
        } else {
          setProgress(lastTotal || m.total, lastTotal || m.total, 'Equipos');
          finalizeQueue();
        }
      }
    }
  });

  es.addEventListener('open', () => {
    setConnected(true);
  });

  es.addEventListener('error', () => {
    setConnected(false);
  });

  // Estado inicial: salud, dispositivos y, si ya hay un lote, sus contadores.
  fetch('/api/health').then(r => r.json()).then(h => {
    if (!h.ok) throw new Error('puente');
    setConnected(true);
  }).catch(() => setConnected(false));

  fetch('/api/status').then(r => r.json()).then(s => {
    lastStatus = s;
    applyStatus(s);
  }).catch(() => {});

  // Si el panel se recarga a mitad de un lote, recupera las omitidas del registro.
  fetch('/api/log?since=0').then(r => r.json()).then(j => {
    (j.entries || []).forEach(e => { parseBans(e.msg); parseAccountEvent(e); });
  }).catch(() => {});

  // Velocidad guardada de la última vez.
  try { setSpeed(localStorage.getItem('cxSpeed') || 'normal'); } catch (e) { setSpeed('normal'); }
  updateQueueCount();

  loadDevices();
})();
