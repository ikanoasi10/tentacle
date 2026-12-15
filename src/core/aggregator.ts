import {
  AGGREGATION_WINDOW_MS,
  HOLD_MAX_MS,
  LINES_MS,
  MAX_CARDS,
  QUEUE_MAX,
  RELEASED_CAP,
  RELEASED_EVICT_BATCH,
  TOMBSTONE_CAP,
} from "../constants";
import { holdMsForLength, readableLength } from "./text";
import { type NostrEvent, type ShowItem } from "../types";

export function staleLimitMs(item: ShowItem, windowMs: number): number {
  const ownLifetime =
    LINES_MS + holdMsForLength(readableLength(item.event.content, item.event.tags, () => null));
  const queueWait = Math.ceil(QUEUE_MAX / MAX_CARDS) * (LINES_MS + HOLD_MAX_MS);
  return windowMs + ownLifetime + queueWait;
}

export class Aggregator {
  private pending = new Map<
    string,
    { event: NostrEvent; deliveredBy: Set<string>; timer: number }
  >();
  private queue: ShowItem[] = [];
  private queued = new Map<string, ShowItem>();
  private released = new Set<string>();
  private tombstones = new Map<string, string>();

  onShow: (item: ShowItem) => void = () => {};
  onExtraCopy: (eventId: string, relay: string) => void = () => {};
  onQueueChanged: () => void = () => {};
  onDrop: (id: string) => void = () => {};
  canShow: () => boolean = () => true;
  allowStale = false;

  queuedIds(): string[] {
    return this.queue.map((item) => item.event.id);
  }

  constructor(private windowMs = AGGREGATION_WINDOW_MS) {}

  push(ev: NostrEvent, relay: string) {
    const tomb = this.tombstones.get(ev.id);
    if (tomb !== undefined) {
      if (tomb === ev.pubkey) return;
      this.tombstones.delete(ev.id);
    }
    if (this.released.has(ev.id)) {
      const waiting = this.queued.get(ev.id);
      if (waiting) {
        if (!waiting.deliveredBy.includes(relay)) waiting.deliveredBy.push(relay);
        return;
      }
      this.onExtraCopy(ev.id, relay);
      return;
    }
    const cur = this.pending.get(ev.id);
    if (cur) {
      cur.deliveredBy.add(relay);
      return;
    }
    const entry = {
      event: ev,
      deliveredBy: new Set<string>([relay]),
      timer: window.setTimeout(() => this.release(ev.id), this.windowMs),
    };
    this.pending.set(ev.id, entry);
  }

  replay(ev: NostrEvent, relays: string[]): boolean {
    if (relays.length === 0) return false;
    if (this.tombstones.get(ev.id) === ev.pubkey) return false;
    if (this.pending.has(ev.id) || this.queued.has(ev.id)) return false;
    this.released.delete(ev.id);
    relays.forEach((relay) => this.push(ev, relay));
    return true;
  }

  private release(id: string) {
    const entry = this.pending.get(id);
    if (!entry) return;
    this.pending.delete(id);
    this.released.add(id);
    if (this.released.size > RELEASED_CAP) {
      [...this.released].slice(0, RELEASED_EVICT_BATCH).forEach((id) => this.released.delete(id));
    }
    const item: ShowItem = { event: entry.event, deliveredBy: [...entry.deliveredBy] };
    this.queue.push(item);
    this.queued.set(id, item);
    if (this.queue.length > QUEUE_MAX) {
      const dropped = this.queue.splice(0, this.queue.length - QUEUE_MAX);
      dropped.forEach((d) => {
        this.queued.delete(d.event.id);
        this.onDrop(d.event.id);
      });
    }
    this.onQueueChanged();
    this.drain();
  }

  drain() {
    const item = this.queue[0];
    if (!item || !this.canShow()) return;
    this.queue.shift();
    this.queued.delete(item.event.id);
    this.onQueueChanged();
    if (
      this.allowStale ||
      Date.now() - item.event.created_at * 1000 <= staleLimitMs(item, this.windowMs)
    )
      this.onShow(item);
    else this.onDrop(item.event.id);
    this.drain();
  }

  retract(id: string, pubkey: string): boolean {
    const entry = this.pending.get(id);
    if (entry) {
      if (entry.event.pubkey !== pubkey) return false;
      window.clearTimeout(entry.timer);
      this.pending.delete(id);
      this.addTombstone(id, pubkey);
      this.onDrop(id);
      return false;
    }
    const waiting = this.queued.get(id);
    if (waiting) {
      if (waiting.event.pubkey !== pubkey) return false;
      this.queue = this.queue.filter((i) => i.event.id !== id);
      this.queued.delete(id);
      this.addTombstone(id, pubkey);
      this.onDrop(id);
      return false;
    }
    this.addTombstone(id, pubkey);
    return this.released.has(id);
  }

  private addTombstone(id: string, pubkey: string) {
    this.tombstones.delete(id);
    this.tombstones.set(id, pubkey);
    const trim = (): void => {
      if (this.tombstones.size <= TOMBSTONE_CAP) return;
      const oldest = this.tombstones.keys().next().value as string;
      this.tombstones.delete(oldest);
      trim();
    };
    trim();
  }

  removeRelay(url: string) {
    const dropped: string[] = [];
    this.pending.forEach((entry, id) => {
      entry.deliveredBy.delete(url);
      if (entry.deliveredBy.size === 0) {
        window.clearTimeout(entry.timer);
        this.pending.delete(id);
        dropped.push(id);
      }
    });
    this.queue = this.queue.filter((item) => {
      item.deliveredBy = item.deliveredBy.filter((r) => r !== url);
      if (item.deliveredBy.length > 0) return true;
      this.queued.delete(item.event.id);
      dropped.push(item.event.id);
      return false;
    });
    dropped.forEach((id) => this.onDrop(id));
  }

  dropBacklog() {
    const dropped = [
      ...new Set([...this.pending.keys(), ...this.queue.map((item) => item.event.id)]),
    ];
    this.pending.forEach((entry) => window.clearTimeout(entry.timer));
    this.pending.clear();
    this.queue = [];
    this.queued.clear();
    dropped.forEach((id) => this.onDrop(id));
  }
}
