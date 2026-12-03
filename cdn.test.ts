import { describe, expect, it } from "vitest";
import { cdnGuard, cdnPath, cdnPaths } from "./cdn";

describe("cdnPath", () => {
  it("returns the mapped CDN URL for every entry", () => {
    for (const [id, url] of Object.entries(cdnPaths)) {
      expect(cdnPath(id)).toBe(url);
    }
  });

  it("throws for an unmapped external instead of emitting a bare specifier", () => {
    expect(() => cdnPath("@ui-sdk/web/dialog")).toThrow(/no CDN URL mapped/);
  });
});

describe("cdnGuard", () => {
  const chunk = (code: string) => ({ "main.js": { type: "chunk", code } });

  it("rejects a chunk that still carries a bare import", () => {
    const plugin = cdnGuard();
    expect(() => plugin.generateBundle({}, chunk('import "@ui-sdk/web/dialog";'))).toThrow(
      /bare import/,
    );
    expect(() =>
      plugin.generateBundle({}, chunk('export { x } from "nostr-tools/nip04";')),
    ).toThrow(/bare import/);
  });

  it("ignores the word import inside template strings", () => {
    const plugin = cdnGuard();
    const code =
      'const html = `<div class="import" hidden>\n <div class="row"></div>`;' +
      "const css = `.x { color: red !important; }`;" +
      'const sel = `"${CSS.escape(e)}"`; importRelays("done");';
    expect(() => plugin.generateBundle({}, chunk(code))).not.toThrow();
  });

  it("accepts CDN URLs and relative chunk imports", () => {
    const plugin = cdnGuard();
    const code = 'import "https://esm.sh/@ui-sdk/web@1/popover"; import "./chunk-a.js";';
    expect(() => plugin.generateBundle({}, chunk(code))).not.toThrow();
  });
});
