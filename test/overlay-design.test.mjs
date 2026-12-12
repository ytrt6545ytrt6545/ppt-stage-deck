// 時間／倒數的版型、字型、背景：定義完整性、存取路由、送往第二螢幕的內容
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import {
  OVERLAY_FONTS, OVERLAY_LAYOUTS, OVERLAY_BACKDROPS, OVERLAY_TEMPLATES,
  normalizeOverlayDesign, fitMainSize, ringFraction
} from '../src/core/overlay-design.mjs';
import { normalizeOverlayItem } from '../src/core/overlay-logic.mjs';
import { createPptStageServer } from '../server.mjs';
import { createFontInstaller } from '../src/core/font-installer.mjs';

const pub = (rel) => fileURLToPath(new URL(`../public/${rel}`, import.meta.url));

test('[OVD-T1] 字型附授權檔、版型只引用存在的字型／版面／背景', () => {
  for (const f of OVERLAY_FONTS.filter((x) => x.file)) {
    // 字型檔本身不進版控，這裡驗下載清單；授權檔要隨原始碼附上
    assert.match(f.download.url, /^https:\/\//, f.id);
    assert.match(f.download.sha256, /^[0-9a-f]{64}$/, f.id);
    assert.ok(f.download.bytes > 0, f.id);
    assert.ok(fs.existsSync(pub(`fonts/${path.dirname(f.file)}/OFL.txt`)), `${f.id} 缺授權檔`);
  }
  for (const b of OVERLAY_BACKDROPS) assert.ok(fs.existsSync(pub(`overlay-art/${b.id}.png`)), b.id);
  for (const t of OVERLAY_TEMPLATES) {
    assert.ok(OVERLAY_FONTS.some((f) => f.id === t.fontId), t.id);
    assert.ok(OVERLAY_LAYOUTS[t.layout], t.id);
    assert.deepEqual(normalizeOverlayDesign(t, 'countdown'), {
      fontId: t.fontId, layout: t.layout, backdrop: t.backdrop, heading: t.heading
    });
  }
});

test('[OVD-T2] 不認得的值回到預設；字卡不套版面；外部網址不可當背景', () => {
  assert.deepEqual(normalizeOverlayDesign({ fontId: 'x', layout: 'x', backdrop: 'http://a/b.png' }, 'clock'),
    { fontId: 'system', layout: 'box', backdrop: '', heading: '' });
  assert.deepEqual(normalizeOverlayDesign({ fontId: 'kai', layout: 'hero', backdrop: 'night', heading: 'a' }, 'card'),
    { fontId: 'kai', layout: 'box', backdrop: '', heading: '' });
  assert.equal(normalizeOverlayDesign({ layout: 'hero', backdrop: '/media-pool/images/a.png' }, 'clock').backdrop, '/media-pool/images/a.png');
  assert.equal(normalizeOverlayItem({ channel: 'clk', design: { fontId: 'serif' } }).design.fontId, 'serif');
});

test('[OVD-T3] 長字串自動縮小、環形比例夾在 0~1', () => {
  const hero = { layout: 'hero', fontId: 'sans' };
  assert.equal(fitMainSize('09:59', hero), OVERLAY_LAYOUTS.hero.main);
  assert.ok(fitMainSize('法會即將開始請大家就座', hero) < OVERLAY_LAYOUTS.hero.main);
  assert.equal(ringFraction(500, 1000), 0.5);
  assert.equal(ringFraction(2000, 1000), 1);
  assert.equal(ringFraction(-1, 1000), 0);
});

test('[OVD-T4] 伺服器提供字型與背景，且把本機路徑交給第二螢幕', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'stagedeck-ovd-'));
  const opts = { port: 0, mockPpt: true, overlayFontDir: path.join(root, 'fonts') };
  for (const f of OVERLAY_FONTS.filter((x) => x.file)) {
    fs.mkdirSync(path.dirname(path.join(opts.overlayFontDir, f.file)), { recursive: true });
    if (f.id !== 'kai') fs.writeFileSync(path.join(opts.overlayFontDir, f.file), 'dummy');
  }
  fs.writeFileSync(path.join(opts.overlayFontDir, 'sans', 'OFL.txt'), 'license');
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
    const get = async (url) => (await fetch(base + url)).status;
    const fonts = await (await fetch(`${base}/api/fonts/status`)).json();
    assert.equal(fonts.missingCount, 1);
    assert.equal(fonts.installed.kai, false);
    assert.equal(fonts.installed.serif, true);
    assert.equal(await get('/core/overlay-design.mjs'), 200);
    assert.equal(await get('/fonts/digital/DSEG7Classic-Bold.ttf'), 200);
    assert.equal(await get('/overlay-art/night.png'), 200);
    assert.equal(await get('/fonts/sans/OFL.txt'), 404);
    assert.equal(await get('/fonts/..%2F..%2Fpackage.json'), 404);

    const bytes = fs.readFileSync(pub('overlay-art/frame-gold.png'));
    const up = await (await fetch(`${base}/api/library/upload?filename=${encodeURIComponent('我的 背景.png')}`, {
      method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: bytes
    })).json();
    const url = up.state.libraryPool.find((x) => x.id === up.libraryId).url.split('?')[0];

    const act = async (action, payload) => {
      const res = await fetch(`${base}/api/action`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action, payload })
      });
      assert.equal(res.status, 200, action);
    };
    const load = (design) => act('DSK_LOAD_CHANNEL', {
      channel: 'tmr', resetTimer: true,
      overlay: { channel: 'tmr', design, countdownConfig: { mode: 'duration', durationSec: 60 } }
    });
    const stage = async () => {
      for (let i = 0; i < 40; i++) {
        const ov = sent?.overlays?.find((o) => o.kind === 'countdown');
        if (ov) return ov.stageDesign;
        await new Promise((r) => setTimeout(r, 50));
      }
      return null;
    };

    await load({ fontId: 'serif', layout: 'hero', backdrop: url, heading: '法會即將開始' });
    await act('DSK_TOGGLE_ON_AIR', { channel: 'tmr', onAir: true });
    let sd = await stage();
    assert.equal(sd.heading, '法會即將開始');
    assert.equal(sd.spec.w, 1920);
    assert.ok(fs.existsSync(sd.backdropPath), sd.backdropPath);
    assert.match(sd.fontUri, /^file:.*\/fonts\/serif\/#Noto Serif TC$/);

    sent = null;
    await load({ fontId: 'kai', layout: 'plaque' });
    assert.equal((await stage()).fontUri, '', '沒下載的字型交給第二螢幕用系統字');

    sent = null;
    await load({ fontId: 'bebas', layout: 'plaque', backdrop: 'frame-gold' });
    sd = await stage();
    assert.equal(sd.backdropPath, pub('overlay-art/frame-gold.png'));
    assert.match(sd.headingFontUri, /#Noto Sans TC$/);
  } finally {
    await app.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('[OVD-T5] 字型下載：內容相符才落地，失敗不留半個檔案', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'stagedeck-font-'));
  const body = Buffer.from('font-bytes');
  const sha = crypto.createHash('sha256').update(body).digest('hex');
  const font = (id, sha256) => ({ id, label: id, file: `${id}/${id}.ttf`, download: { bytes: body.length, sha256, url: `https://fonts.invalid/${id}` } });
  const done = [];
  try {
    const installer = createFontInstaller({
      fontDir: dir,
      fonts: [font('ok', sha), font('tampered', '0'.repeat(64)), font('offline', sha)],
      fetchImpl: async (url) => {
        if (url.endsWith('offline')) throw new Error('offline');
        return new Response(body);
      },
      onInstalled: (f) => done.push(f.id)
    });
    assert.equal(installer.status().missingCount, 3);
    assert.equal(installer.start().downloading, true);
    await installer.wait();
    const st = installer.status();
    assert.deepEqual(st.installed, { ok: true, tampered: false, offline: false });
    assert.equal(st.errors.length, 2);
    assert.equal(st.downloading, false);
    assert.deepEqual(done, ['ok']);
    assert.deepEqual(fs.readdirSync(dir, { recursive: true }).filter((f) => f.endsWith('.part') || f.includes('tampered.ttf')), []);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});