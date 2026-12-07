import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'url';
import { createPptStageServer } from '../server.mjs';
import { DECK_ACTIONS } from '../src/core/deck-state-machine.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const projectRoot = path.resolve(__dirname, '..');

test('PPTM Macro Contract (Mock Mode): clicking run_macro hotspot on PVW (standby) & unlocked PGM triggers macro without advancing slide', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pptm-macro-mock-'));
  const slidesDir = path.join(tmpDir, 'slides');
  const libraryDir = path.join(tmpDir, 'media-pool');
  fs.mkdirSync(slidesDir, { recursive: true });
  fs.mkdirSync(path.join(libraryDir, 'slides'), { recursive: true });
  fs.mkdirSync(path.join(libraryDir, 'previews', 'mock_clock'), { recursive: true });
  fs.writeFileSync(path.join(libraryDir, 'slides', 'mock_clock.pptm'), 'mock-pptm');
  fs.writeFileSync(path.join(libraryDir, '_manifest.json'), JSON.stringify({
    titles: {},
    pptMeta: {
      mock_clock: {
        deckId: 'mock_clock',
        fileName: 'mock_clock.pptm',
        slideCount: 10,
        slideClicks: new Array(10).fill(0)
      }
    }
  }));

  const srv = await createPptStageServer({
    port: 0,
    mockPpt: true,
    slidesDir,
    previewsDir: path.join(tmpDir, 'previews'),
    libraryDir,
    logsDir: path.join(tmpDir, 'logs'),
    webCuesPath: path.join(tmpDir, 'web.json'),
    amrtfCuesPath: path.join(tmpDir, 'amrtf.json')
  });
  const baseUrl = `http://127.0.0.1:${srv.port}`;

  try {
    srv.pptEngine.mockHotspots = [
      {
        deckId: 'mock_clock',
        xMin: 0.7,
        xMax: 0.99,
        yMin: 0.03,
        yMax: 0.22,
        kind: 'run_macro',
        macroName: 'StartClockForCurrentPresentation',
        livePreviewUrl: '/media-pool/previews/_live_pvw.png?t=999'
      }
    ];

    // 1. 待機態 (outputMode === 'empty') 在 PVW 跳第 8 頁並點擊右上時間巨集
    await srv.handleAction(DECK_ACTIONS.LOAD_PVW, { deckId: 'lib_ppt_mock_clock', slide: 1 });
    await srv.handleAction(DECK_ACTIONS.PVW_GOTO, { slide: 8 });
    assert.equal(srv.stateMachine.getState().outputMode, 'empty');
    assert.equal(srv.stateMachine.getState().pvw.currentSlide, 8);

    const pvwClick = await fetch(`${baseUrl}/api/monitor/mouse`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ slot: 'pvw', eventType: 'click', normX: 0.89, normY: 0.11 })
    }).then((r) => r.json());

    assert.equal(pvwClick.ok, true);
    assert.equal(pvwClick.hit, true);
    assert.equal(pvwClick.kind, 'run_macro');
    assert.equal(pvwClick.macroName, 'StartClockForCurrentPresentation');
    assert.equal(pvwClick.targetSlide, 8, 'PVW 觸發右上時間巨集時絕不可誤翻下一頁');
    assert.equal(pvwClick.state.pvw.currentSlide, 8);
    assert.equal(pvwClick.state.pvw.macroActive, true);
    assert.equal(pvwClick.state.pvw.previewUrl, '/media-pool/previews/_live_pvw.png?t=999');

    // 2. CUT 上 PGM 並切至第 9 頁，解鎖 PGM 後點擊右上時間巨集：必須停在第 9 頁絕不變第 10 頁！
    await srv.handleAction(DECK_ACTIONS.CUT_SWAP);
    await srv.handleAction(DECK_ACTIONS.PGM_GOTO, { slide: 9 });
    await srv.handleAction(DECK_ACTIONS.TOGGLE_MONITOR_MOUSE_LOCK, { slot: 'pgm' });
    srv.pptEngine.mockHotspots[0].livePreviewUrl = '/media-pool/previews/_live_pgm.png?t=1000';

    const pgmClick = await fetch(`${baseUrl}/api/monitor/mouse`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ slot: 'pgm', eventType: 'click', normX: 0.891, normY: 0.109 })
    }).then((r) => r.json());

    assert.equal(pgmClick.ok, true);
    assert.equal(pgmClick.hit, true);
    assert.equal(pgmClick.kind, 'run_macro');
    assert.equal(pgmClick.macroName, 'StartClockForCurrentPresentation');
    assert.equal(pgmClick.targetSlide, 9, 'PGM 觸發右上時間巨集時必須停在第 9 頁，嚴禁誤翻為第 10 頁');
    assert.equal(pgmClick.state.pgm.currentSlide, 9);
    assert.equal(pgmClick.state.pgm.macroActive, true);

    // 3. 防詐屍競態守衛：PVW 目前已是 empty，延遲回報的 SYNC_PPT_RUNTIME 絕不可把 empty 槽位復活為 PPT
    assert.equal(srv.stateMachine.getState().pvw.type, 'empty');
    srv.stateMachine.dispatch(DECK_ACTIONS.SYNC_PPT_RUNTIME, {
      slot: 'pvw',
      deckId: 'lib_ppt_mock_clock',
      currentSlide: 8,
      livePreviewUrl: '/media-pool/previews/_stale_pvw.png',
      macroActive: true
    });
    assert.equal(srv.stateMachine.getState().pvw.type, 'empty', 'SYNC_PPT_RUNTIME 不可將 empty 的 PVW 復活成 PPT');

    // 4. 若目標槽位已換成別的簡報，過時 deckId 的 SYNC_PPT_RUNTIME 亦不可覆蓋新簡報
    srv.stateMachine.dispatch(DECK_ACTIONS.SYNC_PPT_RUNTIME, {
      slot: 'pgm',
      deckId: 'lib_ppt_nonexistent_other',
      currentSlide: 1,
      livePreviewUrl: '/media-pool/previews/_wrong_deck.png',
      macroActive: true
    });
    assert.equal(srv.stateMachine.getState().pgm.deckId, 'lib_ppt_mock_clock');
    assert.equal(srv.stateMachine.getState().pgm.currentSlide, 9);
  } finally {
    await srv.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Live COM Reality (.pptm Clock & Countdown Macro): PVW standby & PGM unlocked click trigger VB macro without advancing slide and refresh live PNG', { skip: process.platform !== 'win32' }, async () => {
  const realPptmSource = path.join(projectRoot, 'assets', 'media-pool', 'slides', '2611一般八屆-課表.pptm');
  if (!fs.existsSync(realPptmSource)) {
    return;
  }

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pptm-live-macro-'));
  const slidesDir = path.join(tmpDir, 'slides');
  const previewsDir = path.join(tmpDir, 'previews');
  const libraryDir = path.join(tmpDir, 'media-pool');
  const uniqueBase = `macro_clock_verify_${Date.now()}`;
  const libDeckId = `lib_ppt_${uniqueBase}`;

  fs.mkdirSync(slidesDir, { recursive: true });
  fs.mkdirSync(previewsDir, { recursive: true });
  fs.mkdirSync(path.join(libraryDir, 'slides'), { recursive: true });
  fs.mkdirSync(path.join(libraryDir, 'previews'), { recursive: true });

  fs.copyFileSync(realPptmSource, path.join(libraryDir, 'slides', `${uniqueBase}.pptm`));
  const realPreviewCache = path.join(projectRoot, 'assets', 'media-pool', 'previews', '2611一般八屆-課表');
  if (fs.existsSync(realPreviewCache)) {
    fs.cpSync(realPreviewCache, path.join(libraryDir, 'previews', uniqueBase), { recursive: true });
  }

  const prevNoBrowser = process.env.NO_BROWSER;
  process.env.NO_BROWSER = '1';

  let srv = null;
  try {
    srv = await createPptStageServer({
      port: 0,
      mockPpt: false,
      slidesDir,
      previewsDir,
      libraryDir,
      logsDir: path.join(tmpDir, 'logs'),
      webCuesPath: path.join(tmpDir, 'web.json'),
      amrtfCuesPath: path.join(tmpDir, 'amrtf.json')
    });
    const baseUrl = `http://127.0.0.1:${srv.port}`;

    // === 情境 A：待機態 (empty) 在 PVW 第 8 頁點擊右上角「現在時間」===
    await srv.handleAction(DECK_ACTIONS.LOAD_PVW, { deckId: libDeckId, slide: 1 });
    await srv.handleAction(DECK_ACTIONS.PVW_GOTO, { slide: 8 });

    const pvwClickRes = await fetch(`${baseUrl}/api/monitor/mouse`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ slot: 'pvw', eventType: 'click', normX: 0.89, normY: 0.11 })
    }).then((r) => r.json());

    assert.equal(pvwClickRes.ok, true);
    assert.equal(pvwClickRes.hit, true, 'PVW 點擊右上時間必須命中巨集物件');
    assert.equal(pvwClickRes.kind, 'run_macro');
    assert.equal(pvwClickRes.macroName, 'StartClockForCurrentPresentation');
    assert.equal(pvwClickRes.state.outputMode, 'empty', 'PVW 執行時間巨集不得擅自切上 PGM');
    assert.equal(pvwClickRes.state.pvw.currentSlide, 8, 'PVW 必須停留在第 8 頁');
    assert.equal(pvwClickRes.state.pvw.macroActive, true);
    assert.match(pvwClickRes.state.pvw.previewUrl, /\/media-pool\/previews\/_live_pvw\.png\?t=\d+/);

    const pvwPngRes = await fetch(`${baseUrl}${pvwClickRes.state.pvw.previewUrl}`);
    assert.equal(pvwPngRes.status, 200);
    assert.equal(pvwPngRes.headers.get('content-type'), 'image/png', 'PVW 即時圖必須為真實 PNG');

    // 確認副螢幕 / 待機現場絕無被 screenClass 視窗遮擋
    const standbyProbe = await srv.pptEngine.captureStage(path.join(tmpDir, 'probe-pvw-macro.png'));
    assert.notEqual(
      standbyProbe.topCenterClass,
      'screenClass',
      `PVW 執行時鐘巨集時，停泊於螢幕外之預覽視窗嚴禁漏到舞台上 (實際: ${standbyProbe.topCenterClass})`
    );

    // 驗證投影片第 8 頁 clock 文字框已從靜態 "01:41:41" 更新為真實系統時間 HH:MM:SS
    const slide8Texts = await fetch(`${baseUrl}/api/ppt-slide-text`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ deckId: libDeckId, slide: 8 })
    }).then((r) => r.json());
    const hasUpdatedClock8 = (slide8Texts.items || []).some((it) => /^\d{2}:\d{2}:\d{2}$/.test(String(it.text || '').trim()) && String(it.text || '').trim() !== '01:41:41');
    assert.equal(hasUpdatedClock8, true, `第 8 頁時鐘文字必須更新為當前系統時間 (實際: ${JSON.stringify(slide8Texts.items)})`);

    // === 情境 B：CUT 上 PGM 並切至第 9 頁，解鎖 PGM 後點擊右上角「現在時間」===
    await srv.handleAction(DECK_ACTIONS.CUT_SWAP);
    await srv.handleAction(DECK_ACTIONS.PGM_GOTO, { slide: 9 });
    await srv.handleAction(DECK_ACTIONS.TOGGLE_MONITOR_MOUSE_LOCK, { slot: 'pgm' });

    const pgmClickRes = await fetch(`${baseUrl}/api/monitor/mouse`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ slot: 'pgm', eventType: 'click', normX: 0.891, normY: 0.109 })
    }).then((r) => r.json());

    assert.equal(pgmClickRes.ok, true);
    assert.equal(pgmClickRes.hit, true, 'PGM 解鎖後點擊右上時間必須命中巨集物件');
    assert.equal(pgmClickRes.kind, 'run_macro');
    assert.equal(pgmClickRes.macroName, 'StartClockForCurrentPresentation');
    assert.equal(pgmClickRes.state.pgm.currentSlide, 9, 'PGM 點擊右上時間嚴禁誤翻為第 10 頁！');
    assert.equal(pgmClickRes.state.pgm.macroActive, true);
    const prevPgmPreviewUrl = pgmClickRes.state.pgm.previewUrl;
    assert.match(prevPgmPreviewUrl, /\/media-pool\/previews\/_live_pgm\.png\?t=\d+/);

    // 確認第 9 頁時鐘文字已更新為真實 HH:MM:SS，且等待 1.4 秒後 Server 每秒補幀自動推進 previewUrl 時間戳
    const slide9Texts = await fetch(`${baseUrl}/api/ppt-slide-text`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ deckId: libDeckId, slide: 9 })
    }).then((r) => r.json());
    const hasUpdatedClock9 = (slide9Texts.items || []).some((it) => /^\d{2}:\d{2}:\d{2}$/.test(String(it.text || '').trim()) && String(it.text || '').trim() !== '01:41:41');
    assert.equal(hasUpdatedClock9, true, `第 9 頁時鐘文字必須更新為當前系統時間 (實際: ${JSON.stringify(slide9Texts.items)})`);

    await new Promise((r) => setTimeout(r, 1400));
    const refreshedPreviewUrl = srv.stateMachine.getState().pgm.previewUrl;
    assert.notEqual(refreshedPreviewUrl, prevPgmPreviewUrl, '每秒補幀必須自動更新 PGM 即時預覽圖時間戳，反映時鐘跳秒');

    // === 情境 C：跳至第 26 頁點擊「時間到 / 倒數計時」Timer_Click ===
    await srv.handleAction(DECK_ACTIONS.PGM_GOTO, { slide: 26 });
    const cdClickRes = await fetch(`${baseUrl}/api/monitor/mouse`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ slot: 'pgm', eventType: 'click', normX: 0.5, normY: 0.5 })
    }).then((r) => r.json());

    assert.equal(cdClickRes.ok, true);
    assert.equal(cdClickRes.hit, true);
    assert.equal(cdClickRes.kind, 'run_macro');
    assert.equal(cdClickRes.macroName, 'Timer_Click');
    assert.equal(cdClickRes.state.pgm.currentSlide, 26, '第 26 頁觸發倒數巨集不得誤翻為第 27 頁');

    // === 情境 D (trace-20261206-093320 重現)：清回待機 ➔ push-to-flow ➔ CUT 上 PGM ➔ CUT 退回待機 (View.Exit 銷毀無視窗 pres) ➔ 再 CUT 回 PGM 跳第 23 頁 ➔ 點右上角時間巨集 ===
    await srv.handleAction(DECK_ACTIONS.CUT_SWAP);
    assert.equal(srv.stateMachine.getState().outputMode, 'empty');

    const pushFlowRes = await fetch(`${baseUrl}/api/library/push-to-flow`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ libraryId: libDeckId })
    }).then((r) => r.json());
    assert.equal(pushFlowRes.ok, true);
    assert.equal(pushFlowRes.reused, false);
    const flowDeckId = pushFlowRes.runtimeId;
    assert.equal(flowDeckId, uniqueBase);

    await srv.handleAction(DECK_ACTIONS.LOAD_PVW, { deckId: flowDeckId, slide: 1 });
    await srv.handleAction(DECK_ACTIONS.CUT_SWAP);
    assert.equal(srv.stateMachine.getState().outputMode, 'ppt');
    assert.equal(srv.stateMachine.getState().pgm.deckId, flowDeckId);

    // 退回待機 (觸發 Close-SlideShowWindow / View.Exit() 使 PowerPoint 自動釋放無視窗 pres)
    await srv.handleAction(DECK_ACTIONS.CUT_SWAP);
    assert.equal(srv.stateMachine.getState().outputMode, 'empty');

    // 重新 CUT 上 PGM 並跳至第 23 頁
    await srv.handleAction(DECK_ACTIONS.CUT_SWAP);
    assert.equal(srv.stateMachine.getState().outputMode, 'ppt');
    await srv.handleAction(DECK_ACTIONS.PGM_GOTO, { slide: 23 });
    if (!srv.stateMachine.getState().monitorMouse?.pgmInteractive) {
      await srv.handleAction(DECK_ACTIONS.TOGGLE_MONITOR_MOUSE_LOCK, { slot: 'pgm' });
    }

    const reopenClockClick = await fetch(`${baseUrl}/api/monitor/mouse`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ slot: 'pgm', eventType: 'click', normX: 0.8866, normY: 0.1097 })
    }).then((r) => r.json());

    assert.equal(reopenClockClick.ok, true);
    assert.equal(
      reopenClockClick.hit,
      true,
      `退回待機重上台後，點擊第 23 頁右上角時間必須自動復活 COM 並命中巨集 (actual: ${JSON.stringify(reopenClockClick)})`
    );
    assert.equal(reopenClockClick.kind, 'run_macro');
    assert.equal(reopenClockClick.macroName, 'StartClockForCurrentPresentation');
    assert.equal(reopenClockClick.state.pgm.currentSlide, 23);
    assert.equal(reopenClockClick.state.pgm.macroActive, true);

    const slide23Texts = await fetch(`${baseUrl}/api/ppt-slide-text`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ deckId: flowDeckId, slide: 23 })
    }).then((r) => r.json());
    const hasUpdatedClock23 = (slide23Texts.items || []).some(
      (it) => /^\d{2}:\d{2}:\d{2}$/.test(String(it.text || '').trim()) && String(it.text || '').trim() !== '01:41:41'
    );
    assert.equal(
      hasUpdatedClock23,
      true,
      `第 23 頁時鐘文字必須更新為當前系統時間 (實際: ${JSON.stringify(slide23Texts.items)})`
    );
  } finally {
    if (prevNoBrowser === undefined) delete process.env.NO_BROWSER;
    else process.env.NO_BROWSER = prevNoBrowser;
    if (srv) await srv.close();
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch { }
  }
});
