// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { type Aggregator } from "../core/aggregator";
import { type ProfileStore } from "../core/stores";
import { type ShowItem } from "../types";
import { CardStage } from "./cards";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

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
      nodeCenter: () => ({ x: 100, y: 100 }),
      markRelays: () => {},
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
      relays: ["wss://relay.example.com"],
    };
    stage_.show(item);
    expect(root.querySelector(".card")).toBeNull();
    window.setTimeout(() => {
      sized = true;
    }, 600);
    await waitFor(() => root.querySelector(".card") !== null);
    expect(root.querySelector(".card .body")?.textContent).toContain("hello");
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
      nodeCenter: () => ({ x: 100, y: 100 }),
      markRelays: () => {},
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
    relays: ["wss://a.example.com", "wss://b.example.com"],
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
      nodeCenter: () => ({ x: 100, y: 100 }),
      markRelays: () => {},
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
      relays: ["wss://relay.example.com"],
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
      nodeCenter: (url: string) => (url === "unknown" ? null : { x: 100, y: 100 }),
      markRelays: () => {},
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

  function item(id: string, relays: string[]): ShowItem {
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
      relays,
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
        nodeCenter: () => ({ x: 100, y: 100 }),
        markRelays: () => {},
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
        relays: ["wss://relay.example.com"],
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
