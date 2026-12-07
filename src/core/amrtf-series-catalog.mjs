// ============================================================================
// 📚 AmrtfSeriesCatalog (大慈恩官網全站 12 大開示系列規則表與 URL 建構器 · 0-DOM)
// 嚴格遵循 Physical UI/Logic Decoupling Law：物理禁止引用任何瀏覽器 DOM API
// ============================================================================

export const AMRTF_BASE_URL = 'https://www.amrtf.org/zh-hant/';

export const AMRTF_SERIES_CATALOG = Object.freeze([
  Object.freeze({
    id: 'ggl',
    teacher: '真如老師',
    label: '廣海明月',
    fullLabel: '真如老師｜廣海明月',
    slugPrefix: 'clear-moonlight-great-ocean-',
    padDigits: 4,
    mode: 'numeric',
    engineType: 'audio',
    placeholder: '如 0566'
  }),
  Object.freeze({
    id: 'sam',
    teacher: '真如老師',
    label: '止觀・奢摩他',
    fullLabel: '真如老師｜止觀初探・奢摩他',
    slugPrefix: 'serenity-insight-introduction-',
    padDigits: 4,
    mode: 'numeric',
    engineType: 'youtube',
    placeholder: '如 0153'
  }),
  Object.freeze({
    id: 'vip',
    teacher: '真如老師',
    label: '止觀・毗缽舍那',
    fullLabel: '真如老師｜止觀初探・毗缽舍那',
    slugPrefix: 'vipasyana-supramundane-insight-',
    padDigits: 4,
    mode: 'numeric',
    engineType: 'youtube',
    placeholder: '如 0089'
  }),
  Object.freeze({
    id: 'death',
    teacher: '真如老師',
    label: '廣論念死無常',
    fullLabel: '真如老師｜廣論念死無常',
    slugPrefix: 'lamrim-death-impermanence-',
    padDigits: 2,
    mode: 'numeric',
    engineType: 'audio',
    placeholder: '如 01'
  }),
  Object.freeze({
    id: 'sutra',
    teacher: '真如老師',
    label: '佛經故事',
    fullLabel: '真如老師｜佛經故事',
    slugPrefix: 'sutra-stories-',
    padDigits: 3,
    mode: 'numeric',
    engineType: 'audio',
    placeholder: '如 001'
  }),
  Object.freeze({
    id: 'condensed',
    teacher: '真如老師',
    label: '道次第略義淺釋',
    fullLabel: '真如老師｜道次第略義淺釋',
    slugPrefix: 'lamrim-condensed-points-',
    padDigits: 2,
    mode: 'numeric',
    engineType: 'youtube',
    placeholder: '如 01'
  }),
  Object.freeze({
    id: 'eight-verses',
    teacher: '真如老師',
    label: '修心八偈淺釋',
    fullLabel: '真如老師｜修心八偈淺釋',
    slugPrefix: 'eight-verses-mind-training-',
    padDigits: 2,
    mode: 'numeric',
    engineType: 'youtube',
    placeholder: '如 01'
  }),
  Object.freeze({
    id: 'blossoming',
    teacher: '真如老師',
    label: '功德花海',
    fullLabel: '真如老師｜功德花海',
    slugPrefix: 'blossoming-merit-',
    padDigits: 0,
    mode: 'slug',
    engineType: 'youtube',
    placeholder: '如 b000365-1 或貼網址'
  }),
  Object.freeze({
    id: 'gl-nanputuo',
    teacher: '日常老和尚',
    label: '廣論南普陀版',
    fullLabel: '師父｜廣論南普陀版 (160卷)',
    slugPrefix: 'lamrim-transcripts-nanputuo-',
    padDigits: 3,
    mode: 'ab-track',
    engineType: 'audio',
    placeholder: '如 12A / 12B / 0'
  }),
  Object.freeze({
    id: 'gl-fengshan',
    teacher: '日常老和尚',
    label: '廣論鳳山寺版',
    fullLabel: '師父｜廣論鳳山寺版 (72卷)',
    slugPrefix: 'lamrim-transcripts-fengshan-',
    padDigits: 2,
    mode: 'numeric',
    engineType: 'audio',
    placeholder: '如 01 (00為前言)'
  }),
  Object.freeze({
    id: 'nv-1991',
    teacher: '日常老和尚',
    label: '南山律備覽 1991',
    fullLabel: '師父｜南山律備覽 1991 年版',
    slugPrefix: 'nanshan-vinaya-transcripts1991-',
    padDigits: 3,
    mode: 'ab-track',
    engineType: 'audio',
    placeholder: '如 01A / 01B / 0'
  }),
  Object.freeze({
    id: 'nv-2000',
    teacher: '日常老和尚',
    label: '南山律備覽 2000',
    fullLabel: '師父｜南山律備覽 2000 年版',
    slugPrefix: 'nanshan-vinaya-transcripts2000-',
    padDigits: 2,
    mode: 'numeric',
    engineType: 'audio',
    placeholder: '如 01 (00為前言)'
  })
]);

export function getAmrtfSeries(seriesId) {
  return AMRTF_SERIES_CATALOG.find((s) => s.id === seriesId) || AMRTF_SERIES_CATALOG[0];
}

export function convertAbTrackToSerial(rawInput) {
  const cleaned = String(rawInput || '').trim().toUpperCase();
  if (!cleaned) return null;
  if (cleaned === '0' || cleaned === '00' || cleaned === '000' || cleaned === '前言') {
    return { serial: '000', displayLabel: '前言 (000)' };
  }
  const abMatch = cleaned.match(/^0*(\d+)\s*([AB])$/);
  if (abMatch) {
    const num = parseInt(abMatch[1], 10);
    const side = abMatch[2];
    if (!Number.isFinite(num) || num <= 0) return null;
    const seq = side === 'A' ? (2 * num - 1) : (2 * num);
    return {
      serial: String(seq).padStart(3, '0'),
      displayLabel: `${String(num).padStart(2, '0')}${side}`
    };
  }
  const pureNum = cleaned.match(/^0*(\d+)$/);
  if (pureNum) {
    const seq = parseInt(pureNum[1], 10);
    if (!Number.isFinite(seq) || seq < 0) return null;
    return {
      serial: String(seq).padStart(3, '0'),
      displayLabel: seq === 0 ? '前言 (000)' : `第 ${String(seq).padStart(3, '0')} 面`
    };
  }
  return null;
}

export function parseAmrtfUrl(rawUrl) {
  let urlObj;
  try {
    urlObj = new URL(String(rawUrl || '').trim());
  } catch {
    return null;
  }
  if (!['http:', 'https:'].includes(urlObj.protocol)) return null;
  if (!urlObj.hostname.toLowerCase().includes('amrtf.org')) return null;

  const pathLower = urlObj.pathname.toLowerCase();
  for (const s of AMRTF_SERIES_CATALOG) {
    const idx = pathLower.indexOf(s.slugPrefix);
    if (idx >= 0) {
      const rest = urlObj.pathname.slice(idx + s.slugPrefix.length).replace(/\/+$/, '');
      if (rest) {
        return {
          series: s,
          slugToken: rest,
          url: `${AMRTF_BASE_URL}${s.slugPrefix}${rest}/`,
          title: `${s.label} · ${rest}`
        };
      }
    }
  }
  return {
    series: getAmrtfSeries('ggl'),
    slugToken: '',
    url: urlObj.toString(),
    title: '大慈恩開示頁面'
  };
}

export function buildAmrtfLessonCue({ seriesId = 'ggl', lessonInput = '', rawUrl = '' } = {}) {
  const trimmedUrl = String(rawUrl || '').trim();
  const trimmedInput = String(lessonInput || '').trim();

  // 若使用者直接貼入完整 amrtf.org 網址（無論放 rawUrl 或 lessonInput 欄）
  const urlCandidate = /^https?:\/\//i.test(trimmedUrl)
    ? trimmedUrl
    : (/^https?:\/\//i.test(trimmedInput) ? trimmedInput : '');

  if (urlCandidate) {
    const parsed = parseAmrtfUrl(urlCandidate);
    if (!parsed) {
      return { ok: false, error: '請輸入有效的大慈恩官網 (amrtf.org) 網址' };
    }
    return {
      ok: true,
      cue: {
        type: 'amrtf',
        seriesId: parsed.series.id,
        seriesLabel: parsed.series.label,
        lessonInput: parsed.slugToken || '自訂',
        title: parsed.title,
        url: parsed.url,
        engineType: parsed.series.engineType
      }
    };
  }

  const series = getAmrtfSeries(seriesId);
  if (!trimmedInput) {
    return { ok: false, error: `請輸入講次（${series.placeholder}）` };
  }

  if (series.mode === 'ab-track') {
    const conv = convertAbTrackToSerial(trimmedInput);
    if (!conv) {
      return { ok: false, error: '格式錯誤，請輸入例如 12A、12B 或 0（前言）' };
    }
    return {
      ok: true,
      cue: {
        type: 'amrtf',
        seriesId: series.id,
        seriesLabel: series.label,
        lessonInput: conv.displayLabel,
        title: `${series.label} · ${conv.displayLabel}`,
        url: `${AMRTF_BASE_URL}${series.slugPrefix}${conv.serial}/`,
        engineType: series.engineType
      }
    };
  }

  if (series.mode === 'slug') {
    const cleanSlug = trimmedInput.replace(/^\/+|\/+$/g, '').replace(new RegExp(`^${series.slugPrefix}`, 'i'), '');
    if (!/^[A-Za-z0-9_-]{2,80}$/.test(cleanSlug)) {
      return { ok: false, error: '請輸入有效代號（如 b000365-1）或直接貼上大慈恩完整網址' };
    }
    return {
      ok: true,
      cue: {
        type: 'amrtf',
        seriesId: series.id,
        seriesLabel: series.label,
        lessonInput: cleanSlug,
        title: `${series.label} · ${cleanSlug}`,
        url: `${AMRTF_BASE_URL}${series.slugPrefix}${cleanSlug}/`,
        engineType: series.engineType
      }
    };
  }

  // mode === 'numeric'
  const numMatch = trimmedInput.match(/^0*(\d+)$/);
  if (!numMatch) {
    return { ok: false, error: `請輸入數字講次（${series.placeholder}）` };
  }
  const num = parseInt(numMatch[1], 10);
  if (!Number.isFinite(num) || num < 0) {
    return { ok: false, error: '請輸入有效的正整數講次' };
  }
  const padded = String(num).padStart(series.padDigits, '0');
  return {
    ok: true,
    cue: {
      type: 'amrtf',
      seriesId: series.id,
      seriesLabel: series.label,
      lessonInput: padded,
      title: `${series.label} · 第 ${padded} 講`,
      url: `${AMRTF_BASE_URL}${series.slugPrefix}${padded}/`,
      engineType: series.engineType
    }
  };
}
