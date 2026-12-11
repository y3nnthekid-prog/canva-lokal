// Pengelola koneksi ke editor Canva lewat CDP + app jembatan.
import { spawn, execSync } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { pulihkanJendela } from './jendela.js';
import { CdpSession, daftarTarget, evaluasi, portHidup, sleep } from './cdp.js';

const POLA_APP = /canva-apps\.com\/_sat\/app-sandbox\//;
const POLA_DESAIN = /canva\.com\/design\/([A-Za-z0-9_-]+)/;

export const lokasi = {
  desktop: process.env.CANVA_DESKTOP_EXE || join(process.env.LOCALAPPDATA || '', 'Programs', 'Canva', 'Canva.exe'),
  brave: process.env.CANVA_BRAVE_EXE || ['C:/Program Files/BraveSoftware/Brave-Browser/Application/brave.exe', join(process.env.LOCALAPPDATA || '', 'BraveSoftware/Brave-Browser/Application/brave.exe')].find(existsSync),
  profilBrave: process.env.CANVA_LOKAL_PROFIL || join(homedir(), '.canva-lokal', 'brave-profil'),
};

function prosesJalan(nama) {
  try { return execSync(`tasklist /FI "IMAGENAME eq ${nama}" /NH`, { encoding: 'utf8' }).toLowerCase().includes(nama.toLowerCase()); }
  catch { return false; }
}

export const flagCanva = (port) => [
  `--remote-debugging-port=${port}`, // tanpa --remote-allow-origins: halaman web tidak boleh menyambung ke port ini
  '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows',
];

export async function luncurkan({ target = 'desktop', port = 9340, paksaTutup = false } = {}) {
  if (await portHidup(port)) return { status: 'sudah jalan', port };
  if (target === 'desktop') {
    if (!existsSync(lokasi.desktop)) throw new Error(`Canva desktop tidak ditemukan di ${lokasi.desktop} (atur CANVA_DESKTOP_EXE)`);
    if (prosesJalan('Canva.exe')) {
      if (!paksaTutup) throw new Error('Canva desktop sedang berjalan tanpa port debugging. Flag hanya berlaku bila SEMUA proses Canva ditutup dulu. Tutup Canva sendiri, atau panggil lagi dengan paksa_tutup: true (Canva menyimpan otomatis ke cloud).');
      execSync('taskkill /IM Canva.exe /F', { stdio: 'ignore' });
      await sleep(2500);
    }
    spawn(lokasi.desktop, flagCanva(port), { detached: true, stdio: 'ignore' }).unref();
  } else if (target === 'brave') {
    if (!lokasi.brave) throw new Error('Brave tidak ditemukan (atur CANVA_BRAVE_EXE)');
    mkdirSync(lokasi.profilBrave, { recursive: true });
    // Chromium 136+ melarang debugging di profil bawaan, jadi Brave memakai profil khusus.
    spawn(lokasi.brave, [`--remote-debugging-port=${port}`, `--user-data-dir=${lokasi.profilBrave}`, '--no-first-run', 'https://www.canva.com/'], { detached: true, stdio: 'ignore' }).unref();
  } else throw new Error('target harus "desktop" atau "brave"');
  for (let i = 0; i < 60; i++) {
    if (await portHidup(port)) return { status: 'diluncurkan', target, port, catatan: target === 'brave' ? 'Profil Brave khusus: login Canva sekali di jendela ini bila belum.' : undefined };
    await sleep(500);
  }
  throw new Error(`Port ${port} tidak terbuka setelah peluncuran ${target}`);
}

export class Koneksi {
  constructor({ port = Number(process.env.CANVA_LOKAL_PORT || 9340) } = {}) {
    this.port = port;
    this.sesi = null; // CdpSession tab editor
    this.tabId = null;
    this.anak = new Map(); // targetId -> { sessionId, url, type }
    this.frame = null; // cache frame jembatan { sessionId, versi }
  }

  async pastikanPort() {
    if (!(await portHidup(this.port))) {
      throw new Error(`Tidak ada Canva dengan port debugging ${this.port}. Jalankan canva_luncurkan (desktop/brave) dulu.`);
    }
  }

  async daftarTab() {
    await this.pastikanPort();
    // hanya halaman web canva.com (aplikasi desktop juga punya halaman file:// internal)
    return (await daftarTarget(this.port)).filter((t) => t.type === 'page' && /^https:\/\/(www\.)?canva\.com\//.test(t.url) && !/_desktop-background-service/.test(t.url));
  }

  // Sambungkan ke tab editor (desain tertentu bila designId diberikan).
  async tab(designId) {
    const tabs = await this.daftarTab();
    let t = tabs.find((x) => POLA_DESAIN.test(x.url) && (!designId || x.url.includes(designId)));
    if (!t) {
      if (designId) throw new Error(`Desain ${designId} tidak terbuka. Pakai canva_buka_desain.`);
      throw new Error('Tidak ada tab editor desain yang terbuka. Pakai canva_buka_desain atau buka desain di Canva.');
    }
    if (this.sesi && this.tabId === t.id && !this.sesi.closed) return this.sesi;
    this.tutup();
    const s = await new CdpSession(t.webSocketDebuggerUrl).open();
    this.sesi = s;
    this.tabId = t.id;
    this.anak.clear();
    s.on((m) => {
      if (m.method === 'Target.attachedToTarget') this.anak.set(m.params.targetInfo.targetId, { sessionId: m.params.sessionId, url: m.params.targetInfo.url, type: m.params.targetInfo.type });
      else if (m.method === 'Target.detachedFromTarget') { for (const [k, v] of this.anak) if (v.sessionId === m.params.sessionId) this.anak.delete(k); }
      else if (m.method === 'Target.targetInfoChanged') { const a = this.anak.get(m.params.targetInfo.targetId); if (a) a.url = m.params.targetInfo.url; }
    });
    await s.send('Target.setDiscoverTargets', { discover: true });
    await s.send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: false, flatten: true });
    await s.send('Page.enable');
    // Jendela yang diminimalkan/tertutup jendela lain membuat Chromium menghentikan render (rAF macet,
    // timer dilambatkan), sehingga kanvas virtual tidak memuat halaman tujuan. Emulasi fokus menjaganya aktif.
    await s.send('Emulation.setFocusEmulationEnabled', { enabled: true }).catch(() => {});
    await s.send('Page.setWebLifecycleState', { state: 'active' }).catch(() => {});
    await sleep(600);
    return s;
  }

  tutup() {
    try { this.sesi?.close(); } catch {}
    this.sesi = null;
    this.tabId = null;
    this.frame = null;
  }

  infoDesain() {
    return this.sesi && this.tabId ? this.tabId : null;
  }

  // Cari frame app yang memasang __canvaLokal.
  async frameApp() {
    const s = this.sesi;
    for (const [, a] of this.anak) {
      if (a.type !== 'iframe' || !POLA_APP.test(a.url)) continue;
      try {
        const v = await evaluasi(s, 'window.__canvaLokal ? window.__canvaLokal.versi : null', { sessionId: a.sessionId, timeoutMs: 4000 });
        if (v) return { sessionId: a.sessionId, versi: v };
      } catch { /* frame sedang dimuat */ }
    }
    return null;
  }

  // Pastikan app jembatan terbuka di editor; buka panel lewat rel kiri bila perlu.
  async jembatan(designId, { bukaOtomatis = true, tungguMs = 30000 } = {}) {
    // jalur cepat: sesi dan frame terakhir masih hidup, tanpa /json/list dan evaluasi tambahan
    if (this.frame && this.sesi && !this.sesi.closed && !designId && [...this.anak.values()].some((a) => a.sessionId === this.frame.sessionId)) return this.frame;
    await this.tab(designId);
    let f = await this.frameApp();
    if (f) return (this.frame = f);
    const batas = Date.now() + tungguMs;
    let galatBuka = null;
    let cobaBuka = 0;
    while (Date.now() < batas) {
      // editor yang baru dimuat belum merender rel kiri: coba buka panel berkala, bukan sekali
      if (cobaBuka % 5 === 4) {
        // auto-attach kadang melewatkan iframe app yang lahir setelah muat ulang: sambung ulang
        this.tutup();
        await this.tab(designId);
      }
      if (bukaOtomatis && cobaBuka % 5 === 0) {
        try { await this.bukaPanelApp(); galatBuka = null; } catch (e) { galatBuka = e; }
      }
      cobaBuka++;
      await sleep(800);
      f = await this.frameApp();
      if (f) return (this.frame = f);
    }
    throw new Error(`App jembatan tidak aktif di editor${galatBuka ? ': ' + galatBuka.message : '.'} Bila app baru pertama dipakai di akun ini, buka URL pratinjau sekali dan tekan Open.`);
  }

  // Muat ulang editor (mis. setelah bundel app diunggah ulang) lalu buka lagi jembatan.
  async muatUlang() {
    const s = await this.tab();
    const id = (await this.daftarTab()).find((t) => t.id === this.tabId)?.url.match(POLA_DESAIN)?.[1];
    const dimuat = new Promise((ok) => { s.on((m) => { if (m.method === 'Page.loadEventFired') ok(); }); setTimeout(ok, 20000); });
    await s.send('Page.reload', { ignoreCache: true });
    await dimuat;
    this.tutup();
    return this.jembatan(id, { tungguMs: 45000 });
  }

  // Buka panel app jembatan. App pengembangan TIDAK muncul di "Your apps"; setelah pernah dibuka
  // lewat pratinjau, Canva menyematkannya di rel kiri (sering di luar layar, rel bisa digulir).
  async bukaPanelApp() {
    const nama = process.env.CANVA_LOKAL_APP_NAMA || 'canva-lokal-bridge';
    // Tombol rel berupa role=tab dengan aria-selected: klik hanya bila belum terpilih, supaya
    // percobaan berulang tidak menutup panel yang sedang memuat. Klik DOM tidak bergantung koordinat.
    const status = await this.evalUtama(`(() => {
      const el = [...document.querySelectorAll('button')].find((b) => [b.getAttribute('aria-label'), b.innerText].some((t) => (t || '').replace(/\\s+/g, ' ').trim() === ${JSON.stringify(nama)}));
      if (!el) return null;
      el.scrollIntoView({ block: 'center', behavior: 'instant' });
      if (el.getAttribute('aria-selected') === 'true') return 'sudah terbuka';
      el.click();
      return 'diklik';
    })()`);
    if (status) return status;
    throw new Error(`Tombol app "${nama}" tidak ada di rel kiri. Buka app sekali lewat URL pratinjau (canva apps preview --source bundle) atau Apps > cari "${nama}".`);
  }

  // Panggil fungsi jembatan: nama = 'jalankan' | 'baca' | ..., args = array argumen JSON-able.
  // Evaluasi di frame jembatan; bila frame/sesi cache sudah mati, sambung ulang sekali.
  async diFrame(expr, { designId, timeoutMs }) {
    for (let coba = 0; ; coba++) {
      const f = await this.jembatan(designId);
      try {
        return await evaluasi(this.sesi, expr, { sessionId: f.sessionId, timeoutMs });
      } catch (e) {
        const mati = /Session with given id not found|Cannot find context|No target with given id|WebSocket is not open/i.test(e.message);
        if (!mati || coba > 0) throw e;
        this.tutup();
      }
    }
  }

  // Panggil fungsi jembatan: nama = 'jalankan' | 'baca' | ..., args = array argumen JSON-able.
  async panggil(nama, args = [], { designId, timeoutMs = 120000 } = {}) {
    const expr = `(async () => { const j = window.__canvaLokal; if (typeof j[${JSON.stringify(nama)}] !== 'function') throw new Error('fungsi jembatan tidak ada: ${nama} (versi ' + j.versi + ')'); return await j[${JSON.stringify(nama)}](...${JSON.stringify(args)}); })()`;
    if (/^jalankan/.test(nama)) { await this.jembatan(designId); await this.siapkanKanvas({ gulir: false }); }
    // pengulangan saat sesi terkunci/batas laju ada di jembatan (bukaSesi), bukan di sini
    return this.diFrame(expr, { designId, timeoutMs });
  }

  // Kode bebas di frame app. Tersedia: j (= window.__canvaLokal), sdk (= j.sdk), args.
  async eksekusi(kode, args = {}, { designId, timeoutMs = 120000 } = {}) {
    const expr = `(async () => { const j = window.__canvaLokal, sdk = j.sdk, args = ${JSON.stringify(args)};\n${kode}\n})()`;
    return this.diFrame(expr, { designId, timeoutMs });
  }

  // ------------------------------------------------------------ halaman lewat UI editor
  // Pastikan kanvas bisa dipakai untuk kerja UI: jendela tidak diminimalkan, dan mode gulir aktif
  // (mode thumbnail "Pages", yang juga menyala sendiri saat jendela mengecil, tanpa tombol duplikat).
  async siapkanKanvas({ gulir = true } = {}) {
    if ((await this.evalUtama('innerWidth')) < 500) {
      await pulihkanJendela();
      for (let i = 0; i < 20 && (await this.evalUtama('innerWidth')) < 500; i++) await sleep(150);
      if ((await this.evalUtama('innerWidth')) < 500) throw new Error('Jendela Canva terlalu kecil atau diminimalkan; buka jendelanya lalu ulangi');
      await sleep(500);
    }
    if (!gulir) return;
    // tombol "Pages" di kanan bawah: aria-expanded=true berarti mode thumbnail sedang aktif
    const thumbnail = () => this.evalUtama(`[...document.querySelectorAll('button')].some((b) => (b.getAttribute('aria-label') || b.innerText || '').trim() === 'Pages' && b.getAttribute('aria-expanded') === 'true')`);
    const adaTombol = () => this.evalUtama(`document.querySelectorAll('button[aria-label="Duplicate page"]').length > 0`);
    if (!(await thumbnail()) && (await adaTombol())) return;
    if (await thumbnail()) await this.evalUtama(`[...document.querySelectorAll('button')].find((b) => (b.getAttribute('aria-label') || b.innerText || '').trim() === 'Pages')?.click()`);
    for (let i = 0; i < 20; i++) { await sleep(150); if (!(await thumbnail()) && (await adaTombol())) return; }
    throw new Error('Mode gulir halaman tidak bisa diaktifkan (tombol "Pages" di kanan bawah editor)');
  }

  // Zoom kanvas agar halaman cukup besar untuk diukur dan dipotret (tombol duplikat, ukuran huruf).
  async aturZoom(n, total, { min = 320, maks = 900 } = {}) {
    for (let i = 0; i < 10; i++) {
      const pos = await this.gulirKeHalaman(n, total);
      if (!pos) return null;
      const arah = pos.w < min ? 'Control+=' : pos.w > maks ? 'Control+-' : null;
      if (!arah) return pos;
      // fokus ke latar kanvas (pojok kiri bawah area kanvas) supaya pintasan zoom diterima editor
      const t = await this.evalUtama(`(() => { const k = [...document.querySelectorAll('*')].filter((e) => e.scrollHeight > e.clientHeight + 500 && /auto|scroll/.test(getComputedStyle(e).overflowY)).sort((a, b) => b.scrollHeight - a.scrollHeight)[0]; const r = k.getBoundingClientRect(); return { x: Math.round(r.left + 12), y: Math.round(r.bottom - 60) }; })()`);
      await this.klikTitik(t.x, t.y);
      await this.uiTombol(arah);
      await sleep(450);
    }
    return this.gulirKeHalaman(n, total);
  }

  // Gulir kanvas ke halaman n (kanvas memuat halaman secara virtual: hanya sekitar layar yang ada
  // di DOM). Kembalikan kotak halaman dan posisi tombol "Duplicate page" pada barisnya.
  async gulirKeHalaman(n, total) {
    return this.evalUtama(`(async (n, total) => {
      const tidur = (ms) => new Promise((r) => setTimeout(r, ms));
      const kont = [...document.querySelectorAll('*')].filter((e) => e.scrollHeight > e.clientHeight + 500 && /auto|scroll/.test(getComputedStyle(e).overflowY)).sort((a, b) => b.scrollHeight - a.scrollHeight)[0];
      if (!kont) return null;
      const penanda = () => [...document.querySelectorAll('[aria-label]')].map((e) => ({ e, m: (e.getAttribute('aria-label') || '').match(/^Page (\\d+)(?:,|$)/) })).filter((x) => x.m).map((x) => ({ e: x.e, n: +x.m[1] }));
      const cari = () => penanda().find((x) => x.n === n)?.e;
      let m = cari();
      for (let i = 0; i < 12 && !m; i++) {
        // hitung dari posisi nyata penanda terdekat (penanda bisa berada jauh di luar layar)
        const ada = penanda().sort((a, b) => Math.abs(a.n - n) - Math.abs(b.n - n));
        const y = (x) => x.e.getBoundingClientRect().top;
        if (ada.length >= 2) {
          const jarak = Math.abs((y(ada[0]) - y(ada[1])) / (ada[0].n - ada[1].n || 1));
          kont.scrollTop += y(ada[0]) + (n - ada[0].n) * jarak - 150;
        } else kont.scrollTop = (kont.scrollHeight - kont.clientHeight) * (n - 1) / Math.max(1, total - 1);
        await tidur(350);
        m = cari();
      }
      if (!m) return null;
      // penanda "Page N" hanya titik 2 px; kotak halaman = leluhur pertama yang lebar
      const kotak = () => { let e = m; while (e && e.getBoundingClientRect().width < 8) e = e.parentElement; return e; };
      kotak().scrollIntoView({ block: 'start', behavior: 'instant' });
      // bilah alat mengambang (Edit, Animate, Position) menutupi ~50 px atas kanvas
      kont.scrollTop -= 110;
      await tidur(220);
      const r = kotak().getBoundingClientRect();
      // tombol "Duplicate page" ada di baris kendali tepat di atas kotak halaman
      const btn = [...document.querySelectorAll('button[aria-label="Duplicate page"]')].find((b) => { const q = b.getBoundingClientRect(); const c = q.top + q.height / 2; return c > r.top - 50 && c < r.top + 2; });
      let dup = null;
      if (btn) {
        const q = btn.getBoundingClientRect();
        dup = { x: Math.round(q.left + q.width / 2), y: Math.round(q.top + q.height / 2) };
        const atas = document.elementFromPoint(dup.x, dup.y);
        if (!atas || !btn.contains(atas)) dup.tertutup = true;
      }
      return { x: r.left, y: r.top, w: r.width, h: r.height, dup };
    })(${Number(n)}, ${Number(total)})`, 30000);
  }

  // Klik tombol "Duplicate page" milik halaman n lewat DOM (tanpa koordinat: tetap jalan walau
  // tombol di luar layar atau tertutup bilah alat). false bila halaman n belum dimuat kanvas.
  async klikDuplikat(n) {
    return this.evalUtama(`((n) => {
      for (const e of document.querySelectorAll('[aria-label]')) {
        const m = (e.getAttribute('aria-label') || '').match(/^Page (\\d+)(?:,|$)/);
        if (!m || +m[1] !== n) continue;
        let k = e; while (k && k.getBoundingClientRect().width < 8) k = k.parentElement;
        const atas = k?.getBoundingClientRect().top;
        const btn = [...document.querySelectorAll('button[aria-label="Duplicate page"]')].find((b) => { const q = b.getBoundingClientRect(); const c = q.top + q.height / 2; return c > atas - 50 && c < atas + 2; });
        if (btn) { btn.click(); return true; }
      }
      return false;
    })(${Number(n)})`);
  }

  // Gandakan halaman n sebanyak jumlah kali; salinan diletakkan tepat setelahnya.
  async duplikatHalaman(n, jumlah = 1) {
    let total = await this.panggil('jumlahHalaman');
    if (n < 1 || n > total) throw new Error(`Halaman ${n} tidak ada (jumlah ${total})`);
    const awal = total;
    await this.siapkanKanvas();
    for (let i = 0; i < jumlah; i++) {
      let klik = false;
      for (let coba = 0; coba < 4 && !klik; coba++) {
        klik = await this.klikDuplikat(n);
        if (!klik) await this.gulirKeHalaman(n, total);
      }
      if (!klik) throw new Error(`Tombol duplikat halaman ${n} tidak ditemukan (sudah ${total - awal} dari ${jumlah})`);
      // satu klik = satu salinan; jangan klik ulang saat menunggu agar tidak kelebihan
      const batas = Date.now() + 15000;
      let c = total;
      while (c <= total && Date.now() < batas) { await sleep(60); c = await this.panggil('jumlahHalaman'); }
      if (c <= total) throw new Error(`Halaman ${n} tidak bertambah setelah diklik (sudah ${total - awal} dari ${jumlah})`);
      total = c;
    }
    return { halaman_baru: Array.from({ length: jumlah }, (_, i) => n + 1 + i), jumlah_halaman: total };
  }

  // Pas teks berbasis ukuran nyata: gulir ke tiap halaman, ukur lebar huruf yang tergambar di
  // DOM editor (bukan lebar kotak teks), kecilkan huruf seperlunya, tengahkan ulang, ukur lagi.
  async pasTeksNyata(daftar) {
    if (!daftar?.length) return { diperiksa: 0, diperkecil: [] };
    const semulaDaftar = daftar;
    const total = await this.panggil('jumlahHalaman');
    const diperkecil = new Map(); const st = new Map(); // per teks: lo = ukuran muat terbesar, hi = ukuran meluap terkecil
    const cari = (el, jalur) => { const [a, b] = String(jalur).split('.'); const x = el.find((e) => e.i === a); return b === undefined ? x : x?.isi?.find((e) => e.i === jalur); };
    for (let putaran = 0; putaran < 8; putaran++) {
      const ubah = {};
      const nomor = [...new Set(daftar.map((d) => d.nomor))].sort((a, b) => a - b);
      // satu sesi baca untuk semua halaman (Canva membatasi 10 sesi per 10 detik)
      const semua = await this.panggil('baca', [nomor]);
      const halMap = new Map((Array.isArray(semua) ? semua : [semua]).map((h, i) => [nomor[i], h]));
      if (putaran === 0) { await this.siapkanKanvas(); await this.aturZoom(nomor[0], total); }
      for (const n of nomor) {
        const pos = await this.gulirKeHalaman(n, total);
        if (!pos) continue;
        await sleep(250);
        const hal = halMap.get(n);
        const lebarHal = hal.dimensi?.width || 1;
        const kotak = daftar.filter((d) => d.nomor === n).map((d) => ({ d, el: cari(hal.elemen, d.jalur) })).filter((x) => x.el?.text);
        const ukur = await this.evalUtama(`((P, K) => {
          const s = P.w / ${lebarHal}; const hasil = K.map(() => ({ w: 0, jumlah: 0, baris: 0 }));
          const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
          for (let t; (t = w.nextNode()); ) {
            if (!t.textContent.trim()) continue;
            const r = document.createRange(); r.selectNodeContents(t);
            for (const b of r.getClientRects()) {
              if (b.width < 0.5) continue;
              const cx = (b.left + b.width / 2 - P.x) / s, cy = (b.top + b.height / 2 - P.y) / s;
              K.forEach((k, i) => { if (cx >= k.l && cx <= k.l + k.w && cy >= k.t && cy <= k.t + k.h) { hasil[i].w = Math.max(hasil[i].w, b.width / s); hasil[i].jumlah += b.width / s; hasil[i].baris++; } });
            }
          }
          return hasil;
        })(${JSON.stringify(pos)}, ${JSON.stringify(kotak.map(({ el }) => ({ l: el.left, t: el.top, w: el.width, h: el.height })))})`);
        kotak.forEach(({ d, el }, i) => {
          const fs = el.text.regions?.[0]?.format?.fontSize; const u = ukur[i];
          if (!fs || !u.w) return;
          const kunci = `${n}/${d.jalur}`; const t = st.get(kunci) || {};
          // meluap: lebih lebar dari pil, atau terbungkus jadi lebih banyak baris dari semula
          const baris0 = d.fs ? Math.max(1, Math.round(d.h / (d.fs * 1.3))) : 1; // jumlah baris teks semula
          const meluap = u.w > d.batas * 1.01 || u.baris > baris0 || el.height > d.h * 1.25;
          if (meluap) t.hi = fs; else t.lo = fs;
          let baru = null;
          if (meluap) {
            // terbungkus: lebar satu baris kira-kira jumlah lebar semua baris
            const tebak = fs * (d.batas / (u.baris > 1 ? u.jumlah : u.w)) * 0.97;
            baru = t.lo !== undefined ? (t.lo + t.hi) / 2 : Math.min(tebak, fs * 0.95);
          } else if (t.hi !== undefined && t.hi - fs > Math.max(0.3, fs * 0.04)) baru = (fs + t.hi) / 2;
          st.set(kunci, t);
          if (baru === null) return;
          baru = Math.round(baru * 100) / 100;
          (ubah[n] = ubah[n] || []).push({ op: 'format_teks', target: d.jalur, paragraf: { fontSize: baru } });
          diperkecil.set(kunci, { halaman: n, teks: el.text.plain, dari: diperkecil.get(kunci)?.dari ?? fs, ke: baru });
        });
      }
      if (!Object.keys(ubah).length) break;
      await this.panggil('jalankanBanyak', [{ per_halaman: ubah }], { timeoutMs: 300000 });
      daftar = daftar.filter((d) => ubah[d.nomor]);
    }
    // langkah akhir: teks rata tengah yang diperkecil dikembalikan ke tengah pil/kotak asalnya
    const kecil = semulaDaftar.filter((d) => d.align === 'center' && diperkecil.has(`${d.nomor}/${d.jalur}`));
    if (kecil.length) {
      const nomor = [...new Set(kecil.map((d) => d.nomor))].sort((a, b) => a - b);
      const semua = await this.panggil('baca', [nomor]);
      const halMap = new Map((Array.isArray(semua) ? semua : [semua]).map((h, i) => [nomor[i], h]));
      const ubah = {};
      for (const d of kecil) {
        const el = cari(halMap.get(d.nomor)?.elemen || [], d.jalur);
        if (!el) continue;
        const set = { top: Math.round((d.top + (d.h - el.height) / 2) * 100) / 100 };
        if (d.wadahW && el.width < d.wadahW) set.left = Math.round((d.wadahL + (d.wadahW - el.width) / 2) * 100) / 100;
        if (Math.abs(set.top - el.top) > 0.3 || (set.left !== undefined && Math.abs(set.left - el.left) > 0.3)) (ubah[d.nomor] = ubah[d.nomor] || []).push({ op: 'ubah', target: d.jalur, set });
      }
      if (Object.keys(ubah).length) await this.panggil('jalankanBanyak', [{ per_halaman: ubah }], { timeoutMs: 300000 });
    }
    return { diperiksa: semulaDaftar.length, diperkecil: [...diperkecil.values()] };
  }

  // Pratinjau cepat: tangkapan kanvas editor per halaman (tanpa REST), disusun jadi satu lembar.
  async pratinjau(halaman, { lebar = 300, kolom } = {}) {
    await this.tangkapLayar({ kualitas: 10 }); // bila diminimalkan, pulihkan SEBELUM posisi halaman diukur
    const total = await this.panggil('jumlahHalaman');
    const meta = await this.panggil('daftarHalaman');
    await this.siapkanKanvas();
    await this.aturZoom(halaman[0], total, { min: 300, maks: Math.max(420, lebar * 1.3) });
    const dim = meta?.desain?.defaultPageDimensions || { width: 1, height: 1 };
    const gambar = [];
    for (const n of halaman) {
      const pos = await this.gulirKeHalaman(n, total);
      if (!pos) throw new Error(`Halaman ${n} tidak bisa ditampilkan`);
      if (pos.x < 0) throw new Error(`Halaman ${n} lebih lebar dari layar editor pada zoom ini; perkecil zoom atau pakai canva_ekspor`);
      const tinggi = pos.h || pos.w * (dim.height / dim.width);
      await sleep(120);
      const data = await this.tangkapLayar({ format: 'png', clip: { x: pos.x, y: pos.y, width: pos.w, height: tinggi, scale: lebar / pos.w } });
      gambar.push(data);
    }
    if (gambar.length === 1) return gambar[0];
    // susun lembar kontak di halaman editor (kanvas), tanpa dependensi
    const k = kolom || Math.min(4, gambar.length);
    return this.evalUtama(`(async (srcs, k) => {
      const img = await Promise.all(srcs.map((s) => new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = 'data:image/png;base64,' + s; })));
      const w = img[0].width, h = img[0].height, g = 12, b = Math.ceil(img.length / k);
      const c = document.createElement('canvas'); c.width = k * w + (k + 1) * g; c.height = b * h + (b + 1) * g;
      const x = c.getContext('2d'); x.fillStyle = '#ebebeb'; x.fillRect(0, 0, c.width, c.height);
      img.forEach((im, i) => x.drawImage(im, g + (i % k) * (w + g), g + Math.floor(i / k) * (h + g), w, h));
      return c.toDataURL('image/png').split(',')[1];
    })(${JSON.stringify(gambar)}, ${k})`, 60000);
  }

  // Kode di frame utama editor (DOM canva.com), untuk UI.
  async evalUtama(kode, timeoutMs = 30000) {
    await this.tab();
    return evaluasi(this.sesi, kode, { timeoutMs });
  }

  // idAtauUrl: ID "DAH...", URL editor, atau URL alih REST (/api/design/<token>/edit) bersama idDiketahui.
  async bukaDesain(idAtauUrl, idDiketahui) {
    const id = idDiketahui || (idAtauUrl.match(POLA_DESAIN) || [])[1] || idAtauUrl;
    const url = idAtauUrl.startsWith('http') ? idAtauUrl : `https://www.canva.com/design/${id}/edit`;
    const tabs = await this.daftarTab();
    const t = tabs.find((x) => x.url.includes(id)) || tabs.find((x) => POLA_DESAIN.test(x.url)) || tabs[0];
    if (!t) throw new Error('Tidak ada jendela Canva yang bisa dipakai');
    if (!t.url.includes(id)) {
      const s = await new CdpSession(t.webSocketDebuggerUrl).open();
      await s.send('Page.enable');
      await s.send('Page.navigate', { url });
      s.close();
    }
    this.tutup();
    // tunggu tab editor siap
    for (let i = 0; i < 40; i++) {
      await sleep(750);
      const ada = (await this.daftarTab()).find((x) => x.url.includes(id));
      if (ada) break;
    }
    await sleep(1200);
    await this.tab(id);
    return { id, url };
  }

  async tangkapLayar({ format = 'jpeg', kualitas = 80, clip } = {}) {
    await this.siapkanKanvas({ gulir: false });
    const p = { format, captureBeyondViewport: false };
    if (format === 'jpeg') p.quality = kualitas;
    if (clip) p.clip = { ...clip, scale: clip.scale ?? 1 };
    try {
      return (await this.sesi.send('Page.captureScreenshot', p, undefined, 5000)).data;
    } catch (e) {
      // jendela diminimalkan: tidak ada bingkai yang dirender, jadi pulihkan lalu ulang sekali
      if (!/timeout/.test(e.message)) throw e;
      await pulihkanJendela();
      await sleep(800);
      return (await this.sesi.send('Page.captureScreenshot', p, undefined, 20000)).data;
    }
  }

  // Cari elemen UI di frame utama berdasarkan teks / aria-label / title / selector.
  async uiCari({ teks, selector, tepat = false, peran, batas = 20 } = {}) {
    const kode = `(() => {
      const teks = ${JSON.stringify(teks || null)}, sel = ${JSON.stringify(selector || null)}, tepat = ${tepat}, peran = ${JSON.stringify(peran || null)};
      const norm = (s) => (s || '').replace(/\\s+/g, ' ').trim();
      let kandidat = sel ? [...document.querySelectorAll(sel)] : [...document.querySelectorAll('button, a, [role=button], [role=tab], [role=menuitem], [role=option], [aria-label], [title], input, textarea, [tabindex]')];
      const hasil = [];
      for (const el of kandidat) {
        const r = el.getBoundingClientRect();
        if (r.width < 2 || r.height < 2 || r.bottom < 0 || r.right < 0 || r.top > innerHeight || r.left > innerWidth) continue;
        const label = norm(el.getAttribute('aria-label') || el.getAttribute('title') || el.innerText || el.value || '');
        if (teks) {
          const a = label.toLowerCase(), b = teks.toLowerCase();
          if (tepat ? a !== b : !a.includes(b)) continue;
        }
        if (peran === 'rel' && r.left > 120) continue;
        hasil.push({ label: label.slice(0, 80), tag: el.tagName.toLowerCase(), x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2), w: Math.round(r.width), h: Math.round(r.height) });
      }
      hasil.sort((p, q) => p.w * p.h - q.w * q.h);
      return hasil.slice(0, ${batas});
    })()`;
    return this.evalUtama(kode);
  }

  async klikTitik(x, y, { ganda = false, kanan = false } = {}) {
    await this.tab();
    const tombol = kanan ? 'right' : 'left';
    const kirim = (type, clickCount) => this.sesi.send('Input.dispatchMouseEvent', { type, x, y, button: tombol, clickCount });
    await kirim('mouseMoved', 0);
    await kirim('mousePressed', 1);
    await kirim('mouseReleased', 1);
    if (ganda) { await kirim('mousePressed', 2); await kirim('mouseReleased', 2); }
  }

  async uiKlik({ teks, selector, x, y, tepat, peran, ganda, kanan, ke = 0 } = {}) {
    if (x !== undefined && y !== undefined) { await this.klikTitik(x, y, { ganda, kanan }); return { x, y }; }
    const daftar = await this.uiCari({ teks, selector, tepat, peran });
    const pilih = daftar[ke];
    if (!pilih) throw new Error(`Elemen UI tidak ditemukan: ${teks || selector}`);
    await this.klikTitik(pilih.x, pilih.y, { ganda, kanan });
    return pilih;
  }

  async uiKetik(teks) {
    await this.tab();
    await this.sesi.send('Input.insertText', { text: teks });
    return { ok: true };
  }

  // kunci: 'Enter', 'Escape', 'Tab', 'Backspace', 'Delete', 'ArrowLeft', ..., kombinasi 'Control+z'
  async uiTombol(kunci) {
    await this.tab();
    const bagian = kunci.split('+');
    const utama = bagian.pop();
    const mod = { Alt: 1, Control: 2, Ctrl: 2, Meta: 4, Shift: 8 };
    const modifiers = bagian.reduce((m, k) => m | (mod[k] || 0), 0);
    const kode = utama.length === 1 ? 'Key' + utama.toUpperCase() : utama;
    const vk = { Enter: 13, Escape: 27, Tab: 9, Backspace: 8, Delete: 46, ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40, PageUp: 33, PageDown: 34, Home: 36, End: 35 }[utama] ?? utama.toUpperCase().charCodeAt(0);
    const dasar = { key: utama, code: kode, modifiers, windowsVirtualKeyCode: vk };
    await this.sesi.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...dasar });
    if (utama.length === 1 && !modifiers) await this.sesi.send('Input.dispatchKeyEvent', { type: 'char', text: utama, ...dasar });
    await this.sesi.send('Input.dispatchKeyEvent', { type: 'keyUp', ...dasar });
    return { ok: true };
  }
}
