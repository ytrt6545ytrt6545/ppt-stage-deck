// ============================================================================
// 🗄️ LibraryPoolStore (跨場次永久常用素材池與 6 宮格快捷盤持久化倉庫 · 0-DOM)
// 實體檔案獨立保存於 assets/media-pool/，退出系統 (purgeAllAssets) 絕不清除！
// ============================================================================

import fs from 'fs';
import path from 'path';
import { normalizeTextDeckPayload } from './text-deck-logic.mjs';
import { normalizeOverlayItem } from './overlay-logic.mjs';
import { resolveDocTypeByExt, resolveDefaultDocViewMode } from './doc-deck-logic.mjs';
import {
  normalizeShotboxConfig,
  assignShotboxPad,
  clearShotboxPad,
  setShotboxTriggerMode,
  pruneDeletedLibraryFromShotbox
} from './shotbox-pool-logic.mjs';

function sanitizeFileBase(raw, fallback = 'asset') {
  const cleaned = String(raw ?? '')
    .trim()
    .replace(/[<>:"/\\|?*\x00-\x1F]+/g, '_')
    .replace(/^\.+/, '')
    .slice(0, 80);
  return cleaned || `${fallback}_${Date.now().toString(36)}`;
}

function atomicWriteJson(filePath, data) {
  const dir = path.dirname(filePath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  const jsonText = JSON.stringify(data, null, 2);
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 6)}.tmp`;
  fs.writeFileSync(tmpPath, jsonText, 'utf8');
  try {
    fs.renameSync(tmpPath, filePath);
  } catch (err) {
    if (err && (err.code === 'EPERM' || err.code === 'EBUSY')) {
      fs.writeFileSync(filePath, jsonText, 'utf8');
      try { fs.rmSync(tmpPath, { force: true }); } catch {}
    } else {
      throw err;
    }
  }
}

function copyDirRecursiveSync(srcDir, destDir) {
  if (!fs.existsSync(srcDir)) return;
  if (!fs.existsSync(destDir)) {
    fs.mkdirSync(destDir, { recursive: true });
  }
  for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
    const s = path.join(srcDir, entry.name);
    const d = path.join(destDir, entry.name);
    if (entry.isDirectory()) {
      copyDirRecursiveSync(s, d);
    } else if (entry.isFile()) {
      fs.copyFileSync(s, d);
    }
  }
}

function linkOrCopyReadOnlyFileIfMissing(src, dest) {
  if (fs.existsSync(dest)) {
    return { reused: true };
  }
  const destDir = path.dirname(dest);
  if (!fs.existsSync(destDir)) {
    fs.mkdirSync(destDir, { recursive: true });
  }
  try {
    fs.linkSync(src, dest);
  } catch {
    fs.copyFileSync(src, dest);
  }
  return { reused: false };
}

export class LibraryPoolStore {
  constructor({ libraryDir }) {
    this.libraryDir = libraryDir;
    this.slidesDir = path.join(libraryDir, 'slides');
    this.docsDir = path.join(libraryDir, 'docs');
    this.previewsDir = path.join(libraryDir, 'previews');
    this.videosDir = path.join(libraryDir, 'videos');
    this.imagesDir = path.join(libraryDir, 'images');
    this.audiosDir = path.join(libraryDir, 'audios');
    this.cuesDir = path.join(libraryDir, 'cues');
    this.manifestPath = path.join(libraryDir, '_manifest.json');
    this.shotboxPath = path.join(libraryDir, '_shotbox.json');
    this.ensureDirs();
  }

  ensureDirs() {
    for (const d of [
      this.libraryDir,
      this.slidesDir,
      this.docsDir,
      this.previewsDir,
      this.videosDir,
      this.imagesDir,
      this.audiosDir,
      this.cuesDir
    ]) {
      if (d && !fs.existsSync(d)) {
        fs.mkdirSync(d, { recursive: true });
      }
    }
  }

  loadManifest() {
    try {
      if (!fs.existsSync(this.manifestPath)) {
        return { titles: {}, pptMeta: {}, docMeta: {} };
      }
      const raw = JSON.parse(fs.readFileSync(this.manifestPath, 'utf8'));
      return {
        titles: raw && typeof raw.titles === 'object' && !Array.isArray(raw.titles) ? raw.titles : {},
        pptMeta: raw && typeof raw.pptMeta === 'object' && !Array.isArray(raw.pptMeta) ? raw.pptMeta : {},
        docMeta: raw && typeof raw.docMeta === 'object' && !Array.isArray(raw.docMeta) ? raw.docMeta : {}
      };
    } catch {
      return { titles: {}, pptMeta: {}, docMeta: {} };
    }
  }

  saveManifest(manifest) {
    const safe = {
      titles: manifest?.titles && typeof manifest.titles === 'object' ? manifest.titles : {},
      pptMeta: manifest?.pptMeta && typeof manifest.pptMeta === 'object' ? manifest.pptMeta : {},
      docMeta: manifest?.docMeta && typeof manifest.docMeta === 'object' ? manifest.docMeta : {}
    };
    atomicWriteJson(this.manifestPath, safe);
    return safe;
  }

  updatePptMeta(metaMap = {}) {
    if (!metaMap || typeof metaMap !== 'object') return;
    const manifest = this.loadManifest();
    manifest.pptMeta = { ...manifest.pptMeta, ...metaMap };
    this.saveManifest(manifest);
  }

  updateDocMeta(metaMap = {}) {
    if (!metaMap || typeof metaMap !== 'object') return;
    const manifest = this.loadManifest();
    manifest.docMeta = { ...manifest.docMeta, ...metaMap };
    this.saveManifest(manifest);
  }

  loadShotbox() {
    try {
      if (!fs.existsSync(this.shotboxPath)) {
        return normalizeShotboxConfig(null);
      }
      const raw = JSON.parse(fs.readFileSync(this.shotboxPath, 'utf8'));
      return normalizeShotboxConfig(raw);
    } catch {
      return normalizeShotboxConfig(null);
    }
  }

  saveShotbox(rawConfig) {
    const normalized = normalizeShotboxConfig(rawConfig);
    atomicWriteJson(this.shotboxPath, normalized);
    return normalized;
  }

  setTriggerMode(mode) {
    const next = setShotboxTriggerMode(this.loadShotbox(), mode);
    return this.saveShotbox(next);
  }

  assignPad(padId, libraryId, customLabel = '') {
    const next = assignShotboxPad(this.loadShotbox(), padId, libraryId, customLabel);
    return this.saveShotbox(next);
  }

  clearPad(padId) {
    const next = clearShotboxPad(this.loadShotbox(), padId);
    return this.saveShotbox(next);
  }

  resolveTargetDirByExt(fileName) {
    const ext = path.extname(String(fileName || '')).toLowerCase();
    if (['.pptx', '.ppt', '.ppsx', '.pptm', '.ppsm'].includes(ext)) {
      return { dir: this.slidesDir, type: 'ppt', ext };
    }
    const docType = resolveDocTypeByExt(fileName);
    if (docType) {
      return { dir: this.docsDir, type: docType, ext };
    }
    if (['.mp4', '.webm', '.mov', '.mkv'].includes(ext)) {
      return { dir: this.videosDir, type: 'video', ext };
    }
    if (['.png', '.jpg', '.jpeg', '.webp', '.svg', '.gif'].includes(ext)) {
      return { dir: this.imagesDir, type: 'image', ext };
    }
    if (['.mp3', '.wav', '.m4a', '.aac', '.ogg', '.flac'].includes(ext)) {
      return { dir: this.audiosDir, type: 'audio', ext };
    }
    return null;
  }

  scanAll(externalPptMeta = {}, externalDocMeta = {}) {
    this.ensureDirs();
    const manifest = this.loadManifest();
    const titles = manifest.titles || {};
    const pptMetaMap = { ...(manifest.pptMeta || {}), ...(externalPptMeta || {}) };
    const docMetaMap = { ...(manifest.docMeta || {}), ...(externalDocMeta || {}) };
    const items = [];

    // 1. 圖片 (images)
    const imgFiles = fs.readdirSync(this.imagesDir)
      .filter((f) => /\.(png|jpe?g|webp|svg|gif)$/i.test(f))
      .sort((a, b) => a.localeCompare(b, 'zh-Hant-TW'));
    for (const fileName of imgFiles) {
      const base = fileName.replace(/\.(png|jpe?g|webp|svg|gif)$/i, '');
      const id = `lib_img_${base}`;
      const fullPath = path.join(this.imagesDir, fileName);
      const stat = fs.statSync(fullPath);
      const url = `/media-pool/images/${encodeURIComponent(fileName)}`;
      items.push({
        id,
        type: 'image',
        fileName,
        title: titles[id] || base.replace(/[-_]/g, ' '),
        sizeKB: Math.max(1, Math.round(stat.size / 1024)),
        url,
        thumbUrl: url,
        isLibraryItem: true
      });
    }

    // 2. 影片 (videos)
    const vidFiles = fs.readdirSync(this.videosDir)
      .filter((f) => /\.(mp4|webm|mov|mkv)$/i.test(f))
      .sort((a, b) => a.localeCompare(b, 'zh-Hant-TW'));
    for (const fileName of vidFiles) {
      const base = fileName.replace(/\.(mp4|webm|mov|mkv)$/i, '');
      const id = `lib_vid_${base}`;
      const fullPath = path.join(this.videosDir, fileName);
      const stat = fs.statSync(fullPath);
      const url = `/media-pool/videos/${encodeURIComponent(fileName)}`;
      items.push({
        id,
        type: 'video',
        fileName,
        title: titles[id] || base.replace(/[-_]/g, ' '),
        sizeMB: Math.round((stat.size / (1024 * 1024)) * 10) / 10,
        url,
        isLibraryItem: true
      });
    }

    // 3. 音訊 (audios)
    const audFiles = fs.readdirSync(this.audiosDir)
      .filter((f) => /\.(mp3|wav|m4a|aac|ogg|flac|webm)$/i.test(f))
      .sort((a, b) => a.localeCompare(b, 'zh-Hant-TW'));
    for (const fileName of audFiles) {
      const base = fileName.replace(/\.(mp3|wav|m4a|aac|ogg|flac|webm)$/i, '');
      // 以 _txtbind_ 開頭的音檔為文字卡專屬隨附音檔，不單獨重複列出於音訊清單
      if (base.startsWith('_txtbind_')) continue;
      const id = `lib_aud_${base}`;
      const fullPath = path.join(this.audiosDir, fileName);
      const stat = fs.statSync(fullPath);
      const url = `/media-pool/audios/${encodeURIComponent(fileName)}`;
      items.push({
        id,
        type: 'audio',
        fileName,
        title: titles[id] || base.replace(/[-_]/g, ' '),
        sizeMB: Math.round((stat.size / (1024 * 1024)) * 100) / 100,
        url,
        isLibraryItem: true
      });
    }

    // 4. 簡報 (slides)
    const pptFiles = fs.readdirSync(this.slidesDir)
      .filter((f) => /\.(pptx|ppt|ppsx|pptm|ppsm)$/i.test(f) && !f.startsWith('~$'))
      .sort((a, b) => a.localeCompare(b, 'zh-Hant-TW'));
    for (const fileName of pptFiles) {
      const rawDeckId = fileName.replace(/\.(pptx|ppt|ppsx|pptm|ppsm)$/i, '');
      const id = `lib_ppt_${rawDeckId}`;
      const fullPath = path.join(this.slidesDir, fileName);
      const stat = fs.statSync(fullPath);
      const meta = pptMetaMap[rawDeckId] || pptMetaMap[fileName] || {};
      const previewDeckDir = path.join(this.previewsDir, rawDeckId);
      let exportedCount = 0;
      if (fs.existsSync(previewDeckDir)) {
        exportedCount = fs.readdirSync(previewDeckDir).filter((f) => /^slide-\d+\.png$/i.test(f)).length;
      }
      const rawCount = Number(meta.slideCount || exportedCount || 1);
      const slideCount = Math.max(1, Number.isFinite(rawCount) ? Math.trunc(rawCount) : 1);
      const slides = [];
      for (let i = 1; i <= slideCount; i++) {
        const rawClicks = meta.slideClicks && typeof meta.slideClicks[i - 1] === 'number' ? meta.slideClicks[i - 1] : 0;
        const clickCount = Math.max(0, Number.isFinite(rawClicks) ? Math.trunc(rawClicks) : 0);
        slides.push({
          index: i,
          clickCount,
          previewUrl: `/media-pool/previews/${encodeURIComponent(rawDeckId)}/slide-${i}.png`
        });
      }
      items.push({
        id,
        type: 'ppt',
        rawDeckId,
        fileName,
        title: titles[id] || meta.title || rawDeckId.replace(/[-_]/g, ' '),
        sizeKB: Math.max(1, Math.round(stat.size / 1024)),
        slideCount,
        slides,
        thumbUrl: slides[0]?.previewUrl || null,
        isLibraryItem: true
      });
    }

    // 4.5 PDF / Word 文件 (docs)
    const docFiles = fs.existsSync(this.docsDir)
      ? fs.readdirSync(this.docsDir)
        .filter((f) => /\.(pdf|docx|doc)$/i.test(f) && !f.startsWith('~$'))
        .sort((a, b) => a.localeCompare(b, 'zh-Hant-TW'))
      : [];
    for (const fileName of docFiles) {
      const docType = resolveDocTypeByExt(fileName) || 'pdf';
      const rawBase = fileName.replace(/\.(pdf|docx|doc)$/i, '');
      const rawDeckId = `${docType}_${rawBase}`;
      const id = `lib_${docType}_${rawBase}`;
      const fullPath = path.join(this.docsDir, fileName);
      const stat = fs.statSync(fullPath);
      const previewDeckDir = path.join(this.previewsDir, rawDeckId);
      let diskMeta = {};
      const diskMetaFile = path.join(previewDeckDir, '_doc-meta.json');
      if (fs.existsSync(diskMetaFile)) {
        try {
          diskMeta = JSON.parse(fs.readFileSync(diskMetaFile, 'utf8')) || {};
        } catch {}
      }
      const meta = { ...diskMeta, ...(docMetaMap[rawDeckId] || docMetaMap[id] || docMetaMap[fileName] || {}) };
      let exportedCount = 0;
      if (fs.existsSync(previewDeckDir)) {
        exportedCount = fs.readdirSync(previewDeckDir).filter((f) => /^slide-\d+\.png$/i.test(f)).length;
      }
      const rawCount = Number(meta.pageCount || meta.slideCount || exportedCount || 1);
      const slideCount = Math.max(1, Number.isFinite(rawCount) ? Math.trunc(rawCount) : 1);
      const metaPages = Array.isArray(meta.pages) ? meta.pages : [];
      const slides = [];
      for (let i = 1; i <= slideCount; i++) {
        const pMeta = metaPages[i - 1] || {};
        const pw = Number.isFinite(Number(pMeta.width)) && Number(pMeta.width) > 0 ? Number(pMeta.width) : 595.28;
        const ph = Number.isFinite(Number(pMeta.height)) && Number(pMeta.height) > 0 ? Number(pMeta.height) : 841.89;
        slides.push({
          index: i,
          width: pw,
          height: ph,
          clickCount: 0,
          previewUrl: `/media-pool/previews/${encodeURIComponent(rawDeckId)}/slide-${i}.png`
        });
      }
      const firstPage = slides[0] || { width: 595.28, height: 841.89 };
      const defaultViewMode = meta.defaultViewMode || resolveDefaultDocViewMode(firstPage.width, firstPage.height);
      const pdfUrl = docType === 'pdf'
        ? `/media-pool/docs/${encodeURIComponent(fileName)}`
        : `/media-pool/previews/${encodeURIComponent(rawDeckId)}/${['document', 'pdf'].join('.')}`;

      items.push({
        id,
        type: docType,
        rawDeckId,
        fileName,
        title: titles[id] || meta.title || rawBase.replace(/[-_]/g, ' '),
        sizeKB: Math.max(1, Math.round(stat.size / 1024)),
        slideCount,
        slides,
        pdfUrl,
        defaultViewMode,
        isRendering: Boolean(meta.isRendering),
        renderedUpTo: Number.isFinite(Number(meta.renderedUpTo)) ? Math.trunc(Number(meta.renderedUpTo)) : exportedCount,
        thumbUrl: slides[0]?.previewUrl || null,
        isLibraryItem: true
      });
    }

    // 5. 文字速投卡 / 大慈恩手抄稿講次 / 廣論網頁卡 (cues/*.json)
    const cueFiles = fs.readdirSync(this.cuesDir)
      .filter((f) => /\.json$/i.test(f) && !f.startsWith('_'))
      .sort((a, b) => a.localeCompare(b, 'zh-Hant-TW'));
    for (const fileName of cueFiles) {
      const fullPath = path.join(this.cuesDir, fileName);
      try {
        const parsed = JSON.parse(fs.readFileSync(fullPath, 'utf8'));
        if (!parsed || typeof parsed !== 'object' || !parsed.id || !parsed.type) continue;
        const id = String(parsed.id);
        if (parsed.type === 'text' && parsed.textDeck) {
          const td = normalizeTextDeckPayload({ ...parsed.textDeck, id });
          items.push({
            id,
            type: 'text',
            fileName,
            title: titles[id] || parsed.title || td.title || '常用文字卡',
            textDeck: td,
            hasAudio: Boolean(td.hasAudio),
            totalPages: td.totalPages || 1,
            totalSentences: td.totalSentences || 0,
            isLibraryItem: true
          });
        } else if (parsed.type === 'amrtf' && parsed.cue) {
          items.push({
            id,
            type: 'amrtf',
            fileName,
            cueId: parsed.cue.id || id,
            title: titles[id] || parsed.title || parsed.cue.title || '大慈恩手抄稿',
            seriesId: parsed.cue.seriesId || 'ggl',
            seriesLabel: parsed.cue.seriesLabel || '大慈恩',
            lessonInput: parsed.cue.lessonInput || '',
            engineType: parsed.cue.engineType || 'audio',
            url: parsed.cue.url || '',
            cue: structuredClone(parsed.cue),
            isLibraryItem: true
          });
        } else if (parsed.type === 'web' && parsed.cue) {
          items.push({
            id,
            type: 'web',
            fileName,
            cueId: parsed.cue.id || id,
            title: titles[id] || parsed.title || parsed.cue.title || '廣論網頁卡',
            sourceType: parsed.cue.sourceType || 'generic-web',
            originalUrl: parsed.cue.originalUrl || parsed.cue.url || '',
            playableUrl: parsed.cue.playableUrl || parsed.cue.url || '',
            url: parsed.cue.playableUrl || parsed.cue.url || '',
            meta: parsed.cue.meta ? structuredClone(parsed.cue.meta) : {},
            cue: structuredClone(parsed.cue),
            isLibraryItem: true
          });
        } else if (parsed.type === 'overlay' && parsed.overlay) {
          const ov = normalizeOverlayItem({ ...parsed.overlay, sourceLibraryId: id }, { resetTimer: false });
          items.push({
            id,
            type: 'overlay',
            fileName,
            title: titles[id] || parsed.title || ov.title || '疊加素材',
            kind: ov.kind,
            overlay: ov,
            isLibraryItem: true
          });
        }
      } catch { }
    }

    return items;
  }

  findItem(libraryId, externalPptMeta = {}) {
    if (!libraryId) return null;
    const all = this.scanAll(externalPptMeta);
    return all.find((it) => it.id === libraryId || it.fileName === libraryId) || null;
  }

  renameItem(libraryId, newTitle) {
    const cleanId = String(libraryId || '').trim();
    const cleanTitle = String(newTitle || '').trim().slice(0, 80);
    if (!cleanId || !cleanTitle) return { ok: false, error: '名稱不可為空白' };
    const item = this.findItem(cleanId);
    if (!item) return { ok: false, error: '找不到指定的素材池項目' };

    const manifest = this.loadManifest();
    manifest.titles[cleanId] = cleanTitle;
    this.saveManifest(manifest);

    // 若為 cue JSON，同步更新其內部 title
    if (['text', 'amrtf', 'web', 'overlay'].includes(item.type) && item.fileName) {
      const cuePath = path.resolve(this.cuesDir, path.basename(item.fileName));
      if (cuePath.startsWith(path.resolve(this.cuesDir) + path.sep) && fs.existsSync(cuePath)) {
        try {
          const raw = JSON.parse(fs.readFileSync(cuePath, 'utf8'));
          raw.title = cleanTitle;
          if (raw.textDeck) raw.textDeck.title = cleanTitle;
          if (raw.cue) raw.cue.title = cleanTitle;
          if (raw.overlay) raw.overlay.title = cleanTitle;
          atomicWriteJson(cuePath, raw);
        } catch { }
      }
    }

    return { ok: true, id: cleanId, title: cleanTitle };
  }

  deleteItem(libraryId) {
    const cleanId = String(libraryId || '').trim();
    if (!cleanId) return { deleted: false };
    const item = this.findItem(cleanId);
    if (!item) return { deleted: false };

    let targetDir = null;
    if (item.type === 'image') targetDir = this.imagesDir;
    else if (item.type === 'video') targetDir = this.videosDir;
    else if (item.type === 'audio') targetDir = this.audiosDir;
    else if (item.type === 'ppt') targetDir = this.slidesDir;
    else if (item.type === 'pdf' || item.type === 'word') targetDir = this.docsDir;
    else if (['text', 'amrtf', 'web', 'overlay'].includes(item.type)) targetDir = this.cuesDir;

    if (targetDir && item.fileName) {
      const resolvedRoot = path.resolve(targetDir);
      const fullPath = path.resolve(targetDir, path.basename(item.fileName));
      if (fullPath.startsWith(resolvedRoot + path.sep) && fs.existsSync(fullPath)) {
        fs.rmSync(fullPath, { force: true });
      }
    }

    if ((item.type === 'ppt' || item.type === 'pdf' || item.type === 'word') && item.rawDeckId) {
      const prevDir = path.resolve(this.previewsDir, path.basename(item.rawDeckId));
      if (prevDir.startsWith(path.resolve(this.previewsDir) + path.sep) && fs.existsSync(prevDir)) {
        fs.rmSync(prevDir, { recursive: true, force: true });
      }
    }

    if (item.type === 'text' && item.textDeck?.audioFileName && String(item.textDeck.audioFileName).startsWith('_txtbind_')) {
      const boundAud = path.resolve(this.audiosDir, path.basename(item.textDeck.audioFileName));
      if (boundAud.startsWith(path.resolve(this.audiosDir) + path.sep) && fs.existsSync(boundAud)) {
        fs.rmSync(boundAud, { force: true });
      }
    }

    const manifest = this.loadManifest();
    delete manifest.titles[cleanId];
    this.saveManifest(manifest);

    // 同步清理 6 宮格中指向已刪除母本的槽位
    const remainingIds = this.scanAll().map((x) => x.id);
    const cleanedShotbox = pruneDeletedLibraryFromShotbox(this.loadShotbox(), remainingIds);
    this.saveShotbox(cleanedShotbox);

    return { deleted: true, deletedItem: item, shotbox: cleanedShotbox };
  }

  /**
   * 將電腦外部檔案或當日流程實體檔案複製鎖入永久素材池 (防刪除/防移動)
   */
  importPhysicalFile({ sourcePath, fileName, previewSrcDir = null, customTitle = '' } = {}) {
    if (!sourcePath || !fs.existsSync(sourcePath) || !fs.statSync(sourcePath).isFile()) {
      return { ok: false, error: '來源檔案不存在' };
    }
    const baseName = sanitizeFileBase(path.basename(fileName || sourcePath));
    const targetInfo = this.resolveTargetDirByExt(baseName);
    if (!targetInfo) {
      return { ok: false, error: '不支援的素材檔案格式' };
    }

    const destPath = path.resolve(targetInfo.dir, baseName);
    if (!destPath.startsWith(path.resolve(targetInfo.dir) + path.sep)) {
      return { ok: false, error: '非法的目標檔案路徑' };
    }

    if (path.resolve(sourcePath) !== destPath) {
      fs.copyFileSync(sourcePath, destPath);
    }

    const rawBase = baseName.replace(/\.[^.]+$/, '');
    if (targetInfo.type === 'ppt' && previewSrcDir && fs.existsSync(previewSrcDir)) {
      const destPrevDir = path.join(this.previewsDir, rawBase);
      copyDirRecursiveSync(previewSrcDir, destPrevDir);
    } else if ((targetInfo.type === 'pdf' || targetInfo.type === 'word') && previewSrcDir && fs.existsSync(previewSrcDir)) {
      const destPrevDir = path.join(this.previewsDir, `${targetInfo.type}_${rawBase}`);
      copyDirRecursiveSync(previewSrcDir, destPrevDir);
    }

    const prefixMap = {
      image: 'lib_img_',
      video: 'lib_vid_',
      audio: 'lib_aud_',
      ppt: 'lib_ppt_',
      pdf: 'lib_pdf_',
      word: 'lib_word_'
    };
    const libId = `${prefixMap[targetInfo.type]}${rawBase}`;
    if (customTitle && customTitle.trim()) {
      const manifest = this.loadManifest();
      manifest.titles[libId] = customTitle.trim().slice(0, 80);
      this.saveManifest(manifest);
    }

    return {
      ok: true,
      libraryId: libId,
      fileType: targetInfo.type,
      fileName: baseName,
      destPath
    };
  }

  /**
   * 將「文字速投卡 / 大慈恩手抄稿講次 / 廣論網頁卡」連同外觀樣式與綁定音檔封裝存入永久素材池
   */
  importCueSnapshot({ type, payload = {}, sourceAudioPath = null, overwriteId = null } = {}) {
    this.ensureDirs();
    if (type === 'text') {
      const rawTd = payload && typeof payload === 'object' ? payload : {};
      const cleanBase = sanitizeFileBase(rawTd.title || rawTd.id || 'text', 'text');
      const libId = rawTd.id && String(rawTd.id).startsWith('lib_txt_')
        ? sanitizeFileBase(rawTd.id)
        : `lib_txt_${cleanBase}_${Date.now().toString(36).slice(-4)}`;

      const clonedTd = structuredClone(rawTd);
      // 若文字卡綁定了音檔且提供實體來源路徑，一併複製到永久素材池防遺失！
      if (sourceAudioPath && fs.existsSync(sourceAudioPath) && fs.statSync(sourceAudioPath).isFile()) {
        const ext = path.extname(sourceAudioPath).toLowerCase() || '.webm';
        const boundAudioName = `_txtbind_${libId}${ext}`;
        const destAudioPath = path.join(this.audiosDir, boundAudioName);
        fs.copyFileSync(sourceAudioPath, destAudioPath);
        clonedTd.audioFileName = boundAudioName;
        clonedTd.audioUrl = `/media-pool/audios/${encodeURIComponent(boundAudioName)}`;
      }

      const normalizedTd = normalizeTextDeckPayload({
        ...clonedTd,
        id: libId
      });
      const fileData = {
        id: libId,
        type: 'text',
        title: normalizedTd.title || '常用文字卡',
        savedAt: Date.now(),
        textDeck: normalizedTd
      };
      atomicWriteJson(path.join(this.cuesDir, `${libId}.json`), fileData);
      return { ok: true, libraryId: libId, item: this.findItem(libId) };
    }

    if (type === 'amrtf') {
      const cue = payload && typeof payload === 'object' ? payload : {};
      if (!cue.url && !cue.seriesId) {
        return { ok: false, error: '缺少手抄稿講次資訊' };
      }
      const baseSlug = sanitizeFileBase(`${cue.seriesId || 'ggl'}_${cue.lessonInput || cue.id || 'cue'}`, 'amrtf');
      const libId = `lib_amrtf_${baseSlug}`;
      const storedCue = {
        id: libId,
        seriesId: cue.seriesId || 'ggl',
        seriesLabel: cue.seriesLabel || '大慈恩',
        lessonInput: cue.lessonInput || '',
        engineType: cue.engineType || 'audio',
        title: cue.title || '大慈恩手抄稿',
        url: cue.url || '',
        prefs: cue.prefs && typeof cue.prefs === 'object' ? structuredClone(cue.prefs) : null
      };
      const fileData = {
        id: libId,
        type: 'amrtf',
        title: storedCue.title,
        savedAt: Date.now(),
        cue: storedCue
      };
      atomicWriteJson(path.join(this.cuesDir, `${libId}.json`), fileData);
      return { ok: true, libraryId: libId, item: this.findItem(libId) };
    }

    if (type === 'web') {
      const cue = payload && typeof payload === 'object' ? payload : {};
      if (!cue.originalUrl && !cue.url && !cue.playableUrl) {
        return { ok: false, error: '缺少網頁舞台連結' };
      }
      const baseSlug = sanitizeFileBase(cue.title || cue.id || 'web', 'web');
      const libId = `lib_web_${baseSlug}_${Date.now().toString(36).slice(-4)}`;
      const storedCue = {
        id: libId,
        title: cue.title || '廣論網頁卡',
        sourceType: cue.sourceType || 'generic-web',
        originalUrl: cue.originalUrl || cue.url || '',
        playableUrl: cue.playableUrl || cue.url || '',
        url: cue.playableUrl || cue.url || '',
        meta: cue.meta && typeof cue.meta === 'object' ? structuredClone(cue.meta) : {}
      };
      const fileData = {
        id: libId,
        type: 'web',
        title: storedCue.title,
        savedAt: Date.now(),
        cue: storedCue
      };
      atomicWriteJson(path.join(this.cuesDir, `${libId}.json`), fileData);
      return { ok: true, libraryId: libId, item: this.findItem(libId) };
    }

    if (type === 'overlay') {
      const rawOvl = payload && typeof payload === 'object' ? payload : {};
      const cleanOverwrite = typeof overwriteId === 'string' && overwriteId.trim().startsWith('lib_ovl_')
        ? sanitizeFileBase(overwriteId.trim())
        : null;
      const baseSlug = sanitizeFileBase(rawOvl.title || rawOvl.kind || 'overlay', 'overlay');
      const libId = cleanOverwrite || `lib_ovl_${baseSlug}_${Date.now().toString(36).slice(-4)}`;
      const normalizedOvl = normalizeOverlayItem(
        {
          ...rawOvl,
          id: libId,
          sourceLibraryId: libId
        },
        { resetTimer: false }
      );
      const fileData = {
        id: libId,
        type: 'overlay',
        title: normalizedOvl.title,
        savedAt: Date.now(),
        overlay: normalizedOvl
      };
      atomicWriteJson(path.join(this.cuesDir, `${libId}.json`), fileData);
      if (cleanOverwrite) {
        const manifest = this.loadManifest();
        if (manifest.titles && manifest.titles[libId]) {
          manifest.titles[libId] = normalizedOvl.title;
          this.saveManifest(manifest);
        }
      }
      return { ok: true, libraryId: libId, item: this.findItem(libId) };
    }

    return { ok: false, error: '不支援的卡片類型' };
  }

  /**
   * 從常用素材池將指定素材複製派送至左上角「當日流程隊列」
   */
  copyToRuntimeFlow({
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
  } = {}) {
    const item = this.findItem(libraryId);
    if (!item) return { ok: false, error: '找不到指定的素材池項目' };

    if (item.type === 'image') {
      const src = path.join(this.imagesDir, item.fileName);
      const dest = path.join(imagesDir, item.fileName);
      const { reused } = linkOrCopyReadOnlyFileIfMissing(src, dest);
      const runtimeId = item.fileName.replace(/\.(png|jpe?g|webp|svg|gif)$/i, '');
      return { ok: true, type: 'image', runtimeId, flowKey: `image:${runtimeId}`, reused };
    }

    if (item.type === 'video') {
      const src = path.join(this.videosDir, item.fileName);
      const dest = path.join(videosDir, item.fileName);
      const { reused } = linkOrCopyReadOnlyFileIfMissing(src, dest);
      const runtimeId = item.fileName.replace(/\.(mp4|webm|mov|mkv)$/i, '');
      return { ok: true, type: 'video', runtimeId, flowKey: `video:${runtimeId}`, reused };
    }

    if (item.type === 'audio') {
      const src = path.join(this.audiosDir, item.fileName);
      const dest = path.join(audiosDir, item.fileName);
      const { reused } = linkOrCopyReadOnlyFileIfMissing(src, dest);
      const runtimeId = item.fileName.replace(/\.(mp3|wav|m4a|aac|ogg|flac|webm)$/i, '');
      return { ok: true, type: 'audio', runtimeId, flowKey: `audio:${runtimeId}`, reused };
    }

    if (item.type === 'ppt') {
      const src = path.join(this.slidesDir, item.fileName);
      const dest = path.join(slidesDir, item.fileName);
      if (!fs.existsSync(slidesDir)) fs.mkdirSync(slidesDir, { recursive: true });
      const reused = fs.existsSync(dest);
      // 嚴禁對 PPT 使用 hardlink 且不可覆寫已存在檔案，保護當日快選改字與母本隔離
      if (!reused) {
        fs.copyFileSync(src, dest);
      }
      const srcPrev = path.join(this.previewsDir, item.rawDeckId);
      const destPrev = path.join(previewsDir, item.rawDeckId);
      if (!fs.existsSync(path.join(destPrev, 'slide-1.png'))) {
        copyDirRecursiveSync(srcPrev, destPrev);
      }
      return { ok: true, type: 'ppt', runtimeId: item.rawDeckId, fileName: item.fileName, flowKey: `ppt:${item.rawDeckId}`, reused };
    }

    if ((item.type === 'pdf' || item.type === 'word') && docsDir) {
      const src = path.join(this.docsDir, item.fileName);
      const dest = path.join(docsDir, item.fileName);
      const { reused } = linkOrCopyReadOnlyFileIfMissing(src, dest);
      const srcPrev = path.join(this.previewsDir, item.rawDeckId);
      const destPrev = path.join(previewsDir, item.rawDeckId);
      if (!fs.existsSync(path.join(destPrev, 'slide-1.png'))) {
        copyDirRecursiveSync(srcPrev, destPrev);
      }
      return { ok: true, type: item.type, runtimeId: item.rawDeckId, fileName: item.fileName, flowKey: `${item.type}:${item.rawDeckId}`, reused };
    }

    if (item.type === 'text' && poolManager) {
      const rawDetId = String(item.id).startsWith('lib_txt_')
        ? String(item.id).replace(/^lib_txt_/, 'txt_')
        : `txt_${item.id}`;
      const deterministicId = rawDetId
        .trim()
        .replace(/[<>:"/\\|?*\x00-\x1F\s]+/g, '_')
        .replace(/^\.+/, '')
        .slice(0, 64);
      const existing = poolManager.scanTexts().find((t) => t.id === deterministicId);
      if (existing) {
        return { ok: true, type: 'text', runtimeId: existing.id, flowKey: `text:${existing.id}`, reused: true };
      }
      const saved = poolManager.saveTextDeck({
        ...item.textDeck,
        id: deterministicId,
        title: item.title
      });
      return { ok: true, type: 'text', runtimeId: saved.id, flowKey: `text:${saved.id}`, reused: false };
    }

    if (item.type === 'amrtf' && amrtfCueStore) {
      const canonicalUrl = String(item.cue?.url || '').trim();
      const existing = amrtfCueStore.loadCues().find((c) => c.url === canonicalUrl);
      if (existing) {
        return { ok: true, type: 'amrtf', runtimeId: existing.id, flowKey: `amrtf:${existing.id}`, reused: true };
      }
      const { cue } = amrtfCueStore.addCue(
        {
          seriesId: item.cue.seriesId,
          seriesLabel: item.cue.seriesLabel,
          lessonInput: item.cue.lessonInput,
          engineType: item.cue.engineType,
          title: item.title,
          url: item.cue.url
        },
        { inheritAppearance: item.cue.prefs || null }
      );
      if (cue && item.cue.prefs) {
        amrtfCueStore.updateCuePrefs(cue.id, item.cue.prefs);
      }
      return { ok: true, type: 'amrtf', runtimeId: cue.id, flowKey: `amrtf:${cue.id}`, reused: false };
    }

    if (item.type === 'web' && webCueStore) {
      const existing = webCueStore.loadCues().find((c) => c.originalUrl === item.originalUrl);
      if (existing) {
        return { ok: true, type: 'web', runtimeId: existing.id, flowKey: `web:${existing.id}`, reused: true };
      }
      const { added, cues } = webCueStore.addCues([
        {
          title: item.title,
          sourceType: item.sourceType,
          originalUrl: item.originalUrl,
          playableUrl: item.playableUrl,
          meta: item.meta || {}
        }
      ]);
      const target = added[0] || cues.find((c) => c.originalUrl === item.originalUrl) || cues[0];
      return { ok: true, type: 'web', runtimeId: target?.id || item.id, flowKey: `web:${target?.id || item.id}`, reused: false };
    }

    if (item.type === 'overlay' && overlayCueStore) {
      const existing = overlayCueStore.loadCues().find((c) => c.sourceLibraryId === item.id);
      if (existing) {
        return { ok: true, type: 'overlay', runtimeId: existing.id, flowKey: `overlay:${existing.id}`, reused: true };
      }
      const { cue } = overlayCueStore.addCue({
        ...(item.overlay || {}),
        id: undefined,
        title: item.title,
        sourceLibraryId: item.id
      });
      return { ok: true, type: 'overlay', runtimeId: cue.id, flowKey: `overlay:${cue.id}`, reused: false };
    }

    return { ok: false, error: '無法複製至流程隊列' };
  }
}
