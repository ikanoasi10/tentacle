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
import { oneShotQuery, runLimited } from "../core/query";
import {
  buildCandidates,
  RecommendBudget,
  RecommendQueue,
  type RecommendCandidate,
} from "../core/recommend";
import { reactionTargetId } from "../core/reactions";
import type { NostrEvent } from "../types";
import { locale, resolveLocale, setLocale, t } from "../core/i18n";
import type { PoolLike } from "../core/pool";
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

import { loadSettings, onRelays, persistedSettings, type HostConfig } from "./settings";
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

import {
  AGGREGATION_WINDOW_MS,
  MAX_CARDS,
  RECOMMEND_BACKFILL_BELOW,
  RECOMMEND_DISCOVERY_WINDOW_SEC,
  RECOMMEND_DRIP_MS,
  RECOMMEND_FETCH_CONCURRENCY,
  RECOMMEND_MAX_CARDS,
  RECOMMEND_MAX_WINDOW_SEC,
  RECOMMEND_NOTE_CHUNK,
  RECOMMEND_QUERY_TIMEOUT_MS,
  RECOMMEND_REFETCH_AFTER_MS,
  RECOMMEND_REFETCH_AFTER_SAVER_MS,
  RECOMMEND_WINDOW_SEC,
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
      this.syncRecommend();
    },
    onRemoved: (url, urls) => {
      this.panel.renderChips();
      this.nodeControl.remove(url);
      this.pool.setRelays(urls);
      this.aggregator.removeRelay(url);
      this.cardStage.removeRelay(url);
      this.empty.update();
      this.syncRecommend();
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
  private langObs: MutationObserver | null = null;
  private boot: BootScreen | null = null;
  private bootShown = false;
  private recommend: {
    queue: RecommendQueue;
    windowSec: number;
    relayKey: string;
    pending: RecommendCandidate | null;
    timer: number;
    fetching: boolean;
    lastFetchAt: number;
    lastDripAt: number;
    generation: number;
    replay: Map<string, NostrEvent[]>;
  } = {
    queue: new RecommendQueue(),
    windowSec: 0,
    relayKey: "",
    pending: null,
    timer: 0,
    fetching: false,
    lastFetchAt: 0,
    lastDripAt: 0,
    generation: 0,
    replay: new Map(),
  };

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
    this.syncRecommend();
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
        this.syncRecommend();
        this.empty.update();
      },
      recommendEnabled: () => !this.flavor.hosted,
      loginEnabled: () => this.loginEnabled,
      onLogin: () => this.panel.launchLogin(),
      onLogout: () => {
        this.identity.clearPubkey();
        this.settings.feed = undefined;
        this.save();
        this.identity.applyFeed();
        this.syncRecommend();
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
    this.leaveRecommend();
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
    const persisted = persistedSettings(this.settings, this.host, this.stored);
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(persisted));
      this.stored = persisted;
    } catch {}
    this.updateReactionTargets();
  }

  private updateReactionTargets() {
    if (!this.wired || !this.pool) return;
    this.pool.setReactionTargets(
      this.settings.dataSaver
        ? []
        : [...this.cardStage.displayedIds(), ...this.aggregator.queuedIds()],
    );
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
    this.empty.update();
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
      this.empty.update();
    }
  }

  private async clearLocalData() {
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
    this.resetRecommend("", 0);
    this.identity.reset();
    this.cardStage.retainAuthors(new Set());
    this.identity.applyFeed();
    this.syncRecommend();
    this.theme?.resolve();
    this.theme?.refresh();
    this.feed?.refresh();
    this.panel.renderChips();
    this.empty.update();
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
      if (this.recommendActive()) return;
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
    this.aggregator.canShow = () =>
      this.cardStage.activeCount() < (this.recommendActive() ? RECOMMEND_MAX_CARDS : MAX_CARDS);
    this.aggregator.onShow = (item) => {
      const replay = this.recommendActive() ? this.recommend.replay.get(item.event.id) : undefined;
      if (this.recommend.pending?.event.id === item.event.id) {
        this.recommend.queue.confirm(this.recommend.pending);
        this.recommend.pending = null;
      }
      this.recommend.replay.delete(item.event.id);
      this.cardStage.show(item);
      if (replay && !this.settings.dataSaver)
        this.cardStage.scheduleReactions(item.event.id, replay);
      this.updateReactionTargets();
    };
    this.aggregator.onDrop = (id) => {
      if (this.recommend.pending?.event.id !== id) return;
      this.recommend.queue.reject(this.recommend.pending);
      this.recommend.pending = null;
      this.recommend.replay.delete(id);
      if (this.recommendActive()) {
        window.clearTimeout(this.recommend.timer);
        this.recommend.timer = 0;
        this.scheduleRecommend(1000);
      }
    };
    this.aggregator.onExtraCopy = (id, relay) => this.cardStage.extraCopy(id, relay);
    this.aggregator.onQueueChanged = () => this.updateReactionTargets();
  }

  private recommendActive(): boolean {
    return this.live && !this.flavor.hosted && this.settings.feed === "recommend";
  }

  private resetRecommend(relayKey: string, lastDripAt = this.recommend.lastDripAt) {
    if (this.recommend.pending) this.aggregator.dropBacklog();
    window.clearTimeout(this.recommend.timer);
    this.recommend = {
      queue: new RecommendQueue(),
      windowSec: 0,
      relayKey,
      pending: null,
      timer: 0,
      fetching: this.recommend.fetching,
      lastFetchAt: 0,
      lastDripAt,
      generation: this.recommend.generation + 1,
      replay: new Map(),
    };
  }

  private leaveRecommend() {
    if (this.recommend.pending) this.aggregator.dropBacklog();
    window.clearTimeout(this.recommend.timer);
    this.recommend.timer = 0;
    if (this.recommend.pending) this.recommend.queue.reject(this.recommend.pending);
    this.recommend.pending = null;
    this.recommend.replay.clear();
  }

  private recommendRefetchAfterMs(): number {
    return this.settings.dataSaver ? RECOMMEND_REFETCH_AFTER_SAVER_MS : RECOMMEND_REFETCH_AFTER_MS;
  }

  private syncRecommend() {
    const relayKey = [...onRelays(this.settings)].sort().join("\n");
    if (relayKey !== this.recommend.relayKey) this.resetRecommend(relayKey);
    this.aggregator.allowStale = this.recommendActive();
    if (!this.recommendActive()) {
      this.leaveRecommend();
      return;
    }
    this.maybeFetchRecommend();
    this.scheduleRecommend(
      this.recommend.lastDripAt
        ? Math.max(RECOMMEND_DRIP_MS - (Date.now() - this.recommend.lastDripAt), 0)
        : 0,
    );
  }

  private scheduleRecommend(delayMs: number) {
    if (!this.recommendActive() || this.recommend.timer) return;
    this.recommend.timer = window.setTimeout(() => {
      this.recommend.timer = 0;
      this.dripRecommend();
    }, delayMs);
  }

  private rescheduleRecommend() {
    window.clearTimeout(this.recommend.timer);
    this.recommend.timer = 0;
    this.scheduleRecommend(
      this.recommend.lastDripAt
        ? Math.max(RECOMMEND_DRIP_MS - (Date.now() - this.recommend.lastDripAt), 0)
        : 0,
    );
  }

  private dripRecommend() {
    if (!this.recommendActive()) return;
    this.maybeFetchRecommend();
    if (!onRelays(this.settings).length) {
      this.scheduleRecommend(5000);
      return;
    }
    if (
      this.cardStage.activeCount() >= RECOMMEND_MAX_CARDS ||
      this.aggregator.queuedIds().length > 0
    ) {
      this.scheduleRecommend(1000);
      return;
    }
    this.recommend.queue.prune(Math.floor(Date.now() / 1000));
    const exclude = new Set([...this.cardStage.displayedIds(), ...this.aggregator.queuedIds()]);
    const item = this.recommend.queue.next(exclude);
    if (!item) {
      this.maybeFetchRecommend();
      this.scheduleRecommend(
        this.recommend.queue.total() > 0
          ? 1000
          : this.recommend.fetching
            ? 5000
            : Math.max(
                this.recommend.lastFetchAt + this.recommendRefetchAfterMs() - Date.now(),
                1000,
              ),
      );
      return;
    }
    const relays = item.deliveredBy.filter((url) => onRelays(this.settings).includes(url));
    if (
      !relays.length ||
      item.event.created_at < Math.floor(Date.now() / 1000) - RECOMMEND_MAX_WINDOW_SEC
    ) {
      this.recommend.queue.forget(item);
      this.dripRecommend();
      return;
    }
    this.recommend.pending = item;
    this.recommend.replay.clear();
    this.recommend.replay.set(item.event.id, item.reactionEvents);
    if (!this.aggregator.replay(item.event, relays)) {
      this.recommend.queue.forget(item);
      this.recommend.pending = null;
      this.recommend.replay.delete(item.event.id);
      this.dripRecommend();
      return;
    }
    void this.profileControl.ensure(item.event.pubkey);
    this.recommend.lastDripAt = Date.now();
    this.maybeFetchRecommend();
    this.scheduleRecommend(RECOMMEND_DRIP_MS);
  }

  private maybeFetchRecommend(): boolean {
    if (!this.recommendActive() || this.recommend.fetching) return false;
    const relays = onRelays(this.settings);
    if (!relays.length) return false;
    this.recommend.queue.prune(Math.floor(Date.now() / 1000));
    if (this.recommend.queue.remaining() >= RECOMMEND_BACKFILL_BELOW) return false;
    if (
      this.recommend.windowSec >= RECOMMEND_MAX_WINDOW_SEC &&
      Date.now() - this.recommend.lastFetchAt < this.recommendRefetchAfterMs()
    )
      return false;
    void this.fetchRecommend(relays);
    return true;
  }

  private async fetchRecommend(relays: string[]) {
    const generation = this.recommend.generation;
    const nowSec = Math.floor(Date.now() / 1000);
    this.recommend.fetching = true;
    this.recommend.lastFetchAt = Date.now();
    const state = { failed: false };
    try {
      const budget = new RecommendBudget(!!this.settings.dataSaver);
      await this.digRecommend(relays, generation, nowSec, budget);
    } catch {
      state.failed = true;
    } finally {
      this.recommend.fetching = false;
      if (generation !== this.recommend.generation) {
        if (this.recommendActive()) this.maybeFetchRecommend();
      } else if (this.recommendActive() && state.failed) {
        window.clearTimeout(this.recommend.timer);
        this.recommend.timer = 0;
        this.scheduleRecommend(
          Math.max(
            5000,
            this.recommend.lastDripAt
              ? RECOMMEND_DRIP_MS - (Date.now() - this.recommend.lastDripAt)
              : 0,
          ),
        );
      } else if (this.recommendActive()) this.rescheduleRecommend();
    }
  }

  private async digRecommend(
    relays: string[],
    generation: number,
    nowSec: number,
    budget: RecommendBudget,
  ) {
    const windowSec = this.recommend.windowSec;
    const expanding = windowSec < RECOMMEND_MAX_WINDOW_SEC;
    const nextWindowSec = !expanding
      ? RECOMMEND_MAX_WINDOW_SEC
      : windowSec < RECOMMEND_WINDOW_SEC
        ? RECOMMEND_WINDOW_SEC
        : windowSec < RECOMMEND_DISCOVERY_WINDOW_SEC
          ? RECOMMEND_DISCOVERY_WINDOW_SEC
          : RECOMMEND_MAX_WINDOW_SEC;
    const candidates = await this.fetchRecommendSlice(
      relays,
      expanding ? nowSec - nextWindowSec : nowSec - RECOMMEND_WINDOW_SEC,
      expanding && windowSec > 0 ? nowSec - windowSec : undefined,
      nowSec,
      budget,
    );
    if (generation !== this.recommend.generation) return;
    this.recommend.queue.merge(candidates);
    this.recommend.windowSec = nextWindowSec;
    this.recommend.queue.prune(nowSec);
    if (this.recommendActive()) this.rescheduleRecommend();
    if (
      this.recommend.windowSec < RECOMMEND_MAX_WINDOW_SEC &&
      this.recommend.queue.remaining() < RECOMMEND_BACKFILL_BELOW
    )
      await this.digRecommend(relays, generation, nowSec, budget);
  }

  private async fetchRecommendSlice(
    relays: string[],
    since: number,
    until: number | undefined,
    nowSec: number,
    budget: RecommendBudget,
  ): Promise<RecommendCandidate[]> {
    const limits = budget.sliceLimits(relays.length);
    const reactions: { event: NostrEvent; relay: string }[] = [];
    const notes: { event: NostrEvent; relay: string }[] = [];
    const noteIdCounts: number[] = [];
    const targets = relays.map((url, index) => ({ url, index }));
    await runLimited(targets, RECOMMEND_FETCH_CONCURRENCY, async ({ url, index }) => {
      const limit = limits.reactions[index];
      const found = (
        await oneShotQuery(
          url,
          { kinds: [7], since, ...(until === undefined ? {} : { until }), limit },
          RECOMMEND_QUERY_TIMEOUT_MS,
          limit,
        )
      ).filter((ev) => ev.kind === 7);
      reactions.push(...found.map((event) => ({ event, relay: url })));
      const ids = [
        ...new Set(
          found
            .map((ev) => reactionTargetId(ev))
            .filter((id): id is string => !!id && /^[0-9a-f]{64}$/.test(id)),
        ),
      ].slice(0, limits.noteIds[index]);
      noteIdCounts.push(ids.length);
      const chunks = Array.from({ length: Math.ceil(ids.length / RECOMMEND_NOTE_CHUNK) }, (_, i) =>
        ids.slice(i * RECOMMEND_NOTE_CHUNK, (i + 1) * RECOMMEND_NOTE_CHUNK),
      );
      const fetched = await chunks.reduce<Promise<NostrEvent[]>>(
        async (acc, chunk) => [
          ...(await acc),
          ...(await oneShotQuery(
            url,
            { kinds: [1], ids: chunk },
            RECOMMEND_QUERY_TIMEOUT_MS,
            chunk.length,
          )),
        ],
        Promise.resolve([]),
      );
      notes.push(...fetched.map((event) => ({ event, relay: url })));
    });
    budget.consume(
      reactions.length,
      noteIdCounts.reduce((sum, count) => sum + count, 0),
    );
    return buildCandidates(reactions, notes, nowSec, RECOMMEND_MAX_WINDOW_SEC);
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
