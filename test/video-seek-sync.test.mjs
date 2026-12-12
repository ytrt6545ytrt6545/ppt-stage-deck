// ⏩ 回歸：拖進度後收到無關的狀態廣播，播放位置不得被拉回（黑盒子 抓問題-20261212-204728）
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { DeckStateMachine, DECK_ACTIONS } from '../src/core/deck-state-machine.mjs';
import { createSeekGate } from '../src/core/video-seek-sync.mjs';

const videoPool = [{ id: 'v1', fileName: 'v1.mp4', title: 'v1', url: '/videos/v1.mp4' }];

function playingMachine() {
  const sm = new DeckStateMachine({ videoPool });
  sm.dispatch(DECK_ACTIONS.PLAY_VIDEO, { videoId: 'v1' });
  return sm;
}
const video = (sm) => sm.getState().activeVideo;

test('跳轉只套用一次：之後的廣播不把播放位置拉回', () => {
  const sm = playingMachine();
  const gate = createSeekGate();
  assert.equal(gate.load(video(sm)), 0);

  sm.dispatch(DECK_ACTIONS.SEEK_PGM_VIDEO, { currentTime: 69.1 });
  assert.equal(gate.next(video(sm), 57), 69.1);

  // 播放器已前進到片尾附近，同一份狀態重複廣播
  for (const t of [70.5, 71.4, 72]) assert.equal(gate.next(video(sm), t), null);
});

test('再次跳到同一秒仍會生效', () => {
  const sm = playingMachine();
  const gate = createSeekGate();
  gate.load(video(sm));
  sm.dispatch(DECK_ACTIONS.SEEK_PGM_VIDEO, { currentTime: 10 });
  assert.equal(gate.next(video(sm), 0), 10);
  sm.dispatch(DECK_ACTIONS.SEEK_PGM_VIDEO, { currentTime: 10 });
  assert.equal(gate.next(video(sm), 30), 10);
});

test('暫停續播帶的位置也只套用一次', () => {
  const sm = playingMachine();
  const gate = createSeekGate();
  gate.load(video(sm));
  sm.dispatch(DECK_ACTIONS.TOGGLE_PGM_VIDEO, { currentTime: 20 });
  assert.equal(gate.next(video(sm), 20.3), null);
  sm.dispatch(DECK_ACTIONS.TOGGLE_PGM_VIDEO, { currentTime: 20 });
  assert.equal(gate.next(video(sm), 20), null);
  assert.equal(gate.next(video(sm), 45), null);
});

test('舞台重新載入時從最後跳轉點起播', () => {
  const sm = playingMachine();
  sm.dispatch(DECK_ACTIONS.SEEK_PGM_VIDEO, { currentTime: 33 });
  const gate = createSeekGate();
  assert.equal(gate.load(video(sm)), 33);
  assert.equal(gate.next(video(sm), 40), null);
});

test('舞台端與控場預覽都透過 seek gate 套用跳轉，且伺服器有提供模組', () => {
  const read = (p) => fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
  for (const file of ['public/stage.html', 'public/app.js']) {
    const src = read(file);
    assert.match(src, /SeekGate\.next\(state\.activeVideo/);
    assert.doesNotMatch(src, /currentTime = state\.activeVideo\.currentTime/);
  }
  assert.ok(read('server.mjs').includes("'/core/video-seek-sync.mjs'"));
});
