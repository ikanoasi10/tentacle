import {
  REACTION_CARD_CAP,
  RECOMMEND_DISCOVERY_CAP,
  RECOMMEND_DISCOVERY_EVERY,
  RECOMMEND_DISCOVERY_REACTIONS,
  RECOMMEND_DRIP_MAX_MS,
  RECOMMEND_DRIP_MIN_MS,
  RECOMMEND_DRIP_TOTAL_MS,
  RECOMMEND_FUTURE_SKEW_SEC,
  RECOMMEND_MAIN_CAP,
  RECOMMEND_MAIN_MIN_REACTIONS,
  RECOMMEND_WINDOW_SEC,
} from "../constants";
import { reactionTargetId } from "./reactions";
import { contentWarning } from "./text";
import { type NostrEvent } from "../types";

export interface RecommendCandidate {
  event: NostrEvent;
  deliveredBy: string[];
  reactions: number;
  reactionEvents: NostrEvent[];
  discovery: boolean;
}

function inWindow(createdAt: number, nowSec: number): boolean {
  return (
    createdAt >= nowSec - RECOMMEND_WINDOW_SEC && createdAt <= nowSec + RECOMMEND_FUTURE_SKEW_SEC
  );
}

function isReply(ev: NostrEvent): boolean {
  return ev.tags.some((t) => t[0] === "e" && !!t[1]);
}

function byRank(a: RecommendCandidate, b: RecommendCandidate): number {
  return (
    b.reactions - a.reactions ||
    b.event.created_at - a.event.created_at ||
    a.event.id.localeCompare(b.event.id)
  );
}

export function buildCandidates(
  reactionEvents: { event: NostrEvent; relay: string }[],
  notes: { event: NostrEvent; relay: string }[],
  seen: Set<string>,
  nowSec: number,
): { main: RecommendCandidate[]; discovery: RecommendCandidate[] } {
  const notesById = notes.reduce((map, { event, relay }) => {
    if (event.kind !== 1 || seen.has(event.id) || !inWindow(event.created_at, nowSec)) return map;
    const cur = map.get(event.id);
    if (cur) cur.deliveredBy.add(relay);
    else map.set(event.id, { event, deliveredBy: new Set([relay]) });
    return map;
  }, new Map<string, { event: NostrEvent; deliveredBy: Set<string> }>());
  const reactionsById = reactionEvents.reduce((map, { event }) => {
    const targetId =
      event.kind === 7 && event.content.trim() !== "-" && inWindow(event.created_at, nowSec)
        ? reactionTargetId(event)
        : null;
    const note = targetId ? notesById.get(targetId) : undefined;
    if (!note || event.pubkey === note.event.pubkey) return map;
    const byReactor = map.get(note.event.id) ?? new Map<string, NostrEvent>();
    const held = byReactor.get(event.pubkey);
    if (
      !held ||
      event.created_at < held.created_at ||
      (event.created_at === held.created_at && event.id.localeCompare(held.id) < 0)
    )
      byReactor.set(event.pubkey, event);
    map.set(note.event.id, byReactor);
    return map;
  }, new Map<string, Map<string, NostrEvent>>());
  const candidates = [...notesById.values()].map(({ event, deliveredBy }) => {
    const byReactor = reactionsById.get(event.id);
    return {
      event,
      deliveredBy: [...deliveredBy],
      reactions: byReactor?.size ?? 0,
      reactionEvents: [...(byReactor?.values() ?? [])]
        .sort((a, b) => a.created_at - b.created_at || a.id.localeCompare(b.id))
        .slice(0, REACTION_CARD_CAP),
    };
  });
  const main = candidates
    .filter((c) => c.reactions >= RECOMMEND_MAIN_MIN_REACTIONS)
    .map((c) => ({ ...c, discovery: false }))
    .sort(byRank)
    .slice(0, RECOMMEND_MAIN_CAP);
  const discovery = candidates
    .filter(
      (c) =>
        c.reactions === RECOMMEND_DISCOVERY_REACTIONS &&
        !isReply(c.event) &&
        contentWarning(c.event) === null,
    )
    .map((c) => ({ ...c, discovery: true }))
    .sort(byRank)
    .slice(0, RECOMMEND_DISCOVERY_CAP);
  return { main, discovery };
}

function takeDifferentAuthor(
  list: RecommendCandidate[],
  lastAuthor: string | null,
): RecommendCandidate | null {
  const idx = list.findIndex((c) => c.event.pubkey !== lastAuthor);
  return idx >= 0 ? list.splice(idx, 1)[0] : null;
}

export class RecommendQueue {
  private main: RecommendCandidate[];
  private discovery: RecommendCandidate[];
  private served = 0;
  private lastAuthor: string | null = null;

  constructor(main: RecommendCandidate[], discovery: RecommendCandidate[]) {
    this.main = [...main];
    this.discovery = [...discovery];
  }

  remaining(): number {
    return this.main.length + this.discovery.length;
  }

  next(): RecommendCandidate | null {
    const preferDiscovery = (this.served + 1) % RECOMMEND_DISCOVERY_EVERY === 0;
    const preferred = preferDiscovery ? this.discovery : this.main;
    const other = preferDiscovery ? this.main : this.discovery;
    const picked =
      takeDifferentAuthor(preferred, this.lastAuthor) ??
      takeDifferentAuthor(other, this.lastAuthor) ??
      preferred.shift() ??
      other.shift() ??
      null;
    if (!picked) return null;
    this.served += 1;
    this.lastAuthor = picked.event.pubkey;
    return picked;
  }
}

export function dripDelayMs(remaining: number): number {
  if (!(remaining > 0)) return RECOMMEND_DRIP_MAX_MS;
  return Math.min(
    RECOMMEND_DRIP_MAX_MS,
    Math.max(RECOMMEND_DRIP_MIN_MS, RECOMMEND_DRIP_TOTAL_MS / remaining),
  );
}
