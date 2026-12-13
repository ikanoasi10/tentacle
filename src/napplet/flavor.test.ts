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
    expect(f.hosted).toBe(true);
    expect(f.stored).toBe(false);
    expect(f.buildLabel).toBe("napplet");
    expect(f.emptyHint).toBe(false);
    expect(f.discoverNodes).toBe(true);
    expect(f.relayListOnly).toBe(true);
    expect(f.directProfileFetch).toBe(false);
    expect(f.createPool()).toBeInstanceOf(NapPool);
  });

  it("has no external opener without a link domain", () => {
    expect(nappletFlavor().openExternal).toBeUndefined();
  });

  it("marks the stage as stored when the shell offers storage", () => {
    (window as { napplet?: unknown }).napplet = {
      storage: {
        getItem: () => Promise.resolve(null),
        setItem: () => Promise.resolve(),
        removeItem: () => Promise.resolve(),
        keys: () => Promise.resolve([]),
      },
    };
    expect(nappletFlavor().hosted).toBe(true);
    expect(nappletFlavor().stored).toBe(true);
  });

  it("marks the stage as plain hosted without a storage domain", () => {
    expect(nappletFlavor().hosted).toBe(true);
    expect(nappletFlavor().stored).toBe(false);
  });

  it("resolves images through the resource domain when offered", async () => {
    const fetched: string[] = [];
    (window as { napplet?: unknown }).napplet = {
      resource: {
        bytes: (url: string) => {
          fetched.push(url);
          return Promise.resolve(new Blob(["x"]));
        },
      },
    };
    const origCreate = URL.createObjectURL;
    URL.createObjectURL = () => "blob:stub";
    try {
      await expect(nappletFlavor().resolveImage?.("https://example.com/a.png")).resolves.toBe(
        "blob:stub",
      );
      expect(fetched).toEqual(["https://example.com/a.png"]);
    } finally {
      URL.createObjectURL = origCreate;
    }
  });

  it("has no image resolver without a resource domain", () => {
    expect(nappletFlavor().resolveImage).toBeUndefined();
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
  it("creates a pool that subscribes through an outbox-only shell", () => {
    let subscribes = 0;
    (window as { napplet?: unknown }).napplet = {
      outbox: {
        subscribe: () => {
          subscribes++;
          return { on: () => {}, close: () => {} };
        },
        query: () => Promise.resolve({ events: [] }),
      },
    };
    const pool = nappletFlavor().createPool();
    expect(pool).toBeInstanceOf(NapPool);
    pool.setRelays([]);
    expect(subscribes).toBe(1);
  });
});
