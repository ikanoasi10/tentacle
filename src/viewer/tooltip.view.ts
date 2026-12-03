export function withTooltip(inner: HTMLElement, label: string, side: string): HTMLElement {
  const tip = document.createElement("ui-tooltip");
  const tipTrigger = document.createElement("ui-tooltip-trigger");
  tipTrigger.appendChild(inner);
  const content = document.createElement("ui-tooltip-content");
  content.className = "tip";
  content.setAttribute("side", side);
  content.setAttribute("container", ".portal-anchor");
  content.textContent = label;
  tip.append(tipTrigger, content);
  return tip;
}
