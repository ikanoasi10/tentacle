import { neventEncode } from "nostr-tools/nip19";
import { type CardClickDetail, type EventBody } from "../types";
import { UNKNOWN_RELAY } from "./pool";
import { normalizedRelayUrls } from "./text";

export function cardNevent(event: EventBody, deliveredBy: Iterable<string>): string | null {
  try {
    return neventEncode({
      id: event.id,
      relays: normalizedRelayUrls([...deliveredBy].filter((url) => url !== UNKNOWN_RELAY)),
      author: event.pubkey,
      kind: event.kind,
    });
  } catch {
    return null;
  }
}

export function cardClickDetail(
  event: EventBody,
  deliveredBy: Iterable<string>,
): CardClickDetail | null {
  const nevent = cardNevent(event, deliveredBy);
  if (nevent === null) return null;
  return {
    nevent,
    event: {
      id: event.id,
      pubkey: event.pubkey,
      created_at: event.created_at,
      kind: event.kind,
      tags: event.tags.map((tag) => [...tag]),
      content: event.content,
    },
  };
}
