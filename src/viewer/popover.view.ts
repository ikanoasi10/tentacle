export function createPopover(
  className: string,
  align: "start" | "end",
  side: "bottom" | "top" = "bottom",
): { pop: HTMLElement; trigger: HTMLElement; content: HTMLElement } {
  const pop = document.createElement("ui-popover");
  const trigger = document.createElement("ui-popover-trigger");
  const content = document.createElement("ui-popover-content");
  content.className = className;
  content.setAttribute("side", side);
  content.setAttribute("align", align);
  content.setAttribute("side-offset", "8");
  content.setAttribute("container", ".portal-anchor");
  return { pop, trigger, content };
}
