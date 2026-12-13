import { t } from "../core/i18n";
import { strokeIcon } from "../assets/icons";
import { withTooltip } from "./tooltip.view";

const BOMB_PATH =
  "M9.5 22a7 7 0 1 0 0-14 7 7 0 0 0 0 14z " +
  "M12.8 9.8 15 7.6M13.5 11.8l2.6-1.2-1.2-2.6-2.6 1.2 " +
  "M15.6 8c.2-.8.7-1.4 1.4-1.8 " +
  "M19.5 1.5 20.3 4l2.5-.8-1.6 2.1 2.3 1.2-2.6.6.8 2.5-2.2-1.5-1.5 2.2-.6-2.6-2.6.6 1.6-2.1-2.3-1.2 2.6-.6-.8-2.5 2.2 1.5z";

export function bombIcon(size: number): SVGElement {
  return strokeIcon(BOMB_PATH, size);
}

const BURST_PATH =
  "M2.5 20 1.5 11l5.5 2L9.5 4l3 6 4.5-5 .8 7 5.2-.5L21 20 M8 20l-.5-3.5 2.8.8L12 13.5l1.7 3.8 2.8-.8L16 20";

function burstIcon(size: number): SVGElement {
  return strokeIcon(BURST_PATH, size, 2.2);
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
