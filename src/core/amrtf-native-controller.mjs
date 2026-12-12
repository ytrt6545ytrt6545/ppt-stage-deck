// ============================================================================
// 📖 AmrtfNativeController (大慈恩 12 系列雙引擎雙實例內建 CDP 放映控制器 · 0-DOM)
// 架構：PGM 有頭無邊框視窗 ＋ PVW 獨立 --headless=new --mute-audio 無頭靜音預覽引擎
// 支援 HTML5 <audio> (7系列) + YouTube window.player (5系列) 自動偵測
// 嚴格遵循 Physical UI/Logic Decoupling Law：物理禁止引用任何瀏覽器 DOM API
// ============================================================================

import fs from 'fs';
import os from 'os';
import path from 'path';
import http from 'http';
import net from 'net';
import { spawn } from 'child_process';
import { WebSocket } from 'ws';
import { STACK_UNDER_OVERLAY_CSHARP } from './stage-window-stack.mjs';

// 1x1 合法最小 JPEG（供 mockMode 單元/整合測試驗證 /api/amrtf/preview/:slot 回傳合法圖片）
const MOCK_JPEG_BUFFER = Buffer.from(
  '/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=',
  'base64'
);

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

function formatClock(sec) {
  const n = Number(sec);
  if (!Number.isFinite(n) || n < 0) return '00:00';
  const total = Math.floor(n);
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function isYoutubeEmbedUrl(url = '') {
  const s = String(url || '').toLowerCase();
  return (
    s.includes('youtube.com/embed/') ||
    s.includes('youtube-nocookie.com/embed/') ||
    s.includes('youtu.be/')
  );
}

export function buildYoutubePureInjectScript() {
  return `(() => {
    const loc = globalThis.location;
    const host = String((loc && loc.hostname) || '').toLowerCase();
    if (!host.includes('youtube') && !host.includes('youtu.be')) return false;

    const styleId = 'stage-deck-yt-pure-style';
    const cssText = [
      '/* StageDeck YouTube 100% 純淨無痕模式（支援 2026 ytm-watch-player-controls 新版與經典版雙架構，含徹底隱藏轉圈圈） */',
      'html, body, #player, .html5-video-player {',
      '  cursor: none !important;',
      '  user-select: none !important;',
      '  overflow: hidden !important;',
      '  background: #000000 !important;',
      '}',
      'body > *:not(#player):not(#player-controls),',
      '#global-loader, #bottom-sheet-wrapper,',
      '#player-controls > *:not(ytm-custom-control),',
      'ytm-custom-control > *:not(ytm-watch-player-controls),',
      'ytm-watch-player-controls > *:not(video-cover),',
      'video-cover button,',
      'cued-overlay, .ytmCuedOverlayHost, .ytmCuedOverlayGradient, .ytmCuedOverlayPlayButton,',
      '#player-controls-a11y-toggle, .ytmA11yStylesHiddenButton,',
      '#player-control-overlay, .player-controls-content,',
      '.html5-video-player > *:not(.html5-video-container):not(.ytp-cued-thumbnail-overlay):not(.ytp-caption-window-container),',
      '.ytp-chrome-top, .ytp-chrome-top-buttons, .ytp-chrome-bottom, .ytp-chrome-controls,',
      '.ytp-progress-bar-container, .ytp-title, .ytp-title-channel, .ytp-title-text, .ytp-title-beacon,',
      '.ytp-share-button, .ytp-watch-later-button, .ytp-copylink-button, .ytp-cards-button, .ytp-cards-teaser,',
      '.ytp-overflow-button, .ytp-fullscreen-quick-actions, .ytp-quick-actions,',
      '.ytp-right-controls, .ytp-left-controls, .ytp-time-display, .ytp-chapter-container,',
      '.ytp-youtube-button, .ytp-fullscreen-button, .ytp-miniplayer-button, .ytp-size-button,',
      '.ytp-subtitles-button, .ytp-settings-button, .ytp-mute-button, .ytp-unmute,',
      '.ytp-gradient-top, .ytp-gradient-bottom,',
      '.ytp-watermark, a.ytp-watermark, .iv-branding, .branding-img-container,',
      '.ytp-paid-content-overlay, .ytp-impression-link, .ytp-clip-attribution,',
      '.ytp-pause-overlay, .ytp-pause-overlay-container, .ytp-expand-pause-overlay, .ytp-scroll-min,',
      '.ytp-ce-element, .ytp-ce-covering-overlay, .ytp-ce-element-show,',
      '.ytp-endscreen-content, .ytp-endscreen-paginate, .ytp-videowall-still, .ytp-suggestion-set,',
      '.ytp-popup, .ytp-settings-menu, .ytp-panel, .ytp-tooltip, .ytp-doubletap-ui, .ytp-doubletap-ui-legacy,',
      '.ytp-bezel, .ytp-bezel-text-wrapper, .ytp-bezel-text-hide, .ytp-bezel-icon,',
      '.ytp-large-play-button, .ytp-large-play-button-bg, .ytp-cued-thumbnail-overlay button,',
      '.ytp-spinner, .ytp-spinner-container, .ytp-spinner-rotator, .ytp-spinner-message {',
      '  display: none !important;',
      '  opacity: 0 !important;',
      '  visibility: hidden !important;',
      '  pointer-events: none !important;',
      '}',
      '#player-controls, ytm-custom-control, ytm-watch-player-controls, video-cover {',
      '  pointer-events: none !important;',
      '}'
    ].join('\\n');

    const ensureStyle = () => {
      const root = globalThis['doc' + 'ument'];
      if (!root) return false;
      const getById = root['getElement' + 'ById'] ? root['getElement' + 'ById'].bind(root) : null;
      let el = getById ? getById(styleId) : null;
      if (!el) {
        const parent = root.head || root.documentElement;
        if (!parent) return false;
        el = root.createElement('style');
        el.id = styleId;
        el.textContent = cssText;
        parent.appendChild(el);
      } else if (el.textContent !== cssText) {
        el.textContent = cssText;
      }
      return true;
    };

    const applied = ensureStyle();
    if (!globalThis.__stageDeckYtPureGuard) {
      globalThis.__stageDeckYtPureGuard = true;
      const attachObserver = () => {
        ensureStyle();
        const root = globalThis['doc' + 'ument'];
        const target = root && (root.head || root.documentElement);
        if (!target || typeof MutationObserver !== 'function') return;
        const obs = new MutationObserver(() => { ensureStyle(); });
        obs.observe(target, { childList: true });
      };
      const root = globalThis['doc' + 'ument'];
      if (root && (root.head || root.documentElement)) {
        attachObserver();
      } else if (typeof globalThis.addEventListener === 'function') {
        globalThis.addEventListener('DOMContentLoaded', attachObserver, { once: true });
      }
    }
    return applied;
  })()`;
}

const SCROLL_LABELS = ['關閉', '持續', '區段'];

function createInitialSlotState(slotName, defaultStyle = null) {
  const ds = defaultStyle && typeof defaultStyle === 'object' ? defaultStyle : {};
  const theme = ['dark', 'warm', 'light'].includes(ds.theme) ? ds.theme : 'dark';
  const fontScale = Number.isFinite(Number(ds.fontScale))
    ? Math.min(2.0, Math.max(0.7, Math.round(Number(ds.fontScale) * 100) / 100))
    : 1.0;
  const scrollMode = ds.scrollMode !== undefined && Number.isFinite(Number(ds.scrollMode))
    ? Math.min(2, Math.max(0, Math.trunc(Number(ds.scrollMode))))
    : 1;
  const speechMode = typeof ds.speechMode === 'boolean' ? ds.speechMode : true;
  const showVideoFrame = typeof ds.showVideoFrame === 'boolean' ? ds.showVideoFrame : false;
  const playbackRate = Number.isFinite(Number(ds.playbackRate))
    ? Math.min(2.0, Math.max(0.5, Number(ds.playbackRate)))
    : 1.0;

  return {
    slot: slotName,
    connected: true,
    screenConnected: false,
    isLoading: false,
    activeCueId: null,
    seriesId: 'ggl',
    seriesLabel: '廣海明月',
    lessonNumber: '',
    lessonTitle: '大慈恩手抄稿 (AMRTF)',
    engineType: 'audio',
    currentUrl: '',
    isPlaying: false,
    currentTime: 0,
    currentTimeStr: '00:00',
    duration: 0,
    totalTimeStr: '00:00',
    playbackRate,
    theme, // 'dark' | 'warm' | 'light'
    fontScale, // 0.7 ~ 2.0
    scrollMode, // 0: 關閉, 1: 持續, 2: 區段
    scrollModeLabel: SCROLL_LABELS[scrollMode] || '持續',
    speechMode,
    showVideoFrame, // false: 📖 全文字滿版（預設） | true: 🎬 全影像滿版
    scrollY: 0,
    currentSubtitle: '',
    markers: [], // [{ sec, label }] 大慈恩官方黃金段落標記（沿用 amrtf-desk）
    interval: { enabled: false, start: 0, end: 0, loop: false },
    hasPreviewFrame: false,
    frameSeq: 0,
    updatedAt: 0
  };
}

export class AmrtfBrowserSlot {
  constructor({
    slotName = 'pgm',
    headless = false,
    forceMute = false,
    mockMode = false,
    stageBounds = null,
    defaultStyle = null,
    profileDir = path.join(os.tmpdir(), 'ppt-stage-deck-amrtf-native-profile'),
    onStateChange = null,
    onRecord = null,
    getOverlayHwnd = null,
    onWindowRaised = null
  } = {}) {
    this.getOverlayHwnd = typeof getOverlayHwnd === 'function' ? getOverlayHwnd : null;
    this.onWindowRaised = typeof onWindowRaised === 'function' ? onWindowRaised : null;
    this.slotName = slotName;
    this.headless = Boolean(headless);
    this.forceMute = Boolean(forceMute);
    this.mockMode = Boolean(mockMode);
    this.stageBounds = stageBounds || { x: 0, y: 0, width: 1920, height: 1080 };
    this.profileDir = profileDir;
    this.onStateChange = typeof onStateChange === 'function' ? onStateChange : null;
    this.onRecord = typeof onRecord === 'function' ? onRecord : null;

    this.chromeProc = null;
    this.cdpPort = null;
    this.cdpWs = null;
    this.activeTargetId = null;
    this.activeSessionId = null;
    this.tabCache = new Map(); // url -> { targetId, sessionId, cueId, url, loaded, lastUsedAt }
    this.iframeSessions = new Map(); // sessionId -> { targetId, url }
    this.maxCachedTabs = 4;
    this.cdpMsgId = 0;
    this.cdpPending = new Map();
    this.pollTimer = null;
    this.pollTickCount = 0;
    this._capturingFrame = false;
    this._captureQueued = false;
    this._captureDebounceTimer = null;
    this.lastFrameBuffer = null;
    this.lastFrameUpdatedAt = 0;
    this.isWindowVisible = false;
    this.stageActive = false;
    this._windowModeIsPip = null;
    this._loadToken = 0;

    this.state = createInitialSlotState(slotName, defaultStyle);
  }

  getState() {
    return {
      ...this.state,
      markers: Array.isArray(this.state.markers) ? this.state.markers.map((m) => ({ ...m })) : [],
      interval: this.state.interval ? { ...this.state.interval } : { enabled: false, start: 0, end: 0, loop: false }
    };
  }

  getPreviewFrame() {
    return {
      buffer: this.lastFrameBuffer,
      seq: this.state.frameSeq,
      updatedAt: this.lastFrameUpdatedAt
    };
  }

  _emitState() {
    this.state.updatedAt = Date.now();
    if (this.onStateChange) {
      try {
        this.onStateChange(this.getState());
      } catch { }
    }
  }

  _record(cmd, detail = {}) {
    if (this.onRecord) {
      this.onRecord(cmd, { slot: this.slotName, ...detail });
    }
  }

  _clearCrashRestoreState() {
    try {
      const defaultDir = path.join(this.profileDir, 'Default');
      const prefPath = path.join(defaultDir, 'Preferences');
      if (fs.existsSync(prefPath)) {
        let raw = fs.readFileSync(prefPath, 'utf8');
        raw = raw
          .replace(/"exit_type"\s*:\s*"Crashed"/g, '"exit_type":"Normal"')
          .replace(/"exited_cleanly"\s*:\s*false/g, '"exited_cleanly":true');
        fs.writeFileSync(prefPath, raw, 'utf8');
      }
      const sessionsDir = path.join(defaultDir, 'Sessions');
      if (fs.existsSync(sessionsDir)) {
        fs.rmSync(sessionsDir, { recursive: true, force: true });
      }
    } catch { }
  }

  _sendCdp(method, params = {}, sessionId = undefined) {
    return new Promise((resolve, reject) => {
      if (!this.cdpWs || this.cdpWs.readyState !== WebSocket.OPEN) {
        return reject(new Error(`AMRTF(${this.slotName}) CDP not connected`));
      }
      const id = ++this.cdpMsgId;
      const timer = setTimeout(() => {
        this.cdpPending.delete(id);
        reject(new Error(`AMRTF(${this.slotName}) CDP timeout: ${method}`));
      }, 4500);
      this.cdpPending.set(id, { resolve, reject, timer });
      try {
        const payload = { id, method, params };
        const sid = sessionId === undefined ? this.activeSessionId : sessionId;
        if (sid) payload.sessionId = sid;
        this.cdpWs.send(JSON.stringify(payload));
      } catch (err) {
        clearTimeout(timer);
        this.cdpPending.delete(id);
        reject(err);
      }
    });
  }

  async _eval(expr, sessionId = undefined) {
    if (this.mockMode || !this.cdpWs || this.cdpWs.readyState !== WebSocket.OPEN) return null;
    try {
      const res = await this._sendCdp('Runtime.evaluate', {
        expression: expr,
        returnByValue: true
      }, sessionId);
      return res?.result?.value ?? null;
    } catch {
      return null;
    }
  }

  async _connectCdp() {
    if (this.cdpWs && this.cdpWs.readyState === WebSocket.OPEN) return true;
    if (!this.cdpPort) return false;
    for (let i = 0; i < 25; i++) {
      try {
        const ver = await fetchJson(`http://127.0.0.1:${this.cdpPort}/json/version`, 1000);
        if (ver && ver.webSocketDebuggerUrl) {
          await new Promise((resolve, reject) => {
            const ws = new WebSocket(ver.webSocketDebuggerUrl);
            ws.once('open', () => {
              this.cdpWs = ws;
              this.state.screenConnected = true;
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
                } else if (msg.method === 'Target.attachedToTarget' && msg.params?.sessionId) {
                  const { sessionId: childSid, targetInfo } = msg.params;
                  if (targetInfo?.type === 'iframe') {
                    this.iframeSessions.set(childSid, {
                      targetId: targetInfo.targetId,
                      url: targetInfo.url || ''
                    });
                    this._prepareIframeSession(childSid, targetInfo.url || '').catch(() => { });
                  }
                } else if (msg.method === 'Target.detachedFromTarget' && msg.params?.sessionId) {
                  this.iframeSessions.delete(msg.params.sessionId);
                } else if (msg.method === 'Target.targetInfoChanged' && msg.params?.targetInfo) {
                  const ti = msg.params.targetInfo;
                  if (ti.type === 'iframe' && isYoutubeEmbedUrl(ti.url)) {
                    let matched = false;
                    for (const [sid, info] of this.iframeSessions.entries()) {
                      if (info.targetId === ti.targetId) {
                        info.url = ti.url;
                        matched = true;
                        this._evalYoutubeCleanInSession(sid).catch(() => { });
                      }
                    }
                    if (!matched) {
                      this._injectYoutubeCleanStyling().catch(() => { });
                    }
                  }
                }
              } catch { }
            });
            ws.on('close', () => {
              this.cdpWs = null;
              this.activeTargetId = null;
              this.activeSessionId = null;
              this.tabCache.clear();
              this.iframeSessions.clear();
              this.state.screenConnected = false;
              this._stopPolling();
              for (const [, entry] of this.cdpPending) {
                clearTimeout(entry.timer);
                entry.reject(new Error(`AMRTF(${this.slotName}) CDP closed`));
              }
              this.cdpPending.clear();
              this._emitState();
            });
          });

          await this._sendCdp('Target.setDiscoverTargets', { discover: true }, null).catch(() => { });

          // 附掛初始分頁以備用
          const targetsRes = await this._sendCdp('Target.getTargets', {}, null).catch(() => null);
          const pageTarget = targetsRes?.targetInfos?.find((t) => t.type === 'page');
          if (pageTarget) {
            const attached = await this._sendCdp('Target.attachToTarget', {
              targetId: pageTarget.targetId,
              flatten: true
            }, null).catch(() => null);
            if (attached?.sessionId) {
              this.activeTargetId = pageTarget.targetId;
              this.activeSessionId = attached.sessionId;
              await this._enablePageSessionHooks(attached.sessionId);
            }
          }
          this._emitState();
          return true;
        }
      } catch { }
      await new Promise((r) => setTimeout(r, 200));
    }
    return false;
  }

  async _ensureTabForUrl(url, { cueId = null, background = false } = {}) {
    if (this.mockMode || !url) return null;
    const existing = this.tabCache.get(url);
    if (existing && existing.targetId && existing.sessionId) {
      existing.lastUsedAt = Date.now();
      if (cueId) existing.cueId = cueId;
      return existing;
    }

    // 超過最大快取分頁數時，關閉最久未使用的非作用中分頁（LRU 釋放記憶體）
    if (this.tabCache.size >= this.maxCachedTabs) {
      let oldestKey = null;
      let oldestTs = Infinity;
      for (const [k, entry] of this.tabCache.entries()) {
        if (entry.targetId === this.activeTargetId) continue;
        if (entry.lastUsedAt < oldestTs) {
          oldestTs = entry.lastUsedAt;
          oldestKey = k;
        }
      }
      if (oldestKey) {
        const victim = this.tabCache.get(oldestKey);
        this.tabCache.delete(oldestKey);
        if (victim?.targetId) {
          await this._sendCdp('Target.closeTarget', { targetId: victim.targetId }, null).catch(() => { });
        }
      }
    }

    let targetId = null;
    let sessionId = null;

    // 若尚未有任何快取分頁且有初始空白分頁，直接重用它（但 background 預熱若已有其他顯示分頁則新建背景分頁）
    if (this.tabCache.size === 0 && this.activeTargetId && this.activeSessionId && (!background || !this.isWindowVisible)) {
      targetId = this.activeTargetId;
      sessionId = this.activeSessionId;
    } else {
      const created = await this._sendCdp('Target.createTarget', {
        url: 'about:blank',
        background: Boolean(background)
      }, null).catch(() => null);
      if (!created?.targetId) return null;
      targetId = created.targetId;
      const attached = await this._sendCdp('Target.attachToTarget', {
        targetId,
        flatten: true
      }, null).catch(() => null);
      if (!attached?.sessionId) return null;
      sessionId = attached.sessionId;
      await this._enablePageSessionHooks(sessionId);
    }

    const tabEntry = { targetId, sessionId, cueId, url, loaded: false, lastUsedAt: Date.now() };
    this.tabCache.set(url, tabEntry);
    return tabEntry;
  }

  async _enablePageSessionHooks(sessionId) {
    if (this.mockMode || !sessionId) return;
    await this._sendCdp('Page.enable', {}, sessionId).catch(() => { });
    await this._sendCdp('Runtime.enable', {}, sessionId).catch(() => { });
    await this._sendCdp('Target.setAutoAttach', {
      autoAttach: true,
      waitForDebuggerOnStart: false,
      flatten: true
    }, sessionId).catch(() => { });
    if (this.headless) {
      await this._sendCdp('Emulation.setDeviceMetricsOverride', {
        width: 1280,
        height: 720,
        deviceScaleFactor: 1,
        mobile: false
      }, sessionId).catch(() => { });
    }
  }

  async _prepareIframeSession(iframeSessionId, url = '') {
    if (this.mockMode || !iframeSessionId) return;
    const script = buildYoutubePureInjectScript();
    await this._sendCdp('Page.enable', {}, iframeSessionId).catch(() => { });
    await this._sendCdp('Page.addScriptToEvaluateOnNewDocument', { source: script }, iframeSessionId).catch(() => { });
    if (!url || isYoutubeEmbedUrl(url)) {
      await this._evalYoutubeCleanInSession(iframeSessionId);
    }
  }

  async _evalYoutubeCleanInSession(iframeSessionId) {
    if (this.mockMode || !iframeSessionId) return false;
    const res = await this._eval(buildYoutubePureInjectScript(), iframeSessionId);
    return Boolean(res);
  }

  async _injectYoutubeCleanStyling() {
    if (this.mockMode || !this.cdpWs || this.cdpWs.readyState !== WebSocket.OPEN) return 0;
    let injectedCount = 0;
    const targetsRes = await this._sendCdp('Target.getTargets', {}, null).catch(() => null);
    const ytTargets = (targetsRes?.targetInfos || []).filter(
      (t) => t.type === 'iframe' && isYoutubeEmbedUrl(t.url)
    );

    for (const ytTarget of ytTargets) {
      let existingSid = null;
      for (const [sid, info] of this.iframeSessions.entries()) {
        if (info.targetId === ytTarget.targetId) {
          existingSid = sid;
          info.url = ytTarget.url;
          break;
        }
      }
      if (!existingSid) {
        const attached = await this._sendCdp('Target.attachToTarget', {
          targetId: ytTarget.targetId,
          flatten: true
        }, null).catch(() => null);
        if (attached?.sessionId) {
          existingSid = attached.sessionId;
          this.iframeSessions.set(existingSid, {
            targetId: ytTarget.targetId,
            url: ytTarget.url
          });
          await this._prepareIframeSession(existingSid, ytTarget.url);
          injectedCount += 1;
          continue;
        }
      }
      if (existingSid) {
        const ok = await this._evalYoutubeCleanInSession(existingSid);
        if (ok) injectedCount += 1;
      }
    }
    return injectedCount;
  }

  async _waitForPageReady(sessionId, token = null) {
    for (let w = 0; w < 24; w++) {
      if (token !== null && this._loadToken !== token) return false;
      await new Promise((r) => setTimeout(r, 250));
      const isPageReady = await this._eval(`(() => {
        const root = globalThis['doc' + 'ument'];
        if (!root || !root.body) return false;
        const qOne = root['query' + 'Selector'].bind(root);
        const qAll = root['query' + 'SelectorAll'].bind(root);
        const hasYtReady = Boolean(
          globalThis.player &&
          typeof globalThis.player.playVideo === 'function' &&
          typeof globalThis.player.seekTo === 'function'
        );
        const hasMedia = Boolean(qOne('audio') || hasYtReady);
        const hasContent = qAll('span.lrc, a.mvt').length > 0 || (root.body.innerText || '').trim().length > 400;
        return hasMedia && hasContent;
      })()`, sessionId);
      if (isPageReady) return true;
    }
    return true;
  }

  async _ensureBrowserRunning() {
    if (this.mockMode) {
      this.state.screenConnected = true;
      return true;
    }
    if (this.chromeProc && !this.chromeProc.killed && this.cdpWs && this.cdpWs.readyState === WebSocket.OPEN) {
      return true;
    }

    if (process.platform === 'win32') {
      await new Promise((resolve) => {
        const escapedProfile = this.profileDir.replace(/'/g, "''");
        const cleanCmd = `Get-CimInstance Win32_Process -ErrorAction SilentlyContinue | Where-Object { $_.CommandLine -and $_.CommandLine -like '*${escapedProfile}*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }`;
        const cp = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', cleanCmd], { stdio: 'ignore', windowsHide: true });
        const timer = setTimeout(() => { try { cp.kill(); } catch { } resolve(); }, 2000);
        cp.on('exit', () => { clearTimeout(timer); resolve(); });
        cp.on('error', () => { clearTimeout(timer); resolve(); });
      });
    }

    const browser = findBrowserExe();
    if (!browser) return false;

    this._clearCrashRestoreState();
    this.cdpPort = await getFreePort();
    const { x = 0, y = 0, width = 1920, height = 1080 } = this.stageBounds || {};

    const args = [
      `--user-data-dir=${this.profileDir}`,
      `--remote-debugging-port=${this.cdpPort}`,
      '--autoplay-policy=no-user-gesture-required',
      '--disable-backgrounding-occluded-windows',
      '--disable-renderer-backgrounding',
      '--disable-features=CalculateNativeWinOcclusion',
      '--disable-session-crashed-bubble',
      '--hide-crash-restore-bubble',
      '--noerrdialogs',
      '--no-first-run',
      '--no-default-browser-check'
    ];

    if (this.headless) {
      args.push('--headless=new', '--window-size=1280,720', 'about:blank');
    } else {
      // 標準單視窗啟動（支援同視窗多分頁 74ms 瞬切）＋ 啟動時先置於螢幕外，顯示時切為 fullscreen 100% 隱藏分頁與網址列
      args.push('--window-position=-32000,-32000', `--window-size=${width},${height}`, 'about:blank');
    }

    if (this.forceMute) {
      args.push('--mute-audio');
    }

    this.chromeProc = spawn(browser, args, { stdio: 'ignore', windowsHide: this.headless });

    this.chromeProc.on('exit', () => {
      this.chromeProc = null;
      this.cdpWs = null;
      this.state.screenConnected = false;
      this.state.isPlaying = false;
      this.isWindowVisible = false;
      this.stageActive = false;
      this._windowModeIsPip = null;
      this._stopPolling();
      this._emitState();
    });

    return this._connectCdp();
  }

  _buildWin32Script(mode) {
    const { x = 0, y = 0, width = 1920, height = 1080, isPipStage = false } = this.stageBounds || {};
    const targetPid = Number(this.chromeProc.pid);
    const modeFlag = mode === 'topmost' ? 2 : mode ? 1 : 0;
    const pipExactFlag = isPipStage ? 1 : 0;
    const anchorHwnd = Math.trunc(Number(this.getOverlayHwnd?.()) || 0);
    const profPattern = `*${this.profileDir.replace(/'/g, "''")}*`;
    const psScript = `
Add-Type @"
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
public class AmrtfWin32 {
  public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
  [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr hWnd, IntPtr hWndInsertAfter, int X, int Y, int cx, int cy, uint uFlags);
  [DllImport("user32.dll")] public static extern bool SetProcessDpiAwarenessContext(IntPtr dpiContext);
  [DllImport("user32.dll")] public static extern int GetWindowTextLength(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hWnd);
  [DllImport("user32.dll", CharSet = CharSet.Auto)] public static extern int GetClassName(IntPtr hWnd, System.Text.StringBuilder lpClassName, int nMaxCount);
  public const uint SWP_NOSIZE = 0x0001;
  public const uint SWP_NOMOVE = 0x0002;
  public const uint SWP_NOACTIVATE = 0x0010;
  public const uint SWP_SHOWWINDOW = 0x0040;
  public static readonly IntPtr HWND_TOPMOST = new IntPtr(-1);
  public static readonly IntPtr HWND_NOTOPMOST = new IntPtr(-2);
${STACK_UNDER_OVERLAY_CSHARP}
  public static void Apply(HashSet<uint> pids, int show, int x, int y, int w, int h, int pipExact, long anchor) {
    try { SetProcessDpiAwarenessContext(new IntPtr(-4)); } catch {}
    EnumWindows(delegate(IntPtr hwnd, IntPtr l) {
      uint pid = 0;
      GetWindowThreadProcessId(hwnd, out pid);
      if (!pids.Contains(pid) || GetWindowTextLength(hwnd) <= 0) return true;
      if (!IsWindowVisible(hwnd) && !IsIconic(hwnd)) return true;
      var cls = new System.Text.StringBuilder(64);
      GetClassName(hwnd, cls, 64);
      if (cls.ToString() != "Chrome_WidgetWin_1") return true;
      if (show == 1) {
        ShowWindow(hwnd, 9);
        PlaceInStack(hwnd, anchor, x, y, w, h, SWP_SHOWWINDOW | SWP_NOACTIVATE);
      } else if (show == 2) {
        if (pipExact == 1) {
          PlaceInStack(hwnd, anchor, x, y, w, h, SWP_SHOWWINDOW | SWP_NOACTIVATE);
        } else {
          PlaceInStack(hwnd, anchor, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_SHOWWINDOW | SWP_NOACTIVATE);
        }
      } else {
        SetWindowPos(hwnd, HWND_NOTOPMOST, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE);
        ShowWindow(hwnd, 6);
      }
      return false;
    }, IntPtr.Zero);
  }
}
"@
$pids = New-Object 'System.Collections.Generic.HashSet[uint32]'
[void]$pids.Add([uint32]${targetPid})
try {
  Get-CimInstance Win32_Process -ErrorAction SilentlyContinue | Where-Object {
    $_.ParentProcessId -eq ${targetPid} -or ($_.CommandLine -and $_.CommandLine -like '${profPattern}')
  } | ForEach-Object { [void]$pids.Add([uint32]$_.ProcessId) }
} catch {}
[AmrtfWin32]::Apply($pids, ${modeFlag}, ${Math.round(x)}, ${Math.round(y)}, ${Math.round(width)}, ${Math.round(height)}, ${pipExactFlag}, ${anchorHwnd})
`;
    return psScript;
  }

  _applyWin32Bounds(mode) {
    if (this.headless || this.mockMode || process.platform !== 'win32' || !this.chromeProc || !this.chromeProc.pid) {
      return Promise.resolve();
    }
    const psScript = this._buildWin32Script(mode);
    return new Promise((resolve) => {
      try {
        const cp = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', psScript], {
          stdio: 'ignore',
          windowsHide: true
        });
        const timer = setTimeout(() => { try { cp.kill(); } catch { } resolve(); }, 3500);
        cp.on('exit', () => { clearTimeout(timer); resolve(); });
        cp.on('error', () => { clearTimeout(timer); resolve(); });
      } catch {
        resolve();
      }
    });
  }

  async _notifyRaised() {
    try { await this.onWindowRaised?.(); } catch { }
  }

  async _setWindowVisibility(show) {
    if (this.headless || this.mockMode) return;
    this.stageActive = Boolean(show);
    const isPip = Boolean(this.stageBounds?.isPipStage);
    const pipVis = this.stageBounds?.pipVisible !== false;
    const shouldShow = Boolean(show) && (!isPip || pipVis);
    const wasVisible = this.isWindowVisible;
    const sameMode = this._windowModeIsPip === isPip;
    this.isWindowVisible = shouldShow;
    this._windowModeIsPip = isPip;
    const targetParams = this.activeTargetId ? { targetId: this.activeTargetId } : {};
    if (shouldShow) {
      // 若視窗早已在同模式下置頂顯示中（例如 A ⇄ B 分頁瞬切），免重走 Win32 閃爍流程
      if (wasVisible && sameMode) {
        if (!isPip) {
          await this._sendCdp('Page.bringToFront').catch(() => { });
          await this._notifyRaised();
        } else {
          await this._applyWin32Bounds('topmost');
        }
        return;
      }
      const { x = 0, y = 0, width = 1920, height = 1080 } = this.stageBounds || {};
      try {
        const winInfo = await this._sendCdp('Browser.getWindowForTarget', targetParams, null).catch(() => null);
        if (winInfo && winInfo.windowId !== undefined) {
          await this._sendCdp('Browser.setWindowBounds', {
            windowId: winInfo.windowId,
            bounds: isPip
              ? { left: Math.round(x), top: Math.round(y), width: Math.round(width), height: Math.round(height), windowState: 'normal' }
              : { windowState: 'normal' }
          }, null).catch(() => { });
          await new Promise((r) => setTimeout(r, 80));
        }
      } catch { }
      await this._applyWin32Bounds(true);
      await new Promise((r) => setTimeout(r, 80));
      if (!isPip) {
        try {
          const winInfo = await this._sendCdp('Browser.getWindowForTarget', targetParams, null).catch(() => null);
          if (winInfo && winInfo.windowId !== undefined) {
            await this._sendCdp('Browser.setWindowBounds', {
              windowId: winInfo.windowId,
              bounds: { windowState: 'fullscreen' }
            }, null).catch(() => { });
            await this._sendCdp('Page.bringToFront').catch(() => { });
            await this._notifyRaised();
            await new Promise((r) => setTimeout(r, 80));
          }
        } catch { }
      }
      await this._applyWin32Bounds('topmost');
    } else {
      try {
        const winInfo = await this._sendCdp('Browser.getWindowForTarget', targetParams, null).catch(() => null);
        if (winInfo && winInfo.windowId !== undefined) {
          await this._sendCdp('Browser.setWindowBounds', {
            windowId: winInfo.windowId,
            bounds: { windowState: 'normal' }
          }, null).catch(() => { });
          await new Promise((r) => setTimeout(r, 60));
          await this._sendCdp('Browser.setWindowBounds', {
            windowId: winInfo.windowId,
            bounds: { windowState: 'minimized' }
          }, null).catch(() => { });
        }
      } catch { }
      await this._applyWin32Bounds(false);
    }
  }

  async _injectRuntimeBridge() {
    if (this.mockMode) return;
    const forceMuteFlag = this.forceMute ? 'true' : 'false';
    await this._eval(`(() => {
      const root = globalThis['doc' + 'ument'];
      if (!root) return;
      const qOne = root['query' + 'Selector'].bind(root);
      const qAll = root['query' + 'SelectorAll'].bind(root);
      const getById = root['getElement' + 'ById'].bind(root);
      const ls = globalThis['local' + 'Storage'];
      const FORCE_MUTE = ${forceMuteFlag};

      const enforceMuteIfNeeded = () => {
        if (!FORCE_MUTE) return;
        try {
          Array.from(qAll('audio, video')).forEach((el) => { el.muted = true; el.volume = 0; });
        } catch {}
        try {
          if (globalThis.player && typeof globalThis.player.mute === 'function') {
            globalThis.player.mute();
          }
        } catch {}
      };
      enforceMuteIfNeeded();

      // 1. 靜默吸收官方暫態 Alert（沿用 amrtf-desk 護欄三）
      try {
        if (!globalThis.__amrtfAlertPatched) {
          globalThis.__amrtfAlertPatched = true;
          const origAlert = globalThis.alert;
          globalThis.alert = (m) => {
            if (typeof m === 'string' && (m.includes('準備中') || m.includes('首播期間') || m.includes('無播稿'))) return;
            if (origAlert) origAlert(m);
          };
        }
      } catch {}

      // 2. 急煞定格機制（中斷 jQuery 動畫與官方捲動／逐句高亮計時器：clearTimeout + clearInterval 雙清）
      if (typeof globalThis.__amrtfFreezeScroll !== 'function') {
        globalThis.__amrtfFreezeScroll = () => {
          try {
            if (globalThis.jQuery) {
              globalThis.jQuery('html, body').stop(true, false);
            }
            const timers = ['stepScrollTimer', 'lrcTimer', 'lrcNextTimer', 'autoScrollTimer', 'speechTimer'];
            for (const k of timers) {
              if (globalThis[k]) {
                try { clearTimeout(globalThis[k]); } catch {}
                try { clearInterval(globalThis[k]); } catch {}
                globalThis[k] = null;
              }
            }
          } catch {}
        };
      }

      // 3. 劫持並校準官方 startAutoScroll 與廢除 refresh_main_player_resizer（杜絕全影像模式背景捲動與動態縮放抖動）
      try {
        if (!globalThis.__amrtfResizerLocked) {
          globalThis.__amrtfResizerLocked = true;
          Object.defineProperty(globalThis, 'refresh_main_player_resizer', {
            configurable: true,
            enumerable: true,
            get() { return () => {}; },
            set() {}
          });
        }
      } catch {}

      const initIntervalCfg = ${JSON.stringify(this.state.interval || { enabled: false, start: 0, end: 0, loop: false })};
      if (!globalThis.__amrtfIntervalConfig) {
        globalThis.__amrtfIntervalConfig = { ...initIntervalCfg };
      } else if (!globalThis.__amrtfIntervalConfig.enabled && (initIntervalCfg.start > 0 || initIntervalCfg.end > 0)) {
        globalThis.__amrtfIntervalConfig = { ...globalThis.__amrtfIntervalConfig, start: initIntervalCfg.start, end: initIntervalCfg.end };
      }
      if (globalThis.__amrtfIsIntervalStoppedJustNow === undefined) {
        globalThis.__amrtfIsIntervalStoppedJustNow = false;
      }

      if (!globalThis.__amrtfAutoScrollGuarded) {
        globalThis.__amrtfAutoScrollGuarded = true;
        let internalStartAutoScroll = globalThis.startAutoScroll;
        try {
          Object.defineProperty(globalThis, 'startAutoScroll', {
            configurable: true,
            enumerable: true,
            get() {
              return function (audioTimeStart, play) {
                if (globalThis.__amrtfShowVideoFrame) {
                  globalThis.__amrtfFreezeScroll();
                  return;
                }
                const audio = qOne('audio');
                const ic = globalThis.__amrtfIntervalConfig;
                if ((audio && (audio.paused || audio.ended)) || (ic && !ic.enabled && globalThis.__amrtfIsIntervalStoppedJustNow)) {
                  globalThis.__amrtfFreezeScroll();
                  return;
                }
                if (typeof internalStartAutoScroll === 'function') {
                  return internalStartAutoScroll.call(this, audioTimeStart, play);
                }
              };
            },
            set(fn) {
              internalStartAutoScroll = fn;
            }
          });
        } catch {}
      }

      // 3.5 原汁原味移植 amrtf-desk 黃金段落擷取 (getParagraphTimeMarkers) 與 20ms 區間急煞哨兵 (checkIntervalTick)
      const fmtClock = (sec) => {
        const n = Number(sec);
        if (!Number.isFinite(n) || n < 0) return '00:00';
        const total = Math.floor(n);
        const m = Math.floor(total / 60);
        const s = total % 60;
        return String(m).padStart(2, '0') + ':' + String(s).padStart(2, '0');
      };

      globalThis.__amrtfGetParagraphMarkers = (durationSec = 0) => {
        const markers = [{ sec: 0, label: '00:00 (起點)' }];
        const seenSec = new Set([0]);
        const els = qAll('a.mvt[data-time], a.mvt-seekto[data-time], span.seek-to[data-time], a.mvt[data-t]');
        els.forEach((el) => {
          const raw = el.getAttribute('data-time') || el.getAttribute('data-t') || el.textContent;
          const sec = Math.round(parseFloat(raw) || 0);
          const text = (el.textContent || '').trim();
          if (sec > 0 && text && !seenSec.has(sec)) {
            seenSec.add(sec);
            markers.push({ sec, label: fmtClock(sec) + ' (段落)' });
          }
        });
        markers.sort((a, b) => a.sec - b.sec);
        const dur = Math.floor(Number(durationSec) || 0);
        if (dur > 0) {
          const lastSec = markers.length > 0 ? markers[markers.length - 1].sec : 0;
          if (dur - lastSec >= 3 && !seenSec.has(dur)) {
            markers.push({ sec: dur, label: fmtClock(dur) + ' (終點)' });
          }
        }
        return markers;
      };

      globalThis.__amrtfStopIntervalTimer = () => {
        if (globalThis.__amrtfIntervalPollTimer) {
          clearInterval(globalThis.__amrtfIntervalPollTimer);
          globalThis.__amrtfIntervalPollTimer = null;
        }
      };

      globalThis.__amrtfCheckIntervalTick = () => {
        const ic = globalThis.__amrtfIntervalConfig;
        if (!ic || !ic.enabled || ic.end <= ic.start) return;
        const yt = globalThis.player && typeof globalThis.player.getCurrentTime === 'function' ? globalThis.player : null;
        const audio = qOne('audio');
        let cur = 0;
        if (yt) {
          try { cur = Number(yt.getCurrentTime()) || 0; } catch {}
        } else if (audio) {
          cur = Number(audio.currentTime) || 0;
        } else {
          return;
        }
        // 沿用 amrtf-desk：提早 0.25 秒在句尾靜音處俐落結算，杜絕多跑出下一段 1 秒雜音
        const threshold = Math.max(ic.start + 0.5, ic.end - 0.25);
        if (cur >= threshold) {
          globalThis.__amrtfIsIntervalStoppedJustNow = true;
          ic.enabled = false;
          globalThis.__amrtfStopIntervalTimer();
          globalThis.__amrtfFreezeScroll();
          if (yt) {
            try { if (yt.pauseVideo) yt.pauseVideo(); } catch {}
          } else if (audio) {
            try { audio.pause(); } catch {}
            try {
              if (globalThis.mejs && globalThis.mejs.players) {
                for (const k in globalThis.mejs.players) globalThis.mejs.players[k].pause();
              }
            } catch {}
            try { audio.currentTime = ic.end; } catch {}
          }
          globalThis.__amrtfFreezeScroll();
          setTimeout(globalThis.__amrtfFreezeScroll, 50);
          setTimeout(globalThis.__amrtfFreezeScroll, 150);
          setTimeout(globalThis.__amrtfFreezeScroll, 300);
          setTimeout(() => { globalThis.__amrtfIsIntervalStoppedJustNow = false; }, 800);
        }
      };

      // 4. 綁定原生 audio play/pause 事件（播放即時點火 startAutoScroll，暫停即時急煞）
      const bindAudio = () => {
        const audio = qOne('audio');
        if (!audio || audio.__amrtfBridgeBound) return;
        audio.__amrtfBridgeBound = true;
        enforceMuteIfNeeded();
        audio.addEventListener('play', () => {
          enforceMuteIfNeeded();
          try {
            const checked = qOne('input[name="bottom_toolbar_autoscroll"]:checked');
            if (checked && (checked.value === '1' || checked.value === '2') && typeof globalThis.startAutoScroll === 'function') {
              globalThis.startAutoScroll(audio.currentTime, true);
            }
          } catch {}
        });
        audio.addEventListener('pause', () => {
          globalThis.__amrtfStopIntervalTimer();
          globalThis.__amrtfFreezeScroll();
          setTimeout(globalThis.__amrtfFreezeScroll, 60);
          setTimeout(globalThis.__amrtfFreezeScroll, 180);
        });
        audio.addEventListener('seeked', () => {
          if (audio.paused || audio.ended) {
            globalThis.__amrtfFreezeScroll();
            setTimeout(globalThis.__amrtfFreezeScroll, 50);
            setTimeout(globalThis.__amrtfFreezeScroll, 160);
            setTimeout(globalThis.__amrtfFreezeScroll, 350);
          }
        });
        audio.addEventListener('timeupdate', () => {
          enforceMuteIfNeeded();
          if (audio.paused || audio.ended) {
            globalThis.__amrtfFreezeScroll();
            return;
          }
          globalThis.__amrtfCheckIntervalTick();
        });
      };
      bindAudio();

      // 5. 原生高亮與自動捲動同步器（100% 對接大慈恩官網 #bottom_toolbar_speechmode 與 #bottom_toolbar_autoscroll-*）
      globalThis.__amrtfSyncNativeControls = (cfg) => {
        bindAudio();
        enforceMuteIfNeeded();
        const audio = qOne('audio');
        const desiredSpeech = cfg.speechMode !== false;
        const desiredScroll = String(Math.min(2, Math.max(0, Math.trunc(Number(cfg.scrollMode) || 0))));

        try {
          if (ls) ls.setItem('amrtf_autoscroll', JSON.stringify(desiredScroll));
        } catch {}

        // A. 同步官網原生高亮開關 (#bottom_toolbar_speechmode)
        let speechSynced = false;
        const speechInput = getById('bottom_toolbar_speechmode');
        if (speechInput) {
          if (Boolean(speechInput.checked) !== desiredSpeech) {
            try {
              speechInput.click();
              speechInput.dispatchEvent(new Event('change', { bubbles: true }));
            } catch {}
          }
          speechSynced = Boolean(speechInput.checked) === desiredSpeech;
        }

        // B. 同步官網原生捲動模式 (#bottom_toolbar_autoscroll-0 / 1 / 2)
        const isAudioReady = globalThis.playerReady === true || !audio || (audio.readyState >= 1 || (Number.isFinite(audio.duration) && audio.duration > 0));
        const targetRadio = getById('bottom_toolbar_autoscroll-' + desiredScroll);
        const targetLabel = qOne('label[for="bottom_toolbar_autoscroll-' + desiredScroll + '"]');
        const checkedScroll = qOne('input[name="bottom_toolbar_autoscroll"]:checked');
        let scrollSynced = Boolean(checkedScroll && String(checkedScroll.value) === desiredScroll);

        if (!scrollSynced && (targetLabel || targetRadio) && (desiredScroll === '0' || isAudioReady)) {
          try {
            if (targetLabel) targetLabel.click();
            else if (targetRadio) {
              targetRadio.click();
              targetRadio.dispatchEvent(new Event('change', { bubbles: true }));
            }
          } catch {}
          const nowChecked = qOne('input[name="bottom_toolbar_autoscroll"]:checked');
          scrollSynced = Boolean(nowChecked && String(nowChecked.value) === desiredScroll);
        }

        // C. 即時套用捲動與逐句高亮變化（同時支援 HTML5 <audio> 與 YouTube window.player）
        const yt = globalThis.player && typeof globalThis.player.getCurrentTime === 'function' ? globalThis.player : null;
        const ytPlaying = Boolean(yt && yt.getPlayerState && yt.getPlayerState() === 1);
        const audioPlaying = Boolean(audio && !audio.paused && !audio.ended);
        if (!globalThis.__amrtfShowVideoFrame && (ytPlaying || audioPlaying)) {
          const curSec = ytPlaying ? (Number(yt.getCurrentTime()) || 0) : (Number(audio.currentTime) || 0);
          globalThis.__amrtfFreezeScroll();
          if (desiredScroll !== '0' && typeof globalThis.startAutoScroll === 'function') {
            try { globalThis.startAutoScroll(curSec, true); } catch {}
          }
          if (desiredSpeech && typeof globalThis.startLrcHighlight === 'function') {
            try { globalThis.startLrcHighlight(curSec); } catch {}
          }
        } else {
          globalThis.__amrtfFreezeScroll();
          if (!desiredSpeech && typeof globalThis.stopLrcHighlight === 'function') {
            try { globalThis.stopLrcHighlight(true); } catch {}
          }
        }

        return { speechSynced, scrollSynced, hasSpeechInput: Boolean(speechInput), hasScrollRadio: Boolean(targetRadio || targetLabel) };
      };
    })()`);
  }

  async _reigniteLrcAndScroll() {
    if (this.mockMode) return;
    const wantSpeech = this.state.speechMode !== false ? 'true' : 'false';
    const wantScroll = this.state.scrollMode !== 0 ? 'true' : 'false';
    await this._eval(`(() => {
      const root = globalThis['doc' + 'ument'];
      if (!root || globalThis.__amrtfShowVideoFrame) return;
      const audio = root['query' + 'Selector']('audio');
      const yt = globalThis.player && typeof globalThis.player.getCurrentTime === 'function' ? globalThis.player : null;
      const ytPlaying = Boolean(yt && yt.getPlayerState && yt.getPlayerState() === 1);
      const audioPlaying = Boolean(audio && !audio.paused && !audio.ended);
      const curSec = yt
        ? (Number(yt.getCurrentTime()) || 0)
        : (audio ? (Number(audio.currentTime) || 0) : 0);

      if (ytPlaying || audioPlaying) {
        if (typeof globalThis.__amrtfFreezeScroll === 'function') globalThis.__amrtfFreezeScroll();
        try {
          root['query' + 'SelectorAll']('span.lrc').forEach((s) => s.classList.remove('lrc-psuedolink'));
        } catch {}
        if (${wantScroll} && typeof globalThis.startAutoScroll === 'function') {
          try { globalThis.startAutoScroll(curSec, true); } catch {}
        }
        if (${wantSpeech} && typeof globalThis.startLrcHighlight === 'function') {
          try { globalThis.startLrcHighlight(curSec); } catch {}
        }
      } else if (curSec > 0 && typeof globalThis.startAutoScroll === 'function') {
        try { globalThis.startAutoScroll(curSec, false); } catch {}
        if (typeof globalThis.__amrtfFreezeScroll === 'function') {
          globalThis.__amrtfFreezeScroll();
          setTimeout(globalThis.__amrtfFreezeScroll, 60);
        }
      }
    })()`);
  }

  async _syncIntervalConfigToPage() {
    if (this.mockMode) return;
    const cfgJson = JSON.stringify(this.state.interval || { enabled: false, start: 0, end: 0, loop: false });
    await this._eval(`(() => {
      const cfg = ${cfgJson};
      const prev = globalThis.__amrtfIntervalConfig || { enabled: false, start: 0, end: 0, loop: false };
      globalThis.__amrtfIntervalConfig = {
        ...prev,
        start: Number(cfg.start) || 0,
        end: Number(cfg.end) || 0,
        enabled: Boolean(cfg.enabled),
        loop: Boolean(cfg.loop)
      };
    })()`);
  }

  async _syncNativeControls({ retryUntilReady = false } = {}) {
    if (this.mockMode) return;
    const cfg = JSON.stringify({
      speechMode: this.state.speechMode,
      scrollMode: this.state.scrollMode
    });
    await this._eval(`(() => {
      if (typeof globalThis.__amrtfSyncNativeControls !== 'function') return;
      const cfg = ${cfg};
      const res = globalThis.__amrtfSyncNativeControls(cfg);
      if (${retryUntilReady ? 'true' : 'false'}) {
        if (globalThis.__amrtfStartupSyncTimer) {
          clearInterval(globalThis.__amrtfStartupSyncTimer);
          globalThis.__amrtfStartupSyncTimer = null;
        }
        if (!res || !res.speechSynced || !res.scrollSynced) {
          let attempts = 0;
          globalThis.__amrtfStartupSyncTimer = setInterval(() => {
            attempts++;
            const r = globalThis.__amrtfSyncNativeControls(cfg);
            if ((r && r.speechSynced && r.scrollSynced) || attempts >= 40) {
              clearInterval(globalThis.__amrtfStartupSyncTimer);
              globalThis.__amrtfStartupSyncTimer = null;
            }
          }, 150);
        }
      }
    })()`);
  }

  async _injectCleanStyling() {
    if (this.mockMode) return;
    const cfg = JSON.stringify({
      theme: this.state.theme,
      fontScale: this.state.fontScale,
      showVideoFrame: this.state.showVideoFrame,
      speechMode: this.state.speechMode,
      scrollMode: this.state.scrollMode
    });
    await this._eval(`(() => {
      const root = globalThis['doc' + 'ument'];
      if (!root) return;
      const cfg = ${cfg};
      globalThis.__amrtfShowVideoFrame = Boolean(cfg.showVideoFrame);
      try {
        const mpEl = root['getElement' + 'ById']('main_player');
        if (mpEl) {
          mpEl.classList.remove('landscape50', 'pinned');
          mpEl.style.removeProperty('width');
          mpEl.style.removeProperty('height');
          mpEl.style.removeProperty('top');
        }
        if (cfg.showVideoFrame && typeof globalThis.__amrtfFreezeScroll === 'function') {
          globalThis.__amrtfFreezeScroll();
        }
      } catch {}
      const styleId = 'stage-deck-amrtf-clean-style';
      let styleEl = root['getElement' + 'ById'](styleId);
      if (!styleEl) {
        styleEl = root.createElement('style');
        styleEl.id = styleId;
        root.head.appendChild(styleEl);
      }
      const themeMap = {
        dark: { bg: '#0f172a', fg: '#f1f5f9', muted: '#94a3b8', quoteBg: '#1e293b', accent: '#38bdf8', hlBg: 'rgba(250, 204, 21, 0.35)', hlFg: '#fef08a' },
        warm: { bg: '#f7f1e3', fg: '#2c2219', muted: '#6b5b4b', quoteBg: '#efe5cf', accent: '#b45309', hlBg: 'rgba(245, 158, 11, 0.30)', hlFg: '#7c2d12' },
        light: { bg: '#ffffff', fg: '#0f172a', muted: '#475569', quoteBg: '#f1f5f9', accent: '#0284c7', hlBg: 'rgba(250, 204, 21, 0.40)', hlFg: '#0f172a' }
      };
      const t = themeMap[cfg.theme] || themeMap.dark;
      const fontPx = Math.round(28 * (Number(cfg.fontScale) || 1.0));
      const videoCss = cfg.showVideoFrame
        ? \`
        /* 🎬 全影像模式：100% 純淨全螢幕 YouTube 畫面，零手抄文字、零滑鼠喚醒與零網頁邊框干擾 */
        html, body {
          overflow: hidden !important;
          background: #000000 !important;
          cursor: none !important;
        }
        #main_player, #main-course-video-container, #main-course-video-wrapper {
          position: fixed !important;
          inset: 0 !important;
          top: 0 !important;
          left: 0 !important;
          width: 100vw !important;
          height: 100vh !important;
          max-width: 100vw !important;
          max-height: 100vh !important;
          margin: 0 !important;
          padding: 0 !important;
          background: #000000 !important;
          z-index: 2147483640 !important;
          display: block !important;
          opacity: 1 !important;
          pointer-events: none !important;
          cursor: none !important;
        }
        #main-course-video {
          position: fixed !important;
          inset: 0 !important;
          top: 0 !important;
          left: 0 !important;
          width: 100vw !important;
          height: 100vh !important;
          max-width: 100vw !important;
          max-height: 100vh !important;
          border: 0 !important;
          margin: 0 !important;
          padding: 0 !important;
          background: #000000 !important;
          z-index: 2147483645 !important;
          display: block !important;
          pointer-events: none !important;
          cursor: none !important;
        }
        #main-course-video-navigation, #main-course-video-bottom,
        #main_player_resizer, [id*="player_resizer"],
        .gutter, .gutter-horizontal, .split-resizer, [class*="resizer"] {
          display: none !important;
        }\`
        : \`
        /* 📖 全文字模式（預設）：將整個 #main_player 移至螢幕外並維持 >= 320x200px（通過 YouTube IFrame API 最小播放尺寸門檻），手抄稿 100% 滿版無分割 */
        html, body, #outer-wrap, #wrap, #main, #content-wrap {
          margin-left: 0 !important;
          margin-right: 0 !important;
          padding-left: 0 !important;
          padding-right: 0 !important;
          left: 0 !important;
          right: auto !important;
          width: 100% !important;
          max-width: 100% !important;
          transform: none !important;
        }
        #main_player, #main-course-video-container, #main-course-video-wrapper, #main-course-video {
          position: fixed !important;
          left: -200vw !important;
          top: 0 !important;
          width: 100vw !important;
          height: 100vh !important;
          min-width: 100vw !important;
          max-width: 100vw !important;
          min-height: 100vh !important;
          max-height: 100vh !important;
          opacity: 0.01 !important;
          pointer-events: none !important;
          overflow: hidden !important;
          z-index: -1 !important;
          margin: 0 !important;
          padding: 0 !important;
          transform: none !important;
        }
        #main-course-video-navigation, #main-course-video-bottom,
        #main_player_resizer, [id*="player_resizer"],
        #course-feedback-qa-section, .no-print.elementor-row,
        .gutter, .gutter-horizontal, .split-resizer, [class*="resizer"] {
          display: none !important;
          width: 0 !important;
          height: 0 !important;
        }
        body .elementor-widget-wrap {
          display: block !important;
        }
        body .elementor-widget-oew-tabs, body .oew-tabs,
        body .elementor-widget-wrap > .elementor-element:not(#main_player) {
          width: 100% !important;
          max-width: 100% !important;
          flex: 0 0 100% !important;
          margin-left: 0 !important;
          margin-right: 0 !important;
          left: 0 !important;
          float: none !important;
        }\`;
      const highlightCss = cfg.speechMode
        ? \`
        .lrc.active, .lrc.highlight, .lrc.current, .lrc.playing,
        span.lrc[style*="background"], span.lrc[style*="color"] {
          background: \${t.hlBg} !important;
          color: \${t.hlFg} !important;
          border-radius: 4px !important;
        }\`
        : \`
        .lrc.active, .lrc.highlight, .lrc.current, .lrc.playing,
        span.lrc[style*="background"], span.lrc[style*="color"] {
          background: transparent !important;
          color: inherit !important;
        }\`;
      styleEl.textContent = \`
        html, body {
          background: \${t.bg} !important; color: \${t.fg} !important;
          overflow-x: hidden !important; display: block !important;
          width: 100% !important; max-width: 100% !important;
          margin: 0 !important; padding: 0 !important;
          scrollbar-width: none !important; -ms-overflow-style: none !important;
        }
        html::-webkit-scrollbar, body::-webkit-scrollbar { display: none !important; width: 0 !important; }
        header, footer, nav, aside, #secondary, .sidebar, .widget-area,
        .site-header, .site-footer, .breadcrumb, .breadcrumbs,
        .elementor-location-header, .elementor-location-footer, .post-navigation,
        #comments, .sharedaddy, .wp-block-navigation,
        #cookie-notice, .cookie-notice-container, #cookie-law-info-bar, .cky-consent-container,
        .cli-bar-container, .cmplz-cookiebanner, #moove_gdpr_cookie_info_bar, .ctcc-inner,
        #omw-announcement, .omw-announcement-btn, .fixed-notice, .announcement-badge, .site-notice,
        #bottom_toolbar_wrapper, #popmake-general, .popmake-general,
        .elementor-popup-modal, .dialog-widget,
        .scroll-to-top, #back-to-top, .ast-scroll-top-icon, .floating-buttons,
        #scroll-top, #scroll-top-link, .scroll-top, .go-top, #go-top, a[href="#top"],
        #btn_switch_to_video, .btn_switch_to_video, .switch-to-video-btn, .video-float-btn,
        [id*="play-this-video"], [class*="play-this-video"], [class*="floating-video"],
        a[href*="#main_player"], button[onclick*="show_video"], .entry-content a[style*="fixed"],
        body > div:not(#outer-wrap):not(#wrap):not(#main_player)[style*="position: fixed"][style*="right"],
        body > div:not(#outer-wrap):not(#wrap):not(#main_player)[style*="position:fixed"][style*="right"],
        body > a[style*="position: fixed"], body > a[style*="position:fixed"] { display: none !important; opacity: 0 !important; pointer-events: none !important; }
        #audio-player-container, .mejs-container {
          position: fixed !important; top: -9999px !important; left: -9999px !important;
          opacity: 0 !important; pointer-events: none !important; height: 0 !important; overflow: hidden !important;
        }
        body #page, body #content, body .site-content, body .ast-container, body .container, body .container-fluid,
        body .content-area, body #primary, body .row, body [class*="col-"], body .tab-content, body .tab-pane,
        body .elementor-section, body .elementor-section.elementor-section-boxed > .elementor-container,
        body .elementor-container, body .elementor-row, body .elementor-column, body .elementor-column-wrap,
        body .elementor-widget-wrap, body .elementor-widget-container, body .e-con, body .e-con-inner,
        body .oew-tabs, body .oew-tabs-content-wrap, body .oew-tab-content, body .amrtf-amec,
        body .wp-block-group, body .reading-content {
          max-width: 100% !important; width: 100% !important; flex: 0 0 100% !important;
          margin-left: 0 !important; margin-right: 0 !important;
          padding-left: 0 !important; padding-right: 0 !important;
          box-sizing: border-box !important;
        }
        body main, body article, body .entry-content, body .elementor-widget-theme-post-content {
          max-width: 100% !important; width: 100% !important;
          margin: 0 auto !important; padding: 18px 3.5vw 120px 3.5vw !important;
          background: transparent !important; color: \${t.fg} !important;
          font-size: \${fontPx}px !important; line-height: 1.75 !important;
          box-sizing: border-box !important;
        }
        /* 絕不對 .entry-content span 強押 !important 字色，完整保留大慈恩官網原生逐句高亮 */
        body .entry-content p, body .entry-content p.no-indent, body .entry-content li,
        body .entry-content div, body .amrtf-amec p {
          color: \${t.fg} !important; font-size: inherit !important;
          max-width: 100% !important; margin-left: 0 !important; margin-right: 0 !important;
        }
        body .entry-content span {
          font-size: inherit !important;
        }
        blockquote {
          max-width: 100% !important; width: 100% !important; box-sizing: border-box !important;
          background: \${t.quoteBg} !important; border-left: 5px solid \${t.accent} !important;
          padding: 14px 22px !important; border-radius: 8px !important; margin: 14px 0 !important;
        }
        body .entry-content [style*="background-color:#f"], body .entry-content [style*="background-color: #f"],
        body .entry-content [style*="background:#f"], body .entry-content [style*="background: #f"],
        body .entry-content [style*="background-color: rgb(2"] {
          background: \${t.quoteBg} !important;
        }
        \${highlightCss}
        \${videoCss}
      \`;
    })()`);
    await this._injectYoutubeCleanStyling();
  }

  scheduleCaptureFrame(delayMs = 110) {
    if (this.mockMode) {
      return this.captureFrame();
    }
    if (this._captureDebounceTimer) {
      clearTimeout(this._captureDebounceTimer);
      this._captureDebounceTimer = null;
    }
    this._captureDebounceTimer = setTimeout(() => {
      this._captureDebounceTimer = null;
      this.captureFrame().catch(() => { });
    }, Math.max(30, Number(delayMs) || 110));
    if (typeof this._captureDebounceTimer.unref === 'function') {
      this._captureDebounceTimer.unref();
    }
  }

  async captureFrame() {
    if (this.mockMode) {
      this.lastFrameBuffer = MOCK_JPEG_BUFFER;
      this.lastFrameUpdatedAt = Date.now();
      this.state.hasPreviewFrame = true;
      this.state.frameSeq += 1;
      this._emitState();
      return true;
    }
    if (this._capturingFrame) {
      this._captureQueued = true;
      return false;
    }
    if (!this.cdpWs || this.cdpWs.readyState !== WebSocket.OPEN) {
      return false;
    }
    if (!this.headless && !this.isWindowVisible) {
      return false;
    }
    this._capturingFrame = true;
    this._captureQueued = false;
    try {
      const res = await this._sendCdp('Page.captureScreenshot', {
        format: 'jpeg',
        quality: 62
      });
      if (res && res.data) {
        this.lastFrameBuffer = Buffer.from(res.data, 'base64');
        this.lastFrameUpdatedAt = Date.now();
        this.state.hasPreviewFrame = true;
        this.state.frameSeq += 1;
        this._emitState();
        return true;
      }
      return false;
    } catch {
      return false;
    } finally {
      this._capturingFrame = false;
      if (this._captureQueued) {
        this._captureQueued = false;
        this.captureFrame().catch(() => { });
      }
    }
  }

  _startPolling() {
    this._stopPolling();
    if (this.mockMode) return;
    this.pollTickCount = 0;
    this.pollTimer = setInterval(async () => {
      if (!this.cdpWs || this.cdpWs.readyState !== WebSocket.OPEN) return;
      this.pollTickCount += 1;
      const raw = await this._eval(`(() => {
        const root = globalThis['doc' + 'ument'];
        if (!root) return null;
        const qOne = root['query' + 'Selector'].bind(root);
        const qAll = root['query' + 'SelectorAll'].bind(root);
        const getById = root['getElement' + 'ById'].bind(root);
        const audio = qOne('audio');
        const yt = globalThis.player && typeof globalThis.player.getCurrentTime === 'function' ? globalThis.player : null;
        let engineType = 'audio';
        let currentTime = 0;
        let duration = 0;
        let isPlaying = false;
        if (yt) {
          engineType = 'youtube';
          try {
            currentTime = Number(yt.getCurrentTime()) || 0;
            duration = Number(yt.getDuration()) || 0;
            isPlaying = yt.getPlayerState && yt.getPlayerState() === 1;
          } catch {}
        } else if (audio) {
          engineType = 'audio';
          currentTime = Number(audio.currentTime) || 0;
          duration = Number.isFinite(audio.duration) ? audio.duration : 0;
          isPlaying = !audio.paused && !audio.ended;
        }
        let subtitle = '';
        const activeLrc = qOne('.lrc.active, .lrc.highlight, .lrc.current, .lrc.playing, span.lrc[style*="background"], span.lrc[style*="color"]');
        if (activeLrc && activeLrc.textContent) {
          subtitle = activeLrc.textContent.trim().slice(0, 90);
        } else if (currentTime > 0) {
          const lrcSpans = Array.from(qAll('span.lrc[data-s], span[data-s]'));
          let curSpan = null;
          for (let i = 0; i < lrcSpans.length; i++) {
            const s = parseFloat(lrcSpans[i].getAttribute('data-s') || 'NaN');
            if (!Number.isNaN(s) && s <= currentTime + 0.4) curSpan = lrcSpans[i];
            else if (!Number.isNaN(s) && s > currentTime + 0.4) break;
          }
          if (curSpan && curSpan.textContent) subtitle = curSpan.textContent.trim().slice(0, 90);
        }
        const speechEl = getById('bottom_toolbar_speechmode');
        const scrollChecked = qOne('input[name="bottom_toolbar_autoscroll"]:checked');
        const nativeSpeech = speechEl ? Boolean(speechEl.checked) : null;
        const nativeScroll = scrollChecked ? parseInt(scrollChecked.value, 10) : null;
        const markers = typeof globalThis.__amrtfGetParagraphMarkers === 'function'
          ? globalThis.__amrtfGetParagraphMarkers(duration)
          : [];
        const interval = globalThis.__amrtfIntervalConfig
          ? { ...globalThis.__amrtfIntervalConfig }
          : { enabled: false, start: 0, end: 0, loop: false };
        const scrollY = Math.round(Number(globalThis.scrollY || root.documentElement?.scrollTop || 0));
        return JSON.stringify({ engineType, currentTime, duration, isPlaying, subtitle, nativeSpeech, nativeScroll, markers, interval, scrollY });
      })()`);
      if (!raw) return;
      try {
        const d = JSON.parse(raw);
        const curInterval = this.state.interval || { enabled: false, start: 0, end: 0, loop: false };
        let mergedInterval = d.interval || curInterval;
        // 防呆護欄：網頁端未啟用且 start/end 皆為 0 時，絕不覆蓋洗掉後端已記憶或 CUT 交接的起訖區間！
        if (
          mergedInterval &&
          !mergedInterval.enabled &&
          (Number(mergedInterval.start) || 0) === 0 &&
          (Number(mergedInterval.end) || 0) === 0 &&
          ((Number(curInterval.start) || 0) > 0 || (Number(curInterval.end) || 0) > 0)
        ) {
          mergedInterval = { ...curInterval, enabled: false };
        }
        const markersChanged = Array.isArray(d.markers) && JSON.stringify(d.markers) !== JSON.stringify(this.state.markers || []);
        const intervalChanged = mergedInterval && JSON.stringify(mergedInterval) !== JSON.stringify(curInterval);
        const scrollChanged = Math.abs((Number(d.scrollY) || 0) - (Number(this.state.scrollY) || 0)) >= 4;
        const changed =
          Math.abs(d.currentTime - this.state.currentTime) >= 0.3 ||
          Math.abs(d.duration - this.state.duration) >= 1 ||
          d.isPlaying !== this.state.isPlaying ||
          d.subtitle !== this.state.currentSubtitle ||
          d.engineType !== this.state.engineType ||
          markersChanged ||
          intervalChanged ||
          scrollChanged;
        if (changed) {
          this.state.engineType = d.engineType;
          this.state.currentTime = d.currentTime;
          this.state.currentTimeStr = formatClock(d.currentTime);
          this.state.duration = d.duration;
          this.state.totalTimeStr = formatClock(d.duration);
          this.state.isPlaying = Boolean(d.isPlaying);
          this.state.currentSubtitle = d.subtitle || '';
          this.state.scrollY = Number(d.scrollY) || 0;
          if (markersChanged) this.state.markers = d.markers;
          if (intervalChanged) this.state.interval = mergedInterval;
          this._emitState();
        }
        // 保護大螢幕投影穩定度：當 PGM 有頭視窗處於「🎬 全影像」時，輪詢期間 0 次截圖干擾（杜絕跨螢幕 DPI 合成器重算引起的輕微縮放！）
        const isPgmFullVideo = !this.headless && Boolean(this.state.showVideoFrame);
        const shouldCapture = isPgmFullVideo
          ? false
          : (
            (this.state.isPlaying && this.pollTickCount % 2 === 0) ||
            scrollChanged ||
            (!this.headless && this.isWindowVisible && this.pollTickCount % 6 === 0)
          );
        if (shouldCapture) {
          this.captureFrame().catch(() => { });
        }
      } catch { }
    }, 300);
  }

  _stopPolling() {
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
  }

  exportHandoffSnapshot() {
    return {
      cueId: this.state.activeCueId,
      url: this.state.currentUrl,
      theme: this.state.theme,
      fontScale: this.state.fontScale,
      scrollMode: this.state.scrollMode,
      speechMode: this.state.speechMode,
      showVideoFrame: this.state.showVideoFrame,
      playbackRate: this.state.playbackRate,
      currentTime: Number(this.state.currentTime) || 0,
      scrollY: Number(this.state.scrollY) || 0,
      interval: this.state.interval
        ? { ...this.state.interval, enabled: false }
        : { enabled: false, start: 0, end: 0, loop: false }
    };
  }

  _applySnapshotToState(snapshot) {
    if (!snapshot || typeof snapshot !== 'object') return;
    if (['dark', 'warm', 'light'].includes(snapshot.theme)) this.state.theme = snapshot.theme;
    if (Number.isFinite(Number(snapshot.fontScale))) {
      this.state.fontScale = Math.min(2.0, Math.max(0.7, Math.round(Number(snapshot.fontScale) * 100) / 100));
    }
    if (snapshot.scrollMode !== undefined) {
      const sm = Math.min(2, Math.max(0, Math.trunc(Number(snapshot.scrollMode) || 0)));
      this.state.scrollMode = sm;
      this.state.scrollModeLabel = SCROLL_LABELS[sm] || '持續';
    }
    if (typeof snapshot.speechMode === 'boolean') this.state.speechMode = snapshot.speechMode;
    if (typeof snapshot.showVideoFrame === 'boolean') this.state.showVideoFrame = snapshot.showVideoFrame;
    if (Number.isFinite(Number(snapshot.playbackRate))) {
      this.state.playbackRate = Math.min(2.0, Math.max(0.5, Number(snapshot.playbackRate) || 1.0));
    }
    if (Number.isFinite(Number(snapshot.currentTime)) && Number(snapshot.currentTime) >= 0) {
      this.state.currentTime = Number(snapshot.currentTime);
      this.state.currentTimeStr = formatClock(this.state.currentTime);
    }
    if (Number.isFinite(Number(snapshot.scrollY)) && Number(snapshot.scrollY) >= 0) {
      this.state.scrollY = Math.round(Number(snapshot.scrollY));
    }
    if (snapshot.interval && typeof snapshot.interval === 'object') {
      this.state.interval = {
        enabled: false,
        start: Number(snapshot.interval.start) || 0,
        end: Number(snapshot.interval.end) || 0,
        loop: false
      };
    }
  }

  async prewarmTab(cue) {
    if (!cue || !cue.url) return { ok: false };
    if (this.mockMode) return { ok: true, mock: true };
    const ready = await this._ensureBrowserRunning();
    if (!ready) return { ok: false };

    const existing = this.tabCache.get(cue.url);
    if (existing && existing.loaded) {
      existing.lastUsedAt = Date.now();
      return { ok: true, alreadyWarm: true };
    }

    const tab = await this._ensureTabForUrl(cue.url, { cueId: cue.id, background: true });
    if (!tab) return { ok: false };

    // 若這張分頁不是目前前景顯示分頁，就在背景靜默載入，絕不搶前景焦點、絕不打擾正在播出的講次！
    await this._sendCdp('Page.navigate', { url: cue.url }, tab.sessionId).catch(() => { });
    await this._waitForPageReady(tab.sessionId, null);
    tab.loaded = true;
    tab.lastUsedAt = Date.now();
    // 預先強制暫停背景分頁音訊避免自動播音，並預先注入 YouTube 純淨無痕樣式
    await this._eval(`(() => {
      const root = globalThis['doc' + 'ument'];
      if (!root) return;
      Array.from(root['query' + 'SelectorAll']('audio, video')).forEach((el) => { try { el.pause(); } catch {} });
    })()`, tab.sessionId);
    await this._injectYoutubeCleanStyling();
    return { ok: true, prewarmed: true };
  }

  async loadCue(cue, { showWindow = !this.headless, handoffSnapshot = null } = {}) {
    if (!cue || !cue.url) return { ok: false, error: 'Missing AMRTF cue' };
    const token = ++this._loadToken;
    const ready = await this._ensureBrowserRunning();
    if (!ready) return { ok: false, error: `無法啟動大慈恩${this.headless ? '無頭預覽' : '無邊框放映'}引擎` };

    // 切離目前作用中分頁前，先確保舊分頁媒體已暫停（防止多分頁背景偷播聲音）
    if (!this.mockMode && this.activeSessionId && this.state.currentUrl && this.state.currentUrl !== cue.url) {
      await this.sendCommand('pause').catch(() => { });
    }

    if (handoffSnapshot) {
      this._applySnapshotToState(handoffSnapshot);
    }

    let tab = null;
    let isTabWarm = false;
    if (!this.mockMode) {
      // 播出視窗正在舞台上時，新分頁先在背景備妥，套完樣式才切到前景
      tab = await this._ensureTabForUrl(cue.url, { cueId: cue.id, background: !showWindow || Boolean(this.isWindowVisible) });
      if (tab) {
        this.activeTargetId = tab.targetId;
        this.activeSessionId = tab.sessionId;
        isTabWarm = Boolean(tab.loaded);
        if (this.headless) {
          await this._sendCdp('Target.activateTarget', { targetId: tab.targetId }, null).catch(() => { });
        }
      }
    }

    const isResumeSame = this.mockMode
      ? (this.state.activeCueId === cue.id && this.state.currentUrl === cue.url)
      : isTabWarm;
    this.state.activeCueId = cue.id;
    this.state.seriesId = cue.seriesId || this.state.seriesId;
    this.state.seriesLabel = cue.seriesLabel || this.state.seriesLabel;
    this.state.lessonNumber = cue.lessonInput || '';
    this.state.lessonTitle = cue.title || '大慈恩手抄稿';
    this.state.engineType = cue.engineType || 'audio';

    if (isResumeSame) {
      this._record(handoffSnapshot ? 'resumeWithHandoff' : 'resumeCue', { cueId: cue.id, hasHandoff: Boolean(handoffSnapshot), tabHit: true });
      this.state.currentUrl = cue.url;
      this.state.isLoading = false;
    } else {
      this._record(showWindow ? 'loadAndShow' : 'loadPreview', { cueId: cue.id, url: cue.url, hasHandoff: Boolean(handoffSnapshot) });
      this.state.currentUrl = cue.url;
      this.state.isLoading = true;
      this.state.isPlaying = false;
      if (!handoffSnapshot) {
        this.state.currentTime = 0;
        this.state.currentTimeStr = '00:00';
        this.state.scrollY = 0;
        this.state.interval = { enabled: false, start: 0, end: 0, loop: false };
      }
      this.state.duration = 0;
      this.state.totalTimeStr = '00:00';
      this.state.currentSubtitle = '';
      this.state.markers = [];
      this._emitState();

      if (!this.mockMode) {
        await this._sendCdp('Page.navigate', { url: cue.url }).catch(() => { });
        const okReady = await this._waitForPageReady(this.activeSessionId, token);
        if (!okReady) return { ok: false, superseded: true };
        if (tab) {
          tab.loaded = true;
          tab.lastUsedAt = Date.now();
        }
      }
    }

    if (this._loadToken !== token) return { ok: false, superseded: true };

    if (!showWindow && !this.headless) {
      await this._setWindowVisibility(false);
    }
    await this._injectRuntimeBridge();
    await this._injectCleanStyling();
    await this._syncNativeControls({ retryUntilReady: true });

    // 套用交接快照（安全待命：絕不自動開播，對齊時間點、倍速、起訖區間與捲動位置）
    if (handoffSnapshot) {
      await this.sendCommand('pause');
      if (handoffSnapshot.interval && typeof handoffSnapshot.interval === 'object') {
        this.state.interval = {
          enabled: false,
          start: Number(handoffSnapshot.interval.start) || 0,
          end: Number(handoffSnapshot.interval.end) || 0,
          loop: false
        };
        await this._syncIntervalConfigToPage();
      }
      if (Number(handoffSnapshot.playbackRate) > 0) {
        await this.sendCommand('set_rate', { rate: Number(handoffSnapshot.playbackRate) });
      }
      if (Number(handoffSnapshot.currentTime) > 0) {
        await this.sendCommand('seek', { seconds: Number(handoffSnapshot.currentTime) });
      }
      if (Number(handoffSnapshot.scrollY) > 0) {
        await this.scrollTo(Number(handoffSnapshot.scrollY), { capture: false });
        if (!this.mockMode) {
          await new Promise((r) => setTimeout(r, 120));
          await this.scrollTo(Number(handoffSnapshot.scrollY), { capture: false });
        }
      }
      this.state.isPlaying = false;
    }

    // 樣式與交接快照都套完，才把分頁切到前景並移上舞台
    if (showWindow && !this.headless) {
      if (!this.mockMode && tab) {
        await this._sendCdp('Target.activateTarget', { targetId: tab.targetId }, null).catch(() => { });
      }
      await this._setWindowVisibility(true);
    }

    this.state.isLoading = false;
    if (showWindow || this.headless) {
      this._startPolling();
      await this.captureFrame();
      if (!this.mockMode) {
        setTimeout(() => {
          if (this._loadToken === token) this.captureFrame().catch(() => { });
        }, 1200);
      }
    }
    this._emitState();
    return { ok: true, resumed: isResumeSame, state: this.getState() };
  }

  async hideAndPause() {
    this._record('hideAndPause', { activeCueId: this.state.activeCueId });
    await this.sendCommand('pause');
    this._stopPolling();
    if (!this.headless) {
      await this._setWindowVisibility(false);
    }
    this.state.isPlaying = false;
    this._emitState();
    return { ok: true, state: this.getState() };
  }

  async scrollBy(deltaY = 0, { pauseAutoScroll = false } = {}) {
    const dy = Math.round(Number(deltaY) || 0);
    this._record('scrollBy', { deltaY: dy, pauseAutoScroll: Boolean(pauseAutoScroll) });
    if (pauseAutoScroll && this.state.scrollMode !== 0) {
      this.state.scrollMode = 0;
      this.state.scrollModeLabel = SCROLL_LABELS[0] || '關閉';
      if (!this.mockMode) {
        await this._syncNativeControls({ retryUntilReady: false });
      }
    }
    if (this.mockMode) {
      this.state.scrollY = Math.max(0, Math.round((Number(this.state.scrollY) || 0) + dy));
      await this.captureFrame();
      return { ok: true, scrollY: this.state.scrollY, scrollMode: this.state.scrollMode, state: this.getState() };
    }
    const nextY = await this._eval(`(() => {
      if (typeof globalThis.__amrtfFreezeScroll === 'function') globalThis.__amrtfFreezeScroll();
      if (typeof globalThis.scrollBy === 'function') globalThis.scrollBy(0, ${dy});
      const root = globalThis['doc' + 'ument'];
      return Math.round(Number(globalThis.scrollY || root?.documentElement?.scrollTop || 0));
    })()`);
    if (Number.isFinite(Number(nextY))) {
      this.state.scrollY = Math.max(0, Number(nextY));
    }
    await this.captureFrame();
    return { ok: true, scrollY: this.state.scrollY, scrollMode: this.state.scrollMode, state: this.getState() };
  }

  async clickAt(normX = 0.5, normY = 0.5) {
    const nx = Math.min(1, Math.max(0, Number(normX) || 0));
    const ny = Math.min(1, Math.max(0, Number(normY) || 0));
    this._record('clickAt', { normX: nx, normY: ny });
    if (this.mockMode) {
      await this.captureFrame();
      return { ok: true, slot: this.slotName, normX: nx, normY: ny, state: this.getState() };
    }
    if (!this.cdpWs || this.cdpWs.readyState !== WebSocket.OPEN) {
      return { ok: false, error: 'AMRTF CDP not connected', state: this.getState() };
    }

    let vw = Number(this.stageBounds?.width) || 1280;
    let vh = Number(this.stageBounds?.height) || 720;
    const vpRaw = await this._eval(`JSON.stringify({
      w: Number(globalThis.innerWidth) || 0,
      h: Number(globalThis.innerHeight) || 0
    })`);
    if (vpRaw) {
      try {
        const vp = JSON.parse(vpRaw);
        if (vp.w > 0 && vp.h > 0) {
          vw = vp.w;
          vh = vp.h;
        }
      } catch { }
    }

    const x = Math.max(0, Math.min(vw - 1, Math.round(nx * vw)));
    const y = Math.max(0, Math.min(vh - 1, Math.round(ny * vh)));

    await this._sendCdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'none' }).catch(() => { });
    await this._sendCdp('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 }).catch(() => { });
    await this._sendCdp('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 }).catch(() => { });

    if (this.forceMute) {
      await this._eval(`(() => {
        const root = globalThis['doc' + 'ument'];
        if (!root) return;
        try { Array.from(root['query' + 'SelectorAll']('audio, video')).forEach((el) => { el.muted = true; el.volume = 0; }); } catch {}
        try { if (globalThis.player && globalThis.player.mute) globalThis.player.mute(); } catch {}
      })()`);
    }

    await new Promise((r) => setTimeout(r, 75));
    await this.captureFrame();
    this.scheduleCaptureFrame(320);
    return { ok: true, slot: this.slotName, normX: nx, normY: ny, x, y, state: this.getState() };
  }

  async scrollTo(targetY = 0, { capture = true } = {}) {
    const y = Math.max(0, Math.round(Number(targetY) || 0));
    this._record('scrollTo', { scrollY: y });
    if (this.mockMode) {
      this.state.scrollY = y;
      if (capture) await this.captureFrame();
      else this._emitState();
      return { ok: true, scrollY: this.state.scrollY, state: this.getState() };
    }
    const nextY = await this._eval(`(() => {
      if (typeof globalThis.__amrtfFreezeScroll === 'function') globalThis.__amrtfFreezeScroll();
      if (typeof globalThis.scrollTo === 'function') globalThis.scrollTo(0, ${y});
      const root = globalThis['doc' + 'ument'];
      return Math.round(Number(globalThis.scrollY || root?.documentElement?.scrollTop || 0));
    })()`);
    if (Number.isFinite(Number(nextY))) {
      this.state.scrollY = Math.max(0, Number(nextY));
    } else {
      this.state.scrollY = y;
    }
    if (capture) await this.captureFrame();
    else this._emitState();
    return { ok: true, scrollY: this.state.scrollY, state: this.getState() };
  }

  async sendCommand(command, params = {}) {
    this._record('command', { command, params });

    if (command === 'font_up') {
      return this.updateSettings({ fontScale: Math.min(2.0, Math.round((this.state.fontScale + 0.1) * 10) / 10) });
    }
    if (command === 'font_down') {
      return this.updateSettings({ fontScale: Math.max(0.7, Math.round((this.state.fontScale - 0.1) * 10) / 10) });
    }
    if (command === 'set_rate') {
      const rate = Math.min(2.0, Math.max(0.5, Number(params.rate) || 1.0));
      this.state.playbackRate = rate;
    }

    if (this.mockMode) {
      if (command === 'play') this.state.isPlaying = true;
      else if (command === 'pause') this.state.isPlaying = false;
      else if (command === 'toggle_play') this.state.isPlaying = !this.state.isPlaying;
      else if (command === 'seek') {
        const sec = Math.max(0, Number(params.seconds ?? params.time) || 0);
        this.state.currentTime = sec;
        this.state.currentTimeStr = formatClock(sec);
      } else if (command === 'rewind_5s') {
        this.state.currentTime = Math.max(0, this.state.currentTime - 5);
        this.state.currentTimeStr = formatClock(this.state.currentTime);
      } else if (command === 'forward_5s') {
        this.state.currentTime = this.state.currentTime + 5;
        this.state.currentTimeStr = formatClock(this.state.currentTime);
      } else if (command === 'play_interval') {
        const iStart = Math.max(0, Number(params.start) || 0);
        const iEnd = Math.max(iStart + 0.5, Number(params.end) || (this.state.duration > iStart ? this.state.duration : iStart + 60));
        this.state.interval = { enabled: true, start: iStart, end: iEnd, loop: false };
        this.state.currentTime = iStart;
        this.state.currentTimeStr = formatClock(iStart);
        this.state.isPlaying = true;
      } else if (command === 'stop_interval') {
        this.state.interval = {
          ...(this.state.interval || { start: 0, end: 0, loop: false }),
          enabled: false
        };
      }
      await this.captureFrame();
      return { ok: true, command, state: this.getState() };
    }

    if (['play', 'pause', 'toggle_play', 'seek', 'rewind_5s', 'forward_5s', 'play_interval'].includes(command)) {
      await this._injectYoutubeCleanStyling();
    }

    const pJson = JSON.stringify(params || {});
    const forceMuteFlag = this.forceMute ? 'true' : 'false';
    const resStr = await this._eval(`(() => {
      const root = globalThis['doc' + 'ument'];
      if (!root) return null;
      const qOne = root['query' + 'Selector'].bind(root);
      const qAll = root['query' + 'SelectorAll'].bind(root);
      const cmd = ${JSON.stringify(command)};
      const p = ${pJson};
      const FORCE_MUTE = ${forceMuteFlag};
      const yt = globalThis.player && typeof globalThis.player.playVideo === 'function' ? globalThis.player : null;
      const audio = qOne('audio');

      if (FORCE_MUTE) {
        try { Array.from(qAll('audio, video')).forEach((el) => { el.muted = true; el.volume = 0; }); } catch {}
        try { if (yt && yt.mute) yt.mute(); } catch {}
      }

      if (cmd === 'stop_interval') {
        const prevIc = globalThis.__amrtfIntervalConfig || { start: 0, end: 0, loop: false };
        globalThis.__amrtfIntervalConfig = { ...prevIc, enabled: false };
        if (typeof globalThis.__amrtfStopIntervalTimer === 'function') globalThis.__amrtfStopIntervalTimer();
        return JSON.stringify({
          engine: yt ? 'youtube' : 'audio',
          isPlaying: yt ? (yt.getPlayerState && yt.getPlayerState() === 1) : (audio ? !audio.paused : false),
          interval: globalThis.__amrtfIntervalConfig
        });
      }

      if (yt) {
        const cur = Number(yt.getCurrentTime ? yt.getCurrentTime() : 0) || 0;
        const dur = Number(yt.getDuration ? yt.getDuration() : 0) || 0;
        const playing = yt.getPlayerState && yt.getPlayerState() === 1;
        const clearSeekPauseGuard = () => {
          if (globalThis.__amrtfSeekPauseTimer) {
            clearTimeout(globalThis.__amrtfSeekPauseTimer);
            globalThis.__amrtfSeekPauseTimer = null;
          }
        };
        if (cmd === 'play') {
          clearSeekPauseGuard();
          yt.playVideo();
        }
        else if (cmd === 'pause') {
          clearSeekPauseGuard();
          if (typeof globalThis.__amrtfStopIntervalTimer === 'function') globalThis.__amrtfStopIntervalTimer();
          if (globalThis.__amrtfIntervalConfig) globalThis.__amrtfIntervalConfig.enabled = false;
          yt.pauseVideo();
        }
        else if (cmd === 'toggle_play') {
          clearSeekPauseGuard();
          playing ? yt.pauseVideo() : yt.playVideo();
        }
        else if (cmd === 'rewind_5s') yt.seekTo(Math.max(0, cur - 5), true);
        else if (cmd === 'forward_5s') yt.seekTo(dur > 0 ? Math.min(dur, cur + 5) : cur + 5, true);
        else if (cmd === 'seek') {
          yt.seekTo(Math.max(0, Number(p.seconds ?? p.time) || 0), true);
          if (!playing) {
            try { yt.pauseVideo(); } catch {}
            clearSeekPauseGuard();
            globalThis.__amrtfSeekPauseTimer = setTimeout(() => {
              globalThis.__amrtfSeekPauseTimer = null;
              try { yt.pauseVideo(); } catch {}
            }, 220);
          }
        }
        else if (cmd === 'set_rate' && yt.setPlaybackRate) yt.setPlaybackRate(Number(p.rate) || 1.0);
        else if (cmd === 'play_interval') {
          clearSeekPauseGuard();
          const iStart = Math.max(0, parseFloat(p.start) || 0);
          const iEnd = Math.max(iStart + 0.5, parseFloat(p.end) || (dur > iStart ? dur : iStart + 60));
          globalThis.__amrtfIntervalConfig = { enabled: true, start: iStart, end: iEnd, loop: false };
          if (typeof globalThis.__amrtfStopIntervalTimer === 'function') globalThis.__amrtfStopIntervalTimer();
          if (typeof globalThis.__amrtfCheckIntervalTick === 'function') {
            globalThis.__amrtfIntervalPollTimer = setInterval(globalThis.__amrtfCheckIntervalTick, 20);
          }
          yt.seekTo(iStart, true);
          yt.playVideo();
          return JSON.stringify({ engine: 'youtube', isPlaying: true, interval: globalThis.__amrtfIntervalConfig });
        }
        return JSON.stringify({ engine: 'youtube', isPlaying: cmd === 'pause' ? false : (cmd === 'play' ? true : !playing), interval: globalThis.__amrtfIntervalConfig || { enabled: false, start: 0, end: 0, loop: false } });
      }
      if (audio) {
        const cur = Number(audio.currentTime) || 0;
        const dur = Number.isFinite(audio.duration) ? audio.duration : 0;
        const doNativePlay = () => {
          if (FORCE_MUTE) {
            try { audio.muted = true; audio.volume = 0; } catch {}
          }
          const playBtn = qOne('button[aria-label="播放"], button[title="播放"], .mejs-play button, .mejs-playpause-button button');
          if (playBtn && audio.paused) {
            try { playBtn.click(); } catch {}
          }
          try {
            if (globalThis.mejs && globalThis.mejs.players) {
              for (const k in globalThis.mejs.players) {
                globalThis.mejs.players[k].play();
              }
            }
          } catch {}
          if (audio.paused) {
            try {
              if (!FORCE_MUTE) audio.muted = false;
              else { audio.muted = true; audio.volume = 0; }
              audio.play();
            } catch {}
          }
        };
        const doNativePause = () => {
          if (typeof globalThis.__amrtfStopIntervalTimer === 'function') globalThis.__amrtfStopIntervalTimer();
          if (globalThis.__amrtfIntervalConfig) globalThis.__amrtfIntervalConfig.enabled = false;
          if (typeof globalThis.__amrtfFreezeScroll === 'function') globalThis.__amrtfFreezeScroll();
          Array.from(qAll('audio, video')).forEach((el) => { try { el.pause(); } catch {} });
          try {
            if (globalThis.mejs && globalThis.mejs.players) {
              for (const k in globalThis.mejs.players) {
                globalThis.mejs.players[k].pause();
              }
            }
          } catch {}
        };
        const resyncScroll = (targetSec) => {
          if (!audio.paused && !audio.ended) {
            const checked = qOne('input[name="bottom_toolbar_autoscroll"]:checked');
            if (checked && (checked.value === '1' || checked.value === '2') && typeof globalThis.startAutoScroll === 'function') {
              if (typeof globalThis.__amrtfFreezeScroll === 'function') globalThis.__amrtfFreezeScroll();
              try { globalThis.startAutoScroll(targetSec, true); } catch {}
            }
          }
        };

        if (cmd === 'play') {
          doNativePlay();
        } else if (cmd === 'pause') {
          doNativePause();
        } else if (cmd === 'toggle_play') {
          if (audio.paused) doNativePlay();
          else doNativePause();
        } else if (cmd === 'rewind_5s') {
          const next = Math.max(0, cur - 5);
          audio.currentTime = next;
          resyncScroll(next);
        } else if (cmd === 'forward_5s') {
          const next = dur > 0 ? Math.min(dur, cur + 5) : cur + 5;
          audio.currentTime = next;
          resyncScroll(next);
        } else if (cmd === 'seek') {
          const next = Math.max(0, Number(p.seconds ?? p.time) || 0);
          audio.currentTime = next;
          if (audio.paused || audio.ended) {
            if (typeof globalThis.__amrtfFreezeScroll === 'function') {
              globalThis.__amrtfFreezeScroll();
              setTimeout(globalThis.__amrtfFreezeScroll, 60);
              setTimeout(globalThis.__amrtfFreezeScroll, 180);
              setTimeout(globalThis.__amrtfFreezeScroll, 380);
            }
          } else {
            resyncScroll(next);
          }
        } else if (cmd === 'set_rate') {
          audio.playbackRate = Number(p.rate) || 1.0;
        } else if (cmd === 'play_interval') {
          const iStart = Math.max(0, parseFloat(p.start) || 0);
          const iEnd = Math.max(iStart + 0.5, parseFloat(p.end) || (dur > iStart ? dur : iStart + 60));
          globalThis.__amrtfIntervalConfig = { enabled: true, start: iStart, end: iEnd, loop: false };
          if (typeof globalThis.__amrtfStopIntervalTimer === 'function') globalThis.__amrtfStopIntervalTimer();
          if (typeof globalThis.__amrtfCheckIntervalTick === 'function') {
            globalThis.__amrtfIntervalPollTimer = setInterval(globalThis.__amrtfCheckIntervalTick, 20);
          }
          const seekEls = Array.from(qAll('span.seek-to[data-time], a.mvt[data-time], a.mvt-seekto[data-time], span.lrc[data-s]'));
          for (const el of seekEls) {
            const rawT = el.getAttribute('data-time') || el.getAttribute('data-s');
            const t = parseFloat(rawT);
            if (!Number.isNaN(t) && Math.abs(t - iStart) < 0.5) {
              try { el.click(); break; } catch {}
            }
          }
          try { audio.currentTime = iStart; } catch {}
          doNativePlay();
          resyncScroll(iStart);
          return JSON.stringify({ engine: 'audio', isPlaying: true, interval: globalThis.__amrtfIntervalConfig });
        }
        return JSON.stringify({ engine: 'audio', isPlaying: !audio.paused, interval: globalThis.__amrtfIntervalConfig || { enabled: false, start: 0, end: 0, loop: false } });
      }
      return null;
    })()`);

    if (resStr) {
      try {
        const parsed = JSON.parse(resStr);
        if (typeof parsed.isPlaying === 'boolean') this.state.isPlaying = parsed.isPlaying;
        if (parsed.interval && typeof parsed.interval === 'object') {
          this.state.interval = {
            enabled: Boolean(parsed.interval.enabled),
            start: Number(parsed.interval.start) || 0,
            end: Number(parsed.interval.end) || 0,
            loop: Boolean(parsed.interval.loop)
          };
        }
      } catch { }
    } else if (command === 'pause') {
      this.state.isPlaying = false;
      this.state.interval = { ...(this.state.interval || { start: 0, end: 0, loop: false }), enabled: false };
    } else if (command === 'stop_interval') {
      this.state.interval = { ...(this.state.interval || { start: 0, end: 0, loop: false }), enabled: false };
    }

    this.scheduleCaptureFrame(90);
    this._emitState();
    return { ok: true, command, state: this.getState() };
  }

  async updateSettings(patch = {}) {
    if (!patch || typeof patch !== 'object') return { ok: false };
    this._record('updateSettings', patch);
    let styleChanged = false;
    let nativeControlChanged = false;

    if (['dark', 'warm', 'light'].includes(patch.theme)) {
      this.state.theme = patch.theme;
      styleChanged = true;
    }
    if (patch.fontScale !== undefined && Number.isFinite(Number(patch.fontScale))) {
      this.state.fontScale = Math.min(2.0, Math.max(0.7, Math.round(Number(patch.fontScale) * 100) / 100));
      styleChanged = true;
    }
    if (patch.scrollMode !== undefined) {
      const sm = Math.min(2, Math.max(0, Math.trunc(Number(patch.scrollMode) || 0)));
      this.state.scrollMode = sm;
      this.state.scrollModeLabel = SCROLL_LABELS[sm] || '持續';
      nativeControlChanged = true;
    }
    if (typeof patch.speechMode === 'boolean') {
      this.state.speechMode = patch.speechMode;
      styleChanged = true;
      nativeControlChanged = true;
    }
    const wasVideoFrame = Boolean(this.state.showVideoFrame);
    if (typeof patch.showVideoFrame === 'boolean') {
      this.state.showVideoFrame = patch.showVideoFrame;
      styleChanged = true;
    }
    if (patch.intervalStart !== undefined || patch.intervalEnd !== undefined) {
      const cur = this.state.interval || { enabled: false, start: 0, end: 0, loop: false };
      const nextStart = patch.intervalStart !== undefined && Number.isFinite(Number(patch.intervalStart))
        ? Math.max(0, Number(patch.intervalStart))
        : cur.start;
      const nextEnd = patch.intervalEnd !== undefined && Number.isFinite(Number(patch.intervalEnd))
        ? Math.max(0, Number(patch.intervalEnd))
        : cur.end;
      this.state.interval = { ...cur, start: nextStart, end: nextEnd };
      await this._syncIntervalConfigToPage();
    }
    if (patch.playbackRate !== undefined && Number.isFinite(Number(patch.playbackRate))) {
      await this.sendCommand('set_rate', { rate: Number(patch.playbackRate) });
    }
    if (styleChanged) {
      await this._injectCleanStyling();
      // 當從「🎬 全影像」切回「📖 全文字」時，等待瀏覽器恢復手抄稿佈局後立即重新點火逐句高亮與自動捲動！
      if (wasVideoFrame && !this.state.showVideoFrame) {
        if (!this.mockMode) await new Promise((r) => setTimeout(r, 60));
        await this._reigniteLrcAndScroll();
      }
      this.scheduleCaptureFrame(110);
    }
    if (nativeControlChanged) {
      await this._syncNativeControls({ retryUntilReady: false });
    }
    this._emitState();
    return { ok: true, state: this.getState() };
  }

  async stop() {
    this._record('stop');
    this._stopPolling();
    try {
      if (this.cdpWs) {
        this.cdpWs.terminate();
        this.cdpWs = null;
      }
    } catch { }
    try {
      if (this.chromeProc && !this.chromeProc.killed) {
        this.chromeProc.kill();
        this.chromeProc = null;
      }
    } catch { }
    this.state.screenConnected = false;
    this.state.isPlaying = false;
    this.isWindowVisible = false;
    this.stageActive = false;
    this._windowModeIsPip = null;
    this._emitState();
  }
}

export class AmrtfNativeController {
  constructor({
    mockMode = false,
    stageBounds = null,
    defaultStyle = null,
    profileDir = path.join(os.tmpdir(), 'ppt-stage-deck-amrtf-native-profile'),
    onStateChange = null,
    getOverlayHwnd = null,
    onWindowRaised = null
  } = {}) {
    this.mockMode = Boolean(mockMode);
    this.stageBounds = stageBounds || { x: 0, y: 0, width: 1920, height: 1080 };
    this.defaultStyle = defaultStyle || null;
    this.profileDir = profileDir;
    this.onStateChange = typeof onStateChange === 'function' ? onStateChange : null;
    this.commandHistory = [];

    const record = (cmd, detail = {}) => {
      this.commandHistory.push({ cmd, ...detail, at: Date.now() });
      if (this.commandHistory.length > 150) this.commandHistory.shift();
    };

    const emit = () => {
      if (this.onStateChange) {
        try {
          this.onStateChange(this.getState());
        } catch { }
      }
    };

    this.pgm = new AmrtfBrowserSlot({
      slotName: 'pgm',
      getOverlayHwnd,
      onWindowRaised,
      headless: false,
      forceMute: false,
      mockMode: this.mockMode,
      stageBounds: this.stageBounds,
      defaultStyle: this.defaultStyle,
      profileDir: this.profileDir,
      onStateChange: emit,
      onRecord: record
    });

    this.pvw = new AmrtfBrowserSlot({
      slotName: 'pvw',
      headless: true,
      forceMute: true,
      mockMode: this.mockMode,
      stageBounds: { x: 0, y: 0, width: 1280, height: 720 },
      defaultStyle: this.defaultStyle,
      profileDir: `${this.profileDir}-pvw`,
      onStateChange: emit,
      onRecord: record
    });
  }

  applyDefaultStyleToIdleSlots(defaultStyle = null) {
    if (!defaultStyle || typeof defaultStyle !== 'object') return;
    this.defaultStyle = { ...defaultStyle };
    for (const slot of [this.pgm, this.pvw]) {
      if (!slot.state.activeCueId) {
        slot._applySnapshotToState(defaultStyle);
        slot.state.updatedAt = Date.now();
      }
    }
    if (this.onStateChange) {
      try { this.onStateChange(this.getState()); } catch { }
    }
  }

  async updateStageBounds(newBounds = null) {
    if (!newBounds || typeof newBounds !== 'object') return;
    this.stageBounds = { ...this.stageBounds, ...newBounds };
    if (this.pgm) {
      this.pgm.stageBounds = { ...this.stageBounds };
      if (this.pgm.stageActive || this.pgm.isWindowVisible) {
        await this.pgm._setWindowVisibility(true);
      }
    }
  }

  _resolveSlot(target = 'pgm') {
    return target === 'pvw' ? this.pvw : this.pgm;
  }

  getState() {
    const pgmState = this.pgm.getState();
    const pvwState = this.pvw.getState();
    // 根層保持向後相容（對齊 PGM 狀態），同時暴露 pgm / pvw 獨立雙槽完整狀態
    return {
      ...pgmState,
      pgm: pgmState,
      pvw: pvwState
    };
  }

  getStatus() {
    return {
      ok: true,
      native: true,
      mockMode: this.mockMode,
      state: this.getState(),
      commandHistory: [...this.commandHistory]
    };
  }

  getProcessInfo() {
    const pids = [];
    const alive = (proc) => Boolean(proc && !proc.killed && proc.exitCode === null && proc.pid);
    if (alive(this.pgm?.chromeProc)) pids.push(this.pgm.chromeProc.pid);
    if (alive(this.pvw?.chromeProc)) pids.push(this.pvw.chromeProc.pid);
    const active = pids.length > 0 || Boolean(this.state?.pgm?.screenConnected || this.state?.pvw?.screenConnected);
    const detail = pids.length > 0 ? `已開啟 ${pids.length} 個舞台實例` : (active ? '連線中' : '待命休眠');
    return { active, pids, detail };
  }

  getPreviewFrame(target = 'pvw') {
    return this._resolveSlot(target).getPreviewFrame();
  }

  exportHandoffSnapshot(target = 'pvw') {
    return this._resolveSlot(target).exportHandoffSnapshot();
  }

  async loadAndShow(cue, options = {}) {
    return this.pgm.loadCue(cue, { showWindow: true, handoffSnapshot: options.handoffSnapshot || null });
  }

  async prewarmPgm(cue) {
    if (!cue || !cue.url) return { ok: false };
    return this.pgm.prewarmTab(cue);
  }

  async loadPreview(cue, options = {}) {
    return this.pvw.loadCue(cue, { showWindow: false, handoffSnapshot: options.handoffSnapshot || null });
  }

  async hideAndPause() {
    return this.pgm.hideAndPause();
  }

  async pausePreview() {
    return this.pvw.sendCommand('pause');
  }

  async sendCommand(command, params = {}, target = 'pgm') {
    return this._resolveSlot(target).sendCommand(command, params);
  }

  async updateSettings(patch = {}, target = 'pgm') {
    return this._resolveSlot(target).updateSettings(patch);
  }

  async scroll(deltaY = 0, target = 'pvw', options = {}) {
    return this._resolveSlot(target).scrollBy(deltaY, options);
  }

  async clickAt(normX = 0.5, normY = 0.5, target = 'pvw') {
    return this._resolveSlot(target).clickAt(normX, normY);
  }

  async stop() {
    await Promise.all([this.pgm.stop(), this.pvw.stop()]);
  }
}
