import { describe, expect, it } from "vitest";

import { buildCandidates, RecommendQueue, type RecommendCandidate } from "./recommend";
import { type NostrEvent } from "../types";

const NOW = 1_700_000_000;
const RELAY = "wss://relay.example.com";

interface NoteOpts {
  author?: string;
  createdAt?: number;
  tags?: string[][];
  content?: string;
  kind?: number;
}

const note = (id: string, opts: NoteOpts = {}): NostrEvent =>
  ({
    id,
    pubkey: opts.author ?? "author",
    created_at: opts.createdAt ?? NOW - 60,
    kind: opts.kind ?? 1,
    tags: opts.tags ?? [],
    content: opts.content ?? "hello",
    sig: "",
  }) as NostrEvent;

interface ReactionOpts {
  id?: string;
  createdAt?: number;
  content?: string;
  tags?: string[][];
  kind?: number;
}

const reaction = (target: string, reactor: string, opts: ReactionOpts = {}): NostrEvent =>
  ({
    id: opts.id ?? `r-${target}-${reactor}`,
    pubkey: reactor,
    created_at: opts.createdAt ?? NOW - 30,
    kind: opts.kind ?? 7,
    tags: opts.tags ?? [["e", target]],
    content: opts.content ?? "+",
    sig: "",
  }) as NostrEvent;

const reactionsFor = (target: string, count: number): NostrEvent[] =>
  Array.from({ length: count }, (_, i) => reaction(target, `reactor${i + 1}`));

const at = (event: NostrEvent, relay: string = RELAY) => ({ event, relay });

const build = (reactions: NostrEvent[], notes: NostrEvent[], seen: Set<string> = new Set()) =>
  buildCandidates(
    reactions.map((e) => at(e)),
    notes.map((e) => at(e)),
    seen,
    NOW,
  );

const ids = (candidates: RecommendCandidate[]): string[] => candidates.map((c) => c.event.id);

describe("buildCandidates", () => {
  it("puts notes with at least two reactors in main and one reactor in discovery", () => {
    const { main, discovery } = build(
      [...reactionsFor("a", 2), ...reactionsFor("b", 1)],
      [note("a"), note("b")],
    );
    expect(ids(main)).toEqual(["a"]);
    expect(main[0].reactions).toBe(2);
    expect(main[0].discovery).toBe(false);
    expect(main[0].deliveredBy).toEqual([RELAY]);
    expect(ids(discovery)).toEqual(["b"]);
    expect(discovery[0].reactions).toBe(1);
    expect(discovery[0].discovery).toBe(true);
  });

  it.each([
    { name: "no reactions", reactions: [] },
    { name: "only a self reaction", reactions: [reaction("a", "author")] },
    {
      name: "only minus reactions",
      reactions: [reaction("a", "r1", { content: "-" }), reaction("a", "r2", { content: "-" })],
    },
    {
      name: "only padded minus reactions",
      reactions: [reaction("a", "r1", { content: " - " }), reaction("a", "r2", { content: " -" })],
    },
    { name: "reactions to an unknown note", reactions: reactionsFor("unknown", 2) },
    {
      name: "reactions without an e tag",
      reactions: [reaction("a", "r1", { tags: [] }), reaction("a", "r2", { tags: [["p", "x"]] })],
    },
    {
      name: "non-kind-7 reactions",
      reactions: [reaction("a", "r1", { kind: 1 }), reaction("a", "r2", { kind: 1 })],
    },
  ])("drops a note with $name", ({ reactions }) => {
    const { main, discovery } = build(reactions, [note("a")]);
    expect(main).toEqual([]);
    expect(discovery).toEqual([]);
  });

  it("drops a non-kind-1 note", () => {
    const { main, discovery } = build(reactionsFor("a", 2), [note("a", { kind: 7 })]);
    expect(main).toEqual([]);
    expect(discovery).toEqual([]);
  });

  it("counts distinct reactors, excluding the author and minus reactions", () => {
    const { main, discovery } = build(
      [
        reaction("a", "r1"),
        reaction("a", "r1", { id: "r-a-r1-again" }),
        reaction("a", "author"),
        reaction("a", "r2", { content: "-" }),
      ],
      [note("a")],
    );
    expect(main).toEqual([]);
    expect(ids(discovery)).toEqual(["a"]);
    expect(discovery[0].reactions).toBe(1);
  });

  it("keeps one past reaction per reactor for replay, oldest first", () => {
    const { main } = build(
      [
        reaction("a", "r2", { id: "r2-late", createdAt: NOW - 10 }),
        reaction("a", "r1", { id: "r1-late", createdAt: NOW - 20 }),
        reaction("a", "r1", { id: "r1-early", createdAt: NOW - 40 }),
        reaction("a", "r1", { id: "r1-early", createdAt: NOW - 40 }),
        reaction("a", "author", { id: "self", createdAt: NOW - 50 }),
        reaction("a", "r3", { id: "minus", content: "-", createdAt: NOW - 50 }),
      ],
      [note("a")],
    );
    expect(main[0].reactions).toBe(2);
    expect(main[0].reactionEvents.map((e) => e.id)).toEqual(["r1-early", "r2-late"]);
  });

  it("keeps the earliest reaction per reactor regardless of arrival order", () => {
    const { main } = build(
      [
        reaction("a", "r1", { id: "z-early", createdAt: NOW - 40 }),
        reaction("a", "r1", { id: "a-late", createdAt: NOW - 10 }),
        reaction("a", "r2", { id: "a-r2", createdAt: NOW - 30 }),
        reaction("b", "r1", { id: "b-first", createdAt: NOW - 10 }),
        reaction("b", "r1", { id: "a-second", createdAt: NOW - 10 }),
        reaction("b", "r2", { id: "b-r2", createdAt: NOW - 30 }),
        reaction("c", "r1", { id: "a-first", createdAt: NOW - 10 }),
        reaction("c", "r1", { id: "b-second", createdAt: NOW - 10 }),
        reaction("c", "r2", { id: "c-r2", createdAt: NOW - 30 }),
      ],
      [note("a"), note("b"), note("c")],
    );
    const replayIds = Object.fromEntries(
      main.map((c) => [c.event.id, c.reactionEvents.map((e) => e.id)]),
    );
    expect(replayIds.a).toEqual(["z-early", "a-r2"]);
    expect(replayIds.b).toEqual(["b-r2", "a-second"]);
    expect(replayIds.c).toEqual(["c-r2", "a-first"]);
  });

  it("breaks replay ties by id and caps replay at the card reaction cap", () => {
    const tied = build(
      [
        reaction("a", "r2", { id: "b", createdAt: NOW - 10 }),
        reaction("a", "r1", { id: "a-reaction", createdAt: NOW - 10 }),
      ],
      [note("a")],
    );
    expect(tied.main[0].reactionEvents.map((e) => e.id)).toEqual(["a-reaction", "b"]);
    const many = build(reactionsFor("a", 20), [note("a")]);
    expect(many.main[0].reactions).toBe(20);
    expect(many.main[0].reactionEvents).toHaveLength(16);
  });

  it.each(["", "+", "⭐", "nice"])("counts a reaction with content %j", (content) => {
    const { main } = build(
      [reaction("a", "r1", { content }), reaction("a", "r2", { content })],
      [note("a")],
    );
    expect(ids(main)).toEqual(["a"]);
    expect(main[0].reactions).toBe(2);
  });

  it("takes the last e tag as the reaction target", () => {
    const tags = [
      ["e", "root"],
      ["e", "target"],
      ["p", "author"],
    ];
    const { main, discovery } = build(
      [reaction("target", "r1", { tags }), reaction("target", "r2", { tags })],
      [note("root"), note("target")],
    );
    expect(ids(main)).toEqual(["target"]);
    expect(discovery).toEqual([]);
  });

  it("puts seen notes in the repeat frames, unseen in the main frames", () => {
    const reactions = [...reactionsFor("a", 2), ...reactionsFor("b", 1), ...reactionsFor("c", 2)];
    const notes = [note("a"), note("b"), note("c")];
    const built = build(reactions, notes, new Set(["a", "b"]));
    expect(ids(built.main)).toEqual(["c"]);
    expect(built.discovery).toEqual([]);
    expect(ids(built.seenMain)).toEqual(["a"]);
    expect(ids(built.seenDiscovery)).toEqual(["b"]);
    expect(built.main[0].seen).toBe(false);
    expect(built.seenMain[0].seen).toBe(true);
  });

  it.each([
    { offset: -6 * 3600, expected: ["a"] },
    { offset: -6 * 3600 - 1, expected: [] },
    { offset: 5 * 60, expected: ["a"] },
    { offset: 5 * 60 + 1, expected: [] },
  ])("keeps a note at now $offset seconds only inside the window", ({ offset, expected }) => {
    const { main, discovery } = build(reactionsFor("a", 2), [
      note("a", { createdAt: NOW + offset }),
    ]);
    expect(ids(main)).toEqual(expected);
    expect(discovery).toEqual([]);
  });

  it.each([
    { offset: -6 * 3600, expected: ["a"] },
    { offset: -6 * 3600 - 1, expected: [] },
    { offset: 5 * 60, expected: ["a"] },
    { offset: 5 * 60 + 1, expected: [] },
  ])("counts reactions at now $offset seconds only inside the window", ({ offset, expected }) => {
    const reactions = [
      reaction("a", "r1", { createdAt: NOW + offset }),
      reaction("a", "r2", { createdAt: NOW + offset }),
    ];
    const { main, discovery } = build(reactions, [note("a")]);
    expect(ids(main)).toEqual(expected);
    expect(discovery).toEqual([]);
  });

  it.each([
    { name: "a plain e tag reply", tags: [["e", "parent"]] },
    { name: "a root marker reply", tags: [["e", "parent", RELAY, "root"]] },
    { name: "a reply marker reply", tags: [["e", "parent", RELAY, "reply"]] },
    { name: "a content warning", tags: [["content-warning", "spoiler"]] },
    { name: "an empty content warning", tags: [["content-warning"]] },
    { name: "a blank content warning reason", tags: [["content-warning", ""]] },
  ])("keeps $name out of discovery but allows it in main", ({ tags }) => {
    const one = build(reactionsFor("a", 1), [note("a", { tags })]);
    expect(one.main).toEqual([]);
    expect(one.discovery).toEqual([]);
    const two = build(reactionsFor("a", 2), [note("a", { tags })]);
    expect(ids(two.main)).toEqual(["a"]);
    expect(two.discovery).toEqual([]);
  });

  it("allows a quoted note with no e tag into discovery", () => {
    const tags = [
      ["q", "quoted"],
      ["p", "someone"],
      ["t", "nostr"],
    ];
    const { discovery } = build(reactionsFor("a", 1), [note("a", { tags })]);
    expect(ids(discovery)).toEqual(["a"]);
  });

  it("sorts main by reactions, then newest, then id", () => {
    const notes = [
      note("low", { createdAt: NOW - 10 }),
      note("high-old", { createdAt: NOW - 1000 }),
      note("b-high", { createdAt: NOW - 100 }),
      note("a-high", { createdAt: NOW - 100 }),
    ];
    const reactions = [
      ...reactionsFor("low", 2),
      ...reactionsFor("high-old", 3),
      ...reactionsFor("b-high", 3),
      ...reactionsFor("a-high", 3),
    ];
    const { main } = build(reactions, notes);
    expect(ids(main)).toEqual(["a-high", "b-high", "high-old", "low"]);
  });

  it("sorts discovery by newest, then id", () => {
    const notes = [
      note("c", { createdAt: NOW - 100 }),
      note("a", { createdAt: NOW - 100 }),
      note("b", { createdAt: NOW - 50 }),
    ];
    const reactions = [...reactionsFor("a", 1), ...reactionsFor("b", 1), ...reactionsFor("c", 1)];
    const { discovery } = build(reactions, notes);
    expect(ids(discovery)).toEqual(["b", "a", "c"]);
  });

  it("unions deliveredBy relays and keeps the first copy of a note", () => {
    const relay2 = "wss://other.example.com";
    const { main } = buildCandidates(
      [at(reaction("a", "other")), at(reaction("a", "r1")), at(reaction("a", "author"))],
      [
        at(note("a"), RELAY),
        at(note("a", { author: "other", content: "forged" }), relay2),
        at(note("a"), RELAY),
      ],
      new Set(),
      NOW,
    );
    expect(ids(main)).toEqual(["a"]);
    expect(main[0].event.pubkey).toBe("author");
    expect(main[0].reactions).toBe(2);
    expect(main[0].deliveredBy).toEqual([RELAY, relay2]);
  });

  it("caps main at 500, dropping the lowest ranked", () => {
    const notes = Array.from({ length: 501 }, (_, i) =>
      note(`n${String(i).padStart(3, "0")}`, { createdAt: NOW - 1000 + i }),
    );
    const reactions = notes.flatMap((n) => reactionsFor(n.id, 2));
    const { main, discovery } = build(reactions, notes);
    expect(main).toHaveLength(500);
    expect(main[0].event.id).toBe("n500");
    expect(main[499].event.id).toBe("n001");
    expect(discovery).toEqual([]);
  });

  it("caps discovery at 60, dropping the lowest ranked", () => {
    const notes = Array.from({ length: 61 }, (_, i) =>
      note(`n${String(i).padStart(2, "0")}`, { createdAt: NOW - 1000 + i }),
    );
    const reactions = notes.flatMap((n) => reactionsFor(n.id, 1));
    const { main, discovery } = build(reactions, notes);
    expect(main).toEqual([]);
    expect(discovery).toHaveLength(60);
    expect(discovery[0].event.id).toBe("n60");
    expect(discovery[59].event.id).toBe("n01");
  });

  it("returns empty frames for empty input without mutating its inputs", () => {
    const reactions: NostrEvent[] = [];
    const notes: NostrEvent[] = [];
    const seen = new Set(["a"]);
    expect(build(reactions, notes, seen)).toEqual({
      main: [],
      discovery: [],
      seenMain: [],
      seenDiscovery: [],
    });
    expect(reactions).toEqual([]);
    expect(notes).toEqual([]);
    expect([...seen]).toEqual(["a"]);
  });
});

const cand = (
  id: string,
  author: string = id,
  discovery = false,
  seen = false,
): RecommendCandidate => ({
  event: note(id, { author }),
  deliveredBy: [RELAY],
  reactions: discovery ? 1 : 2,
  reactionEvents: [],
  discovery,
  seen,
});

const take = (queue: RecommendQueue, count: number): string[] =>
  Array.from({ length: count }, () => queue.next()?.event.id ?? "null");

describe("RecommendQueue", () => {
  it("serves one discovery candidate in every five", () => {
    const main = Array.from({ length: 8 }, (_, i) => cand(`m${i + 1}`));
    const discovery = [cand("d1", "d1", true), cand("d2", "d2", true)];
    const queue = new RecommendQueue(main, discovery);
    expect(queue.remaining()).toBe(10);
    expect(take(queue, 10)).toEqual(["m1", "m2", "m3", "m4", "d1", "m5", "m6", "m7", "m8", "d2"]);
    expect(queue.remaining()).toBe(0);
    expect(queue.next()?.event.id).toBe("m1");
  });

  it("counts remaining down as candidates are served", () => {
    const queue = new RecommendQueue([cand("m1"), cand("m2")], [cand("d1", "d1", true)]);
    expect(queue.remaining()).toBe(3);
    expect(queue.next()?.event.id).toBe("m1");
    expect(queue.remaining()).toBe(2);
    expect(queue.next()?.event.id).toBe("m2");
    expect(queue.remaining()).toBe(1);
  });

  it.each([
    { name: "no main candidates", main: [], discovery: ["d1", "d2"], expected: ["d1", "d2"] },
    { name: "no discovery candidates", main: ["m1", "m2"], discovery: [], expected: ["m1", "m2"] },
    {
      name: "main running out first",
      main: ["m1", "m2"],
      discovery: ["d1", "d2", "d3"],
      expected: ["m1", "m2", "d1", "d2", "d3"],
    },
    {
      name: "discovery running out first",
      main: ["m1", "m2", "m3", "m4", "m5", "m6", "m7"],
      discovery: ["d1"],
      expected: ["m1", "m2", "m3", "m4", "d1", "m5", "m6", "m7"],
    },
    { name: "no candidates at all", main: [], discovery: [], expected: [] },
  ])("serves the other frame with $name", ({ main, discovery, expected }) => {
    const queue = new RecommendQueue(
      main.map((id) => cand(id)),
      discovery.map((id) => cand(id, id, true)),
    );
    expect(take(queue, expected.length)).toEqual(expected);
    expect(queue.remaining()).toBe(0);
    if (expected.length === 0) expect(queue.next()).toBeNull();
  });

  it("avoids serving the same author twice in a row within main", () => {
    const queue = new RecommendQueue(
      [cand("a1", "A"), cand("a2", "A"), cand("a3", "A"), cand("b1", "B"), cand("c1", "C")],
      [],
    );
    expect(take(queue, 5)).toEqual(["a1", "b1", "a2", "c1", "a3"]);
  });

  it("borrows from discovery to avoid a repeated author in main", () => {
    const queue = new RecommendQueue([cand("a1", "A"), cand("a2", "A")], [cand("b1", "B", true)]);
    expect(take(queue, 3)).toEqual(["a1", "b1", "a2"]);
  });

  it("avoids a repeated author at the discovery slot", () => {
    const queue = new RecommendQueue(
      [cand("m1", "A"), cand("m2", "B"), cand("m3", "C"), cand("m4", "D"), cand("m5", "E")],
      [cand("d1", "D", true), cand("d2", "F", true)],
    );
    expect(take(queue, 7)).toEqual(["m1", "m2", "m3", "m4", "d2", "m5", "d1"]);
  });

  it("never serves the same author twice in a row, even to fill a gap", () => {
    const queue = new RecommendQueue([cand("a1", "A"), cand("a2", "A")], []);
    expect(queue.next()?.event.id).toBe("a1");
    expect(queue.next()).toBeNull();
    expect(queue.remaining()).toBe(1);
  });

  it("repeats served candidates once unseen ones run out, rotating authors", () => {
    const queue = new RecommendQueue([cand("a1", "A"), cand("b1", "B"), cand("a2", "A")], []);
    expect(take(queue, 7)).toEqual(["a1", "b1", "a2", "b1", "a1", "b1", "a2"]);
  });

  it("repeats a served candidate rather than serving the same author in a row", () => {
    const queue = new RecommendQueue([cand("a1", "A"), cand("b1", "B"), cand("b2", "B")], []);
    expect(take(queue, 4)).toEqual(["a1", "b1", "a1", "b2"]);
  });

  it("serves seen candidates only after unseen ones", () => {
    const queue = new RecommendQueue(
      [cand("m1", "A")],
      [],
      [cand("s1", "B", false, true), cand("s2", "C", false, true)],
      [],
    );
    expect(queue.remaining()).toBe(1);
    expect(take(queue, 4)).toEqual(["m1", "s1", "s2", "m1"]);
  });

  it("repeats main and discovery candidates in their own frames", () => {
    const queue = new RecommendQueue([cand("a1", "A"), cand("b1", "B")], [cand("d1", "D", true)]);
    expect(take(queue, 10)).toEqual(["a1", "b1", "a1", "b1", "d1", "a1", "b1", "a1", "b1", "d1"]);
  });

  it("forgets a candidate so it is not repeated", () => {
    const a = cand("a1", "A");
    const queue = new RecommendQueue([a, cand("b1", "B")], []);
    expect(queue.next()).toBe(a);
    queue.forget(a);
    expect(take(queue, 2)).toEqual(["b1", "null"]);
  });

  it("forgets only the named main candidate, keeping other repeats", () => {
    const a = cand("a1", "A");
    const queue = new RecommendQueue([a, cand("b1", "B"), cand("c1", "C")], []);
    expect(take(queue, 2)).toEqual(["a1", "b1"]);
    queue.forget(a);
    expect(take(queue, 3)).toEqual(["c1", "b1", "c1"]);
  });

  it("serves seen discovery candidates after unseen ones run out", () => {
    const queue = new RecommendQueue([cand("m1", "A")], [], [], [cand("d1", "B", true, true)]);
    expect(take(queue, 3)).toEqual(["m1", "d1", "m1"]);
  });

  it("forgets a discovery candidate so it is not repeated", () => {
    const d = cand("d1", "E", true);
    const queue = new RecommendQueue(
      [cand("m1", "A"), cand("m2", "B"), cand("m3", "C"), cand("m4", "D")],
      [d],
    );
    expect(take(queue, 5)).toEqual(["m1", "m2", "m3", "m4", "d1"]);
    queue.forget(d);
    expect(take(queue, 5)).toEqual(["m1", "m2", "m3", "m4", "m1"]);
  });

  it("keeps discovery repeats when forgetting an unrelated candidate", () => {
    const queue = new RecommendQueue(
      [cand("m1", "A"), cand("m2", "B"), cand("m3", "C"), cand("m4", "D")],
      [cand("d1", "E", true)],
    );
    expect(take(queue, 5)).toEqual(["m1", "m2", "m3", "m4", "d1"]);
    queue.forget(cand("zz", "Z"));
    expect(take(queue, 5)).toEqual(["m1", "m2", "m3", "m4", "d1"]);
  });

  it("does not mutate the arrays it was given", () => {
    const main = [cand("m1"), cand("m2")];
    const discovery = [cand("d1", "d1", true)];
    const queue = new RecommendQueue(main, discovery);
    expect(queue.next()).toBe(main[0]);
    expect(take(queue, 2)).toEqual(["m2", "d1"]);
    expect(main.map((c) => c.event.id)).toEqual(["m1", "m2"]);
    expect(discovery.map((c) => c.event.id)).toEqual(["d1"]);
  });
});
