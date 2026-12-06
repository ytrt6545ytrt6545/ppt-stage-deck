// ============================================================================
// 🔥 Live Reality E2E: PDF / Word 真機 Word COM + WinRT 2K 渲染 + PDF.js 向量補繪 + CDP 閉環
// ============================================================================

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';
import { createPptStageServer } from '../server.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const projectRoot = path.resolve(__dirname, '..');

function findBrowserExe() {
  const candidates = [
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe'
  ];
  return candidates.find((p) => fs.existsSync(p));
}

function httpGetJson(url) {
  return new Promise((resolve, reject) => {
    http.get(url, (res) => {
      let data = '';
      res.on('data', (c) => { data += c; });
      res.on('end', () => {
        try { resolve(JSON.parse(data)); } catch (e) { reject(e); }
      });
    }).on('error', reject);
  });
}

async function waitForCondition(fn, timeoutMs = 15000, intervalMs = 120) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const val = await fn();
      if (val) return val;
    } catch { }
    await new Promise((r) => setTimeout(r, intervalMs));
  }
  return null;
}

class CdpSession {
  constructor(wsUrl) {
    this.wsUrl = wsUrl;
    this.ws = null;
    this.seq = 0;
    this.pending = new Map();
  }

  async connect() {
    this.ws = new WebSocket(this.wsUrl);
    await new Promise((resolve, reject) => {
      this.ws.once('open', resolve);
      this.ws.once('error', reject);
    });
    this.ws.on('message', (raw) => {
      const msg = JSON.parse(raw.toString());
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message));
        else resolve(msg.result);
      }
    });
  }

  send(method, params = {}) {
    const id = ++this.seq;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  async eval(expression) {
    const res = await this.send('Runtime.evaluate', {
      expression,
      returnByValue: true,
      awaitPromise: true
    });
    return res?.result?.value;
  }

  close() {
    try { this.ws.close(); } catch { }
  }
}

async function generateRealWordAndLandscapePdfFixtures(docxPath, landscapePdfPath) {
  const psScript = `
$ErrorActionPreference = 'Stop'
$w = New-Object -ComObject Word.Application
$w.Visible = $false
$w.DisplayAlerts = 0
try {
  $wb = $w.WordBasic
  $wb.GetType().InvokeMember('FilePrintSetup', [System.Reflection.BindingFlags]::InvokeMethod, $null, $wb, @([string]'Microsoft Print to PDF', [Type]::Missing, [Type]::Missing, 1)) | Out-Null
} catch {}
try {
  # 1. 直式 A4 多頁 Word 講稿
  $d1 = $w.Documents.Add()
  $d1.PageSetup.Orientation = 0
  $r1 = $d1.Content
  $r1.Font.Size = 22
  $r1.Font.Bold = 1
  $r1.Text = "StageDeck Live E2E Word Portrait Page 1 Top\`r\`n"
  $r1.Collapse(0)
  for ($i = 1; $i -le 18; $i++) {
    $r1.InsertAfter("Line $i - Detail verification content for zoom vector crispness 1234567890\`r\`n")
  }
  $r1.Collapse(0)
  $r1.InsertAfter("BOTTOM_ANCHOR_PAGE_1\`fStageDeck Word Page 2 Title\`r\`nSecond Page Body")
  $d1.SaveAs([string]$args[0], 16)
  $z = 0
  $d1.Close([ref]$z)
  [System.Runtime.InteropServices.Marshal]::FinalReleaseComObject($d1) | Out-Null

  # 2. 橫式 16:9 簡報風格 PDF
  $d2 = $w.Documents.Add()
  $d2.PageSetup.Orientation = 1
  $r2 = $d2.Content
  $r2.Font.Size = 28
  $r2.Font.Bold = 1
  $r2.Text = "StageDeck Landscape PDF Slide 1\`fStageDeck Landscape PDF Slide 2"
  $d2.ExportAsFixedFormat([string]$args[1], 17)
  $d2.Close([ref]$z)
  [System.Runtime.InteropServices.Marshal]::FinalReleaseComObject($d2) | Out-Null
} finally {
  $z = 0
  try { $w.Quit([ref]$z) } catch { try { $w.Quit() } catch {} }
  [System.Runtime.InteropServices.Marshal]::FinalReleaseComObject($w) | Out-Null
}
Write-Output 'FIXTURES_OK'
`;
  const tmpPs = path.join(os.tmpdir(), `gen-doc-fix-${Date.now()}.ps1`);
  fs.writeFileSync(tmpPs, psScript, 'utf8');
  try {
    await new Promise((resolve, reject) => {
      const cp = spawn('powershell.exe', [
        '-NoProfile',
        '-ExecutionPolicy', 'Bypass',
        '-File', tmpPs,
        docxPath,
        landscapePdfPath
      ], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
      let out = '';
      let err = '';
      cp.stdout.on('data', (d) => { out += d.toString('utf8'); });
      cp.stderr.on('data', (d) => { err += d.toString('utf8'); });
      const timer = setTimeout(() => { try { cp.kill(); } catch {} reject(new Error('Fixture generation timeout')); }, 25000);
      cp.on('exit', (code) => {
        clearTimeout(timer);
        if (code === 0 && out.includes('FIXTURES_OK')) resolve();
        else reject(new Error(`Fixture generation failed (code=${code}): ${err || out}`));
      });
    });
  } finally {
    try { fs.rmSync(tmpPs, { force: true }); } catch {}
  }
}

test('[Live-Reality-E2E] 真機 Word COM 轉 PDF + WinRT 2K 預覽 + 三色標籤 + PDF.js 向量放大與 /stage 同步閉環', async () => {
  const browserExe = findBrowserExe();
  assert.ok(browserExe, '系統必須安裝 Chrome 或 Edge 以執行真機 E2E');

  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'stagedeck-doc-e2e-'));
  const e2eSlidesDir = path.join(root, 'slides');
  const e2eDocsDir = path.join(root, 'docs');
  const e2eVideosDir = path.join(root, 'videos');
  const e2ePreviewsDir = path.join(root, 'previews');
  const e2eLibraryDir = path.join(root, 'media-pool');
  const e2eImagesDir = path.join(root, 'images');
  const e2eAudiosDir = path.join(root, 'audios');
  const e2eTextsDir = path.join(root, 'texts');
  const e2eLogsDir = path.join(root, 'logs');
  for (const d of [e2eSlidesDir, e2eDocsDir, e2eVideosDir, e2ePreviewsDir, e2eLibraryDir, e2eImagesDir, e2eAudiosDir, e2eTextsDir, e2eLogsDir]) {
    fs.mkdirSync(d, { recursive: true });
  }

  // 複製 1 份 PPT 進素材池以驗證 PPT / PDF / WORD 三色標籤並列顯示
  const fixturePpt = path.join(projectRoot, 'test', 'fixtures', 'slides', '01_主講簡報_廣海明月導論.pptx');
  if (fs.existsSync(fixturePpt)) {
    fs.mkdirSync(path.join(e2eLibraryDir, 'slides'), { recursive: true });
    fs.copyFileSync(fixturePpt, path.join(e2eLibraryDir, 'slides', '01_主講簡報_廣海明月導論.pptx'));
  }

  const docxPath = path.join(e2eDocsDir, '真實講稿測試.docx');
  const pdfPath = path.join(e2eDocsDir, '真實橫式簡報.pdf');
  await generateRealWordAndLandscapePdfFixtures(docxPath, pdfPath);
  assert.ok(fs.existsSync(docxPath) && fs.statSync(docxPath).size > 2000, '真實 .docx fixture 必須生成成功');
  assert.ok(fs.existsSync(pdfPath) && fs.statSync(pdfPath).size > 1000, '真實橫式 .pdf fixture 必須生成成功');

  const appServer = await createPptStageServer({
    port: 0,
    mockPpt: false,
    slidesDir: e2eSlidesDir,
    docsDir: e2eDocsDir,
    videosDir: e2eVideosDir,
    previewsDir: e2ePreviewsDir,
    imagesDir: e2eImagesDir,
    audiosDir: e2eAudiosDir,
    textsDir: e2eTextsDir,
    libraryDir: e2eLibraryDir,
    webCuesPath: path.join(root, 'web-cues', 'cues.json'),
    amrtfCuesPath: path.join(root, 'amrtf-cues', 'cues.json'),
    overlayCuesPath: path.join(root, 'overlay-cues', 'cues.json'),
    logsDir: e2eLogsDir
  });

  const baseUrl = `http://127.0.0.1:${appServer.port}`;
  const debugPort = 19500 + Math.floor(Math.random() * 350);
  const cdpUserDir = path.join(root, 'chrome-cdp');
  fs.mkdirSync(cdpUserDir, { recursive: true });

  const chromeProc = spawn(browserExe, [
    `--remote-debugging-port=${debugPort}`,
    `--user-data-dir=${cdpUserDir}`,
    '--headless=new',
    '--disable-gpu',
    '--no-first-run',
    '--no-default-browser-check',
    '--window-size=1440,900',
    baseUrl
  ], { stdio: 'ignore', windowsHide: true });

  let deskCdp = null;
  let stageCdp = null;

  try {
    // 1. 驗證伺服器啟動階段 Word COM + WinRT 已真實產出 document.pdf 與 2K slide-1.png
    const wordPrevDir = path.join(e2ePreviewsDir, 'word_真實講稿測試');
    const pdfPrevDir = path.join(e2ePreviewsDir, 'pdf_真實橫式簡報');
    assert.ok(fs.existsSync(path.join(wordPrevDir, 'document.pdf')), 'Word 必須真實匯出 document.pdf');
    assert.ok(fs.existsSync(path.join(wordPrevDir, 'slide-1.png')) && fs.statSync(path.join(wordPrevDir, 'slide-1.png')).size > 5000, 'Word 第 1 頁必須產出真實 2K PNG');
    assert.ok(fs.existsSync(path.join(pdfPrevDir, 'slide-1.png')) && fs.statSync(path.join(pdfPrevDir, 'slide-1.png')).size > 5000, 'PDF 第 1 頁必須產出真實 2K PNG');

    // 將 Word 與 PDF 同步存進永久素材池，驗證三色標籤並列
    for (const docItem of [
      { type: 'word', id: 'word_真實講稿測試' },
      { type: 'pdf', id: 'pdf_真實橫式簡報' }
    ]) {
      const impRes = await fetch(`${baseUrl}/api/library/import-item`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(docItem)
      });
      const impJson = await impRes.json();
      assert.equal(impJson.ok, true);
    }

    // 2. 連接 Chrome CDP（主控台 / 與第二螢幕放映艙 /stage）
    const targets = await waitForCondition(async () => {
      const list = await httpGetJson(`http://127.0.0.1:${debugPort}/json`);
      return Array.isArray(list) && list.find((t) => t.type === 'page' && t.url.startsWith(baseUrl)) ? list : null;
    }, 12000);
    assert.ok(targets, 'Chrome CDP 主控台分頁必須成功啟動');

    const deskTarget = targets.find((t) => t.type === 'page' && t.url.startsWith(baseUrl));
    deskCdp = new CdpSession(deskTarget.webSocketDebuggerUrl);
    await deskCdp.connect();
    await deskCdp.send('Page.enable');
    await deskCdp.send('Runtime.enable');
    await deskCdp.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });

    const stageTargetInfo = await deskCdp.send('Target.createTarget', { url: `${baseUrl}/stage`, newWindow: true, width: 1280, height: 720 });
    const listAfterStage = await httpGetJson(`http://127.0.0.1:${debugPort}/json`);
    const stageTarget = listAfterStage.find((t) => t.id === stageTargetInfo.targetId);
    assert.ok(stageTarget, '/stage 分頁必須建立成功');
    stageCdp = new CdpSession(stageTarget.webSocketDebuggerUrl);
    await stageCdp.connect();
    await stageCdp.send('Page.enable');
    await stageCdp.send('Runtime.enable');
    await stageCdp.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 720, deviceScaleFactor: 1, mobile: false });

    // 3. 驗證 UI 預設文案、零水平溢位、素材池「📑 文件」篩選與三色標籤
    const uiReady = await waitForCondition(async () => {
      return deskCdp.eval(`(() => {
        const badges = Array.from(document.querySelectorAll('#scheduleQueueList .pool-badge')).map(b => b.textContent.trim());
        return badges.includes('WORD') && badges.includes('PDF');
      })()`);
    }, 10000);
    assert.equal(uiReady, true, '左側流程隊列必須呈現 WORD 與 PDF 徽章');

    const uiAudit = await deskCdp.eval(`(() => {
      const noOverflow = document.documentElement.scrollWidth <= document.documentElement.clientWidth;
      const docTabText = document.querySelector('#dockTabBtnPpt .dock-tab-label')?.textContent?.trim();
      const emptyDockText = document.getElementById('pptDockActiveDeckName')?.textContent?.trim();
      const catBtn = document.querySelector('#libraryCategoryBar [data-lib-cat="ppt"]');
      if (catBtn) catBtn.click();
      const libPills = Array.from(document.querySelectorAll('#libraryGridList .library-card-type-pill')).map(el => ({
        text: el.textContent.trim(),
        cls: el.className
      }));
      return { noOverflow, docTabText, emptyDockText, catLabel: catBtn?.textContent?.trim(), libPills };
    })()`);
    assert.equal(uiAudit.noOverflow, true, '主控台不得出現任何水平捲軸溢位');
    assert.equal(uiAudit.docTabText, '📑 文件快選改字');
    assert.ok(uiAudit.emptyDockText.includes('尚未載入文件'), `空槽文案應含「尚未載入文件」(實際=${uiAudit.emptyDockText})`);
    assert.equal(uiAudit.catLabel, '📑 文件');
    assert.ok(uiAudit.libPills.some((p) => p.text === 'PDF' && p.cls.includes('is-doc-tone-pdf')), '素材池應顯示磚紅 PDF 標籤');
    assert.ok(uiAudit.libPills.some((p) => p.text === 'WORD' && p.cls.includes('is-doc-tone-word')), '素材池應顯示靛藍 WORD 標籤');
    if (fs.existsSync(fixturePpt)) {
      assert.ok(uiAudit.libPills.some((p) => p.text === 'PPT' && p.cls.includes('is-doc-tone-ppt')), '素材池應顯示暖橘 PPT 標籤');
    }

    // 4. 點擊「預監」將直式 Word 送入 PVW，驗證預設滿寬分段 + 真實滾輪放大 >200% + PDF.js 向量補繪 + 拖曳
    await deskCdp.eval(`(() => {
      const btn = document.querySelector('#scheduleQueueList .btn-load-pvw-universal[data-id="word_真實講稿測試"]');
      if (btn) btn.click();
    })()`);

    const pvwLoaded = await waitForCondition(async () => {
      return deskCdp.eval(`(() => {
        const st = document.getElementById('pvwDocStage');
        const img = document.querySelector('#pvwDocStage .doc-page-img');
        const fitWidthBtn = document.getElementById('btnPvwDocFitWidth');
        const animBadge = document.getElementById('pvwAnimBadge');
        return st && st.style.display !== 'none' && img && img.complete && img.naturalWidth > 0 &&
          fitWidthBtn?.classList.contains('is-active') && animBadge?.textContent?.includes('上半頁');
      })()`);
    }, 10000);
    assert.equal(pvwLoaded, true, '直式 Word 送入 PVW 後必須自動切為滿寬分段上半頁且 PNG 真實載入');

    // 取得 PVW 畫布中心座標，真實發送 CDP 滑鼠滾輪往上滾（Zoom In > 200%）
    const pvwCenter = await deskCdp.eval(`(() => {
      const r = document.getElementById('pvwStageBox').getBoundingClientRect();
      return { x: Math.round(r.left + r.width * 0.52), y: Math.round(r.top + r.height * 0.38) };
    })()`);
    for (let i = 0; i < 6; i++) {
      await deskCdp.send('Input.dispatchMouseEvent', {
        type: 'mouseWheel',
        x: pvwCenter.x,
        y: pvwCenter.y,
        deltaX: 0,
        deltaY: -160
      });
      await new Promise((r) => setTimeout(r, 45));
    }

    const pvwVectorReady = await waitForCondition(async () => {
      return deskCdp.eval(`(() => {
        const rst = document.getElementById('btnPvwDocZoomReset');
        const cv = document.querySelector('#pvwDocStage .doc-vector-canvas');
        if (!rst || rst.style.display === 'none' || !cv || cv.style.opacity !== '1' || cv.width < 100) return null;
        const ctx = cv.getContext('2d');
        const d = ctx.getImageData(0, 0, Math.min(cv.width, 400), Math.min(cv.height, 400)).data;
        let nonZero = 0;
        for (let i = 0; i < d.length; i += 16) {
          if (d[i] < 250 || d[i + 1] < 250 || d[i + 2] < 250) nonZero++;
        }
        return nonZero > 0 ? { zoomText: rst.textContent.trim(), width: cv.width, height: cv.height, nonZero } : null;
      })()`);
    }, 12000);
    assert.ok(pvwVectorReady, '滾輪放大 >150% 後 PDF.js 向量畫布必須渲染出非空白銳利內容');

    // 真實拖曳平移細節
    await deskCdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: pvwCenter.x, y: pvwCenter.y, button: 'left', clickCount: 1 });
    await deskCdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: pvwCenter.x - 45, y: pvwCenter.y - 30, button: 'left' });
    await deskCdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: pvwCenter.x - 45, y: pvwCenter.y - 30, button: 'left', clickCount: 1 });
    await new Promise((r) => setTimeout(r, 150));

    // 拍下 PVW 預覽放大狀態截圖並保存至 artifacts/
    const deskShot = await deskCdp.send('Page.captureScreenshot', { format: 'png' });
    const deskShotPath = path.join(projectRoot, 'artifacts', 'e2e-doc-desk-live.png');
    fs.mkdirSync(path.dirname(deskShotPath), { recursive: true });
    fs.writeFileSync(deskShotPath, Buffer.from(deskShot.data, 'base64'));

    // 5. 真實點擊 CUT，驗證 /stage 即時同步放大構圖與向量補繪，且 PGM 自動鎖回 🔒 互動鎖
    await deskCdp.eval(`document.getElementById('btnCutSwap').click()`);

    const stageSynced = await waitForCondition(async () => {
      return stageCdp.eval(`(() => {
        const st = document.getElementById('stageDocStage');
        const img = document.querySelector('#stageDocStage .doc-page-img');
        const cv = document.querySelector('#stageDocStage .doc-vector-canvas');
        if (!st || st.style.display === 'none' || !img || !img.complete || img.naturalWidth <= 0) return null;
        if (!cv || cv.style.opacity !== '1' || cv.width < 100) return null;
        return { width: parseFloat(img.style.width), canvasW: cv.width };
      })()`);
    }, 12000);
    assert.ok(stageSynced && stageSynced.width > 1500, 'CUT 切換後 /stage 必須無損同步放大構圖與向量補繪');

    const pgmLocked = await deskCdp.eval(`document.getElementById('btnPgmMouseLock')?.textContent?.trim()`);
    assert.ok(pgmLocked.includes('🔒'), `CUT 切換後 PGM 必須自動上鎖 (實際=${pgmLocked})`);

    const stageShot = await stageCdp.send('Page.captureScreenshot', { format: 'png' });
    const stageShotPath = path.join(projectRoot, 'artifacts', 'e2e-doc-stage-live.png');
    fs.mkdirSync(path.dirname(stageShotPath), { recursive: true });
    fs.writeFileSync(stageShotPath, Buffer.from(stageShot.data, 'base64'));

    // 6. 真實點擊 #btnPgmNext -> 必須自動回歸 100% 並推進至「下半頁 (2/2)」
    await deskCdp.eval(`document.getElementById('btnPgmNext').click()`);
    const nextSegOk = await waitForCondition(async () => {
      return deskCdp.eval(`(() => {
        const anim = document.getElementById('pgmAnimBadge')?.textContent?.trim() || '';
        const rst = document.getElementById('btnPgmDocZoomReset');
        return anim.includes('下半頁') && (!rst || rst.style.display === 'none');
      })()`);
    }, 8000);
    assert.equal(nextSegOk, true, '點擊下一頁必須推進至下半頁並自動歸回 100% 視角');

    // 7. 切換至「📄 整頁」模式並驗證重複點擊冪等不跳回半頁，再翻至第 2 頁完成完整來回閉環
    await deskCdp.eval(`document.getElementById('btnPgmDocFitPage').click()`);
    const fitPageOk = await waitForCondition(async () => {
      return deskCdp.eval(`(() => {
        const fitPageBtn = document.getElementById('btnPgmDocFitPage');
        const animBadge = document.getElementById('pgmAnimBadge');
        return Boolean(fitPageBtn?.classList.contains('is-active')) && (!animBadge || animBadge.style.display === 'none');
      })()`);
    }, 6000);
    assert.equal(fitPageOk, true, '點擊「📄 整頁」應成功切為整頁模式並隱藏重複徽章');

    await deskCdp.eval(`document.getElementById('btnPgmDocFitPage').click()`);
    const fitPageIdempotentOk = await waitForCondition(async () => {
      return deskCdp.eval(`(() => {
        const fitPageBtn = document.getElementById('btnPgmDocFitPage');
        const fitWidthBtn = document.getElementById('btnPgmDocFitWidth');
        return Boolean(fitPageBtn?.classList.contains('is-active')) && !fitWidthBtn?.classList.contains('is-active');
      })()`);
    }, 6000);
    assert.equal(fitPageIdempotentOk, true, '再次點擊「📄 整頁」必須保持整頁模式，絕不跳回滿寬半頁');

    await deskCdp.eval(`document.getElementById('btnPgmNext').click()`);
    const page2Ok = await waitForCondition(async () => {
      return deskCdp.eval(`/^2\\s*\\/\\s*[2-9]\\d*$/.test(document.getElementById('pgmPageBadge')?.textContent?.trim() || '')`);
    }, 6000);
    assert.equal(page2Ok, true, '整頁模式下按下一頁應翻至第 2 頁');

    // 8. 切換至「🖥️ 滿版 (fit-full)」：驗證按鈕亮起、/stage 頁面寬度=1920 且 left=0（左右零黑邊），並依序 3 段翻頁
    await deskCdp.eval(`document.getElementById('btnPgmDocFitFull').click()`);
    const fitFullOk = await waitForCondition(async () => {
      const deskOk = await deskCdp.eval(`(() => {
        const fullBtn = document.getElementById('btnPgmDocFitFull');
        const widthBtn = document.getElementById('btnPgmDocFitWidth');
        const pageBtn = document.getElementById('btnPgmDocFitPage');
        const anim = document.getElementById('pgmAnimBadge')?.textContent?.trim() || '';
        return Boolean(fullBtn?.classList.contains('is-active')) &&
          !widthBtn?.classList.contains('is-active') &&
          !pageBtn?.classList.contains('is-active') &&
          anim.includes('分段 1/3');
      })()`);
      if (!deskOk) return null;
      return stageCdp.eval(`(() => {
        const st = document.getElementById('stageDocStage');
        const img = document.querySelector('#stageDocStage .doc-page-img');
        if (!st || st.style.display === 'none' || !img || !img.complete || img.naturalWidth <= 0) return null;
        const left = parseFloat(img.style.left);
        const width = parseFloat(img.style.width);
        const box = st.getBoundingClientRect();
        const imgRect = img.getBoundingClientRect();
        if (Math.abs(left) > 0.5 || Math.abs(width - 1920) > 1) return null;
        return {
          left,
          width,
          top: parseFloat(img.style.top),
          stageWidth: Math.round(box.width),
          imgRenderedWidth: Math.round(imgRect.width),
          imgRenderedLeft: Math.round(imgRect.left)
        };
      })()`);
    }, 8000);
    assert.ok(fitFullOk, '切換至「🖥️ 滿版」後按鈕必須亮起，且 /stage 頁圖應為 width=1920、left=0（左右零黑邊）');
    assert.ok(Math.abs(fitFullOk.imgRenderedLeft) <= 2 && Math.abs(fitFullOk.imgRenderedWidth - fitFullOk.stageWidth) <= 3,
      `滿版模式 /stage 實體渲染寬度須貼齊舞台寬度 (img=${fitFullOk.imgRenderedWidth}, stage=${fitFullOk.stageWidth}, left=${fitFullOk.imgRenderedLeft})`);

    // 保存滿版實機截圖至 artifacts/ 供查驗
    const fullDeskShot = await deskCdp.send('Page.captureScreenshot', { format: 'png' });
    const fullStageShot = await stageCdp.send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(projectRoot, 'artifacts', 'e2e-doc-desk-fitfull.png'), Buffer.from(fullDeskShot.data, 'base64'));
    fs.writeFileSync(path.join(projectRoot, 'artifacts', 'e2e-doc-stage-fitfull.png'), Buffer.from(fullStageShot.data, 'base64'));

    // 依序按下一頁確認滿版 3 段推進 (1/3 -> 2/3 -> 3/3)
    await deskCdp.eval(`document.getElementById('btnPgmNext').click()`);
    const seg2Ok = await waitForCondition(async () => {
      return deskCdp.eval(`(document.getElementById('pgmAnimBadge')?.textContent || '').includes('分段 2/3')`);
    }, 6000);
    assert.equal(seg2Ok, true, '滿版模式下第 1 次按下一頁應推進至分段 2/3');

    await deskCdp.eval(`document.getElementById('btnPgmNext').click()`);
    const seg3Ok = await waitForCondition(async () => {
      return deskCdp.eval(`(document.getElementById('pgmAnimBadge')?.textContent || '').includes('分段 3/3')`);
    }, 6000);
    assert.equal(seg3Ok, true, '滿版模式下第 2 次按下一頁應推進至分段 3/3');
  } finally {
    try { deskCdp?.close(); } catch {}
    try { stageCdp?.close(); } catch {}
    try { chromeProc.kill(); } catch {}
    await appServer.close();
    try { fs.rmSync(root, { recursive: true, force: true }); } catch {}
  }
});
