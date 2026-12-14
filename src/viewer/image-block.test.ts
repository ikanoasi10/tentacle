import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { emojiImage, imageBlock } from "./image-block";

class FakeEl {
  className = "";
  alt = "";
  loading = "";
  decoding = "";
  src = "";
  textContent = "";
  style: Record<string, string> = {};
  children: FakeEl[] = [];
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  classes = new Set<string>();
  classList = { add: (c: string) => this.classes.add(c) };
  append(...els: FakeEl[]) {
    this.children.push(...els);
  }
  querySelector(sel: string): FakeEl | null {
    const cls = sel.replace(".", "");
    for (const c of this.children) {
      if (c.className === cls || (sel === "img" && c.className === "imgthumb")) return c;
      const found = c.querySelector(sel);
      if (found) return found;
    }
    return null;
  }
}

beforeEach(() => {
  vi.stubGlobal("document", { createElement: () => new FakeEl() });
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe("imageBlock", () => {
  it("renders frame, badge and settles on load once", () => {
    const onSettled = vi.fn();
    const el = imageBlock("https://example.com/a.png", undefined, undefined, "+2", onSettled, {
      width: 800,
      height: 400,
      alt: "alt text",
      fallbacks: [],
    }) as unknown as FakeEl;
    const img = el.querySelector("img")!;
    expect(img.alt).toBe("alt text");
    expect(img.src).toBe("https://example.com/a.png");
    expect(img.loading).toBe("lazy");
    expect(img.decoding).toBe("async");
    expect(el.querySelector(".imgbadge")?.textContent).toBe("+2");
    const frame = el.children[0];
    expect(frame.style.width).toBeTruthy();
    expect(frame.style.height).toBeTruthy();
    img.onload?.();
    img.onload?.();
    expect(img.classes.has("ready")).toBe(true);
    expect(onSettled).toHaveBeenCalledTimes(1);
  });

  it("falls back on error and settles after exhausting attempts", () => {
    const onSettled = vi.fn();
    const el = imageBlock("https://example.com/a.png", undefined, undefined, undefined, onSettled, {
      fallbacks: ["https://example.com/b.png"],
    }) as unknown as FakeEl;
    const img = el.querySelector("img")!;
    img.onerror?.();
    expect(img.src).toBe("https://example.com/b.png");
    img.onerror?.();
    expect(onSettled).toHaveBeenCalledTimes(1);
  });

  it("revokes untracked blob urls from the resolver", async () => {
    const onSettled = vi.fn();
    const revoke = vi.fn();
    vi.stubGlobal("URL", { revokeObjectURL: revoke });
    imageBlock(
      "https://example.com/a.png",
      async () => "blob:x",
      () => false,
      undefined,
      onSettled,
    );
    await vi.waitFor(() => expect(onSettled).toHaveBeenCalledTimes(1));
    expect(revoke).toHaveBeenCalledWith("blob:x");
  });
});

describe("emojiImage", () => {
  it("renders with shortcode alt and settles on load and error once", () => {
    const onSettled = vi.fn();
    const img = emojiImage(
      "wave",
      "https://example.com/w.png",
      undefined,
      undefined,
      onSettled,
    ) as unknown as FakeEl;
    expect(img.alt).toBe(":wave:");
    expect(img.src).toBe("https://example.com/w.png");
    expect(img.className).toBe("emoji");
    img.onload?.();
    img.onerror?.();
    expect(onSettled).toHaveBeenCalledTimes(1);
  });
});

describe("resolver paths", () => {
  it("uses the resolved src when tracked", async () => {
    const el = imageBlock(
      "https://example.com/a.png",
      async () => "blob:ok",
      () => true,
    ) as unknown as FakeEl;
    const img = el.querySelector("img")!;
    await vi.waitFor(() => expect(img.src).toBe("blob:ok"));
  });
  it("falls back when the resolver rejects", async () => {
    const onSettled = vi.fn();
    imageBlock(
      "https://example.com/a.png",
      async () => {
        throw new Error("no");
      },
      undefined,
      undefined,
      onSettled,
    );
    await vi.waitFor(() => expect(onSettled).toHaveBeenCalledTimes(1));
  });
  it("emoji settles when the resolver rejects", async () => {
    const onSettled = vi.fn();
    emojiImage(
      "wave",
      "https://example.com/w.png",
      async () => {
        throw new Error("no");
      },
      undefined,
      onSettled,
    );
    await vi.waitFor(() => expect(onSettled).toHaveBeenCalledTimes(1));
  });
  it("emoji revokes untracked blob urls", async () => {
    const onSettled = vi.fn();
    const revoke = vi.fn();
    vi.stubGlobal("URL", { revokeObjectURL: revoke });
    emojiImage(
      "wave",
      "https://example.com/w.png",
      async () => "blob:x",
      () => false,
      onSettled,
    );
    await vi.waitFor(() => expect(onSettled).toHaveBeenCalledTimes(1));
    expect(revoke).toHaveBeenCalledWith("blob:x");
  });
});
