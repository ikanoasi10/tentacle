import { type Event } from "nostr-tools/pure";

export type NostrEvent = Event;

export type EventBody = Omit<NostrEvent, "sig">;

export interface CardClickDetail {
  nevent: string;
  event: EventBody;
}

export interface ShowItem {
  event: EventBody;
  deliveredBy: string[];
}
