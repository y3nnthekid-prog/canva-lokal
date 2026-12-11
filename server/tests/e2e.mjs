// Uji ujung ke ujung: panggil setiap alat MCP canva-lokal seperti Claude memanggilnya, lalu periksa hasilnya.
// Syarat: Canva (desktop/Brave) jalan dengan port debugging, sebuah DESAIN UJI terbuka, app jembatan aktif.
// pakai:  node tests/e2e.mjs [--rest-tulis]
//   --rest-tulis  juga uji alat REST yang MENAMBAH isi akun (buat desain, impor, unggah aset).
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';

const here = dirname(fileURLToPath(import.meta.url));
const FOTO = join(here, 'data', 'foto-uji.png');
const restTulis = process.argv.includes('--rest-tulis');
const c = new Client({ name: 'e2e', version: '0' });
await c.connect(new StdioClientTransport({ command: process.execPath, args: [join(here, '..', 'src', 'index.js')] }));

const hasil = [];
async function panggil(nama, args = {}) {
  const r = await c.callTool({ name: nama, arguments: args }, undefined, { timeout: 600000 });
  const t = r.content.filter((x) => x.type === 'text').map((x) => x.text).join('\n');
  if (r.isError) throw new Error(t);
  let data = t;
  try { data = JSON.parse(t); } catch { /* teks biasa */ }
  return { data, gambar: r.content.find((x) => x.type === 'image') };
}
async function uji(nama, fn) {
  const mulai = Date.now();
  try {
    const catatan = await fn();
    hasil.push({ nama, lulus: true, dtk: ((Date.now() - mulai) / 1000).toFixed(1), catatan: catatan ?? '' });
    console.log(`LULUS  ${nama}${catatan ? '  (' + catatan + ')' : ''}`);
  } catch (e) {
    hasil.push({ nama, lulus: false, dtk: ((Date.now() - mulai) / 1000).toFixed(1), catatan: e.message.split('\n')[0].slice(0, 200) });
    console.log(`GAGAL  ${nama}: ${e.message.split('\n')[0].slice(0, 300)}`);
  }
}
const harus = (kondisi, pesan) => { if (!kondisi) throw new Error(pesan); };
const TOKEN = `E2E${Date.now().toString(36).toUpperCase()}`;
let desainId;
let nomorUji; // nomor halaman uji; dipakai eksplisit karena "aktif" mengikuti halaman yang terlihat

await uji('canva_status', async () => {
  const { data } = await panggil('canva_status');
  harus(data.portHidup, 'port CDP mati');
  harus(/^\d/.test(String(data.jembatan)), 'jembatan: ' + data.jembatan);
  desainId = (data.tab.find((t) => /\/design\//.test(t.url))?.url.match(/design\/([A-Za-z0-9_-]+)/) || [])[1];
  return `jembatan v${data.jembatan}, desain ${desainId}`;
});
await uji('canva_daftar_halaman', async () => {
  const { data } = await panggil('canva_daftar_halaman');
  harus(data.halaman.length > 0, 'tidak ada halaman');
  return `${data.halaman.length} halaman`;
});
await uji('canva_tambah_halaman', async () => {
  const { data } = await panggil('canva_tambah_halaman', { judul: `e2e ${TOKEN}`, latar: { warna: '#FAF7EF' } });
  harus(data.id && data.nomor, 'tidak ada id/nomor halaman');
  nomorUji = data.nomor;
  return `halaman ${nomorUji}`;
});

let ops;
await uji('canva_jalankan: tambah semua jenis elemen + grup', async () => {
  const { data } = await panggil('canva_jalankan', {
    baca: true,
    ops: [
      { op: 'tambah_persegi', top: 0, left: 0, width: 1080, height: 300, warna: '#0F3D2E' },
      { op: 'tambah_teks', top: 90, left: 80, width: 900, font: 'Montserrat', fontSize: 64, fontWeight: 'bold', color: '#FFF', runs: [{ text: 'Judul ' }, { text: TOKEN, color: '#BFE07F' }] },
      { op: 'tambah_persegi', top: 360, left: 80, width: 400, height: 500, gambar: { path: FOTO }, garis: { tebal: 6, warna: '#8DC63F' } },
      { op: 'tambah_bentuk', top: 420, left: 600, width: 260, height: 260, viewBox: { top: 0, left: 0, width: 24, height: 24 }, paths: [{ d: 'M12 2 L22 22 L2 22 Z', warna: '#8DC63F' }] },
      { op: 'tambah_teks', top: 920, left: 80, width: 500, font: 'DM Serif Display', fontSize: 40, color: '#0f3d2e', text: 'Nama Penulis' },
      { op: 'tambah_persegi', top: 1020, left: 80, width: 240, height: 56, warna: '#8dc63f' },
      { op: 'tambah_teks', top: 1032, left: 80, width: 240, fontSize: 22, fontWeight: 'bold', textAlign: 'center', color: '#0f3d2e', text: 'Tombol' },
      { op: 'grup', targets: ['@5', '@6'] },
      { op: 'ubah', target: '@3', set: { rotation: 15, transparency: 0.2 } },
    ],
  });
  ops = data;
  const jenis = data.halaman.elemen.map((e) => e.type);
  harus(jenis.filter((t) => t === 'rect').length >= 2 && jenis.includes('shape') && jenis.includes('group') && jenis.includes('text'), 'jenis elemen kurang: ' + jenis);
  const bentuk = data.halaman.elemen.find((e) => e.type === 'shape');
  harus(Math.round(bentuk.rotation) === 15, 'rotasi tidak terpasang');
  return jenis.join(',');
});

await uji('canva_jalankan: ubah, format, ganti teks, urutan, ukuran, cari-ganti', async () => {
  const { data } = await panggil('canva_jalankan', {
    baca: true,
    halaman: nomorUji,
    ops: [
      { op: 'ubah', target: { cariTeks: 'Nama Penulis' }, set: { left: 120 } },
      { op: 'format_teks', target: { cariTeks: 'Nama Penulis' }, cocok: 'Penulis', inline: { fontStyle: 'italic', color: '#2E7D32' } },
      { op: 'ganti_teks', target: { cariTeks: 'Nama Penulis' }, cocok: 'Nama', text: 'Fulan' },
      { op: 'ubah', target: { cariTeks: 'Fulan' }, set: { width: 700 } },
      { op: 'urutan', target: { type: 'shape' }, z: 'bawah' },
      { op: 'cari_ganti', cari: 'Tombol', ganti: 'Tunaikan' },
    ],
  });
  const el = data.halaman.elemen;
  const nama = el.find((e) => e.type === 'text' && e.text.plain.includes('Fulan'));
  harus(nama && nama.left === 120 && Math.round(nama.width) === 700, 'posisi/ukuran nama salah');
  harus(el[0].type === 'shape', 'bentuk tidak pindah ke paling bawah');
  const grup = el.find((e) => e.type === 'group');
  harus(grup.isi.some((x) => x.text?.plain === 'Tunaikan'), 'cari_ganti di dalam grup gagal');
});

await uji('canva_jalankan: pisah_grup lalu hapus', async () => {
  const { data } = await panggil('canva_jalankan', { baca: true, halaman: nomorUji, ops: [{ op: 'pisah_grup', target: { type: 'group' } }, { op: 'hapus', target: { cariTeks: 'Tunaikan' } }] });
  harus(!data.halaman.elemen.some((e) => e.type === 'group'), 'grup masih ada');
  harus(!data.halaman.elemen.some((e) => e.text?.plain === 'Tunaikan'), 'teks tidak terhapus');
});

await uji('canva_jalankan: latar halaman (op latar)', async () => {
  const { data } = await panggil('canva_jalankan', { baca: true, halaman: nomorUji, ops: [{ op: 'latar', warna: '#F5F0E4' }] });
  harus(data.halaman.latar.warna === '#f5f0e4', 'latar: ' + JSON.stringify(data.halaman.latar));
});

await uji('canva_latar_halaman_aktif', async () => {
  await panggil('canva_latar_halaman_aktif', { warna: '#EEF5E6' });
  const { data } = await panggil('canva_baca');
  harus(data.latar.warna === '#eef5e6', 'latar: ' + JSON.stringify(data.latar));
});

await uji('canva_tambah_di_titik: tabel', async () => {
  const rows = [['Program', 'Target'], ['Zakat', '120'], ['Infak', '80']].map((r) => ({ cells: r.map((v) => ({ type: 'string', value: v })) }));
  await panggil('canva_tambah_di_titik', { elemen: { type: 'table', rows, top: 1150, left: 600, width: 400, height: 150 } });
  const { data } = await panggil('canva_baca');
  return 'jenis: ' + data.elemen.map((e) => e.type).join(',');
});

await uji('canva_tambah_di_titik: gambar', async () => {
  const { data } = await panggil('canva_tambah_di_titik', { elemen: { type: 'image', sumber: { path: FOTO }, altText: { text: 'foto uji', decorative: false }, top: 10, left: 10, width: 80, height: 100 } });
  return JSON.stringify(data).slice(0, 80);
});

await uji('canva_baca: semua halaman', async () => {
  const { data } = await panggil('canva_baca', { halaman: 'semua' });
  harus(Array.isArray(data) && data.length > 1, 'bukan daftar halaman');
  return `${data.length} halaman, ${data.reduce((n, h) => n + (h.elemen?.length || 0), 0)} elemen`;
});

await uji('canva_jalankan: cari_ganti lintas semua halaman', async () => {
  const { data } = await panggil('canva_jalankan', { halaman: 'semua', ops: [{ op: 'cari_ganti', cari: TOKEN, ganti: TOKEN + 'X' }] });
  const n = data.reduce((s, h) => s + h.hasil[0].jumlah, 0);
  harus(n === 1, `jumlah ganti ${n}, seharusnya 1`);
});

await uji('canva_tangkap_url (example.com)', async () => {
  const { data } = await panggil('canva_tangkap_url', { url: 'https://example.com', lebar_web: 1080, tinggi_web: 800 });
  harus(data.halaman && data.teks > 0, 'tidak ada teks tertangkap');
  return `halaman ${data.halaman}, ${data.op} op, ${data.teks} teks, ${data.gambar} gambar`;
});

await uji('canva_jalankan per_halaman', async () => {
  const { data: hal } = await panggil('canva_tambah_halaman', { judul: `per ${TOKEN}` });
  const { data } = await panggil('canva_jalankan', { per_halaman: { [String(hal.nomor)]: [{ op: 'tambah_persegi', top: 20, left: 20, width: 200, height: 60, warna: '#8DC63F' }, { op: 'tambah_teks', top: 35, left: 20, width: 200, fontSize: 20, textAlign: 'center', text: 'NAMA' }] } });
  harus(data[0].hasil.length === 2, 'hasil per_halaman kurang');
  nomorUji = hal.nomor;
});
await uji('canva_duplikat_halaman', async () => {
  const { data } = await panggil('canva_duplikat_halaman', { halaman: nomorUji, jumlah: 2 });
  harus(data.halaman_baru.length === 2, 'halaman baru bukan 2');
  return data.halaman_baru.join(',');
});
await uji('canva_isi_massal + pas + pratinjau', async () => {
  const { data, gambar } = await panggil('canva_isi_massal', { halaman_sumber: nomorUji, data: [{ NAMA: 'Ayu' }, { NAMA: 'Nama Yang Sangat Panjang Sekali' }] });
  harus(data.diganti.every((d) => d.jumlah === 1), 'teks tidak terganti: ' + JSON.stringify(data.diganti));
  harus(data.teks_diperkecil.length >= 1, 'teks panjang tidak diperkecil');
  harus(gambar, 'tidak ada pratinjau');
  return `${data.detik} dtk`;
});
await uji('canva_pratinjau', async () => {
  const { gambar } = await panggil('canva_pratinjau', { halaman: [1, 2], lebar: 200 });
  harus(gambar && gambar.data.length > 1000, 'pratinjau kosong');
});

await uji('canva_unggah_gambar', async () => {
  const { data } = await panggil('canva_unggah_gambar', { path: FOTO, nama: 'canva-lokal uji' });
  harus(data.imageRef, 'tidak ada imageRef');
  return data.imageRef;
});
await uji('canva_cari_font', async () => {
  const { data } = await panggil('canva_cari_font', { nama: 'Poppins' });
  harus(/poppins/i.test(data.name), 'font tidak cocok: ' + data.name);
  return `${data.name}, ${data.weights?.length ?? '?'} bobot`;
});
await uji('canva_seleksi', async () => {
  const { data } = await panggil('canva_seleksi');
  return JSON.stringify(data).slice(0, 60);
});
await uji('canva_eksekusi', async () => {
  const { data } = await panggil('canva_eksekusi', { kode: 'const m = await sdk.design.getDesignMetadata(); return { judul: m.title, halaman: m.pageMetadata.length };' });
  harus(data.halaman > 0, 'metadata kosong');
  return `${data.judul}, ${data.halaman} halaman`;
});

await uji('canva_ui_cari + canva_ui_tombol', async () => {
  const { data } = await panggil('canva_ui_cari', { teks: 'Share' });
  harus(Array.isArray(data) ? data.length : data, 'tombol Share tidak ditemukan');
  await panggil('canva_ui_tombol', { kunci: 'Escape' });
});
await uji('canva_tangkap_layar', async () => {
  const f = join(mkdtempSync(join(tmpdir(), 'canva-e2e-')), 'layar.jpg');
  const { gambar } = await panggil('canva_tangkap_layar', { simpan: f });
  harus(gambar && gambar.data.length > 1000, 'gambar kosong');
});

await uji('canva_cari_desain', async () => {
  const { data } = await panggil('canva_cari_desain', { batas: 5, urut: 'modified_descending' });
  harus(data.length > 0, 'tidak ada desain');
  return `${data.length} desain`;
});
await uji('canva_api: users profile', async () => {
  const { data } = await panggil('canva_api', { args: ['users', 'capabilities'] });
  return 'capabilities: ' + JSON.stringify(data).slice(0, 80);
});
if (desainId) {
  await uji('canva_ekspor png', async () => {
    const { data, gambar } = await panggil('canva_ekspor', { desain: desainId, format: 'png', lebar: 540, halaman: [1] });
    harus(gambar && data.berkas.length === 1, 'ekspor tidak menghasilkan gambar');
  });
  await uji('canva_ekspor pdf', async () => {
    const { data } = await panggil('canva_ekspor', { desain: desainId, format: 'pdf', halaman: [1, 2] });
    harus(data.berkas[0].endsWith('.pdf'), 'bukan pdf');
  });
}

if (restTulis) {
  let baru;
  await uji('canva_buat_desain (tanpa buka)', async () => {
    const { data } = await panggil('canva_buat_desain', { judul: `canva-lokal uji ${TOKEN}`, lebar: 1080, tinggi: 1350, buka: false });
    baru = data.id;
    harus(baru, 'tidak ada id');
    return baru;
  });
  await uji('canva_unggah_aset', async () => {
    const { data } = await panggil('canva_unggah_aset', { path: FOTO, nama: `canva-lokal uji ${TOKEN}` });
    harus(data.id, 'tidak ada asset id');
  });
  await uji('canva_impor (ekspor pptx lalu impor balik)', async () => {
    const { data } = await panggil('canva_ekspor', { desain: desainId, format: 'pptx', halaman: [1], tampilkan: false });
    const { data: imp } = await panggil('canva_impor', { path: data.berkas[0], judul: `canva-lokal uji impor ${TOKEN}` });
    harus(Array.isArray(imp) && imp[0]?.id, 'impor gagal: ' + JSON.stringify(imp).slice(0, 120));
  });
}

await c.close();
const lulus = hasil.filter((h) => h.lulus).length;
console.log(`\n${lulus}/${hasil.length} lulus`);
writeFileSync(join(here, 'hasil-e2e.json'), JSON.stringify({ waktu: new Date().toISOString(), hasil }, null, 1));
process.exitCode = lulus === hasil.length ? 0 : 1;
