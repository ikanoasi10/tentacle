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

import {
  feedMode,
  followAvailable,
  loadSettings,
  onRelays,
  persistedSettings,
  type HostConfig,
  type RelayEntry,
} from "./settings";
import { ProfileStore, RelayListStore, authorRelaysForLines } from "../core/stores";
import { normalizeRelayUrl, parsePubkey } from "../core/text";
import { BombControl } from "./bomb/bomb";
import { browserFlavor } from "./browser-flavor";
import type { ViewerFlavor } from "./flavor";
import { licenses } from "./licenses.generated";
import { FeedControl } from "./feed/feed";
import { BuzzControl } from "./buzz/buzz";
import { IdentityControl } from "./identity";
import { SessionControl, type Nip07Like } from "./session";
import { ProfileControl } from "./profiles/profiles";
import { ThemeControl } from "./theme/theme";

import { AGGREGATION_WINDOW_MS, RESUME_DROP_AFTER_MS, SETTINGS_KEY } from "../constants";

const activeViewer: { current: TentacleViewer | null } = { current: null };

function parseThemeAttribute(value: string | null): "light" | "dark" | undefined | null {
  if (value === null || value.trim() === "") return undefined;
  return value === "light" || value === "dark" ? value : null;
}

function parseRelaysAttribute(value: string | null): RelayEntry[] | undefined | null {
  if (value === null || value.trim() === "") return undefined;
  const urls = value
    .split(",")
    .filter((s) => s.trim() !== "")
    .map((s) => normalizeRelayUrl(s));
  if (urls.some((u) => !u)) return null;
  return [...new Set(urls as string[])].map((url) => ({ url, on: true }));
}

function sameUrls(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((url) => b.includes(url));
}

function cloneRelays(relays: RelayEntry[]): RelayEntry[] {
  return relays.map((r) => ({ ...r }));
}

function parsePubkeyAttribute(value: string | null): string | null {
  if (!value || value.trim() === "") return null;
  const pk = parsePubkey(value);
  if (!pk)
    console.warn("tentacle-viewer: invalid pubkey attribute value; treated as no public key set");
  return pk;
}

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
    directProfileFetch: () => !this.flavor.hosted && !this.host.relays,
    relays: () => onRelays(this.settings),
    onRelayList: (pubkey) => this.wired?.cardStage.authorListUpdated(pubkey),
  });
  private panel: SettingsPanel;
  private identity: IdentityControl;
  private inert = false;
  private invalid = false;
  private invalidRecovery = false;
  private lifecycleGeneration = 0;
  private clearQueue: Promise<void> = Promise.resolve();
  private clearPending = 0;
  private readyDeferred = false;
  private clearChannel: BroadcastChannel | null = null;
  private onStorage = (e: StorageEvent) => {
    if (e.key === SETTINGS_KEY && e.newValue === null && e.oldValue !== null && !this.clearing)
      void this.queueClear(true);
  };

  private get clearing(): boolean {
    return this.clearPending > 0;
  }
  private get editBlocked(): boolean {
    return this.clearing || !this.live || this.invalid;
  }
  private lastPubkeyNotified: string | undefined;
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
    clearing: () => this.editBlocked,
    pokeEdges: () => this.cardStage.pokeEdges(true),
    save: () => this.save(),
  });
  private relayControl = new RelayControl({
    settings: () => this.settings,
    host: () => this.host,
    hosted: () => this.flavor.hosted,
    clearing: () => this.editBlocked,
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
      this.cardStage.ownRelaysChanged();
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
      showLogin: this.showLogin,
      relaysFixed: !!this.host.relays,
    }),
    launchLogin: () => {
      if (this.clearing)
        throw new Error("tentacle-viewer: login is not available while clearing local data");
      if (!this.showLogin) throw new Error("tentacle-viewer: login is not available");
      this.flavor.login?.launch();
    },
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
  private keyMode: "pubkey" | "session" | null = null;
  private localeRefreshing = false;
  private session = new SessionControl({
    nostr: () => (window as unknown as { nostr?: Nip07Like }).nostr,
    apply: (pubkey) => this.applySessionPubkey(pubkey),
    miss: () => this.clearSessionPubkey(),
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
      hosted: () => this.flavor.hosted,
      clearing: () => this.editBlocked,
      showLogin: () => this.showLogin,
      launchLogin: () => {
        if (this.clearing)
          throw new Error("tentacle-viewer: login is not available while clearing local data");
        this.flavor.login?.launch();
      },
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
      onRelayList: (pubkey) => this.wired?.cardStage.authorListUpdated(pubkey),
      hosted: () => this.flavor.hosted,
      relaysFixed: () => !!this.host.relays,
      followAvailable: () => followAvailable(this.settings, this.showLogin),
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
    const invalid = this.invalidAttributes();
    if (invalid.length) {
      this.enterInvalid(invalid);
      return;
    }
    this.invalid = false;
    const fresh = loadSettings();
    this.settings.relays = fresh.relays;
    this.settings.positions = fresh.positions;
    this.settings.feed = fresh.feed;
    this.settings.theme = fresh.theme;
    this.settings.customTheme = fresh.customTheme;
    this.settings.dataSaver = fresh.dataSaver;
    this.settings.legacyPubkey = fresh.legacyPubkey;
    this.stored = fresh;
    this.saverSeen = !!fresh.dataSaver;
    const recovering = this.invalidRecovery;
    this.invalidRecovery = false;
    if (recovering) this.syncKeyModeOnRecovery();
    else this.syncKeyModeOnConnect();
    if (!recovering) this.lastPubkeyNotified = this.settings.pubkey;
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
    window.addEventListener("storage", this.onStorage);
    try {
      this.clearChannel = new BroadcastChannel("tentacle-local-data");
      this.clearChannel.onmessage = (e: MessageEvent) => {
        if (!this.clearing)
          void this.queueClear(true, !!(e.data as { official?: boolean })?.official);
      };
    } catch {}
    this.identity.resumeImport();
    this.buzz.sync();
    if (this.keyMode === "session") this.session.start();
    if (recovering) this.emitPubkeyChange();
    if (!this.localeRefreshing && !recovering) {
      if (this.clearing) this.readyDeferred = true;
      else this.emitReady();
    }
  }

  private emitReady() {
    this.dispatchEvent(
      new CustomEvent("tentacle-ready", {
        detail: {
          pubkey: this.settings.pubkey ?? null,
          keyMode: this.keyMode,
          relays: onRelays(this.settings),
        },
        bubbles: true,
        composed: true,
      }),
    );
  }

  private invalidAttributes(): string[] {
    const invalid: string[] = [];
    if (parseRelaysAttribute(this.getAttribute("relays")) === null) invalid.push("relays");
    if (parseThemeAttribute(this.getAttribute("theme")) === null) invalid.push("theme");
    return invalid;
  }

  private enterInvalid(invalid: string[]) {
    this.readyDeferred = false;
    console.error(
      `tentacle-viewer: invalid ${invalid.join(", ")} attribute value; viewer is not displayed`,
    );
    if (this.live) {
      this.invalidRecovery = true;
      this.teardown(false);
    }
    this.invalid = true;
    this.root.innerHTML = "";
    activeViewer.current = this;
  }

  private readAttributes() {
    const theme = parseThemeAttribute(this.getAttribute("theme"));
    if (theme) this.host.theme = theme;
    else delete this.host.theme;
    const relays = parseRelaysAttribute(this.getAttribute("relays"));
    if (relays) {
      this.host.relays = cloneRelays(relays);
      this.settings.relays = cloneRelays(relays);
    } else if (this.host.relays) {
      delete this.host.relays;
      this.settings.relays = cloneRelays(this.stored.relays);
    }
  }

  private applyThemeAttribute(value: string | null) {
    const theme = parseThemeAttribute(value);
    if (theme === null || this.host.theme === theme) return;
    if (theme) this.host.theme = theme;
    else {
      delete this.host.theme;
      this.stored = loadSettings();
      this.settings.theme = this.stored.theme;
      this.settings.customTheme = this.stored.customTheme;
    }
    this.theme?.resolve();
    this.theme?.refresh();
  }

  private applyRelaysAttribute(value: string | null) {
    const relays = parseRelaysAttribute(value);
    if (relays === null) return;
    if (!relays) {
      if (!this.host.relays) return;
      delete this.host.relays;
      this.stored = loadSettings();
      this.settings.positions = { ...this.stored.positions, ...this.settings.positions };
      this.replaceRelaySet(this.stored.relays);
      return;
    }
    if (
      this.host.relays &&
      sameUrls(
        this.host.relays.map((r) => r.url),
        relays.map((r) => r.url),
      )
    )
      return;
    if (!this.host.relays)
      this.stored = { ...this.stored, relays: cloneRelays(this.settings.relays) };
    this.host.relays = cloneRelays(relays);
    this.replaceRelaySet(relays);
  }

  private replaceRelaySet(relays: RelayEntry[]) {
    const before = onRelays(this.settings);
    this.settings.relays = cloneRelays(relays);
    const next = onRelays(this.settings);
    this.stage.classList.toggle("relays-fixed", !!this.host.relays);
    this.panel.renderChips();
    this.panel.syncImport();
    if (sameUrls(before, next)) {
      this.empty.update();
      return;
    }
    before
      .filter((url) => !next.includes(url))
      .forEach((url) => {
        this.nodeControl.remove(url);
        this.aggregator.removeRelay(url);
        this.cardStage.removeRelay(url);
      });
    next.filter((url) => !before.includes(url)).forEach((url) => this.nodeControl.mount(url));
    this.cardStage.ownRelaysChanged();
    this.pool.setRelays(next);
    this.empty.update();
    this.buzz.sync();
  }

  private syncKeyModeOnConnect() {
    this.keyMode = this.getAttribute("pubkey") === "session" ? "session" : "pubkey";
    if (this.keyMode === "pubkey") {
      this.session.stop();
      this.syncPubkeyAttribute();
    } else if (!this.localeRefreshing) {
      this.dropPubkey();
    }
  }

  private syncKeyModeOnRecovery() {
    const attr = this.getAttribute("pubkey");
    if (attr === "session") {
      if (this.keyMode !== "session") {
        this.keyMode = "session";
        this.dropPubkey();
        this.session.start();
      }
      return;
    }
    if (this.keyMode === "session") {
      this.session.stop();
      this.keyMode = "pubkey";
    }
    this.syncPubkeyAttribute();
  }

  private dropPubkey() {
    if (this.settings.pubkey) this.identity.reset();
    delete this.settings.pubkey;
    delete this.settings.followees;
  }

  private syncPubkeyAttribute() {
    const pk = parsePubkeyAttribute(this.getAttribute("pubkey"));
    if ((pk ?? undefined) === this.settings.pubkey) return;
    this.identity.reset();
    if (pk) this.settings.pubkey = pk;
    else delete this.settings.pubkey;
    delete this.settings.followees;
  }

  private startControls() {
    this.bomb =
      this.flavor.login || (this.flavor.hosted && this.flavor.hasStorage)
        ? new BombControl({
            root: this.root,
            onClear: () => void this.clearLocalData(),
          })
        : null;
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
      clearing: () => this.editBlocked,
      showLogin: () => this.showLogin,
      onLogin: () => this.flavor.login?.launch(),
      onLogout: () => {
        this.flavor.login?.logout();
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
      override: () => this.host.theme,
      clearing: () => this.editBlocked,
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

  static observedAttributes = ["lang", "pubkey", "relays", "theme"];

  attributeChangedCallback(name: string, _oldValue: string | null, newValue: string | null) {
    if (this.inert) return;
    if (this.invalid) {
      if (!this.isConnected) return;
      const invalid = this.invalidAttributes();
      if (invalid.length) {
        if (name === "relays" || name === "theme") this.enterInvalid(invalid);
        return;
      }
      this.invalid = false;
      this.connectedCallback();
      return;
    }
    if (!this.live) return;
    const invalid = this.invalidAttributes();
    if (invalid.length) {
      this.enterInvalid(invalid);
      return;
    }
    if (name === "relays") {
      this.applyRelaysAttribute(newValue);
      return;
    }
    if (name === "theme") {
      this.applyThemeAttribute(newValue);
      return;
    }
    if (name === "pubkey") {
      if (newValue === "session") {
        if (this.keyMode === "session") return;
        this.keyMode = "session";
        this.applyPubkey(null);
        this.refreshIdentityUi();
        this.session.start();
        return;
      }
      if (this.keyMode === "session") {
        this.session.stop();
        this.keyMode = "pubkey";
      }
      const pk = parsePubkeyAttribute(newValue);
      this.applyPubkey(pk);
      this.refreshIdentityUi();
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
    if (!this.localeRefreshing) this.readyDeferred = false;
    if (this.invalid && !this.live) {
      if (activeViewer.current === this) activeViewer.current = null;
      this.invalidRecovery = false;
      this.session.stop();
      return;
    }
    this.teardown(true);
  }

  private teardown(clearActive: boolean) {
    this.lifecycleGeneration += 1;
    if (clearActive && activeViewer.current === this) activeViewer.current = null;
    if (!this.localeRefreshing && clearActive) this.session.stop();
    this.live = false;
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
    window.removeEventListener("storage", this.onStorage);
    this.clearChannel?.close();
    this.clearChannel = null;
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
    if (!this.live || this.invalid) return;
    const saver = !!this.settings.dataSaver;
    if (saver !== this.saverSeen) {
      this.saverSeen = saver;
      this.buzz.cancelFetch();
      if (this.live) this.buzz.sync();
    }
    if (!this.clearing) {
      this.stored = loadSettings();
      const persisted = persistedSettings(this.settings, this.host, this.stored);
      try {
        localStorage.setItem(SETTINGS_KEY, JSON.stringify(persisted));
        this.stored = persisted;
      } catch (error) {
        console.warn("tentacle-viewer: failed to save settings", error);
      }
    }
    this.syncLivePlan();
    this.updateReactionTargets();
  }

  private syncLivePlan() {
    const mode: LiveFeedMode = feedMode(
      this.settings,
      this.buzz.active(),
      followAvailable(this.settings, this.showLogin),
    );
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
    stage.classList.toggle("relays-fixed", !!this.host.relays);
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
      authorRelays: (pubkey) => authorRelaysForLines(this.relayLists.get(pubkey), Date.now()),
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

  private get showLogin(): boolean {
    return !!this.flavor.login && this.keyMode === "pubkey";
  }

  private emitPubkeyChange(_prev?: string | undefined) {
    if (this.settings.pubkey === this.lastPubkeyNotified) return;
    this.lastPubkeyNotified = this.settings.pubkey;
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

  private applyPubkey(pk: string | null) {
    if ((pk ?? undefined) === this.settings.pubkey) return;
    const prev = this.settings.pubkey;
    if (pk) this.identity.setPubkey(pk);
    else this.identity.clearPubkey();
    this.refreshIdentityUi();
    this.emitPubkeyChange(prev);
  }

  private applySessionPubkey(value: string) {
    if (this.keyMode !== "session") return;
    const pk = parsePubkey(value);
    if (this.invalid) {
      if ((pk ?? undefined) !== this.settings.pubkey) {
        this.identity.reset();
        if (pk) this.settings.pubkey = pk;
        else delete this.settings.pubkey;
        delete this.settings.followees;
      }
      return;
    }
    this.applyPubkey(pk);
  }

  private clearSessionPubkey() {
    if (this.keyMode !== "session") return;
    if (this.invalid) {
      if (this.settings.pubkey) this.identity.reset();
      delete this.settings.pubkey;
      delete this.settings.followees;
      return;
    }
    this.applyPubkey(null);
  }

  clearLocalData(): Promise<void> {
    if (this.inert) return Promise.resolve();
    if (!this.live && !this.isConnected) throw new Error("tentacle-viewer: not connected yet");
    return this.queueClear(false);
  }

  private queueClear(external: boolean, official = false): Promise<void> {
    this.clearPending += 1;
    const run = this.clearQueue.then(
      () => this.clearLocalDataNow(external, official),
      () => this.clearLocalDataNow(external, official),
    );
    this.clearQueue = run.catch(() => {});
    return run.finally(() => {
      this.clearPending -= 1;
    });
  }

  private removeSavedSettings() {
    try {
      localStorage.removeItem(SETTINGS_KEY);
    } catch (error) {
      console.warn("tentacle-viewer: failed to delete saved settings", error);
    }
  }

  private async clearLocalDataNow(external = false, official = false) {
    const prevPubkey = this.settings.pubkey;
    const beforeRelays = onRelays(this.settings);
    if (!external) {
      this.flavor.onClearLocalData?.();
      try {
        this.clearChannel?.postMessage({ type: "clear", official: !!this.flavor.login });
      } catch {}
    } else if (official && this.flavor.login) {
      this.flavor.onClearLocalData?.();
    }
    this.pool.clearWants();
    this.buzz.cancelFetch();
    this.identity.cancelImport();
    this.profileControl.cancel();
    this.profiles.suspend();
    this.relayLists.suspend();
    this.removeSavedSettings();
    if (this.live) beforeRelays.forEach((url) => this.nodeControl.remove(url));
    await Promise.all([this.profiles.clear(), this.relayLists.clear(), this.clearShellCache()]);
    const relaysAttr = parseRelaysAttribute(this.getAttribute("relays"));
    if (relaysAttr) this.host.relays = cloneRelays(relaysAttr);
    else delete this.host.relays;
    const themeAttr = parseThemeAttribute(this.getAttribute("theme"));
    if (themeAttr) this.host.theme = themeAttr;
    else delete this.host.theme;
    const pubkeyAttr = this.getAttribute("pubkey");
    const currentPubkey =
      pubkeyAttr === "session"
        ? this.keyMode === "session"
          ? this.settings.pubkey
          : undefined
        : (parsePubkey(pubkeyAttr ?? "") ?? undefined);
    const bag = this.settings as unknown as Record<string, unknown>;
    Object.keys(bag).forEach((k) => delete bag[k]);
    Object.assign(this.settings, {
      relays: this.host.relays ? cloneRelays(this.host.relays) : [],
      positions: {},
      ...(currentPubkey ? { pubkey: currentPubkey } : {}),
    });
    this.stored = { relays: [], positions: {} };
    this.saverSeen = false;
    this.buzz.reset("", 0);
    this.identity.reset();
    this.identity.cancelImport();
    this.removeSavedSettings();
    try {
      if (!external || official || this.flavor.hosted) await this.flavor.onClearLocalData?.();
    } finally {
      this.profiles.resume();
      this.relayLists.resume();
    }
    if (!this.live) {
      this.readyDeferred = false;
      this.pool.clearWants();
      return;
    }
    const nextRelays = onRelays(this.settings);
    this.nodeControl
      .urls()
      .filter((url) => !nextRelays.includes(url) && !this.flavor.hosted)
      .forEach((url) => this.nodeControl.remove(url));
    beforeRelays
      .filter((url) => !nextRelays.includes(url))
      .forEach((url) => {
        this.aggregator.removeRelay(url);
        this.cardStage.removeRelay(url);
      });
    nextRelays.forEach((url) => {
      this.nodeControl.remove(url);
      this.nodeControl.mount(url);
    });
    this.cardStage.ownRelaysChanged();
    this.cardStage.retainAuthors(new Set());
    this.identity.applyFeed();
    this.buzz.sync();
    this.theme?.resolve();
    this.theme?.refresh();
    this.feed?.refresh();
    this.panel.renderChips();
    this.panel.syncSaverState();
    this.panel.syncImport();
    this.pool.setRelays(nextRelays);
    this.syncLivePlan();
    this.empty.update();
    this.emitPubkeyChange(prevPubkey);
    if (this.readyDeferred) {
      this.readyDeferred = false;
      this.emitReady();
    }
    if (!this.flavor.hosted && !this.host.relays && !nextRelays.length) this.openRelaySettings();
  }

  private async clearShellCache() {
    if (this.flavor.hosted || typeof caches === "undefined") return;
    try {
      const keys = await caches.keys();
      await Promise.all(keys.filter((k) => k.startsWith("tentacle-")).map((k) => caches.delete(k)));
    } catch (error) {
      console.warn("tentacle-viewer: failed to delete the app cache", error);
    }
  }

  private openRelaySettings() {
    if (this.relayPopOpen) return;
    (this.root.querySelector(".toolbar .toolbtn") as HTMLElement | null)?.click();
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
    this.pool.onProfileSettled = (settled) => {
      this.profileControl.drainAwaiting(settled).forEach((pk) => {
        if (!this.profiles.get(pk)) void this.profiles.putMiss(pk);
      });
    };
    this.pool.onRelayList = (ev) => {
      this.identity.applyRelayList(ev);
    };
    this.pool.onContacts = (ev) => this.identity.applyContacts(ev);
    this.profiles.onUpdate = (pubkey, p) => this.cardStage.fillAuthor(pubkey, p.name, p.picture);
    this.relayLists.onUpdate = (pubkey) => this.cardStage.authorListUpdated(pubkey);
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
