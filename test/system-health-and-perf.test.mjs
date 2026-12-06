// ============================================================================
// 🩺 Test Suite: 系統資源優化（PDF 動態上限 / 廣播微批次合併 / 按需計時器）＆ A+B+C 健康監控
// ============================================================================

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';
import { computeDocVectorBackingCap, DOC_PDF_CACHE_LIMIT } from '../src/core/doc-deck-logic.mjs';
import { parseTasklistCsvMemoryMap, evaluateSystemHealth } from '../src/core/system-health-logic.mjs';
import { DECK_ACTIONS } from '../src/core/deck-state-machine.mjs';
import { createPptStageServer } from '../server.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const projectRoot = path.resolve(__dirname, '..');

function makeTempWorkspace() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'stagedeck-health-test-'));
  return {
    root,
    slidesDir: path.join(root, 'slides'),
    docsDir: path.join(root, 'docs'),
    videosDir: path.join(root, 'videos'),
    previewsDir: path.join(root, 'previews'),
    imagesDir: path.join(root, 'images'),
    audiosDir: path.join(root, 'audios'),
    recordingsDir: path.join(root, 'recordings'),
    textsDir: path.join(root, 'texts'),
    libraryDir: path.join(root, 'media-pool'),
    keyVisualDir: path.join(root, 'key-visual'),
    webCuesPath: path.join(root, 'web-cues', 'cues.json'),
    amrtfCuesPath: path.join(root, 'amrtf-cues', 'cues.json'),
    overlayCuesPath: path.join(root, 'overlay-cues', 'cues.json'),
    logsDir: path.join(root, 'logs')
  };
}

function findBrowserExe() {
  const candidates = [
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe'
  ];
  return candidates.find((p) => fs.existsSync(p)) || null;
}

function httpGetJson(url) {
  return new Promise((resolve, reject) => {
    http.get(url, (res) => {
      let data = '';
      res.on('data', (c) => { data += c; });
      res.on('end', () => {
        try { resolve(JSON.parse(data)); } catch (e) { reject(e); }
      });
    }).on('error', reject);
  });
}

async function waitForCondition(fn, timeoutMs = 10000, intervalMs = 100) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const val = await fn();
      if (val) return val;
    } catch {}
    await new Promise((r) => setTimeout(r, intervalMs));
  }
  return null;
}

test('[Perf-1] 0-DOM PDF.js 向量上限依容器縮放與 LRU 快取上限', () => {
  assert.equal(DOC_PDF_CACHE_LIMIT, 4);
  // /stage 1920x1080 大螢幕維持最高畫質 3600
  assert.equal(computeDocVectorBackingCap({ containerWidth: 1920, containerHeight: 1080, devicePixelRatio: 1 }), 3600);
  assert.equal(computeDocVectorBackingCap({ containerWidth: 0, containerHeight: 0 }), 3600);

  // 主控台小監看框 (520x292, DPR=1.25) 應顯著降載以節省記憶體與算圖
  const deskCap = computeDocVectorBackingCap({ containerWidth: 520, containerHeight: 292, devicePixelRatio: 1.25 });
  assert.ok(deskCap >= 1280 && deskCap < 2000, `小監看框向量上限應落於 [1280, 2000)，實際=${deskCap}`);
});

test('[Perf-2] 0-DOM 系統健康評級分級、白話文案與 tasklist CSV 千分位解析', () => {
  const csv = [
    '"chrome.exe","1234","Console","1","256,120 K"',
    '"POWERPNT.EXE","5678","Console","1","1,024,000 K"'
  ].join('\n');
  const pidMap = parseTasklistCsvMemoryMap(csv);
  assert.equal(pidMap.get(1234), 250.1);
  assert.equal(pidMap.get(5678), 1000);

  const healthy = evaluateSystemHealth({
    totalMemBytes: 16 * 1024 * 1024 * 1024,
    freeMemBytes: 8 * 1024 * 1024 * 1024,
    nodeRssBytes: 120 * 1024 * 1024,
    nodeHeapUsedBytes: 55 * 1024 * 1024,
    eventLoopLagMs: 4,
    engines: [
      { id: 'ppt', label: 'PowerPoint 引擎', active: true, pid: 5678, memoryMB: 1000 },
      { id: 'amrtf', label: '大慈恩手抄稿', active: false }
    ],
    wsClientCount: 2,
    broadcastStats: { sentCount: 10, coalescedCount: 4 }
  });
  assert.equal(healthy.level, 'healthy');
  assert.equal(healthy.pillLabel, '順暢 · 餘 8.0G');
  assert.equal(healthy.activeEngineCount, 1);
  assert.equal(healthy.broadcastStats.coalescedCount, 4);

  const memWarn = evaluateSystemHealth({
    totalMemBytes: 16 * 1024 * 1024 * 1024,
    freeMemBytes: 1200 * 1024 * 1024,
    eventLoopLagMs: 5
  });
  assert.equal(memWarn.level, 'warn');
  assert.match(memWarn.pillLabel, /記憶體偏緊/);

  const memCrit = evaluateSystemHealth({
    totalMemBytes: 16 * 1024 * 1024 * 1024,
    freeMemBytes: 500 * 1024 * 1024,
    eventLoopLagMs: 5
  });
  assert.equal(memCrit.level, 'critical');
  assert.match(memCrit.pillLabel, /記憶體吃緊/);

  const lagWarn = evaluateSystemHealth({
    totalMemBytes: 16 * 1024 * 1024 * 1024,
    freeMemBytes: 10 * 1024 * 1024 * 1024,
    eventLoopLagMs: 320
  });
  assert.equal(lagWarn.level, 'warn');
  assert.match(lagWarn.pillLabel, /負載偏高/);
});

test('[Perf-3] 伺服器廣播微批次合併、/api/system/health (A+B+C) 與黑盒子快照整合 ＋ CDP 介面檢視', async () => {
  const wsEnv = makeTempWorkspace();
  const srv = await createPptStageServer({ port: 0, mockPpt: true, ...wsEnv });
  const baseUrl = `http://127.0.0.1:${srv.port}`;

  try {
    // 1. 建立 WebSocket 連線，於同一個同步 Tick 連發 5 次 Action，驗證 microtask 微批次合併為 1 次 STATE_UPDATE
    const client = new WebSocket(`ws://127.0.0.1:${srv.port}/?client=desk`);
    const receivedUpdates = [];
    await new Promise((resolve, reject) => {
      client.once('open', resolve);
      client.once('error', reject);
    });
    client.on('message', (raw) => {
      try {
        const msg = JSON.parse(raw.toString());
        if (msg.type === 'STATE_UPDATE') receivedUpdates.push(msg.data);
      } catch {}
    });

    // 等初始 INIT_INFO / STATE_UPDATE 到達後清空紀錄
    await waitForCondition(() => receivedUpdates.length >= 1, 3000);
    receivedUpdates.length = 0;

    // 同步於同一 Tick 連續呼叫 5 次 broadcastState（搭配 1 次狀態切換），驗證 queueMicrotask 合併為 1 次 STATE_UPDATE
    await srv.handleAction(DECK_ACTIONS.TOGGLE_BLACK);
    await new Promise((r) => setTimeout(r, 40));
    receivedUpdates.length = 0;

    srv.broadcastState();
    srv.broadcastState();
    srv.broadcastState();
    srv.broadcastState();
    srv.broadcastState();
    await new Promise((r) => setTimeout(r, 60));

    assert.equal(receivedUpdates.length, 1, `同 Tick 連續 5 次 broadcastState 應合併為 1 次廣播，實際=${receivedUpdates.length}`);

    // 2. 驗證 /api/system/health 與 ?detail=1
    const healthBasic = await fetch(`${baseUrl}/api/system/health`).then((r) => r.json());
    assert.equal(healthBasic.ok, true);
    assert.equal(healthBasic.detailIncluded, false);
    assert.ok(['healthy', 'warn', 'critical'].includes(healthBasic.level));
    assert.ok(healthBasic.broadcastStats.coalescedCount >= 4, `應記錄至少 4 次合併省包，實際=${healthBasic.broadcastStats.coalescedCount}`);

    const healthDetail = await fetch(`${baseUrl}/api/system/health?detail=1`).then((r) => r.json());
    assert.equal(healthDetail.ok, true);
    assert.equal(healthDetail.detailIncluded, true);
    assert.ok(Array.isArray(healthDetail.engines) && healthDetail.engines.length >= 5);

    // 3. 驗證方案 A：一鍵抓問題 /api/diagnostics/snapshot 報告內必須含 systemHealth 快照
    const snap = await fetch(`${baseUrl}/api/diagnostics/snapshot`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ note: 'health_integration_test' })
    }).then((r) => r.json());
    assert.equal(snap.ok, true);
    const reportJson = JSON.parse(fs.readFileSync(path.join(snap.dir, 'report.json'), 'utf8'));
    assert.ok(reportJson.systemHealth && reportJson.systemHealth.memory, '抓問題 report.json 必須收錄 systemHealth 快照');
    assert.ok(Array.isArray(reportJson.systemHealth.engines), '抓問題 systemHealth 必須包含背景引擎狀態清單');

    client.close();

    // 4. 若環境有 Chrome/Edge，透過無頭 CDP 驗證頂部膠囊、展開面板與零水平溢位，並保存截圖
    const browserExe = findBrowserExe();
    if (browserExe) {
      const debugPort = 19600 + Math.floor(Math.random() * 250);
      const cdpProfile = path.join(wsEnv.root, 'chrome-health-cdp');
      fs.mkdirSync(cdpProfile, { recursive: true });
      const chromeProc = spawn(browserExe, [
        `--remote-debugging-port=${debugPort}`,
        `--user-data-dir=${cdpProfile}`,
        '--headless=new',
        '--disable-gpu',
        '--no-first-run',
        '--no-default-browser-check',
        '--window-size=1440,900',
        baseUrl
      ], { stdio: 'ignore', windowsHide: true });

      let cdpWs = null;
      try {
        const targets = await waitForCondition(async () => {
          const list = await httpGetJson(`http://127.0.0.1:${debugPort}/json/list`);
          return Array.isArray(list) && list.find((t) => t.type === 'page' && t.url.includes('127.0.0.1')) ? list : null;
        }, 10000);
        assert.ok(targets, 'Chrome CDP 應開啟主控台分頁');
        const target = targets.find((t) => t.type === 'page' && t.url.includes('127.0.0.1'));
        cdpWs = new WebSocket(target.webSocketDebuggerUrl);
        await new Promise((resolve, reject) => {
          cdpWs.once('open', resolve);
          cdpWs.once('error', reject);
        });

        let seq = 0;
        const pending = new Map();
        cdpWs.on('message', (raw) => {
          const msg = JSON.parse(raw.toString());
          if (msg.id && pending.has(msg.id)) {
            const { resolve, reject } = pending.get(msg.id);
            pending.delete(msg.id);
            if (msg.error) reject(new Error(msg.error.message));
            else resolve(msg.result);
          }
        });
        const sendCdp = (method, params = {}) => {
          const id = ++seq;
          return new Promise((resolve, reject) => {
            pending.set(id, { resolve, reject });
            cdpWs.send(JSON.stringify({ id, method, params }));
          });
        };
        const evalCdp = async (expression) => {
          const r = await sendCdp('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
          return r?.result?.value;
        };

        const pillReady = await waitForCondition(async () => {
          return evalCdp(`(() => {
            const t = document.getElementById('systemHealthText')?.textContent?.trim() || '';
            return (t.includes('順暢') || t.includes('偏緊') || t.includes('吃緊') || t.includes('負載')) ? t : null;
          })()`);
        }, 8000);
        assert.ok(pillReady, '頂部健康膠囊必須成功載入並顯示白話健康狀態');

        await evalCdp(`document.getElementById('btnSystemHealthPill').click()`);
        const popReady = await waitForCondition(async () => {
          return evalCdp(`(() => {
            const pop = document.getElementById('systemHealthPopover');
            const rows = document.querySelectorAll('#sysHealthEngineList .health-engine-row');
            const overflow = document.documentElement.scrollWidth > document.documentElement.clientWidth;
            if (!pop || pop.style.display === 'none' || rows.length < 5) return null;
            return { rowCount: rows.length, overflow, headline: document.getElementById('sysHealthHeadline')?.textContent?.trim() };
          })()`);
        }, 8000);
        assert.ok(popReady, '點擊頂部膠囊應展開系統資源健檢面板並列出各引擎');
        assert.equal(popReady.overflow, false, '加入健康膠囊與展開面板後，主控台不得出現水平溢位');

        const shot = await sendCdp('Page.captureScreenshot', { format: 'png' });
        const shotPath = path.join(projectRoot, 'artifacts', 'system-health-popover.png');
        fs.mkdirSync(path.dirname(shotPath), { recursive: true });
        fs.writeFileSync(shotPath, Buffer.from(shot.data, 'base64'));
      } finally {
        try { cdpWs?.close(); } catch {}
        try { chromeProc.kill(); } catch {}
      }
    }
  } finally {
    await srv.close();
    try { fs.rmSync(wsEnv.root, { recursive: true, force: true }); } catch {}
  }
});
