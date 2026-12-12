// ============================================================================
// 🔍 WebCueParser (廣論連結產生器與月光共學 YouTube 智慧解析器 · 0-DOM 純邏輯層)
// 嚴格遵循 Physical UI/Logic Decoupling Law：物理禁止引用任何瀏覽器 DOM API
// ============================================================================

const ALLOWED_PROTOCOLS = new Set(['http:', 'https:']);

export function formatSecondsToClock(totalSec) {
  const sec = Number(totalSec);
  if (!Number.isFinite(sec) || sec < 0) return '00:00';
  const whole = Math.floor(sec);
  const h = Math.floor(whole / 3600);
  const m = Math.floor((whole % 3600) / 60);
  const s = whole % 60;
  const mm = String(m).padStart(2, '0');
  const ss = String(s).padStart(2, '0');
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}

export function parseTimeTokenToSeconds(raw) {
  if (raw === null || raw === undefined) return 0;
  const str = String(raw).trim().toLowerCase();
  if (!str) return 0;

  // 純數字或帶 s 後綴 (例如 "343", "343s", "12.5")
  if (/^\d+(?:\.\d+)?s?$/.test(str)) {
    return Math.max(0, Math.floor(parseFloat(str)));
  }

  // h/m/s 格式 (例如 "1h2m3s", "5m43s", "2m")
  const hmsMatch = str.match(/^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s?)?$/);
  if (hmsMatch && (hmsMatch[1] || hmsMatch[2] || hmsMatch[3])) {
    const h = Number(hmsMatch[1] || 0);
    const m = Number(hmsMatch[2] || 0);
    const s = Number(hmsMatch[3] || 0);
    return Math.max(0, h * 3600 + m * 60 + s);
  }

  // 冒號時間格式 (例如 "05:43", "1:02:03")
  if (/^\d{1,2}(?::\d{1,2}){1,2}$/.test(str)) {
    const parts = str.split(':').map(Number);
    if (parts.length === 2) {
      return Math.max(0, parts[0] * 60 + parts[1]);
    }
    if (parts.length === 3) {
      return Math.max(0, parts[0] * 3600 + parts[1] * 60 + parts[2]);
    }
  }

  return 0;
}

export function extractYouTubeInfo(urlObj) {
  if (!urlObj) return null;
  const host = urlObj.hostname.toLowerCase().replace(/^www\./, '');
  let videoId = null;

  if (host === 'youtu.be') {
    const seg = urlObj.pathname.replace(/^\/+/, '').split('/')[0];
    if (seg) videoId = seg;
  } else if (
    host === 'youtube.com' ||
    host === 'm.youtube.com' ||
    host === 'youtube-nocookie.com'
  ) {
    if (urlObj.pathname === '/watch') {
      videoId = urlObj.searchParams.get('v');
    } else if (/^\/(embed|shorts|live)\/([^/?#]+)/.test(urlObj.pathname)) {
      const m = urlObj.pathname.match(/^\/(embed|shorts|live)\/([^/?#]+)/);
      videoId = m ? m[2] : null;
    }
  }

  if (!videoId || !/^[A-Za-z0-9_-]{6,20}$/.test(videoId)) {
    return null;
  }

  const rawStart =
    urlObj.searchParams.get('t') ||
    urlObj.searchParams.get('start') ||
    (urlObj.hash ? new URLSearchParams(urlObj.hash.replace(/^#/, '')).get('t') : null);
  const startSec = parseTimeTokenToSeconds(rawStart);

  return { videoId, startSec };
}

export function classifyWebCueUrl(rawUrl) {
  let urlObj;
  try {
    urlObj = new URL(String(rawUrl || '').trim());
  } catch {
    return null;
  }

  if (!ALLOWED_PROTOCOLS.has(urlObj.protocol)) {
    return null;
  }

  const host = urlObj.hostname.toLowerCase();
  const pathname = urlObj.pathname.toLowerCase();

  const yt = extractYouTubeInfo(urlObj);
  if (yt) {
    return {
      sourceType: 'youtube',
      urlObj,
      meta: {
        videoId: yt.videoId,
        startSec: yt.startSec,
        rangeLabel: yt.startSec > 0 ? `從 ${formatSecondsToClock(yt.startSec)} 播放` : '影片開頭'
      }
    };
  }

  if (host.includes('lamrim.xyz')) {
    const rawN1 = urlObj.searchParams.get('af1') || urlObj.searchParams.get('g1') || urlObj.searchParams.get('n1') || urlObj.searchParams.get('b1') || urlObj.searchParams.get('file') || '';
    const rawN2 = urlObj.searchParams.get('af2') || urlObj.searchParams.get('g2') || urlObj.searchParams.get('n2') || urlObj.searchParams.get('b2') || '';
    const n1 = rawN1.toUpperCase();
    const n2 = rawN2.toUpperCase();
    const st1 = urlObj.searchParams.get('st1') || urlObj.searchParams.get('s1') || urlObj.searchParams.get('t1') || urlObj.searchParams.get('st') || '';
    const et1 = urlObj.searchParams.get('et1') || urlObj.searchParams.get('e1') || urlObj.searchParams.get('t2') || urlObj.searchParams.get('et') || '';
    const et2 = urlObj.searchParams.get('et2') || urlObj.searchParams.get('e2') || '';

    let rangeLabel = '';
    if (n1) {
      const startClock = st1 ? formatSecondsToClock(parseTimeTokenToSeconds(st1)) : '00:00';
      if (n2 && n2 !== n1) {
        const endClock = et2 ? formatSecondsToClock(parseTimeTokenToSeconds(et2)) : '';
        rangeLabel = endClock ? `${n1} ${startClock} → ${n2} ${endClock}` : `${n1} ${startClock} → ${n2}`;
      } else if (et1) {
        rangeLabel = `${n1} ${startClock} → ${formatSecondsToClock(parseTimeTokenToSeconds(et1))}`;
      } else {
        rangeLabel = `${n1} ${startClock}`;
      }
    }

    return {
      sourceType: 'lamrim-audio',
      urlObj,
      meta: {
        rangeLabel: rangeLabel || '廣論手抄音檔',
        videoId: null,
        startSec: st1 ? parseTimeTokenToSeconds(st1) : null
      }
    };
  }

  if (host.includes('lamrim-study-helper.pages.dev') && pathname.includes('edition-player')) {
    const hashParams = new URLSearchParams(urlObj.hash.replace(/^#/, ''));
    const edition = hashParams.get('edition') || hashParams.get('ed') || '';
    const v1 = hashParams.get('v1') || hashParams.get('vol') || '';
    const v2 = hashParams.get('v2') || '';
    const st = hashParams.get('st') || hashParams.get('st1') || '';
    const et = hashParams.get('et') || hashParams.get('et2') || '';

    let rangeLabel = '廣論／備覽範圍播放器';
    if (v1) {
      const sClock = st ? formatSecondsToClock(parseTimeTokenToSeconds(st)) : '00:00';
      const eClock = et ? formatSecondsToClock(parseTimeTokenToSeconds(et)) : '';
      if (v2 && v2 !== v1) {
        rangeLabel = eClock ? `第 ${v1} 卷 ${sClock} → 第 ${v2} 卷 ${eClock}` : `第 ${v1} 卷 ${sClock} → 第 ${v2} 卷`;
      } else {
        rangeLabel = eClock ? `第 ${v1} 卷 ${sClock} → ${eClock}` : `第 ${v1} 卷 ${sClock}`;
      }
    } else if (edition) {
      rangeLabel = `範圍播放器 (${edition})`;
    }

    return {
      sourceType: 'edition-player',
      urlObj,
      meta: {
        rangeLabel,
        videoId: null,
        startSec: st ? parseTimeTokenToSeconds(st) : null
      }
    };
  }

  // 新版連結產生器 (lamrimlink.com/merged-player#gl1/12A,747~12B,0,240)
  if (host.includes('lamrimlink.com') && pathname.includes('merged-player')) {
    const hash = decodeURIComponent(urlObj.hash.replace(/^#/, ''));
    const m = hash.match(/^([^/]+)\/(\d+[AB]?),(\d+)(?:~(\d+[AB]?),(\d+)(?:,(\d+))?)?/i);
    let rangeLabel = '廣論範圍播放器';
    let startSec = null;
    if (m) {
      const f1 = m[2].toUpperCase();
      const s1 = formatSecondsToClock(Number(m[3]));
      startSec = Number(m[3]);
      if (m[4]) {
        const f2 = m[4].toUpperCase();
        const e = formatSecondsToClock(Number(m[6] ?? m[5]));
        rangeLabel = `${f1} ${s1} → ${f2 !== f1 ? f2 + ' ' : ''}${e}`;
      } else {
        rangeLabel = `${f1} ${s1}`;
      }
    }
    return {
      sourceType: 'merged-player',
      urlObj,
      meta: { rangeLabel, videoId: null, startSec }
    };
  }

  if (host.includes('lamrim-study-helper.pages.dev') && pathname.includes('beilan-reader')) {
    const page = urlObj.searchParams.get('page') || urlObj.searchParams.get('p') || '';
    return {
      sourceType: 'beilan-reader',
      urlObj,
      meta: {
        rangeLabel: page ? `備覽課本 第 ${page} 頁` : '備覽課本逐頁閱讀',
        videoId: null,
        startSec: null
      }
    };
  }

  return {
    sourceType: 'generic-web',
    urlObj,
    meta: {
      rangeLabel: host,
      videoId: null,
      startSec: null
    }
  };
}

export function normalizePlayableUrl(rawUrl, options = {}) {
  const { autoplay = false } = options && typeof options === 'object' ? options : {};
  const classified = classifyWebCueUrl(rawUrl);
  if (!classified) return null;

  if (classified.sourceType === 'youtube' && classified.meta.videoId) {
    const params = new URLSearchParams();
    if (classified.meta.startSec > 0) {
      params.set('start', String(classified.meta.startSec));
    }
    params.set('autoplay', autoplay ? '1' : '0');
    params.set('rel', '0');
    params.set('modestbranding', '1');
    params.set('enablejsapi', '1');
    return `https://www.youtube-nocookie.com/embed/${classified.meta.videoId}?${params.toString()}`;
  }

  return classified.urlObj.toString();
}

function buildDefaultTitle(classified) {
  const label = classified.meta.rangeLabel || '';
  switch (classified.sourceType) {
    case 'lamrim-audio':
      return label ? `師父廣論 · ${label}` : '師父廣論手抄音檔';
    case 'edition-player':
      return label ? `廣論範圍播控 · ${label}` : '廣論範圍播放器';
    case 'merged-player':
      return label ? `廣論範圍播控 · ${label}` : '廣論範圍播放器';
    case 'beilan-reader':
      return label || '備覽課本逐頁閱讀';
    case 'youtube':
      return label ? `月光共學 YouTube · ${label}` : '月光共學 YouTube';
    default:
      return classified.urlObj.hostname;
  }
}

function cleanLabelText(text) {
  return String(text || '')
    .replace(/^[\s\-•*·👉▶📖🔗\d.)、:：]+/, '')
    .replace(/[\s:：|\-—]+$/, '')
    .trim();
}

export function parseWebCueInput(rawText, options = {}) {
  const text = String(rawText || '').trim();
  if (!text) return [];

  const lines = text.split(/\r?\n/);
  const urlRegex = /https?:\/\/[^\s<>"{}|\\^`\[\]]+/gi;
  const results = [];
  const seenUrls = new Map();
  let pendingHeading = '';

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) {
      pendingHeading = '';
      continue;
    }

    const matches = line.match(urlRegex);
    if (!matches || matches.length === 0) {
      // 此行不含網址，暫存為下一行網址的標題/說明（例如「王小明 P20L1-P20L7」）
      const cleaned = cleanLabelText(line);
      if (cleaned && cleaned.length <= 120) {
        pendingHeading = cleaned;
      }
      continue;
    }

    // 同行扣除網址後剩餘的文字也可作為標題
    let lineRemainder = line;
    for (const m of matches) {
      lineRemainder = lineRemainder.replace(m, ' ');
    }
    const inlineLabel = cleanLabelText(lineRemainder);

    for (const rawMatch of matches) {
      // 去除句尾常見標點符號
      const cleanedUrl = rawMatch.replace(/[),.;!?，。；！？、】」』》]+$/, '');
      const classified = classifyWebCueUrl(cleanedUrl);
      if (!classified) continue;

      const originalUrl = classified.urlObj.toString();
      const playableUrl = normalizePlayableUrl(originalUrl, { autoplay: Boolean(options.autoplay) });
      const titleCandidate = inlineLabel || pendingHeading;
      const defaultTitle = buildDefaultTitle(classified);
      const finalTitle = titleCandidate
        ? (classified.meta.rangeLabel && !titleCandidate.includes(classified.meta.rangeLabel) && classified.sourceType !== 'generic-web'
          ? `${titleCandidate} (${classified.meta.rangeLabel})`
          : titleCandidate)
        : defaultTitle;

      if (seenUrls.has(originalUrl)) {
        // 若重複網址但新標題更具體則覆蓋標題
        const existing = seenUrls.get(originalUrl);
        if (titleCandidate && existing.title === defaultTitle) {
          existing.title = finalTitle;
        }
        continue;
      }

      const item = {
        title: finalTitle.slice(0, 140),
        sourceType: classified.sourceType,
        originalUrl,
        playableUrl,
        meta: { ...classified.meta }
      };
      seenUrls.set(originalUrl, item);
      results.push(item);
    }

    pendingHeading = '';
  }

  return results;
}
