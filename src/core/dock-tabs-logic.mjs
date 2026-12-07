// ============================================================================
// 🧠 Headless Logic Layer: 多功能工作塢分頁按需顯隱狀態機 (0-DOM Pure Module)
// 對標 Physical UI/Logic Decoupling Law
// ============================================================================

export const DOCK_TABS_STORAGE_KEY = 'stage_deck_visible_dock_tabs';

export const DOCK_TAB_CATALOG = Object.freeze([
  Object.freeze({ id: 'library', label: '🗂️ 素材池', defaultVisible: true }),
  Object.freeze({ id: 'player', label: '🎬 影音播控器', defaultVisible: true }),
  Object.freeze({ id: 'ppt', label: '📑 文件快選與修改', defaultVisible: true }),
  Object.freeze({ id: 'notice', label: '📢 臨時字卡 / 回收桶', defaultVisible: false }),
  Object.freeze({ id: 'amrtf', label: '📖 大慈恩手抄稿', defaultVisible: false }),
  Object.freeze({ id: 'text', label: '📝 文字速投', defaultVisible: false }),
  Object.freeze({ id: 'lamrim', label: '🔍 廣論查播', defaultVisible: false }),
  Object.freeze({ id: 'overlay', label: '✨ 疊加素材', defaultVisible: false })
]);

export const ALL_DOCK_TAB_IDS = Object.freeze(DOCK_TAB_CATALOG.map((t) => t.id));
export const DEFAULT_VISIBLE_DOCK_TABS = Object.freeze(
  DOCK_TAB_CATALOG.filter((t) => t.defaultVisible).map((t) => t.id)
);

const VALID_TAB_ID_SET = new Set(ALL_DOCK_TAB_IDS);

/**
 * 將外部讀取（如 localStorage JSON）淨化為合法且依標準順序排列的可見分頁陣列。
 * - 非陣列（首次啟動 / 資料損毀）➔ 回傳預設前 2 個分頁 ['player', 'ppt']
 * - 空陣列 [] ➔ 保留空陣列（允許全部隱藏）
 */
export function sanitizeVisibleTabs(raw) {
  if (!Array.isArray(raw)) {
    return [...DEFAULT_VISIBLE_DOCK_TABS];
  }
  const selected = new Set(
    raw.filter((id) => typeof id === 'string' && VALID_TAB_ID_SET.has(id))
  );
  return ALL_DOCK_TAB_IDS.filter((id) => selected.has(id));
}

/**
 * 解析並正規化工作塢分頁狀態。
 */
export function resolveDockTabState(visibleTabs, activeTab = null) {
  const normalizedVisible = sanitizeVisibleTabs(visibleTabs);
  const visibleSet = new Set(normalizedVisible);
  const hiddenTabs = ALL_DOCK_TAB_IDS.filter((id) => !visibleSet.has(id));
  const isCollapsed = normalizedVisible.length === 0;

  let resolvedActive = null;
  if (!isCollapsed) {
    resolvedActive = visibleSet.has(activeTab) ? activeTab : normalizedVisible[0];
  }

  return {
    visibleTabs: normalizedVisible,
    hiddenTabs,
    activeTab: resolvedActive,
    isCollapsed
  };
}

/**
 * 建立初始工作塢分頁狀態（可傳入已反序列化之持久化資料）。
 */
export function createDockTabState(persistedVisibleTabs = null, initialActiveTab = null) {
  return resolveDockTabState(persistedVisibleTabs, initialActiveTab);
}

/**
 * 隱藏指定分頁。
 * 若隱藏的是當前作用中分頁，自動切換至剩餘第一個可見分頁；若全數隱藏則進入收合態。
 */
export function hideDockTab(state, tabId) {
  const current = resolveDockTabState(state?.visibleTabs, state?.activeTab);
  if (!VALID_TAB_ID_SET.has(tabId)) return current;
  const nextVisible = current.visibleTabs.filter((id) => id !== tabId);
  return resolveDockTabState(nextVisible, current.activeTab);
}

/**
 * 顯示指定分頁並自動切換至該分頁（從全隱藏或部分隱藏狀態喚回）。
 */
export function showDockTab(state, tabId) {
  const current = resolveDockTabState(state?.visibleTabs, state?.activeTab);
  if (!VALID_TAB_ID_SET.has(tabId)) return current;
  const nextVisible = [...current.visibleTabs, tabId];
  return resolveDockTabState(nextVisible, tabId);
}

/**
 * 切換至指定分頁；若該分頁目前處於隱藏狀態，則按需自動展開顯示。
 */
export function selectDockTab(state, tabId) {
  const current = resolveDockTabState(state?.visibleTabs, state?.activeTab);
  if (!VALID_TAB_ID_SET.has(tabId)) return current;
  if (!current.visibleTabs.includes(tabId)) {
    return showDockTab(current, tabId);
  }
  return resolveDockTabState(current.visibleTabs, tabId);
}

/**
 * 恢復預設顯示（僅前 2 個分頁）。
 */
export function restoreDefaultDockTabs() {
  return resolveDockTabState([...DEFAULT_VISIBLE_DOCK_TABS], DEFAULT_VISIBLE_DOCK_TABS[0]);
}

/**
 * 一鍵顯示全部 4 個分頁。
 */
export function showAllDockTabs(state) {
  const current = resolveDockTabState(state?.visibleTabs, state?.activeTab);
  return resolveDockTabState([...ALL_DOCK_TAB_IDS], current.activeTab || ALL_DOCK_TAB_IDS[0]);
}

/**
 * 取得分頁顯示標籤文字。
 */
export function getDockTabMeta(tabId) {
  return DOCK_TAB_CATALOG.find((t) => t.id === tabId) || null;
}
