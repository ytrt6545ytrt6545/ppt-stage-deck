// ============================================================================
// 🖥️ VirtualDisplayManager (開源虛擬副螢幕驅動控制與選項 A 免彈窗秒切引擎 · 0-DOM)
// 嚴格遵循 Physical UI/Logic Decoupling Law：0-DOM 後端橋接 + 測試 mockMode 隔離
// ============================================================================

import path from 'path';
import { spawn } from 'child_process';
import { fileURLToPath } from 'url';
import {
  VIRTUAL_DISPLAY_MODES,
  DEFAULT_VIRTUAL_RESOLUTION,
  computeDiagonalSafePosition,
  classifyDisplayTopology
} from './virtual-display-logic.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export class VirtualDisplayManager {
  constructor({
    mockMode = false,
    ctlScriptPath = path.join(__dirname, '..', '..', 'scripts', 'virtual-display-ctl.ps1'),
    setupScriptPath = path.join(__dirname, '..', '..', 'scripts', 'setup-virtual-display.ps1'),
    resolution = DEFAULT_VIRTUAL_RESOLUTION,
    initialMockDriverInstalled = true
  } = {}) {
    this.mockMode = Boolean(mockMode);
    this.ctlScriptPath = ctlScriptPath;
    this.setupScriptPath = setupScriptPath;
    this.resolution = {
      ...DEFAULT_VIRTUAL_RESOLUTION,
      ...(resolution || {})
    };

    // 追蹤是否由本系統主動開啟虛擬延伸螢幕，供伺服器退場時自動回收恢復單螢幕
    this.enabledBySession = false;
    this.opQueue = Promise.resolve();

    // Mock 測試狀態（100% 模擬真實單螢幕 ⇄ 虛擬第二螢幕 1920x1080 右下角對角線切換）
    this.mockState = {
      driverInstalled: Boolean(initialMockDriverInstalled),
      taskRegistered: Boolean(initialMockDriverInstalled),
      virtualActive: false,
      physicalSecondary: false
    };

    this.lastTopology = null;
  }

  _enqueue(fn) {
    const next = this.opQueue.then(() => fn());
    this.opQueue = next.catch(() => { });
    return next;
  }

  _buildMockProbe() {
    const primary = {
      deviceName: '\\\\.\\DISPLAY1',
      primary: true,
      x: 0,
      y: 0,
      width: 1920,
      height: 1080
    };
    const screens = [primary];
    const targets = [
      {
        active: true,
        available: true,
        sourceId: 0,
        targetId: 1,
        outputTechnology: 2147483648,
        friendlyName: 'Internal Display',
        devicePath: '\\\\?\\DISPLAY#AUO21ED#MOCK'
      }
    ];

    if (this.mockState.physicalSecondary) {
      screens.push({
        deviceName: '\\\\.\\DISPLAY2',
        primary: false,
        x: 1920,
        y: 0,
        width: 1920,
        height: 1080
      });
      targets.push({
        active: true,
        available: true,
        sourceId: 1,
        targetId: 2,
        outputTechnology: 5,
        friendlyName: 'HDMI Projector',
        devicePath: '\\\\?\\DISPLAY#VSC513C#MOCK'
      });
    } else if (this.mockState.driverInstalled) {
      if (this.mockState.virtualActive) {
        const diag = computeDiagonalSafePosition(primary, this.resolution);
        screens.push({
          deviceName: '\\\\.\\DISPLAY5',
          primary: false,
          x: diag.x,
          y: diag.y,
          width: diag.width,
          height: diag.height
        });
        targets.push({
          active: true,
          available: true,
          sourceId: 1,
          targetId: 256,
          outputTechnology: 5,
          friendlyName: 'VDD by MTT',
          devicePath: '\\\\?\\DISPLAY#MTT1337#MOCK'
        });
      } else {
        targets.push({
          active: false,
          available: true,
          sourceId: 0,
          targetId: 256,
          outputTechnology: 5,
          friendlyName: 'VDD by MTT',
          devicePath: '\\\\?\\DISPLAY#MTT1337#MOCK'
        });
      }
    }

    return {
      ok: true,
      driverInstalled: this.mockState.driverInstalled,
      driverStatusOk: this.mockState.driverInstalled,
      taskRegistered: this.mockState.taskRegistered,
      screens,
      targets
    };
  }

  _runPowerShellBase64(scriptPath, args = [], prefix = 'VDD_RES:', timeoutMs = 20000) {
    if (process.platform !== 'win32') {
      return Promise.resolve({ ok: false, error: 'unsupported_platform' });
    }
    return new Promise((resolve) => {
      const fullArgs = [
        '-NoProfile',
        '-NonInteractive',
        '-ExecutionPolicy', 'Bypass',
        '-File', scriptPath,
        ...args
      ];
      let stdout = '';
      let settled = false;
      const cp = spawn('powershell.exe', fullArgs, {
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true
      });

      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        try { cp.kill(); } catch { }
        resolve({ ok: false, error: 'virtual_display_timeout' });
      }, timeoutMs);

      cp.stdout?.on('data', (chunk) => {
        stdout += chunk.toString('utf8');
      });

      cp.on('error', (err) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve({ ok: false, error: err?.message || 'spawn_failed' });
      });

      cp.on('close', () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        const lines = stdout.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
        const resLine = [...lines].reverse().find((l) => l.startsWith(prefix));
        if (!resLine) {
          resolve({ ok: false, error: 'missing_response_payload' });
          return;
        }
        try {
          const b64 = resLine.slice(prefix.length);
          const parsed = JSON.parse(Buffer.from(b64, 'base64').toString('utf8'));
          resolve(parsed);
        } catch (err) {
          resolve({ ok: false, error: err?.message || 'invalid_json_payload' });
        }
      });
    });
  }

  async getStatus() {
    return this._enqueue(async () => {
      const raw = this.mockMode
        ? this._buildMockProbe()
        : await this._runPowerShellBase64(this.ctlScriptPath, ['-Action', 'status'], 'VDD_RES:', 12000);
      const topology = classifyDisplayTopology(raw);
      this.lastTopology = topology;
      return {
        ok: Boolean(raw.ok !== false),
        ...topology
      };
    });
  }

  async enable() {
    return this._enqueue(async () => {
      if (this.mockMode) {
        if (this.mockState.physicalSecondary) {
          const topology = classifyDisplayTopology(this._buildMockProbe());
          this.lastTopology = topology;
          return { ok: true, alreadyPhysical: true, ...topology };
        }
        if (!this.mockState.driverInstalled) {
          const topology = classifyDisplayTopology(this._buildMockProbe());
          this.lastTopology = topology;
          return { ok: false, error: 'driver_not_installed', ...topology };
        }
        this.mockState.virtualActive = true;
        this.enabledBySession = true;
        const topology = classifyDisplayTopology(this._buildMockProbe());
        this.lastTopology = topology;
        return { ok: true, ...topology };
      }

      const raw = await this._runPowerShellBase64(
        this.ctlScriptPath,
        [
          '-Action', 'enable',
          '-Width', String(this.resolution.width),
          '-Height', String(this.resolution.height),
          '-RefreshRate', String(this.resolution.refreshRate),
          '-OverlapPx', String(this.resolution.diagonalOverlapPx)
        ],
        'VDD_RES:',
        18000
      );

      const topology = classifyDisplayTopology(raw);
      this.lastTopology = topology;
      if (topology.mode === VIRTUAL_DISPLAY_MODES.VIRTUAL_ACTIVE) {
        this.enabledBySession = true;
      }
      return {
        ok: Boolean(raw.ok && topology.hasAnySecondary),
        error: raw.ok ? '' : (raw.message || raw.error || 'enable_failed'),
        ...topology
      };
    });
  }

  async disable() {
    return this._enqueue(async () => {
      if (this.mockMode) {
        if (this.mockState.physicalSecondary) {
          const topology = classifyDisplayTopology(this._buildMockProbe());
          this.lastTopology = topology;
          return { ok: false, error: 'physical_secondary_protected', ...topology };
        }
        this.mockState.virtualActive = false;
        this.enabledBySession = false;
        const topology = classifyDisplayTopology(this._buildMockProbe());
        this.lastTopology = topology;
        return { ok: true, ...topology };
      }

      const raw = await this._runPowerShellBase64(
        this.ctlScriptPath,
        ['-Action', 'disable'],
        'VDD_RES:',
        15000
      );

      const topology = classifyDisplayTopology(raw);
      this.lastTopology = topology;
      if (!topology.isVirtualActive) {
        this.enabledBySession = false;
      }
      return {
        ok: Boolean(raw.ok && !topology.isVirtualActive),
        error: raw.ok ? '' : (raw.message || raw.error || 'disable_failed'),
        ...topology
      };
    });
  }

  async setupAndEnable() {
    if (this.mockMode) {
      this.mockState.driverInstalled = true;
      this.mockState.taskRegistered = true;
      return this.enable();
    }

    const setupRes = await this._enqueue(() =>
      this._runPowerShellBase64(this.setupScriptPath, [], 'VDD_SETUP:', 90000)
    );
    if (!setupRes || !setupRes.ok) {
      const current = await this.getStatus();
      return {
        ...current,
        ok: false,
        error: setupRes?.error || 'setup_failed'
      };
    }
    return this.enable();
  }

  /**
   * 伺服器優雅退場時自動收回虛擬副螢幕恢復單螢幕（絕不影響真實外接投影機）
   */
  async shutdownRestoreIfNeeded() {
    if (!this.enabledBySession && (!this.lastTopology || !this.lastTopology.isVirtualActive)) {
      return { ok: true, skipped: true };
    }
    try {
      return await this.disable();
    } catch {
      return { ok: false };
    }
  }
}
