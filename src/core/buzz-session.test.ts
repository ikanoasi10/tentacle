import { describe, expect, it } from "vitest";
import {
  buzzDripDelayMs,
  buzzFetchSteps,
  buzzSessionReducer,
  initialBuzzSession,
} from "./buzz-session";

describe("buzzSessionReducer", () => {
  it("starts empty", () => {
    expect(initialBuzzSession()).toEqual({
      windowSec: 0,
      relayKey: "",
      fetching: false,
      lastFetchAt: 0,
      watermarkAt: 0,
      lastDripAt: 0,
      generation: 0,
      failures: 0,
      retryAt: 0,
    });
  });

  it("cancelFetch bumps generation and clears failure state", () => {
    const s = { ...initialBuzzSession(), generation: 3, failures: 2, retryAt: 99 };
    expect(buzzSessionReducer(s, { type: "cancelFetch" })).toEqual({
      ...s,
      generation: 4,
      failures: 0,
      retryAt: 0,
    });
  });

  it("reset keeps fetching and lastDripAt, clears the rest", () => {
    const s = {
      ...initialBuzzSession(),
      windowSec: 3600,
      fetching: true,
      lastFetchAt: 10,
      failures: 1,
      generation: 2,
    };
    expect(buzzSessionReducer(s, { type: "reset", relayKey: "wss://a", lastDripAt: 50 })).toEqual({
      ...initialBuzzSession(),
      relayKey: "wss://a",
      fetching: true,
      lastDripAt: 50,
      generation: 3,
    });
  });

  it("tracks fetch lifecycle and failures", () => {
    const started = buzzSessionReducer(initialBuzzSession(), { type: "fetchStarted" });
    expect(started.fetching).toBe(true);
    const failed = buzzSessionReducer(started, { type: "fetchFailed", at: 1000 });
    expect(failed).toMatchObject({ failures: 1, retryAt: 6000 });
    const failedAgain = buzzSessionReducer(failed, { type: "fetchFailed", at: 1000 });
    expect(failedAgain).toMatchObject({ failures: 2, retryAt: 11000 });
    const ok = buzzSessionReducer(failed, { type: "fetchOk" });
    expect(ok).toMatchObject({ failures: 0, retryAt: 0 });
    expect(buzzSessionReducer(ok, { type: "fetchSettled" }).fetching).toBe(false);
  });

  it("records window advance and drip", () => {
    const s = buzzSessionReducer(initialBuzzSession(), {
      type: "windowAdvanced",
      windowSec: 7200,
      at: 100,
    });
    expect(s).toMatchObject({ windowSec: 7200, lastFetchAt: 100 });
    expect(buzzSessionReducer(s, { type: "dripped", at: 200 }).lastDripAt).toBe(200);
  });

  it("advances the watermark only forward, apart from lastFetchAt", () => {
    const s = buzzSessionReducer(initialBuzzSession(), {
      type: "windowAdvanced",
      windowSec: 21600,
      at: 5000,
    });
    expect(s.watermarkAt).toBe(0);
    const marked = buzzSessionReducer(s, { type: "watermarkAdvanced", at: 4000 });
    expect(marked.watermarkAt).toBe(4000);
    expect(marked.lastFetchAt).toBe(5000);
    expect(buzzSessionReducer(marked, { type: "watermarkAdvanced", at: 3000 }).watermarkAt).toBe(
      4000,
    );
    expect(
      buzzSessionReducer(marked, { type: "reset", relayKey: "wss://a", lastDripAt: 0 }).watermarkAt,
    ).toBe(0);
  });

  it("computes drip delay from last drip", () => {
    expect(buzzDripDelayMs(initialBuzzSession(), 6000, 1000)).toBe(0);
    expect(buzzDripDelayMs(initialBuzzSession(), 6000, 10000)).toBe(0);
    const s = { ...initialBuzzSession(), lastDripAt: 8000 };
    expect(buzzDripDelayMs(s, 6000, 10000)).toBe(4000);
    expect(buzzDripDelayMs(s, 6000, 20000)).toBe(0);
  });
});

describe("buzzFetchSteps", () => {
  const NOW = 1_700_000_000;
  const HOUR = 3600;

  it("starts with the recent slice only", () => {
    expect(buzzFetchSteps(0, NOW)).toEqual([
      { nextWindowSec: 6 * HOUR, sinceSec: NOW - 6 * HOUR, untilSec: undefined },
    ]);
  });

  it("refreshes the recent slice before digging deeper", () => {
    expect(buzzFetchSteps(6 * HOUR, NOW, NOW - HOUR)).toEqual([
      { nextWindowSec: 6 * HOUR, sinceSec: NOW - HOUR - 300, untilSec: undefined },
      { nextWindowSec: 12 * HOUR, sinceSec: NOW - 12 * HOUR, untilSec: NOW - 6 * HOUR },
      { nextWindowSec: 24 * HOUR, sinceSec: NOW - 24 * HOUR, untilSec: NOW - 12 * HOUR },
    ]);
    expect(buzzFetchSteps(12 * HOUR, NOW, NOW - 2 * HOUR)).toEqual([
      { nextWindowSec: 12 * HOUR, sinceSec: NOW - 2 * HOUR - 300, untilSec: undefined },
      { nextWindowSec: 24 * HOUR, sinceSec: NOW - 24 * HOUR, untilSec: NOW - 12 * HOUR },
    ]);
  });

  it("never refreshes further back than the recent window", () => {
    expect(buzzFetchSteps(6 * HOUR, NOW, NOW - 100 * HOUR)[0]).toEqual({
      nextWindowSec: 6 * HOUR,
      sinceSec: NOW - 6 * HOUR,
      untilSec: undefined,
    });
    expect(buzzFetchSteps(6 * HOUR, NOW)[0].sinceSec).toBe(NOW - 6 * HOUR);
  });

  it("only refreshes once the window is fully dug", () => {
    expect(buzzFetchSteps(24 * HOUR, NOW, NOW - HOUR)).toEqual([
      { nextWindowSec: 24 * HOUR, sinceSec: NOW - HOUR - 300, untilSec: undefined },
    ]);
    expect(buzzFetchSteps(25 * HOUR, NOW, NOW - HOUR)).toEqual([
      { nextWindowSec: 24 * HOUR, sinceSec: NOW - HOUR - 300, untilSec: undefined },
    ]);
  });
});
