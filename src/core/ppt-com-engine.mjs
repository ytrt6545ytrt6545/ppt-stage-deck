// ============================================================================
// ⚡ PptComEngine (PowerPoint COM 雙軌常駐行程池與 FIFO 佇列引擎 · 0-DOM)
// 遵循 mcp-hardware-software-architecture.md：常駐長連線、FIFO Mutex、Base64 UTF-8
// ============================================================================

import { spawn } from 'child_process';
import path from 'path';
import readline from 'readline';
import { resolveEffectiveStageScreen } from './virtual-display-logic.mjs';

function toSafeInt(val, fallback) {
  const n = Number(val);
  return Number.isFinite(n) ? Math.trunc(n) : fallback;
}

export class PptComEngine {
  constructor({ workerScriptPath, mockMode = false, targetDisplay = process.env.TARGET_DISPLAY || '' } = {}) {
    this.workerScriptPath = workerScriptPath;
    this.mockMode = mockMode;
    this.targetDisplay = targetDisplay;
    this.proc = null;
    this.rl = null;
    this.stopped = false;
    this.reqSeq = 0;
    this.pending = new Map();
    this.screenInfo = {
      deviceName: '\\\\.\\DISPLAY2',
      primary: false,
      x: -1920,
      y: 0,
      width: 1920,
      height: 1080
    };
    this.readyPromise = null;
    this.mockHotspots = [];
    this.clickHistory = [];
    this.pipVisible = true;
    this.lastScans = new Map();
    this.lastSlots = null;
    this.lastStageMode = null;
    this.lastPip = null;
    this.needsReplay = false;
    this.replaying = false;
    this.recycleCount = 0;
  }

  async start() {
    if (this.mockMode || this.stopped) {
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
        '-ExecutionPolicy', 'Bypass',
        '-File', this.workerScriptPath
      ], {
        stdio: ['pipe', 'pipe', 'pipe'],
        windowsHide: true,
        env: childEnv
      });

      this.proc.stderr?.on('data', (d) => {
        const errText = d.toString('utf8').trim();
        if (errText) console.error('[PptComEngine Worker Error]', errText);
      });

      const rl = readline.createInterface({ input: this.proc.stdout });
      this.rl = rl;
      rl.on('line', (line) => {
        const trimmed = line.trim();
        if (!trimmed.startsWith('PPT_RES:')) return;
        try {
          // 明文 ASCII JSON (非 ASCII 已逸出為 \uXXXX)，不使用 base64
          const jsonStr = trimmed.slice('PPT_RES:'.length);
          const msg = JSON.parse(jsonStr);
          if (msg.type === 'READY') {
            if (msg.screen) this.screenInfo = msg.screen;
            resolve(this.screenInfo);
            return;
          }
          if (msg.id && this.pending.has(msg.id)) {
            const { resolve: resFn } = this.pending.get(msg.id);
            this.pending.delete(msg.id);
            resFn(msg);
          }
        } catch (err) {
          // ignore malformed line
        }
      });

      this.proc.on('exit', () => {
        for (const [, p] of this.pending.entries()) {
          p.resolve({ ok: false, error: 'Worker exited' });
        }
        this.pending.clear();
        this.proc = null;
        this.readyPromise = null;
      });
    });

    return this.readyPromise;
  }

  async sendCommand(cmd, payload = {}, timeoutMs = 15000) {
    if (this.mockMode) {
      return { ok: true, mock: true, cmd, payload };
    }
    if (this.stopped && cmd !== 'SHUTDOWN') {
      return { ok: false, error: 'PptComEngine already shut down' };
    }
    await this.start();
    if (!this.proc || !this.proc.stdin.writable) {
      return { ok: false, error: 'PowerPoint worker not writable' };
    }
    if (this.needsReplay && !this.replaying) {
      await this._replayState();
      if (!this.proc || !this.proc.stdin.writable) {
        return { ok: false, error: 'PowerPoint worker not writable' };
      }
    }

    const id = `req_${++this.reqSeq}_${Date.now()}`;
    const envelope = { id, cmd, payload };
    // 非 ASCII 逸出為 \uXXXX，stdin 全程純 ASCII，避免主控台碼頁亂碼 (取代 base64)
    const wireLine = JSON.stringify(envelope).replace(
      /[\u007f-￿]/g,
      (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0')
    );

    this._rememberState(cmd, payload);

    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        if (this.pending.has(id)) {
          this.pending.delete(id);
          resolve({ ok: false, error: `Command ${cmd} timed out` });
          // Watchdog: 單執行緒 worker 卡在 COM 呼叫（如含計時器巨集 / 被遮住的對話框）時，
          // 後續指令全部排隊失效，必須重啟 worker。SHUTDOWN 除外。
          if (cmd !== 'SHUTDOWN') this._recycleWorker(cmd);
        }
      }, timeoutMs);

      this.pending.set(id, {
        resolve: (res) => {
          clearTimeout(timer);
          resolve(res);
        }
      });

      this.proc.stdin.write(wireLine + '\n');
    });
  }

  _rememberState(cmd, payload) {
    if (this.replaying) return;
    if (cmd === 'SCAN_AND_EXPORT') {
      const key = `${payload.slidesDir}|${payload.previewsDir}`;
      this.lastScans.set(key, { slidesDir: payload.slidesDir, previewsDir: payload.previewsDir });
    } else if (cmd === 'SET_SLOTS') {
      this.lastSlots = { ...payload };
    } else if (cmd === 'SET_STAGE_MODE') {
      this.lastStageMode = payload.mode;
    } else if (cmd === 'SET_PIP_VISIBILITY') {
      this.lastPip = payload.visible;
    }
  }

  _recycleWorker(reason) {
    const proc = this.proc;
    if (!proc) return;
    console.error(`[PptComEngine] Watchdog: ${reason} timed out, restarting PowerPoint worker`);
    this.needsReplay = true;
    this.recycleCount += 1;
    try { this.rl?.close(); } catch {}
    try { proc.kill(); } catch {}
    // exit handler 會清空 pending / proc / readyPromise
  }

  async _replayState() {
    this.needsReplay = false;
    this.replaying = true;
    try {
      for (const s of this.lastScans.values()) {
        await this.sendCommand('SCAN_AND_EXPORT', s, 90000);
      }
      if (this.lastSlots) await this.sendCommand('SET_SLOTS', { ...this.lastSlots, pgmSlide: null, pvwSlide: null }, 15000);
      if (this.lastStageMode) await this.sendCommand('SET_STAGE_MODE', { mode: this.lastStageMode }, 15000);
      if (this.lastPip !== null) await this.sendCommand('SET_PIP_VISIBILITY', { visible: this.lastPip }, 10000);
    } catch {
      // 復原失敗不阻擋後續指令
    } finally {
      this.replaying = false;
    }
  }

  async scanAndExport({ slidesDir, previewsDir }) {
    return this.sendCommand('SCAN_AND_EXPORT', { slidesDir, previewsDir }, 90000);
  }

  async setSlots({ pgmDeckId, pvwDeckId, stageMode = 'ppt', pgmSlide = null, pvwSlide = null }) {
    return this.sendCommand('SET_SLOTS', { pgmDeckId, pvwDeckId, stageMode, pgmSlide, pvwSlide });
  }

  async stepSlot({ slot = 'pgm', deckId = null, direction = 'next', slide = null }) {
    return this.sendCommand('STEP_SLOT', { slot, deckId, direction, slide });
  }

  async clickSlot({ slot = 'pvw', deckId = null, normX = 0.5, normY = 0.5, currentSlide = null }) {
    const safeSlot = slot === 'pgm' ? 'pgm' : 'pvw';
    const nx = Math.min(1, Math.max(0, Number(normX) || 0));
    const ny = Math.min(1, Math.max(0, Number(normY) || 0));
    this.clickHistory.push({ slot: safeSlot, deckId, normX: nx, normY: ny, currentSlide, at: Date.now() });
    if (this.clickHistory.length > 100) this.clickHistory.shift();

    if (this.mockMode) {
      const matched = (this.mockHotspots || []).find((h) => (
        (!h.deckId || h.deckId === deckId) &&
        nx >= Number(h.xMin ?? 0) &&
        nx <= Number(h.xMax ?? 1) &&
        ny >= Number(h.yMin ?? 0) &&
        ny <= Number(h.yMax ?? 1)
      ));
      if (!matched) {
        return {
          ok: true,
          mock: true,
          slot: safeSlot,
          hit: false,
          kind: 'blank',
          targetSlide: 0,
          runtime: null
        };
      }
      const isMacro = matched.kind === 'run_macro';
      const targetSlide = isMacro
        ? Math.max(1, toSafeInt(currentSlide, 1))
        : Math.max(1, toSafeInt(matched.targetSlide, 1));
      return {
        ok: true,
        mock: true,
        slot: safeSlot,
        hit: true,
        kind: matched.kind || 'hyperlink',
        macroName: matched.macroName || '',
        targetSlide,
        runtime: {
          deckId,
          currentSlide: targetSlide,
          clickIndex: isMacro ? 0 : Math.max(0, toSafeInt(matched.clickIndex, 0)),
          macroActive: isMacro ? true : Boolean(matched.macroActive),
          livePreviewUrl: isMacro ? (matched.livePreviewUrl || null) : undefined
        }
      };
    }

    return this.sendCommand('CLICK_SLOT', { slot: safeSlot, deckId, normX: nx, normY: ny, currentSlide });
  }

  async captureSlotLive({ slot = 'pvw', deckId = null } = {}) {
    const safeSlot = slot === 'pgm' ? 'pgm' : 'pvw';
    if (this.mockMode) {
      return { ok: true, mock: true, slot: safeSlot, runtime: null };
    }
    return this.sendCommand('CAPTURE_SLOT_LIVE', { slot: safeSlot, deckId });
  }

  async cutSwap() {
    return this.sendCommand('CUT_SWAP', {});
  }

  async setStageMode(mode) {
    return this.sendCommand('SET_STAGE_MODE', { mode });
  }

  async refreshScreen(fallbackScreen = null) {
    if (this.mockMode) {
      if (fallbackScreen && typeof fallbackScreen === 'object') {
        this.screenInfo = resolveEffectiveStageScreen(
          { ...this.screenInfo, ...fallbackScreen },
          { pipVisible: this.pipVisible }
        );
      } else {
        this.screenInfo = resolveEffectiveStageScreen(this.screenInfo, { pipVisible: this.pipVisible });
      }
      return { ok: true, screen: this.screenInfo };
    }
    const res = await this.sendCommand('REFRESH_SCREEN', {}, 10000);
    if (res && res.ok && res.screen) {
      this.screenInfo = resolveEffectiveStageScreen(res.screen, { pipVisible: this.pipVisible });
    } else if (fallbackScreen && typeof fallbackScreen === 'object') {
      this.screenInfo = resolveEffectiveStageScreen(
        { ...this.screenInfo, ...fallbackScreen },
        { pipVisible: this.pipVisible }
      );
    }
    return { ok: Boolean(res?.ok), screen: this.screenInfo };
  }

  async setPipVisibility(visible = true) {
    this.pipVisible = Boolean(visible);
    if (this.mockMode) {
      this.screenInfo = resolveEffectiveStageScreen(this.screenInfo, { pipVisible: this.pipVisible });
      return { ok: true, mock: true, pipVisible: this.pipVisible, screen: this.screenInfo };
    }
    const res = await this.sendCommand('SET_PIP_VISIBILITY', { visible: this.pipVisible }, 10000);
    if (res && res.ok && res.screen) {
      this.screenInfo = resolveEffectiveStageScreen(res.screen, { pipVisible: this.pipVisible });
    }
    return { ok: Boolean(res?.ok), pipVisible: this.pipVisible, screen: this.screenInfo };
  }

  async probeTopology() {
    if (this.mockMode) {
      return {
        ok: true,
        mock: true,
        monitorCount: this.screenInfo?.primary ? 1 : 2,
        screen: this.screenInfo
      };
    }
    const res = await this.sendCommand('PROBE_TOPOLOGY', {}, 5000);
    if (res && res.ok && res.screen) {
      const normalized = resolveEffectiveStageScreen(res.screen, { pipVisible: this.pipVisible });
      return { ok: true, monitorCount: Number(res.monitorCount) || 1, screen: normalized };
    }
    return { ok: false, monitorCount: 1, screen: this.screenInfo };
  }

  async captureStage(outputPath) {
    return this.sendCommand('CAPTURE_STAGE', { outputPath });
  }

  async getSlideText({ deckId, slide = 1 }) {
    if (this.mockMode) {
      return {
        ok: true,
        deckId,
        slide,
        items: [{ shapeIndex: 1, text: `Slide ${slide} 標題文字` }]
      };
    }
    return this.sendCommand('GET_SLIDE_TEXT', { deckId, slide });
  }

  async setSlideText({ deckId, slide = 1, shapeIndex = 1, text = '', previewsDir = '' }) {
    if (this.mockMode) {
      return { ok: true, deckId, slide, shapeIndex, text };
    }
    return this.sendCommand('SET_SLIDE_TEXT', { deckId, slide, shapeIndex, text, previewsDir });
  }

  async openNativeEdit({ deckId, filePath, slide = 1 }) {
    if (this.mockMode) {
      return { ok: true, deckId, slide };
    }
    return this.sendCommand('OPEN_NATIVE_EDIT', { deckId, filePath, slide });
  }

  async reloadDeck({ deckId, filePath, previewsDir }) {
    if (this.mockMode) {
      return {
        ok: true,
        deckId,
        meta: { deckId, fileName: path.basename(filePath || `${deckId}.pptx`), slideCount: 3, slideClicks: [0, 0, 0] }
      };
    }
    return this.sendCommand('RELOAD_DECK', { deckId, filePath, previewsDir }, 45000);
  }

  async exportDeckAlphaSlides({ deckId, filePath, previewsDir }) {
    if (this.mockMode) {
      return { ok: true, mock: true, deckId, slideCount: 0 };
    }
    return this.sendCommand('EXPORT_ALPHA_SLIDES', { deckId, filePath, previewsDir }, 45000);
  }

  async shutdown() {
    this.stopped = true;
    if (this.mockMode || !this.proc) return;
    try {
      await this.sendCommand('SHUTDOWN', {}, 3000);
    } catch {}
    try {
      this.rl?.close();
    } catch {}
    try {
      this.proc?.stdin?.destroy();
      this.proc?.stdout?.destroy();
      this.proc?.stderr?.destroy();
    } catch {}
    try {
      this.proc?.kill();
    } catch {}
    this.rl = null;
    this.proc = null;
    this.readyPromise = null;
  }
}

