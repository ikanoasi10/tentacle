import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { RelayPool } from "./pool";
import { finalizeEvent, generateSecretKey } from "nostr-tools/pure";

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

describe("RelayPool main subscription frames", () => {
  it("requests kind:1 with a since of now on the main subscription", () => {
    FakeWS.instances = [];
    const pool = new RelayPool();
    pool.setRelays(["wss://r1.example.com"]);
    const ws = FakeWS.instances[0];
    open(ws);
    const req = ws.sent.find((m) => m[0] === "REQ" && m[1] === "tentacle-main");
    expect(req).toBeTruthy();
    const filter = req?.[2] as { kinds: number[]; since: number };
    expect(filter.kinds).toEqual([1]);
    expect(Math.abs(filter.since - Math.floor(Date.now() / 1000))).toBeLessThan(10);
  });

  it("ignores malformed frames and foreign kinds, delivers valid kind:1", () => {
    FakeWS.instances = [];
    const pool = new RelayPool();
    const seen: string[] = [];
    pool.onEvent = (ev) => seen.push(ev.id);
    pool.setRelays(["wss://r1.example.com"]);
    const ws = FakeWS.instances[0];
    open(ws);
    const deliver = (data: string) => ws.onmessage?.({ data });
    deliver("not json");
    deliver("{}");
    deliver(JSON.stringify(["EVENT", "tentacle-main", { id: "x", kind: 1 }]));
    deliver(JSON.stringify(["EOSE", 42]));
    deliver(JSON.stringify(["CLOSED"]));
    const sk = generateSecretKey();
    const other = finalizeEvent({ kind: 3, created_at: 100, tags: [], content: "" }, sk);
    deliver(JSON.stringify(["EVENT", "tentacle-main", other]));
    expect(seen).toEqual([]);
    const note = finalizeEvent({ kind: 1, created_at: 100, tags: [], content: "hi" }, sk);
    deliver(JSON.stringify(["EVENT", "tentacle-main", note]));
    expect(seen).toEqual([note.id]);
  });
});

describe("RelayPool profile author cap and chunking", () => {
  const pks = (n: number) => Array.from({ length: n }, (_, i) => i.toString(16).padStart(64, "0"));
  const allAuthors = (ws: FakeWS) =>
    profReqs(ws).flatMap((m) => (m[2] as { authors: string[] }).authors);

  it("splits authors into chunks of 250", async () => {
    FakeWS.instances = [];
    const pool = new RelayPool();
    pool.setRelays(["wss://r1.example.com"]);
    const ws = FakeWS.instances[0];
    open(ws);
    const list = pks(251);
    pool.wantProfiles(list);
    await sleep(450);
    const reqs = profReqs(ws);
    expect(reqs).toHaveLength(2);
    expect(reqs.map((m) => m[1])).toEqual(["tentacle-prof-0", "tentacle-prof-1"]);
    expect((reqs[0][2] as { authors: string[] }).authors).toHaveLength(250);
    expect((reqs[1][2] as { authors: string[] }).authors).toEqual([list[250]]);
  });

  it("keeps exactly 1000 authors at the cap", async () => {
    FakeWS.instances = [];
    const pool = new RelayPool();
    pool.setRelays(["wss://r1.example.com"]);
    const ws = FakeWS.instances[0];
    open(ws);
    pool.wantProfiles(pks(1000));
    await sleep(450);
    expect(allAuthors(ws)).toHaveLength(1000);
  });

  it("evicts the oldest authors beyond the cap", async () => {
    FakeWS.instances = [];
    const pool = new RelayPool();
    pool.setRelays(["wss://r1.example.com"]);
    const ws = FakeWS.instances[0];
    open(ws);
    const list = pks(1001);
    pool.wantProfiles(list);
    await sleep(450);
    const authors = allAuthors(ws);
    expect(authors).toHaveLength(1000);
    expect(authors).not.toContain(list[0]);
    expect(authors).toContain(list[1000]);
  });
});

import { closedAction, resubDelayMs } from "./pool";

describe("closedAction", () => {
  it("waits for auth on auth-required", () => {
    expect(closedAction("auth-required: we can't serve you")).toBe("wait-auth");
  });
  it("resubscribes on rate-limited, error and unknown reasons", () => {
    expect(closedAction("rate-limited: slow down")).toBe("resubscribe");
    expect(closedAction("error: boom")).toBe("resubscribe");
    expect(closedAction("something else")).toBe("resubscribe");
    expect(closedAction("")).toBe("resubscribe");
  });
  it("ignores reasons a retry cannot fix", () => {
    expect(closedAction("duplicate: already subscribed")).toBe("ignore");
    expect(closedAction("blocked: not allowed")).toBe("ignore");
    expect(closedAction("restricted: paid only")).toBe("ignore");
    expect(closedAction("invalid: bad filter")).toBe("ignore");
  });
});

describe("resubDelayMs", () => {
  it("backs off exponentially up to the cap", () => {
    expect(resubDelayMs(1)).toBe(5000);
    expect(resubDelayMs(2)).toBe(10000);
    expect(resubDelayMs(3)).toBe(20000);
    expect(resubDelayMs(4)).toBe(40000);
    expect(resubDelayMs(10)).toBe(60000);
  });
});
