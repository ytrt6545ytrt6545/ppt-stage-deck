# 專案技術規格書：廣論連結產生器與無邊框網頁舞台整合 (Lamrim Web Stage)

> **專案**：`ppt-stage-deck`  
> **階段定位**：Phase 1（先 1 後 2 —— 原站整合＋一鍵解析匯入＋CDP 無邊框放映舞台）  
> **狀態**：已達共識・待拆解工單與實作

---

## 1. 問題陳述 (Problem Statement)

目前 `ppt-stage-deck` 已具備廣播級雙監導播台能力（Run-of-Show 現場流程隊列、PGM ⇄ CUT ⇄ PVW 切換、聲音互鎖 Audio Interlock、大慈恩手抄稿橋接 `AmrtfBridge`、Vox 文字速投舞台 `textStage`），但在佛學／廣論研討班與法會現場，導播在「**查資料 ➔ 轉放映**」的最後一哩仍存在明顯斷裂：

1. **備課與現場臨時查播脫節**：法師或班長臨時要求播放「廣論某頁某行手抄音檔」或「月光共學某段 YouTube 講解」時，導播必須切出控場台、另外開瀏覽器查 [lamrim-study-helper.pages.dev](https://lamrim-study-helper.pages.dev/)，再手動拖曳瀏覽器視窗到第二螢幕，極易造成**網址列／書籤／系統桌面穿幫**。
2. **外部網頁缺乏聲音互鎖（Audio Interlock）**：直接用瀏覽器播 `lamrim.xyz`、`/edition-player` 或 YouTube 時，按 `CUT` 切回 PPT 或影片並不會自動暫停網頁音訊，容易發生**嚴重疊音**。
3. **YouTube 現場放映雜訊多**：直接開啟 YouTube 頁面推上大螢幕會露出右側推薦清單、留言區，且不會自動滿版全螢幕。
4. **課表段落無法融入統一流程**：事前從廣論連結產生器準備好的單筆或批次消文連結，無法像 PPT／影片一樣持久化排進 Run-of-Show 隊列統一控管與刪除。

---

## 2. 解決方案 (Solution Overview)

在 `ppt-stage-deck` 中新增一個獨立、鬆耦合、與既有 `amrtf` 模式**並存且互斥**的訊號源模式 **`webStage`（廣論網頁舞台）**，採 **「先 1 後 2」之方案 B 混合架構**：

1. **主控端工作塢（做法 1：原站整合＋智慧匯入）**：
   - 在右下方多功能工作塢（Utility Dock）新增 `🔍 廣論查播` 分頁，保留完整原站體驗（頁行查找、全站 13 庫搜尋、月光共學、拍照 OCR、批次產生，零資料維護成本、永遠同步原站最新講次）。
   - 提供「單筆貼上 / 批次整批貼上」智慧解析列，自動辨識 `lamrim.xyz/player2/`、`lamrim-study-helper.pages.dev/edition-player`、`/beilan-reader`、`youtube.com` / `youtu.be` 等連結與起訖時間文字，一鍵加入 **Run-of-Show 流程隊列**、**送至 PVW 預覽**，或 **直接播出（PGM）**。
2. **第二螢幕無邊框受控放映（路線 A：獨立 Chrome ＋ CDP 遙控）**：
   - 背景常駐一個綁定於延伸螢幕（`DISPLAY2`）的獨立無邊框 Chrome 放映視窗（平時隱藏待命，切入 `webStage` 才置頂 `SW_SHOWNA`）。
   - 透過本機 Chrome DevTools Protocol（CDP）直接控制目標頁面內之 `<audio>` / `<video>` 與頁面縮放率，實現：
     - **Audio Interlock 聲音互鎖**：切離 `webStage` 至任何其他模式（PPT / 影片 / 圖片 / 文字 / `amrtf` / 黑屏 / 主視覺）時，強制暫停網頁媒體並隱藏視窗；切回時可無縫續播。
     - **導播台遠端播控**：PGM 下方提供巨型遙控鍵（`⏪ -5秒`、`▶ 播放 / 暫停`、`⏩ +5秒`）。
     - **自動播放開關**：提供獨立開關讓導播自由決定「按 `CUT` 上大螢幕時自動開始播放」或「先停住畫面待命」。
     - **大螢幕網頁縮放**：提供 `100% / 125% / 150% / 175%` 一鍵縮放，透過 CDP 即時放大手抄稿與經文字體。
3. **月光共學 YouTube 純淨滿版轉換（選項 A）**：
   - 自動將 `youtube.com/watch?v={id}&t={sec}` 或 `youtu.be/{id}?t={sec}` 轉為 `https://www.youtube-nocookie.com/embed/{id}?start={sec}&rel=0&modestbranding=1`（依自動播放開關決定 `autoplay=1|0`），第二螢幕 100% 純淨滿版無側欄留言雜訊。
4. **持久化存檔與明確刪除機制**：
   - 所有加入流程的廣論／YouTube 卡片持久化儲存於專案本地 `assets/web-cues/cues.json`，重開機或按「重掃」皆完整保留；每張卡片皆具明確 **✖ 刪除鈕**，刪除後立即同步寫回磁碟與前端狀態。

---

## 3. 使用者故事與驗收情境 (User Stories & Scenarios)

1. **事前備課（單筆／批次排入流程）**：作為導播，我希望能將廣論連結產生器產出的單筆連結或整班「批次產生」文字清單貼入 `🔍 廣論查播` 匯入框，一鍵解析成多張流程卡片並持久化存檔，以便開課前排好整堂課的 Run-of-Show，重開機也不遺失。
2. **現場臨時 3 秒查播**：作為導播，當法師或班長臨時點名某頁行或某個關鍵字（含月光共學影片）時，我希望能直接在工作塢操作原站查出連結，貼上後一鍵「送至 PVW」再按 `CUT` 推上大螢幕，全程不露出瀏覽器網址列或桌面。
3. **YouTube 純淨滿版跳播**：作為導播，當我把月光共學的帶時間戳記 YouTube 連結推上 PGM 時，我希望第二螢幕自動以無邊框滿版純淨播放器從指定秒數開始呈現，沒有留言區與側欄雜訊。
4. **切上 PGM 自動播放開關**：作為導播，我希望能透過一顆明確開關切換「CUT 上 PGM 自動播放」或「CUT 上 PGM 停住待命」，以便因應「緊湊直接播」與「先亮畫面等法師開口」兩種現場節奏。
5. **跨模式零疊音互鎖與續播**：作為導播，當我正在播放廣論手抄音檔或月光共學影片，按下 `CUT` 切換到 PPT、影片或 `amrtf` 大慈恩手抄稿時，我希望網頁聲音在毫秒級自動暫停且視窗隱藏；稍後切回同一張廣論卡片時，能從剛才暫停的位置繼續播放。
6. **大螢幕遠距字體縮放**：作為導播，當大螢幕顯示 `lamrim.xyz` 或 `/edition-player` 手抄稿字體偏小時，我希望能直接點擊 `100% / 125% / 150% / 175%` 縮放按鈕，即時放大第二螢幕網頁顯示比例。
7. **明確刪除已存卡片**：作為導播，當課程結束或某段素材不再需要時，我希望能點擊卡片上的明確 **✖ 刪除鈕**，將該筆持久化廣論／YouTube 卡片從清單與磁碟中徹底移除。

---

## 4. 架構與實作決策 (Implementation Decisions)

嚴格遵循 **介面與邏輯絕對物理解耦鐵律（Physical UI/Logic Decoupling Law）**：所有解析、正規化、狀態轉換均置於 `src/core/` 0-DOM 純邏輯模組，View 層（`public/`）僅為狀態投影。

### 4.1 模組劃分與職責（Deep Modules）

| 模組路徑 | 職責說明 | 公共接口 / 核心函式 |
| :--- | :--- | :--- |
| `src/core/web-cue-parser.mjs` *(新增・0-DOM)* | 智慧解析單筆或批次貼上文字、辨識來源類型、擷取帶號/起訖時間/標題、將 YouTube 連結正規化為純淨 `youtube-nocookie` 嵌入網址。 | `parseWebCueInput(rawText)`、`normalizePlayableUrl(url, { autoplay })`、`classifyWebCueUrl(url)` |
| `src/core/web-cue-store.mjs` *(新增・0-DOM)* | 持久化管理 `assets/web-cues/cues.json`，提供原子寫入、讀取、新增（支援批次）、刪除、防重複 ID。 | `loadCues()`、`addCues(items)`、`deleteCue(id)`、`clearAllCues()` |
| `src/core/web-stage-controller.mjs` *(新增・0-DOM)* | 管理獨立無邊框 Chrome 放映視窗生命週期與 CDP 連線（獨立 `--user-data-dir` 與專用 CDP Port，絕不干擾使用者日常 Chrome）。執行導航、媒體播放/暫停/快轉±5s、頁面縮放、Win32 視窗置頂/隱藏。 | `start()`、`loadAndShow(cue, { autoplay, zoom })`、`hideAndPause()`、`togglePlayPause()`、`seekRelative(deltaSec)`、`setZoom(scale)`、`getStatus()`、`stop()` |
| `src/core/deck-state-machine.mjs` *(修改・0-DOM)* | 新增 `webCuePool`、`webStage` 狀態與 `outputMode = 'web'`；支援 `LOAD_WEB_PVW`、`PLAY_WEB_PGM`、`SET_WEB_AUTOPLAY`、`SET_WEB_ZOOM`、`SYNC_WEB_STAGE_STATE`；與 `amrtf` 等既有模式完全互斥。 | 既有 `dispatch(action, payload)`、`setPools(...)`、`getState()` |
| `server.mjs` *(修改)* | 掛載 `WebCueStore` 與 `WebStageController`；新增 REST API；於 `executeAction()` 串接雙向 Audio Interlock（切離 `web` 立即呼叫 `webStageController.hideAndPause()`；切入 `web` 自動隱藏 PPT/`amrtf`/影片層）。 | REST API + WebSocket `STATE_UPDATE` 廣播 |
| `public/index.html` & `public/app.js` *(修改)* | 工作塢新增 `🔍 廣論查播` 分頁（含原站入口／iframe 降級偵測、智慧貼上匯入列、已存卡片管理含 **✖ 刪除鈕**）；PGM/PVW 雙監新增 `web` 類型狀態覆蓋層與播控列（`⏪ -5秒`、`▶ 播放/暫停`、`⏩ +5秒`、自動播放開關、縮放按鈕）。 | 既有的 WebSocket Action 發送與狀態渲染管線 |

### 4.2 狀態管理與資料流

```mermaid
flowchart LR
  U["導播操作：🔍 廣論查播工作塢"] -->|貼上單筆或批次連結| P["web-cue-parser.mjs<br/>解析標題 / 時間 / YouTube 轉純淨 Embed"]
  P --> S["web-cue-store.mjs<br/>持久化至 assets/web-cues/cues.json"]
  S --> SM["DeckStateMachine (0-DOM)<br/>webCuePool + PVW/PGM + outputMode='web'"]
  SM -->|WebSocket STATE_UPDATE| UI["主控台 UI (Run-of-Show / 雙監 / 工作塢)"]
  SM -->|切入 / 切離 / 播控 / 縮放| WSC["WebStageController (CDP)"]
  WSC -->|無邊框置頂 / 隱藏 / 暫停 / 縮放| CH["獨立 Chrome 放映視窗 (DISPLAY2)"]
```

* **互斥與聲音互鎖鐵律**：
  - `prevOutputMode === 'web' && nextState.outputMode !== 'web'` ➔ 立即執行 `webStageController.hideAndPause()`（透過 CDP 暫停所有 `<audio>` / `<video>` 與 YouTube iframe player，並將視窗移出/隱藏）。
  - `prevOutputMode === 'amrtf' && nextState.outputMode === 'web'` ➔ 同步觸發既有 `amrtfBridge.pauseForInterlock()`，保證 `amrtf` 與 `web` 絕不互相疊音或搶佔第二螢幕焦點。
  - **續播判定**：若切回 `web` 時目標 `cue.id` 與目前無邊框視窗已載入的 `activeCueId` 相同，**不重新導航載入頁面**，僅恢復顯示（若自動播放開啟則恢復播放），保留原進度秒數。

### 4.3 資料 Schema 與 REST API 協定

* **`assets/web-cues/cues.json` 單筆 Cue Schema**：
  ```json
  {
    "id": "web-1795423000000-a1b2",
    "title": "師父廣論 12A 12:27 → 12B 4:00 (P20L1-P20L7)",
    "sourceType": "lamrim-audio | edition-player | beilan-reader | youtube | generic-web",
    "originalUrl": "https://lamrim.xyz/player2/...",
    "playableUrl": "https://lamrim.xyz/player2/...",
    "meta": {
      "rangeLabel": "12A 12:27 → 12B 4:00",
      "videoId": null,
      "startSec": null
    },
    "createdAt": 1795423000000
  }
  ```
* **新增 REST API**：
  - `GET /api/web-cues`：取得所有持久化廣論／網頁卡片清單。
  - `POST /api/web-cues/parse`：`{ rawText }` 預覽解析結果（不寫入磁碟）。
  - `POST /api/web-cues`：`{ rawText }` 或 `{ items: [...] }` 解析並持久化寫入，同步更新 `webCuePool` 與廣播狀態。
  - `DELETE /api/web-cues/:id`：明確刪除單筆卡片，若該卡片正在 PVW 則同步清空 PVW，若正在 PGM 則安全退回待機並隱藏無邊框視窗。
  - `POST /api/web-stage/control`：`{ command: 'togglePlay' | 'pause' | 'play' | 'seek', deltaSec?: number }`。
  - `POST /api/web-stage/settings`：`{ autoPlayOnCut?: boolean, zoom?: number }`。
  - `POST /api/web-stage/open-helper`：若原站因 `X-Frame-Options` / CSP 限制無法 iframe 內嵌時，以主螢幕獨立工具小視窗開啟 `https://lamrim-study-helper.pages.dev/`（不佔用第二螢幕）。

### 4.4 邊界條件與例外防護

* **iframe 內嵌防呆**：實作階段先實測 `lamrim-study-helper.pages.dev` 是否允許 iframe；若允許則直接內嵌於工作塢並附「外開視窗」按鈕；若受安全標頭阻擋，工作塢自動顯示「一鍵彈出查詢小窗」＋「智慧貼上匯入區」，確保流程零中斷。
* **獨立 Chrome 設定檔隔離**：`WebStageController` 啟動 Chrome 時強制指定獨立 `--user-data-dir`（如 `assets/.web-stage-profile`）與獨立 `--remote-debugging-port`（自動避開常用埠衝突），絕不影響使用者主瀏覽器，也不會被既有 Chrome 進程吃掉參數。
* **CDP 斷線自癒與網路容錯**：若第二螢幕無邊框視窗意外被手動關閉，下次 `PLAY_WEB_PGM` 時自動重新拉起視窗並重連 CDP；若目標網址無效或無網路，回傳明確錯誤提示至主控台，不導致 `server.mjs` 崩潰。
* **YouTube 自動播放政策**：於獨立 Chrome 放映視窗啟動參數加入 `--autoplay-policy=no-user-gesture-required`，確保導播開啟「CUT 自動播放」時，無需人工到第二螢幕點滑鼠即可穩定發聲。

---

## 5. 測試策略與驗證接縫 (Testing Strategy)

嚴格遵守 **唯一合法裁判鐵律（`npm test` Exit Code === 0）** 與 **Live Reality E2E 真機閉環**，測試將建立於以下公共接縫：

1. **無頭單元測試接縫（`test/web-cue.test.mjs` — 0-DOM）**：
   - `parseWebCueInput()`：驗證單筆 `lamrim.xyz`、`/edition-player`、`/beilan-reader`、YouTube（`watch?v=&t=`、`youtu.be/?t=`、`t=5m43s` 轉 `343` 秒）與多行批次課表文字的精準解析與純淨 Embed URL 轉換。
   - `WebCueStore`：驗證新增、持久化重讀、明確 `deleteCue(id)` 徹底移除與重複輸入防呆。
   - `DeckStateMachine`：驗證 `LOAD_WEB_PVW` ➔ `CUT_SWAP` ➔ `outputMode === 'web'`、與 `amrtf` / `ppt` / `video` 切換時的互斥行為、以及刪除正在 PVW/PGM 卡片的安全退回。
2. **伺服器 API 與互鎖整合測試接縫（`test/web-stage-integration.test.mjs`）**：
   - 啟動 `createPptStageServer({ port: 0, mockPpt: true })`，驗證 `POST /api/web-cues`、`DELETE /api/web-cues/:id`、切離 `web` 時 `hideAndPause()` 被準確呼叫、切回同一 `cue.id` 時不重載續播、`autoPlayOnCut` 與 `zoom` 設定廣播。
3. **Live Reality E2E 真機閉環驗收**：
   - 實機啟動伺服器與無邊框 Chrome 放映視窗，驗證第二螢幕 Win32 HWND 非 0、實際載入 `lamrim-study-helper` 範圍連結與月光共學純淨 YouTube、實測 `zoom` 縮放、切離 `CUT` 後靜音隱藏、主控台零水平溢位，並留存真實像素快照檢視。

---

## 6. 不在範圍內 (Out of Scope — Phase 1)

為保持第一期穩定交付與零維護風險，以下項目**明確排除**於本次實作：
* **做法 2 原生自建查詢引擎**：不自建爬蟲或複製原網站之 13 庫離線索引（保留至 Phase 2 視實戰需求評估）。
* **取代 `amrtf` 大慈恩手抄稿**：`amrtf-desk` 橋接架構原封不動保留，僅新增與 `web` 模式的互斥與互鎖。
* **使用者帳號系統／雲端同步／個人筆記劃記**。
* **完全斷網離線包**：本次定位為穩定有網路環境。

---

## 7. 後續指引 (Next Steps)

規格書已編譯完成並存檔至 `docs/specs/lamrim-web-stage.md`。長官審閱無誤後：
- 若需拆解為可逐項追蹤執行的垂直切片工單，請指示 **`/to-tickets`**（或直接說「拆工單」）。
- 若確認規格可直接進入開發，請明確指示 **`請開始製作`**，我將依 TDD 與四重硬鎖規範啟動實作與驗證！
