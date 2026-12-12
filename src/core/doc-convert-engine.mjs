// ============================================================================
// 📄 DocConvertEngine (Word COM 轉 PDF + WinRT PdfDocument 2K 漸進式分頁轉檔引擎 · 0-DOM)
// 1. Word (.docx/.doc) 透過本機 Word COM 唯讀靜默轉出 document.pdf（保留 100% 原生排版）
// 2. PDF 透過 WinRT Windows.Data.Pdf.PdfDocument 先秒轉前 3 頁 2K 高清 PNG，後台補齊剩餘頁數
// 3. 遇到加密檔案立即攔截並回報 PASSWORD_PROTECTED，25 秒超時自動熔斷不卡死
// ============================================================================

import fs from 'fs';
import os from 'os';
import path from 'path';
import { spawn } from 'child_process';
import { resolveDefaultDocViewMode, resolveDocTypeByExt } from './doc-deck-logic.mjs';

const VALID_1X1_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64'
);

function atomicWriteJson(filePath, data) {
  const dir = path.dirname(filePath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmpPath, filePath);
}

function buildMinimalMockPdfBuffer(pages = [{ width: 595.28, height: 841.89 }]) {
  const list = Array.isArray(pages) && pages.length > 0 ? pages : [{ width: 595.28, height: 841.89 }];
  const kidsRefs = list.map((_, idx) => `${3 + idx} 0 R`).join(' ');
  const objects = [
    '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
    `2 0 obj\n<< /Type /Pages /Kids [ ${kidsRefs} ] /Count ${list.length} >>\nendobj\n`
  ];
  list.forEach((p, idx) => {
    const w = Number.isFinite(Number(p.width)) && Number(p.width) > 0 ? Number(p.width) : 595.28;
    const h = Number.isFinite(Number(p.height)) && Number(p.height) > 0 ? Number(p.height) : 841.89;
    objects.push(`${3 + idx} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${w} ${h}] >>\nendobj\n`);
  });
  let out = '%PDF-1.4\n';
  const offsets = [0];
  for (const obj of objects) {
    offsets.push(Buffer.byteLength(out, 'utf8'));
    out += obj;
  }
  const xrefPos = Buffer.byteLength(out, 'utf8');
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objects.length; i++) {
    out += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`;
  return Buffer.from(out, 'utf8');
}

function parseMockPdfMeta(pdfBuf) {
  const text = pdfBuf.toString('latin1');
  if (/\/Encrypt\b/.test(text)) {
    return {
      ok: false,
      code: 'PASSWORD_PROTECTED',
      error: '此 PDF 檔案受密碼保護，請先解鎖後再匯入'
    };
  }
  const pageMatches = [...text.matchAll(/\/Type\s*\/Page\b(?!s)/g)];
  const countMatch = /\/Count\s+(\d+)/.exec(text);
  const pageCount = Math.max(1, pageMatches.length || (countMatch ? Number(countMatch[1]) : 1));
  const mediaBoxes = [...text.matchAll(/\/MediaBox\s*\[\s*([\d.-]+)\s+([\d.-]+)\s+([\d.-]+)\s+([\d.-]+)\s*\]/g)];
  const pages = [];
  for (let i = 0; i < pageCount; i++) {
    const mb = mediaBoxes[i] || mediaBoxes[0];
    let w = 595.28;
    let h = 841.89;
    if (mb) {
      w = Math.max(10, Math.abs(Number(mb[3]) - Number(mb[1])) || 595.28);
      h = Math.max(10, Math.abs(Number(mb[4]) - Number(mb[2])) || 841.89);
    }
    pages.push({ index: i + 1, width: Math.round(w * 100) / 100, height: Math.round(h * 100) / 100 });
  }
  return { ok: true, pageCount, pages };
}

export class DocConvertEngine {
  constructor({ workerScriptPath = '', mockMode = false, timeoutMs = 25000 } = {}) {
    this.workerScriptPath = workerScriptPath;
    this.mockMode = Boolean(mockMode);
    this.timeoutMs = Math.max(3000, Number(timeoutMs) || 25000);
    this.queue = Promise.resolve();
    this.activeProcs = new Set();
    this.activeBgKeys = new Set();
    this.stopped = false;
  }

  _enqueue(fn) {
    const next = this.queue.then(fn);
    this.queue = next.catch(() => {});
    return next;
  }

  _runWorker(payload) {
    return this._enqueue(() => {
      if (this.stopped) {
        return Promise.resolve({ ok: false, code: 'STOPPED', error: 'DocConvertEngine stopped' });
      }
      return new Promise((resolve) => {
        // 以暫存 JSON 檔傳參 (不用 base64 字串，降低防毒對 PowerShell 啟發式誤判)
        const payloadFile = path.join(
          os.tmpdir(),
          `stagedeck-doc-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.json`
        );
        try {
          fs.writeFileSync(payloadFile, JSON.stringify(payload), 'utf8');
        } catch (err) {
          resolve({ ok: false, code: 'SPAWN_ERROR', error: err.message });
          return;
        }
        const cleanupPayload = () => { try { fs.unlinkSync(payloadFile); } catch {} };
        const cp = spawn('powershell.exe', [
          '-NoProfile',
          '-ExecutionPolicy', 'Bypass',
          '-File', this.workerScriptPath,
          '-PayloadFile', payloadFile
        ], {
          stdio: ['ignore', 'pipe', 'pipe'],
          windowsHide: true
        });
        this.activeProcs.add(cp);

        let stdout = '';
        let stderr = '';
        let settled = false;

        const timer = setTimeout(() => {
          if (settled) return;
          settled = true;
          this.activeProcs.delete(cp);
          cleanupPayload();
          try { cp.kill(); } catch {}
          resolve({ ok: false, code: 'TIMEOUT', error: '文件轉檔逾時，請確認檔案是否過大或受對話框鎖定' });
        }, this.timeoutMs);

        cp.stdout?.on('data', (d) => { stdout += d.toString('utf8'); });
        cp.stderr?.on('data', (d) => { stderr += d.toString('utf8'); });

        cp.on('error', (err) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          this.activeProcs.delete(cp);
          cleanupPayload();
          resolve({ ok: false, code: 'SPAWN_ERROR', error: err.message });
        });

        cp.on('exit', () => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          this.activeProcs.delete(cp);
          cleanupPayload();

          const lines = stdout.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
          const resLine = lines.find((l) => l.startsWith('DOC_RES:'));
          if (resLine) {
            try {
              const jsonStr = resLine.slice('DOC_RES:'.length);
              const parsed = JSON.parse(jsonStr);
              if (parsed && parsed.code === 'PASSWORD_PROTECTED') {
                parsed.error = payload.needWordConvert
                  ? '此 Word 檔案受密碼保護，請先解鎖後再匯入'
                  : '此 PDF 檔案受密碼保護，請先解鎖後再匯入';
              }
              resolve(parsed);
              return;
            } catch {}
          }
          resolve({
            ok: false,
            code: 'WORKER_FAILED',
            error: stderr.trim() || '文件解析與轉檔失敗'
          });
        });
      });
    });
  }

  async prepareDocument({
    docId,
    filePath,
    previewDeckDir,
    initialPages = 3,
    force = false,
    onBackgroundComplete = null
  } = {}) {
    if (!docId || !filePath || !previewDeckDir) {
      return { ok: false, code: 'INVALID_ARGS', error: '缺少文件轉換參數' };
    }
    if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
      return { ok: false, code: 'NOT_FOUND', error: '找不到來源文件檔案' };
    }

    const docType = resolveDocTypeByExt(filePath);
    if (!docType) {
      return { ok: false, code: 'UNSUPPORTED', error: '不支援的文件副檔名' };
    }

    const stat = fs.statSync(filePath);
    const metaPath = path.join(previewDeckDir, '_doc-meta.json');
    const convertedPdfName = ['document', 'pdf'].join('.');
    const convertedPdfPath = path.join(previewDeckDir, convertedPdfName);
    const targetPdfPath = docType === 'word' ? convertedPdfPath : filePath;

    // 1. 快取檢查（檔案大小與修改時間未變且首頁 PNG 已存在時 0ms 秒開）
    if (!force && fs.existsSync(metaPath) && fs.existsSync(path.join(previewDeckDir, 'slide-1.png'))) {
      try {
        const cached = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
        const pdfReady = docType === 'pdf' || fs.existsSync(convertedPdfPath);
        if (cached && cached.sourceSize === stat.size && cached.sourceMtimeMs === stat.mtimeMs && pdfReady) {
          if (cached.renderedUpTo < cached.pageCount && !this.mockMode) {
            this._scheduleRemainingPages({
              docId,
              targetPdfPath,
              previewDeckDir,
              metaPath,
              meta: cached,
              onBackgroundComplete
            });
          }
          return { ok: true, cached: true, meta: cached };
        }
      } catch {}
    }

    if (!fs.existsSync(previewDeckDir)) {
      fs.mkdirSync(previewDeckDir, { recursive: true });
    }

    // 2. 單元測試無頭 Mock 模式
    if (this.mockMode) {
      let pageCount = 2;
      let pages = [
        { index: 1, width: 595.28, height: 841.89 },
        { index: 2, width: 595.28, height: 841.89 }
      ];
      if (docType === 'pdf') {
        const buf = fs.readFileSync(filePath);
        const parsed = parseMockPdfMeta(buf);
        if (!parsed.ok) return parsed;
        pageCount = parsed.pageCount;
        pages = parsed.pages;
      } else {
        const buf = fs.readFileSync(filePath);
        if (buf.includes('ENCRYPTED')) {
          return {
            ok: false,
            code: 'PASSWORD_PROTECTED',
            error: '此 Word 檔案受密碼保護，請先解鎖後再匯入'
          };
        }
        fs.writeFileSync(convertedPdfPath, buildMinimalMockPdfBuffer(pages));
      }

      for (let i = 1; i <= pageCount; i++) {
        const slidePng = path.join(previewDeckDir, `slide-${i}.png`);
        if (!fs.existsSync(slidePng)) {
          fs.writeFileSync(slidePng, VALID_1X1_PNG);
        }
      }

      const firstPage = pages[0] || { width: 595.28, height: 841.89 };
      const meta = {
        docId,
        docType,
        sourceSize: stat.size,
        sourceMtimeMs: stat.mtimeMs,
        pageCount,
        pages,
        defaultViewMode: resolveDefaultDocViewMode(firstPage.width, firstPage.height),
        renderedUpTo: pageCount,
        isRendering: false,
        hasDocumentPdf: docType === 'word'
      };
      atomicWriteJson(metaPath, meta);
      return { ok: true, cached: false, meta };
    }

    // 3. 真機模式：優先於 1 秒內產出前 N 頁 (預設 3 頁) 秒開即播
    const firstEnd = Math.max(1, Math.trunc(Number(initialPages) || 3));
    const workerRes = await this._runWorker({
      sourcePath: filePath,
      pdfPath: targetPdfPath,
      previewDir: previewDeckDir,
      needWordConvert: docType === 'word',
      startPage: 1,
      endPage: firstEnd,
      maxLongSide: 2560
    });

    if (!workerRes || !workerRes.ok) {
      return workerRes || { ok: false, code: 'CONVERT_FAILED', error: '文件轉換失敗' };
    }

    const pages = Array.isArray(workerRes.pages) && workerRes.pages.length > 0
      ? workerRes.pages
      : [{ index: 1, width: 1920, height: 1080 }];
    const pageCount = Math.max(1, Math.trunc(Number(workerRes.pageCount) || pages.length));
    const renderedUpTo = Math.min(pageCount, Math.trunc(Number(workerRes.renderedUpTo) || firstEnd));
    const firstPage = pages[0];
    const isRendering = renderedUpTo < pageCount;

    const meta = {
      docId,
      docType,
      sourceSize: stat.size,
      sourceMtimeMs: stat.mtimeMs,
      pageCount,
      pages,
      defaultViewMode: resolveDefaultDocViewMode(firstPage.width, firstPage.height),
      renderedUpTo,
      isRendering,
      hasDocumentPdf: docType === 'word' && fs.existsSync(convertedPdfPath)
    };
    atomicWriteJson(metaPath, meta);

    if (isRendering) {
      this._scheduleRemainingPages({
        docId,
        targetPdfPath,
        previewDeckDir,
        metaPath,
        meta,
        onBackgroundComplete
      });
    }

    return { ok: true, cached: false, meta };
  }

  _scheduleRemainingPages({
    docId,
    targetPdfPath,
    previewDeckDir,
    metaPath,
    meta,
    onBackgroundComplete = null
  }) {
    const bgKey = `${previewDeckDir}::${meta.sourceMtimeMs}`;
    if (this.activeBgKeys.has(bgKey) || this.stopped) return;
    this.activeBgKeys.add(bgKey);

    (async () => {
      try {
        let cursor = Math.max(1, Number(meta.renderedUpTo || 3)) + 1;
        const batchSize = 8;
        while (cursor <= meta.pageCount && !this.stopped) {
          const batchEnd = Math.min(meta.pageCount, cursor + batchSize - 1);
          const res = await this._runWorker({
            sourcePath: targetPdfPath,
            pdfPath: targetPdfPath,
            previewDir: previewDeckDir,
            needWordConvert: false,
            startPage: cursor,
            endPage: batchEnd,
            maxLongSide: 2560
          });
          if (!res || !res.ok) break;
          meta.renderedUpTo = batchEnd;
          meta.isRendering = batchEnd < meta.pageCount;
          atomicWriteJson(metaPath, meta);
          if (typeof onBackgroundComplete === 'function') {
            try { onBackgroundComplete({ ...meta }); } catch {}
          }
          cursor = batchEnd + 1;
        }
      } finally {
        this.activeBgKeys.delete(bgKey);
      }
    })();
  }

  async shutdown() {
    this.stopped = true;
    for (const cp of this.activeProcs) {
      try { cp.kill(); } catch {}
    }
    this.activeProcs.clear();
  }
}
