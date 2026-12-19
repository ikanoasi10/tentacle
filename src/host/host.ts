import "@ui-sdk/web/button";
import "@ui-sdk/web/input";
import "@ui-sdk/web/popover";
import "@ui-sdk/web/segmented-control";
import "@ui-sdk/web/switch";
import "@ui-sdk/web/tooltip";
import {
  ARMED_IMPORT_TIMEOUT_MS,
  BOOT_FADE_MS,
  BOOT_MAX_MS,
  OWN_RELAY_FETCH_ATTEMPTS,
  OWN_RELAY_FETCH_RETRY_MS,
  SETTINGS_KEY,
} from "../constants";
import { locale, resolveLocale, setLocale } from "../core/i18n";
import type { RelayStatus } from "../core/pool";
import { cancelTimeout, scheduleTimeout } from "../core/schedule";
import { PixelShiftControl } from "../viewer/pixel-shift";
import { parsePubkey } from "../core/text";
import { toolbarRelayIcon } from "../viewer/nodes/nodes.view";
import { embedRuntime, type ViewerRuntime } from "../viewer/runtime";
import { defineViewer, viewerInternal, type TentacleViewer } from "../viewer/viewer";
import { BombControl } from "./bomb/bomb";
import { EmptyControl } from "./empty/empty";
import { FeedControl } from "./feed/feed";
import { SettingsPanel } from "./panel/panel";
import { RelayControl } from "./relays/relays";
import { emptySettings, onRelays, type Settings, type SettingsStore } from "./settings";
import { hostShellHtml, hostStageHtml } from "./shell.view";
import { ThemeControl } from "./theme/theme";
import { fetchReadRelays } from "./read-relays";
import type { EventBody } from "../types";

export interface HostConfig {
  settingsStore: SettingsStore;
  initialSettings?: Settings | ((el: TentacleHost) => Settings);
  persistInitialSettings?: boolean | (() => boolean);
  afterInitialSettingsSave?: (saved: boolean) => void;
  hasStorage: boolean;
  relayListOnly?: boolean;
  buzzEnabled?: boolean;
  login?: { launch: () => void; onLogout?: () => void };
  pubkeyStore?: {
    load: () => string | null;
    save: (pubkey: string | null) => void;
  };
  getPubkey?: () => Promise<string | null>;
  fetchOwnRelays?: (pubkey: string) => Promise<{ urls: string[]; event: EventBody } | null>;
  onClear?: () => Promise<void> | void;
  syncClear?: boolean;
  ownsShellCache?: boolean;
}

const activeHost: { current: TentacleHost | null } = { current: null };

export interface HostInternal {
  applyPubkey: (value: string | null) => void;
  clearLocalData: () => Promise<void>;
}

const hostInternals = new WeakMap<TentacleHost, HostInternal>();

export function hostInternal(el: TentacleHost): HostInternal | undefined {
  return hostInternals.get(el);
}

export class TentacleHost extends HTMLElement {
  private root = this.attachShadow({ mode: "open" });
  private settings: Settings = emptySettings();
  private viewer: TentacleViewer | null = null;
  private feed: FeedControl | null = null;
  private theme: ThemeControl | null = null;
  private panel: SettingsPanel | null = null;
  private bomb: BombControl | null = null;
  private empty: EmptyControl | null = null;
  private relayPopOpen = false;
  private relayStatuses = new Map<string, RelayStatus>();
  private clearing = false;
  private live = false;
  private inert = false;
  private pendingImport = false;
  private importTimer: number | undefined;
  private langObs: MutationObserver | null = null;
  private clearChannel: BroadcastChannel | null = null;
  private pubkeyGeneration = 0;
  private clearQueue: Promise<void> = Promise.resolve();
  private readyResolve: (() => void) | null = null;
  private readyPromise: Promise<void> | null = null;
  private loading = false;
  private viewerBusy = false;
  private importBusy = false;
  private importGeneration = 0;
  private importPromise: Promise<void> | null = null;
  private importAbort: AbortController | null = null;
  private connectGeneration = 0;
  private pixelShift = new PixelShiftControl(
    () => [...this.root.querySelectorAll(".hoststage")] as HTMLElement[],
  );
  private bootTimer: number | undefined;
  private relayControl = new RelayControl({
    settings: () => this.settings,
    clearing: () => this.clearing,
    save: () => this.save(),
    onChanged: () => {
      this.applyRelays();
      if (this.viewer) viewerInternal(this.viewer)?.setPositions(this.settings.positions);
      this.panel?.renderChips();
      this.empty?.update();
    },
  });

  constructor(
    private config: HostConfig,
    private runtime: ViewerRuntime = embedRuntime,
  ) {
    super();
    hostInternals.set(this, {
      applyPubkey: (value) => this.#applyPubkey(value),
      clearLocalData: () => this.#clearLocalData(),
    });
  }

  private save(): boolean {
    if (!this.live && !this.clearing && !this.loading) return false;
    return this.config.settingsStore.save(this.settings) !== false;
  }

  private get showLogin(): boolean {
    return !!this.config.login;
  }

  async connectedCallback() {
    if (activeHost.current && activeHost.current !== this) {
      this.inert = true;
      console.warn("tentacle-host: only one host per page; this element stays inert");
      return;
    }
    activeHost.current = this;
    this.inert = false;
    this.readyPromise = new Promise((resolve) => (this.readyResolve = resolve));
    const generation = ++this.connectGeneration;
    this.loading = true;
    try {
      const initial =
        typeof this.config.initialSettings === "function"
          ? this.config.initialSettings(this)
          : this.config.initialSettings;
      const loaded = initial ?? this.config.settingsStore.load();
      this.settings = loaded instanceof Promise ? await loaded : loaded;
    } catch {
      this.settings = emptySettings();
    }
    if (!this.isConnected || generation !== this.connectGeneration) {
      this.loading = false;
      this.readyResolve?.();
      this.readyResolve = null;
      return;
    }
    const saved = this.config.pubkeyStore?.load();
    const pk = saved ?? this.settings.legacyPubkey;
    if (pk) {
      this.settings.pubkey = pk;
      if (!saved) this.config.pubkeyStore?.save(pk);
    }
    const persistInitial =
      typeof this.config.persistInitialSettings === "function"
        ? this.config.persistInitialSettings()
        : this.config.persistInitialSettings;
    const legacy = !!this.settings.legacyPubkey;
    if (legacy) delete this.settings.legacyPubkey;
    const savedInitial = legacy || persistInitial ? this.save() : true;
    this.config.afterInitialSettingsSave?.(savedInitial);
    this.loading = false;
    setLocale(resolveLocale(this));
    this.render();
    this.live = true;
    this.pixelShift.start();
    this.readyResolve?.();
    this.readyResolve = null;
    this.startObservers();
    if (this.config.getPubkey) {
      void this.config
        .getPubkey()
        .then((value) => {
          if (!value || !this.live || generation !== this.connectGeneration) return;
          const pubkey = parsePubkey(value);
          if (!pubkey) {
            this.#applyPubkey(value);
            return;
          }
          this.#applyPubkey(pubkey);
          void this.loadOwnRelays(pubkey);
        })
        .catch(() => {});
    }
    if (this.config.syncClear) {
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

  disconnectedCallback() {
    if (this.inert) return;
    if (activeHost.current === this) activeHost.current = null;
    this.live = false;
    this.readyResolve?.();
    this.readyResolve = null;
    this.pendingImport = false;
    this.importGeneration++;
    this.importAbort?.abort();
    this.importPromise = null;
    this.setImportBusy(false);
    this.pixelShift.stop();
    cancelTimeout(this.bootTimer);
    this.bootTimer = undefined;
    this.langObs?.disconnect();
    this.langObs = null;
    this.theme?.stop();
    this.bomb?.stop();
    this.empty?.stop();
    cancelTimeout(this.importTimer);
    window.removeEventListener("storage", this.onStorage);
    this.clearChannel?.close();
    this.clearChannel = null;
  }

  static observedAttributes = ["lang"];

  attributeChangedCallback(name: string) {
    if (name === "lang" && this.live) this.refreshLocale();
  }

  private onStorage = (e: StorageEvent) => {
    if (e.key === SETTINGS_KEY && e.newValue === null && e.oldValue !== null && !this.clearing)
      void this.clearAll(true);
  };

  private startObservers() {
    this.langObs = new MutationObserver(() => this.refreshLocale());
    this.langObs.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["lang"],
    });
  }

  private refreshLocale() {
    if (!this.live || this.inert) return;
    const next = resolveLocale(this);
    if (next === locale()) return;
    setLocale(next);
    const lang = this.getAttribute("lang");
    if (lang) this.viewer?.setAttribute("lang", lang);
    else this.viewer?.removeAttribute("lang");
    this.renderChrome();
  }

  private render() {
    defineViewer(this.runtime);
    this.root.innerHTML = hostShellHtml(!!this.config.relayListOnly).replace(
      "<tentacle-viewer></tentacle-viewer>",
      "",
    );
    const viewer = document.createElement("tentacle-viewer") as TentacleViewer;
    if (!viewerInternal(viewer))
      console.error("tentacle-host: tentacle-viewer is not a Tentacle viewer; host is not wired");
    this.viewer = viewer;
    this.relayStatuses.clear();
    this.applyAll();
    this.wireViewer();
    this.root.insertBefore(viewer, this.root.querySelector(".hoststage"));
    cancelTimeout(this.bootTimer);
    this.bootTimer = scheduleTimeout(() => this.clearBooting(), BOOT_MAX_MS + BOOT_FADE_MS);
    this.renderChrome();
  }

  private renderChrome() {
    const stage = this.root.querySelector(".hoststage") as HTMLElement | null;
    if (!stage) return;
    const booting = stage.classList.contains("booting");
    const loading = stage.classList.contains("loading");
    const transform = stage.style.transform;
    // allow-comment
    // Do not assign outerHTML here: the stage is a direct child of the
    // shadow root, and WebKit throws when the parent is not an Element,
    // which would leave the chrome unwired. Parse and replace instead.
    const template = document.createElement("template");
    template.innerHTML = hostStageHtml(!!this.config.relayListOnly);
    const nextStage = template.content.firstElementChild as HTMLElement | null;
    if (nextStage) stage.replaceWith(nextStage);
    const targetStage = nextStage ?? stage;
    targetStage.classList.toggle("booting", booting);
    targetStage.classList.toggle("loading", loading);
    targetStage.classList.toggle("relay-list-only", !!this.config.relayListOnly);
    targetStage.style.transform = transform;
    this.theme?.stop();
    this.bomb?.stop();
    this.empty?.stop();
    this.empty = new EmptyControl({
      state: () => ({
        root: this.root,
        settings: this.settings,
        relayListOnly: !!this.config.relayListOnly,
        relayPopOpen: this.relayPopOpen,
        showLogin: this.showLogin,
      }),
      setGuide: (guide) => {
        if (this.viewer) viewerInternal(this.viewer)?.setEmptyGuide(guide);
      },
    });
    this.panel = new SettingsPanel({
      root: this.root,
      settings: this.settings,
      statusOf: (url) => this.relayStatuses.get(url) ?? "closed",
      addRelay: (url, manual) => this.relayControl.add(url, manual),
      removeRelay: (url) => this.relayControl.remove(url),
      onEasyAdd: () => this.easyAdd(),
      save: () => {
        this.save();
        this.applySaver();
      },
      readOnly: () => !!this.config.relayListOnly,
      clearing: () => this.clearing,
      showLogin: () => this.showLogin,
    });
    this.feed = new FeedControl({
      root: this.root,
      settings: this.settings,
      save: () => this.save(),
      onChange: () => {
        this.applyFeed();
        this.empty?.update();
      },
      buzzEnabled: () => this.config.buzzEnabled ?? !this.config.relayListOnly,
      clearing: () => this.clearing,
      showLogin: () => this.showLogin,
      onLogin: () => this.config.login?.launch(),
      onLogout: () => {
        this.settings.feed = undefined;
        this.save();
        this.applyFeed();
        this.#applyPubkey(null);
        this.config.login?.onLogout?.();
        this.feed?.refresh();
        this.empty?.update();
      },
    });
    this.theme = new ThemeControl({
      root: this.root,
      settings: this.settings,
      save: () => {
        this.save();
        this.applyTheme();
      },
      clearing: () => this.clearing,
    });
    this.theme.start();
    this.theme.resolve();
    this.bomb =
      this.config.login || this.config.hasStorage
        ? new BombControl({ root: this.root, onClear: () => void this.clearAll(false) })
        : null;
    this.wireRelayPopover();
    this.panel.renderChips();
    this.panel.wireImport();
    this.panel.wireSaver();
    this.feed.wire();
    this.theme.wire();
    this.bomb?.wire();
    this.empty.update();
  }

  private clearBooting() {
    cancelTimeout(this.bootTimer);
    this.bootTimer = undefined;
    this.root.querySelector(".hoststage")?.classList.remove("booting");
  }

  private wireRelayPopover() {
    const pop = this.root.querySelector(".toolbar ui-popover") as HTMLElement | null;
    pop?.addEventListener("openchange", (e) => {
      const btn = pop.querySelector(".toolbtn") as HTMLElement;
      const open = (e as CustomEvent).detail.value as boolean;
      btn.innerHTML = open ? "×" : toolbarRelayIcon;
      this.relayPopOpen = open;
      this.empty?.update();
    });
  }

  private wireViewer() {
    const viewer = this.viewer;
    if (!viewer) return;
    viewer.addEventListener("tentacle-relay-status", (e) => {
      const { url, status } = (e as CustomEvent).detail as { url: string; status: RelayStatus };
      this.relayStatuses.set(url, status);
      const chip = this.root.querySelector(`.chip[data-url="${CSS.escape(url)}"]`);
      const dot = chip?.querySelector("[data-dot]") as HTMLElement | null;
      if (dot) dot.className = `dot ${status}`;
      if (chip) chip.classList.toggle("down", status === "closed" || status === "error");
    });
    viewer.addEventListener("tentacle-relay-move", (e) => {
      const { positions } = (e as CustomEvent).detail as {
        positions: Record<string, { x: number; y: number }>;
      };
      this.settings.positions = {
        ...this.settings.positions,
        ...Object.fromEntries(Object.entries(positions).map(([url, pos]) => [url, { ...pos }])),
      };
      this.save();
    });
    viewerInternal(viewer)?.setHooks({
      onReady: () => {
        if (this.importBusy) viewerInternal(viewer)?.setImportBusy(true);
      },
      onBootDone: () => this.clearBooting(),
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

  private applyAll() {
    const lang = this.getAttribute("lang") ?? document.documentElement.lang;
    if (lang) this.viewer?.setAttribute("lang", lang);
    this.applyRelays();
    this.applyFeed();
    this.applyTheme();
    this.applySaver();
    if (this.viewer) {
      viewerInternal(this.viewer)?.setPositions(this.settings.positions);
      if (this.settings.pubkey) this.viewer.setAttribute("pubkey", this.settings.pubkey);
    }
  }

  private applyRelays() {
    if (this.viewer) viewerInternal(this.viewer)?.setRelays(onRelays(this.settings));
  }

  private applyFeed() {
    if (this.settings.feed) this.viewer?.setAttribute("feed", this.settings.feed);
    else this.viewer?.removeAttribute("feed");
  }

  private applyTheme() {
    if (this.settings.theme) this.viewer?.setAttribute("theme", this.settings.theme);
    else this.viewer?.removeAttribute("theme");
    const custom = this.settings.customTheme;
    if (custom)
      this.viewer?.setAttribute(
        "custom-theme",
        [custom.bg, custom.surface, custom.accent].join(","),
      );
    else this.viewer?.removeAttribute("custom-theme");
  }

  private applySaver() {
    if (this.settings.dataSaver) this.viewer?.setAttribute("data-saver", "");
    else this.viewer?.removeAttribute("data-saver");
  }

  #applyPubkey(value: string | null) {
    if (this.inert) return;
    this.pubkeyGeneration += 1;
    const pk = value ? parsePubkey(value) : null;
    if (pk !== this.settings.pubkey) {
      this.importGeneration++;
      this.importAbort?.abort();
      this.importPromise = null;
      this.setImportBusy(false);
    }
    this.config.pubkeyStore?.save(pk);
    if (pk) this.settings.pubkey = pk;
    else delete this.settings.pubkey;
    if (pk) this.viewer?.setAttribute("pubkey", pk);
    else this.viewer?.removeAttribute("pubkey");
    this.panel?.syncImport();
    this.feed?.refresh();
    this.empty?.update();
    if (pk && this.pendingImport) {
      this.pendingImport = false;
      cancelTimeout(this.importTimer);
      void this.importRelays();
    }
  }

  private async loadOwnRelays(pubkey: string, attempt = 0) {
    if (!this.config.relayListOnly || !this.config.fetchOwnRelays || this.clearing) return;
    const importGeneration = this.importGeneration;
    const pubkeyGeneration = this.pubkeyGeneration;
    const stale = () =>
      !this.live ||
      this.clearing ||
      importGeneration !== this.importGeneration ||
      pubkeyGeneration !== this.pubkeyGeneration ||
      this.settings.pubkey !== pubkey;
    const result = await this.config.fetchOwnRelays(pubkey).catch(() => null);
    if (stale()) return;
    if (!result) {
      if (attempt + 1 < OWN_RELAY_FETCH_ATTEMPTS)
        scheduleTimeout(() => {
          if (!stale()) void this.loadOwnRelays(pubkey, attempt + 1);
        }, OWN_RELAY_FETCH_RETRY_MS);
      return;
    }
    if (this.viewer) viewerInternal(this.viewer)?.applyRelayList(result.event);
    try {
      this.relayControl.sync(result.urls);
    } catch {}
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

  private updateLoading() {
    const loading = this.viewerBusy || this.importBusy;
    this.root.querySelector(".hoststage")?.classList.toggle("loading", loading);
    this.viewer?.classList.toggle("tentacle-loading", loading);
  }

  private setImportBusy(busy: boolean) {
    this.importBusy = busy;
    this.updateLoading();
    if (this.viewer) viewerInternal(this.viewer)?.setImportBusy(busy);
  }

  private importRelays(): Promise<void> {
    if (this.importPromise) return this.importPromise;
    if (this.clearing || this.config.relayListOnly) return Promise.resolve();
    const pubkey = this.settings.pubkey;
    if (!pubkey) return Promise.resolve();
    const generation = ++this.importGeneration;
    const abort = new AbortController();
    this.importAbort = abort;
    this.setImportBusy(true);
    const run = (async () => {
      try {
        const { urls, event } = await fetchReadRelays(
          pubkey,
          onRelays(this.settings),
          this.runtime.lookupEnabled,
          abort.signal,
        );
        if (generation !== this.importGeneration || this.settings.pubkey !== pubkey || !this.live)
          return;
        if (event && this.viewer) viewerInternal(this.viewer)?.applyRelayList(event);
        urls.forEach((url) => {
          try {
            this.relayControl.add(url, true);
          } catch {}
        });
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

  #clearLocalData(): Promise<void> {
    if (this.inert) return Promise.resolve();
    return this.clearAll(false);
  }

  private clearAll(external: boolean, official = false): Promise<void> {
    this.clearing = true;
    const run = this.clearQueue.then(() => this.clearOnce(external, official));
    this.clearQueue = run.catch(() => {});
    return run;
  }

  private async clearOnce(external: boolean, official = false) {
    if (this.readyPromise && !this.live) await this.readyPromise;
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
          this.clearChannel?.postMessage({ type: "clear", official: !!this.config.login });
        } catch {}
      }
      const pubkey = this.settings.pubkey;
      const generation = this.pubkeyGeneration;
      await this.config.settingsStore.clear();
      const fresh = emptySettings();
      this.settings.relays = fresh.relays;
      this.settings.positions = fresh.positions;
      this.settings.feed = undefined;
      this.settings.theme = undefined;
      this.settings.customTheme = undefined;
      this.settings.dataSaver = undefined;
      if (!external || official) {
        await this.config.onClear?.();
        if (this.config.login) this.#applyPubkey(null);
        else if (pubkey && generation === this.pubkeyGeneration) this.settings.pubkey = pubkey;
      } else if (pubkey && generation === this.pubkeyGeneration) {
        this.settings.pubkey = pubkey;
      }
      try {
        await this.viewer?.clearCache();
      } catch {}
      if (this.config.ownsShellCache && typeof caches !== "undefined") {
        const keys = await caches.keys().catch(() => [] as string[]);
        await Promise.all(
          keys.filter((key) => key.startsWith("tentacle-")).map((key) => caches.delete(key)),
        ).catch((error: unknown) => {
          console.warn("tentacle-viewer: failed to delete the app cache", error);
        });
      }
      this.applyAll();
      this.theme?.resolve();
      this.theme?.refresh();
      this.feed?.refresh();
      this.panel?.renderChips();
      this.panel?.syncSaverState();
      this.panel?.syncImport();
      this.empty?.update();
      if (!this.config.relayListOnly && !onRelays(this.settings).length) this.openRelaySettings();
    } finally {
      this.clearing = false;
    }
    const pubkey = this.settings.pubkey;
    if (this.live && pubkey) void this.loadOwnRelays(pubkey);
  }

  private openRelaySettings() {
    if (this.relayPopOpen) return;
    (this.root.querySelector(".toolbar .toolbtn") as HTMLElement | null)?.click();
  }
}

// allow-comment
// A tag must not be defined twice: customElements.define throws, so
// registration always goes through this guard, never a bare define call.
export function defineHost(
  config: HostConfig,
  runtime: ViewerRuntime = embedRuntime,
  tag = "tentacle-host",
): void {
  if (customElements.get(tag)) return;
  class DefinedHost extends TentacleHost {
    constructor() {
      super(config, runtime);
    }
  }
  customElements.define(tag, DefinedHost);
}
