import { describe, expect, it } from "vitest";
import { css } from "./viewer.css";
import { hostCss } from "../host/host.css";
import { sharedCss } from "./shared.css";
import { IMAGE_FRAME_MAX_H_PX, IMAGE_FRAME_MAX_W_PX } from "../constants";
import { contrastRatio, hexToOklch } from "./custom-theme";

const sheets = { viewer: css, host: hostCss, shared: sharedCss };

describe("viewer and host css", () => {
  it("has no unresolved interpolations", () => {
    for (const [name, sheet] of Object.entries(sheets)) expect(sheet, name).not.toContain("${");
  });

  it("includes the shared sheet verbatim in both shadows", () => {
    expect(css.startsWith(sharedCss)).toBe(true);
    expect(hostCss.startsWith(sharedCss)).toBe(true);
  });

  it("keeps raw sizes out of the rules", () => {
    const rawOk = [
      "text-underline-offset:3px",
      "vertical-align:-1px",
      "vertical-align:1px",
      `width:${IMAGE_FRAME_MAX_W_PX}px`,
    ];
    for (const [name, sheet] of Object.entries(sheets)) {
      const body = rawOk
        .reduce((acc, ok) => acc.replaceAll(ok, ""), sheet)
        .replace(/--[a-z0-9-]+:[^;]+;/g, "")
        .replace(/(?:box-shadow|text-shadow):[^;]+;/g, "");
      expect(body.match(/-?[0-9.]+px/g) ?? [], name).toEqual([]);
    }
  });

  it("fades dotted edges in as a whole", () => {
    const dotted = css.match(/&\.dotted \{[^}]*\}/)?.[0] ?? "";
    expect(dotted).toContain("animation:edgefade .7s ease-out");
    expect(css).toContain("@keyframes edgefade");
  });

  it("shows a themed ring on keyboard focus", () => {
    const rule = sharedCss.match(/:focus-visible \{[^}]*\}/)?.[0] ?? "";
    expect(rule).toContain("outline:var(--bw-2) solid var(--t-accent)");
  });

  it("keeps taps free of highlight flashes and double-tap zoom", () => {
    expect(sharedCss).toContain("touch-action:manipulation");
    expect(sharedCss).toContain("-webkit-tap-highlight-color:transparent");
  });

  it("accents the focus border of text inputs", () => {
    expect(sharedCss).toContain("border-color:var(--t-accent)");
  });

  it("paints the relay input ring above the joined add button", () => {
    const rule = hostCss.match(/input:focus-visible \{[^}]*\}/)?.[0] ?? "";
    expect(rule).toContain("position:relative");
    expect(rule).toContain("z-index:1");
  });

  it("keeps the corner bars clear of device safe areas", () => {
    for (const cls of ["toolbar", "themebar", "feedbar", "bombbar"]) {
      const rule =
        hostCss.match(new RegExp("\\." + cls + " \\{[^}]*position:absolute[^}]*\\}"))?.[0] ?? "";
      expect(rule, cls).toContain("env(safe-area-inset-");
    }
    const about = css.match(/\.aboutbar \{[^}]*position:absolute[^}]*\}/)?.[0] ?? "";
    expect(about).toContain("env(safe-area-inset-bottom)");
    const bomb = hostCss.match(/\.bombbar \{[^}]*position:absolute[^}]*\}/)?.[0] ?? "";
    expect(bomb).toContain("env(safe-area-inset-bottom)");
  });

  it("paints a dark strip behind the status bar only in light themes", () => {
    const strip = css.match(/\.stage \{[^}]*&::before \{[^}]*\}/)?.[0] ?? "";
    expect(strip).toContain("height:env(safe-area-inset-top)");
    expect(strip).toContain("background:var(--t-statusbar-bg)");
    expect(sharedCss).toMatch(
      /:host, \.themeroot, \.hoststage \{[^}]*--t-statusbar-bg:transparent/,
    );
    expect(sharedCss).toMatch(
      /\.themeroot\[data-theme="light"\][^{]*\{[^}]*--t-statusbar-bg:#07090f/,
    );
  });

  it("keeps the themed background on the unshifted theme root, not the stage", () => {
    const root = css.match(/\.themeroot \{[^}]*\}/)?.[0] ?? "";
    expect(root).toContain("position:absolute; inset:0;");
    expect(root).toContain("background:var(--t-bg)");
    expect(root).not.toContain("transition:transform");
    const stage = css.match(/\.stage \{[^}]*&::before/)?.[0] ?? "";
    expect(stage).toContain("transition:transform 2s linear");
    expect(stage).not.toContain("background:var(--t-bg)");
    expect(sharedCss).toMatch(/:host, \.themeroot, \.hoststage \{/);
    expect(sharedCss).not.toMatch(/\.stage[[,]/);
  });

  it("tints the selection with the theme accent", () => {
    const rule = sharedCss.match(/::selection \{[^}]*\}/)?.[0] ?? "";
    expect(rule).toContain("background:var(--t-accent-bg)");
  });

  it("interpolates the fade duration", () => {
    expect(css).toContain("700ms");
  });

  it("keeps chrome rules in the host sheet and stage rules in the viewer sheet", () => {
    for (const selector of ["toolbar", "themebar", "feedbar", "bombbar", "chip", "addbox"])
      expect(css, selector).not.toMatch(new RegExp("\\." + selector + "(?![\\w-])"));
    for (const selector of ["cards", "card", "node", "aboutbar", "boot", "loader"])
      expect(hostCss, selector).not.toMatch(new RegExp("\\." + selector + "(?![\\w-])"));
    expect(hostCss).toMatch(/tentacle-viewer \{[^}]*position:absolute; inset:0;/);
    expect(hostCss).toMatch(/\.hoststage \{[^}]*pointer-events:none;/);
    expect(css).toMatch(/\.stage \{[^}]*position:absolute; inset:0;/);
  });

  it("hides host chrome while booting instead of dimming it", () => {
    expect(hostCss).toMatch(
      /\.hoststage\.booting, \.hoststage\.loading \{[^}]*opacity:0;[^}]*visibility:hidden;/,
    );
    expect(hostCss).not.toContain("opacity:.35");
    expect(hostCss).toMatch(
      /tentacle-viewer \{[^}]*background:transparent;[^}]*pointer-events:none;/,
    );
    expect(css).toMatch(/\.empty \{[^}]*&\.hidden \{[^}]*\.hintlink \{ pointer-events:none; \}/);
    expect(hostCss).not.toMatch(/\.empty(?![\w-])/);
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

  it("hides the host chrome while loading instead of raising the viewer", () => {
    expect(hostCss).toMatch(
      /\.hoststage :is\(\.bar, \.themepanel, \.feedpanel, \.bombpanel\) \{ transition:opacity \.35s ease, visibility \.35s; \}/,
    );
    expect(hostCss).toMatch(
      /\.hoststage\.loading :is\(\.bar, \.themepanel, \.feedpanel, \.bombpanel\) \{ opacity:0; visibility:hidden; \}/,
    );
    expect(hostCss).not.toContain("tentacle-loading");
    expect(css).not.toContain("tentacle-loading");
    expect(hostCss).not.toMatch(/\.hoststage(\.loading)?::before/);
    expect(hostCss).toMatch(/\.hoststage\.loading \.tip \{ display:none; \}/);
    expect(css).toMatch(/\.stage\.loading \.tip \{ display:none; \}/);
    expect(css).toMatch(/\.loader \{[^}]*backdrop-filter:blur\(/);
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
    const rule = sharedCss.match(/&\.attention \{[^}]*\}/)?.[0] ?? "";
    expect(rule).toContain("border-color:var(--t-accent)");
    const ring = sharedCss.match(/&::after \{[^}]*\}/)?.[0] ?? "";
    expect(ring).toContain("border-radius:50%");
    expect(ring).toContain("animation:nodepulse");
    expect(css).toContain("@keyframes nodepulse");
  });

  it("drives component sizes from size tokens", () => {
    const block = sharedCss.match(/:host \{[^}]*--sp-2:2px;[^}]*\}/)?.[0] ?? "";
    const defined = new Set([...block.matchAll(/(--[a-z0-9-]+):/g)].map((m) => m[1] as string));
    for (const sheet of [css, hostCss]) {
      const referenced = [...sheet.matchAll(/var\((--[a-z0-9-]+)\)/g)]
        .map((m) => m[1] as string)
        .filter((name) => !name.startsWith("--t-") && !name.startsWith("--ui-"));
      for (const name of new Set(referenced)) expect(defined.has(name), name).toBe(true);
      expect(sheet).not.toMatch(/border(?:-top)?:[0-9.]+px/);
      expect(sheet).not.toMatch(/outline:[0-9.]+px/);
    }
    const node = css.match(/\.node \{[^}]*\}/)?.[0] ?? "";
    expect(node).toContain("width:var(--sz-node)");
    expect(node).toContain("margin-left:calc(var(--sz-node) / -2)");
    expect(css).toContain("width:min(var(--sz-card), 42vw)");
  });

  it("defines every theme token the rules reference", () => {
    const defined = new Set(
      [...sharedCss.matchAll(/(--t-[a-z0-9-]+):/g)].map((m) => m[1] as string),
    );
    for (const sheet of [css, hostCss]) {
      const referenced = new Set(
        [...sheet.matchAll(/var\((--t-[a-z0-9-]+)\)/g)].map((m) => m[1] as string),
      );
      for (const name of referenced) expect(defined.has(name), name).toBe(true);
    }
  });

  it("keeps card images inside the card width", () => {
    const wrap = css.match(/\.imgwrap \{[^}]*\}/)?.[0] ?? "";
    expect(wrap).toContain("max-width:100%");
    const frame = css.match(/\.imgframe \{[^}]*\}/)?.[0] ?? "";
    expect(frame).toContain("max-width:100%");
    expect(frame).toContain(`aspect-ratio:${IMAGE_FRAME_MAX_W_PX}/${IMAGE_FRAME_MAX_H_PX}`);
    expect(frame).not.toContain("height:");
    expect(css).toMatch(
      /@media \(orientation: portrait\) \{ flex-direction:column;\n {6}\.imgwrap \{ align-self:center; \} \}/,
    );
  });

  it("stops hit-testing cards once they start leaving", () => {
    expect(css).toMatch(
      /\.cards \{ position:absolute; inset:0; z-index:20; pointer-events:none;\n {2}\.card:not\(\.leaving\) \{ pointer-events:auto; \} \}/,
    );
    expect(css).toMatch(/\.aboutlayer \{[^}]*pointer-events:none;/);
    expect(css).toMatch(
      /\.card \{\n {2}&\.about \{[\s\S]*?\}\n {2}&\.about:not\(\.leaving\) \{ pointer-events:auto; \} \}/,
    );
    const counts = (sheet: string) => {
      const values = [...sheet.matchAll(/pointer-events\s*:\s*([a-z-]+)/gi)].map((m) =>
        (m[1] as string).toLowerCase(),
      );
      return {
        total: values.length,
        auto: values.filter((v) => v === "auto").length,
        onlyAutoNone: values.every((v) => v === "auto" || v === "none"),
      };
    };
    expect(counts(css)).toEqual({ total: 19, auto: 6, onlyAutoNone: true });
    expect(counts(hostCss)).toEqual({ total: 10, auto: 4, onlyAutoNone: true });
    for (const sheet of [css, hostCss]) {
      expect(sheet).not.toMatch(/pointer-events[^;}]*!important/i);
      expect(sheet).not.toMatch(/\ball\s*:/i);
      expect(sheet).not.toContain("/*");
      expect(sheet).not.toContain("\\");
    }
    const autoSelectors = (sheet: string) =>
      [...sheet.matchAll(/pointer-events\s*:\s*auto/gi)]
        .map((m) => {
          const before = sheet.slice(0, m.index);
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
    expect(autoSelectors(css)).toEqual([
      "&.about:not(.leaving)",
      ".aboutbar",
      ".card:not(.leaving)",
      ".hintlink",
      ".licpanel",
      ".node",
    ]);
    expect(autoSelectors(hostCss)).toEqual([
      ".bar",
      ".hintlink",
      ".hoststage .toolbtn, .hoststage .bar, .hoststage .themepanel, .hoststage .feedpanel, .hoststage .bombpanel",
      ".themepanel, .feedpanel, .bombpanel",
    ]);
  });

  it("caps the relay panel height and scrolls it without layout shift", () => {
    const bar = hostCss.match(/\.bar \{[^}]*\}/)?.[0] ?? "";
    expect(bar).toContain("max-height:min(75vh, var(--sz-panel-h))");
    expect(bar).toContain("overflow-y:auto");
    expect(bar).toContain("scrollbar-gutter:stable");
  });
});

describe("built-in theme contrast", () => {
  const tokens = (block: string) =>
    new Map([...block.matchAll(/(--t-[a-z0-9-]+):([^;]+);/g)].map((m) => [m[1], m[2].trim()]));
  const darkBlock = /:host, \.themeroot, \.hoststage \{([\s\S]*?)\}/.exec(sharedCss)?.[1] ?? "";
  const lightBlock =
    /\.themeroot\[data-theme="light"\][^{]*\{([\s\S]*?)\}/.exec(sharedCss)?.[1] ?? "";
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

  it("keeps the background gradient lightness step equal in both built-in themes", () => {
    const step = (block: string) => {
      const stops = [...(tokens(block).get("--t-bg") ?? "").matchAll(/#[0-9a-f]{6}/gi)].map(
        (m) => m[0],
      );
      return hexToOklch(stops[0]).l - hexToOklch(stops[1]).l;
    };
    expect(step(darkBlock)).toBeCloseTo(0.069, 3);
    expect(step(lightBlock)).toBeCloseTo(step(darkBlock), 3);
  });
});
