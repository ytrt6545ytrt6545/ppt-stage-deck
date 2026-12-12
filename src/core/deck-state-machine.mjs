// ============================================================================
// 🧠 DeckStateMachine (無頭多媒體 PGM/PVW 與流程佇列狀態機 · 0-DOM 純邏輯層)
// 嚴格遵循 Physical UI/Logic Decoupling Law：物理禁止引用任何瀏覽器 DOM API
// ============================================================================

import { normalizeTextDeckPayload, paginateTextDeck } from './text-deck-logic.mjs';
import {
  DOC_VIEW_MODES,
  isDocType,
  resolveDefaultDocViewMode,
  computeDocPageLayout,
  clampDocZoomPan,
  computeZoomToCursor
} from './doc-deck-logic.mjs';
import {
  normalizeShotboxConfig,
  setShotboxTriggerMode,
  assignShotboxPad,
  clearShotboxPad
} from './shotbox-pool-logic.mjs';
import {
  createMonitorMouseState,
  toggleMonitorMouseLock,
  setMonitorMouseLock,
  autoRelockPgmMouse,
  toggleMonitorPipCollapsed
} from './monitor-mouse-logic.mjs';
import {
  DSK_CHANNEL_IDS,
  resolveDskChannel,
  normalizeOverlayItem,
  createInitialDskChannels,
  deriveOverlaysFromDskChannels,
  loadItemIntoDskChannel,
  setDskChannelTie,
  setDskChannelOnAir,
  triggerDskChannelAuto,
  applyCutToDskChannels,
  tickDskChannels,
  updateTransformInDskChannels,
  stepDskPptSlide,
  updatePatchInDskChannels,
  adjustCountdownInDskChannels,
  removeFromDskChannels,
  clearDskChannels
} from './overlay-logic.mjs';

export const DECK_ACTIONS = Object.freeze({
  LOAD_PGM: 'LOAD_PGM',
  LOAD_PVW: 'LOAD_PVW',
  CUT_SWAP: 'CUT_SWAP',
  PGM_NEXT: 'PGM_NEXT',
  PGM_PREV: 'PGM_PREV',
  PGM_GOTO: 'PGM_GOTO',
  PVW_NEXT: 'PVW_NEXT',
  PVW_PREV: 'PVW_PREV',
  PVW_GOTO: 'PVW_GOTO',
  TOGGLE_BLACK: 'TOGGLE_BLACK',
  PLAY_VIDEO: 'PLAY_VIDEO',
  STOP_VIDEO: 'STOP_VIDEO',
  VIDEO_ENDED: 'VIDEO_ENDED',
  SYNC_PPT_RUNTIME: 'SYNC_PPT_RUNTIME',
  REFRESH_POOLS: 'REFRESH_POOLS',
  LOAD_PVW_VIDEO: 'LOAD_PVW_VIDEO',
  SEEK_PVW_VIDEO: 'SEEK_PVW_VIDEO',
  CLEAR_PVW_VIDEO: 'CLEAR_PVW_VIDEO',
  SET_KEY_VISUAL: 'SET_KEY_VISUAL',
  CLEAR_KEY_VISUAL: 'CLEAR_KEY_VISUAL',
  TOGGLE_KV_MODE: 'TOGGLE_KV_MODE',
  // 萬能媒體通用操作
  LOAD_MEDIA_PVW: 'LOAD_MEDIA_PVW',
  PLAY_MEDIA_PGM: 'PLAY_MEDIA_PGM',
  STOP_MEDIA: 'STOP_MEDIA',
  TOGGLE_PGM_VIDEO: 'TOGGLE_PGM_VIDEO',
  SEEK_PGM_VIDEO: 'SEEK_PGM_VIDEO',
  // 大慈恩手抄稿 (AMRTF-Desk) 鬆耦合訊號源操作
  SYNC_AMRTF_STATE: 'SYNC_AMRTF_STATE',
  LOAD_AMRTF_PVW: 'LOAD_AMRTF_PVW',
  PLAY_AMRTF_PGM: 'PLAY_AMRTF_PGM',
  // Vox 文字速投與逐句跟讀操作
  LOAD_TEXT_PVW: 'LOAD_TEXT_PVW',
  PLAY_TEXT_PGM: 'PLAY_TEXT_PGM',
  UPDATE_PGM_TEXT_STATE: 'UPDATE_PGM_TEXT_STATE',
  UPDATE_PVW_TEXT_STATE: 'UPDATE_PVW_TEXT_STATE',
  // 廣論連結產生器與無邊框網頁舞台 (Lamrim Web Stage) 操作
  LOAD_WEB_PVW: 'LOAD_WEB_PVW',
  PLAY_WEB_PGM: 'PLAY_WEB_PGM',
  SET_WEB_AUTOPLAY: 'SET_WEB_AUTOPLAY',
  SET_WEB_ZOOM: 'SET_WEB_ZOOM',
  SET_WEB_TEXT_SIZE: 'SET_WEB_TEXT_SIZE',
  SYNC_WEB_STAGE_STATE: 'SYNC_WEB_STAGE_STATE',
  // 常用素材池與 6 宮格快捷盤操作
  SET_SHOTBOX_MODE: 'SET_SHOTBOX_MODE',
  ASSIGN_SHOTBOX_PAD: 'ASSIGN_SHOTBOX_PAD',
  CLEAR_SHOTBOX_PAD: 'CLEAR_SHOTBOX_PAD',
  // 雙監視器 (PVW/PGM) 滑鼠互動鎖與右下角 PiP 避讓控制
  TOGGLE_MONITOR_MOUSE_LOCK: 'TOGGLE_MONITOR_MOUSE_LOCK',
  SET_MONITOR_MOUSE_LOCK: 'SET_MONITOR_MOUSE_LOCK',
  TOGGLE_MONITOR_PIP: 'TOGGLE_MONITOR_PIP',
  // 頂層疊加素材 (DSK Overlay: 現在時間 / 倒數時間 / 上字卡)
  OVERLAY_LOAD_PVW: 'OVERLAY_LOAD_PVW',
  OVERLAY_SHOW_PGM: 'OVERLAY_SHOW_PGM',
  OVERLAY_TOGGLE_PVW: 'OVERLAY_TOGGLE_PVW',
  OVERLAY_TOGGLE_PGM: 'OVERLAY_TOGGLE_PGM',
  OVERLAY_PUSH_PVW_TO_PGM: 'OVERLAY_PUSH_PVW_TO_PGM',
  OVERLAY_REMOVE: 'OVERLAY_REMOVE',
  OVERLAY_CLEAR_ALL: 'OVERLAY_CLEAR_ALL',
  OVERLAY_UPDATE_TRANSFORM: 'OVERLAY_UPDATE_TRANSFORM',
  OVERLAY_UPDATE_PATCH: 'OVERLAY_UPDATE_PATCH',
  OVERLAY_COUNTDOWN_CTL: 'OVERLAY_COUNTDOWN_CTL',
  OVERLAY_TICK_PRUNE: 'OVERLAY_TICK_PRUNE',
  // 100% 純種 ATEM DSK 四軌控制動作 (DSK 1 / DSK 2 / CLK / TMR)
  DSK_LOAD_CHANNEL: 'DSK_LOAD_CHANNEL',
  DSK_TOGGLE_TIE: 'DSK_TOGGLE_TIE',
  DSK_TOGGLE_ON_AIR: 'DSK_TOGGLE_ON_AIR',
  DSK_AUTO: 'DSK_AUTO',
  DSK_PPT_STEP: 'DSK_PPT_STEP',
  // PDF / Word 文件顯示模式與局部縮放平移控制
  DOC_SET_VIEW_MODE: 'DOC_SET_VIEW_MODE',
  DOC_SET_ZOOM_PAN: 'DOC_SET_ZOOM_PAN',
  DOC_RESET_ZOOM: 'DOC_RESET_ZOOM'
});

function toSafeInt(val, fallback) {
  if (val === null || val === undefined || val === '' || typeof val === 'boolean') {
    return fallback;
  }
  const n = Number(val);
  return Number.isFinite(n) ? Math.trunc(n) : fallback;
}

function clonePool(pool) {
  if (!Array.isArray(pool)) return [];
  return structuredClone(pool);
}

export function buildSlotState(deck, slideNum = 1, clickIndex = 0, viewOverrides = null) {
  if (!deck) {
    return {
      type: 'empty',
      deckId: null,
      fileName: null,
      title: '尚未載入文件',
      currentSlide: 0,
      totalSlides: 0,
      clickIndex: 0,
      clickCount: 0,
      zoom: 1,
      panX: 0,
      panY: 0,
      viewMode: 'fit-page',
      previewUrl: null,
      nextPreviewUrl: null
    };
  }
  const totalSlides = Math.max(1, toSafeInt(deck.slideCount, deck.slides ? deck.slides.length : 1));
  const safeSlideNum = toSafeInt(slideNum, 1);
  const clampedSlide = Math.min(Math.max(1, safeSlideNum), totalSlides);
  const slideMeta = (deck.slides && deck.slides[clampedSlide - 1]) || {
    index: clampedSlide,
    clickCount: 0,
    previewUrl: `/previews/${encodeURIComponent(deck.id)}/slide-${clampedSlide}.png`
  };
  const nextSlideNum = clampedSlide < totalSlides ? clampedSlide + 1 : clampedSlide;
  const nextSlideMeta = (deck.slides && deck.slides[nextSlideNum - 1]) || {
    index: nextSlideNum,
    clickCount: 0,
    previewUrl: `/previews/${encodeURIComponent(deck.id)}/slide-${nextSlideNum}.png`
  };

  if (isDocType(deck.type)) {
    const pageWidth = Number.isFinite(Number(slideMeta.width)) && Number(slideMeta.width) > 0
      ? Number(slideMeta.width)
      : 595.28;
    const pageHeight = Number.isFinite(Number(slideMeta.height)) && Number(slideMeta.height) > 0
      ? Number(slideMeta.height)
      : 841.89;
    const firstSlide = (deck.slides && deck.slides[0]) || { width: pageWidth, height: pageHeight };
    const defaultMode = deck.defaultViewMode || resolveDefaultDocViewMode(
      Number.isFinite(Number(firstSlide.width)) && Number(firstSlide.width) > 0 ? Number(firstSlide.width) : pageWidth,
      Number.isFinite(Number(firstSlide.height)) && Number(firstSlide.height) > 0 ? Number(firstSlide.height) : pageHeight
    );
    const reqMode = viewOverrides && DOC_VIEW_MODES.includes(viewOverrides.viewMode)
      ? viewOverrides.viewMode
      : defaultMode;
    const layout = computeDocPageLayout({ pageWidth, pageHeight, viewMode: reqMode });
    const maxClicks = layout.clickCount;
    const safeClickIdx = toSafeInt(clickIndex, 0);
    const clampedClick = Math.min(Math.max(0, safeClickIdx), maxClicks);
    const zoomPan = clampDocZoomPan({
      pageWidth,
      pageHeight,
      viewMode: reqMode,
      segmentIndex: clampedClick,
      zoom: viewOverrides?.zoom ?? 1,
      panX: viewOverrides?.panX ?? 0,
      panY: viewOverrides?.panY ?? 0
    });

    return {
      type: deck.type,
      deckId: deck.id,
      fileName: deck.fileName,
      title: deck.title || deck.fileName,
      pdfUrl: deck.pdfUrl || null,
      pageWidth,
      pageHeight,
      viewMode: zoomPan.viewMode,
      currentSlide: clampedSlide,
      totalSlides,
      clickIndex: clampedClick,
      clickCount: maxClicks,
      zoom: zoomPan.zoom,
      panX: zoomPan.panX,
      panY: zoomPan.panY,
      isRendering: Boolean(deck.isRendering),
      renderedUpTo: Number.isFinite(Number(deck.renderedUpTo)) ? Math.trunc(Number(deck.renderedUpTo)) : totalSlides,
      previewUrl: slideMeta.previewUrl,
      nextPreviewUrl: nextSlideMeta.previewUrl
    };
  }

  const maxClicks = Math.max(0, toSafeInt(slideMeta.clickCount, 0));
  const safeClickIdx = toSafeInt(clickIndex, 0);
  const clampedClick = Math.min(Math.max(0, safeClickIdx), maxClicks);

  return {
    type: 'ppt',
    deckId: deck.id,
    fileName: deck.fileName,
    title: deck.title || deck.fileName,
    currentSlide: clampedSlide,
    totalSlides,
    clickIndex: clampedClick,
    clickCount: maxClicks,
    previewUrl: slideMeta.previewUrl,
    nextPreviewUrl: nextSlideMeta.previewUrl
  };
}

function resolveSlotOutputMode(slot) {
  if (!slot || !slot.deckId) return null;
  return isDocType(slot.type) ? 'doc' : 'ppt';
}

function stepSlotNext(slot, deck) {
  if (!deck || !slot || !slot.deckId) return slot;
  if (isDocType(deck.type)) {
    const resetView = { viewMode: slot.viewMode, zoom: 1, panX: 0, panY: 0 };
    if (slot.clickIndex < slot.clickCount) {
      return buildSlotState(deck, slot.currentSlide, slot.clickIndex + 1, resetView);
    }
    if (slot.currentSlide < slot.totalSlides) {
      return buildSlotState(deck, slot.currentSlide + 1, 0, resetView);
    }
    return slot;
  }
  if (slot.clickIndex < slot.clickCount) {
    return buildSlotState(deck, slot.currentSlide, slot.clickIndex + 1);
  }
  if (slot.currentSlide < slot.totalSlides) {
    return buildSlotState(deck, slot.currentSlide + 1, 0);
  }
  return slot;
}

function stepSlotPrev(slot, deck) {
  if (!deck || !slot || !slot.deckId) return slot;
  if (isDocType(deck.type)) {
    const resetView = { viewMode: slot.viewMode, zoom: 1, panX: 0, panY: 0 };
    if (slot.clickIndex > 0) {
      return buildSlotState(deck, slot.currentSlide, slot.clickIndex - 1, resetView);
    }
    if (slot.currentSlide > 1) {
      const prevSlideNum = slot.currentSlide - 1;
      const prevProbe = buildSlotState(deck, prevSlideNum, 0, resetView);
      return buildSlotState(deck, prevSlideNum, Math.max(0, prevProbe.clickCount || 0), resetView);
    }
    return slot;
  }
  if (slot.clickIndex > 0) {
    return buildSlotState(deck, slot.currentSlide, slot.clickIndex - 1);
  }
  if (slot.currentSlide > 1) {
    const prevSlideNum = slot.currentSlide - 1;
    const prevSlideMeta = (deck.slides && deck.slides[prevSlideNum - 1]) || { clickCount: 0 };
    return buildSlotState(deck, prevSlideNum, Math.max(0, prevSlideMeta.clickCount || 0));
  }
  return slot;
}

function stepTextMedia(media, delta) {
  if (!media || media.type !== 'text') return media;
  const normalized = normalizeTextDeckPayload(media);
  const layout = paginateTextDeck(normalized);
  if (normalized.hasAudio && layout.sentences.length > 0) {
    const nextSent = Math.min(
      layout.sentences.length - 1,
      Math.max(0, normalized.currentSentence + delta)
    );
    const nextPage = layout.sentenceToPage[nextSent] ?? 0;
    return {
      ...normalized,
      currentSentence: nextSent,
      currentPage: nextPage,
      totalPages: layout.totalPages,
      totalSentences: layout.sentences.length
    };
  }
  const nextPage = Math.min(
    Math.max(0, layout.totalPages - 1),
    Math.max(0, normalized.currentPage + delta)
  );
  const firstSentOnPage = layout.pages[nextPage]?.sentenceIndices?.[0] ?? 0;
  return {
    ...normalized,
    currentPage: nextPage,
    currentSentence: firstSentOnPage,
    totalPages: layout.totalPages,
    totalSentences: layout.sentences.length
  };
}

export class DeckStateMachine {
  constructor(options = {}) {
    const safeOpts = options && typeof options === 'object' ? options : {};
    const safePptPool = clonePool(safeOpts.pptPool);
    const safeDocPool = clonePool(safeOpts.docPool);
    const safeVideoPool = clonePool(safeOpts.videoPool);
    const safeImagePool = clonePool(safeOpts.imagePool);
    const safeAudioPool = clonePool(safeOpts.audioPool);
    const safeTextPool = clonePool(safeOpts.textPool);
    const safeWebCuePool = clonePool(safeOpts.webCuePool);
    const safeAmrtfCuePool = clonePool(safeOpts.amrtfCuePool);
    const safeOverlayCuePool = clonePool(safeOpts.overlayCuePool);
    const safeLibraryPool = clonePool(safeOpts.libraryPool);
    const safeShotbox = normalizeShotboxConfig(safeOpts.shotbox);
    const targetDisplay = safeOpts.targetDisplay || 'DISPLAY2';
    const hasKeyVisual = typeof safeOpts.keyVisualUrl === 'string' && safeOpts.keyVisualUrl;

    // 開機初始狀態：
    // 若 cleanColdBoot 為 true (如伺服器現場預設)，PGM 與 PVW 強制為純淨空槽待命 (無任何預載素材)
    // 否則若 safePptPool 有簡報，預設載入供單元測試與算法驗證
    let initialPgm = buildSlotState(null);
    let initialPvw = buildSlotState(null);
    let defaultOutputMode = 'empty';

    if (safeOpts.cleanColdBoot) {
      initialPgm = buildSlotState(null);
      initialPvw = buildSlotState(null);
      defaultOutputMode = hasKeyVisual ? 'kv' : 'empty';
    } else if (safePptPool.length > 0) {
      initialPgm = buildSlotState(safePptPool[0] || null, 1, 0);
      initialPvw = buildSlotState(safePptPool[1] || safePptPool[0] || null, 1, 0);
      defaultOutputMode = 'ppt';
    } else if (hasKeyVisual) {
      defaultOutputMode = 'kv';
    }

    const amrtfScrollLabels = ['關閉', '持續', '區段'];
    const initAmrtfDef = safeOpts.amrtfDefaultStyle && typeof safeOpts.amrtfDefaultStyle === 'object'
      ? safeOpts.amrtfDefaultStyle
      : null;
    const initTextDef = safeOpts.textDefaultStyle && typeof safeOpts.textDefaultStyle === 'object'
      ? safeOpts.textDefaultStyle
      : null;
    const initAmrtfScroll = initAmrtfDef && Number.isFinite(Number(initAmrtfDef.scrollMode))
      ? Math.min(2, Math.max(0, Math.trunc(Number(initAmrtfDef.scrollMode))))
      : 1;

    this.state = {
      targetDisplay,
      outputMode: defaultOutputMode, // 'empty' | 'ppt' | 'video' | 'image' | 'audio' | 'amrtf' | 'black' | 'kv'
      isBlackScreen: false,
      keyVisualUrl: hasKeyVisual ? safeOpts.keyVisualUrl : null,
      pptPool: safePptPool,
      docPool: safeDocPool,
      videoPool: safeVideoPool,
      imagePool: safeImagePool,
      audioPool: safeAudioPool,
      textPool: safeTextPool,
      webCuePool: safeWebCuePool,
      amrtfCuePool: safeAmrtfCuePool,
      overlayCuePool: safeOverlayCuePool,
      libraryPool: safeLibraryPool,
      shotbox: safeShotbox,
      monitorMouse: createMonitorMouseState(safeOpts.monitorMouse),
      dskChannels: createInitialDskChannels(),
      pvwOverlays: [],
      pgmOverlays: [],
      amrtfDefaultStyle: initAmrtfDef ? { ...initAmrtfDef } : null,
      textDefaultStyle: initTextDef ? { ...initTextDef } : null,
      pgm: initialPgm,
      pvw: initialPvw,
      pvwVideo: null, // { id, type, fileName, title, url, currentTime, isPlaying, muted: true }
      pvwMedia: null, // 萬能媒體預覽：{ type: 'video'|'image'|'audio'|'amrtf'|'text'|'web', id, title, url, ... }
      activeVideo: null,
      activeMedia: null, // 萬能媒體 PGM 播出：{ type: 'video'|'image'|'audio'|'amrtf'|'text'|'web', id, title, url, ... }
      amrtf: {
        connected: true,
        screenConnected: false,
        activeCueId: null,
        seriesId: 'ggl',
        seriesLabel: '廣海明月',
        lessonNumber: '',
        lessonTitle: '大慈恩手抄稿 (AMRTF)',
        engineType: 'audio',
        isPlaying: false,
        currentTime: 0,
        currentTimeStr: '00:00',
        duration: 0,
        totalTimeStr: '00:00',
        playbackRate: initAmrtfDef && Number.isFinite(Number(initAmrtfDef.playbackRate)) ? Number(initAmrtfDef.playbackRate) : 1.0,
        theme: initAmrtfDef && ['dark', 'warm', 'light'].includes(initAmrtfDef.theme) ? initAmrtfDef.theme : 'dark',
        fontScale: initAmrtfDef && Number.isFinite(Number(initAmrtfDef.fontScale)) ? Number(initAmrtfDef.fontScale) : 1.0,
        scrollMode: initAmrtfScroll,
        scrollModeLabel: amrtfScrollLabels[initAmrtfScroll] || '持續',
        speechMode: initAmrtfDef && typeof initAmrtfDef.speechMode === 'boolean' ? initAmrtfDef.speechMode : true,
        showVideoFrame: initAmrtfDef && typeof initAmrtfDef.showVideoFrame === 'boolean' ? initAmrtfDef.showVideoFrame : false,
        currentSubtitle: '',
        deskUrl: safeOpts.amrtfDeskUrl || 'https://www.amrtf.org/zh-hant/',
        updatedAt: 0
      },
      webStage: {
        connected: false,
        visible: false,
        activeCueId: null,
        currentUrl: '',
        isPlaying: false,
        autoPlayOnCut: Boolean(safeOpts.webAutoPlayOnCut),
        zoom: 1.0,
        textSize: 'large', // 'small' | 'medium' | 'large'（預設「大」＋整頁 100%）
        lastError: '',
        updatedAt: 0
      },
      updatedAt: Date.now()
    };
  }

  // 跳轉編號：播放器只在編號改變時移動一次（以時間起算，伺服器重啟後也不會撞號）
  _markSeek() {
    this._lastSeekSeq = Math.max(Date.now(), (this._lastSeekSeq || 0) + 1);
    this.state.activeVideo.seekSeq = this._lastSeekSeq;
  }

  getState() {
    return JSON.parse(JSON.stringify(this.state));
  }

  _syncDerivedOverlays(nowMs = Date.now()) {
    const derived = deriveOverlaysFromDskChannels(this.state.dskChannels, nowMs);
    this.state.pgmOverlays = derived.pgmOverlays;
    this.state.pvwOverlays = derived.pvwOverlays;
  }

  findLibraryItem(libraryId, type = null) {
    if (!libraryId) return null;
    return (this.state.libraryPool || []).find(
      (it) => it && (it.id === libraryId || it.fileName === libraryId) && (!type || it.type === type)
    ) || null;
  }

  findDeck(deckId) {
    if (!deckId) return null;
    const found = this.state.pptPool.find(
      (d) => d.id === deckId || d.fileName === deckId
    );
    if (found) return found;
    const docFound = (this.state.docPool || []).find(
      (d) => d.id === deckId || d.fileName === deckId
    );
    if (docFound) return docFound;
    const lib = (this.state.libraryPool || []).find(
      (d) =>
        (d.type === 'ppt' || d.type === 'pdf' || d.type === 'word') &&
        (d.id === deckId || d.rawDeckId === deckId || d.fileName === deckId)
    );
    return lib || null;
  }

  findVideo(videoId) {
    if (!videoId) return null;
    const found = this.state.videoPool.find(
      (v) => v.id === videoId || v.fileName === videoId
    );
    if (found) return found;
    return this.findLibraryItem(videoId, 'video');
  }

  findImage(imageId) {
    if (!imageId) return null;
    const found = (this.state.imagePool || []).find(
      (img) => img.id === imageId || img.fileName === imageId
    );
    if (found) return found;
    return this.findLibraryItem(imageId, 'image');
  }

  findAudio(audioId) {
    if (!audioId) return null;
    const found = (this.state.audioPool || []).find(
      (a) => a.id === audioId || a.fileName === audioId
    );
    if (found) return found;
    return this.findLibraryItem(audioId, 'audio');
  }

  findText(textId) {
    if (!textId) return null;
    const found = (this.state.textPool || []).find(
      (t) => t.id === textId || t.fileName === textId
    );
    if (found) return found;
    const lib = this.findLibraryItem(textId, 'text');
    if (lib && lib.textDeck) {
      return { ...lib.textDeck, id: lib.id, title: lib.title || lib.textDeck.title };
    }
    return null;
  }

  findWebCue(cueId) {
    if (!cueId) return null;
    const found = (this.state.webCuePool || []).find(
      (c) => c.id === cueId || c.originalUrl === cueId
    );
    if (found) return found;
    const lib = this.findLibraryItem(cueId, 'web');
    if (lib) {
      return {
        ...(lib.cue || {}),
        id: lib.id,
        title: lib.title,
        sourceType: lib.sourceType || lib.cue?.sourceType || 'generic-web',
        originalUrl: lib.originalUrl || lib.cue?.originalUrl || lib.url,
        playableUrl: lib.playableUrl || lib.cue?.playableUrl || lib.url,
        meta: lib.meta || lib.cue?.meta || {}
      };
    }
    return null;
  }

  findAmrtfCue(cueId) {
    if (!cueId) return null;
    const found = (this.state.amrtfCuePool || []).find(
      (c) => c.id === cueId || c.url === cueId
    );
    if (found) return found;
    const lib = this.findLibraryItem(cueId, 'amrtf');
    if (lib) {
      return {
        ...(lib.cue || {}),
        id: lib.id,
        title: lib.title || lib.cue?.title
      };
    }
    return null;
  }

  findOverlayCue(cueId) {
    if (!cueId) return null;
    const found = (this.state.overlayCuePool || []).find((c) => c && c.id === cueId);
    if (found) return structuredClone(found);
    const lib = this.findLibraryItem(cueId, 'overlay');
    if (lib && lib.overlay) {
      return {
        ...structuredClone(lib.overlay),
        id: lib.id,
        sourceLibraryId: lib.id,
        title: lib.title || lib.overlay.title
      };
    }
    return null;
  }

  resolveOverlayPayload(safePayload = {}) {
    if (safePayload.overlay && typeof safePayload.overlay === 'object') {
      const ov = structuredClone(safePayload.overlay);
      if (safePayload.sourceLibraryId && !ov.sourceLibraryId) {
        ov.sourceLibraryId = safePayload.sourceLibraryId;
      }
      return ov;
    }
    const targetId = safePayload.libraryId || safePayload.cueId || safePayload.overlayId || safePayload.id;
    if (targetId) {
      const found = this.findOverlayCue(targetId);
      if (found) return found;
    }
    return null;
  }

  findMedia(mediaId, type = null) {
    if (!mediaId) return null;
    if (type === 'ppt' || type === 'pdf' || type === 'word' || type === 'doc' || !type) {
      const d = this.findDeck(mediaId);
      if (d) {
        const resolvedType = isDocType(d.type) ? d.type : 'ppt';
        if (!type || type === 'doc' || type === resolvedType) {
          return { ...d, mediaType: resolvedType };
        }
      }
    }
    if (type === 'video' || !type) {
      const v = this.findVideo(mediaId);
      if (v) return { ...v, mediaType: 'video' };
    }
    if (type === 'image' || !type) {
      const img = this.findImage(mediaId);
      if (img) return { ...img, mediaType: 'image' };
    }
    if (type === 'audio' || !type) {
      const a = this.findAudio(mediaId);
      if (a) return { ...a, mediaType: 'audio' };
    }
    if (type === 'text' || !type) {
      const tx = this.findText(mediaId);
      if (tx) return { ...tx, mediaType: 'text' };
    }
    if (type === 'web' || !type) {
      const wc = this.findWebCue(mediaId);
      if (wc) return { ...wc, mediaType: 'web' };
    }
    return null;
  }

  setStyleDefaults({ amrtfDefaultStyle, textDefaultStyle } = {}) {
    if (amrtfDefaultStyle !== undefined) {
      this.state.amrtfDefaultStyle = amrtfDefaultStyle ? { ...amrtfDefaultStyle } : null;
    }
    if (textDefaultStyle !== undefined) {
      this.state.textDefaultStyle = textDefaultStyle ? { ...textDefaultStyle } : null;
    }
    this.state.updatedAt = Date.now();
    return this.getState();
  }

  setPools(pools = {}) {
    const safePools = pools && typeof pools === 'object' ? pools : {};
    if (Array.isArray(safePools.pptPool)) {
      this.state.pptPool = clonePool(safePools.pptPool);
      if (this.state.pgm && this.state.pgm.deckId) {
        const pgmDeck = this.findDeck(this.state.pgm.deckId);
        if (pgmDeck) {
          this.state.pgm = buildSlotState(pgmDeck, this.state.pgm.currentSlide || 1, this.state.pgm.clickIndex || 0, this.state.pgm);
        }
      }
      if (this.state.pvw && this.state.pvw.deckId) {
        const pvwDeck = this.findDeck(this.state.pvw.deckId);
        if (pvwDeck) {
          this.state.pvw = buildSlotState(pvwDeck, this.state.pvw.currentSlide || 1, this.state.pvw.clickIndex || 0, this.state.pvw);
        }
      }
    }
    if (Array.isArray(safePools.docPool)) {
      this.state.docPool = clonePool(safePools.docPool);
      if (this.state.pgm && this.state.pgm.deckId) {
        const pgmDeck = this.findDeck(this.state.pgm.deckId);
        if (pgmDeck) {
          this.state.pgm = buildSlotState(pgmDeck, this.state.pgm.currentSlide || 1, this.state.pgm.clickIndex || 0, this.state.pgm);
        }
      }
      if (this.state.pvw && this.state.pvw.deckId) {
        const pvwDeck = this.findDeck(this.state.pvw.deckId);
        if (pvwDeck) {
          this.state.pvw = buildSlotState(pvwDeck, this.state.pvw.currentSlide || 1, this.state.pvw.clickIndex || 0, this.state.pvw);
        }
      }
    }
    if (Array.isArray(safePools.videoPool)) {
      this.state.videoPool = clonePool(safePools.videoPool);
    }
    if (Array.isArray(safePools.imagePool)) {
      this.state.imagePool = clonePool(safePools.imagePool);
    }
    if (Array.isArray(safePools.audioPool)) {
      this.state.audioPool = clonePool(safePools.audioPool);
    }
    if (Array.isArray(safePools.textPool)) {
      this.state.textPool = clonePool(safePools.textPool);
    }
    if (Array.isArray(safePools.webCuePool)) {
      this.state.webCuePool = clonePool(safePools.webCuePool);
      const validIds = new Set([
        ...this.state.webCuePool.map((c) => c.id),
        ...(this.state.libraryPool || []).filter((x) => x.type === 'web').map((x) => x.id)
      ]);
      // 若正在 PVW 的廣論網頁卡片已被刪除，立即清空 PVW
      if (this.state.pvwMedia && this.state.pvwMedia.type === 'web' && !validIds.has(this.state.pvwMedia.id)) {
        this.state.pvwMedia = null;
      }
      // 若正在 PGM 播出的廣論網頁卡片已被刪除，安全退回待機模式（PPT / KV / empty）
      if (this.state.activeMedia && this.state.activeMedia.type === 'web' && !validIds.has(this.state.activeMedia.id)) {
        this.state.activeMedia = null;
        this.state.activeVideo = null;
        if (this.state.outputMode === 'web') {
          if (this.state.isBlackScreen) {
            this.state.outputMode = 'black';
          } else if (this.state.pgm && this.state.pgm.deckId) {
            this.state.outputMode = resolveSlotOutputMode(this.state.pgm);
          } else if (this.state.keyVisualUrl) {
            this.state.outputMode = 'kv';
          } else {
            this.state.outputMode = 'empty';
          }
        }
      }
    }
    if (Array.isArray(safePools.amrtfCuePool)) {
      this.state.amrtfCuePool = clonePool(safePools.amrtfCuePool);
      const validAmrtfIds = new Set([
        ...this.state.amrtfCuePool.map((c) => c.id),
        ...(this.state.libraryPool || []).filter((x) => x.type === 'amrtf').map((x) => x.id)
      ]);
      if (
        this.state.pvwMedia &&
        this.state.pvwMedia.type === 'amrtf' &&
        this.state.pvwMedia.id !== 'amrtf-desk' &&
        !validAmrtfIds.has(this.state.pvwMedia.id)
      ) {
        this.state.pvwMedia = null;
      }
      if (
        this.state.activeMedia &&
        this.state.activeMedia.type === 'amrtf' &&
        this.state.activeMedia.id !== 'amrtf-desk' &&
        !validAmrtfIds.has(this.state.activeMedia.id)
      ) {
        this.state.activeMedia = null;
        this.state.activeVideo = null;
        if (this.state.outputMode === 'amrtf') {
          if (this.state.isBlackScreen) this.state.outputMode = 'black';
          else if (this.state.pgm && this.state.pgm.deckId) this.state.outputMode = resolveSlotOutputMode(this.state.pgm);
          else if (this.state.keyVisualUrl) this.state.outputMode = 'kv';
          else this.state.outputMode = 'empty';
        }
      }
    }
    if (Array.isArray(safePools.overlayCuePool)) {
      this.state.overlayCuePool = clonePool(safePools.overlayCuePool);
    }
    if (Array.isArray(safePools.libraryPool)) {
      this.state.libraryPool = clonePool(safePools.libraryPool);
      if (this.state.pgm && this.state.pgm.deckId) {
        const pgmDeck = this.findDeck(this.state.pgm.deckId);
        if (pgmDeck) {
          this.state.pgm = buildSlotState(pgmDeck, this.state.pgm.currentSlide || 1, this.state.pgm.clickIndex || 0, this.state.pgm);
        }
      }
      if (this.state.pvw && this.state.pvw.deckId) {
        const pvwDeck = this.findDeck(this.state.pvw.deckId);
        if (pvwDeck) {
          this.state.pvw = buildSlotState(pvwDeck, this.state.pvw.currentSlide || 1, this.state.pvw.clickIndex || 0, this.state.pvw);
        }
      }
    }
    if (safePools.shotbox && typeof safePools.shotbox === 'object') {
      this.state.shotbox = normalizeShotboxConfig(safePools.shotbox);
    }
    this.state.updatedAt = Date.now();
    return this.getState();
  }

  dispatch(action, payload = {}) {
    const safePayload = payload && typeof payload === 'object' ? payload : {};
    switch (action) {
      case DECK_ACTIONS.LOAD_PGM: {
        const deck = this.findDeck(safePayload.deckId);
        if (deck) {
          const prevPgm = { ...this.state.pgm };
          if (this.state.pvw.deckId === deck.id && prevPgm.deckId && prevPgm.deckId !== deck.id) {
            const prevPgmDeck = this.findDeck(prevPgm.deckId);
            this.state.pvw = prevPgmDeck
              ? buildSlotState(prevPgmDeck, prevPgm.currentSlide || 1, prevPgm.clickIndex || 0, prevPgm)
              : prevPgm;
          }
          this.state.pgm = buildSlotState(deck, toSafeInt(safePayload.slide, 1), 0);
          this.state.activeVideo = null;
          this.state.activeMedia = null;
          this.state.isBlackScreen = false;
          this.state.outputMode = resolveSlotOutputMode(this.state.pgm) || 'ppt';
        }
        break;
      }

      case DECK_ACTIONS.LOAD_PVW: {
        const deck = this.findDeck(safePayload.deckId);
        if (deck) {
          const prevPvw = { ...this.state.pvw };
          if (this.state.pgm.deckId === deck.id && prevPvw.deckId && prevPvw.deckId !== deck.id) {
            const prevPvwDeck = this.findDeck(prevPvw.deckId);
            this.state.pgm = prevPvwDeck
              ? buildSlotState(prevPvwDeck, prevPvw.currentSlide || 1, prevPvw.clickIndex || 0, prevPvw)
              : prevPvw;
          }
          this.state.pvw = buildSlotState(deck, toSafeInt(safePayload.slide, 1), 0);
          this.state.pvwVideo = null;
          this.state.pvwMedia = null;
        }
        break;
      }

      case DECK_ACTIONS.LOAD_PVW_VIDEO: {
        const video = this.findVideo(safePayload.videoId);
        if (video) {
          // 廣播級互斥鐵律：若該影片正在 PGM 播出中，禁止在 PVW 槽位重複啟動播放實體，防止雙重播放與時間爭搶！
          if (this.state.activeVideo && (this.state.activeVideo.id === video.id || this.state.activeVideo.fileName === video.fileName)) {
            console.log(`[DeckStateMachine] 互斥防禦：影片 ${video.fileName} 正在 PGM 播出中，拒絕送入 PVW 重複播放。`);
            break;
          }
          const seekTime = Number.isFinite(Number(safePayload.currentTime)) ? Math.max(0, Number(safePayload.currentTime)) : 0;
          const vObj = {
            id: video.id,
            type: 'video',
            fileName: video.fileName,
            title: video.title,
            url: video.url || `/videos/${encodeURIComponent(video.fileName)}`,
            currentTime: seekTime,
            isPlaying: !!safePayload.isPlaying,
            muted: true // 預覽槽強制靜音！
          };
          this.state.pvwVideo = vObj;
          this.state.pvwMedia = vObj;
        }
        break;
      }

      case DECK_ACTIONS.SEEK_PVW_VIDEO: {
        if (this.state.pvwVideo) {
          const seekTime = Number.isFinite(Number(safePayload.currentTime)) ? Math.max(0, Number(safePayload.currentTime)) : 0;
          this.state.pvwVideo.currentTime = seekTime;
          if (typeof safePayload.isPlaying === 'boolean') {
            this.state.pvwVideo.isPlaying = safePayload.isPlaying;
          }
          if (this.state.pvwMedia && this.state.pvwMedia.type === 'video') {
            this.state.pvwMedia.currentTime = seekTime;
            if (typeof safePayload.isPlaying === 'boolean') {
              this.state.pvwMedia.isPlaying = safePayload.isPlaying;
            }
          }
        }
        break;
      }

      case DECK_ACTIONS.CLEAR_PVW_VIDEO: {
        this.state.pvwVideo = null;
        if (this.state.pvwMedia && (this.state.pvwMedia.type === 'video' || this.state.pvwMedia.type === 'audio')) {
          this.state.pvwMedia = null;
        }
        break;
      }

      case DECK_ACTIONS.LOAD_MEDIA_PVW: {
        const { mediaId, type, currentTime = 0, isPlaying = false } = safePayload;
        if (type === 'amrtf' || mediaId === 'amrtf-desk') {
          const cue = this.findAmrtfCue(mediaId);
          const targetId = cue ? cue.id : 'amrtf-desk';
          if (this.state.outputMode === 'amrtf' && this.state.activeMedia && this.state.activeMedia.id === targetId) {
            break;
          }
          const amrtf = this.state.amrtf || {};
          this.state.pvwMedia = cue
            ? {
              id: cue.id,
              type: 'amrtf',
              fileName: cue.id,
              seriesId: cue.seriesId,
              seriesLabel: cue.seriesLabel,
              lessonInput: cue.lessonInput,
              engineType: cue.engineType || 'audio',
              title: cue.title,
              url: cue.url
            }
            : {
              id: 'amrtf-desk',
              type: 'amrtf',
              fileName: 'amrtf-desk',
              title: amrtf.lessonNumber ? `大慈恩手抄稿 · 第 ${amrtf.lessonNumber} 講` : '大慈恩手抄稿 (AMRTF)',
              url: amrtf.deskUrl || 'https://www.amrtf.org/zh-hant/'
            };
          this.state.pvwVideo = null;
          this.state.pvw = buildSlotState(null);
          break;
        }
        const media = this.findMedia(mediaId, type);
        if (media) {
          if (media.mediaType === 'ppt' || isDocType(media.mediaType)) {
            this.state.pvw = buildSlotState(media, 1, 0);
            this.state.pvwVideo = null;
            this.state.pvwMedia = null;
          } else if (media.mediaType === 'text') {
            const normalizedText = normalizeTextDeckPayload({
              ...media,
              isPlaying: false,
              audioCurrentTime: 0
            });
            this.state.pvwMedia = normalizedText;
            this.state.pvwVideo = null;
            this.state.pvw = buildSlotState(null);
          } else if (media.mediaType === 'web') {
            if (this.state.outputMode === 'web' && this.state.activeMedia && this.state.activeMedia.id === media.id) {
              break;
            }
            this.state.pvwMedia = {
              id: media.id,
              type: 'web',
              fileName: media.id,
              title: media.title,
              sourceType: media.sourceType || 'generic-web',
              originalUrl: media.originalUrl,
              playableUrl: media.playableUrl || media.originalUrl,
              url: media.playableUrl || media.originalUrl,
              meta: media.meta ? { ...media.meta } : {}
            };
            this.state.pvwVideo = null;
            this.state.pvw = buildSlotState(null);
          } else {
            // 廣播級互斥鐵律：若該素材正在 PGM 播出中，禁止在 PVW 槽位重複啟動播放實體，防止雙重播放與時間爭搶！
            const isPgmPlaying = (this.state.activeVideo && (this.state.activeVideo.id === media.id || this.state.activeVideo.fileName === media.fileName)) ||
              (this.state.activeMedia && (this.state.activeMedia.id === media.id || this.state.activeMedia.fileName === media.fileName));
            if (isPgmPlaying) {
              console.log(`[DeckStateMachine] 互斥防禦：素材 ${media.fileName || media.id} 正在 PGM 播出中，拒絕送入 PVW 重複播放。`);
              break;
            }
            const safeCurrentTime = Number.isFinite(Number(currentTime)) && Number(currentTime) >= 0 ? Number(currentTime) : 0;
            const mediaObj = {
              id: media.id,
              type: media.mediaType,
              fileName: media.fileName,
              title: media.title,
              url: media.url,
              currentTime: safeCurrentTime,
              isPlaying: Boolean(isPlaying),
              muted: true // 預覽槽影音一律 100% 靜音！
            };
            this.state.pvwMedia = mediaObj;
            if (media.mediaType === 'video') {
              this.state.pvwVideo = mediaObj;
            } else {
              this.state.pvwVideo = null;
            }
          }
        }
        break;
      }

      case DECK_ACTIONS.PLAY_MEDIA_PGM: {
        const { mediaId, type, startTime = 0 } = safePayload;
        if (type === 'amrtf' || mediaId === 'amrtf-desk') {
          const cue = this.findAmrtfCue(mediaId);
          const targetId = cue ? cue.id : 'amrtf-desk';
          if (this.state.pvwMedia && this.state.pvwMedia.type === 'amrtf' && this.state.pvwMedia.id === targetId) {
            this.state.pvwMedia = null;
          }
          const amrtf = this.state.amrtf || {};
          this.state.activeVideo = null;
          this.state.activeMedia = cue
            ? {
              id: cue.id,
              type: 'amrtf',
              fileName: cue.id,
              seriesId: cue.seriesId,
              seriesLabel: cue.seriesLabel,
              lessonInput: cue.lessonInput,
              engineType: cue.engineType || 'audio',
              title: cue.title,
              url: cue.url
            }
            : {
              id: 'amrtf-desk',
              type: 'amrtf',
              fileName: 'amrtf-desk',
              title: amrtf.lessonNumber ? `大慈恩手抄稿 · 第 ${amrtf.lessonNumber} 講` : '大慈恩手抄稿 (AMRTF)',
              url: amrtf.deskUrl || 'https://www.amrtf.org/zh-hant/'
            };
          this.state.isBlackScreen = false;
          this.state.outputMode = 'amrtf';
          break;
        }
        const media = this.findMedia(mediaId, type);
        if (media) {
          // 廣播級互斥鐵律：若該素材原先正在 PVW 預覽，登上 PGM 後自動清空 PVW！
          if (this.state.pvwVideo && (this.state.pvwVideo.id === media.id || this.state.pvwVideo.fileName === media.fileName)) {
            this.state.pvwVideo = null;
          }
          if (this.state.pvwMedia && (this.state.pvwMedia.id === media.id || this.state.pvwMedia.fileName === media.fileName)) {
            this.state.pvwMedia = null;
          }

          if (media.mediaType === 'ppt' || isDocType(media.mediaType)) {
            this.state.pgm = buildSlotState(media, 1, 0);
            this.state.activeVideo = null;
            this.state.activeMedia = null;
            this.state.isBlackScreen = false;
            this.state.outputMode = resolveSlotOutputMode(this.state.pgm) || 'ppt';
          } else if (media.mediaType === 'video') {
            const sTime = Number.isFinite(Number(startTime)) ? Math.max(0, Number(startTime)) : 0;
            const vObj = {
              id: media.id,
              type: 'video',
              fileName: media.fileName,
              title: media.title,
              url: media.url || `/videos/${encodeURIComponent(media.fileName)}`,
              startTime: sTime,
              startedAt: Date.now(),
              muted: false // PGM 播出解鎖聲音
            };
            this.state.activeVideo = vObj;
            this.state.activeMedia = vObj;
            this.state.isBlackScreen = false;
            this.state.outputMode = 'video';
          } else if (media.mediaType === 'image') {
            const imgObj = {
              id: media.id,
              type: 'image',
              fileName: media.fileName,
              title: media.title,
              url: media.url || `/images/${encodeURIComponent(media.fileName)}`
            };
            this.state.activeVideo = null;
            this.state.activeMedia = imgObj;
            this.state.isBlackScreen = false;
            this.state.outputMode = 'image';
          } else if (media.mediaType === 'audio') {
            const sTime = Number.isFinite(Number(startTime)) ? Math.max(0, Number(startTime)) : 0;
            const aObj = {
              id: media.id,
              type: 'audio',
              fileName: media.fileName,
              title: media.title,
              url: media.url || `/audios/${encodeURIComponent(media.fileName)}`,
              startTime: sTime,
              startedAt: Date.now(),
              muted: false // PGM 播出解鎖聲音
            };
            this.state.activeVideo = null;
            this.state.activeMedia = aObj;
            this.state.isBlackScreen = false;
            this.state.outputMode = 'audio';
          } else if (media.mediaType === 'text') {
            // 長官鐵律：文字卡上 PGM 時，若有音檔一律就緒待命 (isPlaying: false)，等導播按播放鍵才播
            const normalizedText = normalizeTextDeckPayload({
              ...media,
              isPlaying: false,
              audioCurrentTime: 0
            });
            this.state.activeVideo = null;
            this.state.activeMedia = normalizedText;
            this.state.isBlackScreen = false;
            this.state.outputMode = 'text';
          } else if (media.mediaType === 'web') {
            this.state.activeVideo = null;
            this.state.activeMedia = {
              id: media.id,
              type: 'web',
              fileName: media.id,
              title: media.title,
              sourceType: media.sourceType || 'generic-web',
              originalUrl: media.originalUrl,
              playableUrl: media.playableUrl || media.originalUrl,
              url: media.playableUrl || media.originalUrl,
              meta: media.meta ? { ...media.meta } : {}
            };
            this.state.isBlackScreen = false;
            this.state.outputMode = 'web';
          }
        }
        break;
      }

      case DECK_ACTIONS.STOP_MEDIA: {
        this.state.activeVideo = null;
        this.state.activeMedia = null;
        if (this.state.isBlackScreen) {
          this.state.outputMode = 'black';
        } else if (this.state.pgm && this.state.pgm.deckId) {
          this.state.outputMode = resolveSlotOutputMode(this.state.pgm);
        } else if (this.state.keyVisualUrl) {
          this.state.outputMode = 'kv';
        } else {
          this.state.outputMode = 'empty';
        }
        break;
      }

      case DECK_ACTIONS.TOGGLE_PGM_VIDEO: {
        if (this.state.activeVideo) {
          const isPaused = !this.state.activeVideo.isPaused;
          this.state.activeVideo.isPaused = isPaused;
          if (Number.isFinite(Number(safePayload.currentTime))) {
            this.state.activeVideo.currentTime = Number(safePayload.currentTime);
            this._markSeek();
          }
          if (this.state.activeMedia) {
            this.state.activeMedia.isPaused = isPaused;
          }
        }
        break;
      }

      case DECK_ACTIONS.SEEK_PGM_VIDEO: {
        if (this.state.activeVideo) {
          const targetTime = Number.isFinite(Number(safePayload.currentTime)) ? Math.max(0, Number(safePayload.currentTime)) : 0;
          this.state.activeVideo.currentTime = targetTime;
          this._markSeek();
          if (safePayload.isPaused !== undefined) {
            this.state.activeVideo.isPaused = Boolean(safePayload.isPaused);
          }
          if (this.state.activeMedia) {
            this.state.activeMedia.currentTime = targetTime;
            if (safePayload.isPaused !== undefined) {
              this.state.activeMedia.isPaused = Boolean(safePayload.isPaused);
            }
          }
        }
        break;
      }

      case DECK_ACTIONS.CUT_SWAP: {
        // 保存當前 PGM 與 PVW 的完整原始狀態快照 (廣播級真正雙向無縫互換 SWAP)
        const oldPgm = { ...this.state.pgm };
        const oldPvw = { ...this.state.pvw };
        const oldActiveVideo = this.state.activeVideo ? { ...this.state.activeVideo } : null;
        const oldActiveMedia = this.state.activeMedia ? { ...this.state.activeMedia } : null;
        const oldPvwVideo = this.state.pvwVideo ? { ...this.state.pvwVideo } : null;
        const oldPvwMedia = this.state.pvwMedia ? { ...this.state.pvwMedia } : null;
        const oldOutputMode = this.state.outputMode;

        // 1. 決定新的 PGM（由原 PVW 內容推上主畫面）
        if (oldPvwMedia || oldPvwVideo) {
          const m = oldPvwMedia || oldPvwVideo;
          this.state.pgm = buildSlotState(null);
          if (m.type === 'video' || (!m.type && oldPvwVideo)) {
            const v = oldPvwVideo || m;
            const startTime = Number.isFinite(v.currentTime) ? Math.max(0, v.currentTime) : 0;
            const newActiveVideo = {
              id: v.id,
              type: 'video',
              fileName: v.fileName,
              title: v.title,
              url: v.url,
              startTime,
              startedAt: Date.now(),
              muted: false // 登台解鎖聲音！
            };
            this.state.activeVideo = newActiveVideo;
            this.state.activeMedia = newActiveVideo;
            this.state.outputMode = 'video';
          } else if (m.type === 'image') {
            this.state.activeMedia = {
              id: m.id,
              type: 'image',
              fileName: m.fileName,
              title: m.title,
              url: m.url
            };
            this.state.activeVideo = null;
            this.state.outputMode = 'image';
          } else if (m.type === 'audio') {
            const startTime = Number.isFinite(m.currentTime) ? Math.max(0, m.currentTime) : 0;
            const newActiveAudio = {
              id: m.id,
              type: 'audio',
              fileName: m.fileName,
              title: m.title,
              url: m.url,
              startTime,
              startedAt: Date.now(),
              muted: false
            };
            this.state.activeMedia = newActiveAudio;
            this.state.activeVideo = null;
            this.state.outputMode = 'audio';
          } else if (m.type === 'amrtf') {
            const amrtf = this.state.amrtf || {};
            this.state.activeMedia = {
              id: m.id || 'amrtf-desk',
              type: 'amrtf',
              fileName: m.fileName || m.id || 'amrtf-desk',
              seriesId: m.seriesId || amrtf.seriesId || 'ggl',
              seriesLabel: m.seriesLabel || amrtf.seriesLabel || '廣海明月',
              lessonInput: m.lessonInput || '',
              engineType: m.engineType || 'audio',
              title: m.title || (amrtf.lessonNumber ? `大慈恩手抄稿 · 第 ${amrtf.lessonNumber} 講` : '大慈恩手抄稿 (AMRTF)'),
              url: m.url || amrtf.deskUrl || 'https://www.amrtf.org/zh-hant/'
            };
            this.state.activeVideo = null;
            this.state.outputMode = 'amrtf';
          } else if (m.type === 'text') {
            // 長官鐵律：文字卡 CUT 上 PGM 時，若有音檔一律就緒待命 (isPlaying: false)
            this.state.activeMedia = normalizeTextDeckPayload({
              ...m,
              isPlaying: false,
              audioCurrentTime: 0
            });
            this.state.activeVideo = null;
            this.state.outputMode = 'text';
          } else if (m.type === 'web') {
            this.state.activeMedia = {
              id: m.id,
              type: 'web',
              fileName: m.fileName || m.id,
              title: m.title,
              sourceType: m.sourceType || 'generic-web',
              originalUrl: m.originalUrl || m.url,
              playableUrl: m.playableUrl || m.url,
              url: m.playableUrl || m.url,
              meta: m.meta ? { ...m.meta } : {}
            };
            this.state.activeVideo = null;
            this.state.outputMode = 'web';
          }
        } else if (oldPvw.deckId) {
          // 原 PVW 是 PPT 或 PDF/Word 文件（文件須完整保留 viewMode / zoom / pan 構圖推上大螢幕！）
          const pgmDeck = this.findDeck(oldPvw.deckId);
          this.state.pgm = pgmDeck
            ? buildSlotState(pgmDeck, oldPvw.currentSlide || 1, oldPvw.clickIndex || 0, oldPvw)
            : { ...oldPvw };
          if (oldPvw.macroActive) this.state.pgm.macroActive = true;
          this.state.activeVideo = null;
          this.state.activeMedia = null;
          this.state.outputMode = resolveSlotOutputMode(this.state.pgm) || 'ppt';
        } else {
          // 原 PVW 是空槽
          this.state.pgm = buildSlotState(null);
          this.state.activeVideo = null;
          this.state.activeMedia = null;
          this.state.outputMode = this.state.keyVisualUrl ? 'kv' : 'empty';
        }

        // 2. 決定新的 PVW（由原 PGM 內容退回預覽槽待命，絕不丟失影片！）
        if (oldOutputMode === 'video' && oldActiveVideo) {
          // 原 PGM 是影片：退回 PVW 槽位停格待命！
          const pgmCurTime = Number.isFinite(Number(safePayload.pgmCurrentTime))
            ? Math.max(0, Number(safePayload.pgmCurrentTime))
            : (Number.isFinite(Number(oldActiveVideo.currentTime)) ? Number(oldActiveVideo.currentTime) : 0);

          const newPvwVideo = {
            id: oldActiveVideo.id,
            type: 'video',
            fileName: oldActiveVideo.fileName,
            title: oldActiveVideo.title,
            url: oldActiveVideo.url,
            currentTime: pgmCurTime,
            isPlaying: false, // 退回預覽一律靜音停格待命
            muted: true
          };
          this.state.pvwVideo = newPvwVideo;
          this.state.pvwMedia = newPvwVideo;
          this.state.pvw = buildSlotState(null);
        } else if (oldOutputMode === 'image' && oldActiveMedia) {
          // 原 PGM 是圖片：退回 PVW
          this.state.pvwMedia = {
            id: oldActiveMedia.id,
            type: 'image',
            fileName: oldActiveMedia.fileName,
            title: oldActiveMedia.title,
            url: oldActiveMedia.url
          };
          this.state.pvwVideo = null;
          this.state.pvw = buildSlotState(null);
        } else if (oldOutputMode === 'audio' && oldActiveMedia) {
          // 原 PGM 是音訊：退回 PVW
          const pgmCurTime = Number.isFinite(Number(safePayload.pgmCurrentTime))
            ? Math.max(0, Number(safePayload.pgmCurrentTime))
            : (Number.isFinite(Number(oldActiveMedia.currentTime)) ? Number(oldActiveMedia.currentTime) : 0);

          const newPvwAudio = {
            id: oldActiveMedia.id,
            type: 'audio',
            fileName: oldActiveMedia.fileName,
            title: oldActiveMedia.title,
            url: oldActiveMedia.url,
            currentTime: pgmCurTime,
            isPlaying: false,
            muted: true
          };
          this.state.pvwMedia = newPvwAudio;
          this.state.pvwVideo = null;
          this.state.pvw = buildSlotState(null);
        } else if (oldOutputMode === 'amrtf' && oldActiveMedia) {
          // 原 PGM 是大慈恩手抄稿：退回 PVW 待命（同時由 server.mjs 聲音互鎖自動暫停手抄稿音訊）
          const amrtf = this.state.amrtf || {};
          this.state.pvwMedia = {
            id: oldActiveMedia.id || 'amrtf-desk',
            type: 'amrtf',
            fileName: oldActiveMedia.fileName || oldActiveMedia.id || 'amrtf-desk',
            seriesId: oldActiveMedia.seriesId || amrtf.seriesId || 'ggl',
            seriesLabel: oldActiveMedia.seriesLabel || amrtf.seriesLabel || '廣海明月',
            lessonInput: oldActiveMedia.lessonInput || '',
            engineType: oldActiveMedia.engineType || 'audio',
            title: oldActiveMedia.title || (amrtf.lessonNumber ? `大慈恩手抄稿 · 第 ${amrtf.lessonNumber} 講` : '大慈恩手抄稿 (AMRTF)'),
            url: oldActiveMedia.url || amrtf.deskUrl || 'https://www.amrtf.org/zh-hant/'
          };
          this.state.pvwVideo = null;
          this.state.pvw = buildSlotState(null);
        } else if (oldOutputMode === 'text' && oldActiveMedia) {
          // 原 PGM 是文字速投卡：退回 PVW 待命（強制停止播放音檔）
          this.state.pvwMedia = normalizeTextDeckPayload({
            ...oldActiveMedia,
            isPlaying: false
          });
          this.state.pvwVideo = null;
          this.state.pvw = buildSlotState(null);
        } else if (oldOutputMode === 'web' && oldActiveMedia) {
          // 原 PGM 是廣論網頁舞台：退回 PVW 待命（同時由 server.mjs 聲音互鎖自動暫停無邊框視窗媒體）
          this.state.pvwMedia = {
            id: oldActiveMedia.id,
            type: 'web',
            fileName: oldActiveMedia.fileName || oldActiveMedia.id,
            title: oldActiveMedia.title,
            sourceType: oldActiveMedia.sourceType || 'generic-web',
            originalUrl: oldActiveMedia.originalUrl || oldActiveMedia.url,
            playableUrl: oldActiveMedia.playableUrl || oldActiveMedia.url,
            url: oldActiveMedia.playableUrl || oldActiveMedia.url,
            meta: oldActiveMedia.meta ? { ...oldActiveMedia.meta } : {}
          };
          this.state.pvwVideo = null;
          this.state.pvw = buildSlotState(null);
        } else if (oldPgm.deckId) {
          // 原 PGM 是 PPT 或 PDF/Word 文件：退回 PVW
          const pvwDeck = this.findDeck(oldPgm.deckId);
          if (pvwDeck) {
            this.state.pvw = buildSlotState(pvwDeck, oldPgm.currentSlide || 1, oldPgm.clickIndex || 0, oldPgm);
          } else {
            this.state.pvw = { ...oldPgm };
          }
          if (oldPgm.macroActive) this.state.pvw.macroActive = true;
          this.state.pvwVideo = null;
          this.state.pvwMedia = null;
        } else {
          // 原 PGM 是空槽或 KV：PVW 變空槽
          this.state.pvw = buildSlotState(null);
          this.state.pvwVideo = null;
          this.state.pvwMedia = null;
        }

        this.state.isBlackScreen = false;
        this.state.monitorMouse = autoRelockPgmMouse(this.state.monitorMouse);
        const cutNow = Number.isFinite(Number(safePayload.nowMs)) ? Number(safePayload.nowMs) : Date.now();
        this.state.dskChannels = applyCutToDskChannels(this.state.dskChannels, cutNow);
        this._syncDerivedOverlays(cutNow);
        break;
      }

      case DECK_ACTIONS.PGM_NEXT: {
        if (this.state.outputMode === 'text' && this.state.activeMedia?.type === 'text') {
          this.state.activeMedia = stepTextMedia(this.state.activeMedia, 1);
          this.state.isBlackScreen = false;
          break;
        }
        const deck = this.findDeck(this.state.pgm.deckId);
        this.state.pgm = stepSlotNext(this.state.pgm, deck);
        this.state.isBlackScreen = false;
        if (!this.state.activeVideo && !this.state.activeMedia) {
          this.state.outputMode = resolveSlotOutputMode(this.state.pgm) || 'ppt';
        }
        break;
      }

      case DECK_ACTIONS.PGM_PREV: {
        if (this.state.outputMode === 'text' && this.state.activeMedia?.type === 'text') {
          this.state.activeMedia = stepTextMedia(this.state.activeMedia, -1);
          this.state.isBlackScreen = false;
          break;
        }
        const deck = this.findDeck(this.state.pgm.deckId);
        this.state.pgm = stepSlotPrev(this.state.pgm, deck);
        this.state.isBlackScreen = false;
        if (!this.state.activeVideo && !this.state.activeMedia) {
          this.state.outputMode = resolveSlotOutputMode(this.state.pgm) || 'ppt';
        }
        break;
      }

      case DECK_ACTIONS.PGM_GOTO: {
        if (this.state.outputMode === 'text' && this.state.activeMedia?.type === 'text') {
          const patch = {};
          if (safePayload.page !== undefined) patch.currentPage = toSafeInt(safePayload.page, 0);
          if (safePayload.sentence !== undefined) {
            const layout = paginateTextDeck(this.state.activeMedia);
            const sIdx = Math.min(Math.max(0, toSafeInt(safePayload.sentence, 0)), Math.max(0, layout.sentences.length - 1));
            patch.currentSentence = sIdx;
            patch.currentPage = layout.sentenceToPage[sIdx] ?? 0;
          }
          this.state.activeMedia = normalizeTextDeckPayload({ ...this.state.activeMedia, ...patch });
          this.state.isBlackScreen = false;
          break;
        }
        const deck = this.findDeck(this.state.pgm.deckId);
        if (deck) {
          const keepDocMode = isDocType(deck.type) ? { viewMode: this.state.pgm.viewMode, zoom: 1, panX: 0, panY: 0 } : null;
          this.state.pgm = buildSlotState(deck, toSafeInt(safePayload.slide, 1), 0, keepDocMode);
          this.state.isBlackScreen = false;
          if (!this.state.activeVideo && !this.state.activeMedia) {
            this.state.outputMode = resolveSlotOutputMode(this.state.pgm) || 'ppt';
          }
        }
        break;
      }

      case DECK_ACTIONS.PVW_NEXT: {
        if (this.state.pvwMedia?.type === 'text') {
          this.state.pvwMedia = stepTextMedia(this.state.pvwMedia, 1);
          break;
        }
        const deck = this.findDeck(this.state.pvw.deckId);
        this.state.pvw = stepSlotNext(this.state.pvw, deck);
        break;
      }

      case DECK_ACTIONS.PVW_PREV: {
        if (this.state.pvwMedia?.type === 'text') {
          this.state.pvwMedia = stepTextMedia(this.state.pvwMedia, -1);
          break;
        }
        const deck = this.findDeck(this.state.pvw.deckId);
        this.state.pvw = stepSlotPrev(this.state.pvw, deck);
        break;
      }

      case DECK_ACTIONS.PVW_GOTO: {
        if (this.state.pvwMedia?.type === 'text') {
          const patch = {};
          if (safePayload.page !== undefined) patch.currentPage = toSafeInt(safePayload.page, 0);
          if (safePayload.sentence !== undefined) {
            const layout = paginateTextDeck(this.state.pvwMedia);
            const sIdx = Math.min(Math.max(0, toSafeInt(safePayload.sentence, 0)), Math.max(0, layout.sentences.length - 1));
            patch.currentSentence = sIdx;
            patch.currentPage = layout.sentenceToPage[sIdx] ?? 0;
          }
          this.state.pvwMedia = normalizeTextDeckPayload({ ...this.state.pvwMedia, ...patch });
          break;
        }
        const deck = this.findDeck(this.state.pvw.deckId);
        if (deck) {
          const keepDocMode = isDocType(deck.type) ? { viewMode: this.state.pvw.viewMode, zoom: 1, panX: 0, panY: 0 } : null;
          this.state.pvw = buildSlotState(deck, toSafeInt(safePayload.slide, 1), 0, keepDocMode);
        }
        break;
      }

      case DECK_ACTIONS.TOGGLE_BLACK: {
        const nextBlack = typeof safePayload.force === 'boolean' ? safePayload.force : !this.state.isBlackScreen;
        this.state.isBlackScreen = nextBlack;
        if (nextBlack) {
          this.state.outputMode = 'black';
        } else {
          if (this.state.activeVideo) this.state.outputMode = 'video';
          else if (this.state.activeMedia) this.state.outputMode = this.state.activeMedia.type || 'video';
          else if (this.state.pgm && this.state.pgm.deckId) this.state.outputMode = resolveSlotOutputMode(this.state.pgm);
          else if (this.state.keyVisualUrl) this.state.outputMode = 'kv';
          else this.state.outputMode = 'empty';
        }
        break;
      }

      case DECK_ACTIONS.PLAY_VIDEO: {
        const video = this.findVideo(safePayload.videoId);
        if (video) {
          // 廣播級互斥鐵律：若該影片原先正在 PVW 預覽，登上 PGM 後自動清空 PVW！
          if (this.state.pvwVideo && (this.state.pvwVideo.id === video.id || this.state.pvwVideo.fileName === video.fileName)) {
            this.state.pvwVideo = null;
          }
          if (this.state.pvwMedia && (this.state.pvwMedia.id === video.id || this.state.pvwMedia.fileName === video.fileName)) {
            this.state.pvwMedia = null;
          }

          const startTime = Number.isFinite(Number(safePayload.startTime)) ? Math.max(0, Number(safePayload.startTime)) : 0;
          const vObj = {
            id: video.id,
            type: 'video',
            fileName: video.fileName,
            title: video.title,
            url: video.url || `/videos/${encodeURIComponent(video.fileName)}`,
            startTime,
            startedAt: Date.now(),
            muted: false
          };
          this.state.activeVideo = vObj;
          this.state.activeMedia = vObj;
          this.state.isBlackScreen = false;
          this.state.outputMode = 'video';
        }
        break;
      }

      case DECK_ACTIONS.STOP_VIDEO:
      case DECK_ACTIONS.VIDEO_ENDED: {
        // 防重複觸發與競態：結束訊號帶 url 時，僅當它仍是當前播出媒體才生效
        // (PGM 預覽與 /stage 會各送一次；舊片收尾訊號不得清掉剛切入的新片)
        if (typeof safePayload.url === 'string' && safePayload.url) {
          const curUrl = this.state.activeVideo?.url ?? this.state.activeMedia?.url ?? null;
          if (curUrl !== safePayload.url) break;
        }
        this.state.activeVideo = null;
        this.state.activeMedia = null;
        if (this.state.isBlackScreen) {
          this.state.outputMode = 'black';
        } else if (this.state.pgm && this.state.pgm.deckId) {
          this.state.outputMode = resolveSlotOutputMode(this.state.pgm);
        } else if (this.state.keyVisualUrl) {
          this.state.outputMode = 'kv';
        } else {
          this.state.outputMode = 'empty';
        }
        break;
      }

      case DECK_ACTIONS.SET_KEY_VISUAL: {
        const url = typeof safePayload.url === 'string' && safePayload.url.trim() ? safePayload.url.trim() : null;
        this.state.keyVisualUrl = url;
        break;
      }

      case DECK_ACTIONS.CLEAR_KEY_VISUAL: {
        this.state.keyVisualUrl = null;
        if (this.state.outputMode === 'kv') {
          if (this.state.activeVideo) this.state.outputMode = 'video';
          else if (this.state.activeMedia) this.state.outputMode = this.state.activeMedia.type || 'video';
          else if (this.state.isBlackScreen) this.state.outputMode = 'black';
          else if (this.state.pgm && this.state.pgm.deckId) this.state.outputMode = resolveSlotOutputMode(this.state.pgm);
          else this.state.outputMode = 'empty';
        }
        break;
      }

      case DECK_ACTIONS.TOGGLE_KV_MODE: {
        if (this.state.outputMode === 'kv') {
          if (this.state.activeVideo) this.state.outputMode = 'video';
          else if (this.state.activeMedia) this.state.outputMode = this.state.activeMedia.type || 'video';
          else if (this.state.isBlackScreen) this.state.outputMode = 'black';
          else if (this.state.pgm && this.state.pgm.deckId) this.state.outputMode = resolveSlotOutputMode(this.state.pgm);
          else this.state.outputMode = 'empty';
        } else {
          this.state.outputMode = 'kv';
          this.state.isBlackScreen = false;
        }
        break;
      }

      case DECK_ACTIONS.SYNC_PPT_RUNTIME: {
        // 由底層 PowerPoint COM 引擎回報真實頁碼、動畫步數與即時 PrintWindow 畫面
        const { slot = 'pgm', deckId, currentSlide, totalSlides, clickIndex, clickCount, livePreviewUrl, hwnd, topCenterHwnd, rect, macroActive } = safePayload;
        const targetKey = slot === 'pvw' ? 'pvw' : 'pgm';
        const curSlot = this.state[targetKey];
        if (!curSlot || curSlot.type === 'empty' || !curSlot.deckId) {
          break;
        }
        if (deckId && curSlot.deckId !== deckId) {
          break;
        }
        const deck = this.findDeck(deckId || curSlot.deckId);
        if (deck) {
          const fallbackSlide = (this.state[targetKey] && this.state[targetKey].currentSlide) || 1;
          const fallbackClick = (this.state[targetKey] && this.state[targetKey].clickIndex) || 0;
          const updated = buildSlotState(
            deck,
            toSafeInt(currentSlide, fallbackSlide),
            toSafeInt(clickIndex, fallbackClick)
          );
          const safeTotal = toSafeInt(totalSlides, -1);
          const safeClicks = toSafeInt(clickCount, -1);
          const isMacro = macroActive !== undefined
            ? Boolean(macroActive)
            : Boolean(this.state[targetKey]?.macroActive);
          if (safeTotal > 0) updated.totalSlides = safeTotal;
          if (safeClicks >= 0) updated.clickCount = safeClicks;
          if (isMacro) updated.macroActive = true;
          if (livePreviewUrl && (this.state.outputMode === 'ppt' || isMacro)) {
            updated.previewUrl = livePreviewUrl;
          }
          if (hwnd !== undefined) updated.hwnd = hwnd;
          if (topCenterHwnd !== undefined) updated.topCenterHwnd = topCenterHwnd;
          if (rect && typeof rect === 'object') {
            updated.rect = {
              x: toSafeInt(rect.x, 0),
              y: toSafeInt(rect.y, 0),
              width: toSafeInt(rect.width, 0),
              height: toSafeInt(rect.height, 0)
            };
          }
          this.state[targetKey] = updated;
        }
        break;
      }

      case DECK_ACTIONS.SYNC_AMRTF_STATE: {
        const prev = this.state.amrtf || {};
        this.state.amrtf = {
          ...prev,
          ...safePayload,
          updatedAt: Date.now()
        };
        const dynamicTitle = this.state.amrtf.lessonNumber
          ? `大慈恩手抄稿 · 第 ${this.state.amrtf.lessonNumber} 講`
          : '大慈恩手抄稿 (AMRTF)';
        if (this.state.activeMedia && this.state.activeMedia.type === 'amrtf' && this.state.activeMedia.id === 'amrtf-desk') {
          this.state.activeMedia.title = dynamicTitle;
        }
        if (this.state.pvwMedia && this.state.pvwMedia.type === 'amrtf' && this.state.pvwMedia.id === 'amrtf-desk') {
          this.state.pvwMedia.title = dynamicTitle;
        }
        break;
      }

      case DECK_ACTIONS.LOAD_AMRTF_PVW: {
        const cue = safePayload.cue && typeof safePayload.cue === 'object'
          ? safePayload.cue
          : this.findAmrtfCue(safePayload.cueId || safePayload.mediaId);
        const targetId = cue ? cue.id : 'amrtf-desk';
        if (this.state.outputMode === 'amrtf' && this.state.activeMedia && this.state.activeMedia.id === targetId) {
          break;
        }
        const amrtf = this.state.amrtf || {};
        this.state.pvwMedia = cue
          ? {
            id: cue.id,
            type: 'amrtf',
            fileName: cue.id,
            seriesId: cue.seriesId,
            seriesLabel: cue.seriesLabel,
            lessonInput: cue.lessonInput,
            engineType: cue.engineType || 'audio',
            title: cue.title,
            url: cue.url
          }
          : {
            id: 'amrtf-desk',
            type: 'amrtf',
            fileName: 'amrtf-desk',
            title: amrtf.lessonNumber ? `大慈恩手抄稿 · 第 ${amrtf.lessonNumber} 講` : '大慈恩手抄稿 (AMRTF)',
            url: amrtf.deskUrl || 'https://www.amrtf.org/zh-hant/'
          };
        this.state.pvwVideo = null;
        this.state.pvw = buildSlotState(null);
        break;
      }

      case DECK_ACTIONS.PLAY_AMRTF_PGM: {
        const cue = safePayload.cue && typeof safePayload.cue === 'object'
          ? safePayload.cue
          : this.findAmrtfCue(safePayload.cueId || safePayload.mediaId);
        const targetId = cue ? cue.id : 'amrtf-desk';
        if (this.state.pvwMedia && this.state.pvwMedia.type === 'amrtf' && this.state.pvwMedia.id === targetId) {
          this.state.pvwMedia = null;
        }
        const amrtf = this.state.amrtf || {};
        this.state.activeVideo = null;
        this.state.activeMedia = cue
          ? {
            id: cue.id,
            type: 'amrtf',
            fileName: cue.id,
            seriesId: cue.seriesId,
            seriesLabel: cue.seriesLabel,
            lessonInput: cue.lessonInput,
            engineType: cue.engineType || 'audio',
            title: cue.title,
            url: cue.url
          }
          : {
            id: 'amrtf-desk',
            type: 'amrtf',
            fileName: 'amrtf-desk',
            title: amrtf.lessonNumber ? `大慈恩手抄稿 · 第 ${amrtf.lessonNumber} 講` : '大慈恩手抄稿 (AMRTF)',
            url: amrtf.deskUrl || 'https://www.amrtf.org/zh-hant/'
          };
        this.state.isBlackScreen = false;
        this.state.outputMode = 'amrtf';
        break;
      }

      case DECK_ACTIONS.LOAD_TEXT_PVW: {
        const source = safePayload.textDeck && typeof safePayload.textDeck === 'object'
          ? safePayload.textDeck
          : (safePayload.textId ? this.findText(safePayload.textId) : safePayload);
        if (source) {
          const normalized = normalizeTextDeckPayload({
            ...source,
            isPlaying: false
          });
          this.state.pvwMedia = normalized;
          this.state.pvwVideo = null;
          this.state.pvw = buildSlotState(null);
        }
        break;
      }

      case DECK_ACTIONS.PLAY_TEXT_PGM: {
        const source = safePayload.textDeck && typeof safePayload.textDeck === 'object'
          ? safePayload.textDeck
          : (safePayload.textId ? this.findText(safePayload.textId) : safePayload);
        if (source) {
          const normalized = normalizeTextDeckPayload({
            ...source,
            isPlaying: false, // 長官鐵律：就緒待命，等導播按播放鍵才播
            audioCurrentTime: 0
          });
          if (this.state.pvwMedia?.type === 'text' && this.state.pvwMedia.id === normalized.id) {
            this.state.pvwMedia = null;
          }
          this.state.activeVideo = null;
          this.state.activeMedia = normalized;
          this.state.isBlackScreen = false;
          this.state.outputMode = 'text';
        }
        break;
      }

      case DECK_ACTIONS.UPDATE_PGM_TEXT_STATE: {
        if (this.state.outputMode === 'text' && this.state.activeMedia?.type === 'text') {
          const patch = { ...safePayload };
          if (patch.currentSentence !== undefined && patch.currentPage === undefined) {
            const layout = paginateTextDeck({ ...this.state.activeMedia, ...patch });
            const sIdx = Math.min(Math.max(0, toSafeInt(patch.currentSentence, 0)), Math.max(0, layout.sentences.length - 1));
            patch.currentSentence = sIdx;
            patch.currentPage = layout.sentenceToPage[sIdx] ?? 0;
          }
          this.state.activeMedia = normalizeTextDeckPayload({
            ...this.state.activeMedia,
            ...patch
          });
        }
        break;
      }

      case DECK_ACTIONS.UPDATE_PVW_TEXT_STATE: {
        if (this.state.pvwMedia?.type === 'text') {
          const patch = { ...safePayload };
          if (patch.currentSentence !== undefined && patch.currentPage === undefined) {
            const layout = paginateTextDeck({ ...this.state.pvwMedia, ...patch });
            const sIdx = Math.min(Math.max(0, toSafeInt(patch.currentSentence, 0)), Math.max(0, layout.sentences.length - 1));
            patch.currentSentence = sIdx;
            patch.currentPage = layout.sentenceToPage[sIdx] ?? 0;
          }
          this.state.pvwMedia = normalizeTextDeckPayload({
            ...this.state.pvwMedia,
            ...patch
          });
        }
        break;
      }

      case DECK_ACTIONS.LOAD_WEB_PVW: {
        const cue = safePayload.cue && typeof safePayload.cue === 'object'
          ? safePayload.cue
          : this.findWebCue(safePayload.cueId || safePayload.mediaId);
        if (cue) {
          if (this.state.outputMode === 'web' && this.state.activeMedia && this.state.activeMedia.id === cue.id) {
            break;
          }
          this.state.pvwMedia = {
            id: cue.id,
            type: 'web',
            fileName: cue.id,
            title: cue.title,
            sourceType: cue.sourceType || 'generic-web',
            originalUrl: cue.originalUrl || cue.url,
            playableUrl: cue.playableUrl || cue.originalUrl || cue.url,
            url: cue.playableUrl || cue.originalUrl || cue.url,
            meta: cue.meta ? { ...cue.meta } : {}
          };
          this.state.pvwVideo = null;
          this.state.pvw = buildSlotState(null);
        }
        break;
      }

      case DECK_ACTIONS.PLAY_WEB_PGM: {
        const cue = safePayload.cue && typeof safePayload.cue === 'object'
          ? safePayload.cue
          : this.findWebCue(safePayload.cueId || safePayload.mediaId);
        if (cue) {
          if (this.state.pvwMedia && this.state.pvwMedia.type === 'web' && this.state.pvwMedia.id === cue.id) {
            this.state.pvwMedia = null;
          }
          this.state.activeVideo = null;
          this.state.activeMedia = {
            id: cue.id,
            type: 'web',
            fileName: cue.id,
            title: cue.title,
            sourceType: cue.sourceType || 'generic-web',
            originalUrl: cue.originalUrl || cue.url,
            playableUrl: cue.playableUrl || cue.originalUrl || cue.url,
            url: cue.playableUrl || cue.originalUrl || cue.url,
            meta: cue.meta ? { ...cue.meta } : {}
          };
          this.state.isBlackScreen = false;
          this.state.outputMode = 'web';
        }
        break;
      }

      case DECK_ACTIONS.SET_WEB_AUTOPLAY: {
        const nextAuto = typeof safePayload.autoPlayOnCut === 'boolean'
          ? safePayload.autoPlayOnCut
          : !this.state.webStage.autoPlayOnCut;
        this.state.webStage = {
          ...this.state.webStage,
          autoPlayOnCut: nextAuto,
          updatedAt: Date.now()
        };
        break;
      }

      case DECK_ACTIONS.SET_WEB_ZOOM: {
        const rawZoom = Number(safePayload.zoom);
        if (Number.isFinite(rawZoom)) {
          const clampedZoom = Math.min(2.5, Math.max(0.5, Math.round(rawZoom * 100) / 100));
          this.state.webStage = {
            ...this.state.webStage,
            zoom: clampedZoom,
            updatedAt: Date.now()
          };
        }
        break;
      }

      case DECK_ACTIONS.SET_WEB_TEXT_SIZE: {
        const size = safePayload.textSize;
        if (size === 'small' || size === 'medium' || size === 'large') {
          this.state.webStage = {
            ...this.state.webStage,
            textSize: size,
            updatedAt: Date.now()
          };
        }
        break;
      }

      case DECK_ACTIONS.SYNC_WEB_STAGE_STATE: {
        this.state.webStage = {
          ...this.state.webStage,
          ...safePayload,
          updatedAt: Date.now()
        };
        break;
      }

      case DECK_ACTIONS.REFRESH_POOLS: {
        if (safePayload.pptPool || safePayload.docPool || safePayload.videoPool || safePayload.imagePool || safePayload.audioPool || safePayload.textPool || safePayload.webCuePool || safePayload.amrtfCuePool || safePayload.overlayCuePool || safePayload.libraryPool || safePayload.shotbox) {
          this.setPools(safePayload);
        }
        break;
      }

      case DECK_ACTIONS.SET_SHOTBOX_MODE: {
        this.state.shotbox = setShotboxTriggerMode(this.state.shotbox, safePayload.mode);
        break;
      }

      case DECK_ACTIONS.ASSIGN_SHOTBOX_PAD: {
        this.state.shotbox = assignShotboxPad(
          this.state.shotbox,
          safePayload.padId,
          safePayload.libraryId,
          safePayload.customLabel || ''
        );
        break;
      }

      case DECK_ACTIONS.CLEAR_SHOTBOX_PAD: {
        this.state.shotbox = clearShotboxPad(this.state.shotbox, safePayload.padId);
        break;
      }

      case DECK_ACTIONS.TOGGLE_MONITOR_MOUSE_LOCK: {
        const slot = safePayload.slot === 'pvw' ? 'pvw' : 'pgm';
        this.state.monitorMouse = toggleMonitorMouseLock(this.state.monitorMouse, slot);
        break;
      }

      case DECK_ACTIONS.SET_MONITOR_MOUSE_LOCK: {
        const slot = safePayload.slot === 'pvw' ? 'pvw' : 'pgm';
        this.state.monitorMouse = setMonitorMouseLock(
          this.state.monitorMouse,
          slot,
          Boolean(safePayload.interactive)
        );
        break;
      }

      case DECK_ACTIONS.TOGGLE_MONITOR_PIP: {
        const slot = safePayload.slot === 'pgm' ? 'pgm' : 'pvw';
        this.state.monitorMouse = toggleMonitorPipCollapsed(this.state.monitorMouse, slot);
        break;
      }

      case DECK_ACTIONS.DSK_LOAD_CHANNEL: {
        const nowMs = Number.isFinite(Number(safePayload.nowMs)) ? Number(safePayload.nowMs) : Date.now();
        const ov = this.resolveOverlayPayload(safePayload);
        if (ov) {
          const targetChannel = DSK_CHANNEL_IDS.includes(safePayload.channel)
            ? safePayload.channel
            : resolveDskChannel(ov);
          this.state.dskChannels = loadItemIntoDskChannel(this.state.dskChannels, ov, {
            channel: targetChannel,
            nowMs,
            resetTimer: Boolean(safePayload.resetTimer)
          });
          this._syncDerivedOverlays(nowMs);
        }
        break;
      }

      case DECK_ACTIONS.DSK_TOGGLE_TIE: {
        const nowMs = Number.isFinite(Number(safePayload.nowMs)) ? Number(safePayload.nowMs) : Date.now();
        const ov = this.resolveOverlayPayload(safePayload);
        const chId = DSK_CHANNEL_IDS.includes(safePayload.channel)
          ? safePayload.channel
          : (ov ? resolveDskChannel(ov) : 'dsk1');
        this.state.dskChannels = setDskChannelTie(this.state.dskChannels, chId, safePayload.tie, {
          fallbackItem: ov,
          nowMs
        });
        this._syncDerivedOverlays(nowMs);
        break;
      }

      case DECK_ACTIONS.DSK_TOGGLE_ON_AIR: {
        const nowMs = Number.isFinite(Number(safePayload.nowMs)) ? Number(safePayload.nowMs) : Date.now();
        const ov = this.resolveOverlayPayload(safePayload);
        const chId = DSK_CHANNEL_IDS.includes(safePayload.channel)
          ? safePayload.channel
          : (ov ? resolveDskChannel(ov) : 'dsk1');
        this.state.dskChannels = setDskChannelOnAir(this.state.dskChannels, chId, safePayload.onAir, {
          fallbackItem: ov,
          nowMs
        });
        this._syncDerivedOverlays(nowMs);
        break;
      }

      case DECK_ACTIONS.DSK_AUTO: {
        const nowMs = Number.isFinite(Number(safePayload.nowMs)) ? Number(safePayload.nowMs) : Date.now();
        const ov = this.resolveOverlayPayload(safePayload);
        const chId = DSK_CHANNEL_IDS.includes(safePayload.channel)
          ? safePayload.channel
          : (ov ? resolveDskChannel(ov) : 'dsk1');
        const durationMs = Number.isFinite(Number(safePayload.durationMs)) ? Number(safePayload.durationMs) : undefined;
        this.state.dskChannels = triggerDskChannelAuto(this.state.dskChannels, chId, {
          fallbackItem: ov,
          nowMs,
          durationMs
        });
        this._syncDerivedOverlays(nowMs);
        break;
      }

      case DECK_ACTIONS.DSK_PPT_STEP: {
        const nowMs = Number.isFinite(Number(safePayload.nowMs)) ? Number(safePayload.nowMs) : Date.now();
        const chId = DSK_CHANNEL_IDS.includes(safePayload.channel) ? safePayload.channel : 'dsk1';
        this.state.dskChannels = stepDskPptSlide(this.state.dskChannels, chId, {
          delta: safePayload.delta ?? 0,
          slide: safePayload.slide,
          nowMs
        });
        this._syncDerivedOverlays(nowMs);
        break;
      }

      case DECK_ACTIONS.OVERLAY_LOAD_PVW: {
        const ov = this.resolveOverlayPayload(safePayload);
        if (ov) {
          const nowMs = Number.isFinite(Number(safePayload.nowMs)) ? Number(safePayload.nowMs) : Date.now();
          const chId = resolveDskChannel(ov);
          this.state.dskChannels = loadItemIntoDskChannel(this.state.dskChannels, ov, {
            channel: chId,
            nowMs,
            resetTimer: true
          });
          const curOnAir = Boolean(this.state.dskChannels[chId]?.onAir);
          this.state.dskChannels = setDskChannelTie(this.state.dskChannels, chId, !curOnAir, { nowMs });
          this._syncDerivedOverlays(nowMs);
        }
        break;
      }

      case DECK_ACTIONS.OVERLAY_SHOW_PGM: {
        const ov = this.resolveOverlayPayload(safePayload);
        if (ov) {
          const nowMs = Number.isFinite(Number(safePayload.nowMs)) ? Number(safePayload.nowMs) : Date.now();
          const chId = resolveDskChannel(ov);
          this.state.dskChannels = loadItemIntoDskChannel(this.state.dskChannels, ov, {
            channel: chId,
            nowMs,
            resetTimer: true
          });
          this.state.dskChannels = setDskChannelOnAir(this.state.dskChannels, chId, true, { nowMs });
          this._syncDerivedOverlays(nowMs);
        }
        break;
      }

      case DECK_ACTIONS.OVERLAY_TOGGLE_PVW: {
        const ov = this.resolveOverlayPayload(safePayload);
        if (ov) {
          const nowMs = Number.isFinite(Number(safePayload.nowMs)) ? Number(safePayload.nowMs) : Date.now();
          const chId = resolveDskChannel(ov);
          const ch = this.state.dskChannels?.[chId];
          const normOv = normalizeOverlayItem({ ...ov, channel: chId }, { nowMs });
          const sameSource = Boolean(
            ch?.item &&
            (ch.item.id === normOv.id ||
              (normOv.sourceLibraryId &&
                (ch.item.sourceLibraryId === normOv.sourceLibraryId || ch.item.id === normOv.sourceLibraryId)))
          );
          if (sameSource && !ch.onAir && ch.tie) {
            this.state.dskChannels = setDskChannelTie(this.state.dskChannels, chId, false, { nowMs });
          } else {
            this.state.dskChannels = loadItemIntoDskChannel(this.state.dskChannels, normOv, {
              channel: chId,
              nowMs,
              resetTimer: true
            });
            const curOnAir = Boolean(this.state.dskChannels[chId]?.onAir);
            this.state.dskChannels = setDskChannelTie(this.state.dskChannels, chId, !curOnAir, { nowMs });
          }
          this._syncDerivedOverlays(nowMs);
        }
        break;
      }

      case DECK_ACTIONS.OVERLAY_TOGGLE_PGM: {
        const ov = this.resolveOverlayPayload(safePayload);
        if (ov) {
          const nowMs = Number.isFinite(Number(safePayload.nowMs)) ? Number(safePayload.nowMs) : Date.now();
          const chId = resolveDskChannel(ov);
          const ch = this.state.dskChannels?.[chId];
          const normOv = normalizeOverlayItem({ ...ov, channel: chId }, { nowMs });
          const sameSource = Boolean(
            ch?.item &&
            (ch.item.id === normOv.id ||
              (normOv.sourceLibraryId &&
                (ch.item.sourceLibraryId === normOv.sourceLibraryId || ch.item.id === normOv.sourceLibraryId)))
          );
          if (sameSource && ch.onAir) {
            this.state.dskChannels = setDskChannelOnAir(this.state.dskChannels, chId, false, { nowMs });
          } else {
            this.state.dskChannels = loadItemIntoDskChannel(this.state.dskChannels, normOv, {
              channel: chId,
              nowMs,
              resetTimer: true
            });
            this.state.dskChannels = setDskChannelOnAir(this.state.dskChannels, chId, true, { nowMs });
          }
          this._syncDerivedOverlays(nowMs);
        }
        break;
      }

      case DECK_ACTIONS.OVERLAY_PUSH_PVW_TO_PGM: {
        const nowMs = Number.isFinite(Number(safePayload.nowMs)) ? Number(safePayload.nowMs) : Date.now();
        this.state.dskChannels = applyCutToDskChannels(this.state.dskChannels, nowMs);
        this._syncDerivedOverlays(nowMs);
        break;
      }

      case DECK_ACTIONS.OVERLAY_REMOVE: {
        const nowMs = Number.isFinite(Number(safePayload.nowMs)) ? Number(safePayload.nowMs) : Date.now();
        const slot = safePayload.slot === 'pvw' ? 'pvw' : (safePayload.slot === 'pgm' ? 'pgm' : 'both');
        const targetId = safePayload.id || safePayload.overlayId || safePayload.slotKey || safePayload.channel || '';
        this.state.dskChannels = removeFromDskChannels(this.state.dskChannels, targetId, { slot, nowMs });
        this._syncDerivedOverlays(nowMs);
        break;
      }

      case DECK_ACTIONS.OVERLAY_CLEAR_ALL: {
        const nowMs = Number.isFinite(Number(safePayload.nowMs)) ? Number(safePayload.nowMs) : Date.now();
        const slot = safePayload.slot === 'pvw' ? 'pvw' : (safePayload.slot === 'pgm' ? 'pgm' : 'both');
        this.state.dskChannels = clearDskChannels(this.state.dskChannels, { slot, nowMs });
        this._syncDerivedOverlays(nowMs);
        break;
      }

      case DECK_ACTIONS.OVERLAY_UPDATE_TRANSFORM: {
        const nowMs = Number.isFinite(Number(safePayload.nowMs)) ? Number(safePayload.nowMs) : Date.now();
        const targetId = safePayload.id || safePayload.overlayId || safePayload.slotKey || safePayload.channel || '';
        const transform = {
          xNorm: safePayload.xNorm,
          yNorm: safePayload.yNorm,
          scale: safePayload.scale
        };
        const opts = {
          disableSnap: Boolean(safePayload.disableSnap),
          exitFullscreen: Boolean(safePayload.exitFullscreen),
          nowMs
        };
        this.state.dskChannels = updateTransformInDskChannels(this.state.dskChannels, targetId, transform, opts);
        this._syncDerivedOverlays(nowMs);
        break;
      }

      case DECK_ACTIONS.OVERLAY_UPDATE_PATCH: {
        const nowMs = Number.isFinite(Number(safePayload.nowMs)) ? Number(safePayload.nowMs) : Date.now();
        const targetId = safePayload.id || safePayload.overlayId || safePayload.slotKey || safePayload.channel || '';
        const patch = safePayload.patch && typeof safePayload.patch === 'object' ? safePayload.patch : {};
        this.state.dskChannels = updatePatchInDskChannels(this.state.dskChannels, targetId, patch, nowMs);
        this._syncDerivedOverlays(nowMs);
        break;
      }

      case DECK_ACTIONS.OVERLAY_COUNTDOWN_CTL: {
        const nowMs = Number.isFinite(Number(safePayload.nowMs)) ? Number(safePayload.nowMs) : Date.now();
        const targetId = safePayload.id || safePayload.overlayId || safePayload.slotKey || 'tmr';
        const ctl = {
          command: safePayload.command || '',
          deltaSec: safePayload.deltaSec || 0
        };
        this.state.dskChannels = adjustCountdownInDskChannels(this.state.dskChannels, targetId, ctl, nowMs);
        this._syncDerivedOverlays(nowMs);
        break;
      }

      case DECK_ACTIONS.OVERLAY_TICK_PRUNE: {
        const nowMs = Number.isFinite(Number(safePayload.nowMs)) ? Number(safePayload.nowMs) : Date.now();
        const tickRes = tickDskChannels(this.state.dskChannels, nowMs);
        this.state.dskChannels = tickRes.dskChannels;
        this._syncDerivedOverlays(nowMs);
        break;
      }

      case DECK_ACTIONS.DOC_SET_VIEW_MODE: {
        const slotKey = safePayload.slot === 'pgm' ? 'pgm' : 'pvw';
        const curSlot = this.state[slotKey];
        if (!curSlot || !curSlot.deckId || !isDocType(curSlot.type)) break;
        const deck = this.findDeck(curSlot.deckId);
        if (!deck) break;
        const curIdx = DOC_VIEW_MODES.indexOf(curSlot.viewMode);
        const toggledMode = DOC_VIEW_MODES[((curIdx >= 0 ? curIdx : 0) + 1) % DOC_VIEW_MODES.length];
        const nextMode = DOC_VIEW_MODES.includes(safePayload.viewMode)
          ? safePayload.viewMode
          : toggledMode;
        this.state[slotKey] = buildSlotState(deck, curSlot.currentSlide || 1, 0, {
          viewMode: nextMode,
          zoom: 1,
          panX: 0,
          panY: 0
        });
        break;
      }

      case DECK_ACTIONS.DOC_SET_ZOOM_PAN: {
        const slotKey = safePayload.slot === 'pgm' ? 'pgm' : 'pvw';
        const curSlot = this.state[slotKey];
        if (!curSlot || !curSlot.deckId || !isDocType(curSlot.type)) break;
        if (safePayload.targetZoom !== undefined) {
          const res = computeZoomToCursor({
            stateSlot: curSlot,
            targetZoom: safePayload.targetZoom,
            cursorNormX: safePayload.cursorNormX ?? 0.5,
            cursorNormY: safePayload.cursorNormY ?? 0.5
          });
          curSlot.zoom = res.zoom;
          curSlot.panX = res.panX;
          curSlot.panY = res.panY;
        } else {
          const res = clampDocZoomPan({
            pageWidth: curSlot.pageWidth,
            pageHeight: curSlot.pageHeight,
            viewMode: curSlot.viewMode,
            segmentIndex: curSlot.clickIndex,
            zoom: safePayload.zoom !== undefined ? safePayload.zoom : curSlot.zoom,
            panX: safePayload.panX !== undefined ? safePayload.panX : curSlot.panX,
            panY: safePayload.panY !== undefined ? safePayload.panY : curSlot.panY
          });
          curSlot.zoom = res.zoom;
          curSlot.panX = res.panX;
          curSlot.panY = res.panY;
        }
        break;
      }

      case DECK_ACTIONS.DOC_RESET_ZOOM: {
        const slotKey = safePayload.slot === 'pgm' ? 'pgm' : 'pvw';
        const curSlot = this.state[slotKey];
        if (!curSlot || !curSlot.deckId || !isDocType(curSlot.type)) break;
        curSlot.zoom = 1;
        curSlot.panX = 0;
        curSlot.panY = 0;
        break;
      }

      default:
        break;
    }

    this.state.updatedAt = Date.now();
    return this.getState();
  }
}
