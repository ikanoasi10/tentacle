import { t } from "../core/i18n";
import { withTooltip } from "./tooltip.view";

const SVG_NS = "http://www.w3.org/2000/svg";

const GLOBE_PATH =
  "M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20z M2 12h20 M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z";
const PEOPLE_PATH =
  "M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2 M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8z M22 21v-2a4 4 0 0 0-3-3.87 M16 3.13a4 4 0 0 1 0 7.75";

function icon(d: string, size: number): SVGElement {
  const el = document.createElementNS(SVG_NS, "svg");
  el.setAttribute("viewBox", "0 0 24 24");
  el.setAttribute("aria-hidden", "true");
  el.setAttribute("width", String(size));
  el.setAttribute("height", String(size));
  const path = document.createElementNS(SVG_NS, "path");
  path.setAttribute("d", d);
  path.setAttribute("fill", "none");
  path.setAttribute("stroke", "currentColor");
  path.setAttribute("stroke-width", "1.8");
  path.setAttribute("stroke-linecap", "round");
  path.setAttribute("stroke-linejoin", "round");
  el.appendChild(path);
  return el;
}

export function feedButtonIcon(feed: string): SVGElement {
  return icon(feed === "follow" ? PEOPLE_PATH : GLOBE_PATH, 17);
}

const SEGMENT_ITEMS = [
  ["public", "feedPublic", GLOBE_PATH],
  ["follow", "feedFollow", PEOPLE_PATH],
] as const;

export function createFeedControl(): {
  pop: HTMLElement;
  btn: HTMLButtonElement;
  seg: HTMLElement;
  account: HTMLElement;
  accountName: HTMLElement;
  accountBtn: HTMLButtonElement;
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
    item.appendChild(icon(d, 15));
    seg.appendChild(item);
  });
  const account = document.createElement("div");
  account.className = "feedaccount";
  account.hidden = true;
  const accountName = document.createElement("span");
  accountName.className = "feedaccount-name";
  accountName.innerHTML = `<svg viewBox="0 0 24 24" width="13" height="13" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="8" cy="15" r="4.5"/><path d="m11.2 11.8 8.3-8.3M16 7l3 3M13.5 9.5l2.5 2.5"/></svg><span></span>`;
  const accountBtn = document.createElement("button");
  accountBtn.className = "hintlink";
  account.append(accountName, accountBtn);
  content.append(seg, account);
  pop.appendChild(withTooltip(trigger, t().feed, "bottom"));
  pop.appendChild(content);
  return { pop, btn, seg: seg as unknown as HTMLElement, account, accountName, accountBtn };
}
