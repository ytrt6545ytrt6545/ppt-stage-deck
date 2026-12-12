/**
 * 使用者自己的疊加素材：四格收藏、存下的版型、下載／匯入的字型、本機字型清單。
 * 全部放在 assets/overlay-user/（不進版控、不進可攜版）。
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { normalizeFavorites } from './overlay-design.mjs';

const MAX_FONT_BYTES = 60 * 1024 * 1024;
const LOCAL_FONT_SCRIPT = fileURLToPath(new URL('../../scripts/list-local-fonts.ps1', import.meta.url));

// 線上清單抓不到時用的繁體中文字型名單
export const FALLBACK_CATALOG = [
  ['Noto Sans TC', 'Sans Serif'], ['Noto Serif TC', 'Serif'], ['LXGW WenKai TC', 'Handwriting'],
  ['LXGW WenKai Mono TC', 'Monospace'], ['Iansui', 'Handwriting'], ['Huninn', 'Sans Serif'],
  ['Chiron Hei HK', 'Sans Serif'], ['Chiron GoRound TC', 'Sans Serif'], ['Chocolate Classical Sans', 'Sans Serif'],
  ['Cactus Classical Serif', 'Serif'], ['LXGW Marker Gothic', 'Sans Serif'], ['UoqMunThenKhung', 'Serif'],
  ['WDXL Lubrifont TC', 'Sans Serif'], ['Bpmf Huninn', 'Sans Serif'], ['Bpmf Iansui', 'Handwriting'],
  ['Bpmf Zihi Kai Std', 'Sans Serif']
].map(([family, category]) => ({ family, category, tc: true }));

/** 讀字型檔的 name 表；不是 TTF／OTF 回傳 null */
export function parseFontNames(buf) {
  try {
    if (![0x00010000, 0x4f54544f, 0x74727565].includes(buf.readUInt32BE(0))) return null;
    let table = 0;
    for (let i = 0; i < buf.readUInt16BE(4); i++) {
      const rec = 12 + i * 16;
      if (buf.toString('latin1', rec, rec + 4) === 'name') table = buf.readUInt32BE(rec + 8);
    }
    if (!table) return null;
    const strings = table + buf.readUInt16BE(table + 4);
    const found = [];
    for (let i = 0; i < buf.readUInt16BE(table + 2); i++) {
      const rec = table + 6 + i * 12;
      const nameId = buf.readUInt16BE(rec + 6);
      if (buf.readUInt16BE(rec) !== 3 || (nameId !== 1 && nameId !== 16)) continue;
      const start = strings + buf.readUInt16BE(rec + 10);
      const raw = Buffer.from(buf.subarray(start, start + buf.readUInt16BE(rec + 8)));
      found.push({ nameId, lang: buf.readUInt16BE(rec + 4), text: raw.swap16().toString('utf16le').trim() });
    }
    const pick = (lang) => found.find((n) => n.nameId === 16 && n.lang === lang) || found.find((n) => n.nameId === 1 && n.lang === lang);
    const family = (pick(0x409) || found[0])?.text;
    return family ? { family, label: pick(0x404)?.text || family } : null;
  } catch {
    return null;
  }
}

function listInstalledFonts() {
  return new Promise((resolve, reject) => {
    execFile('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', LOCAL_FONT_SCRIPT],
      { encoding: 'utf8', timeout: 60000, maxBuffer: 8 * 1024 * 1024, windowsHide: true },
      (err, stdout) => {
        if (err) return reject(err);
        try { resolve(JSON.parse(stdout)); } catch (e) { reject(e); }
      });
  });
}

export function createOverlayUserAssets({ dir, fetchImpl = fetch, listLocal = listInstalledFonts }) {
  const fontsDir = path.join(dir, 'fonts');
  const manifestPath = path.join(dir, 'fonts.json');
  const favoritesPath = path.join(dir, 'favorites.json');
  let catalogCache = null;
  let localCache = null;
  let localJob = null;

  const readJson = (file) => {
    try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; }
  };
  const writeJson = (file, data) => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(`${file}.part`, JSON.stringify(data, null, 2), 'utf8');
    fs.renameSync(`${file}.part`, file);
  };

  const fonts = () => (readJson(manifestPath) || []).filter((f) => fs.existsSync(path.join(fontsDir, f.file)));
  const getFont = (id) => fonts().find((f) => f.id === id) || null;

  function addFont(buf, { source, category }) {
    if (!buf?.length || buf.length > MAX_FONT_BYTES) throw new Error('字型檔是空的或超過 60 MB');
    const names = parseFontNames(buf);
    if (!names) throw new Error('不是可用的 TTF／OTF 字型檔');
    const slug = names.family.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48)
      || `f${crypto.createHash('sha256').update(names.family).digest('hex').slice(0, 10)}`;
    // 一個字型一個資料夾：第二螢幕是用「資料夾#字族名」找字
    const file = `${slug}/${slug}.${buf.readUInt32BE(0) === 0x4f54544f ? 'otf' : 'ttf'}`;
    fs.mkdirSync(path.join(fontsDir, slug), { recursive: true });
    fs.writeFileSync(path.join(fontsDir, file), buf);
    const font = { id: `user:${slug}`, family: names.family, label: names.label, file, category, source };
    writeJson(manifestPath, [...fonts().filter((f) => f.id !== font.id), font]);
    return font;
  }

  function removeFont(id) {
    const font = getFont(id);
    if (!font) return false;
    writeJson(manifestPath, fonts().filter((f) => f.id !== id));
    // 第二螢幕可能還開著檔案；刪不掉就留著，清單上已移除
    try { fs.rmSync(path.join(fontsDir, path.dirname(font.file)), { recursive: true, force: true }); } catch { }
    return true;
  }

  async function catalog() {
    if (catalogCache) return catalogCache;
    try {
      const res = await fetchImpl('https://fonts.google.com/metadata/fonts', { signal: AbortSignal.timeout(20000) });
      const text = await res.text();
      const families = JSON.parse(text.slice(text.indexOf('{'))).familyMetadataList.map((f) => ({
        family: f.family, category: f.category, tc: (f.subsets || []).includes('chinese-traditional')
      }));
      if (!families.length) throw new Error('empty');
      catalogCache = { online: true, families };
      return catalogCache;
    } catch {
      return { online: false, families: FALLBACK_CATALOG };
    }
  }

  async function addWebFont(family) {
    const entry = (await catalog()).families.find((f) => f.family === family);
    if (!entry) throw new Error('清單中沒有這個字型');
    const base = `https://fonts.googleapis.com/css2?family=${encodeURIComponent(family).replace(/%20/g, '+')}`;
    const get = (url) => fetchImpl(url, { headers: { 'User-Agent': 'StageDeck' }, signal: AbortSignal.timeout(300000) });
    // 倒數用粗體好讀；沒有粗體的字型退回一般體
    let css = await get(`${base}:wght@700`);
    if (!css.ok) css = await get(base);
    if (!css.ok) throw new Error(`HTTP ${css.status}`);
    const url = (await css.text()).match(/url\((https:\/\/fonts\.gstatic\.com\/[^)\s]+\.(?:ttf|otf))\)/)?.[1];
    if (!url) throw new Error('找不到字型檔下載位置');
    const res = await get(url);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return addFont(Buffer.from(await res.arrayBuffer()), { source: 'web', category: entry.category });
  }

  function localFonts() {
    if (localCache) return Promise.resolve(localCache);
    localJob ||= listLocal()
      .then((list) => { localCache = list; return list; })
      .finally(() => { localJob = null; });
    return localJob;
  }

  return {
    fontsDir,
    fonts,
    getFont,
    addFont,
    removeFont,
    catalog,
    addWebFont,
    localFonts,
    /** 已經列過清單才查得到；給第二螢幕同步用 */
    cachedLocalFont: (family) => localCache?.find((f) => f.family === family) || null,
    localReady: () => Boolean(localCache),
    loadFavorites: () => normalizeFavorites(readJson(favoritesPath)),
    saveFavorites(raw) {
      const favorites = normalizeFavorites(raw);
      writeJson(favoritesPath, favorites);
      return favorites;
    }
  };
}
