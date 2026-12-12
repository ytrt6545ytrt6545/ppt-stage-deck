# StageDeck Z-Order Guard Worker (ASCII only, event-driven)
# Purpose: keep stage output windows (PPT slideshow / Stage Display / DSK overlay / AMRTF)
#          above every other window on the stage monitor. Reacts to Win32 events
#          (foreground / show / reorder) within a few ms, plus a 1s fallback tick.
# Protocol: stdin lines  -> BOUNDS x y w h | ARM | DISARM | STATUS | EXIT
#           stdout lines -> ZG_EVT:{json}   (pure ASCII JSON, non-ASCII is \uXXXX escaped)
$ErrorActionPreference = 'Stop'

$src = @'
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

public static class ZGuard
{
    [StructLayout(LayoutKind.Sequential)]
    public struct RECT { public int Left, Top, Right, Bottom; }

    [StructLayout(LayoutKind.Sequential)]
    public struct MSG { public IntPtr hwnd; public uint message; public IntPtr wParam; public IntPtr lParam; public uint time; public int ptX; public int ptY; }

    delegate bool EnumProc(IntPtr h, IntPtr l);
    delegate void WinEventProc(IntPtr hook, uint ev, IntPtr hwnd, int idObject, int idChild, uint thread, uint time);

    [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc cb, IntPtr l);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
    [DllImport("user32.dll")] static extern bool IsIconic(IntPtr h);
    [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out RECT r);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowTextW(IntPtr h, StringBuilder sb, int max);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassNameW(IntPtr h, StringBuilder sb, int max);
    [DllImport("user32.dll")] static extern int GetWindowLongW(IntPtr h, int idx);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
    [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr h, uint cmd);
    [DllImport("user32.dll")] static extern bool GetLayeredWindowAttributes(IntPtr h, out uint key, out byte alpha, out uint flags);
    [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int cx, int cy, uint flags);
    [DllImport("user32.dll")] static extern bool SetProcessDpiAwarenessContext(IntPtr v);
    [DllImport("user32.dll")] static extern IntPtr SetWinEventHook(uint evMin, uint evMax, IntPtr mod, WinEventProc proc, uint pid, uint tid, uint flags);
    [DllImport("user32.dll")] static extern bool UnhookWinEvent(IntPtr hook);
    [DllImport("user32.dll")] static extern bool PeekMessageW(out MSG m, IntPtr h, uint min, uint max, uint remove);
    [DllImport("user32.dll")] static extern bool TranslateMessage(ref MSG m);
    [DllImport("user32.dll")] static extern IntPtr DispatchMessageW(ref MSG m);
    [DllImport("user32.dll")] static extern uint MsgWaitForMultipleObjectsEx(uint n, IntPtr handles, uint ms, uint mask, uint flags);
    [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr h, int attr, out int val, int size);

    static readonly IntPtr HWND_TOPMOST = new IntPtr(-1);
    const uint SWP_NOSIZE = 0x0001, SWP_NOMOVE = 0x0002, SWP_NOACTIVATE = 0x0010;
    const int GWL_EXSTYLE = -20;
    const int WS_EX_TRANSPARENT = 0x20, WS_EX_LAYERED = 0x80000;

    class Win
    {
        public IntPtr H; public bool Guard; public long Area; public string Title, Cls; public uint Pid;
    }

    class Verdict
    {
        public bool Idle; public bool Covered; public Win Offender; public List<Win> Guards = new List<Win>();
    }

    static readonly object Gate = new object();
    static readonly object OutGate = new object();
    static List<string> titles = new List<string>();
    static int bx, by, bw, bh;
    static bool armed;
    static volatile bool dirty;
    static volatile bool quit;
    static long dirtyAt;
    static bool covered;
    static long coverStart;
    static int episodeReasserts;
    static int totalReasserts, totalEpisodes;
    static long lastReactionMs = -1;
    // Fuse: offender we gave up on. Released only after the stage stays clear for FuseQuietMs.
    static string unbeatableKey;
    static long clearSince;
    static string failKey;
    static int failCount;
    const int FuseQuietMs = 3000;
    static readonly List<long> stamps = new List<long>();
    static WinEventProc cb;
    static readonly double TicksPerMs = Stopwatch.Frequency / 1000.0;

    static string Esc(string s)
    {
        if (s == null) return "";
        StringBuilder sb = new StringBuilder();
        foreach (char c in s)
        {
            if (c == '"') sb.Append("\\\"");
            else if (c == '\\') sb.Append("\\\\");
            else if (c < 32 || c > 126) sb.Append("\\u").Append(((int)c).ToString("x4"));
            else sb.Append(c);
        }
        return sb.ToString();
    }

    static void Emit(string type, string extra)
    {
        string json = "{\"type\":\"" + type + "\"" + (string.IsNullOrEmpty(extra) ? "" : "," + extra) + "}";
        lock (OutGate) { Console.Out.WriteLine("ZG_EVT:" + json); Console.Out.Flush(); }
    }

    static string Q(string k, string v) { return "\"" + k + "\":\"" + Esc(v) + "\""; }
    static string N(string k, long v) { return "\"" + k + "\":" + v.ToString(CultureInfo.InvariantCulture); }

    static string ProcName(uint pid)
    {
        try { return Process.GetProcessById((int)pid).ProcessName; } catch { return "pid" + pid; }
    }

    static bool IsGuardWin(string title, string cls)
    {
        if (cls == "screenClass") return true;
        if (string.IsNullOrEmpty(title)) return false;
        lock (Gate)
        {
            foreach (string p in titles)
            {
                if (title.IndexOf(p, StringComparison.OrdinalIgnoreCase) >= 0) return true;
            }
        }
        return false;
    }

    static Verdict Evaluate()
    {
        int sx, sy, sw, sh;
        lock (Gate) { sx = bx; sy = by; sw = bw; sh = bh; }
        long stageArea = (long)sw * sh;
        Verdict v = new Verdict();
        if (stageArea <= 0) { v.Idle = true; return v; }
        List<Win> z = new List<Win>();
        EnumWindows(delegate (IntPtr h, IntPtr l)
        {
            if (!IsWindowVisible(h) || IsIconic(h)) return true;
            RECT r;
            if (!GetWindowRect(h, out r)) return true;
            long iw = Math.Min(r.Right, sx + sw) - Math.Max(r.Left, sx);
            long ih = Math.Min(r.Bottom, sy + sh) - Math.Max(r.Top, sy);
            if (iw <= 0 || ih <= 0) return true;
            int cloaked;
            if (DwmGetWindowAttribute(h, 14, out cloaked, 4) == 0 && cloaked != 0) return true;
            StringBuilder tb = new StringBuilder(256);
            GetWindowTextW(h, tb, 256);
            StringBuilder cbld = new StringBuilder(128);
            GetClassNameW(h, cbld, 128);
            Win w = new Win();
            w.H = h; w.Area = iw * ih; w.Title = tb.ToString(); w.Cls = cbld.ToString();
            GetWindowThreadProcessId(h, out w.Pid);
            w.Guard = IsGuardWin(w.Title, w.Cls);
            if (!w.Guard)
            {
                // PowerPoint modal dialogs (macro MsgBox etc.) must stay above the stage, never be "fought".
                if (w.Cls == "#32770" && ProcName(w.Pid).Equals("POWERPNT", StringComparison.OrdinalIgnoreCase)) return true;
                int ex = GetWindowLongW(h, GWL_EXSTYLE);
                if ((ex & WS_EX_TRANSPARENT) != 0) return true;
                if ((ex & WS_EX_LAYERED) != 0)
                {
                    uint key, flags; byte alpha;
                    if (GetLayeredWindowAttributes(h, out key, out alpha, out flags) && (flags & 2) != 0 && alpha < 16) return true;
                }
            }
            z.Add(w);
            return true;
        }, IntPtr.Zero);

        bool stageUp = false;
        foreach (Win w in z)
        {
            if (w.Guard) { v.Guards.Add(w); if (w.Area * 10 >= stageArea * 3) stageUp = true; }
        }
        if (!stageUp) { v.Idle = true; return v; }

        long minCover = stageArea / 50;
        foreach (Win w in z)
        {
            if (w.Guard) break;
            if (w.Area < minCover) continue;
            IntPtr owner = GetWindow(w.H, 4);
            bool ownedByGuard = false;
            if (owner != IntPtr.Zero)
            {
                foreach (Win g in v.Guards) { if (g.H == owner) { ownedByGuard = true; break; } }
            }
            if (ownedByGuard) continue;
            v.Covered = true; v.Offender = w; break;
        }
        return v;
    }

    static void Reassert(Verdict v)
    {
        for (int i = v.Guards.Count - 1; i >= 0; i--)
        {
            SetWindowPos(v.Guards[i].H, HWND_TOPMOST, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE);
        }
        totalReasserts++;
        episodeReasserts++;
    }

    static string OffenderJson(Win w)
    {
        return Q("by", ProcName(w.Pid)) + "," + Q("title", w.Title) + "," + Q("cls", w.Cls) + "," + N("pid", w.Pid);
    }

    static void Restored()
    {
        long now = Stopwatch.GetTimestamp();
        lastReactionMs = (long)((now - dirtyAt) / TicksPerMs);
        long coveredMs = (long)((now - coverStart) / TicksPerMs);
        Emit("RESTORED", N("reactionMs", lastReactionMs) + "," + N("coveredMs", coveredMs) + "," + N("reasserts", episodeReasserts));
        covered = false; episodeReasserts = 0;
    }

    static void Check(string reason)
    {
        Verdict v = Evaluate();
        if (v.Idle) { covered = false; ResetFuse(); return; }
        long now = Stopwatch.GetTimestamp();
        if (!v.Covered)
        {
            if (unbeatableKey != null)
            {
                // A fighting window blinks off and on: one clear sample is not the end of the fight.
                if (clearSince == 0) clearSince = now;
                if ((now - clearSince) / TicksPerMs < FuseQuietMs) return;
            }
            ResetFuse();
            if (covered) Restored();
            return;
        }
        clearSince = 0;
        string key = v.Offender.Pid + ":" + v.Offender.Cls;
        if (!covered)
        {
            covered = true; coverStart = dirtyAt > 0 ? dirtyAt : now; episodeReasserts = 0; totalEpisodes++;
            Emit("COVERED", OffenderJson(v.Offender) + "," + Q("reason", reason));
        }
        if (key == unbeatableKey) return;
        stamps.RemoveAll(delegate (long t) { return (now - t) / TicksPerMs > 3000; });
        if (stamps.Count >= 6)
        {
            unbeatableKey = key;
            Emit("FIGHT", OffenderJson(v.Offender) + "," + N("reasserts", episodeReasserts));
            return;
        }
        stamps.Add(now);
        Reassert(v);
        Verdict after = Evaluate();
        if (after.Idle || !after.Covered)
        {
            failCount = 0;
            if (unbeatableKey == null) Restored();
            return;
        }
        if (after.Offender.Pid + ":" + after.Offender.Cls == key)
        {
            // One failed attempt can be a timing race; three in a row means we cannot get above it.
            if (failKey != key) { failKey = key; failCount = 0; }
            if (++failCount >= 3)
            {
                unbeatableKey = key;
                Emit("UNBEATABLE", OffenderJson(after.Offender) + "," + N("reasserts", episodeReasserts));
            }
        }
    }

    static void ResetFuse()
    {
        unbeatableKey = null; clearSince = 0; failKey = null; failCount = 0;
    }

    static void OnEvent(IntPtr hook, uint ev, IntPtr hwnd, int idObject, int idChild, uint thread, uint time)
    {
        if (!dirty) { dirtyAt = Stopwatch.GetTimestamp(); dirty = true; }
    }

    static void StdinLoop()
    {
        string line;
        while ((line = Console.In.ReadLine()) != null)
        {
            line = line.Trim();
            if (line.Length == 0) continue;
            string[] p = line.Split(' ');
            string cmd = p[0].ToUpperInvariant();
            if (cmd == "BOUNDS" && p.Length >= 5)
            {
                int a, b, c, d;
                if (int.TryParse(p[1], out a) && int.TryParse(p[2], out b) && int.TryParse(p[3], out c) && int.TryParse(p[4], out d))
                {
                    lock (Gate) { bx = a; by = b; bw = c; bh = d; }
                    dirtyAt = Stopwatch.GetTimestamp(); dirty = true;
                }
            }
            else if (cmd == "ARM") { armed = true; dirtyAt = Stopwatch.GetTimestamp(); dirty = true; }
            else if (cmd == "DISARM") { armed = false; covered = false; ResetFuse(); }
            else if (cmd == "STATUS")
            {
                Emit("STATUS", "\"armed\":" + (armed ? "true" : "false") + ",\"covered\":" + (covered ? "true" : "false") + "," +
                    N("totalReasserts", totalReasserts) + "," + N("totalEpisodes", totalEpisodes) + "," + N("lastReactionMs", lastReactionMs));
            }
            else if (cmd == "EXIT") { quit = true; return; }
        }
        quit = true;
    }

    public static void RunGuard(string defaultTitles)
    {
        try { SetProcessDpiAwarenessContext(new IntPtr(-4)); } catch { }
        foreach (string t in (defaultTitles ?? "").Split('|')) { if (t.Length > 0) titles.Add(t); }
        cb = new WinEventProc(OnEvent);
        IntPtr h1 = SetWinEventHook(0x0003, 0x0003, IntPtr.Zero, cb, 0, 0, 2);
        IntPtr h2 = SetWinEventHook(0x8002, 0x8004, IntPtr.Zero, cb, 0, 0, 2);
        Thread t2 = new Thread(StdinLoop);
        t2.IsBackground = true;
        t2.Start();
        Emit("READY", "\"hooks\":" + ((h1 != IntPtr.Zero && h2 != IntPtr.Zero) ? "true" : "false"));
        long nextTick = Stopwatch.GetTimestamp() + (long)(1000 * TicksPerMs);
        while (!quit)
        {
            MsgWaitForMultipleObjectsEx(0, IntPtr.Zero, 50, 0x4FF, 4);
            MSG m;
            while (PeekMessageW(out m, IntPtr.Zero, 0, 0, 1)) { TranslateMessage(ref m); DispatchMessageW(ref m); }
            long now = Stopwatch.GetTimestamp();
            bool tick = now >= nextTick;
            if (!armed) { dirty = false; if (tick) nextTick = now + (long)(1000 * TicksPerMs); continue; }
            if (dirty || tick)
            {
                string reason = dirty ? "event" : "tick";
                if (!dirty) dirtyAt = now;
                dirty = false;
                try { Check(reason); } catch (Exception ex) { Emit("ERROR", Q("message", ex.Message)); }
                if (tick) nextTick = Stopwatch.GetTimestamp() + (long)(1000 * TicksPerMs);
            }
        }
        if (h1 != IntPtr.Zero) UnhookWinEvent(h1);
        if (h2 != IntPtr.Zero) UnhookWinEvent(h2);
    }
}
'@

Add-Type -TypeDefinition $src -Language CSharp

# Title patterns of guarded stage windows. Non-ASCII written as \u escapes inside .NET strings.
$defaultTitles = @(
    'Stage Display',
    "$([char]0x7b2c)$([char]0x4e8c)$([char]0x87a2)$([char]0x5e55)$([char]0x96f6)$([char]0x96dc)$([char]0x8a0a)$([char]0x653e)$([char]0x6620)$([char]0x8259)",
    'StageDeck DSK Overlay',
    "$([char]0x5ee3)$([char]0x6d77)$([char]0x660e)$([char]0x6708)",
    "$([char]0x5927)$([char]0x6148)$([char]0x6069)",
    'clear-moonlight-great-ocean',
    'amrtf.org',
    # Web stage (lamrim pages): title contains "lamrim shishi ting" (U+5EE3 U+8AD6 U+6642 U+6642 U+807D)
    "$([char]0x5ee3)$([char]0x8ad6)$([char]0x6642)$([char]0x6642)$([char]0x807d)"
)
$joined = if ($env:GUARD_TITLES) { $env:GUARD_TITLES } else { $defaultTitles -join '|' }
[ZGuard]::RunGuard($joined)
