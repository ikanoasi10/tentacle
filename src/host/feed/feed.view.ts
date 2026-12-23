import { createToolButton } from "../../ui/tool-button.view";
import { createSegmented } from "../segmented.view";
import { createPopover, type PopoverPlacement } from "../popover.view";
import { t } from "../../core/i18n";
import { buzzIcon, globeIcon, iconElement, keyIcon, peopleIcon } from "../../assets/icons";
import { withTooltip } from "../../ui/tooltip.view";

export function feedButtonIcon(feed: string): SVGElement {
  return iconElement(feed === "follow" ? peopleIcon : feed === "buzz" ? buzzIcon : globeIcon);
}

const SEGMENT_ITEMS = [
  ["public", "feedPublic", globeIcon],
  ["follow", "feedFollow", peopleIcon],
  ["buzz", "feedBuzz", buzzIcon],
] as const;

export function createFeedControl(
  buzzEnabled = true,
  followEnabled = true,
  { align = "start", side = "bottom" }: PopoverPlacement = {},
): {
  pop: HTMLElement;
  btn: HTMLButtonElement;
  seg: HTMLElement;
  followItem: HTMLElement;
  account: HTMLElement;
  accountName: HTMLElement;
  accountBtn: HTMLButtonElement;
  accountWrap: HTMLElement;
} {
  const { pop, trigger, content } = createPopover("feedpanel", align, side);
  const { wrap, btn } = createToolButton("feedbtn", t().feed, feedButtonIcon("public"));
  trigger.appendChild(wrap);
  const seg = createSegmented(
    t().feed,
    SEGMENT_ITEMS.filter(([value]) => buzzEnabled || value !== "buzz"),
  );
  const followItem = seg.querySelector('[value="follow"]') as HTMLElement;
  if (!followEnabled) followItem.remove();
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
  pop.appendChild(withTooltip(trigger, t().feed, side, { tipClass: "feedtip" }));
  pop.appendChild(content);
  return {
    pop,
    btn,
    seg,
    followItem,
    account,
    accountName,
    accountBtn,
    accountWrap,
  };
}
