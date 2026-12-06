// ============================================================================
// 🩺 FlightRecorder (黑盒子飛行紀錄器 · 0-DOM)
// 職責：
// 1. 統一收錄前後端時間軸事件（JSONL 每日日誌，7 天自動輪替、單檔上限 5MB）
// 2. 提供即時觀測摘要 (/api/diagnostics/live)
// 3. 一鍵打包診斷快照 (/api/diagnostics/snapshot)：狀態機 + 時間軸 + PGM/PVW 截圖
// ============================================================================

import fs from 'fs';
import path from 'path';

function pad2(n) {
  return String(n).padStart(2, '0');
}

function formatDateTag(d = new Date()) {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

function formatSnapshotStamp(d = new Date()) {
  return `${d.getFullYear()}${pad2(d.getMonth() + 1)}${pad2(d.getDate())}-${pad2(d.getHours())}${pad2(d.getMinutes())}${pad2(d.getSeconds())}`;
}

function safeClone(val, depth = 0) {
  if (val === null || val === undefined) return val;
  if (depth > 4) return '[MaxDepth]';
  if (typeof val === 'string') return val.length > 600 ? `${val.slice(0, 600)}…` : val;
  if (typeof val === 'number' || typeof val === 'boolean') return val;
  if (val instanceof Error) {
    return { name: val.name, message: val.message, stack: (val.stack || '').slice(0, 800) };
  }
  if (Array.isArray(val)) {
    return val.slice(0, 40).map((item) => safeClone(item, depth + 1));
  }
  if (typeof val === 'object') {
    const out = {};
    const keys = Object.keys(val).slice(0, 40);
    for (const k of keys) {
      if (k === 'buffer' || k === 'lastFrameBuffer') {
        out[k] = '[BinaryOmitted]';
      } else {
        out[k] = safeClone(val[k], depth + 1);
      }
    }
    return out;
  }
  return String(val);
}

export class FlightRecorder {
  constructor({
    logsDir,
    retentionDays = 7,
    maxFileBytes = 5 * 1024 * 1024,
    maxMemoryEvents = 400
  } = {}) {
    this.logsDir = logsDir || path.resolve('logs');
    this.snapshotsDir = path.join(this.logsDir, 'snapshots');
    this.retentionDays = Math.max(1, Number(retentionDays) || 7);
    this.maxFileBytes = Math.max(256 * 1024, Number(maxFileBytes) || 5 * 1024 * 1024);
    this.maxMemoryEvents = Math.max(50, Number(maxMemoryEvents) || 400);

    this.startedAt = Date.now();
    this.events = [];
    this.errorCount = 0;
    this.warnCount = 0;
    this.activeTrace = null;
    this._traceAutoStopTimer = null;

    this._ensureDirs();
    this.pruneOldLogs();
  }

  _ensureDirs() {
    try {
      fs.mkdirSync(this.logsDir, { recursive: true });
      fs.mkdirSync(this.snapshotsDir, { recursive: true });
    } catch {}
  }

  _getCurrentLogPath(now = new Date()) {
    const base = path.join(this.logsDir, `runtime-${formatDateTag(now)}.jsonl`);
    try {
      if (fs.existsSync(base) && fs.statSync(base).size >= this.maxFileBytes) {
        const rotated = path.join(this.logsDir, `runtime-${formatDateTag(now)}-${formatSnapshotStamp(now)}.jsonl`);
        fs.renameSync(base, rotated);
      }
    } catch {}
    return base;
  }

  pruneOldLogs(nowMs = Date.now()) {
    const cutoffMs = nowMs - this.retentionDays * 24 * 60 * 60 * 1000;
    try {
      if (fs.existsSync(this.logsDir)) {
        for (const entry of fs.readdirSync(this.logsDir, { withFileTypes: true })) {
          if (!entry.isFile() || !entry.name.startsWith('runtime-') || !entry.name.endsWith('.jsonl')) continue;
          const full = path.join(this.logsDir, entry.name);
          try {
            const st = fs.statSync(full);
            if (st.mtimeMs < cutoffMs) fs.unlinkSync(full);
          } catch {}
        }
      }
      if (fs.existsSync(this.snapshotsDir)) {
        for (const entry of fs.readdirSync(this.snapshotsDir, { withFileTypes: true })) {
          if (!entry.isDirectory() || (!entry.name.startsWith('diag-') && !entry.name.startsWith('trace-'))) continue;
          const full = path.join(this.snapshotsDir, entry.name);
          try {
            const st = fs.statSync(full);
            if (st.mtimeMs < cutoffMs) fs.rmSync(full, { recursive: true, force: true });
          } catch {}
        }
      }
    } catch {}
  }

  record(category, event, detail = {}, level = 'info') {
    const now = new Date();
    const safeLevel = ['info', 'warn', 'error'].includes(level) ? level : 'info';
    if (safeLevel === 'error') this.errorCount += 1;
    else if (safeLevel === 'warn') this.warnCount += 1;

    const entry = {
      ts: now.getTime(),
      iso: now.toISOString(),
      level: safeLevel,
      category: String(category || 'system'),
      event: String(event || 'event'),
      detail: safeClone(detail)
    };

    this.events.push(entry);
    if (this.events.length > this.maxMemoryEvents) {
      this.events.shift();
    }

    if (this.activeTrace && this.activeTrace.events.length < 2000) {
      this.activeTrace.events.push(entry);
      if (safeLevel === 'error') this.activeTrace.errorCount += 1;
      else if (safeLevel === 'warn') this.activeTrace.warnCount += 1;
    }

    try {
      this._ensureDirs();
      const logFile = this._getCurrentLogPath(now);
      fs.appendFileSync(logFile, `${JSON.stringify(entry)}\n`, 'utf8');
    } catch {}

    return entry;
  }

  getRecentEvents(limit = 50) {
    const n = Math.max(1, Math.min(this.maxMemoryEvents, Number(limit) || 50));
    return this.events.slice(-n);
  }

  getLiveSummary({
    state = null,
    screen = null,
    amrtfStatus = null,
    webStageStatus = null,
    wsClientCount = 0,
    systemHealth = null
  } = {}) {
    const mem = process.memoryUsage();
    return {
      ok: true,
      startedAt: new Date(this.startedAt).toISOString(),
      uptimeSec: Math.round((Date.now() - this.startedAt) / 1000),
      pid: process.pid,
      memoryMB: {
        rss: Math.round((mem.rss / 1024 / 1024) * 10) / 10,
        heapUsed: Math.round((mem.heapUsed / 1024 / 1024) * 10) / 10
      },
      wsClientCount: Number(wsClientCount) || 0,
      eventCount: this.events.length,
      warnCount: this.warnCount,
      errorCount: this.errorCount,
      outputMode: state?.outputMode || 'unknown',
      pgmActiveId: state?.activeMedia?.id || state?.pgm?.deckId || null,
      pvwActiveId: state?.pvwMedia?.id || state?.pvw?.deckId || null,
      screen: safeClone(screen),
      amrtf: {
        pgmConnected: Boolean(amrtfStatus?.state?.pgm?.screenConnected),
        pgmCueId: amrtfStatus?.state?.pgm?.activeCueId || null,
        pgmPlaying: Boolean(amrtfStatus?.state?.pgm?.isPlaying),
        pgmFrameSeq: Number(amrtfStatus?.state?.pgm?.frameSeq) || 0,
        pvwConnected: Boolean(amrtfStatus?.state?.pvw?.screenConnected),
        pvwCueId: amrtfStatus?.state?.pvw?.activeCueId || null,
        pvwPlaying: Boolean(amrtfStatus?.state?.pvw?.isPlaying),
        pvwFrameSeq: Number(amrtfStatus?.state?.pvw?.frameSeq) || 0
      },
      webStage: {
        connected: Boolean(webStageStatus?.state?.connected),
        visible: Boolean(webStageStatus?.state?.visible),
        activeCueId: webStageStatus?.state?.activeCueId || null
      },
      ...(systemHealth ? { systemHealth: safeClone(systemHealth) } : {}),
      recentEvents: this.getRecentEvents(50)
    };
  }

  captureSnapshot({
    note = '',
    state = null,
    screen = null,
    amrtfStatus = null,
    webStageStatus = null,
    wsClientCount = 0,
    pgmFrame = null,
    pvwFrame = null,
    systemHealth = null
  } = {}) {
    this._ensureDirs();
    const now = new Date();
    const baseId = `diag-${formatSnapshotStamp(now)}`;
    let snapId = baseId;
    let snapDir = path.join(this.snapshotsDir, snapId);
    let suffix = 1;
    while (fs.existsSync(snapDir)) {
      snapId = `${baseId}-${suffix++}`;
      snapDir = path.join(this.snapshotsDir, snapId);
    }
    fs.mkdirSync(snapDir, { recursive: true });

    const recent = this.getRecentEvents(250);
    const files = [];

    const report = {
      id: snapId,
      capturedAt: now.toISOString(),
      note: String(note || '').slice(0, 500),
      summary: this.getLiveSummary({ state, screen, amrtfStatus, webStageStatus, wsClientCount, systemHealth }),
      ...(systemHealth ? { systemHealth: safeClone(systemHealth) } : {}),
      state: safeClone(state),
      amrtfStatus: safeClone(amrtfStatus),
      webStageStatus: safeClone(webStageStatus)
    };

    fs.writeFileSync(path.join(snapDir, 'report.json'), JSON.stringify(report, null, 2), 'utf8');
    files.push('report.json');

    const eventsText = recent.map((e) => JSON.stringify(e)).join('\n') + (recent.length ? '\n' : '');
    fs.writeFileSync(path.join(snapDir, 'recent-events.jsonl'), eventsText, 'utf8');
    files.push('recent-events.jsonl');

    if (pgmFrame && Buffer.isBuffer(pgmFrame.buffer) && pgmFrame.buffer.length > 0) {
      fs.writeFileSync(path.join(snapDir, 'pgm-live.jpg'), pgmFrame.buffer);
      files.push('pgm-live.jpg');
    }
    if (pvwFrame && Buffer.isBuffer(pvwFrame.buffer) && pvwFrame.buffer.length > 0) {
      fs.writeFileSync(path.join(snapDir, 'pvw-live.jpg'), pvwFrame.buffer);
      files.push('pvw-live.jpg');
    }

    this.record('diagnostics', 'SNAPSHOT_CAPTURED', { id: snapId, files, note: report.note });

    return {
      ok: true,
      id: snapId,
      dir: snapDir,
      relativeDir: path.join('logs', 'snapshots', snapId),
      files,
      eventCount: recent.length,
      errorCount: this.errorCount
    };
  }

  getTraceStatus() {
    if (!this.activeTrace) {
      return { ok: true, active: false, id: null, startedAt: null, elapsedSec: 0, eventCount: 0 };
    }
    return {
      ok: true,
      active: true,
      id: this.activeTrace.id,
      startedAt: new Date(this.activeTrace.startedAt).toISOString(),
      elapsedSec: Math.max(0, Math.floor((Date.now() - this.activeTrace.startedAt) / 1000)),
      eventCount: this.activeTrace.events.length,
      errorCount: this.activeTrace.errorCount
    };
  }

  startTrace({
    note = '',
    state = null,
    screen = null,
    amrtfStatus = null,
    webStageStatus = null,
    wsClientCount = 0,
    pgmFrame = null,
    pvwFrame = null,
    systemHealth = null,
    maxDurationMs = 10 * 60 * 1000,
    onAutoStop = null
  } = {}) {
    if (this.activeTrace) {
      return { ...this.getTraceStatus(), alreadyActive: true };
    }
    this._ensureDirs();
    const now = new Date();
    const baseId = `trace-${formatSnapshotStamp(now)}`;
    let traceId = baseId;
    let traceDir = path.join(this.snapshotsDir, traceId);
    let suffix = 1;
    while (fs.existsSync(traceDir)) {
      traceId = `${baseId}-${suffix++}`;
      traceDir = path.join(this.snapshotsDir, traceId);
    }
    fs.mkdirSync(traceDir, { recursive: true });

    const files = [];
    if (pgmFrame && Buffer.isBuffer(pgmFrame.buffer) && pgmFrame.buffer.length > 0) {
      fs.writeFileSync(path.join(traceDir, 'before-pgm.jpg'), pgmFrame.buffer);
      files.push('before-pgm.jpg');
    }
    if (pvwFrame && Buffer.isBuffer(pvwFrame.buffer) && pvwFrame.buffer.length > 0) {
      fs.writeFileSync(path.join(traceDir, 'before-pvw.jpg'), pvwFrame.buffer);
      files.push('before-pvw.jpg');
    }

    this.activeTrace = {
      id: traceId,
      dir: traceDir,
      relativeDir: path.join('logs', 'snapshots', traceId),
      startedAt: now.getTime(),
      note: String(note || '').slice(0, 500),
      files,
      events: [],
      errorCount: 0,
      warnCount: 0,
      beforeSummary: this.getLiveSummary({ state, screen, amrtfStatus, webStageStatus, wsClientCount, systemHealth }),
      beforeState: safeClone(state)
    };

    this.record('diagnostics', 'TRACE_STARTED', { id: traceId, note: this.activeTrace.note });

    if (this._traceAutoStopTimer) {
      clearTimeout(this._traceAutoStopTimer);
      this._traceAutoStopTimer = null;
    }
    const safeMax = Math.max(5000, Number(maxDurationMs) || 10 * 60 * 1000);
    this._traceAutoStopTimer = setTimeout(() => {
      this._traceAutoStopTimer = null;
      if (!this.activeTrace) return;
      if (typeof onAutoStop === 'function') {
        try { onAutoStop(); } catch {}
      } else {
        this.stopTrace({ autoStopped: true });
      }
    }, safeMax);
    if (typeof this._traceAutoStopTimer.unref === 'function') {
      this._traceAutoStopTimer.unref();
    }

    return this.getTraceStatus();
  }

  stopTrace({
    note = '',
    state = null,
    screen = null,
    amrtfStatus = null,
    webStageStatus = null,
    wsClientCount = 0,
    pgmFrame = null,
    pvwFrame = null,
    systemHealth = null,
    autoStopped = false
  } = {}) {
    if (this._traceAutoStopTimer) {
      clearTimeout(this._traceAutoStopTimer);
      this._traceAutoStopTimer = null;
    }
    if (!this.activeTrace) {
      return { ok: false, active: false, error: '目前沒有進行中的區間抓證' };
    }

    const trace = this.activeTrace;
    const endedAt = Date.now();
    this.record('diagnostics', 'TRACE_STOPPED', {
      id: trace.id,
      durationMs: endedAt - trace.startedAt,
      eventCount: trace.events.length,
      autoStopped: Boolean(autoStopped)
    });

    this.activeTrace = null;

    const files = [...trace.files];
    if (pgmFrame && Buffer.isBuffer(pgmFrame.buffer) && pgmFrame.buffer.length > 0) {
      fs.writeFileSync(path.join(trace.dir, 'after-pgm.jpg'), pgmFrame.buffer);
      files.push('after-pgm.jpg');
    }
    if (pvwFrame && Buffer.isBuffer(pvwFrame.buffer) && pvwFrame.buffer.length > 0) {
      fs.writeFileSync(path.join(trace.dir, 'after-pvw.jpg'), pvwFrame.buffer);
      files.push('after-pvw.jpg');
    }

    const eventsText = trace.events.map((e) => JSON.stringify(e)).join('\n') + (trace.events.length ? '\n' : '');
    fs.writeFileSync(path.join(trace.dir, 'trace-events.jsonl'), eventsText, 'utf8');
    files.push('trace-events.jsonl');

    const summary = {
      id: trace.id,
      startedAt: new Date(trace.startedAt).toISOString(),
      endedAt: new Date(endedAt).toISOString(),
      durationMs: endedAt - trace.startedAt,
      autoStopped: Boolean(autoStopped),
      note: String(note || trace.note || '').slice(0, 500),
      eventCount: trace.events.length,
      errorCount: trace.errorCount,
      warnCount: trace.warnCount,
      files,
      before: {
        outputMode: trace.beforeSummary?.outputMode,
        pgmActiveId: trace.beforeSummary?.pgmActiveId,
        pvwActiveId: trace.beforeSummary?.pvwActiveId,
        amrtf: trace.beforeSummary?.amrtf,
        ...(trace.beforeSummary?.systemHealth ? { systemHealth: trace.beforeSummary.systemHealth } : {}),
        state: trace.beforeState
      },
      after: {
        summary: this.getLiveSummary({ state, screen, amrtfStatus, webStageStatus, wsClientCount, systemHealth }),
        ...(systemHealth ? { systemHealth: safeClone(systemHealth) } : {}),
        state: safeClone(state)
      }
    };
    fs.writeFileSync(path.join(trace.dir, 'trace-summary.json'), JSON.stringify(summary, null, 2), 'utf8');
    files.push('trace-summary.json');

    return {
      ok: true,
      active: false,
      id: trace.id,
      dir: trace.dir,
      relativeDir: trace.relativeDir,
      files,
      durationMs: endedAt - trace.startedAt,
      eventCount: trace.events.length,
      errorCount: trace.errorCount,
      autoStopped: Boolean(autoStopped)
    };
  }
}
