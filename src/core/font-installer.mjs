/**
 * 疊加字型不進版控，安裝後由操作員按鈕下載。
 * 只下載 OVERLAY_FONTS 內固定版本的網址，SHA-256 相符才落地。
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { OVERLAY_FONTS } from './overlay-design.mjs';

export function createFontInstaller({ fontDir, fonts = OVERLAY_FONTS, fetchImpl = fetch, onInstalled = () => {} }) {
  const list = fonts.filter((f) => f.download);
  const isInstalled = (f) => fs.existsSync(path.join(fontDir, f.file));
  const progress = { done: 0, total: 0, current: '', errors: [] };
  let job = null;

  function status() {
    const missing = list.filter((f) => !isInstalled(f));
    return {
      installed: Object.fromEntries(list.map((f) => [f.id, isInstalled(f)])),
      missingCount: missing.length,
      missingBytes: missing.reduce((sum, f) => sum + f.download.bytes, 0),
      downloading: Boolean(job),
      ...progress
    };
  }

  async function installOne(font) {
    const target = path.join(fontDir, font.file);
    const res = await fetchImpl(font.download.url, { signal: AbortSignal.timeout(300000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = Buffer.from(await res.arrayBuffer());
    if (crypto.createHash('sha256').update(data).digest('hex') !== font.download.sha256) {
      throw new Error('檔案內容與預期不符');
    }
    fs.mkdirSync(path.dirname(target), { recursive: true });
    // 先寫暫存檔再改名，中斷時不會留下半個字型
    fs.writeFileSync(`${target}.part`, data);
    fs.renameSync(`${target}.part`, target);
  }

  async function run(missing) {
    for (const font of missing) {
      progress.current = font.label;
      try {
        await installOne(font);
        onInstalled(font);
      } catch (err) {
        progress.errors.push(`${font.label}：${err.message}`);
      }
      progress.done += 1;
    }
    progress.current = '';
  }

  function start() {
    if (!job) {
      const missing = list.filter((f) => !isInstalled(f));
      Object.assign(progress, { done: 0, total: missing.length, current: '', errors: [] });
      job = run(missing).finally(() => { job = null; });
    }
    return status();
  }

  return { status, start, wait: () => job || Promise.resolve() };
}
