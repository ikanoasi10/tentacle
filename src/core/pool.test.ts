import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { buildMainReqs, isMainSubId, liveSubscriptionPlan, RelayPool } from "./pool";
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

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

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
  (globalThis as unknown as { fetch: unknown }).fetch = async () => ({ ok: false });
});

describe("RelayPool profile subscriptions", () => {
  it("closes connections on stop", () => {
    FakeWS.instances = [];
    const pool = new RelayPool();
    pool.setRelays(["wss://r1.example.com"]);
    expect(pool.statusOf("wss://r1.example.com")).not.toBe("closed");
    pool.stop();
    expect(pool.statusOf("wss://r1.example.com")).toBe("closed");
    expect(FakeWS.instances).toHaveLength(1);
  });

  it("re-issues the same subscription id with the accumulated authors", async () => {
    FakeWS.instances = [];
    const pool = new RelayPool();
    pool.setRelays(["wss://r1.example.com"]);
    const ws = FakeWS.instances[0];
    open(ws);
    pool.wantProfiles([PK_A]);
    await vi.advanceTimersByTimeAsync(450);
    expect(profReqs(ws)).toHaveLength(1);
    expect((profReqs(ws)[0][2] as { authors: string[] }).authors).toEqual([PK_A]);
    pool.wantProfiles([PK_B]);
    await vi.advanceTimersByTimeAsync(450);
    const reqs = profReqs(ws);
    expect(reqs).toHaveLength(2);
    expect(reqs[1][1]).toBe(reqs[0][1]);
    expect((reqs[1][2] as { authors: string[] }).authors).toEqual([PK_A, PK_B]);
  });

  it("limits profile subscriptions to the relay's published maximum", async () => {
    (globalThis as unknown as { fetch: unknown }).fetch = async () => ({
      ok: true,
      json: async () => ({ limitation: { max_subscriptions: 2 } }),
    });
    FakeWS.instances = [];
    const pool = new RelayPool();
    pool.setRelays(["wss://r1.example.com"]);
    const ws = FakeWS.instances[0];
    open(ws);
    const authors = Array.from({ length: 300 }, (_, i) => `author-${i}`);
    pool.wantProfiles(authors);
    await vi.advanceTimersByTimeAsync(600);
    const closed = new Set(ws.sent.filter((m) => m[0] === "CLOSE").map((m) => m[1] as string));
    const live = profReqs(ws)
      .map((m) => m[1] as string)
      .filter((id) => !closed.has(id));
    expect(new Set(live)).toEqual(new Set(["tentacle-prof-0"]));
    (globalThis as unknown as { fetch: unknown }).fetch = async () => ({ ok: false });
  });

  it("trims issued subscriptions when the relay information arrives late", async () => {
    let resolveFetch: (v: unknown) => void = () => {};
    const pending = new Promise((r) => {
      resolveFetch = r;
    });
    (globalThis as unknown as { fetch: unknown }).fetch = () => pending;
    FakeWS.instances = [];
    const pool = new RelayPool();
    pool.setRelays(["wss://r1.example.com"]);
    const ws = FakeWS.instances[0];
    open(ws);
    pool.setFeedAuthors(Array.from({ length: 1001 }, (_, i) => `f-${i}`));
    pool.wantProfiles(Array.from({ length: 300 }, (_, i) => `author-${i}`));
    await vi.advanceTimersByTimeAsync(700);
    resolveFetch({
      ok: true,
      json: async () => ({ limitation: { max_subscriptions: 2 } }),
    });
    await vi.advanceTimersByTimeAsync(100);
    const closed = new Set(ws.sent.filter((m) => m[0] === "CLOSE").map((m) => m[1] as string));
    expect(closed.has("tentacle-main-2")).toBe(true);
    expect(closed.has("tentacle-prof-0")).toBe(true);
    expect(closed.has("tentacle-prof-1")).toBe(true);
    const liveMain = ws.sent
      .filter((m) => m[0] === "REQ" && isMainSubId(m[1] as string))
      .map((m) => m[1] as string)
      .filter((id) => !closed.has(id));
    expect(new Set(liveMain)).toEqual(new Set(["tentacle-main-0", "tentacle-main-1"]));
    (globalThis as unknown as { fetch: unknown }).fetch = async () => ({ ok: false });
  });

  it("asks only the relays that delivered the author for their profile", async () => {
    FakeWS.instances = [];
    const pool = new RelayPool();
    pool.setRelays(["wss://r1.example.com", "wss://r2.example.com"]);
    const [ws1, ws2] = FakeWS.instances;
    open(ws1);
    open(ws2);
    const note = finalizeEvent(
      { kind: 1, created_at: 100, tags: [], content: "hi" },
      generateSecretKey(),
    );
    ws1.onmessage?.({ data: JSON.stringify(["EVENT", "tentacle-main", note]) });
    pool.wantProfiles([note.pubkey]);
    await vi.advanceTimersByTimeAsync(450);
    expect(profReqs(ws1)).toHaveLength(1);
    expect((profReqs(ws1)[0][2] as { authors: string[] }).authors).toEqual([note.pubkey]);
    expect(profReqs(ws2)).toHaveLength(0);
  });

  it("caps profile targets at the first two delivering relays", async () => {
    FakeWS.instances = [];
    const pool = new RelayPool();
    pool.setRelays(["wss://r1.example.com", "wss://r2.example.com", "wss://r3.example.com"]);
    const [ws1, ws2, ws3] = FakeWS.instances;
    open(ws1);
    open(ws2);
    open(ws3);
    const note = finalizeEvent(
      { kind: 1, created_at: 100, tags: [], content: "hi" },
      generateSecretKey(),
    );
    for (const ws of [ws1, ws2, ws3])
      ws.onmessage?.({ data: JSON.stringify(["EVENT", "tentacle-main", note]) });
    pool.wantProfiles([note.pubkey]);
    await vi.advanceTimersByTimeAsync(450);
    expect(profReqs(ws1)).toHaveLength(1);
    expect(profReqs(ws2)).toHaveLength(1);
    expect(profReqs(ws3)).toHaveLength(0);
  });

  it("retargets profile subscriptions when delivery is observed later", async () => {
    FakeWS.instances = [];
    const pool = new RelayPool();
    pool.setRelays(["wss://r1.example.com", "wss://r2.example.com"]);
    const [ws1, ws2] = FakeWS.instances;
    open(ws1);
    open(ws2);
    const note = finalizeEvent(
      { kind: 1, created_at: 100, tags: [], content: "hi" },
      generateSecretKey(),
    );
    pool.wantProfiles([note.pubkey]);
    await vi.advanceTimersByTimeAsync(450);
    expect(profReqs(ws2)).toHaveLength(1);
    ws1.onmessage?.({ data: JSON.stringify(["EVENT", "tentacle-main", note]) });
    await vi.advanceTimersByTimeAsync(450);
    const closed = ws2.sent.filter((m) => m[0] === "CLOSE").map((m) => m[1]);
    expect(closed).toContain("tentacle-prof-0");
  });

  it("adds a second delivering relay that arrives after the want", async () => {
    FakeWS.instances = [];
    const pool = new RelayPool();
    pool.setRelays(["wss://r1.example.com", "wss://r2.example.com"]);
    const [ws1, ws2] = FakeWS.instances;
    open(ws1);
    open(ws2);
    const note = finalizeEvent(
      { kind: 1, created_at: 100, tags: [], content: "hi" },
      generateSecretKey(),
    );
    ws1.onmessage?.({ data: JSON.stringify(["EVENT", "tentacle-main", note]) });
    pool.wantProfiles([note.pubkey]);
    await vi.advanceTimersByTimeAsync(450);
    expect(profReqs(ws1)).toHaveLength(1);
    expect(profReqs(ws2)).toHaveLength(0);
    ws2.onmessage?.({ data: JSON.stringify(["EVENT", "tentacle-main", note]) });
    await vi.advanceTimersByTimeAsync(450);
    expect(profReqs(ws2)).toHaveLength(1);
    const reqs1 = profReqs(ws1);
    expect((reqs1[reqs1.length - 1][2] as { authors: string[] }).authors).toEqual([note.pubkey]);
  });

  it("promotes a later observed relay when a target relay is removed", async () => {
    FakeWS.instances = [];
    const pool = new RelayPool();
    pool.setRelays(["wss://r1.example.com", "wss://r2.example.com", "wss://r3.example.com"]);
    const [ws1, ws2, ws3] = FakeWS.instances;
    open(ws1);
    open(ws2);
    open(ws3);
    const note = finalizeEvent(
      { kind: 1, created_at: 100, tags: [], content: "hi" },
      generateSecretKey(),
    );
    for (const ws of [ws1, ws2, ws3])
      ws.onmessage?.({ data: JSON.stringify(["EVENT", "tentacle-main", note]) });
    pool.wantProfiles([note.pubkey]);
    await vi.advanceTimersByTimeAsync(450);
    expect(profReqs(ws3)).toHaveLength(0);
    pool.setRelays(["wss://r1.example.com", "wss://r3.example.com"]);
    await vi.advanceTimersByTimeAsync(450);
    expect(profReqs(ws3)).toHaveLength(1);
    expect((profReqs(ws3)[0][2] as { authors: string[] }).authors).toEqual([note.pubkey]);
  });

  it("asks a fresh relay when no observed relay remains", async () => {
    FakeWS.instances = [];
    const pool = new RelayPool();
    pool.setRelays(["wss://r1.example.com", "wss://r2.example.com"]);
    const [ws1, ws2] = FakeWS.instances;
    open(ws1);
    open(ws2);
    const note = finalizeEvent(
      { kind: 1, created_at: 100, tags: [], content: "hi" },
      generateSecretKey(),
    );
    ws1.onmessage?.({ data: JSON.stringify(["EVENT", "tentacle-main", note]) });
    pool.wantProfiles([note.pubkey]);
    await vi.advanceTimersByTimeAsync(450);
    expect(profReqs(ws2)).toHaveLength(0);
    pool.setRelays(["wss://r9.example.com"]);
    const ws9 = FakeWS.instances[2];
    open(ws9);
    expect(profReqs(ws9)).toHaveLength(1);
    expect((profReqs(ws9)[0][2] as { authors: string[] }).authors).toEqual([note.pubkey]);
  });

  it("flushes within a bounded wait while observations keep arriving", async () => {
    FakeWS.instances = [];
    const pool = new RelayPool();
    pool.setRelays(["wss://r1.example.com"]);
    const ws = FakeWS.instances[0];
    open(ws);
    const notes = Array.from({ length: 20 }, () =>
      finalizeEvent({ kind: 1, created_at: 100, tags: [], content: "hi" }, generateSecretKey()),
    );
    pool.wantProfiles(notes.map((n) => n.pubkey));
    for (const note of notes.slice(0, 14)) {
      ws.onmessage?.({ data: JSON.stringify(["EVENT", "tentacle-main", note]) });
      await vi.advanceTimersByTimeAsync(120);
    }
    expect(profReqs(ws).length).toBeGreaterThanOrEqual(1);
  });

  it("connects only once when the relay list repeats a url", () => {
    FakeWS.instances = [];
    const pool = new RelayPool();
    pool.setRelays(["wss://r1.example.com", "wss://r1.example.com"]);
    expect(FakeWS.instances).toHaveLength(1);
  });

  it("keeps a wanted author's sources when observations overflow", async () => {
    FakeWS.instances = [];
    const pool = new RelayPool();
    pool.setRelays(["wss://r1.example.com", "wss://r2.example.com"]);
    const [ws1, ws2] = FakeWS.instances;
    open(ws1);
    open(ws2);
    const note = finalizeEvent(
      { kind: 1, created_at: 100, tags: [], content: "hi" },
      generateSecretKey(),
    );
    ws1.onmessage?.({ data: JSON.stringify(["EVENT", "tentacle-main", note]) });
    pool.wantProfiles([note.pubkey]);
    await vi.advanceTimersByTimeAsync(450);
    expect(profReqs(ws2)).toHaveLength(0);
    Array.from({ length: 1000 }, (_, i) => `flood-${i}`).forEach((pk) =>
      pool.noteAuthorSource(pk, "wss://r1.example.com"),
    );
    const other = finalizeEvent(
      { kind: 1, created_at: 100, tags: [], content: "yo" },
      generateSecretKey(),
    );
    pool.wantProfiles([other.pubkey]);
    await vi.advanceTimersByTimeAsync(450);
    const authors2 = profReqs(ws2).flatMap((m) => (m[2] as { authors: string[] }).authors);
    expect(authors2).toContain(other.pubkey);
    expect(authors2).not.toContain(note.pubkey);
  });

  it("does not re-issue for observations that cannot change the targets", async () => {
    FakeWS.instances = [];
    const pool = new RelayPool();
    pool.setRelays(["wss://r1.example.com", "wss://r2.example.com", "wss://r3.example.com"]);
    const [ws1, ws2, ws3] = FakeWS.instances;
    open(ws1);
    open(ws2);
    open(ws3);
    const note = finalizeEvent(
      { kind: 1, created_at: 100, tags: [], content: "hi" },
      generateSecretKey(),
    );
    const deliver = (ws: FakeWS) =>
      ws.onmessage?.({ data: JSON.stringify(["EVENT", "tentacle-main", note]) });
    pool.wantProfiles([note.pubkey]);
    await vi.advanceTimersByTimeAsync(450);
    deliver(ws1);
    await vi.advanceTimersByTimeAsync(450);
    deliver(ws2);
    await vi.advanceTimersByTimeAsync(450);
    const snap = [ws1, ws2, ws3].map((w) => w.sent.length);
    deliver(ws3);
    await vi.advanceTimersByTimeAsync(450);
    expect([ws1, ws2, ws3].map((w) => w.sent.length)).toEqual(snap);
    const other = finalizeEvent(
      { kind: 1, created_at: 100, tags: [], content: "yo" },
      generateSecretKey(),
    );
    ws1.onmessage?.({ data: JSON.stringify(["EVENT", "tentacle-main", other]) });
    await vi.advanceTimersByTimeAsync(450);
    expect([ws1, ws2, ws3].map((w) => w.sent.length)).toEqual(snap);
  });

  it("keeps the target when the same relay delivers the author again", async () => {
    FakeWS.instances = [];
    const pool = new RelayPool();
    pool.setRelays(["wss://r1.example.com", "wss://r2.example.com"]);
    const [ws1, ws2] = FakeWS.instances;
    open(ws1);
    open(ws2);
    const note = finalizeEvent(
      { kind: 1, created_at: 100, tags: [], content: "hi" },
      generateSecretKey(),
    );
    const deliver = () =>
      ws1.onmessage?.({ data: JSON.stringify(["EVENT", "tentacle-main", note]) });
    pool.wantProfiles([note.pubkey]);
    deliver();
    await vi.advanceTimersByTimeAsync(450);
    expect(profReqs(ws2)).toHaveLength(0);
    deliver();
    const other = finalizeEvent(
      { kind: 1, created_at: 100, tags: [], content: "yo" },
      generateSecretKey(),
    );
    pool.wantProfiles([other.pubkey]);
    await vi.advanceTimersByTimeAsync(450);
    const authors2 = profReqs(ws2).flatMap((m) => (m[2] as { authors: string[] }).authors);
    expect(authors2).toContain(other.pubkey);
    expect(authors2).not.toContain(note.pubkey);
  });

  it("keeps recently observed sources when observations overflow", async () => {
    FakeWS.instances = [];
    const pool = new RelayPool();
    pool.setRelays(["wss://r1.example.com", "wss://r2.example.com", "wss://r3.example.com"]);
    const [ws1, ws2, ws3] = FakeWS.instances;
    open(ws1);
    open(ws2);
    open(ws3);
    const pk = "c".repeat(64);
    pool.noteAuthorSource(pk, "wss://r1.example.com");
    Array.from({ length: 999 }, (_, i) => `flood-${i}`).forEach((f) =>
      pool.noteAuthorSource(f, "wss://r1.example.com"),
    );
    pool.noteAuthorSource(pk, "wss://r2.example.com");
    pool.noteAuthorSource("flood-last", "wss://r1.example.com");
    pool.wantProfiles([pk]);
    await vi.advanceTimersByTimeAsync(450);
    expect(profReqs(ws1)).toHaveLength(1);
    expect(profReqs(ws2)).toHaveLength(1);
    expect(profReqs(ws3)).toHaveLength(0);
  });

  it("treats an evicted author as unobserved", async () => {
    FakeWS.instances = [];
    const pool = new RelayPool();
    pool.setRelays(["wss://r1.example.com", "wss://r2.example.com", "wss://r3.example.com"]);
    const [ws1, ws2, ws3] = FakeWS.instances;
    open(ws1);
    open(ws2);
    open(ws3);
    const pk = "d".repeat(64);
    pool.noteAuthorSource(pk, "wss://r1.example.com");
    Array.from({ length: 999 }, (_, i) => `flood-${i}`).forEach((f) =>
      pool.noteAuthorSource(f, "wss://r1.example.com"),
    );
    pool.noteAuthorSource("flood-last", "wss://r1.example.com");
    pool.wantProfiles([pk]);
    await vi.advanceTimersByTimeAsync(450);
    expect(profReqs(ws1)).toHaveLength(1);
    expect(profReqs(ws2)).toHaveLength(1);
    expect(profReqs(ws3)).toHaveLength(1);
  });

  it("keeps sources refreshed by a repeat delivery when observations overflow", async () => {
    FakeWS.instances = [];
    const pool = new RelayPool();
    pool.setRelays(["wss://r1.example.com", "wss://r2.example.com", "wss://r3.example.com"]);
    const [ws1, ws2, ws3] = FakeWS.instances;
    open(ws1);
    open(ws2);
    open(ws3);
    const pk = "e".repeat(64);
    pool.noteAuthorSource(pk, "wss://r1.example.com");
    Array.from({ length: 999 }, (_, i) => `flood-${i}`).forEach((f) =>
      pool.noteAuthorSource(f, "wss://r1.example.com"),
    );
    pool.noteAuthorSource(pk, "wss://r1.example.com");
    pool.noteAuthorSource("flood-last", "wss://r1.example.com");
    pool.wantProfiles([pk]);
    await vi.advanceTimersByTimeAsync(450);
    expect(profReqs(ws1)).toHaveLength(1);
    expect(profReqs(ws2)).toHaveLength(0);
    expect(profReqs(ws3)).toHaveLength(0);
  });

  it("does not re-issue for a repeat delivery or an unchanged relay set", async () => {
    FakeWS.instances = [];
    const pool = new RelayPool();
    pool.setRelays(["wss://r1.example.com", "wss://r2.example.com"]);
    const [ws1, ws2] = FakeWS.instances;
    open(ws1);
    open(ws2);
    const note = finalizeEvent(
      { kind: 1, created_at: 100, tags: [], content: "hi" },
      generateSecretKey(),
    );
    const deliver = () =>
      ws1.onmessage?.({ data: JSON.stringify(["EVENT", "tentacle-main", note]) });
    pool.wantProfiles([note.pubkey]);
    deliver();
    await vi.advanceTimersByTimeAsync(450);
    const snap = [ws1, ws2].map((w) => w.sent.length);
    deliver();
    await vi.advanceTimersByTimeAsync(450);
    expect([ws1, ws2].map((w) => w.sent.length)).toEqual(snap);
    pool.setRelays(["wss://r1.example.com", "wss://r2.example.com"]);
    await vi.advanceTimersByTimeAsync(450);
    expect([ws1, ws2].map((w) => w.sent.length)).toEqual(snap);
  });

  it("waits for the debounce before issuing profile subscriptions", async () => {
    FakeWS.instances = [];
    const pool = new RelayPool();
    pool.setRelays(["wss://r1.example.com"]);
    const ws = FakeWS.instances[0];
    open(ws);
    pool.wantProfiles([PK_A]);
    await vi.advanceTimersByTimeAsync(150);
    expect(profReqs(ws)).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(350);
    expect(profReqs(ws)).toHaveLength(1);
  });

  it("re-issues survivors when one relay is swapped for another", async () => {
    FakeWS.instances = [];
    const pool = new RelayPool();
    pool.setRelays(["wss://r1.example.com", "wss://r2.example.com", "wss://r3.example.com"]);
    const [ws1, ws2, ws3] = FakeWS.instances;
    open(ws1);
    open(ws2);
    open(ws3);
    const note = finalizeEvent(
      { kind: 1, created_at: 100, tags: [], content: "hi" },
      generateSecretKey(),
    );
    ws1.onmessage?.({ data: JSON.stringify(["EVENT", "tentacle-main", note]) });
    ws2.onmessage?.({ data: JSON.stringify(["EVENT", "tentacle-main", note]) });
    ws3.onmessage?.({ data: JSON.stringify(["EVENT", "tentacle-main", note]) });
    pool.wantProfiles([note.pubkey]);
    await vi.advanceTimersByTimeAsync(450);
    expect(profReqs(ws3)).toHaveLength(0);
    pool.setRelays(["wss://r2.example.com", "wss://r3.example.com", "wss://r9.example.com"]);
    const wsNew = FakeWS.instances[3];
    open(wsNew);
    await vi.advanceTimersByTimeAsync(450);
    expect(profReqs(ws3)).toHaveLength(1);
    expect((profReqs(ws3)[0][2] as { authors: string[] }).authors).toEqual([note.pubkey]);
    expect(profReqs(wsNew)).toHaveLength(0);
  });

  it("requests kind 0 events in profile subscriptions", async () => {
    FakeWS.instances = [];
    const pool = new RelayPool();
    pool.setRelays(["wss://r1.example.com"]);
    const ws = FakeWS.instances[0];
    open(ws);
    pool.wantProfiles([PK_A]);
    await vi.advanceTimersByTimeAsync(450);
    expect((profReqs(ws)[0][2] as { kinds: number[] }).kinds).toEqual([0]);
  });

  it("does not duplicate an author when force re-wants it", async () => {
    FakeWS.instances = [];
    const pool = new RelayPool();
    pool.setRelays(["wss://r1.example.com"]);
    const ws = FakeWS.instances[0];
    open(ws);
    pool.wantProfiles([PK_A, PK_B]);
    await vi.advanceTimersByTimeAsync(450);
    pool.wantProfiles([PK_A], true);
    await vi.advanceTimersByTimeAsync(450);
    const reqs = profReqs(ws);
    expect(reqs).toHaveLength(2);
    expect((reqs[1][2] as { authors: string[] }).authors).toEqual([PK_B, PK_A]);
  });

  it("does not issue profile subscriptions on a connection that is not open", () => {
    const pool = new RelayPool();
    pool.wantProfiles([PK_A]);
    const send = vi.fn();
    const conn = { status: "closed", send } as unknown as Parameters<
      RelayPool["sendProfileSubs"]
    >[0];
    pool.sendProfileSubs(conn);
    expect(send).not.toHaveBeenCalled();
  });

  it("does not settle while no relay is open", () => {
    FakeWS.instances = [];
    const pool = new RelayPool();
    let settled = 0;
    pool.onProfileSettled = () => settled++;
    pool.setRelays(["wss://r1.example.com"]);
    pool.wantProfiles([PK_A]);
    pool.setRelays([]);
    expect(settled).toBe(0);
  });

  it("settles only after EOSE for every profile chunk", async () => {
    FakeWS.instances = [];
    const pool = new RelayPool();
    let settled = 0;
    pool.onProfileSettled = () => settled++;
    pool.setRelays(["wss://r1.example.com"]);
    const ws = FakeWS.instances[0];
    open(ws);
    pool.wantProfiles(Array.from({ length: 251 }, (_, i) => i.toString(16).padStart(64, "0")));
    await vi.advanceTimersByTimeAsync(450);
    expect(profReqs(ws)).toHaveLength(2);
    eose(ws, "tentacle-prof-0");
    expect(settled).toBe(0);
    eose(ws, "tentacle-prof-1");
    expect(settled).toBe(1);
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
    await vi.advanceTimersByTimeAsync(450);
    expect(settled).toBe(0);
    eose(ws1, "tentacle-prof-0");
    expect(settled).toBe(0);
    eose(ws2, "tentacle-prof-0");
    expect(settled).toBe(1);
  });

  it("settles 8 seconds after the profile REQ when a relay stays silent", async () => {
    FakeWS.instances = [];
    const pool = new RelayPool();
    const settled: string[][] = [];
    pool.onProfileSettled = (pks) => settled.push(pks);
    pool.setRelays(["wss://r1.example.com", "wss://r2.example.com"]);
    const [ws1, ws2] = FakeWS.instances;
    open(ws1);
    open(ws2);
    pool.wantProfiles([PK_A]);
    await vi.advanceTimersByTimeAsync(300);
    expect(profReqs(ws1)).toHaveLength(1);
    eose(ws1, "tentacle-prof-0");
    await vi.advanceTimersByTimeAsync(7999);
    expect(settled).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(settled).toEqual([[PK_A]]);
    pool.setRelays([]);
  });

  it("does not extend an author deadline when later authors re-issue the REQ", async () => {
    FakeWS.instances = [];
    const pool = new RelayPool();
    const settled: string[][] = [];
    pool.onProfileSettled = (pks) => settled.push(pks);
    pool.setRelays(["wss://r1.example.com"]);
    open(FakeWS.instances[0]);
    pool.wantProfiles([PK_A]);
    await vi.advanceTimersByTimeAsync(300);
    await vi.advanceTimersByTimeAsync(4000);
    pool.wantProfiles([PK_B]);
    await vi.advanceTimersByTimeAsync(300);
    await vi.advanceTimersByTimeAsync(3699);
    expect(settled).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(settled).toEqual([[PK_A]]);
    await vi.advanceTimersByTimeAsync(4299);
    expect(settled).toEqual([[PK_A]]);
    await vi.advanceTimersByTimeAsync(1);
    expect(settled).toEqual([[PK_A], [PK_B]]);
    pool.setRelays([]);
  });

  it("still delivers a profile that arrives after the settle deadline", async () => {
    FakeWS.instances = [];
    const pool = new RelayPool();
    const settled: string[][] = [];
    const profiles: string[] = [];
    pool.onProfileSettled = (pks) => settled.push(pks);
    pool.onProfile = (ev) => profiles.push(ev.pubkey);
    pool.setRelays(["wss://r1.example.com"]);
    const ws = FakeWS.instances[0];
    open(ws);
    const late = finalizeEvent(
      { kind: 0, created_at: 100, tags: [], content: "{}" },
      generateSecretKey(),
    );
    pool.wantProfiles([late.pubkey]);
    await vi.advanceTimersByTimeAsync(8300);
    expect(settled).toEqual([[late.pubkey]]);
    ws.onmessage?.({ data: JSON.stringify(["EVENT", "tentacle-prof-0", late]) });
    expect(profiles).toEqual([late.pubkey]);
    pool.setRelays([]);
  });

  it("does not settle at the deadline after EOSE already settled", async () => {
    FakeWS.instances = [];
    const pool = new RelayPool();
    const settled: string[][] = [];
    pool.onProfileSettled = (pks) => settled.push(pks);
    pool.setRelays(["wss://r1.example.com"]);
    const ws = FakeWS.instances[0];
    open(ws);
    pool.wantProfiles([PK_A]);
    await vi.advanceTimersByTimeAsync(300);
    eose(ws, "tentacle-prof-0");
    expect(settled).toEqual([[PK_A]]);
    await vi.advanceTimersByTimeAsync(20000);
    expect(settled).toEqual([[PK_A]]);
    pool.setRelays([]);
  });

  it("restarts the deadline when every relay closes and one reconnects", async () => {
    FakeWS.instances = [];
    const pool = new RelayPool();
    const settled: string[][] = [];
    pool.onProfileSettled = (pks) => settled.push(pks);
    pool.setRelays(["wss://r1.example.com"]);
    const ws = FakeWS.instances[0];
    open(ws);
    pool.wantProfiles([PK_A]);
    await vi.advanceTimersByTimeAsync(300);
    ws.onclose?.();
    await vi.advanceTimersByTimeAsync(20000);
    expect(settled).toEqual([]);
    open(FakeWS.instances[FakeWS.instances.length - 1]);
    await vi.advanceTimersByTimeAsync(7999);
    expect(settled).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(settled).toEqual([[PK_A]]);
    pool.setRelays([]);
  });

  it("does not settle an author added before its REQ is flushed", async () => {
    FakeWS.instances = [];
    const pool = new RelayPool();
    const settled: string[][] = [];
    pool.onProfileSettled = (pks) => settled.push(pks);
    pool.setRelays(["wss://r1.example.com"]);
    const ws = FakeWS.instances[0];
    open(ws);
    pool.wantProfiles([PK_A]);
    await vi.advanceTimersByTimeAsync(300);
    pool.wantProfiles([PK_B]);
    eose(ws, "tentacle-prof-0");
    expect(settled).toEqual([[PK_A]]);
    await vi.advanceTimersByTimeAsync(300);
    await vi.advanceTimersByTimeAsync(7999);
    expect(settled).toEqual([[PK_A]]);
    await vi.advanceTimersByTimeAsync(1);
    expect(settled).toEqual([[PK_A], [PK_B]]);
    pool.setRelays([]);
  });

  it("settles at the deadline when the allowance leaves no profile slot", async () => {
    (globalThis as unknown as { fetch: unknown }).fetch = async () => ({
      ok: true,
      json: async () => ({ limitation: { max_subscriptions: 1 } }),
    });
    try {
      FakeWS.instances = [];
      const pool = new RelayPool();
      const settled: string[][] = [];
      pool.onProfileSettled = (pks) => settled.push(pks);
      pool.setRelays(["wss://r1.example.com"]);
      const ws = FakeWS.instances[0];
      open(ws);
      await vi.advanceTimersByTimeAsync(200);
      pool.wantProfiles([PK_A]);
      await vi.advanceTimersByTimeAsync(300);
      expect(profReqs(ws)).toHaveLength(0);
      expect(settled.flat()).toEqual([]);
      await vi.advanceTimersByTimeAsync(7999);
      expect(settled.flat()).toEqual([]);
      await vi.advanceTimersByTimeAsync(1);
      expect(settled.flat()).toEqual([PK_A]);
      pool.setRelays([]);
    } finally {
      (globalThis as unknown as { fetch: unknown }).fetch = async () => ({ ok: false });
    }
  });

  it("does not settle an author evicted past the cap before any REQ", async () => {
    FakeWS.instances = [];
    const pool = new RelayPool();
    const settled: string[][] = [];
    pool.onProfileSettled = (pks) => settled.push(pks);
    pool.setRelays(["wss://r1.example.com"]);
    open(FakeWS.instances[0]);
    const list = Array.from({ length: 1001 }, (_, i) => i.toString(16).padStart(64, "0"));
    pool.wantProfiles(list);
    await vi.advanceTimersByTimeAsync(300);
    await vi.advanceTimersByTimeAsync(8000);
    expect(settled.flat()).toHaveLength(1000);
    expect(settled.flat()).not.toContain(list[0]);
    pool.setRelays([]);
  });

  it("restarts the deadline after clearWants", async () => {
    FakeWS.instances = [];
    const pool = new RelayPool();
    const settled: string[][] = [];
    pool.onProfileSettled = (pks) => settled.push(pks);
    pool.setRelays(["wss://r1.example.com"]);
    open(FakeWS.instances[0]);
    pool.wantProfiles([PK_A]);
    await vi.advanceTimersByTimeAsync(300);
    await vi.advanceTimersByTimeAsync(4000);
    pool.clearWants();
    expect(vi.getTimerCount()).toBe(1);
    await vi.advanceTimersByTimeAsync(300);
    await vi.advanceTimersByTimeAsync(7999);
    expect(settled).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(settled).toEqual([[PK_A]]);
    pool.setRelays([]);
  });

  it("keeps the deadline when one of two relays closes", async () => {
    FakeWS.instances = [];
    const pool = new RelayPool();
    const settled: string[][] = [];
    pool.onProfileSettled = (pks) => settled.push(pks);
    pool.setRelays(["wss://r1.example.com", "wss://r2.example.com"]);
    const [ws1, ws2] = FakeWS.instances;
    open(ws1);
    open(ws2);
    pool.wantProfiles([PK_A]);
    await vi.advanceTimersByTimeAsync(300);
    ws2.onclose?.();
    await vi.advanceTimersByTimeAsync(7999);
    expect(settled).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(settled).toEqual([[PK_A]]);
    pool.setRelays([]);
  });

  it("does not settle an author again when a later author re-issues the REQ", async () => {
    FakeWS.instances = [];
    const pool = new RelayPool();
    const settled: string[][] = [];
    pool.onProfileSettled = (pks) => settled.push(pks);
    pool.setRelays(["wss://r1.example.com"]);
    const ws = FakeWS.instances[0];
    open(ws);
    pool.wantProfiles([PK_A]);
    await vi.advanceTimersByTimeAsync(300);
    eose(ws, "tentacle-prof-0");
    expect(settled).toEqual([[PK_A]]);
    pool.wantProfiles([PK_B]);
    await vi.advanceTimersByTimeAsync(300);
    await vi.advanceTimersByTimeAsync(7999);
    expect(settled).toEqual([[PK_A]]);
    await vi.advanceTimersByTimeAsync(1);
    expect(settled).toEqual([[PK_A], [PK_B]]);
    pool.setRelays([]);
  });

  it("settles a settled author again when it is wanted again", async () => {
    FakeWS.instances = [];
    const pool = new RelayPool();
    const settled: string[][] = [];
    pool.onProfileSettled = (pks) => settled.push(pks);
    pool.setRelays(["wss://r1.example.com"]);
    const ws = FakeWS.instances[0];
    open(ws);
    pool.wantProfiles([PK_A]);
    await vi.advanceTimersByTimeAsync(300);
    eose(ws, "tentacle-prof-0");
    expect(settled).toEqual([[PK_A]]);
    pool.wantProfiles([PK_A]);
    await vi.advanceTimersByTimeAsync(300);
    expect(profReqs(ws)).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(8000);
    expect(settled).toEqual([[PK_A], [PK_A]]);
    pool.setRelays([]);
  });

  it("does not settle at once when the allowance shrinks after the REQ", async () => {
    const info: { resolve: (v: unknown) => void } = { resolve: () => {} };
    (globalThis as unknown as { fetch: unknown }).fetch = () =>
      new Promise((resolve) => {
        info.resolve = resolve;
      });
    try {
      FakeWS.instances = [];
      const pool = new RelayPool();
      const settled: string[][] = [];
      pool.onProfileSettled = (pks) => settled.push(pks);
      pool.setRelays(["wss://r1.example.com"]);
      const ws = FakeWS.instances[0];
      open(ws);
      pool.wantProfiles([PK_A]);
      await vi.advanceTimersByTimeAsync(300);
      expect(profReqs(ws)).toHaveLength(1);
      info.resolve({
        ok: true,
        json: async () => ({ limitation: { max_subscriptions: 1 } }),
      });
      await vi.advanceTimersByTimeAsync(0);
      expect(settled.flat()).toEqual([]);
      await vi.advanceTimersByTimeAsync(8000);
      expect(settled.flat()).toEqual([PK_A]);
      pool.setRelays([]);
    } finally {
      (globalThis as unknown as { fetch: unknown }).fetch = async () => ({ ok: false });
    }
  });

  it("counts the deadline from the REQ when an author is issued late", async () => {
    const pool = new RelayPool();
    const settled: string[][] = [];
    pool.onProfileSettled = (pks) => settled.push(pks);
    pool.wantProfiles([PK_A]);
    const conn = {
      status: "open",
      url: "wss://r1.example.com",
      maxSubs: 1,
      send: vi.fn(),
    } as unknown as Parameters<RelayPool["sendProfileSubs"]>[0];
    pool.sendProfileSubs(conn);
    await vi.advanceTimersByTimeAsync(7000);
    (conn as unknown as { maxSubs: number | null }).maxSubs = null;
    pool.invalidatePlans();
    pool.sendProfileSubs(conn);
    await vi.advanceTimersByTimeAsync(7999);
    expect(settled).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(settled).toEqual([[PK_A]]);
  });

  it("expires issued authors while a newer author is still unissued", async () => {
    FakeWS.instances = [];
    const pool = new RelayPool();
    const settled: string[][] = [];
    pool.onProfileSettled = (pks) => settled.push(pks);
    pool.setRelays(["wss://r1.example.com"]);
    open(FakeWS.instances[0]);
    pool.wantProfiles([PK_A]);
    await vi.advanceTimersByTimeAsync(300);
    await vi.advanceTimersByTimeAsync(7900);
    pool.wantProfiles([PK_B]);
    await vi.advanceTimersByTimeAsync(100);
    expect(settled).toEqual([[PK_A]]);
    await vi.advanceTimersByTimeAsync(8200);
    expect(settled).toEqual([[PK_A], [PK_B]]);
    pool.setRelays([]);
  });

  it("settles a stamped author evicted past the cap at its deadline", async () => {
    FakeWS.instances = [];
    const pool = new RelayPool();
    const settled: string[][] = [];
    pool.onProfileSettled = (pks) => settled.push(pks);
    pool.setRelays(["wss://r1.example.com"]);
    open(FakeWS.instances[0]);
    const list = Array.from({ length: 1000 }, (_, i) => i.toString(16).padStart(64, "0"));
    pool.wantProfiles(list);
    await vi.advanceTimersByTimeAsync(300);
    pool.wantProfiles(["f".repeat(64)]);
    await vi.advanceTimersByTimeAsync(300);
    await vi.advanceTimersByTimeAsync(8000);
    expect(settled.flat()).toHaveLength(1001);
    expect(settled.flat()).toContain(list[0]);
    pool.setRelays([]);
  });

  it("clears the settle timer on EOSE and on losing every relay", async () => {
    FakeWS.instances = [];
    const pool = new RelayPool();
    pool.setRelays(["wss://r1.example.com"]);
    const ws = FakeWS.instances[0];
    open(ws);
    pool.wantProfiles([PK_A]);
    await vi.advanceTimersByTimeAsync(300);
    expect(vi.getTimerCount()).toBe(1);
    eose(ws, "tentacle-prof-0");
    expect(vi.getTimerCount()).toBe(0);
    pool.wantProfiles([PK_B]);
    await vi.advanceTimersByTimeAsync(300);
    expect(vi.getTimerCount()).toBe(1);
    ws.onclose?.();
    expect(vi.getTimerCount()).toBe(1);
    pool.setRelays([]);
  });

  it("settles on EOSE after a late-issued author is promoted", async () => {
    FakeWS.instances = [];
    const pool = new RelayPool();
    const settled: string[][] = [];
    pool.onProfileSettled = (pks) => settled.push(pks);
    pool.setRelays(["wss://r1.example.com", "wss://r2.example.com"]);
    const [ws1, ws2] = FakeWS.instances;
    open(ws1);
    open(ws2);
    const note = finalizeEvent(
      { kind: 1, created_at: 100, tags: [], content: "hi" },
      generateSecretKey(),
    );
    ws1.onmessage?.({ data: JSON.stringify(["EVENT", "tentacle-main", note]) });
    ws1.onclose?.();
    pool.wantProfiles([note.pubkey]);
    await vi.advanceTimersByTimeAsync(300);
    expect(profReqs(ws2)).toHaveLength(0);
    expect(settled.flat()).toEqual([]);
    await vi.advanceTimersByTimeAsync(5000);
    const ws1b = FakeWS.instances[2];
    open(ws1b);
    expect(profReqs(ws1b)).toHaveLength(1);
    eose(ws1b, "tentacle-prof-0");
    expect(settled.flat()).toEqual([note.pubkey]);
    pool.setRelays([]);
  });

  it("asks relays that connect later for already-wanted authors", async () => {
    FakeWS.instances = [];
    const pool = new RelayPool();
    pool.setRelays(["wss://r1.example.com"]);
    open(FakeWS.instances[0]);
    pool.wantProfiles([PK_A]);
    await vi.advanceTimersByTimeAsync(450);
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

  it("resubscribes contacts after a delay, but not when blocked", () => {
    const pool = new RelayPool();
    pool.setRelays(["wss://r1.example.com"]);
    const ws = FakeWS.instances[0];
    open(ws);
    pool.wantContacts(PK_A);
    const reqs = () => ws.sent.filter((m) => m[0] === "REQ" && m[1] === "tentacle-contacts");
    expect(reqs()).toHaveLength(1);
    ws.onmessage?.({
      data: JSON.stringify(["CLOSED", "tentacle-contacts", "rate-limited: slow down"]),
    });
    vi.advanceTimersByTime(5000);
    expect(reqs()).toHaveLength(2);
    ws.onmessage?.({ data: JSON.stringify(["CLOSED", "tentacle-contacts", "blocked: nope"]) });
    vi.advanceTimersByTime(120000);
    expect(reqs()).toHaveLength(2);
  });

  it("resubscribes reactions after a delay", () => {
    const pool = new RelayPool();
    pool.setRelays(["wss://r1.example.com"]);
    const ws = FakeWS.instances[0];
    open(ws);
    pool.setReactionTargets(["e".repeat(64)]);
    vi.advanceTimersByTime(1000);
    const reqs = () => ws.sent.filter((m) => m[0] === "REQ" && m[1] === "tentacle-react");
    expect(reqs()).toHaveLength(1);
    ws.onmessage?.({
      data: JSON.stringify(["CLOSED", "tentacle-react", "rate-limited: slow down"]),
    });
    vi.advanceTimersByTime(4999);
    expect(reqs()).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(reqs()).toHaveLength(2);
    pool.setReactionTargets([]);
    vi.advanceTimersByTime(1000);
    const closes = ws.sent.filter((m) => m[0] === "CLOSE" && m[1] === "tentacle-react");
    expect(closes).toHaveLength(1);
    pool.setRelays([]);
  });

  it("clears the reaction issued flag when the reaction subscription closes", () => {
    const pool = new RelayPool();
    pool.setRelays(["wss://r1.example.com"]);
    const ws = FakeWS.instances[0];
    open(ws);
    pool.setReactionTargets(["e".repeat(64)]);
    vi.advanceTimersByTime(1000);
    expect(ws.sent.filter((m) => m[0] === "REQ" && m[1] === "tentacle-react")).toHaveLength(1);
    ws.onmessage?.({
      data: JSON.stringify(["CLOSED", "tentacle-react", "rate-limited: slow down"]),
    });
    pool.setReactionTargets([]);
    vi.advanceTimersByTime(1000);
    expect(ws.sent.filter((m) => m[0] === "CLOSE" && m[1] === "tentacle-react")).toHaveLength(0);
    pool.setRelays([]);
  });

  it("keeps the reaction issued flag when another auxiliary subscription closes", () => {
    const pool = new RelayPool();
    pool.setRelays(["wss://r1.example.com"]);
    const ws = FakeWS.instances[0];
    open(ws);
    pool.setReactionTargets(["e".repeat(64)]);
    vi.advanceTimersByTime(1000);
    expect(ws.sent.filter((m) => m[0] === "REQ" && m[1] === "tentacle-react")).toHaveLength(1);
    pool.wantContacts(PK_A);
    ws.onmessage?.({
      data: JSON.stringify(["CLOSED", "tentacle-contacts", "rate-limited: slow down"]),
    });
    pool.setReactionTargets([]);
    vi.advanceTimersByTime(1000);
    expect(ws.sent.filter((m) => m[0] === "CLOSE" && m[1] === "tentacle-react")).toHaveLength(1);
    pool.setRelays([]);
  });

  it("does not send reaction REQs while the connection is in error state", () => {
    const pool = new RelayPool();
    pool.setRelays(["wss://r1.example.com"]);
    const ws = FakeWS.instances[0];
    open(ws);
    ws.onerror?.();
    pool.setReactionTargets(["e".repeat(64)]);
    vi.advanceTimersByTime(1000);
    expect(ws.sent.filter((m) => m[0] === "REQ" && m[1] === "tentacle-react")).toHaveLength(0);
    pool.setRelays([]);
  });

  it("does not close the reaction subscription again after reconnecting", () => {
    const pool = new RelayPool();
    pool.setRelays(["wss://r1.example.com"]);
    const ws = FakeWS.instances[0];
    open(ws);
    pool.setReactionTargets(["e".repeat(64)]);
    vi.advanceTimersByTime(1000);
    pool.setReactionTargets([]);
    vi.advanceTimersByTime(1000);
    expect(ws.sent.filter((m) => m[0] === "CLOSE" && m[1] === "tentacle-react")).toHaveLength(1);
    ws.onclose?.();
    vi.advanceTimersByTime(5000);
    expect(FakeWS.instances).toHaveLength(2);
    const ws2 = FakeWS.instances[1];
    open(ws2);
    expect(ws2.sent.filter((m) => m[0] === "CLOSE" && m[1] === "tentacle-react")).toHaveLength(0);
    pool.setRelays([]);
  });

  it("replans profile allowances after clearWants frees the meta slots", async () => {
    (globalThis as unknown as { fetch: unknown }).fetch = async () => ({
      ok: true,
      json: async () => ({ limitation: { max_subscriptions: 2 } }),
    });
    const pool = new RelayPool();
    pool.setRelays(["wss://r1.example.com"]);
    const ws = FakeWS.instances[0];
    open(ws);
    await vi.advanceTimersByTimeAsync(200);
    pool.wantContacts(PK_A);
    pool.wantProfiles([PK_A]);
    await vi.advanceTimersByTimeAsync(450);
    expect(profReqs(ws)).toHaveLength(0);
    pool.clearWants();
    ws.onclose?.();
    await vi.advanceTimersByTimeAsync(5000);
    expect(FakeWS.instances).toHaveLength(2);
    const ws2 = FakeWS.instances[1];
    open(ws2);
    expect(profReqs(ws2)).toHaveLength(1);
    pool.setRelays([]);
    (globalThis as unknown as { fetch: unknown }).fetch = async () => ({ ok: false });
  });

  it("backs off auxiliary resubscriptions and stops at the attempt cap", () => {
    const pool = new RelayPool();
    pool.setRelays(["wss://r1.example.com"]);
    const ws = FakeWS.instances[0];
    open(ws);
    pool.wantContacts(PK_A);
    const reqs = () => ws.sent.filter((m) => m[0] === "REQ" && m[1] === "tentacle-contacts");
    const closed = () =>
      ws.onmessage?.({
        data: JSON.stringify(["CLOSED", "tentacle-contacts", "rate-limited: slow down"]),
      });
    expect(reqs()).toHaveLength(1);
    closed();
    vi.advanceTimersByTime(4999);
    expect(reqs()).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(reqs()).toHaveLength(2);
    closed();
    vi.advanceTimersByTime(9999);
    expect(reqs()).toHaveLength(2);
    vi.advanceTimersByTime(1);
    expect(reqs()).toHaveLength(3);
    closed();
    vi.advanceTimersByTime(20000);
    expect(reqs()).toHaveLength(4);
    closed();
    vi.advanceTimersByTime(40000);
    expect(reqs()).toHaveLength(5);
    closed();
    vi.advanceTimersByTime(300000);
    expect(reqs()).toHaveLength(5);
  });

  it("resets the auxiliary resubscribe backoff when the contacts subscription EOSEs", () => {
    const pool = new RelayPool();
    pool.setRelays(["wss://r1.example.com"]);
    const ws = FakeWS.instances[0];
    open(ws);
    pool.wantContacts(PK_A);
    const reqs = () => ws.sent.filter((m) => m[0] === "REQ" && m[1] === "tentacle-contacts");
    const closed = () =>
      ws.onmessage?.({
        data: JSON.stringify(["CLOSED", "tentacle-contacts", "rate-limited: slow down"]),
      });
    expect(reqs()).toHaveLength(1);
    closed();
    vi.advanceTimersByTime(5000);
    expect(reqs()).toHaveLength(2);
    ws.onmessage?.({ data: JSON.stringify(["EOSE", "tentacle-contacts"]) });
    closed();
    vi.advanceTimersByTime(4999);
    expect(reqs()).toHaveLength(2);
    vi.advanceTimersByTime(1);
    expect(reqs()).toHaveLength(3);
    pool.setRelays([]);
  });

  it("resets the auxiliary resubscribe backoff when the reaction subscription EOSEs", () => {
    const pool = new RelayPool();
    pool.setRelays(["wss://r1.example.com"]);
    const ws = FakeWS.instances[0];
    open(ws);
    pool.setReactionTargets(["e".repeat(64)]);
    vi.advanceTimersByTime(1000);
    const reqs = () => ws.sent.filter((m) => m[0] === "REQ" && m[1] === "tentacle-react");
    const closed = () =>
      ws.onmessage?.({
        data: JSON.stringify(["CLOSED", "tentacle-react", "rate-limited: slow down"]),
      });
    expect(reqs()).toHaveLength(1);
    closed();
    vi.advanceTimersByTime(5000);
    expect(reqs()).toHaveLength(2);
    ws.onmessage?.({ data: JSON.stringify(["EOSE", "tentacle-react"]) });
    closed();
    vi.advanceTimersByTime(4999);
    expect(reqs()).toHaveLength(2);
    vi.advanceTimersByTime(1);
    expect(reqs()).toHaveLength(3);
    pool.setRelays([]);
  });

  it("resubscribes auxiliary subscriptions again after reconnecting past the attempt cap", () => {
    const pool = new RelayPool();
    pool.setRelays(["wss://r1.example.com"]);
    const ws = FakeWS.instances[0];
    open(ws);
    pool.wantContacts(PK_A);
    const reqs = (sock: FakeWS) =>
      sock.sent.filter((m) => m[0] === "REQ" && m[1] === "tentacle-contacts");
    const closed = (sock: FakeWS) =>
      sock.onmessage?.({
        data: JSON.stringify(["CLOSED", "tentacle-contacts", "rate-limited: slow down"]),
      });
    for (const d of [5000, 10000, 20000, 40000]) {
      closed(ws);
      vi.advanceTimersByTime(d);
    }
    expect(reqs(ws)).toHaveLength(5);
    closed(ws);
    vi.advanceTimersByTime(300000);
    expect(reqs(ws)).toHaveLength(5);
    ws.onclose?.();
    vi.advanceTimersByTime(5000);
    expect(FakeWS.instances).toHaveLength(2);
    const ws2 = FakeWS.instances[1];
    open(ws2);
    expect(reqs(ws2)).toHaveLength(1);
    closed(ws2);
    vi.advanceTimersByTime(4999);
    expect(reqs(ws2)).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(reqs(ws2)).toHaveLength(2);
    pool.setRelays([]);
  });

  it("resubscribes auxiliary subscriptions again after an EOSE past the attempt cap", () => {
    const pool = new RelayPool();
    pool.setRelays(["wss://r1.example.com"]);
    const ws = FakeWS.instances[0];
    open(ws);
    pool.wantContacts(PK_A);
    const reqs = () => ws.sent.filter((m) => m[0] === "REQ" && m[1] === "tentacle-contacts");
    const closed = () =>
      ws.onmessage?.({
        data: JSON.stringify(["CLOSED", "tentacle-contacts", "rate-limited: slow down"]),
      });
    for (const d of [5000, 10000, 20000, 40000]) {
      closed();
      vi.advanceTimersByTime(d);
    }
    expect(reqs()).toHaveLength(5);
    closed();
    vi.advanceTimersByTime(300000);
    expect(reqs()).toHaveLength(5);
    pool.wantContacts(PK_A);
    expect(reqs()).toHaveLength(6);
    ws.onmessage?.({ data: JSON.stringify(["EOSE", "tentacle-contacts"]) });
    closed();
    vi.advanceTimersByTime(4999);
    expect(reqs()).toHaveLength(6);
    vi.advanceTimersByTime(1);
    expect(reqs()).toHaveLength(7);
    pool.setRelays([]);
  });

  it("does not send reaction REQs while connecting and closes only once", () => {
    const pool = new RelayPool();
    pool.setRelays(["wss://r1.example.com"]);
    const ws = FakeWS.instances[0];
    pool.setReactionTargets(["e".repeat(64)]);
    vi.advanceTimersByTime(1000);
    expect(ws.sent.filter((m) => m[1] === "tentacle-react")).toHaveLength(0);
    open(ws);
    vi.advanceTimersByTime(1000);
    pool.setReactionTargets(["f".repeat(64)]);
    vi.advanceTimersByTime(1000);
    expect(ws.sent.filter((m) => m[0] === "REQ" && m[1] === "tentacle-react")).toHaveLength(2);
    pool.setReactionTargets([]);
    vi.advanceTimersByTime(1000);
    pool.setReactionTargets(["f".repeat(64)]);
    vi.advanceTimersByTime(1000);
    pool.setReactionTargets([]);
    vi.advanceTimersByTime(1000);
    const closes = ws.sent.filter((m) => m[0] === "CLOSE" && m[1] === "tentacle-react");
    expect(closes).toHaveLength(2);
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
    const authId = (auth![1] as { id: string }).id;
    ws.onmessage?.({ data: JSON.stringify(["OK", authId, true, ""]) });
    expect(mainReqs(ws)).toHaveLength(2);
    vi.advanceTimersByTime(60000);
    expect(mainReqs(ws)).toHaveLength(2);
  });

  it("does not resubscribe on an OK frame before any AUTH challenge", () => {
    const pool = new RelayPool();
    pool.setRelays(["wss://r1.example.com"]);
    const ws = FakeWS.instances[0];
    open(ws);
    closedMain(ws, "auth-required: we require auth");
    ws.onmessage?.({ data: JSON.stringify(["OK", "", true, ""]) });
    ws.onmessage?.({ data: JSON.stringify(["OK", "Stryker was here!", true, ""]) });
    expect(mainReqs(ws)).toHaveLength(1);
    ws.onmessage?.({ data: JSON.stringify(["AUTH", "challenge-1"]) });
    const auth = ws.sent.find((m) => m[0] === "AUTH");
    const authId = (auth![1] as { id: string }).id;
    ws.onmessage?.({ data: JSON.stringify(["OK", authId, true, ""]) });
    expect(mainReqs(ws)).toHaveLength(2);
  });

  it("re-issues the main REQ without closing ids that are still wanted", () => {
    const pool = new RelayPool();
    pool.setRelays(["wss://r1.example.com"]);
    const ws = FakeWS.instances[0];
    open(ws);
    expect(ws.sent.filter((m) => m[0] === "CLOSE")).toHaveLength(0);
    closedMain(ws, "auth-required: we require auth");
    ws.onmessage?.({ data: JSON.stringify(["AUTH", "challenge-1"]) });
    const auth = ws.sent.find((m) => m[0] === "AUTH");
    const authId = (auth![1] as { id: string }).id;
    ws.onmessage?.({ data: JSON.stringify(["OK", authId, true, ""]) });
    expect(mainReqs(ws)).toHaveLength(2);
    expect(ws.sent.filter((m) => m[0] === "CLOSE")).toHaveLength(0);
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
  it("requests kinds 1 and 5 with a since of now on the main subscription", () => {
    FakeWS.instances = [];
    const pool = new RelayPool();
    pool.setRelays(["wss://r1.example.com"]);
    const ws = FakeWS.instances[0];
    open(ws);
    const req = ws.sent.find((m) => m[0] === "REQ" && m[1] === "tentacle-main");
    expect(req).toBeTruthy();
    const filter = req?.[2] as { kinds: number[]; since: number };
    expect(filter.kinds).toEqual([1, 5]);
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

describe("RelayPool deletion routing", () => {
  it("routes kind:5 e-tags to onDelete with the deleter pubkey", () => {
    FakeWS.instances = [];
    const pool = new RelayPool();
    const deleted: [string, string][] = [];
    pool.onDelete = (id, pk) => deleted.push([id, pk]);
    pool.setRelays(["wss://r1.example.com"]);
    const ws = FakeWS.instances[0];
    open(ws);
    const sk = generateSecretKey();
    const targetA = "a".repeat(64);
    const targetB = "b".repeat(64);
    const del = finalizeEvent(
      {
        kind: 5,
        created_at: 100,
        tags: [
          ["e", targetA],
          ["e", targetB],
          ["a", "30023:xyz"],
        ],
        content: "",
      },
      sk,
    );
    ws.onmessage?.({ data: JSON.stringify(["EVENT", "tentacle-main", del]) });
    expect(deleted).toEqual([
      [targetA, del.pubkey],
      [targetB, del.pubkey],
    ]);
  });
});

describe("RelayPool expiration on arrival", () => {
  it("drops every kind already expired on arrival and does not note its author source", async () => {
    FakeWS.instances = [];
    const pool = new RelayPool();
    const seen: string[] = [];
    pool.onEvent = (ev) => seen.push(`note:${ev.id}`);
    pool.onDelete = (id, pubkey) => seen.push(`delete:${id}:${pubkey}`);
    pool.onReaction = (ev) => seen.push(`reaction:${ev.id}`);
    pool.onProfile = (ev) => seen.push(`profile:${ev.id}`);
    pool.onContacts = (ev) => seen.push(`contacts:${ev.id}`);
    pool.onRelayList = (ev) => seen.push(`list:${ev.id}`);
    pool.setRelays(["wss://r1.example.com", "wss://r2.example.com"]);
    const [ws1, ws2] = FakeWS.instances;
    open(ws1);
    open(ws2);
    const sk = generateSecretKey();
    const now = Math.floor(Date.now() / 1000);
    const expired = [1, 5, 7, 0, 3, 10002].map((kind) =>
      finalizeEvent(
        {
          kind,
          created_at: now - 3600,
          tags: [
            ["expiration", String(now - 60)],
            ["e", "a".repeat(64)],
          ],
          content: kind === 0 ? "{}" : "",
        },
        sk,
      ),
    );
    const push = (ev: unknown) =>
      ws1.onmessage?.({ data: JSON.stringify(["EVENT", "tentacle-main", ev]) });
    expired.forEach(push);
    expect(seen).toEqual([]);
    const live = finalizeEvent(
      {
        kind: 1,
        created_at: now - 3600,
        tags: [["expiration", String(now + 3600)]],
        content: "live",
      },
      generateSecretKey(),
    );
    push(live);
    expect(seen).toEqual([`note:${live.id}`]);
    pool.wantProfiles([expired[0].pubkey]);
    await vi.advanceTimersByTimeAsync(450);
    expect(profReqs(ws1)).toHaveLength(1);
    expect(profReqs(ws2)).toHaveLength(1);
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
    await vi.advanceTimersByTimeAsync(450);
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
    await vi.advanceTimersByTimeAsync(450);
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
    await vi.advanceTimersByTimeAsync(450);
    const authors = allAuthors(ws);
    expect(authors).toHaveLength(1000);
    expect(authors).not.toContain(list[0]);
    expect(authors).toContain(list[1000]);
  });
});

import { closedAction, parseRelayMessage, reconnectDelay, resubDelayMs } from "./pool";

describe("parseRelayMessage", () => {
  it("parses an EVENT frame", () => {
    const ev = { id: "x", kind: 1 };
    expect(parseRelayMessage(JSON.stringify(["EVENT", "sub1", ev]))).toEqual({
      type: "EVENT",
      event: ev,
    });
  });

  it("parses EOSE, CLOSED, OK and AUTH frames", () => {
    expect(parseRelayMessage('["EOSE","sub1"]')).toEqual({ type: "EOSE", subId: "sub1" });
    expect(parseRelayMessage('["CLOSED","sub1","auth-required: nope"]')).toEqual({
      type: "CLOSED",
      subId: "sub1",
      message: "auth-required: nope",
    });
    expect(parseRelayMessage('["CLOSED","sub1"]')).toEqual({
      type: "CLOSED",
      subId: "sub1",
      message: "",
    });
    expect(parseRelayMessage('["OK","ev1",true]')).toEqual({
      type: "OK",
      eventId: "ev1",
      ok: true,
    });
    expect(parseRelayMessage('["AUTH","chal"]')).toEqual({ type: "AUTH", challenge: "chal" });
  });

  it("does not let later branches claim frames meant for earlier ones", () => {
    expect(parseRelayMessage('["EOSE","sub1",{}]')).toEqual({ type: "EOSE", subId: "sub1" });
    expect(parseRelayMessage('["AUTH","chal",true]')).toEqual({ type: "AUTH", challenge: "chal" });
    expect(parseRelayMessage('["NOTICE","x",true]')).toBeNull();
    expect(parseRelayMessage('["EVENT","sub1","str"]')).toBeNull();
    expect(parseRelayMessage('["OK",42,true]')).toBeNull();
    expect(parseRelayMessage('["AUTH",42]')).toBeNull();
  });

  it("returns null for malformed frames", () => {
    expect(parseRelayMessage("not json")).toBeNull();
    expect(parseRelayMessage("{}")).toBeNull();
    expect(parseRelayMessage('["NOTICE","hi"]')).toBeNull();
    expect(parseRelayMessage('["EVENT","sub1",null]')).toBeNull();
    expect(parseRelayMessage('["EOSE",42]')).toBeNull();
    expect(parseRelayMessage('["OK","ev1","yes"]')).toBeNull();
  });
});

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

describe("RelayPool connection lifecycle", () => {
  it("tracks status through connecting, open and error, defaulting unknown relays to closed", () => {
    FakeWS.instances = [];
    const pool = new RelayPool();
    const seen: [string, string][] = [];
    pool.onStatus = (url, st) => seen.push([url, st]);
    expect(pool.statusOf("wss://none.example.com")).toBe("closed");
    pool.setRelays(["wss://r1.example.com"]);
    const ws = FakeWS.instances[0];
    expect(pool.statusOf("wss://r1.example.com")).toBe("connecting");
    open(ws);
    expect(pool.statusOf("wss://r1.example.com")).toBe("open");
    ws.onerror?.();
    expect(pool.statusOf("wss://r1.example.com")).toBe("error");
    expect(seen).toEqual([
      ["wss://r1.example.com", "connecting"],
      ["wss://r1.example.com", "open"],
      ["wss://r1.example.com", "error"],
    ]);
  });

  it("reconnects after an unexpected close but not after a deliberate removal", () => {
    vi.useFakeTimers();
    try {
      FakeWS.instances = [];
      const pool = new RelayPool();
      pool.setRelays(["wss://r1.example.com"]);
      const ws = FakeWS.instances[0];
      open(ws);
      ws.onclose?.();
      expect(pool.statusOf("wss://r1.example.com")).toBe("closed");
      vi.advanceTimersByTime(5000);
      expect(FakeWS.instances).toHaveLength(2);
      pool.setRelays([]);
      const ws2 = FakeWS.instances[1];
      ws2.onclose?.();
      vi.advanceTimersByTime(60000);
      expect(FakeWS.instances).toHaveLength(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("backs off reconnects exponentially and resets after a successful open", () => {
    vi.useFakeTimers();
    const rand = vi.spyOn(Math, "random").mockReturnValue(0);
    try {
      FakeWS.instances = [];
      const pool = new RelayPool();
      pool.setRelays(["wss://r1.example.com"]);
      FakeWS.instances[0].onclose?.();
      vi.advanceTimersByTime(999);
      expect(FakeWS.instances).toHaveLength(1);
      vi.advanceTimersByTime(1);
      expect(FakeWS.instances).toHaveLength(2);
      FakeWS.instances[1].onclose?.();
      vi.advanceTimersByTime(1999);
      expect(FakeWS.instances).toHaveLength(2);
      vi.advanceTimersByTime(1);
      expect(FakeWS.instances).toHaveLength(3);
      open(FakeWS.instances[2]);
      FakeWS.instances[2].onclose?.();
      vi.advanceTimersByTime(1000);
      expect(FakeWS.instances).toHaveLength(4);
      pool.setRelays([]);
    } finally {
      rand.mockRestore();
      vi.useRealTimers();
    }
  });

  it("closes a connection still connecting after 10 seconds and reconnects with backoff", () => {
    const rand = vi.spyOn(Math, "random").mockReturnValue(0);
    try {
      FakeWS.instances = [];
      const pool = new RelayPool();
      pool.setRelays(["wss://r1.example.com"]);
      const ws = FakeWS.instances[0];
      vi.advanceTimersByTime(9999);
      expect(pool.statusOf("wss://r1.example.com")).toBe("connecting");
      expect(ws.readyState).toBe(0);
      vi.advanceTimersByTime(1);
      expect(pool.statusOf("wss://r1.example.com")).toBe("closed");
      expect(ws.readyState).toBe(3);
      expect(FakeWS.instances).toHaveLength(1);
      vi.advanceTimersByTime(999);
      expect(FakeWS.instances).toHaveLength(1);
      vi.advanceTimersByTime(1);
      expect(FakeWS.instances).toHaveLength(2);
      expect(pool.statusOf("wss://r1.example.com")).toBe("connecting");
      vi.advanceTimersByTime(10000);
      expect(pool.statusOf("wss://r1.example.com")).toBe("closed");
      vi.advanceTimersByTime(1999);
      expect(FakeWS.instances).toHaveLength(2);
      vi.advanceTimersByTime(1);
      expect(FakeWS.instances).toHaveLength(3);
      pool.setRelays([]);
    } finally {
      rand.mockRestore();
    }
  });

  it("does not time out a connection that opened, even if it stays silent", () => {
    FakeWS.instances = [];
    const pool = new RelayPool();
    pool.setRelays(["wss://r1.example.com"]);
    const ws = FakeWS.instances[0];
    open(ws);
    vi.advanceTimersByTime(60000);
    expect(pool.statusOf("wss://r1.example.com")).toBe("open");
    expect(ws.readyState).toBe(1);
    ws.onerror?.();
    vi.advanceTimersByTime(60000);
    expect(ws.readyState).toBe(1);
    expect(FakeWS.instances).toHaveLength(1);
    pool.setRelays([]);
  });

  it("times out a connection that errored before opening without closing", () => {
    const rand = vi.spyOn(Math, "random").mockReturnValue(0);
    try {
      FakeWS.instances = [];
      const pool = new RelayPool();
      pool.setRelays(["wss://r1.example.com"]);
      const ws = FakeWS.instances[0];
      vi.advanceTimersByTime(9999);
      ws.onerror?.();
      expect(pool.statusOf("wss://r1.example.com")).toBe("error");
      expect(ws.readyState).toBe(0);
      vi.advanceTimersByTime(1);
      expect(pool.statusOf("wss://r1.example.com")).toBe("closed");
      expect(ws.readyState).toBe(3);
      vi.advanceTimersByTime(1000);
      expect(FakeWS.instances).toHaveLength(2);
      pool.setRelays([]);
    } finally {
      rand.mockRestore();
    }
  });

  it("ignores late events from a timed-out socket after reconnecting", () => {
    const rand = vi.spyOn(Math, "random").mockReturnValue(0);
    try {
      FakeWS.instances = [];
      const pool = new RelayPool();
      pool.setRelays(["wss://r1.example.com"]);
      const ws = FakeWS.instances[0];
      vi.advanceTimersByTime(11000);
      expect(FakeWS.instances).toHaveLength(2);
      const ws2 = FakeWS.instances[1];
      open(ws2);
      const sent = ws2.sent.length;
      open(ws);
      ws.onerror?.();
      ws.onmessage?.({ data: JSON.stringify(["AUTH", "challenge"]) });
      ws.onclose?.();
      expect(pool.statusOf("wss://r1.example.com")).toBe("open");
      expect(ws2.sent).toHaveLength(sent);
      expect(ws.sent).toHaveLength(0);
      vi.advanceTimersByTime(60000);
      expect(FakeWS.instances).toHaveLength(2);
      expect(pool.statusOf("wss://r1.example.com")).toBe("open");
      pool.setRelays([]);
    } finally {
      rand.mockRestore();
    }
  });

  it("does not resurrect a connection from a late open after it closed", () => {
    const rand = vi.spyOn(Math, "random").mockReturnValue(0);
    try {
      FakeWS.instances = [];
      const pool = new RelayPool();
      pool.setRelays(["wss://r1.example.com"]);
      const ws = FakeWS.instances[0];
      ws.onclose?.();
      open(ws);
      expect(pool.statusOf("wss://r1.example.com")).toBe("closed");
      expect(ws.sent).toHaveLength(0);
      vi.advanceTimersByTime(1000);
      expect(FakeWS.instances).toHaveLength(2);
      expect(pool.statusOf("wss://r1.example.com")).toBe("connecting");
      pool.setRelays([]);
    } finally {
      rand.mockRestore();
    }
  });

  it("cancels the connecting timeout when a relay is removed", () => {
    FakeWS.instances = [];
    const pool = new RelayPool();
    const seen: string[] = [];
    pool.onStatus = (_url, st) => seen.push(st);
    pool.setRelays(["wss://r1.example.com"]);
    const ws = FakeWS.instances[0];
    ws.close = () => {
      ws.readyState = 3;
      ws.onclose?.();
    };
    pool.setRelays([]);
    expect(ws.readyState).toBe(3);
    expect(seen).toEqual(["connecting", "closed"]);
    open(ws);
    ws.onerror?.();
    ws.onclose?.();
    vi.advanceTimersByTime(60000);
    expect(FakeWS.instances).toHaveLength(1);
    expect(seen).toEqual(["connecting", "closed"]);
  });

  it("reconnects after a connecting timeout even if closing throws or closes synchronously", () => {
    const rand = vi.spyOn(Math, "random").mockReturnValue(0);
    try {
      FakeWS.instances = [];
      const pool = new RelayPool();
      const seen: string[] = [];
      pool.onStatus = (_url, st) => seen.push(st);
      pool.setRelays(["wss://r1.example.com"]);
      const ws = FakeWS.instances[0];
      ws.close = () => {
        throw new Error("close failed");
      };
      vi.advanceTimersByTime(10000);
      expect(pool.statusOf("wss://r1.example.com")).toBe("closed");
      vi.advanceTimersByTime(1000);
      expect(FakeWS.instances).toHaveLength(2);
      const ws2 = FakeWS.instances[1];
      ws2.close = () => {
        ws2.readyState = 3;
        ws2.onclose?.();
      };
      vi.advanceTimersByTime(10000);
      expect(seen.filter((st) => st === "closed")).toHaveLength(2);
      vi.advanceTimersByTime(1999);
      expect(FakeWS.instances).toHaveLength(2);
      vi.advanceTimersByTime(1);
      expect(FakeWS.instances).toHaveLength(3);
      pool.setRelays([]);
    } finally {
      rand.mockRestore();
    }
  });

  it("does not reconnect when removed during the connecting timeout notification", () => {
    FakeWS.instances = [];
    const pool = new RelayPool();
    const seen: string[] = [];
    pool.onStatus = (_url, st) => {
      seen.push(st);
      if (st === "closed") pool.setRelays([]);
    };
    pool.setRelays(["wss://r1.example.com"]);
    vi.advanceTimersByTime(10000);
    vi.advanceTimersByTime(60000);
    expect(FakeWS.instances).toHaveLength(1);
    expect(seen).toEqual(["connecting", "closed"]);
  });

  it("does not reconnect when removed during the close notification", () => {
    FakeWS.instances = [];
    const pool = new RelayPool();
    const seen: string[] = [];
    pool.onStatus = (_url, st) => {
      seen.push(st);
      if (st === "closed") pool.setRelays([]);
    };
    pool.setRelays(["wss://r1.example.com"]);
    const ws = FakeWS.instances[0];
    open(ws);
    ws.onclose?.();
    vi.advanceTimersByTime(60000);
    expect(FakeWS.instances).toHaveLength(1);
    expect(seen).toEqual(["connecting", "open", "closed"]);
  });

  it("lets a nested relay change supersede a bulk addition", () => {
    FakeWS.instances = [];
    const pool = new RelayPool();
    pool.onStatus = (url, st) => {
      if (url === "wss://r1.example.com" && st === "connecting") pool.setRelays([]);
    };
    pool.setRelays(["wss://r1.example.com", "wss://r2.example.com"]);
    expect(FakeWS.instances).toHaveLength(0);
    expect(pool.statusOf("wss://r2.example.com")).toBe("closed");
    vi.advanceTimersByTime(60000);
    expect(FakeWS.instances).toHaveLength(0);
  });

  it("lets a nested relay change supersede a bulk removal", () => {
    FakeWS.instances = [];
    const pool = new RelayPool();
    const seen: [string, string][] = [];
    pool.setRelays(["wss://r1.example.com", "wss://r2.example.com"]);
    pool.onStatus = (url, st) => {
      seen.push([url, st]);
      if (url === "wss://r1.example.com" && st === "closed")
        pool.setRelays(["wss://r1.example.com", "wss://r2.example.com"]);
    };
    pool.setRelays([]);
    expect(pool.statusOf("wss://r1.example.com")).toBe("connecting");
    expect(pool.statusOf("wss://r2.example.com")).toBe("connecting");
    expect(FakeWS.instances).toHaveLength(3);
    expect(seen.filter(([, st]) => st === "closed")).toHaveLength(1);
    pool.setRelays([]);
  });

  it("removes every relay when removal is repeated during a close notification", () => {
    FakeWS.instances = [];
    const pool = new RelayPool();
    const seen: [string, string][] = [];
    pool.setRelays(["wss://r1.example.com", "wss://r2.example.com"]);
    pool.onStatus = (url, st) => {
      seen.push([url, st]);
      if (url === "wss://r1.example.com" && st === "closed") pool.setRelays([]);
    };
    pool.setRelays([]);
    expect(pool.statusOf("wss://r1.example.com")).toBe("closed");
    expect(pool.statusOf("wss://r2.example.com")).toBe("closed");
    expect(seen.filter(([, st]) => st === "closed")).toHaveLength(2);
    vi.advanceTimersByTime(60000);
    expect(FakeWS.instances).toHaveLength(2);
  });

  it("does not create a socket when removed during the connecting notification", () => {
    FakeWS.instances = [];
    const pool = new RelayPool();
    const seen: string[] = [];
    pool.onStatus = (_url, st) => {
      seen.push(st);
      if (st === "connecting") pool.setRelays([]);
    };
    pool.setRelays(["wss://r1.example.com"]);
    expect(FakeWS.instances).toHaveLength(0);
    expect(seen).toEqual(["connecting", "closed"]);
    vi.advanceTimersByTime(60000);
    expect(FakeWS.instances).toHaveLength(0);
  });

  it("does not retry construction when removed during the error notification", () => {
    let constructions = 0;
    class ThrowingWS {
      constructor() {
        constructions++;
        throw new Error("invalid url");
      }
    }
    (globalThis as unknown as { WebSocket: unknown }).WebSocket = ThrowingWS;
    try {
      const pool = new RelayPool();
      pool.onStatus = (_url, st) => {
        if (st === "error") pool.setRelays([]);
      };
      pool.setRelays(["wss://r1.example.com"]);
      expect(constructions).toBe(1);
      vi.advanceTimersByTime(60000);
      expect(constructions).toBe(1);
    } finally {
      (globalThis as unknown as { WebSocket: unknown }).WebSocket = FakeWS;
    }
  });

  it("reissues profile subscriptions when a nested relay change has no delta", async () => {
    FakeWS.instances = [];
    const pool = new RelayPool();
    pool.setRelays(["wss://r1.example.com", "wss://r2.example.com"]);
    const [ws1, ws2] = FakeWS.instances;
    open(ws1);
    open(ws2);
    pool.wantProfiles([PK_A]);
    await vi.advanceTimersByTimeAsync(300);
    expect(profReqs(ws2)).toHaveLength(1);
    pool.onStatus = (url, st) => {
      if (url === "wss://r1.example.com" && st === "closed")
        pool.setRelays(["wss://r2.example.com"]);
    };
    pool.setRelays([]);
    expect(pool.statusOf("wss://r2.example.com")).toBe("open");
    await vi.advanceTimersByTimeAsync(300);
    expect(profReqs(ws2)).toHaveLength(2);
    pool.setRelays([]);
  });

  it("resets profile settling when a connecting timeout leaves no open relay", async () => {
    FakeWS.instances = [];
    const pool = new RelayPool();
    const settled: string[][] = [];
    pool.onProfileSettled = (pks) => settled.push(pks);
    pool.setRelays(["wss://r1.example.com", "wss://r2.example.com"]);
    const [ws1] = FakeWS.instances;
    open(ws1);
    await vi.advanceTimersByTimeAsync(5000);
    pool.wantProfiles([PK_A]);
    await vi.advanceTimersByTimeAsync(300);
    expect(profReqs(ws1)).toHaveLength(1);
    ws1.onerror?.();
    await vi.advanceTimersByTimeAsync(4700);
    expect(pool.statusOf("wss://r2.example.com")).toBe("closed");
    await vi.advanceTimersByTimeAsync(10000);
    expect(settled).toEqual([]);
    pool.setRelays([]);
  });

  it("removes a relay even if closing its connecting socket throws", () => {
    FakeWS.instances = [];
    const pool = new RelayPool();
    const seen: string[] = [];
    pool.onStatus = (_url, st) => seen.push(st);
    pool.setRelays(["wss://r1.example.com"]);
    const ws = FakeWS.instances[0];
    ws.close = () => {
      throw new Error("close failed");
    };
    pool.setRelays([]);
    expect(seen).toEqual(["connecting", "closed"]);
    vi.advanceTimersByTime(60000);
    expect(FakeWS.instances).toHaveLength(1);
    expect(seen).toEqual(["connecting", "closed"]);
  });

  it("settles profile fetching when a relay closes mid-flight", async () => {
    FakeWS.instances = [];
    const pool = new RelayPool();
    let settled = 0;
    pool.onProfileSettled = () => settled++;
    pool.setRelays(["wss://r1.example.com", "wss://r2.example.com"]);
    const [ws1, ws2] = FakeWS.instances;
    open(ws1);
    open(ws2);
    pool.wantProfiles([PK_A]);
    await vi.advanceTimersByTimeAsync(450);
    eose(ws1, "tentacle-prof-0");
    expect(settled).toBe(0);
    ws2.onclose?.();
    expect(settled).toBe(1);
  });

  it("delivers kind:0 to onProfile and kind:10002 to onRelayList", () => {
    FakeWS.instances = [];
    const pool = new RelayPool();
    const profiles: string[] = [];
    const lists: string[] = [];
    pool.onProfile = (ev) => profiles.push(ev.id);
    pool.onRelayList = (ev) => lists.push(ev.id);
    pool.setRelays(["wss://r1.example.com"]);
    const ws = FakeWS.instances[0];
    open(ws);
    const sk = generateSecretKey();
    const prof = finalizeEvent({ kind: 0, created_at: 100, tags: [], content: "{}" }, sk);
    const list = finalizeEvent({ kind: 10002, created_at: 100, tags: [], content: "" }, sk);
    ws.onmessage?.({ data: JSON.stringify(["EVENT", "tentacle-main", prof]) });
    ws.onmessage?.({ data: JSON.stringify(["EVENT", "tentacle-main", list]) });
    expect(profiles).toEqual([prof.id]);
    expect(lists).toEqual([list.id]);
  });
});

describe("RelayPool AUTH completion precision", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    FakeWS.instances = [];
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const setup = () => {
    const pool = new RelayPool();
    pool.setRelays(["wss://r1.example.com"]);
    const ws = FakeWS.instances[0];
    open(ws);
    return { pool, ws };
  };
  const mainReqs = (ws: FakeWS) =>
    ws.sent.filter((m) => m[0] === "REQ" && m[1] === "tentacle-main");
  const authFlow = (ws: FakeWS) => {
    ws.onmessage?.({
      data: JSON.stringify(["CLOSED", "tentacle-main", "auth-required: we require auth"]),
    });
    ws.onmessage?.({ data: JSON.stringify(["AUTH", "challenge-1"]) });
    const auth = ws.sent.find((m) => m[0] === "AUTH");
    return (auth![1] as { id: string }).id;
  };

  it("sends a NIP-42 AUTH response carrying the relay url and challenge", () => {
    const { ws } = setup();
    ws.onmessage?.({ data: JSON.stringify(["AUTH", "challenge-9"]) });
    const auth = ws.sent.find((m) => m[0] === "AUTH");
    const ev = auth?.[1] as {
      kind: number;
      tags: string[][];
      content: string;
      created_at: number;
    };
    expect(ev.kind).toBe(22242);
    expect(ev.tags).toEqual([
      ["relay", "wss://r1.example.com"],
      ["challenge", "challenge-9"],
    ]);
    expect(ev.content).toBe("");
    expect(Math.abs(ev.created_at - Math.floor(Date.now() / 1000))).toBeLessThan(10);
  });

  it("does not resubscribe on a failed OK", () => {
    const { ws } = setup();
    const id = authFlow(ws);
    ws.onmessage?.({ data: JSON.stringify(["OK", id, false, ""]) });
    expect(mainReqs(ws)).toHaveLength(1);
  });

  it("does not resubscribe on an OK for a different event", () => {
    const { ws } = setup();
    authFlow(ws);
    ws.onmessage?.({ data: JSON.stringify(["OK", "f".repeat(64), true, ""]) });
    expect(mainReqs(ws)).toHaveLength(1);
  });

  it("does not resubscribe on an OK when no auth was required", () => {
    const { ws } = setup();
    ws.onmessage?.({ data: JSON.stringify(["AUTH", "challenge-1"]) });
    const auth = ws.sent.find((m) => m[0] === "AUTH");
    const id = (auth![1] as { id: string }).id;
    ws.onmessage?.({ data: JSON.stringify(["OK", id, true, ""]) });
    expect(mainReqs(ws)).toHaveLength(1);
  });

  it("resets the resubscribe backoff when the main subscription EOSEs", () => {
    const { ws } = setup();
    const closed = () =>
      ws.onmessage?.({ data: JSON.stringify(["CLOSED", "tentacle-main", "error: boom"]) });
    closed();
    vi.advanceTimersByTime(5000);
    expect(mainReqs(ws)).toHaveLength(2);
    ws.onmessage?.({ data: JSON.stringify(["EOSE", "tentacle-main"]) });
    closed();
    vi.advanceTimersByTime(5000);
    expect(mainReqs(ws)).toHaveLength(3);
  });

  it("does not write to a socket that is no longer open", () => {
    const { ws } = setup();
    const before = ws.sent.length;
    ws.readyState = 0;
    ws.onmessage?.({ data: JSON.stringify(["CLOSED", "tentacle-main", "error: boom"]) });
    vi.advanceTimersByTime(5000);
    expect(ws.sent.length).toBe(before);
  });
});

describe("RelayPool profile author re-adding", () => {
  it("re-issues on force even when the author is already present", async () => {
    FakeWS.instances = [];
    const pool = new RelayPool();
    pool.setRelays(["wss://r1.example.com"]);
    const ws = FakeWS.instances[0];
    open(ws);
    pool.wantProfiles([PK_A]);
    await vi.advanceTimersByTimeAsync(450);
    expect(profReqs(ws)).toHaveLength(1);
    pool.wantProfiles([PK_A]);
    await vi.advanceTimersByTimeAsync(450);
    expect(profReqs(ws)).toHaveLength(1);
    pool.wantProfiles([PK_A], true);
    await vi.advanceTimersByTimeAsync(450);
    expect(profReqs(ws)).toHaveLength(2);
  });

  it("accepts an author again after it was evicted past the cap", async () => {
    FakeWS.instances = [];
    const pool = new RelayPool();
    pool.setRelays(["wss://r1.example.com"]);
    const ws = FakeWS.instances[0];
    open(ws);
    const list = Array.from({ length: 1001 }, (_, i) => i.toString(16).padStart(64, "0"));
    pool.wantProfiles(list);
    await vi.advanceTimersByTimeAsync(450);
    pool.wantProfiles([list[0]]);
    await vi.advanceTimersByTimeAsync(450);
    const authors = profReqs(ws).flatMap((m) => (m[2] as { authors: string[] }).authors);
    expect(authors).toContain(list[0]);
  });
});

describe("closedAction prefix parsing", () => {
  it("matches case-insensitively and trims padding", () => {
    expect(closedAction("AUTH-REQUIRED: x")).toBe("wait-auth");
    expect(closedAction(" Blocked : x")).toBe("ignore");
  });

  it("reads a bare prefix without a colon", () => {
    expect(closedAction("blocked")).toBe("ignore");
  });
});

describe("buildMainReqs", () => {
  it("builds a single unfiltered req in public mode", () => {
    expect(buildMainReqs(null, 42)).toEqual([
      { id: "tentacle-main", filter: { kinds: [1, 5], since: 42 } },
    ]);
  });

  it("builds no reqs for an empty follow list", () => {
    expect(buildMainReqs([], 42)).toEqual([]);
  });

  it("chunks authors at the chunk size", () => {
    const list = Array.from({ length: 501 }, (_, i) => i.toString(16).padStart(64, "0"));
    const reqs = buildMainReqs(list, 42);
    expect(reqs.map((r) => r.id)).toEqual(["tentacle-main-0", "tentacle-main-1"]);
    expect((reqs[0].filter as { authors: string[] }).authors).toHaveLength(500);
    expect((reqs[1].filter as { authors: string[] }).authors).toEqual([list[500]]);
  });
});

describe("RelayPool feed authors", () => {
  it("re-issues main reqs when the feed authors change", async () => {
    FakeWS.instances = [];
    const pool = new RelayPool();
    pool.setRelays(["wss://r1.example.com"]);
    const ws = FakeWS.instances[0];
    open(ws);
    const reqs = (id: string) => ws.sent.filter((m) => m[0] === "REQ" && m[1] === id);
    expect(reqs("tentacle-main")).toHaveLength(1);
    pool.setFeedAuthors([PK_A]);
    await vi.advanceTimersByTimeAsync(400);
    expect(reqs("tentacle-main-0")).toHaveLength(1);
    expect((reqs("tentacle-main-0")[0][2] as { authors: string[] }).authors).toEqual([PK_A]);
    expect(ws.sent.some((m) => m[0] === "CLOSE" && m[1] === "tentacle-main")).toBe(true);
    pool.setFeedAuthors([PK_A]);
    await vi.advanceTimersByTimeAsync(400);
    expect(reqs("tentacle-main-0")).toHaveLength(1);
    pool.setFeedAuthors(null);
    await vi.advanceTimersByTimeAsync(400);
    expect(reqs("tentacle-main")).toHaveLength(2);
    expect(ws.sent.some((m) => m[0] === "CLOSE" && m[1] === "tentacle-main-0")).toBe(true);
  });

  it("coalesces rapid feed changes into one re-issue", async () => {
    FakeWS.instances = [];
    const pool = new RelayPool();
    pool.setRelays(["wss://r1.example.com"]);
    const ws = FakeWS.instances[0];
    open(ws);
    const before = ws.sent.length;
    pool.setFeedAuthors([PK_A]);
    pool.setFeedAuthors(null);
    pool.setFeedAuthors([PK_B]);
    await vi.advanceTimersByTimeAsync(400);
    const sent = ws.sent.slice(before);
    const reqs = sent.filter((m) => m[0] === "REQ");
    expect(reqs).toHaveLength(1);
    expect(reqs[0][1]).toBe("tentacle-main-0");
    expect((reqs[0][2] as { authors: string[] }).authors).toEqual([PK_B]);
  });

  it("drops notes from non-followees while follow mode is active", () => {
    FakeWS.instances = [];
    const pool = new RelayPool();
    const seen: string[] = [];
    pool.onEvent = (ev) => seen.push(ev.pubkey);
    pool.setRelays(["wss://r1.example.com"]);
    const ws = FakeWS.instances[0];
    open(ws);
    const noteFrom = (sk: Uint8Array, content: string) =>
      finalizeEvent({ kind: 1, created_at: Math.floor(Date.now() / 1000), tags: [], content }, sk);
    const skA = generateSecretKey();
    const skB = generateSecretKey();
    const evA = noteFrom(skA, "a");
    const evB = noteFrom(skB, "b");
    pool.setFeedAuthors([evA.pubkey]);
    ws.onmessage?.({ data: JSON.stringify(["EVENT", "tentacle-main-0", evA]) });
    ws.onmessage?.({ data: JSON.stringify(["EVENT", "tentacle-main-0", evB]) });
    expect(seen).toEqual([evA.pubkey]);
    pool.setFeedAuthors(null);
    ws.onmessage?.({ data: JSON.stringify(["EVENT", "tentacle-main", evB]) });
    expect(seen).toEqual([evA.pubkey, evB.pubkey]);
  });

  it("requests the contacts event for the wanted pubkey", () => {
    FakeWS.instances = [];
    const pool = new RelayPool();
    pool.setRelays(["wss://r1.example.com"]);
    const ws = FakeWS.instances[0];
    open(ws);
    pool.wantContacts(PK_A);
    const req = ws.sent.find((m) => m[0] === "REQ" && m[1] === "tentacle-contacts");
    expect(req?.[2]).toEqual({ kinds: [3], authors: [PK_A], limit: 1 });
  });
});

describe("RelayPool mutation-gap coverage", () => {
  it("sends the contacts request on open when it was wanted earlier", () => {
    FakeWS.instances = [];
    const pool = new RelayPool();
    pool.setRelays(["wss://r1.example.com"]);
    const ws = FakeWS.instances[0];
    pool.wantContacts(PK_A);
    expect(ws.sent.some((m) => m[0] === "REQ" && m[1] === "tentacle-contacts")).toBe(false);
    open(ws);
    const req = ws.sent.find((m) => m[0] === "REQ" && m[1] === "tentacle-contacts");
    expect(req).toBeTruthy();
    expect((req![2] as { kinds: number[]; authors: string[] }).kinds).toEqual([3]);
    expect((req![2] as { kinds: number[]; authors: string[] }).authors).toEqual([PK_A]);
  });

  it("sends no contacts request on open when none was wanted", () => {
    FakeWS.instances = [];
    const pool = new RelayPool();
    pool.setRelays(["wss://r1.example.com"]);
    const ws = FakeWS.instances[0];
    open(ws);
    expect(ws.sent.some((m) => m[0] === "REQ" && m[1] === "tentacle-contacts")).toBe(false);
  });

  it("sends no contacts request on open after clearWants", () => {
    FakeWS.instances = [];
    const pool = new RelayPool();
    pool.setRelays(["wss://r1.example.com"]);
    const ws = FakeWS.instances[0];
    pool.wantContacts(PK_B);
    pool.clearWants();
    open(ws);
    expect(ws.sent.some((m) => m[0] === "REQ" && m[1] === "tentacle-contacts")).toBe(false);
  });

  it("sends no wanted requests to connections opened after clearWants", () => {
    FakeWS.instances = [];
    const pool = new RelayPool();
    pool.setRelays(["wss://r1.example.com"]);
    const ws = FakeWS.instances[0];
    open(ws);
    pool.wantContacts(PK_A);
    const wanted = (s: FakeWS) =>
      s.sent.filter((m) => m[0] === "REQ" && m[1] === "tentacle-contacts");
    expect(wanted(ws)).toHaveLength(1);
    pool.clearWants();
    pool.setRelays(["wss://r1.example.com", "wss://r2.example.com"]);
    const ws2 = FakeWS.instances[1];
    open(ws2);
    expect(wanted(ws2)).toHaveLength(0);
  });

  it("routes events to the handler for their kind", () => {
    FakeWS.instances = [];
    const pool = new RelayPool();
    const seen: Record<string, string[]> = { contacts: [], lists: [], profiles: [] };
    pool.onContacts = (ev) => seen.contacts.push(ev.id);
    pool.onRelayList = (ev) => seen.lists.push(ev.id);
    pool.onProfile = (ev) => seen.profiles.push(ev.id);
    pool.setRelays(["wss://r1.example.com"]);
    const ws = FakeWS.instances[0];
    open(ws);
    const sk = generateSecretKey();
    const mk = (kind: number) =>
      finalizeEvent({ kind, created_at: Math.floor(Date.now() / 1000), tags: [], content: "" }, sk);
    const c = mk(3);
    const l = mk(10002);
    const p0 = mk(0);
    ws.onmessage?.({ data: JSON.stringify(["EVENT", "tentacle-contacts", c]) });
    ws.onmessage?.({ data: JSON.stringify(["EVENT", "tentacle-contacts", l]) });
    ws.onmessage?.({ data: JSON.stringify(["EVENT", "tentacle-prof-0", p0]) });
    expect(seen.contacts).toEqual([c.id]);
    expect(seen.lists).toEqual([l.id]);
    expect(seen.profiles).toEqual([p0.id]);
  });

  it("buildMainReqs filters to kind 1 in both modes", () => {
    expect(buildMainReqs(null, 42)).toEqual([
      { id: "tentacle-main", filter: { kinds: [1, 5], since: 42 } },
    ]);
    expect(buildMainReqs([PK_A], 42)).toEqual([
      { id: "tentacle-main-0", filter: { kinds: [1, 5], authors: [PK_A], since: 42 } },
    ]);
  });

  it("isMainSubId matches only the main subscription family", () => {
    expect(isMainSubId("tentacle-main")).toBe(true);
    expect(isMainSubId("tentacle-main-0")).toBe(true);
    expect(isMainSubId("tentacle-main-12")).toBe(true);
    expect(isMainSubId("tentacle-mainx")).toBe(false);
    expect(isMainSubId("xxtentacle-main-")).toBe(false);
    expect(isMainSubId("tentacle-prof-0")).toBe(false);
    expect(isMainSubId("tentacle-contacts")).toBe(false);
  });

  it("re-issues when the feed authors change at the same length", async () => {
    FakeWS.instances = [];
    const pool = new RelayPool();
    pool.setRelays(["wss://r1.example.com"]);
    const ws = FakeWS.instances[0];
    open(ws);
    const chunkReqs = () => ws.sent.filter((m) => m[0] === "REQ" && m[1] === "tentacle-main-0");
    pool.setFeedAuthors([PK_A, PK_B]);
    await vi.advanceTimersByTimeAsync(400);
    expect(chunkReqs()).toHaveLength(1);
    pool.setFeedAuthors([PK_A, "c".repeat(64)]);
    await vi.advanceTimersByTimeAsync(400);
    expect(chunkReqs()).toHaveLength(2);
    expect((chunkReqs()[1][2] as { authors: string[] }).authors).toEqual([PK_A, "c".repeat(64)]);
  });

  it("treats a CLOSED profile subscription as EOSE, not as a main failure", async () => {
    FakeWS.instances = [];
    const pool = new RelayPool();
    let settled = 0;
    pool.onProfileSettled = () => {
      settled++;
    };
    pool.setRelays(["wss://r1.example.com"]);
    const ws = FakeWS.instances[0];
    open(ws);
    pool.wantProfiles([PK_A]);
    await vi.advanceTimersByTimeAsync(450);
    expect(profReqs(ws)).toHaveLength(1);
    ws.onmessage?.({ data: JSON.stringify(["CLOSED", "tentacle-prof-0", "error: boom"]) });
    expect(settled).toBe(1);
  });

  it("resubscribes a main subscription closed without a message", () => {
    const pool = new RelayPool();
    const delays: number[] = [];
    const conn = {
      mainAttempts: 0,
      authResub: false,
      scheduleResubscribe: (d: number) => {
        delays.push(d);
      },
    };
    pool.onClosedSub(conn as unknown as Parameters<RelayPool["onClosedSub"]>[0], "tentacle-main");
    expect(conn.mainAttempts).toBe(1);
    expect(conn.authResub).toBe(false);
    expect(delays).toEqual([5000]);
  });
});

describe("reconnectDelay", () => {
  it("starts at half to full base delay", () => {
    expect(reconnectDelay(0, 0)).toBe(1000);
    expect(reconnectDelay(0, 1)).toBe(2000);
  });

  it("doubles with each attempt", () => {
    expect(reconnectDelay(1, 0)).toBe(2000);
    expect(reconnectDelay(2, 0)).toBe(4000);
    expect(reconnectDelay(3, 0)).toBe(8000);
  });

  it("caps at the max delay", () => {
    expect(reconnectDelay(5, 0)).toBe(30000);
    expect(reconnectDelay(5, 1)).toBe(60000);
    expect(reconnectDelay(20, 0)).toBe(30000);
  });
});
describe("RelayPool lifecycle and budget mutation gaps", () => {
  const mainReqs = (ws: FakeWS) =>
    ws.sent.filter((m) => m[0] === "REQ" && m[1] === "tentacle-main");
  const reqsFor = (ws: FakeWS, id: string) => ws.sent.filter((m) => m[0] === "REQ" && m[1] === id);
  const closedMain = (ws: FakeWS, msg: string) =>
    ws.onmessage?.({ data: JSON.stringify(["CLOSED", "tentacle-main", msg]) });
  const authChallenge = (ws: FakeWS) => {
    ws.onmessage?.({ data: JSON.stringify(["AUTH", "challenge-1"]) });
    const auth = ws.sent.find((m) => m[0] === "AUTH");
    return (auth![1] as { id: string }).id;
  };

  afterEach(() => {
    vi.useRealTimers();
    (globalThis as unknown as { WebSocket: unknown }).WebSocket = FakeWS;
    (globalThis as unknown as { fetch: unknown }).fetch = async () => ({ ok: false });
  });

  it("refetches relay information on reconnect and applies a changed limit", async () => {
    vi.useFakeTimers();
    let limit = 1;
    let fetches = 0;
    let resolveFetch: ((v: unknown) => void) | null = null;
    (globalThis as unknown as { fetch: unknown }).fetch = () => {
      fetches++;
      const response = {
        ok: true,
        json: async () => ({ limitation: { max_subscriptions: limit } }),
      };
      return resolveFetch
        ? new Promise((r) => {
            resolveFetch = () => r(response);
          })
        : Promise.resolve(response);
    };
    FakeWS.instances = [];
    const pool = new RelayPool();
    pool.setRelays(["wss://r1.example.com"]);
    const ws = FakeWS.instances[0];
    open(ws);
    await vi.advanceTimersByTimeAsync(200);
    pool.wantContacts(PK_A);
    pool.wantProfiles(Array.from({ length: 300 }, (_, i) => `author-${i}`));
    await vi.advanceTimersByTimeAsync(450);
    expect(reqsFor(ws, "tentacle-contacts")).toHaveLength(0);
    expect(profReqs(ws)).toHaveLength(0);
    limit = 3;
    resolveFetch = () => {};
    ws.onclose?.();
    await vi.advanceTimersByTimeAsync(5000);
    expect(FakeWS.instances).toHaveLength(2);
    expect(fetches).toBe(2);
    const ws2 = FakeWS.instances[1];
    open(ws2);
    expect(reqsFor(ws2, "tentacle-contacts")).toHaveLength(0);
    expect(profReqs(ws2)).toHaveLength(0);
    resolveFetch(null);
    await vi.advanceTimersByTimeAsync(200);
    expect(reqsFor(ws2, "tentacle-contacts")).toHaveLength(1);
    expect(profReqs(ws2)).toHaveLength(1);
    pool.setRelays([]);
  });

  it("keeps the known limit when refetch fails and clears it when no limit is published", async () => {
    vi.useFakeTimers();
    let response: unknown = {
      ok: true,
      json: async () => ({ limitation: { max_subscriptions: 1 } }),
    };
    (globalThis as unknown as { fetch: unknown }).fetch = async () => response;
    FakeWS.instances = [];
    const pool = new RelayPool();
    pool.setRelays(["wss://r1.example.com"]);
    const ws = FakeWS.instances[0];
    open(ws);
    await vi.advanceTimersByTimeAsync(200);
    pool.wantProfiles(Array.from({ length: 300 }, (_, i) => `author-${i}`));
    await vi.advanceTimersByTimeAsync(450);
    expect(profReqs(ws)).toHaveLength(0);
    response = { ok: false };
    ws.onclose?.();
    await vi.advanceTimersByTimeAsync(5000);
    const ws2 = FakeWS.instances[1];
    open(ws2);
    await vi.advanceTimersByTimeAsync(200);
    expect(mainReqs(ws2)).toHaveLength(1);
    expect(profReqs(ws2)).toHaveLength(0);
    response = {
      ok: true,
      json: async () => ({ limitation: { max_subscriptions: 0 } }),
    };
    ws2.onclose?.();
    await vi.advanceTimersByTimeAsync(5000);
    const ws3 = FakeWS.instances[2];
    open(ws3);
    await vi.advanceTimersByTimeAsync(200);
    expect(mainReqs(ws3)).toHaveLength(1);
    expect(profReqs(ws3)).toHaveLength(0);
    response = { ok: true, json: async () => ({ supported_nips: [1, 11] }) };
    ws3.onclose?.();
    await vi.advanceTimersByTimeAsync(5000);
    const ws4 = FakeWS.instances[3];
    open(ws4);
    await vi.advanceTimersByTimeAsync(200);
    expect(profReqs(ws4)).toHaveLength(2);
    let resolveFetch: (v: unknown) => void = () => {};
    (globalThis as unknown as { fetch: unknown }).fetch = () =>
      new Promise((r) => {
        resolveFetch = r;
      });
    ws4.onclose?.();
    await vi.advanceTimersByTimeAsync(5000);
    const ws5 = FakeWS.instances[4];
    open(ws5);
    expect(mainReqs(ws5)).toHaveLength(1);
    resolveFetch({ ok: true, json: async () => ({ supported_nips: [1, 11] }) });
    await vi.advanceTimersByTimeAsync(200);
    expect(mainReqs(ws5)).toHaveLength(1);
    pool.setRelays([]);
  });

  it("does not start another relay information fetch while one is pending", async () => {
    vi.useFakeTimers();
    let fetches = 0;
    let resolveFetch: (v: unknown) => void = () => {};
    const pending = new Promise((r) => {
      resolveFetch = r;
    });
    (globalThis as unknown as { fetch: unknown }).fetch = () => {
      fetches++;
      return pending;
    };
    FakeWS.instances = [];
    const pool = new RelayPool();
    pool.setRelays(["wss://r1.example.com"]);
    const ws = FakeWS.instances[0];
    open(ws);
    ws.onclose?.();
    await vi.advanceTimersByTimeAsync(5000);
    expect(FakeWS.instances).toHaveLength(2);
    expect(fetches).toBe(1);
    resolveFetch({ ok: false });
    await vi.advanceTimersByTimeAsync(0);
    const ws2 = FakeWS.instances[1];
    open(ws2);
    ws2.onclose?.();
    await vi.advanceTimersByTimeAsync(5000);
    expect(FakeWS.instances).toHaveLength(3);
    expect(fetches).toBe(2);
    pool.setRelays([]);
  });

  it("closes contacts and profile subscriptions when a refreshed limit shrinks", async () => {
    vi.useFakeTimers();
    let limit = 3;
    let resolveFetch: ((v: unknown) => void) | null = null;
    (globalThis as unknown as { fetch: unknown }).fetch = () => {
      const response = {
        ok: true,
        json: async () => ({ limitation: { max_subscriptions: limit } }),
      };
      return resolveFetch
        ? new Promise((r) => {
            resolveFetch = () => r(response);
          })
        : Promise.resolve(response);
    };
    FakeWS.instances = [];
    const pool = new RelayPool();
    pool.setRelays(["wss://r1.example.com"]);
    const ws = FakeWS.instances[0];
    open(ws);
    await vi.advanceTimersByTimeAsync(200);
    pool.wantContacts(PK_A);
    pool.wantProfiles(Array.from({ length: 300 }, (_, i) => `author-${i}`));
    await vi.advanceTimersByTimeAsync(450);
    expect(reqsFor(ws, "tentacle-contacts")).toHaveLength(1);
    expect(profReqs(ws)).toHaveLength(1);
    limit = 1;
    resolveFetch = () => {};
    ws.onclose?.();
    await vi.advanceTimersByTimeAsync(5000);
    const ws2 = FakeWS.instances[1];
    open(ws2);
    expect(reqsFor(ws2, "tentacle-contacts")).toHaveLength(1);
    expect(profReqs(ws2)).toHaveLength(1);
    resolveFetch(null);
    await vi.advanceTimersByTimeAsync(200);
    const closes = ws2.sent.filter((m) => m[0] === "CLOSE").map((m) => m[1]);
    expect(closes).toContain("tentacle-contacts");
    expect(closes).toContain("tentacle-prof-0");
    pool.setRelays([]);
  });

  it("closes the contacts subscription on clearWants", () => {
    FakeWS.instances = [];
    const pool = new RelayPool();
    pool.setRelays(["wss://r1.example.com"]);
    const ws = FakeWS.instances[0];
    open(ws);
    pool.wantContacts(PK_A);
    expect(reqsFor(ws, "tentacle-contacts")).toHaveLength(1);
    pool.clearWants();
    const closes = () => ws.sent.filter((m) => m[0] === "CLOSE" && m[1] === "tentacle-contacts");
    expect(closes()).toHaveLength(1);
    pool.clearWants();
    expect(closes()).toHaveLength(1);
    pool.setRelays([]);
  });

  it("does not close contacts again after the relay closed it", () => {
    FakeWS.instances = [];
    const pool = new RelayPool();
    pool.setRelays(["wss://r1.example.com"]);
    const ws = FakeWS.instances[0];
    open(ws);
    pool.wantContacts(PK_A);
    expect(reqsFor(ws, "tentacle-contacts")).toHaveLength(1);
    ws.onmessage?.({
      data: JSON.stringify(["CLOSED", "tentacle-contacts", "rate-limited: slow down"]),
    });
    pool.clearWants();
    expect(ws.sent.filter((m) => m[0] === "CLOSE" && m[1] === "tentacle-contacts")).toHaveLength(0);
    vi.advanceTimersByTime(10000);
    expect(reqsFor(ws, "tentacle-contacts")).toHaveLength(1);
    pool.setRelays([]);
  });

  it("reports an error and retries when the socket cannot be constructed", () => {
    vi.useFakeTimers();
    let constructions = 0;
    class ThrowingWS {
      constructor() {
        constructions++;
        throw new Error("invalid url");
      }
    }
    (globalThis as unknown as { WebSocket: unknown }).WebSocket = ThrowingWS;
    const pool = new RelayPool();
    const seen: string[] = [];
    pool.onStatus = (_url, st) => seen.push(st);
    pool.setRelays(["wss://r1.example.com"]);
    expect(pool.statusOf("wss://r1.example.com")).toBe("error");
    expect(seen).toContain("error");
    vi.advanceTimersByTime(120000);
    expect(constructions).toBeGreaterThan(1);
    pool.setRelays([]);
  });

  it("closes a connection whose socket was never created without throwing", () => {
    class ThrowingWS {
      constructor() {
        throw new Error("invalid url");
      }
    }
    (globalThis as unknown as { WebSocket: unknown }).WebSocket = ThrowingWS;
    const pool = new RelayPool();
    pool.setRelays(["wss://r1.example.com"]);
    expect(() => pool.setRelays([])).not.toThrow();
  });

  it("cancels a pending auth resubscribe when the connection reopens", () => {
    vi.useFakeTimers();
    FakeWS.instances = [];
    const pool = new RelayPool();
    pool.setRelays(["wss://r1.example.com"]);
    const ws = FakeWS.instances[0];
    open(ws);
    closedMain(ws, "auth-required: we require auth");
    ws.onclose?.();
    vi.advanceTimersByTime(2000);
    expect(FakeWS.instances).toHaveLength(2);
    const ws2 = FakeWS.instances[1];
    open(ws2);
    expect(mainReqs(ws2)).toHaveLength(1);
    vi.advanceTimersByTime(10000);
    expect(mainReqs(ws2)).toHaveLength(1);
    pool.setRelays([]);
  });

  it("replaces the pending resubscribe when another CLOSED arrives", () => {
    vi.useFakeTimers();
    FakeWS.instances = [];
    const pool = new RelayPool();
    pool.setRelays(["wss://r1.example.com"]);
    const ws = FakeWS.instances[0];
    open(ws);
    closedMain(ws, "error: boom");
    closedMain(ws, "error: boom");
    vi.advanceTimersByTime(5000);
    expect(mainReqs(ws)).toHaveLength(1);
    vi.advanceTimersByTime(5000);
    expect(mainReqs(ws)).toHaveLength(2);
    pool.setRelays([]);
  });

  it("ignores an OK that arrives after the resubscribe already happened", () => {
    vi.useFakeTimers();
    FakeWS.instances = [];
    const pool = new RelayPool();
    pool.setRelays(["wss://r1.example.com"]);
    const ws = FakeWS.instances[0];
    open(ws);
    closedMain(ws, "auth-required: we require auth");
    const id = authChallenge(ws);
    vi.advanceTimersByTime(5000);
    expect(mainReqs(ws)).toHaveLength(2);
    ws.onmessage?.({ data: JSON.stringify(["OK", id, true, ""]) });
    expect(mainReqs(ws)).toHaveLength(2);
    pool.setRelays([]);
  });

  it("ignores a duplicate OK after a successful auth resubscribe", () => {
    vi.useFakeTimers();
    FakeWS.instances = [];
    const pool = new RelayPool();
    pool.setRelays(["wss://r1.example.com"]);
    const ws = FakeWS.instances[0];
    open(ws);
    closedMain(ws, "auth-required: we require auth");
    const id = authChallenge(ws);
    ws.onmessage?.({ data: JSON.stringify(["OK", id, true, ""]) });
    expect(mainReqs(ws)).toHaveLength(2);
    ws.onmessage?.({ data: JSON.stringify(["OK", id, true, ""]) });
    expect(mainReqs(ws)).toHaveLength(2);
    pool.setRelays([]);
  });

  it("closes the socket and reports closed when a relay is removed", () => {
    FakeWS.instances = [];
    const pool = new RelayPool();
    const seen: string[] = [];
    pool.onStatus = (_url, st) => seen.push(st);
    pool.setRelays(["wss://r1.example.com"]);
    const ws = FakeWS.instances[0];
    open(ws);
    pool.setRelays([]);
    expect(ws.readyState).toBe(3);
    expect(seen[seen.length - 1]).toBe("closed");
  });

  it("does not reconnect when a relay is removed while a retry is pending", () => {
    vi.useFakeTimers();
    FakeWS.instances = [];
    const pool = new RelayPool();
    pool.setRelays(["wss://r1.example.com"]);
    const ws = FakeWS.instances[0];
    open(ws);
    ws.onclose?.();
    pool.setRelays([]);
    vi.advanceTimersByTime(120000);
    expect(FakeWS.instances).toHaveLength(1);
  });

  it("settles profile fetching when a relay is removed mid-flight", () => {
    vi.useFakeTimers();
    FakeWS.instances = [];
    const pool = new RelayPool();
    let settled = 0;
    pool.onProfileSettled = () => settled++;
    pool.setRelays(["wss://r1.example.com", "wss://r2.example.com"]);
    const [ws1, ws2] = FakeWS.instances;
    open(ws1);
    open(ws2);
    pool.wantProfiles([PK_A]);
    vi.advanceTimersByTime(300);
    expect(profReqs(ws1)).toHaveLength(1);
    expect(profReqs(ws2)).toHaveLength(1);
    eose(ws1, "tentacle-prof-0");
    expect(settled).toBe(0);
    pool.setRelays(["wss://r1.example.com"]);
    expect(settled).toBe(1);
  });

  it("reports settled when a later connection needs no profile chunks", () => {
    vi.useFakeTimers();
    FakeWS.instances = [];
    const pool = new RelayPool();
    let settled = 0;
    pool.onProfileSettled = () => settled++;
    pool.setRelays(["wss://r1.example.com"]);
    const ws1 = FakeWS.instances[0];
    open(ws1);
    const note = finalizeEvent(
      { kind: 1, created_at: 100, tags: [], content: "hi" },
      generateSecretKey(),
    );
    ws1.onmessage?.({ data: JSON.stringify(["EVENT", "tentacle-main", note]) });
    pool.wantProfiles([note.pubkey]);
    vi.advanceTimersByTime(300);
    expect(profReqs(ws1)).toHaveLength(1);
    eose(ws1, "tentacle-prof-0");
    expect(settled).toBe(1);
    pool.setRelays(["wss://r1.example.com", "wss://r2.example.com"]);
    const ws2 = FakeWS.instances[1];
    open(ws2);
    expect(profReqs(ws2)).toHaveLength(0);
    expect(settled).toBe(2);
    pool.setRelays([]);
  });

  it("re-requests when the feed authors grow beyond a shared prefix", () => {
    vi.useFakeTimers();
    FakeWS.instances = [];
    const pool = new RelayPool();
    pool.setRelays(["wss://r1.example.com"]);
    const ws = FakeWS.instances[0];
    open(ws);
    const chunkReqs = () => ws.sent.filter((m) => m[0] === "REQ" && m[1] === "tentacle-main-0");
    pool.setFeedAuthors([PK_A]);
    vi.advanceTimersByTime(300);
    expect(chunkReqs()).toHaveLength(1);
    pool.setFeedAuthors([PK_A, PK_B]);
    vi.advanceTimersByTime(300);
    expect(chunkReqs()).toHaveLength(2);
    expect((chunkReqs()[1][2] as { authors: string[] }).authors).toEqual([PK_A, PK_B]);
    pool.setRelays([]);
  });

  it("ignores an EOSE for a subscription that was never issued", () => {
    FakeWS.instances = [];
    const pool = new RelayPool();
    pool.setRelays(["wss://r1.example.com"]);
    const ws = FakeWS.instances[0];
    open(ws);
    expect(() => eose(ws, "tentacle-prof-0")).not.toThrow();
    pool.setRelays([]);
  });

  it("does not settle again for an EOSE on an unissued subscription", () => {
    vi.useFakeTimers();
    FakeWS.instances = [];
    const pool = new RelayPool();
    let settled = 0;
    pool.onProfileSettled = () => settled++;
    pool.setRelays(["wss://r1.example.com"]);
    const ws = FakeWS.instances[0];
    open(ws);
    pool.wantProfiles([PK_A]);
    vi.advanceTimersByTime(300);
    eose(ws, "tentacle-prof-0");
    expect(settled).toBe(1);
    eose(ws, "tentacle-prof-9");
    expect(settled).toBe(1);
    pool.setRelays([]);
  });

  it("does not route other kinds to the relay list handler", () => {
    FakeWS.instances = [];
    const pool = new RelayPool();
    const lists: string[] = [];
    pool.onRelayList = (ev) => lists.push(ev.id);
    pool.setRelays(["wss://r1.example.com"]);
    const ws = FakeWS.instances[0];
    open(ws);
    const reaction = finalizeEvent(
      { kind: 7, created_at: 100, tags: [], content: "+" },
      generateSecretKey(),
    );
    ws.onmessage?.({ data: JSON.stringify(["EVENT", "tentacle-main", reaction]) });
    expect(lists).toEqual([]);
    pool.setRelays([]);
  });

  it("uses tentacle-main as the main subscription id", () => {
    expect(new RelayPool().subId).toBe("tentacle-main");
  });

  it("does not request contacts while the connection is in error state", () => {
    FakeWS.instances = [];
    const pool = new RelayPool();
    pool.setRelays(["wss://r1.example.com"]);
    const ws = FakeWS.instances[0];
    open(ws);
    pool.wantContacts(PK_A);
    expect(reqsFor(ws, "tentacle-contacts")).toHaveLength(1);
    ws.onerror?.();
    pool.wantContacts(PK_A);
    expect(reqsFor(ws, "tentacle-contacts")).toHaveLength(1);
    pool.setRelays([]);
  });

  it("skips contacts when the subscription budget has no room for it", async () => {
    (globalThis as unknown as { fetch: unknown }).fetch = async () => ({
      ok: true,
      json: async () => ({ limitation: { max_subscriptions: 1 } }),
    });
    FakeWS.instances = [];
    const pool = new RelayPool();
    pool.setRelays(["wss://r1.example.com"]);
    const ws = FakeWS.instances[0];
    open(ws);
    await vi.advanceTimersByTimeAsync(200);
    pool.wantContacts(PK_A);
    expect(reqsFor(ws, "tentacle-contacts")).toHaveLength(0);
    expect(mainReqs(ws).length).toBeGreaterThanOrEqual(1);
    pool.setRelays([]);
  });
});

describe("RelayPool reaction subscription", () => {
  const reactReqs = (ws: FakeWS) =>
    ws.sent.filter((m) => m[0] === "REQ" && m[1] === "tentacle-react");

  it("subscribes to kind:7 for the target ids and closes when cleared", async () => {
    FakeWS.instances = [];
    const pool = new RelayPool();
    pool.setRelays(["wss://r1.example.com"]);
    const ws = FakeWS.instances[0];
    open(ws);
    pool.setReactionTargets(["id-b", "id-a", "id-a"]);
    await vi.advanceTimersByTimeAsync(400);
    expect(reactReqs(ws)).toHaveLength(1);
    const filter = reactReqs(ws)[0][2] as { kinds: number[]; "#e": string[] };
    expect(filter.kinds).toEqual([7]);
    expect(filter["#e"]).toEqual(["id-a", "id-b"]);
    pool.setReactionTargets([]);
    await vi.advanceTimersByTimeAsync(400);
    expect(ws.sent.filter((m) => m[0] === "CLOSE" && m[1] === "tentacle-react")).toHaveLength(1);
  });

  it("routes kind:7 events to onReaction", async () => {
    FakeWS.instances = [];
    const pool = new RelayPool();
    const seen: string[] = [];
    pool.onReaction = (ev) => seen.push(ev.id);
    pool.setRelays(["wss://r1.example.com"]);
    const ws = FakeWS.instances[0];
    open(ws);
    const ev = finalizeEvent(
      { kind: 7, created_at: 1, tags: [["e", "id-a"]], content: "+" },
      generateSecretKey(),
    );
    ws.onmessage?.({ data: JSON.stringify(["EVENT", "tentacle-react", ev]) });
    expect(seen).toEqual([ev.id]);
  });
});

describe("RelayPool reaction subscription on open", () => {
  it("sends the reaction REQ when a connection opens with targets set before", async () => {
    FakeWS.instances = [];
    const pool = new RelayPool();
    pool.setReactionTargets(["id-a"]);
    pool.setRelays(["wss://r1.example.com"]);
    const ws = FakeWS.instances[0];
    open(ws);
    const reqs = ws.sent.filter((m) => m[0] === "REQ" && m[1] === "tentacle-react");
    expect(reqs).toHaveLength(1);
    expect((reqs[0][2] as { "#e": string[] })["#e"]).toEqual(["id-a"]);
  });
});

describe("RelayPool reaction target changes", () => {
  const reactReqs = (ws: FakeWS) =>
    ws.sent.filter((m) => m[0] === "REQ" && m[1] === "tentacle-react");

  it("does not resubscribe for the same targets and resubscribes on partial overlap", async () => {
    FakeWS.instances = [];
    const pool = new RelayPool();
    pool.setRelays(["wss://r1.example.com"]);
    const ws = FakeWS.instances[0];
    open(ws);
    pool.setReactionTargets(["id-a", "id-b"]);
    await vi.advanceTimersByTimeAsync(400);
    pool.setReactionTargets(["id-b", "id-a"]);
    await vi.advanceTimersByTimeAsync(400);
    expect(reactReqs(ws)).toHaveLength(1);
    pool.setReactionTargets(["id-a", "id-c"]);
    await vi.advanceTimersByTimeAsync(400);
    expect(reactReqs(ws)).toHaveLength(2);
    expect((reactReqs(ws)[1][2] as { "#e": string[] })["#e"]).toEqual(["id-a", "id-c"]);
  });

  it("closes the reaction subscription on clearWants", async () => {
    FakeWS.instances = [];
    const pool = new RelayPool();
    pool.setRelays(["wss://r1.example.com"]);
    const ws = FakeWS.instances[0];
    open(ws);
    pool.setReactionTargets(["id-a"]);
    await vi.advanceTimersByTimeAsync(400);
    pool.clearWants();
    await vi.advanceTimersByTimeAsync(400);
    expect(ws.sent.filter((m) => m[0] === "CLOSE" && m[1] === "tentacle-react")).toHaveLength(1);
  });
});

describe("RelayPool reaction targets", () => {
  it("only subscribes once for rapid target changes", async () => {
    FakeWS.instances = [];
    const pool = new RelayPool();
    pool.setRelays(["wss://r1.example.com"]);
    const ws = FakeWS.instances[0];
    open(ws);
    pool.setReactionTargets(["id-a"]);
    pool.setReactionTargets(["id-b"]);
    await vi.advanceTimersByTimeAsync(400);
    const reqs = ws.sent.filter((m) => m[0] === "REQ" && m[1] === "tentacle-react");
    expect(reqs).toHaveLength(1);
    expect((reqs[0][2] as { "#e": string[] })["#e"]).toEqual(["id-b"]);
  });
});

describe("RelayPool reaction budget", () => {
  it("skips the reaction subscription when the budget has no room", async () => {
    (globalThis as unknown as { fetch: unknown }).fetch = async () => ({
      ok: true,
      json: async () => ({ limitation: { max_subscriptions: 1 } }),
    });
    FakeWS.instances = [];
    const pool = new RelayPool();
    pool.setRelays(["wss://r1.example.com"]);
    const ws = FakeWS.instances[0];
    open(ws);
    await vi.advanceTimersByTimeAsync(200);
    pool.setReactionTargets(["id-a"]);
    await vi.advanceTimersByTimeAsync(400);
    expect(ws.sent.filter((m) => m[0] === "REQ" && m[1] === "tentacle-react")).toHaveLength(0);
    pool.setRelays([]);
  });
});

describe("RelayPool.verifyOnce", () => {
  it("verifies a signed event and remembers it by id", () => {
    const pool = new RelayPool();
    const ev = finalizeEvent(
      { kind: 1, created_at: 1, tags: [], content: "hi" },
      generateSecretKey(),
    );
    expect(pool.verifyOnce(ev)).toBe(true);
    const copy = JSON.parse(JSON.stringify(ev));
    expect(pool.verifyOnce(copy)).toBe(true);
    expect(pool.verifyOnce({ ...copy, content: "forged" })).toBe(false);
  });

  it("rejects a forged event and does not remember its id", () => {
    const pool = new RelayPool();
    const ev = finalizeEvent(
      { kind: 1, created_at: 1, tags: [], content: "hi" },
      generateSecretKey(),
    );
    const forged = { ...JSON.parse(JSON.stringify(ev)), content: "forged" };
    expect(pool.verifyOnce(forged)).toBe(false);
    expect(pool.verifyOnce(ev)).toBe(true);
  });
});

describe("RelayPool mutation gaps (reactions and verification)", () => {
  it("does not route unknown kinds to the relay list handler", () => {
    FakeWS.instances = [];
    const pool = new RelayPool();
    const lists: string[] = [];
    pool.onRelayList = (ev) => lists.push(ev.id);
    pool.setRelays(["wss://r1.example.com"]);
    const ws = FakeWS.instances[0];
    open(ws);
    const ev = finalizeEvent(
      { kind: 2, created_at: 100, tags: [], content: "" },
      generateSecretKey(),
    );
    ws.onmessage?.({ data: JSON.stringify(["EVENT", "tentacle-main", ev]) });
    expect(lists).toEqual([]);
    pool.setRelays([]);
  });

  it("sends no reaction REQ before the connection opens", async () => {
    FakeWS.instances = [];
    const pool = new RelayPool();
    pool.setRelays(["wss://r1.example.com"]);
    const ws = FakeWS.instances[0];
    pool.setReactionTargets(["id-a"]);
    await vi.advanceTimersByTimeAsync(400);
    expect(ws.sent.filter((m) => m[0] === "REQ" && m[1] === "tentacle-react")).toHaveLength(0);
    pool.setRelays([]);
  });

  it("closes the reaction subscription when late relay information trims the budget", async () => {
    let resolveFetch: (v: unknown) => void = () => {};
    const pending = new Promise((r) => {
      resolveFetch = r;
    });
    (globalThis as unknown as { fetch: unknown }).fetch = () => pending;
    FakeWS.instances = [];
    const pool = new RelayPool();
    pool.setRelays(["wss://r1.example.com"]);
    const ws = FakeWS.instances[0];
    open(ws);
    pool.setReactionTargets(["id-a"]);
    await vi.advanceTimersByTimeAsync(400);
    expect(ws.sent.filter((m) => m[0] === "REQ" && m[1] === "tentacle-react")).toHaveLength(1);
    resolveFetch({
      ok: true,
      json: async () => ({ limitation: { max_subscriptions: 1 } }),
    });
    await vi.advanceTimersByTimeAsync(100);
    expect(ws.sent.filter((m) => m[0] === "CLOSE" && m[1] === "tentacle-react")).toHaveLength(1);
    pool.setRelays([]);
    (globalThis as unknown as { fetch: unknown }).fetch = async () => ({ ok: false });
  });

  it("rejects malformed events instead of throwing", () => {
    const pool = new RelayPool();
    const ev = finalizeEvent(
      { kind: 1, created_at: 1, tags: [], content: "hi" },
      generateSecretKey(),
    );
    const raw = JSON.parse(JSON.stringify(ev));
    expect(pool.verifyOnce({ ...raw, tags: "nope" })).toBe(false);
    expect(pool.verifyOnce(ev)).toBe(true);
    const copy = JSON.parse(JSON.stringify(ev));
    expect(pool.verifyOnce({ ...copy, tags: "nope" })).toBe(false);
  });

  it("evicts the oldest verified id beyond the cap", () => {
    const pool = new RelayPool();
    const sk = generateSecretKey();
    const first = finalizeEvent({ kind: 1, created_at: 1, tags: [], content: "first" }, sk);
    expect(pool.verifyOnce(first)).toBe(true);
    const tamperedSig = () => ({
      ...JSON.parse(JSON.stringify(first)),
      sig: "0".repeat(128),
    });
    expect(pool.verifyOnce(tamperedSig())).toBe(true);
    Array.from({ length: 1999 }, (_, i) => i).forEach((i) => {
      pool.verifyOnce(finalizeEvent({ kind: 1, created_at: 2, tags: [], content: `n${i}` }, sk));
    });
    expect(pool.verifyOnce(tamperedSig())).toBe(true);
    pool.verifyOnce(finalizeEvent({ kind: 1, created_at: 2, tags: [], content: "overflow" }, sk));
    expect(pool.verifyOnce(tamperedSig())).toBe(false);
  }, 30000);
});

describe("RelayPool plan cache invalidation", () => {
  it("sends the reaction subscription when the budget fits main plus react", async () => {
    (globalThis as unknown as { fetch: unknown }).fetch = async () => ({
      ok: true,
      json: async () => ({ limitation: { max_subscriptions: 2 } }),
    });
    FakeWS.instances = [];
    const pool = new RelayPool();
    pool.setRelays(["wss://r1.example.com"]);
    const ws = FakeWS.instances[0];
    open(ws);
    await vi.advanceTimersByTimeAsync(200);
    pool.setReactionTargets(["id-a"]);
    await vi.advanceTimersByTimeAsync(400);
    expect(ws.sent.filter((m) => m[0] === "REQ" && m[1] === "tentacle-react")).toHaveLength(1);
    pool.setRelays([]);
    (globalThis as unknown as { fetch: unknown }).fetch = async () => ({ ok: false });
  });

  it("replans profile allowances after feed authors grow the main subscription", async () => {
    (globalThis as unknown as { fetch: unknown }).fetch = async () => ({
      ok: true,
      json: async () => ({ limitation: { max_subscriptions: 3 } }),
    });
    FakeWS.instances = [];
    const pool = new RelayPool();
    pool.setRelays(["wss://r1.example.com"]);
    const ws = FakeWS.instances[0];
    open(ws);
    await vi.advanceTimersByTimeAsync(200);
    pool.wantProfiles([PK_A]);
    pool.wantContacts(PK_A);
    expect(ws.sent.filter((m) => m[0] === "REQ" && m[1] === "tentacle-contacts")).toHaveLength(1);
    pool.setFeedAuthors(Array.from({ length: 501 }, (_, i) => String(i).padStart(64, "0")));
    await vi.advanceTimersByTimeAsync(450);
    expect(profReqs(ws)).toHaveLength(0);
    pool.setRelays([]);
    (globalThis as unknown as { fetch: unknown }).fetch = async () => ({ ok: false });
  });
});

describe("liveSubscriptionPlan", () => {
  it("derives main kinds and reactions from mode and data saver", () => {
    expect(liveSubscriptionPlan("public", false)).toEqual({ mainKinds: [1, 5], reactions: true });
    expect(liveSubscriptionPlan("public", true)).toEqual({ mainKinds: [1, 5], reactions: false });
    expect(liveSubscriptionPlan("follow", false)).toEqual({ mainKinds: [1, 5], reactions: true });
    expect(liveSubscriptionPlan("follow", true)).toEqual({ mainKinds: [1, 5], reactions: false });
    expect(liveSubscriptionPlan("buzz", false)).toEqual({
      mainKinds: [5],
      reactions: true,
    });
    expect(liveSubscriptionPlan("buzz", true)).toEqual({ mainKinds: [5], reactions: false });
  });

  it("keeps a deletions-only main req unfiltered by author", () => {
    expect(buildMainReqs(null, 42, [5])).toEqual([
      { id: "tentacle-main", filter: { kinds: [5], since: 42 } },
    ]);
    expect(buildMainReqs([], 42, [5])).toEqual([
      { id: "tentacle-main", filter: { kinds: [5], since: 42 } },
    ]);
    expect(buildMainReqs([PK_A], 42, [5])).toEqual([
      { id: "tentacle-main", filter: { kinds: [5], since: 42 } },
    ]);
  });
});

describe("RelayPool live plan", () => {
  const mainReqs = (ws: FakeWS) =>
    ws.sent.filter((m) => m[0] === "REQ" && isMainSubId(m[1] as string));
  const reactReqs = (ws: FakeWS) =>
    ws.sent.filter((m) => m[0] === "REQ" && m[1] === "tentacle-react");

  it("subscribes to deletions only in buzz mode and restores notes after", async () => {
    FakeWS.instances = [];
    const pool = new RelayPool();
    pool.setLivePlan("buzz", false);
    pool.setRelays(["wss://r1.example.com"]);
    const ws = FakeWS.instances[0];
    open(ws);
    expect(mainReqs(ws)).toHaveLength(1);
    expect(mainReqs(ws)[0][2]).toMatchObject({ kinds: [5] });
    expect(mainReqs(ws)[0][2]).not.toHaveProperty("authors");
    expect(pool.acceptsNote(PK_A)).toBe(false);
    pool.setLivePlan("buzz", false);
    await vi.advanceTimersByTimeAsync(400);
    expect(mainReqs(ws)).toHaveLength(1);
    pool.setLivePlan("public", false);
    await vi.advanceTimersByTimeAsync(400);
    expect(mainReqs(ws)).toHaveLength(2);
    expect(mainReqs(ws)[1][2]).toMatchObject({ kinds: [1, 5] });
    expect(pool.acceptsNote(PK_A)).toBe(true);
  });

  it("drops live notes before verification in buzz mode but keeps deletes, profiles and reactions", () => {
    FakeWS.instances = [];
    const pool = new RelayPool();
    const seen: string[] = [];
    pool.onEvent = (ev) => seen.push(`note:${ev.id}`);
    pool.onDelete = (id, pubkey) => seen.push(`delete:${id}:${pubkey}`);
    pool.onProfile = (ev) => seen.push(`profile:${ev.id}`);
    pool.onReaction = (ev) => seen.push(`reaction:${ev.id}`);
    pool.setLivePlan("buzz", false);
    pool.setRelays(["wss://r1.example.com"]);
    const ws = FakeWS.instances[0];
    open(ws);
    const sk = generateSecretKey();
    const now = Math.floor(Date.now() / 1000);
    const note = finalizeEvent({ kind: 1, created_at: now, tags: [], content: "live" }, sk);
    const del = finalizeEvent(
      { kind: 5, created_at: now, tags: [["e", note.id]], content: "" },
      sk,
    );
    const profile = finalizeEvent({ kind: 0, created_at: now, tags: [], content: "{}" }, sk);
    const reaction = finalizeEvent(
      { kind: 7, created_at: now, tags: [["e", note.id]], content: "+" },
      sk,
    );
    const push = (ev: unknown) =>
      ws.onmessage?.({ data: JSON.stringify(["EVENT", "tentacle-main", ev]) });
    push(note);
    push(del);
    push(profile);
    push(reaction);
    expect(seen).toEqual([
      `delete:${note.id}:${del.pubkey}`,
      `profile:${profile.id}`,
      `reaction:${reaction.id}`,
    ]);
    pool.setLivePlan("public", false);
    push({ ...note, sig: "0".repeat(128) });
    expect(seen).not.toContain(`note:${note.id}`);
    push(note);
    expect(seen).toContain(`note:${note.id}`);
  });

  it("gates the reaction subscription by data saver in buzz mode", async () => {
    FakeWS.instances = [];
    const pool = new RelayPool();
    pool.setLivePlan("buzz", true);
    pool.setRelays(["wss://r1.example.com"]);
    const ws = FakeWS.instances[0];
    open(ws);
    pool.setReactionTargets(["id-a"]);
    await vi.advanceTimersByTimeAsync(400);
    expect(reactReqs(ws)).toHaveLength(0);
    expect(mainReqs(ws)[0][2]).toMatchObject({ kinds: [5] });
    pool.setLivePlan("buzz", false);
    await vi.advanceTimersByTimeAsync(400);
    expect(reactReqs(ws)).toHaveLength(1);
    expect(reactReqs(ws)[0][2]).toMatchObject({ kinds: [7], "#e": ["id-a"] });
    pool.setLivePlan("buzz", true);
    await vi.advanceTimersByTimeAsync(400);
    expect(ws.sent.some((m) => m[0] === "CLOSE" && m[1] === "tentacle-react")).toBe(true);
    expect(mainReqs(ws)).toHaveLength(1);
    const reactions: string[] = [];
    pool.onReaction = (ev) => reactions.push(ev.id);
    const reaction = finalizeEvent(
      {
        kind: 7,
        created_at: Math.floor(Date.now() / 1000),
        tags: [["e", "id-a"]],
        content: "+",
      },
      generateSecretKey(),
    );
    ws.onmessage?.({ data: JSON.stringify(["EVENT", "tentacle-react", reaction]) });
    expect(reactions).toEqual([]);
    pool.setLivePlan("buzz", false);
    ws.onmessage?.({
      data: JSON.stringify(["EVENT", "tentacle-react", { ...reaction, sig: "0".repeat(128) }]),
    });
    expect(reactions).toEqual([]);
    ws.onmessage?.({ data: JSON.stringify(["EVENT", "tentacle-react", reaction]) });
    expect(reactions).toEqual([reaction.id]);
  });

  it("delivers notes, deletes and profiles but not reactions in data saver", () => {
    FakeWS.instances = [];
    const pool = new RelayPool();
    const seen: string[] = [];
    pool.onEvent = (ev) => seen.push(`note:${ev.id}`);
    pool.onDelete = (id, pubkey) => seen.push(`delete:${id}:${pubkey}`);
    pool.onProfile = (ev) => seen.push(`profile:${ev.id}`);
    pool.onReaction = (ev) => seen.push(`reaction:${ev.id}`);
    pool.setLivePlan("public", true);
    pool.setRelays(["wss://r1.example.com"]);
    const ws = FakeWS.instances[0];
    open(ws);
    const sk = generateSecretKey();
    const now = Math.floor(Date.now() / 1000);
    const note = finalizeEvent({ kind: 1, created_at: now, tags: [], content: "live" }, sk);
    const del = finalizeEvent(
      { kind: 5, created_at: now, tags: [["e", note.id]], content: "" },
      sk,
    );
    const profile = finalizeEvent({ kind: 0, created_at: now, tags: [], content: "{}" }, sk);
    const reaction = finalizeEvent(
      { kind: 7, created_at: now, tags: [["e", note.id]], content: "+" },
      sk,
    );
    const push = (ev: unknown) =>
      ws.onmessage?.({ data: JSON.stringify(["EVENT", "tentacle-main", ev]) });
    push(note);
    push(del);
    push(profile);
    push(reaction);
    expect(seen).toEqual([
      `note:${note.id}`,
      `delete:${note.id}:${del.pubkey}`,
      `profile:${profile.id}`,
    ]);
  });

  it("does not re-issue the reaction req when only the mode changes", async () => {
    FakeWS.instances = [];
    const pool = new RelayPool();
    pool.setRelays(["wss://r1.example.com"]);
    const ws = FakeWS.instances[0];
    open(ws);
    pool.setReactionTargets(["id-a"]);
    await vi.advanceTimersByTimeAsync(400);
    expect(reactReqs(ws)).toHaveLength(1);
    pool.setLivePlan("follow", false);
    await vi.advanceTimersByTimeAsync(400);
    expect(reactReqs(ws)).toHaveLength(1);
    pool.setLivePlan("buzz", false);
    await vi.advanceTimersByTimeAsync(400);
    expect(reactReqs(ws)).toHaveLength(1);
  });

  it("issues the reaction req to the open connection while another is connecting", async () => {
    FakeWS.instances = [];
    const pool = new RelayPool();
    pool.setRelays(["wss://r1.example.com", "wss://r2.example.com"]);
    const [ws1, ws2] = FakeWS.instances;
    open(ws1);
    pool.setReactionTargets(["id-a"]);
    await vi.advanceTimersByTimeAsync(400);
    expect(reactReqs(ws1)).toHaveLength(1);
    expect(reactReqs(ws2)).toHaveLength(0);
  });

  it("re-issues the main req when any one connection is open", async () => {
    FakeWS.instances = [];
    const pool = new RelayPool();
    pool.setRelays(["wss://r1.example.com", "wss://r2.example.com"]);
    const [ws1, ws2] = FakeWS.instances;
    open(ws1);
    pool.setLivePlan("buzz", false);
    await vi.advanceTimersByTimeAsync(400);
    expect(mainReqs(ws1)).toHaveLength(2);
    expect(mainReqs(ws1)[1][2]).toMatchObject({ kinds: [5] });
    expect(mainReqs(ws2)).toHaveLength(0);
    open(ws2);
    expect(mainReqs(ws2)).toHaveLength(1);
    expect(mainReqs(ws2)[0][2]).toMatchObject({ kinds: [5] });
  });

  it("keeps follow authors on the main req and gates reactions by data saver", async () => {
    FakeWS.instances = [];
    const pool = new RelayPool();
    pool.setRelays(["wss://r1.example.com"]);
    const ws = FakeWS.instances[0];
    open(ws);
    pool.setFeedAuthors([PK_A]);
    pool.setLivePlan("follow", true);
    pool.setReactionTargets(["id-a"]);
    await vi.advanceTimersByTimeAsync(400);
    const reqs = mainReqs(ws);
    expect(reqs[reqs.length - 1][1]).toBe("tentacle-main-0");
    expect(reqs[reqs.length - 1][2]).toMatchObject({ kinds: [1, 5], authors: [PK_A] });
    expect(pool.acceptsNote(PK_A)).toBe(true);
    expect(pool.acceptsNote(PK_B)).toBe(false);
    expect(reactReqs(ws)).toHaveLength(0);
  });
});
