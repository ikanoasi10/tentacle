import { t } from "../core/i18n";
import { globeIcon, iconElement, peopleIcon } from "../assets/icons";
import { withTooltip } from "./tooltip.view";

export function feedButtonIcon(feed: string): SVGElement {
  return iconElement(feed === "follow" ? peopleIcon : globeIcon);
}

const SEGMENT_ITEMS = [
  ["public", "feedPublic", globeIcon],
  ["follow", "feedFollow", peopleIcon],
] as const;

export function createFeedControl(): {
  pop: HTMLElement;
  btn: HTMLButtonElement;
  seg: HTMLElement;
} {
  const pop = document.createElement("ui-popover");
  const trigger = document.createElement("ui-popover-trigger");
  const btn = document.createElement("button");
  btn.className = "toolbtn feedbtn";
  btn.setAttribute("aria-label", t().feed);
  btn.appendChild(feedButtonIcon("public"));
  trigger.appendChild(btn);
  const content = document.createElement("ui-popover-content");
  content.className = "feedpanel";
  content.setAttribute("side", "bottom");
  content.setAttribute("align", "start");
  content.setAttribute("side-offset", "8");
  content.setAttribute("container", ".portal-anchor");
  const seg = document.createElement("ui-segmented-control");
  seg.setAttribute("aria-label", t().feed);
  SEGMENT_ITEMS.forEach(([value, labelKey, d]) => {
    const label = t()[labelKey];
    const item = document.createElement("ui-segmented-control-item");
    item.setAttribute("value", value);
    item.setAttribute("aria-label", label);
    item.title = label;
    item.appendChild(iconElement(d, 15));
    seg.appendChild(item);
  });
  content.appendChild(seg);
  pop.appendChild(withTooltip(trigger, t().feed, "bottom"));
  pop.appendChild(content);
  return { pop, btn, seg: seg as unknown as HTMLElement };
}
