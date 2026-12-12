# Test fixture: a real borderless Win32 window. Controlled by a command file (polled every 15ms).
# Commands (one per file write): TOPMOST | NOTOPMOST | FIGHT_ON | FIGHT_OFF | PROBE x y | CLOSE
# Answers to PROBE are written to <CmdFile>.out as "ROOT:<title>".
param(
    [string]$Title,
    [int]$X, [int]$Y, [int]$W, [int]$H,
    [string]$CmdFile,
    [switch]$TopMost
)
Add-Type -AssemblyName System.Windows.Forms
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.Text;
public static class ZgProbe {
    [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X, Y; }
    [DllImport("user32.dll")] static extern IntPtr WindowFromPoint(POINT p);
    [DllImport("user32.dll")] static extern IntPtr GetAncestor(IntPtr h, uint f);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowTextW(IntPtr h, StringBuilder sb, int n);
    [DllImport("user32.dll")] static extern bool SetProcessDpiAwarenessContext(IntPtr v);
    public static void Dpi() { try { SetProcessDpiAwarenessContext(new IntPtr(-4)); } catch { } }
    public static string RootTitleAt(int x, int y) {
        POINT p; p.X = x; p.Y = y;
        IntPtr h = WindowFromPoint(p);
        if (h == IntPtr.Zero) return "";
        IntPtr r = GetAncestor(h, 2);
        StringBuilder sb = new StringBuilder(256);
        GetWindowTextW(r == IntPtr.Zero ? h : r, sb, 256);
        return sb.ToString();
    }
}
'@
[ZgProbe]::Dpi()
$form = New-Object System.Windows.Forms.Form
$form.Text = $Title
$form.FormBorderStyle = 'None'
$form.StartPosition = 'Manual'
$form.ShowInTaskbar = $false
$form.Bounds = New-Object System.Drawing.Rectangle($X, $Y, $W, $H)
$form.BackColor = [System.Drawing.Color]::DarkRed
$form.TopMost = [bool]$TopMost
$script:fight = $false
$timer = New-Object System.Windows.Forms.Timer
$timer.Interval = 15
$timer.Add_Tick({
    if ($script:fight) { $form.TopMost = $false; $form.TopMost = $true }
    if (-not (Test-Path $CmdFile)) { return }
    $cmd = (Get-Content $CmdFile -Raw).Trim()
    Remove-Item $CmdFile -Force -ErrorAction SilentlyContinue
    if ($cmd -eq 'TOPMOST') { $form.TopMost = $false; $form.TopMost = $true }
    elseif ($cmd -eq 'NOTOPMOST') { $form.TopMost = $false }
    elseif ($cmd -eq 'FIGHT_ON') { $script:fight = $true }
    elseif ($cmd -eq 'FIGHT_OFF') { $script:fight = $false }
    elseif ($cmd -like 'PROBE *') {
        $a = $cmd.Split(' ')
        Set-Content -Path ($CmdFile + '.out') -Value ('ROOT:' + [ZgProbe]::RootTitleAt([int]$a[1], [int]$a[2])) -Encoding ASCII
    }
    elseif ($cmd -eq 'CLOSE') { $form.Close() }
})
$form.Add_Shown({ $timer.Start(); Set-Content -Path ($CmdFile + '.ready') -Value 'ok' -Encoding ASCII })
[System.Windows.Forms.Application]::Run($form)
