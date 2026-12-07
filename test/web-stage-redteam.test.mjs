import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createPptStageServer } from '../server.mjs';
import { DECK_ACTIONS } from '../src/core/deck-state-machine.mjs';

test('[RedTeam-Web-1] 惡意協定與殘缺 URL 全面拒絕，不污染持久化倉庫', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ppt-web-rt1-'));
  const webCuesPath = path.join(tmpDir, 'cues.json');
  const srv = await createPptStageServer({ port: 0, mockPpt: true, amrtfAutoConnect: false, webCuesPath });
  const baseUrl = `http://127.0.0.1:${srv.port}`;

  try {
    const res = await fetch(`${baseUrl}/api/web-cues`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        rawText: 'javascript:alert(1)\nfile:///C:/Windows/System32/cmd.exe\ndata:text/html,<script>alert(1)</script>\nnot-a-url'
      })
    });
    assert.equal(res.status, 400);
    const data = await res.json();
    assert.equal(data.ok, false);
    assert.equal(srv.webCueStore.loadCues().length, 0);
  } finally {
    await srv.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('[RedTeam-Web-2] 極速連切 amrtf ⇄ web ⇄ black 聲音互鎖零疊音 + 伺服器重開持久化復原', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ppt-web-rt2-'));
  const webCuesPath = path.join(tmpDir, 'cues.json');

  // 第一輪：匯入並狂切互鎖
  const srv1 = await createPptStageServer({ port: 0, mockPpt: true, amrtfAutoConnect: false, webCuesPath });
  const baseUrl1 = `http://127.0.0.1:${srv1.port}`;
  let cueId = '';
  try {
    const addRes = await fetch(`${baseUrl1}/api/web-cues`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        rawText: '月光共學 https://youtu.be/abcDEF12345?t=2m15s'
      })
    }).then((r) => r.json());
    cueId = addRes.added[0].id;

    // 連續高速切換：web -> amrtf -> web -> black -> web -> amrtf
    await srv1.handleAction(DECK_ACTIONS.PLAY_WEB_PGM, { cueId });
    assert.equal(srv1.webStageController.getState().visible, true);

    await srv1.handleAction(DECK_ACTIONS.PLAY_AMRTF_PGM);
    assert.equal(srv1.stateMachine.getState().outputMode, 'amrtf');
    assert.equal(srv1.webStageController.getState().visible, false);
    assert.equal(srv1.webStageController.getState().isPlaying, false);

    await srv1.handleAction(DECK_ACTIONS.PLAY_WEB_PGM, { cueId });
    assert.equal(srv1.stateMachine.getState().outputMode, 'web');
    assert.equal(srv1.webStageController.getState().visible, true);

    await srv1.handleAction(DECK_ACTIONS.TOGGLE_BLACK, { force: true });
    assert.equal(srv1.stateMachine.getState().outputMode, 'black');
    assert.equal(srv1.webStageController.getState().visible, false);
  } finally {
    await srv1.close();
  }

  // 第二輪：重開伺服器，驗證持久化資料 100% 保留
  const srv2 = await createPptStageServer({ port: 0, mockPpt: true, amrtfAutoConnect: false, webCuesPath });
  try {
    const pool = srv2.stateMachine.getState().webCuePool;
    assert.equal(pool.length, 1);
    assert.equal(pool[0].id, cueId);
    assert.equal(pool[0].meta.startSec, 135);
    assert.match(pool[0].playableUrl, /youtube-nocookie\.com\/embed\/abcDEF12345\?start=135/);
  } finally {
    await srv2.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
