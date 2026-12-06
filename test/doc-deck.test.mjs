// ============================================================================
// 📄 Test Suite: PDF / Word 雙軌翻頁、滿寬分段、Zoom to Cursor 與加密攔截閉環
// ============================================================================

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  DOC_CANVAS_WIDTH,
  DOC_CANVAS_HEIGHT,
  resolveDefaultDocViewMode,
  normalizeDocViewMode,
  computeDocPageLayout,
  clampDocZoomPan,
  computeZoomToCursor,
  formatDocSegmentBadge,
  buildDocModeSegmentModel
} from '../src/core/doc-deck-logic.mjs';
import { DeckStateMachine, DECK_ACTIONS } from '../src/core/deck-state-machine.mjs';
import { resolveMonitorMouseDecision } from '../src/core/monitor-mouse-logic.mjs';
import {
  filterLibraryItems,
  getLibraryTypeBadge,
  resolveShotboxPadAction,
  computeShotboxPadStatus
} from '../src/core/shotbox-pool-logic.mjs';
import { createPptStageServer } from '../server.mjs';

function makeTempWorkspace() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'stagedeck-doc-test-'));
  return {
    root,
    slidesDir: path.join(root, 'slides'),
    docsDir: path.join(root, 'docs'),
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

function buildTestPdfBuffer(pages = [{ width: 595.28, height: 841.89 }], { encrypted = false } = {}) {
  const kidsRefs = pages.map((_, idx) => `${3 + idx} 0 R`).join(' ');
  const objs = [
    '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
    `2 0 obj\n<< /Type /Pages /Kids [ ${kidsRefs} ] /Count ${pages.length} >>\nendobj\n`
  ];
  pages.forEach((p, idx) => {
    objs.push(`${3 + idx} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${p.width} ${p.height}] >>\nendobj\n`);
  });
  let body = '%PDF-1.4\n';
  for (const o of objs) body += o;
  if (encrypted) {
    body += '99 0 obj\n<< /Filter /Standard /V 2 /Encrypt 99 0 R >>\nendobj\n';
    body += 'trailer\n<< /Root 1 0 R /Encrypt 99 0 R >>\n%%EOF\n';
  } else {
    body += 'trailer\n<< /Root 1 0 R >>\n%%EOF\n';
  }
  return Buffer.from(body, 'utf8');
}

test('[Doc-1] 0-DOM 智慧預設模式、直式 A4 73.5% 舒適滿寬兩段 15% 重疊與 Zoom to Cursor 夾持', () => {
  assert.equal(resolveDefaultDocViewMode(1920, 1080), 'fit-page');
  assert.equal(resolveDefaultDocViewMode(595.28, 841.89), 'fit-width');

  const layout = computeDocPageLayout({ pageWidth: 595.28, pageHeight: 841.89, viewMode: 'fit-width' });
  assert.equal(layout.segmentCount, 2);
  assert.equal(layout.clickCount, 1);
  assert.ok(Math.abs(layout.baseWidth - DOC_CANVAS_WIDTH * 0.735) < 0.01);
  assert.equal(layout.segments[0].baseTop, 0);
  const overlapPx = layout.segments[0].baseTop + DOC_CANVAS_HEIGHT - (layout.segments[1].baseTop + layout.baseHeight) * 0;
  const realOverlap = DOC_CANVAS_HEIGHT - (layout.baseHeight + layout.segments[1].baseTop) + (layout.baseHeight - DOC_CANVAS_HEIGHT);
  // 上半頁顯示 [0, 1080]，下半頁顯示 [baseHeight - 1080, baseHeight]，重疊區 = 2*1080 - baseHeight
  const overlapRatio = (2 * DOC_CANVAS_HEIGHT - layout.baseHeight) / DOC_CANVAS_HEIGHT;
  assert.ok(overlapRatio >= 0.14 && overlapRatio <= 0.17, `直式 A4 重疊比例應約 15% (實際=${(overlapRatio * 100).toFixed(2)}%)`);
  assert.ok(overlapPx > 0 && realOverlap > 0);

  // Zoom to Cursor：放大至 2.5x 後游標焦點維持穩定且絕不越界
  const slot = {
    pageWidth: 1920,
    pageHeight: 1080,
    viewMode: 'fit-page',
    clickIndex: 0,
    zoom: 1.0,
    panX: 0,
    panY: 0
  };
  const z1 = computeZoomToCursor({ stateSlot: slot, targetZoom: 2.5, cursorNormX: 0.75, cursorNormY: 0.25 });
  assert.equal(z1.zoom, 2.5);
  assert.ok(z1.left <= 0 && z1.left >= DOC_CANVAS_WIDTH - z1.width);
  assert.ok(z1.top <= 0 && z1.top >= DOC_CANVAS_HEIGHT - z1.height);

  // 超過上下限應嚴格夾持在 [1.0, 4.0]
  const clampedMax = clampDocZoomPan({ pageWidth: 1920, pageHeight: 1080, viewMode: 'fit-page', zoom: 9.5, panX: -99999, panY: 99999 });
  assert.equal(clampedMax.zoom, 4.0);
  assert.equal(clampedMax.left, DOC_CANVAS_WIDTH - clampedMax.width);
  assert.equal(clampedMax.top, 0);

  assert.equal(formatDocSegmentBadge({ viewMode: 'fit-width', clickCount: 1, clickIndex: 0 }), '上半頁 (1/2)');
  assert.equal(formatDocSegmentBadge({ viewMode: 'fit-width', clickCount: 1, clickIndex: 1 }), '下半頁 (2/2)');
  assert.equal(formatDocSegmentBadge({ viewMode: 'fit-page', clickCount: 0, clickIndex: 0 }), '整頁模式');

  // 兩段式/三段式模式按鈕模型：直式頁面未指定 viewMode 時預設 fit-width；fit-page 時隱藏分段徽章
  const mPortraitDefault = buildDocModeSegmentModel({ pageWidth: 595.28, pageHeight: 841.89 });
  assert.deepEqual(mPortraitDefault, {
    mode: 'fit-width',
    fitPageActive: false,
    fitWidthActive: true,
    fitFullActive: false,
    showSegmentBadge: true
  });
  const mFitPage = buildDocModeSegmentModel({ pageWidth: 595.28, pageHeight: 841.89, viewMode: 'fit-page' });
  assert.deepEqual(mFitPage, {
    mode: 'fit-page',
    fitPageActive: true,
    fitWidthActive: false,
    fitFullActive: false,
    showSegmentBadge: false
  });
});

test('[Doc-1b] 0-DOM 「🖥️ 滿版 (fit-full)」100% 滿寬幾何、直式 A4 3 段切分與 16:9 單段滿版', () => {
  assert.equal(normalizeDocViewMode('fit-full', 595.28, 841.89), 'fit-full');

  const a4Full = computeDocPageLayout({ pageWidth: 595.28, pageHeight: 841.89, viewMode: 'fit-full' });
  assert.equal(a4Full.viewMode, 'fit-full');
  assert.equal(a4Full.baseWidth, 1920);
  assert.equal(a4Full.baseLeft, 0);
  assert.equal(a4Full.segmentCount, 3);
  assert.equal(a4Full.clickCount, 2);
  assert.equal(a4Full.segments[0].baseTop, 0);
  assert.ok(Math.abs(a4Full.baseHeight - (1920 / (595.28 / 841.89))) < 0.05);
  assert.ok(Math.abs(a4Full.segments[2].baseTop - (1080 - a4Full.baseHeight)) < 0.01);

  const landscapeFull = computeDocPageLayout({ pageWidth: 1920, pageHeight: 1080, viewMode: 'fit-full' });
  assert.equal(landscapeFull.segmentCount, 1);
  assert.equal(landscapeFull.baseWidth, 1920);
  assert.equal(landscapeFull.baseLeft, 0);
  assert.equal(landscapeFull.segments[0].baseTop, 0);

  assert.equal(formatDocSegmentBadge({ viewMode: 'fit-full', clickCount: 2, clickIndex: 0 }), '分段 1/3');
  assert.equal(formatDocSegmentBadge({ viewMode: 'fit-full', clickCount: 0, clickIndex: 0 }), '滿版模式');

  const mFitFull = buildDocModeSegmentModel({ viewMode: 'fit-full', pageWidth: 595, pageHeight: 842 });
  assert.deepEqual(mFitFull, {
    mode: 'fit-full',
    fitPageActive: false,
    fitWidthActive: false,
    fitFullActive: true,
    showSegmentBadge: true
  });
});

test('[Doc-2] DeckStateMachine：空槽文案「尚未載入文件」、上下半頁翻頁復位 100%、PVW 放大 CUT 推上 PGM 與自動鎖回', () => {
  const docPool = [
    {
      id: 'word_講稿',
      type: 'word',
      fileName: '講稿.docx',
      title: '講稿',
      slideCount: 2,
      pdfUrl: '/previews/word_講稿/document.pdf',
      defaultViewMode: 'fit-width',
      slides: [
        { index: 1, width: 595.28, height: 841.89, clickCount: 0, previewUrl: '/previews/word_講稿/slide-1.png' },
        { index: 2, width: 595.28, height: 841.89, clickCount: 0, previewUrl: '/previews/word_講稿/slide-2.png' }
      ]
    },
    {
      id: 'pdf_簡報檔',
      type: 'pdf',
      fileName: '簡報檔.pdf',
      title: '簡報檔',
      slideCount: 2,
      pdfUrl: '/docs/簡報檔.pdf',
      defaultViewMode: 'fit-page',
      slides: [
        { index: 1, width: 1920, height: 1080, clickCount: 0, previewUrl: '/previews/pdf_簡報檔/slide-1.png' },
        { index: 2, width: 1920, height: 1080, clickCount: 0, previewUrl: '/previews/pdf_簡報檔/slide-2.png' }
      ]
    }
  ];

  const sm = new DeckStateMachine({ cleanColdBoot: true, docPool });
  let s = sm.getState();
  assert.equal(s.pgm.title, '尚未載入文件');
  assert.equal(s.pvw.title, '尚未載入文件');

  // 1. 載入直式 Word 至 PVW -> 預設 fit-width (clickCount = 1)
  s = sm.dispatch(DECK_ACTIONS.LOAD_PVW, { deckId: 'word_講稿' });
  assert.equal(s.pvw.type, 'word');
  assert.equal(s.pvw.viewMode, 'fit-width');
  assert.equal(s.pvw.currentSlide, 1);
  assert.equal(s.pvw.clickIndex, 0);
  assert.equal(s.pvw.clickCount, 1);
  assert.equal(s.pvw.zoom, 1);

  // 2. 在 PVW 放大對位後翻下一段，zoom 必須自動歸回 100%
  s = sm.dispatch(DECK_ACTIONS.DOC_SET_ZOOM_PAN, { slot: 'pvw', targetZoom: 2.5, cursorNormX: 0.6, cursorNormY: 0.3 });
  assert.equal(s.pvw.zoom, 2.5);
  s = sm.dispatch(DECK_ACTIONS.PVW_NEXT);
  assert.equal(s.pvw.currentSlide, 1);
  assert.equal(s.pvw.clickIndex, 1, '第 1 下 PVW_NEXT 應進入第 1 頁下半頁');
  assert.equal(s.pvw.zoom, 1, '翻段後應自動回歸 100% 視角');

  // 再按下一頁進第 2 頁上半，按上一頁回第 1 頁下半
  s = sm.dispatch(DECK_ACTIONS.PVW_NEXT);
  assert.equal(s.pvw.currentSlide, 2);
  assert.equal(s.pvw.clickIndex, 0);
  s = sm.dispatch(DECK_ACTIONS.PVW_PREV);
  assert.equal(s.pvw.currentSlide, 1);
  assert.equal(s.pvw.clickIndex, 1);

  // 3. 在 PVW 預先放大構圖後按 CUT_SWAP 推上 PGM，構圖無損保留且 PGM 自動鎖回互動鎖
  s = sm.dispatch(DECK_ACTIONS.SET_MONITOR_MOUSE_LOCK, { slot: 'pgm', interactive: true });
  s = sm.dispatch(DECK_ACTIONS.DOC_SET_ZOOM_PAN, { slot: 'pvw', targetZoom: 2.2, cursorNormX: 0.4, cursorNormY: 0.7 });
  const expectedZoom = s.pvw.zoom;
  const expectedPanX = s.pvw.panX;
  const expectedPanY = s.pvw.panY;

  s = sm.dispatch(DECK_ACTIONS.CUT_SWAP);
  assert.equal(s.outputMode, 'doc');
  assert.equal(s.pgm.deckId, 'word_講稿');
  assert.equal(s.pgm.clickIndex, 1);
  assert.equal(s.pgm.zoom, expectedZoom);
  assert.equal(s.pgm.panX, expectedPanX);
  assert.equal(s.pgm.panY, expectedPanY);
  assert.equal(s.monitorMouse.pgmInteractive, false, 'CUT 切換後 PGM 互動鎖必須自動鎖回');

  // PGM 未解鎖前滑鼠滾輪應攔截
  const blockedWheel = resolveMonitorMouseDecision({ state: s, slot: 'pgm', eventType: 'wheel', deltaY: -120 });
  assert.equal(blockedWheel.allowed, false);
  assert.equal(blockedWheel.reason, 'locked');

  // 4. 切換為整頁模式後重置 zoom 與分段；連續指定 fit-page 必須冪等不跳回半頁
  s = sm.dispatch(DECK_ACTIONS.DOC_SET_VIEW_MODE, { slot: 'pgm', viewMode: 'fit-page' });
  assert.equal(s.pgm.viewMode, 'fit-page');
  assert.equal(s.pgm.clickCount, 0);
  assert.equal(s.pgm.zoom, 1);

  s = sm.dispatch(DECK_ACTIONS.DOC_SET_VIEW_MODE, { slot: 'pgm', viewMode: 'fit-page' });
  assert.equal(s.pgm.viewMode, 'fit-page', '連續點擊「整頁」必須冪等保持 fit-page，絕不跳回半頁');
  assert.equal(s.pgm.clickCount, 0);

  s = sm.dispatch(DECK_ACTIONS.DOC_SET_VIEW_MODE, { slot: 'pgm', viewMode: 'fit-width' });
  assert.equal(s.pgm.viewMode, 'fit-width');
  assert.equal(s.pgm.clickCount, 1);

  // 5. 切換為「滿版 (fit-full)」：直式 A4 3 段翻頁 (0 -> 1 -> 2 -> 第 2 頁)，以及無指定 viewMode 的三段循環 toggle
  s = sm.dispatch(DECK_ACTIONS.DOC_SET_VIEW_MODE, { slot: 'pgm', viewMode: 'fit-full' });
  assert.equal(s.pgm.viewMode, 'fit-full');
  assert.equal(s.pgm.currentSlide, 1);
  assert.equal(s.pgm.clickIndex, 0);
  assert.equal(s.pgm.clickCount, 2);

  s = sm.dispatch(DECK_ACTIONS.PGM_NEXT);
  assert.equal(s.pgm.currentSlide, 1);
  assert.equal(s.pgm.clickIndex, 1);

  s = sm.dispatch(DECK_ACTIONS.PGM_NEXT);
  assert.equal(s.pgm.currentSlide, 1);
  assert.equal(s.pgm.clickIndex, 2);

  s = sm.dispatch(DECK_ACTIONS.PGM_NEXT);
  assert.equal(s.pgm.currentSlide, 2);
  assert.equal(s.pgm.clickIndex, 0);

  // 無指定 viewMode 應從 fit-full 切回 fit-page
  s = sm.dispatch(DECK_ACTIONS.DOC_SET_VIEW_MODE, { slot: 'pgm' });
  assert.equal(s.pgm.viewMode, 'fit-page');
});

test('[Doc-3] Mock 伺服器閉環：加密 PDF/Word 400 攔截、同名三格式並存、「📑 文件」分類與 6 宮格觸發及靜態路由', async () => {
  const ws = makeTempWorkspace();
  const srv = await createPptStageServer({ port: 0, mockPpt: true, ...ws });
  try {
    const baseUrl = `http://127.0.0.1:${srv.port}`;

    // 1. 加密 PDF 上傳應被攔截回傳 400 PASSWORD_PROTECTED，且不可留下髒檔
    const encPdf = buildTestPdfBuffer([{ width: 595, height: 842 }], { encrypted: true });
    const encRes = await fetch(`${baseUrl}/api/upload-media?filename=${encodeURIComponent('加密講義.pdf')}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream' },
      body: encPdf
    });
    const encJson = await encRes.json();
    assert.equal(encRes.status, 400);
    assert.equal(encJson.ok, false);
    assert.equal(encJson.code, 'PASSWORD_PROTECTED');
    assert.equal(fs.existsSync(path.join(ws.docsDir, '加密講義.pdf')), false);

    // 2. 同名「課表.pptx」「課表.pdf」「課表.docx」同時匯入永久素材池與流程，三者零衝突並存
    fs.mkdirSync(ws.slidesDir, { recursive: true });
    fs.writeFileSync(path.join(ws.slidesDir, '課表.pptx'), Buffer.from('mock-pptx'));
    await srv.handleAction(DECK_ACTIONS.REFRESH_POOLS);
    const upPdf = await fetch(`${baseUrl}/api/library/upload?filename=${encodeURIComponent('課表.pdf')}&bindPad=1`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream' },
      body: buildTestPdfBuffer([{ width: 1920, height: 1080 }, { width: 1920, height: 1080 }])
    });
    const upPdfJson = await upPdf.json();
    assert.equal(upPdfJson.ok, true);
    assert.equal(upPdfJson.libraryId, 'lib_pdf_課表');

    const upDocx = await fetch(`${baseUrl}/api/library/upload?filename=${encodeURIComponent('課表.docx')}&bindPad=2`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream' },
      body: Buffer.from('mock-docx-content')
    });
    const upDocxJson = await upDocx.json();
    assert.equal(upDocxJson.ok, true);
    assert.equal(upDocxJson.libraryId, 'lib_word_課表');

    await fetch(`${baseUrl}/api/library/import-item`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ type: 'ppt', id: '課表' })
    });

    const stRes = await fetch(`${baseUrl}/api/state`);
    const stJson = await stRes.json();
    const libPool = stJson.state.libraryPool;

    // 驗證「📑 文件 (cat = 'ppt')」分類可一次篩出 PPT + PDF + WORD 三色標籤
    const docsInLib = filterLibraryItems(libPool, 'ppt', '');
    assert.equal(docsInLib.length, 3);
    assert.equal(getLibraryTypeBadge('ppt').tone, 'ppt');
    assert.equal(getLibraryTypeBadge('pdf').tone, 'pdf');
    assert.equal(getLibraryTypeBadge('word').tone, 'word');

    // 驗證 6 宮格 Pad 1 (PDF) 與 Pad 2 (WORD) 動作解析與狀態燈號
    const pad1Act = resolveShotboxPadAction({
      padId: 1,
      shotboxConfig: stJson.state.shotbox,
      libraryItems: libPool
    });
    assert.equal(pad1Act.action, 'TRIGGER_PVW');
    assert.equal(pad1Act.item.id, 'lib_pdf_課表');

    // 推入流程並直接播出 Word，驗證 Tally 亮燈與靜態 PDF/PDF.js 路由
    const pushRes = await fetch(`${baseUrl}/api/library/push-to-flow`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ libraryId: 'lib_word_課表' })
    });
    const pushJson = await pushRes.json();
    assert.equal(pushJson.ok, true);
    assert.equal(pushJson.type, 'word');
    assert.equal(pushJson.runtimeId, 'word_課表');

    const pgmState = await srv.handleAction(DECK_ACTIONS.LOAD_PGM, { deckId: 'word_課表' });
    assert.equal(pgmState.outputMode, 'doc');
    assert.equal(pgmState.pgm.viewMode, 'fit-width');
    const pad2Status = computeShotboxPadStatus({
      item: libPool.find((x) => x.id === 'lib_word_課表'),
      state: pgmState
    });
    assert.equal(pad2Status, 'pgm');

    // 驗證靜態路由與 HTTP 416 Range 防護
    const pdfJsRes = await fetch(`${baseUrl}/vendor/pdfjs/pdf.mjs`);
    assert.equal(pdfJsRes.status, 200);
    const wordPdfRes = await fetch(`${baseUrl}/previews/word_課表/document.pdf`);
    assert.equal(wordPdfRes.status, 200);
    assert.equal(wordPdfRes.headers.get('content-type'), 'application/pdf');
    const badRangeRes = await fetch(`${baseUrl}/media-pool/docs/${encodeURIComponent('課表.pdf')}`, {
      headers: { Range: 'bytes=500-100' }
    });
    assert.equal(badRangeRes.status, 416);
  } finally {
    await srv.close();
    try { fs.rmSync(ws.root, { recursive: true, force: true }); } catch {}
  }
});
