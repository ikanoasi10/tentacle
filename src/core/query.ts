import {
  LOOKUP_CONCURRENCY,
  OUTBOX_CONCURRENCY,
  OUTBOX_TOP_RELAYS,
  PROFILE_CHUNK,
  PROFILE_TIMEOUT_MS,
  RELAY_LIST_TIMEOUT_MS,
} from "../constants";
import { verifyEvent } from "nostr-tools/pure";
import { isNewerProfile, normalizedRelayUrls } from "./stores";
import { writeRelaysOf } from "./text";
import { type NostrEvent } from "../types";

export const LOOKUP_RELAYS = [
  "wss://purplepag.es",
  "wss://user.kindpag.es",
  "wss://indexer.coracle.social",
];

async function fetchLatestViaLookup(
  kind: number,
  pubkey: string,
  relays: string[],
): Promise<NostrEvent | null> {
  const all: NostrEvent[] = [];
  await runLimited(relays, LOOKUP_CONCURRENCY, async (url) => {
    all.push(
      ...(await oneShotQuery(url, { kinds: [kind], authors: [pubkey] }, RELAY_LIST_TIMEOUT_MS)),
    );
  });
  let best: NostrEvent | null = null;
  for (const ev of all) {
    if (
      !best ||
      ev.created_at > best.created_at ||
      (ev.created_at === best.created_at && ev.id < best.id)
    )
      best = ev;
  }
  return best;
}

export function fetchRelayListViaLookup(
  pubkey: string,
  relays: string[] = LOOKUP_RELAYS,
): Promise<NostrEvent | null> {
  return fetchLatestViaLookup(10002, pubkey, relays);
}

export function fetchContactsViaLookup(
  pubkey: string,
  relays: string[] = LOOKUP_RELAYS,
): Promise<NostrEvent | null> {
  return fetchLatestViaLookup(3, pubkey, relays);
}

function oneShotQuery(
  url: string,
  filter: Record<string, unknown>,
  timeoutMs: number,
): Promise<NostrEvent[]> {
  return new Promise((resolve) => {
    let ws: WebSocket;
    try {
      ws = new WebSocket(url);
    } catch {
      resolve([]);
      return;
    }
    const events: NostrEvent[] = [];
    let done = false;
    let timer = 0;
    const finish = () => {
      if (done) return;
      done = true;
      window.clearTimeout(timer);
      try {
        ws.close();
      } catch {}
      resolve(events);
    };
    timer = window.setTimeout(finish, timeoutMs);
    ws.onopen = () => ws.send(JSON.stringify(["REQ", "tentacle-oneshot", filter]));
    ws.onmessage = (msg) => {
      let parsed: unknown[];
      try {
        parsed = JSON.parse(String(msg.data));
      } catch {
        return;
      }
      if (!Array.isArray(parsed)) return;
      if (parsed[0] === "EVENT" && parsed[2] && typeof parsed[2] === "object") {
        const ev = parsed[2] as NostrEvent;
        try {
          if (verifyEvent(ev)) events.push(ev);
        } catch {}
      } else if (parsed[0] === "EOSE" || parsed[0] === "CLOSED") {
        finish();
      }
    };
    ws.onerror = () => finish();
    ws.onclose = () => finish();
  });
}

async function runLimited<T>(
  items: T[],
  limit: number,
  fn: (item: T) => Promise<void>,
): Promise<void> {
  let i = 0;
  const workers = Array.from({ length: Math.min(limit, Math.max(items.length, 1)) }, async () => {
    while (i < items.length) {
      const item = items[i++];
      await fn(item);
    }
  });
  await Promise.all(workers);
}

export interface OutboxFetchResult {
  lists: number;
  profiles: number;
}

export async function fetchProfilesViaOutbox(
  bootstrapUrls: string[],
  pubkeys: string[],
  onProfile: (ev: NostrEvent) => void,
  cachedLists?: Map<string, { relays: string[]; fresh: boolean }>,
  onList?: (ev: NostrEvent) => void,
): Promise<OutboxFetchResult> {
  const usable = new Map<string, string[]>();
  const needFetch: string[] = [];
  for (const pk of pubkeys) {
    const c = cachedLists?.get(pk);
    if (c?.fresh && c.relays.length) usable.set(pk, c.relays);
    else needFetch.push(pk);
  }
  if (needFetch.length) {
    const latest = new Map<string, NostrEvent>();
    await runLimited(bootstrapUrls, OUTBOX_CONCURRENCY, async (url) => {
      const evs = await oneShotQuery(
        url,
        { kinds: [10002], authors: needFetch },
        RELAY_LIST_TIMEOUT_MS,
      );
      for (const ev of evs) {
        if (ev.kind !== 10002) continue;
        const cur = latest.get(ev.pubkey);
        if (!cur || isNewerProfile(ev, { createdAt: cur.created_at, eventId: cur.id }))
          latest.set(ev.pubkey, ev);
      }
    });
    for (const pk of needFetch) {
      const list = latest.get(pk);
      if (list) {
        onList?.(list);
        const relays = normalizedRelayUrls(writeRelaysOf(list));
        if (relays.length) {
          usable.set(pk, relays);
          continue;
        }
      }
      const stale = cachedLists?.get(pk);
      if (stale?.relays.length) usable.set(pk, stale.relays);
    }
  }
  const byRelay = new Map<string, string[]>();
  for (const [pk, relays] of usable) {
    for (const url of relays) {
      const arr = byRelay.get(url) ?? [];
      if (!arr.includes(pk)) arr.push(pk);
      byRelay.set(url, arr);
    }
  }
  const targets = [...byRelay.entries()]
    .sort((a, b) => b[1].length - a[1].length)
    .slice(0, OUTBOX_TOP_RELAYS);
  let profiles = 0;
  await runLimited(targets, OUTBOX_CONCURRENCY, async ([url, authors]) => {
    for (let i = 0; i < authors.length; i += PROFILE_CHUNK) {
      const evs = await oneShotQuery(
        url,
        { kinds: [0], authors: authors.slice(i, i + PROFILE_CHUNK) },
        PROFILE_TIMEOUT_MS,
      );
      for (const ev of evs) {
        if (ev.kind !== 0) continue;
        profiles++;
        onProfile(ev);
      }
    }
  });
  return { lists: usable.size, profiles };
}
