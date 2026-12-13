import {
  dropletIcon,
  iconElement,
  layers1Icon,
  layers2Icon,
  layers3Icon,
  monitorIcon,
  moonIcon,
  paletteIcon,
  sunIcon,
} from "../assets/icons";
import { t } from "../core/i18n";
import { withTooltip } from "./tooltip.view";

export function themeButtonIcon(): SVGElement {
  return iconElement(paletteIcon);
}

const LAYER_ICONS = [layers1Icon, layers2Icon, layers3Icon] as const;

function layerIcon(count: number): SVGElement {
  const wrap = document.createElement("span");
  wrap.innerHTML = LAYER_ICONS[count - 1] ?? layers1Icon;
  return wrap.firstElementChild as SVGElement;
}

const SEGMENT_ITEMS = [
  ["light", "themeLight", sunIcon],
  ["dark", "themeDark", moonIcon],
  ["default", "themeDefault", monitorIcon],
  ["custom", "themeCustom", dropletIcon],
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
  const wrap = document.createElement("ui-button");
  wrap.appendChild(btn);
  trigger.appendChild(wrap);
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
    item.appendChild(iconElement(d, 15));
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
