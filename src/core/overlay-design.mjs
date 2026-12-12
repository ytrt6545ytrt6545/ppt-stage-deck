/**
 * 時間／倒數的字型、背景、版型定義（0-DOM）。
 * 網頁監看窗與第二螢幕 (WPF) 共用同一份數字，單位為 1920x1080 畫面上的像素。
 */

// emWidth：一個數字約佔幾個字高，用來把過長的字縮進框內
export const OVERLAY_FONTS = [
  { id: 'system', category: '黑體', label: '系統預設', family: '', file: '', emWidth: 0.58 },
  { id: 'sans', category: '黑體', label: '思源黑體', family: 'Noto Sans TC', file: 'sans/NotoSansTC-Bold.otf', emWidth: 0.6,
    download: { bytes: 5839972, sha256: '55420b259eb119bf5f2a0aadba10cf9d736c12d64ab93e78546d69ef5f43558b', url: 'https://raw.githubusercontent.com/notofonts/noto-cjk/f8d157532fbfaeda587e826d4cd5b21a49186f7c/Sans/SubsetOTF/TC/NotoSansTC-Bold.otf' } },
  { id: 'serif', category: '明體', label: '思源宋體', family: 'Noto Serif TC', file: 'serif/NotoSerifTC-Bold.otf', emWidth: 0.6,
    download: { bytes: 8253304, sha256: '3ca2b3294ec84b795d0a45695e78e3612a44dce50f9fc776cd40206340a5768d', url: 'https://raw.githubusercontent.com/notofonts/noto-cjk/f8d157532fbfaeda587e826d4cd5b21a49186f7c/Serif/SubsetOTF/TC/NotoSerifTC-Bold.otf' } },
  { id: 'kai', category: '楷體', label: '霞鶩文楷', family: 'LXGW WenKai TC', file: 'kai/LXGWWenKaiTC-Bold.ttf', emWidth: 0.62,
    download: { bytes: 12881104, sha256: '5c9feadfd928f3ae3860e7d001ad3d0d0c55b0157fff08cd4d51b51aca677f23', url: 'https://raw.githubusercontent.com/google/fonts/97b86ff6f36da243cc5de16185f9e82eebec2970/ofl/lxgwwenkaitc/LXGWWenKaiTC-Bold.ttf' } },
  { id: 'round', category: '圓體', label: 'jf 粉圓', family: 'Huninn', file: 'round/Huninn-Regular.ttf', emWidth: 0.6,
    download: { bytes: 4683972, sha256: '1bd770a5ffc0c06723b567686f8b5db5abf9ab54227f3bbc4e6fd648f4698805', url: 'https://raw.githubusercontent.com/google/fonts/97b86ff6f36da243cc5de16185f9e82eebec2970/ofl/huninn/Huninn-Regular.ttf' } },
  { id: 'bebas', category: '數字', label: 'Bebas Neue', family: 'Bebas Neue', file: 'bebas/BebasNeue-Regular.ttf', emWidth: 0.44, digitsOnly: true,
    download: { bytes: 61400, sha256: '08e4623805102d819f58601e46e345648846075e363b2ceb23313c2d1c83ec73', url: 'https://raw.githubusercontent.com/google/fonts/97b86ff6f36da243cc5de16185f9e82eebec2970/ofl/bebasneue/BebasNeue-Regular.ttf' } },
  { id: 'digital', category: '數字', label: '電子七段', family: 'DSEG7 Classic', file: 'digital/DSEG7Classic-Bold.ttf', emWidth: 0.82, digitsOnly: true,
    download: { bytes: 23040, sha256: 'd16181c4eeae29e695ca547ee9be437d01d4909ac1f8f349f04176dc6858873b', url: 'https://cdn.jsdelivr.net/npm/dseg@0.46.0/fonts/DSEG7-Classic/DSEG7Classic-Bold.ttf' } }
];

export const OVERLAY_LAYOUTS = {
  box: { label: '小膠囊', w: 0, h: 0, heading: 22, main: 0, sub: 0 },
  plaque: { label: '牌匾', w: 760, h: 340, heading: 40, main: 148, sub: 28 },
  ring: { label: '環形', w: 440, h: 440, heading: 28, main: 104, sub: 24 },
  hero: { label: '全螢幕', w: 1920, h: 1080, heading: 84, main: 300, sub: 44 }
};

export const OVERLAY_BACKDROPS = [
  { id: 'night', layout: 'hero', label: '靜夜藍' },
  { id: 'lotus', layout: 'hero', label: '墨金蓮華' },
  { id: 'paper', layout: 'hero', label: '米紙祥雲' },
  { id: 'frame-gold', layout: 'plaque', label: '金框蓮華' },
  { id: 'frame-paper', layout: 'plaque', label: '素雅紙卡' }
];

export const OVERLAY_TEMPLATES = [
  { id: 'capsule', label: '簡約膠囊', fontId: 'round', layout: 'box', theme: 'dark-glass', backdrop: '', heading: '', xNorm: 0.88, yNorm: 0.1 },
  { id: 'dharma', label: '莊嚴法會', fontId: 'serif', layout: 'plaque', theme: 'gold-classic', backdrop: 'frame-gold', heading: '法會即將開始', xNorm: 0.5, yNorm: 0.5 },
  { id: 'course', label: '課堂素雅', fontId: 'kai', layout: 'plaque', theme: 'warm-light', backdrop: 'frame-paper', heading: '休息時間', xNorm: 0.5, yNorm: 0.5 },
  { id: 'hero-night', label: '開場大倒數', fontId: 'sans', layout: 'hero', theme: 'dark-glass', backdrop: 'night', heading: '課程即將開始', xNorm: 0.5, yNorm: 0.5 },
  { id: 'hero-lotus', label: '蓮華大倒數', fontId: 'serif', layout: 'hero', theme: 'gold-classic', backdrop: 'lotus', heading: '法會即將開始', xNorm: 0.5, yNorm: 0.5 },
  { id: 'hero-paper', label: '活動迎賓', fontId: 'round', layout: 'hero', theme: 'warm-light', backdrop: 'paper', heading: '活動即將開始', xNorm: 0.5, yNorm: 0.5 },
  { id: 'ring', label: '環形進度', fontId: 'bebas', layout: 'ring', theme: 'dark-glass', backdrop: '', heading: '倒數', xNorm: 0.5, yNorm: 0.5 },
  { id: 'digital', label: '電子鐘', fontId: 'digital', layout: 'box', theme: 'gold-classic', backdrop: '', heading: '', xNorm: 0.5, yNorm: 0.12 }
];

// 本機字型 local:<字族名>；網路下載或匯入的字型 user:<代號>
const LOCAL_FONT_ID = /^local:[^"'\\;{}<>,#\/\x00-\x1f]{1,80}$/;
const USER_FONT_ID = /^user:[a-z0-9-]{1,64}$/;
const userFonts = new Map();

/** 伺服器與網頁各自把下載／匯入的字型清單登記進來 */
export function registerUserFonts(list) {
  userFonts.clear();
  for (const f of list || []) if (USER_FONT_ID.test(f?.id)) userFonts.set(f.id, { emWidth: 0.62, ...f });
}

export function normalizeFontId(fontId) {
  const id = String(fontId || '');
  if (OVERLAY_FONTS.some((f) => f.id === id) || LOCAL_FONT_ID.test(id) || USER_FONT_ID.test(id)) return id;
  return 'system';
}

export function findOverlayFont(fontId) {
  const id = normalizeFontId(fontId);
  const builtin = OVERLAY_FONTS.find((f) => f.id === id);
  if (builtin) return builtin;
  if (id.startsWith('local:')) {
    const family = id.slice(6);
    return { id, category: '本機', label: family, family, file: '', emWidth: 0.62 };
  }
  return userFonts.get(id) || { id, category: '下載', label: '字型已刪除', family: '', file: '', emWidth: 0.62 };
}

export function normalizeOverlayDesign(raw, kind = 'clock') {
  const src = raw && typeof raw === 'object' ? raw : {};
  const timed = kind === 'clock' || kind === 'countdown';
  const layout = timed && Object.hasOwn(OVERLAY_LAYOUTS, src.layout) ? src.layout : 'box';
  const backdrop = String(src.backdrop || '').trim().slice(0, 512);
  const known = OVERLAY_BACKDROPS.some((b) => b.id === backdrop) || backdrop.startsWith('/media-pool/images/') || backdrop.startsWith('/images/');
  return {
    fontId: normalizeFontId(src.fontId),
    layout,
    backdrop: timed && layout !== 'box' && known ? backdrop : '',
    heading: timed ? String(src.heading || '').trim().slice(0, 60) : ''
  };
}

export function backdropUrl(backdrop) {
  if (!backdrop) return '';
  return backdrop.startsWith('/') ? backdrop : `/overlay-art/${backdrop}.png`;
}

/** 標題、副標用的字型：純數字字型沒有中文，改用思源黑體 */
export function headingFontId(fontId) {
  return findOverlayFont(fontId).digitsOnly ? 'sans' : findOverlayFont(fontId).id;
}

/** 依字數把主數字縮進版型可用寬度 */
export function fitMainSize(text, design) {
  const spec = OVERLAY_LAYOUTS[design?.layout] || OVERLAY_LAYOUTS.box;
  if (!spec.main) return 0;
  const emWidth = findOverlayFont(design.fontId).emWidth;
  let ems = 0;
  for (const ch of String(text || '')) ems += /[⺀-￿]/.test(ch) ? 1 : ch === ':' ? emWidth * 0.5 : emWidth;
  const maxWidth = spec.w * (design.layout === 'ring' ? 0.7 : 0.84);
  return Math.round(Math.min(spec.main, maxWidth / Math.max(0.5, ems)));
}

/** 環形版型的剩餘比例 0~1 */
export function ringFraction(remainingMs, totalMs) {
  if (!(totalMs > 0)) return 1;
  return Math.max(0, Math.min(1, remainingMs / totalMs));
}

/** 最愛格：每個通道各一組版型／字型／背景，各 4 格；null 代表空白 */
export const FAVORITE_SLOTS = 4;
export const FAVORITE_KINDS = ['template', 'font', 'backdrop'];
const BACKDROP_PICKS = ['frame-gold', 'lotus', 'paper', 'night'];
const DEFAULT_PICKS = {
  dsk1: { template: [], font: ['sans', 'serif', 'kai', 'round'], backdrop: [] },
  dsk2: { template: [], font: ['sans', 'serif', 'kai', 'round'], backdrop: [] },
  clk: { template: ['capsule', 'digital', 'dharma', 'ring'], font: ['digital', 'bebas', 'sans', 'serif'], backdrop: BACKDROP_PICKS },
  tmr: { template: ['dharma', 'course', 'hero-lotus', 'ring'], font: ['serif', 'kai', 'bebas', 'digital'], backdrop: BACKDROP_PICKS }
};

export function normalizeOverlayTemplate(raw) {
  if (!raw || typeof raw !== 'object' || !/^my-[a-z0-9-]{1,40}$/.test(raw.id)) return null;
  const unit = (v) => (Number.isFinite(Number(v)) ? Math.max(0, Math.min(1, Number(v))) : 0.5);
  return {
    id: raw.id,
    label: String(raw.label || '').trim().slice(0, 20) || '我的版型',
    ...normalizeOverlayDesign(raw, 'countdown'),
    theme: /^[a-z-]{1,30}$/.test(raw.theme) ? raw.theme : 'dark-glass',
    xNorm: unit(raw.xNorm),
    yNorm: unit(raw.yNorm)
  };
}

/** 讀檔或前端送來的資料一律過這裡；沒有紀錄的通道用預設 4 個填滿 */
export function normalizeFavorites(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const templates = (Array.isArray(src.templates) ? src.templates : []).map(normalizeOverlayTemplate).filter(Boolean).slice(0, 100);
  const channels = {};
  for (const [channel, defaults] of Object.entries(DEFAULT_PICKS)) {
    channels[channel] = {};
    for (const kind of FAVORITE_KINDS) {
      const picks = Array.isArray(src.channels?.[channel]?.[kind]) ? src.channels[channel][kind] : defaults[kind];
      channels[channel][kind] = Array.from({ length: FAVORITE_SLOTS }, (_, i) =>
        typeof picks[i] === 'string' && picks[i] ? picks[i].slice(0, 512) : null);
    }
  }
  return { templates, channels };
}
