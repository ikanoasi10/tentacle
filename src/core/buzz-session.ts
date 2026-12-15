import { BUZZ_MAX_WINDOW_SEC } from "../constants";
import { buzzBackoffMs, buzzWindowStep, type BuzzWindowStep } from "./buzz";

export interface BuzzSession {
  windowSec: number;
  relayKey: string;
  fetching: boolean;
  lastFetchAt: number;
  watermarkAt: number;
  lastDripAt: number;
  generation: number;
  failures: number;
  retryAt: number;
}

export type BuzzSessionAction =
  | { type: "cancelFetch" }
  | { type: "reset"; relayKey: string; lastDripAt: number }
  | { type: "fetchStarted" }
  | { type: "fetchSettled" }
  | { type: "fetchOk" }
  | { type: "fetchFailed"; at: number }
  | { type: "windowAdvanced"; windowSec: number; at: number }
  | { type: "watermarkAdvanced"; at: number }
  | { type: "dripped"; at: number };

export function initialBuzzSession(): BuzzSession {
  return {
    windowSec: 0,
    relayKey: "",
    fetching: false,
    lastFetchAt: 0,
    watermarkAt: 0,
    lastDripAt: 0,
    generation: 0,
    failures: 0,
    retryAt: 0,
  };
}

export function buzzSessionReducer(session: BuzzSession, action: BuzzSessionAction): BuzzSession {
  switch (action.type) {
    case "cancelFetch":
      return { ...session, generation: session.generation + 1, failures: 0, retryAt: 0 };
    case "reset":
      return {
        ...initialBuzzSession(),
        relayKey: action.relayKey,
        fetching: session.fetching,
        lastDripAt: action.lastDripAt,
        generation: session.generation + 1,
      };
    case "fetchStarted":
      return { ...session, fetching: true };
    case "fetchSettled":
      return { ...session, fetching: false };
    case "fetchOk":
      return { ...session, failures: 0, retryAt: 0 };
    case "fetchFailed":
      return {
        ...session,
        failures: session.failures + 1,
        retryAt: action.at + buzzBackoffMs(session.failures + 1),
      };
    case "windowAdvanced":
      return { ...session, windowSec: action.windowSec, lastFetchAt: action.at };
    case "watermarkAdvanced":
      return { ...session, watermarkAt: Math.max(session.watermarkAt, action.at) };
    case "dripped":
      return { ...session, lastDripAt: action.at };
  }
}

export function buzzDripDelayMs(session: BuzzSession, dripMs: number, now: number): number {
  return session.lastDripAt ? Math.max(dripMs - (now - session.lastDripAt), 0) : 0;
}

// allow-comment
// Digging only older slices while the pool lasts would leave fresh
// candidates unfetched until the window is fully dug, so a fetch in the
// digging phase refreshes the recent slice before it digs deeper.
export function buzzFetchSteps(
  windowSec: number,
  nowSec: number,
  watermarkSec = 0,
): BuzzWindowStep[] {
  if (windowSec <= 0 || windowSec >= BUZZ_MAX_WINDOW_SEC)
    return [buzzWindowStep(windowSec, nowSec, watermarkSec)];
  const digSteps = (w: number): BuzzWindowStep[] => {
    const step = buzzWindowStep(w, nowSec, watermarkSec);
    return [
      step,
      ...(step.nextWindowSec >= BUZZ_MAX_WINDOW_SEC ? [] : digSteps(step.nextWindowSec)),
    ];
  };
  const fresh = buzzWindowStep(BUZZ_MAX_WINDOW_SEC, nowSec, watermarkSec);
  return [{ ...fresh, nextWindowSec: windowSec }, ...digSteps(windowSec)];
}
