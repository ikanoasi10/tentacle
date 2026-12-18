import {
  LOOKUP_CONCURRENCY,
  LOOKUP_RELAYS,
  OUTBOX_CONCURRENCY,
  OUTBOX_TOP_RELAYS,
  PROFILE_CHUNK,
  PROFILE_TIMEOUT_MS,
  RELAY_LIST_TIMEOUT_MS,
} from "../constants";
import { sharedVerified } from "./verified";
import { isNewerReplaceable, normalizedRelayUrls } from "./stores";
import { isExpiredAt, isLocalRelayUrl, writeRelaysOf } from "./text";
import { type NostrEvent } from "../types";
import { cancelTimeout, scheduleTimeout } from "./schedule";
import { finalizeEvent, generateSecretKey } from "nostr-tools/pure";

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
  return all
    .filter((ev) => ev.kind === kind && ev.pubkey === pubkey)
    .reduce<NostrEvent | null>(
      (best, ev) =>
        isNewerReplaceable(ev, best ? { createdAt: best.created_at, eventId: best.id } : undefined)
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

export type OneShotFailure = "auth" | "closed" | "error" | "timeout" | "aborted" | "invalid";

export interface OneShotResult {
  events: NostrEvent[];
  ok: boolean;
  failure?: OneShotFailure;
}

export function oneShotQueryResult(
  url: string,
  filter: Record<string, unknown>,
  timeoutMs: number,
  maxEvents?: number,
  signal?: AbortSignal,
  options?: { auth?: boolean },
): Promise<OneShotResult> {
  if (maxEvents !== undefined && maxEvents <= 0) return Promise.resolve({ events: [], ok: true });
  if (signal?.aborted) return Promise.resolve({ events: [], ok: false, failure: "aborted" });
  const ws = openSocket(url);
  if (!ws) return Promise.resolve({ events: [], ok: false, failure: "invalid" });
  return new Promise((resolve) => {
    const events: NostrEvent[] = [];
    const state = {
      done: false,
      timer: 0,
      auth: false,
      authId: "",
      authed: false,
      challenge: null as string | null,
    };
    const finish = (ok: boolean, failure?: OneShotFailure) => {
      if (state.done) return;
      state.done = true;
      cancelTimeout(state.timer);
      signal?.removeEventListener("abort", onAbort);
      try {
        ws.close();
      } catch {}
      resolve(failure === undefined ? { events, ok } : { events, ok, failure });
    };
    const onAbort = () => finish(false, "aborted");
    signal?.addEventListener("abort", onAbort);
    state.timer = scheduleTimeout(() => finish(false, state.auth ? "auth" : "timeout"), timeoutMs);
    const sendReq = () => {
      try {
        ws.send(JSON.stringify(["REQ", "tentacle-oneshot", filter]));
      } catch {
        finish(false, "error");
      }
    };
    ws.onopen = sendReq;
    ws.onmessage = (msg) => {
      if (state.done) return;
      const parsed: unknown = parseJson(String(msg.data));
      if (!Array.isArray(parsed)) return;
      if (parsed[0] === "EVENT" && parsed[2] && typeof parsed[2] === "object") {
        const ev = parsed[2] as NostrEvent;
        try {
          if (!isExpiredAt(ev, Date.now() / 1000) && sharedVerified.verify(ev)) {
            events.push(ev);
            if (maxEvents !== undefined && events.length >= maxEvents) finish(true);
          }
        } catch {}
      } else if (parsed[0] === "EOSE") {
        finish(true);
      } else if (parsed[0] === "AUTH") {
        state.auth = true;
        if (options?.auth && typeof parsed[1] === "string" && parsed[1] !== state.challenge) {
          state.challenge = parsed[1];
          state.authed = false;
          try {
            const authEvent = finalizeEvent(
              {
                kind: 22242,
                created_at: Math.floor(Date.now() / 1000),
                tags: [
                  ["relay", url],
                  ["challenge", parsed[1]],
                ],
                content: "",
              },
              generateSecretKey(),
            );
            state.authId = authEvent.id;
            ws.send(JSON.stringify(["AUTH", authEvent]));
          } catch {
            finish(false, "auth");
          }
        }
      } else if (parsed[0] === "OK" && parsed[1] === state.authId && state.authId) {
        if (parsed[2]) {
          state.authed = true;
          sendReq();
        } else finish(false, "auth");
      } else if (parsed[0] === "CLOSED") {
        const authRequired = String(parsed[2] ?? "").includes("auth-required");
        if (authRequired) state.auth = true;
        if (!(authRequired && options?.auth && !state.authed))
          finish(false, authRequired ? "auth" : "closed");
      }
    };
    ws.onerror = () => finish(false, state.auth ? "auth" : "error");
    ws.onclose = () => finish(false, state.auth ? "auth" : "error");
  });
}

export async function oneShotQuery(
  url: string,
  filter: Record<string, unknown>,
  timeoutMs: number,
  maxEvents?: number,
): Promise<NostrEvent[]> {
  return (await oneShotQueryResult(url, filter, timeoutMs, maxEvents)).events;
}

export async function runLimited<T>(
  items: T[],
  limit: number,
  fn: (item: T) => Promise<void>,
  signal?: AbortSignal,
): Promise<void> {
  const state = { i: 0 };
  const worker = async (): Promise<void> => {
    if (signal?.aborted || state.i >= items.length) return;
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
        if (!cur || isNewerReplaceable(ev, { createdAt: cur.created_at, eventId: cur.id }))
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
    relays
      .filter((url) => !isLocalRelayUrl(url))
      .forEach((url) => {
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
        if (ev.kind !== 0 || !chunk.includes(ev.pubkey)) return;
        counter.profiles++;
        onProfile(ev);
      });
      await runChunks(tail);
    };
    await runChunks(chunks);
  });
  return { lists: usable.size, profiles: counter.profiles };
}
