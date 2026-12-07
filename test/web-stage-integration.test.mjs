import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createPptStageServer } from '../server.mjs';
import { DECK_ACTIONS } from '../src/core/deck-state-machine.mjs';

test('WebStage Server Integration: CRUD API, Audio Interlock, Resume without Reload, Zoom & AutoPlay', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ppt-webstage-int-'));
  const webCuesPath = path.join(tmpDir, 'cues.json');

  const srv = await createPptStageServer({
    port: 0,
    mockPpt: true,
    amrtfAutoConnect: false,
    webCuesPath
  });
  const baseUrl = `http://127.0.0.1:${srv.port}`;

  try {
    // 1. 批次匯入廣論連結與月光共學 YouTube
    const addRes = await fetch(`${baseUrl}/api/web-cues`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        rawText: [
          '王小明 P20L1-P20L7',
          'https://lamrim.xyz/player2/?n1=12A&st1=747&n2=12B&et2=240',
          '月光共學觀功念恩 https://www.youtube.com/watch?v=xYz12345678&t=343s'
        ].join('\n')
      })
    }).then((r) => r.json());

    assert.equal(addRes.ok, true);
    assert.equal(addRes.cues.length, 2);
    const lamrimCue = addRes.cues[0];
    const ytCue = addRes.cues[1];
    assert.match(ytCue.playableUrl, /youtube-nocookie\.com\/embed\/xYz12345678/);

    // 2. 設定自動播放開關、大螢幕縮放與原生字級控制 (小 / 中 / 大 / + / -)
    assert.equal(srv.stateMachine.getState().webStage.textSize, 'large');
    const setRes = await fetch(`${baseUrl}/api/web-stage/settings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ autoPlayOnCut: true, zoom: 1.0, textSize: 'medium', textStep: 'larger' })
    }).then((r) => r.json());
    assert.equal(setRes.ok, true);
    assert.equal(setRes.webStage.autoPlayOnCut, true);
    assert.equal(setRes.webStage.zoom, 1.0);
    assert.equal(setRes.webStage.textSize, 'medium');

    // 3. 送至 PVW 並 CUT 推上 PGM
    await srv.handleAction(DECK_ACTIONS.LOAD_WEB_PVW, { cueId: lamrimCue.id });
    await srv.handleAction(DECK_ACTIONS.CUT_SWAP);
    assert.equal(srv.stateMachine.getState().outputMode, 'web');
    assert.equal(srv.webStageController.getState().visible, true);
    assert.equal(srv.webStageController.getState().activeCueId, lamrimCue.id);
    assert.equal(srv.webStageController.getState().isPlaying, true);

    // 4. 透過 API 執行快轉 +5s 與暫停
    const seekRes = await fetch(`${baseUrl}/api/web-stage/control`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ command: 'seek', deltaSec: 5 })
    }).then((r) => r.json());
    assert.equal(seekRes.ok, true);

    // 5. 切去 AMRTF 觸發聲音互鎖（webStage 必須 hideAndPause）
    await srv.handleAction(DECK_ACTIONS.PLAY_AMRTF_PGM);
    assert.equal(srv.stateMachine.getState().outputMode, 'amrtf');
    assert.equal(srv.webStageController.getState().visible, false);
    assert.equal(srv.webStageController.getState().isPlaying, false);

    // 6. 切回同一張廣論卡片，驗證為「原位續播不重載」
    await srv.handleAction(DECK_ACTIONS.PLAY_WEB_PGM, { cueId: lamrimCue.id });
    const history = srv.webStageController.getStatus().commandHistory;
    assert.ok(history.some((h) => h.cmd === 'resumeAndShow' && h.cueId === lamrimCue.id));

    // 7. 刪除正在 PGM 播出的卡片，驗證自動隱藏並安全退回待機
    const delRes = await fetch(`${baseUrl}/api/web-cues/${encodeURIComponent(lamrimCue.id)}`, {
      method: 'DELETE'
    }).then((r) => r.json());
    assert.equal(delRes.ok, true);
    assert.equal(delRes.cues.length, 1);
    assert.equal(srv.stateMachine.getState().outputMode, 'empty');
    assert.equal(srv.webStageController.getState().visible, false);
  } finally {
    await srv.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
