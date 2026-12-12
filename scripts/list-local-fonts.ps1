# List installed font families as JSON (ASCII only). Used by the overlay font picker.
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
Add-Type -AssemblyName PresentationCore

$zhTw = [System.Windows.Markup.XmlLanguage]::GetLanguage('zh-tw')
$enUs = [System.Windows.Markup.XmlLanguage]::GetLanguage('en-us')
$cjkProbe = 0x6CD5
$seen = @{}
$result = New-Object System.Collections.Generic.List[object]

function Add-FontRecord($fam, $dir) {
    $name = if ($fam.FamilyNames.ContainsKey($enUs)) { [string]$fam.FamilyNames[$enUs] } else { [string]($fam.FamilyNames.Values | Select-Object -First 1) }
    if ([string]::IsNullOrWhiteSpace($name) -or $seen.ContainsKey($name)) { return }
    $label = if ($fam.FamilyNames.ContainsKey($zhTw)) { [string]$fam.FamilyNames[$zhTw] } else { $name }
    $cjk = $false
    try {
        $typeface = $fam.GetTypefaces() | Select-Object -First 1
        $glyphs = $null
        if ($typeface -and $typeface.TryGetGlyphTypeface([ref]$glyphs)) { $cjk = $glyphs.CharacterToGlyphMap.ContainsKey($cjkProbe) }
    } catch { }
    $seen[$name] = $true
    $result.Add([pscustomobject]@{ family = $name; label = $label; cjk = $cjk; dir = $dir })
}

foreach ($fam in [System.Windows.Media.Fonts]::SystemFontFamilies) { try { Add-FontRecord $fam '' } catch { } }

# Fonts installed "for this user only" are not part of SystemFontFamilies
$userDir = Join-Path $env:LOCALAPPDATA 'Microsoft\Windows\Fonts'
if (Test-Path $userDir) {
    try {
        foreach ($fam in [System.Windows.Media.Fonts]::GetFontFamilies("$userDir\")) { try { Add-FontRecord $fam $userDir } catch { } }
    } catch { }
}

ConvertTo-Json -InputObject $result.ToArray() -Compress
