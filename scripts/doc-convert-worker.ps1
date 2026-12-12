param(
  [Parameter(Mandatory = $true)]
  [string]$PayloadFile
)

$ErrorActionPreference = 'Stop'

function Emit-DocResult {
  param([hashtable]$Obj)
  $json = $Obj | ConvertTo-Json -Depth 8 -Compress
  # Escape non-ASCII as \uXXXX so stdout stays plain ASCII JSON (no base64).
  $sb = New-Object System.Text.StringBuilder
  foreach ($ch in $json.ToCharArray()) {
    if ([int]$ch -gt 126) { [void]$sb.AppendFormat('\u{0:x4}', [int]$ch) } else { [void]$sb.Append($ch) }
  }
  Write-Output ('DOC_RES:' + $sb.ToString())
}

try {
  $payloadJson = [System.IO.File]::ReadAllText($PayloadFile, [System.Text.Encoding]::UTF8)
  $cfg = $payloadJson | ConvertFrom-Json
} catch {
  Emit-DocResult @{ ok = $false; code = 'INVALID_PAYLOAD'; error = $_.Exception.Message }
  exit 1
}

$sourcePath = [string]$cfg.sourcePath
$pdfPath = [string]$cfg.pdfPath
$previewDir = [string]$cfg.previewDir
$needWordConvert = [bool]$cfg.needWordConvert
$startPage = if ($cfg.startPage) { [int]$cfg.startPage } else { 1 }
$endPage = if ($null -ne $cfg.endPage) { [int]$cfg.endPage } else { 3 }
$maxLongSide = if ($cfg.maxLongSide -and [int]$cfg.maxLongSide -gt 0) { [int]$cfg.maxLongSide } else { 2560 }

if (-not (Test-Path -LiteralPath $sourcePath)) {
  Emit-DocResult @{ ok = $false; code = 'NOT_FOUND'; error = "Source file not found: $sourcePath" }
  exit 1
}

if (-not (Test-Path -LiteralPath $previewDir)) {
  $null = New-Item -ItemType Directory -Path $previewDir -Force
}

if ($needWordConvert) {
  $wordApp = $null
  $wordDoc = $null
  try {
    try {
      $wordApp = New-Object -ComObject Word.Application
    } catch {
      Emit-DocResult @{ ok = $false; code = 'WORD_UNAVAILABLE'; error = 'Word COM unavailable on this machine' }
      exit 1
    }
    $wordApp.Visible = $false
    $wordApp.DisplayAlerts = 0
    try {
      $wb = $wordApp.WordBasic
      $wb.FilePrintSetup('Microsoft Print to PDF', [Type]::Missing, [Type]::Missing, 1) | Out-Null
    } catch {}
    try {
      $wordApp.Options.CheckSpellingAsYouType = $false
      $wordApp.Options.CheckGrammarAsYouType = $false
    } catch {}
    $cleanSrc = [string]$sourcePath
    $cleanPdf = [string]$pdfPath
    try {
      $wordDoc = $wordApp.Documents.Open($cleanSrc, $false, $true, $false, '__STAGEDECK_LOCK_PROBE__')
    } catch {
      $msg = $_.Exception.Message
      if ($msg -match 'password|encrypt|5408|1520' -or $_.Exception.HResult -eq -2146822880) {
        Emit-DocResult @{ ok = $false; code = 'PASSWORD_PROTECTED'; error = 'WORD_PASSWORD_PROTECTED' }
        exit 1
      }
      throw
    }
    $pdfParent = Split-Path -Parent $cleanPdf
    if ($pdfParent -and -not (Test-Path -LiteralPath $pdfParent)) {
      $null = New-Item -ItemType Directory -Path $pdfParent -Force
    }
    # 17 = wdExportFormatPDF
    $wordDoc.ExportAsFixedFormat($cleanPdf, 17)
  } catch {
    $msg = $_.Exception.Message
    if ($msg -match 'password|encrypt|5408|1520') {
      Emit-DocResult @{ ok = $false; code = 'PASSWORD_PROTECTED'; error = 'WORD_PASSWORD_PROTECTED' }
    } else {
      Emit-DocResult @{ ok = $false; code = 'WORD_EXPORT_FAILED'; error = $msg }
    }
    exit 1
  } finally {
    $zeroArg = 0
    if ($null -ne $wordDoc) {
      try { $wordDoc.Close([ref]$zeroArg) } catch { try { $wordDoc.Close() } catch {} }
      try { [System.Runtime.InteropServices.Marshal]::FinalReleaseComObject($wordDoc) | Out-Null } catch {}
    }
    if ($null -ne $wordApp) {
      try { $wordApp.Quit([ref]$zeroArg) } catch { try { $wordApp.Quit() } catch {} }
      try { [System.Runtime.InteropServices.Marshal]::FinalReleaseComObject($wordApp) | Out-Null } catch {}
    }
    [GC]::Collect()
    [GC]::WaitForPendingFinalizers()
  }
}

$targetPdfPath = if ($pdfPath -and (Test-Path -LiteralPath $pdfPath)) { $pdfPath } else { $sourcePath }
if (-not (Test-Path -LiteralPath $targetPdfPath)) {
  Emit-DocResult @{ ok = $false; code = 'PDF_NOT_FOUND'; error = "Target PDF missing: $targetPdfPath" }
  exit 1
}

try {
  Add-Type -AssemblyName System.Runtime.WindowsRuntime
  $tStorageFile = [Windows.Storage.StorageFile, Windows.Storage, ContentType = WindowsRuntime]
  $tPdfDoc = [Windows.Data.Pdf.PdfDocument, Windows.Data.Pdf, ContentType = WindowsRuntime]
  $tPdfOpts = [Windows.Data.Pdf.PdfPageRenderOptions, Windows.Data.Pdf, ContentType = WindowsRuntime]
  $tStream = [Windows.Storage.Streams.InMemoryRandomAccessStream, Windows.Storage.Streams, ContentType = WindowsRuntime]
  $tColors = [Windows.UI.Colors, Windows.UI, ContentType = WindowsRuntime]
  $tBitmapEnc = [Windows.Graphics.Imaging.BitmapEncoder, Windows.Graphics.Imaging, ContentType = WindowsRuntime]

  $asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
    $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
  })[0]
  $asTaskAction = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
    $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncAction'
  })[0]

  function Await-WinRtOp {
    param($WinRtTask, [Type]$ResultType)
    $netTask = $asTaskGeneric.MakeGenericMethod($ResultType).Invoke($null, @($WinRtTask))
    $netTask.Wait(-1) | Out-Null
    return $netTask.Result
  }

  function Await-WinRtAction {
    param($WinRtAction)
    $netTask = $asTaskAction.Invoke($null, @($WinRtAction))
    $netTask.Wait(-1) | Out-Null
  }

  $storageFile = Await-WinRtOp ($tStorageFile::GetFileFromPathAsync($targetPdfPath)) ([Windows.Storage.StorageFile])
  try {
    $pdfDoc = Await-WinRtOp ($tPdfDoc::LoadFromFileAsync($storageFile)) ([Windows.Data.Pdf.PdfDocument])
  } catch {
    $msg = $_.Exception.Message
    if ($_.Exception.InnerException) { $msg = $msg + ' ' + $_.Exception.InnerException.Message }
    if ($msg -match 'password|incorrect|0x8007052B|encrypt|protected') {
      Emit-DocResult @{ ok = $false; code = 'PASSWORD_PROTECTED'; error = 'PDF_PASSWORD_PROTECTED' }
      exit 1
    }
    throw
  }

  $pageCount = [int]$pdfDoc.PageCount
  if ($pageCount -le 0) {
    Emit-DocResult @{ ok = $false; code = 'EMPTY_PDF'; error = 'PDF has zero pages' }
    exit 1
  }

  $pagesMeta = @()
  for ($i = 0; $i -lt $pageCount; $i++) {
    $pg = $pdfDoc.GetPage([uint32]$i)
    $pagesMeta += @{
      index = $i + 1
      width = [math]::Round([double]$pg.Size.Width, 2)
      height = [math]::Round([double]$pg.Size.Height, 2)
    }
    $pg.Dispose()
  }

  $safeStart = [math]::Max(1, $startPage)
  $safeEnd = if ($endPage -le 0) { $pageCount } else { [math]::Min($pageCount, $endPage) }
  $renderedPages = @()

  if ($safeStart -le $safeEnd) {
    for ($p = $safeStart; $p -le $safeEnd; $p++) {
      $pg = $pdfDoc.GetPage([uint32]($p - 1))
      try {
        $pw = [double]$pg.Size.Width
        $ph = [double]$pg.Size.Height
        $opts = New-Object Windows.Data.Pdf.PdfPageRenderOptions
        $opts.BackgroundColor = $tColors::White
        $opts.BitmapEncoderId = $tBitmapEnc::PngEncoderId
        if ($pw -ge $ph) {
          $opts.DestinationWidth = [uint32]$maxLongSide
        } else {
          $opts.DestinationHeight = [uint32]$maxLongSide
        }

        $memStream = New-Object Windows.Storage.Streams.InMemoryRandomAccessStream
        try {
          Await-WinRtAction ($pg.RenderToStreamAsync($memStream, $opts))
          $null = $memStream.Seek(0)
          $outPng = Join-Path $previewDir ("slide-" + $p + ".png")
          $netStream = [System.IO.WindowsRuntimeStreamExtensions]::AsStreamForRead($memStream)
          $fs = [System.IO.File]::Create($outPng)
          try {
            $netStream.CopyTo($fs)
          } finally {
            $fs.Dispose()
            $netStream.Dispose()
          }
          $renderedPages += $p
        } finally {
          $memStream.Dispose()
        }
      } finally {
        $pg.Dispose()
      }
    }
  }

  Emit-DocResult @{
    ok = $true
    pageCount = $pageCount
    pages = $pagesMeta
    renderedUpTo = $safeEnd
    renderedPages = $renderedPages
  }
} catch {
  $msg = $_.Exception.Message
  if ($_.Exception.InnerException) { $msg = $msg + ' ' + $_.Exception.InnerException.Message }
  Emit-DocResult @{ ok = $false; code = 'PDF_RENDER_FAILED'; error = $msg }
  exit 1
}
