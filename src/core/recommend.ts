import {
  REACTION_CARD_CAP,
  RECOMMEND_DISCOVERY_EVERY,
  RECOMMEND_DISCOVERY_REACTIONS,
  RECOMMEND_DISCOVERY_WINDOW_SEC,
  RECOMMEND_FUTURE_SKEW_SEC,
  RECOMMEND_MAIN_MIN_REACTIONS,
  RECOMMEND_MAX_WINDOW_SEC,
  RECOMMEND_POOL_CAP,
  RECOMMEND_REACTION_BUDGET,
  RECOMMEND_REACTION_BUDGET_SAVER,
  RECOMMEND_REACTION_LIMIT,
  RECOMMEND_REACTION_LIMIT_SAVER,
  RECOMMEND_WINDOW_SEC,
} from "../constants";
import { reactionTargetId } from "./reactions";
import { contentWarning } from "./text";
import { type NostrEvent } from "../types";

export interface RecommendCandidate {
  event: NostrEvent;
  deliveredBy: string[];
  reactions: number;
  reactors: string[];
  reactionEvents: NostrEvent[];
  discovery: boolean;
  discoveryEligible: boolean;
}

function inWindow(createdAt: number, nowSec: number, windowSec: number): boolean {
  return createdAt >= nowSec - windowSec && createdAt <= nowSec + RECOMMEND_FUTURE_SKEW_SEC;
}

function isReply(ev: NostrEvent): boolean {
  return ev.tags.some((t) => t[0] === "e" && !!t[1]);
}

function freshnessBucket(createdAt: number, nowSec: number): number {
  const age = nowSec - createdAt;
  return age <= RECOMMEND_WINDOW_SEC ? 0 : age <= RECOMMEND_DISCOVERY_WINDOW_SEC ? 1 : 2;
}

function byRank(nowSec: number): (a: RecommendCandidate, b: RecommendCandidate) => number {
  return (a, b) =>
    freshnessBucket(a.event.created_at, nowSec) - freshnessBucket(b.event.created_at, nowSec) ||
    b.reactions - a.reactions ||
    b.event.created_at - a.event.created_at ||
    a.event.id.localeCompare(b.event.id);
}

function earlierReaction(a: NostrEvent, b: NostrEvent): NostrEvent {
  return b.created_at < a.created_at ||
    (b.created_at === a.created_at && b.id.localeCompare(a.id) < 0)
    ? b
    : a;
}

function mergeReactionEvents(a: NostrEvent[], b: NostrEvent[]): NostrEvent[] {
  const byReactor = [...a, ...b].reduce((map, event) => {
    const held = map.get(event.pubkey);
    map.set(event.pubkey, held ? earlierReaction(held, event) : event);
    return map;
  }, new Map<string, NostrEvent>());
  return [...byReactor.values()]
    .sort((x, y) => x.created_at - y.created_at || x.id.localeCompare(y.id))
    .slice(0, REACTION_CARD_CAP);
}

function sortedUnique(values: string[]): string[] {
  return [...new Set(values)].sort((a, b) => a.localeCompare(b));
}

function isDiscovery(reactions: number, discoveryEligible: boolean): boolean {
  return reactions === RECOMMEND_DISCOVERY_REACTIONS && discoveryEligible;
}

function isEligible(candidate: RecommendCandidate): boolean {
  return (
    candidate.reactions >= RECOMMEND_MAIN_MIN_REACTIONS ||
    isDiscovery(candidate.reactions, candidate.discoveryEligible)
  );
}

export function buildCandidates(
  reactionEvents: { event: NostrEvent; relay: string }[],
  notes: { event: NostrEvent; relay: string }[],
  nowSec: number,
  windowSec: number = RECOMMEND_MAX_WINDOW_SEC,
): RecommendCandidate[] {
  const notesById = notes.reduce((map, { event, relay }) => {
    if (event.kind !== 1 || !inWindow(event.created_at, nowSec, windowSec)) return map;
    const cur = map.get(event.id);
    if (cur) cur.deliveredBy.add(relay);
    else map.set(event.id, { event, deliveredBy: new Set([relay]) });
    return map;
  }, new Map<string, { event: NostrEvent; deliveredBy: Set<string> }>());
  const reactionsById = reactionEvents.reduce((map, { event }) => {
    const targetId =
      event.kind === 7 &&
      event.content.trim() !== "-" &&
      inWindow(event.created_at, nowSec, windowSec)
        ? reactionTargetId(event)
        : null;
    const note = targetId ? notesById.get(targetId) : undefined;
    if (!note || event.pubkey === note.event.pubkey) return map;
    const byReactor = map.get(note.event.id) ?? new Map<string, NostrEvent>();
    const held = byReactor.get(event.pubkey);
    byReactor.set(event.pubkey, held ? earlierReaction(held, event) : event);
    map.set(note.event.id, byReactor);
    return map;
  }, new Map<string, Map<string, NostrEvent>>());
  return [...notesById.values()]
    .map(({ event, deliveredBy }) => {
      const byReactor = reactionsById.get(event.id);
      const reactors = sortedUnique([...(byReactor?.keys() ?? [])]);
      const reactions = reactors.length;
      const discoveryEligible =
        !isReply(event) &&
        contentWarning(event) === null &&
        nowSec - event.created_at <= RECOMMEND_DISCOVERY_WINDOW_SEC;
      return {
        event,
        deliveredBy: [...deliveredBy],
        reactions,
        reactors,
        reactionEvents: mergeReactionEvents([...(byReactor?.values() ?? [])], []),
        discovery: isDiscovery(reactions, discoveryEligible),
        discoveryEligible,
      };
    })
    .filter((c) => c.reactions >= RECOMMEND_DISCOVERY_REACTIONS)
    .sort(byRank(nowSec))
    .slice(0, RECOMMEND_POOL_CAP);
}

function distributeBudget(total: number, count: number, cap: number): number[] {
  if (count <= 0) return [];
  const base = Math.floor(total / count);
  const extra = total % count;
  return Array.from({ length: count }, (_, i) => Math.min(cap, base + (i < extra ? 1 : 0)));
}

export class RecommendBudget {
  private reactionsLeft: number;
  private noteIdsLeft: number;
  private reactionLimit: number;

  constructor(dataSaver: boolean) {
    this.reactionsLeft = dataSaver ? RECOMMEND_REACTION_BUDGET_SAVER : RECOMMEND_REACTION_BUDGET;
    this.noteIdsLeft = RECOMMEND_POOL_CAP;
    this.reactionLimit = dataSaver ? RECOMMEND_REACTION_LIMIT_SAVER : RECOMMEND_REACTION_LIMIT;
  }

  sliceLimits(relayCount: number): { reactions: number[]; noteIds: number[] } {
    return {
      reactions: distributeBudget(this.reactionsLeft, relayCount, this.reactionLimit),
      noteIds: distributeBudget(this.noteIdsLeft, relayCount, RECOMMEND_POOL_CAP),
    };
  }

  consume(reactions: number, noteIds: number): void {
    this.reactionsLeft = Math.max(0, this.reactionsLeft - reactions);
    this.noteIdsLeft = Math.max(0, this.noteIdsLeft - noteIds);
  }
}

interface PoolEntry {
  candidate: RecommendCandidate;
  shown: boolean;
  servedSeq: number;
}

function normalize(candidate: RecommendCandidate): RecommendCandidate {
  const reactors = sortedUnique(candidate.reactors);
  const reactions = reactors.length;
  return {
    event: candidate.event,
    deliveredBy: [...new Set(candidate.deliveredBy)],
    reactions,
    reactors,
    reactionEvents: mergeReactionEvents(candidate.reactionEvents, []),
    discovery: isDiscovery(reactions, candidate.discoveryEligible),
    discoveryEligible: candidate.discoveryEligible,
  };
}

function mergeCandidate(
  held: RecommendCandidate,
  incoming: RecommendCandidate,
): RecommendCandidate {
  const reactors = sortedUnique([...held.reactors, ...incoming.reactors]);
  const reactions = reactors.length;
  return {
    event: held.event,
    deliveredBy: [...new Set([...held.deliveredBy, ...incoming.deliveredBy])],
    reactions,
    reactors,
    reactionEvents: mergeReactionEvents(held.reactionEvents, incoming.reactionEvents),
    discovery: isDiscovery(reactions, incoming.discoveryEligible),
    discoveryEligible: incoming.discoveryEligible,
  };
}

export class RecommendQueue {
  private pool: PoolEntry[] = [];
  private pendingId: string | null = null;
  private served = 0;
  private lastAuthor: string | null = null;
  private lastShownId: string | null = null;

  merge(candidates: RecommendCandidate[]): void {
    const merged = candidates.reduce<PoolEntry[]>((pool, candidate) => {
      const held = pool.find((entry) => entry.candidate.event.id === candidate.event.id);
      return held
        ? pool.map((entry) =>
            entry === held
              ? { ...entry, candidate: mergeCandidate(entry.candidate, candidate) }
              : entry,
          )
        : [...pool, { candidate: normalize(candidate), shown: false, servedSeq: 0 }];
    }, this.pool);
    const ranked = [...merged].sort((a, b) => byRank(Date.now() / 1000)(a.candidate, b.candidate));
    const evict = (pool: PoolEntry[]): PoolEntry[] => {
      if (pool.length <= RECOMMEND_POOL_CAP) return pool;
      const victim = pool.reduce(
        (found, entry, index) =>
          entry.candidate.event.id === this.pendingId ||
          entry.candidate.event.id === this.lastShownId
            ? found
            : index,
        -1,
      );
      return victim < 0 ? pool : evict(pool.filter((_, index) => index !== victim));
    };
    this.pool = evict(ranked);
  }

  remaining(): number {
    return this.pool.filter((entry) => !entry.shown && isEligible(entry.candidate)).length;
  }

  total(): number {
    return this.pool.filter((entry) => isEligible(entry.candidate)).length;
  }

  next(exclude: ReadonlySet<string> = new Set()): RecommendCandidate | null {
    const pending = this.pool.find((entry) => entry.candidate.event.id === this.pendingId);
    if (pending) return pending.candidate;
    this.pendingId = null;
    const eligible = this.pool.filter(
      (entry) => isEligible(entry.candidate) && !exclude.has(entry.candidate.event.id),
    );
    const unseen = eligible.filter((entry) => !entry.shown);
    const shown = eligible.filter((entry) => entry.shown).sort((a, b) => a.servedSeq - b.servedSeq);
    const different = (entries: PoolEntry[]) =>
      entries.filter((entry) => entry.candidate.event.pubkey !== this.lastAuthor);
    const same = (entries: PoolEntry[]) =>
      entries.filter((entry) => entry.candidate.event.pubkey === this.lastAuthor);
    const preferDiscovery = (this.served + 1) % RECOMMEND_DISCOVERY_EVERY === 0;
    const pick = (entries: PoolEntry[]): PoolEntry | null =>
      entries.find((entry) => entry.candidate.discovery === preferDiscovery) ?? entries[0] ?? null;
    const picked =
      pick(different(unseen)) ?? pick(different(shown)) ?? pick(same(unseen)) ?? pick(same(shown));
    if (!picked) return null;
    this.pendingId = picked.candidate.event.id;
    return picked.candidate;
  }

  confirm(item: RecommendCandidate): void {
    const entry = this.pool.find((e) => e.candidate.event.id === this.pendingId);
    if (!entry || item.event.id !== this.pendingId) return;
    this.served += 1;
    this.pool = this.pool.map((e) =>
      e === entry ? { ...e, shown: true, servedSeq: this.served } : e,
    );
    this.lastAuthor = entry.candidate.event.pubkey;
    this.lastShownId = entry.candidate.event.id;
    this.pendingId = null;
  }

  reject(item: RecommendCandidate): void {
    if (item.event.id === this.pendingId) this.pendingId = null;
  }

  forget(item: RecommendCandidate): void {
    this.pool = this.pool.filter((entry) => entry.candidate.event.id !== item.event.id);
    if (this.pendingId === item.event.id) this.pendingId = null;
  }

  prune(nowSec: number): void {
    this.pool = this.pool.filter(
      (entry) =>
        entry.candidate.event.id === this.pendingId ||
        entry.candidate.event.created_at >= nowSec - RECOMMEND_MAX_WINDOW_SEC,
    );
  }
}
