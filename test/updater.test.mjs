// ============================================================================
// 🧪 Updater 單元測試 (test/updater.test.mjs)
// 驗證 semverCompare 邏輯、GitHub API 降級快取、資產排除保護與各情境安全閉環
// ============================================================================

import test from 'node:test';
import assert from 'node:assert/strict';
import { compareSemver, Updater } from '../src/core/updater.mjs';

test('[Updater-1] compareSemver 語意化版本比對邏輯', () => {
  assert.equal(compareSemver('1.0.1', '1.0.0'), 1);
  assert.equal(compareSemver('v1.0.1', '1.0.0'), 1);
  assert.equal(compareSemver('1.1.0', '1.0.9'), 1);
  assert.equal(compareSemver('2.0.0', '1.9.9'), 1);
  assert.equal(compareSemver('1.0.0', '1.0.0'), 0);
  assert.equal(compareSemver('v1.0.0', '1.0.0'), 0);
  assert.equal(compareSemver('1.0.0', '1.0.1'), -1);
  assert.equal(compareSemver('1.0.0', '1.1.0'), -1);
  assert.equal(compareSemver('0.9.9', '1.0.0'), -1);
});

test('[Updater-2] checkUpdate 在 GitHub 回傳新版本時正常解析', async () => {
  const mockFetch = async () => ({
    ok: true,
    json: async () => ({
      tag_name: 'v1.0.5',
      name: 'v1.0.5 重要效能修復',
      body: '- 修復雙監視器切換延遲\n- 新增快捷鍵',
      published_at: '2026-11-17T12:00:00Z',
      html_url: 'https://github.com/test/repo/releases/v1.0.5'
    })
  });

  const updater = new Updater({ projectRoot: process.cwd() });
  // 覆寫本地版本為 1.0.0 進行測試
  updater.getCurrentVersion = () => '1.0.0';

  const res = await updater.checkUpdate({ force: true, fetchFn: mockFetch });
  assert.equal(res.ok, true);
  assert.equal(res.hasUpdate, true);
  assert.equal(res.latestVersion, '1.0.5');
  assert.equal(res.currentVersion, '1.0.0');
  assert.match(res.releaseNotes, /修復雙監視器/);
});

test('[Updater-3] checkUpdate 在同版本或較舊版本時標記 hasUpdate: false', async () => {
  const mockFetch = async () => ({
    ok: true,
    json: async () => ({
      tag_name: 'v1.0.0',
      name: 'v1.0.0 首發版本',
      body: '初始發布',
      html_url: 'https://github.com/test/repo/releases/v1.0.0'
    })
  });

  const updater = new Updater({ projectRoot: process.cwd() });
  updater.getCurrentVersion = () => '1.0.0';

  const res = await updater.checkUpdate({ force: true, fetchFn: mockFetch });
  assert.equal(res.ok, true);
  assert.equal(res.hasUpdate, false);
  assert.equal(res.latestVersion, '1.0.0');
});

test('[Updater-4] checkUpdate 遭遇網路離線或 404 時優雅降級不崩潰', async () => {
  const mockFetchFail = async () => {
    throw new Error('ENOTFOUND api.github.com');
  };

  const updater = new Updater({ projectRoot: process.cwd() });
  const res = await updater.checkUpdate({ force: true, fetchFn: mockFetchFail });
  assert.equal(res.ok, false);
  assert.equal(res.hasUpdate, false);
  assert.match(res.error, /ENOTFOUND/);
});

test('[Updater-5] Releases API 回傳 404 時自動降級讀取 master package.json 偵測新版本', async () => {
  const mockFetchFallback = async (url) => {
    if (String(url).includes('/releases/latest')) {
      return { ok: false, status: 404 };
    }
    return {
      ok: true,
      json: async () => ({
        version: '1.2.0',
        description: '現場雙軌控場新版'
      })
    };
  };

  const updater = new Updater({ projectRoot: process.cwd() });
  updater.getCurrentVersion = () => '1.1.0';

  const res = await updater.checkUpdate({ force: true, fetchFn: mockFetchFallback });
  assert.equal(res.ok, true);
  assert.equal(res.source, 'package.json');
  assert.equal(res.hasUpdate, true);
  assert.equal(res.latestVersion, '1.2.0');
  assert.match(res.zipUrl, /archive\/refs\/heads\/master\.zip$/);
});

test('[Updater-6] shouldCopyInZip 嚴格保護私有素材、環境與機密設定不被覆蓋', () => {
  const blocked = [
    'assets',
    'assets/slides/demo.pptx',
    'assets/media-pool/videos/intro.mp4',
    'runtime/node.exe',
    'dist/PPT-Stage-Deck-Portable/server.mjs',
    'node_modules/ws/index.js',
    'logs/app.log',
    'scratch/tmp.mjs',
    'artifacts/snap.png',
    '.tmp_update/test.txt',
    '.git/config',
    '.env',
    'start-ppt-deck.bat'
  ];
  for (const p of blocked) {
    assert.equal(Updater.shouldCopyInZip(p), false, `應排除路徑: ${p}`);
  }

  const allowed = [
    'server.mjs',
    'package.json',
    'README.md',
    'src/core/updater.mjs',
    'public/app.js',
    'public/index.html'
  ];
  for (const p of allowed) {
    assert.equal(Updater.shouldCopyInZip(p), true, `應允許覆蓋路徑: ${p}`);
  }
});

test('[Updater-7] performUpdate 在已是最新版時回傳 alreadyLatest: true 且不執行拉取', async () => {
  const mockFetchLatest = async () => ({
    ok: true,
    json: async () => ({
      tag_name: 'v1.1.0',
      name: 'v1.1.0',
      body: 'latest'
    })
  });

  const updater = new Updater({ projectRoot: process.cwd() });
  updater.getCurrentVersion = () => '1.1.0';
  let gitCalled = false;
  updater._updateViaGit = async () => {
    gitCalled = true;
    return { ok: true };
  };

  const res = await updater.performUpdate({ fetchFn: mockFetchLatest });
  assert.equal(res.ok, true);
  assert.equal(res.alreadyLatest, true);
  assert.equal(gitCalled, false);
});
