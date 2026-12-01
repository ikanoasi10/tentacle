// Tentacle viewer: a Web Component that renders relays as draggable nodes
// and kind:1 posts as ephemeral cards connected to their source relays.

import "@ui-sdk/web/avatar";
import "@ui-sdk/web/button";
import "@ui-sdk/web/input";
import "@ui-sdk/web/popover";
import {
  RelayPool,
  Aggregator,
  ProfileStore,
  shortNpub,
  contentWarning,
  type ShowItem,
} from "./core";

const HOLD_MS = 6000;
const PROFILE_TTL_MS = 24 * 3600 * 1000;
const MISS_TTL_MS = 6 * 3600 * 1000;
const MISS_CHECK_MS = 12000;
const REVEAL_MS = 320;
const LINES_MS = 680;
const FADE_MS = 700;
const MAX_CARDS = 6;
const FAN: Array<[number, number]> = [
  [0, 0],
  [-0.16, -0.14],
  [0.17, -0.11],
  [-0.15, 0.16],
  [0.16, 0.17],
  [0, -0.22],
];

interface Settings {
  relays: string[];
  positions: Record<string, { x: number; y: number }>;
}

function loadSettings(): Settings {
  try {
    const raw = localStorage.getItem("tentacle-settings");
    if (raw) {
      const p = JSON.parse(raw) as Settings;
      if (Array.isArray(p.relays) && p.relays.length)
        return { relays: p.relays, positions: p.positions ?? {} };
    }
  } catch {
    /* fall through */
  }
  // No relays are baked in: relays are the user's free choice (Nostr is
  // decentralized), so a first run starts empty until they add some.
  return { relays: [], positions: {} };
}

const css = `
:host { display:block; position:relative; overflow:hidden; background:
  radial-gradient(1200px 700px at 50% 42%, #101827 0%, #07090f 60%);
  color:#e6edf3; font-family: system-ui, -apple-system, "Hiragino Sans", sans-serif; }
.stage { position:absolute; inset:0; }
svg.edges { position:absolute; inset:0; width:100%; height:100%; pointer-events:none; }
svg.edges path { fill:none; stroke:#57a7ff; stroke-width:1.2; opacity:.75; }
.toolbar { position:absolute; top:10px; right:12px; display:flex; gap:8px; z-index:40; }
.toolbtn { width:34px; height:34px; border-radius:50%; background:#131a29b3;
  border:1px solid #26314a; color:#a9c6f5; font-size:16px; cursor:pointer; opacity:.55;
  display:flex; align-items:center; justify-content:center; padding:0; }
.toolbtn:hover { opacity:1; }
.portal-anchor { position:absolute; inset:0; z-index:39; pointer-events:none; }
.bar { max-width:min(92vw, 560px); display:none; gap:8px; align-items:center; flex-wrap:wrap;
  color:#e6edf3; background:#0b111eee; border:1px solid #26314a; border-radius:12px; padding:10px;
  box-shadow:0 10px 30px #000a; pointer-events:auto; }
.bar[data-open] { display:flex; }
.chips { display:contents; }
.chip { display:inline-flex; gap:6px; align-items:center; background:#131a29cc; color:#dbe7fa;
  border:1px solid #26314a; border-radius:999px; padding:4px 10px; font-size:12px; }
.chip .dot { width:8px; height:8px; border-radius:50%; background:#666; }
.chip .dot.open { background:#57a7ff; } .chip .dot.connecting { background:#7d8aa0; }
.chip .dot.error, .chip .dot.closed { background:#41506a; }
.chip button { background:none; border:none; color:#8b98ad; cursor:pointer; font-size:13px; padding:0; }
.addbox { display:inline-flex; gap:6px; align-items:center; }
.addbox input { background:#0d1320; border:1px solid #26314a; color:#e6edf3;
  border-radius:8px; padding:5px 8px; font-size:12px; width:210px; }
.addbox button { background:#1b2740; border:1px solid #2f3d5e; color:#e6edf3;
  border-radius:8px; padding:5px 10px; font-size:12px; cursor:pointer; }
.node { position:absolute; width:104px; margin-left:-52px; margin-top:-34px; z-index:10;
  text-align:center; cursor:grab; user-select:none; touch-action:none; }
.node:active { cursor:grabbing; }
.node .db { position:relative; width:56px; height:56px; margin:0 auto; border-radius:14px;
  background:#12203a; border:1.5px solid #2f5da8; display:flex; align-items:center; justify-content:center;
  box-shadow:0 4px 18px #0009; }
.node .db svg { width:34px; height:34px; stroke:#7db4ff; fill:none; stroke-width:1.2; }
.node .label { margin-top:5px; font-size:11px; color:#a9c6f5; word-break:break-all;
  text-shadow:0 1px 4px #000; line-height:1.25; }
.chip.down { opacity:.55; }
.card { position:absolute; width:min(430px, 42vw); z-index:20;
  background:#0e1626f2; border:1px solid #33507f; border-radius:14px;
  padding:12px 14px; box-shadow:0 10px 34px #000a; opacity:0;
  transform:translate(-50%,-50%) scale(.96); transition:opacity ${FADE_MS}ms ease, transform ${FADE_MS}ms ease; }
.card.in { opacity:1; transform:translate(-50%,-50%) scale(1); }
.card.leaving .inner { opacity:0; transition:opacity .35s ease; }
.card.shrink { transform:translate(-50%,-50%) scale(.07); opacity:.18;
  transition:transform .5s cubic-bezier(.55,0,.2,1), opacity .5s ease; }
.card.gone { opacity:0; transition:opacity .25s ease; }
.packet { position:absolute; width:3.5px; height:3.5px; border-radius:50%; z-index:15;
  background:#57a7ff; box-shadow:0 0 4px #57a7ff44; opacity:.85;
  pointer-events:none; transform:translate(-50%,-50%); }
.node .db.pulse { animation:nodepulse .55s ease-out; }
@keyframes nodepulse { 0% { box-shadow:0 0 0 0 #57a7ff77; }
  100% { box-shadow:0 0 0 18px #57a7ff00; } }
.card .inner { opacity:0; transform:translateY(5px);
  transition:opacity .45s ease, transform .45s ease; }
.card.reveal .inner { opacity:1; transform:none; }
.card header { display:flex; gap:9px; align-items:center; margin-bottom:7px; }
.card .avatar { width:34px; height:34px; border-radius:50%; background:#22345a;
  flex:none; display:flex; align-items:center; justify-content:center; font-size:16px; overflow:hidden; }
.card .avatar img { width:100%; height:100%; object-fit:cover; }
.card .name { font-weight:600; font-size:14px; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
.card .npub { font-size:11px; color:#7d8aa0; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
.card .body { font-size:14.5px; line-height:1.55; white-space:pre-wrap; word-break:break-word;
  display:-webkit-box; -webkit-line-clamp:6; -webkit-box-orient:vertical; overflow:hidden; }
.card .body.cw { color:#c9a35f; font-size:13.5px; letter-spacing:.02em; }
.card footer { margin-top:8px; font-size:11px; color:#6f87ad; display:flex; justify-content:space-between; }
.empty { position:absolute; inset:0; display:flex; flex-direction:column; gap:12px;
  align-items:center; justify-content:center; z-index:1; transition:opacity .6s ease; }
.empty.hidden { opacity:0; }
@keyframes statuspulse { 50% { opacity:.35; } }
.node[data-status="closed"] .db, .node[data-status="error"] .db { opacity:.45; filter:saturate(.35); }
.node[data-status="closed"] .db::after, .node[data-status="error"] .db::after { content:"";
  position:absolute; left:-7px; right:-7px; top:50%; height:2px; margin-top:-1px;
  background:#62738c; transform:rotate(-38deg); border-radius:2px; }
.node[data-status="closed"] .label, .node[data-status="error"] .label { opacity:.5; }
.empty .brand { font-size:19px; font-weight:200; letter-spacing:.3em; margin-right:-.3em; opacity:.3;
  color:#3d5a85; }
.empty .hint { font-size:12.5px; letter-spacing:.06em; color:#5b7296; }
.empty .hint[hidden] { display:none; }
`;

const dbIcon = `<svg viewBox="0 0 24 24"><ellipse cx="12" cy="5.5" rx="7.5" ry="3"/><path d="M4.5 5.5v13c0 1.66 3.36 3 7.5 3s7.5-1.34 7.5-3v-13"/><path d="M4.5 12c0 1.66 3.36 3 7.5 3s7.5-1.34 7.5-3"/></svg>`;

interface CardState {
  id: string;
  el: HTMLElement;
  relays: Set<string>;
  pubkey: string;
  phase: "in" | "hold" | "out";
  deadline: number;
  remaining: number;
  hovering: boolean;
  raf: number;
}

export class TentacleViewer extends HTMLElement {
  private root = this.attachShadow({ mode: "open" });
  private settings = loadSettings();
  private pool = new RelayPool();
  private aggregator = new Aggregator(2000);
  private profiles = new ProfileStore();
  private nodes = new Map<string, HTMLElement>();
  private cards = new Map<string, CardState>();
  private stage!: HTMLElement;
  private svg!: SVGSVGElement;
  private rafLoop = 0;
  private nodeFrac = new Map<string, { x: number; y: number }>();
  private resizeObs: ResizeObserver | null = null;

  connectedCallback() {
    const attr = this.getAttribute("relays");
    if (attr) {
      this.settings.relays = attr
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
    }
    this.render();
    this.wire();
    this.pool.setRelays(this.settings.relays);
    this.updateEmpty();
    this.startLoop();
    // Node positions are fractions of the stage: re-place them whenever the
    // stage size changes (rotation, mobile browser chrome, window resize),
    // otherwise nodes and cards drift apart.
    this.resizeObs = new ResizeObserver(() => {
      for (const url of this.nodes.keys()) this.placeNode(url);
    });
    this.resizeObs.observe(this.stage);
  }

  disconnectedCallback() {
    cancelAnimationFrame(this.rafLoop);
    this.resizeObs?.disconnect();
    this.pool.setRelays([]);
  }

  private save() {
    try {
      localStorage.setItem("tentacle-settings", JSON.stringify(this.settings));
    } catch {
      /* noop */
    }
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
            </ui-popover-content>
          </ui-popover>
        </div>
      </div>`;
    this.stage = this.root.querySelector(".stage") as HTMLElement;
    this.svg = this.root.querySelector("svg.edges") as unknown as SVGSVGElement;
    const pop = this.root.querySelector("ui-popover") as HTMLElement;
    pop.addEventListener("openchange", () => {
      const btn = this.root.querySelector(".toolbtn") as HTMLElement;
      const content = this.root.querySelector("ui-popover-content") as HTMLElement;
      btn.textContent = content.hasAttribute("data-open") ? "×" : "＋";
    });
    this.renderChips();
    for (const url of this.settings.relays) this.mountNode(url);
  }

  private renderChips() {
    const box = this.root.querySelector(".chips") as HTMLElement;
    if (!box) return;
    box.innerHTML = "";
    for (const url of this.settings.relays) {
      const chip = document.createElement("span");
      chip.className = "chip";
      chip.innerHTML = `<span class="dot" data-dot></span><span></span><ui-button><button title="remove">×</button></ui-button>`;
      (chip.querySelector("span:nth-child(2)") as HTMLElement).textContent = url.replace(
        "wss://",
        "",
      );
      (chip.querySelector("ui-button") as HTMLElement).addEventListener("action", () =>
        this.removeRelay(url),
      );
      chip.dataset.url = url;
      const s = this.pool.statusOf(url);
      chip.classList.toggle("down", s === "closed" || s === "error");
      (chip.querySelector("[data-dot]") as HTMLElement).className = `dot ${s}`;
      box.appendChild(chip);
    }
    const add = document.createElement("span");
    add.className = "addbox";
    add.innerHTML = `<ui-input><input placeholder="wss://relay.example.com" /></ui-input><ui-button><button>＋ リレー追加</button></ui-button>`;
    const input = add.querySelector("input") as HTMLInputElement;
    (add.querySelector("ui-button") as HTMLElement).addEventListener("action", () => {
      const v = input.value.trim();
      if (v) this.addRelay(v.startsWith("wss://") || v.startsWith("ws://") ? v : `wss://${v}`);
      input.value = "";
    });
    box.appendChild(add);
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
    this.profiles.onUpdate = (pubkey, p) => {
      for (const card of this.cards.values()) {
        if (card.pubkey === pubkey) this.fillAuthor(card, p.name, p.picture);
      }
    };
    this.pool.onEvent = (ev, relay) => {
      this.aggregator.push(ev, relay);
      void this.ensureProfile(ev.pubkey);
    };
    this.aggregator.canShow = () =>
      [...this.cards.values()].filter((c) => c.phase !== "out").length < MAX_CARDS;
    this.aggregator.onShow = (item) => this.showCard(item);
    this.aggregator.onExtraCopy = (id, relay) => {
      const card = this.cards.get(id);
      if (card && card.phase !== "out" && !card.relays.has(relay)) {
        card.relays.add(relay);
        this.drawEdgesFor(card, true);
        const f = card.el.querySelector("footer span");
        if (f) f.textContent = `relays × ${card.relays.size}`;
      }
    };
  }

  private missTimers = new Set<string>();

  private async ensureProfile(pubkey: string) {
    // Stale-while-revalidate (24h): a stale entry is shown as-is while a
    // forced re-request refreshes it in the background.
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
    // Negative cache: a pubkey that answered nothing is left alone for 6h.
    const miss = await this.profiles.missAt(pubkey);
    if (miss && Date.now() - miss < MISS_TTL_MS) return;
    this.pool.wantProfiles([pubkey]);
    if (!this.missTimers.has(pubkey)) {
      this.missTimers.add(pubkey);
      window.setTimeout(() => {
        this.missTimers.delete(pubkey);
        if (!this.profiles.get(pubkey)) void this.profiles.putMiss(pubkey);
      }, MISS_CHECK_MS);
    }
  }

  private defaultPos(i: number, n: number): { x: number; y: number } {
    const angle = (i / Math.max(n, 1)) * Math.PI * 2 - Math.PI / 2;
    return { x: 0.5 + Math.cos(angle) * 0.38, y: 0.52 + Math.sin(angle) * 0.34 };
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
      this.defaultPos([...this.nodes.keys()].indexOf(url), this.settings.relays.length);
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
      const fx = Math.min(0.97, Math.max(0.03, (ev.clientX - r.left) / r.width));
      const fy = Math.min(0.95, Math.max(0.08, (ev.clientY - r.top) / r.height));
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

  private addRelay(url: string) {
    if (this.settings.relays.includes(url)) return;
    this.settings.relays.push(url);
    this.save();
    this.renderChips();
    this.mountNode(url);
    this.pool.setRelays(this.settings.relays);
    this.updateEmpty();
  }

  private removeRelay(url: string) {
    this.settings.relays = this.settings.relays.filter((u) => u !== url);
    delete this.settings.positions[url];
    this.save();
    this.renderChips();
    this.nodes.get(url)?.remove();
    this.nodes.delete(url);
    this.nodeFrac.delete(url);
    this.pool.setRelays(this.settings.relays);
    this.updateEmpty();
  }

  private nodeCenter(url: string): { x: number; y: number } | null {
    const el = this.nodes.get(url);
    if (!el) return null;
    const sr = this.stage.getBoundingClientRect();
    const nr = el.getBoundingClientRect();
    if (nr.width === 0) return null;
    return { x: nr.left - sr.left + nr.width / 2, y: nr.top - sr.top + 30 };
  }

  private showCard(item: ShowItem, retry = 0) {
    const layer = this.root.querySelector(".cards") as HTMLElement;
    const r = this.stage.getBoundingClientRect();
    // Stage not laid out yet (hidden tab, mid-restore): wait and retry
    // instead of placing a card at 0,0 with lines to nowhere.
    if ((r.width === 0 || r.height === 0) && retry < 8) {
      window.setTimeout(() => this.showCard(item, retry + 1), 250);
      return;
    }
    if (r.width === 0 || r.height === 0) return;
    const idx = this.cards.size % FAN.length;
    let cx = r.width * (0.5 + FAN[idx][0]);
    let cy = r.height * (0.52 + FAN[idx][1]);
    // A single-relay post leans toward its relay from the center instead of
    // being placed out by the node: direction without leaving the stage.
    if (item.relays.length === 1) {
      const n = this.nodeCenter(item.relays[0]);
      if (n) {
        cx += (n.x - cx) * 0.4;
        cy += (n.y - cy) * 0.4;
      }
    }
    const el = document.createElement("article");
    el.className = "card";
    el.innerHTML = `
      <div class="inner">
      <header>
        <ui-avatar class="avatar"><ui-avatar-fallback>🦑</ui-avatar-fallback></ui-avatar>
        <span style="min-width:0">
          <div class="name"></div>
          <div class="npub"></div>
        </span>
      </header>
      <div class="body"></div>
      <footer><span>relays × ${item.relays.length}</span><span class="time"></span></footer>
      </div>`;
    const bodyEl = el.querySelector(".body") as HTMLElement;
    const cw = contentWarning(item.event);
    if (cw !== null) {
      // NIP-36: never project the body of a content-warning post; the
      // warning itself is shown in its place.
      bodyEl.textContent = cw ? `⚠ content-warning: ${cw}` : "⚠ content-warning";
      bodyEl.classList.add("cw");
    } else {
      bodyEl.textContent = item.event.content;
    }
    (el.querySelector(".npub") as HTMLElement).textContent = shortNpub(item.event.pubkey);
    (el.querySelector(".name") as HTMLElement).textContent = shortNpub(item.event.pubkey);
    (el.querySelector(".time") as HTMLElement).textContent = new Date(
      item.event.created_at * 1000,
    ).toLocaleTimeString("ja-JP");
    layer.appendChild(el);
    // Clamp by the card's real size, not by stage percentages: on narrow
    // portrait screens a percentage clamp still lets the card spill out.
    const hw = el.offsetWidth / 2;
    const hh = el.offsetHeight / 2;
    cx = Math.min(r.width - hw - 8, Math.max(hw + 8, cx));
    cy = Math.min(r.height - hh - 8, Math.max(hh + 8, cy));
    el.style.left = `${cx}px`;
    el.style.top = `${cy}px`;
    // Measure-and-correct: whatever the coordinate mismatch (zoom, an
    // unexpected containing block), the card must end up at (cx, cy).
    const cr = el.getBoundingClientRect();
    const dx = cx - (cr.left - r.left + cr.width / 2);
    const dy = cy - (cr.top - r.top + cr.height / 2);
    if (Math.abs(dx) > 1 || Math.abs(dy) > 1) {
      el.style.left = `${cx + dx}px`;
      el.style.top = `${cy + dy}px`;
    }

    const card: CardState = {
      id: item.event.id,
      el,
      relays: new Set(item.relays),
      pubkey: item.event.pubkey,
      phase: "in",
      deadline: performance.now() + LINES_MS + HOLD_MS,
      remaining: LINES_MS + HOLD_MS,
      hovering: false,
      raf: 0,
    };
    this.cards.set(card.id, card);
    this.updateEmpty();
    const prof = this.profiles.get(item.event.pubkey);
    if (prof) this.fillAuthor(card, prof.name, prof.picture);
    else
      void this.profiles.load(item.event.pubkey).then((p) => {
        if (p) this.fillAuthor(card, p.name, p.picture);
      });

    // Staged reveal (a presentation lie): the post appears first, then its
    // content, and only then do lines reach out to the relays — as if the
    // post were being published to them.
    let staged = false;
    const stageIn = () => {
      if (staged || !this.cards.has(card.id)) return;
      staged = true;
      el.classList.add("in");
      window.setTimeout(() => {
        if (this.cards.has(card.id)) el.classList.add("reveal");
      }, REVEAL_MS);
      window.setTimeout(() => {
        if (this.cards.has(card.id)) this.drawEdgesFor(card, true);
      }, LINES_MS);
    };
    requestAnimationFrame(stageIn);
    window.setTimeout(stageIn, 150);
    el.addEventListener("mouseenter", () => {
      card.hovering = true;
      card.remaining = Math.max(0, card.deadline - performance.now());
    });
    el.addEventListener("mouseleave", () => {
      card.hovering = false;
      card.deadline = performance.now() + card.remaining;
    });
    this.tickCard(card);
  }

  private fillAuthor(card: CardState, name?: string, picture?: string) {
    if (!this.cards.has(card.id)) return;
    const nameEl = card.el.querySelector(".name") as HTMLElement;
    if (name) nameEl.textContent = name;
    if (picture) {
      // ui-avatar shows the fallback until the image loads and brings it
      // back if the image fails — no manual error handling needed.
      const av = card.el.querySelector("ui-avatar") as HTMLElement;
      let img = av.querySelector("img");
      if (!img) {
        img = document.createElement("img");
        img.alt = "";
        av.prepend(img);
      }
      img.src = picture;
    }
  }

  private tickCard(card: CardState) {
    const step = () => {
      if (!this.cards.has(card.id)) return;
      if (!card.hovering && performance.now() >= card.deadline) {
        if (card.phase !== "out") void this.exitCard(card);
        return;
      }
      card.raf = requestAnimationFrame(step);
    };
    card.raf = requestAnimationFrame(step);
  }

  /** Exit staging: content fades, the card shrinks, then mini copies of it
   *  fly along the arcs to each relay and pulse the node on arrival. */
  private async exitCard(card: CardState) {
    card.phase = "out";
    const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
    card.el.classList.add("leaving");
    await sleep(360);
    if (!this.cards.has(card.id)) return;
    card.el.classList.add("shrink");
    await sleep(520);
    if (!this.cards.has(card.id)) return;
    const flights: Promise<void>[] = [];
    let i = 0;
    for (const url of card.relays) {
      flights.push(this.flyPacket(card, url, i * 90));
      i++;
    }
    card.el.classList.add("gone");
    await Promise.all(flights);
    if (!this.cards.has(card.id)) return;
    this.fadeEdgesFor(card);
    await sleep(320);
    this.removeCard(card);
  }

  private flyPacket(card: CardState, url: string, delay: number): Promise<void> {
    return new Promise((resolve) => {
      const path = this.svg.querySelector(
        `[data-card="${card.id}"][data-relay="${CSS.escape(url)}"]`,
      ) as SVGPathElement | null;
      if (!path) return resolve();
      const packet = document.createElement("div");
      packet.className = "packet";
      this.stage.appendChild(packet);
      const start = performance.now() + delay;
      const dur = 750;
      const step = (now: number) => {
        if (!this.cards.has(card.id)) {
          packet.remove();
          return resolve();
        }
        const t = Math.min(1, Math.max(0, (now - start) / dur));
        try {
          const len = path.getTotalLength();
          const pt = path.getPointAtLength(t * len);
          packet.style.left = `${pt.x}px`;
          packet.style.top = `${pt.y}px`;
          // The dot consumes the line: only the part ahead of it stays drawn.
          path.setAttribute("pathLength", "1");
          path.style.strokeDasharray = `0 ${t} ${1 - t}`;
        } catch {
          packet.remove();
          return resolve();
        }
        if (t < 1) requestAnimationFrame(step);
        else {
          packet.remove();
          const db = this.nodes.get(url)?.querySelector(".db");
          if (db) {
            db.classList.remove("pulse");
            void (db as HTMLElement).offsetWidth;
            db.classList.add("pulse");
          }
          resolve();
        }
      };
      requestAnimationFrame(step);
    });
  }

  private removeCard(card: CardState) {
    cancelAnimationFrame(card.raf);
    card.el.remove();
    this.svg.querySelectorAll(`[data-card="${card.id}"]`).forEach((p) => p.remove());
    this.cards.delete(card.id);
    this.updateEmpty();
    this.aggregator.drain();
  }

  /** The idle brand mark shows only while no cards are on stage. */
  private updateEmpty() {
    const el = this.root.querySelector(".empty") as HTMLElement | null;
    if (!el) return;
    el.classList.toggle("hidden", this.cards.size > 0);
    const hint = el.querySelector(".hint") as HTMLElement | null;
    if (hint) hint.hidden = this.settings.relays.length > 0;
  }

  /** Upward-convex parabolic arc from the card to a relay node. */
  private arcPath(x1: number, y1: number, x2: number, y2: number): string {
    const mx = (x1 + x2) / 2;
    const my = (y1 + y2) / 2;
    const dist = Math.hypot(x2 - x1, y2 - y1);
    const lift = Math.min(130, dist * 0.22);
    return `M ${x1} ${y1} Q ${mx} ${my - lift}, ${x2} ${y2}`;
  }

  private drawEdgesFor(card: CardState, animate: boolean) {
    const sr = this.stage.getBoundingClientRect();
    const cr = card.el.getBoundingClientRect();
    if (cr.width === 0) return;
    const cx = cr.left - sr.left + cr.width / 2;
    const cy = cr.top - sr.top + cr.height / 2;
    for (const url of card.relays) {
      const existing = this.svg.querySelector(
        `[data-card="${card.id}"][data-relay="${CSS.escape(url)}"]`,
      );
      if (existing) continue;
      const n = this.nodeCenter(url);
      if (!n) continue;
      const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
      path.setAttribute("d", this.arcPath(cx, cy, n.x, n.y));
      path.dataset.card = card.id;
      path.dataset.relay = url;
      this.svg.appendChild(path);
      if (animate) {
        // Grow the line outward from the card toward the relay.
        path.setAttribute("pathLength", "1");
        path.style.strokeDasharray = "1";
        path.style.strokeDashoffset = "1";
        void path.getBBox();
        path.style.transition = "stroke-dashoffset 0.8s ease-out";
        path.style.strokeDashoffset = "0";
        window.setTimeout(() => {
          path.style.strokeDasharray = "";
          path.style.strokeDashoffset = "";
          path.style.transition = "";
          path.removeAttribute("pathLength");
        }, 850);
      }
    }
  }

  private refreshEdges() {
    for (const card of this.cards.values()) {
      const sr = this.stage.getBoundingClientRect();
      const cr = card.el.getBoundingClientRect();
      if (cr.width === 0) continue;
      const cx = cr.left - sr.left + cr.width / 2;
      const cy = cr.top - sr.top + cr.height / 2;
      this.svg.querySelectorAll(`[data-card="${card.id}"]`).forEach((p) => {
        const url = (p as SVGPathElement).dataset.relay as string;
        const n = this.nodeCenter(url);
        if (!n) return;
        p.setAttribute("d", this.arcPath(cx, cy, n.x, n.y));
      });
    }
  }

  private fadeEdgesFor(card: CardState) {
    this.svg.querySelectorAll(`[data-card="${card.id}"]`).forEach((p) => {
      (p as SVGPathElement).style.transition = `opacity ${FADE_MS}ms ease`;
      (p as SVGPathElement).style.opacity = "0";
    });
  }

  private startLoop() {
    const loop = () => {
      this.refreshEdges();
      this.rafLoop = requestAnimationFrame(loop);
    };
    this.rafLoop = requestAnimationFrame(loop);
  }
}

// Guarded define: an embed page (or a dev HMR reload) may load this module
// twice; redefining a custom element throws and breaks the whole module.
if (!customElements.get("tentacle-viewer")) {
  customElements.define("tentacle-viewer", TentacleViewer);
}
