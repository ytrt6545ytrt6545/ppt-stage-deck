// 4 格收藏、使用者字型（本機／網路／匯入）與送往第二螢幕的字型路徑
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  normalizeFontId, normalizeFavorites, normalizeOverlayDesign, registerUserFonts, findOverlayFont
} from '../src/core/overlay-design.mjs';
import { createOverlayUserAssets, parseFontNames, FALLBACK_CATALOG } from '../src/core/overlay-user-assets.mjs';
import { createPptStageServer } from '../server.mjs';

/** 只含 name 表的最小字型檔 */
function fakeFont(family, zhName) {
  const records = [[0x409, family], ...(zhName ? [[0x404, zhName]] : [])]
    .map(([lang, text]) => ({ lang, data: Buffer.from(text, 'utf16le').swap16() }));
  const name = Buffer.alloc(6 + records.length * 12);
  name.writeUInt16BE(records.length, 2);
  name.writeUInt16BE(name.length, 4);
  let offset = 0;
  records.forEach((r, i) => {
    const at = 6 + i * 12;
    [3, 1, r.lang, 1, r.data.length, offset].forEach((v, k) => name.writeUInt16BE(v, at + k * 2));
    offset += r.data.length;
  });
  const table = Buffer.concat([name, ...records.map((r) => r.data)]);
  const head = Buffer.alloc(28);
  head.writeUInt32BE(0x00010000, 0);
  head.writeUInt16BE(1, 4);
  head.write('name', 12, 'latin1');
  head.writeUInt32BE(28, 20);
  head.writeUInt32BE(table.length, 24);
  return Buffer.concat([head, table]);
}

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'stagedeck-ovl-'));
const reply = (body, status = 200) => ({
  ok: status === 200, status,
  text: async () => String(body),
  arrayBuffer: async () => body
});

test('[OVL-T1] 本機與下載字型的 ID 保留，注入字元一律擋掉', () => {
  assert.equal(normalizeFontId('local:標楷體'), 'local:標楷體');
  assert.equal(normalizeFontId('user:iansui'), 'user:iansui');
  for (const bad of ['local:a"b', 'local:a;}body{', 'local:a/b', 'local:a#b', 'user:../x', 'whatever']) {
    assert.equal(normalizeFontId(bad), 'system', bad);
  }
  assert.equal(normalizeOverlayDesign({ fontId: 'local:DFKai-SB' }, 'clock').fontId, 'local:DFKai-SB');
  registerUserFonts([{ id: 'user:iansui', family: 'Iansui', label: '芫荽' }]);
  assert.equal(findOverlayFont('user:iansui').label, '芫荽');
  registerUserFonts([]);
  assert.equal(findOverlayFont('user:iansui').family, '');
});

test('[OVL-T2] 收藏每個通道各 4 格；空白保留；版型清單過濾', () => {
  const fresh = normalizeFavorites(null);
  for (const ch of ['dsk1', 'dsk2', 'clk', 'tmr']) {
    for (const kind of ['template', 'font', 'backdrop']) assert.equal(fresh.channels[ch][kind].length, 4, `${ch}.${kind}`);
  }
  const saved = normalizeFavorites({
    templates: [{ id: 'my-a', label: '共修', fontId: 'kai', layout: 'hero', backdrop: 'night', xNorm: 9 }, { id: '<x>' }],
    channels: { tmr: { font: [null, 'serif'] } }
  });
  assert.deepEqual(saved.channels.tmr.font, [null, 'serif', null, null]);
  assert.deepEqual(saved.channels.clk.font, fresh.channels.clk.font);
  assert.equal(saved.templates.length, 1);
  assert.equal(saved.templates[0].xNorm, 1);
});

test('[OVL-T3] 匯入與網路下載：讀字族名、只下載清單內字型、可刪除', async () => {
  assert.deepEqual(parseFontNames(fakeFont('Demo Kai', '示範楷')), { family: 'Demo Kai', label: '示範楷' });
  assert.equal(parseFontNames(Buffer.from('<html>not a font</html>')), null);

  const asked = [];
  const fetchImpl = async (url) => {
    asked.push(url);
    if (url.includes('/metadata/fonts')) {
      return reply(`)]}'\n${JSON.stringify({ familyMetadataList: [{ family: 'Iansui', category: 'Handwriting', subsets: ['chinese-traditional'] }] })}`);
    }
    if (url.includes('wght@700')) return reply('', 400);
    if (url.includes('/css2')) return reply("src: url(https://fonts.gstatic.com/s/iansui/v1/a.ttf) format('truetype');");
    return reply(fakeFont('Iansui', '芫荽'));
  };
  const assets = createOverlayUserAssets({ dir: tmp(), fetchImpl });
  await assert.rejects(() => assets.addWebFont('Not In List'), /清單中沒有/);
  const font = await assets.addWebFont('Iansui');
  assert.equal(font.id, 'user:iansui');
  assert.equal(font.label, '芫荽');
  assert.ok(fs.existsSync(path.join(assets.fontsDir, font.file)));
  assert.equal(asked.at(-1), 'https://fonts.gstatic.com/s/iansui/v1/a.ttf');
  assert.throws(() => assets.addFont(Buffer.from('nope'), { source: 'import' }), /字型檔/);
  assert.equal(assets.addFont(fakeFont('標楷自製'), { source: 'import' }).family, '標楷自製');
  assert.equal(assets.fonts().length, 2);
  assert.equal(assets.removeFont(font.id), true);
  assert.equal(assets.fonts().length, 1);

  const offline = createOverlayUserAssets({ dir: tmp(), fetchImpl: async () => { throw new Error('offline'); } });
  assert.deepEqual(await offline.catalog(), { online: false, families: FALLBACK_CATALOG });
});

test('[OVL-T4] 伺服器：收藏落地、匯入字型可取用、第二螢幕拿到使用者字型路徑', async () => {
  const root = tmp();
  const opts = { port: 0, mockPpt: true, overlayUserDir: path.join(root, 'user') };
  for (const k of ['slides', 'docs', 'videos', 'previews', 'images', 'audios', 'recordings', 'texts', 'library', 'keyVisual', 'logs']) {
    opts[`${k}Dir`] = path.join(root, k);
    fs.mkdirSync(opts[`${k}Dir`], { recursive: true });
  }
  for (const k of ['webCues', 'amrtfCues', 'overlayCues']) opts[`${k}Path`] = path.join(root, k, 'cues.json');
  const app = await createPptStageServer(opts);
  try {
    let sent = null;
    app.overlayEngine.syncOverlays = async (payload) => { sent = payload; return { ok: true }; };
    const base = `http://127.0.0.1:${app.port}`;
    const call = async (url, body, type = 'application/json') => (await fetch(base + url, body === undefined ? undefined : {
      method: 'POST', headers: { 'Content-Type': type }, body: type === 'application/json' ? JSON.stringify(body) : body
    })).json();

    const imported = await call('/api/fonts/import', fakeFont('Demo Kai'), 'application/octet-stream');
    assert.equal(imported.font.id, 'user:demo-kai');
    assert.equal((await fetch(`${base}/user-fonts/${imported.font.file}`)).status, 200);
    assert.equal((await fetch(`${base}/user-fonts/..%2Ffavorites.json`)).status, 404);
    assert.equal((await call('/api/fonts/import', Buffer.from('x'), 'application/octet-stream')).ok, false);

    const favorites = normalizeFavorites(null);
    favorites.channels.tmr.font = ['user:demo-kai', null, null, null];
    await call('/api/overlay/favorites', favorites);
    const library = await call('/api/overlay/library');
    assert.deepEqual(library.favorites.channels.tmr.font, ['user:demo-kai', null, null, null]);
    assert.equal(library.fonts.length, 1);

    const stageFont = async (fontId, expected) => {
      await call('/api/action', {
        action: 'DSK_LOAD_CHANNEL',
        payload: { channel: 'tmr', overlay: { channel: 'tmr', design: { fontId }, countdownConfig: { mode: 'duration', durationSec: 60 } } }
      });
      await call('/api/action', { action: 'DSK_TOGGLE_ON_AIR', payload: { channel: 'tmr', onAir: true } });
      for (let i = 0; i < 40; i++) {
        const uri = sent?.overlays?.find((o) => o.kind === 'countdown')?.stageDesign?.fontUri;
        if (uri !== undefined && expected.test(uri)) return uri;
        await new Promise((r) => setTimeout(r, 50));
      }
      assert.fail(`${fontId}: ${sent?.overlays?.[0]?.stageDesign?.fontUri}`);
    };
    await stageFont('user:demo-kai', /^file:.*\/fonts\/demo-kai\/#Demo Kai$/);
    await stageFont('local:Arial', /^Arial$/);

    await call('/api/fonts/remove', { id: 'user:demo-kai' });
    assert.equal((await call('/api/overlay/library')).fonts.length, 0);
    for (const url of ['/overlay-picker.js', '/api/fonts/local']) assert.equal((await fetch(base + url)).status, 200, url);
  } finally {
    await app.close();
  }
});
