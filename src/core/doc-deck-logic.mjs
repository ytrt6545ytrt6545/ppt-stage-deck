// ============================================================================
// 📄 DocDeckLogic (PDF / Word 分頁、滿寬上下半頁分段、Zoom to Cursor 幾何運算 · 0-DOM)
// 嚴格遵循 Physical UI/Logic Decoupling Law：物理禁止引用任何瀏覽器 DOM API
// ============================================================================

export const DOC_CANVAS_WIDTH = 1920;
export const DOC_CANVAS_HEIGHT = 1080;
export const DOC_FIT_WIDTH_RATIO = 0.735;
export const DOC_FIT_FULL_RATIO = 1.0;
export const DOC_VIEW_MODES = Object.freeze(['fit-page', 'fit-width', 'fit-full']);
export const DOC_SEGMENT_OVERLAP_RATIO = 0.15;
export const DOC_MIN_ZOOM = 1.0;
export const DOC_MAX_ZOOM = 4.0;
export const DOC_VECTOR_ZOOM_THRESHOLD = 1.5;
export const DOC_PDF_CACHE_LIMIT = 4;

function toSafeNum(val, fallback) {
  const n = Number(val);
  return Number.isFinite(n) ? n : fallback;
}

function toSafeInt(val, fallback) {
  if (val === null || val === undefined || val === '' || typeof val === 'boolean') {
    return fallback;
  }
  const n = Number(val);
  return Number.isFinite(n) ? Math.trunc(n) : fallback;
}

function clamp(val, min, max) {
  return Math.min(max, Math.max(min, val));
}

export function isDocType(type) {
  return type === 'pdf' || type === 'word';
}

export function resolveDocTypeByExt(fileName) {
  const lower = String(fileName || '').trim().toLowerCase();
  if (lower.endsWith('.pdf')) return 'pdf';
  if (lower.endsWith('.docx') || lower.endsWith('.doc')) return 'word';
  return null;
}

export function resolveDefaultDocViewMode(pageWidth = 1920, pageHeight = 1080) {
  const w = toSafeNum(pageWidth, 1920);
  const h = toSafeNum(pageHeight, 1080);
  if (w <= 0 || h <= 0) return 'fit-page';
  return w >= h ? 'fit-page' : 'fit-width';
}

export function normalizeDocViewMode(viewMode, pageWidth = 1920, pageHeight = 1080) {
  if (DOC_VIEW_MODES.includes(viewMode)) return viewMode;
  return resolveDefaultDocViewMode(pageWidth, pageHeight);
}

/**
 * 計算單頁 PDF / Word 在 1920x1080 基準畫布中的呈現幾何與滿寬分段數量
 */
export function computeDocPageLayout({
  pageWidth = 1920,
  pageHeight = 1080,
  viewMode = 'fit-page',
  canvasWidth = DOC_CANVAS_WIDTH,
  canvasHeight = DOC_CANVAS_HEIGHT
} = {}) {
  const cw = Math.max(1, toSafeNum(canvasWidth, DOC_CANVAS_WIDTH));
  const ch = Math.max(1, toSafeNum(canvasHeight, DOC_CANVAS_HEIGHT));
  const pw = Math.max(1, toSafeNum(pageWidth, cw));
  const ph = Math.max(1, toSafeNum(pageHeight, ch));
  const mode = normalizeDocViewMode(viewMode, pw, ph);
  const aspect = pw / ph;

  if (mode === 'fit-page') {
    const canvasAspect = cw / ch;
    let baseWidth = cw;
    let baseHeight = ch;
    if (aspect >= canvasAspect) {
      baseWidth = cw;
      baseHeight = cw / aspect;
    } else {
      baseHeight = ch;
      baseWidth = ch * aspect;
    }
    const baseLeft = (cw - baseWidth) / 2;
    const baseTop = (ch - baseHeight) / 2;
    return {
      viewMode: 'fit-page',
      canvasWidth: cw,
      canvasHeight: ch,
      pageWidth: pw,
      pageHeight: ph,
      baseWidth,
      baseHeight,
      baseLeft,
      segmentCount: 1,
      clickCount: 0,
      segments: [{ index: 0, baseLeft, baseTop }]
    };
  }

  // fit-width 舒適閱讀滿寬（佔寬 73.5%，兩側純黑，直式 A4 剛好切上下 2 段並保留 15% 重疊區）
  // fit-full  左右滿版（佔寬 100%，左右零黑邊，依比例上下分段並保留 15% 重疊區）
  const ratio = mode === 'fit-full' ? DOC_FIT_FULL_RATIO : DOC_FIT_WIDTH_RATIO;
  const baseWidth = cw * ratio;
  const baseHeight = baseWidth / aspect;
  const baseLeft = (cw - baseWidth) / 2;

  if (baseHeight <= ch + 1) {
    const baseTop = (ch - baseHeight) / 2;
    return {
      viewMode: mode,
      canvasWidth: cw,
      canvasHeight: ch,
      pageWidth: pw,
      pageHeight: ph,
      baseWidth,
      baseHeight,
      baseLeft,
      segmentCount: 1,
      clickCount: 0,
      segments: [{ index: 0, baseLeft, baseTop }]
    };
  }

  const twoSegmentThreshold = ch * (2 - DOC_SEGMENT_OVERLAP_RATIO) * 1.12;
  const segments = [];
  if (baseHeight <= twoSegmentThreshold) {
    segments.push({ index: 0, baseLeft, baseTop: 0 });
    segments.push({ index: 1, baseLeft, baseTop: ch - baseHeight });
  } else {
    const stride = ch * (1 - DOC_SEGMENT_OVERLAP_RATIO);
    const totalSegs = Math.max(2, Math.trunc(Math.ceil((baseHeight - ch) / stride)) + 1);
    for (let i = 0; i < totalSegs; i++) {
      const top = Math.max(ch - baseHeight, -i * stride) || 0;
      segments.push({ index: i, baseLeft, baseTop: top });
    }
  }

  return {
    viewMode: mode,
    canvasWidth: cw,
    canvasHeight: ch,
    pageWidth: pw,
    pageHeight: ph,
    baseWidth,
    baseHeight,
    baseLeft,
    segmentCount: segments.length,
    clickCount: Math.max(0, segments.length - 1),
    segments
  };
}

/**
 * 夾持 Zoom (1.0 ~ 4.0) 與平移座標，嚴格防露黑邊與越界
 */
export function clampDocZoomPan({
  pageWidth = 1920,
  pageHeight = 1080,
  viewMode = 'fit-page',
  segmentIndex = 0,
  zoom = 1.0,
  panX = 0,
  panY = 0,
  canvasWidth = DOC_CANVAS_WIDTH,
  canvasHeight = DOC_CANVAS_HEIGHT
} = {}) {
  const layout = computeDocPageLayout({ pageWidth, pageHeight, viewMode, canvasWidth, canvasHeight });
  const maxSegIdx = Math.max(0, layout.segmentCount - 1);
  const safeSeg = clamp(toSafeInt(segmentIndex, 0), 0, maxSegIdx);
  const seg = layout.segments[safeSeg] || layout.segments[0];

  const safeZoom = clamp(toSafeNum(zoom, DOC_MIN_ZOOM), DOC_MIN_ZOOM, DOC_MAX_ZOOM);
  if (safeZoom <= 1.001) {
    return {
      ...layout,
      segmentIndex: safeSeg,
      zoom: 1,
      panX: 0,
      panY: 0,
      left: seg.baseLeft,
      top: seg.baseTop,
      width: layout.baseWidth,
      height: layout.baseHeight
    };
  }

  const width = layout.baseWidth * safeZoom;
  const height = layout.baseHeight * safeZoom;
  const anchorLeft = (layout.canvasWidth - width) / 2;
  const anchorTop = seg.baseTop + (layout.baseHeight - height) / 2;

  const rawPanX = toSafeNum(panX, 0);
  const rawPanY = toSafeNum(panY, 0);
  let left = anchorLeft + rawPanX;
  let top = anchorTop + rawPanY;

  if (width <= layout.canvasWidth) {
    left = (layout.canvasWidth - width) / 2;
  } else {
    left = clamp(left, layout.canvasWidth - width, 0);
  }

  if (height <= layout.canvasHeight) {
    top = (layout.canvasHeight - height) / 2;
  } else {
    top = clamp(top, layout.canvasHeight - height, 0);
  }

  const clampedPanX = Math.round((left - anchorLeft) * 100) / 100;
  const clampedPanY = Math.round((top - anchorTop) * 100) / 100;

  return {
    ...layout,
    segmentIndex: safeSeg,
    zoom: Math.round(safeZoom * 1000) / 1000,
    panX: clampedPanX,
    panY: clampedPanY,
    left,
    top,
    width,
    height
  };
}

/**
 * 指哪放大哪 (Zoom to Cursor)：以滑鼠游標所在的畫面比例點為中心進行無段縮放
 */
export function computeZoomToCursor({
  stateSlot = null,
  targetZoom = 1.0,
  cursorNormX = 0.5,
  cursorNormY = 0.5,
  canvasWidth = DOC_CANVAS_WIDTH,
  canvasHeight = DOC_CANVAS_HEIGHT
} = {}) {
  const slot = stateSlot && typeof stateSlot === 'object' ? stateSlot : {};
  const pageWidth = toSafeNum(slot.pageWidth, canvasWidth);
  const pageHeight = toSafeNum(slot.pageHeight, canvasHeight);
  const viewMode = normalizeDocViewMode(slot.viewMode, pageWidth, pageHeight);
  const segmentIndex = toSafeInt(slot.clickIndex, 0);

  const prev = clampDocZoomPan({
    pageWidth,
    pageHeight,
    viewMode,
    segmentIndex,
    zoom: toSafeNum(slot.zoom, 1.0),
    panX: toSafeNum(slot.panX, 0),
    panY: toSafeNum(slot.panY, 0),
    canvasWidth,
    canvasHeight
  });

  const nextZoom = clamp(toSafeNum(targetZoom, 1.0), DOC_MIN_ZOOM, DOC_MAX_ZOOM);
  if (nextZoom <= 1.001) {
    return clampDocZoomPan({
      pageWidth,
      pageHeight,
      viewMode,
      segmentIndex,
      zoom: 1.0,
      panX: 0,
      panY: 0,
      canvasWidth,
      canvasHeight
    });
  }

  const nx = clamp(toSafeNum(cursorNormX, 0.5), 0, 1);
  const ny = clamp(toSafeNum(cursorNormY, 0.5), 0, 1);
  const cx = nx * prev.canvasWidth;
  const cy = ny * prev.canvasHeight;

  const u = prev.width > 0 ? clamp((cx - prev.left) / prev.width, 0, 1) : 0.5;
  const v = prev.height > 0 ? clamp((cy - prev.top) / prev.height, 0, 1) : 0.5;

  const nextWidth = prev.baseWidth * nextZoom;
  const nextHeight = prev.baseHeight * nextZoom;
  const seg = prev.segments[prev.segmentIndex] || prev.segments[0];
  const anchorLeft2 = (prev.canvasWidth - nextWidth) / 2;
  const anchorTop2 = seg.baseTop + (prev.baseHeight - nextHeight) / 2;

  const desiredLeft = cx - u * nextWidth;
  const desiredTop = cy - v * nextHeight;

  return clampDocZoomPan({
    pageWidth,
    pageHeight,
    viewMode,
    segmentIndex,
    zoom: nextZoom,
    panX: desiredLeft - anchorLeft2,
    panY: desiredTop - anchorTop2,
    canvasWidth,
    canvasHeight
  });
}

export function formatDocSegmentBadge(slot) {
  if (!slot || typeof slot !== 'object') return '整頁模式';
  const mode = normalizeDocViewMode(slot.viewMode, slot.pageWidth, slot.pageHeight);
  if (mode === 'fit-page') return '整頁模式';
  const clickCount = Math.max(0, toSafeInt(slot.clickCount, 0));
  if (clickCount <= 0) return mode === 'fit-full' ? '滿版模式' : '滿寬模式';
  const clickIndex = clamp(toSafeInt(slot.clickIndex, 0), 0, clickCount);
  if (clickCount === 1) {
    return clickIndex === 0 ? '上半頁 (1/2)' : '下半頁 (2/2)';
  }
  return `分段 ${clickIndex + 1}/${clickCount + 1}`;
}

export function computeDocVectorBackingCap({
  containerWidth = 0,
  containerHeight = 0,
  devicePixelRatio = 1
} = {}) {
  const cw = Math.max(0, toSafeNum(containerWidth, 0));
  const ch = Math.max(0, toSafeNum(containerHeight, 0));
  const dpr = clamp(toSafeNum(devicePixelRatio, 1), 1, 3);
  const maxSide = Math.max(cw, ch);
  if (cw <= 0 || ch <= 0 || maxSide >= 1400) {
    return 3600;
  }
  return clamp(Math.trunc(Math.ceil(maxSide * dpr * 2.2)), 1280, 3600);
}

export function buildDocModeSegmentModel(slot) {
  const mode = normalizeDocViewMode(slot?.viewMode, slot?.pageWidth, slot?.pageHeight);
  return {
    mode,
    fitPageActive: mode === 'fit-page',
    fitWidthActive: mode === 'fit-width',
    fitFullActive: mode === 'fit-full',
    showSegmentBadge: mode !== 'fit-page'
  };
}
