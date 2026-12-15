import {
  RECOMMEND_DISCOVERY_EVERY,
  RECOMMEND_DISCOVERY_REACTIONS,
  RECOMMEND_DISCOVERY_WINDOW_SEC,
  RECOMMEND_FETCH_BACKOFF_BASE_MS,
  RECOMMEND_FETCH_BACKOFF_MAX_MS,
  RECOMMEND_FRESH_BUCKET_SEC,
  RECOMMEND_FUTURE_SKEW_SEC,
  RECOMMEND_MAIN_MIN_REACTIONS,
  RECOMMEND_MAX_WINDOW_SEC,
  RECOMMEND_NOTE_ID_BUDGET,
  RECOMMEND_NOTE_ID_LIMIT,
  RECOMMEND_POOL_CAP,
  RECOMMEND_REACTION_BUDGET,
  RECOMMEND_REACTION_BUDGET_SAVER,
  RECOMMEND_REACTION_LIMIT,
  RECOMMEND_REACTION_LIMIT_SAVER,
  RECOMMEND_RECENT_BUCKET_SEC,
  RECOMMEND_REPLAY_CAP,
  RECOMMEND_WINDOW_SEC,
} from "../constants";
import { reactionTargetId } from "./reactions";
import { contentWarning } from "./text";
import { type NostrEvent } from "../types";

export interface RecommendCandidate {
  event: NostrEvent;
  deliveredBy: string[];
  reactors: string[];
  reactionEvents: NostrEvent[];
}

export type RecommendFrame = "main" | "discovery";

export interface RecommendEntry {
  candidate: RecommendCandidate;
  servedSeq: number;
}

function inWindow(createdAt: number, nowSec: number, windowSec: number): boolean {
  return createdAt >= nowSec - windowSec && createdAt <= nowSec + RECOMMEND_FUTURE_SKEW_SEC;
}

function isReply(ev: NostrEvent): boolean {
  return ev.tags.some((t) => t[0] === "e" && !!t[1]);
}

export function candidateFrame(
  candidate: RecommendCandidate,
  nowSec: number,
): RecommendFrame | null {
  if (candidate.reactors.length >= RECOMMEND_MAIN_MIN_REACTIONS) return "main";
  const discovery =
    candidate.reactors.length === RECOMMEND_DISCOVERY_REACTIONS &&
    !isReply(candidate.event) &&
    contentWarning(candidate.event) === null &&
    nowSec - candidate.event.created_at <= RECOMMEND_DISCOVERY_WINDOW_SEC;
  return discovery ? "discovery" : null;
}

function freshnessBucket(createdAt: number, nowSec: number): number {
  const age = nowSec - createdAt;
  return age <= RECOMMEND_FRESH_BUCKET_SEC ? 0 : age <= RECOMMEND_RECENT_BUCKET_SEC ? 1 : 2;
}

function byRank(nowSec: number): (a: RecommendCandidate, b: RecommendCandidate) => number {
  return (a, b) =>
    freshnessBucket(a.event.created_at, nowSec) - freshnessBucket(b.event.created_at, nowSec) ||
    b.reactors.length - a.reactors.length ||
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
    .slice(0, RECOMMEND_REPLAY_CAP);
}

function sortedUnique(values: string[]): string[] {
  return [...new Set(values)].sort((a, b) => a.localeCompare(b));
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
      return {
        event,
        deliveredBy: [...deliveredBy],
        reactors: sortedUnique([...(byReactor?.keys() ?? [])]),
        reactionEvents: mergeReactionEvents([...(byReactor?.values() ?? [])], []),
      };
    })
    .filter((c) => c.reactors.length >= RECOMMEND_DISCOVERY_REACTIONS)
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
    this.noteIdsLeft = RECOMMEND_NOTE_ID_BUDGET;
    this.reactionLimit = dataSaver ? RECOMMEND_REACTION_LIMIT_SAVER : RECOMMEND_REACTION_LIMIT;
  }

  sliceLimits(relayCount: number): { reactions: number[]; noteIds: number[] } {
    return {
      reactions: distributeBudget(this.reactionsLeft, relayCount, this.reactionLimit),
      noteIds: distributeBudget(this.noteIdsLeft, relayCount, RECOMMEND_NOTE_ID_LIMIT),
    };
  }

  consume(reactions: number, noteIds: number): void {
    this.reactionsLeft = Math.max(0, this.reactionsLeft - reactions);
    this.noteIdsLeft = Math.max(0, this.noteIdsLeft - noteIds);
  }
}

export interface RecommendWindowStep {
  nextWindowSec: number;
  sinceSec: number;
  untilSec: number | undefined;
}

export function recommendWindowStep(windowSec: number, nowSec: number): RecommendWindowStep {
  const expanding = windowSec < RECOMMEND_MAX_WINDOW_SEC;
  const nextWindowSec = !expanding
    ? RECOMMEND_MAX_WINDOW_SEC
    : windowSec < RECOMMEND_WINDOW_SEC
      ? RECOMMEND_WINDOW_SEC
      : windowSec < RECOMMEND_DISCOVERY_WINDOW_SEC
        ? RECOMMEND_DISCOVERY_WINDOW_SEC
        : RECOMMEND_MAX_WINDOW_SEC;
  return {
    nextWindowSec,
    sinceSec: expanding ? nowSec - nextWindowSec : nowSec - RECOMMEND_WINDOW_SEC,
    untilSec: expanding && windowSec > 0 ? nowSec - windowSec : undefined,
  };
}

export function recommendBackoffMs(failures: number): number {
  return Math.min(
    RECOMMEND_FETCH_BACKOFF_BASE_MS * 2 ** Math.max(0, failures - 1),
    RECOMMEND_FETCH_BACKOFF_MAX_MS,
  );
}

function deletedByAuthor(deletions: NostrEvent[]): Map<string, string[]> {
  return deletions.reduce((map, ev) => {
    if (ev.kind !== 5) return map;
    ev.tags.forEach((tag) => {
      if (tag[0] === "e" && tag[1]) map.set(tag[1], [...(map.get(tag[1]) ?? []), ev.pubkey]);
    });
    return map;
  }, new Map<string, string[]>());
}

export function deletedCandidates(
  candidates: RecommendCandidate[],
  deletions: NostrEvent[],
): RecommendCandidate[] {
  const deletedBy = deletedByAuthor(deletions);
  return candidates.filter((candidate) =>
    (deletedBy.get(candidate.event.id) ?? []).includes(candidate.event.pubkey),
  );
}

export function dropDeletedCandidates(
  candidates: RecommendCandidate[],
  deletions: NostrEvent[],
  verifiedRelays: ReadonlySet<string>,
): RecommendCandidate[] {
  const deleted = new Set(deletedCandidates(candidates, deletions).map((c) => c.event.id));
  return candidates.filter(
    (candidate) =>
      !deleted.has(candidate.event.id) &&
      candidate.deliveredBy.some((relay) => verifiedRelays.has(relay)),
  );
}

function normalize(candidate: RecommendCandidate): RecommendCandidate {
  return {
    event: candidate.event,
    deliveredBy: [...new Set(candidate.deliveredBy)],
    reactors: sortedUnique(candidate.reactors),
    reactionEvents: mergeReactionEvents(candidate.reactionEvents, []),
  };
}

function mergeCandidate(
  held: RecommendCandidate,
  incoming: RecommendCandidate,
): RecommendCandidate {
  return {
    event: held.event,
    deliveredBy: [...new Set([...held.deliveredBy, ...incoming.deliveredBy])],
    reactors: sortedUnique([...held.reactors, ...incoming.reactors]),
    reactionEvents: mergeReactionEvents(held.reactionEvents, incoming.reactionEvents),
  };
}

export function evictRecommendEntries(
  entries: readonly RecommendEntry[],
  opts: { reservedId: string | null; nowSec: number; cap?: number },
): RecommendEntry[] {
  const cap = opts.cap ?? RECOMMEND_POOL_CAP;
  const excess = entries.length - cap;
  if (excess <= 0) return [...entries];
  const shown = entries
    .filter((entry) => entry.servedSeq > 0 && entry.candidate.event.id !== opts.reservedId)
    .sort((a, b) => a.servedSeq - b.servedSeq);
  const unseen = entries
    .filter((entry) => entry.servedSeq === 0 && entry.candidate.event.id !== opts.reservedId)
    .sort((a, b) => byRank(opts.nowSec)(b.candidate, a.candidate));
  const victims = new Set(
    [...shown, ...unseen].slice(0, excess).map((entry) => entry.candidate.event.id),
  );
  return entries.filter((entry) => !victims.has(entry.candidate.event.id));
}

export function mergeRecommendEntries(
  entries: readonly RecommendEntry[],
  candidates: readonly RecommendCandidate[],
  opts: { reservedId: string | null; nowSec: number; cap?: number },
): RecommendEntry[] {
  const merged = candidates.reduce<RecommendEntry[]>(
    (pool, candidate) => {
      const held = pool.find((entry) => entry.candidate.event.id === candidate.event.id);
      return held
        ? pool.map((entry) =>
            entry === held
              ? { ...entry, candidate: mergeCandidate(entry.candidate, candidate) }
              : entry,
          )
        : [...pool, { candidate: normalize(candidate), servedSeq: 0 }];
    },
    [...entries],
  );
  return evictRecommendEntries(merged, opts);
}

export function pruneRecommendEntries(
  entries: readonly RecommendEntry[],
  opts: { reservedId: string | null; nowSec: number },
): RecommendEntry[] {
  return entries.filter(
    (entry) =>
      entry.candidate.event.id === opts.reservedId ||
      entry.candidate.event.created_at >= opts.nowSec - RECOMMEND_MAX_WINDOW_SEC,
  );
}

export function pickRecommendEntry(
  entries: readonly RecommendEntry[],
  opts: {
    exclude: ReadonlySet<string>;
    lastAuthor: string | null;
    served: number;
    nowSec: number;
  },
): RecommendEntry | null {
  const eligible = entries.filter(
    (entry) =>
      candidateFrame(entry.candidate, opts.nowSec) !== null &&
      !opts.exclude.has(entry.candidate.event.id),
  );
  const unseen = eligible
    .filter((entry) => entry.servedSeq === 0)
    .sort((a, b) => byRank(opts.nowSec)(a.candidate, b.candidate));
  const shown = eligible
    .filter((entry) => entry.servedSeq > 0)
    .sort((a, b) => a.servedSeq - b.servedSeq);
  const different = (list: RecommendEntry[]) =>
    list.filter((entry) => entry.candidate.event.pubkey !== opts.lastAuthor);
  const same = (list: RecommendEntry[]) =>
    list.filter((entry) => entry.candidate.event.pubkey === opts.lastAuthor);
  const preferDiscovery = (opts.served + 1) % RECOMMEND_DISCOVERY_EVERY === 0;
  const pick = (list: RecommendEntry[]): RecommendEntry | null =>
    list.find(
      (entry) => (candidateFrame(entry.candidate, opts.nowSec) === "discovery") === preferDiscovery,
    ) ??
    list[0] ??
    null;
  return (
    pick(different(unseen)) ?? pick(different(shown)) ?? pick(same(unseen)) ?? pick(same(shown))
  );
}

export class RecommendQueue {
  private pool = new Map<string, RecommendEntry>();
  private reservedId: string | null = null;
  private served = 0;
  private lastAuthor: string | null = null;

  merge(candidates: RecommendCandidate[], nowSec: number): void {
    const entries = mergeRecommendEntries([...this.pool.values()], candidates, {
      reservedId: this.reservedId,
      nowSec,
    });
    this.pool = new Map(entries.map((entry) => [entry.candidate.event.id, entry]));
  }

  pending(): RecommendCandidate | null {
    return this.reservedId === null ? null : this.pool.get(this.reservedId)!.candidate;
  }

  remaining(nowSec: number): number {
    return [...this.pool.values()].filter(
      (entry) => entry.servedSeq === 0 && candidateFrame(entry.candidate, nowSec) !== null,
    ).length;
  }

  total(nowSec: number): number {
    return [...this.pool.values()].filter(
      (entry) => candidateFrame(entry.candidate, nowSec) !== null,
    ).length;
  }

  next(nowSec: number, exclude: ReadonlySet<string> = new Set()): RecommendCandidate | null {
    const held = this.pending();
    if (held) return held;
    this.reservedId = null;
    const picked = pickRecommendEntry([...this.pool.values()], {
      exclude,
      lastAuthor: this.lastAuthor,
      served: this.served,
      nowSec,
    });
    if (!picked) return null;
    this.reservedId = picked.candidate.event.id;
    return picked.candidate;
  }

  confirm(id: string): boolean {
    if (id !== this.reservedId) return false;
    const entry = this.pool.get(id)!;
    this.reservedId = null;
    this.served += 1;
    this.pool.set(id, { ...entry, servedSeq: this.served });
    this.lastAuthor = entry.candidate.event.pubkey;
    return true;
  }

  reject(id: string): boolean {
    if (id !== this.reservedId) return false;
    this.reservedId = null;
    return true;
  }

  forget(id: string): void {
    this.pool.delete(id);
    if (this.reservedId === id) this.reservedId = null;
  }

  forgetId(id: string, pubkey: string): boolean {
    const entry = this.pool.get(id);
    if (!entry || entry.candidate.event.pubkey !== pubkey) return false;
    const wasReserved = this.reservedId === id;
    this.forget(id);
    return wasReserved;
  }

  prune(nowSec: number): void {
    const entries = pruneRecommendEntries([...this.pool.values()], {
      reservedId: this.reservedId,
      nowSec,
    });
    this.pool = new Map(entries.map((entry) => [entry.candidate.event.id, entry]));
  }
}
