import { t } from "../core/i18n";
import { withTooltip } from "./tooltip.view";

const SVG_NS = "http://www.w3.org/2000/svg";

const BOMB_PATH =
  "M9.5 22a7 7 0 1 0 0-14 7 7 0 0 0 0 14z " +
  "M12.8 9.8 15 7.6M13.5 11.8l2.6-1.2-1.2-2.6-2.6 1.2 " +
  "M15.6 8c.2-.8.7-1.4 1.4-1.8 " +
  "M19.5 1.5 20.3 4l2.5-.8-1.6 2.1 2.3 1.2-2.6.6.8 2.5-2.2-1.5-1.5 2.2-.6-2.6-2.6.6 1.6-2.1-2.3-1.2 2.6-.6-.8-2.5 2.2 1.5z";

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
  "M2.5 20 1.5 11l5.5 2L9.5 4l3 6 4.5-5 .8 7 5.2-.5L21 20 M6.5 20 5.8 14.5l3.7 1.2 2-4.7 2.4 4 3.4-1.2.6 4.7 2.6-.3L21 20";

function burstIcon(size: number): SVGElement {
  const el = document.createElementNS(SVG_NS, "svg");
  el.setAttribute("viewBox", "0 0 24 24");
  el.setAttribute("width", String(size));
  el.setAttribute("height", String(size));
  const path = document.createElementNS(SVG_NS, "path");
  path.setAttribute("d", BURST_PATH);
  path.setAttribute("fill", "none");
  path.setAttribute("stroke", "currentColor");
  path.setAttribute("stroke-width", "2.2");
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
  armBtn.append(fill, burstIcon(17), label);
  content.append(armBtn);
  pop.append(withTooltip(trigger, t().bomb, "top"), content);
  return { pop, btn, armBtn };
}
