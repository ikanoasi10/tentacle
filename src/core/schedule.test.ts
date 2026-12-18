import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { cancelInterval, cancelTimeout, scheduleInterval, scheduleTimeout } from "./schedule";

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("schedule", () => {
  it("runs a timeout once after the delay", () => {
    const fn = vi.fn();
    scheduleTimeout(fn, 100);
    vi.advanceTimersByTime(99);
    expect(fn).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(fn).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(1000);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it("cancels a timeout before it runs", () => {
    const fn = vi.fn();
    const id = scheduleTimeout(fn, 100);
    cancelTimeout(id);
    vi.advanceTimersByTime(1000);
    expect(fn).not.toHaveBeenCalled();
  });

  it("runs an interval repeatedly until cancelled", () => {
    const fn = vi.fn();
    const id = scheduleInterval(fn, 100);
    vi.advanceTimersByTime(350);
    expect(fn).toHaveBeenCalledTimes(3);
    cancelInterval(id);
    vi.advanceTimersByTime(1000);
    expect(fn).toHaveBeenCalledTimes(3);
  });

  it("accepts null and undefined when cancelling", () => {
    expect(() => cancelTimeout(null)).not.toThrow();
    expect(() => cancelTimeout(undefined)).not.toThrow();
    expect(() => cancelInterval(null)).not.toThrow();
    expect(() => cancelInterval(undefined)).not.toThrow();
  });
});
