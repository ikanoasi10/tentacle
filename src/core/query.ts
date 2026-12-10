import {
  LOOKUP_CONCURRENCY,
  LOOKUP_RELAYS,
  OUTBOX_CONCURRENCY,
  OUTBOX_TOP_RELAYS,
  PROFILE_CHUNK,
  PROFILE_TIMEOUT_MS,
  REACTION_FETCH_LIMIT,
  REACTION_TIMEOUT_MS,
  RELAY_LIST_TIMEOUT_MS,
} from "../constants";
import { verifyEvent } from "nostr-tools/pure";
import { reactionTargetId } from "./reactions";
import { isNewerProfile, normalizedRelayUrls } from "./stores";
import { writeRelaysOf } from "./text";
import { type NostrEvent } from "../types";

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
  return all.reduce<NostrEvent | null>(
    (best, ev) =>
      !best ||
      ev.created_at > best.created_at ||
      (ev.created_at === best.created_at && ev.id < best.id)
        ? ev
        : best,
    null,
  );
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}

function openSocket(url: string): WebSocket | null {
  try {
    return new WebSocket(url);
  } catch {
    return null;
  }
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
  const ws = openSocket(url);
  if (!ws) return Promise.resolve([]);
  return new Promise((resolve) => {
    const events: NostrEvent[] = [];
    const state = { done: false, timer: 0 };
    const finish = () => {
      if (state.done) return;
      state.done = true;
      window.clearTimeout(state.timer);
      try {
        ws.close();
      } catch {}
      resolve(events);
    };
    state.timer = window.setTimeout(finish, timeoutMs);
    ws.onopen = () => ws.send(JSON.stringify(["REQ", "tentacle-oneshot", filter]));
    ws.onmessage = (msg) => {
      const parsed: unknown = parseJson(String(msg.data));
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
  const state = { i: 0 };
  const worker = async (): Promise<void> => {
    if (state.i >= items.length) return;
    const item = items[state.i++];
    await fn(item);
    await worker();
  };
  await Promise.all(
    Array.from({ length: Math.min(limit, Math.max(items.length, 1)) }, () => worker()),
  );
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
  const usable = new Map<string, string[]>(
    pubkeys.flatMap((pk) => {
      const c = cachedLists?.get(pk);
      return c?.fresh && c.relays.length ? [[pk, c.relays] as const] : [];
    }),
  );
  const needFetch = pubkeys.filter((pk) => !usable.has(pk));
  if (needFetch.length) {
    const latest = new Map<string, NostrEvent>();
    await runLimited(bootstrapUrls, OUTBOX_CONCURRENCY, async (url) => {
      const evs = await oneShotQuery(
        url,
        { kinds: [10002], authors: needFetch },
        RELAY_LIST_TIMEOUT_MS,
      );
      evs.forEach((ev) => {
        if (ev.kind !== 10002) return;
        const cur = latest.get(ev.pubkey);
        if (!cur || isNewerProfile(ev, { createdAt: cur.created_at, eventId: cur.id }))
          latest.set(ev.pubkey, ev);
      });
    });
    needFetch.forEach((pk) => {
      const list = latest.get(pk);
      if (list) {
        onList?.(list);
        const relays = normalizedRelayUrls(writeRelaysOf(list));
        if (relays.length) {
          usable.set(pk, relays);
          return;
        }
      }
      const stale = cachedLists?.get(pk);
      if (stale?.relays.length) usable.set(pk, stale.relays);
    });
  }
  const byRelay = new Map<string, string[]>();
  usable.forEach((relays, pk) => {
    relays.forEach((url) => {
      const arr = byRelay.get(url) ?? [];
      if (!arr.includes(pk)) arr.push(pk);
      byRelay.set(url, arr);
    });
  });
  const targets = [...byRelay.entries()]
    .sort((a, b) => b[1].length - a[1].length)
    .slice(0, OUTBOX_TOP_RELAYS);
  const counter = { profiles: 0 };
  await runLimited(targets, OUTBOX_CONCURRENCY, async ([url, authors]) => {
    const chunks = Array.from({ length: Math.ceil(authors.length / PROFILE_CHUNK) }, (_, i) =>
      authors.slice(i * PROFILE_CHUNK, (i + 1) * PROFILE_CHUNK),
    );
    const runChunks = async (rest: string[][]): Promise<void> => {
      const [chunk, ...tail] = rest;
      if (chunk === undefined) return;
      const evs = await oneShotQuery(url, { kinds: [0], authors: chunk }, PROFILE_TIMEOUT_MS);
      evs.forEach((ev) => {
        if (ev.kind !== 0) return;
        counter.profiles++;
        onProfile(ev);
      });
      await runChunks(tail);
    };
    await runChunks(chunks);
  });
  return { lists: usable.size, profiles: counter.profiles };
}

export async function fetchReactions(relays: string[], eventId: string): Promise<NostrEvent[]> {
  const byId = new Map<string, NostrEvent>();
  await runLimited(relays, OUTBOX_CONCURRENCY, async (url) => {
    const evs = await oneShotQuery(
      url,
      { kinds: [7], "#e": [eventId], limit: REACTION_FETCH_LIMIT },
      REACTION_TIMEOUT_MS,
    );
    evs.forEach((ev) => {
      if (ev.kind === 7 && reactionTargetId(ev) === eventId) byId.set(ev.id, ev);
    });
  });
  return [...byId.values()].slice(0, REACTION_FETCH_LIMIT);
}
