import { t } from "../../core/i18n";
import { pubkeyColor } from "../../core/pubkey-color";
import type { PopoverPlacement } from "../popover.view";
import type { Settings } from "../settings";
import { syncToolButtonLabel } from "../../ui/tooltip.view";
import { createFeedControl, feedButtonIcon } from "./feed.view";

interface FeedDeps {
  root: ShadowRoot;
  settings: Settings;
  save: () => void;
  onChange: () => void;
  onLogin: () => void;
  onLogout: () => void;
  showLogin: () => boolean;
  buzzEnabled: () => boolean;
  clearing?: () => boolean;
  placement?: PopoverPlacement;
}

export class FeedControl {
  private seg: HTMLElement | null = null;
  private pop: HTMLElement | null = null;
  private followItem: HTMLElement | null = null;
  private btn: HTMLButtonElement | null = null;
  private open = false;
  private account: HTMLElement | null = null;
  private accountName: HTMLElement | null = null;
  private accountBtn: HTMLButtonElement | null = null;
  private accountWrap: HTMLElement | null = null;

  constructor(private deps: FeedDeps) {}

  private followEnabled(): boolean {
    return this.deps.showLogin() || !!this.deps.settings.pubkey;
  }

  private current(): string {
    if (this.deps.settings.feed === "follow" && this.followEnabled()) return "follow";
    if (this.deps.settings.feed === "buzz" && this.deps.buzzEnabled()) return "buzz";
    return "public";
  }

  refresh() {
    const hasKey = !!this.deps.settings.pubkey;
    const loginRow = this.deps.showLogin() && this.current() === "follow";
    if (this.account) this.account.hidden = !(hasKey || loginRow);
    if (this.accountName) this.accountName.hidden = !hasKey;
    if (this.accountWrap)
      this.accountWrap.hidden = !(this.deps.showLogin() && (hasKey || loginRow));
    const nameText = this.accountName?.querySelector("span");
    if (nameText) nameText.textContent = t().loggedIn;
    const keyIcon = this.accountName?.querySelector("svg") as SVGElement | null;
    if (keyIcon && this.deps.settings.pubkey)
      keyIcon.style.color = pubkeyColor(this.deps.settings.pubkey);
    if (this.accountBtn)
      this.accountBtn.textContent = this.deps.settings.pubkey ? t().logoutLabel : t().loginVerb;
    if (this.btn && !this.open) this.btn.replaceChildren(feedButtonIcon(this.current()));
    if (!this.seg) return;
    if (this.followItem) {
      if (this.followEnabled() && !this.followItem.isConnected)
        this.seg.insertBefore(this.followItem, this.seg.querySelector('[value="buzz"]'));
      if (!this.followEnabled()) this.followItem.remove();
    }
    if (this.pop)
      this.pop.hidden = this.seg.querySelectorAll("ui-segmented-control-item").length <= 1;
    const seg = this.seg as unknown as { value?: string };
    if (seg.value !== this.current()) seg.value = this.current();
  }

  private setSetting(v: string) {
    if (this.deps.clearing?.()) {
      this.refresh();
      throw new Error("tentacle-viewer: feed is not editable while clearing local data");
    }
    if (v === "buzz" && !this.deps.buzzEnabled())
      throw new Error("tentacle-viewer: buzz feed is not available");
    if (v === "follow" && !this.followEnabled())
      throw new Error("tentacle-viewer: follow feed is not available");
    const changed = v !== (this.deps.settings.feed ?? "public");
    this.deps.settings.feed = v === "follow" || v === "buzz" ? v : undefined;
    this.deps.save();
    this.refresh();
    if (changed) this.deps.onChange();
  }

  wire() {
    const bar = this.deps.root.querySelector(".feedbar");
    if (!bar) return;
    const { pop, btn, seg, followItem, account, accountName, accountBtn, accountWrap } =
      createFeedControl(this.deps.buzzEnabled(), this.followEnabled(), this.deps.placement);
    this.followItem = followItem;
    this.pop = pop;
    pop.hidden = seg.querySelectorAll("ui-segmented-control-item").length <= 1;
    this.account = account;
    this.accountName = accountName;
    this.accountBtn = accountBtn;
    this.accountWrap = accountWrap;
    accountWrap.addEventListener("action", () => {
      if (this.deps.clearing?.())
        throw new Error(
          "tentacle-viewer: login and logout are not available while clearing local data",
        );
      if (accountWrap.hidden)
        throw new Error("tentacle-viewer: login and logout are not available");
      if (this.deps.settings.pubkey) this.deps.onLogout();
      else this.deps.onLogin();
    });
    this.btn = btn;
    const sync = () => {
      const v = (seg as unknown as { value?: string }).value;
      if (v === "public" || v === "follow" || v === "buzz") this.setSetting(v);
    };
    pop.addEventListener("openchange", (e) => {
      this.open = (e as CustomEvent).detail.value as boolean;
      this.refresh();
      if (this.open) btn.textContent = "×";
      syncToolButtonLabel(btn, t().feed, this.open);
    });
    seg.addEventListener("change", sync);
    seg.addEventListener("input", sync);
    seg.addEventListener("click", () => queueMicrotask(sync));
    bar.appendChild(pop);
    this.seg = seg;
    queueMicrotask(() => this.refresh());
  }
}
