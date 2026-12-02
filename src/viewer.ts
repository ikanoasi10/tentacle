import "@ui-sdk/web/avatar";
import "@ui-sdk/web/button";
import "@ui-sdk/web/input";
import "@ui-sdk/web/popover";
import "@ui-sdk/web/segmented-control";
import { Aggregator } from "./aggregator";
import { RelayPool } from "./pool";
import { fetchProfilesViaOutbox, fetchRelayListViaLookup } from "./query";
import { ProfileStore, RelayListStore } from "./stores";
import {
  contentWarning,
  holdMsForLength,
  normalizeRelayUrl,
  parseMentions,
  pubkeyFromBech32,
  readRelaysOf,
  readableLength,
  shortNpub,
  splitBodyText,
} from "./text";
import { type NostrEvent, type ShowItem } from "./types";
import {
  AGGREGATION_WINDOW_MS,
  ARC_LIFT_MAX,
  ARC_LIFT_RATIO,
  CARD_MARGIN_PX,
  CARD_Z_BASE,
  DRAG_MAX_X,
  DRAG_MAX_Y,
  DRAG_MIN_X,
  DRAG_MIN_Y,
  EDGE_DRAW_MS,
  EDGE_SETTLE_MS,
  EXIT_EDGES_MS,
  EXIT_FADE_MS,
  EXIT_SHRINK_MS,
  EXIT_STAGGER_MS,
  FADE_MS,
  FLOW_INTERVAL_MS,
  FLOW_PACKET_MS,
  FLOW_STAGGER_MS,
  LINES_MS,
  LOGIN_WAIT_MS,
  MAX_CARDS,
  MISS_TTL_MS,
  NODE_ANCHOR_Y,
  NODE_RING_RX,
  NODE_RING_RY,
  PACKET_MS,
  PROFILE_TTL_MS,
  RESUME_DROP_AFTER_MS,
  REVEAL_MS,
  SHOW_RETRY_MAX,
  SHOW_RETRY_MS,
  SINGLE_RELAY_LEAN,
  SPINNER_WAIT_MAX_FRAMES,
  STAGE_CENTER_X,
  STAGE_CENTER_Y,
  STAGE_IN_FALLBACK_MS,
} from "./constants";

function relayCountText(n: number): string {
  return `found on ${n} ${n === 1 ? "relay" : "relays"}`;
}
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
  removed: string[];
  pubkey?: string;
  theme?: string;
}

function loadSettings(): Settings {
  try {
    const raw = localStorage.getItem("tentacle-settings");
    if (raw) {
      const p = JSON.parse(raw) as Settings;
      if (Array.isArray(p.relays))
        return {
          relays: [
            ...new Set(p.relays.map((r) => normalizeRelayUrl(r)).filter((u): u is string => !!u)),
          ],
          positions: p.positions ?? {},
          removed: [
            ...new Set(
              (p.removed ?? []).map((r) => normalizeRelayUrl(r)).filter((u): u is string => !!u),
            ),
          ],
          pubkey: p.pubkey,
          theme: p.theme === "light" || p.theme === "dark" ? p.theme : undefined,
        };
    }
  } catch {}
  // allow-comment
  // No relays are baked in: relays are the user's free choice (Nostr is
  // decentralized), so a first run starts empty until they add some.
  return { relays: [], positions: {}, removed: [] };
}

const css = `
:host { --t-bg:radial-gradient(1200px 700px at 50% 42%, #101827 0%, #07090f 60%);
  --t-text:#e6edf3; --t-panel-bg:#0b111eee; --t-border:#26314a; --t-border-strong:#33507f;
  --t-toolbtn-bg:#131a29b3; --t-chip-bg:#131a29cc; --t-chip-text:#dbe7fa; --t-card-bg:#0e1626f2;
  --t-btn-bg:#22345a; --t-btn-text:#dbe7fa; --t-btn2-bg:#1b2740; --t-btn2-border:#2f3d5e;
  --t-accent:#57a7ff; --t-accent-glow:#57a7ff44; --t-accent-fade:#57a7ff77; --t-accent-clear:#57a7ff00;
  --t-accent-text:#a9c6f5; --t-muted:#6f87ad; --t-faint:#7d8aa0; --t-chip-btn:#8b98ad;
  --t-dot-off:#666; --t-dot-dead:#41506a; --t-input-bg:#0d1320;
  --t-node-bg:#12203a; --t-node-border:#2f5da8; --t-node-icon:#7db4ff;
  --t-cw:#c9a35f; --t-slash:#62738c; --t-brand:#3d5a85; --t-hint:#5b7296;
  --t-shadow:#000a; --t-shadow-sm:#0009; --t-label-shadow:#000; }
:host([data-theme="light"]) { --t-bg:radial-gradient(1200px 700px at 50% 42%, #e9eff2 0%, #dae3e6 60%);
  --t-text:#14171a; --t-panel-bg:#e9eff1f5; --t-border:#b9cbd4; --t-border-strong:#8fa9b8;
  --t-toolbtn-bg:#eef3f4b3; --t-chip-bg:#eef3f4d9; --t-chip-text:#14171a; --t-card-bg:#dae3e6;
  --t-btn-bg:#1d9bf0; --t-btn-text:#ffffff; --t-btn2-bg:#eef3f5; --t-btn2-border:#b9cbd4;
  --t-accent:#1d9bf0; --t-accent-glow:#1d9bf033; --t-accent-fade:#1d9bf055; --t-accent-clear:#1d9bf000;
  --t-accent-text:#2f6b8a; --t-muted:#536471; --t-faint:#728a99; --t-chip-btn:#728a99;
  --t-dot-off:#a8bec9; --t-dot-dead:#b7c9d2; --t-input-bg:#e7edef;
  --t-node-bg:#dae3e6; --t-node-border:#1d9bf0; --t-node-icon:#1d9bf0;
  --t-cw:#a86e14; --t-slash:#7e97a3; --t-brand:#7e97a3; --t-hint:#68808d;
  --t-shadow:#33505f26; --t-shadow-sm:#33505f1f; --t-label-shadow:#ffffffcc; }
.themepanel { display:none; background:var(--t-panel-bg); border:1px solid var(--t-border);
  border-radius:12px; padding:8px; box-shadow:0 10px 30px var(--t-shadow); pointer-events:auto; }
.themepanel[data-open] { display:block; }
.themepanel ui-segmented-control { display:inline-flex; gap:2px; background:var(--t-input-bg);
  border:1px solid var(--t-border); border-radius:999px; padding:2px;
  --ui-border:var(--t-border); --ui-muted:var(--t-input-bg); --ui-muted-foreground:var(--t-muted);
  --ui-foreground:var(--t-text); --ui-background:var(--t-card-bg); --ui-input:var(--t-border);
  --ui-radius:999px; --ui-font-size:12.5px; }
.themepanel ui-segmented-control-item { padding:5px 13px; font-size:12.5px; color:var(--t-muted);
  border-radius:999px; cursor:pointer; user-select:none; white-space:nowrap; }
.themepanel ui-segmented-control-item svg { display:block; }
.themepanel ui-segmented-control-item[data-checked],
.themepanel ui-segmented-control-item[aria-checked="true"] { background:var(--t-accent); color:#fff; }
:host { display:block; position:relative; overflow:hidden; background:
  var(--t-bg);
  color:var(--t-text); font-family: system-ui, -apple-system, "Hiragino Sans", sans-serif; }
.stage { position:absolute; inset:0; }
svg.edges { position:absolute; inset:0; width:100%; height:100%; pointer-events:none; z-index:2; }
svg.edges path { fill:none; stroke:var(--t-accent); stroke-width:1.2; opacity:.75; }
.toolbar { position:absolute; top:10px; right:12px; display:flex; gap:8px; z-index:40; }
.toolbtn { width:34px; height:34px; border-radius:50%; background:var(--t-toolbtn-bg);
  border:1px solid var(--t-border); color:var(--t-accent-text); font-size:16px; cursor:pointer; opacity:.55;
  display:flex; align-items:center; justify-content:center; padding:0; }
.toolbtn:hover { opacity:1; }
.portal-anchor { position:absolute; inset:0; z-index:39; pointer-events:none; }
.bar { max-width:min(92vw, 560px); display:none; gap:8px; align-items:center; flex-wrap:wrap;
  color:var(--t-text); background:var(--t-panel-bg); border:1px solid var(--t-border); border-radius:12px; padding:10px;
  box-shadow:0 10px 30px var(--t-shadow); pointer-events:auto; }
.bar[data-open] { display:flex; }
.chips { display:contents; }
.import { flex-basis:100%; border-top:1px solid var(--t-border); padding-top:8px;
  display:flex; flex-direction:column; gap:6px; }
.import[hidden] { display:none; }
.import .row { display:flex; gap:6px; align-items:center; }
.import .note { font-size:11.5px; color:var(--t-muted); min-height:14px; }
.profbox { flex-basis:100%; border-top:1px solid var(--t-border); padding-top:8px;
  display:flex; flex-direction:column; gap:6px; }
.profbox .note { font-size:11.5px; color:var(--t-muted); min-height:14px; }
.loginbtn { background:var(--t-btn-bg); color:var(--t-btn-text); border:1px solid var(--t-border-strong); border-radius:8px;
  padding:5px 10px; font-size:12.5px; cursor:pointer; }
.loginbtn.loading { opacity:.75; pointer-events:none; }
.loginbtn.loading::after { content:""; display:inline-block; width:11px; height:11px;
  margin-left:7px; vertical-align:-1px; border:2px solid var(--t-border-strong); border-top-color:var(--t-btn-text);
  border-radius:50%; animation:spin .7s linear infinite; }
@keyframes spin { to { transform:rotate(360deg); } }
.chip { display:inline-flex; gap:6px; align-items:center; background:var(--t-chip-bg); color:var(--t-chip-text);
  border:1px solid var(--t-border); border-radius:999px; padding:4px 10px; font-size:12px; }
.chip .dot { width:8px; height:8px; border-radius:50%; background:var(--t-dot-off); }
.chip .dot.open { background:var(--t-accent); } .chip .dot.connecting { background:var(--t-faint); }
.chip .dot.error, .chip .dot.closed { background:var(--t-dot-dead); }
.chip button { background:none; border:none; color:var(--t-chip-btn); cursor:pointer; font-size:13px; padding:0; }
.addbox { display:inline-flex; gap:6px; align-items:center; }
.addbox input { background:var(--t-input-bg); border:1px solid var(--t-border); color:var(--t-text);
  border-radius:8px; padding:5px 8px; font-size:12px; width:210px; }
.addbox button { background:var(--t-btn2-bg); border:1px solid var(--t-btn2-border); color:var(--t-text);
  border-radius:8px; padding:5px 10px; font-size:12px; cursor:pointer; }
.node { position:absolute; width:104px; margin-left:-52px; margin-top:-34px; z-index:10;
  text-align:center; cursor:grab; user-select:none; touch-action:none; }
.node:active { cursor:grabbing; }
.node .db { position:relative; width:56px; height:56px; margin:0 auto; border-radius:14px;
  background:var(--t-node-bg); border:1.5px solid var(--t-node-border); display:flex; align-items:center; justify-content:center;
  box-shadow:0 4px 18px var(--t-shadow-sm); }
.node .db svg { width:34px; height:34px; stroke:var(--t-node-icon); fill:none; stroke-width:1.2; }
.node .label { margin-top:5px; font-size:11px; color:var(--t-accent-text); word-break:break-all;
  text-shadow:0 1px 4px var(--t-label-shadow); line-height:1.25; }
.node.marked .label { text-decoration:underline; text-decoration-color:var(--t-accent);
  text-decoration-thickness:2px; text-underline-offset:3px; }
.chip.down { opacity:.55; }
.card { position:absolute; width:min(430px, 42vw); z-index:20;
  background:var(--t-card-bg); border:1px solid var(--t-border-strong); border-radius:14px;
  padding:12px 14px; box-shadow:0 10px 34px var(--t-shadow); opacity:0;
  transform:translate(-50%,-50%) scale(.96); transition:opacity ${FADE_MS}ms ease, transform ${FADE_MS}ms ease; }
.card.in { opacity:1; transform:translate(-50%,-50%) scale(1); }
.card.leaving .inner { opacity:0; transition:opacity .22s ease; }
.card.shrink { transform:translate(-50%,-50%) scale(.07); opacity:.18;
  transition:transform .32s cubic-bezier(.55,0,.2,1), opacity .32s ease; }
.card.gone { opacity:0; transition:opacity .18s ease; }
.packet { position:absolute; width:3.5px; height:3.5px; border-radius:50%; z-index:5;
  background:var(--t-accent); box-shadow:0 0 4px var(--t-accent-glow); opacity:.85;
  pointer-events:none; transform:translate(-50%,-50%); }
.node .db.pulse { animation:nodepulse .55s ease-out; }
@keyframes nodepulse { 0% { box-shadow:0 0 0 0 var(--t-accent-fade); }
  100% { box-shadow:0 0 0 18px var(--t-accent-clear); } }
.card .inner { opacity:0; transform:translateY(5px);
  transition:opacity .45s ease, transform .45s ease; }
.card.reveal .inner { opacity:1; transform:none; }
.card header { display:flex; gap:9px; align-items:center; margin-bottom:7px; }
.card .avatar { width:34px; height:34px; border-radius:50%; background:var(--t-btn-bg);
  flex:none; display:flex; align-items:center; justify-content:center; font-size:16px; overflow:hidden; }
.card .avatar img { width:100%; height:100%; object-fit:cover; }
.card .name { font-weight:600; font-size:14px; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
.card .npub { font-size:11px; color:var(--t-faint); white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
.card .body { font-size:14.5px; line-height:1.55; white-space:pre-wrap; word-break:break-word;
  display:-webkit-box; -webkit-line-clamp:6; -webkit-box-orient:vertical; overflow:hidden; }
.card .body.cw { color:var(--t-cw); font-size:13.5px; letter-spacing:.02em; }
.card .body .mention { color:var(--t-accent); }
.card .imgwrap { display:block; margin:5px 0; }
.card .imgthumb { display:block; max-width:190px; max-height:115px; border-radius:8px; }
.card .imgurl { display:block; font-size:11px; color:var(--t-muted); white-space:nowrap;
  overflow:hidden; text-overflow:ellipsis; }
.card footer { margin-top:8px; font-size:11px; color:var(--t-muted); display:flex; justify-content:space-between; }
.empty { position:absolute; inset:0; display:flex; flex-direction:column; gap:12px; pointer-events:none;
  align-items:center; justify-content:center; z-index:1; transition:opacity .6s ease; }
.empty.hidden { opacity:0; }
@keyframes statuspulse { 50% { opacity:.35; } }
.node[data-status="closed"] .db, .node[data-status="error"] .db { opacity:.45; filter:saturate(.35); }
.node[data-status="closed"] .db::after, .node[data-status="error"] .db::after { content:"";
  position:absolute; left:-7px; right:-7px; top:50%; height:2px; margin-top:-1px;
  background:var(--t-slash); transform:rotate(-38deg); border-radius:2px; }
.node[data-status="closed"] .label, .node[data-status="error"] .label { opacity:.5; }
.empty .brand { font-size:19px; font-weight:200; letter-spacing:.3em; margin-right:-.3em; opacity:.3;
  color:var(--t-brand); }
.empty .hint { font-size:12.5px; letter-spacing:.06em; color:var(--t-hint); }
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
  flowReady: Map<string, number>;
  nextFlowAt: number;
}

export class TentacleViewer extends HTMLElement {
  private root = this.attachShadow({ mode: "open" });
  private settings = loadSettings();
  private pool = new RelayPool();
  private aggregator = new Aggregator(AGGREGATION_WINDOW_MS);
  private profiles = new ProfileStore();
  private relayLists = new RelayListStore();
  private nodes = new Map<string, HTMLElement>();
  private cards = new Map<string, CardState>();
  private cardZ = CARD_Z_BASE;
  private focusCard: CardState | null = null;
  private stage!: HTMLElement;
  private svg!: SVGSVGElement;
  private rafLoop = 0;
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
    this.themeOverride = this.getAttribute("theme") ?? undefined;
    this.mq = window.matchMedia("(prefers-color-scheme: light)");
    this.mq.addEventListener("change", this.onMqChange);
    document.addEventListener("visibilitychange", this.onVisibility);
    if (document.hidden) this.hiddenAt = Date.now();
    this.resolveTheme();
    this.render();
    this.wire();
    this.wireTheme();
    this.pool.setRelays(this.settings.relays);
    if (this.settings.pubkey && !this.settings.relays.length) {
      void this.bootstrapFromLookup(this.settings.pubkey);
    }
    this.updateEmpty();
    this.startLoop();
    this.resizeObs = new ResizeObserver(() => {
      for (const url of this.nodes.keys()) this.placeNode(url);
    });
    this.resizeObs.observe(this.stage);
  }

  disconnectedCallback() {
    cancelAnimationFrame(this.rafLoop);
    this.mq?.removeEventListener("change", this.onMqChange);
    document.removeEventListener("visibilitychange", this.onVisibility);
    this.resizeObs?.disconnect();
    this.pool.setRelays([]);
  }

  private themeOverride: string | undefined;
  private themeSeg: HTMLElement | null = null;
  private mq: MediaQueryList | null = null;
  private onMqChange = () => this.resolveTheme();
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

  private resolveTheme() {
    const want = this.themeOverride ?? this.settings.theme;
    const light =
      want === "light" ||
      (want !== "dark" && window.matchMedia("(prefers-color-scheme: light)").matches);
    if (light) this.setAttribute("data-theme", "light");
    else this.removeAttribute("data-theme");
    this.refreshThemeControl();
  }

  private setThemeSetting(v: string) {
    this.settings.theme = v === "light" || v === "dark" ? v : undefined;
    this.save();
    this.resolveTheme();
  }

  private refreshThemeControl() {
    if (!this.themeSeg) return;
    const seg = this.themeSeg as unknown as { value?: string };
    const want = this.settings.theme ?? "default";
    if (seg.value !== want) seg.value = want;
  }

  private wireTheme() {
    const bar = this.root.querySelector(".toolbar");
    if (!bar) return;
    if (this.themeOverride) return;
    const pop = document.createElement("ui-popover");
    const trigger = document.createElement("ui-popover-trigger");
    const btn = document.createElement("button");
    btn.className = "toolbtn themebtn";
    btn.title = "テーマ";
    const ns = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(ns, "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("width", "17");
    svg.setAttribute("height", "17");
    const circle = document.createElementNS(ns, "circle");
    circle.setAttribute("cx", "12");
    circle.setAttribute("cy", "12");
    circle.setAttribute("r", "8");
    circle.setAttribute("fill", "none");
    circle.setAttribute("stroke", "currentColor");
    circle.setAttribute("stroke-width", "1.6");
    const half = document.createElementNS(ns, "path");
    half.setAttribute("d", "M12 4a8 8 0 0 1 0 16z");
    half.setAttribute("fill", "currentColor");
    svg.appendChild(circle);
    svg.appendChild(half);
    btn.appendChild(svg);
    trigger.appendChild(btn);
    const content = document.createElement("ui-popover-content");
    content.className = "themepanel";
    content.setAttribute("side", "bottom");
    content.setAttribute("align", "end");
    content.setAttribute("side-offset", "8");
    content.setAttribute("container", ".portal-anchor");
    const seg = document.createElement("ui-segmented-control");
    const makeIcon = (d: string) => {
      const el = document.createElementNS(ns, "svg");
      el.setAttribute("viewBox", "0 0 24 24");
      el.setAttribute("width", "15");
      el.setAttribute("height", "15");
      const path = document.createElementNS(ns, "path");
      path.setAttribute("d", d);
      path.setAttribute("fill", "none");
      path.setAttribute("stroke", "currentColor");
      path.setAttribute("stroke-width", "1.8");
      path.setAttribute("stroke-linecap", "round");
      path.setAttribute("stroke-linejoin", "round");
      el.appendChild(path);
      return el;
    };
    for (const [value, label, d] of [
      [
        "light",
        "ライト",
        "M12 8.5a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7z M12 2.5v2.2 M12 19.3v2.2 M4.6 4.6l1.6 1.6 M17.8 17.8l1.6 1.6 M2.5 12h2.2 M19.3 12h2.2 M4.6 19.4l1.6-1.6 M17.8 6.2l1.6-1.6",
      ],
      ["dark", "ダーク", "M19.5 14.5A7.5 7.5 0 1 1 9.5 4.5a6 6 0 0 0 10 10z"],
      ["default", "デフォルト", "M3.5 5h17v11h-17z M9.5 20.5h5 M12 16v4.5"],
    ] as const) {
      const item = document.createElement("ui-segmented-control-item");
      item.setAttribute("value", value);
      item.setAttribute("aria-label", label);
      item.title = label;
      item.appendChild(makeIcon(d));
      seg.appendChild(item);
    }
    const sync = () => {
      const v = (seg as unknown as { value?: string }).value;
      if (v === "light" || v === "dark" || v === "default") this.setThemeSetting(v);
    };
    seg.addEventListener("change", sync);
    seg.addEventListener("input", sync);
    seg.addEventListener("click", () => queueMicrotask(sync));
    content.appendChild(seg);
    pop.appendChild(trigger);
    pop.appendChild(content);
    bar.appendChild(pop);
    this.themeSeg = seg as unknown as HTMLElement;
    queueMicrotask(() => this.refreshThemeControl());
  }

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
    const pop = this.root.querySelector("ui-popover") as HTMLElement;
    pop.addEventListener("openchange", (e) => {
      const btn = this.root.querySelector(".toolbtn") as HTMLElement;
      const open = (e as CustomEvent).detail.value as boolean;
      btn.textContent = open ? "×" : "＋";
      if (open) this.syncProfileState(true);
    });
    this.renderChips();
    this.wireImport();
    this.wireProfile();
    for (const url of this.settings.relays) this.mountNode(url);
  }

  private imageBlock(url: string): HTMLElement {
    const wrap = document.createElement("span");
    wrap.className = "imgwrap";
    const img = document.createElement("img");
    img.className = "imgthumb";
    img.src = url;
    img.alt = "";
    img.loading = "lazy";
    img.onerror = () => img.remove();
    const label = document.createElement("span");
    label.className = "imgurl";
    label.textContent = url;
    wrap.append(img, label);
    return wrap;
  }

  private importNote(text: string) {
    const note = this.root.querySelector(".import .note") as HTMLElement | null;
    if (note) note.textContent = text;
  }

  enableLogin() {
    const el = this.root.querySelector(".import") as HTMLElement | null;
    if (el) el.hidden = false;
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
      this.importNote(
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
      this.importNote("リレーリストが見つかりませんでした。＋ からリレーを追加してください");
    }
  }

  private applyPubkey(pk: string) {
    this.settings.pubkey = pk;
    this.save();
    this.awaitingList = true;
    this.loginManual = this.importManual;
    this.pool.wantRelayList(pk);
    if (!this.settings.relays.length) void this.bootstrapFromLookup(pk);
    this.importNote(
      this.settings.relays.length
        ? "公開鍵を設定しました。リレーリストを取得しています…"
        : "公開鍵を設定しました。検索リレーからリレーリストを探しています…",
    );
  }

  private profileFetching = false;
  private profNote = "";

  private syncProfileState(deferSpin = false) {
    const note = this.root.querySelector(".profnote") as HTMLElement | null;
    if (note && this.profNote) note.textContent = this.profNote;
    const btn = this.root.querySelector(".profwrap button") as HTMLElement | null;
    if (!btn) return;
    if (!this.profileFetching) {
      btn.classList.remove("loading");
      return;
    }
    if (deferSpin) {
      btn.classList.remove("loading");
      let tries = 0;
      const apply = () => {
        if (!this.profileFetching) return;
        const b = this.root.querySelector(".profwrap button") as HTMLElement | null;
        if (!b) return;
        if (b.getClientRects().length > 0 || ++tries > SPINNER_WAIT_MAX_FRAMES) {
          b.classList.add("loading");
          return;
        }
        requestAnimationFrame(apply);
      };
      requestAnimationFrame(apply);
      return;
    }
    if (btn.classList.contains("loading")) {
      btn.classList.remove("loading");
      void btn.offsetWidth;
    }
    btn.classList.add("loading");
  }

  private wireProfile() {
    const wrap = this.root.querySelector(".profwrap") as HTMLElement | null;
    if (!wrap) return;
    wrap.addEventListener("action", async () => {
      if (this.profileFetching) return;
      const pubkeys = await this.profiles.allPubkeys();
      if (!pubkeys.length) {
        this.profNote = "キャッシュ済みのプロフィールはありません";
        this.syncProfileState();
        return;
      }
      this.profileFetching = true;
      this.profNote = `${pubkeys.length} 人のリレーリストを取得中…`;
      this.syncProfileState();
      try {
        await this.profiles.clearMisses(pubkeys);
        const listMap = new Map<string, { relays: string[]; fresh: boolean }>();
        for (const pk of pubkeys) {
          const rec = this.relayLists.get(pk) ?? (await this.relayLists.load(pk));
          if (rec)
            listMap.set(pk, {
              relays: rec.relays,
              fresh: Date.now() - rec.fetchedAt <= PROFILE_TTL_MS,
            });
        }
        const res = await fetchProfilesViaOutbox(
          this.settings.relays,
          pubkeys,
          (ev) => this.profiles.put(ev),
          listMap,
          (ev) => this.relayLists.put(ev),
        );
        this.pool.wantProfiles(pubkeys, true);
        this.profNote = `再取得しました（リスト ${res.lists} 人・プロフィール ${res.profiles} 件）`;
      } finally {
        this.profileFetching = false;
        this.syncProfileState();
      }
    });
  }

  private wireImport() {
    const login = this.root.querySelector(".loginwrap") as HTMLElement;
    login.addEventListener("action", () => {
      this.importManual = true;
      const nl = window as unknown as {
        tentacleNostrLogin?: boolean;
        tentacleNostrLoginLaunch?: () => void;
      };
      this.setLoginLoading(true);
      if (nl.tentacleNostrLoginLaunch) {
        nl.tentacleNostrLoginLaunch();
        return;
      }
      if (nl.tentacleNostrLogin) {
        document.dispatchEvent(new CustomEvent("nlLaunch", { detail: "welcome-login" }));
        return;
      }
      this.setLoginLoading(false);
    });
  }

  private loginWait = 0;

  private setLoginLoading(on: boolean) {
    const btn = this.root.querySelector(".loginbtn") as HTMLButtonElement | null;
    if (btn) {
      btn.classList.toggle("loading", on);
      btn.disabled = on;
    }
    window.clearTimeout(this.loginWait);
    if (!on) return;
    const obs = new MutationObserver(() => {
      if (document.querySelector("dialog")) {
        obs.disconnect();
        this.setLoginLoading(false);
      }
    });
    obs.observe(document.body, { childList: true });
    const onAuth = () => {
      obs.disconnect();
      this.setLoginLoading(false);
    };
    document.addEventListener("nlAuth", onAuth, { once: true });
    this.loginWait = window.setTimeout(() => {
      obs.disconnect();
      document.removeEventListener("nlAuth", onAuth);
      this.setLoginLoading(false);
    }, LOGIN_WAIT_MS);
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
      if (v) this.addRelay(v, true);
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
    this.pool.onProfileSettled = () => {
      for (const pk of this.awaitingProfiles) {
        this.awaitingProfiles.delete(pk);
        if (!this.profiles.get(pk)) void this.profiles.putMiss(pk);
      }
    };
    this.pool.onRelayList = (ev) => this.applyRelayList(ev);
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
        if (this.focusCard === card) this.refreshRelayMarks();
        const f = card.el.querySelector("footer span");
        if (f) f.textContent = relayCountText(card.relays.size);
      }
    };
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

  private defaultPos(i: number, n: number): { x: number; y: number } {
    const angle = (i / Math.max(n, 1)) * Math.PI * 2 - Math.PI / 2;
    return {
      x: STAGE_CENTER_X + Math.cos(angle) * NODE_RING_RX,
      y: STAGE_CENTER_Y + Math.sin(angle) * NODE_RING_RY,
    };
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
    this.renderChips();
    this.mountNode(url);
    this.pool.setRelays(this.settings.relays);
    this.updateEmpty();
  }

  private removeRelay(url: string) {
    this.settings.relays = this.settings.relays.filter((u) => u !== url);
    if (!this.settings.removed.includes(url)) this.settings.removed.push(url);
    delete this.settings.positions[url];
    this.save();
    this.renderChips();
    this.nodes.get(url)?.remove();
    this.nodes.delete(url);
    this.nodeFrac.delete(url);
    this.pool.setRelays(this.settings.relays);
    this.aggregator.removeRelay(url);
    for (const card of this.cards.values()) {
      if (!card.relays.delete(url)) continue;
      card.flowReady.delete(url);
      this.svg.querySelector(`[data-card="${card.id}"][data-relay="${CSS.escape(url)}"]`)?.remove();
      const f = card.el.querySelector("footer span");
      if (f) f.textContent = relayCountText(card.relays.size);
      if (this.focusCard === card) this.refreshRelayMarks();
      if (card.relays.size === 0 && card.phase !== "out") void this.exitCard(card);
    }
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

  private showCard(item: ShowItem, retry = 0) {
    const layer = this.root.querySelector(".cards") as HTMLElement;
    const r = this.stage.getBoundingClientRect();
    if ((r.width === 0 || r.height === 0) && retry < SHOW_RETRY_MAX) {
      window.setTimeout(() => this.showCard(item, retry + 1), SHOW_RETRY_MS);
      return;
    }
    if (r.width === 0 || r.height === 0) return;
    const idx = this.cards.size % FAN.length;
    let cx = r.width * (STAGE_CENTER_X + FAN[idx][0]);
    let cy = r.height * (STAGE_CENTER_Y + FAN[idx][1]);
    if (item.relays.length === 1) {
      const n = this.nodeCenter(item.relays[0]);
      if (n) {
        cx += (n.x - cx) * SINGLE_RELAY_LEAN;
        cy += (n.y - cy) * SINGLE_RELAY_LEAN;
      }
    }
    const el = document.createElement("article");
    el.className = "card";
    el.innerHTML = `
      <div class="inner">
      <header>
        <ui-avatar class="avatar"><ui-avatar-fallback><svg viewBox="0 0 24 24" width="20" height="20" fill="#7d94b8" aria-hidden="true"><circle cx="12" cy="8" r="4"/><path d="M4 21c0-4.4 3.6-7 8-7s8 2.6 8 7v1H4z"/></svg></ui-avatar-fallback></ui-avatar>
        <span style="min-width:0">
          <div class="name"></div>
          <div class="npub"></div>
        </span>
      </header>
      <div class="body"></div>
      <footer><span>${relayCountText(item.relays.length)}</span><span class="time"></span></footer>
      </div>`;
    const bodyEl = el.querySelector(".body") as HTMLElement;
    const cw = contentWarning(item.event);
    if (cw !== null) {
      bodyEl.textContent = cw ? `⚠ content-warning: ${cw}` : "⚠ content-warning";
      bodyEl.classList.add("cw");
    } else {
      for (const seg of parseMentions(item.event.content, item.event.tags)) {
        if (seg.type === "text") {
          for (const part of splitBodyText(seg.text)) {
            if (part.type === "text") {
              bodyEl.appendChild(document.createTextNode(part.text));
            } else {
              bodyEl.appendChild(this.imageBlock(part.url));
            }
          }
        } else {
          const span = document.createElement("span");
          span.className = "mention";
          const prof = this.profiles.get(seg.pubkey);
          span.textContent = `@${prof?.name ?? shortNpub(seg.pubkey)}`;
          bodyEl.appendChild(span);
          if (!prof?.name) {
            const pk = seg.pubkey;
            void this.profiles.load(pk).then((p) => {
              if (p?.name && this.cards.has(item.event.id)) span.textContent = `@${p.name}`;
            });
          }
        }
      }
    }
    (el.querySelector(".npub") as HTMLElement).textContent = shortNpub(item.event.pubkey);
    (el.querySelector(".name") as HTMLElement).textContent = shortNpub(item.event.pubkey);
    (el.querySelector(".time") as HTMLElement).textContent = new Date(
      item.event.created_at * 1000,
    ).toLocaleTimeString("ja-JP");
    layer.appendChild(el);
    const hw = el.offsetWidth / 2;
    const hh = el.offsetHeight / 2;
    cx = Math.min(r.width - hw - CARD_MARGIN_PX, Math.max(hw + CARD_MARGIN_PX, cx));
    cy = Math.min(r.height - hh - CARD_MARGIN_PX, Math.max(hh + CARD_MARGIN_PX, cy));
    el.style.left = `${cx}px`;
    el.style.top = `${cy}px`;
    const cr = el.getBoundingClientRect();
    const dx = cx - (cr.left - r.left + cr.width / 2);
    const dy = cy - (cr.top - r.top + cr.height / 2);
    if (Math.abs(dx) > 1 || Math.abs(dy) > 1) {
      el.style.left = `${cx + dx}px`;
      el.style.top = `${cy + dy}px`;
    }

    const readLen =
      cw !== null
        ? [...cw].length
        : readableLength(
            item.event.content,
            item.event.tags,
            (pk) => this.profiles.get(pk)?.name ?? null,
          );
    const holdMs = holdMsForLength(readLen);
    const card: CardState = {
      id: item.event.id,
      el,
      relays: new Set(item.relays),
      pubkey: item.event.pubkey,
      phase: "in",
      deadline: performance.now() + LINES_MS + holdMs,
      remaining: LINES_MS + holdMs,
      hovering: false,
      raf: 0,
      flowReady: new Map(),
      nextFlowAt: 0,
    };
    this.cards.set(card.id, card);
    this.updateEmpty();
    const prof = this.profiles.get(item.event.pubkey);
    if (prof) this.fillAuthor(card, prof.name, prof.picture);
    else
      void this.profiles.load(item.event.pubkey).then((p) => {
        if (p) this.fillAuthor(card, p.name, p.picture);
      });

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
    window.setTimeout(stageIn, STAGE_IN_FALLBACK_MS);
    el.addEventListener("mouseenter", () => {
      card.hovering = true;
      card.remaining = Math.max(0, card.deadline - performance.now());
    });
    el.addEventListener("mouseleave", () => {
      card.hovering = false;
      card.deadline = performance.now() + card.remaining;
    });
    el.style.zIndex = String(++this.cardZ);
    el.addEventListener("pointerdown", () => {
      el.style.zIndex = String(++this.cardZ);
      this.focusCard = card;
      this.refreshRelayMarks();
    });
    this.tickCard(card);
  }

  private fillAuthor(card: CardState, name?: string, picture?: string) {
    if (!this.cards.has(card.id)) return;
    const nameEl = card.el.querySelector(".name") as HTMLElement;
    if (name) nameEl.textContent = name;
    if (picture) {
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
      if (card.phase !== "out") {
        const now = performance.now();
        if (now >= card.nextFlowAt) {
          const due = [...card.relays].filter((u) => (card.flowReady.get(u) ?? Infinity) <= now);
          if (due.length) {
            card.nextFlowAt = now + FLOW_INTERVAL_MS;
            due.forEach(
              (u, i) => void this.flyPacket(card, u, i * FLOW_STAGGER_MS, false, FLOW_PACKET_MS),
            );
          }
        }
      }
      if (!card.hovering && performance.now() >= card.deadline) {
        if (card.phase !== "out") void this.exitCard(card);
        return;
      }
      card.raf = requestAnimationFrame(step);
    };
    card.raf = requestAnimationFrame(step);
  }

  private async exitCard(card: CardState) {
    card.phase = "out";
    const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
    card.el.classList.add("leaving");
    await sleep(EXIT_FADE_MS);
    if (!this.cards.has(card.id)) return;
    card.el.classList.add("shrink");
    await sleep(EXIT_SHRINK_MS);
    if (!this.cards.has(card.id)) return;
    const flights: Promise<void>[] = [];
    let i = 0;
    for (const url of card.relays) {
      flights.push(this.flyPacket(card, url, i * EXIT_STAGGER_MS));
      i++;
    }
    card.el.classList.add("gone");
    this.aggregator.drain();
    await Promise.all(flights);
    if (!this.cards.has(card.id)) return;
    this.fadeEdgesFor(card);
    await sleep(EXIT_EDGES_MS);
    this.removeCard(card);
  }

  private flyPacket(
    card: CardState,
    url: string,
    delay: number,
    consume = true,
    dur = PACKET_MS,
  ): Promise<void> {
    return new Promise((resolve) => {
      const path = this.svg.querySelector(
        `[data-card="${card.id}"][data-relay="${CSS.escape(url)}"]`,
      ) as SVGPathElement | null;
      if (!path) return resolve();
      const packet = document.createElement("div");
      packet.className = "packet";
      this.stage.appendChild(packet);
      const start = performance.now() + delay;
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
          if (consume) {
            path.setAttribute("pathLength", "1");
            path.style.strokeDasharray = `0 ${t} ${1 - t}`;
          }
        } catch {
          packet.remove();
          return resolve();
        }
        if (t < 1) requestAnimationFrame(step);
        else {
          packet.remove();
          if (consume) {
            const db = this.nodes.get(url)?.querySelector(".db");
            if (db) {
              db.classList.remove("pulse");
              void (db as HTMLElement).offsetWidth;
              db.classList.add("pulse");
            }
          }
          resolve();
        }
      };
      requestAnimationFrame(step);
    });
  }

  private refreshRelayMarks() {
    for (const el of this.nodes.values()) el.classList.remove("marked");
    if (!this.focusCard) return;
    for (const url of this.focusCard.relays) this.nodes.get(url)?.classList.add("marked");
  }

  private removeCard(card: CardState) {
    cancelAnimationFrame(card.raf);
    card.el.remove();
    this.svg.querySelectorAll(`[data-card="${card.id}"]`).forEach((p) => p.remove());
    this.cards.delete(card.id);
    if (this.focusCard === card) {
      this.focusCard = null;
      this.refreshRelayMarks();
    }
    this.updateEmpty();
    this.aggregator.drain();
  }

  private updateEmpty() {
    const el = this.root.querySelector(".empty") as HTMLElement | null;
    if (!el) return;
    el.classList.toggle("hidden", this.cards.size > 0);
    const hint = el.querySelector(".hint") as HTMLElement | null;
    if (hint) hint.hidden = this.settings.relays.length > 0;
  }

  private arcPath(x1: number, y1: number, x2: number, y2: number): string {
    const mx = (x1 + x2) / 2;
    const my = (y1 + y2) / 2;
    const dist = Math.hypot(x2 - x1, y2 - y1);
    const lift = Math.min(ARC_LIFT_MAX, dist * ARC_LIFT_RATIO);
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
      card.flowReady.set(url, performance.now() + (animate ? EDGE_DRAW_MS + EDGE_SETTLE_MS : 0));
      if (animate) {
        path.setAttribute("pathLength", "1");
        path.style.strokeDasharray = "1";
        path.style.strokeDashoffset = "1";
        void path.getBBox();
        path.style.transition = `stroke-dashoffset ${EDGE_DRAW_MS}ms ease-out`;
        path.style.strokeDashoffset = "0";
        window.setTimeout(() => {
          path.style.strokeDasharray = "";
          path.style.strokeDashoffset = "";
          path.style.transition = "";
          path.removeAttribute("pathLength");
        }, EDGE_DRAW_MS + EDGE_SETTLE_MS);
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

// allow-comment
// Guarded define: an embed page (or a dev HMR reload) may load this module
// twice; redefining a custom element throws and breaks the whole module.
if (!customElements.get("tentacle-viewer")) {
  customElements.define("tentacle-viewer", TentacleViewer);
}
