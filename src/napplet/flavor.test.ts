// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { nappletFlavor } from "./flavor";
import { NapPool } from "./nap-pool";

afterEach(() => {
  delete (window as { napplet?: unknown }).napplet;
});

describe("napplet flavor", () => {
  it("carries the hosted capabilities", () => {
    const f = nappletFlavor();
    expect(f.stageClass).toBe("hosted");
    expect(f.buildLabel).toBe("napplet");
    expect(f.emptyHint).toBe(false);
    expect(f.discoverNodes).toBe(true);
    expect(f.createPool()).toBeInstanceOf(NapPool);
  });

  it("has no external opener without a link domain", () => {
    expect(nappletFlavor().openExternal).toBeUndefined();
  });

  it("routes external opens through the shell link domain", async () => {
    const opened: [string, unknown][] = [];
    (window as { napplet?: unknown }).napplet = {
      link: {
        open: (url: string, opts: unknown) => {
          opened.push([url, opts]);
          return Promise.resolve();
        },
      },
    };
    nappletFlavor().openExternal?.("https://example.com/", "Licence");
    expect(opened).toEqual([["https://example.com/", { label: "Licence" }]]);
  });
});
