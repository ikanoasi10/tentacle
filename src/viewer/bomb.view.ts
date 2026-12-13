import { t } from "../core/i18n";
import { bombIcon as bombSvg, burstIcon as burstSvg, iconElement } from "../assets/icons";
import { withTooltip } from "./tooltip.view";

export function bombIcon(size: number): SVGElement {
  return iconElement(bombSvg, size);
}

function burstIcon(size: number): SVGElement {
  return iconElement(burstSvg, size);
}

export function bombButtonIcon(): SVGElement {
  return bombIcon(17);
}

export function createBombControl(): {
  pop: HTMLElement;
  btn: HTMLButtonElement;
  armBtn: HTMLButtonElement;
  armWrap: HTMLElement;
} {
  const pop = document.createElement("ui-popover");
  const trigger = document.createElement("ui-popover-trigger");
  const btn = document.createElement("button");
  btn.className = "toolbtn bombbtn";
  btn.setAttribute("aria-label", t().bomb);
  btn.appendChild(bombButtonIcon());
  const wrap = document.createElement("ui-button");
  wrap.appendChild(btn);
  trigger.appendChild(wrap);
  const content = document.createElement("ui-popover-content");
  content.className = "bombpanel";
  content.setAttribute("side", "top");
  content.setAttribute("align", "start");
  content.setAttribute("side-offset", "8");
  content.setAttribute("container", ".portal-anchor");
  const armBtn = document.createElement("button");
  armBtn.className = "armbtn";
  armBtn.disabled = true;
  const label = document.createElement("span");
  label.className = "armlabel";
  label.textContent = t().bombButton;
  armBtn.append(burstIcon(14), label);
  const armWrap = document.createElement("ui-button");
  armWrap.appendChild(armBtn);
  content.append(armWrap);
  pop.append(withTooltip(trigger, t().bomb, "top"), content);
  return { pop, btn, armBtn, armWrap };
}
