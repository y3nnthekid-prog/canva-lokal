# canva-lokal

Mengedit Canva secara penuh dari Claude (atau klien MCP mana pun): buat, baca, ubah, hapus elemen; teks dengan format per potongan; bentuk SVG; gambar lokal; tabel; grup; urutan lapisan; latar; halaman; cari-ganti lintas halaman; tangkap halaman web menjadi desain; ekspor, impor, resize, dan seluruh REST Connect API. Tanpa server di internet dan tanpa menyimpan token.

> **English summary.** `canva-lokal` is a local MCP server that gives an AI agent full editing control over Canva. A tiny Canva app (`app/`) exposes the Apps SDK Design Editing API on `window.__canvaLokal` inside the editor; the MCP server (`server/`) drives it through the Chrome DevTools Protocol of the Canva desktop app or a Chromium browser, adds UI automation for features outside the SDK, and wraps the official Canva CLI for the REST Connect API (export, import, resize, generate, comments, folders, autofill). 30 tools, end-to-end tested; bulk cards (duplicate a page, fill names, auto-fit text, preview) run in a single call. MIT (see licensing note for `app/`).

## Cara kerjanya

```
Claude ──MCP stdio──▶ server/ (Node)
                        ├─ CDP ──▶ Canva desktop / Brave / Chrome
                        │            └─ iframe app "canva-lokal-bridge" ── Apps SDK (openDesign, addPage, upload, fonts)
                        │            └─ DOM editor (klik, ketik, tangkap layar)
                        └─ spawn ──▶ Canva CLI resmi `canva api …` (REST Connect API, login OAuth milik user)
```

- Evaluasi DevTools tidak terkena CSP iframe app, jadi app tidak perlu membuka koneksi jaringan apa pun.
- Semua edit memakai API resmi Canva (Design Editing API), jadi hasilnya elemen Canva asli yang bisa diedit, di-undo, dan tersimpan otomatis.

## Alat MCP

| Kelompok | Alat |
|---|---|
| **Sekali panggil** | `canva_isi_massal` (gandakan halaman + ganti teks per baris data + pas teks + pratinjau), `canva_duplikat_halaman`, `canva_pratinjau` (tanpa REST) |
| Sesi | `canva_status`, `canva_luncurkan`, `canva_buka_desain`, `canva_pastikan_jembatan`, `canva_muat_ulang` |
| Baca | `canva_daftar_halaman`, `canva_baca`, `canva_seleksi`, `canva_tangkap_layar` |
| Edit | `canva_jalankan` (batch op: tambah_teks, tambah_persegi, tambah_bentuk, tambah_embed, ubah, ganti_teks, format_teks, hapus, urutan, grup, pisah_grup, latar, cari_ganti), `canva_tambah_halaman`, `canva_tambah_di_titik` (tabel, gambar, video), `canva_latar_halaman_aktif`, `canva_unggah_gambar`, `canva_cari_font`, `canva_eksekusi` |
| Web ke Canva | `canva_tangkap_url` |
| UI editor | `canva_ui_cari`, `canva_ui_klik`, `canva_ui_ketik`, `canva_ui_tombol` |
| REST | `canva_api` (semua perintah `canva api`, opsi `tunggu` untuk job asinkron), `canva_buat_desain`, `canva_cari_desain`, `canva_ekspor`, `canva_impor`, `canva_unggah_aset` |

Contoh satu panggilan `canva_jalankan`:

```json
{"halaman": 1, "ops": [
  {"op": "latar", "warna": "#F5F0E4"},
  {"op": "tambah_persegi", "top": 0, "left": 0, "width": 1080, "height": 420, "warna": "#0F3D2E"},
  {"op": "tambah_teks", "top": 110, "left": 84, "width": 912, "font": "Montserrat", "fontSize": 78,
   "fontWeight": "bold", "color": "#FFFFFF", "runs": [{"text": "Judul "}, {"text": "sorotan", "color": "#BFE07F"}]},
  {"op": "tambah_persegi", "top": 470, "left": 84, "width": 420, "height": 525,
   "gambar": {"path": "C:/foto.jpg"}, "garis": {"tebal": 8, "warna": "#8DC63F"}},
  {"op": "grup", "targets": ["@1", "@2"]}
]}
```

`"@n"` menunjuk elemen yang dibuat op ke-n di batch yang sama. Dokumentasi lengkap op ada di deskripsi alat `canva_jalankan` (`server/src/index.js`).

## Pemasangan cepat (Windows)

Syarat: [Node.js 22+](https://nodejs.org), [Git](https://git-scm.com), [Claude Code](https://claude.com/claude-code), aplikasi Canva desktop, dan akun Canva.

```powershell
git clone https://github.com/y3nnthekid-prog/canva-lokal
cd canva-lokal
powershell -ExecutionPolicy Bypass -File pasang.ps1
```

Pemasang menyiapkan server, skill, login Canva, app jembatan di akun Canva **Anda sendiri**, MCP, dan pintasan "Canva (canva-lokal)". Anda hanya menekan **Allow** saat login dan **Open** saat app pertama dibuka. Memperbarui: `git pull`, lalu jalankan `pasang.ps1` lagi.

**Keamanan.** Selama Canva dibuka lewat pintasan itu, program lain di komputer yang sama bisa mengendalikan jendela Canva lewat port 9340 (hanya lokal, tidak terbuka ke jaringan). Pakai pintasan Canva biasa bila sedang tidak memakai canva-lokal.

## Pemasangan manual

Untuk macOS/Linux atau bila ingin tahu tiap langkahnya. Saat ini hanya Windows yang sudah diuji.

1. **Canva CLI dan login** (OAuth di browser, token disimpan CLI, tidak dibaca server ini):
   ```
   npm install -g @canva/cli@latest
   canva login
   ```
2. **Server MCP**:
   ```
   cd server && npm install
   claude mcp add canva-lokal --scope user -- node "<repo>/server/src/index.js"
   ```
3. **App jembatan** di akun Canva Anda sendiri (gratis, status pengembangan, tidak perlu disubmit):
   - Buat app di [Developer Portal](https://www.canva.com/developers/apps) (nama bebas, mis. `canva-lokal-bridge`), salin App ID-nya.
   - ```
     cd app && npm install
     canva apps link --app-id <APP_ID> --force
     canva apps config push --strategy local
     canva apps upload --drift-strategy push
     canva apps preview
     ```
   - Di tab pratinjau, tekan **Open** sekali. Setelah itu app tersemat di rel kiri editor dan server membukanya sendiri.
   - Bila nama app Anda bukan `canva-lokal-bridge`, set `CANVA_LOKAL_APP_NAMA=<nama>` untuk server.
4. **Nyalakan Canva dengan port debugging** dan cek semuanya:
   ```
   node server/src/siapkan.mjs --pasang-pintasan    # sekali: pintasan "Canva (canva-lokal)" di Start Menu dan Desktop
   node server/src/siapkan.mjs --target desktop     # atau --target brave
   ```
   Setelah itu cukup buka Canva lewat pintasan tersebut.
   Canva desktop hanya menerima flag debugging bila SEMUA prosesnya ditutup dulu (`--paksa-tutup` menutupnya untuk Anda; desain tersimpan otomatis). Chromium 136+ melarang debugging di profil bawaan, jadi target `brave` memakai profil khusus di `~/.canva-lokal/brave-profil` (login Canva sekali di sana).

Variabel lingkungan opsional: `CANVA_LOKAL_PORT` (bawaan 9340), `CANVA_DESKTOP_EXE`, `CANVA_BRAVE_EXE`, `CANVA_CLI_JS`, `CANVA_LOKAL_HEADLESS` (Edge/Chrome untuk `canva_tangkap_url`), `CANVA_LOKAL_HASIL` (folder ekspor dan tangkapan layar, bawaan `~/canva-lokal-hasil`), `CANVA_LOKAL_PROFIL` (profil Brave khusus).

## Uji

```
node server/tests/e2e.mjs               # 27 langkah, pada desain yang sedang terbuka (pakai desain uji!)
node server/tests/e2e.mjs --rest-tulis  # + buat desain, unggah aset, impor PPTX (menambah isi akun)
node server/tests/klien.mjs <alat> '<json>'   # panggil satu alat
```

## Batas dan perilaku Canva yang ditemukan saat pengujian

- Indeks elemen 0 = lapisan paling bawah. Lebar/tinggi elemen readonly, jadi mengubah ukuran = membuat ulang elemen di lapisan yang sama (dilakukan otomatis).
- Setelah `group`/`ungroup`, perubahan lain di sesi yang sama ditolak (`internal_error`); menggrup teks yang baru dibuat di sesi yang sama juga. `canva_jalankan` otomatis menjalankan grup di sesi tersendiri dan membawa rujukan `@n` lintas sesi.
- `colorContainer.set` menolak hex huruf besar; jembatan menormalkan semua warna.
- Sesi `openDesign` kedaluwarsa dalam 1 menit dan hanya satu yang boleh terbuka; gambar dan font disiapkan sebelum sesi dibuka, dan server mengulang otomatis saat sesi lain masih terkunci.
- "Halaman aktif" = halaman yang sedang terlihat; untuk kerja beruntun kirim nomor halaman.
- Tabel lewat `addElementAtPoint` wajib punya kotak lengkap (height diperkirakan otomatis). Tabel dibaca sebagai tipe `unsupported`.
- Unggahan SVG macet di Canva; `canva_tangkap_url` merasterkan SVG ke PNG.
- Font Pro, animasi, efek, hapus latar di editor: di luar Apps SDK, pakai alat `canva_ui_*` (atau REST `image-transformations` untuk hapus latar).
- Aplikasi desktop Canva tidak bisa memuat dev server `localhost`; app jembatan selalu lewat bundel yang diunggah (`canva apps upload`).

## Kecepatan, dan kenapa bukan Rust

Waktu kerja habis di sesi editor Canva, jaringan, dan peluncuran Canva CLI, bukan di CPU server (server hanya meneruskan JSON). Menulis ulang server dengan Rust hanya menghemat sekitar 0,1 dtk saat mulai, sedangkan app jembatan tetap harus TypeScript karena berjalan di dalam Canva. Yang benar-benar mempercepat:

- sesi jembatan di-cache; sesi yang terkunci atau kena batas laju diulang mulai 250 ms (dulu 8 dtk), hanya bila sesi belum sempat mulai;
- `canva_status` tidak memanggil REST; pratinjau memakai tangkapan kanvas editor, bukan ekspor REST;
- pekerjaan massal dalam satu panggilan (`canva_isi_massal`, `per_halaman`), dengan ukuran huruf dicari biner di satu sesi;
- login CLI tersimpan terenkripsi, jadi REST tetap lewat CLI (4 s.d. 15 dtk per panggilan, ekspor sekitar 15 dtk); polling job dibuat lebih rapat.

## Lisensi

Kode di repo ini MIT (`LICENSE`). Folder `app/` dibuat dari starter kit resmi Canva; berkas boilerplate-nya tunduk pada lisensi Canva di `app/LICENSE.md` (penggunaan untuk membangun app di ekosistem Canva). Proyek ini tidak berafiliasi dengan Canva.
