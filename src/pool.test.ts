import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { RelayPool } from "./core";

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
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const PK_A = "a".repeat(64);
const PK_B = "b".repeat(64);

function open(ws: FakeWS) {
  ws.readyState = 1;
  ws.onopen?.();
}

function profReqs(ws: FakeWS) {
  return ws.sent.filter(
    (m) => m[0] === "REQ" && typeof m[1] === "string" && m[1].startsWith("tentacle-prof"),
  );
}

function eose(ws: FakeWS, subId: string) {
  ws.onmessage?.({ data: JSON.stringify(["EOSE", subId]) });
}

beforeAll(() => {
  (globalThis as unknown as { window: unknown }).window = globalThis;
  (globalThis as unknown as { WebSocket: unknown }).WebSocket = FakeWS;
});

describe("RelayPool profile subscriptions", () => {
  it("re-issues the same subscription id with the accumulated authors", async () => {
    FakeWS.instances = [];
    const pool = new RelayPool();
    pool.setRelays(["wss://r1.example.com"]);
    const ws = FakeWS.instances[0];
    open(ws);
    pool.wantProfiles([PK_A]);
    await sleep(450);
    expect(profReqs(ws)).toHaveLength(1);
    expect((profReqs(ws)[0][2] as { authors: string[] }).authors).toEqual([PK_A]);
    pool.wantProfiles([PK_B]);
    await sleep(450);
    const reqs = profReqs(ws);
    expect(reqs).toHaveLength(2);
    expect(reqs[1][1]).toBe(reqs[0][1]);
    expect((reqs[1][2] as { authors: string[] }).authors).toEqual([PK_A, PK_B]);
  });

  it("settles only after EOSE from every open relay", async () => {
    FakeWS.instances = [];
    const pool = new RelayPool();
    let settled = 0;
    pool.onProfileSettled = () => settled++;
    pool.setRelays(["wss://r1.example.com", "wss://r2.example.com"]);
    const [ws1, ws2] = FakeWS.instances;
    open(ws1);
    open(ws2);
    pool.wantProfiles([PK_A]);
    await sleep(450);
    expect(settled).toBe(0);
    eose(ws1, "tentacle-prof-0");
    expect(settled).toBe(0);
    eose(ws2, "tentacle-prof-0");
    expect(settled).toBe(1);
  });

  it("asks relays that connect later for already-wanted authors", async () => {
    FakeWS.instances = [];
    const pool = new RelayPool();
    pool.setRelays(["wss://r1.example.com"]);
    open(FakeWS.instances[0]);
    pool.wantProfiles([PK_A]);
    await sleep(450);
    pool.setRelays(["wss://r1.example.com", "wss://r2.example.com"]);
    const ws2 = FakeWS.instances[1];
    open(ws2);
    const reqs = profReqs(ws2);
    expect(reqs).toHaveLength(1);
    expect((reqs[0][2] as { authors: string[] }).authors).toEqual([PK_A]);
  });
});

describe("RelayPool main subscription CLOSED handling", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    FakeWS.instances = [];
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const mainReqs = (ws: FakeWS) =>
    ws.sent.filter((m) => m[0] === "REQ" && m[1] === "tentacle-main");
  const closedMain = (ws: FakeWS, msg: string) =>
    ws.onmessage?.({ data: JSON.stringify(["CLOSED", "tentacle-main", msg]) });

  it("resubscribes after a delay when rate-limited", () => {
    const pool = new RelayPool();
    pool.setRelays(["wss://r1.example.com"]);
    const ws = FakeWS.instances[0];
    open(ws);
    expect(mainReqs(ws)).toHaveLength(1);
    closedMain(ws, "rate-limited: slow down");
    vi.advanceTimersByTime(4999);
    expect(mainReqs(ws)).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(mainReqs(ws)).toHaveLength(2);
  });

  it("does not resubscribe when blocked", () => {
    const pool = new RelayPool();
    pool.setRelays(["wss://r1.example.com"]);
    const ws = FakeWS.instances[0];
    open(ws);
    closedMain(ws, "blocked: not allowed");
    vi.advanceTimersByTime(120000);
    expect(mainReqs(ws)).toHaveLength(1);
  });

  it("resubscribes at once after a successful AUTH following auth-required", () => {
    const pool = new RelayPool();
    pool.setRelays(["wss://r1.example.com"]);
    const ws = FakeWS.instances[0];
    open(ws);
    closedMain(ws, "auth-required: we require auth");
    ws.onmessage?.({ data: JSON.stringify(["AUTH", "challenge-1"]) });
    const auth = ws.sent.find((m) => m[0] === "AUTH");
    expect(auth).toBeTruthy();
    const authId = (auth?.[1] as { id: string }).id;
    ws.onmessage?.({ data: JSON.stringify(["OK", authId, true, ""]) });
    expect(mainReqs(ws)).toHaveLength(2);
    vi.advanceTimersByTime(60000);
    expect(mainReqs(ws)).toHaveLength(2);
  });

  it("gives up after the attempt cap", () => {
    const pool = new RelayPool();
    pool.setRelays(["wss://r1.example.com"]);
    const ws = FakeWS.instances[0];
    open(ws);
    for (const d of [5000, 10000, 20000, 40000]) {
      closedMain(ws, "error: boom");
      vi.advanceTimersByTime(d);
    }
    expect(mainReqs(ws)).toHaveLength(5);
    closedMain(ws, "error: boom");
    vi.advanceTimersByTime(120000);
    expect(mainReqs(ws)).toHaveLength(5);
  });
});
