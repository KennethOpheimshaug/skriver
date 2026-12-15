# Builds editor\Skriver.exe (with icon) – run with:  powershell -ExecutionPolicy Bypass -File editor\build-exe.ps1
# Uses only what comes with Windows: System.Drawing for the icon and .NET's csc.exe for the program.
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
$dir = $PSScriptRoot

# ---------- 1. Draw the icon (purple tile, white sheet with lines, gold pen) ----------
function New-IconPng([int]$s) {
  $bmp = New-Object System.Drawing.Bitmap $s, $s
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.SmoothingMode = 'AntiAlias'; $g.PixelOffsetMode = 'HighQuality'
  $k = $s / 256.0

  function RoundRect($x, $y, $w, $h, $r) {
    $p = New-Object System.Drawing.Drawing2D.GraphicsPath
    $d = 2 * $r
    $p.AddArc($x, $y, $d, $d, 180, 90); $p.AddArc($x + $w - $d, $y, $d, $d, 270, 90)
    $p.AddArc($x + $w - $d, $y + $h - $d, $d, $d, 0, 90); $p.AddArc($x, $y + $h - $d, $d, $d, 90, 90)
    $p.CloseFigure(); return $p
  }

  # tile with a soft gradient
  $tile = RoundRect 0 0 ($s - 1) ($s - 1) (48 * $k)
  $grad = New-Object System.Drawing.Drawing2D.LinearGradientBrush (New-Object System.Drawing.PointF 0, 0), (New-Object System.Drawing.PointF $s, $s), ([System.Drawing.Color]::FromArgb(255, 139, 92, 246)), ([System.Drawing.Color]::FromArgb(255, 76, 29, 149))
  $g.FillPath($grad, $tile)

  # sheet of paper
  $sheet = RoundRect (58 * $k) (40 * $k) (128 * $k) (172 * $k) (14 * $k)
  $g.FillPath([System.Drawing.Brushes]::White, $sheet)

  # text lines (skipped at 16 px where they turn to mush)
  if ($s -ge 24) {
    $lineBrush = New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(255, 196, 181, 253))
    $h = [Math]::Max(1, 10 * $k)
    $g.FillRectangle($lineBrush, 80 * $k, 70 * $k, 84 * $k, $h)   # title line (shorter, bolder)
    foreach ($y in 100, 124, 148) { $g.FillRectangle($lineBrush, 80 * $k, $y * $k, 84 * $k, [Math]::Max(1, 7 * $k)) }
    $g.FillRectangle($lineBrush, 80 * $k, 172 * $k, 50 * $k, [Math]::Max(1, 7 * $k))
  }

  # pen, diagonally across the corner of the sheet
  $g.TranslateTransform(178 * $k, 170 * $k); $g.RotateTransform(45)
  $body = New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(255, 251, 191, 36))
  $dark = New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(255, 49, 18, 110))
  $g.FillRectangle($body, -14 * $k, -92 * $k, 28 * $k, 100 * $k)          # body
  $g.FillRectangle($dark, -14 * $k, -100 * $k, 28 * $k, 14 * $k)          # cap
  $tip = [System.Drawing.PointF[]]@((New-Object System.Drawing.PointF (-14 * $k), (8 * $k)), (New-Object System.Drawing.PointF (14 * $k), (8 * $k)), (New-Object System.Drawing.PointF 0, (40 * $k)))
  $wood = New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(255, 234, 179, 128))
  $g.FillPolygon($wood, $tip)
  $g.FillEllipse($dark, -5 * $k, 28 * $k, 10 * $k, 10 * $k)               # nib point
  $g.ResetTransform()

  $ms = New-Object System.IO.MemoryStream
  $bmp.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png)
  $g.Dispose(); $bmp.Dispose()
  return ,$ms.ToArray()
}

# ICO file with PNG-compressed images (supported since Windows Vista)
$sizes = 16, 24, 32, 48, 64, 128, 256
$pngs = foreach ($sz in $sizes) { ,(New-IconPng $sz) }
$ico = New-Object System.IO.MemoryStream
$w = New-Object System.IO.BinaryWriter $ico
$w.Write([UInt16]0); $w.Write([UInt16]1); $w.Write([UInt16]$sizes.Count)
$offset = 6 + 16 * $sizes.Count
for ($i = 0; $i -lt $sizes.Count; $i++) {
  $sz = $sizes[$i]; $len = $pngs[$i].Length
  $w.Write([byte]($sz % 256)); $w.Write([byte]($sz % 256)); $w.Write([byte]0); $w.Write([byte]0)
  $w.Write([UInt16]1); $w.Write([UInt16]32); $w.Write([UInt32]$len); $w.Write([UInt32]$offset)
  $offset += $len
}
foreach ($p in $pngs) { $w.Write($p) }
[System.IO.File]::WriteAllBytes((Join-Path $dir 'skriver.ico'), $ico.ToArray())
[System.IO.File]::WriteAllBytes((Join-Path $dir 'public\icon.png'), $pngs[$sizes.IndexOf(256)])
Write-Host 'Ikon laget: skriver.ico'

# ---------- 2. Compile the launcher ----------
$src = Join-Path $env:TEMP 'skriver-launcher.cs'
$code = @'
using System;
using System.Diagnostics;
using System.IO;
using System.Reflection;
using System.Windows.Forms;

[assembly: AssemblyTitle("Skriver")]
[assembly: AssemblyProduct("Skriver")]
[assembly: AssemblyDescription("Skriver – redigerer for boka")]
[assembly: AssemblyVersion("1.0.0.0")]

static class Launcher {
    // Folder the exe was built in – used if the exe is copied somewhere else (e.g. the desktop).
    const string BuildDir = @"__BUILD_DIR__";

    [STAThread]
    static void Main() {
        string dir = AppDomain.CurrentDomain.BaseDirectory;
        if (!File.Exists(Path.Combine(dir, "server.js"))) dir = BuildDir;
        string server = Path.Combine(dir, "server.js");
        if (!File.Exists(server)) {
            MessageBox.Show("Fant ikke server.js.\nLegg Skriver.exe i mappen editor i bok-prosjektet.\n\nSøkte i:\n" + dir,
                "Skriver", MessageBoxButtons.OK, MessageBoxIcon.Error);
            return;
        }
        foreach (string node in new[] { "node", @"C:\Program Files\nodejs\node.exe", @"C:\nvm4w\nodejs\node.exe" }) {
            try {
                var psi = new ProcessStartInfo(node, "\"" + server + "\"") {
                    UseShellExecute = false, CreateNoWindow = true, WorkingDirectory = dir,
                    WindowStyle = ProcessWindowStyle.Hidden
                };
                Process.Start(psi);
                return;
            } catch (System.ComponentModel.Win32Exception) { }
        }
        MessageBox.Show("Fant ikke Node.js. Installer det fra https://nodejs.org og prøv igjen.",
            "Skriver", MessageBoxButtons.OK, MessageBoxIcon.Error);
    }
}
'@
$code.Replace('__BUILD_DIR__', $dir) | Set-Content -Path $src -Encoding UTF8
$csc = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
& $csc /nologo /target:winexe /optimize+ /codepage:65001 "/win32icon:$(Join-Path $dir 'skriver.ico')" "/out:$(Join-Path $dir 'Skriver.exe')" /reference:System.Windows.Forms.dll $src
if ($LASTEXITCODE -ne 0) { throw 'Kompilering feilet' }
Remove-Item $src
Write-Host 'Bygget: Skriver.exe'
