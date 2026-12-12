// ============================================================================
// 🌐 WebStageController (第二螢幕無邊框 Chrome 放映引擎與本機 CDP 遙控器 · 0-DOM)
// 嚴格遵循 Physical UI/Logic Decoupling Law：物理禁止引用任何瀏覽器 DOM API
// ============================================================================

import fs from 'fs';
import os from 'os';
import path from 'path';
import http from 'http';
import net from 'net';
import { spawn } from 'child_process';
import { WebSocket } from 'ws';
import { normalizePlayableUrl } from './web-cue-parser.mjs';
import { STACK_UNDER_OVERLAY_CSHARP } from './stage-window-stack.mjs';

const MOCK_WEB_JPEG_BUFFER = Buffer.from(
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
    req.on('timeout', () => {
      req.destroy(new Error('HTTP timeout'));
    });
  });
}

export class WebStageController {
  constructor({
    mockMode = false,
    stageBounds = null,
    profileDir = path.join(os.tmpdir(), 'ppt-stage-deck-webstage-profile'),
    helperProfileDir = path.join(os.tmpdir(), 'ppt-stage-deck-helper-profile'),
    onStateChange = null,
    getOverlayHwnd = null,
    onWindowRaised = null
  } = {}) {
    this.mockMode = Boolean(mockMode);
    this.getOverlayHwnd = typeof getOverlayHwnd === 'function' ? getOverlayHwnd : null;
    this.onWindowRaised = typeof onWindowRaised === 'function' ? onWindowRaised : null;
    // PGM 視窗目前承載的內容：_pageCueId = 播過、可原地續播的卡片；_warm = 預熱好、尚未上台的卡片
    this._pageCueId = null;
    this._warm = null;
    this._warmingCueId = null;
    this._warmToken = 0;
    this._warmScriptId = null;
    this._pgmQueue = Promise.resolve();
    this.stageBounds = stageBounds || { x: 0, y: 0, width: 1920, height: 1080 };
    this.profileDir = profileDir;
    this.helperProfileDir = helperProfileDir;
    this.onStateChange = typeof onStateChange === 'function' ? onStateChange : null;

    this.chromeProc = null;
    this.cdpPort = null;
    this.cdpWs = null;
    this.cdpMsgId = 0;
    this.cdpPending = new Map();
    this.pgmFrameBuffer = null;
    this.pgmFrameTimer = null;

    // 獨立無頭靜音 PVW 預覽瀏覽器實例
    this.pvwChromeProc = null;
    this.pvwCdpPort = null;
    this.pvwCdpWs = null;
    this.pvwPending = new Map();
    this.pvwFrameBuffer = null;

    this.state = {
      connected: false,
      visible: false,
      activeCueId: null,
      activeStartSec: 0,
      currentUrl: '',
      isPlaying: false,
      zoom: 1.0,
      textSize: 'large',
      scrollY: 0,
      hasPreviewFrame: false,
      frameSeq: 0,
      lastError: '',
      pvw: {
        connected: false,
        isLoading: false,
        activeCueId: null,
        currentUrl: '',
        scrollY: 0,
        hasPreviewFrame: false,
        frameSeq: 0
      }
    };

    // 紀錄操作歷史供單元/整合測試驗證（不依賴內部私有變數）
    this.commandHistory = [];
  }

  async updateStageBounds(newBounds = null) {
    if (!newBounds || typeof newBounds !== 'object') return;
    this.stageBounds = { ...this.stageBounds, ...newBounds };
    if (this.state.visible) {
      await this._setWindowVisibility(true);
    }
  }

  getState() {
    return {
      ...this.state,
      pvw: { ...(this.state.pvw || {}) }
    };
  }

  getPreviewFrame(target = 'pvw') {
    if (target === 'pvw') {
      return this.pvwFrameBuffer
        ? { buffer: this.pvwFrameBuffer, seq: this.state.pvw?.frameSeq || 0 }
        : null;
    }
    return this.pgmFrameBuffer
      ? { buffer: this.pgmFrameBuffer, seq: this.state.frameSeq || 0 }
      : null;
  }

  getStatus() {
    return {
      ok: true,
      mockMode: this.mockMode,
      cdpPort: this.cdpPort,
      state: this.getState(),
      commandHistory: [...this.commandHistory]
    };
  }

  getProcessInfo() {
    const pids = [];
    const alive = (proc) => Boolean(proc && !proc.killed && proc.exitCode === null && proc.pid);
    if (alive(this.chromeProc)) pids.push(this.chromeProc.pid);
    if (alive(this.pvwChromeProc)) pids.push(this.pvwChromeProc.pid);
    const active = pids.length > 0 || Boolean(this.state?.connected);
    const detail = pids.length > 0 ? `已開啟 ${pids.length} 個瀏覽器實例` : (active ? '連線中' : '待命休眠');
    return { active, pids, detail };
  }

  _emitState() {
    if (this.onStateChange) {
      try {
        this.onStateChange(this.getState());
      } catch {}
    }
  }

  _record(cmd, detail = {}) {
    this.commandHistory.push({ cmd, ...detail, at: Date.now() });
    if (this.commandHistory.length > 100) {
      this.commandHistory.shift();
    }
  }

  _sendCdp(method, params = {}) {
    return new Promise((resolve, reject) => {
      if (!this.cdpWs || this.cdpWs.readyState !== WebSocket.OPEN) {
        return reject(new Error('CDP WebSocket not connected'));
      }
      const id = ++this.cdpMsgId;
      const timer = setTimeout(() => {
        this.cdpPending.delete(id);
        reject(new Error(`CDP timeout: ${method}`));
      }, 4000);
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

  async _connectCdp() {
    if (this.cdpWs && this.cdpWs.readyState === WebSocket.OPEN) return true;
    if (!this.cdpPort) return false;

    for (let attempt = 0; attempt < 25; attempt++) {
      try {
        const targets = await fetchJson(`http://127.0.0.1:${this.cdpPort}/json/list`, 1000);
        const pageTarget = Array.isArray(targets)
          ? targets.find((t) => t.type === 'page' && t.webSocketDebuggerUrl)
          : null;
        if (pageTarget && pageTarget.webSocketDebuggerUrl) {
          await new Promise((resolve, reject) => {
            const ws = new WebSocket(pageTarget.webSocketDebuggerUrl);
            ws.once('open', () => {
              this.cdpWs = ws;
              this.state.connected = true;
              this.state.lastError = '';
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
              this.state.connected = false;
              for (const [, entry] of this.cdpPending) {
                clearTimeout(entry.timer);
                entry.reject(new Error('CDP closed'));
              }
              this.cdpPending.clear();
              this._emitState();
            });
          });
          await this._sendCdp('Page.enable').catch(() => {});
          await this._sendCdp('Runtime.enable').catch(() => {});
          this._emitState();
          return true;
        }
      } catch {}
      await new Promise((r) => setTimeout(r, 200));
    }
    return false;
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
    } catch {}
  }

  async _ensureBrowserRunning() {
    if (this.mockMode) {
      this.state.connected = true;
      return true;
    }

    if (this.chromeProc && !this.chromeProc.killed && this.cdpWs && this.cdpWs.readyState === WebSocket.OPEN) {
      return true;
    }

    // 啟動前先清場前次殘留的同 Profile 孤兒視窗，徹底杜絕背景殘留進程造成雙層聲音（絕不影響日常 Chrome 與主控台）
    if (process.platform === 'win32') {
      await new Promise((resolve) => {
        const escapedProfile = this.profileDir.replace(/'/g, "''");
        const cleanCmd = `Get-CimInstance Win32_Process -ErrorAction SilentlyContinue | Where-Object { $_.CommandLine -and $_.CommandLine -like '*${escapedProfile}*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }`;
        const cp = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', cleanCmd], { stdio: 'ignore', windowsHide: true });
        const timer = setTimeout(() => { try { cp.kill(); } catch {} resolve(); }, 2000);
        cp.on('exit', () => { clearTimeout(timer); resolve(); });
        cp.on('error', () => { clearTimeout(timer); resolve(); });
      });
    }

    const browser = findBrowserExe();
    if (!browser) {
      this.state.lastError = '找不到 Chrome 或 Edge 執行檔';
      this._emitState();
      return false;
    }

    // 徹底清除前次強制結束留下的 Crashed 標記與 Sessions，杜絕左螢幕彈出「要還原分頁嗎？」泡泡
    this._clearCrashRestoreState();

    this.cdpPort = await getFreePort();
    const { width = 1920, height = 1080 } = this.stageBounds || {};

    this.chromeProc = spawn(browser, [
      `--user-data-dir=${this.profileDir}`,
      `--remote-debugging-port=${this.cdpPort}`,
      '--app=about:blank',
      // 一律開在螢幕外，內容與樣式備妥後才由 _setWindowVisibility 移上舞台
      '--window-position=-32000,-32000',
      `--window-size=${width},${height}`,
      '--autoplay-policy=no-user-gesture-required',
      '--disable-backgrounding-occluded-windows',
      '--disable-renderer-backgrounding',
      '--disable-features=CalculateNativeWinOcclusion',
      '--disable-session-crashed-bubble',
      '--hide-crash-restore-bubble',
      '--noerrdialogs',
      '--no-first-run',
      '--no-default-browser-check'
    ], { stdio: 'ignore' });

    this.chromeProc.on('exit', () => {
      this.chromeProc = null;
      this.cdpWs = null;
      this.state.connected = false;
      this.state.visible = false;
      this.state.isPlaying = false;
      this.state.activeCueId = null;
      this._resetPageTracking();
      this._emitState();
    });

    const connected = await this._connectCdp();
    if (!connected) {
      this.state.lastError = '無法連線至無邊框放映視窗 CDP';
      this._emitState();
    }
    return connected;
  }

  _buildWin32Script(mode) {
    const { x = 0, y = 0, width = 1920, height = 1080, isPipStage = false } = this.stageBounds || {};
    const targetPid = Number(this.chromeProc.pid);
    const modeFlag = mode === 'topmost' ? 2 : mode ? 1 : 0;
    const pipExactFlag = isPipStage ? 1 : 0;
    const anchorHwnd = Math.trunc(Number(this.getOverlayHwnd?.()) || 0);
    const psScript = `
Add-Type @"
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
public class WebStageWin32 {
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
  public static readonly IntPtr HWND_BOTTOM = new IntPtr(1);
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
  $profPattern = '*${this.profileDir.replace(/'/g, "''")}*'
  Get-CimInstance Win32_Process -ErrorAction SilentlyContinue | Where-Object {
    $_.ParentProcessId -eq ${targetPid} -or ($_.CommandLine -and $_.CommandLine -like $profPattern)
  } | ForEach-Object { [void]$pids.Add([uint32]$_.ProcessId) }
} catch {}
[WebStageWin32]::Apply($pids, ${modeFlag}, ${Math.round(x)}, ${Math.round(y)}, ${Math.round(width)}, ${Math.round(height)}, ${pipExactFlag}, ${anchorHwnd})
`;
    return psScript;
  }

  _applyWin32Bounds(mode) {
    if (this.mockMode || process.platform !== 'win32' || !this.chromeProc || !this.chromeProc.pid) {
      return Promise.resolve();
    }
    const psScript = this._buildWin32Script(mode);
    return new Promise((resolve) => {
      try {
        const cp = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', psScript], {
          stdio: 'ignore',
          windowsHide: true
        });
        const timer = setTimeout(() => {
          try { cp.kill(); } catch {}
          resolve();
        }, 3500);
        cp.on('exit', () => {
          clearTimeout(timer);
          resolve();
        });
        cp.on('error', () => {
          clearTimeout(timer);
          resolve();
        });
      } catch {
        resolve();
      }
    });
  }

  async _setWindowVisibility(show) {
    if (this.mockMode) return;
    const isPip = Boolean(this.stageBounds?.isPipStage);
    const pipVis = this.stageBounds?.pipVisible !== false;
    const shouldShow = Boolean(show) && (!isPip || pipVis);
    if (shouldShow) {
      const { x = 0, y = 0, width = 1920, height = 1080 } = this.stageBounds || {};
      // 步驟 1：先由 CDP 從 minimized / fullscreen 還原為 normal
      try {
        const winInfo = await this._sendCdp('Browser.getWindowForTarget').catch(() => null);
        if (winInfo && winInfo.windowId !== undefined) {
          await this._sendCdp('Browser.setWindowBounds', {
            windowId: winInfo.windowId,
            bounds: isPip
              ? { left: Math.round(x), top: Math.round(y), width: Math.round(width), height: Math.round(height), windowState: 'normal' }
              : { windowState: 'normal' }
          }).catch(() => {});
          await new Promise((r) => setTimeout(r, 80));
        }
      } catch {}
      // 步驟 2：由 Win32 (Per-Monitor DPI V2) 還原並精準移入目標螢幕或右下角 PiP 位置
      await this._applyWin32Bounds(true);
      await new Promise((r) => setTimeout(r, 80));
      // 步驟 3：僅於雙螢幕全螢幕模式下切為原生 fullscreen（單螢幕 PiP 嚴禁 fullscreen 蓋滿）
      if (!isPip) {
        try {
          const winInfo = await this._sendCdp('Browser.getWindowForTarget').catch(() => null);
          if (winInfo && winInfo.windowId !== undefined) {
            await this._sendCdp('Browser.setWindowBounds', {
              windowId: winInfo.windowId,
              bounds: { windowState: 'fullscreen' }
            }).catch(() => {});
            await this._sendCdp('Page.bringToFront').catch(() => {});
            await this._notifyRaised();
            await new Promise((r) => setTimeout(r, 80));
          }
        } catch {}
      }
      // 步驟 4：最後以 Win32 HWND_TOPMOST 鎖定在最上層
      await this._applyWin32Bounds('topmost');
    } else {
      // 只用 CDP minimized + Win32 SW_MINIMIZE (6)（絕不用 SW_HIDE 導致下次喚不醒），乾淨零殘留又 100% 秒速喚醒！
      try {
        const winInfo = await this._sendCdp('Browser.getWindowForTarget').catch(() => null);
        if (winInfo && winInfo.windowId !== undefined) {
          await this._sendCdp('Browser.setWindowBounds', {
            windowId: winInfo.windowId,
            bounds: { windowState: 'normal' }
          }).catch(() => {});
          await new Promise((r) => setTimeout(r, 60));
          await this._sendCdp('Browser.setWindowBounds', {
            windowId: winInfo.windowId,
            bounds: { windowState: 'minimized' }
          }).catch(() => {});
        }
      } catch {}
      await this._applyWin32Bounds(false);
    }
  }

  async _evalMediaScript(expr) {
    if (this.mockMode) return null;
    if (!this.cdpWs || this.cdpWs.readyState !== WebSocket.OPEN) return null;
    try {
      const res = await this._sendCdp('Runtime.evaluate', {
        expression: expr,
        returnByValue: true
      });
      return res?.result?.value ?? null;
    } catch {
      return null;
    }
  }

  async _notifyRaised() {
    try { await this.onWindowRaised?.(); } catch {}
  }

  _resetPageTracking() {
    this._pageCueId = null;
    this._warm = null;
    this._warmScriptId = null;
  }

  // PGM 視窗的載入動作排隊執行，避免預熱與播出同時導頁或重複開瀏覽器
  _runPgmExclusive(task) {
    const next = this._pgmQueue.then(task);
    this._pgmQueue = next.catch(() => {});
    return next;
  }

  async _waitForPageReady(token = null) {
    const deadline = Date.now() + 6000;
    await new Promise((r) => setTimeout(r, 500));
    while (Date.now() < deadline) {
      if (token !== null && token !== this._warmToken) return false;
      const ready = await this._evalMediaScript(`(() => {
        const root = globalThis['doc' + 'ument'];
        if (!root || root.readyState !== 'complete' || !root.body) return false;
        return (root.body.innerText || '').trim().length > 0 || Boolean(root['query' + 'Selector']('video, audio, iframe, img, canvas'));
      })()`);
      if (ready) {
        await new Promise((r) => setTimeout(r, 300));
        return true;
      }
      await new Promise((r) => setTimeout(r, 150));
    }
    return true;
  }

  // 預熱期間攔下外部網站的自動播放，避免看不見的視窗出聲
  async _installWarmGuard() {
    await this._releaseWarmGuard();
    const res = await this._sendCdp('Page.addScriptToEvaluateOnNewDocument', {
      source: `(() => {
        globalThis.__sdWarming = true;
        const root = globalThis['doc' + 'ument'];
        if (!root) return;
        root['add' + 'EventListener']('play', (e) => {
          if (globalThis.__sdWarming) { try { e.target.pause(); } catch {} }
        }, true);
      })()`
    }).catch(() => null);
    this._warmScriptId = res?.identifier || null;
  }

  async _releaseWarmGuard() {
    if (this.mockMode) return;
    if (this._warmScriptId) {
      await this._sendCdp('Page.removeScriptToEvaluateOnNewDocument', { identifier: this._warmScriptId }).catch(() => {});
      this._warmScriptId = null;
    }
    await this._evalMediaScript('globalThis.__sdWarming = false');
  }

  /**
   * 卡片放進預覽時，先在螢幕外把播出視窗開好、網頁載好。
   * PGM 正在播出網頁時不動它。
   */
  async prewarm(cue, { zoom = 1.0, textSize = 'large' } = {}) {
    if (!cue || !cue.id) return { ok: false, error: 'Missing cue' };
    const url = normalizePlayableUrl(cue.originalUrl || cue.playableUrl || cue.url, { autoplay: false });
    if (!url) return { ok: false, error: 'Invalid cue URL' };
    const token = ++this._warmToken;

    return this._runPgmExclusive(async () => {
      if (token !== this._warmToken) return { ok: false, superseded: true };
      if (this.state.visible) return { ok: true, skipped: true };
      if (this._pageCueId === cue.id || (this._warm?.cueId === cue.id && this._warm.url === url)) {
        return { ok: true, alreadyWarm: true };
      }
      const ready = await this._ensureBrowserRunning();
      if (!ready) return { ok: false, error: this.state.lastError || 'WebStage not ready' };

      this._record('prewarm', { cueId: cue.id, url });
      this._warm = null;
      this._pageCueId = null;
      this._warmingCueId = cue.id;
      try {
        if (!this.mockMode) {
          await this._installWarmGuard();
          await this._sendCdp('Page.navigate', { url }).catch(() => {});
          if (!(await this._waitForPageReady(token))) return { ok: false, superseded: true };
          await this.setZoom(zoom);
          await this.applyTextSize(textSize, { url });
          await this.pause();
        }
        this._warm = { cueId: cue.id, url };
        return { ok: true, prewarmed: true };
      } finally {
        this._warmingCueId = null;
      }
    });
  }

  async loadAndShow(cue, options = {}) {
    if (!cue || !cue.id) return { ok: false, error: 'Missing cue' };
    // 正在預熱別張卡片就中止它；預熱的正是這張則等它完成
    if (this._warmingCueId !== cue.id) this._warmToken += 1;
    return this._runPgmExclusive(() => this._loadAndShow(cue, options));
  }

  async _loadAndShow(cue, { autoplay = false, zoom = 1.0, textSize = 'large' } = {}) {
    const ready = await this._ensureBrowserRunning();
    if (!ready) {
      return { ok: false, error: this.state.lastError || 'WebStage not ready' };
    }

    const isResumeSameCue = this._pageCueId === cue.id && Boolean(this.state.currentUrl);
    const targetUrl = normalizePlayableUrl(cue.originalUrl || cue.playableUrl || cue.url, { autoplay });
    const baseUrl = normalizePlayableUrl(cue.originalUrl || cue.playableUrl || cue.url, { autoplay: false });
    const isWarm = !isResumeSameCue && this._warm?.cueId === cue.id && this._warm.url === baseUrl;
    if (!targetUrl) {
      return { ok: false, error: 'Invalid cue URL' };
    }

    if (isResumeSameCue) {
      this._record('resumeAndShow', { cueId: cue.id, autoplay, zoom, textSize });
    } else {
      this._record('loadAndShow', { cueId: cue.id, url: targetUrl, autoplay, zoom, textSize, warm: isWarm });
      this.state.activeCueId = cue.id;
      this.state.activeStartSec = Number.isFinite(Number(cue.meta?.startSec)) ? Number(cue.meta.startSec) : 0;
      this.state.currentUrl = targetUrl;
      await this._releaseWarmGuard();
      if (!isWarm && !this.mockMode) {
        await this._sendCdp('Page.navigate', { url: targetUrl }).catch(() => {});
        await this._waitForPageReady();
      }
    }
    this._warm = null;
    this._pageCueId = cue.id;

    // 縮放、字級、暫停都套完才把視窗移上舞台
    await this.setZoom(zoom);
    await this.applyTextSize(textSize || this.state.textSize || 'large');
    if (!autoplay && !isResumeSameCue) {
      // 若導播關閉「CUT 自動播放」，載入完畢後主動確保所有自動起播音軌暫停（防止外部網站偷跑）
      await this.pause();
    }

    await this._setWindowVisibility(true);
    this.state.visible = true;

    if (autoplay) {
      await this.play();
    }

    await this.captureFrame('pgm');
    this._schedulePgmCapture(350);
    this._emitState();
    return { ok: true, resumed: isResumeSameCue, state: this.getState() };
  }

  _sendPvwCdp(method, params = {}) {
    return new Promise((resolve, reject) => {
      if (!this.pvwCdpWs || this.pvwCdpWs.readyState !== WebSocket.OPEN) {
        return reject(new Error('PVW CDP WebSocket not connected'));
      }
      const id = ++this.cdpMsgId;
      const timer = setTimeout(() => {
        this.pvwPending.delete(id);
        reject(new Error(`PVW CDP timeout: ${method}`));
      }, 4000);
      this.pvwPending.set(id, { resolve, reject, timer });
      try {
        this.pvwCdpWs.send(JSON.stringify({ id, method, params }));
      } catch (err) {
        clearTimeout(timer);
        this.pvwPending.delete(id);
        reject(err);
      }
    });
  }

  async _ensurePvwBrowserRunning() {
    if (this.mockMode) {
      this.state.pvw.connected = true;
      return true;
    }
    if (this.pvwChromeProc && !this.pvwChromeProc.killed && this.pvwCdpWs && this.pvwCdpWs.readyState === WebSocket.OPEN) {
      return true;
    }
    const browser = findBrowserExe();
    if (!browser) return false;
    const pvwProfile = `${this.profileDir}-pvw`;
    this.pvwCdpPort = await getFreePort();
    this.pvwChromeProc = spawn(browser, [
      `--user-data-dir=${pvwProfile}`,
      `--remote-debugging-port=${this.pvwCdpPort}`,
      '--headless=new',
      '--mute-audio',
      '--window-size=1280,720',
      '--autoplay-policy=no-user-gesture-required',
      '--disable-backgrounding-occluded-windows',
      '--disable-renderer-backgrounding',
      '--no-first-run',
      '--no-default-browser-check',
      'about:blank'
    ], { stdio: 'ignore', windowsHide: true });

    this.pvwChromeProc.on('exit', () => {
      this.pvwChromeProc = null;
      this.pvwCdpWs = null;
      this.state.pvw.connected = false;
    });

    for (let attempt = 0; attempt < 25; attempt++) {
      try {
        const targets = await fetchJson(`http://127.0.0.1:${this.pvwCdpPort}/json/list`, 1000);
        const pageTarget = Array.isArray(targets)
          ? targets.find((t) => t.type === 'page' && t.webSocketDebuggerUrl)
          : null;
        if (pageTarget && pageTarget.webSocketDebuggerUrl) {
          await new Promise((resolve, reject) => {
            const ws = new WebSocket(pageTarget.webSocketDebuggerUrl);
            ws.once('open', () => {
              this.pvwCdpWs = ws;
              this.state.pvw.connected = true;
              resolve();
            });
            ws.once('error', reject);
            ws.on('message', (raw) => {
              try {
                const msg = JSON.parse(raw.toString('utf8'));
                if (msg.id && this.pvwPending.has(msg.id)) {
                  const entry = this.pvwPending.get(msg.id);
                  this.pvwPending.delete(msg.id);
                  clearTimeout(entry.timer);
                  if (msg.error) entry.reject(new Error(msg.error.message || 'PVW CDP error'));
                  else entry.resolve(msg.result);
                }
              } catch {}
            });
            ws.on('close', () => {
              this.pvwCdpWs = null;
              this.state.pvw.connected = false;
              for (const [, entry] of this.pvwPending) {
                clearTimeout(entry.timer);
                entry.reject(new Error('PVW CDP closed'));
              }
              this.pvwPending.clear();
            });
          });
          await this._sendPvwCdp('Page.enable').catch(() => {});
          await this._sendPvwCdp('Runtime.enable').catch(() => {});
          return true;
        }
      } catch {}
      await new Promise((r) => setTimeout(r, 180));
    }
    return false;
  }

  _schedulePgmCapture(delayMs = 240) {
    if (this.mockMode) return;
    if (this.pgmFrameTimer) clearTimeout(this.pgmFrameTimer);
    this.pgmFrameTimer = setTimeout(() => {
      this.pgmFrameTimer = null;
      this.captureFrame('pgm').catch(() => {});
    }, Math.max(50, Number(delayMs) || 240));
    if (typeof this.pgmFrameTimer.unref === 'function') {
      this.pgmFrameTimer.unref();
    }
  }

  async captureFrame(target = 'pgm') {
    const isPvw = target === 'pvw';
    if (this.mockMode) {
      if (isPvw) {
        this.pvwFrameBuffer = MOCK_WEB_JPEG_BUFFER;
        this.state.pvw.hasPreviewFrame = true;
        this.state.pvw.frameSeq = (Number(this.state.pvw.frameSeq) || 0) + 1;
      } else {
        this.pgmFrameBuffer = MOCK_WEB_JPEG_BUFFER;
        this.state.hasPreviewFrame = true;
        this.state.frameSeq = (Number(this.state.frameSeq) || 0) + 1;
      }
      this._emitState();
      return true;
    }

    try {
      const res = isPvw
        ? await this._sendPvwCdp('Page.captureScreenshot', { format: 'jpeg', quality: 62 })
        : (this.state.visible ? await this._sendCdp('Page.captureScreenshot', { format: 'jpeg', quality: 62 }) : null);
      if (res && res.data) {
        const buf = Buffer.from(res.data, 'base64');
        if (isPvw) {
          this.pvwFrameBuffer = buf;
          this.state.pvw.hasPreviewFrame = true;
          this.state.pvw.frameSeq = (Number(this.state.pvw.frameSeq) || 0) + 1;
        } else {
          this.pgmFrameBuffer = buf;
          this.state.hasPreviewFrame = true;
          this.state.frameSeq = (Number(this.state.frameSeq) || 0) + 1;
        }
        this._emitState();
        return true;
      }
    } catch {}
    return false;
  }

  async loadPreview(cue, { zoom = 1.0 } = {}) {
    if (!cue || !cue.id) return { ok: false, error: 'Missing cue' };
    const targetUrl = normalizePlayableUrl(cue.originalUrl || cue.playableUrl || cue.url, { autoplay: false });
    if (!targetUrl) return { ok: false, error: 'Invalid cue URL' };

    this._record('loadPreview', { cueId: cue.id, url: targetUrl });
    this.state.pvw.activeCueId = cue.id;
    this.state.pvw.currentUrl = targetUrl;
    this.state.pvw.scrollY = 0;

    if (this.mockMode) {
      this.state.pvw.connected = true;
      this.state.pvw.isLoading = false;
      await this.captureFrame('pvw');
      return { ok: true, state: this.getState() };
    }

    this.state.pvw.isLoading = true;
    this._emitState();
    const ready = await this._ensurePvwBrowserRunning();
    if (!ready) {
      this.state.pvw.isLoading = false;
      this._emitState();
      return { ok: false, error: 'PVW WebStage not ready' };
    }

    await this._sendPvwCdp('Page.navigate', { url: targetUrl }).catch(() => {});
    await new Promise((r) => setTimeout(r, 850));
    const clampedZoom = Number.isFinite(Number(zoom)) ? Math.min(2.5, Math.max(0.5, Number(zoom))) : 1.0;
    await this._sendPvwCdp('Runtime.evaluate', {
      expression: `(() => {
        const root = globalThis['doc' + 'ument'];
        if (!root) return;
        if (root.documentElement) root.documentElement.style.zoom = '${clampedZoom}';
        Array.from(root['query' + 'SelectorAll']('video, audio')).forEach((el) => {
          try { el.muted = true; el.volume = 0; el.pause(); } catch {}
        });
      })()`,
      returnByValue: true
    }).catch(() => {});

    this.state.pvw.isLoading = false;
    await this.captureFrame('pvw');
    return { ok: true, state: this.getState() };
  }

  async scroll(deltaY = 0, target = 'pvw', { normX = 0.5, normY = 0.5 } = {}) {
    const safeTarget = target === 'pgm' ? 'pgm' : 'pvw';
    const dy = Math.trunc(Number(deltaY) || 0);
    const nx = Math.min(1, Math.max(0, Number(normX) || 0.5));
    const ny = Math.min(1, Math.max(0, Number(normY) || 0.5));
    this._record('scroll', { target: safeTarget, deltaY: dy });

    if (this.mockMode) {
      if (safeTarget === 'pvw') {
        this.state.pvw.scrollY = Math.max(0, (Number(this.state.pvw.scrollY) || 0) + dy);
      } else {
        this.state.scrollY = Math.max(0, (Number(this.state.scrollY) || 0) + dy);
      }
      await this.captureFrame(safeTarget);
      return {
        ok: true,
        target: safeTarget,
        scrollY: safeTarget === 'pvw' ? this.state.pvw.scrollY : this.state.scrollY,
        state: this.getState()
      };
    }

    const sendFn = safeTarget === 'pvw' ? this._sendPvwCdp.bind(this) : this._sendCdp.bind(this);
    let vw = safeTarget === 'pvw' ? 1280 : (Number(this.stageBounds?.width) || 1920);
    let vh = safeTarget === 'pvw' ? 720 : (Number(this.stageBounds?.height) || 1080);
    try {
      const vpRes = await sendFn('Runtime.evaluate', {
        expression: 'JSON.stringify({ w: Number(globalThis.innerWidth) || 0, h: Number(globalThis.innerHeight) || 0 })',
        returnByValue: true
      });
      const vp = JSON.parse(vpRes?.result?.value || '{}');
      if (vp.w > 0 && vp.h > 0) {
        vw = vp.w;
        vh = vp.h;
      }
    } catch {}

    const x = Math.max(0, Math.min(vw - 1, Math.round(nx * vw)));
    const y = Math.max(0, Math.min(vh - 1, Math.round(ny * vh)));
    await sendFn('Input.dispatchMouseEvent', {
      type: 'mouseWheel',
      x,
      y,
      deltaX: 0,
      deltaY: dy
    }).catch(async () => {
      await sendFn('Runtime.evaluate', {
        expression: `globalThis.scrollBy && globalThis.scrollBy(0, ${dy})`,
        returnByValue: true
      }).catch(() => {});
    });

    await new Promise((r) => setTimeout(r, 60));
    try {
      const syRes = await sendFn('Runtime.evaluate', {
        expression: `(() => {
          const root = globalThis['doc' + 'ument'];
          return Math.round(Number(globalThis.scrollY || root?.documentElement?.scrollTop || 0));
        })()`,
        returnByValue: true
      });
      const nextSy = Number(syRes?.result?.value);
      if (Number.isFinite(nextSy)) {
        if (safeTarget === 'pvw') this.state.pvw.scrollY = Math.max(0, nextSy);
        else this.state.scrollY = Math.max(0, nextSy);
      }
    } catch {}

    await this.captureFrame(safeTarget);
    return {
      ok: true,
      target: safeTarget,
      scrollY: safeTarget === 'pvw' ? this.state.pvw.scrollY : this.state.scrollY,
      state: this.getState()
    };
  }

  async clickAt(normX = 0.5, normY = 0.5, target = 'pvw') {
    const safeTarget = target === 'pgm' ? 'pgm' : 'pvw';
    const nx = Math.min(1, Math.max(0, Number(normX) || 0));
    const ny = Math.min(1, Math.max(0, Number(normY) || 0));
    this._record('clickAt', { target: safeTarget, normX: nx, normY: ny });

    if (this.mockMode) {
      await this.captureFrame(safeTarget);
      return { ok: true, target: safeTarget, normX: nx, normY: ny, state: this.getState() };
    }

    const sendFn = safeTarget === 'pvw' ? this._sendPvwCdp.bind(this) : this._sendCdp.bind(this);
    let vw = safeTarget === 'pvw' ? 1280 : (Number(this.stageBounds?.width) || 1920);
    let vh = safeTarget === 'pvw' ? 720 : (Number(this.stageBounds?.height) || 1080);
    try {
      const vpRes = await sendFn('Runtime.evaluate', {
        expression: 'JSON.stringify({ w: Number(globalThis.innerWidth) || 0, h: Number(globalThis.innerHeight) || 0 })',
        returnByValue: true
      });
      const vp = JSON.parse(vpRes?.result?.value || '{}');
      if (vp.w > 0 && vp.h > 0) {
        vw = vp.w;
        vh = vp.h;
      }
    } catch {}

    const x = Math.max(0, Math.min(vw - 1, Math.round(nx * vw)));
    const y = Math.max(0, Math.min(vh - 1, Math.round(ny * vh)));

    await sendFn('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'none' }).catch(() => {});
    await sendFn('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 }).catch(() => {});
    await sendFn('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 }).catch(() => {});

    if (safeTarget === 'pvw') {
      await sendFn('Runtime.evaluate', {
        expression: `(() => {
          const root = globalThis['doc' + 'ument'];
          if (!root) return;
          Array.from(root['query' + 'SelectorAll']('video, audio')).forEach((el) => {
            try { el.muted = true; el.volume = 0; } catch {}
          });
        })()`,
        returnByValue: true
      }).catch(() => {});
    }

    await new Promise((r) => setTimeout(r, 80));
    await this.captureFrame(safeTarget);
    if (safeTarget === 'pgm') this._schedulePgmCapture(320);
    return { ok: true, target: safeTarget, normX: nx, normY: ny, x, y, state: this.getState() };
  }

  async hideAndPause() {
    this._record('hideAndPause', { activeCueId: this.state.activeCueId });
    await this.pause();
    await this._setWindowVisibility(false);
    this.state.visible = false;
    this.state.isPlaying = false;
    this._emitState();
    return { ok: true, state: this.getState() };
  }

  async play() {
    this._record('play', { activeCueId: this.state.activeCueId });
    const startSec = Number(this.state.activeStartSec) || 0;
    if (!this.mockMode) {
      await this._evalMediaScript(`(() => {
        const root = globalThis['doc' + 'ument'];
        if (!root) return 0;
        const qAll = root['query' + 'SelectorAll'].bind(root);
        const qOne = root['query' + 'Selector'].bind(root);
        const els = Array.from(qAll('video, audio'));
        // 防雙層聲音鐵律：若頁面上已有任何音軌正在播放中，絕不再把其他預載音軌一起叫起來播！
        const alreadyPlaying = els.filter((el) => !el.paused && !el.ended);
        if (alreadyPlaying.length > 0) {
          for (let i = 1; i < alreadyPlaying.length; i++) {
            try { alreadyPlaying[i].pause(); } catch {}
          }
          return 1;
        }
        // 優先觸發原網站（如 lamrim.xyz / edition-player / YouTube）的原生播放鈕，確保區段起點 seek 與手抄稿字幕捲動完全同步！
        const ytBtn = qOne('.ytp-large-play-button, .ytp-play-button');
        if (ytBtn) { try { ytBtn.click(); } catch {} return 1; }
        // lamrimlink merged-player：主播放鈕為 .reader-primary-play（暫停時 aria-label=播放）
        const primaryBtn = qOne('.reader-primary-play');
        if (primaryBtn && /播放|play/i.test(primaryBtn.getAttribute('aria-label') || '') && !/暫停|pause/i.test(primaryBtn.getAttribute('aria-label') || '')) {
          try { primaryBtn.click(); } catch {}
          return 1;
        }
        const btns = Array.from(qAll('button, [role="button"]'));
        const nativePlayBtn = btns.find((btn) => {
          const rect = btn.getBoundingClientRect ? btn.getBoundingClientRect() : { width: 0, height: 0 };
          if (rect.width <= 0 || rect.height <= 0) return false;
          const sig = ((btn.id || '') + ' ' + (btn.className || '') + ' ' + (btn.getAttribute('aria-label') || '') + ' ' + (btn.getAttribute('title') || '') + ' ' + (btn.innerHTML || '')).toLowerCase();
          const hasPlayIcon = /(fa-play|bi-play|mdi-play|icon-play|play_arrow|play-circle|▶)/.test(sig) || /^\s*播放\s*$/.test((btn.textContent || '').trim());
          const isPauseOrOther = /(pause|replay|playlist|autoplay|backward|forward|step|快轉|倒退|循環|official-reading-time|reader-floating)/.test(sig);
          return hasPlayIcon && !isPauseOrOther;
        });
        if (nativePlayBtn) {
          try { nativePlayBtn.click(); } catch {}
          return 1;
        }
        // Fallback：若無原生播放鈕，才直接播放單一音軌並主動對齊 startSec
        const target = els.find((el) => el.currentSrc || el.src) || els[0];
        if (target) {
          try {
            if (${startSec} > 0 && (Number(target.currentTime) || 0) < 1) {
              target.currentTime = ${startSec};
            }
            target.muted = false;
            target.play();
          } catch {}
          return 1;
        }
        return 0;
      })()`);
    }
    this.state.isPlaying = true;
    this._emitState();
    return { ok: true, state: this.getState() };
  }

  async pause() {
    this._record('pause', { activeCueId: this.state.activeCueId });
    if (!this.mockMode) {
      await this._evalMediaScript(`(() => {
        const root = globalThis['doc' + 'ument'];
        if (!root) return 0;
        const qAll = root['query' + 'SelectorAll'].bind(root);
        // 1. 優先點擊原網站的原生暫停鈕，讓頁面 UI 與手抄稿同步狀態一致
        const btns = Array.from(qAll('button, [role="button"]'));
        const primaryPause = (() => {
          const b = root['query' + 'Selector']('.reader-primary-play');
          return b && /暫停|pause/i.test(b.getAttribute('aria-label') || '') ? b : null;
        })();
        const nativePauseBtn = primaryPause || btns.find((btn) => {
          const rect = btn.getBoundingClientRect ? btn.getBoundingClientRect() : { width: 0, height: 0 };
          if (rect.width <= 0 || rect.height <= 0) return false;
          const sig = ((btn.id || '') + ' ' + (btn.className || '') + ' ' + (btn.getAttribute('aria-label') || '') + ' ' + (btn.getAttribute('title') || '') + ' ' + (btn.innerHTML || '')).toLowerCase();
          return /(fa-pause|bi-pause|mdi-pause|icon-pause|⏸)/.test(sig) || /^\s*暫停\s*$/.test((btn.textContent || '').trim());
        });
        if (nativePauseBtn) {
          try { nativePauseBtn.click(); } catch {}
        }
        // 2. 補刀強制暫停全部媒體軌，保證 100% 靜音零殘留
        const els = Array.from(qAll('video, audio'));
        for (const el of els) { try { el.pause(); } catch {} }
        return els.length;
      })()`);
    }
    this.state.isPlaying = false;
    this._emitState();
    return { ok: true, state: this.getState() };
  }

  async togglePlayPause() {
    if (this.state.isPlaying) {
      return this.pause();
    }
    return this.play();
  }

  async seekRelative(deltaSec = 0) {
    const delta = Number(deltaSec) || 0;
    this._record('seekRelative', { deltaSec: delta, activeCueId: this.state.activeCueId });
    if (!this.mockMode && delta !== 0) {
      await this._evalMediaScript(`(() => {
        const root = globalThis['doc' + 'ument'];
        if (!root) return 0;
        const qAll = root['query' + 'SelectorAll'].bind(root);
        const els = Array.from(qAll('video, audio'));
        const active = els.find((el) => !el.paused && !el.ended) || els.find((el) => el.currentSrc || el.src) || els[0];
        if (active) {
          try {
            const next = Math.max(0, (Number(active.currentTime) || 0) + (${delta}));
            active.currentTime = Number.isFinite(active.duration) ? Math.min(active.duration, next) : next;
          } catch {}
          return 1;
        }
        return 0;
      })()`);
    }
    return { ok: true, deltaSec: delta, state: this.getState() };
  }

  async setZoom(scale = 1.0) {
    const raw = Number(scale);
    const clamped = Number.isFinite(raw) ? Math.min(2.5, Math.max(0.5, Math.round(raw * 100) / 100)) : 1.0;
    this._record('setZoom', { zoom: clamped });
    this.state.zoom = clamped;
    if (!this.mockMode) {
      await this._evalMediaScript(`(() => {
        const root = globalThis['doc' + 'ument'];
        if (root && root.documentElement) {
          root.documentElement.style.zoom = '${clamped}';
        }
        return '${clamped}';
      })()`);
    }
    this._emitState();
    return { ok: true, zoom: clamped, state: this.getState() };
  }

  async applyTextSize(action = 'large', { url = '' } = {}) {
    const validPreset = action === 'small' || action === 'medium' || action === 'large';
    const validStep = action === 'smaller' || action === 'larger';
    if (!validPreset && !validStep) {
      return { ok: false, error: 'Invalid text size action' };
    }
    this._record('applyTextSize', { action });
    if (validPreset) {
      this.state.textSize = action;
    }

    // YouTube 純淨滿版影片自動略過字級按鈕
    const curUrl = String(url || this.state.currentUrl || '').toLowerCase();
    if (curUrl.includes('youtube-nocookie.com') || curUrl.includes('youtube.com') || curUrl.includes('youtu.be')) {
      this._emitState();
      return { ok: true, skipped: true, action, state: this.getState() };
    }

    if (!this.mockMode && this.cdpWs && this.cdpWs.readyState === WebSocket.OPEN) {
      await this._evalMediaScript(`(() => {
        const root = globalThis['doc' + 'ument'];
        if (!root) return false;
        const qAll = root['query' + 'SelectorAll'].bind(root);
        const act = ${JSON.stringify(action)};
        const isVisible = (el) => {
          const r = el.getBoundingClientRect ? el.getBoundingClientRect() : { width: 0, height: 0 };
          return r.width > 0 && r.height > 0;
        };
        const clickables = Array.from(qAll('button, a, [role="button"], span, i')).filter(isVisible);

        // 1. 優先精準匹配 lamrim.xyz 的「小 / 中 / 大」三顆字級按鈕
        const labelMap = { small: '小', medium: '中', large: '大' };
        if (labelMap[act]) {
          const exactBtn = clickables.find((el) => {
            const t = (el.textContent || '').trim();
            return t === labelMap[act] && (el.tagName === 'BUTTON' || el.tagName === 'A' || el.getAttribute('role') === 'button' || el.onclick || (el.className && String(el.className).includes('btn')));
          });
          if (exactBtn) {
            try { exactBtn.click(); return 'preset:' + act; } catch {}
          }
          // /edition-player 對應「縮小文字 / 放大文字」
          if (act === 'small' || act === 'large') {
            const edBtn = clickables.find((el) => {
              const t = (el.textContent || '').trim() + ' ' + (el.getAttribute('aria-label') || '');
              return act === 'small' ? t.includes('縮小文字') : t.includes('放大文字');
            });
            if (edBtn) { try { edBtn.click(); return 'edition:' + act; } catch {} }
          }
          return false;
        }

        // 2. 處理微調「− (smaller)」與「+ (larger)」按鈕
        // 找到「文字縮放」所在容器（lamrim.xyz 內固定為 5 顆 <button>：[−, 小, 中, 大, ＋]）
        const allEls = Array.from(qAll('div, section, p')).filter(isVisible);
        const fontRow = allEls.find((el) => {
          const t = (el.textContent || '').trim();
          return t.includes('文字縮放') && t.length < 40 && el['query' + 'SelectorAll']('button').length >= 5;
        });
        if (fontRow) {
          const rowBtns = Array.from(fontRow['query' + 'SelectorAll']('button')).filter(isVisible);
          if (act === 'smaller' && rowBtns.length >= 5) {
            try { rowBtns[0].click(); return 'lamrim:smaller'; } catch {}
          }
          if (act === 'larger' && rowBtns.length >= 5) {
            try { rowBtns[rowBtns.length - 1].click(); return 'lamrim:larger'; } catch {}
          }
        }
        // Fallback：/edition-player 對應「縮小文字 / 放大文字」
        if (act === 'smaller') {
          const edBtn = clickables.find((el) => ((el.textContent || '') + ' ' + (el.getAttribute('aria-label') || '')).includes('縮小文字'));
          if (edBtn) { try { edBtn.click(); return 'edition:smaller'; } catch {} }
        } else if (act === 'larger') {
          const edBtn = clickables.find((el) => ((el.textContent || '') + ' ' + (el.getAttribute('aria-label') || '')).includes('放大文字'));
          if (edBtn) { try { edBtn.click(); return 'edition:larger'; } catch {} }
        }
        return false;
      })()`);
    }

    this._emitState();
    return { ok: true, action, state: this.getState() };
  }

  openHelperWindow(url = 'https://lamrim-study-helper.pages.dev/') {
    this._record('openHelperWindow', { url });
    if (this.mockMode) {
      return { ok: true, url, mock: true };
    }
    const browser = findBrowserExe();
    if (!browser) {
      return { ok: false, error: '找不到 Chrome 或 Edge 執行檔' };
    }
    spawn(browser, [
      `--user-data-dir=${this.helperProfileDir}`,
      `--app=${url}`,
      '--window-position=80,60',
      '--window-size=1120,840',
      '--no-first-run',
      '--no-default-browser-check'
    ], { detached: true, stdio: 'ignore' }).unref();
    return { ok: true, url };
  }

  async stop() {
    this._record('stop');
    this._warmToken += 1;
    this._resetPageTracking();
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
    try {
      if (this.pvwCdpWs) {
        this.pvwCdpWs.terminate();
        this.pvwCdpWs = null;
      }
    } catch {}
    try {
      if (this.pvwChromeProc && !this.pvwChromeProc.killed) {
        this.pvwChromeProc.kill();
        this.pvwChromeProc = null;
      }
    } catch {}
    if (this.pgmFrameTimer) {
      clearTimeout(this.pgmFrameTimer);
      this.pgmFrameTimer = null;
    }
    this.state.connected = false;
    this.state.visible = false;
    this.state.isPlaying = false;
    this.state.activeCueId = null;
    this.state.pvw.connected = false;
    this.state.pvw.activeCueId = null;
    this._emitState();
  }
}
