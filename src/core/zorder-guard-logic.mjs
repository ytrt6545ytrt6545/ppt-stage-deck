// Z-Order 哨兵純邏輯層（0 DOM、0 child_process）：
//  - 解析 worker 的 ZG_EVT 輸出行
//  - 判斷何時該武裝哨兵
//  - 把哨兵事件歸約成操作艙可直接渲染的警示模型（UI = f(State)）

export const ZG_PREFIX = 'ZG_EVT:';

export function parseGuardLine(line) {
  const text = String(line ?? '').trim();
  if (!text.startsWith(ZG_PREFIX)) return null;
  try {
    const evt = JSON.parse(text.slice(ZG_PREFIX.length));
    return evt && typeof evt.type === 'string' ? evt : null;
  } catch {
    return null;
  }
}

/** 只在「舞台在獨立第二螢幕」時武裝；單螢幕 PiP 與主控台同螢幕，武裝只會跟操作員自己搶。 */
export function shouldArmGuard(screen) {
  if (!screen || typeof screen !== 'object') return false;
  if (screen.primary !== false) return false;
  return Number(screen.width) > 0 && Number(screen.height) > 0;
}

export function guardBoundsOf(screen) {
  return {
    x: Math.trunc(Number(screen?.x) || 0),
    y: Math.trunc(Number(screen?.y) || 0),
    width: Math.trunc(Number(screen?.width) || 0),
    height: Math.trunc(Number(screen?.height) || 0)
  };
}

export function createGuardState() {
  return {
    running: false,
    armed: false,
    covered: false,
    unbeatable: false,
    offender: null,
    totalEpisodes: 0,
    totalReasserts: 0,
    lastReactionMs: null
  };
}

function offenderOf(evt) {
  return { by: evt.by || '?', title: evt.title || '', cls: evt.cls || '', pid: evt.pid ?? null };
}

/** 純函式：套用一個哨兵事件，回傳新 state。 */
export function reduceGuardEvent(state, evt) {
  const next = { ...state };
  switch (evt?.type) {
    case 'COVERED':
      next.covered = true;
      next.unbeatable = false;
      next.offender = offenderOf(evt);
      next.totalEpisodes += 1;
      break;
    case 'RESTORED':
      next.covered = false;
      next.unbeatable = false;
      next.lastReactionMs = Number.isFinite(evt.reactionMs) ? evt.reactionMs : next.lastReactionMs;
      next.totalReasserts += Number(evt.reasserts) || 0;
      break;
    case 'FIGHT':
    case 'UNBEATABLE':
      next.covered = true;
      next.unbeatable = true;
      next.offender = offenderOf(evt);
      break;
    case 'STATUS':
      next.armed = Boolean(evt.armed);
      next.covered = Boolean(evt.covered);
      next.totalReasserts = Number(evt.totalReasserts) || 0;
      next.totalEpisodes = Number(evt.totalEpisodes) || 0;
      next.lastReactionMs = evt.lastReactionMs >= 0 ? evt.lastReactionMs : null;
      break;
    default:
      break;
  }
  return next;
}

/**
 * 事件 → 操作艙警示模型。
 * level: 'critical'（輸出仍被蓋住，需人工介入）| 'recovered'（已自動搶回）| null（不顯示）
 */
export function buildGuardAlertModel(evt) {
  if (!evt) return null;
  const who = evt.by ? `${evt.by}${evt.title ? `「${evt.title}」` : ''}` : '未知程式';
  switch (evt.type) {
    case 'COVERED':
      return { level: 'critical', sticky: true, text: `⚠ 第二螢幕輸出被 ${who} 蓋住，正在搶回…` };
    case 'RESTORED':
      return {
        level: 'recovered',
        sticky: false,
        text: `✔ 第二螢幕已自動搶回（${evt.reactionMs ?? '?'} ms）`
      };
    case 'FIGHT':
      return { level: 'critical', sticky: true, text: `🚨 ${who} 持續搶佔第二螢幕，已停止互搶，請立即關閉該程式！` };
    case 'UNBEATABLE':
      return { level: 'critical', sticky: true, text: `🚨 ${who} 位於更高層級，無法自動搶回，請立即關閉或移開該視窗！` };
    default:
      return null;
  }
}
