import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { emojiImage, imageBlock } from "./image-block";

class FakeEl {
  constructor(public tagName: string) {}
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
  vi.stubGlobal("document", { createElement: (tag: string) => new FakeEl(tag) });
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
    expect(frame.style.width).toBe("190px");
    expect(frame.style.aspectRatio).toBe("190 / 95");
    expect(frame.style.height).toBeUndefined();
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

describe("structure and guards", () => {
  it("builds wrap, frame, img and badge with exact tags and classes", () => {
    const el = imageBlock(
      "https://example.com/a.png",
      undefined,
      undefined,
      "+2",
    ) as unknown as FakeEl;
    expect(el.tagName).toBe("span");
    expect(el.className).toBe("imgwrap");
    const frame = el.children[0];
    expect(frame.tagName).toBe("span");
    expect(frame.className).toBe("imgframe");
    const img = el.querySelector("img")!;
    expect(img.tagName).toBe("img");
    expect(img.className).toBe("imgthumb");
    expect(img.alt).toBe("");
    const badge = el.querySelector(".imgbadge")!;
    expect(badge.tagName).toBe("span");
    expect(badge.className).toBe("imgbadge");
  });

  it("omits the badge element when no badge is given", () => {
    const el = imageBlock("https://example.com/a.png") as unknown as FakeEl;
    expect(el.querySelector(".imgbadge")).toBeNull();
    expect(el.children[0].children).toHaveLength(1);
  });

  it("sizes the frame only when both meta dimensions are present", () => {
    const widthOnly = imageBlock(
      "https://example.com/a.png",
      undefined,
      undefined,
      undefined,
      undefined,
      { width: 800 },
    ) as unknown as FakeEl;
    expect(widthOnly.children[0].style.width).toBeUndefined();
    expect(widthOnly.children[0].style.aspectRatio).toBeUndefined();
    expect(widthOnly.children[0].style.height).toBeUndefined();
    const heightOnly = imageBlock(
      "https://example.com/a.png",
      undefined,
      undefined,
      undefined,
      undefined,
      { height: 400 },
    ) as unknown as FakeEl;
    expect(heightOnly.children[0].style.width).toBeUndefined();
    expect(heightOnly.children[0].style.aspectRatio).toBeUndefined();
    expect(heightOnly.children[0].style.height).toBeUndefined();
  });

  it("settles on the first error when there are no fallbacks", () => {
    const onSettled = vi.fn();
    const el = imageBlock(
      "https://example.com/a.png",
      undefined,
      undefined,
      undefined,
      onSettled,
    ) as unknown as FakeEl;
    const img = el.querySelector("img")!;
    img.onerror?.();
    expect(img.src).toBe("https://example.com/a.png");
    expect(onSettled).toHaveBeenCalledTimes(1);
  });

  it("loads without an onSettled callback", () => {
    const el = imageBlock("https://example.com/a.png") as unknown as FakeEl;
    const img = el.querySelector("img")!;
    expect(() => img.onload?.()).not.toThrow();
    expect(img.classes.has("ready")).toBe(true);
  });

  it("emoji img has exact tag, loading and decoding", () => {
    const img = emojiImage("wave", "https://example.com/w.png") as unknown as FakeEl;
    expect(img.tagName).toBe("img");
    expect(img.loading).toBe("lazy");
    expect(img.decoding).toBe("async");
  });

  it("emoji settles on load alone and on error alone, callback optional", () => {
    const onLoad = vi.fn();
    const a = emojiImage(
      "wave",
      "https://example.com/w.png",
      undefined,
      undefined,
      onLoad,
    ) as unknown as FakeEl;
    a.onload?.();
    expect(onLoad).toHaveBeenCalledTimes(1);
    const onError = vi.fn();
    const b = emojiImage(
      "wave",
      "https://example.com/w.png",
      undefined,
      undefined,
      onError,
    ) as unknown as FakeEl;
    b.onerror?.();
    expect(onError).toHaveBeenCalledTimes(1);
    const c = emojiImage("wave", "https://example.com/w.png") as unknown as FakeEl;
    expect(() => c.onload?.()).not.toThrow();
  });
});

describe("blob tracking matrix", () => {
  it("imageBlock keeps a non-blob resolved src even when track rejects", async () => {
    const onSettled = vi.fn();
    const revoke = vi.fn();
    vi.stubGlobal("URL", { revokeObjectURL: revoke });
    const el = imageBlock(
      "https://example.com/a.png",
      async () => "https://example.com/b.png",
      () => false,
      undefined,
      onSettled,
    ) as unknown as FakeEl;
    const img = el.querySelector("img")!;
    await vi.waitFor(() => expect(img.src).toBe("https://example.com/b.png"));
    expect(revoke).not.toHaveBeenCalled();
    expect(onSettled).not.toHaveBeenCalled();
  });

  it("imageBlock keeps a blob src when no track is given", async () => {
    const onSettled = vi.fn();
    const revoke = vi.fn();
    vi.stubGlobal("URL", { revokeObjectURL: revoke });
    const el = imageBlock(
      "https://example.com/a.png",
      async () => "blob:ok",
      undefined,
      undefined,
      onSettled,
    ) as unknown as FakeEl;
    const img = el.querySelector("img")!;
    await vi.waitFor(() => expect(img.src).toBe("blob:ok"));
    expect(revoke).not.toHaveBeenCalled();
    expect(onSettled).not.toHaveBeenCalled();
  });

  it("emoji keeps a non-blob resolved src even when track rejects", async () => {
    const onSettled = vi.fn();
    const revoke = vi.fn();
    vi.stubGlobal("URL", { revokeObjectURL: revoke });
    const img = emojiImage(
      "wave",
      "https://example.com/w.png",
      async () => "https://example.com/x.png",
      () => false,
      onSettled,
    ) as unknown as FakeEl;
    await vi.waitFor(() => expect(img.src).toBe("https://example.com/x.png"));
    expect(revoke).not.toHaveBeenCalled();
    expect(onSettled).not.toHaveBeenCalled();
  });

  it("emoji keeps a blob src when no track is given", async () => {
    const onSettled = vi.fn();
    const revoke = vi.fn();
    vi.stubGlobal("URL", { revokeObjectURL: revoke });
    const img = emojiImage(
      "wave",
      "https://example.com/w.png",
      async () => "blob:ok",
      undefined,
      onSettled,
    ) as unknown as FakeEl;
    await vi.waitFor(() => expect(img.src).toBe("blob:ok"));
    expect(revoke).not.toHaveBeenCalled();
    expect(onSettled).not.toHaveBeenCalled();
  });
});
