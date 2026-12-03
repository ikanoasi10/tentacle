import "@ui-sdk/web/avatar";
import "@ui-sdk/web/button";
import "@ui-sdk/web/input";
import "@ui-sdk/web/popover";
import "@ui-sdk/web/segmented-control";
import "@ui-sdk/web/tooltip";
import { Aggregator } from "../core/aggregator";
import { locale, resolveLocale, setLocale, t } from "../core/i18n";
import { eggMessages } from "../core/egg";
import { RelayPool } from "../core/pool";
import { fetchContactsViaLookup, fetchRelayListViaLookup } from "../core/query";
import { AboutControl } from "./about";
import { CardStage } from "./cards";
import { createNodeElement, toolbarRelayIcon } from "./nodes.view";
import { SettingsPanel } from "./panel";
import { shellHtml } from "./shell.view";

import { loadSettings } from "./settings";
import { defaultPos } from "./stage";
import { ProfileStore, RelayListStore } from "../core/stores";
import { followeesOf, normalizeRelayUrl, pubkeyFromBech32, readRelaysOf } from "../core/text";
import { BombControl } from "./bomb";
import { FeedControl } from "./feed";
import { ThemeControl } from "./theme";
import { type NostrEvent } from "../types";

import {
  AGGREGATION_WINDOW_MS,
  DRAG_MAX_X,
  DRAG_MAX_Y,
  DRAG_MIN_X,
  DRAG_MIN_Y,
  CONTACTS_FALLBACK_MS,
  EGG_FADE_MS,
  EGG_MESSAGE_MS,
  MAX_CARDS,
  MISS_TTL_MS,
  NODE_ANCHOR_Y,
  PROFILE_TTL_MS,
  RESUME_DROP_AFTER_MS,
} from "../constants";

let activeViewer: TentacleViewer | null = null;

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
  private inert = false;
  private theme: ThemeControl | null = null;
  private feed: FeedControl | null = null;
  private bomb: BombControl | null = null;
  private about: AboutControl | null = null;
  private eggOn = false;
  private eggTimer: number | null = null;
  private eggSwapTimer: number | null = null;
  private eggIndex = -1;
  private nodes = new Map<string, HTMLElement>();
  private cardStage!: CardStage;
  private stage!: HTMLElement;
  private svg!: SVGSVGElement;
  private nodeFrac = new Map<string, { x: number; y: number }>();
  private dragging = new Set<string>();
  private resizeObs: ResizeObserver | null = null;
  private rlistSeen = { createdAt: -1, id: "" };
  private awaitingList = false;
  private importManual = false;
  private loginManual = false;
  private lookupTried = false;
  private contactsSeen = { createdAt: -1, id: "" };
  private contactsTriedFor: string | null = null;
  private feedSweepPending = false;
  private contactsTimer: number | undefined;
  private live = false;
  private langObs: MutationObserver | null = null;

  connectedCallback() {
    if (activeViewer && activeViewer !== this) {
      this.inert = true;
      console.warn("tentacle-viewer: only one viewer per page; this element stays inert");
      return;
    }
    activeViewer = this;
    this.inert = false;
    setLocale(resolveLocale(this));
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
    this.bomb = new BombControl({
      root: this.root,
      onClear: () => void this.clearLocalData(),
    });
    this.feed = new FeedControl({
      root: this.root,
      settings: this.settings,
      save: () => this.save(),
      onChange: () => this.applyFeed(),
    });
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
    this.feed?.wire();
    this.bomb?.wire();
    this.pool.setRelays(this.settings.relays);
    this.applyFeed();
    if (this.settings.pubkey && !this.settings.relays.length) {
      void this.bootstrapFromLookup(this.settings.pubkey);
    }
    this.updateEmpty();
    this.cardStage.start();
    this.resizeObs = new ResizeObserver(() => {
      for (const url of this.nodes.keys()) this.placeNode(url);
    });
    this.resizeObs.observe(this.stage);
    this.langObs = new MutationObserver(() => this.refreshLocale());
    this.langObs.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["lang"],
    });
    this.live = true;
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
    if (activeViewer === this) activeViewer = null;
    this.live = false;
    this.langObs?.disconnect();
    this.langObs = null;
    window.clearTimeout(this.contactsTimer);
    if (this.eggTimer !== null) window.clearInterval(this.eggTimer);
    this.eggTimer = null;
    if (this.eggSwapTimer !== null) window.clearTimeout(this.eggSwapTimer);
    this.eggSwapTimer = null;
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
    this.root.innerHTML = shellHtml();
    this.stage = this.root.querySelector(".stage") as HTMLElement;
    this.svg = this.root.querySelector("svg.edges") as unknown as SVGSVGElement;
    this.cardStage = new CardStage({
      root: this.root,
      stage: this.stage,
      svg: this.svg,
      profiles: this.profiles,
      aggregator: this.aggregator,
      authorRelays: (pubkey) => {
        const rec = this.relayLists.get(pubkey);
        return rec ? new Set(rec.relays) : null;
      },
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
    this.about = new AboutControl(this.root, () => this.toggleEgg());
    this.about.wire();
    const pop = this.root.querySelector("ui-popover") as HTMLElement;
    pop.addEventListener("openchange", (e) => {
      const btn = pop.querySelector(".toolbtn") as HTMLElement;
      const open = (e as CustomEvent).detail.value as boolean;
      btn.innerHTML = open ? "×" : toolbarRelayIcon;
      if (open) this.panel.syncProfileState(true);
    });
    this.panel.renderChips();
    this.panel.wireImport();
    this.panel.wireProfile();
    for (const url of this.settings.relays) this.mountNode(url);
  }

  enableLogin() {
    if (this.inert) return;
    this.panel.showLogin();
  }

  setPubkey(value: string): boolean {
    if (this.inert) return false;
    const v = value.trim();
    const pk = /^[0-9a-f]{64}$/.test(v) ? v : pubkeyFromBech32(v);
    if (!pk) return false;
    this.applyPubkey(pk);
    return true;
  }

  clearPubkey() {
    if (this.inert) return;
    delete this.settings.pubkey;
    delete this.settings.followees;
    this.contactsSeen = { createdAt: -1, id: "" };
    this.save();
    this.applyFeed();
  }

  addRelays(urls: string[]) {
    if (this.inert) return;
    for (const u of urls) this.addRelay(u);
  }

  addRelaysFromLogin(urls: string[]) {
    if (this.inert || !this.loginManual) return;
    this.loginManual = false;
    for (const u of urls) this.addRelay(u, true);
  }

  private async clearLocalData() {
    for (const url of [...this.settings.relays]) this.removeRelay(url);
    await this.profiles.clear();
    await this.relayLists.clear();
    this.pool.clearWants();
    try {
      localStorage.removeItem("tentacle-settings");
    } catch {}
    const fresh = loadSettings();
    const bag = this.settings as unknown as Record<string, unknown>;
    for (const k of Object.keys(bag)) delete bag[k];
    Object.assign(this.settings, fresh);
    this.contactsSeen = { createdAt: -1, id: "" };
    this.rlistSeen = { createdAt: -1, id: "" };
    this.contactsTriedFor = null;
    this.lookupTried = false;
    this.awaitingList = false;
    this.feedSweepPending = false;
    window.clearTimeout(this.contactsTimer);
    this.cardStage.retainAuthors(new Set());
    this.applyFeed();
    this.theme?.resolve();
    this.theme?.refresh();
    this.feed?.refresh();
    this.panel.renderChips();
    this.updateEmpty();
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
      this.panel.importNote(added ? t().imported : t().noNewRelays);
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
      this.panel.importNote(t().noRelayList);
    }
  }

  private applyFeed() {
    this.aggregator.dropBacklog();
    if (this.settings.feed !== "follow") {
      this.feedSweepPending = false;
      this.pool.setFeedAuthors(null);
      return;
    }
    if (this.settings.followees) {
      this.feedSweepPending = false;
      const keep = new Set<string>(this.settings.followees);
      if (this.settings.pubkey) keep.add(this.settings.pubkey);
      this.cardStage.retainAuthors(keep);
    } else if (this.settings.pubkey) {
      this.feedSweepPending = true;
    } else {
      this.cardStage.retainAuthors(new Set());
    }
    const pk = this.settings.pubkey;
    if (!pk) {
      this.pool.setFeedAuthors([]);
      return;
    }
    const cached = this.settings.followees;
    this.pool.setFeedAuthors(cached ? [...new Set([...cached, pk])] : []);
    this.ensureContacts(pk);
  }

  private ensureContacts(pk: string) {
    this.pool.wantContacts(pk);
    if (this.contactsTriedFor === pk) return;
    if (!this.settings.relays.length) {
      void this.contactsFromLookup(pk);
      return;
    }
    window.clearTimeout(this.contactsTimer);
    this.contactsTimer = window.setTimeout(() => {
      if (this.settings.pubkey === pk && this.contactsSeen.createdAt < 0)
        void this.contactsFromLookup(pk);
    }, CONTACTS_FALLBACK_MS);
  }

  private async contactsFromLookup(pk: string) {
    if (this.contactsTriedFor === pk) return;
    this.contactsTriedFor = pk;
    const ev = await fetchContactsViaLookup(pk);
    if (ev) {
      this.applyContacts(ev);
      return;
    }
    if (this.settings.pubkey === pk && this.feedSweepPending && this.settings.feed === "follow") {
      this.settings.followees = [];
      this.save();
      this.pool.setFeedAuthors([pk]);
      this.feedSweepPending = false;
      this.cardStage.retainAuthors(new Set([pk]));
    }
  }

  private applyContacts(ev: NostrEvent) {
    if (!this.settings.pubkey || ev.pubkey !== this.settings.pubkey) return;
    if (
      ev.created_at < this.contactsSeen.createdAt ||
      (ev.created_at === this.contactsSeen.createdAt && ev.id >= this.contactsSeen.id)
    )
      return;
    this.contactsSeen = { createdAt: ev.created_at, id: ev.id };
    window.clearTimeout(this.contactsTimer);
    this.settings.followees = followeesOf(ev);
    this.save();
    if (this.settings.feed === "follow") {
      const pk = this.settings.pubkey;
      this.pool.setFeedAuthors([...new Set([...this.settings.followees, pk])]);
      if (this.feedSweepPending) {
        this.feedSweepPending = false;
        this.cardStage.retainAuthors(new Set([...this.settings.followees, pk]));
      }
    }
  }

  private applyPubkey(pk: string) {
    this.settings.pubkey = pk;
    delete this.settings.followees;
    this.contactsSeen = { createdAt: -1, id: "" };
    this.contactsTriedFor = null;
    this.save();
    if (this.settings.feed === "follow") this.applyFeed();
    this.awaitingList = true;
    this.loginManual = this.importManual;
    this.pool.wantRelayList(pk);
    if (!this.settings.relays.length) void this.bootstrapFromLookup(pk);
    this.panel.importNote(this.settings.relays.length ? t().pubkeyFetching : t().pubkeySearching);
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
    this.pool.onContacts = (ev) => this.applyContacts(ev);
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
    const el = createNodeElement(url);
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
    if (this.dragging.has(url)) return;
    this.dragging.add(url);
    const id = e.pointerId;
    const move = (ev: PointerEvent) => {
      if (ev.pointerId !== id) return;
      const r = this.stage.getBoundingClientRect();
      const fx = Math.min(DRAG_MAX_X, Math.max(DRAG_MIN_X, (ev.clientX - r.left) / r.width));
      const fy = Math.min(DRAG_MAX_Y, Math.max(DRAG_MIN_Y, (ev.clientY - r.top) / r.height));
      this.settings.positions[url] = { x: fx, y: fy };
      this.nodeFrac.set(url, { x: fx, y: fy });
      this.placeNode(url);
    };
    const up = (ev: PointerEvent) => {
      if (ev.pointerId !== id) return;
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
      this.dragging.delete(url);
      this.save();
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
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

  private toggleEgg() {
    this.eggOn = !this.eggOn;
    if (this.eggTimer !== null) {
      window.clearInterval(this.eggTimer);
      this.eggTimer = null;
    }
    if (this.eggSwapTimer !== null) {
      window.clearTimeout(this.eggSwapTimer);
      this.eggSwapTimer = null;
    }
    if (this.eggOn) {
      this.rotateEggMessage(true);
      this.eggTimer = window.setInterval(() => this.rotateEggMessage(), EGG_MESSAGE_MS);
    } else {
      const hint = this.root.querySelector(".hint") as HTMLElement | null;
      if (hint) {
        hint.classList.remove("fading");
        hint.textContent = t().emptyHint;
      }
    }
    this.updateEmpty();
  }

  private rotateEggMessage(immediate = false) {
    const hint = this.root.querySelector(".hint") as HTMLElement | null;
    if (!hint) return;
    const msgs = eggMessages();
    let next = Math.floor(Math.random() * msgs.length);
    if (msgs.length > 1) {
      while (next === this.eggIndex) next = Math.floor(Math.random() * msgs.length);
    }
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

  private updateEmpty() {
    const el = this.root.querySelector(".empty") as HTMLElement | null;
    if (!el) return;
    el.classList.toggle("hidden", this.cardStage.totalCount() > 0);
    this.stage?.classList.toggle("egg", this.eggOn);
    const hint = el.querySelector(".hint") as HTMLElement | null;
    if (hint) hint.hidden = this.eggOn ? false : this.settings.relays.length > 0;
  }
}

// allow-comment
// Guarded define: an embed page (or a dev HMR reload) may load this module
// twice; redefining a custom element throws and breaks the whole module.
if (!customElements.get("tentacle-viewer")) {
  customElements.define("tentacle-viewer", TentacleViewer);
}
