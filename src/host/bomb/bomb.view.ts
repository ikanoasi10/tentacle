import { createToolButton } from "../../ui/tool-button.view";
import { createPopover, type PopoverPlacement } from "../popover.view";
import { t } from "../../core/i18n";
import { bombIcon as bombSvg, burstIcon as burstSvg, iconElement } from "../../assets/icons";
import { withTooltip } from "../../ui/tooltip.view";

export function bombIcon(size: number): SVGElement {
  return iconElement(bombSvg, size);
}

function burstIcon(size: number): SVGElement {
  return iconElement(burstSvg, size);
}

export function bombButtonIcon(): SVGElement {
  return bombIcon(17);
}

export function createBombControl({ align = "start", side = "top" }: PopoverPlacement = {}): {
  pop: HTMLElement;
  btn: HTMLButtonElement;
  armBtn: HTMLButtonElement;
  armWrap: HTMLElement;
} {
  const { pop, trigger, content } = createPopover("bombpanel", align, side);
  const { wrap, btn } = createToolButton("bombbtn", t().bomb, bombButtonIcon());
  trigger.appendChild(wrap);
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
  pop.append(withTooltip(trigger, t().bomb, side, { tipClass: "bombtip" }), content);
  return { pop, btn, armBtn, armWrap };
}
