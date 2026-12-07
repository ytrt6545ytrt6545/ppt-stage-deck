import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createPptStageServer } from '../server.mjs';

test('Phase 2 Native Lamrim Query API: page / text / audio queries auto-persist and push directly to PVW', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ppt-lamrim-q-'));
  const webCuesPath = path.join(tmpDir, 'cues.json');
  const srv = await createPptStageServer({ port: 0, mockPpt: true, amrtfAutoConnect: false, webCuesPath });
  const baseUrl = `http://127.0.0.1:${srv.port}`;

  try {
    // 1. 頁碼・行數查詢（南普陀版）➔ 自動建卡並直送 PVW
    const q1 = await fetch(`${baseUrl}/api/lamrim/query`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ course: 'gl1', tab: 'page', p1: '20', l1: '1', p2: '20', l2: '7' })
    }).then((r) => r.json());

    assert.equal(q1.ok, true);
    assert.match(q1.cue.title, /12A 12:27 → 12B 04:00/);
    assert.equal(srv.stateMachine.getState().pvwMedia?.type, 'web');
    assert.equal(srv.stateMachine.getState().pvwMedia?.id, q1.cue.id);

    // 2. 原文文字查詢
    const q2 = await fetch(`${baseUrl}/api/lamrim/query`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ course: 'gl1', tab: 'text', startText: '復次於法', endText: '而正聽聞' })
    }).then((r) => r.json());
    assert.equal(q2.ok, true);
    assert.equal(srv.stateMachine.getState().pvwMedia?.id, q2.cue.id);

    // 3. 音檔・時間查詢
    const q3 = await fetch(`${baseUrl}/api/lamrim/query`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ course: 'gl1', tab: 'audio', audioFrom: '43B', startMode: 'time', startMinutes: '02', startSeconds: '30' })
    }).then((r) => r.json());
    assert.equal(q3.ok, true);
    assert.match(q3.cue.originalUrl, /af1=43b&st1=150/);
    assert.equal(srv.stateMachine.getState().pvwMedia?.id, q3.cue.id);
  } finally {
    await srv.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
