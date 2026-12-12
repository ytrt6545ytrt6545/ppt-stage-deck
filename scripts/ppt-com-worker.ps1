# ============================================================================
# PowerPoint COM Persistent Dual-Deck Worker (100% 7-Bit ASCII Safe)
# Uses ShowType=1 (screenClass native fullscreen) + Per-Monitor DPI V2 (-4)
# + Real-time PrintWindow Live Frame Preview + WindowFromPoint Z-Order Truth
# ============================================================================
$ErrorActionPreference = "Continue"

Add-Type @"
using System;
using System.Text;
using System.Runtime.InteropServices;

public class PptWin32 {
    public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);
    public delegate bool MonitorEnumProc(IntPtr hMonitor, IntPtr hdcMonitor, ref RECT lprcMonitor, IntPtr dwData);
    [DllImport("user32.dll")] public static extern IntPtr SetThreadDpiAwarenessContext(IntPtr value);
    [DllImport("user32.dll")] public static extern bool SetProcessDpiAwarenessContext(IntPtr value);
    [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
    [DllImport("user32.dll")] public static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);
    [DllImport("user32.dll")] public static extern bool EnumDisplayMonitors(IntPtr hdc, IntPtr lprcClip, MonitorEnumProc lpfnEnum, IntPtr dwData);
    [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern bool GetMonitorInfoW(IntPtr hMonitor, ref MONITORINFOEXW lpmi);
    [DllImport("user32.dll", CharSet=CharSet.Auto)] public static extern int GetClassName(IntPtr hWnd, StringBuilder lpClassName, int nMaxCount);
    [DllImport("user32.dll", CharSet=CharSet.Auto)] public static extern int GetWindowText(IntPtr hWnd, StringBuilder lpString, int nMaxCount);
    [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr hWnd, IntPtr hWndInsertAfter, int X, int Y, int cx, int cy, uint uFlags);
    [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
    [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);
    [DllImport("user32.dll")] public static extern bool GetClientRect(IntPtr hWnd, out RECT lpRect);
    [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
    [DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr hWnd, IntPtr hdcBlt, uint nFlags);
    [DllImport("user32.dll")] public static extern IntPtr WindowFromPoint(POINT pt);
    [DllImport("user32.dll")] public static extern IntPtr ChildWindowFromPointEx(IntPtr hwndParent, POINT pt, uint uFlags);
    [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr hWnd, uint Msg, IntPtr wParam, IntPtr lParam);
    [DllImport("user32.dll")] public static extern IntPtr GetAncestor(IntPtr hWnd, uint gaFlags);
    [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
    [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);
    [DllImport("user32.dll", EntryPoint="GetWindowLongPtrW")] public static extern IntPtr GetWindowLongPtr64(IntPtr hWnd, int nIndex);
    [DllImport("user32.dll", EntryPoint="SetWindowLongPtrW")] public static extern IntPtr SetWindowLongPtr64(IntPtr hWnd, int nIndex, IntPtr dwNewLong);
    [DllImport("user32.dll", EntryPoint="GetWindowLongW")] public static extern int GetWindowLong32(IntPtr hWnd, int nIndex);
    [DllImport("user32.dll", EntryPoint="SetWindowLongW")] public static extern int SetWindowLong32(IntPtr hWnd, int nIndex, int dwNewLong);
    [DllImport("user32.dll")] public static extern bool AttachThreadInput(uint idAttach, uint idAttachTo, bool fAttach);
    [DllImport("kernel32.dll")] public static extern uint GetCurrentThreadId();

    public static void RestoreFocus(IntPtr targetHwnd) {
        if (targetHwnd == IntPtr.Zero) return;
        IntPtr fg = GetForegroundWindow();
        if (fg == targetHwnd) return;
        uint dummy;
        uint fgTid = GetWindowThreadProcessId(fg, out dummy);
        uint curTid = GetCurrentThreadId();
        if (fgTid != 0 && fgTid != curTid) {
            AttachThreadInput(curTid, fgTid, true);
            SetForegroundWindow(targetHwnd);
            AttachThreadInput(curTid, fgTid, false);
        } else {
            SetForegroundWindow(targetHwnd);
        }
    }

    [StructLayout(LayoutKind.Sequential)]
    public struct RECT {
        public int Left;
        public int Top;
        public int Right;
        public int Bottom;
    }

    [StructLayout(LayoutKind.Sequential)]
    public struct POINT {
        public int X;
        public int Y;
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
        var list = new System.Collections.Generic.List<MONITORINFOEXW>();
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

    // Native (C#) slideshow window finder: avoids PowerShell scriptblock delegate callbacks
    public static IntPtr FindSlideShow(string baseName) {
        IntPtr exact = IntPtr.Zero;
        IntPtr anyScreen = IntPtr.Zero;
        EnumWindows(delegate (IntPtr h, IntPtr l) {
            StringBuilder cb = new StringBuilder(64);
            GetClassName(h, cb, 64);
            if (cb.ToString() == "screenClass") {
                if (anyScreen == IntPtr.Zero) anyScreen = h;
                StringBuilder tb = new StringBuilder(512);
                GetWindowText(h, tb, 512);
                string title = tb.ToString();
                if (!String.IsNullOrEmpty(baseName) && title.IndexOf(baseName, StringComparison.OrdinalIgnoreCase) >= 0) {
                    exact = h;
                    return false;
                }
            }
            return true;
        }, IntPtr.Zero);
        return (exact != IntPtr.Zero) ? exact : anyScreen;
    }

    [DllImport("user32.dll")] public static extern int GetSystemMetrics(int nIndex);

    private static bool IsPptProcessWindow(IntPtr h) {
        uint pid;
        GetWindowThreadProcessId(h, out pid);
        try {
            return System.Diagnostics.Process.GetProcessById((int)pid).ProcessName.Equals("POWERPNT", StringComparison.OrdinalIgnoreCase);
        } catch { return false; }
    }

    // A PowerPoint modal dialog (macro MsgBox, security prompt...) hidden under the stage window
    // freezes every COM call. Raise any such dialog above topmost stage windows (and pull it onto
    // the primary monitor if it sits elsewhere) so the operator can see and answer it.
    public static void RescuePptDialogs() {
        EnumWindows(delegate (IntPtr h, IntPtr l) {
            if (!IsWindowVisible(h)) return true;
            StringBuilder cb = new StringBuilder(64);
            GetClassName(h, cb, 64);
            string c = cb.ToString();
            if (c != "#32770" && !c.StartsWith("bosa_sdm")) return true;
            if (!IsPptProcessWindow(h)) return true;
            RECT rc;
            if (!GetWindowRect(h, out rc)) return true;
            int sw = GetSystemMetrics(0);
            int sh = GetSystemMetrics(1);
            int w = rc.Right - rc.Left;
            int ht = rc.Bottom - rc.Top;
            bool onPrimary = rc.Right > 0 && rc.Left < sw && rc.Bottom > 0 && rc.Top < sh;
            if (onPrimary) {
                SetWindowPos(h, HWND_TOPMOST, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_SHOWWINDOW);
            } else {
                SetWindowPos(h, HWND_TOPMOST, (sw - w) / 2, (sh - ht) / 2, 0, 0, SWP_NOSIZE | SWP_SHOWWINDOW);
            }
            return true;
        }, IntPtr.Zero);
    }

    private static System.Threading.Thread rescueThread;
    public static void StartDialogRescue() {
        if (rescueThread != null) return;
        rescueThread = new System.Threading.Thread(delegate () {
            while (true) {
                try { RescuePptDialogs(); } catch { }
                System.Threading.Thread.Sleep(1000);
            }
        });
        rescueThread.IsBackground = true;
        rescueThread.Start();
    }

    public static void HideAllSlideShows() {
        EnumWindows(delegate (IntPtr h, IntPtr l) {
            StringBuilder cb = new StringBuilder(64);
            GetClassName(h, cb, 64);
            if (cb.ToString() == "screenClass") {
                RECT rc;
                if (GetWindowRect(h, out rc) && rc.Left <= -10000) {
                    return true;
                }
                SetWindowPos(h, HWND_NOTOPMOST, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE);
                SetWindowPos(h, HWND_BOTTOM, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE);
                ShowWindow(h, 0);
            }
            return true;
        }, IntPtr.Zero);
    }

    public static void WakeStageDisplay(bool topmost) {
        EnumWindows(delegate (IntPtr h, IntPtr l) {
            StringBuilder tb = new StringBuilder(512);
            GetWindowText(h, tb, 512);
            string title = tb.ToString();
            if (title.IndexOf("Stage Display", StringComparison.OrdinalIgnoreCase) >= 0 ||
                title.IndexOf("\u7b2c\u4e8c\u87a2\u5e55\u96f6\u96dc\u8a0a\u653e\u6620\u8259", StringComparison.OrdinalIgnoreCase) >= 0) {
                ShowWindow(h, 8);
                SetWindowPos(h, HWND_TOPMOST, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_SHOWWINDOW | SWP_NOACTIVATE);
                if (!topmost) {
                    SetWindowPos(h, HWND_NOTOPMOST, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_SHOWWINDOW | SWP_NOACTIVATE);
                }
            }
            return true;
        }, IntPtr.Zero);
    }

    public static void RelocateStageDisplay(int x, int y, int w, int h, bool hideWindow, bool topmost) {
        EnumWindows(delegate (IntPtr hwnd, IntPtr l) {
            StringBuilder tb = new StringBuilder(512);
            GetWindowText(hwnd, tb, 512);
            string title = tb.ToString();
            if (title.IndexOf("Stage Display [Standalone]", StringComparison.OrdinalIgnoreCase) >= 0) {
                if (hideWindow) {
                    SetWindowPos(hwnd, HWND_NOTOPMOST, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE);
                    SetWindowPos(hwnd, HWND_BOTTOM, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE);
                    ShowWindow(hwnd, 0);
                } else {
                    ShowWindow(hwnd, 8);
                    IntPtr insertAfter = topmost ? HWND_TOPMOST : HWND_NOTOPMOST;
                    SetWindowPos(hwnd, insertAfter, x, y, w, h, SWP_SHOWWINDOW | SWP_NOACTIVATE);
                }
            }
            return true;
        }, IntPtr.Zero);
    }

    private static bool IsAmrtfScreenWindow(string title) {
        if (String.IsNullOrEmpty(title)) return false;
        if (title.IndexOf("\u64ad\u63a7\u8259", StringComparison.OrdinalIgnoreCase) >= 0 ||
            title.IndexOf("\u64cd\u4f5c\u8259", StringComparison.OrdinalIgnoreCase) >= 0 ||
            title.IndexOf("PPT \u73fe\u5834\u5c0e\u64ad", StringComparison.OrdinalIgnoreCase) >= 0 ||
            title.IndexOf("Stage Display", StringComparison.OrdinalIgnoreCase) >= 0) {
            return false;
        }
        return title.IndexOf("\u5ee3\u6d77\u660e\u6708", StringComparison.OrdinalIgnoreCase) >= 0 ||
               title.IndexOf("\u5927\u6148\u6069", StringComparison.OrdinalIgnoreCase) >= 0 ||
               title.IndexOf("clear-moonlight-great-ocean", StringComparison.OrdinalIgnoreCase) >= 0 ||
               title.IndexOf("amrtf.org", StringComparison.OrdinalIgnoreCase) >= 0;
    }

    public static void ShowAmrtfOnTargetScreen(int x, int y, int w, int h) {
        EnumWindows(delegate (IntPtr hwnd, IntPtr l) {
            StringBuilder tb = new StringBuilder(512);
            GetWindowText(hwnd, tb, 512);
            if (IsAmrtfScreenWindow(tb.ToString())) {
                ShowWindow(hwnd, 8);
                SetWindowPos(hwnd, HWND_NOTOPMOST, x, y, w, h, SWP_SHOWWINDOW | SWP_NOACTIVATE);
                SetWindowPos(hwnd, HWND_TOPMOST, x, y, w, h, SWP_SHOWWINDOW | SWP_NOACTIVATE);
            }
            return true;
        }, IntPtr.Zero);
    }

    public static void HideAmrtfWindow() {
        EnumWindows(delegate (IntPtr hwnd, IntPtr l) {
            StringBuilder tb = new StringBuilder(512);
            GetWindowText(hwnd, tb, 512);
            if (IsAmrtfScreenWindow(tb.ToString())) {
                SetWindowPos(hwnd, HWND_NOTOPMOST, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE);
                SetWindowPos(hwnd, HWND_BOTTOM, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE);
                ShowWindow(hwnd, 0);
            }
            return true;
        }, IntPtr.Zero);
    }

    public const uint SWP_NOSIZE = 0x0001;
    public const uint SWP_NOMOVE = 0x0002;
    public const uint SWP_NOACTIVATE = 0x0010;
    public const uint SWP_SHOWWINDOW = 0x0040;
    public static readonly IntPtr HWND_TOPMOST = new IntPtr(-1);
    public static readonly IntPtr HWND_NOTOPMOST = new IntPtr(-2);
    public static readonly IntPtr HWND_BOTTOM = new IntPtr(1);
}
"@

# Enable Per-Monitor DPI Awareness V2 (-4) before loading System.Windows.Forms
try {
    [PptWin32]::SetThreadDpiAwarenessContext([IntPtr](-4)) | Out-Null
    if (-not [PptWin32]::SetProcessDpiAwarenessContext([IntPtr](-4))) {
        [PptWin32]::SetProcessDPIAware() | Out-Null
    }
}
catch {
    [PptWin32]::SetProcessDPIAware() | Out-Null
}
[PptWin32]::StartDialogRescue()
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
Add-Type -AssemblyName Microsoft.VisualBasic

# Application.Run is a ParamArray method that the PowerShell COM adapter cannot bind directly.
# Use VB CallByName (late binding) instead of System.Reflection InvokeMember.
function Invoke-PptRun($app, [string]$macroRef) {
    return [Microsoft.VisualBasic.Interaction]::CallByName($app, 'Run', [Microsoft.VisualBasic.CallType]::Method, $macroRef)
}

# Hang-safe macro runner: Application.Run blocks until the macro returns. Macros with loops,
# timers or MsgBox would freeze this single-threaded worker forever. Run it on a separate STA
# runspace and give up waiting after $timeoutMs (the macro keeps running inside PowerPoint).
$script:hungMacroRuns = 0
function Invoke-PptRunSafe($app, [string]$macroRef, [int]$timeoutMs = 6000) {
    $rs = [runspacefactory]::CreateRunspace()
    $rs.ApartmentState = [System.Threading.ApartmentState]::STA
    $rs.Open()
    $ps = [powershell]::Create()
    $ps.Runspace = $rs
    [void]$ps.AddScript({
        param($ref)
        Add-Type -AssemblyName Microsoft.VisualBasic
        $a = [System.Runtime.InteropServices.Marshal]::GetActiveObject('PowerPoint.Application')
        [Microsoft.VisualBasic.Interaction]::CallByName($a, 'Run', [Microsoft.VisualBasic.CallType]::Method, $ref) | Out-Null
    }).AddArgument($macroRef)
    $ar = $ps.BeginInvoke()
    if ($ar.AsyncWaitHandle.WaitOne($timeoutMs)) {
        try {
            $ps.EndInvoke($ar) | Out-Null
        }
        finally {
            $ps.Dispose()
            $rs.Dispose()
        }
        return $true
    }
    # Timed out: leave the runspace alone (disposing would block on the hung call) and move on.
    $script:hungMacroRuns++
    [Console]::Error.WriteLine("Macro run timed out after ${timeoutMs}ms: $macroRef")
    [PptWin32]::RescuePptDialogs()
    return $true
}

$script:globalPreviewsDir = ""
$script:pipVisible = $true

function Get-TargetScreen {
    $rawMons = [PptWin32]::GetLiveMonitors()
    $screens = @()
    foreach ($m in $rawMons) {
        $w = $m.rcMonitor.Right - $m.rcMonitor.Left
        $h = $m.rcMonitor.Bottom - $m.rcMonitor.Top
        $ww = $m.rcWork.Right - $m.rcWork.Left
        $wh = $m.rcWork.Bottom - $m.rcWork.Top
        $screens += [PSCustomObject]@{
            DeviceName = $m.szDevice
            Primary    = (($m.dwFlags -band 1) -ne 0)
            Bounds     = [PSCustomObject]@{
                X      = $m.rcMonitor.Left
                Y      = $m.rcMonitor.Top
                Width  = $w
                Height = $h
            }
            WorkArea   = [PSCustomObject]@{
                X      = $m.rcWork.Left
                Y      = $m.rcWork.Top
                Width  = if ($ww -gt 0) { $ww } else { $w }
                Height = if ($wh -gt 0) { $wh } else { $h }
            }
        }
    }
    if ($screens.Count -eq 0) {
        foreach ($s in [System.Windows.Forms.Screen]::AllScreens) {
            $screens += [PSCustomObject]@{
                DeviceName = $s.DeviceName
                Primary    = [bool]$s.Primary
                Bounds     = [PSCustomObject]@{ X = $s.Bounds.X; Y = $s.Bounds.Y; Width = $s.Bounds.Width; Height = $s.Bounds.Height }
                WorkArea   = [PSCustomObject]@{ X = $s.WorkingArea.X; Y = $s.WorkingArea.Y; Width = $s.WorkingArea.Width; Height = $s.WorkingArea.Height }
            }
        }
    }

    $chosen = $null
    # 1. Explicit display name via environment variable
    if (-not [string]::IsNullOrEmpty($env:TARGET_DISPLAY)) {
        $cleanTarget = $env:TARGET_DISPLAY.Trim()
        $chosen = $screens | Where-Object {
            $_.DeviceName -eq $cleanTarget -or
            $_.DeviceName.EndsWith($cleanTarget) -or
            ($_.DeviceName -replace '[^0-9]', '') -eq ($cleanTarget -replace '[^0-9]', '')
        } | Select-Object -First 1
    }

    # 2. Filter non-primary screens and pick highest resolution/area (broadcast 16:9 priority)
    if ($null -eq $chosen) {
        $secList = @($screens | Where-Object { -not $_.Primary })
        if ($secList.Count -gt 0) {
            $chosen = $secList | Sort-Object -Descending { ($_.Bounds.Width * $_.Bounds.Height) } | Select-Object -First 1
        }
    }

    # 3. Fallback to primary screen
    if ($null -eq $chosen) {
        $chosen = $screens | Where-Object { $_.Primary } | Select-Object -First 1
        if ($null -eq $chosen) { $chosen = $screens[0] }
    }

    if (-not [bool]$chosen.Primary) {
        return [PSCustomObject]@{
            DeviceName   = $chosen.DeviceName
            Primary      = $false
            IsPipStage   = $false
            PipVisible   = $true
            Bounds       = $chosen.Bounds
            FullBounds   = $chosen.Bounds
            WorkArea     = $chosen.WorkArea
            MonitorCount = $screens.Count
        }
    }

    # Single-screen A2 mode: downgrade target stage rectangle to 16:9 bottom-right PiP window
    $mB = $chosen.Bounds
    $wA = if ($null -ne $chosen.WorkArea -and $chosen.WorkArea.Width -gt 0) { $chosen.WorkArea } else { $mB }
    $targetW = [int][Math]::Round([double]$mB.Width * (560.0 / 1920.0))
    $maxAllowedW = [Math]::Max(240, [int]$wA.Width - 20 - 16)
    $pipW = [Math]::Max([Math]::Min(400, $maxAllowedW), [Math]::Min(640, [Math]::Min($maxAllowedW, $targetW)))
    $pipH = [Math]::Max(180, [int][Math]::Round([double]$pipW * 9.0 / 16.0))
    $pipX = [Math]::Max([int]$wA.X, ([int]$wA.X + [int]$wA.Width) - $pipW - 20)
    $pipY = [Math]::Max([int]$wA.Y, ([int]$wA.Y + [int]$wA.Height) - $pipH - 16)

    return [PSCustomObject]@{
        DeviceName   = $chosen.DeviceName
        Primary      = $true
        IsPipStage   = $true
        PipVisible   = [bool]$script:pipVisible
        Bounds       = [PSCustomObject]@{ X = $pipX; Y = $pipY; Width = $pipW; Height = $pipH }
        FullBounds   = $mB
        WorkArea     = $wA
        MonitorCount = $screens.Count
    }
}

function Get-TopWindowInfoAtTargetScreenCenter {
    $scr = Get-TargetScreen
    $b = $scr.Bounds
    $pt = New-Object PptWin32+POINT
    $pt.X = $b.X + [int]($b.Width / 2)
    $pt.Y = $b.Y + [int]($b.Height / 2)
    $h = [PptWin32]::WindowFromPoint($pt)
    if ($h -eq [IntPtr]::Zero) {
        return @{ hwnd = 0; className = ""; title = "" }
    }
    $root = [PptWin32]::GetAncestor($h, 2)
    if ($root -eq [IntPtr]::Zero) { $root = $h }
    $sb = New-Object System.Text.StringBuilder 256
    [PptWin32]::GetClassName($root, $sb, 256) | Out-Null
    $tb = New-Object System.Text.StringBuilder 512
    [PptWin32]::GetWindowText($root, $tb, 512) | Out-Null
    $rc = New-Object PptWin32+RECT
    [PptWin32]::GetWindowRect($root, [ref]$rc) | Out-Null
    return @{
        hwnd      = $root.ToInt64()
        className = $sb.ToString()
        title     = $tb.ToString()
        rect      = "$($rc.Left),$($rc.Top) $($rc.Right - $rc.Left)x$($rc.Bottom - $rc.Top)"
        probePt   = "$($pt.X),$($pt.Y)"
    }
}

function Find-SlideShowHwnd([string]$baseName) {
    try {
        return [PptWin32]::FindSlideShow($baseName)
    }
    catch {
        return [IntPtr]::Zero
    }
}

function Place-SlideShowOnTargetScreen($entry, [bool]$bringToFront) {
    if ($null -eq $entry -or $entry.hwnd -eq [IntPtr]::Zero) { return }
    $hwnd = $entry.hwnd
    $scr = Get-TargetScreen
    $b = $scr.Bounds
    $isPip = [bool]$scr.IsPipStage
    if ($isPip -and (-not $script:pipVisible)) {
        Park-SlideShowOffScreen $entry
        return
    }
    $rc = New-Object PptWin32+RECT
    [PptWin32]::GetWindowRect($hwnd, [ref]$rc) | Out-Null

    $needsMove = ($rc.Left -ne $b.X) -or ($rc.Top -ne $b.Y) -or (($rc.Right - $rc.Left) -ne $b.Width) -or (($rc.Bottom - $rc.Top) -ne $b.Height)
    if ($bringToFront) {
        if ($isPip) {
            [PptWin32]::ShowWindow($hwnd, 8) | Out-Null
            $pipFlags = [PptWin32]::SWP_SHOWWINDOW -bor [PptWin32]::SWP_NOACTIVATE
            if ($needsMove) {
                [PptWin32]::SetWindowPos($hwnd, [PptWin32]::HWND_NOTOPMOST, $b.X, $b.Y, $b.Width, $b.Height, $pipFlags) | Out-Null
                [PptWin32]::SetWindowPos($hwnd, [PptWin32]::HWND_TOPMOST, $b.X, $b.Y, $b.Width, $b.Height, $pipFlags) | Out-Null
            }
            else {
                $noMovePipFlags = [PptWin32]::SWP_NOMOVE -bor [PptWin32]::SWP_NOSIZE -bor $pipFlags
                [PptWin32]::SetWindowPos($hwnd, [PptWin32]::HWND_NOTOPMOST, 0, 0, 0, 0, $noMovePipFlags) | Out-Null
                [PptWin32]::SetWindowPos($hwnd, [PptWin32]::HWND_TOPMOST, 0, 0, 0, 0, $noMovePipFlags) | Out-Null
            }
            try { $entry.ssw.Activate() } catch {}
        }
        else {
            [PptWin32]::ShowWindow($hwnd, 5) | Out-Null
            if ($needsMove) {
                [PptWin32]::SetWindowPos($hwnd, [PptWin32]::HWND_NOTOPMOST, $b.X, $b.Y, $b.Width, $b.Height, [PptWin32]::SWP_SHOWWINDOW) | Out-Null
                [PptWin32]::SetWindowPos($hwnd, [PptWin32]::HWND_TOPMOST, $b.X, $b.Y, $b.Width, $b.Height, [PptWin32]::SWP_SHOWWINDOW) | Out-Null
            }
            else {
                [PptWin32]::SetWindowPos($hwnd, [PptWin32]::HWND_NOTOPMOST, 0, 0, 0, 0, ([PptWin32]::SWP_NOMOVE -bor [PptWin32]::SWP_NOSIZE -bor [PptWin32]::SWP_SHOWWINDOW)) | Out-Null
                [PptWin32]::SetWindowPos($hwnd, [PptWin32]::HWND_TOPMOST, 0, 0, 0, 0, ([PptWin32]::SWP_NOMOVE -bor [PptWin32]::SWP_NOSIZE -bor [PptWin32]::SWP_SHOWWINDOW)) | Out-Null
            }
            try { $entry.ssw.Activate() } catch {}
        }
    }
    else {
        [PptWin32]::ShowWindow($hwnd, 8) | Out-Null
        if ($needsMove) {
            [PptWin32]::SetWindowPos($hwnd, [PptWin32]::HWND_NOTOPMOST, $b.X, $b.Y, $b.Width, $b.Height, [PptWin32]::SWP_NOACTIVATE) | Out-Null
        }
        else {
            [PptWin32]::SetWindowPos($hwnd, [PptWin32]::HWND_NOTOPMOST, 0, 0, 0, 0, ([PptWin32]::SWP_NOMOVE -bor [PptWin32]::SWP_NOSIZE -bor [PptWin32]::SWP_NOACTIVATE)) | Out-Null
        }
        [PptWin32]::SetWindowPos($hwnd, [PptWin32]::HWND_BOTTOM, 0, 0, 0, 0, ([PptWin32]::SWP_NOMOVE -bor [PptWin32]::SWP_NOSIZE -bor [PptWin32]::SWP_NOACTIVATE)) | Out-Null
    }
}

function Capture-WindowLivePng([IntPtr]$hwnd, [string]$outPath) {
    if ($hwnd -eq [IntPtr]::Zero -or [string]::IsNullOrEmpty($outPath)) {
        return @{ ok = $false; nonBlankSamples = 0; width = 0; height = 0 }
    }
    $rc = New-Object PptWin32+RECT
    [PptWin32]::GetWindowRect($hwnd, [ref]$rc) | Out-Null
    $w = [Math]::Max(100, ($rc.Right - $rc.Left))
    $ht = [Math]::Max(100, ($rc.Bottom - $rc.Top))
    $bmp = New-Object System.Drawing.Bitmap($w, $ht)
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $hdc = $g.GetHdc()
    [PptWin32]::PrintWindow($hwnd, $hdc, 2) | Out-Null
    $g.ReleaseHdc($hdc)

    $nonBlankSamples = 0
    $bgPx = $bmp.GetPixel([int]($w * 0.08), [int]($ht * 0.5))
    $stepX = [Math]::Max(2, [int][Math]::Round(8.0 * ([double]$w / 1920.0)))
    $stepY = [Math]::Max(2, [int][Math]::Round(8.0 * ([double]$ht / 1080.0)))
    for ($sx = [int]($w * 0.15); $sx -lt [int]($w * 0.85); $sx += $stepX) {
        for ($sy = [int]($ht * 0.2); $sy -lt [int]($ht * 0.8); $sy += $stepY) {
            $px = $bmp.GetPixel($sx, $sy)
            if ($px.R -lt 200 -and $px.R -gt 0) {
                $nonBlankSamples++
            }
            elseif ($px.R -eq 0 -and $px.G -eq 0 -and $px.B -eq 0 -and $bgPx.R -gt 240) {
                $nonBlankSamples++
            }
            elseif ($bgPx.R -eq 0 -and $bgPx.G -eq 0 -and $bgPx.B -eq 0 -and ($px.R -gt 15 -or $px.G -gt 15 -or $px.B -gt 15)) {
                $nonBlankSamples++
            }
        }
    }

    $isValidCapture = ($nonBlankSamples -gt 0) -or ($bgPx.R -gt 10 -or $bgPx.G -gt 10 -or $bgPx.B -gt 10)
    if ($isValidCapture) {
        $bmp.Save($outPath, [System.Drawing.Imaging.ImageFormat]::Png)
    }
    $g.Dispose()
    $bmp.Dispose()
    return @{ ok = $isValidCapture; nonBlankSamples = $nonBlankSamples; width = $w; height = $ht }
}

$pptApp = $null
$openDecks = @{}
$slots = @{
    pgm = $null
    pvw = $null
}
$stageMode = "ppt"
$script:lastControllerHwnd = [IntPtr]::Zero

function Save-ControllerFocus {
    $fg = [PptWin32]::GetForegroundWindow()
    if ($fg -eq [IntPtr]::Zero) { return }
    $cb = New-Object System.Text.StringBuilder 128
    [PptWin32]::GetClassName($fg, $cb, $cb.Capacity) | Out-Null
    $cls = $cb.ToString()
    if ($cls -ne "screenClass" -and $cls -ne "PPTFrameClass" -and $cls -ne "paneClassDC") {
        $script:lastControllerHwnd = $fg
    }
}

function Restore-ControllerFocus {
    if ($script:lastControllerHwnd -ne [IntPtr]::Zero) {
        [PptWin32]::RestoreFocus($script:lastControllerHwnd)
    }
    $scrNow = Get-TargetScreen
    if ($scrNow.IsPipStage -and (-not $script:pipVisible)) {
        return
    }
    if ($script:stageMode -eq "ppt" -and $script:slots.pgm -and $script:openDecks.ContainsKey($script:slots.pgm)) {
        $pgmHwnd = $script:openDecks[$script:slots.pgm].hwnd
        if ($pgmHwnd -ne [IntPtr]::Zero) {
            [PptWin32]::SetWindowPos($pgmHwnd, [PptWin32]::HWND_TOPMOST, 0, 0, 0, 0, ([PptWin32]::SWP_NOMOVE -bor [PptWin32]::SWP_NOSIZE -bor [PptWin32]::SWP_SHOWWINDOW -bor [PptWin32]::SWP_NOACTIVATE)) | Out-Null
        }
    }
}

function Ensure-PptApp {
    if ($null -ne $script:pptApp) {
        $ver = ""
        try { $ver = [string]$script:pptApp.Version } catch { $ver = "" }
        if ([string]::IsNullOrWhiteSpace($ver)) {
            $script:pptApp = $null
            $script:openDecks = @{}
        }
    }
    if ($null -eq $script:pptApp) {
        $script:pptApp = New-Object -ComObject PowerPoint.Application
        try { $script:pptApp.DisplayAlerts = 1 } catch {}
        try { $script:pptApp.AutomationSecurity = 1 } catch {}
    }
    return $script:pptApp
}

function Ensure-DeckPresAlive($entry) {
    if ($null -eq $entry) { return $false }
    $app = Ensure-PptApp
    if ($null -ne $entry.pres) {
        $alive = $false
        try {
            $slidesObj = $entry.pres.Slides
            $ssSettings = $entry.pres.SlideShowSettings
            if ($null -ne $slidesObj -and $null -ne $ssSettings -and [int]$slidesObj.Count -ge 1) {
                $alive = $true
            }
        }
        catch {
            $alive = $false
        }
        if ($alive) {
            return $true
        }
        $entry.pres = $null
        $entry.ssw = $null
        $entry.hwnd = [IntPtr]::Zero
        $entry.macroActive = $false
    }
    if ([string]::IsNullOrWhiteSpace([string]$entry.filePath) -or -not (Test-Path ([string]$entry.filePath))) {
        return $false
    }
    try {
        $reopened = $app.Presentations.Open([string]$entry.filePath, -1, 0, 0)
        if ($null -eq $reopened -or $null -eq $reopened.SlideShowSettings) {
            return $false
        }
        $entry.pres = $reopened
        $entry.slideCount = [int]$reopened.Slides.Count
        return $true
    }
    catch {
        return $false
    }
}

function Ensure-DeckLoaded([string]$deckId, [string]$filePath, [string]$previewsDir) {
    $script:globalPreviewsDir = $previewsDir
    $app = Ensure-PptApp
    $prevSavedSlide = 1
    if ($script:openDecks.ContainsKey($deckId)) {
        $entry = $script:openDecks[$deckId]
        if (-not [string]::IsNullOrEmpty($previewsDir)) {
            $entry.previewsDir = $previewsDir
        }
        $prevSavedSlide = if ($entry.savedSlide -ge 1) { [int]$entry.savedSlide } else { 1 }
        $samePath = [string]::Equals([string]$entry.filePath, [string]$filePath, [System.StringComparison]::OrdinalIgnoreCase)
        if ($samePath) {
            if (Ensure-DeckPresAlive $entry) {
                return $entry
            }
            $script:openDecks.Remove($deckId)
        }
        else {
            Stop-DeckMacros $entry
            Close-SlideShowWindow $entry
            try { if ($null -ne $entry.pres) { $entry.pres.Close() } } catch {}
            $script:openDecks.Remove($deckId)
        }
    }

    $pres = $app.Presentations.Open($filePath, -1, 0, 0)
    $count = $pres.Slides.Count
    $clicks = @()
    $deckPrevDir = Join-Path $previewsDir $deckId
    if (-not (Test-Path $deckPrevDir)) {
        New-Item -ItemType Directory -Force -Path $deckPrevDir | Out-Null
    }

    $clicksMetaPath = Join-Path $deckPrevDir "_meta.json"
    $loadedFromCache = $false
    if (Test-Path $clicksMetaPath) {
        try {
            $cachedMeta = Get-Content -Path $clicksMetaPath -Raw -Encoding UTF8 | ConvertFrom-Json
            $pngFiles = @(Get-ChildItem -Path $deckPrevDir -Filter "slide-*.png" -ErrorAction SilentlyContinue)
            if ($cachedMeta.slideCount -eq $count -and $pngFiles.Count -ge $count) {
                $clicks = @($cachedMeta.slideClicks)
                $loadedFromCache = $true
            }
        }
        catch {}
    }

    if (-not $loadedFromCache) {
        for ($i = 1; $i -le $count; $i++) {
            $sl = $pres.Slides.Item($i)
            $cCount = 0
            try {
                $ms = $sl.TimeLine.MainSequence
                if ($null -ne $ms -and $ms.Count -gt 0) {
                    $clickTriggers = 0
                    for ($k = 1; $k -le $ms.Count; $k++) {
                        $trig = try { $ms.Item($k).Timing.TriggerType } catch { 1 }
                        if ($trig -eq 1) { $clickTriggers++ }
                    }
                    $cCount = if ($clickTriggers -gt 0) { $clickTriggers } else { $ms.Count }
                }
            }
            catch {}
            $clicks += $cCount
            $pngPath = Join-Path $deckPrevDir ("slide-" + $i + ".png")
            if (-not (Test-Path $pngPath)) {
                try { $sl.Export($pngPath, "PNG", 1280, 720) } catch {}
            }
        }
        try {
            @{ slideCount = $count; slideClicks = $clicks } | ConvertTo-Json -Compress | Set-Content -Path $clicksMetaPath -Encoding UTF8
        }
        catch {}
    }

    $baseName = [System.IO.Path]::GetFileNameWithoutExtension($filePath)
    $entry = @{
        deckId      = $deckId
        filePath    = $filePath
        previewsDir = $previewsDir
        baseName    = $baseName
        pres        = $pres
        ssw         = $null
        hwnd        = [IntPtr]::Zero
        slideCount  = $count
        slideClicks = $clicks
        savedSlide  = [Math]::Max(1, [Math]::Min($count, $prevSavedSlide))
        macroActive = $false
    }
    $script:openDecks[$deckId] = $entry
    return $entry
}

function Stop-DeckMacros($entry) {
    if ($null -eq $entry -or $null -eq $entry.pres) { return }
    $app = Ensure-PptApp
    $presName = ""
    try { $presName = [string]$entry.pres.Name } catch { return }
    if ([string]::IsNullOrEmpty($presName)) { return }
    foreach ($stopName in @("StopClockForCurrentPresentation", "StopAllTimers")) {
        try {
            $ref = "$presName!$stopName"
            Invoke-PptRunSafe $app ([string]$ref) 3000 | Out-Null
        }
        catch {}
    }
    $entry.macroActive = $false
}

function Park-SlideShowOffScreen($entry) {
    if ($null -eq $entry -or $entry.hwnd -eq [IntPtr]::Zero) { return }
    $hwnd = $entry.hwnd
    [PptWin32]::ShowWindow($hwnd, 8) | Out-Null
    [PptWin32]::SetWindowPos(
        $hwnd,
        [PptWin32]::HWND_BOTTOM,
        -20000,
        -20000,
        1280,
        720,
        ([PptWin32]::SWP_NOACTIVATE -bor [PptWin32]::SWP_SHOWWINDOW)
    ) | Out-Null
}

function Close-SlideShowWindow($entry) {
    if ($null -eq $entry) { return }
    if ($entry.macroActive -eq $true) {
        Stop-DeckMacros $entry
    }
    if ($null -ne $entry.ssw) {
        try {
            $pos = [int]$entry.ssw.View.CurrentShowPosition
            if ($pos -ge 1 -and $pos -le $entry.slideCount) {
                $entry.savedSlide = $pos
            }
        }
        catch {}
        try { $entry.ssw.View.Exit() } catch {}
    }
    if ($entry.hwnd -ne [IntPtr]::Zero) {
        try {
            [PptWin32]::SetWindowPos($entry.hwnd, [PptWin32]::HWND_NOTOPMOST, 0, 0, 0, 0, ([PptWin32]::SWP_NOMOVE -bor [PptWin32]::SWP_NOSIZE -bor [PptWin32]::SWP_NOACTIVATE)) | Out-Null
            [PptWin32]::ShowWindow($entry.hwnd, 0) | Out-Null
        }
        catch {}
    }
    $entry.ssw = $null
    $entry.hwnd = [IntPtr]::Zero
}

function Ensure-OffScreenSlideShowWindow($entry) {
    if ($null -ne $entry.ssw) {
        try {
            $null = $entry.ssw.View.CurrentShowPosition
            if ($entry.hwnd -eq [IntPtr]::Zero) {
                $entry.hwnd = Find-SlideShowHwnd $entry.baseName
            }
            Park-SlideShowOffScreen $entry
            return $entry.ssw
        }
        catch {
            $entry.ssw = $null
            $entry.hwnd = [IntPtr]::Zero
        }
    }
    Save-ControllerFocus
    if (-not (Ensure-DeckPresAlive $entry)) {
        Restore-ControllerFocus
        return $null
    }
    $pres = $entry.pres
    $pres.SlideShowSettings.ShowPresenterView = 0
    $pres.SlideShowSettings.ShowType = 1
    $ssw = $pres.SlideShowSettings.Run()
    $hwnd = [IntPtr]::Zero
    for ($retry = 0; $retry -lt 40; $retry++) {
        $hwnd = Find-SlideShowHwnd $entry.baseName
        if ($hwnd -ne [IntPtr]::Zero) { break }
        Start-Sleep -Milliseconds 15
    }
    $entry.ssw = $ssw
    $entry.hwnd = $hwnd
    Park-SlideShowOffScreen $entry
    if ($null -ne $ssw -and $entry.savedSlide -gt 1 -and $entry.savedSlide -le $entry.slideCount) {
        try {
            $ssw.View.GotoSlide([int]$entry.savedSlide, -1)
        }
        catch {
            try { $ssw.View.GotoSlide([int]$entry.savedSlide) } catch {}
        }
        Park-SlideShowOffScreen $entry
    }
    Restore-ControllerFocus
    return $ssw
}

function Ensure-SlideShowWindow($entry, [bool]$isBackground = $false) {
    if ($null -ne $entry.ssw) {
        try {
            $null = $entry.ssw.View.CurrentShowPosition
            if ($entry.hwnd -eq [IntPtr]::Zero) {
                $entry.hwnd = Find-SlideShowHwnd $entry.baseName
            }
            return $entry.ssw
        }
        catch {
            $entry.ssw = $null
            $entry.hwnd = [IntPtr]::Zero
        }
    }
    if ($isBackground -and $script:stageMode -ne "ppt") {
        return $null
    }
    Save-ControllerFocus
    if (-not (Ensure-DeckPresAlive $entry)) {
        Restore-ControllerFocus
        return $null
    }
    $pres = $entry.pres
    $pres.SlideShowSettings.ShowPresenterView = 0
    $pres.SlideShowSettings.ShowType = 1
    $ssw = $pres.SlideShowSettings.Run()
    $hwnd = [IntPtr]::Zero
    for ($retry = 0; $retry -lt 12; $retry++) {
        Start-Sleep -Milliseconds 80
        $hwnd = Find-SlideShowHwnd $entry.baseName
        if ($hwnd -ne [IntPtr]::Zero) { break }
    }
    if ($null -ne $ssw -and $entry.savedSlide -gt 1 -and $entry.savedSlide -le $entry.slideCount) {
        try {
            $ssw.View.GotoSlide([int]$entry.savedSlide, -1)
        }
        catch {
            try { $ssw.View.GotoSlide([int]$entry.savedSlide) } catch {}
        }
    }
    $entry.ssw = $ssw
    $entry.hwnd = $hwnd
    $scrNow = Get-TargetScreen
    if ($scrNow.IsPipStage -and $hwnd -ne [IntPtr]::Zero) {
        if (-not $script:pipVisible) {
            Park-SlideShowOffScreen $entry
        }
        else {
            $b = $scrNow.Bounds
            [PptWin32]::ShowWindow($hwnd, 8) | Out-Null
            [PptWin32]::SetWindowPos($hwnd, [PptWin32]::HWND_TOPMOST, $b.X, $b.Y, $b.Width, $b.Height, ([PptWin32]::SWP_SHOWWINDOW -bor [PptWin32]::SWP_NOACTIVATE)) | Out-Null
        }
    }
    return $ssw
}

function Invoke-DeckMacro($entry, [string]$macroName, [int]$slideNum, [bool]$offScreen) {
    if ($null -eq $entry -or [string]::IsNullOrWhiteSpace($macroName)) { return $false }
    if (-not (Ensure-DeckPresAlive $entry)) { return $false }
    $app = Ensure-PptApp
    if ($slideNum -ge 1 -and $slideNum -le $entry.slideCount) {
        $entry.savedSlide = $slideNum
    }
    $ssw = if ($offScreen) { Ensure-OffScreenSlideShowWindow $entry } else { Ensure-SlideShowWindow $entry $false }
    if ($null -ne $ssw -and $slideNum -ge 1 -and $slideNum -le $entry.slideCount) {
        $curPos = 0
        try { $curPos = [int]$ssw.View.CurrentShowPosition } catch {}
        if ($curPos -ne $slideNum) {
            try { $ssw.View.GotoSlide($slideNum, -1) } catch { try { $ssw.View.GotoSlide($slideNum) } catch {} }
        }
        if ($offScreen) {
            Park-SlideShowOffScreen $entry
        }
    }

    $presName = ""
    try { $presName = [string]$entry.pres.Name } catch { return $false }
    $macroRef = "$presName!$($macroName.Trim())"
    $ok = $false
    try {
        Invoke-PptRunSafe $app ([string]$macroRef) 6000 | Out-Null
        $entry.macroActive = $true
        $ok = $true
    }
    catch {
        $ok = $false
    }

    if ($ok -and $macroName -match 'Clock') {
        try {
            Invoke-PptRunSafe $app ([string]"$presName!Module1.TimerCallback") 4000 | Out-Null
        }
        catch {}
    }

    if ($offScreen) {
        Park-SlideShowOffScreen $entry
    }
    else {
        Sync-WindowZOrder
    }
    Start-Sleep -Milliseconds 120
    return $ok
}

function Sync-WindowZOrder {
    $pgmId = $script:slots.pgm
    $pvwId = $script:slots.pvw

    if ($script:stageMode -eq "amrtf" -or $script:stageMode -eq "web") {
        foreach ($k in @($script:openDecks.Keys)) {
            $e = $script:openDecks[$k]
            if ($null -ne $pvwId -and $k -eq $pvwId -and $e.macroActive -eq $true -and $null -ne $e.ssw) {
                Park-SlideShowOffScreen $e
            }
            elseif ($e.filePath -match '\.(pptm|ppsm)$') {
                Close-SlideShowWindow $e
            }
            else {
                $h = $e.hwnd
                if ($h -ne [IntPtr]::Zero) {
                    [PptWin32]::SetWindowPos($h, [PptWin32]::HWND_NOTOPMOST, 0, 0, 0, 0, ([PptWin32]::SWP_NOMOVE -bor [PptWin32]::SWP_NOSIZE -bor [PptWin32]::SWP_NOACTIVATE)) | Out-Null
                    [PptWin32]::SetWindowPos($h, [PptWin32]::HWND_BOTTOM, 0, 0, 0, 0, ([PptWin32]::SWP_NOMOVE -bor [PptWin32]::SWP_NOSIZE -bor [PptWin32]::SWP_NOACTIVATE)) | Out-Null
                    [PptWin32]::ShowWindow($h, 0) | Out-Null
                }
            }
        }
        [PptWin32]::HideAllSlideShows()
        return
    }

    if ($script:stageMode -ne "ppt" -and $script:stageMode -ne "black") {
        $isStandbyMode = ($script:stageMode -eq "empty" -or $script:stageMode -eq "kv")
        foreach ($k in @($script:openDecks.Keys)) {
            $e = $script:openDecks[$k]
            if ($null -ne $pvwId -and $k -eq $pvwId -and $e.macroActive -eq $true -and $null -ne $e.ssw) {
                Park-SlideShowOffScreen $e
            }
            elseif ($isStandbyMode -or ($e.filePath -match '\.(pptm|ppsm)$')) {
                Close-SlideShowWindow $e
            }
            else {
                $h = $e.hwnd
                if ($h -ne [IntPtr]::Zero) {
                    [PptWin32]::SetWindowPos($h, [PptWin32]::HWND_NOTOPMOST, 0, 0, 0, 0, ([PptWin32]::SWP_NOMOVE -bor [PptWin32]::SWP_NOSIZE -bor [PptWin32]::SWP_NOACTIVATE)) | Out-Null
                    [PptWin32]::SetWindowPos($h, [PptWin32]::HWND_BOTTOM, 0, 0, 0, 0, ([PptWin32]::SWP_NOMOVE -bor [PptWin32]::SWP_NOSIZE -bor [PptWin32]::SWP_NOACTIVATE)) | Out-Null
                    [PptWin32]::ShowWindow($h, 0) | Out-Null
                }
            }
        }
        [PptWin32]::HideAllSlideShows()
        $scrNow = Get-TargetScreen
        $bNow = $scrNow.Bounds
        if ($scrNow.IsPipStage) {
            [PptWin32]::RelocateStageDisplay($bNow.X, $bNow.Y, $bNow.Width, $bNow.Height, (-not $script:pipVisible), $true)
        }
        else {
            [PptWin32]::WakeStageDisplay($false)
        }
        return
    }

    $scrNow = Get-TargetScreen
    $isSinglePrimaryScreen = [bool]$scrNow.Primary
    $isPipHidden = ($isSinglePrimaryScreen -and (-not $script:pipVisible))
    if ($null -ne $pvwId -and $pvwId -ne $pgmId -and $script:openDecks.ContainsKey($pvwId)) {
        $pvwEntry = $script:openDecks[$pvwId]
        if ($isSinglePrimaryScreen) {
            if ($pvwEntry.macroActive -eq $true -and $null -ne $pvwEntry.ssw) {
                Park-SlideShowOffScreen $pvwEntry
            }
        }
        else {
            Ensure-SlideShowWindow $pvwEntry $true | Out-Null
            Place-SlideShowOnTargetScreen $pvwEntry $false
        }
    }

    if ($null -ne $pgmId -and $script:openDecks.ContainsKey($pgmId)) {
        $pgmEntry = $script:openDecks[$pgmId]
        if ($isPipHidden) {
            Ensure-OffScreenSlideShowWindow $pgmEntry | Out-Null
        }
        else {
            Ensure-SlideShowWindow $pgmEntry $false | Out-Null
            Place-SlideShowOnTargetScreen $pgmEntry $true
        }
    }
}

function Get-SlotRuntime($deckId, [string]$slotTag = "pgm") {
    if ($null -eq $deckId -or -not $script:openDecks.ContainsKey($deckId)) {
        return $null
    }
    $entry = $script:openDecks[$deckId]
    $isMacroPvwLive = ($slotTag -eq "pvw" -and $entry.macroActive -eq $true -and $null -ne $entry.ssw -and $entry.hwnd -ne [IntPtr]::Zero)
    if ((($script:stageMode -ne "ppt" -and $script:stageMode -ne "black") -or ($slotTag -eq "pvw" -and $script:stageMode -ne "ppt")) -and (-not $isMacroPvwLive)) {
        $savedPos = if ($entry.savedSlide -ge 1 -and $entry.savedSlide -le $entry.slideCount) { [int]$entry.savedSlide } else { 1 }
        if ($null -ne $entry.ssw) {
            try {
                $curSswPos = [int]$entry.ssw.View.CurrentShowPosition
                if ($curSswPos -ge 1 -and $curSswPos -le $entry.slideCount) {
                    $savedPos = $curSswPos
                    $entry.savedSlide = $curSswPos
                }
            }
            catch {}
        }
        $cCnt = 0
        if ($entry.slideClicks -and $entry.slideClicks.Count -ge $savedPos) {
            $cCnt = [int]$entry.slideClicks[$savedPos - 1]
        }
        $topInfoIdle = Get-TopWindowInfoAtTargetScreenCenter
        return @{
            deckId         = $deckId
            hwnd           = 0
            topCenterHwnd  = $topInfoIdle.hwnd
            topCenterClass = $topInfoIdle.className
            topCenterTitle = $topInfoIdle.title
            visible        = $false
            rect           = @{ x = 0; y = 0; width = 0; height = 0 }
            currentSlide   = $savedPos
            totalSlides    = $entry.slideCount
            clickIndex     = 0
            clickCount     = $cCnt
            livePreviewUrl = $null
            macroActive    = [bool]$entry.macroActive
        }
    }
    $ssw = if ($isMacroPvwLive) { $entry.ssw } else { Ensure-SlideShowWindow $entry ($slotTag -eq "pvw") }
    $pos = if ($entry.savedSlide -ge 1 -and $entry.savedSlide -le $entry.slideCount) { [int]$entry.savedSlide } else { 1 }
    $clickIdx = 0
    $clickCnt = 0
    try {
        $pos = [int]$ssw.View.CurrentShowPosition
        if ($pos -ge 1 -and $pos -le $entry.slideCount) {
            $entry.savedSlide = $pos
        }
    }
    catch {}
    try { $clickIdx = [int]$ssw.View.GetClickIndex() } catch {}
    try { $clickCnt = [int]$ssw.View.GetClickCount() } catch {}
    $rc = New-Object PptWin32+RECT
    $vis = $false
    $liveUrl = $null
    $targetPrevDir = if (-not [string]::IsNullOrEmpty($entry.previewsDir)) { $entry.previewsDir } else { $script:globalPreviewsDir }
    if ($entry.hwnd -ne [IntPtr]::Zero) {
        [PptWin32]::GetWindowRect($entry.hwnd, [ref]$rc) | Out-Null
        $vis = [PptWin32]::IsWindowVisible($entry.hwnd)
        if ($vis -and ($script:stageMode -eq "ppt" -or $isMacroPvwLive) -and (-not [string]::IsNullOrEmpty($targetPrevDir))) {
            $liveFile = "_live_" + $slotTag + ".png"
            $livePath = Join-Path $targetPrevDir $liveFile
            $capRes = Capture-WindowLivePng $entry.hwnd $livePath
            if ($capRes.ok) {
                $ts = [DateTimeOffset]::Now.ToUnixTimeMilliseconds()
                $urlPrefix = if ($targetPrevDir -match '(^|[\\/])media-pool([\\/]|$)') { "/media-pool/previews/" } else { "/previews/" }
                $liveUrl = $urlPrefix + $liveFile + "?t=" + $ts
            }
        }
    }
    $topInfo = Get-TopWindowInfoAtTargetScreenCenter
    return @{
        deckId         = $deckId
        hwnd           = $entry.hwnd.ToInt64()
        topCenterHwnd  = $topInfo.hwnd
        topCenterClass = $topInfo.className
        topCenterTitle = $topInfo.title
        visible        = $vis
        rect           = @{
            x      = $rc.Left
            y      = $rc.Top
            width  = ($rc.Right - $rc.Left)
            height = ($rc.Bottom - $rc.Top)
        }
        currentSlide   = $pos
        totalSlides    = $entry.slideCount
        clickIndex     = $clickIdx
        clickCount     = $clickCnt
        livePreviewUrl = $liveUrl
        macroActive    = [bool]$entry.macroActive
    }
}

function Send-Response($obj) {
    $json = $obj | ConvertTo-Json -Depth 8 -Compress
    $sb = New-Object System.Text.StringBuilder
    foreach ($ch in $json.ToCharArray()) {
        if ([int]$ch -gt 126) { [void]$sb.AppendFormat('\u{0:x4}', [int]$ch) } else { [void]$sb.Append($ch) }
    }
    [Console]::Out.WriteLine("PPT_RES:" + $sb.ToString())
    [Console]::Out.Flush()
}

function Resolve-HyperlinkSlideIndex($entry, [string]$subAddress) {
    if ($null -eq $entry -or [string]::IsNullOrWhiteSpace($subAddress)) { return 0 }
    $raw = $subAddress.Trim()
    # Format 1: "slideId,slideIndex,slideTitle" (e.g. "257,3,Title" or "-1,2,Slide 2")
    $parts = $raw.Split(',')
    if ($parts.Count -ge 2) {
        $sid = 0
        if ([int]::TryParse($parts[0].Trim(), [ref]$sid) -and $sid -gt 0) {
            try {
                $foundSlide = $entry.pres.Slides.FindBySlideID($sid)
                if ($null -ne $foundSlide) {
                    return [int]$foundSlide.SlideIndex
                }
            }
            catch {}
        }
        $sidx = 0
        if ([int]::TryParse($parts[1].Trim(), [ref]$sidx) -and $sidx -ge 1 -and $sidx -le $entry.slideCount) {
            return $sidx
        }
    }
    # Format 2: direct integer or "Slide N"
    $directNum = 0
    if ([int]::TryParse($raw, [ref]$directNum) -and $directNum -ge 1 -and $directNum -le $entry.slideCount) {
        return $directNum
    }
    if ($raw -match '(\d+)') {
        $mNum = [int]$Matches[1]
        if ($mNum -ge 1 -and $mNum -le $entry.slideCount) {
            return $mNum
        }
    }
    return 0
}

function Test-SingleShapeInteractive($sh, [double]$ptX, [double]$ptY, $triggerShapeIds) {
    if ($null -eq $sh) { return $null }
    try {
        if ($sh.Visible -eq 0) { return $null }
    }
    catch {}

    # Recurse into msoGroup (Type == 6) top-to-bottom
    $shType = 0
    try { $shType = [int]$sh.Type } catch {}
    if ($shType -eq 6) {
        try {
            $gCount = [int]$sh.GroupItems.Count
            for ($gi = $gCount; $gi -ge 1; $gi--) {
                $subHit = Test-SingleShapeInteractive $sh.GroupItems.Item($gi) $ptX $ptY $triggerShapeIds
                if ($null -ne $subHit) { return $subHit }
            }
        }
        catch {}
    }

    $left = 0.0; $top = 0.0; $width = 0.0; $height = 0.0
    try {
        $left = [double]$sh.Left
        $top = [double]$sh.Top
        $width = [double]$sh.Width
        $height = [double]$sh.Height
    }
    catch {
        return $null
    }
    if ($width -le 0 -or $height -le 0) { return $null }
    if ($ptX -lt $left -or $ptX -gt ($left + $width) -or $ptY -lt $top -or $ptY -gt ($top + $height)) {
        return $null
    }

    # 1. MouseClick ActionSettings(1)
    try {
        $act = $sh.ActionSettings.Item(1)
        if ($null -ne $act) {
            $actCode = [int]$act.Action
            if ($actCode -eq 1) { return @{ hit = $true; kind = "action_next" } }
            if ($actCode -eq 2) { return @{ hit = $true; kind = "action_prev" } }
            if ($actCode -eq 3) { return @{ hit = $true; kind = "action_first" } }
            if ($actCode -eq 4) { return @{ hit = $true; kind = "action_last" } }
            if ($actCode -eq 5) { return @{ hit = $true; kind = "action_prev" } }
            if ($actCode -eq 7) {
                $subAddr = ""
                $addr = ""
                try { $subAddr = [string]$act.Hyperlink.SubAddress } catch {}
                try { $addr = [string]$act.Hyperlink.Address } catch {}
                if ((-not [string]::IsNullOrWhiteSpace($subAddr)) -or (-not [string]::IsNullOrWhiteSpace($addr))) {
                    return @{ hit = $true; kind = "hyperlink"; subAddress = $subAddr; address = $addr }
                }
            }
            if ($actCode -eq 8) {
                $mName = ""
                try { $mName = [string]$act.Run } catch {}
                if (-not [string]::IsNullOrWhiteSpace($mName)) {
                    return @{ hit = $true; kind = "run_macro"; macroName = $mName.Trim() }
                }
                return @{ hit = $true; kind = "window_click"; reason = "action_macro" }
            }
            if ($actCode -eq 11 -or $actCode -eq 12) {
                return @{ hit = $true; kind = "window_click"; reason = "action_play" }
            }
        }
    }
    catch {}

    # 2. Interactive trigger animation target shape
    try {
        $shId = [int]$sh.Id
        if ($null -ne $triggerShapeIds -and $triggerShapeIds.ContainsKey($shId)) {
            return @{ hit = $true; kind = "window_click"; reason = "trigger_shape" }
        }
    }
    catch {}

    # 3. Embedded media shape (msoMedia == 16)
    if ($shType -eq 16) {
        return @{ hit = $true; kind = "window_click"; reason = "media_shape" }
    }

    return $null
}

function Find-SlideInteractiveTarget($entry, $slide, [double]$ptX, [double]$ptY) {
    if ($null -eq $slide) { return @{ hit = $false; kind = "blank" } }

    $triggerShapeIds = @{}
    try {
        $iseqs = $slide.TimeLine.InteractiveSequences
        if ($null -ne $iseqs -and $iseqs.Count -gt 0) {
            for ($si = 1; $si -le $iseqs.Count; $si++) {
                $seq = $iseqs.Item($si)
                for ($ei = 1; $ei -le $seq.Count; $ei++) {
                    try {
                        $tSh = $seq.Item($ei).Timing.TriggerShape
                        if ($null -ne $tSh) {
                            $triggerShapeIds[[int]$tSh.Id] = $true
                        }
                    }
                    catch {}
                }
            }
        }
    }
    catch {}

    # Check slide shapes top-to-bottom first
    try {
        for ($i = $slide.Shapes.Count; $i -ge 1; $i--) {
            $hit = Test-SingleShapeInteractive $slide.Shapes.Item($i) $ptX $ptY $triggerShapeIds
            if ($null -ne $hit) { return $hit }
        }
    }
    catch {}

    # Check inline TextRange hyperlinks on slide
    try {
        for ($hi = $slide.Hyperlinks.Count; $hi -ge 1; $hi--) {
            $hl = $slide.Hyperlinks.Item($hi)
            $owner = $null
            try { $owner = $hl.Parent.Parent } catch {}
            if ($null -ne $owner) {
                $bL = $null; $bT = $null; $bW = $null; $bH = $null
                try {
                    $bL = [double]$owner.BoundLeft
                    $bT = [double]$owner.BoundTop
                    $bW = [double]$owner.BoundWidth
                    $bH = [double]$owner.BoundHeight
                }
                catch {
                    try {
                        $bL = [double]$owner.Left
                        $bT = [double]$owner.Top
                        $bW = [double]$owner.Width
                        $bH = [double]$owner.Height
                    }
                    catch {}
                }
                if ($null -ne $bL -and $bW -gt 0 -and $bH -gt 0) {
                    if ($ptX -ge $bL -and $ptX -le ($bL + $bW) -and $ptY -ge $bT -and $ptY -le ($bT + $bH)) {
                        return @{
                            hit        = $true
                            kind       = "hyperlink"
                            subAddress = [string]$hl.SubAddress
                            address    = [string]$hl.Address
                        }
                    }
                }
            }
        }
    }
    catch {}

    # Check CustomLayout & SlideMaster navigation buttons
    try {
        if ($null -ne $slide.CustomLayout) {
            for ($li = $slide.CustomLayout.Shapes.Count; $li -ge 1; $li--) {
                $hit = Test-SingleShapeInteractive $slide.CustomLayout.Shapes.Item($li) $ptX $ptY $null
                if ($null -ne $hit) { return $hit }
            }
        }
    }
    catch {}
    try {
        if ($null -ne $entry.pres.SlideMaster) {
            for ($mi = $entry.pres.SlideMaster.Shapes.Count; $mi -ge 1; $mi--) {
                $hit = Test-SingleShapeInteractive $entry.pres.SlideMaster.Shapes.Item($mi) $ptX $ptY $null
                if ($null -ne $hit) { return $hit }
            }
        }
    }
    catch {}

    return @{ hit = $false; kind = "blank" }
}

function Send-SlideShowClientClick([IntPtr]$hwnd, [double]$normX, [double]$normY, [double]$slideW, [double]$slideH) {
    if ($hwnd -eq [IntPtr]::Zero) { return $false }
    $crc = New-Object PptWin32+RECT
    [PptWin32]::GetClientRect($hwnd, [ref]$crc) | Out-Null
    $cw = [double]($crc.Right - $crc.Left)
    $ch = [double]($crc.Bottom - $crc.Top)
    if ($cw -le 0 -or $ch -le 0) { return $false }

    $winAspect = $cw / $ch
    $slideAspect = if ($slideH -gt 0) { $slideW / $slideH } else { 16.0 / 9.0 }
    $renderW = $cw
    $renderH = $ch
    $offX = 0.0
    $offY = 0.0
    if ($slideAspect -gt $winAspect) {
        $renderH = $cw / $slideAspect
        $offY = ($ch - $renderH) / 2.0
    }
    elseif ($slideAspect -lt $winAspect) {
        $renderW = $ch * $slideAspect
        $offX = ($cw - $renderW) / 2.0
    }

    $px = [int][Math]::Round($offX + ($normX * $renderW))
    $py = [int][Math]::Round($offY + ($normY * $renderH))
    $pt = New-Object PptWin32+POINT
    $pt.X = $px
    $pt.Y = $py

    $targetHwnd = [PptWin32]::ChildWindowFromPointEx($hwnd, $pt, 0)
    if ($targetHwnd -eq [IntPtr]::Zero) { $targetHwnd = $hwnd }

    $lParam = [IntPtr]((($py -band 0xFFFF) -shl 16) -bor ($px -band 0xFFFF))
    [PptWin32]::PostMessage($targetHwnd, 0x0201, [IntPtr]1, $lParam) | Out-Null
    Start-Sleep -Milliseconds 25
    [PptWin32]::PostMessage($targetHwnd, 0x0202, [IntPtr]0, $lParam) | Out-Null
    return $true
}

$scrInfo = Get-TargetScreen
Send-Response @{
    type   = "READY"
    screen = @{
        deviceName   = $scrInfo.DeviceName
        primary      = [bool]$scrInfo.Primary
        isPipStage   = [bool]$scrInfo.IsPipStage
        pipVisible   = [bool]$script:pipVisible
        x            = [int]$scrInfo.Bounds.X
        y            = [int]$scrInfo.Bounds.Y
        width        = [int]$scrInfo.Bounds.Width
        height       = [int]$scrInfo.Bounds.Height
        workX        = [int]$scrInfo.WorkArea.X
        workY        = [int]$scrInfo.WorkArea.Y
        workWidth    = [int]$scrInfo.WorkArea.Width
        workHeight   = [int]$scrInfo.WorkArea.Height
        fullBounds   = @{
            x      = [int]$scrInfo.FullBounds.X
            y      = [int]$scrInfo.FullBounds.Y
            width  = [int]$scrInfo.FullBounds.Width
            height = [int]$scrInfo.FullBounds.Height
        }
        monitorCount = [int]$scrInfo.MonitorCount
    }
}

while ($null -ne ($line = [Console]::In.ReadLine())) {
    $line = $line.Trim()
    if ($line -eq "") { continue }
    try {
        $rawJson = $line
        $req = $rawJson | ConvertFrom-Json
        $reqId = $req.id
        $cmd = $req.cmd
        $p = $req.payload

        switch ($cmd) {
            "SCAN_AND_EXPORT" {
                $slidesDir = $p.slidesDir
                $previewsDir = $p.previewsDir
                $script:globalPreviewsDir = $previewsDir
                $meta = @{}
                $files = Get-ChildItem -Path $slidesDir -File | Where-Object { $_.Extension -match "^\.(pptx|ppt|ppsx|pptm|ppsm)$" -and -not $_.Name.StartsWith("~$") }
                foreach ($f in $files) {
                    $dId = [System.IO.Path]::GetFileNameWithoutExtension($f.Name)
                    try {
                        $entry = Ensure-DeckLoaded $dId $f.FullName $previewsDir
                        if ($null -ne $entry) {
                            $meta[$dId] = @{
                                deckId      = $dId
                                fileName    = $f.Name
                                slideCount  = $entry.slideCount
                                slideClicks = $entry.slideClicks
                            }
                        }
                    }
                    catch {
                        # Defensive: don't fail entire scan on single heavy file error
                        $meta[$dId] = @{
                            deckId      = $dId
                            fileName    = $f.Name
                            slideCount  = 3
                            slideClicks = @(0, 0, 0)
                        }
                    }
                }
                Send-Response @{ id = $reqId; ok = $true; metadata = $meta }
            }
            "SET_SLOTS" {
                Save-ControllerFocus
                if ($null -ne $p -and $p.PSObject.Properties.Match('pgmDeckId').Count -gt 0) {
                    $script:slots.pgm = if ([string]::IsNullOrEmpty($p.pgmDeckId)) { $null } else { $p.pgmDeckId }
                }
                if ($null -ne $p -and $p.PSObject.Properties.Match('pvwDeckId').Count -gt 0) {
                    $script:slots.pvw = if ([string]::IsNullOrEmpty($p.pvwDeckId)) { $null } else { $p.pvwDeckId }
                }
                if ($p.stageMode) { $script:stageMode = $p.stageMode }
                if ($p.pgmSlide -and $script:slots.pgm -and $script:openDecks.ContainsKey($script:slots.pgm)) {
                    $pe = $script:openDecks[$script:slots.pgm]
                    $targetPgmSlide = [Math]::Max(1, [Math]::Min([int]$pe.slideCount, [int]$p.pgmSlide))
                    $pe.savedSlide = $targetPgmSlide
                }
                if ($p.pvwSlide -and $script:slots.pvw -and $script:openDecks.ContainsKey($script:slots.pvw)) {
                    $ve = $script:openDecks[$script:slots.pvw]
                    $targetPvwSlide = [Math]::Max(1, [Math]::Min([int]$ve.slideCount, [int]$p.pvwSlide))
                    $ve.savedSlide = $targetPvwSlide
                }
                Sync-WindowZOrder
                if ($script:stageMode -eq "ppt" -and $p.pgmSlide -and $script:slots.pgm -and $script:openDecks.ContainsKey($script:slots.pgm)) {
                    $pe2 = $script:openDecks[$script:slots.pgm]
                    if ($null -ne $pe2.ssw) {
                        $curPgmPos = 1
                        try { $curPgmPos = [int]$pe2.ssw.View.CurrentShowPosition } catch {}
                        if ($curPgmPos -ne [int]$pe2.savedSlide) {
                            try {
                                $pe2.ssw.View.GotoSlide([int]$pe2.savedSlide, -1)
                            }
                            catch {
                                try { $pe2.ssw.View.GotoSlide([int]$pe2.savedSlide) } catch {}
                            }
                            Sync-WindowZOrder
                        }
                    }
                }
                Start-Sleep -Milliseconds 150
                $pgmRt = (Get-SlotRuntime $script:slots.pgm "pgm")
                $pvwRt = (Get-SlotRuntime $script:slots.pvw "pvw")
                if ($script:stageMode -ne "ppt" -and $script:stageMode -ne "black") {
                    Sync-WindowZOrder
                }
                Restore-ControllerFocus
                Send-Response @{
                    id  = $reqId
                    ok  = $true
                    pgm = $pgmRt
                    pvw = $pvwRt
                }
            }
            "STEP_SLOT" {
                Save-ControllerFocus
                $slotName = if ($p.slot -eq "pvw") { "pvw" } else { "pgm" }
                if ($p.deckId) { $script:slots[$slotName] = $p.deckId }
                $dId = $script:slots[$slotName]
                if ($null -ne $dId -and $script:openDecks.ContainsKey($dId)) {
                    $entry = $script:openDecks[$dId]
                    $null = Ensure-DeckPresAlive $entry
                    $isOffScreenMacroPvw = ($slotName -eq "pvw" -and ($script:stageMode -ne "ppt" -or [bool](Get-TargetScreen).Primary) -and $entry.macroActive -eq $true -and $null -ne $entry.ssw)
                    if ($slotName -eq "pvw" -and $script:stageMode -ne "ppt" -and (-not $isOffScreenMacroPvw)) {
                        Close-SlideShowWindow $entry
                        $curSaved = if ($entry.savedSlide -ge 1 -and $entry.savedSlide -le $entry.slideCount) { [int]$entry.savedSlide } else { 1 }
                        $dir = $p.direction
                        if ($dir -eq "next" -and $curSaved -lt $entry.slideCount) {
                            $entry.savedSlide = $curSaved + 1
                        }
                        elseif ($dir -eq "prev" -and $curSaved -gt 1) {
                            $entry.savedSlide = $curSaved - 1
                        }
                        elseif ($dir -eq "goto" -and $p.slide) {
                            $entry.savedSlide = [Math]::Max(1, [Math]::Min([int]$entry.slideCount, [int]$p.slide))
                        }
                        Sync-WindowZOrder
                    }
                    else {
                        $ssw = if ($isOffScreenMacroPvw) { Ensure-OffScreenSlideShowWindow $entry } else { Ensure-SlideShowWindow $entry ($slotName -eq "pvw") }
                        if ($slotName -eq "pgm") {
                            $script:stageMode = "ppt"
                        }
                        if (-not $isOffScreenMacroPvw) {
                            Sync-WindowZOrder
                        }
                        $oldPos = 1
                        $oldClick = 0
                        $maxClick = 0
                        try { $oldPos = [int]$ssw.View.CurrentShowPosition } catch {}
                        try { $oldClick = [int]$ssw.View.GetClickIndex() } catch {}
                        try { $maxClick = [int]$ssw.View.GetClickCount() } catch {}

                        $dir = $p.direction
                        if ($dir -eq "next") {
                            if ($oldClick -lt $maxClick) {
                                $ssw.View.Next()
                            }
                            elseif ($oldPos -lt $entry.slideCount) {
                                try {
                                    $ssw.View.GotoSlide($oldPos + 1, -1)
                                }
                                catch {
                                    $ssw.View.GotoSlide($oldPos + 1)
                                }
                            }
                        }
                        elseif ($dir -eq "prev") {
                            if ($oldClick -gt 0) {
                                $ssw.View.Previous()
                            }
                            elseif ($oldPos -gt 1) {
                                try {
                                    $ssw.View.GotoSlide($oldPos - 1, -1)
                                }
                                catch {
                                    $ssw.View.GotoSlide($oldPos - 1)
                                }
                            }
                        }
                        elseif ($dir -eq "goto" -and $p.slide) {
                            try {
                                $ssw.View.GotoSlide([int]$p.slide, -1)
                            }
                            catch {
                                $ssw.View.GotoSlide([int]$p.slide)
                            }
                        }

                        if ($entry.macroActive -eq $true) {
                            try {
                                $app = Ensure-PptApp
                                $presName = [string]$entry.pres.Name
                                Invoke-PptRun $app ([string]"$presName!Module1.TimerCallback") | Out-Null
                            }
                            catch {}
                        }
                        if ($isOffScreenMacroPvw) {
                            Park-SlideShowOffScreen $entry
                        }
                        else {
                            Sync-WindowZOrder
                        }
                        Start-Sleep -Milliseconds 260
                    }
                }
                $rt = (Get-SlotRuntime $dId $slotName)
                Restore-ControllerFocus
                Send-Response @{
                    id      = $reqId
                    ok      = $true
                    slot    = $slotName
                    runtime = $rt
                }
            }
            "CLICK_SLOT" {
                Save-ControllerFocus
                $slotName = if ($p.slot -eq "pvw") { "pvw" } else { "pgm" }
                if ($p.deckId) { $script:slots[$slotName] = $p.deckId }
                $dId = $script:slots[$slotName]
                $nx = [Math]::Max(0.0, [Math]::Min(1.0, [double]$p.normX))
                $ny = [Math]::Max(0.0, [Math]::Min(1.0, [double]$p.normY))
                $hitResult = @{ hit = $false; kind = "blank"; targetSlide = 0; macroName = "" }

                if ($null -ne $dId -and $script:openDecks.ContainsKey($dId)) {
                    $entry = $script:openDecks[$dId]
                    $null = Ensure-DeckPresAlive $entry
                    $isSinglePrimaryScreen = [bool](Get-TargetScreen).Primary
                    $isHeadlessPvw = ($slotName -eq "pvw" -and ($script:stageMode -ne "ppt" -or $isSinglePrimaryScreen))
                    $ssw = $null
                    $curPos = 1
                    if ($isHeadlessPvw) {
                        if ($entry.macroActive -eq $true -and $null -ne $entry.ssw) {
                            Park-SlideShowOffScreen $entry
                        }
                        elseif ($script:stageMode -ne "ppt") {
                            Close-SlideShowWindow $entry
                        }
                        if ($p.currentSlide -and [int]$p.currentSlide -ge 1 -and [int]$p.currentSlide -le $entry.slideCount) {
                            $curPos = [int]$p.currentSlide
                        }
                        elseif ($entry.savedSlide -ge 1 -and $entry.savedSlide -le $entry.slideCount) {
                            $curPos = [int]$entry.savedSlide
                        }
                    }
                    else {
                        $ssw = Ensure-SlideShowWindow $entry ($slotName -eq "pvw")
                        if ($slotName -eq "pgm") {
                            $script:stageMode = "ppt"
                        }
                        Sync-WindowZOrder
                        try { $curPos = [int]$ssw.View.CurrentShowPosition } catch {}
                        if ($p.currentSlide -and [int]$p.currentSlide -ge 1 -and [int]$p.currentSlide -le $entry.slideCount) {
                            $reqSlide = [int]$p.currentSlide
                            if ($null -ne $ssw -and $curPos -ne $reqSlide) {
                                $entry.savedSlide = $reqSlide
                                try { $ssw.View.GotoSlide($reqSlide, -1) } catch { try { $ssw.View.GotoSlide($reqSlide) } catch {} }
                                $curPos = $reqSlide
                                Sync-WindowZOrder
                            }
                        }
                    }

                    $slideW = 960.0
                    $slideH = 540.0
                    try {
                        $slideW = [double]$entry.pres.PageSetup.SlideWidth
                        $slideH = [double]$entry.pres.PageSetup.SlideHeight
                    }
                    catch {}

                    $ptX = $nx * $slideW
                    $ptY = $ny * $slideH
                    $slideObj = $null
                    if ($curPos -ge 1 -and $curPos -le $entry.slideCount) {
                        try { $slideObj = $entry.pres.Slides.Item($curPos) } catch {}
                    }

                    # Policy A2: Only trigger interactive shapes/hyperlinks/triggers/macros; ignore blank background!
                    $hitInfo = Find-SlideInteractiveTarget $entry $slideObj $ptX $ptY
                    if ($hitInfo.hit) {
                        $kind = [string]$hitInfo.kind
                        $jumpedSlide = 0
                        if ($kind -eq "action_next" -and $curPos -lt $entry.slideCount) {
                            $jumpedSlide = $curPos + 1
                        }
                        elseif ($kind -eq "action_prev" -and $curPos -gt 1) {
                            $jumpedSlide = $curPos - 1
                        }
                        elseif ($kind -eq "action_first") {
                            $jumpedSlide = 1
                        }
                        elseif ($kind -eq "action_last") {
                            $jumpedSlide = [int]$entry.slideCount
                        }
                        elseif ($kind -eq "hyperlink") {
                            $resolvedIdx = Resolve-HyperlinkSlideIndex $entry ([string]$hitInfo.subAddress)
                            if ($resolvedIdx -ge 1 -and $resolvedIdx -le $entry.slideCount) {
                                $jumpedSlide = $resolvedIdx
                            }
                            elseif (-not [string]::IsNullOrWhiteSpace($hitInfo.address) -and $hitInfo.address -match '^https?://') {
                                if ($slotName -eq "pgm") {
                                    try { Start-Process $hitInfo.address | Out-Null } catch {}
                                }
                                $hitResult = @{ hit = $true; kind = "external_url"; url = [string]$hitInfo.address; targetSlide = $curPos; macroName = "" }
                            }
                        }

                        if ($jumpedSlide -ge 1) {
                            $entry.savedSlide = $jumpedSlide
                            if (-not $isHeadlessPvw -and $null -ne $ssw) {
                                try {
                                    $ssw.View.GotoSlide($jumpedSlide, -1)
                                }
                                catch {
                                    try { $ssw.View.GotoSlide($jumpedSlide) } catch {}
                                }
                                try { $ssw.View.PointerType = 0 } catch {}
                                Sync-WindowZOrder
                                Start-Sleep -Milliseconds 220
                            }
                            elseif ($isHeadlessPvw -and $entry.macroActive -eq $true -and $null -ne $entry.ssw) {
                                try { $entry.ssw.View.GotoSlide($jumpedSlide, -1) } catch { try { $entry.ssw.View.GotoSlide($jumpedSlide) } catch {} }
                                Park-SlideShowOffScreen $entry
                            }
                            $hitResult = @{ hit = $true; kind = $kind; targetSlide = $jumpedSlide; macroName = "" }
                        }
                        elseif ($kind -eq "run_macro") {
                            $mName = [string]$hitInfo.macroName
                            $macroOk = Invoke-DeckMacro $entry $mName $curPos $isHeadlessPvw
                            $hitResult = @{ hit = [bool]$macroOk; kind = "run_macro"; macroName = $mName; targetSlide = $curPos }
                        }
                        elseif ($kind -eq "window_click" -and -not $isHeadlessPvw) {
                            Send-SlideShowClientClick $entry.hwnd $nx $ny $slideW $slideH | Out-Null
                            try { $ssw.View.PointerType = 0 } catch {}
                            Sync-WindowZOrder
                            Start-Sleep -Milliseconds 260
                            $hitResult = @{ hit = $true; kind = $kind; reason = [string]$hitInfo.reason; targetSlide = $curPos; macroName = "" }
                        }
                    }
                }

                $rt = if ($hitResult.hit) { (Get-SlotRuntime $dId $slotName) } else { $null }
                Restore-ControllerFocus
                Send-Response @{
                    id          = $reqId
                    ok          = $true
                    slot        = $slotName
                    hit         = [bool]$hitResult.hit
                    kind        = [string]$hitResult.kind
                    macroName   = [string]$hitResult.macroName
                    targetSlide = [int]$hitResult.targetSlide
                    runtime     = $rt
                }
            }
            "CAPTURE_SLOT_LIVE" {
                $slotName = if ($p.slot -eq "pvw") { "pvw" } else { "pgm" }
                $dId = if ($p.deckId) { $p.deckId } else { $script:slots[$slotName] }
                $rt = (Get-SlotRuntime $dId $slotName)
                Send-Response @{
                    id      = $reqId
                    ok      = ($null -ne $rt)
                    slot    = $slotName
                    runtime = $rt
                }
            }
            "CUT_SWAP" {
                Save-ControllerFocus
                $oldPgm = $script:slots.pgm
                $oldPvw = $script:slots.pvw
                $script:slots.pgm = $oldPvw
                $script:slots.pvw = $oldPgm
                $script:stageMode = "ppt"
                if ($script:slots.pgm -and $script:openDecks.ContainsKey($script:slots.pgm)) {
                    try { $script:openDecks[$script:slots.pgm].ssw.View.State = 1 } catch {}
                }
                Sync-WindowZOrder
                Start-Sleep -Milliseconds 150
                $pgmRt = (Get-SlotRuntime $script:slots.pgm "pgm")
                $pvwRt = (Get-SlotRuntime $script:slots.pvw "pvw")
                Restore-ControllerFocus
                Send-Response @{
                    id  = $reqId
                    ok  = $true
                    pgm = $pgmRt
                    pvw = $pvwRt
                }
            }
            "SET_STAGE_MODE" {
                $script:stageMode = $p.mode
                Sync-WindowZOrder
                $pgmHwndVal = 0
                if ($p.mode -eq "black" -and $script:slots.pgm -and $script:openDecks.ContainsKey($script:slots.pgm)) {
                    try { $script:openDecks[$script:slots.pgm].ssw.View.State = 3 } catch {}
                }
                elseif ($p.mode -eq "ppt" -and $script:slots.pgm -and $script:openDecks.ContainsKey($script:slots.pgm)) {
                    try { $script:openDecks[$script:slots.pgm].ssw.View.State = 1 } catch {}
                    try { $pgmHwndVal = $script:openDecks[$script:slots.pgm].hwnd.ToInt64() } catch {}
                }
                Send-Response @{ id = $reqId; ok = $true; mode = $script:stageMode; pgmHwnd = $pgmHwndVal }
            }
            "CAPTURE_STAGE" {
                $outPath = $p.outputPath
                $pgmId = $script:slots.pgm
                $capRes = @{ ok = $false; nonBlankSamples = 0; width = 0; height = 0 }
                if ($null -ne $pgmId -and $script:openDecks.ContainsKey($pgmId) -and $script:openDecks[$pgmId].hwnd -ne [IntPtr]::Zero) {
                    $capRes = Capture-WindowLivePng $script:openDecks[$pgmId].hwnd $outPath
                }
                $topInfo = Get-TopWindowInfoAtTargetScreenCenter
                Send-Response @{
                    id              = $reqId
                    ok              = $capRes.ok
                    outputPath      = $outPath
                    width           = $capRes.width
                    height          = $capRes.height
                    nonBlankSamples = $capRes.nonBlankSamples
                    topCenterHwnd   = $topInfo.hwnd
                    topCenterClass  = $topInfo.className
                    topCenterTitle  = $topInfo.title
                    topCenterRect   = $topInfo.rect
                    probePt         = $topInfo.probePt
                }
            }
            "GET_SLIDE_TEXT" {
                $dId = $p.deckId
                $sNum = if ($p.slide) { [int]$p.slide } else { 1 }
                $items = @()
                if ($null -ne $dId -and $script:openDecks.ContainsKey($dId)) {
                    $entry = $script:openDecks[$dId]
                    if ((Ensure-DeckPresAlive $entry) -and $sNum -ge 1 -and $sNum -le $entry.slideCount) {
                        $sl = $entry.pres.Slides.Item($sNum)
                        for ($si = 1; $si -le $sl.Shapes.Count; $si++) {
                            try {
                                $sh = $sl.Shapes.Item($si)
                                if ($sh.HasTextFrame -eq -1 -and $sh.TextFrame.HasText -eq -1) {
                                    $txt = $sh.TextFrame.TextRange.Text
                                    $items += @{ shapeIndex = $si; text = $txt }
                                }
                            }
                            catch {}
                        }
                    }
                }
                Send-Response @{ id = $reqId; ok = $true; deckId = $dId; slide = $sNum; items = $items }
            }
            "SET_SLIDE_TEXT" {
                $dId = $p.deckId
                $sNum = if ($p.slide) { [int]$p.slide } else { 1 }
                $shIdx = if ($p.shapeIndex) { [int]$p.shapeIndex } else { 1 }
                $newText = [string]$p.text
                $previewsDir = if ($p.previewsDir) { $p.previewsDir } else { $script:globalPreviewsDir }
                $updated = $false
                if ($null -ne $dId -and $script:openDecks.ContainsKey($dId)) {
                    $entry = $script:openDecks[$dId]
                    if ((Ensure-DeckPresAlive $entry) -and $sNum -ge 1 -and $sNum -le $entry.slideCount) {
                        $sl = $entry.pres.Slides.Item($sNum)
                        $targetShape = $null
                        if ($shIdx -ge 1 -and $shIdx -le $sl.Shapes.Count) {
                            try {
                                $cand = $sl.Shapes.Item($shIdx)
                                if ($cand.HasTextFrame -eq -1) { $targetShape = $cand }
                            }
                            catch {}
                        }
                        if ($null -eq $targetShape) {
                            for ($si = 1; $si -le $sl.Shapes.Count; $si++) {
                                try {
                                    $cand = $sl.Shapes.Item($si)
                                    if ($cand.HasTextFrame -eq -1) { $targetShape = $cand; break }
                                }
                                catch {}
                            }
                        }
                        if ($null -ne $targetShape) {
                            $targetShape.TextFrame.TextRange.Text = $newText
                            try { $entry.pres.Save() } catch {}
                            if (-not [string]::IsNullOrEmpty($previewsDir)) {
                                $deckPrevDir = Join-Path $previewsDir $dId
                                if (-not (Test-Path $deckPrevDir)) { New-Item -ItemType Directory -Force -Path $deckPrevDir | Out-Null }
                                $pngPath = Join-Path $deckPrevDir ("slide-" + $sNum + ".png")
                                try { $sl.Export($pngPath, "PNG", 1280, 720) } catch {}
                            }
                            # 若該簡報正在 SlideShowWindow 放映中，即刻刷新當前頁面，讓現場大螢幕畫面秒更新！
                            if ($null -ne $entry.ssw) {
                                try {
                                    $curPos = $entry.ssw.View.CurrentShowPosition
                                    if ($curPos -eq $sNum) {
                                        $entry.ssw.View.GotoSlide($sNum)
                                    }
                                }
                                catch {}
                            }
                            $updated = $true
                        }
                    }
                }
                Send-Response @{ id = $reqId; ok = $updated; deckId = $dId; slide = $sNum }
            }
            "OPEN_NATIVE_EDIT" {
                $dId = $p.deckId
                $filePath = $p.filePath
                $sNum = if ($p.slide) { [int]$p.slide } else { 1 }
                $app = Ensure-PptApp
                try { $app.Visible = -1 } catch {}
                if ($null -ne $dId -and $script:openDecks.ContainsKey($dId)) {
                    $entry = $script:openDecks[$dId]
                    $null = Ensure-DeckPresAlive $entry
                    try {
                        if ($entry.pres.Windows.Count -eq 0) {
                            $entry.pres.NewWindow() | Out-Null
                        }
                        $win = $entry.pres.Windows.Item(1)
                        $win.Activate()
                        if ($sNum -ge 1 -and $sNum -le $entry.slideCount) {
                            $win.View.GotoSlide($sNum)
                        }
                    }
                    catch {}
                }
                elseif (-not [string]::IsNullOrEmpty($filePath) -and (Test-Path $filePath)) {
                    try { $app.Presentations.Open($filePath, 0, 0, -1) | Out-Null } catch {}
                }
                Send-Response @{ id = $reqId; ok = $true; deckId = $dId; slide = $sNum }
            }
            "EXPORT_ALPHA_SLIDES" {
                $dId = [string]$p.deckId
                $filePath = [string]$p.filePath
                $previewsDir = if ($p.previewsDir) { [string]$p.previewsDir } else { [string]$script:globalPreviewsDir }
                if ([string]::IsNullOrEmpty($dId) -or [string]::IsNullOrEmpty($filePath) -or -not (Test-Path $filePath)) {
                    Send-Response @{ id = $reqId; ok = $false; error = "Deck file not found" }
                    continue
                }
                $entry = Ensure-DeckLoaded $dId $filePath $previewsDir
                $pres = $entry.pres
                $deckPrevDir = Join-Path $previewsDir $dId
                if (-not (Test-Path $deckPrevDir)) { New-Item -ItemType Directory -Force -Path $deckPrevDir | Out-Null }
                $sw = 960.0
                $sh = 540.0
                try {
                    $sw = [double]$pres.PageSetup.SlideWidth
                    $sh = [double]$pres.PageSetup.SlideHeight
                } catch {}
                $exportedAlpha = 0
                for ($i = 1; $i -le $entry.slideCount; $i++) {
                    $alphaPath = Join-Path $deckPrevDir ("slide-" + $i + "-alpha.png")
                    if (Test-Path $alphaPath) {
                        $exportedAlpha++
                        continue
                    }
                    $sl = $pres.Slides.Item($i)
                    $done = $false
                    if ($sl.Shapes.Count -gt 0) {
                        $anchor = $null
                        try {
                            $anchor = $sl.Shapes.AddShape(1, 0, 0, $sw, $sh)
                            $anchor.Line.Visible = 0
                            $anchor.Fill.Visible = -1
                            $anchor.Fill.ForeColor.RGB = 0xFFFFFF
                            $anchor.Fill.Transparency = 0.996
                            $sl.Shapes.Range().Export($alphaPath, 2)
                            if (Test-Path $alphaPath) { $done = $true }
                        }
                        catch {}
                        finally {
                            if ($null -ne $anchor) {
                                try { $anchor.Delete() } catch {}
                            }
                            try { $pres.Saved = -1 } catch {}
                        }
                        if (-not $done) {
                            try {
                                $sl.Shapes.Range().Export($alphaPath, 2)
                                if (Test-Path $alphaPath) { $done = $true }
                            } catch {}
                        }
                    }
                    if (-not $done) {
                        try {
                            $sl.Export($alphaPath, "PNG", 1920, 1080)
                            if (Test-Path $alphaPath) { $done = $true }
                        } catch {}
                    }
                    if ($done) { $exportedAlpha++ }
                }
                Send-Response @{ id = $reqId; ok = $true; deckId = $dId; slideCount = $entry.slideCount; exportedAlpha = $exportedAlpha }
            }
            "RELOAD_DECK" {
                $dId = $p.deckId
                $filePath = $p.filePath
                $previewsDir = if ($p.previewsDir) { $p.previewsDir } else { $script:globalPreviewsDir }
                if ($null -ne $dId -and $script:openDecks.ContainsKey($dId)) {
                    $oldE = $script:openDecks[$dId]
                    Stop-DeckMacros $oldE
                    try { if ($null -ne $oldE.ssw) { $oldE.ssw.View.Exit() } } catch {}
                    try { if ($null -ne $oldE.pres) { $oldE.pres.Save(); $oldE.pres.Close() } } catch {}
                    $script:openDecks.Remove($dId)
                }
                if (-not [string]::IsNullOrEmpty($previewsDir) -and -not [string]::IsNullOrEmpty($dId)) {
                    $deckPrevDir = Join-Path $previewsDir $dId
                    if (Test-Path $deckPrevDir) {
                        Remove-Item -Path (Join-Path $deckPrevDir "*") -Force -ErrorAction SilentlyContinue
                    }
                }
                $metaInfo = $null
                if (-not [string]::IsNullOrEmpty($filePath) -and (Test-Path $filePath)) {
                    $entry = Ensure-DeckLoaded $dId $filePath $previewsDir
                    if ($null -ne $entry) {
                        $metaInfo = @{
                            deckId      = $dId
                            fileName    = [System.IO.Path]::GetFileName($filePath)
                            slideCount  = $entry.slideCount
                            slideClicks = $entry.slideClicks
                        }
                    }
                }
                Sync-WindowZOrder
                Send-Response @{ id = $reqId; ok = ($null -ne $metaInfo); deckId = $dId; meta = $metaInfo }
            }
            "REFRESH_SCREEN" {
                Save-ControllerFocus
                $scr = Get-TargetScreen
                $b = $scr.Bounds
                $isSinglePrimary = [bool]$scr.Primary
                if ($isSinglePrimary) {
                    [PptWin32]::HideAmrtfWindow()
                    [PptWin32]::RelocateStageDisplay($b.X, $b.Y, $b.Width, $b.Height, (-not $script:pipVisible), $true)
                    Sync-WindowZOrder
                }
                else {
                    [PptWin32]::RelocateStageDisplay($b.X, $b.Y, $b.Width, $b.Height, $false, $false)
                    Sync-WindowZOrder
                }
                Restore-ControllerFocus
                Send-Response @{
                    id     = $reqId
                    ok     = $true
                    screen = @{
                        deviceName   = $scr.DeviceName
                        primary      = [bool]$scr.Primary
                        isPipStage   = [bool]$scr.IsPipStage
                        pipVisible   = [bool]$script:pipVisible
                        x            = [int]$b.X
                        y            = [int]$b.Y
                        width        = [int]$b.Width
                        height       = [int]$b.Height
                        workX        = [int]$scr.WorkArea.X
                        workY        = [int]$scr.WorkArea.Y
                        workWidth    = [int]$scr.WorkArea.Width
                        workHeight   = [int]$scr.WorkArea.Height
                        fullBounds   = @{
                            x      = [int]$scr.FullBounds.X
                            y      = [int]$scr.FullBounds.Y
                            width  = [int]$scr.FullBounds.Width
                            height = [int]$scr.FullBounds.Height
                        }
                        monitorCount = [int]$scr.MonitorCount
                    }
                }
            }
            "SET_PIP_VISIBILITY" {
                Save-ControllerFocus
                $script:pipVisible = [bool]$p.visible
                $scr = Get-TargetScreen
                $b = $scr.Bounds
                if ($scr.IsPipStage) {
                    [PptWin32]::RelocateStageDisplay($b.X, $b.Y, $b.Width, $b.Height, (-not $script:pipVisible), $true)
                }
                Sync-WindowZOrder
                Restore-ControllerFocus
                Send-Response @{
                    id         = $reqId
                    ok         = $true
                    pipVisible = [bool]$script:pipVisible
                    screen     = @{
                        deviceName   = $scr.DeviceName
                        primary      = [bool]$scr.Primary
                        isPipStage   = [bool]$scr.IsPipStage
                        pipVisible   = [bool]$script:pipVisible
                        x            = [int]$b.X
                        y            = [int]$b.Y
                        width        = [int]$b.Width
                        height       = [int]$b.Height
                        workX        = [int]$scr.WorkArea.X
                        workY        = [int]$scr.WorkArea.Y
                        workWidth    = [int]$scr.WorkArea.Width
                        workHeight   = [int]$scr.WorkArea.Height
                        fullBounds   = @{
                            x      = [int]$scr.FullBounds.X
                            y      = [int]$scr.FullBounds.Y
                            width  = [int]$scr.FullBounds.Width
                            height = [int]$scr.FullBounds.Height
                        }
                        monitorCount = [int]$scr.MonitorCount
                    }
                }
            }
            "PROBE_TOPOLOGY" {
                $scr = Get-TargetScreen
                $b = $scr.Bounds
                Send-Response @{
                    id           = $reqId
                    ok           = $true
                    monitorCount = [int]$scr.MonitorCount
                    screen       = @{
                        deviceName   = $scr.DeviceName
                        primary      = [bool]$scr.Primary
                        isPipStage   = [bool]$scr.IsPipStage
                        pipVisible   = [bool]$script:pipVisible
                        x            = [int]$b.X
                        y            = [int]$b.Y
                        width        = [int]$b.Width
                        height       = [int]$b.Height
                        workX        = [int]$scr.WorkArea.X
                        workY        = [int]$scr.WorkArea.Y
                        workWidth    = [int]$scr.WorkArea.Width
                        workHeight   = [int]$scr.WorkArea.Height
                        fullBounds   = @{
                            x      = [int]$scr.FullBounds.X
                            y      = [int]$scr.FullBounds.Y
                            width  = [int]$scr.FullBounds.Width
                            height = [int]$scr.FullBounds.Height
                        }
                        monitorCount = [int]$scr.MonitorCount
                    }
                }
            }
            "SHUTDOWN" {
                foreach ($k in $script:openDecks.Keys) {
                    $e = $script:openDecks[$k]
                    Stop-DeckMacros $e
                    try { if ($null -ne $e.ssw) { $e.ssw.View.Exit() } } catch {}
                    # 長官指令：退出時將簡報放映設定恢復為使用簡報者模式 (msoTrue = -1)
                    try {
                        if ($null -ne $e.pres) {
                            $e.pres.SlideShowSettings.ShowPresenterView = -1
                            $e.pres.Saved = -1
                            $e.pres.Close()
                        }
                    }
                    catch {}
                }
                # 長官指令：全域註冊表恢復，將 Office 各版本之「使用簡報者檢視畫面 (UseMonMgr)」寫回 1 (啟用)
                try {
                    Get-ChildItem "HKCU:\Software\Microsoft\Office" -ErrorAction SilentlyContinue | ForEach-Object {
                        $optPath = Join-Path $_.PSPath "PowerPoint\Options"
                        if (Test-Path $optPath) {
                            Set-ItemProperty -Path $optPath -Name "UseMonMgr" -Value 1 -Type DWord -ErrorAction SilentlyContinue
                            Set-ItemProperty -Path $optPath -Name "ShowPresenterView" -Value 1 -Type DWord -ErrorAction SilentlyContinue
                        }
                    }
                }
                catch {}
                try {
                    if ($null -ne $script:pptApp -and $script:pptApp.Presentations.Count -eq 0) {
                        $script:pptApp.Quit()
                    }
                }
                catch {}
                Send-Response @{ id = $reqId; ok = $true }
                break
            }
            default {
                Send-Response @{ id = $reqId; ok = $false; error = "Unknown cmd: $cmd" }
            }
        }
    }
    catch {
        Send-Response @{ id = $reqId; ok = $false; error = $_.Exception.Message }
    }
}
