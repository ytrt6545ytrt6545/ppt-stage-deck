// ============================================================================
// 🖥️ Virtual Display Suite: 0-DOM 邏輯 + API 整合 + 真機 CDP 來回切換閉環測試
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
  VIRTUAL_DISPLAY_MODES,
  isVirtualMonitorIdentifier,
  computeDiagonalSafePosition,
  classifyDisplayTopology,
  buildVirtualDisplayUiModel
} from '../src/core/virtual-display-logic.mjs';
import { VirtualDisplayManager } from '../src/core/virtual-display-manager.mjs';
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

function httpJson(url, method = 'GET') {
  return new Promise((resolve, reject) => {
    const req = http.request(url, { method }, (res) => {
      let body = '';
      res.on('data', (c) => { body += c; });
      res.on('end', () => {
        try { resolve(JSON.parse(body)); } catch (err) { reject(err); }
      });
    });
    req.on('error', reject);
    req.end();
  });
}

async function waitForCondition(fn, timeoutMs = 8000, intervalMs = 120) {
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

test('[VirtualDisplay-1] 0-DOM 對角線防迷路座標計算與硬體識別純函式驗證', () => {
  assert.equal(isVirtualMonitorIdentifier('VDD by MTT'), true);
  assert.equal(isVirtualMonitorIdentifier('\\\\?\\DISPLAY#MTT1337#1&28a6823a'), true);
  assert.equal(isVirtualMonitorIdentifier('ViewSonic VA2215-FHD'), false);

  const pos = computeDiagonalSafePosition({ x: 0, y: 0, width: 1920, height: 1080 }, {
    width: 1920,
    height: 1080,
    diagonalOverlapPx: 32
  });
  assert.deepEqual(pos, {
    x: 1920,
    y: 1048,
    width: 1920,
    height: 1080,
    overlapPx: 32
  });

  // 極小高度防呆夾限
  const clamped = computeDiagonalSafePosition({ x: 100, y: 50, width: 1280, height: 720 }, {
    diagonalOverlapPx: 2
  });
  assert.equal(clamped.x, 1380);
  assert.equal(clamped.y, 50 + 720 - 16);
  assert.equal(clamped.overlapPx, 16);
});

test('[VirtualDisplay-2] 顯示器拓撲四態分類（實體副螢幕保護 / 虛擬啟用 / 單螢幕待命 / 未安裝）', () => {
  // 1. 單螢幕待命 (已安裝 MttVDD)
  const standby = classifyDisplayTopology({
    driverInstalled: true,
    taskRegistered: true,
    screens: [{ deviceName: '\\\\.\\DISPLAY1', primary: true, x: 0, y: 0, width: 1920, height: 1080 }],
    targets: [{ active: true, available: true, outputTechnology: 2147483648, friendlyName: '', devicePath: 'AUO21ED' }]
  });
  assert.equal(standby.mode, VIRTUAL_DISPLAY_MODES.VIRTUAL_STANDBY);
  assert.equal(standby.canEnable, true);
  assert.equal(standby.buttonVisible, true);
  assert.equal(standby.buttonActive, false);

  // 2. 虛擬延伸螢幕啟用中
  const active = classifyDisplayTopology({
    driverInstalled: true,
    taskRegistered: true,
    screens: [
      { deviceName: '\\\\.\\DISPLAY1', primary: true, x: 0, y: 0, width: 1920, height: 1080 },
      { deviceName: '\\\\.\\DISPLAY5', primary: false, x: 1920, y: 1048, width: 1920, height: 1080 }
    ],
    targets: [
      { active: true, available: true, outputTechnology: 2147483648, friendlyName: '', devicePath: 'AUO21ED' },
      { active: true, available: true, outputTechnology: 5, friendlyName: 'VDD by MTT', devicePath: 'DISPLAY#MTT1337' }
    ]
  });
  assert.equal(active.mode, VIRTUAL_DISPLAY_MODES.VIRTUAL_ACTIVE);
  assert.equal(active.isVirtualActive, true);
  assert.equal(active.canDisable, true);
  assert.equal(active.buttonActive, true);

  // 3. 已連接實體外接投影機（隱藏虛擬螢幕按鈕，禁止誤關真投影機）
  const physical = classifyDisplayTopology({
    driverInstalled: true,
    taskRegistered: true,
    screens: [
      { deviceName: '\\\\.\\DISPLAY1', primary: true, x: 0, y: 0, width: 1920, height: 1080 },
      { deviceName: '\\\\.\\DISPLAY2', primary: false, x: 1920, y: 0, width: 1920, height: 1080 }
    ],
    targets: [
      { active: true, available: true, outputTechnology: 2147483648, friendlyName: '', devicePath: 'AUO21ED' },
      { active: true, available: true, outputTechnology: 5, friendlyName: 'HDMI Projector', devicePath: 'DISPLAY#VSC513C' }
    ]
  });
  assert.equal(physical.mode, VIRTUAL_DISPLAY_MODES.PHYSICAL_ACTIVE);
  assert.equal(physical.hasPhysicalSecondary, true);
  assert.equal(physical.canDisable, false);
  assert.equal(physical.buttonVisible, false);

  // 3b. 實體外接螢幕與虛擬顯示目標同時 active 時，強制優先保護實體外接螢幕 (PHYSICAL_ACTIVE)
  const hybrid = classifyDisplayTopology({
    driverInstalled: true,
    taskRegistered: true,
    screens: [
      { deviceName: '\\\\.\\DISPLAY1', primary: true, x: 0, y: 0, width: 1920, height: 1080 },
      { deviceName: '\\\\.\\DISPLAY2', primary: false, x: -1920, y: 0, width: 1920, height: 1080 },
      { deviceName: '\\\\.\\DISPLAY4', primary: false, x: 1920, y: 0, width: 800, height: 600 }
    ],
    targets: [
      { active: true, available: true, outputTechnology: 2147483648, friendlyName: '', devicePath: 'AUO21ED' },
      { active: true, available: true, outputTechnology: 5, friendlyName: 'VA2215-FHD', devicePath: 'DISPLAY#VSC513C' },
      { active: true, available: true, outputTechnology: 5, friendlyName: 'VDD by MTT', devicePath: 'DISPLAY#MTT1337' }
    ]
  });
  assert.equal(hybrid.mode, VIRTUAL_DISPLAY_MODES.PHYSICAL_ACTIVE);
  assert.equal(hybrid.hasPhysicalSecondary, true);
  assert.equal(hybrid.buttonVisible, false);

  // 4. 裸機尚未安裝驅動
  const uninst = classifyDisplayTopology({
    driverInstalled: false,
    taskRegistered: false,
    screens: [{ deviceName: '\\\\.\\DISPLAY1', primary: true, x: 0, y: 0, width: 1920, height: 1080 }],
    targets: []
  });
  assert.equal(uninst.mode, VIRTUAL_DISPLAY_MODES.UNINSTALLED);
  assert.equal(uninst.needsSetup, true);
  assert.ok(uninst.buttonLabel.includes('安裝'));

  const busyUi = buildVirtualDisplayUiModel({ mode: VIRTUAL_DISPLAY_MODES.VIRTUAL_STANDBY, busyAction: 'enabling' });
  assert.equal(busyUi.buttonDisabled, true);
});

test('[VirtualDisplay-3] Server API 完整狀態轉換、WS 廣播、實體螢幕防誤關與退場自動回收驗證', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ppt-vdd-api-'));
  const app = await createPptStageServer({
    port: 0,
    mockPpt: true,
    mockVirtualDisplayDriverInstalled: false,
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
  const wsEvents = [];
  const ws = new WebSocket(`ws://127.0.0.1:${app.port}/?client=desk`);
  await new Promise((resolve, reject) => {
    ws.once('open', resolve);
    ws.once('error', reject);
  });
  ws.on('message', (raw) => {
    try {
      const msg = JSON.parse(raw.toString());
      if (msg.type === 'VIRTUAL_DISPLAY_UPDATE') wsEvents.push(msg.data);
    } catch { }
  });

  try {
    // 1. 初始為未安裝裸機狀態
    const s0 = await httpJson(`${baseUrl}/api/virtual-display/status`, 'GET');
    assert.equal(s0.mode, VIRTUAL_DISPLAY_MODES.UNINSTALLED);

    // 2. 執行 setup 並自動啟用虛擬延伸螢幕
    const s1 = await httpJson(`${baseUrl}/api/virtual-display/setup`, 'POST');
    assert.equal(s1.ok, true);
    assert.equal(s1.mode, VIRTUAL_DISPLAY_MODES.VIRTUAL_ACTIVE);
    assert.equal(s1.secondaryScreen.width, 1920);
    assert.equal(s1.secondaryScreen.height, 1080);
    assert.equal(s1.secondaryScreen.x, 1920);
    assert.equal(s1.secondaryScreen.y, 1048);

    await waitForCondition(() => wsEvents.length >= 1, 3000);
    assert.equal(wsEvents[0].virtualDisplay.mode, VIRTUAL_DISPLAY_MODES.VIRTUAL_ACTIVE);

    // 3. 關閉虛擬副螢幕 -> 回到單螢幕待命
    const s2 = await httpJson(`${baseUrl}/api/virtual-display/disable`, 'POST');
    assert.equal(s2.ok, true);
    assert.equal(s2.mode, VIRTUAL_DISPLAY_MODES.VIRTUAL_STANDBY);

    // 4. 再次啟用，驗證伺服器 close() 時自動回收恢復單螢幕
    const s3 = await httpJson(`${baseUrl}/api/virtual-display/enable`, 'POST');
    assert.equal(s3.ok, true);
    assert.equal(app.virtualDisplayManager.enabledBySession, true);

    // 5. 測試實體副螢幕防誤關保護
    app.virtualDisplayManager.mockState.physicalSecondary = true;
    const sPhys = await httpJson(`${baseUrl}/api/virtual-display/disable`, 'POST');
    assert.equal(sPhys.ok, false);
    assert.equal(sPhys.error, 'physical_secondary_protected');
    app.virtualDisplayManager.mockState.physicalSecondary = false;
  } finally {
    ws.close();
    await app.close();
    assert.equal(app.virtualDisplayManager.mockState.virtualActive, false, '伺服器關閉後必須自動收回虛擬副螢幕');
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('[VirtualDisplay-4] Live Reality 真機 CDP 點擊「啟用 ⇄ 關閉虛擬副螢幕」雙向來回閉環與像素存證', async (t) => {
  if (process.platform !== 'win32') {
    t.skip('Non-Windows environment');
    return;
  }
  const browser = findBrowserExe();
  if (!browser) {
    t.skip('No Chromium browser installed');
    return;
  }

  // 先探測本機是否已安裝虛擬螢幕驅動且未外接實體第二螢幕
  const realVdd = new VirtualDisplayManager({ mockMode: false });
  const initialProbe = await realVdd.getStatus();
  if (!initialProbe.driverInstalled || initialProbe.hasPhysicalSecondary) {
    t.skip(`Skip live toggle: driverInstalled=${initialProbe.driverInstalled}, hasPhysicalSecondary=${initialProbe.hasPhysicalSecondary}`);
    return;
  }

  // 確保測試起點為乾淨單螢幕待命態
  if (initialProbe.isVirtualActive) {
    await realVdd.disable();
  }

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ppt-vdd-live-'));
  const app = await createPptStageServer({
    port: 0,
    mockPpt: true,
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

  // 將伺服器內之 virtualDisplayManager 切換為真實硬體驅動模式以執行真機閉環
  app.virtualDisplayManager.mockMode = false;

  const cdpPort = await getFreePort();
  const profileDir = path.join(tmpDir, 'chrome-profile');
  const chromeProc = spawn(browser, [
    `--user-data-dir=${profileDir}`,
    `--remote-debugging-port=${cdpPort}`,
    '--headless=new',
    '--window-size=1440,900',
    '--no-first-run',
    '--no-default-browser-check',
    `http://127.0.0.1:${app.port}/`
  ], { stdio: 'ignore', windowsHide: true });

  let cdpWs = null;
  let seq = 0;
  const pending = new Map();
  const cdpSend = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++seq;
    pending.set(id, { resolve, reject });
    cdpWs.send(JSON.stringify({ id, method, params }));
  });
  const cdpEval = async (expression) => {
    const res = await cdpSend('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    return res?.result?.value;
  };

  try {
    const targets = await waitForCondition(async () => {
      const list = await httpJson(`http://127.0.0.1:${cdpPort}/json/list`, 'GET');
      const page = Array.isArray(list) ? list.find((x) => x.type === 'page' && x.webSocketDebuggerUrl) : null;
      return page || null;
    }, 10000);
    assert.ok(targets, '必須連上主控台 CDP 頁面');

    cdpWs = new WebSocket(targets.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
      cdpWs.once('open', resolve);
      cdpWs.once('error', reject);
    });
    cdpWs.on('message', (raw) => {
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

    // 等待頂部「🖥️ 啟用虛擬副螢幕」按鈕真實渲染出現
    const beforeUi = await waitForCondition(async () => {
      const info = await cdpEval(`(() => {
        const btn = document.getElementById('btnVirtualDisplayToggle');
        const pill = document.getElementById('displayStatusPill');
        const txt = document.getElementById('displayStatusText');
        if (!btn || getComputedStyle(btn).display === 'none' || btn.disabled) return null;
        const rect = btn.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0) return null;
        return {
          btnText: btn.textContent.trim(),
          btnBg: getComputedStyle(btn).backgroundColor,
          pillText: txt ? txt.textContent.trim() : '',
          pillBg: pill ? getComputedStyle(pill).backgroundColor : '',
          x: rect.left + rect.width / 2,
          y: rect.top + rect.height / 2,
          overflowX: document.documentElement.scrollWidth > document.documentElement.clientWidth
        };
      })()`);
      return info && info.btnText.includes('啟用虛擬副螢幕') ? info : null;
    }, 10000);

    assert.ok(beforeUi, '單螢幕模式下主控台頂部必須顯示「啟用虛擬副螢幕」按鈕');
    assert.equal(beforeUi.overflowX, false, '主控台必須零水平溢位');

    // 真實 CDP 滑鼠點擊「啟用虛擬副螢幕」
    await cdpSend('Input.dispatchMouseEvent', { type: 'mousePressed', x: beforeUi.x, y: beforeUi.y, button: 'left', clickCount: 1 });
    await cdpSend('Input.dispatchMouseEvent', { type: 'mouseReleased', x: beforeUi.x, y: beforeUi.y, button: 'left', clickCount: 1 });

    // 等待虛擬延伸螢幕 2 真實啟動並反映於 UI 與 OS
    const activeUi = await waitForCondition(async () => {
      const info = await cdpEval(`(() => {
        const btn = document.getElementById('btnVirtualDisplayToggle');
        const pill = document.getElementById('displayStatusPill');
        const txt = document.getElementById('displayStatusText');
        if (!btn || btn.disabled || !btn.classList.contains('is-active')) return null;
        const rect = btn.getBoundingClientRect();
        return {
          btnText: btn.textContent.trim(),
          btnBg: getComputedStyle(btn).backgroundColor,
          pillText: txt ? txt.textContent.trim() : '',
          pillBg: pill ? getComputedStyle(pill).backgroundColor : '',
          x: rect.left + rect.width / 2,
          y: rect.top + rect.height / 2,
          overflowX: document.documentElement.scrollWidth > document.documentElement.clientWidth
        };
      })()`);
      return info;
    }, 15000, 200);

    assert.ok(activeUi, '點擊後必須免彈窗切換為虛擬副螢幕啟用態');
    assert.notEqual(activeUi.btnBg, beforeUi.btnBg, '按鈕背景色必須產生實質狀態差分 (Δ ≠ 0)');
    assert.ok(activeUi.pillText.includes('虛擬螢幕 2 啟用中'), `狀態膠囊應顯示啟用中，實際為: ${activeUi.pillText}`);
    assert.equal(activeUi.overflowX, false, '啟用態下必須零水平溢位');

    // 作業系統真機驗證：確實存在第 2 顆 1920x1080 延伸螢幕且位於右下角對角線防迷路座標
    const osActiveCheck = await realVdd.getStatus();
    assert.equal(osActiveCheck.isVirtualActive, true, 'Windows OS 必須實質存在延伸虛擬第二螢幕');
    assert.equal(osActiveCheck.secondaryScreen.width, 1920);
    assert.equal(osActiveCheck.secondaryScreen.height, 1080);
    assert.equal(osActiveCheck.secondaryScreen.x, osActiveCheck.primaryScreen.x + osActiveCheck.primaryScreen.width);

    // 存證截圖 1：啟用態快照
    const artifactsDir = path.join(projectRoot, 'artifacts');
    fs.mkdirSync(artifactsDir, { recursive: true });
    const shotActive = await cdpSend('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(artifactsDir, 'e2e-virtual-display-active.png'), Buffer.from(shotActive.data, 'base64'));

    // 全路徑來回閉環（鐵律 A）：再次真實 CDP 點擊「關閉虛擬副螢幕」恢復單螢幕原狀
    await cdpSend('Input.dispatchMouseEvent', { type: 'mousePressed', x: activeUi.x, y: activeUi.y, button: 'left', clickCount: 1 });
    await cdpSend('Input.dispatchMouseEvent', { type: 'mouseReleased', x: activeUi.x, y: activeUi.y, button: 'left', clickCount: 1 });

    const restoredUi = await waitForCondition(async () => {
      const info = await cdpEval(`(() => {
        const btn = document.getElementById('btnVirtualDisplayToggle');
        const txt = document.getElementById('displayStatusText');
        if (!btn || btn.disabled || btn.classList.contains('is-active')) return null;
        return {
          btnText: btn.textContent.trim(),
          btnBg: getComputedStyle(btn).backgroundColor,
          pillText: txt ? txt.textContent.trim() : ''
        };
      })()`);
      return info && info.btnText.includes('啟用虛擬副螢幕') ? info : null;
    }, 15000, 200);

    assert.ok(restoredUi, '再次點擊後必須完整恢復單螢幕待命態');
    const osRestoredCheck = await realVdd.getStatus();
    assert.equal(osRestoredCheck.isVirtualActive, false, 'Windows OS 必須已收回虛擬副螢幕恢復單螢幕');
    assert.equal(osRestoredCheck.secondaryScreen, null);

    // 存證截圖 2：恢復單螢幕快照
    const shotRestored = await cdpSend('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(artifactsDir, 'e2e-virtual-display-restored.png'), Buffer.from(shotRestored.data, 'base64'));
  } finally {
    try { cdpWs?.close(); } catch { }
    try { chromeProc.kill(); } catch { }
    await app.close();
    // 雙保險確保測試結束後本機維持單螢幕初始態
    const afterProbe = await realVdd.getStatus();
    if (afterProbe.isVirtualActive) {
      await realVdd.disable();
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
