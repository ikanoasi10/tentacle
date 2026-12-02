// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { type Aggregator } from "../nostr/aggregator";
import { type ProfileStore } from "../nostr/stores";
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
