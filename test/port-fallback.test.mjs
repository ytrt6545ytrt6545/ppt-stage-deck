import test from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createPptStageServer } from '../server.mjs';

function occupyPort(port) {
  return new Promise((resolve, reject) => {
    const blocker = net.createServer();
    blocker.once('error', reject);
    blocker.listen(port, '0.0.0.0', () => resolve(blocker));
  });
}

test('createPptStageServer 遇 EADDRINUSE 時應自動順延至下一個可用埠號而不崩潰', async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ppt-stage-port-fallback-'));
  // 先向 OS 取得一個閒置起始埠號，再主動佔用它與下一個埠號
  const probe = await occupyPort(0);
  const basePort = probe.address().port;
  await new Promise((r) => probe.close(r));

  const blocker1 = await occupyPort(basePort);
  let blocker2 = null;
  try {
    blocker2 = await occupyPort(basePort + 1);
  } catch {
    // 若 basePort + 1 已被系統佔用，一樣可驗證會跳過它
  }

  let instance = null;
  try {
    instance = await createPptStageServer({
      port: basePort,
      maxPortAttempts: 10,
      mockPpt: true,
      slidesDir: path.join(tmpRoot, 'slides'),
      videosDir: path.join(tmpRoot, 'videos'),
      previewsDir: path.join(tmpRoot, 'previews'),
      imagesDir: path.join(tmpRoot, 'images'),
      audiosDir: path.join(tmpRoot, 'audios'),
      recordingsDir: path.join(tmpRoot, 'recordings'),
      textsDir: path.join(tmpRoot, 'texts')
    });

    assert.ok(instance.port >= basePort + 2, `預期自動順延至少至 ${basePort + 2}，實際為 ${instance.port}`);
    assert.ok(instance.port < basePort + 10, `預期在最大嘗試次數內綁定成功，實際為 ${instance.port}`);

    // 確認順延後的伺服器能正常回應 HTTP /api/health
    const res = await fetch(`http://127.0.0.1:${instance.port}/api/state`);
    assert.equal(res.status, 200);
  } finally {
    if (instance) await instance.close();
    await new Promise((r) => blocker1.close(r));
    if (blocker2) await new Promise((r) => blocker2.close(r));
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});
