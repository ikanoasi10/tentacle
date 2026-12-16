import {
  KIND_CONTACTS,
  KIND_DELETE,
  KIND_NOTE,
  KIND_PROFILE,
  KIND_REACTION,
  KIND_RELAY_LIST,
  NAP_PROFILE_CHUNK,
  PROFILE_SETTLED_TIMEOUT_MS,
  REACTION_TARGET_DEBOUNCE_MS,
} from "../constants";
import {
  buildMainReqs,
  liveSubscriptionPlan,
  UNKNOWN_RELAY,
  type LiveFeedMode,
  type PoolLike,
  type RelayStatus,
} from "../core/pool";
import { isNewerReplaceable } from "../core/stores";
import { isExpiredAt, normalizeRelayUrl } from "../core/text";
import type { NostrEvent } from "../types";
import type {
  NappletFilter,
  NappletOutbox,
  NappletOutboxSubscription,
  NappletRelayResult,
} from "./types";

export class NapPool implements PoolLike {
  onEvent: (ev: NostrEvent, relay: string) => void = () => {};
  onDelete: (eventId: string, pubkey: string) => void = () => {};
  onProfile: (ev: NostrEvent) => void = () => {};
  onProfileSettled: (pubkeys: string[]) => void = () => {};
  onRelayList: (ev: NostrEvent) => void = () => {};
  onContacts: (ev: NostrEvent) => void = () => {};
  onReaction: (ev: NostrEvent) => void = () => {};
  onStatus: (url: string, s: RelayStatus) => void = () => {};

  private authorSet: Set<string> | null = null;
  private since = Math.floor(Date.now() / 1000);
  private sub: NappletOutboxSubscription | null = null;
  private started = false;
  private known = new Set<string>();
  private own = new Map<string, string>();
  private wantedProfiles = new Set<string>();
  private profileSettleTimers = new Set<ReturnType<typeof setTimeout>>();
  private generation = 0;
  private reactionTargets: string[] = [];
  private reactionSub: NappletOutboxSubscription | null = null;
  private reactionTimer: number | undefined;
  private liveMode: LiveFeedMode = "public";
  private liveDataSaver = false;

  private get plan() {
    return liveSubscriptionPlan(this.liveMode, this.liveDataSaver);
  }

  setLivePlan(mode: LiveFeedMode, dataSaver: boolean): void {
    // allow-comment
    // Buzz is not shown in the napplet, so a buzz plan must not
    // narrow the main subscription here: live notes are the only feed.
    const nextMode = mode === "buzz" ? "public" : mode;
    if (nextMode === this.liveMode && dataSaver === this.liveDataSaver) return;
    const prevReactions = this.plan.reactions;
    this.liveMode = nextMode;
    this.liveDataSaver = dataSaver;
    if (this.plan.reactions !== prevReactions) this.scheduleReactions();
  }

  constructor(private outbox: NappletOutbox | undefined) {}

  setRelays(urls: string[]): void {
    this.own = new Map(urls.map((u) => [normalizeRelayUrl(u) ?? u, u] as [string, string]));
    this.start();
  }

  stop(): void {
    this.started = false;
    this.generation++;
    this.wantedProfiles.clear();
    this.clearProfileSettleTimers();
    this.reactionTargets = [];
    this.since = Math.floor(Date.now() / 1000);
    this.sub?.close();
    this.sub = null;
    clearTimeout(this.reactionTimer);
    this.reactionSub?.close();
    this.reactionSub = null;
  }

  statusOf(url: string): RelayStatus {
    return url === UNKNOWN_RELAY || this.known.has(url) ? "open" : "closed";
  }

  acceptsNote(pubkey: string): boolean {
    return (
      this.plan.mainKinds.includes(KIND_NOTE) &&
      (this.authorSet === null || this.authorSet.has(pubkey))
    );
  }

  setFeedAuthors(authors: string[] | null): void {
    const next = authors ? new Set(authors) : null;
    if (
      (next === null && this.authorSet === null) ||
      (next !== null &&
        this.authorSet !== null &&
        next.size === this.authorSet.size &&
        [...next].every((a) => this.authorSet!.has(a)))
    )
      return;
    this.authorSet = next;
    if (this.started) this.subscribeMain();
  }

  wantProfiles(pubkeys: string[], force = false): void {
    if (!this.outbox) return;
    const fresh = pubkeys.filter((pk) => {
      if (force) return true;
      if (this.wantedProfiles.has(pk)) return false;
      this.wantedProfiles.add(pk);
      return true;
    });
    if (fresh.length === 0) return;
    const gen = this.generation;
    const chunks = Array.from({ length: Math.ceil(fresh.length / NAP_PROFILE_CHUNK) }, (_, i) =>
      fresh.slice(i * NAP_PROFILE_CHUNK, (i + 1) * NAP_PROFILE_CHUNK),
    );
    void (async () => {
      const run = async (rest: string[][]): Promise<void> => {
        const [chunk, ...tail] = rest;
        if (chunk === undefined) return;
        const settleState = { settled: false, clearDeadline: () => {} };
        const settle = () => {
          if (settleState.settled || gen !== this.generation) return;
          settleState.settled = true;
          chunk.forEach((pk) => this.wantedProfiles.delete(pk));
          this.onProfileSettled(chunk);
        };
        const deadline = new Promise<void>((resolve) => {
          const timer = setTimeout(() => {
            this.profileSettleTimers.delete(timer);
            settle();
            resolve();
          }, PROFILE_SETTLED_TIMEOUT_MS);
          this.profileSettleTimers.add(timer);
          settleState.clearDeadline = () => {
            clearTimeout(timer);
            this.profileSettleTimers.delete(timer);
          };
        });
        const queried = (async () => {
          try {
            const result = await this.outbox!.query(
              [{ kinds: [KIND_PROFILE, KIND_RELAY_LIST], authors: chunk }],
              {
                authors: chunk,
              },
            );
            if (gen !== this.generation) return;
            result.events.forEach((r) => {
              if (isExpiredAt(r.event, Date.now() / 1000)) return;
              if (r.event.kind === KIND_PROFILE) this.onProfile(r.event);
              else if (r.event.kind === KIND_RELAY_LIST) this.onRelayList(r.event);
            });
          } catch {
            // allow-comment
            // A failed query settles like an empty one: the miss is
            // recorded and a later arrival still overwrites it.
          } finally {
            settleState.clearDeadline();
            settle();
          }
        })();
        await Promise.race([queried, deadline]);
        if (gen !== this.generation) return;
        await run(tail);
      };
      await run(chunks);
    })();
  }

  wantContacts(pubkey: string): void {
    void this.queryLatest(KIND_CONTACTS, pubkey).then((ev) => {
      if (ev) this.onContacts(ev);
    });
  }

  wantRelayList(pubkey: string): void {
    void this.queryLatest(KIND_RELAY_LIST, pubkey).then((ev) => {
      if (ev) this.onRelayList(ev);
    });
  }

  clearWants(): void {
    this.generation++;
    this.wantedProfiles.clear();
    this.clearProfileSettleTimers();
    this.setReactionTargets([]);
  }

  private clearProfileSettleTimers(): void {
    this.profileSettleTimers.forEach((timer) => clearTimeout(timer));
    this.profileSettleTimers.clear();
  }

  setReactionTargets(ids: string[]): void {
    const next = [...new Set(ids)].sort();
    if (
      next.length === this.reactionTargets.length &&
      next.every((id, i) => id === this.reactionTargets[i])
    )
      return;
    this.reactionTargets = next;
    this.scheduleReactions();
  }

  private scheduleReactions(): void {
    clearTimeout(this.reactionTimer);
    this.reactionTimer = setTimeout(() => this.subscribeReactions(), REACTION_TARGET_DEBOUNCE_MS);
  }

  private subscribeReactions(): void {
    this.reactionSub?.close();
    this.reactionSub = null;
    if (!this.outbox || !this.plan.reactions || !this.reactionTargets.length) return;
    const sub = this.outbox.subscribe([
      { kinds: [KIND_REACTION], "#e": this.reactionTargets, since: Math.floor(Date.now() / 1000) },
    ]);
    sub.on("event", (result) => {
      if (result.event.kind === KIND_REACTION && !isExpiredAt(result.event, Date.now() / 1000))
        this.onReaction(result.event);
    });
    this.reactionSub = sub;
  }

  private async queryLatest(kind: number, pubkey: string): Promise<NostrEvent | null> {
    if (!this.outbox) return null;
    const gen = this.generation;
    const result = await this.outbox.query([{ kinds: [kind], authors: [pubkey], limit: 1 }], {
      authors: [pubkey],
    });
    if (gen !== this.generation) return null;
    return result.events.reduce<NostrEvent | null>(
      (best, r) =>
        !isExpiredAt(r.event, Date.now() / 1000) &&
        isNewerReplaceable(
          r.event,
          best ? { createdAt: best.created_at, eventId: best.id } : undefined,
        )
          ? r.event
          : best,
      null,
    );
  }

  private start(): void {
    if (this.started) return;
    this.started = true;
    this.subscribeMain();
  }

  private subscribeMain(): void {
    this.sub?.close();
    this.sub = null;
    if (!this.outbox) return;
    const authors = this.authorSet ? [...this.authorSet] : null;
    const filters = buildMainReqs(authors, this.since, this.plan.mainKinds).map(
      (r) => r.filter,
    ) as NappletFilter[];
    const sub = this.outbox.subscribe(filters, authors?.length ? { authors } : undefined);
    sub.on("event", (result) => this.deliver(result));
    this.sub = sub;
  }

  private deliver(result: NappletRelayResult): void {
    const ev = result.event;
    if (isExpiredAt(ev, Date.now() / 1000)) return;
    if (ev.kind === KIND_DELETE) {
      ev.tags.forEach((t) => {
        if (t[0] === "e" && t[1]) this.onDelete(t[1], ev.pubkey);
      });
      return;
    }
    if (ev.kind !== KIND_NOTE) return;
    const hints = [...new Set(result.sidecar?.relayHints ?? [])];
    const mine = hints
      .map((u) => this.own.get(normalizeRelayUrl(u) ?? u))
      .filter((u): u is string => u !== undefined);
    if (mine.length === 0) {
      this.onEvent(ev, UNKNOWN_RELAY);
      return;
    }
    mine.forEach((url) => {
      if (!this.known.has(url)) {
        this.known.add(url);
        this.onStatus(url, "open");
      }
      this.onEvent(ev, url);
    });
  }
}
