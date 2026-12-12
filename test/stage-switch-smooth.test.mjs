import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createPptStageServer } from '../server.mjs';
import { DECK_ACTIONS } from '../src/core/deck-state-machine.mjs';
import { WebStageController } from '../src/core/web-stage-controller.mjs';
import { AmrtfBrowserSlot } from '../src/core/amrtf-native-controller.mjs';
import { STACK_UNDER_OVERLAY_CSHARP } from '../src/core/stage-window-stack.mjs';

const winOnly = { skip: process.platform !== 'win32' ? 'Windows only' : false };

const cueA = { id: 'web-a', url: 'https://example.invalid/a' };
const cueB = { id: 'web-b', url: 'https://example.invalid/b' };

function runPowerShell(script) {
  const encoded = Buffer.from(script, 'utf16le').toString('base64');
  return spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded], {
    encoding: 'utf8',
    timeout: 60000,
    windowsHide: true
  });
}

test('網頁舞台：預覽預熱後，播出不重新載入；播出中不打擾 PGM 視窗', async () => {
  const web = new WebStageController({ mockMode: true });
  const history = () => web.getStatus().commandHistory;

  assert.equal((await web.prewarm(cueA)).prewarmed, true);
  assert.equal(web.getState().visible, false, '預熱不可讓視窗上台');
  assert.equal(web.getState().activeCueId, null);

  await web.loadAndShow(cueA);
  assert.equal(history().find((h) => h.cmd === 'loadAndShow').warm, true);

  assert.equal((await web.prewarm(cueB)).skipped, true, 'PGM 播出中不可導頁');

  await web.hideAndPause();
  await web.loadAndShow(cueA);
  assert.ok(history().some((h) => h.cmd === 'resumeAndShow' && h.cueId === cueA.id));

  await web.hideAndPause();
  await web.prewarm(cueB);
  const before = history().length;
  await web.loadAndShow(cueA);
  assert.ok(
    history().slice(before).some((h) => h.cmd === 'loadAndShow' && h.cueId === cueA.id),
    '視窗已被 B 占用，回到 A 必須重新載入，不可當成續播'
  );
});

test('網頁舞台：導頁、縮放、字級都完成後視窗才上台', async () => {
  const web = new WebStageController({ mockMode: false });
  const calls = [];
  web._ensureBrowserRunning = async () => true;
  web._sendCdp = async (method) => { calls.push(method); return {}; };
  web._waitForPageReady = async () => { calls.push('ready'); return true; };
  web._evalMediaScript = async (expr) => {
    if (expr.includes('style.zoom')) calls.push('zoom');
    return null;
  };
  web.applyTextSize = async () => { calls.push('textSize'); return { ok: true }; };
  web._setWindowVisibility = async (show) => { calls.push(`visible:${show}`); };
  web.captureFrame = async () => {};
  web._schedulePgmCapture = () => {};

  await web.loadAndShow(cueA);
  const shown = calls.indexOf('visible:true');
  for (const step of ['Page.navigate', 'ready', 'zoom', 'textSize']) {
    const at = calls.indexOf(step);
    assert.ok(at >= 0 && at < shown, `${step} 必須在視窗顯示之前`);
  }
});

test('手抄稿：樣式與控制列同步完成後視窗才上台', async () => {
  const slot = new AmrtfBrowserSlot({ slotName: 'pgm', mockMode: false });
  const calls = [];
  slot._ensureBrowserRunning = async () => true;
  slot._ensureTabForUrl = async () => ({ targetId: 't1', sessionId: 's1', loaded: true });
  slot._sendCdp = async (method) => { calls.push(method); return {}; };
  slot._injectRuntimeBridge = async () => { calls.push('bridge'); };
  slot._injectCleanStyling = async () => { calls.push('styling'); };
  slot._syncNativeControls = async () => { calls.push('controls'); };
  slot._setWindowVisibility = async (show) => { calls.push(`visible:${show}`); };
  slot._startPolling = () => {};
  slot.captureFrame = async () => {};

  await slot.loadCue({ id: 'm1', url: 'https://example.invalid/m1' }, { showWindow: true });
  const shown = calls.indexOf('visible:true');
  for (const step of ['bridge', 'styling', 'controls', 'Target.activateTarget']) {
    const at = calls.indexOf(step);
    assert.ok(at >= 0 && at < shown, `${step} 必須在視窗顯示之前`);
  }
});

test('切換舞台：新畫面顯示後，舊的瀏覽器視窗才收起', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ppt-switch-'));
  const srv = await createPptStageServer({
    port: 0,
    mockPpt: true,
    amrtfAutoConnect: false,
    webCuesPath: path.join(tmpDir, 'cues.json')
  });

  try {
    const added = await fetch(`http://127.0.0.1:${srv.port}/api/web-cues`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ rawText: '測試網頁\nhttps://lamrim.xyz/player2/?n1=12A&st1=747&n2=12B&et2=240' })
    }).then((r) => r.json());
    const cue = added.cues[0];

    await srv.handleAction(DECK_ACTIONS.LOAD_WEB_PVW, { cueId: cue.id });
    assert.ok(
      srv.webStageController.getStatus().commandHistory.some((h) => h.cmd === 'prewarm' && h.cueId === cue.id),
      '放進預覽就要預熱播出視窗'
    );
    await srv.handleAction(DECK_ACTIONS.CUT_SWAP);
    assert.equal(srv.stateMachine.getState().outputMode, 'web');

    const order = [];
    const spy = (target, name, label) => {
      const original = target[name].bind(target);
      target[name] = async (...args) => {
        order.push(label);
        return original(...args);
      };
    };
    spy(srv.amrtfController, 'loadAndShow', 'amrtf:show');
    spy(srv.webStageController, 'hideAndPause', 'web:hide');

    await srv.handleAction(DECK_ACTIONS.PLAY_AMRTF_PGM);
    assert.deepEqual(order, ['amrtf:show', 'web:hide']);
  } finally {
    await srv.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Win32：播出視窗排在疊加層正下方，沒有疊加層時退回置頂', winOnly, () => {
  const script = `
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
Add-Type @"
using System;
using System.Runtime.InteropServices;
public class StackProbe {
  [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr hWnd, IntPtr hWndInsertAfter, int X, int Y, int cx, int cy, uint uFlags);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern IntPtr GetWindow(IntPtr hWnd, uint uCmd);
  public static readonly IntPtr HWND_TOPMOST = new IntPtr(-1);
${STACK_UNDER_OVERLAY_CSHARP}
  public static bool IsBelow(IntPtr upper, IntPtr lower) {
    IntPtr h = upper;
    while ((h = GetWindow(h, 2)) != IntPtr.Zero) { if (h == lower) return true; }
    return false;
  }
}
"@
function New-ProbeForm {
  $f = New-Object System.Windows.Forms.Form
  $f.ShowInTaskbar = $false
  $f.StartPosition = 'Manual'
  $f.Location = New-Object System.Drawing.Point(-30000, -30000)
  $f.Show()
  return $f
}
$overlay = New-ProbeForm
$stage = New-ProbeForm
[void][StackProbe]::SetWindowPos($overlay.Handle, [StackProbe]::HWND_TOPMOST, 0, 0, 0, 0, 0x13)
[StackProbe]::PlaceInStack($stage.Handle, $overlay.Handle.ToInt64(), -30000, -30000, 320, 200, 0x10)
"below=$([StackProbe]::IsBelow($overlay.Handle, $stage.Handle))"
"topmost=$([StackProbe]::IsTopmostWindow($stage.Handle))"
[StackProbe]::PlaceInStack($stage.Handle, 0, -30000, -30000, 320, 200, 0x10)
"fallbackAbove=$([StackProbe]::IsBelow($stage.Handle, $overlay.Handle))"
$stage.Close(); $overlay.Close()
`;
  const res = runPowerShell(script);
  assert.match(res.stdout, /below=True/, res.stderr);
  assert.match(res.stdout, /topmost=True/);
  assert.match(res.stdout, /fallbackAbove=True/);
});

test('Win32：兩個舞台控制器產生的視窗腳本可編譯執行，且使用完整舞台尺寸', winOnly, () => {
  const stageBounds = { x: 1920, y: 0, width: 1920, height: 1080 };
  const web = new WebStageController({
    stageBounds,
    profileDir: path.join(os.tmpdir(), 'ppt-switch-probe-web'),
    getOverlayHwnd: () => 1234
  });
  const slot = new AmrtfBrowserSlot({ stageBounds, profileDir: path.join(os.tmpdir(), 'ppt-switch-probe-amrtf') });

  for (const controller of [web, slot]) {
    controller.chromeProc = { pid: 999999 };
    const script = controller._buildWin32Script(true);
    assert.match(script, /::Apply\(\$pids, 1, 1920, 0, 1920, 1080, 0, \d+\)/);
    const res = runPowerShell(`$ErrorActionPreference = 'Stop'\n${script}\n'COMPILED'`);
    assert.match(res.stdout, /COMPILED/, res.stderr);
  }
});
