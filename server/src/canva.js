// Pengelola koneksi ke editor Canva lewat CDP + app jembatan.
import { spawn, execSync } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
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

export async function luncurkan({ target = 'desktop', port = 9340, paksaTutup = false } = {}) {
  if (await portHidup(port)) return { status: 'sudah jalan', port };
  if (target === 'desktop') {
    if (!existsSync(lokasi.desktop)) throw new Error(`Canva desktop tidak ditemukan di ${lokasi.desktop} (atur CANVA_DESKTOP_EXE)`);
    if (prosesJalan('Canva.exe')) {
      if (!paksaTutup) throw new Error('Canva desktop sedang berjalan tanpa port debugging. Flag hanya berlaku bila SEMUA proses Canva ditutup dulu. Tutup Canva sendiri, atau panggil lagi dengan paksa_tutup: true (Canva menyimpan otomatis ke cloud).');
      execSync('taskkill /IM Canva.exe /F', { stdio: 'ignore' });
      await sleep(2500);
    }
    spawn(lokasi.desktop, [`--remote-debugging-port=${port}`, '--remote-allow-origins=*'], { detached: true, stdio: 'ignore' }).unref();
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
        const mati = /session|context|closed|not found|Target|WebSocket|timeout CDP/i.test(e.message) && !/already open|openDesign|CanvaError|op #/.test(e.message);
        if (!mati || coba > 0) throw e;
        this.tutup();
      }
    }
  }

  // Panggil fungsi jembatan: nama = 'jalankan' | 'baca' | ..., args = array argumen JSON-able.
  async panggil(nama, args = [], { designId, timeoutMs = 120000 } = {}) {
    const expr = `(async () => { const j = window.__canvaLokal; if (typeof j[${JSON.stringify(nama)}] !== 'function') throw new Error('fungsi jembatan tidak ada: ${nama} (versi ' + j.versi + ')'); return await j[${JSON.stringify(nama)}](...${JSON.stringify(args)}); })()`;
    // Sesi openDesign yang gagal tetap "terbuka" sebentar: ulang dengan jeda pendek yang naik.
    const batas = Date.now() + 75000;
    for (let jeda = 250; ; jeda = Math.min(jeda * 1.6, 2000)) {
      try {
        return await this.diFrame(expr, { designId, timeoutMs });
      } catch (e) {
        if (!/session is already open/.test(e.message) || Date.now() > batas) throw e;
        await sleep(jeda);
      }
    }
  }

  // Kode bebas di frame app. Tersedia: j (= window.__canvaLokal), sdk (= j.sdk), args.
  async eksekusi(kode, args = {}, { designId, timeoutMs = 120000 } = {}) {
    const expr = `(async () => { const j = window.__canvaLokal, sdk = j.sdk, args = ${JSON.stringify(args)};\n${kode}\n})()`;
    return this.diFrame(expr, { designId, timeoutMs });
  }

  // ------------------------------------------------------------ halaman lewat UI editor
  // Gulir kanvas ke halaman n (kanvas memuat halaman secara virtual: hanya sekitar layar yang ada
  // di DOM). Kembalikan kotak halaman dan posisi tombol "Duplicate page" pada barisnya.
  async gulirKeHalaman(n, total) {
    return this.evalUtama(`(async (n, total) => {
      const tidur = (ms) => new Promise((r) => setTimeout(r, ms));
      const kont = [...document.querySelectorAll('*')].filter((e) => e.scrollHeight > e.clientHeight + 500 && /auto|scroll/.test(getComputedStyle(e).overflowY)).sort((a, b) => b.scrollHeight - a.scrollHeight)[0];
      if (!kont) return null;
      const penanda = () => [...document.querySelectorAll('[aria-label]')].map((e) => ({ e, m: (e.getAttribute('aria-label') || '').match(/^Page (\\d+)$/) })).filter((x) => x.m).map((x) => ({ e: x.e, n: +x.m[1] }));
      const cari = () => penanda().find((x) => x.n === n)?.e;
      let m = cari();
      for (let i = 0; i < 12 && !m; i++) {
        const ada = penanda();
        if (ada.length >= 2 && i > 0) {
          const [a, b] = ada.slice(-2);
          const tinggi = (b.e.getBoundingClientRect().top - a.e.getBoundingClientRect().top) / Math.max(1, b.n - a.n);
          const tengah = ada.reduce((s, x) => s + x.n, 0) / ada.length;
          kont.scrollTop += (n - tengah) * tinggi;
        } else kont.scrollTop = (kont.scrollHeight - kont.clientHeight) * (n - 1) / Math.max(1, total - 1);
        await tidur(350);
        m = cari();
      }
      if (!m) return null;
      // penanda "Page N" hanya titik 2 px; kotak halaman = leluhur pertama yang lebar
      const kotak = () => { let e = m; while (e && e.getBoundingClientRect().width < 50) e = e.parentElement; return e; };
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

  // Gandakan halaman n sebanyak jumlah kali, salinan tepat setelahnya. Setelah satu klik, Canva
  // pindah ke salinan baru dan tombol "Duplicate page"-nya berada di titik yang sama, jadi klik
  // berikutnya langsung beruntun (salinan dari salinan identik); bila meleset, cari ulang posisinya.
  async duplikatHalaman(n, jumlah = 1) {
    let total = await this.panggil('jumlahHalaman');
    if (n < 1 || n > total) throw new Error(`Halaman ${n} tidak ada (jumlah ${total})`);
    const awal = total;
    let titik = null;
    for (let i = 0; i < jumlah; i++) {
      let naik = false;
      for (let coba = 0; coba < 3 && !naik; coba++) {
        if (!titik) {
          const pos = await this.gulirKeHalaman(n + i, total);
          if (!pos?.dup) { await sleep(300); continue; }
          if (pos.dup.tertutup) await this.evalUtama(`document.elementsFromPoint(${pos.dup.x}, ${pos.dup.y}).map((e) => e.closest('button[aria-label="Duplicate page"]')).find(Boolean)?.click()`);
          else await this.klikTitik(pos.dup.x, pos.dup.y);
          titik = pos.dup.tertutup ? null : pos.dup;
        } else {
          // pastikan titik itu benar-benar tombol duplikat sebelum diklik
          // dan milik halaman asal atau salah satu salinannya (bukan halaman lain)
          const no = await this.evalUtama(`(() => {
            const btn = document.elementFromPoint(${titik.x}, ${titik.y})?.closest('button[aria-label="Duplicate page"]');
            if (!btn) return 0;
            const c = btn.getBoundingClientRect().top + btn.getBoundingClientRect().height / 2;
            for (const e of document.querySelectorAll('[aria-label]')) {
              const m = (e.getAttribute('aria-label') || '').match(/^Page (\\d+)$/); if (!m) continue;
              let k = e; while (k && k.getBoundingClientRect().width < 50) k = k.parentElement;
              const t = k?.getBoundingClientRect().top ?? -1e9;
              if (t > c && t < c + 50) return +m[1];
            }
            return 0;
          })()`);
          if (no < n || no > n + i) { titik = null; continue; }
          await this.klikTitik(titik.x, titik.y);
        }
        for (let t = 0; t < 40; t++) {
          await sleep(100);
          const c = await this.panggil('jumlahHalaman');
          if (c > total) { total = c; naik = true; break; }
        }
        if (!naik) titik = null;
        else await sleep(250); // beri waktu kanvas menggulir ke salinan baru
      }
      if (!naik) throw new Error(`Gagal menggandakan halaman ${n} (sudah ${total - awal} dari ${jumlah})`);
    }
    return { halaman_baru: Array.from({ length: jumlah }, (_, i) => n + 1 + i), jumlah_halaman: total };
  }

  // Pratinjau cepat: tangkapan kanvas editor per halaman (tanpa REST), disusun jadi satu lembar.
  async pratinjau(halaman, { lebar = 300, kolom } = {}) {
    const total = await this.panggil('jumlahHalaman');
    const meta = await this.panggil('daftarHalaman');
    const dim = meta?.desain?.defaultPageDimensions || { width: 1, height: 1 };
    const gambar = [];
    for (const n of halaman) {
      const pos = await this.gulirKeHalaman(n, total);
      if (!pos) throw new Error(`Halaman ${n} tidak bisa ditampilkan`);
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
    await this.tab();
    const p = { format, captureBeyondViewport: false };
    if (format === 'jpeg') p.quality = kualitas;
    if (clip) p.clip = { ...clip, scale: clip.scale ?? 1 };
    return (await this.sesi.send('Page.captureScreenshot', p)).data;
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
