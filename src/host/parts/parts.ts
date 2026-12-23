import "@ui-sdk/web/button";
import "@ui-sdk/web/field";
import "@ui-sdk/web/input";
import "@ui-sdk/web/popover";
import "@ui-sdk/web/segmented-control";
import "@ui-sdk/web/switch";
import "@ui-sdk/web/tooltip";
import { BOOT_FADE_MS, BOOT_MAX_MS, SETTINGS_KEY } from "../../constants";
import { locale, resolveLocale, setLocale, t } from "../../core/i18n";
import type { RelayStatus } from "../../core/pool";
import { cancelTimeout, scheduleTimeout } from "../../core/schedule";
import { parsePubkey } from "../../core/text";
import { toolbarRelayIcon } from "../../viewer/nodes/nodes.view";
import { embedRuntime } from "../../viewer/runtime";
import { defineViewer, viewerInternal, type TentacleViewer } from "../../viewer/viewer";
import { BombControl } from "../bomb/bomb";
import { FeedControl } from "../feed/feed";
import { hostCss } from "../host.css";
import { SettingsPanel } from "../panel/panel";
import { partBarHtml, partCss, type PartKind } from "./parts.view";
import { RelayImport } from "../relay-import";
import { sanitizeSettings, withoutLegacyPubkey } from "./settings-sanitize";
import { syncThemeStage } from "../theme-stage";
import { POPOVER_ALIGNS, POPOVER_SIDES, type PopoverPlacement } from "../popover.view";
import { fetchReadRelays as fetchReadRelaysFrom, type FetchedReadRelays } from "../read-relays";
import { RelayControl } from "../relays/relays";
import {
  emptySettings,
  localSettingsStore,
  memorySettingsStore,
  onRelays,
  type Settings,
  type SettingsStore,
} from "../settings";
import { ThemeControl } from "../theme/theme";
import { syncToolButtonLabel } from "../../ui/tooltip.view";

export type { FetchedReadRelays } from "../read-relays";
export type { RelayEntry, Settings, SettingsStore } from "../settings";

export interface TentaclePartsState {
  pubkey: string | null;
  feed: Settings["feed"];
  relays: string[];
  theme: Settings["theme"];
  customTheme: Settings["customTheme"];
  dataSaver: boolean;
}

export interface TentaclePartsConfig {
  viewer?: TentacleViewer | string;
  settingsStore?: SettingsStore;
  initialSettings?: Settings;
  hasStorage?: boolean;
  buzzEnabled?: boolean;
  login?: { launch: () => void; onLogout?: () => void };
  pubkeyStore?: {
    load: () => string | null;
    save: (pubkey: string | null) => void;
  };
  getPubkey?: () => Promise<string | null>;
  onClear?: () => Promise<void> | void;
  onChange?: (state: TentaclePartsState) => void;
  hideWhileLoading?: boolean;
}

export type TentaclePartOptions = PopoverPlacement;

export interface TentacleParts {
  ready: Promise<void>;
  feedControl: (options?: TentaclePartOptions) => HTMLElement;
  relayControl: (options?: TentaclePartOptions) => HTMLElement;
  themeControl: (options?: TentaclePartOptions) => HTMLElement;
  clearControl: (options?: TentaclePartOptions) => HTMLElement;
  applyPubkey: (value: string | null) => void;
  clearLocalData: () => Promise<void>;
  getState: () => TentaclePartsState;
  dispose: () => void;
}

interface PartRecord {
  kind: PartKind;
  options: TentaclePartOptions;
  el: HTMLElement;
  root: ShadowRoot;
  feed?: FeedControl;
  relayPanel?: SettingsPanel;
  theme?: ThemeControl;
  clear?: BombControl;
  relayPopOpen?: boolean;
}

export function fetchReadRelays(
  pubkey: string,
  currentRelays: string[] = [],
  signal?: AbortSignal,
): Promise<FetchedReadRelays> {
  return fetchReadRelaysFrom(pubkey, currentRelays, true, signal);
}

// allow-comment
// Viewer registration cannot be undone, so its record stays at
// module level, not per controller.
const viewerState: { definedByParts: boolean; buzzEnabled: boolean | null } = {
  definedByParts: false,
  buzzEnabled: null,
};
const activeParts: { current: PartsController | null } = { current: null };
const wiredViewers = new WeakSet<object>();
const bootDoneViewers = new WeakSet<object>();

class PartsController implements TentacleParts {
  ready: Promise<void>;

  // allow-comment
  // Controls hold this settings object by reference, so it is mutated
  // in place and never replaced.
  private settings: Settings = emptySettings();
  private parts: PartRecord[] = [];
  private relayStatuses = new Map<string, RelayStatus>();
  private store: SettingsStore;
  private syncClear: boolean;
  private pageOwnsKey: boolean;

  private viewer: TentacleViewer | null = null;
  private wiredViewer = false;
  private booting = true;
  private bootTimer: number | undefined;
  private viewerBusy = false;

  private readyDone = false;
  private clearing = false;
  private disposed = false;
  private preReadyPubkey: { set: boolean; value: string | null } = { set: false, value: null };
  private pubkeyGeneration = 0;
  private lastNotified = "";

  private clearQueue: Promise<void> = Promise.resolve();
  private clearChannel: BroadcastChannel | null = null;

  private viewerObserver: MutationObserver | null = null;
  private langObserver: MutationObserver | null = null;
  private mq: MediaQueryList | null = null;

  private relayOps = new RelayControl({
    settings: () => this.settings,
    clearing: () => this.clearing,
    save: () => this.save(),
    onChanged: () => {
      const urls = new Set(onRelays(this.settings));
      [...this.relayStatuses.keys()].forEach((url) => {
        if (!urls.has(url)) this.relayStatuses.delete(url);
      });
      this.applyRelays();
      if (this.viewer) viewerInternal(this.viewer)?.setPositions(this.settings.positions);
      this.parts.forEach((part) => part.relayPanel?.renderChips());
      this.updateEmpty();
      this.notify();
    },
  });

  private relayImport = new RelayImport({
    pubkey: () => this.settings.pubkey,
    currentRelays: () => onRelays(this.settings),
    blocked: () => this.clearing,
    launchLogin: () => this.config.login?.launch(),
    fetch: (pubkey, currentRelays, signal) =>
      fetchReadRelaysFrom(pubkey, currentRelays, true, signal),
    applyRelayList: (event) => {
      if (this.viewer) viewerInternal(this.viewer)?.applyRelayList(event);
    },
    mergeRelays: (urls) => this.relayOps.merge(urls),
    onBusyChange: (busy) => {
      this.updateLoading();
      if (this.viewer) viewerInternal(this.viewer)?.setImportBusy(busy);
    },
  });

  constructor(private config: TentaclePartsConfig) {
    if (activeParts.current && !activeParts.current.disposed)
      throw new Error("tentacle-parts: only one parts controller per page");
    activeParts.current = this;
    const hasStorage = config.hasStorage ?? true;
    const baseStore =
      config.settingsStore ?? (hasStorage ? localSettingsStore : memorySettingsStore());
    this.pageOwnsKey = !!(config.login || config.pubkeyStore || config.getPubkey);
    this.store = this.pageOwnsKey ? baseStore : withoutLegacyPubkey(baseStore);
    this.syncClear = baseStore === localSettingsStore;
    try {
      this.defineViewerOnce();
      if (config.viewer !== undefined) this.assertViewerElement(this.resolveViewer());
    } catch (error) {
      activeParts.current = null;
      throw error;
    }
    this.ready = this.load();
  }

  private async load(): Promise<void> {
    try {
      const loaded = this.config.initialSettings ?? this.store.load();
      const settings = loaded instanceof Promise ? await loaded : loaded;
      Object.assign(this.settings, sanitizeSettings(settings, this.pageOwnsKey));
    } catch {
      Object.assign(this.settings, emptySettings());
    }
    if (this.disposed) return;
    const savedRaw = ((): string | null => {
      try {
        return this.config.pubkeyStore?.load() ?? null;
      } catch {
        return null;
      }
    })();
    const saved = savedRaw ? parsePubkey(savedRaw) : null;
    const pk = this.preReadyPubkey.set
      ? this.preReadyPubkey.value
      : (saved ?? this.settings.pubkey ?? this.settings.legacyPubkey);
    if (pk) {
      this.settings.pubkey = pk;
      if (saved !== pk) this.savePubkey(pk);
    } else {
      delete this.settings.pubkey;
      if (this.preReadyPubkey.set || savedRaw) this.savePubkey(null);
    }
    const legacy = !!this.settings.legacyPubkey;
    if (legacy) delete this.settings.legacyPubkey;
    this.readyDone = true;
    if (legacy) this.save();
    setLocale(resolveLocale(this.parts[0]?.el));
    this.ensureViewer();
    this.parts.forEach((part) => this.renderPart(part));
    this.applyAll();
    this.startObservers();
    this.notify();
    if (this.disposed) return;
    this.startGetPubkey();
    this.startClearSync();
  }

  private startGetPubkey() {
    if (!this.config.getPubkey) return;
    const generation = this.pubkeyGeneration;
    void this.config
      .getPubkey()
      .then((value) => {
        if (value && !this.disposed && generation === this.pubkeyGeneration)
          this.applyPubkey(value);
      })
      .catch(() => {});
  }

  private startClearSync() {
    if (!this.syncClear) return;
    window.addEventListener("storage", this.onStorage);
    try {
      this.clearChannel = new BroadcastChannel("tentacle-local-data");
      this.clearChannel.onmessage = (e: MessageEvent) => {
        if (!this.clearing)
          void this.clearAll(true, !!(e.data as { official?: boolean })?.official);
      };
    } catch {}
  }

  private defineViewerOnce() {
    if (customElements.get("tentacle-viewer") && !viewerState.definedByParts)
      throw new Error(
        "tentacle-parts: tentacle-viewer is already defined; load this bundle on its own, " +
          "not together with the viewer bundle",
      );
    viewerState.definedByParts = true;
    const buzzEnabled = this.config.buzzEnabled ?? true;
    // allow-comment
    // The viewer runtime is fixed at first definition, so a later
    // controller must not claim a different buzz setting than it got.
    viewerState.buzzEnabled ??= buzzEnabled;
    defineViewer({
      ...embedRuntime,
      buzzEnabled: viewerState.buzzEnabled,
      // allow-comment
      // Lookup relays stay on for the follow-list fallback, unlike the
      // embed; direct author-relay profile fetches stay off.
      lookupEnabled: true,
    });
  }

  private buzzEnabled(): boolean {
    return (this.config.buzzEnabled ?? true) && (viewerState.buzzEnabled ?? true);
  }

  private effectiveFeed(): Settings["feed"] {
    return this.settings.feed === "buzz" && !this.buzzEnabled() ? undefined : this.settings.feed;
  }

  private get showLogin(): boolean {
    return !!this.config.login;
  }

  private save(): boolean {
    if (!this.readyDone && !this.clearing) return false;
    return this.store.save(this.settings) !== false;
  }

  private notify() {
    if (!this.readyDone || this.disposed) return;
    const state = this.getState();
    const key = JSON.stringify(state);
    if (key === this.lastNotified) return;
    this.lastNotified = key;
    try {
      this.config.onChange?.(state);
    } catch (error) {
      console.warn("tentacle-parts: onChange failed", error);
    }
  }

  getState(): TentaclePartsState {
    return {
      pubkey: this.settings.pubkey ?? null,
      feed: this.effectiveFeed(),
      relays: onRelays(this.settings),
      theme: this.settings.theme,
      customTheme: this.settings.customTheme ? { ...this.settings.customTheme } : undefined,
      dataSaver: !!this.settings.dataSaver,
    };
  }

  feedControl(options: TentaclePartOptions = {}): HTMLElement {
    return this.createPart("feed", options);
  }

  relayControl(options: TentaclePartOptions = {}): HTMLElement {
    return this.createPart("relay", options);
  }

  themeControl(options: TentaclePartOptions = {}): HTMLElement {
    return this.createPart("theme", options);
  }

  clearControl(options: TentaclePartOptions = {}): HTMLElement {
    return this.createPart("clear", options);
  }

  private createPart(kind: PartKind, options: TentaclePartOptions): HTMLElement {
    if (this.disposed) throw new Error("tentacle-parts: this controller is disposed");
    if (
      !options ||
      typeof options !== "object" ||
      (options.align !== undefined && !POPOVER_ALIGNS.includes(options.align)) ||
      (options.side !== undefined && !POPOVER_SIDES.includes(options.side))
    )
      throw new Error("tentacle-parts: invalid placement");
    const el = document.createElement("div");
    el.dataset.tentaclePart = kind;
    const root = el.attachShadow({ mode: "open" });
    const part: PartRecord = { kind, options: { ...options }, el, root };
    this.parts.push(part);
    this.langObserver?.observe(el, { attributes: true, attributeFilter: ["lang"] });
    if (this.readyDone) {
      this.ensureViewer();
      this.refreshLocale();
      this.renderPart(part);
    } else {
      root.innerHTML = `<style>${hostCss}${partCss}</style><div class="hoststage"></div>`;
    }
    return el;
  }

  private resetPart(part: PartRecord) {
    part.theme?.stop();
    part.clear?.stop();
    part.feed = undefined;
    part.relayPanel = undefined;
    part.theme = undefined;
    part.clear = undefined;
    part.relayPopOpen = false;
  }

  private renderPart(part: PartRecord) {
    this.resetPart(part);
    part.root.innerHTML = `<style>${hostCss}${partCss}</style>
      <div class="hoststage"><div class="portal-anchor"></div>${partBarHtml(part.kind, part.options)}</div>`;
    if (part.kind === "feed") this.wireFeedPart(part);
    else if (part.kind === "relay") this.wireRelayPart(part);
    else if (part.kind === "theme") this.wireThemePart(part);
    else this.wireClearPart(part);
    this.syncThemeStage(part);
    this.updateLoading();
    this.updateEmpty();
  }

  private wireFeedPart(part: PartRecord) {
    part.feed = new FeedControl({
      root: part.root,
      settings: this.settings,
      save: () => this.save(),
      onChange: () => {
        this.applyFeed();
        this.refreshFeed();
        this.updateEmpty();
        this.notify();
      },
      buzzEnabled: () => this.buzzEnabled(),
      clearing: () => this.clearing,
      showLogin: () => this.showLogin,
      placement: part.options,
      onLogin: () => this.config.login?.launch(),
      onLogout: () => {
        this.settings.feed = undefined;
        this.save();
        this.applyFeed();
        this.applyPubkey(null);
        this.config.login?.onLogout?.();
        this.refreshFeed();
        this.updateEmpty();
      },
    });
    part.feed.wire();
  }

  private wireRelayPart(part: PartRecord) {
    part.relayPanel = new SettingsPanel({
      root: part.root,
      settings: this.settings,
      statusOf: (url) => this.relayStatuses.get(url) ?? "closed",
      addRelay: (url, manual) => this.relayOps.add(url, manual),
      removeRelay: (url) => this.relayOps.remove(url),
      onEasyAdd: () => this.relayImport.easyAdd(),
      save: () => {
        this.save();
        this.applySaver();
        this.parts.forEach((candidate) => candidate.relayPanel?.syncSaverState());
        this.notify();
      },
      clearing: () => this.clearing,
      showLogin: () => this.showLogin,
    });
    this.wireRelayPopover(part);
    part.relayPanel.renderChips();
    part.relayPanel.wireImport();
    part.relayPanel.wireSaver();
  }

  private wireThemePart(part: PartRecord) {
    part.theme = new ThemeControl({
      root: part.root,
      settings: this.settings,
      save: () => {
        this.save();
        this.applyTheme();
        this.syncThemeStages();
        this.parts.forEach((candidate) => candidate.theme?.refresh());
        this.notify();
      },
      clearing: () => this.clearing,
      placement: part.options,
    });
    part.theme.start();
    part.theme.wire();
    part.theme.resolve();
  }

  private wireClearPart(part: PartRecord) {
    part.clear = new BombControl({
      root: part.root,
      onClear: () => void this.clearAll(false),
      placement: part.options,
    });
    part.clear.wire();
  }

  private wireRelayPopover(part: PartRecord) {
    const pop = part.root.querySelector(".toolbar ui-popover") as HTMLElement | null;
    pop?.addEventListener("openchange", (e) => {
      const btn = pop.querySelector(".toolbtn") as HTMLElement;
      const open = (e as CustomEvent).detail.value as boolean;
      btn.innerHTML = open ? "×" : toolbarRelayIcon;
      syncToolButtonLabel(btn, t().relaySettings, open, part.root.querySelector(".relaytip"));
      part.relayPopOpen = open;
      this.updateEmpty();
    });
  }

  private resolveViewer(): TentacleViewer | null {
    if (this.config.viewer instanceof HTMLElement) return this.config.viewer as TentacleViewer;
    if (typeof this.config.viewer === "string")
      return document.querySelector(this.config.viewer) as TentacleViewer | null;
    return document.querySelector("tentacle-viewer") as TentacleViewer | null;
  }

  private assertViewerElement(viewer: TentacleViewer | null) {
    if (viewer && viewer.tagName !== "TENTACLE-VIEWER")
      throw new Error("tentacle-parts: viewer must be a tentacle-viewer element");
  }

  private ensureViewer() {
    if (this.disposed) return;
    const resolved = this.resolveViewer();
    const viewer = resolved?.tagName === "TENTACLE-VIEWER" ? resolved : null;
    this.ensureViewerObserver();
    if (!viewer) {
      if (this.viewer && !this.viewer.isConnected) this.unwireViewer();
      return;
    }
    if (this.viewer === viewer) return;
    if (wiredViewers.has(viewer))
      throw new Error("tentacle-parts: this viewer already has parts wired to it");
    this.unwireViewer();
    this.wireViewer(viewer);
    if (this.readyDone) this.applyAll();
    this.updateLoading();
  }

  private ensureViewerObserver() {
    if (this.viewerObserver || typeof MutationObserver === "undefined") return;
    this.viewerObserver = new MutationObserver(() => {
      this.ensureViewer();
      this.refreshLocale();
    });
    this.viewerObserver.observe(document.documentElement, { childList: true, subtree: true });
  }

  private wireViewer(viewer: TentacleViewer) {
    this.viewer = viewer;
    wiredViewers.add(viewer);
    this.wiredViewer = true;
    this.booting = !bootDoneViewers.has(viewer);
    cancelTimeout(this.bootTimer);
    this.bootTimer = scheduleTimeout(() => {
      this.booting = false;
      this.updateLoading();
    }, BOOT_MAX_MS + BOOT_FADE_MS);
    viewer.addEventListener("tentacle-relay-status", this.onRelayStatus);
    viewer.addEventListener("tentacle-relay-move", this.onRelayMove);
    viewerInternal(viewer)?.setHooks({
      onReady: () => {
        if (this.relayImport.busy) viewerInternal(viewer)?.setImportBusy(true);
      },
      onBootDone: () => {
        bootDoneViewers.add(viewer);
        this.booting = false;
        cancelTimeout(this.bootTimer);
        this.updateLoading();
      },
      onBusyChange: (busy) => {
        this.viewerBusy = busy;
        this.updateLoading();
      },
      onEmptyLogin: () => {
        if (this.clearing)
          throw new Error("tentacle-viewer: login is not available while clearing local data");
        if (!this.showLogin) throw new Error("tentacle-viewer: login is not available");
        this.config.login?.launch();
      },
    });
  }

  private unwireViewer() {
    if (!this.viewer) return;
    this.viewer.removeEventListener("tentacle-relay-status", this.onRelayStatus);
    this.viewer.removeEventListener("tentacle-relay-move", this.onRelayMove);
    if (this.wiredViewer) {
      viewerInternal(this.viewer)?.setHooks({});
      wiredViewers.delete(this.viewer);
    }
    this.wiredViewer = false;
    this.viewer = null;
    this.viewerBusy = false;
  }

  private onRelayStatus = (e: Event) => {
    const { url, status } = (e as CustomEvent).detail as { url: string; status: RelayStatus };
    this.relayStatuses.set(url, status);
    this.parts.forEach((part) => {
      const chip = part.root.querySelector(`.chip[data-url="${CSS.escape(url)}"]`);
      const dot = chip?.querySelector("[data-dot]") as HTMLElement | null;
      if (dot) dot.className = `dot ${status}`;
      if (chip) chip.classList.toggle("down", status === "closed" || status === "error");
    });
  };

  private onRelayMove = (e: Event) => {
    const { positions } = (e as CustomEvent).detail as { positions: Settings["positions"] };
    this.settings.positions = {
      ...this.settings.positions,
      ...Object.fromEntries(Object.entries(positions).map(([url, pos]) => [url, { ...pos }])),
    };
    this.save();
  };

  private onStorage = (e: StorageEvent) => {
    if (e.key === SETTINGS_KEY && e.newValue === null && e.oldValue !== null && !this.clearing)
      void this.clearAll(true);
  };

  private startObservers() {
    this.langObserver = new MutationObserver(() => this.refreshLocale());
    this.langObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["lang"],
    });
    this.parts.forEach((part) =>
      this.langObserver?.observe(part.el, { attributes: true, attributeFilter: ["lang"] }),
    );
    this.mq = window.matchMedia("(prefers-color-scheme: light)");
    this.mq.addEventListener("change", this.onMqChange);
  }

  private onMqChange = () => this.syncThemeStages();

  private langPart(): PartRecord | undefined {
    return this.parts.find((part) => part.el.closest("[lang]"));
  }

  private applyViewerLang(langPart = this.langPart()) {
    const lang =
      langPart?.el.closest("[lang]")?.getAttribute("lang") || document.documentElement.lang;
    if (lang) this.viewer?.setAttribute("lang", lang);
    else this.viewer?.removeAttribute("lang");
  }

  private refreshLocale() {
    if (!this.readyDone || this.disposed) return;
    const langPart = this.langPart();
    const next = resolveLocale(langPart?.el ?? this.parts[0]?.el);
    this.applyViewerLang(langPart);
    if (next === locale()) return;
    setLocale(next);
    this.parts.forEach((part) => this.renderPart(part));
  }

  private applyAll() {
    this.ensureViewer();
    this.applyViewerLang();
    this.applyRelays();
    this.applyFeed();
    this.applyTheme();
    this.applySaver();
    if (this.viewer) {
      viewerInternal(this.viewer)?.setPositions(this.settings.positions);
      if (this.settings.pubkey) this.viewer.setAttribute("pubkey", this.settings.pubkey);
      else this.viewer.removeAttribute("pubkey");
    }
    this.syncThemeStages();
    this.updateEmpty();
  }

  private setViewerAttribute(name: string, value: string | undefined) {
    if (!this.viewer) return;
    if (value === undefined) this.viewer.removeAttribute(name);
    else this.viewer.setAttribute(name, value);
  }

  private applyRelays() {
    if (!this.viewer) return;
    const internal = viewerInternal(this.viewer);
    if (internal) internal.setRelays(onRelays(this.settings));
    else this.viewer.setAttribute("relays", onRelays(this.settings).join(" "));
  }

  private applyFeed() {
    this.setViewerAttribute("feed", this.effectiveFeed());
  }

  private applyTheme() {
    this.setViewerAttribute("theme", this.settings.theme);
    const custom = this.settings.customTheme;
    this.setViewerAttribute(
      "custom-theme",
      custom ? [custom.bg, custom.surface, custom.accent].join(",") : undefined,
    );
  }

  private applySaver() {
    this.setViewerAttribute("data-saver", this.settings.dataSaver ? "" : undefined);
  }

  private syncThemeStages() {
    this.parts.forEach((part) => this.syncThemeStage(part));
  }

  private syncThemeStage(part: PartRecord) {
    const stage = part.root.querySelector(".hoststage") as HTMLElement | null;
    if (stage) syncThemeStage(stage, this.settings);
  }

  private refreshFeed() {
    this.parts.forEach((part) => part.feed?.refresh());
  }

  private updateEmpty() {
    const hasRelays = onRelays(this.settings).length > 0;
    const followGuide = this.settings.feed === "follow" && !this.settings.pubkey && this.showLogin;
    if (this.viewer)
      viewerInternal(this.viewer)?.setEmptyGuide(
        followGuide ? "login" : hasRelays ? "none" : "relay",
      );
    this.parts.forEach((part) => {
      part.root
        .querySelector(".toolbar .toolbtn")
        ?.classList.toggle("attention", !part.relayPopOpen && !hasRelays);
    });
  }

  private updateLoading() {
    const loading =
      (this.config.hideWhileLoading ?? true) &&
      (this.booting || this.viewerBusy || this.relayImport.busy);
    this.parts.forEach((part) => {
      const stage = part.root.querySelector(".hoststage");
      stage?.classList.toggle("loading", loading);
      stage?.classList.toggle("booting", loading && this.booting);
    });
  }

  applyPubkey(value: string | null): void {
    if (this.disposed) return;
    const pk = value ? parsePubkey(value) : null;
    if (value && !pk) throw new Error("tentacle-parts: invalid pubkey");
    this.pubkeyGeneration += 1;
    if (!this.readyDone) this.preReadyPubkey = { set: true, value: pk };
    if (pk !== this.settings.pubkey) this.relayImport.cancel();
    this.savePubkey(pk);
    if (pk) this.settings.pubkey = pk;
    else delete this.settings.pubkey;
    this.ensureViewer();
    if (pk) this.viewer?.setAttribute("pubkey", pk);
    else this.viewer?.removeAttribute("pubkey");
    this.parts.forEach((part) => part.relayPanel?.syncImport());
    this.refreshFeed();
    this.updateEmpty();
    this.notify();
    if (pk) this.relayImport.resumeAfterLogin();
  }

  private savePubkey(pubkey: string | null) {
    try {
      this.config.pubkeyStore?.save(pubkey);
    } catch (error) {
      console.warn("tentacle-parts: failed to save the pubkey", error);
    }
  }

  clearLocalData(): Promise<void> {
    if (this.disposed) return Promise.resolve();
    return this.clearAll(false);
  }

  private clearAll(external: boolean, official = false): Promise<void> {
    this.clearing = true;
    const run = this.clearQueue.then(() => this.clearOnce(external, official));
    this.clearQueue = run.catch(() => {});
    return run;
  }

  private async clearOnce(external: boolean, official = false) {
    try {
      await this.ready;
    } catch {
      this.clearing = false;
      return;
    }
    if (this.disposed && activeParts.current && activeParts.current !== this) {
      this.clearing = false;
      return;
    }
    this.relayImport.cancel();
    this.clearing = true;
    this.relayImport.disarmPending();
    try {
      if (!external) {
        try {
          this.clearChannel?.postMessage({ type: "clear", official: this.pageOwnsKey });
        } catch {}
      }
      const pubkey = this.settings.pubkey;
      const generation = this.pubkeyGeneration;
      try {
        await this.store.clear();
      } catch (error) {
        console.warn("tentacle-parts: failed to clear saved settings", error);
      }
      this.resetSettingsInPlace();
      if (!external || official) {
        try {
          await this.config.onClear?.();
        } catch (error) {
          console.warn("tentacle-parts: onClear failed", error);
        }
        if (this.pageOwnsKey) {
          if (this.disposed) {
            delete this.settings.pubkey;
            // allow-comment
            // A clear already running must drop the saved key even
            // after dispose, but never a newer controller's key.
            if (!activeParts.current || activeParts.current === this) this.savePubkey(null);
          } else this.applyPubkey(null);
        } else if (pubkey && generation === this.pubkeyGeneration) this.settings.pubkey = pubkey;
      } else if (pubkey && generation === this.pubkeyGeneration) {
        this.settings.pubkey = pubkey;
      }
      try {
        await this.viewer?.clearCache();
      } catch {}
      if (this.disposed) return;
      this.refreshAfterClear();
    } finally {
      this.clearing = false;
    }
  }

  private resetSettingsInPlace() {
    const fresh = emptySettings();
    this.settings.relays = fresh.relays;
    this.settings.positions = fresh.positions;
    this.settings.feed = undefined;
    this.settings.theme = undefined;
    this.settings.customTheme = undefined;
    this.settings.dataSaver = undefined;
  }

  private refreshAfterClear() {
    this.applyAll();
    this.parts.forEach((part) => {
      part.theme?.resolve();
      part.theme?.refresh();
      part.feed?.refresh();
      part.relayPanel?.renderChips();
      part.relayPanel?.syncSaverState();
      part.relayPanel?.syncImport();
    });
    this.syncThemeStages();
    this.updateEmpty();
    this.notify();
    if (!onRelays(this.settings).length) this.openRelaySettings();
  }

  private openRelaySettings() {
    const part = this.parts.find(
      (candidate) => candidate.kind === "relay" && !candidate.relayPopOpen,
    );
    (part?.root.querySelector(".toolbar .toolbtn") as HTMLElement | null)?.click();
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    if (activeParts.current === this) activeParts.current = null;
    this.relayImport.cancel();
    this.relayImport.disarmPending();
    cancelTimeout(this.bootTimer);
    this.unwireViewer();
    this.viewerObserver?.disconnect();
    this.langObserver?.disconnect();
    this.mq?.removeEventListener("change", this.onMqChange);
    window.removeEventListener("storage", this.onStorage);
    this.clearChannel?.close();
    this.parts.forEach((part) => {
      part.theme?.stop();
      part.clear?.stop();
      part.el.remove();
    });
    this.parts = [];
  }
}

// allow-comment
// Login and storage choices stay with the page; parts never
// receive credentials.
export function createTentacleParts(config: TentaclePartsConfig = {}): TentacleParts {
  return new PartsController(config);
}
