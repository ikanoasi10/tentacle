import { type Event } from "nostr-tools/pure";

export type NostrEvent = Event;

export interface ShowItem {
  event: NostrEvent;
  relays: string[];
}
