import { describe, expect, it } from "vitest";
import { css } from "./viewer.css";

describe("viewer css", () => {
  it("has no unresolved interpolations", () => {
    expect(css).not.toContain("${");
  });

  it("interpolates the fade duration", () => {
    expect(css).toContain("700ms");
  });

  it("keeps the hold-to-clear button from selecting text on touch", () => {
    const btn = css.match(/\.holdbtn \{[^}]*\}/)?.[0] ?? "";
    expect(btn).toContain("user-select:none");
    expect(btn).toContain("-webkit-touch-callout:none");
    expect(btn).toContain("touch-action:none");
  });

  it("caps the relay panel height and scrolls it without layout shift", () => {
    const bar = css.match(/\.bar \{[^}]*\}/)?.[0] ?? "";
    expect(bar).toContain("max-height:min(75vh, 640px)");
    expect(bar).toContain("overflow-y:auto");
    expect(bar).toContain("scrollbar-gutter:stable");
  });
});
