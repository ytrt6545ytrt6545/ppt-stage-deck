import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  createMonitorMouseState,
  computeContainedContentNormalizedPoint,
  resolveMonitorMouseDecision,
  shouldHideMonitorCenterOverlay,
  buildMonitorMouseLockUiModel
} from '../src/core/monitor-mouse-logic.mjs';
import { DeckStateMachine, DECK_ACTIONS } from '../src/core/deck-state-machine.mjs';
import { createPptStageServer } from '../server.mjs';

test('MonitorMouseLogic: 4:3 pillarbox & 21:9 letterbox coordinate normalization and black-bar rejection', () => {
  // 1. 4:3 簡報 (1024x768) 放入 16:9 預覽框 (1600x900) -> 有效寬度 1200，左右各 200px 黑邊
  const leftBlackBar = computeContainedContentNormalizedPoint({
    clientX: 150,
    clientY: 450,
    boxLeft: 0,
    boxTop: 0,
    boxWidth: 1600,
    boxHeight: 900,
    contentWidth: 1024,
    contentHeight: 768
  });
  assert.equal(leftBlackBar.insideContent, false);
  assert.equal(leftBlackBar.normX, null);

  const exactSlideCenter = computeContainedContentNormalizedPoint({
    clientX: 800,
    clientY: 450,
    boxLeft: 0,
    boxTop: 0,
    boxWidth: 1600,
    boxHeight: 900,
    contentWidth: 1024,
    contentHeight: 768
  });
  assert.equal(exactSlideCenter.insideContent, true);
  assert.equal(exactSlideCenter.normX, 0.5);
  assert.equal(exactSlideCenter.normY, 0.5);

  const exactSlideLeftEdge = computeContainedContentNormalizedPoint({
    clientX: 200,
    clientY: 225,
    boxLeft: 0,
    boxTop: 0,
    boxWidth: 1600,
    boxHeight: 900,
    contentWidth: 1024,
    contentHeight: 768
  });
  assert.equal(exactSlideLeftEdge.insideContent, true);
  assert.equal(exactSlideLeftEdge.normX, 0);
  assert.equal(exactSlideLeftEdge.normY, 0.25);

  // 2. 21:9 寬畫面 (2100x900) 放入 16:9 預覽框 (1600x900) -> 上下黑邊拒絕點擊
  const topLetterbox = computeContainedContentNormalizedPoint({
    clientX: 800,
    clientY: 40,
    boxLeft: 0,
    boxTop: 0,
    boxWidth: 1600,
    boxHeight: 900,
    contentWidth: 2100,
    contentHeight: 900
  });
  assert.equal(topLetterbox.insideContent, false);
});

test('MonitorMouseLogic & DeckStateMachine: PGM default lock, CUT auto-relock, PPT wheel block & MP4 video click block', () => {
  const sm = new DeckStateMachine({
    pptPool: [
      { id: 'deckA', fileName: 'deckA.pptx', title: '簡報 A', slideCount: 5, slides: [] },
      { id: 'deckB', fileName: 'deckB.pptx', title: '簡報 B', slideCount: 4, slides: [] }
    ],
    videoPool: [{ id: 'vid1', fileName: 'intro.mp4', title: '開場影片', sizeMB: 12 }]
  });

  // 預設：PVW 互動開啟、PGM 互動上鎖
  const s0 = sm.getState();
  assert.equal(s0.monitorMouse.pvwInteractive, true);
  assert.equal(s0.monitorMouse.pgmInteractive, false);
  assert.equal(buildMonitorMouseLockUiModel({ slot: 'pgm', state: s0 }).buttonText, '🔒 互動鎖');

  // PGM 未解鎖時點擊 PPT 遭攔截
  const blockedPgm = resolveMonitorMouseDecision({
    state: s0,
    slot: 'pgm',
    eventType: 'click',
    normX: 0.3,
    normY: 0.4
  });
  assert.equal(blockedPgm.allowed, false);
  assert.equal(blockedPgm.reason, 'locked');

  // PVW 預設可直接點 PPT（且標記 blankAdvancesSlide: false），但 PPT 一律禁用滾輪
  const allowedPvwClick = resolveMonitorMouseDecision({
    state: s0,
    slot: 'pvw',
    eventType: 'click',
    normX: 0.3,
    normY: 0.4
  });
  assert.equal(allowedPvwClick.allowed, true);
  assert.equal(allowedPvwClick.action, 'PPT_INTERACTIVE_CLICK');
  assert.equal(allowedPvwClick.blankAdvancesSlide, false);

  const blockedPvwWheel = resolveMonitorMouseDecision({
    state: s0,
    slot: 'pvw',
    eventType: 'wheel',
    deltaY: 120
  });
  assert.equal(blockedPvwWheel.allowed, false);
  assert.equal(blockedPvwWheel.reason, 'wheel_disabled_for_engine');

  // 手動解鎖 PGM -> 按下 CUT_SWAP 後自動跳回 🔒 上鎖！
  sm.dispatch(DECK_ACTIONS.TOGGLE_MONITOR_MOUSE_LOCK, { slot: 'pgm' });
  assert.equal(sm.getState().monitorMouse.pgmInteractive, true);
  assert.equal(buildMonitorMouseLockUiModel({ slot: 'pgm', state: sm.getState() }).buttonText, '🔓 滑鼠互動中');

  sm.dispatch(DECK_ACTIONS.CUT_SWAP);
  assert.equal(sm.getState().monitorMouse.pgmInteractive, false);

  // MP4 影片在 PVW 或解鎖後的 PGM 皆不吃畫面點擊
  sm.dispatch(DECK_ACTIONS.PLAY_VIDEO, { videoId: 'vid1' });
  sm.dispatch(DECK_ACTIONS.SET_MONITOR_MOUSE_LOCK, { slot: 'pgm', interactive: true });
  const videoClick = resolveMonitorMouseDecision({
    state: sm.getState(),
    slot: 'pgm',
    eventType: 'click',
    normX: 0.5,
    normY: 0.5
  });
  assert.equal(videoClick.allowed, false);
  assert.equal(videoClick.reason, 'unsupported_engine');

  // 右下角 PiP 小縮圖收合切換
  sm.dispatch(DECK_ACTIONS.TOGGLE_MONITOR_PIP, { slot: 'pvw' });
  assert.equal(sm.getState().monitorMouse.pvwPipCollapsed, true);
  assert.equal(sm.getState().monitorMouse.pgmPipCollapsed, false);

  // 大慈恩／網頁中央字卡自動讓位判定
  assert.equal(shouldHideMonitorCenterOverlay({ engine: 'amrtf', hasPreviewFrame: true, isLoading: false }), true);
  assert.equal(shouldHideMonitorCenterOverlay({ engine: 'web', hasPreviewFrame: true, isLoading: false }), true);
  assert.equal(shouldHideMonitorCenterOverlay({ engine: 'web', hasPreviewFrame: true, isLoading: true }), false);
  assert.equal(shouldHideMonitorCenterOverlay({ engine: 'ppt', hasPreviewFrame: true, isLoading: false }), false);
  assert.deepEqual(createMonitorMouseState(null), {
    pvwInteractive: true,
    pgmInteractive: false,
    pvwPipCollapsed: false,
    pgmPipCollapsed: false
  });
});

test('Server E2E Integration (/api/monitor/mouse): PPT A2 blank guard vs hyperlink jump, AMRTF wheel auto-freeze & WebStage dual-slot preview/mouse', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ppt-monitor-mouse-int-'));
  const slidesDir = path.join(tmpDir, 'slides');
  const amrtfCuesPath = path.join(tmpDir, 'amrtf.json');
  const webCuesPath = path.join(tmpDir, 'web.json');
  fs.mkdirSync(slidesDir, { recursive: true });
  fs.writeFileSync(path.join(slidesDir, 'interactive_demo.pptx'), 'mock-ppt');

  const srv = await createPptStageServer({
    port: 0,
    mockPpt: true,
    slidesDir,
    amrtfCuesPath,
    webCuesPath
  });
  const baseUrl = `http://127.0.0.1:${srv.port}`;

  try {
    // 設定一張第 3 頁超連結按鈕熱區在右下角 [0.75~0.95, 0.80~0.95]
    srv.pptEngine.mockHotspots = [
      { deckId: 'interactive_demo', xMin: 0.75, xMax: 0.95, yMin: 0.8, yMax: 0.95, targetSlide: 3, kind: 'hyperlink' }
    ];

    // 1. 載入 PPT 至 PVW，測試 A2 規則：點空白背景 (0.2, 0.2) 絕不翻頁；點超連結熱區 (0.85, 0.88) 精準跳第 3 頁！
    await srv.handleAction(DECK_ACTIONS.LOAD_PVW, { deckId: 'interactive_demo', slide: 1 });
    assert.equal(srv.stateMachine.getState().pvw.currentSlide, 1);

    const blankRes = await fetch(`${baseUrl}/api/monitor/mouse`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ slot: 'pvw', eventType: 'click', normX: 0.2, normY: 0.2 })
    }).then((r) => r.json());
    assert.equal(blankRes.ok, true);
    assert.equal(blankRes.hit, false);
    assert.equal(blankRes.state.pvw.currentSlide, 1, 'PPT 點擊空白處絕不可誤翻下一頁');

    const hitRes = await fetch(`${baseUrl}/api/monitor/mouse`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ slot: 'pvw', eventType: 'click', normX: 0.85, normY: 0.88 })
    }).then((r) => r.json());
    assert.equal(hitRes.ok, true);
    assert.equal(hitRes.hit, true);
    assert.equal(hitRes.targetSlide, 3);
    assert.equal(hitRes.state.pvw.currentSlide, 3, 'PPT 點擊超連結按鈕應精準跳轉目標頁');

    // 2. 將 PPT CUT 推上 PGM：驗證未解鎖前點擊被攔截，解鎖後可跳頁，再按 CUT 自動鎖回！
    await srv.handleAction(DECK_ACTIONS.CUT_SWAP);
    assert.equal(srv.stateMachine.getState().pgm.currentSlide, 3);
    assert.equal(srv.stateMachine.getState().monitorMouse.pgmInteractive, false);

    const pgmLockedRes = await fetch(`${baseUrl}/api/monitor/mouse`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ slot: 'pgm', eventType: 'click', normX: 0.85, normY: 0.88 })
    }).then((r) => r.json());
    assert.equal(pgmLockedRes.ok, false);
    assert.equal(pgmLockedRes.blocked, true);
    assert.equal(pgmLockedRes.reason, 'locked');

    await srv.handleAction(DECK_ACTIONS.TOGGLE_MONITOR_MOUSE_LOCK, { slot: 'pgm' });
    srv.pptEngine.mockHotspots = [
      { deckId: 'interactive_demo', xMin: 0.1, xMax: 0.3, yMin: 0.1, yMax: 0.3, targetSlide: 2, kind: 'hyperlink' }
    ];
    const pgmUnlockedHit = await fetch(`${baseUrl}/api/monitor/mouse`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ slot: 'pgm', eventType: 'click', normX: 0.2, normY: 0.2 })
    }).then((r) => r.json());
    assert.equal(pgmUnlockedHit.ok, true);
    assert.equal(pgmUnlockedHit.hit, true);
    assert.equal(pgmUnlockedHit.state.pgm.currentSlide, 2);

    // 3. 大慈恩手抄稿：在 PVW 轉動滑鼠滾輪 -> 驗證捲動位置更新，且自動將 scrollMode 切為 0（暫停字幕自動跟隨）！
    const addAmrtf = await fetch(`${baseUrl}/api/amrtf-cues`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ seriesId: 'ggl', lessonInput: '566', sendToPvw: true })
    }).then((r) => r.json());
    assert.equal(addAmrtf.ok, true);
    assert.equal(srv.amrtfController.getState().pvw.scrollMode, 1); // 預設持續自動捲動

    const amrtfWheel = await fetch(`${baseUrl}/api/monitor/mouse`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ slot: 'pvw', eventType: 'wheel', deltaY: 260, normX: 0.5, normY: 0.5 })
    }).then((r) => r.json());
    assert.equal(amrtfWheel.ok, true);
    assert.equal(amrtfWheel.scrollY, 260);
    assert.equal(amrtfWheel.scrollMode, 0, '轉動手抄稿滾輪時必須自動暫停自動跟隨捲動');
    assert.equal(srv.amrtfController.getState().pvw.scrollMode, 0);

    const amrtfClick = await fetch(`${baseUrl}/api/monitor/mouse`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ slot: 'pvw', eventType: 'click', normX: 0.42, normY: 0.61 })
    }).then((r) => r.json());
    assert.equal(amrtfClick.ok, true);

    // 4. 廣論無邊框網頁舞台：雙槽即時預覽截圖 (/api/web-stage/preview/pvw & pgm) ＋ 滾輪與點擊穿透
    const addWeb = await fetch(`${baseUrl}/api/web-cues`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ rawText: '備覽課本 https://lamrim.xyz/player2/?n1=12A&st1=60' })
    }).then((r) => r.json());
    const webCueId = addWeb.cues[0].id;

    await srv.handleAction(DECK_ACTIONS.LOAD_WEB_PVW, { cueId: webCueId });
    assert.equal(srv.webStageController.getState().pvw.hasPreviewFrame, true);
    const webPvwJpeg = await fetch(`${baseUrl}/api/web-stage/preview/pvw`);
    assert.equal(webPvwJpeg.status, 200);
    assert.equal(webPvwJpeg.headers.get('content-type'), 'image/jpeg');

    const webPvwWheel = await fetch(`${baseUrl}/api/monitor/mouse`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ slot: 'pvw', eventType: 'wheel', deltaY: 340 })
    }).then((r) => r.json());
    assert.equal(webPvwWheel.ok, true);
    assert.equal(webPvwWheel.scrollY, 340);

    // CUT 將廣論網頁推上 PGM -> 自動上鎖 PGM + 產生 PGM 預覽幀
    await srv.handleAction(DECK_ACTIONS.CUT_SWAP);
    assert.equal(srv.stateMachine.getState().outputMode, 'web');
    assert.equal(srv.stateMachine.getState().monitorMouse.pgmInteractive, false, 'CUT 切換後 PGM 互動鎖必須自動跳回上鎖');
    const webPgmJpeg = await fetch(`${baseUrl}/api/web-stage/preview/pgm`);
    assert.equal(webPgmJpeg.status, 200);

    // 解鎖 PGM 後可對廣論網頁捲動與點擊
    await srv.handleAction(DECK_ACTIONS.TOGGLE_MONITOR_MOUSE_LOCK, { slot: 'pgm' });
    const webPgmWheel = await fetch(`${baseUrl}/api/monitor/mouse`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ slot: 'pgm', eventType: 'wheel', deltaY: 180 })
    }).then((r) => r.json());
    assert.equal(webPgmWheel.ok, true);
    assert.equal(webPgmWheel.scrollY, 180);

    const webPgmClick = await fetch(`${baseUrl}/api/monitor/mouse`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ slot: 'pgm', eventType: 'click', normX: 0.5, normY: 0.35 })
    }).then((r) => r.json());
    assert.equal(webPgmClick.ok, true);
  } finally {
    await srv.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
