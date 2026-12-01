import { describe, expect, it } from "vitest";
import { ProfileStore, type NostrEvent } from "./core";

function profEv(pubkey: string, name: string): NostrEvent {
  return {
    id: `id-${pubkey}`,
    pubkey,
    created_at: 100,
    kind: 0,
    tags: [],
    content: JSON.stringify({ name }),
    sig: "s",
  };
}

describe("ProfileStore cache enumeration", () => {
  it("lists profile and miss pubkeys, and clears misses", async () => {
    const store = new ProfileStore();
    store.put(profEv("pk-a", "A"));
    await store.putMiss("pk-b");
    expect(await store.missAt("pk-b")).toBeDefined();
    const keys = await store.allPubkeys();
    expect(keys).toContain("pk-a");
    expect(keys).toContain("pk-b");
    await store.clearMisses(["pk-b"]);
    expect(await store.missAt("pk-b")).toBeUndefined();
  });
});

import { finalizeEvent, generateSecretKey, getPublicKey } from "nostr-tools/pure";
import { fetchProfilesViaOutbox, writeRelaysOf } from "./core";

describe("writeRelaysOf (NIP-65)", () => {
  it("collects unmarked and write relays, skipping read-only ones", () => {
    const evd: NostrEvent = {
      id: "x",
      pubkey: "y",
      created_at: 0,
      kind: 10002,
      tags: [
        ["r", "wss://both.example.com"],
        ["r", "wss://write.example.com", "write"],
        ["r", "wss://read.example.com", "read"],
        ["r", "https://not-a-relay.example.com"],
        ["r", "wss://both.example.com"],
      ],
      content: "",
      sig: "z",
    };
    expect(writeRelaysOf(evd)).toEqual(["wss://both.example.com", "wss://write.example.com"]);
  });
});

class OneShotWS {
  static OPEN = 1;
  static instances: OneShotWS[] = [];
  static responder: (url: string, filter: { kinds: number[] }) => NostrEvent[] = () => [];
  readyState = 0;
  onopen: (() => void) | null = null;
  onmessage: ((m: { data: string }) => void) | null = null;
  onerror: (() => void) | null = null;
  onclose: (() => void) | null = null;
  constructor(public url: string) {
    OneShotWS.instances.push(this);
    queueMicrotask(() => {
      this.readyState = 1;
      this.onopen?.();
    });
  }
  send(data: string) {
    const msg = JSON.parse(data) as unknown[];
    if (msg[0] !== "REQ") return;
    const filter = msg[2] as { kinds: number[] };
    queueMicrotask(() => {
      for (const ev of OneShotWS.responder(this.url, filter)) {
        this.onmessage?.({ data: JSON.stringify(["EVENT", msg[1], ev]) });
      }
      this.onmessage?.({ data: JSON.stringify(["EOSE", msg[1]]) });
    });
  }
  close() {
    this.readyState = 3;
  }
}

describe("fetchProfilesViaOutbox", () => {
  it("fetches kind:0 from the write relays in each author's kind:10002", async () => {
    (globalThis as unknown as { window: unknown }).window = globalThis;
    (globalThis as unknown as { WebSocket: unknown }).WebSocket = OneShotWS;
    OneShotWS.instances = [];
    const sk = generateSecretKey();
    const pk = getPublicKey(sk);
    const list = finalizeEvent(
      {
        kind: 10002,
        created_at: 100,
        tags: [
          ["r", "wss://write.example.com", "write"],
          ["r", "wss://read.example.com", "read"],
        ],
        content: "",
      },
      sk,
    );
    const prof = finalizeEvent(
      { kind: 0, created_at: 100, tags: [], content: JSON.stringify({ name: "A" }) },
      sk,
    );
    OneShotWS.responder = (url, filter) => {
      if (url === "wss://boot.example.com" && filter.kinds.includes(10002)) return [list];
      if (url === "wss://write.example.com" && filter.kinds.includes(0)) return [prof];
      return [];
    };
    const got: NostrEvent[] = [];
    const res = await fetchProfilesViaOutbox(["wss://boot.example.com"], [pk], (ev) =>
      got.push(ev),
    );
    expect(res.lists).toBe(1);
    expect(res.profiles).toBe(1);
    expect(got.map((e) => e.id)).toEqual([prof.id]);
    expect(OneShotWS.instances.map((w) => w.url)).not.toContain("wss://read.example.com");
  });
});
