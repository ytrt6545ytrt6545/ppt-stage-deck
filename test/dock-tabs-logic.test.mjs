// ============================================================================
// 🧪 Unit Test: 多功能工作塢分頁按需顯隱狀態機 (0-DOM Headless Logic)
// ============================================================================

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ALL_DOCK_TAB_IDS,
  DEFAULT_VISIBLE_DOCK_TABS,
  createDockTabState,
  hideDockTab,
  showDockTab,
  selectDockTab,
  restoreDefaultDockTabs,
  showAllDockTabs,
  sanitizeVisibleTabs
} from '../src/core/dock-tabs-logic.mjs';

test('首次啟動（無持久化資料）預設顯示素材池、影音播控與 PPT 分頁，其餘隱藏', () => {
  const state = createDockTabState(null);
  assert.deepEqual(state.visibleTabs, ['library', 'player', 'ppt']);
  assert.deepEqual(state.hiddenTabs, ['notice', 'amrtf', 'text', 'lamrim', 'overlay']);
  assert.equal(state.activeTab, 'library');
  assert.equal(state.isCollapsed, false);
});

test('從持久化資料還原時能淨化無效 ID、去重並維持標準順序', () => {
  const cleaned = sanitizeVisibleTabs(['amrtf', 'invalid_id', 'player', 'amrtf', 123]);
  assert.deepEqual(cleaned, ['player', 'amrtf']);

  // 空陣列代表使用者刻意全部隱藏，不應退回預設值
  const emptyState = createDockTabState([]);
  assert.deepEqual(emptyState.visibleTabs, []);
  assert.deepEqual(emptyState.hiddenTabs, [...ALL_DOCK_TAB_IDS]);
  assert.equal(emptyState.activeTab, null);
  assert.equal(emptyState.isCollapsed, true);
});

test('隱藏當前作用中分頁時自動切換至下一個可見分頁；全部隱藏時進入收合態', () => {
  let state = createDockTabState(['player', 'ppt']);
  assert.equal(state.activeTab, 'player');

  // 關閉 player ➔ 自動切至 ppt
  state = hideDockTab(state, 'player');
  assert.deepEqual(state.visibleTabs, ['ppt']);
  assert.equal(state.activeTab, 'ppt');
  assert.equal(state.isCollapsed, false);

  // 再關閉 ppt ➔ 全部隱藏，進入收合態
  state = hideDockTab(state, 'ppt');
  assert.deepEqual(state.visibleTabs, []);
  assert.equal(state.activeTab, null);
  assert.equal(state.isCollapsed, true);
  assert.deepEqual(state.hiddenTabs, [...ALL_DOCK_TAB_IDS]);
});

test('從全部隱藏（收合態）按需開啟任一分頁，立即展開並聚焦該分頁', () => {
  let state = createDockTabState([]);
  assert.equal(state.isCollapsed, true);

  state = showDockTab(state, 'amrtf');
  assert.deepEqual(state.visibleTabs, ['amrtf']);
  assert.equal(state.activeTab, 'amrtf');
  assert.equal(state.isCollapsed, false);

  // 再開啟 notice ➔ 依照標準順序排列在 amrtf 前，且聚焦 notice
  state = showDockTab(state, 'notice');
  assert.deepEqual(state.visibleTabs, ['notice', 'amrtf']);
  assert.equal(state.activeTab, 'notice');
});

test('程式化呼叫 selectDockTab 指向已隱藏分頁時，自動按需展開該分頁', () => {
  let state = createDockTabState(['ppt']);
  state = selectDockTab(state, 'player');
  assert.deepEqual(state.visibleTabs, ['player', 'ppt']);
  assert.equal(state.activeTab, 'player');
  assert.equal(state.isCollapsed, false);
});

test('一鍵全部顯示與恢復預設分頁皆正確收斂', () => {
  const collapsed = createDockTabState([]);
  const allShown = showAllDockTabs(collapsed);
  assert.deepEqual(allShown.visibleTabs, [...ALL_DOCK_TAB_IDS]);
  assert.deepEqual(allShown.hiddenTabs, []);
  assert.equal(allShown.activeTab, 'library');
  assert.equal(allShown.isCollapsed, false);

  const restored = restoreDefaultDockTabs();
  assert.deepEqual(restored.visibleTabs, [...DEFAULT_VISIBLE_DOCK_TABS]);
  assert.deepEqual(restored.hiddenTabs, ['notice', 'amrtf', 'text', 'lamrim', 'overlay']);
  assert.equal(restored.activeTab, 'library');
});
