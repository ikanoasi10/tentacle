import { describe, expect, it } from "vitest";

import {
  buildCandidates,
  candidateFrame,
  deletedCandidates,
  dropDeletedCandidates,
  evictBuzzEntries,
  mergeBuzzEntries,
  pickBuzzEntry,
  pruneBuzzEntries,
  buzzBackoffMs,
  buzzWindowStep,
  BuzzBudget,
  BuzzQueue,
  type BuzzCandidate,
  type BuzzEntry,
} from "./buzz";
import { type NostrEvent } from "../types";

const NOW = 1_700_000_000;
const RELAY = "wss://relay.example.com";
const HOUR = 3600;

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

const build = (reactions: NostrEvent[], notes: NostrEvent[], windowSec?: number) =>
  buildCandidates(
    reactions.map((e) => at(e)),
    notes.map((e) => at(e)),
    NOW,
    windowSec,
  );

const ids = (candidates: BuzzCandidate[]): string[] => candidates.map((c) => c.event.id);

describe("buildCandidates", () => {
  it("returns a flat ranked array of main and discovery candidates", () => {
    const built = build(
      [...reactionsFor("a", 2), ...reactionsFor("b", 1)],
      [note("b", { createdAt: NOW - 10 }), note("a", { createdAt: NOW - 100 })],
    );
    expect(ids(built)).toEqual(["a", "b"]);
    expect(built[0].reactors.length).toBe(2);
    expect(built[0].reactors).toEqual(["reactor1", "reactor2"]);
    expect(candidateFrame(built[0], NOW)).toBe("main");
    expect(built[0].deliveredBy).toEqual([RELAY]);
    expect(built[1].reactors.length).toBe(1);
    expect(built[1].reactors).toEqual(["reactor1"]);
    expect(candidateFrame(built[1], NOW)).toBe("discovery");
    expect(built[0]).not.toHaveProperty("seen");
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
    expect(build(reactions, [note("a")])).toEqual([]);
  });

  it("drops a non-kind-1 note", () => {
    expect(build(reactionsFor("a", 2), [note("a", { kind: 7 })])).toEqual([]);
  });

  it("counts distinct reactors, excluding the author and minus reactions", () => {
    const built = build(
      [
        reaction("a", "r1"),
        reaction("a", "r1", { id: "r-a-r1-again" }),
        reaction("a", "author"),
        reaction("a", "r2", { content: "-" }),
      ],
      [note("a")],
    );
    expect(ids(built)).toEqual(["a"]);
    expect(built[0].reactors.length).toBe(1);
    expect(built[0].reactors).toEqual(["r1"]);
    expect(candidateFrame(built[0], NOW)).toBe("discovery");
  });

  it("keeps one past reaction per reactor for replay, oldest first", () => {
    const built = build(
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
    expect(built[0].reactors.length).toBe(2);
    expect(built[0].reactionEvents.map((e) => e.id)).toEqual(["r1-early", "r2-late"]);
  });

  it("keeps the earliest reaction per reactor regardless of arrival order", () => {
    const built = build(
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
      built.map((c) => [c.event.id, c.reactionEvents.map((e) => e.id)]),
    );
    expect(replayIds.a).toEqual(["z-early", "a-r2"]);
    expect(replayIds.b).toEqual(["b-r2", "a-second"]);
    expect(replayIds.c).toEqual(["c-r2", "a-first"]);
  });

  it("returns only reacted notes, with exactly their replay reactions", () => {
    const built = build(
      [
        reaction("a", "r2", { id: "a-r2", createdAt: NOW - 20 }),
        reaction("a", "r1", { id: "a-r1", createdAt: NOW - 40 }),
        reaction("c", "author", { id: "c-self", createdAt: NOW - 10 }),
      ],
      [note("a"), note("b"), note("c")],
    );
    expect(ids(built)).toEqual(["a"]);
    expect(built[0].reactors.length).toBe(2);
    expect(built[0].reactors).toEqual(["r1", "r2"]);
    expect(built[0].reactionEvents.map((e) => e.id)).toEqual(["a-r1", "a-r2"]);
  });

  it("breaks replay ties by id and caps replay at the card reaction cap", () => {
    const tied = build(
      [
        reaction("a", "r2", { id: "b", createdAt: NOW - 10 }),
        reaction("a", "r1", { id: "a-reaction", createdAt: NOW - 10 }),
      ],
      [note("a")],
    );
    expect(tied[0].reactionEvents.map((e) => e.id)).toEqual(["a-reaction", "b"]);
    const many = build(reactionsFor("a", 20), [note("a")]);
    expect(many[0].reactors.length).toBe(20);
    expect(many[0].reactionEvents).toHaveLength(16);
  });

  it.each(["", "+", "⭐", "nice"])("counts a reaction with content %j", (content) => {
    const built = build(
      [reaction("a", "r1", { content }), reaction("a", "r2", { content })],
      [note("a")],
    );
    expect(ids(built)).toEqual(["a"]);
    expect(built[0].reactors.length).toBe(2);
  });

  it("takes the last e tag as the reaction target", () => {
    const tags = [
      ["e", "root"],
      ["e", "target"],
      ["p", "author"],
    ];
    const built = build(
      [reaction("target", "r1", { tags }), reaction("target", "r2", { tags })],
      [note("root"), note("target")],
    );
    expect(ids(built)).toEqual(["target"]);
  });

  it.each([
    { offset: -24 * HOUR, expected: ["a"] },
    { offset: -24 * HOUR - 1, expected: [] },
    { offset: -7 * HOUR, expected: ["a"] },
    { offset: 5 * 60, expected: ["a"] },
    { offset: 5 * 60 + 1, expected: [] },
  ])(
    "keeps a note at now $offset seconds only inside the default window",
    ({ offset, expected }) => {
      expect(ids(build(reactionsFor("a", 2), [note("a", { createdAt: NOW + offset })]))).toEqual(
        expected,
      );
    },
  );

  it.each([
    { offset: -24 * HOUR, expected: ["a"] },
    { offset: -24 * HOUR - 1, expected: [] },
    { offset: 5 * 60, expected: ["a"] },
    { offset: 5 * 60 + 1, expected: [] },
  ])(
    "counts reactions at now $offset seconds only inside the default window",
    ({ offset, expected }) => {
      const reactions = [
        reaction("a", "r1", { createdAt: NOW + offset }),
        reaction("a", "r2", { createdAt: NOW + offset }),
      ];
      expect(ids(build(reactions, [note("a")]))).toEqual(expected);
    },
  );

  it.each([
    { name: "a note at the window edge", noteAge: 6 * HOUR, reactionAge: 30, expected: ["a"] },
    { name: "a note past the window", noteAge: 6 * HOUR + 1, reactionAge: 30, expected: [] },
    { name: "reactions at the window edge", noteAge: 60, reactionAge: 6 * HOUR, expected: ["a"] },
    { name: "reactions past the window", noteAge: 60, reactionAge: 6 * HOUR + 1, expected: [] },
  ])("applies an explicit window to $name", ({ noteAge, reactionAge, expected }) => {
    const reactions = [
      reaction("a", "r1", { createdAt: NOW - reactionAge }),
      reaction("a", "r2", { createdAt: NOW - reactionAge }),
    ];
    expect(ids(build(reactions, [note("a", { createdAt: NOW - noteAge })], 6 * HOUR))).toEqual(
      expected,
    );
  });

  it.each([
    { age: 12 * HOUR, count: 1, discovery: true },
    { age: 12 * HOUR + 1, count: 1, discovery: false },
    { age: 20 * HOUR, count: 1, discovery: false },
    { age: 12 * HOUR + 1, count: 2, discovery: false },
    { age: 20 * HOUR, count: 2, discovery: false },
  ])(
    "limits discovery to 12 hours but not main (age $age, reactions $count)",
    ({ age, count, discovery }) => {
      const built = build(reactionsFor("a", count), [note("a", { createdAt: NOW - age })]);
      expect(ids(built)).toEqual(["a"]);
      expect(candidateFrame(built[0], NOW)).toBe(
        discovery ? "discovery" : count >= 2 ? "main" : null,
      );
    },
  );

  it.each([
    { name: "a plain e tag reply", tags: [["e", "parent"]] },
    { name: "a root marker reply", tags: [["e", "parent", RELAY, "root"]] },
    { name: "a reply marker reply", tags: [["e", "parent", RELAY, "reply"]] },
    { name: "a content warning", tags: [["content-warning", "spoiler"]] },
    { name: "an empty content warning", tags: [["content-warning"]] },
    { name: "a blank content warning reason", tags: [["content-warning", ""]] },
  ])("keeps $name out of discovery but allows it in main", ({ tags }) => {
    const single = build(reactionsFor("a", 1), [note("a", { tags })]);
    expect(ids(single)).toEqual(["a"]);
    expect(candidateFrame(single[0], NOW)).toBeNull();
    const built = build(reactionsFor("a", 2), [note("a", { tags })]);
    expect(ids(built)).toEqual(["a"]);
    expect(candidateFrame(built[0], NOW)).toBe("main");
  });

  it("allows a quoted note with no e tag into discovery", () => {
    const tags = [
      ["q", "quoted"],
      ["p", "someone"],
      ["t", "nostr"],
    ];
    const built = build(reactionsFor("a", 1), [note("a", { tags })]);
    expect(ids(built)).toEqual(["a"]);
    expect(candidateFrame(built[0], NOW)).toBe("discovery");
  });

  it.each([
    {
      name: "freshness bucket before reaction count",
      notes: [
        { id: "old", age: 13 * HOUR, count: 10 },
        { id: "mid", age: 7 * HOUR, count: 5 },
        { id: "fresh", age: HOUR, count: 2 },
      ],
      expected: ["fresh", "mid", "old"],
    },
    {
      name: "the 6 hour bucket boundary",
      notes: [
        { id: "b", age: 6 * HOUR + 1, count: 9 },
        { id: "a", age: 6 * HOUR, count: 2 },
      ],
      expected: ["a", "b"],
    },
    {
      name: "the 12 hour bucket boundary",
      notes: [
        { id: "b", age: 12 * HOUR + 1, count: 9 },
        { id: "a", age: 12 * HOUR, count: 2 },
      ],
      expected: ["a", "b"],
    },
    {
      name: "the 1 hour bucket boundary",
      notes: [
        { id: "b", age: HOUR + 1, count: 9 },
        { id: "a", age: HOUR, count: 2 },
      ],
      expected: ["a", "b"],
    },
    {
      name: "reaction count inside a bucket",
      notes: [
        { id: "a", age: 2 * HOUR, count: 2 },
        { id: "b", age: 3 * HOUR, count: 5 },
      ],
      expected: ["b", "a"],
    },
    {
      name: "newest then id inside a bucket at equal reactions",
      notes: [
        { id: "low", age: 10, count: 2 },
        { id: "high-old", age: 1000, count: 3 },
        { id: "b-high", age: 100, count: 3 },
        { id: "a-high", age: 100, count: 3 },
      ],
      expected: ["a-high", "b-high", "high-old", "low"],
    },
    {
      name: "discovery notes by newest then id",
      notes: [
        { id: "c", age: 100, count: 1 },
        { id: "a", age: 100, count: 1 },
        { id: "b", age: 50, count: 1 },
      ],
      expected: ["b", "a", "c"],
    },
  ])("ranks by $name", ({ notes, expected }) => {
    const built = build(
      notes.flatMap((n) => reactionsFor(n.id, n.count)),
      notes.map((n) => note(n.id, { createdAt: NOW - n.age })),
    );
    expect(ids(built)).toEqual(expected);
  });

  it("unions deliveredBy relays and keeps the first copy of a note", () => {
    const relay2 = "wss://other.example.com";
    const built = buildCandidates(
      [at(reaction("a", "other")), at(reaction("a", "r1")), at(reaction("a", "author"))],
      [
        at(note("a"), RELAY),
        at(note("a", { author: "other", content: "forged" }), relay2),
        at(note("a"), RELAY),
      ],
      NOW,
    );
    expect(ids(built)).toEqual(["a"]);
    expect(built[0].event.pubkey).toBe("author");
    expect(built[0].reactors.length).toBe(2);
    expect(built[0].deliveredBy).toEqual([RELAY, relay2]);
  });

  it("caps the pool at 1000, dropping the lowest ranked", () => {
    const notes = Array.from({ length: 1001 }, (_, i) =>
      note(`n${String(i).padStart(4, "0")}`, { createdAt: NOW - 2000 + i }),
    );
    const built = build(
      notes.flatMap((n) => reactionsFor(n.id, 2)),
      notes,
    );
    expect(built).toHaveLength(1000);
    expect(built[0].event.id).toBe("n1000");
    expect(built[999].event.id).toBe("n0001");
  });

  it("returns an empty array for empty input without mutating its inputs", () => {
    const reactions: NostrEvent[] = [];
    const notes: NostrEvent[] = [];
    expect(build(reactions, notes)).toEqual([]);
    expect(reactions).toEqual([]);
    expect(notes).toEqual([]);
  });
});

interface CandOpts {
  discovery?: boolean;
  reactions?: number;
  reactors?: string[];
  createdAt?: number;
  deliveredBy?: string[];
  reactionEvents?: NostrEvent[];
  tags?: string[][];
}

const cand = (id: string, author: string = id, opts: CandOpts = {}): BuzzCandidate => {
  const reactions = opts.reactions ?? (opts.discovery ? 1 : 2);
  return {
    event: note(id, { author, createdAt: opts.createdAt ?? NOW - 60, tags: opts.tags }),
    deliveredBy: opts.deliveredBy ?? [RELAY],
    reactors: opts.reactors ?? Array.from({ length: reactions }, (_, i) => `reactor${i + 1}`),
    reactionEvents: opts.reactionEvents ?? [],
  };
};

const queueWith = (candidates: BuzzCandidate[]): BuzzQueue => {
  const queue = new BuzzQueue();
  queue.merge(candidates, NOW);
  return queue;
};

const serve = (queue: BuzzQueue, exclude?: ReadonlySet<string>): string | null => {
  const item = queue.next(NOW, exclude);
  if (item) queue.confirm(item.event.id);
  return item?.event.id ?? null;
};

const take = (queue: BuzzQueue, count: number): (string | null)[] =>
  Array.from({ length: count }, () => serve(queue));

const onlyCandidate = (queue: BuzzQueue, allIds: string[], id: string): string | null => {
  const item = queue.next(NOW, new Set(allIds.filter((other) => other !== id)));
  if (item) queue.reject(item.event.id);
  return item?.event.id ?? null;
};

describe("BuzzQueue", () => {
  it("serves one discovery candidate in every five, then repeats least recently served", () => {
    const queue = queueWith([
      ...Array.from({ length: 8 }, (_, i) => cand(`m${i + 1}`)),
      cand("d1", "d1", { discovery: true }),
      cand("d2", "d2", { discovery: true }),
    ]);
    expect(queue.total(NOW)).toBe(10);
    expect(queue.remaining(NOW)).toBe(10);
    expect(take(queue, 15)).toEqual([
      "m1",
      "m2",
      "m3",
      "m4",
      "d1",
      "m5",
      "m6",
      "m7",
      "m8",
      "d2",
      "m1",
      "m2",
      "m3",
      "m4",
      "d1",
    ]);
    expect(queue.remaining(NOW)).toBe(0);
    expect(queue.total(NOW)).toBe(10);
  });

  it("counts remaining down only on confirm", () => {
    const queue = queueWith([cand("m1"), cand("m2"), cand("d1", "d1", { discovery: true })]);
    expect(queue.remaining(NOW)).toBe(3);
    const item = queue.next(NOW);
    expect(item?.event.id).toBe("m1");
    expect(queue.remaining(NOW)).toBe(3);
    if (item) queue.confirm(item.event.id);
    expect(queue.remaining(NOW)).toBe(2);
    expect(serve(queue)).toBe("m2");
    expect(queue.remaining(NOW)).toBe(1);
  });

  it.each([
    {
      name: "no main candidates",
      candidates: [cand("d1", "d1", { discovery: true }), cand("d2", "d2", { discovery: true })],
      expected: ["d1", "d2"],
    },
    {
      name: "no discovery candidates",
      candidates: [cand("m1"), cand("m2")],
      expected: ["m1", "m2"],
    },
    {
      name: "main running out first",
      candidates: [
        cand("m1"),
        cand("m2"),
        cand("d1", "d1", { discovery: true }),
        cand("d2", "d2", { discovery: true }),
        cand("d3", "d3", { discovery: true }),
      ],
      expected: ["m1", "m2", "d1", "d2", "d3"],
    },
    {
      name: "discovery running out first",
      candidates: [
        ...Array.from({ length: 7 }, (_, i) => cand(`m${i + 1}`)),
        cand("d1", "d1", { discovery: true }),
      ],
      expected: ["m1", "m2", "m3", "m4", "d1", "m5", "m6", "m7"],
    },
    { name: "no candidates at all", candidates: [], expected: [] },
  ])("serves the other frame with $name", ({ candidates, expected }) => {
    const queue = queueWith(candidates);
    expect(take(queue, expected.length)).toEqual(expected);
    expect(queue.remaining(NOW)).toBe(0);
    if (expected.length === 0) expect(queue.next(NOW)).toBeNull();
  });

  it("avoids serving the same author twice in a row within main", () => {
    const queue = queueWith([
      cand("a1", "A"),
      cand("a2", "A"),
      cand("a3", "A"),
      cand("b1", "B"),
      cand("c1", "C"),
    ]);
    expect(take(queue, 5)).toEqual(["a1", "b1", "a2", "c1", "a3"]);
  });

  it("borrows from discovery to avoid a repeated author in main", () => {
    const queue = queueWith([
      cand("a1", "A"),
      cand("a2", "A"),
      cand("b1", "B", { discovery: true }),
    ]);
    expect(take(queue, 3)).toEqual(["a1", "b1", "a2"]);
  });

  it("avoids a repeated author at the discovery slot", () => {
    const queue = queueWith([
      cand("m1", "A"),
      cand("m2", "B"),
      cand("m3", "C"),
      cand("m4", "D"),
      cand("m5", "E"),
      cand("d1", "D", { discovery: true }),
      cand("d2", "F", { discovery: true }),
    ]);
    expect(take(queue, 7)).toEqual(["m1", "m2", "m3", "m4", "d2", "m5", "d1"]);
  });

  it.each([
    {
      name: "unseen different author first",
      setup: () => {
        const queue = queueWith([cand("a1", "X"), cand("a2", "Y")]);
        take(queue, 2);
        queue.merge([cand("u1", "Y"), cand("u2", "Z")], NOW);
        return queue;
      },
      expected: "u2",
    },
    {
      name: "shown different author before unseen same author",
      setup: () => {
        const queue = queueWith([cand("a1", "X"), cand("a2", "Y")]);
        take(queue, 2);
        queue.merge([cand("u1", "Y")], NOW);
        return queue;
      },
      expected: "a1",
    },
    {
      name: "unseen same author before shown same author",
      setup: () => {
        const queue = queueWith([cand("a1", "Y")]);
        take(queue, 1);
        queue.merge([cand("u1", "Y")], NOW);
        return queue;
      },
      expected: "u1",
    },
    {
      name: "shown same author when nothing else exists",
      setup: () => {
        const queue = queueWith([cand("a1", "Y")]);
        take(queue, 1);
        return queue;
      },
      expected: "a1",
    },
  ])("follows the ladder: $name", ({ setup, expected }) => {
    expect(serve(setup())).toBe(expected);
  });

  it("prefers the slot frame within a rung, falling back to the other frame", () => {
    const mainSlot = queueWith([
      cand("d1", "D", { discovery: true, createdAt: NOW - 60 }),
      cand("m1", "M", { createdAt: NOW - 13 * HOUR }),
    ]);
    expect(serve(mainSlot)).toBe("m1");
    const discoverySlot = queueWith([
      cand("m1", "A"),
      cand("m2", "B"),
      cand("m3", "C"),
      cand("m4", "D"),
    ]);
    take(discoverySlot, 4);
    discoverySlot.merge(
      [
        cand("m5", "E", { createdAt: NOW - 60 }),
        cand("d1", "F", { discovery: true, createdAt: NOW - 60 }),
      ],
      NOW,
    );
    expect(serve(discoverySlot)).toBe("d1");
    const fallback = queueWith([
      cand("m1", "A"),
      cand("m2", "B"),
      cand("m3", "C"),
      cand("m4", "D"),
    ]);
    take(fallback, 4);
    fallback.merge([cand("m5", "E")], NOW);
    expect(serve(fallback)).toBe("m5");
  });

  it("ranks merged candidates by freshness bucket, then reactions", () => {
    const queue = queueWith([
      cand("old", "A", { reactions: 10, createdAt: NOW - 13 * HOUR }),
      cand("fresh", "B", { reactions: 2, createdAt: NOW - HOUR }),
    ]);
    expect(serve(queue)).toBe("fresh");
    const byReactions = queueWith([
      cand("low", "A", { reactions: 2, createdAt: NOW - 60 }),
      cand("high", "B", { reactions: 5, createdAt: NOW - 60 }),
    ]);
    expect(serve(byReactions)).toBe("high");
  });

  it("repeats shown candidates least recently served first", () => {
    const queue = queueWith([cand("a1", "A"), cand("b1", "B"), cand("c1", "C")]);
    expect(take(queue, 9)).toEqual(["a1", "b1", "c1", "a1", "b1", "c1", "a1", "b1", "c1"]);
  });

  it("repeats a shown candidate rather than serving the same author in a row", () => {
    const queue = queueWith([cand("a1", "A"), cand("b1", "B"), cand("b2", "B")]);
    expect(take(queue, 4)).toEqual(["a1", "b1", "a1", "b2"]);
  });

  it("loops a single candidate without a gap", () => {
    const queue = queueWith([cand("a1", "A")]);
    expect(take(queue, 3)).toEqual(["a1", "a1", "a1"]);
    expect(queue.remaining(NOW)).toBe(0);
    expect(queue.total(NOW)).toBe(1);
  });

  it("alternates two candidates by the same author without a gap", () => {
    const queue = queueWith([cand("a1", "A"), cand("a2", "A")]);
    expect(take(queue, 4)).toEqual(["a1", "a2", "a1", "a2"]);
  });

  it("never picks an excluded candidate", () => {
    const queue = queueWith([cand("a1", "A"), cand("b1", "B"), cand("c1", "C")]);
    expect(serve(queue, new Set(["a1"]))).toBe("b1");
    expect(serve(queue, new Set(["a1", "c1"]))).toBe("b1");
    expect(queue.next(NOW, new Set(["a1", "b1", "c1"]))).toBeNull();
    expect(serve(queue)).toBe("a1");
  });

  it("keeps the pending candidate until confirm or reject", () => {
    const queue = queueWith([
      cand("m1"),
      cand("m2"),
      cand("m3"),
      cand("m4"),
      cand("m5"),
      cand("d1", "d1", { discovery: true }),
    ]);
    const first = queue.next(NOW);
    expect(first?.event.id).toBe("m1");
    expect(queue.next(NOW)).toBe(first);
    expect(queue.next(NOW, new Set(["m1"]))).toBe(first);
    if (first) queue.reject(first.event.id);
    expect(queue.next(NOW)?.event.id).toBe("m1");
    const pending = queue.next(NOW);
    if (pending) queue.confirm(pending.event.id);
    expect(take(queue, 4)).toEqual(["m2", "m3", "m4", "d1"]);
  });

  it("ignores confirm and reject for a candidate that is not pending", () => {
    const queue = queueWith([cand("a1", "A"), cand("b1", "B")]);
    queue.confirm("a1");
    queue.reject("a1");
    const item = queue.next(NOW);
    expect(item?.event.id).toBe("a1");
    queue.confirm("b1");
    queue.reject("b1");
    expect(queue.next(NOW)).toBe(item);
    expect(queue.remaining(NOW)).toBe(2);
    if (item) queue.confirm(item.event.id);
    expect(queue.remaining(NOW)).toBe(1);
    expect(serve(queue)).toBe("b1");
  });

  it("merges by id, unioning relays and reactions and promoting discovery", () => {
    const relay2 = "wss://other.example.com";
    const queue = queueWith([
      cand("a1", "A", {
        discovery: true,
        deliveredBy: [RELAY],
        reactionEvents: [reaction("a1", "r1", { id: "late", createdAt: NOW - 10 })],
      }),
    ]);
    queue.merge(
      [
        cand("a1", "A", {
          reactions: 2,
          deliveredBy: [relay2, RELAY],
          reactionEvents: [
            reaction("a1", "r1", { id: "early", createdAt: NOW - 40 }),
            reaction("a1", "r2", { id: "r2", createdAt: NOW - 20 }),
          ],
        }),
      ],
      NOW,
    );
    expect(queue.total(NOW)).toBe(1);
    const item = queue.next(NOW);
    expect(item?.reactors.length).toBe(2);
    expect(candidateFrame(item!, NOW)).toBe("main");
    expect(item?.deliveredBy).toEqual([RELAY, relay2]);
    expect(item?.reactionEvents.map((e) => e.id)).toEqual(["early", "r2"]);
  });

  it("keeps the higher reaction count and main frame when merging a weaker copy", () => {
    const queue = queueWith([cand("a1", "A", { reactions: 5 })]);
    queue.merge([cand("a1", "A", { discovery: true })], NOW);
    const item = queue.next(NOW);
    expect(item?.reactors.length).toBe(5);
    expect(candidateFrame(item!, NOW)).toBe("main");
  });

  it("caps merged replay reactions at the card reaction cap, oldest first", () => {
    const queue = queueWith([
      cand("a1", "A", {
        reactions: 20,
        reactionEvents: Array.from({ length: 20 }, (_, i) =>
          reaction("a1", `reactor${i + 1}`, {
            id: `r${String(i).padStart(2, "0")}`,
            createdAt: NOW - 100 + i,
          }),
        ),
      }),
    ]);
    const item = queue.next(NOW);
    expect(item?.reactionEvents).toHaveLength(16);
    expect(item?.reactionEvents[0].id).toBe("r00");
    expect(item?.reactionEvents[15].id).toBe("r15");
  });

  it("merges duplicates inside one batch", () => {
    const relay2 = "wss://other.example.com";
    const queue = queueWith([cand("a1", "A"), cand("a1", "A", { deliveredBy: [relay2] })]);
    expect(queue.total(NOW)).toBe(1);
    expect(queue.next(NOW)?.deliveredBy).toEqual([RELAY, relay2]);
  });

  it("leaves other candidates untouched when merging a duplicate", () => {
    const relay2 = "wss://other.example.com";
    const relay3 = "wss://third.example.com";
    const queue = queueWith([
      cand("a1", "A", {
        reactors: ["r1", "r2"],
        deliveredBy: [RELAY],
        reactionEvents: [
          reaction("a1", "r1", { id: "a-r1", createdAt: NOW - 40 }),
          reaction("a1", "r2", { id: "a-r2", createdAt: NOW - 30 }),
        ],
      }),
      cand("b1", "B", {
        discovery: true,
        reactors: ["r9"],
        deliveredBy: [relay3],
        reactionEvents: [reaction("b1", "r9", { id: "b-r9", createdAt: NOW - 25 })],
      }),
    ]);
    queue.merge(
      [
        cand("a1", "A", {
          reactors: ["r3"],
          deliveredBy: [relay2],
          reactionEvents: [reaction("a1", "r3", { id: "a-r3", createdAt: NOW - 20 })],
        }),
      ],
      NOW,
    );
    expect(queue.total(NOW)).toBe(2);
    const other = queue.next(NOW, new Set(["a1"]));
    expect(other?.event.id).toBe("b1");
    expect(other?.reactors.length).toBe(1);
    expect(other?.reactors).toEqual(["r9"]);
    expect(other?.deliveredBy).toEqual([relay3]);
    expect(other?.reactionEvents.map((e) => e.id)).toEqual(["b-r9"]);
    expect(candidateFrame(other!, NOW)).toBe("discovery");
    if (other) queue.reject(other.event.id);
    const merged = queue.next(NOW, new Set(["b1"]));
    expect(merged?.event.id).toBe("a1");
    expect(merged?.reactors.length).toBe(3);
    expect(merged?.reactors).toEqual(["r1", "r2", "r3"]);
    expect(merged?.deliveredBy).toEqual([RELAY, relay2]);
    expect(merged?.reactionEvents.map((e) => e.id)).toEqual(["a-r1", "a-r2", "a-r3"]);
    expect(candidateFrame(merged!, NOW)).toBe("main");
  });

  it("preserves shown state, last author, and served count across merge", () => {
    const shown = queueWith([cand("a1", "A"), cand("b1", "B")]);
    expect(take(shown, 2)).toEqual(["a1", "b1"]);
    shown.merge([cand("a1", "A", { reactions: 9 }), cand("b1", "B"), cand("c1", "C")], NOW);
    expect(shown.total(NOW)).toBe(3);
    expect(shown.remaining(NOW)).toBe(1);
    expect(take(shown, 2)).toEqual(["c1", "a1"]);

    const lastAuthor = queueWith([cand("a1", "A")]);
    expect(serve(lastAuthor)).toBe("a1");
    lastAuthor.merge([cand("a2", "A"), cand("b1", "B")], NOW);
    expect(serve(lastAuthor)).toBe("b1");

    const servedCount = queueWith([cand("m1"), cand("m2"), cand("m3"), cand("m4")]);
    take(servedCount, 4);
    servedCount.merge([cand("m5"), cand("d1", "d1", { discovery: true })], NOW);
    expect(serve(servedCount)).toBe("d1");
  });

  it("forgets unseen, shown, and pending candidates", () => {
    const unseen = queueWith([cand("a1", "A"), cand("b1", "B")]);
    unseen.forget("a1");
    expect(unseen.total(NOW)).toBe(1);
    expect(unseen.remaining(NOW)).toBe(1);
    expect(take(unseen, 2)).toEqual(["b1", "b1"]);

    const shown = queueWith([cand("a1", "A"), cand("b1", "B"), cand("c1", "C")]);
    take(shown, 2);
    shown.forget("a1");
    expect(take(shown, 3)).toEqual(["c1", "b1", "c1"]);

    const pending = queueWith([cand("a1", "A"), cand("b1", "B")]);
    const item = pending.next(NOW);
    expect(item?.event.id).toBe("a1");
    if (item) pending.forget(item.event.id);
    expect(pending.total(NOW)).toBe(1);
    expect(serve(pending)).toBe("b1");

    const unknown = queueWith([cand("a1", "A")]);
    unknown.forget("zz");
    expect(unknown.total(NOW)).toBe(1);
    expect(serve(unknown)).toBe("a1");
  });

  it("prunes candidates older than 24 hours, keeping the boundary and pending", () => {
    const queue = queueWith([
      cand("old", "A", { createdAt: NOW - 24 * HOUR - 1 }),
      cand("edge", "B", { createdAt: NOW - 24 * HOUR }),
      cand("fresh", "C", { createdAt: NOW - 60 }),
    ]);
    queue.prune(NOW);
    expect(queue.total(NOW)).toBe(2);
    expect(queue.remaining(NOW)).toBe(2);
    expect(take(queue, 2)).toEqual(["fresh", "edge"]);

    const pending = queueWith([
      cand("old", "A", { createdAt: NOW - 24 * HOUR - 1 }),
      cand("fresh", "B", { createdAt: NOW - 60 }),
    ]);
    const item = pending.next(NOW, new Set(["fresh"]));
    expect(item?.event.id).toBe("old");
    pending.prune(NOW);
    expect(pending.total(NOW)).toBe(2);
    if (item) pending.reject(item.event.id);
    pending.prune(NOW);
    expect(pending.total(NOW)).toBe(1);
    expect(serve(pending)).toBe("fresh");
  });

  it("evicts the lowest ranked candidates past the pool cap", () => {
    const candidates = Array.from({ length: 1005 }, (_, i) =>
      cand(`n${String(i).padStart(4, "0")}`, `author${i}`, { createdAt: NOW - 2000 + i }),
    );
    const queue = queueWith(candidates);
    const allIds = candidates.map((c) => c.event.id);
    expect(queue.total(NOW)).toBe(1000);
    expect(queue.remaining(NOW)).toBe(1000);
    expect(onlyCandidate(queue, allIds, "n0004")).toBeNull();
    expect(onlyCandidate(queue, allIds, "n0005")).toBe("n0005");
    expect(onlyCandidate(queue, allIds, "n1004")).toBe("n1004");
  });

  it("evicts a shown candidate before unseen ones past the pool cap", () => {
    const queue = queueWith([cand("p", "P", { createdAt: NOW - 80_000 })]);
    expect(serve(queue)).toBe("p");
    const others = Array.from({ length: 1000 }, (_, i) =>
      cand(`n${String(i).padStart(4, "0")}`, `author${i}`, { createdAt: NOW - 2000 + i }),
    );
    queue.merge(others, NOW);
    expect(queue.total(NOW)).toBe(1000);
    const allIds = ["p", ...others.map((c) => c.event.id)];
    expect(onlyCandidate(queue, allIds, "p")).toBeNull();
    expect(onlyCandidate(queue, allIds, "n0000")).toBe("n0000");
    expect(onlyCandidate(queue, allIds, "n0999")).toBe("n0999");
  });

  it("keeps the reserved candidate when evicting past the pool cap", () => {
    const queue = queueWith([cand("p", "P", { createdAt: NOW - 80_000 })]);
    const held = queue.next(NOW);
    expect(held?.event.id).toBe("p");
    expect(queue.pending()?.event.id).toBe("p");
    const others = Array.from({ length: 1000 }, (_, i) =>
      cand(`n${String(i).padStart(4, "0")}`, `author${i}`, { createdAt: NOW - 2000 + i }),
    );
    queue.merge(others, NOW);
    expect(queue.total(NOW)).toBe(1000);
    expect(queue.pending()?.event.id).toBe("p");
    if (held) queue.reject(held.event.id);
    const allIds = ["p", ...others.map((c) => c.event.id)];
    expect(onlyCandidate(queue, allIds, "n0000")).toBeNull();
    expect(onlyCandidate(queue, allIds, "p")).toBe("p");
    expect(onlyCandidate(queue, allIds, "n0001")).toBe("n0001");
  });

  it("marks a candidate shown only on confirm of the reserved id", () => {
    const queue = queueWith([cand("a1", "A"), cand("b1", "B")]);
    expect(queue.pending()).toBeNull();
    expect(queue.confirm("a1")).toBe(false);
    expect(queue.reject("a1")).toBe(false);
    const item = queue.next(NOW);
    expect(item?.event.id).toBe("a1");
    expect(queue.pending()).toBe(item);
    expect(queue.remaining(NOW)).toBe(2);
    expect(queue.confirm("b1")).toBe(false);
    expect(queue.reject("b1")).toBe(false);
    expect(queue.pending()).toBe(item);
    expect(queue.reject("a1")).toBe(true);
    expect(queue.pending()).toBeNull();
    expect(queue.confirm("a1")).toBe(false);
    expect(queue.remaining(NOW)).toBe(2);
    expect(queue.next(NOW)?.event.id).toBe("a1");
    expect(queue.confirm("a1")).toBe(true);
    expect(queue.pending()).toBeNull();
    expect(queue.remaining(NOW)).toBe(1);
  });

  it("does not mutate the candidates it was given", () => {
    const main = cand("m1");
    const discovery = cand("d1", "d1", { discovery: true });
    const queue = queueWith([main, discovery]);
    expect(serve(queue)).toBe("m1");
    expect(main.deliveredBy).toEqual([RELAY]);
    expect(discovery.deliveredBy).toEqual([RELAY]);
    queue.merge([cand("m1", "m1", { deliveredBy: ["wss://other.example.com"] })], NOW);
    expect(main.deliveredBy).toEqual([RELAY]);
  });
});

describe("BuzzQueue cross-slice promotion", () => {
  it("promotes a discovery candidate when a later slice adds another reactor", () => {
    const queue = new BuzzQueue();
    queue.merge(build([reaction("a", "r1")], [note("a")]), NOW);
    expect(queue.total(NOW)).toBe(1);
    expect(queue.remaining(NOW)).toBe(1);
    const first = queue.next(NOW);
    expect(first?.reactors.length).toBe(1);
    expect(candidateFrame(first!, NOW)).toBe("discovery");
    if (first) queue.reject(first.event.id);
    queue.merge(build([reaction("a", "r2")], [note("a")]), NOW);
    expect(queue.total(NOW)).toBe(1);
    expect(queue.remaining(NOW)).toBe(1);
    const promoted = queue.next(NOW);
    expect(promoted?.reactors.length).toBe(2);
    expect(promoted?.reactors).toEqual(["r1", "r2"]);
    expect(candidateFrame(promoted!, NOW)).toBe("main");
  });

  it.each([
    { name: "a reply", noteOpts: { tags: [["e", "parent"]] } },
    { name: "a content warning", noteOpts: { tags: [["content-warning", "spoiler"]] } },
    { name: "a note older than 12 hours", noteOpts: { createdAt: NOW - 20 * HOUR } },
  ])("holds $name at one reaction until a later slice promotes it", ({ noteOpts }) => {
    const queue = new BuzzQueue();
    queue.merge(build([reaction("a", "r1")], [note("a", noteOpts)]), NOW);
    expect(queue.total(NOW)).toBe(0);
    expect(queue.remaining(NOW)).toBe(0);
    expect(queue.next(NOW)).toBeNull();
    queue.merge(build([reaction("a", "r2")], [note("a", noteOpts)]), NOW);
    expect(queue.total(NOW)).toBe(1);
    expect(queue.remaining(NOW)).toBe(1);
    const promoted = queue.next(NOW);
    expect(promoted?.event.id).toBe("a");
    expect(promoted?.reactors.length).toBe(2);
    expect(promoted?.reactors).toEqual(["r1", "r2"]);
    expect(candidateFrame(promoted!, NOW)).toBe("main");
  });

  it("does not double count the same reactor across slices", () => {
    const queue = new BuzzQueue();
    queue.merge(build([reaction("a", "r1", { id: "first" })], [note("a")]), NOW);
    queue.merge(build([reaction("a", "r1", { id: "second" })], [note("a")]), NOW);
    expect(queue.total(NOW)).toBe(1);
    const item = queue.next(NOW);
    expect(item?.reactors.length).toBe(1);
    expect(item?.reactors).toEqual(["r1"]);
    expect(candidateFrame(item!, NOW)).toBe("discovery");
  });

  it("keeps the earliest reaction per reactor when merging slices", () => {
    const queue = new BuzzQueue();
    queue.merge(
      build([reaction("a", "r1", { id: "early", createdAt: NOW - 40 })], [note("a")]),
      NOW,
    );
    queue.merge(
      build(
        [
          reaction("a", "r1", { id: "late", createdAt: NOW - 10 }),
          reaction("a", "r2", { id: "r2", createdAt: NOW - 20 }),
        ],
        [note("a")],
      ),
      NOW,
    );
    const item = queue.next(NOW);
    expect(item?.reactors.length).toBe(2);
    expect(item?.reactors).toEqual(["r1", "r2"]);
    expect(item?.reactionEvents.map((e) => e.id)).toEqual(["early", "r2"]);

    const tied = new BuzzQueue();
    tied.merge(
      build([reaction("a", "r1", { id: "a-first", createdAt: NOW - 30 })], [note("a")]),
      NOW,
    );
    tied.merge(
      build(
        [
          reaction("a", "r1", { id: "b-second", createdAt: NOW - 30 }),
          reaction("a", "r2", { id: "r2", createdAt: NOW - 20 }),
        ],
        [note("a")],
      ),
      NOW,
    );
    expect(tied.next(NOW)?.reactionEvents.map((e) => e.id)).toEqual(["a-first", "r2"]);
  });

  it("unions reactors instead of keeping the larger count when merging", () => {
    const queue = queueWith([cand("a1", "A", { reactors: ["r1", "r2"] })]);
    queue.merge([cand("a1", "A", { reactions: 1, reactors: ["r3"] })], NOW);
    const item = queue.next(NOW);
    expect(item?.reactors.length).toBe(3);
    expect(item?.reactors).toEqual(["r1", "r2", "r3"]);
    expect(candidateFrame(item!, NOW)).toBe("main");
  });

  it("derives the frame from reactors and the note itself on merge", () => {
    const queue = queueWith([
      cand("a1", "A", { reactions: 99, reactors: ["r2", "r1", "r1"], discovery: true }),
      cand("b1", "B", { discovery: true, tags: [["e", "parent"]] }),
    ]);
    expect(queue.total(NOW)).toBe(1);
    expect(queue.remaining(NOW)).toBe(1);
    const item = queue.next(NOW);
    expect(item?.event.id).toBe("a1");
    expect(item?.reactors.length).toBe(2);
    expect(item?.reactors).toEqual(["r1", "r2"]);
    expect(candidateFrame(item!, NOW)).toBe("main");
  });

  it("drops discovery once the note ages past 12 hours", () => {
    const queue = queueWith([cand("a1", "A", { discovery: true })]);
    expect(queue.total(NOW)).toBe(1);
    expect(queue.total(NOW + 12 * HOUR)).toBe(0);
    expect(queue.remaining(NOW + 12 * HOUR)).toBe(0);
    expect(queue.next(NOW + 12 * HOUR)).toBeNull();
  });
});

describe("buzz decision functions", () => {
  const entry = (
    id: string,
    servedSeq: number,
    opts: CandOpts & { author?: string } = {},
  ): BuzzEntry => ({ candidate: cand(id, opts.author ?? id, opts), servedSeq });
  const entryIds = (entries: BuzzEntry[]): string[] => entries.map((e) => e.candidate.event.id);

  it.each([
    { name: "no reactors", candidate: cand("a", "A", { reactors: [] }), frame: null },
    { name: "one reactor", candidate: cand("a", "A", { discovery: true }), frame: "discovery" },
    {
      name: "one reactor on a reply",
      candidate: cand("a", "A", { discovery: true, tags: [["e", "parent"]] }),
      frame: null,
    },
    {
      name: "one reactor at exactly 12 hours",
      candidate: cand("a", "A", { discovery: true, createdAt: NOW - 12 * HOUR }),
      frame: "discovery",
    },
    {
      name: "one reactor past 12 hours",
      candidate: cand("a", "A", { discovery: true, createdAt: NOW - 12 * HOUR - 1 }),
      frame: null,
    },
    {
      name: "two reactors on a reply past 12 hours",
      candidate: cand("a", "A", { createdAt: NOW - 20 * HOUR, tags: [["e", "parent"]] }),
      frame: "main",
    },
  ])("classifies $name at pick time", ({ candidate, frame }) => {
    expect(candidateFrame(candidate, NOW)).toBe(frame);
  });

  it("evicts shown entries oldest first, protecting unseen and reserved", () => {
    const entries = [
      entry("shown-new", 3),
      entry("unseen-low", 0, { reactions: 2, createdAt: NOW - 20 * HOUR }),
      entry("shown-old", 1),
      entry("reserved", 2),
      entry("unseen-high", 0, { reactions: 9 }),
    ];
    expect(
      entryIds(evictBuzzEntries(entries, { reservedId: "reserved", nowSec: NOW, cap: 5 })),
    ).toEqual(entryIds(entries));
    expect(
      entryIds(evictBuzzEntries(entries, { reservedId: "reserved", nowSec: NOW, cap: 4 })),
    ).toEqual(["shown-new", "unseen-low", "reserved", "unseen-high"]);
    expect(
      entryIds(evictBuzzEntries(entries, { reservedId: "reserved", nowSec: NOW, cap: 2 })),
    ).toEqual(["reserved", "unseen-high"]);
    expect(entryIds(evictBuzzEntries(entries, { reservedId: null, nowSec: NOW, cap: 1 }))).toEqual([
      "unseen-high",
    ]);
    expect(evictBuzzEntries([], { reservedId: null, nowSec: NOW, cap: 0 })).toEqual([]);
  });

  it("evicts the worst-ranked unseen entry even when it is listed last", () => {
    const entries = [
      entry("shown-lowest", 1, { reactions: 2, createdAt: NOW - 20 * HOUR }),
      entry("unseen-high", 0, { reactions: 9 }),
      entry("unseen-low", 0, { reactions: 3, createdAt: NOW - 20 * HOUR }),
    ];
    expect(entryIds(evictBuzzEntries(entries, { reservedId: null, nowSec: NOW, cap: 1 }))).toEqual([
      "unseen-high",
    ]);
  });

  it("picks by ladder rung, then the discovery slot, then rank", () => {
    const entries = [
      entry("shown-diff", 1, { author: "B" }),
      entry("unseen-same", 0, { author: "A", reactions: 9 }),
      entry("unseen-diff-disc", 0, { author: "C", discovery: true }),
      entry("unseen-diff-main", 0, { author: "D", reactions: 3 }),
    ];
    const pick = (served: number, exclude = new Set<string>()) =>
      pickBuzzEntry(entries, { exclude, lastAuthor: "A", served, nowSec: NOW })?.candidate.event.id;
    expect(pick(3)).toBe("unseen-diff-main");
    expect(pick(4)).toBe("unseen-diff-disc");
    expect(pick(5)).toBe("unseen-diff-main");
    expect(pick(9)).toBe("unseen-diff-disc");
    expect(pick(3, new Set(["unseen-diff-main", "unseen-diff-disc"]))).toBe("shown-diff");
    expect(pick(3, new Set(["unseen-diff-main", "unseen-diff-disc", "shown-diff"]))).toBe(
      "unseen-same",
    );
    expect(
      pickBuzzEntry([], { exclude: new Set(), lastAuthor: null, served: 0, nowSec: NOW }),
    ).toBeNull();
    expect(
      pickBuzzEntry([entry("reply", 0, { discovery: true, tags: [["e", "parent"]] })], {
        exclude: new Set(),
        lastAuthor: null,
        served: 0,
        nowSec: NOW,
      }),
    ).toBeNull();
  });

  it("merges entries purely, preserving served order and evicting shown first", () => {
    const entries = [entry("a1", 1, { author: "A" }), entry("b1", 0, { author: "B" })];
    const merged = mergeBuzzEntries(
      entries,
      [cand("a1", "A", { reactors: ["r3"] }), cand("c1", "C")],
      { reservedId: null, nowSec: NOW, cap: 2 },
    );
    expect(entryIds(merged)).toEqual(["b1", "c1"]);
    const kept = mergeBuzzEntries(entries, [cand("a1", "A", { reactors: ["r3"] })], {
      reservedId: null,
      nowSec: NOW,
    });
    expect(kept[0].servedSeq).toBe(1);
    expect(kept[0].candidate.reactors).toEqual(["r3", "reactor1", "reactor2"]);
    expect(entries[0].candidate.reactors).toEqual(["reactor1", "reactor2"]);
  });

  it("prunes past 24 hours, keeping the boundary and the reserved entry", () => {
    const entries = [
      entry("old", 0, { createdAt: NOW - 24 * HOUR - 1 }),
      entry("edge", 0, { createdAt: NOW - 24 * HOUR }),
      entry("reserved-old", 0, { createdAt: NOW - 30 * HOUR }),
    ];
    expect(
      entryIds(pruneBuzzEntries(entries, { reservedId: "reserved-old", nowSec: NOW })),
    ).toEqual(["edge", "reserved-old"]);
    expect(entryIds(pruneBuzzEntries(entries, { reservedId: null, nowSec: NOW }))).toEqual([
      "edge",
    ]);
  });

  it.each([
    { windowSec: 0, next: 6 * HOUR, since: NOW - 6 * HOUR, until: undefined },
    { windowSec: 6 * HOUR - 1, next: 6 * HOUR, since: NOW - 6 * HOUR, until: NOW - 6 * HOUR + 1 },
    { windowSec: 6 * HOUR, next: 12 * HOUR, since: NOW - 12 * HOUR, until: NOW - 6 * HOUR },
    {
      windowSec: 12 * HOUR - 1,
      next: 12 * HOUR,
      since: NOW - 12 * HOUR,
      until: NOW - 12 * HOUR + 1,
    },
    { windowSec: 12 * HOUR, next: 24 * HOUR, since: NOW - 24 * HOUR, until: NOW - 12 * HOUR },
    {
      windowSec: 24 * HOUR - 1,
      next: 24 * HOUR,
      since: NOW - 24 * HOUR,
      until: NOW - 24 * HOUR + 1,
    },
    { windowSec: 24 * HOUR, next: 24 * HOUR, since: NOW - 6 * HOUR, until: undefined },
    { windowSec: 25 * HOUR, next: 24 * HOUR, since: NOW - 6 * HOUR, until: undefined },
  ])("steps the fetch window from $windowSec", ({ windowSec, next, since, until }) => {
    expect(buzzWindowStep(windowSec, NOW)).toEqual({
      nextWindowSec: next,
      sinceSec: since,
      untilSec: until,
    });
  });
});

describe("buzzWindowStep incremental refetch", () => {
  it("only digs since the last fetch (with overlap) once the window is full", () => {
    const step = buzzWindowStep(24 * HOUR, NOW, NOW - HOUR);
    expect(step.sinceSec).toBe(NOW - HOUR - 300);
    expect(step.untilSec).toBeUndefined();
  });

  it("never goes back further than the recent window", () => {
    expect(buzzWindowStep(24 * HOUR, NOW, NOW - 100 * HOUR).sinceSec).toBe(NOW - 6 * HOUR);
    expect(buzzWindowStep(24 * HOUR, NOW).sinceSec).toBe(NOW - 6 * HOUR);
  });
});

describe("BuzzBudget", () => {
  it("distributes the reaction budget across relays without exceeding it", () => {
    const budget = new BuzzBudget(false);
    const limits = budget.sliceLimits(7);
    expect(limits.reactions).toEqual([858, 857, 857, 857, 857, 857, 857]);
    expect(limits.reactions.reduce((sum, n) => sum + n, 0)).toBe(6000);
    expect(limits.noteIds).toEqual([143, 143, 143, 143, 143, 143, 142]);
    expect(limits.noteIds.reduce((sum, n) => sum + n, 0)).toBe(1000);
  });

  it("caps each relay and uses the saver budget and limit", () => {
    expect(new BuzzBudget(false).sliceLimits(1)).toEqual({
      reactions: [1000],
      noteIds: [1000],
    });
    expect(new BuzzBudget(true).sliceLimits(1)).toEqual({
      reactions: [300],
      noteIds: [1000],
    });
    const saver = new BuzzBudget(true).sliceLimits(4);
    expect(saver.reactions).toEqual([225, 225, 225, 225]);
    expect(saver.noteIds).toEqual([250, 250, 250, 250]);
  });

  it("gives no limit to relays past the remaining budget", () => {
    const budget = new BuzzBudget(true);
    budget.consume(898, 998);
    expect(budget.sliceLimits(5)).toEqual({
      reactions: [1, 1, 0, 0, 0],
      noteIds: [1, 1, 0, 0, 0],
    });
    expect(budget.sliceLimits(0)).toEqual({ reactions: [], noteIds: [] });
  });

  it("carries the remaining budget across slices of one dig", () => {
    const budget = new BuzzBudget(false);
    const first = budget.sliceLimits(1);
    expect(first).toEqual({ reactions: [1000], noteIds: [1000] });
    budget.consume(1000, 400);
    expect(budget.sliceLimits(1)).toEqual({ reactions: [1000], noteIds: [600] });
    budget.consume(1000, 600);
    expect(budget.sliceLimits(1)).toEqual({ reactions: [1000], noteIds: [0] });
    for (let slice = 0; slice < 4; slice++) {
      expect(budget.sliceLimits(1).reactions).toEqual([1000]);
      budget.consume(1000, 0);
    }
    expect(budget.sliceLimits(3)).toEqual({ reactions: [0, 0, 0], noteIds: [0, 0, 0] });
  });

  it("keeps unused allocation for later slices and never goes below zero", () => {
    const budget = new BuzzBudget(false);
    budget.sliceLimits(2);
    budget.consume(10, 10);
    expect(budget.sliceLimits(1)).toEqual({ reactions: [1000], noteIds: [990] });
    budget.consume(999999, 999999);
    expect(budget.sliceLimits(2)).toEqual({ reactions: [0, 0], noteIds: [0, 0] });
  });
});

describe("dropDeletedCandidates", () => {
  const candidate = (id: string, author: string, deliveredBy: string[]): BuzzCandidate => ({
    event: note(id, { author }),
    deliveredBy,
    reactors: ["r1", "r2"],
    reactionEvents: [],
  });
  const deletion = (target: string, author: string): NostrEvent =>
    note(`del-${target}-${author}`, { author, kind: 5, tags: [["e", target]] });

  it("drops a candidate deleted by its own author", () => {
    const kept = dropDeletedCandidates(
      [candidate("a", "alice", [RELAY]), candidate("b", "bob", [RELAY])],
      [deletion("a", "alice")],
      new Set([RELAY]),
    );
    expect(ids(kept)).toEqual(["b"]);
  });

  it("still drops when a stranger's deletion arrives after the author's", () => {
    const kept = dropDeletedCandidates(
      [candidate("a", "alice", [RELAY])],
      [deletion("a", "alice"), deletion("a", "mallory")],
      new Set([RELAY]),
    );
    expect(ids(kept)).toEqual([]);
  });

  it("ignores a deletion signed by someone else", () => {
    const kept = dropDeletedCandidates(
      [candidate("a", "alice", [RELAY])],
      [deletion("a", "mallory")],
      new Set([RELAY]),
    );
    expect(ids(kept)).toEqual(["a"]);
  });

  it("drops a candidate no delivering relay could verify", () => {
    const kept = dropDeletedCandidates(
      [
        candidate("a", "alice", ["wss://down.example.com"]),
        candidate("b", "bob", ["wss://down.example.com", RELAY]),
      ],
      [],
      new Set([RELAY]),
    );
    expect(ids(kept)).toEqual(["b"]);
  });
});

describe("buzzBackoffMs", () => {
  it("doubles from the base and caps", () => {
    expect(buzzBackoffMs(1)).toBe(5000);
    expect(buzzBackoffMs(2)).toBe(10000);
    expect(buzzBackoffMs(3)).toBe(20000);
    expect(buzzBackoffMs(20)).toBe(60000);
  });
});

describe("deletedCandidates", () => {
  it("returns only candidates deleted by their own author", () => {
    const candidate = (id: string, author: string): BuzzCandidate => ({
      event: note(id, { author }),
      deliveredBy: [RELAY],
      reactors: ["r1", "r2"],
      reactionEvents: [],
    });
    const deletion = (target: string, author: string): NostrEvent =>
      note(`del-${target}-${author}`, { author, kind: 5, tags: [["e", target]] });
    expect(
      ids(
        deletedCandidates(
          [candidate("a", "alice"), candidate("b", "bob")],
          [deletion("a", "alice"), deletion("b", "mallory")],
        ),
      ),
    ).toEqual(["a"]);
  });
});

describe("deletedCandidates tag and kind checks", () => {
  const candidate = (id: string, author: string): BuzzCandidate => ({
    event: note(id, { author }),
    deliveredBy: [RELAY],
    reactors: ["r1", "r2"],
    reactionEvents: [],
  });

  it("ignores a non-kind-5 event carrying an e tag from the author", () => {
    const notDeletion = note("x1", { author: "alice", kind: 1, tags: [["e", "a"]] });
    expect(ids(deletedCandidates([candidate("a", "alice")], [notDeletion]))).toEqual([]);
  });

  it("ignores kind-5 tags that are not e tags naming the candidate", () => {
    const pTag = note("x2", { author: "alice", kind: 5, tags: [["p", "a"]] });
    const bareE = note("x3", { author: "alice", kind: 5, tags: [["e"]] });
    const emptyE = note("x4", { author: "alice", kind: 5, tags: [["e", ""]] });
    expect(ids(deletedCandidates([candidate("a", "alice")], [pTag, bareE, emptyE]))).toEqual([]);
  });
});

describe("BuzzQueue forgetId", () => {
  it("removes only the author's own candidate", () => {
    const queue = new BuzzQueue();
    const [built] = build(reactionsFor("a", 2), [note("a")]);
    queue.merge([built], NOW);
    expect(queue.forgetId("a", "mallory")).toBe(false);
    expect(queue.total(NOW)).toBe(1);
    expect(queue.forgetId("a", "author")).toBe(false);
    expect(queue.total(NOW)).toBe(0);
  });

  it("reports when the removed candidate was the reserved one", () => {
    const queue = new BuzzQueue();
    const built = build([...reactionsFor("a", 2), ...reactionsFor("b", 2)], [note("a"), note("b")]);
    queue.merge(built, NOW);
    const reserved = queue.next(NOW);
    expect(reserved).not.toBeNull();
    const other = built.find((c) => c.event.id !== reserved!.event.id)!;
    expect(queue.forgetId(other.event.id, "author")).toBe(false);
    expect(queue.pending()?.event.id).toBe(reserved!.event.id);
    expect(queue.forgetId(reserved!.event.id, "author")).toBe(true);
    expect(queue.pending()).toBeNull();
  });
});
