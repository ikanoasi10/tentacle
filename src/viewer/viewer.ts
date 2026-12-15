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
import { oneShotQueryResult, runLimited } from "../core/query";
import {
  buildCandidates,
  deletedCandidates,
  dropDeletedCandidates,
  buzzBackoffMs,
  buzzWindowStep,
  BuzzBudget,
  BuzzQueue,
  type BuzzCandidate,
} from "../core/buzz";
import { reactionTargetId } from "../core/reactions";
import type { NostrEvent } from "../types";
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
  BUZZ_BACKFILL_BELOW,
  BUZZ_DELETIONS_PER_NOTE,
  BUZZ_DRIP_MS,
  BUZZ_FETCH_CONCURRENCY,
  BUZZ_MAX_CARDS,
  BUZZ_MAX_WINDOW_SEC,
  BUZZ_NOTE_CHUNK,
  BUZZ_QUERY_TIMEOUT_MS,
  BUZZ_REFETCH_AFTER_MS,
  BUZZ_REFETCH_AFTER_SAVER_MS,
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
      this.syncBuzz();
    },
    onRemoved: (url, urls) => {
      this.panel.renderChips();
      this.nodeControl.remove(url);
      this.pool.setRelays(urls);
      this.aggregator.removeRelay(url);
      this.cardStage.removeRelay(url);
      this.empty.update();
      this.syncBuzz();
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
  private buzz: {
    queue: BuzzQueue;
    windowSec: number;
    relayKey: string;
    timer: number;
    fetching: boolean;
    lastFetchAt: number;
    lastDripAt: number;
    generation: number;
    abort: AbortController | null;
    failures: number;
    retryAt: number;
  } = {
    queue: new BuzzQueue(),
    windowSec: 0,
    relayKey: "",
    timer: 0,
    fetching: false,
    lastFetchAt: 0,
    lastDripAt: 0,
    generation: 0,
    abort: null,
    failures: 0,
    retryAt: 0,
  };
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
    this.syncBuzz();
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
        this.syncBuzz();
        this.empty.update();
      },
      buzzEnabled: () => !this.flavor.hosted,
      loginEnabled: () => this.loginEnabled,
      onLogin: () => this.panel.launchLogin(),
      onLogout: () => {
        this.identity.clearPubkey();
        this.settings.feed = undefined;
        this.save();
        this.identity.applyFeed();
        this.syncBuzz();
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
    this.leaveBuzz();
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
      this.cancelBuzzFetch();
      if (this.live) this.syncBuzz();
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
    const mode: LiveFeedMode =
      this.settings.feed === "follow" ? "follow" : this.buzzActive() ? "buzz" : "public";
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
    this.resetBuzz("", 0);
    this.identity.reset();
    this.cardStage.retainAuthors(new Set());
    this.identity.applyFeed();
    this.syncBuzz();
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
      if (this.buzzActive()) return;
      this.aggregator.push(ev, relay);
      void this.profileControl.ensure(ev.pubkey);
    };
    this.pool.onDelete = (id, pubkey) => {
      const wasReserved = this.buzz.queue.forgetId(id, pubkey);
      if (this.aggregator.retract(id, pubkey)) this.cardStage.splat(id, pubkey);
      if (wasReserved && this.buzzActive()) {
        window.clearTimeout(this.buzz.timer);
        this.buzz.timer = 0;
        this.scheduleBuzz(1000);
      }
    };
    this.pool.onReaction = (ev) => {
      const target = reactionTargetId(ev);
      if (target) this.cardStage.burstReaction(target, ev);
    };
  }

  private wireAggregator() {
    this.aggregator.canShow = () =>
      this.cardStage.activeCount() < (this.buzzActive() ? BUZZ_MAX_CARDS : MAX_CARDS);
    this.aggregator.onShow = (item) => {
      const queue = this.buzz.queue;
      const pending = queue.pending();
      const reserved = pending?.event.id === item.event.id ? pending : null;
      this.cardStage.show(item, (shown) => {
        if (!reserved || this.buzz.queue !== queue) return;
        if (shown) {
          queue.confirm(reserved.event.id);
          if (!this.settings.dataSaver)
            this.cardStage.scheduleReactions(item.event.id, reserved.reactionEvents);
        } else if (queue.reject(reserved.event.id) && this.buzzActive()) {
          window.clearTimeout(this.buzz.timer);
          this.buzz.timer = 0;
          this.scheduleBuzz(1000);
        }
      });
      this.updateReactionTargets();
    };
    this.aggregator.onDrop = (id) => {
      if (!this.buzz.queue.reject(id)) return;
      if (this.buzzActive()) {
        window.clearTimeout(this.buzz.timer);
        this.buzz.timer = 0;
        this.scheduleBuzz(1000);
      }
    };
    this.aggregator.onExtraCopy = (id, relay) => this.cardStage.extraCopy(id, relay);
    this.aggregator.onQueueChanged = () => this.updateReactionTargets();
  }

  private buzzActive(): boolean {
    return this.live && !this.flavor.hosted && this.settings.feed === "buzz";
  }

  private cancelBuzzFetch() {
    this.buzz.abort?.abort();
    this.buzz.abort = null;
    this.buzz.generation += 1;
    this.buzz.failures = 0;
    this.buzz.retryAt = 0;
  }

  private resetBuzz(relayKey: string, lastDripAt = this.buzz.lastDripAt) {
    if (this.buzz.queue.pending()) this.aggregator.dropBacklog();
    window.clearTimeout(this.buzz.timer);
    this.buzz.abort?.abort();
    this.buzz = {
      queue: new BuzzQueue(),
      windowSec: 0,
      relayKey,
      timer: 0,
      fetching: this.buzz.fetching,
      lastFetchAt: 0,
      lastDripAt,
      generation: this.buzz.generation + 1,
      abort: null,
      failures: 0,
      retryAt: 0,
    };
  }

  private leaveBuzz() {
    this.cancelBuzzFetch();
    const pending = this.buzz.queue.pending();
    if (pending) this.aggregator.dropBacklog();
    window.clearTimeout(this.buzz.timer);
    this.buzz.timer = 0;
    if (pending) this.buzz.queue.reject(pending.event.id);
  }

  private buzzRefetchAfterMs(): number {
    return this.settings.dataSaver ? BUZZ_REFETCH_AFTER_SAVER_MS : BUZZ_REFETCH_AFTER_MS;
  }

  private syncBuzz() {
    this.syncLivePlan();
    const relayKey = [...onRelays(this.settings)].sort().join("\n");
    if (relayKey !== this.buzz.relayKey) this.resetBuzz(relayKey);
    this.aggregator.allowStale = this.buzzActive();
    if (!this.buzzActive()) {
      this.leaveBuzz();
      return;
    }
    this.maybeFetchBuzz();
    this.scheduleBuzz(
      this.buzz.lastDripAt ? Math.max(BUZZ_DRIP_MS - (Date.now() - this.buzz.lastDripAt), 0) : 0,
    );
  }

  private scheduleBuzz(delayMs: number) {
    if (!this.buzzActive() || this.buzz.timer) return;
    this.buzz.timer = window.setTimeout(() => {
      this.buzz.timer = 0;
      this.dripBuzz();
    }, delayMs);
  }

  private rescheduleBuzz() {
    window.clearTimeout(this.buzz.timer);
    this.buzz.timer = 0;
    this.scheduleBuzz(
      this.buzz.lastDripAt ? Math.max(BUZZ_DRIP_MS - (Date.now() - this.buzz.lastDripAt), 0) : 0,
    );
  }

  private dripBuzz() {
    if (!this.buzzActive()) return;
    this.maybeFetchBuzz();
    if (!onRelays(this.settings).length) {
      this.scheduleBuzz(5000);
      return;
    }
    if (
      this.cardStage.activeCount() >= BUZZ_MAX_CARDS ||
      this.aggregator.queuedIds().length > 0 ||
      this.buzz.queue.pending()
    ) {
      this.scheduleBuzz(1000);
      return;
    }
    const nowSec = Math.floor(Date.now() / 1000);
    this.buzz.queue.prune(nowSec);
    const exclude = new Set([...this.cardStage.displayedIds(), ...this.aggregator.queuedIds()]);
    const item = this.buzz.queue.next(nowSec, exclude);
    if (!item) {
      this.maybeFetchBuzz();
      this.scheduleBuzz(
        this.buzz.queue.total(nowSec) > 0
          ? 1000
          : this.buzz.fetching
            ? 5000
            : Math.max(
                this.buzz.failures > 0
                  ? 0
                  : this.buzz.lastFetchAt + this.buzzRefetchAfterMs() - Date.now(),
                this.buzz.retryAt - Date.now(),
                1000,
              ),
      );
      return;
    }
    const relays = item.deliveredBy.filter((url) => onRelays(this.settings).includes(url));
    if (!relays.length || item.event.created_at < nowSec - BUZZ_MAX_WINDOW_SEC) {
      this.buzz.queue.forget(item.event.id);
      this.dripBuzz();
      return;
    }
    if (!this.aggregator.replay(item.event, relays)) {
      this.buzz.queue.forget(item.event.id);
      this.dripBuzz();
      return;
    }
    void this.profileControl.ensure(item.event.pubkey);
    this.buzz.lastDripAt = Date.now();
    this.maybeFetchBuzz();
    this.scheduleBuzz(BUZZ_DRIP_MS);
  }

  private maybeFetchBuzz(): boolean {
    if (!this.buzzActive() || this.buzz.fetching) return false;
    if (Date.now() < this.buzz.retryAt) return false;
    const relays = onRelays(this.settings);
    if (!relays.length) return false;
    const nowSec = Math.floor(Date.now() / 1000);
    this.buzz.queue.prune(nowSec);
    if (this.buzz.queue.remaining(nowSec) >= BUZZ_BACKFILL_BELOW) return false;
    if (
      this.buzz.failures === 0 &&
      this.buzz.windowSec >= BUZZ_MAX_WINDOW_SEC &&
      Date.now() - this.buzz.lastFetchAt < this.buzzRefetchAfterMs()
    )
      return false;
    void this.fetchBuzz(relays);
    return true;
  }

  private async fetchBuzz(relays: string[]) {
    const generation = this.buzz.generation;
    const controller = new AbortController();
    const nowSec = Math.floor(Date.now() / 1000);
    this.buzz.abort = controller;
    this.buzz.fetching = true;
    const state = { outcome: "failed" as "ok" | "partial" | "failed" | "stale" };
    try {
      const budget = new BuzzBudget(!!this.settings.dataSaver);
      state.outcome = await this.digBuzz(relays, generation, nowSec, budget, controller.signal);
    } catch {
      state.outcome = controller.signal.aborted ? "stale" : "failed";
    } finally {
      if (this.buzz.abort === controller) this.buzz.abort = null;
      this.buzz.fetching = false;
      if (generation !== this.buzz.generation || state.outcome === "stale") {
        if (this.buzzActive()) this.maybeFetchBuzz();
      } else if (state.outcome === "ok") {
        this.buzz.failures = 0;
        this.buzz.retryAt = 0;
        if (this.buzzActive()) this.rescheduleBuzz();
      } else if (this.buzzActive()) {
        this.buzz.failures += 1;
        this.buzz.retryAt = Date.now() + buzzBackoffMs(this.buzz.failures);
        this.rescheduleBuzz();
      }
    }
  }

  private async digBuzz(
    relays: string[],
    generation: number,
    nowSec: number,
    budget: BuzzBudget,
    signal: AbortSignal,
  ): Promise<"ok" | "partial" | "failed" | "stale"> {
    const step = buzzWindowStep(this.buzz.windowSec, nowSec);
    const slice = await this.fetchBuzzSlice(
      relays,
      step.sinceSec,
      step.untilSec,
      nowSec,
      budget,
      signal,
    );
    if (signal.aborted || generation !== this.buzz.generation) return "stale";
    const wasReserved = slice.deleted
      .map((candidate) => {
        const reserved = this.buzz.queue.forgetId(candidate.event.id, candidate.event.pubkey);
        if (this.aggregator.retract(candidate.event.id, candidate.event.pubkey))
          this.cardStage.splat(candidate.event.id, candidate.event.pubkey);
        return reserved;
      })
      .some(Boolean);
    if (slice.status === "failed") return "failed";
    this.buzz.queue.merge(slice.candidates, nowSec);
    this.buzz.windowSec = step.nextWindowSec;
    this.buzz.lastFetchAt = Date.now();
    this.buzz.queue.prune(nowSec);
    if (this.buzzActive()) this.rescheduleBuzz();
    if (wasReserved && this.buzzActive()) {
      window.clearTimeout(this.buzz.timer);
      this.buzz.timer = 0;
      this.scheduleBuzz(1000);
    }
    if (slice.status === "partial") return "partial";
    if (
      this.buzz.windowSec < BUZZ_MAX_WINDOW_SEC &&
      this.buzz.queue.remaining(nowSec) < BUZZ_BACKFILL_BELOW
    )
      return this.digBuzz(relays, generation, nowSec, budget, signal);
    return "ok";
  }

  private async fetchBuzzSlice(
    relays: string[],
    since: number,
    until: number | undefined,
    nowSec: number,
    budget: BuzzBudget,
    signal: AbortSignal,
  ): Promise<{
    candidates: BuzzCandidate[];
    deleted: BuzzCandidate[];
    status: "ok" | "partial" | "failed";
  }> {
    const limits = budget.sliceLimits(relays.length);
    const reactions: { event: NostrEvent; relay: string }[] = [];
    const notes: { event: NostrEvent; relay: string }[] = [];
    const counts = { reactions: 0, noteIds: 0, succeeded: 0 };
    const targets = relays.map((url, index) => ({ url, index }));
    await runLimited(
      targets,
      BUZZ_FETCH_CONCURRENCY,
      async ({ url, index }) => {
        const limit = limits.reactions[index];
        const found = await oneShotQueryResult(
          url,
          { kinds: [7], since, ...(until === undefined ? {} : { until }), limit },
          BUZZ_QUERY_TIMEOUT_MS,
          limit,
          signal,
        );
        counts.reactions += found.events.length;
        if (!found.ok) return;
        const ids = [
          ...new Set(
            found.events
              .filter((ev) => ev.kind === 7)
              .map((ev) => reactionTargetId(ev))
              .filter((id): id is string => !!id && /^[0-9a-f]{64}$/.test(id)),
          ),
        ].slice(0, limits.noteIds[index]);
        counts.noteIds += ids.length;
        const chunks = Array.from({ length: Math.ceil(ids.length / BUZZ_NOTE_CHUNK) }, (_, i) =>
          ids.slice(i * BUZZ_NOTE_CHUNK, (i + 1) * BUZZ_NOTE_CHUNK),
        );
        const fetched = await chunks.reduce<Promise<NostrEvent[] | null>>(async (acc, chunk) => {
          const held = await acc;
          if (held === null) return null;
          const result = await oneShotQueryResult(
            url,
            { kinds: [1], ids: chunk },
            BUZZ_QUERY_TIMEOUT_MS,
            chunk.length,
            signal,
          );
          return result.ok ? [...held, ...result.events] : null;
        }, Promise.resolve([]));
        if (fetched === null) return;
        counts.succeeded += 1;
        reactions.push(
          ...found.events.filter((ev) => ev.kind === 7).map((event) => ({ event, relay: url })),
        );
        notes.push(...fetched.map((event) => ({ event, relay: url })));
      },
      signal,
    );
    budget.consume(counts.reactions, counts.noteIds);
    if (signal.aborted || counts.succeeded === 0)
      return { candidates: [], deleted: [], status: "failed" };
    const candidates = buildCandidates(reactions, notes, nowSec, BUZZ_MAX_WINDOW_SEC);
    const partial = counts.succeeded < relays.length;
    if (!candidates.length) return { candidates, deleted: [], status: partial ? "partial" : "ok" };
    const deletions: NostrEvent[] = [];
    const verified = new Set<string>();
    const deleteTargets = relays
      .map((url) => ({
        url,
        own: candidates.filter((candidate) => candidate.deliveredBy.includes(url)),
      }))
      .filter((target) => target.own.length > 0);
    await runLimited(
      deleteTargets,
      BUZZ_FETCH_CONCURRENCY,
      async ({ url, own }) => {
        const chunks = Array.from({ length: Math.ceil(own.length / BUZZ_NOTE_CHUNK) }, (_, i) =>
          own.slice(i * BUZZ_NOTE_CHUNK, (i + 1) * BUZZ_NOTE_CHUNK),
        );
        const relayOk = await chunks.reduce<Promise<boolean>>(async (acc, chunk) => {
          if (!(await acc)) return false;
          const ids = chunk.map((candidate) => candidate.event.id);
          const authors = [...new Set(chunk.map((candidate) => candidate.event.pubkey))];
          const result = await oneShotQueryResult(
            url,
            { kinds: [5], authors, "#e": ids, limit: ids.length * BUZZ_DELETIONS_PER_NOTE },
            BUZZ_QUERY_TIMEOUT_MS,
            ids.length * BUZZ_DELETIONS_PER_NOTE,
            signal,
          );
          deletions.push(...result.events);
          return result.ok;
        }, Promise.resolve(true));
        if (relayOk) verified.add(url);
      },
      signal,
    );
    const deleted = deletedCandidates(candidates, deletions);
    if (signal.aborted || verified.size === 0) return { candidates: [], deleted, status: "failed" };
    return {
      candidates: dropDeletedCandidates(candidates, deletions, verified),
      deleted,
      status: partial || verified.size < deleteTargets.length ? "partial" : "ok",
    };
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
