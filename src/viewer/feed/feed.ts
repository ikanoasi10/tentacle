import { t } from "../../core/i18n";
import { pubkeyColor } from "../../core/pubkey-color";
import type { Settings } from "../settings";
import { createFeedControl, feedButtonIcon } from "./feed.view";

interface FeedDeps {
  root: ShadowRoot;
  settings: Settings;
  save: () => void;
  onChange: () => void;
  onLogin: () => void;
  onLogout: () => void;
  loginEnabled: () => boolean;
  recommendEnabled: () => boolean;
}

export class FeedControl {
  private seg: HTMLElement | null = null;
  private btn: HTMLButtonElement | null = null;
  private open = false;
  private account: HTMLElement | null = null;
  private accountName: HTMLElement | null = null;
  private accountBtn: HTMLButtonElement | null = null;

  constructor(private deps: FeedDeps) {}

  private current(): string {
    if (this.deps.settings.feed === "follow") return "follow";
    if (this.deps.settings.feed === "recommend" && this.deps.recommendEnabled()) return "recommend";
    return "public";
  }

  showLogin() {
    this.refresh();
  }

  refresh() {
    if (this.account)
      this.account.hidden = !this.deps.loginEnabled() || this.current() !== "follow";
    if (this.accountName) this.accountName.hidden = !this.deps.settings.pubkey;
    const nameText = this.accountName?.querySelector("span");
    if (nameText) nameText.textContent = t().loggedIn;
    const keyIcon = this.accountName?.querySelector("svg") as SVGElement | null;
    if (keyIcon && this.deps.settings.pubkey)
      keyIcon.style.color = pubkeyColor(this.deps.settings.pubkey);
    if (this.accountBtn)
      this.accountBtn.textContent = this.deps.settings.pubkey ? t().logoutLabel : t().loginVerb;
    if (this.btn && !this.open) this.btn.replaceChildren(feedButtonIcon(this.current()));
    if (!this.seg) return;
    const seg = this.seg as unknown as { value?: string };
    if (seg.value !== this.current()) seg.value = this.current();
  }

  private setSetting(v: string) {
    if (v === "recommend" && !this.deps.recommendEnabled()) return;
    const changed = v !== this.current();
    this.deps.settings.feed = v === "public" ? undefined : v;
    this.deps.save();
    this.refresh();
    if (changed) this.deps.onChange();
  }

  wire() {
    const bar = this.deps.root.querySelector(".feedbar");
    if (!bar) return;
    const { pop, btn, seg, account, accountName, accountBtn, accountWrap } = createFeedControl(
      this.deps.recommendEnabled(),
    );
    this.account = account;
    this.accountName = accountName;
    this.accountBtn = accountBtn;
    accountWrap.addEventListener("action", () =>
      this.deps.settings.pubkey ? this.deps.onLogout() : this.deps.onLogin(),
    );
    this.btn = btn;
    const sync = () => {
      const v = (seg as unknown as { value?: string }).value;
      if (v === "public" || v === "follow" || v === "recommend") this.setSetting(v);
    };
    pop.addEventListener("openchange", (e) => {
      this.open = (e as CustomEvent).detail.value as boolean;
      this.refresh();
      if (this.open) btn.textContent = "×";
    });
    seg.addEventListener("change", sync);
    seg.addEventListener("input", sync);
    seg.addEventListener("click", () => queueMicrotask(sync));
    bar.appendChild(pop);
    this.seg = seg;
    queueMicrotask(() => this.refresh());
  }
}
