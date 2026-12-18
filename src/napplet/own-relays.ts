import { KIND_RELAY_LIST, RELAY_LIST_TIMEOUT_MS } from "../constants";
import { isNewerReplaceable } from "../core/stores";
import { isExpiredAt, isLocalRelayUrl, normalizeRelayUrl, readRelaysOf } from "../core/text";
import type { EventBody } from "../types";
import type { NappletOutbox } from "./types";

export interface OwnReadRelays {
  urls: string[];
  event: EventBody;
}

export async function fetchOwnReadRelays(
  outbox: NappletOutbox | undefined,
  pubkey: string,
): Promise<OwnReadRelays | null> {
  if (!outbox) return null;
  try {
    const result = await outbox.query([{ kinds: [KIND_RELAY_LIST], authors: [pubkey], limit: 1 }], {
      authors: [pubkey],
      timeoutMs: RELAY_LIST_TIMEOUT_MS,
    });
    if (result.incomplete || result.error) return null;
    const latest = result.events.reduce<EventBody | null>((best, { event }) => {
      if (
        event.kind !== KIND_RELAY_LIST ||
        event.pubkey !== pubkey ||
        isExpiredAt(event, Date.now() / 1000)
      )
        return best;
      return isNewerReplaceable(
        event,
        best ? { createdAt: best.created_at, eventId: best.id } : undefined,
      )
        ? event
        : best;
    }, null);
    if (!latest) return null;
    return {
      urls: [
        ...new Set(
          readRelaysOf(latest)
            .map((url) => normalizeRelayUrl(url))
            .filter((url): url is string => url !== null && !isLocalRelayUrl(url)),
        ),
      ],
      event: latest,
    };
  } catch {
    return null;
  }
}
