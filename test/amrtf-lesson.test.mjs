import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { getAmrtfSeries } from '../src/core/amrtf-series-catalog.mjs';
import {
  parseCatalogHtml, validateLessonInput, serialToAbLabel, formatLatest,
  groupLessonsByVolume, pickRecentLessons, searchLessons
} from '../src/core/amrtf-lesson-logic.mjs';
import { AmrtfLessonRegistry, getCatalogUrl } from '../src/core/amrtf-lesson-registry.mjs';

const item = (prefix, n, title, extra = '') =>
  `<li class="list-group-item"><a class="a_volume" data-volume="${n}" href="/zh-hant/${prefix}${String(n).padStart(2, '0')}"><div class="row"><div class="volume-item-title mb-0">${String(n).padStart(2, '0')} ${title}${extra}</div></div></a></li>`;
const SAMPLE = (prefix) => `<h2><button class="book-title btn btn-link"><i></i> 第一卷 總說 </button></h2>`
  + `<div class="chapter-title"> 章甲 </div>${item(prefix, 1, '開場')}${item(prefix, 2, '第二偈', '<span class="badge">最新</span>')}`
  // 桌機／手機各渲染一次，同一講次必須去重
  + `${item(prefix, 2, '第二偈')}`;

test('AmrtfLessonLogic: 解析目錄頁（去重、卷／章、最新講次）', () => {
  const s = getAmrtfSeries('eight-verses');
  const r = parseCatalogHtml(SAMPLE(s.slugPrefix), s);
  assert.equal(r.total, 2);
  assert.equal(r.latestN, 2);
  assert.equal(r.lessons[1].title, '第二偈');
  assert.equal(r.lessons[0].volume, '第一卷 總說');
  assert.equal(r.lessons[0].chapter, '章甲');
  assert.equal(groupLessonsByVolume(r.lessons).length, 1);
  assert.deepEqual(pickRecentLessons(r.lessons, 1).map((x) => x.n), [2]);
  assert.equal(searchLessons(s, r.lessons, '開場').length, 1);
});

test('AmrtfLessonLogic: A/B 面顯示 160B，備覽 80B', () => {
  assert.equal(serialToAbLabel(320), '160B');
  assert.equal(serialToAbLabel(319), '160A');
  assert.equal(serialToAbLabel(24), '12B');
  assert.equal(formatLatest(getAmrtfSeries('gl-nanputuo'), 320), '160B');
  assert.equal(formatLatest(getAmrtfSeries('eight-verses'), 2), '第 02 講');
});

test('AmrtfLessonLogic: 新鮮 → 超出最新擋下；過期／無資料 → 只警告仍可送出', () => {
  const s = getAmrtfSeries('eight-verses');
  const fresh = { latestN: 2, fresh: true };
  const stale = { latestN: 2, fresh: false };
  const over = validateLessonInput(s, '12', fresh);
  assert.equal(over.allowSend, false);
  assert.equal(over.level, 'error');
  assert.match(over.message, /官網目前最新到第 02 講/);
  assert.equal(validateLessonInput(s, '2', fresh).allowSend, true);
  const warn = validateLessonInput(s, '12', stale);
  assert.equal(warn.allowSend, true);
  assert.equal(warn.level, 'warn');
  assert.equal(validateLessonInput(s, '12', null).allowSend, true);
  assert.equal(validateLessonInput(s, 'abc', fresh).allowSend, false);
  assert.equal(validateLessonInput(s, 'https://www.amrtf.org/zh-hant/x/', fresh).allowSend, true);
  const ab = getAmrtfSeries('gl-nanputuo');
  assert.equal(validateLessonInput(ab, '161A', { latestN: 320, fresh: true }).allowSend, false);
  assert.equal(validateLessonInput(ab, '160B', { latestN: 320, fresh: true }).allowSend, true);
});

test('AmrtfLessonRegistry: 抓取落地、失敗保留舊資料、過期才重抓', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'amrtf-lesson-'));
  const storePath = path.join(dir, 'series-latest.json');
  const s = getAmrtfSeries('eight-verses');
  let clock = 1_000_000;
  let calls = 0;
  let mode = 'ok';
  const fetchImpl = async (url) => {
    calls += 1;
    assert.equal(url, getCatalogUrl(s));
    if (mode === 'down') throw new Error('offline');
    return { ok: true, status: 200, text: async () => SAMPLE(s.slugPrefix) };
  };
  const reg = new AmrtfLessonRegistry({ storePath, fetchImpl, now: () => clock, ttlMs: 1000 });
  assert.equal(reg.getInfo('eight-verses').source, 'seed');
  assert.equal(reg.getInfo('eight-verses').fresh, false);

  const info = await reg.refresh('eight-verses', { withLessons: true });
  assert.equal(info.source, 'cache');
  assert.equal(info.fresh, true);
  assert.equal(info.latestN, 2);
  assert.equal(info.lessons.length, 2);
  assert.ok(fs.existsSync(storePath));

  await reg.refresh('eight-verses');
  assert.equal(calls, 1, '仍新鮮時不重抓');

  clock += 5000;
  mode = 'down';
  const after = await reg.refresh('eight-verses');
  assert.equal(calls, 2);
  assert.equal(after.latestN, 2, '失敗時保留舊記錄');
  assert.equal(after.fresh, false);
  assert.match(after.lastError, /offline/);

  const reborn = new AmrtfLessonRegistry({ storePath, fetchImpl, now: () => clock, ttlMs: 1000 });
  assert.equal(reborn.getInfo('eight-verses').latestN, 2, '重啟後從磁碟讀回');
  assert.equal(reborn.getInfo('blossoming').supported, false, '功德花海無目錄');
  fs.rmSync(dir, { recursive: true, force: true });
});
