// Ukur DOM halaman web yang terlihat menjadi JSON kotak/teks/gambar berposisi absolut.
// Dipakai tangkap/index.js (mode 'kembalikan', dijalankan di Edge headless lewat CDP).
// Asal: skill figma-lokal (dom-ke-figma.js); format keluaran sama sehingga bisa dipakai bersama.
(async (OPSI) => {
  // mode 'kirim' (bawaan): PUT ke jembatan-aset. mode 'kembalikan': kembalikan
  // { data, berkas: {path: dataURL} } untuk tangkap-url.mjs (halaman https luar tidak
  // boleh memanggil localhost karena aturan Private Network Access Chrome/Edge).
  OPSI = Object.assign({ nama: 'halaman', selector: 'html', maxNodes: 4000, gambar: true, mode: 'kirim', klip: true, putar: true }, OPSI || {});
  const berkas = {};
  const tulis = async (path, blob) => {
    if (OPSI.mode === 'kembalikan') {
      berkas[path] = await new Promise(ok => { const fr = new FileReader(); fr.onload = () => ok(fr.result); fr.readAsDataURL(blob); });
      return { tersimpan: path };
    }
    return (await fetch(`${JEMBATAN}/${path}`, { method: 'PUT', body: blob })).json();
  };
  const JEMBATAN = 'http://localhost:9232';
  const root = document.querySelector(OPSI.selector);
  if (!root) return 'selector tidak ditemukan: ' + OPSI.selector;
  // Banyak situs menyembunyikan elemen di luar layar (animasi "muncul saat terlihat").
  // Karena itu halaman diukur PER PITA LAYAR: gulir ke tiap pita, tunggu animasi, ambil
  // elemen yang sedang terlihat, gabungkan, lalu urutkan menurut urutan DOM.
  const jeda = ms => new Promise(r => setTimeout(r, ms));
  const ke = y => window.scrollTo({ top: y, left: 0, behavior: 'instant' }); // lewati scroll-behavior: smooth
  ke(0); for (let i = 0; i < 20 && window.scrollY > 0; i++) await jeda(100);
  const R = root.getBoundingClientRect();
  const ox = R.left + window.scrollX, oy = R.top + window.scrollY;
  const W = Math.max(root.scrollWidth, R.width), H = Math.max(root.scrollHeight, R.height);
  const items = [];
  const imgs = new Map();
  let n = 0;
  const color = c => {
    const m = c && c.match(/rgba?\(([^)]+)\)/); if (!m) return null;
    const p = m[1].split(/[ ,\/]+/).filter(Boolean).map(Number);
    const a = p.length > 3 ? p[3] : 1; if (a === 0) return null;
    return { r: p[0] / 255, g: p[1] / 255, b: p[2] / 255, a };
  };
  // warna teks; huruf transparan berlatar gradien (background-clip: text) memakai warna
  // perhentian tengah gradien leluhur terdekat yang memotong latar ke teks.
  const warnaTeks = (el, cs) => {
    const isi = color(cs.webkitTextFillColor && cs.webkitTextFillColor !== cs.color ? cs.webkitTextFillColor : cs.color);
    if (isi) return isi;
    for (let a = el, n = 0; a && a.nodeType === 1 && n < 6; a = a.parentElement, n++) {
      const s = getComputedStyle(a);
      if (/text/.test(s.backgroundClip || '') || /text/.test(s.webkitBackgroundClip || '')) {
        const g = gradient(s.backgroundImage);
        if (g && g.stops.length) return g.stops[Math.floor((g.stops.length - 1) / 2)].color;
        const b = color(s.backgroundColor); if (b) return b;
      }
    }
    return color(cs.color) || { r: 0, g: 0, b: 0, a: 1 };
  };
  const box = r => ({ x: r.left + window.scrollX - ox, y: r.top + window.scrollY - oy, w: r.width, h: r.height });
  // checkVisibility menangkap isi <details> tertutup dan content-visibility:hidden
  // (display:contents, mis. <astro-island>, tak punya kotak sehingga checkVisibility selalu false)
  const visible = (el, cs) => cs.display !== 'none' && cs.visibility !== 'hidden' && Number(cs.opacity) > 0.01 && (cs.display === 'contents' || !el.checkVisibility || el.checkVisibility());
  const shadow = s => {
    if (!s || s === 'none') return [];
    return s.split(/,(?![^()]*\))/).map(part => {
      const col = color((part.match(/rgba?\([^)]+\)/) || [])[0]) || { r: 0, g: 0, b: 0, a: 0.25 };
      const nums = part.replace(/rgba?\([^)]+\)/, '').match(/-?[\d.]+px/g) || [];
      const [x, y, blur, spread] = nums.map(v => parseFloat(v)).concat([0, 0, 0, 0]);
      return { inset: /inset/.test(part), x, y, blur, spread, color: col };
    });
  };
  const gradient = bg => {
    const m = bg && bg.match(/linear-gradient\((.*)\)$/); if (!m) return null;
    const parts = m[1].split(/,(?![^()]*\))/).map(s => s.trim());
    let angle = 180; if (/deg$/.test(parts[0])) angle = parseFloat(parts.shift()); else if (/^to /.test(parts[0])) { const d = parts.shift(); angle = { 'to top': 0, 'to right': 90, 'to bottom': 180, 'to left': 270 }[d] ?? 180; }
    const stops = parts.map((s, i) => { const c = color((s.match(/rgba?\([^)]+\)/) || [])[0]); const pos = (s.match(/([\d.]+)%/) || [])[1]; return c && { color: c, pos: pos !== undefined ? pos / 100 : i / Math.max(1, parts.length - 1) }; }).filter(Boolean);
    return stops.length >= 2 ? { angle, stops } : null;
  };
  // figma.createImage hanya menerima PNG/JPG/GIF. Format lain (AVIF/WebP, sering
  // disajikan Next.js dengan nama .png) dirasterisasi ke PNG lewat canvas; SVG dibiarkan vektor.
  async function kePng(blob) {
    const url = URL.createObjectURL(blob);
    try {
      const img = new Image(); img.src = url; await img.decode();
      const w = img.naturalWidth || 512, h = img.naturalHeight || 512;
      const c = document.createElement('canvas'); c.width = w; c.height = h; c.getContext('2d').drawImage(img, 0, 0, w, h);
      return await new Promise(ok => c.toBlob(ok, 'image/png'));
    } finally { URL.revokeObjectURL(url); }
  }
  async function simpanGambar(src) {
    if (!OPSI.gambar || !src || imgs.has(src)) return imgs.get(src);
    imgs.set(src, null);
    try {
      let b = await (await fetch(src)).blob();
      const head = new Uint8Array(await b.slice(0, 64).arrayBuffer());
      const teks = new TextDecoder().decode(head);
      let ext;
      if (/svg/.test(b.type) || /<svg|<\?xml/.test(teks)) ext = 'svg';
      else if (head[0] === 0x89 && head[1] === 0x50) ext = 'png';
      else if (head[0] === 0xff && head[1] === 0xd8) ext = 'jpg';
      else if (teks.startsWith('GIF8')) ext = 'gif';
      else { b = await kePng(b); ext = 'png'; }
      const name = 'img-' + imgs.size + '.' + ext;
      await tulis(`dom/${OPSI.nama}/${name}`, b);
      imgs.set(src, `dom/${OPSI.nama}/${name}`);
    } catch (e) { imgs.set(src, null); }
    return imgs.get(src);
  }
  // clip: area tampak dari induk ber-overflow non-visible (mis. accordion tertutup).
  // Elemen/teks yang seluruhnya di luar area ini tidak ikut ditangkap.
  const luar = (r, c) => r.right <= c.l + 0.5 || r.left >= c.r - 0.5 || r.bottom <= c.t + 0.5 || r.top >= c.b - 0.5;
  // klip per sumbu; html/body adalah pengguling dokumen sehingga tidak memotong
  const potong = (c, r, cs, el) => {
    if (!OPSI.klip || el === document.documentElement || el === document.body) return c;
    const x = cs.overflowX !== 'visible', y = cs.overflowY !== 'visible';
    return { l: x ? Math.max(c.l, r.left) : c.l, r: x ? Math.min(c.r, r.right) : c.r, t: y ? Math.max(c.t, r.top) : c.t, b: y ? Math.min(c.b, r.bottom) : c.b };
  };
  async function walk(el, clip = { l: -Infinity, t: -Infinity, r: Infinity, b: Infinity }) {
    if (n++ > OPSI.maxNodes) return;
    const cs = getComputedStyle(el);
    if (!visible(el, cs)) return;
    const r = el.getBoundingClientRect();
    if (cs.position === 'fixed') clip = { l: -Infinity, t: -Infinity, r: Infinity, b: Infinity };
    if (r.width < 0.5 || r.height < 0.5) { if (cs.overflow === 'visible') for (const c of el.children) await walk(c, clip); return; }
    if (OPSI.klip && luar(r, clip) && cs.overflow !== 'visible') return;
    const clipAnak = potong(clip, r, cs, el);
    const tampak = !luar(r, clip);
    // teks bergradien (background-clip: text): latar itu milik huruf, bukan kotak
    const klipTeks = /text/.test(cs.backgroundClip || '') || /text/.test(cs.webkitBackgroundClip || '');
    const bg = klipTeks ? null : color(cs.backgroundColor);
    const grad = klipTeks ? null : gradient(cs.backgroundImage);
    const urlBg = (cs.backgroundImage.match(/url\("?([^")]+)"?\)/) || [])[1];
    const bw = ['Top', 'Right', 'Bottom', 'Left'].map(s => parseFloat(cs['border' + s + 'Width']) || 0);
    const bc = color(cs.borderTopColor);
    const it = {
      t: 'box', tag: el.tagName.toLowerCase(), cls: (el.className && el.className.baseVal === undefined ? String(el.className) : '').split(/\s+/).slice(0, 2).join('.'),
      ...box(r), bg, grad, opacity: Number(cs.opacity),
      radius: ['TopLeft', 'TopRight', 'BottomRight', 'BottomLeft'].map(s => parseFloat(cs['border' + s + 'Radius']) || 0),
      border: bc && Math.max(...bw) > 0 ? { w: Math.max(...bw), color: bc, sides: bw } : null,
      shadow: shadow(cs.boxShadow), clip: cs.overflow !== 'visible',
    };
    if (el.tagName === 'IMG' && el.currentSrc) { it.img = await simpanGambar(el.currentSrc); it.fit = cs.objectFit; }
    else if (urlBg) { it.img = await simpanGambar(urlBg); it.fit = cs.backgroundSize === 'contain' ? 'contain' : 'cover'; }
    if (el.tagName === 'svg' || el instanceof SVGSVGElement) {
      const clone = el.cloneNode(true); clone.setAttribute('width', r.width); clone.setAttribute('height', r.height);
      if (!clone.getAttribute('xmlns')) clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
      // salin fill/stroke hasil CSS (termasuk currentColor) ke atribut supaya SVG mandiri
      const origs = [el, ...el.querySelectorAll('*')], clones = [clone, ...clone.querySelectorAll('*')];
      origs.forEach((o, i) => {
        const s = getComputedStyle(o), c = clones[i]; if (!c) return;
        for (const k of ['fill', 'stroke']) {
          const a = c.getAttribute(k);
          if ((!a || a === 'currentColor') && s[k] && s[k] !== 'none') c.setAttribute(k, s[k]);
        }
      });
      if (tampak) { it.svg = clone.outerHTML; it._k = el; items.push(it); } return;
    }
    it._k = el;
    if (tampak && (it.bg || it.grad || it.border || it.shadow.length || it.img || el === root)) items.push(it);
    for (const node of el.childNodes) {
      if (node.nodeType === 3 && node.textContent.trim()) {
        const range = document.createRange(); range.selectNodeContents(node);
        const rects = [...range.getClientRects()]; if (!rects.length) continue;
        const rr = range.getBoundingClientRect();
        if (luar(rr, clipAnak)) continue;
        const col = warnaTeks(el, cs);
        items.push({
          // spasi depan dipertahankan bila teks ini menyambung elemen inline sebelumnya
          t: 'text', text: (node.previousSibling ? node.textContent.replace(/\s+/g, ' ').replace(/^ (?=\S)/, ' ') : node.textContent.replace(/\s+/g, ' ').trimStart()).trimEnd(), ...box(rr), lines: rects.length,
          font: cs.fontFamily.split(',')[0].replace(/["']/g, '').trim(), weight: Number(cs.fontWeight) || 400, italic: cs.fontStyle === 'italic',
          size: parseFloat(cs.fontSize), lh: cs.lineHeight === 'normal' ? null : parseFloat(cs.lineHeight), ls: cs.letterSpacing === 'normal' ? 0 : parseFloat(cs.letterSpacing),
          color: col, align: cs.textAlign, transform: cs.textTransform, deco: cs.textDecorationLine,
          _k: node, _sub: [...el.childNodes].indexOf(node) + 1,
        });
      } else if (node.nodeType === 1) await walk(node, clipAnak);
    }
  }
  // Rotasi CSS tanpa mengubah DOM (melepas transform terbukti mengacaukan tata letak):
  // tiap item di dalam elemen berotasi diubah ke ukuran tegak (offsetWidth/Height, atau
  // dibalik dari kotak pembatas) dan pusatnya diputar balik terhadap pusat grup.
  // bangun-dari-dom.js lalu memutar item grup itu kembali terhadap pusat yang sama.
  const putar = [];
  const semua = [root, ...root.querySelectorAll('*')];
  const urut = new Map(semua.map((el, i) => [el, i]));
  // dipanggil tiap pita: elemen berotasi diukur saat sedang terlihat (sudutnya bisa beranimasi)
  function catatPutar() {
    if (!OPSI.putar) return;
    for (const el of semua) {
      if (putar.some(p => p.el === el || p.el.contains(el))) continue; // rotasi bertingkat: yang terluar saja
      const t = getComputedStyle(el).transform; if (!t || t === 'none') continue;
      const m = new DOMMatrix(t); const sudut = Math.atan2(m.b, m.a) * 180 / Math.PI;
      if (Math.abs(sudut) < 0.5) continue;
      const r = el.getBoundingClientRect(); if (r.bottom < 0 || r.top > innerHeight) continue;
      putar.push({ el, sudut, cx: r.left + r.width / 2 + window.scrollX - ox, cy: r.top + r.height / 2 + window.scrollY - oy });
    }
  }
  const grupOf = el => { const i = putar.findIndex(p => p.el === el || p.el.contains(el)); return i < 0 ? undefined : i; };
  function tegakkan(it, el, g) {
    const p = putar[g], a = p.sudut * Math.PI / 180, ca = Math.cos(a), sa = Math.sin(a);
    const c = Math.abs(ca), s = Math.abs(sa), det = c * c - s * s;
    let w = it.w, h = it.h;
    if (it.t === 'box' && el.offsetWidth) { w = el.offsetWidth; h = el.offsetHeight; }
    else if (Math.abs(det) > 0.2) { w = Math.max(1, (it.w * c - it.h * s) / det); h = Math.max(1, (it.h * c - it.w * s) / det); }
    const bx = it.x + it.w / 2 - p.cx, by = it.y + it.h / 2 - p.cy;
    const fx = p.cx + ca * bx + sa * by, fy = p.cy - sa * bx + ca * by;
    Object.assign(it, { x: fx - w / 2, y: fy - h / 2, w, h, g });
  }
  const _push = items.push.bind(items); let elAktif = null;
  const sudah = new WeakSet(); let pita = { t: -Infinity, b: Infinity };
  items.push = it => {
    const k = it._k; delete it._k;
    if (k && sudah.has(k)) return items.length;
    if (it.y + it.h < pita.t || it.y > pita.b) return items.length; // bukan di pita ini
    if (k) sudah.add(k);
    const g = elAktif ? grupOf(elAktif) : undefined; if (g !== undefined) tegakkan(it, elAktif, g);
    it._o = (urut.get(elAktif) ?? 0) * 1000 + (it._sub || 0); delete it._sub;
    return _push(it);
  };
  const _walk = walk;
  walk = async (el, clip) => { const sebelum = elAktif; elAktif = el; await _walk(el, clip); elAktif = sebelum; };
  if (OPSI.gulir === false) { catatPutar(); await walk(root); }
  else {
    const langkah = Math.max(200, Math.floor(innerHeight * 0.9));
    for (let y = 0; ; y += langkah) {
      ke(y); await jeda(y === 0 ? (OPSI.tungguAtas || 900) : (OPSI.jedaPita || 700));
      const sy = window.scrollY; pita = { t: sy - oy, b: sy - oy + innerHeight };
      n = 0; catatPutar(); await walk(root);
      if (sy + innerHeight >= document.documentElement.scrollHeight - 2) break;
    }
    ke(0);
  }
  items.sort((a, b) => a._o - b._o); items.forEach(it => delete it._o);
  // pusat tegak = pusat nyata (rotasi CSS bawaan berporos di tengah); sudut searah jarum jam
  const grup = putar.map(p => ({ sudut: p.sudut, cx: p.cx, cy: p.cy, fx: p.cx, fy: p.cy }));
  const out = { nama: OPSI.nama, url: location.href, judul: document.title, w: W, h: H, items, grup };
  const res = await tulis(`dom/${OPSI.nama}/halaman.json`, new Blob([JSON.stringify(out)], { type: 'application/json' }));
  const ringkas = { tersimpan: res.tersimpan, elemen: items.length, gambar: [...imgs.values()].filter(Boolean).length, ukuran: [W, H] };
  return OPSI.mode === 'kembalikan' ? Object.assign(ringkas, { berkas }) : ringkas;
})(typeof OPSI_DOM !== 'undefined' ? OPSI_DOM : undefined);
