const SVG_NS = "http://www.w3.org/2000/svg";

function themeButtonIcon(): SVGElement {
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("width", "17");
  svg.setAttribute("height", "17");
  const circle = document.createElementNS(SVG_NS, "circle");
  circle.setAttribute("cx", "12");
  circle.setAttribute("cy", "12");
  circle.setAttribute("r", "8");
  circle.setAttribute("fill", "none");
  circle.setAttribute("stroke", "currentColor");
  circle.setAttribute("stroke-width", "1.6");
  const half = document.createElementNS(SVG_NS, "path");
  half.setAttribute("d", "M12 4a8 8 0 0 1 0 16z");
  half.setAttribute("fill", "currentColor");
  svg.appendChild(circle);
  svg.appendChild(half);
  return svg;
}

function segmentIcon(d: string): SVGElement {
  const el = document.createElementNS(SVG_NS, "svg");
  el.setAttribute("viewBox", "0 0 24 24");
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

const SEGMENT_ITEMS = [
  [
    "light",
    "ライト",
    "M12 8.5a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7z M12 2.5v2.2 M12 19.3v2.2 M4.6 4.6l1.6 1.6 M17.8 17.8l1.6 1.6 M2.5 12h2.2 M19.3 12h2.2 M4.6 19.4l1.6-1.6 M17.8 6.2l1.6-1.6",
  ],
  ["dark", "ダーク", "M19.5 14.5A7.5 7.5 0 1 1 9.5 4.5a6 6 0 0 0 10 10z"],
  ["default", "デフォルト", "M3.5 5h17v11h-17z M9.5 20.5h5 M12 16v4.5"],
  ["custom", "カスタム", "M12 3.2c2.8 3.8 5.8 7 5.8 9.8a5.8 5.8 0 1 1-11.6 0c0-2.8 3-6 5.8-9.8z"],
] as const;

export function createThemeControl(): {
  pop: HTMLElement;
  seg: HTMLElement;
  customBox: HTMLElement;
  inputs: Record<"bg" | "surface" | "accent", HTMLInputElement>;
} {
  const pop = document.createElement("ui-popover");
  const trigger = document.createElement("ui-popover-trigger");
  const btn = document.createElement("button");
  btn.className = "toolbtn themebtn";
  btn.title = "テーマ";
  btn.appendChild(themeButtonIcon());
  trigger.appendChild(btn);
  const content = document.createElement("ui-popover-content");
  content.className = "themepanel";
  content.setAttribute("side", "bottom");
  content.setAttribute("align", "end");
  content.setAttribute("side-offset", "8");
  content.setAttribute("container", ".portal-anchor");
  const seg = document.createElement("ui-segmented-control");
  for (const [value, label, d] of SEGMENT_ITEMS) {
    const item = document.createElement("ui-segmented-control-item");
    item.setAttribute("value", value);
    item.setAttribute("aria-label", label);
    item.title = label;
    item.appendChild(segmentIcon(d));
    seg.appendChild(item);
  }
  const customBox = document.createElement("div");
  customBox.className = "customtheme";
  customBox.hidden = true;
  const inputs = {} as Record<"bg" | "surface" | "accent", HTMLInputElement>;
  for (const [key, label, d] of [
    [
      "bg",
      "背景",
      "M4 5.5h16v13H4z M4 16.5l4.5-4.5 3.5 3.5 3-2.5 5 3.5 M15.8 9.2a1.6 1.6 0 1 0 0-3.2 1.6 1.6 0 0 0 0 3.2z",
    ],
    [
      "surface",
      "カード",
      "M4.5 6h15A1.5 1.5 0 0 1 21 7.5v9a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 16.5v-9A1.5 1.5 0 0 1 4.5 6z M3 10.5h18",
    ],
    [
      "accent",
      "アクセント",
      "M12 3.2c2.8 3.8 5.8 7 5.8 9.8a5.8 5.8 0 1 1-11.6 0c0-2.8 3-6 5.8-9.8z",
    ],
  ] as const) {
    const row = document.createElement("label");
    row.className = "customrow";
    row.title = label;
    const span = document.createElement("span");
    span.appendChild(segmentIcon(d));
    const input = document.createElement("input");
    input.type = "color";
    input.setAttribute("aria-label", label);
    inputs[key] = input;
    row.appendChild(span);
    row.appendChild(input);
    customBox.appendChild(row);
  }
  content.appendChild(seg);
  content.appendChild(customBox);
  pop.appendChild(trigger);
  pop.appendChild(content);
  return { pop, seg: seg as unknown as HTMLElement, customBox, inputs };
}
