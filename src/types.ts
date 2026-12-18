import { type Event } from "nostr-tools/pure";

export type NostrEvent = Event;

export type EventBody = Omit<NostrEvent, "sig">;

export interface ShowItem {
  event: EventBody;
  deliveredBy: string[];
}
