(function () {
  'use strict';

  // El panel solo funciona servido por el puente.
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

  // ------------------------------------------------------------------ refs
  const $ = id => document.getElementById(id);

  const UI = {
    app: $('app'),
    chip: $('chip'), chipText: $('chipText'),
    btnTheme: $('btnTheme'), btnDensity: $('btnDensity'), btnHelp: $('btnHelp'),
    postUrl: $('postUrl'), urlOk: $('urlOk'), handleChip: $('handleChip'),
    speedName: $('speedName'), speedNote: $('speedNote'),
    queueBox: $('queueBox'), queueText: $('queueText'), queueCount: $('queueCount'), queueChips: $('queueChips'),
    btnRun: $('btnRun'), btnLabel: $('btnLabel'), hint: $('hint'),
    runbar: $('runbar'), runbarLabel: $('runbarLabel'), rbDot: $('rbDot'),
    rbElapsed: $('rbElapsed'), rbEta: $('rbEta'), rbRate: $('rbRate'),
    rbFill: $('rbFill'), rbPos: $('rbPos'), rbOk: $('rbOk'), rbSkip: $('rbSkip'), rbFail: $('rbFail'),
    btnPause: $('btnPause'), btnStopSmall: $('btnStopSmall'),
    statOK: $('statOK'), statSkip: $('statSkip'), statFail: $('statFail'),
    resultsCount: $('resultsCount'), resultsFoot: $('resultsFoot'),
    donut: $('donut'), donutTotal: $('donutTotal'), spark: $('spark'), sparkMax: $('sparkMax'),
    historyList: $('historyList'), historyCount: $('historyCount'), btnHistoryClear: $('btnHistoryClear'),
    devCount: $('devCount'), devices: $('devices'), devEmpty: $('devEmpty'), devEmptyText: $('devEmptyText'),
    devSearch: $('devSearch'), devStatusFilter: $('devStatusFilter'),
    devBrowserFilter: $('devBrowserFilter'), devSort: $('devSort'),
    selAll: $('selAll'), selNone: $('selNone'), selFail: $('selFail'), selSkip: $('selSkip'), selLastFail: $('selLastFail'),
    retryBtn: $('btnRetry'), reportBtn: $('btnReport'), csvBtn: $('btnCsv'),
    bannedPanel: $('bannedPanel'), bannedList: $('bannedList'), bannedCount: $('bannedCount'),
    logBox: $('logBox'), log: $('log'), logCount: $('logCount'),
    logLevel: $('logLevel'), logSearch: $('logSearch'), logPause: $('logPause'),
    btnLogCopy: $('btnLogCopy'), btnLogDownload: $('btnLogDownload'),
    overlay: $('overlay'), modal: document.querySelector('.modal'),
    modalTitle: $('modalTitle'), modalBody: $('modalBody'), modalFoot: $('modalFoot'), modalClose: $('modalClose'),
    toasts: $('toasts')
  };

  // -------------------------------------------------------------- constantes
  const URL_RE = /^(?:https?:\/\/)?(?:www\.)?(?:x|twitter)\.com\/([A-Za-z0-9_]{1,15})\/status\/(\d+)(?:[/?#].*)?$/i;
  const BROWSER_SEG = /(Brave|Firefox):\s*(\d+)\s*OK,\s*(\d+)\s*omitidas,\s*(\d+)\s*fallos(?:\s*\(([^)]*)\))?/g;
  const BADGE = { run: 'Ejecutando', ok: 'Listo', skip: 'Con omitidas', stop: 'Detenido', err: 'Con error' };
  const STATE_PRIORITY = { run: 0, err: 1, skip: 2, stop: 3, ok: 4, '': 5 };
  const STORE = 'cx.';
  const SPEEDS = {
    fast: {
      name: 'Rápida', conc: 13,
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

  // ----------------------------------------------------------------- estado
  const S = {
    configured: [],
    devicesById: new Map(),
    connected: false,
    running: false,
    paused: false,
    selectionInitialized: false,
    selected: new Set(),
    browsersSel: new Set(['brave', 'firefox']),
    speed: 'normal',
    theme: 'dark',
    density: 'comfortable',
    view: 'list',
    filters: { q: '', status: 'all', browser: 'all', sort: 'no' },
    rows: new Map(),
    rowByNo: new Map(),
    accountsByDevice: new Map(),
    accountResults: new Map(),
    browserByNo: new Map(),
    banned: new Map(),
    deviceState: new Map(),
    deviceProgress: new Map(),
    stuckNotified: new Set(),
    queueJobs: [],
    queueIndex: 0,
    queueStopped: false,
    queueTotals: { ok: 0, skip: 0, fail: 0 },
    activeJob: null,
    restoredQueue: false,
    currentJobLabel: '',
    runStartedAt: 0,
    timerId: null,
    lastCounts: { ok: 0, skip: 0, fail: 0 },
    lastDone: 0,
    lastTotal: 0,
    lastErrorDevices: [],
    lastPostUrl: '',
    lastStatus: null,
    lastRun: null,
    rateSamples: [],
    lastSampleAt: 0,
    logLines: [],
    logPaused: false,
    history: [],
    shotTimer: null,
    modalCleanup: null,
    palette: null,
    replaying: false
  };

  const store = {
    get(key, fallback) {
      try {
        const raw = localStorage.getItem(STORE + key);
        return raw == null ? fallback : JSON.parse(raw);
      } catch (e) { return fallback; }
    },
    set(key, value) {
      try { localStorage.setItem(STORE + key, JSON.stringify(value)); } catch (e) { /* sin almacenamiento */ }
    }
  };

  // -------------------------------------------------------------- utilidades
  function h(tag, cls, text) {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text != null) node.textContent = text;
    return node;
  }

  function clear(node) {
    while (node.firstChild) node.removeChild(node.firstChild);
  }

  function pad2(n) { return String(n).padStart(2, '0'); }

  function fmtTime(sec) {
    const m = Math.floor(sec / 60);
    return pad2(m) + ':' + pad2(sec % 60);
  }

  function fmtDate(iso) {
    const d = new Date(iso);
    if (isNaN(d.getTime())) return '';
    return d.toLocaleString('es-ES', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
  }

  function normalizeUrl(raw) {
    const s = String(raw || '').trim();
    if (!s) return { ok: false, empty: true };
    const m = s.match(URL_RE);
    if (!m) return { ok: false };
    return { ok: true, url: 'https://x.com/' + m[1] + '/status/' + m[2], handle: m[1] };
  }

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

  function deviceById(id) {
    return S.devicesById.get(id) || S.configured.find(d => d.deviceId === id) || null;
  }

  function deviceByNo(no) {
    return S.configured.find(d => String(d.no) === String(no)) || null;
  }

  function reducedMotion() {
    return window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  }

  function animateNumber(node, to) {
    const target = Number(to) || 0;
    const from = Number(node.dataset.value || node.textContent) || 0;
    node.dataset.value = String(target);
    if (reducedMotion() || from === target) { node.textContent = String(target); return; }
    const start = performance.now();
    const dur = 320;
    function tick(now) {
      const p = Math.min(1, (now - start) / dur);
      const eased = 1 - Math.pow(1 - p, 3);
      node.textContent = String(Math.round(from + (target - from) * eased));
      if (p < 1) requestAnimationFrame(tick);
    }
    requestAnimationFrame(tick);
  }

  function copyText(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      return navigator.clipboard.writeText(text);
    }
    const ta = h('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand('copy'); } catch (e) { /* nada */ }
    document.body.removeChild(ta);
    return Promise.resolve();
  }

  // --------------------------------------------------------------- toasts
  function toast(msg, kind, ms) {
    const node = h('div', 'toast' + (kind ? ' ' + kind : ''), msg);
    UI.toasts.appendChild(node);
    setTimeout(() => {
      node.classList.add('out');
      setTimeout(() => node.remove(), 220);
    }, ms || 4200);
  }

  // --------------------------------------------------------------- modales
  function openModal(title, body, opts) {
    const o = opts || {};
    closeModal();
    UI.modalTitle.textContent = title;
    clear(UI.modalBody);
    if (body) {
      if (Array.isArray(body)) body.forEach(n => UI.modalBody.appendChild(n));
      else UI.modalBody.appendChild(body);
    }
    clear(UI.modalFoot);
    if (o.foot && o.foot.length) {
      o.foot.forEach(n => UI.modalFoot.appendChild(n));
      UI.modalFoot.hidden = false;
    } else {
      UI.modalFoot.hidden = true;
    }
    UI.modal.classList.toggle('wide', !!o.wide);
    UI.overlay.hidden = false;
    S.modalCleanup = o.cleanup || null;
    const focus = UI.modalBody.querySelector('input,button,select,textarea');
    if (focus) setTimeout(() => focus.focus(), 40);
  }

  function closeModal() {
    if (S.shotTimer) { clearInterval(S.shotTimer); S.shotTimer = null; }
    if (S.modalCleanup) { try { S.modalCleanup(); } catch (e) {} S.modalCleanup = null; }
    UI.overlay.hidden = true;
    clear(UI.modalBody);
    clear(UI.modalFoot);
  }

  // ------------------------------------------------------------------ tema
  function setTheme(theme) {
    S.theme = ['dark', 'light', 'auto'].includes(theme) ? theme : 'dark';
    document.documentElement.dataset.theme = S.theme;
    UI.btnTheme.title = 'Tema: ' + ({ dark: 'oscuro', light: 'claro', auto: 'automático' })[S.theme];
    store.set('theme', S.theme);
  }

  function cycleTheme() {
    const order = ['dark', 'light', 'auto'];
    setTheme(order[(order.indexOf(S.theme) + 1) % order.length]);
    toast('Tema: ' + ({ dark: 'oscuro', light: 'claro', auto: 'automático' })[S.theme], 'info', 1800);
  }

  function setDensity(mode) {
    S.density = mode === 'compact' ? 'compact' : 'comfortable';
    document.documentElement.dataset.density = S.density;
    UI.btnDensity.title = 'Densidad: ' + (S.density === 'compact' ? 'compacta' : 'cómoda');
    store.set('density', S.density);
  }

  function cycleDensity() {
    setDensity(S.density === 'compact' ? 'comfortable' : 'compact');
    toast('Densidad ' + (S.density === 'compact' ? 'compacta' : 'cómoda'), 'info', 1600);
  }

  function setView(view) {
    S.view = view === 'wall' ? 'wall' : 'list';
    UI.devices.className = 'devices view-' + S.view;
    document.querySelectorAll('.view-btn').forEach(b =>
      b.classList.toggle('active', b.dataset.view === S.view));
    store.set('view', S.view);
  }

  // --------------------------------------------------------------- registro
  function log(msg, level) {
    const lvl = level || 'info';
    const text = String(msg == null ? '' : msg);
    S.logLines.push({ t: new Date().toISOString(), level: lvl, msg: text });
    if (S.logLines.length > 1200) S.logLines.splice(0, S.logLines.length - 1200);

    const line = h('div', 'log-line log-' + lvl);
    line.dataset.level = lvl;
    line.dataset.text = text.toLowerCase();
    line.append(h('span', 'log-time', new Date().toLocaleTimeString('es-ES', { hour12: false })), h('span', null, text));
    UI.log.appendChild(line);
    while (UI.log.childElementCount > 600) UI.log.removeChild(UI.log.firstChild);
    UI.logCount.textContent = String(UI.log.childElementCount);
    if (!S.logPaused) UI.log.scrollTop = UI.log.scrollHeight;
    applyLogFilter();
    parseBans(text);
  }

  function applyLogFilter() {
    const lvl = UI.logLevel.value;
    const q = UI.logSearch.value.trim().toLowerCase();
    for (const line of UI.log.children) {
      const okLevel = lvl === 'all' || line.dataset.level === lvl;
      const okText = !q || line.dataset.text.includes(q);
      line.hidden = !(okLevel && okText);
    }
  }

  function logText() {
    return S.logLines.map(l => '[' + l.t + '] [' + l.level + '] ' + l.msg).join('\r\n');
  }

  // ------------------------------------------------------------ conexión/botón
  function setConnected(ok) {
    S.connected = ok;
    UI.chip.classList.toggle('on', ok);
    UI.chip.classList.toggle('off', !ok);
    UI.chipText.textContent = ok ? 'Puente conectado' : 'Sin conexión';
    renderButton();
  }

  function setHint(msg, kind) {
    UI.hint.textContent = msg || '';
    UI.hint.className = 'hint' + (kind ? ' ' + kind : '');
  }

  function setBusy(b) {
    S.running = b;
    UI.app.setAttribute('aria-busy', b ? 'true' : 'false');
    UI.btnPause.hidden = !b;
    UI.btnStopSmall.hidden = !b;
    if (!b) {
      S.paused = false;
      updatePauseUI();
    }
    renderButton();
  }

  function setSpeed(s) {
    S.speed = SPEEDS[s] ? s : 'normal';
    document.querySelectorAll('.speed-btn').forEach(b =>
      b.classList.toggle('active', b.dataset.speed === S.speed));
    UI.speedName.textContent = SPEEDS[S.speed].name;
    UI.speedNote.textContent = SPEEDS[S.speed].note;
    store.set('speed', S.speed);
    updateDevCount();
  }

  function renderButton() {
    const n = normalizeUrl(UI.postUrl.value);
    UI.urlOk.classList.toggle('show', n.ok && !S.running);
    UI.handleChip.hidden = !n.ok;
    if (n.ok) UI.handleChip.textContent = '@' + n.handle;

    if (S.running) {
      UI.btnLabel.textContent = 'Detener';
      UI.btnRun.classList.add('is-stop', 'is-running');
      UI.btnRun.disabled = false;
      UI.postUrl.disabled = true;
      return;
    }
    UI.btnLabel.textContent = 'Dar Like';
    UI.btnRun.classList.remove('is-stop', 'is-running');
    UI.btnRun.disabled = !S.connected || !S.configured.length || !n.ok;
    UI.postUrl.disabled = false;
  }

  function updateDevCount() {
    if (!S.configured.length) { UI.devCount.textContent = 'Sin equipos configurados'; return; }
    const conc = Math.min(Math.max(1, S.selected.size), SPEEDS[S.speed].conc);
    UI.devCount.textContent = S.configured.length + ' configurados · ' + S.selected.size +
      ' seleccionados · ' + conc + ' a la vez';
  }

  // --------------------------------------------------------------- runbar
  function showRunbar() { UI.runbar.hidden = false; }

  function setRunLabel(text) {
    UI.runbarLabel.textContent = text || 'Listo';
  }

  function updatePauseUI() {
    UI.btnPause.textContent = S.paused ? 'Reanudar' : 'Pausar';
    UI.runbar.classList.toggle('paused', !!S.paused && S.running);
    if (S.running) setRunLabel(S.paused ? 'Pausado' + (S.currentJobLabel ? ' · ' + S.currentJobLabel : '') : 'Dando Like' + (S.currentJobLabel ? ' · ' + S.currentJobLabel : ''));
  }

  function setProgress(done, total) {
    S.lastDone = Number(done) || 0;
    S.lastTotal = Number(total) || 0;
    const pct = S.lastTotal ? Math.max(0, Math.min(100, Math.round(S.lastDone / S.lastTotal * 100))) : 0;
    UI.rbFill.style.width = pct + '%';
    UI.rbPos.textContent = S.lastDone + '/' + S.lastTotal;
  }

  function setCounters(ok, skip, fail) {
    const o = Number(ok) || 0;
    const s = Number(skip) || 0;
    const f = Number(fail) || 0;
    S.lastCounts = { ok: o, skip: s, fail: f };
    animateNumber(UI.statOK, o);
    animateNumber(UI.statSkip, s);
    animateNumber(UI.statFail, f);
    UI.rbOk.textContent = String(o);
    UI.rbSkip.textContent = String(s);
    UI.rbFail.textContent = String(f);
    drawDonut();
    updateResultsFoot();
  }

  function updateResultsFoot() {
    const c = S.lastCounts;
    const total = c.ok + c.skip + c.fail;
    UI.resultsCount.textContent = total + ' cuenta' + (total === 1 ? '' : 's');
    if (!total) { UI.resultsFoot.textContent = 'Sin datos todavía.'; return; }
    const states = { ok: 0, skip: 0, err: 0, stop: 0, run: 0 };
    S.configured.forEach(d => {
      const st = S.deviceState.get(d.deviceId);
      if (st && states[st.state] != null) states[st.state]++;
    });
    const parts = [];
    if (states.ok) parts.push(states.ok + ' equipo' + (states.ok === 1 ? '' : 's') + ' OK');
    if (states.err) parts.push(states.err + ' con fallo');
    if (states.skip) parts.push(states.skip + ' con omitidas');
    UI.resultsFoot.textContent = parts.length ? parts.join(' · ') : 'En curso…';
  }

  // --------------------------------------------------------------- gráficos
  function drawDonut() {
    const c = S.lastCounts;
    const total = c.ok + c.skip + c.fail;
    UI.donutTotal.textContent = String(total);
    const NS = 'http://www.w3.org/2000/svg';
    while (UI.donut.firstChild) UI.donut.removeChild(UI.donut.firstChild);

    const R = 15.9155;
    const C = 2 * Math.PI * R;
    const bg = document.createElementNS(NS, 'circle');
    bg.setAttribute('cx', '21'); bg.setAttribute('cy', '21'); bg.setAttribute('r', String(R));
    bg.setAttribute('class', 'd-bg');
    UI.donut.appendChild(bg);
    if (!total) return;

    let offset = 0;
    const segments = [
      ['d-ok', c.ok], ['d-skip', c.skip], ['d-fail', c.fail]
    ];
    for (const [cls, value] of segments) {
      if (!value) continue;
      const len = (value / total) * C;
      const circle = document.createElementNS(NS, 'circle');
      circle.setAttribute('cx', '21'); circle.setAttribute('cy', '21'); circle.setAttribute('r', String(R));
      circle.setAttribute('class', cls);
      circle.setAttribute('stroke-dasharray', len + ' ' + C);
      circle.setAttribute('stroke-dashoffset', String(-offset));
      UI.donut.appendChild(circle);
      offset += len;
    }
  }

  function drawSpark() {
    const NS = 'http://www.w3.org/2000/svg';
    while (UI.spark.firstChild) UI.spark.removeChild(UI.spark.firstChild);
    const data = S.rateSamples.slice(-40);
    if (!data.length) {
      UI.sparkMax.textContent = '0.0';
      const flat = document.createElementNS(NS, 'polyline');
      flat.setAttribute('points', '0,32 120,32');
      flat.setAttribute('opacity', '0.28');
      UI.spark.appendChild(flat);
      return;
    }
    const max = Math.max(1, ...data);
    UI.sparkMax.textContent = max.toFixed(1);
    const W = 120, H = 34;
    const step = data.length > 1 ? W / (data.length - 1) : W;
    const pts = data.map((v, i) => [i * step, H - (v / max) * (H - 4) - 2]);
    const poly = document.createElementNS(NS, 'polygon');
    poly.setAttribute('points', '0,' + H + ' ' + pts.map(p => p.join(',')).join(' ') + ' ' + W + ',' + H);
    UI.spark.appendChild(poly);
    const line = document.createElementNS(NS, 'polyline');
    line.setAttribute('points', pts.map(p => p.join(',')).join(' '));
    UI.spark.appendChild(line);
  }

  // --------------------------------------------------------------- temporizador
  function startTimer() {
    stopTimer();
    S.runStartedAt = Date.now();
    S.lastSampleAt = 0;
    UI.rbElapsed.textContent = '00:00';
    S.timerId = setInterval(updateTiming, 1000);
    updateTiming();
  }

  function stopTimer() {
    if (S.timerId) clearInterval(S.timerId);
    S.timerId = null;
  }

  function updateTiming() {
    if (!S.runStartedAt) return;
    const el = Math.floor((Date.now() - S.runStartedAt) / 1000);
    UI.rbElapsed.textContent = fmtTime(el);
    if (S.lastDone > 0 && S.lastTotal > 0 && S.lastDone < S.lastTotal) {
      UI.rbEta.textContent = 'quedan ~' + fmtTime(Math.round((el / S.lastDone) * (S.lastTotal - S.lastDone)));
    } else if (S.lastTotal && S.lastDone >= S.lastTotal) {
      UI.rbEta.textContent = 'completado';
    } else {
      UI.rbEta.textContent = 'quedan ~--';
    }
    const accounts = S.lastCounts.ok + S.lastCounts.skip + S.lastCounts.fail;
    const mins = el / 60;
    const rate = mins > 0 ? accounts / mins : 0;
    UI.rbRate.textContent = rate.toFixed(1) + ' c/min';

    if (el - S.lastSampleAt >= 5 && S.running) {
      S.lastSampleAt = el;
      S.rateSamples.push(rate);
      if (S.rateSamples.length > 200) S.rateSamples.shift();
      drawSpark();
    }
    document.title = (S.running ? '⏳ ' + S.lastDone + '/' + S.lastTotal + ' · ' : '') + 'Control X — Dar Like';
  }

  // --------------------------------------------------------------- dispositivos
  function renderDevices() {
    clear(UI.devices);
    S.rows.clear();
    S.rowByNo.clear();
    updateDevCount();

    if (!S.configured.length) {
      UI.devEmpty.hidden = false;
      UI.devEmptyText.textContent = 'No hay dispositivos configurados en devices.json.';
      return;
    }
    UI.devEmpty.hidden = true;

    S.configured.forEach((dev, index) => {
      const refs = buildDeviceCard(dev, index);
      S.rows.set(dev.deviceId, refs);
      S.rowByNo.set(String(dev.no), refs);
      UI.devices.appendChild(refs.el);
    });

    S.configured.forEach(dev => renderAccountLists(dev.no));
    sortDevices();
    applyFilters();
    updateResultsFoot();
  }

  function buildDeviceCard(dev, index) {
    const el = h('div', 'device');
    el.dataset.id = dev.deviceId;
    el.dataset.no = String(dev.no);
    el.dataset.state = '';
    el.setAttribute('role', 'listitem');
    el.setAttribute('aria-label', 'Equipo ' + dev.no);
    el.style.animationDelay = Math.min(index * 18, 260) + 'ms';
    const browsers = browserList(dev.config);

    const top = h('div', 'device-top');
    const check = h('input', 'dev-check');
    check.type = 'checkbox';
    check.checked = S.selected.has(dev.deviceId);
    check.setAttribute('aria-label', 'Seleccionar equipo ' + dev.no);
    check.addEventListener('change', () => {
      if (check.checked) S.selected.add(dev.deviceId);
      else S.selected.delete(dev.deviceId);
      saveSelection();
      updateDevCount();
    });

    const noEl = h('span', 'dev-no', '#' + dev.no);
    const wallTags = h('span', 'wall-tags');
    browsers.forEach(name => wallTags.appendChild(h('span', 'tag ' + name, name === 'brave' ? 'B' : 'F')));
    const badge = h('span', 'dev-badge', 'En espera');
    const more = h('button', 'dev-more', '⋯');
    more.type = 'button';
    more.title = 'Detalle del equipo';
    more.setAttribute('aria-label', 'Detalle del equipo ' + dev.no);
    more.addEventListener('click', ev => { ev.stopPropagation(); openDeviceDetail(dev.deviceId); });
    top.append(check, noEl, wallTags, badge, more);

    const brows = h('div', 'device-browsers');
    const counts = {};
    const progs = {};
    const accEls = {};

    for (const name of browsers) {
      const row = h('div', 'brow');
      const tag = h('span', 'tag ' + name, name === 'brave' ? 'B' : 'F');
      const nameEl = h('span', 'bname', name === 'brave' ? 'Brave' : 'Firefox');
      const val = h('span', 'counts', '—');
      const prog = h('span', 'brow-prog');
      const bar = h('i');
      prog.appendChild(bar);
      row.append(tag, nameEl, val, prog);
      brows.appendChild(row);
      counts[name] = val;
      progs[name] = bar;

      const acc = h('details', 'acc-box');
      const sum = h('summary', null, 'Cuentas');
      const list = h('div', 'acc-rows');
      acc.append(sum, list);
      brows.appendChild(acc);
      accEls[name] = { acc, sum, list };
    }

    const wall = h('div', 'wall-counts');
    const wOk = h('span', 'w-ok', '0 OK');
    const wSkip = h('span', 'w-skip', '0 omit.');
    const wFail = h('span', 'w-fail', '0 fallos');
    wall.append(wOk, wSkip, wFail);

    const status = h('div', 'dev-status');
    status.hidden = true;

    el.append(top, brows, wall, status);
    el.title = browserLabel(dev.config);
    el.addEventListener('click', ev => {
      if (ev.target.closest('.dev-check, .dev-more, .acc-box')) return;
      openDeviceDetail(dev.deviceId);
    });

    return {
      el, badge, counts, progs, accEls, status, wall: { ok: wOk, skip: wSkip, fail: wFail },
      no: String(dev.no), id: dev.deviceId, browsers, dev
    };
  }

  function renderAccountLists(no) {
    const r = S.rowByNo.get(String(no));
    if (!r) return;
    for (const browser of r.browsers) {
      const box = r.accEls[browser];
      if (!box) continue;
      const key = no + '|' + browser + '|';
      const handles = S.accountsByDevice.get(no + '|' + browser) || [];
      const resultHandles = [...S.accountResults.keys()]
        .filter(k => k.startsWith(key))
        .map(k => k.slice(key.length));
      const all = [...new Set([...handles, ...resultHandles])].sort();
      box.acc.hidden = all.length === 0;
      if (!all.length) continue;
      box.sum.textContent = 'Cuentas (' + all.length + ')';
      clear(box.list);
      for (const handle of all) {
        const res = S.accountResults.get(key + handle);
        const row = h('div', 'acc-row ' + (res ? res.status : ''));
        row.append(h('span', 'dot'), h('span', 'ah', '@' + handle),
          h('span', 'ad', res ? res.detail : 'pendiente'));
        box.list.appendChild(row);
      }
    }
  }

  function setDeviceState(deviceId, state, msg) {
    const r = S.rows.get(deviceId);
    if (!r) return;
    const st = state || '';
    const prev = S.deviceState.get(deviceId);
    const prevState = prev ? prev.state : '';
    if (prevState !== st) S.stuckNotified.delete(deviceId);
    S.deviceState.set(deviceId, { state: st, msg: msg || '', since: prevState === st && prev ? prev.since : Date.now() });

    r.el.dataset.state = st;
    r.el.className = 'device' + (st ? ' ' + st : '');
    r.el.style.animationDelay = '';
    r.badge.className = 'dev-badge' + (st ? ' ' + st : '');
    r.badge.textContent = BADGE[st] || 'En espera';

    const parsed = parseSummary(msg);
    let shown = false;
    r.browsers.forEach(name => {
      const c = parsed[name];
      if (c) {
        r.counts[name].innerHTML = countsHtml(c);
        shown = true;
        r.wall.ok.textContent = c.ok + ' OK';
        r.wall.skip.textContent = c.skip + ' omit.';
        r.wall.fail.textContent = c.fail + ' fallos';
        r.progs[name].style.width = '100%';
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
    applyFilters();
    updateResultsFoot();
  }

  function setDeviceProgress(no, i, total, browser) {
    if (S.replaying) return;
    const r = S.rowByNo.get(String(no));
    if (!r) return;
    S.deviceProgress.set(String(no), { i, total, browser });
    const name = browser || r.browsers[0];
    const bar = r.progs[name];
    if (bar) bar.style.width = Math.max(0, Math.min(100, Math.round(i / Math.max(1, total) * 100))) + '%';
    if (r.status) {
      r.status.hidden = false;
      r.status.textContent = 'Cuenta ' + i + '/' + total + (browser ? ' · ' + (browser === 'firefox' ? 'Firefox' : 'Brave') : '');
    }
  }

  function applyFilters() {
    const q = S.filters.q.trim().toLowerCase();
    const status = S.filters.status;
    const browser = S.filters.browser;
    let visible = 0;
    for (const dev of S.configured) {
      const r = S.rows.get(dev.deviceId);
      if (!r) continue;
      const st = (S.deviceState.get(dev.deviceId) || {}).state || '';
      const handleText = r.browsers
        .map(b => (S.accountsByDevice.get(dev.no + '|' + b) || []).join(' '))
        .join(' ').toLowerCase();
      const hay = ('#' + dev.no + ' ' + st + ' ' + (BADGE[st] || '') + ' ' + handleText + ' ' + r.el.title).toLowerCase();
      const okQ = !q || hay.includes(q);
      const okS = status === 'all' || st === status;
      const okB = browser === 'all' || r.browsers.includes(browser);
      const show = okQ && okS && okB;
      r.el.hidden = !show;
      if (show) visible++;
    }
    UI.devEmpty.hidden = visible > 0;
    if (S.configured.length && !visible) {
      UI.devEmptyText.textContent = 'Ningún equipo coincide con los filtros.';
    }
  }

  function sortDevices() {
    const mode = S.filters.sort;
    const devs = [...S.configured];
    if (mode === 'state') {
      devs.sort((a, b) => {
        const sa = (S.deviceState.get(a.deviceId) || {}).state || '';
        const sb = (S.deviceState.get(b.deviceId) || {}).state || '';
        return (STATE_PRIORITY[sa] ?? 9) - (STATE_PRIORITY[sb] ?? 9) || Number(a.no) - Number(b.no);
      });
    } else {
      devs.sort((a, b) => Number(a.no) - Number(b.no));
    }
    devs.forEach(d => {
      const r = S.rows.get(d.deviceId);
      if (r) UI.devices.appendChild(r.el);
    });
  }

  // --------------------------------------------------------------- resumen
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

  // --------------------------------------------------------------- cuentas
  function parseAccountEvent(e) {
    if (!e || !e.msg) return;
    const no = e.no != null ? String(e.no) : '';
    const msg = String(e.msg);

    const nav = msg.match(/navegador (Brave|Firefox)/);
    if (nav && no) { S.browserByNo.set(no, nav[1]); return; }

    const list = msg.match(/^Cuentas en (Brave|Firefox): (.*)$/);
    if (list && no) {
      const browser = list[1].toLowerCase();
      S.browserByNo.set(no, list[1]);
      const handles = list[2].split(',')
        .map(s => s.trim().replace(/^@/, ''))
        .filter(x => /^[A-Za-z0-9_]+$/.test(x));
      S.accountsByDevice.set(no + '|' + browser, handles);
      renderAccountLists(no);
      return;
    }

    const cu = msg.match(/^Cuenta (\d+)\/(\d+) @([A-Za-z0-9_]+): (.*)$/);
    if (cu && no) {
      const browser = (S.browserByNo.get(no) || '').toLowerCase();
      setDeviceProgress(no, Number(cu[1]), Number(cu[2]), browser);
      accountOutcome(no, cu[3], cu[4]);
      return;
    }

    const bare = msg.match(/^@([A-Za-z0-9_]+): (.*)$/);
    if (bare && no) accountOutcome(no, bare[1], bare[2]);
  }

  function accountOutcome(no, handle, text) {
    const browser = (S.browserByNo.get(no) || '').toLowerCase();
    if (!browser) return;
    if (/^cambio verificado/.test(text)) return;
    let status = 'fail';
    if (/^ya tenía Like/.test(text)) status = 'already';
    else if (/^Like OK/.test(text)) status = 'ok';
    else if (/suspendida|sesión caducada|Cloudflare|rate limit|se omite/i.test(text)) status = 'skip';
    S.accountResults.set(no + '|' + browser + '|' + handle, { status, detail: text });
    renderAccountLists(no);
    applyFilters();
  }

  function parseBans(msg) {
    if (!msg) return;
    const nav = msg.match(/^#(\d+) navegador (Brave|Firefox)/);
    if (nav) { S.browserByNo.set(nav[1], nav[2]); return; }

    const det = msg.match(/^#(\d+) .*? - omitidas: (.*?)(?: \| fallos: |$)/);
    if (det) {
      const no = det[1];
      const browser = S.browserByNo.get(no) || '';
      let changed = false;
      for (const part of det[2].split(' | ')) {
        const m = part.trim().match(/^@([A-Za-z0-9_]+): (.*)$/);
        if (!m) continue;
        S.banned.set(no + '|' + browser + '|' + m[1], { no, browser, handle: m[1], reason: m[2] });
        changed = true;
      }
      if (changed) renderBanned();
      return;
    }

    const whole = msg.match(/^#(\d+) \d+ OK, \d+ omitidas, 0 fallos \(([^)]+)\)/);
    if (whole && /sesi[oó]n caducada|cloudflare|verificaci[oó]n/i.test(whole[2])) {
      const no = whole[1];
      const browser = S.browserByNo.get(no) || '';
      S.banned.set(no + '|' + browser + '|__browser__', { no, browser, handle: 'todo el navegador', reason: whole[2] });
      renderBanned();
      return;
    }

    const bskip = msg.match(/^#(\d+) (.+), se omite$/);
    if (bskip) {
      const no = bskip[1];
      const browser = S.browserByNo.get(no) || '';
      S.banned.set(no + '|' + browser + '|__browser__', { no, browser, handle: 'todo el navegador', reason: bskip[2] + ', se omite' });
      renderBanned();
    }
  }

  function renderBanned() {
    const items = [...S.banned.values()].sort((a, b) =>
      Number(a.no) - Number(b.no) ||
      String(a.browser).localeCompare(String(b.browser)) ||
      a.handle.localeCompare(b.handle));
    UI.bannedPanel.hidden = items.length === 0;
    UI.bannedCount.textContent = String(items.length);
    clear(UI.bannedList);
    for (const it of items) {
      const row = h('div', 'banned-row');
      row.append(
        h('span', 'bno', '#' + it.no),
        h('span', 'tag ' + (it.browser === 'Firefox' ? 'firefox' : 'brave'), it.browser === 'Firefox' ? 'F' : 'B'),
        h('span', 'bh', it.handle),
        h('span', 'br', it.reason)
      );
      UI.bannedList.appendChild(row);
    }
  }

  // --------------------------------------------------------------- detalle
  function accountListFor(no, browser) {
    const key = no + '|' + browser + '|';
    const handles = S.accountsByDevice.get(no + '|' + browser) || [];
    const resultHandles = [...S.accountResults.keys()]
      .filter(k => k.startsWith(key))
      .map(k => k.slice(key.length));
    return [...new Set([...handles, ...resultHandles])].sort();
  }

  function openDeviceDetail(deviceId) {
    const dev = deviceById(deviceId);
    if (!dev) return;
    const no = String(dev.no);
    const st = S.deviceState.get(deviceId) || {};
    const browsers = browserList(dev.config);

    const body = h('div');
    const summary = h('div', 'report-grid');
    const boxState = h('div', 'report-box');
    boxState.append(h('span', null, 'Estado'), h('b', null, BADGE[st.state] || 'En espera'));
    const boxBrowsers = h('div', 'report-box');
    boxBrowsers.append(h('span', null, 'Navegadores'), h('b', null, browserLabel(dev.config)));
    const boxCounts = h('div', 'report-box');
    const done = S.deviceProgress.get(no);
    boxCounts.append(h('span', null, 'Progreso'), h('b', null, done ? done.i + '/' + done.total : '—'));
    summary.append(boxState, boxBrowsers, boxCounts);

    const actions = h('div', 'dev-tools');
    const btnShot = h('button', 'mini', 'Ver pantalla');
    btnShot.type = 'button';
    btnShot.addEventListener('click', () => openShot(dev));
    const btnDiag = h('button', 'mini', 'Diagnóstico');
    btnDiag.type = 'button';
    btnDiag.addEventListener('click', () => openDiag(dev));
    const btnRetryDev = h('button', 'mini retry', 'Reintentar fallos');
    btnRetryDev.type = 'button';
    btnRetryDev.addEventListener('click', () => retryDeviceFailures(dev));
    actions.append(btnShot, btnDiag, btnRetryDev);

    const sections = h('div');
    for (const browser of browsers) {
      const block = h('div');
      block.style.marginTop = '14px';
      const head = h('div', 'section-head');
      head.append(
        h('span', 'tag ' + browser, browser === 'brave' ? 'B' : 'F'),
        h('h2', null, browser === 'brave' ? 'Brave' : 'Firefox')
      );
      block.appendChild(head);
      const list = h('div', 'acc-rows');
      const handles = accountListFor(no, browser);
      if (!handles.length) {
        list.appendChild(h('div', 'hist-empty', 'Sin cuentas registradas todavía.'));
      }
      for (const handle of handles) {
        const res = S.accountResults.get(no + '|' + browser + '|' + handle);
        const row = h('div', 'acc-row ' + (res ? res.status : ''));
        row.style.padding = '4px 0';
        row.append(h('span', 'dot'), h('span', 'ah', '@' + handle),
          h('span', 'ad', res ? res.detail : 'pendiente'));
        if (res && (res.status === 'fail' || res.status === 'skip')) {
          const rb = h('button', 'mini', 'Reintentar');
          rb.type = 'button';
          rb.style.marginLeft = 'auto';
          rb.addEventListener('click', () => retryAccounts(dev, browser, [handle]));
          row.appendChild(rb);
        }
        list.appendChild(row);
      }
      block.appendChild(list);
      sections.appendChild(block);
    }

    body.append(summary, actions, sections);
    openModal('Equipo #' + dev.no + ' · ' + browserLabel(dev.config), body);
  }

  function openShot(dev) {
    const body = h('div', 'shot-wrap');
    const img = h('img');
    img.alt = 'Pantalla del equipo #' + dev.no;
    const bar = h('div', 'shot-bar');
    const btnRefresh = h('button', 'mini', 'Actualizar');
    btnRefresh.type = 'button';
    const autoLabel = h('label', 'check');
    const auto = h('input');
    auto.type = 'checkbox';
    autoLabel.append(auto, document.createTextNode(' Auto (2 s)'));
    const openLink = h('a', 'mini', 'Abrir en pestaña');
    openLink.href = '/api/shot?deviceId=' + encodeURIComponent(dev.deviceId);
    openLink.target = '_blank';
    openLink.rel = 'noopener';

    function refresh() {
      img.src = '/api/shot?deviceId=' + encodeURIComponent(dev.deviceId) + '&t=' + Date.now();
    }
    btnRefresh.addEventListener('click', refresh);
    auto.addEventListener('change', () => {
      if (S.shotTimer) { clearInterval(S.shotTimer); S.shotTimer = null; }
      if (auto.checked) S.shotTimer = setInterval(refresh, 2000);
    });
    bar.append(btnRefresh, autoLabel, openLink);
    body.append(img, bar);
    refresh();
    openModal('Pantalla · Equipo #' + dev.no, body);
  }

  function openDiag(dev) {
    const body = h('div');
    body.appendChild(h('div', 'hist-empty', 'Consultando el móvil…'));
    openModal('Diagnóstico · Equipo #' + dev.no, body);
    fetch('/api/device/' + encodeURIComponent(dev.deviceId) + '/diag')
      .then(r => r.json())
      .then(d => {
        clear(body);
        if (!d.ok) { body.appendChild(h('div', 'hint err', d.error || 'No se pudo consultar')); return; }
        const grid = h('div', 'diag-grid');
        const item = (label, value, cls) => {
          const box = h('div', 'diag-item');
          box.append(h('span', null, label), h('b', cls || null, value == null || value === '' ? 'NO CONFIRMADO' : String(value)));
          return box;
        };
        grid.append(
          item('Conexión', d.adb, d.adb === 'device' ? 'diag-ok' : 'diag-bad'),
          item('Modelo', d.model),
          item('Android', d.android),
          item('Batería', d.battery && d.battery.level != null ? d.battery.level + '%' + (d.battery.charging ? ' · cargando' : '') : null),
          item('Temperatura', d.battery && d.battery.temperature != null ? d.battery.temperature + ' °C' : null),
          item('Pantalla', d.screen, d.screen === 'encendida' ? 'diag-ok' : 'diag-warn'),
          item('Brave', d.brave ? 'instalado' : 'no encontrado', d.brave ? 'diag-ok' : 'diag-bad'),
          item('Firefox', d.firefox ? 'instalado' : 'no encontrado', d.firefox ? 'diag-ok' : 'diag-bad')
        );
        body.appendChild(grid);
        body.appendChild(h('div', 'hist-empty', 'Sesión de X y Cloudflare no se pueden verificar sin abrir el navegador: NO CONFIRMADO.'));
      })
      .catch(e => {
        clear(body);
        body.appendChild(h('div', 'hint err', 'Error: ' + e.message));
      });
  }

  // --------------------------------------------------------------- lote
  function collectQueueUrls() {
    const raw = [UI.postUrl.value, ...String(UI.queueText.value || '').split(/\r?\n/)];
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

  function renderQueueChips() {
    clear(UI.queueChips);
    const raw = String(UI.queueText.value || '').split(/\r?\n/);
    const entries = raw
      .map((line, idx) => ({ line: line.trim(), idx }))
      .filter(e => e.line);
    entries.forEach(entry => {
      const n = normalizeUrl(entry.line);
      const chip = h('span', 'qchip');
      chip.append(h('span', null, n.ok ? '@' + n.handle : entry.line));
      const x = h('button', null, '×');
      x.type = 'button';
      x.title = 'Quitar';
      x.addEventListener('click', () => {
        const current = String(UI.queueText.value || '').split(/\r?\n/);
        current.splice(entry.idx, 1);
        UI.queueText.value = current.join('\n');
        updateQueueCount();
        renderQueueChips();
      });
      chip.appendChild(x);
      UI.queueChips.appendChild(chip);
    });
  }

  function updateQueueCount() {
    const n = String(UI.queueText.value || '').split(/\r?\n/).filter(s => s.trim()).length;
    UI.queueCount.textContent = String(n);
    store.set('queueText', UI.queueText.value);
  }

  function buildDeviceConfigs(devs, browsers) {
    const cfg = {};
    for (const d of devs) cfg[d.deviceId] = { browsers: [...browsers] };
    return cfg;
  }

  function beginJobs(jobs) {
    if (!jobs.length) return;
    clear(UI.log);
    UI.logCount.textContent = '0';
    S.logLines = [];
    S.banned.clear();
    S.browserByNo.clear();
    S.accountsByDevice.clear();
    S.accountResults.clear();
    S.deviceProgress.clear();
    S.deviceState.clear();
    S.stuckNotified.clear();
    renderBanned();
    renderDevices();
    setCounters(0, 0, 0);
    drawSpark();

    S.queueJobs = jobs;
    S.queueIndex = 0;
    S.queueStopped = false;
    S.queueTotals = { ok: 0, skip: 0, fail: 0 };
    S.activeJob = null;
    saveQueueState();
    S.lastErrorDevices = [];
    S.lastRun = null;
    S.rateSamples = [];
    S.lastCounts = { ok: 0, skip: 0, fail: 0 };
    UI.retryBtn.hidden = true;
    UI.reportBtn.hidden = true;
    UI.selLastFail.hidden = true;
    showRunbar();
    UI.runbar.classList.remove('done');
    setBusy(true);
    updatePauseUI();
    startTimer();
    requestNotify();
    runNextJob();
  }

  async function start() {
    const q = collectQueueUrls();
    if (!q.ok) {
      UI.postUrl.classList.add('invalid');
      setHint('Link no válido en la cola: ' + q.bad, 'err');
      return;
    }
    if (!q.jobs.length) {
      UI.postUrl.classList.add('invalid');
      setHint('Pega un link válido de X, por ejemplo https://x.com/usuario/status/123', 'err');
      UI.postUrl.focus();
      return;
    }
    if (!S.configured.length) {
      setHint('No hay dispositivos configurados en devices.json.', 'err');
      return;
    }
    const devs = S.configured.filter(d => S.selected.has(d.deviceId));
    if (!devs.length) {
      setHint('Selecciona al menos un equipo.', 'err');
      return;
    }
    const browsers = [...S.browsersSel];
    if (!browsers.length) {
      setHint('Selecciona Brave, Firefox o ambos.', 'err');
      return;
    }

    UI.postUrl.value = q.jobs[0].url;
    UI.postUrl.classList.remove('invalid');
    store.set('lastUrl', UI.postUrl.value);

    const deviceConfigs = buildDeviceConfigs(devs, browsers);
    const urls = q.jobs.map(j => j.url);
    // Brave verifica por DOM y permite varias publicaciones en la misma
    // sesión de cuenta: se dan todas seguidas y avanzan a la vez.
    const simultaneous = urls.length > 1;
    const jobs = simultaneous
      ? [{
          url: urls[0],
          profile: q.jobs[0].handle,
          posts: urls,
          deviceIds: devs.map(d => d.deviceId),
          deviceConfigs,
          browsers: [...browsers]
        }]
      : q.jobs.map(j => ({
          url: j.url,
          profile: j.handle,
          deviceIds: devs.map(d => d.deviceId),
          deviceConfigs,
          browsers: [...browsers]
        }));
    beginJobs(jobs);
  }

  // ------------------------------------------------------- estado de la cola
  function saveQueueState() {
    if (!S.queueJobs.length) return;
    store.set('queueState', {
      at: Date.now(),
      index: S.queueIndex,
      totals: { ...S.queueTotals },
      jobs: S.queueJobs.map(j => ({ url: j.url, profile: j.profile }))
    });
  }

  function clearQueueState() {
    try { localStorage.removeItem(STORE + 'queueState'); } catch (e) { /* sin almacenamiento */ }
  }

  // Si se recarga el panel a mitad de la cola, devuelve las publicaciones
  // pendientes al cuadro de la cola para poder continuar sin volver a pegar.
  function restoreQueue() {
    if (S.restoredQueue) return;
    S.restoredQueue = true;
    const st = store.get('queueState', null);
    if (!st || !Array.isArray(st.jobs) || !st.jobs.length) return;
    if (Date.now() - Number(st.at || 0) > 12 * 3600 * 1000) { clearQueueState(); return; }
    const pending = st.jobs.slice(Number(st.index || 0))
      .map(j => j.url).filter(Boolean);
    if (!pending.length) { clearQueueState(); return; }
    const main = normalizeUrl(UI.postUrl.value);
    const mainUrl = main.ok ? main.url : UI.postUrl.value.trim();
    const current = String(UI.queueText.value || '').split(/\r?\n/).map(s => s.trim()).filter(Boolean);
    const missing = pending.filter(u => !current.includes(u) && u !== mainUrl);
    if (!missing.length) return;
    UI.queueText.value = [...current, ...missing].join('\n');
    updateQueueCount();
    renderQueueChips();
    toast('Se restauraron ' + missing.length + ' publicación(es) pendiente(s) de la cola anterior', 'info', 7000);
    log('Cola restaurada: ' + missing.length + ' publicación(es) pendiente(s). Pulsa Dar Like para continuar.', 'warn');
    clearQueueState();
  }

  // Un solo punto de cierre por publicación: lo usan el evento "done" y el
  // vigilante, y solo el primero que llegue avanza la cola.
  function settleJob(counts, stopped) {
    const active = S.activeJob;
    if (active && active.settled) return;
    if (active) active.settled = true;

    const ok = Number(counts && counts.ok) || 0;
    const skip = Number(counts && counts.skip) || 0;
    const fail = Number(counts && counts.fail) || 0;
    S.queueTotals.ok += ok;
    S.queueTotals.skip += skip;
    S.queueTotals.fail += fail;
    S.queueTotals.lastOk = ok;
    setCounters(ok, skip, fail);

    const total = S.queueJobs.length;
    if (stopped) {
      S.queueStopped = true;
      setRunLabel('Detenido');
      finalizeQueue();
      return;
    }

    S.queueIndex = (active ? active.index : S.queueIndex) + 1;
    log('Publicación ' + S.queueIndex + '/' + total + ': ' + ok + ' OK, ' +
      skip + ' omitidas, ' + fail + ' fallos', fail ? 'warn' : 'ok');
    saveQueueState();

    if (S.queueIndex < total) {
      const next = S.queueJobs[S.queueIndex];
      setHint('Publicación ' + S.queueIndex + '/' + total + ' terminada. Siguiente: ' +
        (next.profile ? '@' + next.profile : 'link'));
      setTimeout(runNextJob, 1200);
    } else {
      setProgress(S.lastTotal || 0, S.lastTotal || 0);
      finalizeQueue();
    }
  }

  // El puente cierra el lote anterior unos milisegundos después de avisar;
  // si llega un 409 se espera y se reintenta en vez de tumbar toda la cola.
  async function sendRun(payload, tries) {
    const max = Math.max(1, tries || 10);
    let lastMsg = 'No se pudo iniciar';
    for (let i = 0; i < max; i++) {
      let body = null;
      let status = 0;
      try {
        const r = await fetch('/api/run', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload)
        });
        status = r.status;
        body = await r.json().catch(() => null);
      } catch (e) {
        lastMsg = e.message;
      }
      if (body && body.ok) return body;
      if (body && body.error) lastMsg = body.error;
      // Cualquier rechazo que no sea "ocupado" es definitivo.
      if (status && status !== 409) throw new Error(lastMsg);
      if (i < max - 1) {
        setHint('Esperando al lote anterior para iniciar la siguiente publicación…', 'warn');
        await new Promise(res => setTimeout(res, 2000));
      }
    }
    throw new Error(lastMsg);
  }

  async function runNextJob() {
    if (S.queueStopped || S.queueIndex >= S.queueJobs.length) { finalizeQueue(); return; }
    const job = S.queueJobs[S.queueIndex];
    S.activeJob = { index: S.queueIndex, at: Date.now(), settled: false, url: job.url };
    S.currentJobLabel = job.posts && job.posts.length > 1
      ? job.posts.length + ' publicaciones a la vez'
      : (S.queueJobs.length > 1
        ? 'Publicación ' + (S.queueIndex + 1) + '/' + S.queueJobs.length + ' @' + job.profile
        : '@' + job.profile);
    S.lastPostUrl = job.url;
    setRunLabel((S.paused ? 'Pausado' : 'Dando Like') + ' · ' + S.currentJobLabel);
    setHint(S.currentJobLabel + ' · Dando Like…');
    setProgress(0, job.deviceIds.length);
    S.lastDone = 0;
    S.lastTotal = job.deviceIds.length;

    const payload = {
      action: 'profileloop',
      deviceIds: job.deviceIds,
      concurrency: Math.min(job.deviceIds.length, SPEEDS[S.speed].conc),
      pace: SPEEDS[S.speed].pace,
      speedName: S.speed,
      browsers: job.browsers,
      postUrl: job.url,
      profile: job.profile,
      returnToStart: true,
      deviceConfigs: job.deviceConfigs
    };
    if (job.onlyByDevice) payload.onlyAccountsByDevice = job.onlyByDevice;
    if (job.posts && job.posts.length > 1) payload.posts = job.posts;

    try {
      await sendRun(payload, 10);
    } catch (e) {
      S.queueStopped = true;
      log('No se pudo iniciar: ' + e.message, 'err');
      setHint('No se pudo iniciar: ' + e.message, 'err');
      UI.logBox.open = true;
      finalizeQueue();
    }
  }

  async function finalizeQueue() {
    stopTimer();
    setBusy(false);
    updatePauseUI();
    S.activeJob = null;
    clearQueueState();
    const t = S.queueTotals;
    S.lastRun = {
      at: new Date().toISOString(),
      durationMs: S.runStartedAt ? Date.now() - S.runStartedAt : 0,
      totals: { ...t },
      stopped: S.queueStopped
    };
    UI.runbar.classList.add('done');
    setRunLabel(S.queueStopped ? 'Detenido' : 'Terminado');
    if (S.queueStopped) {
      setHint('Detenido.');
    } else {
      const msg = 'Cola terminada: ' + t.ok + ' OK, ' + t.skip + ' omitidas, ' + t.fail + ' fallos';
      setHint(msg, t.fail > 0 ? 'err' : 'ok');
      log(msg, t.fail > 0 ? 'err' : 'ok');
    }
    S.currentJobLabel = '';
    try {
      const s = await (await fetch('/api/status')).json();
      S.lastStatus = s;
      S.lastErrorDevices = (s.current || []).filter(d => d.state === 'err').map(d => d.deviceId);
      UI.retryBtn.hidden = !S.lastErrorDevices.length || !S.lastPostUrl;
      UI.selLastFail.hidden = !S.lastErrorDevices.length;
      UI.reportBtn.hidden = false;
      if (S.lastErrorDevices.length) {
        setHint(UI.hint.textContent + ' · ' + S.lastErrorDevices.length + ' equipo(s) para reintentar', 'err');
      }
    } catch (e) { /* sin estado */ }
    loadHistory();
    notifyDone();
    if (!S.queueStopped) {
      setTimeout(() => openReport(), 700);
    }
  }

  async function stop() {
    S.queueStopped = true;
    S.queueJobs = [];
    try {
      await fetch('/api/stop', { method: 'POST' });
      setHint('Deteniendo…', 'warn');
      toast('Detención solicitada', 'warn');
    } catch (e) {
      setHint('No se pudo detener: ' + e.message, 'err');
    }
  }

  async function togglePause() {
    if (!S.running) return;
    const action = S.paused ? 'resume' : 'pause';
    try {
      const r = await fetch('/api/' + action, { method: 'POST' });
      const j = await r.json();
      if (!j.ok) throw new Error(j.error || 'No se pudo');
      S.paused = !!j.paused;
      updatePauseUI();
      toast(S.paused ? 'Pausado: terminará el equipo actual' : 'Reanudado', S.paused ? 'warn' : 'ok');
    } catch (e) {
      toast(e.message, 'err');
    }
  }

  // --------------------------------------------------------------- reintentos
  function retryAccounts(dev, browser, handles) {
    const n = normalizeUrl(S.lastPostUrl || UI.postUrl.value);
    if (!n.ok) { toast('No hay una publicación válida para reintentar', 'warn'); return; }
    if (S.running) { toast('Hay un lote en curso', 'warn'); return; }
    const list = (handles || []).filter(Boolean);
    if (!list.length) { toast('No hay cuentas para reintentar', 'warn'); return; }
    closeModal();
    beginJobs([{
      url: n.url,
      profile: n.handle,
      deviceIds: [dev.deviceId],
      deviceConfigs: { [dev.deviceId]: { browsers: [browser] } },
      browsers: [browser],
      onlyByDevice: { [dev.deviceId]: list }
    }]);
    toast('Reintentando ' + list.length + ' cuenta(s) en #' + dev.no + ' · ' + (browser === 'brave' ? 'Brave' : 'Firefox'), 'info');
  }

  function retryDeviceFailures(dev) {
    const no = String(dev.no);
    const browsers = browserList(dev.config);
    let total = 0;
    const jobs = [];
    for (const browser of browsers) {
      const key = no + '|' + browser + '|';
      const handles = [...S.accountResults.entries()]
        .filter(([k, v]) => k.startsWith(key) && v.status === 'fail')
        .map(([k]) => k.slice(key.length));
      if (!handles.length) continue;
      total += handles.length;
      const n = normalizeUrl(S.lastPostUrl || UI.postUrl.value);
      if (!n.ok) { toast('No hay una publicación válida', 'warn'); return; }
      jobs.push({
        url: n.url,
        profile: n.handle,
        deviceIds: [dev.deviceId],
        deviceConfigs: { [dev.deviceId]: { browsers: [browser] } },
        browsers: [browser],
        onlyByDevice: { [dev.deviceId]: handles }
      });
    }
    if (!jobs.length) { toast('Ese equipo no tiene fallos que reintentar', 'info'); return; }
    if (S.running) { toast('Hay un lote en curso', 'warn'); return; }
    closeModal();
    beginJobs(jobs);
    toast('Reintentando ' + total + ' cuenta(s) de #' + dev.no, 'info');
  }

  function retryFailures() {
    if (S.running || !S.lastErrorDevices.length) return;
    const n = normalizeUrl(S.lastPostUrl || UI.postUrl.value);
    if (!n.ok) return;
    const devs = S.configured.filter(d => S.lastErrorDevices.includes(d.deviceId));
    if (!devs.length) return;
    const browsers = [...S.browsersSel];
    if (!browsers.length) return;
    beginJobs([{
      url: n.url,
      profile: n.handle,
      deviceIds: devs.map(d => d.deviceId),
      deviceConfigs: buildDeviceConfigs(devs, browsers),
      browsers: [...browsers]
    }]);
  }

  function retryLastFailed() {
    if (!S.lastErrorDevices.length) { toast('No hay fallos del último lote', 'info'); return; }
    S.selected.clear();
    S.lastErrorDevices.forEach(id => S.selected.add(id));
    saveSelection();
    renderDevices();
    toast(S.selected.size + ' equipo(s) seleccionados', 'info');
  }

  // --------------------------------------------------------------- historial
  async function loadHistory() {
    try {
      const r = await fetch('/api/history', { cache: 'no-store' });
      const j = await r.json();
      S.history = Array.isArray(j.entries) ? j.entries : [];
      renderHistory();
    } catch (e) {
      S.history = [];
      renderHistory();
    }
  }

  function renderHistory() {
    UI.historyCount.textContent = String(S.history.length);
    clear(UI.historyList);
    if (!S.history.length) {
      UI.historyList.appendChild(h('div', 'hist-empty', 'Sin lotes todavía.'));
      return;
    }
    for (const entry of S.history.slice(0, 20)) {
      const item = h('div', 'hist-item');
      const top = h('div', 'hist-top');
      const accountCount = Array.isArray(entry.accounts) ? entry.accounts.length : 0;
      const title = accountCount ? 'Lote: ' + accountCount + ' cuentas' : 'Publicación';
      top.append(h('b', null, title), h('time', null, fmtDate(entry.at)));
      const counts = h('div', 'hist-counts');
      counts.append(
        h('span', 'h-ok', (entry.accountsOk != null ? entry.accountsOk : entry.ok || 0) + ' OK'),
        h('span', 'h-skip', (entry.skipped || 0) + ' omit.'),
        h('span', 'h-fail', (entry.accountsFail != null ? entry.accountsFail : entry.fail || 0) + ' fallos')
      );
      if (entry.durationMs) counts.appendChild(h('span', null, fmtTime(Math.round(entry.durationMs / 1000))));
      const actions = h('div', 'hist-actions');
      if (entry.postUrl) {
        const btn = h('button', 'mini', 'Repetir');
        btn.type = 'button';
        btn.addEventListener('click', () => repeatHistory(entry));
        actions.appendChild(btn);
      }
      const info = h('button', 'mini', 'Ver');
      info.type = 'button';
      info.addEventListener('click', () => openReport(entry));
      actions.appendChild(info);
      item.append(top, counts, actions);
      UI.historyList.appendChild(item);
    }
  }

  function repeatHistory(entry) {
    if (S.running) { toast('Hay un lote en curso', 'warn'); return; }
    const n = normalizeUrl(entry.postUrl);
    if (!n.ok) { toast('Ese lote no tiene una URL válida', 'err'); return; }
    const ids = new Set((entry.devices || []).map(d => d.id));
    const devs = S.configured.filter(d => ids.has(d.deviceId));
    if (!devs.length) { toast('Los equipos de ese lote ya no están configurados', 'warn'); return; }
    if (entry.speed && SPEEDS[entry.speed]) setSpeed(entry.speed);
    if (Array.isArray(entry.browsers) && entry.browsers.length) setBrowsers(entry.browsers);
    S.selected.clear();
    devs.forEach(d => S.selected.add(d.deviceId));
    saveSelection();
    UI.postUrl.value = n.url;
    UI.queueText.value = '';
    updateQueueCount();
    renderQueueChips();
    renderDevices();
    closeModal();
    start();
  }

  // --------------------------------------------------------------- informe
  function collectReasons() {
    const map = new Map();
    for (const it of S.banned.values()) {
      const key = it.reason;
      map.set(key, (map.get(key) || 0) + 1);
    }
    for (const v of S.accountResults.values()) {
      if (v.status === 'fail' || v.status === 'skip') {
        const key = v.detail;
        map.set(key, (map.get(key) || 0) + 1);
      }
    }
    return [...map.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10);
  }

  function openReport(entry) {
    const isHistory = !!entry;
    const totals = isHistory
      ? { ok: entry.accountsOk != null ? entry.accountsOk : entry.ok || 0, skip: entry.skipped || 0, fail: entry.accountsFail != null ? entry.accountsFail : entry.fail || 0 }
      : (S.lastRun ? S.lastRun.totals : S.queueTotals);
    const duration = isHistory
      ? (entry.durationMs || 0)
      : (S.lastRun ? S.lastRun.durationMs : (S.runStartedAt ? Date.now() - S.runStartedAt : 0));
    const devicesOk = isHistory ? (entry.ok || 0) : (S.lastStatus ? S.lastStatus.ok : 0);
    const devicesFail = isHistory ? (entry.fail || 0) : (S.lastStatus ? S.lastStatus.fail : 0);
    const totalAccounts = totals.ok + totals.skip + totals.fail;
    const at = isHistory ? entry.at : (S.lastRun ? S.lastRun.at : new Date().toISOString());

    const body = h('div');
    const hero = h('div', 'report-hero');
    const big = h('div', 'report-big', String(totalAccounts));
    const heroText = h('div');
    heroText.append(
      h('div', null, 'cuentas procesadas'),
      h('div', 'muted', fmtDate(at) + (duration ? ' · ' + fmtTime(Math.round(duration / 1000)) : ''))
    );
    hero.append(big, heroText);

    const grid = h('div', 'report-grid');
    const box = (label, value, cls) => {
      const b = h('div', 'report-box');
      b.append(h('span', null, label), h('b', cls || null, String(value)));
      return b;
    };
    grid.append(
      box('Cuentas OK', totals.ok, 'diag-ok'),
      box('Omitidas', totals.skip, 'diag-warn'),
      box('Fallos', totals.fail, totals.fail ? 'diag-bad' : ''),
      box('Equipos OK', devicesOk, 'diag-ok'),
      box('Equipos con fallo', devicesFail, devicesFail ? 'diag-bad' : '')
    );

    body.append(hero, grid);

    if (!isHistory) {
      const reasons = collectReasons();
      if (reasons.length) {
        body.appendChild(h('div', 'field-head spaced')).appendChild(h('label', null, 'Motivos más frecuentes'));
        const list = h('div', 'report-list');
        for (const [reason, count] of reasons) {
          const row = h('div', 'rr');
          row.append(h('b', null, count + '×'), h('span', null, reason));
          list.appendChild(row);
        }
        body.appendChild(list);
      }
    }

    // Desglose por navegador (solo lote actual).
    if (!isHistory) {
      const per = { brave: { ok: 0, skip: 0, fail: 0 }, firefox: { ok: 0, skip: 0, fail: 0 } };
      for (const [key, v] of S.accountResults.entries()) {
        const parts = key.split('|');
        const b = parts[1];
        if (!per[b]) continue;
        if (v.status === 'ok' || v.status === 'already') per[b].ok++;
        else if (v.status === 'skip') per[b].skip++;
        else per[b].fail++;
      }
      const list = h('div', 'report-list');
      for (const b of ['brave', 'firefox']) {
        const row = h('div', 'rr');
        row.append(h('b', null, b === 'brave' ? 'Brave' : 'Firefox'),
          h('span', null, per[b].ok + ' OK · ' + per[b].skip + ' omitidas · ' + per[b].fail + ' fallos'));
        list.appendChild(row);
      }
      body.appendChild(h('div', 'field-head spaced')).appendChild(h('label', null, 'Por navegador'));
      body.appendChild(list);
    }

    // Cuentas reales del lote guardado. Se leen del navegador en cada
    // corrida: si banean una cuenta y entra otra, aqui sale la nueva.
    if (isHistory && Array.isArray(entry.accounts) && entry.accounts.length) {
      const list = h('div', 'report-list');
      for (const a of entry.accounts.slice(0, 500)) {
        const row = h('div', 'rr');
        const label = '#' + a.no + ' ' + (a.browser ? a.browser + ' ' : '') + '@' + a.handle;
        const st = a.status === 'fail' ? 'fallo' : (a.status === 'skip' ? 'omitida' : 'OK');
        row.append(h('b', null, st), h('span', null, label));
        list.appendChild(row);
      }
      body.appendChild(h('div', 'field-head spaced'))
        .appendChild(h('label', null, 'Cuentas usadas (' + entry.accounts.length + ')'));
      body.appendChild(list);
    }

    const text = [
      'Control X — Informe',
      'Fecha: ' + fmtDate(at),
      'Duración: ' + (duration ? fmtTime(Math.round(duration / 1000)) : 'NO CONFIRMADO'),
      'Cuentas: ' + totals.ok + ' OK, ' + totals.skip + ' omitidas, ' + totals.fail + ' fallos',
      'Equipos: ' + devicesOk + ' OK, ' + devicesFail + ' con fallo'
    ].join('\r\n');

    const foot = [];
    const btnCopy = h('button', 'mini', 'Copiar');
    btnCopy.type = 'button';
    btnCopy.addEventListener('click', () => copyText(text).then(() => toast('Informe copiado', 'ok')));
    const btnDown = h('button', 'mini', 'Descargar');
    btnDown.type = 'button';
    btnDown.addEventListener('click', () => downloadText('control-x-informe.txt', text));
    const btnClose = h('button', 'mini', 'Cerrar');
    btnClose.type = 'button';
    btnClose.addEventListener('click', closeModal);
    foot.push(btnCopy, btnDown, btnClose);

    openModal(isHistory ? 'Informe del lote' : 'Informe final', body, { foot });
  }

  function downloadText(name, text) {
    const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
    const a = h('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  // --------------------------------------------------------------- CSV
  function exportCsv() {
    const out = [['dispositivo', 'navegador', 'cuenta', 'estado', 'detalle']];
    for (const d of S.configured) {
      for (const b of browserList(d.config)) {
        for (const handle of accountListFor(d.no, b)) {
          const r = S.accountResults.get(d.no + '|' + b + '|' + handle);
          out.push([d.no, b, '@' + handle, r ? r.status : 'pendiente', r ? r.detail : '']);
        }
      }
    }
    const csv = out.map(r => r.map(v => '"' + String(v).replace(/"/g, '""') + '"').join(',')).join('\r\n');
    const blob = new Blob(['\ufeff' + csv], { type: 'text/csv;charset=utf-8' });
    const a = h('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'control-x-cuentas.csv';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  // --------------------------------------------------------------- notificaciones
  async function requestNotify() {
    try {
      if ('Notification' in window && Notification.permission === 'default') {
        await Notification.requestPermission();
      }
    } catch (e) { /* sin permiso */ }
  }

  function notifyDone() {
    const t = S.queueTotals;
    try {
      if ('Notification' in window && Notification.permission === 'granted') {
        new Notification('Control X', {
          body: 'Lote terminado: ' + t.ok + ' OK, ' + t.skip + ' omitidas, ' + t.fail + ' fallos'
        });
      }
    } catch (e) { /* sin notificación */ }
    document.title = 'Control X — Dar Like';
  }

  // --------------------------------------------------------------- selección
  function saveSelection() {
    store.set('selected', [...S.selected]);
    store.set('browsers', [...S.browsersSel]);
  }

  function setBrowsers(list, save) {
    const valid = (Array.isArray(list) ? list : [])
      .map(b => String(b).toLowerCase())
      .filter(b => b === 'brave' || b === 'firefox');
    S.browsersSel = new Set(valid.length ? valid : ['brave', 'firefox']);
    document.querySelectorAll('.btoggle').forEach(b =>
      b.classList.toggle('active', S.browsersSel.has(b.dataset.browser)));
    if (save !== false) saveSelection();
  }

  // --------------------------------------------------------------- paleta/ayuda
  function paletteActions() {
    const acts = [
      { label: S.running ? 'Detener lote' : 'Dar Like', hint: S.running ? 'Esc' : 'Enter', run: () => S.running ? stop() : start() },
      { label: S.paused ? 'Reanudar' : 'Pausar', hint: 'Ctrl+P', run: () => togglePause() },
      { label: 'Seleccionar todos los equipos', run: selectAll },
      { label: 'Quitar selección', run: selectNone },
      { label: 'Seleccionar equipos con fallos', run: selectFailures },
      { label: 'Seleccionar equipos con omitidas', run: selectSkipped },
      { label: 'Ver muro de equipos', run: () => setView('wall') },
      { label: 'Ver lista de equipos', run: () => setView('list') },
      { label: 'Cambiar tema', run: cycleTheme },
      { label: 'Cambiar densidad', run: cycleDensity },
      { label: 'Ver informe final', run: () => openReport() },
      { label: 'Exportar CSV', run: exportCsv },
      { label: 'Ver atajos de teclado', run: openHelp }
    ];
    S.configured.forEach(d => acts.push({
      label: 'Detalle del equipo #' + d.no,
      hint: browserLabel(d.config),
      run: () => openDeviceDetail(d.deviceId)
    }));
    return acts;
  }

  function openPalette() {
    const body = h('div');
    const inp = h('input', 'palette-input');
    inp.placeholder = 'Escribe una acción o un equipo…';
    const list = h('div', 'palette-list');
    body.append(inp, list);
    let filtered = [];
    let sel = 0;

    function draw() {
      clear(list);
      const q = inp.value.trim().toLowerCase();
      filtered = paletteActions().filter(a => !q || a.label.toLowerCase().includes(q));
      sel = Math.min(sel, Math.max(0, filtered.length - 1));
      if (!filtered.length) {
        list.appendChild(h('div', 'palette-empty', 'Sin resultados'));
        return;
      }
      filtered.forEach((a, i) => {
        const btn = h('button', 'palette-item' + (i === sel ? ' sel' : ''));
        btn.type = 'button';
        btn.append(h('span', null, a.label));
        if (a.hint) btn.appendChild(h('kbd', null, a.hint));
        btn.addEventListener('click', () => { closeModal(); a.run(); });
        list.appendChild(btn);
      });
    }

    inp.addEventListener('input', () => { sel = 0; draw(); });
    inp.addEventListener('keydown', e => {
      if (e.key === 'ArrowDown') { e.preventDefault(); sel = Math.min(sel + 1, filtered.length - 1); draw(); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); sel = Math.max(sel - 1, 0); draw(); }
      else if (e.key === 'Enter') {
        e.preventDefault();
        const a = filtered[sel];
        if (a) { closeModal(); a.run(); }
      }
    });

    draw();
    openModal('Acciones rápidas', body);
  }

  function openHelp() {
    const body = h('div', 'shortcuts');
    const rows = [
      ['Enter', 'Iniciar el lote (con el cursor en el link)'],
      ['Esc', 'Cerrar ventana o detener el lote'],
      ['Ctrl+K', 'Abrir acciones rápidas'],
      ['Ctrl+P', 'Pausar o reanudar'],
      ['/', 'Buscar equipo'],
      ['1 / 2 / 3', 'Velocidad rápida, normal o prudente'],
      ['?', 'Esta ayuda']
    ];
    for (const [key, text] of rows) {
      const row = h('div', 'shortcut');
      row.append(h('kbd', null, key), h('span', null, text));
      body.appendChild(row);
    }
    openModal('Atajos de teclado', body);
  }

  // --------------------------------------------------------------- selección helpers
  function selectAll() {
    S.configured.forEach(d => S.selected.add(d.deviceId));
    saveSelection();
    renderDevices();
    toast(S.selected.size + ' equipos seleccionados', 'info', 1600);
  }

  function selectNone() {
    S.selected.clear();
    saveSelection();
    renderDevices();
  }

  function selectFailures() {
    S.selected.clear();
    S.configured.forEach(d => {
      const st = (S.deviceState.get(d.deviceId) || {}).state;
      if (st === 'err') S.selected.add(d.deviceId);
    });
    saveSelection();
    renderDevices();
    toast(S.selected.size + ' equipo(s) con fallo seleccionados', S.selected.size ? 'warn' : 'info');
  }

  function selectSkipped() {
    S.selected.clear();
    S.configured.forEach(d => {
      const st = (S.deviceState.get(d.deviceId) || {}).state;
      if (st === 'skip') S.selected.add(d.deviceId);
    });
    saveSelection();
    renderDevices();
    toast(S.selected.size + ' equipo(s) con omitidas seleccionados', S.selected.size ? 'warn' : 'info');
  }

  // --------------------------------------------------------------- carga
  function applyPrefs() {
    setTheme(store.get('theme', 'dark'));
    setDensity(store.get('density', 'comfortable'));
    setView(store.get('view', 'list'));
    setSpeed(store.get('speed', 'normal'));
    const lastUrl = store.get('lastUrl', '');
    if (lastUrl) UI.postUrl.value = lastUrl;
    const queue = store.get('queueText', '');
    if (queue) UI.queueText.value = queue;
    // Por defecto se usan los dos navegadores: cada uno tiene sus cuentas.
    // Se migra una sola vez; después manda la elección guardada.
    const browsers = store.get('browsers', null);
    const migrated = store.get('bothBrowsers', false) === true;
    if (Array.isArray(browsers) && browsers.length && migrated) {
      setBrowsers(browsers, false);
    } else {
      store.set('bothBrowsers', true);
      store.set('browsers', ['brave', 'firefox']);
      setBrowsers(['brave', 'firefox'], false);
    }
    renderQueueChips();
    updateQueueCount();
  }

  async function loadDevices() {
    clear(UI.devices);
    for (let i = 0; i < 6; i++) UI.devices.appendChild(h('div', 'skeleton'));
    try {
      const r = await fetch('/api/devices', { cache: 'no-store' });
      const j = await r.json();
      if (!j.ok) throw new Error(j.error || 'Error');
      S.configured = (j.devices || []).filter(d => d.configured === true && (!d.config || d.config.platform !== 'facebook'));
      S.devicesById = new Map(S.configured.map(d => [d.deviceId, d]));
      setConnected(true);

      if (!S.selectionInitialized) {
        const stored = store.get('selected', null);
        if (Array.isArray(stored)) {
          stored.forEach(id => { if (S.devicesById.has(id)) S.selected.add(id); });
        } else {
          S.configured.forEach(d => S.selected.add(d.deviceId));
        }
        S.selectionInitialized = true;
      }
      renderDevices();
      if (S.lastStatus) applyStatus(S.lastStatus);
      renderButton();
      log('Dispositivos: ' + (S.configured.length
        ? S.configured.map(d => '#' + d.no + ' ' + browserLabel(d.config)).join(' · ')
        : 'ninguno configurado'), 'info');
      restoreQueue();
    } catch (e) {
      setConnected(false);
      S.configured = [];
      clear(UI.devices);
      UI.devEmpty.hidden = false;
      UI.devEmptyText.textContent = 'No se pudo conectar con el puente. ¿Está abierto?';
      renderButton();
      setHint('No se pudo conectar con el puente. ¿Está abierto?', 'err');
      log('No se pudo leer /api/devices: ' + e.message, 'err');
      setTimeout(loadDevices, 5000);
    }
  }

  function applyStatus(s) {
    if (!s || !s.running) {
      if (s) S.lastStatus = s;
      return;
    }
    S.lastStatus = s;
    S.paused = !!s.paused;
    setBusy(true);
    updatePauseUI();
    showRunbar();
    setCounters(s.accountsOk != null ? s.accountsOk : s.ok, s.skipped,
      s.accountsFail != null ? s.accountsFail : s.fail);
    setProgress(s.done, s.total);
    setHint('Dando Like…');
    (s.current || []).forEach(c => setDeviceState(c.deviceId, c.state, c.msg));
  }

  // --------------------------------------------------------------- eventos
  function bindEvents() {
    UI.btnRun.addEventListener('click', () => S.running ? stop() : start());
    document.querySelectorAll('.speed-btn').forEach(b =>
      b.addEventListener('click', () => setSpeed(b.dataset.speed)));

    UI.selAll.addEventListener('click', selectAll);
    UI.selNone.addEventListener('click', selectNone);
    UI.selFail.addEventListener('click', selectFailures);
    UI.selSkip.addEventListener('click', selectSkipped);
    UI.selLastFail.addEventListener('click', retryLastFailed);

    document.querySelectorAll('.btoggle').forEach(b => {
      b.addEventListener('click', () => {
        const name = b.dataset.browser;
        if (S.browsersSel.has(name)) {
          if (S.browsersSel.size === 1) return;
          S.browsersSel.delete(name);
        } else {
          S.browsersSel.add(name);
        }
        b.classList.toggle('active', S.browsersSel.has(name));
        saveSelection();
      });
    });

    document.querySelectorAll('.view-btn').forEach(b =>
      b.addEventListener('click', () => setView(b.dataset.view)));

    UI.devSearch.addEventListener('input', () => { S.filters.q = UI.devSearch.value; applyFilters(); });
    UI.devStatusFilter.addEventListener('change', () => { S.filters.status = UI.devStatusFilter.value; applyFilters(); });
    UI.devBrowserFilter.addEventListener('change', () => { S.filters.browser = UI.devBrowserFilter.value; applyFilters(); });
    UI.devSort.addEventListener('change', () => { S.filters.sort = UI.devSort.value; sortDevices(); });

    UI.queueText.addEventListener('input', () => { updateQueueCount(); renderQueueChips(); });

    // Pegar varios links de golpe en el campo principal arma la cola entera.
    UI.postUrl.addEventListener('paste', e => {
      const cd = e.clipboardData || window.clipboardData;
      const txt = cd ? String(cd.getData('text') || '') : '';
      const links = txt.split(/\s+/).map(s => s.trim()).filter(Boolean);
      if (links.length < 2) return;
      e.preventDefault();
      const [first, ...rest] = links;
      UI.postUrl.value = first;
      UI.postUrl.dispatchEvent(new Event('input', { bubbles: true }));
      const current = String(UI.queueText.value || '').split(/\r?\n/)
        .map(s => s.trim()).filter(Boolean);
      const add = rest.filter(u => normalizeUrl(u).ok && !current.includes(u) && u !== first);
      if (!add.length) return;
      UI.queueText.value = [...current, ...add].join('\n');
      updateQueueCount();
      renderQueueChips();
      UI.queueBox.open = true;
      toast((add.length + 1) + ' publicaciones en la cola', 'ok');
    });
    UI.retryBtn.addEventListener('click', retryFailures);
    UI.reportBtn.addEventListener('click', () => openReport());
    UI.csvBtn.addEventListener('click', exportCsv);
    UI.btnPause.addEventListener('click', togglePause);
    UI.btnStopSmall.addEventListener('click', stop);

    UI.btnTheme.addEventListener('click', cycleTheme);
    UI.btnDensity.addEventListener('click', cycleDensity);
    UI.btnHelp.addEventListener('click', openHelp);

    UI.logLevel.addEventListener('change', applyLogFilter);
    UI.logSearch.addEventListener('input', applyLogFilter);
    UI.logPause.addEventListener('change', () => { S.logPaused = UI.logPause.checked; });
    UI.btnLogCopy.addEventListener('click', () => copyText(logText()).then(() => toast('Registro copiado', 'ok')));
    UI.btnLogDownload.addEventListener('click', () => downloadText('control-x-registro.txt', logText()));

    UI.modalClose.addEventListener('click', closeModal);
    UI.overlay.addEventListener('click', e => { if (e.target === UI.overlay) closeModal(); });

    UI.btnHistoryClear.addEventListener('click', async () => {
      if (!confirm('¿Borrar todo el historial de lotes?')) return;
      try {
        await fetch('/api/history', { method: 'DELETE' });
        S.history = [];
        renderHistory();
        toast('Historial borrado', 'ok');
      } catch (e) { toast('No se pudo borrar: ' + e.message, 'err'); }
    });

    UI.postUrl.addEventListener('input', () => {
      UI.postUrl.classList.remove('invalid');
      if (!S.running) setHint('');
      renderButton();
    });
    UI.postUrl.addEventListener('blur', () => {
      const n = normalizeUrl(UI.postUrl.value);
      if (n.ok) { UI.postUrl.value = n.url; store.set('lastUrl', n.url); }
      else if (UI.postUrl.value.trim()) {
        UI.postUrl.classList.add('invalid');
        setHint('Ese link no parece una publicación de X.', 'err');
      }
    });
    UI.postUrl.addEventListener('paste', () => {
      setTimeout(() => {
        const n = normalizeUrl(UI.postUrl.value);
        if (n.ok) UI.postUrl.value = n.url;
        renderButton();
      }, 0);
    });
    UI.postUrl.addEventListener('keydown', e => {
      if (e.key === 'Enter' && !S.running) start();
    });

    document.addEventListener('keydown', e => {
      const tag = (document.activeElement && document.activeElement.tagName) || '';
      const typing = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
      if (e.key === 'Escape') {
        if (!UI.overlay.hidden) { closeModal(); return; }
        if (S.running) { stop(); return; }
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        openPalette();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'p') {
        e.preventDefault();
        togglePause();
        return;
      }
      if (typing) return;
      if (e.key === '/') { e.preventDefault(); UI.devSearch.focus(); }
      else if (e.key === '?') openHelp();
      else if (e.key === '1') setSpeed('fast');
      else if (e.key === '2') setSpeed('normal');
      else if (e.key === '3') setSpeed('safe');
    });
  }

  function bindSSE() {
    const es = new EventSource('/api/events');
    es.addEventListener('message', ev => {
      let m;
      try { m = JSON.parse(ev.data); } catch (e) { return; }

      if (m.type === 'log') {
        log(m.msg, m.level);
        parseAccountEvent(m);
      } else if (m.type === 'device') {
        setDeviceState(m.deviceId, m.state, m.msg);
      } else if (m.type === 'start') {
        setCounters(0, 0, 0);
        setProgress(0, m.total || S.configured.length);
        setRunLabel('Dando Like' + (S.currentJobLabel ? ' · ' + S.currentJobLabel : ''));
        setBusy(true);
        showRunbar();
      } else if (m.type === 'progress') {
        setCounters(m.accountsOk != null ? m.accountsOk : m.ok, m.skipped,
          m.accountsFail != null ? m.accountsFail : m.fail);
        setProgress(m.done, m.total);
        setHint((S.currentJobLabel ? S.currentJobLabel + ' · ' : '') + m.done + '/' + m.total);
      } else if (m.type === 'paused') {
        S.paused = !!m.paused;
        updatePauseUI();
      } else if (m.type === 'done') {
        settleJob({
          ok: m.accountsOk != null ? m.accountsOk : m.ok,
          skip: m.skipped,
          fail: m.accountsFail != null ? m.accountsFail : m.fail
        }, !!m.stopped);
      }
    });
    es.addEventListener('open', () => setConnected(true));
    es.addEventListener('error', () => setConnected(false));
  }

  // Si el evento "done" se pierde (SSE caído, recarga, etc.), la cola se
  // quedaría esperando para siempre. Esto la reactiva con el estado real.
  async function checkQueueAlive() {
    if (!S.running || S.paused || S.queueStopped) return;
    const active = S.activeJob;
    if (!active || active.settled) return;
    if (Date.now() - active.at < 25000) return;
    let s = null;
    try {
      s = await (await fetch('/api/status', { cache: 'no-store' })).json();
    } catch (e) { return; }
    if (!s || s.running) return;
    log('El puente terminó sin enviar el aviso de fin; continúo la cola con el estado real.', 'warn');
    settleJob({ ok: s.accountsOk, skip: s.skipped, fail: s.accountsFail }, !!s.stopped);
  }

  function startStuckWatcher() {
    setInterval(() => {
      if (!S.running || S.paused) return;
      checkQueueAlive().catch(() => {});
      const now = Date.now();
      for (const [id, st] of S.deviceState.entries()) {
        if (st.state !== 'run') continue;
        if (now - st.since < 180000 || S.stuckNotified.has(id)) continue;
        S.stuckNotified.add(id);
        const r = S.rows.get(id);
        if (r) r.el.classList.add('stuck');
        const dev = deviceById(id);
        toast('El equipo #' + (dev ? dev.no : '?') + ' lleva 3 minutos en el mismo paso', 'warn', 7000);
      }
    }, 10000);
  }

  // --------------------------------------------------------------- init
  function init() {
    applyPrefs();
    bindEvents();
    bindSSE();
    startStuckWatcher();
    drawDonut();
    drawSpark();

    fetch('/api/health').then(r => r.json()).then(h => {
      if (!h.ok) throw new Error('puente');
      setConnected(true);
      if (h.paused) { S.paused = true; updatePauseUI(); }
    }).catch(() => setConnected(false));

    fetch('/api/status').then(r => r.json()).then(s => {
      S.lastStatus = s;
      applyStatus(s);
    }).catch(() => {});

    fetch('/api/log?since=0').then(r => r.json()).then(j => {
      S.replaying = true;
      (j.entries || []).forEach(e => { parseBans(e.msg); parseAccountEvent(e); });
      S.replaying = false;
    }).catch(() => { S.replaying = false; });

    loadHistory();
    loadDevices();
    setInterval(loadHistory, 60000);
  }

  init();
})();
