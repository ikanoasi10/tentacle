import { describe, expect, it } from "vitest";
import { css } from "./viewer.css";

describe("viewer css", () => {
  it("has no unresolved interpolations", () => {
    expect(css).not.toContain("${");
  });

  it("fades dotted edges in as a whole", () => {
    const dotted = css.match(/svg\.edges path\.dotted \{[^}]*\}/)?.[0] ?? "";
    expect(dotted).toContain("animation:edgefade .7s ease-out");
    expect(css).toContain("@keyframes edgefade");
  });

  it("interpolates the fade duration", () => {
    expect(css).toContain("700ms");
  });

  it("sweeps the bomb button's guard fill over the clear delay", () => {
    const arming = css.match(/\.armbtn\.arming \.armfill \{[^}]*\}/)?.[0] ?? "";
    expect(arming).toContain("transition:transform 1200ms linear");
  });

  it("shows the relay list read-only in hosted mode", () => {
    expect(css).not.toMatch(/\.stage\.hosted \.toolbar \{[^}]*display:none/);
    const rule = (sel: string) =>
      css.match(new RegExp(sel.replace(/[.]/g, "\\.") + " \\{[^}]*\\}"))?.[0] ?? "";
    expect(rule(".stage.hosted .chip .dot")).toContain("display:none");
    expect(rule(".stage.hosted .chip ui-button")).toContain("display:none");
    expect(rule(".stage.hosted .addbox")).toContain("display:none");
    expect(rule(".stage.hosted .profbox")).toContain("display:none");
    expect(rule(".stage.hosted .chip.down")).toContain("opacity:1");
  });

  it("fades the boot screen out over the stage", () => {
    const boot = css.match(/\.boot \{[^}]*\}/)?.[0] ?? "";
    expect(boot).toContain("position:absolute");
    expect(boot).toContain("transition:opacity");
    const done = css.match(/\.boot\.done \{[^}]*\}/)?.[0] ?? "";
    expect(done).toContain("opacity:0");
    const msg = css.match(/\.bootmsg \{[^}]*\}/)?.[0] ?? "";
    expect(msg).toContain("height:");
    expect(msg).toContain("opacity:0");
    expect(msg).toContain("transition:opacity");
    const on = css.match(/\.bootmsg\.on \{[^}]*\}/)?.[0] ?? "";
    expect(on).toContain("opacity:1");
  });

  it("rings the attended tool button with a pulsing accent ring", () => {
    const rule = css.match(/\.toolbtn\.attention \{[^}]*\}/)?.[0] ?? "";
    expect(rule).toContain("border-color:var(--t-accent)");
    const ring = css.match(/\.toolbtn\.attention::after \{[^}]*\}/)?.[0] ?? "";
    expect(ring).toContain("border-radius:50%");
    expect(ring).toContain("animation:nodepulse");
  });

  it("caps the relay panel height and scrolls it without layout shift", () => {
    const bar = css.match(/\.bar \{[^}]*\}/)?.[0] ?? "";
    expect(bar).toContain("max-height:min(75vh, 640px)");
    expect(bar).toContain("overflow-y:auto");
    expect(bar).toContain("scrollbar-gutter:stable");
  });
});
