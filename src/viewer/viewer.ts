import "@ui-sdk/web/avatar";
import "@ui-sdk/web/button";
import "@ui-sdk/web/input";
import "@ui-sdk/web/popover";
import "@ui-sdk/web/segmented-control";
import { Aggregator } from "../nostr/aggregator";
import { RelayPool } from "../nostr/pool";
import { fetchRelayListViaLookup } from "../nostr/query";
import { CardStage } from "./cards";
import { SettingsPanel } from "./panel";
import { loadSettings } from "./settings";
import { defaultPos } from "./stage";
import { ProfileStore, RelayListStore } from "../nostr/stores";
import { normalizeRelayUrl, pubkeyFromBech32, readRelaysOf } from "../nostr/text";
import { ThemeControl } from "./theme";
import { type NostrEvent } from "../types";
import { css } from "./viewer.css";
import {
  AGGREGATION_WINDOW_MS,
  DRAG_MAX_X,
  DRAG_MAX_Y,
  DRAG_MIN_X,
  DRAG_MIN_Y,
  MAX_CARDS,
  MISS_TTL_MS,
  NODE_ANCHOR_Y,
  PROFILE_TTL_MS,
  RESUME_DROP_AFTER_MS,
} from "../constants";

const dbIcon = `<svg viewBox="0 0 24 24"><ellipse cx="12" cy="5.5" rx="7.5" ry="3"/><path d="M4.5 5.5v13c0 1.66 3.36 3 7.5 3s7.5-1.34 7.5-3v-13"/><path d="M4.5 12c0 1.66 3.36 3 7.5 3s7.5-1.34 7.5-3"/></svg>`;

export class TentacleViewer extends HTMLElement {
  private root = this.attachShadow({ mode: "open" });
  private settings = loadSettings();
  private pool = new RelayPool();
  private aggregator = new Aggregator(AGGREGATION_WINDOW_MS);
  private profiles = new ProfileStore();
  private relayLists = new RelayListStore();
  private panel = new SettingsPanel({
    root: this.root,
    settings: this.settings,
    pool: this.pool,
    profiles: this.profiles,
    relayLists: this.relayLists,
    addRelay: (url, manual) => this.addRelay(url, manual),
    removeRelay: (url) => this.removeRelay(url),
    beginImport: () => {
      this.importManual = true;
    },
  });
  private theme: ThemeControl | null = null;
  private nodes = new Map<string, HTMLElement>();
  private cardStage!: CardStage;
  private stage!: HTMLElement;
  private svg!: SVGSVGElement;
  private nodeFrac = new Map<string, { x: number; y: number }>();
  private resizeObs: ResizeObserver | null = null;
  private rlistSeen = { createdAt: -1, id: "" };
  private awaitingList = false;
  private importManual = false;
  private loginManual = false;
  private lookupTried = false;

  connectedCallback() {
    const attr = this.getAttribute("relays");
    if (attr) {
      const urls = attr
        .split(",")
        .map((s) => normalizeRelayUrl(s))
        .filter((u): u is string => !!u);
      this.settings.relays = [...new Set(urls)];
    }
    const pkAttr = this.getAttribute("pubkey")?.trim();
    if (pkAttr) {
      const pk = /^[0-9a-f]{64}$/.test(pkAttr) ? pkAttr : pubkeyFromBech32(pkAttr);
      if (pk) this.settings.pubkey = pk;
    }
    this.theme = new ThemeControl({
      host: this,
      root: this.root,
      settings: this.settings,
      save: () => this.save(),
      override: this.getAttribute("theme") ?? undefined,
    });
    this.theme.start();
    document.addEventListener("visibilitychange", this.onVisibility);
    if (document.hidden) this.hiddenAt = Date.now();
    this.theme.resolve();
    this.render();
    this.wire();
    this.theme.wire();
    this.pool.setRelays(this.settings.relays);
    if (this.settings.pubkey && !this.settings.relays.length) {
      void this.bootstrapFromLookup(this.settings.pubkey);
    }
    this.updateEmpty();
    this.cardStage.start();
    this.resizeObs = new ResizeObserver(() => {
      for (const url of this.nodes.keys()) this.placeNode(url);
    });
    this.resizeObs.observe(this.stage);
  }

  disconnectedCallback() {
    this.cardStage?.stop();
    this.theme?.stop();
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
    try {
      localStorage.setItem("tentacle-settings", JSON.stringify(this.settings));
    } catch {}
  }

  private render() {
    this.root.innerHTML = `<style>${css}</style>
      <div class="stage">
        <div class="empty"><div class="brand">Tentacle</div><div class="hint">右上の ＋ からリレーを追加してください</div></div>
        <svg class="edges"></svg>
        <div class="nodes"></div>
        <div class="cards"></div>
        <div class="portal-anchor"></div>
        <div class="toolbar">
          <ui-popover>
            <ui-popover-trigger>
              <button class="toolbtn" title="リレー設定">＋</button>
            </ui-popover-trigger>
            <ui-popover-content class="bar" side="bottom" align="end" side-offset="8" container=".portal-anchor">
              <div class="chips"></div>
              <div class="import" hidden>
                <div class="row">
                  <ui-button class="loginwrap"><button class="loginbtn">リレーリストから追加</button></ui-button>
                </div>
                <div class="note"></div>
              </div>
              <div class="profbox">
                <div class="row">
                  <ui-button class="profwrap"><button class="loginbtn">みんなのプロフィールを取り直す</button></ui-button>
                </div>
                <div class="note profnote"></div>
              </div>
            </ui-popover-content>
          </ui-popover>
        </div>
      </div>`;
    this.stage = this.root.querySelector(".stage") as HTMLElement;
    this.svg = this.root.querySelector("svg.edges") as unknown as SVGSVGElement;
    this.cardStage = new CardStage({
      root: this.root,
      stage: this.stage,
      svg: this.svg,
      profiles: this.profiles,
      aggregator: this.aggregator,
      nodeCenter: (url) => this.nodeCenter(url),
      markRelays: (relays) => {
        for (const el of this.nodes.values()) el.classList.remove("marked");
        if (!relays) return;
        for (const url of relays) this.nodes.get(url)?.classList.add("marked");
      },
      pulseNode: (url) => {
        const db = this.nodes.get(url)?.querySelector(".db");
        if (!db) return;
        db.classList.remove("pulse");
        void (db as HTMLElement).offsetWidth;
        db.classList.add("pulse");
      },
      onCardsChanged: () => this.updateEmpty(),
    });
    const pop = this.root.querySelector("ui-popover") as HTMLElement;
    pop.addEventListener("openchange", (e) => {
      const btn = this.root.querySelector(".toolbtn") as HTMLElement;
      const open = (e as CustomEvent).detail.value as boolean;
      btn.textContent = open ? "×" : "＋";
      if (open) this.panel.syncProfileState(true);
    });
    this.panel.renderChips();
    this.panel.wireImport();
    this.panel.wireProfile();
    for (const url of this.settings.relays) this.mountNode(url);
  }

  enableLogin() {
    this.panel.showLogin();
  }

  setPubkey(value: string): boolean {
    const v = value.trim();
    const pk = /^[0-9a-f]{64}$/.test(v) ? v : pubkeyFromBech32(v);
    if (!pk) return false;
    this.applyPubkey(pk);
    return true;
  }

  clearPubkey() {
    delete this.settings.pubkey;
    this.save();
  }

  addRelays(urls: string[]) {
    for (const u of urls) this.addRelay(u);
  }

  addRelaysFromLogin(urls: string[]) {
    if (!this.loginManual) return;
    this.loginManual = false;
    for (const u of urls) this.addRelay(u, true);
  }

  private applyRelayList(ev: NostrEvent) {
    this.relayLists.put(ev);
    if (!this.settings.pubkey || ev.pubkey !== this.settings.pubkey) return;
    if (
      ev.created_at < this.rlistSeen.createdAt ||
      (ev.created_at === this.rlistSeen.createdAt && ev.id >= this.rlistSeen.id)
    )
      return;
    this.rlistSeen = { createdAt: ev.created_at, id: ev.id };
    const before = this.settings.relays.length;
    const manual = this.importManual;
    this.importManual = false;
    for (const url of readRelaysOf(ev)) this.addRelay(url, manual);
    const added = this.settings.relays.length - before;
    if (this.awaitingList) {
      this.awaitingList = false;
      this.panel.importNote(
        added ? "リレーリストから追加しました" : "新しいリレーは見つかりませんでした",
      );
    }
  }

  private async bootstrapFromLookup(pk: string) {
    if (this.lookupTried) return;
    this.lookupTried = true;
    const ev = await fetchRelayListViaLookup(pk);
    if (ev) {
      this.applyRelayList(ev);
    } else if (this.awaitingList) {
      this.awaitingList = false;
      this.panel.importNote("リレーリストが見つかりませんでした。＋ からリレーを追加してください");
    }
  }

  private applyPubkey(pk: string) {
    this.settings.pubkey = pk;
    this.save();
    this.awaitingList = true;
    this.loginManual = this.importManual;
    this.pool.wantRelayList(pk);
    if (!this.settings.relays.length) void this.bootstrapFromLookup(pk);
    this.panel.importNote(
      this.settings.relays.length
        ? "公開鍵を設定しました。リレーリストを取得しています…"
        : "公開鍵を設定しました。検索リレーからリレーリストを探しています…",
    );
  }

  private wire() {
    this.pool.onStatus = (url, s) => {
      const chip = this.root.querySelector(`.chip[data-url="${CSS.escape(url)}"]`);
      const dot = chip?.querySelector("[data-dot]") as HTMLElement | null;
      if (dot) dot.className = `dot ${s}`;
      if (chip) chip.classList.toggle("down", s === "closed" || s === "error");
      const node = this.nodes.get(url);
      if (node) node.dataset.status = s;
    };
    this.pool.onProfile = (ev) => this.profiles.put(ev);
    this.pool.onProfileSettled = () => {
      for (const pk of this.awaitingProfiles) {
        this.awaitingProfiles.delete(pk);
        if (!this.profiles.get(pk)) void this.profiles.putMiss(pk);
      }
    };
    this.pool.onRelayList = (ev) => this.applyRelayList(ev);
    this.profiles.onUpdate = (pubkey, p) => this.cardStage.fillAuthor(pubkey, p.name, p.picture);
    this.pool.onEvent = (ev, relay) => {
      this.aggregator.push(ev, relay);
      void this.ensureProfile(ev.pubkey);
    };
    this.aggregator.canShow = () => this.cardStage.activeCount() < MAX_CARDS;
    this.aggregator.onShow = (item) => this.cardStage.show(item);
    this.aggregator.onExtraCopy = (id, relay) => this.cardStage.extraCopy(id, relay);
  }

  private awaitingProfiles = new Set<string>();

  private async ensureProfile(pubkey: string) {
    const stale = (fetchedAt: number) => Date.now() - fetchedAt > PROFILE_TTL_MS;
    const mem = this.profiles.get(pubkey);
    if (mem) {
      if (stale(mem.fetchedAt)) this.pool.wantProfiles([pubkey], true);
      return;
    }
    const cached = await this.profiles.load(pubkey);
    if (cached) {
      if (stale(cached.fetchedAt)) this.pool.wantProfiles([pubkey], true);
      return;
    }
    const miss = await this.profiles.missAt(pubkey);
    if (miss && Date.now() - miss < MISS_TTL_MS) return;
    this.awaitingProfiles.add(pubkey);
    this.pool.wantProfiles([pubkey]);
  }

  private mountNode(url: string) {
    const layer = this.root.querySelector(".nodes") as HTMLElement;
    const el = document.createElement("div");
    el.className = "node";
    el.dataset.status = "connecting";
    el.innerHTML = `<div class="db">${dbIcon}</div><div class="label"></div>`;
    (el.querySelector(".label") as HTMLElement).textContent = url;
    layer.appendChild(el);
    this.nodes.set(url, el);
    const pos =
      this.settings.positions[url] ??
      defaultPos([...this.nodes.keys()].indexOf(url), this.settings.relays.length);
    this.nodeFrac.set(url, pos);
    this.placeNode(url);
    el.addEventListener("pointerdown", (e) => this.dragNode(e, url));
  }

  private placeNode(url: string) {
    const el = this.nodes.get(url);
    const frac = this.nodeFrac.get(url);
    if (!el || !frac) return;
    const r = this.stage.getBoundingClientRect();
    el.style.left = `${frac.x * r.width}px`;
    el.style.top = `${frac.y * r.height}px`;
  }

  private dragNode(e: PointerEvent, url: string) {
    e.preventDefault();
    const move = (ev: PointerEvent) => {
      const r = this.stage.getBoundingClientRect();
      const fx = Math.min(DRAG_MAX_X, Math.max(DRAG_MIN_X, (ev.clientX - r.left) / r.width));
      const fy = Math.min(DRAG_MAX_Y, Math.max(DRAG_MIN_Y, (ev.clientY - r.top) / r.height));
      this.settings.positions[url] = { x: fx, y: fy };
      this.nodeFrac.set(url, { x: fx, y: fy });
      this.placeNode(url);
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      this.save();
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  }

  private addRelay(raw: string, manual = false) {
    const url = normalizeRelayUrl(raw);
    if (!url || this.settings.relays.includes(url)) return;
    const ri = this.settings.removed.indexOf(url);
    if (ri >= 0) {
      if (!manual) return;
      this.settings.removed.splice(ri, 1);
    }
    this.settings.relays.push(url);
    this.save();
    this.panel.renderChips();
    this.mountNode(url);
    this.pool.setRelays(this.settings.relays);
    this.updateEmpty();
  }

  private removeRelay(url: string) {
    this.settings.relays = this.settings.relays.filter((u) => u !== url);
    if (!this.settings.removed.includes(url)) this.settings.removed.push(url);
    delete this.settings.positions[url];
    this.save();
    this.panel.renderChips();
    this.nodes.get(url)?.remove();
    this.nodes.delete(url);
    this.nodeFrac.delete(url);
    this.pool.setRelays(this.settings.relays);
    this.aggregator.removeRelay(url);
    this.cardStage.removeRelay(url);
    this.updateEmpty();
  }

  private nodeCenter(url: string): { x: number; y: number } | null {
    const el = this.nodes.get(url);
    if (!el) return null;
    const sr = this.stage.getBoundingClientRect();
    const nr = el.getBoundingClientRect();
    if (nr.width === 0) return null;
    return { x: nr.left - sr.left + nr.width / 2, y: nr.top - sr.top + NODE_ANCHOR_Y };
  }

  private updateEmpty() {
    const el = this.root.querySelector(".empty") as HTMLElement | null;
    if (!el) return;
    el.classList.toggle("hidden", this.cardStage.totalCount() > 0);
    const hint = el.querySelector(".hint") as HTMLElement | null;
    if (hint) hint.hidden = this.settings.relays.length > 0;
  }
}

// allow-comment
// Guarded define: an embed page (or a dev HMR reload) may load this module
// twice; redefining a custom element throws and breaks the whole module.
if (!customElements.get("tentacle-viewer")) {
  customElements.define("tentacle-viewer", TentacleViewer);
}
