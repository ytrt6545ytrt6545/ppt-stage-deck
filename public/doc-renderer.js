// ============================================================================
// 📄 DocRenderer (PDF / Word 雙層舞台渲染器：2K 高清頁圖 + PDF.js >150% 向量補繪)
// 物理不掛載 AnnotationLayer / LinkService，100% 封鎖藍字超連結誤觸
// ============================================================================

import {
  DOC_CANVAS_WIDTH,
  DOC_CANVAS_HEIGHT,
  DOC_VECTOR_ZOOM_THRESHOLD,
  DOC_PDF_CACHE_LIMIT,
  clampDocZoomPan,
  computeDocVectorBackingCap,
  isDocType
} from '/core/doc-deck-logic.mjs';

const containerStateMap = new WeakMap();
const pdfDocPromiseCache = new Map();
let pdfjsLibPromise = null;

async function getPdfJsLib() {
  if (!pdfjsLibPromise) {
    pdfjsLibPromise = import('/vendor/pdfjs/pdf.mjs').then((lib) => {
      if (lib && lib.GlobalWorkerOptions) {
        lib.GlobalWorkerOptions.workerSrc = '/vendor/pdfjs/pdf.worker.mjs';
      }
      return lib;
    });
  }
  return pdfjsLibPromise;
}

async function getCachedPdfDoc(pdfUrl) {
  if (!pdfUrl) return null;
  if (pdfDocPromiseCache.has(pdfUrl)) {
    const hit = pdfDocPromiseCache.get(pdfUrl);
    pdfDocPromiseCache.delete(pdfUrl);
    pdfDocPromiseCache.set(pdfUrl, hit);
    return hit;
  }
  while (pdfDocPromiseCache.size >= DOC_PDF_CACHE_LIMIT) {
    const oldestKey = pdfDocPromiseCache.keys().next().value;
    const oldestPromise = pdfDocPromiseCache.get(oldestKey);
    pdfDocPromiseCache.delete(oldestKey);
    Promise.resolve(oldestPromise).then((d) => d?.destroy?.()).catch(() => {});
  }
  const promise = getPdfJsLib()
    .then((pdfjsLib) => {
      const loadingTask = pdfjsLib.getDocument({
        url: pdfUrl,
        cMapUrl: '/vendor/pdfjs/cmaps/',
        cMapPacked: true,
        standardFontDataUrl: '/vendor/pdfjs/standard_fonts/'
      });
      return loadingTask.promise;
    })
    .catch((err) => {
      pdfDocPromiseCache.delete(pdfUrl);
      throw err;
    });
  pdfDocPromiseCache.set(pdfUrl, promise);
  return promise;
}

function fitStageCanvas(containerEl, stageCanvas) {
  if (!containerEl || !stageCanvas) return;
  const w = containerEl.clientWidth || 0;
  const h = containerEl.clientHeight || 0;
  if (w <= 0 || h <= 0) return;
  const scale = Math.min(w / DOC_CANVAS_WIDTH, h / DOC_CANVAS_HEIGHT);
  stageCanvas.style.transform = `scale(${scale})`;
}

function ensureContainerState(containerEl) {
  if (containerStateMap.has(containerEl)) {
    return containerStateMap.get(containerEl);
  }
  containerEl.innerHTML = '';
  const stageCanvas = document.createElement('div');
  stageCanvas.className = 'doc-stage-canvas';
  stageCanvas.style.width = `${DOC_CANVAS_WIDTH}px`;
  stageCanvas.style.height = `${DOC_CANVAS_HEIGHT}px`;

  const pageImg = document.createElement('img');
  pageImg.className = 'doc-page-img';
  pageImg.alt = '文件頁面';
  pageImg.draggable = false;

  const vectorCanvas = document.createElement('canvas');
  vectorCanvas.className = 'doc-vector-canvas';
  vectorCanvas.style.pointerEvents = 'none';
  vectorCanvas.style.opacity = '0';
  vectorCanvas.width = 1;
  vectorCanvas.height = 1;

  stageCanvas.appendChild(pageImg);
  stageCanvas.appendChild(vectorCanvas);
  containerEl.appendChild(stageCanvas);

  const st = {
    stageCanvas,
    pageImg,
    vectorCanvas,
    scratchCanvas: null,
    vectorTimer: null,
    activeRenderTask: null,
    lastPageKey: '',
    lastVectorKey: '',
    renderSeq: 0,
    ro: null
  };

  if (typeof ResizeObserver === 'function') {
    st.ro = new ResizeObserver(() => fitStageCanvas(containerEl, stageCanvas));
    st.ro.observe(containerEl);
  }
  containerStateMap.set(containerEl, st);
  return st;
}

function clearVectorLayer(st) {
  if (!st) return;
  if (st.vectorTimer) {
    clearTimeout(st.vectorTimer);
    st.vectorTimer = null;
  }
  if (st.activeRenderTask && typeof st.activeRenderTask.cancel === 'function') {
    try { st.activeRenderTask.cancel(); } catch {}
    st.activeRenderTask = null;
  }
  st.lastVectorKey = '';
  st.vectorCanvas.style.opacity = '0';
  st.vectorCanvas.width = 1;
  st.vectorCanvas.height = 1;
  if (st.scratchCanvas) {
    st.scratchCanvas.width = 1;
    st.scratchCanvas.height = 1;
  }
}

export function clearDocStage(containerEl) {
  if (!containerEl) return;
  containerEl.style.display = 'none';
  const st = containerStateMap.get(containerEl);
  if (st) {
    clearVectorLayer(st);
    st.lastPageKey = '';
  }
}

export function renderDocStageInto(containerEl, slotState, { immediateVector = false } = {}) {
  if (!containerEl) return null;
  if (!slotState || !isDocType(slotState.type) || !slotState.deckId) {
    clearDocStage(containerEl);
    return null;
  }

  const st = ensureContainerState(containerEl);
  containerEl.style.display = 'flex';
  fitStageCanvas(containerEl, st.stageCanvas);

  const geom = clampDocZoomPan({
    pageWidth: slotState.pageWidth,
    pageHeight: slotState.pageHeight,
    viewMode: slotState.viewMode,
    segmentIndex: slotState.clickIndex,
    zoom: slotState.zoom,
    panX: slotState.panX,
    panY: slotState.panY
  });

  const applyRect = (el) => {
    el.style.left = `${geom.left.toFixed(2)}px`;
    el.style.top = `${geom.top.toFixed(2)}px`;
    el.style.width = `${geom.width.toFixed(2)}px`;
    el.style.height = `${geom.height.toFixed(2)}px`;
  };
  applyRect(st.pageImg);
  applyRect(st.vectorCanvas);

  if (slotState.previewUrl && st.pageImg.getAttribute('src') !== slotState.previewUrl) {
    st.pageImg.src = slotState.previewUrl;
  }

  const pageKey = `${slotState.pdfUrl || ''}|${slotState.currentSlide || 1}`;
  if (st.lastPageKey !== pageKey) {
    st.lastPageKey = pageKey;
    clearVectorLayer(st);
  }

  if (geom.zoom > DOC_VECTOR_ZOOM_THRESHOLD && slotState.pdfUrl) {
    const zoomBucket = Math.round(geom.zoom * 20) / 20;
    const maxSideCap = computeDocVectorBackingCap({
      containerWidth: containerEl.clientWidth,
      containerHeight: containerEl.clientHeight,
      devicePixelRatio: (typeof window !== 'undefined' && window.devicePixelRatio) ? window.devicePixelRatio : 1
    });
    const capBucket = Math.round(maxSideCap / 200) * 200;
    const vectorKey = `${pageKey}|${zoomBucket}|${capBucket}`;
    if (st.lastVectorKey === vectorKey) {
      st.vectorCanvas.style.opacity = '1';
      return geom;
    }

    if (st.vectorTimer) clearTimeout(st.vectorTimer);
    const seq = ++st.renderSeq;
    const runVectorRender = async () => {
      st.vectorTimer = null;
      if (seq !== st.renderSeq) return;
      try {
        const pdfDoc = await getCachedPdfDoc(slotState.pdfUrl);
        if (!pdfDoc || seq !== st.renderSeq) return;
        const pageNum = Math.min(Math.max(1, Math.trunc(Number(slotState.currentSlide) || 1)), pdfDoc.numPages || 1);
        const page = await pdfDoc.getPage(pageNum);
        if (seq !== st.renderSeq) return;

        const baseVp = page.getViewport({ scale: 1 });
        const backingRatio = Math.min(1, maxSideCap / Math.max(geom.width, geom.height, 1));
        const renderW = Math.max(1, Math.round(geom.width * backingRatio));
        const renderH = Math.max(1, Math.round(geom.height * backingRatio));
        const pdfScale = renderW / Math.max(1, baseVp.width);
        const viewport = page.getViewport({ scale: pdfScale });

        if (st.activeRenderTask && typeof st.activeRenderTask.cancel === 'function') {
          try { st.activeRenderTask.cancel(); } catch {}
        }

        const offCanvas = st.scratchCanvas || (st.scratchCanvas = document.createElement('canvas'));
        offCanvas.width = Math.max(1, Math.round(viewport.width));
        offCanvas.height = Math.max(1, Math.round(viewport.height));
        const ctx = offCanvas.getContext('2d');
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, offCanvas.width, offCanvas.height);

        const task = page.render({ canvasContext: ctx, viewport });
        st.activeRenderTask = task;
        await task.promise;
        st.activeRenderTask = null;
        if (seq !== st.renderSeq) return;

        st.vectorCanvas.width = offCanvas.width;
        st.vectorCanvas.height = offCanvas.height;
        const destCtx = st.vectorCanvas.getContext('2d');
        destCtx.clearRect(0, 0, st.vectorCanvas.width, st.vectorCanvas.height);
        destCtx.drawImage(offCanvas, 0, 0, renderW, renderH);
        offCanvas.width = 1;
        offCanvas.height = 1;
        st.vectorCanvas.style.opacity = '1';
        st.lastVectorKey = vectorKey;
      } catch (err) {
        if (err && err.name === 'RenderingCancelledException') return;
      }
    };

    if (immediateVector) {
      runVectorRender();
    } else {
      st.vectorTimer = setTimeout(runVectorRender, 120);
    }
  } else {
    clearVectorLayer(st);
  }

  return geom;
}
