// Jendela Canva yang diminimalkan tidak merender (kanvas menyusut, tangkapan layar macet).
// Kembalikan ke ukuran semula DI BELAKANG jendela lain, tanpa mengambil fokus dari user.
import { execFile } from 'node:child_process';

const PS = `
Add-Type @"
using System; using System.Runtime.InteropServices;
public struct Kotak { public int L, T, R, B; }
public class JendelaCanva {
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int c);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out Kotak r);
  [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr h, IntPtr a, int x, int y, int w, int t, uint f);
}
"@
$n = 0
Get-Process Canva -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 } | ForEach-Object {
  if ([JendelaCanva]::IsIconic($_.MainWindowHandle)) {
    [void][JendelaCanva]::ShowWindow($_.MainWindowHandle, 4)
    Start-Sleep -Milliseconds 250
    # Electron baru menata ulang isi setelah ukuran berubah: kecilkan 2 px lalu kembalikan
    $r = New-Object Kotak
    [void][JendelaCanva]::GetWindowRect($_.MainWindowHandle, [ref]$r)
    $w = $r.R - $r.L; $t = $r.B - $r.T
    [void][JendelaCanva]::SetWindowPos($_.MainWindowHandle, [IntPtr]1, 0, 0, $w, ($t - 2), 0x12)
    Start-Sleep -Milliseconds 200
    [void][JendelaCanva]::SetWindowPos($_.MainWindowHandle, [IntPtr]1, 0, 0, $w, $t, 0x12)
    $n++
  }
}
Write-Output $n`;

export function pulihkanJendela() {
  if (process.platform !== 'win32') return Promise.resolve(0);
  return new Promise((ok) => execFile('powershell', ['-NoProfile', '-EncodedCommand', Buffer.from(PS, 'utf16le').toString('base64')], { windowsHide: true, timeout: 15000 }, (e, out) => ok(e ? 0 : Number(String(out).trim()) || 0)));
}
