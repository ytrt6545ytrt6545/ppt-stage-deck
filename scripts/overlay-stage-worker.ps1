# ============================================================================
# StageDeck DSK Overlay Persistent WPF Topmost Click-Through Worker
# 100% 7-Bit ASCII Safe (All Unicode text arrives via Base64 UTF-8 JSON)
# Per-Monitor DPI Awareness V2 (-4) + WS_EX_LAYERED | WS_EX_TRANSPARENT | WS_EX_NOACTIVATE
# ============================================================================
$ErrorActionPreference = "Continue"

Add-Type -AssemblyName PresentationFramework
Add-Type -AssemblyName PresentationCore
Add-Type -AssemblyName WindowsBase
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing

Add-Type @"
using System;
using System.Text;
using System.Collections.Generic;
using System.Runtime.InteropServices;

public class OvlWin32 {
    public delegate bool MonitorEnumProc(IntPtr hMonitor, IntPtr hdcMonitor, ref RECT lprcMonitor, IntPtr dwData);
    public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);

    [DllImport("user32.dll")] public static extern IntPtr SetThreadDpiAwarenessContext(IntPtr value);
    [DllImport("user32.dll")] public static extern bool SetProcessDpiAwarenessContext(IntPtr value);
    [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
    [DllImport("user32.dll")] public static extern bool EnumDisplayMonitors(IntPtr hdc, IntPtr lprcClip, MonitorEnumProc lpfnEnum, IntPtr dwData);
    [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern bool GetMonitorInfoW(IntPtr hMonitor, ref MONITORINFOEXW lpmi);
    [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr hWnd, IntPtr hWndInsertAfter, int X, int Y, int cx, int cy, uint uFlags);
    [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
    [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);
    [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
    [DllImport("user32.dll")] public static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);
    [DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr hWnd, IntPtr hdcBlt, uint nFlags);
    [DllImport("user32.dll", EntryPoint="GetWindowLongPtrW")] public static extern IntPtr GetWindowLongPtr64(IntPtr hWnd, int nIndex);
    [DllImport("user32.dll", EntryPoint="SetWindowLongPtrW")] public static extern IntPtr SetWindowLongPtr64(IntPtr hWnd, int nIndex, IntPtr dwNewLong);
    [DllImport("user32.dll", EntryPoint="GetWindowLongW")] public static extern int GetWindowLong32(IntPtr hWnd, int nIndex);
    [DllImport("user32.dll", EntryPoint="SetWindowLongW")] public static extern int SetWindowLong32(IntPtr hWnd, int nIndex, int dwNewLong);
    [DllImport("user32.dll")] public static extern IntPtr GetTopWindow(IntPtr hWnd);
    [DllImport("user32.dll")] public static extern IntPtr GetWindow(IntPtr hWnd, uint uCmd);
    [DllImport("user32.dll", CharSet=CharSet.Auto)] public static extern int GetClassName(IntPtr hWnd, StringBuilder lpClassName, int nMaxCount);

    public const int GWL_EXSTYLE = -20;
    public const long WS_EX_TRANSPARENT = 0x00000020L;
    public const long WS_EX_TOOLWINDOW = 0x00000080L;
    public const long WS_EX_TOPMOST = 0x00000008L;
    public const long WS_EX_LAYERED = 0x00080000L;
    public const long WS_EX_NOACTIVATE = 0x08000000L;

    public const uint SWP_NOSIZE = 0x0001;
    public const uint SWP_NOMOVE = 0x0002;
    public const uint SWP_NOACTIVATE = 0x0010;
    public const uint SWP_SHOWWINDOW = 0x0040;
    public const uint SWP_FRAMECHANGED = 0x0020;

    public static readonly IntPtr HWND_TOPMOST = new IntPtr(-1);
    public const uint GW_HWNDNEXT = 2;

    public static long GetExStyle(IntPtr hwnd) {
        if (IntPtr.Size == 8) return GetWindowLongPtr64(hwnd, GWL_EXSTYLE).ToInt64();
        return (long)GetWindowLong32(hwnd, GWL_EXSTYLE);
    }

    public static void ApplyClickThroughExStyle(IntPtr hwnd) {
        long cur = GetExStyle(hwnd);
        long next = cur | WS_EX_LAYERED | WS_EX_TRANSPARENT | WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW | WS_EX_TOPMOST;
        if (IntPtr.Size == 8) {
            SetWindowLongPtr64(hwnd, GWL_EXSTYLE, new IntPtr(next));
        } else {
            SetWindowLong32(hwnd, GWL_EXSTYLE, unchecked((int)next));
        }
        SetWindowPos(hwnd, HWND_TOPMOST, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_FRAMECHANGED);
    }

    public static bool IsHwndAboveClassName(IntPtr targetHwnd, string className) {
        if (targetHwnd == IntPtr.Zero) return false;
        int targetRank = -1;
        int otherRank = -1;
        int rank = 0;
        IntPtr cur = GetTopWindow(IntPtr.Zero);
        while (cur != IntPtr.Zero) {
            if (cur == targetHwnd && targetRank == -1) {
                targetRank = rank;
            } else if (IsWindowVisible(cur)) {
                StringBuilder cb = new StringBuilder(64);
                GetClassName(cur, cb, 64);
                if (cb.ToString() == className && otherRank == -1) {
                    otherRank = rank;
                }
            }
            if (targetRank != -1 && otherRank != -1) break;
            cur = GetWindow(cur, GW_HWNDNEXT);
            rank++;
            if (rank > 500) break;
        }
        if (targetRank == -1) return false;
        if (otherRank == -1) return true;
        return targetRank < otherRank;
    }

    public static IntPtr FindVisibleSlideShowHwnd() {
        IntPtr found = IntPtr.Zero;
        EnumWindows(delegate (IntPtr h, IntPtr l) {
            if (!IsWindowVisible(h)) return true;
            StringBuilder cb = new StringBuilder(64);
            GetClassName(h, cb, 64);
            if (cb.ToString() == "screenClass") {
                RECT rc;
                if (GetWindowRect(h, out rc) && rc.Left > -10000) {
                    found = h;
                    return false;
                }
            }
            return true;
        }, IntPtr.Zero);
        return found;
    }

    [StructLayout(LayoutKind.Sequential)]
    public struct RECT {
        public int Left;
        public int Top;
        public int Right;
        public int Bottom;
    }

    [StructLayout(LayoutKind.Sequential, CharSet=CharSet.Unicode)]
    public struct MONITORINFOEXW {
        public int cbSize;
        public RECT rcMonitor;
        public RECT rcWork;
        public uint dwFlags;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst=32)]
        public string szDevice;
    }

    public static MONITORINFOEXW[] GetLiveMonitors() {
        var list = new List<MONITORINFOEXW>();
        EnumDisplayMonitors(IntPtr.Zero, IntPtr.Zero, delegate (IntPtr hMon, IntPtr hdc, ref RECT rc, IntPtr data) {
            MONITORINFOEXW mi = new MONITORINFOEXW();
            mi.cbSize = Marshal.SizeOf(typeof(MONITORINFOEXW));
            if (GetMonitorInfoW(hMon, ref mi)) {
                list.Add(mi);
            }
            return true;
        }, IntPtr.Zero);
        return list.ToArray();
    }
}
"@

$keyerRefs = @(
    ([System.Drawing.Bitmap].Assembly.Location),
    ([System.Windows.Media.Imaging.BitmapSource].Assembly.Location),
    ([System.Windows.DependencyObject].Assembly.Location),
    ([System.Windows.Rect].Assembly.Location)
) | Select-Object -Unique

Add-Type -ReferencedAssemblies $keyerRefs -TypeDefinition @"
using System;
using System.Drawing;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;
using System.Windows.Media;
using System.Windows.Media.Imaging;

public class OvlKeyer {
    public static BitmapSource LoadKeyedBitmap(string filePath, string keyMode) {
        using (Bitmap src = new Bitmap(filePath)) {
            int w = src.Width;
            int h = src.Height;
            using (Bitmap argb = new Bitmap(w, h, System.Drawing.Imaging.PixelFormat.Format32bppArgb)) {
                using (Graphics g = Graphics.FromImage(argb)) {
                    g.DrawImage(src, 0, 0, w, h);
                }
                BitmapData bd = argb.LockBits(new Rectangle(0, 0, w, h), ImageLockMode.ReadOnly, System.Drawing.Imaging.PixelFormat.Format32bppArgb);
                int stride = bd.Stride;
                byte[] buf = new byte[stride * h];
                Marshal.Copy(bd.Scan0, buf, 0, buf.Length);
                argb.UnlockBits(bd);

                string mode = string.IsNullOrEmpty(keyMode) ? "alpha" : keyMode;
                for (int y = 0; y < h; y++) {
                    int rowOffset = y * stride;
                    for (int x = 0; x < w; x++) {
                        int idx = rowOffset + (x * 4);
                        byte b = buf[idx];
                        byte gr = buf[idx + 1];
                        byte r = buf[idx + 2];
                        byte a = buf[idx + 3];

                        if (mode == "alpha") {
                            if (a <= 3) buf[idx + 3] = 0;
                        } else if (mode == "luma-black") {
                            double lum = 0.2126 * r + 0.7152 * gr + 0.0722 * b;
                            double factor = 1.0;
                            if (lum <= 24.0) factor = 0.0;
                            else if (lum < 68.0) factor = (lum - 24.0) / 44.0;
                            buf[idx + 3] = (byte)Math.Round(a * factor);
                        } else if (mode == "luma-white") {
                            int minRgb = Math.Min(r, Math.Min(gr, b));
                            int distWhite = 255 - minRgb;
                            double factor = 1.0;
                            if (distWhite <= 18) factor = 0.0;
                            else if (distWhite < 58) factor = (distWhite - 18.0) / 40.0;
                            buf[idx + 3] = (byte)Math.Round(a * factor);
                        } else if (mode == "chroma-green") {
                            int maxRb = Math.Max(r, b);
                            int gDom = gr - maxRb;
                            double factor = 1.0;
                            if (gr > 80 && gDom >= 65) {
                                factor = 0.0;
                                buf[idx + 1] = (byte)maxRb;
                            } else if (gr > 55 && gDom > 25) {
                                factor = 1.0 - ((gDom - 25.0) / 40.0);
                                buf[idx + 1] = (byte)Math.Min((int)gr, maxRb + 12);
                            }
                            buf[idx + 3] = (byte)Math.Round(a * factor);
                        }
                    }
                }
                BitmapSource bs = BitmapSource.Create(w, h, 96.0, 96.0, PixelFormats.Bgra32, null, buf, stride);
                bs.Freeze();
                return bs;
            }
        }
    }
}
"@

$script:dpiContextLabel = "DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2"
try {
    [OvlWin32]::SetThreadDpiAwarenessContext([IntPtr](-4)) | Out-Null
    if (-not [OvlWin32]::SetProcessDpiAwarenessContext([IntPtr](-4))) {
        [OvlWin32]::SetProcessDPIAware() | Out-Null
        $script:dpiContextLabel = "DPI_AWARE_LEGACY"
    }
}
catch {
    [OvlWin32]::SetProcessDPIAware() | Out-Null
    $script:dpiContextLabel = "DPI_AWARE_FALLBACK"
}

function Write-OvlRes($obj) {
    $json = $obj | ConvertTo-Json -Compress -Depth 10
    $bytes = [System.Text.Encoding]::UTF8.GetBytes($json)
    $b64 = [Convert]::ToBase64String($bytes)
    [Console]::Out.WriteLine("OVL_RES:" + $b64)
    [Console]::Out.Flush()
}

function Resolve-TargetBounds($screenObj) {
    if ($null -ne $screenObj -and $null -ne $screenObj.width -and [int]$screenObj.width -gt 0 -and [int]$screenObj.height -gt 0) {
        $isPip = ($null -ne $screenObj.isPipStage -and [bool]$screenObj.isPipStage)
        $pipVis = if ($null -ne $screenObj.pipVisible) { [bool]$screenObj.pipVisible } else { $true }
        return @{
            x = [int]$screenObj.x
            y = [int]$screenObj.y
            width = [int]$screenObj.width
            height = [int]$screenObj.height
            deviceName = [string]$screenObj.deviceName
            isPipStage = $isPip
            pipVisible = $pipVis
        }
    }
    $rawMons = [OvlWin32]::GetLiveMonitors()
    $screens = @()
    foreach ($m in $rawMons) {
        $w = $m.rcMonitor.Right - $m.rcMonitor.Left
        $h = $m.rcMonitor.Bottom - $m.rcMonitor.Top
        $ww = $m.rcWork.Right - $m.rcWork.Left
        $wh = $m.rcWork.Bottom - $m.rcWork.Top
        $screens += [PSCustomObject]@{
            deviceName = $m.szDevice
            primary = (($m.dwFlags -band 1) -ne 0)
            x = $m.rcMonitor.Left
            y = $m.rcMonitor.Top
            width = $w
            height = $h
            workX = $m.rcWork.Left
            workY = $m.rcWork.Top
            workWidth = if ($ww -gt 0) { $ww } else { $w }
            workHeight = if ($wh -gt 0) { $wh } else { $h }
        }
    }
    if (-not [string]::IsNullOrEmpty($env:TARGET_DISPLAY)) {
        $cleanTarget = $env:TARGET_DISPLAY.Trim()
        $matched = $screens | Where-Object {
            $_.deviceName -eq $cleanTarget -or $_.deviceName.EndsWith($cleanTarget)
        } | Select-Object -First 1
        if ($null -ne $matched) {
            return @{ x = $matched.x; y = $matched.y; width = $matched.width; height = $matched.height; deviceName = $matched.deviceName; isPipStage = $false; pipVisible = $true }
        }
    }
    $sec = $screens | Where-Object { -not $_.primary } | Sort-Object -Descending { $_.width * $_.height } | Select-Object -First 1
    if ($null -ne $sec) {
        return @{ x = $sec.x; y = $sec.y; width = $sec.width; height = $sec.height; deviceName = $sec.deviceName; isPipStage = $false; pipVisible = $true }
    }
    $pri = $screens | Select-Object -First 1
    if ($null -ne $pri) {
        $targetW = [int][Math]::Round([double]$pri.width * (560.0 / 1920.0))
        $maxAllowedW = [Math]::Max(240, [int]$pri.workWidth - 20 - 16)
        $pipW = [Math]::Max([Math]::Min(400, $maxAllowedW), [Math]::Min(640, [Math]::Min($maxAllowedW, $targetW)))
        $pipH = [Math]::Max(180, [int][Math]::Round([double]$pipW * 9.0 / 16.0))
        $pipX = [Math]::Max([int]$pri.workX, ([int]$pri.workX + [int]$pri.workWidth) - $pipW - 20)
        $pipY = [Math]::Max([int]$pri.workY, ([int]$pri.workY + [int]$pri.workHeight) - $pipH - 16)
        return @{ x = $pipX; y = $pipY; width = $pipW; height = $pipH; deviceName = $pri.deviceName; isPipStage = $true; pipVisible = $true }
    }
    return @{ x = 1340; y = 700; width = 560; height = 315; deviceName = "\\.\DISPLAY1"; isPipStage = $true; pipVisible = $true }
}

function Parse-HexBrush([string]$hexStr, [string]$fallbackHex) {
    $useHex = if ([string]::IsNullOrWhiteSpace($hexStr)) { $fallbackHex } else { $hexStr }
    try {
        $c = [System.Windows.Media.ColorConverter]::ConvertFromString($useHex)
        $b = New-Object System.Windows.Media.SolidColorBrush($c)
        $b.Freeze()
        return $b
    } catch {
        $c = [System.Windows.Media.ColorConverter]::ConvertFromString($fallbackHex)
        $b = New-Object System.Windows.Media.SolidColorBrush($c)
        $b.Freeze()
        return $b
    }
}

function Get-ThemeColors([string]$themeId) {
    switch ($themeId) {
        "warm-light" {
            return @{ bg = "#F0F4F4F0"; border = "#2818181B"; title = "#18181B"; sub = "#52525B"; hasShadow = $true; hasBorder = $true }
        }
        "gold-classic" {
            return @{ bg = "#E616120C"; border = "#B8D9B362"; title = "#FDE68A"; sub = "#F5E7C6"; hasShadow = $true; hasBorder = $true }
        }
        "text-shadow" {
            return @{ bg = "#00000000"; border = "#00000000"; title = "#FFFFFF"; sub = "#E4E4E7"; hasShadow = $true; hasBorder = $false }
        }
        default {
            return @{ bg = "#D614161C"; border = "#2EFFFFFF"; title = "#FFFFFF"; sub = "#D4D4D8"; hasShadow = $true; hasBorder = $true }
        }
    }
}

function Format-SecText([int]$totalSec) {
    if ($totalSec -lt 0) { $totalSec = 0 }
    $h = [Math]::Floor($totalSec / 3600)
    $m = [Math]::Floor(($totalSec % 3600) / 60)
    $s = $totalSec % 60
    if ($h -gt 0) {
        return ("{0:D2}:{1:D2}:{2:D2}" -f [int]$h, [int]$m, [int]$s)
    }
    return ("{0:D2}:{1:D2}" -f [int]$m, [int]$s)
}

function Compute-OverlayStrings($ov) {
    $kind = [string]$ov.kind
    $nowMs = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
    if ($kind -eq "clock") {
        $fmt = if ($null -ne $ov.clockConfig -and $ov.clockConfig.format -eq "HH:mm:ss") { "HH:mm:ss" } else { "HH:mm" }
        $dt = [DateTime]::Now
        $main = $dt.ToString($fmt)
        $sub = ""
        if ($null -ne $ov.clockConfig -and [bool]$ov.clockConfig.showWeekday) {
            $dayIdx = [int]$dt.DayOfWeek
            $dayLabels = @("Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat")
            if ($null -ne $ov.weekdayLabels -and $ov.weekdayLabels.Count -eq 7) {
                $dayLabels = $ov.weekdayLabels
            }
            $sub = ("{0}/{1} {2}" -f $dt.Month, $dt.Day, $dayLabels[$dayIdx])
        }
        return @{ main = $main; sub = $sub }
    }
    if ($kind -eq "countdown") {
        $cd = $ov.countdownConfig
        $paused = ($null -ne $cd -and [bool]$cd.paused)
        $remMs = 0L
        if ($paused) {
            $remMs = [Math]::Max(0L, [int64]$cd.remainingMsWhenPaused)
        } elseif ($null -ne $cd) {
            $remMs = [Math]::Max(0L, [int64]$cd.endsAtMs - $nowMs)
        }
        $main = "00:00"
        if ($remMs -gt 0) {
            $ceilSec = [int][Math]::Ceiling($remMs / 1000.0)
            $main = Format-SecText $ceilSec
        } elseif ($null -ne $cd -and -not [string]::IsNullOrWhiteSpace([string]$cd.zeroText)) {
            $main = ([string]$cd.zeroText).Trim()
        }
        $sub = ""
        if ($paused) {
            $sub = if (-not [string]::IsNullOrWhiteSpace([string]$ov.pausedLabel)) { [string]$ov.pausedLabel } else { "PAUSED" }
        } elseif ($null -ne $cd -and $cd.mode -eq "targetTime" -and $remMs -gt 0) {
            $label = if (-not [string]::IsNullOrWhiteSpace([string]$ov.targetLabel)) { [string]$ov.targetLabel } else { "->" }
            $sub = ("{0} {1}" -f $label, [string]$cd.targetTimeHHmm)
        }
        return @{ main = $main; sub = $sub }
    }
    $heading = ""
    $subheading = ""
    if ($null -ne $ov.cardConfig) {
        $heading = [string]$ov.cardConfig.heading
        $subheading = [string]$ov.cardConfig.subheading
    }
    if ([string]::IsNullOrWhiteSpace($heading)) {
        $heading = [string]$ov.title
    }
    return @{ main = $heading; sub = $subheading }
}

$script:window = New-Object System.Windows.Window
$script:window.Title = "StageDeck DSK Overlay"
$script:window.WindowStyle = [System.Windows.WindowStyle]::None
$script:window.AllowsTransparency = $true
$script:window.Background = [System.Windows.Media.Brushes]::Transparent
$script:window.Topmost = $true
$script:window.ShowInTaskbar = $false
$script:window.ShowActivated = $false
$script:window.ResizeMode = [System.Windows.ResizeMode]::NoResize
$script:window.WindowStartupLocation = [System.Windows.WindowStartupLocation]::Manual
$script:window.Left = 0
$script:window.Top = 0
$script:window.Width = 100
$script:window.Height = 100

$script:canvas = New-Object System.Windows.Controls.Canvas
$script:canvas.Background = [System.Windows.Media.Brushes]::Transparent
$script:canvas.IsHitTestVisible = $false
$script:window.Content = $script:canvas

$script:overlayHwnd = [IntPtr]::Zero
$script:currentBounds = Resolve-TargetBounds $null
$script:currentOverlays = @()
$script:isBlackScreen = $false
$script:bmpCache = @{}

$script:lastDipW = 1920.0
$script:lastDipH = 1080.0
$script:lastRenderedItems = @()
$script:isWindowShown = $false
$script:lastBoundsKey = ""
$script:dynamicNodes = @{}

function Get-KeyedBitmapCached([string]$localPath, [string]$keyMode) {
    if ([string]::IsNullOrWhiteSpace($localPath) -or -not (Test-Path $localPath)) {
        return $null
    }
    $mode = if ([string]::IsNullOrWhiteSpace($keyMode)) { "alpha" } else { $keyMode }
    $mtime = 0L
    try { $mtime = ([System.IO.FileInfo]::new($localPath)).LastWriteTimeUtc.Ticks } catch {}
    $cacheKey = "$localPath|$mtime|$mode"
    if ($script:bmpCache.ContainsKey($cacheKey)) {
        return $script:bmpCache[$cacheKey]
    }
    if ($script:bmpCache.Count -ge 32) {
        $script:bmpCache.Clear()
    }
    try {
        $bs = [OvlKeyer]::LoadKeyedBitmap($localPath, $mode)
        $script:bmpCache[$cacheKey] = $bs
        return $bs
    } catch {
        return $null
    }
}

$script:window.Add_SourceInitialized({
    $helper = New-Object System.Windows.Interop.WindowInteropHelper($script:window)
    $script:overlayHwnd = $helper.Handle
    if ($script:overlayHwnd -ne [IntPtr]::Zero) {
        [OvlWin32]::ApplyClickThroughExStyle($script:overlayHwnd)
    }
})

$script:window.Show()
if ($script:overlayHwnd -ne [IntPtr]::Zero) {
    [OvlWin32]::ShowWindow($script:overlayHwnd, 0) | Out-Null
}

# ---- fonts / layouts / backdrops (numbers come from src/core/overlay-design.mjs) ----
$script:backdropCache = @{}
function Get-BackdropBitmap($path) {
    if ([string]::IsNullOrWhiteSpace($path) -or -not (Test-Path -LiteralPath $path -PathType Leaf)) { return $null }
    if (-not $script:backdropCache.ContainsKey($path)) {
        try {
            $bmp = New-Object System.Windows.Media.Imaging.BitmapImage
            $bmp.BeginInit()
            $bmp.CacheOption = [System.Windows.Media.Imaging.BitmapCacheOption]::OnLoad
            $bmp.UriSource = New-Object System.Uri($path)
            $bmp.EndInit()
            $bmp.Freeze()
            $script:backdropCache[$path] = $bmp
        } catch { return $null }
    }
    return $script:backdropCache[$path]
}

function New-OverlayFont($uri) {
    $names = "Microsoft JhengHei UI, Segoe UI, Arial"
    if (-not [string]::IsNullOrWhiteSpace($uri)) { $names = "$uri, $names" }
    return New-Object System.Windows.Media.FontFamily($names)
}

# Mirrors fitMainSize() in overlay-design.mjs
function Get-FitMainSize([string]$text, $sd) {
    $em = [double]$sd.emWidth
    $ems = 0.0
    foreach ($c in $text.ToCharArray()) {
        if ([int]$c -ge 0x2E80) { $ems += 1.0 } elseif ($c -eq ':') { $ems += $em * 0.5 } else { $ems += $em }
    }
    $ratio = if ($sd.layout -eq "ring") { 0.7 } else { 0.84 }
    return [Math]::Min([double]$sd.spec.main, ([double]$sd.spec.w * $ratio) / [Math]::Max(0.5, $ems))
}

function Get-RingFraction($ov) {
    $cd = $ov.countdownConfig
    if ([string]$ov.kind -ne "countdown" -or $null -eq $cd -or [double]$cd.totalMs -le 0) { return 1.0 }
    $rem = if ([bool]$cd.paused) { [double]$cd.remainingMsWhenPaused } else { [double]$cd.endsAtMs - [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds() }
    return [Math]::Max(0.0, [Math]::Min(1.0, $rem / [double]$cd.totalMs))
}

function New-ArcGeometry([double]$size, [double]$fraction) {
    $c = $size / 2.0
    $r = $size * 0.47
    $sweep = [Math]::Max(0.0, [Math]::Min(0.9999, $fraction)) * 2.0 * [Math]::PI
    $fig = New-Object System.Windows.Media.PathFigure
    $fig.StartPoint = New-Object System.Windows.Point($c, ($c - $r))
    $seg = New-Object System.Windows.Media.ArcSegment
    $seg.Point = New-Object System.Windows.Point(($c + $r * [Math]::Sin($sweep)), ($c - $r * [Math]::Cos($sweep)))
    $seg.Size = New-Object System.Windows.Size($r, $r)
    $seg.IsLargeArc = ($sweep -gt [Math]::PI)
    $seg.SweepDirection = [System.Windows.Media.SweepDirection]::Clockwise
    $fig.Segments.Add($seg)
    $geo = New-Object System.Windows.Media.PathGeometry
    $geo.Figures.Add($fig)
    return $geo
}

function Render-OverlayCanvas {
    $script:canvas.Children.Clear()
    $script:dynamicNodes = @{}
    $script:lastRenderedItems = @()
    $visibleList = @($script:currentOverlays | Where-Object { $null -ne $_ -and ($_.visible -ne $false) })
    $isHiddenByPip = ($null -ne $script:currentBounds -and $script:currentBounds.isPipStage -eq $true -and $script:currentBounds.pipVisible -eq $false)
    if ($script:isBlackScreen -or $visibleList.Count -eq 0 -or $isHiddenByPip) {
        if ($script:isWindowShown -and $script:overlayHwnd -ne [IntPtr]::Zero) {
            [OvlWin32]::ShowWindow($script:overlayHwnd, 0) | Out-Null
        }
        $script:isWindowShown = $false
        return
    }

    $b = $script:currentBounds
    $boundsKey = "$($b.x),$($b.y),$($b.width),$($b.height)"
    if ($script:overlayHwnd -ne [IntPtr]::Zero) {
        if (-not $script:isWindowShown -or ($boundsKey -ne $script:lastBoundsKey)) {
            [OvlWin32]::SetWindowPos($script:overlayHwnd, [OvlWin32]::HWND_TOPMOST, [int]$b.x, [int]$b.y, [int]$b.width, [int]$b.height, [OvlWin32]::SWP_NOACTIVATE -bor [OvlWin32]::SWP_SHOWWINDOW) | Out-Null
            [OvlWin32]::ShowWindow($script:overlayHwnd, 8) | Out-Null
            $script:window.UpdateLayout()
            $script:isWindowShown = $true
            $script:lastBoundsKey = $boundsKey
        } else {
            [OvlWin32]::SetWindowPos($script:overlayHwnd, [OvlWin32]::HWND_TOPMOST, 0, 0, 0, 0, [OvlWin32]::SWP_NOMOVE -bor [OvlWin32]::SWP_NOSIZE -bor [OvlWin32]::SWP_NOACTIVATE) | Out-Null
        }
    }

    $cw = [double]$b.width
    $ch = [double]$b.height
    try {
        $ps = [System.Windows.PresentationSource]::FromVisual($script:window)
        if ($null -ne $ps -and $null -ne $ps.CompositionTarget) {
            $m = $ps.CompositionTarget.TransformFromDevice
            if ($m.M11 -gt 0 -and $m.M22 -gt 0) {
                $cw = [double]$b.width * $m.M11
                $ch = [double]$b.height * $m.M22
            }
        }
    } catch { }
    if ($cw -le 10) { $cw = [double]$b.width }
    if ($ch -le 10) { $ch = [double]$b.height }
    $script:lastDipW = $cw
    $script:lastDipH = $ch
    $baseUnit = $cw / 1920.0

    $visibleList = @($visibleList | Where-Object { $_.stageDesign.layout -eq "hero" }) + @($visibleList | Where-Object { $_.stageDesign.layout -ne "hero" })

    foreach ($ov in $visibleList) {
        $scale = if ($null -ne $ov.scale) { [double]$ov.scale } else { 1.0 }
        $scale = [Math]::Max(0.5, [Math]::Min(2.5, $scale))
        $sd = $ov.stageDesign
        $layout = if ($null -ne $sd -and $null -ne $sd.layout) { [string]$sd.layout } else { "box" }
        if ($layout -eq "hero") { $scale = 1.0 }
        $u = $baseUnit * $scale
        $theme = Get-ThemeColors ([string]$ov.theme)
        $strs = Compute-OverlayStrings $ov
        $kind = [string]$ov.kind
        $ovOpacity = if ($null -ne $ov.opacity) { [double]$ov.opacity } else { 1.0 }
        $ovOpacity = [Math]::Max(0.0, [Math]::Min(1.0, $ovOpacity))

        if ($kind -eq "image" -or $kind -eq "ppt-key") {
            $localImg = [string]$ov.localImagePath
            $keyMode = if ($null -ne $ov.keyMode) { [string]$ov.keyMode } else { "alpha" }
            $bmpSrc = Get-KeyedBitmapCached $localImg $keyMode
            if ($null -ne $bmpSrc) {
                $isFull = $true
                if ($kind -eq "image" -and $null -ne $ov.imageConfig -and $ov.imageConfig.fitFullscreen -eq $false) { $isFull = $false }
                if ($kind -eq "ppt-key" -and $null -ne $ov.pptKeyConfig -and $ov.pptKeyConfig.fitFullscreen -eq $false) { $isFull = $false }

                $wpfImg = New-Object System.Windows.Controls.Image
                $wpfImg.Source = $bmpSrc
                $wpfImg.Stretch = [System.Windows.Media.Stretch]::Uniform
                $wpfImg.Opacity = $ovOpacity
                [System.Windows.Media.RenderOptions]::SetBitmapScalingMode($wpfImg, [System.Windows.Media.BitmapScalingMode]::HighQuality)

                if ($isFull) {
                    $wpfImg.Width = $cw
                    $wpfImg.Height = $ch
                    [System.Windows.Controls.Canvas]::SetLeft($wpfImg, 0.0)
                    [System.Windows.Controls.Canvas]::SetTop($wpfImg, 0.0)
                    $script:lastRenderedItems += @{
                        channel = [string]$ov.channel
                        kind = $kind
                        leftNorm = 0.0
                        topNorm = 0.0
                        widthNorm = 1.0
                        heightNorm = 1.0
                    }
                } else {
                    $aspect = if ($bmpSrc.PixelWidth -gt 0 -and $bmpSrc.PixelHeight -gt 0) {
                        [double]$bmpSrc.PixelHeight / [double]$bmpSrc.PixelWidth
                    } else { 0.5625 }
                    $targetW = [Math]::Max(48.0 * $baseUnit, [Math]::Min($cw * 0.92, 640.0 * $u))
                    $targetH = $targetW * $aspect
                    if ($targetH -gt ($ch * 0.92)) {
                        $targetH = $ch * 0.92
                        $targetW = $targetH / [Math]::Max(0.05, $aspect)
                    }
                    $wpfImg.Width = $targetW
                    $wpfImg.Height = $targetH
                    $xNorm = if ($null -ne $ov.xNorm) { [double]$ov.xNorm } else { 0.5 }
                    $yNorm = if ($null -ne $ov.yNorm) { [double]$ov.yNorm } else { 0.5 }
                    $leftPx = ($xNorm * $cw) - ($targetW / 2.0)
                    $topPx = ($yNorm * $ch) - ($targetH / 2.0)
                    $leftPx = [Math]::Max(0.0, [Math]::Min([Math]::Max(0.0, $cw - $targetW), $leftPx))
                    $topPx = [Math]::Max(0.0, [Math]::Min([Math]::Max(0.0, $ch - $targetH), $topPx))
                    [System.Windows.Controls.Canvas]::SetLeft($wpfImg, $leftPx)
                    [System.Windows.Controls.Canvas]::SetTop($wpfImg, $topPx)
                    $script:lastRenderedItems += @{
                        channel = [string]$ov.channel
                        kind = $kind
                        leftNorm = [Math]::Round($leftPx / $cw, 4)
                        topNorm = [Math]::Round($topPx / $ch, 4)
                        widthNorm = [Math]::Round($targetW / $cw, 4)
                        heightNorm = [Math]::Round($targetH / $ch, 4)
                    }
                }
                $script:canvas.Children.Add($wpfImg) | Out-Null
                continue
            }
        }

        $border = New-Object System.Windows.Controls.Border
        $border.Background = Parse-HexBrush $theme.bg "#D614161C"
        $border.BorderBrush = Parse-HexBrush $theme.border "#2EFFFFFF"
        $border.BorderThickness = if ($theme.hasBorder) { New-Object System.Windows.Thickness([Math]::Max(1, 1.5 * $u)) } else { New-Object System.Windows.Thickness(0) }
        $border.CornerRadius = New-Object System.Windows.CornerRadius([Math]::Max(3, 14 * $u))
        $padX = if ($kind -eq "card") { 28 * $u } else { 22 * $u }
        $padY = if ($kind -eq "card") { 16 * $u } else { 12 * $u }
        $border.Padding = New-Object System.Windows.Thickness($padX, $padY, $padX, $padY)
        $border.MaxWidth = $cw * 0.92
        $ovOpacity = if ($null -ne $ov.opacity) { [double]$ov.opacity } else { 1.0 }
        $border.Opacity = [Math]::Max(0.0, [Math]::Min(1.0, $ovOpacity))

        if ($theme.hasShadow) {
            $eff = New-Object System.Windows.Media.Effects.DropShadowEffect
            $eff.Color = [System.Windows.Media.Colors]::Black
            $eff.BlurRadius = [Math]::Max(6, 16 * $u)
            $eff.ShadowDepth = [Math]::Max(2, 4 * $u)
            $eff.Opacity = 0.65
            $border.Effect = $eff
        }

        $stack = New-Object System.Windows.Controls.StackPanel
        $stack.Orientation = [System.Windows.Controls.Orientation]::Vertical

        $alignMode = [System.Windows.TextAlignment]::Center
        if ($kind -eq "card" -and $null -ne $ov.cardConfig) {
            if ($ov.cardConfig.align -eq "left") { $alignMode = [System.Windows.TextAlignment]::Left }
            elseif ($ov.cardConfig.align -eq "right") { $alignMode = [System.Windows.TextAlignment]::Right }
        }

        $mainTb = New-Object System.Windows.Controls.TextBlock
        $mainTb.Text = [string]$strs.main
        $mainTb.Foreground = Parse-HexBrush $theme.title "#FFFFFF"
        $mainTb.FontFamily = New-OverlayFont ([string]$sd.fontUri)
        $mainTb.FontWeight = [System.Windows.FontWeights]::Bold
        $mainTb.TextAlignment = $alignMode
        $mainTb.TextWrapping = [System.Windows.TextWrapping]::Wrap
        $mainTb.FontSize = if ($kind -eq "clock") { [Math]::Max(8, 46 * $u) } elseif ($kind -eq "countdown") { [Math]::Max(9, 56 * $u) } else { [Math]::Max(7, 42 * $u) }
        if ($kind -eq "clock" -or $kind -eq "countdown") {
            [System.Windows.Documents.Typography]::SetNumeralAlignment($mainTb, [System.Windows.FontNumeralAlignment]::Tabular)
        }
        if (-not [string]::IsNullOrWhiteSpace([string]$sd.heading)) {
            $headTb = New-Object System.Windows.Controls.TextBlock
            $headTb.Text = [string]$sd.heading
            $headTb.Foreground = Parse-HexBrush $theme.title "#FFFFFF"
            $headTb.FontFamily = New-OverlayFont ([string]$sd.headingFontUri)
            $headTb.FontWeight = [System.Windows.FontWeights]::Bold
            $headTb.TextAlignment = $alignMode
            $headSize = if ($layout -eq "box") { 22.0 } else { [double]$sd.spec.heading }
            $headTb.FontSize = [Math]::Max(5, $headSize * $u)
            $stack.Children.Add($headTb) | Out-Null
        }
        if ($layout -ne "box") {
            $mainTb.TextWrapping = [System.Windows.TextWrapping]::NoWrap
            $mainTb.FontSize = [Math]::Max(5, (Get-FitMainSize ([string]$strs.main) $sd) * $u)
        }
        $stack.Children.Add($mainTb) | Out-Null

        $subTb = $null
        if (-not [string]::IsNullOrWhiteSpace([string]$strs.sub)) {
            $subTb = New-Object System.Windows.Controls.TextBlock
            $subTb.Text = [string]$strs.sub
            $subTb.Foreground = Parse-HexBrush $theme.sub "#D4D4D8"
            $subTb.FontFamily = New-OverlayFont ([string]$sd.headingFontUri)
            $subTb.FontWeight = [System.Windows.FontWeights]::SemiBold
            $subTb.TextAlignment = $alignMode
            $subTb.TextWrapping = [System.Windows.TextWrapping]::Wrap
            $subTb.Margin = New-Object System.Windows.Thickness(0, [Math]::Max(2, 4 * $u), 0, 0)
            $subTb.FontSize = if ($kind -eq "card") { [Math]::Max(6, 26 * $u) } else { [Math]::Max(5, 20 * $u) }
            if ($layout -ne "box") { $subTb.FontSize = [Math]::Max(5, [double]$sd.spec.sub * $u) }
            $stack.Children.Add($subTb) | Out-Null
        }

        $arc = $null
        $ringSize = 0.0
        if ($layout -eq "box") {
            $border.Child = $stack
        } else {
            $boxW = if ($layout -eq "hero") { $cw } else { [double]$sd.spec.w * $u }
            $boxH = if ($layout -eq "hero") { $ch } else { [double]$sd.spec.h * $u }
            $border.Width = $boxW
            $border.Height = $boxH
            $border.MaxWidth = $cw
            $border.Padding = New-Object System.Windows.Thickness(0)
            $stack.VerticalAlignment = [System.Windows.VerticalAlignment]::Center
            $stack.HorizontalAlignment = [System.Windows.HorizontalAlignment]::Center
            if ($layout -eq "hero") {
                $border.CornerRadius = New-Object System.Windows.CornerRadius(0)
                $border.BorderThickness = New-Object System.Windows.Thickness(0)
                $border.Effect = $null
            }
            $bmp = Get-BackdropBitmap ([string]$sd.backdropPath)
            if ($null -ne $bmp) {
                $brush = New-Object System.Windows.Media.ImageBrush($bmp)
                $brush.Stretch = if ($layout -eq "plaque") { [System.Windows.Media.Stretch]::Fill } else { [System.Windows.Media.Stretch]::UniformToFill }
                $border.Background = $brush
                $border.BorderThickness = New-Object System.Windows.Thickness(0)
                $border.Effect = $null
                if ([string]$sd.backdrop -like "/*") {
                    $glow = New-Object System.Windows.Media.Effects.DropShadowEffect
                    $glow.Color = [System.Windows.Media.Colors]::Black
                    $glow.BlurRadius = [Math]::Max(4, 12 * $u)
                    $glow.ShadowDepth = [Math]::Max(1, 2 * $u)
                    $stack.Effect = $glow
                }
            }
            if ($layout -eq "ring") {
                $ringSize = $boxW
                $border.CornerRadius = New-Object System.Windows.CornerRadius($boxW / 2.0)
                $border.BorderThickness = New-Object System.Windows.Thickness(0)
                $grid = New-Object System.Windows.Controls.Grid
                $track = New-Object System.Windows.Shapes.Ellipse
                $track.Width = $boxW * 0.94 + 12 * $u
                $track.Height = $track.Width
                $track.Stroke = Parse-HexBrush $theme.title "#FFFFFF"
                $track.StrokeThickness = 12 * $u
                $track.Opacity = 0.18
                $grid.Children.Add($track) | Out-Null
                $arc = New-Object System.Windows.Shapes.Path
                $arc.Stroke = Parse-HexBrush $theme.title "#FFFFFF"
                $arc.StrokeThickness = 16 * $u
                $arc.StrokeStartLineCap = [System.Windows.Media.PenLineCap]::Round
                $arc.StrokeEndLineCap = [System.Windows.Media.PenLineCap]::Round
                $arc.Data = New-ArcGeometry $boxW (Get-RingFraction $ov)
                $grid.Children.Add($arc) | Out-Null
                $grid.Children.Add($stack) | Out-Null
                $border.Child = $grid
            } else {
                $border.Child = $stack
            }
        }
        $border.Measure([System.Windows.Size]::new($cw, $ch))
        $desired = $border.DesiredSize

        $xNorm = if ($null -ne $ov.xNorm) { [double]$ov.xNorm } else { 0.5 }
        $yNorm = if ($null -ne $ov.yNorm) { [double]$ov.yNorm } else { 0.5 }
        $leftPx = ($xNorm * $cw) - ($desired.Width / 2.0)
        $topPx = ($yNorm * $ch) - ($desired.Height / 2.0)
        $leftPx = [Math]::Max(0.0, [Math]::Min([Math]::Max(0.0, $cw - $desired.Width), $leftPx))
        $topPx = [Math]::Max(0.0, [Math]::Min([Math]::Max(0.0, $ch - $desired.Height), $topPx))

        [System.Windows.Controls.Canvas]::SetLeft($border, $leftPx)
        [System.Windows.Controls.Canvas]::SetTop($border, $topPx)
        $script:lastRenderedItems += @{
            channel = [string]$ov.channel
            kind = $kind
            leftNorm = [Math]::Round($leftPx / $cw, 4)
            topNorm = [Math]::Round($topPx / $ch, 4)
            widthNorm = [Math]::Round($desired.Width / $cw, 4)
            heightNorm = [Math]::Round($desired.Height / $ch, 4)
        }
        $script:canvas.Children.Add($border) | Out-Null
        if (($kind -eq "clock" -or $kind -eq "countdown") -and -not [string]::IsNullOrWhiteSpace([string]$ov.id)) {
            $script:dynamicNodes[[string]$ov.id] = @{
                ov = $ov
                border = $border
                mainTb = $mainTb
                subTb = $subTb
                lastMain = [string]$strs.main
                lastSub = [string]$strs.sub
                xNorm = $xNorm
                yNorm = $yNorm
                cw = $cw
                ch = $ch
                lastWidth = [double]$desired.Width
                lastHeight = [double]$desired.Height
                sd = $sd
                layout = $layout
                u = $u
                arc = $arc
                ringSize = $ringSize
            }
        }
    }
}

function Update-DynamicOverlayTexts {
    if ($script:dynamicNodes.Count -eq 0) { return }
    foreach ($entry in @($script:dynamicNodes.Values)) {
        $strs = Compute-OverlayStrings $entry.ov
        $newMain = [string]$strs.main
        $newSub = [string]$strs.sub
        if ($newMain -eq $entry.lastMain -and $newSub -eq $entry.lastSub) {
            continue
        }
        $hadSub = ($null -ne $entry.subTb)
        $hasSubNow = (-not [string]::IsNullOrWhiteSpace($newSub))
        if ($hadSub -ne $hasSubNow) {
            Render-OverlayCanvas
            return
        }
        $entry.mainTb.Text = $newMain
        if ($entry.layout -ne "box") {
            $entry.mainTb.FontSize = [Math]::Max(5, (Get-FitMainSize $newMain $entry.sd) * $entry.u)
        }
        if ($null -ne $entry.arc) {
            $entry.arc.Data = New-ArcGeometry $entry.ringSize (Get-RingFraction $entry.ov)
        }
        if ($null -ne $entry.subTb) {
            $entry.subTb.Text = $newSub
        }
        $entry.lastMain = $newMain
        $entry.lastSub = $newSub
        $entry.border.Measure([System.Windows.Size]::new($entry.cw, $entry.ch))
        $desired = $entry.border.DesiredSize
        if ([Math]::Abs($desired.Width - $entry.lastWidth) -gt 0.5 -or [Math]::Abs($desired.Height - $entry.lastHeight) -gt 0.5) {
            $leftPx = ($entry.xNorm * $entry.cw) - ($desired.Width / 2.0)
            $topPx = ($entry.yNorm * $entry.ch) - ($desired.Height / 2.0)
            $leftPx = [Math]::Max(0.0, [Math]::Min([Math]::Max(0.0, $entry.cw - $desired.Width), $leftPx))
            $topPx = [Math]::Max(0.0, [Math]::Min([Math]::Max(0.0, $entry.ch - $desired.Height), $topPx))
            [System.Windows.Controls.Canvas]::SetLeft($entry.border, $leftPx)
            [System.Windows.Controls.Canvas]::SetTop($entry.border, $topPx)
            $entry.lastWidth = [double]$desired.Width
            $entry.lastHeight = [double]$desired.Height
        }
    }
}

$script:cmdQueue = [System.Collections.Concurrent.ConcurrentQueue[string]]::new()
$script:stdinDone = $false

$readerRunspace = [runspacefactory]::CreateRunspace()
$readerRunspace.Open()
$readerPs = [powershell]::Create()
$readerPs.Runspace = $readerRunspace
$readerPs.AddScript({
    param($q)
    try {
        while ($true) {
            $line = [Console]::In.ReadLine()
            if ($null -eq $line) {
                $q.Enqueue("__EOF__")
                break
            }
            if (-not [string]::IsNullOrWhiteSpace($line)) {
                $q.Enqueue($line)
            }
        }
    } catch {
        $q.Enqueue("__EOF__")
    }
}).AddArgument($script:cmdQueue) | Out-Null
$readerAsync = $readerPs.BeginInvoke()

$script:tickCounter = 0

$cmdTimer = New-Object System.Windows.Threading.DispatcherTimer
$cmdTimer.Interval = [TimeSpan]::FromMilliseconds(16)
$cmdTimer.Add_Tick({
    $line = $null
    while ($script:cmdQueue.TryDequeue([ref]$line)) {
        if ($line -eq "__EOF__") {
            $cmdTimer.Stop()
            $script:window.Close()
            [System.Windows.Threading.Dispatcher]::CurrentDispatcher.InvokeShutdown()
            return
        }
        $reqId = ""
        try {
            $rawJson = [System.Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($line.Trim()))
            $req = $rawJson | ConvertFrom-Json
            $cmd = [string]$req.cmd
            $p = $req.payload
            $id = [string]$req.id
            $reqId = $id

            if ($cmd -eq "SYNC_OVERLAYS") {
                if ($null -ne $p.screen) {
                    $script:currentBounds = Resolve-TargetBounds $p.screen
                }
                $script:isBlackScreen = [bool]$p.isBlackScreen
                if ($null -ne $p.overlays) {
                    $script:currentOverlays = @($p.overlays)
                } else {
                    $script:currentOverlays = @()
                }
                Render-OverlayCanvas
                Write-OvlRes @{ id = $id; ok = $true; count = $script:currentOverlays.Count; hwnd = $script:overlayHwnd.ToInt64() }
            }
            elseif ($cmd -eq "SET_BOUNDS") {
                $script:currentBounds = Resolve-TargetBounds $p.screen
                Render-OverlayCanvas
                Write-OvlRes @{ id = $id; ok = $true; bounds = $script:currentBounds }
            }
            elseif ($cmd -eq "DIAG_TRUTH") {
                $exStyle = if ($script:overlayHwnd -ne [IntPtr]::Zero) { [OvlWin32]::GetExStyle($script:overlayHwnd) } else { 0L }
                $isVis = if ($script:overlayHwnd -ne [IntPtr]::Zero) { [OvlWin32]::IsWindowVisible($script:overlayHwnd) } else { $false }
                $rc = New-Object OvlWin32+RECT
                if ($script:overlayHwnd -ne [IntPtr]::Zero) {
                    [OvlWin32]::GetWindowRect($script:overlayHwnd, [ref]$rc) | Out-Null
                }
                $abovePpt = [OvlWin32]::IsHwndAboveClassName($script:overlayHwnd, "screenClass")
                $keyerReady = ($null -ne ("OvlKeyer" -as [type]))
                Write-OvlRes @{
                    id = $id
                    ok = $true
                    keyerReady = $keyerReady
                    hwnd = $script:overlayHwnd.ToInt64()
                    isVisible = $isVis
                    exStyle = $exStyle
                    hasLayered = (($exStyle -band [OvlWin32]::WS_EX_LAYERED) -ne 0)
                    hasTransparent = (($exStyle -band [OvlWin32]::WS_EX_TRANSPARENT) -ne 0)
                    hasNoActivate = (($exStyle -band [OvlWin32]::WS_EX_NOACTIVATE) -ne 0)
                    hasTopmost = (($exStyle -band [OvlWin32]::WS_EX_TOPMOST) -ne 0)
                    dpiContext = $script:dpiContextLabel
                    isAboveSlideShow = $abovePpt
                    visibleCount = @($script:currentOverlays | Where-Object { $null -ne $_ -and ($_.visible -ne $false) }).Count
                    renderedItems = @($script:lastRenderedItems)
                    rect = @{
                        left = $rc.Left
                        top = $rc.Top
                        width = ($rc.Right - $rc.Left)
                        height = ($rc.Bottom - $rc.Top)
                    }
                }
            }
            elseif ($cmd -eq "CAPTURE_COMPOSITE") {
                $outPath = [string]$p.outputPath
                $b = $script:currentBounds
                $w = [Math]::Max(320, [int]$b.width)
                $h = [Math]::Max(180, [int]$b.height)
                $bmp = New-Object System.Drawing.Bitmap($w, $h)
                $g = [System.Drawing.Graphics]::FromImage($bmp)
                $g.Clear([System.Drawing.Color]::FromArgb(18, 19, 22))

                $pptHwnd = [OvlWin32]::FindVisibleSlideShowHwnd()
                if ($pptHwnd -ne [IntPtr]::Zero) {
                    $hdc = $g.GetHdc()
                    [OvlWin32]::PrintWindow($pptHwnd, $hdc, 2) | Out-Null
                    $g.ReleaseHdc($hdc)
                }

                $cw = if ($null -ne $script:lastDipW -and $script:lastDipW -gt 10) { [double]$script:lastDipW } else { [double]$w }
                $ch = if ($null -ne $script:lastDipH -and $script:lastDipH -gt 10) { [double]$script:lastDipH } else { [double]$h }
                $script:canvas.Measure([System.Windows.Size]::new($cw, $ch))
                $script:canvas.Arrange([System.Windows.Rect]::new(0, 0, $cw, $ch))
                $script:canvas.UpdateLayout()

                $dpiX = 96.0 * ([double]$w / $cw)
                $dpiY = 96.0 * ([double]$h / $ch)
                $rtb = New-Object System.Windows.Media.Imaging.RenderTargetBitmap($w, $h, $dpiX, $dpiY, [System.Windows.Media.PixelFormats]::Pbgra32)
                $rtb.Render($script:canvas)

                $enc = New-Object System.Windows.Media.Imaging.PngBitmapEncoder
                $enc.Frames.Add([System.Windows.Media.Imaging.BitmapFrame]::Create($rtb))
                $ms = New-Object System.IO.MemoryStream
                $enc.Save($ms)
                $ms.Position = 0
                $ovlBmp = [System.Drawing.Bitmap]::new($ms)

                $overlayPixels = 0
                for ($sx = 0; $sx -lt $w; $sx += 12) {
                    for ($sy = 0; $sy -lt $h; $sy += 12) {
                        $px = $ovlBmp.GetPixel($sx, $sy)
                        if ($px.A -gt 20) {
                            $overlayPixels++
                        }
                    }
                }

                $g.DrawImage($ovlBmp, 0, 0, $w, $h)
                $ovlBmp.Dispose()
                $ms.Dispose()
                $g.Dispose()

                $dir = [System.IO.Path]::GetDirectoryName($outPath)
                if (-not [string]::IsNullOrEmpty($dir) -and -not [System.IO.Directory]::Exists($dir)) {
                    [System.IO.Directory]::CreateDirectory($dir) | Out-Null
                }
                $bmp.Save($outPath, [System.Drawing.Imaging.ImageFormat]::Png)
                $bmp.Dispose()
                Write-OvlRes @{
                    id = $id
                    ok = ($overlayPixels -gt 20)
                    outputPath = $outPath
                    width = $w
                    height = $h
                    overlayPixels = $overlayPixels
                    hasPptBase = ($pptHwnd -ne [IntPtr]::Zero)
                }
            }
            elseif ($cmd -eq "ENSURE_TOPMOST") {
                if (-not $script:isBlackScreen -and $script:currentOverlays.Count -gt 0 -and $script:overlayHwnd -ne [IntPtr]::Zero) {
                    [OvlWin32]::SetWindowPos($script:overlayHwnd, [OvlWin32]::HWND_TOPMOST, 0, 0, 0, 0, [OvlWin32]::SWP_NOMOVE -bor [OvlWin32]::SWP_NOSIZE -bor [OvlWin32]::SWP_NOACTIVATE) | Out-Null
                }
                Write-OvlRes @{ id = $id; ok = $true; hwnd = $script:overlayHwnd.ToInt64() }
            }
            elseif ($cmd -eq "SHUTDOWN") {
                Write-OvlRes @{ id = $id; ok = $true }
                $cmdTimer.Stop()
                $script:window.Close()
                [System.Windows.Threading.Dispatcher]::CurrentDispatcher.InvokeShutdown()
                return
            }
            else {
                Write-OvlRes @{ id = $id; ok = $false; error = "Unknown cmd: $cmd" }
            }
        } catch {
            Write-OvlRes @{ id = $reqId; ok = $false; error = $_.Exception.Message }
        }
    }
})
$cmdTimer.Start()

$clockTimer = New-Object System.Windows.Threading.DispatcherTimer
$clockTimer.Interval = [TimeSpan]::FromMilliseconds(250)
$clockTimer.Add_Tick({
    $script:tickCounter++
    $hasDynamic = $false
    foreach ($ov in $script:currentOverlays) {
        if ($null -ne $ov -and ($ov.kind -eq "clock" -or $ov.kind -eq "countdown")) {
            $hasDynamic = $true
            break
        }
    }
    $isHiddenByPip = ($null -ne $script:currentBounds -and $script:currentBounds.isPipStage -eq $true -and $script:currentBounds.pipVisible -eq $false)
    if ($hasDynamic -and -not $script:isBlackScreen -and (-not $isHiddenByPip) -and $script:currentOverlays.Count -gt 0) {
        if ($script:dynamicNodes.Count -eq 0) {
            Render-OverlayCanvas
        } else {
            Update-DynamicOverlayTexts
        }
    }
    if (($script:tickCounter % 6) -eq 0 -and -not $script:isBlackScreen -and (-not $isHiddenByPip) -and $script:currentOverlays.Count -gt 0 -and $script:overlayHwnd -ne [IntPtr]::Zero) {
        [OvlWin32]::SetWindowPos($script:overlayHwnd, [OvlWin32]::HWND_TOPMOST, 0, 0, 0, 0, [OvlWin32]::SWP_NOMOVE -bor [OvlWin32]::SWP_NOSIZE -bor [OvlWin32]::SWP_NOACTIVATE) | Out-Null
    }
})
$clockTimer.Start()

Write-OvlRes @{ type = "READY"; bounds = $script:currentBounds; hwnd = $script:overlayHwnd.ToInt64(); dpiContext = $script:dpiContextLabel }

[System.Windows.Threading.Dispatcher]::Run()

try { $clockTimer.Stop() } catch {}
try { $cmdTimer.Stop() } catch {}
try { $readerPs.Stop(); $readerRunspace.Close() } catch {}
