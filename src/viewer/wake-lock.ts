export function keepScreenAwake(): () => void {
  if (!("wakeLock" in navigator)) return () => {};
  const state: { sentinel: WakeLockSentinel | null; stopped: boolean } = {
    sentinel: null,
    stopped: false,
  };
  const acquire = async () => {
    if (state.stopped || state.sentinel || document.visibilityState !== "visible") return;
    try {
      const s = await navigator.wakeLock.request("screen");
      if (state.stopped) {
        await s.release();
        return;
      }
      state.sentinel = s;
      s.addEventListener("release", () => {
        if (state.sentinel === s) state.sentinel = null;
      });
    } catch {
      state.sentinel = null;
    }
  };
  const onVisibility = () => {
    if (document.visibilityState === "visible") void acquire();
  };
  document.addEventListener("visibilitychange", onVisibility);
  void acquire();
  return () => {
    state.stopped = true;
    document.removeEventListener("visibilitychange", onVisibility);
    const s = state.sentinel;
    state.sentinel = null;
    if (s) void s.release();
  };
}
