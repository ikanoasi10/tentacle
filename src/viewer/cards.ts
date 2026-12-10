import {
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
  IMAGE_WAIT_MS,
  LINES_MS,
  PACKET_MS,
  REACTION_EASING,
  REACTION_EDGE_OFFSET_RATIO,
  REACTION_MID_OFFSET,
  REACTION_MID_OPACITY_RATIO,
  REACTION_PEAK_OFFSET,
  REACTION_RISE_RATIO,
  REACTION_ROT_RANGE_DEG,
  REACTION_SCALE_END,
  REACTION_SCALE_MID,
  REACTION_SCALE_START,
  REACTION_SPIN_RANGE_DEG,
  REACTION_BUFFER_CAP,
  REACTION_CARD_CAP,
  REACTION_DUR_MIN_MS,
  REACTION_DUR_RANGE_MS,
  REACTION_PARTICLE_CAP,
  REACTION_PEAK_OPACITY,
  REACTION_SIZE_MIN_PX,
  REACTION_SIZE_RANGE_PX,
  REACTION_STAGGER_MS,
  REACTION_TRAVEL_MIN_PX,
  REACTION_TRAVEL_RANGE_PX,
  REVEAL_MS,
  SHOW_RETRY_MAX,
  SHOW_RETRY_MS,
  SINGLE_RELAY_LEAN,
  STAGE_CENTER_X,
  STAGE_CENTER_Y,
  STAGE_IN_FALLBACK_MS,
} from "../constants";
import { type Aggregator } from "../core/aggregator";
import { parseReaction, type ReactionGlyph } from "../core/reactions";
import { UNKNOWN_RELAY } from "../core/pool";
import { type ProfileStore } from "../core/stores";
import {
  contentWarning,
  hasQuoteTag,
  holdMsForLength,
  normalizeRelayUrl,
  parseImeta,
  parseMentions,
  readableLength,
  shortNpub,
  splitBodyText,
} from "../core/text";
import { t } from "../core/i18n";
import { type NostrEvent, type ShowItem } from "../types";
import {
  arcPath,
  arcPathFrom,
  arcPathTo,
  clampCardCenter,
  emojiImage,
  imageBlock,
  localCenter,
} from "./stage";
import {
  createCardElement,
  createEdgePath,
  createMentionSpan,
  createPacket,
  createQuoteBadge,
  createSplatIcon,
  ensureAvatarImage,
  relayCountText,
} from "./cards.view";

function extraImagesLabel(extra: number): string {
  return extra >= 10 ? "+9↑" : `+${extra}`;
}

function foundText(deliveredBy: ReadonlySet<string>): string {
  const n = deliveredBy.size - (deliveredBy.has(UNKNOWN_RELAY) ? 1 : 0);
  return n > 0 ? relayCountText(n) : "";
}

const FAN: Array<[number, number]> = [
  [0, 0],
  [-0.16, -0.14],
  [0.17, -0.11],
  [-0.15, 0.16],
  [0.16, 0.17],
  [0, -0.22],
];
interface ImageWait {
  pending: number;
  done: boolean;
  shownAt: number;
  finish: () => void;
}

interface CardState {
  id: string;
  el: HTMLElement;
  deliveredBy: Set<string>;
  pubkey: string;
  phase: "in" | "hold" | "out";
  deadline: number;
  remaining: number;
  hovering: boolean;
  raf: number;
  flowReady: Map<string, number>;
  nextFlowAt: number;
  authorSet: ReadonlySet<string> | null;
  declared: Set<string>;
  objectUrls: Set<string>;
  splatted: boolean;
  reactionSeen: Set<string>;
  reactionCount: number;
  reactionTimers: number[];
}
interface CardStageDeps {
  root: ShadowRoot;
  stage: HTMLElement;
  svg: SVGSVGElement;
  profiles: ProfileStore;
  aggregator: Aggregator;
  authorRelays: (pubkey: string) => ReadonlySet<string> | null;
  ownRelays: () => ReadonlySet<string>;
  nodeCenter: (url: string) => { x: number; y: number } | null;
  markDeliveredBy: (deliveredBy: ReadonlySet<string> | null) => void;
  pulseNode: (url: string) => void;
  onCardsChanged: () => void;
  resolveImage?: (url: string) => Promise<string>;
  dataSaver?: () => boolean;
}

export class CardStage {
  private cards = new Map<string, CardState>();
  private reactionBuffer = new Map<string, NostrEvent[]>();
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

  retainAuthors(authors: Set<string> | null) {
    if (authors === null) return;
    [...this.cards.values()].forEach((card) => {
      if (card.phase !== "out" && !authors.has(card.pubkey)) void this.exitCard(card);
    });
  }

  activeCount(): number {
    return [...this.cards.values()].filter((c) => c.phase !== "out").length;
  }

  totalCount(): number {
    return this.cards.size;
  }

  displayedIds(): string[] {
    return [...this.cards.values()].filter((c) => c.phase !== "out").map((c) => c.id);
  }

  scheduleReactions(id: string, evs: NostrEvent[]) {
    const card = this.cards.get(id);
    if (!card) return;
    evs.forEach((ev, i) => {
      card.reactionTimers.push(
        window.setTimeout(() => this.burstReaction(id, ev), REACTION_STAGGER_MS * (i + 1)),
      );
    });
  }

  burstReaction(id: string, ev: NostrEvent) {
    if (this.deps.dataSaver?.()) return;
    const card = this.cards.get(id);
    if (!card) {
      const held = this.reactionBuffer.get(id) ?? [];
      if (held.length >= REACTION_CARD_CAP || held.some((h) => h.id === ev.id)) return;
      held.push(ev);
      this.reactionBuffer.delete(id);
      this.reactionBuffer.set(id, held);
      if (this.reactionBuffer.size > REACTION_BUFFER_CAP) {
        const oldest = this.reactionBuffer.keys().next().value;
        if (oldest !== undefined) this.reactionBuffer.delete(oldest);
      }
      return;
    }
    if (card.phase === "out" || card.splatted) return;
    if (card.reactionSeen.has(ev.id) || card.reactionCount >= REACTION_CARD_CAP) return;
    const glyph = parseReaction(ev);
    if (!glyph) return;
    if (this.stage.querySelectorAll(".reaction-particle").length >= REACTION_PARTICLE_CAP) return;
    card.reactionSeen.add(ev.id);
    card.reactionCount++;
    if (glyph.type === "glyph") this.spawnReaction(card, glyph, null);
    else if (this.deps.resolveImage) {
      void this.deps.resolveImage(glyph.url).then((url) => {
        if (this.cards.get(id) === card && !card.splatted) this.spawnReaction(card, glyph, url);
        else URL.revokeObjectURL(url);
      });
    } else this.spawnReaction(card, glyph, glyph.url);
  }

  private spawnReaction(card: CardState, glyph: ReactionGlyph, imageUrl: string | null) {
    const sr = this.stage.getBoundingClientRect();
    const cr = card.el.getBoundingClientRect();
    if (cr.width === 0) return;
    const el = document.createElement("div");
    el.className = "reaction-particle";
    const size = REACTION_SIZE_MIN_PX + Math.random() * REACTION_SIZE_RANGE_PX;
    if (glyph.type === "glyph") {
      const span = document.createElement("span");
      span.className = "reaction-glyph";
      span.textContent = glyph.glyph;
      span.style.fontSize = `${size}px`;
      el.appendChild(span);
    } else {
      const span = document.createElement("span");
      span.className = "reaction-custom";
      span.style.width = `${size}px`;
      span.style.height = `${size}px`;
      const mask = `url("${imageUrl ?? glyph.url}")`;
      span.style.webkitMaskImage = mask;
      span.style.maskImage = mask;
      el.appendChild(span);
    }
    this.stage.appendChild(el);
    const ang = Math.random() * Math.PI * 2;
    const cx = cr.left - sr.left + cr.width / 2;
    const cy = cr.top - sr.top + cr.height / 2;
    const sx =
      cx + (Math.cos(ang) * cr.width) / 2 + Math.cos(ang) * size * REACTION_EDGE_OFFSET_RATIO;
    const sy =
      cy + (Math.sin(ang) * cr.height) / 2 + Math.sin(ang) * size * REACTION_EDGE_OFFSET_RATIO;
    const dist = REACTION_TRAVEL_MIN_PX + Math.random() * REACTION_TRAVEL_RANGE_PX;
    const ex = sx + Math.cos(ang) * dist;
    const ey = sy + Math.sin(ang) * dist - dist * REACTION_RISE_RATIO;
    const dur = REACTION_DUR_MIN_MS + Math.random() * REACTION_DUR_RANGE_MS;
    const rot = (Math.random() - 0.5) * REACTION_ROT_RANGE_DEG;
    const spin = (Math.random() - 0.5) * REACTION_SPIN_RANGE_DEG;
    const at = (t: number, scale: number) =>
      `translate(${sx + (ex - sx) * t}px, ${sy + (ey - sy) * t}px) translate(-50%,-50%) rotate(${rot + spin * t}deg) scale(${scale})`;
    const frames = [
      { transform: at(0, REACTION_SCALE_START), opacity: 0 },
      {
        transform: at(REACTION_PEAK_OFFSET, 1),
        opacity: REACTION_PEAK_OPACITY,
        offset: REACTION_PEAK_OFFSET,
      },
      {
        transform: at(REACTION_MID_OFFSET, REACTION_SCALE_MID),
        opacity: REACTION_PEAK_OPACITY * REACTION_MID_OPACITY_RATIO,
        offset: REACTION_MID_OFFSET,
      },
      { transform: at(1, REACTION_SCALE_END), opacity: 0 },
    ];
    const finish = () => {
      el.remove();
      if (imageUrl && imageUrl.startsWith("blob:")) URL.revokeObjectURL(imageUrl);
    };
    if (typeof el.animate === "function") {
      el.animate(frames, { duration: dur, easing: REACTION_EASING }).onfinish = finish;
    } else {
      window.setTimeout(finish, dur);
    }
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
    this.deps.markDeliveredBy(this.focusCard?.deliveredBy ?? null);
  }

  fillAuthor(pubkey: string, name?: string, picture?: string) {
    this.cards.forEach((card) => {
      if (card.pubkey === pubkey) this.applyAuthor(card, name, picture);
    });
  }

  extraCopy(id: string, relay: string) {
    const card = this.cards.get(id);
    if (card && card.phase !== "out" && !card.deliveredBy.has(relay)) {
      this.dropDeclared(card, relay);
      card.deliveredBy.add(relay);
      this.drawEdgesFor(card, true);
      if (this.focusCard === card) this.syncMarks();
      const f = card.el.querySelector("footer span");
      if (f) f.textContent = foundText(card.deliveredBy);
    }
  }

  splat(id: string, pubkey: string) {
    const card = this.cards.get(id);
    if (!card || card.pubkey !== pubkey || card.phase === "out" || card.splatted) return;
    card.splatted = true;
    card.reactionTimers.forEach((timer) => window.clearTimeout(timer));
    card.reactionTimers = [];
    const body = card.el.querySelector(".body") as HTMLElement | null;
    if (!body) return;
    const row = card.el.querySelector(".bodyrow");
    if (row) row.replaceWith(body);
    body.replaceChildren();
    body.classList.add("cw", "splat");
    body.append(createSplatIcon(), document.createTextNode(t().splattedByAuthor));
  }

  removeRelay(url: string) {
    this.cards.forEach((card) => {
      this.dropDeclared(card, url);
      if (!card.deliveredBy.delete(url)) return;
      card.flowReady.delete(url);
      this.svg.querySelector(`[data-card="${card.id}"][data-relay="${CSS.escape(url)}"]`)?.remove();
      const f = card.el.querySelector("footer span");
      if (f) f.textContent = foundText(card.deliveredBy);
      if (this.focusCard === card) this.syncMarks();
      if (card.deliveredBy.size === 0 && card.phase !== "out") void this.exitCard(card);
    });
  }

  show(item: ShowItem, retry = 0) {
    const layer = this.root.querySelector(".cards") as HTMLElement;
    const r = this.stage.getBoundingClientRect();
    if ((r.width === 0 || r.height === 0) && retry < SHOW_RETRY_MAX) {
      window.setTimeout(() => this.show(item, retry + 1), SHOW_RETRY_MS);
      return;
    }
    if (r.width === 0 || r.height === 0) return;
    const { cx, cy } = this.cardPosition(item, r);
    const view = createCardElement(foundText(new Set(item.deliveredBy)));
    const el = view.el;
    const imageWait: ImageWait = {
      pending: 0,
      done: false,
      shownAt: performance.now(),
      finish: () => {},
    };
    const onImageSettled = () => {
      imageWait.pending--;
      imageWait.finish();
    };
    const adopt = (u: string) => {
      const c = this.cards.get(item.event.id);
      if (!c) return false;
      c.objectUrls.add(u);
      return true;
    };
    const cw = this.buildBody(item, view.body, imageWait, onImageSettled, adopt);
    view.npub.textContent = shortNpub(item.event.pubkey);
    view.name.textContent = shortNpub(item.event.pubkey);
    view.time.textContent = new Date(item.event.created_at * 1000).toLocaleTimeString("ja-JP");
    this.positionCard(layer, el, r, cx, cy);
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
      deliveredBy: new Set(item.deliveredBy),
      pubkey: item.event.pubkey,
      phase: "in",
      deadline: performance.now() + LINES_MS + holdMs,
      remaining: LINES_MS + holdMs,
      hovering: false,
      raf: 0,
      flowReady: new Map(),
      nextFlowAt: 0,
      authorSet: this.deps.authorRelays(item.event.pubkey),
      declared: new Set(),
      objectUrls: new Set(),
      splatted: false,
      reactionSeen: new Set(),
      reactionCount: 0,
      reactionTimers: [],
    };
    this.cards.set(card.id, card);
    const held = this.reactionBuffer.get(card.id);
    if (held) {
      this.reactionBuffer.delete(card.id);
      this.scheduleReactions(card.id, held);
    }
    this.deps.onCardsChanged();
    this.armImageWait(card, imageWait);
    const prof = this.profiles.get(item.event.pubkey);
    if (prof) this.applyAuthor(card, prof.name, prof.picture);
    else
      void this.profiles.load(item.event.pubkey).then((p) => {
        if (p) this.applyAuthor(card, p.name, p.picture);
      });
    this.wireCardLifecycle(card);
  }

  private cardPosition(item: ShowItem, r: DOMRect) {
    const idx = this.cards.size % FAN.length;
    const base = {
      cx: r.width * (STAGE_CENTER_X + FAN[idx][0]),
      cy: r.height * (STAGE_CENTER_Y + FAN[idx][1]),
    };
    if (item.deliveredBy.length === 1) {
      const n = this.deps.nodeCenter(item.deliveredBy[0]);
      if (n) {
        return {
          cx: base.cx + (n.x - base.cx) * SINGLE_RELAY_LEAN,
          cy: base.cy + (n.y - base.cy) * SINGLE_RELAY_LEAN,
        };
      }
    }
    return base;
  }

  private buildBody(
    item: ShowItem,
    bodyEl: HTMLElement,
    imageWait: ImageWait,
    onImageSettled: () => void,
    adopt: (u: string) => boolean,
  ): string | null {
    const cw = contentWarning(item.event);
    if (cw !== null) {
      bodyEl.textContent = cw ? `⚠ content-warning: ${cw}` : "⚠ content-warning";
      bodyEl.classList.add("cw");
    } else {
      const segs = parseMentions(item.event.content, item.event.tags);
      const imeta = parseImeta(item.event.tags);
      const imageTotal = segs.reduce(
        (n, seg) =>
          seg.type === "text"
            ? n + splitBodyText(seg.text).filter((part) => part.type === "image").length
            : n,
        0,
      );
      const build: { sawQuote: boolean; imagesShown: number; firstImage: HTMLElement | null } = {
        sawQuote: false,
        imagesShown: 0,
        firstImage: null,
      };
      segs.forEach((seg) => {
        if (seg.type === "text") {
          splitBodyText(seg.text).forEach((part) => {
            if (part.type === "text") {
              bodyEl.appendChild(document.createTextNode(part.text));
            } else {
              if (this.deps.dataSaver?.()) return;
              build.imagesShown++;
              if (build.imagesShown > 1) return;
              imageWait.pending++;
              build.firstImage = imageBlock(
                part.url,
                this.deps.resolveImage,
                adopt,
                imageTotal > 1 ? extraImagesLabel(imageTotal - 1) : undefined,
                onImageSettled,
                imeta.get(part.url),
              );
            }
          });
        } else if (seg.type === "quote") {
          build.sawQuote = true;
          bodyEl.appendChild(createQuoteBadge(t().quote));
        } else if (seg.type === "mention") {
          const prof = this.profiles.get(seg.pubkey);
          const span = createMentionSpan(`@${prof?.name ?? shortNpub(seg.pubkey)}`);
          bodyEl.appendChild(span);
          if (!prof?.name) {
            const pk = seg.pubkey;
            void this.profiles.load(pk).then((p) => {
              if (p?.name && this.cards.has(item.event.id)) span.textContent = `@${p.name}`;
            });
          }
        } else if (this.deps.dataSaver?.()) {
          bodyEl.appendChild(document.createTextNode(`:${seg.shortcode}:`));
        } else {
          imageWait.pending++;
          bodyEl.appendChild(
            emojiImage(seg.shortcode, seg.url, this.deps.resolveImage, adopt, onImageSettled),
          );
        }
      });
      if (!build.sawQuote && hasQuoteTag(item.event.tags))
        bodyEl.appendChild(createQuoteBadge(t().quote));
      const firstImage = build.firstImage;
      if (firstImage) {
        const row = document.createElement("div");
        row.className = "bodyrow";
        bodyEl.replaceWith(row);
        row.append(bodyEl, firstImage);
      }
    }
    return cw;
  }

  private positionCard(layer: HTMLElement, el: HTMLElement, r: DOMRect, cx: number, cy: number) {
    layer.appendChild(el);
    const clamped = clampCardCenter(
      cx,
      cy,
      r.width,
      r.height,
      el.offsetWidth / 2,
      el.offsetHeight / 2,
    );
    cx = clamped.cx;
    cy = clamped.cy;
    el.style.left = `${cx}px`;
    el.style.top = `${cy}px`;
    const center = localCenter(el.getBoundingClientRect(), r);
    const dx = cx - center.x;
    const dy = cy - center.y;
    if (Math.abs(dx) > 1 || Math.abs(dy) > 1) {
      el.style.left = `${cx + dx}px`;
      el.style.top = `${cy + dy}px`;
    }
  }

  private armImageWait(card: CardState, imageWait: ImageWait) {
    if (imageWait.pending > 0) {
      const finishWait = () => {
        if (imageWait.done) return;
        imageWait.done = true;
        if (!this.cards.has(card.id) || card.phase !== "in" || card.splatted) return;
        const waited = Math.min(performance.now() - imageWait.shownAt, IMAGE_WAIT_MS);
        card.deadline += waited;
        card.remaining += waited;
      };
      imageWait.finish = () => {
        if (imageWait.pending <= 0) finishWait();
      };
      window.setTimeout(finishWait, IMAGE_WAIT_MS);
      imageWait.finish();
    }
  }

  private wireCardLifecycle(card: CardState) {
    const stageState = { staged: false };
    const stageIn = () => {
      if (stageState.staged || !this.cards.has(card.id)) return;
      stageState.staged = true;
      card.el.classList.add("in");
      window.setTimeout(() => {
        if (this.cards.has(card.id)) card.el.classList.add("reveal");
      }, REVEAL_MS);
      window.setTimeout(() => {
        if (this.cards.has(card.id)) {
          this.drawEdgesFor(card, true);
          this.drawDeclaredFor(card);
        }
      }, LINES_MS);
    };
    requestAnimationFrame(stageIn);
    window.setTimeout(stageIn, STAGE_IN_FALLBACK_MS);
    card.el.addEventListener("mouseenter", () => {
      card.hovering = true;
      card.remaining = Math.max(0, card.deadline - performance.now());
    });
    card.el.addEventListener("mouseleave", () => {
      card.hovering = false;
      card.deadline = performance.now() + card.remaining;
    });
    card.el.style.zIndex = String(++this.cardZ);
    card.el.addEventListener("pointerdown", () => {
      card.el.style.zIndex = String(++this.cardZ);
      this.focusCard = card;
      this.syncMarks();
    });
    this.tickCard(card);
  }

  private applyAuthor(card: CardState, name?: string, picture?: string) {
    if (!this.cards.has(card.id)) return;
    const nameEl = card.el.querySelector(".name") as HTMLElement;
    if (name) nameEl.textContent = name;
    if (picture && !this.deps.dataSaver?.()) {
      const av = card.el.querySelector("ui-avatar") as HTMLElement;
      const img = ensureAvatarImage(av);
      const resolve = this.deps.resolveImage;
      if (!resolve) {
        img.src = picture;
        return;
      }
      resolve(picture)
        .then((src) => {
          if (!this.cards.has(card.id)) {
            if (src.startsWith("blob:")) URL.revokeObjectURL(src);
            return;
          }
          if (src.startsWith("blob:")) card.objectUrls.add(src);
          img.src = src;
        })
        .catch(() => {});
    }
  }

  private tickCard(card: CardState) {
    const step = () => {
      if (!this.cards.has(card.id)) return;
      if (card.phase !== "out") {
        const now = performance.now();
        if (now >= card.nextFlowAt) {
          const due = [...card.deliveredBy].filter(
            (u) => (card.flowReady.get(u) ?? Infinity) <= now,
          );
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
    const flights = [...card.deliveredBy].map((url, i) =>
      this.flyPacket(card, url, i * EXIT_STAGGER_MS),
    );
    const exitState = { i: card.deliveredBy.size, retractWait: 0 };
    this.svg.querySelectorAll(`[data-card="${card.id}"].dotted`).forEach((p) => {
      (p as SVGPathElement).dataset.retract = String(
        performance.now() + exitState.i * EXIT_STAGGER_MS,
      );
      exitState.retractWait = exitState.i * EXIT_STAGGER_MS + PACKET_MS;
      exitState.i++;
    });
    if (exitState.retractWait > 0) flights.push(sleep(exitState.retractWait));
    card.el.classList.add("gone");
    this.aggregator.drain();
    await Promise.all(flights);
    if (!this.cards.has(card.id)) return;
    this.fadeEdgesFor(card);
    await sleep(EXIT_EDGES_MS);
    this.removeCard(card);
  }

  authorListUpdated(pubkey: string) {
    this.cards.forEach((card) => {
      if (card.pubkey !== pubkey || card.phase === "out") return;
      card.authorSet = this.deps.authorRelays(pubkey);
      this.drawDeclaredFor(card);
    });
  }

  ownRelaysChanged() {
    this.cards.forEach((card) => {
      if (card.phase === "out") return;
      const own = new Set([...this.deps.ownRelays()].map((u) => normalizeRelayUrl(u) ?? u));
      [...card.declared].forEach((url) => {
        if (own.has(normalizeRelayUrl(url) ?? url)) return;
        card.declared.delete(url);
        this.svg
          .querySelector(`[data-card="${card.id}"][data-relay="${CSS.escape(url)}"]`)
          ?.remove();
      });
      this.drawDeclaredFor(card);
    });
  }

  private drawDeclaredFor(card: CardState) {
    if (!card.authorSet || card.phase === "out") return;
    const sr = this.stage.getBoundingClientRect();
    const cr = card.el.getBoundingClientRect();
    if (cr.width === 0) return;
    const { x: cx, y: cy } = localCenter(cr, sr);
    const own = new Set([...this.deps.ownRelays()].map((u) => normalizeRelayUrl(u) ?? u));
    const observed = new Set([...card.deliveredBy].map((u) => normalizeRelayUrl(u) ?? u));
    card.authorSet.forEach((url) => {
      const key = normalizeRelayUrl(url) ?? url;
      if (!own.has(key) || observed.has(key) || card.declared.has(url)) return;
      const n = this.deps.nodeCenter(url);
      if (!n) return;
      const path = createEdgePath(arcPath(cx, cy, n.x, n.y), card.id, url, false, true);
      path.dataset.born = String(performance.now());
      this.svg.appendChild(path);
      card.declared.add(url);
    });
  }

  private dropDeclared(card: CardState, relay: string) {
    const key = normalizeRelayUrl(relay) ?? relay;
    [...card.declared].forEach((url) => {
      if ((normalizeRelayUrl(url) ?? url) !== key) return;
      card.declared.delete(url);
      this.svg.querySelector(`[data-card="${card.id}"][data-relay="${CSS.escape(url)}"]`)?.remove();
    });
  }

  private weakFor(card: CardState, url: string): boolean {
    if (!card.authorSet) return false;
    return !card.authorSet.has(normalizeRelayUrl(url) ?? url);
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
      const packet = createPacket(this.weakFor(card, url));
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
    card.reactionTimers.forEach((timer) => window.clearTimeout(timer));
    card.reactionTimers = [];
    card.objectUrls.forEach((u) => URL.revokeObjectURL(u));
    card.objectUrls.clear();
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
    const { x: cx, y: cy } = localCenter(cr, sr);
    card.deliveredBy.forEach((url) => {
      const existing = this.svg.querySelector(
        `[data-card="${card.id}"][data-relay="${CSS.escape(url)}"]`,
      );
      if (existing) return;
      const n = this.deps.nodeCenter(url);
      if (!n) return;
      const path = createEdgePath(arcPath(cx, cy, n.x, n.y), card.id, url, this.weakFor(card, url));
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
    });
  }

  private refreshEdges() {
    this.cards.forEach((card) => {
      const sr = this.stage.getBoundingClientRect();
      const cr = card.el.getBoundingClientRect();
      if (cr.width === 0) return;
      const ang = Math.random() * Math.PI * 2;
      const cx = cr.left - sr.left + cr.width / 2;
      const cy = cr.top - sr.top + cr.height / 2;
      this.svg.querySelectorAll(`[data-card="${card.id}"]`).forEach((p) => {
        const el = p as SVGPathElement;
        const url = el.dataset.relay as string;
        const n = this.deps.nodeCenter(url);
        if (!n) return;
        const retract = el.dataset.retract;
        if (retract !== undefined) {
          const t = Math.min(1, Math.max(0, (performance.now() - Number(retract)) / PACKET_MS));
          el.setAttribute("d", arcPathFrom(cx, cy, n.x, n.y, t));
          return;
        }
        const born = el.dataset.born;
        if (born !== undefined) {
          const age = performance.now() - Number(born);
          if (age < EDGE_DRAW_MS) {
            const k = age / EDGE_DRAW_MS;
            const eased = 1 - (1 - k) * (1 - k) * (1 - k);
            el.setAttribute("d", arcPathTo(cx, cy, n.x, n.y, eased));
            return;
          }
          delete el.dataset.born;
        }
        el.setAttribute("d", arcPath(cx, cy, n.x, n.y));
      });
    });
  }

  private fadeEdgesFor(card: CardState) {
    this.svg.querySelectorAll(`[data-card="${card.id}"]`).forEach((p) => {
      (p as SVGPathElement).style.transition = `opacity ${FADE_MS}ms ease`;
      (p as SVGPathElement).style.opacity = "0";
    });
  }
}
