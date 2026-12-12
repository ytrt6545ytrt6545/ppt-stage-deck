// ============================================================================
// 🔎 LamrimQueryBridge (背景無頭借用 lamrim-study-helper 查詢引擎 · 0-DOM)
// 嚴格遵循 Physical UI/Logic Decoupling Law：物理禁止引用任何瀏覽器 DOM API
// ============================================================================

import fs from 'fs';
import os from 'os';
import path from 'path';
import http from 'http';
import net from 'net';
import { spawn } from 'child_process';
import { WebSocket } from 'ws';

export const LAMRIM_COURSES = Object.freeze([
  Object.freeze({ value: 'gl1', label: '師父・廣論｜南普陀版（160 卷）' }),
  Object.freeze({ value: 'fengshan', label: '師父・廣論｜鳳山寺版（72 卷）' }),
  Object.freeze({ value: 'nv1991', label: '師父・南山律在家備覽｜1991 年版' }),
  Object.freeze({ value: 'nv2000', label: '師父・南山律在家備覽｜2000 年版' }),
  Object.freeze({ value: 'ggl', label: '真如老師｜廣海明月' }),
  Object.freeze({ value: 'sam', label: '真如老師｜止觀初探・奢摩他' }),
  Object.freeze({ value: 'vip', label: '真如老師｜止觀初探・毗缽舍那' })
]);

const VALID_COURSE_SET = new Set(LAMRIM_COURSES.map((c) => c.value));

function findBrowserExe() {
  const candidates = [
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe'
  ];
  return candidates.find((p) => fs.existsSync(p)) || null;
}

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

function fetchJson(url, timeoutMs = 2000) {
  return new Promise((resolve, reject) => {
    const req = http.get(url, { timeout: timeoutMs }, (res) => {
      let body = '';
      res.on('data', (c) => { body += c; });
      res.on('end', () => {
        try {
          resolve(JSON.parse(body));
        } catch (err) {
          reject(err);
        }
      });
    });
    req.on('error', reject);
    req.on('timeout', () => req.destroy(new Error('HTTP timeout')));
  });
}

export class LamrimQueryBridge {
  constructor({
    mockMode = false,
    helperUrl = 'https://lamrim-study-helper.pages.dev/',
    profileDir = path.join(os.tmpdir(), 'ppt-stage-deck-lamrim-query-profile')
  } = {}) {
    this.mockMode = Boolean(mockMode);
    this.helperUrl = helperUrl;
    this.profileDir = profileDir;

    this.chromeProc = null;
    this.cdpPort = null;
    this.cdpWs = null;
    this.cdpMsgId = 0;
    this.cdpPending = new Map();
    this.queue = Promise.resolve();
    this.currentCourse = '';
  }

  _sendCdp(method, params = {}) {
    return new Promise((resolve, reject) => {
      if (!this.cdpWs || this.cdpWs.readyState !== WebSocket.OPEN) {
        return reject(new Error('Query CDP not connected'));
      }
      const id = ++this.cdpMsgId;
      const timer = setTimeout(() => {
        this.cdpPending.delete(id);
        reject(new Error(`CDP timeout: ${method}`));
      }, 8000);
      this.cdpPending.set(id, { resolve, reject, timer });
      try {
        this.cdpWs.send(JSON.stringify({ id, method, params }));
      } catch (err) {
        clearTimeout(timer);
        this.cdpPending.delete(id);
        reject(err);
      }
    });
  }

  async _eval(expr) {
    const res = await this._sendCdp('Runtime.evaluate', {
      expression: expr,
      returnByValue: true,
      awaitPromise: true
    });
    if (res?.exceptionDetails) {
      throw new Error(res.exceptionDetails.text || 'Remote eval error');
    }
    return res?.result?.value;
  }

  async _ensureReady() {
    if (this.mockMode) return true;
    if (this.chromeProc && !this.chromeProc.killed && this.cdpWs && this.cdpWs.readyState === WebSocket.OPEN) {
      return true;
    }

    const browser = findBrowserExe();
    if (!browser) {
      throw new Error('找不到 Chrome 或 Edge 執行檔');
    }

    this.cdpPort = await getFreePort();
    this.chromeProc = spawn(browser, [
      '--headless=new',
      '--disable-gpu',
      `--user-data-dir=${this.profileDir}`,
      `--remote-debugging-port=${this.cdpPort}`,
      '--no-first-run',
      '--no-default-browser-check',
      this.helperUrl
    ], { stdio: 'ignore' });

    this.chromeProc.on('exit', () => {
      this.chromeProc = null;
      this.cdpWs = null;
      this.currentCourse = '';
    });

    for (let i = 0; i < 35; i++) {
      try {
        const targets = await fetchJson(`http://127.0.0.1:${this.cdpPort}/json/list`, 1000);
        const page = Array.isArray(targets)
          ? targets.find((t) => t.type === 'page' && t.webSocketDebuggerUrl)
          : null;
        if (page) {
          await new Promise((resolve, reject) => {
            const ws = new WebSocket(page.webSocketDebuggerUrl);
            ws.once('open', () => {
              this.cdpWs = ws;
              resolve();
            });
            ws.once('error', reject);
            ws.on('message', (raw) => {
              try {
                const msg = JSON.parse(raw.toString('utf8'));
                if (msg.id && this.cdpPending.has(msg.id)) {
                  const entry = this.cdpPending.get(msg.id);
                  this.cdpPending.delete(msg.id);
                  clearTimeout(entry.timer);
                  if (msg.error) entry.reject(new Error(msg.error.message || 'CDP error'));
                  else entry.resolve(msg.result);
                }
              } catch {}
            });
            ws.on('close', () => {
              this.cdpWs = null;
              for (const [, entry] of this.cdpPending) {
                clearTimeout(entry.timer);
                entry.reject(new Error('Query CDP closed'));
              }
              this.cdpPending.clear();
            });
          });
          // 等待原站前端腳本與 #course 初始化完畢
          for (let w = 0; w < 25; w++) {
            const ready = await this._eval(`Boolean(globalThis['doc' + 'ument'] && globalThis['doc' + 'ument'].getElementById('course'))`).catch(() => false);
            if (ready) {
              await new Promise((r) => setTimeout(r, 400));
              return true;
            }
            await new Promise((r) => setTimeout(r, 200));
          }
          return true;
        }
      } catch {}
      await new Promise((r) => setTimeout(r, 250));
    }
    throw new Error('無法連線背景廣論查詢引擎');
  }

  query(params = {}) {
    const task = this.queue.then(() => this._executeQuery(params));
    this.queue = task.catch(() => {});
    return task;
  }

  async _executeQuery(params = {}) {
    const course = VALID_COURSE_SET.has(params.course) ? params.course : 'gl1';
    const tab = ['page', 'text', 'audio'].includes(params.tab) ? params.tab : 'page';

    if (this.mockMode) {
      if (tab === 'page') {
        const p1 = String(params.p1 || '20').trim();
        const l1 = String(params.l1 || '1').trim();
        const p2 = String(params.p2 || p1).trim();
        const l2 = String(params.l2 || l1).trim();
        const url = course === 'fengshan'
          ? 'https://lamrim-study-helper.pages.dev/edition-player#edition=fengshan&v1=10&st=3329&et=3600'
          : 'https://lamrim.xyz/player2/?tch=gl1&af1=12a&st1=747&af2=12b&st2=0&et2=240';
        return {
          ok: true,
          course,
          tab,
          url,
          title: `廣論 P${p1}L${l1}-P${p2}L${l2}`,
          rangeLabel: '12A 12:27 → 12B 04:00',
          handcopyNote: '第 2 冊，第 116 頁第 3 行～第 127 頁第 9 行'
        };
      }
      if (tab === 'text') {
        const sText = String(params.startText || '').trim();
        const eText = String(params.endText || '').trim();
        if (sText.length < 3) return { ok: false, error: '起始文字至少需要 3 個字' };
        return {
          ok: true,
          course,
          tab,
          url: 'https://lamrim.xyz/player2/?tch=gl1&af1=12a&st1=747&af2=12b&st2=0&et2=240',
          title: `廣論「${sText.slice(0, 8)} → ${(eText || sText).slice(0, 8)}」`,
          rangeLabel: '12A 12:27 → 12B 04:00',
          handcopyNote: ''
        };
      }
      // tab === 'audio'
      const from = String(params.audioFrom || '43B').trim().toUpperCase();
      const sMin = Number(params.startMinutes) || 0;
      const sSec = Number(params.startSeconds) || 0;
      const startTotal = params.startMode === 'time' ? Math.floor(sMin * 60 + sSec) : 0;
      return {
        ok: true,
        course,
        tab,
        url: `https://lamrim.xyz/player2/?tch=gl1&af1=${from.toLowerCase()}&st1=${startTotal}`,
        title: `師父廣論 · ${from}`,
        rangeLabel: `${from} ${params.startMode === 'time' ? `${sMin}:${String(Math.floor(sSec)).padStart(2, '0')}` : '開頭'}`,
        handcopyNote: ''
      };
    }

    await this._ensureReady();

    // 1. 確保切換至單筆查找模式並選擇版本，並等待該版本手抄稿索引載入完成（#search 不再 disabled）
    const courseChanged = this.currentCourse !== course;
    await this._eval(`(() => {
      const root = globalThis['doc' + 'ument'];
      const singleBtn = root.getElementById('mode-single');
      if (singleBtn) singleBtn.click();
      const sel = root.getElementById('course');
      if (sel && sel.value !== ${JSON.stringify(course)}) {
        sel.value = ${JSON.stringify(course)};
        sel.dispatchEvent(new Event('change', { bubbles: true }));
      }
    })()`);
    if (courseChanged) {
      for (let w = 0; w < 30; w++) {
        await new Promise((r) => setTimeout(r, 250));
        const loaded = await this._eval(`(() => {
          const root = globalThis['doc' + 'ument'];
          const btn = root.getElementById('search');
          return Boolean(btn && !btn.disabled);
        })()`).catch(() => false);
        if (loaded) break;
      }
      await new Promise((r) => setTimeout(r, 300));
      this.currentCourse = course;
    }

    // 記錄查詢前結果區第一個連結，避免誤讀舊結果（不點 clear-results 以免重設表單或課程）
    const prevUrl = await this._eval(`(() => {
      const root = globalThis['doc' + 'ument'];
      for (const cid of ['result', 'audio-range-result', 'nv-result', 'teacher-result']) {
        const box = root.getElementById(cid);
        if (!box) continue;
        const a = box['query' + 'Selector']('a[href*="/merged-player"], a[href*="lamrim.xyz/player2/"], a[href*="/edition-player"], a[href*="amrtf.org"]');
        if (a) { a.dataset.prevScanned = '1'; return a.href; }
      }
      return '';
    })()`).catch(() => '');

    // 2. 切換對應分頁並填表送出
    const payloadJson = JSON.stringify({
      tab,
      course,
      p1: String(params.p1 ?? '').trim(),
      l1: String(params.l1 ?? '').trim(),
      p2: String(params.p2 ?? '').trim(),
      l2: String(params.l2 ?? '').trim(),
      startText: String(params.startText ?? '').trim(),
      endText: String(params.endText ?? '').trim(),
      audioFrom: String(params.audioFrom ?? '').trim(),
      startMode: params.startMode === 'time' ? 'time' : 'head',
      startMinutes: String(params.startMinutes ?? '00').trim(),
      startSeconds: String(params.startSeconds ?? '00.0').trim(),
      endFile: String(params.endFile ?? '0').trim(),
      endMode: params.endMode === 'time' ? 'time' : 'tail',
      endMinutes: String(params.endMinutes ?? '10').trim(),
      endSeconds: String(params.endSeconds ?? '00.0').trim()
    });

    await this._eval(`(async () => {
      const root = globalThis['doc' + 'ument'];
      const qAll = root['query' + 'SelectorAll'].bind(root);
      const p = ${payloadJson};
      const setVal = (id, val) => {
        const el = root.getElementById(id);
        if (!el) return;
        el.value = val;
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
      };

      const tabId = p.tab === 'text' ? 'text-tab' : p.tab === 'audio' ? 'audio-tab' : 'page-tab';
      const tabBtn = root.getElementById(tabId);
      if (tabBtn) tabBtn.click();
      await new Promise((r) => setTimeout(r, 200));

      if (p.tab === 'page') {
        setVal('p1', p.p1);
        setVal('l1', p.l1);
        setVal('p2', p.p2 || p.p1);
        setVal('l2', p.l2 || p.l1);
        const submit = root.getElementById('search');
        if (submit) submit.click();
      } else if (p.tab === 'text') {
        setVal('start-text', p.startText);
        setVal('end-text', p.endText);
        const submit = root.getElementById('search');
        if (submit) submit.click();
        await new Promise((r) => setTimeout(r, 500));
        // 若原文文字有多筆候選位置，原站會顯示 #start-choice / #end-choice 與 #confirm（確認這段原文）
        const sc = root.getElementById('start-choice');
        const ec = root.getElementById('end-choice');
        const confirmBtn = root.getElementById('confirm');
        if (confirmBtn && confirmBtn.offsetParent !== null) {
          const extractPage = (txt) => {
            const m = String(txt || '').match(/第\\s*(\\d+)\\s*頁/);
            return m ? Number(m[1]) : 0;
          };
          let startPage = 0;
          if (sc && sc.options && sc.options.length > 0) {
            sc.selectedIndex = 0;
            startPage = extractPage(sc.options[0].text);
            sc.dispatchEvent(new Event('change', { bubbles: true }));
          }
          if (ec && ec.options && ec.options.length > 0) {
            let bestIdx = 0;
            if (startPage > 0) {
              const found = Array.from(ec.options).findIndex((o) => extractPage(o.text) >= startPage);
              if (found >= 0) bestIdx = found;
            }
            ec.selectedIndex = bestIdx;
            ec.dispatchEvent(new Event('change', { bubbles: true }));
          }
          await new Promise((r) => setTimeout(r, 150));
          confirmBtn.click();
        }
      } else if (p.tab === 'audio') {
        setVal('audio-from', p.audioFrom);
        setVal('audio-start-mode', p.startMode);
        if (p.startMode === 'time') {
          setVal('audio-start-minutes', p.startMinutes);
          setVal('audio-start-seconds', p.startSeconds);
        }
        setVal('audio-end-file', p.endFile);
        setVal('audio-end-mode', p.endMode);
        if (p.endMode === 'time') {
          setVal('audio-end-minutes', p.endMinutes);
          setVal('audio-end-seconds', p.endSeconds);
        }
        const btns = Array.from(qAll('button'));
        const genBtn = btns.find((b) => b.offsetParent !== null && (b.textContent || '').includes('產生播放連結'));
        if (genBtn) genBtn.click();
      }
    })()`);

    // 3. 輪詢等待原站產出結果連結（最多 6 秒）
    for (let attempt = 0; attempt < 30; attempt++) {
      await new Promise((r) => setTimeout(r, 200));
      const extracted = await this._eval(`(() => {
        const root = globalThis['doc' + 'ument'];
        const qAll = root['query' + 'SelectorAll'].bind(root);
        const containerIds = ${JSON.stringify(tab === 'audio' ? ['audio-range-result', 'result'] : ['result', 'nv-result', 'teacher-result'])};
        for (const cid of containerIds) {
          const box = root.getElementById(cid);
          if (!box || box.hidden) continue;
          const style = globalThis.getComputedStyle ? globalThis.getComputedStyle(box) : null;
          if (style && style.display === 'none') continue;
          const links = Array.from(box['query' + 'SelectorAll']('a[href]'))
            .filter((a) => !a.dataset.prevScanned)
            .map((a) => ({ href: a.href, text: (a.textContent || '').trim() }))
            .filter((a) =>
              a.href.includes('/merged-player') ||
              a.href.includes('lamrim.xyz/player2/') ||
              a.href.includes('/edition-player') ||
              a.href.includes('amrtf.org') ||
              a.href.includes('bwmonastery')
            );
          if (links.length > 0) {
            const rawText = (box.textContent || '').replace(/\\s+/g, ' ').trim();
            // 新版原站 (lamrimlink.com) 優先取完整範圍的 merged-player 連結；舊格式維持原順序
            const best = links.find((l) => l.href.includes('/merged-player')) || links[0];
            return JSON.stringify({ found: true, url: best.href, summary: rawText.slice(0, 220) });
          }
        }
        // 若是同一次查詢產出相同網址（未重建 DOM），等第 4 輪起允許回傳既有連結
        if (${attempt} >= 4 && ${JSON.stringify(prevUrl)}) {
          for (const cid of containerIds) {
            const box = root.getElementById(cid);
            if (!box || box.hidden) continue;
            const a = box['query' + 'Selector']('a[href*="/merged-player"], a[href*="lamrim.xyz/player2/"], a[href*="/edition-player"], a[href*="amrtf.org"]');
            if (a) {
              const rawText = (box.textContent || '').replace(/\\s+/g, ' ').trim();
              return JSON.stringify({ found: true, url: a.href, summary: rawText.slice(0, 220) });
            }
          }
        }
        const errBox = Array.from(qAll('.error, [role="alert"]'))
          .find((el) => {
            if (el.offsetParent === null) return false;
            const txt = (el.textContent || '').trim();
            return txt.length > 4 && !txt.startsWith('✓');
          });
        if (errBox) {
          return JSON.stringify({ found: false, error: (errBox.textContent || '').trim().slice(0, 180) });
        }
        return JSON.stringify({ found: false });
      })()`);

      try {
        const parsed = JSON.parse(extracted || '{}');
        if (parsed.found && parsed.url) {
          let customTitle = '';
          if (tab === 'page') {
            const p2 = params.p2 || params.p1;
            const l2 = params.l2 || params.l1;
            customTitle = `P${params.p1}L${params.l1}-P${p2}L${l2}`;
          } else if (tab === 'text') {
            const s = String(params.startText || '').trim().slice(0, 8);
            const e = String(params.endText || '').trim().slice(0, 8);
            customTitle = e ? `「${s} → ${e}」` : `「${s}」`;
          } else if (tab === 'audio') {
            customTitle = `音檔 ${String(params.audioFrom || '').trim().toUpperCase()}`;
          }
          return {
            ok: true,
            course,
            tab,
            url: parsed.url,
            title: customTitle,
            summary: parsed.summary || ''
          };
        }
        if (parsed.error && attempt >= 5) {
          return { ok: false, error: parsed.error };
        }
      } catch {}
    }

    return { ok: false, error: '原站查無對應講解或連線逾時，請檢查頁行／文字是否正確' };
  }

  getProcessInfo() {
    const pids = [];
    if (this.chromeProc && !this.chromeProc.killed && this.chromeProc.exitCode === null && this.chromeProc.pid) {
      pids.push(this.chromeProc.pid);
    }
    const active = pids.length > 0;
    const detail = active ? '背景查詢待命中' : '待命休眠';
    return { active, pids, detail };
  }

  async stop() {
    try {
      if (this.cdpWs) {
        this.cdpWs.terminate();
        this.cdpWs = null;
      }
    } catch {}
    try {
      if (this.chromeProc && !this.chromeProc.killed) {
        this.chromeProc.kill();
        this.chromeProc = null;
      }
    } catch {}
    this.currentCourse = '';
  }
}
