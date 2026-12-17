import { KIND_RELAY_LIST, OUTBOX_CONCURRENCY, RELAY_LIST_TIMEOUT_MS } from "../constants";
import { fetchRelayListViaLookup, oneShotQuery, runLimited } from "../core/query";
import { isNewerReplaceable } from "../core/stores";
import { normalizeRelayUrl, readRelaysOf } from "../core/text";
import type { NostrEvent } from "../types";

export interface FetchedReadRelays {
  urls: string[];
  event: NostrEvent | null;
}

export async function fetchReadRelays(
  pubkey: string,
  currentRelays: string[],
  lookupEnabled: boolean,
): Promise<FetchedReadRelays> {
  if (!pubkey) return { urls: [], event: null };
  const event = currentRelays.length
    ? await fetchFromRelays(pubkey, currentRelays)
    : lookupEnabled
      ? await fetchRelayListViaLookup(pubkey)
      : null;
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

async function fetchFromRelays(pubkey: string, relays: string[]): Promise<NostrEvent | null> {
  const lists: NostrEvent[] = [];
  await runLimited(relays, OUTBOX_CONCURRENCY, async (url) => {
    lists.push(
      ...(await oneShotQuery(
        url,
        { kinds: [KIND_RELAY_LIST], authors: [pubkey] },
        RELAY_LIST_TIMEOUT_MS,
      )),
    );
  });
  return lists
    .filter((ev) => ev.kind === KIND_RELAY_LIST && ev.pubkey === pubkey)
    .reduce<NostrEvent | null>(
      (best, ev) =>
        isNewerReplaceable(ev, best ? { createdAt: best.created_at, eventId: best.id } : undefined)
          ? ev
          : best,
      null,
    );
}
