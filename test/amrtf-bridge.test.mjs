// ============================================================================
// 🧪 AMRTF-Desk 鬆耦合訊號源掛載 (方案 A) · 狀態機、WebSocket 橋接與聲音互鎖測試
// ============================================================================

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';
import http from 'http';
import { WebSocketServer } from 'ws';
import { DeckStateMachine, DECK_ACTIONS } from '../src/core/deck-state-machine.mjs';
import { createPptStageServer } from '../server.mjs';

function waitFor(predicate, timeoutMs = 4000, intervalMs = 40) {
  return new Promise((resolve, reject) => {
    const start = Date.now();
    const timer = setInterval(() => {
      try {
        const val = predicate();
        if (val) {
          clearInterval(timer);
          resolve(val);
        } else if (Date.now() - start > timeoutMs) {
          clearInterval(timer);
          reject(new Error(`waitFor timed out after ${timeoutMs}ms`));
        }
      } catch (err) {
        clearInterval(timer);
        reject(err);
      }
    }, intervalMs);
  });
}

test('[AMRTF-1] 狀態機：大慈恩訊號源 PVW/PGM 互斥鐵律、SYNC 同步與 CUT_SWAP 雙向互換', () => {
  const sm = new DeckStateMachine({
    pptPool: [
      {
        id: 'deck-a',
        fileName: 'deck-a.pptx',
        title: '講題 A',
        slideCount: 3,
        slides: [
          { index: 1, clickCount: 0, previewUrl: '/previews/deck-a/slide-1.png' },
          { index: 2, clickCount: 0, previewUrl: '/previews/deck-a/slide-2.png' },
          { index: 3, clickCount: 0, previewUrl: '/previews/deck-a/slide-3.png' }
        ]
      }
    ]
  });

  // 1. 同步大慈恩狀態
  sm.dispatch(DECK_ACTIONS.SYNC_AMRTF_STATE, {
    connected: true,
    lessonNumber: '0566',
    lessonTitle: '廣海明月 0566 講',
    isPlaying: true,
    currentTimeStr: '03:20',
    totalTimeStr: '15:00'
  });
  let st = sm.getState();
  assert.equal(st.amrtf.connected, true);
  assert.equal(st.amrtf.lessonNumber, '0566');

  // 2. 送入 PVW
  sm.dispatch(DECK_ACTIONS.LOAD_AMRTF_PVW);
  st = sm.getState();
  assert.equal(st.pvwMedia?.type, 'amrtf');
  assert.match(st.pvwMedia.title, /0566/);
  assert.equal(st.outputMode, 'ppt');

  // 3. CUT_SWAP：PVW 大慈恩推上 PGM，原 PGM 簡報退回 PVW
  sm.dispatch(DECK_ACTIONS.CUT_SWAP);
  st = sm.getState();
  assert.equal(st.outputMode, 'amrtf');
  assert.equal(st.activeMedia?.type, 'amrtf');
  assert.equal(st.pvw.deckId, 'deck-a');
  assert.equal(st.pvwMedia, null);

  // 4. 互斥防禦：大慈恩已在 PGM 時拒絕重複送入 PVW
  sm.dispatch(DECK_ACTIONS.LOAD_AMRTF_PVW);
  st = sm.getState();
  assert.equal(st.pvwMedia, null);
  assert.equal(st.pvw.deckId, 'deck-a');

  // 5. 再次 CUT_SWAP：大慈恩優雅退回 PVW，簡報回到 PGM
  sm.dispatch(DECK_ACTIONS.CUT_SWAP);
  st = sm.getState();
  assert.equal(st.outputMode, 'ppt');
  assert.equal(st.pgm.deckId, 'deck-a');
  assert.equal(st.pvwMedia?.type, 'amrtf');

  // 6. 直接從 PVW 播出大慈恩：自動清空 PVW
  sm.dispatch(DECK_ACTIONS.PLAY_AMRTF_PGM);
  st = sm.getState();
  assert.equal(st.outputMode, 'amrtf');
  assert.equal(st.activeMedia?.type, 'amrtf');
  assert.equal(st.pvwMedia, null);
});

test('[AMRTF-2] 真實 WebSocket 雙向橋接、聲音互鎖自動暫停與鍵盤指令轉發 (/api/amrtf/command)', async () => {
  const receivedCommands = [];
  const mockAmrtfHttp = http.createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/plain' });
    res.end('AMRTF Desk');
  });
  const mockAmrtfWss = new WebSocketServer({ server: mockAmrtfHttp });
  mockAmrtfWss.on('connection', (ws) => {
    ws.send(JSON.stringify({
      type: 'STATE_UPDATE',
      data: {
        lessonNumber: '0568',
        lessonTitle: '廣海明月 0568 講',
        isPlaying: true,
        currentTime: 95,
        currentTimeStr: '01:35',
        duration: 600,
        totalTimeStr: '10:00',
        screenConnected: true
      }
    }));
    ws.on('message', (raw) => {
      try {
        const msg = JSON.parse(raw.toString('utf8'));
        if (msg.type === 'COMMAND') {
          receivedCommands.push(msg);
        }
      } catch {}
    });
  });

  await new Promise((resolve) => mockAmrtfHttp.listen(0, '127.0.0.1', resolve));
  const amrtfPort = mockAmrtfHttp.address().port;

  const tmpKvDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ppt-stage-amrtf3-kv-'));
  const deckServer = await createPptStageServer({
    port: 0,
    mockPpt: true,
    keyVisualDir: tmpKvDir,
    amrtfWsUrl: `ws://127.0.0.1:${amrtfPort}`,
    amrtfDeskUrl: `http://127.0.0.1:${amrtfPort}/desk`,
    amrtfAutoConnect: true
  });

  try {
    // 1. 等待自動連線並同步大慈恩狀態
    await waitFor(() => deckServer.stateMachine.getState().amrtf.connected && deckServer.stateMachine.getState().amrtf.lessonNumber === '0568');

    const baseUrl = `http://127.0.0.1:${deckServer.port}`;

    // 2. 檢查 /api/amrtf/status
    const statusRes = await fetch(`${baseUrl}/api/amrtf/status`);
    const statusJson = await statusRes.json();
    assert.equal(statusJson.ok, true);
    assert.equal(statusJson.state.connected, true);
    assert.equal(statusJson.state.lessonNumber, '0568');

    // 3. 切上 PGM 播出大慈恩
    await fetch(`${baseUrl}/api/action`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'PLAY_AMRTF_PGM' })
    });
    assert.equal(deckServer.stateMachine.getState().outputMode, 'amrtf');

    // 4. 模擬鍵盤接管指令：空白鍵 (toggle_play)、左鍵 (rewind_5s)、右鍵 (forward_5s)
    for (const command of ['toggle_play', 'rewind_5s', 'forward_5s']) {
      const cmdRes = await fetch(`${baseUrl}/api/amrtf/command`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ command })
      });
      const cmdJson = await cmdRes.json();
      assert.equal(cmdJson.ok, true);
    }

    await waitFor(() => receivedCommands.length >= 3);
    assert.deepEqual(
      receivedCommands.slice(0, 3).map((c) => c.command),
      ['toggle_play', 'rewind_5s', 'forward_5s']
    );

    // 5. 聲音互鎖硬驗證：當 PGM 從大慈恩切離（例如按黑屏 TOGGLE_BLACK），自動對 AMRTF-Desk 發送 pause！
    await fetch(`${baseUrl}/api/action`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'TOGGLE_BLACK' })
    });
    assert.equal(deckServer.stateMachine.getState().outputMode, 'black');

    await waitFor(() => receivedCommands.some((c) => c.command === 'pause' && c.params?.reason === 'audio_interlock'));
    const pauseCmd = receivedCommands.find((c) => c.command === 'pause');
    assert.ok(pauseCmd, '切離大慈恩時必須自動觸發聲音互鎖 pause 指令');
  } finally {
    await deckServer.close();
    for (const c of mockAmrtfWss.clients) {
      try { c.terminate(); } catch {}
    }
    await new Promise((resolve) => mockAmrtfWss.close(resolve));
    await new Promise((resolve) => mockAmrtfHttp.close(resolve));
    fs.rmSync(tmpKvDir, { recursive: true, force: true });
  }
});

test('[AMRTF-3] 冷啟動空槽 ➔ 預覽大慈恩 ➔ 第 1 次 CUT 上 PGM ➔ 第 2 次 CUT 退回 PVW 並觸發聲音互鎖', async () => {
  const receivedCommands = [];
  const mockAmrtfHttp = http.createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/plain' });
    res.end('AMRTF Desk');
  });
  const mockAmrtfWss = new WebSocketServer({ server: mockAmrtfHttp });
  mockAmrtfWss.on('connection', (ws) => {
    ws.send(JSON.stringify({
      type: 'STATE_UPDATE',
      data: { lessonNumber: '0560', lessonTitle: '廣海明月0560', isPlaying: true, screenConnected: true }
    }));
    ws.on('message', (raw) => {
      try {
        const msg = JSON.parse(raw.toString('utf8'));
        if (msg.type === 'COMMAND') receivedCommands.push(msg);
      } catch {}
    });
  });

  await new Promise((resolve) => mockAmrtfHttp.listen(0, '127.0.0.1', resolve));
  const amrtfPort = mockAmrtfHttp.address().port;

  const tmpKvDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ppt-stage-amrtf3-kv-'));
  const deckServer = await createPptStageServer({
    port: 0,
    mockPpt: true,
    keyVisualDir: tmpKvDir,
    amrtfWsUrl: `ws://127.0.0.1:${amrtfPort}`,
    amrtfDeskUrl: `http://127.0.0.1:${amrtfPort}/desk`,
    amrtfAutoConnect: true
  });

  try {
    await waitFor(() => deckServer.stateMachine.getState().amrtf.connected);
    const baseUrl = `http://127.0.0.1:${deckServer.port}`;

    // 1. 冷啟動預設雙空槽
    assert.equal(deckServer.stateMachine.getState().outputMode, 'empty');

    // 2. 點擊「預覽」
    await fetch(`${baseUrl}/api/action`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'LOAD_MEDIA_PVW', payload: { mediaId: 'amrtf-desk', type: 'amrtf' } })
    });
    let st = deckServer.stateMachine.getState();
    assert.equal(st.outputMode, 'empty');
    assert.equal(st.pvwMedia?.type, 'amrtf');
    assert.equal(st.activeMedia, null);

    // 3. 第 1 次按「CUT 切換」：必須推上 PGM 且 PVW 清空，不應發送 pause
    await fetch(`${baseUrl}/api/action`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'CUT_SWAP', payload: { pgmCurrentTime: 0 } })
    });
    st = deckServer.stateMachine.getState();
    assert.equal(st.outputMode, 'amrtf');
    assert.equal(st.activeMedia?.type, 'amrtf');
    assert.equal(st.pvwMedia, null);
    assert.equal(receivedCommands.filter((c) => c.command === 'pause').length, 0);

    // 4. 第 2 次按「CUT 切換」：退回 PVW、PGM 變空，並立即觸發聲音互鎖 pause
    await fetch(`${baseUrl}/api/action`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'CUT_SWAP', payload: { pgmCurrentTime: 0 } })
    });
    st = deckServer.stateMachine.getState();
    assert.equal(st.outputMode, 'empty');
    assert.equal(st.activeMedia, null);
    assert.equal(st.pvwMedia?.type, 'amrtf');
    await waitFor(() => receivedCommands.some((c) => c.command === 'pause' && c.params?.reason === 'audio_interlock'));
  } finally {
    await deckServer.close();
    for (const c of mockAmrtfWss.clients) {
      try { c.terminate(); } catch {}
    }
    await new Promise((resolve) => mockAmrtfWss.close(resolve));
    await new Promise((resolve) => mockAmrtfHttp.close(resolve));
    fs.rmSync(tmpKvDir, { recursive: true, force: true });
  }
});
