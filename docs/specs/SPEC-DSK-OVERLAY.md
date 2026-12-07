# 專案技術規格計畫書：StageDeck 頂層疊加素材系統 (DSK Overlay Layer · SPEC-DSK-OVERLAY)

- **文件狀態**：✅ 已實作交付並通過 Live Reality E2E 全綠驗證（2026-12-04）
- **所屬專案**：`projects/ppt-stage-deck`（StageDeck 雙軌導播控場台）
- **定稿日期**：2026-12-03
- **核心原則**：0-DOM 邏輯與介面物理解耦（Physical UI/Logic Decoupling）、WYSIWYG 雙監視器自由拖放、Windows 原生全穿透置頂渲染、Live Reality E2E 真機閉環。

---

## 1. 問題陳述 (Problem Statement)

目前 [`ppt-stage-deck`](file:///d:/AI-made/projects/ppt-stage-deck/PROJECT_BLUEPRINT.md) 的所有視覺訊號源（原生 PowerPoint COM `SlideShowWindow`、MP4 影片、圖卡、文字速投、大慈恩手抄稿、廣論無邊框網頁舞台、`📢 臨時字卡`）皆屬於「底層主畫面（Base Layer）」，切換訊號時會取代當前第二螢幕正在播放的內容。

在現場課程、法會與研討控場實務中，導播需要在**完全不中斷底層簡報翻頁或影片播放**的前提下，於投影畫面上方疊加 **🕒 現在時間**、**⏳ 倒數時間** 與 **🏷️ 上字卡**，並解決以下四大痛點：

1. **跨視窗全穿透疊加**：即使投影螢幕（含虛擬副螢幕）正在全螢幕播放 Windows 原生 PowerPoint `SlideShowWindow` 或 Chrome CDP 網頁舞台，疊加層必須穩居最頂層，且滑鼠點擊 100% 穿透到底層 PPT 超連結／動作按鈕，絕不搶走鍵盤與滑鼠焦點。
2. **摒棄死板 9 宮格，改為雙監視器自由互動畫布**：導播在 `PVW 預監` 與 `PGM 現場` 監視窗內可直接拖曳疊加元件位置、拉角或轉滾輪即時無段縮放大小（WYSIWYG 所見即所得），在 PGM 拖曳時投影機大螢幕同步即時移動，快速避開簡報既有標題與文字。
3. **兼顧互斥替換與常駐並存**：同時滿足「時間／倒數／主字卡三軌並存、同軌新字卡自動換舊字卡」與「特定角標勾選獨立常駐、與主字卡多張疊加」兩種現場需求。
4. **無縫融入素材池與快捷工作流**：調整好的位置座標、縮放比例、配色與行為旗標可一併存入「🗂️ 永久素材池」，並排入左側「📋 播放序列」與綁定左下「⚡ 6 宮格快捷盤（`Ctrl+1~6` / `Alt+1~6`）」，實現一鍵 Toggle 開關。

---

## 2. 解決方案與長官拍板決策總覽 (Solution Overview & Approved Decisions)

本系統於導播台架構導入獨立於底層主畫面的 **DSK（Downstream Keyer，下游鍵／頂層疊加圖層）**：點擊或觸發任何疊加素材僅開關上層圖層，**絕不影響或洗掉底層 PPT、影片、大慈恩手抄稿或廣論網頁舞台**。

### 長官拍板五大核心決策

| 決策編號 | 項目 | 拍板規格與行為定義 |
| :--- | :--- | :--- |
| **決策 1** | **三軌互斥 ＋ 獨立常駐角標雙模並存** | • 預設分為三條獨立並存軌道：`clock`（🕒 現在時間）、`countdown`（⏳ 倒數時間）、`card`（🏷️ 主字卡），三者可同時疊在畫面上。<br>• 觸發一般字卡時，自動無縫替換 `card` 軌上的舊字卡（導播免先關舊卡）。<br>• 字卡編輯區提供 **`☐ 獨立常駐角標（不互斥）`**（`pinnedIndependent: boolean`）：勾選後，該字卡擁有獨立圖層鍵 `pin_<overlayId>`，可與主字卡、現在時間、倒數計時多張並存（如左上常駐「場次名稱」＋下方隨時切換「講者名條」），再按一次該素材或頂欄 `✕` 才獨立撤下。 |
| **決策 2** | **跨視窗全穿透置頂渲染** | • 採用 Windows 內建 PowerShell + WPF 透明置頂視窗（`scripts/overlay-stage-worker.ps1`），配置 `AllowsTransparency=True`、`Background=Transparent`、`Topmost=True`。<br>• 透過 Win32 API 掛載 `WS_EX_LAYERED \| WS_EX_TRANSPARENT \| WS_EX_NOACTIVATE \| WS_EX_TOOLWINDOW` 與 Per-Monitor DPI V2 (`-4`)。<br>• 精準貼合目標投影螢幕（含 [`virtual-display-manager.mjs`](file:///d:/AI-made/projects/ppt-stage-deck/src/core/virtual-display-manager.mjs) 虛擬副螢幕動態熱遷移），壓過原生 PowerPoint 全螢幕放映；滑鼠點擊 100% 穿透不搶焦點，且不設 `WDA_EXCLUDEFROMCAPTURE` 確保 Zoom 分享螢幕與實體投影機 100% 清晰捕捉。 |
| **決策 3** | **`☐ 隨 CUT 自動撤下` 可選機制** | • 所有疊加類型皆具備 `☐ 隨 CUT 自動撤下`（`autoClearOnCut: boolean`，預設 `false`）。<br>• **未勾選**：按中央 `⇄ CUT 切換` 換下頁 PPT 或下支影片時，場上疊加層穩穩常駐不動。<br>• **有勾選**：按 `CUT` 切換底層節目瞬間，該疊加項自動淡出撤下。<br>• 若 `PVW` 內已擺好預備疊加層，按下 `CUT`（或中柱 `✨ DSK 疊上`）時，將 PVW 疊加層同步推上 PGM。 |
| **決策 4** | **倒數雙模式與歸零複合行為（靜態零閃爍）** | • **模式 A（固定時長）**：如 `10:00`、`05:00`，現場可即時 `+1m` / `-1m` / `+10s` / `⏸ 暫停` / `↺ 重置`。<br>• **模式 B（目標時刻）**：如「倒數至 `19:30`」，依系統絕對時間戳即時計算剩餘秒數，永不累積誤差。<br>• **歸零行為（可單選或複合併用）**：<br>  1. **歸零替換文字**（`zeroText`，選填，例如 `即將開始`、`時間到`；留空則靜止顯示 `00:00`）。<br>  2. **`☐ 歸零 3 秒後自動撤下`**（`autoHideOnZero`）：單獨勾選時顯示 `00:00` 滿 3 秒後淡出撤下；若同時填寫「歸零替換文字」並勾選此項，歸零瞬間先切換顯示替換文字，停留滿 3 秒後自動淡出撤下。<br>• 全程靜態呈現，嚴禁呼吸閃爍（符合抗疲勞鐵律）。 |
| **決策 5** | **暫不做跑馬燈** | • 字卡專注於高質感靜態排版與平滑淡入淡出（約 `180ms`），本階段不實作橫向捲動跑馬燈。 |

---

## 3. UI 四大連動位置與自由畫布互動設計 (UI Layout & WYSIWYG Interaction)

### 總覽佈局示意圖（對齊現有 StageDeck 介面）

```text
┌───────────────────────────────────────────────────────────────────────────────────┐
│ StageDeck 導播控場台   [螢幕2 投影中]                     [視窗置頂] [錄音] [重啟] │
├──────────────────┬────────────────────────────────────────────────────────────────┤
│ 📋 播放序列   +  │  🟢 PVW 預監 [🕒19:25 ✕]       ⇄     🔴 PGM 現場 [⏳04:32 ✕][全撤]│ ◀ 位置 B：監視器頂欄「救命快撤膠囊」
│  01 PPT 廣論消文 │  ┌──────────────────────┐    ┌───┐   ┌──────────────────────┐  │   切到任何分頁都看得見，0.1 秒秒關
│  02 YT  福智讚頌 │  │               ┌────┐ │    │CUT│   │               ┌────┐ │  │
│  03 ✨ 課前倒數5m│  │               │1925│●◀縮放│切換│   │               │0432│ │  │ ◀ 位置 C：雙監視器自由拖曳＋縮放＋磁吸
│ ◀ 位置 D：序列   │  │   ┌──────────────┐   │    └───┘   │   ┌──────────────┐   │  │   PVW 永遠可拖；PGM 依分頁/互動鎖同步
│   與 6 宮格整合  │  │   │ ✥ 講者字卡   │●  │   [✨DSK]  │   │ ✥ 講者字卡   │   │  │
│                  │  │   └──────────────┘   │   ▲ 疊上   │   └──────────────┘   │  │
│ ⚡ 快捷盤 1~6    │  └──────────────────────┘            └──────────────────────┘  │
│ ┌────┬────┬────┐ ├────────────────────────────────────────────────────────────────┤
│ │4🕒 │5⏳ │6🏷️│ │ [素材池] [影音] [PPT] [手抄稿] [文字速投] [廣論] [✨ 疊加素材]  │ ◀ 位置 A：新增「✨ 疊加素材」分頁
│ ├────┼────┼────┤ │ ┌──────────────────────────────┬─────────────────────────────┐ │
│ │1📌 │2   │3   │ │ │ [🕒現在時間][⏳倒數][🏷️字卡] │ ⚡ 場上即時控制台 (Live)    │ │
│ └────┴────┴────┘ │ │ 內容/目標時刻/歸零字+3秒自動撤│ • ⏳ 04:32 [+1m][-1m][⏸][↺]│ │
│  一鍵 Toggle 開關│ │ 4款底板｜☐隨CUT撤｜☐獨立角標  │ • 🏷️ 主講字卡 [即時改字][✕]│ │
│                  │ │ [🟢送PVW][🔴疊上PGM][⭐存池] │ • 🟢 PVW 待命層 [推上][清空] │ │
└──────────────────┴─┴──────────────────────────────┴─────────────────────────────┴─┘
```

### 📍 位置 A：工作塢新增 `✨ 疊加素材` 分頁（`dockPaneOverlay`，左右雙欄）
* **左欄（編輯與發射台）**：
  * 頂部三模式切換：`[🕒 現在時間]`、`[⏳ 倒數時間]`、`[🏷️ 上字卡]`。
  * **模式專屬欄位**：
    * `現在時間`：顯示格式（`HH:mm` / `HH:mm:ss`）、是否顯示星期/日期附標。
    * `倒數時間`：切換「固定時長（分/秒）」或「目標時刻（`HH:mm`）」、選填「歸零替換文字」、勾選 **`☐ 歸零 3 秒後自動撤下`**。
    * `上字卡`：主標題、副標題（選填）、對齊方式（左／中／右）。
  * **外觀與行為控制列**：
    * **4 款 Warm Bauhaus 對齊底板**：`深色毛玻璃`（預設）、`溫潤暖白卡`、`莊嚴黑金框`、`純字無底框（立體陰影）`。
    * **行為勾選**：`☐ 隨 CUT 自動撤下`、字卡專屬 `☐ 獨立常駐角標（不互斥）`、快捷動作 `[⌖ 置中復位]`。
  * **底部按鈕列**：`🟢 送預監 (PVW)`、`🔴 疊上現場 (PGM)`、`⭐ 存入素材池`（若正在編輯已存池的疊加素材，同步顯示 `💾 更新回素材池` 連同新位置與大小覆寫保存）。
* **右欄（場上即時控制台 Active DSK Live Deck）**：
  * 即時列出目前掛在 `PGM 現場` 與 `PVW 預監` 的所有活躍疊加層。
  * 倒數中無須關掉重設，可直接點擊 **`+1m`**、**`-1m`**、**`+10s`**、**`⏸ 暫停 / ▶ 繼續`**、**`↺ 重置`**。
  * 字卡可直接點擊 `[帶入編輯熱改字]`，修改後 60fps 即時更新大螢幕文字。

### 📍 位置 B：`PGM 現場` 與 `PVW 預監` 頂欄「救命快撤膠囊」＋ 中柱 `✨ DSK 疊上`
* 於 [`public/index.html`](file:///d:/AI-made/projects/ppt-stage-deck/public/index.html) 的 `#pvwCard .slot-header-pvw` 與 `#pgmCard .slot-header-pgm` 加入常駐狀態膠囊區：
  * 一旦場上有疊加層（ON AIR），右側即時出現如 **`[⏳ 04:32 ✕]`**、**`[🏷️ 講者字卡 ✕]`** 與一鍵 **`[全撤]`**，導播停留在 `📑 PPT 快選改字` 或 `📖 大慈恩手抄稿` 時也能 0.1 秒秒撤。
* 於中央 `.cut-column`（`#btnCutSwap` 下方）配置緊湊型 **`✨ DSK 疊上`** 按鈕：將 PVW 已擺好位置的疊加層單獨推上 PGM，不切換底層簡報／影片。

### 📍 位置 C：PVW ＆ PGM 雙監視器內「自由無段拖曳 ＋ 縮放 ＋ 智慧磁吸畫布」
* **真實內容等比對齊**：於 `#pvwStageBox` 與 `#pgmStageBox` 內掛載透明互動層 `.dsk-monitor-canvas`，其邊界動態貼合 [`computeContainedContentNormalizedPoint`](file:///d:/AI-made/projects/ppt-stage-deck/src/core/monitor-mouse-logic.mjs#L68-L139) 扣除黑邊（Letterbox / Pillarbox）後的實際畫面區域 `renderRect`，確保 `4:3` 簡報與 `16:9` 投影座標 100% 吻合。
* **自由無段拖曳 `(xNorm, yNorm)`**：滑鼠移至疊加框上出現 `✥` 移動游標與細邊框，按住直接拖到畫面任何位置（邊界限制 `[0.02, 0.98]` 防拖出螢幕外）。
* **雙手勢無段縮放 (`scale`)**：
  1. 拖拉選取框右下角控制圓點，無段縮放 `0.50 ~ 2.50`（50% ~ 250%）。
  2. 滑鼠懸停於疊加元件上直接**轉動滾輪**，微調大小（每次 `±0.05`）。
* **智慧磁吸輔助線（Smart Snap）**：拖曳接近**水平中線 `x = 0.5`**、**垂直中線 `y = 0.5`** 或**四周 `4%` 廣播安全邊界**（`0.04` / `0.96`）半徑 `0.015` 內時，畫布顯示極細虛線並輕微吸附；繼續拖拉即平滑脫離，按住 `Alt` 鍵可暫時停用磁吸。
* **防誤觸與 `🔒 互動鎖` 協同保護**：
  * **`PVW 預監`**：永遠開放直接拖曳與縮放疊加元件。
  * **`PGM 現場`**：當「目前作用中工作塢分頁為 `overlay`」**或**「`#btnPgmMouseLock` 處於 `🔓 互動開`（`pgmInteractive === true`）」時，允許在 PGM 直接抓動位置與縮放，並透過 WebSocket 節流（`~16ms` / 60fps）即時推流至第二螢幕投影層！
  * **事件優先攔截保護**：無論在 PVW 或 PGM，只要滑鼠點擊或滾輪命中 `.dsk-overlay-item`，立即優先攔截處理疊加互動，**物理阻斷穿透到底層 PPT／手抄稿／網頁**，徹底防止調整字卡位置時誤觸翻頁。當切回其他分頁且 PGM 上鎖時，鎖定場上字卡位置防誤碰。

### 📍 位置 D：`🗂️ 素材池`、`📋 播放序列` 與 `⚡ 6 宮格快捷盤 (Ctrl+1~6)` 整合
* **`🗂️ 素材池`**：頂部篩選列（`#libraryCategoryBar`）新增 **`✨ 疊加`**（`data-lib-cat="overlay"`）。卡片展示類型徽章（`🕒` / `⏳` / `🏷️`）、座標摘要與配色預覽；點擊編輯可直接帶入 `✨ 疊加素材` 分頁調整後覆寫存回。
* **`⚡ 6 宮格快捷盤 (F1~F6 / Ctrl+1~6 / Alt+1~6)`**：綁定 `overlay` 素材時，依上方 `[送 PVW | 直上 PGM]` 模式執行 **Toggle 雙向開關**——若該疊加素材已在目標槽位顯示中，再按一次同一格快捷鍵立即撤下！方塊邊框即時顯示 🟢 PVW 或 🔴 PGM Tally 燈號。
* **`📋 播放序列`**：可將疊加素材加入當日流程隊列，旁標註專屬 `✨ 疊加` 徽章；點選送預覽或播出僅疊加上層，絕不中斷底層播放中的簡報或影音。

---

## 4. 使用者故事與驗收情境 (User Stories & Scenarios)

1. **課前倒數暖場與自動收尾**：作為導播，我希望能設定「倒數至 `19:30`」，填寫歸零替換文字「課程即將開始」並勾選「歸零 3 秒後自動撤下」，在投影機播暖場圖或讚頌 MV 時自動倒數，時間一到顯示替換文字滿 3 秒後自動乾淨退場。
2. **播原生 PPT 時自由調字卡避開文字**：作為導播，當投影機正在播 Windows 原生 PowerPoint 全螢幕簡報時，我希望能先在 PVW 預監把講者字卡拖到空白處並用滾輪調好大小，再疊上 PGM；若講者換頁後發現字卡剛好遮到重點，我能在 PGM 直接拖走字卡，大螢幕即時跟著移動且不誤觸 PPT 翻頁。
3. **常駐角標與主字卡雙軌並存**：作為導播，我希望能將「活動場次角標」勾選 `☐ 獨立常駐角標` 掛在左上角，同時右下角掛著「現在時間」，下方「主字卡軌」隨時切換不同講者名條（自動換掉舊名條而不影響左上角標與時間）。
4. **跨節目常駐與單頁隨 CUT 自動撤下**：作為導播，我希望能將「課前倒數」保留跨頁常駐，而「本頁重點補充字卡」勾選 `☐ 隨 CUT 自動撤下`，按下 `CUT 切換` 換下一個節目時該補充字卡自動退場。
5. **永久素材池與 6 宮格秒切 Toggle**：作為導播，我希望能把調好座標 `(xNorm, yNorm)` 與 `scale` 的「現在時間」和「休息 10 分鐘倒數」存進永久素材池並綁定到 `Ctrl+1`、`Ctrl+2`，重開機後位置依然精準無誤，按一下開、再按一下關。

---

## 5. 架構與深模組實作決策 (Implementation Decisions & Deep Modules)

### 5.1 資料結構 Schema（`OverlayItemSchema`）

```json
{
  "id": "ovl_1796251800000_a1b2",
  "kind": "clock | countdown | card",
  "title": "素材顯示名稱",
  "slotKey": "clock | countdown | card | pin_ovl_xxx",
  "pinnedIndependent": false,
  "autoClearOnCut": false,
  "xNorm": 0.5,
  "yNorm": 0.86,
  "scale": 1.0,
  "theme": "dark-glass | warm-light | gold-classic | text-shadow",
  "visible": true,
  "clockConfig": {
    "format": "HH:mm | HH:mm:ss",
    "showWeekday": false
  },
  "countdownConfig": {
    "mode": "duration | targetTime",
    "durationSec": 600,
    "targetTimeHHmm": "19:30",
    "endsAtMs": 0,
    "paused": false,
    "remainingMsWhenPaused": 0,
    "zeroText": "即將開始",
    "autoHideOnZero": true,
    "zeroReachedAtMs": null
  },
  "cardConfig": {
    "heading": "主講：○○法師",
    "subheading": "菩提道次第廣論",
    "align": "center | left | right"
  }
}
```

### 5.2 深模組劃分與職責（嚴守 0-DOM 解耦鐵律）

| 模組路徑 | 類型 | 核心職責與公共接口 |
| :--- | :--- | :--- |
| `src/core/overlay-logic.mjs` | **新增 (0-DOM)** | 疊加資料正規化（`normalizeOverlayItem`）、軌道插槽決策（`upsertOverlayToCollection`：`clock`/`countdown`/`card` 互斥覆寫與 `pinnedIndependent` 獨立並存）、`CUT` 合併與撤除（`applyCutToOverlays`）、智慧磁吸與邊界夾緊（`computeSnappedOverlayPosition`）、絕對時間戳倒數狀態與歸零 3 秒自動撤下純計算（`evaluateCountdownSnapshot`）、4 款主題色票表（`OVERLAY_THEMES`）。 |
| [`src/core/deck-state-machine.mjs`](file:///d:/AI-made/projects/ppt-stage-deck/src/core/deck-state-machine.mjs) | **擴充 (0-DOM)** | 於 `state` 新增 `pvwOverlays: []` 與 `pgmOverlays: []`；新增 `OVERLAY_LOAD_PVW`、`OVERLAY_PUSH_PGM`、`OVERLAY_SHOW_PGM`、`OVERLAY_REMOVE`、`OVERLAY_CLEAR_ALL`、`OVERLAY_UPDATE_TRANSFORM`、`OVERLAY_COUNTDOWN_CTL`、`OVERLAY_TICK_PRUNE`；於 `CUT_SWAP` 呼叫 `applyCutToOverlays` 處理 `autoClearOnCut` 與 `PVW -> PGM` 推進，**絕不改動底層 `pgm`/`pvw`/`activeVideo`/`activeMedia`**。 |
| [`src/core/monitor-mouse-logic.mjs`](file:///d:/AI-made/projects/ppt-stage-deck/src/core/monitor-mouse-logic.mjs) | **擴充 (0-DOM)** | 新增 `canEditMonitorOverlay({ state, slot, activeDockTab })` 與命中優先權規則，確保命中疊加元件時優先回傳攔截決策，禁止穿透觸發底層 PPT／手抄稿／網頁點擊或捲動。 |
| [`src/core/dock-tabs-logic.mjs`](file:///d:/AI-made/projects/ppt-stage-deck/src/core/dock-tabs-logic.mjs) | **擴充 (0-DOM)** | 於 `DOCK_TAB_CATALOG` 新增 `{ id: 'overlay', label: '✨ 疊加素材', defaultVisible: false }`。 |
| [`src/core/library-pool-store.mjs`](file:///d:/AI-made/projects/ppt-stage-deck/src/core/library-pool-store.mjs) & [`src/core/shotbox-pool-logic.mjs`](file:///d:/AI-made/projects/ppt-stage-deck/src/core/shotbox-pool-logic.mjs) | **擴充 (0-DOM)** | `LibraryPoolStore` 支援於 `cues/ovl_*.json` 讀寫 `type: 'overlay'` 素材並保留座標／縮放更新（`saveOverlayCue`）；`LIBRARY_CATEGORIES` 新增 `{ id: 'overlay', label: '✨ 疊加' }`；`resolveShotboxPadAction` 與 `computeShotboxPadStatus` 支援 `OVERLAY_TOGGLE` 與 `pgm`/`pvw` Tally 燈號計算。 |
| `src/core/overlay-stage-engine.mjs` + `scripts/overlay-stage-worker.ps1` | **新增 (Win32)** | Node.js ⇄ PowerShell WPF 常駐 JSON-Line 通訊橋接器（對齊 [`ppt-com-engine.mjs`](file:///d:/AI-made/projects/ppt-stage-deck/src/core/ppt-com-engine.mjs) 與 [`ppt-com-worker.ps1`](file:///d:/AI-made/projects/ppt-stage-deck/scripts/ppt-com-worker.ps1) 模式）：處理 `SYNC_OVERLAYS`、`SET_BOUNDS`（跟隨實體/虛擬副螢幕熱遷移）、`PING` 健康檢查與單例清理。 |
| [`server.mjs`](file:///d:/AI-made/projects/ppt-stage-deck/server.mjs) | **擴充** | 新增 `/api/overlay/*`（推送、變形、倒數微調、撤下、查詢狀態）與 `/api/library/overlay`（儲存／覆寫疊加素材），並以 `250ms` 週期檢查 `OVERLAY_TICK_PRUNE` 處理倒數歸零 3 秒自動退場並廣播 WebSocket。 |
| [`public/index.html`](file:///d:/AI-made/projects/ppt-stage-deck/public/index.html), [`public/app.js`](file:///d:/AI-made/projects/ppt-stage-deck/public/app.js), `public/styles.css` | **擴充 (UI)** | 實作工作塢 `✨ 疊加素材` 分頁、PVW/PGM 頂欄快撤膠囊、中柱 `✨ DSK 疊上` 鍵、`.dsk-monitor-canvas` 自由拖曳／拉角／滾輪／磁吸線互動與 `16ms` 節流即時同步。 |

### 5.3 已知邊界條件與踩坑防護 (Pitfalls & Edge Cases)

1. **PowerPoint 全螢幕 `SlideShowWindow` 搶 Topmost**：PowerPoint 換頁或起播時可能將自身推至最上層。`overlay-stage-worker.ps1` 須於每次 `SYNC_OVERLAYS` 及背景輕量守護（約 `1.5s`）呼叫 Win32 `SetWindowPos(hwnd, HWND_TOPMOST, ..., SWP_NOACTIVATE | SWP_NOMOVE | SWP_NOSIZE)`，確保永遠覆蓋於 PPT 之上且絕不搶焦點。
2. **多解析度與 DPI 縮放偏移**：WPF 視窗幾何定位須以 Per-Monitor DPI V2 (`-4`) 換算虛擬副螢幕物理 bounds 並轉為 WPF 邏輯像素（DIP），確保座標 `(xNorm, yNorm)` 在 `1080p`、`4K` 與 `125%/150%` 系統縮放比例下精準對齊監視器預覽。
3. **倒數讀秒防漂移與防文字抖動**：嚴禁使用 `seconds--` 累計遞減；一律儲存絕對毫秒時間戳 `endsAtMs`（暫停時轉存 `remainingMsWhenPaused`）。字型強制啟用 `tabular-nums` 等寬數字度量，防止倒數每秒寬度微幅左右跳動。
4. **`dock-tabs-logic.test.mjs` 嚴格斷言相容性**：既有的 [`test/dock-tabs-logic.test.mjs`](file:///d:/AI-made/projects/ppt-stage-deck/test/dock-tabs-logic.test.mjs) 對 `ALL_DOCK_TAB_IDS` 與 `hiddenTabs` 有固定陣列比對，未來新增 `overlay` 分頁時須同步更新該測試清單。
5. **雙監視器自由拖曳與 `60fps` WebSocket 防洪**：拖曳過程中對後端發送 `OVERLAY_UPDATE_TRANSFORM` 須做 `16ms` 節流（`throttle`）且僅於釋放滑鼠時寫入持久化或提示覆寫素材池，前端本地 UI 先行樂觀更新以維持零延遲手感。

---

## 6. 測試策略與驗證接縫 (Testing Strategy & E2E Hard Locks)

1. **0-DOM 純邏輯單元測試接縫（`test/overlay-logic.test.mjs`）**：
   * 驗證三軌並存覆寫規則（`card` 替換舊卡，不影響 `clock` 與 `countdown`）與 `pinnedIndependent: true` 獨立角標無限並存規則。
   * 驗證 `applyCutToOverlays`：`autoClearOnCut: true` 隨 CUT 撤下、`false` 跨 CUT 保留，以及 PVW 推進至 PGM。
   * 驗證 `evaluateCountdownSnapshot`：固定時長、目標時刻 `HH:mm`、暫停/加減秒、歸零顯示 `zeroText` 並於滿 `3000ms` 後觸發自動撤下旗標。
   * 驗證 `computeSnappedOverlayPosition`：磁吸中線／安全邊界、`Alt` 停用磁吸、邊界夾緊與 `scale` `[0.5, 2.5]` 限幅。
2. **既有靜態防禦與素材池測試接縫**：
   * [`test/ui-logic-decoupling.test.mjs`](file:///d:/AI-made/projects/ppt-stage-deck/test/ui-logic-decoupling.test.mjs) 確認 `overlay-logic.mjs` 0 DOM 引用。
   * [`test/library-shotbox.test.mjs`](file:///d:/AI-made/projects/ppt-stage-deck/test/library-shotbox.test.mjs) 驗證 `overlay` 素材持久化、`saveOverlayCue` 座標覆寫與 6 宮格 Toggle 邏輯。
3. **Live Reality E2E 四重硬鎖與反形式主義五鐵律（[`test/e2e-live-reality.test.mjs`](file:///d:/AI-made/projects/ppt-stage-deck/test/e2e-live-reality.test.mjs)）**：
   * **Win32 穿透與 Topmost 驗證**：啟動 `overlay-stage-worker.ps1`，以 Win32 API 驗證 `MainWindowHandle !== 0`、Per-Monitor DPI V2、且 `GetWindowLong(GWL_EXSTYLE)` 包含 `WS_EX_LAYERED | WS_EX_TRANSPARENT | WS_EX_NOACTIVATE`。
   * **CDP 真實拖曳與滾輪縮放驗證**：於瀏覽器模擬真實滑鼠在 `PVW` 與解鎖 `PGM` 畫布拖曳字卡並轉動滾輪，驗證 DOM 座標/縮放樣式差分 $\Delta \neq 0$、頂欄快撤膠囊即時出現與點擊 `[全撤]` 歸零、且底層 PPT 頁碼未受誤觸跳頁。
   * **實體疊合截圖存證**：與原生 PowerPoint 全螢幕放映疊合後擷取實體畫面存檔並 `read_file` 親眼檢視確認清晰無遮擋，最終執行 `npm test` 取得 Exit Code `0`。

---

## 7. 不在範圍內 (Out of Scope)

* 橫向或縱向跑馬燈捲動字幕（本次明確不製作）。
* 視訊 Chroma Key 綠幕去背或攝影機 HDMI 擷取卡影像輸入。
* 遠端多機網路同步 NDI 串流輸出（維持本機第二螢幕／虛擬副螢幕 WPF 疊加與雙監視器同步）。

---

## 8. 兩天後開工啟動指引 (Next Steps)

本規格書已 100% 收斂並固化所有架構與互動細節。兩天後準備開始實作時，您可選擇：
* 直接指示：**「依 `SPEC-DSK-OVERLAY` 請開始製作」**，即可直接依照本規格書進入 TDD 開發與 Live Reality E2E 驗證；
* 或先執行 `/to-tickets`，將本規格書拆解為垂直切片工單再逐張推進。
