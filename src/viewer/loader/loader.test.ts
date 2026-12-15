import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { BOOT_MAX_MS } from "../../constants";
import { LoaderControl } from "./loader";

(globalThis as unknown as { window: unknown }).window = globalThis;

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

function setup() {
  const loader = { hidden: true };
  const control = new LoaderControl(
    () => ({ querySelector: () => loader }) as unknown as ShadowRoot,
  );
  return { control, loader };
}

describe("LoaderControl", () => {
  it("shows while any source is busy and hides when the last one ends", () => {
    const { control, loader } = setup();
    control.setBusy(true, "buzz");
    control.setBusy(true, "import");
    expect(loader.hidden).toBe(false);
    control.setBusy(false, "buzz");
    expect(loader.hidden).toBe(false);
    control.setBusy(false, "import");
    expect(loader.hidden).toBe(true);
  });

  it("expires each source on its own timer", () => {
    const { control, loader } = setup();
    control.setBusy(true, "buzz");
    vi.advanceTimersByTime(BOOT_MAX_MS - 1000);
    control.setBusy(true, "import");
    vi.advanceTimersByTime(1000);
    expect(loader.hidden).toBe(false);
    vi.advanceTimersByTime(BOOT_MAX_MS - 1000);
    expect(loader.hidden).toBe(true);
  });

  it("does not extend a source when it reports busy again", () => {
    const { control, loader } = setup();
    control.setBusy(true, "buzz");
    vi.advanceTimersByTime(BOOT_MAX_MS - 1000);
    control.setBusy(true, "buzz");
    control.setBusy(false, "import");
    vi.advanceTimersByTime(1000);
    expect(loader.hidden).toBe(true);
  });

  it("stop clears every source", () => {
    const { control, loader } = setup();
    control.setBusy(true, "buzz");
    control.stop();
    vi.advanceTimersByTime(BOOT_MAX_MS);
    expect(loader.hidden).toBe(false);
    control.setBusy(false, "buzz");
    expect(loader.hidden).toBe(true);
  });
});
