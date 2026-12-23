import { pubkeyColor } from "../../core/pubkey-color";
import {
  CARD_Z_BASE,
  EDGE_DRAW_MS,
  EDGE_FRAME_MS,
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
  REACTION_CARD_CAP,
  REACTION_PARTICLE_CAP,
  REACTION_SILHOUETTE_CACHE_CAP,
  REACTION_STAGGER_MS,
  REVEAL_MS,
  TAP_EXTEND_MS,
  SHOW_RETRY_MS,
  SINGLE_RELAY_LEAN,
  STAGE_CENTER_X,
  STAGE_CENTER_Y,
  STAGE_IN_FALLBACK_MS,
} from "../../constants";
import { type Aggregator } from "../../core/aggregator";
import { cardClickDetail, cardNevent } from "../../core/card-click";
import {
  extendDeadline,
  holdReaction,
  parseReaction,
  reactionFlight,
  type ReactionGlyph,
} from "../../core/reactions";
import { UNKNOWN_RELAY } from "../../core/pool";
import { type ProfileStore } from "../../core/stores";
import {
  contentWarning,
  hasQuoteTag,
  holdMsForLength,
  isImetaImage,
  mediaUrlKey,
  normalizeRelayUrl,
  parseImeta,
  parseMentions,
  readableLength,
  shortNpub,
  shortenUrlsForDisplay,
  splitBodyText,
  type Imeta,
} from "../../core/text";
import { t } from "../../core/i18n";
import { cancelTimeout, scheduleTimeout } from "../../core/schedule";
import { type CardClickDetail, type EventBody, type ShowItem } from "../../types";
import { emojiImage, imageBlock } from "../image-block";
import {
  arcPath,
  arcPathFrom,
  arcPathTo,
  clampCardCenter,
  localCenter,
  showAttempt,
} from "../stage";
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

function footerSpan(card: Card): Element | null {
  return card.el.querySelector("footer span");
}

function isExiting(card: CardState): boolean {
  return card.phase === "out";
}

interface CardState {
  id: string;
  event: EventBody;
  el: HTMLElement;
  deliveredBy: Set<string>;
  pubkey: string;
  phase: "in" | "out";
  shownAt: number;
  clock: { kind: "running"; deadline: number } | { kind: "paused"; remaining: number };
  raf: number;
  flowReady: Map<string, number>;
  nextFlowAt: number;
  authorSet: ReadonlySet<string> | null;
  declared: Set<string>;
  objectUrls: Set<string>;
  splatted: boolean;
  reactionSeen: Set<string>;
  reactionTimers: number[];
  timers: Set<number>;
  tapExtended: boolean;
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
  onCardClick?: (detail: CardClickDetail) => void;
  resolveImage?: (url: string) => Promise<string>;
  dataSaver?: () => boolean;
}

export class CardStage {
  private cards = new Map<string, CardState>();
  private edges = new Map<string, { el: SVGPathElement; born?: number; retract?: number }>();
  private reactionBuffer = new Map<string, EventBody[]>();
  private silhouetteCache = new Map<string, string>();
  private cardZ = CARD_Z_BASE;
  private focusCard: CardState | null = null;
  private rafLoop = 0;
  private generation = 0;
  private notifyDepth = 0;
  private notifyPending = false;
  private stageTimers = new Set<number>();
  private particles = new Set<HTMLElement>();
  private root: ShadowRoot;
  private stage: HTMLElement;
  private svg: SVGSVGElement;
  private profiles: ProfileStore;
  private aggregator: Aggregator;

  private edgeKey(cardId: string, url: string): string {
    return `${cardId}\n${url}`;
  }

  private edgeEl(cardId: string, url: string): SVGPathElement | null {
    return this.edges.get(this.edgeKey(cardId, url))?.el ?? null;
  }

  private edgeEls(cardId: string): SVGPathElement[] {
    return [...this.edges.entries()]
      .filter(([key]) => key.startsWith(`${cardId}\n`))
      .map(([, rec]) => rec.el);
  }

  private addEdge(cardId: string, url: string, path: SVGPathElement) {
    this.edgeEl(cardId, url)?.remove();
    this.edges.set(this.edgeKey(cardId, url), { el: path });
    this.svg.appendChild(path);
  }

  private ownTimer(card: CardState, fn: () => void, ms: number) {
    const timer = scheduleTimeout(() => {
      card.timers.delete(timer);
      fn();
    }, ms);
    card.timers.add(timer);
  }

  private clearCardTimers(card: CardState) {
    cancelTimeout(card.raf);
    card.reactionTimers.forEach((timer) => cancelTimeout(timer));
    card.reactionTimers = [];
    card.timers.forEach((timer) => cancelTimeout(timer));
    card.timers.clear();
  }

  private disposeCard(card: CardState) {
    this.clearCardTimers(card);
    card.objectUrls.forEach((u) => URL.revokeObjectURL(u));
    card.objectUrls.clear();
  }

  private removeEdge(cardId: string, url: string) {
    this.edgeEl(cardId, url)?.remove();
    this.edges.delete(this.edgeKey(cardId, url));
  }

  constructor(private deps: CardStageDeps) {
    this.root = deps.root;
    this.stage = deps.stage;
    this.svg = deps.svg;
    this.profiles = deps.profiles;
    this.aggregator = deps.aggregator;
  }

  private notifyCardsChanged() {
    if (this.notifyDepth > 0) {
      this.notifyPending = true;
      return;
    }
    this.deps.onCardsChanged();
  }

  private batchCardsChanged(fn: () => void): boolean {
    this.notifyDepth++;
    try {
      fn();
    } finally {
      this.notifyDepth--;
    }
    if (this.notifyDepth === 0 && this.notifyPending) {
      this.notifyPending = false;
      this.deps.onCardsChanged();
      return true;
    }
    return false;
  }

  retainAuthors(authors: Set<string> | null) {
    if (authors === null) return;
    this.batchCardsChanged(() => {
      [...this.cards.values()].forEach((card) => {
        if (!isExiting(card) && !authors.has(card.pubkey)) void this.exitCard(card);
      });
    });
  }

  activeCount(): number {
    return [...this.cards.values()].filter((c) => !isExiting(c)).length;
  }

  totalCount(): number {
    return this.cards.size;
  }

  displayedIds(): string[] {
    return [...this.cards.values()].map((c) => c.id);
  }

  displayedNevents(): string[] {
    return [...this.cards.values()]
      .filter((card) => !card.splatted && !isExiting(card))
      .map((card) => cardNevent(card.event, card.deliveredBy))
      .filter((nevent): nevent is string => nevent !== null);
  }

  scheduleReactions(id: string, evs: EventBody[]) {
    const card = this.cards.get(id);
    if (!card) return;
    evs.forEach((ev, i) => {
      card.reactionTimers.push(
        scheduleTimeout(() => this.burstReaction(id, ev), REACTION_STAGGER_MS * (i + 1)),
      );
    });
  }

  burstReaction(id: string, ev: EventBody) {
    if (this.deps.dataSaver?.()) return;
    const card = this.cards.get(id);
    if (!card) {
      this.reactionBuffer = holdReaction(this.reactionBuffer, id, ev);
      return;
    }
    if (card.splatted) return;
    if (card.reactionSeen.has(ev.id) || card.reactionSeen.size >= REACTION_CARD_CAP) return;
    const glyph = parseReaction(ev);
    if (!glyph) return;
    if (this.particles.size >= REACTION_PARTICLE_CAP) return;
    card.reactionSeen.add(ev.id);
    if (!isExiting(card)) {
      const now = performance.now();
      const extended = extendDeadline(
        card.clock.kind === "paused" ? now + card.clock.remaining : card.clock.deadline,
        card.shownAt,
        now,
      );
      card.clock =
        card.clock.kind === "paused"
          ? { kind: "paused", remaining: Math.max(0, extended - now) }
          : { kind: "running", deadline: extended };
      this.tickCard(card);
    }
    if (glyph.type === "glyph") this.spawnReaction(card, glyph, null);
    else {
      const load = this.deps.resolveImage
        ? this.deps.resolveImage(glyph.url)
        : Promise.resolve(glyph.url);
      void load
        .then(async (url) => {
          const image = await this.customSilhouette(url);
          if (url.startsWith("blob:")) URL.revokeObjectURL(url);
          if (image && this.cards.get(id) === card && !card.splatted) {
            this.spawnReaction(card, glyph, image);
          }
        })
        .catch(() => {});
    }
  }

  private silhouetteFor(glyph: string): string | null {
    const color = getComputedStyle(this.stage).getPropertyValue("--t-muted").trim();
    const key = `${color} ${glyph}`;
    const cached = this.silhouetteCache.get(key);
    if (cached) return cached;
    const canvas = document.createElement("canvas");
    canvas.width = 72;
    canvas.height = 72;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    ctx.font = "56px sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(glyph, 36, 38);
    ctx.globalCompositeOperation = "source-in";
    ctx.fillStyle = color;
    ctx.fillRect(0, 0, 72, 72);
    const image = canvas.toDataURL();
    this.silhouetteCache.set(key, image);
    if (this.silhouetteCache.size > REACTION_SILHOUETTE_CACHE_CAP) {
      const oldest = this.silhouetteCache.keys().next().value;
      if (oldest !== undefined) this.silhouetteCache.delete(oldest);
    }
    return image;
  }

  private customSilhouette(url: string): Promise<HTMLCanvasElement | null> {
    return new Promise((resolve) => {
      const img = new Image();
      img.onload = () => {
        const canvas = document.createElement("canvas");
        canvas.width = 72;
        canvas.height = 72;
        const ctx = canvas.getContext("2d");
        if (!ctx) {
          resolve(null);
          return;
        }
        const iw = img.naturalWidth || 72;
        const ih = img.naturalHeight || 72;
        const scale = Math.min(72 / iw, 72 / ih);
        ctx.drawImage(img, (72 - iw * scale) / 2, (72 - ih * scale) / 2, iw * scale, ih * scale);
        ctx.globalCompositeOperation = "source-in";
        ctx.fillStyle = getComputedStyle(this.stage).getPropertyValue("--t-muted").trim();
        ctx.fillRect(0, 0, 72, 72);
        resolve(canvas);
      };
      img.onerror = () => resolve(null);
      img.src = url;
    });
  }

  private spawnReaction(card: CardState, glyph: ReactionGlyph, image: HTMLCanvasElement | null) {
    const sr = this.stage.getBoundingClientRect();
    const cr = card.el.getBoundingClientRect();
    if (cr.width === 0) return;
    const flight = reactionFlight(cr, sr, [
      Math.random(),
      Math.random(),
      Math.random(),
      Math.random(),
      Math.random(),
      Math.random(),
    ]);
    const el = document.createElement("div");
    el.className = "reaction-particle";
    if (glyph.type === "glyph") {
      const span = document.createElement("span");
      span.className = "reaction-glyph";
      const image = this.silhouetteFor(glyph.glyph);
      if (image) {
        span.style.width = `${flight.size}px`;
        span.style.height = `${flight.size}px`;
        span.style.backgroundImage = `url("${image}")`;
      } else {
        span.textContent = glyph.glyph;
        span.style.fontSize = `${flight.size}px`;
      }
      el.appendChild(span);
    } else if (image) {
      image.className = "reaction-custom";
      image.style.width = `${flight.size}px`;
      image.style.height = `${flight.size}px`;
      el.appendChild(image);
    }
    this.stage.appendChild(el);
    this.particles.add(el);
    const finish = () => {
      this.particles.delete(el);
      el.remove();
    };
    if (typeof el.animate === "function") {
      el.animate(flight.frames, { duration: flight.dur, easing: REACTION_EASING }).onfinish =
        finish;
    } else {
      scheduleTimeout(finish, flight.dur);
    }
  }

  start() {
    this.cards.forEach((card) => {
      if (isExiting(card)) {
        void this.exitCard(card);
        return;
      }
      if (!card.el.classList.contains("reveal")) {
        card.el.classList.add("in", "reveal");
        this.drawEdgesFor(card, true);
        this.drawDeclaredFor(card);
      }
      this.tickCard(card);
    });
    this.pokeEdges();
  }

  private edgesDirty = false;
  private lastEdgeFrame = 0;

  pokeEdges(force = false) {
    if (force) this.edgesDirty = true;
    if (this.rafLoop) return;
    const loop = () => {
      const now = Date.now();
      this.rafLoop = 0;
      if (!this.edgesDirty && now - this.lastEdgeFrame < EDGE_FRAME_MS) {
        this.rafLoop = requestAnimationFrame(loop);
        return;
      }
      this.lastEdgeFrame = now;
      const forceNow = this.edgesDirty;
      this.edgesDirty = false;
      if (this.refreshEdges(forceNow)) this.rafLoop = requestAnimationFrame(loop);
    };
    this.rafLoop = requestAnimationFrame(loop);
  }

  stop() {
    this.generation++;
    this.stageTimers.forEach((timer) => cancelTimeout(timer));
    this.stageTimers.clear();
    cancelAnimationFrame(this.rafLoop);
    this.rafLoop = 0;
    this.cards.forEach((card) => this.clearCardTimers(card));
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
    if (card && !isExiting(card) && !card.deliveredBy.has(relay)) {
      this.refreshAuthorSet(card);
      this.dropDeclared(card, relay);
      card.deliveredBy.add(relay);
      this.drawEdgesFor(card, true);
      this.drawDeclaredFor(card);
      if (this.focusCard === card) this.syncMarks();
      const f = footerSpan(card);
      if (f) f.textContent = foundText(card.deliveredBy);
      if (!card.splatted) this.notifyCardsChanged();
    }
  }

  splat(id: string, pubkey: string) {
    const card = this.cards.get(id);
    if (!card || card.pubkey !== pubkey || isExiting(card) || card.splatted) return;
    card.splatted = true;
    card.reactionTimers.forEach((timer) => cancelTimeout(timer));
    card.reactionTimers = [];
    const body = card.el.querySelector(".body") as HTMLElement | null;
    if (!body) {
      this.notifyCardsChanged();
      return;
    }
    const row = card.el.querySelector(".bodyrow");
    if (row) row.replaceWith(body);
    body.replaceChildren();
    body.classList.add("cw", "splat");
    body.append(createSplatIcon(), document.createTextNode(t().splattedByAuthor));
    this.notifyCardsChanged();
  }

  removeRelay(url: string) {
    const changed = [...this.cards.values()].some(
      (card) => !card.splatted && !isExiting(card) && card.deliveredBy.has(url),
    );
    const notified = this.batchCardsChanged(() => this.removeRelayFromCards(url));
    if (changed && !notified) this.notifyCardsChanged();
  }

  private removeRelayFromCards(url: string) {
    this.cards.forEach((card) => {
      this.dropDeclared(card, url);
      if (!card.deliveredBy.delete(url)) return;
      card.flowReady.delete(url);
      this.removeEdge(card.id, url);
      const f = footerSpan(card);
      if (f) f.textContent = foundText(card.deliveredBy);
      if (this.focusCard === card) this.syncMarks();
      if (card.deliveredBy.size === 0 && !isExiting(card)) void this.exitCard(card);
    });
  }

  show(item: ShowItem, onShown?: (shown: boolean) => void, retry = 0) {
    const layer = this.root.querySelector(".cards") as HTMLElement;
    const r = this.stage.getBoundingClientRect();
    const attempt = showAttempt(r.width, r.height, retry);
    if (attempt === "retry") {
      const timer = scheduleTimeout(() => {
        this.stageTimers.delete(timer);
        this.show(item, onShown, retry + 1);
      }, SHOW_RETRY_MS);
      this.stageTimers.add(timer);
      return;
    }
    if (attempt === "give-up") {
      onShown?.(false);
      return;
    }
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
    const cwDisplay = this.buildBody(item, view.body, imageWait, onImageSettled, adopt);
    view.npub.textContent = shortNpub(item.event.pubkey);
    view.npubKey.style.color = pubkeyColor(item.event.pubkey);
    view.name.textContent = shortNpub(item.event.pubkey);
    view.time.textContent = new Date(item.event.created_at * 1000).toLocaleTimeString("ja-JP");
    this.positionCard(layer, el, r, cx, cy);
    const readLen =
      cwDisplay !== null
        ? [...cwDisplay].length
        : readableLength(
            item.event.content,
            item.event.tags,
            (pk) => this.profiles.get(pk)?.name ?? null,
          );
    const holdMs = holdMsForLength(readLen);
    const card: CardState = {
      id: item.event.id,
      event: item.event,
      el,
      deliveredBy: new Set(item.deliveredBy),
      pubkey: item.event.pubkey,
      phase: "in",
      shownAt: performance.now(),
      clock: { kind: "running", deadline: performance.now() + LINES_MS + holdMs },
      raf: 0,
      flowReady: new Map(),
      nextFlowAt: 0,
      authorSet: this.deps.authorRelays(item.event.pubkey),
      declared: new Set(),
      objectUrls: new Set(),
      splatted: false,
      reactionSeen: new Set(),
      reactionTimers: [],
      timers: new Set(),
      tapExtended: false,
    };
    this.cards.set(card.id, card);
    const held = this.reactionBuffer.get(card.id);
    if (held) {
      this.reactionBuffer.delete(card.id);
      this.scheduleReactions(card.id, held);
    }
    this.notifyCardsChanged();
    this.armImageWait(card, imageWait);
    const prof = this.profiles.get(item.event.pubkey);
    if (prof) this.applyAuthor(card, prof.name, prof.picture);
    else
      void this.profiles.load(item.event.pubkey).then((p) => {
        if (p) this.applyAuthor(card, p.name, p.picture);
      });
    this.wireCardLifecycle(card);
    onShown?.(true);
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
    const cwDisplay =
      cw === null
        ? null
        : cw
          ? `⚠ content-warning: ${shortenUrlsForDisplay(cw)}`
          : "⚠ content-warning";
    if (cwDisplay !== null) {
      bodyEl.textContent = cwDisplay;
      bodyEl.classList.add("cw");
    } else {
      const segs = parseMentions(item.event.content, item.event.tags);
      const imeta = parseImeta(item.event.tags);
      const segParts = segs.map((seg) =>
        seg.type === "text" ? splitBodyText(seg.text, imeta) : [],
      );
      const bodyImageKeys = new Set(
        segParts.flatMap((parts) =>
          parts.flatMap((part) => (part.type === "image" ? [mediaUrlKey(part.url)] : [])),
        ),
      );
      const emojiKeys = new Set(
        segs.flatMap((seg) => (seg.type === "emoji" ? [mediaUrlKey(seg.url)] : [])),
      );
      const extraImages = [...imeta].filter(
        ([url, meta]) => isImetaImage(url, meta) && !bodyImageKeys.has(url) && !emojiKeys.has(url),
      );
      const imageTotal = bodyImageKeys.size + extraImages.length;
      const createFirstImage = (url: string, meta: Imeta | undefined) => {
        imageWait.pending++;
        return imageBlock(
          url,
          this.deps.resolveImage,
          adopt,
          imageTotal > 1 ? extraImagesLabel(imageTotal - 1) : undefined,
          onImageSettled,
          meta,
        );
      };
      const build: { sawQuote: boolean; imagesShown: number; firstImage: HTMLElement | null } = {
        sawQuote: false,
        imagesShown: 0,
        firstImage: null,
      };
      segs.forEach((seg, index) => {
        if (seg.type === "text") {
          segParts[index].forEach((part) => {
            if (part.type === "text") {
              bodyEl.appendChild(document.createTextNode(part.text));
            } else {
              if (this.deps.dataSaver?.()) return;
              build.imagesShown++;
              if (build.imagesShown > 1) return;
              build.firstImage = createFirstImage(part.url, imeta.get(mediaUrlKey(part.url)));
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
      if (!build.firstImage && extraImages.length && !this.deps.dataSaver?.()) {
        const [url, meta] = extraImages[0];
        build.firstImage = createFirstImage(url, meta);
      }
      const firstImage = build.firstImage;
      if (firstImage) {
        const row = document.createElement("div");
        row.className = "bodyrow";
        bodyEl.replaceWith(row);
        row.append(bodyEl, firstImage);
      }
    }
    return cwDisplay;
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
        card.clock =
          card.clock.kind === "paused"
            ? { kind: "paused", remaining: card.clock.remaining + waited }
            : { kind: "running", deadline: card.clock.deadline + waited };
      };
      imageWait.finish = () => {
        if (imageWait.pending <= 0) finishWait();
      };
      this.ownTimer(card, finishWait, IMAGE_WAIT_MS);
      imageWait.finish();
    }
  }

  private wireCardLifecycle(card: CardState) {
    const stageState = { staged: false };
    const stageIn = () => {
      if (stageState.staged || !this.cards.has(card.id)) return;
      stageState.staged = true;
      card.el.classList.add("in");
      this.ownTimer(card, () => card.el.classList.add("reveal"), REVEAL_MS);
      this.ownTimer(
        card,
        () => {
          this.drawEdgesFor(card, true);
          this.drawDeclaredFor(card);
        },
        LINES_MS,
      );
    };
    requestAnimationFrame(stageIn);
    this.ownTimer(card, stageIn, STAGE_IN_FALLBACK_MS);
    card.el.addEventListener("pointerenter", (e) => {
      if (e.pointerType !== "mouse") return;
      if (card.clock.kind === "running")
        card.clock = {
          kind: "paused",
          remaining: Math.max(0, card.clock.deadline - performance.now()),
        };
      this.tickCard(card);
    });
    card.el.addEventListener("pointerleave", (e) => {
      if (e.pointerType !== "mouse" || card.clock.kind !== "paused") return;
      card.clock = { kind: "running", deadline: performance.now() + card.clock.remaining };
      this.tickCard(card);
    });
    card.el.style.zIndex = String(++this.cardZ);
    card.el.addEventListener("pointerdown", (e) => {
      card.el.style.zIndex = String(++this.cardZ);
      this.focusCard = card;
      this.syncMarks();
      if (!card.tapExtended && !isExiting(card)) {
        card.tapExtended = true;
        card.clock =
          card.clock.kind === "paused"
            ? { kind: "paused", remaining: card.clock.remaining + TAP_EXTEND_MS }
            : { kind: "running", deadline: card.clock.deadline + TAP_EXTEND_MS };
        card.el.classList.add("extended");
        this.ownTimer(card, () => card.el.classList.remove("extended"), 600);
        this.tickCard(card);
      }
      if (e.button === 0 && !card.splatted && !isExiting(card)) {
        const detail = cardClickDetail(card.event, card.deliveredBy);
        if (detail) this.deps.onCardClick?.(detail);
      }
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
    cancelTimeout(card.raf);
    if (!this.cards.has(card.id) || isExiting(card)) return;
    const now = performance.now();
    if (now >= card.nextFlowAt) {
      const due = [...card.deliveredBy].filter((u) => (card.flowReady.get(u) ?? Infinity) <= now);
      if (due.length) {
        card.nextFlowAt = now + FLOW_INTERVAL_MS;
        due.forEach(
          (u, i) => void this.flyPacket(card, u, i * FLOW_STAGGER_MS, false, FLOW_PACKET_MS),
        );
      }
    }
    if (card.clock.kind === "running" && performance.now() >= card.clock.deadline) {
      void this.exitCard(card);
      return;
    }
    const flowWaits = [...card.flowReady.values(), card.nextFlowAt].filter((t) => t > now);
    const nextFlow = flowWaits.length ? Math.min(...flowWaits) : Infinity;
    const wake = Math.min(nextFlow, card.clock.kind === "paused" ? Infinity : card.clock.deadline);
    if (Number.isFinite(wake)) {
      card.raf = scheduleTimeout(() => this.tickCard(card), Math.max(0, wake - performance.now()));
    }
  }

  private async exitCard(card: CardState) {
    const generation = this.generation;
    const wasDisplayed = !card.splatted && !isExiting(card);
    card.phase = "out";
    if (wasDisplayed) this.notifyCardsChanged();
    const sleep = (ms: number) => new Promise<void>((r) => scheduleTimeout(() => r(), ms));
    card.el.classList.add("leaving");
    await sleep(EXIT_FADE_MS);
    if (!this.cards.has(card.id) || generation !== this.generation) return;
    card.el.classList.add("shrink");
    await sleep(EXIT_SHRINK_MS);
    if (!this.cards.has(card.id) || generation !== this.generation) return;
    const flights = [...card.deliveredBy].map((url, i) =>
      this.flyPacket(card, url, i * EXIT_STAGGER_MS),
    );
    const exitState = { i: card.deliveredBy.size, retractWait: 0 };
    this.edgeEls(card.id)
      .filter((p) => p.classList.contains("dotted"))
      .forEach((p) => {
        const rec = this.edges.get(this.edgeKey(card.id, p.dataset.relay as string));
        if (rec) rec.retract = performance.now() + exitState.i * EXIT_STAGGER_MS;
        exitState.retractWait = exitState.i * EXIT_STAGGER_MS + PACKET_MS;
        exitState.i++;
      });
    if (exitState.retractWait > 0) flights.push(sleep(exitState.retractWait));
    card.el.classList.add("gone");
    this.pokeEdges();
    this.aggregator.drain();
    await Promise.all(flights);
    if (!this.cards.has(card.id) || generation !== this.generation) return;
    this.fadeEdgesFor(card);
    await sleep(EXIT_EDGES_MS);
    if (generation === this.generation) this.removeCard(card);
  }

  authorListUpdated(pubkey: string) {
    this.cards.forEach((card) => {
      if (card.pubkey !== pubkey || isExiting(card)) return;
      this.refreshAuthorSet(card);
      this.drawDeclaredFor(card);
    });
  }

  private refreshAuthorSet(card: CardState) {
    card.authorSet = this.deps.authorRelays(card.pubkey);
    [...card.declared].forEach((url) => {
      const key = normalizeRelayUrl(url) ?? url;
      const declared = [...(card.authorSet ?? [])].some((u) => (normalizeRelayUrl(u) ?? u) === key);
      if (declared) return;
      card.declared.delete(url);
      this.removeEdge(card.id, url);
    });
    card.deliveredBy.forEach((url) => {
      this.edgeEl(card.id, url)?.classList.toggle("weak", this.weakFor(card, url));
    });
  }

  ownRelaysChanged() {
    this.cards.forEach((card) => {
      if (isExiting(card)) return;
      this.refreshAuthorSet(card);
      const own = new Set([...this.deps.ownRelays()].map((u) => normalizeRelayUrl(u) ?? u));
      [...card.declared].forEach((url) => {
        if (own.has(normalizeRelayUrl(url) ?? url)) return;
        card.declared.delete(url);
        this.removeEdge(card.id, url);
      });
      this.drawEdgesFor(card, true);
      this.drawDeclaredFor(card);
    });
  }

  private drawDeclaredFor(card: CardState) {
    if (!card.authorSet || isExiting(card)) return;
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
      this.addEdge(card.id, url, path);
      const rec = this.edges.get(this.edgeKey(card.id, url));
      if (rec) rec.born = performance.now();
      card.declared.add(url);
      this.pokeEdges();
    });
  }

  private dropDeclared(card: CardState, relay: string) {
    const key = normalizeRelayUrl(relay) ?? relay;
    [...card.declared].forEach((url) => {
      if ((normalizeRelayUrl(url) ?? url) !== key) return;
      card.declared.delete(url);
      this.removeEdge(card.id, url);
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
      const path = this.edgeEl(card.id, url);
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
          packet.style.transform = `translate(${pt.x}px, ${pt.y}px) translate(-50%,-50%)`;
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
    this.disposeCard(card);
    card.el.remove();
    this.edgeEls(card.id).forEach((p) => p.remove());
    [...this.edges.keys()]
      .filter((key) => key.startsWith(`${card.id}\n`))
      .forEach((key) => this.edges.delete(key));
    this.cards.delete(card.id);
    if (this.focusCard === card) {
      this.focusCard = null;
      this.syncMarks();
    }
    this.notifyCardsChanged();
    this.aggregator.drain();
  }

  private drawEdgesFor(card: CardState, animate: boolean) {
    const sr = this.stage.getBoundingClientRect();
    const cr = card.el.getBoundingClientRect();
    if (cr.width === 0) return;
    const { x: cx, y: cy } = localCenter(cr, sr);
    card.deliveredBy.forEach((url) => {
      const existing = this.edgeEl(card.id, url);
      if (existing) return;
      const n = this.deps.nodeCenter(url);
      if (!n) return;
      const path = createEdgePath(arcPath(cx, cy, n.x, n.y), card.id, url, this.weakFor(card, url));
      this.addEdge(card.id, url, path);
      card.flowReady.set(url, performance.now() + (animate ? EDGE_DRAW_MS + EDGE_SETTLE_MS : 0));
      if (animate) {
        path.setAttribute("pathLength", "1");
        path.style.strokeDasharray = "1";
        path.style.strokeDashoffset = "1";
        void path.getBBox();
        path.style.transition = `stroke-dashoffset ${EDGE_DRAW_MS}ms ease-out`;
        path.style.strokeDashoffset = "0";
        this.ownTimer(
          card,
          () => {
            path.style.strokeDasharray = "";
            path.style.strokeDashoffset = "";
            path.style.transition = "";
            path.removeAttribute("pathLength");
          },
          EDGE_DRAW_MS + EDGE_SETTLE_MS,
        );
      }
    });
  }

  private refreshEdges(force: boolean): boolean {
    const state = { animating: false };
    const sr = this.stage.getBoundingClientRect();
    this.cards.forEach((card) => {
      const cr = card.el.getBoundingClientRect();
      if (cr.width === 0) return;
      const cx = cr.left - sr.left + cr.width / 2;
      const cy = cr.top - sr.top + cr.height / 2;
      this.edgeEls(card.id).forEach((p) => {
        const el = p as SVGPathElement;
        const url = el.dataset.relay as string;
        const n = this.deps.nodeCenter(url);
        if (!n) return;
        const rec = this.edges.get(this.edgeKey(card.id, url));
        const retract = rec?.retract;
        if (retract !== undefined) {
          const t = Math.min(1, Math.max(0, (performance.now() - retract) / PACKET_MS));
          if (t < 1) state.animating = true;
          el.setAttribute("d", arcPathFrom(cx, cy, n.x, n.y, t));
          return;
        }
        const born = rec?.born;
        if (born !== undefined) {
          const age = performance.now() - born;
          if (age < EDGE_DRAW_MS) {
            state.animating = true;
            const k = age / EDGE_DRAW_MS;
            const eased = 1 - (1 - k) * (1 - k) * (1 - k);
            el.setAttribute("d", arcPathTo(cx, cy, n.x, n.y, eased));
            return;
          }
          if (rec) rec.born = undefined;
          el.setAttribute("d", arcPath(cx, cy, n.x, n.y));
          return;
        }
        if (force) el.setAttribute("d", arcPath(cx, cy, n.x, n.y));
      });
    });
    return state.animating;
  }

  private fadeEdgesFor(card: CardState) {
    this.edgeEls(card.id).forEach((p) => {
      (p as SVGPathElement).style.transition = `opacity ${FADE_MS}ms ease`;
      (p as SVGPathElement).style.opacity = "0";
    });
  }
}
