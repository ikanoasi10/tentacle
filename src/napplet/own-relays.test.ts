import { describe, expect, it, vi } from "vitest";
import type { NostrEvent } from "../types";
import { fetchOwnReadRelays } from "./own-relays";
import type { NappletOutbox } from "./types";

const pubkey = "a".repeat(64);

function relayList(
  id: string,
  created_at: number,
  tags: string[][],
  author = pubkey,
  kind = 10002,
): NostrEvent {
  return {
    id,
    pubkey: author,
    created_at,
    kind,
    tags,
    content: "",
    sig: "s",
  } as NostrEvent;
}

function outboxWith(events: NostrEvent[]): NappletOutbox {
  return {
    subscribe: vi.fn(),
    query: vi.fn(async () => ({ events: events.map((event) => ({ event })) })),
  } as unknown as NappletOutbox;
}

describe("fetchOwnReadRelays", () => {
  it("returns null without an outbox", async () => {
    await expect(fetchOwnReadRelays(undefined, pubkey)).resolves.toBeNull();
  });

  it("reads the latest own relay list through the outbox", async () => {
    const outbox = outboxWith([
      relayList("old", 100, [["r", "wss://old.example.com"]]),
      relayList("new", 200, [
        ["r", "wss://relay.example.com/"],
        ["r", "wss://relay.example.com", "read"],
        ["r", "wss://write.example.com", "write"],
        ["r", "ws://127.0.0.1:7777"],
        ["r", "wss://exa mple.com"],
        ["r", "wss://second.example.com", "read"],
        ["r", "wss://third.example.com"],
      ]),
      relayList("other", 300, [["r", "wss://other.example.com"]], "b".repeat(64)),
      relayList("note", 350, [["r", "wss://note.example.com"]], pubkey, 1),
      relayList("expired", 400, [
        ["r", "wss://expired.example.com"],
        ["expiration", "1"],
      ]),
      relayList("older", 50, [["r", "wss://older.example.com"]]),
    ]);

    await expect(fetchOwnReadRelays(outbox, pubkey)).resolves.toEqual({
      urls: ["wss://relay.example.com", "wss://second.example.com", "wss://third.example.com"],
      event: expect.objectContaining({ id: "new" }),
    });
    expect(outbox.query).toHaveBeenCalledWith([{ kinds: [10002], authors: [pubkey], limit: 1 }], {
      authors: [pubkey],
      timeoutMs: 6000,
    });
  });

  it("returns null when the outbox has no relay list", async () => {
    await expect(fetchOwnReadRelays(outboxWith([]), pubkey)).resolves.toBeNull();
  });

  it("returns empty urls when the latest list has no read relays", async () => {
    const outbox = outboxWith([
      relayList("write-only", 200, [["r", "wss://write.example.com", "write"]]),
    ]);

    await expect(fetchOwnReadRelays(outbox, pubkey)).resolves.toEqual({
      urls: [],
      event: expect.objectContaining({ id: "write-only" }),
    });
  });

  it("keeps a relay list that expires in the future", async () => {
    const outbox = outboxWith([
      relayList("future", 200, [
        ["r", "wss://relay.example.com"],
        ["expiration", String(Math.floor(Date.now() / 1000) + 3600)],
      ]),
    ]);

    await expect(fetchOwnReadRelays(outbox, pubkey)).resolves.toEqual({
      urls: ["wss://relay.example.com"],
      event: expect.objectContaining({ id: "future" }),
    });
  });

  it("returns null for an incomplete outbox result", async () => {
    const outbox = {
      subscribe: vi.fn(),
      query: vi.fn(async () => ({
        events: [{ event: relayList("old", 100, [["r", "wss://old.example.com"]]) }],
        incomplete: true,
      })),
    } as unknown as NappletOutbox;

    await expect(fetchOwnReadRelays(outbox, pubkey)).resolves.toBeNull();
  });

  it("returns null for an outbox result with an error", async () => {
    const outbox = {
      subscribe: vi.fn(),
      query: vi.fn(async () => ({
        events: [{ event: relayList("old", 100, [["r", "wss://old.example.com"]]) }],
        error: "denied",
      })),
    } as unknown as NappletOutbox;

    await expect(fetchOwnReadRelays(outbox, pubkey)).resolves.toBeNull();
  });

  it("returns null when the outbox query fails", async () => {
    const outbox = {
      subscribe: vi.fn(),
      query: vi.fn(async () => {
        throw new Error("denied");
      }),
    } as unknown as NappletOutbox;

    await expect(fetchOwnReadRelays(outbox, pubkey)).resolves.toBeNull();
  });
});
