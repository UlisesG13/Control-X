'use strict';

// Cliente mínimo de CXT Group Control (ws://127.0.0.1:22223).

class Wsapi {
  constructor(url) {
    this.url = url;
    this.ws = null;
    this.queue = [];
    this.busy = false;
    this.lastError = null;
  }

  async ensure() {
    if (this.ws && this.ws.readyState === 1) return;
    const ws = new WebSocket(this.url);
    await new Promise((resolve, reject) => {
      const t = setTimeout(() => { try { ws.close(); } catch (e) {} reject(new Error('WSAPI no responde (¿CXT Group Control cerrado?)')); }, 6000);
      ws.addEventListener('open', () => { clearTimeout(t); resolve(); }, { once: true });
      ws.addEventListener('error', () => { clearTimeout(t); reject(new Error('No se pudo conectar a ' + this.url)); }, { once: true });
    });
    this.ws = ws;
    ws.addEventListener('close', () => { if (this.ws === ws) this.ws = null; });
  }

  call(action, comm) {
    return new Promise((resolve, reject) => {
      this.queue.push({ action, comm, resolve, reject });
      this.pump();
    });
  }

  pump() {
    if (this.busy || !this.queue.length) return;
    const job = this.queue.shift();
    this.busy = true;

    const finish = (err, value) => {
      this.busy = false;
      clearTimeout(timer);
      if (err) job.reject(err); else job.resolve(value);
      setImmediate(() => this.pump());
    };

    const timer = setTimeout(() => finish(new Error('Timeout WSAPI: ' + job.action)), 20000);

    this.ensure().then(() => {
      const onMsg = ev => {
        let o;
        try { o = JSON.parse(String(ev.data)); } catch (e) { return; }
        this.ws.removeEventListener('message', onMsg);
        if (o.StatusCode === 200) finish(null, o.result);
        else finish(new Error('WSAPI ' + o.StatusCode + ': ' + String(o.result).slice(0, 300)));
      };
      this.ws.addEventListener('message', onMsg);
      this.ws.send(JSON.stringify({ action: job.action, comm: job.comm || {} }));
    }).catch(e => finish(e));
  }

  async devices() {
    const raw = await this.call('list', {});
    const arr = typeof raw === 'string' ? JSON.parse(raw) : raw;
    return arr
      .map(d => ({ deviceId: d.deviceId, no: d.no, name: d.name || '', isCloud: !!d.isCloud, isOtg: !!d.isOtg }))
      .sort((a, b) => (a.no || 9999) - (b.no || 9999));
  }
}

module.exports = { Wsapi };
