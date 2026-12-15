import { oneShotQueryResult, runLimited } from "../../core/query";
import {
  buildCandidates,
  deletedCandidates,
  dropDeletedCandidates,
  buzzBackoffMs,
  buzzWindowStep,
  BuzzBudget,
  BuzzQueue,
  type BuzzCandidate,
} from "../../core/buzz";
import { reactionTargetId } from "../../core/reactions";
import type { Aggregator } from "../../core/aggregator";
import type { NostrEvent } from "../../types";
import type { CardStage } from "../cards/cards";
import { onRelays, type Settings } from "../settings";
import {
  BUZZ_BACKFILL_BELOW,
  BUZZ_DELETIONS_PER_NOTE,
  BUZZ_DRIP_MS,
  BUZZ_FETCH_CONCURRENCY,
  BUZZ_MAX_CARDS,
  BUZZ_MAX_WINDOW_SEC,
  BUZZ_NOTE_CHUNK,
  BUZZ_QUERY_TIMEOUT_MS,
  BUZZ_REFETCH_AFTER_MS,
  BUZZ_REFETCH_AFTER_SAVER_MS,
  MAX_CARDS,
} from "../../constants";

interface BuzzDeps {
  settings: Settings;
  live: () => boolean;
  hosted: () => boolean;
  aggregator: Aggregator;
  cardStage: () => CardStage;
  ensureProfile: (pubkey: string) => Promise<void>;
  syncLivePlan: () => void;
}

export class BuzzControl {
  private state: {
    queue: BuzzQueue;
    windowSec: number;
    relayKey: string;
    timer: number;
    fetching: boolean;
    lastFetchAt: number;
    lastDripAt: number;
    generation: number;
    abort: AbortController | null;
    failures: number;
    retryAt: number;
  } = {
    queue: new BuzzQueue(),
    windowSec: 0,
    relayKey: "",
    timer: 0,
    fetching: false,
    lastFetchAt: 0,
    lastDripAt: 0,
    generation: 0,
    abort: null,
    failures: 0,
    retryAt: 0,
  };

  constructor(private deps: BuzzDeps) {}

  maxCards(): number {
    return this.active() ? BUZZ_MAX_CARDS : MAX_CARDS;
  }

  forgetDeleted(id: string, pubkey: string): void {
    const wasReserved = this.state.queue.forgetId(id, pubkey);
    if (wasReserved && this.active()) this.kick();
  }

  onDropped(id: string): void {
    if (this.state.queue.reject(id) && this.active()) this.kick();
  }

  reservation(id: string): { queue: BuzzQueue; reserved: BuzzCandidate | null } {
    const queue = this.state.queue;
    const pending = queue.pending();
    return { queue, reserved: pending?.event.id === id ? pending : null };
  }

  onShown(
    token: { queue: BuzzQueue; reserved: BuzzCandidate | null },
    shown: boolean,
    scheduleReactions: (events: NostrEvent[]) => void,
  ): void {
    const { queue, reserved } = token;
    if (!reserved || this.state.queue !== queue) return;
    if (shown) {
      queue.confirm(reserved.event.id);
      if (!this.deps.settings.dataSaver) scheduleReactions(reserved.reactionEvents);
    } else if (queue.reject(reserved.event.id) && this.active()) {
      this.kick();
    }
  }

  private kick() {
    window.clearTimeout(this.state.timer);
    this.state.timer = 0;
    this.schedule(1000);
  }

  active(): boolean {
    return this.deps.live() && !this.deps.hosted() && this.deps.settings.feed === "buzz";
  }

  cancelFetch() {
    this.state.abort?.abort();
    this.state.abort = null;
    this.state.generation += 1;
    this.state.failures = 0;
    this.state.retryAt = 0;
  }

  reset(relayKey: string, lastDripAt = this.state.lastDripAt) {
    if (this.state.queue.pending()) this.deps.aggregator.dropBacklog();
    window.clearTimeout(this.state.timer);
    this.state.abort?.abort();
    this.state = {
      queue: new BuzzQueue(),
      windowSec: 0,
      relayKey,
      timer: 0,
      fetching: this.state.fetching,
      lastFetchAt: 0,
      lastDripAt,
      generation: this.state.generation + 1,
      abort: null,
      failures: 0,
      retryAt: 0,
    };
  }

  leave() {
    this.cancelFetch();
    const pending = this.state.queue.pending();
    if (pending) this.deps.aggregator.dropBacklog();
    window.clearTimeout(this.state.timer);
    this.state.timer = 0;
    if (pending) this.state.queue.reject(pending.event.id);
  }

  private refetchAfterMs(): number {
    return this.deps.settings.dataSaver ? BUZZ_REFETCH_AFTER_SAVER_MS : BUZZ_REFETCH_AFTER_MS;
  }

  sync() {
    this.deps.syncLivePlan();
    const relayKey = [...onRelays(this.deps.settings)].sort().join("\n");
    if (relayKey !== this.state.relayKey) this.reset(relayKey);
    this.deps.aggregator.allowStale = this.active();
    if (!this.active()) {
      this.leave();
      return;
    }
    this.maybeFetch();
    this.schedule(
      this.state.lastDripAt ? Math.max(BUZZ_DRIP_MS - (Date.now() - this.state.lastDripAt), 0) : 0,
    );
  }

  private schedule(delayMs: number) {
    if (!this.active() || this.state.timer) return;
    this.state.timer = window.setTimeout(() => {
      this.state.timer = 0;
      this.drip();
    }, delayMs);
  }

  private reschedule() {
    window.clearTimeout(this.state.timer);
    this.state.timer = 0;
    this.schedule(
      this.state.lastDripAt ? Math.max(BUZZ_DRIP_MS - (Date.now() - this.state.lastDripAt), 0) : 0,
    );
  }

  private drip() {
    if (!this.active()) return;
    this.maybeFetch();
    if (!onRelays(this.deps.settings).length) {
      this.schedule(5000);
      return;
    }
    if (
      this.deps.cardStage().activeCount() >= BUZZ_MAX_CARDS ||
      this.deps.aggregator.queuedIds().length > 0 ||
      this.state.queue.pending()
    ) {
      this.schedule(1000);
      return;
    }
    const nowSec = Math.floor(Date.now() / 1000);
    this.state.queue.prune(nowSec);
    const exclude = new Set([
      ...this.deps.cardStage().displayedIds(),
      ...this.deps.aggregator.queuedIds(),
    ]);
    const item = this.state.queue.next(nowSec, exclude);
    if (!item) {
      this.maybeFetch();
      this.schedule(
        this.state.queue.total(nowSec) > 0
          ? 1000
          : this.state.fetching
            ? 5000
            : Math.max(
                this.state.failures > 0
                  ? 0
                  : this.state.lastFetchAt + this.refetchAfterMs() - Date.now(),
                this.state.retryAt - Date.now(),
                1000,
              ),
      );
      return;
    }
    const relays = item.deliveredBy.filter((url) => onRelays(this.deps.settings).includes(url));
    if (!relays.length || item.event.created_at < nowSec - BUZZ_MAX_WINDOW_SEC) {
      this.state.queue.forget(item.event.id);
      this.drip();
      return;
    }
    if (!this.deps.aggregator.replay(item.event, relays)) {
      this.state.queue.forget(item.event.id);
      this.drip();
      return;
    }
    void this.deps.ensureProfile(item.event.pubkey);
    this.state.lastDripAt = Date.now();
    this.maybeFetch();
    this.schedule(BUZZ_DRIP_MS);
  }

  private maybeFetch(): boolean {
    if (!this.active() || this.state.fetching) return false;
    if (Date.now() < this.state.retryAt) return false;
    const relays = onRelays(this.deps.settings);
    if (!relays.length) return false;
    const nowSec = Math.floor(Date.now() / 1000);
    this.state.queue.prune(nowSec);
    if (this.state.queue.remaining(nowSec) >= BUZZ_BACKFILL_BELOW) return false;
    if (
      this.state.failures === 0 &&
      this.state.windowSec >= BUZZ_MAX_WINDOW_SEC &&
      Date.now() - this.state.lastFetchAt < this.refetchAfterMs()
    )
      return false;
    void this.fetch(relays);
    return true;
  }

  private async fetch(relays: string[]) {
    const generation = this.state.generation;
    const controller = new AbortController();
    const nowSec = Math.floor(Date.now() / 1000);
    this.state.abort = controller;
    this.state.fetching = true;
    const state = { outcome: "failed" as "ok" | "partial" | "failed" | "stale" };
    try {
      const budget = new BuzzBudget(!!this.deps.settings.dataSaver);
      state.outcome = await this.dig(relays, generation, nowSec, budget, controller.signal);
    } catch {
      state.outcome = controller.signal.aborted ? "stale" : "failed";
    } finally {
      if (this.state.abort === controller) this.state.abort = null;
      this.state.fetching = false;
      if (generation !== this.state.generation || state.outcome === "stale") {
        if (this.active()) this.maybeFetch();
      } else if (state.outcome === "ok") {
        this.state.failures = 0;
        this.state.retryAt = 0;
        if (this.active()) this.reschedule();
      } else if (this.active()) {
        this.state.failures += 1;
        this.state.retryAt = Date.now() + buzzBackoffMs(this.state.failures);
        this.reschedule();
      }
    }
  }

  private async dig(
    relays: string[],
    generation: number,
    nowSec: number,
    budget: BuzzBudget,
    signal: AbortSignal,
  ): Promise<"ok" | "partial" | "failed" | "stale"> {
    const step = buzzWindowStep(this.state.windowSec, nowSec);
    const slice = await this.fetchSlice(
      relays,
      step.sinceSec,
      step.untilSec,
      nowSec,
      budget,
      signal,
    );
    if (signal.aborted || generation !== this.state.generation) return "stale";
    const wasReserved = slice.deleted
      .map((candidate) => {
        const reserved = this.state.queue.forgetId(candidate.event.id, candidate.event.pubkey);
        if (this.deps.aggregator.retract(candidate.event.id, candidate.event.pubkey))
          this.deps.cardStage().splat(candidate.event.id, candidate.event.pubkey);
        return reserved;
      })
      .some(Boolean);
    if (slice.status === "failed") return "failed";
    this.state.queue.merge(slice.candidates, nowSec);
    this.state.windowSec = step.nextWindowSec;
    this.state.lastFetchAt = Date.now();
    this.state.queue.prune(nowSec);
    if (this.active()) this.reschedule();
    if (wasReserved && this.active()) {
      window.clearTimeout(this.state.timer);
      this.state.timer = 0;
      this.schedule(1000);
    }
    if (slice.status === "partial") return "partial";
    if (
      this.state.windowSec < BUZZ_MAX_WINDOW_SEC &&
      this.state.queue.remaining(nowSec) < BUZZ_BACKFILL_BELOW
    )
      return this.dig(relays, generation, nowSec, budget, signal);
    return "ok";
  }

  private async fetchSlice(
    relays: string[],
    since: number,
    until: number | undefined,
    nowSec: number,
    budget: BuzzBudget,
    signal: AbortSignal,
  ): Promise<{
    candidates: BuzzCandidate[];
    deleted: BuzzCandidate[];
    status: "ok" | "partial" | "failed";
  }> {
    const limits = budget.sliceLimits(relays.length);
    const reactions: { event: NostrEvent; relay: string }[] = [];
    const notes: { event: NostrEvent; relay: string }[] = [];
    const counts = { reactions: 0, noteIds: 0, succeeded: 0 };
    const targets = relays.map((url, index) => ({ url, index }));
    await runLimited(
      targets,
      BUZZ_FETCH_CONCURRENCY,
      async ({ url, index }) => {
        const limit = limits.reactions[index];
        const found = await oneShotQueryResult(
          url,
          { kinds: [7], since, ...(until === undefined ? {} : { until }), limit },
          BUZZ_QUERY_TIMEOUT_MS,
          limit,
          signal,
        );
        counts.reactions += found.events.length;
        if (!found.ok) return;
        const ids = [
          ...new Set(
            found.events
              .filter((ev) => ev.kind === 7)
              .map((ev) => reactionTargetId(ev))
              .filter((id): id is string => !!id && /^[0-9a-f]{64}$/.test(id)),
          ),
        ].slice(0, limits.noteIds[index]);
        counts.noteIds += ids.length;
        const chunks = Array.from({ length: Math.ceil(ids.length / BUZZ_NOTE_CHUNK) }, (_, i) =>
          ids.slice(i * BUZZ_NOTE_CHUNK, (i + 1) * BUZZ_NOTE_CHUNK),
        );
        const fetched = await chunks.reduce<Promise<NostrEvent[] | null>>(async (acc, chunk) => {
          const held = await acc;
          if (held === null) return null;
          const result = await oneShotQueryResult(
            url,
            { kinds: [1], ids: chunk },
            BUZZ_QUERY_TIMEOUT_MS,
            chunk.length,
            signal,
          );
          return result.ok ? [...held, ...result.events] : null;
        }, Promise.resolve([]));
        if (fetched === null) return;
        counts.succeeded += 1;
        reactions.push(
          ...found.events.filter((ev) => ev.kind === 7).map((event) => ({ event, relay: url })),
        );
        notes.push(...fetched.map((event) => ({ event, relay: url })));
      },
      signal,
    );
    budget.consume(counts.reactions, counts.noteIds);
    if (signal.aborted || counts.succeeded === 0)
      return { candidates: [], deleted: [], status: "failed" };
    const candidates = buildCandidates(reactions, notes, nowSec, BUZZ_MAX_WINDOW_SEC);
    const partial = counts.succeeded < relays.length;
    if (!candidates.length) return { candidates, deleted: [], status: partial ? "partial" : "ok" };
    const deletions: NostrEvent[] = [];
    const verified = new Set<string>();
    const deleteTargets = relays
      .map((url) => ({
        url,
        own: candidates.filter((candidate) => candidate.deliveredBy.includes(url)),
      }))
      .filter((target) => target.own.length > 0);
    await runLimited(
      deleteTargets,
      BUZZ_FETCH_CONCURRENCY,
      async ({ url, own }) => {
        const chunks = Array.from({ length: Math.ceil(own.length / BUZZ_NOTE_CHUNK) }, (_, i) =>
          own.slice(i * BUZZ_NOTE_CHUNK, (i + 1) * BUZZ_NOTE_CHUNK),
        );
        const relayOk = await chunks.reduce<Promise<boolean>>(async (acc, chunk) => {
          if (!(await acc)) return false;
          const ids = chunk.map((candidate) => candidate.event.id);
          const authors = [...new Set(chunk.map((candidate) => candidate.event.pubkey))];
          const result = await oneShotQueryResult(
            url,
            { kinds: [5], authors, "#e": ids, limit: ids.length * BUZZ_DELETIONS_PER_NOTE },
            BUZZ_QUERY_TIMEOUT_MS,
            ids.length * BUZZ_DELETIONS_PER_NOTE,
            signal,
          );
          deletions.push(...result.events);
          return result.ok;
        }, Promise.resolve(true));
        if (relayOk) verified.add(url);
      },
      signal,
    );
    const deleted = deletedCandidates(candidates, deletions);
    if (signal.aborted || verified.size === 0) return { candidates: [], deleted, status: "failed" };
    return {
      candidates: dropDeletedCandidates(candidates, deletions, verified),
      deleted,
      status: partial || verified.size < deleteTargets.length ? "partial" : "ok",
    };
  }
}
