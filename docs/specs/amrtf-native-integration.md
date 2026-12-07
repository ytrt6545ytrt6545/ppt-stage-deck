# 專案技術規格書：大慈恩手抄稿 12 系列原生內建整合 (AMRTF Native Integration)

> **專案**：`ppt-stage-deck`  
> **定位**：徹底內建取代外部獨立進程 `amrtf-desk`（Port 9998），以一致的 60/40 原生導播台 UI 支援大慈恩官網全站 12 大開示系列與多講次流程卡片  
> **狀態**：規格已定稿保存・待後續拆工單或啟動實作

---

## 1. 問題陳述 (Problem Statement)

目前 `ppt-stage-deck` 透過 `AmrtfBridge`（Port 9998 WebSocket 橋接）連結外部獨立程式 `amrtf-desk`，在實際現場運作中存在以下痛點：

1. **雙程式啟動與連線繁瑣**：導播須額外按「🚀 啟動大慈恩」喚起外部服務、等待 Port 9998 連線，且容易與其他本機埠或舊進程衝突。
2. **UI 風格與流程割裂**：原本在工作塢內嵌外部 `amrtf-desk` 頁面，不僅視覺風格與 `ppt-stage-deck` 不一致，且左側 Run-of-Show 僅有單一常駐卡片，無法像 `🔍 廣論查播` 一樣事前排入多個不同講次。
3. **僅支援單一《廣海明月》與 `<audio>` 引擎**：大慈恩官網實際上包含 **12 個主要開示系列**，其中止觀初探（奢摩他、毗缽舍那）等 5 個系列改採 YouTube IFrame API（`window.player`），原 `<audio>` 單引擎完全無法播控。

---

## 2. 解決方案 (Solution Overview)

將原本 `amrtf-desk` 的核心精華（`cdp-bridge.js` ＋ `amrtf-runtime.js` 淨化排版／主題／字級／自動捲動／即時字幕）**徹底內建收編進 `ppt-stage-deck`**，移除對外部 Port 9998 程式的依賴，並升級為四大核心能力：

1. **零外掛雙引擎內建控制器（`AmrtfNativeController`）**：
   - 自動偵測頁面媒體類型：**HTML5 `<audio>` 引擎**（7 系列）與 **YouTube IFrame API `window.player` 引擎**（5 系列），統一提供播放／暫停／進度拖曳／`±5秒`／倍速／即時時間與字幕回傳。
   - 共用經驗證穩定的第二螢幕 **Win32 (Per-Monitor DPI V2) ＋ CDP 原生全螢幕／最小化零殘留** 視窗管理，並與 PPT / 影片 / `webStage`（廣論查播）完全互斥且雙向 Audio Interlock 聲音互鎖。
2. **全站 12 大系列統一支援（含 A/B 卷自動換算）**：
   - 內建完整規則表支援真如老師 8 系列＋日常老和尚 4 系列（自動處理 4 碼／3 碼／2 碼補零、`12A/12B` 流水號換算，以及透過貼網址支援非數字代號之《功德花海》）。
3. **多講次持久化流程卡片**：
   - 持久化儲存於 `assets/amrtf-cues/cues.json`（系統退出不刪除），支援事前排入多張不同系列／不同講次的卡片至左側 Run-of-Show，每張附明確 **🗑️ 刪除鈕**。
4. **原生一致 60/40 緊湊工作塢 UI（純操作導向）**：
   - 精簡不搬外部非操作功能（不搬獨立影片池、Firebase 手機中繼、Companion 橋接、意見回饋、版本更新）。
   - 頂部單行控制列提供：主題（`深 / 護 / 亮`）、字級（`− / ＋`）、捲動模式（`持續 / 置中 / 關`）、語音高亮開關、倍速切換，以及針對 YouTube 系列的 **`🎬 影片框顯示/隱藏`** 切換鈕。
   - 左欄（60%）提供「系列選擇＋講次輸入＋一鍵加入並送預覽」與清爽的**進度條拖曳 ＋ `⏪ -5秒` / `⏩ +5秒`**（不堆疊冗長段落清單）；右欄（40%）呈現已存講次卡片清單。

---

## 3. 使用者故事與驗收情境 (User Stories & Scenarios)

1. **免開外部程式直接就緒**：作為導播，我希望一打開 `ppt-stage-deck` 就能直接使用大慈恩功能，不需另外啟動 Port 9998 程式或等待外部連線。
2. **多系列與多講次課前排程**：作為導播，我希望能選擇《廣海明月》、《奢摩他》、《毗缽舍那》、《師父廣論南普陀版（輸入 `12A`）》等任一系列並輸入講次（或貼上《功德花海》網址），一鍵建立持久化流程卡片並直送右上 PVW 預覽，以便事前排好整堂課的多講流程。
3. **YouTube 系列雙引擎播控與影片框切換**：作為導播，當我播出《奢摩他》或《毗缽舍那》時，我希望進度條、播放／暫停、`±5秒`、倍速與切離聲音互鎖跟《廣海明月》一樣完全有效，且能點擊 **`🎬 影片框`** 開關即時決定第二螢幕要「保留上方影片＋下方手抄稿」還是「隱藏影片框讓大字體手抄稿滿版」。
4. **現場視覺即時微調**：作為導播，我希望能透過工作塢單行工具列即時切換第二螢幕的深色／護眼／亮色主題、放大縮小字體、切換自動捲動模式（持續／置中／關）與語音高亮，且全程不露出網站導覽列與廣告雜訊。
5. **跨模式零疊音與零視窗殘留**：作為導播，當我按 `CUT` 從大慈恩切離至 PPT、影片或 `🔍 廣論查播` 時，我希望大慈恩媒體在毫秒級自動暫停且視窗最小化零殘留；切回同一講次時能從原暫停秒數無縫續播。
6. **明確刪除已存講次**：作為導播，當某講次不再需要時，點擊卡片上的 **🗑️ 刪除鈕** 即可自左側流程與 `cues.json` 徹底移除（若正在 PVW/PGM 則安全退回待機）。

---

## 4. 架構與實作決策 (Implementation Decisions)

嚴格遵循 **介面與邏輯絕對物理解耦鐵律（Physical UI/Logic Decoupling Law）**：所有系列規則、持久化倉庫、狀態機與控制器置於 `src/core/`（0-DOM 純邏輯層）。

### 4.1 大慈恩 12 系列規則對照表（實機驗證定案）

| 系列代碼 (`seriesId`) | 顯示名稱 | URL Prefix (`https://www.amrtf.org/zh-hant/...`) | 編號規則 | 播放器引擎 |
| :--- | :--- | :--- | :--- | :--- |
| `ggl` *(預設)* | 真如老師｜廣海明月 | `clear-moonlight-great-ocean-` | 4 碼補零 (`0573`) | HTML5 `<audio>` |
| `sam` | 真如老師｜止觀初探・奢摩他 | `serenity-insight-introduction-` | 4 碼補零 (`0153`) | YouTube `window.player` |
| `vip` | 真如老師｜止觀初探・毗缽舍那 | `vipasyana-supramundane-insight-` | 4 碼補零 (`0089`) | YouTube `window.player` |
| `death` | 真如老師｜廣論念死無常 | `lamrim-death-impermanence-` | 2 碼補零 (`01`) | HTML5 `<audio>` |
| `sutra` | 真如老師｜佛經故事 | `sutra-stories-` | 3 碼補零 (`001`) | HTML5 `<audio>` |
| `condensed` | 真如老師｜道次第略義淺釋 | `lamrim-condensed-points-` | 2 碼補零 (`01`) | YouTube `window.player` |
| `eight-verses` | 真如老師｜修心八偈淺釋 | `eight-verses-mind-training-` | 2 碼補零 (`01`) | YouTube `window.player` |
| `blossoming` | 真如老師｜功德花海 | `blossoming-merit-` | 非純數字（支援貼網址／代號如 `b000365-1`） | YouTube `window.player` |
| `gl-nanputuo` | 師父｜廣論南普陀版 | `lamrim-transcripts-nanputuo-` | A/B 換算 3 碼（`0→000`, `nA→2n-1`, `nB→2n`） | HTML5 `<audio>` |
| `gl-fengshan` | 師父｜廣論鳳山寺版 | `lamrim-transcripts-fengshan-` | 2 碼補零（`00` 前言起） | HTML5 `<audio>` |
| `nv-1991` | 師父｜南山律備覽 1991 | `nanshan-vinaya-transcripts1991-` | A/B 換算 3 碼（`0→000`, `nA→2n-1`, `nB→2n`） | HTML5 `<audio>` |
| `nv-2000` | 師父｜南山律備覽 2000 | `nanshan-vinaya-transcripts2000-` | 2 碼補零（`00` 前言起） | HTML5 `<audio>` |

### 4.2 模組劃分與職責（Deep Modules）

| 模組路徑 | 職責說明 | 核心公開接口 |
| :--- | :--- | :--- |
| `src/core/amrtf-series-catalog.mjs` *(新增・0-DOM)* | 定義 12 大系列元資料、講次／A/B 卷正規化換算、URL 建構與外部 `amrtf.org` 網址反解析。 | `AMRTF_SERIES_CATALOG`、`buildAmrtfLessonCue({ seriesId, lessonInput, rawUrl })`、`parseAmrtfUrl(url)` |
| `src/core/amrtf-cue-store.mjs` *(新增・0-DOM)* | 管理 `assets/amrtf-cues/cues.json` 原子持久化讀寫、去重與明確刪除。 | `loadCues()`、`addCue(cue)`、`deleteCue(id)` |
| `src/core/amrtf-native-controller.mjs` *(新增・0-DOM)* | 內建第二螢幕無邊框 Chrome ＋ CDP 控制器（參考 `amrtf-desk/src/core/cdp-bridge.js` 與 `amrtf-runtime.js`）；自動等待非同步播放器（`audio` 或 `window.player`）就緒、注入淨化 CSS（含 `showVideoFrame` 影片框顯示/隱藏開關）、雙向輪詢時間與即時字幕、支援切離 `minimized` 零殘留與同講次原位續播。 | `loadAndShow(cue, settings)`、`hideAndPause()`、`sendCommand(cmd, params)`、`updateSettings(patch)`、`stop()` |
| `src/core/deck-state-machine.mjs` *(修改・0-DOM)* | 新增 `amrtfCuePool` 與 `amrtf.showVideoFrame` 狀態；`LOAD_AMRTF_PVW` / `PLAY_AMRTF_PGM` 支援依 `cueId` 指定特定講次卡片；刪除正在 PVW/PGM 的卡片時安全退回待機。 | 既有 `dispatch()`、`setPools({ amrtfCuePool })` |
| `server.mjs` *(修改)* | 移除外部 `AmrtfBridge`（Port 9998）啟動與橋接依賴，改掛載 `AmrtfCueStore` 與 `AmrtfNativeController`；新增 `/api/amrtf-cues*` 與升級 `/api/amrtf/command`、`/api/amrtf/settings`；維持與 `webStage` / PPT / 影片之雙向聲音互鎖。 | REST API + WebSocket `STATE_UPDATE` |
| `public/index.html`、`public/styles.css`、`public/app.js` *(修改)* | 改寫工作塢 `📖 大慈恩手抄稿` 為原生 60/40 緊湊風格（單行工具列含 `🎬 影片框` 開關、左欄建卡＋進度拖曳條、右欄卡片清單含刪除鈕）；左側 Run-of-Show 呈現多張大慈恩講次卡片。 | 既有的 WebSocket 狀態投影與事件綁定 |

### 4.3 持久化資料 Schema 與 REST API

* **`assets/amrtf-cues/cues.json` 單筆 Schema**：
  ```json
  {
    "id": "amrtf-1795485000000-a1b2",
    "type": "amrtf",
    "seriesId": "ggl",
    "seriesLabel": "廣海明月",
    "lessonInput": "0566",
    "title": "廣海明月 · 第 0566 講",
    "url": "https://www.amrtf.org/zh-hant/clear-moonlight-great-ocean-0566/",
    "engineType": "audio",
    "createdAt": 1795485000000
  }
  ```
* **REST API**：
  - `GET /api/amrtf-cues`：讀取所有持久化大慈恩講次卡片。
  - `POST /api/amrtf-cues`：`{ seriesId, lessonInput, rawUrl, sendToPvw }` 建立卡片並可直送 PVW 預覽。
  - `DELETE /api/amrtf-cues/:id`：明確刪除單筆講次卡片（若正在 PGM 播出則立即靜音隱藏並安全退回待機）。
  - `POST /api/amrtf/command`：`{ command: 'toggle_play' | 'play' | 'pause' | 'rewind_5s' | 'forward_5s' | 'seek' | 'set_rate' | 'font_up' | 'font_down', params }`。
  - `POST /api/amrtf/settings`：`{ theme, scrollMode, speechMode, showVideoFrame, playbackRate }`。

### 4.4 邊界條件與例外防護

* **非同步播放器載入等待**：日常老和尚 4 系列頁面之 MediaElement.js 為非同步渲染，注入腳本須輪詢等待 `audio, #main-course-video` 就緒（最多 5 秒）才綁定事件。
* **雙引擎安全降級**：優先檢查 `window.player && typeof window.player.playVideo === 'function'`（YouTube 系列），否則使用 `audio`；`showVideoFrame` 開關僅對 YouTube 系列隱藏/顯示 `#main-course-video` 容器，對純 `<audio>` 系列無副作用。
* **獨立 Chrome Profile 隔離**：使用專屬 `--user-data-dir`（`ppt-stage-deck-amrtf-profile`）與啟動前 `Preferences` 崩潰標記清理（杜絕「要還原分頁嗎？」氣泡），與 `webStage` 及使用者日常 Chrome 完全隔離。

---

## 5. 測試策略與驗證接縫 (Testing Strategy)

1. **0-DOM 單元測試（`test/amrtf-native.test.mjs`）**：
   - `buildAmrtfLessonCue()`：驗證全 12 系列 URL 生成（4 碼／3 碼／2 碼、`12A → 023`、`12B → 024`、`0 → 000`、以及《功德花海》網址反解析）。
   - `AmrtfCueStore`：持久化讀寫、去重、明確刪除。
   - `DeckStateMachine`：多張大慈恩卡片分別送 PVW／CUT 上 PGM、與 `webStage` 互斥、刪除正在 PGM 播出的卡片安全退回。
2. **伺服器整合測試**：
   - 驗證 `POST /api/amrtf-cues`（建卡直送 PVW）、`DELETE /api/amrtf-cues/:id`、`/api/amrtf/command`、`/api/amrtf/settings`（含 `showVideoFrame`）與 `web` ⇄ `amrtf` 雙向聲音互鎖。
3. **靜態防禦硬鎖與真機閉環**：
   - 通過 `[Lock-1A ~ 1E]`（含 `src/core/*.mjs` 0-DOM 審查）。
   - 真機實測 HTML5 `<audio>` 系列（廣海明月）與 YouTube 系列（奢摩他／毗缽舍那）第二螢幕無邊框全螢幕、影片框顯示/隱藏切換、進度條拖曳與 CUT 最小化零殘留。

---

## 6. 不在範圍內 (Out of Scope)

明確精簡不搬移以下原 `amrtf-desk` 外圍功能：
* 獨立影片池（開經偈／迴向偈，留待 `ppt-stage-deck` 未來統一素材池設計）
* Firebase 手機遠端中繼
* Companion 橋接
* 意見回饋視窗與獨立版本更新機制
* 段落時間標記清單 UI（以進度條拖曳 ＋ `±5秒` 維持介面清爽）

---

## 7. 後續指引 (Next Steps)

規格書已編譯並保存至 `docs/specs/amrtf-native-integration.md`。長官上班後回到對話時，可直接指示：
- **`/to-tickets`** 將本規格書拆解為垂直切片工單；或
- **`請開始製作`** 直接按規格啟動 TDD 實作！
