/**
 * 版型／字型／背景的 4 格收藏，以及挑選視窗。
 * 主畫面只放最愛的 4 個；其他（內建、已下載、本機、網路開源）都在挑選視窗。
 */
import {
  OVERLAY_FONTS, OVERLAY_BACKDROPS, OVERLAY_TEMPLATES, FAVORITE_SLOTS,
  backdropUrl, normalizeFavorites, registerUserFonts, findOverlayFont
} from '/core/overlay-design.mjs';

const BOX_KIND = { template: '版型', font: '字型', backdrop: '背景' };
const WEB_CATEGORIES = [['', '全部'], ['Sans Serif', '黑體'], ['Serif', '明體'], ['Handwriting', '手寫楷書']];

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export function ovlFontCss(fontId) {
  const id = String(fontId || 'system');
  const tail = '"Microsoft JhengHei UI", sans-serif';
  if (id === 'system') return tail;
  if (id.startsWith('local:')) return `"${id.slice(6).replace(/["\\;{}<>]/g, '')}", ${tail}`;
  if (id.startsWith('user:')) return `"sd-user-${id.slice(5)}", "sd-sans", ${tail}`;
  return `"sd-${id}", "sd-sans", ${tail}`;
}

const fontSample = (id) => (findOverlayFont(id).digitsOnly ? '12:34' : '法會 12:34');
const swatchStyle = (backdrop) => (backdrop ? `background-image:url('${esc(backdropUrl(backdrop))}')` : '');

async function api(url, options) {
  const res = await fetch(url, options);
  const data = await res.json().catch(() => null);
  if (!data?.ok) throw new Error(data?.error || `HTTP ${res.status}`);
  return data;
}
const postJson = (url, body) => api(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

/**
 * @param getDraft      目前編輯中的草稿
 * @param apply         (designPatch, draftPatch) 套用到草稿
 * @param getImages     () => [{ url, name }] 素材池裡的圖片
 * @param uploadImage   (file) => Promise<url>
 */
export function createOverlayLibrary({ getDraft, apply, getImages, uploadImage }) {
  let favorites = normalizeFavorites(null);
  let userFonts = [];
  let localFonts = null;
  let catalog = null;
  let fontStatus = null;
  let downloadingBuiltins = false;
  let picker = null; // { kind, slot, tab, search, cjkOnly, lang, category, busy, message }
  let signature = '';

  const channel = () => getDraft().channel || 'dsk1';
  const slots = (kind) => favorites.channels[channel()][kind];
  const design = () => ({ fontId: 'system', layout: 'box', backdrop: '', heading: '', ...getDraft().design });
  const templates = () => [...OVERLAY_TEMPLATES, ...favorites.templates];
  const fontLabel = (id) => {
    const font = findOverlayFont(id);
    if (id.startsWith('local:')) return localFonts?.find((f) => f.family === font.family)?.label || font.family;
    return font.label;
  };
  const fontWarning = (id) => {
    if (id.startsWith('local:') && localFonts && !localFonts.some((f) => f.family === id.slice(6))) return '這台沒有此字型';
    if (fontStatus?.installed?.[id] === false) return '尚未下載';
    return '';
  };

  function setUserFonts(list) {
    userFonts = list || [];
    registerUserFonts(userFonts);
    let style = document.getElementById('ovlUserFontFaces');
    if (!style) {
      style = document.createElement('style');
      style.id = 'ovlUserFontFaces';
      document.head.appendChild(style);
    }
    style.textContent = userFonts
      .map((f) => `@font-face{font-family:"sd-user-${f.id.slice(5)}";src:url("/user-fonts/${f.file}");font-display:swap;}`)
      .join('\n');
  }

  // ---------------- 主畫面的 4 格 ----------------
  function itemView(kind, value) {
    if (kind === 'template') {
      const t = templates().find((x) => x.id === value);
      if (!t) return null;
      return {
        title: `套用「${t.label}」`,
        cls: `ovl-tpl is-theme-${t.theme} is-tpl-${t.layout}`,
        html: `<span class="ovl-tpl-art" style="${swatchStyle(t.backdrop)}"><span style="font-family:${esc(ovlFontCss(t.fontId))}">12:34</span></span>
          <span class="ovl-tpl-name">${esc(t.label)}</span>`
      };
    }
    if (kind === 'font') {
      const warning = fontWarning(value);
      return {
        title: warning || fontLabel(value),
        cls: `ovl-font${warning ? ' is-missing' : ''}`,
        html: `<span class="ovl-font-sample" style="font-family:${esc(ovlFontCss(value))}">${fontSample(value)}</span>
          <span class="ovl-font-name">${esc(warning || fontLabel(value))}</span>`
      };
    }
    const builtin = OVERLAY_BACKDROPS.find((b) => b.id === value);
    return { title: builtin?.label || '我的圖片', cls: 'ovl-bg', html: '', style: swatchStyle(value) };
  }

  function slotHtml(kind, value, index) {
    const view = value ? itemView(kind, value) : null;
    if (!view) {
      return `<div class="ovl-slot is-${kind}"><button type="button" class="ovl-slot-empty" data-ovl-swap="${kind}" data-slot="${index}" title="新增${BOX_KIND[kind]}">＋</button></div>`;
    }
    return `<div class="ovl-slot is-${kind}">
      <button type="button" class="${view.cls}" data-ovl-${kind}="${esc(value)}" title="${esc(view.title)}" style="${view.style || ''}">${view.html}</button>
      <span class="ovl-slot-tools">
        <button type="button" data-ovl-swap="${kind}" data-slot="${index}" title="換一個">更換</button>
        <button type="button" data-ovl-clear="${kind}" data-slot="${index}" title="從這一格移除">✕</button>
      </span></div>`;
  }

  function downloadHtml() {
    if (fontStatus?.downloading) {
      return `<button type="button" class="ovl-chip" disabled>下載中 ${fontStatus.done}/${fontStatus.total} ${esc(fontStatus.current)}…</button>`;
    }
    return fontStatus?.missingCount
      ? `<button type="button" class="ovl-chip" id="btnOvlDownloadFonts">⬇ 下載字型（約 ${Math.max(1, Math.round(fontStatus.missingBytes / 1048576))} MB）</button>`
      : '';
  }

  function render() {
    const current = design();
    const next = JSON.stringify([channel(), favorites, userFonts.length, Boolean(localFonts), fontStatus]);
    if (next !== signature) {
      signature = next;
      for (const kind of ['template', 'font', 'backdrop']) {
        const box = document.querySelector(`#ovlDesignPanel [data-ovl-slots="${kind}"]`);
        if (box) box.innerHTML = slots(kind).map((value, i) => slotHtml(kind, value, i)).join('');
      }
      const box = document.getElementById('ovlFontDownload');
      if (box) box.innerHTML = downloadHtml();
    }
    document.querySelectorAll('#ovlDesignPanel [data-ovl-font]').forEach((b) => b.classList.toggle('active', b.dataset.ovlFont === current.fontId));
    document.querySelectorAll('#ovlDesignPanel [data-ovl-backdrop]').forEach((b) => b.classList.toggle('active', b.dataset.ovlBackdrop === current.backdrop));
  }

  // ---------------- 套用（點已選的那個＝取消） ----------------
  function applyItem(kind, value, { toggle = true } = {}) {
    const current = design();
    if (kind === 'font') {
      apply({ fontId: toggle && current.fontId === value ? 'system' : value });
    } else if (kind === 'template') {
      const t = templates().find((x) => x.id === value);
      if (!t) return;
      apply(
        { fontId: t.fontId, layout: t.layout, backdrop: t.backdrop, heading: getDraft().kind === 'countdown' ? t.heading : '' },
        { theme: t.theme, xNorm: t.xNorm, yNorm: t.yNorm, scale: 1.0 }
      );
    } else if (toggle && current.backdrop === value) {
      apply({ backdrop: '' });
    } else {
      const builtin = OVERLAY_BACKDROPS.find((b) => b.id === value);
      const layout = builtin ? builtin.layout : current.layout === 'plaque' ? 'plaque' : 'hero';
      const theme = builtin ? OVERLAY_TEMPLATES.find((t) => t.backdrop === value)?.theme : 'dark-glass';
      apply({ backdrop: value, layout }, { theme: theme || getDraft().theme, xNorm: 0.5, yNorm: 0.5 });
    }
  }

  async function saveFavorites() {
    render();
    try {
      favorites = (await postJson('/api/overlay/favorites', favorites)).favorites;
    } catch (err) {
      alert(`收藏沒有存成功：${err.message}`);
    }
    render();
  }

  function putInSlot(value) {
    slots(picker.kind)[picker.slot] = value;
    saveFavorites();
  }

  // ---------------- 內建字型下載 ----------------
  async function refreshFontStatus(start = false) {
    try {
      fontStatus = await api(start ? '/api/fonts/download' : '/api/fonts/status', { method: start ? 'POST' : 'GET' });
    } catch {
      if (downloadingBuiltins) setTimeout(() => refreshFontStatus(), 2000);
      return;
    }
    render();
    if (fontStatus.downloading) {
      downloadingBuiltins = true;
      setTimeout(() => refreshFontStatus(), 1000);
    } else if (downloadingBuiltins) {
      if (fontStatus.errors.length) alert(`部分字型下載失敗（可再按一次）：\n${fontStatus.errors.join('\n')}`);
      location.reload();
    }
  }

  async function loadLocalFonts() {
    if (localFonts) return;
    localFonts = (await api('/api/fonts/local')).fonts;
  }

  // ---------------- 挑選視窗 ----------------
  function modal() {
    let el = document.getElementById('ovlPickerModal');
    if (el) return el;
    el = document.createElement('div');
    el.id = 'ovlPickerModal';
    el.className = 'modal-backdrop';
    el.style.display = 'none';
    el.innerHTML = `
      <div class="ovl-picker" role="dialog" aria-modal="true">
        <div class="ovl-picker-head"></div>
        <div class="ovl-picker-bar"></div>
        <div class="ovl-picker-grid"></div>
        <div class="ovl-picker-foot"></div>
      </div>
      <input type="file" id="ovlPickerFontFile" accept=".ttf,.otf" hidden>
      <input type="file" id="ovlPickerImageFile" accept="image/png,image/jpeg,image/webp" hidden>`;
    document.body.appendChild(el);
    el.addEventListener('click', onPickerClick);
    el.addEventListener('input', (e) => {
      if (e.target.matches('[data-ovl-search]')) { picker.search = e.target.value; renderGrid(); }
    });
    el.addEventListener('change', onPickerChange);
    el.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } });
    return el;
  }

  function open(kind, slot, tab = 'mine') {
    const empty = slots(kind).findIndex((v) => !v);
    picker = { kind, slot: slot ?? Math.max(0, empty), tab, search: '', cjkOnly: true, lang: 'tc', category: '', busy: '', message: '' };
    modal().style.display = 'flex';
    renderPicker();
    if (kind === 'font') showTab(tab);
  }

  function close() {
    if (!picker) return;
    picker = null;
    modal().style.display = 'none';
    document.getElementById('ovlWebPreview')?.remove();
    render();
  }

  async function showTab(tab) {
    picker.tab = tab;
    picker.search = '';
    picker.message = '';
    renderPicker();
    const mine = picker;
    try {
      if (tab === 'local') await loadLocalFonts();
      if (tab === 'web' && !catalog) catalog = await api('/api/fonts/catalog');
    } catch (err) {
      mine.message = `讀取失敗：${err.message}`;
    }
    if (picker === mine) renderPicker();
  }

  function renderPicker() {
    const el = modal();
    const { kind, slot, tab } = picker;
    el.querySelector('.ovl-picker-head').innerHTML = `
      <strong>挑選${BOX_KIND[kind]}</strong>
      <span class="ovl-picker-slots">放到第 ${Array.from({ length: FAVORITE_SLOTS }, (_, i) =>
        `<button type="button" class="ovl-chip${i === slot ? ' active' : ''}" data-ovl-target="${i}">${i + 1}</button>`).join('')} 格</span>
      <button type="button" class="ovl-chip" data-ovl-close>✕ 關閉</button>`;
    const bar = el.querySelector('.ovl-picker-bar');
    const search = '<input type="search" data-ovl-search placeholder="搜尋名稱">';
    if (kind === 'template') {
      bar.innerHTML = `<input type="text" data-ovl-tpl-name maxlength="20" placeholder="版型名稱（例如：共修倒數）">
        <button type="button" class="ovl-chip" data-ovl-save-template>★ 把目前樣式存成版型</button>`;
    } else if (kind === 'backdrop') {
      bar.innerHTML = '<button type="button" class="ovl-chip" data-ovl-upload>＋ 載入自己的圖片</button>';
    } else {
      const tabs = [['mine', '已下載'], ['local', '本機字型'], ['web', '網路開源字型']]
        .map(([id, label]) => `<button type="button" class="ovl-chip${id === tab ? ' active' : ''}" data-ovl-tab="${id}">${label}</button>`).join('');
      let tools = '';
      if (tab === 'local') {
        tools = `<label class="ovl-picker-check"><input type="checkbox" data-ovl-cjk ${picker.cjkOnly ? 'checked' : ''}> 只看有中文的</label>
          ${search}<button type="button" class="ovl-chip" data-ovl-import>匯入字型檔</button>`;
      } else if (tab === 'web') {
        tools = `<select data-ovl-lang><option value="tc">繁體中文</option><option value="latin" ${picker.lang === 'latin' ? 'selected' : ''}>英文／數字</option></select>
          ${WEB_CATEGORIES.map(([id, label]) => `<button type="button" class="ovl-chip${id === picker.category ? ' active' : ''}" data-ovl-category="${id}">${label}</button>`).join('')}
          ${search}`;
      }
      bar.innerHTML = `<span class="ovl-picker-tabs">${tabs}</span>${tools}`;
    }
    renderGrid();
  }

  const card = (value, inner, extra = '', cls = '') => `
    <div class="ovl-card">
      <button type="button" class="ovl-card-main ${cls}" data-ovl-choose="${esc(value)}">${inner}</button>${extra}
    </div>`;

  function fontCard(id, name, note = '', extra = '') {
    return card(id, `<span class="ovl-card-sample" style="font-family:${esc(ovlFontCss(id))}">${fontSample(id)}</span>
      <span class="ovl-card-name">${esc(name)}</span><span class="ovl-card-note">${esc(note)}</span>`, extra);
  }

  function webItems() {
    const q = picker.search.trim().toLowerCase();
    const all = (catalog?.families || []).filter((f) =>
      (picker.lang === 'tc' ? f.tc : !f.tc)
      && (!picker.category || f.category === picker.category)
      && (!q || f.family.toLowerCase().includes(q)));
    return { all, shown: all.slice(0, 30) };
  }

  // 只向 Google 要範例那幾個字，不送出使用者打的標語
  function loadWebPreview(families) {
    let link = document.getElementById('ovlWebPreview');
    if (!link) {
      link = document.createElement('link');
      link.id = 'ovlWebPreview';
      link.rel = 'stylesheet';
      link.referrerPolicy = 'no-referrer';
      document.head.appendChild(link);
    }
    const text = encodeURIComponent(picker.lang === 'tc' ? '法會12:34' : '12:34');
    const href = families.length
      ? `https://fonts.googleapis.com/css2?${families.map((f) => `family=${encodeURIComponent(f.family).replace(/%20/g, '+')}`).join('&')}&text=${text}&display=swap`
      : '';
    if (link.getAttribute('href') !== href) link.setAttribute('href', href);
  }

  function renderGrid() {
    const el = modal();
    const grid = el.querySelector('.ovl-picker-grid');
    const { kind, tab } = picker;
    let html = '';
    let foot = '';
    if (kind === 'template') {
      html = templates().map((t) => {
        const view = itemView('template', t.id);
        const mine = t.id.startsWith('my-')
          ? `<button type="button" class="ovl-card-del" data-ovl-del-template="${t.id}" title="刪除這個版型">刪除</button>` : '';
        return card(t.id, view.html, mine, view.cls);
      }).join('');
    } else if (kind === 'backdrop') {
      const items = [...OVERLAY_BACKDROPS.map((b) => [b.id, b.label]), ...getImages().map((i) => [i.url.split('?')[0], i.name])];
      html = items.map(([value, label]) => card(value,
        `<span class="ovl-card-art" style="${swatchStyle(value)}"></span><span class="ovl-card-name">${esc(label)}</span>`)).join('');
    } else if (tab === 'mine') {
      html = OVERLAY_FONTS.filter((f) => f.file).map((f) => fontCard(f.id, f.label, fontWarning(f.id) || f.category)).join('')
        + userFonts.map((f) => fontCard(f.id, f.label, f.source === 'import' ? '匯入' : '網路下載',
          `<button type="button" class="ovl-card-del" data-ovl-del-font="${f.id}" title="刪除這個字型檔">刪除</button>`)).join('');
    } else if (tab === 'local') {
      const q = picker.search.trim().toLowerCase();
      const list = (localFonts || []).filter((f) => (!picker.cjkOnly || f.cjk) && (!q || `${f.family} ${f.label}`.toLowerCase().includes(q)));
      html = list.map((f) => fontCard(`local:${f.family}`, f.label)).join('');
      foot = localFonts ? `這台電腦的字型：${list.length} 款。換到沒有安裝的電腦會改用微軟正黑。` : '正在讀取本機字型…';
    } else {
      const { all, shown } = webItems();
      loadWebPreview(shown);
      html = shown.map((f) => {
        const own = userFonts.find((u) => u.family === f.family);
        const action = picker.busy === f.family ? '下載中…' : own ? '✓ 放入格子' : '⬇ 下載';
        return `<div class="ovl-card">
          <span class="ovl-card-sample" style="font-family:${esc(`"${f.family}"`)}, sans-serif">${picker.lang === 'tc' ? '法會 12:34' : '12:34'}</span>
          <span class="ovl-card-name">${esc(f.family)}</span>
          <button type="button" class="ovl-chip" data-ovl-web="${esc(f.family)}" ${picker.busy ? 'disabled' : ''}>${action}</button>
        </div>`;
      }).join('');
      foot = !catalog ? '正在讀取線上清單…'
        : `${catalog.online ? 'Google Fonts 開源字型' : '目前連不上線上清單，顯示內建名單'}：符合 ${all.length} 款${all.length > shown.length ? `，先列 ${shown.length} 款，請用搜尋縮小範圍` : ''}。下載後離線也能用。`;
    }
    grid.innerHTML = html;
    el.querySelector('.ovl-picker-foot').textContent = picker.message || foot;
  }

  async function onPickerClick(ev) {
    if (ev.target === ev.currentTarget) return close();
    const btn = ev.target.closest('button');
    if (!btn || !picker) return;
    const d = btn.dataset;
    if (d.ovlClose !== undefined) close();
    else if (d.ovlTarget !== undefined) { picker.slot = Number(d.ovlTarget); renderPicker(); }
    else if (d.ovlTab) showTab(d.ovlTab);
    else if (d.ovlCategory !== undefined) { picker.category = d.ovlCategory; renderPicker(); }
    else if (d.ovlChoose !== undefined) {
      const { kind } = picker;
      putInSlot(d.ovlChoose);
      close();
      applyItem(kind, d.ovlChoose, { toggle: false });
    } else if (d.ovlImport !== undefined) document.getElementById('ovlPickerFontFile').click();
    else if (d.ovlUpload !== undefined) document.getElementById('ovlPickerImageFile').click();
    else if (d.ovlWeb) await useWebFont(d.ovlWeb);
    else if (d.ovlSaveTemplate !== undefined) saveTemplate();
    else if (d.ovlDelTemplate) {
      if (!confirm('刪除這個版型？')) return;
      favorites.templates = favorites.templates.filter((t) => t.id !== d.ovlDelTemplate);
      for (const ch of Object.values(favorites.channels)) ch.template = ch.template.map((v) => (v === d.ovlDelTemplate ? null : v));
      await saveFavorites();
      if (picker) renderGrid();
    } else if (d.ovlDelFont) {
      if (!confirm('刪除這個字型檔？放在格子裡的也會一起清掉。')) return;
      try {
        setUserFonts((await postJson('/api/fonts/remove', { id: d.ovlDelFont })).fonts);
      } catch (err) {
        alert(`刪除失敗：${err.message}`);
        return;
      }
      for (const ch of Object.values(favorites.channels)) ch.font = ch.font.map((v) => (v === d.ovlDelFont ? null : v));
      if (design().fontId === d.ovlDelFont) apply({ fontId: 'system' });
      await saveFavorites();
      if (picker) renderGrid();
    }
  }

  function saveTemplate() {
    const draft = getDraft();
    if (draft.kind !== 'clock' && draft.kind !== 'countdown') return;
    const name = modal().querySelector('[data-ovl-tpl-name]').value.trim();
    const template = {
      id: `my-${Date.now().toString(36)}`,
      label: name || `我的版型 ${favorites.templates.length + 1}`,
      ...design(),
      theme: draft.theme,
      xNorm: draft.xNorm,
      yNorm: draft.yNorm
    };
    favorites.templates.push(template);
    putInSlot(template.id);
    close();
  }

  async function useWebFont(family) {
    const mine = picker;
    let font = userFonts.find((f) => f.family === family);
    if (font) {
      putInSlot(font.id);
      close();
      applyItem('font', font.id, { toggle: false });
      return;
    }
    mine.busy = family;
    mine.message = `正在下載 ${family}，中文字型可能要一兩分鐘…`;
    renderGrid();
    try {
      const data = await postJson('/api/fonts/web', { family });
      setUserFonts(data.fonts);
      mine.message = `${family} 下載完成，按「放入格子」使用。`;
    } catch (err) {
      mine.message = `${family} 下載失敗：${err.message}`;
    }
    mine.busy = '';
    render();
    if (picker === mine) renderGrid();
  }

  async function onPickerChange(e) {
    const t = e.target;
    if (!picker) return;
    if (t.matches('[data-ovl-cjk]')) { picker.cjkOnly = t.checked; renderGrid(); return; }
    if (t.matches('[data-ovl-lang]')) { picker.lang = t.value; renderGrid(); return; }
    const file = t.type === 'file' ? t.files?.[0] : null;
    if (!file) return;
    t.value = '';
    const mine = picker;
    try {
      if (t.id === 'ovlPickerImageFile') {
        const url = await uploadImage(file);
        putInSlot(url);
        close();
        applyItem('backdrop', url, { toggle: false });
        return;
      }
      const data = await api('/api/fonts/import', { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: file });
      setUserFonts(data.fonts);
      mine.tab = 'mine';
      mine.message = `已匯入 ${data.font.label}，點一下放進格子。`;
      if (picker === mine) renderPicker();
      render();
    } catch (err) {
      alert(`載入失敗：${err.message}`);
    }
  }

  /** 主畫面面板上的點擊；處理了回傳 true */
  function handlePanelClick(btn) {
    const d = btn.dataset;
    if (btn.id === 'btnOvlDownloadFonts') { btn.disabled = true; refreshFontStatus(true); return true; }
    if (btn.id === 'btnOvlWebFonts') { open('font', null, 'web'); return true; }
    if (d.ovlSwap) { open(d.ovlSwap, Number(d.slot)); return true; }
    if (d.ovlClear) { slots(d.ovlClear)[Number(d.slot)] = null; saveFavorites(); return true; }
    for (const [kind, value] of [['template', d.ovlTemplate], ['font', d.ovlFont], ['backdrop', d.ovlBackdrop]]) {
      if (value !== undefined) { applyItem(kind, value); return true; }
    }
    return false;
  }

  async function load() {
    try {
      const data = await api('/api/overlay/library');
      favorites = data.favorites;
      setUserFonts(data.fonts);
      const usesLocal = Object.values(favorites.channels).some((c) => c.font.some((v) => v?.startsWith('local:')));
      if (usesLocal) await loadLocalFonts().catch(() => {});
    } catch { }
    render();
    refreshFontStatus();
  }

  return { load, render, handlePanelClick };
}
