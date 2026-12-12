// 📦 黑盒子純邏輯 (0-DOM · 0-IO)：狀態摘要、時間軸格式化、報告.md 組裝

export const SLOW_ACTION_MS = 1500;

function pad(n, w = 2) {
  return String(n).padStart(w, '0');
}

export function formatClock(ts) {
  const d = new Date(ts);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}.${pad(d.getMilliseconds(), 3)}`;
}

export function formatStamp(ts) {
  const d = new Date(ts);
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
}

function toSafeInt(val, fallback = 0) {
  const n = Number(val);
  return Number.isFinite(n) ? Math.trunc(n) : fallback;
}

function slotLabel(media, slot) {
  if (media) return `${media.type}:${media.title || media.id}`;
  if (!slot?.deckId) return '空';
  return `ppt:${slot.title || slot.deckId} 第${toSafeInt(slot.currentSlide)}/${toSafeInt(slot.totalSlides)}頁 動畫${toSafeInt(slot.clickIndex)}`;
}

// 只取「看得出畫面變了」的欄位；播放秒數等持續跳動的值刻意排除
export function summarizeState(state) {
  if (!state) return {};
  const onAir = Object.entries(state.dskChannels || {})
    .filter(([, ch]) => ch?.onAir)
    .map(([id]) => id);
  return {
    模式: state.outputMode,
    黑屏: Boolean(state.isBlackScreen),
    PGM: slotLabel(state.activeMedia, state.pgm),
    PVW: slotLabel(state.pvwMedia, state.pvw),
    疊加播出中: onAir.join(',') || '無',
    大慈恩播放: Boolean(state.amrtf?.isPlaying),
    網頁播放: Boolean(state.webStage?.isPlaying)
  };
}

export function diffSummary(prev, next) {
  const changed = {};
  for (const [key, value] of Object.entries(next)) {
    if (prev?.[key] !== value) changed[key] = value;
  }
  return changed;
}

export function isProblemEvent(e) {
  return e.level === 'error' || e.level === 'warn' || Number(e.detail?.ms) >= SLOW_ACTION_MS;
}

export function formatEventLine(e) {
  const mark = e.level === 'error' ? '❌ ' : (isProblemEvent(e) ? '⚠ ' : '');
  let detail = e.detail && Object.keys(e.detail).length ? JSON.stringify(e.detail) : '';
  if (detail.length > 260) detail = `${detail.slice(0, 260)}…`;
  return `${formatClock(e.ts)}  ${mark}[${e.category}] ${e.event} ${detail}`.trimEnd();
}

export function buildReport({ id, pressedAt, note = '', paused = false, env = {}, stateSummary = {}, events = [], frames = [] }) {
  const problems = events.filter(isProblemEvent);
  const list = (obj) => Object.entries(obj)
    .map(([k, v]) => `- ${k}：${typeof v === 'object' && v !== null ? JSON.stringify(v) : v}`);

  return [
    `# 抓問題報告 ${id}`,
    '',
    `- 按下時間：${new Date(pressedAt).toLocaleString('zh-TW', { hour12: false })}（${formatClock(pressedAt)}）`,
    `- 使用者描述：${note.trim() || '（未填）'}`,
    ...(paused ? ['- 注意：按下時黑盒子是暫停狀態，只有按下當下的一張畫面'] : []),
    '',
    '## 給分析者',
    '',
    '- 「畫面總覽.jpg」由左到右、由上到下是時間順序，右上角是編號。',
    '- 每張圖內含電腦上所有螢幕，黃字標示螢幕編號與時間；要看清楚請開「原始資料/畫面/」。',
    '- 完整狀態在「原始資料/state.json」，完整事件在「原始資料/events.jsonl」。',
    '',
    `## 錯誤、警告與偏慢的項目（${problems.length}）`,
    '',
    ...(problems.length ? ['```', ...problems.map(formatEventLine), '```'] : ['沒有記到。']),
    '',
    '## 按下當時的狀態',
    '',
    ...list(stateSummary),
    '',
    '## 電腦環境',
    '',
    ...list(env),
    '',
    `## 畫面（${frames.length} 張）`,
    '',
    ...(frames.length
      ? [`時間範圍：${formatClock(frames[0])} ～ ${formatClock(frames[frames.length - 1])}`]
      : ['沒有畫面。']),
    '',
    `## 時間軸（${events.length} 筆）`,
    '',
    '```',
    ...events.map(formatEventLine),
    '```',
    ''
  ].join('\n');
}
