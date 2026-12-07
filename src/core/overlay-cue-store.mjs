// ============================================================================
// 💾 OverlayCueStore (當日流程疊加素材卡片持久化倉庫 · 0-DOM 純邏輯層)
// 嚴格遵循 Physical UI/Logic Decoupling Law：物理禁止引用任何瀏覽器 DOM API
// ============================================================================

import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { normalizeOverlayItem } from './overlay-logic.mjs';

function makeCueId() {
  return `ovlcue-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
}

export class OverlayCueStore {
  constructor({ storePath } = {}) {
    if (!storePath) {
      throw new Error('OverlayCueStore requires storePath');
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
      return parsed
        .filter((item) => item && typeof item === 'object' && item.id)
        .map((item) => ({
          ...normalizeOverlayItem(item, { resetTimer: false }),
          type: 'overlay'
        }));
    } catch {
      return [];
    }
  }

  getCue(id) {
    if (!id) return null;
    return this.loadCues().find((c) => c.id === id) || null;
  }

  addCue(raw = {}) {
    const safeRaw = raw && typeof raw === 'object' ? raw : {};
    const current = this.loadCues();
    const cueId = typeof safeRaw.id === 'string' && safeRaw.id.trim()
      ? safeRaw.id.trim()
      : makeCueId();

    const normalized = {
      ...normalizeOverlayItem({ ...safeRaw, id: cueId }, { resetTimer: false }),
      type: 'overlay',
      createdAt: Number.isFinite(Number(safeRaw.createdAt)) ? Number(safeRaw.createdAt) : Date.now()
    };

    const existingIdx = current.findIndex((c) => c.id === cueId);
    if (existingIdx >= 0) {
      current[existingIdx] = normalized;
    } else {
      current.push(normalized);
    }
    this._writeAtomic(current);
    return { cue: normalized, cues: current };
  }

  updateCue(id, patch = {}) {
    if (!id) return { updated: false, cue: null, cues: this.loadCues() };
    const safePatch = patch && typeof patch === 'object' ? patch : {};
    const current = this.loadCues();
    const idx = current.findIndex((c) => c.id === id);
    if (idx < 0) {
      return { updated: false, cue: null, cues: current };
    }
    const merged = {
      ...current[idx],
      ...safePatch,
      id: current[idx].id
    };
    const normalized = {
      ...normalizeOverlayItem(merged, { resetTimer: false }),
      type: 'overlay',
      createdAt: current[idx].createdAt || Date.now()
    };
    current[idx] = normalized;
    this._writeAtomic(current);
    return { updated: true, cue: normalized, cues: current };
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

  clearAll() {
    this._writeAtomic([]);
    return [];
  }
}
