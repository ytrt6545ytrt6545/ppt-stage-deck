// ============================================================================
// 📂 MediaPoolManager (萬能多媒體流程素材資產管理深模組 · 0-DOM)
// 支援掃描 slides (*.pptx), videos (*.mp4/.webm), images (*.png/.jpg), audios (*.mp3/.wav/.m4a)
// ============================================================================

import fs from 'fs';
import path from 'path';
import { normalizeTextDeckPayload } from './text-deck-logic.mjs';

const VIDEO_LABELS = {
  'prep.mp4': '前行緣念 (聖號/開經偈/皈依發心)',
  'dedication.mp4': '真如老師恭誦大迴向',
  'migtsema.mp4': '密集嘛 經典版官方 MV'
};

function sanitizeSafeId(rawId, fallbackPrefix = 'item') {
  const cleaned = String(rawId ?? '')
    .trim()
    .replace(/[<>:"/\\|?*\x00-\x1F\s]+/g, '_')
    .replace(/^\.+/, '')
    .slice(0, 64);
  return cleaned || `${fallbackPrefix}-${Date.now()}`;
}

export class MediaPoolManager {
  constructor({ slidesDir, videosDir, previewsDir, imagesDir, audiosDir, recordingsDir, textsDir }) {
    this.slidesDir = slidesDir;
    this.videosDir = videosDir;
    this.previewsDir = previewsDir;
    this.imagesDir = imagesDir || path.join(path.dirname(slidesDir), 'images');
    this.audiosDir = audiosDir || path.join(path.dirname(slidesDir), 'audios');
    this.recordingsDir = recordingsDir || path.join(path.dirname(slidesDir), 'recordings');
    this.textsDir = textsDir || path.join(path.dirname(slidesDir), 'texts');
    this.ensureDirs();
  }

  ensureDirs() {
    for (const dir of [this.slidesDir, this.videosDir, this.previewsDir, this.imagesDir, this.audiosDir, this.recordingsDir, this.textsDir]) {
      if (dir && !fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }
    }
  }

  /**
   * 正常退出系統或關閉主控台視窗 (X) 時，清空所有已載入的實體檔案與預覽快取（含主視覺底圖）
   */
  purgeAllAssets(extraDirs = []) {
    const targetDirs = [
      this.slidesDir,
      this.videosDir,
      this.previewsDir,
      this.imagesDir,
      this.audiosDir,
      ...(Array.isArray(extraDirs) ? extraDirs : [])
    ];
    for (const dir of targetDirs) {
      if (!dir) continue;
      try {
        if (fs.existsSync(dir)) {
          const entries = fs.readdirSync(dir);
          for (const entry of entries) {
            if (entry === '.gitkeep') continue;
            const fullPath = path.join(dir, entry);
            try {
              fs.rmSync(fullPath, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
            } catch {}
          }
        } else {
          fs.mkdirSync(dir, { recursive: true });
        }
      } catch {}
    }
  }

  scanSlides(metadataMap = {}) {
    this.ensureDirs();
    const files = fs.readdirSync(this.slidesDir)
      .filter((f) => /\.(pptx|ppt|ppsx|pptm|ppsm)$/i.test(f) && !f.startsWith('~$'))
      .sort((a, b) => a.localeCompare(b, 'zh-Hant-TW'));

    return files.map((fileName) => {
      const id = fileName.replace(/\.(pptx|ppt|ppsx|pptm|ppsm)$/i, '');
      const fullPath = path.join(this.slidesDir, fileName);
      const stat = fs.statSync(fullPath);
      const meta = metadataMap[id] || metadataMap[fileName] || {};
      const previewDeckDir = path.join(this.previewsDir, id);

      // 統計已導出的投影片預覽圖數量
      let exportedCount = 0;
      if (fs.existsSync(previewDeckDir)) {
        exportedCount = fs.readdirSync(previewDeckDir).filter((f) => /^slide-\d+\.png$/i.test(f)).length;
      }

      const slideCount = Math.max(1, meta.slideCount || exportedCount || 3);
      const slides = [];
      for (let i = 1; i <= slideCount; i++) {
        const slideClickCount = (meta.slideClicks && typeof meta.slideClicks[i - 1] === 'number')
          ? meta.slideClicks[i - 1]
          : 0;
        slides.push({
          index: i,
          clickCount: slideClickCount,
          previewUrl: `/previews/${encodeURIComponent(id)}/slide-${i}.png`
        });
      }

      return {
        id,
        type: 'ppt',
        fileName,
        title: meta.title || id.replace(/[-_]/g, ' '),
        fullPath,
        sizeKB: Math.round(stat.size / 1024),
        slideCount,
        slides
      };
    });
  }

  scanVideos() {
    this.ensureDirs();
    const files = fs.readdirSync(this.videosDir)
      .filter((f) => /\.(mp4|webm|mov|mkv)$/i.test(f))
      .sort((a, b) => a.localeCompare(b, 'zh-Hant-TW'));

    return files.map((fileName) => {
      const id = fileName.replace(/\.(mp4|webm|mov|mkv)$/i, '');
      const fullPath = path.join(this.videosDir, fileName);
      const stat = fs.statSync(fullPath);
      const sizeMB = Math.round((stat.size / (1024 * 1024)) * 10) / 10;

      return {
        id,
        type: 'video',
        fileName,
        title: VIDEO_LABELS[fileName.toLowerCase()] || id.replace(/[-_]/g, ' '),
        fullPath,
        sizeMB,
        url: `/videos/${encodeURIComponent(fileName)}`
      };
    });
  }

  scanImages() {
    this.ensureDirs();
    if (!fs.existsSync(this.imagesDir)) return [];
    const files = fs.readdirSync(this.imagesDir)
      .filter((f) => /\.(png|jpe?g|webp|svg|gif)$/i.test(f))
      .sort((a, b) => a.localeCompare(b, 'zh-Hant-TW'));

    return files.map((fileName) => {
      const id = fileName.replace(/\.(png|jpe?g|webp|svg|gif)$/i, '');
      const fullPath = path.join(this.imagesDir, fileName);
      const stat = fs.statSync(fullPath);
      const sizeKB = Math.round(stat.size / 1024);

      return {
        id,
        type: 'image',
        fileName,
        title: id.replace(/[-_]/g, ' '),
        fullPath,
        sizeKB,
        url: `/images/${encodeURIComponent(fileName)}`
      };
    });
  }

  scanAudios() {
    this.ensureDirs();
    const results = [];

    if (fs.existsSync(this.audiosDir)) {
      const files = fs.readdirSync(this.audiosDir)
        .filter((f) => /\.(mp3|wav|m4a|aac|ogg|flac|webm)$/i.test(f))
        .sort((a, b) => a.localeCompare(b, 'zh-Hant-TW'));

      for (const fileName of files) {
        const id = fileName.replace(/\.(mp3|wav|m4a|aac|ogg|flac|webm)$/i, '');
        const fullPath = path.join(this.audiosDir, fileName);
        const stat = fs.statSync(fullPath);
        const sizeMB = Math.round((stat.size / (1024 * 1024)) * 100) / 100;

        results.push({
          id,
          type: 'audio',
          fileName,
          title: id.replace(/[-_]/g, ' '),
          fullPath,
          sizeMB,
          isRecording: false,
          deletable: true,
          url: `/audios/${encodeURIComponent(fileName)}`
        });
      }
    }

    // 永久保留之錄音檔（程式退出絕不自動清除，僅可透過素材列明確刪除鈕刪除）
    if (this.recordingsDir && fs.existsSync(this.recordingsDir)) {
      const recFiles = fs.readdirSync(this.recordingsDir)
        .filter((f) => /\.(webm|mp3|wav|m4a|aac|ogg|flac)$/i.test(f))
        .sort((a, b) => a.localeCompare(b, 'zh-Hant-TW'));

      for (const fileName of recFiles) {
        const baseId = fileName.replace(/\.(webm|mp3|wav|m4a|aac|ogg|flac)$/i, '');
        const id = baseId.startsWith('rec:') ? baseId : `rec_${baseId}`;
        const fullPath = path.join(this.recordingsDir, fileName);
        const stat = fs.statSync(fullPath);
        const sizeMB = Math.round((stat.size / (1024 * 1024)) * 100) / 100;

        results.push({
          id,
          type: 'audio',
          fileName,
          title: baseId.replace(/[-_]/g, ' '),
          fullPath,
          sizeMB,
          isRecording: true,
          deletable: true,
          url: `/recordings/${encodeURIComponent(fileName)}`
        });
      }
    }

    return results;
  }

  scanTexts() {
    this.ensureDirs();
    if (!this.textsDir || !fs.existsSync(this.textsDir)) return [];
    const files = fs.readdirSync(this.textsDir)
      .filter((f) => /\.json$/i.test(f))
      .sort((a, b) => a.localeCompare(b, 'zh-Hant-TW'));

    const items = [];
    for (const fileName of files) {
      const fullPath = path.join(this.textsDir, fileName);
      try {
        const raw = JSON.parse(fs.readFileSync(fullPath, 'utf8'));
        const idFromFile = fileName.replace(/\.json$/i, '');
        const normalized = normalizeTextDeckPayload({
          ...raw,
          id: raw.id || idFromFile
        });
        items.push({
          ...normalized,
          fileName,
          deletable: true
        });
      } catch {}
    }
    return items;
  }

  saveTextDeck(payload = {}) {
    this.ensureDirs();
    const rawId = (payload && typeof payload.id === 'string' && payload.id.trim() && payload.id !== 'text-draft')
      ? payload.id.trim()
      : `text-${Date.now().toString(36)}`;
    const safeId = sanitizeSafeId(rawId, 'text');
    const normalized = normalizeTextDeckPayload({
      ...payload,
      id: safeId,
      updatedAt: Date.now()
    });
    const fileName = `${safeId}.json`;
    const resolvedRoot = path.resolve(this.textsDir);
    const fullPath = path.resolve(this.textsDir, fileName);
    if (!fullPath.startsWith(resolvedRoot + path.sep)) {
      throw new Error('Invalid text deck path');
    }
    fs.writeFileSync(fullPath, JSON.stringify(normalized, null, 2), 'utf8');
    return { ...normalized, fileName, deletable: true };
  }

  deleteTextDeck(id) {
    this.ensureDirs();
    const safeId = sanitizeSafeId(id, '');
    if (!safeId) return { deleted: false };
    const resolvedRoot = path.resolve(this.textsDir);
    const candidates = [
      path.resolve(this.textsDir, `${safeId}.json`),
      path.resolve(this.textsDir, safeId.endsWith('.json') ? safeId : `${safeId}.json`)
    ];
    for (const fullPath of candidates) {
      if (!fullPath.startsWith(resolvedRoot + path.sep)) continue;
      if (fs.existsSync(fullPath) && fs.statSync(fullPath).isFile()) {
        fs.rmSync(fullPath, { force: true });
        return { deleted: true, id: safeId };
      }
    }
    return { deleted: false, id: safeId };
  }

  deleteAudioAsset({ id = '', fileName = '', isRecording = null } = {}) {
    this.ensureDirs();
    const targetDirs = [];
    if (isRecording === true) {
      targetDirs.push({ dir: this.recordingsDir, isRec: true });
    } else if (isRecording === false) {
      targetDirs.push({ dir: this.audiosDir, isRec: false });
    } else {
      targetDirs.push({ dir: this.recordingsDir, isRec: true });
      targetDirs.push({ dir: this.audiosDir, isRec: false });
    }

    let deletedInfo = null;
    const cleanFileName = fileName ? path.basename(String(fileName)) : '';
    const cleanId = String(id || '').trim();
    const strippedRecId = cleanId.startsWith('rec_') ? cleanId.slice(4) : cleanId;

    for (const { dir, isRec } of targetDirs) {
      if (!dir || !fs.existsSync(dir)) continue;
      const resolvedRoot = path.resolve(dir);
      const entries = fs.readdirSync(dir);
      for (const entry of entries) {
        if (entry === '.gitkeep') continue;
        const base = entry.replace(/\.[^.]+$/, '');
        const entryId = isRec ? `rec_${base}` : base;
        const matched =
          (cleanFileName && entry === cleanFileName) ||
          (cleanId && (entryId === cleanId || base === cleanId || base === strippedRecId));
        if (!matched) continue;

        const fullPath = path.resolve(dir, entry);
        if (!fullPath.startsWith(resolvedRoot + path.sep)) continue;
        if (fs.existsSync(fullPath) && fs.statSync(fullPath).isFile()) {
          fs.rmSync(fullPath, { force: true });
          deletedInfo = {
            id: entryId,
            fileName: entry,
            isRecording: isRec,
            url: `${isRec ? '/recordings/' : '/audios/'}${encodeURIComponent(entry)}`
          };
          break;
        }
      }
      if (deletedInfo) break;
    }

    const unboundTextIds = [];
    if (deletedInfo && this.textsDir && fs.existsSync(this.textsDir)) {
      const textFiles = fs.readdirSync(this.textsDir).filter((f) => /\.json$/i.test(f));
      for (const tf of textFiles) {
        const tfPath = path.join(this.textsDir, tf);
        try {
          const parsed = JSON.parse(fs.readFileSync(tfPath, 'utf8'));
          const isBound =
            (parsed.audioId && parsed.audioId === deletedInfo.id) ||
            (parsed.audioFileName && parsed.audioFileName === deletedInfo.fileName) ||
            (parsed.audioUrl && parsed.audioUrl === deletedInfo.url);
          if (isBound) {
            const updated = normalizeTextDeckPayload({
              ...parsed,
              audioId: null,
              audioUrl: null,
              audioFileName: null,
              audioTitle: null,
              displayMode: 'page',
              updatedAt: Date.now()
            });
            fs.writeFileSync(tfPath, JSON.stringify(updated, null, 2), 'utf8');
            unboundTextIds.push(updated.id);
          }
        } catch {}
      }
    }

    return {
      deleted: Boolean(deletedInfo),
      deletedAsset: deletedInfo,
      unboundTextIds
    };
  }

  renameRecordingAsset({ id = '', fileName = '', newTitle = '' } = {}) {
    this.ensureDirs();
    if (!this.recordingsDir || !fs.existsSync(this.recordingsDir)) {
      return { renamed: false, error: '錄音目錄不存在' };
    }

    const cleanedTitle = String(newTitle ?? '')
      .replace(/[<>:"/\\|?*\x00-\x1F]/g, '_')
      .replace(/^\.+/, '')
      .trim()
      .slice(0, 80);
    if (!cleanedTitle) {
      return { renamed: false, error: '新檔名不可為空白' };
    }

    const resolvedRoot = path.resolve(this.recordingsDir);
    const cleanFileName = fileName ? path.basename(String(fileName)) : '';
    const cleanId = String(id || '').trim();
    const strippedRecId = cleanId.startsWith('rec_') ? cleanId.slice(4) : cleanId;

    const entries = fs.readdirSync(this.recordingsDir);
    let oldEntry = null;
    for (const entry of entries) {
      if (entry === '.gitkeep') continue;
      const base = entry.replace(/\.[^.]+$/, '');
      const entryId = `rec_${base}`;
      const matched =
        (cleanFileName && entry === cleanFileName) ||
        (cleanId && (entryId === cleanId || base === cleanId || base === strippedRecId));
      if (matched) {
        oldEntry = entry;
        break;
      }
    }

    if (!oldEntry) {
      return { renamed: false, error: '找不到指定的錄音檔' };
    }

    const extMatch = oldEntry.match(/\.[^.]+$/);
    const ext = extMatch ? extMatch[0] : '.webm';
    const strippedNewTitle = cleanedTitle.replace(/\.(webm|mp3|wav|m4a|aac|ogg|flac)$/i, '').trim();
    if (!strippedNewTitle) {
      return { renamed: false, error: '新檔名不可為空白' };
    }

    const newFileName = `${strippedNewTitle}${ext}`;
    const oldFullPath = path.resolve(this.recordingsDir, oldEntry);
    const newFullPath = path.resolve(this.recordingsDir, newFileName);
    if (!oldFullPath.startsWith(resolvedRoot + path.sep) || !newFullPath.startsWith(resolvedRoot + path.sep)) {
      return { renamed: false, error: '不合法的檔案路徑' };
    }

    if (oldEntry !== newFileName && fs.existsSync(newFullPath)) {
      return { renamed: false, error: '目標錄音檔名已存在' };
    }

    const oldBase = oldEntry.replace(/\.[^.]+$/, '');
    const oldAsset = {
      id: `rec_${oldBase}`,
      fileName: oldEntry,
      title: oldBase.replace(/[-_]/g, ' '),
      url: `/recordings/${encodeURIComponent(oldEntry)}`,
      isRecording: true
    };

    if (oldEntry !== newFileName) {
      fs.renameSync(oldFullPath, newFullPath);
    }

    const stat = fs.statSync(newFullPath);
    const sizeMB = Math.round((stat.size / (1024 * 1024)) * 100) / 100;
    const newAsset = {
      id: `rec_${strippedNewTitle}`,
      type: 'audio',
      fileName: newFileName,
      title: strippedNewTitle.replace(/[-_]/g, ' '),
      fullPath: newFullPath,
      sizeMB,
      isRecording: true,
      deletable: true,
      url: `/recordings/${encodeURIComponent(newFileName)}`
    };

    const updatedTextIds = [];
    if (this.textsDir && fs.existsSync(this.textsDir)) {
      const textFiles = fs.readdirSync(this.textsDir).filter((f) => /\.json$/i.test(f));
      for (const tf of textFiles) {
        const tfPath = path.join(this.textsDir, tf);
        try {
          const parsed = JSON.parse(fs.readFileSync(tfPath, 'utf8'));
          const isBound =
            (parsed.audioId && parsed.audioId === oldAsset.id) ||
            (parsed.audioFileName && parsed.audioFileName === oldAsset.fileName) ||
            (parsed.audioUrl && parsed.audioUrl === oldAsset.url);
          if (isBound) {
            const updated = normalizeTextDeckPayload({
              ...parsed,
              audioId: newAsset.id,
              audioUrl: newAsset.url,
              audioFileName: newAsset.fileName,
              audioTitle: newAsset.title,
              updatedAt: Date.now()
            });
            fs.writeFileSync(tfPath, JSON.stringify(updated, null, 2), 'utf8');
            updatedTextIds.push(updated.id);
          }
        } catch {}
      }
    }

    return {
      renamed: true,
      oldAsset,
      newAsset,
      updatedTextIds
    };
  }
}
