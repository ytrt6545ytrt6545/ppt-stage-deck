// ============================================================================
// 🔎 AmrtfPageChecker（送出前確認大慈恩官網頁面存在 · Node 專用）
// 'ok' = 頁面存在；'missing' = 官網明確回 404/410；'unknown' = 離線、逾時或其他狀況。
// 只有 'missing' 才擋下；'unknown' 一律放行並提示，避免現場斷網時無法操作。
// ============================================================================

const AMRTF_HOSTS = new Set(['www.amrtf.org', 'amrtf.org']);

export class AmrtfPageChecker {
  constructor({
    fetchImpl = globalThis.fetch,
    now = () => Date.now(),
    timeoutMs = 6000,
    okTtlMs = 6 * 60 * 60 * 1000,
    missingTtlMs = 10 * 60 * 1000
  } = {}) {
    this.fetchImpl = fetchImpl;
    this.now = now;
    this.timeoutMs = timeoutMs;
    this.ttl = { ok: okTtlMs, missing: missingTtlMs };
    this.cache = new Map();
    this.inflight = new Map();
  }

  check(url) {
    let host = '';
    try { host = new URL(url).hostname.toLowerCase(); } catch { /* 非網址 */ }
    if (!AMRTF_HOSTS.has(host)) return Promise.resolve('unknown');
    const hit = this.cache.get(url);
    if (hit && this.now() - hit.at < this.ttl[hit.status]) return Promise.resolve(hit.status);
    if (this.inflight.has(url)) return this.inflight.get(url);
    const job = this._fetch(url).finally(() => this.inflight.delete(url));
    this.inflight.set(url, job);
    return job;
  }

  async _fetch(url) {
    const ctrl = new AbortController();
    let timer;
    const timeout = new Promise((resolve) => {
      timer = setTimeout(() => { ctrl.abort(); resolve(null); }, this.timeoutMs);
    });
    try {
      const res = await Promise.race([this.fetchImpl(url, { method: 'HEAD', signal: ctrl.signal }), timeout]);
      const status = res?.status === 404 || res?.status === 410 ? 'missing' : (res?.ok ? 'ok' : 'unknown');
      if (status !== 'unknown') this.cache.set(url, { status, at: this.now() });
      return status;
    } catch {
      return 'unknown';
    } finally {
      clearTimeout(timer);
    }
  }
}
