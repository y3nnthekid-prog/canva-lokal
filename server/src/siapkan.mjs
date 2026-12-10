#!/usr/bin/env node
// Siapkan canva-lokal sekali jalan, aman diulang:
//   node server/src/siapkan.mjs [--target desktop|brave] [--paksa-tutup] [--desain <ID atau URL>] [--pasang-pintasan]
// 1) nyalakan Canva dengan port debugging (desktop: hanya bila semua proses Canva ditutup dulu),
// 2) cek login Canva CLI, 3) buka desain (opsional), 4) pastikan app jembatan aktif.
// Keluaran: laporan JSON + daftar hal yang harus dikerjakan user (bila ada).
import { Koneksi, luncurkan, lokasi, flagCanva } from './canva.js';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { portHidup } from './cdp.js';
import { canva } from './rest.js';

const argv = process.argv.slice(2);
const opsi = (nama) => { const i = argv.indexOf(nama); return i >= 0 ? argv[i + 1] : undefined; };
const target = opsi('--target') || process.env.CANVA_LOKAL_TARGET || 'desktop';
const paksaTutup = argv.includes('--paksa-tutup');
const desain = opsi('--desain');
const k = new Koneksi();
const laporan = { port: k.port, target, langkahUser: [] };

// Pintasan "Canva (canva-lokal)" di Start Menu dan Desktop: selalu membuka Canva dengan port
// debugging, jadi Canva tidak perlu ditutup paksa lagi. Pintasan Canva bawaan tidak diubah.
const hanyaPintasan = argv.includes('--hanya-pintasan');
if ((argv.includes('--pasang-pintasan') || hanyaPintasan) && process.platform === 'win32') {
  if (!existsSync(lokasi.desktop)) laporan.pintasan = 'Canva desktop tidak ditemukan: ' + lokasi.desktop;
  else {
    const ps = `$w = New-Object -ComObject WScript.Shell
foreach ($d in @([Environment]::GetFolderPath('Programs'), [Environment]::GetFolderPath('Desktop'))) {
  $s = $w.CreateShortcut((Join-Path $d 'Canva (canva-lokal).lnk'))
  $s.TargetPath = '${lokasi.desktop.replace(/'/g, "''")}'
  $s.Arguments = '${flagCanva(k.port).join(' ')}'
  $s.WorkingDirectory = '${lokasi.desktop.replace(/[\\/][^\\/]+$/, '').replace(/'/g, "''")}'
  $s.IconLocation = '${lokasi.desktop.replace(/'/g, "''")},0'
  $s.Description = 'Canva dengan port debugging untuk canva-lokal'
  $s.Save()
  Write-Output (Join-Path $d 'Canva (canva-lokal).lnk')
}`;
    laporan.pintasan = execFileSync('powershell', ['-NoProfile', '-Command', ps], { encoding: 'utf8' }).trim().split(/\r?\n/);
  }
}

if (hanyaPintasan) { console.log(JSON.stringify({ pintasan: laporan.pintasan }, null, 1)); process.exit(0); }

try {
  laporan.canva = await luncurkan({ target, port: k.port, paksaTutup });
} catch (e) {
  laporan.canva = 'gagal: ' + e.message;
  if (/tanpa port debugging/.test(e.message)) laporan.langkahUser.push('Tutup aplikasi Canva sepenuhnya, atau jalankan lagi dengan --paksa-tutup (Canva menyimpan otomatis).');
}

try {
  const p = await canva(['api', 'users', 'me']);
  laporan.cli = p ? 'login' : 'belum';
} catch (e) {
  laporan.cli = 'belum: ' + e.message.slice(0, 120);
  laporan.langkahUser.push('Login Canva CLI: jalankan "canva login" lalu tekan Allow di browser.');
}

if (await portHidup(k.port)) {
  if (desain) {
    try { laporan.desain = await k.bukaDesain(desain); } catch (e) { laporan.desain = 'gagal: ' + e.message; }
  }
  try {
    const tabs = await k.daftarTab();
    laporan.tabEditor = tabs.filter((t) => /\/design\//.test(t.url)).length;
    if (!laporan.tabEditor) laporan.langkahUser.push('Buka sebuah desain di Canva (atau jalankan lagi dengan --desain <ID>).');
    else {
      const f = await k.jembatan(undefined, { tungguMs: 30000 });
      laporan.jembatan = f.versi;
    }
  } catch (e) {
    laporan.jembatan = 'tidak aktif: ' + e.message;
    laporan.langkahUser.push('Bila app canva-lokal-bridge belum pernah dibuka di akun ini: buka URL pratinjau dari "canva apps preview" sekali dan tekan Open.');
  }
}

k.tutup();
laporan.siap = !laporan.langkahUser.length && typeof laporan.jembatan === 'string' && /^\d/.test(laporan.jembatan);
console.log(JSON.stringify(laporan, null, 1));
process.exit(laporan.siap ? 0 : 1);
