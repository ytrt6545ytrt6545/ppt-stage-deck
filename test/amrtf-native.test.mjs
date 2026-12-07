import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  AMRTF_SERIES_CATALOG,
  buildAmrtfLessonCue,
  convertAbTrackToSerial
} from '../src/core/amrtf-series-catalog.mjs';
import { AmrtfCueStore } from '../src/core/amrtf-cue-store.mjs';
import {
  isYoutubeEmbedUrl,
  buildYoutubePureInjectScript
} from '../src/core/amrtf-native-controller.mjs';
import { createPptStageServer } from '../server.mjs';
import { DECK_ACTIONS } from '../src/core/deck-state-machine.mjs';

test('AmrtfSeriesCatalog: covers all 12 series, padding rules, A/B track conversion & URL parsing', () => {
  assert.equal(AMRTF_SERIES_CATALOG.length, 12);

  // 4 碼補零（廣海明月、奢摩他、毗缽舍那）
  const ggl = buildAmrtfLessonCue({ seriesId: 'ggl', lessonInput: '566' });
  assert.equal(ggl.ok, true);
  assert.equal(ggl.cue.url, 'https://www.amrtf.org/zh-hant/clear-moonlight-great-ocean-0566/');
  assert.equal(ggl.cue.engineType, 'audio');

  const sam = buildAmrtfLessonCue({ seriesId: 'sam', lessonInput: '153' });
  assert.equal(sam.ok, true);
  assert.equal(sam.cue.url, 'https://www.amrtf.org/zh-hant/serenity-insight-introduction-0153/');
  assert.equal(sam.cue.engineType, 'youtube');

  // 2 碼補零（廣論念死無常、師父鳳山寺）
  const death = buildAmrtfLessonCue({ seriesId: 'death', lessonInput: '5' });
  assert.equal(death.ok, true);
  assert.equal(death.cue.url, 'https://www.amrtf.org/zh-hant/lamrim-death-impermanence-05/');

  // A/B 卷換算（南普陀版：前言=000、1A=001、1B=002、12A=023、12B=024）
  assert.equal(convertAbTrackToSerial('0').serial, '000');
  assert.equal(convertAbTrackToSerial('12A').serial, '023');
  assert.equal(convertAbTrackToSerial('12B').serial, '024');
  const npt = buildAmrtfLessonCue({ seriesId: 'gl-nanputuo', lessonInput: '12A' });
  assert.equal(npt.ok, true);
  assert.equal(npt.cue.url, 'https://www.amrtf.org/zh-hant/lamrim-transcripts-nanputuo-023/');

  // 功德花海：貼完整網址與代號皆支援
  const bloss = buildAmrtfLessonCue({
    seriesId: 'blossoming',
    lessonInput: 'https://www.amrtf.org/zh-hant/blossoming-merit-b000365-1/'
  });
  assert.equal(bloss.ok, true);
  assert.equal(bloss.cue.seriesId, 'blossoming');
  assert.equal(bloss.cue.engineType, 'youtube');
});

test('AmrtfCueStore: persists multi-lesson cues to disk and supports explicit deletion', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'amrtf-cue-store-'));
  const storePath = path.join(tmpDir, 'cues.json');
  try {
    const store = new AmrtfCueStore({ storePath });
    const c1 = buildAmrtfLessonCue({ seriesId: 'ggl', lessonInput: '566' }).cue;
    const c2 = buildAmrtfLessonCue({ seriesId: 'vip', lessonInput: '89' }).cue;
    store.addCue(c1);
    store.addCue(c2);

    const reloaded = new AmrtfCueStore({ storePath }).loadCues();
    assert.equal(reloaded.length, 2);
    assert.equal(reloaded[0].seriesId, 'ggl');
    assert.equal(reloaded[1].seriesId, 'vip');

    const delRes = store.deleteCue(reloaded[0].id);
    assert.equal(delRes.deleted, true);
    assert.equal(store.loadCues().length, 1);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('AMRTF Native Server Integration: multi-cue CRUD, videoFrame toggle, seek/play & webStage mutual interlock', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ppt-amrtf-native-int-'));
  const amrtfCuesPath = path.join(tmpDir, 'amrtf-cues.json');
  const webCuesPath = path.join(tmpDir, 'web-cues.json');
  const srv = await createPptStageServer({ port: 0, mockPpt: true, amrtfCuesPath, webCuesPath });
  const baseUrl = `http://127.0.0.1:${srv.port}`;

  try {
    // 1. 新增 2 張大慈恩卡片（廣海明月 + 奢摩他 YouTube）並自動直送 PVW
    const r1 = await fetch(`${baseUrl}/api/amrtf-cues`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ seriesId: 'ggl', lessonInput: '566', sendToPvw: true })
    }).then((r) => r.json());
    assert.equal(r1.ok, true);
    assert.equal(srv.stateMachine.getState().pvwMedia?.id, r1.cue.id);

    const r2 = await fetch(`${baseUrl}/api/amrtf-cues`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ seriesId: 'sam', lessonInput: '153', sendToPvw: true })
    }).then((r) => r.json());
    assert.equal(r2.ok, true);
    assert.equal(r2.cues.length, 2);
    assert.equal(srv.stateMachine.getState().pvwMedia?.id, r2.cue.id);

    // 2. CUT 上 PGM 播出並測試播放、進度跳轉、切換影片框顯示/隱藏
    await srv.handleAction(DECK_ACTIONS.CUT_SWAP);
    assert.equal(srv.stateMachine.getState().outputMode, 'amrtf');
    assert.equal(srv.stateMachine.getState().activeMedia?.id, r2.cue.id);

    const playRes = await fetch(`${baseUrl}/api/amrtf/command`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ command: 'play' })
    }).then((r) => r.json());
    assert.equal(playRes.ok, true);
    assert.equal(srv.amrtfController.getState().isPlaying, true);

    const seekRes = await fetch(`${baseUrl}/api/amrtf/command`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ command: 'seek', params: { seconds: 96 } })
    }).then((r) => r.json());
    assert.equal(seekRes.ok, true);
    assert.equal(srv.amrtfController.getState().currentTime, 96);

    // 段落起訖區間播放（單次播放至訖點自動停住）與解除區間
    const intPlayRes = await fetch(`${baseUrl}/api/amrtf/command`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ command: 'play_interval', params: { start: 30, end: 95, loop: false } })
    }).then((r) => r.json());
    assert.equal(intPlayRes.ok, true);
    assert.equal(srv.amrtfController.getState().interval.enabled, true);
    assert.equal(srv.amrtfController.getState().interval.start, 30);
    assert.equal(srv.amrtfController.getState().interval.end, 95);
    assert.equal(srv.amrtfController.getState().interval.loop, false);
    assert.equal(srv.amrtfController.getState().currentTime, 30);

    const intStopRes = await fetch(`${baseUrl}/api/amrtf/command`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ command: 'stop_interval' })
    }).then((r) => r.json());
    assert.equal(intStopRes.ok, true);
    assert.equal(srv.amrtfController.getState().interval.enabled, false);

    const setRes = await fetch(`${baseUrl}/api/amrtf/settings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ theme: 'warm', showVideoFrame: false, scrollMode: 2, speechMode: false })
    }).then((r) => r.json());
    assert.equal(setRes.ok, true);
    assert.equal(srv.amrtfController.getState().showVideoFrame, false);
    assert.equal(srv.amrtfController.getState().theme, 'warm');
    assert.equal(srv.amrtfController.getState().scrollMode, 2);
    assert.equal(srv.amrtfController.getState().scrollModeLabel, '區段');
    assert.equal(srv.amrtfController.getState().speechMode, false);

    // 確認已對接原版 amrtf-desk 官網原生控制項與 20ms 段落區間急煞哨兵
    const ctrlSource = fs.readFileSync(path.resolve('src/core/amrtf-native-controller.mjs'), 'utf8');
    assert.match(ctrlSource, /bottom_toolbar_speechmode/);
    assert.match(ctrlSource, /bottom_toolbar_autoscroll-/);
    assert.match(ctrlSource, /startAutoScroll/);
    assert.match(ctrlSource, /__amrtfFreezeScroll/);
    assert.match(ctrlSource, /__amrtfGetParagraphMarkers/);
    assert.match(ctrlSource, /__amrtfCheckIntervalTick/);
    assert.match(ctrlSource, /setInterval\(globalThis\.__amrtfCheckIntervalTick,\s*20\)/);
    assert.doesNotMatch(ctrlSource, /body \.entry-content span,\s*body \.entry-content div/);

    const indexHtml = fs.readFileSync(path.resolve('public/index.html'), 'utf8');
    assert.match(indexHtml, /id="amrtfIntervalStartSelect"/);
    assert.match(indexHtml, /id="amrtfIntervalEndSelect"/);
    assert.match(indexHtml, /id="btnAmrtfPlayInterval"/);

    // 3. 切去黑屏 ➔ 觸發聲音互鎖暫停大慈恩
    await srv.handleAction(DECK_ACTIONS.TOGGLE_BLACK, { force: true });
    assert.equal(srv.stateMachine.getState().outputMode, 'black');
    assert.equal(srv.amrtfController.getState().isPlaying, false);

    // 4. 切回大慈恩並刪除正在 PGM 播出的卡片 ➔ 自動退回待機並隱藏
    await srv.handleAction(DECK_ACTIONS.PLAY_AMRTF_PGM, { cueId: r2.cue.id });
    assert.equal(srv.stateMachine.getState().outputMode, 'amrtf');
    const delRes = await fetch(`${baseUrl}/api/amrtf-cues/${encodeURIComponent(r2.cue.id)}`, { method: 'DELETE' }).then((r) => r.json());
    assert.equal(delRes.ok, true);
    assert.equal(delRes.cues.length, 1);
    assert.equal(srv.stateMachine.getState().outputMode, 'empty');
  } finally {
    await srv.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('AMRTF Dual-Instance Isolation: live preview frames, independent PGM/PVW settings, wheel scroll & safe CUT handoff', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ppt-amrtf-dual-'));
  const amrtfCuesPath = path.join(tmpDir, 'amrtf-cues.json');
  const webCuesPath = path.join(tmpDir, 'web-cues.json');
  const srv = await createPptStageServer({ port: 0, mockPpt: true, amrtfCuesPath, webCuesPath });
  const baseUrl = `http://127.0.0.1:${srv.port}`;

  try {
    // 1. 建立講次 A 並送進 PVW ➔ 驗證背景預載與 /api/amrtf/preview/pvw 回傳合法 JPEG
    const rA = await fetch(`${baseUrl}/api/amrtf-cues`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ seriesId: 'ggl', lessonInput: '500', sendToPvw: true })
    }).then((r) => r.json());
    assert.equal(rA.ok, true);
    assert.equal(srv.amrtfController.getState().pvw.activeCueId, rA.cue.id);
    assert.equal(srv.amrtfController.getState().pvw.hasPreviewFrame, true);

    const pvwImgRes = await fetch(`${baseUrl}/api/amrtf/preview/pvw`);
    assert.equal(pvwImgRes.status, 200);
    assert.equal(pvwImgRes.headers.get('content-type'), 'image/jpeg');
    const pvwBytes = new Uint8Array(await pvwImgRes.arrayBuffer());
    assert.ok(pvwBytes.length > 50);

    // 2. 將講次 A 推上 PGM 並開始播放，驗證 /api/amrtf/preview/pgm 回傳合法 JPEG
    await srv.handleAction(DECK_ACTIONS.PLAY_AMRTF_PGM, { cueId: rA.cue.id });
    await fetch(`${baseUrl}/api/amrtf/command`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ command: 'play', target: 'pgm' })
    });
    assert.equal(srv.amrtfController.getState().pgm.isPlaying, true);
    const pgmImgRes = await fetch(`${baseUrl}/api/amrtf/preview/pgm`);
    assert.equal(pgmImgRes.status, 200);
    assert.equal(pgmImgRes.headers.get('content-type'), 'image/jpeg');

    // 3. 在 PGM 播 A 的同時，建立講次 B 並送進 PVW ➔ PGM 絕不被干擾
    const rB = await fetch(`${baseUrl}/api/amrtf-cues`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ seriesId: 'sam', lessonInput: '153', sendToPvw: true })
    }).then((r) => r.json());
    assert.equal(rB.ok, true);
    assert.equal(srv.amrtfController.getState().pgm.activeCueId, rA.cue.id);
    assert.equal(srv.amrtfController.getState().pgm.isPlaying, true);
    assert.equal(srv.amrtfController.getState().pvw.activeCueId, rB.cue.id);

    // 4. 在 PVW 獨立調整外觀設定（測試切換至「🎬 全影像」showVideoFrame: true）、滾輪捲動與靜音試播 ➔ PGM 設定不受影響
    await fetch(`${baseUrl}/api/amrtf/settings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ target: 'pvw', theme: 'light', fontScale: 1.4, showVideoFrame: true, scrollMode: 2 })
    });
    const prevPvwSeq = srv.amrtfController.getState().pvw.frameSeq;
    const scrollRes = await fetch(`${baseUrl}/api/amrtf/scroll`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ target: 'pvw', deltaY: 320 })
    }).then((r) => r.json());
    assert.equal(scrollRes.ok, true);
    assert.equal(scrollRes.scrollY, 320);
    assert.ok(srv.amrtfController.getState().pvw.frameSeq > prevPvwSeq);

    await fetch(`${baseUrl}/api/amrtf/command`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ target: 'pvw', command: 'play_interval', params: { start: 219, end: 297, loop: false } })
    });
    // 解除區間與暫停後，必須完整保留原本選好的起訖時間 (219 ~ 297)，絕不可歸零！
    await fetch(`${baseUrl}/api/amrtf/command`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ target: 'pvw', command: 'stop_interval' })
    });
    await fetch(`${baseUrl}/api/amrtf/command`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ target: 'pvw', command: 'seek', params: { seconds: 42 } })
    });
    await fetch(`${baseUrl}/api/amrtf/command`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ target: 'pvw', command: 'play' })
    });

    const beforeCut = srv.amrtfController.getState();
    assert.equal(beforeCut.pvw.theme, 'light');
    assert.equal(beforeCut.pvw.fontScale, 1.4);
    assert.equal(beforeCut.pvw.showVideoFrame, true);
    assert.equal(beforeCut.pvw.currentTime, 42);
    assert.equal(beforeCut.pvw.isPlaying, true);
    assert.equal(beforeCut.pvw.interval.start, 219);
    assert.equal(beforeCut.pvw.interval.end, 297);
    assert.equal(beforeCut.pvw.interval.enabled, false);
    // PGM 外觀依然維持預設獨立（預設 📖 全文字 showVideoFrame: false）未受 PVW 污染
    assert.equal(beforeCut.pgm.theme, 'dark');
    assert.equal(beforeCut.pgm.fontScale, 1.0);
    assert.equal(beforeCut.pgm.showVideoFrame, false);

    // 5. 按下 CUT_SWAP：PVW (B) 整包設定/滾輪位置/時間點/起訖區間 (219~297) 交接上 PGM，且強制保持暫停安全待命！
    await srv.handleAction(DECK_ACTIONS.CUT_SWAP);
    const afterCut = srv.amrtfController.getState();
    assert.equal(srv.stateMachine.getState().outputMode, 'amrtf');
    assert.equal(srv.stateMachine.getState().activeMedia?.id, rB.cue.id);
    assert.equal(afterCut.pgm.activeCueId, rB.cue.id);
    assert.equal(afterCut.pgm.theme, 'light');
    assert.equal(afterCut.pgm.fontScale, 1.4);
    assert.equal(afterCut.pgm.showVideoFrame, true);
    assert.equal(afterCut.pgm.scrollY, 320);
    assert.equal(afterCut.pgm.currentTime, 42);
    assert.equal(afterCut.pgm.interval.start, 219);
    assert.equal(afterCut.pgm.interval.end, 297);
    assert.equal(afterCut.pgm.interval.enabled, false);
    assert.equal(afterCut.pgm.isPlaying, false);

    // 6. 物理靜音與雙分頁 UI 護欄斷言
    const ctrlSource = fs.readFileSync(path.resolve('src/core/amrtf-native-controller.mjs'), 'utf8');
    assert.match(ctrlSource, /--headless=new/);
    assert.match(ctrlSource, /--mute-audio/);
    assert.match(ctrlSource, /_syncIntervalConfigToPage/);
    assert.match(ctrlSource, /Target\.activateTarget/);
    assert.match(ctrlSource, /prewarmTab/);
    assert.match(ctrlSource, /addEventListener\('seeked'/);
    assert.match(ctrlSource, /refresh_main_player_resizer/);
    assert.match(ctrlSource, /isPgmFullVideo/);
    assert.match(ctrlSource, /_reigniteLrcAndScroll/);
    assert.match(ctrlSource, /startLrcHighlight/);
    const indexHtml = fs.readFileSync(path.resolve('public/index.html'), 'utf8');
    assert.match(indexHtml, /id="btnAmrtfSlotPgm"/);
    assert.match(indexHtml, /id="btnAmrtfSlotPvw"/);
  } finally {
    await srv.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('AMRTF Per-Cue Prefs Persistence: direct queue play restores adjusted settings & new cues inherit last appearance (Option A)', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ppt-amrtf-prefs-'));
  const amrtfCuesPath = path.join(tmpDir, 'amrtf-cues.json');
  const webCuesPath = path.join(tmpDir, 'web-cues.json');

  // 第 1 次啟動：調整 0459 講的外觀/字級/滾輪/區間，並測試新增全新 0443 講自動繼承外觀，再直接從流程隊列點「🔴 播出」0459
  const srv1 = await createPptStageServer({ port: 0, mockPpt: true, amrtfCuesPath, webCuesPath });
  const baseUrl1 = `http://127.0.0.1:${srv1.port}`;
  let cue459Id = null;

  try {
    const r459 = await fetch(`${baseUrl1}/api/amrtf-cues`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ seriesId: 'ggl', lessonInput: '459', sendToPvw: true })
    }).then((r) => r.json());
    cue459Id = r459.cue.id;

    await fetch(`${baseUrl1}/api/amrtf/settings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ target: 'pvw', theme: 'warm', fontScale: 1.6, intervalStart: 120, intervalEnd: 240 })
    });
    await fetch(`${baseUrl1}/api/amrtf/scroll`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ target: 'pvw', deltaY: 480 })
    });

    // 選項 A：新增全新講次 0443 ➔ 應自動繼承最後一次調整的外觀（warm, fontScale 1.6），但進度從 0 開始
    const r443 = await fetch(`${baseUrl1}/api/amrtf-cues`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ seriesId: 'ggl', lessonInput: '443', sendToPvw: true })
    }).then((r) => r.json());
    assert.equal(r443.cue.prefs?.theme, 'warm');
    assert.equal(r443.cue.prefs?.fontScale, 1.6);
    assert.equal(r443.cue.prefs?.scrollY, 0);

    // 直接從「現場流程隊列」點 0459 講的「🔴 播出」（不經由 CUT）➔ 必須完整保留 0459 講調整後的樣子！
    await srv1.handleAction(DECK_ACTIONS.PLAY_AMRTF_PGM, { cueId: cue459Id });
    const pgmAfterQueuePlay = srv1.amrtfController.getState().pgm;
    assert.equal(pgmAfterQueuePlay.activeCueId, cue459Id);
    assert.equal(pgmAfterQueuePlay.theme, 'warm');
    assert.equal(pgmAfterQueuePlay.fontScale, 1.6);
    assert.equal(pgmAfterQueuePlay.scrollY, 480);
    assert.equal(pgmAfterQueuePlay.interval.start, 120);
    assert.equal(pgmAfterQueuePlay.interval.end, 240);
  } finally {
    await srv1.close();
  }

  // 第 2 次重開伺服器：模擬重開機後直接從流程隊列播出 0459 ➔ 仍從硬碟完整還原調整後的樣子！
  const srv2 = await createPptStageServer({ port: 0, mockPpt: true, amrtfCuesPath, webCuesPath });
  try {
    await srv2.handleAction(DECK_ACTIONS.PLAY_AMRTF_PGM, { cueId: cue459Id });
    const restoredPgm = srv2.amrtfController.getState().pgm;
    assert.equal(restoredPgm.theme, 'warm');
    assert.equal(restoredPgm.fontScale, 1.6);
    assert.equal(restoredPgm.scrollY, 480);
    assert.equal(restoredPgm.interval.start, 120);
    assert.equal(restoredPgm.interval.end, 240);
  } finally {
    await srv2.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('AMRTF YouTube Pure Video Mode: dual-slot CDP OOPIF injection hides all YouTube UI, overlays, bezel & spinner while preserving video/captions', () => {
  assert.equal(isYoutubeEmbedUrl('https://www.youtube.com/embed/A1ggp5XF9Mc?playsinline=1'), true);
  assert.equal(isYoutubeEmbedUrl('https://www.youtube-nocookie.com/embed/A1ggp5XF9Mc'), true);
  assert.equal(isYoutubeEmbedUrl('https://www.amrtf.org/zh-hant/serenity-insight-introduction-0011/'), false);

  const script = buildYoutubePureInjectScript();
  // 驗證同時涵蓋 2026 新版 (#player-control-overlay / ytm-watch-player-controls / cued-overlay) 與經典版 YouTube UI、Bezel 及轉圈圈 Spinner
  assert.match(script, /#player-control-overlay/);
  assert.match(script, /ytm-watch-player-controls > \*:not\(video-cover\)/);
  assert.match(script, /cued-overlay/);
  assert.match(script, /\.ytp-chrome-top/);
  assert.match(script, /\.ytp-chrome-bottom/);
  assert.match(script, /\.ytp-gradient-top/);
  assert.match(script, /\.ytp-gradient-bottom/);
  assert.match(script, /\.ytp-pause-overlay/);
  assert.match(script, /\.ytp-bezel/);
  assert.match(script, /\.ytp-spinner/);
  assert.match(script, /\.ytp-watermark/);
  assert.match(script, /\.ytp-unmute/);
  assert.match(script, /\.html5-video-player > \*:not\(\.html5-video-container\):not\(\.ytp-cued-thumbnail-overlay\):not\(\.ytp-caption-window-container\)/);

  // 模擬在非 YouTube 網域執行應安全略過 (return false)
  const runInFakeEnv = (hostname) => {
    const appended = [];
    const fakeHead = { appendChild: (el) => appended.push(el) };
    const fakeDoc = {
      head: fakeHead,
      documentElement: fakeHead,
      getElementById: (id) => appended.find((x) => x.id === id) || null,
      createElement: (tag) => ({ tag, id: '', textContent: '' })
    };
    const fn = new Function('globalThis', `return ${script};`);
    const result = fn({
      location: { hostname },
      document: fakeDoc
    });
    return { result, appended };
  };

  const nonYt = runInFakeEnv('www.amrtf.org');
  assert.equal(nonYt.result, false);
  assert.equal(nonYt.appended.length, 0);

  const yt = runInFakeEnv('www.youtube.com');
  assert.equal(yt.result, true);
  assert.equal(yt.appended.length, 1);
  assert.equal(yt.appended[0].id, 'stage-deck-yt-pure-style');
  assert.match(yt.appended[0].textContent, /display:\s*none\s*!important/);

  // 驗證 AmrtfBrowserSlot (PGM + PVW 共用類別) 具備 Target.setAutoAttach 與 _injectYoutubeCleanStyling 雙重防護
  const ctrlSource = fs.readFileSync(path.resolve('src/core/amrtf-native-controller.mjs'), 'utf8');
  assert.match(ctrlSource, /Target\.setAutoAttach/);
  assert.match(ctrlSource, /Page\.addScriptToEvaluateOnNewDocument/);
  assert.match(ctrlSource, /_injectYoutubeCleanStyling/);
  assert.match(ctrlSource, /pointer-events:\s*none\s*!important/);
});

test('AMRTF Save-as-Default Button (Scheme A): persists across restarts/shutdowns, smart YouTube vs Audio videoFrame mapping & never overwrites existing cues', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ppt-amrtf-save-default-'));
  const amrtfCuesPath = path.join(tmpDir, 'amrtf-cues.json');
  const webCuesPath = path.join(tmpDir, 'web-cues.json');

  const indexHtml = fs.readFileSync(path.resolve('public/index.html'), 'utf8');
  const appJs = fs.readFileSync(path.resolve('public/app.js'), 'utf8');
  assert.match(indexHtml, /id="btnAmrtfSaveDefault"/);
  assert.match(appJs, /\/api\/amrtf\/default-style/);

  const srv1 = await createPptStageServer({ port: 0, mockPpt: true, amrtfCuesPath, webCuesPath });
  const baseUrl1 = `http://127.0.0.1:${srv1.port}`;
  let oldCueId = null;

  try {
    // 1. 先建一張舊講次卡片（深色主題、1.2 倍字級）
    const oldCueRes = await fetch(`${baseUrl1}/api/amrtf-cues`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ seriesId: 'ggl', lessonInput: '500', sendToPvw: true })
    }).then((r) => r.json());
    oldCueId = oldCueRes.cue.id;
    await fetch(`${baseUrl1}/api/amrtf/settings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ target: 'pvw', theme: 'dark', fontScale: 1.2 })
    });

    // 2. 建一張 YouTube 講次，調成「護眼暖黃 + 字級 1.8 + 區段捲動 + 全影像 + 1.25x」並按下「📌 設為預設」
    await fetch(`${baseUrl1}/api/amrtf-cues`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ seriesId: 'sam', lessonInput: '11', sendToPvw: true })
    });
    await fetch(`${baseUrl1}/api/amrtf/settings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        target: 'pvw',
        theme: 'warm',
        fontScale: 1.8,
        scrollMode: 2,
        speechMode: false,
        showVideoFrame: true,
        playbackRate: 1.25
      })
    });
    const saveDefRes = await fetch(`${baseUrl1}/api/amrtf/default-style`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ target: 'pvw' })
    }).then((r) => r.json());
    assert.equal(saveDefRes.ok, true);
    assert.equal(saveDefRes.defaultStyle.theme, 'warm');
    assert.equal(saveDefRes.defaultStyle.fontScale, 1.8);
    assert.equal(saveDefRes.defaultStyle.showVideoFrame, true);
    assert.equal(saveDefRes.defaultStyle.playbackRate, 1.25);

    // 3. 方案 A 驗證：舊講次卡片 (500) 外觀保持原樣 (dark / 1.2)，絕不被覆蓋！
    const oldStored = srv1.amrtfCueStore.getCue(oldCueId);
    assert.equal(oldStored.prefs.theme, 'dark');
    assert.equal(oldStored.prefs.fontScale, 1.2);

    // 4. 即使臨時把目前卡片改回 light / 0.9，新加入的講次依然嚴格套用鎖定的「預設樣式」！
    await fetch(`${baseUrl1}/api/amrtf/settings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ target: 'pvw', theme: 'light', fontScale: 0.9 })
    });

    // 智慧對應驗證：(a) 新加入 YouTube 講次 (vip 0002) 自動套用 showVideoFrame: true；(b) 新加入純音檔講次 (ggl 0566) 自動維持 showVideoFrame: false！
    const newYtRes = await fetch(`${baseUrl1}/api/amrtf-cues`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ seriesId: 'vip', lessonInput: '2', sendToPvw: false })
    }).then((r) => r.json());
    assert.equal(newYtRes.cue.prefs.theme, 'warm');
    assert.equal(newYtRes.cue.prefs.fontScale, 1.8);
    assert.equal(newYtRes.cue.prefs.showVideoFrame, true);
    assert.equal(newYtRes.cue.prefs.playbackRate, 1.25);

    const newAudioRes = await fetch(`${baseUrl1}/api/amrtf-cues`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ seriesId: 'ggl', lessonInput: '566', sendToPvw: false })
    }).then((r) => r.json());
    assert.equal(newAudioRes.cue.prefs.theme, 'warm');
    assert.equal(newAudioRes.cue.prefs.fontScale, 1.8);
    assert.equal(newAudioRes.cue.prefs.showVideoFrame, false, '純音檔系列應智慧維持全文字模式');

    // 5. 把所有講次卡片全部刪光 + 觸發 /api/shutdown?noExit=1 退場清理
    for (const c of srv1.amrtfCueStore.loadCues()) {
      await fetch(`${baseUrl1}/api/amrtf-cues/${encodeURIComponent(c.id)}`, { method: 'DELETE' });
    }
    assert.equal(srv1.amrtfCueStore.loadCues().length, 0);
    await fetch(`${baseUrl1}/api/shutdown?noExit=1`, { method: 'POST' });
  } finally {
    await srv1.close().catch(() => {});
  }

  // 6. 重開軟體（全空清單冷啟動）：預設樣式依然存在，初始槽位與後續新增講次皆自動套用！
  const srv2 = await createPptStageServer({ port: 0, mockPpt: true, amrtfCuesPath, webCuesPath });
  try {
    const st2 = srv2.stateMachine.getState();
    assert.equal(st2.amrtfDefaultStyle?.theme, 'warm');
    assert.equal(st2.amrtfDefaultStyle?.fontScale, 1.8);
    assert.equal(st2.amrtf.theme, 'warm');
    assert.equal(st2.amrtf.fontScale, 1.8);
    assert.equal(srv2.amrtfController.getState().pvw.theme, 'warm');
    assert.equal(srv2.amrtfController.getState().pvw.fontScale, 1.8);
  } finally {
    await srv2.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
