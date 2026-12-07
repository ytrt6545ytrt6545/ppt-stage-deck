// ============================================================================
// 🧪 Test Suite: 頂層疊加素材系統 (DSK Overlay) 0-DOM 核心邏輯與全鏈路整合測試
// ============================================================================

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {
  DSK_CHANNEL_IDS,
  DSK_AUTO_DURATION_MS,
  resolveDskChannel,
  normalizeOverlayItem,
  computeKeyedPixelRgba,
  applyKeyModeToRgbaBuffer,
  createInitialDskChannels,
  deriveOverlaysFromDskChannels,
  loadItemIntoDskChannel,
  setDskChannelTie,
  setDskChannelOnAir,
  triggerDskChannelAuto,
  applyCutToDskChannels,
  tickDskChannels,
  computeSnappedOverlayPosition,
  evaluateCountdownSnapshot,
  computeOverlayBaseUnit,
  computeVisualKeyBoxMetrics,
  computeClampedOverlayTopLeft
} from '../src/core/overlay-logic.mjs';
import { DeckStateMachine, DECK_ACTIONS } from '../src/core/deck-state-machine.mjs';
import {
  resolveMonitorMouseDecision,
  canEditMonitorOverlay
} from '../src/core/monitor-mouse-logic.mjs';
import {
  resolveShotboxPadAction,
  computeShotboxPadStatus,
  filterLibraryItems
} from '../src/core/shotbox-pool-logic.mjs';
import { createPptStageServer } from '../server.mjs';

function makeTempWorkspace() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'stagedeck-dsk-test-'));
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

test('[DSK-1] ATEM 四軌獨立物理通道 (DSK 1 / DSK 2 / CLK / TMR) + 同軌替換 + 舊版 pinnedIndependent 相容', () => {
  const now = 1_700_000_000_000;
  let channels = createInitialDskChannels(now);
  assert.deepEqual(Object.keys(channels), [...DSK_CHANNEL_IDS]);

  // 相容舊資料：pinnedIndependent: true 自動歸入 dsk2 並給予左上靠左預設值
  const legacyPinned = normalizeOverlayItem({
    id: 'ov_pin_legacy',
    kind: 'card',
    pinnedIndependent: true,
    cardConfig: { heading: '廣論研討常駐標' }
  }, { nowMs: now });
  assert.equal(resolveDskChannel(legacyPinned), 'dsk2');
  assert.equal(legacyPinned.channel, 'dsk2');
  assert.equal(legacyPinned.xNorm, 0.12);
  assert.equal(legacyPinned.yNorm, 0.08);
  assert.equal(legacyPinned.cardConfig.align, 'left');

  // 4 軌同時 ON AIR 並存
  channels = loadItemIntoDskChannel(channels, { id: 'ov_dsk1_a', channel: 'dsk1', cardConfig: { heading: '講者 A' } }, { nowMs: now });
  channels = loadItemIntoDskChannel(channels, legacyPinned, { nowMs: now });
  channels = setDskChannelOnAir(channels, 'dsk1', true, { nowMs: now });
  channels = setDskChannelOnAir(channels, 'dsk2', true, { nowMs: now });
  channels = setDskChannelOnAir(channels, 'clk', true, { nowMs: now });
  channels = setDskChannelOnAir(channels, 'tmr', true, { nowMs: now });

  let derived = deriveOverlaysFromDskChannels(channels, now);
  assert.equal(derived.pgmOverlays.length, 4, 'DSK 1 / DSK 2 / CLK / TMR 四軌必須同時並存於 PGM');

  // 同通道 DSK 1 換入講者 B ➔ 自動替換講者 A，同時穩穩保留 DSK 2 / CLK / TMR
  channels = loadItemIntoDskChannel(channels, { id: 'ov_dsk1_b', channel: 'dsk1', cardConfig: { heading: '講者 B' } }, { nowMs: now });
  derived = deriveOverlaysFromDskChannels(channels, now);
  assert.equal(derived.pgmOverlays.length, 4);
  assert.ok(!derived.pgmOverlays.some((x) => x.id === 'ov_dsk1_a'));
  assert.ok(derived.pgmOverlays.some((x) => x.id === 'ov_dsk1_b'));
  assert.ok(derived.pgmOverlays.some((x) => x.channel === 'dsk2'));

  // 單獨切下 DSK 2 ➔ 僅撤下 DSK 2，其餘 3 軌留存
  channels = setDskChannelOnAir(channels, 'dsk2', false, { nowMs: now });
  derived = deriveOverlaysFromDskChannels(channels, now);
  assert.equal(derived.pgmOverlays.length, 3);
  assert.ok(!derived.pgmOverlays.some((x) => x.channel === 'dsk2'));
});

test('[DSK-2] 100% 純種 ATEM TIE 鎖定機制 (Latching) ＋ PVW XOR 預演定律 (onAir ⊕ tie)', () => {
  const sm = new DeckStateMachine({
    pptPool: [
      { id: 'deck1', fileName: '01.pptx', title: '簡報一', slideCount: 3 },
      { id: 'deck2', fileName: '02.pptx', title: '簡報二', slideCount: 4 }
    ]
  });

  // 1. DSK 1 裝填字幕並點亮 TIE（onAir=false, tie=true）➔ PVW 必須顯示預演、PGM 尚未播出
  sm.dispatch(DECK_ACTIONS.DSK_LOAD_CHANNEL, {
    channel: 'dsk1',
    overlay: { id: 'card_host', channel: 'dsk1', cardConfig: { heading: '主講：真如老師' } }
  });
  let st = sm.dispatch(DECK_ACTIONS.DSK_TOGGLE_TIE, { channel: 'dsk1', tie: true });
  assert.equal(st.dskChannels.dsk1.onAir, false);
  assert.equal(st.dskChannels.dsk1.tie, true);
  assert.equal(st.pgmOverlays.length, 0);
  assert.equal(st.pvwOverlays.length, 1, 'onAir=false, tie=true ➔ PVW 必須顯示即將隨 CUT 上場的字幕');

  // 同時在 DSK 2 直接 ON AIR 常駐角標（tie=false）➔ PGM 與 PVW 都必須看到角標
  st = sm.dispatch(DECK_ACTIONS.DSK_TOGGLE_ON_AIR, {
    channel: 'dsk2',
    onAir: true,
    overlay: { id: 'bug_live', channel: 'dsk2', cardConfig: { heading: '廣論研討' } }
  });
  assert.equal(st.pgmOverlays.length, 1);
  assert.equal(st.pvwOverlays.length, 2, 'PVW 應同時預演常駐中的 DSK 2 與即將登場的 DSK 1');

  // 2. 第 1 次按中央 CUT_SWAP：底層簡報切至 deck2，DSK 1 隨之上場 (onAir=true)，且 TIE 保持亮燈鎖定！
  st = sm.dispatch(DECK_ACTIONS.CUT_SWAP);
  assert.equal(st.pgm.deckId, 'deck2');
  assert.equal(st.dskChannels.dsk1.onAir, true);
  assert.equal(st.dskChannels.dsk1.tie, true, '100% 純種 ATEM：CUT 後 TIE 必須保持亮燈鎖定不滅！');
  assert.equal(st.pgmOverlays.length, 2, 'PGM 現應同時有 DSK 1 與 DSK 2');
  assert.equal(st.pvwOverlays.length, 1, '因 DSK 1 onAir=true 且 tie=true，PVW 依 XOR 定律應隱藏 DSK 1（預告下次 CUT 撤下）');
  assert.equal(st.pvwOverlays[0].channel, 'dsk2');

  // 3. 中途決定轉常駐：把 DSK 1 的 TIE 按滅 (tie=false) ➔ PVW 立刻恢復顯示 DSK 1
  st = sm.dispatch(DECK_ACTIONS.DSK_TOGGLE_TIE, { channel: 'dsk1', tie: false });
  assert.equal(st.pvwOverlays.length, 2, '解除 TIE 後 PVW 立即重新顯示 DSK 1');

  // 第 2 次 CUT_SWAP：切回 deck1，DSK 1 因未亮 TIE 而穩穩留在 PGM 上
  st = sm.dispatch(DECK_ACTIONS.CUT_SWAP);
  assert.equal(st.pgm.deckId, 'deck1');
  assert.equal(st.dskChannels.dsk1.onAir, true);

  // 4. 再次點亮 TIE 準備撤下 ➔ 第 3 次 CUT_SWAP 後 DSK 1 下場，且 TIE 依原廠規格維持亮燈鎖定
  st = sm.dispatch(DECK_ACTIONS.DSK_TOGGLE_TIE, { channel: 'dsk1', tie: true });
  assert.equal(st.pvwOverlays.length, 1);
  st = sm.dispatch(DECK_ACTIONS.CUT_SWAP);
  assert.equal(st.dskChannels.dsk1.onAir, false);
  assert.equal(st.dskChannels.dsk1.tie, true, '純種 ATEM 原廠規則：撤下後 TIE 依然維持亮燈鎖定');
  assert.equal(st.pgmOverlays.length, 1);

  // 5. 單獨點中柱 TIE 按鈕 (OVERLAY_PUSH_PVW_TO_PGM) ➔ 僅切換亮燈 TIE 軌，不動底層簡報
  const pgmBefore = st.pgm.deckId;
  st = sm.dispatch(DECK_ACTIONS.OVERLAY_PUSH_PVW_TO_PGM);
  assert.equal(st.pgm.deckId, pgmBefore);
  assert.equal(st.dskChannels.dsk1.onAir, true);
});

test('[DSK-3] ATEM 單軌 AUTO 平滑淡入淡出 (450ms) ＋ 倒數雙模式加減秒/暫停/歸零 3 秒自動下場', () => {
  const t0 = new Date(2026, 11, 4, 19, 25, 0, 0).getTime();
  const sm = new DeckStateMachine({
    pptPool: [{ id: 'deck1', fileName: '01.pptx', title: '簡報一', slideCount: 3 }]
  });

  // 1. 觸發 DSK 1 AUTO 淡入 (不動底層簡報)
  let st = sm.dispatch(DECK_ACTIONS.DSK_AUTO, {
    channel: 'dsk1',
    nowMs: t0,
    durationMs: DSK_AUTO_DURATION_MS,
    overlay: { id: 'card_auto', channel: 'dsk1', cardConfig: { heading: '柔和淡入字幕' } }
  });
  assert.equal(st.pgm.deckId, 'deck1', 'DSK AUTO 絕不切換底層簡報');
  assert.equal(st.pgmOverlays.length, 1);
  assert.equal(st.pgmOverlays[0].opacity, 0);

  // 225ms 半途：opacity 約 0.5
  st = sm.dispatch(DECK_ACTIONS.OVERLAY_TICK_PRUNE, { nowMs: t0 + 225 });
  assert.ok(st.pgmOverlays[0].opacity > 0.4 && st.pgmOverlays[0].opacity < 0.6);
  assert.ok(st.dskChannels.dsk1.autoTransition !== null);

  // 450ms 抵達：淡入完成，opacity = 1，autoTransition 清空
  st = sm.dispatch(DECK_ACTIONS.OVERLAY_TICK_PRUNE, { nowMs: t0 + DSK_AUTO_DURATION_MS });
  assert.equal(st.dskChannels.dsk1.onAir, true);
  assert.equal(st.dskChannels.dsk1.autoTransition, null);
  assert.equal(st.pgmOverlays[0].opacity, 1);

  // 再按一次 AUTO 淡出，並於 225ms 確認 opacity 降回 ~0.5，450ms 後完全下場
  st = sm.dispatch(DECK_ACTIONS.DSK_AUTO, { channel: 'dsk1', nowMs: t0 + 1000 });
  st = sm.dispatch(DECK_ACTIONS.OVERLAY_TICK_PRUNE, { nowMs: t0 + 1225 });
  assert.ok(st.pgmOverlays[0].opacity > 0.4 && st.pgmOverlays[0].opacity < 0.6);
  st = sm.dispatch(DECK_ACTIONS.OVERLAY_TICK_PRUNE, { nowMs: t0 + 1450 });
  assert.equal(st.dskChannels.dsk1.onAir, false);
  assert.equal(st.pgmOverlays.length, 0);

  // 2. TMR 倒數目標時刻 + 歸零替換文字 + 歸零 3 秒自動下場
  st = sm.dispatch(DECK_ACTIONS.DSK_TOGGLE_ON_AIR, {
    channel: 'tmr',
    onAir: true,
    nowMs: t0,
    overlay: {
      id: 'cd_target',
      channel: 'tmr',
      countdownConfig: {
        mode: 'targetTime',
        targetTimeHHmm: '19:30',
        zeroText: '課程即將開始',
        autoHideOnZero: true
      }
    }
  });
  const snap0 = evaluateCountdownSnapshot(st.dskChannels.tmr.item, t0);
  assert.equal(snap0.displayText, '05:00');

  const tZero = t0 + 5 * 60 * 1000;
  st = sm.dispatch(DECK_ACTIONS.OVERLAY_TICK_PRUNE, { nowMs: tZero });
  assert.equal(st.dskChannels.tmr.onAir, true);
  const snapZero = evaluateCountdownSnapshot(st.dskChannels.tmr.item, tZero + 1500);
  assert.equal(snapZero.displayText, '課程即將開始');
  assert.equal(snapZero.shouldAutoRemove, false);

  const tTickDone = tZero + 3000;
  st = sm.dispatch(DECK_ACTIONS.OVERLAY_TICK_PRUNE, { nowMs: tTickDone });
  assert.equal(st.dskChannels.tmr.onAir, false, '歸零滿 3 秒後 TMR 必須自動下場');
  assert.ok(st.dskChannels.tmr.item, '下場後 TMR 通道應保留設定待命');

  // 3. 加減秒與暫停/繼續
  st = sm.dispatch(DECK_ACTIONS.DSK_TOGGLE_ON_AIR, {
    channel: 'tmr',
    onAir: true,
    nowMs: t0,
    overlay: { id: 'cd_dur', channel: 'tmr', countdownConfig: { mode: 'duration', durationSec: 120 } }
  });
  st = sm.dispatch(DECK_ACTIONS.OVERLAY_COUNTDOWN_CTL, {
    id: 'tmr',
    command: 'add_seconds',
    deltaSec: 60,
    nowMs: t0
  });
  assert.equal(evaluateCountdownSnapshot(st.dskChannels.tmr.item, t0).displayText, '03:00');

  st = sm.dispatch(DECK_ACTIONS.OVERLAY_COUNTDOWN_CTL, {
    id: 'tmr',
    command: 'pause',
    nowMs: t0 + 10000
  });
  assert.equal(st.dskChannels.tmr.item.countdownConfig.paused, true);
  assert.equal(evaluateCountdownSnapshot(st.dskChannels.tmr.item, t0 + 50000).displayText, '02:50');
});

test('[DSK-4] 自由拖曳磁吸 (0.04 / 0.5 / 0.96)、縮放限幅與滑鼠攔截防誤觸底層 PPT', () => {
  const snappedCenter = computeSnappedOverlayPosition({ xNorm: 0.508, yNorm: 0.046 });
  assert.equal(snappedCenter.xNorm, 0.5);
  assert.equal(snappedCenter.snapX, 0.5);
  assert.equal(snappedCenter.yNorm, 0.04);
  assert.equal(snappedCenter.snapY, 0.04);

  const freePos = computeSnappedOverlayPosition({ xNorm: 0.508, yNorm: 0.046, disableSnap: true });
  assert.equal(freePos.xNorm, 0.508);
  assert.equal(freePos.snapX, null);

  // 滑鼠命中疊加層時，MonitorMouseLogic 必須優先攔截
  const sm = new DeckStateMachine({
    pptPool: [{ id: 'deck1', fileName: '01.pptx', title: '簡報一', slideCount: 2 }]
  });
  const st = sm.getState();
  const intercepted = resolveMonitorMouseDecision({
    state: st,
    slot: 'pvw',
    eventType: 'click',
    normX: 0.5,
    normY: 0.5,
    insideContent: true,
    hitOverlay: true
  });
  assert.equal(intercepted.allowed, false);
  assert.equal(intercepted.reason, 'intercepted_by_overlay');

  assert.equal(canEditMonitorOverlay({ state: st, slot: 'pvw', activeDockTab: 'ppt' }), true);
  assert.equal(canEditMonitorOverlay({ state: st, slot: 'pgm', activeDockTab: 'ppt' }), false);
  assert.equal(canEditMonitorOverlay({ state: st, slot: 'pgm', activeDockTab: 'overlay' }), true);
});

test('[DSK-5] 永久素材池存入 (含 DSK 通道記憶)＋座標覆寫更新＋重開機持久化＋6 宮格 Toggle 與 API 閉環', async () => {
  const ws = makeTempWorkspace();
  let srv = await createPptStageServer({
    port: 0,
    mockPpt: true,
    ...ws
  });

  try {
    const importRes = await fetch(`http://127.0.0.1:${srv.port}/api/library/import-item`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        type: 'overlay',
        bindPad: 1,
        payload: {
          channel: 'dsk2',
          kind: 'card',
          title: '廣論常駐角標',
          xNorm: 0.14,
          yNorm: 0.09,
          scale: 1.25,
          theme: 'gold-classic',
          cardConfig: { heading: '廣論研討班', subheading: '現場直播', align: 'left' }
        }
      })
    }).then((r) => r.json());

    assert.equal(importRes.ok, true);
    const libId = importRes.libraryId;
    assert.ok(libId.startsWith('lib_ovl_'));

    const ovlItems = filterLibraryItems(importRes.state.libraryPool, 'overlay', '');
    assert.equal(ovlItems.length, 1);
    assert.equal(ovlItems[0].overlay.channel, 'dsk2');
    assert.equal(ovlItems[0].overlay.xNorm, 0.14);
    assert.equal(ovlItems[0].overlay.scale, 1.25);

    await srv.handleAction(DECK_ACTIONS.SET_SHOTBOX_MODE, { mode: 'pgm' });
    const padAct = resolveShotboxPadAction({
      padId: 1,
      shotboxConfig: srv.stateMachine.getState().shotbox,
      libraryItems: srv.stateMachine.getState().libraryPool
    });
    assert.equal(padAct.action, 'OVERLAY_TOGGLE_PGM');

    const stOn = await srv.handleAction(DECK_ACTIONS.OVERLAY_TOGGLE_PGM, { libraryId: libId });
    assert.equal(stOn.pgmOverlays.length, 1);
    assert.equal(stOn.dskChannels.dsk2.onAir, true);
    assert.equal(computeShotboxPadStatus({ item: ovlItems[0], state: stOn }), 'pgm');

    const updRes = await fetch(`http://127.0.0.1:${srv.port}/api/library/import-item`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        type: 'overlay',
        overwriteId: libId,
        payload: {
          channel: 'dsk2',
          kind: 'card',
          title: '廣論常駐角標',
          xNorm: 0.65,
          yNorm: 0.22,
          scale: 1.45,
          theme: 'gold-classic',
          cardConfig: { heading: '廣論研討班', subheading: '現場直播', align: 'left' }
        }
      })
    }).then((r) => r.json());
    assert.equal(updRes.ok, true);
    assert.equal(updRes.libraryId, libId);

    const stOff = await srv.handleAction(DECK_ACTIONS.OVERLAY_TOGGLE_PGM, { libraryId: libId });
    assert.equal(stOff.pgmOverlays.length, 0);
    assert.equal(stOff.dskChannels.dsk2.onAir, false);
    assert.equal(computeShotboxPadStatus({ item: ovlItems[0], state: stOff }), 'ready');

    await srv.close();
    srv = await createPptStageServer({ port: 0, mockPpt: true, ...ws });
    const rebootState = srv.stateMachine.getState();
    const persistedItem = rebootState.libraryPool.find((x) => x.id === libId);
    assert.ok(persistedItem, '重開機後疊加素材必須留存於永久素材池');
    assert.equal(persistedItem.overlay.channel, 'dsk2');
    assert.equal(persistedItem.overlay.xNorm, 0.65);
    assert.equal(persistedItem.overlay.yNorm, 0.22);
    assert.equal(persistedItem.overlay.scale, 1.45);
    assert.equal(rebootState.shotbox.pads[1]?.libraryId, libId);
  } finally {
    await srv.close();
    try { fs.rmSync(ws.root, { recursive: true, force: true }); } catch { }
  }
});

test('[DSK-6] ATEM 四態像素摳像演算法 (Alpha / Luma 去黑 / Luma 去白 / Chroma 去綠) 精準度驗證', () => {
  // 1. Alpha 透明：清除極微殘留 alpha <= 2
  assert.deepEqual(computeKeyedPixelRgba(255, 255, 255, 1, 'alpha'), [255, 255, 255, 0]);
  assert.deepEqual(computeKeyedPixelRgba(255, 200, 10, 220, 'alpha'), [255, 200, 10, 220]);

  // 2. Luma 去黑：純黑背景變全透明，純白文字保留不透明
  assert.equal(computeKeyedPixelRgba(5, 5, 5, 255, 'luma-black')[3], 0);
  assert.equal(computeKeyedPixelRgba(240, 240, 240, 255, 'luma-black')[3], 255);

  // 3. Luma 去白：純白背景變全透明，但深黑字與飽和黃字必須穩穩保留！
  assert.equal(computeKeyedPixelRgba(255, 255, 255, 255, 'luma-white')[3], 0);
  assert.equal(computeKeyedPixelRgba(20, 20, 20, 255, 'luma-white')[3], 255);
  assert.equal(computeKeyedPixelRgba(245, 180, 10, 255, 'luma-white')[3], 255);

  // 4. Chroma 去綠：純綠幕變透明且執行綠邊溢色抑制；白色主體保留
  const greenOut = computeKeyedPixelRgba(10, 240, 10, 255, 'chroma-green');
  assert.equal(greenOut[3], 0);
  const edgeOut = computeKeyedPixelRgba(80, 120, 80, 255, 'chroma-green'); // gDom = 40 -> 半透明＋壓綠
  assert.ok(edgeOut[3] > 0 && edgeOut[3] < 255);
  assert.ok(edgeOut[1] <= 92);
  assert.equal(computeKeyedPixelRgba(245, 245, 245, 255, 'chroma-green')[3], 255);

  // 5. Buffer 就地處理驗證 (2 個像素：白底 + 紅字，走 luma-white)
  const buf = new Uint8ClampedArray([
    255, 255, 255, 255,
    220, 20, 20, 255
  ]);
  applyKeyModeToRgbaBuffer(buf, 'luma-white');
  assert.equal(buf[3], 0);
  assert.equal(buf[7], 255);
});

test('[DSK-7] 圖片 Key ＋ PPT 字幕本獨立翻頁 (DSK_PPT_STEP 不干擾底層 PGM) ＋ 永久素材池復原', async () => {
  const ws = makeTempWorkspace();
  let srv = await createPptStageServer({
    port: 0,
    mockPpt: true,
    ...ws
  });

  try {
    // 1. 準備底層主簡報 + 第二份字幕簡報
    const sm = srv.stateMachine;
    sm.setPools({
      pptPool: [
        { id: 'main_deck', fileName: 'main.pptx', title: '主講簡報', slideCount: 5 },
        { id: 'cg_deck', fileName: 'cg.pptx', title: '字幕本簡報', slideCount: 4 }
      ]
    });
    await srv.handleAction(DECK_ACTIONS.LOAD_PGM, { deckId: 'main_deck' });
    assert.equal(sm.getState().pgm.currentSlide, 1);

    // 2. 將 cg_deck 掛載至 DSK 1 (ppt-key) 並 ON AIR，且獨立翻到第 3 頁
    await srv.handleAction(DECK_ACTIONS.DSK_TOGGLE_ON_AIR, {
      channel: 'dsk1',
      onAir: true,
      overlay: {
        channel: 'dsk1',
        kind: 'ppt-key',
        keyMode: 'luma-black',
        pptKeyConfig: {
          deckId: 'cg_deck',
          rawDeckId: 'cg_deck',
          deckTitle: '字幕本簡報',
          currentSlide: 1,
          totalSlides: 4,
          fitFullscreen: true
        }
      }
    });

    await srv.handleAction(DECK_ACTIONS.DSK_PPT_STEP, { channel: 'dsk1', delta: 1 });
    let st = await srv.handleAction(DECK_ACTIONS.DSK_PPT_STEP, { channel: 'dsk1', delta: 1 });
    assert.equal(st.dskChannels.dsk1.item.pptKeyConfig.currentSlide, 3);
    assert.equal(st.dskChannels.dsk1.item.pptKeyConfig.slideUrl, '/previews/cg_deck/slide-3.png');
    assert.equal(st.pgm.deckId, 'main_deck');
    assert.equal(st.pgm.currentSlide, 1, 'DSK 1 字幕本翻頁絕不可改動底層主簡報頁碼');

    // 3. 驗證 /api/overlay/prepare-ppt-key 端點回傳正確
    const prepRes = await fetch(`http://127.0.0.1:${srv.port}/api/overlay/prepare-ppt-key`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ deckId: 'cg_deck' })
    }).then((r) => r.json());
    assert.equal(prepRes.ok, true);
    assert.equal(prepRes.rawDeckId, 'cg_deck');
    assert.equal(prepRes.slideCount, 4);

    // 4. 存入圖片 Key (luma-white) 至永久素材池並驗證重開機保留
    const impImg = await fetch(`http://127.0.0.1:${srv.port}/api/library/import-item`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        type: 'overlay',
        payload: {
          channel: 'dsk2',
          kind: 'image',
          keyMode: 'luma-white',
          title: '白底角標測試',
          xNorm: 0.14,
          yNorm: 0.1,
          scale: 0.85,
          imageConfig: {
            imageId: 'img_logo',
            imageUrl: '/images/logo.png',
            fitFullscreen: false
          }
        }
      })
    }).then((r) => r.json());
    assert.equal(impImg.ok, true);

    await srv.close();
    srv = await createPptStageServer({ port: 0, mockPpt: true, ...ws });
    const savedImg = srv.stateMachine.getState().libraryPool.find((x) => x.id === impImg.libraryId);
    assert.ok(savedImg);
    assert.equal(savedImg.overlay.kind, 'image');
    assert.equal(savedImg.overlay.keyMode, 'luma-white');
    assert.equal(savedImg.overlay.imageConfig.fitFullscreen, false);
    assert.equal(savedImg.overlay.imageConfig.imageUrl, '/images/logo.png');
  } finally {
    await srv.close();
    try { fs.rmSync(ws.root, { recursive: true, force: true }); } catch { }
  }
});

test('[DSK-8] 雙端 0-DOM 幾何與邊界夾持對齊契約 (1920x1080 大螢幕 ⇄ 384x216 監看視窗 100% 等比不爆框)', () => {
  assert.equal(computeOverlayBaseUnit(384), 0.2);
  assert.equal(computeOverlayBaseUnit(1920), 1);

  // 案例 1：1280x720 圖卡，scale=1.0，靠近左下角 (xNorm=0.08, yNorm=0.82) 觸發左邊界 Clamping
  const stageBox = computeVisualKeyBoxMetrics({
    canvasWidth: 1920,
    canvasHeight: 1080,
    naturalWidth: 1280,
    naturalHeight: 720,
    scale: 1.0,
    fitFullscreen: false
  });
  const monBox = computeVisualKeyBoxMetrics({
    canvasWidth: 384,
    canvasHeight: 216,
    naturalWidth: 1280,
    naturalHeight: 720,
    scale: 1.0,
    fitFullscreen: false
  });

  assert.ok(Math.abs((stageBox.width / 1920) - (1 / 3)) < 1e-6);
  assert.ok(Math.abs((stageBox.width / 1920) - (monBox.width / 384)) < 1e-6);
  assert.ok(Math.abs((stageBox.height / 1080) - (monBox.height / 216)) < 1e-6);

  const stagePos = computeClampedOverlayTopLeft({
    canvasWidth: 1920,
    canvasHeight: 1080,
    itemWidth: stageBox.width,
    itemHeight: stageBox.height,
    xNorm: 0.08,
    yNorm: 0.82,
    isFullscreen: false
  });
  const monPos = computeClampedOverlayTopLeft({
    canvasWidth: 384,
    canvasHeight: 216,
    itemWidth: monBox.width,
    itemHeight: monBox.height,
    xNorm: 0.08,
    yNorm: 0.82,
    isFullscreen: false
  });

  assert.equal(stagePos.left, 0, '大螢幕左邊界應夾持於 0');
  assert.equal(monPos.left, 0, '監看視窗左邊界應同步夾持於 0');
  assert.ok(Math.abs((stagePos.top / 1080) - (monPos.top / 216)) < 1e-6);

  // 案例 2：超高直式圖卡 (400x1600, scale=2.0) 觸發 ch * 0.92 高度上限等比縮回
  const tallStage = computeVisualKeyBoxMetrics({
    canvasWidth: 1920,
    canvasHeight: 1080,
    naturalWidth: 400,
    naturalHeight: 1600,
    scale: 2.0,
    fitFullscreen: false
  });
  const tallMon = computeVisualKeyBoxMetrics({
    canvasWidth: 384,
    canvasHeight: 216,
    naturalWidth: 400,
    naturalHeight: 1600,
    scale: 2.0,
    fitFullscreen: false
  });
  assert.ok(Math.abs((tallStage.height / 1080) - 0.92) < 1e-6);
  assert.ok(Math.abs((tallStage.width / 1920) - (tallMon.width / 384)) < 1e-6);
  assert.ok(Math.abs((tallStage.height / 1080) - (tallMon.height / 216)) < 1e-6);
});
