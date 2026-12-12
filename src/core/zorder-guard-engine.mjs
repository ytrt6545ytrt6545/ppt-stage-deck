// Z-Order 哨兵引擎：管理 scripts/zorder-guard-worker.ps1 常駐行程。
// 介面極簡：start() / updateBounds(screen) / getStatus() / shutdown()，事件以 'event' 對外廣播。
import { spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import readline from 'node:readline';
import {
  parseGuardLine,
  shouldArmGuard,
  guardBoundsOf,
  createGuardState,
  reduceGuardEvent
} from './zorder-guard-logic.mjs';

export class ZOrderGuardEngine extends EventEmitter {
  constructor({ workerScriptPath, mockMode = false, titles = null, readyTimeoutMs = 15000 } = {}) {
    super();
    this.workerScriptPath = workerScriptPath;
    this.mockMode = mockMode;
    this.titles = titles;
    this.readyTimeoutMs = readyTimeoutMs;
    this.proc = null;
    this.readyPromise = null;
    this.stopped = false;
    this.state = createGuardState();
  }

  get supported() {
    return !this.mockMode && process.platform === 'win32';
  }

  async start() {
    if (!this.supported || this.stopped) return { ok: false, skipped: true };
    if (this.readyPromise) return this.readyPromise;

    this.readyPromise = new Promise((resolve) => {
      const env = { ...process.env };
      if (this.titles) env.GUARD_TITLES = this.titles.join('|');
      const proc = spawn('powershell.exe', [
        '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', this.workerScriptPath
      ], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true, env });
      this.proc = proc;
      proc.stdin.on('error', () => { });
      proc.stderr.on('data', (d) => {
        const t = d.toString('utf8').trim();
        if (t) console.error('[ZOrderGuard Worker Error]', t);
      });
      const timer = setTimeout(() => resolve({ ok: false, error: 'ready-timeout' }), this.readyTimeoutMs);
      if (typeof timer.unref === 'function') timer.unref();

      const rl = readline.createInterface({ input: proc.stdout });
      rl.on('line', (line) => {
        const evt = parseGuardLine(line);
        if (!evt) return;
        if (evt.type === 'READY') {
          clearTimeout(timer);
          this.state = { ...this.state, running: true };
          resolve({ ok: true, hooks: evt.hooks === true });
          return;
        }
        this.state = reduceGuardEvent(this.state, evt);
        this.emit('event', evt, this.state);
      });
      proc.on('exit', () => {
        clearTimeout(timer);
        this.proc = null;
        this.readyPromise = null;
        this.state = { ...this.state, running: false, armed: false };
        resolve({ ok: false, error: 'exited' });
      });
    });
    return this.readyPromise;
  }

  send(line) {
    if (!this.proc || !this.proc.stdin.writable) return false;
    try { this.proc.stdin.write(`${line}\n`); return true; } catch { return false; }
  }

  /** 舞台螢幕改變（或首次就緒）時呼叫；非獨立第二螢幕則自動解除武裝。 */
  updateBounds(screen) {
    if (!shouldArmGuard(screen)) return this.disarm();
    const b = guardBoundsOf(screen);
    this.send(`BOUNDS ${b.x} ${b.y} ${b.width} ${b.height}`);
    this.state = { ...this.state, armed: true };
    return this.send('ARM');
  }

  disarm() {
    this.state = { ...this.state, armed: false, covered: false, unbeatable: false, offender: null };
    return this.send('DISARM');
  }

  requestStatus() {
    return this.send('STATUS');
  }

  getStatus() {
    return { ...this.state };
  }

  async shutdown() {
    this.stopped = true;
    const proc = this.proc;
    if (!proc) return;
    this.send('EXIT');
    await new Promise((resolve) => {
      const t = setTimeout(() => { try { proc.kill(); } catch { } resolve(); }, 1500);
      proc.once('exit', () => { clearTimeout(t); resolve(); });
    });
  }
}
