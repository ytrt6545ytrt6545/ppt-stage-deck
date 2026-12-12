// ⏩ PGM 影片跳轉同步 (0-DOM)：跳轉是「一次性指令」，不是持續校正的目標位置。
// state.currentTime 只記錄最後一次跳轉點、播放中不會更新；若每次廣播都拿它校正，
// 播放器會一直被拉回原處而永遠播不到結尾。因此只在 seekSeq 改變時移動。

export function createSeekGate(toleranceSec = 1.2) {
  let appliedSeq = 0;
  return {
    // 剛載入影片：回傳起播秒數，目前的跳轉編號視為已套用
    load(video) {
      appliedSeq = video.seekSeq || 0;
      const t = appliedSeq && Number.isFinite(video.currentTime) ? video.currentTime : video.startTime;
      return Number.isFinite(t) && t > 0 ? t : 0;
    },
    // 同一支影片的後續廣播：只有新的跳轉才回傳目標秒數，否則 null
    next(video, playerTime) {
      const seq = video.seekSeq || 0;
      if (seq === appliedSeq) return null;
      appliedSeq = seq;
      if (!Number.isFinite(video.currentTime)) return null;
      return Math.abs(playerTime - video.currentTime) > toleranceSec ? video.currentTime : null;
    }
  };
}
