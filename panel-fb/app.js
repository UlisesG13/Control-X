(function () {
  'use strict';

  if (location.protocol === 'file:') {
    document.body.innerHTML = '<main class="app" style="max-width:560px"><section class="panel"><h1>Abre el panel desde el puente</h1><p class="sub">Entra en <b>http://127.0.0.1:8788/</b> con el puente encendido.</p></section></main>';
    return;
  }

  const $ = id => document.getElementById(id);
  const UI = {
    app: $('app'), chip: $('chip'), chipText: $('chipText'),
    btnTheme: $('btnTheme'), btnDensity: $('btnDensity'), btnHelp: $('btnHelp'),
    btnXPanel: $('btnXPanel'),
    postUrl: $('postUrl'), urlOk: $('urlOk'), fbPreview: $('fbPreview'),
    reactionName: $('reactionName'), reactionNote: $('reactionNote'),
    speedName: $('speedName'), speedNote: $('speedNote'),
    btnRun: $('btnRun'), btnLabel: $('btnLabel'), hint: $('hint'),
    runbar: $('runbar'), runbarLabel: $('runbarLabel'), rbDot: $('rbDot'),
    rbElapsed: $('rbElapsed'), rbEta: $('rbEta'), rbRate: $('rbRate'),
    rbFill: $('rbFill'), rbPos: $('rbPos'), rbOk: $('rbOk'), rbAlready: $('rbAlready'),
    rbSkip: $('rbSkip'), rbFail: $('rbFail'), btnPause: $('btnPause'), btnStopSmall: $('btnStopSmall'),
    statOK: $('statOK'), statAlready: $('statAlready'), statSkip: $('statSkip'), statFail: $('statFail'),
    resultsCount: $('resultsCount'), resultsFoot: $('resultsFoot'),
    donut: $('donut'), donutTotal: $('donutTotal'), spark: $('spark'), sparkMax: $('sparkMax'),
    historyList: $('historyList'), historyCount: $('historyCount'), btnHistoryClear: $('btnHistoryClear'),
    devCount: $('devCount'), devices: $('devices'), devEmpty: $('devEmpty'), devEmptyText: $('devEmptyText'),
    devSearch: $('devSearch'), devStatusFilter: $('devStatusFilter'),
    selAll: $('selAll'), selNone: $('selNone'),
    retryBtn: $('btnRetry'), reportBtn: $('btnReport'), csvBtn: $('btnCsv'),
    bannedPanel: $('bannedPanel'), bannedList: $('bannedList'), bannedCount: $('bannedCount'),
    logBox: $('logBox'), log: $('log'), logCount: $('logCount'),
    logLevel: $('logLevel'), logSearch: $('logSearch'), logPause: $('logPause'),
    btnLogCopy: $('btnLogCopy'), btnLogDownload: $('btnLogDownload'),
    overlay: $('overlay'), modalTitle: $('modalTitle'), modalBody: $('modalBody'),
    modalFoot: $('modalFoot'), modalClose: $('modalClose'), toasts: $('toasts')
  };

  const SPEEDS = {
    fast: { name: 'Rápida', conc: 10, note: 'Máxima velocidad: más riesgo de baneo.', pace: { accountMin: 800, accountMax: 2500, browserMin: 1500, browserMax: 4000, startJitter: 600 } },
    normal: { name: 'Normal', conc: 6, note: 'Equilibrio entre rapidez y riesgo de baneo.', pace: { accountMin: 5000, accountMax: 14000, browserMin: 6000, browserMax: 16000, startJitter: 2500 } },
    safe: { name: 'Prudente', conc: 3, note: 'Más lenta: menor riesgo de baneo.', pace: { accountMin: 12000, accountMax: 28000, browserMin: 15000, browserMax: 35000, startJitter: 5000 } }
  };
  const REACTIONS = {
    like: { name: 'Like', emoji: '👍' },
    love: { name: 'Love', emoji: '❤️' },
    care: { name: 'Care', emoji: '🤗' },
    haha: { name: 'Haha', emoji: '😆' },
    wow: { name: 'Wow', emoji: '😮' },
    sad: { name: 'Sad', emoji: '😢' },
    angry: { name: 'Angry', emoji: '😠' }
  };
  const FB_URL_RE = /^https?:\/\/(www\.|m\.)?(facebook\.com\/(share\/p\/[A-Za-z0-9]+\/?|[A-Za-z0-9_.-]+\/posts\/\d+|story\.php\?[^\s]+|permalink\.php\?[^\s]+)|fb\.watch\/[A-Za-z0-9_-]+)/i;
  const BADGE = { run: 'Ejecutando', ok: 'Listo', skip: 'Con omitidas', stop: 'Detenido', err: 'Con error' };
  const STORE = 'cx.';

  const S = {
    configured: [], devicesById: new Map(), connected: false, running: false, paused: false,
    selected: new Set(), selectionInitialized: false,
    speed: 'normal', reaction: 'like', theme: 'dark', density: 'comfortable',
    rows: new Map(), rowByNo: new Map(),
    deviceState: new Map(), accountsByDevice: new Map(), accountResults: new Map(),
    banned: new Map(),
    lastCounts: { ok: 0, already: 0, skip: 0, fail: 0 },
    lastDone: 0, lastTotal: 0, runStartedAt: 0, timerId: null,
    lastPostUrl: '', lastReaction: 'like', lastStatus: null, lastRun: null,
    history: [], logLines: [], logPaused: false, replaying: false,
    rateSamples: [], lastSampleAt: 0,
    shotTimer: null, modalCleanup: null
  };

  const store = {
    get(k, d) { try { const v = localStorage.getItem(STORE + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem(STORE + k, JSON.stringify(v)); } catch (e) {} }
  };

  function h(tag, cls, text) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }
  function clear(n) { while (n.firstChild) n.removeChild(n.firstChild); }
  function pad2(n) { return String(n).padStart(2, '0'); }
  function fmtTime(sec) { return pad2(Math.floor(sec / 60)) + ':' + pad2(sec % 60); }
  function fmtDate(iso) {
    const d = new Date(iso);
    return isNaN(d.getTime()) ? '' : d.toLocaleString('es-ES', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
  }
  function reducedMotion() { return window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches; }
  function animateNumber(node, to) {
    const target = Number(to) || 0;
    const from = Number(node.dataset.value || node.textContent) || 0;
    node.dataset.value = String(target);
    if (reducedMotion() || from === target) { node.textContent = String(target); return; }
    const t0 = performance.now();
    const step = now => {
      const p = Math.min(1, (now - t0) / 300);
      const e = 1 - Math.pow(1 - p, 3);
      node.textContent = String(Math.round(from + (target - from) * e));
      if (p < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }
  function toast(msg, kind, ms) {
    const n = h('div', 'toast' + (kind ? ' ' + kind : ''), msg);
    UI.toasts.appendChild(n);
    setTimeout(() => { n.classList.add('out'); setTimeout(() => n.remove(), 220); }, ms || 4200);
  }
  function copyText(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) return navigator.clipboard.writeText(text);
    const ta = h('textarea'); ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
    document.body.appendChild(ta); ta.select();
    try { document.execCommand('copy'); } catch (e) {}
    document.body.removeChild(ta); return Promise.resolve();
  }
  function downloadText(name, text) {
    const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
    const a = h('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  // ---------------------------------------------------------------- modales
  function openModal(title, body, opts) {
    const o = opts || {};
    closeModal();
    UI.modalTitle.textContent = title;
    clear(UI.modalBody);
    if (Array.isArray(body)) body.forEach(n => UI.modalBody.appendChild(n));
    else if (body) UI.modalBody.appendChild(body);
    clear(UI.modalFoot);
    if (o.foot && o.foot.length) { o.foot.forEach(n => UI.modalFoot.appendChild(n)); UI.modalFoot.hidden = false; }
    else UI.modalFoot.hidden = true;
    UI.overlay.hidden = false;
    S.modalCleanup = o.cleanup || null;
    const f = UI.modalBody.querySelector('input,button,select,textarea');
    if (f) setTimeout(() => f.focus(), 40);
  }
  function closeModal() {
    if (S.shotTimer) { clearInterval(S.shotTimer); S.shotTimer = null; }
    if (S.modalCleanup) { try { S.modalCleanup(); } catch (e) {} S.modalCleanup = null; }
    UI.overlay.hidden = true;
    clear(UI.modalBody);
    clear(UI.modalFoot);
  }

  // ---------------------------------------------------------------- tema
  function setTheme(t) {
    S.theme = ['dark', 'light', 'auto'].includes(t) ? t : 'dark';
    document.documentElement.dataset.theme = S.theme;
    UI.btnTheme.title = 'Tema: ' + ({ dark: 'oscuro', light: 'claro', auto: 'automático' })[S.theme];
    store.set('theme', S.theme);
  }
  function cycleTheme() {
    const o = ['dark', 'light', 'auto'];
    setTheme(o[(o.indexOf(S.theme) + 1) % o.length]);
    toast('Tema: ' + ({ dark: 'oscuro', light: 'claro', auto: 'automático' })[S.theme], 'info', 1600);
  }
  function setDensity(d) {
    S.density = d === 'compact' ? 'compact' : 'comfortable';
    document.documentElement.dataset.density = S.density;
    UI.btnDensity.title = 'Densidad: ' + (S.density === 'compact' ? 'compacta' : 'cómoda');
    store.set('density', S.density);
  }
  function cycleDensity() {
    setDensity(S.density === 'compact' ? 'comfortable' : 'compact');
    toast('Densidad ' + (S.density === 'compact' ? 'compacta' : 'cómoda'), 'info', 1500);
  }

  // ---------------------------------------------------------------- registro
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
    while (UI.log.childElementCount > 800) UI.log.removeChild(UI.log.firstChild);
    UI.logCount.textContent = String(UI.log.childElementCount);
    if (!S.logPaused) UI.log.scrollTop = UI.log.scrollHeight;
    applyLogFilter();
  }
  function applyLogFilter() {
    const lvl = UI.logLevel.value;
    const q = UI.logSearch.value.trim().toLowerCase();
    for (const line of UI.log.children) {
      line.hidden = !((lvl === 'all' || line.dataset.level === lvl) && (!q || line.dataset.text.includes(q)));
    }
  }
  function logText() { return S.logLines.map(l => '[' + l.t + '] [' + l.level + '] ' + l.msg).join('\r\n'); }

  // ---------------------------------------------------------------- estado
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
    if (!b) { S.paused = false; updatePauseUI(); }
    renderButton();
  }
  function setSpeed(s) {
    S.speed = SPEEDS[s] ? s : 'normal';
    document.querySelectorAll('.speed-btn').forEach(b => b.classList.toggle('active', b.dataset.speed === S.speed));
    UI.speedName.textContent = SPEEDS[S.speed].name;
    UI.speedNote.textContent = SPEEDS[S.speed].note;
    store.set('fb.speed', S.speed);
    updateDevCount();
  }
  function setReaction(r) {
    S.reaction = REACTIONS[r] ? r : 'like';
    document.querySelectorAll('.reaction-btn').forEach(b => b.classList.toggle('active', b.dataset.reaction === S.reaction));
    UI.reactionName.textContent = REACTIONS[S.reaction].name;
    UI.reactionNote.textContent = REACTIONS[S.reaction].name + ' en todas las cuentas seleccionadas.';
    store.set('fb.reaction', S.reaction);
  }
  function renderButton() {
    const url = UI.postUrl.value.trim();
    const ok = FB_URL_RE.test(url);
    UI.urlOk.classList.toggle('show', ok && !S.running);
    if (S.running) {
      UI.btnLabel.textContent = 'Detener';
      UI.btnRun.classList.add('is-stop', 'is-running');
      UI.btnRun.disabled = false;
      UI.postUrl.disabled = true;
      return;
    }
    UI.btnLabel.textContent = 'Dar reacción';
    UI.btnRun.classList.remove('is-stop', 'is-running');
    UI.btnRun.disabled = !S.connected || !S.configured.length || !ok;
    UI.postUrl.disabled = false;
  }
  function updateDevCount() {
    if (!S.configured.length) { UI.devCount.textContent = 'Sin equipos de Facebook'; return; }
    const conc = Math.min(Math.max(1, S.selected.size), SPEEDS[S.speed].conc);
    UI.devCount.textContent = S.configured.length + ' configurados · ' + S.selected.size + ' seleccionados · ' + conc + ' a la vez';
  }

  // ---------------------------------------------------------------- runbar
  function setRunLabel(t) { UI.runbarLabel.textContent = t || 'Listo'; }
  function updatePauseUI() {
    UI.btnPause.textContent = S.paused ? 'Reanudar' : 'Pausar';
    UI.runbar.classList.toggle('paused', !!S.paused && S.running);
    if (S.running) setRunLabel(S.paused ? 'Pausado' : 'Dando reacción · ' + (REACTIONS[S.reaction].name));
  }
  function setProgress(done, total) {
    S.lastDone = Number(done) || 0;
    S.lastTotal = Number(total) || 0;
    const pct = S.lastTotal ? Math.max(0, Math.min(100, Math.round(S.lastDone / S.lastTotal * 100))) : 0;
    UI.rbFill.style.width = pct + '%';
    UI.rbPos.textContent = S.lastDone + '/' + S.lastTotal;
  }
  function recount() {
    const c = { ok: 0, already: 0, skip: 0, fail: 0 };
    for (const v of S.accountResults.values()) {
      if (v.status === 'ok') c.ok++;
      else if (v.status === 'already') c.already++;
      else if (v.status === 'skip') c.skip++;
      else c.fail++;
    }
    S.lastCounts = c;
    animateNumber(UI.statOK, c.ok);
    animateNumber(UI.statAlready, c.already);
    animateNumber(UI.statSkip, c.skip);
    animateNumber(UI.statFail, c.fail);
    UI.rbOk.textContent = String(c.ok);
    UI.rbAlready.textContent = String(c.already);
    UI.rbSkip.textContent = String(c.skip);
    UI.rbFail.textContent = String(c.fail);
    const total = c.ok + c.already + c.skip + c.fail;
    UI.resultsCount.textContent = total + ' cuenta' + (total === 1 ? '' : 's');
    UI.resultsFoot.textContent = total
      ? c.ok + ' OK · ' + c.already + ' ya tenían · ' + c.skip + ' omitidas · ' + c.fail + ' fallos'
      : 'Sin datos todavía.';
    drawDonut();
  }
  function drawDonut() {
    const c = S.lastCounts;
    const total = c.ok + c.already + c.skip + c.fail;
    UI.donutTotal.textContent = String(total);
    const NS = 'http://www.w3.org/2000/svg';
    while (UI.donut.firstChild) UI.donut.removeChild(UI.donut.firstChild);
    const R = 15.9155, C = 2 * Math.PI * R;
    const bg = document.createElementNS(NS, 'circle');
    bg.setAttribute('cx', '21'); bg.setAttribute('cy', '21'); bg.setAttribute('r', String(R));
    bg.setAttribute('class', 'd-bg');
    UI.donut.appendChild(bg);
    if (!total) return;
    let offset = 0;
    const segs = [['d-ok', c.ok], ['d-fail', c.fail], ['d-skip', c.skip], ['d-info', c.already]];
    for (const [cls, v] of segs) {
      if (!v) continue;
      const len = (v / total) * C;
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
  function startTimer() {
    stopTimer();
    S.runStartedAt = Date.now();
    S.lastSampleAt = 0;
    UI.rbElapsed.textContent = '00:00';
    S.timerId = setInterval(updateTiming, 1000);
    updateTiming();
  }
  function stopTimer() { if (S.timerId) clearInterval(S.timerId); S.timerId = null; }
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
    const accounts = S.lastCounts.ok + S.lastCounts.already + S.lastCounts.skip + S.lastCounts.fail;
    const mins = el / 60;
    const rate = mins > 0 ? accounts / mins : 0;
    UI.rbRate.textContent = rate.toFixed(1) + ' c/min';
    if (el - S.lastSampleAt >= 5 && S.running) {
      S.lastSampleAt = el;
      S.rateSamples.push(rate);
      if (S.rateSamples.length > 200) S.rateSamples.shift();
      drawSpark();
    }
    document.title = (S.running ? '⏳ ' + S.lastDone + '/' + S.lastTotal + ' · ' : '') + 'Control X — Facebook';
  }

  // ---------------------------------------------------------------- dispositivos
  function renderDevices() {
    clear(UI.devices);
    S.rows.clear();
    S.rowByNo.clear();
    updateDevCount();
    if (!S.configured.length) {
      UI.devEmpty.hidden = false;
      return;
    }
    UI.devEmpty.hidden = true;
    S.configured.forEach((dev, idx) => {
      const el = h('div', 'device');
      el.dataset.id = dev.deviceId;
      el.dataset.no = String(dev.no);
      el.dataset.state = '';
      el.style.animationDelay = Math.min(idx * 18, 240) + 'ms';
      el.setAttribute('role', 'listitem');

      const top = h('div', 'device-top');
      const check = h('input', 'dev-check');
      check.type = 'checkbox';
      check.checked = S.selected.has(dev.deviceId);
      check.setAttribute('aria-label', 'Seleccionar equipo ' + dev.no);
      check.addEventListener('change', () => {
        if (check.checked) S.selected.add(dev.deviceId); else S.selected.delete(dev.deviceId);
        saveSelection();
        updateDevCount();
      });
      const no = h('span', 'dev-no', '#' + dev.no);
      const badge = h('span', 'dev-badge', 'En espera');
      const more = h('button', 'dev-more', '⋯');
      more.type = 'button';
      more.title = 'Detalle del equipo';
      more.addEventListener('click', e => { e.stopPropagation(); openDeviceDetail(dev.deviceId); });
      top.append(check, no, badge, more);

      const row = h('div', 'brow');
      row.append(h('span', 'tag facebook', 'f'), h('span', 'bname', 'Facebook'), h('span', 'counts', '—'));
      const status = h('div', 'dev-status');
      status.hidden = true;
      el.append(top, row, status);
      el.addEventListener('click', e => {
        if (e.target.closest('.dev-check, .dev-more')) return;
        openDeviceDetail(dev.deviceId);
      });
      UI.devices.appendChild(el);
      const refs = { el, badge, counts: row.querySelector('.counts'), status, no: String(dev.no), id: dev.deviceId, dev };
      S.rows.set(dev.deviceId, refs);
      S.rowByNo.set(String(dev.no), refs);
      paintDevice(dev.deviceId);
    });
    applyFilters();
  }
  function paintDevice(deviceId) {
    const r = S.rows.get(deviceId);
    if (!r) return;
    const st = S.deviceState.get(deviceId) || {};
    const accounts = S.accountsByDevice.get(r.no) || [];
    const total = accounts.length;
    const results = accounts.map(n => S.accountResults.get(r.no + '|' + n)).filter(Boolean);
    const ok = results.filter(x => x.status === 'ok' || x.status === 'already').length;
    const skip = results.filter(x => x.status === 'skip').length;
    const fail = results.filter(x => x.status === 'fail').length;
    if (total) r.counts.textContent = total + ' cuentas · ' + ok + ' OK · ' + skip + ' omit.';
    if (st.state) {
      r.el.className = 'device ' + st.state;
      r.badge.className = 'dev-badge ' + st.state;
      r.badge.textContent = BADGE[st.state] || 'En espera';
    }
    if (st.msg) {
      r.status.hidden = false;
      r.status.textContent = st.msg;
    } else if (fail) {
      r.status.hidden = false;
      r.status.textContent = fail + ' cuenta(s) con fallo';
    } else {
      r.status.hidden = true;
    }
    applyFilters();
  }
  function setDeviceState(deviceId, state, msg) {
    const prev = S.deviceState.get(deviceId);
    S.deviceState.set(deviceId, { state: state || '', msg: msg || '', since: prev && prev.state === state ? prev.since : Date.now() });
    paintDevice(deviceId);
  }
  function applyFilters() {
    const q = UI.devSearch.value.trim().toLowerCase();
    const status = UI.devStatusFilter.value;
    let visible = 0;
    for (const dev of S.configured) {
      const r = S.rows.get(dev.deviceId);
      if (!r) continue;
      const st = (S.deviceState.get(dev.deviceId) || {}).state || '';
      const accounts = (S.accountsByDevice.get(r.no) || []).join(' ').toLowerCase();
      const hay = ('#' + dev.no + ' ' + st + ' ' + accounts).toLowerCase();
      const show = (!q || hay.includes(q)) && (status === 'all' || st === status);
      r.el.hidden = !show;
      if (show) visible++;
    }
    UI.devEmpty.hidden = visible > 0 || !S.configured.length;
    if (S.configured.length && !visible) UI.devEmptyText.textContent = 'Ningún equipo coincide con los filtros.';
  }
  function saveSelection() {
    store.set('fb.selected', [...S.selected]);
  }

  // ---------------------------------------------------------------- cuentas
  function parseAccountEvent(e) {
    if (!e || !e.msg) return;
    const no = e.no != null ? String(e.no) : '';
    const msg = String(e.msg);

    const list = msg.match(/^Cuentas en Facebook: (.*)$/);
    if (list && no) {
      const names = list[1].split(',').map(s => s.trim()).filter(Boolean);
      S.accountsByDevice.set(no, names);
      paintDevice((S.rowByNo.get(no) || {}).id);
      return;
    }

    const cu = msg.match(/^Cuenta (\d+)\/(\d+) (.+?): (.*)$/);
    if (cu && no) {
      const name = cu[3].trim();
      const detail = cu[4].trim();
      let status = 'fail';
      if (/^ya tenía/i.test(detail)) status = 'already';
      else if (/aplicada/i.test(detail)) status = 'ok';
      else if (/omitid|checkpoint|suspend|sesi[oó]n|session expired|cloudflare|bloque|rate limit|use another profile|create new account|logged out|no encontré el menú|no hay cuentas/i.test(detail)) status = 'skip';
      S.accountResults.set(no + '|' + name, { status, detail });
      if (status === 'skip') {
        S.banned.set(no + '|' + name, { no, name, reason: detail });
        renderBanned();
      }
      const r = S.rowByNo.get(no);
      if (r) {
        S.deviceState.set(r.id, { state: status === 'fail' ? 'err' : (status === 'skip' ? 'skip' : 'run'), msg: detail, since: Date.now() });
        paintDevice(r.id);
      }
      recount();
      return;
    }

    const cfg = msg.match(/^#(\d+) Facebook, reacción=(.+)$/);
    if (cfg) return;
  }
  function renderBanned() {
    const items = [...S.banned.values()].sort((a, b) => Number(a.no) - Number(b.no) || a.name.localeCompare(b.name));
    UI.bannedPanel.hidden = !items.length;
    UI.bannedCount.textContent = String(items.length);
    clear(UI.bannedList);
    for (const it of items) {
      const row = h('div', 'banned-row');
      row.append(h('span', 'bno', '#' + it.no), h('span', 'tag facebook', 'f'), h('span', 'bh', it.name), h('span', 'br', it.reason));
      UI.bannedList.appendChild(row);
    }
  }

  // ---------------------------------------------------------------- lote
  function resetRunState() {
    clear(UI.log);
    UI.logCount.textContent = '0';
    S.logLines = [];
    S.accountResults.clear();
    S.accountsByDevice.clear();
    S.banned.clear();
    S.deviceState.clear();
    S.lastCounts = { ok: 0, already: 0, skip: 0, fail: 0 };
    S.lastRun = null;
    S.rateSamples = [];
    renderBanned();
    renderDevices();
    recount();
    drawSpark();
  }
  async function start(override) {
    const o = override || {};
    const url = String(o.url || UI.postUrl.value || '').trim();
    if (!FB_URL_RE.test(url)) {
      UI.postUrl.classList.add('invalid');
      setHint('Pega un enlace válido de Facebook (share/p, posts, story.php o permalink.php).', 'err');
      UI.postUrl.focus();
      return;
    }
    const reaction = o.reaction || S.reaction;
    const devs = o.devices || S.configured.filter(d => S.selected.has(d.deviceId));
    if (!devs.length) { setHint('Selecciona al menos un equipo.', 'err'); return; }
    if (S.running) { toast('Ya hay un lote en curso', 'warn'); return; }

    UI.postUrl.value = url;
    UI.postUrl.classList.remove('invalid');
    store.set('fb.url', url);
    S.lastPostUrl = url;
    S.lastReaction = reaction;
    resetRunState();
    S.lastTotal = devs.length;
    S.lastDone = 0;
    setRunLabel('Dando reacción · ' + REACTIONS[reaction].name);
    setHint('Iniciando…');
    showRunbar();
    UI.runbar.classList.remove('done');
    setBusy(true);
    updatePauseUI();
    startTimer();
    requestNotify();

    const deviceConfigs = {};
    for (const d of devs) deviceConfigs[d.deviceId] = { platform: 'facebook' };

    const payload = {
      action: 'fbloop',
      platform: 'facebook',
      reaction,
      speedName: S.speed,
      deviceIds: devs.map(d => d.deviceId),
      concurrency: Math.min(devs.length, SPEEDS[S.speed].conc),
      pace: SPEEDS[S.speed].pace,
      postUrl: url,
      returnToStart: true,
      deviceConfigs
    };
    if (o.onlyByDevice) payload.onlyAccountsByDevice = o.onlyByDevice;

    try {
      const r = await fetch('/api/run', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      const j = await r.json();
      if (!j.ok) throw new Error(j.error || 'No aceptado');
    } catch (e) {
      setBusy(false);
      setHint('No se pudo iniciar: ' + e.message, 'err');
      log('No se pudo iniciar: ' + e.message, 'err');
    }
  }
  function showRunbar() { UI.runbar.hidden = false; }
  async function finalize() {
    stopTimer();
    setBusy(false);
    updatePauseUI();
    const c = S.lastCounts;
    S.lastRun = {
      at: new Date().toISOString(),
      durationMs: S.runStartedAt ? Date.now() - S.runStartedAt : 0,
      totals: { ...c },
      stopped: S.queueStopped
    };
    UI.runbar.classList.add('done');
    setRunLabel(S.queueStopped ? 'Detenido' : 'Terminado');
    const msg = 'Corrida terminada: ' + c.ok + ' OK, ' + c.already + ' ya tenían, ' + c.skip + ' omitidas, ' + c.fail + ' fallos';
    setHint(msg, c.fail > 0 ? 'err' : 'ok');
    log(msg, c.fail > 0 ? 'err' : 'ok');
    UI.retryBtn.hidden = !hasFailures();
    UI.reportBtn.hidden = false;
    try {
      const s = await (await fetch('/api/status')).json();
      S.lastStatus = s;
    } catch (e) {}
    loadHistory();
    notifyDone();
    if (!S.queueStopped) setTimeout(() => openReport(), 700);
  }
  function hasFailures() {
    return [...S.accountResults.values()].some(v => v.status === 'fail');
  }
  async function stop() {
    S.queueStopped = true;
    try {
      await fetch('/api/stop', { method: 'POST' });
      setHint('Deteniendo…', 'warn');
      toast('Detención solicitada', 'warn');
    } catch (e) { setHint('No se pudo detener: ' + e.message, 'err'); }
  }
  async function togglePause() {
    if (!S.running) return;
    try {
      const r = await fetch('/api/' + (S.paused ? 'resume' : 'pause'), { method: 'POST' });
      const j = await r.json();
      if (!j.ok) throw new Error(j.error || 'No se pudo');
      S.paused = !!j.paused;
      updatePauseUI();
      toast(S.paused ? 'Pausado: terminará la cuenta actual' : 'Reanudado', S.paused ? 'warn' : 'ok');
    } catch (e) { toast(e.message, 'err'); }
  }
  function retryFailures() {
    if (S.running) return;
    const onlyByDevice = {};
    for (const dev of S.configured) {
      const names = (S.accountsByDevice.get(String(dev.no)) || [])
        .filter(n => (S.accountResults.get(dev.no + '|' + n) || {}).status === 'fail');
      if (names.length) onlyByDevice[dev.deviceId] = names;
    }
    const ids = Object.keys(onlyByDevice);
    if (!ids.length) { toast('No hay fallos que reintentar', 'info'); return; }
    const devs = S.configured.filter(d => ids.includes(d.deviceId));
    start({ url: S.lastPostUrl || UI.postUrl.value, reaction: S.lastReaction || S.reaction, devices: devs, onlyByDevice });
  }
  function retryDeviceFailures(dev) {
    const names = (S.accountsByDevice.get(String(dev.no)) || [])
      .filter(n => (S.accountResults.get(dev.no + '|' + n) || {}).status === 'fail');
    if (!names.length) { toast('Ese equipo no tiene fallos', 'info'); return; }
    closeModal();
    start({ url: S.lastPostUrl || UI.postUrl.value, reaction: S.lastReaction || S.reaction, devices: [dev], onlyByDevice: { [dev.deviceId]: names } });
  }

  // ---------------------------------------------------------------- historial
  async function loadHistory() {
    try {
      const r = await fetch('/api/history', { cache: 'no-store' });
      const j = await r.json();
      S.history = (j.entries || []).filter(e => e.platform === 'facebook');
      renderHistory();
    } catch (e) {
      S.history = [];
      renderHistory();
    }
  }
  function renderHistory() {
    UI.historyCount.textContent = String(S.history.length);
    clear(UI.historyList);
    if (!S.history.length) { UI.historyList.appendChild(h('div', 'hist-empty', 'Sin corridas de Facebook todavía.')); return; }
    for (const e of S.history.slice(0, 20)) {
      const item = h('div', 'hist-item');
      const top = h('div', 'hist-top');
      top.append(h('b', null, (e.reaction || 'Reacción') + ' · ' + (e.profile || 'Facebook')), h('time', null, fmtDate(e.at)));
      const counts = h('div', 'hist-counts');
      counts.append(
        h('span', 'h-ok', (e.accountsOk || 0) + ' OK'),
        h('span', 'h-skip', (e.skipped || 0) + ' omit.'),
        h('span', 'h-fail', (e.accountsFail || 0) + ' fallos')
      );
      if (e.durationMs) counts.appendChild(h('span', null, fmtTime(Math.round(e.durationMs / 1000))));
      const actions = h('div', 'hist-actions');
      if (e.postUrl) {
        const b = h('button', 'mini', 'Repetir');
        b.type = 'button';
        b.addEventListener('click', () => repeatHistory(e));
        actions.appendChild(b);
      }
      const v = h('button', 'mini', 'Ver');
      v.type = 'button';
      v.addEventListener('click', () => openReport(e));
      actions.appendChild(v);
      item.append(top, counts, actions);
      UI.historyList.appendChild(item);
    }
  }
  function repeatHistory(e) {
    if (S.running) { toast('Hay una corrida en curso', 'warn'); return; }
    const ids = new Set((e.devices || []).map(d => d.id));
    const devs = S.configured.filter(d => ids.has(d.deviceId));
    if (!devs.length) { toast('Los equipos de esa corrida ya no están configurados', 'warn'); return; }
    S.selected.clear();
    devs.forEach(d => S.selected.add(d.deviceId));
    saveSelection();
    renderDevices();
    if (e.reaction && REACTIONS[e.reaction]) setReaction(e.reaction);
    if (e.speed && SPEEDS[e.speed]) setSpeed(e.speed);
    UI.postUrl.value = e.postUrl;
    closeModal();
    start({ url: e.postUrl, reaction: e.reaction || 'like', devices: devs });
  }

  // ---------------------------------------------------------------- detalle
  function openDeviceDetail(deviceId) {
    const dev = S.devicesById.get(deviceId);
    if (!dev) return;
    const no = String(dev.no);
    const body = h('div');
    const st = S.deviceState.get(deviceId) || {};
    const accounts = S.accountsByDevice.get(no) || [];
    const grid = h('div', 'report-grid');
    const box = (label, value) => { const b = h('div', 'report-box'); b.append(h('span', null, label), h('b', null, String(value))); return b; };
    grid.append(box('Estado', BADGE[st.state] || 'En espera'), box('Cuentas', accounts.length), box('Reacción', REACTIONS[S.lastReaction].name));
    const tools = h('div', 'dev-tools');
    const bDetect = h('button', 'mini', 'Detectar cuentas'); bDetect.type = 'button';
    bDetect.addEventListener('click', () => detectAccounts(dev, bDetect));
    const bShot = h('button', 'mini', 'Ver pantalla'); bShot.type = 'button';
    bShot.addEventListener('click', () => openShot(dev));
    const bDiag = h('button', 'mini', 'Diagnóstico'); bDiag.type = 'button';
    bDiag.addEventListener('click', () => openDiag(dev));
    const bRetry = h('button', 'mini retry', 'Reintentar fallos'); bRetry.type = 'button';
    bRetry.addEventListener('click', () => retryDeviceFailures(dev));
    tools.append(bDetect, bShot, bDiag, bRetry);
    body.append(grid, tools);

    const list = h('div', 'acc-rows');
    if (!accounts.length) list.appendChild(h('div', 'hist-empty', 'Pulsa "Detectar cuentas" para leer el selector de perfiles.'));
    for (const name of accounts) {
      const res = S.accountResults.get(no + '|' + name);
      const row = h('div', 'acc-row ' + (res ? res.status : ''));
      row.style.padding = '4px 0';
      row.append(h('span', 'dot'), h('span', 'ah', name), h('span', 'ad', res ? res.detail : 'pendiente'));
      list.appendChild(row);
    }
    body.appendChild(list);
    openModal('Equipo #' + no + ' · Facebook', body);
  }
  async function detectAccounts(dev, btn) {
    if (btn) { btn.disabled = true; btn.textContent = 'Leyendo…'; }
    try {
      const r = await fetch('/api/fb/accounts?deviceId=' + encodeURIComponent(dev.deviceId));
      const j = await r.json();
      if (!j.ok) throw new Error(j.error || 'No se pudo');
      S.accountsByDevice.set(String(dev.no), j.accounts || []);
      paintDevice(dev.deviceId);
      toast('#' + dev.no + ': ' + (j.accounts || []).length + ' cuenta(s) detectadas', 'ok');
      closeModal();
      openDeviceDetail(dev.deviceId);
    } catch (e) {
      toast('No se pudieron leer las cuentas: ' + e.message, 'err');
      if (btn) { btn.disabled = false; btn.textContent = 'Detectar cuentas'; }
    }
  }
  function openShot(dev) {
    const body = h('div', 'shot-wrap');
    const img = h('img');
    img.alt = 'Pantalla del equipo #' + dev.no;
    const bar = h('div', 'shot-bar');
    const refresh = h('button', 'mini', 'Actualizar'); refresh.type = 'button';
    const autoLabel = h('label', 'check');
    const auto = h('input'); auto.type = 'checkbox';
    autoLabel.append(auto, document.createTextNode(' Auto (2 s)'));
    const link = h('a', 'mini', 'Abrir en pestaña');
    link.href = '/api/shot?deviceId=' + encodeURIComponent(dev.deviceId);
    link.target = '_blank'; link.rel = 'noopener';
    const reload = () => { img.src = '/api/shot?deviceId=' + encodeURIComponent(dev.deviceId) + '&t=' + Date.now(); };
    refresh.addEventListener('click', reload);
    auto.addEventListener('change', () => {
      if (S.shotTimer) { clearInterval(S.shotTimer); S.shotTimer = null; }
      if (auto.checked) S.shotTimer = setInterval(reload, 2000);
    });
    bar.append(refresh, autoLabel, link);
    body.append(img, bar);
    reload();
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
          const b = h('div', 'diag-item');
          b.append(h('span', null, label), h('b', cls || null, value == null || value === '' ? 'NO CONFIRMADO' : String(value)));
          return b;
        };
        grid.append(
          item('Conexión', d.adb, d.adb === 'device' ? 'diag-ok' : 'diag-bad'),
          item('Modelo', d.model), item('Android', d.android),
          item('Batería', d.battery && d.battery.level != null ? d.battery.level + '%' + (d.battery.charging ? ' · cargando' : '') : null),
          item('Pantalla', d.screen, d.screen === 'encendida' ? 'diag-ok' : 'diag-warn'),
          item('Facebook', d.facebook ? 'instalado' : 'no encontrado', d.facebook ? 'diag-ok' : 'diag-bad'),
          item('Brave', d.brave ? 'instalado' : 'no encontrado'), item('Firefox', d.firefox ? 'instalado' : 'no encontrado')
        );
        body.appendChild(grid);
      })
      .catch(e => { clear(body); body.appendChild(h('div', 'hint err', 'Error: ' + e.message)); });
  }

  // ---------------------------------------------------------------- informe
  function openReport(entry) {
    const hist = !!entry;
    const c = hist
      ? { ok: entry.accountsOk || 0, already: 0, skip: entry.skipped || 0, fail: entry.accountsFail || 0 }
      : S.lastCounts;
    const total = c.ok + c.already + c.skip + c.fail;
    const at = hist ? entry.at : (S.lastRun ? S.lastRun.at : new Date().toISOString());
    const dur = hist ? (entry.durationMs || 0) : (S.lastRun ? S.lastRun.durationMs : 0);
    const reaction = (hist ? entry.reaction : S.lastReaction) || 'like';
    const body = h('div');
    const hero = h('div', 'report-hero');
    hero.append(h('div', 'report-big', String(total)), h('div', null, 'cuentas procesadas'));
    const when = h('div', 'muted', fmtDate(at) + (dur ? ' · ' + fmtTime(Math.round(dur / 1000)) : ''));
    const grid = h('div', 'report-grid');
    const box = (label, value, cls) => { const b = h('div', 'report-box'); b.append(h('span', null, label), h('b', cls || null, String(value))); return b; };
    grid.append(box('Reacción', (REACTIONS[reaction] || REACTIONS.like).name), box('OK', c.ok, 'diag-ok'), box('Ya tenían', c.already), box('Omitidas', c.skip, 'diag-warn'), box('Fallos', c.fail, c.fail ? 'diag-bad' : ''));
    body.append(hero, when, grid);
    if (!hist) {
      const reasons = new Map();
      for (const v of S.accountResults.values()) {
        if (v.status === 'skip' || v.status === 'fail') reasons.set(v.detail, (reasons.get(v.detail) || 0) + 1);
      }
      if (reasons.size) {
        const list = h('div', 'report-list');
        for (const [reason, n] of [...reasons.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8)) {
          const row = h('div', 'rr');
          row.append(h('b', null, n + '×'), h('span', null, reason));
          list.appendChild(row);
        }
        body.appendChild(h('div', 'field-head spaced')).appendChild(h('label', null, 'Motivos'));
        body.appendChild(list);
      }
    }
    const text = [
      'Control X — Facebook',
      'Fecha: ' + fmtDate(at),
      'Reacción: ' + (REACTIONS[reaction] || REACTIONS.like).name,
      'Cuentas: ' + c.ok + ' OK, ' + c.already + ' ya tenían, ' + c.skip + ' omitidas, ' + c.fail + ' fallos'
    ].join('\r\n');
    const foot = [];
    const bc = h('button', 'mini', 'Copiar'); bc.type = 'button';
    bc.addEventListener('click', () => copyText(text).then(() => toast('Informe copiado', 'ok')));
    const bd = h('button', 'mini', 'Descargar'); bd.type = 'button';
    bd.addEventListener('click', () => downloadText('control-x-facebook.txt', text));
    const bx = h('button', 'mini', 'Cerrar'); bx.type = 'button';
    bx.addEventListener('click', closeModal);
    foot.push(bc, bd, bx);
    openModal(hist ? 'Informe de la corrida' : 'Informe final', body, { foot });
  }

  // ---------------------------------------------------------------- CSV
  function exportCsv() {
    const out = [['dispositivo', 'cuenta', 'estado', 'detalle']];
    for (const dev of S.configured) {
      const no = String(dev.no);
      for (const name of (S.accountsByDevice.get(no) || [])) {
        const r = S.accountResults.get(no + '|' + name);
        out.push([no, name, r ? r.status : 'pendiente', r ? r.detail : '']);
      }
    }
    const csv = out.map(r => r.map(v => '"' + String(v).replace(/"/g, '""') + '"').join(',')).join('\r\n');
    const blob = new Blob(['\ufeff' + csv], { type: 'text/csv;charset=utf-8' });
    const a = h('a'); a.href = URL.createObjectURL(blob); a.download = 'control-x-facebook.csv'; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  // ---------------------------------------------------------------- notificaciones
  async function requestNotify() {
    try { if ('Notification' in window && Notification.permission === 'default') await Notification.requestPermission(); } catch (e) {}
  }
  function notifyDone() {
    const c = S.lastCounts;
    try {
      if ('Notification' in window && Notification.permission === 'granted') {
        new Notification('Control X · Facebook', { body: c.ok + ' OK, ' + c.already + ' ya tenían, ' + c.skip + ' omitidas, ' + c.fail + ' fallos' });
      }
    } catch (e) {}
    document.title = 'Control X — Facebook';
  }

  // ---------------------------------------------------------------- vista previa
  let resolveTimer = null;
  function scheduleResolve() {
    if (resolveTimer) clearTimeout(resolveTimer);
    const url = UI.postUrl.value.trim();
    if (!FB_URL_RE.test(url)) { UI.fbPreview.textContent = ''; return; }
    resolveTimer = setTimeout(() => resolvePreview(url), 700);
  }
  async function resolvePreview(url) {
    UI.fbPreview.textContent = 'Leyendo publicación…';
    try {
      const r = await fetch('/api/fb/resolve?url=' + encodeURIComponent(url));
      const j = await r.json();
      if (!j.ok) throw new Error(j.error || 'No se pudo');
      clear(UI.fbPreview);
      if (j.author) UI.fbPreview.appendChild(h('b', null, j.author));
      if (j.text) UI.fbPreview.appendChild(h('div', 'fb-text', j.text));
      if (!j.author && !j.text) UI.fbPreview.textContent = 'Publicación lista para abrir.';
    } catch (e) {
      UI.fbPreview.textContent = 'No se pudo leer la vista previa; se intentará al iniciar.';
    }
  }

  // ---------------------------------------------------------------- acciones
  function selectAll() { S.configured.forEach(d => S.selected.add(d.deviceId)); saveSelection(); renderDevices(); }
  function selectNone() { S.selected.clear(); saveSelection(); renderDevices(); }
  function openHelp() {
    const body = h('div', 'shortcuts');
    for (const [k, t] of [
      ['Enter', 'Iniciar la corrida'],
      ['Esc', 'Cerrar ventana o detener'],
      ['1 / 2 / 3', 'Velocidad rápida, normal o prudente'],
      ['?', 'Esta ayuda']
    ]) {
      const row = h('div', 'shortcut');
      row.append(h('kbd', null, k), h('span', null, t));
      body.appendChild(row);
    }
    openModal('Atajos de teclado', body);
  }

  // ---------------------------------------------------------------- carga
  function applyPrefs() {
    setTheme(store.get('theme', 'dark'));
    setDensity(store.get('density', 'comfortable'));
    setSpeed(store.get('fb.speed', 'normal'));
    setReaction(store.get('fb.reaction', 'like'));
    const url = store.get('fb.url', '');
    if (url) UI.postUrl.value = url;
  }
  async function loadDevices() {
    clear(UI.devices);
    for (let i = 0; i < 4; i++) UI.devices.appendChild(h('div', 'skeleton'));
    try {
      const r = await fetch('/api/devices', { cache: 'no-store' });
      const j = await r.json();
      if (!j.ok) throw new Error(j.error || 'Error');
      S.configured = (j.devices || []).filter(d => d.configured === true && d.config && d.config.platform === 'facebook');
      S.devicesById = new Map(S.configured.map(d => [d.deviceId, d]));
      setConnected(true);
      if (!S.selectionInitialized) {
        const stored = store.get('fb.selected', null);
        if (Array.isArray(stored)) stored.forEach(id => { if (S.devicesById.has(id)) S.selected.add(id); });
        else S.configured.forEach(d => S.selected.add(d.deviceId));
        S.selectionInitialized = true;
      }
      renderDevices();
      if (S.lastStatus) applyStatus(S.lastStatus);
      renderButton();
      log('Equipos Facebook: ' + (S.configured.length ? S.configured.map(d => '#' + d.no).join(', ') : 'ninguno'), 'info');
    } catch (e) {
      setConnected(false);
      S.configured = [];
      clear(UI.devices);
      UI.devEmpty.hidden = false;
      UI.devEmptyText.textContent = 'No se pudo conectar con el puente. ¿Está abierto?';
      renderButton();
      setHint('No se pudo conectar con el puente. ¿Está abierto?', 'err');
      setTimeout(loadDevices, 5000);
    }
  }
  function applyStatus(s) {
    if (!s || !s.running) { S.lastStatus = s || null; return; }
    S.lastStatus = s;
    S.paused = !!s.paused;
    setBusy(true);
    updatePauseUI();
    showRunbar();
    setProgress(s.done, s.total);
    (s.current || []).forEach(c => setDeviceState(c.deviceId, c.state, c.msg));
  }

  // ---------------------------------------------------------------- eventos
  function bindEvents() {
    UI.btnRun.addEventListener('click', () => S.running ? stop() : start());
    document.querySelectorAll('.speed-btn').forEach(b => b.addEventListener('click', () => setSpeed(b.dataset.speed)));
    document.querySelectorAll('.reaction-btn').forEach(b => b.addEventListener('click', () => setReaction(b.dataset.reaction)));
    UI.selAll.addEventListener('click', selectAll);
    UI.selNone.addEventListener('click', selectNone);
    UI.retryBtn.addEventListener('click', retryFailures);
    UI.reportBtn.addEventListener('click', () => openReport());
    UI.csvBtn.addEventListener('click', exportCsv);
    UI.btnPause.addEventListener('click', togglePause);
    UI.btnStopSmall.addEventListener('click', stop);
    UI.btnTheme.addEventListener('click', cycleTheme);
    UI.btnDensity.addEventListener('click', cycleDensity);
    UI.btnHelp.addEventListener('click', openHelp);
    UI.devSearch.addEventListener('input', applyFilters);
    UI.devStatusFilter.addEventListener('change', applyFilters);
    UI.logLevel.addEventListener('change', applyLogFilter);
    UI.logSearch.addEventListener('input', applyLogFilter);
    UI.logPause.addEventListener('change', () => { S.logPaused = UI.logPause.checked; });
    UI.btnLogCopy.addEventListener('click', () => copyText(logText()).then(() => toast('Registro copiado', 'ok')));
    UI.btnLogDownload.addEventListener('click', () => downloadText('control-x-facebook-registro.txt', logText()));
    UI.modalClose.addEventListener('click', closeModal);
    UI.overlay.addEventListener('click', e => { if (e.target === UI.overlay) closeModal(); });
    UI.btnHistoryClear.addEventListener('click', async () => {
      if (!confirm('¿Borrar todo el historial?')) return;
      try { await fetch('/api/history', { method: 'DELETE' }); S.history = []; renderHistory(); toast('Historial borrado', 'ok'); }
      catch (e) { toast('No se pudo borrar: ' + e.message, 'err'); }
    });
    UI.postUrl.addEventListener('input', () => {
      UI.postUrl.classList.remove('invalid');
      if (!S.running) setHint('');
      renderButton();
      scheduleResolve();
    });
    UI.postUrl.addEventListener('blur', () => {
      if (FB_URL_RE.test(UI.postUrl.value.trim())) store.set('fb.url', UI.postUrl.value.trim());
      else if (UI.postUrl.value.trim()) {
        UI.postUrl.classList.add('invalid');
        setHint('Ese enlace no parece una publicación de Facebook.', 'err');
      }
    });
    UI.postUrl.addEventListener('keydown', e => { if (e.key === 'Enter' && !S.running) start(); });
    document.addEventListener('keydown', e => {
      const tag = (document.activeElement && document.activeElement.tagName) || '';
      const typing = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
      if (e.key === 'Escape') {
        if (!UI.overlay.hidden) { closeModal(); return; }
        if (S.running) { stop(); return; }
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
        recount();
        setProgress(0, m.total || S.configured.length);
        setRunLabel('Dando reacción · ' + REACTIONS[S.lastReaction].name);
        setBusy(true);
        showRunbar();
      } else if (m.type === 'progress') {
        setProgress(m.done, m.total);
        setHint((S.lastPostUrl ? 'Facebook · ' : '') + m.done + '/' + m.total);
        recount();
      } else if (m.type === 'paused') {
        S.paused = !!m.paused;
        updatePauseUI();
      } else if (m.type === 'done') {
        recount();
        if (m.stopped) { S.queueStopped = true; finalize(); }
        else finalize();
      }
    });
    es.addEventListener('open', () => setConnected(true));
    es.addEventListener('error', () => setConnected(false));
  }

  function init() {
    applyPrefs();
    bindEvents();
    bindSSE();
    drawDonut();
    drawSpark();
    fetch('/api/health').then(r => r.json()).then(h => {
      if (!h.ok) throw new Error('puente');
      setConnected(true);
      if (h.role === 'facebook' && UI.btnXPanel) UI.btnXPanel.hidden = true;
      if (h.paused) { S.paused = true; updatePauseUI(); }
    }).catch(() => setConnected(false));
    fetch('/api/status').then(r => r.json()).then(s => { S.lastStatus = s; applyStatus(s); }).catch(() => {});
    fetch('/api/log?since=0').then(r => r.json()).then(j => {
      S.replaying = true;
      (j.entries || []).forEach(e => { if (e.platform === 'facebook') parseAccountEvent(e); });
      S.replaying = false;
    }).catch(() => { S.replaying = false; });
    loadHistory();
    loadDevices();
    setInterval(loadHistory, 60000);
  }

  init();
})();
