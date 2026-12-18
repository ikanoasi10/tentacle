import { oneShotQueryResult, runLimited } from "../../core/query";
import {
  buildCandidates,
  deletedCandidates,
  dropDeletedCandidates,
  BuzzBudget,
  BuzzQueue,
  type BuzzCandidate,
  type BuzzWindowStep,
} from "../../core/buzz";
import { reactionTargetId } from "../../core/reactions";
import {
  buzzDripDelayMs,
  buzzFetchSteps,
  buzzSessionReducer,
  initialBuzzSession,
  type BuzzSession,
  type BuzzSessionAction,
} from "../../core/buzz-session";
import type { Aggregator } from "../../core/aggregator";
import type { EventBody } from "../../types";
import type { CardStage } from "../cards/cards";
import { feedMode, onRelays, type ViewerState } from "../state";
import {
  BUZZ_BACKFILL_BELOW,
  BUZZ_BUSY_RETRY_MS,
  BUZZ_CHUNK_CONCURRENCY,
  BUZZ_DELETIONS_PER_NOTE,
  BUZZ_DRIP_MS,
  BUZZ_EMPTY_MIN_WAIT_MS,
  BUZZ_FETCH_CONCURRENCY,
  BUZZ_FETCHING_POLL_MS,
  BUZZ_KICK_MS,
  BUZZ_MAX_CARDS,
  BUZZ_MAX_WINDOW_SEC,
  BUZZ_NO_RELAY_POLL_MS,
  BUZZ_NOTE_CHUNK,
  BUZZ_QUERY_TIMEOUT_MS,
  BUZZ_REFETCH_AFTER_MS,
  BUZZ_REFETCH_AFTER_SAVER_MS,
  MAX_CARDS,
} from "../../constants";
import { cancelTimeout, scheduleTimeout } from "../../core/schedule";

interface BuzzDeps {
  settings: ViewerState;
  live: () => boolean;
  buzzEnabled: () => boolean;
  aggregator: Aggregator;
  cardStage: () => CardStage;
  ensureProfile: (pubkey: string) => Promise<void>;
  syncLivePlan: () => void;
  onBusy: (busy: boolean) => void;
}

export class BuzzControl {
  private session: BuzzSession = initialBuzzSession();
  private queue = new BuzzQueue();
  private timer = 0;
  private abort: AbortController | null = null;

  private dispatch(action: BuzzSessionAction) {
    this.session = buzzSessionReducer(this.session, action);
  }

  private clearTimer() {
    cancelTimeout(this.timer);
    this.timer = 0;
  }

  constructor(private deps: BuzzDeps) {}

  maxCards(): number {
    return this.active() ? BUZZ_MAX_CARDS : MAX_CARDS;
  }

  forgetDeleted(id: string, pubkey: string): void {
    const wasReserved = this.queue.forgetId(id, pubkey);
    if (wasReserved && this.active()) this.kick();
  }

  onDropped(id: string): void {
    if (this.queue.reject(id) && this.active()) this.kick();
  }

  reservation(id: string): { queue: BuzzQueue; reserved: BuzzCandidate | null } {
    const queue = this.queue;
    const pending = queue.pending();
    return { queue, reserved: pending?.event.id === id ? pending : null };
  }

  onShown(
    token: { queue: BuzzQueue; reserved: BuzzCandidate | null },
    shown: boolean,
    scheduleReactions: (events: EventBody[]) => void,
  ): void {
    const { queue, reserved } = token;
    if (!reserved || this.queue !== queue) return;
    if (shown) {
      queue.confirm(reserved.event.id);
      if (!this.deps.settings.dataSaver) scheduleReactions(reserved.reactionEvents);
    } else if (queue.reject(reserved.event.id) && this.active()) {
      this.kick();
    }
  }

  private kick() {
    this.clearTimer();
    this.schedule(BUZZ_KICK_MS);
  }

  active(): boolean {
    return this.deps.live() && feedMode(this.deps.settings, this.deps.buzzEnabled()) === "buzz";
  }

  cancelFetch() {
    this.abort?.abort();
    this.abort = null;
    this.dispatch({ type: "cancelFetch" });
  }

  reset(relayKey: string, lastDripAt = this.session.lastDripAt) {
    if (this.queue.pending()) this.deps.aggregator.dropBacklog();
    this.clearTimer();
    this.abort?.abort();
    this.abort = null;
    this.queue = new BuzzQueue();
    this.dispatch({ type: "reset", relayKey, lastDripAt });
  }

  leave() {
    this.deps.onBusy(false);
    this.cancelFetch();
    const pending = this.queue.pending();
    if (pending) this.deps.aggregator.dropBacklog();
    this.clearTimer();
    if (pending) this.queue.reject(pending.event.id);
  }

  private refetchAfterMs(): number {
    return this.deps.settings.dataSaver ? BUZZ_REFETCH_AFTER_SAVER_MS : BUZZ_REFETCH_AFTER_MS;
  }

  sync() {
    this.deps.syncLivePlan();
    const relayKey = [...onRelays(this.deps.settings)].sort().join("\n");
    if (relayKey !== this.session.relayKey) this.reset(relayKey);
    if (!this.active()) {
      this.leave();
      return;
    }
    this.maybeFetch();
    this.schedule(buzzDripDelayMs(this.session, BUZZ_DRIP_MS, Date.now()));
  }

  private schedule(delayMs: number) {
    if (!this.active() || this.timer) return;
    this.timer = scheduleTimeout(() => {
      this.timer = 0;
      this.drip();
    }, delayMs);
  }

  private reschedule() {
    this.clearTimer();
    this.schedule(buzzDripDelayMs(this.session, BUZZ_DRIP_MS, Date.now()));
  }

  private drip() {
    if (!this.active()) return;
    this.maybeFetch();
    if (!onRelays(this.deps.settings).length) {
      this.schedule(BUZZ_NO_RELAY_POLL_MS);
      return;
    }
    if (
      this.deps.cardStage().activeCount() >= BUZZ_MAX_CARDS ||
      this.deps.aggregator.queuedIds().length > 0 ||
      this.queue.pending()
    ) {
      this.schedule(BUZZ_BUSY_RETRY_MS);
      return;
    }
    const nowSec = Math.floor(Date.now() / 1000);
    this.queue.prune(nowSec);
    const exclude = new Set([
      ...this.deps.cardStage().displayedIds(),
      ...this.deps.aggregator.queuedIds(),
    ]);
    const item = this.queue.next(nowSec, exclude);
    if (!item) {
      this.maybeFetch();
      this.schedule(
        this.queue.total(nowSec) > 0
          ? BUZZ_BUSY_RETRY_MS
          : this.session.fetching
            ? BUZZ_FETCHING_POLL_MS
            : Math.max(
                this.session.failures > 0
                  ? 0
                  : this.session.lastFetchAt + this.refetchAfterMs() - Date.now(),
                this.session.retryAt - Date.now(),
                BUZZ_EMPTY_MIN_WAIT_MS,
              ),
      );
      return;
    }
    const relays = item.deliveredBy.filter((url) => onRelays(this.deps.settings).includes(url));
    if (!relays.length || item.event.created_at < nowSec - BUZZ_MAX_WINDOW_SEC) {
      this.queue.forget(item.event.id);
      this.drip();
      return;
    }
    if (!this.deps.aggregator.replay(item.event, relays)) {
      this.queue.forget(item.event.id);
      this.drip();
      return;
    }
    void this.deps.ensureProfile(item.event.pubkey);
    this.dispatch({ type: "dripped", at: Date.now() });
    this.maybeFetch();
    this.schedule(BUZZ_DRIP_MS);
  }

  private maybeFetch(): boolean {
    if (!this.active() || this.session.fetching) return false;
    if (Date.now() < this.session.retryAt) return false;
    const relays = onRelays(this.deps.settings);
    if (!relays.length) return false;
    const nowSec = Math.floor(Date.now() / 1000);
    this.queue.prune(nowSec);
    if (this.queue.remaining(nowSec) >= BUZZ_BACKFILL_BELOW) return false;
    if (
      this.session.failures === 0 &&
      this.session.windowSec >= BUZZ_MAX_WINDOW_SEC &&
      Date.now() - this.session.lastFetchAt < this.refetchAfterMs()
    )
      return false;
    void this.fetch(relays);
    return true;
  }

  private async fetch(relays: string[]) {
    const generation = this.session.generation;
    const controller = new AbortController();
    const nowSec = Math.floor(Date.now() / 1000);
    this.abort = controller;
    this.dispatch({ type: "fetchStarted" });
    this.deps.onBusy(this.queue.total(nowSec) === 0);
    const state = { outcome: "failed" as "ok" | "partial" | "failed" | "stale" };
    try {
      const budget = new BuzzBudget(!!this.deps.settings.dataSaver);
      state.outcome = await this.dig(relays, generation, nowSec, budget, controller.signal);
    } catch {
      state.outcome = controller.signal.aborted ? "stale" : "failed";
    } finally {
      if (this.abort === controller) this.abort = null;
      this.dispatch({ type: "fetchSettled" });
      this.deps.onBusy(false);
      if (generation !== this.session.generation || state.outcome === "stale") {
        if (this.active()) this.maybeFetch();
      } else if (state.outcome === "ok") {
        this.dispatch({ type: "fetchOk" });
        if (this.active()) this.reschedule();
      } else if (this.active()) {
        this.dispatch({ type: "fetchFailed", at: Date.now() });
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
    steps: BuzzWindowStep[] = buzzFetchSteps(
      this.session.windowSec,
      nowSec,
      Math.floor(this.session.watermarkAt / 1000),
    ),
  ): Promise<"ok" | "partial" | "failed" | "stale"> {
    const [step, ...rest] = steps;
    if (!step) return "ok";
    const slice = await this.fetchSlice(
      relays,
      step.sinceSec,
      step.untilSec,
      nowSec,
      budget,
      signal,
    );
    if (signal.aborted || generation !== this.session.generation) return "stale";
    const wasReserved = slice.deleted
      .map((candidate) => {
        const reserved = this.queue.forgetId(candidate.event.id, candidate.event.pubkey);
        if (this.deps.aggregator.retract(candidate.event.id, candidate.event.pubkey))
          this.deps.cardStage().splat(candidate.event.id, candidate.event.pubkey);
        return reserved;
      })
      .some(Boolean);
    if (slice.status === "failed") return "failed";
    this.queue.merge(slice.candidates, nowSec);
    this.dispatch({
      type: "windowAdvanced",
      windowSec: step.nextWindowSec,
      at: Date.now(),
    });
    if (slice.status === "ok" && step.untilSec === undefined)
      this.dispatch({ type: "watermarkAdvanced", at: nowSec * 1000 });
    this.queue.prune(nowSec);
    if (this.queue.total(nowSec) > 0) this.deps.onBusy(false);
    if (this.active()) this.reschedule();
    if (wasReserved && this.active()) {
      this.kick();
    }
    if (slice.status === "partial") return "partial";
    if (rest.length && this.queue.remaining(nowSec) < BUZZ_BACKFILL_BELOW)
      return this.dig(relays, generation, nowSec, budget, signal, rest);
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
    const reactions: { event: EventBody; relay: string }[] = [];
    const notes: { event: EventBody; relay: string }[] = [];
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
        const fetchedParts: (EventBody[] | null)[] = chunks.map(() => null);
        const noteChunkFailed = { value: false };
        await runLimited(
          chunks.map((chunk, chunkIndex) => ({ chunk, chunkIndex })),
          BUZZ_CHUNK_CONCURRENCY,
          async ({ chunk, chunkIndex }) => {
            if (noteChunkFailed.value) return;
            const result = await oneShotQueryResult(
              url,
              { kinds: [1], ids: chunk },
              BUZZ_QUERY_TIMEOUT_MS,
              chunk.length,
              signal,
            );
            if (!result.ok) noteChunkFailed.value = true;
            fetchedParts[chunkIndex] = result.ok ? result.events : null;
          },
          signal,
        );
        const fetched = fetchedParts.some((part) => part === null)
          ? null
          : fetchedParts.flatMap((part) => part ?? []);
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
    const deletions: EventBody[] = [];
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
        const chunkOk: boolean[] = chunks.map(() => false);
        const deletionChunkFailed = { value: false };
        await runLimited(
          chunks.map((chunk, chunkIndex) => ({ chunk, chunkIndex })),
          BUZZ_CHUNK_CONCURRENCY,
          async ({ chunk, chunkIndex }) => {
            if (deletionChunkFailed.value) return;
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
            if (!result.ok) deletionChunkFailed.value = true;
            chunkOk[chunkIndex] = result.ok;
          },
          signal,
        );
        const relayOk = chunkOk.every(Boolean);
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
