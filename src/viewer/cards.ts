import {
  CARD_MARGIN_PX,
  CARD_Z_BASE,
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
  PACKET_MS,
  REVEAL_MS,
  SHOW_RETRY_MAX,
  SHOW_RETRY_MS,
  SINGLE_RELAY_LEAN,
  STAGE_CENTER_X,
  STAGE_CENTER_Y,
  STAGE_IN_FALLBACK_MS,
} from "../constants";
import { type Aggregator } from "../nostr/aggregator";
import { type ProfileStore } from "../nostr/stores";
import {
  contentWarning,
  holdMsForLength,
  parseMentions,
  readableLength,
  shortNpub,
  splitBodyText,
} from "../nostr/text";
import { type ShowItem } from "../types";
import { arcPath, imageBlock } from "./stage";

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
interface CardStageDeps {
  root: ShadowRoot;
  stage: HTMLElement;
  svg: SVGSVGElement;
  profiles: ProfileStore;
  aggregator: Aggregator;
  nodeCenter: (url: string) => { x: number; y: number } | null;
  markRelays: (relays: ReadonlySet<string> | null) => void;
  pulseNode: (url: string) => void;
  onCardsChanged: () => void;
}

export class CardStage {
  private cards = new Map<string, CardState>();
  private cardZ = CARD_Z_BASE;
  private focusCard: CardState | null = null;
  private rafLoop = 0;
  private root: ShadowRoot;
  private stage: HTMLElement;
  private svg: SVGSVGElement;
  private profiles: ProfileStore;
  private aggregator: Aggregator;

  constructor(private deps: CardStageDeps) {
    this.root = deps.root;
    this.stage = deps.stage;
    this.svg = deps.svg;
    this.profiles = deps.profiles;
    this.aggregator = deps.aggregator;
  }

  activeCount(): number {
    return [...this.cards.values()].filter((c) => c.phase !== "out").length;
  }

  totalCount(): number {
    return this.cards.size;
  }

  start() {
    const loop = () => {
      this.refreshEdges();
      this.rafLoop = requestAnimationFrame(loop);
    };
    this.rafLoop = requestAnimationFrame(loop);
  }

  stop() {
    cancelAnimationFrame(this.rafLoop);
  }

  private syncMarks() {
    this.deps.markRelays(this.focusCard?.relays ?? null);
  }

  fillAuthor(pubkey: string, name?: string, picture?: string) {
    for (const card of this.cards.values()) {
      if (card.pubkey === pubkey) this.applyAuthor(card, name, picture);
    }
  }

  extraCopy(id: string, relay: string) {
    const card = this.cards.get(id);
    if (card && card.phase !== "out" && !card.relays.has(relay)) {
      card.relays.add(relay);
      this.drawEdgesFor(card, true);
      if (this.focusCard === card) this.syncMarks();
      const f = card.el.querySelector("footer span");
      if (f) f.textContent = relayCountText(card.relays.size);
    }
  }

  removeRelay(url: string) {
    for (const card of this.cards.values()) {
      if (!card.relays.delete(url)) continue;
      card.flowReady.delete(url);
      this.svg.querySelector(`[data-card="${card.id}"][data-relay="${CSS.escape(url)}"]`)?.remove();
      const f = card.el.querySelector("footer span");
      if (f) f.textContent = relayCountText(card.relays.size);
      if (this.focusCard === card) this.syncMarks();
      if (card.relays.size === 0 && card.phase !== "out") void this.exitCard(card);
    }
  }

  show(item: ShowItem, retry = 0) {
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
      const n = this.deps.nodeCenter(item.relays[0]);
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
              bodyEl.appendChild(imageBlock(part.url));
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
    this.deps.onCardsChanged();
    const prof = this.profiles.get(item.event.pubkey);
    if (prof) this.applyAuthor(card, prof.name, prof.picture);
    else
      void this.profiles.load(item.event.pubkey).then((p) => {
        if (p) this.applyAuthor(card, p.name, p.picture);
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
      this.syncMarks();
    });
    this.tickCard(card);
  }

  private applyAuthor(card: CardState, name?: string, picture?: string) {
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
          if (consume) this.deps.pulseNode(url);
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
    if (this.focusCard === card) {
      this.focusCard = null;
      this.syncMarks();
    }
    this.deps.onCardsChanged();
    this.aggregator.drain();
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
      const n = this.deps.nodeCenter(url);
      if (!n) continue;
      const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
      path.setAttribute("d", arcPath(cx, cy, n.x, n.y));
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
        const n = this.deps.nodeCenter(url);
        if (!n) return;
        p.setAttribute("d", arcPath(cx, cy, n.x, n.y));
      });
    }
  }

  private fadeEdgesFor(card: CardState) {
    this.svg.querySelectorAll(`[data-card="${card.id}"]`).forEach((p) => {
      (p as SVGPathElement).style.transition = `opacity ${FADE_MS}ms ease`;
      (p as SVGPathElement).style.opacity = "0";
    });
  }
}
