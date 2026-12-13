import "@ui-sdk/web/accordion";
import "@ui-sdk/web/avatar";
import "@ui-sdk/web/button";
import "@ui-sdk/web/input";
import "@ui-sdk/web/popover";
import "@ui-sdk/web/progress";
import "@ui-sdk/web/segmented-control";
import "@ui-sdk/web/switch";
import "@ui-sdk/web/tooltip";
import { Aggregator } from "../core/aggregator";
import { reactionTargetId } from "../core/reactions";
import { locale, resolveLocale, setLocale, t } from "../core/i18n";
import type { PoolLike } from "../core/pool";
import { AboutControl } from "./about/about";
import { CardStage } from "./cards/cards";
import { NodeControl } from "./nodes/nodes";
import { toolbarRelayIcon } from "./nodes/nodes.view";
import { SettingsPanel } from "./panel/panel";
import { type BootScreen, startBootScreen } from "./boot";
import { shellHtml } from "./shell.view";

import { loadSettings, onRelays, persistedSettings, type HostConfig } from "./settings";
import { pixelShiftOffset } from "./stage";
import { ProfileStore, RelayListStore } from "../core/stores";
import { normalizeRelayUrl, pubkeyFromBech32 } from "../core/text";
import { BombControl } from "./bomb/bomb";
import { browserFlavor } from "./browser-flavor";
import type { ViewerFlavor } from "./flavor";
import { licenses } from "./licenses.generated";
import { FeedControl } from "./feed/feed";
import { IdentityControl } from "./identity";
import { ProfileControl } from "./profiles/profiles";
import { ThemeControl } from "./theme/theme";
import { keepScreenAwake } from "./wake-lock";

import {
  BOOT_MAX_MS,
  AGGREGATION_WINDOW_MS,
  EGG_FADE_MS,
  EGG_MESSAGE_MS,
  MAX_CARDS,
  PIXEL_SHIFT_MS,
  RESUME_DROP_AFTER_MS,
  SETTINGS_KEY,
} from "../constants";

const activeViewer: { current: TentacleViewer | null } = { current: null };

export class TentacleViewer extends HTMLElement {
  private root = this.attachShadow({ mode: "open" });
  private settings = loadSettings();
  private stored = loadSettings();
  private host: HostConfig = {};
  private flavor: ViewerFlavor;
  private pool: PoolLike;
  private aggregator = new Aggregator(AGGREGATION_WINDOW_MS);
  private profiles = new ProfileStore();
  private relayLists = new RelayListStore();
  private profileControl = new ProfileControl({
    profiles: this.profiles,
    relayLists: this.relayLists,
    pool: () => this.pool,
    directProfileFetch: () => this.flavor.directProfileFetch,
    relays: () => onRelays(this.settings),
  });
  private panel: SettingsPanel;
  private identity: IdentityControl;
  private inert = false;
  private theme: ThemeControl | null = null;
  private feed: FeedControl | null = null;
  private bomb: BombControl | null = null;
  private about: AboutControl | null = null;
  private eggOn = false;
  private relayPopOpen = false;
  private eggTimer: number | null = null;
  private eggSwapTimer: number | null = null;
  private eggIndex = -1;
  private nodeControl = new NodeControl({
    root: () => this.root,
    stage: () => this.stage,
    settings: () => this.settings,
    relayCount: () => onRelays(this.settings).length,
    pokeEdges: () => this.cardStage.pokeEdges(true),
    save: () => this.save(),
  });
  private cardStage!: CardStage;
  private stage!: HTMLElement;
  private svg!: SVGSVGElement;
  private pixelShiftTimer: number | null = null;
  private pixelShiftStep = 0;
  private resizeObs: ResizeObserver | null = null;
  private live = false;
  private loginEnabled = false;
  private stopWakeLock: (() => void) | null = null;
  private langObs: MutationObserver | null = null;
  private boot: BootScreen | null = null;
  private bootShown = false;
  private loaderTimer: number | undefined;

  constructor(flavor: ViewerFlavor = browserFlavor) {
    super();
    this.flavor = flavor;
    this.pool = flavor.createPool();
    this.panel = new SettingsPanel({
      root: this.root,
      settings: this.settings,
      pool: this.pool,
      addRelay: (url, manual) => this.addRelay(url, manual),
      removeRelay: (url) => this.removeRelay(url),
      importRelays: () => this.identity.importRelays(),
      beginImport: () => this.identity.beginImport(),
      save: () => this.save(),
      readOnly: () => !!this.host.relays,
    });
    this.identity = new IdentityControl({
      settings: this.settings,
      pool: this.pool,
      relayLists: this.relayLists,
      save: () => this.save(),
      addRelay: (url, manual) => this.addRelay(url, manual),
      retainAuthors: (authors) => this.cardStage.retainAuthors(authors),
      dropBacklog: () => this.aggregator.dropBacklog(),
      onImportBusy: (busy) => this.setImportLoader(busy),
    });
  }

  private setImportLoader(busy: boolean) {
    const loader = this.root.querySelector<HTMLElement>(".loader");
    if (!loader) return;
    window.clearTimeout(this.loaderTimer);
    loader.hidden = !busy;
    if (busy) {
      this.loaderTimer = window.setTimeout(() => {
        loader.hidden = true;
      }, BOOT_MAX_MS);
    }
  }

  connectedCallback() {
    if (activeViewer.current && activeViewer.current !== this) {
      this.inert = true;
      console.warn("tentacle-viewer: only one viewer per page; this element stays inert");
      return;
    }
    activeViewer.current = this;
    this.inert = false;
    setLocale(resolveLocale(this));
    this.readAttributes();
    this.startControls();
    this.theme.resolve();
    this.render();
    if (this.bootShown) {
      this.root.querySelector(".boot")?.remove();
    } else {
      this.bootShown = true;
      this.boot = startBootScreen(this.root);
    }
    this.wire();
    this.theme.wire();
    this.feed?.wire();
    this.bomb?.wire();
    this.pool.setRelays(onRelays(this.settings));
    this.identity.applyFeed();
    this.updateEmpty();
    this.cardStage.start();
    this.boot?.finish(
      Promise.all([
        this.profiles.ready(),
        this.relayLists.ready(),
        (this.flavor.bootReady ?? Promise.resolve()).then(() => this.identity.whenImportSettled()),
      ]),
    );
    this.startObservers();
    this.live = true;
  }

  private readAttributes() {
    const themeAttr = this.getAttribute("theme");
    if (themeAttr) this.host.theme = themeAttr;
    const attr = this.getAttribute("relays");
    if (attr) {
      const urls = attr
        .split(",")
        .map((s) => normalizeRelayUrl(s))
        .filter((u): u is string => !!u);
      this.host.relays = [...new Set(urls)].map((url) => ({ url, on: true }));
      this.settings.relays = this.host.relays.map((r) => ({ ...r }));
    }
    const pkAttr = this.getAttribute("pubkey")?.trim();
    if (pkAttr) {
      const pk = /^[0-9a-f]{64}$/.test(pkAttr) ? pkAttr : pubkeyFromBech32(pkAttr);
      if (pk) {
        this.host.pubkey = pk;
        if (pk !== this.settings.pubkey) {
          this.settings.pubkey = pk;
          delete this.settings.followees;
        }
      }
    }
  }

  private startControls() {
    this.bomb = new BombControl({
      root: this.root,
      onClear: () => void this.clearLocalData(),
    });
    this.feed = new FeedControl({
      root: this.root,
      settings: this.settings,
      save: () => this.save(),
      onChange: () => {
        this.identity.applyFeed();
        this.updateEmpty();
      },
      onLogin: () => this.panel.launchLogin(),
      onLogout: () => {
        this.identity.clearPubkey();
        this.settings.feed = undefined;
        this.save();
        this.identity.applyFeed();
        this.feed?.refresh();
        this.updateEmpty();
      },
    });
    this.theme = new ThemeControl({
      host: this,
      root: this.root,
      settings: this.settings,
      save: () => this.save(),
      override: this.host.theme,
    });
    this.theme.start();
    this.syncWakeLock();
    this.startPixelShift();
    document.addEventListener("visibilitychange", this.onVisibility);
    if (document.hidden) this.hiddenAt = Date.now();
  }

  private startPixelShift() {
    this.pixelShiftTimer = window.setInterval(() => {
      if (document.hidden) return;
      this.pixelShiftStep += 1;
      const offset = pixelShiftOffset(this.pixelShiftStep);
      this.stage.style.transform = `translate(${offset.x}px, ${offset.y}px)`;
    }, PIXEL_SHIFT_MS);
  }

  private stopPixelShift() {
    if (this.pixelShiftTimer !== null) window.clearInterval(this.pixelShiftTimer);
    this.pixelShiftTimer = null;
  }

  private startObservers() {
    this.resizeObs = new ResizeObserver(() => {
      this.nodeControl.placeAll();
      this.cardStage.pokeEdges(true);
    });
    this.resizeObs.observe(this.stage);
    this.langObs = new MutationObserver(() => this.refreshLocale());
    this.langObs.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["lang"],
    });
  }

  static observedAttributes = ["lang"];

  attributeChangedCallback() {
    this.refreshLocale();
  }

  private refreshLocale() {
    if (!this.live || this.inert) return;
    const next = resolveLocale(this);
    if (next === locale()) return;
    setLocale(next);
    this.disconnectedCallback();
    this.connectedCallback();
  }

  disconnectedCallback() {
    if (this.inert) return;
    if (activeViewer.current === this) activeViewer.current = null;
    this.live = false;
    this.loginEnabled = false;
    this.langObs?.disconnect();
    this.langObs = null;
    window.clearTimeout(this.loaderTimer);
    this.boot?.stop();
    this.boot = null;
    this.identity.stop();
    this.stopPixelShift();
    this.stopEggTimers();
    this.cardStage?.stop();
    this.theme?.stop();
    this.stopWakeLock?.();
    this.stopWakeLock = null;
    document.removeEventListener("visibilitychange", this.onVisibility);
    this.resizeObs?.disconnect();
    this.pool.setRelays([]);
  }

  private hiddenAt = 0;
  private onVisibility = () => {
    if (document.hidden) {
      this.hiddenAt = Date.now();
      return;
    }
    if (this.hiddenAt && Date.now() - this.hiddenAt >= RESUME_DROP_AFTER_MS)
      this.aggregator.dropBacklog();
    this.hiddenAt = 0;
  };

  private save() {
    const persisted = persistedSettings(this.settings, this.host, this.stored);
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(persisted));
      this.stored = persisted;
    } catch {}
    this.updateReactionTargets();
  }

  private updateReactionTargets() {
    if (!this.cardStage || !this.pool) return;
    this.pool.setReactionTargets(
      this.settings.dataSaver
        ? []
        : [...this.cardStage.displayedIds(), ...this.aggregator.queuedIds()],
    );
  }

  private render() {
    this.root.innerHTML = shellHtml(
      this.flavor.emptyHint ? t().emptyHint : "",
      this.flavor.relayListOnly,
    );
    this.stage = this.root.querySelector(".stage") as HTMLElement;
    if (this.flavor.hosted) this.stage.classList.add("hosted");
    if (this.flavor.stored) this.stage.classList.add("stored");
    if (this.host.relays) {
      this.stage.classList.add("relays-fixed");
      this.root.querySelector(".import")?.remove();
    }
    this.svg = this.root.querySelector("svg.edges") as unknown as SVGSVGElement;
    this.cardStage = this.createCardStage();
    this.about = new AboutControl(
      this.root,
      () => this.toggleEgg(),
      () => this.eggOn,
      licenses,
      this.flavor.openExternal,
      this.flavor.buildLabel,
    );
    this.about.wire();
    this.wireRelayPopover();
    this.panel.renderChips();
    this.panel.wireImport();
    this.panel.wireSaver();
    onRelays(this.settings).forEach((url) => this.nodeControl.mount(url));
  }

  private createCardStage() {
    return new CardStage({
      root: this.root,
      stage: this.stage,
      svg: this.svg,
      profiles: this.profiles,
      aggregator: this.aggregator,
      authorRelays: (pubkey) => {
        const rec = this.relayLists.get(pubkey);
        return rec ? new Set(rec.relays) : null;
      },
      ownRelays: () => new Set(onRelays(this.settings)),
      dataSaver: () => !!this.settings.dataSaver,
      nodeCenter: (url) => this.nodeControl.center(url),
      markDeliveredBy: (deliveredBy) => this.nodeControl.markDeliveredBy(deliveredBy),
      pulseNode: (url) => this.nodeControl.pulse(url),
      onCardsChanged: () => {
        this.updateEmpty();
        this.updateReactionTargets();
      },
      resolveImage: this.flavor.resolveImage,
    });
  }

  private wireRelayPopover() {
    const pop = this.root.querySelector("ui-popover") as HTMLElement;
    pop.addEventListener("openchange", (e) => {
      const btn = pop.querySelector(".toolbtn") as HTMLElement;
      const open = (e as CustomEvent).detail.value as boolean;
      btn.innerHTML = open ? "×" : toolbarRelayIcon;
      this.relayPopOpen = open;
      this.updateEmpty();
    });
  }

  enableLogin() {
    if (this.inert) return;
    if (!this.live) throw new Error("tentacle-viewer: not connected yet");
    this.loginEnabled = true;
    this.panel.showLogin();
    this.feed?.showLogin();
  }

  addRelays(urls: string[]) {
    if (this.inert) return;
    if (!this.live) throw new Error("tentacle-viewer: not connected yet");
    const added = urls.map((u) => normalizeRelayUrl(u)).filter((u): u is string => !!u);
    this.host.addedRelays = [...new Set([...(this.host.addedRelays ?? []), ...added])];
    urls.forEach((u) => this.addRelay(u));
  }

  setPubkey(value: string): boolean {
    if (this.inert) return false;
    if (!this.live) throw new Error("tentacle-viewer: not connected yet");
    const v = value.trim();
    const pk = /^[0-9a-f]{64}$/.test(v) ? v : pubkeyFromBech32(v);
    const prevHostPubkey = this.host.pubkey;
    if (pk && !this.loginEnabled) this.host.pubkey = pk;
    const ok = this.identity.setPubkey(value);
    if (!ok && !this.loginEnabled) this.host.pubkey = prevHostPubkey;
    this.panel.syncImport();
    this.feed?.refresh();
    this.updateEmpty();
    return ok;
  }

  clearPubkey() {
    if (this.inert) return;
    if (!this.live) throw new Error("tentacle-viewer: not connected yet");
    this.identity.clearPubkey();
    if (this.host.pubkey) {
      this.host.pubkey = undefined;
      this.settings.pubkey = this.stored.pubkey;
      this.settings.followees = this.stored.followees;
      this.save();
      this.identity.applyFeed();
      this.feed?.refresh();
      this.updateEmpty();
    }
  }

  private async clearLocalData() {
    onRelays(this.settings).forEach((url) => this.removeRelay(url));
    await this.profiles.clear();
    await this.relayLists.clear();
    this.pool.clearWants();
    try {
      localStorage.removeItem(SETTINGS_KEY);
    } catch {}
    const fresh = loadSettings();
    this.stored = loadSettings();
    const bag = this.settings as unknown as Record<string, unknown>;
    Object.keys(bag).forEach((k) => delete bag[k]);
    Object.assign(this.settings, fresh);
    this.identity.reset();
    this.cardStage.retainAuthors(new Set());
    this.identity.applyFeed();
    this.theme?.resolve();
    this.theme?.refresh();
    this.feed?.refresh();
    this.panel.renderChips();
    this.updateEmpty();
  }

  private wire() {
    this.wirePool();
    this.wireAggregator();
  }

  private wirePool() {
    this.pool.onStatus = (url, s) => {
      if (this.flavor.discoverNodes && !this.nodeControl.has(url) && s === "open")
        this.nodeControl.mount(url);
      const chip = this.root.querySelector(`.chip[data-url="${CSS.escape(url)}"]`);
      const dot = chip?.querySelector("[data-dot]") as HTMLElement | null;
      if (dot) dot.className = `dot ${s}`;
      if (chip) chip.classList.toggle("down", s === "closed" || s === "error");
      const node = this.nodeControl.get(url);
      if (node) node.dataset.status = s;
    };
    this.pool.onProfile = (ev) => this.profiles.put(ev);
    this.pool.onProfileSettled = () => {
      this.profileControl.awaiting.forEach((pk) => {
        this.profileControl.awaiting.delete(pk);
        if (!this.profiles.get(pk)) void this.profiles.putMiss(pk);
      });
    };
    this.pool.onRelayList = (ev) => {
      this.identity.applyRelayList(ev);
      this.cardStage.authorListUpdated(ev.pubkey);
    };
    this.pool.onContacts = (ev) => this.identity.applyContacts(ev);
    this.profiles.onUpdate = (pubkey, p) => this.cardStage.fillAuthor(pubkey, p.name, p.picture);
    this.pool.onEvent = (ev, relay) => {
      this.aggregator.push(ev, relay);
      void this.profileControl.ensure(ev.pubkey);
    };
    this.pool.onDelete = (id, pubkey) => {
      if (this.aggregator.retract(id, pubkey)) this.cardStage.splat(id, pubkey);
    };
    this.pool.onReaction = (ev) => {
      const target = reactionTargetId(ev);
      if (target) this.cardStage.burstReaction(target, ev);
    };
  }

  private wireAggregator() {
    this.aggregator.canShow = () => this.cardStage.activeCount() < MAX_CARDS;
    this.aggregator.onShow = (item) => {
      this.cardStage.show(item);
      this.updateReactionTargets();
    };
    this.aggregator.onExtraCopy = (id, relay) => this.cardStage.extraCopy(id, relay);
    this.aggregator.onQueueChanged = () => this.updateReactionTargets();
  }

  private addRelay(raw: string, manual = false) {
    const url = normalizeRelayUrl(raw);
    if (!url) return;
    if (manual && this.host.addedRelays)
      this.host.addedRelays = this.host.addedRelays.filter((u) => u !== url);
    const entry = this.settings.relays.find((r) => r.url === url);
    if (entry?.on) return;
    if (entry && !manual) return;
    if (entry) entry.on = true;
    else this.settings.relays.push({ url, on: true });
    this.save();
    this.panel.renderChips();
    this.nodeControl.mount(url);
    this.cardStage.ownRelaysChanged();
    this.pool.setRelays(onRelays(this.settings));
    this.updateEmpty();
  }

  private removeRelay(url: string) {
    const entry = this.settings.relays.find((r) => r.url === url);
    if (entry) entry.on = false;
    delete this.settings.positions[url];
    this.save();
    this.panel.renderChips();
    this.nodeControl.remove(url);
    this.pool.setRelays(onRelays(this.settings));
    this.aggregator.removeRelay(url);
    this.cardStage.removeRelay(url);
    this.updateEmpty();
  }

  private hintEl(): HTMLElement | null {
    return this.root.querySelector(".hint") as HTMLElement | null;
  }

  private stopEggTimers() {
    if (this.eggTimer !== null) window.clearInterval(this.eggTimer);
    this.eggTimer = null;
    if (this.eggSwapTimer !== null) window.clearTimeout(this.eggSwapTimer);
    this.eggSwapTimer = null;
  }

  private toggleEgg() {
    this.eggOn = !this.eggOn;
    this.stopEggTimers();
    if (this.eggOn) {
      this.rotateEggMessage(true);
      this.eggTimer = window.setInterval(() => this.rotateEggMessage(), EGG_MESSAGE_MS);
    } else {
      const hint = this.hintEl();
      if (hint) {
        hint.classList.remove("fading");
        hint.textContent = this.flavor.emptyHint ? t().emptyHint : "";
      }
    }
    this.updateEmpty();
  }

  private rotateEggMessage(immediate = false) {
    const hint = this.hintEl();
    if (!hint) return;
    const msgs = t().loadingMessages;
    const roll = (): number => Math.floor(Math.random() * msgs.length);
    const pick = (): number => {
      const n = roll();
      return msgs.length > 1 && n === this.eggIndex ? pick() : n;
    };
    const next = pick();
    this.eggIndex = next;
    if (immediate) {
      hint.textContent = msgs[next];
      return;
    }
    hint.classList.add("fading");
    this.eggSwapTimer = window.setTimeout(() => {
      this.eggSwapTimer = null;
      hint.textContent = msgs[next];
      hint.classList.remove("fading");
    }, EGG_FADE_MS);
  }

  private syncWakeLock() {
    const wanted = onRelays(this.settings).length > 0 || !!this.flavor.relayListOnly;
    if (wanted && !this.stopWakeLock) this.stopWakeLock = keepScreenAwake();
    if (!wanted && this.stopWakeLock) {
      this.stopWakeLock();
      this.stopWakeLock = null;
    }
  }

  private updateEmpty() {
    this.syncWakeLock();
    const el = this.root.querySelector(".empty") as HTMLElement | null;
    if (!el) return;
    el.classList.toggle("hidden", this.cardStage.totalCount() > 0);
    this.stage?.classList.toggle("egg", this.eggOn);
    const hint = el.querySelector(".hint") as HTMLElement | null;
    const hasRelays = onRelays(this.settings).length > 0;
    const followNoKey = this.settings.feed === "follow" && !this.settings.pubkey;
    if (hint) {
      hint.hidden = this.eggOn ? false : hasRelays && !followNoKey;
      if (!this.eggOn && followNoKey) {
        const [before, after] = t().followGuide.split("{login}");
        const link = document.createElement("button");
        link.className = "hintlink";
        link.textContent = t().loginLabel;
        const wrap = document.createElement("ui-button");
        wrap.appendChild(link);
        wrap.addEventListener("action", () => this.panel.launchLogin());
        hint.replaceChildren(before ?? "", wrap, after ?? "");
      } else if (!this.eggOn) hint.textContent = this.flavor.emptyHint ? t().emptyHint : "";
    }
    this.root
      .querySelector(".toolbar .toolbtn")
      ?.classList.toggle(
        "attention",
        !this.flavor.relayListOnly && !this.relayPopOpen && !hasRelays,
      );
  }
}

// allow-comment
// A tag must not be defined twice: customElements.define throws, so
// registration always goes through this guard, never a bare define call.
export function defineViewer(flavor: ViewerFlavor, tag = "tentacle-viewer"): void {
  if (customElements.get(tag)) return;
  class DefinedViewer extends TentacleViewer {
    constructor() {
      super(flavor);
    }
  }
  customElements.define(tag, DefinedViewer);
}
