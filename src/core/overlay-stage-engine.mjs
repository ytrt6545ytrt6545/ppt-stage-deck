// ============================================================================
// ✨ OverlayStageEngine (Windows 原生 WPF 全穿透置頂 DSK 引擎 · 0-DOM)
// 透過 Base64 UTF-8 JSON-Line 常駐管線與 scripts/overlay-stage-worker.ps1 通訊
// ============================================================================

import { spawn } from 'child_process';
import readline from 'readline';

export class OverlayStageEngine {
  constructor({ workerScriptPath, mockMode = false, targetDisplay = process.env.TARGET_DISPLAY || '' } = {}) {
    this.workerScriptPath = workerScriptPath;
    this.mockMode = Boolean(mockMode);
    this.targetDisplay = targetDisplay;
    this.proc = null;
    this.rl = null;
    this.stopped = false;
    this.reqSeq = 0;
    this.pending = new Map();
    this.readyPromise = null;
    this.hwnd = 0;
    this.lastSynced = {
      overlays: [],
      isBlackScreen: false,
      screen: null
    };
    this.screenInfo = {
      deviceName: '\\\\.\\DISPLAY2',
      x: 0,
      y: 0,
      width: 1920,
      height: 1080
    };
  }

  async start() {
    if (this.mockMode || this.stopped || process.platform !== 'win32') {
      return this.screenInfo;
    }
    if (this.readyPromise) return this.readyPromise;

    this.readyPromise = new Promise((resolve) => {
      const childEnv = { ...process.env };
      if (this.targetDisplay) {
        childEnv.TARGET_DISPLAY = this.targetDisplay;
      }

      this.proc = spawn('powershell.exe', [
        '-NoProfile',
        '-STA',
        '-ExecutionPolicy', 'Bypass',
        '-File', this.workerScriptPath
      ], {
        stdio: ['pipe', 'pipe', 'pipe'],
        windowsHide: true,
        env: childEnv
      });

      this.proc.stderr?.on('data', (d) => {
        const errText = d.toString('utf8').trim();
        if (errText) console.error('[OverlayStageEngine Worker Error]', errText);
      });

      const rl = readline.createInterface({ input: this.proc.stdout });
      this.rl = rl;
      rl.on('line', (line) => {
        const trimmed = line.trim();
        if (!trimmed.startsWith('OVL_RES:')) return;
        const b64 = trimmed.slice('OVL_RES:'.length);
        try {
          const jsonStr = Buffer.from(b64, 'base64').toString('utf8');
          const msg = JSON.parse(jsonStr);
          if (msg.type === 'READY') {
            if (msg.bounds) this.screenInfo = msg.bounds;
            this.hwnd = Number(msg.hwnd) || 0;
            resolve(this.screenInfo);
            return;
          }
          if (msg.id && this.pending.has(msg.id)) {
            const { resolve: resFn } = this.pending.get(msg.id);
            this.pending.delete(msg.id);
            resFn(msg);
          }
        } catch { }
      });

      this.proc.on('exit', () => {
        for (const [, p] of this.pending.entries()) {
          p.resolve({ ok: false, error: 'Overlay worker exited' });
        }
        this.pending.clear();
        this.proc = null;
        this.readyPromise = null;
        this.hwnd = 0;
      });
    });

    return this.readyPromise;
  }

  async sendCommand(cmd, payload = {}, timeoutMs = 8000) {
    if (this.mockMode || process.platform !== 'win32') {
      return { ok: true, mock: true, cmd, payload };
    }
    if (this.stopped && cmd !== 'SHUTDOWN') {
      return { ok: false, error: 'OverlayStageEngine already shut down' };
    }
    await this.start();
    if (!this.proc || !this.proc.stdin.writable) {
      return { ok: false, error: 'Overlay worker stdin not writable' };
    }

    const id = `ovlreq_${++this.reqSeq}_${Date.now()}`;
    const envelope = { id, cmd, payload };
    const b64 = Buffer.from(JSON.stringify(envelope), 'utf8').toString('base64');

    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        if (this.pending.has(id)) {
          this.pending.delete(id);
          resolve({ ok: false, error: `Overlay command ${cmd} timed out` });
        }
      }, timeoutMs);

      this.pending.set(id, {
        resolve: (res) => {
          clearTimeout(timer);
          resolve(res);
        }
      });

      this.proc.stdin.write(b64 + '\n');
    });
  }

  async syncOverlays({ overlays = [], isBlackScreen = false, screen = null } = {}) {
    const safeOverlays = Array.isArray(overlays) ? structuredClone(overlays) : [];
    const weekdayLabels = ['週日', '週一', '週二', '週三', '週四', '週五', '週六'];
    const enriched = safeOverlays.map((ov) => ({
      ...ov,
      weekdayLabels,
      pausedLabel: '已暫停',
      targetLabel: '目標'
    }));
    this.lastSynced = {
      overlays: enriched,
      isBlackScreen: Boolean(isBlackScreen),
      screen: screen ? { ...screen } : this.lastSynced.screen
    };
    if (this.mockMode || process.platform !== 'win32') {
      return { ok: true, mock: true, count: enriched.length };
    }
    return this.sendCommand('SYNC_OVERLAYS', {
      overlays: enriched,
      isBlackScreen: Boolean(isBlackScreen),
      screen: screen || this.screenInfo
    });
  }

  async updateStageBounds(screen) {
    if (screen && typeof screen === 'object') {
      this.screenInfo = { ...screen };
    }
    if (this.mockMode || process.platform !== 'win32') {
      return { ok: true, mock: true, bounds: this.screenInfo };
    }
    return this.sendCommand('SET_BOUNDS', { screen: this.screenInfo });
  }

  /** 疊加層視窗控制代碼（未啟動時為 0），供播出視窗排在它正下方 */
  getStackHwnd() {
    return this.hwnd;
  }

  async ensureTopmost() {
    if (this.mockMode || process.platform !== 'win32') {
      return { ok: true, mock: true };
    }
    if (
      this.lastSynced.isBlackScreen ||
      !Array.isArray(this.lastSynced.overlays) ||
      this.lastSynced.overlays.length === 0
    ) {
      return { ok: true, skipped: true };
    }
    return this.sendCommand('ENSURE_TOPMOST', {}, 3000);
  }

  async getDiagnostics() {
    if (this.mockMode || process.platform !== 'win32') {
      return {
        ok: true,
        mock: true,
        hwnd: 0,
        visibleCount: this.lastSynced.overlays.length
      };
    }
    return this.sendCommand('DIAG_TRUTH', {});
  }

  async captureCompositeScreen(outputPath) {
    if (this.mockMode || process.platform !== 'win32') {
      return { ok: false, mock: true, error: 'Mock mode cannot capture DWM screen' };
    }
    return this.sendCommand('CAPTURE_COMPOSITE', { outputPath }, 10000);
  }

  async shutdown() {
    this.stopped = true;
    if (this.proc) {
      try {
        await this.sendCommand('SHUTDOWN', {}, 2000);
      } catch { }
      try {
        this.rl?.close();
      } catch { }
      try {
        if (this.proc && !this.proc.killed) {
          this.proc.kill('SIGTERM');
        }
      } catch { }
      this.proc = null;
      this.readyPromise = null;
    }
  }
}
