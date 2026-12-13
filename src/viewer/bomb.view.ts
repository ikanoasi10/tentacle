import { t } from "../core/i18n";
import { withTooltip } from "./tooltip.view";

const SVG_NS = "http://www.w3.org/2000/svg";

const BOMB_PATH =
  "M11 20.5a7 7 0 1 0 0-14 7 7 0 0 0 0 14z M15.2 7.4 17.4 5.2 M17.4 5.2c1-1.5 2.2-2.2 3.6-2.2 M21 1v1.2 M18.9 1.6l.7.9 M23.1 1.6l-.7.9";

export function bombIcon(size: number): SVGElement {
  const el = document.createElementNS(SVG_NS, "svg");
  el.setAttribute("viewBox", "0 0 24 24");
  el.setAttribute("width", String(size));
  el.setAttribute("height", String(size));
  const path = document.createElementNS(SVG_NS, "path");
  path.setAttribute("d", BOMB_PATH);
  path.setAttribute("fill", "none");
  path.setAttribute("stroke", "currentColor");
  path.setAttribute("stroke-width", "1.8");
  path.setAttribute("stroke-linecap", "round");
  path.setAttribute("stroke-linejoin", "round");
  el.appendChild(path);
  return el;
}

const BURST_PATH =
  "M12 7.5 15.5 2.5 17 8l5-1-3 4.5 4.5 2-5 2 2.5 5-5-2.5L14 22.5l-2-4.5-2 4.5-2-4.5-5 2.5 2.5-5-5-2 4.5-2-3-4.5 5 1 1.5-5.5z";

function burstIcon(size: number): SVGElement {
  const el = document.createElementNS(SVG_NS, "svg");
  el.setAttribute("viewBox", "0 0 24 24");
  el.setAttribute("width", String(size));
  el.setAttribute("height", String(size));
  const path = document.createElementNS(SVG_NS, "path");
  path.setAttribute("d", BURST_PATH);
  path.setAttribute("fill", "none");
  path.setAttribute("stroke", "currentColor");
  path.setAttribute("stroke-width", "1.8");
  path.setAttribute("stroke-linecap", "round");
  path.setAttribute("stroke-linejoin", "round");
  el.appendChild(path);
  return el;
}

export function bombButtonIcon(): SVGElement {
  return bombIcon(17);
}

export function createBombControl(): {
  pop: HTMLElement;
  btn: HTMLButtonElement;
  armBtn: HTMLButtonElement;
} {
  const pop = document.createElement("ui-popover");
  const trigger = document.createElement("ui-popover-trigger");
  const btn = document.createElement("button");
  btn.className = "toolbtn bombbtn";
  btn.setAttribute("aria-label", t().bomb);
  btn.appendChild(bombButtonIcon());
  trigger.appendChild(btn);
  const content = document.createElement("ui-popover-content");
  content.className = "bombpanel";
  content.setAttribute("side", "top");
  content.setAttribute("align", "start");
  content.setAttribute("side-offset", "8");
  content.setAttribute("container", ".portal-anchor");
  const armBtn = document.createElement("button");
  armBtn.className = "armbtn";
  armBtn.disabled = true;
  const fill = document.createElement("span");
  fill.className = "armfill";
  const label = document.createElement("span");
  label.className = "armlabel";
  label.textContent = t().bombButton;
  armBtn.append(fill, burstIcon(15), label);
  content.append(armBtn);
  pop.append(withTooltip(trigger, t().bomb, "top"), content);
  return { pop, btn, armBtn };
}
