// ============================================================================
// 🖥️ View Layer: public/app.js (純狀態投影 UI = f(State) · 僅拋出語意化 Action)
// 對標 Physical UI/Logic Decoupling Law
// ============================================================================

function applySmoothPreviewSrc(imgEl, nextUrl) {
  if (!imgEl || !nextUrl) return;
  const currentAttr = imgEl.getAttribute('src') || '';
  if (currentAttr === nextUrl) return;
  const bothLive = currentAttr.includes('_live_') && nextUrl.includes('_live_');
  if (bothLive && imgEl.complete && imgEl.naturalWidth > 0) {
    imgEl.dataset.pendingSrc = nextUrl;
    const preloader = new Image();
    preloader.onload = () => {
      if (imgEl.dataset.pendingSrc === nextUrl) {
        imgEl.src = nextUrl;
      }
    };
    preloader.src = nextUrl;
    return;
  }
  imgEl.dataset.pendingSrc = nextUrl;
  imgEl.src = nextUrl;
}

import {
  ALL_DOCK_TAB_IDS,
  DOCK_TABS_STORAGE_KEY,
  createDockTabState,
  hideDockTab,
  showDockTab,
  selectDockTab,
  restoreDefaultDockTabs,
  showAllDockTabs,
  getDockTabMeta
} from '/core/dock-tabs-logic.mjs';

import {
  CANVAS_BASE_WIDTH,
  CANVAS_BASE_HEIGHT,
  TEXT_THEMES,
  DEFAULT_TEXT_DECK_CONFIG,
  paginateTextDeck,
  parseSrtOrLrc,
  normalizeTextDeckPayload,
  normalizeTextDeckDefaultStyle
} from '/core/text-deck-logic.mjs';

import {
  SHOTBOX_VISUAL_PAD_ORDER,
  getPadShortcutLabel,
  resolvePadShortcutFromKeyEvent,
  filterLibraryItems,
  getLibraryTypeBadge,
  resolveShotboxPadAction,
  computeShotboxPadStatus,
  resolveActivePptForDock,
  shouldAutoPushLibraryItemToFlow
} from '/core/shotbox-pool-logic.mjs';

import {
  VIRTUAL_DISPLAY_MODES,
  buildVirtualDisplayUiModel,
  buildStagePipToggleUiModel
} from '/core/virtual-display-logic.mjs';

import {
  computeContainedContentNormalizedPoint,
  resolveMonitorMouseDecision,
  shouldHideMonitorCenterOverlay,
  buildMonitorMouseLockUiModel,
  canEditMonitorOverlay
} from '/core/monitor-mouse-logic.mjs';

import {
  DOC_CANVAS_WIDTH,
  DOC_CANVAS_HEIGHT,
  isDocType,
  resolveDocTypeByExt,
  formatDocSegmentBadge,
  buildDocModeSegmentModel
} from '/core/doc-deck-logic.mjs';

import {
  renderDocStageInto,
  clearDocStage
} from '/doc-renderer.js';

import {
  DSK_CHANNEL_IDS,
  DSK_CHANNEL_META,
  resolveDskChannel,
  normalizeOverlayItem,
  buildOverlayRenderModel,
  computeSnappedOverlayPosition,
  clampOverlayScale,
  getDefaultOverlayPosition,
  applyKeyModeToRgbaBuffer,
  buildPptKeySlideUrls,
  computeOverlayBaseUnit,
  computeVisualKeyBoxMetrics,
  computeClampedOverlayTopLeft
} from '/core/overlay-logic.mjs';
import {
  OVERLAY_LAYOUTS,
  OVERLAY_BACKDROPS,
  backdropUrl,
  headingFontId
} from '/core/overlay-design.mjs';
import { createOverlayLibrary, ovlFontCss } from '/overlay-picker.js';
import { getAmrtfSeries } from '/core/amrtf-series-catalog.mjs';
import {
  validateLessonInput,
  formatLatest,
  lessonLabel,
  inputToLessonNumber,
  pickRecentLessons,
  groupLessonsByVolume,
  searchLessons,
  placeLessonPopup
} from '/core/amrtf-lesson-logic.mjs';
import { createSeekGate } from '/core/video-seek-sync.mjs';

const pgmSeekGate = createSeekGate();

let currentState = null;
// 官網已不存在的大慈恩項目：只標紅「頁面不存在」，不自動刪除
const amrtfMissingCueIds = new Set();
let amrtfPageStatusKey = '';
const AMRTF_MISSING_TAG = '<span class="amrtf-missing-tag">頁面不存在</span>';
let ws = null;
let lanUrl = window.location.origin;
let selectedVideoItem = null;
let currentMediaFilter = 'all';
let currentPurePlayingAudio = null; // { id, title, url } 純播放中之背景音訊
const popoutSyncChannel = (typeof window !== 'undefined' && 'BroadcastChannel' in window) ? new BroadcastChannel('stage_deck_popout_sync') : null;

export function togglePurePlayAudio(audioItem, startTime = null) {
  const bgPlayer = document.getElementById('bgAudioPlayer');
  const bgBadge = document.getElementById('bgAudioBadge');
  if (!bgPlayer || !audioItem) return;

  const audioUrl = audioItem.url || `/audios/${encodeURIComponent(audioItem.fileName)}`;

  // 長官鐵律：同一個檔案只能在一個地方播。若此音訊當前正於 PGM 播出中，啟動純播放前停止 PGM 播出！
  if (currentState && currentState.activeMedia && (currentState.activeMedia.id === audioItem.id || currentState.activeMedia.fileName === audioItem.fileName)) {
    dispatchAction('STOP_MEDIA');
  }

  if (currentPurePlayingAudio && currentPurePlayingAudio.id === audioItem.id && !bgPlayer.paused) {
    // 暫停目前正在純播放的音訊
    bgPlayer.pause();
    popoutSyncChannel?.postMessage({ type: 'PURE_AUDIO_PAUSE', audioId: audioItem.id });
    // 保持 currentPurePlayingAudio 引用，確保暫停後拖曳進度桿依然能精確控制與維持該音訊狀態
    if (bgBadge) bgBadge.style.display = 'none';
    renderScheduleQueue(currentState);
    renderShotboxPads(currentState);
    renderLibraryDock(currentState);
    syncMediaDock(currentState);
    return;
  }

  currentPurePlayingAudio = { ...audioItem, url: audioUrl };
  selectedVideoItem = { ...audioItem, url: audioUrl, type: 'audio' };

  const isSameSrc = (bgPlayer.src === window.location.origin + audioUrl || bgPlayer.getAttribute('src') === audioUrl);
  if (!isSameSrc) {
    bgPlayer.src = audioUrl;
  }

  if (Number.isFinite(startTime) && startTime !== null && startTime >= 0) {
    bgPlayer.currentTime = startTime;
  } else if (!isSameSrc || bgPlayer.currentTime === bgPlayer.duration || Number.isNaN(bgPlayer.currentTime)) {
    bgPlayer.currentTime = 0;
  }

  bgPlayer.muted = false; // 純播放：直接現場放音！
  bgPlayer.play().catch((err) => console.warn('[StageDeck] Pure play failed:', err));
  popoutSyncChannel?.postMessage({
    type: 'PURE_AUDIO_PLAY',
    audioItem: currentPurePlayingAudio,
    startTime: bgPlayer.currentTime
  });

  if (bgBadge) {
    bgBadge.textContent = `🎵 背景音：${audioItem.title || audioItem.fileName}`;
    bgBadge.style.display = 'inline-flex';
  }

  renderScheduleQueue(currentState);
  renderShotboxPads(currentState);
  renderLibraryDock(currentState);
  syncMediaDock(currentState);
}

let latestAppliedStateRev = 0;

export async function dispatchAction(action, payload = {}) {
  try {
    const res = await fetch('/api/action', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action, payload })
    });
    const data = await res.json();
    if (data && data.state) {
      if (Number.isFinite(data.rev)) {
        if (latestAppliedStateRev > 0 && data.rev <= latestAppliedStateRev) {
          return data;
        }
        latestAppliedStateRev = data.rev;
      }
      renderState(data.state);
    }
    return data;
  } catch (err) {
    console.error('[StageDeck] Action failed:', err);
    return null;
  }
}

let currentAmrtfDockTarget = 'pvw'; // 'pgm' (淡紅) | 'pvw' (淡綠)
let lastAmrtfPgmFrameSeq = -1;
let lastAmrtfPvwFrameSeq = -1;
let lastWebPgmFrameSeq = -1;
let lastWebPvwFrameSeq = -1;
let lastAmrtfPgmCueId = null;
let lastAmrtfPvwCueId = null;
let lastAmrtfOutputMode = null;

export async function sendMonitorMouseEvent(payload = {}) {
  try {
    const res = await fetch('/api/monitor/mouse', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    const data = await res.json();
    if (data && data.state) {
      renderState(data.state);
    }
    return data;
  } catch (err) {
    console.error('[StageDeck] Monitor mouse action failed:', err);
    return null;
  }
}

export function setAmrtfDockTarget(target = 'pvw') {
  currentAmrtfDockTarget = target === 'pgm' ? 'pgm' : 'pvw';
  if (currentState) {
    renderAmrtfDock(currentState);
    syncMasterTransportBar(currentState);
  }
}

export async function sendAmrtfCommand(command, params = {}, target = null) {
  const resolvedTarget = target === 'pgm' || target === 'pvw' ? target : currentAmrtfDockTarget;
  try {
    const res = await fetch('/api/amrtf/command', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ command, params, target: resolvedTarget })
    });
    const data = await res.json();
    if (data && data.state) renderState(data.state);
    return data;
  } catch (err) {
    console.error('[StageDeck] AMRTF command failed:', err);
    return null;
  }
}

export async function updateAmrtfSettings(settings = {}, target = null) {
  const resolvedTarget = target === 'pgm' || target === 'pvw' ? target : currentAmrtfDockTarget;
  try {
    const res = await fetch('/api/amrtf/settings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...settings, target: resolvedTarget })
    });
    const data = await res.json();
    if (data && data.state) renderState(data.state);
    return data;
  } catch (err) {
    console.error('[StageDeck] AMRTF settings failed:', err);
    return null;
  }
}

export async function sendAmrtfScroll(deltaY = 0, target = 'pvw') {
  const resolvedTarget = target === 'pgm' ? 'pgm' : 'pvw';
  try {
    const res = await fetch('/api/amrtf/scroll', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ deltaY: Math.round(Number(deltaY) || 0), target: resolvedTarget })
    });
    const data = await res.json();
    if (data && data.state) renderState(data.state);
    return data;
  } catch (err) {
    console.error('[StageDeck] AMRTF scroll failed:', err);
    return null;
  }
}

export async function deleteAmrtfCueById(cueId, title = '') {
  if (!cueId) return null;
  const ok = window.confirm(`確定要永久刪除大慈恩講次卡片「${title || cueId}」？`);
  if (!ok) return null;
  try {
    const res = await fetch(`/api/amrtf-cues/${encodeURIComponent(cueId)}`, { method: 'DELETE' });
    const data = await res.json();
    if (data && data.state) renderState(data.state);
    return data;
  } catch (err) {
    console.error('[StageDeck] Delete AMRTF cue failed:', err);
    return null;
  }
}

export async function sendWebStageControl(command, deltaSec = 0) {
  try {
    const res = await fetch('/api/web-stage/control', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ command, deltaSec })
    });
    const data = await res.json();
    if (data && data.state) renderState(data.state);
    return data;
  } catch (err) {
    console.error('[StageDeck] WebStage control failed:', err);
    return null;
  }
}

export async function updateWebStageSettings(settings = {}) {
  try {
    const res = await fetch('/api/web-stage/settings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(settings)
    });
    const data = await res.json();
    if (data && data.state) renderState(data.state);
    return data;
  } catch (err) {
    console.error('[StageDeck] WebStage settings failed:', err);
    return null;
  }
}

export async function deleteWebCueById(cueId, title = '') {
  if (!cueId) return null;
  const ok = window.confirm(`確定要永久刪除廣論／網頁卡片「${title || cueId}」？\n刪除後將從本機清單移除。`);
  if (!ok) return null;
  try {
    const res = await fetch(`/api/web-cues/${encodeURIComponent(cueId)}`, { method: 'DELETE' });
    const data = await res.json();
    if (data && data.state) renderState(data.state);
    return data;
  } catch (err) {
    console.error('[StageDeck] Delete web cue failed:', err);
    return null;
  }
}

function getWebCueSourceBadge(sourceType) {
  switch (sourceType) {
    case 'lamrim-audio':
      return { text: '📖 廣論音檔', style: '' };
    case 'edition-player':
    case 'merged-player':
      return { text: '🎞️ 範圍播控', style: '' };
    case 'beilan-reader':
      return { text: '📚 備覽課本', style: '' };
    case 'youtube':
      return { text: '▶️ 月光共學', style: '' };
    default:
      return { text: '🌐 網頁舞台', style: '' };
  }
}

export async function launchAmrtfDesk() {
  try {
    const res = await fetch('/api/amrtf/launch', { method: 'POST' });
    return await res.json();
  } catch (err) {
    console.error('[StageDeck] Launch AMRTF failed:', err);
    return null;
  }
}

const STORAGE_KEY_REMOVED_FLOW = 'stage_deck_removed_flow_keys';
const STORAGE_KEY_FLOW_ORDER = 'stage_deck_flow_order_keys';

function getRemovedFlowKeys() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY_REMOVED_FLOW);
    return raw ? JSON.parse(raw) : [];
  } catch (e) {
    return [];
  }
}

function saveRemovedFlowKeys(keys) {
  try {
    localStorage.setItem(STORAGE_KEY_REMOVED_FLOW, JSON.stringify(keys));
  } catch (e) { }
}

function getFlowOrderKeys() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY_FLOW_ORDER);
    return raw ? JSON.parse(raw) : [];
  } catch (e) {
    return [];
  }
}

function saveFlowOrderKeys(keys) {
  try {
    localStorage.setItem(STORAGE_KEY_FLOW_ORDER, JSON.stringify(keys));
  } catch (e) { }
}

let currentDraggedFlowKey = null;

function setupFlowItemDragAndDrop(el, queueEl) {
  el.addEventListener('dragstart', (e) => {
    if (e.target.closest('button') || e.target.closest('input')) {
      e.preventDefault();
      return;
    }
    currentDraggedFlowKey = el.dataset.flowKey;
    e.dataTransfer.effectAllowed = 'copyMove';
    e.dataTransfer.setData('application/x-stagedeck-flow', el.dataset.flowKey);
    e.dataTransfer.setData('text/plain', el.dataset.flowKey);
    setTimeout(() => el.classList.add('is-dragging'), 0);
  });

  el.addEventListener('dragend', () => {
    currentDraggedFlowKey = null;
    el.classList.remove('is-dragging');
    queueEl.querySelectorAll('.pool-item').forEach((item) => {
      item.classList.remove('drag-over-top', 'drag-over-bottom', 'is-dragging');
    });
    document.querySelectorAll('#shotboxGrid .shotbox-pad.is-drag-over').forEach((p) => {
      p.classList.remove('is-drag-over');
    });
    const libOverlay = document.getElementById('libraryDropOverlay');
    if (libOverlay) libOverlay.style.display = 'none';
  });

  el.addEventListener('dragover', (e) => {
    e.preventDefault();
    const isLibDrag = Boolean(currentDraggedLibraryId) || Array.from(e.dataTransfer?.types || []).includes('application/x-stagedeck-lib');
    e.dataTransfer.dropEffect = isLibDrag ? 'copy' : 'move';
    if (!isLibDrag && (!currentDraggedFlowKey || currentDraggedFlowKey === el.dataset.flowKey)) return;

    const rect = el.getBoundingClientRect();
    const midY = rect.top + rect.height / 2;
    if (e.clientY < midY) {
      el.classList.add('drag-over-top');
      el.classList.remove('drag-over-bottom');
    } else {
      el.classList.add('drag-over-bottom');
      el.classList.remove('drag-over-top');
    }
  });

  el.addEventListener('dragleave', () => {
    el.classList.remove('drag-over-top', 'drag-over-bottom');
  });

  el.addEventListener('drop', async (e) => {
    e.preventDefault();
    el.classList.remove('drag-over-top', 'drag-over-bottom');
    const libId = currentDraggedLibraryId || e.dataTransfer?.getData('application/x-stagedeck-lib');
    if (libId) {
      e.stopPropagation();
      const rect = el.getBoundingClientRect();
      const insertBefore = e.clientY < rect.top + rect.height / 2;
      await pushLibraryItemToFlow(libId, { targetFlowKey: el.dataset.flowKey, insertBefore });
      return;
    }

    const draggedKey = currentDraggedFlowKey || e.dataTransfer.getData('text/plain');
    const targetKey = el.dataset.flowKey;
    if (!draggedKey || draggedKey === targetKey) return;

    const rect = el.getBoundingClientRect();
    const insertBefore = e.clientY < rect.top + rect.height / 2;

    const currentKeys = Array.from(queueEl.querySelectorAll('.pool-item'))
      .map((item) => item.dataset.flowKey)
      .filter((k) => Boolean(k));

    const fromIdx = currentKeys.indexOf(draggedKey);
    if (fromIdx > -1) {
      currentKeys.splice(fromIdx, 1);
    }
    const toIdx = currentKeys.indexOf(targetKey);
    if (toIdx > -1) {
      currentKeys.splice(insertBefore ? toIdx : toIdx + 1, 0, draggedKey);
    } else {
      currentKeys.push(draggedKey);
    }

    saveFlowOrderKeys(currentKeys);
    renderScheduleQueue(currentState);
  });
}

function renderScheduleQueue(state) {
  const queueEl = document.getElementById('scheduleQueueList');
  if (!queueEl) return;
  queueEl.innerHTML = '';

  // 萬能佇列：收納 PPT、PDF、Word、影片、圖片、音檔、文字速投卡
  const pptPool = state.pptPool || [];
  const docPool = state.docPool || [];
  const videoPool = state.videoPool || [];
  const imagePool = state.imagePool || [];
  const audioPool = state.audioPool || [];
  const textPool = state.textPool || [];
  const webCuePool = state.webCuePool || [];
  const amrtfCuePool = state.amrtfCuePool || [];
  const overlayCuePool = state.overlayCuePool || [];
  let combined = [];

  pptPool.forEach((p) => combined.push({
    type: 'ppt',
    id: p.id,
    flowKey: `ppt:${p.id}`,
    title: p.title || p.fileName,
    meta: `簡報 · 共 ${p.slideCount} 頁`,
    badge: 'PPT',
    badgeTone: 'ppt',
    badgeColor: '',
    raw: p
  }));

  docPool.forEach((d) => combined.push({
    type: d.type || 'pdf',
    id: d.id,
    flowKey: `${d.type || 'pdf'}:${d.id}`,
    title: d.title || d.fileName,
    meta: `${d.type === 'word' ? 'Word 文件' : 'PDF 文件'} · 共 ${d.slideCount} 頁${d.isRendering ? ' (預熱中)' : ''}`,
    badge: d.type === 'word' ? 'WORD' : 'PDF',
    badgeTone: d.type === 'word' ? 'word' : 'pdf',
    badgeColor: '',
    raw: d
  }));

  videoPool.forEach((v) => combined.push({
    type: 'video',
    id: v.id,
    flowKey: `video:${v.id}`,
    title: v.title || v.fileName,
    meta: `影片 · ${v.sizeMB} MB`,
    badge: '影片',
    badgeColor: '',
    raw: v
  }));

  imagePool.forEach((img) => combined.push({
    type: 'image',
    id: img.id,
    flowKey: `image:${img.id}`,
    title: img.title || img.fileName,
    meta: `圖片 · ${img.sizeKB} KB`,
    badge: '圖片',
    badgeColor: '',
    raw: img
  }));

  audioPool.forEach((a) => combined.push({
    type: 'audio',
    id: a.id,
    flowKey: `audio:${a.id}`,
    title: a.title || a.fileName,
    meta: a.isRecording ? `錄音 · ${a.sizeMB} MB` : `音訊 · ${a.sizeMB} MB`,
    badge: a.isRecording ? '錄音' : '音訊',
    badgeColor: '',
    deletable: true,
    raw: a
  }));

  textPool.forEach((t) => combined.push({
    type: 'text',
    id: t.id,
    flowKey: `text:${t.id}`,
    title: t.title || '未命名文字卡',
    meta: t.hasAudio
      ? `文字+音 · ${t.totalPages || 1}頁/${t.totalSentences || 0}句`
      : `文字 · ${t.totalPages || 1}頁 (${t.fontSize || 56}px)`,
    badge: '文字',
    badgeColor: '',
    deletable: true,
    raw: t
  }));

  webCuePool.forEach((wc) => {
    const b = getWebCueSourceBadge(wc.sourceType);
    combined.push({
      type: 'web',
      id: wc.id,
      flowKey: `web:${wc.id}`,
      title: wc.title || wc.originalUrl,
      meta: wc.meta?.rangeLabel || wc.originalUrl,
      badge: b.text,
      badgeColor: '',
      deletable: true,
      raw: wc
    });
  });

  // 大慈恩 12 系列多講次流程卡片（持久化存檔，附明確刪除鈕）
  amrtfCuePool.forEach((ac) => {
    const isYt = ac.engineType === 'youtube';
    combined.push({
      type: 'amrtf',
      id: ac.id,
      flowKey: `amrtf:${ac.id}`,
      title: ac.title || '大慈恩手抄稿',
      meta: `${ac.seriesLabel || '大慈恩'} · ${isYt ? '影音+手抄' : '音檔+手抄'}`,
      badge: '手抄稿',
      badgeColor: '',
      deletable: true,
      raw: ac
    });
  });

  overlayCuePool.forEach((ov) => {
    const kindIcon = ov.kind === 'clock' ? '🕒' : ov.kind === 'countdown' ? '⏳' : '🏷️';
    combined.push({
      type: 'overlay',
      id: ov.id,
      flowKey: `overlay:${ov.id}`,
      title: ov.title || '疊加素材',
      meta: `${kindIcon} 疊加 · X:${Math.round((ov.xNorm ?? 0.5) * 100)}% Y:${Math.round((ov.yNorm ?? 0.5) * 100)}%`,
      badge: '✨ 疊加',
      badgeColor: '',
      deletable: true,
      raw: ov
    });
  });

  // 0. 若後端所有檔案素材池皆已清空（例如前次正常退出已全數清除），自動重置隱藏清單與排序快取
  if (combined.length === 0) {
    saveRemovedFlowKeys([]);
    saveFlowOrderKeys([]);
  }

  // 1. 過濾已被移出的項目
  const removedKeys = new Set(getRemovedFlowKeys());
  combined = combined.filter((item) => !removedKeys.has(item.flowKey));

  // 2. 依照持久化自訂順序排序
  const orderKeys = getFlowOrderKeys();
  const orderIndexMap = new Map();
  orderKeys.forEach((key, idx) => orderIndexMap.set(key, idx));

  combined.sort((a, b) => {
    const hasA = orderIndexMap.has(a.flowKey);
    const hasB = orderIndexMap.has(b.flowKey);
    if (hasA && hasB) {
      return orderIndexMap.get(a.flowKey) - orderIndexMap.get(b.flowKey);
    }
    if (hasA) return -1;
    if (hasB) return 1;
    return a.title.localeCompare(b.title, undefined, { numeric: true, sensitivity: 'base' });
  });

  const countBadge = document.getElementById('scheduleCountBadge');
  if (countBadge) {
    countBadge.textContent = `${combined.length}`;
  }

  combined.forEach((item, idx) => {
    const el = document.createElement('div');
    let isPgm = false;
    let isPvw = false;

    if (item.type === 'ppt' || item.type === 'pdf' || item.type === 'word') {
      const expectOut = item.type === 'ppt' ? 'ppt' : 'doc';
      const libId = item.type === 'ppt' ? `lib_ppt_${item.id}` : `lib_${item.id}`;
      isPgm = Boolean(state.outputMode === expectOut && state.pgm && (state.pgm.deckId === item.id || state.pgm.deckId === libId));
      isPvw = Boolean(state.pvw && (state.pvw.deckId === item.id || state.pvw.deckId === libId) && !state.pvwVideo && !state.pvwMedia);
    } else if (item.type === 'video') {
      isPgm = Boolean(state.activeVideo && (state.activeVideo.id === item.id || state.activeVideo.id === `lib_vid_${item.id}` || (item.raw?.url && state.activeVideo.url === item.raw.url)));
      isPvw = Boolean(
        (state.pvwVideo && (state.pvwVideo.id === item.id || state.pvwVideo.id === `lib_vid_${item.id}` || (item.raw?.url && state.pvwVideo.url === item.raw.url))) ||
        (state.pvwMedia && (state.pvwMedia.id === item.id || state.pvwMedia.id === `lib_vid_${item.id}` || (item.raw?.url && state.pvwMedia.url === item.raw.url)))
      );
    } else if (item.type === 'overlay') {
      isPgm = (state.pgmOverlays || []).some((ov) => ov && (ov.id === item.id || ov.sourceLibraryId === item.id));
      isPvw = (state.pvwOverlays || []).some((ov) => ov && (ov.id === item.id || ov.sourceLibraryId === item.id));
    } else {
      isPgm = Boolean(state.activeMedia && (state.activeMedia.id === item.id || state.activeMedia.id === `lib_img_${item.id}` || (item.raw?.url && state.activeMedia.url === item.raw.url)));
      isPvw = Boolean(state.pvwMedia && (state.pvwMedia.id === item.id || state.pvwMedia.id === `lib_img_${item.id}` || (item.raw?.url && state.pvwMedia.url === item.raw.url)));
    }

    // 廣播級互斥鐵律：若已在 PGM 播出，隊列徽章絕不重複標示 PVW 待命！
    if (isPgm) {
      isPvw = false;
    }

    const isMissing = item.type === 'amrtf' && amrtfMissingCueIds.has(item.id);
    el.className = `pool-item ${isPgm ? 'active-pgm' : isPvw ? 'active-pvw' : ''} ${isMissing ? 'is-missing' : ''}`;
    el.draggable = true;
    el.dataset.flowKey = item.flowKey;
    el.dataset.index = idx;

    const isPurePlayingThis = item.type === 'audio' && currentPurePlayingAudio && currentPurePlayingAudio.id === item.id && !document.getElementById('bgAudioPlayer')?.paused;

    el.innerHTML = `
      <button type="button" class="btn-remove-flow-item" data-flow-key="${item.flowKey}" title="從流程移出">✕</button>
      <div class="pool-item-row-top">
        <div class="pool-item-title-wrap">
          <span class="drag-handle" title="按住上下拖曳排序">⋮⋮</span>
          <span class="pool-item-seq">#${String(idx + 1).padStart(2, '0')}</span>
          ${isPgm ? '<span class="badge badge-live">PGM</span>' : isPvw ? '<span class="badge badge-pvw">PVW</span>' : `<span class="badge pool-badge ${item.badgeTone ? `is-doc-tone-${item.badgeTone}` : ''}">${item.badge}</span>`}
          <span class="pool-item-name" title="${item.title}">${item.title}</span>
        </div>
        <div style="flex-shrink:0; display:flex; align-items:center; gap:4px;">
          ${isPurePlayingThis ? '<span class="badge badge-video">🎵 放音</span>' : ''}
        </div>
      </div>
      <div class="pool-item-row-bottom">
        <div class="pool-item-meta">${isMissing ? AMRTF_MISSING_TAG : ''}${item.meta}</div>
        <div class="pool-item-actions">
          ${item.type === 'audio' ? `
            <button type="button" class="btn-outline btn-sm btn-pure-play-audio ${isPurePlayingThis ? 'is-playing' : ''}" data-id="${item.id}" title="直接背景放音">
              ${isPurePlayingThis ? '⏸ 停止' : '🔊 放音'}
            </button>
          ` : ''}
          ${item.type === 'text' ? `
            <button type="button" class="btn-outline btn-sm btn-edit-text-deck" data-id="${item.id}" title="編輯文字卡">✏️</button>
          ` : ''}
          ${item.deletable ? `
            <button type="button" class="btn-outline btn-sm btn-delete-asset-perm" data-id="${item.id}" data-type="${item.type}" data-file-name="${item.raw?.fileName || ''}" data-is-recording="${item.raw?.isRecording ? '1' : '0'}" data-title="${(item.title || '').replace(/"/g, '&quot;')}" title="永久刪除">🗑️</button>
          ` : ''}
          <button type="button" class="btn-outline btn-sm btn-save-item-to-lib" data-id="${item.id}" data-type="${item.type}" title="複製存入『🗂️ 常用素材池』永久保存">⭐</button>
          <button type="button" class="btn-outline btn-sm is-pvw-accent btn-load-pvw-universal" data-id="${item.id}" data-type="${item.type}" title="送至左窗預監 (PVW)">預監</button>
          <button type="button" class="btn btn-sm is-pgm-solid btn-load-pgm-universal" data-id="${item.id}" data-type="${item.type}" title="直接播出 (PGM)">播出</button>
        </div>
      </div>
    `;

    el.addEventListener('dblclick', (ev) => {
      if (ev.target.closest('button')) return;
      el.querySelector('.btn-load-pgm-universal')?.click();
    });

    setupFlowItemDragAndDrop(el, queueEl);
    queueEl.appendChild(el);
  });
}

function renderAllMediaPool(state) {
  const poolListEl = document.getElementById('allMediaPoolList');
  if (!poolListEl) return;
  poolListEl.innerHTML = '';

  const pptPool = state.pptPool || [];
  const docPool = state.docPool || [];
  const videoPool = state.videoPool || [];
  const imagePool = state.imagePool || [];
  const audioPool = state.audioPool || [];
  const allItems = [];

  pptPool.forEach((p) => {
    allItems.push({
      type: 'ppt',
      id: p.id,
      title: p.title || p.fileName,
      fileName: p.fileName,
      meta: `PPT 簡報 · 共 ${p.slideCount} 頁`,
      badge: 'PPT',
      badgeTone: 'ppt',
      badgeColor: '',
      raw: p
    });
  });

  docPool.forEach((d) => {
    allItems.push({
      type: d.type || 'pdf',
      id: d.id,
      title: d.title || d.fileName,
      fileName: d.fileName,
      meta: `${d.type === 'word' ? 'Word 文件' : 'PDF 文件'} · 共 ${d.slideCount} 頁`,
      badge: d.type === 'word' ? 'WORD' : 'PDF',
      badgeTone: d.type === 'word' ? 'word' : 'pdf',
      badgeColor: '',
      raw: d
    });
  });

  videoPool.forEach((v) => {
    allItems.push({
      type: 'video',
      id: v.id,
      title: v.title || v.fileName,
      fileName: v.fileName,
      meta: `影音檔 · ${v.sizeMB} MB`,
      badge: '🎬 影片',
      badgeColor: 'background:#fef3c7; color:#b45309;',
      raw: v
    });
  });

  imagePool.forEach((img) => {
    allItems.push({
      type: 'image',
      id: img.id,
      title: img.title || img.fileName,
      fileName: img.fileName,
      meta: `圖片 · ${img.sizeKB} KB`,
      badge: '🖼️ 圖片',
      badgeColor: 'background:#dcfce7; color:#15803d;',
      raw: img
    });
  });

  audioPool.forEach((a) => {
    allItems.push({
      type: 'audio',
      id: a.id,
      title: a.title || a.fileName,
      fileName: a.fileName,
      meta: `音訊 · ${a.sizeMB} MB`,
      badge: '🎵 音訊',
      badgeColor: 'background:#f3e8ff; color:#7e22ce;',
      raw: a
    });
  });

  allItems.sort((a, b) => a.title.localeCompare(b.title, undefined, { numeric: true, sensitivity: 'base' }));

  const badgeCount = document.getElementById('allMediaCountBadge');
  if (badgeCount) badgeCount.textContent = `${allItems.length} 件`;

  const filtered = allItems.filter((item) => {
    if (currentMediaFilter === 'ppt') return item.type === 'ppt' || item.type === 'pdf' || item.type === 'word';
    if (currentMediaFilter === 'video') return item.type === 'video';
    if (currentMediaFilter === 'image') return item.type === 'image';
    if (currentMediaFilter === 'audio') return item.type === 'audio';
    return true;
  });

  filtered.forEach((item) => {
    const el = document.createElement('div');
    let isPgm = false;
    let isPvw = false;
    if (item.type === 'ppt' || item.type === 'pdf' || item.type === 'word') {
      const expectOut = item.type === 'ppt' ? 'ppt' : 'doc';
      const libId = item.type === 'ppt' ? `lib_ppt_${item.id}` : `lib_${item.id}`;
      isPgm = Boolean(state.outputMode === expectOut && state.pgm && (state.pgm.deckId === item.id || state.pgm.deckId === libId));
      isPvw = Boolean(state.pvw && (state.pvw.deckId === item.id || state.pvw.deckId === libId) && !state.pvwVideo && !state.pvwMedia);
    } else if (item.type === 'video') {
      isPgm = Boolean(state.activeVideo && (state.activeVideo.id === item.id || state.activeVideo.id === `lib_vid_${item.id}` || (item.raw?.url && state.activeVideo.url === item.raw.url)));
      isPvw = Boolean(
        (state.pvwVideo && (state.pvwVideo.id === item.id || state.pvwVideo.id === `lib_vid_${item.id}` || (item.raw?.url && state.pvwVideo.url === item.raw.url))) ||
        (state.pvwMedia && (state.pvwMedia.id === item.id || state.pvwMedia.id === `lib_vid_${item.id}` || (item.raw?.url && state.pvwMedia.url === item.raw.url)))
      );
    } else if (item.type === 'overlay') {
      isPgm = (state.pgmOverlays || []).some((ov) => ov && (ov.id === item.id || ov.sourceLibraryId === item.id));
      isPvw = (state.pvwOverlays || []).some((ov) => ov && (ov.id === item.id || ov.sourceLibraryId === item.id));
    } else {
      isPgm = Boolean(state.activeMedia && (state.activeMedia.id === item.id || state.activeMedia.id === `lib_img_${item.id}` || (item.raw?.url && state.activeMedia.url === item.raw.url)));
      isPvw = Boolean(state.pvwMedia && (state.pvwMedia.id === item.id || state.pvwMedia.id === `lib_img_${item.id}` || (item.raw?.url && state.pvwMedia.url === item.raw.url)));
    }

    // 廣播級互斥鐵律：若已在 PGM 播出，隊列徽章絕不重複標示 PVW 待命！
    if (isPgm) {
      isPvw = false;
    }
    const isPlaying = isPgm && (item.type === 'video' || item.type === 'audio');
    const isSelected = item.type === 'video' && selectedVideoItem && selectedVideoItem.id === item.id;

    el.className = `pool-item ${isPgm ? 'active-pgm' : ''} ${isPvw ? 'active-pvw' : ''} ${isPlaying ? 'active-video' : ''} ${isSelected ? 'selected-video' : ''}`.trim();
    if (item.type === 'video') el.dataset.videoId = item.id;
    if (item.type === 'ppt' || item.type === 'pdf' || item.type === 'word') el.dataset.deckId = item.id;

    el.innerHTML = `
      <div class="pool-item-row-top">
        <div class="pool-item-title-wrap">
          <span class="badge pool-badge ${item.badgeTone ? `is-doc-tone-${item.badgeTone}` : ''}" style="${item.badgeColor} font-size:11px;">
            ${item.badge}
          </span>
          <span class="pool-item-name" title="${item.title}">${item.title}</span>
        </div>
        <div style="flex-shrink:0;">
          ${isPgm ? '<span class="badge badge-live">🔴 播出中</span>' : ''}
          ${isPvw ? '<span class="badge badge-pvw">🟢 預覽中</span>' : ''}
        </div>
      </div>
      <div class="pool-item-row-bottom">
        <div class="pool-item-meta">${item.meta}</div>
        <div class="pool-item-actions">
          ${(item.type === 'ppt' || item.type === 'pdf' || item.type === 'word')
        ? `<button type="button" class="btn-outline btn-sm btn-load-pvw" data-deck-id="${item.id}">送至預覽</button>
                 <button type="button" class="btn btn-sm btn-load-pgm" data-deck-id="${item.id}">直接播出</button>`
        : item.type === 'video'
          ? `<button type="button" class="btn-outline btn-sm btn-pvw-video" data-video-id="${item.id}">送至預覽</button>
                 ${isPlaying
            ? `<button type="button" class="btn btn-sm btn-stop-video" style="background:#ef4444;" data-video-id="${item.id}">停止影片</button>`
            : `<button type="button" class="btn btn-sm btn-play-video" data-video-id="${item.id}">直接播出</button>`
          }`
          : `<button type="button" class="btn-outline btn-sm btn-load-pvw-universal" data-id="${item.id}" data-type="${item.type}">送至預覽</button>
                 ${isPlaying
            ? `<button type="button" class="btn btn-sm btn-stop-media" style="background:#ef4444;" data-id="${item.id}">停止播出</button>`
            : `<button type="button" class="btn btn-sm btn-load-pgm-universal" data-id="${item.id}" data-type="${item.type}">直接播出</button>`
          }`
      }
        </div>
      </div>
    `;
    poolListEl.appendChild(el);
  });

  // 向後相容保留節點填充 (確保既有 E2E 測試與外部掛載 100% 綠燈)
  const pptCompat = document.getElementById('pptPoolList');
  const vidCompat = document.getElementById('videoPoolList');
  if (pptCompat) {
    pptCompat.innerHTML = '';
    pptPool.forEach((p) => {
      const d = document.createElement('div');
      d.className = 'pool-item';
      d.dataset.deckId = p.id;
      pptCompat.appendChild(d);
    });
  }
  if (vidCompat) {
    vidCompat.innerHTML = '';
    videoPool.forEach((v) => {
      const d = document.createElement('div');
      d.className = 'pool-item';
      d.dataset.videoId = v.id;
      vidCompat.appendChild(d);
    });
  }
}

export function renderState(state) {
  if (!state) return;
  currentState = state;

  // 長官鐵律：同一個檔案不能在純播放/試播播，又同時在 PGM 裡面播 (唯一播放互斥排他)
  const isPgmPlayingAudio = state.activeMedia && state.activeMedia.type === 'audio';
  if (isPgmPlayingAudio) {
    const bgPlayer = document.getElementById('bgAudioPlayer');
    const isSameAudio = currentPurePlayingAudio && (currentPurePlayingAudio.id === state.activeMedia.id || currentPurePlayingAudio.fileName === state.activeMedia.fileName);
    if (isSameAudio && bgPlayer && !bgPlayer.paused) {
      bgPlayer.pause();
      currentPurePlayingAudio = null;
      const bgBadge = document.getElementById('bgAudioBadge');
      if (bgBadge) bgBadge.style.display = 'none';
      console.log(`[StageDeck] 互斥防禦：音訊 ${state.activeMedia.title} 已登台 PGM，自動停止背景純播放。`);
    }
  }

  const isPgmPlayingMedia = !!(state.activeVideo || (state.activeMedia && (state.activeMedia.type === 'video' || state.activeMedia.type === 'audio')));
  if (isPgmPlayingMedia) {
    const activeMediaId = state.activeVideo?.id || state.activeMedia?.id;
    const activeMediaName = state.activeVideo?.fileName || state.activeMedia?.fileName;
    const deskVideoMaster = document.getElementById('deskVideoMasterPlayer');
    const btnDeskPlay = document.getElementById('btnDeskMasterPlay');
    const isSameDockMedia = selectedVideoItem && (selectedVideoItem.id === activeMediaId || selectedVideoItem.fileName === activeMediaName);
    if (isSameDockMedia && deskVideoMaster && !deskVideoMaster.paused) {
      deskVideoMaster.pause();
      if (btnDeskPlay) btnDeskPlay.textContent = '▶ 試播';
      console.log(`[StageDeck] 互斥防禦：媒體 ${activeMediaName} 已登台 PGM，自動暫停播控艙試播。`);
    }
  }

  // 1. 頂部輸出狀態與黑屏按鈕
  const outputModeBadge = document.getElementById('outputModeBadge');
  const btnBlackScreen = document.getElementById('btnBlackScreen');
  const btnStopVideo = document.getElementById('btnStopVideo');

  if (state.isBlackScreen || state.outputMode === 'black') {
    outputModeBadge.textContent = '黑屏中';
    outputModeBadge.className = 'badge badge-black';
    btnBlackScreen.classList.add('active');
    btnBlackScreen.textContent = '◼ 解除黑屏';
  } else if (state.outputMode === 'video' && state.activeVideo) {
    outputModeBadge.textContent = `播放影片：${state.activeVideo.title}`;
    outputModeBadge.className = 'badge badge-video';
    btnBlackScreen.classList.remove('active');
    btnBlackScreen.textContent = '◼ 黑屏';
  } else if (state.outputMode === 'image' && state.activeMedia) {
    outputModeBadge.textContent = `展示圖片：${state.activeMedia.title}`;
    outputModeBadge.className = 'badge badge-live';
    btnBlackScreen.classList.remove('active');
    btnBlackScreen.textContent = '◼ 黑屏';
  } else if (state.outputMode === 'audio' && state.activeMedia) {
    outputModeBadge.textContent = `播放音訊：${state.activeMedia.title}`;
    outputModeBadge.className = 'badge badge-pvw';
    btnBlackScreen.classList.remove('active');
    btnBlackScreen.textContent = '◼ 黑屏';
  } else if (state.outputMode === 'text' && state.activeMedia) {
    outputModeBadge.textContent = `文字速投：${state.activeMedia.title}`;
    outputModeBadge.className = 'badge badge-live';
    btnBlackScreen.classList.remove('active');
    btnBlackScreen.textContent = '◼ 黑屏';
  } else if (state.outputMode === 'kv') {
    outputModeBadge.textContent = '主視覺展示中';
    outputModeBadge.className = 'badge badge-pvw';
    btnBlackScreen.classList.remove('active');
    btnBlackScreen.textContent = '◼ 黑屏';
  } else if (state.outputMode === 'empty') {
    outputModeBadge.textContent = '空槽待命中';
    outputModeBadge.className = 'badge';
    btnBlackScreen.classList.remove('active');
    btnBlackScreen.textContent = '◼ 黑屏';
  } else if (state.outputMode === 'doc') {
    outputModeBadge.textContent = '文件播出中';
    outputModeBadge.className = 'badge badge-live';
    btnBlackScreen.classList.remove('active');
    btnBlackScreen.textContent = '◼ 黑屏';
  } else {
    outputModeBadge.textContent = 'PPT 播出中';
    outputModeBadge.className = 'badge badge-live';
    btnBlackScreen.classList.remove('active');
    btnBlackScreen.textContent = '◼ 黑屏';
  }

  if (btnStopVideo) {
    const isPlayingMedia = !!(state.activeVideo || (state.activeMedia && (state.activeMedia.type === 'video' || state.activeMedia.type === 'audio')));
    btnStopVideo.style.display = isPlayingMedia ? 'inline-flex' : 'none';
  }

  // 1-B. 頂部主視覺底圖狀態與切換按鈕
  const btnToggleKvMode = document.getElementById('btnToggleKvMode');
  const kvStatusWrap = document.getElementById('kvStatusWrap');
  const kvThumbnail = document.getElementById('kvThumbnail');

  if (btnToggleKvMode && kvStatusWrap && kvThumbnail) {
    if (state.keyVisualUrl) {
      kvStatusWrap.style.display = 'inline-flex';
      if (kvThumbnail.getAttribute('src') !== state.keyVisualUrl) {
        kvThumbnail.src = state.keyVisualUrl;
      }
      btnToggleKvMode.style.display = 'inline-flex';
      if (state.outputMode === 'kv') {
        btnToggleKvMode.textContent = '切回主控';
        btnToggleKvMode.classList.add('btn');
        btnToggleKvMode.classList.remove('btn-outline');
      } else {
        btnToggleKvMode.textContent = '回主視覺';
        btnToggleKvMode.classList.remove('btn');
        btnToggleKvMode.classList.add('btn-outline');
      }
    } else {
      kvStatusWrap.style.display = 'none';
      btnToggleKvMode.style.display = 'none';
    }
  }

  // 2. 左卡：現在播出 (PGM)
  const pgm = state.pgm || {};
  const isPgmVideo = state.outputMode === 'video' && state.activeVideo;
  const isPgmImage = state.outputMode === 'image' && state.activeMedia;
  const isPgmAudio = state.outputMode === 'audio' && state.activeMedia;
  const isPgmAmrtf = state.outputMode === 'amrtf' && state.activeMedia && state.activeMedia.type === 'amrtf';
  const isPgmText = state.outputMode === 'text' && state.activeMedia && state.activeMedia.type === 'text';
  const isPgmWeb = state.outputMode === 'web' && state.activeMedia && state.activeMedia.type === 'web';
  const isPgmEmpty = !isPgmVideo && !isPgmImage && !isPgmAudio && !isPgmAmrtf && !isPgmText && !isPgmWeb && (!pgm.deckId || pgm.type === 'empty');
  const isPgmDoc = !isPgmEmpty && !isPgmVideo && !isPgmImage && !isPgmAudio && !isPgmAmrtf && !isPgmText && !isPgmWeb && state.outputMode === 'doc' && isDocType(pgm.type);

  const pgmImg = document.getElementById('pgmPreviewImg');
  const pgmDocStage = document.getElementById('pgmDocStage');
  const pgmDocModeSeg = document.getElementById('pgmDocModeSeg');
  const btnPgmDocFitPage = document.getElementById('btnPgmDocFitPage');
  const btnPgmDocFitWidth = document.getElementById('btnPgmDocFitWidth');
  const btnPgmDocFitFull = document.getElementById('btnPgmDocFitFull');
  const btnPgmDocZoom = document.getElementById('btnPgmDocZoomReset');
  const pgmStageBoxEl = document.getElementById('pgmStageBox');
  const pgmNextImg = document.getElementById('pgmNextPreviewImg');
  const pgmVideoPlayer = document.getElementById('pgmVideoPlayer');
  const pgmAmrtfOverlay = document.getElementById('pgmAmrtfOverlay');
  const pgmAmrtfNavRow = document.getElementById('pgmAmrtfNavRow');
  const pgmWebOverlay = document.getElementById('pgmWebOverlay');
  const pgmWebNavRow = document.getElementById('pgmWebNavRow');
  const pgmTextStage = document.getElementById('pgmTextStage');
  const pgmTextCanvas = document.getElementById('pgmTextCanvas');
  const pgmTextAudioNavRow = document.getElementById('pgmTextAudioNavRow');
  const pgmNextPip = document.getElementById('pgmNextPip');
  const pgmNavRow = document.getElementById('pgmNavRow');
  const pgmVideoNavRow = document.getElementById('pgmVideoNavRow');
  const pgmEmptyPlaceholder = document.getElementById('pgmEmptyPlaceholder');

  if (!isPgmDoc) {
    clearDocStage(pgmDocStage);
    if (pgmDocModeSeg) pgmDocModeSeg.style.display = 'none';
    if (btnPgmDocZoom) btnPgmDocZoom.style.display = 'none';
    if (pgmStageBoxEl) pgmStageBoxEl.classList.remove('is-doc-zoomed');
  }

  if (!isPgmAmrtf) {
    if (pgmAmrtfOverlay) pgmAmrtfOverlay.style.display = 'none';
    if (pgmAmrtfNavRow) pgmAmrtfNavRow.style.display = 'none';
  }
  if (!isPgmWeb) {
    if (pgmWebOverlay) pgmWebOverlay.style.display = 'none';
    if (pgmWebNavRow) pgmWebNavRow.style.display = 'none';
  }
  if (!isPgmText) {
    if (pgmTextStage) pgmTextStage.style.display = 'none';
    if (pgmTextAudioNavRow) pgmTextAudioNavRow.style.display = 'none';
  }

  if (isPgmEmpty) {
    if (pgmEmptyPlaceholder) {
      pgmEmptyPlaceholder.style.display = state.keyVisualUrl ? 'none' : 'flex';
    }
  } else {
    if (pgmEmptyPlaceholder) {
      pgmEmptyPlaceholder.style.display = 'none';
    }
  }

  const pgmAnimBadgeEl = document.getElementById('pgmAnimBadge');

  if (isPgmVideo) {
    document.getElementById('pgmDeckTitle').textContent = `影片播出：${state.activeVideo.title}`;
    document.getElementById('pgmPageBadge').textContent = '影片播出中';
    if (pgmAnimBadgeEl) {
      pgmAnimBadgeEl.textContent = '音畫同步';
      pgmAnimBadgeEl.style.display = 'inline-flex';
    }

    if (pgmImg) pgmImg.style.display = 'none';
    if (pgmNextPip) pgmNextPip.style.display = 'none';
    if (pgmNavRow) pgmNavRow.style.display = 'none';
    if (pgmVideoNavRow) pgmVideoNavRow.style.display = 'flex';

    // 先行釋放 PVW 舊視訊連線，避免 Chromium 同源媒體快取鎖定阻擋首次 CUT 播出
    const pvwVideoEarly = document.getElementById('pvwVideoPlayer');
    const nextPvwHasVideo = Boolean((state.pvwMedia && state.pvwMedia.type === 'video') || state.pvwVideo);
    if (!nextPvwHasVideo && pvwVideoEarly && pvwVideoEarly.getAttribute('src')) {
      pvwVideoEarly.pause();
      pvwVideoEarly.preload = 'none';
      pvwVideoEarly.removeAttribute('src');
      delete pvwVideoEarly.dataset.rawUrl;
      try { pvwVideoEarly.load(); } catch { }
    }

    if (pgmVideoPlayer) {
      pgmVideoPlayer.style.display = 'block';
      const sep = state.activeVideo.url.includes('?') ? '&' : '?';
      const pgmScopedUrl = `${state.activeVideo.url}${sep}slot=pgm`;
      if (pgmVideoPlayer.dataset.rawUrl !== state.activeVideo.url) {
        pgmVideoPlayer.dataset.rawUrl = state.activeVideo.url;
        pgmVideoPlayer.preload = 'auto';
        pgmVideoPlayer.src = pgmScopedUrl;
        try { pgmVideoPlayer.load(); } catch { }
        const targetStart = pgmSeekGate.load(state.activeVideo);
        if (targetStart > 0) {
          try { pgmVideoPlayer.currentTime = targetStart; } catch { }
          pgmVideoPlayer.addEventListener('loadedmetadata', () => {
            try { pgmVideoPlayer.currentTime = targetStart; } catch { }
          }, { once: true });
        }
        pgmVideoPlayer.muted = true; // 主控台預覽靜音防干擾 (由第二螢幕放映艙發聲)
        const ensurePgmPlay = () => {
          if (currentState?.outputMode === 'video' && currentState?.activeVideo && !currentState.activeVideo.isPaused) {
            pgmVideoPlayer.play().catch(() => { });
          }
        };
        if (state.activeVideo.isPaused) {
          pgmVideoPlayer.pause();
        } else {
          ensurePgmPlay();
          pgmVideoPlayer.addEventListener('loadeddata', ensurePgmPlay, { once: true });
          pgmVideoPlayer.addEventListener('canplay', ensurePgmPlay, { once: true });
        }
      } else {
        const seekTo = pgmSeekGate.next(state.activeVideo, pgmVideoPlayer.currentTime);
        if (seekTo !== null) {
          try { pgmVideoPlayer.currentTime = seekTo; } catch { }
        }
        if (state.activeVideo.isPaused) {
          pgmVideoPlayer.pause();
        } else if (pgmVideoPlayer.paused) {
          pgmVideoPlayer.play().catch(() => { });
        }
      }
    }
  } else if (isPgmImage) {
    document.getElementById('pgmDeckTitle').textContent = `圖片展示：${state.activeMedia.title}`;
    document.getElementById('pgmPageBadge').textContent = '靜態圖片';
    if (pgmAnimBadgeEl) {
      pgmAnimBadgeEl.textContent = '全螢幕放映';
      pgmAnimBadgeEl.style.display = 'none';
    }

    if (pgmVideoPlayer) {
      pgmVideoPlayer.pause();
      pgmVideoPlayer.preload = 'none';
      pgmVideoPlayer.removeAttribute('src');
      delete pgmVideoPlayer.dataset.rawUrl;
      try { pgmVideoPlayer.load(); } catch { }
      pgmVideoPlayer.style.display = 'none';
    }
    if (pgmNextPip) pgmNextPip.style.display = 'none';
    if (pgmNavRow) pgmNavRow.style.display = 'none';
    if (pgmVideoNavRow) pgmVideoNavRow.style.display = 'flex';

    if (pgmImg) {
      pgmImg.src = state.activeMedia.url;
      pgmImg.style.display = 'block';
    }
  } else if (isPgmAudio) {
    document.getElementById('pgmDeckTitle').textContent = `音訊播放：${state.activeMedia.title}`;
    document.getElementById('pgmPageBadge').textContent = '純音訊';
    if (pgmAnimBadgeEl) {
      pgmAnimBadgeEl.textContent = '現場音響';
      pgmAnimBadgeEl.style.display = 'none';
    }

    if (pgmVideoPlayer) {
      pgmVideoPlayer.pause();
      pgmVideoPlayer.preload = 'none';
      pgmVideoPlayer.removeAttribute('src');
      delete pgmVideoPlayer.dataset.rawUrl;
      try { pgmVideoPlayer.load(); } catch { }
      pgmVideoPlayer.style.display = 'none';
    }
    if (pgmNextPip) pgmNextPip.style.display = 'none';
    if (pgmNavRow) pgmNavRow.style.display = 'none';
    if (pgmVideoNavRow) pgmVideoNavRow.style.display = 'flex';

    if (pgmImg) {
      pgmImg.src = state.keyVisualUrl || '';
      pgmImg.style.display = state.keyVisualUrl ? 'block' : 'none';
    }
  } else if (isPgmAmrtf) {
    const pgmSlot = state.amrtf?.pgm || state.amrtf || {};
    const activeCueTitle = state.activeMedia?.title || pgmSlot.lessonTitle || (pgmSlot.lessonNumber ? `大慈恩手抄稿 · 第 ${pgmSlot.lessonNumber} 講` : '大慈恩手抄稿 (AMRTF)');
    document.getElementById('pgmDeckTitle').textContent = activeCueTitle;
    const pgmPageBadge = document.getElementById('pgmPageBadge');
    if (pgmPageBadge) {
      const clockText = `${pgmSlot.currentTimeStr || '00:00'} / ${pgmSlot.totalTimeStr || '00:00'}`;
      pgmPageBadge.textContent = pgmSlot.isLoading
        ? '⏳ 載入中…'
        : (pgmSlot.isPlaying ? `▶ ${clockText}` : `⏸ ${clockText}`);
      pgmPageBadge.style.display = 'inline-flex';
    }
    if (pgmAnimBadgeEl) {
      pgmAnimBadgeEl.textContent = '鍵盤控 PGM';
      pgmAnimBadgeEl.style.display = 'inline-flex';
    }

    if (pgmVideoPlayer) {
      pgmVideoPlayer.pause();
      pgmVideoPlayer.preload = 'none';
      pgmVideoPlayer.removeAttribute('src');
      delete pgmVideoPlayer.dataset.rawUrl;
      try { pgmVideoPlayer.load(); } catch { }
      pgmVideoPlayer.style.display = 'none';
    }
    if (pgmNextPip) pgmNextPip.style.display = 'none';
    if (pgmNavRow) pgmNavRow.style.display = 'none';
    if (pgmVideoNavRow) pgmVideoNavRow.style.display = 'none';
    if (pgmAmrtfNavRow) pgmAmrtfNavRow.style.display = 'flex';

    const hasLivePgmFrame = Boolean(pgmSlot.hasPreviewFrame && pgmSlot.frameSeq > 0 && !pgmSlot.isLoading);
    if (hasLivePgmFrame && pgmImg) {
      if (pgmAmrtfOverlay) pgmAmrtfOverlay.style.display = 'none';
      pgmImg.style.display = 'block';
      if (lastAmrtfPgmFrameSeq !== pgmSlot.frameSeq || !pgmImg.getAttribute('src')?.includes('/api/amrtf/preview/pgm')) {
        lastAmrtfPgmFrameSeq = pgmSlot.frameSeq;
        pgmImg.src = `/api/amrtf/preview/pgm?v=${pgmSlot.frameSeq}`;
      }
    } else {
      if (pgmImg) pgmImg.style.display = 'none';
      if (pgmAmrtfOverlay) pgmAmrtfOverlay.style.display = 'flex';
      const lessonEl = document.getElementById('pgmAmrtfLessonText');
      const timeEl = document.getElementById('pgmAmrtfTimeText');
      const subEl = document.getElementById('pgmAmrtfSubtitleText');
      if (lessonEl) lessonEl.textContent = activeCueTitle;
      if (timeEl) timeEl.textContent = pgmSlot.isLoading ? '⏳ 載入大慈恩手抄稿中…' : `${pgmSlot.currentTimeStr || '00:00'} / ${pgmSlot.totalTimeStr || '00:00'}`;
      if (subEl) {
        subEl.textContent = pgmSlot.currentSubtitle
          ? pgmSlot.currentSubtitle
          : '空白鍵：播放/暫停 ｜ 左右方向鍵：快退/快進 5 秒 ｜ 切離自動暫停隱藏';
      }
    }
    const playBtn = document.getElementById('btnPgmAmrtfPlayPause');
    if (playBtn) {
      playBtn.textContent = pgmSlot.isPlaying ? '⏸ 暫停 (Space)' : '▶ 播放 (Space)';
    }
  } else if (isPgmWeb) {
    const wc = state.activeMedia;
    const wsState = state.webStage || {};
    const badgeInfo = getWebCueSourceBadge(wc.sourceType);
    const sizeLabelMap = { small: '小', medium: '中', large: '大' };
    const sizeLabel = sizeLabelMap[wsState.textSize] || '大';
    document.getElementById('pgmDeckTitle').textContent = wc.title || '廣論無邊框網頁舞台';
    const pgmPageBadge = document.getElementById('pgmPageBadge');
    if (pgmPageBadge) {
      pgmPageBadge.textContent = wsState.isPlaying ? '▶ 播放中' : '⏸ 待命/暫停';
      pgmPageBadge.style.display = 'inline-flex';
    }
    if (pgmAnimBadgeEl) {
      pgmAnimBadgeEl.textContent = `字級：${sizeLabel}`;
      pgmAnimBadgeEl.style.display = 'inline-flex';
    }

    if (pgmVideoPlayer) {
      pgmVideoPlayer.pause();
      pgmVideoPlayer.preload = 'none';
      pgmVideoPlayer.removeAttribute('src');
      delete pgmVideoPlayer.dataset.rawUrl;
      try { pgmVideoPlayer.load(); } catch { }
      pgmVideoPlayer.style.display = 'none';
    }
    if (pgmNextPip) pgmNextPip.style.display = 'none';
    if (pgmNavRow) pgmNavRow.style.display = 'none';
    if (pgmVideoNavRow) pgmVideoNavRow.style.display = 'none';
    if (pgmWebNavRow) pgmWebNavRow.style.display = 'flex';

    const hasLiveWebPgmFrame = shouldHideMonitorCenterOverlay({
      engine: 'web',
      hasPreviewFrame: Boolean(wsState.activeCueId === wc.id && wsState.hasPreviewFrame && wsState.frameSeq > 0),
      isLoading: false
    });
    if (hasLiveWebPgmFrame && pgmImg) {
      if (pgmWebOverlay) pgmWebOverlay.style.display = 'none';
      pgmImg.style.display = 'block';
      if (lastWebPgmFrameSeq !== wsState.frameSeq || !pgmImg.getAttribute('src')?.includes('/api/web-stage/preview/pgm')) {
        lastWebPgmFrameSeq = wsState.frameSeq;
        pgmImg.src = `/api/web-stage/preview/pgm?v=${wsState.frameSeq}`;
      }
    } else {
      if (pgmImg) pgmImg.style.display = 'none';
      if (pgmWebOverlay) pgmWebOverlay.style.display = 'flex';
      const bEl = document.getElementById('pgmWebBadgeText');
      const tEl = document.getElementById('pgmWebTitleText');
      const rEl = document.getElementById('pgmWebRangeText');
      const uEl = document.getElementById('pgmWebUrlText');
      if (bEl) bEl.textContent = `${badgeInfo.text} · ON AIR`;
      if (tEl) tEl.textContent = wc.title || '廣論無邊框網頁舞台';
      if (rEl) rEl.textContent = `${wc.meta?.rangeLabel || '無邊框放映中'} · 字:${sizeLabel}`;
      if (uEl) uEl.textContent = wsState.lastError ? `⚠️ ${wsState.lastError}` : (wc.originalUrl || '');
    }
    const playBtn = document.getElementById('btnPgmWebPlayPause');
    if (playBtn) {
      playBtn.textContent = wsState.isPlaying ? '⏸ 暫停' : '▶ 播放';
    }
  } else if (isPgmText) {
    const td = state.activeMedia;
    document.getElementById('pgmDeckTitle').textContent = `文字速投：${td.title}`;
    const pgmPageBadge = document.getElementById('pgmPageBadge');
    if (pgmPageBadge) {
      pgmPageBadge.textContent = td.hasAudio
        ? `第 ${(td.currentSentence || 0) + 1}/${Math.max(1, td.totalSentences || 1)} 句`
        : `${(td.currentPage || 0) + 1} / ${Math.max(1, td.totalPages || 1)} 頁`;
      pgmPageBadge.style.display = 'inline-flex';
    }
    if (pgmAnimBadgeEl) {
      if (td.hasAudio) {
        pgmAnimBadgeEl.textContent = td.isPlaying ? '▶ 播音跟讀中' : '⏸ 音檔待命';
        pgmAnimBadgeEl.style.display = 'inline-flex';
      } else {
        pgmAnimBadgeEl.style.display = 'none';
      }
    }

    if (pgmVideoPlayer) {
      pgmVideoPlayer.pause();
      pgmVideoPlayer.preload = 'none';
      pgmVideoPlayer.removeAttribute('src');
      delete pgmVideoPlayer.dataset.rawUrl;
      try { pgmVideoPlayer.load(); } catch { }
      pgmVideoPlayer.style.display = 'none';
    }
    if (pgmImg) pgmImg.style.display = 'none';
    if (pgmNextPip) pgmNextPip.style.display = 'none';
    if (pgmVideoNavRow) pgmVideoNavRow.style.display = 'none';

    if (pgmTextStage && pgmTextCanvas) {
      pgmTextStage.style.display = 'flex';
      renderTextCanvasInto(pgmTextStage, pgmTextCanvas, td, state.keyVisualUrl);
    }

    if (td.hasAudio) {
      if (pgmNavRow) pgmNavRow.style.display = 'none';
      if (pgmTextAudioNavRow) pgmTextAudioNavRow.style.display = 'flex';
      const playPauseBtn = document.getElementById('btnPgmTextPlayPause');
      const modeToggleBtn = document.getElementById('btnPgmTextModeToggle');
      if (playPauseBtn) {
        playPauseBtn.textContent = td.isPlaying ? '⏸ 暫停音檔' : '▶ 播放音檔';
        playPauseBtn.style.background = td.isPlaying ? '#d97706' : '#0284c7';
        playPauseBtn.style.borderColor = td.isPlaying ? '#d97706' : '#0284c7';
      }
      if (modeToggleBtn) {
        modeToggleBtn.textContent = td.displayMode === 'focus' ? '📖 切整頁' : '🖥️ 切單句';
      }
    } else {
      if (pgmTextAudioNavRow) pgmTextAudioNavRow.style.display = 'none';
      if (pgmNavRow) pgmNavRow.style.display = 'flex';
    }
  } else if (isPgmEmpty) {
    // 空槽待命 (長官指示：⚪ 空槽待命 (STANDBY) 不用出現，保持標題純淨留白)
    document.getElementById('pgmDeckTitle').textContent = state.outputMode === 'kv' ? '主視覺 (KV) 放映中' : '';
    const pgmPageBadge = document.getElementById('pgmPageBadge');
    if (pgmPageBadge) {
      pgmPageBadge.textContent = state.outputMode === 'kv' ? '主視覺' : '';
      pgmPageBadge.style.display = state.outputMode === 'kv' ? 'inline-flex' : 'none';
    }
    if (pgmAnimBadgeEl) {
      pgmAnimBadgeEl.textContent = '';
      pgmAnimBadgeEl.style.display = 'none';
    }

    if (pgmVideoPlayer) {
      pgmVideoPlayer.pause();
      pgmVideoPlayer.preload = 'none';
      pgmVideoPlayer.removeAttribute('src');
      delete pgmVideoPlayer.dataset.rawUrl;
      try { pgmVideoPlayer.load(); } catch { }
      pgmVideoPlayer.style.display = 'none';
    }
    if (pgmNextPip) pgmNextPip.style.display = 'none';
    if (pgmNavRow) pgmNavRow.style.display = 'none';
    if (pgmVideoNavRow) pgmVideoNavRow.style.display = 'none';

    if (pgmImg) {
      if (state.keyVisualUrl) {
        pgmImg.src = state.keyVisualUrl;
        pgmImg.style.display = 'block';
      } else {
        pgmImg.removeAttribute('src');
        pgmImg.style.display = 'none';
      }
    }
  } else {
    // PPT 或 PDF/Word 文件正常播出
    document.getElementById('pgmDeckTitle').textContent = pgm.title || '尚未載入文件';
    const pgmPageBadge = document.getElementById('pgmPageBadge');
    if (pgmPageBadge) {
      pgmPageBadge.textContent = `${pgm.currentSlide || 0} / ${pgm.totalSlides || 0}`;
      pgmPageBadge.style.display = 'inline-flex';
    }
    if (pgmAnimBadgeEl) {
      if (isPgmDoc) {
        const docSegModel = buildDocModeSegmentModel(pgm);
        if (docSegModel.showSegmentBadge) {
          pgmAnimBadgeEl.textContent = `${formatDocSegmentBadge(pgm)}${pgm.isRendering ? ' · ⏳ 預熱中' : ''}`;
          pgmAnimBadgeEl.style.display = 'inline-flex';
        } else if (pgm.isRendering) {
          pgmAnimBadgeEl.textContent = '⏳ 預熱中';
          pgmAnimBadgeEl.style.display = 'inline-flex';
        } else {
          pgmAnimBadgeEl.style.display = 'none';
        }
      } else {
        pgmAnimBadgeEl.textContent =
          pgm.clickCount > 0 ? `動畫 ${pgm.clickIndex || 0} / ${pgm.clickCount}` : '無頁內動畫';
        pgmAnimBadgeEl.style.display = pgm.clickCount > 0 ? 'inline-flex' : 'none';
      }
    }

    if (pgmImg) pgmImg.style.display = isPgmDoc ? 'none' : 'block';
    if (pgmNextPip) pgmNextPip.style.display = 'block';
    if (pgmNavRow) pgmNavRow.style.display = 'flex';
    if (pgmVideoNavRow) pgmVideoNavRow.style.display = 'none';

    if (pgmVideoPlayer) {
      pgmVideoPlayer.pause();
      pgmVideoPlayer.preload = 'none';
      pgmVideoPlayer.removeAttribute('src');
      delete pgmVideoPlayer.dataset.rawUrl;
      try { pgmVideoPlayer.load(); } catch { }
      pgmVideoPlayer.style.display = 'none';
    }

    if (state.outputMode === 'kv') {
      document.getElementById('pgmDeckTitle').textContent = '主視覺 (KV) 放映中';
      document.getElementById('pgmPageBadge').textContent = '底層主視覺';
      if (pgmAnimBadgeEl) {
        pgmAnimBadgeEl.textContent = '純淨底圖';
        pgmAnimBadgeEl.style.display = 'none';
      }
      if (pgmNextPip) pgmNextPip.style.display = 'none';
      if (state.keyVisualUrl && pgmImg) {
        pgmImg.src = state.keyVisualUrl;
        pgmImg.style.display = 'block';
      }
    } else if (isPgmDoc) {
      if (pgmDocStage) renderDocStageInto(pgmDocStage, pgm);
      const pgmSegModel = buildDocModeSegmentModel(pgm);
      if (pgmDocModeSeg) pgmDocModeSeg.style.display = 'inline-flex';
      if (btnPgmDocFitPage) {
        btnPgmDocFitPage.classList.toggle('is-active', pgmSegModel.fitPageActive);
        btnPgmDocFitPage.setAttribute('aria-pressed', pgmSegModel.fitPageActive ? 'true' : 'false');
      }
      if (btnPgmDocFitWidth) {
        btnPgmDocFitWidth.classList.toggle('is-active', pgmSegModel.fitWidthActive);
        btnPgmDocFitWidth.setAttribute('aria-pressed', pgmSegModel.fitWidthActive ? 'true' : 'false');
      }
      if (btnPgmDocFitFull) {
        btnPgmDocFitFull.classList.toggle('is-active', pgmSegModel.fitFullActive);
        btnPgmDocFitFull.setAttribute('aria-pressed', pgmSegModel.fitFullActive ? 'true' : 'false');
      }
      const pgmZoom = Number(pgm.zoom) || 1;
      if (btnPgmDocZoom) {
        btnPgmDocZoom.style.display = pgmZoom > 1.01 ? 'inline-flex' : 'none';
        btnPgmDocZoom.textContent = `🔍 ${Math.round(pgmZoom * 100)}% ↺`;
      }
      if (pgmStageBoxEl) {
        pgmStageBoxEl.classList.toggle('is-doc-zoomed', pgmZoom > 1.01);
      }
      if (pgm.nextPreviewUrl && pgmNextImg) {
        pgmNextImg.src = pgm.nextPreviewUrl;
      }
    } else {
      if (pgm.previewUrl && pgmImg) {
        applySmoothPreviewSrc(pgmImg, pgm.previewUrl);
      }
      if (pgm.nextPreviewUrl && pgmNextImg) {
        pgmNextImg.src = pgm.nextPreviewUrl;
      }
    }
  }

  // 3. 右卡：準備播出 (PVW)
  const pvw = state.pvw || {};
  const pvwMedia = state.pvwMedia || (state.pvwVideo ? { ...state.pvwVideo, type: 'video' } : null);
  const isPvwEmpty = !pvwMedia && (!pvw.deckId || pvw.type === 'empty');
  const isPvwDoc = !pvwMedia && !isPvwEmpty && isDocType(pvw.type);

  const pvwImg = document.getElementById('pvwPreviewImg');
  const pvwDocStage = document.getElementById('pvwDocStage');
  const pvwDocModeSeg = document.getElementById('pvwDocModeSeg');
  const btnPvwDocFitPage = document.getElementById('btnPvwDocFitPage');
  const btnPvwDocFitWidth = document.getElementById('btnPvwDocFitWidth');
  const btnPvwDocFitFull = document.getElementById('btnPvwDocFitFull');
  const btnPvwDocZoom = document.getElementById('btnPvwDocZoomReset');
  const pvwStageBoxEl = document.getElementById('pvwStageBox');
  const pvwNextImg = document.getElementById('pvwNextPreviewImg');
  const pvwVideoPlayer = document.getElementById('pvwVideoPlayer');
  const pvwAmrtfOverlay = document.getElementById('pvwAmrtfOverlay');
  const pvwWebOverlay = document.getElementById('pvwWebOverlay');
  const pvwTextStage = document.getElementById('pvwTextStage');
  const pvwTextCanvas = document.getElementById('pvwTextCanvas');
  const pvwVideoControls = document.getElementById('pvwVideoControls');
  const pvwNavRow = document.getElementById('pvwNavRow');
  const pvwNextPip = document.getElementById('pvwNextPip');
  const pvwEmptyPlaceholder = document.getElementById('pvwEmptyPlaceholder');
  const pvwAnimBadgeEl = document.getElementById('pvwAnimBadge');

  if (!isPvwDoc) {
    clearDocStage(pvwDocStage);
    if (pvwDocModeSeg) pvwDocModeSeg.style.display = 'none';
    if (btnPvwDocZoom) btnPvwDocZoom.style.display = 'none';
    if (pvwStageBoxEl) pvwStageBoxEl.classList.remove('is-doc-zoomed');
  }

  if (pvwAmrtfOverlay && (!pvwMedia || pvwMedia.type !== 'amrtf')) {
    pvwAmrtfOverlay.style.display = 'none';
  }
  if (pvwWebOverlay && (!pvwMedia || pvwMedia.type !== 'web')) {
    pvwWebOverlay.style.display = 'none';
  }
  if (pvwTextStage && (!pvwMedia || pvwMedia.type !== 'text')) {
    pvwTextStage.style.display = 'none';
  }

  if (pvwMedia) {
    if (pvwEmptyPlaceholder) pvwEmptyPlaceholder.style.display = 'none';
    if (pvwNextPip) pvwNextPip.style.display = 'none';
    const pvwTypeLabel = pvwMedia.type === 'video' ? '影片' : pvwMedia.type === 'image' ? '圖片' : pvwMedia.type === 'amrtf' ? '手抄稿' : pvwMedia.type === 'text' ? '文字速投' : pvwMedia.type === 'web' ? '廣論網頁' : '音訊';
    document.getElementById('pvwDeckTitle').textContent = (pvwMedia.type === 'amrtf' || pvwMedia.type === 'web') ? pvwMedia.title : `預覽${pvwTypeLabel}：${pvwMedia.title}`;
    const pvwPageBadge = document.getElementById('pvwPageBadge');
    if (pvwPageBadge) {
      if (pvwMedia.type === 'text') {
        pvwPageBadge.textContent = pvwMedia.hasAudio
          ? `第 ${(pvwMedia.currentSentence || 0) + 1}/${Math.max(1, pvwMedia.totalSentences || 1)} 句`
          : `${(pvwMedia.currentPage || 0) + 1} / ${Math.max(1, pvwMedia.totalPages || 1)} 頁`;
      } else {
        pvwPageBadge.textContent = `${pvwTypeLabel}預覽`;
      }
      pvwPageBadge.style.display = 'inline-flex';
    }
    if (pvwAnimBadgeEl) {
      pvwAnimBadgeEl.textContent = '絕對靜音';
      pvwAnimBadgeEl.style.display = 'none';
    }

    if (pvwMedia.type === 'video' || pvwMedia.type === 'audio') {
      const isVideo = pvwMedia.type === 'video';
      if (isVideo) {
        pvwImg.style.display = 'none';
        pvwVideoPlayer.style.display = 'block';
      } else {
        pvwImg.style.display = 'none';
        pvwVideoPlayer.style.display = 'none';
      }
      pvwVideoControls.style.display = 'block';
      pvwNavRow.style.display = 'none';

      const targetCurrentTime = Number.isFinite(pvwMedia.currentTime) ? pvwMedia.currentTime : 0;
      const pvwSeekSlider = document.getElementById('pvwVideoSeekSlider');
      const pvwTimeDisp = document.getElementById('pvwVideoTimeDisplay');
      const pvwToggleBtn = document.getElementById('btnPvwVideoPlayToggle');

      const applyPvwPlaybackState = () => {
        try {
          pvwVideoPlayer.currentTime = targetCurrentTime;
        } catch (e) { }
        const dur = pvwVideoPlayer.duration || 1;
        if (pvwTimeDisp) {
          pvwTimeDisp.textContent = `${formatTime(targetCurrentTime)} / ${formatTime(dur)}`;
        }
        if (pvwSeekSlider && !pvwSeekSlider.matches(':active')) {
          pvwSeekSlider.value = dur > 0 ? (targetCurrentTime / dur) * 100 : 0;
        }
      };

      if (pvwVideoPlayer.dataset.rawUrl !== pvwMedia.url) {
        pvwVideoPlayer.dataset.rawUrl = pvwMedia.url;
        const sep = pvwMedia.url.includes('?') ? '&' : '?';
        pvwVideoPlayer.preload = 'metadata';
        pvwVideoPlayer.src = `${pvwMedia.url}${sep}slot=pvw`;
        try { pvwVideoPlayer.load(); } catch { }
        pvwVideoPlayer.muted = true;
        pvwVideoPlayer.addEventListener('loadedmetadata', applyPvwPlaybackState, { once: true });
      }

      applyPvwPlaybackState();

      if (pvwMedia.isPlaying) {
        pvwVideoPlayer.play().catch(() => { });
        if (pvwToggleBtn) pvwToggleBtn.textContent = '暫停預覽';
      } else {
        pvwVideoPlayer.pause();
        if (pvwToggleBtn) pvwToggleBtn.textContent = '播放預覽';
      }
    } else if (pvwMedia.type === 'image') {
      pvwVideoPlayer.style.display = 'none';
      pvwVideoControls.style.display = 'none';
      pvwNavRow.style.display = 'none';
      pvwImg.src = pvwMedia.url;
      pvwImg.style.display = 'block';
    } else if (pvwMedia.type === 'amrtf') {
      const pvwSlot = state.amrtf?.pvw || {};
      const isSameCueLoaded = Boolean(pvwSlot.activeCueId === pvwMedia.id && pvwSlot.hasPreviewFrame && pvwSlot.frameSeq > 0 && !pvwSlot.isLoading);
      pvwVideoPlayer.style.display = 'none';
      pvwVideoControls.style.display = 'none';
      pvwNavRow.style.display = 'none';
      if (pvwPageBadge) {
        const clockText = `${pvwSlot.currentTimeStr || '00:00'} / ${pvwSlot.totalTimeStr || '00:00'}`;
        pvwPageBadge.textContent = pvwSlot.isLoading
          ? '⏳ 預載中…'
          : (pvwSlot.isPlaying ? `🔇 試播 ${clockText}` : `🔇 ${clockText}`);
        pvwPageBadge.style.display = 'inline-flex';
      }
      if (isSameCueLoaded && pvwImg) {
        if (pvwAmrtfOverlay) pvwAmrtfOverlay.style.display = 'none';
        pvwImg.style.display = 'block';
        pvwImg.classList.add('is-amrtf-scrollable');
        pvwImg.title = '滑鼠滾輪可上下捲動檢查手抄稿內容（絕對靜音）';
        if (lastAmrtfPvwFrameSeq !== pvwSlot.frameSeq || !pvwImg.getAttribute('src')?.includes('/api/amrtf/preview/pvw')) {
          lastAmrtfPvwFrameSeq = pvwSlot.frameSeq;
          pvwImg.src = `/api/amrtf/preview/pvw?v=${pvwSlot.frameSeq}`;
        }
      } else {
        if (pvwImg) {
          pvwImg.style.display = 'none';
          pvwImg.classList.remove('is-amrtf-scrollable');
        }
        if (pvwAmrtfOverlay) pvwAmrtfOverlay.style.display = 'flex';
        const pvwLessonEl = document.getElementById('pvwAmrtfLessonText');
        const pvwTimeEl = document.getElementById('pvwAmrtfTimeText');
        const pvwStatusEl = document.getElementById('pvwAmrtfStatusText');
        if (pvwLessonEl) pvwLessonEl.textContent = pvwMedia.title || pvwSlot.lessonTitle || '大慈恩手抄稿';
        if (pvwTimeEl) pvwTimeEl.textContent = '⏳ 正在背景載入真實手抄稿預覽…';
        if (pvwStatusEl) {
          pvwStatusEl.textContent = `${pvwMedia.seriesLabel || '大慈恩'} · 無頭靜音引擎預載中（絕不干擾大螢幕）`;
        }
      }
    } else if (pvwMedia.type === 'text') {
      pvwImg.style.display = 'none';
      pvwVideoPlayer.style.display = 'none';
      pvwVideoControls.style.display = 'none';
      pvwNavRow.style.display = 'flex';
      if (pvwTextStage && pvwTextCanvas) {
        pvwTextStage.style.display = 'flex';
        renderTextCanvasInto(pvwTextStage, pvwTextCanvas, pvwMedia, state.keyVisualUrl);
      }
    } else if (pvwMedia.type === 'web') {
      const badgeInfo = getWebCueSourceBadge(pvwMedia.sourceType);
      const webPvwSlot = state.webStage?.pvw || {};
      const hasLiveWebPvwFrame = shouldHideMonitorCenterOverlay({
        engine: 'web',
        hasPreviewFrame: Boolean(webPvwSlot.activeCueId === pvwMedia.id && webPvwSlot.hasPreviewFrame && webPvwSlot.frameSeq > 0),
        isLoading: Boolean(webPvwSlot.isLoading)
      });
      pvwVideoPlayer.style.display = 'none';
      pvwVideoControls.style.display = 'none';
      pvwNavRow.style.display = 'none';
      if (hasLiveWebPvwFrame && pvwImg) {
        if (pvwWebOverlay) pvwWebOverlay.style.display = 'none';
        pvwImg.style.display = 'block';
        pvwImg.classList.add('is-amrtf-scrollable');
        pvwImg.title = '滑鼠可點擊網頁互動或轉動滾輪上下瀏覽（絕對靜音預監）';
        if (lastWebPvwFrameSeq !== webPvwSlot.frameSeq || !pvwImg.getAttribute('src')?.includes('/api/web-stage/preview/pvw')) {
          lastWebPvwFrameSeq = webPvwSlot.frameSeq;
          pvwImg.src = `/api/web-stage/preview/pvw?v=${webPvwSlot.frameSeq}`;
        }
      } else {
        if (pvwImg) {
          pvwImg.style.display = 'none';
          pvwImg.classList.remove('is-amrtf-scrollable');
        }
        if (pvwWebOverlay) pvwWebOverlay.style.display = 'flex';
        const bEl = document.getElementById('pvwWebBadgeText');
        const tEl = document.getElementById('pvwWebTitleText');
        const rEl = document.getElementById('pvwWebRangeText');
        const sEl = document.getElementById('pvwWebStatusText');
        if (bEl) bEl.textContent = `${badgeInfo.text} · 預覽待命`;
        if (tEl) tEl.textContent = pvwMedia.title || '廣論無邊框網頁舞台';
        if (rEl) rEl.textContent = webPvwSlot.isLoading ? '⏳ 正在背景載入真實網頁預覽…' : (pvwMedia.meta?.rangeLabel || '待命中');
        if (sEl) {
          sEl.textContent = state.webStage?.autoPlayOnCut
            ? '⚡ CUT 自動播放已開啟 · 按下中央 CUT 切換即推上大螢幕並自動播放'
            : '⏸ CUT 待命模式 · 按下中央 CUT 切換先亮畫面，再點播放';
        }
      }
    }
  } else if (isPvwEmpty) {
    // 空槽待命 (長官指示：⚪ 空槽待命 (STANDBY) 不用出現，保持標題純淨留白)
    document.getElementById('pvwDeckTitle').textContent = '';
    const pvwPageBadge = document.getElementById('pvwPageBadge');
    if (pvwPageBadge) {
      pvwPageBadge.textContent = '';
      pvwPageBadge.style.display = 'none';
    }
    if (pvwAnimBadgeEl) {
      pvwAnimBadgeEl.textContent = '';
      pvwAnimBadgeEl.style.display = 'none';
    }

    if (pvwImg) {
      pvwImg.removeAttribute('src');
      pvwImg.style.display = 'none';
    }
    if (pvwVideoPlayer) {
      pvwVideoPlayer.pause();
      pvwVideoPlayer.preload = 'none';
      pvwVideoPlayer.removeAttribute('src');
      delete pvwVideoPlayer.dataset.rawUrl;
      try { pvwVideoPlayer.load(); } catch { }
      pvwVideoPlayer.style.display = 'none';
    }
    if (pvwVideoControls) pvwVideoControls.style.display = 'none';
    if (pvwNavRow) pvwNavRow.style.display = 'none';
    if (pvwNextPip) pvwNextPip.style.display = 'none';
    if (pvwEmptyPlaceholder) pvwEmptyPlaceholder.style.display = 'flex';
  } else {
    // PPT 或 PDF/Word 文件正常預覽
    if (pvwEmptyPlaceholder) pvwEmptyPlaceholder.style.display = 'none';
    if (pvwNextPip) pvwNextPip.style.display = 'block';
    document.getElementById('pvwDeckTitle').textContent = pvw.title || '尚未載入文件';
    const pvwPageBadge = document.getElementById('pvwPageBadge');
    if (pvwPageBadge) {
      pvwPageBadge.textContent = `${pvw.currentSlide || 0} / ${pvw.totalSlides || 0}`;
      pvwPageBadge.style.display = 'inline-flex';
    }
    if (pvwAnimBadgeEl) {
      if (isPvwDoc) {
        const docSegModel = buildDocModeSegmentModel(pvw);
        if (docSegModel.showSegmentBadge) {
          pvwAnimBadgeEl.textContent = `${formatDocSegmentBadge(pvw)}${pvw.isRendering ? ' · ⏳ 預熱中' : ''}`;
          pvwAnimBadgeEl.style.display = 'inline-flex';
        } else if (pvw.isRendering) {
          pvwAnimBadgeEl.textContent = '⏳ 預熱中';
          pvwAnimBadgeEl.style.display = 'inline-flex';
        } else {
          pvwAnimBadgeEl.style.display = 'none';
        }
      } else {
        pvwAnimBadgeEl.textContent =
          pvw.clickCount > 0 ? `動畫 ${pvw.clickIndex || 0} / ${pvw.clickCount}` : '無頁內動畫';
        pvwAnimBadgeEl.style.display = pvw.clickCount > 0 ? 'inline-flex' : 'none';
      }
    }

    pvwImg.style.display = isPvwDoc ? 'none' : 'block';
    pvwVideoPlayer.style.display = 'none';
    pvwVideoControls.style.display = 'none';
    pvwNavRow.style.display = 'flex';
    if (pvwVideoPlayer.getAttribute('src')) {
      pvwVideoPlayer.pause();
      pvwVideoPlayer.preload = 'none';
      pvwVideoPlayer.removeAttribute('src');
      delete pvwVideoPlayer.dataset.rawUrl;
      try { pvwVideoPlayer.load(); } catch { }
    }

    if (isPvwDoc) {
      if (pvwDocStage) renderDocStageInto(pvwDocStage, pvw);
      const pvwSegModel = buildDocModeSegmentModel(pvw);
      if (pvwDocModeSeg) pvwDocModeSeg.style.display = 'inline-flex';
      if (btnPvwDocFitPage) {
        btnPvwDocFitPage.classList.toggle('is-active', pvwSegModel.fitPageActive);
        btnPvwDocFitPage.setAttribute('aria-pressed', pvwSegModel.fitPageActive ? 'true' : 'false');
      }
      if (btnPvwDocFitWidth) {
        btnPvwDocFitWidth.classList.toggle('is-active', pvwSegModel.fitWidthActive);
        btnPvwDocFitWidth.setAttribute('aria-pressed', pvwSegModel.fitWidthActive ? 'true' : 'false');
      }
      if (btnPvwDocFitFull) {
        btnPvwDocFitFull.classList.toggle('is-active', pvwSegModel.fitFullActive);
        btnPvwDocFitFull.setAttribute('aria-pressed', pvwSegModel.fitFullActive ? 'true' : 'false');
      }
      const pvwZoom = Number(pvw.zoom) || 1;
      if (btnPvwDocZoom) {
        btnPvwDocZoom.style.display = pvwZoom > 1.01 ? 'inline-flex' : 'none';
        btnPvwDocZoom.textContent = `🔍 ${Math.round(pvwZoom * 100)}% ↺`;
      }
      if (pvwStageBoxEl) {
        pvwStageBoxEl.classList.toggle('is-doc-zoomed', pvwZoom > 1.01);
      }
      if (pvw.nextPreviewUrl) {
        pvwNextImg.src = pvw.nextPreviewUrl;
      }
    } else {
      if (pvw.previewUrl) {
        applySmoothPreviewSrc(pvwImg, pvw.previewUrl);
      }
      if (pvw.nextPreviewUrl) {
        pvwNextImg.src = pvw.nextPreviewUrl;
      }
    }
  }

  // 4. 現場流程、6 宮格快捷盤與常用素材池渲染
  renderScheduleQueue(state);
  renderShotboxPads(state);
  renderLibraryDock(state);
  renderAllMediaPool(state);

  // 5. 【長官全新鐵律】：影片與 MP3 被選取、被放到「預覽」或「播出」時，自動聯動右下角播控艙！
  syncMediaDock(state);
  renderPptDock(state);
  renderNoticeDock();
  renderAmrtfDock(state);
  syncAmrtfPageStatus(state);
  renderTextDock(state);
  renderLamrimDock(state);
  renderOverlayMonitorCanvas('pvw', state);
  renderOverlayMonitorCanvas('pgm', state);
  syncDskLiveTicker(state);
  renderDskHeaderPills('pvw', state);
  renderDskHeaderPills('pgm', state);
  renderOverlayDock(state);
  syncDskPushButton(state);
  syncMiniTransportPill(state);
  syncMasterTransportBar(state);
  syncMonitorMouseUi(state);
}

function syncMonitorMouseUi(state) {
  const pvwModel = buildMonitorMouseLockUiModel({ slot: 'pvw', state });
  const pgmModel = buildMonitorMouseLockUiModel({ slot: 'pgm', state });

  const btnPvwLock = document.getElementById('btnPvwMouseLock');
  if (btnPvwLock) {
    btnPvwLock.textContent = pvwModel.buttonText;
    btnPvwLock.title = pvwModel.tooltip;
    btnPvwLock.classList.toggle('is-unlocked', pvwModel.isInteractive);
    btnPvwLock.setAttribute('aria-pressed', pvwModel.isInteractive ? 'true' : 'false');
  }

  const btnPgmLock = document.getElementById('btnPgmMouseLock');
  if (btnPgmLock) {
    btnPgmLock.textContent = pgmModel.buttonText;
    btnPgmLock.title = pgmModel.tooltip;
    btnPgmLock.classList.toggle('is-unlocked', pgmModel.isInteractive);
    btnPgmLock.setAttribute('aria-pressed', pgmModel.isInteractive ? 'true' : 'false');
  }

  const pgmCard = document.getElementById('pgmCard');
  if (pgmCard) {
    pgmCard.classList.toggle('is-mouse-unlocked', pgmModel.isInteractive);
  }

  const pvwStageBox = document.getElementById('pvwStageBox');
  if (pvwStageBox) {
    pvwStageBox.classList.toggle('is-mouse-interactive', pvwModel.isInteractive && pvwModel.isSupportedEngine);
  }

  const pgmStageBox = document.getElementById('pgmStageBox');
  if (pgmStageBox) {
    pgmStageBox.classList.toggle('is-mouse-interactive', pgmModel.isInteractive && pgmModel.isSupportedEngine);
  }

  const pvwNextPip = document.getElementById('pvwNextPip');
  const btnPvwPipToggle = document.getElementById('btnPvwPipToggle');
  if (pvwNextPip) {
    pvwNextPip.classList.toggle('is-pip-collapsed', pvwModel.pipCollapsed);
  }
  if (btnPvwPipToggle) {
    btnPvwPipToggle.textContent = pvwModel.pipCollapsed ? '▴' : '▾';
  }

  const pgmNextPip = document.getElementById('pgmNextPip');
  const btnPgmPipToggle = document.getElementById('btnPgmPipToggle');
  if (pgmNextPip) {
    pgmNextPip.classList.toggle('is-pip-collapsed', pgmModel.pipCollapsed);
  }
  if (btnPgmPipToggle) {
    btnPgmPipToggle.textContent = pgmModel.pipCollapsed ? '▴' : '▾';
  }
}

let isDraggingMasterTimeline = false;

function resolveMasterTransportContext(state) {
  if (!state) return { kind: 'idle' };

  // 1. 優先：PGM 正在播出影片或音訊
  if (state.outputMode === 'video' && state.activeVideo) {
    return { kind: 'video-pgm', title: state.activeVideo.title || '影片' };
  }
  if (state.outputMode === 'audio' && state.activeMedia) {
    return { kind: 'audio-pgm', title: state.activeMedia.title || '音訊' };
  }

  // 2. 大慈恩手抄稿（PGM 播出中，或當前工作塢聚焦於大慈恩且有 PVW/PGM 講次）
  const isPgmAmrtf = state.outputMode === 'amrtf' && state.activeMedia?.type === 'amrtf';
  const isPvwAmrtf = state.pvwMedia?.type === 'amrtf';
  const isAmrtfTabOpen = document.getElementById('dockPaneAmrtf')?.style.display !== 'none';
  if (isPgmAmrtf || (isAmrtfTabOpen && (isPvwAmrtf || state.amrtf?.pgm?.activeCueId || state.amrtf?.pvw?.activeCueId)) || isPvwAmrtf) {
    const slot = isPgmAmrtf && (!isAmrtfTabOpen || currentAmrtfDockTarget === 'pgm')
      ? 'pgm'
      : (isAmrtfTabOpen ? currentAmrtfDockTarget : (isPgmAmrtf ? 'pgm' : 'pvw'));
    const slotState = slot === 'pgm' ? (state.amrtf?.pgm || state.amrtf || {}) : (state.amrtf?.pvw || {});
    return { kind: 'amrtf', slot, slotState };
  }

  // 3. 廣論無邊框網頁舞台播出中
  if (state.outputMode === 'web' && state.activeMedia?.type === 'web') {
    return { kind: 'web', wsState: state.webStage || {} };
  }

  // 4. 背景純放音中
  const bgPlayer = document.getElementById('bgAudioPlayer');
  if (currentPurePlayingAudio && bgPlayer && (!bgPlayer.paused || bgPlayer.currentTime > 0)) {
    return { kind: 'pure-audio', bgPlayer };
  }

  // 5. PVW 影片/音訊預覽或播控艙已選取影音
  if (state.pvwVideo || (state.pvwMedia && (state.pvwMedia.type === 'video' || state.pvwMedia.type === 'audio'))) {
    return { kind: 'media-pvw' };
  }
  if (selectedVideoItem) {
    return { kind: 'media-dock' };
  }

  return { kind: 'idle' };
}

function syncMasterTransportBar(state) {
  const playIcon = document.getElementById('masterPlayIcon');
  const playLabel = document.getElementById('masterPlayLabel');
  const curEl = document.getElementById('masterCurTime');
  const durEl = document.getElementById('masterDurTime');
  const slider = document.getElementById('masterTimelineSlider');
  const abHighlight = document.getElementById('masterAbHighlight');
  const targetBadge = document.getElementById('masterTargetBadge');
  const abBtn = document.getElementById('btnMasterAbToggle');
  if (!slider || !curEl || !durEl) return;

  const ctx = resolveMasterTransportContext(state);

  if (ctx.kind === 'amrtf') {
    const s = ctx.slotState || {};
    const dur = Math.max(0, Number(s.duration) || 0);
    const cur = Math.max(0, Number(s.currentTime) || 0);
    if (playIcon) playIcon.textContent = s.isPlaying ? '⏸' : '▶';
    if (playLabel) playLabel.textContent = s.isPlaying ? (ctx.slot === 'pvw' ? '試播中' : '播放中') : (ctx.slot === 'pvw' ? '靜音試播' : '播放');
    curEl.textContent = s.currentTimeStr || formatTime(cur);
    durEl.textContent = s.totalTimeStr || formatTime(dur);
    if (!isDraggingMasterTimeline && !slider.matches(':active')) {
      slider.max = dur > 0 ? String(Math.ceil(dur)) : '100';
      slider.step = '1';
      slider.value = dur > 0 ? String(Math.floor(cur)) : '0';
    }
    if (targetBadge) {
      targetBadge.textContent = ctx.slot === 'pgm' ? '🔴 PGM 手抄稿' : '🟢 PVW 手抄稿';
      targetBadge.className = ctx.slot === 'pgm' ? 'badge badge-live' : 'badge badge-pvw';
    }
    const iv = s.interval || {};
    if (abHighlight && dur > 0 && Number(iv.end) > Number(iv.start)) {
      const leftPct = Math.min(98, Math.max(0, (Number(iv.start) / dur) * 100));
      const widthPct = Math.min(100 - leftPct, Math.max(1.5, ((Number(iv.end) - Number(iv.start)) / dur) * 100));
      abHighlight.style.display = 'block';
      abHighlight.style.left = `${leftPct}%`;
      abHighlight.style.width = `${widthPct}%`;
      abHighlight.style.opacity = iv.enabled ? '1' : '0.45';
    } else if (abHighlight) {
      abHighlight.style.display = 'none';
    }
    if (abBtn) {
      abBtn.style.display = 'inline-flex';
      const active = Boolean(iv.enabled);
      abBtn.classList.toggle('is-active', active);
      abBtn.textContent = active ? '⏹ 解除區間' : '🔁 區間播放';
    }
    return;
  }

  if (abHighlight) abHighlight.style.display = 'none';
  if (abBtn) abBtn.style.display = 'none';

  if (ctx.kind === 'web') {
    const playing = Boolean(ctx.wsState?.isPlaying);
    if (playIcon) playIcon.textContent = playing ? '⏸' : '▶';
    if (playLabel) playLabel.textContent = playing ? '播放中' : '播放';
    curEl.textContent = '--:--';
    durEl.textContent = '--:--';
    if (targetBadge) {
      targetBadge.textContent = '🔴 網頁舞台';
      targetBadge.className = 'badge badge-live';
    }
    return;
  }

  if (ctx.kind === 'video-pgm' || ctx.kind === 'audio-pgm' || ctx.kind === 'pure-audio' || ctx.kind === 'media-pvw' || ctx.kind === 'media-dock') {
    let mediaEl = document.getElementById('deskVideoMasterPlayer');
    let isPlaying = false;
    if (ctx.kind === 'video-pgm' || ctx.kind === 'audio-pgm') {
      mediaEl = document.getElementById('pgmVideoPlayer');
      isPlaying = !(state?.activeVideo?.isPaused || state?.activeMedia?.isPaused);
      if (targetBadge) {
        targetBadge.textContent = '🔴 PGM 影音';
        targetBadge.className = 'badge badge-live';
      }
    } else if (ctx.kind === 'pure-audio') {
      mediaEl = ctx.bgPlayer;
      isPlaying = Boolean(mediaEl && !mediaEl.paused);
      if (targetBadge) {
        targetBadge.textContent = '🎵 背景放音';
        targetBadge.className = 'badge badge-video';
      }
    } else if (ctx.kind === 'media-pvw') {
      mediaEl = document.getElementById('pvwVideoPlayer');
      isPlaying = Boolean(mediaEl && !mediaEl.paused);
      if (targetBadge) {
        targetBadge.textContent = '🟢 PVW 影音';
        targetBadge.className = 'badge badge-pvw';
      }
    } else {
      isPlaying = Boolean(mediaEl && !mediaEl.paused);
      if (targetBadge) {
        targetBadge.textContent = '🎬 影音待命';
        targetBadge.className = 'badge';
      }
    }

    const dur = (mediaEl && Number.isFinite(mediaEl.duration) && mediaEl.duration > 0) ? mediaEl.duration : 0;
    const cur = (mediaEl && Number.isFinite(mediaEl.currentTime)) ? mediaEl.currentTime : 0;
    if (playIcon) playIcon.textContent = isPlaying ? '⏸' : '▶';
    if (playLabel) playLabel.textContent = isPlaying ? '播放中' : '播放';
    curEl.textContent = formatTime(cur);
    durEl.textContent = formatTime(dur);
    if (!isDraggingMasterTimeline && !slider.matches(':active')) {
      slider.max = '100';
      slider.step = '0.1';
      slider.value = dur > 0 ? String((cur / dur) * 100) : '0';
    }
    return;
  }

  // Idle / PPT
  if (playIcon) playIcon.textContent = '▶';
  if (playLabel) playLabel.textContent = '播放';
  curEl.textContent = '00:00';
  durEl.textContent = '00:00';
  if (!isDraggingMasterTimeline && !slider.matches(':active')) {
    slider.max = '100';
    slider.value = '0';
  }
  if (targetBadge) {
    targetBadge.textContent = state?.pgm?.deckId ? '📑 簡報控場' : '待命';
    targetBadge.className = 'badge';
  }
}

function renderLamrimDock(state) {
  const wsState = state?.webStage || {};
  const badge = document.getElementById('lamrimStageStatusBadge');
  const sizeLabelMap = { small: '小', medium: '中', large: '大' };
  const curSize = wsState.textSize || 'large';
  const sizeLabel = sizeLabelMap[curSize] || '大';
  if (badge) {
    if (state?.outputMode === 'web' && state?.activeMedia?.type === 'web') {
      badge.textContent = wsState.isPlaying ? `🔴 播出 · 字:${sizeLabel}` : `🟠 待命 · 字:${sizeLabel}`;
      badge.style.background = '#dc2626';
      badge.style.color = '#ffffff';
    } else {
      badge.textContent = `🌐 待命 · 字:${sizeLabel}`;
      badge.style.background = '#0f172a';
      badge.style.color = '#38bdf8';
    }
  }

  const chkAuto = document.getElementById('chkWebAutoPlayOnCut');
  if (chkAuto) {
    chkAuto.checked = Boolean(wsState.autoPlayOnCut);
  }

  document.querySelectorAll('.btn-web-text-size').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.textSize === curSize);
  });

  const listEl = document.getElementById('lamrimCueList');
  if (!listEl) return;
  const cues = state?.webCuePool || [];
  if (cues.length === 0) {
    listEl.innerHTML = '<div style="font-size:12px; color:#64748b; padding:10px; text-align:center;">尚無廣論／月光共學卡片，請由上方貼上連結匯入（持久化保存，重開機不遺失）</div>';
    return;
  }

  listEl.innerHTML = '';
  cues.forEach((cue) => {
    const isPgm = state?.outputMode === 'web' && state?.activeMedia?.id === cue.id;
    const isPvw = !isPgm && state?.pvwMedia?.type === 'web' && state?.pvwMedia?.id === cue.id;
    const b = getWebCueSourceBadge(cue.sourceType);
    const card = document.createElement('div');
    card.className = `lamrim-cue-card ${isPgm ? 'is-pgm' : isPvw ? 'is-pvw' : ''}`;
    card.innerHTML = `
      <div class="lamrim-cue-info">
        <div class="lamrim-cue-title" title="${(cue.title || '').replace(/"/g, '&quot;')}">
          <span class="badge" style="${b.style} font-size:10px; margin-right:4px;">${b.text}</span>${cue.title || cue.originalUrl}
        </div>
        <div class="lamrim-cue-meta" title="${(cue.originalUrl || '').replace(/"/g, '&quot;')}">${cue.meta?.rangeLabel || cue.originalUrl}</div>
      </div>
      <div class="lamrim-cue-btns">
        <button type="button" class="btn-outline btn-sm btn-lamrim-card-lib" title="複製存入『🗂️ 常用素材池』">⭐</button>
        <button type="button" class="btn-outline btn-sm btn-lamrim-card-pvw">🟢 預覽</button>
        <button type="button" class="btn btn-sm btn-lamrim-card-pgm" style="background:#ef4444; border-color:#ef4444;">🔴 播出</button>
        <button type="button" class="btn-outline btn-sm btn-lamrim-card-del" style="color:#dc2626; border-color:#fca5a5;" title="永久刪除此卡片">🗑️ 刪除</button>
      </div>
    `;
    card.querySelector('.btn-lamrim-card-lib')?.addEventListener('click', () => importDeckItemToLibrary({ type: 'web', id: cue.id }));
    card.querySelector('.btn-lamrim-card-pvw')?.addEventListener('click', () => dispatchAction('LOAD_WEB_PVW', { cueId: cue.id }));
    card.querySelector('.btn-lamrim-card-pgm')?.addEventListener('click', () => dispatchAction('PLAY_WEB_PGM', { cueId: cue.id }));
    card.querySelector('.btn-lamrim-card-del')?.addEventListener('click', () => deleteWebCueById(cue.id, cue.title));
    listEl.appendChild(card);
  });
}

let dockTabState = createDockTabState(null);
let currentDockTab = dockTabState.activeTab; // 'player' | 'ppt' | 'notice' | 'amrtf' | null
let savedMasterSectionFlexBeforeCollapse = null;
let savedMediaWorkspaceFlexBeforeCollapse = null;
let currentPptDockTargetSlot = 'pvw'; // 'pvw' | 'pgm'
let currentPptSlideTextShapes = [];
let previewCacheBust = 0;

const DOCK_ACTIVE_TAB_STORAGE_KEY = 'stage_deck_active_dock_tab';

function loadPersistedVisibleDockTabs() {
  try {
    const raw = localStorage.getItem(DOCK_TABS_STORAGE_KEY);
    if (raw === null) return null;
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function savePersistedVisibleDockTabs(visibleTabs) {
  try {
    localStorage.setItem(DOCK_TABS_STORAGE_KEY, JSON.stringify(visibleTabs));
  } catch { }
}

function loadPersistedActiveDockTab() {
  try {
    return localStorage.getItem(DOCK_ACTIVE_TAB_STORAGE_KEY) || null;
  } catch {
    return null;
  }
}

function savePersistedActiveDockTab(activeTab) {
  try {
    if (activeTab) localStorage.setItem(DOCK_ACTIVE_TAB_STORAGE_KEY, activeTab);
    else localStorage.removeItem(DOCK_ACTIVE_TAB_STORAGE_KEY);
  } catch { }
}

function renderDockTabAddMenu() {
  const menu = document.getElementById('dockTabAddMenu');
  if (!menu) return;

  const hiddenItems = dockTabState.hiddenTabs
    .map((id) => getDockTabMeta(id))
    .filter(Boolean);

  let html = '<div class="dock-tab-menu-header">按需開啟分頁</div>';
  if (hiddenItems.length > 0) {
    for (const item of hiddenItems) {
      html += `<button type="button" class="dock-tab-menu-item" role="menuitem" data-show-dock-tab="${item.id}"><span>${item.label}</span><span style="color:#0284c7;font-weight:800;">＋</span></button>`;
    }
  } else {
    html += `<div class="dock-tab-menu-empty">全部 ${ALL_DOCK_TAB_IDS.length} 個分頁均已顯示</div>`;
  }

  html += '<div class="dock-tab-menu-divider"></div>';
  if (hiddenItems.length > 0) {
    html += `<button type="button" class="dock-tab-menu-item is-action" role="menuitem" data-dock-tab-action="show-all"><span>👁️ 全部顯示 (${ALL_DOCK_TAB_IDS.length} 個分頁)</span></button>`;
  }
  html += '<button type="button" class="dock-tab-menu-item is-action" role="menuitem" data-dock-tab-action="restore-default"><span>↺ 恢復預設 (前 2 個分頁)</span></button>';

  menu.innerHTML = html;
}

function closeDockTabAddMenu() {
  const menu = document.getElementById('dockTabAddMenu');
  const addBtn = document.getElementById('btnDockTabAdd');
  if (menu) menu.style.display = 'none';
  if (addBtn) addBtn.setAttribute('aria-expanded', 'false');
}

function openDockTabAddMenu() {
  const menu = document.getElementById('dockTabAddMenu');
  const addBtn = document.getElementById('btnDockTabAdd');
  if (!menu || !addBtn) return;

  renderDockTabAddMenu();
  menu.style.display = 'flex';
  menu.style.visibility = 'hidden';

  const btnRect = addBtn.getBoundingClientRect();
  const menuRect = menu.getBoundingClientRect();
  const margin = 8;

  // 優先往上彈出，若上方空間不足則往下彈出
  let top = btnRect.top - menuRect.height - 6;
  if (top < margin) {
    top = Math.min(window.innerHeight - menuRect.height - margin, btnRect.bottom + 6);
  }
  let left = btnRect.left;
  if (left + menuRect.width > window.innerWidth - margin) {
    left = Math.max(margin, window.innerWidth - menuRect.width - margin);
  }

  menu.style.top = `${Math.max(margin, Math.round(top))}px`;
  menu.style.left = `${Math.max(margin, Math.round(left))}px`;
  menu.style.visibility = 'visible';
  addBtn.setAttribute('aria-expanded', 'true');
}

function toggleDockTabAddMenu() {
  const menu = document.getElementById('dockTabAddMenu');
  if (!menu) return;
  if (menu.style.display !== 'none') {
    closeDockTabAddMenu();
  } else {
    openDockTabAddMenu();
  }
}

export function applyDockTabState(nextState, { persist = true, broadcast = true } = {}) {
  const wasCollapsed = dockTabState.isCollapsed;
  dockTabState = nextState;
  currentDockTab = dockTabState.activeTab;

  if (persist) {
    savePersistedVisibleDockTabs(dockTabState.visibleTabs);
  }
  if (broadcast && popoutSyncChannel) {
    popoutSyncChannel.postMessage({
      type: 'DOCK_TABS_SYNC',
      visibleTabs: dockTabState.visibleTabs,
      activeTab: dockTabState.activeTab
    });
  }

  const visibleSet = new Set(dockTabState.visibleTabs);
  const tabsList = document.getElementById('dockTabsList');
  if (tabsList) {
    tabsList.classList.toggle('is-empty', dockTabState.isCollapsed);
  }

  document.querySelectorAll('#dockTabBar .dock-tab-btn').forEach((btn) => {
    const tabId = btn.dataset.dockTab;
    const isVisible = visibleSet.has(tabId);
    btn.style.display = isVisible ? 'inline-flex' : 'none';
    btn.classList.toggle('active', isVisible && tabId === dockTabState.activeTab);
    btn.setAttribute('aria-selected', isVisible && tabId === dockTabState.activeTab ? 'true' : 'false');
  });

  document.querySelectorAll('#rightMediaWorkspace .dock-pane').forEach((pane) => {
    const showPane = !dockTabState.isCollapsed && pane.dataset.dockPane === dockTabState.activeTab;
    pane.style.display = showPane ? 'flex' : 'none';
  });

  const mediaWorkspace = document.getElementById('rightMediaWorkspace');
  const hSplitter = document.getElementById('horizontalSplitter');
  const masterSection = document.querySelector('.master-deck-section');

  if (mediaWorkspace) {
    mediaWorkspace.classList.toggle('is-collapsed', dockTabState.isCollapsed);
  }
  if (hSplitter) {
    hSplitter.classList.toggle('is-dock-collapsed', dockTabState.isCollapsed);
  }

  // 全隱藏收合時釋放拖曳鎖定高度，讓上方雙監視器自動獲得最大空間；展開時無損還原
  if (dockTabState.isCollapsed && !wasCollapsed) {
    if (masterSection) {
      savedMasterSectionFlexBeforeCollapse = masterSection.style.flex || '';
      masterSection.style.flex = '1 1 auto';
    }
    if (mediaWorkspace) {
      savedMediaWorkspaceFlexBeforeCollapse = mediaWorkspace.style.flex || '';
      mediaWorkspace.style.flex = '';
    }
  } else if (!dockTabState.isCollapsed && wasCollapsed) {
    if (masterSection && savedMasterSectionFlexBeforeCollapse !== null) {
      masterSection.style.flex = savedMasterSectionFlexBeforeCollapse;
      savedMasterSectionFlexBeforeCollapse = null;
    }
    if (mediaWorkspace && savedMediaWorkspaceFlexBeforeCollapse !== null) {
      mediaWorkspace.style.flex = savedMediaWorkspaceFlexBeforeCollapse;
      savedMediaWorkspaceFlexBeforeCollapse = null;
    }
  }

  const addBtn = document.getElementById('btnDockTabAdd');
  if (addBtn) {
    addBtn.classList.toggle('is-restore-pill', dockTabState.isCollapsed);
    addBtn.textContent = dockTabState.isCollapsed ? '＋ 開啟分頁' : '＋';
    addBtn.title = dockTabState.isCollapsed
      ? '所有分頁已隱藏，點此按需重新開啟分頁'
      : (dockTabState.hiddenTabs.length > 0
        ? `按需開啟隱藏的分頁（尚有 ${dockTabState.hiddenTabs.length} 個）`
        : '管理分頁顯示設定');
  }

  if (currentState && !dockTabState.isCollapsed) {
    if (currentDockTab === 'library') renderLibraryDock(currentState);
    if (currentDockTab === 'ppt') renderPptDock(currentState);
    if (currentDockTab === 'notice') renderNoticeDock();
    if (currentDockTab === 'amrtf') renderAmrtfDock(currentState);
    if (currentDockTab === 'text') renderTextDock(currentState);
    if (currentDockTab === 'overlay') renderOverlayDock(currentState);
  }
  if (currentState) {
    renderOverlayMonitorCanvas('pvw', currentState);
    renderOverlayMonitorCanvas('pgm', currentState);
    syncMiniTransportPill(currentState);
    syncMasterTransportBar(currentState);
  }
}

export function switchDockTab(tabName) {
  const next = selectDockTab(dockTabState, tabName);
  savePersistedActiveDockTab(next.activeTab);
  applyDockTabState(next, { persist: true, broadcast: true });
}

export function hideDockTabById(tabId) {
  const next = hideDockTab(dockTabState, tabId);
  savePersistedActiveDockTab(next.activeTab);
  applyDockTabState(next, { persist: true, broadcast: true });
}

export function showDockTabById(tabId) {
  const next = showDockTab(dockTabState, tabId);
  savePersistedActiveDockTab(next.activeTab);
  applyDockTabState(next, { persist: true, broadcast: true });
}

function initDockTabsSystem() {
  let persisted = loadPersistedVisibleDockTabs();
  let persistedActive = loadPersistedActiveDockTab();
  try {
    const migrated = localStorage.getItem('stage_deck_library_tab_migrated_v1');
    if (!migrated) {
      localStorage.setItem('stage_deck_library_tab_migrated_v1', '1');
      if (Array.isArray(persisted) && persisted.length > 0 && !persisted.includes('library')) {
        persisted = ['library', ...persisted];
        persistedActive = 'library';
        savePersistedVisibleDockTabs(persisted);
        savePersistedActiveDockTab(persistedActive);
      }
    }
  } catch { }
  const initialState = createDockTabState(persisted, persistedActive);
  applyDockTabState(initialState, { persist: false, broadcast: false });
}

let cachedAmrtfMarkersKey = '';

// 原汁原味移植 amrtf-desk 雙向動態互斥約束引擎（單向觸發、徹底消滅雙向夾擊死鎖）
function updateAmrtfIntervalConstraints(changedTarget = 'init') {
  const selectStart = document.getElementById('amrtfIntervalStartSelect');
  const selectEnd = document.getElementById('amrtfIntervalEndSelect');
  if (!selectStart || !selectEnd) return;

  let s = parseFloat(selectStart.value) || 0;
  let e = parseFloat(selectEnd.value) || 0;

  if (changedTarget === 'start' || changedTarget === 'init') {
    let validEndFound = false;
    Array.from(selectEnd.options).forEach((opt) => {
      const val = parseFloat(opt.value) || 0;
      const shouldDisable = val <= s;
      opt.disabled = shouldDisable;
      if (!shouldDisable && val === e) {
        validEndFound = true;
      }
    });
    if (!validEndFound) {
      const nextValidOpt = Array.from(selectEnd.options).find((opt) => !opt.disabled);
      if (nextValidOpt) {
        selectEnd.value = nextValidOpt.value;
        e = parseFloat(nextValidOpt.value) || 0;
      }
    }
    const totalStarts = selectStart.options.length;
    Array.from(selectStart.options).forEach((opt, idx) => {
      opt.disabled = idx === totalStarts - 1 && totalStarts > 1;
    });
  } else if (changedTarget === 'end') {
    let validStartFound = false;
    Array.from(selectStart.options).forEach((opt) => {
      const val = parseFloat(opt.value) || 0;
      const shouldDisable = val >= e;
      opt.disabled = shouldDisable;
      if (!shouldDisable && val === s) {
        validStartFound = true;
      }
    });
    if (!validStartFound) {
      const validStarts = Array.from(selectStart.options).filter((opt) => !opt.disabled);
      if (validStarts.length > 0) {
        selectStart.value = validStarts[validStarts.length - 1].value;
      }
    }
  }
}

function getCurrentAmrtfSlotState(state) {
  if (currentAmrtfDockTarget === 'pvw') {
    return state?.amrtf?.pvw || state?.amrtf || state?.amrtfDefaultStyle || {};
  }
  return state?.amrtf?.pgm || state?.amrtf || state?.amrtfDefaultStyle || {};
}

async function syncAmrtfPageStatus(state) {
  const key = (state?.amrtfCuePool || []).map((c) => c.id).join('|');
  if (key === amrtfPageStatusKey) return;
  amrtfPageStatusKey = key;
  if (!key) return;
  try {
    const data = await (await fetch('/api/amrtf-cues/page-status')).json();
    if (!data.ok || key !== amrtfPageStatusKey) return;
    const missing = Object.keys(data.statuses).filter((id) => data.statuses[id] === 'missing');
    if (missing.length === amrtfMissingCueIds.size && missing.every((id) => amrtfMissingCueIds.has(id))) return;
    amrtfMissingCueIds.clear();
    missing.forEach((id) => amrtfMissingCueIds.add(id));
    renderScheduleQueue(currentState);
    renderAmrtfDock(currentState);
  } catch {
    amrtfPageStatusKey = ''; // 下次狀態更新再試
  }
}

function renderAmrtfDock(state) {
  // 自動分頁切換規則：
  // 1) CUT 或直接播出大慈恩上 PGM ➔ 自動切到淡紅 PGM 分頁
  // 2) 新講次送進預覽 (PVW) ➔ 自動切到淡綠 PVW 分頁
  const curIsPgmAmrtf = state?.outputMode === 'amrtf' && state?.activeMedia?.type === 'amrtf';
  const curPgmId = curIsPgmAmrtf ? (state.activeMedia?.id || null) : null;
  const curPvwId = state?.pvwMedia?.type === 'amrtf' ? (state.pvwMedia?.id || null) : null;

  if (curIsPgmAmrtf && (lastAmrtfOutputMode !== 'amrtf' || curPgmId !== lastAmrtfPgmCueId)) {
    currentAmrtfDockTarget = 'pgm';
  } else if (curPvwId && curPvwId !== lastAmrtfPvwCueId) {
    currentAmrtfDockTarget = 'pvw';
  }
  lastAmrtfOutputMode = state?.outputMode || null;
  lastAmrtfPgmCueId = curPgmId;
  lastAmrtfPvwCueId = curPvwId;

  const isPvwTab = currentAmrtfDockTarget === 'pvw';
  const amrtf = getCurrentAmrtfSlotState(state);
  const cues = state?.amrtfCuePool || [];

  const wsEl = document.getElementById('amrtfDockWorkspace');
  if (wsEl) {
    wsEl.classList.toggle('amrtf-dock-theme-pgm', !isPvwTab);
    wsEl.classList.toggle('amrtf-dock-theme-pvw', isPvwTab);
  }
  const btnSlotPgm = document.getElementById('btnAmrtfSlotPgm');
  const btnSlotPvw = document.getElementById('btnAmrtfSlotPvw');
  if (btnSlotPgm) {
    btnSlotPgm.classList.toggle('active', !isPvwTab);
    btnSlotPgm.setAttribute('aria-selected', !isPvwTab ? 'true' : 'false');
  }
  if (btnSlotPvw) {
    btnSlotPvw.classList.toggle('active', isPvwTab);
    btnSlotPvw.setAttribute('aria-selected', isPvwTab ? 'true' : 'false');
  }

  const badge = document.getElementById('amrtfDockStatusBadge');
  if (badge) {
    if (isPvwTab) {
      badge.textContent = amrtf.isLoading ? '⏳ 預載中' : (curPvwId ? (amrtf.isPlaying ? '🔇 靜音試播中' : '🟢 預覽就緒') : '🟢 預覽待命');
      badge.className = 'badge lamrim-mini-badge badge-pvw';
    } else if (curIsPgmAmrtf) {
      badge.textContent = amrtf.isLoading ? '⏳ 載入中' : (amrtf.isPlaying ? '🔴 播出中' : '⏸ 暫停待命');
      badge.className = 'badge lamrim-mini-badge badge-live';
    } else {
      badge.textContent = '🔴 PGM 待命';
      badge.className = 'badge lamrim-mini-badge';
    }
  }

  document.querySelectorAll('.btn-amrtf-theme').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.amrtfTheme === (amrtf.theme || 'dark'));
  });

  const scrollSel = document.getElementById('amrtfScrollModeSelect');
  if (scrollSel && document.activeElement !== scrollSel) {
    scrollSel.value = String(amrtf.scrollMode ?? 1);
  }
  const speechChk = document.getElementById('chkAmrtfSpeechMode');
  if (speechChk) {
    speechChk.checked = amrtf.speechMode !== false;
  }
  const rateSel = document.getElementById('amrtfRateSelect');
  if (rateSel && document.activeElement !== rateSel) {
    rateSel.value = String(amrtf.playbackRate || 1);
  }
  const videoBtn = document.getElementById('btnAmrtfToggleVideoFrame');
  if (videoBtn) {
    const isAudioOnlyCue = Boolean(amrtf.activeCueId && amrtf.engineType === 'audio');
    const showVid = Boolean(amrtf.showVideoFrame);
    if (isAudioOnlyCue) {
      videoBtn.textContent = '📖 純文字';
      videoBtn.disabled = true;
      videoBtn.style.opacity = '0.55';
      videoBtn.classList.remove('is-active-pill');
      videoBtn.title = '此系列為純音檔手抄稿（無影片），固定滿版全文字顯示';
    } else {
      videoBtn.disabled = false;
      videoBtn.style.opacity = '';
      videoBtn.textContent = showVid ? '🎬 全影像' : '📖 全文字';
      videoBtn.classList.toggle('is-active-pill', showVid);
      videoBtn.title = showVid
        ? '目前為「100% 滿版全影像」模式（點擊切換為 100% 滿版全文字）'
        : '目前為「100% 滿版全文字」模式（點擊切換為 100% 滿版全影像）';
    }
  }

  const playBtn = document.getElementById('btnAmrtfDockPlayPause');
  if (playBtn) {
    if (isPvwTab) {
      playBtn.textContent = amrtf.isPlaying ? '⏸ 暫停試播' : '🔇 靜音試播';
      playBtn.style.background = '#16a34a';
      playBtn.style.borderColor = '#16a34a';
    } else {
      playBtn.textContent = amrtf.isPlaying ? '⏸ 暫停' : '▶ 播放';
      playBtn.style.background = '#d97706';
      playBtn.style.borderColor = '#d97706';
    }
  }
  const timeEl = document.getElementById('amrtfDockTimeLabel');
  if (timeEl) {
    timeEl.textContent = `${amrtf.currentTimeStr || '00:00'} / ${amrtf.totalTimeStr || '00:00'}`;
  }
  const slider = document.getElementById('amrtfSeekSlider');
  if (slider && !slider.matches(':active')) {
    const dur = Number(amrtf.duration) || 0;
    const cur = Number(amrtf.currentTime) || 0;
    slider.max = dur > 0 ? String(Math.ceil(dur)) : '100';
    slider.value = dur > 0 ? String(Math.floor(cur)) : '0';
  }

  // 原汁原味移植 amrtf-desk 段落起訖下拉選單與區間按鈕狀態同步（支援 PGM / PVW 各自獨立快取）
  const selectStart = document.getElementById('amrtfIntervalStartSelect');
  const selectEnd = document.getElementById('amrtfIntervalEndSelect');
  const btnInterval = document.getElementById('btnAmrtfPlayInterval');
  if (selectStart && selectEnd) {
    const markers = Array.isArray(amrtf.markers) ? amrtf.markers : [];
    const markersKey = `${currentAmrtfDockTarget}:${amrtf.activeCueId || ''}:${JSON.stringify(markers)}`;
    if (markers.length > 0 && markersKey !== cachedAmrtfMarkersKey) {
      cachedAmrtfMarkersKey = markersKey;
      const curStartVal = selectStart.value;
      const curEndVal = selectEnd.value;

      selectStart.innerHTML = '';
      selectEnd.innerHTML = '';

      markers.forEach((m) => {
        const optStart = document.createElement('option');
        optStart.value = String(m.sec);
        optStart.textContent = m.label || `${m.sec}s`;
        selectStart.appendChild(optStart);

        const optEnd = document.createElement('option');
        optEnd.value = String(m.sec);
        optEnd.textContent = m.label || `${m.sec}s`;
        selectEnd.appendChild(optEnd);
      });

      const hasSavedRange = Boolean(amrtf.interval && (Number(amrtf.interval.start) > 0 || Number(amrtf.interval.end) > 0));
      const savedStart = hasSavedRange ? String(Number(amrtf.interval.start) || 0) : curStartVal;
      const savedEnd = hasSavedRange && Number(amrtf.interval.end) > 0 ? String(Number(amrtf.interval.end)) : curEndVal;

      if (savedStart && Array.from(selectStart.options).some((o) => o.value === savedStart)) {
        selectStart.value = savedStart;
      } else {
        selectStart.value = String(markers[0].sec);
      }

      if (savedEnd && Array.from(selectEnd.options).some((o) => o.value === savedEnd)) {
        selectEnd.value = savedEnd;
      } else {
        const defaultEndIdx = Math.min(markers.length - 1, 1);
        selectEnd.value = String(markers[defaultEndIdx].sec);
      }
      updateAmrtfIntervalConstraints('init');
    } else if (markers.length > 0 && amrtf.interval && (Number(amrtf.interval.start) > 0 || Number(amrtf.interval.end) > 0)) {
      if (document.activeElement !== selectStart && document.activeElement !== selectEnd) {
        const sStr = String(Number(amrtf.interval.start) || 0);
        const eStr = String(Number(amrtf.interval.end) || 0);
        if (Array.from(selectStart.options).some((o) => o.value === sStr) && selectStart.value !== sStr) {
          selectStart.value = sStr;
        }
        if (Number(amrtf.interval.end) > 0 && Array.from(selectEnd.options).some((o) => o.value === eStr) && selectEnd.value !== eStr) {
          selectEnd.value = eStr;
        }
        updateAmrtfIntervalConstraints('init');
      }
    } else if (markers.length === 0 && cachedAmrtfMarkersKey !== `${currentAmrtfDockTarget}:empty`) {
      cachedAmrtfMarkersKey = `${currentAmrtfDockTarget}:empty`;
      selectStart.innerHTML = '<option value="0">00:00 (起點)</option>';
      selectEnd.innerHTML = '<option value="0">--:-- (終點)</option>';
    }
  }
  if (btnInterval) {
    const isIntervalActive = Boolean(amrtf.interval && amrtf.interval.enabled);
    btnInterval.textContent = isIntervalActive ? '⏹ 解除區間' : (isPvwTab ? '🔇 區間試播' : '🔁 區間播放');
    btnInterval.className = isIntervalActive
      ? 'btn btn-sm is-pgm-solid'
      : (isPvwTab ? 'btn btn-sm is-pvw-solid' : 'btn btn-sm');
  }

  const listEl = document.getElementById('amrtfCueList');
  if (!listEl) return;
  if (cues.length === 0) {
    listEl.innerHTML = '<div style="font-size:12px; color:#52525b; padding:10px; text-align:center;">尚無大慈恩講次卡片，請由左側選擇系列並輸入講次加入</div>';
    return;
  }
  listEl.innerHTML = '';
  cues.forEach((cue) => {
    const isPgm = state?.outputMode === 'amrtf' && state?.activeMedia?.id === cue.id;
    const isPvw = !isPgm && state?.pvwMedia?.type === 'amrtf' && state?.pvwMedia?.id === cue.id;
    const isYt = cue.engineType === 'youtube';
    const isMissing = amrtfMissingCueIds.has(cue.id);
    const card = document.createElement('div');
    card.className = `lamrim-cue-card ${isPgm ? 'is-pgm' : isPvw ? 'is-pvw' : ''} ${isMissing ? 'is-missing' : ''}`;
    card.innerHTML = `
      <div class="lamrim-cue-info">
        <div class="lamrim-cue-title" title="${(cue.title || '').replace(/"/g, '&quot;')}">
          <span class="badge" style="font-size:10px; margin-right:4px;">${isYt ? '影音' : '音檔'}</span>${cue.title}
        </div>
        <div class="lamrim-cue-meta">${isMissing ? AMRTF_MISSING_TAG : ''}${cue.seriesLabel || '大慈恩'}</div>
      </div>
      <div class="lamrim-cue-btns">
        <button type="button" class="btn-outline btn-sm btn-amrtf-card-lib" title="連同外觀與起訖區間存入『🗂️ 常用素材池』">⭐</button>
        <button type="button" class="btn-outline btn-sm is-pvw-accent btn-amrtf-card-pvw">預監</button>
        <button type="button" class="btn btn-sm is-pgm-solid btn-amrtf-card-pgm">播出</button>
        <button type="button" class="btn-outline btn-sm btn-delete-asset-perm btn-amrtf-card-del" title="永久刪除此講次卡片">🗑️</button>
      </div>
    `;
    card.querySelector('.btn-amrtf-card-lib')?.addEventListener('click', () => importDeckItemToLibrary({ type: 'amrtf', id: cue.id }));
    card.querySelector('.btn-amrtf-card-pvw')?.addEventListener('click', () => dispatchAction('LOAD_AMRTF_PVW', { cueId: cue.id }));
    card.querySelector('.btn-amrtf-card-pgm')?.addEventListener('click', () => dispatchAction('PLAY_AMRTF_PGM', { cueId: cue.id }));
    card.querySelector('.btn-amrtf-card-del')?.addEventListener('click', () => deleteAmrtfCueById(cue.id, cue.title));
    listEl.appendChild(card);
  });
}

function getActivePptForDock(state) {
  return resolveActivePptForDock(state, currentPptDockTargetSlot);
}

function renderPptDock(state) {
  const stripEl = document.getElementById('pptSlideThumbStrip');
  const deckNameEl = document.getElementById('pptDockActiveDeckName');
  const btnTargetPvw = document.getElementById('btnPptDockTargetPvw');
  const btnTargetPgm = document.getElementById('btnPptDockTargetPgm');
  if (!stripEl || !deckNameEl) return;

  const { slot, slotState, deck, slides, currentSlide: curSlide, totalSlides } = getActivePptForDock(state);
  if (btnTargetPvw) btnTargetPvw.classList.toggle('active', slot === 'pvw');
  if (btnTargetPgm) btnTargetPgm.classList.toggle('active', slot === 'pgm');

  if (!deck || !slotState) {
    deckNameEl.textContent = '尚未載入文件（請從流程隊列或素材池將文件送預覽／播出）';
    stripEl.innerHTML = `<div class="ppt-thumb-empty">請先將任一份 PPT / PDF / Word 送至預覽 (PVW) 或播出 (PGM)，此處即顯示全頁縮圖供一鍵跳頁</div>`;
    return;
  }

  const isDocDeck = isDocType(deck.type);
  const btnNativeEdit = document.getElementById('btnOpenPptNativeEdit');
  const btnReadText = document.getElementById('btnReadSlideText');
  const shapeSelEl = document.getElementById('pptShapeSelect');
  const quickInputEl = document.getElementById('pptQuickTextInput');
  const btnSaveTextEl = document.getElementById('btnSaveSlideText');
  const quickLabelEl = document.getElementById('pptQuickEditLabel');
  if (btnNativeEdit) btnNativeEdit.disabled = isDocDeck;
  if (btnReadText) btnReadText.disabled = isDocDeck;
  if (shapeSelEl) shapeSelEl.disabled = isDocDeck;
  if (quickInputEl) {
    quickInputEl.disabled = isDocDeck;
    if (isDocDeck) quickInputEl.value = '';
  }
  if (btnSaveTextEl) btnSaveTextEl.disabled = isDocDeck;
  if (quickLabelEl && isDocDeck) {
    quickLabelEl.textContent = '📄 PDF / Word 純播放模式（無框內改字）';
  } else if (quickLabelEl && !currentEditingDeckId) {
    quickLabelEl.textContent = '📝 本頁文字即時修改';
  }

  // 若切換了不同簡報，清除舊簡報殘留的文字編輯鎖定，避免誤寫回其他簡報
  if (currentEditingDeckId && currentEditingDeckId !== deck.id) {
    currentEditingDeckId = null;
    currentPptSlideTextShapes = [];
    const labelEl = document.getElementById('pptQuickEditLabel');
    const inputEl = document.getElementById('pptQuickTextInput');
    if (labelEl) labelEl.textContent = '📝 本頁文字即時修改';
    if (inputEl) inputEl.value = '';
  }

  deckNameEl.textContent = `[${slot === 'pgm' ? '播出 PGM' : '預覽 PVW'}] ${deck.title || deck.fileName} (第 ${curSlide}/${totalSlides} 頁)`;

  stripEl.innerHTML = '';

  slides.forEach((sl) => {
    const sNum = sl.index;
    const item = document.createElement('div');
    item.className = `ppt-thumb-item ${sNum === curSlide ? 'active' : ''}`;
    item.dataset.slide = String(sNum);
    item.dataset.slot = slot;
    item.dataset.deckId = deck.id;
    item.title = `點擊直接跳至第 ${sNum} 頁`;
    const bust = previewCacheBust ? `?t=${previewCacheBust}` : '';
    item.innerHTML = `
      <img src="${sl.previewUrl}${bust}" alt="Slide ${sNum}" loading="lazy" />
      <span class="ppt-thumb-num">${sNum}</span>
    `;
    stripEl.appendChild(item);
  });

  // 當前選中頁平滑捲動至視野中 (滿了垂直拉時自動追蹤播放頁)
  const activeThumb = stripEl.querySelector('.ppt-thumb-item.active');
  if (activeThumb && stripEl.dataset.lastActiveSlide !== String(curSlide)) {
    stripEl.dataset.lastActiveSlide = String(curSlide);
    setTimeout(() => {
      activeThumb.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }, 40);
  }
}

let currentEditingDeckId = null;
let currentEditingSlideNum = 1;

async function fetchSlideTextForDock(deckId, slideNum) {
  if (!deckId) return;
  const selectEl = document.getElementById('pptShapeSelect');
  const inputEl = document.getElementById('pptQuickTextInput');
  const labelEl = document.getElementById('pptQuickEditLabel');
  if (!selectEl || !inputEl) return;

  currentEditingDeckId = deckId;
  currentEditingSlideNum = slideNum;

  const isPgm = currentState?.pgm?.deckId === deckId;
  const slotBadge = isPgm ? '🔴 PGM' : '🟢 PVW';

  try {
    const res = await fetch('/api/ppt-slide-text', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ deckId, slide: slideNum })
    });
    const data = await res.json();
    currentPptSlideTextShapes = (data && Array.isArray(data.items)) ? data.items : [];
    selectEl.innerHTML = '';

    if (currentPptSlideTextShapes.length === 0) {
      const opt = document.createElement('option');
      opt.value = '1';
      opt.textContent = `第 ${slideNum} 頁無可編輯文字框`;
      selectEl.appendChild(opt);
      inputEl.value = '';
      if (labelEl) labelEl.textContent = `📝 [${slotBadge}] 第 ${slideNum} 頁無文字框`;
      return;
    }

    currentPptSlideTextShapes.forEach((sh, i) => {
      const opt = document.createElement('option');
      opt.value = String(sh.shapeIndex);
      const preview = String(sh.text || '').replace(/\s+/g, ' ').slice(0, 18);
      opt.textContent = `文字框 #${i + 1}: ${preview || '(空白)'}`;
      selectEl.appendChild(opt);
    });
    inputEl.value = currentPptSlideTextShapes[0].text || '';
    if (labelEl) labelEl.textContent = `📝 [${slotBadge}] 第 ${slideNum} 頁文字 (${currentPptSlideTextShapes.length} 處)`;
  } catch (err) {
    console.warn('[StageDeck] 讀取投影片文字失敗:', err);
    if (labelEl) labelEl.textContent = `📝 [${slotBadge}] 第 ${slideNum} 頁讀取失敗`;
  }
}

function renderNoticeDock() {
  const lbl = document.getElementById('removedFlowCountLabel');
  if (lbl) {
    const removed = getRemovedFlowKeys();
    lbl.textContent = `已隱藏流程: ${removed.length} 項`;
  }
}

function syncMiniTransportPill(state) {
  const pill = document.getElementById('dockMiniTransportPill');
  const label = document.getElementById('dockMiniTransportLabel');
  const btn = document.getElementById('btnDockMiniToggle');
  if (!pill || !label || !btn || !state) return;

  const bgPlayer = document.getElementById('bgAudioPlayer');
  const isBgAudioPlaying = Boolean(currentPurePlayingAudio && bgPlayer && !bgPlayer.paused);
  const isPgmMedia = Boolean(state.activeVideo || (state.activeMedia && (state.activeMedia.type === 'video' || state.activeMedia.type === 'audio')));
  const isPvwMedia = Boolean(state.pvwVideo || (state.pvwMedia && (state.pvwMedia.type === 'video' || state.pvwMedia.type === 'audio')));

  if (currentDockTab === 'player' || (!isBgAudioPlaying && !isPgmMedia && !isPvwMedia)) {
    pill.style.display = 'none';
    return;
  }

  pill.style.display = 'inline-flex';
  if (isBgAudioPlaying) {
    label.textContent = `🎵 背景音: ${currentPurePlayingAudio.title || currentPurePlayingAudio.fileName}`;
    btn.textContent = '⏸ 暫停';
  } else if (isPgmMedia) {
    const m = state.activeVideo || state.activeMedia;
    const isPaused = Boolean(m?.isPaused);
    label.textContent = `${isPaused ? '⏸ PGM 暫停' : '🔴 PGM 播出'}: ${m.title || m.fileName}`;
    btn.textContent = isPaused ? '▶ 繼續' : '⏸ 暫停';
  } else if (isPvwMedia) {
    const m = state.pvwVideo || state.pvwMedia;
    const pvwEl = document.getElementById('pvwVideoPlayer');
    const playing = Boolean(pvwEl && !pvwEl.paused);
    label.textContent = `🟢 PVW 預覽: ${m.title || m.fileName}`;
    btn.textContent = playing ? '⏸ 暫停' : '▶ 試播';
  }
}

function syncMediaDock(state) {
  const deskVideoEl = document.getElementById('deskVideoMasterPlayer');
  const deskAudioVisual = document.getElementById('deskAudioMasterVisual');
  const deskTitleEl = document.getElementById('deskMasterVideoTitle');
  const deskStatusEl = document.getElementById('deskMasterVideoStatusBadge');

  if (!deskTitleEl || !deskStatusEl) return;

  // 判定優先級：播出中 (PGM) 影音 ➔ 預覽中 (PVW) 影音 ➔ 使用者當前選取之影音
  let targetMedia = null;
  let statusText = '待命中';
  let statusCls = 'badge';

  if (state.activeVideo) {
    targetMedia = { ...state.activeVideo, type: 'video' };
    const isPaused = Boolean(state.activeVideo.isPaused);
    statusText = isPaused ? '⏸ PGM 停格' : 'PGM 播出中';
    statusCls = 'badge badge-live';
  } else if (state.activeMedia && (state.activeMedia.type === 'video' || state.activeMedia.type === 'audio')) {
    targetMedia = state.activeMedia;
    const isPaused = Boolean(state.activeMedia.isPaused);
    statusText = isPaused ? '⏸ PGM 停格' : 'PGM 播出中';
    statusCls = 'badge badge-live';
  } else if (state.pvwVideo) {
    targetMedia = { ...state.pvwVideo, type: 'video' };
    statusText = 'PVW 預監';
    statusCls = 'badge badge-pvw';
  } else if (state.pvwMedia && (state.pvwMedia.type === 'video' || state.pvwMedia.type === 'audio')) {
    targetMedia = state.pvwMedia;
    statusText = 'PVW 預監';
    statusCls = 'badge badge-pvw';
  } else if (selectedVideoItem) {
    targetMedia = selectedVideoItem;
    const isPurePlayingThis = currentPurePlayingAudio && currentPurePlayingAudio.id === targetMedia.id && !document.getElementById('bgAudioPlayer')?.paused;
    if (isPurePlayingThis) {
      statusText = '🎵 背景放音';
      statusCls = 'badge badge-video';
    } else {
      statusText = '已選取';
      statusCls = 'badge';
    }
  }

  if (targetMedia) {
    selectedVideoItem = targetMedia;
    deskTitleEl.textContent = `${targetMedia.type === 'audio' ? '🎵 ' : '🎬 '}${targetMedia.title || targetMedia.fileName}`;
    deskStatusEl.textContent = statusText;
    deskStatusEl.className = statusCls;
    deskStatusEl.style.background = '';

    const url = targetMedia.url || (targetMedia.type === 'audio' ? `/audios/${encodeURIComponent(targetMedia.fileName)}` : `/videos/${encodeURIComponent(targetMedia.fileName)}`);
    const sep = url.includes('?') ? '&' : '?';
    const dockScopedUrl = `${url}${sep}slot=dock`;
    if (deskVideoEl && deskVideoEl.dataset.rawUrl !== url) {
      deskVideoEl.dataset.rawUrl = url;
      deskVideoEl.src = dockScopedUrl;
    }

    const bgPlayer = document.getElementById('bgAudioPlayer');
    if (targetMedia.type === 'audio' && bgPlayer) {
      if (bgPlayer.getAttribute('src') !== url && bgPlayer.src !== window.location.origin + url) {
        bgPlayer.src = url;
        bgPlayer.preload = 'metadata';
      }
    }

    if (targetMedia.type === 'audio') {
      if (deskVideoEl) deskVideoEl.style.display = 'none';
      if (deskAudioVisual) deskAudioVisual.style.display = 'flex';
    } else {
      if (deskVideoEl) deskVideoEl.style.display = 'block';
      if (deskAudioVisual) deskAudioVisual.style.display = 'none';
    }
  }

  const btnPurePlay = document.getElementById('btnDeskMasterPurePlay');
  if (btnPurePlay) {
    if (targetMedia && targetMedia.type === 'audio') {
      btnPurePlay.style.display = 'inline-flex';
      const isPurePlayingThis = currentPurePlayingAudio && currentPurePlayingAudio.id === targetMedia.id && !document.getElementById('bgAudioPlayer')?.paused;
      btnPurePlay.textContent = isPurePlayingThis ? '⏸ 停止純播放' : '🔊 純播放';
      btnPurePlay.style.background = isPurePlayingThis ? '#ef4444' : '#8b5cf6';
    } else {
      btnPurePlay.style.display = 'none';
    }
  }

  // 長官鐵律：若當前素材正在 PVW 預覽，播控艙進度條與 Preview 預覽進度條保持一致狀態
  const isPvwTarget = (state.pvwVideo && targetMedia && state.pvwVideo.id === targetMedia.id) ||
    (state.pvwMedia && targetMedia && state.pvwMedia.id === targetMedia.id);
  if (isPvwTarget) {
    const pvwVideoEl = document.getElementById('pvwVideoPlayer');
    const pvwSeekSlider = document.getElementById('pvwVideoSeekSlider');
    const deskSeek = document.getElementById('deskMasterVideoSeek');
    const deskTimeDisp = document.getElementById('deskMasterVideoTimeDisplay');
    const btnDeskPlay = document.getElementById('btnDeskMasterPlay');
    if (pvwSeekSlider && deskSeek && !deskSeek.matches(':active')) {
      deskSeek.value = pvwSeekSlider.value;
    }
    if (pvwVideoEl) {
      const cur = pvwVideoEl.currentTime || 0;
      const dur = pvwVideoEl.duration || 1;
      if (deskTimeDisp) deskTimeDisp.textContent = `${formatTime(cur)} / ${formatTime(dur)}`;
      if (btnDeskPlay) {
        btnDeskPlay.textContent = !pvwVideoEl.paused ? '⏸ 暫停' : '▶ 試播';
      }
    }
  }

  // 長官最新鐵律：若當前素材正在 PGM 播出，播控艙進度條與按鈕直接反映 PGM 狀態 (原地暫停/繼續，絕不退回主視覺)
  const isPgmTarget = (state.activeVideo && targetMedia && state.activeVideo.id === targetMedia.id) ||
    (state.activeMedia && targetMedia && state.activeMedia.id === targetMedia.id);
  if (isPgmTarget) {
    const pgmVideoEl = document.getElementById('pgmVideoPlayer');
    const deskSeek = document.getElementById('deskMasterVideoSeek');
    const deskTimeDisp = document.getElementById('deskMasterVideoTimeDisplay');
    const btnDeskPlay = document.getElementById('btnDeskMasterPlay');
    const isPaused = Boolean(state.activeVideo?.isPaused || state.activeMedia?.isPaused);

    if (btnDeskPlay) {
      btnDeskPlay.textContent = isPaused ? '▶ 繼續播放 (PGM)' : '⏸ 原地暫停 (PGM)';
    }
    if (pgmVideoEl) {
      const cur = pgmVideoEl.currentTime || (state.activeVideo?.currentTime || 0);
      const dur = pgmVideoEl.duration || 1;
      if (deskTimeDisp) deskTimeDisp.textContent = `${formatTime(cur)} / ${formatTime(dur)}`;
      if (deskSeek && !deskSeek.matches(':active') && !isDraggingDeskSeek) {
        deskSeek.value = (cur / dur) * 100;
      }
    }
  }
}

const STORAGE_KEY_SPLIT_LEFT_PCT = 'stage_deck_v11_left_pct';
const STORAGE_KEY_SPLIT_MASTER_PCT = 'stage_deck_v11_master_pct';
const DEFAULT_LEFT_FLOW_PCT = 25;
const DEFAULT_MASTER_HEIGHT_PCT = 51;

function getLayoutMetricsSnapshot() {
  const winW = Math.max(1, window.innerWidth || 1);
  const winH = Math.max(1, window.innerHeight || 1);
  const leftRect = document.getElementById('leftFlowColumn')?.getBoundingClientRect();
  const rightRect = document.getElementById('rightControlColumn')?.getBoundingClientRect();
  const masterRect = document.querySelector('.master-deck-section')?.getBoundingClientRect();
  const dockRect = document.getElementById('rightMediaWorkspace')?.getBoundingClientRect();
  const rightH = Math.max(1, rightRect?.height || winH);
  return {
    viewport: `${winW}x${winH}`,
    uiScale: Number(localStorage.getItem(STORAGE_KEY_UI_SCALE) || 1),
    leftFlowPct: leftRect ? Math.round((leftRect.width / winW) * 1000) / 10 : DEFAULT_LEFT_FLOW_PCT,
    masterHeightPct: masterRect ? Math.round((masterRect.height / rightH) * 1000) / 10 : DEFAULT_MASTER_HEIGHT_PCT,
    dockHeightPct: dockRect ? Math.round((dockRect.height / rightH) * 1000) / 10 : 44,
    isDockCollapsed: Boolean(document.getElementById('rightMediaWorkspace')?.classList.contains('is-collapsed'))
  };
}

function emitClientDiagnosticEvent(event, detail = {}, level = 'info') {
  try {
    fetch('/api/diagnostics/client-log', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ category: 'client', event, detail, level }),
      keepalive: true
    }).catch(() => { });
  } catch { }
}
// 📦 黑盒子前端：一個動作一行；不記滑鼠軌跡、不記打字內容
function initBlackboxRecorder() {
  const OWN_UI = '#btnCaptureDiagnostics, #btnBlackboxPause, #diagPopover';
  const INTERACTIVE = 'button, select, input, textarea, a, li, label, [data-id], [data-action], [role="button"]';
  const isTyping = (el) => Boolean(el?.isContentEditable)
    || el?.tagName === 'TEXTAREA'
    || (el?.tagName === 'INPUT' && !['button', 'checkbox', 'radio', 'range', 'file', 'submit'].includes(el.type));
  const describe = (el) => {
    const hideText = isTyping(el) || el.tagName === 'SELECT' || el.tagName === 'INPUT'
      || (!el.matches(INTERACTIVE) && el.childElementCount > 0);
    return {
      id: el.id || el.closest('[id]')?.id || '',
      tag: el.tagName.toLowerCase(),
      text: hideText ? '' : String(el.textContent || el.title || '').replace(/\s+/g, ' ').trim().slice(0, 40)
    };
  };
  const log = (event, detail, level = 'info') => emitClientDiagnosticEvent(event, detail, level);
  const watch = (type, handler) => document.addEventListener(type, (ev) => {
    const el = ev.target;
    if (!ev.isTrusted || !(el instanceof Element) || el.closest(OWN_UI)) return;
    handler(el, ev);
  }, { capture: true, passive: true });

  watch('click', (el) => log('UI_CLICK', describe(el.closest(INTERACTIVE) || el)));
  watch('change', (el) => {
    let value = '（已輸入）';
    if (el.tagName === 'SELECT') value = el.selectedOptions?.[0]?.textContent?.trim() || el.value;
    else if (el.type === 'checkbox' || el.type === 'radio') value = el.checked;
    else if (el.type === 'range') value = el.value;
    else if (el.type === 'file') value = Array.from(el.files || [], (f) => f.name).join(', ');
    log('UI_CHANGE', { id: el.id || '', value });
  });
  watch('keydown', (el, ev) => {
    if (ev.repeat || ['Control', 'Shift', 'Alt', 'Meta'].includes(ev.key)) return;
    if (isTyping(el) && ev.key !== 'Enter' && ev.key !== 'Escape') return;
    const mods = [ev.ctrlKey && 'Ctrl', ev.altKey && 'Alt', ev.shiftKey && 'Shift', ev.metaKey && 'Win'];
    log('UI_KEY', { key: [...mods.filter(Boolean), ev.key === ' ' ? 'Space' : ev.key].join('+'), id: el.id || '' });
  });
  let lastWheelMs = 0;
  watch('wheel', (el, ev) => {
    if (Date.now() - lastWheelMs < 1000) return;
    lastWheelMs = Date.now();
    log('UI_WHEEL', { ...describe(el.closest(INTERACTIVE) || el), dir: ev.deltaY < 0 ? 'up' : 'down' });
  });
  watch('dragstart', (el) => log('UI_DRAG', describe(el.closest(INTERACTIVE) || el)));
  watch('drop', (el) => log('UI_DROP', describe(el.closest(INTERACTIVE) || el)));

  window.addEventListener('error', (ev) => {
    log('WINDOW_ERROR', {
      message: ev?.message || 'Unknown error',
      source: ev?.filename || '',
      line: ev?.lineno || 0
    }, 'error');
  });
  window.addEventListener('unhandledrejection', (ev) => {
    const reason = ev?.reason;
    log('UNHANDLED_REJECTION', {
      message: reason instanceof Error ? reason.message : String(reason || 'Unknown rejection')
    }, 'error');
  });

  const btnPack = document.getElementById('btnCaptureDiagnostics');
  const btnPause = document.getElementById('btnBlackboxPause');
  if (!btnPack || !btnPause) return;
  const PACK_LABEL = btnPack.textContent;
  const postJson = async (url, body = {}) => {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });
    return res.json();
  };

  const showPaused = (paused) => {
    btnPause.dataset.paused = paused ? '1' : '';
    btnPause.classList.toggle('is-paused', paused);
    btnPause.textContent = paused ? '▶ 已暫停' : '⏸';
    btnPause.title = paused
      ? '黑盒子畫面錄製已暫停（文字紀錄仍持續），點一下恢復'
      : '暫停黑盒子畫面錄製（記憶體不足時使用）';
  };
  fetch('/api/diagnostics/blackbox')
    .then((r) => r.json())
    .then((st) => showPaused(Boolean(st.paused)))
    .catch(() => { });
  btnPause.addEventListener('click', async () => {
    btnPause.disabled = true;
    try {
      const st = await postJson('/api/diagnostics/blackbox', { paused: !btnPause.dataset.paused });
      showPaused(Boolean(st.paused));
    } catch { } finally {
      btnPause.disabled = false;
    }
  });

  const openPopover = (packId) => {
    document.getElementById('diagPopover')?.remove();
    const box = document.createElement('div');
    box.id = 'diagPopover';
    box.className = 'diag-popover';
    box.innerHTML = `
      <div class="diag-popover-title"></div>
      <input type="text" maxlength="1000" placeholder="一句話描述剛剛的問題（可不填）">
      <div class="diag-popover-actions">
        <button type="button" class="btn-outline btn-sm" data-diag="open">打開位置</button>
        <button type="button" class="btn-outline btn-sm" data-diag="save">完成</button>
      </div>`;
    box.querySelector('.diag-popover-title').textContent = `✅ 已打包 ${packId}`;
    const input = box.querySelector('input');
    const finish = async () => {
      const note = input.value.trim();
      if (note) {
        const res = await postJson('/api/diagnostics/pack/note', { id: packId, note }).catch(() => null);
        if (!res?.ok) {
          box.querySelector('.diag-popover-title').textContent = '❌ 描述未存入，請再按一次';
          return;
        }
      }
      box.remove();
    };
    box.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') finish();
      if (e.key === 'Escape') box.remove();
    });
    box.querySelector('[data-diag="open"]').addEventListener('click', () => {
      postJson('/api/diagnostics/pack/open', { id: packId }).catch(() => { });
    });
    box.querySelector('[data-diag="save"]').addEventListener('click', finish);
    document.body.appendChild(box);
  };

  btnPack.addEventListener('click', async () => {
    btnPack.disabled = true;
    let left = 5;
    btnPack.textContent = `打包中 ${left}…`;
    const timer = setInterval(() => {
      left -= 1;
      btnPack.textContent = left > 0 ? `打包中 ${left}…` : '打包中…';
    }, 1000);
    let data = null;
    try {
      log('LAYOUT_SNAPSHOT', getLayoutMetricsSnapshot());
      data = await postJson('/api/diagnostics/pack');
    } catch { }
    clearInterval(timer);
    btnPack.disabled = false;
    if (data?.ok) {
      btnPack.textContent = PACK_LABEL;
      openPopover(data.id);
    } else {
      btnPack.textContent = '❌ 打包失敗';
      setTimeout(() => { btnPack.textContent = PACK_LABEL; }, 3000);
    }
  });
}

const STORAGE_KEY_UI_SCALE = 'stage_deck_ui_scale';
const ALLOWED_UI_SCALES = [0.8, 0.9, 1, 1.1];

export function applyUiScale(rawScale) {
  const num = Number(rawScale);
  const scale = ALLOWED_UI_SCALES.includes(num) ? num : 1;
  document.documentElement.style.setProperty('--font-scale', String(scale));
  document.documentElement.style.setProperty('--ui-scale', String(scale));
  try {
    localStorage.setItem(STORAGE_KEY_UI_SCALE, String(scale));
  } catch (e) { }

  const readoutPill = document.getElementById('uiScaleReadoutPill');
  if (readoutPill) {
    readoutPill.textContent = `${Math.round(scale * 100)}%`;
  }

  const scaleBtns = document.querySelectorAll('#uiScaleControl .btn-scale-opt');
  scaleBtns.forEach((btn) => {
    const btnScale = Number(btn.dataset.scale);
    if (Math.abs(btnScale - scale) < 0.01) {
      btn.classList.add('active');
    } else {
      btn.classList.remove('active');
    }
  });
  return scale;
}

function bindEvents() {
  // 介面縮放比例 (80% / 90% / 100% / 110%) 初始化與切換綁定
  let initialScale = 1;
  try {
    const saved = localStorage.getItem(STORAGE_KEY_UI_SCALE);
    if (saved && ALLOWED_UI_SCALES.includes(Number(saved))) {
      initialScale = Number(saved);
    }
  } catch (e) { }
  applyUiScale(initialScale);

  // 頂部非阻斷「⚙️ 顯示與主視覺」與「🩺 系統資源健檢」Popover 收納切換
  const btnDisplayToggle = document.getElementById('btnDisplaySettingsToggle');
  const displayPopover = document.getElementById('displaySettingsPopover');
  const displayWrap = document.getElementById('displaySettingsWrap');
  const healthPopoverEl = document.getElementById('systemHealthPopover');
  const btnHealthToggleEl = document.getElementById('btnSystemHealthPill');
  if (btnDisplayToggle && displayPopover && displayWrap) {
    btnDisplayToggle.addEventListener('click', (e) => {
      e.stopPropagation();
      const isOpen = displayPopover.style.display !== 'none';
      displayPopover.style.display = isOpen ? 'none' : 'flex';
      btnDisplayToggle.setAttribute('aria-expanded', String(!isOpen));
      if (!isOpen && healthPopoverEl && btnHealthToggleEl) {
        healthPopoverEl.style.display = 'none';
        btnHealthToggleEl.setAttribute('aria-expanded', 'false');
      }
    });
    document.addEventListener('click', (e) => {
      if (displayPopover.style.display !== 'none' && !displayWrap.contains(e.target)) {
        displayPopover.style.display = 'none';
        btnDisplayToggle.setAttribute('aria-expanded', 'false');
      }
    });
  }

  // 左欄底部常駐拖放框點擊挑選檔案
  document.getElementById('flowBottomDropHint')?.addEventListener('click', () => {
    document.getElementById('mediaDropFileInput')?.click();
  });

  // 全寬度單一權威主控運輸列 (Master Transport Bar) 事件綁定
  const masterSlider = document.getElementById('masterTimelineSlider');
  if (masterSlider) {
    const startMasterDrag = () => { isDraggingMasterTimeline = true; };
    const endMasterDrag = () => { isDraggingMasterTimeline = false; };
    masterSlider.addEventListener('pointerdown', startMasterDrag);
    masterSlider.addEventListener('pointerup', endMasterDrag);
    masterSlider.addEventListener('mousedown', startMasterDrag);
    masterSlider.addEventListener('mouseup', endMasterDrag);
    masterSlider.addEventListener('input', () => {
      const ctx = resolveMasterTransportContext(currentState);
      if (ctx.kind === 'amrtf') {
        const curEl = document.getElementById('masterCurTime');
        if (curEl) curEl.textContent = formatTime(Number(masterSlider.value) || 0);
      } else {
        const deskSeek = document.getElementById('deskMasterVideoSeek');
        if (deskSeek) {
          deskSeek.value = masterSlider.value;
          deskSeek.dispatchEvent(new Event('input'));
        }
      }
    });
    masterSlider.addEventListener('change', () => {
      isDraggingMasterTimeline = false;
      const ctx = resolveMasterTransportContext(currentState);
      if (ctx.kind === 'amrtf') {
        sendAmrtfCommand('seek', { seconds: Number(masterSlider.value) || 0 }, ctx.slot);
      } else {
        const deskSeek = document.getElementById('deskMasterVideoSeek');
        if (deskSeek) {
          deskSeek.value = masterSlider.value;
          deskSeek.dispatchEvent(new Event('change'));
        }
      }
    });
  }

  document.getElementById('masterTimelineWrap')?.addEventListener('wheel', (e) => {
    e.preventDefault();
    const step = e.deltaY < 0 ? 5 : -5;
    document.getElementById(step > 0 ? 'btnMasterForward' : 'btnMasterRewind')?.click();
  }, { passive: false });

  document.getElementById('btnMasterPlayToggle')?.addEventListener('click', () => {
    const ctx = resolveMasterTransportContext(currentState);
    if (ctx.kind === 'amrtf') {
      sendAmrtfCommand('toggle_play', {}, ctx.slot);
    } else if (ctx.kind === 'web') {
      sendWebStageControl('toggle');
    } else if (ctx.kind === 'pure-audio' && currentPurePlayingAudio) {
      togglePurePlayAudio(currentPurePlayingAudio);
    } else {
      document.getElementById('btnDeskMasterPlay')?.click();
    }
  });

  const stepMasterMedia = (deltaSec) => {
    const ctx = resolveMasterTransportContext(currentState);
    if (ctx.kind === 'amrtf') {
      sendAmrtfCommand(deltaSec < 0 ? 'rewind_5s' : 'forward_5s', {}, ctx.slot);
      return;
    }
    if (ctx.kind === 'web') {
      sendWebStageControl(deltaSec < 0 ? 'rewind' : 'forward', Math.abs(deltaSec));
      return;
    }
    let mediaEl = document.getElementById('deskVideoMasterPlayer');
    if (ctx.kind === 'video-pgm' || ctx.kind === 'audio-pgm') mediaEl = document.getElementById('pgmVideoPlayer');
    else if (ctx.kind === 'pure-audio') mediaEl = document.getElementById('bgAudioPlayer');
    else if (ctx.kind === 'media-pvw') mediaEl = document.getElementById('pvwVideoPlayer');
    if (mediaEl && Number.isFinite(mediaEl.duration) && mediaEl.duration > 0) {
      const nextTime = Math.max(0, Math.min(mediaEl.duration, (mediaEl.currentTime || 0) + deltaSec));
      const pct = (nextTime / mediaEl.duration) * 100;
      const deskSeek = document.getElementById('deskMasterVideoSeek');
      if (deskSeek) {
        deskSeek.value = String(pct);
        deskSeek.dispatchEvent(new Event('input'));
        deskSeek.dispatchEvent(new Event('change'));
      }
      syncMasterTransportBar(currentState);
    }
  };

  document.getElementById('btnMasterRewind')?.addEventListener('click', () => stepMasterMedia(-5));
  document.getElementById('btnMasterForward')?.addEventListener('click', () => stepMasterMedia(5));
  document.getElementById('btnMasterAbToggle')?.addEventListener('click', () => {
    document.getElementById('btnAmrtfPlayInterval')?.click();
  });

  const uiScaleControl = document.getElementById('uiScaleControl');
  if (uiScaleControl) {
    uiScaleControl.addEventListener('click', (e) => {
      const btn = e.target.closest('.btn-scale-opt');
      if (!btn) return;
      applyUiScale(Number(btn.dataset.scale));
    });
  }

  document.getElementById('btnPgmPrev').addEventListener('click', () => dispatchAction('PGM_PREV'));
  document.getElementById('btnPgmNext').addEventListener('click', () => dispatchAction('PGM_NEXT'));
  document.getElementById('btnPvwPrev').addEventListener('click', () => dispatchAction('PVW_PREV'));
  document.getElementById('btnPvwNext').addEventListener('click', () => dispatchAction('PVW_NEXT'));
  document.getElementById('btnCutSwap').addEventListener('click', () => {
    const pgmVid = document.getElementById('pgmVideoPlayer');
    const curTime = pgmVid ? pgmVid.currentTime : 0;
    dispatchAction('CUT_SWAP', { pgmCurrentTime: curTime });
  });
  document.getElementById('btnDskPushPgm')?.addEventListener('click', () => {
    dispatchAction('OVERLAY_PUSH_PVW_TO_PGM');
  });
  document.getElementById('btnBlackScreen').addEventListener('click', () => dispatchAction('TOGGLE_BLACK'));
  document.getElementById('btnRefreshPools').addEventListener('click', () => dispatchAction('REFRESH_POOLS'));

  // 主視覺底圖選取與上傳
  const btnSelectKv = document.getElementById('btnSelectKeyVisual');
  const kvFileInput = document.getElementById('keyVisualFileInput');
  if (btnSelectKv && kvFileInput) {
    btnSelectKv.addEventListener('click', () => kvFileInput.click());
    kvFileInput.addEventListener('change', async (e) => {
      const file = e.target.files && e.target.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = async (evt) => {
        const dataUrl = evt.target.result;
        try {
          const res = await fetch('/api/upload-key-visual', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ dataUrl, fileName: file.name })
          });
          const result = await res.json();
          if (result && result.ok) {
            console.log('[StageDeck] 主視覺上傳成功:', result.url);
          }
        } catch (err) {
          console.error('[StageDeck] 主視覺上傳失敗:', err);
        }
      };
      reader.readAsDataURL(file);
      kvFileInput.value = '';
    });
  }

  // 清除主視覺底圖按鈕
  const btnClearKv = document.getElementById('btnClearKeyVisual');
  if (btnClearKv) {
    btnClearKv.addEventListener('click', () => dispatchAction('CLEAR_KEY_VISUAL'));
  }

  // 一鍵回主視覺模式
  const btnToggleKv = document.getElementById('btnToggleKvMode');
  if (btnToggleKv) {
    btnToggleKv.addEventListener('click', () => dispatchAction('TOGGLE_KV_MODE'));
  }

  // 退出系統與停止播放
  const btnShutdown = document.getElementById('btnShutdownAll');
  if (btnShutdown) {
    btnShutdown.addEventListener('click', () => {
      if (confirm('確定要關閉現場導播系統並退出所有放映嗎？（將一併清空本次載入的所有素材與主視覺）')) {
        saveRemovedFlowKeys([]);
        saveFlowOrderKeys([]);
        fetch('/api/shutdown', { method: 'POST' });
        window.close();
      }
    });
  }

  const btnStopVid = document.getElementById('btnStopVideo');
  if (btnStopVid) {
    btnStopVid.addEventListener('click', () => dispatchAction('STOP_MEDIA'));
  }

  const btnPgmStopVid = document.getElementById('btnPgmStopVideo');
  if (btnPgmStopVid) {
    btnPgmStopVid.addEventListener('click', () => dispatchAction('STOP_MEDIA'));
  }

  // PVW 影片控制
  const pvwVideoEl = document.getElementById('pvwVideoPlayer');
  const btnPvwToggle = document.getElementById('btnPvwVideoPlayToggle');
  const pvwSeekSlider = document.getElementById('pvwVideoSeekSlider');
  const btnPvwClear = document.getElementById('btnPvwVideoClear');

  // 長官最新指令：Preview 與播控艙共用同一 Play 核心 (Single Play Core)
  const updateUnifiedPlayButtons = (isPlaying) => {
    const btnPvw = document.getElementById('btnPvwVideoPlayToggle');
    const btnDesk = document.getElementById('btnDeskMasterPlay');
    if (btnPvw) btnPvw.textContent = isPlaying ? '暫停預覽' : '播放預覽';
    if (btnDesk) btnDesk.textContent = isPlaying ? '⏸ 暫停' : '▶ 試播';
  };

  const toggleUnifiedPlayback = () => {
    // 0. 長官最新鐵律：若該影片/媒體正在 PGM 播出中，點擊是原地停格暫停與原地繼續，絕不退回主視覺！
    const isPgmPlaying = Boolean(
      (currentState?.outputMode === 'video' && currentState?.activeVideo) ||
      (currentState?.outputMode === 'audio' && currentState?.activeMedia)
    );
    const isPgmTarget = (currentState?.activeVideo && selectedVideoItem && currentState.activeVideo.id === selectedVideoItem.id) ||
      (currentState?.activeMedia && selectedVideoItem && currentState.activeMedia.id === selectedVideoItem.id) ||
      (isPgmPlaying && !currentState?.pvwVideo && !currentState?.pvwMedia);

    if (isPgmPlaying && (isPgmTarget || !selectedVideoItem)) {
      const pgmVid = document.getElementById('pgmVideoPlayer');
      const curTime = pgmVid ? pgmVid.currentTime : (currentState.activeVideo?.currentTime || 0);
      dispatchAction('TOGGLE_PGM_VIDEO', { currentTime: curTime });
      return;
    }

    const isPvwTarget = (currentState?.pvwVideo && selectedVideoItem && currentState.pvwVideo.id === selectedVideoItem.id) ||
      (currentState?.pvwMedia && selectedVideoItem && currentState.pvwMedia.id === selectedVideoItem.id);

    if (isPvwTarget && pvwVideoEl) {
      if (pvwVideoEl.paused) {
        pvwVideoEl.muted = true;
        pvwVideoEl.play().catch(() => { });
        updateUnifiedPlayButtons(true);
        dispatchAction('SEEK_PVW_VIDEO', { currentTime: pvwVideoEl.currentTime, isPlaying: true });
      } else {
        pvwVideoEl.pause();
        updateUnifiedPlayButtons(false);
        dispatchAction('SEEK_PVW_VIDEO', { currentTime: pvwVideoEl.currentTime, isPlaying: false });
      }
      return;
    }

    if (btnDeskPlay && deskVideoMaster) {
      if (!selectedVideoItem) return;

      const url = selectedVideoItem.url || (selectedVideoItem.type === 'audio' ? `/audios/${encodeURIComponent(selectedVideoItem.fileName)}` : `/videos/${encodeURIComponent(selectedVideoItem.fileName)}`);
      const isSameSrc = (deskVideoMaster.src === window.location.origin + url || deskVideoMaster.getAttribute('src') === url);
      if (!isSameSrc) {
        deskVideoMaster.src = url;
      }
      if (deskVideoMaster.paused) {
        if (deskVideoMaster.currentTime === deskVideoMaster.duration || Number.isNaN(deskVideoMaster.currentTime)) {
          deskVideoMaster.currentTime = 0;
        }
        deskVideoMaster.play().catch(() => { });
        updateUnifiedPlayButtons(true);
      } else {
        deskVideoMaster.pause();
        updateUnifiedPlayButtons(false);
      }
    }
  };

  if (pvwVideoEl) {
    pvwVideoEl.muted = true; // 強制靜音！
    pvwVideoEl.addEventListener('play', () => updateUnifiedPlayButtons(true));
    pvwVideoEl.addEventListener('pause', () => updateUnifiedPlayButtons(false));
    pvwVideoEl.addEventListener('ended', () => {
      updateUnifiedPlayButtons(false);
      const pvwSlider = document.getElementById('pvwVideoSeekSlider');
      const deskSlider = document.getElementById('deskMasterVideoSeek');
      if (pvwSlider) pvwSlider.value = 0;
      if (deskSlider) deskSlider.value = 0;
    });
    pvwVideoEl.addEventListener('timeupdate', () => {
      const cur = pvwVideoEl.currentTime || 0;
      const dur = pvwVideoEl.duration || 1;
      const percent = (cur / dur) * 100;

      // 1. 更新 PVW 面板上的時間與進度條
      const timeDisplay = document.getElementById('pvwVideoTimeDisplay');
      if (timeDisplay) {
        timeDisplay.textContent = `${formatTime(cur)} / ${formatTime(dur)}`;
      }
      if (pvwSeekSlider && !pvwSeekSlider.matches(':active')) {
        pvwSeekSlider.value = percent;
      }

      // 2. 長官鐵律：若右下播控艙目前對應此預覽素材，播控艙進度條與時間必須一模一樣同步！
      const isDockPvw = (currentState?.pvwVideo && selectedVideoItem && currentState.pvwVideo.id === selectedVideoItem.id) ||
        (currentState?.pvwMedia && selectedVideoItem && currentState.pvwMedia.id === selectedVideoItem.id);
      if (isDockPvw) {
        const deskTimeDisp = document.getElementById('deskMasterVideoTimeDisplay');
        const deskSeek = document.getElementById('deskMasterVideoSeek');
        if (deskTimeDisp) deskTimeDisp.textContent = `${formatTime(cur)} / ${formatTime(dur)}`;
        if (deskSeek && !deskSeek.matches(':active') && !isDraggingDeskSeek) {
          deskSeek.value = percent;
        }
      }
    });
  }

  if (btnPvwToggle) {
    btnPvwToggle.addEventListener('click', toggleUnifiedPlayback);
  }

  if (pvwSeekSlider && pvwVideoEl) {
    const handlePvwSeek = () => {
      const dur = pvwVideoEl.duration || 1;
      const percent = Number(pvwSeekSlider.value);
      const targetTime = (percent / 100) * dur;
      pvwVideoEl.currentTime = targetTime;

      // 長官鐵律：雙向鏡像同步更新右下播控艙進度條與時間
      const deskSeek = document.getElementById('deskMasterVideoSeek');
      const deskTimeDisp = document.getElementById('deskMasterVideoTimeDisplay');
      if (deskSeek && !deskSeek.matches(':active') && !isDraggingDeskSeek) {
        deskSeek.value = percent;
      }
      if (deskTimeDisp) {
        deskTimeDisp.textContent = `${formatTime(targetTime)} / ${formatTime(dur)}`;
      }
      if (deskVideoMaster) {
        deskVideoMaster.currentTime = targetTime;
      }

      dispatchAction('SEEK_PVW_VIDEO', { currentTime: targetTime, isPlaying: !pvwVideoEl.paused });
    };

    pvwSeekSlider.addEventListener('input', handlePvwSeek);
    pvwSeekSlider.addEventListener('change', handlePvwSeek);
  }

  if (btnPvwClear) {
    btnPvwClear.addEventListener('click', () => dispatchAction('CLEAR_PVW_VIDEO'));
  }

  const btnResetFlow = document.getElementById('btnResetFlowQueue');
  if (btnResetFlow) {
    btnResetFlow.addEventListener('click', () => {
      // 徹底刪除模式：重置僅還原卡片上下排列順序，絕對不恢復已被刪除的檔案！
      saveFlowOrderKeys([]);
      renderScheduleQueue(currentState);
    });
  }

  // 萬能佇列與綜合池事件代理
  document.addEventListener('click', (e) => {
    // 防止點擊按鈕後按鈕殘留焦點，導致後續按空白鍵或簡報筆 Enter 誤觸舊按鈕
    const clickedButton = e.target.closest('button');
    if (clickedButton && typeof clickedButton.blur === 'function') {
      setTimeout(() => clickedButton.blur(), 0);
    }

    // 0. 流程項目移出按鈕
    const removeFlowBtn = e.target.closest('.btn-remove-flow-item');
    if (removeFlowBtn) {
      const flowKey = removeFlowBtn.dataset.flowKey;
      if (flowKey) {
        const removed = getRemovedFlowKeys();
        if (!removed.includes(flowKey)) {
          removed.push(flowKey);
          saveRemovedFlowKeys(removed);
        }
        renderScheduleQueue(currentState);
      }
      return;
    }

    // 0-A. 啟動大慈恩手抄稿 (AMRTF-Desk · Port 9998)
    const launchAmrtfBtn = e.target.closest('.btn-launch-amrtf');
    if (launchAmrtfBtn) {
      launchAmrtfBtn.disabled = true;
      launchAmrtfBtn.textContent = '⏳ 啟動中...';
      launchAmrtfDesk().finally(() => {
        setTimeout(() => {
          launchAmrtfBtn.disabled = false;
          launchAmrtfBtn.textContent = '🚀 啟動';
        }, 2500);
      });
      return;
    }

    // 0-B. 音訊純播放按鈕 (長官最新需求：不排進 PGM/PVW 直接現場放音)
    const purePlayAudioBtn = e.target.closest('.btn-pure-play-audio');
    if (purePlayAudioBtn) {
      const audioId = purePlayAudioBtn.dataset.id;
      const audioItem = currentState?.audioPool?.find((a) => a.id === audioId);
      if (audioItem) {
        const bgPlayer = document.getElementById('bgAudioPlayer');
        const deskSeek = document.getElementById('deskMasterVideoSeek');
        const isSameAudio = currentPurePlayingAudio && currentPurePlayingAudio.id === audioId;
        let resumeTime = null;
        if (isSameAudio && bgPlayer && Number.isFinite(bgPlayer.currentTime) && bgPlayer.currentTime > 0) {
          resumeTime = bgPlayer.currentTime;
        } else if (isSameAudio && deskSeek && Number(deskSeek.value) > 0) {
          const dur = (Number.isFinite(bgPlayer?.duration) && bgPlayer.duration > 0) ? bgPlayer.duration : 1;
          resumeTime = (Number(deskSeek.value) / 100) * dur;
        }
        togglePurePlayAudio({ ...audioItem, type: 'audio' }, resumeTime);
      }
      return;
    }

    // 0-A. 編輯左側文字速投卡：載入回下方文字速投工作塢並展開分頁
    const editTextBtn = e.target.closest('.btn-edit-text-deck');
    if (editTextBtn) {
      e.stopPropagation();
      const textId = editTextBtn.dataset.id;
      const found = (currentState?.textPool || []).find((t) => t.id === textId);
      if (found) {
        loadTextDeckIntoEditor(found, { pushPvw: true });
        switchDockTab('text');
      }
      return;
    }

    // 0-B. 永久刪除素材檔案鈕（音檔 / 錄音 / 文字卡）：明確二次確認，並偵測文字卡綁定
    const deleteAssetBtn = e.target.closest('.btn-delete-asset-perm');
    if (deleteAssetBtn) {
      e.stopPropagation();
      const assetId = deleteAssetBtn.dataset.id;
      const assetType = deleteAssetBtn.dataset.type;
      const fileName = deleteAssetBtn.dataset.fileName || '';
      const isRecording = deleteAssetBtn.dataset.isRecording === '1';
      const title = deleteAssetBtn.dataset.title || fileName || assetId;

      if (assetType === 'web') {
        deleteWebCueById(assetId, title);
        return;
      }
      if (assetType === 'amrtf') {
        deleteAmrtfCueById(assetId, title);
        return;
      }
      if (assetType === 'overlay') {
        const ok = window.confirm(`確定要從流程移除疊加素材「${title}」？`);
        if (!ok) return;
        fetch(`/api/overlay-cues/${encodeURIComponent(assetId)}`, { method: 'DELETE' })
          .then((r) => r.json())
          .then((d) => { if (d?.state) renderState(d.state); })
          .catch(() => { });
        return;
      }

      if (assetType === 'text') {
        const ok = window.confirm(`確定要永久刪除文字卡「${title}」？\n刪除後將從硬碟移除且無法復原。`);
        if (!ok) return;
        fetch('/api/texts/delete', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ id: assetId })
        })
          .then((r) => r.json())
          .then((d) => {
            if (d?.state) renderState(d.state);
            if (textEditorDraft.id === assetId) {
              resetTextEditorDraft();
            }
          })
          .catch(() => { });
        return;
      }

      if (assetType === 'audio') {
        const boundTexts = (currentState?.textPool || []).filter(
          (t) => t.audioId === assetId || (fileName && t.audioFileName === fileName)
        );
        const boundHint = boundTexts.length > 0
          ? `\n\n⚠️ 注意：此音檔正被以下文字卡綁定：\n「${boundTexts.map((t) => t.title).join('」、「')}」\n刪除後將一併解除綁定！`
          : '';
        const ok = window.confirm(`確定要永久刪除${isRecording ? '錄音檔' : '音檔'}「${title}」？\n刪除後將從硬碟移除且無法復原。${boundHint}`);
        if (!ok) return;
        fetch('/api/assets/delete-audio', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ id: assetId, fileName, isRecording })
        })
          .then((r) => r.json())
          .then((d) => {
            if (d?.state) renderState(d.state);
            if (textEditorDraft.audioId === assetId || (fileName && textEditorDraft.audioFileName === fileName)) {
              textEditorDraft.audioId = null;
              textEditorDraft.audioUrl = null;
              textEditorDraft.audioFileName = null;
              textEditorDraft.audioTitle = null;
              textEditorDraft.hasAudio = false;
              textEditorDraft.displayMode = 'page';
              syncTextEditorInputsFromDraft();
            }
          })
          .catch(() => { });
        return;
      }
      return;
    }

    // 0-C. 複製當日流程項目存入永久常用素材池
    const saveToLibBtn = e.target.closest('.btn-save-item-to-lib');
    if (saveToLibBtn) {
      e.stopPropagation();
      const itemId = saveToLibBtn.dataset.id;
      const itemType = saveToLibBtn.dataset.type;
      importDeckItemToLibrary({ type: itemType, id: itemId });
      return;
    }

    // 1. 萬能預覽按鈕
    const loadPvwUniversalBtn = e.target.closest('.btn-load-pvw-universal');
    if (loadPvwUniversalBtn) {
      const mediaId = loadPvwUniversalBtn.dataset.id;
      const type = loadPvwUniversalBtn.dataset.type;
      if (type === 'overlay') {
        dispatchAction('OVERLAY_TOGGLE_PVW', { cueId: mediaId });
        return;
      }

      let currentTime = 0;
      let isPlaying = false;
      if (selectedVideoItem && selectedVideoItem.id === mediaId) {
        const deskSeek = document.getElementById('deskMasterVideoSeek');
        const bgPlayer = document.getElementById('bgAudioPlayer');
        const deskVideoMaster = document.getElementById('deskVideoMasterPlayer');
        const seekPercent = deskSeek ? Number(deskSeek.value) / 100 : 0;
        if (type === 'audio') {
          const dur = (Number.isFinite(bgPlayer?.duration) && bgPlayer.duration > 0) ? bgPlayer.duration : (deskVideoMaster?.duration || 1);
          if (bgPlayer && !bgPlayer.paused && Number.isFinite(bgPlayer.currentTime)) {
            currentTime = bgPlayer.currentTime;
            isPlaying = true;
          } else if (bgPlayer && Number.isFinite(bgPlayer.currentTime) && bgPlayer.currentTime > 0) {
            currentTime = bgPlayer.currentTime;
          } else {
            currentTime = seekPercent * dur;
          }
        } else {
          const dur = deskVideoMaster?.duration || 1;
          if (deskVideoMaster && !deskVideoMaster.paused && Number.isFinite(deskVideoMaster.currentTime)) {
            currentTime = deskVideoMaster.currentTime;
            isPlaying = true;
          } else if (deskVideoMaster && Number.isFinite(deskVideoMaster.currentTime) && deskVideoMaster.currentTime > 0) {
            currentTime = deskVideoMaster.currentTime;
          } else {
            currentTime = seekPercent * dur;
          }
        }
      }

      dispatchAction('LOAD_MEDIA_PVW', { mediaId, type, currentTime, isPlaying });
      return;
    }

    // 2. 萬能直接播出按鈕
    const loadPgmUniversalBtn = e.target.closest('.btn-load-pgm-universal');
    if (loadPgmUniversalBtn) {
      const mediaId = loadPgmUniversalBtn.dataset.id;
      const type = loadPgmUniversalBtn.dataset.type;
      if (type === 'overlay') {
        dispatchAction('OVERLAY_TOGGLE_PGM', { cueId: mediaId });
        return;
      }
      dispatchAction('PLAY_MEDIA_PGM', { mediaId, type });
      return;
    }

    // 3. 既有 PPT / Video 相容按鈕
    const pvwPptBtn = e.target.closest('.btn-load-pvw');
    if (pvwPptBtn) {
      const deckId = pvwPptBtn.dataset.deckId;
      currentPptDockTargetSlot = 'pvw';
      dispatchAction('LOAD_PVW', { deckId });
      return;
    }

    const pgmPptBtn = e.target.closest('.btn-load-pgm');
    if (pgmPptBtn) {
      const deckId = pgmPptBtn.dataset.deckId;
      currentPptDockTargetSlot = 'pgm';
      dispatchAction('LOAD_PGM', { deckId });
      return;
    }

    const pvwVidBtn = e.target.closest('.btn-pvw-video');
    if (pvwVidBtn) {
      const videoId = pvwVidBtn.dataset.videoId;
      dispatchAction('LOAD_PVW_VIDEO', { videoId, currentTime: 0, isPlaying: false });
      return;
    }

    const playVidBtn = e.target.closest('.btn-play-video');
    if (playVidBtn) {
      const videoId = playVidBtn.dataset.videoId;
      dispatchAction('PLAY_VIDEO', { videoId });
      return;
    }

    const stopVidBtn = e.target.closest('.btn-stop-video') || e.target.closest('.btn-stop-media');
    if (stopVidBtn) {
      dispatchAction('STOP_MEDIA');
      return;
    }
    // 點擊流程隊列或綜合池中的影片、音訊或 PPT 項目進行選取與智慧分頁聯動
    const poolItem = e.target.closest('.pool-item');
    if (poolItem && !e.target.closest('button')) {
      const vId = poolItem.dataset.videoId;
      const dId = poolItem.dataset.deckId;
      const uBtn = poolItem.querySelector('.btn-load-pvw-universal');
      const uType = uBtn ? uBtn.dataset.type : null;
      const uId = uBtn ? uBtn.dataset.id : null;

      if (uType === 'video' || uType === 'audio') {
        const item = (uType === 'video' ? currentState?.videoPool : currentState?.audioPool)?.find(x => x.id === uId);
        if (item) {
          selectedVideoItem = { ...item, type: uType };
          switchDockTab('player');
          syncMediaDock(currentState);
        }
      } else if (uType === 'ppt' || uType === 'pdf' || uType === 'word' || dId) {
        const targetId = uId || dId;
        if (currentState?.pgm?.deckId === targetId) {
          currentPptDockTargetSlot = 'pgm';
        } else if (currentState?.pvw?.deckId === targetId) {
          currentPptDockTargetSlot = 'pvw';
        }
        switchDockTab('ppt');
      } else if (vId) {
        const item = currentState?.videoPool?.find(x => x.id === vId);
        if (item) {
          selectedVideoItem = { ...item, type: 'video' };
          switchDockTab('player');
          syncMediaDock(currentState);
        }
      }
    }
  });

  // 🎛️ 右下角多功能分頁工作塢 (Multi-Tab Utility Dock) 事件綁定
  const dockTabBar = document.getElementById('dockTabBar');
  if (dockTabBar) {
    dockTabBar.addEventListener('click', (e) => {
      const closeBtn = e.target.closest('.dock-tab-close');
      if (closeBtn && closeBtn.dataset.closeDockTab) {
        e.stopPropagation();
        closeDockTabAddMenu();
        hideDockTabById(closeBtn.dataset.closeDockTab);
        return;
      }
      const tabBtn = e.target.closest('.dock-tab-btn');
      if (tabBtn && tabBtn.dataset.dockTab) {
        closeDockTabAddMenu();
        switchDockTab(tabBtn.dataset.dockTab);
      }
    });
    dockTabBar.addEventListener('keydown', (e) => {
      const closeBtn = e.target.closest('.dock-tab-close');
      if (closeBtn && closeBtn.dataset.closeDockTab && (e.key === 'Enter' || e.key === ' ')) {
        e.preventDefault();
        e.stopPropagation();
        closeDockTabAddMenu();
        hideDockTabById(closeBtn.dataset.closeDockTab);
      }
    });
  }

  const btnDockTabAdd = document.getElementById('btnDockTabAdd');
  if (btnDockTabAdd) {
    btnDockTabAdd.addEventListener('click', (e) => {
      e.stopPropagation();
      toggleDockTabAddMenu();
    });
  }

  const dockTabAddMenu = document.getElementById('dockTabAddMenu');
  if (dockTabAddMenu) {
    dockTabAddMenu.addEventListener('click', (e) => {
      const showBtn = e.target.closest('[data-show-dock-tab]');
      if (showBtn && showBtn.dataset.showDockTab) {
        showDockTabById(showBtn.dataset.showDockTab);
        closeDockTabAddMenu();
        return;
      }
      const actionBtn = e.target.closest('[data-dock-tab-action]');
      if (actionBtn) {
        if (actionBtn.dataset.dockTabAction === 'show-all') {
          applyDockTabState(showAllDockTabs(dockTabState), { persist: true, broadcast: true });
        } else if (actionBtn.dataset.dockTabAction === 'restore-default') {
          applyDockTabState(restoreDefaultDockTabs(), { persist: true, broadcast: true });
        }
        closeDockTabAddMenu();
      }
    });
  }

  document.addEventListener('click', (e) => {
    const menu = document.getElementById('dockTabAddMenu');
    if (!menu || menu.style.display === 'none') return;
    if (!menu.contains(e.target) && e.target !== document.getElementById('btnDockTabAdd')) {
      closeDockTabAddMenu();
    }
  });

  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      closeDockTabAddMenu();
    }
  });

  window.addEventListener('resize', () => {
    closeDockTabAddMenu();
  });

  const btnDockMiniToggle = document.getElementById('btnDockMiniToggle');
  if (btnDockMiniToggle) {
    btnDockMiniToggle.addEventListener('click', () => {
      const bgPlayer = document.getElementById('bgAudioPlayer');
      if (currentPurePlayingAudio && bgPlayer && !bgPlayer.paused) {
        togglePurePlayAudio(currentPurePlayingAudio);
        return;
      }
      toggleUnifiedPlayback();
    });
  }

  const btnTargetPvw = document.getElementById('btnPptDockTargetPvw');
  const btnTargetPgm = document.getElementById('btnPptDockTargetPgm');
  if (btnTargetPvw) {
    btnTargetPvw.addEventListener('click', () => {
      currentPptDockTargetSlot = 'pvw';
      renderPptDock(currentState);
      const { slotState, deck } = getActivePptForDock(currentState);
      if (deck && slotState) fetchSlideTextForDock(deck.id, slotState.currentSlide || 1);
    });
  }
  if (btnTargetPgm) {
    btnTargetPgm.addEventListener('click', () => {
      currentPptDockTargetSlot = 'pgm';
      renderPptDock(currentState);
      const { slotState, deck } = getActivePptForDock(currentState);
      if (deck && slotState) fetchSlideTextForDock(deck.id, slotState.currentSlide || 1);
    });
  }

  // B. 點擊 PPT 縮圖橫向快選帶直接跳頁 (0 秒定位)
  const pptSlideThumbStrip = document.getElementById('pptSlideThumbStrip');
  if (pptSlideThumbStrip) {
    pptSlideThumbStrip.addEventListener('click', async (e) => {
      const thumb = e.target.closest('.ppt-thumb-item');
      if (!thumb) return;
      const slideNum = Number(thumb.dataset.slide) || 1;
      const slot = thumb.dataset.slot || currentPptDockTargetSlot;
      const deckId = thumb.dataset.deckId;
      if (slot === 'pgm') {
        await dispatchAction('PGM_GOTO', { slide: slideNum });
      } else {
        await dispatchAction('PVW_GOTO', { slide: slideNum });
      }
      const { deck } = getActivePptForDock(currentState);
      if (!deck || !isDocType(deck.type)) {
        fetchSlideTextForDock(deckId, slideNum);
      }
    });
  }

  // A. 喚起原生 PowerPoint 修改 & 存檔後熱重載
  const btnOpenPptNativeEdit = document.getElementById('btnOpenPptNativeEdit');
  if (btnOpenPptNativeEdit) {
    btnOpenPptNativeEdit.addEventListener('click', async () => {
      const { slotState, deck } = getActivePptForDock(currentState);
      if (!deck || isDocType(deck.type)) return;
      await fetch('/api/ppt-open-edit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ deckId: deck.id, slide: slotState?.currentSlide || 1 })
      });
    });
  }

  const btnReloadPptDeck = document.getElementById('btnReloadPptDeck');
  if (btnReloadPptDeck) {
    btnReloadPptDeck.addEventListener('click', async () => {
      const { deck } = getActivePptForDock(currentState);
      if (!deck) return;
      const origText = btnReloadPptDeck.textContent;
      btnReloadPptDeck.textContent = '🔄 重載中...';
      try {
        const res = await fetch('/api/ppt-reload-deck', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ deckId: deck.id })
        });
        const data = await res.json();
        previewCacheBust = Date.now();
        if (data && data.state) renderState(data.state);
      } finally {
        btnReloadPptDeck.textContent = origText;
      }
    });
  }

  // C-1. 網頁直接讀取與修改本頁投影片文字
  const btnReadSlideText = document.getElementById('btnReadSlideText');
  const pptShapeSelect = document.getElementById('pptShapeSelect');
  const pptQuickTextInput = document.getElementById('pptQuickTextInput');
  const btnSaveSlideText = document.getElementById('btnSaveSlideText');

  if (btnReadSlideText) {
    btnReadSlideText.addEventListener('click', () => {
      const { slotState, deck } = getActivePptForDock(currentState);
      if (!deck) return;
      fetchSlideTextForDock(deck.id, slotState?.currentSlide || 1);
    });
  }

  if (pptShapeSelect && pptQuickTextInput) {
    pptShapeSelect.addEventListener('change', () => {
      const shIdx = Number(pptShapeSelect.value);
      const found = currentPptSlideTextShapes.find((s) => s.shapeIndex === shIdx);
      if (found) pptQuickTextInput.value = found.text || '';
    });
  }

  if (btnSaveSlideText && pptQuickTextInput) {
    btnSaveSlideText.addEventListener('click', async () => {
      const { slotState, deck } = getActivePptForDock(currentState);
      const deckId = currentEditingDeckId || deck?.id;
      const slideNum = currentEditingSlideNum || slotState?.currentSlide || 1;
      if (!deckId) return;

      const shapeIndex = Number(pptShapeSelect?.value) || 1;
      const newText = pptQuickTextInput.value;
      const origText = '💾 寫回';
      btnSaveSlideText.disabled = true;
      btnSaveSlideText.textContent = '寫回中...';
      try {
        const res = await fetch('/api/ppt-save-text', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ deckId, slide: slideNum, shapeIndex, text: newText })
        });
        const data = await res.json();
        previewCacheBust = Date.now();
        if (data && data.ok) {
          btnSaveSlideText.textContent = '✅ 已寫回';
          btnSaveSlideText.style.background = '#10b981';
          setTimeout(() => {
            btnSaveSlideText.textContent = origText;
            btnSaveSlideText.style.background = '#0ea5e9';
            btnSaveSlideText.disabled = false;
          }, 1500);
          if (data.state) {
            renderState(data.state);
          }
        } else {
          btnSaveSlideText.textContent = '❌ 寫回失敗';
          btnSaveSlideText.style.background = '#ef4444';
          btnSaveSlideText.title = data?.error || '寫回失敗，請確認該頁或文字框可編輯';
          setTimeout(() => {
            btnSaveSlideText.textContent = origText;
            btnSaveSlideText.style.background = '#0ea5e9';
            btnSaveSlideText.disabled = false;
          }, 2000);
        }
      } catch (err) {
        btnSaveSlideText.textContent = '❌ 網路錯誤';
        btnSaveSlideText.style.background = '#ef4444';
        setTimeout(() => {
          btnSaveSlideText.textContent = origText;
          btnSaveSlideText.style.background = '#0ea5e9';
          btnSaveSlideText.disabled = false;
        }, 2000);
      }
    });
  }

  // C-2. 臨時公告字卡送預覽/直接播出 & 恢復已隱藏流程
  const sendQuickNotice = async (target) => {
    const title = document.getElementById('quickNoticeTitleInput')?.value || '現場重要公告';
    const content = document.getElementById('quickNoticeContentInput')?.value || '請留意現場指引';
    const theme = document.getElementById('quickNoticeThemeSelect')?.value || 'navy';
    const res = await fetch('/api/quick-notice', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title, content, theme, target })
    });
    const data = await res.json();
    if (data && data.state) {
      renderState(data.state);
    }
  };

  const btnSendNoticePvw = document.getElementById('btnSendNoticePvw');
  const btnSendNoticePgm = document.getElementById('btnSendNoticePgm');
  if (btnSendNoticePvw) btnSendNoticePvw.addEventListener('click', () => sendQuickNotice('pvw'));
  if (btnSendNoticePgm) btnSendNoticePgm.addEventListener('click', () => sendQuickNotice('pgm'));

  const btnRestoreRemovedFlow = document.getElementById('btnRestoreRemovedFlow');
  if (btnRestoreRemovedFlow) {
    btnRestoreRemovedFlow.addEventListener('click', () => {
      saveRemovedFlowKeys([]);
      renderScheduleQueue(currentState);
      renderNoticeDock();
    });
  }

  // 影片/音訊播控艙 master player
  const deskVideoMaster = document.getElementById('deskVideoMasterPlayer');
  const btnDeskPlay = document.getElementById('btnDeskMasterPlay');
  const btnDeskSendPvw = document.getElementById('btnDeskMasterSendPvw');
  const btnDeskCutLive = document.getElementById('btnDeskMasterCutLive');
  const deskSeek = document.getElementById('deskMasterVideoSeek');

  if (deskVideoMaster) {
    deskVideoMaster.muted = true; // 控場台試播預設靜音防干擾
    deskVideoMaster.addEventListener('timeupdate', () => {
      const cur = deskVideoMaster.currentTime || 0;
      const dur = deskVideoMaster.duration || 1;
      const tDisp = document.getElementById('deskMasterVideoTimeDisplay');
      if (tDisp) tDisp.textContent = `${formatTime(cur)} / ${formatTime(dur)}`;
      if (deskSeek && !deskSeek.matches(':active') && !isDraggingDeskSeek) {
        deskSeek.value = (cur / dur) * 100;
      }
    });

    deskVideoMaster.addEventListener('ended', () => {
      if (btnDeskPlay) btnDeskPlay.textContent = '▶ 試播';
      if (deskSeek && !deskSeek.matches(':active') && !isDraggingDeskSeek) {
        deskSeek.value = 0;
      }
    });
  }

  // PGM 播出視窗播放器事件監聽：當影片在 PGM 播出時，右下播控艙進度條與按鈕 100% 即時跟隨！
  const pgmVideoPlayerEl = document.getElementById('pgmVideoPlayer');
  if (pgmVideoPlayerEl) {
    pgmVideoPlayerEl.addEventListener('timeupdate', () => {
      const isPgmTarget = (currentState?.activeVideo && selectedVideoItem && currentState.activeVideo.id === selectedVideoItem.id) ||
        (currentState?.activeMedia && selectedVideoItem && currentState.activeMedia.id === selectedVideoItem.id);
      if (isPgmTarget) {
        const cur = pgmVideoPlayerEl.currentTime || 0;
        const dur = pgmVideoPlayerEl.duration || 1;
        const tDisp = document.getElementById('deskMasterVideoTimeDisplay');
        const deskSeek = document.getElementById('deskMasterVideoSeek');
        if (tDisp) tDisp.textContent = `${formatTime(cur)} / ${formatTime(dur)}`;
        if (deskSeek && !deskSeek.matches(':active') && !isDraggingDeskSeek) {
          deskSeek.value = (cur / dur) * 100;
        }
        syncMasterTransportBar(currentState);
      }
    });

    pgmVideoPlayerEl.addEventListener('play', () => {
      const isPgmTarget = (currentState?.activeVideo && selectedVideoItem && currentState.activeVideo.id === selectedVideoItem.id) ||
        (currentState?.activeMedia && selectedVideoItem && currentState.activeMedia.id === selectedVideoItem.id);
      if (isPgmTarget && btnDeskPlay) {
        btnDeskPlay.textContent = '⏸ 原地暫停 (PGM)';
      }
    });

    pgmVideoPlayerEl.addEventListener('pause', () => {
      const isPgmTarget = (currentState?.activeVideo && selectedVideoItem && currentState.activeVideo.id === selectedVideoItem.id) ||
        (currentState?.activeMedia && selectedVideoItem && currentState.activeMedia.id === selectedVideoItem.id);
      if (isPgmTarget && btnDeskPlay) {
        btnDeskPlay.textContent = '▶ 繼續播放 (PGM)';
      }
    });

    pgmVideoPlayerEl.addEventListener('ended', () => {
      dispatchAction('VIDEO_ENDED', { url: pgmVideoPlayerEl.dataset.rawUrl || null });
    });
  }

  if (btnDeskPlay) {
    btnDeskPlay.addEventListener('click', toggleUnifiedPlayback);
  }

  // 右下播控艙「🔊 純播放」按鈕 (不用排進 PGM 或 Preview，按了直接現場背景放音)
  const btnDeskPurePlay = document.getElementById('btnDeskMasterPurePlay');
  const bgPlayer = document.getElementById('bgAudioPlayer');

  if (btnDeskPurePlay) {
    btnDeskPurePlay.addEventListener('click', () => {
      if (!selectedVideoItem || selectedVideoItem.type !== 'audio') return;
      const dur = (Number.isFinite(bgPlayer?.duration) && bgPlayer.duration > 0)
        ? bgPlayer.duration
        : (deskVideoMaster?.duration || 1);
      const seekVal = deskSeek ? Number(deskSeek.value) : 0;
      const targetTime = (seekVal / 100) * dur;
      togglePurePlayAudio(selectedVideoItem, targetTime);
    });
  }

  // 頂部背景音訊標籤點擊暫停
  const bgAudioBadge = document.getElementById('bgAudioBadge');
  if (bgAudioBadge) {
    bgAudioBadge.addEventListener('click', () => {
      if (currentPurePlayingAudio) {
        togglePurePlayAudio(currentPurePlayingAudio);
      }
    });
  }

  // 避免進度桿拖曳時被 timeupdate 反向干擾覆蓋
  let isDraggingDeskSeek = false;
  if (deskSeek) {
    const markDragStart = () => { isDraggingDeskSeek = true; };
    const markDragEnd = () => { isDraggingDeskSeek = false; };
    deskSeek.addEventListener('pointerdown', markDragStart);
    deskSeek.addEventListener('pointerup', markDragEnd);
    deskSeek.addEventListener('mousedown', markDragStart);
    deskSeek.addEventListener('mouseup', markDragEnd);
    deskSeek.addEventListener('touchstart', markDragStart, { passive: true });
    deskSeek.addEventListener('touchend', markDragEnd);
  }

  // 純播放專用背景音訊播放器事件
  if (bgPlayer) {
    bgPlayer.addEventListener('timeupdate', () => {
      if (currentPurePlayingAudio && selectedVideoItem && selectedVideoItem.id === currentPurePlayingAudio.id) {
        const cur = bgPlayer.currentTime || 0;
        const dur = bgPlayer.duration || 1;
        const tDisp = document.getElementById('deskMasterVideoTimeDisplay');
        if (tDisp) tDisp.textContent = `${formatTime(cur)} / ${formatTime(dur)}`;
        if (deskSeek && !deskSeek.matches(':active') && !isDraggingDeskSeek) {
          deskSeek.value = (cur / dur) * 100;
        }
      }
    });

    bgPlayer.addEventListener('ended', () => {
      currentPurePlayingAudio = null;
      if (deskSeek) deskSeek.value = 0;
      if (bgAudioBadge) bgAudioBadge.style.display = 'none';
      renderScheduleQueue(currentState);
      renderShotboxPads(currentState);
      renderLibraryDock(currentState);
      syncMediaDock(currentState);
    });
  }

  if (deskSeek) {
    const handleSeekInput = () => {
      const seekPercent = Number(deskSeek.value) / 100;
      const tDisp = document.getElementById('deskMasterVideoTimeDisplay');

      // 1. 若當前素材正在 PGM 播出中，拖動進度條直接推動 PGM 播放器與舞台螢幕！
      const isPgmTarget = (currentState?.activeVideo && selectedVideoItem && currentState.activeVideo.id === selectedVideoItem.id) ||
        (currentState?.activeMedia && selectedVideoItem && currentState.activeMedia.id === selectedVideoItem.id);
      if (isPgmTarget) {
        const pgmVideoEl = document.getElementById('pgmVideoPlayer');
        if (pgmVideoEl) {
          const dur = pgmVideoEl.duration || 1;
          const targetTime = Math.max(0, Math.min(dur, seekPercent * dur));
          pgmVideoEl.currentTime = targetTime;
          if (tDisp) tDisp.textContent = `${formatTime(targetTime)} / ${formatTime(dur)}`;
          dispatchAction('SEEK_PGM_VIDEO', { currentTime: targetTime, isPaused: pgmVideoEl.paused });
        }
        return;
      }

      // 2. 檢查此素材是否正在 PVW 預覽槽中 (長官鐵律：播放控制器跟 Preview 裡面的進度條應該是一樣的)
      const isPvwTarget = (currentState?.pvwVideo && selectedVideoItem && currentState.pvwVideo.id === selectedVideoItem.id) ||
        (currentState?.pvwMedia && selectedVideoItem && currentState.pvwMedia.id === selectedVideoItem.id);

      if (selectedVideoItem && selectedVideoItem.type === 'audio') {
        const dur = (Number.isFinite(bgPlayer?.duration) && bgPlayer.duration > 0)
          ? bgPlayer.duration
          : ((Number.isFinite(pvwVideoEl?.duration) && pvwVideoEl.duration > 0) ? pvwVideoEl.duration : (deskVideoMaster?.duration || 1));
        const targetTime = Math.max(0, Math.min(dur, seekPercent * dur));

        if (bgPlayer) {
          bgPlayer.currentTime = targetTime;
        }
        if (deskVideoMaster) {
          deskVideoMaster.currentTime = targetTime;
        }
        if (tDisp) tDisp.textContent = `${formatTime(targetTime)} / ${formatTime(dur)}`;

        // 若在 PVW 預覽中，播控艙進度條與 Preview 預覽進度條 100% 鏡像連動！
        if (isPvwTarget && pvwVideoEl) {
          pvwVideoEl.currentTime = targetTime;
          if (pvwSeekSlider && !pvwSeekSlider.matches(':active')) {
            pvwSeekSlider.value = deskSeek.value;
          }
          const pvwTimeDisp = document.getElementById('pvwVideoTimeDisplay');
          if (pvwTimeDisp) pvwTimeDisp.textContent = `${formatTime(targetTime)} / ${formatTime(dur)}`;
          dispatchAction('SEEK_PVW_VIDEO', { currentTime: targetTime, isPlaying: !pvwVideoEl.paused });
        }
      } else if (deskVideoMaster) {
        const dur = (Number.isFinite(pvwVideoEl?.duration) && pvwVideoEl.duration > 0 && isPvwTarget)
          ? pvwVideoEl.duration
          : (deskVideoMaster.duration || 1);
        const targetTime = Math.max(0, Math.min(dur, seekPercent * dur));
        deskVideoMaster.currentTime = targetTime;
        if (tDisp) tDisp.textContent = `${formatTime(targetTime)} / ${formatTime(dur)}`;

        // 若在 PVW 預覽中，播控艙進度條與 Preview 預覽進度條 100% 鏡像連動！
        if (isPvwTarget && pvwVideoEl) {
          pvwVideoEl.currentTime = targetTime;
          if (pvwSeekSlider && !pvwSeekSlider.matches(':active')) {
            pvwSeekSlider.value = deskSeek.value;
          }
          const pvwTimeDisp = document.getElementById('pvwVideoTimeDisplay');
          if (pvwTimeDisp) pvwTimeDisp.textContent = `${formatTime(targetTime)} / ${formatTime(dur)}`;
          dispatchAction('SEEK_PVW_VIDEO', { currentTime: targetTime, isPlaying: !pvwVideoEl.paused });
        }
      }
    };

    deskSeek.addEventListener('input', handleSeekInput);
    deskSeek.addEventListener('change', handleSeekInput);
  }

  if (btnDeskSendPvw) {
    btnDeskSendPvw.addEventListener('click', () => {
      if (selectedVideoItem) {
        const deskSeek = document.getElementById('deskMasterVideoSeek');
        const bgPlayer = document.getElementById('bgAudioPlayer');
        const seekPercent = deskSeek ? Number(deskSeek.value) / 100 : 0;

        let currentPlaybackTime = 0;
        let isCurrentlyPlaying = false;

        if (selectedVideoItem.type === 'audio') {
          const dur = (Number.isFinite(bgPlayer?.duration) && bgPlayer.duration > 0)
            ? bgPlayer.duration
            : (deskVideoMaster?.duration || 1);

          if (bgPlayer && !bgPlayer.paused && Number.isFinite(bgPlayer.currentTime)) {
            currentPlaybackTime = bgPlayer.currentTime;
            isCurrentlyPlaying = true;
          } else if (deskVideoMaster && !deskVideoMaster.paused && Number.isFinite(deskVideoMaster.currentTime)) {
            currentPlaybackTime = deskVideoMaster.currentTime;
            isCurrentlyPlaying = true;
          } else if (bgPlayer && Number.isFinite(bgPlayer.currentTime) && bgPlayer.currentTime > 0) {
            currentPlaybackTime = bgPlayer.currentTime;
          } else if (deskVideoMaster && Number.isFinite(deskVideoMaster.currentTime) && deskVideoMaster.currentTime > 0) {
            currentPlaybackTime = deskVideoMaster.currentTime;
          } else {
            currentPlaybackTime = seekPercent * dur;
          }

          dispatchAction('LOAD_MEDIA_PVW', {
            mediaId: selectedVideoItem.id,
            type: 'audio',
            currentTime: currentPlaybackTime,
            isPlaying: isCurrentlyPlaying
          });
        } else {
          const dur = deskVideoMaster?.duration || 1;
          if (deskVideoMaster && !deskVideoMaster.paused && Number.isFinite(deskVideoMaster.currentTime)) {
            currentPlaybackTime = deskVideoMaster.currentTime;
            isCurrentlyPlaying = true;
          } else if (deskVideoMaster && Number.isFinite(deskVideoMaster.currentTime) && deskVideoMaster.currentTime > 0) {
            currentPlaybackTime = deskVideoMaster.currentTime;
          } else {
            currentPlaybackTime = seekPercent * dur;
          }

          dispatchAction('LOAD_PVW_VIDEO', {
            videoId: selectedVideoItem.id,
            currentTime: currentPlaybackTime,
            isPlaying: isCurrentlyPlaying
          });
        }
      }
    });
  }

  if (btnDeskCutLive && deskVideoMaster) {
    btnDeskCutLive.addEventListener('click', () => {
      if (selectedVideoItem) {
        if (selectedVideoItem.type === 'audio') {
          dispatchAction('PLAY_MEDIA_PGM', {
            mediaId: selectedVideoItem.id,
            type: 'audio',
            startTime: deskVideoMaster.currentTime || 0
          });
        } else {
          dispatchAction('PLAY_VIDEO', {
            videoId: selectedVideoItem.id,
            startTime: deskVideoMaster.currentTime || 0
          });
        }
      }
    });
  }

  // 檔案抓取與拖曳加入流程 (方案 1)
  const dropZone = document.getElementById('mediaDropZone');
  const pickBtn = document.getElementById('btnPickMediaFiles');
  const dropInput = document.getElementById('mediaDropFileInput');

  if (pickBtn && dropInput) {
    pickBtn.addEventListener('click', () => dropInput.click());
    dropInput.addEventListener('change', (e) => {
      const files = Array.from(e.target.files || []);
      enqueueFilesForUpload(files);
      dropInput.value = '';
    });
  }

  if (dropZone) {
    ['dragenter', 'dragover'].forEach((eventName) => {
      dropZone.addEventListener(eventName, (e) => {
        e.preventDefault();
        e.stopPropagation();
        dropZone.classList.add('drag-over');
      });
    });

    ['dragleave', 'drop'].forEach((eventName) => {
      dropZone.addEventListener(eventName, (e) => {
        e.preventDefault();
        e.stopPropagation();
        dropZone.classList.remove('drag-over');
      });
    });

    dropZone.addEventListener('drop', (e) => {
      const dt = e.dataTransfer;
      const files = Array.from(dt.files || []);
      enqueueFilesForUpload(files);
    });
  }

  // 廣論查播工作塢 & PGM 網頁舞台播控事件綁定
  document.getElementById('btnPgmWebRewind')?.addEventListener('click', () => sendWebStageControl('seek', -5));
  document.getElementById('btnPgmWebPlayPause')?.addEventListener('click', () => sendWebStageControl('togglePlay'));
  document.getElementById('btnPgmWebForward')?.addEventListener('click', () => sendWebStageControl('seek', 5));

  document.getElementById('chkWebAutoPlayOnCut')?.addEventListener('change', (e) => {
    updateWebStageSettings({ autoPlayOnCut: Boolean(e.target.checked) });
  });

  document.querySelectorAll('.btn-web-text-size').forEach((btn) => {
    btn.addEventListener('click', () => {
      const textSize = btn.dataset.textSize;
      if (textSize) {
        updateWebStageSettings({ textSize });
      }
    });
  });

  document.querySelectorAll('.btn-web-text-step').forEach((btn) => {
    btn.addEventListener('click', () => {
      const textStep = btn.dataset.textStep;
      if (textStep) {
        updateWebStageSettings({ textStep });
      }
    });
  });

  document.getElementById('btnOpenLamrimHelperWin')?.addEventListener('click', async () => {
    try {
      await fetch('/api/web-stage/open-helper', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: 'https://lamrim-study-helper.pages.dev/' })
      });
    } catch { }
  });

  async function submitLamrimImport(mode = 'flow') {
    const textarea = document.getElementById('lamrimCuePasteInput');
    const hint = document.getElementById('lamrimImportHint');
    const rawText = (textarea?.value || '').trim();
    if (!rawText) {
      if (hint) hint.textContent = '⚠️ 請先貼上廣論連結產生器網址、批次課表或 YouTube 連結';
      return;
    }
    try {
      const res = await fetch('/api/web-cues', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ rawText })
      });
      const data = await res.json();
      if (!data.ok) {
        if (hint) hint.textContent = `❌ ${data.error || '匯入失敗'}`;
        return;
      }
      if (textarea) textarea.value = '';
      if (hint) hint.textContent = `✅ 已匯入 ${data.added.length} 筆卡片（共 ${data.cues.length} 筆）`;
      if (data.state) renderState(data.state);
      const firstCue = data.added?.[0];
      if (firstCue && mode === 'pvw') {
        await dispatchAction('LOAD_WEB_PVW', { cueId: firstCue.id });
      } else if (firstCue && mode === 'pgm') {
        await dispatchAction('PLAY_WEB_PGM', { cueId: firstCue.id });
      }
    } catch (err) {
      if (hint) hint.textContent = `❌ 匯入異常：${err.message}`;
    }
  }

  document.getElementById('btnLamrimAddFlow')?.addEventListener('click', () => submitLamrimImport('flow'));
  document.getElementById('btnLamrimAddAndPvw')?.addEventListener('click', () => submitLamrimImport('pvw'));
  document.getElementById('btnLamrimAddAndPgm')?.addEventListener('click', () => submitLamrimImport('pgm'));

  // Phase 2：原生廣論查詢 4 子分頁切換與直上 PVW 查詢綁定
  document.querySelectorAll('.btn-lamrim-subtab').forEach((btn) => {
    btn.addEventListener('click', () => {
      const targetTab = btn.dataset.lamrimSubtab;
      document.querySelectorAll('.btn-lamrim-subtab').forEach((b) => b.classList.toggle('active', b === btn));
      document.querySelectorAll('.lamrim-subpane').forEach((pane) => {
        const match = pane.dataset.lamrimSubpane === targetTab;
        pane.style.display = match ? 'flex' : 'none';
        pane.classList.toggle('active', match);
      });
    });
  });

  document.getElementById('lamrimAudioStartMode')?.addEventListener('change', (e) => {
    const wrap = document.getElementById('lamrimAudioStartTimeWrap');
    if (wrap) wrap.style.display = e.target.value === 'time' ? 'inline-flex' : 'none';
  });
  document.getElementById('lamrimAudioEndMode')?.addEventListener('change', (e) => {
    const wrap = document.getElementById('lamrimAudioEndTimeWrap');
    if (wrap) wrap.style.display = e.target.value === 'time' ? 'inline-flex' : 'none';
  });

  // 各版本的頁數上限（原站實測：廣論 560 頁；備覽 252 頁）。行數不寫死，交給原站回報。
  const LAMRIM_COURSE_RULES = {
    gl1: { maxPage: 560, pageQuery: true },
    fengshan: { maxPage: 560, pageQuery: true },
    nv1991: { maxPage: 252, pageQuery: true },
    nv2000: { maxPage: 252, pageQuery: true, hint: '2000 年版僅收錄 40 卷，錄音對照約至第 113 頁，之後的頁數可能查無錄音' },
    ggl: { pageQuery: false },
    sam: { pageQuery: false },
    vip: { pageQuery: false }
  };
  const LAMRIM_PAGE_DEFAULT_HINT = '支援 LL3 倒數行，查完自動入列並直送左窗預監 (PVW)';

  function applyLamrimCourseUi() {
    const course = document.getElementById('lamrimCourseSelect')?.value || 'gl1';
    const rule = LAMRIM_COURSE_RULES[course] || LAMRIM_COURSE_RULES.gl1;
    // 老師系列沒有課本頁行／原文，隱藏這兩個子分頁，並自動切到音檔
    ['page', 'text'].forEach((name) => {
      const tabBtn = document.querySelector(`.btn-lamrim-subtab[data-lamrim-subtab="${name}"]`);
      if (tabBtn) tabBtn.style.display = rule.pageQuery ? '' : 'none';
    });
    if (!rule.pageQuery) {
      const active = document.querySelector('.btn-lamrim-subtab.active');
      const cur = active?.dataset.lamrimSubtab;
      if (cur === 'page' || cur === 'text') {
        document.querySelector('.btn-lamrim-subtab[data-lamrim-subtab="audio"]')?.click();
      }
    }
    ['lamrimP1', 'lamrimP2'].forEach((id) => {
      const el = document.getElementById(id);
      if (!el || !rule.maxPage) return;
      el.max = String(rule.maxPage);
      el.placeholder = `1~${rule.maxPage}`;
      if (Number(el.value) > rule.maxPage) el.value = String(rule.maxPage);
    });
    const statusEl = document.getElementById('lamrimQueryStatusPage');
    if (statusEl) {
      const range = rule.maxPage ? `頁數 1~${rule.maxPage}。` : '';
      statusEl.textContent = `${range}${rule.hint ? rule.hint + '。' : LAMRIM_PAGE_DEFAULT_HINT}`;
    }
  }
  document.getElementById('lamrimCourseSelect')?.addEventListener('change', applyLamrimCourseUi);
  applyLamrimCourseUi();

  async function runNativeLamrimQuery(tab, statusElId, btnElId) {
    const course = document.getElementById('lamrimCourseSelect')?.value || 'gl1';
    const rule = LAMRIM_COURSE_RULES[course] || LAMRIM_COURSE_RULES.gl1;
    const statusEl = document.getElementById(statusElId);
    const btnEl = document.getElementById(btnElId);
    const payload = { course, tab, sendToPvw: true };

    if (tab === 'page') {
      payload.p1 = document.getElementById('lamrimP1')?.value || '';
      payload.l1 = document.getElementById('lamrimL1')?.value || '';
      payload.p2 = document.getElementById('lamrimP2')?.value || payload.p1;
      payload.l2 = document.getElementById('lamrimL2')?.value || payload.l1;
      if (!payload.p1 || !payload.l1) {
        if (statusEl) statusEl.textContent = '⚠️ 請填寫起始頁碼與行數';
        return;
      }
      if (rule.maxPage) {
        const bad = [payload.p1, payload.p2].find((p) => !(Number(p) >= 1 && Number(p) <= rule.maxPage));
        if (bad !== undefined) {
          if (statusEl) statusEl.textContent = `⚠️ 此版本只有第 1～${rule.maxPage} 頁，請修改頁碼（目前：${bad}）`;
          return;
        }
      }
    } else if (tab === 'text') {
      payload.startText = (document.getElementById('lamrimStartText')?.value || '').trim();
      payload.endText = (document.getElementById('lamrimEndText')?.value || '').trim();
      if (payload.startText.length < 3) {
        if (statusEl) statusEl.textContent = '⚠️ 起始文字至少需要輸入 3 個字';
        return;
      }
    } else if (tab === 'audio') {
      payload.audioFrom = (document.getElementById('lamrimAudioFrom')?.value || '').trim();
      payload.startMode = document.getElementById('lamrimAudioStartMode')?.value || 'head';
      payload.startMinutes = document.getElementById('lamrimAudioStartMin')?.value || '00';
      payload.startSeconds = document.getElementById('lamrimAudioStartSec')?.value || '00.0';
      payload.endFile = document.getElementById('lamrimAudioEndFile')?.value || '0';
      payload.endMode = document.getElementById('lamrimAudioEndMode')?.value || 'tail';
      payload.endMinutes = document.getElementById('lamrimAudioEndMin')?.value || '10';
      payload.endSeconds = document.getElementById('lamrimAudioEndSec')?.value || '00.0';
      if (!payload.audioFrom) {
        if (statusEl) statusEl.textContent = '⚠️ 請輸入起始帶號（例如 43B）';
        return;
      }
    }

    const origLabel = btnEl ? btnEl.textContent : '';
    if (btnEl) {
      btnEl.disabled = true;
      btnEl.textContent = '⏳ 查詢中...';
    }
    if (statusEl) statusEl.textContent = '⏳ 正在向廣論引擎查詢並送入預覽 (PVW)...';

    try {
      const res = await fetch('/api/lamrim/query', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      const data = await res.json();
      if (!data.ok) {
        if (statusEl) statusEl.textContent = `❌ ${data.error || '查無結果'}`;
      } else {
        if (data.state) renderState(data.state);
        if (statusEl) statusEl.textContent = `✅ 已送入預覽 (PVW)：${data.cue?.title || ''}`;
      }
    } catch (err) {
      if (statusEl) statusEl.textContent = `❌ 查詢失敗：${err.message}`;
    } finally {
      if (btnEl) {
        btnEl.disabled = false;
        btnEl.textContent = origLabel;
      }
    }
  }

  document.getElementById('btnLamrimQueryPage')?.addEventListener('click', () => runNativeLamrimQuery('page', 'lamrimQueryStatusPage', 'btnLamrimQueryPage'));
  document.getElementById('btnLamrimQueryText')?.addEventListener('click', () => runNativeLamrimQuery('text', 'lamrimQueryStatusText', 'btnLamrimQueryText'));
  document.getElementById('btnLamrimQueryAudio')?.addEventListener('click', () => runNativeLamrimQuery('audio', 'lamrimQueryStatusAudio', 'btnLamrimQueryAudio'));

  ['lamrimP1', 'lamrimL1', 'lamrimP2', 'lamrimL2'].forEach((id) => {
    document.getElementById(id)?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') runNativeLamrimQuery('page', 'lamrimQueryStatusPage', 'btnLamrimQueryPage');
    });
  });
  ['lamrimStartText', 'lamrimEndText'].forEach((id) => {
    document.getElementById(id)?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') runNativeLamrimQuery('text', 'lamrimQueryStatusText', 'btnLamrimQueryText');
    });
  });
  document.getElementById('lamrimAudioFrom')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') runNativeLamrimQuery('audio', 'lamrimQueryStatusAudio', 'btnLamrimQueryAudio');
  });

  // 🩺 黑盒子：操作全程常駐紀錄，出問題按一下打包
  initBlackboxRecorder();

  // 大慈恩 12 系列原生播控與建卡事件綁定（淡紅 PGM / 淡綠 PVW 雙分頁各自獨立）
  document.getElementById('btnAmrtfSlotPgm')?.addEventListener('click', () => setAmrtfDockTarget('pgm'));
  document.getElementById('btnAmrtfSlotPvw')?.addEventListener('click', () => setAmrtfDockTarget('pvw'));

  // PGM 監看框下方快捷鈕永遠控制現場 PGM
  document.getElementById('btnPgmAmrtfRewind')?.addEventListener('click', () => sendAmrtfCommand('rewind_5s', {}, 'pgm'));
  document.getElementById('btnPgmAmrtfPlayPause')?.addEventListener('click', () => sendAmrtfCommand('toggle_play', {}, 'pgm'));
  document.getElementById('btnPgmAmrtfForward')?.addEventListener('click', () => sendAmrtfCommand('forward_5s', {}, 'pgm'));

  // 🖱️ 雙監視器 (PVW/PGM) 互動鎖、右下角 PiP 避讓收合、左鍵座標穿透與滾輪捲動綁定
  document.getElementById('btnPvwMouseLock')?.addEventListener('click', () => {
    dispatchAction('TOGGLE_MONITOR_MOUSE_LOCK', { slot: 'pvw' });
  });
  document.getElementById('btnPgmMouseLock')?.addEventListener('click', () => {
    dispatchAction('TOGGLE_MONITOR_MOUSE_LOCK', { slot: 'pgm' });
  });

  [
    { id: 'btnPvwDocFitPage', slot: 'pvw' },
    { id: 'btnPvwDocFitWidth', slot: 'pvw' },
    { id: 'btnPvwDocFitFull', slot: 'pvw' },
    { id: 'btnPgmDocFitPage', slot: 'pgm' },
    { id: 'btnPgmDocFitWidth', slot: 'pgm' },
    { id: 'btnPgmDocFitFull', slot: 'pgm' }
  ].forEach(({ id, slot }) => {
    const btn = document.getElementById(id);
    btn?.addEventListener('click', (e) => {
      e.stopPropagation();
      dispatchAction('DOC_SET_VIEW_MODE', { slot, viewMode: btn.dataset.mode });
    });
  });
  document.getElementById('btnPvwDocZoomReset')?.addEventListener('click', (e) => {
    e.stopPropagation();
    dispatchAction('DOC_RESET_ZOOM', { slot: 'pvw' });
  });
  document.getElementById('btnPgmDocZoomReset')?.addEventListener('click', (e) => {
    e.stopPropagation();
    dispatchAction('DOC_RESET_ZOOM', { slot: 'pgm' });
  });

  document.getElementById('btnPvwPipToggle')?.addEventListener('click', (e) => {
    e.stopPropagation();
    dispatchAction('TOGGLE_MONITOR_PIP', { slot: 'pvw' });
  });
  document.getElementById('btnPgmPipToggle')?.addEventListener('click', (e) => {
    e.stopPropagation();
    dispatchAction('TOGGLE_MONITOR_PIP', { slot: 'pgm' });
  });

  document.getElementById('pvwNextPip')?.addEventListener('click', (e) => {
    if (e.target.closest('.btn-pip-collapse')) return;
    e.stopPropagation();
    dispatchAction('PVW_NEXT');
  });
  document.getElementById('pgmNextPip')?.addEventListener('click', (e) => {
    if (e.target.closest('.btn-pip-collapse')) return;
    e.stopPropagation();
    dispatchAction('PGM_NEXT');
  });

  function triggerMonitorRipple(slot, localX, localY, { isBlankGuard = false } = {}) {
    const ripple = document.getElementById(slot === 'pgm' ? 'pgmClickRipple' : 'pvwClickRipple');
    if (!ripple) return;
    ripple.classList.remove('is-active', 'is-pgm-ripple', 'is-blank-guard');
    ripple.style.left = `${Math.round(localX)}px`;
    ripple.style.top = `${Math.round(localY)}px`;
    // 強制重排確保連續點擊都能重播動畫
    void ripple.offsetWidth;
    if (slot === 'pgm') ripple.classList.add('is-pgm-ripple');
    if (isBlankGuard) ripple.classList.add('is-blank-guard');
    ripple.classList.add('is-active');
  }

  function nudgeMonitorLockButton(slot) {
    const btn = document.getElementById(slot === 'pgm' ? 'btnPgmMouseLock' : 'btnPvwMouseLock');
    if (!btn) return;
    btn.classList.remove('is-lock-nudge');
    void btn.offsetWidth;
    btn.classList.add('is-lock-nudge');
    setTimeout(() => btn.classList.remove('is-lock-nudge'), 520);
  }

  function bindSingleMonitorStageMouse(slot) {
    const box = document.getElementById(slot === 'pgm' ? 'pgmStageBox' : 'pvwStageBox');
    const img = document.getElementById(slot === 'pgm' ? 'pgmPreviewImg' : 'pvwPreviewImg');
    if (!box) return;

    // 徹底攔截右鍵選單，防止大螢幕或主控台誤彈白色選單
    box.addEventListener('contextmenu', (e) => {
      e.preventDefault();
    });

    box.addEventListener('click', async (e) => {
      if (
        e.target.closest('.next-slide-pip') ||
        e.target.closest('button') ||
        e.target.closest('input') ||
        e.target.closest('.dsk-overlay-item') ||
        dskActiveDrag
      ) {
        return;
      }
      if (!currentState) return;

      const rect = box.getBoundingClientRect();
      const natW = (img && img.style.display !== 'none' && img.naturalWidth > 0) ? img.naturalWidth : 1920;
      const natH = (img && img.style.display !== 'none' && img.naturalHeight > 0) ? img.naturalHeight : 1080;

      const pt = computeContainedContentNormalizedPoint({
        clientX: e.clientX,
        clientY: e.clientY,
        boxLeft: rect.left,
        boxTop: rect.top,
        boxWidth: rect.width,
        boxHeight: rect.height,
        contentWidth: natW,
        contentHeight: natH
      });

      const decision = resolveMonitorMouseDecision({
        state: currentState,
        slot,
        eventType: 'click',
        normX: pt.normX,
        normY: pt.normY,
        insideContent: pt.insideContent
      });

      if (!decision.allowed) {
        if (
          decision.reason === 'locked' &&
          (decision.engine === 'ppt' || decision.engine === 'doc' || decision.engine === 'amrtf' || decision.engine === 'web')
        ) {
          nudgeMonitorLockButton(slot);
        }
        return;
      }

      if (decision.engine === 'doc') return;

      const localX = e.clientX - rect.left;
      const localY = e.clientY - rect.top;
      triggerMonitorRipple(slot, localX, localY);

      const res = await sendMonitorMouseEvent({
        slot,
        eventType: 'click',
        normX: decision.normX,
        normY: decision.normY,
        insideContent: true
      });
      if (decision.engine === 'ppt' && res && res.hit === false) {
        triggerMonitorRipple(slot, localX, localY, { isBlankGuard: true });
      }
    });

    let wheelDeltaAcc = 0;
    let wheelTimer = null;
    let lastWheelNormX = 0.5;
    let lastWheelNormY = 0.5;
    let docWheelTimer = null;
    let pendingDocZoomTarget = null;
    let docDragState = null;

    box.addEventListener('dblclick', (e) => {
      if (!currentState) return;
      if (
        e.target.closest('.next-slide-pip') ||
        e.target.closest('button') ||
        e.target.closest('input') ||
        e.target.closest('.dsk-overlay-item')
      ) {
        return;
      }
      const slotState = slot === 'pgm' ? currentState.pgm : currentState.pvw;
      const isPgmBlocked = slot === 'pgm' && !currentState.monitorMouse?.pgmInteractive;
      if (!slotState || !isDocType(slotState.type)) return;
      if (slot === 'pgm' && currentState.outputMode !== 'doc') return;
      if (slot === 'pvw' && (currentState.pvwMedia || currentState.pvwVideo)) return;
      if (isPgmBlocked) {
        nudgeMonitorLockButton(slot);
        return;
      }
      dispatchAction('DOC_RESET_ZOOM', { slot });
    });

    box.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || !currentState) return;
      if (
        e.target.closest('.next-slide-pip') ||
        e.target.closest('button') ||
        e.target.closest('input') ||
        e.target.closest('.dsk-overlay-item') ||
        dskActiveDrag
      ) {
        return;
      }
      const slotState = slot === 'pgm' ? currentState.pgm : currentState.pvw;
      if (!slotState || !isDocType(slotState.type)) return;
      if (slot === 'pgm' && currentState.outputMode !== 'doc') return;
      if (slot === 'pvw' && (currentState.pvwMedia || currentState.pvwVideo)) return;
      const isInteractive = slot === 'pgm' ? currentState.monitorMouse?.pgmInteractive : currentState.monitorMouse?.pvwInteractive;
      if (!isInteractive) {
        nudgeMonitorLockButton(slot);
        return;
      }
      if ((Number(slotState.zoom) || 1) <= 1.001) return;

      e.preventDefault();
      box.classList.add('is-doc-dragging');
      try { box.setPointerCapture?.(e.pointerId); } catch {}
      const rectScale = Math.max(0.05, Math.min(box.clientWidth / DOC_CANVAS_WIDTH, box.clientHeight / DOC_CANVAS_HEIGHT));
      docDragState = {
        pointerId: e.pointerId,
        startX: e.clientX,
        startY: e.clientY,
        startPanX: Number(slotState.panX) || 0,
        startPanY: Number(slotState.panY) || 0,
        zoom: Number(slotState.zoom) || 1,
        rectScale,
        lastSentAt: 0,
        latestPanX: Number(slotState.panX) || 0,
        latestPanY: Number(slotState.panY) || 0
      };
    });

    box.addEventListener('pointermove', (e) => {
      if (!docDragState || !currentState) return;
      const slotState = slot === 'pgm' ? currentState.pgm : currentState.pvw;
      if (!slotState || !isDocType(slotState.type)) return;
      const dxCanvas = (e.clientX - docDragState.startX) / docDragState.rectScale;
      const dyCanvas = (e.clientY - docDragState.startY) / docDragState.rectScale;
      const nextPanX = docDragState.startPanX + dxCanvas;
      const nextPanY = docDragState.startPanY + dyCanvas;
      docDragState.latestPanX = nextPanX;
      docDragState.latestPanY = nextPanY;

      const docStageEl = document.getElementById(slot === 'pgm' ? 'pgmDocStage' : 'pvwDocStage');
      if (docStageEl) {
        renderDocStageInto(docStageEl, { ...slotState, panX: nextPanX, panY: nextPanY });
      }
      const now = Date.now();
      if (now - docDragState.lastSentAt >= 65) {
        docDragState.lastSentAt = now;
        dispatchAction('DOC_SET_ZOOM_PAN', {
          slot,
          zoom: docDragState.zoom,
          panX: nextPanX,
          panY: nextPanY
        });
      }
    });

    const finishDocDrag = () => {
      if (!docDragState) return;
      const d = docDragState;
      docDragState = null;
      box.classList.remove('is-doc-dragging');
      dispatchAction('DOC_SET_ZOOM_PAN', {
        slot,
        zoom: d.zoom,
        panX: d.latestPanX,
        panY: d.latestPanY
      });
    };
    box.addEventListener('pointerup', finishDocDrag);
    box.addEventListener('pointercancel', finishDocDrag);

    box.addEventListener('wheel', (e) => {
      if (!currentState) return;
      if (e.target.closest('.dsk-overlay-item') && canEditMonitorOverlay({ state: currentState, slot, activeDockTab: currentDockTab })) {
        return;
      }
      const rawDelta = Math.round(e.deltaY * 1.4);
      const decision = resolveMonitorMouseDecision({
        state: currentState,
        slot,
        eventType: 'wheel',
        deltaY: rawDelta || (e.deltaY > 0 ? 1 : -1)
      });
      if (!decision.allowed) {
        if (decision.reason === 'locked' && decision.engine === 'doc') {
          nudgeMonitorLockButton(slot);
        }
        return;
      }

      e.preventDefault();
      const rect = box.getBoundingClientRect();
      const isDocEngine = decision.action === 'DOC_WHEEL_ZOOM';
      const natW = (!isDocEngine && img && img.style.display !== 'none' && img.naturalWidth > 0) ? img.naturalWidth : DOC_CANVAS_WIDTH;
      const natH = (!isDocEngine && img && img.style.display !== 'none' && img.naturalHeight > 0) ? img.naturalHeight : DOC_CANVAS_HEIGHT;
      const pt = computeContainedContentNormalizedPoint({
        clientX: e.clientX,
        clientY: e.clientY,
        boxLeft: rect.left,
        boxTop: rect.top,
        boxWidth: rect.width,
        boxHeight: rect.height,
        contentWidth: natW,
        contentHeight: natH
      });
      if (pt.insideContent && pt.normX !== null && pt.normY !== null) {
        lastWheelNormX = pt.normX;
        lastWheelNormY = pt.normY;
      }

      if (isDocEngine) {
        const slotState = slot === 'pgm' ? currentState.pgm : currentState.pvw;
        const baseZoom = pendingDocZoomTarget !== null ? pendingDocZoomTarget : (Number(slotState?.zoom) || 1);
        const steps = Math.max(-3, Math.min(3, -(e.deltaY || 0) / 100));
        const factor = steps !== 0 ? Math.pow(1.18, steps) : (e.deltaY < 0 ? 1.18 : 1 / 1.18);
        pendingDocZoomTarget = Math.min(4.0, Math.max(1.0, Math.round(baseZoom * factor * 1000) / 1000));
        if (!docWheelTimer) {
          docWheelTimer = setTimeout(() => {
            const zTarget = pendingDocZoomTarget;
            pendingDocZoomTarget = null;
            docWheelTimer = null;
            if (zTarget !== null) {
              dispatchAction('DOC_SET_ZOOM_PAN', {
                slot,
                targetZoom: zTarget,
                cursorNormX: lastWheelNormX,
                cursorNormY: lastWheelNormY
              });
            }
          }, 30);
        }
        return;
      }

      wheelDeltaAcc += decision.deltaY;
      if (!wheelTimer) {
        wheelTimer = setTimeout(() => {
          const dy = wheelDeltaAcc;
          wheelDeltaAcc = 0;
          wheelTimer = null;
          if (dy !== 0) {
            sendMonitorMouseEvent({
              slot,
              eventType: 'wheel',
              deltaY: dy,
              normX: lastWheelNormX,
              normY: lastWheelNormY
            });
          }
        }, 85);
      }
    }, { passive: false });
  }

  bindSingleMonitorStageMouse('pvw');
  bindSingleMonitorStageMouse('pgm');

  // 工作塢控制項：操作目前選中的分頁（PGM 淡紅 或 PVW 淡綠）
  document.getElementById('btnAmrtfDockRewind')?.addEventListener('click', () => sendAmrtfCommand('rewind_5s'));
  document.getElementById('btnAmrtfDockPlayPause')?.addEventListener('click', () => sendAmrtfCommand('toggle_play'));
  document.getElementById('btnAmrtfDockForward')?.addEventListener('click', () => sendAmrtfCommand('forward_5s'));
  document.getElementById('btnAmrtfFontDown')?.addEventListener('click', () => sendAmrtfCommand('font_down'));
  document.getElementById('btnAmrtfFontUp')?.addEventListener('click', () => sendAmrtfCommand('font_up'));

  document.querySelectorAll('.btn-amrtf-theme').forEach((btn) => {
    btn.addEventListener('click', () => updateAmrtfSettings({ theme: btn.dataset.amrtfTheme }));
  });
  document.getElementById('amrtfScrollModeSelect')?.addEventListener('change', (e) => {
    updateAmrtfSettings({ scrollMode: Number(e.target.value) });
  });
  document.getElementById('chkAmrtfSpeechMode')?.addEventListener('change', (e) => {
    updateAmrtfSettings({ speechMode: Boolean(e.target.checked) });
  });
  document.getElementById('amrtfRateSelect')?.addEventListener('change', (e) => {
    updateAmrtfSettings({ playbackRate: Number(e.target.value) || 1.0 });
  });
  document.getElementById('btnAmrtfToggleVideoFrame')?.addEventListener('click', () => {
    const slotState = getCurrentAmrtfSlotState(currentState);
    if (slotState?.activeCueId && slotState?.engineType === 'audio') return;
    const cur = Boolean(slotState?.showVideoFrame);
    updateAmrtfSettings({ showVideoFrame: !cur });
  });
  document.getElementById('btnAmrtfSaveDefault')?.addEventListener('click', async () => {
    const btn = document.getElementById('btnAmrtfSaveDefault');
    const hintEl = document.getElementById('amrtfDockStatusHint');
    const slotState = getCurrentAmrtfSlotState(currentState);
    const hasCue = Boolean(slotState?.activeCueId);
    const payload = {
      target: currentAmrtfDockTarget,
      theme: slotState?.theme || 'dark',
      fontScale: Number(slotState?.fontScale) || 1.0,
      scrollMode: Number(slotState?.scrollMode ?? 1),
      speechMode: slotState?.speechMode !== false,
      showVideoFrame: Boolean(slotState?.showVideoFrame),
      playbackRate: Number(slotState?.playbackRate) || 1.0,
      ...(hasCue ? { engineType: slotState.engineType } : {})
    };
    if (btn) btn.disabled = true;
    try {
      const res = await fetch('/api/amrtf/default-style', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      const data = await res.json();
      if (data?.ok) {
        if (data.state) {
          syncTextDefaultStyleFromState(data.state);
          renderState(data.state);
        }
        if (btn) {
          btn.textContent = '✅ 已設預設';
          btn.classList.add('is-saved-flash');
          setTimeout(() => {
            btn.textContent = '📌 設為預設';
            btn.classList.remove('is-saved-flash');
          }, 1800);
        }
        if (hintEl) {
          hintEl.textContent = '✅ 已將目前格式設為永久預設樣式（重開軟體不消失，僅套用於之後新增的講次）';
        }
      }
    } catch (err) {
      if (hintEl) hintEl.textContent = `❌ 儲存預設失敗：${err.message}`;
    } finally {
      if (btn) btn.disabled = false;
    }
  });
  document.getElementById('amrtfSeekSlider')?.addEventListener('change', (e) => {
    sendAmrtfCommand('seek', { seconds: Number(e.target.value) || 0 });
  });
  const syncAmrtfIntervalRangeToServer = () => {
    const startSec = parseFloat(document.getElementById('amrtfIntervalStartSelect')?.value) || 0;
    const endSec = parseFloat(document.getElementById('amrtfIntervalEndSelect')?.value) || 0;
    updateAmrtfSettings({ intervalStart: startSec, intervalEnd: endSec });
  };
  document.getElementById('amrtfIntervalStartSelect')?.addEventListener('change', () => {
    updateAmrtfIntervalConstraints('start');
    syncAmrtfIntervalRangeToServer();
  });
  document.getElementById('amrtfIntervalEndSelect')?.addEventListener('change', () => {
    updateAmrtfIntervalConstraints('end');
    syncAmrtfIntervalRangeToServer();
  });
  document.getElementById('btnAmrtfPlayInterval')?.addEventListener('click', () => {
    const slotState = getCurrentAmrtfSlotState(currentState);
    const isIntervalActive = Boolean(slotState?.interval?.enabled);
    if (isIntervalActive) {
      sendAmrtfCommand('stop_interval');
      return;
    }
    const startSec = parseFloat(document.getElementById('amrtfIntervalStartSelect')?.value) || 0;
    const endSec = parseFloat(document.getElementById('amrtfIntervalEndSelect')?.value) || 0;
    const fallbackEnd = Number(slotState?.duration) || (startSec + 60);
    const finalEnd = endSec > startSec ? endSec : Math.max(startSec + 1, fallbackEnd);
    sendAmrtfCommand('play_interval', { start: startSec, end: finalEnd, loop: false });
  });

  // ── 官網最新講次記錄 / 輸入驗證 / 講次清單（資料由 /api/amrtf/series/<id> 提供，邏輯在 core/amrtf-lesson-logic.mjs）
  const amrtfSeriesInfoCache = {};
  let amrtfSeriesLoadToken = 0;

  function currentAmrtfSeries() {
    return getAmrtfSeries(document.getElementById('amrtfSeriesSelect')?.value || 'ggl');
  }

  function amrtfInfoForValidation(info) {
    if (!info) return null;
    return { ...info, lessonNumbers: (info.lessons || []).map((l) => l.n) };
  }

  function formatAmrtfFetchedAt(ts) {
    if (!ts) return '';
    const d = new Date(ts);
    const p = (x) => String(x).padStart(2, '0');
    return `${d.getMonth() + 1}/${d.getDate()} ${p(d.getHours())}:${p(d.getMinutes())}`;
  }

  function refreshAmrtfValidationUi() {
    const series = currentAmrtfSeries();
    const info = amrtfSeriesInfoCache[series.id] || null;
    const inputEl = document.getElementById('amrtfLessonInput');
    const lineEl = document.getElementById('amrtfSeriesInfoLine');
    const btn = document.getElementById('btnAmrtfAddCue');
    const val = validateLessonInput(series, inputEl?.value || '', amrtfInfoForValidation(info));
    let text;
    let level;
    if (series.mode === 'slug' && info?.works) {
      const when = info.fetchedAt ? `${formatAmrtfFetchedAt(info.fetchedAt)} 更新` : '內建記錄';
      text = `${info.fresh ? '✅' : '⚠️'} 官網目錄列出 ${info.works.length} 部作品（${when}）— 請從下拉選擇，或貼網址`;
      level = info.fresh ? 'ok' : 'warn';
    } else if (info && info.supported === false) {
      text = '此系列沒有講次目錄，請直接貼上網址或代號';
      level = 'none';
    } else if (info === null) {
      text = '⏳ 正在讀取官網最新講次…';
      level = 'none';
    } else if (val.message && (val.level === 'error' || val.level === 'warn')) {
      text = `${val.level === 'error' ? '⛔' : '⚠️'} ${val.message}`;
      level = val.level;
    } else if (info.latestN === null || info.latestN === undefined) {
      text = '⚠️ 尚未取得官網最新講次，仍可送出';
      level = 'warn';
    } else if (info.fresh) {
      text = `✅ 官網目前最新到${formatLatest(series, info.latestN)}（${formatAmrtfFetchedAt(info.fetchedAt)} 更新）`;
      level = 'ok';
    } else {
      const when = info.fetchedAt ? `${formatAmrtfFetchedAt(info.fetchedAt)} 的記錄` : '內建記錄';
      text = `⚠️ 離線或尚未更新：${when}最新到${formatLatest(series, info.latestN)}，仍可送出`;
      level = 'warn';
    }
    if (lineEl) {
      lineEl.textContent = text;
      lineEl.dataset.level = level;
      lineEl.title = info?.lastError ? `上次更新失敗：${info.lastError}` : '';
    }
    if (btn) {
      const blocked = Boolean((inputEl?.value || '').trim()) && !val.allowSend;
      btn.disabled = blocked;
      btn.title = blocked ? val.message : '';
    }
    return val;
  }

  async function loadAmrtfSeriesInfo(seriesId) {
    const token = ++amrtfSeriesLoadToken;
    try {
      const quick = await (await fetch(`/api/amrtf/series/${encodeURIComponent(seriesId)}?lessons=1`)).json();
      if (quick.ok) amrtfSeriesInfoCache[seriesId] = quick.info;
    } catch { /* 離線仍可用 */ }
    if (token === amrtfSeriesLoadToken) { renderAmrtfWorkSelect(); refreshAmrtfValidationUi(); }
    // 過期或只有種子資料時，請伺服器重抓官網（最多等 8 秒）
    const cached = amrtfSeriesInfoCache[seriesId];
    if (!cached || !cached.fresh) {
      try {
        const fresh = await (await fetch(`/api/amrtf/series/${encodeURIComponent(seriesId)}?lessons=1&refresh=1`)).json();
        if (fresh.ok) amrtfSeriesInfoCache[seriesId] = fresh.info;
      } catch { /* 保留舊資料 */ }
      if (token === amrtfSeriesLoadToken) { renderAmrtfWorkSelect(); refreshAmrtfValidationUi(); }
      renderAmrtfLessonPanel();
    }
  }

  // 代號型系列（功德花海）：下拉選作品，選取後填入代號；輸入框仍可貼網址
  function renderAmrtfWorkSelect() {
    const select = document.getElementById('amrtfWorkSelect');
    if (!select) return;
    const series = currentAmrtfSeries();
    const works = series.mode === 'slug' ? amrtfSeriesInfoCache[series.id]?.works || [] : [];
    select.style.display = works.length ? '' : 'none';
    select.replaceChildren(new Option('— 選擇作品 —', ''), ...works.map((w) => new Option(w.title, w.code)));
    const typed = (document.getElementById('amrtfLessonInput')?.value || '').trim();
    select.value = works.some((w) => w.code === typed) ? typed : '';
  }

  function applyAmrtfSeriesUi() {
    const series = currentAmrtfSeries();
    const inputEl = document.getElementById('amrtfLessonInput');
    if (inputEl) {
      inputEl.value = '';
      inputEl.placeholder = series.mode === 'slug' ? '或貼大慈恩網址' : `講次（${series.placeholder} / 貼網址）`;
    }
    renderAmrtfWorkSelect();
    const panel = document.getElementById('amrtfLessonPanel');
    if (panel) panel.style.display = 'none';
    const listBtn = document.getElementById('btnAmrtfLessonList');
    if (listBtn) listBtn.style.display = series.mode === 'slug' ? 'none' : '';
    refreshAmrtfValidationUi();
    loadAmrtfSeriesInfo(series.id);
  }

  function pickAmrtfLesson(n) {
    const series = currentAmrtfSeries();
    const inputEl = document.getElementById('amrtfLessonInput');
    if (inputEl) inputEl.value = n === 0 ? '0' : lessonLabel(series, n);
    const panel = document.getElementById('amrtfLessonPanel');
    if (panel) panel.style.display = 'none';
    refreshAmrtfValidationUi();
    inputEl?.focus();
  }

  let amrtfOpenVolume = -1;
  function renderAmrtfLessonPanel() {
    const panel = document.getElementById('amrtfLessonPanel');
    const body = document.getElementById('amrtfLessonBody');
    if (!panel || !body || panel.style.display === 'none') return;
    const series = currentAmrtfSeries();
    const info = amrtfSeriesInfoCache[series.id];
    const lessons = info?.lessons || [];
    body.textContent = '';
    if (!lessons.length) {
      const empty = document.createElement('div');
      empty.className = 'amrtf-lesson-sec-title';
      empty.textContent = '尚無講次清單（需連上官網後才會建立），可直接輸入講次';
      body.appendChild(empty);
      return;
    }
    const mkRow = (it) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'amrtf-lesson-row';
      b.dataset.lessonN = String(it.n);
      const strong = document.createElement('b');
      strong.textContent = lessonLabel(series, it.n);
      b.appendChild(strong);
      b.appendChild(document.createTextNode(it.title || it.chapter || ''));
      if (it.title && it.chapter) {
        const sm = document.createElement('small');
        sm.textContent = it.chapter;
        b.appendChild(sm);
      }
      b.addEventListener('click', () => pickAmrtfLesson(it.n));
      return b;
    };
    const keyword = (document.getElementById('amrtfSearchInput')?.value || '').trim();
    if (keyword) {
      const hits = searchLessons(series, lessons, keyword, 60);
      const t = document.createElement('div');
      t.className = 'amrtf-lesson-sec-title';
      t.textContent = hits.length ? `搜尋結果（${hits.length}${hits.length >= 60 ? '+' : ''} 筆）` : '找不到符合的講次';
      body.appendChild(t);
      hits.forEach((it) => body.appendChild(mkRow(it)));
      return;
    }
    const t1 = document.createElement('div');
    t1.className = 'amrtf-lesson-sec-title';
    t1.textContent = '最新 10 講（新→舊）';
    body.appendChild(t1);
    const chips = document.createElement('div');
    chips.className = 'amrtf-lesson-chips';
    pickRecentLessons(lessons, 10).forEach((it) => {
      const c = document.createElement('button');
      c.type = 'button';
      c.className = 'amrtf-lesson-chip';
      c.title = it.title || it.chapter || '';
      const strong = document.createElement('b');
      strong.textContent = lessonLabel(series, it.n);
      c.appendChild(strong);
      c.appendChild(document.createTextNode((it.title || it.chapter || '').slice(0, 12)));
      c.addEventListener('click', () => pickAmrtfLesson(it.n));
      chips.appendChild(c);
    });
    body.appendChild(chips);
    const t2 = document.createElement('div');
    t2.className = 'amrtf-lesson-sec-title';
    t2.textContent = '依卷瀏覽（一次展開一卷）';
    body.appendChild(t2);
    groupLessonsByVolume(lessons).forEach((g, idx) => {
      const head = document.createElement('button');
      head.type = 'button';
      head.className = 'amrtf-vol-head';
      const nm = document.createElement('span');
      nm.textContent = g.name;
      const rg = document.createElement('span');
      rg.textContent = g.from === g.to ? lessonLabel(series, g.from) : `${lessonLabel(series, g.from)}～${lessonLabel(series, g.to)}`;
      head.appendChild(nm);
      head.appendChild(rg);
      const list = document.createElement('div');
      list.className = 'amrtf-vol-items' + (idx === amrtfOpenVolume ? ' open' : '');
      list.dataset.volIdx = String(idx);
      g.items.forEach((it) => list.appendChild(mkRow(it)));
      head.addEventListener('click', () => {
        const willOpen = !list.classList.contains('open');
        body.querySelectorAll('.amrtf-vol-items.open').forEach((el) => el.classList.remove('open'));
        amrtfOpenVolume = willOpen ? idx : -1;
        if (willOpen) list.classList.add('open');
      });
      body.appendChild(head);
      body.appendChild(list);
    });
  }

  function gotoAmrtfLesson() {
    const series = currentAmrtfSeries();
    const info = amrtfSeriesInfoCache[series.id];
    const raw = document.getElementById('amrtfGotoInput')?.value || '';
    const n = inputToLessonNumber(series, raw);
    const body = document.getElementById('amrtfLessonBody');
    if (n === null || Number.isNaN(n) || !body) return;
    const lessons = info?.lessons || [];
    const idx = groupLessonsByVolume(lessons).findIndex((g) => n >= g.from && n <= g.to && g.items.some((it) => it.n === n));
    if (idx < 0) {
      const lineEl = document.getElementById('amrtfSeriesInfoLine');
      if (lineEl) { lineEl.textContent = `⚠️ 清單中找不到 ${lessonLabel(series, n)}`; lineEl.dataset.level = 'warn'; }
      return;
    }
    const searchEl = document.getElementById('amrtfSearchInput');
    if (searchEl) searchEl.value = '';
    amrtfOpenVolume = idx;
    renderAmrtfLessonPanel();
    const row = body.querySelector(`.amrtf-vol-items.open [data-lesson-n="${n}"]`);
    if (row) {
      row.scrollIntoView({ block: 'center' });
      row.style.background = '#ffefb1';
    }
  }

  document.getElementById('amrtfSeriesSelect')?.addEventListener('change', applyAmrtfSeriesUi);
  document.getElementById('amrtfLessonInput')?.addEventListener('input', refreshAmrtfValidationUi);
  document.getElementById('amrtfWorkSelect')?.addEventListener('change', (e) => {
    const inputEl = document.getElementById('amrtfLessonInput');
    if (inputEl) inputEl.value = e.target.value;
    refreshAmrtfValidationUi();
  });
  // 清單是浮在整個視窗上層的浮窗，不受下方區塊高度裁切
  function positionAmrtfLessonPanel() {
    const panel = document.getElementById('amrtfLessonPanel');
    const row = document.getElementById('btnAmrtfLessonList')?.parentElement;
    if (!panel || !row || panel.style.display === 'none') return;
    const pos = placeLessonPopup({ anchor: row.getBoundingClientRect(), viewportW: window.innerWidth, viewportH: window.innerHeight });
    const px = (v) => (v === null ? 'auto' : `${v}px`);
    Object.assign(panel.style, { left: px(pos.left), width: px(pos.width), top: px(pos.top), bottom: px(pos.bottom), maxHeight: px(pos.maxHeight) });
  }
  function closeAmrtfLessonPanel() {
    const panel = document.getElementById('amrtfLessonPanel');
    if (panel) panel.style.display = 'none';
  }
  document.getElementById('btnAmrtfLessonList')?.addEventListener('click', () => {
    const panel = document.getElementById('amrtfLessonPanel');
    if (!panel) return;
    if (panel.style.display !== 'none') { closeAmrtfLessonPanel(); return; }
    // 上次查的講次／關鍵字不留著
    ['amrtfGotoInput', 'amrtfSearchInput'].forEach((id) => {
      const el = document.getElementById(id);
      if (el) el.value = '';
    });
    panel.style.display = 'flex';
    renderAmrtfLessonPanel();
    positionAmrtfLessonPanel();
  });
  window.addEventListener('resize', positionAmrtfLessonPanel);
  document.addEventListener('pointerdown', (e) => {
    if (!e.target.closest('#amrtfLessonPanel, #btnAmrtfLessonList')) closeAmrtfLessonPanel();
  }, true);
  window.addEventListener('keydown', (e) => {
    const panel = document.getElementById('amrtfLessonPanel');
    if (e.key !== 'Escape' || !panel || panel.style.display === 'none') return;
    e.preventDefault();
    e.stopImmediatePropagation();
    closeAmrtfLessonPanel();
  }, true);
  document.getElementById('amrtfSearchInput')?.addEventListener('input', renderAmrtfLessonPanel);
  document.getElementById('amrtfGotoInput')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') gotoAmrtfLesson();
  });
  applyAmrtfSeriesUi();

  let amrtfSubmitting = false; // 確認官網頁面期間擋掉重複送出
  async function submitAddAmrtfCue() {
    if (amrtfSubmitting) return;
    const seriesId = document.getElementById('amrtfSeriesSelect')?.value || 'ggl';
    const inputEl = document.getElementById('amrtfLessonInput');
    const hintEl = document.getElementById('amrtfDockStatusHint');
    const lessonInput = (inputEl?.value || '').trim();
    if (!lessonInput) {
      if (hintEl) hintEl.textContent = '⚠️ 請輸入講次（如 0566、12A）或貼上 amrtf.org 網址';
      return;
    }
    const check = refreshAmrtfValidationUi();
    if (!check.allowSend) {
      if (hintEl) hintEl.textContent = `⛔ ${check.message}`;
      return;
    }
    amrtfSubmitting = true;
    const addBtn = document.getElementById('btnAmrtfAddCue');
    if (addBtn) addBtn.disabled = true;
    if (hintEl) hintEl.textContent = '⏳ 正在確認官網頁面…';
    try {
      const res = await fetch('/api/amrtf-cues', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ seriesId, lessonInput, sendToPvw: true })
      });
      const data = await res.json();
      if (!data.ok) {
        if (hintEl) hintEl.textContent = `❌ ${data.error || '加入失敗'}`;
        return;
      }
      if (inputEl) inputEl.value = '';
      refreshAmrtfValidationUi();
      currentAmrtfDockTarget = 'pvw';
      if (data.state) renderState(data.state);
      renderAmrtfWorkSelect();
      if (hintEl) {
        hintEl.textContent = data.warning
          ? `⚠️ ${data.warning}：${data.cue?.title || ''}`
          : `✅ 已加入並送入預覽 (PVW)：${data.cue?.title || ''}`;
      }
    } catch (err) {
      if (hintEl) hintEl.textContent = `❌ 異常：${err.message}`;
    } finally {
      amrtfSubmitting = false;
      refreshAmrtfValidationUi();
    }
  }
  document.getElementById('btnAmrtfAddCue')?.addEventListener('click', submitAddAmrtfCue);
  document.getElementById('amrtfLessonInput')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') submitAddAmrtfCue();
  });

  // 鍵盤與無線簡報筆 (USB HID Presenter Remote) 全域翻頁與動畫推進支援
  let keyStepChain = Promise.resolve();
  window.addEventListener('keydown', (e) => {
    // ⚡ 優先攔截左下 6 宮格快捷盤：Ctrl+1~6 (下排 1·2·3 / 上排 4·5·6，含九宮格 Numpad 與 Alt+1~6 備援)
    const hitPadId = resolvePadShortcutFromKeyEvent(e);
    if (hitPadId) {
      e.preventDefault();
      e.stopPropagation();
      triggerShotboxPad(hitPadId);
      return;
    }

    if (e.ctrlKey || e.altKey || e.metaKey) return;
    const tag = (e.target && e.target.tagName) ? e.target.tagName.toUpperCase() : '';
    if (tag === 'TEXTAREA' || tag === 'SELECT' || (e.target && e.target.isContentEditable)) return;
    if (tag === 'INPUT') {
      const inputType = ((e.target.type) || '').toLowerCase();
      if (!['range', 'button', 'checkbox', 'radio', 'file'].includes(inputType)) return;
    }

    const key = e.key;
    const isAmrtfPgm = currentState && currentState.outputMode === 'amrtf';

    // 📖 大慈恩手抄稿 PGM 鍵盤接管：永遠只控制現場 PGM（大螢幕）
    if (isAmrtfPgm) {
      if (key === ' ' || key === 'Spacebar') {
        e.preventDefault();
        e.stopPropagation();
        keyStepChain = keyStepChain.then(() => sendAmrtfCommand('toggle_play', {}, 'pgm')).catch(() => { });
        return;
      }
      if (key === 'ArrowLeft') {
        e.preventDefault();
        e.stopPropagation();
        keyStepChain = keyStepChain.then(() => sendAmrtfCommand('rewind_5s', {}, 'pgm')).catch(() => { });
        return;
      }
      if (key === 'ArrowRight') {
        e.preventDefault();
        e.stopPropagation();
        keyStepChain = keyStepChain.then(() => sendAmrtfCommand('forward_5s', {}, 'pgm')).catch(() => { });
        return;
      }
      if (key === '.' || key === 'b' || key === 'B') {
        e.preventDefault();
        e.stopPropagation();
        keyStepChain = keyStepChain.then(() => dispatchAction('TOGGLE_BLACK')).catch(() => { });
        return;
      }
      return;
    }

    // 簡報筆與鍵盤「下一頁 / 下一個動畫」：PageDown, ArrowRight, ArrowDown, Space, Enter, N
    if (
      key === 'PageDown' ||
      key === 'ArrowRight' ||
      key === 'ArrowDown' ||
      key === ' ' ||
      key === 'Spacebar' ||
      key === 'Enter' ||
      key === 'n' ||
      key === 'N'
    ) {
      e.preventDefault();
      e.stopPropagation();
      keyStepChain = keyStepChain.then(() => dispatchAction('PGM_NEXT')).catch(() => { });
      return;
    }

    // 簡報筆與鍵盤「上一頁 / 上一個動畫」：PageUp, ArrowLeft, ArrowUp, Backspace, P
    if (
      key === 'PageUp' ||
      key === 'ArrowLeft' ||
      key === 'ArrowUp' ||
      key === 'Backspace' ||
      key === 'p' ||
      key === 'P'
    ) {
      e.preventDefault();
      e.stopPropagation();
      keyStepChain = keyStepChain.then(() => dispatchAction('PGM_PREV')).catch(() => { });
      return;
    }

    // 簡報筆「黑屏鍵」：Period (.) 或 B
    if (key === '.' || key === 'b' || key === 'B') {
      e.preventDefault();
      e.stopPropagation();
      keyStepChain = keyStepChain.then(() => dispatchAction('TOGGLE_BLACK')).catch(() => { });
    }
  }, { capture: true });

  // 水平與垂直分隔條拖曳邏輯
  setupSplitters();
}

let isUploadingQueue = false;
const uploadQueue = [];

function enqueueFilesForUpload(fileList) {
  if (!fileList || fileList.length === 0) return;
  for (const f of fileList) {
    uploadQueue.push(f);
  }
  processUploadQueue();
}

async function processUploadQueue() {
  if (isUploadingQueue || uploadQueue.length === 0) return;
  isUploadingQueue = true;

  const countBadge = document.getElementById('scheduleCountBadge');
  const initialTotal = uploadQueue.length;
  let finishedCount = 0;

  while (uploadQueue.length > 0) {
    const file = uploadQueue.shift();
    finishedCount++;
    if (countBadge) {
      countBadge.textContent = `匯入中 (${finishedCount}/${initialTotal})...`;
    }

    try {
      await uploadSingleBinaryFile(file);
    } catch (err) {
      console.error('[UploadQueue] 檔案匯入失敗:', file.name, err);
      alert(`檔案「${file.name}」匯入失敗：${err.message}`);
    }
  }

  isUploadingQueue = false;

  // 全部傳輸完成後拉取最新狀態更新
  try {
    const res = await fetch('/api/state');
    const d = await res.json();
    if (d && d.state) {
      renderState(d.state);
    }
  } catch { }
}

async function uploadSingleBinaryFile(file) {
  const encodedName = encodeURIComponent(file.name);
  const res = await fetch(`/api/upload-media?filename=${encodedName}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/octet-stream',
      'X-File-Name': encodedName
    },
    body: file
  });
  const data = await res.json();
  if (!data || !data.ok) {
    throw new Error(data?.error || '伺服器拒絕接收');
  }

  // 長官鐵律：新抓進來的檔案，若先前曾被移出隊列，強制自動解鎖 (從 removedFlowKeys 移除)！
  // 並自動置頂到現場隊列最前面，保證 100% 抓得進來且立即可見！
  const ext = file.name.slice(file.name.lastIndexOf('.')).toLowerCase();
  let prefix = 'ppt';
  const docExtType = resolveDocTypeByExt(file.name);
  if (docExtType) prefix = docExtType;
  else if (['.mp4', '.webm', '.mov', '.mkv'].includes(ext)) prefix = 'video';
  else if (['.png', '.jpg', '.jpeg', '.webp', '.svg', '.gif'].includes(ext)) prefix = 'image';
  else if (['.mp3', '.wav', '.m4a', '.aac', '.ogg', '.flac'].includes(ext)) prefix = 'audio';

  const rawBase = file.name.replace(/\.[^/.]+$/, '');
  const baseId = docExtType ? `${docExtType}_${rawBase}` : rawBase;
  const respBase = data.fileName?.replace(/\.[^/.]+$/, '');
  const respId = docExtType && respBase ? `${docExtType}_${respBase}` : respBase;
  const candidateKeys = [
    `${prefix}:${baseId}`,
    `${prefix}:${file.name}`,
    `${prefix}:${data.fileName}`,
    `${prefix}:${respId}`
  ];

  const removed = getRemovedFlowKeys();
  const nextRemoved = removed.filter(k => !candidateKeys.includes(k));
  if (nextRemoved.length !== removed.length) {
    saveRemovedFlowKeys(nextRemoved);
  }

  const orderKeys = getFlowOrderKeys();
  const targetKey = `${prefix}:${baseId}`;
  const filteredOrder = orderKeys.filter(k => !candidateKeys.includes(k));
  saveFlowOrderKeys([targetKey, ...filteredOrder]);

  if (data.state) {
    renderState(data.state);
  }
  return data;
}

function uploadFileToPool(file) {
  enqueueFilesForUpload([file]);
}

function setupSplitters() {
  const vSplitter = document.getElementById('mainVerticalSplitter');
  const leftCol = document.getElementById('leftFlowColumn');
  const rightCol = document.getElementById('rightControlColumn');
  const hSplitter = document.getElementById('horizontalSplitter');
  const masterSection = document.querySelector('.master-deck-section');
  const mediaWorkspace = document.getElementById('rightMediaWorkspace');

  const applyLeftPct = (pct) => {
    if (!leftCol || !rightCol) return;
    const safePct = Math.min(45, Math.max(16, Number(pct) || DEFAULT_LEFT_FLOW_PCT));
    leftCol.style.flex = `0 0 ${safePct}%`;
    leftCol.style.width = `${safePct}%`;
    rightCol.style.flex = `1 1 ${100 - safePct}%`;
    return safePct;
  };

  const applyMasterHeightPct = (pct) => {
    if (!masterSection || !mediaWorkspace) return;
    if (mediaWorkspace.classList.contains('is-collapsed')) return;
    const safePct = Math.min(76, Math.max(36, Number(pct) || DEFAULT_MASTER_HEIGHT_PCT));
    const dockPct = Math.max(20, 98.5 - safePct);
    masterSection.style.flex = `0 0 ${safePct}%`;
    mediaWorkspace.style.flex = `1 1 ${dockPct}%`;
    mediaWorkspace.style.height = 'auto';
    mediaWorkspace.style.maxHeight = 'none';
    return safePct;
  };

  // 開機還原持久化比例（無紀錄時自動採用第二張圖黃金預設：左 25% / 上 54% : 下 44.5%）
  try {
    const savedLeft = parseFloat(localStorage.getItem(STORAGE_KEY_SPLIT_LEFT_PCT));
    if (Number.isFinite(savedLeft)) {
      applyLeftPct(savedLeft);
    }
    const savedMaster = parseFloat(localStorage.getItem(STORAGE_KEY_SPLIT_MASTER_PCT));
    if (Number.isFinite(savedMaster)) {
      applyMasterHeightPct(savedMaster);
    } else {
      applyMasterHeightPct(DEFAULT_MASTER_HEIGHT_PCT);
    }
  } catch { }

  if (vSplitter && leftCol && rightCol) {
    let isDraggingV = false;
    let lastLeftPct = null;
    vSplitter.addEventListener('mousedown', (e) => {
      e.preventDefault();
      isDraggingV = true;
      vSplitter.classList.add('is-dragging');
      document.body.style.cursor = 'col-resize';
    });

    window.addEventListener('mousemove', (e) => {
      if (!isDraggingV) return;
      const totalWidth = Math.max(1, window.innerWidth);
      const newLeftWidth = Math.min(Math.max(248, e.clientX), totalWidth - 420);
      const pct = (newLeftWidth / totalWidth) * 100;
      lastLeftPct = applyLeftPct(pct);
    });

    window.addEventListener('mouseup', () => {
      if (isDraggingV) {
        isDraggingV = false;
        vSplitter.classList.remove('is-dragging');
        document.body.style.cursor = '';
        if (Number.isFinite(lastLeftPct)) {
          try { localStorage.setItem(STORAGE_KEY_SPLIT_LEFT_PCT, lastLeftPct.toFixed(2)); } catch { }
          emitClientDiagnosticEvent('SPLITTER_RESIZE', { axis: 'vertical', ...getLayoutMetricsSnapshot() }, 'info');
        }
      }
    });

    vSplitter.addEventListener('dblclick', () => {
      try { localStorage.removeItem(STORAGE_KEY_SPLIT_LEFT_PCT); } catch { }
      leftCol.style.flex = '';
      leftCol.style.width = '';
      rightCol.style.flex = '';
      emitClientDiagnosticEvent('SPLITTER_RESET', { axis: 'vertical', ...getLayoutMetricsSnapshot() }, 'info');
    });
  }

  if (hSplitter && masterSection && mediaWorkspace) {
    let isDraggingH = false;
    let lastMasterPct = null;
    hSplitter.addEventListener('mousedown', (e) => {
      e.preventDefault();
      isDraggingH = true;
      hSplitter.classList.add('is-dragging');
      document.body.style.cursor = 'row-resize';
    });

    window.addEventListener('mousemove', (e) => {
      if (!isDraggingH) return;
      const containerRect = document.querySelector('.main-deck-workspace').getBoundingClientRect();
      const totalHeight = Math.max(1, containerRect.height);
      const relativeY = e.clientY - containerRect.top;
      const clampedY = Math.min(Math.max(180, relativeY), totalHeight - 156);
      const pct = (clampedY / totalHeight) * 100;
      lastMasterPct = applyMasterHeightPct(pct);
    });

    window.addEventListener('mouseup', () => {
      if (isDraggingH) {
        isDraggingH = false;
        hSplitter.classList.remove('is-dragging');
        document.body.style.cursor = '';
        if (Number.isFinite(lastMasterPct)) {
          try { localStorage.setItem(STORAGE_KEY_SPLIT_MASTER_PCT, lastMasterPct.toFixed(2)); } catch { }
          emitClientDiagnosticEvent('SPLITTER_RESIZE', { axis: 'horizontal', ...getLayoutMetricsSnapshot() }, 'info');
        }
      }
    });

    hSplitter.addEventListener('dblclick', () => {
      try { localStorage.removeItem(STORAGE_KEY_SPLIT_MASTER_PCT); } catch { }
      applyMasterHeightPct(DEFAULT_MASTER_HEIGHT_PCT);
      emitClientDiagnosticEvent('SPLITTER_RESET', { axis: 'horizontal', ...getLayoutMetricsSnapshot() }, 'info');
    });
  }
}

function formatTime(sec) {
  const s = Math.floor(sec || 0);
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}

// ============================================================================
// 🪟 多視窗獨立彈出系統 (Multi-Window Pop-out Architecture)
// ============================================================================
const openedPopoutWins = new Map(); // viewName -> WindowProxy
let activePoppedViews = new Set();

function initPopoutSystem() {
  const urlParams = new URLSearchParams(window.location.search);
  const currentView = urlParams.get('view') || 'all';

  if (currentView !== 'all') {
    // 處於子視窗模式 (flow / monitors / dock)
    document.body.dataset.view = currentView;
    document.title = `PPT 現場導播控場台 · [${currentView.toUpperCase()}] 獨立視窗`;

    const appTitle = document.querySelector('.app-title');
    if (appTitle) {
      if (currentView === 'flow') appTitle.textContent = '📋 現場流程隊列 · 獨立視窗';
      if (currentView === 'monitors') appTitle.textContent = '🖥️ 主控雙監視器 · 獨立視窗';
      if (currentView === 'dock') appTitle.textContent = '🎛️ 多功能工作塢 · 獨立視窗';
    }

    const btnDockSelfIn = document.getElementById('btnDockSelfIn');
    if (btnDockSelfIn) {
      btnDockSelfIn.style.display = 'inline-flex';
      btnDockSelfIn.addEventListener('click', () => {
        window.close();
      });
    }

    // 子視窗隱藏母視窗專用控件
    const uiScale = document.getElementById('uiScaleControl');
    if (uiScale) uiScale.style.display = 'none';
    const btnPopoutAll = document.getElementById('btnPopoutAll');
    if (btnPopoutAll) btnPopoutAll.style.display = 'none';
    const btnSelectKv = document.getElementById('btnSelectKeyVisual');
    if (btnSelectKv && currentView !== 'monitors') btnSelectKv.style.display = 'none';
    const btnToggleKv = document.getElementById('btnToggleKvMode');
    if (btnToggleKv && currentView !== 'monitors') btnToggleKv.style.display = 'none';

    // 告知母視窗此子視窗已上線
    popoutSyncChannel?.postMessage({ type: 'POPOUT_HELLO', view: currentView });

    // 監聽關閉事件，告知母視窗已退場
    const notifyGoodbye = () => {
      popoutSyncChannel?.postMessage({ type: 'POPOUT_GOODBYE', view: currentView });
    };
    window.addEventListener('beforeunload', notifyGoodbye);
    window.addEventListener('pagehide', notifyGoodbye);

    // 監聽來自母視窗的收回全部指令
    if (popoutSyncChannel) {
      popoutSyncChannel.addEventListener('message', (ev) => {
        if (!ev.data) return;
        if (ev.data.type === 'DOCK_ALL_IN') {
          window.close();
        }
        if (ev.data.type === 'PURE_AUDIO_PLAY') {
          // 其他視窗正在播放背景音訊，本視窗靜音/暫停避免雙重回音
          const bgPlayer = document.getElementById('bgAudioPlayer');
          if (bgPlayer && !bgPlayer.paused) {
            bgPlayer.pause();
          }
          currentPurePlayingAudio = ev.data.audioItem;
          const bgBadge = document.getElementById('bgAudioBadge');
          if (bgBadge && ev.data.audioItem) {
            bgBadge.textContent = `🎵 背景音：${ev.data.audioItem.title || ev.data.audioItem.fileName}`;
            bgBadge.style.display = 'inline-flex';
          }
          if (currentState) {
            renderScheduleQueue(currentState);
            renderShotboxPads(currentState);
            renderLibraryDock(currentState);
            syncMediaDock(currentState);
          }
        }
        if (ev.data.type === 'PURE_AUDIO_PAUSE') {
          const bgBadge = document.getElementById('bgAudioBadge');
          if (bgBadge) bgBadge.style.display = 'none';
          if (currentState) {
            renderScheduleQueue(currentState);
            renderShotboxPads(currentState);
            renderLibraryDock(currentState);
            syncMediaDock(currentState);
          }
        }
        if (ev.data.type === 'DOCK_TABS_SYNC') {
          const synced = createDockTabState(ev.data.visibleTabs, ev.data.activeTab);
          applyDockTabState(synced, { persist: false, broadcast: false });
        }
      });
    }

    return; // 子視窗完成初始化
  }

  // --- 以下為母視窗 (view === 'all') 專屬邏輯 ---

  function updatePanelOverlay(viewName, isPopped) {
    if (isPopped) {
      activePoppedViews.add(viewName);
    } else {
      activePoppedViews.delete(viewName);
    }

    const overlayMap = {
      flow: document.getElementById('flowPoppedOverlay'),
      monitors: document.getElementById('monitorsPoppedOverlay'),
      dock: document.getElementById('dockPoppedOverlay')
    };

    const targetOverlay = overlayMap[viewName];
    if (targetOverlay) {
      targetOverlay.style.display = isPopped ? 'flex' : 'none';
    }

    const btnDockAllIn = document.getElementById('btnDockAllIn');
    if (btnDockAllIn) {
      btnDockAllIn.style.display = activePoppedViews.size > 0 ? 'inline-flex' : 'none';
    }
  }

  let popoutWatchTimer = null;

  function stopPopoutWatchTimer() {
    if (popoutWatchTimer) {
      clearInterval(popoutWatchTimer);
      popoutWatchTimer = null;
    }
  }

  function ensurePopoutWatchTimer() {
    if (openedPopoutWins.size === 0) {
      stopPopoutWatchTimer();
      return;
    }
    if (popoutWatchTimer) return;
    popoutWatchTimer = setInterval(() => {
      openedPopoutWins.forEach((win, viewName) => {
        if (win && win.closed) {
          openedPopoutWins.delete(viewName);
          updatePanelOverlay(viewName, false);
        }
      });
      if (openedPopoutWins.size === 0) {
        stopPopoutWatchTimer();
      }
    }, 1000);
  }

  function openPopout(viewName) {
    const existing = openedPopoutWins.get(viewName);
    if (existing && !existing.closed) {
      existing.focus();
      return existing;
    }

    let w = 820, h = 600;
    if (viewName === 'flow') {
      w = 540; h = 860;
    } else if (viewName === 'monitors') {
      w = 1120; h = 700;
    } else if (viewName === 'dock') {
      w = 1000; h = 460;
    }

    const left = Math.max(20, window.screenX + (viewName === 'flow' ? 20 : viewName === 'monitors' ? 100 : 60));
    const top = Math.max(20, window.screenY + (viewName === 'flow' ? 40 : viewName === 'monitors' ? 40 : 420));
    const features = `width=${w},height=${h},left=${left},top=${top},menubar=no,toolbar=no,location=no,status=no,resizable=yes`;

    const childWin = window.open(`/?view=${viewName}`, `stage_deck_win_${viewName}`, features);
    if (childWin) {
      openedPopoutWins.set(viewName, childWin);
      updatePanelOverlay(viewName, true);
      ensurePopoutWatchTimer();
      childWin.focus();
    }
    return childWin;
  }

  function focusPopout(viewName) {
    const win = openedPopoutWins.get(viewName);
    if (win && !win.closed) {
      win.focus();
    } else {
      openPopout(viewName);
    }
  }

  function dockIn(viewName) {
    const win = openedPopoutWins.get(viewName);
    if (win && !win.closed) {
      win.close();
    }
    openedPopoutWins.delete(viewName);
    updatePanelOverlay(viewName, false);
    if (openedPopoutWins.size === 0) stopPopoutWatchTimer();
  }

  function dockAllIn() {
    popoutSyncChannel?.postMessage({ type: 'DOCK_ALL_IN' });
    openedPopoutWins.forEach((win) => {
      try {
        if (win && !win.closed) win.close();
      } catch { }
    });
    openedPopoutWins.clear();
    stopPopoutWatchTimer();
    ['flow', 'monitors', 'dock'].forEach((v) => updatePanelOverlay(v, false));
  }

  // 綁定各區塊彈出按鈕
  document.getElementById('btnPopoutFlow')?.addEventListener('click', () => openPopout('flow'));
  document.getElementById('btnPopoutMonitors')?.addEventListener('click', () => openPopout('monitors'));
  document.getElementById('btnPopoutDock')?.addEventListener('click', () => openPopout('dock'));

  // 頂部全部拆分與全部收回按鈕
  document.getElementById('btnPopoutAll')?.addEventListener('click', () => {
    openPopout('flow');
    setTimeout(() => openPopout('monitors'), 150);
    setTimeout(() => openPopout('dock'), 300);
  });
  document.getElementById('btnDockAllIn')?.addEventListener('click', dockAllIn);

  // 遮罩上的按鈕
  document.getElementById('btnFocusPopoutFlow')?.addEventListener('click', () => focusPopout('flow'));
  document.getElementById('btnDockInFlow')?.addEventListener('click', () => dockIn('flow'));

  document.getElementById('btnFocusPopoutMonitors')?.addEventListener('click', () => focusPopout('monitors'));
  document.getElementById('btnDockInMonitors')?.addEventListener('click', () => dockIn('monitors'));

  document.getElementById('btnFocusPopoutDock')?.addEventListener('click', () => focusPopout('dock'));
  document.getElementById('btnDockInDock')?.addEventListener('click', () => dockIn('dock'));

  // 監聽廣播同步狀態
  if (popoutSyncChannel) {
    popoutSyncChannel.addEventListener('message', (ev) => {
      if (!ev.data) return;
      if (ev.data.type === 'POPOUT_HELLO' && ev.data.view) {
        updatePanelOverlay(ev.data.view, true);
      } else if (ev.data.type === 'POPOUT_GOODBYE' && ev.data.view) {
        openedPopoutWins.delete(ev.data.view);
        updatePanelOverlay(ev.data.view, false);
        if (openedPopoutWins.size === 0) stopPopoutWatchTimer();
      } else if (ev.data.type === 'PURE_AUDIO_PLAY') {
        const bgPlayer = document.getElementById('bgAudioPlayer');
        if (bgPlayer && !bgPlayer.paused) {
          bgPlayer.pause();
        }
        currentPurePlayingAudio = ev.data.audioItem;
        const bgBadge = document.getElementById('bgAudioBadge');
        if (bgBadge && ev.data.audioItem) {
          bgBadge.textContent = `🎵 背景音：${ev.data.audioItem.title || ev.data.audioItem.fileName}`;
          bgBadge.style.display = 'inline-flex';
        }
        if (currentState) {
          renderScheduleQueue(currentState);
          syncMediaDock(currentState);
        }
      } else if (ev.data.type === 'PURE_AUDIO_PAUSE') {
        const bgBadge = document.getElementById('bgAudioBadge');
        if (bgBadge) bgBadge.style.display = 'none';
        if (currentState) {
          renderScheduleQueue(currentState);
          syncMediaDock(currentState);
        }
      }
    });
  }
}

function connectWs() {
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  ws = new WebSocket(`${proto}//${window.location.host}/?client=desk`);
  ws.addEventListener('message', (ev) => {
    try {
      const msg = JSON.parse(ev.data);
      if (msg.type === 'SHUTDOWN') {
        saveRemovedFlowKeys([]);
        saveFlowOrderKeys([]);
        window.close();
        return;
      }
      if (msg.type === 'INIT_INFO' && msg.data) {
        if (typeof msg.data.pipVisible === 'boolean') {
          currentStagePipVisible = msg.data.pipVisible;
        }
        if (msg.data.screen) {
          currentScreenTopology = msg.data.screen;
        }
        renderStagePipToggleButton();
      } else if (msg.type === 'STATE_UPDATE' && msg.data) {
        if (Number.isFinite(msg.rev)) {
          if (latestAppliedStateRev > 0 && msg.rev <= latestAppliedStateRev) {
            return;
          }
          latestAppliedStateRev = Math.max(latestAppliedStateRev, msg.rev);
        }
        syncTextDefaultStyleFromState(msg.data);
        renderState(msg.data);
      } else if (msg.type === 'VIRTUAL_DISPLAY_UPDATE' && msg.data?.virtualDisplay) {
        if (typeof msg.data.pipVisible === 'boolean') {
          currentStagePipVisible = msg.data.pipVisible;
        }
        if (msg.data.screen) {
          currentScreenTopology = msg.data.screen;
        }
        applyVirtualDisplayStatus(msg.data.virtualDisplay);
      } else if (msg.type === 'STAGE_ZORDER_ALERT' && msg.data?.alert) {
        renderStageZOrderAlert(msg.data.alert);
      } else if (msg.type === 'STAGE_PIP_UPDATE' && msg.data) {
        if (typeof msg.data.pipVisible === 'boolean') {
          currentStagePipVisible = msg.data.pipVisible;
        }
        if (msg.data.screen) {
          currentScreenTopology = msg.data.screen;
        }
        renderStagePipToggleButton();
      } else if (msg.type === 'SYSTEM_REC_LEVEL' && msg.data && isSystemBackendRecording) {
        updateRecordingMeterLevel(msg.data.level || 0);
      }
    } catch { }
  });
  ws.addEventListener('close', (ev) => {
    emitClientDiagnosticEvent('WS_DISCONNECTED', { code: ev.code }, 'warn');
    setTimeout(connectWs, 1500);
  });
}

// ============================================================================
// 🚀 GitHub 自動更新與版本檢測模組 (Client-Side Update Sentinel)
// ============================================================================

function initUpdateSystem() {
  const btnVersionBadge = document.getElementById('btnVersionBadge');
  const btnTopUpdateAlert = document.getElementById('btnTopUpdateAlert');
  const updateModal = document.getElementById('updateModal');
  const btnCloseUpdateModal = document.getElementById('btnCloseUpdateModal');
  const btnDismissUpdateModal = document.getElementById('btnDismissUpdateModal');
  const btnCheckUpdateManual = document.getElementById('btnCheckUpdateManual');
  const btnStartPerformUpdate = document.getElementById('btnStartPerformUpdate');
  const btnOpenGithubRelease = document.getElementById('btnOpenGithubRelease');
  const currentVerText = document.getElementById('currentVerText');
  const latestVerText = document.getElementById('latestVerText');
  const updateNotesSection = document.getElementById('updateNotesSection');
  const updateNotesContent = document.getElementById('updateNotesContent');
  const updateStatusMsg = document.getElementById('updateStatusMsg');
  const updateProgressBar = document.getElementById('updateProgressBar');

  let currentCheckData = null;

  function openModal() {
    if (updateModal) updateModal.style.display = 'flex';
  }

  function closeModal() {
    if (updateModal) updateModal.style.display = 'none';
  }

  function waitForRestartAndReload() {
    let attempts = 0;
    const maxAttempts = 30;
    const timer = setInterval(async () => {
      attempts += 1;
      try {
        const probe = await fetch('/api/check-update', { cache: 'no-store' });
        if (probe.ok) {
          clearInterval(timer);
          window.location.reload();
          return;
        }
      } catch { }
      if (attempts >= maxAttempts) {
        clearInterval(timer);
        if (updateStatusMsg) {
          updateStatusMsg.className = 'update-status-msg info';
          updateStatusMsg.textContent = '⚠️ 伺服器重啟逾時，請手動重新整理頁面或重開 StageDeck。';
        }
      }
    }, 1000);
  }

  async function checkUpdate(silent = false, force = false) {
    if (!silent) {
      openModal();
      if (latestVerText) latestVerText.textContent = '檢測中...';
      if (updateStatusMsg) {
        updateStatusMsg.className = 'update-status-msg info';
        updateStatusMsg.textContent = '正在向 GitHub 查詢最新版本...';
        updateStatusMsg.style.display = 'block';
      }
      if (btnStartPerformUpdate) btnStartPerformUpdate.style.display = 'none';
      if (updateNotesSection) updateNotesSection.style.display = 'none';
    }

    try {
      const res = await fetch(`/api/check-update${force ? '?force=1' : ''}`);
      const data = await res.json();
      currentCheckData = data;

      if (data && data.currentVersion) {
        if (currentVerText) currentVerText.textContent = `v${data.currentVersion}`;
      }

      if (data && data.hasUpdate) {
        // 發現新版本！同步亮起頂欄獨立提示鈕與設定選單版本徽章
        if (btnTopUpdateAlert) {
          btnTopUpdateAlert.style.display = 'inline-flex';
          btnTopUpdateAlert.textContent = `⬆️ 發現新版 v${data.latestVersion} · 點擊更新`;
          btnTopUpdateAlert.title = `GitHub 有新版本 v${data.latestVersion} 可更新，點擊立即查看並一鍵更新`;
        }
        if (btnVersionBadge) {
          btnVersionBadge.classList.add('has-update');
          btnVersionBadge.textContent = `🟢 發現新版 v${data.latestVersion}`;
          btnVersionBadge.title = `有新版本 v${data.latestVersion} 可更新！點擊開啟更新視窗`;
        }

        if (!silent) {
          if (latestVerText) latestVerText.textContent = `v${data.latestVersion}`;
          if (updateNotesContent && data.releaseNotes) {
            updateNotesContent.textContent = data.releaseNotes;
            if (updateNotesSection) updateNotesSection.style.display = 'block';
          }
          if (updateStatusMsg) {
            updateStatusMsg.className = 'update-status-msg info';
            updateStatusMsg.textContent = `🎉 發現最新版本 v${data.latestVersion}！點擊下方按鈕即可一鍵更新。`;
            updateStatusMsg.style.display = 'block';
          }
          if (btnStartPerformUpdate) btnStartPerformUpdate.style.display = 'inline-flex';
          if (btnOpenGithubRelease) {
            btnOpenGithubRelease.href = data.releaseUrl || 'https://github.com/ytrt6545ytrt6545/ppt-stage-deck/releases';
            btnOpenGithubRelease.style.display = 'inline-flex';
          }
        }
      } else {
        // 已是最新版
        if (btnTopUpdateAlert) {
          btnTopUpdateAlert.style.display = 'none';
        }
        if (btnVersionBadge) {
          btnVersionBadge.classList.remove('has-update');
          btnVersionBadge.textContent = `v${data?.currentVersion || '1.1.0'}`;
          btnVersionBadge.title = `目前版本 v${data?.currentVersion || '1.1.0'} (已是最新版)`;
        }

        if (!silent) {
          const cur = data?.currentVersion || '1.1.0';
          if (latestVerText) latestVerText.textContent = `v${data?.latestVersion || cur} (已是最新版)`;
          if (updateStatusMsg) {
            updateStatusMsg.className = 'update-status-msg success';
            updateStatusMsg.textContent = '✅ 目前已是最新版本，系統運作正常。';
            updateStatusMsg.style.display = 'block';
          }
          if (btnStartPerformUpdate) btnStartPerformUpdate.style.display = 'none';
        }
      }
    } catch (err) {
      if (!silent && updateStatusMsg) {
        updateStatusMsg.className = 'update-status-msg error';
        updateStatusMsg.textContent = `⚠️ 連線 GitHub 檢查失敗: ${err.message}`;
        updateStatusMsg.style.display = 'block';
      }
    }
  }

  async function performUpdate() {
    if (!btnStartPerformUpdate) return;
    btnStartPerformUpdate.disabled = true;
    if (btnCheckUpdateManual) btnCheckUpdateManual.disabled = true;
    if (updateProgressBar) updateProgressBar.style.display = 'block';
    if (updateStatusMsg) {
      updateStatusMsg.className = 'update-status-msg info';
      updateStatusMsg.textContent = '🚀 正在下載最新更新包並熱覆蓋核心檔案，請勿關閉視窗...';
      updateStatusMsg.style.display = 'block';
    }

    try {
      const res = await fetch('/api/perform-update', { method: 'POST' });
      const data = await res.json();
      if (updateProgressBar) updateProgressBar.style.display = 'none';

      if (data && data.ok) {
        btnStartPerformUpdate.style.display = 'none';
        if (data.restarting) {
          if (updateStatusMsg) {
            updateStatusMsg.className = 'update-status-msg success';
            updateStatusMsg.textContent = '✅ 更新完成！伺服器正在自動重啟，完成後將自動重新載入主控台...';
            updateStatusMsg.style.display = 'block';
          }
          waitForRestartAndReload();
        } else {
          if (updateStatusMsg) {
            updateStatusMsg.className = 'update-status-msg success';
            updateStatusMsg.textContent = `✅ ${data.message || '更新完成！將在 2 秒後自動重新整理主控台...'}`;
            updateStatusMsg.style.display = 'block';
          }
          setTimeout(() => {
            window.location.reload();
          }, 2000);
        }
      } else {
        if (updateStatusMsg) {
          updateStatusMsg.className = 'update-status-msg error';
          updateStatusMsg.textContent = `❌ 更新失敗: ${data?.error || '發生未知錯誤'}`;
          updateStatusMsg.style.display = 'block';
        }
        btnStartPerformUpdate.disabled = false;
        if (btnCheckUpdateManual) btnCheckUpdateManual.disabled = false;
      }
    } catch (err) {
      if (updateProgressBar) updateProgressBar.style.display = 'none';
      if (updateStatusMsg) {
        updateStatusMsg.className = 'update-status-msg error';
        updateStatusMsg.textContent = `❌ 更新請求發生錯誤: ${err.message}`;
        updateStatusMsg.style.display = 'block';
      }
      btnStartPerformUpdate.disabled = false;
      if (btnCheckUpdateManual) btnCheckUpdateManual.disabled = false;
    }
  }

  // 事件監聽綁定
  btnVersionBadge?.addEventListener('click', () => checkUpdate(false, false));
  btnTopUpdateAlert?.addEventListener('click', () => checkUpdate(false, false));
  btnCheckUpdateManual?.addEventListener('click', () => checkUpdate(false, true));
  btnStartPerformUpdate?.addEventListener('click', performUpdate);
  btnCloseUpdateModal?.addEventListener('click', closeModal);
  btnDismissUpdateModal?.addEventListener('click', closeModal);
  updateModal?.addEventListener('click', (e) => {
    if (e.target === updateModal) closeModal();
  });

  // 開機後延遲 1.5 秒執行靜默檢查，之後每 30 分鐘定期靜默巡檢
  setTimeout(() => checkUpdate(true, false), 1500);
  setInterval(() => checkUpdate(true, false), 30 * 60 * 1000);
}

// ============================================================================
// 📖 現場操作指引與系統解決方案彈窗 (Help Guide Sentinel)
// ============================================================================

function initHelpGuideSystem() {
  const btnOpenHelpModal = document.getElementById('btnOpenHelpModal');
  const helpModal = document.getElementById('helpModal');
  const btnCloseHelpModal = document.getElementById('btnCloseHelpModal');
  const btnDismissHelpModal = document.getElementById('btnDismissHelpModal');

  function openHelp() {
    if (helpModal) helpModal.style.display = 'flex';
  }

  function closeHelp() {
    if (helpModal) helpModal.style.display = 'none';
  }

  btnOpenHelpModal?.addEventListener('click', openHelp);
  btnCloseHelpModal?.addEventListener('click', closeHelp);
  btnDismissHelpModal?.addEventListener('click', closeHelp);
  helpModal?.addEventListener('click', (e) => {
    if (e.target === helpModal) closeHelp();
  });

  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && helpModal && helpModal.style.display !== 'none') {
      closeHelp();
    }
  });
}

// ============================================================================
// 📝 Vox 文字速投、1:1 等比畫布、音檔逐句跟讀與內建 .webm 錄音系統
// ============================================================================

let currentTextDefaultStyle = { ...DEFAULT_TEXT_DECK_CONFIG };
let isTextDraftUserModified = false;

let textEditorDraft = normalizeTextDeckPayload({
  id: 'text-draft',
  title: '',
  text: '',
  ...currentTextDefaultStyle
});

function syncTextDefaultStyleFromState(state) {
  if (!state || !state.textDefaultStyle || typeof state.textDefaultStyle !== 'object') return;
  currentTextDefaultStyle = normalizeTextDeckDefaultStyle(state.textDefaultStyle, currentTextDefaultStyle);
  if (!isTextDraftUserModified && textEditorDraft.id === 'text-draft' && !(textEditorDraft.text || '').trim()) {
    textEditorDraft = normalizeTextDeckPayload({
      id: 'text-draft',
      title: '',
      text: '',
      ...currentTextDefaultStyle
    });
    syncTextEditorInputsFromDraft();
  }
}

let textPreviewDebounceTimer = null;
let mediaRecorderInstance = null;
let recordingStream = null;
let recordingCleanup = null;
let recordingChunks = [];
let recordingStartedAt = 0;
let recordingTimerInterval = null;
let isRecordingActive = false;
let isSystemBackendRecording = false;
let isReCueMode = false;
let activeCueStepIndex = 0;
let lastEnumeratedMicsSignature = '';
let recordingAudioCtx = null;
let recordingAnalyser = null;
let recordingMeterRaf = 0;

function fitTextCanvasToViewport(viewportEl, canvasEl) {
  if (!viewportEl || !canvasEl) return;
  const rect = viewportEl.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return;
  const scale = Math.min(rect.width / CANVAS_BASE_WIDTH, rect.height / CANVAS_BASE_HEIGHT);
  canvasEl.style.transform = `scale(${scale})`;
}

const textCanvasResizeObserver = typeof ResizeObserver !== 'undefined'
  ? new ResizeObserver((entries) => {
    for (const entry of entries) {
      const vp = entry.target;
      const canvas = vp.querySelector('.text-stage-canvas');
      if (canvas) fitTextCanvasToViewport(vp, canvas);
    }
  })
  : null;

function renderTextCanvasInto(viewportEl, canvasEl, rawTextDeck, keyVisualUrl = null) {
  if (!viewportEl || !canvasEl || !rawTextDeck) return;
  const textDeck = normalizeTextDeckPayload(rawTextDeck);
  const theme = TEXT_THEMES[textDeck.theme] || TEXT_THEMES.dark;
  const layout = paginateTextDeck(textDeck);
  const isKvOverlay = textDeck.theme === 'kv-overlay';

  if (isKvOverlay && keyVisualUrl) {
    viewportEl.style.backgroundImage = `url("${keyVisualUrl}")`;
    viewportEl.style.backgroundSize = 'cover';
    viewportEl.style.backgroundPosition = 'center';
    viewportEl.style.backgroundColor = '#0b1120';
    canvasEl.style.backgroundColor = 'transparent';
  } else {
    viewportEl.style.backgroundImage = 'none';
    viewportEl.style.backgroundColor = isKvOverlay ? '#0b1120' : theme.bg;
    canvasEl.style.backgroundColor = isKvOverlay ? 'transparent' : theme.bg;
  }
  canvasEl.style.color = theme.color;
  canvasEl.innerHTML = '';

  if (textDeck.hasAudio && textDeck.displayMode === 'focus') {
    const curText = layout.sentences[textDeck.currentSentence] || layout.sentences[0] || textDeck.text || '（請於下方輸入文字）';
    const box = document.createElement('div');
    box.className = 'text-stage-focus-wrap';
    box.style.width = `${textDeck.contentWidthPct}%`;
    box.style.bottom = `${textDeck.focusBoxOffsetPct ?? 10}%`;
    box.style.backgroundColor = isKvOverlay ? theme.cardBg : (textDeck.theme === 'paper' ? 'rgba(255,255,255,0.92)' : 'rgba(15,23,42,0.84)');
    box.style.color = textDeck.theme === 'paper' ? theme.color : theme.highlightColor;
    box.style.fontSize = `${Math.round(textDeck.fontSize * 1.2)}px`;
    box.style.lineHeight = String(textDeck.lineHeight);
    box.textContent = curText;
    canvasEl.appendChild(box);
  } else {
    const inner = document.createElement('div');
    inner.className = isKvOverlay ? 'text-stage-inner text-stage-card-box' : 'text-stage-inner';
    inner.style.width = `${textDeck.contentWidthPct}%`;
    inner.style.fontSize = `${textDeck.fontSize}px`;
    inner.style.lineHeight = String(textDeck.lineHeight);
    inner.style.textAlign = textDeck.align === 'center' ? 'center' : 'left';
    inner.style.gap = `${Math.round(textDeck.fontSize * 0.36)}px`;
    if (isKvOverlay) {
      inner.style.backgroundColor = theme.cardBg;
    }

    const page = layout.pages[textDeck.currentPage] || layout.pages[0] || { sentenceIndices: [], sentences: [] };
    if (page.sentences.length === 0) {
      const emptyEl = document.createElement('div');
      emptyEl.style.opacity = '0.45';
      emptyEl.style.textAlign = 'center';
      emptyEl.textContent = '（請於下方文字速投分頁貼入文字）';
      inner.appendChild(emptyEl);
    } else {
      page.sentences.forEach((sent, idx) => {
        const globalIdx = page.sentenceIndices[idx];
        const p = document.createElement('div');
        p.className = 'text-stage-sentence';
        p.textContent = sent;
        if (textDeck.hasAudio) {
          if (globalIdx === textDeck.currentSentence) {
            p.style.backgroundColor = theme.highlightBg;
            p.style.color = theme.highlightColor;
            p.style.fontWeight = '800';
            p.style.opacity = '1';
          } else {
            p.style.opacity = String(theme.dimOpacity);
          }
        }
        inner.appendChild(p);
      });
    }
    canvasEl.appendChild(inner);
  }

  fitTextCanvasToViewport(viewportEl, canvasEl);
}

function formatCueSec(sec) {
  if (sec === null || sec === undefined || !Number.isFinite(Number(sec))) return '--:--';
  const s = Math.max(0, Number(sec));
  const m = Math.floor(s / 60);
  const rem = (s % 60).toFixed(1).padStart(4, '0');
  return `${String(m).padStart(2, '0')}:${rem}`;
}

function resetTextEditorDraft() {
  isTextDraftUserModified = false;
  textEditorDraft = normalizeTextDeckPayload({
    id: 'text-draft',
    title: '',
    text: '',
    ...currentTextDefaultStyle
  });
  syncTextEditorInputsFromDraft();
  renderTextDock(currentState);
}

function loadTextDeckIntoEditor(deck, { pushPvw = false } = {}) {
  isTextDraftUserModified = true;
  textEditorDraft = normalizeTextDeckPayload(deck);
  syncTextEditorInputsFromDraft();
  renderTextDock(currentState);
  if (pushPvw) {
    dispatchAction('LOAD_TEXT_PVW', { textDeck: textEditorDraft });
  }
}

function syncTextEditorInputsFromDraft() {
  const titleInput = document.getElementById('textDeckTitleInput');
  const contentInput = document.getElementById('textDeckContentInput');
  const splitSelect = document.getElementById('textSplitModeSelect');
  const fontSlider = document.getElementById('textFontSizeSlider');
  const fontVal = document.getElementById('textFontSizeVal');
  const widthSlider = document.getElementById('textWidthSlider');
  const widthVal = document.getElementById('textWidthVal');
  const lhSlider = document.getElementById('textLineHeightSlider');
  const lhVal = document.getElementById('textLineHeightVal');
  const themeSelect = document.getElementById('textThemeSelect');
  const alignSelect = document.getElementById('textAlignSelect');
  const displayModeSelect = document.getElementById('textDisplayModeSelect');
  const saveBtn = document.getElementById('btnSaveTextDeck');

  if (titleInput && document.activeElement !== titleInput) {
    titleInput.value = textEditorDraft.id === 'text-draft' && !textEditorDraft.text ? '' : (textEditorDraft.title || '');
  }
  if (contentInput && document.activeElement !== contentInput) {
    contentInput.value = textEditorDraft.text || '';
  }
  if (splitSelect) splitSelect.value = textEditorDraft.splitMode || 'punctuation';
  if (fontSlider) fontSlider.value = String(textEditorDraft.fontSize);
  if (fontVal) fontVal.textContent = `${textEditorDraft.fontSize}px`;
  if (widthSlider) widthSlider.value = String(textEditorDraft.contentWidthPct);
  if (widthVal) widthVal.textContent = `${textEditorDraft.contentWidthPct}%`;
  if (lhSlider) lhSlider.value = String(textEditorDraft.lineHeight);
  if (lhVal) lhVal.textContent = Number(textEditorDraft.lineHeight).toFixed(2);
  if (themeSelect) themeSelect.value = textEditorDraft.theme || 'dark';
  if (alignSelect) alignSelect.value = textEditorDraft.align || 'left';
  if (displayModeSelect) {
    displayModeSelect.disabled = !textEditorDraft.hasAudio;
    displayModeSelect.value = textEditorDraft.hasAudio ? (textEditorDraft.displayMode || 'page') : 'page';
  }
  if (saveBtn) {
    saveBtn.textContent = textEditorDraft.id && textEditorDraft.id !== 'text-draft' ? '💾 更新流程卡' : '➕ 加入流程';
  }
}

function renderTextDock(state) {
  const audioSelect = document.getElementById('textAudioBindSelect');
  const cuePanel = document.getElementById('textAudioCuePanel');
  const cueAudio = document.getElementById('textDockCueAudio');
  const sentList = document.getElementById('textSentenceList');
  const summaryBadge = document.getElementById('textLayoutSummaryBadge');
  const displayModeSelect = document.getElementById('textDisplayModeSelect');

  const normalized = normalizeTextDeckPayload(textEditorDraft);
  textEditorDraft = normalized;
  const layout = paginateTextDeck(normalized);

  if (summaryBadge) {
    summaryBadge.textContent = normalized.hasAudio
      ? `${layout.totalPages} 頁 · ${layout.sentences.length} 句 · 🎙️ 已綁音檔`
      : `${layout.totalPages} 頁 · ${layout.sentences.length} 句`;
  }

  if (displayModeSelect) {
    displayModeSelect.disabled = !normalized.hasAudio;
    displayModeSelect.value = normalized.hasAudio ? normalized.displayMode : 'page';
  }

  if (audioSelect) {
    const audioPool = state?.audioPool || [];
    const curVal = normalized.audioId || '';
    const optionsHtml = ['<option value="">🔇 無音檔（單純整頁自動分頁）</option>'];
    for (const a of audioPool) {
      const prefix = a.isRecording ? '🎙️ ' : '🎵 ';
      optionsHtml.push(`<option value="${a.id}">${prefix}${a.title || a.fileName}</option>`);
    }
    const nextHtml = optionsHtml.join('');
    if (audioSelect.dataset.lastHtml !== nextHtml) {
      audioSelect.innerHTML = nextHtml;
      audioSelect.dataset.lastHtml = nextHtml;
    }
    audioSelect.value = curVal;
  }

  if (cuePanel) {
    cuePanel.style.display = normalized.hasAudio ? 'flex' : 'none';
  }
  const boundAudioItem = normalized.hasAudio
    ? (state?.audioPool || []).find(
      (a) => a.id === normalized.audioId || (normalized.audioFileName && a.fileName === normalized.audioFileName)
    )
    : null;
  const renameAudioBtn = document.getElementById('btnTextRenameAudio');
  const downloadAudioBtn = document.getElementById('btnTextDownloadAudio');
  if (renameAudioBtn) {
    renameAudioBtn.style.display = boundAudioItem?.isRecording ? 'inline-flex' : 'none';
  }
  if (downloadAudioBtn) {
    if (normalized.hasAudio && normalized.audioUrl) {
      downloadAudioBtn.href = normalized.audioUrl;
      downloadAudioBtn.download = normalized.audioFileName || `${normalized.audioTitle || 'recording'}.webm`;
      downloadAudioBtn.style.display = 'inline-flex';
    } else {
      downloadAudioBtn.removeAttribute('href');
      downloadAudioBtn.style.display = 'none';
    }
  }
  if (cueAudio && normalized.hasAudio && normalized.audioUrl) {
    if (cueAudio.getAttribute('src') !== normalized.audioUrl) {
      cueAudio.src = normalized.audioUrl;
    }
  } else if (cueAudio && !normalized.hasAudio && cueAudio.getAttribute('src')) {
    cueAudio.pause();
    cueAudio.removeAttribute('src');
  }

  if (sentList && normalized.hasAudio) {
    sentList.innerHTML = '';
    layout.sentences.forEach((sent, idx) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      const isCur = idx === normalized.currentSentence;
      btn.className = `text-sentence-item ${isCur ? 'is-active' : ''}`;
      const cueLabel = formatCueSec(normalized.cues?.[idx]);
      btn.innerHTML = `<span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${idx + 1}. ${sent.replace(/</g, '&lt;')}</span><span class="text-sentence-cue-tag">${cueLabel}</span>`;
      btn.addEventListener('click', () => {
        textEditorDraft.currentSentence = idx;
        textEditorDraft.currentPage = layout.sentenceToPage[idx] ?? 0;
        if (currentState?.outputMode === 'text' && currentState?.activeMedia?.id === textEditorDraft.id) {
          dispatchAction('UPDATE_PGM_TEXT_STATE', { currentSentence: idx });
        } else {
          dispatchAction('LOAD_TEXT_PVW', { textDeck: textEditorDraft });
        }
        renderTextDock(currentState);
      });
      sentList.appendChild(btn);
    });
  }
}

function updateRecordingMeterLevel(pct) {
  const wrap = document.getElementById('textRecordMeterWrap');
  const fill = document.getElementById('textRecordMeterFill');
  if (!wrap || !fill) return;
  wrap.style.display = 'block';
  const clamped = Math.min(100, Math.max(4, Math.round(Number(pct) || 0)));
  fill.style.width = `${clamped}%`;
  fill.style.background = clamped >= 85 ? '#ef4444' : clamped >= 60 ? '#f59e0b' : '#22c55e';
}

function stopRecordingMeter() {
  if (recordingMeterRaf) {
    cancelAnimationFrame(recordingMeterRaf);
    recordingMeterRaf = 0;
  }
  if (recordingAnalyser) {
    try { recordingAnalyser.disconnect(); } catch { }
    recordingAnalyser = null;
  }
  if (recordingAudioCtx) {
    try { recordingAudioCtx.close().catch(() => { }); } catch { }
    recordingAudioCtx = null;
  }
  const wrap = document.getElementById('textRecordMeterWrap');
  const fill = document.getElementById('textRecordMeterFill');
  if (fill) {
    fill.style.width = '0%';
    fill.style.background = '#22c55e';
  }
  if (wrap) wrap.style.display = 'none';
}

function startRecordingMeter(stream) {
  stopRecordingMeter();
  const wrap = document.getElementById('textRecordMeterWrap');
  const fill = document.getElementById('textRecordMeterFill');
  const AudioCtx = window.AudioContext || window.webkitAudioContext;
  if (!stream || !wrap || !fill || !AudioCtx) return;
  try {
    recordingAudioCtx = new AudioCtx();
    const source = recordingAudioCtx.createMediaStreamSource(stream);
    recordingAnalyser = recordingAudioCtx.createAnalyser();
    recordingAnalyser.fftSize = 256;
    source.connect(recordingAnalyser);
    wrap.style.display = 'block';

    const data = new Uint8Array(recordingAnalyser.fftSize);
    const tick = () => {
      if (!recordingAnalyser || !isRecordingActive) return;
      recordingAnalyser.getByteTimeDomainData(data);
      let sumSq = 0;
      for (let i = 0; i < data.length; i++) {
        const norm = (data[i] - 128) / 128;
        sumSq += norm * norm;
      }
      const rms = Math.sqrt(sumSq / data.length);
      const pct = Math.min(100, Math.max(4, Math.round(rms * 320)));
      fill.style.width = `${pct}%`;
      fill.style.background = pct >= 85 ? '#ef4444' : pct >= 60 ? '#f59e0b' : '#22c55e';
      recordingMeterRaf = requestAnimationFrame(tick);
    };
    recordingMeterRaf = requestAnimationFrame(tick);
  } catch {
    stopRecordingMeter();
  }
}

function formatMicPermissionError(err) {
  const msg = String(err?.message || err || '');
  if (err?.name === 'NotAllowedError' || /permission denied|notallowederror/i.test(msg)) {
    return (
      '無法取得麥克風權限（Permission denied）。\n\n' +
      '請檢查以下兩項：\n' +
      '1. Windows「設定 ➔ 隱私權與安全性 ➔ 麥克風」是否已開啟「允許傳統型應用程式存取您的麥克風」；\n' +
      '2. 若使用主控台獨立視窗，請關閉後重新啟動 PPT Stage Deck 以自動套用本機麥克風授權。'
    );
  }
  if (err?.name === 'NotFoundError' || err?.name === 'DevicesNotFoundError') {
    return '找不到可用的麥克風裝置，請確認麥克風已接妥並點擊【🔄】重新偵測。';
  }
  return `無法啟動麥克風錄音：${msg}`;
}

async function refreshMicDeviceList({ force = false, requestPermission = false } = {}) {
  const micSelect = document.getElementById('textMicSelect');
  if (!micSelect || !navigator.mediaDevices || !navigator.mediaDevices.enumerateDevices) return;
  try {
    if (requestPermission && navigator.mediaDevices.getUserMedia) {
      let tempStream = null;
      try {
        tempStream = await navigator.mediaDevices.getUserMedia({ audio: true });
      } catch (permErr) {
        window.alert(formatMicPermissionError(permErr));
        return;
      } finally {
        tempStream?.getTracks().forEach((t) => t.stop());
      }
    }
    const devices = await navigator.mediaDevices.enumerateDevices();
    const audioInputs = devices.filter((d) => d.kind === 'audioinput');
    const signature = audioInputs.map((d) => `${d.deviceId}|${d.label || ''}`).join(';;');
    if (!force && signature === lastEnumeratedMicsSignature && micSelect.options.length > 1) return;
    lastEnumeratedMicsSignature = signature;
    const prevVal = micSelect.value;
    micSelect.innerHTML = [
      '<option value="">🎙️ 預設麥克風</option>',
      '<option value="__system_audio__">🔊 本機系統聲音（一鍵直錄）</option>',
      '<option value="__system_plus_mic__">🎛️ 系統聲音 ＋ 麥克風（一鍵混音）</option>'
    ].join('');
    audioInputs.forEach((d, idx) => {
      const opt = document.createElement('option');
      opt.value = d.deviceId;
      opt.textContent = `🎙️ ${d.label || `麥克風裝置 #${idx + 1}`}`;
      micSelect.appendChild(opt);
    });
    if (prevVal && [...micSelect.options].some((o) => o.value === prevVal)) {
      micSelect.value = prevVal;
    }
  } catch { }
}

function scheduleTextPreviewSync() {
  if (textPreviewDebounceTimer) clearTimeout(textPreviewDebounceTimer);
  textPreviewDebounceTimer = setTimeout(() => {
    textEditorDraft = normalizeTextDeckPayload(textEditorDraft);
    renderTextDock(currentState);
    if (textEditorDraft.text.trim()) {
      dispatchAction('LOAD_TEXT_PVW', { textDeck: textEditorDraft });
    }
  }, 120);
}

function markNextSentenceCue(elapsedSec) {
  const layout = paginateTextDeck(textEditorDraft);
  if (layout.sentences.length === 0) return;
  if (!Array.isArray(textEditorDraft.cues)) {
    textEditorDraft.cues = new Array(layout.sentences.length).fill(null);
  }
  const idx = Math.min(activeCueStepIndex, layout.sentences.length - 1);
  textEditorDraft.cues[idx] = Math.round(Math.max(0, elapsedSec) * 100) / 100;
  textEditorDraft.currentSentence = idx;
  textEditorDraft.currentPage = layout.sentenceToPage[idx] ?? 0;
  activeCueStepIndex = Math.min(layout.sentences.length - 1, idx + 1);
  renderTextDock(currentState);
  dispatchAction('LOAD_TEXT_PVW', { textDeck: textEditorDraft });
}

function initTextDockSystem() {
  const pgmVp = document.getElementById('pgmTextStage');
  const pvwVp = document.getElementById('pvwTextStage');
  if (textCanvasResizeObserver) {
    if (pgmVp) textCanvasResizeObserver.observe(pgmVp);
    if (pvwVp) textCanvasResizeObserver.observe(pvwVp);
  }

  refreshMicDeviceList();
  navigator.mediaDevices?.addEventListener?.('devicechange', () => refreshMicDeviceList({ force: true }));

  const micSelectEl = document.getElementById('textMicSelect');
  const refreshMicBtn = document.getElementById('btnRefreshTextMics');
  const renameAudioBtn = document.getElementById('btnTextRenameAudio');

  refreshMicBtn?.addEventListener('click', async () => {
    refreshMicBtn.disabled = true;
    try {
      await refreshMicDeviceList({ force: true, requestPermission: true });
    } finally {
      refreshMicBtn.disabled = false;
    }
  });

  micSelectEl?.addEventListener('focus', async () => {
    const hasAnonymous = [...micSelectEl.options].some((o) => o.textContent.includes('麥克風裝置 #'));
    if (!hasAnonymous) return;
    try {
      const perm = await navigator.permissions?.query?.({ name: 'microphone' });
      if (perm?.state === 'granted') {
        await refreshMicDeviceList({ force: true });
      }
    } catch { }
  });

  renameAudioBtn?.addEventListener('click', async () => {
    if (!textEditorDraft.hasAudio || !textEditorDraft.audioId) return;
    const currentLabel = textEditorDraft.audioTitle || textEditorDraft.audioFileName || '';
    const nextName = window.prompt('請輸入新的錄音檔名稱（不需填寫副檔名）：', currentLabel);
    if (!nextName || !nextName.trim() || nextName.trim() === currentLabel.trim()) return;
    try {
      const res = await fetch('/api/recordings/rename', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: textEditorDraft.audioId,
          fileName: textEditorDraft.audioFileName,
          newTitle: nextName.trim()
        })
      });
      const data = await res.json();
      if (!data?.ok) {
        window.alert(`改名失敗：${data?.error || '未知錯誤'}`);
        return;
      }
      if (data.recording) {
        textEditorDraft.audioId = data.recording.id;
        textEditorDraft.audioUrl = data.recording.url;
        textEditorDraft.audioFileName = data.recording.fileName;
        textEditorDraft.audioTitle = data.recording.title || data.recording.fileName;
      }
      if (data.state) renderState(data.state);
      syncTextEditorInputsFromDraft();
      renderTextDock(currentState);
      if (textEditorDraft.text.trim()) {
        dispatchAction('LOAD_TEXT_PVW', { textDeck: textEditorDraft });
      }
    } catch (err) {
      window.alert(`改名失敗：${err.message || err}`);
    }
  });

  const titleInput = document.getElementById('textDeckTitleInput');
  const contentInput = document.getElementById('textDeckContentInput');
  const splitSelect = document.getElementById('textSplitModeSelect');
  const fontSlider = document.getElementById('textFontSizeSlider');
  const widthSlider = document.getElementById('textWidthSlider');
  const lhSlider = document.getElementById('textLineHeightSlider');
  const themeSelect = document.getElementById('textThemeSelect');
  const alignSelect = document.getElementById('textAlignSelect');
  const displayModeSelect = document.getElementById('textDisplayModeSelect');
  const audioSelect = document.getElementById('textAudioBindSelect');
  const audioFileInput = document.getElementById('textAudioFileInput');
  const subtitleFileInput = document.getElementById('textSubtitleFileInput');
  const recBtn = document.getElementById('btnTextRecordToggle');
  const markCueBtn = document.getElementById('btnTextMarkCue');
  const recTimerEl = document.getElementById('textRecordTimer');
  const reCueBtn = document.getElementById('btnTextReCueToggle');
  const cueAudio = document.getElementById('textDockCueAudio');

  titleInput?.addEventListener('input', () => {
    isTextDraftUserModified = true;
    textEditorDraft.title = titleInput.value;
    scheduleTextPreviewSync();
  });

  contentInput?.addEventListener('input', () => {
    isTextDraftUserModified = true;
    textEditorDraft.text = contentInput.value;
    scheduleTextPreviewSync();
  });

  splitSelect?.addEventListener('change', () => {
    isTextDraftUserModified = true;
    textEditorDraft.splitMode = splitSelect.value;
    textEditorDraft.currentPage = 0;
    textEditorDraft.currentSentence = 0;
    scheduleTextPreviewSync();
  });

  fontSlider?.addEventListener('input', () => {
    isTextDraftUserModified = true;
    textEditorDraft.fontSize = Number(fontSlider.value) || 56;
    const valEl = document.getElementById('textFontSizeVal');
    if (valEl) valEl.textContent = `${textEditorDraft.fontSize}px`;
    scheduleTextPreviewSync();
  });

  widthSlider?.addEventListener('input', () => {
    isTextDraftUserModified = true;
    textEditorDraft.contentWidthPct = Number(widthSlider.value) || 84;
    const valEl = document.getElementById('textWidthVal');
    if (valEl) valEl.textContent = `${textEditorDraft.contentWidthPct}%`;
    scheduleTextPreviewSync();
  });

  lhSlider?.addEventListener('input', () => {
    isTextDraftUserModified = true;
    textEditorDraft.lineHeight = Number(lhSlider.value) || 1.55;
    const valEl = document.getElementById('textLineHeightVal');
    if (valEl) valEl.textContent = textEditorDraft.lineHeight.toFixed(2);
    scheduleTextPreviewSync();
  });

  themeSelect?.addEventListener('change', () => {
    isTextDraftUserModified = true;
    textEditorDraft.theme = themeSelect.value;
    scheduleTextPreviewSync();
  });

  alignSelect?.addEventListener('change', () => {
    isTextDraftUserModified = true;
    textEditorDraft.align = alignSelect.value;
    scheduleTextPreviewSync();
  });

  displayModeSelect?.addEventListener('change', () => {
    isTextDraftUserModified = true;
    textEditorDraft.displayMode = displayModeSelect.value;
    scheduleTextPreviewSync();
  });

  audioSelect?.addEventListener('change', () => {
    const selectedId = audioSelect.value;
    if (!selectedId) {
      textEditorDraft.audioId = null;
      textEditorDraft.audioUrl = null;
      textEditorDraft.audioFileName = null;
      textEditorDraft.audioTitle = null;
      textEditorDraft.hasAudio = false;
      textEditorDraft.displayMode = 'page';
    } else {
      const found = (currentState?.audioPool || []).find((a) => a.id === selectedId);
      if (found) {
        textEditorDraft.audioId = found.id;
        textEditorDraft.audioUrl = found.url;
        textEditorDraft.audioFileName = found.fileName;
        textEditorDraft.audioTitle = found.title || found.fileName;
        textEditorDraft.hasAudio = true;
      }
    }
    syncTextEditorInputsFromDraft();
    scheduleTextPreviewSync();
  });

  // 挑選本機音檔上傳並自動綁定
  document.getElementById('btnPickTextAudio')?.addEventListener('click', () => {
    audioFileInput?.click();
  });

  audioFileInput?.addEventListener('change', async () => {
    const file = audioFileInput.files?.[0];
    if (!file) return;
    try {
      const res = await fetch(`/api/upload-media?filename=${encodeURIComponent(file.name)}`, {
        method: 'POST',
        body: file
      });
      const data = await res.json();
      if (data?.state) renderState(data.state);
      const added = (data?.state?.audioPool || []).find((a) => a.fileName === data.fileName);
      if (added) {
        textEditorDraft.audioId = added.id;
        textEditorDraft.audioUrl = added.url;
        textEditorDraft.audioFileName = added.fileName;
        textEditorDraft.audioTitle = added.title || added.fileName;
        textEditorDraft.hasAudio = true;
        syncTextEditorInputsFromDraft();
        renderTextDock(currentState);
        scheduleTextPreviewSync();
      }
    } catch (err) {
      console.error('[TextDock] Upload audio failed:', err);
    } finally {
      audioFileInput.value = '';
    }
  });

  // 匯入 SRT / LRC 字幕時間軸
  document.getElementById('btnImportTextSubtitle')?.addEventListener('click', () => {
    subtitleFileInput?.click();
  });

  subtitleFileInput?.addEventListener('change', async () => {
    const file = subtitleFileInput.files?.[0];
    if (!file) return;
    try {
      const raw = await file.text();
      const entries = parseSrtOrLrc(raw);
      if (entries.length > 0) {
        textEditorDraft.splitMode = 'newline';
        textEditorDraft.text = entries.map((e) => e.text).join('\n');
        textEditorDraft.cues = entries.map((e) => e.time);
        textEditorDraft.currentPage = 0;
        textEditorDraft.currentSentence = 0;
        syncTextEditorInputsFromDraft();
        renderTextDock(currentState);
        dispatchAction('LOAD_TEXT_PVW', { textDeck: textEditorDraft });
      }
    } finally {
      subtitleFileInput.value = '';
    }
  });

  // 內建錄音（方案 B：本機系統聲音 / 系統＋麥克風走 Windows 原生 WASAPI 一鍵靜默直錄 .wav，零彈窗；實體麥克風走瀏覽器 MediaRecorder .webm）
  function buildRecordingFileStem(suffix = '') {
    const now = new Date();
    const stamp = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}_${String(now.getHours()).padStart(2, '0')}${String(now.getMinutes()).padStart(2, '0')}${String(now.getSeconds()).padStart(2, '0')}`;
    const baseLabel = (textEditorDraft.title || (suffix ? `現場${suffix}` : '現場錄音')).replace(/[<>:"/\\|?*\s]+/g, '_').slice(0, 18);
    return `${baseLabel}_${stamp}`;
  }

  function applySavedRecordingToDraft(data) {
    if (data?.state) renderState(data.state);
    if (data?.recording) {
      textEditorDraft.audioId = data.recording.id;
      textEditorDraft.audioUrl = data.recording.url;
      textEditorDraft.audioFileName = data.recording.fileName;
      textEditorDraft.audioTitle = data.recording.title || data.recording.fileName;
      textEditorDraft.hasAudio = true;
      syncTextEditorInputsFromDraft();
      renderTextDock(currentState);
      if (textEditorDraft.text.trim()) {
        dispatchAction('LOAD_TEXT_PVW', { textDeck: textEditorDraft });
      }
    }
  }

  async function finishActiveRecording() {
    if (!isRecordingActive) return;
    isRecordingActive = false;
    const wasSystemBackend = isSystemBackendRecording;
    isSystemBackendRecording = false;
    stopRecordingMeter();
    if (recordingTimerInterval) {
      clearInterval(recordingTimerInterval);
      recordingTimerInterval = null;
    }
    if (recBtn) {
      recBtn.textContent = '🎙️ 開始錄音';
      recBtn.classList.remove('btn-rec-active');
      recBtn.classList.add('btn-rec-idle');
    }
    if (markCueBtn && !isReCueMode) markCueBtn.style.display = 'none';
    if (recTimerEl) recTimerEl.style.display = 'none';

    if (wasSystemBackend) {
      try {
        const res = await fetch('/api/recordings/system/stop', { method: 'POST' });
        const data = await res.json();
        if (data?.ok) {
          applySavedRecordingToDraft(data);
        } else if (data?.error) {
          window.alert(`停止系統錄音失敗：${data.error}`);
        }
      } catch (err) {
        console.error('[TextDock] System recording stop failed:', err);
      }
      return;
    }

    try {
      if (mediaRecorderInstance && mediaRecorderInstance.state !== 'inactive') {
        mediaRecorderInstance.stop();
      }
    } catch { }
  }

  function enterActiveRecordingUi() {
    isRecordingActive = true;
    recordingStartedAt = Date.now();
    activeCueStepIndex = 0;
    const layout = paginateTextDeck(textEditorDraft);
    if (layout.sentences.length > 0) {
      textEditorDraft.cues = new Array(layout.sentences.length).fill(null);
      textEditorDraft.cues[0] = 0;
      activeCueStepIndex = layout.sentences.length > 1 ? 1 : 0;
    }
    recBtn.textContent = '⏹ 停止並存檔';
    recBtn.classList.remove('btn-rec-idle');
    recBtn.classList.add('btn-rec-active');
    if (markCueBtn) markCueBtn.style.display = 'inline-flex';
    if (recTimerEl) {
      recTimerEl.textContent = '00:00';
      recTimerEl.style.display = 'inline-block';
    }
    recordingTimerInterval = setInterval(() => {
      const sec = Math.floor((Date.now() - recordingStartedAt) / 1000);
      if (recTimerEl) {
        recTimerEl.textContent = `${String(Math.floor(sec / 60)).padStart(2, '0')}:${String(sec % 60).padStart(2, '0')}`;
      }
    }, 300);
  }

  recBtn?.addEventListener('click', async () => {
    if (!isRecordingActive) {
      try {
        const micId = document.getElementById('textMicSelect')?.value || '';

        // 方案 B：本機系統聲音 / 系統＋麥克風混音 ➔ 後端 Windows WASAPI 靜默一鍵直錄（零彈窗）
        if (micId === '__system_audio__' || micId === '__system_plus_mic__') {
          const mode = micId === '__system_plus_mic__' ? 'system_plus_mic' : 'system';
          const fileName = `${buildRecordingFileStem(mode === 'system_plus_mic' ? '系統混音' : '系統音')}.wav`;
          recBtn.disabled = true;
          try {
            const res = await fetch('/api/recordings/system/start', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ fileName, mode })
            });
            const data = await res.json();
            if (!data?.ok) {
              throw new Error(data?.error || '無法啟動 Windows WASAPI 系統錄音引擎');
            }
            isSystemBackendRecording = true;
            enterActiveRecordingUi();
            updateRecordingMeterLevel(6);
          } finally {
            recBtn.disabled = false;
          }
          return;
        }

        // 一般麥克風 ➔ 瀏覽器 MediaRecorder .webm 直錄
        const constraints = {
          audio: micId ? { deviceId: { exact: micId } } : true
        };
        const micStream = await navigator.mediaDevices.getUserMedia(constraints);
        await refreshMicDeviceList({ force: true });
        recordingStream = micStream;
        recordingCleanup = () => {
          micStream.getTracks().forEach((t) => t.stop());
        };
        const mimeType = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
          ? 'audio/webm;codecs=opus'
          : 'audio/webm';
        mediaRecorderInstance = new MediaRecorder(recordingStream, { mimeType });
        recordingChunks = [];

        mediaRecorderInstance.ondataavailable = (ev) => {
          if (ev.data && ev.data.size > 0) recordingChunks.push(ev.data);
        };
        mediaRecorderInstance.onstop = async () => {
          const blob = new Blob(recordingChunks, { type: 'audio/webm' });
          const fileName = `${buildRecordingFileStem()}.webm`;
          try {
            const res = await fetch(`/api/recordings/upload?filename=${encodeURIComponent(fileName)}`, {
              method: 'POST',
              headers: { 'Content-Type': 'audio/webm' },
              body: blob
            });
            const data = await res.json();
            applySavedRecordingToDraft(data);
          } catch (err) {
            console.error('[TextDock] Recording upload failed:', err);
          } finally {
            stopRecordingMeter();
            try { recordingCleanup?.(); } catch { }
            recordingCleanup = null;
            recordingStream = null;
          }
        };

        mediaRecorderInstance.start(250);
        isSystemBackendRecording = false;
        enterActiveRecordingUi();
        startRecordingMeter(recordingStream);
      } catch (err) {
        window.alert(formatMicPermissionError(err));
      }
    } else {
      await finishActiveRecording();
    }
  });

  // 邊錄音 / 事後補打點按鈕
  markCueBtn?.addEventListener('click', () => {
    if (isRecordingActive) {
      markNextSentenceCue((Date.now() - recordingStartedAt) / 1000);
    } else if (isReCueMode && cueAudio) {
      markNextSentenceCue(cueAudio.currentTime || 0);
    }
  });

  reCueBtn?.addEventListener('click', () => {
    isReCueMode = !isReCueMode;
    if (isReCueMode) {
      activeCueStepIndex = 0;
      const layout = paginateTextDeck(textEditorDraft);
      textEditorDraft.cues = new Array(layout.sentences.length).fill(null);
      reCueBtn.textContent = '⏹ 結束補打點';
      reCueBtn.style.background = '#f59e0b';
      reCueBtn.style.color = '#ffffff';
      if (markCueBtn) markCueBtn.style.display = 'inline-flex';
      if (cueAudio) {
        cueAudio.currentTime = 0;
        cueAudio.play().catch(() => { });
      }
    } else {
      reCueBtn.textContent = '📍 補打點';
      reCueBtn.style.background = '';
      reCueBtn.style.color = '';
      if (markCueBtn && !isRecordingActive) markCueBtn.style.display = 'none';
      cueAudio?.pause();
    }
  });

  document.getElementById('btnTextClearCues')?.addEventListener('click', () => {
    const layout = paginateTextDeck(textEditorDraft);
    textEditorDraft.cues = new Array(layout.sentences.length).fill(null);
    renderTextDock(currentState);
    scheduleTextPreviewSync();
  });

  // 儲存並加入左側流程隊列
  document.getElementById('btnSaveTextDeck')?.addEventListener('click', async () => {
    if (!textEditorDraft.text.trim()) {
      window.alert('請先貼入文字內容再加入左側流程隊列。');
      return;
    }
    try {
      const res = await fetch('/api/texts/save', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(textEditorDraft)
      });
      const data = await res.json();
      if (data?.textDeck) {
        textEditorDraft = normalizeTextDeckPayload(data.textDeck);
        syncTextEditorInputsFromDraft();
      }
      if (data?.state) renderState(data.state);
    } catch (err) {
      console.error('[TextDock] Save text deck failed:', err);
    }
  });

  document.getElementById('btnSaveTextToLibrary')?.addEventListener('click', async () => {
    if (!textEditorDraft.text.trim()) {
      window.alert('請先貼入文字內容再存入常用素材池。');
      return;
    }
    const btn = document.getElementById('btnSaveTextToLibrary');
    if (btn) btn.disabled = true;
    try {
      const ok = await importDeckItemToLibrary({
        type: 'text',
        payload: normalizeTextDeckPayload(textEditorDraft)
      });
      if (ok && btn) {
        btn.textContent = '✅ 已入池';
        setTimeout(() => { btn.textContent = '⭐ 存素材池'; }, 1600);
      }
    } finally {
      if (btn) btn.disabled = false;
    }
  });

  document.getElementById('btnClearTextDeck')?.addEventListener('click', () => {
    resetTextEditorDraft();
  });

  document.getElementById('btnTextSaveDefault')?.addEventListener('click', async () => {
    const btn = document.getElementById('btnTextSaveDefault');
    const stylePayload = {
      fontSize: textEditorDraft.fontSize,
      contentWidthPct: textEditorDraft.contentWidthPct,
      lineHeight: textEditorDraft.lineHeight,
      theme: textEditorDraft.theme,
      align: textEditorDraft.align,
      splitMode: textEditorDraft.splitMode,
      displayMode: document.getElementById('textDisplayModeSelect')?.value || textEditorDraft.displayMode || 'page'
    };
    if (btn) btn.disabled = true;
    try {
      const res = await fetch('/api/texts/default-style', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(stylePayload)
      });
      const data = await res.json();
      if (data?.ok && data.defaultStyle) {
        currentTextDefaultStyle = normalizeTextDeckDefaultStyle(data.defaultStyle, currentTextDefaultStyle);
        if (data.state) renderState(data.state);
        if (btn) {
          btn.textContent = '✅ 已設預設';
          btn.classList.add('is-saved-flash');
          setTimeout(() => {
            btn.textContent = '📌 設為預設';
            btn.classList.remove('is-saved-flash');
          }, 1800);
        }
      }
    } catch (err) {
      console.error('[TextDock] Save default style failed:', err);
    } finally {
      if (btn) btn.disabled = false;
    }
  });

  document.getElementById('btnSendTextPvw')?.addEventListener('click', () => {
    textEditorDraft = normalizeTextDeckPayload(textEditorDraft);
    dispatchAction('LOAD_TEXT_PVW', { textDeck: textEditorDraft });
  });

  document.getElementById('btnSendTextPgm')?.addEventListener('click', () => {
    textEditorDraft = normalizeTextDeckPayload(textEditorDraft);
    dispatchAction('PLAY_TEXT_PGM', { textDeck: textEditorDraft });
  });

  // PGM 底部有音檔文字卡控制列
  document.getElementById('btnPgmTextPrev')?.addEventListener('click', () => {
    dispatchAction('PGM_PREV');
  });
  document.getElementById('btnPgmTextNext')?.addEventListener('click', () => {
    dispatchAction('PGM_NEXT');
  });
  document.getElementById('btnPgmTextPlayPause')?.addEventListener('click', () => {
    const td = currentState?.activeMedia;
    if (!td || td.type !== 'text') return;
    dispatchAction('UPDATE_PGM_TEXT_STATE', { isPlaying: !td.isPlaying });
  });
  document.getElementById('btnPgmTextModeToggle')?.addEventListener('click', () => {
    const td = currentState?.activeMedia;
    if (!td || td.type !== 'text' || !td.hasAudio) return;
    const nextMode = td.displayMode === 'focus' ? 'page' : 'focus';
    dispatchAction('UPDATE_PGM_TEXT_STATE', { displayMode: nextMode });
  });
}

// ============================================================================
// 🗂️ 跨場次永久常用素材池 (Library Pool) ＆ ⚡ 左欄 6 宮格快捷盤 (Shotbox)
// ============================================================================

let currentLibraryCategory = 'all';
let currentLibrarySearch = '';
let currentDraggedLibraryId = null;
let activeAssignMenuLibId = null;

function escapeHtmlAttr(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export async function uploadFilesToLibrary(fileList, bindPad = null) {
  const files = Array.from(fileList || []);
  if (files.length === 0) return;
  const badge = document.getElementById('libraryCountBadge');
  const prevText = badge ? badge.textContent : '';
  for (let i = 0; i < files.length; i++) {
    const file = files[i];
    if (badge) badge.textContent = `匯入 ${i + 1}/${files.length}`;
    const encoded = encodeURIComponent(file.name);
    const padParam = (i === 0 && bindPad) ? `&bindPad=${encodeURIComponent(String(bindPad))}` : '';
    try {
      const res = await fetch(`/api/library/upload?filename=${encoded}${padParam}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/octet-stream',
          'X-File-Name': encoded
        },
        body: file
      });
      const data = await res.json();
      if (!data?.ok) {
        window.alert(`素材「${file.name}」存入素材池失敗：${data?.error || '未知錯誤'}`);
      } else if (data.state) {
        renderState(data.state);
      }
    } catch (err) {
      window.alert(`素材「${file.name}」上傳異常：${err.message}`);
    }
  }
  if (badge && !currentState) badge.textContent = prevText;
}

export async function importDeckItemToLibrary({ type, id = '', payload = null, bindPad = null, reuseExisting = undefined } = {}) {
  try {
    const res = await fetch('/api/library/import-item', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ type, id, payload, bindPad, reuseExisting })
    });
    const data = await res.json();
    if (!data?.ok) {
      window.alert(`存入常用素材池失敗：${data?.error || '未知錯誤'}`);
      return false;
    }
    if (data.state) renderState(data.state);
    return true;
  } catch (err) {
    window.alert(`存入常用素材池異常：${err.message}`);
    return false;
  }
}

export async function pushLibraryItemToFlow(libraryId, { targetFlowKey = null, insertBefore = true } = {}) {
  if (!libraryId) return null;
  try {
    const res = await fetch('/api/library/push-to-flow', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ libraryId })
    });
    const data = await res.json();
    if (!data?.ok) {
      window.alert(`加入當日流程失敗：${data?.error || '未知錯誤'}`);
      return null;
    }
    const newFlowKey = data.flowKey;
    if (newFlowKey) {
      const removed = getRemovedFlowKeys().filter((k) => k !== newFlowKey);
      saveRemovedFlowKeys(removed);

      const queueEl = document.getElementById('scheduleQueueList');
      const domKeys = queueEl
        ? Array.from(queueEl.querySelectorAll('.pool-item')).map((n) => n.dataset.flowKey).filter(Boolean)
        : getFlowOrderKeys();
      if (targetFlowKey && domKeys.includes(targetFlowKey)) {
        const cleaned = domKeys.filter((k) => k !== newFlowKey);
        const idx = cleaned.indexOf(targetFlowKey);
        cleaned.splice(insertBefore ? idx : idx + 1, 0, newFlowKey);
        saveFlowOrderKeys(cleaned);
      } else if (!domKeys.includes(newFlowKey)) {
        saveFlowOrderKeys([...domKeys, newFlowKey]);
      } else {
        saveFlowOrderKeys(domKeys);
      }
    }
    if (data.state) renderState(data.state);
    return {
      ok: true,
      runtimeId: data.runtimeId,
      flowKey: data.flowKey,
      type: data.type,
      state: data.state
    };
  } catch (err) {
    window.alert(`加入當日流程異常：${err.message}`);
    return null;
  }
}

async function activateLibraryCardTarget(item, mode = 'pvw') {
  if (!item) return;
  if (shouldAutoPushLibraryItemToFlow(item)) {
    const flowRes = await pushLibraryItemToFlow(item.id);
    if (flowRes && flowRes.ok && flowRes.runtimeId) {
      if (item.type === 'video') {
        const flowVideo = (currentState?.videoPool || []).find((v) => v.id === flowRes.runtimeId);
        selectedVideoItem = flowVideo ? { ...flowVideo } : { ...item, id: flowRes.runtimeId };
      }
      dispatchLibraryVisualTarget({ ...item, id: flowRes.runtimeId }, mode);
      return;
    }
  }
  if (item.type === 'video' || item.type === 'audio') {
    selectedVideoItem = { ...item };
  }
  dispatchLibraryVisualTarget(item, mode);
}

function dispatchLibraryVisualTarget(item, mode = 'pvw') {
  if (!item) return;
  const isPgm = mode === 'pgm';
  if (item.type === 'ppt' || item.type === 'pdf' || item.type === 'word') {
    currentPptDockTargetSlot = isPgm ? 'pgm' : 'pvw';
    dispatchAction(isPgm ? 'LOAD_PGM' : 'LOAD_PVW', { deckId: item.id });
    return;
  }
  if (item.type === 'amrtf') {
    dispatchAction(isPgm ? 'PLAY_AMRTF_PGM' : 'LOAD_AMRTF_PVW', { cueId: item.id });
    return;
  }
  if (item.type === 'web') {
    dispatchAction(isPgm ? 'PLAY_WEB_PGM' : 'LOAD_WEB_PVW', { cueId: item.id });
    return;
  }
  if (item.type === 'text') {
    dispatchAction(isPgm ? 'PLAY_TEXT_PGM' : 'LOAD_TEXT_PVW', { textId: item.id });
    return;
  }
  if (item.type === 'overlay') {
    dispatchAction(isPgm ? 'OVERLAY_TOGGLE_PGM' : 'OVERLAY_TOGGLE_PVW', { libraryId: item.id });
    return;
  }
  if (item.type === 'video') {
    if (isPgm) {
      dispatchAction('PLAY_MEDIA_PGM', { mediaId: item.id, type: 'video' });
    } else {
      dispatchAction('LOAD_MEDIA_PVW', { mediaId: item.id, type: 'video', currentTime: 0, isPlaying: false });
    }
    return;
  }
  dispatchAction(isPgm ? 'PLAY_MEDIA_PGM' : 'LOAD_MEDIA_PVW', { mediaId: item.id, type: item.type });
}

export function triggerShotboxPad(padId) {
  if (!currentState) return;
  const bgPlayer = document.getElementById('bgAudioPlayer');
  const decision = resolveShotboxPadAction({
    padId,
    shotboxConfig: currentState.shotbox,
    libraryItems: currentState.libraryPool || [],
    purePlayingAudioId: currentPurePlayingAudio?.id || null,
    isBgAudioPaused: Boolean(!bgPlayer || bgPlayer.paused)
  });

  if (decision.action === 'NOOP') {
    if (decision.reason === 'EMPTY_PAD') {
      switchDockTab('library');
    }
    return;
  }

  if (decision.action === 'PURE_AUDIO_TOGGLE') {
    // 長官鐵律：純音檔點擊只放背景音樂（不蓋掉大螢幕當前的 PPT/休息圖），再按一下同一顆即停止音樂！
    togglePurePlayAudio({ ...decision.item, type: 'audio' }, 0);
    return;
  }

  if (decision.action === 'OVERLAY_TOGGLE_PGM') {
    dispatchAction('OVERLAY_TOGGLE_PGM', { libraryId: decision.item.id });
    return;
  }
  if (decision.action === 'OVERLAY_TOGGLE_PVW') {
    dispatchAction('OVERLAY_TOGGLE_PVW', { libraryId: decision.item.id });
    return;
  }

  if (decision.action === 'TRIGGER_PGM') {
    dispatchLibraryVisualTarget(decision.item, 'pgm');
  } else if (decision.action === 'TRIGGER_PVW') {
    dispatchLibraryVisualTarget(decision.item, 'pvw');
  }
}

export function renderShotboxPads(state) {
  const gridEl = document.getElementById('shotboxGrid');
  if (!gridEl || !state) return;

  const shotbox = state.shotbox || { triggerMode: 'pvw', pads: {} };
  const libItems = state.libraryPool || [];
  const bgPlayer = document.getElementById('bgAudioPlayer');
  const isBgPaused = Boolean(!bgPlayer || bgPlayer.paused);

  const btnModePvw = document.getElementById('btnShotboxModePvw');
  const btnModePgm = document.getElementById('btnShotboxModePgm');
  if (btnModePvw) btnModePvw.classList.toggle('active', shotbox.triggerMode !== 'pgm');
  if (btnModePgm) btnModePgm.classList.toggle('active', shotbox.triggerMode === 'pgm');

  gridEl.innerHTML = '';

  for (const padId of SHOTBOX_VISUAL_PAD_ORDER) {
    const slot = shotbox.pads?.[padId] || shotbox.pads?.[String(padId)] || null;
    const item = slot?.libraryId ? libItems.find((x) => x.id === slot.libraryId) : null;
    const hotkey = getPadShortcutLabel(padId);
    const shortKey = `^${padId}`;
    const status = computeShotboxPadStatus({
      item,
      state,
      purePlayingAudioId: currentPurePlayingAudio?.id || null,
      isBgAudioPaused: isBgPaused
    });

    const padEl = document.createElement('div');
    padEl.className = [
      'shotbox-pad',
      !item ? 'is-empty' : '',
      status === 'pgm' ? 'is-pgm-tally' : '',
      status === 'pvw' ? 'is-pvw-tally' : '',
      status === 'bg-audio-on' ? 'is-bg-audio-on' : ''
    ].filter(Boolean).join(' ');
    padEl.dataset.padId = String(padId);
    padEl.setAttribute('role', 'button');
    padEl.setAttribute('tabindex', '0');

    if (!item) {
      padEl.title = `空快捷方塊 #${padId} (${hotkey}) · 可從左上『📋 流程隊列』、右下『🗂️ 素材池』或資料夾直接拖入素材綁定`;
      padEl.innerHTML = `
        <div class="shotbox-pad-top">
          <span class="shotbox-hotkey-tag">${shortKey}</span>
        </div>
        <div class="shotbox-pad-body">
          <div class="shotbox-pad-empty-hint">＋ 拖入</div>
        </div>
      `;
    } else {
      const typeInfo = getLibraryTypeBadge(item.type);
      const label = slot.customLabel || item.title || item.fileName;
      const modeHint = item.type === 'audio'
        ? '點擊播放/停止背景音樂（不蓋掉大螢幕）'
        : (shotbox.triggerMode === 'pgm' ? '點擊直上 PGM 播出' : '點擊送入 PVW 預監');
      padEl.title = `[${hotkey}] ${label} (${typeInfo.label}) · ${modeHint}`;

      const typeBadgeHtml = typeInfo.tone
        ? `<span class="badge pool-badge is-doc-tone-${typeInfo.tone}" style="font-size:10px; padding:1px 5px;">${typeInfo.short}</span>`
        : `<span style="font-size:11px;">${typeInfo.icon}</span>`;
      const statusBadgeHtml = status === 'pgm'
        ? '<span class="shotbox-status-dot is-pgm">PGM</span>'
        : status === 'pvw'
          ? '<span class="shotbox-status-dot is-pvw">PVW</span>'
          : status === 'bg-audio-on'
            ? '<span class="shotbox-status-dot is-audio">🔊 放音</span>'
            : typeBadgeHtml;

      const bgThumbHtml = (item.thumbUrl && (item.type === 'image' || item.type === 'ppt' || item.type === 'pdf' || item.type === 'word'))
        ? `<img src="${escapeHtmlAttr(item.thumbUrl)}" alt="" class="shotbox-pad-bg-thumb" loading="lazy" />`
        : '';

      padEl.innerHTML = `
        ${bgThumbHtml}
        <button type="button" class="btn-clear-shotbox-pad" data-clear-pad="${padId}" title="解除方塊 #${padId} 綁定（不會刪除素材池母本）">×</button>
        <div class="shotbox-pad-top">
          <span class="shotbox-hotkey-tag">${shortKey}</span>
          ${statusBadgeHtml}
        </div>
        <div class="shotbox-pad-body">
          <div class="shotbox-pad-label">${escapeHtmlAttr(label)}</div>
        </div>
      `;
    }

    // 點擊觸發或清除
    padEl.addEventListener('click', (ev) => {
      const clearBtn = ev.target.closest('.btn-clear-shotbox-pad');
      if (clearBtn) {
        ev.stopPropagation();
        dispatchAction('CLEAR_SHOTBOX_PAD', { padId });
        return;
      }
      triggerShotboxPad(padId);
    });

    // 拖放綁定支援：接受 (1) 素材池卡片、(2) 當日流程卡片、(3) 電腦外部檔案
    padEl.addEventListener('dragenter', (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      if (ev.dataTransfer) ev.dataTransfer.dropEffect = 'copy';
      padEl.classList.add('is-drag-over');
    });
    padEl.addEventListener('dragover', (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      ev.dataTransfer.dropEffect = 'copy';
      padEl.classList.add('is-drag-over');
    });
    padEl.addEventListener('dragleave', (ev) => {
      if (!padEl.contains(ev.relatedTarget)) {
        padEl.classList.remove('is-drag-over');
      }
    });
    padEl.addEventListener('drop', async (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      padEl.classList.remove('is-drag-over');

      const libId = currentDraggedLibraryId || ev.dataTransfer?.getData('application/x-stagedeck-lib');
      if (libId) {
        await dispatchAction('ASSIGN_SHOTBOX_PAD', { padId, libraryId: libId });
        return;
      }

      const flowKey = currentDraggedFlowKey
        || ev.dataTransfer?.getData('application/x-stagedeck-flow')
        || ev.dataTransfer?.getData('text/plain');
      if (flowKey && flowKey.includes(':') && !ev.dataTransfer?.files?.length) {
        const sepIdx = flowKey.indexOf(':');
        const fType = flowKey.slice(0, sepIdx);
        const fId = flowKey.slice(sepIdx + 1);
        await importDeckItemToLibrary({ type: fType, id: fId, bindPad: padId, reuseExisting: true });
        return;
      }

      const files = Array.from(ev.dataTransfer?.files || []);
      if (files.length > 0) {
        await uploadFilesToLibrary([files[0]], padId);
      }
    });

    gridEl.appendChild(padEl);
  }
}

function closeAssignPadMenu() {
  const menu = document.getElementById('libraryAssignPadMenu');
  if (menu) menu.style.display = 'none';
  activeAssignMenuLibId = null;
}

function openAssignPadMenu(anchorBtn, libraryId) {
  const menu = document.getElementById('libraryAssignPadMenu');
  if (!menu || !anchorBtn) return;
  activeAssignMenuLibId = libraryId;

  let html = '<div class="dock-tab-menu-header">指派至左下快捷盤</div>';
  for (const padId of SHOTBOX_VISUAL_PAD_ORDER) {
    const curSlot = currentState?.shotbox?.pads?.[padId];
    const isThis = curSlot && curSlot.libraryId === libraryId;
    html += `<button type="button" class="dock-tab-menu-item" data-assign-pad="${padId}">
      <span>方塊 #${padId} (${getPadShortcutLabel(padId)})</span>
      <span style="font-weight:800; color:${isThis ? '#10b981' : '#52525b'};">${isThis ? '✓ 已綁定' : '綁定'}</span>
    </button>`;
  }
  menu.innerHTML = html;
  menu.style.display = 'flex';
  menu.style.visibility = 'hidden';

  const r = anchorBtn.getBoundingClientRect();
  const mr = menu.getBoundingClientRect();
  let top = r.top - mr.height - 6;
  if (top < 8) top = Math.min(window.innerHeight - mr.height - 8, r.bottom + 6);
  let left = Math.min(window.innerWidth - mr.width - 8, Math.max(8, r.left - mr.width + r.width));
  menu.style.top = `${Math.round(top)}px`;
  menu.style.left = `${Math.round(left)}px`;
  menu.style.visibility = 'visible';
}

export function renderLibraryDock(state) {
  const gridEl = document.getElementById('libraryGridList');
  const countBadge = document.getElementById('libraryCountBadge');
  if (!gridEl || !state) return;

  const allItems = state.libraryPool || [];
  const filtered = filterLibraryItems(allItems, currentLibraryCategory, currentLibrarySearch);
  if (countBadge) {
    countBadge.textContent = `${filtered.length}`;
  }

  document.querySelectorAll('#libraryCategoryBar .btn-lib-cat').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.libCat === currentLibraryCategory);
  });

  gridEl.innerHTML = '';
  if (filtered.length === 0) {
    const emptyMsg = allItems.length === 0
      ? '🗂️ 常用素材池目前尚無素材 · 可拖拉檔案至此、點右上「＋ 加入素材」，或在流程/文字卡/手抄稿按 ⭐ 永久存入'
      : '找不到符合目前分類或搜尋條件的常用素材';
    gridEl.innerHTML = `<div class="library-empty-state">${emptyMsg}</div>`;
    return;
  }

  const bgPlayer = document.getElementById('bgAudioPlayer');
  const isBgPaused = Boolean(!bgPlayer || bgPlayer.paused);

  for (const item of filtered) {
    const status = computeShotboxPadStatus({
      item,
      state,
      purePlayingAudioId: currentPurePlayingAudio?.id || null,
      isBgAudioPaused: isBgPaused
    });
    const tBadge = getLibraryTypeBadge(item.type);

    const card = document.createElement('div');
    card.className = [
      'library-card',
      status === 'pgm' ? 'is-pgm' : '',
      status === 'pvw' ? 'is-pvw' : ''
    ].filter(Boolean).join(' ');
    card.draggable = true;
    card.dataset.libraryId = item.id;

    let previewInner = '';
    if (item.thumbUrl && (item.type === 'image' || item.type === 'ppt' || item.type === 'pdf' || item.type === 'word')) {
      previewInner = `<img src="${escapeHtmlAttr(item.thumbUrl)}" alt="${escapeHtmlAttr(item.title)}" loading="lazy" />`;
    } else {
      const subMeta = item.type === 'video'
        ? `${item.sizeMB || 0} MB`
        : item.type === 'audio'
          ? (status === 'bg-audio-on' ? '🔊 背景放音中' : `${item.sizeMB || 0} MB`)
          : item.type === 'text'
            ? `${item.totalPages || 1} 頁${item.hasAudio ? ' · 含音' : ''}`
            : item.type === 'amrtf'
              ? (item.seriesLabel || '手抄稿')
              : item.type === 'overlay'
                ? `${DSK_CHANNEL_META[resolveDskChannel(item.overlay || item)]?.label || 'DSK 1'} ${DSK_CHANNEL_META[resolveDskChannel(item.overlay || item)]?.subLabel || '字幕'} · X${Math.round((item.overlay?.xNorm ?? 0.5) * 100)}%`
                : tBadge.label;
      previewInner = `
        <div class="library-card-icon-box">
          <span style="font-size:18px;">${tBadge.icon}</span>
          <span style="font-size:10px; opacity:0.8;">${escapeHtmlAttr(subMeta)}</span>
        </div>
      `;
    }

    const playBtnHtml = item.type === 'audio'
      ? `<button type="button" class="btn ${status === 'bg-audio-on' ? 'is-pgm-solid' : ''} btn-sm btn-lib-audio" title="播放/停止背景音樂（不蓋掉大螢幕）">${status === 'bg-audio-on' ? '⏸停音' : '🔊放音'}</button>`
      : item.type === 'overlay'
        ? `<button type="button" class="btn btn-sm is-pgm-solid btn-lib-pgm" title="一鍵疊上或撤下現場大螢幕">${status === 'pgm' ? '撤下' : '疊上'}</button>`
        : `<button type="button" class="btn btn-sm is-pgm-solid btn-lib-pgm" title="直接推上 PGM 播出">播出</button>`;

    const editOverlayBtnHtml = item.type === 'overlay'
      ? '<button type="button" class="btn-outline btn-sm btn-lib-edit-ovl" title="載入疊加編輯器調整文字、位置與覆寫">✏️</button>'
      : '';

    card.innerHTML = `
      <div class="library-card-preview">
        ${previewInner}
        <span class="library-card-type-pill ${tBadge.tone ? `is-doc-tone-${tBadge.tone}` : ''}">${tBadge.short}</span>
        <button type="button" class="btn-lib-card-del" title="從永久素材池刪除此母本">🗑️</button>
      </div>
      <div class="library-card-title" title="可拖拉至左側『流程隊列』或『6 宮格快捷盤』· 點兩下可修改短名稱">${escapeHtmlAttr(item.title)}</div>
      <div class="library-card-actions">
        ${editOverlayBtnHtml}
        <button type="button" class="btn-outline btn-sm is-pvw-accent btn-lib-pvw" title="送至左窗預監 (PVW)">${item.type === 'overlay' ? (status === 'pvw' ? '撤預' : '預監') : '預監'}</button>
        ${playBtnHtml}
        <button type="button" class="btn-outline btn-sm btn-lib-to-flow" title="複製加入左上角今日流程隊列">＋流程</button>
        <button type="button" class="btn-outline btn-sm btn-lib-assign-pad" title="指派至左下 6 宮格方塊按鈕">📌</button>
      </div>
    `;

    card.addEventListener('dragstart', (ev) => {
      if (ev.target.closest('button')) {
        ev.preventDefault();
        return;
      }
      currentDraggedLibraryId = item.id;
      ev.dataTransfer.effectAllowed = 'copy';
      ev.dataTransfer.setData('application/x-stagedeck-lib', item.id);
      ev.dataTransfer.setData('text/plain', item.id);
      setTimeout(() => card.classList.add('is-dragging'), 0);
    });
    card.addEventListener('dragend', () => {
      currentDraggedLibraryId = null;
      card.classList.remove('is-dragging');
    });

    card.querySelector('.library-card-title')?.addEventListener('dblclick', async (ev) => {
      ev.stopPropagation();
      const nextName = window.prompt('修改常用素材顯示短名稱（方便於 6 宮格顯示）：', item.title || '');
      if (!nextName || !nextName.trim() || nextName.trim() === item.title) return;
      const res = await fetch('/api/library/rename', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ libraryId: item.id, title: nextName.trim() })
      });
      const data = await res.json();
      if (data?.state) renderState(data.state);
    });

    card.querySelector('.btn-lib-edit-ovl')?.addEventListener('click', (ev) => {
      ev.stopPropagation();
      if (item.overlay) {
        loadOverlayIntoEditor(item.overlay, { libraryId: item.id });
        switchDockTab('overlay');
      }
    });

    card.querySelector('.btn-lib-pvw')?.addEventListener('click', async (ev) => {
      ev.stopPropagation();
      await activateLibraryCardTarget(item, 'pvw');
    });

    card.querySelector('.btn-lib-pgm')?.addEventListener('click', async (ev) => {
      ev.stopPropagation();
      await activateLibraryCardTarget(item, 'pgm');
    });

    card.querySelector('.btn-lib-audio')?.addEventListener('click', (ev) => {
      ev.stopPropagation();
      togglePurePlayAudio({ ...item, type: 'audio' }, 0);
    });

    card.querySelector('.btn-lib-to-flow')?.addEventListener('click', async (ev) => {
      ev.stopPropagation();
      await pushLibraryItemToFlow(item.id);
    });

    card.querySelector('.btn-lib-assign-pad')?.addEventListener('click', (ev) => {
      ev.stopPropagation();
      openAssignPadMenu(ev.currentTarget, item.id);
    });

    card.querySelector('.btn-lib-card-del')?.addEventListener('click', async (ev) => {
      ev.stopPropagation();
      const ok = window.confirm(`確定要從永久素材池刪除母本「${item.title}」？\n（已加入今日流程的副本不受影響，但 6 宮格綁定將自動解除）`);
      if (!ok) return;
      const res = await fetch('/api/library/delete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ libraryId: item.id })
      });
      const data = await res.json();
      if (data?.state) renderState(data.state);
    });

    gridEl.appendChild(card);
  }
}

function initLibraryAndShotboxSystem() {
  // 1. 6 宮格頂部 [送 PVW | 直上 PGM] 模式切換
  document.getElementById('shotboxModeSwitch')?.addEventListener('click', (ev) => {
    const btn = ev.target.closest('.btn-shotbox-mode');
    if (!btn) return;
    const mode = btn.dataset.shotboxMode === 'pgm' ? 'pgm' : 'pvw';
    dispatchAction('SET_SHOTBOX_MODE', { mode });
  });

  // 2. 素材池分類與搜尋
  document.getElementById('libraryCategoryBar')?.addEventListener('click', (ev) => {
    const btn = ev.target.closest('.btn-lib-cat');
    if (!btn || !btn.dataset.libCat) return;
    currentLibraryCategory = btn.dataset.libCat;
    if (currentState) renderLibraryDock(currentState);
  });

  const searchInput = document.getElementById('librarySearchInput');
  searchInput?.addEventListener('input', () => {
    currentLibrarySearch = searchInput.value || '';
    if (currentState) renderLibraryDock(currentState);
  });

  // 3. 開啟永久素材池資料夾 & 挑選本機檔案入池
  document.getElementById('btnOpenLibraryFolder')?.addEventListener('click', () => {
    fetch('/api/open-folder', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ target: 'library' })
    }).catch(() => { });
  });

  const libFileInput = document.getElementById('libraryFileInput');
  document.getElementById('btnAddLibraryFiles')?.addEventListener('click', () => {
    libFileInput?.click();
  });
  libFileInput?.addEventListener('change', async (ev) => {
    const files = Array.from(ev.target.files || []);
    if (files.length > 0) {
      await uploadFilesToLibrary(files);
    }
    libFileInput.value = '';
  });

  // 4. 素材池區域接收拖放：(a) 電腦外部檔案複製入池、(b) 左欄流程卡片反向拖入收藏
  const libWorkspace = document.getElementById('libraryWorkspace');
  const libOverlay = document.getElementById('libraryDropOverlay');
  if (libWorkspace) {
    libWorkspace.addEventListener('dragover', (ev) => {
      if (currentDraggedLibraryId) return;
      ev.preventDefault();
      ev.stopPropagation();
      ev.dataTransfer.dropEffect = 'copy';
      if (libOverlay) libOverlay.style.display = 'flex';
    });
    libWorkspace.addEventListener('dragleave', (ev) => {
      if (!libWorkspace.contains(ev.relatedTarget)) {
        if (libOverlay) libOverlay.style.display = 'none';
      }
    });
    libWorkspace.addEventListener('drop', async (ev) => {
      if (libOverlay) libOverlay.style.display = 'none';
      if (currentDraggedLibraryId) return;
      ev.preventDefault();
      ev.stopPropagation();

      const files = Array.from(ev.dataTransfer?.files || []);
      if (files.length > 0) {
        await uploadFilesToLibrary(files);
        return;
      }
      const flowKey = currentDraggedFlowKey || ev.dataTransfer?.getData('text/plain');
      if (flowKey && flowKey.includes(':')) {
        const sepIdx = flowKey.indexOf(':');
        await importDeckItemToLibrary({
          type: flowKey.slice(0, sepIdx),
          id: flowKey.slice(sepIdx + 1)
        });
      }
    });
  }

  // 5. 左欄「流程隊列空白區」與「底部拖放提示框」接收來自右下素材池的拖入 (Drag & Drop)
  const flowBody = document.querySelector('.flow-queue-body');
  const flowHint = document.getElementById('flowBottomDropHint');
  [flowBody, flowHint].forEach((zone) => {
    if (!zone) return;
    zone.addEventListener('dragover', (ev) => {
      const isLibDrag = Boolean(currentDraggedLibraryId) || Array.from(ev.dataTransfer?.types || []).includes('application/x-stagedeck-lib');
      const hasFiles = Array.from(ev.dataTransfer?.types || []).includes('Files');
      if (!isLibDrag && !hasFiles) return;
      ev.preventDefault();
      ev.dataTransfer.dropEffect = 'copy';
      zone.classList.add('is-lib-drag-over');
    });
    zone.addEventListener('dragleave', (ev) => {
      if (!zone.contains(ev.relatedTarget)) {
        zone.classList.remove('is-lib-drag-over');
      }
    });
    zone.addEventListener('drop', async (ev) => {
      zone.classList.remove('is-lib-drag-over');
      const libId = currentDraggedLibraryId || ev.dataTransfer?.getData('application/x-stagedeck-lib');
      if (libId) {
        ev.preventDefault();
        ev.stopPropagation();
        await pushLibraryItemToFlow(libId);
        return;
      }
      const files = Array.from(ev.dataTransfer?.files || []);
      if (files.length > 0) {
        ev.preventDefault();
        ev.stopPropagation();
        enqueueFilesForUpload(files);
      }
    });
  });

  // 6. 浮動指派方塊選單點擊
  const assignMenu = document.getElementById('libraryAssignPadMenu');
  assignMenu?.addEventListener('click', async (ev) => {
    const btn = ev.target.closest('[data-assign-pad]');
    if (!btn || !activeAssignMenuLibId) return;
    const padId = Number(btn.dataset.assignPad);
    const libId = activeAssignMenuLibId;
    closeAssignPadMenu();
    await dispatchAction('ASSIGN_SHOTBOX_PAD', { padId, libraryId: libId });
  });

  document.addEventListener('click', (ev) => {
    if (assignMenu && assignMenu.style.display !== 'none' && !assignMenu.contains(ev.target)) {
      closeAssignPadMenu();
    }
  });
}

// 🖥️ 開源虛擬副螢幕一鍵開關系統 (Zoom 第二螢幕投放專用 · 選項 A 免彈窗秒切)
let currentVirtualDisplayStatus = null;
let virtualDisplayBusy = false;
let currentStagePipVisible = true;
let currentScreenTopology = null;
let stagePipBusy = false;

function isCurrentSingleScreenMode() {
  if (currentVirtualDisplayStatus && currentVirtualDisplayStatus.mode) {
    return (
      currentVirtualDisplayStatus.mode === VIRTUAL_DISPLAY_MODES.VIRTUAL_STANDBY ||
      currentVirtualDisplayStatus.mode === VIRTUAL_DISPLAY_MODES.UNINSTALLED
    );
  }
  if (currentScreenTopology && typeof currentScreenTopology.primary === 'boolean') {
    return Boolean(currentScreenTopology.primary);
  }
  return false;
}

function renderStagePipToggleButton() {
  const pipBtn = document.getElementById('btnStagePipToggle');
  if (!pipBtn) return;
  const ui = buildStagePipToggleUiModel({
    isSingleScreen: isCurrentSingleScreenMode(),
    pipVisible: currentStagePipVisible,
    busy: stagePipBusy
  });
  pipBtn.style.display = ui.visible ? 'inline-flex' : 'none';
  pipBtn.disabled = Boolean(ui.disabled);
  pipBtn.classList.toggle('is-active', Boolean(ui.active));
  pipBtn.textContent = ui.label;
  if (ui.tooltip) pipBtn.title = ui.tooltip;
}

// 第二螢幕 Z-Order 哨兵警示：文字與等級皆由後端 buildGuardAlertModel 決定，這裡只做狀態投影。
let stageZOrderAlertTimer = null;
function renderStageZOrderAlert(alert) {
  let bar = document.getElementById('stageZOrderAlert');
  if (!bar) {
    bar = document.createElement('div');
    bar.id = 'stageZOrderAlert';
    bar.setAttribute('role', 'alert');
    document.body.appendChild(bar);
  }
  if (stageZOrderAlertTimer) {
    clearTimeout(stageZOrderAlertTimer);
    stageZOrderAlertTimer = null;
  }
  bar.className = `stage-zorder-alert stage-zorder-${alert.level}`;
  bar.textContent = alert.text;
  bar.style.display = 'block';
  if (!alert.sticky) {
    stageZOrderAlertTimer = setTimeout(() => { bar.style.display = 'none'; }, 6000);
  }
}

function applyVirtualDisplayStatus(status, busyAction = '') {
  if (status && typeof status === 'object') {
    currentVirtualDisplayStatus = status;
    if (typeof status.pipVisible === 'boolean') {
      currentStagePipVisible = status.pipVisible;
    }
    if (status.screen) {
      currentScreenTopology = status.screen;
    }
  }
  const pillEl = document.getElementById('displayStatusPill');
  const textEl = document.getElementById('displayStatusText');
  const btnEl = document.getElementById('btnVirtualDisplayToggle');
  if (!pillEl || !textEl || !btnEl) return;

  const base = currentVirtualDisplayStatus || { mode: VIRTUAL_DISPLAY_MODES.VIRTUAL_STANDBY };
  const ui = busyAction
    ? buildVirtualDisplayUiModel({
      mode: base.mode,
      secondaryScreen: base.secondaryScreen,
      busyAction
    })
    : {
      pillTone: base.pillTone || 'ready',
      pillText: base.pillText || 'DISPLAY 2 就緒',
      buttonVisible: Boolean(base.buttonVisible),
      buttonDisabled: Boolean(base.buttonDisabled),
      buttonActive: Boolean(base.buttonActive),
      buttonLabel: base.buttonLabel || '🖥️ 啟用虛擬副螢幕',
      tooltip: base.tooltip || ''
    };

  pillEl.classList.remove('is-single', 'is-standby');
  if (ui.pillTone === 'single') {
    pillEl.classList.add('is-single');
  } else if (ui.pillTone === 'standby') {
    pillEl.classList.add('is-standby');
  }
  textEl.textContent = ui.pillText;
  if (ui.tooltip) {
    pillEl.title = ui.tooltip;
    btnEl.title = ui.tooltip;
  }

  btnEl.style.display = ui.buttonVisible ? 'inline-flex' : 'none';
  btnEl.disabled = Boolean(ui.buttonDisabled || virtualDisplayBusy);
  btnEl.classList.toggle('is-active', Boolean(ui.buttonActive));
  btnEl.textContent = ui.buttonLabel;
  renderStagePipToggleButton();
}

async function refreshVirtualDisplayStatus() {
  try {
    const res = await fetch('/api/virtual-display/status');
    const data = await res.json();
    if (data && data.mode) {
      applyVirtualDisplayStatus(data);
    }
  } catch { }
}

async function refreshStagePipStatus() {
  try {
    const res = await fetch('/api/stage-pip/status');
    const data = await res.json();
    if (data && data.ok) {
      if (typeof data.pipVisible === 'boolean') currentStagePipVisible = data.pipVisible;
      if (data.screen) currentScreenTopology = data.screen;
      renderStagePipToggleButton();
    }
  } catch { }
}

function initVirtualDisplaySystem() {
  const btnEl = document.getElementById('btnVirtualDisplayToggle');
  if (btnEl) {
    btnEl.addEventListener('click', async () => {
      if (virtualDisplayBusy) return;
      const curMode = currentVirtualDisplayStatus?.mode || VIRTUAL_DISPLAY_MODES.VIRTUAL_STANDBY;
      let endpoint = '/api/virtual-display/enable';
      let busyTag = 'enabling';
      if (curMode === VIRTUAL_DISPLAY_MODES.VIRTUAL_ACTIVE) {
        endpoint = '/api/virtual-display/disable';
        busyTag = 'disabling';
      } else if (curMode === VIRTUAL_DISPLAY_MODES.UNINSTALLED) {
        endpoint = '/api/virtual-display/setup';
        busyTag = 'installing';
      }

      virtualDisplayBusy = true;
      applyVirtualDisplayStatus(currentVirtualDisplayStatus, busyTag);
      try {
        const res = await fetch(endpoint, { method: 'POST' });
        const data = await res.json();
        virtualDisplayBusy = false;
        if (data && data.mode) {
          applyVirtualDisplayStatus(data);
        } else {
          await refreshVirtualDisplayStatus();
        }
      } catch {
        virtualDisplayBusy = false;
        await refreshVirtualDisplayStatus();
      }
    });
  }

  const pipBtn = document.getElementById('btnStagePipToggle');
  if (pipBtn) {
    pipBtn.addEventListener('click', async () => {
      if (stagePipBusy) return;
      stagePipBusy = true;
      renderStagePipToggleButton();
      try {
        const res = await fetch('/api/stage-pip/toggle', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ visible: !currentStagePipVisible })
        });
        const data = await res.json();
        if (data && data.ok) {
          if (typeof data.pipVisible === 'boolean') currentStagePipVisible = data.pipVisible;
          if (data.screen) currentScreenTopology = data.screen;
        }
      } catch {
        await refreshStagePipStatus();
      } finally {
        stagePipBusy = false;
        renderStagePipToggleButton();
      }
    });
  }

  refreshVirtualDisplayStatus();
  refreshStagePipStatus();
}

// ============================================================================
// ✨ 頂層疊加素材 (DSK Overlay) 自由互動畫布 ＆ 編輯控制台
// ============================================================================
let overlayEditorDraft = {
  channel: 'dsk1',
  editingLibraryId: null,
  editingLiveSlot: null,
  editingLiveId: null,
  kind: 'card',
  keyMode: 'alpha',
  title: '',
  theme: 'dark-glass',
  xNorm: 0.5,
  yNorm: 0.86,
  scale: 1.0,
  clockConfig: { format: 'HH:mm', showWeekday: false },
  countdownConfig: { mode: 'duration', durationSec: 600, targetTimeHHmm: '19:30', zeroText: '', autoHideOnZero: false },
  cardConfig: { heading: '', subheading: '', align: 'center' },
  imageConfig: { imageId: '', imageUrl: '', fitFullscreen: true },
  pptKeyConfig: {
    deckId: '',
    rawDeckId: '',
    deckTitle: '',
    isLibraryDeck: false,
    hasAlphaFiles: false,
    currentSlide: 1,
    totalSlides: 1,
    slideUrl: '',
    alphaSlideUrl: '',
    fitFullscreen: true
  },
  draftDirty: false
};

let dskActiveDrag = null;
let dskSelectedItem = null; // { slot, id }
let dskTransformThrottleAt = 0;
let dskLivePatchTimer = null;
let dskLivePatchReset = false; // 防抖期間只要有一次改到時間，就要保留「重新起算」
let dskLiveTickerId = null;
const dskKeyedBlobCache = new Map();
const dskKeyedPending = new Set();
const dskImageSizeCache = new Map();

function resolveClientKeyedImageUrl(srcUrl, keyMode = 'alpha', onReady = null) {
  if (!srcUrl) return '';
  const mode = keyMode || 'alpha';
  const needsAlphaAnchorStrip = mode === 'alpha' && srcUrl.includes('-alpha.png');
  if (mode === 'alpha' && !needsAlphaAnchorStrip) {
    return srcUrl;
  }
  const cacheKey = `${srcUrl}|${mode}`;
  if (dskKeyedBlobCache.has(cacheKey)) {
    return dskKeyedBlobCache.get(cacheKey);
  }
  if (!dskKeyedPending.has(cacheKey) && typeof document !== 'undefined') {
    dskKeyedPending.add(cacheKey);
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      try {
        const w = Math.max(1, img.naturalWidth || img.width || 1);
        const h = Math.max(1, img.naturalHeight || img.height || 1);
        dskImageSizeCache.set(srcUrl, { width: w, height: h });
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, w, h);
        const imgData = ctx.getImageData(0, 0, w, h);
        applyKeyModeToRgbaBuffer(imgData.data, mode);
        ctx.putImageData(imgData, 0, 0);
        canvas.toBlob((blob) => {
          dskKeyedPending.delete(cacheKey);
          if (!blob) return;
          if (dskKeyedBlobCache.size >= 30) {
            const oldestKey = dskKeyedBlobCache.keys().next().value;
            const oldestUrl = dskKeyedBlobCache.get(oldestKey);
            dskKeyedBlobCache.delete(oldestKey);
            if (oldestUrl) {
              try { URL.revokeObjectURL(oldestUrl); } catch { }
            }
          }
          const blobUrl = URL.createObjectURL(blob);
          dskImageSizeCache.set(blobUrl, { width: w, height: h });
          dskKeyedBlobCache.set(cacheKey, blobUrl);
          if (typeof onReady === 'function') onReady();
        }, 'image/png');
      } catch {
        dskKeyedPending.delete(cacheKey);
      }
    };
    img.onerror = () => {
      dskKeyedPending.delete(cacheKey);
    };
    img.src = srcUrl;
  }
  return srcUrl;
}

function collectAvailableOverlayImages(state) {
  const seenUrls = new Set();
  const list = [];
  for (const img of (state?.imagePool || [])) {
    if (!img || !img.url || seenUrls.has(img.url)) continue;
    seenUrls.add(img.url);
    list.push({ id: img.id, title: img.title || img.fileName || img.id, url: img.url });
  }
  for (const item of (state?.libraryPool || [])) {
    if (!item || item.type !== 'image' || !item.url || seenUrls.has(item.url)) continue;
    seenUrls.add(item.url);
    list.push({ id: item.id, title: `[素材池] ${item.title || item.fileName}`, url: item.url });
  }
  return list;
}

function collectAvailableOverlayPpts(state) {
  const seenIds = new Set();
  const list = [];
  for (const d of (state?.pptPool || [])) {
    if (!d || !d.id || seenIds.has(d.id)) continue;
    seenIds.add(d.id);
    list.push({
      id: d.id,
      rawDeckId: d.id,
      title: d.title || d.fileName || d.id,
      slideCount: Math.max(1, Number(d.slideCount || 1)),
      isLibraryDeck: false
    });
  }
  for (const item of (state?.libraryPool || [])) {
    if (!item || item.type !== 'ppt' || !item.id || seenIds.has(item.id)) continue;
    seenIds.add(item.id);
    list.push({
      id: item.id,
      rawDeckId: item.rawDeckId || item.id.replace(/^lib_ppt_/, ''),
      title: `[素材池] ${item.title || item.fileName}`,
      slideCount: Math.max(1, Number(item.slideCount || 1)),
      isLibraryDeck: true
    });
  }
  return list;
}

function refreshOverlaySourceDropdowns(state) {
  const imgSel = document.getElementById('ovlImageSelect');
  if (imgSel) {
    const curImgUrl = overlayEditorDraft.imageConfig?.imageUrl || '';
    const imgs = collectAvailableOverlayImages(state);
    imgSel.innerHTML = '<option value="">-- 選擇圖卡素材 --</option>';
    for (const im of imgs) {
      const opt = document.createElement('option');
      opt.value = im.url;
      opt.dataset.imageId = im.id;
      opt.textContent = im.title;
      imgSel.appendChild(opt);
    }
    if (curImgUrl) imgSel.value = curImgUrl;
  }

  const pptSel = document.getElementById('ovlPptDeckSelect');
  if (pptSel) {
    const curDeckId = overlayEditorDraft.pptKeyConfig?.deckId || '';
    const decks = collectAvailableOverlayPpts(state);
    pptSel.innerHTML = '<option value="">-- 選擇字幕 PPT --</option>';
    for (const dk of decks) {
      const opt = document.createElement('option');
      opt.value = dk.id;
      opt.dataset.rawDeckId = dk.rawDeckId;
      opt.dataset.slideCount = String(dk.slideCount);
      opt.dataset.isLib = dk.isLibraryDeck ? '1' : '0';
      opt.textContent = `${dk.title} (${dk.slideCount}頁)`;
      pptSel.appendChild(opt);
    }
    if (curDeckId) pptSel.value = curDeckId;
  }
}

function buildOverlayDraftPayload() {
  const ch = DSK_CHANNEL_IDS.includes(overlayEditorDraft.channel) ? overlayEditorDraft.channel : 'dsk1';
  let kind = DSK_CHANNEL_META[ch]?.kind || 'card';
  if (ch === 'dsk1' || ch === 'dsk2') {
    kind = ['card', 'image', 'ppt-key'].includes(overlayEditorDraft.kind) ? overlayEditorDraft.kind : 'card';
  }
  return normalizeOverlayItem({
    id: overlayEditorDraft.editingLiveId || overlayEditorDraft.editingLibraryId || `dsk_${ch}_item`,
    sourceLibraryId: overlayEditorDraft.editingLibraryId || undefined,
    channel: ch,
    kind,
    keyMode: overlayEditorDraft.keyMode || 'alpha',
    title: overlayEditorDraft.title,
    theme: overlayEditorDraft.theme,
    xNorm: overlayEditorDraft.xNorm,
    yNorm: overlayEditorDraft.yNorm,
    scale: overlayEditorDraft.scale,
    clockConfig: overlayEditorDraft.clockConfig,
    countdownConfig: overlayEditorDraft.countdownConfig,
    cardConfig: overlayEditorDraft.cardConfig,
    imageConfig: overlayEditorDraft.imageConfig,
    pptKeyConfig: overlayEditorDraft.pptKeyConfig,
    design: overlayEditorDraft.design
  }, { resetTimer: true });
}

// ---------------- 版型／字型／背景面板 ----------------
function applyOverlayDesignChange(patch, extra = {}) {
  overlayEditorDraft.design = { fontId: 'system', layout: 'box', backdrop: '', heading: '', ...overlayEditorDraft.design, ...patch };
  Object.assign(overlayEditorDraft, extra);
  syncOverlayEditorInputsFromDraft();
  scheduleLiveOverlayPatchIfBound({ immediate: true });
}

async function uploadOverlayBackdrop(file) {
  const res = await fetch(`/api/library/upload?filename=${encodeURIComponent(file.name)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/octet-stream' },
    body: file
  });
  const data = await res.json().catch(() => null);
  const uploaded = data?.state && (data.state.libraryPool || []).find((x) => x.id === data.libraryId);
  if (!data?.ok || !uploaded?.url) throw new Error(data?.error || `HTTP ${res.status}`);
  renderState(data.state);
  return uploaded.url.split('?')[0];
}

let overlayLibrary = null;

function initOverlayDesignPanel() {
  const panel = document.getElementById('ovlDesignPanel');
  if (!panel || panel.childElementCount) return;
  const layouts = Object.entries(OVERLAY_LAYOUTS)
    .map(([id, l]) => `<button type="button" class="ovl-chip" data-ovl-layout="${id}">${l.label}</button>`).join('');
  panel.innerHTML = `
    <div class="ovl-design-row is-timed"><span class="ovl-design-label">版型</span><div class="ovl-design-list" data-ovl-slots="template"></div></div>
    <div class="ovl-design-row"><span class="ovl-design-label">字型</span><div class="ovl-design-list"><span class="ovl-design-list" data-ovl-slots="font"></span>
      <button type="button" class="ovl-chip" id="btnOvlWebFonts">🌐 找網路上開源的字型</button><span id="ovlFontDownload"></span></div></div>
    <div class="ovl-design-row is-timed"><span class="ovl-design-label">版面</span><div class="ovl-design-list">${layouts}</div></div>
    <div class="ovl-design-row is-sized-only"><span class="ovl-design-label">背景</span><div class="ovl-design-list" data-ovl-slots="backdrop"></div></div>
    <div class="ovl-design-row is-timed"><span class="ovl-design-label">標語</span>
      <input type="text" id="ovlDesignHeadingInput" class="ovl-design-heading" maxlength="60" placeholder="例如：法會即將開始（可留空）"></div>`;

  overlayLibrary = createOverlayLibrary({
    getDraft: () => overlayEditorDraft,
    apply: applyOverlayDesignChange,
    getImages: () => (currentState?.libraryPool || [])
      .filter((x) => /^\/(media-pool\/images|images)\//.test(x.url || ''))
      .map((x) => ({ url: x.url, name: x.title || x.name || '我的圖片' })),
    uploadImage: uploadOverlayBackdrop
  });

  panel.addEventListener('click', (ev) => {
    const btn = ev.target.closest('button');
    if (!btn || overlayLibrary.handlePanelClick(btn)) return;
    const { ovlLayout } = btn.dataset;
    if (ovlLayout) {
      // 換版面時清掉不屬於它的內建背景
      const cur = overlayEditorDraft.design?.backdrop || '';
      const owner = OVERLAY_BACKDROPS.find((b) => b.id === cur)?.layout;
      const center = ovlLayout === 'box' ? {} : { xNorm: 0.5, yNorm: 0.5 };
      applyOverlayDesignChange({ layout: ovlLayout, backdrop: owner && owner !== ovlLayout ? '' : cur }, center);
    }
  });

  document.getElementById('ovlDesignHeadingInput')?.addEventListener('input', (e) => {
    overlayEditorDraft.design = { ...overlayEditorDraft.design, heading: e.target.value };
    scheduleLiveOverlayPatchIfBound();
  });

  overlayLibrary.load();
}

function syncOverlayDesignPanel(kind) {
  initOverlayDesignPanel();
  const panel = document.getElementById('ovlDesignPanel');
  if (!panel) return;
  const timed = kind === 'clock' || kind === 'countdown';
  const design = { fontId: 'system', layout: 'box', backdrop: '', heading: '', ...overlayEditorDraft.design };
  panel.style.display = timed || kind === 'card' ? 'flex' : 'none';
  panel.querySelectorAll('.is-timed').forEach((row) => { row.style.display = timed ? 'flex' : 'none'; });
  panel.querySelectorAll('.is-sized-only').forEach((row) => { row.style.display = timed && design.layout !== 'box' ? 'flex' : 'none'; });
  overlayLibrary?.render();
  panel.querySelectorAll('[data-ovl-layout]').forEach((b) => b.classList.toggle('active', b.dataset.ovlLayout === design.layout));
  const head = document.getElementById('ovlDesignHeadingInput');
  if (head && document.activeElement !== head) head.value = design.heading || '';
}

// 監看窗內的字型／版型／背景（尺寸以 1920 寬為基準，再乘 --dsk-unit）
function applyOverlayDesignStyles(el, model) {
  const design = model.design;
  if (!design) return;
  const spec = OVERLAY_LAYOUTS[design.layout] || OVERLAY_LAYOUTS.box;
  // 「系統預設」也指定正黑，預覽才會和第二螢幕同一套字
  el.style.setProperty('--sd-font', ovlFontCss(design.fontId));
  el.style.setProperty('--sd-head-font', ovlFontCss(headingFontId(design.fontId)));
  if (spec.w) {
    el.style.setProperty('--sd-w', String(spec.w));
    el.style.setProperty('--sd-h', String(spec.h));
    el.style.setProperty('--sd-head', String(spec.heading));
    el.style.setProperty('--sd-main', String(model.mainSize || spec.main));
    el.style.setProperty('--sd-sub', String(spec.sub));
  }
  const bg = design.backdrop ? `url("${backdropUrl(design.backdrop)}")` : '';
  if (el.dataset.sdBg !== bg) {
    el.dataset.sdBg = bg;
    el.style.backgroundImage = bg;
  }
  const arc = el.querySelector('.dsk-ovl-ring .arc');
  if (arc) arc.style.strokeDashoffset = String((100 * (1 - (model.progress ?? 1))).toFixed(2));
}

function updateOvlCoordBadge() {
  const badge = document.getElementById('ovlCoordBadge');
  if (badge) {
    const chLabel = DSK_CHANNEL_META[overlayEditorDraft.channel]?.label || 'DSK 1';
    const isFull =
      (overlayEditorDraft.kind === 'image' && overlayEditorDraft.imageConfig?.fitFullscreen !== false) ||
      (overlayEditorDraft.kind === 'ppt-key' && overlayEditorDraft.pptKeyConfig?.fitFullscreen !== false);
    if (isFull) {
      badge.textContent = `${chLabel} · 滿版 100%`;
      return;
    }
    const xPct = Math.round((overlayEditorDraft.xNorm ?? 0.5) * 100);
    const yPct = Math.round((overlayEditorDraft.yNorm ?? 0.5) * 100);
    const sPct = Math.round((overlayEditorDraft.scale ?? 1.0) * 100);
    badge.textContent = `${chLabel} · X ${xPct}% · Y ${yPct}% · ${sPct}%`;
  }
}

function syncOverlayEditorInputsFromDraft() {
  const channel = DSK_CHANNEL_IDS.includes(overlayEditorDraft.channel) ? overlayEditorDraft.channel : 'dsk1';
  const isTextChannel = channel === 'dsk1' || channel === 'dsk2';
  const kind = isTextChannel
    ? (['card', 'image', 'ppt-key'].includes(overlayEditorDraft.kind) ? overlayEditorDraft.kind : 'card')
    : (DSK_CHANNEL_META[channel]?.kind || 'clock');
  overlayEditorDraft.channel = channel;
  overlayEditorDraft.kind = kind;

  document.querySelectorAll('#ovlKindSwitch .btn-ovl-kind').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.dskChannel === channel);
  });

  const srcSwitch = document.getElementById('ovlSourceTypeSwitch');
  if (srcSwitch) {
    srcSwitch.style.display = isTextChannel ? 'inline-flex' : 'none';
    srcSwitch.querySelectorAll('.btn-ovl-src').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.ovlSrc === kind);
    });
  }

  const fieldsClock = document.getElementById('ovlFieldsClock');
  const fieldsCd = document.getElementById('ovlFieldsCountdown');
  const fieldsCard = document.getElementById('ovlFieldsCard');
  const fieldsImg = document.getElementById('ovlFieldsImage');
  const fieldsPpt = document.getElementById('ovlFieldsPptKey');
  if (fieldsClock) fieldsClock.style.display = kind === 'clock' ? 'block' : 'none';
  if (fieldsCd) fieldsCd.style.display = kind === 'countdown' ? 'block' : 'none';
  if (fieldsCard) fieldsCard.style.display = kind === 'card' ? 'block' : 'none';
  if (fieldsImg) fieldsImg.style.display = kind === 'image' ? 'block' : 'none';
  if (fieldsPpt) fieldsPpt.style.display = kind === 'ppt-key' ? 'block' : 'none';

  const isVisualKey = kind === 'image' || kind === 'ppt-key';
  const themeGroup = document.getElementById('ovlThemeGroup');
  const keyModeGroup = document.getElementById('ovlKeyModeGroup');
  if (themeGroup) themeGroup.style.display = isVisualKey ? 'none' : 'inline-flex';
  if (keyModeGroup) {
    keyModeGroup.style.display = isVisualKey ? 'inline-flex' : 'none';
    keyModeGroup.querySelectorAll('.btn-ovl-keymode').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.keyMode === (overlayEditorDraft.keyMode || 'alpha'));
    });
  }

  const titleEl = document.getElementById('ovlTitleInput');
  if (titleEl && document.activeElement !== titleEl) titleEl.value = overlayEditorDraft.title || '';

  const fmtEl = document.getElementById('ovlClockFormatSelect');
  if (fmtEl) fmtEl.value = overlayEditorDraft.clockConfig?.format || 'HH:mm';
  const wkEl = document.getElementById('chkOvlClockWeekday');
  if (wkEl) wkEl.checked = Boolean(overlayEditorDraft.clockConfig?.showWeekday);

  const cdModeEl = document.getElementById('ovlCdModeSelect');
  const cdMode = overlayEditorDraft.countdownConfig?.mode || 'duration';
  if (cdModeEl) cdModeEl.value = cdMode;
  const cdDurWrap = document.getElementById('ovlCdDurationWrap');
  const cdTarWrap = document.getElementById('ovlCdTargetWrap');
  if (cdDurWrap) cdDurWrap.style.display = cdMode === 'duration' ? 'inline-flex' : 'none';
  if (cdTarWrap) cdTarWrap.style.display = cdMode === 'targetTime' ? 'inline-flex' : 'none';

  const totalSec = Math.max(1, Number(overlayEditorDraft.countdownConfig?.durationSec || 600));
  const minEl = document.getElementById('ovlCdMinInput');
  const secEl = document.getElementById('ovlCdSecInput');
  if (minEl && document.activeElement !== minEl) minEl.value = String(Math.floor(totalSec / 60));
  if (secEl && document.activeElement !== secEl) secEl.value = String(totalSec % 60);

  const tarEl = document.getElementById('ovlCdTargetTimeInput');
  if (tarEl && document.activeElement !== tarEl) tarEl.value = overlayEditorDraft.countdownConfig?.targetTimeHHmm || '19:30';
  const zeroEl = document.getElementById('ovlCdZeroTextInput');
  if (zeroEl && document.activeElement !== zeroEl) zeroEl.value = overlayEditorDraft.countdownConfig?.zeroText || '';
  const autoHideEl = document.getElementById('chkOvlCdAutoHide');
  if (autoHideEl) autoHideEl.checked = Boolean(overlayEditorDraft.countdownConfig?.autoHideOnZero);

  const headEl = document.getElementById('ovlCardHeadingInput');
  const subEl = document.getElementById('ovlCardSubInput');
  const alignEl = document.getElementById('ovlCardAlignSelect');
  if (headEl && document.activeElement !== headEl) headEl.value = overlayEditorDraft.cardConfig?.heading || '';
  if (subEl && document.activeElement !== subEl) subEl.value = overlayEditorDraft.cardConfig?.subheading || '';
  if (alignEl) alignEl.value = overlayEditorDraft.cardConfig?.align || (channel === 'dsk2' ? 'left' : 'center');

  if (currentState) refreshOverlaySourceDropdowns(currentState);
  const chkImgFs = document.getElementById('chkOvlImgFullscreen');
  if (chkImgFs) chkImgFs.checked = overlayEditorDraft.imageConfig?.fitFullscreen !== false;
  const chkPptFs = document.getElementById('chkOvlPptFullscreen');
  if (chkPptFs) chkPptFs.checked = overlayEditorDraft.pptKeyConfig?.fitFullscreen !== false;

  const slideSel = document.getElementById('ovlPptSlideSelect');
  if (slideSel) {
    const total = Math.max(1, Number(overlayEditorDraft.pptKeyConfig?.totalSlides || 1));
    const cur = Math.min(total, Math.max(1, Number(overlayEditorDraft.pptKeyConfig?.currentSlide || 1)));
    slideSel.innerHTML = '';
    for (let i = 1; i <= total; i++) {
      const opt = document.createElement('option');
      opt.value = String(i);
      opt.textContent = `${i} / ${total}`;
      slideSel.appendChild(opt);
    }
    slideSel.value = String(cur);
  }

  document.querySelectorAll('.btn-ovl-theme').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.ovlTheme === overlayEditorDraft.theme);
  });

  syncOverlayDesignPanel(kind);

  const btnUpdateLib = document.getElementById('btnOvlUpdateLib');
  if (btnUpdateLib) {
    btnUpdateLib.style.display = overlayEditorDraft.editingLibraryId ? 'inline-flex' : 'none';
  }
  updateOvlCoordBadge();
}

function loadOverlayIntoEditor(ov, { libraryId = null, liveSlot = null, liveId = null } = {}) {
  if (!ov || typeof ov !== 'object') return;
  const norm = normalizeOverlayItem(ov, { resetTimer: false });
  overlayEditorDraft = {
    channel: norm.channel,
    editingLibraryId: libraryId || norm.sourceLibraryId || null,
    editingLiveSlot: liveSlot,
    editingLiveId: liveId,
    kind: norm.kind,
    keyMode: norm.keyMode || 'alpha',
    title: norm.title || '',
    theme: norm.theme || 'dark-glass',
    xNorm: norm.xNorm,
    yNorm: norm.yNorm,
    scale: norm.scale,
    clockConfig: { ...norm.clockConfig },
    countdownConfig: { ...norm.countdownConfig },
    cardConfig: { ...norm.cardConfig },
    imageConfig: { ...norm.imageConfig },
    pptKeyConfig: { ...norm.pptKeyConfig },
    design: { ...norm.design },
    draftDirty: false
  };
  syncOverlayEditorInputsFromDraft();
  if (currentState) renderOverlayDock(currentState);
}

function selectDskChannelForEditor(chId) {
  const nextCh = DSK_CHANNEL_IDS.includes(chId) ? chId : 'dsk1';
  const existingCh = currentState?.dskChannels?.[nextCh];
  if (existingCh && existingCh.item) {
    loadOverlayIntoEditor(existingCh.item, {
      libraryId: existingCh.item.sourceLibraryId || null,
      liveSlot: existingCh.onAir ? 'pgm' : 'pvw',
      liveId: existingCh.item.id
    });
    return;
  }
  const defPos = getDefaultOverlayPosition(nextCh);
  const kind = DSK_CHANNEL_META[nextCh]?.kind || 'card';
  overlayEditorDraft = {
    channel: nextCh,
    editingLibraryId: null,
    editingLiveSlot: null,
    editingLiveId: null,
    kind,
    keyMode: 'alpha',
    title: '',
    theme: overlayEditorDraft.theme || 'dark-glass',
    xNorm: defPos.xNorm,
    yNorm: defPos.yNorm,
    scale: 1.0,
    clockConfig: { format: 'HH:mm', showWeekday: false },
    countdownConfig: { mode: 'duration', durationSec: 600, targetTimeHHmm: '19:30', zeroText: '', autoHideOnZero: false },
    cardConfig: { heading: '', subheading: '', align: nextCh === 'dsk2' ? 'left' : 'center' },
    imageConfig: { imageId: '', imageUrl: '', fitFullscreen: true },
    pptKeyConfig: {
      deckId: '',
      rawDeckId: '',
      deckTitle: '',
      isLibraryDeck: false,
      hasAlphaFiles: false,
      currentSlide: 1,
      totalSlides: 1,
      slideUrl: '',
      alphaSlideUrl: '',
      fitFullscreen: true
    },
    draftDirty: false
  };
  syncOverlayEditorInputsFromDraft();
  if (currentState) renderOverlayDock(currentState);
}

function scheduleLiveOverlayPatchIfBound({ resetTimer = false, immediate = false } = {}) {
  overlayEditorDraft.draftDirty = true;
  if (!currentState) return;
  const chId = overlayEditorDraft.channel || 'dsk1';
  const existingCh = currentState.dskChannels?.[chId];
  const hasContent =
    chId === 'clk' ||
    chId === 'tmr' ||
    (overlayEditorDraft.kind === 'image' && Boolean(overlayEditorDraft.imageConfig?.imageUrl)) ||
    (overlayEditorDraft.kind === 'ppt-key' && Boolean(overlayEditorDraft.pptKeyConfig?.deckId)) ||
    Boolean(overlayEditorDraft.cardConfig?.heading?.trim()) ||
    Boolean(overlayEditorDraft.cardConfig?.subheading?.trim()) ||
    Boolean(overlayEditorDraft.title?.trim());
  if (!existingCh?.item && !hasContent) return;

  if (dskLivePatchTimer) clearTimeout(dskLivePatchTimer);
  dskLivePatchReset = dskLivePatchReset || resetTimer;
  const commit = () => {
    dskLivePatchTimer = null;
    const shouldReset = dskLivePatchReset;
    dskLivePatchReset = false;
    const payload = buildOverlayDraftPayload();
    overlayEditorDraft.editingLiveId = payload.id;
    overlayEditorDraft.draftDirty = false;
    dispatchAction('DSK_LOAD_CHANNEL', {
      channel: chId,
      overlay: payload,
      resetTimer: shouldReset
    });
  };
  if (immediate) commit();
  else dskLivePatchTimer = setTimeout(commit, 80);
}

function getMonitorContentRect(slot) {
  const box = document.getElementById(slot === 'pgm' ? 'pgmStageBox' : 'pvwStageBox');
  if (!box) return { x: 0, y: 0, width: 320, height: 180 };
  const stageW = Number(currentState?.stageScreen?.width) > 0 ? Number(currentState.stageScreen.width) : 1920;
  const stageH = Number(currentState?.stageScreen?.height) > 0 ? Number(currentState.stageScreen.height) : 1080;
  const pt = computeContainedContentNormalizedPoint({
    clientX: 0,
    clientY: 0,
    boxLeft: 0,
    boxTop: 0,
    boxWidth: box.clientWidth || 320,
    boxHeight: box.clientHeight || 180,
    contentWidth: stageW,
    contentHeight: stageH
  });
  return pt.renderRect;
}

function layoutOverlayElementInCanvas(
  el,
  { kind, xNorm, yNorm, scale, fitFullscreen = false, rawUrl = '', displayUrl = '' } = {},
  cw = 320,
  ch = 180
) {
  if (!el) return;
  const isVisualKey = kind === 'image' || kind === 'ppt-key';
  const isFull = isVisualKey && Boolean(fitFullscreen);
  el.classList.toggle('is-fullscreen-key', isFull);
  el.style.setProperty('--dsk-scale', String(isFull ? 1 : clampOverlayScale(scale, 1.0)));

  if (isVisualKey) {
    const imgNode = el.querySelector('.dsk-ovl-img');
    const nat = (imgNode && imgNode.complete && imgNode.naturalWidth > 0 && imgNode.naturalHeight > 0)
      ? { width: imgNode.naturalWidth, height: imgNode.naturalHeight }
      : (dskImageSizeCache.get(displayUrl) || dskImageSizeCache.get(rawUrl) || { width: 0, height: 0 });
    const metrics = computeVisualKeyBoxMetrics({
      canvasWidth: cw,
      canvasHeight: ch,
      naturalWidth: nat.width,
      naturalHeight: nat.height,
      scale,
      fitFullscreen: isFull
    });
    el.style.width = `${metrics.width.toFixed(2)}px`;
    el.style.height = `${metrics.height.toFixed(2)}px`;
    const pos = computeClampedOverlayTopLeft({
      canvasWidth: cw,
      canvasHeight: ch,
      itemWidth: metrics.width,
      itemHeight: metrics.height,
      xNorm,
      yNorm,
      isFullscreen: isFull
    });
    el.style.left = `${pos.left.toFixed(2)}px`;
    el.style.top = `${pos.top.toFixed(2)}px`;
    return;
  }

  el.style.width = '';
  el.style.height = '';
  el.style.left = '0px';
  el.style.top = '0px';
  const itemW = el.offsetWidth;
  const itemH = el.offsetHeight;
  const pos = computeClampedOverlayTopLeft({
    canvasWidth: cw,
    canvasHeight: ch,
    itemWidth: itemW,
    itemHeight: itemH,
    xNorm,
    yNorm,
    isFullscreen: false
  });
  el.style.left = `${pos.left.toFixed(2)}px`;
  el.style.top = `${pos.top.toFixed(2)}px`;
}

function renderDskHeaderPills(slot, state) {
  const wrap = document.getElementById(slot === 'pgm' ? 'pgmDskHeaderPills' : 'pvwDskHeaderPills');
  if (!wrap || !state) return;
  const list = slot === 'pgm' ? (state.pgmOverlays || []) : (state.pvwOverlays || []);
  if (!Array.isArray(list) || list.length === 0) {
    wrap.style.display = 'none';
    wrap.innerHTML = '';
    return;
  }

  wrap.style.display = 'inline-flex';
  wrap.innerHTML = '';
  const nowMs = Date.now();
  list.forEach((ov) => {
    const model = buildOverlayRenderModel(ov, nowMs);
    const chTag = (DSK_CHANNEL_META[model.channel]?.label || 'DSK').replace(' ', '');
    const labelText = (model.kind === 'card' || model.kind === 'image' || model.kind === 'ppt-key')
      ? (model.mainText || model.title || '字卡').slice(0, 8)
      : model.mainText;

    const pill = document.createElement('span');
    pill.className = `dsk-header-pill ${slot === 'pvw' ? 'is-pvw' : ''}`;
    pill.dataset.ovlPillId = model.id;
    pill.dataset.ovlKind = model.kind;
    pill.dataset.dskChannel = model.channel;
    pill.title = `${chTag} · ${model.title}（點 ✕ 立即撤下）`;
    pill.innerHTML = `
      <span class="dsk-pill-text">${chTag} ${escapeHtmlAttr(labelText)}</span>
      <button type="button" class="dsk-header-pill-close" title="撤下此疊加項">✕</button>
    `;
    pill.querySelector('.dsk-header-pill-close')?.addEventListener('click', (ev) => {
      ev.stopPropagation();
      dispatchAction('OVERLAY_REMOVE', { slot, id: model.id });
    });
    wrap.appendChild(pill);
  });

  const clearBtn = document.createElement('button');
  clearBtn.type = 'button';
  clearBtn.className = 'dsk-header-clear-btn';
  clearBtn.textContent = '全撤';
  clearBtn.title = `撤下 ${slot.toUpperCase()} 全部疊加層`;
  clearBtn.addEventListener('click', (ev) => {
    ev.stopPropagation();
    dispatchAction('OVERLAY_CLEAR_ALL', { slot });
  });
  wrap.appendChild(clearBtn);
}

function syncDskPushButton(state) {
  const btn = document.getElementById('btnDskPushPgm');
  if (!btn || !state) return;
  const channels = state.dskChannels || {};
  const tiedCount = DSK_CHANNEL_IDS.filter((id) => Boolean(channels[id]?.tie && channels[id]?.item)).length;
  btn.style.display = tiedCount > 0 ? 'inline-flex' : 'none';
  btn.classList.toggle('has-pending', tiedCount > 0);
  btn.textContent = tiedCount > 1 ? `TIE (${tiedCount})` : '✨ TIE';
}

function renderOverlayMonitorCanvas(slot, state) {
  if (dskActiveDrag && dskActiveDrag.slot === slot) return;
  const canvas = document.getElementById(slot === 'pgm' ? 'pgmDskCanvas' : 'pvwDskCanvas');
  if (!canvas || !state) return;

  const rect = getMonitorContentRect(slot);
  const cw = Math.max(10, Math.round(rect.width));
  const ch = Math.max(10, Math.round(rect.height));
  canvas.style.left = `${Math.round(rect.x)}px`;
  canvas.style.top = `${Math.round(rect.y)}px`;
  canvas.style.width = `${cw}px`;
  canvas.style.height = `${ch}px`;
  canvas.style.setProperty('--dsk-unit', String(computeOverlayBaseUnit(cw)));

  const layer = canvas.querySelector('.dsk-items-layer');
  if (!layer) return;

  const list = slot === 'pgm' ? (state.pgmOverlays || []) : (state.pvwOverlays || []);
  if (!Array.isArray(list) || list.length === 0) {
    layer.innerHTML = '';
    return;
  }

  const editable = canEditMonitorOverlay({ state, slot, activeDockTab: currentDockTab });
  const nowMs = Date.now();
  const entries = list.map((rawOv) => {
    const model = buildOverlayRenderModel(rawOv, nowMs);
    const itemSig = JSON.stringify({
      id: model.id,
      channel: model.channel,
      kind: model.kind,
      keyMode: model.keyMode || 'alpha',
      theme: model.theme,
      visible: rawOv.visible !== false,
      imageConfig: rawOv.imageConfig || null,
      pptKeyConfig: rawOv.pptKeyConfig || null,
      align: rawOv.cardConfig?.align || model.align || 'center',
      design: model.design || null,
      hasSub: Boolean(model.subText)
    });
    return { rawOv, model, itemSig };
  });

  const targetSigMap = new Map(entries.map((e) => [e.model.id, e.itemSig]));
  const reusableMap = new Map();
  for (const child of Array.from(layer.children)) {
    const cid = child?.dataset?.overlayId || '';
    if (!cid || !targetSigMap.has(cid) || child._itemSig !== targetSigMap.get(cid)) {
      child.remove();
    } else {
      reusableMap.set(cid, child);
    }
  }

  entries.forEach(({ rawOv, model, itemSig }, idx) => {
    const isSel = dskSelectedItem && dskSelectedItem.slot === slot && dskSelectedItem.id === model.id;
    const isVisualKey = model.kind === 'image' || model.kind === 'ppt-key';
    const isFullscreenKey = isVisualKey && Boolean(model.fitFullscreen);
    const nextClass = [
      'dsk-overlay-item',
      `is-${model.kind}`,
      isVisualKey ? 'is-visual-key' : `is-theme-${model.theme}`,
      isFullscreenKey ? 'is-fullscreen-key' : '',
      !isVisualKey && model.design?.layout !== 'box' ? `is-sized is-layout-${model.design.layout}` : '',
      model.design?.backdrop ? (model.design.backdrop.startsWith('/') ? 'has-backdrop is-custom-bg' : 'has-backdrop') : '',
      editable ? 'is-editable' : '',
      isSel ? 'is-selected' : ''
    ].filter(Boolean).join(' ');
    const nextOpacity = String(model.opacity ?? 1);
    const nextAlign = model.align || 'center';
    const nextTitle = editable
      ? `${model.title}｜拖曳自由移動 · 轉滾輪或拉右下圓點縮放 · 按住 Alt 暫停磁吸 · 雙擊編輯`
      : `${model.title}｜解鎖互動鎖或切換至『✨ 疊加素材』分頁可即時調整位置`;

    const existingEl = reusableMap.get(model.id);
    if (existingEl) {
      if (existingEl.className !== nextClass) existingEl.className = nextClass;
      if (existingEl.style.opacity !== nextOpacity) existingEl.style.opacity = nextOpacity;
      if (existingEl.style.textAlign !== nextAlign) existingEl.style.textAlign = nextAlign;
      if (existingEl.title !== nextTitle) existingEl.title = nextTitle;

      if (!isVisualKey) {
        const mainEl = existingEl.querySelector('.dsk-ovl-main');
        if (mainEl && mainEl.textContent !== model.mainText) {
          mainEl.textContent = model.mainText;
        }
        const subEl = existingEl.querySelector('.dsk-ovl-sub');
        if (subEl && subEl.textContent !== (model.subText || '')) {
          subEl.textContent = model.subText || '';
        }
        applyOverlayDesignStyles(existingEl, model);
      }

      const prevMeta = existingEl._ovlMeta || {};
      const rawUrl = prevMeta.rawUrl || '';
      const displayUrl = prevMeta.displayUrl || '';
      existingEl._ovlMeta = { rawOv, model, isFullscreenKey, rawUrl, displayUrl };
      existingEl._canvasSize = { cw, ch };

      if (layer.children[idx] !== existingEl) {
        layer.insertBefore(existingEl, layer.children[idx] || null);
      }

      layoutOverlayElementInCanvas(
        existingEl,
        {
          kind: model.kind,
          xNorm: model.xNorm,
          yNorm: model.yNorm,
          scale: model.scale,
          fitFullscreen: isFullscreenKey,
          rawUrl,
          displayUrl
        },
        cw,
        ch
      );
      return;
    }

    const el = document.createElement('div');
    el._itemSig = itemSig;
    el._canvasSize = { cw, ch };
    el.className = nextClass;
    el.dataset.slot = slot;
    el.dataset.overlayId = model.id;
    el.dataset.dskChannel = model.channel;
    el.style.opacity = nextOpacity;
    el.style.textAlign = nextAlign;
    el.title = nextTitle;

    let rawUrl = '';
    let displayUrl = '';
    if (isVisualKey) {
      rawUrl = model.mediaUrl || model.fallbackMediaUrl || '';
      const rerenderKeyed = () => {
        el._itemSig = '';
        if (currentState) {
          renderOverlayMonitorCanvas('pvw', currentState);
          renderOverlayMonitorCanvas('pgm', currentState);
        }
      };
      displayUrl = resolveClientKeyedImageUrl(rawUrl, model.keyMode || 'alpha', rerenderKeyed);
      el.innerHTML = `
        <img class="dsk-ovl-img" src="${escapeHtmlAttr(displayUrl)}" alt="${escapeHtmlAttr(model.title)}" />
        <span class="dsk-resize-handle" title="拖曳縮放大小"></span>
      `;
      const imgNode = el.querySelector('.dsk-ovl-img');
      if (imgNode) {
        imgNode.addEventListener('load', () => {
          if (imgNode.naturalWidth > 0 && imgNode.naturalHeight > 0) {
            dskImageSizeCache.set(displayUrl || rawUrl, {
              width: imgNode.naturalWidth,
              height: imgNode.naturalHeight
            });
          }
          const latestMeta = el._ovlMeta || { model, isFullscreenKey, rawUrl, displayUrl };
          const sz = el._canvasSize || { cw, ch };
          layoutOverlayElementInCanvas(
            el,
            {
              kind: latestMeta.model.kind,
              xNorm: latestMeta.model.xNorm,
              yNorm: latestMeta.model.yNorm,
              scale: latestMeta.model.scale,
              fitFullscreen: latestMeta.isFullscreenKey,
              rawUrl: latestMeta.rawUrl,
              displayUrl: latestMeta.displayUrl
            },
            sz.cw,
            sz.ch
          );
        });
        if (model.fallbackMediaUrl && displayUrl !== model.fallbackMediaUrl) {
          imgNode.addEventListener('error', () => {
            imgNode.src = resolveClientKeyedImageUrl(model.fallbackMediaUrl, model.keyMode || 'alpha', rerenderKeyed);
          }, { once: true });
        }
      }
    } else {
      const heading = model.design?.heading || '';
      const ring = model.design?.layout === 'ring'
        ? '<svg class="dsk-ovl-ring" viewBox="0 0 100 100" aria-hidden="true"><circle class="trk" cx="50" cy="50" r="47"/><circle class="arc" cx="50" cy="50" r="47" pathLength="100"/></svg>'
        : '';
      el.innerHTML = `${ring}
        ${heading ? `<div class="dsk-ovl-head">${escapeHtmlAttr(heading)}</div>` : ''}
        <div class="dsk-ovl-main">${escapeHtmlAttr(model.mainText)}</div>
        ${model.subText ? `<div class="dsk-ovl-sub">${escapeHtmlAttr(model.subText)}</div>` : ''}
        <span class="dsk-resize-handle" title="拖曳縮放大小"></span>
      `;
    }

    if (!isVisualKey) applyOverlayDesignStyles(el, model);
    el._ovlMeta = { rawOv, model, isFullscreenKey, rawUrl, displayUrl };

    el.addEventListener('dblclick', (ev) => {
      ev.stopPropagation();
      const meta = el._ovlMeta || { rawOv, model };
      loadOverlayIntoEditor(meta.rawOv, {
        libraryId: meta.rawOv.sourceLibraryId || null,
        liveSlot: slot,
        liveId: meta.model.id
      });
      switchDockTab('overlay');
    });

    el.addEventListener('wheel', (ev) => {
      if (!canEditMonitorOverlay({ state: currentState, slot, activeDockTab: currentDockTab })) return;
      ev.preventDefault();
      ev.stopPropagation();
      const meta = el._ovlMeta || { model, isFullscreenKey, rawUrl, displayUrl };
      const curModel = meta.model;
      const curFull = meta.isFullscreenKey;
      const sz = el._canvasSize || { cw, ch };
      const delta = ev.deltaY < 0 ? 0.05 : -0.05;
      const curScale = Number(el.style.getPropertyValue('--dsk-scale')) || curModel.scale || 1.0;
      const nextScale = clampOverlayScale(curScale + delta, 1.0);
      const canvasRect = canvas.getBoundingClientRect();
      layoutOverlayElementInCanvas(
        el,
        {
          kind: curModel.kind,
          xNorm: curModel.xNorm,
          yNorm: curModel.yNorm,
          scale: nextScale,
          fitFullscreen: false,
          rawUrl: meta.rawUrl,
          displayUrl: meta.displayUrl
        },
        Math.max(10, canvasRect.width || sz.cw),
        Math.max(10, canvasRect.height || sz.ch)
      );
      dskSelectedItem = { slot, id: curModel.id };
      if (overlayEditorDraft.channel === curModel.channel || overlayEditorDraft.editingLiveId === curModel.id) {
        overlayEditorDraft.scale = nextScale;
        if (curFull) {
          if (overlayEditorDraft.kind === 'image') overlayEditorDraft.imageConfig.fitFullscreen = false;
          if (overlayEditorDraft.kind === 'ppt-key') overlayEditorDraft.pptKeyConfig.fitFullscreen = false;
        }
        updateOvlCoordBadge();
      }
      const now = Date.now();
      if (now - dskTransformThrottleAt >= 16) {
        dskTransformThrottleAt = now;
        dispatchAction('OVERLAY_UPDATE_TRANSFORM', {
          slot,
          id: curModel.id,
          scale: nextScale,
          exitFullscreen: curFull
        });
      }
    }, { passive: false });

    el.addEventListener('mousedown', (ev) => {
      if (ev.button !== 0) return;
      if (!canEditMonitorOverlay({ state: currentState, slot, activeDockTab: currentDockTab })) return;
      ev.preventDefault();
      ev.stopPropagation();
      const meta = el._ovlMeta || { rawOv, model, isFullscreenKey, rawUrl, displayUrl };
      const curModel = meta.model;
      const curRaw = meta.rawOv;
      const curFull = meta.isFullscreenKey;
      const isResize = Boolean(ev.target.closest('.dsk-resize-handle'));
      const canvasRect = canvas.getBoundingClientRect();
      dskSelectedItem = { slot, id: curModel.id };
      dskActiveDrag = {
        mode: isResize ? 'resize' : 'move',
        slot,
        id: curModel.id,
        channel: curModel.channel,
        kind: curModel.kind,
        wasFullscreen: curFull,
        rawUrl: meta.rawUrl,
        displayUrl: meta.displayUrl,
        sourceLibraryId: curRaw.sourceLibraryId || null,
        el,
        canvas,
        canvasRect,
        startX: ev.clientX,
        startY: ev.clientY,
        origXNorm: curFull ? 0.5 : curModel.xNorm,
        origYNorm: curFull ? 0.5 : curModel.yNorm,
        origScale: curModel.scale,
        curXNorm: curFull ? 0.5 : curModel.xNorm,
        curYNorm: curFull ? 0.5 : curModel.yNorm,
        curScale: curModel.scale
      };
      el.classList.add('is-selected');
    });

    layer.insertBefore(el, layer.children[idx] || null);
    layoutOverlayElementInCanvas(
      el,
      {
        kind: model.kind,
        xNorm: model.xNorm,
        yNorm: model.yNorm,
        scale: model.scale,
        fitFullscreen: isFullscreenKey,
        rawUrl,
        displayUrl
      },
      cw,
      ch
    );
  });
}

function renderOverlayDock(state) {
  const listEl = document.getElementById('ovlLiveList');
  if (!listEl || !state) return;
  refreshOverlaySourceDropdowns(state);

  const activeCh = state.dskChannels?.[overlayEditorDraft.channel];
  if (
    activeCh?.item?.kind === 'ppt-key' &&
    overlayEditorDraft.kind === 'ppt-key' &&
    !overlayEditorDraft.draftDirty
  ) {
    overlayEditorDraft.pptKeyConfig = { ...activeCh.item.pptKeyConfig };
    const slideSel = document.getElementById('ovlPptSlideSelect');
    if (slideSel && slideSel.value !== String(activeCh.item.pptKeyConfig.currentSlide)) {
      slideSel.value = String(activeCh.item.pptKeyConfig.currentSlide);
    }
  }

  const channels = state.dskChannels || {};
  const nowMs = Date.now();
  listEl.innerHTML = '';

  for (const chId of DSK_CHANNEL_IDS) {
    const ch = channels[chId] || { channel: chId, item: null, onAir: false, tie: false, autoTransition: null };
    const meta = DSK_CHANNEL_META[chId];
    const hasItem = Boolean(ch.item);
    const model = hasItem ? buildOverlayRenderModel(ch.item, nowMs) : null;
    const isEditing = overlayEditorDraft.channel === chId;

    let fillText = `(${meta.subLabel}未裝填)`;
    if (model) {
      if (chId === 'clk') {
        fillText = model.subText ? `${model.mainText} · ${model.subText}` : model.mainText;
      } else if (chId === 'tmr') {
        fillText = model.isPaused ? `${model.mainText} (暫停)` : model.mainText;
      } else {
        fillText = model.subText ? `${model.mainText} · ${model.subText}` : model.mainText;
      }
    }

    const isPptKey = Boolean(model && model.kind === 'ppt-key');
    const pptCur = model?.pptKeyConfig?.currentSlide || 1;
    const pptTotal = model?.pptKeyConfig?.totalSlides || 1;

    const strip = document.createElement('div');
    strip.className = [
      'atem-dsk-strip',
      isEditing ? 'is-editing' : '',
      ch.onAir ? 'is-onair' : '',
      ch.tie ? 'is-tied' : ''
    ].filter(Boolean).join(' ');
    strip.dataset.dskChannelStrip = chId;

    strip.innerHTML = `
      <div class="atem-dsk-strip-main">
        <div class="atem-dsk-strip-info" title="點擊切換左側編輯器至 ${meta.label} (${meta.subLabel})">
          <span class="atem-ch-badge">${meta.label}</span>
          <span class="atem-fill-readout ${hasItem ? '' : 'is-empty'}" data-live-ovl-readout="ch:${chId}">${escapeHtmlAttr(fillText)}</span>
        </div>
        ${isPptKey ? `
          <div class="atem-ppt-step-group">
            <button type="button" class="btn-atem-ppt-step" data-ppt-step="-1" title="字幕本上一頁">◀</button>
            <span class="atem-ppt-page-tag">${pptCur}/${pptTotal}</span>
            <button type="button" class="btn-atem-ppt-step" data-ppt-step="1" title="字幕本下一頁">▶</button>
          </div>
        ` : ''}
        <div class="atem-dsk-btn-group">
          <button type="button" class="btn-atem-dsk is-tie ${ch.tie ? 'active' : ''}" data-atem-cmd="tie" data-channel="${chId}"
            title="綁入下次中央 CUT 連動（ATEM 原廠鎖定式：按 CUT 後保持亮燈）">TIE</button>
          <button type="button" class="btn-atem-dsk is-auto ${ch.autoTransition ? 'transitioning' : ''}" data-atem-cmd="auto" data-channel="${chId}"
            title="單軌平滑淡入 / 淡出（不動底層簡報）">AUTO</button>
          <button type="button" class="btn-atem-dsk is-onair ${ch.onAir ? 'active' : ''}" data-atem-cmd="onair" data-channel="${chId}"
            title="立即直上 / 直下現場大螢幕 (PGM)">ON AIR</button>
        </div>
      </div>
      ${chId === 'tmr' && model ? `
        <div class="atem-dsk-tmr-sub">
          <div style="display:flex; align-items:center; gap:3px;">
            <button type="button" class="btn-outline btn-sm btn-ovl-cd-ctl" data-cmd="add_seconds" data-delta="-60">-1m</button>
            <button type="button" class="btn-outline btn-sm btn-ovl-cd-ctl" data-cmd="add_seconds" data-delta="60">+1m</button>
            <button type="button" class="btn-outline btn-sm btn-ovl-cd-ctl" data-cmd="toggle_pause">${model.isPaused ? '▶繼續' : '⏸暫停'}</button>
            <button type="button" class="btn-outline btn-sm btn-ovl-cd-ctl" data-cmd="reset">↺重置</button>
          </div>
          <span style="font-size:10px; color:#52525b;">X ${Math.round(model.xNorm * 100)}% · Y ${Math.round(model.yNorm * 100)}%</span>
        </div>
      ` : ''}
    `;

    strip.querySelector('.atem-dsk-strip-info')?.addEventListener('click', () => {
      selectDskChannelForEditor(chId);
    });

    strip.querySelectorAll('.btn-atem-ppt-step').forEach((btn) => {
      btn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        dispatchAction('DSK_PPT_STEP', {
          channel: chId,
          delta: Number(btn.dataset.pptStep || 0)
        });
      });
    });

    const getAttachedOverlay = () => {
      if (overlayEditorDraft.channel !== chId) return undefined;
      if (overlayEditorDraft.draftDirty || !hasItem) {
        if (dskLivePatchTimer) {
          clearTimeout(dskLivePatchTimer);
          dskLivePatchTimer = null;
        }
        overlayEditorDraft.draftDirty = false;
        const payload = buildOverlayDraftPayload();
        overlayEditorDraft.editingLiveId = payload.id;
        return payload;
      }
      return undefined;
    };

    strip.querySelector('[data-atem-cmd="tie"]')?.addEventListener('click', (ev) => {
      ev.stopPropagation();
      const overlay = getAttachedOverlay();
      dispatchAction('DSK_TOGGLE_TIE', overlay ? { channel: chId, overlay } : { channel: chId });
    });

    strip.querySelector('[data-atem-cmd="auto"]')?.addEventListener('click', (ev) => {
      ev.stopPropagation();
      const overlay = getAttachedOverlay();
      dispatchAction('DSK_AUTO', overlay ? { channel: chId, overlay } : { channel: chId });
    });

    strip.querySelector('[data-atem-cmd="onair"]')?.addEventListener('click', (ev) => {
      ev.stopPropagation();
      const overlay = getAttachedOverlay();
      dispatchAction('DSK_TOGGLE_ON_AIR', overlay ? { channel: chId, overlay } : { channel: chId });
    });

    strip.querySelectorAll('.btn-ovl-cd-ctl').forEach((btn) => {
      btn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        dispatchAction('OVERLAY_COUNTDOWN_CTL', {
          id: 'tmr',
          command: btn.dataset.cmd,
          deltaSec: Number(btn.dataset.delta || 0)
        });
      });
    });

    listEl.appendChild(strip);
  }
}

function tickOverlayDynamicTexts() {
  if (!currentState) return;
  const nowMs = Date.now();
  for (const slot of ['pvw', 'pgm']) {
    const list = slot === 'pgm' ? (currentState.pgmOverlays || []) : (currentState.pvwOverlays || []);
    if (!Array.isArray(list) || list.length === 0) continue;
    const canvas = document.getElementById(slot === 'pgm' ? 'pgmDskCanvas' : 'pvwDskCanvas');
    const pillWrap = document.getElementById(slot === 'pgm' ? 'pgmDskHeaderPills' : 'pvwDskHeaderPills');
    for (const ov of list) {
      if (!ov || (ov.kind !== 'clock' && ov.kind !== 'countdown')) continue;
      const model = buildOverlayRenderModel(ov, nowMs);
      const domItem = canvas?.querySelector(`.dsk-overlay-item[data-overlay-id="${CSS.escape(model.id)}"]`);
      if (domItem) {
        const mainEl = domItem.querySelector('.dsk-ovl-main');
        let textChanged = false;
        if (mainEl && mainEl.textContent !== model.mainText) {
          mainEl.textContent = model.mainText;
          textChanged = true;
        }
        const subEl = domItem.querySelector('.dsk-ovl-sub');
        if (subEl && subEl.textContent !== (model.subText || '')) {
          subEl.textContent = model.subText || '';
          textChanged = true;
        }
        if (textChanged && canvas && !(dskActiveDrag && dskActiveDrag.slot === slot && dskActiveDrag.id === model.id)) {
          const rect = canvas.getBoundingClientRect();
          if (rect.width > 10 && rect.height > 10) {
            layoutOverlayElementInCanvas(
              domItem,
              {
                kind: model.kind,
                xNorm: model.xNorm,
                yNorm: model.yNorm,
                scale: model.scale,
                fitFullscreen: false
              },
              rect.width,
              rect.height
            );
          }
        }
      }
      const pillEl = pillWrap?.querySelector(`.dsk-header-pill[data-ovl-pill-id="${CSS.escape(model.id)}"] .dsk-pill-text`);
      if (pillEl) {
        const chTag = (DSK_CHANNEL_META[model.channel]?.label || 'DSK').replace(' ', '');
        const txt = `${chTag} ${model.mainText}`;
        if (pillEl.textContent !== txt) pillEl.textContent = txt;
      }
    }
  }
  const channels = currentState.dskChannels || {};
  for (const chId of ['clk', 'tmr']) {
    const ch = channels[chId];
    if (!ch || !ch.item) continue;
    const model = buildOverlayRenderModel(ch.item, nowMs);
    const readoutEl = document.querySelector(`[data-live-ovl-readout="ch:${chId}"]`);
    if (readoutEl) {
      const txt = chId === 'clk'
        ? (model.subText ? `${model.mainText} · ${model.subText}` : model.mainText)
        : (model.isPaused ? `${model.mainText} (暫停)` : model.mainText);
      if (readoutEl.textContent !== txt) readoutEl.textContent = txt;
    }
  }
}

function initOverlayDskSystem() {
  syncOverlayEditorInputsFromDraft();

  document.getElementById('ovlKindSwitch')?.addEventListener('click', (ev) => {
    const btn = ev.target.closest('.btn-ovl-kind');
    if (!btn || !btn.dataset.dskChannel) return;
    selectDskChannelForEditor(btn.dataset.dskChannel);
  });

  document.getElementById('ovlSourceTypeSwitch')?.addEventListener('click', (ev) => {
    const btn = ev.target.closest('.btn-ovl-src');
    if (!btn || !btn.dataset.ovlSrc) return;
    const chId = overlayEditorDraft.channel;
    if (chId !== 'dsk1' && chId !== 'dsk2') return;
    const nextKind = btn.dataset.ovlSrc;
    if (overlayEditorDraft.kind !== nextKind) {
      overlayEditorDraft.title = '';
      overlayEditorDraft.editingLibraryId = null;
    }
    overlayEditorDraft.kind = nextKind;
    overlayEditorDraft.editingLiveId = `dsk_${chId}_item`;
    syncOverlayEditorInputsFromDraft();
    scheduleLiveOverlayPatchIfBound({ immediate: true });
  });

  document.querySelectorAll('.btn-ovl-keymode').forEach((btn) => {
    btn.addEventListener('click', () => {
      overlayEditorDraft.keyMode = btn.dataset.keyMode || 'alpha';
      syncOverlayEditorInputsFromDraft();
      scheduleLiveOverlayPatchIfBound({ immediate: true });
    });
  });

  document.getElementById('ovlImageSelect')?.addEventListener('change', (e) => {
    const sel = e.target;
    const url = sel.value || '';
    const opt = sel.selectedOptions?.[0];
    overlayEditorDraft.kind = 'image';
    overlayEditorDraft.imageConfig = {
      imageId: opt?.dataset?.imageId || '',
      imageUrl: url,
      fitFullscreen: overlayEditorDraft.imageConfig?.fitFullscreen !== false
    };
    if (url && !overlayEditorDraft.title) {
      overlayEditorDraft.title = opt?.textContent || '';
    }
    syncOverlayEditorInputsFromDraft();
    scheduleLiveOverlayPatchIfBound({ immediate: true });
  });

  document.getElementById('btnOvlUploadImage')?.addEventListener('click', () => {
    document.getElementById('ovlImageUploadInput')?.click();
  });

  document.getElementById('ovlImageUploadInput')?.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const res = await fetch(`/api/library/upload?filename=${encodeURIComponent(file.name)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream' },
      body: file
    });
    const data = await res.json();
    if (data?.ok && data.state) {
      renderState(data.state);
      const uploaded = (data.state.libraryPool || []).find((x) => x.id === data.libraryId);
      if (uploaded && uploaded.url) {
        overlayEditorDraft.kind = 'image';
        overlayEditorDraft.imageConfig = {
          imageId: uploaded.id,
          imageUrl: uploaded.url,
          fitFullscreen: overlayEditorDraft.imageConfig?.fitFullscreen !== false
        };
        if (!overlayEditorDraft.title) overlayEditorDraft.title = uploaded.title || '';
        syncOverlayEditorInputsFromDraft();
        scheduleLiveOverlayPatchIfBound({ immediate: true });
      }
    }
  });

  document.getElementById('chkOvlImgFullscreen')?.addEventListener('change', (e) => {
    overlayEditorDraft.imageConfig.fitFullscreen = Boolean(e.target.checked);
    syncOverlayEditorInputsFromDraft();
    scheduleLiveOverlayPatchIfBound({ immediate: true });
  });

  document.getElementById('ovlPptDeckSelect')?.addEventListener('change', async (e) => {
    const deckId = e.target.value || '';
    if (!deckId) return;
    const res = await fetch('/api/overlay/prepare-ppt-key', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ deckId })
    });
    const info = await res.json();
    if (!info?.ok) return;
    const urls = buildPptKeySlideUrls({
      rawDeckId: info.rawDeckId,
      isLibraryDeck: Boolean(info.isLibraryDeck),
      slideNum: 1
    });
    overlayEditorDraft.kind = 'ppt-key';
    overlayEditorDraft.pptKeyConfig = {
      deckId: info.deckId,
      rawDeckId: info.rawDeckId,
      deckTitle: info.deckTitle || info.rawDeckId,
      isLibraryDeck: Boolean(info.isLibraryDeck),
      hasAlphaFiles: Boolean(info.hasAlphaFiles),
      currentSlide: 1,
      totalSlides: Math.max(1, Number(info.slideCount || 1)),
      slideUrl: urls.slideUrl,
      alphaSlideUrl: info.hasAlphaFiles ? urls.alphaSlideUrl : '',
      fitFullscreen: overlayEditorDraft.pptKeyConfig?.fitFullscreen !== false
    };
    syncOverlayEditorInputsFromDraft();
    scheduleLiveOverlayPatchIfBound({ immediate: true });
  });

  document.getElementById('btnOvlPptPrev')?.addEventListener('click', () => {
    const chId = overlayEditorDraft.channel || 'dsk1';
    if (overlayEditorDraft.pptKeyConfig?.deckId) {
      const next = Math.max(1, (overlayEditorDraft.pptKeyConfig.currentSlide || 1) - 1);
      overlayEditorDraft.pptKeyConfig.currentSlide = next;
      syncOverlayEditorInputsFromDraft();
      dispatchAction('DSK_PPT_STEP', { channel: chId, slide: next });
    }
  });

  document.getElementById('btnOvlPptNext')?.addEventListener('click', () => {
    const chId = overlayEditorDraft.channel || 'dsk1';
    if (overlayEditorDraft.pptKeyConfig?.deckId) {
      const total = Math.max(1, overlayEditorDraft.pptKeyConfig.totalSlides || 1);
      const next = Math.min(total, (overlayEditorDraft.pptKeyConfig.currentSlide || 1) + 1);
      overlayEditorDraft.pptKeyConfig.currentSlide = next;
      syncOverlayEditorInputsFromDraft();
      dispatchAction('DSK_PPT_STEP', { channel: chId, slide: next });
    }
  });

  document.getElementById('ovlPptSlideSelect')?.addEventListener('change', (e) => {
    const chId = overlayEditorDraft.channel || 'dsk1';
    const slide = Math.max(1, Number(e.target.value || 1));
    overlayEditorDraft.pptKeyConfig.currentSlide = slide;
    dispatchAction('DSK_PPT_STEP', { channel: chId, slide });
  });

  document.getElementById('chkOvlPptFullscreen')?.addEventListener('change', (e) => {
    overlayEditorDraft.pptKeyConfig.fitFullscreen = Boolean(e.target.checked);
    syncOverlayEditorInputsFromDraft();
    scheduleLiveOverlayPatchIfBound({ immediate: true });
  });

  document.getElementById('ovlTitleInput')?.addEventListener('input', (e) => {
    overlayEditorDraft.title = e.target.value || '';
    scheduleLiveOverlayPatchIfBound();
  });
  document.getElementById('ovlClockFormatSelect')?.addEventListener('change', (e) => {
    overlayEditorDraft.clockConfig.format = e.target.value === 'HH:mm:ss' ? 'HH:mm:ss' : 'HH:mm';
    scheduleLiveOverlayPatchIfBound();
  });
  document.getElementById('chkOvlClockWeekday')?.addEventListener('change', (e) => {
    overlayEditorDraft.clockConfig.showWeekday = Boolean(e.target.checked);
    scheduleLiveOverlayPatchIfBound();
  });

  document.getElementById('ovlCdModeSelect')?.addEventListener('change', (e) => {
    overlayEditorDraft.countdownConfig.mode = e.target.value === 'targetTime' ? 'targetTime' : 'duration';
    syncOverlayEditorInputsFromDraft();
    scheduleLiveOverlayPatchIfBound({ resetTimer: true });
  });
  const syncDurationInputs = () => {
    const mins = Math.max(0, Math.trunc(Number(document.getElementById('ovlCdMinInput')?.value || 0)));
    const secs = Math.max(0, Math.min(59, Math.trunc(Number(document.getElementById('ovlCdSecInput')?.value || 0))));
    overlayEditorDraft.countdownConfig.durationSec = Math.max(1, mins * 60 + secs);
    scheduleLiveOverlayPatchIfBound({ resetTimer: true });
  };
  document.getElementById('ovlCdMinInput')?.addEventListener('input', syncDurationInputs);
  document.getElementById('ovlCdSecInput')?.addEventListener('input', syncDurationInputs);
  document.getElementById('ovlCdTargetTimeInput')?.addEventListener('change', (e) => {
    overlayEditorDraft.countdownConfig.targetTimeHHmm = e.target.value || '19:30';
    scheduleLiveOverlayPatchIfBound({ resetTimer: true });
  });
  document.getElementById('ovlCdZeroTextInput')?.addEventListener('input', (e) => {
    overlayEditorDraft.countdownConfig.zeroText = e.target.value || '';
    scheduleLiveOverlayPatchIfBound();
  });
  document.getElementById('chkOvlCdAutoHide')?.addEventListener('change', (e) => {
    overlayEditorDraft.countdownConfig.autoHideOnZero = Boolean(e.target.checked);
    scheduleLiveOverlayPatchIfBound();
  });

  document.getElementById('ovlCardHeadingInput')?.addEventListener('input', (e) => {
    overlayEditorDraft.cardConfig.heading = e.target.value || '';
    scheduleLiveOverlayPatchIfBound();
  });
  document.getElementById('ovlCardSubInput')?.addEventListener('input', (e) => {
    overlayEditorDraft.cardConfig.subheading = e.target.value || '';
    scheduleLiveOverlayPatchIfBound();
  });
  document.getElementById('ovlCardAlignSelect')?.addEventListener('change', (e) => {
    overlayEditorDraft.cardConfig.align = e.target.value || 'center';
    scheduleLiveOverlayPatchIfBound();
  });

  document.querySelectorAll('.btn-ovl-theme').forEach((btn) => {
    btn.addEventListener('click', () => {
      overlayEditorDraft.theme = btn.dataset.ovlTheme || 'dark-glass';
      syncOverlayEditorInputsFromDraft();
      scheduleLiveOverlayPatchIfBound();
    });
  });

  document.getElementById('btnOvlResetPos')?.addEventListener('click', () => {
    const chId = overlayEditorDraft.channel || 'dsk1';
    const defPos = getDefaultOverlayPosition(chId);
    overlayEditorDraft.xNorm = defPos.xNorm;
    overlayEditorDraft.yNorm = defPos.yNorm;
    overlayEditorDraft.scale = 1.0;
    syncOverlayEditorInputsFromDraft();
    dispatchAction('OVERLAY_UPDATE_TRANSFORM', {
      id: chId,
      xNorm: defPos.xNorm,
      yNorm: defPos.yNorm,
      scale: 1.0,
      disableSnap: true
    });
  });

  document.getElementById('btnOvlClearAll')?.addEventListener('click', () => {
    dispatchAction('OVERLAY_CLEAR_ALL', {});
  });

  document.getElementById('btnOvlAddFlow')?.addEventListener('click', async () => {
    const payload = buildOverlayDraftPayload();
    const res = await fetch('/api/overlay-cues', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ overlay: payload })
    });
    const data = await res.json();
    if (data?.state) renderState(data.state);
  });

  document.getElementById('btnOvlSaveLib')?.addEventListener('click', async () => {
    const payload = buildOverlayDraftPayload();
    const res = await fetch('/api/library/import-item', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ type: 'overlay', payload })
    });
    const data = await res.json();
    if (data?.ok && data.libraryId) {
      overlayEditorDraft.editingLibraryId = data.libraryId;
      if (data.state) renderState(data.state);
      syncOverlayEditorInputsFromDraft();
    }
  });

  document.getElementById('btnOvlUpdateLib')?.addEventListener('click', async () => {
    if (!overlayEditorDraft.editingLibraryId) return;
    const payload = buildOverlayDraftPayload();
    const res = await fetch('/api/library/import-item', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        type: 'overlay',
        overwriteId: overlayEditorDraft.editingLibraryId,
        payload
      })
    });
    const data = await res.json();
    if (data?.state) renderState(data.state);
  });

  // 全域滑鼠拖曳與拉角縮放監聽 (PVW / PGM 即時 60fps 互動 + 智慧磁吸)
  window.addEventListener('mousemove', (ev) => {
    if (!dskActiveDrag) return;
    const d = dskActiveDrag;
    const cw = Math.max(10, d.canvasRect.width);
    const ch = Math.max(10, d.canvasRect.height);

    if (d.mode === 'move') {
      const rawX = d.origXNorm + ((ev.clientX - d.startX) / cw);
      const rawY = d.origYNorm + ((ev.clientY - d.startY) / ch);
      const snapped = computeSnappedOverlayPosition({
        xNorm: rawX,
        yNorm: rawY,
        disableSnap: Boolean(ev.altKey)
      });
      d.curXNorm = snapped.xNorm;
      d.curYNorm = snapped.yNorm;
      layoutOverlayElementInCanvas(
        d.el,
        {
          kind: d.kind,
          xNorm: snapped.xNorm,
          yNorm: snapped.yNorm,
          scale: d.curScale,
          fitFullscreen: false,
          rawUrl: d.rawUrl,
          displayUrl: d.displayUrl
        },
        cw,
        ch
      );

      const vGuide = d.canvas.querySelector('.dsk-snap-guide.is-v');
      const hGuide = d.canvas.querySelector('.dsk-snap-guide.is-h');
      if (vGuide) {
        vGuide.style.display = snapped.snapX !== null ? 'block' : 'none';
        if (snapped.snapX !== null) vGuide.style.left = `${snapped.snapX * 100}%`;
      }
      if (hGuide) {
        hGuide.style.display = snapped.snapY !== null ? 'block' : 'none';
        if (snapped.snapY !== null) hGuide.style.top = `${snapped.snapY * 100}%`;
      }

      if (overlayEditorDraft.channel === d.channel || overlayEditorDraft.editingLiveId === d.id) {
        overlayEditorDraft.xNorm = snapped.xNorm;
        overlayEditorDraft.yNorm = snapped.yNorm;
        if (d.wasFullscreen) {
          if (overlayEditorDraft.kind === 'image') overlayEditorDraft.imageConfig.fitFullscreen = false;
          if (overlayEditorDraft.kind === 'ppt-key') overlayEditorDraft.pptKeyConfig.fitFullscreen = false;
        }
        updateOvlCoordBadge();
      }
      const now = Date.now();
      if (now - dskTransformThrottleAt >= 16) {
        dskTransformThrottleAt = now;
        dispatchAction('OVERLAY_UPDATE_TRANSFORM', {
          slot: d.slot,
          id: d.id,
          xNorm: snapped.xNorm,
          yNorm: snapped.yNorm,
          disableSnap: Boolean(ev.altKey),
          exitFullscreen: Boolean(d.wasFullscreen)
        });
      }
    } else {
      const deltaPx = (ev.clientX - d.startX) + (ev.clientY - d.startY);
      const nextScale = clampOverlayScale(d.origScale + (deltaPx / 160), 1.0);
      d.curScale = nextScale;
      layoutOverlayElementInCanvas(
        d.el,
        {
          kind: d.kind,
          xNorm: d.curXNorm,
          yNorm: d.curYNorm,
          scale: nextScale,
          fitFullscreen: false,
          rawUrl: d.rawUrl,
          displayUrl: d.displayUrl
        },
        cw,
        ch
      );
      if (overlayEditorDraft.channel === d.channel || overlayEditorDraft.editingLiveId === d.id) {
        overlayEditorDraft.scale = nextScale;
        if (d.wasFullscreen) {
          if (overlayEditorDraft.kind === 'image') overlayEditorDraft.imageConfig.fitFullscreen = false;
          if (overlayEditorDraft.kind === 'ppt-key') overlayEditorDraft.pptKeyConfig.fitFullscreen = false;
        }
        updateOvlCoordBadge();
      }
      const now = Date.now();
      if (now - dskTransformThrottleAt >= 16) {
        dskTransformThrottleAt = now;
        dispatchAction('OVERLAY_UPDATE_TRANSFORM', {
          slot: d.slot,
          id: d.id,
          scale: nextScale,
          exitFullscreen: Boolean(d.wasFullscreen)
        });
      }
    }
  });

  window.addEventListener('mouseup', (ev) => {
    if (!dskActiveDrag) return;
    const d = dskActiveDrag;
    const vGuide = d.canvas.querySelector('.dsk-snap-guide.is-v');
    const hGuide = d.canvas.querySelector('.dsk-snap-guide.is-h');
    if (vGuide) vGuide.style.display = 'none';
    if (hGuide) hGuide.style.display = 'none';
    dskActiveDrag = null;

    if (d.mode === 'move') {
      dispatchAction('OVERLAY_UPDATE_TRANSFORM', {
        slot: d.slot,
        id: d.id,
        xNorm: d.curXNorm,
        yNorm: d.curYNorm,
        disableSnap: Boolean(ev.altKey),
        exitFullscreen: Boolean(d.wasFullscreen)
      });
    } else {
      dispatchAction('OVERLAY_UPDATE_TRANSFORM', {
        slot: d.slot,
        id: d.id,
        scale: d.curScale,
        exitFullscreen: Boolean(d.wasFullscreen)
      });
    }
  });

  window.addEventListener('resize', () => {
    if (currentState) {
      renderOverlayMonitorCanvas('pvw', currentState);
      renderOverlayMonitorCanvas('pgm', currentState);
    }
  });
  document.getElementById('pvwPreviewImg')?.addEventListener('load', () => {
    if (currentState) renderOverlayMonitorCanvas('pvw', currentState);
  });
  document.getElementById('pgmPreviewImg')?.addEventListener('load', () => {
    if (currentState) renderOverlayMonitorCanvas('pgm', currentState);
  });

  syncDskLiveTicker(currentState);
}

function hasDynamicDskTicker(state) {
  if (!state || typeof state !== 'object') return false;
  const checkList = (arr) => Array.isArray(arr) && arr.some((ov) => ov && (ov.kind === 'clock' || ov.kind === 'countdown'));
  if (checkList(state.pgmOverlays) || checkList(state.pvwOverlays)) return true;
  const ch = state.dskChannels || {};
  return Boolean((ch.clk && ch.clk.item) || (ch.tmr && ch.tmr.item));
}

function syncDskLiveTicker(state) {
  if (hasDynamicDskTicker(state)) {
    if (!dskLiveTickerId) {
      dskLiveTickerId = setInterval(tickOverlayDynamicTexts, 250);
    }
  } else if (dskLiveTickerId) {
    clearInterval(dskLiveTickerId);
    dskLiveTickerId = null;
  }
}

function initSystemHealthMonitor() {
  const wrap = document.getElementById('systemHealthWrap');
  const pillBtn = document.getElementById('btnSystemHealthPill');
  const pillText = document.getElementById('systemHealthText');
  const popover = document.getElementById('systemHealthPopover');
  const refreshBtn = document.getElementById('btnSysHealthRefresh');
  const headlineEl = document.getElementById('sysHealthHeadline');
  const memSummaryEl = document.getElementById('sysHealthMemSummary');
  const memBarEl = document.getElementById('sysHealthMemBar');
  const nodeSummaryEl = document.getElementById('sysHealthNodeSummary');
  const activeCountEl = document.getElementById('sysHealthActiveCount');
  const engineListEl = document.getElementById('sysHealthEngineList');
  if (!wrap || !pillBtn || !pillText || !popover) return;

  let inflight = false;

  const applyHealthData = (data, withDetail = false) => {
    if (!data || !data.ok) return;
    const level = data.level || 'healthy';
    pillBtn.classList.toggle('is-warn', level === 'warn');
    pillBtn.classList.toggle('is-critical', level === 'critical');
    pillText.textContent = data.pillLabel || '系統監控中';
    pillBtn.title = data.headline || '查看系統資源與背景引擎運作狀態';

    if (!withDetail && popover.style.display === 'none') return;

    if (headlineEl) {
      headlineEl.textContent = data.headline || '';
      headlineEl.classList.toggle('is-warn', level === 'warn');
      headlineEl.classList.toggle('is-critical', level === 'critical');
    }
    const mem = data.memory || {};
    if (memSummaryEl) {
      memSummaryEl.textContent = `可用 ${Number(mem.freeGB || 0).toFixed(1)} / ${Number(mem.totalGB || 0).toFixed(1)} GB (${mem.usedPct || 0}% 已用)`;
    }
    if (memBarEl) {
      memBarEl.style.width = `${Math.max(0, Math.min(100, Number(mem.usedPct || 0)))}%`;
      memBarEl.classList.toggle('is-warn', level === 'warn');
      memBarEl.classList.toggle('is-critical', level === 'critical');
    }
    const nd = data.node || {};
    const bc = data.broadcastStats || {};
    if (nodeSummaryEl) {
      nodeSummaryEl.textContent = `主控台 ${nd.rssMB || 0} MB · 延遲 ${nd.eventLoopLagMs || 0} ms · 連線 ${data.wsClientCount || 0} · 省包 ${bc.coalescedCount || 0} 次`;
    }
    const engines = Array.isArray(data.engines) ? data.engines : [];
    if (activeCountEl) {
      activeCountEl.textContent = `${data.activeEngineCount || 0}/${engines.length} 運行中`;
    }
    if (engineListEl) {
      engineListEl.innerHTML = '';
      for (const eng of engines) {
        const row = document.createElement('div');
        row.className = `health-engine-row${eng.active ? ' is-active' : ''}`;
        const left = document.createElement('span');
        left.className = 'health-engine-name';
        const dot = document.createElement('span');
        dot.className = 'health-engine-badge';
        const nameTxt = document.createElement('span');
        nameTxt.textContent = eng.label || eng.id;
        left.appendChild(dot);
        left.appendChild(nameTxt);

        const right = document.createElement('span');
        right.className = 'health-engine-detail';
        right.textContent = eng.memoryMB !== null && eng.memoryMB !== undefined
          ? `${eng.detail} · ${eng.memoryMB} MB`
          : eng.detail;

        row.appendChild(left);
        row.appendChild(right);
        engineListEl.appendChild(row);
      }
    }
  };

  const fetchHealth = async (detail = false) => {
    if (inflight) return;
    inflight = true;
    try {
      const res = await fetch(detail ? '/api/system/health?detail=1' : '/api/system/health', { cache: 'no-store' });
      if (!res.ok) return;
      const data = await res.json();
      applyHealthData(data, detail);
    } catch { } finally {
      inflight = false;
    }
  };

  pillBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    const isOpen = popover.style.display !== 'none';
    popover.style.display = isOpen ? 'none' : 'flex';
    pillBtn.setAttribute('aria-expanded', String(!isOpen));
    if (!isOpen) {
      const displayPop = document.getElementById('displaySettingsPopover');
      const displayBtn = document.getElementById('btnDisplaySettingsToggle');
      if (displayPop && displayBtn) {
        displayPop.style.display = 'none';
        displayBtn.setAttribute('aria-expanded', 'false');
      }
      fetchHealth(true);
    }
  });

  refreshBtn?.addEventListener('click', (e) => {
    e.stopPropagation();
    fetchHealth(true);
  });

  document.addEventListener('click', (e) => {
    if (popover.style.display !== 'none' && !wrap.contains(e.target)) {
      popover.style.display = 'none';
      pillBtn.setAttribute('aria-expanded', 'false');
    }
  });

  fetchHealth(false);
  const pollTimer = setInterval(() => {
    if (document.hidden) return;
    fetchHealth(popover.style.display !== 'none');
  }, 15000);
  window.addEventListener('beforeunload', () => clearInterval(pollTimer), { once: true });
}

// 啟動入口
window.addEventListener('DOMContentLoaded', () => {
  initDockTabsSystem();
  initTextDockSystem();
  initOverlayDskSystem();
  initLibraryAndShotboxSystem();
  initVirtualDisplaySystem();
  initSystemHealthMonitor();
  bindEvents();
  initPopoutSystem();
  initUpdateSystem();
  initHelpGuideSystem();
  connectWs();
  fetch('/api/state')
    .then((r) => r.json())
    .then((d) => {
      if (d && d.state) {
        syncTextDefaultStyleFromState(d.state);
        renderState(d.state);
      }
    })
    .catch(() => { });
});
