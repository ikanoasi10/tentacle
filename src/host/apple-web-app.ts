export interface AppleWebAppSignals {
  standalone?: boolean;
  userAgent: string;
  displayModeStandalone: boolean;
}

// allow-comment
// Do not gate on standalone display mode alone: Chromium installed apps
// share the browser profile, so Nosskey storage access can succeed there,
// while Apple web apps get an isolated store. navigator.standalone covers
// Home Screen apps; a Safari user agent in standalone display mode covers
// Dock apps that do not report it.
export function isAppleWebApp(signals: AppleWebAppSignals): boolean {
  if (signals.standalone === true) return true;
  if (!signals.displayModeStandalone) return false;
  return (
    /\bVersion[/][\d.]+.*\bSafari[/]/.test(signals.userAgent) &&
    !/\b(?:Chrome|Chromium|CriOS|FxiOS|Edg|EdgiOS|OPR)[/]/.test(signals.userAgent)
  );
}
