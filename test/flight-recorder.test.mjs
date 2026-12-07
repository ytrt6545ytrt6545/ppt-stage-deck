import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { FlightRecorder } from '../src/core/flight-recorder.mjs';
import { createPptStageServer } from '../server.mjs';

test('FlightRecorder: writes JSONL runtime logs and prunes logs/snapshots older than retentionDays', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'flight-recorder-unit-'));
  try {
    const oldLog = path.join(tmpDir, 'runtime-2020-01-01.jsonl');
    const oldSnap = path.join(tmpDir, 'snapshots', 'diag-20200101-000000');
    fs.mkdirSync(oldSnap, { recursive: true });
    fs.writeFileSync(oldLog, '{"old":true}\n', 'utf8');
    fs.writeFileSync(path.join(oldSnap, 'report.json'), '{}', 'utf8');

    const tenDaysAgo = new Date(Date.now() - 10 * 24 * 60 * 60 * 1000);
    fs.utimesSync(oldLog, tenDaysAgo, tenDaysAgo);
    fs.utimesSync(oldSnap, tenDaysAgo, tenDaysAgo);

    const recorder = new FlightRecorder({ logsDir: tmpDir, retentionDays: 7 });
    assert.equal(fs.existsSync(oldLog), false, '超過 7 天的舊日誌必須自動清理');
    assert.equal(fs.existsSync(oldSnap), false, '超過 7 天的舊診斷快照必須自動清理');

    recorder.record('action', 'TEST_EVT', { ok: true }, 'info');
    recorder.record('client', 'TEST_ERR', { msg: 'boom' }, 'error');

    assert.equal(recorder.errorCount, 1);
    const files = fs.readdirSync(tmpDir).filter((f) => f.startsWith('runtime-') && f.endsWith('.jsonl'));
    assert.equal(files.length, 1);
    const lines = fs.readFileSync(path.join(tmpDir, files[0]), 'utf8').trim().split('\n');
    assert.equal(lines.length, 2);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Diagnostics Server Integration: /api/diagnostics/live, /client-log & one-click /snapshot bundle', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ppt-diag-int-'));
  const logsDir = path.join(tmpDir, 'logs');
  const amrtfCuesPath = path.join(tmpDir, 'amrtf-cues.json');
  const webCuesPath = path.join(tmpDir, 'web-cues.json');
  const srv = await createPptStageServer({ port: 0, mockPpt: true, logsDir, amrtfCuesPath, webCuesPath });
  const baseUrl = `http://127.0.0.1:${srv.port}`;

  try {
    // 1. 執行一個大慈恩送預覽操作 + 回報一筆前端異常
    await fetch(`${baseUrl}/api/amrtf-cues`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ seriesId: 'ggl', lessonInput: '500', sendToPvw: true })
    });
    const clientLogRes = await fetch(`${baseUrl}/api/diagnostics/client-log`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ category: 'client', event: 'WINDOW_ERROR', detail: { message: 'sample err' }, level: 'error' })
    }).then((r) => r.json());
    assert.equal(clientLogRes.ok, true);

    // 2. 讀取即時觀測端點
    const live = await fetch(`${baseUrl}/api/diagnostics/live`).then((r) => r.json());
    assert.equal(live.ok, true);
    assert.ok(live.errorCount >= 1);
    assert.ok(live.amrtf.pvwCueId);
    assert.ok(live.recentEvents.some((e) => e.event === 'WINDOW_ERROR'));

    // 3. 觸發一鍵抓證快照並驗證實體檔案產出
    const snap = await fetch(`${baseUrl}/api/diagnostics/snapshot`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ note: 'unit_test_snapshot' })
    }).then((r) => r.json());
    assert.equal(snap.ok, true);
    assert.ok(snap.files.includes('report.json'));
    assert.ok(snap.files.includes('recent-events.jsonl'));
    assert.ok(snap.files.includes('pvw-live.jpg'));
    assert.equal(fs.existsSync(path.join(snap.dir, 'report.json')), true);
    assert.equal(fs.existsSync(path.join(snap.dir, 'recent-events.jsonl')), true);
    assert.equal(fs.existsSync(path.join(snap.dir, 'pvw-live.jpg')), true);

    // 4. 確認右上角極簡「🩺 開始抓」按鈕存在
    const html = fs.readFileSync(path.resolve('public/index.html'), 'utf8');
    assert.match(html, /id="btnCaptureDiagnostics"/);

    // 5. 區間抓證閉環：開始抓 ➔ 執行滾輪與設定操作 ➔ 結束抓 ➔ 驗證前後對照與乾淨時間軸檔案
    const startRes = await fetch(`${baseUrl}/api/diagnostics/trace/start`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ note: 'repro_sequence' })
    }).then((r) => r.json());
    assert.equal(startRes.ok, true);
    assert.equal(startRes.active, true);

    await fetch(`${baseUrl}/api/amrtf/settings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ target: 'pvw', theme: 'warm' })
    });
    await fetch(`${baseUrl}/api/amrtf/scroll`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ target: 'pvw', deltaY: 240 })
    });

    const stDuring = await fetch(`${baseUrl}/api/diagnostics/trace/status`).then((r) => r.json());
    assert.equal(stDuring.active, true);
    assert.ok(stDuring.eventCount >= 3);

    const stopRes = await fetch(`${baseUrl}/api/diagnostics/trace/stop`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ note: 'repro_done' })
    }).then((r) => r.json());
    assert.equal(stopRes.ok, true);
    assert.equal(stopRes.active, false);
    assert.ok(stopRes.files.includes('trace-summary.json'));
    assert.ok(stopRes.files.includes('trace-events.jsonl'));
    assert.ok(stopRes.files.includes('before-pvw.jpg'));
    assert.ok(stopRes.files.includes('after-pvw.jpg'));

    const traceLines = fs.readFileSync(path.join(stopRes.dir, 'trace-events.jsonl'), 'utf8').trim().split('\n');
    assert.ok(traceLines.some((l) => l.includes('"event":"SETTINGS"')));
    assert.ok(traceLines.some((l) => l.includes('"event":"SCROLL"')));
  } finally {
    await srv.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
