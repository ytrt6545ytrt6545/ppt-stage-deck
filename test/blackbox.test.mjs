import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { Blackbox } from '../src/core/blackbox.mjs';
import { buildReport, diffSummary, summarizeState } from '../src/core/blackbox-logic.mjs';
import { FlightRecorder } from '../src/core/flight-recorder.mjs';
import { writeZip } from '../src/core/zip-writer.mjs';

function readZip(zipPath) {
  const buf = fs.readFileSync(zipPath);
  const end = buf.length - 22;
  let at = buf.readUInt32LE(end + 16);
  const out = {};
  for (let i = 0; i < buf.readUInt16LE(end + 10); i += 1) {
    const size = buf.readUInt32LE(at + 20);
    const nameLen = buf.readUInt16LE(at + 28);
    const local = buf.readUInt32LE(at + 42);
    const name = buf.toString('utf8', at + 46, at + 46 + nameLen);
    const dataAt = local + 30 + buf.readUInt16LE(local + 26);
    out[name] = zlib.inflateRawSync(buf.subarray(dataAt, dataAt + size));
    at += 46 + nameLen;
  }
  return out;
}

test('Blackbox 純邏輯：狀態只記變化、報告列出錯誤與偏慢項目', () => {
  const state = { outputMode: 'PPT', pgm: { deckId: 'a', currentSlide: 1, totalSlides: 3, clickIndex: 0 } };
  const first = summarizeState(state);
  assert.deepEqual(diffSummary(first, summarizeState(state)), {});
  state.pgm.currentSlide = 2;
  assert.deepEqual(Object.keys(diffSummary(first, summarizeState(state))), ['PGM']);

  const report = buildReport({
    id: 'x',
    pressedAt: Date.now(),
    events: [
      { ts: Date.now(), level: 'info', category: 'action', event: 'SLOW_ONE', detail: { ms: 3000 } },
      { ts: Date.now(), level: 'info', category: 'action', event: 'FAST_ONE', detail: { ms: 5 } }
    ]
  });
  const problemSection = report.split('## 按下當時的狀態')[0];
  assert.match(problemSection, /SLOW_ONE/);
  assert.doesNotMatch(problemSection, /FAST_ONE/);
});

test('Blackbox zip：中文檔名可解回原內容', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'blackbox-zip-'));
  try {
    const zip = path.join(tmp, 'a.zip');
    writeZip(zip, [{ name: '原始資料/報告.md', data: Buffer.from('內容') }]);
    assert.equal(readZip(zip)['原始資料/報告.md'].toString('utf8'), '內容');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('Blackbox 打包：只留最近 5 分鐘事件、舊包超過上限自動清掉、暫停狀態會記住', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'blackbox-pack-'));
  try {
    const recorder = new FlightRecorder({ logsDir: tmp });
    const options = { recorder, logsDir: tmp, workerScriptPath: 'unused.ps1', postRollMs: 0, keep: 2 };
    const box = new Blackbox(options);
    recorder.record('action', 'TOO_OLD').ts -= 6 * 60 * 1000;
    recorder.record('action', 'RECENT');

    const context = async () => ({ env: {}, state: { outputMode: 'PPT' } });
    const packs = [];
    for (let i = 0; i < 3; i += 1) packs.push(await box.pack(context));

    const last = packs.at(-1);
    const names = Object.keys(readZip(last.zip));
    assert.ok(names.includes('報告.md'));
    const events = readZip(last.zip)['原始資料/events.jsonl'].toString('utf8');
    assert.match(events, /RECENT/);
    assert.doesNotMatch(events, /TOO_OLD/);
    assert.equal(fs.existsSync(packs[0].dir), false);
    assert.equal(fs.existsSync(packs[0].zip), false);
    assert.equal(fs.existsSync(packs[1].dir), true);

    box.setPaused(true);
    assert.equal(new Blackbox(options).getStatus().paused, true);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
