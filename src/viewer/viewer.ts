import "@ui-sdk/web/accordion";
import "@ui-sdk/web/avatar";
import "@ui-sdk/web/button";
import "@ui-sdk/web/popover";
import "@ui-sdk/web/progress";
import "@ui-sdk/web/tooltip";
import { Aggregator } from "../core/aggregator";
import { reactionTargetId } from "../core/reactions";
import { locale, resolveLocale, setLocale } from "../core/i18n";
import type { LiveFeedMode, PoolLike, RelayStatus } from "../core/pool";
import { AboutControl } from "./about/about";
import { CardStage } from "./cards/cards";
import { NodeControl } from "./nodes/nodes";
import { type BootScreen, startBootScreen } from "./boot";
import { shellHtml } from "./shell.view";
import { feedMode, onRelays, type CustomTheme, type RelayEntry, type ViewerState } from "./state";
import { ProfileStore, RelayListStore, authorRelaysForLines } from "../core/stores";
import { normalizeRelayUrl, parsePubkey } from "../core/text";
import { licenses } from "./licenses.generated";
import { BuzzControl } from "./buzz/buzz";
import { IdentityControl } from "./identity";
import { ProfileControl } from "./profiles/profiles";
import { LoaderControl } from "./loader/loader";
import { PixelShiftControl } from "./pixel-shift";
import { browserRuntime, type ViewerRuntime } from "./runtime";
import { keepScreenAwake } from "./wake-lock";
import {
  customColorScheme,
  DEFAULT_CUSTOM_THEME,
  deriveCustomTokens,
  isValidCustomTheme,
} from "./custom-theme";
import { AGGREGATION_WINDOW_MS, RESUME_DROP_AFTER_MS } from "../constants";

const activeViewer: { current: TentacleViewer | null } = { current: null };

function parseThemeAttribute(value: string | null): string | undefined | null {
  if (value === null || value.trim() === "") return undefined;
  return value === "light" || value === "dark" || value === "custom" ? value : null;
}

function parseFeedAttribute(value: string | null): "follow" | "buzz" | undefined | null {
  if (value === null || value.trim() === "" || value === "public") return undefined;
  return value === "follow" || value === "buzz" ? value : null;
}

function parseRelaysAttribute(value: string | null): RelayEntry[] | null {
  if (value === null || value.trim() === "") return [];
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

function parsePubkeyAttribute(value: string | null): string | null {
  if (!value || value.trim() === "") return null;
  const pk = parsePubkey(value);
  if (!pk)
    console.warn("tentacle-viewer: invalid pubkey attribute value; treated as no public key set");
  return pk;
}

export class TentacleViewer extends HTMLElement {
  private root = this.attachShadow({ mode: "open" });
  private settings: ViewerState = { relays: [], positions: {} };
  private runtime: ViewerRuntime;
  private pool: PoolLike;
  private aggregator = new Aggregator(AGGREGATION_WINDOW_MS);
  private profiles = new ProfileStore();
  private relayLists = new RelayListStore();
  private profileControl = new ProfileControl({
    profiles: this.profiles,
    relayLists: this.relayLists,
    pool: () => this.pool,
    directProfileFetch: () => this.runtime.directProfileFetch,
    relays: () => onRelays(this.settings),
    onRelayList: (pubkey) => this.wired?.cardStage.authorListUpdated(pubkey),
  });
  private identity: IdentityControl;
  private inert = false;
  private invalid = false;
  private invalidRecovery = false;
  private clearQueue: Promise<void> = Promise.resolve();
  private clearPending = 0;
  private readyDeferred = false;
  private about: AboutControl | null = null;
  private eggOn = false;
  private stopWakeLock: (() => void) | null = null;
  private nodeControl = new NodeControl({
    root: () => this.root,
    stage: () => this.stage,
    settings: () => this.settings,
    relayCount: () => onRelays(this.settings).length,
    clearing: () => this.editBlocked,
    pokeEdges: () => this.cardStage.pokeEdges(true),
    onMove: (url, pos) => {
      this.dispatchEvent(
        new CustomEvent("tentacle-relay-move", {
          detail: { url, x: pos.x, y: pos.y },
          bubbles: true,
          composed: true,
        }),
      );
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
  private loader = new LoaderControl(
    () => this.root,
    (source) => this.setBusy(false, source),
  );
  private resizeObs: ResizeObserver | null = null;
  private live = false;
  private localeRefreshing = false;
  private langObs: MutationObserver | null = null;
  private boot: BootScreen | null = null;
  private bootShown = false;
  private buzz = new BuzzControl({
    settings: this.settings,
    live: () => this.live,
    buzzEnabled: () => this.runtime.buzzEnabled,
    aggregator: this.aggregator,
    cardStage: () => this.cardStage,
    ensureProfile: (pubkey) => this.profileControl.ensure(pubkey),
    syncLivePlan: () => this.syncLivePlan(),
    onBusy: (busy) => this.setBusy(busy, "buzz"),
  });
  private saverSeen = false;
  private busySources = new Set<string>();
  private bootDoneEmitted = false;
  private relaysFromProperty = false;
  private reflectingRelays = false;
  private appliedTokens: string[] = [];
  private mq: MediaQueryList | null = null;
  private onMqChange = () => this.resolveTheme();

  constructor(runtime: ViewerRuntime = browserRuntime) {
    super();
    this.runtime = runtime;
    this.pool = runtime.createPool();
    this.identity = new IdentityControl({
      settings: this.settings,
      pool: this.pool,
      relayLists: this.relayLists,
      retainAuthors: (authors) => this.cardStage.retainAuthors(authors),
      dropBacklog: () => this.aggregator.dropBacklog(),
      onImportBusy: (busy) => this.setBusy(busy, "import"),
      onRelayList: (pubkey) => this.wired?.cardStage.authorListUpdated(pubkey),
      lookupEnabled: () => this.runtime.lookupEnabled,
    });
  }

  private get clearing(): boolean {
    return this.clearPending > 0;
  }
  private get editBlocked(): boolean {
    return this.clearing || !this.live || this.invalid;
  }

  get customTheme(): CustomTheme | undefined {
    return this.settings.customTheme ? { ...this.settings.customTheme } : undefined;
  }

  set customTheme(value: CustomTheme | undefined) {
    if (this.inert) return;
    this.settings.customTheme = isValidCustomTheme(value) ? { ...value } : undefined;
    if (this.live) this.resolveTheme();
  }

  get relayPositions(): Record<string, { x: number; y: number }> {
    return Object.fromEntries(
      Object.entries(this.settings.positions).map(([url, pos]) => [url, { ...pos }]),
    );
  }

  set relayPositions(value: Record<string, { x: number; y: number }>) {
    if (this.inert) return;
    this.settings.positions = Object.fromEntries(
      Object.entries(value ?? {})
        .filter(([, pos]) => pos && Number.isFinite(pos.x) && Number.isFinite(pos.y))
        .map(([url, pos]) => [url, { x: pos.x, y: pos.y }]),
    );
    if (this.live) this.nodeControl.applyPositions(this.settings.positions);
  }

  get relays(): string[] {
    return onRelays(this.settings);
  }

  set relays(value: string[]) {
    if (this.inert) return;
    const urls = (value ?? []).map((url) => normalizeRelayUrl(url));
    if (urls.some((url) => !url)) {
      this.enterInvalid(["relays"]);
      return;
    }
    const entries = [...new Set(urls as string[])].map((url) => ({ url, on: true }));
    this.relaysFromProperty = true;
    if (this.invalid) {
      this.settings.relays = entries;
      if (this.isConnected && !this.invalidAttributes().length) {
        this.invalid = false;
        this.connectedCallback();
      }
    } else if (this.live) this.replaceRelaySet(entries);
    else this.settings.relays = entries;
    this.reflectingRelays = true;
    if (entries.some((entry) => entry.url.includes(","))) this.removeAttribute("relays");
    else this.setAttribute("relays", entries.map((entry) => entry.url).join(","));
    this.reflectingRelays = false;
  }

  closeAbout() {
    this.about?.close();
  }

  relayStatus(url: string): RelayStatus {
    if (this.inert) return "closed";
    if (!this.live && !this.isConnected) throw new Error("tentacle-viewer: not connected yet");
    if (this.invalid)
      throw new Error("tentacle-viewer: not available while attributes are invalid");
    const normalized = normalizeRelayUrl(url);
    return normalized ? this.pool.statusOf(normalized) : "closed";
  }

  fetchReadRelays(): Promise<string[]> {
    if (this.inert) return Promise.resolve([]);
    if (!this.live && !this.isConnected) throw new Error("tentacle-viewer: not connected yet");
    if (this.invalid)
      throw new Error("tentacle-viewer: not available while attributes are invalid");
    return this.identity
      .fetchReadRelays()
      .then((urls) => [
        ...new Set(urls.map((url) => normalizeRelayUrl(url)).filter((url) => url !== null)),
      ]);
  }

  clearCache(): Promise<void> {
    if (this.inert) return Promise.resolve();
    if (!this.live && !this.isConnected) throw new Error("tentacle-viewer: not connected yet");
    if (this.invalid)
      throw new Error("tentacle-viewer: not available while attributes are invalid");
    this.clearPending += 1;
    const run = this.clearQueue.then(
      () => this.clearCacheNow(),
      () => this.clearCacheNow(),
    );
    this.clearQueue = run.catch(() => {});
    return run.finally(() => {
      this.clearPending -= 1;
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
    const recovering = this.invalidRecovery;
    this.invalidRecovery = false;
    setLocale(resolveLocale(this));
    this.readAttributes();
    this.saverSeen = !!this.settings.dataSaver;
    document.addEventListener("visibilitychange", this.onVisibility);
    if (document.hidden) this.hiddenAt = Date.now();
    this.mq = window.matchMedia("(prefers-color-scheme: light)");
    this.mq.addEventListener("change", this.onMqChange);
    this.resolveTheme();
    this.render();
    this.syncWakeLock();
    this.pixelShift.start();
    if (this.bootShown) {
      this.root.querySelector(".boot")?.remove();
      queueMicrotask(() => this.emitBootDone());
    } else {
      this.bootShown = true;
      this.boot = startBootScreen(this.root, () => this.emitBootDone());
    }
    this.profileControl.start();
    this.wire();
    this.pool.setRelays(onRelays(this.settings));
    this.identity.applyFeed();
    this.cardStage.start();
    this.emitCardsChanged();
    const bootReady = Promise.all([
      this.profiles.ready(),
      this.relayLists.ready(),
      (this.runtime.bootReady ?? Promise.resolve()).then(() => this.identity.whenImportSettled()),
    ]);
    this.boot?.finish(bootReady);
    this.startObservers();
    this.live = true;
    this.buzz.sync();
    if (!this.localeRefreshing && !recovering) {
      if (this.clearing) this.readyDeferred = true;
      else this.emitReady();
    }
  }

  private emitReady() {
    this.dispatchEvent(
      new CustomEvent("tentacle-ready", {
        detail: { relays: onRelays(this.settings) },
        bubbles: true,
        composed: true,
      }),
    );
  }

  private setBusy(busy: boolean, source: string) {
    const was = this.busySources.size > 0;
    if (busy) this.busySources.add(source);
    else this.busySources.delete(source);
    this.loader.setBusy(busy, source);
    if (was === this.busySources.size > 0) return;
    this.dispatchEvent(
      new CustomEvent("tentacle-busy-change", {
        detail: { busy: this.busySources.size > 0 },
        bubbles: true,
        composed: true,
      }),
    );
  }

  private emitBootDone() {
    if (this.bootDoneEmitted) return;
    this.bootDoneEmitted = true;
    this.dispatchEvent(new CustomEvent("tentacle-boot-done", { bubbles: true, composed: true }));
  }

  private emitCardsChanged() {
    this.dispatchEvent(
      new CustomEvent("tentacle-cards-change", {
        detail: { count: this.wired?.cardStage.totalCount() ?? 0 },
        bubbles: true,
        composed: true,
      }),
    );
  }

  private invalidAttributes(): string[] {
    const invalid: string[] = [];
    if (parseRelaysAttribute(this.getAttribute("relays")) === null) invalid.push("relays");
    if (parseThemeAttribute(this.getAttribute("theme")) === null) invalid.push("theme");
    if (parseFeedAttribute(this.getAttribute("feed")) === null) invalid.push("feed");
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
    this.settings.theme = parseThemeAttribute(this.getAttribute("theme")) ?? undefined;
    this.settings.feed = parseFeedAttribute(this.getAttribute("feed")) ?? undefined;
    this.settings.dataSaver = this.hasAttribute("data-saver") ? true : undefined;
    const relaysAttr = this.getAttribute("relays");
    if (relaysAttr !== null) this.settings.relays = parseRelaysAttribute(relaysAttr) ?? [];
    else if (!this.relaysFromProperty) this.settings.relays = [];
    const pk = parsePubkeyAttribute(this.getAttribute("pubkey"));
    if ((pk ?? undefined) !== this.settings.pubkey) {
      this.identity.reset();
      if (pk) this.settings.pubkey = pk;
      else delete this.settings.pubkey;
      delete this.settings.followees;
    }
  }

  private replaceRelaySet(relays: RelayEntry[]) {
    const before = onRelays(this.settings);
    this.settings.relays = relays.map((r) => ({ ...r }));
    const next = onRelays(this.settings);
    if (sameUrls(before, next)) return;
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
    this.syncWakeLock();
    this.buzz.sync();
    this.emitCardsChanged();
  }

  private syncWakeLock() {
    const wanted = onRelays(this.settings).length > 0 || this.runtime.wakeLockAlways;
    if (wanted && !this.stopWakeLock) this.stopWakeLock = keepScreenAwake();
    if (!wanted && this.stopWakeLock) {
      this.stopWakeLock();
      this.stopWakeLock = null;
    }
  }

  private resolveTheme() {
    const want = this.settings.theme;
    if (want === "custom") {
      const c = this.settings.customTheme ?? DEFAULT_CUSTOM_THEME;
      const tokens = deriveCustomTokens(c);
      Object.entries(tokens).forEach(([k, v]) => this.style.setProperty(k, v));
      this.style.setProperty("color-scheme", customColorScheme(c));
      this.removeAttribute("data-theme");
      this.appliedTokens = Object.keys(tokens);
    } else {
      this.appliedTokens.forEach((k) => this.style.removeProperty(k));
      this.style.removeProperty("color-scheme");
      this.appliedTokens = [];
      const light =
        want === "light" ||
        (want !== "dark" && window.matchMedia("(prefers-color-scheme: light)").matches);
      if (light) this.setAttribute("data-theme", "light");
      else this.removeAttribute("data-theme");
    }
  }

  static observedAttributes = ["lang", "pubkey", "relays", "theme", "feed", "data-saver"];

  attributeChangedCallback(name: string, _oldValue: string | null, newValue: string | null) {
    if (this.inert) return;
    if (this.invalid) {
      if (!this.isConnected) return;
      const invalid = this.invalidAttributes();
      if (invalid.length) {
        if (name === "relays" || name === "theme" || name === "feed") this.enterInvalid(invalid);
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
      if (this.reflectingRelays) return;
      this.relaysFromProperty = false;
      this.replaceRelaySet(parseRelaysAttribute(newValue) ?? []);
      return;
    }
    if (name === "theme") {
      this.settings.theme = parseThemeAttribute(newValue) ?? undefined;
      this.resolveTheme();
      return;
    }
    if (name === "feed") {
      this.settings.feed = parseFeedAttribute(newValue) ?? undefined;
      this.identity.applyFeed();
      this.buzz.sync();
      this.emitCardsChanged();
      return;
    }
    if (name === "data-saver") {
      this.settings.dataSaver = this.hasAttribute("data-saver") ? true : undefined;
      this.syncSaver();
      return;
    }
    if (name === "pubkey") {
      const pk = parsePubkeyAttribute(newValue);
      if ((pk ?? undefined) !== this.settings.pubkey) {
        if (pk) this.identity.setPubkey(pk);
        else this.identity.clearPubkey();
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
    if (!this.localeRefreshing) this.readyDeferred = false;
    if (this.invalid && !this.live) {
      if (activeViewer.current === this) activeViewer.current = null;
      this.invalidRecovery = false;
      return;
    }
    this.teardown(true);
  }

  private teardown(clearActive: boolean) {
    if (clearActive && activeViewer.current === this) activeViewer.current = null;
    this.live = false;
    this.langObs?.disconnect();
    this.langObs = null;
    this.buzz.leave();
    this.loader.stop();
    if (this.busySources.size) {
      this.busySources.clear();
      this.dispatchEvent(
        new CustomEvent("tentacle-busy-change", {
          detail: { busy: false },
          bubbles: true,
          composed: true,
        }),
      );
    }
    this.boot?.stop();
    this.boot = null;
    this.identity.stop();
    this.pixelShift.stop();
    this.profileControl.stop();
    this.about?.stop();
    this.nodeControl.stop();
    this.wired?.cardStage.stop();
    this.stopWakeLock?.();
    this.stopWakeLock = null;
    this.mq?.removeEventListener("change", this.onMqChange);
    this.mq = null;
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

  private syncSaver() {
    const saver = !!this.settings.dataSaver;
    if (saver !== this.saverSeen) {
      this.saverSeen = saver;
      this.buzz.cancelFetch();
      if (this.live) this.buzz.sync();
    }
    this.syncLivePlan();
    this.updateReactionTargets();
  }

  private syncLivePlan() {
    const mode: LiveFeedMode = feedMode(this.settings, this.runtime.buzzEnabled);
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
    this.root.innerHTML = shellHtml();
    const stage = this.root.querySelector(".stage") as HTMLElement;
    stage.classList.toggle("egg", this.eggOn);
    const svg = this.root.querySelector("svg.edges") as unknown as SVGSVGElement;
    this.wired = { stage, svg, cardStage: this.createCardStage(stage, svg) };
    this.about = new AboutControl(
      this.root,
      () => {
        this.eggOn = !this.eggOn;
        stage.classList.toggle("egg", this.eggOn);
        this.dispatchEvent(
          new CustomEvent("tentacle-about-activate", {
            detail: { egg: this.eggOn },
            bubbles: true,
            composed: true,
          }),
        );
      },
      () => this.eggOn,
      licenses,
      this.runtime.openExternal,
      this.runtime.buildLabel,
      (open) =>
        this.dispatchEvent(
          new CustomEvent("tentacle-about-change", {
            detail: { open },
            bubbles: true,
            composed: true,
          }),
        ),
    );
    this.about.wire();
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
        this.emitCardsChanged();
        this.updateReactionTargets();
      },
      resolveImage: this.runtime.resolveImage,
    });
  }

  private async clearCacheNow() {
    this.pool.clearWants();
    this.buzz.cancelFetch();
    this.identity.cancelImport();
    this.profileControl.cancel();
    this.profiles.suspend();
    this.relayLists.suspend();
    try {
      await Promise.all([this.profiles.clear(), this.relayLists.clear()]);
    } finally {
      this.profiles.resume();
      this.relayLists.resume();
    }
    this.buzz.reset("", 0);
    this.identity.reset();
    if (!this.live) {
      this.readyDeferred = false;
      this.pool.clearWants();
      return;
    }
    this.cardStage.retainAuthors(new Set());
    this.identity.applyFeed();
    this.buzz.sync();
    this.syncLivePlan();
    this.emitCardsChanged();
    if (this.readyDeferred) {
      this.readyDeferred = false;
      this.emitReady();
    }
  }

  private wire() {
    this.pool.onStatus = (url, s) => {
      if (this.runtime.autoMountNodes && !this.nodeControl.has(url) && s === "open") {
        this.nodeControl.mount(url);
        this.cardStage.ownRelaysChanged();
      }
      const node = this.nodeControl.get(url);
      if (node) node.dataset.status = s;
      this.dispatchEvent(
        new CustomEvent("tentacle-relay-status", {
          detail: { url, status: s },
          bubbles: true,
          composed: true,
        }),
      );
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
export function defineViewer(
  runtime: ViewerRuntime = browserRuntime,
  tag = "tentacle-viewer",
): void {
  if (customElements.get(tag)) return;
  class DefinedViewer extends TentacleViewer {
    constructor() {
      super(runtime);
    }
  }
  customElements.define(tag, DefinedViewer);
}
