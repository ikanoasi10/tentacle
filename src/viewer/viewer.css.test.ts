import { describe, expect, it } from "vitest";
import { css } from "./viewer.css";
import { IMAGE_FRAME_MAX_H_PX, IMAGE_FRAME_MAX_W_PX } from "../constants";
import { contrastRatio } from "./theme/custom-theme";

describe("viewer css", () => {
  it("has no unresolved interpolations", () => {
    expect(css).not.toContain("${");
  });

  it("keeps raw sizes out of the rules", () => {
    const rawOk = [
      "text-underline-offset:3px",
      "vertical-align:-1px",
      "vertical-align:1px",
      `width:${IMAGE_FRAME_MAX_W_PX}px`,
    ];
    const body = rawOk
      .reduce((acc, ok) => acc.replaceAll(ok, ""), css)
      .replace(/--[a-z0-9-]+:[^;]+;/g, "")
      .replace(/(?:box-shadow|text-shadow):[^;]+;/g, "");
    expect(body.match(/-?[0-9.]+px/g) ?? []).toEqual([]);
  });

  it("fades dotted edges in as a whole", () => {
    const dotted = css.match(/&\.dotted \{[^}]*\}/)?.[0] ?? "";
    expect(dotted).toContain("animation:edgefade .7s ease-out");
    expect(css).toContain("@keyframes edgefade");
  });

  it("shows a themed ring on keyboard focus", () => {
    const rule = css.match(/:focus-visible \{[^}]*\}/)?.[0] ?? "";
    expect(rule).toContain("outline:var(--bw-2) solid var(--t-accent)");
  });

  it("keeps taps free of highlight flashes and double-tap zoom", () => {
    expect(css).toContain("touch-action:manipulation");
    expect(css).toContain("-webkit-tap-highlight-color:transparent");
  });

  it("accents the focus border of text inputs", () => {
    expect(css).toContain("border-color:var(--t-accent)");
  });

  it("paints the relay input ring above the joined add button", () => {
    const rule = css.match(/input:focus-visible \{[^}]*\}/)?.[0] ?? "";
    expect(rule).toContain("position:relative");
    expect(rule).toContain("z-index:1");
  });

  it("keeps the corner bars clear of device safe areas", () => {
    for (const cls of ["toolbar", "themebar", "feedbar", "aboutbar", "bombbar"]) {
      const rule =
        css.match(new RegExp("\\." + cls + " \\{[^}]*position:absolute[^}]*\\}"))?.[0] ?? "";
      expect(rule, cls).toContain("env(safe-area-inset-");
    }
    const about = css.match(/\.aboutbar \{[^}]*position:absolute[^}]*\}/)?.[0] ?? "";
    expect(about).toContain("env(safe-area-inset-bottom)");
    const bomb = css.match(/\.bombbar \{[^}]*position:absolute[^}]*\}/)?.[0] ?? "";
    expect(bomb).toContain("env(safe-area-inset-bottom)");
  });

  it("paints a dark strip behind the status bar only in light themes", () => {
    const strip = css.match(/\.stage \{[^}]*&::before \{[^}]*\}/)?.[0] ?? "";
    expect(strip).toContain("height:env(safe-area-inset-top)");
    expect(strip).toContain("background:var(--t-statusbar-bg)");
    expect(css).toMatch(/:host \{[^}]*--t-statusbar-bg:transparent/);
    expect(css).toMatch(/data-theme="light"\]\) \{[^}]*--t-statusbar-bg:#07090f/);
  });

  it("tints the selection with the theme accent", () => {
    const rule = css.match(/::selection \{[^}]*\}/)?.[0] ?? "";
    expect(rule).toContain("background:var(--t-accent-bg)");
  });

  it("interpolates the fade duration", () => {
    expect(css).toContain("700ms");
  });

  it("shows the relay list read-only in hosted mode", () => {
    expect(css).not.toMatch(/\.stage\.hosted \.toolbar \{[^}]*display:none/);
    const rule = (sel: string) =>
      css.match(new RegExp(sel.replace(/[.]/g, "\\.") + " \\{[^}]*\\}"))?.[0] ?? "";
    expect(rule(".stage.hosted .chip .dot")).toContain("display:none");
    expect(rule(".stage.hosted .chip ui-button")).toContain("display:none");
    expect(rule(".stage.hosted .addbox")).toContain("display:none");
    expect(rule(".stage.hosted .chip.down")).toContain("opacity:1");
  });

  it("fades the boot screen out over the stage", () => {
    const boot = css.match(/\.boot \{[^}]*\}/)?.[0] ?? "";
    expect(boot).toContain("position:absolute");
    expect(boot).toContain("transition:opacity");
    const done = css.match(/&\.done \{[^}]*\}/)?.[0] ?? "";
    expect(done).toContain("opacity:0");
    const msg = css.match(/\.bootmsg \{[^}]*\}/)?.[0] ?? "";
    expect(msg).toContain("height:");
    expect(msg).toContain("opacity:0");
    expect(msg).toContain("transition:opacity");
    const on = css.match(/\.bootmsg \{[^}]*&\.on \{[^}]*\}/)?.[0] ?? "";
    expect(on).toContain("opacity:1");
  });

  it("layers the boot screen above the loader", () => {
    const zIndex = (selector: string) =>
      Number(
        css.match(new RegExp("\\." + selector + " \\{[^}]*\\}"))?.[0]?.match(/z-index:(\d+)/)?.[1],
      );
    expect(zIndex("boot")).toBeGreaterThan(zIndex("loader"));
  });

  it("keeps the loader status readable by assistive tech but not visible", () => {
    const rule = css.match(/\.loaderstatus \{[^}]*\}/)?.[0] ?? "";
    expect(rule).toContain("position:absolute");
    expect(rule).toContain("overflow:hidden");
    expect(rule).toContain("clip-path:inset(50%)");
    expect(rule).not.toContain("display:none");
    expect(rule).not.toContain("visibility:hidden");
  });

  it("rings the attended tool button with a pulsing accent ring", () => {
    const rule = css.match(/&\.attention \{[^}]*\}/)?.[0] ?? "";
    expect(rule).toContain("border-color:var(--t-accent)");
    const ring = css.match(/&::after \{[^}]*\}/)?.[0] ?? "";
    expect(ring).toContain("border-radius:50%");
    expect(ring).toContain("animation:nodepulse");
  });

  it("drives component sizes from size tokens", () => {
    const block = css.match(/:host \{[^}]*--sp-2:2px;[^}]*\}/)?.[0] ?? "";
    const defined = new Set([...block.matchAll(/(--[a-z0-9-]+):/g)].map((m) => m[1] as string));
    const referenced = [...css.matchAll(/var\((--[a-z0-9-]+)\)/g)]
      .map((m) => m[1] as string)
      .filter((name) => !name.startsWith("--t-") && !name.startsWith("--ui-"));
    for (const name of new Set(referenced)) expect(defined.has(name), name).toBe(true);
    const node = css.match(/\.node \{[^}]*\}/)?.[0] ?? "";
    expect(node).toContain("width:var(--sz-node)");
    expect(node).toContain("margin-left:calc(var(--sz-node) / -2)");
    expect(css).toContain("width:min(var(--sz-card), 42vw)");
    expect(css).not.toMatch(/border(?:-top)?:[0-9.]+px/);
    expect(css).not.toMatch(/outline:[0-9.]+px/);
  });

  it("defines every theme token the rules reference", () => {
    const defined = new Set([...css.matchAll(/(--t-[a-z0-9-]+):/g)].map((m) => m[1] as string));
    const referenced = new Set(
      [...css.matchAll(/var\((--t-[a-z0-9-]+)\)/g)].map((m) => m[1] as string),
    );
    for (const name of referenced) expect(defined.has(name), name).toBe(true);
  });

  it("keeps card images inside the card width", () => {
    const wrap = css.match(/\.imgwrap \{[^}]*\}/)?.[0] ?? "";
    expect(wrap).toContain("max-width:100%");
    const frame = css.match(/\.imgframe \{[^}]*\}/)?.[0] ?? "";
    expect(frame).toContain("max-width:100%");
    expect(frame).toContain(`aspect-ratio:${IMAGE_FRAME_MAX_W_PX}/${IMAGE_FRAME_MAX_H_PX}`);
    expect(frame).not.toContain("height:");
  });

  it("stops hit-testing cards once they start leaving", () => {
    expect(css).toMatch(
      /\.cards \{ position:absolute; inset:0; z-index:20; pointer-events:none;\n {2}\.card:not\(\.leaving\) \{ pointer-events:auto; \} \}/,
    );
    expect(css).toMatch(/\.aboutlayer \{[^}]*pointer-events:none;/);
    expect(css).toMatch(
      /\.card \{\n {2}&\.about \{[\s\S]*?\}\n {2}&\.about:not\(\.leaving\) \{ pointer-events:auto; \} \}/,
    );
    expect(css.match(/pointer-events/gi)).toHaveLength(18);
    const values = [...css.matchAll(/pointer-events\s*:\s*([a-z-]+)/gi)].map((m) =>
      (m[1] as string).toLowerCase(),
    );
    expect(values).toHaveLength(18);
    expect(values.filter((v) => v === "auto")).toHaveLength(6);
    expect(values.every((v) => v === "auto" || v === "none")).toBe(true);
    expect(css).not.toMatch(/pointer-events[^;}]*!important/i);
    expect(css).not.toMatch(/\ball\s*:/i);
    expect(css).not.toContain("/*");
    expect(css).not.toContain("\\");
    const autoSelectors = [...css.matchAll(/pointer-events\s*:\s*auto/gi)]
      .map((m) => {
        const before = css.slice(0, m.index);
        const open = before.lastIndexOf("{");
        const head = before.slice(0, open);
        const boundary = Math.max(
          head.lastIndexOf("}"),
          head.lastIndexOf(";"),
          head.lastIndexOf("{"),
        );
        return head.slice(boundary + 1).trim();
      })
      .sort();
    expect(autoSelectors).toEqual([
      "&.about:not(.leaving)",
      ".bar",
      ".card:not(.leaving)",
      ".hintlink",
      ".licpanel",
      ".themepanel, .feedpanel, .bombpanel",
    ]);
  });

  it("caps the relay panel height and scrolls it without layout shift", () => {
    const bar = css.match(/\.bar \{[^}]*\}/)?.[0] ?? "";
    expect(bar).toContain("max-height:min(75vh, var(--sz-panel-h))");
    expect(bar).toContain("overflow-y:auto");
    expect(bar).toContain("scrollbar-gutter:stable");
  });
});

describe("built-in theme contrast", () => {
  const tokens = (block: string) =>
    new Map([...block.matchAll(/(--t-[a-z0-9-]+):([^;]+);/g)].map((m) => [m[1], m[2].trim()]));
  const darkBlock = /:host \{([\s\S]*?)\}/.exec(css)?.[1] ?? "";
  const lightBlock = /:host\(\[data-theme="light"\]\) \{([\s\S]*?)\}/.exec(css)?.[1] ?? "";
  it("keeps text tokens at AA contrast in both built-in themes", () => {
    for (const block of [darkBlock, lightBlock]) {
      const t = tokens(block);
      const bgStops = [...(t.get("--t-bg") ?? "").matchAll(/#[0-9a-f]{6}/gi)].map((m) => m[0]);
      const pairs: [string, string[]][] = [
        ["--t-text", ["--t-card-bg", "--t-panel-bg"]],
        ["--t-muted", ["--t-card-bg", "--t-panel-bg", "--t-chip-bg"]],
        ["--t-faint", ["--t-card-bg"]],
        ["--t-hint", ["--t-panel-bg"]],
        ["--t-cw", ["--t-card-bg"]],
        ["--t-chip-text", ["--t-chip-bg"]],
        ["--t-chip-btn", ["--t-chip-bg"]],
        ["--t-btn-text", ["--t-btn-bg"]],
        ["--t-on-accent", ["--t-accent-bg"]],
      ];
      for (const [fg, bgs] of pairs) {
        for (const bg of bgs) {
          expect(
            contrastRatio(t.get(fg) ?? "", t.get(bg) ?? ""),
            fg + " on " + bg,
          ).toBeGreaterThanOrEqual(4.5);
        }
      }
      expect(contrastRatio(t.get("--t-hint") ?? "", bgStops[0] ?? "")).toBeGreaterThanOrEqual(4.5);
      expect(
        contrastRatio(t.get("--t-accent-text") ?? "", bgStops[0] ?? ""),
      ).toBeGreaterThanOrEqual(4.5);
      expect(
        contrastRatio(t.get("--t-accent-text") ?? "", t.get("--t-toolbtn-bg") ?? ""),
      ).toBeGreaterThanOrEqual(4.5);
      expect(
        contrastRatio(t.get("--t-node-icon") ?? "", t.get("--t-node-bg") ?? ""),
      ).toBeGreaterThanOrEqual(3);
      expect(
        contrastRatio(t.get("--t-node-border") ?? "", bgStops[0] ?? ""),
      ).toBeGreaterThanOrEqual(3);
    }
  });
});
