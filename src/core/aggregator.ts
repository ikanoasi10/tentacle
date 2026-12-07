import {
  AGGREGATION_WINDOW_MS,
  HOLD_MAX_MS,
  LINES_MS,
  MAX_CARDS,
  QUEUE_MAX,
  SHOWN_CAP,
  SHOWN_EVICT_BATCH,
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
  private pending = new Map<string, { event: NostrEvent; relays: Set<string>; timer: number }>();
  private queue: ShowItem[] = [];
  private queued = new Map<string, ShowItem>();
  private shown = new Set<string>();
  private tombstones = new Map<string, string>();

  onShow: (item: ShowItem) => void = () => {};
  onExtraCopy: (eventId: string, relay: string) => void = () => {};
  canShow: () => boolean = () => true;

  constructor(private windowMs = AGGREGATION_WINDOW_MS) {}

  push(ev: NostrEvent, relay: string) {
    const tomb = this.tombstones.get(ev.id);
    if (tomb !== undefined) {
      if (tomb === ev.pubkey) return;
      this.tombstones.delete(ev.id);
    }
    if (this.shown.has(ev.id)) {
      const waiting = this.queued.get(ev.id);
      if (waiting) {
        if (!waiting.relays.includes(relay)) waiting.relays.push(relay);
        return;
      }
      this.onExtraCopy(ev.id, relay);
      return;
    }
    const cur = this.pending.get(ev.id);
    if (cur) {
      cur.relays.add(relay);
      return;
    }
    const entry = {
      event: ev,
      relays: new Set<string>([relay]),
      timer: window.setTimeout(() => this.release(ev.id), this.windowMs),
    };
    this.pending.set(ev.id, entry);
  }

  private release(id: string) {
    const entry = this.pending.get(id);
    if (!entry) return;
    this.pending.delete(id);
    this.shown.add(id);
    if (this.shown.size > SHOWN_CAP) {
      const it = this.shown.values();
      for (let i = 0; i < SHOWN_EVICT_BATCH; i++) this.shown.delete(it.next().value as string);
    }
    const item: ShowItem = { event: entry.event, relays: [...entry.relays] };
    this.queue.push(item);
    this.queued.set(id, item);
    if (this.queue.length > QUEUE_MAX) {
      const dropped = this.queue.splice(0, this.queue.length - QUEUE_MAX);
      for (const d of dropped) this.queued.delete(d.event.id);
    }
    this.drain();
  }

  drain() {
    while (this.queue.length > 0 && this.canShow()) {
      const item = this.queue.shift() as ShowItem;
      this.queued.delete(item.event.id);
      if (Date.now() - item.event.created_at * 1000 > staleLimitMs(item, this.windowMs)) continue;
      this.onShow(item);
    }
  }

  retract(id: string, pubkey: string): boolean {
    const entry = this.pending.get(id);
    if (entry) {
      if (entry.event.pubkey !== pubkey) return false;
      window.clearTimeout(entry.timer);
      this.pending.delete(id);
      this.addTombstone(id, pubkey);
      return false;
    }
    const waiting = this.queued.get(id);
    if (waiting) {
      if (waiting.event.pubkey !== pubkey) return false;
      this.queue = this.queue.filter((i) => i.event.id !== id);
      this.queued.delete(id);
      this.addTombstone(id, pubkey);
      return false;
    }
    this.addTombstone(id, pubkey);
    return this.shown.has(id);
  }

  private addTombstone(id: string, pubkey: string) {
    this.tombstones.delete(id);
    this.tombstones.set(id, pubkey);
    while (this.tombstones.size > TOMBSTONE_CAP) {
      const oldest = this.tombstones.keys().next().value as string;
      this.tombstones.delete(oldest);
    }
  }

  removeRelay(url: string) {
    for (const [id, entry] of this.pending) {
      entry.relays.delete(url);
      if (entry.relays.size === 0) {
        window.clearTimeout(entry.timer);
        this.pending.delete(id);
      }
    }
    const kept: ShowItem[] = [];
    for (const item of this.queue) {
      item.relays = item.relays.filter((r) => r !== url);
      if (item.relays.length > 0) kept.push(item);
      else this.queued.delete(item.event.id);
    }
    this.queue = kept;
  }

  dropBacklog() {
    for (const entry of this.pending.values()) window.clearTimeout(entry.timer);
    this.pending.clear();
    this.queue = [];
    this.queued.clear();
  }
}
