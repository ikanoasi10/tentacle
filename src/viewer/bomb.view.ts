import { t } from "../core/i18n";
import { withTooltip } from "./tooltip.view";

const SVG_NS = "http://www.w3.org/2000/svg";

const BOMB_PATH =
  "M10.5 21.5a7.5 7.5 0 1 0 0-15 7.5 7.5 0 0 0 0 15z " +
  "M13.8 8.2 16.5 5.5M14.6 10.2l3-1.4-1.4-3-3 1.4 " +
  "M17.6 5.6c.6-1.6 1.8-2.6 3.4-3 M21.5.5v2.4M18.8.8l1.3 1.9M23.5 4.6l-2.2.8M23.8 1.2l-1.8 1.6";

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
  "M3.5 21 .8 10l6 2.2L9.5 2.5l3.2 6.3 4.8-5 .9 8 5.8-.6L21 21z " +
  "M7.3 21 6.2 15l4 1.4 2-4.8 2.7 4.3 3.8-1.5L17.5 21z";

function burstIcon(size: number): SVGElement {
  const el = document.createElementNS(SVG_NS, "svg");
  el.setAttribute("viewBox", "0 0 24 24");
  el.setAttribute("width", String(size));
  el.setAttribute("height", String(size));
  const path = document.createElementNS(SVG_NS, "path");
  path.setAttribute("d", BURST_PATH);
  path.setAttribute("fill", "currentColor");
  path.setAttribute("fill-rule", "evenodd");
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
  armBtn.append(fill, burstIcon(17), label);
  content.append(armBtn);
  pop.append(withTooltip(trigger, t().bomb, "top"), content);
  return { pop, btn, armBtn };
}
