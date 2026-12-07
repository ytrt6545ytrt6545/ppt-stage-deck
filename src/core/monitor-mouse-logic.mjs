// ============================================================================
// 🖱️ MonitorMouseLogic (雙監視器 PVW/PGM 滑鼠座標正規化、互動鎖與分流決策 · 0-DOM)
// 嚴格遵循 Physical UI/Logic Decoupling Law：物理禁止引用任何瀏覽器 DOM API
// ============================================================================

import { isDocType } from './doc-deck-logic.mjs';

export const MONITOR_MOUSE_ENGINES = Object.freeze({
  PPT: 'ppt',
  DOC: 'doc',
  AMRTF: 'amrtf',
  WEB: 'web',
  VIDEO: 'video',
  IMAGE: 'image',
  AUDIO: 'audio',
  TEXT: 'text',
  KV: 'kv',
  BLACK: 'black',
  EMPTY: 'empty'
});

function clamp01(val) {
  const n = Number(val);
  if (!Number.isFinite(n)) return 0;
  return Math.min(1, Math.max(0, Math.round(n * 1000000) / 1000000));
}

export function createMonitorMouseState(overrides = null) {
  const src = overrides && typeof overrides === 'object' ? overrides : {};
  return {
    pvwInteractive: typeof src.pvwInteractive === 'boolean' ? src.pvwInteractive : true,
    pgmInteractive: typeof src.pgmInteractive === 'boolean' ? src.pgmInteractive : false,
    pvwPipCollapsed: Boolean(src.pvwPipCollapsed),
    pgmPipCollapsed: Boolean(src.pgmPipCollapsed)
  };
}

export function setMonitorMouseLock(mouseState, slot = 'pgm', interactive = false) {
  const cur = createMonitorMouseState(mouseState);
  const nextVal = Boolean(interactive);
  if (slot === 'pvw') {
    return { ...cur, pvwInteractive: nextVal };
  }
  return { ...cur, pgmInteractive: nextVal };
}

export function toggleMonitorMouseLock(mouseState, slot = 'pgm') {
  const cur = createMonitorMouseState(mouseState);
  if (slot === 'pvw') {
    return { ...cur, pvwInteractive: !cur.pvwInteractive };
  }
  return { ...cur, pgmInteractive: !cur.pgmInteractive };
}

export function autoRelockPgmMouse(mouseState) {
  const cur = createMonitorMouseState(mouseState);
  return { ...cur, pgmInteractive: false };
}

export function toggleMonitorPipCollapsed(mouseState, slot = 'pvw') {
  const cur = createMonitorMouseState(mouseState);
  if (slot === 'pgm') {
    return { ...cur, pgmPipCollapsed: !cur.pgmPipCollapsed };
  }
  return { ...cur, pvwPipCollapsed: !cur.pvwPipCollapsed };
}

/**
 * 扣除 object-fit: contain 上下或左右黑邊 (Letterbox / Pillarbox)，換算真實畫面 [0, 1] 正規化座標
 */
export function computeContainedContentNormalizedPoint({
  clientX = 0,
  clientY = 0,
  boxLeft = 0,
  boxTop = 0,
  boxWidth = 0,
  boxHeight = 0,
  contentWidth = 1920,
  contentHeight = 1080
} = {}) {
  const bw = Number(boxWidth);
  const bh = Number(boxHeight);
  if (!Number.isFinite(bw) || !Number.isFinite(bh) || bw <= 0 || bh <= 0) {
    return {
      insideContent: false,
      normX: null,
      normY: null,
      renderRect: { x: 0, y: 0, width: 0, height: 0 }
    };
  }

  const cw = Number.isFinite(Number(contentWidth)) && Number(contentWidth) > 0 ? Number(contentWidth) : 16;
  const ch = Number.isFinite(Number(contentHeight)) && Number(contentHeight) > 0 ? Number(contentHeight) : 9;
  const boxAspect = bw / bh;
  const contentAspect = cw / ch;

  let renderW = bw;
  let renderH = bh;
  let offsetX = 0;
  let offsetY = 0;

  if (contentAspect > boxAspect) {
    // 上下黑邊 (Letterbox)
    renderW = bw;
    renderH = bw / contentAspect;
    offsetY = (bh - renderH) / 2;
  } else if (contentAspect < boxAspect) {
    // 左右黑邊 (Pillarbox，例如 4:3 簡報放進 16:9 預覽框)
    renderH = bh;
    renderW = bh * contentAspect;
    offsetX = (bw - renderW) / 2;
  }

  const localX = Number(clientX) - Number(boxLeft) - offsetX;
  const localY = Number(clientY) - Number(boxTop) - offsetY;

  const inside =
    Number.isFinite(localX) &&
    Number.isFinite(localY) &&
    renderW > 0 &&
    renderH > 0 &&
    localX >= 0 &&
    localX <= renderW &&
    localY >= 0 &&
    localY <= renderH;

  if (!inside) {
    return {
      insideContent: false,
      normX: null,
      normY: null,
      renderRect: { x: offsetX, y: offsetY, width: renderW, height: renderH }
    };
  }

  return {
    insideContent: true,
    normX: clamp01(localX / renderW),
    normY: clamp01(localY / renderH),
    renderRect: { x: offsetX, y: offsetY, width: renderW, height: renderH }
  };
}

export function resolveSlotActiveEngine(state, slot = 'pvw') {
  if (!state || typeof state !== 'object') return MONITOR_MOUSE_ENGINES.EMPTY;

  if (slot === 'pgm') {
    if (state.isBlackScreen || state.outputMode === 'black') return MONITOR_MOUSE_ENGINES.BLACK;
    if (state.outputMode === 'kv') return MONITOR_MOUSE_ENGINES.KV;
    if (state.outputMode === 'amrtf' && state.activeMedia?.type === 'amrtf') return MONITOR_MOUSE_ENGINES.AMRTF;
    if (state.outputMode === 'web' && state.activeMedia?.type === 'web') return MONITOR_MOUSE_ENGINES.WEB;
    if (state.outputMode === 'video' && (state.activeVideo || state.activeMedia?.type === 'video')) {
      return MONITOR_MOUSE_ENGINES.VIDEO;
    }
    if (state.outputMode === 'image' && state.activeMedia?.type === 'image') return MONITOR_MOUSE_ENGINES.IMAGE;
    if (state.outputMode === 'audio' && state.activeMedia?.type === 'audio') return MONITOR_MOUSE_ENGINES.AUDIO;
    if (state.outputMode === 'text' && state.activeMedia?.type === 'text') return MONITOR_MOUSE_ENGINES.TEXT;
    if (state.outputMode === 'doc' && state.pgm?.deckId) return MONITOR_MOUSE_ENGINES.DOC;
    if (state.outputMode === 'ppt' && state.pgm?.deckId) return MONITOR_MOUSE_ENGINES.PPT;
    return MONITOR_MOUSE_ENGINES.EMPTY;
  }

  // PVW 槽位判定
  const pvwMedia = state.pvwMedia || (state.pvwVideo ? { ...state.pvwVideo, type: 'video' } : null);
  if (pvwMedia && typeof pvwMedia === 'object') {
    if (pvwMedia.type === 'amrtf') return MONITOR_MOUSE_ENGINES.AMRTF;
    if (pvwMedia.type === 'web') return MONITOR_MOUSE_ENGINES.WEB;
    if (pvwMedia.type === 'video') return MONITOR_MOUSE_ENGINES.VIDEO;
    if (pvwMedia.type === 'image') return MONITOR_MOUSE_ENGINES.IMAGE;
    if (pvwMedia.type === 'audio') return MONITOR_MOUSE_ENGINES.AUDIO;
    if (pvwMedia.type === 'text') return MONITOR_MOUSE_ENGINES.TEXT;
  }
  if (state.pvw?.deckId && isDocType(state.pvw?.type)) {
    return MONITOR_MOUSE_ENGINES.DOC;
  }
  if (state.pvw?.deckId && state.pvw?.type === 'ppt') {
    return MONITOR_MOUSE_ENGINES.PPT;
  }
  return MONITOR_MOUSE_ENGINES.EMPTY;
}

export function canEditMonitorOverlay({ state = null, slot = 'pvw', activeDockTab = '' } = {}) {
  const safeSlot = slot === 'pgm' ? 'pgm' : 'pvw';
  if (safeSlot === 'pvw') return true;
  if (activeDockTab === 'overlay') return true;
  const mouseCfg = createMonitorMouseState(state?.monitorMouse);
  return Boolean(mouseCfg.pgmInteractive);
}

/**
 * 雙監視器滑鼠點擊與滾輪分流決策引擎
 * 嚴格落實長官拍板鐵律：
 * 1. PPT 採用 A2（僅觸發互動元件，點空白處絕不翻頁），且 PPT 禁用滾輪
 * 2. 滾輪僅留給「大慈恩手抄稿 (amrtf)」與「廣論網頁舞台 (web)」上下捲動
 * 3. 大慈恩手抄稿轉動滾輪時，自動標記 pauseAutoScroll: true 暫停字幕自動跟隨
 * 4. MP4 影片 / 圖卡 / 音訊 / 文字速投卡 一律不吃畫面點擊與滾輪
 * 5. PGM 預設受互動鎖保護，未解鎖一律攔截
 * 6. 命中頂層疊加素材 (hitOverlay: true) 時立即優先攔截，絕不穿透誤觸底層 PPT/網頁
 */
export function resolveMonitorMouseDecision({
  state,
  slot = 'pvw',
  eventType = 'click',
  normX = null,
  normY = null,
  deltaY = 0,
  insideContent = true,
  hitOverlay = false
} = {}) {
  const safeSlot = slot === 'pgm' ? 'pgm' : 'pvw';
  const mouseCfg = createMonitorMouseState(state?.monitorMouse);
  const isInteractive = safeSlot === 'pgm' ? mouseCfg.pgmInteractive : mouseCfg.pvwInteractive;
  const engine = resolveSlotActiveEngine(state, safeSlot);

  if (hitOverlay) {
    return {
      allowed: false,
      reason: 'intercepted_by_overlay',
      slot: safeSlot,
      engine
    };
  }

  if (!isInteractive) {
    return {
      allowed: false,
      reason: 'locked',
      slot: safeSlot,
      engine
    };
  }

  if (eventType === 'wheel') {
    const dy = Math.trunc(Number(deltaY) || 0);
    if (dy === 0) {
      return { allowed: false, reason: 'zero_delta', slot: safeSlot, engine };
    }
    if (engine === MONITOR_MOUSE_ENGINES.AMRTF) {
      return {
        allowed: true,
        slot: safeSlot,
        engine,
        targetEngine: MONITOR_MOUSE_ENGINES.AMRTF,
        action: 'AMRTF_WHEEL_SCROLL',
        deltaY: dy,
        pauseAutoScroll: true
      };
    }
    if (engine === MONITOR_MOUSE_ENGINES.WEB) {
      return {
        allowed: true,
        slot: safeSlot,
        engine,
        targetEngine: MONITOR_MOUSE_ENGINES.WEB,
        action: 'WEB_WHEEL_SCROLL',
        deltaY: dy,
        pauseAutoScroll: false
      };
    }
    if (engine === MONITOR_MOUSE_ENGINES.DOC) {
      return {
        allowed: true,
        slot: safeSlot,
        engine,
        targetEngine: MONITOR_MOUSE_ENGINES.DOC,
        action: 'DOC_WHEEL_ZOOM',
        deltaY: dy,
        normX: insideContent && Number.isFinite(Number(normX)) ? clamp01(normX) : 0.5,
        normY: insideContent && Number.isFinite(Number(normY)) ? clamp01(normY) : 0.5
      };
    }
    return {
      allowed: false,
      reason: 'wheel_disabled_for_engine',
      slot: safeSlot,
      engine
    };
  }

  if (eventType === 'click') {
    if (
      engine !== MONITOR_MOUSE_ENGINES.PPT &&
      engine !== MONITOR_MOUSE_ENGINES.AMRTF &&
      engine !== MONITOR_MOUSE_ENGINES.WEB
    ) {
      return {
        allowed: false,
        reason: 'unsupported_engine',
        slot: safeSlot,
        engine
      };
    }

    if (!insideContent || !Number.isFinite(Number(normX)) || !Number.isFinite(Number(normY))) {
      return {
        allowed: false,
        reason: 'letterbox_outside',
        slot: safeSlot,
        engine
      };
    }

    const safeX = clamp01(normX);
    const safeY = clamp01(normY);

    if (engine === MONITOR_MOUSE_ENGINES.PPT) {
      return {
        allowed: true,
        slot: safeSlot,
        engine,
        targetEngine: MONITOR_MOUSE_ENGINES.PPT,
        action: 'PPT_INTERACTIVE_CLICK',
        normX: safeX,
        normY: safeY,
        blankAdvancesSlide: false
      };
    }

    if (engine === MONITOR_MOUSE_ENGINES.AMRTF) {
      return {
        allowed: true,
        slot: safeSlot,
        engine,
        targetEngine: MONITOR_MOUSE_ENGINES.AMRTF,
        action: 'AMRTF_CLICK',
        normX: safeX,
        normY: safeY
      };
    }

    return {
      allowed: true,
      slot: safeSlot,
      engine,
      targetEngine: MONITOR_MOUSE_ENGINES.WEB,
      action: 'WEB_CLICK',
      normX: safeX,
      normY: safeY
    };
  }

  return {
    allowed: false,
    reason: 'unknown_event',
    slot: safeSlot,
    engine
  };
}

export function shouldHideMonitorCenterOverlay({
  engine = 'empty',
  hasPreviewFrame = false,
  isLoading = false
} = {}) {
  if (engine !== MONITOR_MOUSE_ENGINES.AMRTF && engine !== MONITOR_MOUSE_ENGINES.WEB) {
    return false;
  }
  return Boolean(hasPreviewFrame) && !isLoading;
}

export function buildMonitorMouseLockUiModel({ slot = 'pgm', state = null } = {}) {
  const safeSlot = slot === 'pgm' ? 'pgm' : 'pvw';
  const mouseCfg = createMonitorMouseState(state?.monitorMouse);
  const engine = resolveSlotActiveEngine(state, safeSlot);
  const isInteractive = safeSlot === 'pgm' ? mouseCfg.pgmInteractive : mouseCfg.pvwInteractive;
  const isSupportedEngine =
    engine === MONITOR_MOUSE_ENGINES.PPT ||
    engine === MONITOR_MOUSE_ENGINES.DOC ||
    engine === MONITOR_MOUSE_ENGINES.AMRTF ||
    engine === MONITOR_MOUSE_ENGINES.WEB;

  if (safeSlot === 'pgm') {
    return {
      slot: 'pgm',
      isInteractive,
      isSupportedEngine,
      pipCollapsed: mouseCfg.pgmPipCollapsed,
      buttonText: isInteractive ? '🔓 滑鼠互動中' : '🔒 互動鎖',
      tooltip: isInteractive
        ? 'PGM 滑鼠穿透已開啟（點擊 PPT 超連結／手抄稿與網頁捲動點擊；按 CUT 將自動鎖回防呆）'
        : 'PGM 預設鎖定防誤觸（點擊解鎖後可於現場畫面點擊 PPT 按鈕或捲動手抄稿／網頁）',
      stageCursor: isInteractive && isSupportedEngine ? 'pointer' : 'default'
    };
  }

  return {
    slot: 'pvw',
    isInteractive,
    isSupportedEngine,
    pipCollapsed: mouseCfg.pvwPipCollapsed,
    buttonText: isInteractive ? '🖱️ 互動開' : '🔒 互動關',
    tooltip: isInteractive
      ? 'PVW 預監滑鼠互動開啟中（可點選 PPT 超連結或用滾輪捲動手抄稿／網頁，絕不影響大螢幕）'
      : 'PVW 預監滑鼠互動已鎖定（點擊重新開啟）',
    stageCursor: isInteractive && isSupportedEngine ? 'pointer' : 'default'
  };
}
