import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import {
  parseGuardLine,
  shouldArmGuard,
  guardBoundsOf,
  createGuardState,
  reduceGuardEvent,
  buildGuardAlertModel
} from '../src/core/zorder-guard-logic.mjs';
import { ZOrderGuardEngine } from '../src/core/zorder-guard-engine.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const workerScript = path.join(__dirname, '..', 'scripts', 'zorder-guard-worker.ps1');
const fixtureScript = path.join(__dirname, 'fixtures', 'zg-window.ps1');

// ───────────── 純邏輯（0 DOM、0 行程）─────────────

test('zorder-guard-logic: parseGuardLine 只吃 ZG_EVT 前綴的合法 JSON', () => {
  assert.deepEqual(parseGuardLine('ZG_EVT:{"type":"READY","hooks":true}'), { type: 'READY', hooks: true });
  assert.equal(parseGuardLine('hello'), null);
  assert.equal(parseGuardLine('ZG_EVT:{broken'), null);
  assert.equal(parseGuardLine('ZG_EVT:{"nope":1}'), null);
  assert.equal(parseGuardLine(null), null);
});

test('zorder-guard-logic: 只在獨立第二螢幕武裝，單螢幕 PiP 不武裝', () => {
  assert.equal(shouldArmGuard({ primary: false, width: 1920, height: 1080 }), true);
  assert.equal(shouldArmGuard({ primary: true, width: 640, height: 360, isPipStage: true }), false);
  assert.equal(shouldArmGuard({ primary: false, width: 0, height: 0 }), false);
  assert.equal(shouldArmGuard(null), false);
  assert.deepEqual(guardBoundsOf({ x: -1920, y: 0, width: 1920, height: 1080 }), { x: -1920, y: 0, width: 1920, height: 1080 });
});

test('zorder-guard-logic: reduce 狀態機 COVERED → RESTORED / FIGHT', () => {
  let s = createGuardState();
  s = reduceGuardEvent(s, { type: 'COVERED', by: 'chrome', title: 'x', pid: 1 });
  assert.equal(s.covered, true);
  assert.equal(s.offender.by, 'chrome');
  assert.equal(s.totalEpisodes, 1);
  s = reduceGuardEvent(s, { type: 'RESTORED', reactionMs: 12, reasserts: 1 });
  assert.equal(s.covered, false);
  assert.equal(s.lastReactionMs, 12);
  s = reduceGuardEvent(s, { type: 'FIGHT', by: 'obs64', pid: 9 });
  assert.equal(s.covered, true);
  assert.equal(s.unbeatable, true);
});

test('zorder-guard-logic: 警示模型 — 被蓋住與互搶為 critical sticky，搶回為 recovered', () => {
  assert.equal(buildGuardAlertModel({ type: 'COVERED', by: 'Teams' }).level, 'critical');
  assert.equal(buildGuardAlertModel({ type: 'FIGHT', by: 'x' }).sticky, true);
  assert.equal(buildGuardAlertModel({ type: 'UNBEATABLE', by: 'x' }).level, 'critical');
  const ok = buildGuardAlertModel({ type: 'RESTORED', reactionMs: 8 });
  assert.equal(ok.level, 'recovered');
  assert.equal(ok.sticky, false);
  assert.equal(buildGuardAlertModel({ type: 'STATUS' }), null);
});

test('ZOrderGuardEngine: mock 模式不啟動行程', async () => {
  const eng = new ZOrderGuardEngine({ workerScriptPath: workerScript, mockMode: true });
  const res = await eng.start();
  assert.equal(res.skipped, true);
  assert.equal(eng.updateBounds({ primary: false, width: 10, height: 10 }), false);
  await eng.shutdown();
});

test('static: worker 腳本為純 ASCII 且使用事件掛鉤', () => {
  const text = fs.readFileSync(workerScript, 'utf8');
  assert.ok(/^[\x00-\x7F]*$/.test(text), 'zorder-guard-worker.ps1 必須 100% ASCII');
  assert.ok(text.includes('SetWinEventHook'), '必須事件驅動而非純輪詢');
  assert.ok(text.includes('HWND_TOPMOST'));
});

// ───────────── Live Reality：真實 Win32 視窗閉環 ─────────────

const live = process.platform === 'win32' && process.env.ZG_SKIP_LIVE !== '1';

function startWindow({ title, rect, cmdFile, topmost }) {
  const args = ['-NoProfile', '-STA', '-ExecutionPolicy', 'Bypass', '-File', fixtureScript,
    '-Title', title, '-X', String(rect.x), '-Y', String(rect.y), '-W', String(rect.w), '-H', String(rect.h),
    '-CmdFile', cmdFile];
  if (topmost) args.push('-TopMost');
  const proc = spawn('powershell.exe', args, { stdio: 'ignore', windowsHide: true });
  return proc;
}

async function waitFor(fn, timeoutMs, stepMs = 10) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    const v = await fn();
    if (v) return v;
    await new Promise((r) => setTimeout(r, stepMs));
  }
  return null;
}

async function command(cmdFile, text) {
  await waitFor(() => !fs.existsSync(cmdFile), 2000);
  fs.writeFileSync(cmdFile, text, 'ascii');
}

async function probe(cmdFile, x, y) {
  const out = `${cmdFile}.out`;
  try { fs.rmSync(out, { force: true }); } catch { }
  await command(cmdFile, `PROBE ${x} ${y}`);
  const raw = await waitFor(() => (fs.existsSync(out) ? fs.readFileSync(out, 'ascii') : null), 3000);
  return raw ? raw.trim().replace(/^ROOT:/, '') : null;
}

test('Live Reality: 其他置頂視窗蓋住舞台 → 哨兵事件驅動搶回（WindowFromPoint 物證）', { skip: !live, timeout: 60000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zg-live-'));
  const rect = { x: 120, y: 120, w: 640, h: 360 };
  const stageTitle = 'Stage Display [ZGTest]';
  const stageCmd = path.join(dir, 'stage.cmd');
  const evilCmd = path.join(dir, 'evil.cmd');
  const stage = startWindow({ title: stageTitle, rect, cmdFile: stageCmd, topmost: true });
  const evil = startWindow({ title: 'ZG-Evil-Window', rect: { x: 100, y: 100, w: 700, h: 400 }, cmdFile: evilCmd, topmost: false });
  const eng = new ZOrderGuardEngine({ workerScriptPath: workerScript });
  const events = [];
  eng.on('event', (e) => events.push(e));
  try {
    assert.ok(await waitFor(() => fs.existsSync(`${stageCmd}.ready`) && fs.existsSync(`${evilCmd}.ready`), 20000), '測試視窗須成功開啟');
    const cx = rect.x + rect.w / 2;
    const cy = rect.y + rect.h / 2;
    const ready = await eng.start();
    assert.equal(ready.ok, true, '哨兵須就緒');
    assert.equal(ready.hooks, true, 'SetWinEventHook 須成功掛上');
    eng.send(`BOUNDS ${rect.x} ${rect.y} ${rect.w} ${rect.h}`);
    eng.send('ARM');

    // 基準：evil 非置頂，舞台在最上層，哨兵不應告警
    assert.equal(await probe(stageCmd, cx, cy), stageTitle, '基準：舞台應在最上層');
    await new Promise((r) => setTimeout(r, 1300));
    assert.equal(events.filter((e) => e.type === 'COVERED').length, 0, '舞台在最上層時不得誤報');

    // 製造事故：evil 變置頂並蓋住舞台
    await command(evilCmd, 'TOPMOST');
    const covered = await waitFor(() => events.find((e) => e.type === 'COVERED'), 3000, 5);
    assert.ok(covered, '必須偵測到被蓋住');
    assert.match(covered.title, /ZG-Evil-Window/);
    const restored = await waitFor(() => events.find((e) => e.type === 'RESTORED'), 3000, 5);
    assert.ok(restored, '必須自動搶回');
    assert.ok(restored.reactionMs < 500, `事件驅動反應須 < 500ms（實測 ${restored.reactionMs}ms）`);
    console.log(`[zorder-guard] 事件驅動搶回 reactionMs=${restored.reactionMs}`);

    // 獨立物證：舞台中心點最上層視窗確為舞台，而非 evil
    assert.equal(await probe(stageCmd, cx, cy), stageTitle, '搶回後 WindowFromPoint 必須是舞台');
  } finally {
    await eng.shutdown();
    for (const p of [stage, evil]) { try { p.kill(); } catch { } }
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Live Reality: 對手瘋狂互搶置頂 → 觸發 FIGHT 熔斷，不無限互搶', { skip: !live, timeout: 60000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zg-fight-'));
  const rect = { x: 120, y: 120, w: 640, h: 360 };
  const stageCmd = path.join(dir, 'stage.cmd');
  const evilCmd = path.join(dir, 'evil.cmd');
  const stage = startWindow({ title: 'Stage Display [ZGFight]', rect, cmdFile: stageCmd, topmost: true });
  const evil = startWindow({ title: 'ZG-Fighter', rect: { x: 100, y: 100, w: 700, h: 400 }, cmdFile: evilCmd, topmost: false });
  const eng = new ZOrderGuardEngine({ workerScriptPath: workerScript });
  const events = [];
  eng.on('event', (e) => events.push(e));
  try {
    assert.ok(await waitFor(() => fs.existsSync(`${stageCmd}.ready`) && fs.existsSync(`${evilCmd}.ready`), 20000));
    assert.equal((await eng.start()).ok, true);
    eng.send(`BOUNDS ${rect.x} ${rect.y} ${rect.w} ${rect.h}`);
    eng.send('ARM');
    await command(evilCmd, 'FIGHT_ON');
    const fight = await waitFor(() => events.find((e) => e.type === 'FIGHT' || e.type === 'UNBEATABLE'), 8000, 20);
    assert.ok(fight, '互搶時必須熔斷並告警');
    assert.match(fight.title, /ZG-Fighter/);
    eng.requestStatus();
    const status = await waitFor(() => events.find((e) => e.type === 'STATUS'), 3000);
    assert.ok(status, '應回報 STATUS');
    assert.ok(status.totalReasserts <= 12, `熔斷後不得無限互搶（totalReasserts=${status.totalReasserts}）`);
    const before = status.totalReasserts;
    // 超過 3 秒計數視窗仍須維持熔斷，且不得因對手閃爍就誤報「已搶回」
    events.length = 0;
    await new Promise((r) => setTimeout(r, 4500));
    assert.equal(events.filter((e) => e.type === 'RESTORED').length, 0, '互搶未停前不得回報已搶回');
    events.length = 0;
    eng.requestStatus();
    const status2 = await waitFor(() => events.find((e) => e.type === 'STATUS'), 3000);
    assert.equal(status2.totalReasserts, before, '熔斷期間不再重新置頂');
    // 對手收手後，舞台持續沒被蓋住 → 解除熔斷
    await command(evilCmd, 'FIGHT_OFF');
    await command(evilCmd, 'NOTOPMOST');
    assert.ok(await waitFor(() => events.find((e) => e.type === 'RESTORED'), 8000, 20), '對手收手後須解除熔斷');
  } finally {
    await eng.shutdown();
    for (const p of [stage, evil]) { try { p.kill(); } catch { } }
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
