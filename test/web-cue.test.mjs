import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  parseWebCueInput,
  normalizePlayableUrl,
  classifyWebCueUrl,
  parseTimeTokenToSeconds
} from '../src/core/web-cue-parser.mjs';
import { WebCueStore } from '../src/core/web-cue-store.mjs';
import { DeckStateMachine, DECK_ACTIONS } from '../src/core/deck-state-machine.mjs';

test('WebCueParser: parses time tokens accurately (seconds, hms, clock)', () => {
  assert.equal(parseTimeTokenToSeconds('343'), 343);
  assert.equal(parseTimeTokenToSeconds('343s'), 343);
  assert.equal(parseTimeTokenToSeconds('5m43s'), 343);
  assert.equal(parseTimeTokenToSeconds('1h2m3s'), 3723);
  assert.equal(parseTimeTokenToSeconds('05:43'), 343);
  assert.equal(parseTimeTokenToSeconds('1:02:03'), 3723);
  assert.equal(parseTimeTokenToSeconds(''), 0);
});

test('WebCueParser: rejects dangerous protocols (javascript/file/data)', () => {
  assert.equal(classifyWebCueUrl('javascript:alert(1)'), null);
  assert.equal(classifyWebCueUrl('file:///C:/Windows/win.ini'), null);
  assert.equal(classifyWebCueUrl('data:text/html,<h1>hi</h1>'), null);
  assert.deepEqual(parseWebCueInput('javascript:alert(1)\nfile:///etc/passwd'), []);
});

test('WebCueParser: converts YouTube links into clean youtube-nocookie embed URLs', () => {
  const embed1 = normalizePlayableUrl('https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=343s', { autoplay: true });
  assert.match(embed1, /^https:\/\/www\.youtube-nocookie\.com\/embed\/dQw4w9WgXcQ\?/);
  const u1 = new URL(embed1);
  assert.equal(u1.searchParams.get('start'), '343');
  assert.equal(u1.searchParams.get('autoplay'), '1');
  assert.equal(u1.searchParams.get('rel'), '0');

  const embed2 = normalizePlayableUrl('https://youtu.be/abcDEF12345?t=5m43s', { autoplay: false });
  const u2 = new URL(embed2);
  assert.equal(u2.pathname, '/embed/abcDEF12345');
  assert.equal(u2.searchParams.get('start'), '343');
  assert.equal(u2.searchParams.get('autoplay'), '0');
});

test('WebCueParser: parses lamrim.xyz, edition-player, beilan-reader and batch lists', () => {
  const batchText = `
    王小明 P20L1-P20L7
    https://lamrim.xyz/player2/?cs=1&g1=12A&s1=747&g2=12B&e2=240

    月光共學：觀功念恩 https://www.youtube.com/watch?v=xYz12345678&t=343s

    鳳山寺重講版
    https://lamrim-study-helper.pages.dev/edition-player#edition=fengshan&v1=10&st=3329&et=3600

    https://lamrim-study-helper.pages.dev/beilan-reader?page=20
  `;

  const parsed = parseWebCueInput(batchText);
  assert.equal(parsed.length, 4);

  assert.equal(parsed[0].sourceType, 'lamrim-audio');
  assert.match(parsed[0].title, /王小明 P20L1-P20L7/);
  assert.match(parsed[0].meta.rangeLabel, /12A 12:27 → 12B 04:00/);

  assert.equal(parsed[1].sourceType, 'youtube');
  assert.equal(parsed[1].meta.videoId, 'xYz12345678');
  assert.equal(parsed[1].meta.startSec, 343);
  assert.match(parsed[1].playableUrl, /youtube-nocookie\.com\/embed\/xYz12345678/);

  assert.equal(parsed[2].sourceType, 'edition-player');
  assert.match(parsed[2].meta.rangeLabel, /第 10 卷 55:29 → 1:00:00/);

  assert.equal(parsed[3].sourceType, 'beilan-reader');
  assert.equal(parsed[3].meta.rangeLabel, '備覽課本 第 20 頁');
});

test('WebCueStore: persists cues to disk, deduplicates URLs, and supports explicit deletion', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'web-cue-store-'));
  const storePath = path.join(tmpDir, 'cues.json');
  try {
    const store = new WebCueStore({ storePath });
    assert.deepEqual(store.loadCues(), []);

    const items = parseWebCueInput(
      '第一段 https://lamrim.xyz/player2/?n1=12A&st1=100\n月光 https://youtu.be/abcDEF12345?t=60'
    );
    const { added, cues } = store.addCues(items);
    assert.equal(added.length, 2);
    assert.equal(cues.length, 2);

    // 重新實例化驗證持久化讀回
    const reloadedStore = new WebCueStore({ storePath });
    const reloaded = reloadedStore.loadCues();
    assert.equal(reloaded.length, 2);

    // 明確刪除第一筆
    const delRes = reloadedStore.deleteCue(reloaded[0].id);
    assert.equal(delRes.deleted, true);
    assert.equal(delRes.cues.length, 1);
    assert.equal(reloadedStore.loadCues().length, 1);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('DeckStateMachine: web mode coexists & mutually excludes amrtf, supports autoplay/zoom & safe delete fallback', () => {
  const cue = {
    id: 'web-cue-1',
    type: 'web',
    title: '師父廣論 · 12A 12:27 → 12B 04:00',
    sourceType: 'lamrim-audio',
    originalUrl: 'https://lamrim.xyz/player2/?n1=12A&st1=747&n2=12B&et2=240',
    playableUrl: 'https://lamrim.xyz/player2/?n1=12A&st1=747&n2=12B&et2=240',
    meta: { rangeLabel: '12A 12:27 → 12B 04:00' }
  };

  const sm = new DeckStateMachine({
    cleanColdBoot: true,
    webCuePool: [cue]
  });

  // 初始 webStage 設定
  assert.equal(sm.getState().webStage.autoPlayOnCut, false);
  assert.equal(sm.getState().webStage.zoom, 1.0);

  // 切換開關與縮放
  sm.dispatch(DECK_ACTIONS.SET_WEB_AUTOPLAY, { autoPlayOnCut: true });
  sm.dispatch(DECK_ACTIONS.SET_WEB_ZOOM, { zoom: 1.5 });
  assert.equal(sm.getState().webStage.autoPlayOnCut, true);
  assert.equal(sm.getState().webStage.zoom, 1.5);

  // 先把 amrtf 推上 PGM，再把 web 送進 PVW 並 CUT 互換
  sm.dispatch(DECK_ACTIONS.PLAY_AMRTF_PGM);
  assert.equal(sm.getState().outputMode, 'amrtf');

  sm.dispatch(DECK_ACTIONS.LOAD_WEB_PVW, { cueId: cue.id });
  assert.equal(sm.getState().pvwMedia?.type, 'web');
  assert.equal(sm.getState().pvwMedia?.id, cue.id);

  sm.dispatch(DECK_ACTIONS.CUT_SWAP);
  assert.equal(sm.getState().outputMode, 'web');
  assert.equal(sm.getState().activeMedia?.type, 'web');
  assert.equal(sm.getState().pvwMedia?.type, 'amrtf');

  // 刪除正在 PGM 播出的 web 卡片時，安全退回待機 (empty)
  sm.setPools({ webCuePool: [] });
  assert.equal(sm.getState().activeMedia, null);
  assert.equal(sm.getState().outputMode, 'empty');
});

test('WebCueParser: parses lamrimlink.com merged-player and keeps old formats', () => {
  const url = 'https://lamrimlink.com/merged-player#gl1/12A,747~12B,0,240';
  const c = classifyWebCueUrl(url);
  assert.equal(c.sourceType, 'merged-player');
  assert.equal(c.meta.startSec, 747);
  assert.match(c.meta.rangeLabel, /12A 12:27 → 12B 04:00/);
  const parsed = parseWebCueInput(`廣論 P20\n${url}`);
  assert.equal(parsed.length, 1);
  assert.equal(parsed[0].sourceType, 'merged-player');
  assert.equal(classifyWebCueUrl('https://lamrim.xyz/player2/?tch=gl1&af1=12a&st1=747').sourceType, 'lamrim-audio');
});
