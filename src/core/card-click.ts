import { neventEncode } from "nostr-tools/nip19";
import { type CardClickDetail, type EventBody } from "../types";
import { UNKNOWN_RELAY } from "./pool";
import { normalizedRelayUrls } from "./text";

export function cardClickDetail(
  event: EventBody,
  deliveredBy: Iterable<string>,
): CardClickDetail | null {
  try {
    return {
      nevent: neventEncode({
        id: event.id,
        relays: normalizedRelayUrls([...deliveredBy].filter((url) => url !== UNKNOWN_RELAY)),
        author: event.pubkey,
        kind: event.kind,
      }),
      event: {
        id: event.id,
        pubkey: event.pubkey,
        created_at: event.created_at,
        kind: event.kind,
        tags: event.tags.map((tag) => [...tag]),
        content: event.content,
      },
    };
  } catch {
    return null;
  }
}
