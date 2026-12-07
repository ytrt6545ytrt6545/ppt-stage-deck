# ============================================================================
# Setup Open-Source Virtual-Display-Driver (MttVDD) + Option A Scheduled Tasks
# Downloads official signed MttVDD + nefcon when missing, installs Root\MttVDD,
# and registers zero-prompt Option A Scheduled Tasks for instant toggle.
# (100% 7-Bit ASCII Safe)
# ============================================================================
param(
    [switch]$ElevatedInstall,
    [string]$VendorDir = ""
)

$ErrorActionPreference = "Stop"

$scriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$projectRoot = Split-Path -Parent $scriptDir
if ([string]::IsNullOrEmpty($VendorDir)) {
    $VendorDir = Join-Path $projectRoot "vendor\virtual-display"
}
$ctlScript = Join-Path $scriptDir "virtual-display-ctl.ps1"

$VDD_ZIP_URL    = "https://github.com/VirtualDrivers/Virtual-Display-Driver/releases/download/25.5.2/Signed-Driver-v24.12.24-x64.zip"
$NEFCON_ZIP_URL = "https://github.com/nefarius/nefcon/releases/download/v1.21.1/nefcon_v1.21.1.zip"

function Write-SetupResult($obj) {
    $json = $obj | ConvertTo-Json -Depth 6 -Compress
    $b64 = [Convert]::ToBase64String([System.Text.Encoding]::UTF8.GetBytes($json))
    [Console]::Out.WriteLine("VDD_SETUP:" + $b64)
    [Console]::Out.Flush()
}

function Test-MttVddPresent {
    if (Test-Path "HKLM:\SYSTEM\CurrentControlSet\Enum\ROOT\DISPLAY\0000") { return $true }
    try {
        $pnp = Get-PnpDevice -Class Display -ErrorAction SilentlyContinue | Where-Object {
            $_.FriendlyName -match "Virtual Display|IddSample|MttVDD"
        }
        if ($null -ne $pnp) { return $true }
    } catch {}
    return $false
}

if ($ElevatedInstall) {
    $drvDir = Join-Path $VendorDir "driver"
    $nefDir = Join-Path $VendorDir "nefcon"
    $infPath = Join-Path $drvDir "MttVDD.inf"
    $xmlSrc = Join-Path $drvDir "vdd_settings.xml"
    $nefExe = Get-ChildItem -Path $nefDir -Filter "nefconw.exe" -Recurse | Where-Object { $_.FullName -match "x64" } | Select-Object -First 1
    if ($null -eq $nefExe) {
        $nefExe = Get-ChildItem -Path $nefDir -Filter "nefconw.exe" -Recurse | Select-Object -First 1
    }

    if (-not (Test-Path "C:\VirtualDisplayDriver")) {
        New-Item -ItemType Directory -Force -Path "C:\VirtualDisplayDriver" | Out-Null
    }
    if ((Test-Path $xmlSrc) -and (-not (Test-Path "C:\VirtualDisplayDriver\vdd_settings.xml"))) {
        Copy-Item -Path $xmlSrc -Destination "C:\VirtualDisplayDriver\vdd_settings.xml" -Force
    }

    if ($null -ne $nefExe -and (Test-Path $infPath)) {
        & $nefExe.FullName --remove-device-node --hardware-id Root\MttVDD --class-guid 4d36e968-e325-11ce-bfc1-08002be10318 | Out-Null
        & $nefExe.FullName --create-device-node --class-name Display --class-guid 4d36e968-e325-11ce-bfc1-08002be10318 --hardware-id Root\MttVDD | Out-Null
        & $nefExe.FullName --install-driver --inf-path $infPath | Out-Null
    }
    Start-Sleep -Seconds 2
    exit 0
}

try {
    if (-not (Test-MttVddPresent)) {
        if (-not (Test-Path $VendorDir)) {
            New-Item -ItemType Directory -Force -Path $VendorDir | Out-Null
        }
        $vddZip = Join-Path $VendorDir "Signed-Driver-v24.12.24-x64.zip"
        $nefZip = Join-Path $VendorDir "nefcon_v1.21.1.zip"
        $drvDir = Join-Path $VendorDir "driver"
        $nefDir = Join-Path $VendorDir "nefcon"

        [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
        if (-not (Test-Path $vddZip)) {
            Invoke-WebRequest -Uri $VDD_ZIP_URL -OutFile $vddZip -UseBasicParsing
        }
        if (-not (Test-Path $nefZip)) {
            Invoke-WebRequest -Uri $NEFCON_ZIP_URL -OutFile $nefZip -UseBasicParsing
        }

        Expand-Archive -Path $vddZip -DestinationPath $drvDir -Force
        Expand-Archive -Path $nefZip -DestinationPath $nefDir -Force

        $isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
        if ($isAdmin) {
            & powershell.exe -NoProfile -ExecutionPolicy Bypass -File $MyInvocation.MyCommand.Path -ElevatedInstall -VendorDir $VendorDir
        } else {
            $proc = Start-Process -FilePath "powershell.exe" -ArgumentList "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$($MyInvocation.MyCommand.Path)`" -ElevatedInstall -VendorDir `"$VendorDir`"" -Verb RunAs -PassThru -Wait
            if ($proc.ExitCode -ne 0) {
                Write-SetupResult @{ ok = $false; error = "uac_cancelled_or_failed" }
                exit 0
            }
        }
    }

    & powershell.exe -NoProfile -ExecutionPolicy Bypass -File $ctlScript -Action register-tasks | Out-Null
    $installedNow = Test-MttVddPresent
    Write-SetupResult @{
        ok              = [bool]$installedNow
        driverInstalled = [bool]$installedNow
        taskRegistered  = $true
    }
} catch {
    Write-SetupResult @{
        ok    = $false
        error = $_.Exception.Message
    }
}
