export function keepScreenAwake(): () => void {
  if (!("wakeLock" in navigator)) return () => {};
  let sentinel: WakeLockSentinel | null = null;
  let stopped = false;
  const acquire = async () => {
    if (stopped || sentinel || document.visibilityState !== "visible") return;
    try {
      const s = await navigator.wakeLock.request("screen");
      if (stopped) {
        await s.release();
        return;
      }
      sentinel = s;
      s.addEventListener("release", () => {
        if (sentinel === s) sentinel = null;
      });
    } catch {
      sentinel = null;
    }
  };
  const onVisibility = () => {
    if (document.visibilityState === "visible") void acquire();
  };
  document.addEventListener("visibilitychange", onVisibility);
  void acquire();
  return () => {
    stopped = true;
    document.removeEventListener("visibilitychange", onVisibility);
    const s = sentinel;
    sentinel = null;
    if (s) void s.release();
  };
}
