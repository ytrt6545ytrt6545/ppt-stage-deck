// ============================================================================
// 🌉 AmrtfBridge (大慈恩手抄稿 AMRTF-Desk 鬆耦合 WebSocket 橋接器 · 0-DOM)
// 嚴格遵循方案 A：零複製程式碼、獨立進程通訊 (Port 9998)、斷線自動自癒重連
// ============================================================================

import fs from 'fs';
import path from 'path';
import { spawn } from 'child_process';
import { WebSocket } from 'ws';

export function buildDefaultAmrtfState(deskUrl = 'http://127.0.0.1:9998/desk') {
  return {
    connected: false,
    screenConnected: false,
    lessonNumber: '',
    lessonTitle: '大慈恩手抄稿 (AMRTF)',
    isPlaying: false,
    currentTime: 0,
    currentTimeStr: '00:00',
    duration: 0,
    totalTimeStr: '00:00',
    playbackRate: 1.0,
    theme: 'dark',
    scrollMode: 1,
    scrollModeLabel: '持續',
    speechMode: true,
    currentSubtitle: '',
    deskUrl,
    updatedAt: 0
  };
}

export class AmrtfBridge {
  constructor({
    wsUrl = process.env.AMRTF_DESK_WS_URL || 'ws://127.0.0.1:9998',
    deskUrl = process.env.AMRTF_DESK_URL || 'http://127.0.0.1:9998/desk',
    amrtfDir = '',
    stageBounds = null,
    autoConnect = true,
    reconnectIntervalMs = 3000,
    onStateChange = null
  } = {}) {
    this.wsUrl = wsUrl;
    this.deskUrl = deskUrl;
    this.amrtfDir = amrtfDir;
    this.stageBounds = stageBounds;
    this.autoConnect = autoConnect;
    this.reconnectIntervalMs = reconnectIntervalMs;
    this.onStateChange = typeof onStateChange === 'function' ? onStateChange : null;

    this.ws = null;
    this.reconnectTimer = null;
    this.stopped = false;
    this.state = buildDefaultAmrtfState(deskUrl);
    this.lastCommand = null;
    this.commandHistory = [];
  }

  getState() {
    return { ...this.state };
  }

  getStatus() {
    return {
      ok: true,
      wsUrl: this.wsUrl,
      deskUrl: this.deskUrl,
      amrtfDir: this.amrtfDir,
      canLaunch: Boolean(this.amrtfDir && fs.existsSync(path.join(this.amrtfDir, 'server.mjs'))),
      state: this.getState()
    };
  }

  _emitStateChange() {
    if (this.onStateChange) {
      try {
        this.onStateChange(this.getState());
      } catch {}
    }
  }

  start() {
    this.stopped = false;
    if (this.autoConnect) {
      this._connect();
    }
  }

  _scheduleReconnect() {
    if (this.stopped || !this.autoConnect) return;
    if (this.reconnectTimer) return;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this._connect();
    }, this.reconnectIntervalMs);
  }

  _connect() {
    if (this.stopped) return;
    if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) {
      return;
    }

    let socket = null;
    try {
      socket = new WebSocket(this.wsUrl);
    } catch {
      this._scheduleReconnect();
      return;
    }

    this.ws = socket;

    socket.on('open', () => {
      this.state = {
        ...this.state,
        connected: true,
        updatedAt: Date.now()
      };
      this._emitStateChange();
    });

    socket.on('message', (raw) => {
      try {
        const msg = JSON.parse(raw.toString('utf8'));
        if (msg.type === 'STATE_UPDATE' && msg.data && typeof msg.data === 'object') {
          const d = msg.data;
          this.state = {
            ...this.state,
            connected: true,
            screenConnected: typeof d.screenConnected === 'boolean' ? d.screenConnected : this.state.screenConnected,
            lessonNumber: d.lessonNumber !== undefined ? String(d.lessonNumber) : this.state.lessonNumber,
            lessonTitle: d.lessonTitle || this.state.lessonTitle,
            isPlaying: Boolean(d.isPlaying),
            currentTime: Number.isFinite(Number(d.currentTime)) ? Number(d.currentTime) : this.state.currentTime,
            currentTimeStr: d.currentTimeStr || this.state.currentTimeStr,
            duration: Number.isFinite(Number(d.duration)) ? Number(d.duration) : this.state.duration,
            totalTimeStr: d.totalTimeStr || this.state.totalTimeStr,
            playbackRate: Number.isFinite(Number(d.playbackRate)) ? Number(d.playbackRate) : this.state.playbackRate,
            theme: d.theme || this.state.theme,
            scrollMode: Number.isFinite(Number(d.scrollMode)) ? Number(d.scrollMode) : this.state.scrollMode,
            scrollModeLabel: d.scrollModeLabel || this.state.scrollModeLabel,
            speechMode: typeof d.speechMode === 'boolean' ? d.speechMode : this.state.speechMode,
            currentSubtitle: typeof d.currentSubtitle === 'string' ? d.currentSubtitle : this.state.currentSubtitle,
            updatedAt: Date.now()
          };
          this._emitStateChange();
        }
      } catch {}
    });

    socket.on('close', () => {
      const wasConnected = this.state.connected;
      this.ws = null;
      if (wasConnected) {
        this.state = {
          ...buildDefaultAmrtfState(this.deskUrl),
          connected: false,
          updatedAt: Date.now()
        };
        this._emitStateChange();
      }
      this._scheduleReconnect();
    });

    socket.on('error', () => {
      // 靜默吸收未啟動時的 ECONNREFUSED，等待下一次自癒重連
      try { socket.terminate(); } catch {}
    });
  }

  sendCommand(command, params = {}) {
    const cleanCmd = String(command || '').trim();
    if (!cleanCmd) {
      return { ok: false, error: 'Missing command' };
    }
    const record = { command: cleanCmd, params: params || {}, timestamp: Date.now() };
    this.lastCommand = record;
    this.commandHistory.push(record);
    if (this.commandHistory.length > 50) {
      this.commandHistory.shift();
    }

    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      return { ok: false, connected: false, error: 'AMRTF-Desk not connected', command: cleanCmd };
    }

    try {
      this.ws.send(JSON.stringify({
        type: 'COMMAND',
        command: cleanCmd,
        params: params || {}
      }));
      return { ok: true, connected: true, command: cleanCmd, params: params || {} };
    } catch (err) {
      return { ok: false, connected: false, error: err.message, command: cleanCmd };
    }
  }

  pauseForInterlock() {
    return this.sendCommand('pause', { reason: 'audio_interlock' });
  }

  shutdownRemote() {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      try {
        this.ws.send(JSON.stringify({ type: 'SHUTDOWN' }));
        return true;
      } catch {}
    }
    return false;
  }

  async launch() {
    if (this.state.connected) {
      return { ok: true, alreadyRunning: true, deskUrl: this.deskUrl };
    }
    const entryScript = this.amrtfDir ? path.join(this.amrtfDir, 'server.mjs') : '';
    if (!entryScript || !fs.existsSync(entryScript)) {
      return { ok: false, error: `找不到 amrtf-desk 啟動腳本 (${entryScript || '未設定路徑'})` };
    }

    try {
      const childEnv = {
        ...process.env,
        AMRTF_EMBEDDED_MODE: '1'
      };
      if (this.stageBounds) {
        childEnv.AMRTF_STAGE_X = String(this.stageBounds.x ?? 0);
        childEnv.AMRTF_STAGE_Y = String(this.stageBounds.y ?? 0);
        childEnv.AMRTF_STAGE_W = String(this.stageBounds.width ?? 1920);
        childEnv.AMRTF_STAGE_H = String(this.stageBounds.height ?? 1080);
      }

      const child = spawn(process.execPath, [entryScript], {
        cwd: this.amrtfDir,
        detached: true,
        stdio: 'ignore',
        windowsHide: true,
        env: childEnv
      });
      child.unref();

      // 啟動後前 10 秒以高頻 (600ms) 主動探測連線，讓主控台秒級亮綠燈
      let attempts = 0;
      const fastProbe = setInterval(() => {
        attempts++;
        if (this.stopped || this.state.connected || attempts > 16) {
          clearInterval(fastProbe);
          return;
        }
        this._connect();
      }, 600);
      this._connect();

      return { ok: true, launched: true, pid: child.pid, deskUrl: this.deskUrl };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  }

  stop() {
    this.stopped = true;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.ws) {
      try { this.ws.close(); } catch {}
      try { this.ws.terminate(); } catch {}
      this.ws = null;
    }
  }
}
