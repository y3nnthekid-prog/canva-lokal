---
name: canva-lokal
description: Mengedit Canva secara penuh dari Claude lewat MCP lokal canva-lokal (app jembatan Apps SDK di editor + Chrome DevTools Protocol + Canva CLI REST + klik UI). Pakai setiap kali user minta apa pun di Canva - membuat desain/postingan/carousel/poster, menambah atau mengubah teks, bentuk, gambar, tabel, latar, halaman, grup, urutan lapisan, font, cari-ganti teks lintas halaman, membaca isi desain, tangkapan layar, ekspor PNG/JPG/PDF/PPTX/MP4, impor PDF/PPTX, unggah aset, cari desain - juga bila user menempel tautan canva.com/design. Alat mcp__canva-lokal__canva_*.
---

# canva-lokal: edit Canva total dari Claude

Server MCP `canva-lokal` (repo `<repo>` = folder hasil clone canva-lokal, terdaftar user scope) menggabungkan empat jalur:

| Jalur | Untuk | Alat |
|---|---|---|
| **Jembatan editor** (app `canva-lokal-bridge` di panel editor, dipanggil lewat CDP) | semua edit elemen, baca isi, unggah gambar, font, halaman | `canva_jalankan`, `canva_baca`, `canva_tambah_halaman`, `canva_tambah_di_titik`, `canva_unggah_gambar`, `canva_cari_font`, `canva_eksekusi` |
| **UI editor** (CDP) | tangkapan layar dan fitur di luar SDK (animasi, Magic Resize, hapus latar, font Pro, menu File) | `canva_tangkap_layar`, `canva_ui_cari`, `canva_ui_klik`, `canva_ui_ketik`, `canva_ui_tombol` |
| **REST** (Canva CLI resmi, login OAuth user) | buat desain, cari, ekspor tanpa dialog, impor, unggah aset, resize, generate AI, hapus latar, merge, folder, komentar, autofill | `canva_buat_desain`, `canva_cari_desain`, `canva_ekspor`, `canva_impor`, `canva_unggah_aset`, `canva_api` (opsi `tunggu:true` untuk job asinkron) |
| **Web ke Canva** (Edge headless + jembatan) | bangun ulang halaman web (https/localhost) sebagai halaman Canva yang bisa diedit | `canva_tangkap_url {url, lebar_web, lebar_canva, selector}` |
| **MCP resmi Canva** (konektor `plugin:marketing:canva`, user otorisasi lewat /mcp) | generate desain AI dari prompt | lihat `references/peta-alat.md` |

Peta lengkap kemampuan Canva ke alat lokal ada di `references/peta-alat.md`; hasil uji, batas, dan jebakan di `references/hasil-uji.md`.

## Alur sekali jalan

1. **Siapkan** (aman diulang):
   ```
   node "<repo>\server\src\siapkan.mjs" [--desain <ID/URL>] [--target desktop|brave] [--paksa-tutup]
   ```
   Melaporkan `siap: true` atau `langkahUser` yang harus dikerjakan user. Canva desktop hanya mau membuka port debugging bila SEMUA prosesnya ditutup dulu: kalau Canva sedang jalan tanpa port, tanya user dulu sebelum `--paksa-tutup` (desain tersimpan otomatis, tapi jendela user tertutup).
2. **Status**: `canva_status` (port, tab editor, versi jembatan, login CLI).
3. **Desain uji / desain baru**: `canva_buat_desain {judul, lebar, tinggi}` (terbuka otomatis) atau `canva_buka_desain {desain}`. Jangan mengedit desain kerja user tanpa diminta; bila ragu, duplikat dulu atau buat desain baru.
4. **Baca dulu**: `canva_baca` (halaman aktif) atau `{halaman: n | "semua"}`.
5. **Edit** dengan `canva_jalankan` (satu panggilan berisi banyak op; lihat di bawah).
6. **Verifikasi**: `canva_ekspor {desain, format:"png", halaman:[n], lebar:540}` lalu lihat gambarnya (render bersih); `canva_tangkap_layar` untuk melihat editor. Maksimal 3 putaran perbaikan. Kirim hasil akhir ke user dengan SendUserFile.

## canva_jalankan: aturan yang wajib diingat

- **Tunjuk elemen baru dengan `"@n"`** (= elemen hasil op ke-n di batch yang sama, mulai 0). Indeks biasa ("5") bergeser bila halaman sudah berisi; pakai indeks hanya dari hasil `canva_baca` terbaru.
- Indeks 0 = lapisan PALING BAWAH; elemen baru masuk paling atas. Anak grup: `"3.1"`. Pemilih lain: `{cariTeks:"Judul"}`, `{type:"shape", nth:0}`.
- **Kunci halaman**: `halaman` default `"aktif"` = halaman yang sedang TERLIHAT di editor, bisa berubah bila user/editor menggulir. Untuk kerja beruntun, ambil `nomor` dari `canva_tambah_halaman` atau `canva_daftar_halaman` lalu kirim `halaman: <nomor>`.
- `grup` / `pisah_grup` otomatis dijalankan di sesi Canva tersendiri (batas Canva); boleh dicampur dengan op lain di batch yang sama.
- Ukuran (width/height) di Canva readonly: `ubah` dengan width/height membuat ulang elemen di lapisan yang sama (hasil `dibuatUlang: true`).
- Gambar: `{path:"C:/foto.jpg"}` lokal otomatis jadi data URL dan diunggah sebelum sesi dibuka. Font: nama keluarga (`"Montserrat"`), diterapkan per paragraf; font Pro tidak bisa dipakai app (pakai `canva_ui_*`).
- Warna hex apa pun; jembatan menormalkan ke huruf kecil (Canva menolak hex huruf besar).
- Tabel (`canva_tambah_di_titik`) tidak bisa diposisikan; untuk jadwal di poster pakai baris teks. Periksa juga teks berwarna sama dengan bentuk di belakangnya (huruf bisa tenggelam).
- Batch gagal = tidak ada yang tersimpan untuk segmen itu; pesan galat menyebut `op #i (nama)`. Bila muncul "session is already open", server menunggu dan mengulang sendiri.

Contoh postingan 1080x1350:
```json
{"halaman": 1, "baca": true, "ops": [
 {"op":"latar","warna":"#F5F0E4"},
 {"op":"tambah_persegi","top":0,"left":0,"width":1080,"height":420,"warna":"#0F3D2E"},
 {"op":"tambah_teks","top":110,"left":84,"width":912,"font":"Montserrat","fontSize":78,"fontWeight":"bold","color":"#FFFFFF","runs":[{"text":"Judul "},{"text":"sorotan","color":"#BFE07F"}]},
 {"op":"tambah_persegi","top":470,"left":84,"width":420,"height":525,"gambar":{"path":"C:/foto.jpg"},"garis":{"tebal":8,"warna":"#8DC63F"}},
 {"op":"tambah_persegi","top":1240,"left":84,"width":260,"height":56,"warna":"#8DC63F"},
 {"op":"tambah_teks","top":1252,"left":84,"width":260,"fontSize":24,"fontWeight":"bold","textAlign":"center","text":"Tombol"},
 {"op":"grup","targets":["@4","@5"]}
]}
```

## Hal yang hanya bisa dikerjakan user

- `canva login` (tekan Allow di browser) sekali per komputer.
- Pertama kali app jembatan dipakai di akun: buka URL pratinjau (`canva apps preview` di folder `app`) dan tekan **Open**.
- Login Canva sekali di profil Brave khusus bila memakai target `brave`.
- Otorisasi konektor Canva resmi lewat `/mcp` bila butuh generate desain AI.

## Bila ada yang macet

- Jembatan tidak aktif: `canva_pastikan_jembatan`, lalu `canva_muat_ulang`. Tombol app di rel kiri berteks `canva-lokal-bridge` (aria-label kosong, sering di luar layar); server menggulir dan mengekliknya sendiri.
- Setelah mengubah `app/src/bridge.ts`: naikkan `VERSI`, `npx tsc --noEmit`, `canva apps upload --drift-strategy push` (di folder `app`), lalu `canva_muat_ulang`. Aplikasi desktop TIDAK bisa memuat dev server localhost; selalu lewat bundel unggahan.
- REST lambat atau timeout: CLI memanggil api.canva.com tiap kali (bisa 15+ dtk saat jaringan lambat). Ulangi sekali sebelum menyimpulkan gagal.
- Uji ulang semuanya: `node server/tests/e2e.mjs` (tambah `--rest-tulis` untuk buat desain, impor, unggah aset).
