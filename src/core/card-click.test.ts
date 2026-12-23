import { describe, expect, it } from "vitest";
import { decode } from "nostr-tools/nip19";
import { cardClickDetail, cardNevent } from "./card-click";
import { type EventBody } from "../types";

const event: EventBody = {
  id: "a".repeat(64),
  pubkey: "b".repeat(64),
  created_at: 1700000000,
  kind: 1,
  tags: [["t", "tentacle"]],
  content: "hello",
};

describe("cardClickDetail", () => {
  it("encodes the delivered relays, author, and kind into the nevent", () => {
    const detail = cardClickDetail(event, [
      "wss://relay.example.com/",
      "relay.example.com",
      "unknown",
      "not a relay",
      "wss://other.example.com/path/",
    ]);
    expect(detail).not.toBeNull();
    expect(decode(detail!.nevent)).toEqual({
      type: "nevent",
      data: {
        id: event.id,
        relays: ["wss://relay.example.com", "wss://other.example.com/path"],
        author: event.pubkey,
        kind: 1,
      },
    });
  });

  it("copies the event without its signature", () => {
    const signed = { ...event, sig: "c".repeat(128) } as EventBody;
    const detail = cardClickDetail(signed, []);
    expect(detail?.event).toEqual(event);
    expect(detail?.event).not.toBe(signed);
    expect(detail?.event.tags).not.toBe(signed.tags);
    expect(detail?.event.tags[0]).not.toBe(signed.tags[0]);
    detail!.event.tags[0][1] = "changed";
    expect(signed.tags[0][1]).toBe("tentacle");
  });

  it("encodes a bare nevent and returns null when it cannot be encoded", () => {
    expect(decode(cardNevent(event, ["wss://relay.example.com/"])!)).toEqual({
      type: "nevent",
      data: { id: event.id, relays: ["wss://relay.example.com"], author: event.pubkey, kind: 1 },
    });
    expect(cardNevent({ ...event, id: "evt-1" }, [])).toBeNull();
  });

  it("returns null when the event cannot be encoded as a nevent", () => {
    expect(cardClickDetail({ ...event, id: "evt-1" }, [])).toBeNull();
    expect(cardClickDetail({ ...event, pubkey: "pk-1" }, [])).toBeNull();
  });
});
