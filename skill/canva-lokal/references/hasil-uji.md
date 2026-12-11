# Hasil uji canva-lokal (9 Des 2026)

Lingkungan: Windows 11, Canva desktop 1.129 (Electron 45, Chrome 156) dengan port debugging 9340, akun Teams, Canva CLI 2.21, Node 24, app jembatan v0.2.2. Semua uji pada desain uji "canva-lokal uji", bukan desain kerja.

## Ringkasan

- `server/tests/e2e.mjs`: 22/22 lulus pada dua dari tiga putaran beruntun; putaran yang gagal hanya karena ekspor REST melewati batas waktu saat jaringan ke api.canva.com lambat (satu panggilan CLI sempat 17 dtk).
- `--rest-tulis` (buat desain, unggah aset, ekspor PPTX lalu impor balik): lulus.
- Resize REST (Magic Resize 1080x1350 ke 1080x1080) lewat `canva_api {tunggu:true}`: lulus, 40 dtk.
- `canva_tangkap_url`: example.com (8 op) dan canva.dev bagian `main` (281 op, 76 gambar termasuk SVG yang dirasterkan, latar gelap, teks bergradien): lulus, 24 dtk setelah gambar ter-cache.
- Batch 14 op postingan 1080x1350 (latar, persegi, foto berbingkai, bintang SVG diputar, teks dua warna dengan font, nama miring sebagian, grup tombol, ubah ukuran, cari-ganti): lulus, sekitar 9 dtk.

## Jebakan yang ditemukan dan perbaikannya

| Gejala | Sebab | Perbaikan |
|---|---|---|
| Flag `--remote-debugging-port` diabaikan | Canva desktop masih punya proses hidup; flag hanya berlaku pada peluncuran pertama | `luncurkan` menutup semua `Canva.exe` dulu (dengan izin, `paksa_tutup`) |
| App tidak bisa dimuat dari `http://localhost:8080` di desktop | aplikasi desktop menolak dev server | selalu `canva apps upload --drift-strategy push`, pratinjau `source=bundle` |
| Tombol app tidak ada di Apps > Your apps | app pengembangan hanya tersemat di rel kiri; `aria-label` kosong, teksnya `canva-lokal-bridge`, sering di luar layar | cari lewat innerText, `scrollIntoView`, klik DOM; klik hanya bila `aria-selected` bukan true |
| Jembatan tidak ketemu setelah muat ulang | auto-attach CDP kadang melewatkan iframe app yang lahir belakangan | sambung ulang sesi CDP tiap 5 percobaan |
| `invalid argument` pada `colorContainer.set` | Canva menolak hex huruf besar | `normalWarna` mengecilkan dan memanjangkan semua hex |
| Batch menggantung > 5 menit | unggah gambar dan cari font di dalam sesi `openDesign` yang kedaluwarsa dalam 1 menit | `siapkanSumberDaya` mengunggah gambar dan mencari font sebelum sesi dibuka |
| `internal_error` saat sync | (1) menggrup teks yang baru dibuat di sesi yang sama; (2) mengubah apa pun setelah `group`/`ungroup` di sesi yang sama | `grup`/`pisah_grup` dijalankan sendirian di sesinya; rujukan `@n` dibawa lintas sesi lewat jalur + sidik elemen (tinggi teks diabaikan karena berubah setelah disimpan) |
| `Cannot sync design - a page is open` | `sync` di dalam `openPage` (mode `all_pages`) dilarang | tidak ada `sync` di tengah sesi lagi |
| Segmen kedua batch mendarat di halaman lain | "halaman aktif" = halaman yang terlihat, bisa berubah di antara sesi | segmen pertama mencatat `page.id`, segmen berikutnya membuka halaman itu lewat nomor (dari `getDesignMetadata`); `canva_tambah_halaman` kini mengembalikan `nomor` |
| `Cannot open design - a session is already open` | sesi yang gagal tetap terkunci sampai kedaluwarsa | `panggil` menunggu 8 dtk dan mengulang sampai 75 dtk |
| Tabel: `All box properties must exist` | `addElementAtPoint` tabel wajib punya height | height diperkirakan 48 px per baris bila kosong |
| Unggah SVG: `Comms promise timed out (Content.whenMediaUploaded)` | Canva tidak menyelesaikan unggahan SVG dari app | `canva_tangkap_url` merasterkan SVG ke PNG 2x di browser headless |
| Judul bergradien menjadi kotak terang | `background-clip: text`: latar gradien milik huruf | kotak klip-teks dilewati, warna teks diambil dari perhentian tengah gradien |
| Halaman tangkapan berlatar putih padahal situsnya gelap | latar ada di `html`/`body` di luar selector | `D.latar` = latar leluhur terdekat yang tidak transparan |
| Tangkapan halaman kaya > 10 menit | 76 gambar diunggah berurutan | unggah paralel 8 sekaligus + ulang sekali berurutan untuk yang gagal |

## Batas yang tersisa (di luar Apps SDK)

- Font Pro, animasi, efek, sudut membulat, bayangan, gradien isi: pakai `canva_ui_*` di editor.
- Tabel dibaca sebagai elemen `unsupported` (isi tidak bisa dibaca lewat SDK).
- Tabel lewat `canva_tambah_di_titik` mengabaikan top/left (Canva menaruhnya di tengah area pandang) dan bergaya polos bergaris hitam; posisinya tidak bisa diubah lewat SDK. Untuk jadwal/daftar di poster, susun baris teks + garis tipis dengan `canva_jalankan` (hasilnya lebih rapi), atau pindahkan tabel lewat `edit-design` resmi (`position_element`). Tabel bisa dihapus dengan op `hapus` target `{type:"unsupported"}`.
- Halaman Docs (bukan `absolute`) tidak bisa diedit lewat Design Editing API.
- Generate desain/gambar AI (REST Preview maupun MCP resmi) belum diuji karena memakai kredit AI. MCP resmi Canva lainnya sudah diuji: lihat peta-alat.md.

## Versi cepat (10 Des 2026, jembatan v0.3.5)

e2e 27/27 lulus pada v0.3.4; v0.3.5 hanya mengubah tebakan awal ukuran huruf dan diuji lewat isi massal 7 kartu.

| Operasi | Dulu | Sekarang |
|---|---|---|
| canva_status | 23 dtk | 0,9 dtk |
| tambah halaman | 7,7 dtk | 0,4 dtk |
| tambah semua jenis elemen + grup | 17,6 dtk | 2,8 dtk |
| pisah grup lalu hapus | 7,9 dtk | 1,9 dtk |
| ekspor PNG / PDF (REST) | 34,5 / 37 dtk | 17,1 / 14,5 dtk |
| isi massal 7 kartu | belum ada | 10,7 dtk (desain kecil), 27 s.d. 32 dtk dengan pratinjau (desain sekitar 80 halaman) |

| Gejala | Sebab | Perbaikan |
|---|---|---|
| Halaman tujuan tidak muncul, rAF macet | jendela Canva tidak terlihat | `Emulation.setFocusEmulationEnabled` + flag anti-throttling |
| Area tampil 200x113, tangkapan layar macet | jendela diminimalkan | `jendela.js`: pulihkan di belakang jendela lain, goyang 2 px agar Electron menata ulang |
| Tidak ada tombol duplikat | mode thumbnail "Pages" aktif | `siapkanKanvas` mematikannya |
| Halaman berjudul tidak ditemukan | label penanda "Page 6, judul" | pola `^Page (\d+)(?:,|$)` |
| Risiko elemen ganda | server mengulang seluruh batch | pengulangan hanya di pembukaan sesi (`bukaSesi`) |
| internal_error pada op setelah grup | dua kali, keduanya saat area tampil 200x113 (sebab pasti belum terbukti) | ukuran jendela diperiksa sebelum edit |

## Pas teks berbasis ukuran nyata (11 Des 2026, jembatan v0.4.6)

e2e 27/27 lulus, juga tepat setelah editor dimuat ulang.

| Gejala | Sebab | Perbaikan |
|---|---|---|
| Nama panjang keluar dari pil, `pas` diam saja | kotak teks bisa lebih lebar dari pilnya (lebar tetap), dan lebar teks baru belum terukur selama halaman di luar layar | server menggulir ke tiap halaman dan mengukur lebar huruf yang tergambar di DOM editor (`pasTeksNyata`), pencarian biner ukuran huruf, lalu langkah akhir menengahkan ulang |
| Teks panjang mengecil berlebihan (20 ke 6) | teks terbungkus dua baris, yang terukur hanya baris terpanjang | tebakan memakai jumlah lebar semua baris; jumlah baris tidak boleh bertambah dari semula |
| Tombol duplikat atau ukuran tidak terdeteksi | kanvas di zoom 10% atau mode thumbnail "Pages" (tetap menyisakan satu tombol duplikat) | `aturZoom` (Ctrl+= / Ctrl+-), mode thumbnail dikenali dari `aria-expanded` tombol "Pages" |
| Panel "Dev Toolkit" terbuka sendiri, batas laju | pas teks membuka satu sesi baca per halaman | satu sesi baca untuk semua halaman per putaran |
| `internal_error` pada grup pertama setelah editor dimuat | grupnya TERSIMPAN tetapi Canva tetap melapor galat (bisa diulang 3/3) | halaman diperiksa: bila grup terbentuk dengan kotak sesuai sasaran, dianggap berhasil dan batch lanjut; segmen lain diulang hanya bila jumlah elemen tidak berubah |
