export interface AppleWebAppSignals {
  standalone?: boolean;
  userAgent: string;
  displayModeStandalone: boolean;
}

// allow-comment
// Do not gate on standalone display mode alone: Chromium installed apps
// share the browser profile, so Nosskey storage access can succeed there,
// while Apple web apps get an isolated store.
export function isAppleWebApp(signals: AppleWebAppSignals): boolean {
  if (signals.standalone === true) return true;
  if (!signals.displayModeStandalone) return false;
  if (/\b(?:iPhone|iPad|iPod)\b/.test(signals.userAgent)) return true;
  return (
    /\bVersion[/][\d.]+\s.*\bSafari[/]/.test(signals.userAgent) &&
    !/\b(?:Chrome|Chromium)[/]/.test(signals.userAgent)
  );
}
