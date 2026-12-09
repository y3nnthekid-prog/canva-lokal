# Peta alat: MCP resmi Canva dan fitur editor ke canva-lokal

Status: **LULUS** = diuji ujung ke ujung; **REST** = lewat `canva_api` (Canva CLI); **UI** = lewat `canva_ui_*`; **RESMI** = hanya MCP resmi Canva (user otorisasi konektor lewat /mcp).

## Alat MCP resmi Canva

| Alat resmi | Padanan lokal | Status |
|---|---|---|
| `search-designs` | `canva_cari_desain {query, batas, urut}` | LULUS |
| `read-design` / `read-design-v2` / `get-design-pages` | `canva_baca {halaman}` + `canva_daftar_halaman` | LULUS |
| `start-editing-transaction` + `edit-design` / `edit-design-v2` + commit | `canva_jalankan` (satu panggilan = satu transaksi, tersimpan otomatis) | LULUS |
| operasi `replace_text` / `find_and_replace_text` | op `ganti_teks` / `cari_ganti` (halaman `"semua"` = lintas halaman) | LULUS |
| `create-design` (ukuran/preset) | `canva_buat_desain {judul, lebar, tinggi}` atau `{preset}` | LULUS |
| `export-design` / `get-export-formats` | `canva_ekspor {desain, format, halaman, lebar}` (png/jpg/pdf/pptx/gif/mp4/html) | LULUS (png, pdf, pptx) |
| `import-design-from-url` | `canva_impor {path}` (berkas lokal); impor URL: `canva_api ["design-imports","create-url-import",...]` | LULUS (pptx) |
| `upload-asset-from-url` / `create-upload-url` | `canva_unggah_aset {path}`; ke dalam desain: `canva_unggah_gambar` atau `gambar:{path}` di ops | LULUS |
| `resize-design` | `canva_api {args:["resizes","create","--design-id",ID,"--design-type","custom","--design-type-width","1080","--design-type-height","1080"], tunggu:true}` | LULUS (REST) |
| `generate-design` / `generate-design-structured` / `create-design-from-candidate` | `canva_api {args:["generations","create-design","--brief","..."], tunggu:true}` (Preview, kapabilitas design_generation) atau RESMI | REST, belum diuji |
| `generate-image` / `get-generate-image-job` | `canva_api {args:["generations","create-image",...], tunggu:true}` | REST, belum diuji |
| `remove-background` | `canva_api {args:["image-transformations","create","--asset-id",ID,"--transformations",...], tunggu:true}` atau UI (Edit foto > BG Remover) | REST/UI |
| `merge-designs` | `canva_api {args:["merges","create",...], tunggu:true}` | REST |
| `autofill-design` / `get-brand-template-dataset` / `search-brand-templates` | `canva_api ["brand-templates","list"]`, `["brand-templates","get-dataset",ID]`, `["autofill","create",...]` + `tunggu` | REST (kapabilitas autofill tersedia di akun Teams) |
| `comment-on-design` / `list-comments` / `reply-to-comment` / `list-replies` | `canva_api ["comments","create-thread",ID]`, `["comments","create-reply",ID,THREAD]`, `["comments","list-replies",...]` | REST |
| `search-folders` / `list-folder-items` / `move-item-to-folder` | `canva_api ["folders","list-items",ID]`, `["folders","move",...]`, `["folders","create"]` | REST |
| `list-brand-kits` | `canva_eksekusi` dengan `sdk.design.getBrandKitColors?.()` bila tersedia, atau RESMI | sebagian |
| `get-design-thumbnail` | `canva_ekspor {format:"png", lebar:400}` atau `canva_tangkap_layar` | LULUS |
| `copy-design` | Ctrl+D di UI untuk halaman; salin desain: menu File > Make a copy (`canva_ui_klik`) | UI |
| `create-video` / `get-video-generation-status` | RESMI | RESMI |
| `resolve-shortlink` | buka tautan di Canva (`canva_buka_desain {desain: URL}`) | LULUS |

## Fitur editor (Apps SDK) yang tidak ada di MCP resmi

| Fitur | Alat | Status |
|---|---|---|
| Teks baru dengan font, ukuran, bobot, miring, warna per potongan (runs), perataan, spasi baris/huruf, daftar | op `tambah_teks` | LULUS |
| Format sebagian teks (cocok/rentang) | op `format_teks` | LULUS |
| Persegi warna/gambar + garis tepi | op `tambah_persegi` | LULUS |
| Bentuk vektor (path SVG, viewBox) | op `tambah_bentuk` | LULUS |
| Embed (YouTube dsb.) | op `tambah_embed` | ditulis, belum diuji |
| Posisi, rotasi, transparansi, isi, garis | op `ubah` | LULUS |
| Ubah ukuran (buat ulang otomatis) | op `ubah {set:{width,height}}` | LULUS (teks, rect) |
| Hapus, urutan lapisan (atas/bawah/di atas/di bawah) | op `hapus`, `urutan` | LULUS |
| Grup / pisah grup | op `grup`, `pisah_grup` | LULUS |
| Latar halaman warna/gambar | op `latar`, `canva_latar_halaman_aktif` | LULUS |
| Halaman baru (judul, ukuran, latar) | `canva_tambah_halaman` | LULUS |
| Tabel | `canva_tambah_di_titik {elemen:{type:"table", rows, top,left,width}}` | LULUS |
| Gambar dengan potong otomatis | `canva_tambah_di_titik {elemen:{type:"image", sumber:{path}}}` | LULUS |
| Seleksi user | `canva_seleksi` | LULUS |
| Cari font | `canva_cari_font` | LULUS |
| Kode bebas di frame app | `canva_eksekusi` | LULUS |
| Halaman web ke Canva | `canva_tangkap_url` | LULUS (lihat hasil-uji) |
| Font Pro, animasi, efek, Magic Resize di editor, hapus latar di editor | `canva_ui_cari` + `canva_ui_klik` + `canva_ui_tombol` | UI |
| Gradien, sudut membulat, bayangan | tidak didukung Design Editing API; pakai elemen Canva lewat UI | - |

## Hasil uji MCP resmi (konektor Canva di claude.ai, 9 Des 2026)

Konektor resmi muncul sebagai alat `mcp__<uuid>__<nama>` setelah user menyambungkan Canva di Connectors / `/mcp`. Semua uji di desain uji.

| Alat resmi | Hasil | Catatan |
|---|---|---|
| `search-designs` | LULUS | menemukan semua desain "canva-lokal uji" |
| `read-design` | LULUS | membaca elemen buatan canva-lokal lengkap (teks per region, font, grup, bentuk SVG) |
| `get-export-formats`, `export-design` | LULUS | pdf, jpg, png, pptx, gif, mp4 |
| `read-design {open_transaction}` + `edit-design` (keep_open lalu commit) | LULUS | find_and_replace_text, recolor_element, format_text, insert_shape diterapkan; hasil commit langsung terbaca jembatan canva-lokal di editor yang terbuka |
| `resize-design` | LULUS | membuat salinan; tata letak hasil Magic Resize perlu dirapikan (lewat canva_jalankan atau edit-design) |
| `list-brand-kits` | LULUS | 3 brand kit |
| `list-comments`, `comment-on-design` | LULUS | |
| `create-design` (generate AI), `generate-image`, `remove-background` | belum diuji | memakai kredit AI Canva; uji hanya bila user meminta |

**Kapan pakai yang mana**
- MCP resmi: tidak butuh Canva desktop/port debugging; punya `corner_rounding`, `add_line`, label autofill, catatan pembicara, layout_warnings + thumbnail per edit, dan generate AI. Wajib minta persetujuan user sebelum `commit`.
- canva-lokal: edit langsung di editor yang terbuka (terlihat seketika, satu langkah undo), font berdasarkan nama, gambar dari berkas lokal, tabel, teks multi-warna saat dibuat, rujukan `@n`, tangkap halaman web, kode bebas Apps SDK, dan REST lengkap lewat CLI.
- Keduanya bisa dipakai bergantian pada desain yang sama.
