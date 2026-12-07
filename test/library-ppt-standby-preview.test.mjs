import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createPptStageServer } from '../server.mjs';
import { DECK_ACTIONS } from '../src/core/deck-state-machine.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const projectRoot = path.resolve(__dirname, '..');

// 最小合法 1x1 PNG 二進位檔頭與內容
const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64'
);

test('Library PPT Live Preview Route & Slot Slide Contract: /previews/_live_*.png must serve media-pool PNG (never fallback SVG) and standby PVW ignores livePreviewUrl', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ppt-lib-prev-route-'));
  const slidesDir = path.join(tmpDir, 'slides');
  const previewsDir = path.join(tmpDir, 'previews');
  const libraryDir = path.join(tmpDir, 'media-pool');
  fs.mkdirSync(slidesDir, { recursive: true });
  fs.mkdirSync(previewsDir, { recursive: true });
  fs.mkdirSync(path.join(libraryDir, 'slides'), { recursive: true });
  fs.mkdirSync(path.join(libraryDir, 'previews', 'demo_lib_deck'), { recursive: true });

  fs.writeFileSync(path.join(libraryDir, 'slides', 'demo_lib_deck.pptm'), 'mock-pptm');
  fs.writeFileSync(path.join(libraryDir, 'previews', 'demo_lib_deck', 'slide-1.png'), TINY_PNG);
  fs.writeFileSync(path.join(libraryDir, 'previews', 'demo_lib_deck', 'slide-2.png'), TINY_PNG);
  fs.writeFileSync(path.join(libraryDir, 'previews', 'demo_lib_deck', '_meta.json'), JSON.stringify({
    slideCount: 2,
    slideClicks: [0, 0]
  }));
  // 模擬 PowerPoint Worker 將即時截圖寫入 media-pool/previews/_live_pgm.png 與 _live_pvw.png
  fs.writeFileSync(path.join(libraryDir, 'previews', '_live_pgm.png'), TINY_PNG);
  fs.writeFileSync(path.join(libraryDir, 'previews', '_live_pvw.png'), TINY_PNG);

  const srv = await createPptStageServer({
    port: 0,
    mockPpt: true,
    slidesDir,
    previewsDir,
    libraryDir,
    logsDir: path.join(tmpDir, 'logs'),
    webCuesPath: path.join(tmpDir, 'web.json'),
    amrtfCuesPath: path.join(tmpDir, 'amrtf.json')
  });
  const baseUrl = `http://127.0.0.1:${srv.port}`;

  try {
    // 1. 無論前端請求 /previews/_live_pgm.png 或 /media-pool/previews/_live_pgm.png，皆必須回傳 image/png，嚴禁退化為 image/svg+xml 破圖框
    for (const urlPath of [
      '/previews/_live_pgm.png',
      '/previews/_live_pvw.png',
      '/media-pool/previews/_live_pgm.png',
      '/media-pool/previews/_live_pvw.png'
    ]) {
      const res = await fetch(`${baseUrl}${urlPath}`);
      assert.equal(res.status, 200, `${urlPath} 應回傳 HTTP 200`);
      assert.equal(
        res.headers.get('content-type'),
        'image/png',
        `${urlPath} 必須回傳真實 image/png，嚴禁吐出 image/svg+xml 深藍破圖框`
      );
    }

    // 2. 在 empty 待機態將素材庫 PPT 送入 PVW 並跳至第 2 頁，即使收到 SYNC_PPT_RUNTIME 也不得在非 PPT 模式污染 pvw.previewUrl 為破圖路徑
    await srv.handleAction(DECK_ACTIONS.LOAD_PVW, { deckId: 'lib_ppt_demo_lib_deck', slide: 1 });
    await srv.handleAction(DECK_ACTIONS.PVW_GOTO, { slide: 2 });
    const stBeforeCut = srv.stateMachine.getState();
    assert.equal(stBeforeCut.outputMode, 'empty');
    assert.equal(stBeforeCut.pvw.currentSlide, 2);
    assert.match(stBeforeCut.pvw.previewUrl, /^\/media-pool\/previews\/demo_lib_deck\/slide-2\.png/);

    srv.stateMachine.dispatch(DECK_ACTIONS.SYNC_PPT_RUNTIME, {
      slot: 'pvw',
      deckId: 'lib_ppt_demo_lib_deck',
      currentSlide: 2,
      totalSlides: 2,
      clickIndex: 0,
      clickCount: 0,
      livePreviewUrl: '/previews/_live_pvw.png?t=123'
    });
    const stAfterSyncInEmpty = srv.stateMachine.getState();
    assert.match(
      stAfterSyncInEmpty.pvw.previewUrl,
      /^\/media-pool\/previews\/demo_lib_deck\/slide-2\.png/,
      '待機態 (outputMode=empty) 下 PVW 嚴禁被覆寫為 _live_pvw.png'
    );
  } finally {
    await srv.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Live COM Reality (Standby Isolation & Library PPT CUT Round-Trip): PVW_GOTO in empty must NOT show screenClass on DISPLAY2, CUT_SWAP lands on exact slide with valid PNG preview, and CUT back to empty exits screenClass', { skip: process.platform !== 'win32' }, async () => {
  const fixturePpt = path.join(projectRoot, 'test', 'fixtures', 'slides', '01_主講簡報_廣海明月導論.pptx');
  if (!fs.existsSync(fixturePpt)) {
    return;
  }

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ppt-lib-live-com-'));
  const slidesDir = path.join(tmpDir, 'slides');
  const previewsDir = path.join(tmpDir, 'previews');
  const libraryDir = path.join(tmpDir, 'media-pool');
  fs.mkdirSync(slidesDir, { recursive: true });
  fs.mkdirSync(previewsDir, { recursive: true });
  fs.mkdirSync(path.join(libraryDir, 'slides'), { recursive: true });
  fs.mkdirSync(path.join(libraryDir, 'previews'), { recursive: true });

  // 使用唯一檔名避免與現場 PowerPoint COM 單例已開啟之同名簡報撞名鎖死
  const uniqueBase = `lib_standby_verify_${Date.now()}`;
  const libDeckId = `lib_ppt_${uniqueBase}`;
  fs.copyFileSync(fixturePpt, path.join(libraryDir, 'slides', `${uniqueBase}.pptx`));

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

    // 1. 待機態載入常用素材庫 PPT 至 PVW 並跳至第 3 頁
    await srv.handleAction(DECK_ACTIONS.LOAD_PVW, { deckId: libDeckId, slide: 1 });
    const afterGoto = await srv.handleAction(DECK_ACTIONS.PVW_GOTO, { slide: 3 });

    assert.equal(afterGoto.outputMode, 'empty', 'PGM 必須維持 empty 待機中');
    assert.equal(afterGoto.pvw.currentSlide, 3, 'PVW 必須停在第 3 頁');

    // 驗證 PVW 預覽圖為真實 PNG（絕非 SVG 破圖框）
    const pvwImgRes = await fetch(`${baseUrl}${afterGoto.pvw.previewUrl}`);
    assert.equal(pvwImgRes.status, 200);
    assert.equal(pvwImgRes.headers.get('content-type'), 'image/png', 'PVW 第 3 頁預覽圖必須為真實 PNG');

    // 驗證第二螢幕中央最上層絕不可出現 PowerPoint screenClass 放映視窗！
    const probeInStandby = await srv.pptEngine.captureStage(path.join(tmpDir, 'probe-standby.png'));
    assert.notEqual(
      probeInStandby.topCenterClass,
      'screenClass',
      `待機中操作 PVW_GOTO 時，第二螢幕嚴禁偷跑出 PowerPoint screenClass 視窗 (實際: ${probeInStandby.topCenterClass} / ${probeInStandby.topCenterTitle})`
    );

    // 2. 按下 CUT 切換：將第 3 頁推上 PGM 播出
    const afterCutToPgm = await srv.handleAction(DECK_ACTIONS.CUT_SWAP);
    assert.equal(afterCutToPgm.outputMode, 'ppt');
    assert.equal(afterCutToPgm.pgm.currentSlide, 3, 'CUT 上台後 PGM 必須精準停在第 3 頁，不得跳回第 1 頁');
    assert.ok(afterCutToPgm.pgm.previewUrl, 'PGM 必須具備預覽圖 URL');

    const pgmImgRes = await fetch(`${baseUrl}${afterCutToPgm.pgm.previewUrl}`);
    assert.equal(pgmImgRes.status, 200);
    assert.equal(
      pgmImgRes.headers.get('content-type'),
      'image/png',
      `PGM 即時預覽圖 (${afterCutToPgm.pgm.previewUrl}) 必須回傳真實 image/png，嚴禁吐出 SVG 破圖框`
    );

    const probeOnPgm = await srv.pptEngine.captureStage(path.join(tmpDir, 'probe-pgm.png'));
    assert.equal(probeOnPgm.topCenterClass, 'screenClass', 'CUT 上台後第二螢幕中央最上層必須為 PowerPoint screenClass 放映視窗');
    assert.ok(probeOnPgm.nonBlankSamples > 10, '第二螢幕第 3 頁必須有真實非空白像素');

    // 3. 再次按下 CUT 切換：從 PGM 退回 empty 待機中，驗證放映視窗徹底退出不殘留！
    const afterCutBackEmpty = await srv.handleAction(DECK_ACTIONS.CUT_SWAP);
    assert.equal(afterCutBackEmpty.outputMode, 'empty');
    assert.equal(afterCutBackEmpty.pvw.currentSlide, 3, '退回 PVW 後仍須記憶第 3 頁');

    await new Promise((r) => setTimeout(r, 350));
    const probeBackEmpty = await srv.pptEngine.captureStage(path.join(tmpDir, 'probe-back-empty.png'));
    assert.notEqual(
      probeBackEmpty.topCenterClass,
      'screenClass',
      `CUT 退回待機中後，PowerPoint screenClass 視窗必須徹底收合退出，嚴禁殘留於第二螢幕 (實際: ${probeBackEmpty.topCenterClass})`
    );

    const pvwImgBackRes = await fetch(`${baseUrl}${afterCutBackEmpty.pvw.previewUrl}`);
    assert.equal(pvwImgBackRes.status, 200);
    assert.equal(pvwImgBackRes.headers.get('content-type'), 'image/png', '退回 PVW 後預覽圖必須維持清晰 PNG');
  } finally {
    if (prevNoBrowser === undefined) delete process.env.NO_BROWSER;
    else process.env.NO_BROWSER = prevNoBrowser;
    if (srv) await srv.close();
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch { }
  }
});
