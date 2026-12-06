// ============================================================================
// 🩺 SystemHealthLogic (系統資源健康評級與白話狀態運算 · 0-DOM 純邏輯層)
// 嚴格遵循 Physical UI/Logic Decoupling Law：物理禁止引用任何瀏覽器 DOM API
// ============================================================================

export const HEALTH_WARN_FREE_MB = 1536;
export const HEALTH_CRIT_FREE_MB = 768;
export const HEALTH_WARN_FREE_RATIO = 0.12;
export const HEALTH_WARN_LOOP_LAG_MS = 250;
export const HEALTH_CRIT_LOOP_LAG_MS = 600;

function toSafeNum(val, fallback = 0) {
  const n = Number(val);
  return Number.isFinite(n) ? n : fallback;
}

function clamp(val, min, max) {
  return Math.min(max, Math.max(min, val));
}

/**
 * 解析 Windows `tasklist /FO CSV /NH` 輸出，擷取各 PID 的工作集記憶體 (MB)
 */
export function parseTasklistCsvMemoryMap(csvText) {
  const pidMap = new Map();
  if (typeof csvText !== 'string' || !csvText.trim()) return pidMap;

  const lines = csvText.split(/\r?\n/);
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;
    const cols = [];
    let cur = '';
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') {
        if (inQuotes && line[i + 1] === '"') {
          cur += '"';
          i++;
        } else {
          inQuotes = !inQuotes;
        }
      } else if (ch === ',' && !inQuotes) {
        cols.push(cur);
        cur = '';
      } else {
        cur += ch;
      }
    }
    cols.push(cur);
    if (cols.length < 5) continue;

    const pid = Number.parseInt(String(cols[1]).trim(), 10);
    if (!Number.isFinite(pid) || pid <= 0) continue;

    const memDigits = String(cols[4]).replace(/[^\d]/g, '');
    if (!memDigits) continue;
    const memKb = Number.parseInt(memDigits, 10);
    if (!Number.isFinite(memKb) || memKb < 0) continue;

    pidMap.set(pid, Math.round((memKb / 1024) * 10) / 10);
  }
  return pidMap;
}

/**
 * 彙整系統記憶體、Node.js 程序狀態、事件迴圈延遲與各子引擎清單，產出統一健康評估
 */
export function evaluateSystemHealth({
  totalMemBytes = 0,
  freeMemBytes = 0,
  nodeRssBytes = 0,
  nodeHeapUsedBytes = 0,
  eventLoopLagMs = 0,
  engines = [],
  wsClientCount = 0,
  broadcastStats = null
} = {}) {
  const safeTotalBytes = Math.max(0, toSafeNum(totalMemBytes, 0));
  const safeFreeBytes = clamp(toSafeNum(freeMemBytes, 0), 0, safeTotalBytes || Number.MAX_SAFE_INTEGER);

  const totalMB = Math.round(safeTotalBytes / (1024 * 1024));
  const freeMB = Math.round(safeFreeBytes / (1024 * 1024));
  const totalGB = Math.round((totalMB / 1024) * 10) / 10;
  const freeGB = Math.round((freeMB / 1024) * 10) / 10;
  const freeRatio = totalMB > 0 ? Math.round((freeMB / totalMB) * 1000) / 1000 : 1;
  const usedPct = totalMB > 0 ? clamp(Math.round(((totalMB - freeMB) / totalMB) * 100), 0, 100) : 0;

  const nodeRssMB = Math.round((Math.max(0, toSafeNum(nodeRssBytes, 0)) / (1024 * 1024)) * 10) / 10;
  const nodeHeapMB = Math.round((Math.max(0, toSafeNum(nodeHeapUsedBytes, 0)) / (1024 * 1024)) * 10) / 10;
  const lagMs = Math.max(0, Math.round(toSafeNum(eventLoopLagMs, 0)));

  const memCritical = totalMB > 0 && freeMB < HEALTH_CRIT_FREE_MB;
  const memWarn = !memCritical && totalMB > 0 && (freeMB < HEALTH_WARN_FREE_MB || freeRatio < HEALTH_WARN_FREE_RATIO);
  const lagCritical = lagMs >= HEALTH_CRIT_LOOP_LAG_MS;
  const lagWarn = !lagCritical && lagMs >= HEALTH_WARN_LOOP_LAG_MS;

  let level = 'healthy';
  if (memCritical || lagCritical) {
    level = 'critical';
  } else if (memWarn || lagWarn) {
    level = 'warn';
  }

  let pillLabel = `順暢 · 餘 ${freeGB.toFixed(1)}G`;
  let headline = '系統資源充裕，可穩定控場與切換畫面';
  if (level === 'critical') {
    if (memCritical) {
      pillLabel = `記憶體吃緊 · 餘 ${freeGB.toFixed(1)}G`;
      headline = '可用記憶體嚴重不足，建議關閉非必要外部程式或背景瀏覽器';
    } else {
      pillLabel = `系統繁忙 · ${lagMs}ms`;
      headline = '主控台反應延遲偏高，建議暫停背景轉檔或減少同時執行任務';
    }
  } else if (level === 'warn') {
    if (memWarn) {
      pillLabel = `記憶體偏緊 · 餘 ${freeGB.toFixed(1)}G`;
      headline = '電腦可用記憶體偏低，請留意同時開啟的投影與網頁數量';
    } else {
      pillLabel = `負載偏高 · ${lagMs}ms`;
      headline = '主控台排程微幅偏忙，稍候轉檔或畫面同步完成即可恢復';
    }
  }

  const normalizedEngines = Array.isArray(engines)
    ? engines
      .filter((e) => e && typeof e === 'object')
      .map((e) => {
        const active = Boolean(e.active);
        const rawPid = Number(e.pid);
        const pid = Number.isFinite(rawPid) && rawPid > 0 ? Math.trunc(rawPid) : null;
        const rawMem = e.memoryMB;
        const memoryMB = rawMem !== null && rawMem !== undefined && Number.isFinite(Number(rawMem))
          ? Math.round(Number(rawMem) * 10) / 10
          : null;
        return {
          id: String(e.id || 'engine'),
          label: String(e.label || e.id || '引擎'),
          active,
          detail: String(e.detail || (active ? '運行中' : '待命休眠')),
          pid,
          memoryMB
        };
      })
    : [];

  const activeEngineCount = normalizedEngines.filter((e) => e.active).length;

  const safeStats = broadcastStats && typeof broadcastStats === 'object'
    ? {
      sentCount: Math.max(0, Math.trunc(toSafeNum(broadcastStats.sentCount, 0))),
      coalescedCount: Math.max(0, Math.trunc(toSafeNum(broadcastStats.coalescedCount, 0)))
    }
    : { sentCount: 0, coalescedCount: 0 };

  return {
    level,
    pillLabel,
    headline,
    memory: {
      totalMB,
      freeMB,
      totalGB,
      freeGB,
      usedPct,
      freeRatio
    },
    node: {
      rssMB: nodeRssMB,
      heapUsedMB: nodeHeapMB,
      eventLoopLagMs: lagMs
    },
    wsClientCount: Math.max(0, Math.trunc(toSafeNum(wsClientCount, 0))),
    activeEngineCount,
    engines: normalizedEngines,
    broadcastStats: safeStats
  };
}
