import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { BOOT_MAX_MS } from "../../constants";
import { t } from "../../core/i18n";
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
  let text = "";
  let writes = 0;
  const status = {
    get textContent() {
      return text;
    },
    set textContent(value: string) {
      writes += 1;
      text = value;
    },
  };
  const control = new LoaderControl(
    () =>
      ({
        querySelector: (selector: string) =>
          selector === ".loader" ? loader : selector === ".loaderstatus" ? status : null,
      }) as unknown as ShadowRoot,
  );
  return { control, loader, status, writes: () => writes };
}

describe("LoaderControl", () => {
  it("shows while any source is busy and hides when the last one ends", () => {
    const { control, loader, status } = setup();
    control.setBusy(true, "buzz");
    expect(status.textContent).toBe(t().pubkeyFetching);
    control.setBusy(true, "import");
    expect(loader.hidden).toBe(false);
    expect(status.textContent).toBe(t().pubkeyFetching);
    control.setBusy(false, "buzz");
    expect(loader.hidden).toBe(false);
    expect(status.textContent).toBe(t().pubkeyFetching);
    control.setBusy(false, "import");
    expect(loader.hidden).toBe(true);
    expect(status.textContent).toBe("");
  });

  it("writes the status text only when it changes", () => {
    const { control, writes } = setup();
    control.setBusy(false, "buzz");
    expect(writes()).toBe(0);
    control.setBusy(true, "buzz");
    control.setBusy(true, "buzz");
    control.setBusy(true, "import");
    control.setBusy(false, "buzz");
    expect(writes()).toBe(1);
    control.setBusy(false, "import");
    control.setBusy(false, "import");
    expect(writes()).toBe(2);
  });

  it("expires each source on its own timer", () => {
    const { control, loader, status } = setup();
    control.setBusy(true, "buzz");
    vi.advanceTimersByTime(BOOT_MAX_MS - 1000);
    control.setBusy(true, "import");
    vi.advanceTimersByTime(1000);
    expect(loader.hidden).toBe(false);
    expect(status.textContent).toBe(t().pubkeyFetching);
    vi.advanceTimersByTime(BOOT_MAX_MS - 1000);
    expect(loader.hidden).toBe(true);
    expect(status.textContent).toBe("");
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

  it("stop clears every source, the loader and the status text", () => {
    const { control, loader, status } = setup();
    control.setBusy(true, "buzz");
    control.stop();
    expect(loader.hidden).toBe(true);
    expect(status.textContent).toBe("");
    vi.advanceTimersByTime(BOOT_MAX_MS);
    expect(loader.hidden).toBe(true);
    expect(status.textContent).toBe("");
  });

  it("tolerates a shell without loader elements", () => {
    const control = new LoaderControl(
      () => ({ querySelector: () => null }) as unknown as ShadowRoot,
    );
    control.setBusy(true, "buzz");
    control.stop();
    vi.advanceTimersByTime(BOOT_MAX_MS);
  });
});
