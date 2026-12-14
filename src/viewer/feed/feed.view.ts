import { createToolButton } from "../tool-button.view";
import { createSegmented } from "../segmented.view";
import { createPopover } from "../popover.view";
import { t } from "../../core/i18n";
import { globeIcon, iconElement, keyIcon, peopleIcon, sparklesIcon } from "../../assets/icons";
import { withTooltip } from "../tooltip.view";

export function feedButtonIcon(feed: string): SVGElement {
  return iconElement(
    feed === "follow" ? peopleIcon : feed === "recommend" ? sparklesIcon : globeIcon,
  );
}

const SEGMENT_ITEMS = [
  ["public", "feedPublic", globeIcon],
  ["follow", "feedFollow", peopleIcon],
  ["recommend", "feedRecommend", sparklesIcon],
] as const;

export function createFeedControl(recommendEnabled = true): {
  pop: HTMLElement;
  btn: HTMLButtonElement;
  seg: HTMLElement;
  account: HTMLElement;
  accountName: HTMLElement;
  accountBtn: HTMLButtonElement;
} {
  const { pop, trigger, content } = createPopover("feedpanel", "start");
  const { wrap, btn } = createToolButton("feedbtn", t().feed, feedButtonIcon("public"));
  trigger.appendChild(wrap);
  const seg = createSegmented(
    t().feed,
    SEGMENT_ITEMS.filter(([value]) => recommendEnabled || value !== "recommend"),
  );
  const account = document.createElement("div");
  account.className = "feedaccount";
  account.hidden = true;
  const accountName = document.createElement("span");
  accountName.className = "feedaccount-name";
  accountName.innerHTML =
    keyIcon.replace('width="17" height="17"', 'width="13" height="13"') + "<span></span>";
  const accountBtn = document.createElement("button");
  accountBtn.className = "hintlink";
  const accountWrap = document.createElement("ui-button");
  accountWrap.appendChild(accountBtn);
  account.append(accountName, accountWrap);
  content.append(seg, account);
  pop.appendChild(withTooltip(trigger, t().feed, "bottom"));
  pop.appendChild(content);
  return {
    pop,
    btn,
    seg,
    account,
    accountName,
    accountBtn,
    accountWrap,
  };
}
