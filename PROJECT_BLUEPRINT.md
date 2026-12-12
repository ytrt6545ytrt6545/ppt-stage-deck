# PPT Stage Deck (現場雙軌 PPT 無縫切換與零雜訊影片池導播控場台) - 專案藍圖

---

## 一、 系統願景與設計哲學 (Vision & Principles)

**PPT Stage Deck** 是專為現場活動、研討與講台控場打造的「雙軌 PPT (PGM/PVW) 無縫切換 ＋ 零雜訊全螢幕影片池導播控場台」：
1. **原生 PowerPoint COM 雙槽位熱待命（支援情況 2 頁內動畫）**：透過背景 PowerShell COM 常駐引擎（`scripts/ppt-com-worker.ps1`）同時開啟並預熱 2 份 `.pptx` 簡報放映視窗（`SlideShowWindow`），鎖定強制投放到「第二螢幕（`DISPLAY2`）」，支援單頁內分段點擊動畫（`View.Next()` / `View.Previous()`）與 0 秒無縫互切（`CUT_SWAP`）。
2. **廣播工業標準雙監視器預覽（左綠 PVW 預監 ⇄ 中 CUT ⇄ 右紅 PGM 現場）**：自動匯出高清投影片與手抄稿預覽幀，左窗靜音預備、中央立體炭黑 CUT 鍵 0 秒無縫互換推上右窗與延伸大螢幕，並由正下方「全寬度單一權威主控運輸列」統一控場。
3. **零雜訊全螢幕影片池與跨場次永久素材池（Media Pool ＆ 6-Pad Shotbox）**：內建當日流程隊列與獨立防刪永久素材池（`assets/media-pool/`，支援圖卡、影片、音訊、PPT、文字速投卡與大慈恩手抄稿講次快照）。於素材池點擊 `[預監]`／`[播出]` 時，主畫面六類素材（PPT、影片、圖片、手抄稿、文字卡、網頁）自動冪等加入左欄今日流程隊列並掛載副本 ID（PPT 獨立複製保護母本不被改字污染、唯讀媒體採硬連結瞬入；DSK 疊加與純音訊維持輕量不入列），且左欄流程、素材池與 6 宮格同步雙向亮燈；搭配左欄下方 **6 宮格實體快捷盤（上列 `Ctrl+4~6` ／ 底列 `Ctrl+1~3` 對齊數字鍵盤方位，觸發不塞流程）**，支援 `[送 PVW | 直上 PGM]` 模式切換與「純音檔點擊純放背景音樂不蓋掉大螢幕畫面、再點即停」鐵律。
4. **Warm Bauhaus 溫潤淺色極簡廣播美學**：採用 `#F4F4F0` 溫潤暖石灰基底、純白圓角卡片（`.card`）、`#18181B` 炭黑立體鍵帽，滅絕糖果雜色，全機唯二機能高彩度僅保留 `🟢 PVW 翡翠綠 (#10B981)` 與 `🔴 PGM 廣播紅 (#E11D48)` Tally 信號。
5. **開源虛擬副螢幕一鍵秒切（Zoom 單機投放專用）**：整合開源 `Virtual-Display-Driver (MttVDD)` 與選項 A 本機白名單互動排程，在無實體第二螢幕與無導播機之單機環境下，於頂部一鍵零彈窗生出／收回 `1920×1080 @ 60Hz` 延伸「螢幕 2」，全自動定位於主螢幕右下角對角線防滑鼠迷路座標，並支援三大舞台視窗動態熱遷移與退場自動回收。
6. **雙監視器 PVW/PGM 無感背景滑鼠穿透與防呆互動鎖（方案 A ＋ 方案 C）**：支援扣除 `4:3` / `16:10` 黑邊之精準座標正規化；PowerPoint 採 A2 防呆精準派（COM 幾何座標命中測試，僅觸發超連結／動作按鈕／頁內觸發器／內嵌媒體／`.pptm` 原生 VBA 巨集 `InvokeMember("Run")`＋PVW 螢幕外 `-20000,-20000` 停泊與每秒無閃爍補幀，並內建無視窗簡報 `View.Exit()` 銷毀自動重開復活與 `SYNC_PPT_RUNTIME` 防競態守衛，點空白處絕不誤翻頁且不吃滾輪）；大慈恩手抄稿與廣論網頁舞台支援雙槽即時預覽幀、中央字卡自動讓位、CDP 點擊與滾輪捲動（手抄稿轉滾輪自動暫停字幕跟隨）；PGM 預設 `🔒 互動鎖` 防誤觸並於 `CUT` 切換後自動跳回上鎖。
7. **頂層疊加素材系統 (DSK Overlay Layer · SPEC-DSK-OVERLAY)**：支援「🕒 現在時間」、「⏳ 倒數時間（固定時長 / 目標時刻＋歸零替換文字＋歸零 3 秒自動撤下）」與「🏷️ 上字卡（三軌互斥並存 ＋ `☐ 獨立常駐角標` 多張並存 ＋ `☐ 隨 CUT 自動撤下`）」，具備 PVW/PGM 雙監視器自由無段拖曳、拉角/滾輪無段縮放、中線/安全邊界智慧磁吸、事件攔截防誤觸底層 PPT、監視器左上角快撤膠囊、工作塢 `✨ 疊加素材` 分頁、永久素材池座標覆寫持久化與 6 宮格一鍵 Toggle，透過雙端共用 0-DOM 幾何與邊界夾持演算法保持監看視窗與大螢幕 100% 像素比例對齊，並以 Windows 原生 WPF + Win32 `WS_EX_LAYERED | WS_EX_TRANSPARENT | WS_EX_NOACTIVATE | HWND_TOPMOST` 透明視窗跨視窗全穿透疊加於原生 PowerPoint 全螢幕與所有舞台之上。
8. **PDF / Word 原生雙軌播放與向量無損局部放大（Approach A：2K 預繪圖 ＋ >150% PDF.js 向量補清）**：支援 `.pdf`、`.docx`、`.doc` 直接拖拉或選檔匯入「今日流程隊列」與「永久素材池」，並於 `📑 文件` 分類及左側流程隊列統一整併為三色標籤（🟧 `PPT` `#ea580c` / 🟥 `PDF` `#dc2626` / 🟦 `WORD` `#2563eb`），空槽統一顯示「尚未載入文件」、支援 6 宮格（`Ctrl+1~6`）與統一翻頁控制（DSK 1 / DSK 2 維持 PPT 專屬）。Word 透過背景靜默 `Word.Application` COM（強制工作階段鎖定本機 `Microsoft Print to PDF` 不改系統預設印表機）轉為 `document.pdf`，再以 Windows 原生 `Windows.Data.Pdf.PdfDocument` 優先轉出前 3 頁 2K 高清 PNG（剩餘頁背景排程），並嚴格攔截加密檔案（HTTP `400 PASSWORD_PROTECTED`）及物理禁用文件內超連結。支援依第 1 頁長寬比智慧預設顯示模式（橫式 `📄 整頁` / 直式 A4 `📖 滿寬分段` 以 `73.5%` 舞台寬搭純黑左右邊並拆為重疊 ~15% 之 `上半頁 (1/2)` ➔ `下半頁 (2/2)`），並支援手動一鍵切為 `🖥️ 滿版` (`fit-full`，`100%` 撐滿左右零黑邊並自動上下分段翻頁，直式 A4 為 `分段 1/3` ~ `3/3`) 與 PVW/PGM 獨立切換；並支援滾輪 Zoom to Cursor（`100% ~ 400%`）、左鍵拖曳構圖（超過 `150%` 自動疊加 `PDF.js` 向量 `<canvas>` 無損補清）、雙擊／`🔍 XXX% ↺` 一鍵歸回 100%、翻頁／切頁自動復位 100%，以及 `CUT_SWAP` 將 PVW 預覽構圖無損同步推上 PGM 與 `/stage`。
9. **單螢幕「做法 A2」置頂子母小舞台防呆機制 ＋ 方案 4 未來無線導播台藍圖**：當單機未接延伸螢幕亦未啟用虛擬副螢幕時，自動將四大舞台視窗（獨立 `/stage`、原生 PowerPoint `SlideShowWindow`、DSK 透明疊加層、大慈恩與廣論網頁舞台）統一收斂為工作區右下角 `16:9` 置頂子母小窗（`560×315` @ 1080p、`SWP_NOACTIVATE` 零搶焦點），徹底杜絕唯一螢幕被全屏蓋死無法操作之痛點；主控台頂欄配備一鍵 `[🗗 隱藏小舞台 / 🗗 顯示小舞台]` 切換鈕（隱藏時將原生 PPT 停泊至螢幕外 `-20000,-20000` 保持動畫與縮圖擷取不中斷），並支援 `Esc` 逃生與外接螢幕熱插拔自動升降級。未來擴充之方案 4「手機／平板無線導播台」已建檔於 [docs/specs/wireless-remote-deck-roadmap.md](file:///d:/AI-made/projects/ppt-stage-deck/docs/specs/wireless-remote-deck-roadmap.md)。

---

## 二、 核心目錄與模組架構 (Architecture)

* [server.mjs](file:///d:/AI-made/projects/ppt-stage-deck/server.mjs)：HTTP / WebSocket 雙向同步伺服器、永久素材池 API、雙監視器滑鼠穿透路由（`/api/monitor/mouse`）、虛擬副螢幕路由與 HTTP 206 影片分段串流中樞（Port 8890）。
* [src/core/deck-state-machine.mjs](file:///d:/AI-made/projects/ppt-stage-deck/src/core/deck-state-machine.mjs)：0-DOM 無頭雙軌 PPT (PGM/PVW)、雙監視器滑鼠互動鎖、永久素材池與 6 宮格狀態機。
* [src/core/monitor-mouse-logic.mjs](file:///d:/AI-made/projects/ppt-stage-deck/src/core/monitor-mouse-logic.mjs)：0-DOM 無頭監視畫布黑邊扣除座標換算、分引擎滑鼠點擊／滾輪分流決策與互動鎖邏輯。
* [src/core/virtual-display-logic.mjs](file:///d:/AI-made/projects/ppt-stage-deck/src/core/virtual-display-logic.mjs) / [src/core/virtual-display-manager.mjs](file:///d:/AI-made/projects/ppt-stage-deck/src/core/virtual-display-manager.mjs)：0-DOM 顯示器拓撲四態分類、右下角對角線防迷路座標計算與選項 A 免彈窗虛擬螢幕控制引擎。
* [scripts/virtual-display-ctl.ps1](file:///d:/AI-made/projects/ppt-stage-deck/scripts/virtual-display-ctl.ps1) / [scripts/setup-virtual-display.ps1](file:///d:/AI-made/projects/ppt-stage-deck/scripts/setup-virtual-display.ps1)：Windows Per-Monitor DPI V2 虛擬延伸螢幕秒切器與開源官方簽章驅動自動下載部署器。
* [src/core/shotbox-pool-logic.mjs](file:///d:/AI-made/projects/ppt-stage-deck/src/core/shotbox-pool-logic.mjs)：0-DOM 無頭 6 宮格快捷鍵方位映射、觸發模式決策與 Tally 燈號邏輯。
* [src/core/library-pool-store.mjs](file:///d:/AI-made/projects/ppt-stage-deck/src/core/library-pool-store.mjs)：跨場次永久常用素材池實體檔案複製隔離與配鍵持久化倉庫（退出系統絕不清除）。
* [src/core/ppt-com-engine.mjs](file:///d:/AI-made/projects/ppt-stage-deck/src/core/ppt-com-engine.mjs)：Node.js ⇄ PowerShell COM 常駐佇列橋接器。
* [src/core/amrtf-native-controller.mjs](file:///d:/AI-made/projects/ppt-stage-deck/src/core/amrtf-native-controller.mjs)：大慈恩 12 系列雙引擎（HTML5 Audio + YouTube）PGM/PVW 雙槽獨立 Chrome CDP 放映控制器，內建 OOPIF 自動附掛與 2026 新版 YouTube 介面（含轉圈圈）100% 純淨無痕化注入。
* [src/core/web-stage-controller.mjs](file:///d:/AI-made/projects/ppt-stage-deck/src/core/web-stage-controller.mjs)：廣論無邊框網頁舞台雙槽（PGM 有頭全螢幕 ＋ PVW 無頭靜音預覽）CDP 截圖與滑鼠／滾輪遙控器。
* [src/core/flight-recorder.mjs](file:///d:/AI-made/projects/ppt-stage-deck/src/core/flight-recorder.mjs) / [src/core/system-health-logic.mjs](file:///d:/AI-made/projects/ppt-stage-deck/src/core/system-health-logic.mjs)：一鍵「抓問題」黑盒子飛行紀錄器（含系統資源健康快照）與 A+B+C 三合一系統資源健康評估（零子行程平時監測、異常變色預警、點開才按需查引擎記憶體與 `stateRev` 廣播合併統計）。
* [src/core/overlay-logic.mjs](file:///d:/AI-made/projects/ppt-stage-deck/src/core/overlay-logic.mjs) / [src/core/overlay-cue-store.mjs](file:///d:/AI-made/projects/ppt-stage-deck/src/core/overlay-cue-store.mjs)：0-DOM 頂層疊加素材三軌狀態運算、磁吸幾何、絕對時間戳倒數／歸零 3 秒自動退場與流程卡片持久化。
* [src/core/overlay-stage-engine.mjs](file:///d:/AI-made/projects/ppt-stage-deck/src/core/overlay-stage-engine.mjs) / [scripts/overlay-stage-worker.ps1](file:///d:/AI-made/projects/ppt-stage-deck/scripts/overlay-stage-worker.ps1)：Windows 原生 WPF + Win32 Per-Monitor DPI V2 透明滑鼠穿透置頂疊加舞台引擎（7-Bit ASCII 安全管線）。
* [scripts/zorder-guard-worker.ps1](file:///d:/AI-made/projects/ppt-stage-deck/scripts/zorder-guard-worker.ps1) / [src/core/zorder-guard-engine.mjs](file:///d:/AI-made/projects/ppt-stage-deck/src/core/zorder-guard-engine.mjs) / [src/core/zorder-guard-logic.mjs](file:///d:/AI-made/projects/ppt-stage-deck/src/core/zorder-guard-logic.mjs)：第二螢幕 Z-Order 哨兵（`SetWinEventHook` 事件驅動搶回置頂、互搶熔斷、操作艙紅綠警示條；僅獨立第二螢幕武裝）。
* [scripts/ppt-com-worker.ps1](file:///d:/AI-made/projects/ppt-stage-deck/scripts/ppt-com-worker.ps1)：Windows 原生 PowerPoint COM 雙視窗無邊框第二螢幕鎖定、A2 互動元件幾何命中測試與預覽圖導出引擎。
* [src/core/doc-deck-logic.mjs](file:///d:/AI-made/projects/ppt-stage-deck/src/core/doc-deck-logic.mjs) / [src/core/doc-convert-engine.mjs](file:///d:/AI-made/projects/ppt-stage-deck/src/core/doc-convert-engine.mjs)：0-DOM 文件顯示幾何 (`fit-page` / `fit-width` 73.5% 兩段 15% 重疊 / `fit-full` 100% 滿版上下分段 / Zoom to Cursor 夾持) 與 Word/PDF 背景 FIFO 轉檔佇列管理。
* [scripts/doc-convert-worker.ps1](file:///d:/AI-made/projects/ppt-stage-deck/scripts/doc-convert-worker.ps1)：Windows 原生 `Word.Application` COM（獨立工作階段 `Microsoft Print to PDF` 防離線印表機卡死）＋ `Windows.Data.Pdf.PdfDocument` 2K 預繪圖管線。
* [public/doc-renderer.js](file:///d:/AI-made/projects/ppt-stage-deck/public/doc-renderer.js)：雙監視器與 `/stage` 舞台共用的 2K 頁圖與 `>150%` `PDF.js` 向量無損 `<canvas>` 補清渲染引擎（依容器尺寸動態限縮解析度、LRU 快取上限 4 與離屏畫布即時釋放）。
* [public/index.html](file:///d:/AI-made/projects/ppt-stage-deck/public/index.html) / [public/app.js](file:///d:/AI-made/projects/ppt-stage-deck/public/app.js)：Material LIFF 風格雙監視器主控台與手機掃碼遙控介面。
* [public/stage.html](file:///d:/AI-made/projects/ppt-stage-deck/public/stage.html)：第二螢幕零雜訊全螢幕影片與黑屏放映艙（單螢幕模式下自動降級為右下角置頂 PiP 小舞台並支援 `Esc` 隱藏）。
* [docs/specs/wireless-remote-deck-roadmap.md](file:///d:/AI-made/projects/ppt-stage-deck/docs/specs/wireless-remote-deck-roadmap.md)：方案 4「手機／平板無線導播台（Pocket Deck / iPad 副控艙）」未來擴充設計藍圖。
