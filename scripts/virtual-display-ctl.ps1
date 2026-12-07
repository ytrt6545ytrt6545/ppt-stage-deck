# ============================================================================
# Virtual Display Controller for StageDeck (100% 7-Bit ASCII Safe)
# Supports: status | enable | disable | apply-extend | apply-internal | register-tasks
# Uses Per-Monitor DPI V2 (-4) + CCD QueryDisplayConfig + Bottom-Right Diagonal Anti-Lost
# ============================================================================
param(
    [string]$Action = "status",
    [int]$Width = 1920,
    [int]$Height = 1080,
    [int]$RefreshRate = 60,
    [int]$OverlapPx = 32
)

$ErrorActionPreference = "Continue"

Add-Type @"
using System;
using System.Runtime.InteropServices;

public class StageVddWin32 {
    [DllImport("user32.dll")]
    public static extern IntPtr SetThreadDpiAwarenessContext(IntPtr value);

    [DllImport("user32.dll")]
    public static extern bool SetProcessDpiAwarenessContext(IntPtr value);

    [DllImport("user32.dll")]
    public static extern bool SetProcessDPIAware();

    [DllImport("user32.dll")]
    public static extern int SetDisplayConfig(uint numPathArrayElements, IntPtr pathArray, uint numModeInfoArrayElements, IntPtr modeInfoArray, uint flags);

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    public struct DEVMODEW {
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)]
        public string dmDeviceName;
        public ushort dmSpecVersion;
        public ushort dmDriverVersion;
        public ushort dmSize;
        public ushort dmDriverExtra;
        public uint dmFields;
        public int dmPositionX;
        public int dmPositionY;
        public uint dmDisplayOrientation;
        public uint dmDisplayFixedOutput;
        public short dmColor;
        public short dmDuplex;
        public short dmYResolution;
        public short dmTTOption;
        public short dmCollate;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)]
        public string dmFormName;
        public ushort dmLogPixels;
        public uint dmBitsPerPel;
        public uint dmPelsWidth;
        public uint dmPelsHeight;
        public uint dmDisplayFlags;
        public uint dmDisplayFrequency;
        public uint dmICMMethod;
        public uint dmICMIntent;
        public uint dmMediaType;
        public uint dmDitherType;
        public uint dmReserved1;
        public uint dmReserved2;
        public uint dmPanningWidth;
        public uint dmPanningHeight;
    }

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    public static extern bool EnumDisplaySettingsExW(string lpszDeviceName, int iModeNum, ref DEVMODEW lpDevMode, uint dwFlags);

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    public static extern int ChangeDisplaySettingsExW(string lpszDeviceName, ref DEVMODEW lpDevMode, IntPtr hwnd, uint dwflags, IntPtr lParam);

    [DllImport("user32.dll", EntryPoint = "ChangeDisplaySettingsExW", CharSet = CharSet.Unicode)]
    public static extern int ApplyDisplaySettings(IntPtr lpszDeviceName, IntPtr lpDevMode, IntPtr hwnd, uint dwflags, IntPtr lParam);

    [StructLayout(LayoutKind.Sequential)]
    public struct LUID { public uint LowPart; public int HighPart; }

    [StructLayout(LayoutKind.Sequential)]
    public struct RATIONAL { public uint Numerator; public uint Denominator; }

    [StructLayout(LayoutKind.Sequential)]
    public struct DISPLAYCONFIG_PATH_SOURCE_INFO {
        public LUID adapterId;
        public uint id;
        public uint modeInfoIdx;
        public uint statusFlags;
    }

    [StructLayout(LayoutKind.Sequential)]
    public struct DISPLAYCONFIG_PATH_TARGET_INFO {
        public LUID adapterId;
        public uint id;
        public uint modeInfoIdx;
        public uint outputTechnology;
        public uint rotation;
        public uint scaling;
        public RATIONAL refreshRate;
        public uint scanLineOrdering;
        public int targetAvailable;
        public uint statusFlags;
    }

    [StructLayout(LayoutKind.Sequential)]
    public struct DISPLAYCONFIG_PATH_INFO {
        public DISPLAYCONFIG_PATH_SOURCE_INFO sourceInfo;
        public DISPLAYCONFIG_PATH_TARGET_INFO targetInfo;
        public uint flags;
    }

    [StructLayout(LayoutKind.Sequential)]
    public struct DISPLAYCONFIG_MODE_INFO {
        public uint infoType;
        public uint id;
        public LUID adapterId;
        [MarshalAs(UnmanagedType.ByValArray, SizeConst = 48)]
        public byte[] data;
    }

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    public struct DISPLAYCONFIG_TARGET_DEVICE_NAME {
        public uint type;
        public uint size;
        public LUID adapterId;
        public uint id;
        public uint flags;
        public uint outputTechnology;
        public ushort edidManufactureId;
        public ushort edidProductCodeId;
        public uint connectorInstance;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 64)]
        public string monitorFriendlyDeviceName;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 128)]
        public string monitorDevicePath;
    }

    [DllImport("user32.dll")]
    public static extern int GetDisplayConfigBufferSizes(uint flags, out uint numPath, out uint numMode);

    [DllImport("user32.dll")]
    public static extern int QueryDisplayConfig(uint flags, ref uint numPath, [Out] DISPLAYCONFIG_PATH_INFO[] pathArray, ref uint numMode, [Out] DISPLAYCONFIG_MODE_INFO[] modeArray, IntPtr currentTopologyId);

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    public static extern int DisplayConfigGetDeviceInfo(ref DISPLAYCONFIG_TARGET_DEVICE_NAME requestPacket);

    public delegate bool MonitorEnumProc(IntPtr hMonitor, IntPtr hdcMonitor, ref RECT lprcMonitor, IntPtr dwData);

    [StructLayout(LayoutKind.Sequential)]
    public struct RECT {
        public int Left;
        public int Top;
        public int Right;
        public int Bottom;
    }

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    public struct MONITORINFOEXW {
        public int cbSize;
        public RECT rcMonitor;
        public RECT rcWork;
        public uint dwFlags;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)]
        public string szDevice;
    }

    [DllImport("user32.dll")]
    public static extern bool EnumDisplayMonitors(IntPtr hdc, IntPtr lprcClip, MonitorEnumProc lpfnEnum, IntPtr dwData);

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    public static extern bool GetMonitorInfoW(IntPtr hMonitor, ref MONITORINFOEXW lpmi);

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

    public const int ENUM_CURRENT_SETTINGS = -1;
    public const uint DM_POSITION = 0x00000020;
    public const uint DM_PELSWIDTH = 0x00080000;
    public const uint DM_PELSHEIGHT = 0x00100000;
    public const uint DM_DISPLAYFREQUENCY = 0x00400000;
    public const uint CDS_UPDATEREGISTRY = 0x00000001;
    public const uint CDS_NORESET = 0x10000000;
    public const uint SDC_TOPOLOGY_INTERNAL = 0x00000001;
    public const uint SDC_TOPOLOGY_EXTEND   = 0x00000004;
    public const uint SDC_APPLY             = 0x00000080;
}
"@

try {
    [StageVddWin32]::SetThreadDpiAwarenessContext([IntPtr](-4)) | Out-Null
    if (-not [StageVddWin32]::SetProcessDpiAwarenessContext([IntPtr](-4))) {
        [StageVddWin32]::SetProcessDPIAware() | Out-Null
    }
} catch {
    try { [StageVddWin32]::SetProcessDPIAware() | Out-Null } catch {}
}

Add-Type -AssemblyName System.Windows.Forms

$TASK_ENABLE_NAME  = "StageDeck_VirtualDisplay_Enable"
$TASK_DISABLE_NAME = "StageDeck_VirtualDisplay_Disable"
$SELF_PATH = $MyInvocation.MyCommand.Path

function Get-FreshScreens {
    $list = @()
    foreach ($m in [StageVddWin32]::GetLiveMonitors()) {
        $list += @{
            deviceName = [string]$m.szDevice
            primary    = (($m.dwFlags -band 1) -ne 0)
            x          = [int]$m.rcMonitor.Left
            y          = [int]$m.rcMonitor.Top
            width      = [int]($m.rcMonitor.Right - $m.rcMonitor.Left)
            height     = [int]($m.rcMonitor.Bottom - $m.rcMonitor.Top)
        }
    }
    return $list
}

function Get-CcdTargets {
    $targets = @()
    try {
        $np = [uint32]0
        $nm = [uint32]0
        if ([StageVddWin32]::GetDisplayConfigBufferSizes(1, [ref]$np, [ref]$nm) -eq 0 -and $np -gt 0) {
            $paths = New-Object 'StageVddWin32+DISPLAYCONFIG_PATH_INFO[]' $np
            $modes = New-Object 'StageVddWin32+DISPLAYCONFIG_MODE_INFO[]' $nm
            if ([StageVddWin32]::QueryDisplayConfig(1, [ref]$np, $paths, [ref]$nm, $modes, [IntPtr]::Zero) -eq 0) {
                $seen = @{}
                for ($i = 0; $i -lt $np; $i++) {
                    $p = $paths[$i]
                    $isActive = (($p.flags -band 1) -ne 0)
                    $isAvail = ($p.targetInfo.targetAvailable -ne 0)
                    if (-not $isActive -and -not $isAvail) { continue }

                    $key = "$($p.targetInfo.adapterId.LowPart):$($p.targetInfo.id)"
                    if ($seen.ContainsKey($key) -and (-not $isActive)) { continue }

                    $tn = New-Object StageVddWin32+DISPLAYCONFIG_TARGET_DEVICE_NAME
                    $tn.type = 2
                    $tn.size = [uint32][Runtime.InteropServices.Marshal]::SizeOf([Type][StageVddWin32+DISPLAYCONFIG_TARGET_DEVICE_NAME])
                    $tn.adapterId = $p.targetInfo.adapterId
                    $tn.id = $p.targetInfo.id
                    [StageVddWin32]::DisplayConfigGetDeviceInfo([ref]$tn) | Out-Null

                    $seen[$key] = @{
                        active           = [bool]$isActive
                        available        = [bool]$isAvail
                        sourceId         = [uint32]$p.sourceInfo.id
                        targetId         = [uint32]$p.targetInfo.id
                        outputTechnology = [uint32]$p.targetInfo.outputTechnology
                        friendlyName     = [string]$tn.monitorFriendlyDeviceName
                        devicePath       = [string]$tn.monitorDevicePath
                    }
                }
                foreach ($k in $seen.Keys) {
                    $targets += $seen[$k]
                }
            }
        }
    } catch {}
    return $targets
}

function Test-DriverInstalled {
    try {
        $pnp = Get-PnpDevice -Class Display -ErrorAction SilentlyContinue | Where-Object {
            $_.FriendlyName -match "Virtual Display|IddSample|MttVDD" -or $_.InstanceId -match "ROOT\\DISPLAY"
        }
        if ($null -ne $pnp) {
            return @{
                installed = $true
                statusOk  = ($null -ne ($pnp | Where-Object { $_.Status -eq "OK" }))
            }
        }
    } catch {}
    if (Test-Path "HKLM:\SYSTEM\CurrentControlSet\Enum\ROOT\DISPLAY\0000") {
        return @{ installed = $true; statusOk = $true }
    }
    return @{ installed = $false; statusOk = $false }
}

function Test-TasksRegistered {
    try {
        $null = schtasks /Query /TN $TASK_ENABLE_NAME 2>$null
        if ($LASTEXITCODE -ne 0) { return $false }
        $null = schtasks /Query /TN $TASK_DISABLE_NAME 2>$null
        return ($LASTEXITCODE -eq 0)
    } catch {
        return $false
    }
}

function Ensure-OptionATasks {
    $cmdEnable = "powershell.exe -NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$SELF_PATH`" -Action apply-extend -Width $Width -Height $Height -RefreshRate $RefreshRate -OverlapPx $OverlapPx"
    $cmdDisable = "powershell.exe -NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$SELF_PATH`" -Action apply-internal"
    schtasks /Create /TN $TASK_ENABLE_NAME /TR $cmdEnable /SC ONCE /ST 00:00 /F 2>$null | Out-Null
    $ok1 = ($LASTEXITCODE -eq 0)
    schtasks /Create /TN $TASK_DISABLE_NAME /TR $cmdDisable /SC ONCE /ST 00:00 /F 2>$null | Out-Null
    $ok2 = ($LASTEXITCODE -eq 0)
    return ($ok1 -and $ok2)
}

function Ensure-MttVddMonitorCount {
    $xmlPath = "C:\VirtualDisplayDriver\vdd_settings.xml"
    if (Test-Path $xmlPath) {
        try {
            [xml]$doc = Get-Content -Path $xmlPath -Encoding UTF8
            $cnt = [int]$doc.vdd_settings.monitors.count
            if ($cnt -lt 1) {
                $doc.vdd_settings.monitors.count = "1"
                $doc.Save($xmlPath)
                $pipe = New-Object System.IO.Pipes.NamedPipeClientStream(".", "MTTVirtualDisplayPipe", [System.IO.Pipes.PipeDirection]::Out)
                $pipe.Connect(800)
                $sw = New-Object System.IO.StreamWriter($pipe)
                $sw.AutoFlush = $true
                $sw.Write("RELOAD_DRIVER")
                $sw.Dispose()
                $pipe.Dispose()
                Start-Sleep -Milliseconds 600
            }
        } catch {}
    }
}

function Invoke-ApplyExtendLocal {
    Ensure-MttVddMonitorCount
    $ret = [StageVddWin32]::SetDisplayConfig(0, [IntPtr]::Zero, 0, [IntPtr]::Zero, ([StageVddWin32]::SDC_TOPOLOGY_EXTEND -bor [StageVddWin32]::SDC_APPLY))
    if ($ret -ne 0) {
        return @{ ok = $false; code = $ret }
    }
    Start-Sleep -Milliseconds 500
    $screens = Get-FreshScreens
    $pri = $screens | Where-Object { $_.primary } | Select-Object -First 1
    $sec = $screens | Where-Object { -not $_.primary } | Select-Object -First 1
    if ($null -eq $sec -or $null -eq $pri) {
        return @{ ok = $false; code = -100 }
    }

    $safeOverlap = [Math]::Max(16, [Math]::Min([int]$pri.height, $OverlapPx))
    $targetX = [int]$pri.x + [int]$pri.width
    $targetY = [int]$pri.y + [Math]::Max(0, ([int]$pri.height - $safeOverlap))

    $dm = New-Object StageVddWin32+DEVMODEW
    $dm.dmSize = [uint16][Runtime.InteropServices.Marshal]::SizeOf([Type][StageVddWin32+DEVMODEW])
    [StageVddWin32]::EnumDisplaySettingsExW([string]$sec.deviceName, [StageVddWin32]::ENUM_CURRENT_SETTINGS, [ref]$dm, 0) | Out-Null
    $dm.dmPositionX = $targetX
    $dm.dmPositionY = $targetY
    $dm.dmPelsWidth = [uint32]$Width
    $dm.dmPelsHeight = [uint32]$Height
    $dm.dmDisplayFrequency = [uint32]$RefreshRate
    $dm.dmFields = ([StageVddWin32]::DM_POSITION -bor [StageVddWin32]::DM_PELSWIDTH -bor [StageVddWin32]::DM_PELSHEIGHT -bor [StageVddWin32]::DM_DISPLAYFREQUENCY)

    $stageRet = [StageVddWin32]::ChangeDisplaySettingsExW([string]$sec.deviceName, [ref]$dm, [IntPtr]::Zero, ([StageVddWin32]::CDS_UPDATEREGISTRY -bor [StageVddWin32]::CDS_NORESET), [IntPtr]::Zero)
    $applyRet = [StageVddWin32]::ApplyDisplaySettings([IntPtr]::Zero, [IntPtr]::Zero, [IntPtr]::Zero, 0, [IntPtr]::Zero)
    Start-Sleep -Milliseconds 350
    return @{
        ok       = $true
        code     = 0
        stageRet = $stageRet
        applyRet = $applyRet
    }
}

function Invoke-ApplyInternalLocal {
    $ret = [StageVddWin32]::SetDisplayConfig(0, [IntPtr]::Zero, 0, [IntPtr]::Zero, ([StageVddWin32]::SDC_TOPOLOGY_INTERNAL -bor [StageVddWin32]::SDC_APPLY))
    if ($ret -ne 0) {
        return @{ ok = $false; code = $ret }
    }
    Start-Sleep -Milliseconds 400
    return @{ ok = $true; code = 0 }
}

function Build-StatusSnapshot([bool]$ok = $true, [string]$message = "") {
    $drv = Test-DriverInstalled
    $screens = Get-FreshScreens
    $targets = Get-CcdTargets
    $taskReg = Test-TasksRegistered
    return @{
        ok              = $ok
        message         = $message
        driverInstalled = [bool]$drv.installed
        driverStatusOk  = [bool]$drv.statusOk
        taskRegistered  = [bool]$taskReg
        screens         = $screens
        targets         = $targets
    }
}

function Write-VddOutput($payload) {
    $json = $payload | ConvertTo-Json -Depth 8 -Compress
    $b64 = [Convert]::ToBase64String([System.Text.Encoding]::UTF8.GetBytes($json))
    [Console]::Out.WriteLine("VDD_RES:" + $b64)
    [Console]::Out.Flush()
}

switch ($Action.ToLowerInvariant()) {
    "apply-extend" {
        $null = Invoke-ApplyExtendLocal
        exit 0
    }
    "apply-internal" {
        $null = Invoke-ApplyInternalLocal
        exit 0
    }
    "register-tasks" {
        $regOk = Ensure-OptionATasks
        Write-VddOutput (Build-StatusSnapshot $regOk $(if ($regOk) { "tasks_registered" } else { "task_register_failed" }))
        exit 0
    }
    "enable" {
        $drv = Test-DriverInstalled
        $targets = Get-CcdTargets
        $hasVddTarget = $drv.installed -or ($null -ne ($targets | Where-Object { $_.friendlyName -match "VDD|Virtual" -or $_.devicePath -match "MTT1337|IddSample" }))
        if (-not $hasVddTarget) {
            Write-VddOutput (Build-StatusSnapshot $false "driver_not_installed")
            exit 0
        }

        if (-not (Test-TasksRegistered)) {
            Ensure-OptionATasks | Out-Null
        }

        $localRes = Invoke-ApplyExtendLocal
        if (-not $localRes.ok) {
            Ensure-OptionATasks | Out-Null
            schtasks /Run /TN $TASK_ENABLE_NAME 2>$null | Out-Null
            for ($w = 0; $w -lt 25; $w++) {
                Start-Sleep -Milliseconds 180
                $sc = Get-FreshScreens
                $sec = $sc | Where-Object { -not $_.primary } | Select-Object -First 1
                if ($null -ne $sec -and [int]$sec.width -eq $Width -and [int]$sec.height -eq $Height) {
                    break
                }
            }
        }

        $finalSnap = Build-StatusSnapshot $true "enabled"
        $hasSecNow = ($finalSnap.screens | Where-Object { -not $_.primary }).Count -gt 0
        $finalSnap.ok = [bool]$hasSecNow
        if (-not $hasSecNow) { $finalSnap.message = "enable_failed" }
        Write-VddOutput $finalSnap
        exit 0
    }
    "disable" {
        $targets = Get-CcdTargets
        $activeExtPhysical = $targets | Where-Object {
            $_.active -and
            ($_.friendlyName -notmatch "VDD|Virtual") -and
            ($_.devicePath -notmatch "MTT1337|IddSample|USBMMIDD") -and
            ([uint32]$_.outputTechnology -ne 2147483648)
        }
        if ($null -ne $activeExtPhysical -and @($activeExtPhysical).Count -gt 0) {
            Write-VddOutput (Build-StatusSnapshot $false "physical_secondary_protected")
            exit 0
        }

        $localRes = Invoke-ApplyInternalLocal
        if (-not $localRes.ok) {
            Ensure-OptionATasks | Out-Null
            schtasks /Run /TN $TASK_DISABLE_NAME 2>$null | Out-Null
            for ($w = 0; $w -lt 22; $w++) {
                Start-Sleep -Milliseconds 160
                $sc = Get-FreshScreens
                if (($sc | Where-Object { -not $_.primary }).Count -eq 0) {
                    break
                }
            }
        }

        $finalSnap = Build-StatusSnapshot $true "disabled"
        $stillSec = ($finalSnap.screens | Where-Object { -not $_.primary }).Count -gt 0
        $finalSnap.ok = (-not $stillSec)
        if ($stillSec) { $finalSnap.message = "disable_failed" }
        Write-VddOutput $finalSnap
        exit 0
    }
    default {
        if (-not (Test-TasksRegistered)) {
            $drv = Test-DriverInstalled
            if ($drv.installed) {
                Ensure-OptionATasks | Out-Null
            }
        }
        Write-VddOutput (Build-StatusSnapshot $true "status")
        exit 0
    }
}
