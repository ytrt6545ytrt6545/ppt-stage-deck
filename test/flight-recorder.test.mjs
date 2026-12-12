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
  const srv = await createPptStageServer({ port: 0, mockPpt: true, logsDir, amrtfCuesPath, webCuesPath, blackboxPostRollMs: 0 });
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

    // 4. 右上角「抓問題」與暫停鈕存在
    const html = fs.readFileSync(path.resolve('public/index.html'), 'utf8');
    assert.match(html, /id="btnCaptureDiagnostics"/);
    assert.match(html, /id="btnBlackboxPause"/);

    // 5. 黑盒子一鍵打包：失敗要求與狀態變化都必須進時間軸
    const post = (url, body) => fetch(`${baseUrl}${url}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: typeof body === 'string' ? body : JSON.stringify(body)
    }).then((r) => r.json());
    await post('/api/amrtf/settings', 'not-json');

    const paused = await post('/api/diagnostics/blackbox', { paused: true });
    assert.equal(paused.paused, true);
    const resumed = await post('/api/diagnostics/blackbox', { paused: false });
    assert.equal(resumed.paused, false);

    const pack = await post('/api/diagnostics/pack', {});
    assert.equal(pack.ok, true);
    assert.equal(fs.existsSync(pack.zip), true);
    const report = fs.readFileSync(path.join(pack.dir, '報告.md'), 'utf8');
    assert.match(report, /REQUEST_FAILED/);
    assert.match(report, /WINDOW_ERROR/);
    assert.match(report, /\[state\] CHANGED/);
    assert.equal(fs.existsSync(path.join(pack.dir, '原始資料', 'state.json')), true);
    assert.equal(fs.existsSync(path.join(pack.dir, '原始資料', 'events.jsonl')), true);

    const noted = await post('/api/diagnostics/pack/note', { id: pack.id, note: '第三頁沒聲音' });
    assert.equal(noted.ok, true);
    const latest = fs.readFileSync(path.join(logsDir, '抓問題', '最新', '報告.md'), 'utf8');
    assert.match(latest, /第三頁沒聲音/);
    assert.equal((await post('/api/diagnostics/pack/note', { id: '../x', note: 'x' })).ok, false);
  } finally {
    await srv.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
