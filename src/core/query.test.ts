import { beforeAll, describe, expect, it } from "vitest";
import { finalizeEvent, generateSecretKey, getPublicKey } from "nostr-tools/pure";
import { fetchContactsViaLookup, fetchRelayListViaLookup } from "./query";

class FakeWS {
  static OPEN = 1;
  static instances: FakeWS[] = [];
  readyState = 0;
  sent: unknown[][] = [];
  onopen: (() => void) | null = null;
  onmessage: ((m: { data: string }) => void) | null = null;
  onerror: (() => void) | null = null;
  onclose: (() => void) | null = null;
  constructor(public url: string) {
    FakeWS.instances.push(this);
  }
  send(data: string) {
    this.sent.push(JSON.parse(data) as unknown[]);
  }
  close() {
    this.readyState = 3;
  }
  open() {
    this.readyState = 1;
    this.onopen?.();
  }
  push(frame: unknown[]) {
    this.onmessage?.({ data: JSON.stringify(frame) });
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

beforeAll(() => {
  (globalThis as unknown as { window: unknown }).window = globalThis;
  (globalThis as unknown as { WebSocket: unknown }).WebSocket = FakeWS;
});

describe("fetchContactsViaLookup", () => {
  it("returns the newest kind:3 across the lookup relays", async () => {
    FakeWS.instances = [];
    const sk = generateSecretKey();
    const pk = getPublicKey(sk);
    const older = finalizeEvent(
      { kind: 3, created_at: 1000, tags: [["p", "a".repeat(64)]], content: "" },
      sk,
    );
    const newer = finalizeEvent(
      { kind: 3, created_at: 2000, tags: [["p", "b".repeat(64)]], content: "" },
      sk,
    );
    const promise = fetchContactsViaLookup(pk, ["wss://l1.example.com", "wss://l2.example.com"]);
    await sleep(10);
    const [ws1, ws2] = FakeWS.instances;
    ws1.open();
    ws2.open();
    expect(ws1.sent[0]?.[2]).toEqual({ kinds: [3], authors: [pk] });
    ws1.push(["EVENT", "tentacle-oneshot", older]);
    ws1.push(["EOSE", "tentacle-oneshot"]);
    ws2.push(["EVENT", "tentacle-oneshot", newer]);
    ws2.push(["EOSE", "tentacle-oneshot"]);
    const ev = await promise;
    expect(ev?.id).toBe(newer.id);
  });

  it("breaks a created_at tie toward the smaller id when it arrives last", async () => {
    FakeWS.instances = [];
    const sk = generateSecretKey();
    const pk = getPublicKey(sk);
    const evA = finalizeEvent(
      { kind: 3, created_at: 2000, tags: [["p", "a".repeat(64)]], content: "" },
      sk,
    );
    const evB = finalizeEvent(
      { kind: 3, created_at: 2000, tags: [["p", "b".repeat(64)]], content: "" },
      sk,
    );
    const [smaller, larger] = evA.id < evB.id ? [evA, evB] : [evB, evA];
    const promise = fetchContactsViaLookup(pk, ["wss://l1.example.com"]);
    await sleep(10);
    const ws = FakeWS.instances[0];
    ws.open();
    ws.push(["EVENT", "tentacle-oneshot", larger]);
    ws.push(["EVENT", "tentacle-oneshot", smaller]);
    ws.push(["EOSE", "tentacle-oneshot"]);
    expect((await promise)?.id).toBe(smaller.id);
  });

  it("breaks a created_at tie toward the smaller id when it arrives first", async () => {
    FakeWS.instances = [];
    const sk = generateSecretKey();
    const pk = getPublicKey(sk);
    const evA = finalizeEvent(
      { kind: 3, created_at: 2000, tags: [["p", "a".repeat(64)]], content: "" },
      sk,
    );
    const evB = finalizeEvent(
      { kind: 3, created_at: 2000, tags: [["p", "b".repeat(64)]], content: "" },
      sk,
    );
    const [smaller, larger] = evA.id < evB.id ? [evA, evB] : [evB, evA];
    const promise = fetchContactsViaLookup(pk, ["wss://l1.example.com"]);
    await sleep(10);
    const ws = FakeWS.instances[0];
    ws.open();
    ws.push(["EVENT", "tentacle-oneshot", smaller]);
    ws.push(["EVENT", "tentacle-oneshot", larger]);
    ws.push(["EOSE", "tentacle-oneshot"]);
    expect((await promise)?.id).toBe(smaller.id);
  });

  it("keeps the newest event even when an older event has a smaller id", async () => {
    FakeWS.instances = [];
    const sk = new Uint8Array(32).fill(7);
    const pk = getPublicKey(sk);
    const older = finalizeEvent(
      { kind: 3, created_at: 1000, tags: [["p", "a".repeat(64)]], content: "" },
      sk,
    );
    const newer = finalizeEvent(
      { kind: 3, created_at: 2000, tags: [["p", "a".repeat(64)]], content: "" },
      sk,
    );
    expect(older.id).toBeLessThan(newer.id);
    const promise = fetchContactsViaLookup(pk, ["wss://l1.example.com"]);
    await sleep(10);
    const ws = FakeWS.instances[0];
    ws.open();
    ws.push(["EVENT", "tentacle-oneshot", newer]);
    ws.push(["EVENT", "tentacle-oneshot", older]);
    ws.push(["EOSE", "tentacle-oneshot"]);
    expect((await promise)?.id).toBe(newer.id);
  });

  it("resolves to null when the socket cannot be opened", async () => {
    class ThrowingWS {
      constructor() {
        throw new Error("bad url");
      }
    }
    (globalThis as unknown as { WebSocket: unknown }).WebSocket = ThrowingWS;
    try {
      await expect(
        fetchRelayListViaLookup("c".repeat(64), ["wss://l1.example.com"]),
      ).resolves.toBeNull();
    } finally {
      (globalThis as unknown as { WebSocket: unknown }).WebSocket = FakeWS;
    }
  });

  it("returns null when no relay has the event", async () => {
    FakeWS.instances = [];
    const promise = fetchRelayListViaLookup("c".repeat(64), ["wss://l1.example.com"]);
    await sleep(10);
    const [ws] = FakeWS.instances;
    ws.open();
    ws.push(["EOSE", "tentacle-oneshot"]);
    expect(await promise).toBeNull();
  });
});
