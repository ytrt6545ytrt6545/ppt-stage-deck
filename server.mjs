// ============================================================================
// 🚀 PPT Stage Deck Server (雙軌 PPT PGM/PVW 無縫切換 ＋ HTTP 206 零雜訊影片池中樞)
// ============================================================================

import fs from 'fs';
import path from 'path';
import http from 'http';
import os from 'os';
import { spawn } from 'child_process';
import { monitorEventLoopDelay } from 'perf_hooks';
import { fileURLToPath, pathToFileURL } from 'url';
import { WebSocketServer, WebSocket } from 'ws';
import { DeckStateMachine, DECK_ACTIONS } from './src/core/deck-state-machine.mjs';
import { MediaPoolManager } from './src/core/media-pool-manager.mjs';
import { LibraryPoolStore } from './src/core/library-pool-store.mjs';
import { PptComEngine } from './src/core/ppt-com-engine.mjs';
import { DocConvertEngine } from './src/core/doc-convert-engine.mjs';
import { isDocType, resolveDocTypeByExt } from './src/core/doc-deck-logic.mjs';
import { Updater } from './src/core/updater.mjs';
import { AmrtfBridge } from './src/core/amrtf-bridge.mjs';
import { AmrtfNativeController } from './src/core/amrtf-native-controller.mjs';
import { AmrtfCueStore } from './src/core/amrtf-cue-store.mjs';
import { buildAmrtfLessonCue, AMRTF_SERIES_CATALOG } from './src/core/amrtf-series-catalog.mjs';
import { AmrtfLessonRegistry } from './src/core/amrtf-lesson-registry.mjs';
import { AmrtfPageChecker } from './src/core/amrtf-page-check.mjs';
import { SystemAudioRecorder } from './src/core/system-audio-recorder.mjs';
import { WebCueStore } from './src/core/web-cue-store.mjs';
import { parseWebCueInput } from './src/core/web-cue-parser.mjs';
import { WebStageController } from './src/core/web-stage-controller.mjs';
import { LamrimQueryBridge } from './src/core/lamrim-query-bridge.mjs';
import { FlightRecorder } from './src/core/flight-recorder.mjs';
import { Blackbox } from './src/core/blackbox.mjs';
import { diffSummary, summarizeState } from './src/core/blackbox-logic.mjs';
import { VirtualDisplayManager } from './src/core/virtual-display-manager.mjs';
import { resolveEffectiveStageScreen } from './src/core/virtual-display-logic.mjs';
import { resolveMonitorMouseDecision } from './src/core/monitor-mouse-logic.mjs';
import { OverlayCueStore } from './src/core/overlay-cue-store.mjs';
import { OverlayStageEngine } from './src/core/overlay-stage-engine.mjs';
import { createFontInstaller } from './src/core/font-installer.mjs';
import { createOverlayUserAssets } from './src/core/overlay-user-assets.mjs';
import { OVERLAY_LAYOUTS, findOverlayFont, headingFontId, backdropUrl, normalizeOverlayDesign } from './src/core/overlay-design.mjs';
import { ZOrderGuardEngine } from './src/core/zorder-guard-engine.mjs';
import { buildGuardAlertModel } from './src/core/zorder-guard-logic.mjs';
import { tickDskChannels } from './src/core/overlay-logic.mjs';
import { findMatchingLibraryItemForFlow } from './src/core/shotbox-pool-logic.mjs';
import { evaluateSystemHealth, parseTasklistCsvMemoryMap } from './src/core/system-health-logic.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export function getLanIPv4() {
  try {
    const nets = os.networkInterfaces();
    let fallback = '';
    for (const name of Object.keys(nets)) {
      for (const net of nets[name]) {
        if (net.family === 'IPv4' && !net.internal) {
          if (/wi-?fi|wlan|ethernet|乙太/i.test(name)) return net.address;
          if (!fallback) fallback = net.address;
        }
      }
    }
    return fallback || '127.0.0.1';
  } catch {
    return '127.0.0.1';
  }
}

function escapeXml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function buildFallbackSvg(deckId, slideNum) {
  const safeDeckId = escapeXml(deckId);
  const safeSlideNum = escapeXml(slideNum);
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="720" viewBox="0 0 1280 720">
  <rect width="1280" height="720" fill="#0f172a"/>
  <rect x="48" y="48" width="1184" height="624" rx="24" fill="#1e293b" stroke="#0ea5e9" stroke-width="4"/>
  <text x="640" y="320" text-anchor="middle" fill="#f8fafc" font-family="sans-serif" font-size="46" font-weight="bold">${safeDeckId}</text>
  <text x="640" y="410" text-anchor="middle" fill="#38bdf8" font-family="sans-serif" font-size="36">Slide ${safeSlideNum}</text>
</svg>`;
}

export async function listenWithFallback(server, startPort, maxAttempts = 20) {
  const attempts = startPort === 0 ? 1 : Math.max(1, maxAttempts);
  for (let i = 0; i < attempts; i++) {
    const candidatePort = startPort === 0 ? 0 : startPort + i;
    try {
      await new Promise((resolve, reject) => {
        const onError = (err) => {
          server.removeListener('listening', onListening);
          reject(err);
        };
        const onListening = () => {
          server.removeListener('error', onError);
          resolve();
        };
        server.once('error', onError);
        server.once('listening', onListening);
        server.listen(candidatePort, '0.0.0.0');
      });
      return server.address().port;
    } catch (err) {
      if (err && err.code === 'EADDRINUSE' && i + 1 < attempts) {
        console.warn(`[StageDeck] ⚠️ Port ${candidatePort} 已被其他程式佔用，自動順延嘗試 Port ${candidatePort + 1}...`);
        continue;
      }
      throw err;
    }
  }
  throw new Error(`無法在 ${startPort}~${startPort + attempts - 1} 找到可用埠號`);
}

export async function createPptStageServer({
  port = 8890,
  maxPortAttempts = 20,
  mockPpt = false,
  targetDisplay = process.env.TARGET_DISPLAY || '',
  slidesDir = path.join(__dirname, 'assets', 'slides'),
  docsDir = path.join(__dirname, 'assets', 'docs'),
  videosDir = path.join(__dirname, 'assets', 'videos'),
  previewsDir = path.join(__dirname, 'assets', 'previews'),
  imagesDir = path.join(__dirname, 'assets', 'images'),
  audiosDir = path.join(__dirname, 'assets', 'audios'),
  recordingsDir = path.join(__dirname, 'assets', 'recordings'),
  textsDir = path.join(__dirname, 'assets', 'texts'),
  libraryDir = path.join(__dirname, 'assets', 'media-pool'),
  overlayFontDir = path.join(__dirname, 'public', 'fonts'),
  overlayUserDir = path.join(__dirname, 'assets', 'overlay-user'),
  keyVisualDir = path.join(__dirname, 'assets', 'key-visual'),
  webCuesPath = path.join(__dirname, 'assets', 'web-cues', 'cues.json'),
  amrtfCuesPath = path.join(__dirname, 'assets', 'amrtf-cues', 'cues.json'),
  overlayCuesPath = path.join(__dirname, 'assets', 'overlay-cues', 'cues.json'),
  logsDir: requestedLogsDir = '',
  blackboxCapture = !mockPpt && port !== 0,
  blackboxPostRollMs = 5000,
  // 各系列官網最新講次記錄：預設與 cues.json 同目錄；僅在使用預設正式路徑時才於啟動背景抓官網（測試用暫存路徑不連網）
  amrtfLessonStorePath = path.join(path.dirname(amrtfCuesPath), 'series-latest.json'),
  amrtfLessonAutoRefresh = (amrtfCuesPath === path.join(__dirname, 'assets', 'amrtf-cues', 'cues.json')),
  amrtfLessonFetch = globalThis.fetch,
  // 送出前確認官網頁面存在；與背景抓目錄同條件啟用（測試用暫存路徑不連網）
  amrtfPageCheck = amrtfLessonAutoRefresh,
  amrtfWsUrl = '',
  amrtfAutoConnect = false,
  amrtfDir = '',
  amrtfDeskUrl = process.env.AMRTF_DESK_URL || 'https://www.amrtf.org/zh-hant/',
  mockVirtualDisplayDriverInstalled = true,
  mockSingleScreen = false
} = {}) {
  // 測試啟動 (mock / 隨機埠) 未指定目錄時改寫暫存區，避免污染正式 logs/
  const logsDir = requestedLogsDir || (mockPpt || port === 0
    ? fs.mkdtempSync(path.join(os.tmpdir(), 'ppt-stage-logs-'))
    : path.join(__dirname, 'logs'));
  const flightRecorder = new FlightRecorder({ logsDir, retentionDays: 7, maxMemoryEvents: 3000 });
  const blackbox = new Blackbox({
    recorder: flightRecorder,
    logsDir,
    workerScriptPath: path.join(__dirname, 'scripts', 'blackbox-worker.ps1'),
    captureEnabled: blackboxCapture,
    postRollMs: blackboxPostRollMs
  });
  flightRecorder.record('system', 'SERVER_INIT', { port, mockPpt, targetDisplay });
  const loopDelayMonitor = monitorEventLoopDelay({ resolution: 20 });
  loopDelayMonitor.enable();
  const virtualDisplayManager = new VirtualDisplayManager({
    mockMode: mockPpt,
    initialMockDriverInstalled: mockVirtualDisplayDriverInstalled
  });
  const poolManager = new MediaPoolManager({ slidesDir, docsDir, videosDir, previewsDir, imagesDir, audiosDir, recordingsDir, textsDir });
  const libraryStore = new LibraryPoolStore({ libraryDir });
  const pptEngine = new PptComEngine({
    workerScriptPath: path.join(__dirname, 'scripts', 'ppt-com-worker.ps1'),
    mockMode: mockPpt,
    targetDisplay
  });
  const docEngine = new DocConvertEngine({
    workerScriptPath: path.join(__dirname, 'scripts', 'doc-convert-worker.ps1'),
    mockMode: mockPpt
  });
  const overlayEngine = new OverlayStageEngine({
    workerScriptPath: path.join(__dirname, 'scripts', 'overlay-stage-worker.ps1'),
    mockMode: mockPpt,
    targetDisplay
  });
  // 第二螢幕 Z-Order 哨兵：事件驅動（SetWinEventHook）偵測被其他軟體蓋住並立即搶回，互搶時熔斷告警。
  const zorderGuard = new ZOrderGuardEngine({
    workerScriptPath: path.join(__dirname, 'scripts', 'zorder-guard-worker.ps1'),
    mockMode: mockPpt
  });
  zorderGuard.on('event', (evt, guardState) => {
    const alert = buildGuardAlertModel(evt);
    if (!alert) return;
    console.warn(`[ZOrderGuard] ${evt.type}`, evt.by || '', evt.title || '', evt.reactionMs ?? '');
    broadcastEvent('STAGE_ZORDER_ALERT', { alert, guard: guardState });
  });
  const updater = new Updater({ projectRoot: __dirname });

  // 📦 黑盒子：把原本只印在主控台、或被吞掉的失敗一併記下
  for (const [engineName, engine] of [['ppt', pptEngine], ['overlay', overlayEngine]]) {
    const send = engine.sendCommand.bind(engine);
    engine.sendCommand = async (cmd, ...rest) => {
      const res = await send(cmd, ...rest);
      if (res && res.ok === false) flightRecorder.record('engine', `${engineName}:${cmd}`, { error: res.error }, 'error');
      return res;
    };
  }
  const consoleTaps = ['error', 'warn'].map((method) => {
    const original = console[method];
    const tap = (...args) => {
      original.apply(console, args);
      flightRecorder.record('server', `CONSOLE_${method.toUpperCase()}`, {
        message: args.map((a) => (a instanceof Error ? a.stack || a.message : String(a))).join(' ')
      }, method);
    };
    console[method] = tap;
    return { method, original, tap };
  });
  const onUncaught = (err) => {
    flightRecorder.record('server', 'UNCAUGHT_EXCEPTION', { error: err }, 'error');
  };
  process.on('uncaughtExceptionMonitor', onUncaught);
  function stopBlackbox() {
    blackbox.stop();
    process.off('uncaughtExceptionMonitor', onUncaught);
    for (const { method, original, tap } of consoleTaps) {
      if (console[method] === tap) console[method] = original;
    }
  }

  if (!fs.existsSync(keyVisualDir)) {
    fs.mkdirSync(keyVisualDir, { recursive: true });
  }

  let initialKeyVisualUrl = null;
  try {
    const existingKvFiles = fs.readdirSync(keyVisualDir).filter((f) => /\.(png|jpe?g|webp|svg)$/i.test(f));
    if (existingKvFiles.length > 0) {
      initialKeyVisualUrl = `/key-visual/${encodeURIComponent(existingKvFiles[0])}`;
    }
  } catch { }

  if (mockPpt && mockSingleScreen) {
    pptEngine.screenInfo = {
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
    };
  }
  let stagePipVisible = true;
  let currentScreenInfo = resolveEffectiveStageScreen(await pptEngine.start(), { pipVisible: stagePipVisible });
  const screenInfo = currentScreenInfo;
  let pptMetaMap = {};
  let libraryPptMetaMap = {};
  let docMetaMap = {};
  let libraryDocMetaMap = {};

  async function scanAndPrepareDocsInDir(targetDocsDir, targetPreviewsDir, targetMetaMap, isLib = false) {
    if (!targetDocsDir || !fs.existsSync(targetDocsDir)) return;
    const files = fs.readdirSync(targetDocsDir).filter((f) => /\.(pdf|docx|doc)$/i.test(f) && !f.startsWith('~$'));
    for (const fileName of files) {
      const docType = resolveDocTypeByExt(fileName);
      if (!docType) continue;
      const rawBase = fileName.replace(/\.(pdf|docx|doc)$/i, '');
      const docId = `${docType}_${rawBase}`;
      const filePath = path.join(targetDocsDir, fileName);
      const previewDeckDir = path.join(targetPreviewsDir, docId);
      try {
        const res = await docEngine.prepareDocument({
          docId,
          filePath,
          previewDeckDir,
          initialPages: 3,
          onBackgroundComplete: (updatedMeta) => {
            targetMetaMap[docId] = updatedMeta;
            if (isLib) {
              libraryStore.updateDocMeta(targetMetaMap);
              stateMachine.setPools({
                libraryPool: libraryStore.scanAll(libraryPptMetaMap, libraryDocMetaMap)
              });
            } else {
              stateMachine.setPools({
                docPool: poolManager.scanDocs(docMetaMap)
              });
            }
            broadcastState();
          }
        });
        if (res && res.ok && res.meta) {
          targetMetaMap[docId] = res.meta;
        }
      } catch (e) {
        console.warn(`[DocEngine] 預熱掃描警告 (${fileName}):`, e.message);
      }
    }
    if (isLib && files.length > 0 && Object.keys(targetMetaMap).length > 0) {
      libraryStore.updateDocMeta(targetMetaMap);
    }
  }

  if (!mockPpt) {
    const scanRes = await pptEngine.scanAndExport({ slidesDir, previewsDir });
    if (scanRes && scanRes.ok && scanRes.metadata) {
      pptMetaMap = scanRes.metadata;
    }
    try {
      const libPptFiles = fs.existsSync(libraryStore.slidesDir)
        ? fs.readdirSync(libraryStore.slidesDir).filter((f) => /\.(pptx|ppt|ppsx|pptm|ppsm)$/i.test(f) && !f.startsWith('~$'))
        : [];
      if (libPptFiles.length > 0) {
        const libScanRes = await pptEngine.scanAndExport({
          slidesDir: libraryStore.slidesDir,
          previewsDir: libraryStore.previewsDir
        });
        if (libScanRes && libScanRes.ok && libScanRes.metadata) {
          libraryPptMetaMap = libScanRes.metadata;
          libraryStore.updatePptMeta(libraryPptMetaMap);
        }
      }
    } catch (e) {
      console.warn('[LibraryPool] PPT 預熱掃描警告:', e.message);
    }
  }
  await scanAndPrepareDocsInDir(docsDir, previewsDir, docMetaMap, false);
  await scanAndPrepareDocsInDir(libraryStore.docsDir, libraryStore.previewsDir, libraryDocMetaMap, true);

  const initialPptPool = poolManager.scanSlides(pptMetaMap);
  const initialDocPool = poolManager.scanDocs(docMetaMap);
  const initialVideoPool = poolManager.scanVideos();
  const initialImagePool = poolManager.scanImages();
  const initialAudioPool = poolManager.scanAudios();
  const initialTextPool = poolManager.scanTexts();
  const webCueStore = new WebCueStore({ storePath: webCuesPath });
  const initialWebCuePool = webCueStore.loadCues();
  const amrtfLessonRegistry = new AmrtfLessonRegistry({ storePath: amrtfLessonStorePath, fetchImpl: amrtfLessonFetch });
  if (amrtfLessonAutoRefresh) {
    // 背景依序更新過期系列；失敗不影響啟動
    amrtfLessonRegistry.refreshAllStale().catch(() => { });
  }
  const amrtfPageChecker = amrtfPageCheck ? new AmrtfPageChecker({ fetchImpl: amrtfLessonFetch }) : null;
  const reportedMissingPages = new Set();
  // 404 寫進黑盒子錯誤清單；狀態巡檢同一網址只記一次，實際送預覽／播出則每次都記
  function recordMissingPage(page, trigger) {
    if (trigger === 'sweep' && reportedMissingPages.has(page.url)) return;
    reportedMissingPages.add(page.url);
    flightRecorder.record('amrtf', 'PAGE_NOT_FOUND', { title: page.title, url: page.url, trigger }, 'error');
  }
  const amrtfCueStore = new AmrtfCueStore({ storePath: amrtfCuesPath });
  const initialAmrtfCuePool = amrtfCueStore.loadCues();
  const overlayCueStore = new OverlayCueStore({ storePath: overlayCuesPath });
  const initialOverlayCuePool = overlayCueStore.loadCues();
  const initialAmrtfDefaultStyle = amrtfCueStore.loadDefaultStyle();
  const initialTextDefaultStyle = poolManager.loadTextDefaultStyle();
  const initialLibraryPool = libraryStore.scanAll(libraryPptMetaMap, libraryDocMetaMap);
  const initialShotbox = libraryStore.loadShotbox();

  const stateMachine = new DeckStateMachine({
    cleanColdBoot: true, // 長官鐵律：現場伺服器開機預設為純淨雙空槽 (STANDBY)，PGM 與 Preview 絕不預載素材
    pptPool: initialPptPool,
    docPool: initialDocPool,
    videoPool: initialVideoPool,
    imagePool: initialImagePool,
    audioPool: initialAudioPool,
    textPool: initialTextPool,
    webCuePool: initialWebCuePool,
    amrtfCuePool: initialAmrtfCuePool,
    overlayCuePool: initialOverlayCuePool,
    libraryPool: initialLibraryPool,
    shotbox: initialShotbox,
    amrtfDefaultStyle: initialAmrtfDefaultStyle,
    textDefaultStyle: initialTextDefaultStyle,
    keyVisualUrl: initialKeyVisualUrl,
    targetDisplay: screenInfo.deviceName || '\\\\.\\DISPLAY2',
    amrtfDeskUrl
  });
  stateMachine.state.stageScreen = {
    width: currentScreenInfo.width || 1920,
    height: currentScreenInfo.height || 1080
  };

  const wsClients = new Set();
  let activeStageConnections = 0;
  let activeStandaloneStageConnections = 0;
  let stageBrowserProc = null;

  function launchStageBrowserWindow(bounds) {
    if (mockPpt || process.env.NO_BROWSER || !bounds) return;
    const isSingle = Boolean(bounds.primary);
    if (isSingle && (!bounds.pipVisible || !stagePipVisible)) return;
    if (activeStandaloneStageConnections > 0) return;
    if (stageBrowserProc && !stageBrowserProc.killed && stageBrowserProc.exitCode === null) return;
    const browser = findBrowserExe();
    if (!browser) return;
    const srvPort = server?.address?.()?.port || port;
    const stageProfileDir = path.join(os.tmpdir(), 'ppt-stage-deck-stage-profile');
    const args = [
      `--user-data-dir=${stageProfileDir}`,
      `--window-position=${Math.round(bounds.x || 0)},${Math.round(bounds.y || 0)}`,
      `--window-size=${Math.round(bounds.width || 560)},${Math.round(bounds.height || 315)}`,
      '--disable-session-crashed-bubble',
      '--autoplay-policy=no-user-gesture-required',
      '--disable-backgrounding-occluded-windows',
      '--disable-renderer-backgrounding',
      '--disable-features=CalculateNativeWinOcclusion',
      '--no-first-run',
      '--no-default-browser-check',
      '--hide-scrollbars'
    ];
    if (isSingle) {
      args.push(`--app=http://127.0.0.1:${srvPort}/stage?standalone=1&pip=1`);
    } else {
      args.push('--kiosk', `http://127.0.0.1:${srvPort}/stage?standalone=1`);
    }
    try {
      const cp = spawn(browser, args, { detached: true, stdio: 'ignore' });
      stageBrowserProc = cp;
      cp.on('exit', () => {
        if (stageBrowserProc === cp) stageBrowserProc = null;
      });
      cp.unref();
    } catch { }
  }

  async function syncDisplayTopologyAfterChange(vddStatus) {
    pptEngine.pipVisible = stagePipVisible;
    const refreshRes = await pptEngine.refreshScreen(vddStatus?.targetScreen || null);
    if (refreshRes && refreshRes.screen) {
      currentScreenInfo = resolveEffectiveStageScreen(refreshRes.screen, { pipVisible: stagePipVisible });
    } else if (vddStatus && vddStatus.targetScreen) {
      currentScreenInfo = resolveEffectiveStageScreen(vddStatus.targetScreen, { pipVisible: stagePipVisible });
    }
    stateMachine.state.targetDisplay = currentScreenInfo.deviceName || '\\\\.\\DISPLAY2';
    stateMachine.state.stageScreen = {
      width: currentScreenInfo.width || 1920,
      height: currentScreenInfo.height || 1080
    };
    try { await amrtfController.updateStageBounds(currentScreenInfo); } catch { }
    try { await webStageController.updateStageBounds(currentScreenInfo); } catch { }
    try { await overlayEngine.updateStageBounds(currentScreenInfo); } catch { }
    try { zorderGuard.updateBounds(currentScreenInfo); } catch { }
    try { await syncOverlayStage(true); } catch { }
    if (activeStandaloneStageConnections === 0 && (!currentScreenInfo.primary || stagePipVisible)) {
      launchStageBrowserWindow(currentScreenInfo);
    }
    broadcastEvent('VIRTUAL_DISPLAY_UPDATE', {
      virtualDisplay: vddStatus,
      screen: currentScreenInfo,
      pipVisible: stagePipVisible
    });
    broadcastEvent('STAGE_PIP_UPDATE', {
      isSingleScreen: Boolean(currentScreenInfo.primary),
      pipVisible: stagePipVisible,
      screen: currentScreenInfo
    });
    broadcastState();
  }

  async function setStagePipVisibility(nextVisible) {
    stagePipVisible = Boolean(nextVisible);
    const res = await pptEngine.setPipVisibility(stagePipVisible);
    if (res && res.screen) {
      currentScreenInfo = resolveEffectiveStageScreen(res.screen, { pipVisible: stagePipVisible });
    } else {
      currentScreenInfo = resolveEffectiveStageScreen(currentScreenInfo, { pipVisible: stagePipVisible });
    }
    stateMachine.state.targetDisplay = currentScreenInfo.deviceName || '\\\\.\\DISPLAY1';
    stateMachine.state.stageScreen = {
      width: currentScreenInfo.width || 560,
      height: currentScreenInfo.height || 315
    };
    try { await amrtfController.updateStageBounds(currentScreenInfo); } catch { }
    try { await webStageController.updateStageBounds(currentScreenInfo); } catch { }
    try { await overlayEngine.updateStageBounds(currentScreenInfo); } catch { }
    try { zorderGuard.updateBounds(currentScreenInfo); } catch { }
    try { await syncOverlayStage(true); } catch { }
    if (currentScreenInfo.primary && stagePipVisible && activeStandaloneStageConnections === 0) {
      launchStageBrowserWindow(currentScreenInfo);
    }
    const payload = {
      ok: true,
      isSingleScreen: Boolean(currentScreenInfo.primary),
      pipVisible: stagePipVisible,
      screen: currentScreenInfo
    };
    broadcastEvent('STAGE_PIP_UPDATE', payload);
    broadcastState();
    return payload;
  }

  const broadcastStats = { sentCount: 0, coalescedCount: 0 };
  let pendingBroadcastScheduled = false;
  let stateRev = 1;
  let lastBroadcastedRev = 0;

  function cancelPendingBroadcast() {
    pendingBroadcastScheduled = false;
  }

  function broadcastEvent(type, data, extra = null) {
    if (wsClients.size === 0) return;
    const payload = JSON.stringify(extra && typeof extra === 'object' ? { type, data, ...extra } : { type, data });
    for (const client of wsClients) {
      if (client.readyState === WebSocket.OPEN) {
        try { client.send(payload); } catch { }
      }
    }
  }

  let macroLiveTimer = null;
  let macroTickBusy = false;

  function stopMacroLiveTicker() {
    if (macroLiveTimer) {
      clearInterval(macroLiveTimer);
      macroLiveTimer = null;
    }
  }

  function syncMacroLiveTicker() {
    if (mockPpt || isShuttingDown) {
      stopMacroLiveTicker();
      return;
    }
    const st = stateMachine.getState();
    const hasPgmMacro = st.outputMode === 'ppt' && Boolean(st.pgm?.deckId) && Boolean(st.pgm?.macroActive);
    const hasPvwMacro = !st.pvwMedia && !st.pvwVideo && Boolean(st.pvw?.deckId) && Boolean(st.pvw?.macroActive);
    if (!hasPgmMacro && !hasPvwMacro) {
      stopMacroLiveTicker();
      return;
    }
    if (macroLiveTimer) return;
    macroLiveTimer = setInterval(async () => {
      if (macroTickBusy || isShuttingDown) return;
      const cur = stateMachine.getState();
      const pgmNeeds = cur.outputMode === 'ppt' && cur.pgm?.deckId && cur.pgm?.macroActive;
      const pvwNeeds = !cur.pvwMedia && !cur.pvwVideo && cur.pvw?.deckId && cur.pvw?.macroActive;
      if (!pgmNeeds && !pvwNeeds) {
        stopMacroLiveTicker();
        return;
      }
      macroTickBusy = true;
      try {
        let changed = false;
        if (pgmNeeds) {
          const capPgm = await pptEngine.captureSlotLive({ slot: 'pgm', deckId: resolvePptComDeckId(cur.pgm.deckId) });
          const latestPgmState = stateMachine.getState();
          if (
            capPgm?.ok &&
            capPgm.runtime?.livePreviewUrl &&
            !isShuttingDown &&
            latestPgmState.outputMode === 'ppt' &&
            latestPgmState.pgm?.deckId === cur.pgm.deckId &&
            latestPgmState.pgm?.macroActive
          ) {
            stateMachine.dispatch(DECK_ACTIONS.SYNC_PPT_RUNTIME, {
              slot: 'pgm',
              ...capPgm.runtime,
              deckId: cur.pgm.deckId,
              macroActive: true
            });
            changed = true;
          }
        }
        if (pvwNeeds) {
          const capPvw = await pptEngine.captureSlotLive({ slot: 'pvw', deckId: resolvePptComDeckId(cur.pvw.deckId) });
          const latestPvwState = stateMachine.getState();
          if (
            capPvw?.ok &&
            capPvw.runtime?.livePreviewUrl &&
            !isShuttingDown &&
            !latestPvwState.pvwMedia &&
            !latestPvwState.pvwVideo &&
            latestPvwState.pvw?.deckId === cur.pvw.deckId &&
            latestPvwState.pvw?.macroActive
          ) {
            stateMachine.dispatch(DECK_ACTIONS.SYNC_PPT_RUNTIME, {
              slot: 'pvw',
              ...capPvw.runtime,
              deckId: cur.pvw.deckId,
              macroActive: true
            });
            changed = true;
          }
        }
        if (changed) {
          broadcastState();
        }
      } catch { } finally {
        macroTickBusy = false;
      }
    }, 1000);
    if (typeof macroLiveTimer.unref === 'function') macroLiveTimer.unref();
  }

  function resolveLocalOverlayMediaPath(urlStr) {
    if (!urlStr || typeof urlStr !== 'string') return '';
    let cleanPath = urlStr.split('?')[0];
    try { cleanPath = decodeURIComponent(cleanPath); } catch { }

    const checkInside = (rootDir, relPart) => {
      if (!rootDir || !relPart) return '';
      const resolvedRoot = path.resolve(rootDir);
      const fullPath = path.resolve(rootDir, relPart);
      if (!fullPath.startsWith(resolvedRoot + path.sep)) return '';
      if (fs.existsSync(fullPath) && fs.statSync(fullPath).isFile()) return fullPath;
      return '';
    };

    if (cleanPath.startsWith('/images/')) {
      return checkInside(imagesDir, path.basename(cleanPath));
    }
    if (cleanPath.startsWith('/media-pool/images/')) {
      return checkInside(libraryStore.imagesDir, path.basename(cleanPath));
    }
    if (cleanPath.startsWith('/previews/')) {
      const rel = cleanPath.slice('/previews/'.length);
      return checkInside(previewsDir, rel) || checkInside(libraryStore.previewsDir, rel);
    }
    if (cleanPath.startsWith('/media-pool/previews/')) {
      const rel = cleanPath.slice('/media-pool/previews/'.length);
      return checkInside(libraryStore.previewsDir, rel) || checkInside(previewsDir, rel);
    }
    return '';
  }

  const overlayArtDir = path.join(__dirname, 'public', 'overlay-art');
  // 字型不進版控，由操作員按鈕下載；下載完重送第二螢幕換上新字型
  const fontInstaller = createFontInstaller({ fontDir: overlayFontDir, onInstalled: () => { syncOverlayStage(true); } });

  const userAssets = createOverlayUserAssets({ dir: overlayUserDir });
  const dirFontUri = (file, family) => `${pathToFileURL(path.dirname(file)).href}/#${family}`;

  // 把字型／版型換算成第二螢幕直接可用的本機路徑與尺寸
  function resolveOverlayDesignForStage(ov) {
    const design = normalizeOverlayDesign(ov.design, ov.kind);
    const fontUri = (fontId) => {
      if (fontId.startsWith('user:')) {
        const own = userAssets.getFont(fontId);
        return own ? dirFontUri(path.join(userAssets.fontsDir, own.file), own.family) : '';
      }
      const font = findOverlayFont(fontId);
      if (fontId.startsWith('local:')) {
        // 「只為目前使用者安裝」的字型要指到資料夾；清單還沒列好就先用字族名，列好再重送
        if (!userAssets.localReady()) userAssets.localFonts().then(() => syncOverlayStage(true)).catch(() => {});
        const dir = userAssets.cachedLocalFont(font.family)?.dir;
        return dir ? dirFontUri(path.join(dir, 'x'), font.family) : font.family;
      }
      if (!font.file) return '';
      const file = path.join(overlayFontDir, font.file);
      return fs.existsSync(file) ? dirFontUri(file, font.family) : '';
    };
    const url = backdropUrl(design.backdrop);
    const backdropPath = url.startsWith('/overlay-art/')
      ? path.join(overlayArtDir, path.basename(url))
      : resolveLocalOverlayMediaPath(url);
    return {
      ...design,
      spec: OVERLAY_LAYOUTS[design.layout],
      emWidth: findOverlayFont(design.fontId).emWidth,
      fontUri: fontUri(design.fontId),
      headingFontUri: fontUri(headingFontId(design.fontId)),
      backdropPath
    };
  }

  function enrichOverlaysWithLocalPaths(overlays) {
    if (!Array.isArray(overlays)) return [];
    return overlays.map((ov) => {
      if (ov && ['clock', 'countdown', 'card'].includes(ov.kind)) {
        return { ...ov, stageDesign: resolveOverlayDesignForStage(ov) };
      }
      if (!ov || (ov.kind !== 'image' && ov.kind !== 'ppt-key')) return ov;
      let targetUrl = '';
      if (ov.kind === 'image') {
        targetUrl = ov.imageConfig?.imageUrl || '';
      } else if (ov.kind === 'ppt-key') {
        const keyMode = ov.keyMode || 'alpha';
        const alphaUrl = ov.pptKeyConfig?.alphaSlideUrl || '';
        const slideUrl = ov.pptKeyConfig?.slideUrl || '';
        targetUrl = keyMode === 'alpha' && alphaUrl ? alphaUrl : slideUrl;
        if (keyMode === 'alpha' && alphaUrl && !resolveLocalOverlayMediaPath(alphaUrl)) {
          targetUrl = slideUrl;
        }
      }
      const localImagePath = resolveLocalOverlayMediaPath(targetUrl);
      return {
        ...ov,
        localImagePath
      };
    });
  }

  let lastOverlaySig = '';
  async function syncOverlayStage(force = false) {
    if (isShuttingDown) return;
    const st = stateMachine.getState();
    const enrichedOverlays = enrichOverlaysWithLocalPaths(st.pgmOverlays || []);
    const payload = {
      overlays: enrichedOverlays,
      isBlackScreen: Boolean(st.isBlackScreen),
      screen: currentScreenInfo
    };
    const sig = JSON.stringify(payload);
    if (!force && sig === lastOverlaySig) return;
    lastOverlaySig = sig;
    try {
      await overlayEngine.syncOverlays(payload);
    } catch { }
  }

  let lastCountdownTickAt = 0;
  let overlayPruneTimer = null;

  function stopOverlayPruneTimer() {
    if (overlayPruneTimer) {
      clearInterval(overlayPruneTimer);
      overlayPruneTimer = null;
    }
  }

  function syncOverlayPruneTimer() {
    if (isShuttingDown) {
      stopOverlayPruneTimer();
      return;
    }
    const st = stateMachine.getState();
    const channels = st.dskChannels || {};
    const hasAuto = Object.values(channels).some((ch) => Boolean(ch && ch.autoTransition));
    const hasActiveTmr = Boolean(channels.tmr && channels.tmr.onAir && channels.tmr.item);
    if (!hasAuto && !hasActiveTmr) {
      stopOverlayPruneTimer();
      return;
    }
    if (overlayPruneTimer) return;
    overlayPruneTimer = setInterval(() => {
      if (isShuttingDown) {
        stopOverlayPruneTimer();
        return;
      }
      const curSt = stateMachine.getState();
      const curChannels = curSt.dskChannels || {};
      const curAuto = Object.values(curChannels).some((ch) => Boolean(ch && ch.autoTransition));
      const curTmr = Boolean(curChannels.tmr && curChannels.tmr.onAir && curChannels.tmr.item);
      if (!curAuto && !curTmr) {
        stopOverlayPruneTimer();
        return;
      }
      const now = Date.now();
      if (!curAuto && (now - lastCountdownTickAt) < 250) return;
      lastCountdownTickAt = now;
      const tickRes = tickDskChannels(curChannels, now);
      if (tickRes.changed) {
        handleAction(DECK_ACTIONS.OVERLAY_TICK_PRUNE, { nowMs: now }).catch(() => { });
      }
    }, 50);
    if (typeof overlayPruneTimer.unref === 'function') overlayPruneTimer.unref();
  }

  let lastStateSummary = {};
  function recordStateChange() {
    const next = summarizeState(stateMachine.state);
    const changed = diffSummary(lastStateSummary, next);
    lastStateSummary = next;
    if (Object.keys(changed).length) flightRecorder.record('state', 'CHANGED', changed);
  }

  function broadcastState() {
    recordStateChange();
    syncMacroLiveTicker();
    syncOverlayPruneTimer();
    if (isShuttingDown || wsClients.size === 0) return;
    if (pendingBroadcastScheduled) {
      broadcastStats.coalescedCount += 1;
      return;
    }
    pendingBroadcastScheduled = true;
    queueMicrotask(() => {
      if (!pendingBroadcastScheduled || isShuttingDown || wsClients.size === 0) {
        pendingBroadcastScheduled = false;
        return;
      }
      pendingBroadcastScheduled = false;
      broadcastStats.sentCount += 1;
      if (stateRev <= lastBroadcastedRev) {
        stateRev += 1;
      }
      lastBroadcastedRev = stateRev;
      broadcastEvent('STATE_UPDATE', stateMachine.getState(), { rev: stateRev });
    });
  }

  let cachedTasklistAt = 0;
  let cachedTasklistMap = new Map();
  let tasklistInFlight = null;

  async function queryProcessMemoryMapCached() {
    if (mockPpt || process.platform !== 'win32') return new Map();
    const now = Date.now();
    if (now - cachedTasklistAt < 3000 && cachedTasklistMap.size > 0) {
      return cachedTasklistMap;
    }
    if (tasklistInFlight) return tasklistInFlight;
    tasklistInFlight = new Promise((resolve) => {
      try {
        const cp = spawn('tasklist.exe', ['/FO', 'CSV', '/NH'], { stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true });
        let out = '';
        const timer = setTimeout(() => {
          try { cp.kill(); } catch { }
          resolve(cachedTasklistMap);
        }, 2000);
        cp.stdout?.on('data', (chunk) => { out += chunk.toString('utf8'); });
        cp.on('exit', () => {
          clearTimeout(timer);
          const parsed = parseTasklistCsvMemoryMap(out);
          if (parsed.size > 0) {
            cachedTasklistMap = parsed;
            cachedTasklistAt = Date.now();
          }
          resolve(parsed);
        });
        cp.on('error', () => {
          clearTimeout(timer);
          resolve(cachedTasklistMap);
        });
      } catch {
        resolve(cachedTasklistMap);
      }
    }).finally(() => {
      tasklistInFlight = null;
    });
    return tasklistInFlight;
  }

  async function collectSystemHealth({ includeProcessMemory = false } = {}) {
    const procMem = process.memoryUsage();
    const lagNs = Number(loopDelayMonitor.mean || 0);
    const eventLoopLagMs = Number.isFinite(lagNs) && lagNs > 0 ? Math.max(0, Math.round((lagNs / 1e6) - 20)) : 0;
    try { loopDelayMonitor.reset(); } catch { }

    const pptAlive = Boolean(pptEngine.proc && !pptEngine.proc.killed && pptEngine.proc.exitCode === null && pptEngine.proc.pid);
    const ovlAlive = Boolean(overlayEngine.proc && !overlayEngine.proc.killed && overlayEngine.proc.exitCode === null && overlayEngine.proc.pid);
    const amrtfInfo = amrtfController.getProcessInfo();
    const webInfo = webStageController.getProcessInfo();
    const lamrimInfo = lamrimQueryBridge.getProcessInfo();
    const recStatus = systemRecorder.getStatus();
    const recAlive = Boolean(recStatus.active);
    const recPid = systemRecorder.proc && !systemRecorder.proc.killed && systemRecorder.proc.exitCode === null ? systemRecorder.proc.pid : null;

    const rawEngines = [
      {
        id: 'ppt',
        label: 'PowerPoint 引擎',
        active: pptAlive,
        detail: pptAlive ? '背景 COM 待命中' : (mockPpt ? '測試模式' : '未啟動'),
        pids: pptAlive ? [pptEngine.proc.pid] : []
      },
      {
        id: 'overlay',
        label: '疊加字卡舞台',
        active: ovlAlive,
        detail: ovlAlive ? '置頂透明層待命中' : (mockPpt ? '測試模式' : '未啟動'),
        pids: ovlAlive ? [overlayEngine.proc.pid] : []
      },
      {
        id: 'stage',
        label: '大螢幕投影頁',
        active: activeStageConnections > 0,
        detail: activeStageConnections > 0 ? `${activeStageConnections} 個輸出連線中` : '尚未開啟 /stage',
        pids: []
      },
      {
        id: 'amrtf',
        label: '大慈恩手抄稿',
        active: amrtfInfo.active,
        detail: amrtfInfo.detail,
        pids: amrtfInfo.pids
      },
      {
        id: 'webStage',
        label: '廣論網頁舞台',
        active: webInfo.active,
        detail: webInfo.detail,
        pids: webInfo.pids
      },
      {
        id: 'lamrimQuery',
        label: '廣論連結查詢',
        active: lamrimInfo.active,
        detail: lamrimInfo.detail,
        pids: lamrimInfo.pids
      },
      {
        id: 'recorder',
        label: '系統混音錄製',
        active: recAlive,
        detail: recAlive ? '錄音進行中' : '待命休眠',
        pids: recPid ? [recPid] : []
      }
    ];

    const hasPids = rawEngines.some((e) => e.pids.length > 0);
    const memMap = includeProcessMemory && hasPids ? await queryProcessMemoryMapCached() : null;

    const engines = rawEngines.map((e) => {
      let memoryMB = null;
      if (memMap && e.pids.length > 0) {
        let sum = 0;
        let found = false;
        for (const pid of e.pids) {
          if (memMap.has(pid)) {
            sum += memMap.get(pid);
            found = true;
          }
        }
        if (found) memoryMB = Math.round(sum * 10) / 10;
      }
      return {
        id: e.id,
        label: e.label,
        active: e.active,
        detail: e.detail,
        pid: e.pids[0] || null,
        memoryMB
      };
    });

    return {
      ok: true,
      detailIncluded: Boolean(includeProcessMemory),
      checkedAt: new Date().toISOString(),
      ...evaluateSystemHealth({
        totalMemBytes: os.totalmem(),
        freeMemBytes: os.freemem(),
        nodeRssBytes: procMem.rss,
        nodeHeapUsedBytes: procMem.heapUsed,
        eventLoopLagMs,
        engines,
        wsClientCount: wsClients.size,
        broadcastStats
      })
    };
  }

  const systemRecorder = new SystemAudioRecorder({
    recordingsDir,
    mockMode: mockPpt,
    onLevel: (level) => {
      broadcastEvent('SYSTEM_REC_LEVEL', { level });
    }
  });

  const amrtfController = new AmrtfNativeController({
    mockMode: mockPpt,
    stageBounds: screenInfo,
    defaultStyle: initialAmrtfDefaultStyle,
    getOverlayHwnd: () => overlayEngine.getStackHwnd(),
    onWindowRaised: () => overlayEngine.ensureTopmost(),
    onStateChange: (amrtfState) => {
      stateMachine.dispatch(DECK_ACTIONS.SYNC_AMRTF_STATE, amrtfState);
      broadcastState();
    }
  });
  if (!amrtfWsUrl) {
    stateMachine.dispatch(DECK_ACTIONS.SYNC_AMRTF_STATE, amrtfController.getState());
  } else {
    stateMachine.state.amrtf.connected = false;
  }

  const amrtfBridge = amrtfWsUrl
    ? new AmrtfBridge({
      wsUrl: amrtfWsUrl,
      deskUrl: amrtfDeskUrl,
      amrtfDir,
      stageBounds: screenInfo,
      autoConnect: Boolean(amrtfAutoConnect),
      onStateChange: (bridgeState) => {
        stateMachine.dispatch(DECK_ACTIONS.SYNC_AMRTF_STATE, bridgeState);
        broadcastState();
      }
    })
    : null;
  if (amrtfBridge) {
    amrtfBridge.start();
  }

  function persistAmrtfSlotPrefs(target = 'pgm') {
    try {
      const snap = amrtfController.exportHandoffSnapshot(target);
      if (snap && snap.cueId) {
        amrtfCueStore.updateCuePrefs(snap.cueId, snap);
      }
    } catch { }
  }

  function resolvePptComDeckId(deckId) {
    if (!deckId) return null;
    if (String(deckId).startsWith('lib_ppt_')) {
      return String(deckId).slice('lib_ppt_'.length);
    }
    return deckId;
  }

  function getNativePptSlotDeckId(slot) {
    if (!slot || !slot.deckId || slot.type !== 'ppt') return null;
    return resolvePptComDeckId(slot.deckId);
  }

  function resolveDeckEditContext(deckId) {
    const rawStr = String(deckId || '');
    const deck = stateMachine.findDeck(rawStr);
    const isDoc = Boolean(deck && isDocType(deck.type));
    const isLib = Boolean(
      rawStr.startsWith('lib_ppt_') ||
      rawStr.startsWith('lib_pdf_') ||
      rawStr.startsWith('lib_word_') ||
      deck?.isLibraryItem
    );
    const comDeckId = isDoc
      ? (deck.rawDeckId || rawStr.replace(/^lib_(?:pdf|word)_/, ''))
      : resolvePptComDeckId(deck?.id || rawStr);
    const targetSlidesDir = isDoc
      ? (isLib ? libraryStore.docsDir : docsDir)
      : (isLib ? libraryStore.slidesDir : slidesDir);
    const targetPreviewsDir = isLib ? libraryStore.previewsDir : previewsDir;
    const filePath = deck?.fileName ? path.join(targetSlidesDir, deck.fileName) : '';
    return { isLib, isDoc, comDeckId, deck, targetSlidesDir, targetPreviewsDir, filePath };
  }

  function resolveAmrtfCueHandoff(cueId, preferredSnapshot = null) {
    if (preferredSnapshot && preferredSnapshot.cueId === cueId) {
      return preferredSnapshot;
    }
    const stored = cueId ? amrtfCueStore.getCue(cueId) : null;
    if (stored && stored.prefs) {
      return { cueId: stored.id, url: stored.url, ...stored.prefs };
    }
    const libStored = cueId && String(cueId).startsWith('lib_amrtf_') ? libraryStore.findItem(cueId, libraryPptMetaMap) : null;
    if (libStored && libStored.cue && libStored.cue.prefs) {
      return { cueId: libStored.id, url: libStored.url, ...libStored.cue.prefs };
    }
    const fallbackAppearance = amrtfCueStore.loadDefaultStyle() || amrtfCueStore.getLastAppearance();
    if (fallbackAppearance) {
      const refItem = stored || libStored?.cue || null;
      const isYoutube = refItem ? refItem.engineType === 'youtube' : false;
      return {
        cueId,
        ...fallbackAppearance,
        showVideoFrame: isYoutube ? Boolean(fallbackAppearance.showVideoFrame) : false,
        currentTime: 0,
        scrollY: 0,
        interval: { enabled: false, start: 0, end: 0, loop: false }
      };
    }
    return null;
  }

  const webStageController = new WebStageController({
    mockMode: mockPpt,
    stageBounds: screenInfo,
    getOverlayHwnd: () => overlayEngine.getStackHwnd(),
    onWindowRaised: () => overlayEngine.ensureTopmost(),
    onStateChange: (webStageState) => {
      stateMachine.dispatch(DECK_ACTIONS.SYNC_WEB_STAGE_STATE, webStageState);
      broadcastState();
    }
  });

  const lamrimQueryBridge = new LamrimQueryBridge({
    mockMode: mockPpt
  });

  let actionQueue = Promise.resolve();
  function handleAction(action, payload = {}) {
    const next = actionQueue.then(() => executeAction(action, payload).catch((err) => {
      flightRecorder.record('action', String(action), { error: err }, 'error');
      throw err;
    }));
    actionQueue = next.catch(() => { });
    // 已失效的項目被送預覽／播出時記一筆；不擋、不拖慢現場操作
    if (amrtfPageChecker && (action === DECK_ACTIONS.LOAD_AMRTF_PVW || action === DECK_ACTIONS.PLAY_AMRTF_PGM)) {
      const cue = amrtfCueStore.getCue(payload?.cueId);
      if (cue) {
        amrtfPageChecker.check(cue.url)
          .then((status) => { if (status === 'missing') recordMissingPage(cue, action); })
          .catch(() => { });
      }
    }
    return next;
  }

  async function executeAction(action, payload = {}) {
    const actionStartMs = Date.now();
    if (action === DECK_ACTIONS.REFRESH_POOLS) {
      if (!mockPpt) {
        const scanRes = await pptEngine.scanAndExport({ slidesDir, previewsDir });
        if (scanRes && scanRes.ok && scanRes.metadata) {
          pptMetaMap = scanRes.metadata;
        }
        try {
          const libPptFiles = fs.existsSync(libraryStore.slidesDir)
            ? fs.readdirSync(libraryStore.slidesDir).filter((f) => /\.(pptx|ppt|ppsx|pptm|ppsm)$/i.test(f) && !f.startsWith('~$'))
            : [];
          if (libPptFiles.length > 0) {
            const libScan = await pptEngine.scanAndExport({ slidesDir: libraryStore.slidesDir, previewsDir: libraryStore.previewsDir });
            if (libScan && libScan.ok && libScan.metadata) {
              libraryPptMetaMap = libScan.metadata;
              libraryStore.updatePptMeta(libraryPptMetaMap);
            }
          }
        } catch { }
      }
      await scanAndPrepareDocsInDir(docsDir, previewsDir, docMetaMap, false);
      await scanAndPrepareDocsInDir(libraryStore.docsDir, libraryStore.previewsDir, libraryDocMetaMap, true);
      stateMachine.setPools({
        pptPool: poolManager.scanSlides(pptMetaMap),
        docPool: poolManager.scanDocs(docMetaMap),
        videoPool: poolManager.scanVideos(),
        imagePool: poolManager.scanImages(),
        audioPool: poolManager.scanAudios(),
        textPool: poolManager.scanTexts(),
        webCuePool: webCueStore.loadCues(),
        amrtfCuePool: amrtfCueStore.loadCues(),
        overlayCuePool: overlayCueStore.loadCues(),
        libraryPool: libraryStore.scanAll(libraryPptMetaMap, libraryDocMetaMap),
        shotbox: libraryStore.loadShotbox()
      });
      broadcastState();
      return stateMachine.getState();
    }

    const prevState = stateMachine.getState();
    const prevOutputMode = prevState.outputMode;
    const prevPvwAmrtfId = prevState.pvwMedia?.type === 'amrtf' ? prevState.pvwMedia.id : null;
    const prevPgmAmrtfId = prevOutputMode === 'amrtf' && prevState.activeMedia?.type === 'amrtf' ? prevState.activeMedia.id : null;
    const prevPvwWebId = prevState.pvwMedia?.type === 'web' ? prevState.pvwMedia.id : null;

    // 📖 切離或 CUT 切換前先將當前 PGM / PVW 卡片的調整參數持久化，並擷取交接快照
    let pvwHandoffSnapshot = null;
    let pgmHandoffSnapshot = null;
    if (prevPvwAmrtfId) {
      persistAmrtfSlotPrefs('pvw');
    }
    if (prevPgmAmrtfId) {
      persistAmrtfSlotPrefs('pgm');
    }
    if (action === DECK_ACTIONS.CUT_SWAP) {
      if (prevPvwAmrtfId) {
        pvwHandoffSnapshot = amrtfController.exportHandoffSnapshot('pvw');
        await amrtfController.pausePreview();
      }
      if (prevPgmAmrtfId) {
        pgmHandoffSnapshot = amrtfController.exportHandoffSnapshot('pgm');
      }
    }

    const nextState = stateMachine.dispatch(action, payload);

    if (
      action === DECK_ACTIONS.SET_SHOTBOX_MODE ||
      action === DECK_ACTIONS.ASSIGN_SHOTBOX_PAD ||
      action === DECK_ACTIONS.CLEAR_SHOTBOX_PAD
    ) {
      libraryStore.saveShotbox(nextState.shotbox);
    }

    // 🔇 聲音互鎖 (Audio Interlock)：PGM 切離 amrtf / web 時立即暫停媒體；
    // 舊視窗留在畫面上，等新畫面就緒後才收起 (見下方 hideAndPause)
    const leavingAmrtf = prevOutputMode === 'amrtf' && nextState.outputMode !== 'amrtf';
    const leavingWeb = prevOutputMode === 'web' && nextState.outputMode !== 'web';
    if (leavingAmrtf) {
      if (amrtfBridge && amrtfBridge.getState().connected) {
        amrtfBridge.pauseForInterlock();
      }
      await amrtfController.sendCommand('pause');
    }
    if (leavingWeb) {
      await webStageController.pause();
    }

    if (action === DECK_ACTIONS.SET_WEB_ZOOM) {
      await webStageController.setZoom(Number(nextState.webStage?.zoom) || 1.0);
    }

    if (action === DECK_ACTIONS.SET_WEB_TEXT_SIZE) {
      await webStageController.applyTextSize(nextState.webStage?.textSize || 'large');
    }

    // 先行廣播樂觀狀態，確保前端 UI 即刻更新預覽圖與標題，絕不因背景 PowerPoint COM 耗時而卡住畫面！
    stateRev += 1;
    broadcastState();
    if (
      String(action).startsWith('OVERLAY_') ||
      String(action).startsWith('DSK_') ||
      action === DECK_ACTIONS.CUT_SWAP ||
      action === DECK_ACTIONS.TOGGLE_BLACK
    ) {
      await syncOverlayStage();
    } else {
      syncOverlayStage().catch(() => { });
    }

    // PowerPoint 端的舞台切換。新畫面是瀏覽器視窗時延後執行，避免它先收掉舊簡報
    const syncPptStage = async () => {
      if (mockPpt) return;
      const isLoadPgmDeck =
        action === DECK_ACTIONS.LOAD_PGM ||
        (action === DECK_ACTIONS.PLAY_MEDIA_PGM && (nextState.outputMode === 'ppt' || nextState.outputMode === 'doc') && nextState.pgm.deckId);
      const isLoadPvwDeck =
        action === DECK_ACTIONS.LOAD_PVW ||
        (action === DECK_ACTIONS.LOAD_MEDIA_PVW && (nextState.pvw.type === 'ppt' || isDocType(nextState.pvw.type)) && nextState.pvw.deckId);

      if (isLoadPgmDeck || isLoadPvwDeck) {
        const pgmComId = getNativePptSlotDeckId(nextState.pgm);
        const pvwComId = getNativePptSlotDeckId(nextState.pvw);
        const slotRes = await pptEngine.setSlots({
          pgmDeckId: pgmComId,
          pvwDeckId: pvwComId,
          stageMode: nextState.outputMode,
          pgmSlide: pgmComId ? (nextState.pgm.currentSlide || null) : null,
          pvwSlide: pvwComId ? (nextState.pvw.currentSlide || null) : null
        });
        if (isLoadPgmDeck && pgmComId && nextState.pgm.currentSlide > 0) {
          const stepRes = await pptEngine.stepSlot({ slot: 'pgm', deckId: pgmComId, direction: 'goto', slide: nextState.pgm.currentSlide });
          if (stepRes && stepRes.ok && stepRes.runtime) {
            stateMachine.dispatch(DECK_ACTIONS.SYNC_PPT_RUNTIME, { slot: 'pgm', ...stepRes.runtime, deckId: nextState.pgm.deckId });
          }
        } else if (slotRes && slotRes.ok && slotRes.pgm && pgmComId) {
          stateMachine.dispatch(DECK_ACTIONS.SYNC_PPT_RUNTIME, { slot: 'pgm', ...slotRes.pgm, deckId: nextState.pgm.deckId });
        }
        if (isLoadPvwDeck && pvwComId && nextState.pvw.currentSlide > 0 && nextState.outputMode === 'ppt') {
          const stepRes = await pptEngine.stepSlot({ slot: 'pvw', deckId: pvwComId, direction: 'goto', slide: nextState.pvw.currentSlide });
          if (stepRes && stepRes.ok && stepRes.runtime) {
            stateMachine.dispatch(DECK_ACTIONS.SYNC_PPT_RUNTIME, { slot: 'pvw', ...stepRes.runtime, deckId: nextState.pvw.deckId });
          }
        } else if (slotRes && slotRes.ok && slotRes.pvw && pvwComId) {
          stateMachine.dispatch(DECK_ACTIONS.SYNC_PPT_RUNTIME, { slot: 'pvw', ...slotRes.pvw, deckId: nextState.pvw.deckId });
        }
      } else if (action === DECK_ACTIONS.CUT_SWAP) {
        const pgmComId = getNativePptSlotDeckId(nextState.pgm);
        const pvwComId = getNativePptSlotDeckId(nextState.pvw);
        if (nextState.outputMode !== 'ppt') {
          // 將 PVW 預覽影片/圖片/音訊/PDF/Word/空槽推上 PGM 舞台播出，原 PGM 簡報退居 PVW
          const slotRes = await pptEngine.setSlots({
            pgmDeckId: pgmComId || null,
            pvwDeckId: pvwComId || null,
            stageMode: nextState.outputMode,
            pgmSlide: null,
            pvwSlide: pvwComId ? (nextState.pvw.currentSlide || null) : null
          });
          if (slotRes && slotRes.ok && slotRes.pvw && pvwComId) {
            stateMachine.dispatch(DECK_ACTIONS.SYNC_PPT_RUNTIME, { slot: 'pvw', ...slotRes.pvw, deckId: nextState.pvw.deckId });
          }
        } else if (pgmComId && pvwComId) {
          // 雙 PPT 互切
          const swapRes = await pptEngine.cutSwap();
          if (swapRes && swapRes.ok && swapRes.pgm) {
            stateMachine.dispatch(DECK_ACTIONS.SYNC_PPT_RUNTIME, { slot: 'pgm', ...swapRes.pgm, deckId: nextState.pgm.deckId });
          }
          if (swapRes && swapRes.ok && swapRes.pvw) {
            stateMachine.dispatch(DECK_ACTIONS.SYNC_PPT_RUNTIME, { slot: 'pvw', ...swapRes.pvw, deckId: nextState.pvw.deckId });
          }
        } else {
          // 單 PPT 從 PVW 切上 PGM（原 PGM 為影片、文件或空槽）
          const slotRes = await pptEngine.setSlots({
            pgmDeckId: pgmComId || null,
            pvwDeckId: pvwComId || null,
            stageMode: 'ppt',
            pgmSlide: pgmComId ? (nextState.pgm.currentSlide || null) : null,
            pvwSlide: pvwComId ? (nextState.pvw.currentSlide || null) : null
          });
          if (slotRes && slotRes.ok && slotRes.pgm && pgmComId) {
            stateMachine.dispatch(DECK_ACTIONS.SYNC_PPT_RUNTIME, { slot: 'pgm', ...slotRes.pgm, deckId: nextState.pgm.deckId });
          }
        }
      } else if (action === DECK_ACTIONS.PGM_NEXT || action === DECK_ACTIONS.PGM_PREV || action === DECK_ACTIONS.PGM_GOTO) {
        const pgmComId = getNativePptSlotDeckId(nextState.pgm);
        if (nextState.outputMode === 'ppt' && pgmComId) {
          const dir = action === DECK_ACTIONS.PGM_NEXT ? 'next' : action === DECK_ACTIONS.PGM_PREV ? 'prev' : 'goto';
          const stepRes = await pptEngine.stepSlot({ slot: 'pgm', deckId: pgmComId, direction: dir, slide: nextState.pgm.currentSlide });
          if (stepRes && stepRes.ok && stepRes.runtime) {
            stateMachine.dispatch(DECK_ACTIONS.SYNC_PPT_RUNTIME, { slot: 'pgm', ...stepRes.runtime, deckId: nextState.pgm.deckId });
          }
        }
      } else if (action === DECK_ACTIONS.PVW_NEXT || action === DECK_ACTIONS.PVW_PREV || action === DECK_ACTIONS.PVW_GOTO) {
        const pvwComId = getNativePptSlotDeckId(nextState.pvw);
        if (pvwComId && !nextState.pvwMedia) {
          const dir = action === DECK_ACTIONS.PVW_NEXT ? 'next' : action === DECK_ACTIONS.PVW_PREV ? 'prev' : 'goto';
          const stepRes = await pptEngine.stepSlot({ slot: 'pvw', deckId: pvwComId, direction: dir, slide: nextState.pvw.currentSlide });
          if (stepRes && stepRes.ok && stepRes.runtime) {
            stateMachine.dispatch(DECK_ACTIONS.SYNC_PPT_RUNTIME, { slot: 'pvw', ...stepRes.runtime, deckId: nextState.pvw.deckId });
          }
        }
      } else if (
        action === DECK_ACTIONS.TOGGLE_BLACK ||
        action === DECK_ACTIONS.PLAY_VIDEO ||
        action === DECK_ACTIONS.STOP_VIDEO ||
        action === DECK_ACTIONS.VIDEO_ENDED ||
        action === DECK_ACTIONS.TOGGLE_KV_MODE ||
        action === DECK_ACTIONS.PLAY_MEDIA_PGM ||
        action === DECK_ACTIONS.STOP_MEDIA ||
        action === DECK_ACTIONS.PLAY_AMRTF_PGM ||
        action === DECK_ACTIONS.PLAY_TEXT_PGM ||
        action === DECK_ACTIONS.PLAY_WEB_PGM
      ) {
        const modeRes = await pptEngine.setStageMode(nextState.outputMode);
        if (modeRes && modeRes.ok && modeRes.pgmHwnd && nextState.outputMode === 'ppt' && nextState.pgm.type === 'ppt' && nextState.pgm.deckId) {
          stateMachine.dispatch(DECK_ACTIONS.SYNC_PPT_RUNTIME, { slot: 'pgm', deckId: nextState.pgm.deckId, hwnd: modeRes.pgmHwnd });
        }
      }
    };
    const isBrowserStage = nextState.outputMode === 'amrtf' || nextState.outputMode === 'web';
    try {
      if (!isBrowserStage) await syncPptStage();

      // 📖 大慈恩內建無邊框雙引擎驅動
      if (nextState.outputMode === 'amrtf' && nextState.activeMedia && nextState.activeMedia.type === 'amrtf') {
        if (
          prevOutputMode !== 'amrtf' ||
          action === DECK_ACTIONS.PLAY_AMRTF_PGM ||
          action === DECK_ACTIONS.PLAY_MEDIA_PGM ||
          action === DECK_ACTIONS.CUT_SWAP ||
          action === DECK_ACTIONS.TOGGLE_BLACK ||
          action === DECK_ACTIONS.TOGGLE_KV_MODE
        ) {
          // 無論是按 CUT 或直接從流程隊列點「🔴 播出」，皆優先套用交接快照或該講次卡片上次記憶的外觀與進度！
          const handoff = resolveAmrtfCueHandoff(
            nextState.activeMedia.id,
            action === DECK_ACTIONS.CUT_SWAP ? pvwHandoffSnapshot : null
          );
          await amrtfController.loadAndShow(nextState.activeMedia, { handoffSnapshot: handoff });
        }
      }

      // 🌐 廣論網頁舞台驅動：載入與套樣式完成後，視窗才排到疊加層正下方顯示
      if (nextState.outputMode === 'web' && nextState.activeMedia && nextState.activeMedia.type === 'web') {
        if (
          prevOutputMode !== 'web' ||
          action === DECK_ACTIONS.PLAY_WEB_PGM ||
          action === DECK_ACTIONS.PLAY_MEDIA_PGM ||
          action === DECK_ACTIONS.CUT_SWAP ||
          action === DECK_ACTIONS.TOGGLE_BLACK ||
          action === DECK_ACTIONS.TOGGLE_KV_MODE
        ) {
          await webStageController.loadAndShow(nextState.activeMedia, {
            autoplay: Boolean(nextState.webStage?.autoPlayOnCut),
            zoom: Number(nextState.webStage?.zoom) || 1.0,
            textSize: nextState.webStage?.textSize || 'large'
          });
        }
      }

      if (isBrowserStage) await syncPptStage();
    } finally {
      // 新畫面就緒（或切換失敗）後才收掉舊的瀏覽器視窗
      if (leavingAmrtf) await amrtfController.hideAndPause();
      if (leavingWeb) await webStageController.hideAndPause();
    }

    // 📖 大慈恩 PVW 獨立無頭靜音預覽引擎：送入預覽即背景預載並截圖，絕不干擾大螢幕 PGM
    const nextPvwAmrtf = nextState.pvwMedia && nextState.pvwMedia.type === 'amrtf' ? nextState.pvwMedia : null;
    if (nextPvwAmrtf) {
      const shouldLoadPvw =
        prevPvwAmrtfId !== nextPvwAmrtf.id ||
        action === DECK_ACTIONS.LOAD_AMRTF_PVW ||
        action === DECK_ACTIONS.LOAD_MEDIA_PVW ||
        action === DECK_ACTIONS.CUT_SWAP;
      if (shouldLoadPvw) {
        const pvwReturnHandoff = resolveAmrtfCueHandoff(
          nextPvwAmrtf.id,
          action === DECK_ACTIONS.CUT_SWAP ? pgmHandoffSnapshot : null
        );
        if (mockPpt) {
          await amrtfController.loadPreview(nextPvwAmrtf, { handoffSnapshot: pvwReturnHandoff });
        } else {
          amrtfController.loadPreview(nextPvwAmrtf, { handoffSnapshot: pvwReturnHandoff }).catch(() => { });
          // 多分頁背景靜默預熱：無論 PGM 是否正在播出其他講次，皆可在背景分頁偷載新講次，實現 A ⇄ B 瞬切！
          amrtfController.prewarmPgm(nextPvwAmrtf).catch(() => { });
        }
      }
    } else if (prevPvwAmrtfId) {
      amrtfController.pausePreview().catch(() => { });
    }

    // 🌐 廣論網頁舞台 PVW 獨立無頭靜音預覽引擎：送入預覽即背景預載並截圖，供導播於預覽框捲動與點選
    const nextPvwWeb = nextState.pvwMedia && nextState.pvwMedia.type === 'web' ? nextState.pvwMedia : null;
    if (nextPvwWeb) {
      const shouldLoadWebPvw =
        prevPvwWebId !== nextPvwWeb.id ||
        action === DECK_ACTIONS.LOAD_WEB_PVW ||
        action === DECK_ACTIONS.LOAD_MEDIA_PVW ||
        action === DECK_ACTIONS.CUT_SWAP;
      if (shouldLoadWebPvw) {
        if (mockPpt) {
          await webStageController.loadPreview(nextPvwWeb, { zoom: Number(nextState.webStage?.zoom) || 1.0 });
        } else {
          webStageController.loadPreview(nextPvwWeb, { zoom: Number(nextState.webStage?.zoom) || 1.0 }).catch(() => { });
        }
        // PGM 沒在播網頁時，先在螢幕外把播出視窗開好、網頁載好
        if (nextState.outputMode !== 'web') {
          const warming = webStageController.prewarm(nextPvwWeb, {
            zoom: Number(nextState.webStage?.zoom) || 1.0,
            textSize: nextState.webStage?.textSize || 'large'
          }).catch(() => { });
          if (mockPpt) await warming;
        }
      }
    }

    await syncOverlayStage();
    const zOrderStageActions = new Set([
      DECK_ACTIONS.CUT_SWAP,
      DECK_ACTIONS.LOAD_PGM,
      DECK_ACTIONS.PLAY_MEDIA_PGM,
      DECK_ACTIONS.PLAY_VIDEO,
      DECK_ACTIONS.STOP_VIDEO,
      DECK_ACTIONS.PLAY_AMRTF_PGM,
      DECK_ACTIONS.PLAY_WEB_PGM,
      DECK_ACTIONS.PLAY_TEXT_PGM,
      DECK_ACTIONS.TOGGLE_BLACK,
      DECK_ACTIONS.TOGGLE_KV_MODE,
      DECK_ACTIONS.PGM_NEXT,
      DECK_ACTIONS.PGM_PREV,
      DECK_ACTIONS.PGM_GOTO
    ]);
    const latestOverlayState = stateMachine.getState();
    if (
      zOrderStageActions.has(action) &&
      !latestOverlayState.isBlackScreen &&
      Array.isArray(latestOverlayState.pgmOverlays) &&
      latestOverlayState.pgmOverlays.length > 0
    ) {
      await overlayEngine.ensureTopmost();
    }

    stateRev += 1;
    broadcastState();
    const finalState = stateMachine.getState();
    flightRecorder.record('action', String(action), {
      ms: Date.now() - actionStartMs,
      fromMode: prevOutputMode,
      toMode: finalState.outputMode,
      pgmId: finalState.activeMedia?.id || finalState.pgm?.deckId || null,
      pvwId: finalState.pvwMedia?.id || finalState.pvw?.deckId || null
    });
    return finalState;
  }

  async function collectBlackboxContext() {
    let appVersion = '';
    try { appVersion = JSON.parse(fs.readFileSync(path.join(__dirname, 'package.json'), 'utf8')).version; } catch { }
    return {
      env: {
        程式版本: appVersion,
        Node: process.version,
        系統版本: os.release(),
        可用記憶體: `${Math.round(os.freemem() / 1048576)} / ${Math.round(os.totalmem() / 1048576)} MB`,
        舞台螢幕: currentScreenInfo?.deviceName || ''
      },
      state: stateMachine.getState(),
      screen: currentScreenInfo,
      amrtfStatus: amrtfController.getStatus(),
      webStageStatus: webStageController.getStatus(),
      wsClientCount: wsClients.size,
      systemHealth: await collectSystemHealth({ includeProcessMemory: true })
    };
  }

  const server = http.createServer(async (req, res) => {
    const reqUrl = new URL(req.url || '/', `http://${req.headers.host || '127.0.0.1'}`);
    const pathname = decodeURIComponent(reqUrl.pathname);
    res.on('finish', () => {
      if (res.statusCode >= 400 && pathname.startsWith('/api/')) {
        flightRecorder.record('http', 'REQUEST_FAILED', { method: req.method, path: pathname, status: res.statusCode }, 'error');
      }
    });

    if (pathname === '/api/state' && req.method === 'GET') {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({
        ok: true,
        lanIp: getLanIPv4(),
        port: server.address()?.port || port,
        screen: screenInfo,
        state: stateMachine.getState()
      }));
      return;
    }

    // 🩺 系統資源健康監控 API（預設零子行程檢查；帶 ?detail=1 才按需掃描子行程記憶體）
    if (pathname === '/api/system/health' && req.method === 'GET') {
      const includeDetail = reqUrl.searchParams.get('detail') === '1' || reqUrl.searchParams.get('detail') === 'true';
      collectSystemHealth({ includeProcessMemory: includeDetail })
        .then((health) => {
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
          res.end(JSON.stringify(health));
        })
        .catch((err) => {
          res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ ok: false, error: err.message }));
        });
      return;
    }

    // 🩺 黑盒子觀測與一鍵抓證 API（logs/ 退出時永久保留，7 天自動清理）
    if (pathname === '/api/diagnostics/live' && req.method === 'GET') {
      collectSystemHealth({ includeProcessMemory: false })
        .then((systemHealth) => {
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
          res.end(JSON.stringify(flightRecorder.getLiveSummary({
            state: stateMachine.getState(),
            screen: screenInfo,
            amrtfStatus: amrtfController.getStatus(),
            webStageStatus: webStageController.getStatus(),
            wsClientCount: wsClients.size,
            systemHealth
          })));
        })
        .catch((err) => {
          res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ ok: false, error: err.message }));
        });
      return;
    }

    if (pathname === '/api/diagnostics/snapshot' && req.method === 'POST') {
      let body = '';
      req.on('data', (chunk) => { body += chunk; });
      req.on('end', async () => {
        try {
          const parsed = JSON.parse(body || '{}');
          const systemHealth = await collectSystemHealth({ includeProcessMemory: true });
          const snap = flightRecorder.captureSnapshot({
            note: parsed.note || '',
            state: stateMachine.getState(),
            screen: screenInfo,
            amrtfStatus: amrtfController.getStatus(),
            webStageStatus: webStageController.getStatus(),
            wsClientCount: wsClients.size,
            pgmFrame: amrtfController.getPreviewFrame('pgm'),
            pvwFrame: amrtfController.getPreviewFrame('pvw'),
            systemHealth
          });
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify(snap));
        } catch (err) {
          flightRecorder.record('diagnostics', 'SNAPSHOT_FAILED', { error: err.message }, 'error');
          res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ ok: false, error: err.message }));
        }
      });
      return;
    }

    // 📦 黑盒子：狀態 / 暫停、一鍵打包、補描述、開啟位置
    if (pathname === '/api/diagnostics/blackbox' && req.method === 'GET') {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify(blackbox.getStatus()));
      return;
    }

    if (req.method === 'POST' && ['/api/diagnostics/blackbox', '/api/diagnostics/pack', '/api/diagnostics/pack/note', '/api/diagnostics/pack/open'].includes(pathname)) {
      let body = '';
      req.on('data', (chunk) => { body += chunk; });
      req.on('end', async () => {
        try {
          const parsed = JSON.parse(body || '{}');
          let result;
          if (pathname === '/api/diagnostics/blackbox') result = blackbox.setPaused(parsed.paused);
          else if (pathname === '/api/diagnostics/pack/note') result = blackbox.addNote(parsed.id, parsed.note);
          else if (pathname === '/api/diagnostics/pack/open') result = blackbox.openLocation(parsed.id);
          else result = await blackbox.pack(collectBlackboxContext);
          res.writeHead(result.ok ? 200 : 400, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify(result));
        } catch (err) {
          flightRecorder.record('diagnostics', 'PACK_FAILED', { error: err }, 'error');
          res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ ok: false, error: err.message }));
        }
      });
      return;
    }

    if (pathname === '/api/diagnostics/client-log' && req.method === 'POST') {
      let body = '';
      req.on('data', (chunk) => { body += chunk; });
      req.on('end', () => {
        try {
          const parsed = JSON.parse(body || '{}');
          flightRecorder.record(
            parsed.category || 'client',
            parsed.event || 'CLIENT_EVENT',
            parsed.detail || {},
            parsed.level || 'info'
          );
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ ok: true }));
        } catch (err) {
          res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ ok: false, error: err.message }));
        }
      });
      return;
    }

    // 全域連鎖優雅退場 API (主控台右上角 X 或按鈕一鍵退出)
    if (pathname === '/api/shutdown' && (req.method === 'POST' || req.method === 'GET')) {
      const noExit = reqUrl.searchParams.get('noExit') === '1';
      if (noExit) {
        triggerGracefulShutdown({ exitProcess: false, closeHttpServer: false }).then(() => {
          res.on('finish', () => {
            try {
              server.closeAllConnections?.();
              server.close();
            } catch { }
          });
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', Connection: 'close' });
          res.end(JSON.stringify({ ok: true, purged: true, message: 'Graceful shutdown and asset purge completed.' }));
        });
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: true, message: 'Graceful shutdown initiated.' }));
      setTimeout(() => triggerGracefulShutdown({ exitProcess: true, closeHttpServer: true }), 100);
      return;
    }

    // 一鍵打開素材目錄 (Windows 檔案總管秒開)
    if (pathname === '/api/open-folder' && req.method === 'POST') {
      let body = '';
      req.on('data', (c) => { body += c; });
      req.on('end', () => {
        try {
          const { target } = JSON.parse(body || '{}');
          let targetDir = slidesDir;
          if (target === 'docs') targetDir = docsDir;
          if (target === 'videos') targetDir = videosDir;
          if (target === 'images') targetDir = imagesDir;
          if (target === 'audios') targetDir = audiosDir;
          if (target === 'library' || target === 'media-pool') targetDir = libraryDir;
          if (target === 'key-visual' || target === 'kv') targetDir = keyVisualDir;
          if (!fs.existsSync(targetDir)) fs.mkdirSync(targetDir, { recursive: true });
          spawn('explorer.exe', [targetDir], { detached: true, stdio: 'ignore' }).unref();
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ ok: true, opened: targetDir }));
        } catch (err) {
          res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ ok: false, error: err.message }));
        }
      });
      return;
    }

    // 檢查 GitHub 版本更新
    if (pathname === '/api/check-update' && req.method === 'GET') {
      const force = reqUrl.searchParams.get('force') === '1';
      updater.checkUpdate({ force }).then((result) => {
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify(result));
      }).catch((err) => {
        res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, error: err.message }));
      });
      return;
    }

    // 執行一鍵更新（更新成功且允許重啟時，先優雅釋放舊引擎與埠號再背景重啟）
    if (pathname === '/api/perform-update' && req.method === 'POST') {
      updater.performUpdate().then((result) => {
        const shouldRestart = Boolean(
          result &&
          result.ok &&
          result.needsRestart &&
          !mockPpt &&
          process.env.STAGE_DECK_NO_RESTART !== '1'
        );
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ...result, restarting: shouldRestart }));

        if (shouldRestart) {
          setTimeout(async () => {
            try {
              await triggerGracefulShutdown({
                exitProcess: false,
                closeHttpServer: true,
                purgeAssets: false,
                restoreVirtualDisplay: false
              });
            } catch { }
            try {
              const serverScript = path.join(__dirname, 'server.mjs');
              const restartCmd = `timeout /t 2 /nobreak >nul & start "" /B "${process.execPath}" "${serverScript}"`;
              const child = spawn('cmd.exe', ['/d', '/c', restartCmd], {
                cwd: __dirname,
                detached: true,
                stdio: 'ignore',
                windowsHide: true
              });
              child.unref();
            } catch { }
            process.exit(0);
          }, 350);
        }
      }).catch((err) => {
        res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, error: err.message }));
      });
      return;
    }

    // PPT 修改區：讀取指定投影片頁內文字框
    if (pathname === '/api/ppt-slide-text' && req.method === 'POST') {
      let body = '';
      req.on('data', (c) => { body += c; });
      req.on('end', async () => {
        try {
          const { deckId, slide = 1 } = JSON.parse(body || '{}');
          const { comDeckId } = resolveDeckEditContext(deckId);
          const result = await pptEngine.getSlideText({ deckId: comDeckId, slide: Number(slide) || 1 });
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify(result || { ok: false, items: [] }));
        } catch (err) {
          res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ ok: false, error: err.message }));
        }
      });
      return;
    }

    // PPT 修改區：直接修改投影片文字並重繪縮圖
    if (pathname === '/api/ppt-save-text' && req.method === 'POST') {
      let body = '';
      req.on('data', (c) => { body += c; });
      req.on('end', async () => {
        try {
          const { deckId, slide = 1, shapeIndex = 1, text = '' } = JSON.parse(body || '{}');
          const sNum = Number(slide) || 1;
          const { isLib, comDeckId, targetPreviewsDir } = resolveDeckEditContext(deckId);
          const result = await pptEngine.setSlideText({
            deckId: comDeckId,
            slide: sNum,
            shapeIndex: Number(shapeIndex) || 1,
            text: String(text ?? ''),
            previewsDir: targetPreviewsDir
          });
          // 刷新該簡報預覽圖快取時間戳並通知前端（區分當日流程與常用素材池）
          if (isLib) {
            stateMachine.setPools({
              libraryPool: libraryStore.scanAll(libraryPptMetaMap)
            });
          } else {
            stateMachine.setPools({
              pptPool: poolManager.scanSlides(pptMetaMap)
            });
          }
          broadcastState();
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ ok: Boolean(result?.ok), state: stateMachine.getState() }));
        } catch (err) {
          res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ ok: false, error: err.message }));
        }
      });
      return;
    }

    // PPT 修改區：喚起原生 PowerPoint 視窗編輯當前簡報與頁碼
    if (pathname === '/api/ppt-open-edit' && req.method === 'POST') {
      let body = '';
      req.on('data', (c) => { body += c; });
      req.on('end', async () => {
        try {
          const { deckId, slide = 1 } = JSON.parse(body || '{}');
          const { comDeckId, filePath } = resolveDeckEditContext(deckId);
          const result = await pptEngine.openNativeEdit({ deckId: comDeckId, filePath, slide: Number(slide) || 1 });
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ ok: Boolean(result?.ok), deckId, slide }));
        } catch (err) {
          res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ ok: false, error: err.message }));
        }
      });
      return;
    }

    // PPT / 文件修改區：存檔後一鍵熱重載簡報/文件與重繪全部縮圖
    if (pathname === '/api/ppt-reload-deck' && req.method === 'POST') {
      let body = '';
      req.on('data', (c) => { body += c; });
      req.on('end', async () => {
        try {
          const { deckId } = JSON.parse(body || '{}');
          const { isLib, isDoc, comDeckId, targetPreviewsDir, filePath } = resolveDeckEditContext(deckId);
          if (isDoc) {
            const docRes = await docEngine.prepareDocument({
              docId: comDeckId,
              filePath,
              previewDeckDir: path.join(targetPreviewsDir, comDeckId),
              initialPages: 3,
              force: true,
              onBackgroundComplete: (updatedMeta) => {
                if (isLib) {
                  libraryDocMetaMap[comDeckId] = updatedMeta;
                  libraryStore.updateDocMeta(libraryDocMetaMap);
                  stateMachine.setPools({ libraryPool: libraryStore.scanAll(libraryPptMetaMap, libraryDocMetaMap) });
                } else {
                  docMetaMap[comDeckId] = updatedMeta;
                  stateMachine.setPools({ docPool: poolManager.scanDocs(docMetaMap) });
                }
                broadcastState();
              }
            });
            if (!docRes || !docRes.ok) {
              res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
              res.end(JSON.stringify({ ok: false, code: docRes?.code || 'DOC_RELOAD_FAILED', error: docRes?.error || '文件重載失敗' }));
              return;
            }
            if (isLib) {
              libraryDocMetaMap[comDeckId] = docRes.meta;
              libraryStore.updateDocMeta(libraryDocMetaMap);
              stateMachine.setPools({ libraryPool: libraryStore.scanAll(libraryPptMetaMap, libraryDocMetaMap) });
            } else {
              docMetaMap[comDeckId] = docRes.meta;
              stateMachine.setPools({ docPool: poolManager.scanDocs(docMetaMap) });
            }
            broadcastState();
            res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
            res.end(JSON.stringify({ ok: true, state: stateMachine.getState() }));
            return;
          }
          const reloadRes = await pptEngine.reloadDeck({ deckId: comDeckId, filePath, previewsDir: targetPreviewsDir });
          if (isLib) {
            if (reloadRes && reloadRes.ok && reloadRes.meta) {
              libraryPptMetaMap[comDeckId] = reloadRes.meta;
              libraryStore.updatePptMeta(libraryPptMetaMap);
            }
            stateMachine.setPools({
              libraryPool: libraryStore.scanAll(libraryPptMetaMap, libraryDocMetaMap)
            });
          } else {
            if (reloadRes && reloadRes.ok && reloadRes.meta) {
              pptMetaMap[comDeckId] = reloadRes.meta;
            }
            stateMachine.setPools({
              pptPool: poolManager.scanSlides(pptMetaMap)
            });
          }
          // 若重載之簡報當前掛載於 PGM 或 PVW，同步恢復 COM 雙槽位與對應頁碼
          const curState = stateMachine.getState();
          const pgmComId = getNativePptSlotDeckId(curState.pgm);
          const pvwComId = getNativePptSlotDeckId(curState.pvw);
          if (pgmComId === comDeckId || pvwComId === comDeckId) {
            await pptEngine.setSlots({
              pgmDeckId: pgmComId,
              pvwDeckId: pvwComId,
              stageMode: curState.outputMode === 'ppt' ? 'ppt' : 'hidden'
            });
            if (pgmComId === comDeckId && curState.pgm?.currentSlide > 1) {
              await pptEngine.stepSlot({ slot: 'pgm', deckId: comDeckId, direction: 'goto', slide: curState.pgm.currentSlide });
            }
            if (pvwComId === comDeckId && curState.pvw?.currentSlide > 1) {
              await pptEngine.stepSlot({ slot: 'pvw', deckId: comDeckId, direction: 'goto', slide: curState.pvw.currentSlide });
            }
          }
          broadcastState();
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ ok: true, state: stateMachine.getState() }));
        } catch (err) {
          res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ ok: false, error: err.message }));
        }
      });
      return;
    }

    // 臨時字卡區：一鍵生成高解析臨時公告字卡並送至預覽 (PVW) 或直接播出 (PGM)
    if (pathname === '/api/quick-notice' && req.method === 'POST') {
      let body = '';
      req.on('data', (c) => { body += c; });
      req.on('end', async () => {
        try {
          const { title = '現場公告', content = '', theme = 'navy', target = 'pvw' } = JSON.parse(body || '{}');
          if (!fs.existsSync(imagesDir)) fs.mkdirSync(imagesDir, { recursive: true });
          const bgMap = {
            navy: { bg: '#0f172a', card: '#1e293b', border: '#38bdf8', titleColor: '#38bdf8', textColor: '#f8fafc' },
            gold: { bg: '#271705', card: '#422006', border: '#f59e0b', titleColor: '#fbbf24', textColor: '#fef3c7' },
            red: { bg: '#450a0a', card: '#7f1d1d', border: '#f87171', titleColor: '#fca5a5', textColor: '#ffffff' }
          };
          const t = bgMap[theme] || bgMap.navy;
          const safeTitle = escapeXml(title || '現場公告');
          const lines = String(content || '請留意現場指引').split(/\r?\n/).slice(0, 4);
          const textTspans = lines.map((line, i) => {
            const dy = i === 0 ? 0 : 74;
            return `<tspan x="640" dy="${dy}">${escapeXml(line)}</tspan>`;
          }).join('');
          const startY = lines.length <= 1 ? 410 : lines.length === 2 ? 375 : 340;
          const svg = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="720" viewBox="0 0 1280 720">
  <rect width="1280" height="720" fill="${t.bg}"/>
  <rect x="56" y="56" width="1168" height="608" rx="28" fill="${t.card}" stroke="${t.border}" stroke-width="5"/>
  <text x="640" y="210" text-anchor="middle" fill="${t.titleColor}" font-family="Microsoft JhengHei, sans-serif" font-size="52" font-weight="bold">${safeTitle}</text>
  <line x1="240" y1="255" x2="1040" y2="255" stroke="${t.border}" stroke-width="2" stroke-opacity="0.45"/>
  <text x="640" y="${startY}" text-anchor="middle" fill="${t.textColor}" font-family="Microsoft JhengHei, sans-serif" font-size="54" font-weight="bold">${textTspans}</text>
</svg>`;
          const noticeFileName = '00_臨時公告字卡.svg';
          fs.writeFileSync(path.join(imagesDir, noticeFileName), svg, 'utf8');
          stateMachine.setPools({
            imagePool: poolManager.scanImages()
          });
          const noticeId = '00_臨時公告字卡';
          const act = target === 'pgm' ? DECK_ACTIONS.PLAY_MEDIA_PGM : DECK_ACTIONS.LOAD_MEDIA_PVW;
          const updatedState = await handleAction(act, { mediaId: noticeId, type: 'image' });
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ ok: true, noticeId, state: updatedState }));
        } catch (err) {
          res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ ok: false, error: err.message }));
        }
      });
      return;
    }

    // 主視覺上傳 API (支援 Base64 Data URL)
    if (pathname === '/api/upload-key-visual' && req.method === 'POST') {
      let body = '';
      req.on('data', (c) => {
        body += c;
        if (body.length > 50 * 1024 * 1024) {
          res.writeHead(413, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ ok: false, error: 'Payload Too Large' }));
          req.destroy();
        }
      });
      req.on('end', () => {
        try {
          const parsed = JSON.parse(body || '{}');
          const dataUrl = parsed.dataUrl;
          const fileName = parsed.fileName || 'kv.png';
          if (!dataUrl || typeof dataUrl !== 'string') {
            res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
            res.end(JSON.stringify({ ok: false, error: 'Missing dataUrl parameter' }));
            return;
          }
          if (!fs.existsSync(keyVisualDir)) {
            fs.mkdirSync(keyVisualDir, { recursive: true });
          }
          const matches = dataUrl.match(/^data:([A-Za-z-+\/]+);base64,(.+)$/);
          let ext = '.png';
          if (fileName) {
            const parsedExt = path.extname(fileName).toLowerCase();
            if (['.png', '.jpg', '.jpeg', '.webp', '.svg'].includes(parsedExt)) {
              ext = parsedExt;
            }
          }
          const targetFileName = `kv${ext}`;
          const targetFilePath = path.join(keyVisualDir, targetFileName);

          const buffer = matches ? Buffer.from(matches[2], 'base64') : Buffer.from(dataUrl, 'base64');
          fs.writeFileSync(targetFilePath, buffer);

          const kvUrl = `/key-visual/${encodeURIComponent(targetFileName)}?t=${Date.now()}`;
          stateMachine.dispatch(DECK_ACTIONS.SET_KEY_VISUAL, { url: kvUrl });
          broadcastState();

          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ ok: true, url: kvUrl }));
        } catch (err) {
          res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ ok: false, error: err.message }));
        }
      });
      return;
    }

    // 綜合素材二進制分段/串流上傳 API (支援直接把 2GB+ PPT/影片抓進來，絕不吃爆內存)
    if (pathname === '/api/upload-media' && req.method === 'POST') {
      const qFileName = reqUrl.searchParams.get('filename') || req.headers['x-file-name'];
      if (qFileName) {
        // 二進制原始串流寫檔 (直接 pipe 到磁碟，零 Base64 膨脹，支援幾 GB 檔案)
        let rawDecoded = qFileName;
        try { rawDecoded = decodeURIComponent(qFileName); } catch { }
        const safeBaseName = path.basename(rawDecoded)
          .replace(/[<>:"/\\|?*\x00-\x1F]/g, '_')
          .trim();
        const ext = path.extname(safeBaseName).toLowerCase();
        let targetDir = null;
        let fileType = null;

        if (['.pptx', '.ppt', '.ppsx', '.pptm', '.ppsm'].includes(ext)) {
          targetDir = slidesDir;
          fileType = 'ppt';
        } else if (resolveDocTypeByExt(safeBaseName)) {
          targetDir = docsDir;
          fileType = resolveDocTypeByExt(safeBaseName);
        } else if (['.mp4', '.webm', '.mov', '.mkv'].includes(ext)) {
          targetDir = videosDir;
          fileType = 'video';
        } else if (['.png', '.jpg', '.jpeg', '.webp', '.svg', '.gif'].includes(ext)) {
          targetDir = imagesDir;
          fileType = 'image';
        } else if (['.mp3', '.wav', '.m4a', '.aac', '.ogg', '.flac'].includes(ext)) {
          targetDir = audiosDir;
          fileType = 'audio';
        } else {
          res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ ok: false, error: '不支援的檔案格式' }));
          return;
        }

        if (!fs.existsSync(targetDir)) fs.mkdirSync(targetDir, { recursive: true });
        const targetFilePath = path.join(targetDir, safeBaseName);
        const fileStream = fs.createWriteStream(targetFilePath);

        req.pipe(fileStream);

        fileStream.on('finish', async () => {
          try {
            if (fileType === 'ppt') {
              if (!mockPpt) {
                try {
                  const scanRes = await pptEngine.scanAndExport({ slidesDir, previewsDir });
                  if (scanRes && scanRes.ok && scanRes.metadata) {
                    pptMetaMap = scanRes.metadata;
                  }
                } catch (e) {
                  console.error('[UploadMedia] PPT 預覽掃描警告:', e.message);
                }
              }
            } else if (fileType === 'pdf' || fileType === 'word') {
              const rawBase = safeBaseName.replace(/\.(pdf|docx|doc)$/i, '');
              const docId = `${fileType}_${rawBase}`;
              const docRes = await docEngine.prepareDocument({
                docId,
                filePath: targetFilePath,
                previewDeckDir: path.join(previewsDir, docId),
                initialPages: 3,
                force: true,
                onBackgroundComplete: (updatedMeta) => {
                  docMetaMap[docId] = updatedMeta;
                  stateMachine.setPools({ docPool: poolManager.scanDocs(docMetaMap) });
                  broadcastState();
                }
              });
              if (!docRes || !docRes.ok) {
                try { fs.rmSync(targetFilePath, { force: true }); } catch {}
                res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
                res.end(JSON.stringify({ ok: false, code: docRes?.code || 'DOC_ERROR', error: docRes?.error || '文件轉檔失敗' }));
                return;
              }
              docMetaMap[docId] = docRes.meta;
            }
            stateMachine.setPools({
              pptPool: poolManager.scanSlides(pptMetaMap),
              docPool: poolManager.scanDocs(docMetaMap),
              videoPool: poolManager.scanVideos(),
              imagePool: poolManager.scanImages(),
              audioPool: poolManager.scanAudios()
            });
            broadcastState();
            res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
            res.end(JSON.stringify({ ok: true, fileType, fileName: safeBaseName, state: stateMachine.getState() }));
          } catch (err) {
            console.error('[UploadMedia] 刷新池處理異常:', err);
            res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
            res.end(JSON.stringify({ ok: true, fileType, fileName: safeBaseName, state: stateMachine.getState() }));
          }
        });

        fileStream.on('error', (err) => {
          res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ ok: false, error: err.message }));
        });
        return;
      }

      // 相容原有 JSON / Base64 上傳 (支援上限放寬至 2GB)
      let body = '';
      req.on('data', (c) => {
        body += c;
        if (body.length > 2048 * 1024 * 1024) {
          res.writeHead(413, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ ok: false, error: '檔案過大 (限 2GB 內)' }));
          req.destroy();
        }
      });
      req.on('end', async () => {
        try {
          const { dataUrl, fileName } = JSON.parse(body || '{}');
          if (!dataUrl || !fileName) {
            res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
            res.end(JSON.stringify({ ok: false, error: '缺少 dataUrl 或 fileName' }));
            return;
          }

          const safeBaseName = path.basename(fileName).replace(/[^a-zA-Z0-9_\-\u4e00-\u9fa5.]/g, '_');
          const ext = path.extname(safeBaseName).toLowerCase();
          let targetDir = null;
          let fileType = null;

          if (['.pptx', '.ppt', '.ppsx', '.pptm', '.ppsm'].includes(ext)) {
            targetDir = slidesDir;
            fileType = 'ppt';
          } else if (resolveDocTypeByExt(safeBaseName)) {
            targetDir = docsDir;
            fileType = resolveDocTypeByExt(safeBaseName);
          } else if (['.mp4', '.webm', '.mov', '.mkv'].includes(ext)) {
            targetDir = videosDir;
            fileType = 'video';
          } else if (['.png', '.jpg', '.jpeg', '.webp', '.svg', '.gif'].includes(ext)) {
            targetDir = imagesDir;
            fileType = 'image';
          } else if (['.mp3', '.wav', '.m4a', '.aac', '.ogg', '.flac'].includes(ext)) {
            targetDir = audiosDir;
            fileType = 'audio';
          } else {
            res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
            res.end(JSON.stringify({ ok: false, error: '僅支援 PPT / PDF / Word 文件檔、影片檔、圖片檔或音訊檔' }));
            return;
          }

          if (!fs.existsSync(targetDir)) fs.mkdirSync(targetDir, { recursive: true });
          const targetFilePath = path.join(targetDir, safeBaseName);
          const matches = dataUrl.match(/^data:([A-Za-z-+\/]+);base64,(.+)$/);
          const buffer = matches ? Buffer.from(matches[2], 'base64') : Buffer.from(dataUrl, 'base64');
          fs.writeFileSync(targetFilePath, buffer);

          if (fileType === 'pdf' || fileType === 'word') {
            const rawBase = safeBaseName.replace(/\.(pdf|docx|doc)$/i, '');
            const docId = `${fileType}_${rawBase}`;
            const docRes = await docEngine.prepareDocument({
              docId,
              filePath: targetFilePath,
              previewDeckDir: path.join(previewsDir, docId),
              initialPages: 3,
              force: true
            });
            if (!docRes || !docRes.ok) {
              try { fs.rmSync(targetFilePath, { force: true }); } catch {}
              res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
              res.end(JSON.stringify({ ok: false, code: docRes?.code || 'DOC_ERROR', error: docRes?.error || '文件轉檔失敗' }));
              return;
            }
            docMetaMap[docId] = docRes.meta;
          }

          await handleAction(DECK_ACTIONS.REFRESH_POOLS);

          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ ok: true, fileType, fileName: safeBaseName, state: stateMachine.getState() }));
        } catch (err) {
          res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ ok: false, error: err.message }));
        }
      });
      return;
    }

    // 📖 大慈恩 12 系列原生內建播控與多講次卡片 API (零外部 Port 9998 依賴，並相容外部 Bridge 測試)
    if (pathname === '/api/amrtf/status' && req.method === 'GET') {
      const baseStatus = (amrtfBridge && amrtfBridge.getState().connected)
        ? amrtfBridge.getStatus()
        : amrtfController.getStatus();
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({
        ...baseStatus,
        series: AMRTF_SERIES_CATALOG,
        cues: amrtfCueStore.loadCues()
      }));
      return;
    }

    // 各系列官網最新講次：GET /api/amrtf/series/<id>?lessons=1&refresh=1（過期時等最多 8 秒重抓，失敗回舊資料）
    const amrtfSeriesMatch = pathname.match(/^\/api\/amrtf\/series\/([A-Za-z0-9_-]+)$/);
    if (amrtfSeriesMatch && req.method === 'GET') {
      const seriesId = amrtfSeriesMatch[1];
      const reqUrl = new URL(req.url, 'http://localhost');
      const withLessons = reqUrl.searchParams.get('lessons') === '1';
      let info = amrtfLessonRegistry.getInfo(seriesId, { withLessons });
      if (!info) {
        res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, error: '未知系列' }));
        return;
      }
      if (reqUrl.searchParams.get('refresh') === '1' && info.supported && (info.source === 'seed' || !info.fresh)) {
        const timeout = new Promise((resolve) => setTimeout(() => resolve(null), 8000));
        await Promise.race([amrtfLessonRegistry.refresh(seriesId), timeout]);
        info = amrtfLessonRegistry.getInfo(seriesId, { withLessons });
      }
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: true, info }));
      return;
    }
    if (pathname === '/core/amrtf-lesson-logic.mjs' || pathname === '/core/amrtf-series-catalog.mjs') {
      res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8' });
      res.end(fs.readFileSync(path.join(__dirname, 'src', 'core', pathname.slice('/core/'.length)), 'utf8'));
      return;
    }

    if (pathname === '/api/amrtf-cues' && req.method === 'GET') {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: true, cues: amrtfCueStore.loadCues(), series: AMRTF_SERIES_CATALOG }));
      return;
    }

    // 流程裡各大慈恩項目的官網頁面狀態（只回報，不刪除）
    if (pathname === '/api/amrtf-cues/page-status' && req.method === 'GET') {
      const statuses = {};
      if (amrtfPageChecker) {
        await Promise.all(amrtfCueStore.loadCues().map(async (cue) => {
          const status = await amrtfPageChecker.check(cue.url);
          statuses[cue.id] = status;
          if (status === 'missing') recordMissingPage(cue, 'sweep');
        }));
      }
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: true, statuses }));
      return;
    }

    if (pathname === '/api/amrtf-cues' && req.method === 'POST') {
      let body = '';
      req.on('data', (chunk) => { body += chunk; });
      req.on('end', async () => {
        try {
          const parsed = JSON.parse(body || '{}');
          const built = buildAmrtfLessonCue({
            seriesId: parsed.seriesId,
            lessonInput: parsed.lessonInput,
            rawUrl: parsed.rawUrl
          });
          if (!built.ok || !built.cue) {
            res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
            res.end(JSON.stringify({ ok: false, error: built.error || '無法建立大慈恩講次卡片' }));
            return;
          }
          let warning = '';
          if (amrtfPageChecker) {
            const status = await amrtfPageChecker.check(built.cue.url);
            if (status === 'missing') {
              recordMissingPage(built.cue, 'add');
              res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
              res.end(JSON.stringify({
                ok: false,
                code: 'PAGE_NOT_FOUND',
                error: `官網沒有「${built.cue.title}」這個頁面，沒有加入。請確認講次或代號`
              }));
              return;
            }
            if (status === 'unknown') {
              warning = '目前無法連上官網確認頁面是否存在，仍已加入';
              flightRecorder.record('amrtf', 'PAGE_CHECK_SKIPPED', { title: built.cue.title, url: built.cue.url }, 'warn');
            }
          }
          // 選項 A：新卡片自動繼承最後一次調整好的外觀（護眼主題／字級等）
          const lastAppearance = amrtfCueStore.getLastAppearance() || amrtfController.exportHandoffSnapshot('pvw');
          const { cue, cues } = amrtfCueStore.addCue(built.cue, { inheritAppearance: lastAppearance });
          stateMachine.setPools({ amrtfCuePool: cues });
          if (cue && parsed.sendToPvw !== false) {
            await handleAction(DECK_ACTIONS.LOAD_AMRTF_PVW, { cueId: cue.id });
          } else {
            broadcastState();
          }
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ ok: true, cue, cues, warning, state: stateMachine.getState() }));
        } catch (err) {
          res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ ok: false, error: err.message }));
        }
      });
      return;
    }

    if (pathname.startsWith('/api/amrtf-cues/') && req.method === 'DELETE') {
      const cueId = decodeURIComponent(pathname.slice('/api/amrtf-cues/'.length));
      (async () => {
        try {
          const prev = stateMachine.getState();
          const wasActiveInPgm = prev.outputMode === 'amrtf' && prev.activeMedia && prev.activeMedia.id === cueId;
          const { deleted, cues } = amrtfCueStore.deleteCue(cueId);
          if (wasActiveInPgm) {
            await amrtfController.hideAndPause();
          }
          stateMachine.setPools({ amrtfCuePool: cues });
          broadcastState();
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ ok: deleted, deleted, cues, state: stateMachine.getState() }));
        } catch (err) {
          res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ ok: false, error: err.message }));
        }
      })();
      return;
    }

    if ((pathname === '/api/amrtf/preview/pgm' || pathname === '/api/amrtf/preview/pvw') && req.method === 'GET') {
      const target = pathname.endsWith('/pvw') ? 'pvw' : 'pgm';
      const frame = amrtfController.getPreviewFrame(target);
      if (!frame || !frame.buffer) {
        res.writeHead(204, { 'Cache-Control': 'no-store, max-age=0' });
        res.end();
        return;
      }
      res.writeHead(200, {
        'Content-Type': 'image/jpeg',
        'Content-Length': frame.buffer.length,
        'Cache-Control': 'no-store, max-age=0'
      });
      res.end(frame.buffer);
      return;
    }

    if (pathname === '/api/amrtf/scroll' && req.method === 'POST') {
      let body = '';
      req.on('data', (chunk) => { body += chunk; });
      req.on('end', async () => {
        try {
          const parsed = JSON.parse(body || '{}');
          const target = parsed.target === 'pgm' ? 'pgm' : 'pvw';
          const result = await amrtfController.scroll(Number(parsed.deltaY) || 0, target, {
            pauseAutoScroll: Boolean(parsed.pauseAutoScroll)
          });
          persistAmrtfSlotPrefs(target);
          flightRecorder.record('amrtf', 'SCROLL', { target, deltaY: Number(parsed.deltaY) || 0, scrollY: result.scrollY, pauseAutoScroll: Boolean(parsed.pauseAutoScroll) });
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ ...result, state: stateMachine.getState() }));
        } catch (err) {
          res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ ok: false, error: err.message }));
        }
      });
      return;
    }

    if (pathname === '/api/amrtf/command' && req.method === 'POST') {
      let body = '';
      req.on('data', (chunk) => { body += chunk; });
      req.on('end', async () => {
        try {
          const parsed = JSON.parse(body || '{}');
          const target = parsed.target === 'pvw' ? 'pvw' : 'pgm';
          let result;
          if (amrtfBridge && amrtfBridge.getState().connected) {
            result = amrtfBridge.sendCommand(parsed.command, parsed.params || {});
          } else {
            result = await amrtfController.sendCommand(parsed.command, parsed.params || {}, target);
            persistAmrtfSlotPrefs(target);
          }
          flightRecorder.record('amrtf', 'COMMAND', { target, command: parsed.command, params: parsed.params || {}, ok: result.ok });
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ ...result, state: stateMachine.getState() }));
        } catch (err) {
          res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ ok: false, error: err.message }));
        }
      });
      return;
    }

    if (pathname === '/api/amrtf/settings' && req.method === 'POST') {
      let body = '';
      req.on('data', (chunk) => { body += chunk; });
      req.on('end', async () => {
        try {
          const parsed = JSON.parse(body || '{}');
          const target = parsed.target === 'pvw' ? 'pvw' : 'pgm';
          const result = await amrtfController.updateSettings(parsed, target);
          persistAmrtfSlotPrefs(target);
          flightRecorder.record('amrtf', 'SETTINGS', { target, patch: parsed, ok: result.ok });
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ ...result, state: stateMachine.getState() }));
        } catch (err) {
          res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ ok: false, error: err.message }));
        }
      });
      return;
    }

    if (pathname === '/api/amrtf/default-style' && req.method === 'GET') {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: true, defaultStyle: amrtfCueStore.loadDefaultStyle() }));
      return;
    }

    if (pathname === '/api/amrtf/default-style' && req.method === 'POST') {
      let body = '';
      req.on('data', (chunk) => { body += chunk; });
      req.on('end', () => {
        try {
          const parsed = JSON.parse(body || '{}');
          const target = parsed.target === 'pgm' ? 'pgm' : 'pvw';
          const slotState = amrtfController.getState()[target] || amrtfController.getState();
          const hasLoadedCue = Boolean(slotState?.activeCueId);
          const styleInput = {
            theme: parsed.theme ?? slotState?.theme,
            fontScale: parsed.fontScale ?? slotState?.fontScale,
            scrollMode: parsed.scrollMode ?? slotState?.scrollMode,
            speechMode: parsed.speechMode ?? slotState?.speechMode,
            showVideoFrame: parsed.showVideoFrame ?? slotState?.showVideoFrame,
            playbackRate: parsed.playbackRate ?? slotState?.playbackRate,
            engineType: parsed.engineType ?? (hasLoadedCue ? slotState?.engineType : undefined)
          };
          const saved = amrtfCueStore.saveDefaultStyle(styleInput);
          amrtfController.applyDefaultStyleToIdleSlots(saved);
          stateMachine.setStyleDefaults({ amrtfDefaultStyle: saved });
          if (!amrtfWsUrl) {
            stateMachine.dispatch(DECK_ACTIONS.SYNC_AMRTF_STATE, amrtfController.getState());
          } else {
            stateMachine.state.amrtf.connected = false;
          }
          broadcastState();
          flightRecorder.record('amrtf', 'SAVE_DEFAULT_STYLE', { target, defaultStyle: saved });
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ ok: true, defaultStyle: saved, state: stateMachine.getState() }));
        } catch (err) {
          res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ ok: false, error: err.message }));
        }
      });
      return;
    }

    // 📝 文字速投卡 API：永久預設樣式讀取與設定 (assets/texts/_default-style.json，重開與更新永久保留)
    if (pathname === '/api/texts/default-style' && req.method === 'GET') {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: true, defaultStyle: poolManager.loadTextDefaultStyle() }));
      return;
    }

    if (pathname === '/api/texts/default-style' && req.method === 'POST') {
      let body = '';
      req.on('data', (chunk) => { body += chunk; });
      req.on('end', () => {
        try {
          const parsed = JSON.parse(body || '{}');
          const saved = poolManager.saveTextDefaultStyle(parsed);
          stateMachine.setStyleDefaults({ textDefaultStyle: saved });
          broadcastState();
          flightRecorder.record('text', 'SAVE_DEFAULT_STYLE', { defaultStyle: saved });
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ ok: true, defaultStyle: saved, state: stateMachine.getState() }));
        } catch (err) {
          res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ ok: false, error: err.message }));
        }
      });
      return;
    }

    // 📝 文字速投卡 API：儲存/更新文字卡至左側流程隊列 (assets/texts/*.json，程式退出永久保留)
    if (pathname === '/api/texts/save' && req.method === 'POST') {
      let body = '';
      req.on('data', (chunk) => { body += chunk; });
      req.on('end', () => {
        try {
          const parsed = JSON.parse(body || '{}');
          const saved = poolManager.saveTextDeck(parsed);
          stateMachine.setPools({
            textPool: poolManager.scanTexts()
          });
          broadcastState();
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ ok: true, textDeck: saved, state: stateMachine.getState() }));
        } catch (err) {
          res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ ok: false, error: err.message }));
        }
      });
      return;
    }

    // 📝 文字速投卡 API：永久刪除文字卡
    if (pathname === '/api/texts/delete' && req.method === 'POST') {
      let body = '';
      req.on('data', (chunk) => { body += chunk; });
      req.on('end', () => {
        try {
          const parsed = JSON.parse(body || '{}');
          const result = poolManager.deleteTextDeck(parsed.id);
          const cur = stateMachine.getState();
          if (cur.pvwMedia?.type === 'text' && cur.pvwMedia.id === result.id) {
            stateMachine.dispatch(DECK_ACTIONS.CLEAR_PVW_VIDEO);
            stateMachine.state.pvwMedia = null;
          }
          if (cur.activeMedia?.type === 'text' && cur.activeMedia.id === result.id) {
            stateMachine.dispatch(DECK_ACTIONS.STOP_MEDIA);
          }
          stateMachine.setPools({
            textPool: poolManager.scanTexts()
          });
          broadcastState();
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ ok: result.deleted, ...result, state: stateMachine.getState() }));
        } catch (err) {
          res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ ok: false, error: err.message }));
        }
      });
      return;
    }

    // 🎙️ 內建錄音上傳 API (存至 assets/recordings/*.webm，程式退出絕不刪除)
    if (pathname === '/api/recordings/upload' && req.method === 'POST') {
      const qFileName = reqUrl.searchParams.get('filename') || req.headers['x-file-name'] || `錄音_${Date.now()}.webm`;
      let rawDecoded = qFileName;
      try { rawDecoded = decodeURIComponent(qFileName); } catch { }
      let safeBaseName = path.basename(rawDecoded)
        .replace(/[<>:"/\\|?*\x00-\x1F]/g, '_')
        .trim();
      if (!safeBaseName) safeBaseName = `錄音_${Date.now()}.webm`;
      if (!/\.(webm|mp3|wav|m4a|ogg)$/i.test(safeBaseName)) {
        safeBaseName += '.webm';
      }
      if (!fs.existsSync(recordingsDir)) fs.mkdirSync(recordingsDir, { recursive: true });
      const resolvedRoot = path.resolve(recordingsDir);
      const targetFilePath = path.resolve(recordingsDir, safeBaseName);
      if (!targetFilePath.startsWith(resolvedRoot + path.sep)) {
        res.writeHead(403, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, error: 'Forbidden filename' }));
        return;
      }
      const fileStream = fs.createWriteStream(targetFilePath);
      req.pipe(fileStream);
      fileStream.on('finish', () => {
        const audioPool = poolManager.scanAudios();
        stateMachine.setPools({ audioPool });
        broadcastState();
        const created = audioPool.find((a) => a.isRecording && a.fileName === safeBaseName) || null;
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: true, recording: created, fileName: safeBaseName, state: stateMachine.getState() }));
      });
      fileStream.on('error', (err) => {
        res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, error: err.message }));
      });
      return;
    }

    // 🔊 Windows 原生 WASAPI Loopback 一鍵靜默系統錄音 / 系統＋麥克風混音 API（免彈分享框）
    if (pathname === '/api/recordings/system/status' && req.method === 'GET') {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: true, status: systemRecorder.getStatus() }));
      return;
    }

    if (pathname === '/api/recordings/system/start' && req.method === 'POST') {
      let body = '';
      req.on('data', (chunk) => { body += chunk; });
      req.on('end', async () => {
        try {
          const parsed = JSON.parse(body || '{}');
          const status = await systemRecorder.start({
            fileName: parsed.fileName || '',
            mode: parsed.mode === 'system_plus_mic' ? 'system_plus_mic' : 'system'
          });
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ ok: true, status }));
        } catch (err) {
          res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ ok: false, error: err.message }));
        }
      });
      return;
    }

    if (pathname === '/api/recordings/system/stop' && req.method === 'POST') {
      systemRecorder.stop().then((result) => {
        if (!result.ok) {
          res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify(result));
          return;
        }
        const audioPool = poolManager.scanAudios();
        stateMachine.setPools({ audioPool });
        broadcastState();
        const created = audioPool.find((a) => a.isRecording && a.fileName === result.fileName) || null;
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({
          ok: true,
          recording: created,
          fileName: result.fileName,
          bytes: result.bytes,
          mode: result.mode,
          state: stateMachine.getState()
        }));
      }).catch((err) => {
        res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, error: err.message }));
      });
      return;
    }

    // ✏️ 重新命名永久保留錄音檔（同步更新所有綁定該錄音之文字卡）
    if (pathname === '/api/recordings/rename' && req.method === 'POST') {
      let body = '';
      req.on('data', (chunk) => { body += chunk; });
      req.on('end', () => {
        try {
          const parsed = JSON.parse(body || '{}');
          const result = poolManager.renameRecordingAsset({
            id: parsed.id,
            fileName: parsed.fileName,
            newTitle: parsed.newTitle
          });
          if (!result.renamed) {
            res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
            res.end(JSON.stringify({ ok: false, error: result.error || '重新命名失敗' }));
            return;
          }
          stateMachine.setPools({
            audioPool: poolManager.scanAudios(),
            textPool: poolManager.scanTexts()
          });
          broadcastState();
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({
            ok: true,
            recording: result.newAsset,
            oldAsset: result.oldAsset,
            updatedTextIds: result.updatedTextIds,
            state: stateMachine.getState()
          }));
        } catch (err) {
          res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ ok: false, error: err.message }));
        }
      });
      return;
    }

    // 🗑️ 永久刪除音檔（含錄音檔與一般音檔，並自動解除關聯文字卡綁定）
    if (pathname === '/api/assets/delete-audio' && req.method === 'POST') {
      let body = '';
      req.on('data', (chunk) => { body += chunk; });
      req.on('end', () => {
        try {
          const parsed = JSON.parse(body || '{}');
          const result = poolManager.deleteAudioAsset({
            id: parsed.id,
            fileName: parsed.fileName,
            isRecording: typeof parsed.isRecording === 'boolean' ? parsed.isRecording : null
          });
          const cur = stateMachine.getState();
          if (result.deletedAsset) {
            const delId = result.deletedAsset.id;
            const delFile = result.deletedAsset.fileName;
            if (cur.activeMedia?.type === 'audio' && (cur.activeMedia.id === delId || cur.activeMedia.fileName === delFile)) {
              stateMachine.dispatch(DECK_ACTIONS.STOP_MEDIA);
            }
            if (cur.pvwMedia?.type === 'audio' && (cur.pvwMedia.id === delId || cur.pvwMedia.fileName === delFile)) {
              stateMachine.dispatch(DECK_ACTIONS.CLEAR_PVW_VIDEO);
            }
          }
          stateMachine.setPools({
            audioPool: poolManager.scanAudios(),
            textPool: poolManager.scanTexts()
          });
          broadcastState();
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ ok: result.deleted, ...result, state: stateMachine.getState() }));
        } catch (err) {
          res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ ok: false, error: err.message }));
        }
      });
      return;
    }

    if (pathname === '/api/action' && req.method === 'POST') {
      let body = '';
      req.on('data', (chunk) => { body += chunk; });
      req.on('end', async () => {
        try {
          const parsed = JSON.parse(body || '{}');
          const updatedState = await handleAction(parsed.action, parsed.payload || {});
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ ok: true, state: updatedState, rev: stateRev }));
        } catch (err) {
          res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ ok: false, error: err.message }));
        }
      });
      return;
    }

    // ========================================================================
    // 🌐 廣論連結產生器與無邊框網頁舞台 API (Lamrim Web Stage)
    // ========================================================================
    if (pathname === '/api/web-cues' && req.method === 'GET') {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: true, cues: webCueStore.loadCues(), webStage: stateMachine.getState().webStage }));
      return;
    }

    if (pathname === '/api/web-cues/parse' && req.method === 'POST') {
      let body = '';
      req.on('data', (chunk) => { body += chunk; });
      req.on('end', () => {
        try {
          const parsed = JSON.parse(body || '{}');
          const items = parseWebCueInput(parsed.rawText || parsed.text || '', {
            autoplay: Boolean(stateMachine.getState().webStage?.autoPlayOnCut)
          });
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ ok: true, items }));
        } catch (err) {
          res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ ok: false, error: err.message }));
        }
      });
      return;
    }

    if (pathname === '/api/web-cues' && req.method === 'POST') {
      let body = '';
      req.on('data', (chunk) => { body += chunk; });
      req.on('end', () => {
        try {
          const parsed = JSON.parse(body || '{}');
          const toAdd = Array.isArray(parsed.items) && parsed.items.length > 0
            ? parsed.items
            : parseWebCueInput(parsed.rawText || parsed.text || parsed.url || '');
          if (!toAdd || toAdd.length === 0) {
            res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
            res.end(JSON.stringify({ ok: false, error: '未偵測到有效的 http(s) 廣論或 YouTube 連結' }));
            return;
          }
          const { added, cues } = webCueStore.addCues(toAdd);
          stateMachine.setPools({ webCuePool: cues });
          broadcastState();
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ ok: true, added, cues, state: stateMachine.getState() }));
        } catch (err) {
          res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ ok: false, error: err.message }));
        }
      });
      return;
    }

    if (pathname.startsWith('/api/web-cues/') && req.method === 'DELETE') {
      const cueId = decodeURIComponent(pathname.slice('/api/web-cues/'.length));
      (async () => {
        try {
          const prev = stateMachine.getState();
          const wasActiveInPgm = prev.outputMode === 'web' && prev.activeMedia && prev.activeMedia.id === cueId;
          const { deleted, cues } = webCueStore.deleteCue(cueId);
          if (wasActiveInPgm) {
            await webStageController.hideAndPause();
          }
          stateMachine.setPools({ webCuePool: cues });
          broadcastState();
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ ok: deleted, deleted, cues, state: stateMachine.getState() }));
        } catch (err) {
          res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ ok: false, error: err.message }));
        }
      })();
      return;
    }

    if ((pathname === '/api/web-stage/preview/pgm' || pathname === '/api/web-stage/preview/pvw') && req.method === 'GET') {
      const target = pathname.endsWith('/pvw') ? 'pvw' : 'pgm';
      const frame = webStageController.getPreviewFrame(target);
      if (!frame || !frame.buffer) {
        res.writeHead(204, { 'Cache-Control': 'no-store, max-age=0' });
        res.end();
        return;
      }
      res.writeHead(200, {
        'Content-Type': 'image/jpeg',
        'Content-Length': frame.buffer.length,
        'Cache-Control': 'no-store, max-age=0'
      });
      res.end(frame.buffer);
      return;
    }

    // 🖱️ 雙監視器 (PVW/PGM) 滑鼠座標穿透點擊與滾輪控制統一中樞（方案 A 分引擎無感注入 ＋ 方案 C 互動鎖硬門禁）
    if (pathname === '/api/monitor/mouse' && req.method === 'POST') {
      let body = '';
      req.on('data', (chunk) => { body += chunk; });
      req.on('end', async () => {
        try {
          const parsed = JSON.parse(body || '{}');
          const curState = stateMachine.getState();
          const decision = resolveMonitorMouseDecision({
            state: curState,
            slot: parsed.slot,
            eventType: parsed.eventType || 'click',
            normX: parsed.normX,
            normY: parsed.normY,
            deltaY: parsed.deltaY,
            insideContent: parsed.insideContent !== false,
            hitOverlay: Boolean(parsed.hitOverlay)
          });

          if (!decision.allowed) {
            res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
            res.end(JSON.stringify({
              ok: false,
              blocked: true,
              reason: decision.reason,
              slot: decision.slot,
              engine: decision.engine,
              state: curState
            }));
            return;
          }

          if (decision.action === 'PPT_INTERACTIVE_CLICK') {
            const slotObj = decision.slot === 'pgm' ? curState.pgm : curState.pvw;
            const rawDeckId = slotObj?.deckId || null;
            const comDeckId = resolvePptComDeckId(rawDeckId);
            const clickRes = await pptEngine.clickSlot({
              slot: decision.slot,
              deckId: comDeckId,
              normX: decision.normX,
              normY: decision.normY,
              currentSlide: slotObj?.currentSlide || 1
            });

            if (clickRes && clickRes.ok && clickRes.hit) {
              if (clickRes.runtime) {
                stateMachine.dispatch(DECK_ACTIONS.SYNC_PPT_RUNTIME, {
                  slot: decision.slot,
                  ...clickRes.runtime,
                  deckId: rawDeckId
                });
              } else if (clickRes.targetSlide >= 1) {
                stateMachine.dispatch(
                  decision.slot === 'pgm' ? DECK_ACTIONS.PGM_GOTO : DECK_ACTIONS.PVW_GOTO,
                  { slide: clickRes.targetSlide }
                );
              }
              broadcastState();

              // 若為頁內觸發動畫、內嵌媒體或 VB 巨集點擊，執行 +320ms 與 +700ms 雙連拍補幀，讓導播清楚看見畫面即時更新
              if (!mockPpt && (clickRes.kind === 'window_click' || clickRes.kind === 'run_macro')) {
                for (const delayMs of [320, 700]) {
                  const t = setTimeout(async () => {
                    if (isShuttingDown) return;
                    try {
                      const liveCap = await pptEngine.captureSlotLive({ slot: decision.slot, deckId: comDeckId });
                      if (isShuttingDown) return;
                      if (liveCap && liveCap.ok && liveCap.runtime) {
                        const latest = stateMachine.getState();
                        const latestSlotDeck = decision.slot === 'pgm' ? latest.pgm?.deckId : latest.pvw?.deckId;
                        if (latestSlotDeck === rawDeckId) {
                          stateMachine.dispatch(DECK_ACTIONS.SYNC_PPT_RUNTIME, {
                            slot: decision.slot,
                            ...liveCap.runtime,
                            deckId: rawDeckId
                          });
                          broadcastState();
                        }
                      }
                    } catch { }
                  }, delayMs);
                  if (typeof t.unref === 'function') t.unref();
                }
              }
            }

            flightRecorder.record('monitor', 'PPT_MOUSE_CLICK', {
              slot: decision.slot,
              normX: decision.normX,
              normY: decision.normY,
              hit: Boolean(clickRes?.hit),
              kind: clickRes?.kind || 'blank',
              macroName: clickRes?.macroName || '',
              targetSlide: clickRes?.targetSlide || 0
            });
            res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
            res.end(JSON.stringify({
              ok: true,
              slot: decision.slot,
              engine: 'ppt',
              hit: Boolean(clickRes?.hit),
              kind: clickRes?.kind || 'blank',
              macroName: clickRes?.macroName || '',
              targetSlide: clickRes?.targetSlide || 0,
              state: stateMachine.getState()
            }));
            return;
          }

          if (decision.action === 'AMRTF_CLICK') {
            const r = await amrtfController.clickAt(decision.normX, decision.normY, decision.slot);
            persistAmrtfSlotPrefs(decision.slot);
            if (!amrtfWsUrl) {
              stateMachine.dispatch(DECK_ACTIONS.SYNC_AMRTF_STATE, amrtfController.getState());
            }
            broadcastState();
            flightRecorder.record('monitor', 'AMRTF_MOUSE_CLICK', {
              slot: decision.slot,
              normX: decision.normX,
              normY: decision.normY,
              ok: Boolean(r?.ok)
            });
            res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
            res.end(JSON.stringify({
              ok: Boolean(r?.ok),
              slot: decision.slot,
              engine: 'amrtf',
              normX: decision.normX,
              normY: decision.normY,
              state: stateMachine.getState()
            }));
            return;
          }

          if (decision.action === 'AMRTF_WHEEL_SCROLL') {
            const r = await amrtfController.scroll(decision.deltaY, decision.slot, {
              pauseAutoScroll: true
            });
            persistAmrtfSlotPrefs(decision.slot);
            if (!amrtfWsUrl) {
              stateMachine.dispatch(DECK_ACTIONS.SYNC_AMRTF_STATE, amrtfController.getState());
            }
            broadcastState();
            flightRecorder.record('monitor', 'AMRTF_MOUSE_WHEEL', {
              slot: decision.slot,
              deltaY: decision.deltaY,
              scrollY: r?.scrollY,
              scrollMode: r?.scrollMode
            });
            res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
            res.end(JSON.stringify({
              ok: Boolean(r?.ok),
              slot: decision.slot,
              engine: 'amrtf',
              scrollY: r?.scrollY ?? 0,
              scrollMode: r?.scrollMode ?? 0,
              state: stateMachine.getState()
            }));
            return;
          }

          if (decision.action === 'WEB_CLICK') {
            const r = await webStageController.clickAt(decision.normX, decision.normY, decision.slot);
            stateMachine.dispatch(DECK_ACTIONS.SYNC_WEB_STAGE_STATE, webStageController.getState());
            broadcastState();
            flightRecorder.record('monitor', 'WEB_MOUSE_CLICK', {
              slot: decision.slot,
              normX: decision.normX,
              normY: decision.normY,
              ok: Boolean(r?.ok)
            });
            res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
            res.end(JSON.stringify({
              ok: Boolean(r?.ok),
              slot: decision.slot,
              engine: 'web',
              normX: decision.normX,
              normY: decision.normY,
              state: stateMachine.getState()
            }));
            return;
          }

          if (decision.action === 'WEB_WHEEL_SCROLL') {
            const r = await webStageController.scroll(decision.deltaY, decision.slot, {
              normX: parsed.normX,
              normY: parsed.normY
            });
            stateMachine.dispatch(DECK_ACTIONS.SYNC_WEB_STAGE_STATE, webStageController.getState());
            broadcastState();
            flightRecorder.record('monitor', 'WEB_MOUSE_WHEEL', {
              slot: decision.slot,
              deltaY: decision.deltaY,
              scrollY: r?.scrollY
            });
            res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
            res.end(JSON.stringify({
              ok: Boolean(r?.ok),
              slot: decision.slot,
              engine: 'web',
              scrollY: r?.scrollY ?? 0,
              state: stateMachine.getState()
            }));
            return;
          }

          res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ ok: false, error: 'Unhandled monitor mouse decision' }));
        } catch (err) {
          res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ ok: false, error: err.message }));
        }
      });
      return;
    }

    if (pathname === '/api/web-stage/control' && req.method === 'POST') {
      let body = '';
      req.on('data', (chunk) => { body += chunk; });
      req.on('end', async () => {
        try {
          const { command, deltaSec = 0 } = JSON.parse(body || '{}');
          let result = { ok: false, error: 'Unknown command' };
          if (command === 'togglePlay') result = await webStageController.togglePlayPause();
          else if (command === 'play') result = await webStageController.play();
          else if (command === 'pause') result = await webStageController.pause();
          else if (command === 'seek') result = await webStageController.seekRelative(Number(deltaSec) || 0);
          broadcastState();
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ ...result, state: stateMachine.getState() }));
        } catch (err) {
          res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ ok: false, error: err.message }));
        }
      });
      return;
    }

    if (pathname === '/api/web-stage/settings' && req.method === 'POST') {
      let body = '';
      req.on('data', (chunk) => { body += chunk; });
      req.on('end', async () => {
        try {
          const parsed = JSON.parse(body || '{}');
          if (typeof parsed.autoPlayOnCut === 'boolean') {
            await handleAction(DECK_ACTIONS.SET_WEB_AUTOPLAY, { autoPlayOnCut: parsed.autoPlayOnCut });
          }
          if (parsed.zoom !== undefined) {
            await handleAction(DECK_ACTIONS.SET_WEB_ZOOM, { zoom: Number(parsed.zoom) });
          }
          if (parsed.textSize === 'small' || parsed.textSize === 'medium' || parsed.textSize === 'large') {
            await handleAction(DECK_ACTIONS.SET_WEB_TEXT_SIZE, { textSize: parsed.textSize });
          }
          if (parsed.textStep === 'smaller' || parsed.textStep === 'larger') {
            await webStageController.applyTextSize(parsed.textStep);
            broadcastState();
          }
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ ok: true, webStage: stateMachine.getState().webStage, state: stateMachine.getState() }));
        } catch (err) {
          res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ ok: false, error: err.message }));
        }
      });
      return;
    }

    if (pathname === '/api/web-stage/open-helper' && req.method === 'POST') {
      let body = '';
      req.on('data', (chunk) => { body += chunk; });
      req.on('end', () => {
        try {
          const parsed = JSON.parse(body || '{}');
          const url = typeof parsed.url === 'string' && /^https?:\/\//i.test(parsed.url)
            ? parsed.url
            : 'https://lamrim-study-helper.pages.dev/';
          const result = webStageController.openHelperWindow(url);
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify(result));
        } catch (err) {
          res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ ok: false, error: err.message }));
        }
      });
      return;
    }

    // 🔎 Phase 2 原生廣論查詢 API（頁碼行數 / 原文文字 / 音檔時間 ➔ 建卡並直送 PVW 預覽）
    if (pathname === '/api/lamrim/query' && req.method === 'POST') {
      let body = '';
      req.on('data', (chunk) => { body += chunk; });
      req.on('end', async () => {
        try {
          const parsed = JSON.parse(body || '{}');
          const qRes = await lamrimQueryBridge.query(parsed);
          if (!qRes || !qRes.ok || !qRes.url) {
            res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
            res.end(JSON.stringify({ ok: false, error: qRes?.error || '查無對應廣論連結' }));
            return;
          }
          const rawLine = qRes.title ? `${qRes.title}\n${qRes.url}` : qRes.url;
          const items = parseWebCueInput(rawLine);
          if (!items.length) {
            res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
            res.end(JSON.stringify({ ok: false, error: '回傳連結格式無法解析' }));
            return;
          }
          const { added, cues } = webCueStore.addCues(items);
          stateMachine.setPools({ webCuePool: cues });
          const targetCue = added[0];
          const sendToPvw = parsed.sendToPvw !== false;
          if (targetCue && sendToPvw) {
            await handleAction(DECK_ACTIONS.LOAD_WEB_PVW, { cueId: targetCue.id });
          } else {
            broadcastState();
          }
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({
            ok: true,
            cue: targetCue,
            summary: qRes.summary || '',
            cues,
            state: stateMachine.getState()
          }));
        } catch (err) {
          res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ ok: false, error: err.message }));
        }
      });
      return;
    }

    // 投影片與文件預覽圖 / Word 轉出 PDF 服務 (/previews/<deckId>/slide-<n>.png 或 document.pdf)
    if (pathname.startsWith('/previews/')) {
      const rel = pathname.slice('/previews/'.length);
      const resolvedRoot = path.resolve(previewsDir);
      const filePath = path.resolve(previewsDir, rel);
      const isInsideRoot = filePath.startsWith(resolvedRoot + path.sep);
      if (!isInsideRoot && filePath !== resolvedRoot) {
        res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Forbidden');
        return;
      }
      const servePreviewFile = (targetFile) => {
        const isPdf = targetFile.toLowerCase().endsWith('.pdf');
        if (isPdf) {
          const stat = fs.statSync(targetFile);
          const fileSize = stat.size;
          const range = req.headers.range;
          if (range) {
            const match = /^bytes=(\d*)-(\d*)$/.exec(String(range).trim());
            if (!match || (match[1] === '' && match[2] === '')) {
              res.writeHead(416, { 'Content-Range': `bytes */${fileSize}` });
              res.end();
              return;
            }
            const start = match[1] !== '' ? parseInt(match[1], 10) : 0;
            const rawEnd = match[2] !== '' ? parseInt(match[2], 10) : fileSize - 1;
            const end = Math.min(rawEnd, fileSize - 1);
            if (Number.isNaN(start) || Number.isNaN(end) || start < 0 || start >= fileSize || start > end) {
              res.writeHead(416, { 'Content-Range': `bytes */${fileSize}` });
              res.end();
              return;
            }
            res.writeHead(206, {
              'Content-Range': `bytes ${start}-${end}/${fileSize}`,
              'Accept-Ranges': 'bytes',
              'Content-Length': (end - start) + 1,
              'Content-Type': 'application/pdf',
              'Cache-Control': 'no-cache'
            });
            fs.createReadStream(targetFile, { start, end }).pipe(res);
            return;
          }
          res.writeHead(200, { 'Content-Length': fileSize, 'Content-Type': 'application/pdf', 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-cache' });
          fs.createReadStream(targetFile).pipe(res);
          return;
        }
        res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'no-cache' });
        fs.createReadStream(targetFile).pipe(res);
      };

      if (isInsideRoot && fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
        servePreviewFile(filePath);
        return;
      }
      // 跨池兜底：若為 _live_*.png 或預覽圖落在常用素材池 (media-pool/previews)，直接串流真實檔案
      const resolvedLibRoot = path.resolve(libraryStore.previewsDir);
      const altLibPath = path.resolve(libraryStore.previewsDir, rel);
      if (altLibPath.startsWith(resolvedLibRoot + path.sep) && fs.existsSync(altLibPath) && fs.statSync(altLibPath).isFile()) {
        servePreviewFile(altLibPath);
        return;
      }
      const parts = rel.split('/');
      const dId = parts[0] || 'Deck';
      const sMatch = (parts[1] || '').match(/slide-(\d+)/i);
      const sNum = sMatch ? sMatch[1] : '1';
      res.writeHead(200, { 'Content-Type': 'image/svg+xml; charset=utf-8' });
      res.end(buildFallbackSvg(dId, sNum));
      return;
    }

    // 文件原始 PDF 服務 (/docs/<filename>)
    if (pathname.startsWith('/docs/')) {
      const fileName = path.basename(pathname);
      const resolvedRoot = path.resolve(docsDir);
      const filePath = path.resolve(docsDir, fileName);
      if (!filePath.startsWith(resolvedRoot + path.sep)) {
        res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Forbidden');
        return;
      }
      if (fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
        const stat = fs.statSync(filePath);
        const fileSize = stat.size;
        const range = req.headers.range;
        const ext = path.extname(filePath).toLowerCase();
        const mime = ext === '.pdf' ? 'application/pdf' : 'application/octet-stream';
        if (range) {
          const match = /^bytes=(\d*)-(\d*)$/.exec(String(range).trim());
          if (!match || (match[1] === '' && match[2] === '')) {
            res.writeHead(416, { 'Content-Range': `bytes */${fileSize}` });
            res.end();
            return;
          }
          const start = match[1] !== '' ? parseInt(match[1], 10) : 0;
          const rawEnd = match[2] !== '' ? parseInt(match[2], 10) : fileSize - 1;
          const end = Math.min(rawEnd, fileSize - 1);
          if (Number.isNaN(start) || Number.isNaN(end) || start < 0 || start >= fileSize || start > end) {
            res.writeHead(416, { 'Content-Range': `bytes */${fileSize}` });
            res.end();
            return;
          }
          res.writeHead(206, {
            'Content-Range': `bytes ${start}-${end}/${fileSize}`,
            'Accept-Ranges': 'bytes',
            'Content-Length': (end - start) + 1,
            'Content-Type': mime,
            'Cache-Control': 'no-cache'
          });
          fs.createReadStream(filePath, { start, end }).pipe(res);
          return;
        }
        res.writeHead(200, { 'Content-Length': fileSize, 'Content-Type': mime, 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-cache' });
        fs.createReadStream(filePath).pipe(res);
        return;
      }
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Document Not Found');
      return;
    }

    // 主視覺底圖服務 (/key-visual/<filename>)
    if (pathname.startsWith('/key-visual/')) {
      const rel = pathname.slice('/key-visual/'.length);
      const resolvedRoot = path.resolve(keyVisualDir);
      const filePath = path.resolve(keyVisualDir, rel);
      const isInsideRoot = filePath.startsWith(resolvedRoot + path.sep);
      if (!isInsideRoot && filePath !== resolvedRoot) {
        res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Forbidden');
        return;
      }
      if (isInsideRoot && fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
        const ext = path.extname(filePath).toLowerCase();
        let mime = 'image/png';
        if (ext === '.jpg' || ext === '.jpeg') mime = 'image/jpeg';
        else if (ext === '.webp') mime = 'image/webp';
        else if (ext === '.svg') mime = 'image/svg+xml';
        res.writeHead(200, { 'Content-Type': mime, 'Cache-Control': 'no-cache' });
        fs.createReadStream(filePath).pipe(res);
        return;
      }
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Key Visual Not Found');
      return;
    }

    // 影片池 HTTP 206 Range 零雜訊分段串流 (對標 projects/amrtf-desk)
    if (pathname.startsWith('/videos/')) {
      const fileName = path.basename(pathname);
      const filePath = path.join(videosDir, fileName);
      if (fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
        const stat = fs.statSync(filePath);
        const fileSize = stat.size;
        const range = req.headers.range;

        if (req.method === 'HEAD') {
          res.writeHead(200, {
            'Content-Length': fileSize,
            'Content-Type': 'video/mp4',
            'Accept-Ranges': 'bytes'
          });
          res.end();
          return;
        }

        if (range) {
          const match = /^bytes=(\d*)-(\d*)$/.exec(String(range).trim());
          if (!match || (match[1] === '' && match[2] === '')) {
            res.writeHead(416, { 'Content-Range': `bytes */${fileSize}` });
            res.end();
            return;
          }
          const start = match[1] !== '' ? parseInt(match[1], 10) : 0;
          const rawEnd = match[2] !== '' ? parseInt(match[2], 10) : fileSize - 1;
          const end = Math.min(rawEnd, fileSize - 1);

          if (
            Number.isNaN(start) ||
            Number.isNaN(end) ||
            start < 0 ||
            start >= fileSize ||
            start > end
          ) {
            res.writeHead(416, { 'Content-Range': `bytes */${fileSize}` });
            res.end();
            return;
          }

          const maxChunkSize = 8 * 1024 * 1024; // 每次上限 8MB，完整涵蓋長片 4.4MB moov 索引並防止 1.6GB 塞爆內存
          const requestedChunk = (end - start) + 1;
          const actualEnd = requestedChunk > maxChunkSize ? start + maxChunkSize - 1 : end;
          const chunkSize = (actualEnd - start) + 1;
          res.writeHead(206, {
            'Content-Range': `bytes ${start}-${actualEnd}/${fileSize}`,
            'Accept-Ranges': 'bytes',
            'Content-Length': chunkSize,
            'Content-Type': 'video/mp4',
            'Cache-Control': 'no-store'
          });
          const videoStream = fs.createReadStream(filePath, { start, end: actualEnd });
          res.on('close', () => videoStream.destroy());
          videoStream.pipe(res);
        } else {
          // 嚴禁無 Range 情況下全量灌入 1.6GB 檔案導致瀏覽器 OOM！預設回傳前 2MB
          const defaultEnd = Math.min(2 * 1024 * 1024 - 1, fileSize - 1);
          const chunkSize = defaultEnd + 1;
          res.writeHead(206, {
            'Content-Range': `bytes 0-${defaultEnd}/${fileSize}`,
            'Content-Length': chunkSize,
            'Content-Type': 'video/mp4',
            'Accept-Ranges': 'bytes',
            'Cache-Control': 'no-store'
          });
          fs.createReadStream(filePath, { start: 0, end: defaultEnd }).pipe(res);
        }
        return;
      }
    }

    // 靜態圖片服務 (/images/<filename>)
    if (pathname.startsWith('/images/')) {
      const fileName = path.basename(pathname);
      const filePath = path.join(imagesDir, fileName);
      if (fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
        const ext = path.extname(filePath).toLowerCase();
        let mime = 'image/png';
        if (ext === '.jpg' || ext === '.jpeg') mime = 'image/jpeg';
        else if (ext === '.webp') mime = 'image/webp';
        else if (ext === '.svg') mime = 'image/svg+xml';
        else if (ext === '.gif') mime = 'image/gif';
        res.writeHead(200, { 'Content-Type': mime, 'Cache-Control': 'no-cache' });
        fs.createReadStream(filePath).pipe(res);
        return;
      }
    }

    // 音訊檔 HTTP 206 Range 串流服務 (/audios/<filename>)
    if (pathname.startsWith('/audios/')) {
      const fileName = path.basename(pathname);
      const filePath = path.join(audiosDir, fileName);
      if (fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
        const stat = fs.statSync(filePath);
        const fileSize = stat.size;
        const range = req.headers.range;
        const ext = path.extname(filePath).toLowerCase();
        let mime = 'audio/mpeg';
        if (ext === '.wav') mime = 'audio/wav';
        else if (ext === '.m4a' || ext === '.aac') mime = 'audio/mp4';
        else if (ext === '.ogg') mime = 'audio/ogg';
        else if (ext === '.webm') mime = 'audio/webm';

        if (req.method === 'HEAD') {
          res.writeHead(200, {
            'Content-Length': fileSize,
            'Content-Type': mime,
            'Accept-Ranges': 'bytes'
          });
          res.end();
          return;
        }

        if (range) {
          const match = /^bytes=(\d*)-(\d*)$/.exec(String(range).trim());
          if (!match || (match[1] === '' && match[2] === '')) {
            res.writeHead(416, { 'Content-Range': `bytes */${fileSize}` });
            res.end();
            return;
          }
          const start = match[1] !== '' ? parseInt(match[1], 10) : 0;
          const rawEnd = match[2] !== '' ? parseInt(match[2], 10) : fileSize - 1;
          const end = Math.min(rawEnd, fileSize - 1);

          if (Number.isNaN(start) || Number.isNaN(end) || start < 0 || start >= fileSize || start > end) {
            res.writeHead(416, { 'Content-Range': `bytes */${fileSize}` });
            res.end();
            return;
          }

          const chunkSize = (end - start) + 1;
          res.writeHead(206, {
            'Content-Range': `bytes ${start}-${end}/${fileSize}`,
            'Accept-Ranges': 'bytes',
            'Content-Length': chunkSize,
            'Content-Type': mime
          });
          fs.createReadStream(filePath, { start, end }).pipe(res);
        } else {
          res.writeHead(200, {
            'Content-Length': fileSize,
            'Content-Type': mime,
            'Accept-Ranges': 'bytes'
          });
          fs.createReadStream(filePath).pipe(res);
        }
        return;
      }
    }

    // 永久保留錄音檔 HTTP 206 Range 串流服務 (/recordings/<filename>)
    if (pathname.startsWith('/recordings/')) {
      const fileName = path.basename(pathname);
      const resolvedRoot = path.resolve(recordingsDir);
      const filePath = path.resolve(recordingsDir, fileName);
      const isInsideRoot = filePath.startsWith(resolvedRoot + path.sep);
      if (!isInsideRoot) {
        res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Forbidden');
        return;
      }
      if (fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
        const stat = fs.statSync(filePath);
        const fileSize = stat.size;
        const range = req.headers.range;
        const ext = path.extname(filePath).toLowerCase();
        let mime = 'audio/webm';
        if (ext === '.mp3') mime = 'audio/mpeg';
        else if (ext === '.wav') mime = 'audio/wav';
        else if (ext === '.m4a' || ext === '.aac') mime = 'audio/mp4';
        else if (ext === '.ogg') mime = 'audio/ogg';

        if (req.method === 'HEAD') {
          res.writeHead(200, {
            'Content-Length': fileSize,
            'Content-Type': mime,
            'Accept-Ranges': 'bytes'
          });
          res.end();
          return;
        }

        if (range) {
          const match = /^bytes=(\d*)-(\d*)$/.exec(String(range).trim());
          if (!match || (match[1] === '' && match[2] === '')) {
            res.writeHead(416, { 'Content-Range': `bytes */${fileSize}` });
            res.end();
            return;
          }
          const start = match[1] !== '' ? parseInt(match[1], 10) : 0;
          const rawEnd = match[2] !== '' ? parseInt(match[2], 10) : fileSize - 1;
          const end = Math.min(rawEnd, fileSize - 1);
          if (Number.isNaN(start) || Number.isNaN(end) || start < 0 || start >= fileSize || start > end) {
            res.writeHead(416, { 'Content-Range': `bytes */${fileSize}` });
            res.end();
            return;
          }
          const chunkSize = (end - start) + 1;
          res.writeHead(206, {
            'Content-Range': `bytes ${start}-${end}/${fileSize}`,
            'Accept-Ranges': 'bytes',
            'Content-Length': chunkSize,
            'Content-Type': mime
          });
          fs.createReadStream(filePath, { start, end }).pipe(res);
        } else {
          res.writeHead(200, {
            'Content-Length': fileSize,
            'Content-Type': mime,
            'Accept-Ranges': 'bytes'
          });
          fs.createReadStream(filePath).pipe(res);
        }
        return;
      }
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Recording Not Found');
      return;
    }

    // =========================================================================
    // 🗂️ 跨場次永久常用素材池 (Library Media Pool) & 6 宮格快捷盤 API
    // 實體檔案鎖入 assets/media-pool/，退出系統絕不清除！
    // =========================================================================
    if (pathname === '/api/library/upload' && req.method === 'POST') {
      const qFileName = reqUrl.searchParams.get('filename') || req.headers['x-file-name'];
      const qBindPad = reqUrl.searchParams.get('bindPad') || req.headers['x-bind-pad'] || '';

      const finalizeLibraryUpload = async (fileType, safeBaseName, targetFilePath) => {
        if (fileType === 'ppt' && !mockPpt) {
          try {
            const libScan = await pptEngine.scanAndExport({
              slidesDir: libraryStore.slidesDir,
              previewsDir: libraryStore.previewsDir
            });
            if (libScan && libScan.ok && libScan.metadata) {
              libraryPptMetaMap = libScan.metadata;
              libraryStore.updatePptMeta(libraryPptMetaMap);
            }
          } catch (e) {
            console.warn('[LibraryUpload] PPT 預覽掃描警告:', e.message);
          }
        } else if (fileType === 'pdf' || fileType === 'word') {
          const rawBase = safeBaseName.replace(/\.(pdf|docx|doc)$/i, '');
          const rawDocId = `${fileType}_${rawBase}`;
          const docRes = await docEngine.prepareDocument({
            docId: rawDocId,
            filePath: targetFilePath,
            previewDeckDir: path.join(libraryStore.previewsDir, rawDocId),
            initialPages: 3,
            force: true,
            onBackgroundComplete: (updatedMeta) => {
              libraryDocMetaMap[rawDocId] = updatedMeta;
              libraryStore.updateDocMeta(libraryDocMetaMap);
              stateMachine.setPools({
                libraryPool: libraryStore.scanAll(libraryPptMetaMap, libraryDocMetaMap)
              });
              broadcastState();
            }
          });
          if (!docRes || !docRes.ok) {
            try { fs.rmSync(targetFilePath, { force: true }); } catch {}
            const err = new Error(docRes?.error || '文件轉檔失敗');
            err.code = docRes?.code || 'DOC_ERROR';
            throw err;
          }
          libraryDocMetaMap[rawDocId] = docRes.meta;
          libraryStore.updateDocMeta(libraryDocMetaMap);
        }
        const rawBase = safeBaseName.replace(/\.[^.]+$/, '');
        const prefixMap = {
          image: 'lib_img_',
          video: 'lib_vid_',
          audio: 'lib_aud_',
          ppt: 'lib_ppt_',
          pdf: 'lib_pdf_',
          word: 'lib_word_'
        };
        const libraryId = `${prefixMap[fileType]}${rawBase}`;
        const padNum = Number(qBindPad);
        if (Number.isInteger(padNum) && padNum >= 1 && padNum <= 6) {
          libraryStore.assignPad(padNum, libraryId);
        }
        stateMachine.setPools({
          libraryPool: libraryStore.scanAll(libraryPptMetaMap, libraryDocMetaMap),
          shotbox: libraryStore.loadShotbox()
        });
        broadcastState();
        return libraryId;
      };

      if (qFileName) {
        let rawDecoded = qFileName;
        try { rawDecoded = decodeURIComponent(qFileName); } catch { }
        const safeBaseName = path.basename(rawDecoded)
          .replace(/[<>:"/\\|?*\x00-\x1F]+/g, '_')
          .replace(/^\.+/, '')
          .trim();
        const targetInfo = libraryStore.resolveTargetDirByExt(safeBaseName);
        if (!targetInfo) {
          res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ ok: false, error: '不支援的素材檔案格式' }));
          return;
        }
        if (!fs.existsSync(targetInfo.dir)) fs.mkdirSync(targetInfo.dir, { recursive: true });
        const targetFilePath = path.resolve(targetInfo.dir, safeBaseName);
        if (!targetFilePath.startsWith(path.resolve(targetInfo.dir) + path.sep)) {
          res.writeHead(403, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ ok: false, error: '非法的目標檔案路徑' }));
          return;
        }
        const fileStream = fs.createWriteStream(targetFilePath);
        req.pipe(fileStream);
        fileStream.on('finish', async () => {
          try {
            const libraryId = await finalizeLibraryUpload(targetInfo.type, safeBaseName, targetFilePath);
            res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
            res.end(JSON.stringify({
              ok: true,
              libraryId,
              fileType: targetInfo.type,
              fileName: safeBaseName,
              state: stateMachine.getState()
            }));
          } catch (err) {
            const status = err && err.code ? 400 : 500;
            res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
            res.end(JSON.stringify({ ok: false, code: err?.code, error: err.message }));
          }
        });
        fileStream.on('error', (err) => {
          res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ ok: false, error: err.message }));
        });
        return;
      }

      let body = '';
      req.on('data', (c) => {
        body += c;
        if (body.length > 512 * 1024 * 1024) {
          res.writeHead(413, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ ok: false, error: 'Payload Too Large' }));
          req.destroy();
        }
      });
      req.on('end', async () => {
        try {
          const parsed = JSON.parse(body || '{}');
          const { dataUrl, fileName, bindPad } = parsed;
          if (!dataUrl || !fileName) {
            res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
            res.end(JSON.stringify({ ok: false, error: '缺少 dataUrl 或 fileName' }));
            return;
          }
          const safeBaseName = path.basename(fileName)
            .replace(/[<>:"/\\|?*\x00-\x1F]+/g, '_')
            .replace(/^\.+/, '')
            .trim();
          const targetInfo = libraryStore.resolveTargetDirByExt(safeBaseName);
          if (!targetInfo) {
            res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
            res.end(JSON.stringify({ ok: false, error: '不支援的素材檔案格式' }));
            return;
          }
          const targetFilePath = path.resolve(targetInfo.dir, safeBaseName);
          if (!targetFilePath.startsWith(path.resolve(targetInfo.dir) + path.sep)) {
            res.writeHead(403, { 'Content-Type': 'application/json; charset=utf-8' });
            res.end(JSON.stringify({ ok: false, error: '非法的目標檔案路徑' }));
            return;
          }
          const matches = String(dataUrl).match(/^data:([A-Za-z-+\/]+);base64,(.+)$/);
          const buffer = matches ? Buffer.from(matches[2], 'base64') : Buffer.from(String(dataUrl), 'base64');
          fs.writeFileSync(targetFilePath, buffer);
          const libraryId = await finalizeLibraryUpload(targetInfo.type, safeBaseName, targetFilePath);
          const padNum = Number(bindPad);
          if (Number.isInteger(padNum) && padNum >= 1 && padNum <= 6) {
            libraryStore.assignPad(padNum, libraryId);
            stateMachine.setPools({ shotbox: libraryStore.loadShotbox() });
            broadcastState();
          }
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({
            ok: true,
            libraryId,
            fileType: targetInfo.type,
            fileName: safeBaseName,
            state: stateMachine.getState()
          }));
        } catch (err) {
          res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ ok: false, error: err.message }));
        }
      });
      return;
    }

    if (pathname === '/api/library/import-item' && req.method === 'POST') {
      let body = '';
      req.on('data', (c) => { body += c; });
      req.on('end', async () => {
        try {
          const parsed = JSON.parse(body || '{}');
          const { type, id, payload, bindPad, customTitle = '' } = parsed;
          const reuseExisting = parsed.reuseExisting !== undefined ? Boolean(parsed.reuseExisting) : Boolean(bindPad);
          let result = null;

          if (reuseExisting && id) {
            const curStateForReuse = stateMachine.getState();
            let flowItem = payload && typeof payload === 'object' ? payload : null;
            if (!flowItem) {
              if (type === 'image') flowItem = (curStateForReuse.imagePool || []).find((x) => x.id === id) || null;
              else if (type === 'video') flowItem = (curStateForReuse.videoPool || []).find((x) => x.id === id) || null;
              else if (type === 'audio') flowItem = (curStateForReuse.audioPool || []).find((x) => x.id === id) || null;
              else if (type === 'ppt') flowItem = (curStateForReuse.pptPool || []).find((x) => x.id === id) || null;
              else if (type === 'pdf' || type === 'word') flowItem = (curStateForReuse.docPool || []).find((x) => x.id === id) || null;
              else if (type === 'text') flowItem = (curStateForReuse.textPool || []).find((x) => x.id === id) || null;
              else if (type === 'amrtf') flowItem = amrtfCueStore.getCue(id) || (curStateForReuse.amrtfCuePool || []).find((x) => x.id === id) || null;
              else if (type === 'web') flowItem = (curStateForReuse.webCuePool || []).find((x) => x.id === id) || null;
              else if (type === 'overlay') flowItem = stateMachine.findOverlayCue(id) || null;
            }
            const currentLibraryPool = libraryStore.scanAll(libraryPptMetaMap, libraryDocMetaMap);
            const existingLib = findMatchingLibraryItemForFlow({
              libraryItems: currentLibraryPool,
              type,
              id,
              flowItem
            });
            if (existingLib) {
              const padNum = Number(bindPad);
              if (Number.isInteger(padNum) && padNum >= 1 && padNum <= 6) {
                libraryStore.assignPad(padNum, existingLib.id);
              }
              stateMachine.setPools({
                libraryPool: currentLibraryPool,
                shotbox: libraryStore.loadShotbox()
              });
              broadcastState();
              res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
              res.end(JSON.stringify({
                ok: true,
                libraryId: existingLib.id,
                reused: true,
                state: stateMachine.getState()
              }));
              return;
            }
          }

          if (type === 'image' || type === 'video' || type === 'audio' || type === 'ppt' || type === 'pdf' || type === 'word') {
            const curState = stateMachine.getState();
            let srcPath = null;
            let fName = null;
            let prevSrc = null;
            if (type === 'image') {
              const found = (curState.imagePool || []).find((x) => x.id === id);
              if (found) { fName = found.fileName; srcPath = path.join(imagesDir, found.fileName); }
            } else if (type === 'video') {
              const found = (curState.videoPool || []).find((x) => x.id === id);
              if (found) { fName = found.fileName; srcPath = path.join(videosDir, found.fileName); }
            } else if (type === 'audio') {
              const found = (curState.audioPool || []).find((x) => x.id === id);
              if (found) {
                fName = found.fileName;
                srcPath = path.join(found.isRecording ? recordingsDir : audiosDir, found.fileName);
              }
            } else if (type === 'ppt') {
              const found = (curState.pptPool || []).find((x) => x.id === id);
              if (found) {
                fName = found.fileName;
                srcPath = path.join(slidesDir, found.fileName);
                prevSrc = path.join(previewsDir, found.id);
              }
            } else if (type === 'pdf' || type === 'word') {
              const found = (curState.docPool || []).find((x) => x.id === id);
              if (found) {
                fName = found.fileName;
                srcPath = path.join(docsDir, found.fileName);
                prevSrc = path.join(previewsDir, found.id);
              }
            }
            result = libraryStore.importPhysicalFile({
              sourcePath: srcPath,
              fileName: fName,
              previewSrcDir: prevSrc,
              customTitle
            });
            if (result.ok && type === 'ppt' && !mockPpt) {
              try {
                const libScan = await pptEngine.scanAndExport({
                  slidesDir: libraryStore.slidesDir,
                  previewsDir: libraryStore.previewsDir
                });
                if (libScan && libScan.ok && libScan.metadata) {
                  libraryPptMetaMap = libScan.metadata;
                  libraryStore.updatePptMeta(libraryPptMetaMap);
                }
              } catch { }
            } else if (result.ok && (type === 'pdf' || type === 'word') && fName) {
              const rawBase = fName.replace(/\.(pdf|docx|doc)$/i, '');
              const rawDocId = `${type}_${rawBase}`;
              if (docMetaMap[rawDocId]) {
                libraryDocMetaMap[rawDocId] = structuredClone(docMetaMap[rawDocId]);
                libraryStore.updateDocMeta(libraryDocMetaMap);
              }
            }
          } else if (type === 'text') {
            const curState = stateMachine.getState();
            const textObj = payload && typeof payload === 'object'
              ? payload
              : (curState.textPool || []).find((x) => x.id === id);
            if (!textObj) {
              res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
              res.end(JSON.stringify({ ok: false, error: '找不到指定的文字速投卡' }));
              return;
            }
            let audioSrcPath = null;
            if (textObj.audioFileName || textObj.audioId) {
              const bound = (curState.audioPool || []).find(
                (a) => a.id === textObj.audioId || (textObj.audioFileName && a.fileName === textObj.audioFileName)
              );
              if (bound) {
                audioSrcPath = path.join(bound.isRecording ? recordingsDir : audiosDir, bound.fileName);
              }
            }
            result = libraryStore.importCueSnapshot({
              type: 'text',
              payload: customTitle ? { ...textObj, title: customTitle } : textObj,
              sourceAudioPath: audioSrcPath
            });
          } else if (type === 'amrtf') {
            let cueObj = payload && typeof payload === 'object' ? { ...payload } : null;
            if (!cueObj && id) {
              const stored = amrtfCueStore.getCue(id);
              if (stored) cueObj = { ...stored };
            }
            if (!cueObj) {
              res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
              res.end(JSON.stringify({ ok: false, error: '找不到指定的手抄稿講次卡片' }));
              return;
            }
            // 自動擷取最新調整好的外觀與起訖區間快照一併鎖入素材池
            if (!cueObj.prefs) {
              const stored = cueObj.id ? amrtfCueStore.getCue(cueObj.id) : null;
              const liveSnapPvw = amrtfController.exportHandoffSnapshot('pvw');
              const liveSnapPgm = amrtfController.exportHandoffSnapshot('pgm');
              if (liveSnapPgm && liveSnapPgm.cueId === cueObj.id) {
                cueObj.prefs = liveSnapPgm;
              } else if (liveSnapPvw && liveSnapPvw.cueId === cueObj.id) {
                cueObj.prefs = liveSnapPvw;
              } else if (stored && stored.prefs) {
                cueObj.prefs = stored.prefs;
              }
            }
            if (customTitle) cueObj.title = customTitle;
            result = libraryStore.importCueSnapshot({ type: 'amrtf', payload: cueObj });
          } else if (type === 'web') {
            const curState = stateMachine.getState();
            const webObj = payload && typeof payload === 'object'
              ? payload
              : (curState.webCuePool || []).find((x) => x.id === id);
            if (!webObj) {
              res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
              res.end(JSON.stringify({ ok: false, error: '找不到指定的網頁卡片' }));
              return;
            }
            result = libraryStore.importCueSnapshot({
              type: 'web',
              payload: customTitle ? { ...webObj, title: customTitle } : webObj
            });
          } else if (type === 'overlay') {
            const ovlObj = payload && typeof payload === 'object'
              ? { ...payload }
              : (id ? stateMachine.findOverlayCue(id) : null);
            if (!ovlObj) {
              res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
              res.end(JSON.stringify({ ok: false, error: '找不到指定的疊加素材' }));
              return;
            }
            if (customTitle) ovlObj.title = customTitle;
            result = libraryStore.importCueSnapshot({
              type: 'overlay',
              payload: ovlObj,
              overwriteId: parsed.overwriteId || null
            });
          } else {
            result = { ok: false, error: '不支援的匯入類型' };
          }

          if (!result || !result.ok) {
            res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
            res.end(JSON.stringify({ ok: false, error: result?.error || '存入素材池失敗' }));
            return;
          }

          const padNum = Number(bindPad);
          if (Number.isInteger(padNum) && padNum >= 1 && padNum <= 6) {
            libraryStore.assignPad(padNum, result.libraryId);
          }

          stateMachine.setPools({
            libraryPool: libraryStore.scanAll(libraryPptMetaMap, libraryDocMetaMap),
            shotbox: libraryStore.loadShotbox()
          });
          broadcastState();
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({
            ok: true,
            libraryId: result.libraryId,
            state: stateMachine.getState()
          }));
        } catch (err) {
          res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ ok: false, error: err.message }));
        }
      });
      return;
    }

    if (pathname === '/api/library/push-to-flow' && req.method === 'POST') {
      let body = '';
      req.on('data', (c) => { body += c; });
      req.on('end', async () => {
        try {
          const { libraryId } = JSON.parse(body || '{}');
          const resCopy = libraryStore.copyToRuntimeFlow({
            libraryId,
            slidesDir,
            docsDir,
            previewsDir,
            videosDir,
            imagesDir,
            audiosDir,
            poolManager,
            amrtfCueStore,
            webCueStore,
            overlayCueStore
          });
          if (!resCopy.ok) {
            res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
            res.end(JSON.stringify(resCopy));
            return;
          }
          if (resCopy.type === 'ppt') {
            if (libraryPptMetaMap[resCopy.runtimeId] && !pptMetaMap[resCopy.runtimeId]) {
              pptMetaMap[resCopy.runtimeId] = structuredClone(libraryPptMetaMap[resCopy.runtimeId]);
            }
            const hasFlowThumb = fs.existsSync(path.join(previewsDir, resCopy.runtimeId, 'slide-1.png'));
            if (!mockPpt && (!resCopy.reused || !pptMetaMap[resCopy.runtimeId] || !hasFlowThumb)) {
              try {
                const scanRes = await pptEngine.scanAndExport({ slidesDir, previewsDir });
                if (scanRes && scanRes.ok && scanRes.metadata) {
                  pptMetaMap = scanRes.metadata;
                }
              } catch { }
            }
          } else if (resCopy.type === 'pdf' || resCopy.type === 'word') {
            if (libraryDocMetaMap[resCopy.runtimeId] && !docMetaMap[resCopy.runtimeId]) {
              docMetaMap[resCopy.runtimeId] = structuredClone(libraryDocMetaMap[resCopy.runtimeId]);
            }
            const hasFlowThumb = fs.existsSync(path.join(previewsDir, resCopy.runtimeId, 'slide-1.png'));
            if (!hasFlowThumb || !docMetaMap[resCopy.runtimeId]) {
              const docRes = await docEngine.prepareDocument({
                docId: resCopy.runtimeId,
                filePath: path.join(docsDir, resCopy.fileName),
                previewDeckDir: path.join(previewsDir, resCopy.runtimeId),
                initialPages: 3
              });
              if (docRes && docRes.ok && docRes.meta) {
                docMetaMap[resCopy.runtimeId] = docRes.meta;
              }
            }
          }
          stateMachine.setPools({
            pptPool: poolManager.scanSlides(pptMetaMap),
            docPool: poolManager.scanDocs(docMetaMap),
            videoPool: poolManager.scanVideos(),
            imagePool: poolManager.scanImages(),
            audioPool: poolManager.scanAudios(),
            textPool: poolManager.scanTexts(),
            webCuePool: webCueStore.loadCues(),
            amrtfCuePool: amrtfCueStore.loadCues(),
            overlayCuePool: overlayCueStore.loadCues()
          });
          broadcastState();
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({
            ...resCopy,
            state: stateMachine.getState()
          }));
        } catch (err) {
          res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ ok: false, error: err.message }));
        }
      });
      return;
    }

    if (pathname === '/api/library/rename' && req.method === 'POST') {
      let body = '';
      req.on('data', (c) => { body += c; });
      req.on('end', () => {
        try {
          const { libraryId, title } = JSON.parse(body || '{}');
          const ren = libraryStore.renameItem(libraryId, title);
          if (!ren.ok) {
            res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
            res.end(JSON.stringify(ren));
            return;
          }
          stateMachine.setPools({
            libraryPool: libraryStore.scanAll(libraryPptMetaMap, libraryDocMetaMap)
          });
          broadcastState();
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ ok: true, ...ren, state: stateMachine.getState() }));
        } catch (err) {
          res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ ok: false, error: err.message }));
        }
      });
      return;
    }

    if (pathname === '/api/library/delete' && req.method === 'POST') {
      let body = '';
      req.on('data', (c) => { body += c; });
      req.on('end', async () => {
        try {
          const { libraryId } = JSON.parse(body || '{}');
          const cur = stateMachine.getState();
          const wasPgm =
            (cur.activeMedia && cur.activeMedia.id === libraryId) ||
            (cur.activeVideo && cur.activeVideo.id === libraryId) ||
            (cur.pgm && cur.pgm.deckId === libraryId);
          const del = libraryStore.deleteItem(libraryId);
          stateMachine.setPools({
            libraryPool: libraryStore.scanAll(libraryPptMetaMap, libraryDocMetaMap),
            shotbox: libraryStore.loadShotbox()
          });
          if (Array.isArray(cur.pgmOverlays) && cur.pgmOverlays.some((ov) => ov && (ov.id === libraryId || ov.sourceLibraryId === libraryId))) {
            await handleAction(DECK_ACTIONS.OVERLAY_REMOVE, { slot: 'pgm', id: libraryId });
          }
          if (Array.isArray(cur.pvwOverlays) && cur.pvwOverlays.some((ov) => ov && (ov.id === libraryId || ov.sourceLibraryId === libraryId))) {
            await handleAction(DECK_ACTIONS.OVERLAY_REMOVE, { slot: 'pvw', id: libraryId });
          }
          if (wasPgm) {
            await handleAction(DECK_ACTIONS.STOP_MEDIA);
          } else {
            broadcastState();
          }
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ ok: del.deleted, ...del, state: stateMachine.getState() }));
        } catch (err) {
          res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ ok: false, error: err.message }));
        }
      });
      return;
    }

    // 常用素材池靜態與 HTTP 206 串流服務 (/media-pool/...)
    if (pathname.startsWith('/media-pool/')) {
      const subRel = pathname.slice('/media-pool/'.length);
      if (subRel.startsWith('previews/')) {
        const rel = subRel.slice('previews/'.length);
        const resolvedRoot = path.resolve(libraryStore.previewsDir);
        const filePath = path.resolve(libraryStore.previewsDir, rel);
        const isInsideRoot = filePath.startsWith(resolvedRoot + path.sep);
        if (!isInsideRoot && filePath !== resolvedRoot) {
          res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
          res.end('Forbidden');
          return;
        }
        const serveLibPrev = (targetFile) => {
          if (targetFile.toLowerCase().endsWith('.pdf')) {
            const stat = fs.statSync(targetFile);
            const fileSize = stat.size;
            const range = req.headers.range;
            if (range) {
              const match = /^bytes=(\d*)-(\d*)$/.exec(String(range).trim());
              if (!match || (match[1] === '' && match[2] === '')) {
                res.writeHead(416, { 'Content-Range': `bytes */${fileSize}` });
                res.end();
                return;
              }
              const start = match[1] !== '' ? parseInt(match[1], 10) : 0;
              const rawEnd = match[2] !== '' ? parseInt(match[2], 10) : fileSize - 1;
              const end = Math.min(rawEnd, fileSize - 1);
              if (Number.isNaN(start) || Number.isNaN(end) || start < 0 || start >= fileSize || start > end) {
                res.writeHead(416, { 'Content-Range': `bytes */${fileSize}` });
                res.end();
                return;
              }
              res.writeHead(206, {
                'Content-Range': `bytes ${start}-${end}/${fileSize}`,
                'Accept-Ranges': 'bytes',
                'Content-Length': (end - start) + 1,
                'Content-Type': 'application/pdf',
                'Cache-Control': 'no-cache'
              });
              fs.createReadStream(targetFile, { start, end }).pipe(res);
              return;
            }
            res.writeHead(200, { 'Content-Length': fileSize, 'Content-Type': 'application/pdf', 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-cache' });
            fs.createReadStream(targetFile).pipe(res);
            return;
          }
          res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'no-cache' });
          fs.createReadStream(targetFile).pipe(res);
        };
        if (isInsideRoot && fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
          serveLibPrev(filePath);
          return;
        }
        const resolvedMainRoot = path.resolve(previewsDir);
        const altMainPath = path.resolve(previewsDir, rel);
        if (altMainPath.startsWith(resolvedMainRoot + path.sep) && fs.existsSync(altMainPath) && fs.statSync(altMainPath).isFile()) {
          serveLibPrev(altMainPath);
          return;
        }
        const parts = rel.split('/');
        const dId = parts[0] || 'Deck';
        const sMatch = (parts[1] || '').match(/slide-(\d+)/i);
        const sNum = sMatch ? sMatch[1] : '1';
        res.writeHead(200, { 'Content-Type': 'image/svg+xml; charset=utf-8' });
        res.end(buildFallbackSvg(dId, sNum));
        return;
      }

      if (subRel.startsWith('docs/')) {
        const fileName = path.basename(subRel);
        const resolvedRoot = path.resolve(libraryStore.docsDir);
        const filePath = path.resolve(libraryStore.docsDir, fileName);
        if (!filePath.startsWith(resolvedRoot + path.sep)) {
          res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
          res.end('Forbidden');
          return;
        }
        if (fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
          const stat = fs.statSync(filePath);
          const fileSize = stat.size;
          const range = req.headers.range;
          const ext = path.extname(filePath).toLowerCase();
          const mime = ext === '.pdf' ? 'application/pdf' : 'application/octet-stream';
          if (range) {
            const match = /^bytes=(\d*)-(\d*)$/.exec(String(range).trim());
            if (!match || (match[1] === '' && match[2] === '')) {
              res.writeHead(416, { 'Content-Range': `bytes */${fileSize}` });
              res.end();
              return;
            }
            const start = match[1] !== '' ? parseInt(match[1], 10) : 0;
            const rawEnd = match[2] !== '' ? parseInt(match[2], 10) : fileSize - 1;
            const end = Math.min(rawEnd, fileSize - 1);
            if (Number.isNaN(start) || Number.isNaN(end) || start < 0 || start >= fileSize || start > end) {
              res.writeHead(416, { 'Content-Range': `bytes */${fileSize}` });
              res.end();
              return;
            }
            res.writeHead(206, {
              'Content-Range': `bytes ${start}-${end}/${fileSize}`,
              'Accept-Ranges': 'bytes',
              'Content-Length': (end - start) + 1,
              'Content-Type': mime,
              'Cache-Control': 'no-cache'
            });
            fs.createReadStream(filePath, { start, end }).pipe(res);
            return;
          }
          res.writeHead(200, { 'Content-Length': fileSize, 'Content-Type': mime, 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-cache' });
          fs.createReadStream(filePath).pipe(res);
          return;
        }
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Library Document Not Found');
        return;
      }

      if (subRel.startsWith('images/')) {
        const fileName = path.basename(subRel);
        const resolvedRoot = path.resolve(libraryStore.imagesDir);
        const filePath = path.resolve(libraryStore.imagesDir, fileName);
        if (!filePath.startsWith(resolvedRoot + path.sep)) {
          res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
          res.end('Forbidden');
          return;
        }
        if (fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
          const ext = path.extname(filePath).toLowerCase();
          let mime = 'image/png';
          if (ext === '.jpg' || ext === '.jpeg') mime = 'image/jpeg';
          else if (ext === '.webp') mime = 'image/webp';
          else if (ext === '.svg') mime = 'image/svg+xml';
          else if (ext === '.gif') mime = 'image/gif';
          res.writeHead(200, { 'Content-Type': mime, 'Cache-Control': 'no-cache' });
          fs.createReadStream(filePath).pipe(res);
          return;
        }
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Library Image Not Found');
        return;
      }

      if (subRel.startsWith('videos/') || subRel.startsWith('audios/')) {
        const isVideo = subRel.startsWith('videos/');
        const baseDir = isVideo ? libraryStore.videosDir : libraryStore.audiosDir;
        const fileName = path.basename(subRel);
        const resolvedRoot = path.resolve(baseDir);
        const filePath = path.resolve(baseDir, fileName);
        if (!filePath.startsWith(resolvedRoot + path.sep)) {
          res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
          res.end('Forbidden');
          return;
        }
        if (fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
          const stat = fs.statSync(filePath);
          const fileSize = stat.size;
          const range = req.headers.range;
          const ext = path.extname(filePath).toLowerCase();
          let mime = isVideo ? 'video/mp4' : 'audio/mpeg';
          if (!isVideo) {
            if (ext === '.wav') mime = 'audio/wav';
            else if (ext === '.m4a' || ext === '.aac') mime = 'audio/mp4';
            else if (ext === '.ogg') mime = 'audio/ogg';
            else if (ext === '.webm') mime = 'audio/webm';
            else if (ext === '.flac') mime = 'audio/flac';
          } else if (ext === '.webm') {
            mime = 'video/webm';
          }

          if (req.method === 'HEAD') {
            res.writeHead(200, {
              'Content-Length': fileSize,
              'Content-Type': mime,
              'Accept-Ranges': 'bytes'
            });
            res.end();
            return;
          }

          if (range) {
            const match = /^bytes=(\d*)-(\d*)$/.exec(String(range).trim());
            if (!match || (match[1] === '' && match[2] === '')) {
              res.writeHead(416, { 'Content-Range': `bytes */${fileSize}` });
              res.end();
              return;
            }
            const start = match[1] !== '' ? parseInt(match[1], 10) : 0;
            const rawEnd = match[2] !== '' ? parseInt(match[2], 10) : fileSize - 1;
            const end = Math.min(rawEnd, fileSize - 1);
            if (Number.isNaN(start) || Number.isNaN(end) || start < 0 || start >= fileSize || start > end) {
              res.writeHead(416, { 'Content-Range': `bytes */${fileSize}` });
              res.end();
              return;
            }
            const maxChunk = isVideo ? 8 * 1024 * 1024 : fileSize;
            const reqChunk = (end - start) + 1;
            const actualEnd = reqChunk > maxChunk ? start + maxChunk - 1 : end;
            const chunkSize = (actualEnd - start) + 1;
            res.writeHead(206, {
              'Content-Range': `bytes ${start}-${actualEnd}/${fileSize}`,
              'Accept-Ranges': 'bytes',
              'Content-Length': chunkSize,
              'Content-Type': mime,
              'Cache-Control': 'no-store'
            });
            const mediaStream = fs.createReadStream(filePath, { start, end: actualEnd });
            res.on('close', () => mediaStream.destroy());
            mediaStream.pipe(res);
          } else if (isVideo) {
            const defaultEnd = Math.min(2 * 1024 * 1024 - 1, Math.max(0, fileSize - 1));
            const chunkSize = fileSize > 0 ? defaultEnd + 1 : 0;
            res.writeHead(206, {
              'Content-Range': `bytes 0-${defaultEnd}/${fileSize}`,
              'Content-Length': chunkSize,
              'Content-Type': mime,
              'Accept-Ranges': 'bytes',
              'Cache-Control': 'no-store'
            });
            if (fileSize > 0) {
              fs.createReadStream(filePath, { start: 0, end: defaultEnd }).pipe(res);
            } else {
              res.end();
            }
          } else {
            res.writeHead(200, {
              'Content-Length': fileSize,
              'Content-Type': mime,
              'Accept-Ranges': 'bytes'
            });
            fs.createReadStream(filePath).pipe(res);
          }
          return;
        }
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Library Media Not Found');
        return;
      }
    }

    // 靜態前端資源
    if (pathname === '/' || pathname === '/index.html') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(fs.readFileSync(path.join(__dirname, 'public', 'index.html'), 'utf8'));
      return;
    }
    if (pathname === '/stage' || pathname === '/stage.html') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(fs.readFileSync(path.join(__dirname, 'public', 'stage.html'), 'utf8'));
      return;
    }
    if (pathname === '/styles.css') {
      res.writeHead(200, { 'Content-Type': 'text/css; charset=utf-8' });
      res.end(fs.readFileSync(path.join(__dirname, 'public', 'styles.css'), 'utf8'));
      return;
    }
    if (pathname === '/overlay-picker.js') {
      res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8' });
      res.end(fs.readFileSync(path.join(__dirname, 'public', 'overlay-picker.js'), 'utf8'));
      return;
    }
    if (pathname === '/app.js') {
      res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8' });
      res.end(fs.readFileSync(path.join(__dirname, 'public', 'app.js'), 'utf8'));
      return;
    }
    if (pathname === '/core/video-seek-sync.mjs') {
      res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8' });
      res.end(fs.readFileSync(path.join(__dirname, 'src', 'core', 'video-seek-sync.mjs'), 'utf8'));
      return;
    }
    if (pathname === '/core/dock-tabs-logic.mjs') {
      res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8' });
      res.end(fs.readFileSync(path.join(__dirname, 'src', 'core', 'dock-tabs-logic.mjs'), 'utf8'));
      return;
    }
    if (pathname === '/core/text-deck-logic.mjs') {
      res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8' });
      res.end(fs.readFileSync(path.join(__dirname, 'src', 'core', 'text-deck-logic.mjs'), 'utf8'));
      return;
    }
    if (pathname === '/core/shotbox-pool-logic.mjs') {
      res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8' });
      res.end(fs.readFileSync(path.join(__dirname, 'src', 'core', 'shotbox-pool-logic.mjs'), 'utf8'));
      return;
    }
    if (pathname === '/core/virtual-display-logic.mjs') {
      res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8' });
      res.end(fs.readFileSync(path.join(__dirname, 'src', 'core', 'virtual-display-logic.mjs'), 'utf8'));
      return;
    }
    if (pathname === '/core/monitor-mouse-logic.mjs') {
      res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8' });
      res.end(fs.readFileSync(path.join(__dirname, 'src', 'core', 'monitor-mouse-logic.mjs'), 'utf8'));
      return;
    }
    if (pathname === '/core/overlay-design.mjs') {
      res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8' });
      res.end(fs.readFileSync(path.join(__dirname, 'src', 'core', 'overlay-design.mjs'), 'utf8'));
      return;
    }
    // 內建字型與疊加背景
    if (pathname === '/api/fonts/status' && req.method === 'GET') {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: true, ...fontInstaller.status() }));
      return;
    }
    if (pathname === '/api/fonts/download' && req.method === 'POST') {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: true, ...fontInstaller.start() }));
      return;
    }
    // 四格收藏、本機字型、網路開源字型、匯入字型
    const sendJson = (status, body) => {
      res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(body));
    };
    const readBody = (limit) => new Promise((resolve, reject) => {
      const chunks = [];
      let size = 0;
      req.on('data', (chunk) => {
        size += chunk.length;
        if (size <= limit) chunks.push(chunk);
      });
      req.on('end', () => (size > limit ? reject(new Error('檔案太大')) : resolve(Buffer.concat(chunks))));
      req.on('error', reject);
    });
    const readJsonBody = async () => JSON.parse((await readBody(512 * 1024)).toString('utf8') || '{}');
    const overlayUserRoute = {
      'GET /api/overlay/library': async () => ({ favorites: userAssets.loadFavorites(), fonts: userAssets.fonts() }),
      'POST /api/overlay/favorites': async () => ({ favorites: userAssets.saveFavorites(await readJsonBody()) }),
      'GET /api/fonts/local': async () => ({ fonts: await userAssets.localFonts() }),
      'GET /api/fonts/catalog': async () => userAssets.catalog(),
      'POST /api/fonts/web': async () => ({ font: await userAssets.addWebFont((await readJsonBody()).family), fonts: userAssets.fonts() }),
      'POST /api/fonts/import': async () => ({ font: userAssets.addFont(await readBody(60 * 1024 * 1024), { source: 'import', category: '匯入' }), fonts: userAssets.fonts() }),
      'POST /api/fonts/remove': async () => ({ removed: userAssets.removeFont((await readJsonBody()).id), fonts: userAssets.fonts() })
    }[`${req.method} ${pathname}`];
    if (overlayUserRoute) {
      overlayUserRoute()
        .then((body) => {
          if (req.method === 'POST') syncOverlayStage(true);
          sendJson(200, { ok: true, ...body });
        })
        .catch((err) => sendJson(400, { ok: false, error: err.message }));
      return;
    }
    if (pathname.startsWith('/fonts/') || pathname.startsWith('/user-fonts/') || pathname.startsWith('/overlay-art/')) {
      const prefix = ['/fonts/', '/user-fonts/', '/overlay-art/'].find((p) => pathname.startsWith(p));
      const rootDir = path.resolve({ '/fonts/': overlayFontDir, '/user-fonts/': userAssets.fontsDir, '/overlay-art/': overlayArtDir }[prefix]);
      const filePath = path.resolve(rootDir, pathname.slice(prefix.length));
      const mime = { '.otf': 'font/otf', '.ttf': 'font/ttf', '.png': 'image/png' }[path.extname(filePath).toLowerCase()];
      if (!mime || !filePath.startsWith(rootDir + path.sep) || !fs.existsSync(filePath)) {
        res.writeHead(404);
        res.end('Not Found');
        return;
      }
      res.writeHead(200, { 'Content-Type': mime, 'Cache-Control': 'max-age=86400' });
      fs.createReadStream(filePath).pipe(res);
      return;
    }
    if (pathname === '/core/overlay-logic.mjs') {
      res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8' });
      res.end(fs.readFileSync(path.join(__dirname, 'src', 'core', 'overlay-logic.mjs'), 'utf8'));
      return;
    }
    if (pathname === '/core/doc-deck-logic.mjs') {
      res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8' });
      res.end(fs.readFileSync(path.join(__dirname, 'src', 'core', 'doc-deck-logic.mjs'), 'utf8'));
      return;
    }
    if (pathname === '/doc-renderer.js') {
      res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8' });
      res.end(fs.readFileSync(path.join(__dirname, 'public', 'doc-renderer.js'), 'utf8'));
      return;
    }
    if (pathname.startsWith('/vendor/pdfjs/')) {
      const pdfjsRoot = path.resolve(__dirname, 'node_modules', 'pdfjs-dist');
      const rel = pathname.slice('/vendor/pdfjs/'.length);
      let mappedRel = rel;
      if (rel === 'pdf.mjs') mappedRel = path.join('build', 'pdf.mjs');
      else if (rel === 'pdf.worker.mjs') mappedRel = path.join('build', 'pdf.worker.mjs');
      const filePath = path.resolve(pdfjsRoot, mappedRel);
      if (!filePath.startsWith(pdfjsRoot + path.sep)) {
        res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Forbidden');
        return;
      }
      if (fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
        const ext = path.extname(filePath).toLowerCase();
        let mime = 'application/octet-stream';
        if (ext === '.mjs' || ext === '.js') mime = 'application/javascript; charset=utf-8';
        else if (ext === '.json') mime = 'application/json; charset=utf-8';
        else if (ext === '.bcmap') mime = 'application/octet-stream';
        res.writeHead(200, { 'Content-Type': mime, 'Cache-Control': 'public, max-age=3600' });
        fs.createReadStream(filePath).pipe(res);
        return;
      }
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('PDF.js Asset Not Found');
      return;
    }

    // ========================================================================
    // ✨ 頂層疊加素材 (DSK Overlay) 流程卡片與診斷 API
    // ========================================================================
    if (pathname === '/api/overlay-cues' && req.method === 'POST') {
      let body = '';
      req.on('data', (c) => { body += c; });
      req.on('end', () => {
        try {
          const parsed = JSON.parse(body || '{}');
          const { cue, cues } = overlayCueStore.addCue(parsed.overlay || parsed);
          stateMachine.setPools({ overlayCuePool: cues });
          broadcastState();
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ ok: true, cue, cues, state: stateMachine.getState() }));
        } catch (err) {
          res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ ok: false, error: err.message }));
        }
      });
      return;
    }

    if (pathname.startsWith('/api/overlay-cues/') && req.method === 'DELETE') {
      const cueId = decodeURIComponent(pathname.slice('/api/overlay-cues/'.length));
      (async () => {
        try {
          const { deleted, cues } = overlayCueStore.deleteCue(cueId);
          stateMachine.setPools({ overlayCuePool: cues });
          await handleAction(DECK_ACTIONS.OVERLAY_REMOVE, { slot: 'pgm', id: cueId });
          await handleAction(DECK_ACTIONS.OVERLAY_REMOVE, { slot: 'pvw', id: cueId });
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ ok: deleted, deleted, cues, state: stateMachine.getState() }));
        } catch (err) {
          res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ ok: false, error: err.message }));
        }
      })();
      return;
    }

    if (pathname === '/api/overlay/prepare-ppt-key' && req.method === 'POST') {
      let body = '';
      req.on('data', (c) => { body += c; });
      req.on('end', async () => {
        try {
          const parsed = JSON.parse(body || '{}');
          const deckId = String(parsed.deckId || '').trim();
          const found = stateMachine.findDeck(deckId);
          if (!found) {
            res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
            res.end(JSON.stringify({ ok: false, error: '找不到指定的簡報' }));
            return;
          }
          const isLibraryDeck = Boolean(found.isLibraryItem || String(found.id || '').startsWith('lib_ppt_'));
          const rawDeckId = found.rawDeckId || String(found.id || deckId).replace(/^lib_ppt_/, '');
          const targetSlidesDir = isLibraryDeck ? libraryStore.slidesDir : slidesDir;
          const targetPreviewsDir = isLibraryDeck ? libraryStore.previewsDir : previewsDir;
          const filePath = found.fullPath || (found.fileName ? path.join(targetSlidesDir, found.fileName) : '');
          if (!mockPpt && filePath && fs.existsSync(filePath)) {
            await pptEngine.exportDeckAlphaSlides({
              deckId: rawDeckId,
              filePath,
              previewsDir: targetPreviewsDir
            });
          }
          const alpha1Path = path.join(targetPreviewsDir, rawDeckId, 'slide-1-alpha.png');
          const hasAlphaFiles = fs.existsSync(alpha1Path);
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({
            ok: true,
            deckId: found.id,
            rawDeckId,
            deckTitle: found.title || found.fileName || rawDeckId,
            isLibraryDeck,
            slideCount: Math.max(1, Number(found.slideCount || 1)),
            hasAlphaFiles
          }));
        } catch (err) {
          res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ ok: false, error: err.message }));
        }
      });
      return;
    }

    if (pathname === '/api/overlay/diagnostics' && req.method === 'GET') {
      overlayEngine.getDiagnostics().then((diag) => {
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify(diag));
      }).catch((err) => {
        res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, error: err.message }));
      });
      return;
    }

    // 🖥️ 開源虛擬副螢幕一鍵開關與自動部署 API (選項 A 免彈窗秒切 + 右下角防迷路)
    if (pathname === '/api/virtual-display/status' && req.method === 'GET') {
      virtualDisplayManager.getStatus().then((status) => {
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ...status, screen: currentScreenInfo, pipVisible: stagePipVisible }));
      }).catch((err) => {
        res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, error: err?.message || 'status_error' }));
      });
      return;
    }

    if (pathname === '/api/virtual-display/enable' && req.method === 'POST') {
      (async () => {
        try {
          flightRecorder.record('user', 'VIRTUAL_DISPLAY_ENABLE', {});
          const status = await virtualDisplayManager.enable();
          if (status.ok) {
            await syncDisplayTopologyAfterChange(status);
          }
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ ...status, screen: currentScreenInfo, pipVisible: stagePipVisible }));
        } catch (err) {
          res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ ok: false, error: err?.message || 'enable_error' }));
        }
      })();
      return;
    }

    if (pathname === '/api/virtual-display/disable' && req.method === 'POST') {
      (async () => {
        try {
          flightRecorder.record('user', 'VIRTUAL_DISPLAY_DISABLE', {});
          const status = await virtualDisplayManager.disable();
          await syncDisplayTopologyAfterChange(status);
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ ...status, screen: currentScreenInfo, pipVisible: stagePipVisible }));
        } catch (err) {
          res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ ok: false, error: err?.message || 'disable_error' }));
        }
      })();
      return;
    }

    if (pathname === '/api/virtual-display/setup' && req.method === 'POST') {
      (async () => {
        try {
          flightRecorder.record('user', 'VIRTUAL_DISPLAY_SETUP', {});
          const status = await virtualDisplayManager.setupAndEnable();
          if (status.ok) {
            await syncDisplayTopologyAfterChange(status);
          }
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ ...status, screen: currentScreenInfo, pipVisible: stagePipVisible }));
        } catch (err) {
          res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ ok: false, error: err?.message || 'setup_error' }));
        }
      })();
      return;
    }

    // 🗗 單螢幕置頂子母小舞台 (PiP) 狀態查詢與一鍵顯隱切換 API
    if (pathname === '/api/stage-pip/status' && req.method === 'GET') {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({
        ok: true,
        isSingleScreen: Boolean(currentScreenInfo.primary),
        pipVisible: stagePipVisible,
        screen: currentScreenInfo
      }));
      return;
    }

    if (pathname === '/api/stage-pip/toggle' && req.method === 'POST') {
      let body = '';
      req.on('data', (chunk) => { body += chunk; });
      req.on('end', async () => {
        try {
          const parsed = body ? JSON.parse(body) : {};
          const nextVisible = typeof parsed.visible === 'boolean' ? parsed.visible : !stagePipVisible;
          flightRecorder.record('user', 'STAGE_PIP_TOGGLE', { visible: nextVisible });
          const result = await setStagePipVisibility(nextVisible);
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify(result));
        } catch (err) {
          res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ ok: false, error: err?.message || 'stage_pip_toggle_error' }));
        }
      });
      return;
    }

    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not Found');
  });

  let isShuttingDown = false;
  let activeDeskConnections = 0;
  let shutdownTimer = null;
  let topologyPollTimer = null;
  let topologyPollBusy = false;

  if (!mockPpt && !process.env.DISABLE_TOPOLOGY_POLL) {
    topologyPollTimer = setInterval(async () => {
      if (isShuttingDown || topologyPollBusy) return;
      topologyPollBusy = true;
      try {
        const probe = await pptEngine.probeTopology();
        if (probe && probe.ok && probe.screen) {
          const prevPrimary = Boolean(currentScreenInfo?.primary);
          const nextPrimary = Boolean(probe.screen.primary);
          const prevDev = String(currentScreenInfo?.deviceName || '');
          const nextDev = String(probe.screen.deviceName || '');
          if (prevPrimary !== nextPrimary || prevDev !== nextDev) {
            const vddStatus = await virtualDisplayManager.getStatus().catch(() => null);
            await syncDisplayTopologyAfterChange(vddStatus);
          }
        }
      } catch { } finally {
        topologyPollBusy = false;
      }
    }, 4000);
    if (typeof topologyPollTimer.unref === 'function') topologyPollTimer.unref();
  }

  async function triggerGracefulShutdown({
    exitProcess = true,
    closeHttpServer = true,
    purgeAssets = true,
    restoreVirtualDisplay = true
  } = {}) {
    if (isShuttingDown) return;
    isShuttingDown = true;
    if (topologyPollTimer) {
      clearInterval(topologyPollTimer);
      topologyPollTimer = null;
    }
    cancelPendingBroadcast();
    stopMacroLiveTicker();
    stopOverlayPruneTimer();
    try { loopDelayMonitor.disable(); } catch { }
    console.log('\n🛑 收到退出信號，正在執行全域連鎖優雅銷毀與素材清空 (Graceful Shutdown & Purge)...');

    for (const client of wsClients) {
      if (client.readyState === WebSocket.OPEN) {
        try { client.send(JSON.stringify({ type: 'SHUTDOWN' })); } catch { }
      }
    }

    try {
      await pptEngine.shutdown();
      try { await docEngine.shutdown(); } catch { }
    } catch { }

    // 長官指令兜底：確保在退出系統時將 PowerPoint 之 ShowPresenterView 與 UseMonMgr 恢復為 1 (啟用)
    try {
      if (!mockPpt && process.platform === 'win32') {
        const restoreScript = `Get-ChildItem "HKCU:\\Software\\Microsoft\\Office" -ErrorAction SilentlyContinue | ForEach-Object { $optPath = Join-Path $_.PSPath "PowerPoint\\Options"; if (Test-Path $optPath) { Set-ItemProperty -Path $optPath -Name "UseMonMgr" -Value 1 -Type DWord -ErrorAction SilentlyContinue; Set-ItemProperty -Path $optPath -Name "ShowPresenterView" -Value 1 -Type DWord -ErrorAction SilentlyContinue } }`;
        await new Promise((resolve) => {
          const cp = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', restoreScript], { stdio: 'ignore', windowsHide: true });
          const t = setTimeout(() => { try { cp.kill(); } catch { } resolve(); }, 1800);
          cp.on('exit', () => { clearTimeout(t); resolve(); });
          cp.on('error', () => { clearTimeout(t); resolve(); });
        });
      }
    } catch { }

    // 正常退場時一併清空 slides, videos, previews, images, audios, key-visual 所有已載入檔案
    // (防禦：若為 mockPpt 測試且未傳入隔離目錄，避免並行測試誤刪真實 assets/previews；線上更新重啟時保留素材)
    if (purgeAssets) {
      try {
        const isDefaultSharedAssets = mockPpt && path.resolve(previewsDir) === path.resolve(path.join(__dirname, 'assets', 'previews'));
        if (!isDefaultSharedAssets) {
          poolManager.purgeAllAssets([keyVisualDir]);
        }
        stateMachine.setPools({
          pptPool: [],
          docPool: [],
          videoPool: [],
          imagePool: [],
          audioPool: []
        });
        stateMachine.dispatch(DECK_ACTIONS.CLEAR_KEY_VISUAL);
      } catch { }
    }

    try { await docEngine.shutdown(); } catch { }

    for (const client of wsClients) {
      try { client.terminate(); } catch { }
    }
    wsClients.clear();
    try { await systemRecorder.shutdown(); } catch { }
    try { if (amrtfBridge) amrtfBridge.stop(); } catch { }
    try { await amrtfController.stop(); } catch { }
    try { await webStageController.stop(); } catch { }
    try { await overlayEngine.shutdown(); } catch { } try { await zorderGuard.shutdown(); } catch { }
    try { await lamrimQueryBridge.stop(); } catch { }
    stopBlackbox();
    if (restoreVirtualDisplay) {
      try { await virtualDisplayManager.shutdownRestoreIfNeeded(); } catch { }
    }

    if (closeHttpServer) {
      try {
        server.closeAllConnections?.();
        await new Promise((resolve) => server.close(resolve));
      } catch { }
    }

    console.log('✅ 全場投影放映視窗、PowerPoint COM 行程、已載入素材檔案與伺服器已全數乾淨釋放，系統安全退出。');
    if (exitProcess) {
      setTimeout(() => {
        process.exit(0);
      }, 400);
    }
  }

  const actualPort = await listenWithFallback(server, port, maxPortAttempts);
  blackbox.start();
  zorderGuard.start().then((res) => {
    if (res?.ok) zorderGuard.updateBounds(currentScreenInfo);
    else if (!res?.skipped) console.warn('[ZOrderGuard] 哨兵未能啟動:', res?.error || 'unknown');
  }).catch(() => { });

  const wss = new WebSocketServer({ server });
  wss.on('error', (err) => {
    console.error('[StageDeck WS Error]', err?.message || err);
  });
  wss.on('connection', (ws, req) => {
    wsClients.add(ws);
    const reqUrl = req?.url || '';
    const isDesk = reqUrl.includes('client=desk');
    const isStage = reqUrl.includes('client=stage');
    const isStandaloneStage = isStage && reqUrl.includes('standalone=1');
    if (isDesk) {
      activeDeskConnections++;
      if (shutdownTimer) {
        clearTimeout(shutdownTimer);
        shutdownTimer = null;
      }
    }
    if (isStage) {
      activeStageConnections++;
    }
    if (isStandaloneStage) {
      activeStandaloneStageConnections++;
    }

    if (!mockPpt && isStage) {
      setTimeout(() => {
        const curMode = stateMachine.getState().outputMode;
        pptEngine.setStageMode(curMode).catch(() => { });
        if (isStandaloneStage) {
          pptEngine.setPipVisibility(stagePipVisible).catch(() => { });
        }
      }, 250);
    }
    ws.send(JSON.stringify({
      type: 'INIT_INFO',
      data: {
        lanIp: getLanIPv4(),
        port: server.address()?.port || actualPort,
        screen: currentScreenInfo,
        pipVisible: stagePipVisible
      }
    }));
    lastBroadcastedRev = Math.max(lastBroadcastedRev, stateRev);
    ws.send(JSON.stringify({
      type: 'STATE_UPDATE',
      data: stateMachine.getState(),
      rev: stateRev
    }));
    ws.on('close', () => {
      wsClients.delete(ws);
      if (isStage) {
        activeStageConnections = Math.max(0, activeStageConnections - 1);
      }
      if (isStandaloneStage) {
        activeStandaloneStageConnections = Math.max(0, activeStandaloneStageConnections - 1);
      }
      if (isDesk) {
        activeDeskConnections = Math.max(0, activeDeskConnections - 1);
        if (activeDeskConnections === 0 && !isShuttingDown) {
          shutdownTimer = setTimeout(() => {
            if (activeDeskConnections === 0 && !isShuttingDown) {
              console.log('\n[StageDeck] 偵測到主控台視窗已關閉 (X)，自動觸發全域連鎖退出...');
              triggerGracefulShutdown();
            }
          }, 2500);
        }
      }
    });
  });

  return {
    server,
    wss,
    port: actualPort,
    stateMachine,
    pptEngine,
    overlayEngine,
    overlayCueStore,
    amrtfController,
    amrtfCueStore,
    webCueStore,
    libraryStore,
    webStageController,
    lamrimQueryBridge,
    flightRecorder,
    blackbox,
    virtualDisplayManager,
    screenInfo: currentScreenInfo,
    launchStageWindow: () => launchStageBrowserWindow(currentScreenInfo),
    handleAction,
    broadcastState,
    close: async () => {
      isShuttingDown = true;
      if (topologyPollTimer) {
        clearInterval(topologyPollTimer);
        topologyPollTimer = null;
      }
      cancelPendingBroadcast();
      stopMacroLiveTicker();
      stopOverlayPruneTimer();
      try { loopDelayMonitor.disable(); } catch { }
      if (shutdownTimer) {
        clearTimeout(shutdownTimer);
        shutdownTimer = null;
      }
      stopBlackbox();
      try { await systemRecorder.shutdown(); } catch { }
      try { if (amrtfBridge) amrtfBridge.stop(); } catch { }
      try { await amrtfController.stop(); } catch { }
      try { await webStageController.stop(); } catch { }
      try { await overlayEngine.shutdown(); } catch { } try { await zorderGuard.shutdown(); } catch { }
      try { await lamrimQueryBridge.stop(); } catch { }
      for (const client of wsClients) {
        try { client.terminate(); } catch { }
      }
      wsClients.clear();
      await pptEngine.shutdown();
      try { await docEngine.shutdown(); } catch { }
      try { await virtualDisplayManager.shutdownRestoreIfNeeded(); } catch { }
      try { server.closeAllConnections?.(); } catch { }
      await new Promise((resolve) => server.close(resolve));
    }
  };
}

export function ensureDeskProfileMicPermission(profileDir, originUrl) {
  if (!profileDir || !originUrl) return false;
  try {
    const defaultDir = path.join(profileDir, 'Default');
    fs.mkdirSync(defaultDir, { recursive: true });
    const prefPath = path.join(defaultDir, 'Preferences');
    let prefs = {};
    if (fs.existsSync(prefPath)) {
      try {
        prefs = JSON.parse(fs.readFileSync(prefPath, 'utf8'));
      } catch {
        prefs = {};
      }
    }
    if (!prefs || typeof prefs !== 'object') prefs = {};
    if (!prefs.profile || typeof prefs.profile !== 'object') prefs.profile = {};
    if (!prefs.profile.content_settings || typeof prefs.profile.content_settings !== 'object') {
      prefs.profile.content_settings = {};
    }
    if (!prefs.profile.content_settings.exceptions || typeof prefs.profile.content_settings.exceptions !== 'object') {
      prefs.profile.content_settings.exceptions = {};
    }
    if (!prefs.profile.content_settings.exceptions.media_stream_mic || typeof prefs.profile.content_settings.exceptions.media_stream_mic !== 'object') {
      prefs.profile.content_settings.exceptions.media_stream_mic = {};
    }

    // Chromium Windows FILETIME (microseconds since 1601-01-01)
    const chromiumNow = String((Date.now() + 11644473600000) * 1000);
    const cleanOrigin = String(originUrl).replace(/\/+$/, '');
    const originsToAllow = [cleanOrigin];
    if (cleanOrigin.includes('127.0.0.1')) {
      originsToAllow.push(cleanOrigin.replace('127.0.0.1', 'localhost'));
    }
    for (const orig of originsToAllow) {
      prefs.profile.content_settings.exceptions.media_stream_mic[`${orig},*`] = {
        last_modified: chromiumNow,
        setting: 1
      };
    }

    fs.writeFileSync(prefPath, JSON.stringify(prefs, null, 2), 'utf8');
    return true;
  } catch {
    return false;
  }
}

function findBrowserExe() {
  const candidates = [
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe'
  ];
  return candidates.find((p) => fs.existsSync(p)) || null;
}

if (process.argv[1] && path.resolve(process.argv[1]).toLowerCase() === __filename.toLowerCase()) {
  const port = Number(process.env.PORT) || 8890;
  createPptStageServer({ port }).then(({ port: boundPort, screenInfo, launchStageWindow }) => {
    const lanIp = getLanIPv4();
    console.log('═══════════════════════════════════════════════════════════════');
    console.log('  🎛️ PPT 現場導播控場台 (PPT Stage Deck · Material LIFF Style)');
    console.log(`  🖥️ 電腦主控台: http://127.0.0.1:${boundPort}`);
    console.log(`  📱 手機遙控台: http://${lanIp}:${boundPort}`);
    console.log(`  🎬 第二螢幕艙: http://127.0.0.1:${boundPort}/stage (${screenInfo.deviceName}${screenInfo.isPipStage ? ' · 單螢幕置頂 PiP' : ''})`);
    console.log('═══════════════════════════════════════════════════════════════');

    if (!process.env.NO_BROWSER) {
      const browser = findBrowserExe();
      if (browser) {
        const deskProfileDir = path.join(os.tmpdir(), 'ppt-stage-deck-desk-profile');
        // 1. 雙螢幕時於第二螢幕開啟全螢幕放映艙；單螢幕時自動降級為右下角 16:9 置頂小舞台 (PiP)，絕不蓋滿主螢幕！
        launchStageWindow();

        // 2. 於第一螢幕開啟主控台（預設最大化鋪滿主螢幕，零桌面干擾）
        ensureDeskProfileMicPermission(deskProfileDir, `http://127.0.0.1:${boundPort}`);
        spawn(browser, [
          `--user-data-dir=${deskProfileDir}`,
          `--app=http://127.0.0.1:${boundPort}`,
          '--start-maximized',
          '--autoplay-policy=no-user-gesture-required',
          '--disable-backgrounding-occluded-windows',
          '--disable-renderer-backgrounding',
          '--disable-features=CalculateNativeWinOcclusion',
          '--no-first-run',
          '--no-default-browser-check'
        ], { detached: true, stdio: 'ignore' }).unref();
      }
    }
  }).catch((err) => {
    console.error('[FATAL SERVER ERROR]', err);
  });
}

