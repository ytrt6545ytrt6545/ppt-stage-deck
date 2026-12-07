// ============================================================================
// 💾 WebCueStore (廣論／月光共學網頁卡片持久化倉庫 · 0-DOM 純邏輯層)
// 嚴格遵循 Physical UI/Logic Decoupling Law：物理禁止引用任何瀏覽器 DOM API
// ============================================================================

import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { classifyWebCueUrl, normalizePlayableUrl } from './web-cue-parser.mjs';

function makeCueId() {
  return `web-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
}

export class WebCueStore {
  constructor({ storePath } = {}) {
    if (!storePath) {
      throw new Error('WebCueStore requires storePath');
    }
    this.storePath = storePath;
    this._ensureDir();
  }

  _ensureDir() {
    const dir = path.dirname(this.storePath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
  }

  _writeAtomic(cues) {
    this._ensureDir();
    const tmpPath = `${this.storePath}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(cues, null, 2), 'utf8');
    fs.renameSync(tmpPath, this.storePath);
  }

  loadCues() {
    try {
      if (!fs.existsSync(this.storePath)) {
        return [];
      }
      const raw = fs.readFileSync(this.storePath, 'utf8');
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return [];
      return parsed.filter((item) => item && typeof item === 'object' && item.id && item.originalUrl);
    } catch {
      return [];
    }
  }

  getCue(id) {
    if (!id) return null;
    return this.loadCues().find((c) => c.id === id) || null;
  }

  addCues(items = []) {
    const list = Array.isArray(items) ? items : [items];
    const current = this.loadCues();
    const added = [];

    for (const raw of list) {
      if (!raw || typeof raw !== 'object') continue;
      const originalUrl = String(raw.originalUrl || raw.url || '').trim();
      const classified = classifyWebCueUrl(originalUrl);
      if (!classified) continue;

      const canonicalUrl = classified.urlObj.toString();
      const title = String(raw.title || '').trim() || classified.meta.rangeLabel || classified.urlObj.hostname;
      const cue = {
        id: typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim() : makeCueId(),
        type: 'web',
        title: title.slice(0, 140),
        sourceType: raw.sourceType || classified.sourceType,
        originalUrl: canonicalUrl,
        playableUrl: normalizePlayableUrl(canonicalUrl, { autoplay: false }),
        meta: {
          rangeLabel: raw.meta?.rangeLabel ?? classified.meta.rangeLabel ?? '',
          videoId: raw.meta?.videoId ?? classified.meta.videoId ?? null,
          startSec: raw.meta?.startSec ?? classified.meta.startSec ?? null
        },
        createdAt: Number.isFinite(Number(raw.createdAt)) ? Number(raw.createdAt) : Date.now()
      };

      // 若完全相同的 originalUrl 已存在，更新標題而不重複堆積垃圾卡片
      const existingIdx = current.findIndex((c) => c.originalUrl === canonicalUrl);
      if (existingIdx >= 0) {
        current[existingIdx] = {
          ...current[existingIdx],
          title: cue.title,
          sourceType: cue.sourceType,
          playableUrl: cue.playableUrl,
          meta: cue.meta
        };
        added.push(current[existingIdx]);
      } else {
        current.push(cue);
        added.push(cue);
      }
    }

    this._writeAtomic(current);
    return { added, cues: current };
  }

  deleteCue(id) {
    if (!id) return { deleted: false, cues: this.loadCues() };
    const current = this.loadCues();
    const next = current.filter((c) => c.id !== id);
    const deleted = next.length !== current.length;
    if (deleted) {
      this._writeAtomic(next);
    }
    return { deleted, cues: next };
  }

  clearAllCues() {
    this._writeAtomic([]);
    return [];
  }
}
