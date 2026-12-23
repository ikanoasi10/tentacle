import { closePanelLabel } from "../core/i18n";

const tipContents = new WeakMap<HTMLElement, HTMLElement>();

export function withTooltip(
  inner: HTMLElement,
  label: string,
  side: string,
  options: { tipClass?: string; container?: string | null } = {},
): HTMLElement {
  const tip = document.createElement("ui-tooltip");
  const tipTrigger = document.createElement("ui-tooltip-trigger");
  tipTrigger.appendChild(inner);
  const content = document.createElement("ui-tooltip-content");
  content.className = options.tipClass ? `tip ${options.tipClass}` : "tip";
  content.setAttribute("side", side);
  const container = options.container === undefined ? ".portal-anchor" : options.container;
  if (container) content.setAttribute("container", container);
  content.textContent = label;
  tip.append(tipTrigger, content);
  tipContents.set(tip, content);
  return tip;
}

export function syncToolButtonLabel(
  btn: HTMLElement,
  label: string,
  open: boolean,
  tip?: Element | null,
) {
  const text = open ? closePanelLabel(label) : label;
  btn.setAttribute("aria-label", text);
  const owner = btn.closest("ui-tooltip") as HTMLElement | null;
  const content = tip ?? (owner ? tipContents.get(owner) : undefined);
  if (content) content.textContent = text;
}
