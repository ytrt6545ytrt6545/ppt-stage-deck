# 任務工單拆解：廣論連結產生器與無邊框網頁舞台整合 (Lamrim Web Stage · Phase 1)

> **來源規格書**：[lamrim-web-stage.md](file:///d:/AI-made/projects/ppt-stage-deck/docs/specs/lamrim-web-stage.md)  
> **切分原則**：示蹤彈垂直切片（Tracer-bullet Vertical Slices），每完成一張工單皆可獨立驗證並通過 `npm test`。

---

## 依賴關係圖 (DAG)

```mermaid
flowchart LR
  T1["Ticket 01<br/>解析・存檔・狀態機 (0-DOM)"] --> T2["Ticket 02<br/>CDP 無邊框放映引擎 & Server API"]
  T2 --> T3["Ticket 03<br/>工作塢「🔍 廣論查播」& 流程卡片刪除"]
  T3 --> T4["Ticket 04<br/>雙監播控列・自動播放開關・縮放"]
  T4 --> T5["Ticket 05<br/>Guardian 紅隊對撞 & Live Reality E2E"]
```

---

### 🎫 Ticket 01: 廣論連結解析器、持久化存檔與狀態機 `web` 模式（0-DOM 基底）
* **交付價值（What to build）：** 建立純邏輯層（0-DOM）的單筆／批次連結解析器（含 YouTube 轉 `youtube-nocookie` 純淨滿版網址）、`assets/web-cues/cues.json` 持久化存檔與刪除引擎，以及 `DeckStateMachine` 對 `webCuePool`、`outputMode = 'web'` 與 `amrtf` 互斥的完整狀態流轉。
* **前置依賴（Blocked by）：** 無（可立即開始）
* **指派特遣（Assigned Agent）：** Antigravity (首席架構師)
* **驗收標準（Acceptance Criteria）：**
  - [ ] 新增 `src/core/web-cue-parser.mjs`（0-DOM），能正確解析 `lamrim.xyz/player2/`、`/edition-player`、`/beilan-reader`、YouTube（`watch?v=&t=`、`youtu.be/?t=`、`t=5m43s`）以及多行批次課表文字，並將 YouTube 轉換為 `youtube-nocookie.com/embed/{id}?start={sec}&rel=0&modestbranding=1`。
  - [ ] 新增 `src/core/web-cue-store.mjs`（0-DOM），支援 `assets/web-cues/cues.json` 原子讀寫、批次新增與明確 `deleteCue(id)` 刪除。
  - [ ] 更新 `src/core/deck-state-machine.mjs`，新增 `LOAD_WEB_PVW`、`PLAY_WEB_PGM`、`SET_WEB_AUTOPLAY`、`SET_WEB_ZOOM`、`SYNC_WEB_STAGE_STATE`；與 `amrtf` / `ppt` / `video` 完全互斥；刪除正在 PVW/PGM 的卡片時安全退回待機。
  - [ ] 撰寫 `test/web-cue.test.mjs` 並併入 `npm test` 全部通過（Exit Code 0）。

---

### 🎫 Ticket 02: 獨立無邊框 Chrome 放映引擎（CDP）與 Server 聲音互鎖串接
* **交付價值（What to build）：** 在後端實現獨立無邊框 Chrome 第二螢幕放映控制器（`WebStageController`）與 `server.mjs` REST API，做到「切上 `web` 無邊框置頂、切離 `web` 毫秒級 CDP 靜音隱藏、切回同卡片原位續播不重載、支援 ±5 秒快轉與縮放」，並與 `amrtfBridge` 雙向聲音互鎖。
* **前置依賴（Blocked by）：** Ticket 01
* **指派特遣（Assigned Agent）：** Antigravity (首席架構師)
* **驗收標準（Acceptance Criteria）：**
  - [ ] 新增 `src/core/web-stage-controller.mjs`：使用獨立 `--user-data-dir`、`--autoplay-policy=no-user-gesture-required` 與獨立 CDP Port，絕不干擾使用者主 Chrome；支援 `loadAndShow`、`hideAndPause`、`togglePlayPause`、`seekRelative(deltaSec)`、`setZoom(scale)` 與視窗關閉後自動拉起自癒。
  - [ ] `server.mjs` 新增 REST API：`GET /api/web-cues`、`POST /api/web-cues/parse`、`POST /api/web-cues`、`DELETE /api/web-cues/:id`、`POST /api/web-stage/control`、`POST /api/web-stage/settings`、`POST /api/web-stage/open-helper`。
  - [ ] `executeAction()` 完成雙向 Audio Interlock：切離 `web` 立即呼叫 `hideAndPause()`；從 `amrtf` 切至 `web` 同步呼叫 `amrtfBridge.pauseForInterlock()`。
  - [ ] 撰寫 `test/web-stage-integration.test.mjs`（Mock CDP / `mockPpt: true`）驗證全套 API、互鎖呼叫與續播不重載邏輯，`npm test` 通過。

---

### 🎫 Ticket 03: 主控端工作塢「🔍 廣論查播」分頁、原站整合與流程卡片刪除
* **交付價值（What to build）：** 在導播台右下多功能工作塢新增 `🔍 廣論查播` 分頁，內建原站入口（支援 iframe 內嵌或一鍵彈出獨立查詢小窗）、單筆／批次智慧貼上匯入列，以及已存廣論／YouTube 卡片清單（每張卡片具明確 **✖ 刪除鈕**），並無縫整合進左側 Run-of-Show 流程隊列。
* **前置依賴（Blocked by）：** Ticket 02
* **指派特遣（Assigned Agent）：** Antigravity (首席架構師) ／ 2 號 Aura (美學家協助 UI 微調)
* **驗收標準（Acceptance Criteria）：**
  - [ ] `public/index.html`、`public/styles.css`、`public/app.js` 新增工作塢分頁 `🔍 廣論查播`，完整呈現原站查詢區（若受 iframe 標頭限制則平滑提供「開啟廣論查播小窗」按鈕）。
  - [ ] 導播貼上單筆連結或原站批次文字後，可一鍵「加入流程」、「送至 PVW」或「直接播出」。
  - [ ] 已存卡片與左側 Run-of-Show 流程隊列皆清晰顯示來源徽章（廣論音檔 / 備覽 / 月光共學），並提供明確的 **✖ 刪除鈕**，點擊後即時自畫面與 `cues.json` 移除。
  - [ ] 重開伺服器或按下「重掃」後，未刪除的廣論／YouTube 卡片完整保留不遺失。

---

### 🎫 Ticket 04: PGM/PVW 雙監廣論網頁覆蓋層、播控列、自動播放開關與縮放
* **交付價值（What to build）：** 讓廣論／YouTube 卡片在主控雙監（PGM ⇄ CUT ⇄ PVW）具備完整廣播級播控體驗：雙監專屬狀態顯示、PGM 下方巨型遙控鍵（`⏪ -5秒`、`▶ 播放/暫停`、`⏩ +5秒`）、**「CUT 自動播放」開關**，以及 **「大螢幕縮放（100% / 125% / 150% / 175%）」** 控制列。
* **前置依賴（Blocked by）：** Ticket 03
* **指派特遣（Assigned Agent）：** Antigravity (首席架構師) ／ 2 號 Aura (美學家)
* **驗收標準（Acceptance Criteria）：**
  - [ ] PVW 與 PGM 監視器於載入 `web` 卡片時顯示專屬覆蓋層（標題、來源類型、時間範圍、播放/待命狀態），視覺與既有 `amrtf` 覆蓋層一致協調。
  - [ ] PGM 處於 `web` 模式時，下方自動切換為專屬巨型播控列：`⏪ -5秒`、`▶ 播放 / 暫停`、`⏩ +5秒`。
  - [ ] 提供清楚的 **「CUT 自動播放」開關** 與 **「縮放 100% / 125% / 150% / 175%」** 按鈕組，操作後即時透過 WebSocket 同步至後端與所有已開啟之導播視窗（含拆窗模式）。
  - [ ] 主控台全介面零水平溢位（`scrollWidth <= clientWidth`）。

---

### 🎫 Ticket 05: Guardian 紅隊邊界對撞與 Live Reality E2E 真機閉環驗收
* **交付價值（What to build）：** 由紅隊質檢官撰寫破壞性考卷並執行第二螢幕真機無邊框放映閉環驗證，確保所有異常輸入、極速連切互鎖、Win32 視窗置頂與截圖視覺全部過關。
* **前置依賴（Blocked by）：** Ticket 04
* **指派特遣（Assigned Agent）：** 1 號 Guardian 2.0 (紅隊質檢官) ＋ Antigravity (首席架構師終審)
* **驗收標準（Acceptance Criteria）：**
  - [ ] 紅隊考卷覆蓋：殘缺／非白名單 URL 注入防護、刪除正在 PGM 播出之卡片、極速連按 CUT 切換 `amrtf` ⇄ `web` ⇄ `ppt` 聲音互鎖、重開機持久化復原。
  - [ ] Live Reality E2E 真機實測：無邊框 Chrome 放映視窗 Win32 HWND 非 0、實際載入 `lamrim-study-helper` 連結與月光共學純淨滿版 YouTube、實測縮放與切離靜音隱藏，截圖存證並經 `read_file` 親眼檢視無穿幫。
  - [ ] 全專案標準裁判指令 `npm test` 100% 通過（Exit Code === 0）。
