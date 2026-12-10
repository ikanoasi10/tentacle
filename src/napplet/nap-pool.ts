import { NAP_PROFILE_CHUNK, REACTION_FETCH_LIMIT, REACTION_TARGET_DEBOUNCE_MS } from "../constants";
import { buildMainReqs, UNKNOWN_RELAY, type PoolLike, type RelayStatus } from "../core/pool";
import { normalizeRelayUrl } from "../core/text";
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
  onProfileSettled: () => void = () => {};
  onRelayList: (ev: NostrEvent) => void = () => {};
  onContacts: (ev: NostrEvent) => void = () => {};
  onReaction: (ev: NostrEvent) => void = () => {};
  onStatus: (url: string, s: RelayStatus) => void = () => {};

  private authors: string[] | null = null;
  private authorSet: Set<string> | null = null;
  private since = Math.floor(Date.now() / 1000);
  private sub: NappletOutboxSubscription | null = null;
  private started = false;
  private known = new Set<string>();
  private own = new Map<string, string>();
  private wantedProfiles = new Set<string>();
  private generation = 0;
  private reactionTargets: string[] = [];
  private reactionSub: NappletOutboxSubscription | null = null;
  private reactionTimer: number | undefined;

  constructor(private outbox: NappletOutbox | undefined) {}

  setRelays(urls: string[]): void {
    this.own = new Map(urls.map((u) => [normalizeRelayUrl(u) ?? u, u] as [string, string]));
    this.start();
  }

  statusOf(url: string): RelayStatus {
    return url === UNKNOWN_RELAY || this.known.has(url) ? "open" : "closed";
  }

  acceptsNote(pubkey: string): boolean {
    return this.authorSet === null || this.authorSet.has(pubkey);
  }

  setFeedAuthors(authors: string[] | null): void {
    const cur = this.authors;
    if (cur === authors) return;
    if (cur && authors && cur.length === authors.length && cur.every((a, i) => a === authors[i]))
      return;
    this.authors = authors ? [...authors] : null;
    this.authorSet = authors ? new Set(authors) : null;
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
        const result = await this.outbox!.query([{ kinds: [0, 10002], authors: chunk }], {
          authors: chunk,
        });
        if (gen !== this.generation) return;
        result.events.forEach((r) => {
          if (r.event.kind === 0) this.onProfile(r.event);
          else if (r.event.kind === 10002) this.onRelayList(r.event);
        });
        await run(tail);
      };
      await run(chunks);
      if (gen === this.generation) this.onProfileSettled();
    })();
  }

  wantContacts(pubkey: string): void {
    void this.queryLatest(3, pubkey).then((ev) => {
      if (ev) this.onContacts(ev);
    });
  }

  wantRelayList(pubkey: string): void {
    void this.queryLatest(10002, pubkey).then((ev) => {
      if (ev) this.onRelayList(ev);
    });
  }

  clearWants(): void {
    this.generation++;
    this.wantedProfiles.clear();
    this.setReactionTargets([]);
  }

  setReactionTargets(ids: string[]): void {
    const next = [...new Set(ids)].sort();
    if (
      next.length === this.reactionTargets.length &&
      next.every((id, i) => id === this.reactionTargets[i])
    )
      return;
    this.reactionTargets = next;
    window.clearTimeout(this.reactionTimer);
    this.reactionTimer = window.setTimeout(
      () => this.subscribeReactions(),
      REACTION_TARGET_DEBOUNCE_MS,
    );
  }

  private subscribeReactions(): void {
    this.reactionSub?.close();
    this.reactionSub = null;
    if (!this.outbox || !this.reactionTargets.length) return;
    const sub = this.outbox.subscribe([
      { kinds: [7], "#e": this.reactionTargets, since: Math.floor(Date.now() / 1000) },
    ]);
    sub.on("event", (result) => {
      if (result.event.kind === 7) this.onReaction(result.event);
    });
    this.reactionSub = sub;
  }

  async fetchReactions(eventId: string): Promise<NostrEvent[]> {
    if (!this.outbox) return [];
    const gen = this.generation;
    const result = await this.outbox.query([
      { kinds: [7], "#e": [eventId], limit: REACTION_FETCH_LIMIT },
    ]);
    if (gen !== this.generation) return [];
    const byId = new Map<string, NostrEvent>();
    result.events.forEach((r) => {
      if (r.event.kind === 7) byId.set(r.event.id, r.event);
    });
    return [...byId.values()].slice(0, REACTION_FETCH_LIMIT);
  }

  private async queryLatest(kind: number, pubkey: string): Promise<NostrEvent | null> {
    if (!this.outbox) return null;
    const gen = this.generation;
    const result = await this.outbox.query([{ kinds: [kind], authors: [pubkey], limit: 1 }], {
      authors: [pubkey],
    });
    if (gen !== this.generation) return null;
    return result.events.reduce<NostrEvent | null>(
      (best, r) => (!best || r.event.created_at > best.created_at ? r.event : best),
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
    const filters = buildMainReqs(this.authors, this.since).map((r) => r.filter) as NappletFilter[];
    const sub = this.outbox.subscribe(
      filters,
      this.authors?.length ? { authors: this.authors } : undefined,
    );
    sub.on("event", (result) => this.deliver(result));
    this.sub = sub;
  }

  private deliver(result: NappletRelayResult): void {
    const ev = result.event;
    if (ev.kind === 5) {
      ev.tags.forEach((t) => {
        if (t[0] === "e" && t[1]) this.onDelete(t[1], ev.pubkey);
      });
      return;
    }
    if (ev.kind !== 1) return;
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
