// 📦 Blackbox：常駐滾動紀錄 ➔ 按一下打包成「資料夾 + zip」
// 畫面由獨立 PowerShell 行程寫入 ring 目錄（暫停 = 結束該行程並清掉畫面，記憶體即刻釋放）
import fs from 'fs';
import path from 'path';
import { spawn } from 'child_process';
import { buildReport, formatStamp, summarizeState } from './blackbox-logic.mjs';
import { writeZip } from './zip-writer.mjs';

const PACK_PREFIX = '抓問題-';
const ID_PATTERN = /^抓問題-\d{8}-\d{6}(-\d+)?$/;

export class Blackbox {
  constructor({
    recorder,
    logsDir,
    workerScriptPath,
    captureEnabled = false,
    intervalMs = 2000,
    frameKeepMs = 60 * 1000,
    eventKeepMs = 5 * 60 * 1000,
    postRollMs = 5000,
    keep = 20
  }) {
    this.recorder = recorder;
    this.workerScriptPath = workerScriptPath;
    this.captureEnabled = Boolean(captureEnabled) && process.platform === 'win32';
    this.intervalMs = intervalMs;
    this.frameKeepMs = frameKeepMs;
    this.eventKeepMs = eventKeepMs;
    this.postRollMs = postRollMs;
    this.keep = keep;
    this.outDir = path.join(logsDir, '抓問題');
    this.ringDir = path.join(logsDir, 'blackbox-ring');
    this.settingsPath = path.join(logsDir, 'blackbox-settings.json');
    this.proc = null;
    this.packing = null;
    this.paused = false;
    try {
      this.paused = Boolean(JSON.parse(fs.readFileSync(this.settingsPath, 'utf8')).paused);
    } catch { }
  }

  getStatus() {
    return { ok: true, paused: this.paused, capturing: Boolean(this.proc), packing: Boolean(this.packing) };
  }

  start() {
    this._clearRing();
    if (!this.paused) this._startWorker();
  }

  setPaused(paused) {
    this.paused = Boolean(paused);
    try { fs.writeFileSync(this.settingsPath, JSON.stringify({ paused: this.paused }), 'utf8'); } catch { }
    if (this.paused) {
      this.stop();
    } else {
      this._startWorker();
    }
    this.recorder.record('diagnostics', this.paused ? 'BLACKBOX_PAUSED' : 'BLACKBOX_RESUMED');
    return this.getStatus();
  }

  stop() {
    const proc = this.proc;
    this.proc = null;
    if (proc) {
      try { proc.kill(); } catch { }
    }
    this._clearRing();
  }

  _clearRing() {
    try { fs.rmSync(this.ringDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }); } catch { }
  }

  _workerArgs(args) {
    return ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', this.workerScriptPath, ...args];
  }

  _startWorker() {
    if (!this.captureEnabled || this.proc) return;
    const proc = spawn('powershell.exe', this._workerArgs([
      '-Mode', 'loop',
      '-OutDir', this.ringDir,
      '-IntervalMs', String(this.intervalMs),
      // 打包前還會多錄 postRoll，保留量需一併加上
      '-KeepMs', String(this.frameKeepMs + this.postRollMs),
      '-ParentPid', String(process.pid)
    ]), { stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true });
    proc.stderr.on('data', (d) => {
      this.recorder.record('diagnostics', 'CAPTURE_WORKER_ERROR', { message: d.toString('utf8').trim() }, 'warn');
    });
    proc.on('error', (err) => {
      this.recorder.record('diagnostics', 'CAPTURE_WORKER_ERROR', { message: err.message }, 'warn');
    });
    proc.on('exit', () => {
      if (this.proc === proc) this.proc = null;
    });
    this.proc = proc;
  }

  _runWorkerOnce(args, timeoutMs = 20000) {
    return new Promise((resolve) => {
      const proc = spawn('powershell.exe', this._workerArgs(args), { stdio: 'ignore', windowsHide: true });
      const timer = setTimeout(() => { try { proc.kill(); } catch { } }, timeoutMs);
      const done = () => { clearTimeout(timer); resolve(); };
      proc.on('exit', done);
      proc.on('error', done);
    });
  }

  // getContext 於多錄完畢後才呼叫，確保狀態與畫面同一時間點
  pack(getContext) {
    if (!this.packing) {
      this.packing = this._pack(getContext).finally(() => { this.packing = null; });
    }
    return this.packing;
  }

  async _pack(getContext) {
    const pressedAt = Date.now();
    this.recorder.record('diagnostics', 'PACK_PRESSED');
    if (this.postRollMs > 0) await new Promise((r) => setTimeout(r, this.postRollMs));

    let id = `${PACK_PREFIX}${formatStamp(pressedAt)}`;
    for (let n = 1; fs.existsSync(path.join(this.outDir, id)); n += 1) {
      id = `${PACK_PREFIX}${formatStamp(pressedAt)}-${n}`;
    }
    const dir = path.join(this.outDir, id);
    const rawDir = path.join(dir, '原始資料');
    const frameDir = path.join(rawDir, '畫面');
    fs.mkdirSync(frameDir, { recursive: true });

    const paused = this.paused;
    if (this.captureEnabled && paused) {
      await this._runWorkerOnce(['-Mode', 'once', '-OutDir', this.ringDir]);
    }

    const frames = [];
    let env = {};
    try {
      env = JSON.parse(fs.readFileSync(path.join(this.ringDir, 'env.json'), 'utf8'));
    } catch { }
    try {
      const since = pressedAt - this.frameKeepMs;
      for (const name of fs.readdirSync(this.ringDir).sort()) {
        const ts = Number(/^f_(\d+)\.jpg$/.exec(name)?.[1]);
        if (!ts || ts < since) continue;
        try {
          fs.copyFileSync(path.join(this.ringDir, name), path.join(frameDir, name));
          frames.push(ts);
        } catch { }
      }
    } catch { }
    if (paused) this._clearRing();
    if (frames.length) {
      await this._runWorkerOnce(['-Mode', 'sheet', '-InDir', frameDir, '-OutFile', path.join(dir, '畫面總覽.jpg')]);
    }

    const context = await getContext();
    const events = this.recorder.events.filter((e) => e.ts >= pressedAt - this.eventKeepMs);
    fs.writeFileSync(path.join(rawDir, 'state.json'), JSON.stringify(context, null, 2), 'utf8');
    fs.writeFileSync(path.join(rawDir, 'events.jsonl'), events.map((e) => `${JSON.stringify(e)}\n`).join(''), 'utf8');

    const reportInput = {
      id,
      pressedAt,
      paused,
      env: { ...(context.env || {}), ...env },
      stateSummary: summarizeState(context.state),
      events,
      frames
    };
    fs.writeFileSync(path.join(rawDir, 'report-input.json'), JSON.stringify(reportInput), 'utf8');
    this._writeReport(dir, reportInput);
    this._publish(id);
    this._prune();
    this.recorder.record('diagnostics', 'PACK_DONE', { id, frames: frames.length, events: events.length });
    return { ok: true, id, dir, zip: `${dir}.zip`, frames: frames.length, eventCount: events.length };
  }

  _writeReport(dir, input) {
    fs.writeFileSync(path.join(dir, '報告.md'), buildReport(input), 'utf8');
  }

  // 產生 zip 並同步到固定位置「最新/」
  _publish(id) {
    const dir = path.join(this.outDir, id);
    const entries = fs.readdirSync(dir, { recursive: true, withFileTypes: true })
      .filter((d) => d.isFile())
      .map((d) => {
        const full = path.join(d.parentPath || d.path, d.name);
        return { name: path.relative(dir, full).replace(/\\/g, '/'), data: fs.readFileSync(full) };
      });
    writeZip(`${dir}.zip`, entries);

    const latest = path.join(this.outDir, '最新');
    try {
      fs.rmSync(latest, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
      fs.cpSync(dir, latest, { recursive: true });
    } catch (err) {
      this.recorder.record('diagnostics', 'PACK_LATEST_FAILED', { message: err.message }, 'warn');
    }
  }

  _listPacks() {
    try {
      return fs.readdirSync(this.outDir, { withFileTypes: true })
        .filter((d) => d.isDirectory() && ID_PATTERN.test(d.name))
        .map((d) => d.name)
        .sort();
    } catch {
      return [];
    }
  }

  _prune() {
    for (const id of this._listPacks().slice(0, -this.keep)) {
      fs.rmSync(path.join(this.outDir, id), { recursive: true, force: true });
      fs.rmSync(path.join(this.outDir, `${id}.zip`), { force: true });
    }
  }

  addNote(id, note) {
    if (!ID_PATTERN.test(String(id))) return { ok: false, error: '無效的編號' };
    const dir = path.join(this.outDir, id);
    const inputPath = path.join(dir, '原始資料', 'report-input.json');
    if (!fs.existsSync(inputPath)) return { ok: false, error: '找不到這份紀錄' };
    const input = JSON.parse(fs.readFileSync(inputPath, 'utf8'));
    input.note = String(note || '').slice(0, 1000);
    fs.writeFileSync(inputPath, JSON.stringify(input), 'utf8');
    this._writeReport(dir, input);
    this._publish(id);
    return { ok: true, id };
  }

  openLocation(id) {
    if (!ID_PATTERN.test(String(id))) return { ok: false, error: '無效的編號' };
    const zip = path.join(this.outDir, `${id}.zip`);
    if (!fs.existsSync(zip)) return { ok: false, error: '找不到這份紀錄' };
    if (this.captureEnabled) {
      spawn('explorer.exe', [`/select,"${zip}"`], { windowsVerbatimArguments: true, stdio: 'ignore', detached: true }).unref();
    }
    return { ok: true, id };
  }
}
