// ============================================================================
// 🧠 Headless Logic Layer: 常用素材池篩選與左欄 6 宮格快捷盤狀態機 (0-DOM Pure Module)
// 嚴格遵循 Physical UI/Logic Decoupling Law：零瀏覽器 API 引用
// ============================================================================

export const SHOTBOX_PAD_IDS = Object.freeze([1, 2, 3, 4, 5, 6]);

export const AUTO_FLOW_LIBRARY_TYPES = Object.freeze(['ppt', 'pdf', 'word', 'video', 'image', 'amrtf', 'text', 'web']);

export function shouldAutoPushLibraryItemToFlow(item) {
  return Boolean(item && typeof item === 'object' && AUTO_FLOW_LIBRARY_TYPES.includes(item.type));
}

/**
 * 視覺排列順序（2 列 × 3 欄，對齊九宮格數字鍵方位）：
 * - 上列（第 2 列）：左 Pad 4 (Ctrl+4) ｜ 中 Pad 5 (Ctrl+5) ｜ 右 Pad 6 (Ctrl+6)
 * - 底列（第 1 列）：左 Pad 1 (Ctrl+1) ｜ 中 Pad 2 (Ctrl+2) ｜ 右 Pad 3 (Ctrl+3)
 */
export const SHOTBOX_VISUAL_PAD_ORDER = Object.freeze([4, 5, 6, 1, 2, 3]);

export const LIBRARY_CATEGORIES = Object.freeze([
  Object.freeze({ id: 'all', label: '全部' }),
  Object.freeze({ id: 'image', label: '🖼️ 圖卡' }),
  Object.freeze({ id: 'video', label: '🎬 影片' }),
  Object.freeze({ id: 'audio', label: '🎵 音訊' }),
  Object.freeze({ id: 'ppt', label: '📑 文件' }),
  Object.freeze({ id: 'cue', label: '📖 文字/手抄稿' }),
  Object.freeze({ id: 'overlay', label: '✨ 疊加' })
]);

function toSafePadId(val) {
  if (val === null || val === undefined || val === '' || typeof val === 'boolean') return null;
  const n = Number(val);
  if (!Number.isFinite(n)) return null;
  const id = Math.trunc(n);
  return id >= 1 && id <= 6 ? id : null;
}

export function getPadShortcutLabel(padId) {
  const safeId = toSafePadId(padId);
  return safeId ? `Ctrl+${safeId}` : '';
}

export function createDefaultShotboxConfig() {
  return {
    triggerMode: 'pvw', // 'pvw' (送 PVW) | 'pgm' (直上 PGM)
    pads: {
      1: null,
      2: null,
      3: null,
      4: null,
      5: null,
      6: null
    }
  };
}

export function normalizeShotboxConfig(raw) {
  const base = createDefaultShotboxConfig();
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return base;
  }
  base.triggerMode = raw.triggerMode === 'pgm' ? 'pgm' : 'pvw';
  const rawPads = raw.pads && typeof raw.pads === 'object' ? raw.pads : {};
  for (const padId of SHOTBOX_PAD_IDS) {
    const entry = rawPads[padId] || rawPads[String(padId)] || null;
    if (entry && typeof entry === 'object' && typeof entry.libraryId === 'string' && entry.libraryId.trim()) {
      base.pads[padId] = {
        libraryId: entry.libraryId.trim(),
        customLabel: typeof entry.customLabel === 'string' ? entry.customLabel.trim().slice(0, 40) : ''
      };
    } else if (typeof entry === 'string' && entry.trim()) {
      base.pads[padId] = {
        libraryId: entry.trim(),
        customLabel: ''
      };
    } else {
      base.pads[padId] = null;
    }
  }
  return base;
}

export function setShotboxTriggerMode(config, mode) {
  const next = normalizeShotboxConfig(config);
  next.triggerMode = mode === 'pgm' ? 'pgm' : 'pvw';
  return next;
}

export function assignShotboxPad(config, padId, libraryId, customLabel = '') {
  const next = normalizeShotboxConfig(config);
  const safePad = toSafePadId(padId);
  if (!safePad) return next;
  const cleanLibId = typeof libraryId === 'string' ? libraryId.trim() : '';
  if (!cleanLibId) {
    next.pads[safePad] = null;
    return next;
  }
  next.pads[safePad] = {
    libraryId: cleanLibId,
    customLabel: typeof customLabel === 'string' ? customLabel.trim().slice(0, 40) : ''
  };
  return next;
}

export function clearShotboxPad(config, padId) {
  return assignShotboxPad(config, padId, '');
}

export function pruneDeletedLibraryFromShotbox(config, validLibraryIds = []) {
  const next = normalizeShotboxConfig(config);
  const validSet = new Set(Array.isArray(validLibraryIds) ? validLibraryIds : []);
  for (const padId of SHOTBOX_PAD_IDS) {
    const slot = next.pads[padId];
    if (slot && !validSet.has(slot.libraryId)) {
      next.pads[padId] = null;
    }
  }
  return next;
}

/**
 * 解析鍵盤事件是否命中 6 宮格快捷鍵：
 * - 主快捷鍵：Ctrl + 1~6（含主鍵盤 Digit1~6 與九宮格 Numpad1~6）
 * - 備援防搶快捷鍵：Alt + 1~6（防止一般瀏覽器分頁攔截 Ctrl+數字）
 */
export function resolvePadShortcutFromKeyEvent(ev) {
  const safeEv = ev && typeof ev === 'object' ? ev : {};
  if (safeEv.shiftKey || safeEv.metaKey) return null;
  const isCtrlOnly = Boolean(safeEv.ctrlKey) && !safeEv.altKey;
  const isAltOnly = Boolean(safeEv.altKey) && !safeEv.ctrlKey;
  if (!isCtrlOnly && !isAltOnly) return null;

  const code = typeof safeEv.code === 'string' ? safeEv.code : '';
  const digitMatch = /^(?:Digit|Numpad)([1-6])$/.exec(code);
  if (digitMatch) {
    return Number(digitMatch[1]);
  }
  const key = typeof safeEv.key === 'string' ? safeEv.key : '';
  if (/^[1-6]$/.test(key)) {
    return Number(key);
  }
  return null;
}

export function filterLibraryItems(items = [], category = 'all', searchQuery = '') {
  const safeList = Array.isArray(items) ? items : [];
  const cat = typeof category === 'string' ? category : 'all';
  const q = typeof searchQuery === 'string' ? searchQuery.trim().toLowerCase() : '';

  return safeList.filter((item) => {
    if (!item || typeof item !== 'object') return false;
    if (cat !== 'all') {
      if (cat === 'cue') {
        if (item.type !== 'text' && item.type !== 'amrtf' && item.type !== 'web') return false;
      } else if (cat === 'ppt') {
        if (item.type !== 'ppt' && item.type !== 'pdf' && item.type !== 'word') return false;
      } else if (item.type !== cat) {
        return false;
      }
    }
    if (q) {
      const hay = `${item.title || ''} ${item.fileName || ''} ${item.seriesLabel || ''}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

export function getLibraryTypeBadge(type) {
  switch (type) {
    case 'image':
      return { icon: '🖼️', short: '圖卡', label: '圖片' };
    case 'video':
      return { icon: '🎬', short: '影片', label: '影片' };
    case 'audio':
      return { icon: '🎵', short: '音訊', label: '背景音' };
    case 'ppt':
      return { icon: '📑', short: 'PPT', label: '簡報', tone: 'ppt' };
    case 'pdf':
      return { icon: '📕', short: 'PDF', label: 'PDF 文件', tone: 'pdf' };
    case 'word':
      return { icon: '📘', short: 'WORD', label: 'Word 文件', tone: 'word' };
    case 'text':
      return { icon: '📝', short: '文字卡', label: '文字速投' };
    case 'amrtf':
      return { icon: '📖', short: '手抄稿', label: '手抄稿' };
    case 'web':
      return { icon: '🌐', short: '網頁', label: '廣論網頁' };
    case 'overlay':
      return { icon: '✨', short: '疊加', label: '疊加素材' };
    default:
      return { icon: '📦', short: '素材', label: '素材' };
  }
}

/**
 * 決定點擊 6 宮格方塊按鈕（或按下 Ctrl+1~6）時的執行動作：
 * - 長官鐵律：若綁定的是純音檔 (audio)，一律走背景純放音（不蓋掉大螢幕當前的 PPT 或字卡，再按一次同一顆即停止音樂）！
 * - 其他視覺素材（圖 / 影 / PPT / 文字卡 / 手抄稿 / 網頁）則依上方 [送 PVW | 直上 PGM] 模式切換執行。
 */
export function resolveShotboxPadAction({
  padId,
  shotboxConfig,
  libraryItems = [],
  purePlayingAudioId = null,
  isBgAudioPaused = true
} = {}) {
  const safePad = toSafePadId(padId);
  if (!safePad) return { action: 'NOOP', reason: 'INVALID_PAD' };
  const norm = normalizeShotboxConfig(shotboxConfig);
  const slot = norm.pads[safePad];
  if (!slot || !slot.libraryId) {
    return { action: 'NOOP', reason: 'EMPTY_PAD', padId: safePad };
  }
  const list = Array.isArray(libraryItems) ? libraryItems : [];
  const item = list.find((it) => it && it.id === slot.libraryId) || null;
  if (!item) {
    return { action: 'NOOP', reason: 'MISSING_ITEM', padId: safePad };
  }

  if (item.type === 'audio') {
    const isCurrentlyPlayingThis = Boolean(purePlayingAudioId === item.id && !isBgAudioPaused);
    return {
      action: 'PURE_AUDIO_TOGGLE',
      padId: safePad,
      isStopping: isCurrentlyPlayingThis,
      item: structuredClone(item)
    };
  }

  if (item.type === 'overlay') {
    return {
      action: norm.triggerMode === 'pgm' ? 'OVERLAY_TOGGLE_PGM' : 'OVERLAY_TOGGLE_PVW',
      padId: safePad,
      item: structuredClone(item)
    };
  }

  return {
    action: norm.triggerMode === 'pgm' ? 'TRIGGER_PGM' : 'TRIGGER_PVW',
    padId: safePad,
    item: structuredClone(item)
  };
}

/**
 * 計算單顆方塊按鈕當下的即時 Tally / 放音燈號狀態
 */
export function computeShotboxPadStatus({
  item,
  state,
  purePlayingAudioId = null,
  isBgAudioPaused = true
} = {}) {
  if (!item || typeof item !== 'object') return 'empty';
  if (item.type === 'audio') {
    if (purePlayingAudioId === item.id && !isBgAudioPaused) {
      return 'bg-audio-on';
    }
    return 'ready';
  }
  const s = state && typeof state === 'object' ? state : {};
  if (item.type === 'ppt' || item.type === 'pdf' || item.type === 'word') {
    const activeOut = item.type === 'ppt' ? 'ppt' : 'doc';
    if (
      s.outputMode === activeOut &&
      s.pgm &&
      (s.pgm.deckId === item.id || s.pgm.deckId === item.runtimeDeckId || (item.rawDeckId && s.pgm.deckId === item.rawDeckId))
    ) {
      return 'pgm';
    }
    if (
      s.pvw &&
      (s.pvw.deckId === item.id || s.pvw.deckId === item.runtimeDeckId || (item.rawDeckId && s.pvw.deckId === item.rawDeckId)) &&
      !s.pvwVideo &&
      !s.pvwMedia
    ) {
      return 'pvw';
    }
    return 'ready';
  }
  if (item.type === 'video') {
    if (
      s.outputMode === 'video' &&
      s.activeVideo &&
      (s.activeVideo.id === item.id || s.activeVideo.url === item.url || (item.fileName && s.activeVideo.fileName === item.fileName))
    ) {
      return 'pgm';
    }
    if (
      (s.pvwVideo && (s.pvwVideo.id === item.id || s.pvwVideo.url === item.url || (item.fileName && s.pvwVideo.fileName === item.fileName))) ||
      (s.pvwMedia && (s.pvwMedia.id === item.id || s.pvwMedia.url === item.url || (item.fileName && s.pvwMedia.fileName === item.fileName)))
    ) {
      return 'pvw';
    }
    return 'ready';
  }
  if (item.type === 'overlay') {
    const pgmOverlays = Array.isArray(s.pgmOverlays) ? s.pgmOverlays : [];
    const pvwOverlays = Array.isArray(s.pvwOverlays) ? s.pvwOverlays : [];
    if (pgmOverlays.some((ov) => ov && (ov.id === item.id || ov.sourceLibraryId === item.id))) {
      return 'pgm';
    }
    if (pvwOverlays.some((ov) => ov && (ov.id === item.id || ov.sourceLibraryId === item.id))) {
      return 'pvw';
    }
    return 'ready';
  }
  const matchesMediaEntry = (media) => {
    if (!media) return false;
    if (media.id === item.id) return true;
    if (item.cueId && media.id === item.cueId) return true;
    if (item.fileName && media.fileName === item.fileName) return true;
    if (item.type === 'text' && typeof item.id === 'string' && media.id === item.id.replace(/^lib_txt_/, 'txt_')) return true;
    if (item.url && media.url && media.url === item.url) return true;
    if (item.originalUrl && media.originalUrl && media.originalUrl === item.originalUrl) return true;
    return false;
  };
  if (matchesMediaEntry(s.activeMedia)) {
    return 'pgm';
  }
  if (matchesMediaEntry(s.pvwMedia)) {
    return 'pvw';
  }
  return 'ready';
}

/**
 * 跨「當日流程隊列 (pptPool)」與「永久常用素材池 (libraryPool)」查找簡報物件
 */
export function findPptDeckAcrossPools(state, deckId) {
  if (!state || !deckId) return null;
  const targetId = String(deckId);
  const fromFlow = (Array.isArray(state.pptPool) ? state.pptPool : []).find(
    (d) => d && (d.id === targetId || d.fileName === targetId)
  );
  if (fromFlow) return fromFlow;

  const fromDocFlow = (Array.isArray(state.docPool) ? state.docPool : []).find(
    (d) => d && (d.id === targetId || d.fileName === targetId)
  );
  if (fromDocFlow) return fromDocFlow;

  const fromLib = (Array.isArray(state.libraryPool) ? state.libraryPool : []).find(
    (d) =>
      d &&
      (d.type === 'ppt' || d.type === 'pdf' || d.type === 'word') &&
      (d.id === targetId || d.rawDeckId === targetId || d.fileName === targetId)
  );
  return fromLib || null;
}

/**
 * 解析「📑 PPT 快選改字」分頁當前應綁定的槽位、簡報母本與全頁縮圖清單 (0-DOM)
 * - 支援從左欄流程隊列 (pptPool) 或右下素材池 / 6 宮格 (libraryPool: lib_ppt_*) 載入之簡報
 * - 若 preferredSlot 當前無簡報，自動智慧回退至另一槽位的簡報
 */
export function resolveActivePptForDock(state, preferredSlot = 'pvw') {
  const safePref = preferredSlot === 'pgm' ? 'pgm' : 'pvw';
  if (!state || typeof state !== 'object') {
    return { slot: safePref, slotState: null, deck: null, slides: [], currentSlide: 1, totalSlides: 0 };
  }

  let slot = safePref;
  let slotState = slot === 'pgm' ? state.pgm : state.pvw;

  if (!slotState || !slotState.deckId || slotState.type === 'empty') {
    const altSlot = slot === 'pvw' ? 'pgm' : 'pvw';
    const altState = altSlot === 'pgm' ? state.pgm : state.pvw;
    if (altState && altState.deckId && altState.type !== 'empty') {
      slot = altSlot;
      slotState = altState;
    }
  }

  const deck = (slotState && slotState.deckId && slotState.type !== 'empty')
    ? findPptDeckAcrossPools(state, slotState.deckId)
    : null;

  if (!deck || !slotState) {
    return { slot, slotState: null, deck: null, slides: [], currentSlide: 1, totalSlides: 0 };
  }

  const currentSlide = Math.max(1, Math.trunc(Number(slotState.currentSlide) || 1));
  const rawTotal = Number(deck.slideCount || (Array.isArray(deck.slides) ? deck.slides.length : 1));
  const totalSlides = Math.max(1, Number.isFinite(rawTotal) ? Math.trunc(rawTotal) : 1);

  const isLibDeck = Boolean(
    deck.isLibraryItem ||
    String(deck.id || '').startsWith('lib_ppt_') ||
    String(deck.id || '').startsWith('lib_pdf_') ||
    String(deck.id || '').startsWith('lib_word_')
  );
  const rawDeckId = deck.rawDeckId || String(deck.id || '').replace(/^lib_(?:ppt|pdf|word)_/, '');

  const slides = Array.isArray(deck.slides) && deck.slides.length > 0
    ? deck.slides
    : Array.from({ length: totalSlides }, (_, idx) => ({
      index: idx + 1,
      previewUrl: isLibDeck
        ? `/media-pool/previews/${encodeURIComponent(rawDeckId)}/slide-${idx + 1}.png`
        : `/previews/${encodeURIComponent(deck.id)}/slide-${idx + 1}.png`
    }));

  return {
    slot,
    slotState,
    deck,
    slides,
    currentSlide,
    totalSlides
  };
}

/**
 * 依據流程隊列項目匹配永久常用素材池中既有項目，避免拖入快捷盤時重複複製雙胞胎 (0-DOM)
 */
export function findMatchingLibraryItemForFlow({
  libraryItems = [],
  type = '',
  id = '',
  flowItem = null
} = {}) {
  const list = Array.isArray(libraryItems) ? libraryItems : [];
  const safeType = String(type || '').trim();
  const safeId = String(id || '').trim();
  if (!safeType || !safeId || list.length === 0) return null;

  const prefixMap = {
    image: 'lib_img_',
    video: 'lib_vid_',
    audio: 'lib_aud_',
    ppt: 'lib_ppt_',
    pdf: 'lib_pdf_',
    word: 'lib_word_'
  };

  if (safeType === 'pdf' || safeType === 'word') {
    const prefixedById = `lib_${safeId}`;
    const prefixedByType = `${prefixMap[safeType]}${safeId}`;
    const flowFileName = flowItem && typeof flowItem.fileName === 'string' ? flowItem.fileName : '';
    return list.find((it) => {
      if (!it || it.type !== safeType) return false;
      if (it.id === safeId || it.id === prefixedById || it.id === prefixedByType || it.rawDeckId === safeId) {
        return true;
      }
      if (flowFileName && it.fileName === flowFileName) {
        return true;
      }
      return false;
    }) || null;
  }

  if (safeType === 'ppt') {
    const prefixed = `lib_ppt_${safeId}`;
    const flowFileName = flowItem && typeof flowItem.fileName === 'string' ? flowItem.fileName : '';
    return list.find((it) => {
      if (!it || it.type !== 'ppt') return false;
      if (it.id === safeId || it.id === prefixed || it.rawDeckId === safeId) {
        return true;
      }
      if (flowFileName && it.fileName === flowFileName) {
        return true;
      }
      return false;
    }) || null;
  }

  if (safeType === 'image' || safeType === 'video' || safeType === 'audio') {
    const prefix = prefixMap[safeType];
    const prefixed = `${prefix}${safeId}`;
    const flowFileName = flowItem && typeof flowItem.fileName === 'string' ? flowItem.fileName : '';
    return list.find((it) => {
      if (!it || it.type !== safeType) return false;
      if (it.id === safeId || it.id === prefixed) {
        return true;
      }
      if (flowFileName && it.fileName === flowFileName) {
        return true;
      }
      return false;
    }) || null;
  }

  if (safeType === 'text') {
    const libFromDet = safeId.startsWith('txt_') ? `lib_txt_${safeId.slice(4)}` : '';
    const directHit = list.find((it) => {
      if (!it || it.type !== 'text') return false;
      return it.id === safeId || (libFromDet && it.id === libFromDet);
    });
    if (directHit) return directHit;

    if (flowItem && typeof flowItem === 'object') {
      const flowTitle = typeof flowItem.title === 'string' ? flowItem.title.trim() : '';
      const flowRawText = typeof flowItem.rawText === 'string'
        ? flowItem.rawText
        : (typeof flowItem.textDeck?.rawText === 'string' ? flowItem.textDeck.rawText : null);
      if (flowTitle && flowRawText !== null) {
        return list.find((it) => {
          if (!it || it.type !== 'text') return false;
          const itTitle = typeof it.title === 'string' ? it.title.trim() : '';
          const itRawText = typeof it.textDeck?.rawText === 'string' ? it.textDeck.rawText : '';
          return itTitle === flowTitle && itRawText === flowRawText;
        }) || null;
      }
    }
    return null;
  }

  if (safeType === 'amrtf') {
    const flowUrl = flowItem && typeof flowItem.url === 'string' ? flowItem.url.trim() : '';
    const flowSeries = flowItem && typeof flowItem.seriesId === 'string' ? flowItem.seriesId.trim() : '';
    const flowLesson = flowItem && typeof flowItem.lessonInput === 'string' ? flowItem.lessonInput.trim() : '';
    return list.find((it) => {
      if (!it || it.type !== 'amrtf') return false;
      if (it.id === safeId || it.cueId === safeId) return true;
      if (flowUrl && it.url === flowUrl) return true;
      if (flowSeries && flowLesson && it.seriesId === flowSeries && it.lessonInput === flowLesson) return true;
      return false;
    }) || null;
  }

  if (safeType === 'web') {
    const flowOrig = flowItem && typeof flowItem.originalUrl === 'string' ? flowItem.originalUrl.trim() : '';
    const flowPlay = flowItem && typeof flowItem.playableUrl === 'string' ? flowItem.playableUrl.trim() : '';
    return list.find((it) => {
      if (!it || it.type !== 'web') return false;
      if (it.id === safeId || it.cueId === safeId) return true;
      if (flowOrig && it.originalUrl === flowOrig) return true;
      if (flowPlay && it.playableUrl === flowPlay) return true;
      return false;
    }) || null;
  }

  if (safeType === 'overlay') {
    const srcLibId = flowItem && typeof flowItem.sourceLibraryId === 'string' ? flowItem.sourceLibraryId.trim() : '';
    return list.find((it) => {
      if (!it || it.type !== 'overlay') return false;
      return it.id === safeId || (srcLibId && it.id === srcLibId);
    }) || null;
  }

  return null;
}

