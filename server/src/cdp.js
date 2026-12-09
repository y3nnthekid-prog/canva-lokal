// Klien Chrome DevTools Protocol minimal (tanpa dependensi, Node 22+ punya WebSocket global).
// Dipakai untuk: menemukan tab editor Canva, menemukan iframe app jembatan, mengevaluasi
// kode di dalamnya, menangkap layar, dan klik/ketik UI.

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export class CdpSession {
  constructor(wsUrl) {
    this.wsUrl = wsUrl;
    this.id = 0;
    this.pending = new Map();
    this.listeners = new Set();
  }

  async open() {
    this.ws = new WebSocket(this.wsUrl);
    await new Promise((ok, fail) => {
      this.ws.addEventListener('open', ok, { once: true });
      this.ws.addEventListener('error', () => fail(new Error('Gagal tersambung ke ' + this.wsUrl)), { once: true });
    });
    this.ws.addEventListener('message', (ev) => {
      const m = JSON.parse(ev.data);
      if (m.id && this.pending.has(m.id)) {
        const { ok, fail } = this.pending.get(m.id);
        this.pending.delete(m.id);
        m.error ? fail(new Error(`${m.error.message}${m.error.data ? ' ' + m.error.data : ''}`)) : ok(m.result);
      } else if (m.method) {
        for (const l of this.listeners) l(m);
      }
    });
    this.ws.addEventListener('close', () => {
      for (const { fail } of this.pending.values()) fail(new Error('Sambungan CDP tertutup'));
      this.pending.clear();
      this.closed = true;
    });
    return this;
  }

  send(method, params = {}, sessionId, timeoutMs = 60000) {
    const id = ++this.id;
    const msg = { id, method, params };
    if (sessionId) msg.sessionId = sessionId;
    return new Promise((ok, fail) => {
      const t = setTimeout(() => {
        this.pending.delete(id);
        fail(new Error(`CDP ${method} timeout ${timeoutMs} ms`));
      }, timeoutMs);
      this.pending.set(id, { ok: (v) => { clearTimeout(t); ok(v); }, fail: (e) => { clearTimeout(t); fail(e); } });
      this.ws.send(JSON.stringify(msg));
    });
  }

  on(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  close() { try { this.ws.close(); } catch {} }
}

export async function versi(port) {
  const r = await fetch(`http://127.0.0.1:${port}/json/version`);
  return r.json();
}

export async function daftarTarget(port) {
  const r = await fetch(`http://127.0.0.1:${port}/json/list`);
  return r.json();
}

export async function portHidup(port) {
  try { await versi(port); return true; } catch { return false; }
}

// Evaluasi ekspresi di sebuah target (halaman atau iframe) dan kembalikan nilainya.
export async function evaluasi(sesi, expression, { sessionId, contextId, awaitPromise = true, timeoutMs = 60000 } = {}) {
  const params = { expression, awaitPromise, returnByValue: true, userGesture: true };
  if (contextId) params.contextId = contextId;
  const r = await sesi.send('Runtime.evaluate', params, sessionId, timeoutMs);
  if (r.exceptionDetails) {
    const d = r.exceptionDetails;
    const pesan = d.exception?.description || d.exception?.value || d.text || 'galat tanpa pesan';
    // buang baris jejak "at https://..." (URL bundel bertanda tangan sangat panjang)
    const baris = String(pesan).split('\n').filter((l) => !/^\s+at\s/.test(l));
    throw new Error(baris.slice(0, 4).join('\n').replace(/^Error:\s*/, ''));
  }
  return r.result?.value;
}

export { sleep };
