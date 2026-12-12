// ============================================================================
// 📋 AmrtfLessonLogic（大慈恩講次目錄解析 / 驗證 / 清單分組 · 0-DOM 純函式）
// 瀏覽器與 Node 共用：不得引用 fs / DOM。官網目錄頁為靜態 HTML，直接解析。
// ============================================================================
import { convertAbTrackToSerial } from './amrtf-series-catalog.mjs';

const pad = (n, d) => String(n).padStart(d, '0');

/** serial（A/B 面流水號，0 為前言）→ 顯示標籤：1→01A、2→01B、320→160B */
export function serialToAbLabel(serial) {
  const n = Number(serial);
  if (!Number.isFinite(n) || n < 0) return '';
  if (n === 0) return '前言';
  const num = Math.ceil(n / 2);
  return `${pad(num, num >= 100 ? 3 : 2)}${n % 2 === 1 ? 'A' : 'B'}`;
}

/** 講次序號 → 顯示標籤（依系列模式） */
export function lessonLabel(series, n) {
  if (!series) return String(n);
  if (series.mode === 'ab-track') return serialToAbLabel(n);
  if (n === 0) return '前言';
  return pad(n, series.padDigits || 2);
}

function stripTags(s) {
  return String(s || '').replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
}

/**
 * 解析官網系列目錄頁 HTML。
 * @returns {{lessons: {n:number, title:string, chapter:string, volume:string}[], latestN:number|null, total:number}}
 */
export function parseCatalogHtml(html, series) {
  const text = String(html || '');
  const prefix = String(series?.slugPrefix || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  if (!prefix) return { lessons: [], latestN: null, total: 0 };
  const re = new RegExp(
    '<button class="book-title[^"]*"[^>]*>([\\s\\S]*?)</button>'
    + '|<div class="chapter-title">([\\s\\S]*?)</div>'
    + '|<a class="a_volume"[^>]*?href="[^"]*?' + prefix + '(\\d+)/?(?:#[^"]*)?"[^>]*>[\\s\\S]*?volume-item-title[^>]*>([\\s\\S]*?)</div>',
    'g'
  );
  const seen = new Map();
  let chapter = '';
  let volume = '';
  let m;
  while ((m = re.exec(text)) !== null) {
    if (m[1] !== undefined) {
      volume = stripTags(m[1]);
      chapter = '';
      continue;
    }
    if (m[2] !== undefined) {
      chapter = stripTags(m[2]);
      continue;
    }
    const n = parseInt(m[3], 10);
    if (!Number.isFinite(n) || seen.has(n)) continue;
    let title = stripTags(m[4]).replace(/最新$/, '').trim();
    title = /^\d+[AB]$/i.test(title) ? '' : title.replace(/^\d+\s*/, '');
    seen.set(n, { n, title, chapter, volume });
  }
  const lessons = [...seen.values()].sort((a, b) => a.n - b.n);
  return {
    lessons,
    latestN: lessons.length ? lessons[lessons.length - 1].n : null,
    total: lessons.length
  };
}

/**
 * 解析代號型系列（功德花海）的目錄頁：一部作品一個代號，沒有講次序號。
 * @returns {{code:string, title:string}[]}
 */
export function parseSlugCatalogHtml(html, series) {
  const prefix = String(series?.slugPrefix || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  if (!prefix) return [];
  const re = new RegExp('<a\\b[^>]*href="[^"]*?/' + prefix + '([A-Za-z0-9_-]+)/?"[^>]*>([\\s\\S]*?)</a>', 'g');
  const works = new Map();
  let m;
  while ((m = re.exec(String(html || ''))) !== null) {
    const code = m[1];
    const attr = m[0].slice(0, m[0].indexOf('>')).match(/\stitle="([^"]*)"/);
    const title = stripTags(attr ? attr[1] : m[2]);
    // 「詳細內容」這類按鈕文字不是作品名稱
    if (!title || title === '詳細內容') continue;
    if (!works.has(code)) works.set(code, { code, title });
  }
  return [...works.values()];
}

/** 把輸入（12A / 0566 …）換成講次序號；網址與 slug 模式回傳 null */
export function inputToLessonNumber(series, rawInput) {
  const s = String(rawInput || '').trim();
  if (!s) return null;
  if (series.mode === 'ab-track') {
    const conv = convertAbTrackToSerial(s);
    return conv ? parseInt(conv.serial, 10) : NaN;
  }
  const m = s.match(/^0*(\d+)$/);
  if (!m) return NaN;
  return parseInt(m[1], 10);
}

/** 官網最新講次的人類可讀文字，例如「第 02 講」「160B」 */
export function formatLatest(series, latestN) {
  if (latestN === null || latestN === undefined) return '';
  const label = lessonLabel(series, latestN);
  return series.mode === 'ab-track' ? label : `第 ${label} 講`;
}

/**
 * 驗證使用者輸入的講次。
 * info = { latestN, fresh, lessonNumbers?:number[] } 或 null
 * 規則：資料新鮮且超過最新 → 擋下（紅）；資料過期／離線 → 只警告（黃）、仍可送出。
 * @returns {{allowSend:boolean, level:'none'|'ok'|'warn'|'error', message:string}}
 */
export function validateLessonInput(series, rawInput, info) {
  const s = String(rawInput || '').trim();
  if (!s) return { allowSend: false, level: 'none', message: '' };
  if (/^https?:\/\//i.test(s) || series.mode === 'slug') {
    return { allowSend: true, level: 'none', message: '' };
  }
  const n = inputToLessonNumber(series, s);
  if (Number.isNaN(n)) {
    return {
      allowSend: false,
      level: 'error',
      message: series.mode === 'ab-track' ? '格式錯誤，請輸入如 12A、12B 或 0（前言）' : '請輸入數字講次'
    };
  }
  const latestN = info && Number.isFinite(info.latestN) ? info.latestN : null;
  if (latestN === null) {
    return { allowSend: true, level: 'warn', message: '尚未取得官網最新講次，無法預先檢查，仍可送出' };
  }
  const latestText = formatLatest(series, latestN);
  if (n > latestN) {
    if (info.fresh) {
      return { allowSend: false, level: 'error', message: `官網目前最新到${latestText}，尚無更後面的講次` };
    }
    return { allowSend: true, level: 'warn', message: `官網資料可能已過時（上次記錄最新到${latestText}），仍可送出` };
  }
  if (Array.isArray(info.lessonNumbers) && info.lessonNumbers.length && !info.lessonNumbers.includes(n)) {
    return { allowSend: true, level: 'warn', message: `官網目錄中找不到 ${lessonLabel(series, n)}，仍可送出` };
  }
  if (!info.fresh) {
    return { allowSend: true, level: 'warn', message: `官網資料可能已過時（上次記錄最新到${latestText}）` };
  }
  return { allowSend: true, level: 'ok', message: `官網目前最新到${latestText}` };
}

/** 最新 N 筆，新→舊 */
export function pickRecentLessons(lessons, count = 10) {
  return [...(lessons || [])].sort((a, b) => b.n - a.n).slice(0, count);
}

/** 依官網「卷／冊」分組（保持官網順序）；回傳 [{name, from, to, items}] */
export function groupLessonsByVolume(lessons) {
  const groups = [];
  for (const it of [...(lessons || [])].sort((a, b) => a.n - b.n)) {
    const name = it.volume || '全部講次';
    let g = groups[groups.length - 1];
    if (!g || g.name !== name) {
      g = { name, from: it.n, to: it.n, items: [] };
      groups.push(g);
    }
    g.items.push(it);
    g.to = it.n;
  }
  return groups;
}

/** 標題或講次標籤搜尋，最多回傳 limit 筆 */
export function searchLessons(series, lessons, keyword, limit = 50) {
  const k = String(keyword || '').trim().toLowerCase();
  if (!k) return [];
  const out = [];
  for (const it of lessons || []) {
    const hay = `${it.title} ${it.chapter || ''} ${it.volume || ''}`.toLowerCase();
    if (hay.includes(k) || lessonLabel(series, it.n).toLowerCase().includes(k)) {
      out.push(it);
      if (out.length >= limit) break;
    }
  }
  return out;
}

/**
 * 講次清單浮窗定位（視窗座標，px）。挑錨點列上、下空間較大的一側，高度不超出視窗。
 */
export function placeLessonPopup({ anchor, viewportW, viewportH, gap = 4, margin = 8, minWidth = 460, maxHeight = 560 }) {
  const width = Math.min(Math.max(anchor.width, minWidth), viewportW - margin * 2);
  const left = Math.max(margin, Math.min(anchor.left, viewportW - margin - width));
  const above = anchor.top - gap - margin;
  const below = viewportH - anchor.bottom - gap - margin;
  const up = above >= below;
  return {
    left,
    width,
    top: up ? null : anchor.bottom + gap,
    bottom: up ? viewportH - anchor.top + gap : null,
    maxHeight: Math.max(0, Math.min(maxHeight, up ? above : below))
  };
}
