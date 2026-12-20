import "@ui-sdk/web/button";
import "@ui-sdk/web/input";
import "@ui-sdk/web/popover";
import "@ui-sdk/web/segmented-control";
import "@ui-sdk/web/switch";
import "@ui-sdk/web/tooltip";
import { ARMED_IMPORT_TIMEOUT_MS, BOOT_FADE_MS, BOOT_MAX_MS, SETTINGS_KEY } from "../constants";
import { locale, resolveLocale, setLocale, t } from "../core/i18n";
import type { RelayStatus } from "../core/pool";
import { cancelTimeout, scheduleTimeout } from "../core/schedule";
import { parsePubkey } from "../core/text";
import { toolbarRelayIcon } from "../viewer/nodes/nodes.view";
import { embedRuntime } from "../viewer/runtime";
import {
  customColorScheme,
  DEFAULT_CUSTOM_THEME,
  deriveCustomTokens,
} from "../viewer/custom-theme";
import { defineViewer, viewerInternal, type TentacleViewer } from "../viewer/viewer";
import { BombControl } from "./bomb/bomb";
import { FeedControl } from "./feed/feed";
import { hostCss } from "./host.css";
import { SettingsPanel } from "./panel/panel";
import { panelContentHtml } from "./panel/panel.view";
import { fetchReadRelays as fetchReadRelaysFrom, type FetchedReadRelays } from "./read-relays";
import { RelayControl } from "./relays/relays";
import {
  emptySettings,
  localSettingsStore,
  onRelays,
  parseSettings,
  serializeSettings,
  type Settings,
  type SettingsStore,
} from "./settings";
import { ThemeControl } from "./theme/theme";

export type { FetchedReadRelays } from "./read-relays";
export type { RelayEntry, Settings, SettingsStore } from "./settings";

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

export interface TentaclePartOptions {
  side?: "bottom" | "top";
  align?: "start" | "end";
}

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

type PartKind = "feed" | "relay" | "theme" | "clear";

interface PartRecord {
  kind: PartKind;
  options: TentaclePartOptions;
  el: HTMLElement;
  root: ShadowRoot;
  feed?: FeedControl;
  panel?: SettingsPanel;
  theme?: ThemeControl;
  bomb?: BombControl;
  relayPopOpen?: boolean;
}

const partCss = `
:host { display:inline-block; position:relative; width:var(--ctl); height:var(--ctl);
  overflow:visible; background:transparent; color:var(--t-text);
  font-family: system-ui, -apple-system, "Hiragino Sans", sans-serif; }
.hoststage { position:relative; inset:auto; width:100%; height:100%; }
.feedbar, .themebar, .toolbar, .bombbar { position:static; inset:auto; }
.portal-anchor { position:absolute; inset:0; }
`;

function memorySettingsStore(): SettingsStore {
  const state: { settings: Settings } = { settings: emptySettings() };
  return {
    load: () => state.settings,
    save: (settings) => {
      state.settings = settings;
    },
    clear: () => {
      state.settings = emptySettings();
    },
  };
}

function withoutLegacyPubkey(store: SettingsStore): SettingsStore {
  const strip = (settings: Settings): Settings => {
    delete settings.legacyPubkey;
    return settings;
  };
  return {
    load: () => {
      const loaded = store.load();
      return loaded instanceof Promise ? loaded.then(strip) : strip(loaded);
    },
    save: (settings) => store.save(settings),
    clear: () => store.clear(),
  };
}

export function fetchReadRelays(
  pubkey: string,
  currentRelays: string[] = [],
  signal?: AbortSignal,
): Promise<FetchedReadRelays> {
  return fetchReadRelaysFrom(pubkey, currentRelays, true, signal);
}

const viewerState: { definedByParts: boolean; buzzEnabled: boolean | null } = {
  definedByParts: false,
  buzzEnabled: null,
};
const activeParts: { current: PartsController | null } = { current: null };
const wiredViewers = new WeakSet<object>();
const bootDoneViewers = new WeakSet<object>();

class PartsController implements TentacleParts {
  ready: Promise<void>;
  private settings: Settings = emptySettings();
  private parts: PartRecord[] = [];
  private relayStatuses = new Map<string, RelayStatus>();
  private viewer: TentacleViewer | null = null;
  private viewerObserver: MutationObserver | null = null;
  private langObserver: MutationObserver | null = null;
  private clearChannel: BroadcastChannel | null = null;
  private readyDone = false;
  private clearing = false;
  private disposed = false;
  private viewerBusy = false;
  private importBusy = false;
  private pendingImport = false;
  private importTimer: number | undefined;
  private importGeneration = 0;
  private importPromise: Promise<void> | null = null;
  private importAbort: AbortController | null = null;
  private pubkeyGeneration = 0;
  private clearQueue: Promise<void> = Promise.resolve();
  private mq: MediaQueryList | null = null;
  private store: SettingsStore;
  private syncClear: boolean;
  private ownsKey: boolean;
  private wiredViewer = false;
  private booting = true;
  private bootTimer: number | undefined;
  private preReadyPubkey: { set: boolean; value: string | null } = { set: false, value: null };
  private lastNotified = "";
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
      this.parts.forEach((part) => part.panel?.renderChips());
      this.updateEmpty();
      this.notify();
    },
  });

  constructor(private config: TentaclePartsConfig) {
    if (activeParts.current && !activeParts.current.disposed)
      throw new Error("tentacle-parts: only one parts controller per page");
    activeParts.current = this;
    const hasStorage = config.hasStorage ?? true;
    const baseStore =
      config.settingsStore ?? (hasStorage ? localSettingsStore : memorySettingsStore());
    this.ownsKey = !!(config.login || config.pubkeyStore || config.getPubkey);
    this.store = this.ownsKey ? baseStore : withoutLegacyPubkey(baseStore);
    this.syncClear = baseStore === localSettingsStore;
    try {
      this.defineViewerOnce();
      if (typeof config.viewer === "string") document.querySelector(config.viewer);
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
      Object.assign(this.settings, this.sanitizeSettings(settings));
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
    if (this.config.getPubkey) {
      const generation = this.pubkeyGeneration;
      void this.config
        .getPubkey()
        .then((value) => {
          if (value && !this.disposed && generation === this.pubkeyGeneration)
            this.applyPubkey(value);
        })
        .catch(() => {});
    }
    if (this.syncClear) {
      window.addEventListener("storage", this.onStorage);
      try {
        this.clearChannel = new BroadcastChannel("tentacle-local-data");
        this.clearChannel.onmessage = (e: MessageEvent) => {
          if (!this.clearing)
            void this.clearAll(true, !!(e.data as { official?: boolean })?.official);
        };
      } catch {}
    }
  }

  private sanitizeSettings(settings: Settings): Settings {
    const parsed = parseSettings(serializeSettings(settings)).settings;
    return {
      ...parsed,
      relays: parsed.relays.map((entry) => ({ ...entry })),
      positions: Object.fromEntries(
        Object.entries(parsed.positions).map(([url, pos]) => [url, { ...pos }]),
      ),
      customTheme: parsed.customTheme ? { ...parsed.customTheme } : undefined,
      pubkey:
        this.ownsKey && settings.pubkey ? (parsePubkey(settings.pubkey) ?? undefined) : undefined,
      legacyPubkey:
        this.ownsKey && settings.legacyPubkey
          ? (parsePubkey(settings.legacyPubkey) ?? undefined)
          : undefined,
    };
  }

  private defineViewerOnce() {
    if (customElements.get("tentacle-viewer") && !viewerState.definedByParts)
      throw new Error(
        "tentacle-parts: tentacle-viewer is already defined; load this bundle on its own, " +
          "not together with the viewer bundle",
      );
    viewerState.definedByParts = true;
    viewerState.buzzEnabled = this.config.buzzEnabled ?? true;
    defineViewer({
      ...embedRuntime,
      buzzEnabled: this.config.buzzEnabled ?? true,
      // allow-comment
      // Parts behave like the official page for lookup relays: easy
      // add and the follow-list fallback may query them. Direct
      // author-relay profile fetches stay off, as in the embed.
      lookupEnabled: true,
    });
  }

  private buzzEnabled(): boolean {
    return (this.config.buzzEnabled ?? true) && (viewerState.buzzEnabled ?? true);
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
      feed: this.settings.feed === "buzz" && !this.buzzEnabled() ? undefined : this.settings.feed,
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
    const el = document.createElement("div");
    el.dataset.tentaclePart = kind;
    const root = el.attachShadow({ mode: "open" });
    const part: PartRecord = { kind, options, el, root };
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

  private barHtml(part: PartRecord): string {
    const kind = part.kind;
    if (kind === "feed") return `<div class="feedbar"></div>`;
    if (kind === "theme") return `<div class="themebar"></div>`;
    if (kind === "clear") return `<div class="bombbar"></div>`;
    const relayLabel = t().relaySettings;
    const side = part.options.side ?? "bottom";
    const align = part.options.align ?? "end";
    return `<div class="toolbar">
        <ui-popover>
          <ui-tooltip>
            <ui-tooltip-trigger>
              <ui-popover-trigger>
                <ui-button><button class="toolbtn" aria-label="${relayLabel}">${toolbarRelayIcon}</button></ui-button>
              </ui-popover-trigger>
            </ui-tooltip-trigger>
            <ui-tooltip-content class="tip" side="${side}" container=".portal-anchor">${relayLabel}</ui-tooltip-content>
          </ui-tooltip>
          <ui-popover-content class="bar" side="${side}" align="${align}" side-offset="8" container=".portal-anchor">
            ${panelContentHtml()}
          </ui-popover-content>
        </ui-popover>
      </div>`;
  }

  private renderPart(part: PartRecord) {
    part.theme?.stop();
    part.bomb?.stop();
    part.feed = undefined;
    part.panel = undefined;
    part.theme = undefined;
    part.bomb = undefined;
    part.relayPopOpen = false;
    part.root.innerHTML = `<style>${hostCss}${partCss}</style>
      <div class="hoststage"><div class="portal-anchor"></div>${this.barHtml(part)}</div>`;
    if (part.kind === "feed") {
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
        align: part.options.align,
        side: part.options.side,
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
    } else if (part.kind === "relay") {
      part.panel = new SettingsPanel({
        root: part.root,
        settings: this.settings,
        statusOf: (url) => this.relayStatuses.get(url) ?? "closed",
        addRelay: (url, manual) => this.relayOps.add(url, manual),
        removeRelay: (url) => this.relayOps.remove(url),
        onEasyAdd: () => this.easyAdd(),
        save: () => {
          this.save();
          this.applySaver();
          this.parts.forEach((candidate) => candidate.panel?.syncSaverState());
          this.notify();
        },
        clearing: () => this.clearing,
        showLogin: () => this.showLogin,
      });
      this.wireRelayPopover(part);
      part.panel.renderChips();
      part.panel.wireImport();
      part.panel.wireSaver();
    } else if (part.kind === "theme") {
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
        align: part.options.align,
        side: part.options.side,
      });
      part.theme.start();
      part.theme.wire();
      part.theme.resolve();
    } else {
      part.bomb = new BombControl({
        root: part.root,
        onClear: () => void this.clearAll(false),
        align: part.options.align,
        side: part.options.side,
      });
      part.bomb.wire();
    }
    this.syncThemeStage(part);
    this.updateLoading();
    this.updateEmpty();
  }

  private wireRelayPopover(part: PartRecord) {
    const pop = part.root.querySelector(".toolbar ui-popover") as HTMLElement | null;
    pop?.addEventListener("openchange", (e) => {
      const btn = pop.querySelector(".toolbtn") as HTMLElement;
      const open = (e as CustomEvent).detail.value as boolean;
      btn.innerHTML = open ? "×" : toolbarRelayIcon;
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

  private ensureViewer() {
    if (this.disposed) return;
    const viewer = this.resolveViewer();
    if (viewer && viewer.tagName !== "TENTACLE-VIEWER")
      throw new Error("tentacle-parts: viewer must be a tentacle-viewer element");
    if (!viewer) {
      if (this.viewer && !this.viewer.isConnected) this.unwireViewer();
      if (!this.viewerObserver && typeof MutationObserver !== "undefined") {
        this.viewerObserver = new MutationObserver(() => {
          this.ensureViewer();
          this.refreshLocale();
        });
        this.viewerObserver.observe(document.documentElement, { childList: true, subtree: true });
      }
      return;
    }
    if (!this.viewerObserver && typeof MutationObserver !== "undefined") {
      this.viewerObserver = new MutationObserver(() => {
        this.ensureViewer();
        this.refreshLocale();
      });
      this.viewerObserver.observe(document.documentElement, { childList: true, subtree: true });
    }
    if (this.viewer === viewer) return;
    if (wiredViewers.has(viewer))
      throw new Error("tentacle-parts: this viewer already has parts wired to it");
    this.unwireViewer();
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
        if (this.importBusy) viewerInternal(viewer)?.setImportBusy(true);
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
    if (this.readyDone) this.applyAll();
    this.updateLoading();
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
    const { positions } = (e as CustomEvent).detail as {
      positions: Record<string, { x: number; y: number }>;
    };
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

  private refreshLocale() {
    if (!this.readyDone || this.disposed) return;
    const langPart = this.parts.find((part) => part.el.closest("[lang]"));
    const next = resolveLocale(langPart?.el ?? this.parts[0]?.el);
    const lang =
      langPart?.el.closest("[lang]")?.getAttribute("lang") || document.documentElement.lang;
    if (lang) this.viewer?.setAttribute("lang", lang);
    else this.viewer?.removeAttribute("lang");
    if (next === locale()) return;
    setLocale(next);
    this.parts.forEach((part) => this.renderPart(part));
  }

  private applyAll() {
    this.ensureViewer();
    const lang =
      this.parts
        .find((part) => part.el.closest("[lang]"))
        ?.el.closest("[lang]")
        ?.getAttribute("lang") || document.documentElement.lang;
    if (lang) this.viewer?.setAttribute("lang", lang);
    else this.viewer?.removeAttribute("lang");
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

  private applyRelays() {
    if (!this.viewer) return;
    const internal = viewerInternal(this.viewer);
    if (internal) internal.setRelays(onRelays(this.settings));
    else this.viewer.setAttribute("relays", onRelays(this.settings).join(" "));
  }

  private applyFeed() {
    if (!this.viewer) return;
    const feed =
      this.settings.feed === "buzz" && !this.buzzEnabled() ? undefined : this.settings.feed;
    if (feed) this.viewer.setAttribute("feed", feed);
    else this.viewer.removeAttribute("feed");
  }

  private applyTheme() {
    if (!this.viewer) return;
    if (this.settings.theme) this.viewer.setAttribute("theme", this.settings.theme);
    else this.viewer.removeAttribute("theme");
    const custom = this.settings.customTheme;
    if (custom)
      this.viewer.setAttribute(
        "custom-theme",
        [custom.bg, custom.surface, custom.accent].join(","),
      );
    else this.viewer.removeAttribute("custom-theme");
  }

  private applySaver() {
    if (!this.viewer) return;
    if (this.settings.dataSaver) this.viewer.setAttribute("data-saver", "");
    else this.viewer.removeAttribute("data-saver");
  }

  private syncThemeStages() {
    this.parts.forEach((part) => this.syncThemeStage(part));
  }

  private syncThemeStage(part: PartRecord) {
    const want = this.settings.theme;
    const custom = this.settings.customTheme ?? DEFAULT_CUSTOM_THEME;
    const tokens = deriveCustomTokens(custom);
    const light =
      want === "light" ||
      (want !== "dark" &&
        want !== "custom" &&
        window.matchMedia("(prefers-color-scheme: light)").matches);
    const stage = part.root.querySelector(".hoststage") as HTMLElement | null;
    if (!stage) return;
    Object.keys(tokens).forEach((key) => stage.style.removeProperty(key));
    stage.style.removeProperty("color-scheme");
    if (want === "custom") {
      Object.entries(tokens).forEach(([key, value]) => stage.style.setProperty(key, value));
      stage.style.setProperty("color-scheme", customColorScheme(custom));
      stage.removeAttribute("data-theme");
    } else if (light) stage.setAttribute("data-theme", "light");
    else stage.removeAttribute("data-theme");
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
      (this.booting || this.viewerBusy || this.importBusy);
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
    if (pk !== this.settings.pubkey) {
      this.importGeneration++;
      this.importAbort?.abort();
      this.importPromise = null;
      this.setImportBusy(false);
    }
    this.savePubkey(pk);
    if (pk) this.settings.pubkey = pk;
    else delete this.settings.pubkey;
    this.ensureViewer();
    if (pk) this.viewer?.setAttribute("pubkey", pk);
    else this.viewer?.removeAttribute("pubkey");
    this.parts.forEach((part) => part.panel?.syncImport());
    this.refreshFeed();
    this.updateEmpty();
    this.notify();
    if (pk && this.pendingImport) {
      this.pendingImport = false;
      cancelTimeout(this.importTimer);
      void this.importRelays();
    }
  }

  private savePubkey(pubkey: string | null) {
    try {
      this.config.pubkeyStore?.save(pubkey);
    } catch (error) {
      console.warn("tentacle-parts: failed to save the pubkey", error);
    }
  }

  private easyAdd() {
    if (this.settings.pubkey) {
      void this.importRelays();
      return;
    }
    this.pendingImport = true;
    cancelTimeout(this.importTimer);
    this.importTimer = scheduleTimeout(() => {
      this.pendingImport = false;
    }, ARMED_IMPORT_TIMEOUT_MS);
    this.config.login?.launch();
  }

  private setImportBusy(busy: boolean) {
    this.importBusy = busy;
    this.updateLoading();
    if (this.viewer) viewerInternal(this.viewer)?.setImportBusy(busy);
  }

  private importRelays(): Promise<void> {
    if (this.importPromise) return this.importPromise;
    if (this.clearing) return Promise.resolve();
    const pubkey = this.settings.pubkey;
    if (!pubkey) return Promise.resolve();
    const generation = ++this.importGeneration;
    const abort = new AbortController();
    this.importAbort = abort;
    this.setImportBusy(true);
    const run = (async () => {
      try {
        const { urls, event } = await fetchReadRelaysFrom(
          pubkey,
          onRelays(this.settings),
          true,
          abort.signal,
        );
        if (generation !== this.importGeneration || this.settings.pubkey !== pubkey) return;
        if (event && this.viewer) viewerInternal(this.viewer)?.applyRelayList(event);
        try {
          this.relayOps.merge(urls);
        } catch {}
      } catch {
        return;
      } finally {
        if (generation === this.importGeneration) this.setImportBusy(false);
        if (this.importPromise === run) this.importPromise = null;
        if (this.importAbort === abort) this.importAbort = null;
      }
    })();
    this.importPromise = run;
    return run;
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
    if (this.disposed) {
      this.clearing = false;
      return;
    }
    this.importGeneration++;
    this.importAbort?.abort();
    this.importPromise = null;
    this.setImportBusy(false);
    this.clearing = true;
    this.pendingImport = false;
    cancelTimeout(this.importTimer);
    try {
      if (!external) {
        try {
          this.clearChannel?.postMessage({ type: "clear", official: this.ownsKey });
        } catch {}
      }
      const pubkey = this.settings.pubkey;
      const generation = this.pubkeyGeneration;
      try {
        await this.store.clear();
      } catch (error) {
        console.warn("tentacle-parts: failed to clear saved settings", error);
      }
      const fresh = emptySettings();
      this.settings.relays = fresh.relays;
      this.settings.positions = fresh.positions;
      this.settings.feed = undefined;
      this.settings.theme = undefined;
      this.settings.customTheme = undefined;
      this.settings.dataSaver = undefined;
      if (!external || official) {
        try {
          await this.config.onClear?.();
        } catch (error) {
          console.warn("tentacle-parts: onClear failed", error);
        }
        if (this.ownsKey) this.applyPubkey(null);
        else if (pubkey && generation === this.pubkeyGeneration) this.settings.pubkey = pubkey;
      } else if (pubkey && generation === this.pubkeyGeneration) {
        this.settings.pubkey = pubkey;
      }
      try {
        await this.viewer?.clearCache();
      } catch {}
      if (this.disposed) return;
      this.applyAll();
      this.parts.forEach((part) => {
        part.theme?.resolve();
        part.theme?.refresh();
        part.feed?.refresh();
        part.panel?.renderChips();
        part.panel?.syncSaverState();
        part.panel?.syncImport();
      });
      this.syncThemeStages();
      this.updateEmpty();
      this.notify();
      if (!this.disposed && !onRelays(this.settings).length) this.openRelaySettings();
    } finally {
      this.clearing = false;
    }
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
    this.importGeneration++;
    this.importAbort?.abort();
    this.setImportBusy(false);
    this.pendingImport = false;
    cancelTimeout(this.importTimer);
    cancelTimeout(this.bootTimer);
    this.unwireViewer();
    this.viewerObserver?.disconnect();
    this.langObserver?.disconnect();
    this.mq?.removeEventListener("change", this.onMqChange);
    window.removeEventListener("storage", this.onStorage);
    this.clearChannel?.close();
    this.parts.forEach((part) => {
      part.theme?.stop();
      part.bomb?.stop();
      part.el.remove();
    });
    this.parts = [];
  }
}

// allow-comment
// This bundle is an auxiliary set of UI parts, not part of the embed
// surface: the page places the viewer and each part itself, and login
// and storage choices stay with that page.
export function createTentacleParts(config: TentaclePartsConfig = {}): TentacleParts {
  return new PartsController(config);
}
