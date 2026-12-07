// ============================================================================
// 🔊 SystemAudioRecorder (Windows 原生 WASAPI Loopback 一鍵靜默錄音管理模組 · 0-DOM)
// 支援「純本機系統聲音」與「系統聲音 ＋ 麥克風」零彈窗直錄為標準 .wav
// ============================================================================

import fs from 'fs';
import path from 'path';
import { spawn } from 'child_process';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export function sanitizeRecordingWavName(rawName, fallbackPrefix = '系統錄音') {
  let base = path.basename(String(rawName || ''))
    .replace(/[<>:"/\\|?*\x00-\x1F]/g, '_')
    .replace(/^\.+/, '')
    .trim();
  if (!base) {
    base = `${fallbackPrefix}_${Date.now()}`;
  }
  base = base.replace(/\.(webm|mp3|wav|m4a|ogg|aac|flac)$/i, '').trim() || `${fallbackPrefix}_${Date.now()}`;
  return `${base.slice(0, 80)}.wav`;
}

export class SystemAudioRecorder {
  constructor({ recordingsDir, scriptPath = null, mockMode = false, onLevel = null } = {}) {
    this.recordingsDir = recordingsDir;
    this.scriptPath = scriptPath || path.resolve(__dirname, '..', '..', 'scripts', 'wasapi-loopback-recorder.ps1');
    this.mockMode = Boolean(mockMode);
    this.onLevel = typeof onLevel === 'function' ? onLevel : null;
    this.proc = null;
    this.activeSession = null;
    this.lastLevel = 0;
  }

  getStatus() {
    if (!this.activeSession) {
      return { active: false, mode: null, fileName: null, level: 0, startedAt: 0 };
    }
    return {
      active: true,
      mode: this.activeSession.mode,
      fileName: this.activeSession.fileName,
      level: this.lastLevel,
      startedAt: this.activeSession.startedAt
    };
  }

  async start({ fileName = '', mode = 'system' } = {}) {
    if (this.activeSession) {
      throw new Error('系統錄音正在進行中，請先停止目前錄音');
    }
    const safeMode = mode === 'system_plus_mic' ? 'system_plus_mic' : 'system';
    const safeFileName = sanitizeRecordingWavName(fileName, safeMode === 'system_plus_mic' ? '系統混音' : '系統錄音');
    if (!fs.existsSync(this.recordingsDir)) {
      fs.mkdirSync(this.recordingsDir, { recursive: true });
    }
    const resolvedRoot = path.resolve(this.recordingsDir);
    const outPath = path.resolve(this.recordingsDir, safeFileName);
    if (!outPath.startsWith(resolvedRoot + path.sep)) {
      throw new Error('不合法的錄音檔案路徑');
    }

    if (this.mockMode) {
      this.activeSession = {
        mode: safeMode,
        fileName: safeFileName,
        outPath,
        startedAt: Date.now()
      };
      this.lastLevel = 42;
      if (this.onLevel) this.onLevel(42);
      return this.getStatus();
    }

    if (!fs.existsSync(this.scriptPath)) {
      throw new Error('找不到 WASAPI 系統錄音引擎腳本');
    }

    return new Promise((resolve, reject) => {
      const child = spawn(
        'powershell.exe',
        [
          '-NoProfile',
          '-ExecutionPolicy', 'Bypass',
          '-File', this.scriptPath,
          '-OutPath', outPath,
          '-Mode', safeMode
        ],
        { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true }
      );

      let settled = false;
      let stdoutBuf = '';
      let stderrBuf = '';

      const readyTimer = setTimeout(() => {
        if (settled) return;
        settled = true;
        try { child.kill(); } catch {}
        this.proc = null;
        this.activeSession = null;
        reject(new Error(`系統錄音引擎啟動逾時${stderrBuf ? `：${stderrBuf.trim().slice(0, 200)}` : ''}`));
      }, 10000);

      child.stdout.on('data', (chunk) => {
        stdoutBuf += chunk.toString('utf8');
        const lines = stdoutBuf.split(/\r?\n/);
        stdoutBuf = lines.pop() || '';
        for (const rawLine of lines) {
          const line = rawLine.trim();
          if (!line) continue;
          if (line === 'READY' && !settled) {
            settled = true;
            clearTimeout(readyTimer);
            this.proc = child;
            this.activeSession = {
              mode: safeMode,
              fileName: safeFileName,
              outPath,
              startedAt: Date.now()
            };
            this.lastLevel = 0;
            resolve(this.getStatus());
          } else if (line.startsWith('LEVEL:')) {
            const lv = Number(line.slice(6));
            if (Number.isFinite(lv)) {
              this.lastLevel = Math.max(0, Math.min(100, Math.round(lv)));
              if (this.onLevel) this.onLevel(this.lastLevel);
            }
          }
        }
      });

      child.stderr.on('data', (chunk) => {
        stderrBuf += chunk.toString('utf8');
      });

      child.on('error', (err) => {
        if (!settled) {
          settled = true;
          clearTimeout(readyTimer);
          reject(err);
        }
      });

      child.on('exit', (code) => {
        if (!settled) {
          settled = true;
          clearTimeout(readyTimer);
          reject(new Error(`系統錄音引擎啟動失敗 (exit=${code})${stderrBuf ? `：${stderrBuf.trim().slice(0, 200)}` : ''}`));
        }
      });
    });
  }

  async stop() {
    if (!this.activeSession) {
      return { ok: false, error: '目前沒有進行中的系統錄音' };
    }
    const session = this.activeSession;
    this.activeSession = null;
    this.lastLevel = 0;
    if (this.onLevel) this.onLevel(0);

    if (this.mockMode) {
      // 產出合法最小 44-byte WAV 檔供測試驗證
      const header = Buffer.alloc(48);
      header.write('RIFF', 0);
      header.writeUInt32LE(40, 4);
      header.write('WAVE', 8);
      header.write('fmt ', 12);
      header.writeUInt32LE(16, 16);
      header.writeUInt16LE(1, 20);
      header.writeUInt16LE(2, 22);
      header.writeUInt32LE(48000, 24);
      header.writeUInt32LE(192000, 28);
      header.writeUInt16LE(4, 32);
      header.writeUInt16LE(16, 34);
      header.write('data', 36);
      header.writeUInt32LE(4, 40);
      fs.writeFileSync(session.outPath, header);
      return {
        ok: true,
        fileName: session.fileName,
        outPath: session.outPath,
        mode: session.mode,
        bytes: header.length
      };
    }

    const child = this.proc;
    this.proc = null;

    if (child && !child.killed && child.exitCode === null) {
      await new Promise((resolve) => {
        const killTimer = setTimeout(() => {
          try { child.kill(); } catch {}
          resolve();
        }, 5000);
        child.once('exit', () => {
          clearTimeout(killTimer);
          resolve();
        });
        try {
          child.stdin.write('STOP\n');
          child.stdin.end();
        } catch {
          try { child.kill(); } catch {}
        }
      });
    }

    if (!fs.existsSync(session.outPath)) {
      return { ok: false, error: '錄音檔案寫入失敗' };
    }
    const stat = fs.statSync(session.outPath);
    return {
      ok: true,
      fileName: session.fileName,
      outPath: session.outPath,
      mode: session.mode,
      bytes: stat.size
    };
  }

  async shutdown() {
    if (this.activeSession) {
      try { await this.stop(); } catch {}
    } else if (this.proc) {
      try { this.proc.kill(); } catch {}
      this.proc = null;
    }
  }
}
