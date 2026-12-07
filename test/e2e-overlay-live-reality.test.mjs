// ============================================================================
// 🔥 Test Suite: Live Reality E2E 頂層疊加素材 (DSK Overlay) 跨視窗全穿透真機閉環
// 驗證四重硬鎖與反形式主義五鐵律：
// (1) 原生 PowerPoint 全螢幕放映 (screenClass) + WPF 透明穿透視窗真機同步
// (2) Win32 HWND !== 0 + DPI V2 + WS_EX_LAYERED|TRANSPARENT|NOACTIVATE + Z-Order 置頂
// (3) WindowFromPoint 穿透測試證實滑鼠仍命中底層 PowerPoint，零搶焦點
// (4) CDP 真實開啟「✨ 疊加素材」分頁、送出時間/倒數/字卡、PVW/PGM 自由拖曳與滾輪縮放
// (5) 主控台與第二螢幕 DWM 合成截圖存證 + 全撤恢復原狀
// ============================================================================

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import os from 'node:os';
import zlib from 'node:zlib';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';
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

test('[Live-Reality-E2E-DSK] 原生 PPT 全螢幕疊加時間/倒數/字卡 + PVW/PGM 自由拖曳縮放 + Win32 全穿透雙快照閉環', async () => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'stagedeck-dsk-e2e-'));
  const e2eSlidesDir = path.join(tempRoot, 'slides');
  const e2eVideosDir = path.join(tempRoot, 'videos');
  const e2ePreviewsDir = path.join(tempRoot, 'previews');
  const e2eImagesDir = path.join(tempRoot, 'images');
  const e2eLibraryDir = path.join(tempRoot, 'media-pool');
  const e2eOverlayCuesPath = path.join(tempRoot, 'overlay-cues', 'cues.json');
  const e2eWebCuesPath = path.join(tempRoot, 'web-cues', 'cues.json');
  const e2eAmrtfCuesPath = path.join(tempRoot, 'amrtf-cues', 'cues.json');
  const e2eLogsDir = path.join(tempRoot, 'logs');
  fs.mkdirSync(e2eSlidesDir, { recursive: true });
  fs.mkdirSync(e2eVideosDir, { recursive: true });
  fs.mkdirSync(e2ePreviewsDir, { recursive: true });
  fs.mkdirSync(e2eImagesDir, { recursive: true });
  fs.mkdirSync(e2eLibraryDir, { recursive: true });

  const fixtureSlidesDir = path.join(projectRoot, 'test', 'fixtures', 'slides');
  const srcSlide = path.join(fixtureSlidesDir, '01_主講簡報_廣海明月導論.pptx');
  const srcCgSlide = path.join(fixtureSlidesDir, '02_互動提問與公告簡報.pptx');
  assert.ok(fs.existsSync(srcSlide), '測試簡報 fixture 必須存在');
  assert.ok(fs.existsSync(srcCgSlide), '字幕簡報 fixture 必須存在');
  fs.copyFileSync(srcSlide, path.join(e2eSlidesDir, '01_主講簡報_廣海明月導論.pptx'));
  fs.copyFileSync(srcCgSlide, path.join(e2eSlidesDir, '02_互動提問與公告簡報.pptx'));

  // 動態建立一張「白底紅金角標 PNG」供測試 Luma 去白
  function makeTestBadgePng(w = 180, h = 64) {
    const crcTable = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
      crcTable[n] = c >>> 0;
    }
    const crc32 = (buf) => {
      let c = 0xffffffff;
      for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
      return (c ^ 0xffffffff) >>> 0;
    };
    const chunk = (type, data) => {
      const len = Buffer.alloc(4);
      len.writeUInt32BE(data.length, 0);
      const t = Buffer.from(type, 'ascii');
      const crcBuf = Buffer.alloc(4);
      crcBuf.writeUInt32BE(crc32(Buffer.concat([t, data])), 0);
      return Buffer.concat([len, t, data, crcBuf]);
    };
    const raw = Buffer.alloc((w * 4 + 1) * h);
    for (let y = 0; y < h; y++) {
      const rowStart = y * (w * 4 + 1);
      raw[rowStart] = 0;
      for (let x = 0; x < w; x++) {
        const px = rowStart + 1 + x * 4;
        const inBox = x >= 10 && x < w - 10 && y >= 8 && y < h - 8;
        if (inBox) {
          const isStripe = x >= 22 && x < w - 22 && y >= 22 && y < h - 22;
          raw[px] = isStripe ? 250 : 185;     // R
          raw[px + 1] = isStripe ? 210 : 28;  // G
          raw[px + 2] = isStripe ? 60 : 28;   // B
          raw[px + 3] = 255;
        } else {
          // 純白背景，應被 Luma 去白完全挖空
          raw[px] = 255;
          raw[px + 1] = 255;
          raw[px + 2] = 255;
          raw[px + 3] = 255;
        }
      }
    }
    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(w, 0);
    ihdr.writeUInt32BE(h, 4);
    ihdr[8] = 8;
    ihdr[9] = 6; // RGBA
    const idat = zlib.deflateSync(raw);
    return Buffer.concat([
      Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
      chunk('IHDR', ihdr),
      chunk('IDAT', idat),
      chunk('IEND', Buffer.alloc(0))
    ]);
  }
  fs.writeFileSync(path.join(e2eImagesDir, 'badge_white_bg.png'), makeTestBadgePng());

  const appServer = await createPptStageServer({
    port: 0,
    mockPpt: false,
    slidesDir: e2eSlidesDir,
    videosDir: e2eVideosDir,
    previewsDir: e2ePreviewsDir,
    imagesDir: e2eImagesDir,
    libraryDir: e2eLibraryDir,
    overlayCuesPath: e2eOverlayCuesPath,
    webCuesPath: e2eWebCuesPath,
    amrtfCuesPath: e2eAmrtfCuesPath,
    logsDir: e2eLogsDir
  });
  const baseUrl = `http://127.0.0.1:${appServer.port}`;
  const debugPort = 19900 + Math.floor(Math.random() * 400);
  const userDataDir = path.join(os.tmpdir(), `ppt-dsk-cdp-${Date.now()}`);
  const browserExe = findBrowserExe();
  assert.ok(browserExe, '本機必須安裝 Chrome 或 Edge 瀏覽器');

  const browserProc = spawn(browserExe, [
    `--remote-debugging-port=${debugPort}`,
    `--user-data-dir=${userDataDir}`,
    '--window-position=40,40',
    '--window-size=1320,840',
    '--disable-background-timer-throttling',
    '--disable-backgrounding-occluded-windows',
    '--disable-renderer-backgrounding',
    '--no-first-run',
    '--no-default-browser-check',
    baseUrl
  ], { stdio: 'ignore', windowsHide: false });

  let deskCdp = null;
  try {
    const deskPage = await waitForCondition(async () => {
      const list = await httpGetJson(`http://127.0.0.1:${debugPort}/json/list`);
      return list.find((t) => t.type === 'page' && t.webSocketDebuggerUrl) || null;
    }, 10000);
    assert.ok(deskPage, '必須成功掛載主控台 CDP 頁面');

    deskCdp = new CdpSession(deskPage.webSocketDebuggerUrl);
    await deskCdp.connect();
    await deskCdp.send('Page.enable');
    await deskCdp.send('Runtime.enable');
    await deskCdp.send('Page.bringToFront');

    // 1. 載入原生 PowerPoint 簡報至 PGM 並等待縮圖與第二螢幕 screenClass 就緒
    const pptCheckShot = path.join(tempRoot, 'ppt-ready-check.png');
    await appServer.handleAction(DECK_ACTIONS.LOAD_PGM, { deckId: '01_主講簡報_廣海明月導論' });
    const pptReady = await waitForCondition(async () => {
      const cap = await appServer.pptEngine.captureStage(pptCheckShot);
      const imgLoaded = await deskCdp.eval(`(() => {
        const img = document.getElementById('pgmPreviewImg');
        return Boolean(img && img.complete && img.naturalWidth > 0);
      })()`);
      return cap?.ok && cap?.topCenterClass === 'screenClass' && imgLoaded;
    }, 15000);
    assert.equal(pptReady, true, '原生 PowerPoint screenClass 放映視窗與主控台預覽圖必須雙雙就緒');

    // 2. 透過真實點擊開啟工作塢「✨ 疊加素材」分頁，確認零水平溢位
    await deskCdp.eval(`document.getElementById('btnDockTabAdd').click()`);
    await waitForCondition(async () => {
      return await deskCdp.eval(`Boolean(document.querySelector('#dockTabAddMenu [data-show-dock-tab="overlay"]'))`);
    }, 3000);
    await deskCdp.eval(`document.querySelector('#dockTabAddMenu [data-show-dock-tab="overlay"]').click()`);
    await waitForCondition(async () => {
      return await deskCdp.eval(`document.getElementById('dockPaneOverlay')?.style.display === 'flex'`);
    }, 3000);

    const overflowCheck = await deskCdp.eval(`(() => {
      const pane = document.getElementById('dockPaneOverlay');
      const footerBtn = document.getElementById('btnOvlSaveLib');
      const tmrStrip = document.querySelector('[data-dsk-channel-strip="tmr"]');
      const pgmLock = document.getElementById('btnPgmMouseLock');
      const fRect = footerBtn ? footerBtn.getBoundingClientRect() : null;
      const tRect = tmrStrip ? tmrStrip.getBoundingClientRect() : null;
      const lockRect = pgmLock ? pgmLock.getBoundingClientRect() : null;
      return {
        docSw: document.documentElement.scrollWidth,
        docCw: document.documentElement.clientWidth,
        paneSw: pane.scrollWidth,
        paneCw: pane.clientWidth,
        footerBottom: fRect ? fRect.bottom : 9999,
        tmrBottom: tRect ? tRect.bottom : 9999,
        innerHeight: window.innerHeight,
        lockRight: lockRect ? lockRect.right : 9999,
        innerWidth: window.innerWidth,
        hasOldCutChk: Boolean(document.getElementById('chkOvlAutoClearCut')),
        hasOldPinChk: Boolean(document.getElementById('chkOvlPinned'))
      };
    })()`);
    assert.equal(overflowCheck.hasOldCutChk, false, '舊版隨 CUT 自動撤下勾選框必須已廢除');
    assert.equal(overflowCheck.hasOldPinChk, false, '舊版獨立常駐角標勾選框必須已廢除');
    assert.ok(overflowCheck.docSw <= overflowCheck.docCw, '主視窗不可有水平溢位');
    assert.ok(overflowCheck.footerBottom <= overflowCheck.innerHeight, `工作塢底部按鈕不可被裁切 (footerBottom=${overflowCheck.footerBottom}, innerHeight=${overflowCheck.innerHeight})`);
    assert.ok(overflowCheck.tmrBottom <= overflowCheck.innerHeight, `ATEM DSK 四軌控台不可超出視窗底緣 (tmrBottom=${overflowCheck.tmrBottom}, innerHeight=${overflowCheck.innerHeight})`);
    assert.ok(overflowCheck.lockRight <= overflowCheck.innerWidth, `PGM 互動鎖按鈕不可超出右緣 (lockRight=${overflowCheck.lockRight}, innerWidth=${overflowCheck.innerWidth})`);

    // 3. 100% 純種 ATEM 流程：點亮 CLK / TMR TIE，編輯 DSK 1 字幕與 DSK 2 角標並點亮 TIE 送預演
    await deskCdp.eval(`document.querySelector('[data-dsk-channel-strip="clk"] [data-atem-cmd="tie"]').click()`);
    await deskCdp.eval(`document.querySelector('[data-dsk-channel-strip="tmr"] [data-atem-cmd="tie"]').click()`);

    await deskCdp.eval(`(() => {
      document.querySelector('#ovlKindSwitch [data-dsk-channel="dsk1"]').click();
      const h = document.getElementById('ovlCardHeadingInput');
      const s = document.getElementById('ovlCardSubInput');
      h.value = '主講：真如老師';
      h.dispatchEvent(new Event('input', { bubbles: true }));
      s.value = '廣海明月導論 · 現場直播';
      s.dispatchEvent(new Event('input', { bubbles: true }));
      document.querySelector('[data-ovl-theme="gold-classic"]').click();
      document.querySelector('[data-dsk-channel-strip="dsk1"] [data-atem-cmd="tie"]').click();
    })()`);

    await deskCdp.eval(`(() => {
      document.querySelector('#ovlKindSwitch [data-dsk-channel="dsk2"]').click();
      const h = document.getElementById('ovlCardHeadingInput');
      h.value = '菩提道次第廣論';
      h.dispatchEvent(new Event('input', { bubbles: true }));
      document.querySelector('[data-ovl-theme="dark-glass"]').click();
      document.querySelector('[data-dsk-channel-strip="dsk2"] [data-atem-cmd="tie"]').click();
    })()`);

    const pvwHasFour = await waitForCondition(async () => {
      return await deskCdp.eval(`document.querySelectorAll('#pvwDskCanvas .dsk-overlay-item').length === 4`);
    }, 4000);
    assert.equal(pvwHasFour, true, 'PVW 畫布必須同時預演 DSK 1、DSK 2、CLK、TMR 四軌疊加');

    // 4. 在 PVW 監視框以真實滑鼠拖曳 DSK 1 字卡並轉滾輪縮放，驗證座標與大小差分 Δ ≠ 0
    const pvwCardBefore = await deskCdp.eval(`(() => {
      const el = document.querySelector('#pvwDskCanvas .dsk-overlay-item[data-dsk-channel="dsk1"]');
      const r = el.getBoundingClientRect();
      return {
        cx: Math.round(r.left + r.width / 2),
        cy: Math.round(r.top + r.height / 2),
        leftStyle: el.style.left,
        topStyle: el.style.top,
        scale: el.style.getPropertyValue('--dsk-scale')
      };
    })()`);

    await deskCdp.send('Input.dispatchMouseEvent', {
      type: 'mousePressed',
      x: pvwCardBefore.cx,
      y: pvwCardBefore.cy,
      button: 'left',
      clickCount: 1
    });
    await deskCdp.send('Input.dispatchMouseEvent', {
      type: 'mouseMoved',
      x: pvwCardBefore.cx - 28,
      y: pvwCardBefore.cy - 22,
      button: 'left'
    });
    await deskCdp.send('Input.dispatchMouseEvent', {
      type: 'mouseReleased',
      x: pvwCardBefore.cx - 28,
      y: pvwCardBefore.cy - 22,
      button: 'left',
      clickCount: 1
    });

    await waitForCondition(async () => {
      const curTop = await deskCdp.eval(`document.querySelector('#pvwDskCanvas .dsk-overlay-item[data-dsk-channel="dsk1"]')?.style.top`);
      return curTop && curTop !== pvwCardBefore.topStyle;
    }, 3000);

    // 懸停滾輪放大 2 格
    const pvwCardMid = await deskCdp.eval(`(() => {
      const el = document.querySelector('#pvwDskCanvas .dsk-overlay-item[data-dsk-channel="dsk1"]');
      const r = el.getBoundingClientRect();
      return { cx: Math.round(r.left + r.width / 2), cy: Math.round(r.top + r.height / 2) };
    })()`);
    await deskCdp.send('Input.dispatchMouseEvent', {
      type: 'mouseWheel',
      x: pvwCardMid.cx,
      y: pvwCardMid.cy,
      deltaX: 0,
      deltaY: -120
    });
    await deskCdp.send('Input.dispatchMouseEvent', {
      type: 'mouseWheel',
      x: pvwCardMid.cx,
      y: pvwCardMid.cy,
      deltaX: 0,
      deltaY: -120
    });

    const pvwCardAfter = await waitForCondition(async () => {
      return await deskCdp.eval(`(() => {
        const el = document.querySelector('#pvwDskCanvas .dsk-overlay-item[data-dsk-channel="dsk1"]');
        if (!el) return null;
        const sc = el.style.getPropertyValue('--dsk-scale');
        return sc !== '1' ? { leftStyle: el.style.left, topStyle: el.style.top, scale: sc } : null;
      })()`);
    }, 3000);
    assert.ok(pvwCardAfter, 'PVW 字卡經拖曳與滾輪縮放後樣式必須產生實質突變 (Δ ≠ 0)');
    assert.notEqual(pvwCardAfter.topStyle, pvwCardBefore.topStyle);
    assert.notEqual(pvwCardAfter.scale, pvwCardBefore.scale);

    // 5. 點擊中柱 TIE 連動推上 PGM，驗證純種 ATEM TIE 保持亮燈且 PVW 依 XOR 定律隱藏；再按滅 DSK 2 TIE 驗證 PVW 即時恢復顯示角標
    await deskCdp.eval(`document.getElementById('btnDskPushPgm').click()`);
    const pgmHasFour = await waitForCondition(async () => {
      return await deskCdp.eval(`document.querySelectorAll('#pgmDskCanvas .dsk-overlay-item').length === 4`);
    }, 4000);
    assert.equal(pgmHasFour, true, '執行 TIE 連動後，PGM 畫布必須出現 4 軌疊加');

    const pvwHiddenAfterLatch = await waitForCondition(async () => {
      return await deskCdp.eval(`document.querySelectorAll('#pvwDskCanvas .dsk-overlay-item').length === 0`);
    }, 3000);
    assert.equal(pvwHiddenAfterLatch, true, '100% 純種 ATEM：CUT 後 TIE 保持亮燈，PVW 依 XOR 定律應清空以預告下次切換撤下');

    const diag = await waitForCondition(async () => {
      const d = await appServer.overlayEngine.getDiagnostics();
      return d && d.ok && d.isVisible && d.visibleCount === 4 ? d : null;
    }, 8000);
    assert.ok(diag, 'Windows 原生 WPF DSK 疊加視窗必須真實建立並顯示');
    assert.equal(diag.keyerReady, true, 'WPF OvlKeyer C# 原生像素摳像模組必須編譯就緒');
    assert.notEqual(diag.hwnd, 0, 'WPF DSK 視窗 HWND 不可為 0');
    assert.equal(diag.hasLayered, true, '必須具備 WS_EX_LAYERED');
    assert.equal(diag.hasTransparent, true, '必須具備 WS_EX_TRANSPARENT 全穿透旗標');
    assert.equal(diag.hasNoActivate, true, '必須具備 WS_EX_NOACTIVATE 零搶焦點旗標');
    assert.equal(diag.hasTopmost, true, '必須具備 WS_EX_TOPMOST 置頂旗標');
    assert.equal(diag.dpiContext, 'DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2');
    assert.equal(diag.isAboveSlideShow, true, 'Z-Order 必須位於 PowerPoint screenClass 全螢幕放映視窗之上');

    // 按滅 DSK 2 的 TIE 轉為常駐角標 ➔ PVW 立即恢復顯示 DSK 2
    await deskCdp.eval(`document.querySelector('[data-dsk-channel-strip="dsk2"] [data-atem-cmd="tie"]').click()`);
    const dsk2RestoredInPvw = await waitForCondition(async () => {
      return await deskCdp.eval(`Boolean(document.querySelector('#pvwDskCanvas .dsk-overlay-item[data-dsk-channel="dsk2"]'))`);
    }, 5000);
    assert.equal(dsk2RestoredInPvw, true, '解除 DSK 2 TIE 轉為常駐後，PVW 必須立即恢復顯示 DSK 2');

    // WindowFromPoint 穿透測試：在投影螢幕正中央查詢滑鼠命中視窗，必須穿透透明疊加層直接命中底層 PowerPoint screenClass！
    const penCheckShot = path.join(tempRoot, 'ppt-penetration-check.png');
    const screenTruthUnderOverlay = await appServer.pptEngine.captureStage(penCheckShot);
    assert.equal(
      screenTruthUnderOverlay?.topCenterClass,
      'screenClass',
      'WS_EX_TRANSPARENT 穿透驗證：螢幕正中央 WindowFromPoint 必須穿透疊加層命中底層 PowerPoint screenClass'
    );

    // 6. 在 PGM 紅框直接拖曳微調字卡位置，驗證投影端即時同步且底層 PPT 未被誤觸翻頁
    const pgmCardBefore = await deskCdp.eval(`(() => {
      const el = document.querySelector('#pgmDskCanvas .dsk-overlay-item[data-dsk-channel="dsk1"]');
      const r = el.getBoundingClientRect();
      return {
        cx: Math.round(r.left + r.width / 2),
        cy: Math.round(r.top + r.height / 2),
        leftStyle: el.style.left,
        topStyle: el.style.top,
        pageBadge: document.getElementById('pgmPageBadge')?.textContent?.trim() || ''
      };
    })()`);

    await deskCdp.send('Input.dispatchMouseEvent', {
      type: 'mousePressed',
      x: pgmCardBefore.cx,
      y: pgmCardBefore.cy,
      button: 'left',
      clickCount: 1
    });
    await deskCdp.send('Input.dispatchMouseEvent', {
      type: 'mouseMoved',
      x: pgmCardBefore.cx + 35,
      y: pgmCardBefore.cy - 25,
      button: 'left'
    });
    await deskCdp.send('Input.dispatchMouseEvent', {
      type: 'mouseReleased',
      x: pgmCardBefore.cx + 35,
      y: pgmCardBefore.cy - 25,
      button: 'left',
      clickCount: 1
    });

    const pgmCardMoved = await waitForCondition(async () => {
      return await deskCdp.eval(`(() => {
        const el = document.querySelector('#pgmDskCanvas .dsk-overlay-item[data-dsk-channel="dsk1"]');
        if (!el) return null;
        return el.style.left !== '${pgmCardBefore.leftStyle}'
          ? {
              leftStyle: el.style.left,
              topStyle: el.style.top,
              pageBadge: document.getElementById('pgmPageBadge')?.textContent?.trim() || ''
            }
          : null;
      })()`);
    }, 3000);
    assert.ok(pgmCardMoved, 'PGM 現場拖曳字卡必須即時改變位置');
    assert.equal(pgmCardMoved.pageBadge, pgmCardBefore.pageBadge, '拖曳 PGM 疊加字卡絕不可誤觸底層 PPT 翻頁');

    // 6.5 擴充測試：DSK 2 切換為「🖼️ 圖片 + Luma 去白」，DSK 1 切換為「📑 PPT 字幕本」並獨立翻頁，底層主簡報保持不動！
    await deskCdp.eval(`(() => {
      document.querySelector('#ovlKindSwitch [data-dsk-channel="dsk2"]').click();
      document.querySelector('#ovlSourceTypeSwitch [data-ovl-src="image"]').click();
      const sel = document.getElementById('ovlImageSelect');
      const opt = Array.from(sel.options).find((o) => o.value.includes('badge_white_bg.png'));
      if (opt) {
        sel.value = opt.value;
        sel.dispatchEvent(new Event('change', { bubbles: true }));
      }
      const fsChk = document.getElementById('chkOvlImgFullscreen');
      if (fsChk.checked) {
        fsChk.checked = false;
        fsChk.dispatchEvent(new Event('change', { bubbles: true }));
      }
      document.querySelector('#ovlKeyModeGroup [data-key-mode="luma-white"]').click();
    })()`);

    const dsk2ImgRendered = await waitForCondition(async () => {
      return await deskCdp.eval(`(() => {
        const item = document.querySelector('#pgmDskCanvas .dsk-overlay-item[data-dsk-channel="dsk2"]');
        const img = item?.querySelector('img.dsk-ovl-img');
        return Boolean(item && !item.classList.contains('is-fullscreen-key') && img && img.complete && img.naturalWidth > 0);
      })()`);
    }, 5000);
    assert.equal(dsk2ImgRendered, true, 'DSK 2 切換為圖片 Key (Luma 去白) 後必須於 PGM 即時渲染');

    // 6.6 雙端比例與邊界夾持實機對撞：將 DSK 2 移至左下角邊緣 (xNorm=0.08, yNorm=0.82, scale=1.0)，對比主控台監看框與 WPF 大螢幕幾何誤差
    await deskCdp.eval(`(() => {
      return fetch('/api/action', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'OVERLAY_UPDATE_TRANSFORM',
          payload: { slot: 'pgm', id: 'dsk2', xNorm: 0.08, yNorm: 0.82, scale: 1.0, disableSnap: true, exitFullscreen: true }
        })
      }).then((r) => r.ok);
    })()`);

    const parityCheck = await waitForCondition(async () => {
      const monMetrics = await deskCdp.eval(`(() => {
        const canvas = document.getElementById('pgmDskCanvas');
        const item = document.querySelector('#pgmDskCanvas .dsk-overlay-item[data-dsk-channel="dsk2"]');
        const img = item?.querySelector('img.dsk-ovl-img');
        if (!canvas || !item || item.classList.contains('is-fullscreen-key') || !img || !img.complete || img.naturalWidth <= 0) return null;
        const cr = canvas.getBoundingClientRect();
        const ir = img.getBoundingClientRect();
        if (cr.width <= 10 || cr.height <= 10 || ir.width <= 1) return null;
        return {
          canvasWidth: cr.width,
          imgWidth: ir.width,
          leftNorm: (ir.left - cr.left) / cr.width,
          topNorm: (ir.top - cr.top) / cr.height,
          widthNorm: ir.width / cr.width,
          heightNorm: ir.height / cr.height
        };
      })()`);
      const diag = await appServer.overlayEngine.getDiagnostics();
      const wpfItem = Array.isArray(diag?.renderedItems)
        ? diag.renderedItems.find((x) => x.channel === 'dsk2')
        : null;
      if (!monMetrics || !wpfItem) return null;
      if (monMetrics.leftNorm > 0.02 || wpfItem.leftNorm > 0.02) return null;
      if (monMetrics.topNorm < 0.3 || wpfItem.topNorm < 0.3) return null;
      return { monMetrics, wpfItem };
    }, 6000);

    if (!parityCheck) {
      const monDbg = await deskCdp.eval(`(() => {
        const canvas = document.getElementById('pgmDskCanvas');
        const item = document.querySelector('#pgmDskCanvas .dsk-overlay-item[data-dsk-channel="dsk2"]');
        const img = item?.querySelector('img.dsk-ovl-img');
        if (!canvas || !item || !img) return { hasCanvas: !!canvas, hasItem: !!item, hasImg: !!img };
        const cr = canvas.getBoundingClientRect();
        const ir = img.getBoundingClientRect();
        return {
          cls: item.className,
          complete: img.complete,
          naturalWidth: img.naturalWidth,
          cr: { left: cr.left, top: cr.top, width: cr.width, height: cr.height },
          ir: { left: ir.left, top: ir.top, width: ir.width, height: ir.height },
          leftNorm: (ir.left - cr.left) / cr.width,
          topNorm: (ir.top - cr.top) / cr.height
        };
      })()`);
      const diagDbg = await appServer.overlayEngine.getDiagnostics();
      console.log('FAIL_DUMP_551', JSON.stringify({ monDbg, diagDbg, dsk2: appServer.stateMachine.getState().dskChannels.dsk2 }));
    }
    assert.ok(parityCheck, 'DSK 2 定位左下角後，監看框與 WPF 大螢幕均須產生合法渲染幾何');
    assert.ok(
      parityCheck.monMetrics.imgWidth < parityCheck.monMetrics.canvasWidth * 0.5,
      `監看框圖卡絕不可原圖爆框 (imgWidth=${parityCheck.monMetrics.imgWidth}, canvasWidth=${parityCheck.monMetrics.canvasWidth})`
    );
    assert.ok(
      Math.abs(parityCheck.monMetrics.widthNorm - parityCheck.wpfItem.widthNorm) < 0.015,
      `雙端圖卡寬度比例必須對齊: mon=${parityCheck.monMetrics.widthNorm}, wpf=${parityCheck.wpfItem.widthNorm}`
    );
    assert.ok(
      Math.abs(parityCheck.monMetrics.heightNorm - parityCheck.wpfItem.heightNorm) < 0.015,
      `雙端圖卡高度比例必須對齊: mon=${parityCheck.monMetrics.heightNorm}, wpf=${parityCheck.wpfItem.heightNorm}`
    );
    assert.ok(
      Math.abs(parityCheck.monMetrics.leftNorm - parityCheck.wpfItem.leftNorm) < 0.015,
      `雙端圖卡 X 夾持位置必須對齊: mon=${parityCheck.monMetrics.leftNorm}, wpf=${parityCheck.wpfItem.leftNorm}`
    );
    assert.ok(
      Math.abs(parityCheck.monMetrics.topNorm - parityCheck.wpfItem.topNorm) < 0.015,
      `雙端圖卡 Y 位置必須對齊: mon=${parityCheck.monMetrics.topNorm}, wpf=${parityCheck.wpfItem.topNorm}`
    );

    await deskCdp.eval(`(() => {
      document.querySelector('#ovlKindSwitch [data-dsk-channel="dsk1"]').click();
      document.querySelector('#ovlSourceTypeSwitch [data-ovl-src="ppt-key"]').click();
      const sel = document.getElementById('ovlPptDeckSelect');
      const opt = Array.from(sel.options).find((o) => o.value.includes('02_互動提問與公告簡報'));
      if (opt) {
        sel.value = opt.value;
        sel.dispatchEvent(new Event('change', { bubbles: true }));
      }
    })()`);

    const dsk1PptRendered = await waitForCondition(async () => {
      return await deskCdp.eval(`(() => {
        const img = document.querySelector('#pgmDskCanvas .dsk-overlay-item[data-dsk-channel="dsk1"] img.dsk-ovl-img');
        const stepBtn = document.querySelector('[data-dsk-channel-strip="dsk1"] [data-ppt-step="1"]');
        return Boolean(img && img.complete && img.naturalWidth > 0 && stepBtn);
      })()`);
    }, 15000);
    assert.equal(dsk1PptRendered, true, 'DSK 1 切換為 PPT 字幕本後必須自動抽取透明圖層並於 PGM 渲染');

    // 點擊 DSK 1 獨立下一頁，驗證翻到 2/N 且底層 PGM 主簡報仍留在第 1 頁
    await deskCdp.eval(`document.querySelector('[data-dsk-channel-strip="dsk1"] [data-ppt-step="1"]').click()`);
    const pptSteppedOk = await waitForCondition(async () => {
      return await deskCdp.eval(`(() => {
        const tag = document.querySelector('[data-dsk-channel-strip="dsk1"] .atem-ppt-page-tag')?.textContent?.trim() || '';
        const mainPage = document.getElementById('pgmPageBadge')?.textContent?.trim() || '';
        return tag.startsWith('2/') && mainPage.startsWith('1 /');
      })()`);
    }, 4000);
    assert.equal(pptSteppedOk, true, 'DSK 1 字幕本獨立翻至第 2 頁時，底層主簡報必須仍穩穩留在第 1 頁');

    await new Promise((r) => setTimeout(r, 450));

    // 7. 雙實體截圖存證 (主控台 + 投影螢幕合成畫面)
    const artifactsDir = path.join(projectRoot, 'artifacts');
    fs.mkdirSync(artifactsDir, { recursive: true });
    const deskShot = await deskCdp.send('Page.captureScreenshot', { format: 'png' });
    const deskShotPath = path.join(artifactsDir, 'e2e-dsk-overlay-desk.png');
    fs.writeFileSync(deskShotPath, Buffer.from(deskShot.data, 'base64'));
    assert.ok(fs.statSync(deskShotPath).size > 10000);

    const stageShotPath = path.join(artifactsDir, 'e2e-dsk-overlay-stage.png');
    const stageCap = await appServer.overlayEngine.captureCompositeScreen(stageShotPath);
    assert.equal(stageCap.ok, true, `投影螢幕合成截圖必須成功 (${JSON.stringify(stageCap)})`);
    assert.ok(stageCap.overlayPixels > 20, `投影合成畫面必須包含非透明疊加像素 (overlayPixels=${stageCap.overlayPixels})`);
    assert.ok(fs.statSync(stageShotPath).size > 10000);

    // 7.5 實機 CUT 零閃爍閉環驗證：解除 CLK TIE 保持常駐，將第 2 份 PPT 載入 PVW 並執行雙 PPT CUT_SWAP
    await deskCdp.eval(`(() => {
      const clkTie = document.querySelector('[data-dsk-channel-strip="clk"] [data-atem-cmd="tie"]');
      if (clkTie && clkTie.classList.contains('active')) clkTie.click();
    })()`);
    await waitForCondition(async () => {
      return appServer.stateMachine.getState().dskChannels?.clk?.tie === false;
    }, 3000);

    await appServer.handleAction(DECK_ACTIONS.LOAD_PVW, { deckId: '02_互動提問與公告簡報' });
    await waitForCondition(async () => {
      return appServer.stateMachine.getState().pvw?.deckId === '02_互動提問與公告簡報';
    }, 8000);

    const observerArmed = await deskCdp.eval(`(() => {
      const layer = document.querySelector('#pgmDskCanvas .dsk-items-layer');
      const clkNode = document.querySelector('#pgmDskCanvas .dsk-overlay-item.is-clock');
      if (!layer || !clkNode) return false;
      window.__clkNodeRef = clkNode;
      window.__clkRemovedCount = 0;
      window.__clkObserver = new MutationObserver((mutations) => {
        for (const m of mutations) {
          for (const node of m.removedNodes) {
            if (node === window.__clkNodeRef || (node.classList && node.classList.contains('is-clock'))) {
              window.__clkRemovedCount += 1;
            }
          }
        }
      });
      window.__clkObserver.observe(layer, { childList: true });
      return true;
    })()`);
    assert.equal(observerArmed, true, '必須成功在 PGM 監看畫布掛載時鐘 DOM 保活偵測器');

    await appServer.handleAction(DECK_ACTIONS.CUT_SWAP, {});
    const diagAfterCut = await appServer.overlayEngine.getDiagnostics();
    assert.equal(diagAfterCut?.ok, true, 'CUT_SWAP 後 WPF 診斷必須成功');
    assert.equal(diagAfterCut?.isVisible, true, 'CUT_SWAP 後大螢幕時鐘疊加必須保持可見');
    assert.equal(diagAfterCut?.hasTopmost, true, 'CUT_SWAP 後大螢幕疊加必須維持 WS_EX_TOPMOST');
    assert.equal(diagAfterCut?.isAboveSlideShow, true, 'CUT_SWAP 完成瞬間大螢幕疊加必須位於新 PowerPoint screenClass 之上（零被蓋閃爍）');

    await new Promise((r) => setTimeout(r, 350));
    const clkPreserveRes = await deskCdp.eval(`(() => {
      try { window.__clkObserver?.disconnect(); } catch {}
      return {
        isConnected: Boolean(window.__clkNodeRef && window.__clkNodeRef.isConnected),
        removedCount: Number(window.__clkRemovedCount || 0)
      };
    })()`);
    assert.equal(clkPreserveRes.isConnected, true, 'CUT_SWAP 後主控台 PGM 時鐘 DOM 必須維持原節點存活');
    assert.equal(clkPreserveRes.removedCount, 0, 'CUT_SWAP 後主控台 PGM 時鐘 DOM 絕不可被砍掉重建 (removedCount=0)');

    const cutClockShotPath = path.join(artifactsDir, 'e2e-cut-clock-stage.png');
    const cutClockCap = await appServer.overlayEngine.captureCompositeScreen(cutClockShotPath);
    assert.equal(cutClockCap.ok, true, 'CUT 後時間日期疊加合成截圖必須成功');

    // 8. 點擊 ATEM 控台 [全滅] ➔ 來回閉環恢復原狀
    await deskCdp.eval(`document.getElementById('btnOvlClearAll').click()`);
    const clearedOk = await waitForCondition(async () => {
      const domEmpty = await deskCdp.eval(`document.querySelectorAll('#pgmDskCanvas .dsk-overlay-item').length === 0 && document.querySelectorAll('#pvwDskCanvas .dsk-overlay-item').length === 0`);
      const d = await appServer.overlayEngine.getDiagnostics();
      return domEmpty && d && d.ok && d.isVisible === false && d.visibleCount === 0;
    }, 5000);
    assert.equal(clearedOk, true, '點擊全滅後必須清空 PGM/PVW 畫布並隱藏 WPF 穿透視窗');
  } finally {
    if (deskCdp) deskCdp.close();
    try { browserProc.kill(); } catch { }
    await appServer.close();
    try { fs.rmSync(userDataDir, { recursive: true, force: true }); } catch { }
    try { fs.rmSync(tempRoot, { recursive: true, force: true }); } catch { }
  }
});