---
name: canva-lokal
description: Mengedit Canva secara penuh dan cepat dari Claude lewat MCP lokal canva-lokal (app jembatan Apps SDK di editor + Chrome DevTools Protocol + Canva CLI REST + klik UI). Pakai setiap kali user minta apa pun di Canva - membuat desain/postingan/carousel/poster, menggandakan kartu atau sertifikat dan mengganti nama/jabatan massal, mengubah teks, bentuk, gambar, latar, halaman, grup, urutan lapisan, font, cari-ganti lintas halaman, membaca isi desain, pratinjau, ekspor PNG/JPG/PDF/PPTX/MP4, impor PDF/PPTX, unggah aset, cari desain, resize - juga bila user menempel tautan canva.com/design atau canva.link. Alat mcp__canva-lokal__canva_*.
---

# canva-lokal: edit Canva cepat dari Claude

Server MCP `canva-lokal` (repo `<repo>` = folder hasil clone canva-lokal). Edit di editor hanya 0,1 s.d. 1 dtk; yang lambat adalah REST (4 s.d. 15 dtk per panggilan), jadi **pratinjau pakai `canva_pratinjau`, ekspor REST hanya untuk berkas final**, dan **satu tugas = sesedikit mungkin panggilan**.

## Mulai

`canva_status` (instan). Port mati: minta user menutup Canva lalu membukanya lewat pintasan **"Canva (canva-lokal)"** (Start Menu/Desktop; pasang dengan `node "<repo>\server\src\siapkan.mjs" --pasang-pintasan`). `canva_luncurkan {paksa_tutup:true}` hanya dengan izin user.
Tautan `canva.link/...`: resolve dulu lewat konektor Canva resmi (`resolve-shortlink`) atau buka di browser, lalu `canva_buka_desain {desain: URL}`.

## Resep cepat

- **Kartu ID / sertifikat / undangan massal** (satu panggilan; 7 kartu 10 dtk di desain kecil, sekitar 30 dtk di desain 80 halaman):
  `canva_isi_massal {halaman_sumber: 89, data: [{"SINAR":"Nia","opr KALTARA":"ppz Jabar"}, ...]}`
  Kunci = teks persis di kartu sumber (cek dengan `canva_baca {halaman}`; huruf besar/kecil harus sama). Teks panjang otomatis diperkecil agar muat di pil/kotaknya (diukur dari huruf yang benar-benar tergambar, jadi Canva akan menggulir dan mengatur zoom sendiri; jangan klik-klik editor selama proses), dan hasilnya langsung tampil sebagai lembar pratinjau.
- **Desain baru**: `canva_buat_desain {judul, lebar, tinggi}` lalu SATU `canva_jalankan` berisi semua op, lalu `canva_pratinjau {halaman:[1]}`.
- **Banyak halaman, isi berbeda**: `canva_jalankan {per_halaman: {"2":[ops], "3":[ops]}}` (satu sesi, satu simpan).
- **Duplikat halaman saja**: `canva_duplikat_halaman {halaman, jumlah}`.
- **Ganti teks di semua halaman**: op `cari_ganti` dengan `halaman:"semua"` (tambah `pas:true` bila panjangnya berubah).
- **Halaman web ke Canva**: `canva_tangkap_url {url, lebar_web, lebar_canva, selector}`.
- **Berkas final**: `canva_ekspor {desain, format, halaman}`. Resize: `canva_api {args:["resizes","create",...], tunggu:true}`.

## Aturan canva_jalankan

- Elemen baru dirujuk `"@n"` (hasil op ke-n). Indeks "5" hanya dari `canva_baca` terbaru; 0 = lapisan paling bawah. Pemilih: `{cariTeks:"Judul"}`, `{type:"shape", nth:0}`, anak grup `"3.1"`.
- `halaman` bawaan "aktif" = yang TERLIHAT; untuk kerja beruntun kirim nomor.
- `pas: true` pada `ganti_teks`/`cari_ganti`: huruf diperkecil seperlunya dan ditengahkan ulang dalam bentuk di belakangnya.
- `width`/`height` = elemen dibuat ulang di lapisan yang sama. `grup`/`pisah_grup` otomatis di sesi sendiri.
- Gambar lokal `{path:"C:/foto.jpg"}`. Font = nama keluarga, per paragraf; font Pro tidak bisa (pakai `canva_ui_*`).
- Baca `peringatan` di hasil: font yang tidak ada diganti font lain. Cek dulu dengan `canva_cari_font` (tulisan tangan yang ada: Caveat, Kalam).
- Efek di luar SDK (judul 3D, neon, kertas kusut, tepi sobek, bayangan): render PNG transparan dengan Pillow/OpenCV lalu pasang sebagai gambar; teks isi tetap teks Canva. Unggah gambar paralel lebih dulu, baru satu batch `canva_jalankan`.
- Tabel (`canva_tambah_di_titik`) tidak bisa diposisikan: untuk jadwal pakai baris teks. Periksa teks yang warnanya sama dengan bentuk di belakangnya.

## Kualitas

Lihat pratinjau sebelum menyatakan selesai, maksimal 3 putaran perbaikan. Jangan mengubah desain kerja user di luar yang diminta. Kirim hasil dengan SendUserFile.

## Hal khusus user dan bila macet

- `canva login` sekali per komputer; pertama kali app jembatan dibuka di akun: URL pratinjau (`canva apps preview` di folder `app`) dan tekan **Open**; konektor Canva resmi (generate AI, edit tanpa editor) lewat `/mcp`.
- Jendela Canva boleh tertutup jendela lain; bila diminimalkan, server memulihkannya di belakang tanpa mengambil fokus.
- Galat di tengah batch: baca halamannya dulu sebelum mengulang, sebagian op mungkin sudah tersimpan.
- Jembatan tidak aktif: `canva_pastikan_jembatan`, lalu `canva_muat_ulang`.
- Ubah `app/src/bridge.ts`: naikkan `VERSI`, `npx tsc --noEmit`, `canva apps upload --drift-strategy push`, `canva_muat_ulang`.
- Uji: `node server/tests/e2e.mjs`. Padanan MCP resmi: `references/peta-alat.md`. Batas dan jebakan: `references/hasil-uji.md`.
