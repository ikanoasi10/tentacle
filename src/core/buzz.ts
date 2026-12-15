import {
  BUZZ_DISCOVERY_EVERY,
  BUZZ_DISCOVERY_REACTIONS,
  BUZZ_DISCOVERY_WINDOW_SEC,
  BUZZ_FETCH_BACKOFF_BASE_MS,
  BUZZ_FETCH_BACKOFF_MAX_MS,
  BUZZ_FRESH_BUCKET_SEC,
  BUZZ_HOT_BUCKET_SEC,
  BUZZ_FUTURE_SKEW_SEC,
  BUZZ_MAIN_MIN_REACTIONS,
  BUZZ_MAX_WINDOW_SEC,
  BUZZ_NOTE_ID_BUDGET,
  BUZZ_NOTE_ID_LIMIT,
  BUZZ_POOL_CAP,
  BUZZ_REACTION_BUDGET,
  BUZZ_REACTION_BUDGET_SAVER,
  BUZZ_REACTION_LIMIT,
  BUZZ_REACTION_LIMIT_SAVER,
  BUZZ_RECENT_BUCKET_SEC,
  BUZZ_REFETCH_OVERLAP_SEC,
  BUZZ_REPLAY_CAP,
  BUZZ_WINDOW_SEC,
} from "../constants";
import { reactionTargetId } from "./reactions";
import { contentWarning } from "./text";
import { type NostrEvent } from "../types";

export interface BuzzCandidate {
  event: NostrEvent;
  deliveredBy: string[];
  reactors: string[];
  reactionEvents: NostrEvent[];
}

export type BuzzFrame = "main" | "discovery";

export interface BuzzEntry {
  candidate: BuzzCandidate;
  servedSeq: number;
}

function inWindow(createdAt: number, nowSec: number, windowSec: number): boolean {
  return createdAt >= nowSec - windowSec && createdAt <= nowSec + BUZZ_FUTURE_SKEW_SEC;
}

function isReply(ev: NostrEvent): boolean {
  return ev.tags.some((t) => t[0] === "e" && !!t[1]);
}

export function candidateFrame(candidate: BuzzCandidate, nowSec: number): BuzzFrame | null {
  if (candidate.reactors.length >= BUZZ_MAIN_MIN_REACTIONS) return "main";
  const discovery =
    candidate.reactors.length === BUZZ_DISCOVERY_REACTIONS &&
    !isReply(candidate.event) &&
    contentWarning(candidate.event) === null &&
    nowSec - candidate.event.created_at <= BUZZ_DISCOVERY_WINDOW_SEC;
  return discovery ? "discovery" : null;
}

function freshnessBucket(createdAt: number, nowSec: number): number {
  const age = nowSec - createdAt;
  return age <= BUZZ_HOT_BUCKET_SEC
    ? 0
    : age <= BUZZ_FRESH_BUCKET_SEC
      ? 1
      : age <= BUZZ_RECENT_BUCKET_SEC
        ? 2
        : 3;
}

function byRank(nowSec: number): (a: BuzzCandidate, b: BuzzCandidate) => number {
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
    .slice(0, BUZZ_REPLAY_CAP);
}

function sortedUnique(values: string[]): string[] {
  return [...new Set(values)].sort((a, b) => a.localeCompare(b));
}

export function buildCandidates(
  reactionEvents: { event: NostrEvent; relay: string }[],
  notes: { event: NostrEvent; relay: string }[],
  nowSec: number,
  windowSec: number = BUZZ_MAX_WINDOW_SEC,
): BuzzCandidate[] {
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
    .filter((c) => c.reactors.length >= BUZZ_DISCOVERY_REACTIONS)
    .sort(byRank(nowSec))
    .slice(0, BUZZ_POOL_CAP);
}

function distributeBudget(total: number, count: number, cap: number): number[] {
  if (count <= 0) return [];
  const base = Math.floor(total / count);
  const extra = total % count;
  return Array.from({ length: count }, (_, i) => Math.min(cap, base + (i < extra ? 1 : 0)));
}

export class BuzzBudget {
  private reactionsLeft: number;
  private noteIdsLeft: number;
  private reactionLimit: number;

  constructor(dataSaver: boolean) {
    this.reactionsLeft = dataSaver ? BUZZ_REACTION_BUDGET_SAVER : BUZZ_REACTION_BUDGET;
    this.noteIdsLeft = BUZZ_NOTE_ID_BUDGET;
    this.reactionLimit = dataSaver ? BUZZ_REACTION_LIMIT_SAVER : BUZZ_REACTION_LIMIT;
  }

  sliceLimits(relayCount: number): { reactions: number[]; noteIds: number[] } {
    return {
      reactions: distributeBudget(this.reactionsLeft, relayCount, this.reactionLimit),
      noteIds: distributeBudget(this.noteIdsLeft, relayCount, BUZZ_NOTE_ID_LIMIT),
    };
  }

  consume(reactions: number, noteIds: number): void {
    this.reactionsLeft = Math.max(0, this.reactionsLeft - reactions);
    this.noteIdsLeft = Math.max(0, this.noteIdsLeft - noteIds);
  }
}

export interface BuzzWindowStep {
  nextWindowSec: number;
  sinceSec: number;
  untilSec: number | undefined;
}

export function buzzWindowStep(
  windowSec: number,
  nowSec: number,
  watermarkSec = 0,
): BuzzWindowStep {
  const expanding = windowSec < BUZZ_MAX_WINDOW_SEC;
  const nextWindowSec = !expanding
    ? BUZZ_MAX_WINDOW_SEC
    : windowSec < BUZZ_WINDOW_SEC
      ? BUZZ_WINDOW_SEC
      : windowSec < BUZZ_DISCOVERY_WINDOW_SEC
        ? BUZZ_DISCOVERY_WINDOW_SEC
        : BUZZ_MAX_WINDOW_SEC;
  return {
    nextWindowSec,
    sinceSec: expanding
      ? nowSec - nextWindowSec
      : Math.max(nowSec - BUZZ_WINDOW_SEC, watermarkSec - BUZZ_REFETCH_OVERLAP_SEC),
    untilSec: expanding && windowSec > 0 ? nowSec - windowSec : undefined,
  };
}

export function buzzBackoffMs(failures: number): number {
  return Math.min(
    BUZZ_FETCH_BACKOFF_BASE_MS * 2 ** Math.max(0, failures - 1),
    BUZZ_FETCH_BACKOFF_MAX_MS,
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
  candidates: BuzzCandidate[],
  deletions: NostrEvent[],
): BuzzCandidate[] {
  const deletedBy = deletedByAuthor(deletions);
  return candidates.filter((candidate) =>
    (deletedBy.get(candidate.event.id) ?? []).includes(candidate.event.pubkey),
  );
}

export function dropDeletedCandidates(
  candidates: BuzzCandidate[],
  deletions: NostrEvent[],
  verifiedRelays: ReadonlySet<string>,
): BuzzCandidate[] {
  const deleted = new Set(deletedCandidates(candidates, deletions).map((c) => c.event.id));
  return candidates.filter(
    (candidate) =>
      !deleted.has(candidate.event.id) &&
      candidate.deliveredBy.some((relay) => verifiedRelays.has(relay)),
  );
}

function normalize(candidate: BuzzCandidate): BuzzCandidate {
  return {
    event: candidate.event,
    deliveredBy: [...new Set(candidate.deliveredBy)],
    reactors: sortedUnique(candidate.reactors),
    reactionEvents: mergeReactionEvents(candidate.reactionEvents, []),
  };
}

function mergeCandidate(held: BuzzCandidate, incoming: BuzzCandidate): BuzzCandidate {
  return {
    event: held.event,
    deliveredBy: [...new Set([...held.deliveredBy, ...incoming.deliveredBy])],
    reactors: sortedUnique([...held.reactors, ...incoming.reactors]),
    reactionEvents: mergeReactionEvents(held.reactionEvents, incoming.reactionEvents),
  };
}

export function evictBuzzEntries(
  entries: readonly BuzzEntry[],
  opts: { reservedId: string | null; nowSec: number; cap?: number },
): BuzzEntry[] {
  const cap = opts.cap ?? BUZZ_POOL_CAP;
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

export function mergeBuzzEntries(
  entries: readonly BuzzEntry[],
  candidates: readonly BuzzCandidate[],
  opts: { reservedId: string | null; nowSec: number; cap?: number },
): BuzzEntry[] {
  const merged = candidates.reduce<BuzzEntry[]>(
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
  return evictBuzzEntries(merged, opts);
}

export function pruneBuzzEntries(
  entries: readonly BuzzEntry[],
  opts: { reservedId: string | null; nowSec: number },
): BuzzEntry[] {
  return entries.filter(
    (entry) =>
      entry.candidate.event.id === opts.reservedId ||
      entry.candidate.event.created_at >= opts.nowSec - BUZZ_MAX_WINDOW_SEC,
  );
}

export function pickBuzzEntry(
  entries: readonly BuzzEntry[],
  opts: {
    exclude: ReadonlySet<string>;
    lastAuthor: string | null;
    served: number;
    nowSec: number;
  },
): BuzzEntry | null {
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
  const different = (list: BuzzEntry[]) =>
    list.filter((entry) => entry.candidate.event.pubkey !== opts.lastAuthor);
  const same = (list: BuzzEntry[]) =>
    list.filter((entry) => entry.candidate.event.pubkey === opts.lastAuthor);
  const preferDiscovery = (opts.served + 1) % BUZZ_DISCOVERY_EVERY === 0;
  const pick = (list: BuzzEntry[]): BuzzEntry | null =>
    list.find(
      (entry) => (candidateFrame(entry.candidate, opts.nowSec) === "discovery") === preferDiscovery,
    ) ??
    list[0] ??
    null;
  return (
    pick(different(unseen)) ?? pick(different(shown)) ?? pick(same(unseen)) ?? pick(same(shown))
  );
}

export class BuzzQueue {
  private pool = new Map<string, BuzzEntry>();
  private reservedId: string | null = null;
  private served = 0;
  private lastAuthor: string | null = null;

  merge(candidates: BuzzCandidate[], nowSec: number): void {
    const entries = mergeBuzzEntries([...this.pool.values()], candidates, {
      reservedId: this.reservedId,
      nowSec,
    });
    this.pool = new Map(entries.map((entry) => [entry.candidate.event.id, entry]));
  }

  pending(): BuzzCandidate | null {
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

  next(nowSec: number, exclude: ReadonlySet<string> = new Set()): BuzzCandidate | null {
    const held = this.pending();
    if (held) return held;
    this.reservedId = null;
    const picked = pickBuzzEntry([...this.pool.values()], {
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
    const entries = pruneBuzzEntries([...this.pool.values()], {
      reservedId: this.reservedId,
      nowSec,
    });
    this.pool = new Map(entries.map((entry) => [entry.candidate.event.id, entry]));
  }
}
