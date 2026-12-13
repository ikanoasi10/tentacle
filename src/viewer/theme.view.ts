import { t } from "../core/i18n";
import { withTooltip } from "./tooltip.view";

const SVG_NS = "http://www.w3.org/2000/svg";

export function themeButtonIcon(): SVGElement {
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("width", "17");
  svg.setAttribute("height", "17");
  const body = document.createElementNS(SVG_NS, "path");
  body.setAttribute(
    "d",
    "M12 3.5c5 0 8.5 3.4 8.5 7.8 0 3.2-2.3 5.2-5.2 5.2h-2.1c-1.5 0-2.4 1-2 2.3.3 1-.5 2-1.7 2C5.7 20.8 3.5 17.3 3.5 12.6 3.5 7.6 7.3 3.5 12 3.5z",
  );
  body.setAttribute("fill", "none");
  body.setAttribute("stroke", "currentColor");
  body.setAttribute("stroke-width", "1.6");
  body.setAttribute("stroke-linejoin", "round");
  svg.appendChild(body);
  const hole = document.createElementNS(SVG_NS, "circle");
  hole.setAttribute("cx", "8");
  hole.setAttribute("cy", "15.5");
  hole.setAttribute("r", "1.7");
  hole.setAttribute("fill", "none");
  hole.setAttribute("stroke", "currentColor");
  hole.setAttribute("stroke-width", "1.4");
  svg.appendChild(hole);
  (
    [
      [8.2, 8.2],
      [13, 7.2],
      [16.8, 10],
    ] as const
  ).forEach(([cx, cy]) => {
    const dot = document.createElementNS(SVG_NS, "circle");
    dot.setAttribute("cx", String(cx));
    dot.setAttribute("cy", String(cy));
    dot.setAttribute("r", "1.5");
    dot.setAttribute("fill", "currentColor");
    svg.appendChild(dot);
  });
  return svg;
}

function segmentIcon(d: string): SVGElement {
  const el = document.createElementNS(SVG_NS, "svg");
  el.setAttribute("viewBox", "0 0 24 24");
  el.setAttribute("aria-hidden", "true");
  el.setAttribute("width", "15");
  el.setAttribute("height", "15");
  const path = document.createElementNS(SVG_NS, "path");
  path.setAttribute("d", d);
  path.setAttribute("fill", "none");
  path.setAttribute("stroke", "currentColor");
  path.setAttribute("stroke-width", "1.8");
  path.setAttribute("stroke-linecap", "round");
  path.setAttribute("stroke-linejoin", "round");
  el.appendChild(path);
  return el;
}

function layerIcon(count: number): SVGElement {
  const el = document.createElementNS(SVG_NS, "svg");
  el.setAttribute("viewBox", "0 0 36 24");
  el.setAttribute("aria-hidden", "true");
  el.setAttribute("width", "22");
  el.setAttribute("height", "15");
  const y0 = 7 - 1.75 * (count - 1);
  const sheet = `M12 ${y0}l8.5 5-8.5 5-8.5-5z`;
  const fill = document.createElementNS(SVG_NS, "path");
  fill.setAttribute("d", sheet);
  fill.setAttribute("fill", "currentColor");
  el.appendChild(fill);
  const outlines = [
    sheet,
    ...Array.from({ length: Math.max(0, count - 1) }, (_, i) => {
      const k = i + 1;
      return `M3.5 ${y0 + 5 + 3.5 * k}l8.5 5 8.5-5`;
    }),
  ];
  outlines.forEach((d) => {
    const path = document.createElementNS(SVG_NS, "path");
    path.setAttribute("d", d);
    path.setAttribute("fill", "none");
    path.setAttribute("stroke", "currentColor");
    path.setAttribute("stroke-width", "1.8");
    path.setAttribute("stroke-linecap", "round");
    path.setAttribute("stroke-linejoin", "round");
    el.appendChild(path);
  });
  const num = document.createElementNS(SVG_NS, "text");
  num.setAttribute("x", "28");
  num.setAttribute("y", "12.5");
  num.setAttribute("font-size", "13");
  num.setAttribute("fill", "currentColor");
  num.setAttribute("text-anchor", "middle");
  num.setAttribute("dominant-baseline", "central");
  num.textContent = String(count);
  el.appendChild(num);
  return el;
}

const SEGMENT_ITEMS = [
  [
    "light",
    "themeLight",
    "M12 8.5a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7z M12 2.5v2.2 M12 19.3v2.2 M4.6 4.6l1.6 1.6 M17.8 17.8l1.6 1.6 M2.5 12h2.2 M19.3 12h2.2 M4.6 19.4l1.6-1.6 M17.8 6.2l1.6-1.6",
  ],
  ["dark", "themeDark", "M19.5 14.5A7.5 7.5 0 1 1 9.5 4.5a6 6 0 0 0 10 10z"],
  ["default", "themeDefault", "M3.5 5h17v11h-17z M9.5 20.5h5 M12 16v4.5"],
  [
    "custom",
    "themeCustom",
    "M12 3.2c2.8 3.8 5.8 7 5.8 9.8a5.8 5.8 0 1 1-11.6 0c0-2.8 3-6 5.8-9.8z",
  ],
] as const;

export function createThemeControl(): {
  pop: HTMLElement;
  btn: HTMLButtonElement;
  seg: HTMLElement;
  customBox: HTMLElement;
  inputs: Record<"bg" | "surface" | "accent", HTMLInputElement>;
} {
  const pop = document.createElement("ui-popover");
  const trigger = document.createElement("ui-popover-trigger");
  const btn = document.createElement("button");
  btn.className = "toolbtn themebtn";
  btn.setAttribute("aria-label", t().theme);
  btn.appendChild(themeButtonIcon());
  trigger.appendChild(btn);
  const content = document.createElement("ui-popover-content");
  content.className = "themepanel";
  content.setAttribute("side", "bottom");
  content.setAttribute("align", "end");
  content.setAttribute("side-offset", "8");
  content.setAttribute("container", ".portal-anchor");
  const seg = document.createElement("ui-segmented-control");
  seg.setAttribute("aria-label", t().theme);
  SEGMENT_ITEMS.forEach(([value, labelKey, d]) => {
    const label = t()[labelKey];
    const item = document.createElement("ui-segmented-control-item");
    item.setAttribute("value", value);
    item.setAttribute("aria-label", label);
    item.title = label;
    item.appendChild(segmentIcon(d));
    seg.appendChild(item);
  });
  const customBox = document.createElement("div");
  customBox.className = "customtheme";
  customBox.hidden = true;
  const inputs = {} as Record<"bg" | "surface" | "accent", HTMLInputElement>;
  (
    [
      ["accent", "colorAccent", 3],
      ["surface", "colorSurface", 2],
      ["bg", "colorBg", 1],
    ] as const
  ).forEach(([key, labelKey, count]) => {
    const label = t()[labelKey];
    const row = document.createElement("label");
    row.className = "customrow";
    row.title = label;
    const span = document.createElement("span");
    span.appendChild(layerIcon(count));
    const input = document.createElement("input");
    input.type = "color";
    input.setAttribute("aria-label", label);
    inputs[key] = input;
    row.appendChild(span);
    row.appendChild(input);
    customBox.appendChild(row);
  });
  content.appendChild(seg);
  content.appendChild(customBox);
  pop.appendChild(withTooltip(trigger, t().theme, "bottom"));
  pop.appendChild(content);
  return { pop, btn, seg: seg as unknown as HTMLElement, customBox, inputs };
}
