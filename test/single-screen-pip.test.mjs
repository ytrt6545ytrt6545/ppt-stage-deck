// ============================================================================
// 🗗 Single-Screen PiP Stage Suite:
// 1. 0-DOM 單螢幕 16:9 置頂子母小舞台座標 & 按鈕狀態純邏輯驗證
// 2. Server /api/stage-pip/status & /toggle + 虛擬副螢幕聯動 WS 同步驗證
// 3. Live Reality E2E 真機單螢幕防蓋死 + PowerPoint COM 縮入右下角 PiP + 頂欄顯隱來回閉環
// ============================================================================

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import http from 'node:http';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';
import {
  computeSingleScreenPipBounds,
  resolveEffectiveStageScreen,
  buildStagePipToggleUiModel
} from '../src/core/virtual-display-logic.mjs';
import { createPptStageServer } from '../server.mjs';
import { DECK_ACTIONS } from '../src/core/deck-state-machine.mjs';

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
  return candidates.find((p) => fs.existsSync(p)) || null;
}

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

function httpJson(url, method = 'GET', bodyObj = null) {
  return new Promise((resolve, reject) => {
    const payload = bodyObj !== null ? JSON.stringify(bodyObj) : null;
    const req = http.request(url, {
      method,
      headers: payload
        ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) }
        : {}
    }, (res) => {
      let body = '';
      res.on('data', (c) => { body += c; });
      res.on('end', () => {
        try { resolve(JSON.parse(body)); } catch (err) { reject(err); }
      });
    });
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

async function waitForCondition(fn, timeoutMs = 10000, intervalMs = 120) {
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

test('[SingleScreenPiP-1] 0-DOM 單螢幕 16:9 置頂子母小舞台座標、拓撲解析與按鈕四態驗證', () => {
  const pip1080 = computeSingleScreenPipBounds({
    deviceName: '\\\\.\\DISPLAY1',
    primary: true,
    x: 0,
    y: 0,
    width: 1920,
    height: 1080,
    workX: 0,
    workY: 0,
    workWidth: 1920,
    workHeight: 1032
  });
  assert.equal(pip1080.primary, true);
  assert.equal(pip1080.isPipStage, true);
  assert.equal(pip1080.pipVisible, true);
  assert.equal(pip1080.width, 560);
  assert.equal(pip1080.height, 315);
  assert.equal(pip1080.x, 1920 - 560 - 20);
  assert.equal(pip1080.y, 1032 - 315 - 16);

  const singleResolved = resolveEffectiveStageScreen(
    { deviceName: '\\\\.\\DISPLAY1', primary: true, x: 0, y: 0, width: 1536, height: 864, workX: 0, workY: 0, workWidth: 1536, workHeight: 816 },
    { pipVisible: false }
  );
  assert.equal(singleResolved.isPipStage, true);
  assert.equal(singleResolved.pipVisible, false);
  assert.ok(singleResolved.width >= 400 && singleResolved.width <= 640);
  assert.equal(singleResolved.height, Math.round((singleResolved.width * 9) / 16));

  const dualResolved = resolveEffectiveStageScreen(
    { deviceName: '\\\\.\\DISPLAY2', primary: false, x: 1920, y: 0, width: 1920, height: 1080 },
    { pipVisible: false }
  );
  assert.equal(dualResolved.isPipStage, false);
  assert.equal(dualResolved.width, 1920);
  assert.equal(dualResolved.height, 1080);

  const uiDual = buildStagePipToggleUiModel({ isSingleScreen: false, pipVisible: true });
  assert.equal(uiDual.visible, false);

  const uiShown = buildStagePipToggleUiModel({ isSingleScreen: true, pipVisible: true });
  assert.equal(uiShown.visible, true);
  assert.equal(uiShown.active, true);
  assert.ok(uiShown.label.includes('隱藏小舞台'));

  const uiHidden = buildStagePipToggleUiModel({ isSingleScreen: true, pipVisible: false });
  assert.equal(uiHidden.visible, true);
  assert.equal(uiHidden.active, false);
  assert.ok(uiHidden.label.includes('顯示小舞台'));

  const uiBusy = buildStagePipToggleUiModel({ isSingleScreen: true, pipVisible: true, busy: true });
  assert.equal(uiBusy.disabled, true);
});

test('[SingleScreenPiP-2] Server /api/stage-pip 狀態切換、WS 廣播與虛擬副螢幕聯動驗證', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ppt-pip-api-'));
  const app = await createPptStageServer({
    port: 0,
    mockPpt: true,
    mockSingleScreen: true,
    slidesDir: path.join(tmpDir, 'slides'),
    videosDir: path.join(tmpDir, 'videos'),
    previewsDir: path.join(tmpDir, 'previews'),
    imagesDir: path.join(tmpDir, 'images'),
    audiosDir: path.join(tmpDir, 'audios'),
    recordingsDir: path.join(tmpDir, 'recordings'),
    textsDir: path.join(tmpDir, 'texts'),
    libraryDir: path.join(tmpDir, 'library'),
    keyVisualDir: path.join(tmpDir, 'kv'),
    webCuesPath: path.join(tmpDir, 'web-cues.json'),
    amrtfCuesPath: path.join(tmpDir, 'amrtf-cues.json'),
    logsDir: path.join(tmpDir, 'logs')
  });

  const baseUrl = `http://127.0.0.1:${app.port}`;
  const pipUpdates = [];
  const ws = new WebSocket(`ws://127.0.0.1:${app.port}/?client=desk`);
  await new Promise((resolve, reject) => {
    ws.once('open', resolve);
    ws.once('error', reject);
  });
  ws.on('message', (raw) => {
    try {
      const msg = JSON.parse(raw.toString());
      if (msg.type === 'STAGE_PIP_UPDATE') pipUpdates.push(msg.data);
    } catch { }
  });

  try {
    const s0 = await httpJson(`${baseUrl}/api/stage-pip/status`, 'GET');
    assert.equal(s0.ok, true);
    assert.equal(s0.isSingleScreen, true);
    assert.equal(s0.pipVisible, true);
    assert.equal(s0.screen.isPipStage, true);
    assert.equal(s0.screen.width, 560);
    assert.equal(s0.screen.height, 315);

    const s1 = await httpJson(`${baseUrl}/api/stage-pip/toggle`, 'POST', { visible: false });
    assert.equal(s1.ok, true);
    assert.equal(s1.pipVisible, false);
    assert.equal(s1.screen.pipVisible, false);

    await waitForCondition(() => pipUpdates.some((u) => u.pipVisible === false), 3000);
    assert.equal(pipUpdates.some((u) => u.pipVisible === false), true);

    const s2 = await httpJson(`${baseUrl}/api/stage-pip/toggle`, 'POST', {});
    assert.equal(s2.ok, true);
    assert.equal(s2.pipVisible, true);

    // 啟用虛擬副螢幕時，自動切換為全螢幕第二螢幕 (isPipStage === false)
    const vddOn = await httpJson(`${baseUrl}/api/virtual-display/enable`, 'POST');
    assert.equal(vddOn.ok, true);
    assert.equal(vddOn.screen.primary, false);
    assert.equal(vddOn.screen.isPipStage, false);
    assert.equal(vddOn.screen.width, 1920);
    assert.equal(vddOn.screen.height, 1080);

    // 關閉虛擬副螢幕時，自動退回單螢幕 PiP 小舞台 (isPipStage === true)
    const vddOff = await httpJson(`${baseUrl}/api/virtual-display/disable`, 'POST');
    assert.equal(vddOff.ok, true);
    assert.equal(vddOff.screen.primary, true);
    assert.equal(vddOff.screen.isPipStage, true);
    assert.equal(vddOff.screen.width, 560);
    assert.equal(vddOff.screen.height, 315);
  } finally {
    ws.close();
    await app.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('[SingleScreenPiP-3] Live Reality 真機單螢幕防全屏蓋死 + 右下角 PiP + 頂欄顯隱來回閉環與截圖存證', async (t) => {
  if (process.platform !== 'win32') {
    t.skip('Non-Windows environment');
    return;
  }
  const browserExe = findBrowserExe();
  if (!browserExe) {
    t.skip('No Chromium browser installed');
    return;
  }

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ppt-pip-live-'));
  const e2eSlidesDir = path.join(tmpDir, 'slides');
  const e2ePreviewsDir = path.join(tmpDir, 'previews');
  const e2eLibraryDir = path.join(tmpDir, 'media-pool');
  fs.mkdirSync(e2eSlidesDir, { recursive: true });
  fs.mkdirSync(e2ePreviewsDir, { recursive: true });
  fs.mkdirSync(e2eLibraryDir, { recursive: true });

  const fixtureSlidesDir = path.join(projectRoot, 'test', 'fixtures', 'slides');
  const samplePpt = '01_主講簡報_廣海明月導論.pptx';
  if (fs.existsSync(path.join(fixtureSlidesDir, samplePpt))) {
    fs.copyFileSync(path.join(fixtureSlidesDir, samplePpt), path.join(e2eSlidesDir, samplePpt));
  }

  const appServer = await createPptStageServer({
    port: 0,
    mockPpt: false,
    slidesDir: e2eSlidesDir,
    videosDir: path.join(tmpDir, 'videos'),
    previewsDir: e2ePreviewsDir,
    imagesDir: path.join(tmpDir, 'images'),
    audiosDir: path.join(tmpDir, 'audios'),
    recordingsDir: path.join(tmpDir, 'recordings'),
    textsDir: path.join(tmpDir, 'texts'),
    libraryDir: e2eLibraryDir,
    keyVisualDir: path.join(tmpDir, 'kv'),
    webCuesPath: path.join(tmpDir, 'web-cues.json'),
    amrtfCuesPath: path.join(tmpDir, 'amrtf-cues.json'),
    logsDir: path.join(tmpDir, 'logs')
  });

  // 若測試機接有實體或虛擬第二螢幕，略過單螢幕專屬真機幾何測試（避免誤觸實體現場投影）
  if (!appServer.screenInfo?.primary) {
    await appServer.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
    t.skip('Secondary monitor active on host; single-screen live PiP test skipped');
    return;
  }

  const baseUrl = `http://127.0.0.1:${appServer.port}`;
  const debugPort = await getFreePort();
  const userDataDir = path.join(tmpDir, 'chrome-profile');
  const browserProc = spawn(browserExe, [
    `--remote-debugging-port=${debugPort}`,
    `--user-data-dir=${userDataDir}`,
    '--window-position=40,40',
    '--window-size=1220,760',
    '--autoplay-policy=no-user-gesture-required',
    '--disable-backgrounding-occluded-windows',
    '--disable-renderer-backgrounding',
    '--no-first-run',
    '--no-default-browser-check',
    baseUrl
  ], { stdio: 'ignore', windowsHide: false });

  let deskCdp = null;
  const pending = new Map();
  let seq = 0;
  const cdpSend = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++seq;
    pending.set(id, { resolve, reject });
    deskCdp.send(JSON.stringify({ id, method, params }));
  });
  const cdpEval = async (expression) => {
    const res = await cdpSend('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    return res?.result?.value;
  };

  try {
    const deskPage = await waitForCondition(async () => {
      const list = await httpJson(`http://127.0.0.1:${debugPort}/json/list`);
      return Array.isArray(list) ? list.find((p) => p.type === 'page' && p.webSocketDebuggerUrl) : null;
    }, 10000);
    assert.ok(deskPage, '必須連上單螢幕主控台 CDP 目標');

    deskCdp = new WebSocket(deskPage.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
      deskCdp.once('open', resolve);
      deskCdp.once('error', reject);
    });
    deskCdp.on('message', (raw) => {
      const msg = JSON.parse(raw.toString());
      if (msg.id && pending.has(msg.id)) {
        const p = pending.get(msg.id);
        pending.delete(msg.id);
        if (msg.error) p.reject(new Error(msg.error.message));
        else p.resolve(msg.result);
      }
    });

    await cdpSend('Page.enable');
    await cdpSend('Runtime.enable');

    // 1. 載入 PPT 至 PGM，驗證 PowerPoint screenClass 縮為右下角 16:9 PiP 小窗（絕不蓋滿主螢幕！）
    const firstDeck = appServer.stateMachine.getState().pptPool[0];
    assert.ok(firstDeck, '測試目錄必須至少有 1 份 PPT');
    await appServer.handleAction(DECK_ACTIONS.LOAD_PGM, { deckId: firstDeck.id, slide: 1 });

    const pgmCheck = await waitForCondition(async () => {
      const st = appServer.stateMachine.getState();
      if (!st.pgm || !st.pgm.hwnd || !st.pgm.rect) return null;
      if (st.pgm.rect.width <= 0 || st.pgm.rect.width > 660) return null;
      return st.pgm;
    }, 8000);
    assert.ok(pgmCheck, '單螢幕模式下原生 PPT 放映視窗必須縮為右下角小窗 (width <= 660)，絕不蓋死主螢幕');
    assert.ok(pgmCheck.rect.x > 600 && pgmCheck.rect.y > 300, `PiP 視窗必須停靠於右下角，實際座標: ${JSON.stringify(pgmCheck.rect)}`);

    // 驗證右下角 PiP 視窗中心 WindowFromPoint 確為置頂 screenClass，且 PrintWindow 非空白
    const artifactsDir = path.join(projectRoot, 'artifacts');
    fs.mkdirSync(artifactsDir, { recursive: true });
    const capShown = await appServer.pptEngine.captureStage(path.join(artifactsDir, 'e2e-single-screen-pip-stage.png'));
    assert.equal(capShown.ok, true, '單螢幕 PiP 小舞台 PrintWindow 必須成功且非空白');
    assert.ok(capShown.nonBlankSamples > 10, `PiP 舞台非空白取樣點須 > 10 (實測 ${capShown.nonBlankSamples})`);
    assert.equal(capShown.topCenterHwnd, pgmCheck.hwnd, 'PiP 小舞台中心最上層視窗必須為置頂 screenClass');

    // 2. 驗證頂部「🗗 隱藏小舞台」按鈕真實存在、無水平溢位並留存顯示態截圖
    const shownBtn = await waitForCondition(async () => {
      return await cdpEval(`(() => {
        const btn = document.getElementById('btnStagePipToggle');
        if (!btn || getComputedStyle(btn).display === 'none' || btn.disabled) return null;
        const r = btn.getBoundingClientRect();
        if (r.width <= 0 || r.height <= 0) return null;
        return {
          text: btn.textContent.trim(),
          bg: getComputedStyle(btn).backgroundColor,
          color: getComputedStyle(btn).color,
          active: btn.classList.contains('is-active'),
          x: r.left + r.width / 2,
          y: r.top + r.height / 2,
          scrollWidth: document.documentElement.scrollWidth,
          clientWidth: document.documentElement.clientWidth
        };
      })()`);
    }, 10000);
    assert.ok(shownBtn, '單螢幕模式下頂欄必須顯示 #btnStagePipToggle 按鈕');
    assert.ok(shownBtn.text.includes('隱藏小舞台'), `初始應顯示「隱藏小舞台」，實際為: ${shownBtn.text}`);
    assert.equal(shownBtn.active, true);
    assert.ok(
      shownBtn.scrollWidth <= shownBtn.clientWidth,
      `頂欄加入按鈕後必須零水平溢位 (scrollWidth=${shownBtn.scrollWidth}, clientWidth=${shownBtn.clientWidth})`
    );

    const shotShown = await cdpSend('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(artifactsDir, 'e2e-single-screen-pip-shown.png'), Buffer.from(shotShown.data, 'base64'));

    // 3. 真實 CDP 滑鼠點擊「🗗 隱藏小舞台」➔ 驗證樣式差分 + PPT 退至螢幕外 (-20000,-20000)
    await cdpSend('Input.dispatchMouseEvent', { type: 'mousePressed', x: shownBtn.x, y: shownBtn.y, button: 'left', clickCount: 1 });
    await cdpSend('Input.dispatchMouseEvent', { type: 'mouseReleased', x: shownBtn.x, y: shownBtn.y, button: 'left', clickCount: 1 });

    const hiddenBtn = await waitForCondition(async () => {
      return await cdpEval(`(() => {
        const btn = document.getElementById('btnStagePipToggle');
        if (!btn || btn.disabled || btn.classList.contains('is-active')) return null;
        const r = btn.getBoundingClientRect();
        return {
          text: btn.textContent.trim(),
          bg: getComputedStyle(btn).backgroundColor,
          color: getComputedStyle(btn).color,
          x: r.left + r.width / 2,
          y: r.top + r.height / 2
        };
      })()`);
    }, 8000);
    assert.ok(hiddenBtn, '點擊「隱藏小舞台」後按鈕必須切換為非啟用態');
    assert.ok(hiddenBtn.text.includes('顯示小舞台'), `隱藏後應顯示「顯示小舞台」，實際為: ${hiddenBtn.text}`);
    assert.notEqual(hiddenBtn.bg, shownBtn.bg, '按鈕背景色必須產生實質狀態差分 (Δ ≠ 0)');

    const parkedOffscreen = await waitForCondition(async () => {
      const rt = await appServer.pptEngine.captureSlotLive({ slot: 'pgm', deckId: firstDeck.id });
      return rt?.runtime?.rect && rt.runtime.rect.x <= -10000 ? rt.runtime.rect : null;
    }, 6000);
    assert.ok(parkedOffscreen, '隱藏小舞台後，原生 PPT 放映視窗必須立即停泊至螢幕外 (x <= -10000)，主螢幕 100% 無遮擋');

    const shotHidden = await cdpSend('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(artifactsDir, 'e2e-single-screen-pip-hidden.png'), Buffer.from(shotHidden.data, 'base64'));

    // 4. 全路徑來回閉環：再次點擊「🗗 顯示小舞台」➔ 恢復右下角置頂小窗原狀
    await cdpSend('Input.dispatchMouseEvent', { type: 'mousePressed', x: hiddenBtn.x, y: hiddenBtn.y, button: 'left', clickCount: 1 });
    await cdpSend('Input.dispatchMouseEvent', { type: 'mouseReleased', x: hiddenBtn.x, y: hiddenBtn.y, button: 'left', clickCount: 1 });

    const restoredBtn = await waitForCondition(async () => {
      return await cdpEval(`(() => {
        const btn = document.getElementById('btnStagePipToggle');
        if (!btn || btn.disabled || !btn.classList.contains('is-active')) return null;
        return { text: btn.textContent.trim(), bg: getComputedStyle(btn).backgroundColor };
      })()`);
    }, 8000);
    assert.ok(restoredBtn, '再次點擊後必須恢復「隱藏小舞台」啟用態');

    const restoredPipRect = await waitForCondition(async () => {
      const rt = await appServer.pptEngine.captureSlotLive({ slot: 'pgm', deckId: firstDeck.id });
      return rt?.runtime?.rect && rt.runtime.rect.x > 600 && rt.runtime.rect.width <= 660 ? rt.runtime.rect : null;
    }, 6000);
    assert.ok(restoredPipRect, '恢復小舞台後，原生 PPT 放映視窗必須精準回歸右下角 PiP 座標');
  } finally {
    try { deskCdp?.close(); } catch { }
    try { browserProc.kill(); } catch { }
    await appServer.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
