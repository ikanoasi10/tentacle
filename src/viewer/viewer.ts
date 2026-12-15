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
import type { LiveFeedMode, PoolLike } from "../core/pool";
import { AboutControl } from "./about/about";
import { CardStage } from "./cards/cards";
import { NodeControl } from "./nodes/nodes";
import { RelayControl } from "./relays/relays";
import { EggControl } from "./egg/egg";
import { EmptyControl } from "./empty/empty";
import { PixelShiftControl } from "./pixel-shift";
import { LoaderControl } from "./loader/loader";
import { toolbarRelayIcon } from "./nodes/nodes.view";
import { SettingsPanel } from "./panel/panel";
import { type BootScreen, startBootScreen } from "./boot";
import { shellHtml } from "./shell.view";

import { feedMode, loadSettings, onRelays, persistedSettings, type HostConfig } from "./settings";
import { ProfileStore, RelayListStore } from "../core/stores";
import { normalizeRelayUrl, parsePubkey } from "../core/text";
import { BombControl } from "./bomb/bomb";
import { browserFlavor } from "./browser-flavor";
import type { ViewerFlavor } from "./flavor";
import { licenses } from "./licenses.generated";
import { FeedControl } from "./feed/feed";
import { BuzzControl } from "./buzz/buzz";
import { IdentityControl } from "./identity";
import { AutoLoginControl, type Nip07Like } from "./auto-login";
import { ProfileControl } from "./profiles/profiles";
import { ThemeControl } from "./theme/theme";

import { AGGREGATION_WINDOW_MS, RESUME_DROP_AFTER_MS, SETTINGS_KEY } from "../constants";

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
    directProfileFetch: () => !this.flavor.hosted,
    relays: () => onRelays(this.settings),
  });
  private panel: SettingsPanel;
  private identity: IdentityControl;
  private inert = false;
  private theme: ThemeControl | null = null;
  private feed: FeedControl | null = null;
  private bomb: BombControl | null = null;
  private about: AboutControl | null = null;
  private relayPopOpen = false;
  private egg = new EggControl({
    hint: () => this.root.querySelector(".hint") as HTMLElement | null,
    emptyHint: () => !this.flavor.hosted,
    updateEmpty: () => this.empty.update(),
  });
  private nodeControl = new NodeControl({
    root: () => this.root,
    stage: () => this.stage,
    settings: () => this.settings,
    relayCount: () => onRelays(this.settings).length,
    pokeEdges: () => this.cardStage.pokeEdges(true),
    save: () => this.save(),
  });
  private relayControl = new RelayControl({
    settings: () => this.settings,
    host: () => this.host,
    save: () => this.save(),
    onAdded: (url, urls) => {
      this.panel.renderChips();
      this.nodeControl.mount(url);
      this.cardStage.ownRelaysChanged();
      this.pool.setRelays(urls);
      this.empty.update();
      this.buzz.sync();
    },
    onRemoved: (url, urls) => {
      this.panel.renderChips();
      this.nodeControl.remove(url);
      this.pool.setRelays(urls);
      this.aggregator.removeRelay(url);
      this.cardStage.removeRelay(url);
      this.empty.update();
      this.buzz.sync();
    },
  });
  private empty = new EmptyControl({
    state: () => ({
      root: this.root,
      stage: this.stage,
      settings: this.settings,
      eggOn: this.egg.on,
      hosted: this.flavor.hosted,
      relayPopOpen: this.relayPopOpen,
      totalCount: this.wired?.cardStage.totalCount() ?? 0,
    }),
    launchLogin: () => this.panel.launchLogin(),
  });
  private wired: { cardStage: CardStage; stage: HTMLElement; svg: SVGSVGElement } | null = null;
  private get cardStage(): CardStage {
    if (!this.wired) throw new Error("viewer is not connected");
    return this.wired.cardStage;
  }
  private get stage(): HTMLElement {
    if (!this.wired) throw new Error("viewer is not connected");
    return this.wired.stage;
  }
  private pixelShift = new PixelShiftControl(() => this.stage);
  private loader = new LoaderControl(() => this.root);
  private resizeObs: ResizeObserver | null = null;
  private live = false;
  private loginEnabled = false;
  private keySource: "stored" | "host" | "auto" | null = this.settings.pubkey ? "stored" : null;
  private attrPubkey: string | null = null;
  private pendingKey: { kind: "set"; value: string; persist: boolean } | { kind: "clear" } | null =
    null;
  private localeRefreshing = false;
  private autoLogin = new AutoLoginControl({
    nostr: () => (window as unknown as { nostr?: Nip07Like }).nostr,
    apply: (pubkey) => this.applyAutoPubkey(pubkey),
    clearOwn: () => this.clearAutoPubkey(),
    miss: () => this.clearAutoPubkey(),
    listen: (handler) => {
      const fn = (e: Event) => handler((e as CustomEvent<{ type?: string }>).detail?.type);
      document.addEventListener("nlAuth", fn);
      return () => document.removeEventListener("nlAuth", fn);
    },
  });
  private langObs: MutationObserver | null = null;
  private boot: BootScreen | null = null;
  private bootShown = false;
  private buzz = new BuzzControl({
    settings: this.settings,
    live: () => this.live,
    hosted: () => this.flavor.hosted,
    aggregator: this.aggregator,
    cardStage: () => this.cardStage,
    ensureProfile: (pubkey) => this.profileControl.ensure(pubkey),
    syncLivePlan: () => this.syncLivePlan(),
    onBusy: (busy) => this.loader.setBusy(busy, "buzz"),
  });
  private saverSeen = !!this.settings.dataSaver;

  constructor(flavor: ViewerFlavor = browserFlavor) {
    super();
    this.flavor = flavor;
    this.pool = flavor.createPool();
    this.panel = new SettingsPanel({
      root: this.root,
      settings: this.settings,
      pool: this.pool,
      addRelay: (url, manual) => this.relayControl.add(url, manual),
      removeRelay: (url) => this.relayControl.remove(url),
      importRelays: () => this.identity.importRelays(),
      beginImport: () => this.identity.beginImport(),
      save: () => this.save(),
      readOnly: () => !!this.host.relays,
      loginEnabled: () => this.loginEnabled,
    });
    this.identity = new IdentityControl({
      settings: this.settings,
      pool: this.pool,
      relayLists: this.relayLists,
      save: () => this.save(),
      addRelay: (url, manual) => this.relayControl.add(url, manual),
      retainAuthors: (authors) => this.cardStage.retainAuthors(authors),
      dropBacklog: () => this.aggregator.dropBacklog(),
      onImportBusy: (busy) => this.loader.setBusy(busy),
    });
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
    this.empty.syncWakeLock();
    this.pixelShift.start();
    if (this.bootShown) {
      this.root.querySelector(".boot")?.remove();
    } else {
      this.bootShown = true;
      this.boot = startBootScreen(this.root);
    }
    this.profileControl.start();
    this.wire();
    this.theme.wire();
    this.feed?.wire();
    this.bomb?.wire();
    this.pool.setRelays(onRelays(this.settings));
    this.identity.applyFeed();
    this.empty.update();
    this.applyPendingKey();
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
    this.buzz.sync();
    if (this.hasAttribute("auto-login")) this.autoLogin.start();
    else this.clearAutoPubkey();
    if (!this.localeRefreshing)
      this.dispatchEvent(
        new CustomEvent("tentacle-ready", {
          detail: { pubkey: this.settings.pubkey ?? null, relays: onRelays(this.settings) },
          bubbles: true,
          composed: true,
        }),
      );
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
    const pkAttr = this.getAttribute("pubkey");
    if (pkAttr) {
      const pk = parsePubkey(pkAttr);
      if (pk) {
        this.host.pubkey = pk;
        this.attrPubkey = pk;
        this.keySource = "host";
        if (pk !== this.settings.pubkey) {
          this.settings.pubkey = pk;
          delete this.settings.followees;
        }
      }
    } else if (this.keySource === "host" && this.settings.pubkey === this.attrPubkey) {
      this.attrPubkey = null;
      this.host.pubkey = undefined;
      this.settings.pubkey = this.stored.pubkey;
      this.settings.followees = this.stored.followees;
      this.keySource = this.settings.pubkey ? "stored" : null;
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
        this.buzz.sync();
        this.empty.update();
      },
      buzzEnabled: () => !this.flavor.hosted,
      loginEnabled: () => this.loginEnabled,
      onLogin: () => this.panel.launchLogin(),
      onLogout: () => {
        this.clearAppliedPubkey(true);
        this.settings.feed = undefined;
        this.save();
        this.identity.applyFeed();
        this.buzz.sync();
        this.feed?.refresh();
        this.empty.update();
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
    document.addEventListener("visibilitychange", this.onVisibility);
    if (document.hidden) this.hiddenAt = Date.now();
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

  static observedAttributes = ["lang", "auto-login", "pubkey"];

  attributeChangedCallback(name: string, _oldValue: string | null, newValue: string | null) {
    if (name === "pubkey") {
      if (!this.live || this.inert) return;
      if (newValue === null) {
        const wasAttrKey = this.keySource === "host" && this.settings.pubkey === this.attrPubkey;
        this.attrPubkey = null;
        if (wasAttrKey) this.clearAppliedPubkey();
        return;
      }
      const pk = parsePubkey(newValue);
      if (!pk) return;
      this.attrPubkey = pk;
      if (this.settings.pubkey === pk) {
        this.host.pubkey = pk;
        this.keySource = "host";
        return;
      }
      this.applySetPubkey(pk, false);
      return;
    }
    if (name === "auto-login") {
      if (!this.live || this.inert) return;
      if (this.hasAttribute("auto-login")) this.autoLogin.start();
      else {
        this.autoLogin.stop();
        this.clearAutoPubkey();
      }
      return;
    }
    this.refreshLocale();
  }

  private refreshLocale() {
    if (!this.live || this.inert) return;
    const next = resolveLocale(this);
    if (next === locale()) return;
    setLocale(next);
    this.localeRefreshing = true;
    try {
      this.disconnectedCallback();
      this.connectedCallback();
    } finally {
      this.localeRefreshing = false;
    }
  }

  disconnectedCallback() {
    if (this.inert) return;
    if (activeViewer.current === this) activeViewer.current = null;
    this.autoLogin.stop();
    this.live = false;
    this.loginEnabled = false;
    this.langObs?.disconnect();
    this.langObs = null;
    this.buzz.leave();
    this.loader.stop();
    this.boot?.stop();
    this.boot = null;
    this.identity.stop();
    this.pixelShift.stop();
    this.egg.stop();
    this.profileControl.stop();
    this.bomb?.stop();
    this.about?.stop();
    this.nodeControl.stop();
    this.wired?.cardStage.stop();
    this.theme?.stop();
    this.empty.stop();
    document.removeEventListener("visibilitychange", this.onVisibility);
    this.resizeObs?.disconnect();
    this.pool.stop();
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
    const saver = !!this.settings.dataSaver;
    if (saver !== this.saverSeen) {
      this.saverSeen = saver;
      this.buzz.cancelFetch();
      if (this.live) this.buzz.sync();
    }
    const persisted = persistedSettings(this.settings, this.host, this.stored);
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(persisted));
      this.stored = persisted;
    } catch {}
    this.syncLivePlan();
    this.updateReactionTargets();
  }

  private syncLivePlan() {
    const mode: LiveFeedMode = feedMode(this.settings, this.buzz.active());
    this.pool.setLivePlan(mode, !!this.settings.dataSaver);
  }

  private updateReactionTargets() {
    if (!this.wired || !this.pool) return;
    this.pool.setReactionTargets([
      ...this.cardStage.displayedIds(),
      ...this.aggregator.queuedIds(),
    ]);
  }

  private render() {
    this.root.innerHTML = shellHtml(!this.flavor.hosted ? t().emptyHint : "", this.flavor.hosted);
    const stage = this.root.querySelector(".stage") as HTMLElement;
    if (this.flavor.hosted) stage.classList.add("hosted");
    if (this.flavor.hasStorage) stage.classList.add("stored");
    if (this.host.relays) {
      stage.classList.add("relays-fixed");
      this.root.querySelector(".import")?.remove();
    }
    const svg = this.root.querySelector("svg.edges") as unknown as SVGSVGElement;
    this.wired = { stage, svg, cardStage: this.createCardStage(stage, svg) };
    this.about = new AboutControl(
      this.root,
      () => this.egg.toggle(),
      () => this.egg.on,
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

  private createCardStage(stage: HTMLElement, svg: SVGSVGElement) {
    return new CardStage({
      root: this.root,
      stage,
      svg,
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
        this.empty.update();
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
      this.empty.update();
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
    urls.forEach((u) => this.relayControl.add(u));
  }

  setPubkey(value: string, options?: { persist?: boolean }): boolean {
    if (this.inert) return false;
    if (!parsePubkey(value)) return false;
    const persist = options?.persist === true;
    if (!this.live) {
      this.pendingKey = { kind: "set", value, persist };
      return true;
    }
    return this.applySetPubkey(value, persist);
  }

  clearPubkey() {
    if (this.inert) return;
    if (!this.live) {
      this.pendingKey = { kind: "clear" };
      return;
    }
    this.clearAppliedPubkey(true);
  }

  private applyPendingKey() {
    const pending = this.pendingKey;
    this.pendingKey = null;
    if (!pending) return;
    if (pending.kind === "set") this.applySetPubkey(pending.value, pending.persist);
    else this.clearAppliedPubkey(true);
  }

  private applySetPubkey(value: string, persist: boolean): boolean {
    const pk = parsePubkey(value);
    if (!pk) return false;
    const prev = this.settings.pubkey;
    const prevHostPubkey = this.host.pubkey;
    if (!persist) this.host.pubkey = pk;
    else this.host.pubkey = undefined;
    const ok = this.identity.setPubkey(pk);
    if (!ok) {
      this.host.pubkey = prevHostPubkey;
      return false;
    }
    this.keySource = persist ? "stored" : "host";
    this.refreshIdentityUi();
    this.emitPubkeyChange(prev);
    return true;
  }

  private emitPubkeyChange(prev: string | undefined) {
    if (this.settings.pubkey === prev) return;
    this.dispatchEvent(
      new CustomEvent("tentacle-pubkey-change", {
        detail: { pubkey: this.settings.pubkey ?? null },
        bubbles: true,
        composed: true,
      }),
    );
  }

  private refreshIdentityUi() {
    this.panel.syncImport();
    this.feed?.refresh();
    this.empty.update();
  }

  private applyAutoPubkey(value: string) {
    if (this.keySource === "host") return;
    const pk = parsePubkey(value);
    if (!pk) {
      this.clearAutoPubkey();
      return;
    }
    if (this.keySource === "auto" && this.settings.pubkey === pk) return;
    const prev = this.settings.pubkey;
    const prevHostPubkey = this.host.pubkey;
    this.host.pubkey = pk;
    if (!this.identity.setPubkey(pk)) {
      this.host.pubkey = prevHostPubkey;
      return;
    }
    this.keySource = "auto";
    this.refreshIdentityUi();
    this.emitPubkeyChange(prev);
  }

  private clearAutoPubkey() {
    if (this.keySource !== "auto") return;
    this.clearAppliedPubkey();
  }

  private clearAppliedPubkey(clearStored = false) {
    const prev = this.settings.pubkey;
    const hostOwned = !!this.host.pubkey;
    if (clearStored) this.host.pubkey = undefined;
    this.identity.clearPubkey();
    if (hostOwned && !clearStored) {
      this.host.pubkey = undefined;
      this.settings.pubkey = this.stored.pubkey;
      this.settings.followees = this.stored.followees;
      this.save();
      this.identity.applyFeed();
    }
    this.keySource = this.settings.pubkey ? "stored" : null;
    this.refreshIdentityUi();
    this.emitPubkeyChange(prev);
  }

  private async clearLocalData() {
    const prevPubkey = this.settings.pubkey;
    onRelays(this.settings).forEach((url) => this.relayControl.remove(url));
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
    this.buzz.reset("", 0);
    this.identity.reset();
    this.host.pubkey = undefined;
    this.keySource = this.settings.pubkey ? "stored" : null;
    this.cardStage.retainAuthors(new Set());
    this.identity.applyFeed();
    this.buzz.sync();
    this.theme?.resolve();
    this.theme?.refresh();
    this.feed?.refresh();
    this.panel.renderChips();
    this.empty.update();
    this.emitPubkeyChange(prevPubkey);
  }

  private wire() {
    this.wirePool();
    this.wireAggregator();
  }

  private wirePool() {
    this.pool.onStatus = (url, s) => {
      if (this.flavor.hosted && !this.nodeControl.has(url) && s === "open") {
        this.nodeControl.mount(url);
        this.cardStage.ownRelaysChanged();
      }
      const chip = this.root.querySelector(`.chip[data-url="${CSS.escape(url)}"]`);
      const dot = chip?.querySelector("[data-dot]") as HTMLElement | null;
      if (dot) dot.className = `dot ${s}`;
      if (chip) chip.classList.toggle("down", s === "closed" || s === "error");
      const node = this.nodeControl.get(url);
      if (node) node.dataset.status = s;
    };
    this.pool.onProfile = (ev) => this.profiles.put(ev);
    this.pool.onProfileSettled = () => {
      this.profileControl.drainAwaiting().forEach((pk) => {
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
      if (this.buzz.active()) return;
      this.aggregator.push(ev, relay);
      void this.profileControl.ensure(ev.pubkey);
    };
    this.pool.onDelete = (id, pubkey) => {
      this.buzz.forgetDeleted(id, pubkey);
      if (this.aggregator.retract(id, pubkey)) this.cardStage.splat(id, pubkey);
    };
    this.pool.onReaction = (ev) => {
      const target = reactionTargetId(ev);
      if (target) this.cardStage.burstReaction(target, ev);
    };
  }

  private wireAggregator() {
    this.aggregator.canShow = () => this.cardStage.activeCount() < this.buzz.maxCards();
    this.aggregator.onShow = (item) => {
      const token = this.buzz.reservation(item.event.id);
      this.cardStage.show(item, (shown) => {
        this.buzz.onShown(token, shown, (events) =>
          this.cardStage.scheduleReactions(item.event.id, events),
        );
      });
      this.updateReactionTargets();
    };
    this.aggregator.onDrop = (id) => this.buzz.onDropped(id);
    this.aggregator.onExtraCopy = (id, relay) => this.cardStage.extraCopy(id, relay);
    this.aggregator.onQueueChanged = () => this.updateReactionTargets();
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
