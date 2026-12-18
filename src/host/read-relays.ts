import {
  KIND_RELAY_LIST,
  LOOKUP_CONCURRENCY,
  LOOKUP_RELAYS,
  OUTBOX_CONCURRENCY,
  RELAY_LIST_GRACE_MS,
  RELAY_LIST_TIMEOUT_MS,
} from "../constants";
import { oneShotQueryResult, runLimited } from "../core/query";
import { cancelTimeout, scheduleTimeout } from "../core/schedule";
import { isNewerReplaceable } from "../core/stores";
import { normalizeRelayUrl, readRelaysOf } from "../core/text";
import type { EventBody } from "../types";

export interface FetchedReadRelays {
  urls: string[];
  event: EventBody | null;
}

export async function fetchReadRelays(
  pubkey: string,
  currentRelays: string[],
  lookupEnabled: boolean,
  signal?: AbortSignal,
): Promise<FetchedReadRelays> {
  if (!pubkey || signal?.aborted) return { urls: [], event: null };
  const relays = currentRelays.length ? currentRelays : lookupEnabled ? LOOKUP_RELAYS : [];
  if (!relays.length) return { urls: [], event: null };
  const event = await fetchFromRelays(pubkey, relays, !currentRelays.length, signal);
  if (!event) return { urls: [], event: null };
  return {
    urls: [
      ...new Set(
        readRelaysOf(event)
          .map((url) => normalizeRelayUrl(url))
          .filter((url) => url !== null),
      ),
    ],
    event,
  };
}

async function fetchFromRelays(
  pubkey: string,
  relays: string[],
  lookup: boolean,
  signal?: AbortSignal,
): Promise<EventBody | null> {
  const controller = new AbortController();
  const onAbort = () => controller.abort();
  signal?.addEventListener("abort", onAbort, { once: true });
  const timer = scheduleTimeout(() => controller.abort(), RELAY_LIST_TIMEOUT_MS);
  const lists: EventBody[] = [];
  const first = (() => {
    const holder: { resolve: (ev: EventBody) => void } = { resolve: () => {} };
    const promise = new Promise<EventBody>((resolve) => {
      holder.resolve = resolve;
    });
    return { promise, resolve: (ev: EventBody) => holder.resolve(ev) };
  })();
  const querying = runLimited(
    relays,
    lookup ? LOOKUP_CONCURRENCY : OUTBOX_CONCURRENCY,
    async (url) => {
      const result = await oneShotQueryResult(
        url,
        { kinds: [KIND_RELAY_LIST], authors: [pubkey], limit: 1 },
        RELAY_LIST_TIMEOUT_MS,
        1,
        controller.signal,
        { auth: !lookup },
      );
      const ev = result.events.find(
        (candidate) => candidate.kind === KIND_RELAY_LIST && candidate.pubkey === pubkey,
      );
      if (ev) {
        lists.push(ev);
        if (!lookup) first.resolve(ev);
      }
    },
    controller.signal,
  );
  try {
    if (!lookup) {
      await Promise.race([
        querying,
        first.promise.then(
          () =>
            new Promise<void>((resolve) => scheduleTimeout(() => resolve(), RELAY_LIST_GRACE_MS)),
        ),
      ]);
    } else await querying;
  } finally {
    cancelTimeout(timer);
    signal?.removeEventListener("abort", onAbort);
    controller.abort();
  }
  return lists.reduce<EventBody | null>(
    (best, ev) =>
      isNewerReplaceable(ev, best ? { createdAt: best.created_at, eventId: best.id } : undefined)
        ? ev
        : best,
    null,
  );
}
