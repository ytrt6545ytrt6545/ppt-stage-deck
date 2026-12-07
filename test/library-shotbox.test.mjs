// ============================================================================
// 🧪 Test Suite: 跨場次永久常用素材池 (Library Pool) ＆ 左下 6 宮格快捷盤 (Shotbox)
// ============================================================================

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';
import {
  SHOTBOX_VISUAL_PAD_ORDER,
  resolvePadShortcutFromKeyEvent,
  resolveShotboxPadAction,
  computeShotboxPadStatus,
  normalizeShotboxConfig,
  assignShotboxPad,
  setShotboxTriggerMode,
  filterLibraryItems,
  findPptDeckAcrossPools,
  resolveActivePptForDock,
  shouldAutoPushLibraryItemToFlow,
  findMatchingLibraryItemForFlow
} from '../src/core/shotbox-pool-logic.mjs';
import { createPptStageServer } from '../server.mjs';
import { DECK_ACTIONS } from '../src/core/deck-state-machine.mjs';

function makeTempWorkspace() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'stagedeck-lib-test-'));
  return {
    root,
    slidesDir: path.join(root, 'slides'),
    videosDir: path.join(root, 'videos'),
    previewsDir: path.join(root, 'previews'),
    imagesDir: path.join(root, 'images'),
    audiosDir: path.join(root, 'audios'),
    recordingsDir: path.join(root, 'recordings'),
    textsDir: path.join(root, 'texts'),
    libraryDir: path.join(root, 'media-pool'),
    keyVisualDir: path.join(root, 'key-visual'),
    webCuesPath: path.join(root, 'web-cues', 'cues.json'),
    amrtfCuesPath: path.join(root, 'amrtf-cues', 'cues.json'),
    overlayCuesPath: path.join(root, 'overlay-cues', 'cues.json'),
    logsDir: path.join(root, 'logs')
  };
}

test('[Shotbox-1] 九宮格方位 (上排 4·5·6 / 下排 1·2·3) 與雙數字區 Ctrl/Alt+1~6 快捷鍵解析', () => {
  // 驗證視覺 2 列 × 3 欄順序：第 1 列為 4,5,6；最底列為 1,2,3
  assert.deepEqual([...SHOTBOX_VISUAL_PAD_ORDER], [4, 5, 6, 1, 2, 3]);

  // 主鍵盤 Ctrl+1 ~ Ctrl+6
  assert.equal(resolvePadShortcutFromKeyEvent({ ctrlKey: true, code: 'Digit1', key: '1' }), 1);
  assert.equal(resolvePadShortcutFromKeyEvent({ ctrlKey: true, code: 'Digit6', key: '6' }), 6);

  // 九宮格數字鍵盤 Ctrl+Numpad1 ~ Ctrl+Numpad6
  assert.equal(resolvePadShortcutFromKeyEvent({ ctrlKey: true, code: 'Numpad3', key: '3' }), 3);
  assert.equal(resolvePadShortcutFromKeyEvent({ ctrlKey: true, code: 'Numpad4', key: '4' }), 4);

  // 防瀏覽器搶鍵備援 Alt+1 ~ Alt+6
  assert.equal(resolvePadShortcutFromKeyEvent({ altKey: true, code: 'Digit2', key: '2' }), 2);

  // 非法組合鍵或超出 1~6 範圍不誤觸
  assert.equal(resolvePadShortcutFromKeyEvent({ ctrlKey: false, altKey: false, code: 'Digit1', key: '1' }), null);
  assert.equal(resolvePadShortcutFromKeyEvent({ ctrlKey: true, shiftKey: true, code: 'Digit1', key: '1' }), null);
  assert.equal(resolvePadShortcutFromKeyEvent({ ctrlKey: true, code: 'Digit7', key: '7' }), null);
});

test('[Shotbox-2] 觸發模式切換 (選項 C) ＆ 純音檔強制走背景放音不蓋掉大螢幕鐵律', () => {
  const libItems = [
    { id: 'lib_img_rest', type: 'image', title: '中場休息', url: '/media-pool/images/rest.png' },
    { id: 'lib_aud_bgm', type: 'audio', title: '暖場音樂', url: '/media-pool/audios/bgm.mp3' }
  ];

  let cfg = normalizeShotboxConfig(null);
  cfg = assignShotboxPad(cfg, 1, 'lib_img_rest');
  cfg = assignShotboxPad(cfg, 2, 'lib_aud_bgm');

  // 預設模式 pvw：圖片送 PVW，但音檔固定走 PURE_AUDIO_TOGGLE
  const imgPvwAct = resolveShotboxPadAction({ padId: 1, shotboxConfig: cfg, libraryItems: libItems });
  assert.equal(imgPvwAct.action, 'TRIGGER_PVW');

  const audAct1 = resolveShotboxPadAction({
    padId: 2,
    shotboxConfig: cfg,
    libraryItems: libItems,
    purePlayingAudioId: null,
    isBgAudioPaused: true
  });
  assert.equal(audAct1.action, 'PURE_AUDIO_TOGGLE');
  assert.equal(audAct1.isStopping, false);

  // 切換至直上 PGM 模式：圖片變為 TRIGGER_PGM，但音檔依然固定走 PURE_AUDIO_TOGGLE！
  cfg = setShotboxTriggerMode(cfg, 'pgm');
  const imgPgmAct = resolveShotboxPadAction({ padId: 1, shotboxConfig: cfg, libraryItems: libItems });
  assert.equal(imgPgmAct.action, 'TRIGGER_PGM');

  const audAct2 = resolveShotboxPadAction({
    padId: 2,
    shotboxConfig: cfg,
    libraryItems: libItems,
    purePlayingAudioId: 'lib_aud_bgm',
    isBgAudioPaused: false
  });
  assert.equal(audAct2.action, 'PURE_AUDIO_TOGGLE');
  assert.equal(audAct2.isStopping, true);

  // 驗證燈號計算
  assert.equal(
    computeShotboxPadStatus({
      item: libItems[1],
      state: { outputMode: 'ppt', pgm: { deckId: 'deck-1' } },
      purePlayingAudioId: 'lib_aud_bgm',
      isBgAudioPaused: false
    }),
    'bg-audio-on'
  );
  assert.equal(filterLibraryItems(libItems, 'audio', '').length, 1);
});

test('[Shotbox-3] 永久素材池上傳、文字卡與手抄稿封裝、推送今日流程，且退出系統 (/api/shutdown) 絕不清除母本與配鍵', async () => {
  const ws = makeTempWorkspace();
  let srv = await createPptStageServer({
    port: 0,
    mockPpt: true,
    ...ws
  });

  try {
    const baseUrl = `http://127.0.0.1:${srv.port}`;

    // 1. 模擬上傳圖片進素材池並直接綁定至方塊 #1 (Ctrl+1)
    const pngBytes = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
      'base64'
    );
    const upImgRes = await fetch(`${baseUrl}/api/library/upload?filename=${encodeURIComponent('休息卡.png')}&bindPad=1`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream' },
      body: pngBytes
    });
    const upImgData = await upImgRes.json();
    assert.equal(upImgData.ok, true);
    assert.equal(upImgData.libraryId, 'lib_img_休息卡');
    assert.equal(upImgData.state.shotbox.pads['1'].libraryId, 'lib_img_休息卡');
    assert.equal(upImgData.state.imagePool.length, 0, '放入素材池的檔案不應自動塞滿今日流程隊列');

    // 2. 將「文字速投卡」與「大慈恩手抄稿講次（含深淺色與 A-B 區間）」存入素材池並綁定方塊 #4
    const impTextRes = await fetch(`${baseUrl}/api/library/import-item`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        type: 'text',
        payload: {
          title: '常用迴向偈',
          text: '願以此功德，普及於一切。',
          fontSize: 64,
          theme: 'warm'
        },
        bindPad: 4
      })
    });
    const impTextData = await impTextRes.json();
    assert.equal(impTextData.ok, true);
    assert.ok(impTextData.libraryId.startsWith('lib_txt_'));
    assert.equal(impTextData.state.shotbox.pads['4'].libraryId, impTextData.libraryId);

    const impAmrtfRes = await fetch(`${baseUrl}/api/library/import-item`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        type: 'amrtf',
        payload: {
          id: 'ggl-0522',
          seriesId: 'ggl',
          seriesLabel: '真如老師｜廣海明月',
          lessonInput: '0522',
          engineType: 'youtube',
          title: '廣海明月 0522 講',
          url: 'https://www.amrtf.org/zh-hant/clear-moonlight-great-ocean-0522/',
          prefs: {
            theme: 'warm',
            fontScale: 1.25,
            interval: { enabled: true, start: 30, end: 120, loop: false }
          }
        },
        bindPad: 5
      })
    });
    const impAmrtfData = await impAmrtfRes.json();
    assert.equal(impAmrtfData.ok, true);
    assert.equal(impAmrtfData.state.libraryPool.length, 3);

    // 3. 直接從素材池把「休息卡.png」推上 PGM 播出（不污染今日流程），再測試拉入今日流程隊列
    await srv.handleAction(DECK_ACTIONS.PLAY_MEDIA_PGM, { mediaId: 'lib_img_休息卡', type: 'image' });
    assert.equal(srv.stateMachine.getState().outputMode, 'image');
    assert.equal(srv.stateMachine.getState().activeMedia.url, `/media-pool/images/${encodeURIComponent('休息卡.png')}`);

    const pushRes = await fetch(`${baseUrl}/api/library/push-to-flow`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ libraryId: 'lib_img_休息卡' })
    });
    const pushData = await pushRes.json();
    assert.equal(pushData.ok, true);
    assert.equal(pushData.flowKey, 'image:休息卡');
    assert.equal(pushData.state.imagePool.length, 1, '拉入流程後今日流程隊列應出現副本');

    // 4. 切換 6 宮格觸發模式為 pgm 並觸發正常退場 (/api/shutdown?noExit=1)
    await srv.handleAction(DECK_ACTIONS.SET_SHOTBOX_MODE, { mode: 'pgm' });
    const shutRes = await fetch(`${baseUrl}/api/shutdown?noExit=1`, { method: 'POST' });
    const shutData = await shutRes.json();
    assert.equal(shutData.purged, true);
    srv = null;

    // 驗證今日流程目錄已被清空，但永久素材池母本 100% 保留！
    assert.equal(fs.readdirSync(ws.imagesDir).length, 0, '當日流程圖片應於退場時清空');
    assert.equal(fs.existsSync(path.join(ws.libraryDir, 'images', '休息卡.png')), true, '素材池母本絕不可被清除');

    // 5. 重啟伺服器：驗證素材池 3 筆母本、6 宮格綁定與直上 PGM 模式 100% 自動復原！
    srv = await createPptStageServer({
      port: 0,
      mockPpt: true,
      ...ws
    });
    const rebootState = srv.stateMachine.getState();
    assert.equal(rebootState.libraryPool.length, 3);
    assert.equal(rebootState.shotbox.triggerMode, 'pgm');
    assert.equal(rebootState.shotbox.pads['1'].libraryId, 'lib_img_休息卡');
    assert.equal(rebootState.shotbox.pads['4'].libraryId, impTextData.libraryId);
    assert.equal(rebootState.shotbox.pads['5'].libraryId, impAmrtfData.libraryId);

    // 6. 測試 /media-pool/ 路徑穿越與 HTTP 206 416 防禦
    const upVidRes = await fetch(`${baseUrl.replace(/:\d+$/, `:${srv.port}`)}/api/library/upload?filename=clip.mp4`, {
      method: 'POST',
      body: Buffer.alloc(1024, 0x41)
    });
    assert.equal((await upVidRes.json()).ok, true);

    const range416 = await fetch(`http://127.0.0.1:${srv.port}/media-pool/videos/clip.mp4`, {
      headers: { Range: 'bytes=800-100' }
    });
    assert.equal(range416.status, 416);
    await range416.arrayBuffer();

    const range206 = await fetch(`http://127.0.0.1:${srv.port}/media-pool/videos/clip.mp4`, {
      headers: { Range: 'bytes=0-127' }
    });
    assert.equal(range206.status, 206);
    const buf206 = await range206.arrayBuffer();
    assert.equal(buf206.byteLength, 128);
  } finally {
    if (srv) await srv.close();
    fs.rmSync(ws.root, { recursive: true, force: true });
  }
});

test('[Shotbox-5] 從素材池叫出的 PPT (lib_ppt_*) 載入「📑 PPT 快選改字」分頁與編輯/熱重載雙池打通', async () => {
  // 1. 0-DOM 雙池解析：pptPool 為空、簡報僅存在於 libraryPool 時，PVW/PGM 均能正確解析簡報與 /media-pool/previews/ 縮圖
  const mockState = {
    pptPool: [],
    libraryPool: [
      {
        id: 'lib_ppt_2611一般八屆 課表',
        type: 'ppt',
        rawDeckId: '2611一般八屆 課表',
        fileName: '2611一般八屆 課表.pptx',
        title: '2611一般八屆 課表',
        slideCount: 27,
        slides: [],
        isLibraryItem: true
      }
    ],
    pvw: {
      deckId: 'lib_ppt_2611一般八屆 課表',
      currentSlide: 1,
      totalSlides: 27
    },
    pgm: {
      deckId: null,
      type: 'empty'
    }
  };

  assert.equal(findPptDeckAcrossPools(mockState, 'lib_ppt_2611一般八屆 課表')?.title, '2611一般八屆 課表');

  // 即使 preferredSlot 為 pgm（目前空槽），也會智慧回退至有載入素材池 PPT 的 pvw 槽位
  const resolved = resolveActivePptForDock(mockState, 'pgm');
  assert.equal(resolved.slot, 'pvw');
  assert.equal(resolved.deck?.id, 'lib_ppt_2611一般八屆 課表');
  assert.equal(resolved.totalSlides, 27);
  assert.equal(resolved.slides.length, 27);
  assert.equal(
    resolved.slides[0].previewUrl,
    `/media-pool/previews/${encodeURIComponent('2611一般八屆 課表')}/slide-1.png`
  );

  // 2. 靜態防呆審查：確保 public/app.js 已串接 resolveActivePptForDock，不再單獨硬查 state.pptPool
  const appJs = fs.readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
  assert.equal(appJs.includes('resolveActivePptForDock'), true, 'public/app.js 必須使用 resolveActivePptForDock 解析雙池 PPT');

  // 3. 後端 API 端到端驗證：素材池 PPT 送 PVW 後，讀取文字 / 寫回文字 / 開啟編輯 / 存檔熱重載均正確映射至 media-pool 目錄與 COM rawDeckId
  const ws = makeTempWorkspace();
  let srv = null;
  try {
    srv = await createPptStageServer({
      port: 0,
      mockPpt: true,
      ...ws
    });
    const baseUrl = `http://127.0.0.1:${srv.port}`;

    // 攔截觀察傳入 pptEngine 的實際參數
    const capturedCalls = [];
    const origOpenEdit = srv.pptEngine.openNativeEdit.bind(srv.pptEngine);
    srv.pptEngine.openNativeEdit = async (args) => {
      capturedCalls.push({ fn: 'openNativeEdit', args });
      return origOpenEdit(args);
    };
    const origSetText = srv.pptEngine.setSlideText.bind(srv.pptEngine);
    srv.pptEngine.setSlideText = async (args) => {
      capturedCalls.push({ fn: 'setSlideText', args });
      return origSetText(args);
    };
    const origReload = srv.pptEngine.reloadDeck.bind(srv.pptEngine);
    srv.pptEngine.reloadDeck = async (args) => {
      capturedCalls.push({ fn: 'reloadDeck', args });
      return {
        ok: true,
        deckId: args.deckId,
        meta: {
          deckId: args.deckId,
          fileName: '2611一般八屆 課表.pptx',
          slideCount: 9,
          slideClicks: Array(9).fill(0)
        }
      };
    };

    const upRes = await fetch(
      `${baseUrl}/api/library/upload?filename=${encodeURIComponent('2611一般八屆 課表.pptx')}`,
      { method: 'POST', body: Buffer.from('FAKE_PPTX_BYTES') }
    );
    const upData = await upRes.json();
    assert.equal(upData.ok, true);
    assert.equal(upData.libraryId, 'lib_ppt_2611一般八屆 課表');

    // 將素材池 PPT 送至 PVW
    const afterLoad = await srv.handleAction(DECK_ACTIONS.LOAD_PVW, { deckId: upData.libraryId });
    assert.equal(afterLoad.pvw.deckId, 'lib_ppt_2611一般八屆 課表');

    // (a) 讀取投影片文字：COM deckId 應脫去 lib_ppt_ 前綴
    const txtRes = await fetch(`${baseUrl}/api/ppt-slide-text`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ deckId: upData.libraryId, slide: 1 })
    });
    const txtData = await txtRes.json();
    assert.equal(txtData.ok, true);
    assert.equal(txtData.deckId, '2611一般八屆 課表');

    // (b) 開啟原生 PowerPoint 編輯：filePath 必須指向 media-pool/slides/
    const editRes = await fetch(`${baseUrl}/api/ppt-open-edit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ deckId: upData.libraryId, slide: 1 })
    });
    assert.equal((await editRes.json()).ok, true);
    const openCall = capturedCalls.find((c) => c.fn === 'openNativeEdit');
    assert.equal(openCall.args.deckId, '2611一般八屆 課表');
    assert.equal(openCall.args.filePath, path.join(ws.libraryDir, 'slides', '2611一般八屆 課表.pptx'));

    // (c) 寫回文字：previewsDir 必須指向 media-pool/previews
    const saveRes = await fetch(`${baseUrl}/api/ppt-save-text`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ deckId: upData.libraryId, slide: 1, shapeIndex: 1, text: '更新後課表標題' })
    });
    assert.equal((await saveRes.json()).ok, true);
    const saveCall = capturedCalls.find((c) => c.fn === 'setSlideText');
    assert.equal(saveCall.args.deckId, '2611一般八屆 課表');
    assert.equal(saveCall.args.previewsDir, path.join(ws.libraryDir, 'previews'));

    // (d) 存檔熱重載：更新 libraryPool 與當前 PVW 槽位頁數為 9 頁
    const reloadRes = await fetch(`${baseUrl}/api/ppt-reload-deck`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ deckId: upData.libraryId })
    });
    const reloadData = await reloadRes.json();
    assert.equal(reloadData.ok, true);
    const reloadCall = capturedCalls.find((c) => c.fn === 'reloadDeck');
    assert.equal(reloadCall.args.deckId, '2611一般八屆 課表');
    assert.equal(reloadCall.args.filePath, path.join(ws.libraryDir, 'slides', '2611一般八屆 課表.pptx'));
    assert.equal(reloadCall.args.previewsDir, path.join(ws.libraryDir, 'previews'));
    assert.equal(reloadData.state.pvw.totalSlides, 9, '熱重載後 PVW 槽位總頁數必須同步刷新為 9 頁');
  } finally {
    if (srv) await srv.close();
    fs.rmSync(ws.root, { recursive: true, force: true });
  }
});

test('[Shotbox-6] Live Reality 真機 CDP 驗證：素材池 PPT 送 PVW ➔ 載入「📑 PPT 快選改字」全頁真實縮圖 ➔ 點擊縮圖跳頁來回閉環與像素存證', async (t) => {
  const candidates = [
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe'
  ];
  const browser = candidates.find((p) => fs.existsSync(p)) || null;
  if (!browser) {
    t.skip('No Chromium browser installed');
    return;
  }

  const __dirname = path.dirname(fileURLToPath(import.meta.url));
  const projectRoot = path.resolve(__dirname, '..');
  const ws = makeTempWorkspace();

  // 準備素材池簡報與真實 PNG 縮圖（若本機有「2611一般八屆-課表」真實縮圖則直接複製，否則注入合法 PNG 位元組保底）
  const libSlidesDir = path.join(ws.libraryDir, 'slides');
  const libPrevDeckDir = path.join(ws.libraryDir, 'previews', '2611一般八屆-課表');
  fs.mkdirSync(libSlidesDir, { recursive: true });
  fs.mkdirSync(libPrevDeckDir, { recursive: true });
  fs.writeFileSync(path.join(libSlidesDir, '2611一般八屆-課表.pptm'), Buffer.from('PPTM_FIXTURE'));

  const realPreviewDir = path.join(projectRoot, 'assets', 'media-pool', 'previews', '2611一般八屆-課表');
  const fallbackPng = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAgAAAAECAIAAAA8r+mnAAAAEklEQVR42mP8z8AARIQB46gAAFeBAf9S7997AAAAAElFTkSuQmCC',
    'base64'
  );
  let totalFixtureSlides = 6;
  if (fs.existsSync(realPreviewDir)) {
    const pngs = fs.readdirSync(realPreviewDir).filter((f) => /^slide-\d+\.png$/i.test(f));
    if (pngs.length >= 2) {
      totalFixtureSlides = pngs.length;
      for (const f of pngs) {
        fs.copyFileSync(path.join(realPreviewDir, f), path.join(libPrevDeckDir, f));
      }
    }
  }
  if (!fs.existsSync(path.join(libPrevDeckDir, 'slide-1.png'))) {
    for (let i = 1; i <= totalFixtureSlides; i++) {
      fs.writeFileSync(path.join(libPrevDeckDir, `slide-${i}.png`), fallbackPng);
    }
  }

  let srv = null;
  let chromeProc = null;
  let cdpWs = null;

  const getFreePort = () => new Promise((resolve, reject) => {
    const s = net.createServer();
    s.unref();
    s.on('error', reject);
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
  });

  const waitFor = async (fn, timeoutMs = 10000) => {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      try {
        const val = await fn();
        if (val) return val;
      } catch { }
      await new Promise((r) => setTimeout(r, 120));
    }
    return null;
  };

  try {
    srv = await createPptStageServer({
      port: 0,
      mockPpt: true,
      ...ws
    });

    const cdpPort = await getFreePort();
    const profileDir = path.join(ws.root, 'chrome-profile');
    chromeProc = spawn(browser, [
      `--user-data-dir=${profileDir}`,
      `--remote-debugging-port=${cdpPort}`,
      '--headless=new',
      '--window-size=1440,920',
      '--no-first-run',
      '--no-default-browser-check',
      `http://127.0.0.1:${srv.port}/`
    ], { stdio: 'ignore', windowsHide: true });

    const pageTarget = await waitFor(async () => {
      const r = await fetch(`http://127.0.0.1:${cdpPort}/json/list`);
      const list = await r.json();
      return Array.isArray(list) ? list.find((x) => x.type === 'page' && x.webSocketDebuggerUrl) : null;
    }, 10000);
    assert.ok(pageTarget, '必須連上主控台 CDP 頁面');

    cdpWs = new WebSocket(pageTarget.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
      cdpWs.once('open', resolve);
      cdpWs.once('error', reject);
    });

    let seq = 0;
    const pending = new Map();
    cdpWs.on('message', (raw) => {
      const msg = JSON.parse(raw.toString());
      if (msg.id && pending.has(msg.id)) {
        const p = pending.get(msg.id);
        pending.delete(msg.id);
        if (msg.error) p.reject(new Error(msg.error.message));
        else p.resolve(msg.result);
      }
    });
    const cdpSend = (method, params = {}) => new Promise((resolve, reject) => {
      const id = ++seq;
      pending.set(id, { resolve, reject });
      cdpWs.send(JSON.stringify({ id, method, params }));
    });
    const cdpEval = async (expression) => {
      const res = await cdpSend('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
      return res?.result?.value;
    };
    const cdpClick = async (x, y) => {
      await cdpSend('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
      await cdpSend('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
    };

    await cdpSend('Page.enable');
    await cdpSend('Runtime.enable');

    // 1. 等待「🗂️ 素材池」渲染出「2611一般八屆 課表」簡報卡片，並真實點擊「預監」按鈕送入 PVW
    const libPvwBtn = await waitFor(async () => cdpEval(`(() => {
      const btn = document.querySelector('#libraryGridList .library-card .btn-lib-pvw');
      if (!btn) return null;
      const r = btn.getBoundingClientRect();
      return r.width > 0 && r.height > 0 ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : null;
    })()`), 10000);
    assert.ok(libPvwBtn, '素材池必須渲染出簡報卡片與「預監」按鈕');
    await cdpClick(libPvwBtn.x, libPvwBtn.y);

    // 1.5 方案 A 自動入列驗證：從素材池點擊「預監」後，左欄「流程隊列」必須自動加入並亮 PVW 綠燈，素材池卡片亦同步亮燈
    const autoFlowSynced = await waitFor(async () => cdpEval(`(() => {
      const flowItems = Array.from(document.querySelectorAll('#scheduleQueueList .pool-item'));
      const libCard = document.querySelector('#libraryGridList .library-card');
      const flowItem = flowItems.find((n) => n.dataset.flowKey === 'ppt:2611一般八屆-課表');
      if (!flowItem || !libCard) return null;
      if (!flowItem.classList.contains('active-pvw') || !libCard.classList.contains('is-pvw')) return null;
      return {
        flowCount: flowItems.length,
        flowTitle: flowItem.querySelector('.pool-item-name')?.textContent?.trim() || '',
        flowKey: flowItem.dataset.flowKey || ''
      };
    })()`), 6000);
    assert.ok(autoFlowSynced, '素材池 PPT 點擊「預監」後必須自動入列左欄流程隊列並亮起 PVW 綠燈');
    assert.equal(autoFlowSynced.flowCount, 1);
    assert.match(autoFlowSynced.flowTitle, /2611一般八屆/);

    // 重複再點一次素材池「預監」，驗證冪等防重複（流程隊列數量必須維持 1）
    await cdpClick(libPvwBtn.x, libPvwBtn.y);
    await new Promise((r) => setTimeout(r, 250));
    const flowCountAfterRepeat = await cdpEval(`document.querySelectorAll('#scheduleQueueList .pool-item').length`);
    assert.equal(flowCountAfterRepeat, 1, '重複點擊素材池預監絕不可產生重複流程項目');

    // 2. 真實點擊切換至「📑 PPT 快選改字」分頁
    const pptTabBtn = await waitFor(async () => cdpEval(`(() => {
      const btn = document.getElementById('dockTabBtnPpt');
      if (!btn || getComputedStyle(btn).display === 'none') return null;
      const r = btn.getBoundingClientRect();
      return r.width > 0 && r.height > 0 ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : null;
    })()`), 5000);
    assert.ok(pptTabBtn, '必須找到「📑 PPT 快選改字」分頁按鈕');
    await cdpClick(pptTabBtn.x, pptTabBtn.y);

    // 3. 驗證「📑 PPT 快選改字」已載入素材池簡報、全頁真實縮圖 naturalWidth > 0、零水平溢位
    const dockInitial = await waitFor(async () => cdpEval(`(() => {
      const nameEl = document.getElementById('pptDockActiveDeckName');
      const thumbs = Array.from(document.querySelectorAll('#pptSlideThumbStrip .ppt-thumb-item'));
      if (!nameEl || thumbs.length < 2) return null;
      const img1 = thumbs[0].querySelector('img');
      const img2 = thumbs[1].querySelector('img');
      if (!img1 || !img1.complete || img1.naturalWidth <= 0) return null;
      if (!img2 || !img2.complete || img2.naturalWidth <= 0) return null;
      const r1 = thumbs[0].getBoundingClientRect();
      const r2 = thumbs[1].getBoundingClientRect();
      return {
        deckLabel: nameEl.textContent.trim(),
        thumbCount: thumbs.length,
        thumb1Active: thumbs[0].classList.contains('active'),
        thumb2Active: thumbs[1].classList.contains('active'),
        thumb1Border: getComputedStyle(thumbs[0]).borderColor,
        thumb2Border: getComputedStyle(thumbs[1]).borderColor,
        img1NaturalWidth: img1.naturalWidth,
        thumb1Pt: { x: r1.left + r1.width / 2, y: r1.top + r1.height / 2 },
        thumb2Pt: { x: r2.left + r2.width / 2, y: r2.top + r2.height / 2 },
        overflowX: document.documentElement.scrollWidth > document.documentElement.clientWidth
      };
    })()`), 10000);

    assert.ok(dockInitial, '切換至「📑 PPT 快選改字」後必須渲染全頁縮圖且圖片真實載入 (naturalWidth > 0)');
    assert.match(dockInitial.deckLabel, /\[預覽 PVW\].*2611一般八屆.*\(第 1\/\d+ 頁\)/);
    assert.equal(dockInitial.thumbCount, totalFixtureSlides);
    assert.equal(dockInitial.thumb1Active, true);
    assert.equal(dockInitial.thumb2Active, false);
    assert.notEqual(dockInitial.thumb1Border, dockInitial.thumb2Border, '選中頁與未選中頁縮圖邊框色必須有顯著差異 (Δ ≠ 0)');
    assert.equal(dockInitial.overflowX, false, '主控台必須零水平溢位');

    // 4. 全核心路徑來回閉環：CDP 真實點擊第 2 張縮圖跳至第 2 頁 ➔ 擷取像素存證 ➔ 再點擊第 1 張縮圖跳回第 1 頁
    await cdpClick(dockInitial.thumb2Pt.x, dockInitial.thumb2Pt.y);

    const dockSlide2 = await waitFor(async () => cdpEval(`(() => {
      const nameEl = document.getElementById('pptDockActiveDeckName');
      const thumbs = Array.from(document.querySelectorAll('#pptSlideThumbStrip .ppt-thumb-item'));
      if (!nameEl || !thumbs[1] || !thumbs[1].classList.contains('active')) return null;
      return {
        deckLabel: nameEl.textContent.trim(),
        pvwPageBadge: document.getElementById('pvwPageBadge')?.textContent.trim() || '',
        thumb2Border: getComputedStyle(thumbs[1]).borderColor
      };
    })()`), 5000);
    assert.ok(dockSlide2, '點擊第 2 張縮圖後必須即時切換至第 2 頁');
    assert.match(dockSlide2.deckLabel, /\(第 2\/\d+ 頁\)/);
    assert.match(dockSlide2.pvwPageBadge, /^2\s*\/\s*\d+/);
    assert.equal(dockSlide2.thumb2Border, dockInitial.thumb1Border, '第 2 張縮圖必須取得選中態邊框色');

    // 擷取實體像素快照存證
    const shotRes = await cdpSend('Page.captureScreenshot', { format: 'png' });
    assert.ok(shotRes?.data, '必須成功擷取主控台 PNG 像素快照');
    const artifactsDir = path.join(projectRoot, 'artifacts');
    fs.mkdirSync(artifactsDir, { recursive: true });
    const shotPath = path.join(artifactsDir, 'e2e-library-ppt-dock.png');
    fs.writeFileSync(shotPath, Buffer.from(shotRes.data, 'base64'));
    assert.ok(fs.statSync(shotPath).size > 15000, '截圖像素體積必須非空白');

    // 點擊第 1 張縮圖恢復回第 1 頁（完整來回閉環）
    await cdpClick(dockInitial.thumb1Pt.x, dockInitial.thumb1Pt.y);
    const dockBackSlide1 = await waitFor(async () => cdpEval(`(() => {
      const thumbs = Array.from(document.querySelectorAll('#pptSlideThumbStrip .ppt-thumb-item'));
      return thumbs[0]?.classList.contains('active') ? true : null;
    })()`), 5000);
    assert.equal(dockBackSlide1, true, '點擊第 1 張縮圖必須順利跳回第 1 頁完成來回閉環');
  } finally {
    try { cdpWs?.close(); } catch { }
    try { chromeProc?.kill('SIGKILL'); } catch { }
    if (srv) await srv.close();
    try { fs.rmSync(ws.root, { recursive: true, force: true }); } catch { }
  }
});

test('[Shotbox-7] 方案 A 素材池自動入流程契約：主畫面六類自動入列、疊加與音訊不入列、冪等防覆寫與 Hardlink 零複製驗證', async () => {
  // 1. 0-DOM 類型判定驗證
  for (const t of ['ppt', 'video', 'image', 'amrtf', 'text', 'web']) {
    assert.equal(shouldAutoPushLibraryItemToFlow({ type: t }), true, `${t} 必須自動入流程`);
  }
  for (const t of ['overlay', 'audio']) {
    assert.equal(shouldAutoPushLibraryItemToFlow({ type: t }), false, `${t} 不應自動入流程`);
  }
  assert.equal(shouldAutoPushLibraryItemToFlow(null), false);

  // 2. 伺服器冪等性、防覆寫與影片硬連結驗證
  const ws = makeTempWorkspace();
  const libSlidesDir = path.join(ws.libraryDir, 'slides');
  const libPrevDir = path.join(ws.libraryDir, 'previews', 'deck_alpha');
  fs.mkdirSync(libSlidesDir, { recursive: true });
  fs.mkdirSync(libPrevDir, { recursive: true });
  fs.writeFileSync(path.join(libSlidesDir, 'deck_alpha.pptx'), Buffer.from('MASTER_PPTX_BYTES'));
  fs.writeFileSync(path.join(libPrevDir, 'slide-1.png'), Buffer.from('MASTER_SLIDE_PNG'));

  let srv = await createPptStageServer({ port: 0, mockPpt: true, ...ws });
  try {
    const baseUrl = `http://127.0.0.1:${srv.port}`;

    // 準備素材池：影片、圖片、文字卡、手抄稿、網頁
    const upVid = await fetch(`${baseUrl}/api/library/upload?filename=sample_clip.mp4`, {
      method: 'POST',
      body: Buffer.from('FAKE_MP4_STREAM_DATA')
    }).then((r) => r.json());
    assert.equal(upVid.ok, true);

    const upImg = await fetch(`${baseUrl}/api/library/upload?filename=rest_card.png`, {
      method: 'POST',
      body: Buffer.from('FAKE_PNG_BYTES')
    }).then((r) => r.json());
    assert.equal(upImg.ok, true);

    const impText = await fetch(`${baseUrl}/api/library/import-item`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        type: 'text',
        payload: { title: '課前誦經', text: '南無本師釋迦牟尼佛' }
      })
    }).then((r) => r.json());
    assert.equal(impText.ok, true);

    const impAmrtf = await fetch(`${baseUrl}/api/library/import-item`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        type: 'amrtf',
        payload: {
          seriesId: 'ggl',
          seriesLabel: '廣海明月',
          lessonInput: '0011',
          engineType: 'audio',
          title: '廣海明月 第11講',
          url: 'https://www.amrtf.org/zh-hant/clear-moonlight-great-ocean-0011/'
        }
      })
    }).then((r) => r.json());
    assert.equal(impAmrtf.ok, true);

    const impWeb = await fetch(`${baseUrl}/api/library/import-item`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        type: 'web',
        payload: {
          title: '廣論網站',
          originalUrl: 'https://lamrim.xyz/test-page'
        }
      })
    }).then((r) => r.json());
    assert.equal(impWeb.ok, true);

    const pushIds = [
      'lib_ppt_deck_alpha',
      upVid.libraryId,
      upImg.libraryId,
      impText.libraryId,
      impAmrtf.libraryId,
      impWeb.libraryId
    ];

    for (const libId of pushIds) {
      const first = await fetch(`${baseUrl}/api/library/push-to-flow`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ libraryId: libId })
      }).then((r) => r.json());
      assert.equal(first.ok, true);
      assert.equal(first.reused, false, `${libId} 初次入列 reused 應為 false`);
    }

    // 修改今日流程中 PPT 內容，模擬現場「快選改字」
    const runtimePptPath = path.join(ws.slidesDir, 'deck_alpha.pptx');
    const masterPptPath = path.join(libSlidesDir, 'deck_alpha.pptx');
    fs.writeFileSync(runtimePptPath, Buffer.from('EDITED_TODAY_PPTX_BYTES'));
    assert.equal(
      fs.readFileSync(masterPptPath, 'utf8'),
      'MASTER_PPTX_BYTES',
      '今日流程修改 PPT 絕不可影響素材池母本（嚴禁硬連結）'
    );

    // 驗證影片採硬連結（同 inode）
    const masterVidStat = fs.statSync(path.join(ws.libraryDir, 'videos', 'sample_clip.mp4'));
    const runtimeVidStat = fs.statSync(path.join(ws.videosDir, 'sample_clip.mp4'));
    assert.equal(masterVidStat.ino, runtimeVidStat.ino, '同磁碟下唯讀影片入列應使用 hardlink 共用 inode');

    // 全部再推一次，驗證冪等不重複、且不覆寫今日改字後之 PPT
    let lastState = null;
    for (const libId of pushIds) {
      const second = await fetch(`${baseUrl}/api/library/push-to-flow`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ libraryId: libId })
      }).then((r) => r.json());
      assert.equal(second.ok, true);
      assert.equal(second.reused, true, `${libId} 二次入列必須重用既有項目 (reused=true)`);
      lastState = second.state;
    }

    assert.equal(fs.readFileSync(runtimePptPath, 'utf8'), 'EDITED_TODAY_PPTX_BYTES', '二次點擊不得覆寫當日已編輯 PPT');
    assert.equal(lastState.pptPool.length, 1);
    assert.equal(lastState.videoPool.length, 1);
    assert.equal(lastState.imagePool.length, 1);
    assert.equal(lastState.textPool.length, 1);
    assert.equal(lastState.amrtfCuePool.length, 1);
    assert.equal(lastState.webCuePool.length, 1);
  } finally {
    if (srv) await srv.close();
    try { fs.rmSync(ws.root, { recursive: true, force: true }); } catch { }
  }
});

test('[Shotbox-8] 0-DOM 流程隊列與常用素材池智慧去重匹配 (PDF/Word/PPT/圖影/文字/手抄稿/網頁/疊加)', () => {
  const libItems = [
    { id: 'lib_img_lotus', type: 'image', fileName: 'lotus.png' },
    { id: 'lib_vid_opening', type: 'video', fileName: 'opening.mp4' },
    { id: 'lib_aud_bell', type: 'audio', fileName: 'bell.mp3' },
    { id: 'lib_ppt_main', type: 'ppt', rawDeckId: 'main', fileName: 'main.pptx' },
    { id: 'lib_pdf_guide', type: 'pdf', rawDeckId: 'pdf_guide', fileName: 'guide.pdf' },
    { id: 'lib_word_notes', type: 'word', rawDeckId: 'word_notes', fileName: 'notes.docx' },
    { id: 'lib_txt_chant_a1b2', type: 'text', title: '課前發願', textDeck: { rawText: '願消三障諸煩惱' } },
    { id: 'lib_amrtf_ggl_0011', type: 'amrtf', cueId: 'lib_amrtf_ggl_0011', seriesId: 'ggl', lessonInput: '0011', url: 'https://www.amrtf.org/zh-hant/0011/' },
    { id: 'lib_web_lamrim_1', type: 'web', cueId: 'lib_web_lamrim_1', originalUrl: 'https://lamrim.xyz/p1', playableUrl: 'https://lamrim.xyz/p1' },
    { id: 'lib_ovl_logo', type: 'overlay', title: '角標' }
  ];

  assert.equal(findMatchingLibraryItemForFlow({ libraryItems: libItems, type: 'image', id: 'lotus' })?.id, 'lib_img_lotus');
  assert.equal(findMatchingLibraryItemForFlow({ libraryItems: libItems, type: 'video', id: 'opening' })?.id, 'lib_vid_opening');
  assert.equal(findMatchingLibraryItemForFlow({ libraryItems: libItems, type: 'audio', id: 'bell' })?.id, 'lib_aud_bell');
  assert.equal(findMatchingLibraryItemForFlow({ libraryItems: libItems, type: 'ppt', id: 'main' })?.id, 'lib_ppt_main');
  assert.equal(findMatchingLibraryItemForFlow({ libraryItems: libItems, type: 'pdf', id: 'pdf_guide' })?.id, 'lib_pdf_guide');
  assert.equal(findMatchingLibraryItemForFlow({ libraryItems: libItems, type: 'word', id: 'word_notes' })?.id, 'lib_word_notes');
  assert.equal(findMatchingLibraryItemForFlow({ libraryItems: libItems, type: 'text', id: 'txt_chant_a1b2' })?.id, 'lib_txt_chant_a1b2');
  assert.equal(
    findMatchingLibraryItemForFlow({
      libraryItems: libItems,
      type: 'text',
      id: 'txt_random_99',
      flowItem: { title: '課前發願', rawText: '願消三障諸煩惱' }
    })?.id,
    'lib_txt_chant_a1b2'
  );
  assert.equal(
    findMatchingLibraryItemForFlow({
      libraryItems: libItems,
      type: 'amrtf',
      id: 'cue_999',
      flowItem: { url: 'https://www.amrtf.org/zh-hant/0011/' }
    })?.id,
    'lib_amrtf_ggl_0011'
  );
  assert.equal(
    findMatchingLibraryItemForFlow({
      libraryItems: libItems,
      type: 'web',
      id: 'web_999',
      flowItem: { originalUrl: 'https://lamrim.xyz/p1' }
    })?.id,
    'lib_web_lamrim_1'
  );
  assert.equal(
    findMatchingLibraryItemForFlow({
      libraryItems: libItems,
      type: 'overlay',
      id: 'ovl_999',
      flowItem: { sourceLibraryId: 'lib_ovl_logo' }
    })?.id,
    'lib_ovl_logo'
  );
  assert.equal(
    findMatchingLibraryItemForFlow({
      libraryItems: libItems,
      type: 'pdf',
      id: 'pdf_brand_new',
      flowItem: { fileName: 'brand_new.pdf' }
    }),
    null
  );
});

test('[Shotbox-9] Live CDP 真機驗證：流程隊列素材直接拖入 6 宮格快捷盤（智慧去重＋自動入池＋PDF縮圖與色標）', async (t) => {
  const candidates = [
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe'
  ];
  const browser = candidates.find((p) => fs.existsSync(p)) || null;
  if (!browser) {
    t.skip('No Chromium browser installed');
    return;
  }

  const __dirname = path.dirname(fileURLToPath(import.meta.url));
  const projectRoot = path.resolve(__dirname, '..');
  const ws = makeTempWorkspace();
  ws.docsDir = path.join(ws.root, 'docs');
  fs.mkdirSync(ws.docsDir, { recursive: true });
  fs.mkdirSync(path.join(ws.libraryDir, 'images'), { recursive: true });
  fs.mkdirSync(ws.imagesDir, { recursive: true });
  fs.mkdirSync(ws.textsDir, { recursive: true });

  const tinyPng = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAgAAAAECAIAAAA8r+mnAAAAEklEQVR42mP8z8AARIQB46gAAFeBAf9S7997AAAAAElFTkSuQmCC',
    'base64'
  );
  // 1) 素材池既有圖片 + 已推入流程（測試拖回快捷盤絕不產生雙胞胎）
  fs.writeFileSync(path.join(ws.libraryDir, 'images', 'existing_card.png'), tinyPng);
  fs.writeFileSync(path.join(ws.imagesDir, 'existing_card.png'), tinyPng);

  // 2) 全新僅在今日流程的 PDF（含縮圖）與文字卡
  fs.writeFileSync(path.join(ws.docsDir, 'handout_today.pdf'), Buffer.from('%PDF-1.4\n%EOF\n'));
  const pdfPrevDir = path.join(ws.previewsDir, 'pdf_handout_today');
  fs.mkdirSync(pdfPrevDir, { recursive: true });
  fs.writeFileSync(path.join(pdfPrevDir, 'slide-1.png'), tinyPng);
  fs.writeFileSync(path.join(pdfPrevDir, '_doc-meta.json'), JSON.stringify({
    pageCount: 2,
    pages: [{ width: 595.28, height: 841.89 }, { width: 595.28, height: 841.89 }]
  }));
  fs.writeFileSync(path.join(ws.textsDir, 'txt_new_cue.json'), JSON.stringify({
    id: 'txt_new_cue',
    title: '今日新發願文',
    rawText: '眾生無邊誓願度'
  }));

  let srv = null;
  let chromeProc = null;
  let cdpWs = null;

  const getFreePort = () => new Promise((resolve, reject) => {
    const s = net.createServer();
    s.unref();
    s.on('error', reject);
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
  });

  const waitFor = async (fn, timeoutMs = 10000) => {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      try {
        const val = await fn();
        if (val) return val;
      } catch { }
      await new Promise((r) => setTimeout(r, 120));
    }
    return null;
  };

  try {
    srv = await createPptStageServer({
      port: 0,
      mockPpt: true,
      ...ws
    });

    const cdpPort = await getFreePort();
    const profileDir = path.join(ws.root, 'chrome-profile');
    chromeProc = spawn(browser, [
      `--user-data-dir=${profileDir}`,
      `--remote-debugging-port=${cdpPort}`,
      '--headless=new',
      '--window-size=1440,920',
      '--no-first-run',
      '--no-default-browser-check',
      `http://127.0.0.1:${srv.port}/`
    ], { stdio: 'ignore', windowsHide: true });

    const pageTarget = await waitFor(async () => {
      const r = await fetch(`http://127.0.0.1:${cdpPort}/json/list`);
      const list = await r.json();
      return Array.isArray(list) ? list.find((x) => x.type === 'page' && x.webSocketDebuggerUrl) : null;
    }, 10000);
    assert.ok(pageTarget, '必須連上主控台 CDP 頁面');

    cdpWs = new WebSocket(pageTarget.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
      cdpWs.once('open', resolve);
      cdpWs.once('error', reject);
    });

    let seq = 0;
    const pending = new Map();
    cdpWs.on('message', (raw) => {
      const msg = JSON.parse(raw.toString());
      if (msg.id && pending.has(msg.id)) {
        const p = pending.get(msg.id);
        pending.delete(msg.id);
        if (msg.error) p.reject(new Error(msg.error.message));
        else p.resolve(msg.result);
      }
    });
    const cdpSend = (method, params = {}) => new Promise((resolve, reject) => {
      const id = ++seq;
      pending.set(id, { resolve, reject });
      cdpWs.send(JSON.stringify({ id, method, params }));
    });
    const cdpEval = async (expression) => {
      const res = await cdpSend('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
      return res?.result?.value;
    };

    await cdpSend('Page.enable');
    await cdpSend('Runtime.enable');

    const flowReady = await waitFor(async () => {
      return await cdpEval(`Boolean(
        document.querySelector('#scheduleQueueList .pool-item[data-flow-key="image:existing_card"]') &&
        document.querySelector('#scheduleQueueList .pool-item[data-flow-key="pdf:pdf_handout_today"]') &&
        document.querySelector('#scheduleQueueList .pool-item[data-flow-key="text:txt_new_cue"]') &&
        document.querySelector('#shotboxGrid .shotbox-pad[data-pad-id="1"]')
      )`);
    }, 8000);
    assert.equal(flowReady, true, '流程隊列 3 項測試素材與 6 宮格必須就緒');

    // A. 驗證流程卡片真實滑鼠拖放 dragstart 開放 copyMove，並拖入 Pad 1（應重用 lib_img_existing_card 不重複）
    const dragFlowItemToPad = async (flowKey, padId) => {
      const coords = await cdpEval(`(() => {
        const src = document.querySelector(${JSON.stringify(`#scheduleQueueList .pool-item[data-flow-key="${flowKey}"]`)});
        const pad = document.querySelector(${JSON.stringify(`#shotboxGrid .shotbox-pad[data-pad-id="${padId}"]`)});
        if (!src || !pad) return null;
        src.scrollIntoView({ block: 'center' });
        pad.scrollIntoView({ block: 'center' });
        const titleTarget = src.querySelector('.pool-item-title-wrap') || src;
        const sr = titleTarget.getBoundingClientRect();
        const pr = pad.getBoundingClientRect();
        window.__dragProbe = null;
        src.addEventListener('dragstart', (e) => {
          window.__dragProbe = {
            effectAllowed: e.dataTransfer ? e.dataTransfer.effectAllowed : '',
            customFlowKey: e.dataTransfer ? e.dataTransfer.getData('application/x-stagedeck-flow') : ''
          };
        }, { once: true });
        return {
          sx: Math.round(sr.left + sr.width / 2),
          sy: Math.round(sr.top + sr.height / 2),
          px: Math.round(pr.left + pr.width / 2),
          py: Math.round(pr.top + pr.height / 2)
        };
      })()`);
      assert.ok(coords, `必須找到來源 ${flowKey} 與目標快捷方塊 #${padId}`);
      await cdpSend('Input.dispatchMouseEvent', { type: 'mousePressed', x: coords.sx, y: coords.sy, button: 'left', clickCount: 1 });
      const steps = 12;
      for (let i = 1; i <= steps; i++) {
        const nx = Math.round(coords.sx + ((coords.px - coords.sx) * i) / steps);
        const ny = Math.round(coords.sy + ((coords.py - coords.sy) * i) / steps);
        await cdpSend('Input.dispatchMouseEvent', { type: 'mouseMoved', x: nx, y: ny, button: 'left' });
        await new Promise((r) => setTimeout(r, 15));
      }
      await cdpSend('Input.dispatchMouseEvent', { type: 'mouseMoved', x: coords.px + 2, y: coords.py + 2, button: 'left' });
      await new Promise((r) => setTimeout(r, 20));
      await cdpSend('Input.dispatchMouseEvent', { type: 'mouseReleased', x: coords.px + 2, y: coords.py + 2, button: 'left', clickCount: 1 });
      return await cdpEval(`window.__dragProbe`);
    };

    const dragInfo = await dragFlowItemToPad('image:existing_card', 1);
    assert.equal(dragInfo?.effectAllowed, 'copyMove', '流程卡片 dragstart 的 effectAllowed 必須為 copyMove');
    assert.equal(dragInfo?.customFlowKey, 'image:existing_card');

    const pad1Bound = await waitFor(async () => {
      const st = srv.stateMachine.getState();
      return st.shotbox?.pads?.[1]?.libraryId === 'lib_img_existing_card';
    }, 5000);
    assert.equal(pad1Bound, true, 'Pad 1 必須直接重用既有 lib_img_existing_card');
    assert.equal(
      srv.stateMachine.getState().libraryPool.filter((x) => x.type === 'image').length,
      1,
      '智慧去重：不可於素材池產生第 2 份重複圖片'
    );

    // B. 拖入全新僅在流程的 PDF 至 Pad 2，驗證自動入池、不移除原流程項目、縮圖與紅色 PDF 標籤
    await dragFlowItemToPad('pdf:pdf_handout_today', 2);

    const pad2Ok = await waitFor(async () => {
      return await cdpEval(`(() => {
        const p2 = document.querySelector('#shotboxGrid .shotbox-pad[data-pad-id="2"]');
        if (!p2 || p2.classList.contains('is-empty')) return false;
        const thumb = p2.querySelector('.shotbox-pad-bg-thumb');
        const badge = p2.querySelector('.is-doc-tone-pdf');
        const flowStillThere = Boolean(document.querySelector('#scheduleQueueList .pool-item[data-flow-key="pdf:pdf_handout_today"]'));
        return Boolean(thumb && badge && flowStillThere);
      })()`);
    }, 6000);
    assert.equal(pad2Ok, true, 'PDF 拖入 Pad 2 後必須顯示背景縮圖與紅色 PDF 標籤，且原流程卡片留在原位');

    // C. 拖入全新文字卡至 Pad 3
    await dragFlowItemToPad('text:txt_new_cue', 3);

    const pad3Ok = await waitFor(async () => {
      const st = srv.stateMachine.getState();
      return Boolean(st.shotbox?.pads?.[3]?.libraryId?.startsWith('lib_txt_'));
    }, 5000);
    assert.equal(pad3Ok, true, '流程文字卡拖入 Pad 3 必須自動存池並綁定');

    const overflowRes = await cdpEval(`({
      sw: document.documentElement.scrollWidth,
      cw: document.documentElement.clientWidth,
      flowCount: document.querySelectorAll('#scheduleQueueList .pool-item').length
    })`);
    assert.ok(overflowRes.sw <= overflowRes.cw, '主控台不可有水平溢位');
    assert.equal(overflowRes.flowCount, 3, '拖入快捷盤後，原流程隊列 3 個素材必須完整保留不消失');

    const artifactsDir = path.join(projectRoot, 'artifacts');
    fs.mkdirSync(artifactsDir, { recursive: true });
    const shot = await cdpSend('Page.captureScreenshot', { format: 'png' });
    const shotPath = path.join(artifactsDir, 'e2e-flow-drag-shotbox.png');
    fs.writeFileSync(shotPath, Buffer.from(shot.data, 'base64'));
    assert.ok(fs.statSync(shotPath).size > 10000);
  } finally {
    if (cdpWs) try { cdpWs.close(); } catch { }
    if (chromeProc) try { chromeProc.kill(); } catch { }
    if (srv) await srv.close();
    try { fs.rmSync(ws.root, { recursive: true, force: true }); } catch { }
  }
});
