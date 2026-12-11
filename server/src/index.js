#!/usr/bin/env node
// canva-lokal: server MCP (stdio) untuk mengedit Canva secara lengkap.
//   Jalur 1  app jembatan di editor (Apps SDK) dipanggil lewat CDP  -> edit elemen
//   Jalur 2  klik/ketik/tangkap layar editor lewat CDP               -> fitur di luar SDK
//   Jalur 3  REST Connect API lewat Canva CLI resmi                   -> akun, ekspor, impor
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { extname, join, dirname, resolve } from 'node:path';
import { homedir } from 'node:os';
import { Koneksi, luncurkan } from './canva.js';
import { canva, tungguJob, unduh } from './rest.js';
import { portHidup } from './cdp.js';
import { tangkapUrl, domKeOps, latarHalaman } from './tangkap/index.js';

const k = new Koneksi();
const server = new McpServer({ name: 'canva-lokal', version: '0.1.0' });

const MIME = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.heic': 'image/heic', '.tif': 'image/tiff', '.tiff': 'image/tiff' };
const folderHasil = process.env.CANVA_LOKAL_HASIL || join(homedir(), 'canva-lokal-hasil');

// Ubah {path:"C:/x.png"} atau string path berkas gambar menjadi data URL, di mana pun letaknya.
function gambarKeDataUrl(nilai) {
  if (Array.isArray(nilai)) return nilai.map(gambarKeDataUrl);
  if (nilai && typeof nilai === 'object') {
    if (typeof nilai.path === 'string') {
      const p = resolve(nilai.path);
      const mime = MIME[extname(p).toLowerCase()];
      if (!mime) throw new Error(`Jenis berkas gambar tidak didukung: ${p}`);
      return { ...nilai, path: undefined, dataUrl: `data:${mime};base64,${readFileSync(p).toString('base64')}`, mimeType: mime, nama: nilai.nama || p.split(/[\\/]/).pop() };
    }
    return Object.fromEntries(Object.entries(nilai).map(([a, b]) => [a, gambarKeDataUrl(b)]));
  }
  if (typeof nilai === 'string' && /^[A-Za-z]:[\\/]|^\//.test(nilai) && MIME[extname(nilai).toLowerCase()] && existsSync(nilai)) return gambarKeDataUrl({ path: nilai });
  return nilai;
}

// jalankan pas teks berbasis ukuran nyata bila jembatan menandai teks yang perlu dipaskan
async function denganPas(hasil) {
  const pertama = Array.isArray(hasil) ? hasil[0] : hasil;
  if (pertama?.pas_perlu) { pertama.pas = await k.pasTeksNyata(pertama.pas_perlu); delete pertama.pas_perlu; }
  return hasil;
}

const teks = (v) => ({ content: [{ type: 'text', text: typeof v === 'string' ? v : JSON.stringify(v, null, 1) }] });
const alat = (nama, deskripsi, skema, fn) =>
  server.registerTool(nama, { description: deskripsi, inputSchema: skema }, async (args) => {
    try {
      return await fn(args);
    } catch (e) {
      return { isError: true, content: [{ type: 'text', text: `${nama} gagal: ${e.message}` }] };
    }
  });

// ------------------------------------------------------------------ sesi
alat('canva_status', 'Cek kesiapan (instan): port CDP, tab editor, versi jembatan. cek_akun: true juga memeriksa login Canva CLI (REST, beberapa detik).', {
  cek_akun: z.boolean().default(false),
}, async ({ cek_akun }) => {
  const out = { port: k.port, portHidup: await portHidup(k.port) };
  if (!out.portHidup) out.saran = 'Tutup Canva lalu buka lewat pintasan "Canva (canva-lokal)", atau panggil canva_luncurkan.';
  if (out.portHidup) {
    const tabs = await k.daftarTab();
    out.tab = tabs.map((t) => ({ judul: t.title.slice(0, 80), url: t.url.slice(0, 90) }));
    try { out.jembatan = await k.jembatan(undefined, { bukaOtomatis: false, tungguMs: 1500 }).then((f) => f.versi); } catch (e) { out.jembatan = 'tidak aktif: ' + e.message.slice(0, 160); }
  }
  if (cek_akun) { try { out.akunCanva = await canva(['api', 'users', 'profile']); } catch (e) { out.akunCanva = 'CLI belum siap: ' + e.message.slice(0, 160); } }
  return teks(out);
});

alat('canva_luncurkan', 'Luncurkan Canva dengan port debugging. target "desktop" (aplikasi Canva; bila sedang jalan tanpa port, perlu paksa_tutup: true karena flag hanya berlaku saat semua proses ditutup) atau "brave" (profil khusus ~/.canva-lokal/brave-profil; login Canva sekali di sana).', {
  target: z.enum(['desktop', 'brave']).default('desktop'),
  paksa_tutup: z.boolean().default(false).describe('Tutup paksa Canva desktop yang berjalan tanpa port (desain Canva tersimpan otomatis ke cloud)'),
}, async ({ target, paksa_tutup }) => teks(await luncurkan({ target, port: k.port, paksaTutup: paksa_tutup })));

alat('canva_buka_desain', 'Buka desain di jendela Canva yang terhubung (ID "DAH..." atau URL canva.com/design/...), lalu pastikan app jembatan aktif.', {
  desain: z.string(),
}, async ({ desain }) => {
  const r = await k.bukaDesain(desain);
  const f = await k.jembatan(r.id);
  return teks({ ...r, jembatan: f.versi });
});

alat('canva_pastikan_jembatan', 'Pastikan app jembatan "canva-lokal-bridge" terbuka di editor (membuka panelnya lewat rel kiri/Apps bila perlu). Pertama kali, user harus menekan Open di panel app.', {
  desain: z.string().optional(),
}, async ({ desain }) => teks(await k.jembatan(desain)));

alat('canva_muat_ulang', 'Muat ulang editor lalu buka lagi app jembatan (dipakai setelah bundel app diunggah ulang atau bila jembatan macet).', {}, async () => teks(await k.muatUlang()));

// ------------------------------------------------------------------ baca
alat('canva_daftar_halaman', 'Daftar halaman desain (nomor, tipe absolute/unsupported, terkunci), konteks halaman aktif, dan metadata desain.', {}, async () => teks(await k.panggil('daftarHalaman')));

alat('canva_baca', 'Baca isi halaman (pengganti get_metadata/get_design_context): elemen dengan indeks i (0 = lapisan paling bawah, "3.1" = anak grup), tipe, posisi, ukuran, rotasi, transparansi, isi (warna/gambar), teks + format per region, path bentuk. halaman: "aktif" (default), nomor 1-based, array nomor, atau "semua".', {
  halaman: z.union([z.literal('aktif'), z.literal('semua'), z.number().int().positive(), z.array(z.number().int().positive())]).optional(),
}, async ({ halaman }) => teks(await k.panggil('baca', [halaman])));

alat('canva_seleksi', 'Isi seleksi terakhir user di editor (teks/gambar/video) yang direkam app jembatan.', {}, async () => teks(await k.panggil('seleksi')));

alat('canva_tangkap_layar', 'Tangkap layar editor Canva sekarang (tanpa dialog). Hasil dikirim sebagai gambar dan disimpan ke berkas. Untuk render bersih halaman, pakai canva_ekspor.', {
  simpan: z.string().optional().describe('Path berkas .jpg/.png tujuan (opsional)'),
  clip: z.object({ x: z.number(), y: z.number(), width: z.number(), height: z.number() }).optional(),
}, async ({ simpan, clip }) => {
  const png = simpan && simpan.toLowerCase().endsWith('.png');
  const data = await k.tangkapLayar({ format: png ? 'png' : 'jpeg', clip });
  const tujuan = simpan || join(folderHasil, `layar-${Date.now()}.jpg`);
  mkdirSync(dirname(tujuan), { recursive: true });
  writeFileSync(tujuan, Buffer.from(data, 'base64'));
  return { content: [{ type: 'image', data, mimeType: png ? 'image/png' : 'image/jpeg' }, { type: 'text', text: `tersimpan: ${tujuan}` }] };
});

// ------------------------------------------------------------------ edit (jembatan)
const DOK_OPS = `ops dijalankan berurutan dalam satu sesi lalu disimpan sekali; tiap op "grup" menutup sesi (batas Canva) dan op berikutnya otomatis lanjut di sesi baru. Target elemen: "@3" = elemen hasil op #3 di batch ini (paling aman, pakai ini untuk merujuk elemen baru); indeks "5" (0 = lapisan paling bawah, bergeser bila halaman sudah berisi); anak grup "3.1"; atau pemilih {cariTeks:"Judul"} / {type:"rect", nth:0}. Warna hex apa pun (huruf besar/kecil, 3 atau 6 digit).
Isi: {warna:"#hex"} atau {gambar: <imageRef | dataURL | {path:"C:/foto.jpg"} | {url:"https://..."}>, flipX?, flipY?}. Path lokal otomatis diubah ke data URL.
z (posisi lapisan): "atas" (default) | "bawah" | {diAtas:i} | {diBawah:i}.
- {op:"tambah_teks", text | runs:[{text, color?, fontWeight?, fontStyle?, decoration?, strikethrough?, link?}], top,left,width, font?:"Montserrat", fontSize?, color?, fontWeight?("normal"|"bold"|"semibold"|...), fontStyle?, textAlign?("start"|"center"|"end"|"justify"), lineHeightEm?, letterSpacingEm?, listMarker?, listLevel?, rotation?, transparency?, z?}
- {op:"tambah_persegi", top,left,width,height, isi? | warna? | gambar?, garis?:{tebal,warna}, rotation?, transparency?, z?}
- {op:"tambah_bentuk", top,left,width,height, viewBox:{top,left,width,height}, paths:[{d:"M0 0 L...Z", isi?|warna?, garis?}], z?}
- {op:"tambah_embed", url, top,left,width,height}
- {op:"ubah", target, set:{top?,left?,rotation?,transparency?,width?,height?,isi?,garis?}}  (width/height = buat ulang elemen di lapisan sama)
- {op:"ganti_teks", target, text, cocok?:"potongan" | rentang?:{index,length}, format?}
- {op:"format_teks", target, cocok? | rentang?, paragraf?:{font?,fontSize?,textAlign?,lineHeightEm?,letterSpacingEm?,listMarker?,color?,fontWeight?...}, inline?:{color?,fontWeight?,fontStyle?,decoration?,strikethrough?,link?}}
- {op:"hapus", target} | {op:"urutan", target, z} | {op:"grup", targets:[...]} | {op:"pisah_grup", target}
- {op:"latar", isi | warna | gambar}  (latar halaman)
- {op:"cari_ganti", cari, ganti}  (semua teks di halaman, termasuk dalam grup)
Batas Canva: font Pro tidak bisa dipakai app; font diterapkan per paragraf; tabel/garis/gambar tingkat lanjut lewat canva_tambah_di_titik atau canva_ui_*; halaman Docs tidak didukung.`;

alat('canva_jalankan', 'Editor utama: jalankan daftar operasi pada halaman. Banyak halaman dengan op berbeda: per_halaman {"90":[ops],"91":[ops]} (satu sesi, satu simpan). ' + DOK_OPS, {
  ops: z.array(z.record(z.string(), z.any())).optional(),
  per_halaman: z.record(z.string(), z.array(z.record(z.string(), z.any()))).optional(),
  halaman: z.union([z.literal('aktif'), z.literal('semua'), z.number().int().positive(), z.array(z.number().int().positive())]).optional(),
  baca: z.boolean().default(false).describe('Kembalikan isi halaman sesudah edit'),
}, async ({ ops, per_halaman, halaman, baca }) => {
  if (per_halaman) return teks(await denganPas(await k.panggil('jalankanBanyak', [{ per_halaman: gambarKeDataUrl(per_halaman), baca }], { timeoutMs: 300000 })));
  if (!ops?.length) throw new Error('isi ops atau per_halaman');
  return teks(await denganPas(await k.panggil('jalankan', [{ ops: gambarKeDataUrl(ops), halaman, baca }], { timeoutMs: 180000 })));
});

alat('canva_duplikat_halaman', 'Gandakan satu halaman sebanyak jumlah kali (lewat tombol Duplicate page di editor). Salinan diletakkan tepat setelah halaman asal. Kembalikan nomor halaman baru.', {
  halaman: z.number().int().positive(), jumlah: z.number().int().positive().max(200).default(1),
}, async ({ halaman, jumlah }) => teks(await k.duplikatHalaman(halaman, jumlah)));

alat('canva_isi_massal', 'Kartu/sertifikat/undangan massal dalam SATU panggilan: gandakan halaman_sumber sebanyak baris data, lalu di tiap salinan ganti teks sesuai peta {teks_lama: teks_baru}. pas: true (bawaan) memperkecil huruf teks yang jadi terlalu panjang agar tetap muat di kotak asalnya dan menengahkannya ulang. pratinjau: true mengembalikan satu lembar gambar semua hasil.', {
  halaman_sumber: z.number().int().positive(),
  data: z.array(z.record(z.string(), z.string())).min(1).max(200),
  pas: z.boolean().default(true),
  pratinjau: z.boolean().default(true),
}, async ({ halaman_sumber, data, pas, pratinjau }) => {
  const mulai = Date.now();
  const dup = await k.duplikatHalaman(halaman_sumber, data.length);
  const per_halaman = Object.fromEntries(dup.halaman_baru.map((n, i) => [String(n), Object.entries(data[i]).map(([cari, ganti]) => ({ op: 'cari_ganti', cari, ganti, pas }))]));
  const hasil = await denganPas(await k.panggil('jalankanBanyak', [{ per_halaman }], { timeoutMs: 300000 }));
  const ringkas = { halaman_baru: dup.halaman_baru, jumlah_halaman: dup.jumlah_halaman, diganti: hasil.map((h) => ({ halaman: h.nomor, jumlah: h.hasil.reduce((s, x) => s + (x.jumlah || 0), 0) })), teks_diperkecil: hasil[0]?.pas?.diperkecil || [], detik: Math.round((Date.now() - mulai) / 100) / 10 };
  const isi = [{ type: 'text', text: JSON.stringify(ringkas, null, 1) }];
  if (pratinjau) isi.unshift({ type: 'image', data: await k.pratinjau(dup.halaman_baru, { lebar: 240 }), mimeType: 'image/png' });
  return { content: isi };
});

alat('canva_pratinjau', 'Pratinjau cepat (sekitar 1 dtk per halaman, tanpa REST): tangkapan kanvas editor per halaman, disusun jadi satu lembar gambar. Untuk berkas final pakai canva_ekspor.', {
  halaman: z.array(z.number().int().positive()).min(1).max(40), lebar: z.number().default(300).describe('lebar tiap halaman dalam px'), simpan: z.string().optional(),
}, async ({ halaman, lebar, simpan }) => {
  const data = await k.pratinjau(halaman, { lebar });
  const tujuan = simpan || join(folderHasil, `pratinjau-${Date.now()}.png`);
  mkdirSync(dirname(tujuan), { recursive: true });
  writeFileSync(tujuan, Buffer.from(data, 'base64'));
  return { content: [{ type: 'image', data, mimeType: 'image/png' }, { type: 'text', text: `tersimpan: ${tujuan}` }] };
});

alat('canva_tambah_halaman', 'Tambah halaman baru setelah halaman aktif (opsional judul, dimensi {width,height}, latar {warna} atau {gambar}). Halaman baru menjadi aktif.', {
  judul: z.string().optional(),
  dimensi: z.object({ width: z.number(), height: z.number() }).optional(),
  latar: z.record(z.string(), z.any()).optional(),
}, async ({ judul, dimensi, latar }) => teks(await k.panggil('tambahHalaman', [gambarKeDataUrl({ judul, dimensi, latar })])));

alat('canva_tambah_di_titik', 'Tambah elemen lewat addElementAtPoint (untuk TABEL, gambar/video dengan crop otomatis, teks/shape bergaya Canva). Contoh tabel: {type:"table", rows:[{cells:[{type:"string",value:"A"},...]}], top,left,width,height} (height opsional, diperkirakan 48 px per baris). Gambar: {type:"image", sumber:{path:"C:/a.png"}, altText:{text:"..",decorative:false}, top,left,width,height}. Bentuk elemen mengikuti tipe ElementAtPoint di @canva/design.', {
  elemen: z.record(z.string(), z.any()),
}, async ({ elemen }) => teks(await k.panggil('tambahDiTitik', [gambarKeDataUrl(elemen)])));

alat('canva_latar_halaman_aktif', 'Atur latar halaman aktif lewat setCurrentPageBackground: {warna:"#hex"} atau {gambar: path/dataURL/ref}.', {
  warna: z.string().optional(),
  gambar: z.any().optional(),
}, async (a) => teks(await k.panggil('latarHalamanAktif', [gambarKeDataUrl(a)])));

alat('canva_unggah_gambar', 'Unggah gambar lokal/URL ke media Canva lewat app (tanpa dialog) dan kembalikan imageRef untuk dipakai di ops.', {
  path: z.string().optional(),
  url: z.string().optional(),
  nama: z.string().optional(),
}, async ({ path, url, nama }) => teks({ imageRef: await k.panggil('unggahGambar', [gambarKeDataUrl(path ? { path, nama } : { url, nama })]) }));

alat('canva_cari_font', 'Cari font Canva (searchFonts) dan kembalikan nama, ref, dan bobot yang tersedia. Font Pro tidak bisa dipakai app.', {
  nama: z.string(),
}, async ({ nama }) => teks(await k.panggil('cariFont', [nama])));

alat('canva_eksekusi', 'Jalankan kode JavaScript bebas di frame app jembatan (async; pakai return). Tersedia: j (jembatan, mis. j.jalankan/j.baca), sdk.design (openDesign, addPage, addElementAtPoint, getDesignMetadata, selection, requestExport, getBrandKitColors, ...), sdk.asset (upload, searchFonts, findFonts, getTemporaryUrl), sdk.platform, sdk.user, dan args. Untuk hal yang tidak dicakup alat lain.', {
  kode: z.string(),
  args: z.record(z.string(), z.any()).optional(),
}, async ({ kode, args }) => teks(await k.eksekusi(kode, gambarKeDataUrl(args || {}))));

alat('canva_tangkap_url', 'Tangkap halaman web (https mana pun atau localhost) lalu bangun ulang di Canva sebagai halaman baru yang bisa diedit: kotak berwarna, garis, teks (font, ukuran, warna, bobot, perataan), gambar, dan SVG, berposisi absolut. Pengganti generate-design dari URL / send_code_to_figma. Batas: gradien jadi warna pertama, sudut membulat dan bayangan tidak ikut, font yang tidak ada di Canva diganti yang terdekat.', {
  url: z.string(),
  lebar_web: z.number().default(1440).describe('Lebar viewport browser saat menangkap (390 untuk tampilan ponsel)'),
  tinggi_web: z.number().default(900),
  lebar_canva: z.number().optional().describe('Lebar halaman Canva; default sama dengan lebar web (skala 1)'),
  selector: z.string().default('html').describe('Tangkap hanya elemen ini, mis. "main" atau "#hero"'),
  tunggu: z.number().default(1500).describe('ms menunggu setelah load (animasi, font)'),
}, async ({ url, lebar_web, tinggi_web, lebar_canva, selector, tunggu }) => {
  const { D, berkas } = await tangkapUrl(url, { lebar: lebar_web, tinggi: tinggi_web, selector, tunggu });
  let skala = (lebar_canva || D.w) / D.w;
  if (D.h * skala > 8000) skala = 8000 / D.h; // batas tinggi halaman Canva
  // unggah tiap gambar unik lebih dulu (gagal satu tidak menggagalkan semuanya)
  const ref = new Map();
  const antre = [];
  for (const it of D.items) {
    const kunci = it.svg ? 'svg:' + it.svg : it.img;
    if (!kunci || ref.has(kunci)) continue;
    ref.set(kunci, null);
    const dataUrl = it.svg ? 'data:image/svg+xml;base64,' + Buffer.from(it.svg).toString('base64') : berkas[it.img];
    if (dataUrl) antre.push({ kunci, dataUrl, w: Math.max(1, Math.round(it.w)), h: Math.max(1, Math.round(it.h)) });
  }
  // unggah paralel 8 sekaligus; satu gambar gagal/lambat tidak menggagalkan halaman
  const pekerja = Array.from({ length: Math.min(8, antre.length) }, async () => {
    for (let g; (g = antre.shift()); ) {
      try { ref.set(g.kunci, await k.panggil('unggahGambar', [{ url: g.dataUrl, width: g.w, height: g.h, nama: 'tangkapan web' }], { timeoutMs: 60000 })); } catch { /* tetap null */ }
    }
  });
  await Promise.all(pekerja);
  // ulangi sekali, berurutan, untuk yang gagal (Canva kadang menolak saat unggahan berbarengan)
  for (const [kunci, nilai] of ref) {
    if (nilai) continue;
    const it = D.items.find((x) => (x.svg ? 'svg:' + x.svg : x.img) === kunci);
    const dataUrl = it && (it.svg ? null : berkas[it.img]);
    if (!dataUrl) continue;
    try { ref.set(kunci, await k.panggil('unggahGambar', [{ url: dataUrl, width: Math.max(1, Math.round(it.w)), height: Math.max(1, Math.round(it.h)), nama: 'tangkapan web' }], { timeoutMs: 60000 })); } catch { /* tetap null */ }
  }
  const { ops, catatan } = domKeOps(D, { skala, gambarKe: (kunci) => ref.get(kunci) || null });
  const lebar = Math.round(D.w * skala), tinggi = Math.round(D.h * skala);
  const hal = await k.panggil('tambahHalaman', [{ judul: (D.judul || url).slice(0, 60), dimensi: { width: lebar, height: tinggi }, latar: { warna: latarHalaman(D) } }]);
  // potong per 120 op: sesi openDesign Canva kedaluwarsa dalam 1 menit
  for (let i = 0; i < ops.length; i += 120) {
    await k.panggil('jalankan', [{ ops: ops.slice(i, i + 120), halaman: hal.nomor }], { timeoutMs: 180000 });
  }
  return teks({ halaman: hal.nomor, ukuran: [lebar, tinggi], skala: Math.round(skala * 1000) / 1000, op: ops.length, ...catatan, gambarGagal: [...ref.values()].filter((v) => !v).length });
});

// ------------------------------------------------------------------ UI editor
alat('canva_ui_cari', 'Cari elemen UI editor yang terlihat (tombol, tab, menu) berdasarkan teks/aria-label/title atau selector CSS. Kembalikan label dan koordinat pusat.', {
  teks: z.string().optional(), selector: z.string().optional(), tepat: z.boolean().optional(),
}, async (a) => teks(await k.uiCari(a)));

alat('canva_ui_klik', 'Klik elemen UI editor berdasarkan teks/aria-label (atau koordinat x,y dari tangkapan layar). Untuk fitur di luar SDK: ganti halaman, Magic Resize, hapus latar, animasi, font Pro, menu File.', {
  teks: z.string().optional(), selector: z.string().optional(), tepat: z.boolean().optional(), ke: z.number().int().optional(),
  x: z.number().optional(), y: z.number().optional(), ganda: z.boolean().optional(), kanan: z.boolean().optional(),
}, async (a) => teks(await k.uiKlik(a)));

alat('canva_ui_ketik', 'Ketik teks ke elemen yang sedang fokus di editor.', { teks: z.string() }, async (a) => teks(await k.uiKetik(a.teks)));

alat('canva_ui_tombol', 'Tekan tombol keyboard di editor, mis. "Enter", "Escape", "Delete", "Control+z", "Control+Shift+z", "Control+d", "PageDown".', { kunci: z.string() }, async (a) => teks(await k.uiTombol(a.kunci)));

// ------------------------------------------------------------------ REST (Canva CLI)
alat('canva_api', 'Panggil REST Connect API apa pun lewat Canva CLI resmi: args setelah "canva api", mis. ["designs","list","--query","poster"], ["folders","list-items","FAF..."], ["comments", ...]. Lihat daftar dengan ["--help"] atau ["describe","designs","create"]. body opsional (JSON).', {
  args: z.array(z.string()).min(1), body: z.any().optional(),
  tunggu: z.boolean().default(false).describe('Bila perintah memulai job asinkron (resizes/generations/image-transformations/merges/autofill/exports/design-imports/assets create-upload), tunggu sampai selesai dan kembalikan hasil job'),
}, async ({ args, body, tunggu }) => {
  const d = await canva(['api', ...args], { body });
  const job = d?.job;
  if (!tunggu || !job?.id || job.status === 'success' || job.status === 'failed') return teks(d);
  const [grup, perintah] = args;
  const KHUSUS = {
    'exports create': ['exports', 'get', '--export-id'],
    'assets create-upload': ['assets', 'get-upload', '--job-id'],
    'assets create-url-upload': ['assets', 'get-url-upload', '--job-id'],
    'design-imports create-url-import': ['design-imports', 'get-url-import', '--job-id'],
    'generations create-design': ['generations', 'get-design', '--job-id'],
    'generations create-image': ['generations', 'get-image', '--job-id'],
  };
  const get = KHUSUS[`${grup} ${perintah}`] || [grup, String(perintah).replace(/^create/, 'get'), '--job-id'];
  return teks(await tungguJob(['api', ...get, job.id], (x) => x.job, { batasMs: 600000 }));
});

alat('canva_buat_desain', 'Buat desain baru (REST): ukuran bebas {lebar,tinggi} px atau preset ("doc","presentation","whiteboard","email"). Opsional buka langsung di editor.', {
  judul: z.string(), lebar: z.number().optional(), tinggi: z.number().optional(), preset: z.enum(['doc', 'presentation', 'whiteboard', 'email']).optional(),
  buka: z.boolean().default(true),
}, async ({ judul, lebar, tinggi, preset, buka }) => {
  const args = ['api', 'designs', 'create', '--type', 'type_and_asset', '--title', judul];
  if (preset) args.push('--design-type', 'preset', '--design-type-name', preset);
  else args.push('--design-type', 'custom', '--design-type-width', String(lebar ?? 1080), '--design-type-height', String(tinggi ?? 1080));
  const d = await canva(args);
  const desain = d.design;
  let jembatan;
  if (buka) { await k.bukaDesain(desain.urls.edit_url, desain.id); jembatan = await k.jembatan(desain.id).then((f) => f.versi).catch((e) => 'belum: ' + e.message); }
  return teks({ id: desain.id, judul: desain.title, edit: desain.urls.edit_url, jembatan });
});

alat('canva_cari_desain', 'Cari/daftar desain di akun (REST).', {
  query: z.string().optional(), batas: z.number().int().default(20), urut: z.enum(['relevance', 'modified_descending', 'modified_ascending', 'title_descending', 'title_ascending']).optional(),
}, async ({ query, batas, urut }) => {
  const args = ['api', 'designs', 'list', '--limit', String(batas)];
  if (query) args.push('--query', query);
  if (urut) args.push('--sort-by', urut);
  const d = await canva(args);
  return teks((d.items || []).map((x) => ({ id: x.id, judul: x.title, ubah: x.updated_at, halaman: x.page_count, edit: x.urls?.edit_url })));
});

alat('canva_ekspor', 'Ekspor desain tanpa dialog (REST) ke png/jpg/pdf/pptx/gif/mp4/html, unduh ke folder, dan kembalikan path. Untuk verifikasi visual yang bersih.', {
  desain: z.string().describe('ID desain'), format: z.enum(['png', 'jpg', 'pdf', 'pptx', 'gif', 'mp4', 'html_bundle', 'html_standalone']).default('png'),
  halaman: z.array(z.number().int().positive()).optional(), lebar: z.number().optional(), transparan: z.boolean().optional(),
  folder: z.string().optional(), tampilkan: z.boolean().default(true).describe('Sertakan gambar pertama di jawaban (png/jpg)'),
}, async ({ desain, format, halaman, lebar, transparan, folder, tampilkan }) => {
  const args = ['api', 'exports', 'create', '--design-id', desain, '--format', format];
  if (halaman?.length) args.push('--format-pages', halaman.join(','));
  if (lebar && ['png', 'jpg', 'gif'].includes(format)) args.push('--format-width', String(lebar));
  if (transparan && format === 'png') args.push('--format-transparent-background');
  const d = await canva(args);
  const job = await tungguJob(['api', 'exports', 'get', '--export-id', d.job.id]);
  const dir = folder || join(folderHasil, desain);
  mkdirSync(dir, { recursive: true });
  const ext = format.startsWith('html') ? 'zip' : format;
  const berkas = [];
  berkas.push(...(await Promise.all((job.urls || []).map((url, i) => unduh(url, join(dir, `${desain}-${halaman?.[i] ?? i + 1}.${ext}`))))));
  const isi = [{ type: 'text', text: JSON.stringify({ berkas }, null, 1) }];
  if (tampilkan && ['png', 'jpg'].includes(format) && berkas[0]) isi.unshift({ type: 'image', data: readFileSync(berkas[0]).toString('base64'), mimeType: format === 'png' ? 'image/png' : 'image/jpeg' });
  return { content: isi };
});

alat('canva_impor', 'Impor berkas lokal (PDF, PPTX, DOCX, AI, PSD, Keynote, dll.) menjadi desain Canva yang bisa diedit (REST design-imports).', {
  path: z.string(), judul: z.string(),
}, async ({ path, judul }) => {
  const d = await canva(['api', 'design-imports', 'create', '--file', resolve(path), '--title', judul], { timeoutMs: 300000 });
  const job = await tungguJob(['api', 'design-imports', 'get', '--job-id', d.job.id]);
  return teks(job.result?.designs?.map((x) => ({ id: x.id, judul: x.title, edit: x.urls?.edit_url })) ?? job);
});

alat('canva_unggah_aset', 'Unggah berkas lokal (gambar/video/audio) ke perpustakaan media Canva lewat REST; kembalikan asset id.', {
  path: z.string(), nama: z.string().optional(),
}, async ({ path, nama }) => {
  const p = resolve(path);
  const d = await canva(['api', 'assets', 'create-upload', '--file', p, '--name', nama || p.split(/[\\/]/).pop()], { timeoutMs: 300000 });
  const job = await tungguJob(['api', 'assets', 'get-upload', '--job-id', d.job.id]);
  return teks(job.asset ?? job);
});

const transport = new StdioServerTransport();
await server.connect(transport);
