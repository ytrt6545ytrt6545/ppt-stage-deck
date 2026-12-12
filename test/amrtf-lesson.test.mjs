import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { getAmrtfSeries } from '../src/core/amrtf-series-catalog.mjs';
import {
  parseCatalogHtml, validateLessonInput, serialToAbLabel, formatLatest,
  groupLessonsByVolume, pickRecentLessons, searchLessons, parseSlugCatalogHtml
} from '../src/core/amrtf-lesson-logic.mjs';
import { AmrtfPageChecker } from '../src/core/amrtf-page-check.mjs';
import { createPptStageServer } from '../server.mjs';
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
  fs.rmSync(dir, { recursive: true, force: true });
});

// 功德花海目錄是輪播版型：同一作品有圖片連結與標題連結
const WORKS_HTML = `
  <a href="https://www.amrtf.org/zh-hant/blossoming-merit-b000365-1/" title="般若心咒釋（一）" class="oew-carousel-entry-img"><img></a>
  <h2 class="oew-carousel-entry-title entry-title">
    <a href="https://www.amrtf.org/zh-hant/blossoming-merit-b000365-1/" title="般若心咒釋（一）">般若心咒釋（一）</a></h2>
  <h2><a href="https://www.amrtf.org/zh-hant/blossoming-merit-b000999/">新作品</a></h2>
  <a href="https://www.amrtf.org/zh-hant/blossoming-merit-b000999/">詳細內容</a>`;

test('功德花海: 目錄解析出作品清單（去重），離線時用內建清單', async () => {
  const s = getAmrtfSeries('blossoming');
  assert.deepEqual(parseSlugCatalogHtml(WORKS_HTML, s), [
    { code: 'b000365-1', title: '般若心咒釋（一）' },
    { code: 'b000999', title: '新作品' }
  ]);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'amrtf-works-'));
  let online = false;
  const reg = new AmrtfLessonRegistry({
    storePath: path.join(dir, 'series-latest.json'),
    fetchImpl: async (url) => {
      assert.equal(url, getCatalogUrl(s));
      if (!online) throw new Error('offline');
      return { ok: true, status: 200, text: async () => WORKS_HTML };
    }
  });
  const offline = await reg.refresh('blossoming');
  assert.equal(offline.source, 'seed');
  assert.deepEqual(offline.works.map((w) => w.code), ['b000365-1', 'b000163']);
  online = true;
  const fresh = await reg.refresh('blossoming');
  assert.equal(fresh.fresh, true);
  assert.deepEqual(fresh.works.map((w) => w.code), ['b000365-1', 'b000999']);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('AmrtfPageChecker: 404 → missing、2xx → ok、其他 → unknown，只查大慈恩', async () => {
  const seen = [];
  const checker = new AmrtfPageChecker({
    fetchImpl: async (url, opts) => {
      seen.push(opts.method);
      if (url.endsWith('/down/')) throw new Error('offline');
      const status = url.endsWith('/gone/') ? 404 : url.endsWith('/busy/') ? 503 : 200;
      return { ok: status === 200, status };
    }
  });
  const base = 'https://www.amrtf.org/zh-hant';
  assert.equal(await checker.check(`${base}/here/`), 'ok');
  assert.equal(await checker.check(`${base}/gone/`), 'missing');
  assert.equal(await checker.check(`${base}/busy/`), 'unknown');
  assert.equal(await checker.check(`${base}/down/`), 'unknown');
  assert.equal(await checker.check('https://example.com/x'), 'unknown');
  await checker.check(`${base}/here/`);
  assert.deepEqual(seen, ['HEAD', 'HEAD', 'HEAD', 'HEAD'], '有快取、不查外站');

  const hang = new AmrtfPageChecker({ fetchImpl: () => new Promise(() => {}), timeoutMs: 20 });
  assert.equal(await hang.check(`${base}/slow/`), 'unknown');
});

test('Server: 404 擋下並記入黑盒子；離線放行並警告；既有項目回報失效但不刪除', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'amrtf-page-'));
  const gone = new Set();
  let online = true;
  const srv = await createPptStageServer({
    port: 0,
    mockPpt: true,
    logsDir: path.join(dir, 'logs'),
    amrtfCuesPath: path.join(dir, 'amrtf-cues.json'),
    webCuesPath: path.join(dir, 'web-cues.json'),
    amrtfLessonStorePath: path.join(dir, 'series-latest.json'),
    amrtfPageCheck: true,
    amrtfLessonFetch: async (url) => {
      if (!online) throw new Error('offline');
      const missing = url.endsWith('-500/') || gone.has(url);
      return { ok: !missing, status: missing ? 404 : 200 };
    }
  });
  const base = `http://127.0.0.1:${srv.port}`;
  const add = async (seriesId, lessonInput) => {
    const res = await fetch(`${base}/api/amrtf-cues`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ seriesId, lessonInput, sendToPvw: true })
    });
    return { status: res.status, ...(await res.json()) };
  };
  const json = async (p) => (await fetch(`${base}${p}`)).json();
  try {
    const blocked = await add('blossoming', '500');
    assert.equal(blocked.status, 400);
    assert.equal(blocked.code, 'PAGE_NOT_FOUND');
    assert.match(blocked.error, /官網沒有/);
    assert.equal((await json('/api/amrtf-cues')).cues.length, 0, '404 不加入');
    const live = await json('/api/diagnostics/live');
    assert.ok(live.recentEvents.some((e) => e.event === 'PAGE_NOT_FOUND' && e.level === 'error'));

    const okAdd = await add('blossoming', 'b000163');
    assert.equal(okAdd.ok, true);
    assert.equal(okAdd.warning, '');

    online = false;
    const offline = await add('ggl', '12');
    assert.equal(offline.ok, true);
    assert.match(offline.warning, /無法連上官網/);

    online = true;
    gone.add(offline.cue.url);
    const { statuses } = await json('/api/amrtf-cues/page-status');
    assert.equal(statuses[offline.cue.id], 'missing');
    assert.equal(statuses[okAdd.cue.id], 'ok');
    assert.equal((await json('/api/amrtf-cues')).cues.length, 2, '失效項目不自動刪除');
  } finally {
    await srv.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('講次清單浮窗：矮視窗時往上開、整個落在視窗內', async () => {
  const { placeLessonPopup } = await import('../src/core/amrtf-lesson-logic.mjs');
  const anchor = { left: 160, width: 390, top: 500, bottom: 530 };
  const p = placeLessonPopup({ anchor, viewportW: 1316, viewportH: 670 });
  assert.equal(p.top, null);
  assert.equal(p.bottom, 174);
  assert.equal(p.maxHeight, 488);
  assert.equal(p.width, 460);
  const down = placeLessonPopup({ anchor: { ...anchor, top: 40, bottom: 70 }, viewportW: 400, viewportH: 670 });
  assert.equal(down.bottom, null);
  assert.equal(down.top, 74);
  assert.equal(down.width, 384);
  assert.equal(down.left, 8);
});
