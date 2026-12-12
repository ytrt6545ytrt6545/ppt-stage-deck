// ============================================================================
// ✨ Headless Logic Layer: 頂層疊加素材 (DSK Overlay) 狀態與幾何運算 (0-DOM)
// 嚴格遵循 Physical UI/Logic Decoupling Law：物理禁止引用任何瀏覽器 DOM API
// ============================================================================

import { normalizeOverlayDesign, fitMainSize, ringFraction } from './overlay-design.mjs';

export const OVERLAY_KINDS = Object.freeze(['clock', 'countdown', 'card', 'image', 'ppt-key']);
export const DSK_CHANNEL_IDS = Object.freeze(['dsk1', 'dsk2', 'clk', 'tmr']);
export const DSK_KEY_MODES = Object.freeze(['alpha', 'luma-black', 'luma-white', 'chroma-green']);
export const DSK_AUTO_DURATION_MS = 450;

export const DSK_CHANNEL_META = Object.freeze({
  dsk1: Object.freeze({ channel: 'dsk1', label: 'DSK 1', subLabel: '字幕', kind: 'card' }),
  dsk2: Object.freeze({ channel: 'dsk2', label: 'DSK 2', subLabel: '角標', kind: 'card' }),
  clk: Object.freeze({ channel: 'clk', label: 'CLK', subLabel: '時間', kind: 'clock' }),
  tmr: Object.freeze({ channel: 'tmr', label: 'TMR', subLabel: '倒數', kind: 'countdown' })
});

export const OVERLAY_THEMES = Object.freeze({
  'dark-glass': Object.freeze({
    id: 'dark-glass',
    label: '深色毛玻璃',
    bgRgba: 'rgba(20, 22, 28, 0.84)',
    bgHexArgb: '#D614161C',
    borderRgba: 'rgba(255, 255, 255, 0.18)',
    borderHexArgb: '#2EFFFFFF',
    titleColor: '#FFFFFF',
    subColor: '#D4D4D8',
    accentColor: '#38BDF8',
    shadowBlur: 18
  }),
  'warm-light': Object.freeze({
    id: 'warm-light',
    label: '溫潤暖白卡',
    bgRgba: 'rgba(244, 244, 240, 0.94)',
    bgHexArgb: '#F0F4F4F0',
    borderRgba: 'rgba(24, 24, 27, 0.16)',
    borderHexArgb: '#2818181B',
    titleColor: '#18181B',
    subColor: '#52525B',
    accentColor: '#E11D48',
    shadowBlur: 16
  }),
  'gold-classic': Object.freeze({
    id: 'gold-classic',
    label: '莊嚴黑金框',
    bgRgba: 'rgba(22, 18, 12, 0.90)',
    bgHexArgb: '#E616120C',
    borderRgba: 'rgba(217, 179, 98, 0.72)',
    borderHexArgb: '#B8D9B362',
    titleColor: '#FDE68A',
    subColor: '#F5E7C6',
    accentColor: '#F59E0B',
    shadowBlur: 20
  }),
  'text-shadow': Object.freeze({
    id: 'text-shadow',
    label: '純字無底框',
    bgRgba: 'rgba(0, 0, 0, 0)',
    bgHexArgb: '#00000000',
    borderRgba: 'rgba(0, 0, 0, 0)',
    borderHexArgb: '#00000000',
    titleColor: '#FFFFFF',
    subColor: '#E4E4E7',
    accentColor: '#FBBF24',
    shadowBlur: 10
  })
});

export const SNAP_LINES = Object.freeze([0.04, 0.5, 0.96]);
export const SNAP_RADIUS = 0.015;
export const OVERLAY_AUTO_HIDE_DELAY_MS = 3000;

function toSafeInt(val, fallback) {
  if (val === null || val === undefined || val === '' || typeof val === 'boolean') {
    return fallback;
  }
  const n = Number(val);
  return Number.isFinite(n) ? Math.trunc(n) : fallback;
}

export function clampOverlayCoord(val, fallback = 0.5) {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  const clamped = Math.min(0.98, Math.max(0.02, n));
  return Math.round(clamped * 10000) / 10000;
}

export function clampOverlayScale(val, fallback = 1.0) {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  const clamped = Math.min(2.5, Math.max(0.5, n));
  return Math.round(clamped * 100) / 100;
}

export function clampOverlayOpacity(val, fallback = 1.0) {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  const clamped = Math.min(1.0, Math.max(0.0, n));
  return Math.round(clamped * 1000) / 1000;
}

export function resolveDskChannel(raw = {}) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const explicit = typeof src.channel === 'string' ? src.channel.trim().toLowerCase() : '';
  if (DSK_CHANNEL_IDS.includes(explicit)) return explicit;
  const kind = typeof src.kind === 'string' ? src.kind.trim().toLowerCase() : '';
  if (kind === 'clock' || explicit === 'clock') return 'clk';
  if (kind === 'countdown' || explicit === 'countdown') return 'tmr';
  if (src.pinnedIndependent === true) return 'dsk2';
  return 'dsk1';
}

export function getDefaultOverlayPosition(kindOrChannel) {
  switch (kindOrChannel) {
    case 'clk':
    case 'clock':
      return { xNorm: 0.88, yNorm: 0.08 };
    case 'tmr':
    case 'countdown':
      return { xNorm: 0.5, yNorm: 0.1 };
    case 'dsk2':
      return { xNorm: 0.12, yNorm: 0.08 };
    case 'dsk1':
    case 'card':
    default:
      return { xNorm: 0.5, yNorm: 0.86 };
  }
}

export function resolveOverlaySlotKey(item) {
  return resolveDskChannel(item);
}

export function computeTargetTimeEndsAtMs(targetTimeHHmm = '19:30', nowMs = Date.now()) {
  const safeNow = toSafeInt(nowMs, Date.now());
  const match = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(String(targetTimeHHmm || '').trim());
  const d = new Date(safeNow);
  if (!match) {
    return safeNow + 600000;
  }
  const hh = Math.min(23, Math.max(0, toSafeInt(match[1], 19)));
  const mm = Math.min(59, Math.max(0, toSafeInt(match[2], 30)));
  const ss = Math.min(59, Math.max(0, toSafeInt(match[3], 0)));
  d.setHours(hh, mm, ss, 0);
  let targetMs = d.getTime();
  // 若跨越午夜（例如現在 23:50 設定 00:10），相差超過 12 小時則自動順延至隔日
  if (targetMs < safeNow - 12 * 3600 * 1000) {
    targetMs += 24 * 3600 * 1000;
  }
  return targetMs;
}

export function computeKeyedPixelRgba(r, g, b, a, keyMode = 'alpha') {
  const mode = DSK_KEY_MODES.includes(keyMode) ? keyMode : 'alpha';
  if (mode === 'alpha') {
    return a <= 2 ? [r, g, b, 0] : [r, g, b, a];
  }
  if (mode === 'luma-black') {
    const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    let factor = 1;
    if (lum <= 24) factor = 0;
    else if (lum < 68) factor = (lum - 24) / 44;
    return [r, g, b, Math.round(a * factor)];
  }
  if (mode === 'luma-white') {
    const distWhite = 255 - Math.min(r, g, b);
    let factor = 1;
    if (distWhite <= 18) factor = 0;
    else if (distWhite < 58) factor = (distWhite - 18) / 40;
    return [r, g, b, Math.round(a * factor)];
  }
  // chroma-green
  const maxRb = Math.max(r, b);
  const gDom = g - maxRb;
  let factor = 1;
  let outG = g;
  if (g > 80 && gDom >= 65) {
    factor = 0;
    outG = maxRb;
  } else if (g > 55 && gDom > 25) {
    factor = 1 - ((gDom - 25) / 40);
    outG = Math.min(g, maxRb + 12);
  }
  return [r, outG, b, Math.round(a * factor)];
}

export function applyKeyModeToRgbaBuffer(rgbaBytes, keyMode = 'alpha') {
  if (!rgbaBytes || typeof rgbaBytes.length !== 'number') return rgbaBytes;
  const mode = DSK_KEY_MODES.includes(keyMode) ? keyMode : 'alpha';
  for (let i = 0; i + 3 < rgbaBytes.length; i += 4) {
    const r = rgbaBytes[i];
    const g = rgbaBytes[i + 1];
    const b = rgbaBytes[i + 2];
    const a = rgbaBytes[i + 3];
    if (mode === 'alpha') {
      if (a <= 2) rgbaBytes[i + 3] = 0;
      continue;
    }
    const [nr, ng, nb, na] = computeKeyedPixelRgba(r, g, b, a, mode);
    rgbaBytes[i] = nr;
    rgbaBytes[i + 1] = ng;
    rgbaBytes[i + 2] = nb;
    rgbaBytes[i + 3] = na;
  }
  return rgbaBytes;
}

export function buildPptKeySlideUrls({ rawDeckId = '', isLibraryDeck = false, slideNum = 1 } = {}) {
  const cleanId = String(rawDeckId || '').trim();
  const safeSlide = Math.max(1, toSafeInt(slideNum, 1));
  if (!cleanId) {
    return { slideUrl: '', alphaSlideUrl: '' };
  }
  const prefix = isLibraryDeck ? '/media-pool/previews/' : '/previews/';
  const base = `${prefix}${encodeURIComponent(cleanId)}`;
  return {
    slideUrl: `${base}/slide-${safeSlide}.png`,
    alphaSlideUrl: `${base}/slide-${safeSlide}-alpha.png`
  };
}

function makeDefaultTitle(kind, clockConfig, countdownConfig, cardConfig, channel = 'dsk1', imageConfig = {}, pptKeyConfig = {}) {
  if (kind === 'clock' || channel === 'clk') {
    return clockConfig.format === 'HH:mm:ss' ? '現在時間 (含秒)' : '現在時間';
  }
  if (kind === 'countdown' || channel === 'tmr') {
    if (countdownConfig.mode === 'targetTime') {
      return `倒數至 ${countdownConfig.targetTimeHHmm}`;
    }
    const mins = Math.floor(countdownConfig.durationSec / 60);
    const secs = countdownConfig.durationSec % 60;
    return secs > 0 ? `倒數 ${mins}分${secs}秒` : `倒數 ${mins}分鐘`;
  }
  if (kind === 'image') {
    if (imageConfig.imageUrl) {
      const seg = String(imageConfig.imageUrl).split('/').pop() || '';
      try {
        const clean = decodeURIComponent(seg).replace(/\.[^.]+$/, '');
        if (clean) return clean.slice(0, 60);
      } catch { }
    }
    return '圖片疊加';
  }
  if (kind === 'ppt-key') {
    const deckLabel = pptKeyConfig.deckTitle || pptKeyConfig.rawDeckId || pptKeyConfig.deckId || 'PPT 字幕';
    return `${deckLabel} P.${pptKeyConfig.currentSlide || 1}`.slice(0, 72);
  }
  if (cardConfig.heading || cardConfig.subheading) {
    return cardConfig.heading || cardConfig.subheading;
  }
  return channel === 'dsk2' ? '常駐角標' : '現場字卡';
}

const DESIGN_KINDS = ['clock', 'countdown', 'card'];

export function normalizeOverlayItem(raw = {}, { nowMs = Date.now(), resetTimer = false } = {}) {
  const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const safeNow = toSafeInt(nowMs, Date.now());
  const channel = resolveDskChannel(src);
  let kind = DSK_CHANNEL_META[channel]?.kind || 'card';
  if (channel === 'dsk1' || channel === 'dsk2') {
    kind = ['card', 'image', 'ppt-key'].includes(src.kind) ? src.kind : 'card';
  }
  const defPos = getDefaultOverlayPosition(channel);

  const id = typeof src.id === 'string' && src.id.trim()
    ? src.id.trim().slice(0, 96)
    : `ovl_${safeNow}_${Math.random().toString(36).slice(2, 6)}`;

  const theme = Object.prototype.hasOwnProperty.call(OVERLAY_THEMES, src.theme)
    ? src.theme
    : 'dark-glass';

  const rawClock = src.clockConfig && typeof src.clockConfig === 'object' ? src.clockConfig : {};
  const clockConfig = {
    format: rawClock.format === 'HH:mm:ss' ? 'HH:mm:ss' : 'HH:mm',
    showWeekday: Boolean(rawClock.showWeekday)
  };

  const rawCd = src.countdownConfig && typeof src.countdownConfig === 'object' ? src.countdownConfig : {};
  const cdMode = rawCd.mode === 'targetTime' ? 'targetTime' : 'duration';
  const durationSec = Math.max(1, Math.min(86400, toSafeInt(rawCd.durationSec, 600)));
  const targetMatch = /^(\d{1,2}):(\d{2})$/.exec(String(rawCd.targetTimeHHmm || '').trim());
  const targetTimeHHmm = targetMatch
    ? `${String(Math.min(23, Math.max(0, toSafeInt(targetMatch[1], 19)))).padStart(2, '0')}:${String(Math.min(59, Math.max(0, toSafeInt(targetMatch[2], 30)))).padStart(2, '0')}`
    : '19:30';

  const paused = resetTimer ? false : Boolean(rawCd.paused);
  let endsAtMs = toSafeInt(rawCd.endsAtMs, 0);
  let remainingMsWhenPaused = Math.max(0, toSafeInt(rawCd.remainingMsWhenPaused, durationSec * 1000));
  let zeroReachedAtMs = rawCd.zeroReachedAtMs === null || rawCd.zeroReachedAtMs === undefined
    ? null
    : toSafeInt(rawCd.zeroReachedAtMs, null);

  let totalMs = Math.max(0, toSafeInt(rawCd.totalMs, 0));

  if (kind === 'countdown') {
    if (resetTimer || (!paused && endsAtMs <= 0)) {
      endsAtMs = cdMode === 'targetTime'
        ? computeTargetTimeEndsAtMs(targetTimeHHmm, safeNow)
        : safeNow + durationSec * 1000;
      remainingMsWhenPaused = Math.max(0, endsAtMs - safeNow);
      totalMs = remainingMsWhenPaused;
      zeroReachedAtMs = null;
    }
  } else {
    endsAtMs = 0;
    remainingMsWhenPaused = 0;
    totalMs = 0;
    zeroReachedAtMs = null;
  }

  const countdownConfig = {
    mode: cdMode,
    durationSec,
    targetTimeHHmm,
    endsAtMs,
    paused,
    remainingMsWhenPaused,
    totalMs,
    zeroText: typeof rawCd.zeroText === 'string' ? rawCd.zeroText.trim().slice(0, 80) : '',
    autoHideOnZero: Boolean(rawCd.autoHideOnZero),
    zeroReachedAtMs
  };

  const rawCard = src.cardConfig && typeof src.cardConfig === 'object' ? src.cardConfig : {};
  const defaultAlign = channel === 'dsk2' ? 'left' : 'center';
  const align = ['left', 'center', 'right'].includes(rawCard.align) ? rawCard.align : defaultAlign;
  const cardConfig = {
    heading: typeof rawCard.heading === 'string' ? rawCard.heading.trim().slice(0, 120) : '',
    subheading: typeof rawCard.subheading === 'string' ? rawCard.subheading.trim().slice(0, 180) : '',
    align
  };

  const rawImg = src.imageConfig && typeof src.imageConfig === 'object' ? src.imageConfig : {};
  const imageConfig = {
    imageId: typeof rawImg.imageId === 'string' ? rawImg.imageId.trim().slice(0, 120) : '',
    imageUrl: typeof rawImg.imageUrl === 'string' ? rawImg.imageUrl.trim().slice(0, 512) : '',
    fitFullscreen: rawImg.fitFullscreen !== false
  };

  const rawPpt = src.pptKeyConfig && typeof src.pptKeyConfig === 'object' ? src.pptKeyConfig : {};
  const pptDeckId = typeof rawPpt.deckId === 'string' ? rawPpt.deckId.trim().slice(0, 120) : '';
  const pptRawDeckId = typeof rawPpt.rawDeckId === 'string' && rawPpt.rawDeckId.trim()
    ? rawPpt.rawDeckId.trim().slice(0, 120)
    : pptDeckId.replace(/^lib_ppt_/, '');
  const pptTotalSlides = Math.max(1, toSafeInt(rawPpt.totalSlides, 1));
  const pptCurrentSlide = Math.min(pptTotalSlides, Math.max(1, toSafeInt(rawPpt.currentSlide, 1)));
  const isLibDeck = Boolean(rawPpt.isLibraryDeck || pptDeckId.startsWith('lib_ppt_'));
  const hasAlphaFiles = Boolean(rawPpt.hasAlphaFiles);
  const builtUrls = buildPptKeySlideUrls({
    rawDeckId: pptRawDeckId,
    isLibraryDeck: isLibDeck,
    slideNum: pptCurrentSlide
  });
  const pptKeyConfig = {
    deckId: pptDeckId,
    rawDeckId: pptRawDeckId,
    deckTitle: typeof rawPpt.deckTitle === 'string' ? rawPpt.deckTitle.trim().slice(0, 80) : '',
    isLibraryDeck: isLibDeck,
    hasAlphaFiles,
    currentSlide: pptCurrentSlide,
    totalSlides: pptTotalSlides,
    slideUrl: typeof rawPpt.slideUrl === 'string' && rawPpt.slideUrl.trim()
      ? rawPpt.slideUrl.trim().slice(0, 512)
      : builtUrls.slideUrl,
    alphaSlideUrl: typeof rawPpt.alphaSlideUrl === 'string'
      ? rawPpt.alphaSlideUrl.trim().slice(0, 512)
      : (hasAlphaFiles ? builtUrls.alphaSlideUrl : ''),
    fitFullscreen: rawPpt.fitFullscreen !== false
  };

  const rawKeyMode = src.keyMode || rawImg.keyMode || rawPpt.keyMode || 'alpha';
  const keyMode = DSK_KEY_MODES.includes(rawKeyMode) ? rawKeyMode : 'alpha';

  const pinnedIndependent = channel === 'dsk2';
  const autoClearOnCut = Boolean(src.autoClearOnCut);
  const title = typeof src.title === 'string' && src.title.trim()
    ? src.title.trim().slice(0, 80)
    : makeDefaultTitle(kind, clockConfig, countdownConfig, cardConfig, channel, imageConfig, pptKeyConfig);

  const sourceLibraryId = typeof src.sourceLibraryId === 'string' && src.sourceLibraryId.trim()
    ? src.sourceLibraryId.trim()
    : null;

  const base = {
    id,
    channel,
    kind,
    keyMode,
    title,
    pinnedIndependent,
    autoClearOnCut,
    xNorm: clampOverlayCoord(src.xNorm, defPos.xNorm),
    yNorm: clampOverlayCoord(src.yNorm, defPos.yNorm),
    scale: clampOverlayScale(src.scale, 1.0),
    opacity: clampOverlayOpacity(src.opacity, 1.0),
    theme,
    visible: src.visible !== false,
    sourceLibraryId,
    clockConfig,
    countdownConfig,
    cardConfig,
    imageConfig,
    pptKeyConfig,
    design: normalizeOverlayDesign(DESIGN_KINDS.includes(kind) ? src.design : null, kind)
  };
  base.slotKey = channel;
  return base;
}

export function computeSnappedOverlayPosition({
  xNorm = 0.5,
  yNorm = 0.5,
  disableSnap = false,
  snapRadius = SNAP_RADIUS
} = {}) {
  const cx = clampOverlayCoord(xNorm, 0.5);
  const cy = clampOverlayCoord(yNorm, 0.5);
  if (disableSnap) {
    return { xNorm: cx, yNorm: cy, snapX: null, snapY: null };
  }

  const radius = Number.isFinite(Number(snapRadius)) && Number(snapRadius) > 0
    ? Number(snapRadius)
    : SNAP_RADIUS;

  let outX = cx;
  let snapX = null;
  let bestDx = radius + 1;
  for (const line of SNAP_LINES) {
    const d = Math.abs(cx - line);
    if (d <= radius && d < bestDx) {
      bestDx = d;
      outX = line;
      snapX = line;
    }
  }

  let outY = cy;
  let snapY = null;
  let bestDy = radius + 1;
  for (const line of SNAP_LINES) {
    const d = Math.abs(cy - line);
    if (d <= radius && d < bestDy) {
      bestDy = d;
      outY = line;
      snapY = line;
    }
  }

  return {
    xNorm: clampOverlayCoord(outX, cx),
    yNorm: clampOverlayCoord(outY, cy),
    snapX,
    snapY
  };
}

export function formatMmSs(totalSeconds) {
  const sec = Math.max(0, toSafeInt(totalSeconds, 0));
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  if (h > 0) {
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function formatLiveClockDisplay(clockConfig = {}, nowMs = Date.now()) {
  const cfg = clockConfig && typeof clockConfig === 'object' ? clockConfig : {};
  const d = new Date(toSafeInt(nowMs, Date.now()));
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const ss = String(d.getSeconds()).padStart(2, '0');
  const mainText = cfg.format === 'HH:mm:ss' ? `${hh}:${mm}:${ss}` : `${hh}:${mm}`;
  let subText = '';
  if (cfg.showWeekday) {
    const days = ['週日', '週一', '週二', '週三', '週四', '週五', '週六'];
    subText = `${d.getMonth() + 1}/${d.getDate()} ${days[d.getDay()] || ''}`;
  }
  return { mainText, subText };
}

export function evaluateCountdownSnapshot(item, nowMs = Date.now()) {
  const safeNow = toSafeInt(nowMs, Date.now());
  const cd = item?.countdownConfig || {};
  const isPaused = Boolean(cd.paused);
  const rawRemaining = isPaused
    ? Math.max(0, toSafeInt(cd.remainingMsWhenPaused, 0))
    : Math.max(0, toSafeInt(cd.endsAtMs, 0) - safeNow);

  const isZero = rawRemaining <= 0;
  let zeroReachedAtMs = cd.zeroReachedAtMs ?? null;
  if (isZero && !isPaused && zeroReachedAtMs === null) {
    zeroReachedAtMs = safeNow;
  }

  let displayText = '00:00';
  if (!isZero) {
    const ceilSec = Math.ceil(rawRemaining / 1000);
    displayText = formatMmSs(ceilSec);
  } else if (typeof cd.zeroText === 'string' && cd.zeroText.trim()) {
    displayText = cd.zeroText.trim();
  }

  const shouldAutoRemove = Boolean(
    isZero &&
    !isPaused &&
    cd.autoHideOnZero &&
    zeroReachedAtMs !== null &&
    (safeNow - zeroReachedAtMs) >= OVERLAY_AUTO_HIDE_DELAY_MS
  );

  let subText = '';
  if (isPaused) {
    subText = '已暫停';
  } else if (cd.mode === 'targetTime' && cd.targetTimeHHmm && !isZero) {
    subText = `目標 ${cd.targetTimeHHmm}`;
  }

  return {
    remainingMs: rawRemaining,
    displayText,
    subText,
    isZero,
    isPaused,
    zeroReachedAtMs,
    shouldAutoRemove
  };
}

export function buildOverlayRenderModel(item, nowMs = Date.now()) {
  const norm = normalizeOverlayItem(item, { nowMs });
  const theme = OVERLAY_THEMES[norm.theme] || OVERLAY_THEMES['dark-glass'];
  const extraFlags = {
    channel: norm.channel,
    opacity: clampOverlayOpacity(item?.opacity, norm.opacity),
    onAir: Boolean(item?.onAir),
    tie: Boolean(item?.tie)
  };

  if (norm.kind === 'clock') {
    const { mainText, subText } = formatLiveClockDisplay(norm.clockConfig, nowMs);
    return {
      ...norm,
      ...extraFlags,
      themeSpec: theme,
      mainText,
      subText,
      align: 'center',
      isZero: false,
      isPaused: false,
      mainSize: fitMainSize(mainText, norm.design),
      progress: 1
    };
  }

  if (norm.kind === 'countdown') {
    const snap = evaluateCountdownSnapshot(norm, nowMs);
    return {
      ...norm,
      ...extraFlags,
      themeSpec: theme,
      mainText: snap.displayText,
      subText: snap.subText,
      align: 'center',
      isZero: snap.isZero,
      isPaused: snap.isPaused,
      remainingMs: snap.remainingMs,
      mainSize: fitMainSize(snap.displayText, norm.design),
      progress: ringFraction(snap.remainingMs, norm.countdownConfig.totalMs)
    };
  }

  if (norm.kind === 'image') {
    return {
      ...norm,
      ...extraFlags,
      themeSpec: theme,
      mediaUrl: norm.imageConfig.imageUrl,
      fitFullscreen: norm.imageConfig.fitFullscreen,
      keyMode: norm.keyMode,
      mainText: norm.title || '圖片疊加',
      subText: norm.keyMode === 'alpha' ? '' : norm.keyMode,
      align: 'center',
      isZero: false,
      isPaused: false
    };
  }

  if (norm.kind === 'ppt-key') {
    const ppt = norm.pptKeyConfig;
    const useAlpha = norm.keyMode === 'alpha' && Boolean(ppt.alphaSlideUrl);
    const mediaUrl = useAlpha ? ppt.alphaSlideUrl : ppt.slideUrl;
    const deckLabel = ppt.deckTitle || ppt.rawDeckId || norm.title || 'PPT 字幕';
    return {
      ...norm,
      ...extraFlags,
      themeSpec: theme,
      mediaUrl,
      fallbackMediaUrl: ppt.slideUrl,
      fitFullscreen: ppt.fitFullscreen,
      keyMode: norm.keyMode,
      mainText: `${deckLabel} (${ppt.currentSlide}/${ppt.totalSlides})`,
      subText: norm.keyMode === 'alpha' ? '' : norm.keyMode,
      align: 'center',
      isZero: false,
      isPaused: false
    };
  }

  return {
    ...norm,
    ...extraFlags,
    themeSpec: theme,
    mainText: norm.cardConfig.heading || norm.title || (norm.channel === 'dsk2' ? '常駐角標' : '現場字卡'),
    subText: norm.cardConfig.subheading || '',
    align: norm.cardConfig.align || (norm.channel === 'dsk2' ? 'left' : 'center'),
    isZero: false,
    isPaused: false
  };
}

export function upsertOverlayToCollection(list = [], rawItem = {}, nowMs = Date.now(), { resetTimer = true } = {}) {
  const cur = Array.isArray(list) ? structuredClone(list) : [];
  const normalized = normalizeOverlayItem(rawItem, { nowMs, resetTimer });
  const next = cur.filter(
    (ov) => ov && ov.id !== normalized.id && resolveOverlaySlotKey(ov) !== normalized.slotKey
  );
  next.push(normalized);
  return next;
}

export function removeOverlayFromCollection(list = [], targetKeyOrId = '') {
  const key = String(targetKeyOrId || '').trim();
  if (!key) return Array.isArray(list) ? structuredClone(list) : [];
  const cur = Array.isArray(list) ? structuredClone(list) : [];
  return cur.filter(
    (ov) => ov && ov.id !== key && resolveOverlaySlotKey(ov) !== key && ov.sourceLibraryId !== key
  );
}

export function toggleOverlayInCollection(list = [], rawItem = {}, nowMs = Date.now()) {
  const cur = Array.isArray(list) ? structuredClone(list) : [];
  const normalized = normalizeOverlayItem(rawItem, { nowMs, resetTimer: true });
  const existing = cur.find(
    (ov) =>
      ov &&
      (ov.id === normalized.id ||
        (normalized.sourceLibraryId &&
          (ov.sourceLibraryId === normalized.sourceLibraryId || ov.id === normalized.sourceLibraryId)))
  );
  if (existing) {
    return {
      active: false,
      overlays: cur.filter((ov) => ov && ov.id !== existing.id)
    };
  }
  return {
    active: true,
    overlays: upsertOverlayToCollection(cur, normalized, nowMs, { resetTimer: true })
  };
}

export function updateOverlayTransformInCollection(
  list = [],
  targetId = '',
  { xNorm, yNorm, scale } = {},
  { disableSnap = false } = {}
) {
  const cur = Array.isArray(list) ? structuredClone(list) : [];
  const key = String(targetId || '').trim();
  if (!key) return cur;

  return cur.map((ov) => {
    if (!ov || (ov.id !== key && resolveOverlaySlotKey(ov) !== key)) return ov;
    const next = { ...ov };
    if (xNorm !== undefined || yNorm !== undefined) {
      const snapped = computeSnappedOverlayPosition({
        xNorm: xNorm !== undefined ? xNorm : next.xNorm,
        yNorm: yNorm !== undefined ? yNorm : next.yNorm,
        disableSnap
      });
      next.xNorm = snapped.xNorm;
      next.yNorm = snapped.yNorm;
    }
    if (scale !== undefined) {
      next.scale = clampOverlayScale(scale, next.scale);
    }
    return next;
  });
}

export function updateOverlayPatchInCollection(list = [], targetId = '', patch = {}, nowMs = Date.now()) {
  const cur = Array.isArray(list) ? structuredClone(list) : [];
  const key = String(targetId || '').trim();
  const safePatch = patch && typeof patch === 'object' ? patch : {};
  if (!key) return cur;

  return cur.map((ov) => {
    if (!ov || (ov.id !== key && resolveOverlaySlotKey(ov) !== key)) return ov;
    const merged = {
      ...ov,
      ...safePatch,
      id: ov.id,
      kind: ov.kind,
      clockConfig: safePatch.clockConfig ? { ...ov.clockConfig, ...safePatch.clockConfig } : ov.clockConfig,
      countdownConfig: safePatch.countdownConfig
        ? { ...ov.countdownConfig, ...safePatch.countdownConfig }
        : ov.countdownConfig,
      cardConfig: safePatch.cardConfig ? { ...ov.cardConfig, ...safePatch.cardConfig } : ov.cardConfig
    };
    return normalizeOverlayItem(merged, { nowMs, resetTimer: false });
  });
}

export function adjustCountdownInCollection(list = [], targetId = '', { command = '', deltaSec = 0 } = {}, nowMs = Date.now()) {
  const cur = Array.isArray(list) ? structuredClone(list) : [];
  const safeNow = toSafeInt(nowMs, Date.now());
  const key = String(targetId || '').trim();

  return cur.map((ov) => {
    if (!ov || ov.kind !== 'countdown') return ov;
    if (key && ov.id !== key && resolveOverlaySlotKey(ov) !== key) return ov;

    const cd = { ...(ov.countdownConfig || {}) };
    if (command === 'pause') {
      if (!cd.paused) {
        cd.remainingMsWhenPaused = Math.max(0, toSafeInt(cd.endsAtMs, 0) - safeNow);
        cd.paused = true;
      }
    } else if (command === 'resume') {
      if (cd.paused) {
        cd.endsAtMs = safeNow + Math.max(0, toSafeInt(cd.remainingMsWhenPaused, 0));
        cd.paused = false;
        if (cd.endsAtMs > safeNow) cd.zeroReachedAtMs = null;
      }
    } else if (command === 'toggle_pause') {
      if (cd.paused) {
        cd.endsAtMs = safeNow + Math.max(0, toSafeInt(cd.remainingMsWhenPaused, 0));
        cd.paused = false;
        if (cd.endsAtMs > safeNow) cd.zeroReachedAtMs = null;
      } else {
        cd.remainingMsWhenPaused = Math.max(0, toSafeInt(cd.endsAtMs, 0) - safeNow);
        cd.paused = true;
      }
    } else if (command === 'add_seconds') {
      const addMs = toSafeInt(deltaSec, 0) * 1000;
      if (cd.paused) {
        cd.remainingMsWhenPaused = Math.max(0, toSafeInt(cd.remainingMsWhenPaused, 0) + addMs);
        if (cd.remainingMsWhenPaused > 0) cd.zeroReachedAtMs = null;
      } else {
        const base = Math.max(safeNow, toSafeInt(cd.endsAtMs, safeNow));
        cd.endsAtMs = Math.max(safeNow, base + addMs);
        cd.zeroReachedAtMs = cd.endsAtMs > safeNow ? null : cd.zeroReachedAtMs;
      }
    } else if (command === 'reset') {
      return normalizeOverlayItem(ov, { nowMs: safeNow, resetTimer: true });
    }

    return normalizeOverlayItem({ ...ov, countdownConfig: cd }, { nowMs: safeNow, resetTimer: false });
  });
}

export function applyCutToOverlays({ pvwOverlays = [], pgmOverlays = [], nowMs = Date.now() } = {}) {
  const safeNow = toSafeInt(nowMs, Date.now());
  const curPgm = Array.isArray(pgmOverlays) ? structuredClone(pgmOverlays) : [];
  const curPvw = Array.isArray(pvwOverlays) ? structuredClone(pvwOverlays) : [];

  // 先撤除有勾選「隨 CUT 自動撤下」的舊 PGM 疊加層
  let nextPgm = curPgm.filter((ov) => ov && !ov.autoClearOnCut);

  // 再將 PVW 預備好的疊加層推上 PGM（重啟倒數目標時刻計算）
  for (const pvwItem of curPvw) {
    if (!pvwItem) continue;
    nextPgm = upsertOverlayToCollection(nextPgm, pvwItem, safeNow, { resetTimer: true });
  }

  return {
    pvwOverlays: [],
    pgmOverlays: nextPgm
  };
}

export function pushPvwOverlaysToPgm({ pvwOverlays = [], pgmOverlays = [], nowMs = Date.now() } = {}) {
  const safeNow = toSafeInt(nowMs, Date.now());
  let nextPgm = Array.isArray(pgmOverlays) ? structuredClone(pgmOverlays) : [];
  const curPvw = Array.isArray(pvwOverlays) ? structuredClone(pvwOverlays) : [];
  if (curPvw.length === 0) {
    return { pvwOverlays: [], pgmOverlays: nextPgm };
  }
  for (const pvwItem of curPvw) {
    if (!pvwItem) continue;
    nextPgm = upsertOverlayToCollection(nextPgm, pvwItem, safeNow, { resetTimer: true });
  }
  return {
    pvwOverlays: [],
    pgmOverlays: nextPgm
  };
}

export function tickAndPruneOverlays(list = [], nowMs = Date.now()) {
  const safeNow = toSafeInt(nowMs, Date.now());
  const cur = Array.isArray(list) ? list : [];
  if (cur.length === 0) {
    return { overlays: [], changed: false };
  }

  let changed = false;
  const next = [];
  for (const ov of cur) {
    if (!ov) continue;
    if (ov.kind !== 'countdown') {
      next.push(ov);
      continue;
    }
    const snap = evaluateCountdownSnapshot(ov, safeNow);
    if (snap.shouldAutoRemove) {
      changed = true;
      continue;
    }
    const prevZeroAt = ov.countdownConfig?.zeroReachedAtMs ?? null;
    if (snap.zeroReachedAtMs !== prevZeroAt) {
      changed = true;
      const cloned = structuredClone(ov);
      cloned.countdownConfig.zeroReachedAtMs = snap.zeroReachedAtMs;
      next.push(cloned);
    } else {
      next.push(ov);
    }
  }

  return {
    overlays: changed ? structuredClone(next) : structuredClone(cur),
    changed
  };
}

export function findOverlayInCollection(list = [], targetId = '') {
  const key = String(targetId || '').trim();
  if (!key || !Array.isArray(list)) return null;
  return list.find(
    (ov) => ov && (ov.id === key || ov.sourceLibraryId === key || resolveOverlaySlotKey(ov) === key)
  ) || null;
}

// ============================================================================
// 🎛️ 100% 純種 Blackmagic ATEM DSK 四軌硬體狀態引擎 (DSK 1 / DSK 2 / CLK / TMR)
// ============================================================================

function makeFallbackChannelItem(channel, nowMs = Date.now()) {
  if (channel === 'clk') {
    return normalizeOverlayItem({ id: 'dsk_clk_default', channel: 'clk', kind: 'clock' }, { nowMs });
  }
  if (channel === 'tmr') {
    return normalizeOverlayItem({
      id: 'dsk_tmr_default',
      channel: 'tmr',
      kind: 'countdown',
      countdownConfig: { mode: 'duration', durationSec: 600 }
    }, { nowMs, resetTimer: true });
  }
  if (channel === 'dsk2') {
    return normalizeOverlayItem({
      id: 'dsk_dsk2_default',
      channel: 'dsk2',
      kind: 'card',
      cardConfig: { heading: '常駐角標', subheading: '', align: 'left' }
    }, { nowMs });
  }
  return normalizeOverlayItem({
    id: 'dsk_dsk1_default',
    channel: 'dsk1',
    kind: 'card',
    cardConfig: { heading: '現場字卡', subheading: '', align: 'center' }
  }, { nowMs });
}

export function createInitialDskChannels(nowMs = Date.now()) {
  const safeNow = toSafeInt(nowMs, Date.now());
  return {
    dsk1: {
      channel: 'dsk1',
      label: 'DSK 1',
      subLabel: '字幕',
      item: null,
      onAir: false,
      tie: false,
      opacity: 1.0,
      autoTransition: null
    },
    dsk2: {
      channel: 'dsk2',
      label: 'DSK 2',
      subLabel: '角標',
      item: null,
      onAir: false,
      tie: false,
      opacity: 1.0,
      autoTransition: null
    },
    clk: {
      channel: 'clk',
      label: 'CLK',
      subLabel: '時間',
      item: makeFallbackChannelItem('clk', safeNow),
      onAir: false,
      tie: false,
      opacity: 1.0,
      autoTransition: null
    },
    tmr: {
      channel: 'tmr',
      label: 'TMR',
      subLabel: '倒數',
      item: makeFallbackChannelItem('tmr', safeNow),
      onAir: false,
      tie: false,
      opacity: 1.0,
      autoTransition: null
    }
  };
}

export function normalizeDskChannels(rawChannels, nowMs = Date.now()) {
  const base = createInitialDskChannels(nowMs);
  if (!rawChannels || typeof rawChannels !== 'object') return base;
  for (const chId of DSK_CHANNEL_IDS) {
    const src = rawChannels[chId];
    if (!src || typeof src !== 'object') continue;
    const item = src.item
      ? normalizeOverlayItem({ ...src.item, channel: chId }, { nowMs, resetTimer: false })
      : base[chId].item;
    const autoTr = src.autoTransition && typeof src.autoTransition === 'object'
      ? {
          fromOpacity: clampOverlayOpacity(src.autoTransition.fromOpacity, 0),
          toOpacity: clampOverlayOpacity(src.autoTransition.toOpacity, 1),
          targetOnAir: Boolean(src.autoTransition.targetOnAir),
          startMs: toSafeInt(src.autoTransition.startMs, nowMs),
          durationMs: Math.max(50, toSafeInt(src.autoTransition.durationMs, DSK_AUTO_DURATION_MS))
        }
      : null;
    base[chId] = {
      channel: chId,
      label: DSK_CHANNEL_META[chId].label,
      subLabel: DSK_CHANNEL_META[chId].subLabel,
      item,
      onAir: Boolean(src.onAir),
      tie: Boolean(src.tie),
      opacity: clampOverlayOpacity(src.opacity, 1.0),
      autoTransition: autoTr
    };
  }
  return base;
}

export function deriveOverlaysFromDskChannels(dskChannels, nowMs = Date.now()) {
  const safeChannels = normalizeDskChannels(dskChannels, nowMs);
  const pgmOverlays = [];
  const pvwOverlays = [];

  for (const chId of DSK_CHANNEL_IDS) {
    const ch = safeChannels[chId];
    if (!ch || !ch.item) continue;

    const baseItem = {
      ...structuredClone(ch.item),
      channel: chId,
      slotKey: chId,
      pinnedIndependent: chId === 'dsk2',
      tie: Boolean(ch.tie)
    };
    const isAutoActive = Boolean(ch.autoTransition);
    const isOnAirOrTransitioning = Boolean(ch.onAir) || isAutoActive;

    if (isOnAirOrTransitioning) {
      pgmOverlays.push({
        ...structuredClone(baseItem),
        onAir: Boolean(ch.onAir),
        opacity: clampOverlayOpacity(ch.opacity, 1.0)
      });
    }

    const effectiveOnAir = isAutoActive ? Boolean(ch.autoTransition.targetOnAir) : Boolean(ch.onAir);
    const showOnPvw = effectiveOnAir !== Boolean(ch.tie);
    if (showOnPvw) {
      pvwOverlays.push({
        ...structuredClone(baseItem),
        onAir: effectiveOnAir,
        opacity: 1.0
      });
    }
  }

  return { pgmOverlays, pvwOverlays };
}

/**
 * 非「重新起算」的更新（換樣式、改歸零文字、拖位置…）不得動到正在跑的倒數：
 * 時間設定與執行狀態一律沿用通道上的現值，呼叫端帶來的草稿計時值不算數。
 */
function carryOverRunningTimer(prevItem, rawItem) {
  const prev = prevItem?.countdownConfig;
  if (prevItem?.kind !== 'countdown' || !prev || !rawItem || rawItem.id !== prevItem.id) return rawItem;
  if (!(Number(prev.endsAtMs) > 0)) return rawItem;
  return {
    ...rawItem,
    countdownConfig: {
      ...rawItem.countdownConfig,
      mode: prev.mode,
      durationSec: prev.durationSec,
      targetTimeHHmm: prev.targetTimeHHmm,
      endsAtMs: prev.endsAtMs,
      totalMs: prev.totalMs,
      paused: prev.paused,
      remainingMsWhenPaused: prev.remainingMsWhenPaused,
      zeroReachedAtMs: prev.zeroReachedAtMs
    }
  };
}
export function loadItemIntoDskChannel(
  dskChannels,
  rawItem = {},
  { channel = null, nowMs = Date.now(), resetTimer = false } = {}
) {
  const safeNow = toSafeInt(nowMs, Date.now());
  const next = normalizeDskChannels(dskChannels, safeNow);
  const targetCh = DSK_CHANNEL_IDS.includes(channel) ? channel : resolveDskChannel(rawItem);
  const ch = next[targetCh];
  const source = resetTimer ? rawItem : carryOverRunningTimer(ch.item, rawItem);

  const normalized = normalizeOverlayItem(
    { ...source, channel: targetCh },
    { nowMs: safeNow, resetTimer: Boolean(resetTimer) }
  );
  ch.item = normalized;
  return next;
}

function ensureChannelItem(ch, fallbackItem, nowMs) {
  if (fallbackItem && typeof fallbackItem === 'object') {
    const shouldReset = ch.channel === 'tmr' && !ch.onAir;
    const source = shouldReset ? fallbackItem : carryOverRunningTimer(ch.item, fallbackItem);
    ch.item = normalizeOverlayItem(
      { ...source, channel: ch.channel },
      { nowMs, resetTimer: shouldReset }
    );
    return;
  }
  if (!ch.item) {
    ch.item = makeFallbackChannelItem(ch.channel, nowMs);
  }
}

export function setDskChannelTie(
  dskChannels,
  channel,
  tieValue = undefined,
  { fallbackItem = null, nowMs = Date.now() } = {}
) {
  const safeNow = toSafeInt(nowMs, Date.now());
  const next = normalizeDskChannels(dskChannels, safeNow);
  const chId = DSK_CHANNEL_IDS.includes(channel) ? channel : 'dsk1';
  const ch = next[chId];
  ensureChannelItem(ch, fallbackItem, safeNow);
  ch.tie = tieValue === undefined ? !ch.tie : Boolean(tieValue);
  return next;
}

export function setDskChannelOnAir(
  dskChannels,
  channel,
  onAirValue = undefined,
  { fallbackItem = null, nowMs = Date.now() } = {}
) {
  const safeNow = toSafeInt(nowMs, Date.now());
  const next = normalizeDskChannels(dskChannels, safeNow);
  const chId = DSK_CHANNEL_IDS.includes(channel) ? channel : 'dsk1';
  const ch = next[chId];
  ensureChannelItem(ch, fallbackItem, safeNow);

  const curStableOnAir = ch.autoTransition ? Boolean(ch.autoTransition.targetOnAir) : Boolean(ch.onAir);
  const nextOnAir = onAirValue === undefined ? !curStableOnAir : Boolean(onAirValue);

  if (nextOnAir && !ch.onAir && ch.channel === 'tmr' && ch.item) {
    ch.item = normalizeOverlayItem(ch.item, { nowMs: safeNow, resetTimer: true });
  }
  ch.autoTransition = null;
  ch.opacity = 1.0;
  ch.onAir = nextOnAir;
  return next;
}

export function triggerDskChannelAuto(
  dskChannels,
  channel,
  { fallbackItem = null, nowMs = Date.now(), durationMs = DSK_AUTO_DURATION_MS } = {}
) {
  const safeNow = toSafeInt(nowMs, Date.now());
  const next = normalizeDskChannels(dskChannels, safeNow);
  const chId = DSK_CHANNEL_IDS.includes(channel) ? channel : 'dsk1';
  const ch = next[chId];
  ensureChannelItem(ch, fallbackItem, safeNow);

  const targetOnAir = ch.autoTransition ? !ch.autoTransition.targetOnAir : !ch.onAir;
  const fromOpacity = ch.autoTransition ? clampOverlayOpacity(ch.opacity, 0) : (ch.onAir ? 1.0 : 0.0);
  const toOpacity = targetOnAir ? 1.0 : 0.0;

  if (targetOnAir && !ch.onAir && ch.channel === 'tmr' && ch.item) {
    ch.item = normalizeOverlayItem(ch.item, { nowMs: safeNow, resetTimer: true });
  }

  ch.onAir = true;
  ch.opacity = fromOpacity;
  ch.autoTransition = {
    fromOpacity,
    toOpacity,
    targetOnAir,
    startMs: safeNow,
    durationMs: Math.max(50, toSafeInt(durationMs, DSK_AUTO_DURATION_MS))
  };
  return next;
}

export function applyCutToDskChannels(dskChannels, nowMs = Date.now()) {
  const safeNow = toSafeInt(nowMs, Date.now());
  const next = normalizeDskChannels(dskChannels, safeNow);

  for (const chId of DSK_CHANNEL_IDS) {
    const ch = next[chId];
    if (!ch || !ch.tie || !ch.item) continue;
    const curOnAir = ch.autoTransition ? Boolean(ch.autoTransition.targetOnAir) : Boolean(ch.onAir);
    const nextOnAir = !curOnAir;
    if (nextOnAir && chId === 'tmr') {
      ch.item = normalizeOverlayItem(ch.item, { nowMs: safeNow, resetTimer: true });
    }
    ch.onAir = nextOnAir;
    ch.opacity = 1.0;
    ch.autoTransition = null;
    // 100% 純種 ATEM 原廠行為：CUT 完成後 TIE 保持亮燈鎖定不滅！
  }

  return next;
}

export function tickDskChannels(dskChannels, nowMs = Date.now()) {
  const safeNow = toSafeInt(nowMs, Date.now());
  const next = normalizeDskChannels(dskChannels, safeNow);
  let changed = false;
  let hasActiveAuto = false;

  for (const chId of DSK_CHANNEL_IDS) {
    const ch = next[chId];
    if (!ch) continue;

    if (ch.autoTransition) {
      const tr = ch.autoTransition;
      const elapsed = Math.max(0, safeNow - tr.startMs);
      const progress = Math.min(1.0, elapsed / Math.max(1, tr.durationMs));
      if (progress >= 1.0) {
        ch.onAir = Boolean(tr.targetOnAir);
        ch.opacity = 1.0;
        ch.autoTransition = null;
      } else {
        const op = tr.fromOpacity + (tr.toOpacity - tr.fromOpacity) * progress;
        ch.opacity = clampOverlayOpacity(op, tr.toOpacity);
        hasActiveAuto = true;
      }
      changed = true;
    }

    if (chId === 'tmr' && ch.onAir && ch.item) {
      const snap = evaluateCountdownSnapshot(ch.item, safeNow);
      if (snap.shouldAutoRemove) {
        ch.onAir = false;
        ch.opacity = 1.0;
        ch.autoTransition = null;
        const cloned = structuredClone(ch.item);
        cloned.countdownConfig.zeroReachedAtMs = null;
        ch.item = cloned;
        changed = true;
      } else {
        const prevZeroAt = ch.item.countdownConfig?.zeroReachedAtMs ?? null;
        if (snap.zeroReachedAtMs !== prevZeroAt) {
          const cloned = structuredClone(ch.item);
          cloned.countdownConfig.zeroReachedAtMs = snap.zeroReachedAtMs;
          ch.item = cloned;
          changed = true;
        }
      }
    }
  }

  return {
    dskChannels: next,
    changed,
    hasActiveAuto
  };
}

function matchesChannelItem(ch, key) {
  if (!ch || !key) return false;
  if (ch.channel === key) return true;
  const item = ch.item;
  if (!item) return false;
  return item.id === key || item.sourceLibraryId === key || resolveOverlaySlotKey(item) === key;
}

export function updateTransformInDskChannels(
  dskChannels,
  targetId = '',
  { xNorm, yNorm, scale } = {},
  { disableSnap = false, exitFullscreen = false, nowMs = Date.now() } = {}
) {
  const safeNow = toSafeInt(nowMs, Date.now());
  const next = normalizeDskChannels(dskChannels, safeNow);
  const key = String(targetId || '').trim();
  if (!key) return next;

  for (const chId of DSK_CHANNEL_IDS) {
    const ch = next[chId];
    if (!matchesChannelItem(ch, key) || !ch.item) continue;
    const updated = structuredClone(ch.item);
    if (xNorm !== undefined || yNorm !== undefined) {
      const snapped = computeSnappedOverlayPosition({
        xNorm: xNorm !== undefined ? xNorm : updated.xNorm,
        yNorm: yNorm !== undefined ? yNorm : updated.yNorm,
        disableSnap
      });
      updated.xNorm = snapped.xNorm;
      updated.yNorm = snapped.yNorm;
    }
    if (scale !== undefined) {
      updated.scale = clampOverlayScale(scale, updated.scale);
    }
    if (exitFullscreen) {
      if (updated.kind === 'image' && updated.imageConfig) {
        updated.imageConfig.fitFullscreen = false;
      } else if (updated.kind === 'ppt-key' && updated.pptKeyConfig) {
        updated.pptKeyConfig.fitFullscreen = false;
      }
    }
    ch.item = updated;
  }
  return next;
}

export function stepDskPptSlide(
  dskChannels,
  channel = 'dsk1',
  { delta = 0, slide = null, nowMs = Date.now() } = {}
) {
  const safeNow = toSafeInt(nowMs, Date.now());
  const next = normalizeDskChannels(dskChannels, safeNow);
  const chId = DSK_CHANNEL_IDS.includes(channel) ? channel : 'dsk1';
  const ch = next[chId];
  if (!ch || !ch.item || ch.item.kind !== 'ppt-key') return next;

  const ppt = { ...(ch.item.pptKeyConfig || {}) };
  const total = Math.max(1, toSafeInt(ppt.totalSlides, 1));
  const cur = Math.min(total, Math.max(1, toSafeInt(ppt.currentSlide, 1)));
  const target = slide !== null && slide !== undefined
    ? Math.min(total, Math.max(1, toSafeInt(slide, cur)))
    : Math.min(total, Math.max(1, cur + toSafeInt(delta, 0)));

  const urls = buildPptKeySlideUrls({
    rawDeckId: ppt.rawDeckId || ppt.deckId,
    isLibraryDeck: Boolean(ppt.isLibraryDeck),
    slideNum: target
  });

  const nextPpt = {
    ...ppt,
    currentSlide: target,
    totalSlides: total,
    slideUrl: urls.slideUrl,
    alphaSlideUrl: ppt.hasAlphaFiles ? urls.alphaSlideUrl : ''
  };
  ch.item = normalizeOverlayItem(
    {
      ...ch.item,
      pptKeyConfig: nextPpt
    },
    { nowMs: safeNow, resetTimer: false }
  );
  return next;
}

export function updatePatchInDskChannels(dskChannels, targetId = '', patch = {}, nowMs = Date.now()) {
  const safeNow = toSafeInt(nowMs, Date.now());
  const next = normalizeDskChannels(dskChannels, safeNow);
  const key = String(targetId || '').trim();
  const safePatch = patch && typeof patch === 'object' ? patch : {};
  if (!key) return next;

  for (const chId of DSK_CHANNEL_IDS) {
    const ch = next[chId];
    if (!matchesChannelItem(ch, key) || !ch.item) continue;
    const nextKind = (chId === 'dsk1' || chId === 'dsk2') && ['card', 'image', 'ppt-key'].includes(safePatch.kind)
      ? safePatch.kind
      : ch.item.kind;
    const merged = {
      ...ch.item,
      ...safePatch,
      id: ch.item.id,
      channel: chId,
      kind: nextKind,
      clockConfig: safePatch.clockConfig ? { ...ch.item.clockConfig, ...safePatch.clockConfig } : ch.item.clockConfig,
      countdownConfig: safePatch.countdownConfig
        ? { ...ch.item.countdownConfig, ...safePatch.countdownConfig }
        : ch.item.countdownConfig,
      cardConfig: safePatch.cardConfig ? { ...ch.item.cardConfig, ...safePatch.cardConfig } : ch.item.cardConfig,
      imageConfig: safePatch.imageConfig ? { ...ch.item.imageConfig, ...safePatch.imageConfig } : ch.item.imageConfig,
      pptKeyConfig: safePatch.pptKeyConfig ? { ...ch.item.pptKeyConfig, ...safePatch.pptKeyConfig } : ch.item.pptKeyConfig
    };
    ch.item = normalizeOverlayItem(merged, { nowMs: safeNow, resetTimer: false });
  }
  return next;
}

export function adjustCountdownInDskChannels(
  dskChannels,
  targetId = 'tmr',
  { command = '', deltaSec = 0 } = {},
  nowMs = Date.now()
) {
  const safeNow = toSafeInt(nowMs, Date.now());
  const next = normalizeDskChannels(dskChannels, safeNow);
  const ch = next.tmr;
  if (!ch || !ch.item) return next;
  const adjustedList = adjustCountdownInCollection([ch.item], ch.item.id, { command, deltaSec }, safeNow);
  if (adjustedList[0]) {
    ch.item = { ...adjustedList[0], channel: 'tmr', slotKey: 'tmr' };
  }
  return next;
}

export function removeFromDskChannels(dskChannels, targetKeyOrId = '', { slot = 'both', nowMs = Date.now() } = {}) {
  const safeNow = toSafeInt(nowMs, Date.now());
  const next = normalizeDskChannels(dskChannels, safeNow);
  const key = String(targetKeyOrId || '').trim();
  if (!key) return next;

  for (const chId of DSK_CHANNEL_IDS) {
    const ch = next[chId];
    if (!matchesChannelItem(ch, key)) continue;
    if (slot === 'pvw') {
      // 使該通道從 PVW 預演消失：TIE 必須等於當前穩定 onAir 狀態
      const effectiveOnAir = ch.autoTransition ? Boolean(ch.autoTransition.targetOnAir) : Boolean(ch.onAir);
      ch.tie = effectiveOnAir;
    } else if (slot === 'pgm') {
      ch.onAir = false;
      ch.opacity = 1.0;
      ch.autoTransition = null;
    } else {
      ch.onAir = false;
      ch.tie = false;
      ch.opacity = 1.0;
      ch.autoTransition = null;
    }
  }
  return next;
}

export function clearDskChannels(dskChannels, { slot = 'both', nowMs = Date.now() } = {}) {
  const safeNow = toSafeInt(nowMs, Date.now());
  const next = normalizeDskChannels(dskChannels, safeNow);

  for (const chId of DSK_CHANNEL_IDS) {
    const ch = next[chId];
    if (!ch) continue;
    if (slot === 'pgm') {
      ch.onAir = false;
      ch.opacity = 1.0;
      ch.autoTransition = null;
    } else if (slot === 'pvw') {
      const effectiveOnAir = ch.autoTransition ? Boolean(ch.autoTransition.targetOnAir) : Boolean(ch.onAir);
      ch.tie = effectiveOnAir;
    } else {
      ch.onAir = false;
      ch.tie = false;
      ch.opacity = 1.0;
      ch.autoTransition = null;
    }
  }
  return next;
}

/**
 * 計算無單位基準比例倍率（對齊 1920 寬度基準，絕不加 px 單位）。
 */
export function computeOverlayBaseUnit(canvasWidth = 320) {
  const cw = Math.max(10, Number(canvasWidth) || 320);
  return Math.round((cw / 1920) * 1000000) / 1000000;
}

/**
 * 計算圖片／PPT 字幕本於指定畫布尺寸下的目標寬高，與 WPF overlay-stage-worker.ps1 完全一致。
 */
export function computeVisualKeyBoxMetrics({
  canvasWidth = 320,
  canvasHeight = 180,
  naturalWidth = 0,
  naturalHeight = 0,
  scale = 1.0,
  fitFullscreen = false
} = {}) {
  const cw = Math.max(10, Number(canvasWidth) || 320);
  const ch = Math.max(10, Number(canvasHeight) || 180);
  if (Boolean(fitFullscreen)) {
    return { width: cw, height: ch, isFullscreen: true };
  }
  const baseUnit = cw / 1920;
  const s = clampOverlayScale(scale, 1.0);
  const u = baseUnit * s;
  const nw = Number(naturalWidth) || 0;
  const nh = Number(naturalHeight) || 0;
  const aspect = (nw > 0 && nh > 0) ? (nh / nw) : 0.5625;
  let targetW = Math.max(48 * baseUnit, Math.min(cw * 0.92, 640 * u));
  let targetH = targetW * aspect;
  if (targetH > ch * 0.92) {
    targetH = ch * 0.92;
    targetW = targetH / Math.max(0.05, aspect);
  }
  return { width: targetW, height: targetH, isFullscreen: false };
}

/**
 * 計算疊加項目於畫布中的左上角像素座標，並夾持於 [0, 畫布寬高 - 物件寬高] 內。
 */
export function computeClampedOverlayTopLeft({
  canvasWidth = 320,
  canvasHeight = 180,
  itemWidth = 0,
  itemHeight = 0,
  xNorm = 0.5,
  yNorm = 0.5,
  isFullscreen = false
} = {}) {
  if (Boolean(isFullscreen)) {
    return { left: 0, top: 0 };
  }
  const cw = Math.max(1, Number(canvasWidth) || 320);
  const ch = Math.max(1, Number(canvasHeight) || 180);
  const w = Math.max(0, Number(itemWidth) || 0);
  const h = Math.max(0, Number(itemHeight) || 0);
  const xn = Number.isFinite(Number(xNorm)) ? Number(xNorm) : 0.5;
  const yn = Number.isFinite(Number(yNorm)) ? Number(yNorm) : 0.5;
  const rawLeft = (xn * cw) - (w / 2);
  const rawTop = (yn * ch) - (h / 2);
  const left = Math.max(0, Math.min(Math.max(0, cw - w), rawLeft));
  const top = Math.max(0, Math.min(Math.max(0, ch - h), rawTop));
  return { left, top };
}
