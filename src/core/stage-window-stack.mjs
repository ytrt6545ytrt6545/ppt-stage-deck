// ============================================================================
// 舞台瀏覽器視窗的疊放順序（web / amrtf 共用的 Win32 C# 片段）
// 播出視窗要排在 DSK 疊加層的「正下方」，不可再蓋過疊加層。
// 片段嵌入呼叫端的 C# 類別，該類別需已宣告 SetWindowPos、IsWindowVisible、HWND_TOPMOST。
// ============================================================================

export const STACK_UNDER_OVERLAY_CSHARP = `
  [DllImport("user32.dll")] public static extern bool IsWindow(IntPtr hWnd);
  [DllImport("user32.dll", EntryPoint = "GetWindowLongW")] public static extern int GetWindowLong32(IntPtr hWnd, int nIndex);
  public static bool IsTopmostWindow(IntPtr h) { return (GetWindowLong32(h, -20) & 0x8) != 0; }
  public static void PlaceInStack(IntPtr hwnd, long anchorHandle, int x, int y, int w, int h, uint flags) {
    IntPtr anchor = new IntPtr(anchorHandle);
    if (anchorHandle == 0 || anchor == hwnd || !IsWindow(anchor) || !IsWindowVisible(anchor) || !IsTopmostWindow(anchor)) {
      SetWindowPos(hwnd, HWND_TOPMOST, x, y, w, h, flags);
      return;
    }
    if (!IsTopmostWindow(hwnd)) SetWindowPos(hwnd, HWND_TOPMOST, x, y, w, h, flags);
    SetWindowPos(hwnd, anchor, x, y, w, h, flags);
  }
`;
