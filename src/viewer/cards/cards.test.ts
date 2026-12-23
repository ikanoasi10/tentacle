// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { type Aggregator } from "../../core/aggregator";
import { type ProfileStore } from "../../core/stores";
import { EDGE_DRAW_MS, PACKET_MS } from "../../constants";
import { type ShowItem } from "../../types";
import { decode, noteEncode } from "nostr-tools/nip19";

import { CardStage } from "./cards";
import { imageBlock } from "../image-block";
import { arcPath } from "../stage";
import { flush, sleep } from "../../test-helpers";

async function waitFor(cond: () => boolean, timeout = 9000): Promise<void> {
  const start = Date.now();
  while (!cond()) {
    if (Date.now() - start > timeout) throw new Error("waitFor timed out");
    await sleep(100);
  }
}

describe("CardStage show retry", () => {
  it("shows the card once the stage gains size", async () => {
    const host = document.createElement("div");
    const root = host.attachShadow({ mode: "open" });
    root.innerHTML = `<div class="stage"><svg class="edges"></svg><div class="cards"></div></div>`;
    const stage = root.querySelector(".stage") as HTMLElement;
    const svg = root.querySelector("svg.edges") as unknown as SVGSVGElement;
    let sized = false;
    stage.getBoundingClientRect = () =>
      ({
        width: sized ? 960 : 0,
        height: sized ? 540 : 0,
        x: 0,
        y: 0,
        top: 0,
        left: 0,
        right: sized ? 960 : 0,
        bottom: sized ? 540 : 0,
        toJSON: () => ({}),
      }) as DOMRect;
    const profiles = {
      get: () => undefined,
      load: async () => null,
    } as unknown as ProfileStore;
    const aggregator = { drain: () => {} } as unknown as Aggregator;
    const stage_ = new CardStage({
      root,
      stage,
      svg,
      profiles,
      aggregator,
      authorRelays: () => null,
      ownRelays: () => new Set<string>(),
      nodeCenter: () => ({ x: 100, y: 100 }),
      markDeliveredBy: () => {},
      pulseNode: () => {},
      onCardsChanged: () => {},
    });
    const item: ShowItem = {
      event: {
        id: "evt-retry",
        pubkey: "pk-retry",
        created_at: 1700000000,
        kind: 1,
        tags: [],
        content: "hello",
        sig: "sig",
      },
      deliveredBy: ["wss://relay.example.com"],
    };
    const acks: boolean[] = [];
    stage_.show(item, (shown) => acks.push(shown));
    expect(root.querySelector(".card")).toBeNull();
    expect(acks).toEqual([]);
    window.setTimeout(() => {
      sized = true;
    }, 600);
    await waitFor(() => root.querySelector(".card") !== null);
    expect(root.querySelector(".card .body")?.textContent).toContain("hello");
    expect(acks).toEqual([true]);
  });

  it("acks not shown once retries run out on a zero-size stage", async () => {
    const host = document.createElement("div");
    const root = host.attachShadow({ mode: "open" });
    root.innerHTML = `<div class="stage"><svg class="edges"></svg><div class="cards"></div></div>`;
    const stage = root.querySelector(".stage") as HTMLElement;
    const svg = root.querySelector("svg.edges") as unknown as SVGSVGElement;
    stage.getBoundingClientRect = () =>
      ({
        width: 0,
        height: 0,
        x: 0,
        y: 0,
        top: 0,
        left: 0,
        right: 0,
        bottom: 0,
        toJSON: () => ({}),
      }) as DOMRect;
    const profiles = {
      get: () => undefined,
      load: async () => null,
    } as unknown as ProfileStore;
    const aggregator = { drain: () => {} } as unknown as Aggregator;
    const stage_ = new CardStage({
      root,
      stage,
      svg,
      profiles,
      aggregator,
      authorRelays: () => null,
      ownRelays: () => new Set<string>(),
      nodeCenter: () => ({ x: 100, y: 100 }),
      markDeliveredBy: () => {},
      pulseNode: () => {},
      onCardsChanged: () => {},
    });
    const acks: boolean[] = [];
    stage_.show(
      {
        event: {
          id: "evt-give-up",
          pubkey: "pk-give-up",
          created_at: 1700000000,
          kind: 1,
          tags: [],
          content: "hello",
          sig: "sig",
        },
        deliveredBy: ["wss://relay.example.com"],
      },
      (shown) => acks.push(shown),
    );
    await waitFor(() => acks.length === 1);
    expect(acks).toEqual([false]);
    expect(root.querySelector(".card")).toBeNull();
  });
});

describe("CardStage author-relay weakening", () => {
  function setup(authorRelays: (pubkey: string) => ReadonlySet<string> | null) {
    const host = document.createElement("div");
    const root = host.attachShadow({ mode: "open" });
    root.innerHTML = `<div class="stage"><svg class="edges"></svg><div class="cards"></div></div>`;
    const stage = root.querySelector(".stage") as HTMLElement;
    const svg = root.querySelector("svg.edges") as unknown as SVGSVGElement;
    stage.getBoundingClientRect = () =>
      ({
        width: 960,
        height: 540,
        x: 0,
        y: 0,
        top: 0,
        left: 0,
        right: 960,
        bottom: 540,
        toJSON: () => ({}),
      }) as DOMRect;
    const origRect = HTMLElement.prototype.getBoundingClientRect;
    HTMLElement.prototype.getBoundingClientRect = function () {
      return {
        width: 220,
        height: 120,
        x: 300,
        y: 200,
        top: 200,
        left: 300,
        right: 520,
        bottom: 320,
        toJSON: () => ({}),
      } as DOMRect;
    };
    const sp = Object.getPrototypeOf(
      document.createElementNS("http://www.w3.org/2000/svg", "path"),
    ) as Record<string, unknown>;
    sp.getBBox = () => ({ x: 0, y: 0, width: 10, height: 10 });
    sp.getTotalLength = () => 100;
    sp.getPointAtLength = () => ({ x: 0, y: 0 });
    const profiles = {
      get: () => undefined,
      load: async () => null,
    } as unknown as ProfileStore;
    const aggregator = { drain: () => {} } as unknown as Aggregator;
    const stage_ = new CardStage({
      root,
      stage,
      svg,
      profiles,
      aggregator,
      authorRelays,
      ownRelays: () => new Set<string>(),
      nodeCenter: () => ({ x: 100, y: 100 }),
      markDeliveredBy: () => {},
      pulseNode: () => {},
      onCardsChanged: () => {},
    });
    return {
      root,
      stage_,
      restore: () => {
        HTMLElement.prototype.getBoundingClientRect = origRect;
      },
    };
  }

  const item = (id: string, pubkey: string): ShowItem => ({
    event: {
      id,
      pubkey,
      created_at: 1700000000,
      kind: 1,
      tags: [],
      content: "hello",
      sig: "sig",
    },
    deliveredBy: ["wss://a.example.com", "wss://b.example.com"],
  });

  it("weakens edges to relays outside the author's kind:10002 list", async () => {
    const { root, stage_, restore } = setup((pk) =>
      pk === "pk-author" ? new Set(["wss://a.example.com"]) : null,
    );
    try {
      stage_.show(item("evt-weak", "pk-author"));
      await waitFor(() => root.querySelectorAll("svg.edges path").length === 2);
      const a = root.querySelector('path[data-relay="wss://a.example.com"]');
      const b = root.querySelector('path[data-relay="wss://b.example.com"]');
      expect(a?.classList.contains("weak")).toBe(false);
      expect(b?.classList.contains("weak")).toBe(true);
    } finally {
      restore();
    }
  });

  it("leaves every edge strong when the author's list is unknown", async () => {
    const { root, stage_, restore } = setup(() => null);
    try {
      stage_.show(item("evt-plain", "pk-stranger"));
      await waitFor(() => root.querySelectorAll("svg.edges path").length === 2);
      expect(root.querySelectorAll("svg.edges path.weak").length).toBe(0);
    } finally {
      restore();
    }
  });
});

describe("CardStage retainAuthors", () => {
  it("exits only the cards whose author is not retained", async () => {
    const host = document.createElement("div");
    const root = host.attachShadow({ mode: "open" });
    root.innerHTML = `<div class="stage"><svg class="edges"></svg><div class="cards"></div></div>`;
    const stage = root.querySelector(".stage") as HTMLElement;
    const svg = root.querySelector("svg.edges") as unknown as SVGSVGElement;
    stage.getBoundingClientRect = () =>
      ({
        width: 960,
        height: 540,
        x: 0,
        y: 0,
        top: 0,
        left: 0,
        right: 960,
        bottom: 540,
        toJSON: () => ({}),
      }) as DOMRect;
    const profiles = {
      get: () => undefined,
      load: async () => null,
    } as unknown as ProfileStore;
    const aggregator = { drain: () => {} } as unknown as Aggregator;
    const stage_ = new CardStage({
      root,
      stage,
      svg,
      profiles,
      aggregator,
      authorRelays: () => null,
      ownRelays: () => new Set<string>(),
      nodeCenter: () => ({ x: 100, y: 100 }),
      markDeliveredBy: () => {},
      pulseNode: () => {},
      onCardsChanged: () => {},
    });
    const item = (id: string, pubkey: string, content: string): ShowItem => ({
      event: {
        id,
        pubkey,
        created_at: 1700000000,
        kind: 1,
        tags: [],
        content,
        sig: "sig",
      },
      deliveredBy: ["wss://relay.example.com"],
    });
    stage_.show(item("evt-keep", "pk-keep", "from someone I follow"));
    stage_.show(item("evt-drop", "pk-drop", "from a stranger passing by"));
    await waitFor(() => root.querySelectorAll(".card").length === 2);
    stage_.retainAuthors(new Set(["pk-keep"]));
    const bodies = () => [...root.querySelectorAll(".card .body")].map((b) => b.textContent ?? "");
    await waitFor(() => root.querySelectorAll(".card").length === 1);
    expect(bodies().join(" ")).toContain("from someone I follow");
    expect(stage_.totalCount()).toBe(1);
    stage_.retainAuthors(null);
    expect(root.querySelectorAll(".card").length).toBe(1);
  });
});

describe("CardStage unknown relay", () => {
  function setup() {
    const host = document.createElement("div");
    const root = host.attachShadow({ mode: "open" });
    root.innerHTML = `<div class="stage"><svg class="edges"></svg><div class="cards"></div></div>`;
    const stage = root.querySelector(".stage") as HTMLElement;
    const svg = root.querySelector("svg.edges") as unknown as SVGSVGElement;
    stage.getBoundingClientRect = () =>
      ({
        width: 960,
        height: 540,
        x: 0,
        y: 0,
        top: 0,
        left: 0,
        right: 960,
        bottom: 540,
        toJSON: () => ({}),
      }) as DOMRect;
    const origRect = HTMLElement.prototype.getBoundingClientRect;
    HTMLElement.prototype.getBoundingClientRect = function () {
      return {
        width: 220,
        height: 120,
        x: 300,
        y: 200,
        top: 200,
        left: 300,
        right: 520,
        bottom: 320,
        toJSON: () => ({}),
      } as DOMRect;
    };
    const sp = Object.getPrototypeOf(
      document.createElementNS("http://www.w3.org/2000/svg", "path"),
    ) as Record<string, unknown>;
    sp.getBBox = () => ({ x: 0, y: 0, width: 10, height: 10 });
    sp.getTotalLength = () => 100;
    sp.getPointAtLength = () => ({ x: 0, y: 0 });
    const profiles = {
      get: () => undefined,
      load: async () => null,
    } as unknown as ProfileStore;
    const aggregator = { drain: () => {} } as unknown as Aggregator;
    const stage_ = new CardStage({
      root,
      stage,
      svg,
      profiles,
      aggregator,
      authorRelays: () => null,
      ownRelays: () => new Set<string>(),
      nodeCenter: (url: string) => (url === "unknown" ? null : { x: 100, y: 100 }),
      markDeliveredBy: () => {},
      pulseNode: () => {},
      onCardsChanged: () => {},
    });
    return {
      root,
      svg,
      stage_,
      restore: () => {
        HTMLElement.prototype.getBoundingClientRect = origRect;
      },
    };
  }

  function item(id: string, deliveredBy: string[]): ShowItem {
    return {
      event: {
        id,
        pubkey: "pk-" + id,
        created_at: 1700000000,
        kind: 1,
        tags: [],
        content: "hello " + id,
        sig: "sig",
      },
      deliveredBy,
    };
  }

  it("shows a card with no edge and no count for an unknown-only delivery", async () => {
    const { root, svg, stage_, restore } = setup();
    try {
      stage_.show(item("evt-unknown", ["unknown"]));
      await waitFor(() => root.querySelector(".card") !== null);
      await sleep(800);
      expect(root.querySelector(".card footer span")?.textContent).toBe("");
      expect(svg.querySelectorAll("path").length).toBe(0);
    } finally {
      restore();
    }
  });

  it("counts and draws only the known relays of a mixed delivery", async () => {
    const { root, svg, stage_, restore } = setup();
    try {
      stage_.show(item("evt-mixed", ["unknown", "wss://r.example.com"]));
      await waitFor(() => root.querySelector(".card") !== null);
      await waitFor(() => svg.querySelectorAll("path").length === 1);
      expect(root.querySelector(".card footer span")?.textContent).toBe("found on 1 relay");
      expect(svg.querySelector("path")?.getAttribute("data-relay")).toBe("wss://r.example.com");
    } finally {
      restore();
    }
  }, 20000);
});

describe("CardStage resolved images", () => {
  it("loads the avatar and content images through the resolver", async () => {
    const host = document.createElement("div");
    const root = host.attachShadow({ mode: "open" });
    root.innerHTML = `<div class="stage"><svg class="edges"></svg><div class="cards"></div></div>`;
    const stage = root.querySelector(".stage") as HTMLElement;
    const svg = root.querySelector("svg.edges") as unknown as SVGSVGElement;
    stage.getBoundingClientRect = () =>
      ({
        width: 960,
        height: 540,
        x: 0,
        y: 0,
        top: 0,
        left: 0,
        right: 960,
        bottom: 540,
        toJSON: () => ({}),
      }) as DOMRect;
    const origRect = HTMLElement.prototype.getBoundingClientRect;
    HTMLElement.prototype.getBoundingClientRect = function () {
      return {
        width: 220,
        height: 120,
        x: 300,
        y: 200,
        top: 200,
        left: 300,
        right: 520,
        bottom: 320,
        toJSON: () => ({}),
      } as DOMRect;
    };
    const sp = Object.getPrototypeOf(
      document.createElementNS("http://www.w3.org/2000/svg", "path"),
    ) as Record<string, unknown>;
    sp.getBBox = () => ({ x: 0, y: 0, width: 10, height: 10 });
    sp.getTotalLength = () => 100;
    sp.getPointAtLength = () => ({ x: 0, y: 0 });
    try {
      const profiles = {
        get: () => ({ name: "alice", picture: "https://example.com/av.png" }),
        load: async () => null,
      } as unknown as ProfileStore;
      const aggregator = { drain: () => {} } as unknown as Aggregator;
      const seen: string[] = [];
      const stage_ = new CardStage({
        root,
        stage,
        svg,
        profiles,
        aggregator,
        authorRelays: () => null,
        ownRelays: () => new Set<string>(),
        nodeCenter: () => ({ x: 100, y: 100 }),
        markDeliveredBy: () => {},
        pulseNode: () => {},
        onCardsChanged: () => {},
        resolveImage: (url: string) => {
          seen.push(url);
          return Promise.resolve("blob:resolved");
        },
      });
      stage_.show({
        event: {
          id: "evt-img",
          pubkey: "pk-img",
          created_at: 1700000000,
          kind: 1,
          tags: [],
          content: "look https://example.com/pic.png",
          sig: "sig",
        },
        deliveredBy: ["wss://relay.example.com"],
      });
      await waitFor(() => root.querySelector(".imgthumb")?.getAttribute("src") === "blob:resolved");
      await waitFor(
        () => root.querySelector("ui-avatar img")?.getAttribute("src") === "blob:resolved",
      );
      expect(seen).toContain("https://example.com/pic.png");
      expect(seen).toContain("https://example.com/av.png");
    } finally {
      HTMLElement.prototype.getBoundingClientRect = origRect;
    }
  }, 20000);
});

describe("CardStage data saver", () => {
  it("fetches no images and shows emoji shortcodes as text", async () => {
    const host = document.createElement("div");
    const root = host.attachShadow({ mode: "open" });
    root.innerHTML = `<div class="stage"><svg class="edges"></svg><div class="cards"></div></div>`;
    const stage = root.querySelector(".stage") as HTMLElement;
    const svg = root.querySelector("svg.edges") as unknown as SVGSVGElement;
    stage.getBoundingClientRect = () =>
      ({
        width: 960,
        height: 540,
        x: 0,
        y: 0,
        top: 0,
        left: 0,
        right: 960,
        bottom: 540,
        toJSON: () => ({}),
      }) as DOMRect;
    const origRect = HTMLElement.prototype.getBoundingClientRect;
    HTMLElement.prototype.getBoundingClientRect = function () {
      return {
        width: 220,
        height: 120,
        x: 300,
        y: 200,
        top: 200,
        left: 300,
        right: 520,
        bottom: 320,
        toJSON: () => ({}),
      } as DOMRect;
    };
    const sp = Object.getPrototypeOf(
      document.createElementNS("http://www.w3.org/2000/svg", "path"),
    ) as Record<string, unknown>;
    sp.getBBox = () => ({ x: 0, y: 0, width: 10, height: 10 });
    sp.getTotalLength = () => 100;
    sp.getPointAtLength = () => ({ x: 0, y: 0 });
    try {
      const profiles = {
        get: () => ({ name: "alice", picture: "https://example.com/av.png" }),
        load: async () => null,
      } as unknown as ProfileStore;
      const aggregator = { drain: () => {} } as unknown as Aggregator;
      const seen: string[] = [];
      const stage_ = new CardStage({
        root,
        stage,
        svg,
        profiles,
        aggregator,
        authorRelays: () => null,
        ownRelays: () => new Set<string>(),
        nodeCenter: () => ({ x: 100, y: 100 }),
        markDeliveredBy: () => {},
        pulseNode: () => {},
        onCardsChanged: () => {},
        resolveImage: (url: string) => {
          seen.push(url);
          return Promise.resolve("blob:resolved");
        },
        dataSaver: () => true,
      });
      stage_.show({
        event: {
          id: "evt-saver",
          pubkey: "pk-saver",
          created_at: 1700000000,
          kind: 1,
          tags: [["emoji", "wave", "https://example.com/wave.png"]],
          content: "look https://example.com/pic.png :wave:",
          sig: "sig",
        },
        deliveredBy: ["wss://relay.example.com"],
      });
      await waitFor(() => root.querySelector(".card") !== null);
      expect(seen).toEqual([]);
      expect(root.querySelector(".imgthumb")).toBeNull();
      expect(root.querySelector(".bodyrow")).toBeNull();
      expect(root.querySelector("ui-avatar img")).toBeNull();
      expect(root.querySelector(".card .name")?.textContent).toBe("alice");
      expect(root.querySelector(".card .body")?.textContent).toContain(":wave:");
    } finally {
      HTMLElement.prototype.getBoundingClientRect = origRect;
    }
  }, 20000);
});

describe("CardStage declared (dotted) edges", () => {
  function setup(
    authorRelays: (pubkey: string) => ReadonlySet<string> | null,
    ownRelays: () => ReadonlySet<string>,
    nodeCenter: (url: string) => { x: number; y: number } | null = () => ({ x: 100, y: 100 }),
  ) {
    const host = document.createElement("div");
    const root = host.attachShadow({ mode: "open" });
    root.innerHTML = `<div class="stage"><svg class="edges"></svg><div class="cards"></div></div>`;
    const stage = root.querySelector(".stage") as HTMLElement;
    const svg = root.querySelector("svg.edges") as unknown as SVGSVGElement;
    stage.getBoundingClientRect = () =>
      ({
        width: 960,
        height: 540,
        x: 0,
        y: 0,
        top: 0,
        left: 0,
        right: 960,
        bottom: 540,
        toJSON: () => ({}),
      }) as DOMRect;
    const origRect = HTMLElement.prototype.getBoundingClientRect;
    HTMLElement.prototype.getBoundingClientRect = function () {
      return {
        width: 220,
        height: 120,
        x: 300,
        y: 200,
        top: 200,
        left: 300,
        right: 520,
        bottom: 320,
        toJSON: () => ({}),
      } as DOMRect;
    };
    const sp = Object.getPrototypeOf(
      document.createElementNS("http://www.w3.org/2000/svg", "path"),
    ) as Record<string, unknown>;
    sp.getBBox = () => ({ x: 0, y: 0, width: 10, height: 10 });
    sp.getTotalLength = () => 100;
    sp.getPointAtLength = () => ({ x: 0, y: 0 });
    const profiles = {
      get: () => undefined,
      load: async () => null,
    } as unknown as ProfileStore;
    const aggregator = { drain: () => {} } as unknown as Aggregator;
    const stage_ = new CardStage({
      root,
      stage,
      svg,
      profiles,
      aggregator,
      authorRelays,
      ownRelays,
      nodeCenter,
      markDeliveredBy: () => {},
      pulseNode: () => {},
      onCardsChanged: () => {},
    });
    return {
      root,
      stage_,
      restore: () => {
        HTMLElement.prototype.getBoundingClientRect = origRect;
      },
    };
  }

  const item = (id: string, pubkey: string, deliveredBy: string[]): ShowItem => ({
    event: {
      id,
      pubkey,
      created_at: 1700000000,
      kind: 1,
      tags: [],
      content: "hello",
      sig: "sig",
    },
    deliveredBy,
  });

  const A = "wss://a.example.com";
  const B = "wss://b.example.com";
  const C = "wss://c.example.com";

  it("draws a dotted edge to an author's own-set relay that did not deliver", async () => {
    const { root, stage_, restore } = setup(
      () => new Set([A, C]),
      () => new Set([A, B, C]),
    );
    try {
      stage_.show(item("evt-dotted", "pk-author", [A, B]));
      await waitFor(() => root.querySelectorAll("svg.edges path").length === 3);
      const a = root.querySelector(`path[data-relay="${A}"]`);
      const b = root.querySelector(`path[data-relay="${B}"]`);
      const c = root.querySelector(`path[data-relay="${C}"]`);
      expect(a?.classList.contains("dotted")).toBe(false);
      expect(b?.classList.contains("dotted")).toBe(false);
      expect(b?.classList.contains("weak")).toBe(true);
      expect(c?.classList.contains("dotted")).toBe(true);
    } finally {
      restore();
    }
  });

  it("draws no dotted edges when the author's list is unknown", async () => {
    const { root, stage_, restore } = setup(
      () => null,
      () => new Set([A, B, C]),
    );
    try {
      stage_.show(item("evt-nodotted", "pk-stranger", [A, B]));
      await waitFor(() => root.querySelectorAll("svg.edges path").length === 2);
      expect(root.querySelectorAll("svg.edges path.dotted").length).toBe(0);
    } finally {
      restore();
    }
  });

  it("adds dotted edges when the author's list arrives after the card", async () => {
    let list: ReadonlySet<string> | null = null;
    const { root, stage_, restore } = setup(
      () => list,
      () => new Set([A, C]),
    );
    try {
      stage_.show(item("evt-late", "pk-author", [A]));
      await waitFor(() => root.querySelectorAll("svg.edges path").length === 1);
      list = new Set([A, C]);
      stage_.authorListUpdated("pk-author");
      await waitFor(() => root.querySelectorAll("svg.edges path.dotted").length === 1);
      expect(root.querySelector(`path[data-relay="${C}"]`)?.classList.contains("dotted")).toBe(
        true,
      );
    } finally {
      restore();
    }
  });

  it("removes dotted edges and weak marks when the author's list becomes unknown", async () => {
    let list: ReadonlySet<string> | null = new Set([A, C]);
    const { root, stage_, restore } = setup(
      () => list,
      () => new Set([A, B, C]),
    );
    try {
      stage_.show(item("evt-stale", "pk-author", [A, B]));
      await waitFor(() => root.querySelectorAll("svg.edges path").length === 3);
      expect(root.querySelector(`path[data-relay="${B}"]`)?.classList.contains("weak")).toBe(true);
      expect(root.querySelector(`path[data-relay="${C}"]`)?.classList.contains("dotted")).toBe(
        true,
      );
      list = null;
      stage_.authorListUpdated("pk-author");
      await waitFor(() => root.querySelectorAll("svg.edges path").length === 2);
      expect(root.querySelectorAll("svg.edges path.dotted").length).toBe(0);
      expect(root.querySelectorAll("svg.edges path.weak").length).toBe(0);
    } finally {
      restore();
    }
  });

  it("drops only the dotted edge when the author's list shrinks", async () => {
    let list: ReadonlySet<string> | null = new Set([A, C]);
    const { root, stage_, restore } = setup(
      () => list,
      () => new Set([A, B, C]),
    );
    try {
      stage_.show(item("evt-list-shrink", "pk-author", [A, B]));
      await waitFor(() => root.querySelectorAll("svg.edges path").length === 3);
      list = new Set([A]);
      stage_.authorListUpdated("pk-author");
      await waitFor(() => root.querySelectorAll("svg.edges path").length === 2);
      expect(root.querySelectorAll("svg.edges path.dotted").length).toBe(0);
      expect(root.querySelector(`path[data-relay="${B}"]`)?.classList.contains("weak")).toBe(true);
    } finally {
      restore();
    }
  });

  it("re-evaluates the author's list when the viewer's own relays change", async () => {
    let list: ReadonlySet<string> | null = new Set([A, C]);
    let own: ReadonlySet<string> = new Set([A, B]);
    const { root, stage_, restore } = setup(
      () => list,
      () => own,
    );
    try {
      stage_.show(item("evt-own-reeval", "pk-author", [A, B]));
      await waitFor(() => root.querySelectorAll("svg.edges path").length === 2);
      expect(root.querySelector(`path[data-relay="${B}"]`)?.classList.contains("weak")).toBe(true);
      list = null;
      own = new Set([A, B, C]);
      stage_.ownRelaysChanged();
      await waitFor(() => root.querySelectorAll("svg.edges path.weak").length === 0);
      expect(root.querySelectorAll("svg.edges path").length).toBe(2);
      expect(root.querySelectorAll("svg.edges path.dotted").length).toBe(0);
    } finally {
      restore();
    }
  });

  it("re-evaluates the author's list when a late copy arrives", async () => {
    let list: ReadonlySet<string> | null = new Set([A]);
    const { root, stage_, restore } = setup(
      () => list,
      () => new Set([A, B]),
    );
    try {
      stage_.show(item("evt-late-reeval", "pk-author", [A]));
      await waitFor(() => root.querySelectorAll("svg.edges path").length === 1);
      list = null;
      stage_.extraCopy("evt-late-reeval", B);
      await waitFor(() => root.querySelectorAll("svg.edges path").length === 2);
      expect(root.querySelector(`path[data-relay="${B}"]`)?.classList.contains("weak")).toBe(false);
    } finally {
      restore();
    }
  });

  it("draws dotted edges on a late copy when the author's list became known", async () => {
    let list: ReadonlySet<string> | null = null;
    const { root, stage_, restore } = setup(
      () => list,
      () => new Set([A, B, C]),
    );
    try {
      stage_.show(item("evt-late-known", "pk-author", [A]));
      await waitFor(() => root.querySelectorAll("svg.edges path").length === 1);
      list = new Set([A, C]);
      stage_.extraCopy("evt-late-known", B);
      await waitFor(() => root.querySelectorAll("svg.edges path").length === 3);
      expect(root.querySelector(`path[data-relay="${B}"]`)?.classList.contains("weak")).toBe(true);
      expect(root.querySelector(`path[data-relay="${C}"]`)?.classList.contains("dotted")).toBe(
        true,
      );
    } finally {
      restore();
    }
  });

  it("upgrades a dotted edge to solid when the relay delivers late", async () => {
    const { root, stage_, restore } = setup(
      () => new Set([A, C]),
      () => new Set([A, C]),
    );
    try {
      stage_.show(item("evt-upgrade", "pk-author", [A]));
      await waitFor(() => root.querySelectorAll("svg.edges path.dotted").length === 1);
      stage_.extraCopy("evt-upgrade", C);
      await waitFor(
        () => root.querySelector(`path[data-relay="${C}"]`)?.classList.contains("dotted") === false,
      );
      expect(root.querySelectorAll(`path[data-relay="${C}"]`).length).toBe(1);
    } finally {
      restore();
    }
  });

  it("grows a dotted edge from the card before it settles", async () => {
    const { root, stage_, restore } = setup(
      () => new Set([A, C]),
      () => new Set([A, C]),
    );
    const realNow = performance.now.bind(performance);
    let now = realNow();
    performance.now = () => now;
    try {
      stage_.start();
      stage_.show(item("evt-grow", "pk-author", [A]));
      await waitFor(() => root.querySelectorAll("svg.edges path.dotted").length === 1);
      const path = root.querySelector("path.dotted") as unknown as SVGPathElement;
      const full = arcPath(410, 260, 100, 100);
      await waitFor(() => path.getAttribute("d") !== full);
      now += EDGE_DRAW_MS + 1;
      await waitFor(() => path.getAttribute("d") === full);
    } finally {
      performance.now = realNow;
      stage_.stop();
      restore();
    }
  });

  it("retracts a dotted edge toward the relay when the card exits", async () => {
    const { root, stage_, restore } = setup(
      () => new Set([A, C]),
      () => new Set([A, C]),
    );
    const realNow = performance.now.bind(performance);
    let now = realNow();
    performance.now = () => now;
    try {
      stage_.start();
      stage_.show(item("evt-retract", "pk-author", [A]));
      const full = arcPath(410, 260, 100, 100);
      await waitFor(() => root.querySelector("path.dotted") !== null);
      now += EDGE_DRAW_MS + 1;
      await waitFor(() => root.querySelector("path.dotted")?.getAttribute("d") === full);
      stage_.retainAuthors(new Set(["pk-other"]));
      await waitFor(() => root.querySelector(".card.gone") !== null);
      now += PACKET_MS / 2;
      await waitFor(() => {
        const p = root.querySelector("path.dotted");
        return p !== null && p.getAttribute("d") !== full;
      });
      await waitFor(() => {
        now += PACKET_MS;
        return root.querySelectorAll("path.dotted").length === 0;
      });
    } finally {
      performance.now = realNow;
      stage_.stop();
      restore();
    }
  }, 20000);

  it("draws the solid edge when the relay node appears later", async () => {
    let found = false;
    const { root, stage_, restore } = setup(
      () => new Set([A]),
      () => new Set([A]),
      () => (found ? { x: 100, y: 100 } : null),
    );
    try {
      stage_.show(item("evt-node-late", "pk-author", [A]));
      await waitFor(() => root.querySelector(".card") !== null);
      expect(root.querySelectorAll("svg.edges path").length).toBe(0);
      found = true;
      stage_.ownRelaysChanged();
      await waitFor(() => root.querySelectorAll("svg.edges path").length === 1);
      expect(root.querySelector(`path[data-relay="${A}"]`)?.classList.contains("dotted")).toBe(
        false,
      );
    } finally {
      restore();
    }
  });

  it("drops dotted edges when the relay leaves the viewer's own set", async () => {
    let own: ReadonlySet<string> = new Set([A, C]);
    const { root, stage_, restore } = setup(
      () => new Set([A, C]),
      () => own,
    );
    try {
      stage_.show(item("evt-shrink", "pk-author", [A]));
      await waitFor(() => root.querySelectorAll("svg.edges path.dotted").length === 1);
      own = new Set([A]);
      stage_.ownRelaysChanged();
      await waitFor(() => root.querySelectorAll("svg.edges path").length === 1);
      expect(root.querySelector(`path[data-relay="${C}"]`)).toBeNull();
    } finally {
      restore();
    }
  });
});

describe("imageBlock placeholder frame", () => {
  it("reserves the frame around the image from the start", () => {
    const block = imageBlock("https://example.com/pic.png");
    const frame = block.querySelector(".imgframe");
    expect(frame).not.toBeNull();
    const img = frame?.querySelector("img.imgthumb") as HTMLImageElement;
    expect(img).not.toBeNull();
    expect(img.loading).toBe("lazy");
    expect(img.decoding).toBe("async");
    expect(block.querySelector(".imgurl")).toBeNull();
  });

  it("marks the image ready when it loads", () => {
    const block = imageBlock("https://example.com/pic.png");
    const img = block.querySelector("img.imgthumb") as HTMLImageElement;
    img.dispatchEvent(new Event("load"));
    expect(img.classList.contains("ready")).toBe(true);
  });

  it("keeps the frame when the image fails", () => {
    const block = imageBlock("https://example.com/pic.png");
    expect(block.querySelector(".imgframe")).not.toBeNull();
    const img = block.querySelector("img.imgthumb") as HTMLImageElement;
    img.dispatchEvent(new Event("error"));
    expect(block.querySelector(".imgframe")).not.toBeNull();
  });

  it("keeps the frame when the resolver rejects", async () => {
    const block = imageBlock("https://example.com/pic.png", () => Promise.reject(new Error("no")));
    expect(block.querySelector(".imgframe")).not.toBeNull();
    await flush();
    expect(block.querySelector(".imgframe")).not.toBeNull();
  });
});

describe("CardStage custom emoji", () => {
  function setup(resolveImage?: (url: string) => Promise<string>) {
    const host = document.createElement("div");
    const root = host.attachShadow({ mode: "open" });
    root.innerHTML = `<div class="stage"><svg class="edges"></svg><div class="cards"></div></div>`;
    const stage = root.querySelector(".stage") as HTMLElement;
    const svg = root.querySelector("svg.edges") as unknown as SVGSVGElement;
    stage.getBoundingClientRect = () =>
      ({
        width: 960,
        height: 540,
        x: 0,
        y: 0,
        top: 0,
        left: 0,
        right: 960,
        bottom: 540,
        toJSON: () => ({}),
      }) as DOMRect;
    const origRect = HTMLElement.prototype.getBoundingClientRect;
    HTMLElement.prototype.getBoundingClientRect = function () {
      return {
        width: 220,
        height: 120,
        x: 300,
        y: 200,
        top: 200,
        left: 300,
        right: 520,
        bottom: 320,
        toJSON: () => ({}),
      } as DOMRect;
    };
    const sp = Object.getPrototypeOf(
      document.createElementNS("http://www.w3.org/2000/svg", "path"),
    ) as Record<string, unknown>;
    sp.getBBox = () => ({ x: 0, y: 0, width: 10, height: 10 });
    sp.getTotalLength = () => 100;
    sp.getPointAtLength = () => ({ x: 0, y: 0 });
    const profiles = {
      get: () => undefined,
      load: async () => null,
    } as unknown as ProfileStore;
    const aggregator = { drain: () => {} } as unknown as Aggregator;
    const stage_ = new CardStage({
      root,
      stage,
      svg,
      profiles,
      aggregator,
      authorRelays: () => null,
      ownRelays: () => new Set<string>(),
      nodeCenter: () => ({ x: 100, y: 100 }),
      markDeliveredBy: () => {},
      pulseNode: () => {},
      onCardsChanged: () => {},
      resolveImage,
    });
    return {
      root,
      stage_,
      restore: () => {
        HTMLElement.prototype.getBoundingClientRect = origRect;
      },
    };
  }

  it("renders a tagged shortcode as an inline image through the resolver", async () => {
    const { root, stage_, restore } = setup((url: string) => {
      expect(url).toBe("https://example.com/yabu.png");
      return Promise.resolve("blob:resolved");
    });
    try {
      stage_.show({
        event: {
          id: "evt-emoji",
          pubkey: "pk-emoji",
          created_at: 1700000000,
          kind: 1,
          tags: [["emoji", "yabu", "https://example.com/yabu.png"]],
          content: "hi :yabu: !",
          sig: "sig",
        },
        deliveredBy: ["wss://relay.example.com"],
      });
      await waitFor(() => root.querySelector("img.emoji")?.getAttribute("src") === "blob:resolved");
      const img = root.querySelector("img.emoji") as HTMLImageElement;
      expect(img.getAttribute("alt")).toBe(":yabu:");
      expect(root.querySelector(".body")?.textContent).toContain("hi  !");
    } finally {
      restore();
    }
  }, 20000);

  it("leaves an untagged shortcode as text", async () => {
    const { root, stage_, restore } = setup();
    try {
      stage_.show({
        event: {
          id: "evt-emoji-none",
          pubkey: "pk-emoji-none",
          created_at: 1700000000,
          kind: 1,
          tags: [],
          content: "hi :yabu: !",
          sig: "sig",
        },
        deliveredBy: ["wss://relay.example.com"],
      });
      await waitFor(() => root.querySelector(".card") !== null);
      expect(root.querySelector("img.emoji")).toBeNull();
      expect(root.querySelector(".body")?.textContent).toContain("hi :yabu: !");
    } finally {
      restore();
    }
  }, 20000);
});

describe("CardStage multi-image badge", () => {
  function setup() {
    const host = document.createElement("div");
    const root = host.attachShadow({ mode: "open" });
    root.innerHTML = `<div class="stage"><svg class="edges"></svg><div class="cards"></div></div>`;
    const stage = root.querySelector(".stage") as HTMLElement;
    const svg = root.querySelector("svg.edges") as unknown as SVGSVGElement;
    stage.getBoundingClientRect = () =>
      ({
        width: 960,
        height: 540,
        x: 0,
        y: 0,
        top: 0,
        left: 0,
        right: 960,
        bottom: 540,
        toJSON: () => ({}),
      }) as DOMRect;
    const origRect = HTMLElement.prototype.getBoundingClientRect;
    HTMLElement.prototype.getBoundingClientRect = function () {
      return {
        width: 220,
        height: 120,
        x: 300,
        y: 200,
        top: 200,
        left: 300,
        right: 520,
        bottom: 320,
        toJSON: () => ({}),
      } as DOMRect;
    };
    const sp = Object.getPrototypeOf(
      document.createElementNS("http://www.w3.org/2000/svg", "path"),
    ) as Record<string, unknown>;
    sp.getBBox = () => ({ x: 0, y: 0, width: 10, height: 10 });
    sp.getTotalLength = () => 100;
    sp.getPointAtLength = () => ({ x: 0, y: 0 });
    const profiles = {
      get: () => undefined,
      load: async () => null,
    } as unknown as ProfileStore;
    const aggregator = { drain: () => {} } as unknown as Aggregator;
    const stage_ = new CardStage({
      root,
      stage,
      svg,
      profiles,
      aggregator,
      authorRelays: () => null,
      ownRelays: () => new Set<string>(),
      nodeCenter: () => ({ x: 100, y: 100 }),
      markDeliveredBy: () => {},
      pulseNode: () => {},
      onCardsChanged: () => {},
    });
    return {
      root,
      stage_,
      restore: () => {
        HTMLElement.prototype.getBoundingClientRect = origRect;
      },
    };
  }

  function showWithImages(stage_: CardStage, id: string, urls: string[]) {
    stage_.show({
      event: {
        id,
        pubkey: `pk-${id}`,
        created_at: 1700000000,
        kind: 1,
        tags: [],
        content: urls.map((u) => `pic ${u}`).join(" "),
        sig: "sig",
      },
      deliveredBy: ["wss://relay.example.com"],
    });
  }

  it("shows only the first image with a +2 badge for three images", async () => {
    const { root, stage_, restore } = setup();
    try {
      showWithImages(stage_, "evt-img3", [
        "https://example.com/1.png",
        "https://example.com/2.png",
        "https://example.com/3.png",
      ]);
      await waitFor(() => root.querySelector(".imgwrap") !== null);
      expect(root.querySelectorAll(".imgwrap")).toHaveLength(1);
      expect(root.querySelector(".imgurl")).toBeNull();
      expect(root.querySelector(".imgbadge")?.textContent).toBe("+2");
    } finally {
      restore();
    }
  }, 20000);

  it("caps the badge at +9↑ for eleven images", async () => {
    const { root, stage_, restore } = setup();
    try {
      showWithImages(
        stage_,
        "evt-img11",
        Array.from({ length: 11 }, (_, i) => `https://example.com/${i + 1}.png`),
      );
      await waitFor(() => root.querySelector(".imgwrap") !== null);
      expect(root.querySelectorAll(".imgwrap")).toHaveLength(1);
      expect(root.querySelector(".imgbadge")?.textContent).toBe("+9↑");
    } finally {
      restore();
    }
  }, 20000);

  it("shows no badge for a single image", async () => {
    const { root, stage_, restore } = setup();
    try {
      showWithImages(stage_, "evt-img1", ["https://example.com/1.png"]);
      await waitFor(() => root.querySelector(".imgwrap") !== null);
      expect(root.querySelector(".imgbadge")).toBeNull();
    } finally {
      restore();
    }
  }, 20000);
});

describe("CardStage image zone", () => {
  it("puts the image beside the body text, outside the clamped text", async () => {
    const host = document.createElement("div");
    const root = host.attachShadow({ mode: "open" });
    root.innerHTML = `<div class="stage"><svg class="edges"></svg><div class="cards"></div></div>`;
    const stage = root.querySelector(".stage") as HTMLElement;
    const svg = root.querySelector("svg.edges") as unknown as SVGSVGElement;
    stage.getBoundingClientRect = () =>
      ({
        width: 960,
        height: 540,
        x: 0,
        y: 0,
        top: 0,
        left: 0,
        right: 960,
        bottom: 540,
        toJSON: () => ({}),
      }) as DOMRect;
    const profiles = {
      get: () => undefined,
      load: async () => null,
    } as unknown as ProfileStore;
    const aggregator = { drain: () => {} } as unknown as Aggregator;
    const stage_ = new CardStage({
      root,
      stage,
      svg,
      profiles,
      aggregator,
      authorRelays: () => null,
      ownRelays: () => new Set<string>(),
      nodeCenter: () => ({ x: 100, y: 100 }),
      markDeliveredBy: () => {},
      pulseNode: () => {},
      onCardsChanged: () => {},
    });
    stage_.show({
      event: {
        id: "evt-img-zone",
        pubkey: "pk-evt-img-zone",
        created_at: 1700000000,
        kind: 1,
        tags: [],
        content:
          "長い文章の後ろに画像がある投稿です。本文が何行あっても、画像は本文の下に確保したエリアに出ます。" +
          "これはその確認のための文章です。 https://example.com/1.png https://example.com/2.png",
        sig: "sig",
      },
      deliveredBy: ["wss://relay.example.com"],
    });
    await waitFor(() => root.querySelector(".imgwrap") !== null);
    expect(root.querySelector(".body .imgwrap")).toBeNull();
    const body = root.querySelector(".body") as HTMLElement;
    const wrap = root.querySelector(".imgwrap") as HTMLElement;
    expect(body.parentElement?.classList.contains("bodyrow")).toBe(true);
    expect(wrap.parentElement).toBe(body.parentElement);
    expect(root.querySelector(".imgbadge")?.textContent).toBe("+1");
  });
});

describe("CardStage image wait", () => {
  const makeStage = () => {
    const host = document.createElement("div");
    const root = host.attachShadow({ mode: "open" });
    root.innerHTML = `<div class="stage"><svg class="edges"></svg><div class="cards"></div></div>`;
    const stage = root.querySelector(".stage") as HTMLElement;
    const svg = root.querySelector("svg.edges") as unknown as SVGSVGElement;
    stage.getBoundingClientRect = () =>
      ({
        width: 960,
        height: 540,
        x: 0,
        y: 0,
        top: 0,
        left: 0,
        right: 960,
        bottom: 540,
        toJSON: () => ({}),
      }) as DOMRect;
    const profiles = {
      get: () => undefined,
      load: async () => null,
    } as unknown as ProfileStore;
    const aggregator = { drain: () => {} } as unknown as Aggregator;
    const cardStage = new CardStage({
      root,
      stage,
      svg,
      profiles,
      aggregator,
      authorRelays: () => null,
      ownRelays: () => new Set<string>(),
      nodeCenter: () => ({ x: 100, y: 100 }),
      markDeliveredBy: () => {},
      pulseNode: () => {},
      onCardsChanged: () => {},
    });
    return { root, cardStage };
  };
  const item = (id: string, content: string, tags: string[][] = []): ShowItem => ({
    event: {
      id,
      pubkey: `pk-${id}`,
      created_at: 1700000000,
      kind: 1,
      tags,
      content,
      sig: "sig",
    },
    deliveredBy: ["wss://relay.example.com"],
  });

  it("extends the hold by the time the image took to load", { timeout: 12000 }, async () => {
    const { root, cardStage } = makeStage();
    cardStage.show(item("evt-img-wait", "x https://example.com/a.png"));
    await waitFor(() => root.querySelector(".card") !== null);
    await sleep(700);
    root.querySelector("img.imgthumb")!.dispatchEvent(new Event("load"));
    await sleep(1800);
    expect(root.querySelector(".card.leaving")).toBeNull();
    await waitFor(() => root.querySelector(".card.leaving") !== null);
  });

  it("stops waiting at the cap when the image never loads", { timeout: 12000 }, async () => {
    const { root, cardStage } = makeStage();
    cardStage.show(item("evt-img-cap", "x https://example.com/a.png"));
    await waitFor(() => root.querySelector(".card") !== null);
    await sleep(2500);
    expect(root.querySelector(".card.leaving")).toBeNull();
    await waitFor(() => root.querySelector(".card.leaving") !== null);
  });

  it("extends the hold while a custom emoji loads", { timeout: 12000 }, async () => {
    const { root, cardStage } = makeStage();
    cardStage.show(
      item("evt-emoji-wait", "hi :yabu:", [["emoji", "yabu", "https://example.com/yabu.png"]]),
    );
    await waitFor(() => root.querySelector(".card") !== null);
    await sleep(700);
    root.querySelector("img.emoji")!.dispatchEvent(new Event("load"));
    await sleep(1800);
    expect(root.querySelector(".card.leaving")).toBeNull();
    await waitFor(() => root.querySelector(".card.leaving") !== null);
  });
});

describe("CardStage imeta", () => {
  const makeStage = (
    options: { dataSaver?: boolean; resolveImage?: (url: string) => Promise<string> } = {},
  ) => {
    const host = document.createElement("div");
    const root = host.attachShadow({ mode: "open" });
    root.innerHTML = `<div class="stage"><svg class="edges"></svg><div class="cards"></div></div>`;
    const stage = root.querySelector(".stage") as HTMLElement;
    const svg = root.querySelector("svg.edges") as unknown as SVGSVGElement;
    stage.getBoundingClientRect = () =>
      ({
        width: 960,
        height: 540,
        x: 0,
        y: 0,
        top: 0,
        left: 0,
        right: 960,
        bottom: 540,
        toJSON: () => ({}),
      }) as DOMRect;
    const profiles = {
      get: () => undefined,
      load: async () => null,
    } as unknown as ProfileStore;
    const aggregator = { drain: () => {} } as unknown as Aggregator;
    const cardStage = new CardStage({
      root,
      stage,
      svg,
      profiles,
      aggregator,
      authorRelays: () => null,
      ownRelays: () => new Set<string>(),
      nodeCenter: () => ({ x: 100, y: 100 }),
      markDeliveredBy: () => {},
      pulseNode: () => {},
      onCardsChanged: () => {},
      dataSaver: () => options.dataSaver ?? false,
      resolveImage: options.resolveImage,
    });
    return { root, cardStage };
  };
  const item = (
    id: string,
    tags: string[][],
    content = "pic https://example.com/a.png",
  ): ShowItem => ({
    event: {
      id,
      pubkey: `pk-${id}`,
      created_at: 1700000000,
      kind: 1,
      tags,
      content,
      sig: "sig",
    },
    deliveredBy: ["wss://relay.example.com"],
  });

  it("sizes the frame from the imeta dim", async () => {
    const { root, cardStage } = makeStage();
    cardStage.show(
      item("evt-imeta-dim", [["imeta", "url https://example.com/a.png", "dim 300x500"]]),
    );
    await waitFor(() => root.querySelector(".imgframe") !== null);
    const frame = root.querySelector(".imgframe") as HTMLElement;
    expect(frame.style.width).toBe("69px");
    expect(frame.style.aspectRatio).toBe("69 / 115");
    expect(frame.style.height).toBe("");
  });

  it("sets the imeta alt text", async () => {
    const { root, cardStage } = makeStage();
    cardStage.show(
      item("evt-imeta-alt", [["imeta", "url https://example.com/a.png", "alt a cat"]]),
    );
    await waitFor(() => root.querySelector("img.imgthumb") !== null);
    expect((root.querySelector("img.imgthumb") as HTMLImageElement).alt).toBe("a cat");
  });

  it("shows an image that only appears in imeta", async () => {
    const { root, cardStage } = makeStage();
    cardStage.show(
      item(
        "evt-imeta-only",
        [
          [
            "imeta",
            "url https://example.com/blob",
            "m image/png",
            "dim 300x500",
            "alt a cat",
            "fallback https://example.com/fallback.png",
          ],
        ],
        "pic",
      ),
    );
    await waitFor(() => root.querySelector("img.imgthumb") !== null);
    const img = root.querySelector("img.imgthumb") as HTMLImageElement;
    expect(img.src).toBe("https://example.com/blob");
    expect(img.alt).toBe("a cat");
    expect((root.querySelector(".imgframe") as HTMLElement).style.width).toBe("69px");
    img.dispatchEvent(new Event("error"));
    expect(img.src).toBe("https://example.com/fallback.png");
  });

  it("does not show a video that only appears in imeta", async () => {
    const { root, cardStage } = makeStage();
    cardStage.show(
      item(
        "evt-imeta-video-only",
        [
          [
            "imeta",
            "url https://example.com/movie.mp4",
            "m video/mp4",
            "image https://example.com/poster.png",
          ],
        ],
        "movie",
      ),
    );
    await waitFor(() => root.querySelector(".card") !== null);
    expect(root.querySelector("img.imgthumb")).toBeNull();
    expect(root.querySelector("video")).toBeNull();
    expect(root.querySelector(".body")?.textContent).toBe("movie");
  });

  it("counts imeta-only images in the badge and skips videos", async () => {
    const { root, cardStage } = makeStage();
    cardStage.show(
      item("evt-imeta-badge", [
        ["imeta", "url https://example.com/blob", "m image/webp"],
        ["imeta", "url https://example.com/movie.mp4", "m video/mp4"],
        ["imeta", "url https://example.com/extra.png"],
      ]),
    );
    await waitFor(() => root.querySelector("img.imgthumb") !== null);
    expect((root.querySelector("img.imgthumb") as HTMLImageElement).src).toBe(
      "https://example.com/a.png",
    );
    expect(root.querySelector(".imgbadge")?.textContent).toBe("+2");
  });

  it("shows the first imeta-only image with a badge for the rest", async () => {
    const { root, cardStage } = makeStage();
    cardStage.show(
      item(
        "evt-imeta-only-badge",
        [
          ["imeta", "url https://example.com/first", "m image/png"],
          ["imeta", "url https://example.com/movie.mp4", "m video/mp4"],
          ["imeta", "url https://example.com/second.png"],
        ],
        "pics",
      ),
    );
    await waitFor(() => root.querySelector("img.imgthumb") !== null);
    expect((root.querySelector("img.imgthumb") as HTMLImageElement).src).toBe(
      "https://example.com/first",
    );
    expect(root.querySelector(".imgbadge")?.textContent).toBe("+1");
  });

  it("shows a content imeta image without an extension once", async () => {
    const { root, cardStage } = makeStage();
    cardStage.show(
      item(
        "evt-imeta-content-blob",
        [["imeta", "url https://example.com/blob", "m image/png"]],
        "pic https://example.com/blob",
      ),
    );
    await waitFor(() => root.querySelector("img.imgthumb") !== null);
    expect((root.querySelector("img.imgthumb") as HTMLImageElement).src).toBe(
      "https://example.com/blob",
    );
    expect(root.querySelector(".body")?.textContent).toBe("pic ");
    expect(root.querySelector(".imgbadge")).toBeNull();
  });

  it("keeps a content imeta video as a shortened link", async () => {
    const { root, cardStage } = makeStage();
    cardStage.show(
      item("evt-imeta-content-video", [["imeta", "url https://example.com/a.png", "m video/mp4"]]),
    );
    await waitFor(() => root.querySelector(".card") !== null);
    expect(root.querySelector("img.imgthumb")).toBeNull();
    expect(root.querySelector(".body")?.textContent).toBe("pic example.com/a.png");
  });

  it("does not fetch an imeta-only image in data saver mode", async () => {
    const seen: string[] = [];
    const { root, cardStage } = makeStage({
      dataSaver: true,
      resolveImage: (url) => {
        seen.push(url);
        return Promise.resolve("blob:resolved");
      },
    });
    cardStage.show(
      item(
        "evt-imeta-only-data-saver",
        [["imeta", "url https://example.com/blob", "m image/png"]],
        "pic",
      ),
    );
    await waitFor(() => root.querySelector(".card") !== null);
    expect(root.querySelector("img.imgthumb")).toBeNull();
    expect(seen).toEqual([]);
  });

  it("does not show an imeta-only image behind a content warning", async () => {
    const { root, cardStage } = makeStage();
    cardStage.show(
      item(
        "evt-imeta-only-cw",
        [
          ["content-warning", "nudity"],
          ["imeta", "url https://example.com/blob", "m image/png"],
        ],
        "pic",
      ),
    );
    await waitFor(() => root.querySelector(".card") !== null);
    expect(root.querySelector("img.imgthumb")).toBeNull();
    expect(root.querySelector(".body")?.textContent).toContain("content-warning: nudity");
  });

  it("loads an imeta-only image through the resolver", async () => {
    const seen: string[] = [];
    const { root, cardStage } = makeStage({
      resolveImage: (url) => {
        seen.push(url);
        return Promise.resolve("blob:resolved");
      },
    });
    cardStage.show(
      item(
        "evt-imeta-only-resolved",
        [["imeta", "url https://example.com/blob", "m image/png"]],
        "pic",
      ),
    );
    await waitFor(
      () => root.querySelector("img.imgthumb")?.getAttribute("src") === "blob:resolved",
    );
    expect(seen).toEqual(["https://example.com/blob"]);
  });

  it("shows an imeta-only image with empty content and drops it when splatted", async () => {
    const { root, cardStage } = makeStage();
    cardStage.show(
      item("evt-imeta-only-empty", [["imeta", "url https://example.com/blob", "m image/png"]], ""),
    );
    await waitFor(() => root.querySelector("img.imgthumb") !== null);
    cardStage.splat("evt-imeta-only-empty", "pk-evt-imeta-only-empty");
    expect(root.querySelector("img.imgthumb")).toBeNull();
    expect(root.querySelector(".body")?.textContent).toContain("本人が墨塗りしました");
  });

  it("does not count the same body image twice in the badge", async () => {
    const { root, cardStage } = makeStage();
    cardStage.show(
      item(
        "evt-imeta-duplicate-body",
        [["imeta", "url https://example.com/a.png", "m image/png"]],
        "pic https://example.com/a.png https://example.com/a.png#part https://example.com/b.png",
      ),
    );
    await waitFor(() => root.querySelector("img.imgthumb") !== null);
    expect(root.querySelector(".imgbadge")?.textContent).toBe("+1");
  });

  it("does not double-count a canonical imeta match in the badge", async () => {
    const { root, cardStage } = makeStage();
    cardStage.show(
      item(
        "evt-imeta-canonical-badge",
        [["imeta", "url https://example.com/a.png", "m image/png", "alt a cat"]],
        "pic https://EXAMPLE.com/a.png#part",
      ),
    );
    await waitFor(() => root.querySelector("img.imgthumb") !== null);
    const img = root.querySelector("img.imgthumb") as HTMLImageElement;
    expect(img.alt).toBe("a cat");
    expect(root.querySelector(".imgbadge")).toBeNull();
    expect(root.querySelector(".body")?.textContent).toBe("pic ");
  });

  it("does not show an imeta image already shown as a custom emoji", async () => {
    const { root, cardStage } = makeStage();
    cardStage.show(
      item(
        "evt-imeta-emoji",
        [
          ["emoji", "cat", "https://EXAMPLE.com:443/cat.png#part"],
          ["imeta", "url https://example.com/cat.png", "m image/png"],
        ],
        "hi :cat:",
      ),
    );
    await waitFor(() => root.querySelector("img.emoji") !== null);
    expect(root.querySelector("img.imgthumb")).toBeNull();
  });

  it("shows an imeta image beside a different custom emoji", async () => {
    const { root, cardStage } = makeStage();
    cardStage.show(
      item(
        "evt-imeta-emoji-other",
        [
          ["emoji", "cat", "https://example.com/cat.png"],
          ["emoji", "bird", "https://example.com/blob"],
          ["imeta", "url https://example.com/blob", "m image/png"],
        ],
        "hi :cat:",
      ),
    );
    await waitFor(() => root.querySelector("img.imgthumb") !== null);
    expect(root.querySelector("img.emoji")).not.toBeNull();
    expect((root.querySelector("img.imgthumb") as HTMLImageElement).src).toBe(
      "https://example.com/blob",
    );
    expect(root.querySelector(".imgbadge")).toBeNull();
  });

  it("shows an imeta image beside a body video link", async () => {
    const { root, cardStage } = makeStage();
    cardStage.show(
      item(
        "evt-imeta-image-beside-video",
        [
          ["imeta", "url https://example.com/movie.mp4", "m video/mp4"],
          ["imeta", "url https://example.com/blob", "m image/png"],
        ],
        "movie https://example.com/movie.mp4",
      ),
    );
    await waitFor(() => root.querySelector("img.imgthumb") !== null);
    expect((root.querySelector("img.imgthumb") as HTMLImageElement).src).toBe(
      "https://example.com/blob",
    );
    expect(root.querySelector(".body")?.textContent).toBe("movie example.com/movie.mp4");
    expect(root.querySelector(".imgbadge")).toBeNull();
    expect(root.querySelector("video")).toBeNull();
  });

  it("fetches an imeta-only image from its canonical URL", async () => {
    const { root, cardStage } = makeStage();
    cardStage.show(
      item(
        "evt-imeta-only-canonical-src",
        [["imeta", "url HTTPS://EXAMPLE.com:443/blob?w=100#part", "m image/png"]],
        "pic",
      ),
    );
    await waitFor(() => root.querySelector("img.imgthumb") !== null);
    expect((root.querySelector("img.imgthumb") as HTMLImageElement).src).toBe(
      "https://example.com/blob?w=100",
    );
  });

  it("falls back to the imeta fallback url when the image fails", async () => {
    const { root, cardStage } = makeStage();
    cardStage.show(
      item("evt-imeta-fallback", [
        ["imeta", "url https://example.com/a.png", "fallback https://example.com/b.png"],
      ]),
    );
    await waitFor(() => root.querySelector("img.imgthumb") !== null);
    const img = root.querySelector("img.imgthumb") as HTMLImageElement;
    expect(img.src).toBe("https://example.com/a.png");
    img.dispatchEvent(new Event("error"));
    expect(img.src).toBe("https://example.com/b.png");
  });
});

describe("CardStage splat", () => {
  it("replaces the body with the splat label and drops the image", async () => {
    const host = document.createElement("div");
    const root = host.attachShadow({ mode: "open" });
    root.innerHTML = `<div class="stage"><svg class="edges"></svg><div class="cards"></div></div>`;
    const stage = root.querySelector(".stage") as HTMLElement;
    const svg = root.querySelector("svg.edges") as unknown as SVGSVGElement;
    stage.getBoundingClientRect = () =>
      ({
        width: 960,
        height: 540,
        x: 0,
        y: 0,
        top: 0,
        left: 0,
        right: 960,
        bottom: 540,
        toJSON: () => ({}),
      }) as DOMRect;
    const profiles = {
      get: () => undefined,
      load: async () => null,
    } as unknown as ProfileStore;
    const aggregator = { drain: () => {} } as unknown as Aggregator;
    const stage_ = new CardStage({
      root,
      stage,
      svg,
      profiles,
      aggregator,
      authorRelays: () => null,
      ownRelays: () => new Set<string>(),
      nodeCenter: () => ({ x: 100, y: 100 }),
      markDeliveredBy: () => {},
      pulseNode: () => {},
      onCardsChanged: () => {},
    });
    const item: ShowItem = {
      event: {
        id: "evt-splat",
        pubkey: "pk-splat",
        created_at: 1700000000,
        kind: 1,
        tags: [],
        content: "look https://example.com/a.png end",
        sig: "sig",
      },
      deliveredBy: ["wss://relay.example.com"],
    };
    stage_.show(item);
    await waitFor(() => root.querySelector(".card") !== null);
    expect(root.querySelector(".card .bodyrow")).not.toBeNull();
    stage_.splat("evt-splat", "pk-other");
    expect(root.querySelector(".card .body")?.textContent).toContain("look");
    stage_.splat("evt-splat", "pk-splat");
    const body = root.querySelector(".card .body");
    expect(body?.textContent).toContain("本人が墨塗りしました");
    expect(body?.classList.contains("splat")).toBe(true);
    expect(body?.querySelector(".splaticon")).not.toBeNull();
    expect(root.querySelector(".card .bodyrow")).toBeNull();
    stage_.splat("evt-splat", "pk-splat");
    expect(root.querySelector(".card .body")?.textContent).toContain("本人が墨塗りしました");
  });
});

describe("CardStage quote badge and URL shortening", () => {
  function setup() {
    const host = document.createElement("div");
    const root = host.attachShadow({ mode: "open" });
    root.innerHTML = `<div class="stage"><svg class="edges"></svg><div class="cards"></div></div>`;
    const stage = root.querySelector(".stage") as HTMLElement;
    const svg = root.querySelector("svg.edges") as unknown as SVGSVGElement;
    stage.getBoundingClientRect = () =>
      ({
        width: 960,
        height: 540,
        x: 0,
        y: 0,
        top: 0,
        left: 0,
        right: 960,
        bottom: 540,
        toJSON: () => ({}),
      }) as DOMRect;
    const profiles = {
      get: () => undefined,
      load: async () => null,
    } as unknown as ProfileStore;
    const aggregator = { drain: () => {} } as unknown as Aggregator;
    const stage_ = new CardStage({
      root,
      stage,
      svg,
      profiles,
      aggregator,
      authorRelays: () => null,
      ownRelays: () => new Set<string>(),
      nodeCenter: () => ({ x: 100, y: 100 }),
      markDeliveredBy: () => {},
      pulseNode: () => {},
      onCardsChanged: () => {},
    });
    return { root, stage_ };
  }
  let seq = 0;
  function item(content: string, tags: string[][] = []): ShowItem {
    seq++;
    return {
      event: {
        id: `evt-quote-${seq}`,
        pubkey: "pk-quote",
        created_at: 1700000000,
        kind: 1,
        tags,
        content,
        sig: "sig",
      },
      deliveredBy: ["wss://relay.example.com"],
    };
  }

  it("shows a quote badge and strips the URI from the body", async () => {
    const { root, stage_ } = setup();
    stage_.show(item(`look nostr:${noteEncode("a".repeat(64))} this`));
    await waitFor(() => root.querySelector(".card") !== null);
    const body = root.querySelector(".card .body");
    expect(body?.textContent).not.toContain("note1");
    expect(body?.textContent).toContain("look");
    const badge = root.querySelector(".card .quotebadge");
    expect(badge).not.toBeNull();
    expect(badge?.textContent).toContain("引用あり");
    const nodes = [...(body?.childNodes ?? [])];
    const at = nodes.findIndex((n) => (n as HTMLElement).classList?.contains("quotebadge"));
    expect(at).toBeGreaterThan(0);
    expect(nodes[at - 1]?.textContent).toContain("look");
    expect(nodes[at + 1]?.textContent).toContain("this");
  });

  it("shows a long URL shortened in the body, not in full", async () => {
    const { root, stage_ } = setup();
    const url = `https://example.com/${"a".repeat(100)}`;
    stage_.show(item(`see ${url} ok`));
    await waitFor(() => root.querySelector(".card") !== null);
    const body = root.querySelector(".card .body");
    expect(body?.textContent).toBe(`see example.com/${"a".repeat(19)}… ok`);
  });

  it("shortens a URL in the content-warning reason too", async () => {
    const { root, stage_ } = setup();
    stage_.show(
      item("hidden", [["content-warning", `see https://user:pass@example.com/${"a".repeat(100)}`]]),
    );
    await waitFor(() => root.querySelector(".card") !== null);
    const body = root.querySelector(".card .body");
    expect(body?.textContent).toBe(`⚠ content-warning: see example.com/${"a".repeat(19)}…`);
  });

  it("shows the content-warning reason when the content is empty", async () => {
    const { root, stage_ } = setup();
    stage_.show(item("", [["content-warning", "spoilers"]]));
    await waitFor(() => root.querySelector(".card") !== null);
    const body = root.querySelector(".card .body");
    expect(body?.textContent).toBe("⚠ content-warning: spoilers");
    expect(body?.classList.contains("cw")).toBe(true);
  });

  it("shows a bare content-warning label when the reason is empty", async () => {
    const { root, stage_ } = setup();
    stage_.show(item("hidden", [["content-warning"]]));
    await waitFor(() => root.querySelector(".card") !== null);
    expect(root.querySelector(".card .body")?.textContent).toBe("⚠ content-warning");
  });

  it("places one badge only when a q tag accompanies the URI", async () => {
    const { root, stage_ } = setup();
    stage_.show(item(`look nostr:${noteEncode("a".repeat(64))} this`, [["q", "c".repeat(64)]]));
    await waitFor(() => root.querySelector(".card") !== null);
    expect(root.querySelectorAll(".card .quotebadge")).toHaveLength(1);
  });

  it("places a badge at each quoted URI", async () => {
    const { root, stage_ } = setup();
    stage_.show(
      item(`one nostr:${noteEncode("a".repeat(64))} two nostr:${noteEncode("b".repeat(64))} three`),
    );
    await waitFor(() => root.querySelector(".card") !== null);
    expect(root.querySelectorAll(".card .quotebadge")).toHaveLength(2);
  });

  it("shows the badge for a q tag without any URI in the text", async () => {
    const { root, stage_ } = setup();
    stage_.show(item("plain words only", [["q", "c".repeat(64)]]));
    await waitFor(() => root.querySelector(".card") !== null);
    expect(root.querySelector(".card .quotebadge")).not.toBeNull();
  });

  it("shows no badge when nothing is quoted", async () => {
    const { root, stage_ } = setup();
    stage_.show(item("plain words only"));
    await waitFor(() => root.querySelector(".card") !== null);
    expect(root.querySelector(".card .quotebadge")).toBeNull();
  });
});

describe("CardStage reactions", () => {
  function setup(dataSaver = false) {
    const host = document.createElement("div");
    const root = host.attachShadow({ mode: "open" });
    root.innerHTML = `<div class="stage"><svg class="edges"></svg><div class="cards"></div></div>`;
    const stage = root.querySelector(".stage") as HTMLElement;
    const svg = root.querySelector("svg.edges") as unknown as SVGSVGElement;
    const rect = (width: number, height: number) =>
      ({
        width,
        height,
        x: 0,
        y: 0,
        top: 0,
        left: 0,
        right: width,
        bottom: height,
        toJSON: () => ({}),
      }) as DOMRect;
    stage.getBoundingClientRect = () => rect(960, 540);
    const origRect = HTMLElement.prototype.getBoundingClientRect;
    HTMLElement.prototype.getBoundingClientRect = function () {
      return rect(220, 120);
    };
    const profiles = {
      get: () => undefined,
      load: async () => null,
    } as unknown as ProfileStore;
    const aggregator = { drain: () => {} } as unknown as Aggregator;
    const clicks: unknown[] = [];
    let changes = 0;
    const stage_ = new CardStage({
      root,
      stage,
      svg,
      profiles,
      aggregator,
      authorRelays: () => null,
      ownRelays: () => new Set<string>(),
      nodeCenter: () => ({ x: 100, y: 100 }),
      markDeliveredBy: () => {},
      pulseNode: () => {},
      onCardsChanged: () => changes++,
      onCardClick: (detail) => clicks.push(detail),
      dataSaver: () => dataSaver,
    });
    const show = (id: string, tags: string[][] = []) =>
      stage_.show({
        event: {
          id,
          pubkey: "b".repeat(64),
          created_at: 1700000000,
          kind: 1,
          tags,
          content: "hello",
          sig: "sig",
        },
        deliveredBy: ["wss://relay.example.com"],
      });
    const reaction = (id: string, target: string, content = "+", tags: string[][] = []) =>
      ({
        id,
        pubkey: "pk-reactor",
        created_at: 1700000001,
        kind: 7,
        tags: [["e", target], ...tags],
        content,
        sig: "sig",
      }) as never;
    const particles = () => root.querySelectorAll(".reaction-particle");
    return {
      root,
      stage_,
      show,
      reaction,
      particles,
      clicks,
      changes: () => changes,
      restore: () => {
        HTMLElement.prototype.getBoundingClientRect = origRect;
      },
    };
  }

  it("bursts a star silhouette for a plus reaction, once per reaction", async () => {
    const { stage_, show, reaction, particles, restore } = setup();
    show("evt-1");
    stage_.burstReaction("evt-1", reaction("r-1", "evt-1"));
    await sleep(500);
    expect(particles()).toHaveLength(1);
    expect(particles()[0].querySelector(".reaction-glyph")?.textContent).toBe("⭐");
    stage_.burstReaction("evt-1", reaction("r-1", "evt-1"));
    await sleep(500);
    expect(particles()).toHaveLength(1);
    restore();
  });

  it("bursts a custom emoji as a canvas silhouette", async () => {
    const { stage_, show, reaction, particles, restore } = setup();
    const origImage = globalThis.Image;
    const origGetContext = HTMLCanvasElement.prototype.getContext;
    const ops: string[] = [];
    class FakeImage {
      naturalWidth = 40;
      naturalHeight = 20;
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      set src(_url: string) {
        queueMicrotask(() => this.onload?.());
      }
    }
    globalThis.Image = FakeImage as never;
    HTMLCanvasElement.prototype.getContext = (() => ({
      drawImage: () => ops.push("draw"),
      fillRect: () => ops.push("fill"),
      set globalCompositeOperation(value: string) {
        ops.push(value);
      },
      set fillStyle(_value: string) {},
    })) as never;
    try {
      show("evt-custom");
      stage_.burstReaction(
        "evt-custom",
        reaction("r-custom", "evt-custom", ":squid:", [
          ["emoji", "squid", "https://example.com/squid.png"],
        ]),
      );
      await sleep(200);
      expect(particles()).toHaveLength(1);
      expect(particles()[0].querySelector("canvas.reaction-custom")).not.toBeNull();
      expect(ops).toEqual(["draw", "source-in", "fill"]);
    } finally {
      globalThis.Image = origImage;
      HTMLCanvasElement.prototype.getContext = origGetContext;
      restore();
    }
  });

  it("does not burst a square when a custom emoji fails to load", async () => {
    const { stage_, show, reaction, particles, restore } = setup();
    const origImage = globalThis.Image;
    class FakeImage {
      naturalWidth = 0;
      naturalHeight = 0;
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      set src(_url: string) {
        queueMicrotask(() => this.onerror?.());
      }
    }
    globalThis.Image = FakeImage as never;
    try {
      show("evt-custom-ng");
      stage_.burstReaction(
        "evt-custom-ng",
        reaction("r-custom-ng", "evt-custom-ng", ":squid:", [
          ["emoji", "squid", "https://example.com/squid.png"],
        ]),
      );
      await sleep(200);
      expect(particles()).toHaveLength(0);
    } finally {
      globalThis.Image = origImage;
      restore();
    }
  });

  it("extends the card by 3s on tap, once per card", { timeout: 12000 }, async () => {
    const { root, show, restore } = setup();
    show("evt-tap");
    await sleep(500);
    const card = root.querySelector(".card")!;
    card.dispatchEvent(new Event("pointerdown"));
    expect(card.classList.contains("extended")).toBe(true);
    card.dispatchEvent(new Event("pointerdown"));
    await sleep(3600);
    expect(root.querySelector(".card.leaving")).toBeNull();
    await waitFor(() => root.querySelector(".card.leaving") !== null);
    restore();
  });

  it("reports card clicks on every primary tap, but not after a splat", async () => {
    const { root, stage_, show, clicks, restore } = setup();
    try {
      const id = "a".repeat(64);
      show(id);
      await sleep(100);
      const card = root.querySelector(".card")!;
      card.dispatchEvent(new PointerEvent("pointerdown", { button: 0 }));
      card.dispatchEvent(new PointerEvent("pointerdown", { button: 2 }));
      card.dispatchEvent(new PointerEvent("pointerdown", { button: 0 }));
      expect(clicks).toHaveLength(2);
      const detail = clicks[0] as { nevent: string; event: { id: string; content: string } };
      expect(detail.nevent.startsWith("nevent1")).toBe(true);
      expect(detail.event).toMatchObject({ id, content: "hello" });
      stage_.splat(id, "b".repeat(64));
      card.dispatchEvent(new PointerEvent("pointerdown", { button: 0 }));
      expect(clicks).toHaveLength(2);
    } finally {
      restore();
    }
  });

  it("reports clicks on content-warning cards, but not while exiting", async () => {
    const cw = setup();
    try {
      cw.show("a".repeat(64), [["content-warning", "spoiler"]]);
      await sleep(100);
      cw.root.querySelector(".card")!.dispatchEvent(new PointerEvent("pointerdown", { button: 0 }));
      expect(cw.clicks).toHaveLength(1);
      expect((cw.clicks[0] as { event: { content: string } }).event.content).toBe("hello");
    } finally {
      cw.restore();
    }
    const exiting = setup();
    try {
      exiting.show("c".repeat(64));
      await waitFor(() => exiting.root.querySelector(".card.leaving") !== null);
      exiting.root
        .querySelector(".card")!
        .dispatchEvent(new PointerEvent("pointerdown", { button: 0 }));
      expect(exiting.clicks).toHaveLength(0);
    } finally {
      exiting.restore();
    }
  });

  it("lists displayed nevents including content-warning, excluding splatted and exiting", async () => {
    const { root, stage_, show, changes, restore } = setup();
    try {
      const cwId = "a".repeat(64);
      const plainId = "c".repeat(64);
      show(cwId, [["content-warning", "spoiler"]]);
      show(plainId);
      await sleep(100);
      const ids = () =>
        stage_.displayedNevents().map((nevent) => (decode(nevent).data as { id: string }).id);
      expect(ids()).toEqual([cwId, plainId]);
      expect(changes()).toBe(2);
      stage_.extraCopy(plainId, "wss://other.example.com");
      expect(changes()).toBe(3);
      const plain = stage_
        .displayedNevents()
        .map((nevent) => decode(nevent).data as { id: string; relays?: string[] })
        .find((data) => data.id === plainId);
      expect(plain?.relays).toEqual(["wss://relay.example.com", "wss://other.example.com"]);
      stage_.removeRelay("wss://relay.example.com");
      expect(changes()).toBe(4);
      expect(stage_.totalCount()).toBe(2);
      expect(root.querySelector(".card.leaving")).not.toBeNull();
      expect(ids()).toEqual([plainId]);
      const afterRemove = stage_
        .displayedNevents()
        .map((nevent) => decode(nevent).data as { id: string; relays?: string[] })
        .find((data) => data.id === plainId);
      expect(afterRemove?.relays).toEqual(["wss://other.example.com"]);
      stage_.splat(plainId, "b".repeat(64));
      expect(changes()).toBe(5);
      expect(ids()).toEqual([]);
      stage_.extraCopy(plainId, "wss://third.example.com");
      expect(changes()).toBe(5);
    } finally {
      restore();
    }
  });

  it("shows reactions on content-warning cards", async () => {
    const { stage_, show, reaction, particles, restore } = setup();
    show("evt-cw", [["content-warning", "spoiler"]]);
    stage_.burstReaction("evt-cw", reaction("r-cw", "evt-cw", "🔥"));
    await sleep(500);
    expect(particles()).toHaveLength(1);
    restore();
  });

  it("holds reactions arriving before the card shows and bursts them on show", async () => {
    const { stage_, show, reaction, particles, restore } = setup();
    stage_.burstReaction("evt-b", reaction("r-1", "evt-b"));
    stage_.burstReaction("evt-b", reaction("r-1", "evt-b"));
    stage_.burstReaction("evt-b", reaction("r-2", "evt-b"));
    expect(particles()).toHaveLength(0);
    show("evt-b");
    await sleep(800);
    expect(particles()).toHaveLength(2);
    restore();
  });

  it("does not burst on splatted cards or under data saver", async () => {
    const a = setup();
    a.show("evt-2");
    a.stage_.splat("evt-2", "b".repeat(64));
    a.stage_.burstReaction("evt-2", a.reaction("r-2", "evt-2"));
    a.stage_.scheduleReactions("evt-2", [a.reaction("r-3", "evt-2")]);
    await sleep(600);
    expect(a.particles()).toHaveLength(0);
    a.restore();
    const b = setup(true);
    b.show("evt-3");
    b.stage_.burstReaction("evt-3", b.reaction("r-4", "evt-3"));
    expect(b.particles()).toHaveLength(0);
    b.restore();
  });
});
