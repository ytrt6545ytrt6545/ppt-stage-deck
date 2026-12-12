// 回歸：ON AIR 倒數不可被「與時間無關」的修改重新起算；監看窗標籤不可壓在畫面上
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { DeckStateMachine, DECK_ACTIONS } from '../src/core/deck-state-machine.mjs';
import { normalizeOverlayItem } from '../src/core/overlay-logic.mjs';

const read = (rel) => fs.readFileSync(new URL(rel, import.meta.url), 'utf8');

function setup() {
  const machine = new DeckStateMachine();
  const t0 = 1_000_000;
  // 模擬控台：每次送出的草稿都帶一個「剛起算」的計時器
  const draft = (patch, nowMs, countdown = {}) =>
    normalizeOverlayItem(
      { id: 'ovl-t', channel: 'tmr', countdownConfig: { mode: 'duration', durationSec: 60, ...countdown }, ...patch },
      { nowMs, resetTimer: true }
    );
  const load = (overlay, nowMs, resetTimer = false) =>
    machine.dispatch(DECK_ACTIONS.DSK_LOAD_CHANNEL, { channel: 'tmr', overlay, resetTimer, nowMs });
  const item = () => machine.getState().dskChannels.tmr.item;
  load(draft({}, t0), t0, true);
  machine.dispatch(DECK_ACTIONS.DSK_TOGGLE_ON_AIR, { channel: 'tmr', onAir: true, nowMs: t0 });
  return { machine, t0, draft, load, item };
}

test('[DSK-T1] ON AIR 中換樣式／改歸零文字／關自動下場，倒數繼續走', () => {
  const { t0, draft, load, item } = setup();
  const endsAt = item().countdownConfig.endsAtMs;
  load(draft({ theme: 'gold-classic' }, t0 + 5000), t0 + 5000);
  load(draft({}, t0 + 9000, { zeroText: '開始', autoHideOnZero: false }), t0 + 9000);
  assert.equal(item().countdownConfig.endsAtMs, endsAt);
  assert.equal(item().countdownConfig.zeroText, '開始');
  assert.equal(item().countdownConfig.autoHideOnZero, false);
});

test('[DSK-T2] 暫停中換樣式仍維持暫停與剩餘時間', () => {
  const { machine, t0, draft, load, item } = setup();
  machine.dispatch(DECK_ACTIONS.OVERLAY_COUNTDOWN_CTL, { command: 'toggle_pause', id: 'tmr', nowMs: t0 + 3000 });
  assert.equal(item().countdownConfig.paused, true);
  const rem = item().countdownConfig.remainingMsWhenPaused;
  load(draft({ theme: 'warm-light' }, t0 + 8000), t0 + 8000);
  assert.equal(item().countdownConfig.paused, true);
  assert.equal(item().countdownConfig.remainingMsWhenPaused, rem);
});

test('[DSK-T3] 改時間（resetTimer）才重新起算', () => {
  const { t0, draft, load, item } = setup();
  load(draft({}, t0 + 5000, { durationSec: 120 }), t0 + 5000, true);
  assert.equal(item().countdownConfig.endsAtMs, t0 + 5000 + 120_000);
  assert.equal(item().countdownConfig.totalMs, 120_000);
});

test('[DSK-T4] 第二螢幕與網頁一樣顯示目標時間副標', () => {
  assert.match(read('../scripts/overlay-stage-worker.ps1'), /mode -eq "targetTime"[\s\S]{0,240}targetLabel/);
  assert.match(read('../src/core/overlay-stage-engine.mjs'), /targetLabel: '目標'/);
});

test('[DSK-T5] 通道標籤放在標題列，不壓在監看畫面上', () => {
  const html = read('../public/index.html');
  for (const slot of ['pvw', 'pgm']) {
    assert.ok(html.indexOf(`id="${slot}DskHeaderPills"`) > html.indexOf(`slot-header-${slot}`));
    assert.ok(html.indexOf(`id="${slot}DskHeaderPills"`) < html.indexOf(`id="${slot}StageBox"`));
  }
  const rule = read('../public/styles.css').match(/\.dsk-header-pills \{[^}]*\}/)[0];
  assert.doesNotMatch(rule, /position:\s*absolute/);
});
