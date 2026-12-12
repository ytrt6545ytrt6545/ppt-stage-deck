# Black box screen recorder. ASCII only (Windows PowerShell 5.1 code page safe).
#   loop  : capture all monitors every IntervalMs into OutDir, keep KeepMs, exit with parent
#   once  : one capture into OutDir
#   sheet : tile frames of InDir into one overview image OutFile
param(
  [ValidateSet('loop', 'once', 'sheet')][string]$Mode = 'loop',
  [string]$OutDir,
  [string]$InDir,
  [string]$OutFile,
  [int]$IntervalMs = 2000,
  [int]$KeepMs = 60000,
  [int]$ParentPid = 0
)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing, System.Windows.Forms
Add-Type @'
using System;
using System.Runtime.InteropServices;
public static class BbWin32 {
  [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X; public int Y; }
  [DllImport("user32.dll")] public static extern bool SetProcessDpiAwarenessContext(IntPtr v);
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] public static extern IntPtr MonitorFromPoint(POINT p, uint flags);
  [DllImport("shcore.dll")] public static extern int GetDpiForMonitor(IntPtr h, int type, out uint x, out uint y);
}
'@
# Per-monitor V2 so mixed-scaling monitors report physical pixels.
try { if (-not [BbWin32]::SetProcessDpiAwarenessContext([IntPtr](-4))) { [void][BbWin32]::SetProcessDPIAware() } }
catch { [void][BbWin32]::SetProcessDPIAware() }

$script:codec = [System.Drawing.Imaging.ImageCodecInfo]::GetImageEncoders() | Where-Object { $_.MimeType -eq 'image/jpeg' }

function Save-Jpeg($bitmap, [string]$path, [int]$quality) {
  $ep = New-Object System.Drawing.Imaging.EncoderParameters 1
  $ep.Param[0] = New-Object System.Drawing.Imaging.EncoderParameter ([System.Drawing.Imaging.Encoder]::Quality), ([long]$quality)
  $tmp = "$path.part"
  $bitmap.Save($tmp, $script:codec, $ep)
  $ep.Dispose()
  Move-Item -LiteralPath $tmp -Destination $path -Force
}

function Get-Monitors {
  $list = [System.Windows.Forms.Screen]::AllScreens | Sort-Object { $_.Bounds.X }, { $_.Bounds.Y }
  $n = 0
  foreach ($s in $list) {
    $n++
    $scale = 0
    try {
      $p = New-Object BbWin32+POINT
      $p.X = $s.Bounds.X + 1; $p.Y = $s.Bounds.Y + 1
      $dx = [uint32]0; $dy = [uint32]0
      [void][BbWin32]::GetDpiForMonitor([BbWin32]::MonitorFromPoint($p, 2), 0, [ref]$dx, [ref]$dy)
      $scale = [int][Math]::Round($dx / 96 * 100)
    } catch { }
    [pscustomobject]@{
      index = $n; name = ($s.DeviceName -replace '[\\\.]', ''); primary = $s.Primary
      x = $s.Bounds.X; y = $s.Bounds.Y; width = $s.Bounds.Width; height = $s.Bounds.Height; scalePct = $scale
    }
  }
}

function Write-EnvInfo([string]$dir) {
  $office = $null
  try { $office = (Get-ItemProperty 'Registry::HKEY_CLASSES_ROOT\PowerPoint.Application\CurVer').'(default)' } catch { }
  $win = $null
  try { $win = (Get-CimInstance Win32_OperatingSystem).Caption } catch { }
  $info = [pscustomobject]@{ windows = $win; powerpoint = $office; screens = @(Get-Monitors) }
  $json = $info | ConvertTo-Json -Depth 4
  [System.IO.File]::WriteAllText((Join-Path $dir 'env.json'), $json, (New-Object System.Text.UTF8Encoding $false))
}

# One image containing every monitor, left to right, each labelled.
function Save-Frame([string]$dir) {
  $barH = 30
  $shots = @()
  foreach ($m in Get-Monitors) {
    $full = New-Object System.Drawing.Bitmap $m.width, $m.height
    $g = [System.Drawing.Graphics]::FromImage($full)
    try { $g.CopyFromScreen($m.x, $m.y, 0, 0, $full.Size) } finally { $g.Dispose() }
    $scale = [Math]::Min(1.0, 1280 / $m.width)
    $shots += [pscustomobject]@{ m = $m; img = $full; w = [int]($m.width * $scale); h = [int]($m.height * $scale) }
  }
  $gap = 6
  $totalW = [int](($shots | Measure-Object w -Sum).Sum) + $gap * ($shots.Count - 1)
  $maxH = [int](($shots | Measure-Object h -Maximum).Maximum)
  $out = New-Object System.Drawing.Bitmap $totalW, ($maxH + $barH)
  $g = [System.Drawing.Graphics]::FromImage($out)
  $font = New-Object System.Drawing.Font 'Consolas', 14, ([System.Drawing.FontStyle]::Bold)
  try {
    $g.Clear([System.Drawing.Color]::FromArgb(70, 70, 70))
    $g.InterpolationMode = 'Bilinear'
    $now = Get-Date
    $x = 0
    foreach ($s in $shots) {
      $label = "SCREEN $($s.m.index) $($s.m.name)$(if ($s.m.primary) { ' PRIMARY' })  $($now.ToString('HH:mm:ss'))"
      $g.DrawString($label, $font, [System.Drawing.Brushes]::Yellow, ($x + 6), 3)
      $g.DrawImage($s.img, $x, $barH, $s.w, $s.h)
      $x += $s.w + $gap
    }
    $epoch = [DateTimeOffset]::Now.ToUnixTimeMilliseconds()
    Save-Jpeg $out (Join-Path $dir "f_$epoch.jpg") 60
  } finally {
    $font.Dispose(); $g.Dispose(); $out.Dispose()
    foreach ($s in $shots) { $s.img.Dispose() }
  }
}

function Remove-OldFrames([string]$dir, [int]$keepMs) {
  $cut = [DateTimeOffset]::Now.ToUnixTimeMilliseconds() - $keepMs
  foreach ($f in Get-ChildItem -LiteralPath $dir -Filter 'f_*.jpg*') {
    if ($f.Name -match '^f_(\d+)\.jpg' -and [long]$Matches[1] -lt $cut) { Remove-Item -LiteralPath $f.FullName -Force -Confirm:$false }
  }
}

function New-Sheet([string]$dir, [string]$outFile) {
  $files = @(Get-ChildItem -LiteralPath $dir -Filter 'f_*.jpg' | Sort-Object Name)
  if ($files.Count -eq 0) { return }
  $max = 16
  if ($files.Count -gt $max) {
    $step = ($files.Count - 1) / ($max - 1)
    $files = @(0..($max - 1) | ForEach-Object { $files[[int][Math]::Round($_ * $step)] })
  }
  $first = [System.Drawing.Image]::FromFile($files[0].FullName)
  $cellW = [Math]::Min(1280, $first.Width)
  $cellH = [int]($first.Height * $cellW / $first.Width)
  $first.Dispose()
  $cols = [Math]::Min(2, $files.Count)
  $rows = [int][Math]::Ceiling($files.Count / $cols)
  $gap = 8
  $sheet = New-Object System.Drawing.Bitmap ($cols * $cellW + ($cols - 1) * $gap), ($rows * $cellH + ($rows - 1) * $gap)
  $g = [System.Drawing.Graphics]::FromImage($sheet)
  $font = New-Object System.Drawing.Font 'Consolas', 18, ([System.Drawing.FontStyle]::Bold)
  try {
    $g.Clear([System.Drawing.Color]::White)
    $g.InterpolationMode = 'HighQualityBilinear'
    for ($i = 0; $i -lt $files.Count; $i++) {
      $img = [System.Drawing.Image]::FromFile($files[$i].FullName)
      $x = ($i % $cols) * ($cellW + $gap)
      $y = [int][Math]::Floor($i / $cols) * ($cellH + $gap)
      $g.DrawImage($img, $x, $y, $cellW, $cellH)
      $img.Dispose()
      $tag = "#$($i + 1)"
      $g.FillRectangle([System.Drawing.Brushes]::Red, ($x + $cellW - 60), $y, 60, 28)
      $g.DrawString($tag, $font, [System.Drawing.Brushes]::White, ($x + $cellW - 56), $y)
    }
    Save-Jpeg $sheet $outFile 70
  } finally { $font.Dispose(); $g.Dispose(); $sheet.Dispose() }
}

if ($Mode -eq 'sheet') { New-Sheet $InDir $OutFile; exit 0 }

[void](New-Item -ItemType Directory -Force -Path $OutDir)
Write-EnvInfo $OutDir
if ($Mode -eq 'once') { Save-Frame $OutDir; exit 0 }

$lastError = ''
while ($true) {
  if ($ParentPid -gt 0 -and -not (Get-Process -Id $ParentPid -ErrorAction SilentlyContinue)) { break }
  $sw = [System.Diagnostics.Stopwatch]::StartNew()
  try {
    Save-Frame $OutDir
    Remove-OldFrames $OutDir $KeepMs
    $lastError = ''
  } catch {
    # Locked session or UAC desktop: report once, keep trying.
    if ($_.Exception.Message -ne $lastError) {
      $lastError = $_.Exception.Message
      [Console]::Error.WriteLine("capture failed: $lastError")
    }
  }
  Start-Sleep -Milliseconds ([Math]::Max(200, $IntervalMs - [int]$sw.ElapsedMilliseconds))
}
# Parent is gone: do not leave screen images behind.
Get-ChildItem -LiteralPath $OutDir -Filter 'f_*.jpg*' | Remove-Item -Force -Confirm:$false
