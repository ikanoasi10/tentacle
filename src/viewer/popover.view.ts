export function createPopover(
  className: string,
  align: string,
): { pop: HTMLElement; trigger: HTMLElement; content: HTMLElement } {
  const pop = document.createElement("ui-popover");
  const trigger = document.createElement("ui-popover-trigger");
  const content = document.createElement("ui-popover-content");
  content.className = className;
  content.setAttribute("side", "bottom");
  content.setAttribute("align", align);
  content.setAttribute("side-offset", "8");
  content.setAttribute("container", ".portal-anchor");
  return { pop, trigger, content };
}
