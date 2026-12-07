// ============================================================================
// 💾 AmrtfCueStore (大慈恩 12 系列多講次流程卡片持久化倉庫 · 0-DOM 純邏輯層)
// 嚴格遵循 Physical UI/Logic Decoupling Law：物理禁止引用任何瀏覽器 DOM API
// ============================================================================

import fs from 'fs';
import path from 'path';
import crypto from 'crypto';

function makeAmrtfCueId() {
  return `amrtf-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
}

export function normalizeAmrtfCuePrefs(raw = {}, prev = {}) {
  const base = prev && typeof prev === 'object' ? prev : {};
  const src = raw && typeof raw === 'object' ? raw : {};
  const theme = ['dark', 'warm', 'light'].includes(src.theme)
    ? src.theme
    : (['dark', 'warm', 'light'].includes(base.theme) ? base.theme : 'dark');
  const fontScaleNum = src.fontScale !== undefined ? Number(src.fontScale) : Number(base.fontScale);
  const fontScale = Number.isFinite(fontScaleNum)
    ? Math.min(2.0, Math.max(0.7, Math.round(fontScaleNum * 100) / 100))
    : 1.0;
  const scrollModeNum = src.scrollMode !== undefined ? Number(src.scrollMode) : Number(base.scrollMode);
  const scrollMode = Number.isFinite(scrollModeNum)
    ? Math.min(2, Math.max(0, Math.trunc(scrollModeNum)))
    : 1;
  const speechMode = typeof src.speechMode === 'boolean'
    ? src.speechMode
    : (typeof base.speechMode === 'boolean' ? base.speechMode : true);
  const showVideoFrame = typeof src.showVideoFrame === 'boolean'
    ? src.showVideoFrame
    : (typeof base.showVideoFrame === 'boolean' ? base.showVideoFrame : false);
  const rateNum = src.playbackRate !== undefined ? Number(src.playbackRate) : Number(base.playbackRate);
  const playbackRate = Number.isFinite(rateNum) ? Math.min(2.0, Math.max(0.5, rateNum)) : 1.0;
  const curTimeNum = src.currentTime !== undefined ? Number(src.currentTime) : Number(base.currentTime);
  const currentTime = Number.isFinite(curTimeNum) && curTimeNum >= 0 ? curTimeNum : 0;
  const scrollYNum = src.scrollY !== undefined ? Number(src.scrollY) : Number(base.scrollY);
  const scrollY = Number.isFinite(scrollYNum) && scrollYNum >= 0 ? Math.round(scrollYNum) : 0;

  const prevInt = base.interval && typeof base.interval === 'object' ? base.interval : { start: 0, end: 0 };
  const srcInt = src.interval && typeof src.interval === 'object' ? src.interval : null;
  const startSec = srcInt && Number.isFinite(Number(srcInt.start)) ? Math.max(0, Number(srcInt.start)) : (Number(prevInt.start) || 0);
  const endSec = srcInt && Number.isFinite(Number(srcInt.end)) ? Math.max(0, Number(srcInt.end)) : (Number(prevInt.end) || 0);

  return {
    theme,
    fontScale,
    scrollMode,
    speechMode,
    showVideoFrame,
    playbackRate,
    currentTime,
    scrollY,
    interval: { enabled: false, start: startSec, end: endSec, loop: false },
    updatedAt: Date.now()
  };
}

export function normalizeAmrtfDefaultStyle(raw = {}, prev = {}) {
  const base = prev && typeof prev === 'object' ? prev : {};
  const src = raw && typeof raw === 'object' ? raw : {};
  const normalized = normalizeAmrtfCuePrefs(src, base);
  // 智慧對應保護：若在純音檔講次 (engineType === 'audio') 按下「設為預設」且未顯式指定影片偏好，保留既有 YouTube 全影像/全文字設定
  const isAudioSource = src.engineType === 'audio';
  const showVideoFrame = isAudioSource
    ? (typeof base.showVideoFrame === 'boolean' ? base.showVideoFrame : false)
    : normalized.showVideoFrame;

  return {
    theme: normalized.theme,
    fontScale: normalized.fontScale,
    scrollMode: normalized.scrollMode,
    speechMode: normalized.speechMode,
    showVideoFrame,
    playbackRate: normalized.playbackRate,
    updatedAt: Date.now()
  };
}

export class AmrtfCueStore {
  constructor({ storePath, defaultsPath = '' } = {}) {
    if (!storePath) {
      throw new Error('AmrtfCueStore requires storePath');
    }
    this.storePath = storePath;
    const ext = path.extname(storePath) || '.json';
    const stem = path.basename(storePath, ext);
    this.defaultsPath = defaultsPath || path.join(path.dirname(storePath), `${stem}-defaults.json`);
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
      if (!fs.existsSync(this.storePath)) return [];
      const raw = fs.readFileSync(this.storePath, 'utf8');
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return [];
      return parsed.filter((c) => c && typeof c === 'object' && c.id && c.url);
    } catch {
      return [];
    }
  }

  getCue(id) {
    if (!id) return null;
    return this.loadCues().find((c) => c.id === id) || null;
  }

  loadDefaultStyle() {
    try {
      if (!this.defaultsPath || !fs.existsSync(this.defaultsPath)) return null;
      const raw = JSON.parse(fs.readFileSync(this.defaultsPath, 'utf8'));
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
      return {
        ...normalizeAmrtfDefaultStyle(raw, {}),
        updatedAt: Number.isFinite(Number(raw.updatedAt)) ? Number(raw.updatedAt) : Date.now()
      };
    } catch {
      return null;
    }
  }

  saveDefaultStyle(rawStyle = {}) {
    this._ensureDir();
    const prev = this.loadDefaultStyle() || {};
    const saved = normalizeAmrtfDefaultStyle(rawStyle, prev);
    const tmpPath = `${this.defaultsPath}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(saved, null, 2), 'utf8');
    fs.renameSync(tmpPath, this.defaultsPath);
    return saved;
  }

  getLastAppearance() {
    const lockedDefault = this.loadDefaultStyle();
    if (lockedDefault) {
      return {
        theme: lockedDefault.theme,
        fontScale: lockedDefault.fontScale,
        scrollMode: lockedDefault.scrollMode,
        speechMode: lockedDefault.speechMode,
        showVideoFrame: lockedDefault.showVideoFrame,
        playbackRate: lockedDefault.playbackRate
      };
    }
    const cues = this.loadCues();
    let best = null;
    for (const c of cues) {
      if (!c.prefs || typeof c.prefs !== 'object') continue;
      if (!best || (Number(c.prefs.updatedAt) || 0) >= (Number(best.updatedAt) || 0)) {
        best = c.prefs;
      }
    }
    if (!best) return null;
    return {
      theme: best.theme,
      fontScale: best.fontScale,
      scrollMode: best.scrollMode,
      speechMode: best.speechMode,
      showVideoFrame: best.showVideoFrame,
      playbackRate: best.playbackRate
    };
  }

  updateCuePrefs(id, prefsPatch = {}) {
    if (!id || !prefsPatch || typeof prefsPatch !== 'object') {
      return { ok: false, cue: null, cues: this.loadCues() };
    }
    const current = this.loadCues();
    const idx = current.findIndex((c) => c.id === id);
    if (idx < 0) return { ok: false, cue: null, cues: current };
    const mergedPrefs = normalizeAmrtfCuePrefs(prefsPatch, current[idx].prefs || {});
    current[idx] = { ...current[idx], prefs: mergedPrefs };
    this._writeAtomic(current);
    return { ok: true, cue: current[idx], cues: current };
  }

  addCue(rawCue, { inheritAppearance = null } = {}) {
    if (!rawCue || typeof rawCue !== 'object' || !rawCue.url) {
      return { cue: null, cues: this.loadCues() };
    }
    const current = this.loadCues();
    const canonicalUrl = String(rawCue.url).trim();
    const existingIdx = current.findIndex((c) => c.url === canonicalUrl);

    if (existingIdx >= 0) {
      const updated = {
        ...current[existingIdx],
        seriesId: rawCue.seriesId || current[existingIdx].seriesId,
        seriesLabel: rawCue.seriesLabel || current[existingIdx].seriesLabel,
        lessonInput: rawCue.lessonInput || current[existingIdx].lessonInput,
        title: rawCue.title || current[existingIdx].title,
        engineType: rawCue.engineType || current[existingIdx].engineType || 'audio'
      };
      current[existingIdx] = updated;
      this._writeAtomic(current);
      return { cue: updated, cues: current };
    }

    const effectiveEngineType = rawCue.engineType === 'youtube' ? 'youtube' : 'audio';
    const lockedDefault = this.loadDefaultStyle();
    const inherited = lockedDefault || inheritAppearance || this.getLastAppearance();
    const initialPrefs = inherited
      ? normalizeAmrtfCuePrefs({
          theme: inherited.theme,
          fontScale: inherited.fontScale,
          scrollMode: inherited.scrollMode,
          speechMode: inherited.speechMode,
          // 智慧對應：YouTube 影音系列套用預設全文字/全影像偏好，純音檔系列固定為全文字 (false)
          showVideoFrame: effectiveEngineType === 'youtube' ? Boolean(inherited.showVideoFrame) : false,
          playbackRate: inherited.playbackRate,
          currentTime: 0,
          scrollY: 0,
          interval: { enabled: false, start: 0, end: 0, loop: false }
        })
      : null;

    const cue = {
      id: typeof rawCue.id === 'string' && rawCue.id.trim() ? rawCue.id.trim() : makeAmrtfCueId(),
      type: 'amrtf',
      seriesId: rawCue.seriesId || 'ggl',
      seriesLabel: rawCue.seriesLabel || '廣海明月',
      lessonInput: String(rawCue.lessonInput || '').trim(),
      title: String(rawCue.title || '大慈恩手抄稿').trim().slice(0, 120),
      url: canonicalUrl,
      engineType: effectiveEngineType,
      ...(initialPrefs ? { prefs: initialPrefs } : {}),
      createdAt: Number.isFinite(Number(rawCue.createdAt)) ? Number(rawCue.createdAt) : Date.now()
    };
    current.push(cue);
    this._writeAtomic(current);
    return { cue, cues: current };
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
}
