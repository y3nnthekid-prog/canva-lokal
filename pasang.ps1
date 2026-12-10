# Pemasang canva-lokal untuk Windows. Aman diulang.
#   powershell -ExecutionPolicy Bypass -File pasang.ps1
# Yang Anda lakukan sendiri: menekan Allow saat login Canva, dan Open saat app jembatan pertama dibuka.
param(
  [string]$FolderSkill = (Join-Path $HOME '.claude\skills'),
  [string]$AppId = '',          # isi bila sudah punya app Canva sendiri
  [switch]$TanpaAkun            # hanya pasang berkas lokal, tanpa login/app Canva/MCP/pintasan
)
$ErrorActionPreference = 'Stop'
$repo = $PSScriptRoot
function Judul($t) { Write-Host "`n== $t" -ForegroundColor Cyan }
function Jalankan($perintah) { & cmd /c $perintah; if ($LASTEXITCODE -ne 0) { throw "Gagal: $perintah" } }

Judul '1/6 Memeriksa syarat'
if (-not (Get-Command node -ErrorAction SilentlyContinue)) { throw 'Node.js belum ada. Pasang versi 22 atau lebih baru dari https://nodejs.org lalu ulangi.' }
$v = [int]((node -p 'process.versions.node').Split('.')[0])
if ($v -lt 22) { throw "Node.js $v terlalu lama, butuh 22 atau lebih baru." }
Write-Host "Node.js $v"

Judul '2/6 Memasang server dan app jembatan'
Push-Location (Join-Path $repo 'server'); try { Jalankan 'npm install --no-fund --no-audit' } finally { Pop-Location }
Push-Location (Join-Path $repo 'app'); try { Jalankan 'npm install --no-fund --no-audit' } finally { Pop-Location }

Judul '3/6 Memasang skill Claude'
$tujuan = Join-Path $FolderSkill 'canva-lokal'
New-Item -ItemType Directory -Force $tujuan | Out-Null
Copy-Item (Join-Path $repo 'skill\canva-lokal\*') $tujuan -Recurse -Force
$f = Join-Path $tujuan 'SKILL.md'
$utf8 = New-Object System.Text.UTF8Encoding($false)
[IO.File]::WriteAllText($f, [IO.File]::ReadAllText($f, $utf8).Replace('<repo>', $repo.Replace('\', '/')), $utf8)
Write-Host $tujuan
if ($TanpaAkun) { Write-Host "`nSelesai (tanpa akun)."; return }

Judul '4/6 Login Canva (tekan Allow di browser)'
if (-not (Get-Command canva -ErrorAction SilentlyContinue)) { Jalankan 'npm install -g @canva/cli@latest' }
$cek = (& cmd /c 'canva api users me --lite 2>nul') -join "`n"
if ($cek -notmatch '"ok":\s*true') { Jalankan 'canva login' } else { Write-Host 'Sudah login.' }

Judul '5/6 Menyiapkan app jembatan di akun Canva Anda'
$env0 = Join-Path $repo 'app\.env'
if (-not $AppId -and (Test-Path $env0)) { $AppId = [regex]::Match((Get-Content $env0 -Raw), '(?m)^CANVA_APP_ID=(AA\w+)').Groups[1].Value }
if (-not $AppId) {
  # CLI hanya bisa membuat app bersama proyek contoh, jadi dibuat di folder sementara lalu diambil ID-nya
  $tmp = Join-Path $env:TEMP ('canva-lokal-' + [guid]::NewGuid().ToString('N').Substring(0, 8))
  New-Item -ItemType Directory $tmp | Out-Null
  Push-Location $tmp
  try { Jalankan 'canva apps create canva-lokal-bridge --template hello_world --distribution public --git=false --installDependencies=false --optionalConfig none --yes' } finally { Pop-Location }
  $AppId = [regex]::Match((Get-Content (Join-Path $tmp 'canva-lokal-bridge\.env') -Raw), '(?m)^CANVA_APP_ID=(AA\w+)').Groups[1].Value
  Remove-Item $tmp -Recurse -Force
  if (-not $AppId) { throw 'App ID tidak terbaca. Buat app bernama canva-lokal-bridge di https://www.canva.com/developers/apps lalu ulangi dengan -AppId <ID>.' }
}
Push-Location (Join-Path $repo 'app')
try {
  Jalankan "canva apps link --app-id $AppId --force"
  Jalankan 'canva apps config push --strategy local'
  Jalankan 'canva apps upload --drift-strategy push'
} finally { Pop-Location }

Judul '6/6 Mendaftarkan MCP dan pintasan Canva'
$index = (Join-Path $repo 'server\src\index.js').Replace('\', '/')
if (Get-Command claude -ErrorAction SilentlyContinue) {
  & cmd /c "claude mcp remove canva-lokal --scope user >nul 2>nul"
  Jalankan "claude mcp add canva-lokal --scope user -- node `"$index`""
} else { Write-Host "Perintah claude tidak ditemukan. Setelah Claude Code terpasang, jalankan:`n  claude mcp add canva-lokal --scope user -- node `"$index`"" -ForegroundColor Yellow }
& node (Join-Path $repo 'server\src\siapkan.mjs') --hanya-pintasan

Write-Host "`nTinggal dua langkah, cukup sekali:" -ForegroundColor Green
Write-Host "1. Tutup Canva, lalu buka lewat pintasan 'Canva (canva-lokal)' di Desktop."
Write-Host "2. Di Canva itu, buka alamat berikut dan tekan Open pada panel app:"
Write-Host "   https://www.canva.com/developers/app/$AppId/preview?intent=design_editor&surface=editor&source=bundle"
Write-Host "Setelah itu buka sesi Claude baru dan coba: 'buatkan poster di Canva'."
