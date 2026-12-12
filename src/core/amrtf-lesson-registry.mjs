// ============================================================================
// 🗂️ AmrtfLessonRegistry（各系列官網最新講次記錄 · Node 專用）
// 抓取大慈恩官網「系列目錄頁」靜態 HTML → 解析 → 落地 JSON。
// 失敗一律不拋出：保留上次記錄或內建種子，由前端以黃色警告提示、仍可送出。
// ============================================================================
import fs from 'node:fs';
import path from 'node:path';
import { AMRTF_SERIES_CATALOG, AMRTF_BASE_URL } from './amrtf-series-catalog.mjs';
import { parseCatalogHtml, parseSlugCatalogHtml } from './amrtf-lesson-logic.mjs';

export const AMRTF_LESSON_TTL_MS = 6 * 60 * 60 * 1000;

// 內建種子（2026-12 實測官網目錄）：從未連過網路時的最低限度記錄，視為「未新鮮」
export const AMRTF_LESSON_SEED = Object.freeze({
  ggl: 575, sam: 153, vip: 97, death: 11, sutra: 6, condensed: 18,
  'eight-verses': 2, 'gl-nanputuo': 320, 'gl-fengshan': 72, 'nv-1991': 160, 'nv-2000': 40
});

// 代號型系列（功德花海）的內建作品清單（2026-12 實測官網目錄）
export const AMRTF_WORK_SEED = Object.freeze({
  blossoming: Object.freeze([
    Object.freeze({ code: 'b000365-1', title: '般若心咒釋（一）' }),
    Object.freeze({ code: 'b000163', title: '宗喀巴大師覆擦科本波語王名稱書淺釋' })
  ])
});

const TEACHER_DIR = { '真如老師': 'course-master-zhenru', '日常老和尚': 'course-master-jihchang' };

/** 系列目錄頁網址 */
export function getCatalogUrl(series) {
  if (!series) return null;
  const dir = TEACHER_DIR[series.teacher];
  if (!dir) return null;
  const slug = String(series.slugPrefix).replace(/-$/, '');
  return `${AMRTF_BASE_URL}online-course/course-master/${dir}/${slug}/`;
}

export class AmrtfLessonRegistry {
  constructor({
    storePath,
    ttlMs = AMRTF_LESSON_TTL_MS,
    fetchImpl = globalThis.fetch,
    now = () => Date.now(),
    timeoutMs = 20000
  } = {}) {
    this.storePath = storePath || '';
    this.ttlMs = ttlMs;
    this.fetchImpl = fetchImpl;
    this.now = now;
    this.timeoutMs = timeoutMs;
    this.data = { series: {} };
    this.inflight = new Map();
    this._load();
  }

  _load() {
    try {
      if (this.storePath && fs.existsSync(this.storePath)) {
        const parsed = JSON.parse(fs.readFileSync(this.storePath, 'utf8'));
        if (parsed && typeof parsed.series === 'object') this.data = parsed;
      }
    } catch {
      this.data = { series: {} };
    }
  }

  _save() {
    if (!this.storePath) return;
    try {
      fs.mkdirSync(path.dirname(this.storePath), { recursive: true });
      const tmp = `${this.storePath}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(this.data));
      fs.renameSync(tmp, this.storePath);
    } catch {
      // 落地失敗不影響運作
    }
  }

  /** 取得系列資訊（不觸發網路）。withLessons=true 時附完整講次清單 */
  getInfo(seriesId, { withLessons = false } = {}) {
    const series = AMRTF_SERIES_CATALOG.find((s) => s.id === seriesId);
    if (!series) return null;
    if (!getCatalogUrl(series)) {
      return { seriesId, supported: false, latestN: null, total: 0, fetchedAt: null, fresh: false, source: 'none' };
    }
    const rec = this.data.series[seriesId];
    if (series.mode === 'slug') {
      const cached = Boolean(rec?.works?.length);
      const works = cached ? rec.works : [...(AMRTF_WORK_SEED[seriesId] || [])];
      const age = this.now() - (rec?.fetchedAt || 0);
      return {
        seriesId,
        supported: true,
        latestN: null,
        total: works.length,
        works,
        fetchedAt: cached ? rec.fetchedAt : null,
        fresh: cached && age >= 0 && age < this.ttlMs,
        source: cached ? 'cache' : 'seed',
        lastError: rec?.lastError || ''
      };
    }
    if (rec && Number.isFinite(rec.latestN)) {
      const age = this.now() - (rec.fetchedAt || 0);
      const info = {
        seriesId,
        supported: true,
        latestN: rec.latestN,
        total: rec.total,
        fetchedAt: rec.fetchedAt,
        fresh: age >= 0 && age < this.ttlMs,
        source: 'cache',
        lastError: rec.lastError || ''
      };
      if (withLessons) info.lessons = rec.lessons || [];
      return info;
    }
    const seedN = AMRTF_LESSON_SEED[seriesId];
    const info = {
      seriesId,
      supported: true,
      latestN: Number.isFinite(seedN) ? seedN : null,
      total: Number.isFinite(seedN) ? seedN : 0,
      fetchedAt: null,
      fresh: false,
      source: 'seed',
      lastError: rec?.lastError || ''
    };
    if (withLessons) info.lessons = [];
    return info;
  }

  isStale(seriesId) {
    const info = this.getInfo(seriesId);
    return Boolean(info && info.supported && !info.fresh);
  }

  /** 重新抓取；失敗回傳舊資料並帶 lastError。同一系列併發只抓一次 */
  refresh(seriesId, { force = false, withLessons = false } = {}) {
    const series = AMRTF_SERIES_CATALOG.find((s) => s.id === seriesId);
    if (!series || !getCatalogUrl(series)) return Promise.resolve(this.getInfo(seriesId, { withLessons }));
    if (!force && !this.isStale(seriesId)) return Promise.resolve(this.getInfo(seriesId, { withLessons }));
    if (this.inflight.has(seriesId)) return this.inflight.get(seriesId).then(() => this.getInfo(seriesId, { withLessons }));
    const job = this._fetchOne(series).finally(() => this.inflight.delete(seriesId));
    this.inflight.set(seriesId, job);
    return job.then(() => this.getInfo(seriesId, { withLessons }));
  }

  async _fetchOne(series) {
    const url = getCatalogUrl(series);
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), this.timeoutMs);
    try {
      const res = await this.fetchImpl(url, { signal: ctrl.signal, headers: { 'Accept': 'text/html' } });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const html = await res.text();
      if (series.mode === 'slug') {
        const works = parseSlugCatalogHtml(html, series);
        if (!works.length) throw new Error('目錄頁解析不到作品（官網版型可能已更動）');
        this.data.series[series.id] = { fetchedAt: this.now(), works, total: works.length, lastError: '' };
      } else {
        const parsed = parseCatalogHtml(html, series);
        if (!parsed.lessons.length || parsed.latestN === null) throw new Error('目錄頁解析不到講次（官網版型可能已更動）');
        this.data.series[series.id] = {
          fetchedAt: this.now(),
          latestN: parsed.latestN,
          total: parsed.total,
          lessons: parsed.lessons,
          lastError: ''
        };
      }
    } catch (err) {
      const prev = this.data.series[series.id] || {};
      this.data.series[series.id] = { ...prev, lastError: String(err?.message || err).slice(0, 160) };
    } finally {
      clearTimeout(timer);
      this._save();
    }
  }

  /** 依序更新所有「過期」系列（啟動時背景呼叫；一次一個，避免對官網造成壓力） */
  async refreshAllStale() {
    for (const s of AMRTF_SERIES_CATALOG) {
      if (this.isStale(s.id)) await this.refresh(s.id);
    }
  }
}
