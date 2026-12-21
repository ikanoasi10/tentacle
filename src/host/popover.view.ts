export const POPOVER_ALIGNS = ["start", "end"] as const;
export const POPOVER_SIDES = ["bottom", "top"] as const;

export type PopoverAlign = (typeof POPOVER_ALIGNS)[number];
export type PopoverSide = (typeof POPOVER_SIDES)[number];

export interface PopoverPlacement {
  align?: PopoverAlign;
  side?: PopoverSide;
}

export function createPopover(
  className: string,
  align: PopoverAlign,
  side: PopoverSide,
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
