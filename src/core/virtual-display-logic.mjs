// ============================================================================
// 🖥️ VirtualDisplayLogic (虛擬副螢幕 0-DOM 無頭狀態分類與對角線防迷路幾何計算)
// 嚴格遵循 Physical UI/Logic Decoupling Law：純邏輯零 DOM 依賴，前後端共用
// ============================================================================

export const VIRTUAL_DISPLAY_MODES = Object.freeze({
  PHYSICAL_ACTIVE: 'physical_active',
  VIRTUAL_ACTIVE: 'virtual_active',
  VIRTUAL_STANDBY: 'virtual_standby',
  UNINSTALLED: 'uninstalled'
});

export const DEFAULT_VIRTUAL_RESOLUTION = Object.freeze({
  width: 1920,
  height: 1080,
  refreshRate: 60,
  diagonalOverlapPx: 32
});

export const DEFAULT_PIP_STAGE_CONFIG = Object.freeze({
  ratioWidth: 560 / 1920,
  minWidth: 400,
  maxWidth: 640,
  marginRight: 20,
  marginBottom: 16,
  taskbarFallbackPx: 52
});

/**
 * 判斷顯示器硬體識別字串是否屬於虛擬顯示器驅動 (MttVDD / IddSample / Indirect Display)
 * @param {string} identifier
 * @returns {boolean}
 */
export function isVirtualMonitorIdentifier(identifier = '') {
  const s = String(identifier || '').toUpperCase();
  if (!s) return false;
  return (
    s.includes('MTT1337') ||
    s.includes('MTTVDD') ||
    s.includes('VDD BY MTT') ||
    s.includes('VIRTUAL DISPLAY') ||
    s.includes('IDDSAMPLE') ||
    s.includes('USBMMIDD')
  );
}

/**
 * 計算「右下角對角線防迷路」延伸螢幕物理像素座標
 * 僅保留主螢幕右側最底部 overlapPx (預設 32px) 相接，封鎖 97% 右側邊界防止滑鼠誤闖消失
 * @param {{ x?: number, y?: number, width?: number, height?: number }} primaryBounds
 * @param {{ width?: number, height?: number, diagonalOverlapPx?: number }} options
 */
export function computeDiagonalSafePosition(primaryBounds = {}, options = {}) {
  const px = Number.isFinite(Number(primaryBounds.x)) ? Math.round(Number(primaryBounds.x)) : 0;
  const py = Number.isFinite(Number(primaryBounds.y)) ? Math.round(Number(primaryBounds.y)) : 0;
  const pw = Number.isFinite(Number(primaryBounds.width)) && Number(primaryBounds.width) > 0
    ? Math.round(Number(primaryBounds.width))
    : 1920;
  const ph = Number.isFinite(Number(primaryBounds.height)) && Number(primaryBounds.height) > 0
    ? Math.round(Number(primaryBounds.height))
    : 1080;

  const vw = Number.isFinite(Number(options.width)) && Number(options.width) > 0
    ? Math.round(Number(options.width))
    : DEFAULT_VIRTUAL_RESOLUTION.width;
  const vh = Number.isFinite(Number(options.height)) && Number(options.height) > 0
    ? Math.round(Number(options.height))
    : DEFAULT_VIRTUAL_RESOLUTION.height;
  const rawOverlap = Number.isFinite(Number(options.diagonalOverlapPx))
    ? Math.round(Number(options.diagonalOverlapPx))
    : DEFAULT_VIRTUAL_RESOLUTION.diagonalOverlapPx;
  const safeOverlap = Math.max(16, Math.min(ph, rawOverlap));

  return {
    x: px + pw,
    y: py + Math.max(0, ph - safeOverlap),
    width: vw,
    height: vh,
    overlapPx: safeOverlap
  };
}

/**
 * 計算單螢幕「做法 A2 置頂子母小舞台 (PiP)」位於工作區右下角之 16:9 物理像素座標
 * 避開工作列，確保左半與中央主控台操作區域完全無遮擋
 * @param {object} primaryScreen
 * @param {object} options
 */
export function computeSingleScreenPipBounds(primaryScreen = {}, options = {}) {
  const px = Number.isFinite(Number(primaryScreen?.x)) ? Math.round(Number(primaryScreen.x)) : 0;
  const py = Number.isFinite(Number(primaryScreen?.y)) ? Math.round(Number(primaryScreen.y)) : 0;
  const pw = Number.isFinite(Number(primaryScreen?.width)) && Number(primaryScreen.width) > 0
    ? Math.round(Number(primaryScreen.width))
    : 1920;
  const ph = Number.isFinite(Number(primaryScreen?.height)) && Number(primaryScreen.height) > 0
    ? Math.round(Number(primaryScreen.height))
    : 1080;

  const hasWorkArea = (
    Number.isFinite(Number(primaryScreen?.workWidth)) && Number(primaryScreen.workWidth) > 0 &&
    Number.isFinite(Number(primaryScreen?.workHeight)) && Number(primaryScreen.workHeight) > 0
  );
  const workX = hasWorkArea && Number.isFinite(Number(primaryScreen?.workX))
    ? Math.round(Number(primaryScreen.workX))
    : px;
  const workY = hasWorkArea && Number.isFinite(Number(primaryScreen?.workY))
    ? Math.round(Number(primaryScreen.workY))
    : py;
  const workW = hasWorkArea ? Math.round(Number(primaryScreen.workWidth)) : pw;
  const workH = hasWorkArea
    ? Math.round(Number(primaryScreen.workHeight))
    : Math.max(320, ph - DEFAULT_PIP_STAGE_CONFIG.taskbarFallbackPx);

  const ratioW = Number.isFinite(Number(options.ratioWidth)) && Number(options.ratioWidth) > 0
    ? Number(options.ratioWidth)
    : DEFAULT_PIP_STAGE_CONFIG.ratioWidth;
  const minW = Number.isFinite(Number(options.minWidth)) && Number(options.minWidth) > 0
    ? Math.round(Number(options.minWidth))
    : DEFAULT_PIP_STAGE_CONFIG.minWidth;
  const maxW = Number.isFinite(Number(options.maxWidth)) && Number(options.maxWidth) > 0
    ? Math.round(Number(options.maxWidth))
    : DEFAULT_PIP_STAGE_CONFIG.maxWidth;
  const marginRight = Number.isFinite(Number(options.marginRight))
    ? Math.round(Number(options.marginRight))
    : DEFAULT_PIP_STAGE_CONFIG.marginRight;
  const marginBottom = Number.isFinite(Number(options.marginBottom))
    ? Math.round(Number(options.marginBottom))
    : DEFAULT_PIP_STAGE_CONFIG.marginBottom;

  const targetW = Math.round(pw * ratioW);
  const maxAllowedW = Math.max(240, workW - marginRight - 16);
  const pipW = Math.max(Math.min(minW, maxAllowedW), Math.min(maxW, maxAllowedW, targetW));
  const pipH = Math.max(180, Math.round((pipW * 9) / 16));

  const x = Math.max(workX, (workX + workW) - pipW - marginRight);
  const y = Math.max(workY, (workY + workH) - pipH - marginBottom);

  return {
    deviceName: primaryScreen?.deviceName || '\\\\.\\DISPLAY1',
    primary: true,
    isPipStage: true,
    pipVisible: options.pipVisible !== false,
    x,
    y,
    width: pipW,
    height: pipH,
    workX,
    workY,
    workWidth: workW,
    workHeight: workH,
    fullBounds: { x: px, y: py, width: pw, height: ph }
  };
}

/**
 * 依據當前螢幕拓撲解析舞台實際幾何座標：
 * - 雙螢幕（含虛擬副螢幕）➔ 第二螢幕全螢幕（isPipStage: false）
 * - 單螢幕 ➔ 強制降級為右下角 16:9 置頂子母小舞台（isPipStage: true）
 */
export function resolveEffectiveStageScreen(screen = {}, { pipVisible = true } = {}) {
  const safeScreen = screen && typeof screen === 'object' ? screen : {};
  const isSecondary = safeScreen.primary === false;
  if (isSecondary) {
    return {
      ...safeScreen,
      primary: false,
      isPipStage: false,
      pipVisible: true
    };
  }
  const nextPipVisible = Boolean(pipVisible);
  if (safeScreen.isPipStage && Number(safeScreen.width) > 0 && Number(safeScreen.height) > 0) {
    return {
      ...safeScreen,
      primary: true,
      isPipStage: true,
      pipVisible: nextPipVisible
    };
  }
  return computeSingleScreenPipBounds(safeScreen, { pipVisible: nextPipVisible });
}

/**
 * 單螢幕頂欄 [🗗 隱藏小舞台 / 🗗 顯示小舞台] 純資料 UI 投影模型
 */
export function buildStagePipToggleUiModel({ isSingleScreen = false, pipVisible = true, busy = false } = {}) {
  if (!isSingleScreen) {
    return {
      visible: false,
      active: false,
      disabled: true,
      label: '🗗 顯示小舞台',
      tooltip: ''
    };
  }
  if (pipVisible) {
    return {
      visible: true,
      active: true,
      disabled: Boolean(busy),
      label: '🗗 隱藏小舞台',
      tooltip: '單螢幕置頂子母小舞台顯示中（右下角 16:9），點擊可暫時收起避免遮擋'
    };
  }
  return {
    visible: true,
    active: false,
    disabled: Boolean(busy),
    label: '🗗 顯示小舞台',
    tooltip: '點擊於右下角浮現 16:9 置頂小舞台視窗，即時檢視真實舞台輸出'
  };
}

/**
 * 根據後端硬體探測快照推導當前顯示器拓撲與 UI 投影狀態 (UI = f(State))
 * @param {object} rawProbe
 */
export function classifyDisplayTopology(rawProbe = {}) {
  const driverInstalled = Boolean(rawProbe.driverInstalled);
  const taskRegistered = Boolean(rawProbe.taskRegistered);
  const screens = Array.isArray(rawProbe.screens) ? rawProbe.screens : [];
  const targets = Array.isArray(rawProbe.targets) ? rawProbe.targets : [];

  const primaryScreen = screens.find((s) => Boolean(s.primary)) || screens[0] || {
    deviceName: '\\\\.\\DISPLAY1',
    primary: true,
    x: 0,
    y: 0,
    width: 1920,
    height: 1080
  };
  const secondaryScreens = screens.filter((s) => !s.primary);
  const secondaryScreen = secondaryScreens[0] || null;

  // 分析已啟用之 CCD 顯示目標是否包含虛擬螢幕或實體外接螢幕
  const activeTargets = targets.filter((t) => Boolean(t.active));
  const availableTargets = targets.filter((t) => Boolean(t.available) || Boolean(t.active));

  const hasVirtualTargetAvailable = driverInstalled || availableTargets.some((t) =>
    isVirtualMonitorIdentifier(t.friendlyName) || isVirtualMonitorIdentifier(t.devicePath)
  );

  // 內建筆電面板通常為 INTERNAL (0x80000000 = 2147483648) 或主螢幕唯一目標
  const activeExternalTargets = activeTargets.filter((t) => {
    const isVirtual = isVirtualMonitorIdentifier(t.friendlyName) || isVirtualMonitorIdentifier(t.devicePath);
    if (isVirtual) return false;
    const isInternalTech = Number(t.outputTechnology) === 2147483648 || Number(t.outputTechnology) === -2147483648;
    return !isInternalTech;
  });

  const activeVirtualTargets = activeTargets.filter((t) =>
    isVirtualMonitorIdentifier(t.friendlyName) || isVirtualMonitorIdentifier(t.devicePath)
  );

  const hasExtendedSecondary = secondaryScreens.length > 0;
  // 若已連接實體外接螢幕／投影機 (activeExternalTargets > 0)，強制優先進入實體副螢幕保護模式，防止誤關現場投影
  const hasPhysicalSecondary = hasExtendedSecondary && (
    activeExternalTargets.length > 0 ||
    (activeVirtualTargets.length === 0 && rawProbe.virtualExtendedHint !== true)
  );
  const isVirtualExtended = hasExtendedSecondary && !hasPhysicalSecondary && (
    activeVirtualTargets.length > 0 ||
    rawProbe.virtualExtendedHint === true
  );

  let mode = VIRTUAL_DISPLAY_MODES.UNINSTALLED;
  if (hasPhysicalSecondary) {
    mode = VIRTUAL_DISPLAY_MODES.PHYSICAL_ACTIVE;
  } else if (isVirtualExtended) {
    mode = VIRTUAL_DISPLAY_MODES.VIRTUAL_ACTIVE;
  } else if (hasVirtualTargetAvailable) {
    mode = VIRTUAL_DISPLAY_MODES.VIRTUAL_STANDBY;
  } else {
    mode = VIRTUAL_DISPLAY_MODES.UNINSTALLED;
  }

  const ui = buildVirtualDisplayUiModel({
    mode,
    secondaryScreen,
    taskRegistered
  });

  return {
    mode,
    driverInstalled: hasVirtualTargetAvailable,
    taskRegistered,
    isVirtualActive: mode === VIRTUAL_DISPLAY_MODES.VIRTUAL_ACTIVE,
    hasPhysicalSecondary,
    hasAnySecondary: hasExtendedSecondary,
    canEnable: mode === VIRTUAL_DISPLAY_MODES.VIRTUAL_STANDBY,
    canDisable: mode === VIRTUAL_DISPLAY_MODES.VIRTUAL_ACTIVE,
    needsSetup: mode === VIRTUAL_DISPLAY_MODES.UNINSTALLED,
    primaryScreen,
    secondaryScreen,
    targetScreen: secondaryScreen || primaryScreen,
    ...ui
  };
}

/**
 * 純資料 UI 投影模型
 */
export function buildVirtualDisplayUiModel({ mode, secondaryScreen, busyAction = '' } = {}) {
  if (busyAction === 'enabling') {
    return {
      pillTone: 'standby',
      pillText: '正在開啟虛擬螢幕 2...',
      buttonVisible: true,
      buttonDisabled: true,
      buttonActive: false,
      buttonLabel: '⏳ 啟用中...',
      tooltip: '正在建立 1920×1080 虛擬延伸螢幕並定位至右下角防迷路座標'
    };
  }
  if (busyAction === 'disabling') {
    return {
      pillTone: 'standby',
      pillText: '正在收回虛擬螢幕...',
      buttonVisible: true,
      buttonDisabled: true,
      buttonActive: false,
      buttonLabel: '⏳ 關閉中...',
      tooltip: '正在收合放映視窗並切回單螢幕模式'
    };
  }
  if (busyAction === 'installing') {
    return {
      pillTone: 'standby',
      pillText: '正在安裝開源虛擬螢幕驅動...',
      buttonVisible: true,
      buttonDisabled: true,
      buttonActive: false,
      buttonLabel: '⏳ 部署驅動中...',
      tooltip: '正在自動下載並安裝 Virtual-Display-Driver (請在彈出的管理員視窗按「是」)'
    };
  }

  switch (mode) {
    case VIRTUAL_DISPLAY_MODES.PHYSICAL_ACTIVE: {
      const resLabel = secondaryScreen ? `${secondaryScreen.width}×${secondaryScreen.height}` : 'DISPLAY 2';
      return {
        pillTone: 'ready',
        pillText: `DISPLAY 2 就緒 (${resLabel})`,
        buttonVisible: false,
        buttonDisabled: true,
        buttonActive: false,
        buttonLabel: '🖥️ 實體副螢幕連線中',
        tooltip: '已偵測到實體外接第二螢幕，可直接於現場投影或 Zoom 分享螢幕 2'
      };
    }
    case VIRTUAL_DISPLAY_MODES.VIRTUAL_ACTIVE: {
      const resLabel = secondaryScreen ? `${secondaryScreen.width}×${secondaryScreen.height}` : '1920×1080';
      return {
        pillTone: 'virtual',
        pillText: `虛擬螢幕 2 啟用中 (${resLabel} · 可投 Zoom)`,
        buttonVisible: true,
        buttonDisabled: false,
        buttonActive: true,
        buttonLabel: '🖥️ 關閉虛擬副螢幕',
        tooltip: '虛擬延伸螢幕 2 已就緒（固定於右下角防滑鼠迷路）！請在 Zoom 點「分享畫面 ➔ 螢幕 2」投放；點擊此鈕可收回恢復單螢幕'
      };
    }
    case VIRTUAL_DISPLAY_MODES.VIRTUAL_STANDBY:
      return {
        pillTone: 'single',
        pillText: '單螢幕模式',
        buttonVisible: true,
        buttonDisabled: false,
        buttonActive: false,
        buttonLabel: '🖥️ 啟用虛擬副螢幕',
        tooltip: '一鍵免外接螢幕生出 1920×1080 延伸「螢幕 2」，供 Zoom 分享純淨全螢幕舞台畫面'
      };
    case VIRTUAL_DISPLAY_MODES.UNINSTALLED:
    default:
      return {
        pillTone: 'single',
        pillText: '單螢幕模式',
        buttonVisible: true,
        buttonDisabled: false,
        buttonActive: false,
        buttonLabel: '📥 安裝並啟用虛擬螢幕',
        tooltip: '首次使用將自動下載安裝開源 Virtual-Display-Driver 並生出虛擬第二螢幕供 Zoom 分享'
      };
  }
}
