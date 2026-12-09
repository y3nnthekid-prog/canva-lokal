// Tangkap halaman web (https mana pun atau localhost) lalu ubah jadi ops canva_jalankan.
// Tahap 1: Edge/Chrome headless lewat CDP menjalankan dom-ukur.js (kotak, teks, gambar, SVG).
// Tahap 2: domKeOps memetakan item ke tambah_persegi / tambah_teks dengan skala ke lebar target.
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CdpSession, evaluasi, sleep } from '../cdp.js';

const BROWSER = [
  process.env.CANVA_LOKAL_HEADLESS,
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
].filter(Boolean);

export async function tangkapUrl(url, { lebar = 1440, tinggi = 900, tunggu = 1500, selector = 'html', putar = true } = {}) {
  const exe = BROWSER.find((p) => existsSync(p));
  if (!exe) throw new Error('Edge/Chrome tidak ditemukan (atur CANVA_LOKAL_HEADLESS)');
  const port = 9600 + Math.floor(Math.random() * 300);
  const profil = mkdtempSync(join(tmpdir(), 'canva-tangkap-'));
  const proc = spawn(exe, ['--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${profil}`, `--window-size=${lebar},${tinggi}`, '--hide-scrollbars', '--no-first-run', 'about:blank'], { stdio: 'ignore' });
  let sesi;
  try {
    let target;
    for (let i = 0; i < 60 && !target; i++) {
      try { target = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find((t) => t.type === 'page'); } catch { await sleep(200); }
    }
    if (!target) throw new Error('browser headless tidak merespons');
    sesi = await new CdpSession(target.webSocketDebuggerUrl).open();
    let dimuat = false;
    sesi.on((m) => { if (m.method === 'Page.loadEventFired') dimuat = true; });
    await sesi.send('Page.enable');
    await sesi.send('Emulation.setDeviceMetricsOverride', { width: lebar, height: tinggi, deviceScaleFactor: 1, mobile: lebar < 768 });
    await sesi.send('Page.navigate', { url });
    for (let i = 0; i < 150 && !dimuat; i++) await sleep(200);
    await sleep(tunggu);
    const skrip = readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'dom-ukur.js'), 'utf8');
    const opsi = { nama: 'tangkapan', selector, mode: 'kembalikan', klip: true, putar, gulir: true };
    const hasil = await evaluasi(sesi, `window.OPSI_DOM = ${JSON.stringify(opsi)};\n${skrip}`, { timeoutMs: 180000 });
    if (typeof hasil === 'string') throw new Error(hasil);
    const json = hasil.berkas['dom/tangkapan/halaman.json'];
    const D = JSON.parse(Buffer.from(json.split(',')[1], 'base64').toString('utf8'));
    await rasterkanSvg(sesi, D, hasil.berkas);
    // latar efektif: elemen target atau leluhur terdekat yang latarnya tidak transparan
    D.latar = await evaluasi(sesi, `(() => { for (let el = document.querySelector(${JSON.stringify(selector)}); el; el = el.parentElement) { const c = getComputedStyle(el).backgroundColor; const m = c.match(/rgba?\(([^)]+)\)/); if (!m) continue; const p = m[1].split(/[ ,\/]+/).filter(Boolean).map(Number); if ((p[3] ?? 1) > 0.5) return { r: p[0] / 255, g: p[1] / 255, b: p[2] / 255, a: 1 }; } return null; })()`, { timeoutMs: 10000 });
    return { D, berkas: hasil.berkas };
  } finally {
    sesi?.close();
    proc.kill();
    await sleep(400);
    try { rmSync(profil, { recursive: true, force: true }); } catch { /* biarkan */ }
  }
}

// Unggahan SVG ke Canva macet (Content.whenMediaUploaded timeout), jadi SVG inline dan
// gambar .svg dirasterkan ke PNG 2x di browser headless yang sama.
async function rasterkanSvg(sesi, D, berkas) {
  const daftar = [];
  D.items.forEach((it, i) => {
    if (it.svg) daftar.push({ i, src: it.svg, w: it.w, h: it.h });
    else if (it.img && /^data:image\/svg/.test(berkas[it.img] || '')) daftar.push({ i, src: berkas[it.img], w: it.w, h: it.h });
  });
  if (!daftar.length) return;
  const png = await evaluasi(sesi, `(async (daftar) => {
    const out = [];
    for (const d of daftar) {
      try {
        let src = d.src;
        if (!src.startsWith('data:')) {
          if (!/xmlns=/.test(src)) src = src.replace('<svg', '<svg xmlns="http://www.w3.org/2000/svg"');
          src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(src);
        }
        const img = new Image(); img.src = src; await img.decode();
        const c = document.createElement('canvas');
        c.width = Math.max(1, Math.round(d.w * 2)); c.height = Math.max(1, Math.round(d.h * 2));
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
        out.push(c.toDataURL('image/png'));
      } catch { out.push(null); }
    }
    return out;
  })(${JSON.stringify(daftar)})`, { timeoutMs: 60000 });
  daftar.forEach((d, n) => {
    const it = D.items[d.i];
    if (!png[n]) return;
    const path = `svg-raster/${d.i}.png`;
    berkas[path] = png[n];
    it.img = path;
    delete it.svg;
  });
}

const hex = (c) => '#' + [c.r, c.g, c.b].map((v) => Math.round(Math.max(0, Math.min(1, v)) * 255).toString(16).padStart(2, '0')).join('');
const BOBOT = { 100: 'thin', 200: 'extralight', 300: 'light', 400: 'normal', 500: 'medium', 600: 'semibold', 700: 'bold', 800: 'ultrabold', 900: 'heavy' };
const GENERIK = { 'system-ui': 'Inter', '-apple-system': 'Inter', blinkmacsystemfont: 'Inter', 'sans-serif': 'Open Sans', 'segoe ui': 'Open Sans', helvetica: 'Inter', 'helvetica neue': 'Inter', arial: 'Arimo', serif: 'Lora', 'times new roman': 'Tinos', georgia: 'Lora', monospace: 'Roboto Mono' };
const bulat = (n) => Math.round(n * 10) / 10;

// Warna latar halaman: latar html/body (situs gelap menaruh warnanya di sana), atau putih.
export function latarHalaman(D) {
  if (D.latar) return hex(D.latar);
  const akar = D.items.find((it) => it.t === 'box' && (it.tag === 'html' || it.tag === 'body') && it.bg && (it.bg.a ?? 1) > 0.5);
  return akar ? hex(akar.bg) : '#ffffff';
}

// Ubah hasil tangkapan ke ops Canva. skala = lebar target / lebar halaman web.
// gambarKe(path) mengembalikan sumber gambar (dataURL atau imageRef) atau null bila gagal.
export function domKeOps(D, { skala = 1, gambarKe }) {
  const ops = [];
  const catatan = { kotak: 0, teks: 0, gambar: 0, dilewati: [] };
  const grup = D.grup || [];
  // Rotasi CSS: item dalam grup berotasi diukur tegak; putar pusatnya terhadap pusat grup.
  const posisi = (it) => {
    let x = it.x, y = it.y, rotation;
    const g = it.g !== undefined ? grup[it.g] : undefined;
    if (g && g.sudut) {
      const a = (g.sudut * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
      const px = it.x + it.w / 2 - g.fx, py = it.y + it.h / 2 - g.fy;
      x = g.cx + c * px - s * py - it.w / 2;
      y = g.cy + s * px + c * py - it.h / 2;
      rotation = ((g.sudut + 180) % 360) - 180;
    }
    return { top: bulat(y * skala), left: bulat(x * skala), rotation };
  };
  for (const it of D.items) {
    const w = bulat(it.w * skala), h = bulat(it.h * skala);
    if (w < 1 || h < 1) continue;
    const pos = posisi(it);
    if (it.t === 'box') {
      const transparency = it.opacity < 1 ? bulat(1 - it.opacity) : undefined;
      let sumber = null;
      if (it.svg) sumber = gambarKe(`svg:${it.svg}`, it);
      else if (it.img) sumber = gambarKe(it.img, it);
      const warnaDasar = it.bg || it.grad?.stops?.[0]?.color;
      if (it.grad) catatan.dilewati.push('gradien disederhanakan ke warna pertama');
      const garis = it.border && it.border.sides.every((v) => v === it.border.sides[0]) && it.border.sides[0] > 0 ? { tebal: bulat(it.border.sides[0] * skala), warna: hex(it.border.color) } : undefined;
      if (warnaDasar || garis) {
        // kotak hanya-garis: tanpa isi (Canva menerima fill kosong pada rect)
        const tembus = warnaDasar ? bulat(1 - (warnaDasar.a ?? 1) * (it.opacity ?? 1)) : transparency;
        ops.push({ op: 'tambah_persegi', ...pos, width: w, height: h, ...(warnaDasar ? { warna: hex(warnaDasar) } : {}), ...(garis ? { garis } : {}), transparency: tembus || undefined });
        catatan.kotak++;
      }
      if (sumber) {
        ops.push({ op: 'tambah_persegi', ...pos, width: w, height: h, gambar: sumber, transparency });
        catatan.gambar++;
      } else if (it.img || it.svg) catatan.dilewati.push(`gambar gagal: ${(it.img || 'svg').slice(0, 60)}`);
    } else if (it.t === 'text') {
      let teks = it.text;
      if (!teks || !teks.trim()) continue;
      if (it.transform === 'uppercase') teks = teks.toUpperCase();
      else if (it.transform === 'lowercase') teks = teks.toLowerCase();
      const fontSize = Math.max(1, bulat(it.size * skala));
      const banyakBaris = it.lines > 1;
      // satu baris: beri kelonggaran supaya metrik font Canva yang sedikit lebih lebar tidak memicu bungkus
      const longgar = banyakBaris ? 2 * skala : Math.max(8, w * 0.15);
      const align = { center: 'center', right: 'end', end: 'end', justify: 'justify' }[it.align] || 'start';
      let left = pos.left;
      if (!banyakBaris && align === 'center') left -= longgar / 2;
      else if (!banyakBaris && align === 'end') left -= longgar;
      const keluarga = it.font || 'Inter';
      ops.push({
        op: 'tambah_teks', top: pos.top, left: bulat(left), width: bulat(w + longgar), rotation: pos.rotation,
        text: teks, font: GENERIK[keluarga.toLowerCase()] || keluarga, fontSize,
        fontWeight: BOBOT[Math.min(900, Math.max(100, Math.round((it.weight || 400) / 100) * 100))],
        fontStyle: it.italic ? 'italic' : undefined, color: hex(it.color), textAlign: align,
        lineHeightEm: it.lh ? bulat((it.lh / it.size) * 100) / 100 : undefined,
        letterSpacingEm: it.ls ? Math.round((it.ls / it.size) * 1000) / 1000 : undefined,
        decoration: /underline/.test(it.deco || '') ? 'underline' : undefined,
        strikethrough: /line-through/.test(it.deco || '') ? 'strikethrough' : undefined,
      });
      catatan.teks++;
    }
  }
  for (const o of ops) for (const k of Object.keys(o)) if (o[k] === undefined) delete o[k];
  catatan.dilewati = [...new Set(catatan.dilewati)].slice(0, 15);
  return { ops, catatan };
}
