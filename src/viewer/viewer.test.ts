// @vitest-environment jsdom
import "fake-indexeddb/auto";
import { finalizeEvent, generateSecretKey, getPublicKey } from "nostr-tools/pure";
import { decode, npubEncode } from "nostr-tools/nip19";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { flush, sleep } from "../test-helpers";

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
  closes = 0;
  close() {
    this.closes++;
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

async function waitFor(cond: () => boolean, timeout = 9000): Promise<void> {
  const start = Date.now();
  while (!cond()) {
    if (Date.now() - start > timeout) throw new Error("waitFor timed out");
    await sleep(100);
  }
}

function captureErrors(fn: () => void): unknown[] {
  const errors: unknown[] = [];
  const handler = (e: ErrorEvent) => {
    errors.push(e.error ?? e.message);
    e.preventDefault();
  };
  window.addEventListener("error", handler);
  try {
    fn();
  } finally {
    window.removeEventListener("error", handler);
  }
  return errors;
}

HTMLElement.prototype.getBoundingClientRect = function () {
  const stage = this.classList?.contains("stage");
  const w = stage ? 960 : 120;
  const h = stage ? 540 : 48;
  return {
    width: w,
    height: h,
    x: 0,
    y: 0,
    top: 0,
    left: 0,
    right: w,
    bottom: h,
    toJSON: () => ({}),
  } as DOMRect;
};

const pathProto = Object.getPrototypeOf(
  document.createElementNS("http://www.w3.org/2000/svg", "path"),
) as unknown as Record<string, unknown>;
if (typeof pathProto.getTotalLength !== "function") pathProto.getTotalLength = () => 100;
if (typeof pathProto.getPointAtLength !== "function")
  pathProto.getPointAtLength = () => ({ x: 0, y: 0 });
if (typeof pathProto.getBBox !== "function")
  pathProto.getBBox = () => ({ x: 0, y: 0, width: 100, height: 100 });

interface Author {
  sk: Uint8Array;
  pk: string;
}

function makeAuthor(): Author {
  const sk = generateSecretKey();
  return { sk, pk: getPublicKey(sk) };
}

function signed(a: Author, kind: number, content: string, tags: string[][] = []) {
  return finalizeEvent({ kind, created_at: Math.floor(Date.now() / 1000), tags, content }, a.sk);
}

type ViewerEl = HTMLElement & {
  clearCache: () => Promise<void>;
  fetchReadRelays?: unknown;
  relayStatus?: unknown;
  relays?: unknown;
  customTheme?: unknown;
  relayPositions?: unknown;
  closeAbout?: unknown;
  applyPubkey?: unknown;
  clearLocalData?: unknown;
  setPubkey?: unknown;
  clearPubkey?: unknown;
  enableLogin?: unknown;
  addRelays?: unknown;
};

type HostEl = HTMLElement & {
  clearLocalData?: unknown;
  applyPubkey?: unknown;
};

function applyPubkey(el: HostEl, pubkey: string | null): void {
  hostInternal(el as never)?.applyPubkey(pubkey);
}

function clearLocalData(el: HostEl): Promise<void> {
  return hostInternal(el as never)?.clearLocalData() ?? Promise.resolve();
}

function innerViewer(el: HTMLElement): ViewerEl {
  return el.shadowRoot?.querySelector("tentacle-viewer") as ViewerEl;
}

function mergeShadow(el: HostEl): void {
  const root = el.shadowRoot as ShadowRoot;
  const query = root.querySelector.bind(root);
  const queryAll = root.querySelectorAll.bind(root);
  const viewerRoot = () => innerViewer(el)?.shadowRoot ?? null;
  root.querySelector = ((selector: string) =>
    query(selector) ?? viewerRoot()?.querySelector(selector) ?? null) as typeof root.querySelector;
  root.querySelectorAll = ((selector: string) => [
    ...queryAll(selector),
    ...(viewerRoot()?.querySelectorAll(selector) ?? []),
  ]) as unknown as typeof root.querySelectorAll;
}

function addRelayViaPanel(el: HostEl, url: string): void {
  const input = el.shadowRoot?.querySelector(".addbox input") as HTMLInputElement;
  input.value = url;
  input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter" }));
}

function removeRelayViaPanel(el: HostEl, url: string): void {
  const chip = el.shadowRoot?.querySelector(`.chip[data-url="${url}"]`);
  chip?.querySelector("ui-button")?.dispatchEvent(new Event("action"));
}

function seedRelays(urls: string[]) {
  const raw = localStorage.getItem("tentacle-settings");
  const saved = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
  localStorage.setItem(
    "tentacle-settings",
    JSON.stringify({
      positions: {},
      ...saved,
      relays: urls.map((url) => ({ url, on: true })),
    }),
  );
}

async function mount(relayCount = 1): Promise<{ el: HostEl; viewer: ViewerEl; sockets: FakeWS[] }> {
  const urls = Array.from({ length: relayCount }, (_, i) => `wss://r${i}.example.com`);
  if (relayCount) seedRelays(urls);
  const el = document.createElement("tentacle-host") as HostEl;
  el.setAttribute("lang", "ja");
  document.body.appendChild(el);
  await flush();
  mergeShadow(el);
  const sockets = relayCount ? FakeWS.instances.slice(-relayCount) : [];
  for (const ws of sockets) ws.open();
  return { el, viewer: innerViewer(el), sockets };
}

async function mountViewer(attrs: Record<string, string> = {}): Promise<ViewerEl> {
  const el = document.createElement("tentacle-viewer") as ViewerEl;
  for (const [name, value] of Object.entries(attrs)) el.setAttribute(name, value);
  document.body.appendChild(el);
  await flush();
  return el;
}

function cards(el: HTMLElement) {
  return el.shadowRoot?.querySelectorAll(".card") ?? [];
}

function edges(el: HTMLElement) {
  return el.shadowRoot?.querySelectorAll("svg.edges path[data-card]") ?? [];
}

function stageTheme(el: HTMLElement): string | null {
  const stage = el.shadowRoot?.querySelector(".themeroot") as HTMLElement | undefined;
  return stage?.getAttribute("data-theme") ?? null;
}

function hostStageTheme(el: HTMLElement): string | null {
  const stage = el.shadowRoot?.querySelector(".hoststage") as HTMLElement | undefined;
  return stage?.getAttribute("data-theme") ?? null;
}

afterEach(() => {
  vi.restoreAllMocks();
});

beforeEach(() => {
  FakeWS.instances = [];
  localStorage.clear();
  document.body.innerHTML = "";
  document.documentElement.lang = "ja";
  (globalThis as unknown as { WebSocket: unknown }).WebSocket = FakeWS;
  (globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  window.matchMedia = (q: string) =>
    ({
      matches: false,
      media: q,
      addEventListener() {},
      removeEventListener() {},
    }) as MediaQueryList;
});

import { DB_NAME, DB_VERSION } from "../constants";
import { t } from "../core/i18n";
import { installJsdomStubs } from "./test-stubs";

installJsdomStubs();

import { parsePubkey } from "../core/text";
import { defineHost, hostInternal } from "../host/host";
import { localSettingsStore } from "../host/settings";
import { browserRuntime, embedRuntime } from "./runtime";
import { defineViewer, viewerInternal, type TentacleViewer } from "./viewer";

defineViewer(browserRuntime);
defineViewer(embedRuntime, "tentacle-viewer-embed");
const officialLogin = { launch: vi.fn(), onLogout: vi.fn() };
const officialClear = vi.fn();
const pubkeyStore = {
  load() {
    try {
      return parsePubkey(localStorage.getItem("tentacle-pubkey") ?? "");
    } catch {
      return null;
    }
  },
  save(pubkey: string | null) {
    try {
      if (pubkey) localStorage.setItem("tentacle-pubkey", pubkey);
      else localStorage.removeItem("tentacle-pubkey");
    } catch (error) {
      console.warn(
        pubkey
          ? "tentacle-viewer: failed to save the login key"
          : "tentacle-viewer: failed to delete the saved login key",
        error,
      );
    }
  },
};
defineHost({
  settingsStore: localSettingsStore,
  hasStorage: true,
  syncClear: true,
  ownsShellCache: true,
  login: officialLogin,
  pubkeyStore,
  onClear: officialClear,
});
defineHost(
  { settingsStore: localSettingsStore, hasStorage: false, syncClear: true },
  undefined,
  "tentacle-host-nologin",
);
defineHost(
  {
    settingsStore: localSettingsStore,
    hasStorage: false,
    relayListOnly: true,
    buzzEnabled: false,
  },
  undefined,
  "tentacle-host-readonly",
);

async function mountHostTag(tag: string): Promise<HostEl> {
  const el = document.createElement(tag) as HostEl;
  el.setAttribute("lang", "ja");
  document.body.appendChild(el);
  await flush();
  mergeShadow(el);
  return el;
}

describe("TentacleViewer card lifecycle (characterization)", () => {
  it("opens and closes the about card from its button", async () => {
    const { el } = await mount(0);
    const btn = el.shadowRoot?.querySelector(".aboutbtn") as HTMLElement | null;
    expect(btn).not.toBeNull();
    btn?.click();
    const about = el.shadowRoot?.querySelector(".card.about");
    expect(about?.querySelector(".name")?.textContent).toBe("Tentacle");
    expect(about?.querySelector(".body")?.textContent).toContain("Licence: MIT");
    expect(about?.querySelector(".body")?.textContent).not.toContain("Version:");
    expect(el.shadowRoot?.querySelector("svg.edges path.aboutlink")).not.toBeNull();
    expect(btn?.textContent).toBe("×");
    expect(btn?.getAttribute("aria-label")).toBe("Tentacle についてを閉じる");
    expect(el.shadowRoot?.querySelector(".abouttip")?.textContent).toBe(
      "Tentacle についてを閉じる",
    );
    btn?.click();
    await waitFor(() => el.shadowRoot?.querySelector(".card.about") === null);
    expect(btn?.querySelector("svg")).not.toBeNull();
    expect(btn?.textContent).not.toContain("×");
    expect(btn?.getAttribute("aria-label")).toBe("Tentacle について");
    expect(el.shadowRoot?.querySelector(".abouttip")?.textContent).toBe("Tentacle について");
    expect(el.shadowRoot?.querySelector("svg.edges path.aboutlink")).toBeNull();
  }, 20000);

  it("opens the licenses panel from the about card and closes it with the card", async () => {
    const { el } = await mount(0);
    const btn = el.shadowRoot?.querySelector(".aboutbtn") as HTMLElement | null;
    btn?.click();
    const row = el.shadowRoot?.querySelector(".card.about .licrow") as HTMLElement | null;
    expect(row).not.toBeNull();
    expect(el.shadowRoot?.querySelector(".licpanel")).toBeNull();
    row?.click();
    await flush();
    const panel = el.shadowRoot?.querySelector(".licpanel") as HTMLElement | null;
    expect(panel).not.toBeNull();
    expect(panel?.hidden).toBe(false);
    expect(panel?.textContent).toContain("nostr-tools");
    row?.click();
    await flush();
    expect(panel?.hidden).toBe(true);
    row?.click();
    await flush();
    expect(panel?.hidden).toBe(false);
    btn?.click();
    expect(el.shadowRoot?.querySelector(".card.about.leaving")).not.toBeNull();
    row?.click();
    expect(el.shadowRoot?.querySelector(".licpanel")).toBeNull();
    await waitFor(() => el.shadowRoot?.querySelector(".card.about") === null);
    expect(el.shadowRoot?.querySelector(".licpanel")).toBeNull();
  }, 20000);

  it("recolors the lines and rotates hidden messages from the about avatar", async () => {
    const { el } = await mount(0);
    const btn = el.shadowRoot?.querySelector(".aboutbtn") as HTMLElement | null;
    btn?.click();
    const av = el.shadowRoot?.querySelector(".card.about ui-avatar") as HTMLElement | null;
    expect(av).not.toBeNull();
    av?.click();
    expect(el.shadowRoot?.querySelector(".stage")?.classList.contains("egg")).toBe(true);
    btn?.click();
    av?.click();
    expect(el.shadowRoot?.querySelector(".stage")?.classList.contains("egg")).toBe(true);
    await waitFor(() => el.shadowRoot?.querySelector(".card.about") === null);
    const hint = el.shadowRoot?.querySelector(".hint") as HTMLElement | null;
    expect(hint?.hidden).toBe(false);
    expect(t().loadingMessages).toContain(hint?.textContent);
    expect(localStorage.getItem("tentacle-settings") ?? "").not.toContain("egg");
    btn?.click();
    (el.shadowRoot?.querySelector(".card.about ui-avatar") as HTMLElement | null)?.click();
    btn?.click();
    await waitFor(() => el.shadowRoot?.querySelector(".card.about") === null);
    expect(el.shadowRoot?.querySelector(".stage")?.classList.contains("egg")).toBe(false);
    expect(t().loadingMessages).not.toContain(hint?.textContent);
  }, 20000);

  it("shows the brand on an empty embed stage and egg messages from about", async () => {
    const el = await mountViewer();
    const root = el.shadowRoot as ShadowRoot;
    expect(root.querySelector(".brand")?.textContent).toBe("Tentacle");
    expect(root.querySelector(".empty")?.classList.contains("hidden")).toBe(false);
    const hint = root.querySelector(".hint") as HTMLElement;
    expect(hint.hidden).toBe(true);
    const btn = root.querySelector(".aboutbtn") as HTMLElement;
    btn.click();
    (root.querySelector(".card.about ui-avatar") as HTMLElement).click();
    btn.click();
    await waitFor(() => root.querySelector(".card.about") === null);
    expect(hint.hidden).toBe(false);
    expect(t().loadingMessages).toContain(hint.textContent);
    btn.click();
    (root.querySelector(".card.about ui-avatar") as HTMLElement).click();
    btn.click();
    await waitFor(() => root.querySelector(".card.about") === null);
    expect(hint.hidden).toBe(true);
    el.remove();
  }, 20000);

  it("hides the empty brand once a card is shown on an embed", async () => {
    const el = await mountViewer({ relays: "wss://r0.example.com" });
    const root = el.shadowRoot as ShadowRoot;
    expect(root.querySelector(".empty")?.classList.contains("hidden")).toBe(false);
    const ws = FakeWS.instances.at(-1) as FakeWS;
    ws.open();
    const a = makeAuthor();
    ws.push(["EVENT", "tentacle-main", signed(a, 1, "hello tentacle")]);
    await waitFor(() => cards(el).length === 1);
    expect(root.querySelector(".empty")?.classList.contains("hidden")).toBe(true);
    el.remove();
  }, 20000);

  it("closes the about card on an outside tap, not on a card tap", async () => {
    const { el } = await mount(0);
    const btn = el.shadowRoot?.querySelector(".aboutbtn") as HTMLElement | null;
    btn?.click();
    const about = el.shadowRoot?.querySelector(".card.about") as HTMLElement | null;
    expect(about).not.toBeNull();
    about?.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
    expect(el.shadowRoot?.querySelector(".card.about")).not.toBeNull();
    el.shadowRoot
      ?.querySelector(".stage")
      ?.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
    await waitFor(() => el.shadowRoot?.querySelector(".card.about") === null);
    btn?.click();
    expect(el.shadowRoot?.querySelector(".card.about")).not.toBeNull();
    el.shadowRoot
      ?.querySelector(".toolbar")
      ?.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, composed: true }));
    await waitFor(() => el.shadowRoot?.querySelector(".card.about") === null);
  }, 20000);

  it("shows a card with the post body and a one-relay footer", async () => {
    const a = makeAuthor();
    const { el, sockets } = await mount();
    sockets[0].push(["EVENT", "tentacle-main", signed(a, 1, "hello tentacle")]);
    await waitFor(() => cards(el).length === 1);
    const card = cards(el)[0];
    expect(card.textContent).toContain("hello tentacle");
    expect(card.querySelector("footer span")?.textContent).toBe("found on 1 relay");
    await waitFor(() => edges(el).length === 1);
  }, 20000);

  it("merges copies from two relays inside the aggregation window", async () => {
    const a = makeAuthor();
    const { el, sockets } = await mount(2);
    const ev = signed(a, 1, "from two relays");
    sockets[0].push(["EVENT", "tentacle-main", ev]);
    sockets[1].push(["EVENT", "tentacle-main", ev]);
    await waitFor(() => cards(el).length === 1);
    expect(cards(el)[0].querySelector("footer span")?.textContent).toBe("found on 2 relays");
    await waitFor(() => edges(el).length === 2);
  }, 20000);

  it("adds a line and updates the footer when a copy arrives after display", async () => {
    const a = makeAuthor();
    const { el, sockets } = await mount(2);
    const ev = signed(a, 1, "late copy");
    sockets[0].push(["EVENT", "tentacle-main", ev]);
    await waitFor(() => cards(el).length === 1);
    await waitFor(() => edges(el).length === 1);
    sockets[1].push(["EVENT", "tentacle-main", ev]);
    await waitFor(() => edges(el).length === 2);
    expect(cards(el)[0].querySelector("footer span")?.textContent).toBe("found on 2 relays");
  }, 20000);

  it("swaps in the profile name when kind:0 arrives", async () => {
    const a = makeAuthor();
    const { el, sockets } = await mount();
    sockets[0].push(["EVENT", "tentacle-main", signed(a, 1, "who am i")]);
    await waitFor(() => cards(el).length === 1);
    const name = () => cards(el)[0].querySelector(".name")?.textContent ?? "";
    expect(name()).toContain("npub1");
    sockets[0].push(["EVENT", "tentacle-prof-0", signed(a, 0, JSON.stringify({ name: "Alice" }))]);
    await waitFor(() => name() === "Alice");
  }, 20000);

  it("shows the content-warning reason instead of the body", async () => {
    const a = makeAuthor();
    const { el, sockets } = await mount();
    sockets[0].push([
      "EVENT",
      "tentacle-main",
      signed(a, 1, "secret body", [["content-warning", "spoilers"]]),
    ]);
    await waitFor(() => cards(el).length === 1);
    const body = cards(el)[0].querySelector(".body");
    expect(body?.textContent).toContain("content-warning: spoilers");
    expect(body?.textContent).not.toContain("secret body");
  }, 20000);

  it("shows the content-warning reason when the content is empty", async () => {
    const a = makeAuthor();
    const { el, sockets } = await mount();
    sockets[0].push([
      "EVENT",
      "tentacle-main",
      signed(a, 1, "", [["content-warning", "spoilers"]]),
    ]);
    await waitFor(() => cards(el).length === 1);
    expect(cards(el)[0].querySelector(".body")?.textContent).toBe("⚠ content-warning: spoilers");
  }, 20000);

  it("renders an image URL as a thumbnail block", async () => {
    const a = makeAuthor();
    const { el, sockets } = await mount();
    sockets[0].push(["EVENT", "tentacle-main", signed(a, 1, "look https://example.com/cat.png")]);
    await waitFor(() => cards(el).length === 1);
    const img = cards(el)[0].querySelector("img");
    expect(img?.getAttribute("src")).toBe("https://example.com/cat.png");
  }, 20000);

  it("renders a mention as an accent @name span", async () => {
    const a = makeAuthor();
    const b = makeAuthor();
    const { el, sockets } = await mount();
    sockets[0].push(["EVENT", "tentacle-main", signed(a, 1, `hi nostr:${npubEncode(b.pk)}`)]);
    await waitFor(() => cards(el).length === 1);
    const mention = cards(el)[0].querySelector(".mention");
    expect(mention?.textContent).toMatch(/^@npub1/);
  }, 20000);

  it("removes the card after its hold time expires", async () => {
    const a = makeAuthor();
    const { el, sockets } = await mount();
    sockets[0].push(["EVENT", "tentacle-main", signed(a, 1, "hi")]);
    await waitFor(() => cards(el).length === 1);
    await waitFor(() => cards(el).length === 0, 12000);
  }, 25000);

  it("exits a card at once when its only relay is removed", async () => {
    const a = makeAuthor();
    const { el, sockets } = await mount();
    sockets[0].push([
      "EVENT",
      "tentacle-main",
      signed(a, 1, "a much longer post that would normally stay on screen for a while"),
    ]);
    await waitFor(() => cards(el).length === 1);
    removeRelayViaPanel(el, "wss://r0.example.com");
    await waitFor(() => cards(el).length === 0, 6000);
  }, 20000);
});

describe("TentacleViewer profile revalidation", () => {
  it("refetches a cached profile once per session on first sight", async () => {
    const a = makeAuthor();
    const first = await mount();
    first.sockets[0].push(["EVENT", "tentacle-main", signed(a, 1, "first post")]);
    first.sockets[0].push([
      "EVENT",
      "tentacle-prof-0",
      signed(a, 0, JSON.stringify({ name: "Alice" })),
    ]);
    await waitFor(() => cards(first.el).length === 1);
    const name1 = () => cards(first.el)[0].querySelector(".name")?.textContent ?? "";
    await waitFor(() => name1() === "Alice");
    first.el.remove();

    const second = await mount();
    second.sockets[0].push(["EVENT", "tentacle-main", signed(a, 1, "second post")]);
    await waitFor(() => cards(second.el).length === 1);
    const name2 = () => cards(second.el)[0].querySelector(".name")?.textContent ?? "";
    await waitFor(() => name2() === "Alice");

    const newerProfile = finalizeEvent(
      {
        kind: 0,
        created_at: Math.floor(Date.now() / 1000) + 3600,
        tags: [],
        content: JSON.stringify({ name: "Alicia" }),
      },
      a.sk,
    );
    const responded = new Set<FakeWS>();
    const oneShots = () =>
      FakeWS.instances.filter((ws) =>
        ws.sent.some((f) => f[0] === "REQ" && f[1] === "tentacle-oneshot"),
      );
    const driveOneShots = () => {
      FakeWS.instances.forEach((ws) => {
        if (responded.has(ws)) return;
        if (ws.readyState === 0) ws.open();
        const req = ws.sent.find((f) => f[0] === "REQ" && f[1] === "tentacle-oneshot");
        if (!req) return;
        responded.add(ws);
        const filter = req[2] as { kinds?: number[] };
        if (filter.kinds?.includes(10002)) {
          ws.push([
            "EVENT",
            "tentacle-oneshot",
            signed(a, 10002, "", [["r", "wss://r0.example.com"]]),
          ]);
        } else if (filter.kinds?.includes(0)) {
          ws.push(["EVENT", "tentacle-oneshot", newerProfile]);
        }
        ws.push(["EOSE", "tentacle-oneshot"]);
      });
    };
    await waitFor(() => {
      driveOneShots();
      return name2() === "Alicia";
    });

    const before = oneShots().length;
    second.sockets[0].push(["EVENT", "tentacle-main", signed(a, 1, "third post")]);
    await sleep(6000);
    driveOneShots();
    expect(oneShots().length).toBe(before);
  }, 20000);
});

describe("TentacleViewer author list freshness", () => {
  async function seedAuthor(
    a: Author,
    fetchedAt: number,
    name: string,
    listCreatedAt = Math.floor(fetchedAt / 1000),
    relays = ["wss://r0.example.com", "wss://r2.example.com"],
    profile = true,
  ) {
    const now = Date.now();
    await new Promise<void>((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains("profiles"))
          db.createObjectStore("profiles", { keyPath: "pubkey" });
        if (!db.objectStoreNames.contains("misses"))
          db.createObjectStore("misses", { keyPath: "pubkey" });
        if (!db.objectStoreNames.contains("lists"))
          db.createObjectStore("lists", { keyPath: "pubkey" });
      };
      req.onerror = () => reject(req.error);
      req.onsuccess = () => {
        const db = req.result;
        const tx = db.transaction(["profiles", "lists"], "readwrite");
        if (profile)
          tx.objectStore("profiles").put({
            pubkey: a.pk,
            name,
            createdAt: Math.floor(now / 1000),
            eventId: `prof-${name}`,
            fetchedAt: now,
          });
        tx.objectStore("lists").put({
          pubkey: a.pk,
          relays,
          createdAt: listCreatedAt,
          eventId: `list-${name}`,
          fetchedAt,
        });
        tx.oncomplete = () => {
          db.close();
          resolve();
        };
        tx.onerror = () => reject(tx.error);
      };
    });
  }

  function driveOneShots(
    mainSockets: FakeWS[],
    responded: Set<FakeWS>,
    listFor?: (filter: { kinds?: number[] }) => unknown,
  ) {
    FakeWS.instances
      .filter((ws) => !mainSockets.includes(ws))
      .forEach((ws) => {
        if (responded.has(ws)) return;
        if (ws.readyState === 0) ws.open();
        const req = ws.sent.find((f) => f[0] === "REQ" && f[1] === "tentacle-oneshot");
        if (!req) return;
        responded.add(ws);
        const ev = listFor?.(req[2] as { kinds?: number[] });
        if (ev) ws.push(["EVENT", "tentacle-oneshot", ev]);
        ws.push(["EOSE", "tentacle-oneshot"]);
      });
  }

  it("does not weaken lines for a list fetched over 7 days ago, but does for a fresh one", async () => {
    const stale = makeAuthor();
    const fresh = makeAuthor();
    const now = Date.now();
    const eightDays = 8 * 24 * 3600 * 1000;
    await seedAuthor(stale, now - eightDays, "Stale");
    await seedAuthor(fresh, now, "Fresh");
    const { el, sockets } = await mount(3);
    const body = "a post long enough to stay on screen while its lines are checked here";
    const firstStale = signed(stale, 1, body);
    const firstFresh = signed(fresh, 1, body);
    for (const ev of [firstStale, firstFresh]) {
      sockets[0].push(["EVENT", "tentacle-main", ev]);
      sockets[1].push(["EVENT", "tentacle-main", ev]);
    }
    await waitFor(() => cards(el).length === 2);
    await waitFor(() => FakeWS.instances.length > 3);
    const firstEdgesOf = (id: string) =>
      el.shadowRoot?.querySelectorAll(`svg.edges path[data-card="${id}"]`) ?? [];
    await waitFor(
      () =>
        [...firstEdgesOf(firstFresh.id)].filter((p) => p.classList.contains("weak")).length === 1 &&
        [...firstEdgesOf(firstFresh.id)].filter((p) => p.classList.contains("dotted")).length === 1,
    );
    expect(firstEdgesOf(firstStale.id).length).toBe(2);
    expect([...firstEdgesOf(firstStale.id)].filter((p) => p.classList.contains("weak"))).toEqual(
      [],
    );
    expect([...firstEdgesOf(firstStale.id)].filter((p) => p.classList.contains("dotted"))).toEqual(
      [],
    );
    const secondStale = signed(stale, 1, `${body} again`);
    const secondFresh = signed(fresh, 1, `${body} again`);
    for (const ev of [secondStale, secondFresh]) {
      sockets[0].push(["EVENT", "tentacle-main", ev]);
      sockets[1].push(["EVENT", "tentacle-main", ev]);
    }
    const edgesOf = (id: string) =>
      el.shadowRoot?.querySelectorAll(`svg.edges path[data-card="${id}"]`) ?? [];
    await waitFor(() => edgesOf(secondStale.id).length === 2);
    await waitFor(() => edgesOf(secondFresh.id).length === 3);
    expect([...edgesOf(secondStale.id)].filter((p) => p.classList.contains("weak"))).toEqual([]);
    expect([...edgesOf(secondStale.id)].filter((p) => p.classList.contains("dotted"))).toEqual([]);
    const freshWeak = [...edgesOf(secondFresh.id)].filter((p) => p.classList.contains("weak"));
    expect(freshWeak.length).toBe(1);
    expect(freshWeak[0].getAttribute("data-relay")).toBe("wss://r1.example.com");
    const freshDotted = [...edgesOf(secondFresh.id)].filter((p) => p.classList.contains("dotted"));
    expect(freshDotted.length).toBe(1);
    expect(freshDotted[0].getAttribute("data-relay")).toBe("wss://r2.example.com");
    const responded = new Set<FakeWS>();
    const drive = () =>
      driveOneShots(sockets, responded, (filter) =>
        filter.kinds?.includes(10002)
          ? signed(stale, 10002, "", [
              ["r", "wss://r0.example.com"],
              ["r", "wss://r2.example.com"],
            ])
          : undefined,
      );
    await waitFor(() => {
      drive();
      return edgesOf(secondStale.id).length === 3;
    });
    const revivedWeak = [...edgesOf(secondStale.id)].filter((p) => p.classList.contains("weak"));
    expect(revivedWeak.length).toBe(1);
    expect(revivedWeak[0].getAttribute("data-relay")).toBe("wss://r1.example.com");
    const revivedDotted = [...edgesOf(secondStale.id)].filter((p) =>
      p.classList.contains("dotted"),
    );
    expect(revivedDotted.length).toBe(1);
    expect(revivedDotted[0].getAttribute("data-relay")).toBe("wss://r2.example.com");
    await waitFor(() => {
      drive();
      return (
        responded.size >= 5 &&
        FakeWS.instances.filter((ws) => !sockets.includes(ws)).every((ws) => responded.has(ws))
      );
    });
  }, 20000);

  it("re-evaluates lines when a relay is removed after the list goes stale", async () => {
    const author = makeAuthor();
    const now = Date.now();
    await seedAuthor(author, now, "Removal", Math.floor(now / 1000), ["wss://r0.example.com"]);
    const { el, sockets } = await mount(3);
    const body = "a post long enough to stay on screen while its lines are checked here";
    const ev = signed(author, 1, body);
    sockets[0].push(["EVENT", "tentacle-main", ev]);
    sockets[1].push(["EVENT", "tentacle-main", ev]);
    const edgesOf = () =>
      el.shadowRoot?.querySelectorAll(`svg.edges path[data-card="${ev.id}"]`) ?? [];
    const responded = new Set<FakeWS>();
    await waitFor(() => {
      driveOneShots(sockets, responded);
      return [...edgesOf()].filter((p) => p.classList.contains("weak")).length === 1;
    });
    const realNow = Date.now.bind(Date);
    let offset = 0;
    const nowSpy = vi.spyOn(Date, "now").mockImplementation(() => realNow() + offset);
    try {
      offset = 8 * 24 * 3600 * 1000;
      removeRelayViaPanel(el, "wss://r2.example.com");
      await waitFor(() => [...edgesOf()].filter((p) => p.classList.contains("weak")).length === 0);
      expect(edgesOf().length).toBe(2);
    } finally {
      nowSpy.mockRestore();
    }
  }, 20000);

  it("clears lines again when the stored list reverts an older list from a relay", async () => {
    const author = makeAuthor();
    const now = Date.now();
    const eightDays = 8 * 24 * 3600 * 1000;
    await seedAuthor(
      author,
      now - eightDays,
      "Revert",
      Math.floor(now / 1000),
      ["wss://r0.example.com", "wss://r2.example.com"],
      false,
    );
    const { el, sockets } = await mount(3);
    const body = "a post long enough to stay on screen while its lines are checked here";
    const ev = signed(author, 1, body);
    sockets[0].push(["EVENT", "tentacle-main", ev]);
    sockets[1].push(["EVENT", "tentacle-main", ev]);
    const edgesOf = () =>
      el.shadowRoot?.querySelectorAll(`svg.edges path[data-card="${ev.id}"]`) ?? [];
    await waitFor(() => edgesOf().length === 2);
    expect([...edgesOf()].filter((p) => p.classList.contains("weak"))).toEqual([]);
    const olderList = finalizeEvent(
      {
        kind: 10002,
        created_at: Math.floor(now / 1000) - 3600,
        tags: [
          ["r", "wss://r0.example.com"],
          ["r", "wss://r2.example.com"],
        ],
        content: "",
      },
      author.sk,
    );
    sockets[0].push(["EVENT", "tentacle-main", olderList]);
    expect(edgesOf().length).toBe(3);
    expect([...edgesOf()].filter((p) => p.classList.contains("weak")).length).toBe(1);
    expect([...edgesOf()].filter((p) => p.classList.contains("dotted")).length).toBe(1);
    await waitFor(
      () =>
        edgesOf().length === 2 &&
        [...edgesOf()].filter((p) => p.classList.contains("weak")).length === 0 &&
        [...edgesOf()].filter((p) => p.classList.contains("dotted")).length === 0,
    );
  }, 20000);
});

describe("TentacleViewer node dragging", () => {
  function nodeEls(el: HTMLElement) {
    return el.shadowRoot?.querySelectorAll(".node") ?? [];
  }
  const pev = (type: string, pointerId: number, x = 0, y = 0) =>
    new PointerEvent(type, { pointerId, clientX: x, clientY: y, bubbles: true });

  it("drags two nodes independently under multi-touch", async () => {
    const { el } = await mount(2);
    const [a, b] = nodeEls(el) as unknown as [HTMLElement, HTMLElement];
    a.dispatchEvent(pev("pointerdown", 1));
    b.dispatchEvent(pev("pointerdown", 2));
    const bLeft = b.style.left;
    const bTop = b.style.top;
    window.dispatchEvent(pev("pointermove", 1, 192, 108));
    expect(a.style.left).toBe("192px");
    expect(a.style.top).toBe("108px");
    expect(b.style.left).toBe(bLeft);
    expect(b.style.top).toBe(bTop);
    window.dispatchEvent(pev("pointermove", 2, 768, 432));
    expect(b.style.left).toBe("768px");
    expect(b.style.top).toBe("432px");
    expect(a.style.left).toBe("192px");
    window.dispatchEvent(pev("pointerup", 1));
    window.dispatchEvent(pev("pointermove", 1, 0, 0));
    expect(a.style.left).toBe("192px");
    window.dispatchEvent(pev("pointermove", 2, 480, 270));
    expect(b.style.left).toBe("480px");
    window.dispatchEvent(pev("pointercancel", 2));
    window.dispatchEvent(pev("pointermove", 2, 0, 0));
    expect(b.style.left).toBe("480px");
  }, 20000);

  it("keeps the first pointer in control of a node", async () => {
    const { el } = await mount(1);
    const [a] = nodeEls(el) as unknown as [HTMLElement];
    a.dispatchEvent(pev("pointerdown", 1));
    a.dispatchEvent(pev("pointerdown", 2));
    window.dispatchEvent(pev("pointermove", 2, 768, 432));
    expect(a.style.left).not.toBe("768px");
    window.dispatchEvent(pev("pointermove", 1, 192, 108));
    expect(a.style.left).toBe("192px");
    window.dispatchEvent(pev("pointerup", 1));
    window.dispatchEvent(pev("pointermove", 1, 480, 270));
    expect(a.style.left).toBe("192px");
  }, 20000);
});

describe("TentacleViewer toolbar close glyphs", () => {
  function openchange(value: boolean) {
    return new CustomEvent("openchange", { detail: { value } });
  }

  function expectLabel(btn: HTMLElement, label: string, tipClass: string) {
    expect(btn.getAttribute("aria-label")).toBe(label);
    const root = btn.getRootNode() as ShadowRoot;
    expect(root.querySelector(`.${tipClass}`)?.textContent).toBe(label);
  }

  it("shows × on the relay button only while its popover is open", async () => {
    const { el } = await mount(0);
    const root = el.shadowRoot as ShadowRoot;
    const pop = root.querySelector(".toolbar ui-popover") as HTMLElement;
    const btn = pop.querySelector(".toolbtn") as HTMLElement;
    expect(btn.querySelector("svg")).not.toBeNull();
    expect(btn.textContent).not.toContain("×");
    expectLabel(btn, "リレー設定", "relaytip");
    pop.dispatchEvent(openchange(true));
    expect(btn.textContent).toBe("×");
    expectLabel(btn, "リレー設定を閉じる", "relaytip");
    pop.dispatchEvent(openchange(false));
    expect(btn.querySelector("svg")).not.toBeNull();
    expect(btn.textContent).not.toContain("×");
    expectLabel(btn, "リレー設定", "relaytip");
  });

  it("shows × on the theme button only while its popover is open", async () => {
    const { el } = await mount(0);
    const root = el.shadowRoot as ShadowRoot;
    const btn = root.querySelector(".themebtn") as HTMLElement;
    const pop = btn.closest("ui-popover") as HTMLElement;
    expect(btn.querySelector("svg")).not.toBeNull();
    expect(btn.textContent).not.toContain("×");
    expectLabel(btn, "テーマ", "themetip");
    pop.dispatchEvent(openchange(true));
    expect(btn.textContent).toBe("×");
    expectLabel(btn, "テーマを閉じる", "themetip");
    pop.dispatchEvent(openchange(false));
    expect(btn.querySelector("svg")).not.toBeNull();
    expect(btn.textContent).not.toContain("×");
    expectLabel(btn, "テーマ", "themetip");
  });

  it("labels the feed and clear buttons as close while their popovers are open", async () => {
    const { el } = await mount(0);
    const root = el.shadowRoot as ShadowRoot;
    for (const [selector, label, tipClass] of [
      [".feedbtn", "フィード", "feedtip"],
      [".bombbtn", "キャッシュ消去", "bombtip"],
    ] as const) {
      const btn = root.querySelector(selector) as HTMLElement;
      const pop = btn.closest("ui-popover") as HTMLElement;
      expectLabel(btn, label, tipClass);
      pop.dispatchEvent(openchange(true));
      expect(btn.textContent).toBe("×");
      expectLabel(btn, `${label}を閉じる`, tipClass);
      pop.dispatchEvent(openchange(false));
      expect(btn.querySelector("svg")).not.toBeNull();
      expect(btn.textContent).not.toContain("×");
      expectLabel(btn, label, tipClass);
    }
  });
});

describe("TentacleViewer follow feed", () => {
  it("subscribes with authors from the pubkey's kind:3 in follow mode", async () => {
    localStorage.setItem(
      "tentacle-settings",
      JSON.stringify({ relays: [], positions: {}, feed: "follow" }),
    );
    const me = makeAuthor();
    const other = makeAuthor();
    const { el, sockets } = await mount(1);
    const ws = sockets[0];
    expect(ws.sent.some((m) => m[0] === "REQ" && m[1] === "tentacle-main")).toBe(true);
    applyPubkey(el, me.pk);
    expect(ws.sent.some((m) => m[0] === "REQ" && m[1] === "tentacle-contacts")).toBe(true);
    ws.push(["EVENT", "tentacle-contacts", signed(me, 3, "", [["p", other.pk]])]);
    await waitFor(() => ws.sent.some((m) => m[0] === "REQ" && m[1] === "tentacle-main-0"));
    const req = ws.sent.find((m) => m[0] === "REQ" && m[1] === "tentacle-main-0");
    expect((req![2] as { authors: string[] }).authors).toEqual([other.pk, me.pk]);
    const saved = JSON.parse(localStorage.getItem("tentacle-settings") ?? "{}") as {
      pubkey?: string;
      followees?: string[];
    };
    expect(saved.pubkey).toBeUndefined();
    expect(saved.followees).toBeUndefined();
    expect(localStorage.getItem("tentacle-pubkey")).toBe(me.pk);
  });

  it("defers the card sweep on the first switch until kind:3 arrives", async () => {
    const me = makeAuthor();
    const followee = makeAuthor();
    const stranger = makeAuthor();
    const { el, sockets } = await mount(1);
    const ws = sockets[0];
    applyPubkey(el, me.pk);
    ws.push(["EVENT", "tentacle-main", signed(stranger, 1, "x".repeat(120))]);
    await waitFor(() => cards(el).length === 1);
    const seg = el.shadowRoot?.querySelector(".feedpanel ui-segmented-control") as unknown as {
      value: string;
      dispatchEvent: (e: Event) => boolean;
    };
    seg.value = "follow";
    seg.dispatchEvent(new Event("change"));
    await sleep(500);
    expect(cards(el).length).toBe(1);
    expect(el.shadowRoot?.querySelector(".card")?.classList.contains("leaving")).toBe(false);
    ws.push(["EVENT", "tentacle-contacts", signed(me, 3, "", [["p", followee.pk]])]);
    await waitFor(() => cards(el).length === 0);
  }, 20000);

  it("shows the feed button at the top left and switches modes", async () => {
    const { el } = await mount(1);
    const root = el.shadowRoot as ShadowRoot;
    const btn = root.querySelector(".feedbtn") as HTMLElement;
    expect(btn).not.toBeNull();
    const seg = root.querySelector(".feedpanel ui-segmented-control") as unknown as {
      value?: string;
    };
    expect(seg.value ?? "public").toBe("public");
  });
});

describe("host and viewer cache clear", () => {
  it("shows no bomb or chrome in the embedded viewer", async () => {
    const el = await mountViewer();
    expect(el.shadowRoot?.querySelector(".bombbtn")).toBeNull();
    expect(el.shadowRoot?.querySelector(".toolbar")).toBeNull();
    expect(el.shadowRoot?.querySelector(".feedbar")).toBeNull();
    expect(el.shadowRoot?.querySelector(".themebar")).toBeNull();
    expect(el.clearLocalData).toBeUndefined();
    el.remove();
  });

  it("lets the host clear local data through the public API", async () => {
    localStorage.setItem(
      "tentacle-settings",
      JSON.stringify({
        relays: [{ url: "wss://mine.example.com", on: true }],
        positions: {},
        theme: "dark",
      }),
    );
    localStorage.setItem("tentacle-pubkey", "a".repeat(64));
    localStorage.setItem("host-app-key", "keep-me");
    const { el, viewer } = await mount(0);
    const root = el.shadowRoot as ShadowRoot;
    expect(root.querySelectorAll(".node")).toHaveLength(1);
    expect(viewer.getAttribute("pubkey")).toBe("a".repeat(64));
    await clearLocalData(el);
    expect(localStorage.getItem("tentacle-settings")).toBeNull();
    expect(localStorage.getItem("tentacle-pubkey")).toBeNull();
    expect(localStorage.getItem("host-app-key")).toBe("keep-me");
    expect(viewer.getAttribute("pubkey")).toBeNull();
    expect(viewer.getAttribute("relays")).toBeNull();
    expect(root.querySelectorAll(".node")).toHaveLength(0);
    expect(root.querySelectorAll(".chip")).toHaveLength(0);
  });

  it("viewer clearCache keeps attribute relays and host settings", async () => {
    localStorage.setItem(
      "tentacle-settings",
      JSON.stringify({
        relays: [{ url: "wss://mine.example.com", on: true }],
        positions: {},
        theme: "dark",
      }),
    );
    localStorage.setItem("tentacle-pubkey", "b".repeat(64));
    const el = await mountViewer({ relays: "wss://host.example.com" });
    const root = el.shadowRoot as ShadowRoot;
    expect(root.querySelectorAll(".node")).toHaveLength(1);
    await el.clearCache();
    expect(localStorage.getItem("tentacle-settings")).not.toBeNull();
    expect(localStorage.getItem("tentacle-pubkey")).toBe("b".repeat(64));
    expect(el.getAttribute("relays")).toBe("wss://host.example.com");
    expect(root.querySelectorAll(".node")).toHaveLength(1);
    expect(root.querySelectorAll(".chip")).toHaveLength(0);
    expect(root.querySelector(".addbox")).toBeNull();
    expect(root.querySelector(".brand")?.textContent).toBe("Tentacle");
    expect((root.querySelector(".hint") as HTMLElement | null)?.hidden).toBe(true);
    expect(root.querySelector(".toolbar")).toBeNull();
    el.remove();
  });

  it("keeps the official key when a non-official clear arrives, and drops it on an official one", async () => {
    seedRelays(["wss://mine.example.com"]);
    localStorage.setItem("tentacle-pubkey", "a".repeat(64));
    const { el, viewer } = await mount(0);
    const root = el.shadowRoot as ShadowRoot;
    expect(root.querySelectorAll(".node")).toHaveLength(1);
    expect(viewer.getAttribute("pubkey")).toBe("a".repeat(64));
    officialClear.mockClear();
    const channel = new BroadcastChannel("tentacle-local-data");
    channel.postMessage({ type: "clear", official: false });
    await waitFor(() => root.querySelectorAll(".node").length === 0);
    expect(officialClear).not.toHaveBeenCalled();
    expect(viewer.getAttribute("pubkey")).toBe("a".repeat(64));
    expect(localStorage.getItem("tentacle-pubkey")).toBe("a".repeat(64));
    channel.postMessage({ type: "clear", official: true });
    await waitFor(() => officialClear.mock.calls.length > 0);
    await waitFor(() => viewer.getAttribute("pubkey") === null);
    expect(localStorage.getItem("tentacle-pubkey")).toBeNull();
    channel.close();
    el.remove();
  });

  it("clears the viewer cache before connection and while attributes are invalid", async () => {
    const el = document.createElement("tentacle-viewer") as ViewerEl;
    await expect(el.clearCache()).resolves.toBeUndefined();
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      el.setAttribute("theme", "bogus");
      document.body.appendChild(el);
      await flush();
      expect(el.shadowRoot?.innerHTML).toBe("");
      await expect(el.clearCache()).resolves.toBeUndefined();
      expect(el.shadowRoot?.innerHTML).toBe("");
      el.setAttribute("theme", "dark");
      await flush();
      expect(el.shadowRoot?.querySelector(".stage")).not.toBeNull();
      el.remove();
    } finally {
      error.mockRestore();
    }
  });

  it("does nothing for clear on inert viewer and host elements", async () => {
    const { el } = await mount(0);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const second = document.createElement("tentacle-viewer") as ViewerEl;
    document.body.appendChild(second);
    const secondHost = document.createElement("tentacle-host-nologin") as HostEl;
    document.body.appendChild(secondHost);
    await flush();
    localStorage.setItem("tentacle-settings", "{}");
    await second.clearCache();
    await clearLocalData(secondHost);
    expect(localStorage.getItem("tentacle-settings")).toBe("{}");
    expect(warn).toHaveBeenCalledTimes(2);
    expect(warn).toHaveBeenCalledWith(
      "tentacle-viewer: only one viewer per page; this element stays inert",
    );
    expect(warn).toHaveBeenCalledWith(
      "tentacle-host: only one host per page; this element stays inert",
    );
    warn.mockRestore();
    second.remove();
    secondHost.remove();
    el.remove();
  });

  it("clears all of Tentacle's own storage, once the guard delay has passed", async () => {
    localStorage.setItem(
      "tentacle-settings",
      JSON.stringify({ relays: [], positions: {}, theme: "dark" }),
    );
    localStorage.setItem("host-app-key", "keep-me");
    const { el } = await mount(1);
    const root = el.shadowRoot as ShadowRoot;
    expect(root.querySelectorAll(".node")).toHaveLength(1);
    expect(root.querySelectorAll(".chip")).toHaveLength(1);
    const pop = root.querySelector(".bombbar ui-popover") as HTMLElement;
    const armBtn = root.querySelector(".armbtn") as HTMLButtonElement;
    expect(armBtn).not.toBeNull();
    expect(armBtn.disabled).toBe(true);
    pop.dispatchEvent(new CustomEvent("openchange", { detail: { value: true } }));
    armBtn.click();
    await flush();
    expect(localStorage.getItem("tentacle-settings")).not.toBeNull();
    expect(root.querySelectorAll(".node")).toHaveLength(1);
    await waitFor(() => !armBtn.disabled);
    armBtn.click();
    await waitFor(() => localStorage.getItem("tentacle-settings") === null);
    await waitFor(() => root.querySelectorAll(".node").length === 0);
    expect(localStorage.getItem("host-app-key")).toBe("keep-me");
    expect(root.querySelectorAll(".node")).toHaveLength(0);
    expect(root.querySelectorAll(".chip")).toHaveLength(0);
    expect(root.querySelector(".hint")?.textContent).toContain("リレー");
    await waitFor(
      () => root.querySelector(".toolbar .toolbtn")?.getAttribute("aria-expanded") === "true",
    );
  }, 20000);

  it("clears the user's relays too, then guides back to relay settings", async () => {
    localStorage.setItem(
      "tentacle-settings",
      JSON.stringify({
        relays: [{ url: "wss://mine.example.com", on: true }],
        positions: { "wss://mine.example.com": { x: 1, y: 2 } },
        theme: "dark",
      }),
    );
    const { el } = await mount(0);
    const root = el.shadowRoot as ShadowRoot;
    expect(root.querySelectorAll(".node")).toHaveLength(1);
    const pop = root.querySelector(".bombbar ui-popover") as HTMLElement;
    const armBtn = root.querySelector(".armbtn") as HTMLButtonElement;
    pop.dispatchEvent(new CustomEvent("openchange", { detail: { value: true } }));
    await waitFor(() => !armBtn.disabled);
    armBtn.click();
    await waitFor(() => localStorage.getItem("tentacle-settings") === null);
    await waitFor(() => root.querySelectorAll(".node").length === 0);
    expect(root.querySelectorAll(".chip")).toHaveLength(0);
    expect(root.querySelector(".hint")?.textContent).toContain("リレー");
    await waitFor(
      () => root.querySelector(".toolbar .toolbtn")?.getAttribute("aria-expanded") === "true",
    );
  }, 20000);
});

describe("icon accessibility states", () => {
  it("labels the chip remove button with the relay host", async () => {
    const { el } = await mount(1);
    const root = el.shadowRoot as ShadowRoot;
    const btn = root.querySelector(".chip button") as HTMLButtonElement;
    expect(btn.getAttribute("aria-label")).toBe("リレーを削除: r0.example.com");
    expect(btn.hasAttribute("title")).toBe(false);
    const tips = [...root.querySelectorAll("ui-tooltip-content")].map((t) => t.textContent);
    expect(tips).toContain("リレーを削除: r0.example.com");
  });

  it("names the data saver switch and relay input", async () => {
    const { el } = await mount(1);
    const root = el.shadowRoot as ShadowRoot;
    const saver = root.querySelector(".saverbtn") as HTMLElement & { checked?: boolean };
    const labelId = saver.getAttribute("aria-labelledby");
    expect(labelId).toBeTruthy();
    expect(root.querySelector(`#${labelId}`)?.textContent).toContain("データセーバー");
    const noteId = saver.getAttribute("aria-describedby");
    expect(noteId).toBeTruthy();
    expect(root.querySelector(`#${noteId}`)?.textContent).toContain(
      "有効にすると、画像とリアクションを省略します",
    );
    const before = !!saver.checked;
    (root.querySelector(".saverlabel") as HTMLElement).click();
    await flush();
    expect(!!saver.checked).toBe(!before);
    const input = root.querySelector(".addbox input") as HTMLInputElement;
    expect(input.getAttribute("aria-label")).toBe("リレーを追加");
  });

  it("syncs aria-expanded on the relay popover button", async () => {
    const { el } = await mount(0);
    const root = el.shadowRoot as ShadowRoot;
    const btn = root.querySelector(".toolbar .toolbtn") as HTMLButtonElement;
    expect(btn.getAttribute("aria-expanded")).toBe("false");
    btn.click();
    await waitFor(() => btn.getAttribute("aria-expanded") === "true");
  });

  it("syncs aria-expanded on the about button", async () => {
    const { el } = await mount(0);
    const root = el.shadowRoot as ShadowRoot;
    const btn = root.querySelector(".aboutbtn") as HTMLButtonElement;
    expect(btn.getAttribute("aria-expanded")).toBe("false");
    btn.click();
    await waitFor(() => btn.getAttribute("aria-expanded") === "true");
    btn.click();
    await waitFor(() => btn.getAttribute("aria-expanded") === "false");
  });
});

describe("assembled controls against the SDK pattern checks", () => {
  it("feed segmented control follows the radio-group pattern", async () => {
    const { checkPattern, settle } = await import("@ui-sdk/core/testing");
    const { createFeedControl } = await import("../host/feed/feed.view");
    const view = createFeedControl();
    const host = document.createElement("div");
    host.append(view.seg);
    document.body.append(host);
    await settle();
    await checkPattern(view.seg, "radio-group");
    host.remove();
  });

  it("theme segmented control follows the radio-group pattern", async () => {
    const { checkPattern, settle } = await import("@ui-sdk/core/testing");
    const { createThemeControl } = await import("../host/theme/theme.view");
    const view = createThemeControl();
    const host = document.createElement("div");
    host.append(view.seg);
    document.body.append(host);
    await settle();
    await checkPattern(view.seg, "radio-group");
    host.remove();
  });
});

describe("icon button tooltips", () => {
  it("every corner button carries a ui-tooltip with its label and no title", async () => {
    const { el } = await mount();
    const root = el.shadowRoot!;
    const tips = [...root.querySelectorAll("ui-tooltip-content")].map((t) => t.textContent);
    expect(tips).toEqual(
      expect.arrayContaining(["リレー設定", "テーマ", "フィード", "Tentacle について"]),
    );
    for (const btn of root.querySelectorAll<HTMLButtonElement>(".toolbtn")) {
      expect(btn.getAttribute("aria-label")).toBeTruthy();
      expect(btn.hasAttribute("title")).toBe(false);
    }
  });

  it("segmented items and color rows carry ui-tooltips and no title remains", async () => {
    const { el } = await mount(1);
    const root = el.shadowRoot!;
    const tips = [...root.querySelectorAll("ui-tooltip-content")].map((t) => t.textContent);
    expect(tips).toEqual(
      expect.arrayContaining([
        "パブリック",
        "フォロー",
        "急上昇",
        "ライト",
        "ダーク",
        "デフォルト",
        "カスタム",
        "アクセント",
        "カード",
        "背景",
      ]),
    );
    expect(root.querySelector("[title]")).toBeNull();
  });

  it("tips stay hidden even when another rule sets display on them", async () => {
    const { el } = await mount();
    const root = el.shadowRoot!;
    root.adoptedStyleSheets = [];
    const style = document.createElement("style");
    style.textContent = ".tip { display:block }";
    root.appendChild(style);
    for (const tip of root.querySelectorAll("ui-tooltip-content")) {
      expect((tip as HTMLElement).hidden).toBe(true);
      expect(getComputedStyle(tip as HTMLElement).display).toBe("none");
    }
    style.remove();
  });
});

describe("icon button tooltips", () => {
  it("every corner button carries a ui-tooltip with its label and no title", async () => {
    const { el } = await mount();
    const root = el.shadowRoot!;
    const tips = [...root.querySelectorAll("ui-tooltip-content")].map((t) => t.textContent);
    expect(tips).toEqual(
      expect.arrayContaining(["リレー設定", "テーマ", "フィード", "Tentacle について"]),
    );
    for (const btn of root.querySelectorAll<HTMLButtonElement>(".toolbtn")) {
      expect(btn.getAttribute("aria-label")).toBeTruthy();
      expect(btn.hasAttribute("title")).toBe(false);
    }
  });
});
describe("one viewer per page", () => {
  it("a second viewer stays inert, and the slot frees when the first leaves", async () => {
    const { el } = await mount();
    expect(el.shadowRoot!.innerHTML).not.toBe("");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const socketsBefore = FakeWS.instances.length;
    const second = document.createElement("tentacle-viewer") as ViewerEl;
    second.setAttribute("relays", "wss://second.example.com");
    second.setAttribute("pubkey", "not-a-key");
    const events = vi.fn();
    second.addEventListener("tentacle-ready", events);
    document.body.appendChild(second);
    await flush();
    expect(second.shadowRoot!.innerHTML).toBe("");
    second.setAttribute("relays", "wss://x.example.com");
    second.setAttribute("pubkey", "also-not-a-key");
    expect(FakeWS.instances.length).toBe(socketsBefore);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledWith(
      "tentacle-viewer: only one viewer per page; this element stays inert",
    );
    expect(events).not.toHaveBeenCalled();
    el.remove();
    const third = await mount();
    expect(third.el.shadowRoot!.innerHTML).not.toBe("");
    expect(warn).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });
});

describe("removal during the initial events", () => {
  function countResizeObservers() {
    const counters = { created: 0, disconnected: 0 };
    (globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = class {
      constructor() {
        counters.created++;
      }
      observe() {}
      unobserve() {}
      disconnect() {
        counters.disconnected++;
      }
    };
    return counters;
  }

  async function removesOnInitialEvent(name: string) {
    const counters = countResizeObservers();
    const el = document.createElement("tentacle-viewer") as ViewerEl;
    el.setAttribute("relays", "wss://r0.example.com");
    const counts: number[] = [];
    el.addEventListener("tentacle-cards-change", (e) =>
      counts.push((e as CustomEvent<{ nevents: string[] }>).detail.nevents.length),
    );
    const onReady = vi.fn();
    viewerInternal(el as unknown as TentacleViewer)?.setHooks({ onReady });
    el.addEventListener(name, () => el.remove(), { once: true });
    document.body.appendChild(el);
    await flush();
    expect(el.isConnected).toBe(false);
    expect(onReady).not.toHaveBeenCalled();
    expect(counters.created).toBe(0);
    if (name === "tentacle-relay-status") {
      expect(counts).toEqual([]);
      expect(FakeWS.instances).toHaveLength(0);
    } else {
      expect(counts).toEqual([0]);
      expect(FakeWS.instances).toHaveLength(1);
      expect(FakeWS.instances[0].closes).toBe(1);
    }
    el.setAttribute("relays", "wss://other.example.com");
    await flush();
    expect(FakeWS.instances.filter((ws) => ws.url === "wss://other.example.com")).toEqual([]);
    const second = await mountViewer({ relays: "wss://second.example.com" });
    expect(second.shadowRoot?.querySelector(".stage")).not.toBeNull();
    expect(FakeWS.instances.at(-1)?.url).toBe("wss://second.example.com");
    second.remove();
    document.body.appendChild(el);
    await flush();
    expect(el.shadowRoot?.querySelector(".stage")).not.toBeNull();
    expect(FakeWS.instances.at(-1)?.url).toBe("wss://other.example.com");
    expect(onReady).toHaveBeenCalledTimes(1);
    expect(counters.created).toBe(2);
    el.remove();
    expect(counters.disconnected).toBe(2);
  }

  it("stays dead when a relay-status listener removes it on connect", async () => {
    await removesOnInitialEvent("tentacle-relay-status");
  });

  it("stays dead when a cards-change listener removes it on connect", async () => {
    await removesOnInitialEvent("tentacle-cards-change");
  });

  async function removesAndReappendsOnInitialEvent(name: string) {
    const counters = countResizeObservers();
    const el = document.createElement("tentacle-viewer") as ViewerEl;
    el.setAttribute("relays", "wss://r0.example.com");
    const counts: number[] = [];
    el.addEventListener("tentacle-cards-change", (e) =>
      counts.push((e as CustomEvent<{ nevents: string[] }>).detail.nevents.length),
    );
    const onReady = vi.fn();
    viewerInternal(el as unknown as TentacleViewer)?.setHooks({ onReady });
    el.addEventListener(
      name,
      () => {
        el.remove();
        document.body.appendChild(el);
      },
      { once: true },
    );
    document.body.appendChild(el);
    await flush();
    expect(el.isConnected).toBe(true);
    expect(el.shadowRoot?.querySelector(".stage")).not.toBeNull();
    expect(onReady).toHaveBeenCalledTimes(1);
    expect(counters.created).toBe(1);
    if (name === "tentacle-relay-status") {
      expect(counts).toEqual([0]);
      expect(FakeWS.instances).toHaveLength(1);
      expect(FakeWS.instances[0].closes).toBe(0);
    } else {
      expect(counts).toEqual([0, 0]);
      expect(FakeWS.instances).toHaveLength(2);
      expect(FakeWS.instances.map((ws) => ws.closes)).toEqual([1, 0]);
    }
    el.remove();
    expect(counters.disconnected).toBe(1);
  }

  it("connects once when a relay-status listener removes and reappends it", async () => {
    await removesAndReappendsOnInitialEvent("tentacle-relay-status");
  });

  it("connects once when a cards-change listener removes and reappends it", async () => {
    await removesAndReappendsOnInitialEvent("tentacle-cards-change");
  });

  it("stays dead when a relay-status listener removes it during a relays change", async () => {
    const el = await mountViewer({ relays: "wss://r0.example.com" });
    const counts: number[] = [];
    el.addEventListener("tentacle-cards-change", (e) =>
      counts.push((e as CustomEvent<{ nevents: string[] }>).detail.nevents.length),
    );
    el.addEventListener("tentacle-relay-status", () => el.remove(), { once: true });
    el.setAttribute("relays", "wss://r1.example.com");
    await flush();
    expect(el.isConnected).toBe(false);
    expect(counts).toEqual([]);
    expect(FakeWS.instances.map((ws) => ws.url)).toEqual(["wss://r0.example.com"]);
    expect(FakeWS.instances[0].closes).toBe(1);
    document.body.appendChild(el);
    await flush();
    expect(FakeWS.instances.at(-1)?.url).toBe("wss://r1.example.com");
    expect(counts).toEqual([0]);
    el.remove();
  });

  it("connects once when a relay-status listener removes and reappends it during a relays change", async () => {
    const counters = countResizeObservers();
    const el = await mountViewer({ relays: "wss://r0.example.com" });
    const counts: number[] = [];
    el.addEventListener("tentacle-cards-change", (e) =>
      counts.push((e as CustomEvent<{ nevents: string[] }>).detail.nevents.length),
    );
    const onReady = vi.fn();
    viewerInternal(el as unknown as TentacleViewer)?.setHooks({ onReady });
    el.addEventListener(
      "tentacle-relay-status",
      () => {
        el.remove();
        document.body.appendChild(el);
      },
      { once: true },
    );
    el.setAttribute("relays", "wss://r1.example.com");
    await flush();
    expect(el.isConnected).toBe(true);
    expect(counts).toEqual([0]);
    expect(onReady).toHaveBeenCalledTimes(1);
    expect(counters.created).toBe(2);
    expect(FakeWS.instances.map((ws) => ws.url)).toEqual([
      "wss://r0.example.com",
      "wss://r1.example.com",
    ]);
    el.remove();
    expect(counters.disconnected).toBe(2);
  });
});

describe("ui language", () => {
  async function mountLang(lang: string | null) {
    const el = document.createElement("tentacle-host") as HostEl;
    if (lang) el.setAttribute("lang", lang);
    document.body.appendChild(el);
    await flush();
    mergeShadow(el);
    return el;
  }

  it("shows English labels with lang=en", async () => {
    const el = await mountLang("en");
    const root = el.shadowRoot as ShadowRoot;
    expect(root.querySelector(".loginlabel")?.textContent).toBe("Easy add");
    expect(root.querySelector(".toolbar .toolbtn")?.getAttribute("aria-label")).toBe(
      "Relay settings",
    );
    expect(root.querySelector(".bombbtn")?.getAttribute("aria-label")).toBe("Clear cache");
    expect(innerViewer(el).getAttribute("lang")).toBe("en");
  });

  it("labels open panels as close in English", async () => {
    const el = await mountLang("en");
    const root = el.shadowRoot as ShadowRoot;
    for (const [selector, label, tipClass] of [
      [".toolbar .toolbtn", "Close Relay settings", "relaytip"],
      [".feedbtn", "Close Feed", "feedtip"],
      [".themebtn", "Close Theme", "themetip"],
      [".bombbtn", "Close Clear cache", "bombtip"],
    ] as const) {
      const btn = root.querySelector(selector) as HTMLElement;
      btn
        .closest("ui-popover")
        ?.dispatchEvent(new CustomEvent("openchange", { detail: { value: true } }));
      expect(btn.textContent).toBe("×");
      expect(btn.getAttribute("aria-label")).toBe(label);
      expect(root.querySelector(`.${tipClass}`)?.textContent).toBe(label);
    }
    const aboutBtn = root.querySelector(".aboutbtn") as HTMLElement;
    aboutBtn.click();
    expect(aboutBtn.textContent).toBe("×");
    expect(aboutBtn.getAttribute("aria-label")).toBe("Close About Tentacle");
    expect(root.querySelector(".abouttip")?.textContent).toBe("Close About Tentacle");
  });

  it("follows the page lang when the element has none", async () => {
    document.documentElement.lang = "en";
    const el = await mountLang(null);
    const root = el.shadowRoot as ShadowRoot;
    expect(root.querySelector(".loginlabel")?.textContent).toBe("Easy add");
  });

  it("shows Japanese labels with lang=ja", async () => {
    const el = await mountLang("ja");
    const root = el.shadowRoot as ShadowRoot;
    expect(root.querySelector(".loginlabel")?.textContent).toBe("らくらく追加");
    expect(root.querySelector(".toolbar .toolbtn")?.getAttribute("aria-label")).toBe("リレー設定");
  });
});

describe("TentacleViewer relay button attention", () => {
  function relayButton(el: HTMLElement) {
    return el.shadowRoot?.querySelector(".toolbar .toolbtn");
  }

  it("rings the relay button while no relay is configured", async () => {
    const { el } = await mount(0);
    expect(relayButton(el)?.classList.contains("attention")).toBe(true);
  });

  it("hides the ring while the relay popover is open", async () => {
    const { el } = await mount(0);
    const root = el.shadowRoot as ShadowRoot;
    const btn = root.querySelector(".toolbar .toolbtn") as HTMLElement;
    const pop = btn.closest("ui-popover") as HTMLElement;
    expect(btn.classList.contains("attention")).toBe(true);
    pop.dispatchEvent(new CustomEvent("openchange", { detail: { value: true } }));
    expect(btn.textContent).toBe("×");
    expect(btn.classList.contains("attention")).toBe(false);
    pop.dispatchEvent(new CustomEvent("openchange", { detail: { value: false } }));
    expect(btn.classList.contains("attention")).toBe(true);
  });

  it("drops the ring once a relay is added and restores it when all are removed", async () => {
    const { el } = await mount(0);
    addRelayViaPanel(el, "wss://r0.example.com");
    expect(relayButton(el)?.classList.contains("attention")).toBe(false);
    removeRelayViaPanel(el, "wss://r0.example.com");
    expect(relayButton(el)?.classList.contains("attention")).toBe(true);
  });
});

describe("dynamic viewer attributes", () => {
  it("replaces the relay set, empties on removal, and guards the same set", async () => {
    seedRelays(["wss://mine.example.com"]);
    const { el, viewer } = await mount(0);
    const root = el.shadowRoot as ShadowRoot;
    expect(root.querySelectorAll(".node")).toHaveLength(1);
    expect(root.querySelector(".addbox")).not.toBeNull();
    expect((root.querySelector(".import") as HTMLElement).hidden).toBe(false);
    expect(FakeWS.instances).toHaveLength(1);

    viewer.setAttribute("relays", "wss://host1.example.com wss://host2.example.com");
    await flush();
    expect(root.querySelectorAll(".node")).toHaveLength(2);
    expect(FakeWS.instances).toHaveLength(3);
    expect(root.querySelectorAll(".chip")).toHaveLength(1);
    expect(root.querySelector(".chip")?.textContent).toContain("mine.example.com");
    expect(root.querySelector(".addbox")).not.toBeNull();

    viewer.setAttribute("relays", "wss://host2.example.com/  host1.example.com");
    await flush();
    expect(FakeWS.instances).toHaveLength(3);
    expect(root.querySelectorAll(".node")).toHaveLength(2);

    viewer.removeAttribute("relays");
    await flush();
    expect(root.querySelectorAll(".node")).toHaveLength(0);
    expect(root.querySelector(".chip")?.textContent).toContain("mine.example.com");
    expect(FakeWS.instances).toHaveLength(3);

    el.remove();
    const { el: reloaded } = await mount(0);
    expect(reloaded.shadowRoot?.querySelectorAll(".node")).toHaveLength(1);
    expect(reloaded.shadowRoot?.querySelector(".chip")?.textContent).toContain("mine.example.com");
    expect(FakeWS.instances).toHaveLength(4);
    reloaded.remove();
  });

  it("reflects theme changes, and removal follows the system instead of saved settings", async () => {
    localStorage.setItem(
      "tentacle-settings",
      JSON.stringify({ relays: [], positions: {}, theme: "light" }),
    );
    const el = await mountViewer({ theme: "dark" });
    const stage = () => el.shadowRoot?.querySelector(".themeroot") as HTMLElement;
    expect(el.getAttribute("data-theme")).toBeNull();
    expect(stage().getAttribute("data-theme")).toBeNull();
    expect(el.shadowRoot?.querySelector(".themebar")).toBeNull();

    el.setAttribute("theme", " light ");
    await flush();
    expect(el.getAttribute("data-theme")).toBeNull();
    expect(stage().getAttribute("data-theme")).toBe("light");

    el.removeAttribute("theme");
    await flush();
    expect(stage().getAttribute("data-theme")).toBeNull();
    el.remove();

    const { el: host, viewer } = await mount(0);
    expect(host.getAttribute("data-theme")).toBeNull();
    expect(hostStageTheme(host)).toBe("light");
    expect(viewer.getAttribute("theme")).toBe("light");
    expect(viewer.getAttribute("data-theme")).toBeNull();
    expect(stageTheme(viewer)).toBe("light");
    expect(host.shadowRoot?.querySelector(".themebar")).not.toBeNull();
    viewer.setAttribute("theme", "dark");
    await flush();
    expect(stageTheme(viewer)).toBeNull();
    expect(hostStageTheme(host)).toBe("light");
    host.remove();
    const { el: reloaded, viewer: reloadedViewer } = await mount(0);
    expect(reloadedViewer.getAttribute("theme")).toBe("light");
    expect(stageTheme(reloadedViewer)).toBe("light");
    reloaded.remove();
  });

  it("splits relays on whitespace, so a URL containing a comma works", async () => {
    const el = await mountViewer({
      relays: "wss://comma.example.com/relay?a=1,2\twss://other.example.com",
    });
    expect(el.shadowRoot?.querySelectorAll(".node")).toHaveLength(2);
    expect(FakeWS.instances.map((ws) => ws.url)).toEqual([
      "wss://comma.example.com/relay?a=1,2",
      "wss://other.example.com",
    ]);
    el.remove();
  });

  it("hides for the old comma-separated relays form", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const el = await mountViewer({
        relays: "wss://a.example.com,wss://b.example.com",
      });
      expect(error).toHaveBeenCalledWith(expect.stringContaining("invalid relays"));
      expect(el.shadowRoot?.innerHTML).toBe("");
      expect(FakeWS.instances).toHaveLength(0);
      el.setAttribute("relays", "wss://a.example.com wss://b.example.com");
      await flush();
      expect(el.shadowRoot?.querySelectorAll(".node")).toHaveLength(2);
      el.remove();
    } finally {
      error.mockRestore();
    }
  });

  it("applies attribute changes made from an initial event listener", async () => {
    const el = document.createElement("tentacle-viewer") as ViewerEl;
    el.setAttribute("relays", "wss://r0.example.com");
    const onCards = () => {
      el.removeEventListener("tentacle-cards-change", onCards);
      el.setAttribute("relays", "wss://r1.example.com");
      el.setAttribute("theme", "light");
    };
    el.addEventListener("tentacle-cards-change", onCards);
    document.body.appendChild(el);
    await flush();
    expect(FakeWS.instances.map((ws) => ws.url)).toContain("wss://r1.example.com");
    expect(el.shadowRoot?.querySelectorAll(".node")).toHaveLength(1);
    expect(stageTheme(el)).toBe("light");
    el.remove();
  });

  it("hides when an initial event listener makes an attribute invalid", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const el = document.createElement("tentacle-viewer") as ViewerEl;
      el.setAttribute("relays", "wss://r0.example.com");
      const onStatus = () => {
        el.removeEventListener("tentacle-relay-status", onStatus);
        el.setAttribute("theme", "bogus");
      };
      el.addEventListener("tentacle-relay-status", onStatus);
      document.body.appendChild(el);
      await flush();
      expect(error).toHaveBeenCalledWith(expect.stringContaining("invalid theme"));
      expect(el.shadowRoot?.innerHTML).toBe("");
      el.setAttribute("theme", "dark");
      await flush();
      expect(el.shadowRoot?.querySelector(".stage")).not.toBeNull();
      el.remove();
    } finally {
      error.mockRestore();
    }
  });

  it("does not connect to lookup relays for an embedded follow feed without relays", async () => {
    const me = makeAuthor();
    const el = document.createElement("tentacle-viewer-embed") as ViewerEl;
    el.setAttribute("pubkey", me.pk);
    el.setAttribute("feed", " follow ");
    document.body.appendChild(el);
    await flush();
    await flush();
    expect(FakeWS.instances).toHaveLength(0);
    expect(el.shadowRoot?.querySelector(".stage")).not.toBeNull();
    el.remove();
  });

  it("logs a console error and hides the viewer for invalid relays, theme, feed, or custom-theme", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const el = await mountViewer({ relays: "wss://mine.example.com" });
      expect(el.shadowRoot?.querySelectorAll(".node")).toHaveLength(1);

      el.setAttribute("relays", "wss://ok.example.com https://bad.example.com");
      await flush();
      expect(error).toHaveBeenCalledWith(expect.stringContaining("invalid relays"));
      expect(el.shadowRoot?.innerHTML).toBe("");

      el.removeAttribute("relays");
      await flush();
      expect(el.shadowRoot?.querySelector(".stage")).not.toBeNull();
      expect(el.shadowRoot?.querySelectorAll(".node")).toHaveLength(0);
      expect(el.shadowRoot?.querySelector(".chip")).toBeNull();

      el.setAttribute("relays", "wss://mine.example.com");
      el.setAttribute("theme", "bogus");
      await flush();
      expect(error).toHaveBeenCalledWith(expect.stringContaining("invalid theme"));
      expect(el.shadowRoot?.innerHTML).toBe("");

      el.setAttribute("theme", "dark");
      await flush();
      expect(el.shadowRoot?.querySelectorAll(".node")).toHaveLength(1);
      expect(el.shadowRoot?.querySelector(".themebar")).toBeNull();

      el.setAttribute("feed", "bogus");
      await flush();
      expect(error).toHaveBeenCalledWith(expect.stringContaining("invalid feed"));
      expect(el.shadowRoot?.innerHTML).toBe("");

      el.setAttribute("feed", "public");
      await flush();
      expect(el.shadowRoot?.querySelectorAll(".node")).toHaveLength(1);

      el.setAttribute("custom-theme", "#fff,#202020,#3366cc");
      await flush();
      expect(error).toHaveBeenCalledWith(expect.stringContaining("invalid custom-theme"));
      expect(el.shadowRoot?.innerHTML).toBe("");

      el.removeAttribute("custom-theme");
      await flush();
      expect(el.shadowRoot?.querySelectorAll(".node")).toHaveLength(1);
      el.remove();
    } finally {
      error.mockRestore();
    }
  });

  it("stays hidden from connection until every invalid attribute is fixed", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const el = document.createElement("tentacle-viewer") as ViewerEl;
      el.setAttribute("relays", "https://bad.example.com");
      el.setAttribute("theme", "bogus");
      el.setAttribute("feed", "bogus");
      el.setAttribute("custom-theme", "not-a-theme");
      el.setAttribute("pubkey", "not-a-key");
      document.body.appendChild(el);
      await flush();
      expect(error).toHaveBeenCalledWith(
        expect.stringContaining("invalid relays, theme, feed, custom-theme, pubkey"),
      );
      expect(el.shadowRoot?.innerHTML).toBe("");
      expect(FakeWS.instances).toHaveLength(0);

      el.setAttribute("relays", "wss://host.example.com");
      await flush();
      expect(el.shadowRoot?.innerHTML).toBe("");
      expect(FakeWS.instances).toHaveLength(0);

      el.removeAttribute("theme");
      await flush();
      expect(el.shadowRoot?.innerHTML).toBe("");
      expect(FakeWS.instances).toHaveLength(0);

      el.removeAttribute("feed");
      await flush();
      expect(el.shadowRoot?.innerHTML).toBe("");
      expect(FakeWS.instances).toHaveLength(0);

      el.removeAttribute("custom-theme");
      await flush();
      expect(el.shadowRoot?.innerHTML).toBe("");
      expect(FakeWS.instances).toHaveLength(0);

      el.removeAttribute("pubkey");
      await flush();
      expect(el.shadowRoot?.querySelectorAll(".node")).toHaveLength(1);
      expect(FakeWS.instances).toHaveLength(1);
      el.remove();
    } finally {
      error.mockRestore();
    }
  });
});

describe("invalid pubkey", () => {
  it("stays hidden after an invalid relays attribute is fixed", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const el = document.createElement("tentacle-viewer") as ViewerEl;
      el.setAttribute("relays", "https://bad.example.com");
      el.setAttribute("pubkey", "not-a-key");
      document.body.appendChild(el);
      await flush();
      expect(el.shadowRoot?.innerHTML).toBe("");
      expect(error).toHaveBeenCalledWith(
        "tentacle-viewer: invalid relays, pubkey attribute value; viewer is not displayed",
      );
      el.removeAttribute("relays");
      await flush();
      expect(el.shadowRoot?.innerHTML).toBe("");
      expect(error).toHaveBeenCalledWith(
        "tentacle-viewer: invalid pubkey attribute value; viewer is not displayed",
      );
      el.removeAttribute("pubkey");
      await flush();
      expect(el.shadowRoot?.innerHTML).not.toBe("");
      expect(el.shadowRoot?.querySelectorAll(".node")).toHaveLength(0);
      el.remove();
    } finally {
      error.mockRestore();
    }
  });
});

describe("settings save failure", () => {
  it("warns when settings cannot be saved and keeps working in memory", async () => {
    const { el } = await mount();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const setItem = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("quota");
    });
    try {
      addRelayViaPanel(el, "wss://new.example.com");
      await flush();
      expect(warn).toHaveBeenCalledTimes(1);
      expect(warn).toHaveBeenCalledWith(
        "tentacle-viewer: failed to save settings",
        expect.objectContaining({ message: "quota" }),
      );
      expect(el.shadowRoot?.querySelectorAll(".node")).toHaveLength(2);
      setItem.mockRestore();
      addRelayViaPanel(el, "wss://third.example.com");
      await flush();
      const saved = JSON.parse(localStorage.getItem("tentacle-settings") ?? "{}") as {
        relays?: { url: string }[];
      };
      expect(saved.relays?.map((r) => r.url)).toEqual(
        expect.arrayContaining(["wss://new.example.com", "wss://third.example.com"]),
      );
      expect(warn).toHaveBeenCalledTimes(1);
    } finally {
      setItem.mockRestore();
      warn.mockRestore();
      el.remove();
    }
  });
});

describe("settings deletion failure", () => {
  it("warns when saved settings cannot be deleted by clearLocalData", async () => {
    const { el } = await mount();
    expect(localStorage.getItem("tentacle-settings")).not.toBeNull();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const removeItem = vi.spyOn(Storage.prototype, "removeItem").mockImplementation(() => {
      throw new Error("denied");
    });
    try {
      await clearLocalData(el);
      expect(warn).toHaveBeenCalledTimes(2);
      expect(warn).toHaveBeenCalledWith(
        "tentacle-viewer: failed to delete saved settings",
        expect.objectContaining({ message: "denied" }),
      );
      expect(localStorage.getItem("tentacle-settings")).not.toBeNull();
    } finally {
      removeItem.mockRestore();
      warn.mockRestore();
      el.remove();
    }
  });
});

describe("app cache deletion failure", () => {
  it("warns when the app cache cannot be deleted, and not when clearing succeeds", async () => {
    const { el } = await mount();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const deleted: string[] = [];
    const state = { fail: true };
    Object.defineProperty(globalThis, "caches", {
      configurable: true,
      value: {
        keys: async () => ["tentacle-test", "other"],
        delete: async (name: string) => {
          deleted.push(name);
          if (state.fail) throw new Error("no cache");
          return true;
        },
      },
    });
    try {
      await clearLocalData(el);
      expect(deleted).toEqual(["tentacle-test"]);
      expect(warn).toHaveBeenCalledTimes(1);
      expect(warn).toHaveBeenCalledWith(
        "tentacle-viewer: failed to delete the app cache",
        expect.objectContaining({ message: "no cache" }),
      );
      state.fail = false;
      deleted.length = 0;
      warn.mockClear();
      await clearLocalData(el);
      expect(deleted).toEqual(["tentacle-test"]);
      expect(warn).not.toHaveBeenCalled();
      expect(localStorage.getItem("tentacle-settings")).toBeNull();
    } finally {
      delete (globalThis as { caches?: unknown }).caches;
      warn.mockRestore();
      el.remove();
    }
  });
});

describe("relay add button", () => {
  it("shows only a plus glyph and names itself for assistive tech", async () => {
    const { el } = await mount(0);
    const root = el.shadowRoot as ShadowRoot;
    const btn = root.querySelector(".addbox button") as HTMLButtonElement;
    expect(btn.textContent).toBe("＋");
    expect(btn.getAttribute("aria-label")).toBe("リレーを追加");
  });

  it("joins the input and the add button in an input group", async () => {
    const { el } = await mount(0);
    const root = el.shadowRoot as ShadowRoot;
    const group = root.querySelector(".addbox ui-input-group");
    expect(group).not.toBeNull();
    expect(group?.querySelector("input")).not.toBeNull();
    expect(group?.querySelector("button")).not.toBeNull();
  });

  it("adds the typed relay on Enter", async () => {
    const { el } = await mount(0);
    const root = el.shadowRoot as ShadowRoot;
    const input = root.querySelector(".addbox input") as HTMLInputElement;
    input.value = "wss://added.example.com";
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter" }));
    const chips = root.querySelectorAll(".chips .chip");
    expect(chips).toHaveLength(1);
    expect(chips[0]?.textContent).toContain("added.example.com");
    expect(input.value).toBe("");
    const fresh = root.querySelector(".addbox input") as HTMLInputElement;
    expect(fresh.value).toBe("");
  });

  it("does not add the typed relay on Enter while composing", async () => {
    const { el } = await mount(0);
    const root = el.shadowRoot as ShadowRoot;
    const input = root.querySelector(".addbox input") as HTMLInputElement;
    input.value = "wss://added.example.com";
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", isComposing: true }));
    expect(root.querySelectorAll(".chips .chip")).toHaveLength(0);
    expect(input.value).toBe("wss://added.example.com");
    input.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Enter", isComposing: false, keyCode: 229 }),
    );
    expect(root.querySelectorAll(".chips .chip")).toHaveLength(0);
    expect(input.value).toBe("wss://added.example.com");
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter" }));
    expect(root.querySelectorAll(".chips .chip")).toHaveLength(1);
    expect(input.value).toBe("");
  });

  it("does not add the typed relay on other keys", async () => {
    const { el } = await mount(0);
    const root = el.shadowRoot as ShadowRoot;
    const input = root.querySelector(".addbox input") as HTMLInputElement;
    input.value = "wss://added.example.com";
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "a" }));
    expect(root.querySelectorAll(".chips .chip")).toHaveLength(0);
    expect(input.value).toBe("wss://added.example.com");
  });

  it("keeps the typed text when the relay cannot be added", async () => {
    const { el } = await mount(0);
    const root = el.shadowRoot as ShadowRoot;
    const input = root.querySelector(".addbox input") as HTMLInputElement;
    input.value = "  https://relay.example.com  ";
    const before = root.querySelector(".chips")?.textContent;
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter" }));
    expect(input.value).toBe("  https://relay.example.com  ");
    expect(root.querySelectorAll(".chips .chip")).toHaveLength(0);
    expect(root.querySelector(".chips")?.textContent).toBe(before);
    const button = root.querySelector(".addbox ui-button") as HTMLElement;
    button.dispatchEvent(new Event("action"));
    expect(input.value).toBe("  https://relay.example.com  ");
    expect(root.querySelectorAll(".chips .chip")).toHaveLength(0);
    expect(root.querySelector(".chips")?.textContent).toBe(before);
  });

  it("clears the typed text when a removed relay is added back", async () => {
    const { el } = await mount(1);
    const root = el.shadowRoot as ShadowRoot;
    removeRelayViaPanel(el, "wss://r0.example.com");
    expect(root.querySelectorAll(".chips .chip")).toHaveLength(0);
    const input = root.querySelector(".addbox input") as HTMLInputElement;
    input.value = "r0.example.com/";
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter" }));
    expect(input.value).toBe("");
    const chips = root.querySelectorAll(".chips .chip");
    expect(chips).toHaveLength(1);
    expect(chips[0]?.textContent).toContain("r0.example.com");
  });

  it("clears whitespace-only text", async () => {
    const { el } = await mount(0);
    const root = el.shadowRoot as ShadowRoot;
    const input = root.querySelector(".addbox input") as HTMLInputElement;
    input.value = "   ";
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter" }));
    expect(input.value).toBe("");
    expect(root.querySelectorAll(".chips .chip")).toHaveLength(0);
  });

  it("clears the typed text when the relay is already added", async () => {
    const { el } = await mount(1);
    const root = el.shadowRoot as ShadowRoot;
    const input = root.querySelector(".addbox input") as HTMLInputElement;
    input.value = "wss://r0.example.com";
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter" }));
    expect(input.value).toBe("");
    expect(root.querySelectorAll(".chips .chip")).toHaveLength(1);
  });
});

describe("TentacleViewer wake lock", () => {
  it("holds the wake lock only while a relay is set", async () => {
    const sentinel = {
      release: vi.fn(async () => {}),
      addEventListener: () => {},
    };
    const request = vi.fn(async () => sentinel);
    Object.defineProperty(navigator, "wakeLock", {
      value: { request },
      configurable: true,
    });
    try {
      const { el } = await mount(0);
      await flush();
      expect(request).not.toHaveBeenCalled();
      addRelayViaPanel(el, "wss://r0.example.com");
      await flush();
      expect(request).toHaveBeenCalledTimes(1);
      removeRelayViaPanel(el, "wss://r0.example.com");
      await flush();
      expect(sentinel.release).toHaveBeenCalledTimes(1);
      el.remove();
    } finally {
      Reflect.deleteProperty(navigator, "wakeLock");
    }
  });
});

describe("TentacleViewer node separation", () => {
  it("separates relay nodes dropped on top of each other", async () => {
    const { el } = await mount(2);
    const nodes = [...el.shadowRoot!.querySelectorAll<HTMLElement>(".node")];
    expect(nodes).toHaveLength(2);
    const pointer = (type: string, x: number, y: number) => {
      const ev = new Event(type, { bubbles: true }) as PointerEvent;
      Object.assign(ev, { pointerId: 1, clientX: x, clientY: y });
      return ev;
    };
    const [first, second] = nodes;
    const targetX = parseFloat(first.style.left);
    const targetY = parseFloat(first.style.top);
    second.dispatchEvent(pointer("pointerdown", targetX, targetY));
    window.dispatchEvent(pointer("pointermove", targetX, targetY));
    window.dispatchEvent(pointer("pointerup", targetX, targetY));
    const dx = parseFloat(second.style.left) - parseFloat(first.style.left);
    const dy = parseFloat(second.style.top) - parseFloat(first.style.top);
    expect(Math.hypot(dx, dy)).toBeGreaterThanOrEqual(59);
    el.remove();
  });
});

describe("TentacleViewer buzz feed", () => {
  const mountBuzz = async (dataSaver = false): Promise<ViewerEl> =>
    mountViewer({
      relays: "wss://r0.example.com",
      feed: "buzz",
      ...(dataSaver ? { "data-saver": "" } : {}),
    });

  const oneshotFilter = (ws: FakeWS) => {
    ws.open();
    const req = ws.sent.find((m) => m[1] === "tentacle-oneshot");
    return req![2] as { kinds: number[]; ids?: string[]; limit?: number };
  };

  const answerEmpty = (ws: FakeWS) => {
    oneshotFilter(ws);
    ws.push(["EOSE", "tentacle-oneshot"]);
  };

  const feedCandidate = async (deleted = false) => {
    const author = makeAuthor();
    const reactor = makeAuthor();
    const nowSec = Math.floor(Date.now() / 1000);
    const note = finalizeEvent(
      { kind: 1, created_at: nowSec - 3600, tags: [], content: "buzz loop" },
      author.sk,
    );
    const reaction = finalizeEvent(
      {
        kind: 7,
        created_at: nowSec - 1800,
        tags: [
          ["e", note.id],
          ["p", author.pk],
        ],
        content: "+",
      },
      reactor.sk,
    );
    const reactionWs = FakeWS.instances[1];
    oneshotFilter(reactionWs);
    reactionWs.push(["EVENT", "tentacle-oneshot", reaction]);
    reactionWs.push(["EOSE", "tentacle-oneshot"]);
    await waitFor(() => FakeWS.instances.length >= 3);
    const noteWs = FakeWS.instances[2];
    expect(oneshotFilter(noteWs).ids).toEqual([note.id]);
    noteWs.push(["EVENT", "tentacle-oneshot", note]);
    noteWs.push(["EOSE", "tentacle-oneshot"]);
    await waitFor(() => FakeWS.instances.length >= 4);
    const deleteWs = FakeWS.instances[3];
    expect(oneshotFilter(deleteWs).kinds).toEqual([5]);
    if (deleted) {
      const deletion = finalizeEvent(
        { kind: 5, created_at: nowSec - 900, tags: [["e", note.id]], content: "" },
        author.sk,
      );
      deleteWs.push(["EVENT", "tentacle-oneshot", deletion]);
    }
    deleteWs.push(["EOSE", "tentacle-oneshot"]);
  };

  it("loops a single candidate, replaying its past reaction on each show", async () => {
    const el = await mountBuzz();
    await feedCandidate();
    await waitFor(() => FakeWS.instances.length >= 5);
    answerEmpty(FakeWS.instances[4]);
    await waitFor(() => FakeWS.instances.length >= 6);
    answerEmpty(FakeWS.instances[5]);
    const particles = () => el.shadowRoot?.querySelectorAll(".reaction-particle").length ?? 0;
    await waitFor(() => cards(el).length === 1);
    expect(cards(el)[0].textContent).toContain("buzz loop");
    await waitFor(() => particles() > 0);
    await waitFor(() => cards(el).length === 0, 15000);
    await waitFor(() => cards(el).length === 1, 15000);
    expect(cards(el)[0].textContent).toContain("buzz loop");
    await waitFor(() => particles() > 0);
    el.remove();
  }, 30000);

  it("cancels the in-flight fetch on a bulk relay add, then refetches within budget", async () => {
    const el = await mountBuzz();
    const reactionWs = FakeWS.instances[1];
    expect(oneshotFilter(reactionWs).limit).toBe(1000);
    el.setAttribute(
      "relays",
      [
        "wss://r0.example.com",
        "wss://r1.example.com",
        "wss://r2.example.com",
        "wss://r3.example.com",
        "wss://r4.example.com",
        "wss://r5.example.com",
        "wss://r6.example.com",
      ].join(" "),
    );
    await sleep(300);
    expect(reactionWs.closes).toBe(1);
    expect(FakeWS.instances).toHaveLength(11);
    const limits: number[] = [];
    for (let i = 0; i < 21; i++) {
      await waitFor(() => FakeWS.instances.length > 8 + i);
      const filter = oneshotFilter(FakeWS.instances[8 + i]);
      expect(filter.kinds).toEqual([7]);
      if (i < 7) limits.push(filter.limit ?? 0);
      FakeWS.instances[8 + i].push(["EOSE", "tentacle-oneshot"]);
    }
    expect([...limits].sort((a, b) => b - a)).toEqual([858, 857, 857, 857, 857, 857, 857]);
    expect(limits.reduce((sum, n) => sum + n, 0)).toBe(6000);
    el.remove();
  }, 30000);

  it("drops a pending buzz item when the relay set changes", async () => {
    const el = await mountBuzz();
    await feedCandidate();
    await sleep(50);
    expect(FakeWS.instances.length).toBeGreaterThanOrEqual(5);
    expect(cards(el).length).toBe(0);
    el.setAttribute("relays", "wss://r0.example.com wss://r1.example.com");
    for (let i = 0; i < 6; i++) {
      await waitFor(() => FakeWS.instances.length > 6 + i);
      answerEmpty(FakeWS.instances[6 + i]);
    }
    await sleep(1000);
    expect(cards(el).length).toBe(0);
    el.remove();
  }, 30000);

  it("fetches reacted notes, shows one without recording seen, and discards live notes", async () => {
    localStorage.setItem(
      "tentacle-settings",
      JSON.stringify({
        relays: [{ url: "wss://r0.example.com", on: true }],
        positions: {},
        feed: "buzz",
      }),
    );
    const author = makeAuthor();
    const reactor = makeAuthor();
    const nowSec = Math.floor(Date.now() / 1000);
    const note = finalizeEvent(
      { kind: 1, created_at: nowSec - 3 * 3600, tags: [], content: "x".repeat(120) },
      author.sk,
    );
    const reaction = finalizeEvent(
      {
        kind: 7,
        created_at: nowSec - 3600,
        tags: [
          ["e", note.id],
          ["p", author.pk],
        ],
        content: "+",
      },
      reactor.sk,
    );
    const el = await mountViewer({ relays: "wss://r0.example.com", feed: "buzz" });
    const poolWs = FakeWS.instances[0];
    const reactionWs = FakeWS.instances[1];
    expect(reactionWs.url).toBe("wss://r0.example.com");
    reactionWs.open();
    const reactionReq = reactionWs.sent.find((m) => m[1] === "tentacle-oneshot");
    const reactionFilter = reactionReq![2] as {
      kinds: number[];
      since: number;
      until?: number;
      limit: number;
    };
    expect(reactionFilter.kinds).toEqual([7]);
    expect(reactionFilter.limit).toBe(1000);
    expect(reactionFilter.until).toBeUndefined();
    expect(reactionFilter.since).toBeGreaterThanOrEqual(nowSec - 6 * 3600 - 5);
    expect(reactionFilter.since).toBeLessThanOrEqual(nowSec - 6 * 3600 + 5);
    reactionWs.push(["EVENT", "tentacle-oneshot", reaction]);
    reactionWs.push(["EOSE", "tentacle-oneshot"]);
    await waitFor(() => FakeWS.instances.length >= 3);
    const noteWs = FakeWS.instances[2];
    noteWs.open();
    const noteReq = noteWs.sent.find((m) => m[1] === "tentacle-oneshot");
    expect((noteReq![2] as { kinds: number[]; ids: string[] }).kinds).toEqual([1]);
    expect((noteReq![2] as { kinds: number[]; ids: string[] }).ids).toEqual([note.id]);
    noteWs.push(["EVENT", "tentacle-oneshot", note]);
    noteWs.push(["EOSE", "tentacle-oneshot"]);
    await waitFor(() => FakeWS.instances.length >= 4);
    answerEmpty(FakeWS.instances[3]);
    await waitFor(() => cards(el).length === 1);
    const saved = JSON.parse(localStorage.getItem("tentacle-settings") ?? "{}") as {
      recommendSeen?: string[];
    };
    expect(saved.recommendSeen).toBeUndefined();
    poolWs.open();
    const mainReq = poolWs.sent.find((m) => m[1] === "tentacle-main");
    expect((mainReq![2] as { kinds: number[] }).kinds).toEqual([5]);
    poolWs.push(["EVENT", "tentacle-main", signed(author, 1, "y".repeat(120))]);
    await sleep(700);
    expect(cards(el).length).toBe(1);
    el.remove();
  }, 20000);

  it("does not resurrect a note its author already deleted", async () => {
    const el = await mountBuzz();
    await feedCandidate(true);
    await waitFor(() => FakeWS.instances.length >= 5);
    answerEmpty(FakeWS.instances[4]);
    await waitFor(() => FakeWS.instances.length >= 6);
    answerEmpty(FakeWS.instances[5]);
    await sleep(1000);
    expect(cards(el).length).toBe(0);
    el.remove();
  }, 30000);

  it("treats an auth failure as failure, not as an empty window", async () => {
    const el = await mountBuzz();
    const reactionWs = FakeWS.instances[1];
    oneshotFilter(reactionWs);
    reactionWs.push(["AUTH", "challenge"]);
    reactionWs.push(["CLOSED", "tentacle-oneshot", "auth-required: sign in"]);
    await sleep(800);
    expect(FakeWS.instances).toHaveLength(2);
    expect(cards(el).length).toBe(0);
    el.remove();
  }, 30000);

  it("advances the window on a partial success while one relay fails auth", async () => {
    const el = await mountViewer({
      relays: "wss://r0.example.com wss://r1.example.com",
      feed: "buzz",
    });
    await waitFor(() => FakeWS.instances.length >= 4);
    const authWs = FakeWS.instances[2];
    oneshotFilter(authWs);
    authWs.push(["CLOSED", "tentacle-oneshot", "auth-required: sign in"]);
    answerEmpty(FakeWS.instances[3]);
    await waitFor(() => FakeWS.instances.length >= 6, 20000);
    expect(oneshotFilter(FakeWS.instances[4]).kinds).toEqual([7]);
    el.remove();
  }, 30000);

  it("shows a partial-slice candidate without waiting out the fetch backoff", async () => {
    const el = await mountViewer({
      relays: "wss://r0.example.com wss://r1.example.com",
      feed: "buzz",
    });
    await waitFor(() => FakeWS.instances.length >= 4);
    const authWs = FakeWS.instances[2];
    oneshotFilter(authWs);
    authWs.push(["CLOSED", "tentacle-oneshot", "auth-required: sign in"]);
    const author = makeAuthor();
    const reactor = makeAuthor();
    const nowSec = Math.floor(Date.now() / 1000);
    const note = finalizeEvent(
      { kind: 1, created_at: nowSec - 3600, tags: [], content: "partial buzz" },
      author.sk,
    );
    const reaction = finalizeEvent(
      {
        kind: 7,
        created_at: nowSec - 1800,
        tags: [
          ["e", note.id],
          ["p", author.pk],
        ],
        content: "+",
      },
      reactor.sk,
    );
    const reactionWs = FakeWS.instances[3];
    oneshotFilter(reactionWs);
    reactionWs.push(["EVENT", "tentacle-oneshot", reaction]);
    reactionWs.push(["EOSE", "tentacle-oneshot"]);
    await waitFor(() => FakeWS.instances.length >= 5);
    const noteWs = FakeWS.instances[4];
    expect(oneshotFilter(noteWs).ids).toEqual([note.id]);
    noteWs.push(["EVENT", "tentacle-oneshot", note]);
    noteWs.push(["EOSE", "tentacle-oneshot"]);
    await waitFor(() => FakeWS.instances.length >= 6);
    answerEmpty(FakeWS.instances[5]);
    await waitFor(() => cards(el).length === 1, 3000);
    expect(cards(el)[0].textContent).toContain("partial buzz");
    el.remove();
  }, 30000);

  it("cancels the in-flight fetch when the viewer disconnects", async () => {
    const el = await mountBuzz();
    const reactionWs = FakeWS.instances[1];
    oneshotFilter(reactionWs);
    el.remove();
    expect(reactionWs.closes).toBe(1);
    await sleep(300);
    expect(FakeWS.instances).toHaveLength(2);
  }, 30000);

  it("shows buzz with data saver while the live subscription stays deletions-only", async () => {
    const el = await mountBuzz(true);
    await feedCandidate();
    await waitFor(() => cards(el).length === 1);
    const poolWs = FakeWS.instances[0];
    poolWs.open();
    const mainReq = poolWs.sent.find((m) => m[1] === "tentacle-main");
    expect((mainReq![2] as { kinds: number[] }).kinds).toEqual([5]);
    await sleep(500);
    expect(poolWs.sent.some((m) => m[0] === "REQ" && m[1] === "tentacle-react")).toBe(false);
    expect(cards(el).length).toBe(1);
    el.remove();
  }, 20000);
});

describe("TentacleViewer pubkey session value", () => {
  type NostrMock = { getPublicKey: ReturnType<typeof vi.fn> };

  function setNostr(impl: () => Promise<string>): NostrMock {
    const mock = { getPublicKey: vi.fn(impl) };
    (window as unknown as { nostr?: unknown }).nostr = mock;
    return mock;
  }

  function contactsOf(ws: FakeWS): string[] {
    return ws.sent
      .filter((m) => m[0] === "REQ" && m[1] === "tentacle-contacts")
      .map((m) => (m[2] as { authors: string[] }).authors[0]);
  }

  async function mountKeyViewer(attrs: Record<string, string> = {}) {
    const el = await mountViewer({
      relays: "wss://r0.example.com",
      feed: "follow",
      ...attrs,
    });
    const ws = FakeWS.instances[FakeWS.instances.length - 1];
    ws.open();
    await flush();
    return { el, ws };
  }

  function seedStored(pk: string) {
    localStorage.setItem(
      "tentacle-settings",
      JSON.stringify({ relays: [], positions: {}, pubkey: pk, feed: "follow" }),
    );
  }

  function savedPubkey(): string | undefined {
    return (JSON.parse(localStorage.getItem("tentacle-settings") ?? "{}") as { pubkey?: string })
      .pubkey;
  }

  function nlAuth(type: string) {
    document.dispatchEvent(new CustomEvent("nlAuth", { detail: { type } }));
  }

  afterEach(() => {
    delete (window as unknown as { nostr?: unknown }).nostr;
  });

  it("does not read window.nostr when no pubkey is set", async () => {
    const me = makeAuthor();
    const nostr = setNostr(async () => me.pk);
    const { el, ws } = await mountKeyViewer();
    await sleep(50);
    expect(nostr.getPublicKey).not.toHaveBeenCalled();
    expect(contactsOf(ws)).toEqual([]);
    el.remove();
  });

  it('treats pubkey="session" as invalid, never reads window.nostr, and ignores nlAuth', async () => {
    const stored = makeAuthor();
    const host = makeAuthor();
    seedStored(stored.pk);
    const nostr = setNostr(async () => host.pk);
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const nlLogout = vi.fn();
    document.addEventListener("nlLogout", nlLogout);
    const el = await mountViewer({
      relays: "wss://r0.example.com",
      feed: "follow",
      pubkey: "session",
    });
    await sleep(50);
    expect(el.shadowRoot?.innerHTML).toBe("");
    expect(FakeWS.instances).toHaveLength(0);
    expect(error).toHaveBeenCalledWith(
      "tentacle-viewer: invalid pubkey attribute value; viewer is not displayed",
    );
    expect(nostr.getPublicKey).not.toHaveBeenCalled();
    expect(savedPubkey()).toBe(stored.pk);
    nlAuth("logout");
    nlAuth("login");
    await sleep(50);
    expect(el.shadowRoot?.innerHTML).toBe("");
    expect(nostr.getPublicKey).not.toHaveBeenCalled();
    expect(savedPubkey()).toBe(stored.pk);
    expect(nlLogout).not.toHaveBeenCalled();
    el.removeAttribute("pubkey");
    await flush();
    const ws = FakeWS.instances[FakeWS.instances.length - 1];
    ws.open();
    await flush();
    expect(el.shadowRoot?.querySelector(".stage")).not.toBeNull();
    expect(contactsOf(ws)).toEqual([]);
    expect(nostr.getPublicKey).not.toHaveBeenCalled();
    document.removeEventListener("nlLogout", nlLogout);
    error.mockRestore();
    el.remove();
  });

  it("never calls getPublicKey, so a rejection cannot affect the key", async () => {
    const second = makeAuthor();
    const nostr = setNostr(async () => {
      throw new Error("denied");
    });
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const el = await mountViewer({
      relays: "wss://r0.example.com",
      feed: "follow",
      pubkey: "session",
    });
    await sleep(50);
    expect(el.shadowRoot?.innerHTML).toBe("");
    expect(FakeWS.instances).toHaveLength(0);
    expect(nostr.getPublicKey).not.toHaveBeenCalled();
    nlAuth("login");
    nlAuth("signup");
    await sleep(50);
    expect(el.shadowRoot?.innerHTML).toBe("");
    expect(nostr.getPublicKey).not.toHaveBeenCalled();
    el.remove();
    document.body.appendChild(el);
    await flush();
    expect(el.shadowRoot?.innerHTML).toBe("");
    expect(FakeWS.instances).toHaveLength(0);
    expect(nostr.getPublicKey).not.toHaveBeenCalled();
    el.setAttribute("pubkey", second.pk);
    await flush();
    const ws = FakeWS.instances[FakeWS.instances.length - 1];
    ws.open();
    await flush();
    expect(contactsOf(ws)).toEqual([second.pk]);
    expect(nostr.getPublicKey).not.toHaveBeenCalled();
    error.mockRestore();
    el.remove();
  });

  it("stays hidden when window.nostr would return an invalid key", async () => {
    const nostr = setNostr(async () => "not-a-key");
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const el = await mountViewer({
      relays: "wss://r0.example.com",
      feed: "follow",
      pubkey: "session",
    });
    await sleep(50);
    expect(el.shadowRoot?.innerHTML).toBe("");
    expect(FakeWS.instances).toHaveLength(0);
    expect(error).toHaveBeenCalledWith(
      "tentacle-viewer: invalid pubkey attribute value; viewer is not displayed",
    );
    expect(nostr.getPublicKey).not.toHaveBeenCalled();
    expect(savedPubkey()).toBeUndefined();
    error.mockRestore();
    el.remove();
  });

  it("ignores a session attribute and uses only the fixed pubkey", async () => {
    const fixed = makeAuthor();
    const nostr = setNostr(async () => makeAuthor().pk);
    const { el, ws } = await mountKeyViewer({ pubkey: fixed.pk });
    el.setAttribute("session", "");
    await flush();
    expect(contactsOf(ws)).toEqual([fixed.pk]);
    expect(nostr.getPublicKey).not.toHaveBeenCalled();
    el.remove();
  });

  it("has no key methods, and hides for session until a fixed pubkey returns", async () => {
    const fixed = makeAuthor();
    const nostr = setNostr(async () => makeAuthor().pk);
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const { el, ws } = await mountKeyViewer({ pubkey: fixed.pk });
    expect(contactsOf(ws)).toEqual([fixed.pk]);
    expect(el.setPubkey).toBeUndefined();
    expect(el.clearPubkey).toBeUndefined();
    expect(el.enableLogin).toBeUndefined();
    el.setAttribute("pubkey", "session");
    await flush();
    expect(el.shadowRoot?.innerHTML).toBe("");
    expect(error).toHaveBeenCalledWith(
      "tentacle-viewer: invalid pubkey attribute value; viewer is not displayed",
    );
    expect(nostr.getPublicKey).not.toHaveBeenCalled();
    el.setAttribute("pubkey", fixed.pk);
    await flush();
    const ws2 = FakeWS.instances[FakeWS.instances.length - 1];
    ws2.open();
    await flush();
    expect(el.shadowRoot?.querySelector(".stage")).not.toBeNull();
    expect(contactsOf(ws2)).toEqual([fixed.pk]);
    error.mockRestore();
    el.remove();
  });

  it("applies a pubkey changed while disconnected on reconnect, without reading window.nostr", async () => {
    const first = makeAuthor();
    const second = makeAuthor();
    const nostr = setNostr(async () => second.pk);
    const { el, ws } = await mountKeyViewer({ pubkey: first.pk });
    expect(contactsOf(ws)).toEqual([first.pk]);
    el.remove();
    nlAuth("login");
    await sleep(50);
    expect(nostr.getPublicKey).not.toHaveBeenCalled();
    el.setAttribute("pubkey", second.pk);
    document.body.appendChild(el);
    await flush();
    const ws2 = FakeWS.instances[FakeWS.instances.length - 1];
    ws2.open();
    await flush();
    expect(contactsOf(ws2)).toEqual([second.pk]);
    expect(nostr.getPublicKey).not.toHaveBeenCalled();
    el.remove();
  });

  it("does not read window.nostr or change the key when the language changes", async () => {
    const first = makeAuthor();
    const second = makeAuthor();
    const nostr = setNostr(async () => second.pk);
    const { el } = await mountKeyViewer({ pubkey: first.pk });
    document.documentElement.lang = "en";
    await sleep(300);
    expect(el.shadowRoot?.querySelector(".stage")).not.toBeNull();
    const ws = FakeWS.instances[FakeWS.instances.length - 1];
    ws.open();
    await flush();
    expect(contactsOf(ws)).toEqual([first.pk]);
    expect(nostr.getPublicKey).not.toHaveBeenCalled();
    el.remove();
  });

  it('errors and hides when pubkey becomes "session" after connection', async () => {
    const host = makeAuthor();
    const nostr = setNostr(async () => host.pk);
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const { el, ws } = await mountKeyViewer();
    await sleep(50);
    expect(nostr.getPublicKey).not.toHaveBeenCalled();
    el.setAttribute("pubkey", "session");
    await flush();
    expect(el.shadowRoot?.innerHTML).toBe("");
    expect(error).toHaveBeenCalledWith(
      "tentacle-viewer: invalid pubkey attribute value; viewer is not displayed",
    );
    expect(nostr.getPublicKey).not.toHaveBeenCalled();
    expect(contactsOf(ws)).toEqual([]);
    error.mockRestore();
    el.remove();
  });

  it('clears its key when pubkey is removed and "session" hides the viewer', async () => {
    const fixed = makeAuthor();
    const nostr = setNostr(async () => fixed.pk);
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const { el, ws } = await mountKeyViewer({ pubkey: fixed.pk });
    expect(contactsOf(ws)).toEqual([fixed.pk]);
    el.removeAttribute("pubkey");
    await flush();
    expect(savedPubkey()).toBeUndefined();
    el.setAttribute("pubkey", "session");
    await flush();
    expect(el.shadowRoot?.innerHTML).toBe("");
    expect(error).toHaveBeenCalledWith(
      "tentacle-viewer: invalid pubkey attribute value; viewer is not displayed",
    );
    expect(nostr.getPublicKey).not.toHaveBeenCalled();
    expect(contactsOf(ws)).toEqual([fixed.pk]);
    error.mockRestore();
    el.remove();
  });
});

describe("TentacleViewer key modes and events", () => {
  function keyColor(el: HTMLElement): string {
    const svg = el.shadowRoot?.querySelector(".feedaccount-name svg") as SVGElement | null;
    return svg?.style.color ?? "";
  }

  function rgbOf(pk: string): string {
    const n = parseInt(pk.slice(0, 6), 16);
    return `rgb(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255})`;
  }

  function accountNameHidden(el: HTMLElement): boolean {
    const name = el.shadowRoot?.querySelector(".feedaccount-name") as HTMLElement | null;
    return !!name?.hidden;
  }

  function contactsOf(ws: FakeWS): string[] {
    return ws.sent
      .filter((m) => m[0] === "REQ" && m[1] === "tentacle-contacts")
      .map((m) => (m[2] as { authors: string[] }).authors[0]);
  }

  function seedStored(pk: string) {
    localStorage.setItem(
      "tentacle-settings",
      JSON.stringify({ relays: [], positions: {}, pubkey: pk, feed: "follow" }),
    );
  }

  function savedPubkey(): string | undefined {
    return (JSON.parse(localStorage.getItem("tentacle-settings") ?? "{}") as { pubkey?: string })
      .pubkey;
  }

  async function mountKey(attrs: Record<string, string> = {}) {
    const el = await mountViewer({
      relays: "wss://r0.example.com",
      feed: "follow",
      ...attrs,
    });
    const ws = FakeWS.instances[FakeWS.instances.length - 1];
    ws.open();
    await flush();
    return { el, ws };
  }

  it("switches the follow key when the pubkey attribute changes and clears on removal", async () => {
    const stored = makeAuthor();
    const first = makeAuthor();
    const second = makeAuthor();
    seedStored(stored.pk);
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const { el, ws } = await mountKey({ pubkey: first.pk });
    expect(contactsOf(ws)).toEqual([first.pk]);
    el.setAttribute("pubkey", npubEncode(second.pk));
    await flush();
    expect(contactsOf(ws)).toEqual([first.pk, second.pk]);
    expect(savedPubkey()).toBe(stored.pk);
    el.setAttribute("pubkey", "not-a-key");
    await flush();
    expect(el.shadowRoot?.innerHTML).toBe("");
    expect(error).toHaveBeenCalledWith(
      "tentacle-viewer: invalid pubkey attribute value; viewer is not displayed",
    );
    el.setAttribute("pubkey", second.pk);
    await flush();
    const ws2 = FakeWS.instances[FakeWS.instances.length - 1];
    ws2.open();
    await flush();
    expect(el.shadowRoot?.querySelector(".stage")).not.toBeNull();
    expect(contactsOf(ws2)).toEqual([second.pk]);
    el.removeAttribute("pubkey");
    await flush();
    expect(savedPubkey()).toBe(stored.pk);
    error.mockRestore();
    el.remove();
  });

  it("errors and hides for an invalid pubkey attribute until it is corrected", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const el = await mountViewer({
        relays: "wss://r0.example.com",
        feed: "follow",
        pubkey: "not-a-key",
      });
      expect(el.shadowRoot?.innerHTML).toBe("");
      expect(FakeWS.instances).toHaveLength(0);
      expect(error).toHaveBeenCalledTimes(1);
      expect(error).toHaveBeenCalledWith(
        "tentacle-viewer: invalid pubkey attribute value; viewer is not displayed",
      );
      el.setAttribute("pubkey", "also-not-a-key");
      await flush();
      expect(el.shadowRoot?.innerHTML).toBe("");
      expect(error).toHaveBeenCalledTimes(2);
      el.setAttribute("pubkey", "");
      await flush();
      expect(el.shadowRoot?.querySelector(".stage")).not.toBeNull();
      const ws = FakeWS.instances[FakeWS.instances.length - 1];
      ws.open();
      await flush();
      expect(contactsOf(ws)).toEqual([]);
      el.setAttribute("pubkey", "  ");
      await flush();
      expect(el.shadowRoot?.querySelector(".stage")).not.toBeNull();
      expect(error).toHaveBeenCalledTimes(2);
      el.setAttribute("pubkey", "session");
      await flush();
      expect(el.shadowRoot?.innerHTML).toBe("");
      expect(error).toHaveBeenCalledTimes(3);
      const attr = makeAuthor();
      el.setAttribute("pubkey", attr.pk);
      await flush();
      const ws2 = FakeWS.instances[FakeWS.instances.length - 1];
      ws2.open();
      await flush();
      expect(el.shadowRoot?.querySelector(".stage")).not.toBeNull();
      expect(contactsOf(ws2)).toEqual([attr.pk]);
      el.removeAttribute("pubkey");
      await flush();
      expect(error).toHaveBeenCalledTimes(3);
      el.remove();
      el.setAttribute("pubkey", "not-a-key");
      await flush();
      expect(error).toHaveBeenCalledTimes(3);
      document.body.appendChild(el);
      await flush();
      expect(el.shadowRoot?.innerHTML).toBe("");
      expect(error).toHaveBeenCalledTimes(4);
      el.remove();
      const sockets = FakeWS.instances.length;
      const session = await mountViewer({
        relays: "wss://r0.example.com",
        feed: "follow",
        pubkey: "session",
      });
      expect(session.shadowRoot?.innerHTML).toBe("");
      expect(FakeWS.instances).toHaveLength(sockets);
      expect(error).toHaveBeenCalledTimes(5);
      session.remove();
    } finally {
      error.mockRestore();
    }
  });

  it("removing the attribute while disconnected clears its key on reconnect", async () => {
    const stored = makeAuthor();
    const attr = makeAuthor();
    seedStored(stored.pk);
    const { el, ws } = await mountKey({ pubkey: attr.pk });
    expect(contactsOf(ws)).toEqual([attr.pk]);
    el.remove();
    el.removeAttribute("pubkey");
    document.body.appendChild(el);
    await flush();
    const ws2 = FakeWS.instances[FakeWS.instances.length - 1];
    ws2.open();
    await flush();
    expect(savedPubkey()).toBe(stored.pk);
    el.remove();
  });

  it("has no key methods in pubkey mode, and ignores a session attribute", async () => {
    const attr = makeAuthor();
    const { el, ws } = await mountKey({ pubkey: attr.pk });
    expect(el.setPubkey).toBeUndefined();
    expect(el.clearPubkey).toBeUndefined();
    expect(el.enableLogin).toBeUndefined();
    el.setAttribute("session", "");
    await flush();
    expect(contactsOf(ws)).toEqual([attr.pk]);
    el.remove();
  });

  it("has no addRelays or clearLocalData method; relays and cache use the viewer API", () => {
    const el = document.createElement("tentacle-viewer") as ViewerEl;
    expect(el.setPubkey).toBeUndefined();
    expect(el.clearPubkey).toBeUndefined();
    expect(el.enableLogin).toBeUndefined();
    expect(el.addRelays).toBeUndefined();
    expect(el.clearLocalData).toBeUndefined();
    expect(typeof el.clearCache).toBe("function");
    expect(el.fetchReadRelays).toBeUndefined();
    expect(el.relayStatus).toBeUndefined();
  });

  it("applies a pubkey attribute added after connection in pubkey mode", async () => {
    const attr = makeAuthor();
    const { el, ws } = await mountKey();
    expect(contactsOf(ws)).toEqual([]);
    el.setAttribute("pubkey", attr.pk);
    await flush();
    expect(contactsOf(ws)).toEqual([attr.pk]);
    expect(savedPubkey()).toBeUndefined();
    el.remove();
  });

  it("asks the host to launch login on the official page, ignoring private globals", async () => {
    officialLogin.launch.mockClear();
    const { el } = await mount(0);
    const legacy = vi.fn();
    const w = window as unknown as Record<string, unknown>;
    w.tentacleNostrLogin = false;
    w.tentacleNostrLoginLaunch = legacy;
    const seen: unknown[] = [];
    const fn = (e: Event) => seen.push((e as CustomEvent).detail);
    document.addEventListener("nlLaunch", fn);
    try {
      const easy = el.shadowRoot?.querySelector(".easywrap") as HTMLElement | null;
      expect(easy).not.toBeNull();
      easy?.dispatchEvent(new Event("action"));
      expect(officialLogin.launch).toHaveBeenCalledTimes(1);
      expect(seen).toEqual([]);
      expect(legacy).not.toHaveBeenCalled();
    } finally {
      document.removeEventListener("nlLaunch", fn);
      delete w.tentacleNostrLogin;
      delete w.tentacleNostrLoginLaunch;
      el.remove();
    }
  });

  it("shows no login UI in the embedded viewer, and shows it in the host", async () => {
    localStorage.setItem(
      "tentacle-settings",
      JSON.stringify({ relays: [], positions: {}, feed: "follow" }),
    );
    const segValues = (el: HTMLElement) =>
      [...(el.shadowRoot?.querySelectorAll(".feedpanel ui-segmented-control-item") ?? [])].map(
        (item) => item.getAttribute("value"),
      );
    const embedded = await mountViewer({ feed: "follow" });
    expect(embedded.shadowRoot?.querySelector(".feedaccount")).toBeNull();
    expect(embedded.shadowRoot?.querySelector(".import")).toBeNull();
    expect(segValues(embedded)).toEqual([]);
    embedded.remove();

    const { el: official } = await mount(0);
    const officialAccount = official.shadowRoot?.querySelector(".feedaccount") as HTMLElement;
    const officialImport = official.shadowRoot?.querySelector(".import") as HTMLElement;
    expect(officialAccount.hidden).toBe(false);
    expect(accountNameHidden(official)).toBe(true);
    expect(officialImport.hidden).toBe(false);
    expect(segValues(official)).toEqual(["public", "follow", "buzz"]);
    const me = makeAuthor();
    applyPubkey(official, me.pk);
    await flush();
    expect(accountNameHidden(official)).toBe(false);
    expect(keyColor(official)).toBe(rgbOf(me.pk));
    expect(innerViewer(official).getAttribute("pubkey")).toBe(me.pk);
    official.remove();

    localStorage.removeItem("tentacle-pubkey");
    const nologin = await mountHostTag("tentacle-host-nologin");
    const nologinAccount = nologin.shadowRoot?.querySelector(".feedaccount") as HTMLElement;
    const nologinImport = nologin.shadowRoot?.querySelector(".import") as HTMLElement;
    expect(nologinAccount.hidden).toBe(true);
    expect(nologinImport.hidden).toBe(true);
    expect(segValues(nologin)).toEqual(["public", "buzz"]);
    applyPubkey(nologin, me.pk);
    await flush();
    expect(accountNameHidden(nologin)).toBe(false);
    expect(keyColor(nologin)).toBe(rgbOf(me.pk));
    expect(nologinImport.hidden).toBe(false);
    expect(segValues(nologin)).toEqual(["public", "follow", "buzz"]);
    nologin.remove();
  });

  it("errors when hidden host UI is operated from JS", async () => {
    seedRelays(["wss://host.example.com"]);
    const el = await mountHostTag("tentacle-host-nologin");
    const root = el.shadowRoot as ShadowRoot;
    const easy = root.querySelector(".easywrap") as HTMLElement;
    expect((root.querySelector(".import") as HTMLElement).hidden).toBe(true);
    expect(captureErrors(() => easy.dispatchEvent(new Event("action")))).toEqual([
      expect.objectContaining({ message: "tentacle-viewer: easy add is not available" }),
    ]);
    const accountWrap = root.querySelector(".feedaccount ui-button") as HTMLElement;
    expect(accountWrap.hidden).toBe(true);
    expect(captureErrors(() => accountWrap.dispatchEvent(new Event("action")))).toEqual([
      expect.objectContaining({
        message: "tentacle-viewer: login and logout are not available",
      }),
    ]);
    const color = root.querySelector(".customtheme input") as HTMLInputElement;
    expect(captureErrors(() => color.dispatchEvent(new Event("input")))).toEqual([
      expect.objectContaining({ message: "tentacle-viewer: custom theme is not available" }),
    ]);
    el.remove();

    seedRelays(["wss://host.example.com"]);
    const readonly = await mountHostTag("tentacle-host-readonly");
    const readonlyRoot = readonly.shadowRoot as ShadowRoot;
    expect(readonlyRoot.querySelector(".addbox")).toBeNull();
    expect(readonlyRoot.querySelectorAll(".chip")).toHaveLength(1);
    expect(readonlyRoot.querySelector(".chip ui-button")).toBeNull();
    expect(readonlyRoot.querySelectorAll(".node")).toHaveLength(1);
    readonly.remove();
  });

  it("ignores a saved key in settings; the pubkey attribute is the only key", async () => {
    const stored = makeAuthor();
    const next = makeAuthor();
    seedStored(stored.pk);
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const { el, ws } = await mountKey();
    expect(contactsOf(ws)).toEqual([]);
    el.setAttribute("pubkey", "not-a-key");
    await flush();
    expect(el.shadowRoot?.innerHTML).toBe("");
    expect(error).toHaveBeenCalledWith(
      "tentacle-viewer: invalid pubkey attribute value; viewer is not displayed",
    );
    expect(contactsOf(ws)).toEqual([]);
    el.setAttribute("pubkey", npubEncode(next.pk));
    await flush();
    const ws2 = FakeWS.instances[FakeWS.instances.length - 1];
    ws2.open();
    await flush();
    expect(el.shadowRoot?.querySelector(".stage")).not.toBeNull();
    expect(contactsOf(ws2)).toEqual([next.pk]);
    expect(savedPubkey()).toBe(stored.pk);
    el.removeAttribute("pubkey");
    await flush();
    expect(savedPubkey()).toBe(stored.pk);
    error.mockRestore();
    el.remove();
  });

  it("logging out from the feed clears the host key and asks the host to log out", async () => {
    const me = makeAuthor();
    localStorage.setItem(
      "tentacle-settings",
      JSON.stringify({ relays: [], positions: {}, feed: "follow" }),
    );
    localStorage.setItem("tentacle-pubkey", me.pk);
    const { el, viewer } = await mount(0);
    expect(viewer.getAttribute("pubkey")).toBe(me.pk);
    expect(keyColor(el)).toBe(rgbOf(me.pk));
    officialLogin.onLogout.mockClear();
    const wrap = el.shadowRoot?.querySelector(".feedaccount ui-button") as HTMLElement | null;
    expect(wrap).not.toBeNull();
    wrap?.dispatchEvent(new Event("action"));
    await flush();
    expect(officialLogin.onLogout).toHaveBeenCalledTimes(1);
    expect(viewer.getAttribute("pubkey")).toBeNull();
    expect(localStorage.getItem("tentacle-pubkey")).toBeNull();
    expect(accountNameHidden(el)).toBe(true);
    expect(savedPubkey()).toBeUndefined();
    el.remove();
  });

  it("does not fire tentacle-ready on connect or reconnect", async () => {
    const fn = vi.fn();
    document.body.addEventListener("tentacle-ready", fn);
    const el = await mountViewer({ relays: "wss://relay.example.com" });
    expect(el.shadowRoot?.querySelector(".stage")).not.toBeNull();
    el.remove();
    document.body.appendChild(el);
    await flush();
    document.body.removeEventListener("tentacle-ready", fn);
    expect(fn).not.toHaveBeenCalled();
    expect(el.shadowRoot?.querySelector(".stage")).not.toBeNull();
    el.remove();
  });

  it("notifies the internal ready hook on connect and reconnect", async () => {
    const el = document.createElement("tentacle-viewer") as ViewerEl;
    const onReady = vi.fn();
    viewerInternal(el as unknown as TentacleViewer)?.setHooks({ onReady });
    document.body.appendChild(el);
    await flush();
    expect(onReady).toHaveBeenCalledTimes(1);
    el.remove();
    document.body.appendChild(el);
    await flush();
    expect(onReady).toHaveBeenCalledTimes(2);
    el.remove();
  });

  it("does not fire a pubkey-change event when the effective key changes", async () => {
    const me = makeAuthor();
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const { el, ws } = await mountKey();
    const changes = vi.fn();
    el.addEventListener("tentacle-pubkey-change", changes);
    el.removeAttribute("pubkey");
    el.setAttribute("pubkey", me.pk);
    el.setAttribute("pubkey", me.pk);
    el.setAttribute("pubkey", "not-a-key");
    expect(el.shadowRoot?.innerHTML).toBe("");
    el.removeAttribute("pubkey");
    el.removeAttribute("pubkey");
    await flush();
    expect(el.shadowRoot?.querySelector(".stage")).not.toBeNull();
    expect(error).toHaveBeenCalledTimes(1);
    expect(error).toHaveBeenCalledWith(
      "tentacle-viewer: invalid pubkey attribute value; viewer is not displayed",
    );
    expect(changes).not.toHaveBeenCalled();
    expect(contactsOf(ws)).toEqual([me.pk]);
    expect(savedPubkey()).toBeUndefined();
    error.mockRestore();
    el.remove();
  });

  it("fires relay-status, cards-change, and relay-move events", async () => {
    const author = makeAuthor();
    const { el, viewer, sockets } = await mount(1);
    const statuses: unknown[] = [];
    const counts: number[] = [];
    const moves: unknown[] = [];
    const eggs: unknown[] = [];
    const documentStatuses: unknown[] = [];
    const documentCounts: string[][] = [];
    const documentMoves: unknown[] = [];
    const onDocumentStatus = (e: Event) => documentStatuses.push((e as CustomEvent).detail);
    const onDocumentCards = (e: Event) =>
      documentCounts.push((e as CustomEvent<{ nevents: string[] }>).detail.nevents);
    const onDocumentMove = (e: Event) => documentMoves.push((e as CustomEvent).detail);
    document.addEventListener("tentacle-relay-status", onDocumentStatus);
    document.addEventListener("tentacle-cards-change", onDocumentCards);
    document.addEventListener("tentacle-relay-move", onDocumentMove);
    viewer.addEventListener("tentacle-relay-status", (e) =>
      statuses.push((e as CustomEvent).detail),
    );
    viewer.addEventListener("tentacle-cards-change", (e) =>
      counts.push((e as CustomEvent<{ nevents: string[] }>).detail.nevents.length),
    );
    viewer.addEventListener("tentacle-relay-move", (e) => moves.push((e as CustomEvent).detail));
    for (const name of [
      "tentacle-about-activate",
      "tentacle-about-change",
      "tentacle-boot-done",
      "tentacle-busy-change",
    ])
      viewer.addEventListener(name, (e) => eggs.push((e as CustomEvent).detail));
    const ev = signed(author, 1, "event card");
    sockets[0].push(["EVENT", "tentacle-main", ev]);
    await waitFor(() => cards(el).length === 1);
    expect(counts).toContain(1);
    const shown = documentCounts.find((nevents) => nevents.length === 1);
    expect(shown).toHaveLength(1);
    expect(decode(shown![0])).toEqual({
      type: "nevent",
      data: { id: ev.id, relays: ["wss://r0.example.com"], author: author.pk, kind: 1 },
    });
    const node = el.shadowRoot?.querySelector(".node") as HTMLElement;
    node.dispatchEvent(
      new PointerEvent("pointerdown", { pointerId: 1, clientX: 0, clientY: 0, bubbles: true }),
    );
    window.dispatchEvent(
      new PointerEvent("pointermove", { pointerId: 1, clientX: 192, clientY: 108, bubbles: true }),
    );
    window.dispatchEvent(
      new PointerEvent("pointerup", { pointerId: 1, clientX: 192, clientY: 108, bubbles: true }),
    );
    expect(moves).toEqual([{ positions: { "wss://r0.example.com": { x: 0.2, y: 0.2 } } }]);
    expect(JSON.parse(localStorage.getItem("tentacle-settings") ?? "{}").positions).toEqual({
      "wss://r0.example.com": { x: 0.2, y: 0.2 },
    });
    (el.shadowRoot?.querySelector(".aboutbtn") as HTMLElement)?.click();
    (el.shadowRoot?.querySelector(".card.about ui-avatar") as HTMLElement)?.click();
    expect(eggs).toEqual([]);
    removeRelayViaPanel(el, "wss://r0.example.com");
    expect(statuses).toContainEqual({ url: "wss://r0.example.com", status: "closed" });
    expect(documentStatuses).toContainEqual({ url: "wss://r0.example.com", status: "closed" });
    expect(documentCounts.some((nevents) => nevents.length === 1)).toBe(true);
    expect(
      documentCounts.every(
        (nevents, i) =>
          i === 0 || JSON.stringify(nevents) !== JSON.stringify(documentCounts[i - 1]),
      ),
    ).toBe(true);
    expect(documentMoves).toEqual(moves);
    document.removeEventListener("tentacle-relay-status", onDocumentStatus);
    document.removeEventListener("tentacle-cards-change", onDocumentCards);
    document.removeEventListener("tentacle-relay-move", onDocumentMove);
    el.remove();
  }, 20000);

  it("fires tentacle-card-click with the nevent and event on card taps", async () => {
    const author = makeAuthor();
    const { el, viewer, sockets } = await mount(1);
    const clicks: unknown[] = [];
    const documentClicks: unknown[] = [];
    const onDocumentClick = (e: Event) => documentClicks.push((e as CustomEvent).detail);
    document.addEventListener("tentacle-card-click", onDocumentClick);
    viewer.addEventListener("tentacle-card-click", (e) => clicks.push((e as CustomEvent).detail));
    const ev = signed(author, 1, "event card", [["t", "tentacle"]]);
    sockets[0].push(["EVENT", "tentacle-main", ev]);
    await waitFor(() => cards(el).length === 1);
    const card = cards(el)[0] as HTMLElement;
    card.dispatchEvent(new PointerEvent("pointerdown", { button: 0, bubbles: true }));
    card.dispatchEvent(new PointerEvent("pointerdown", { button: 2, bubbles: true }));
    card.dispatchEvent(new PointerEvent("pointerdown", { button: 0, bubbles: true }));
    expect(clicks).toHaveLength(2);
    expect(documentClicks).toHaveLength(2);
    const detail = clicks[0] as { nevent: string; event: Record<string, unknown> };
    expect(decode(detail.nevent)).toEqual({
      type: "nevent",
      data: {
        id: ev.id,
        relays: ["wss://r0.example.com"],
        author: author.pk,
        kind: 1,
      },
    });
    expect(detail.event).toEqual({
      id: ev.id,
      pubkey: ev.pubkey,
      created_at: ev.created_at,
      kind: ev.kind,
      tags: ev.tags,
      content: ev.content,
    });
    document.removeEventListener("tentacle-card-click", onDocumentClick);
    el.remove();
  }, 20000);

  it("reports every relay node position on drag end", async () => {
    const { el, viewer } = await mount(2);
    const moves: unknown[] = [];
    viewer.addEventListener("tentacle-relay-move", (e) => moves.push((e as CustomEvent).detail));
    const node = el.shadowRoot?.querySelector(".node") as HTMLElement;
    node.dispatchEvent(
      new PointerEvent("pointerdown", { pointerId: 1, clientX: 0, clientY: 0, bubbles: true }),
    );
    window.dispatchEvent(
      new PointerEvent("pointermove", { pointerId: 1, clientX: 192, clientY: 108, bubbles: true }),
    );
    window.dispatchEvent(
      new PointerEvent("pointerup", { pointerId: 1, clientX: 192, clientY: 108, bubbles: true }),
    );
    expect(moves).toHaveLength(1);
    const positions = (moves[0] as { positions: Record<string, { x: number; y: number }> })
      .positions;
    expect(Object.keys(positions).sort()).toEqual(["wss://r0.example.com", "wss://r1.example.com"]);
    expect(positions["wss://r0.example.com"]).toEqual({ x: 0.2, y: 0.2 });
    expect(
      Object.keys(JSON.parse(localStorage.getItem("tentacle-settings") ?? "{}").positions).sort(),
    ).toEqual(["wss://r0.example.com", "wss://r1.example.com"]);
    el.remove();
  });

  it("keys relay-move positions by the normalized relay URL", async () => {
    const el = await mountViewer({ relays: "r0.example.com/" });
    const moves: unknown[] = [];
    el.addEventListener("tentacle-relay-move", (e) => moves.push((e as CustomEvent).detail));
    const node = el.shadowRoot?.querySelector(".node") as HTMLElement;
    node.dispatchEvent(
      new PointerEvent("pointerdown", { pointerId: 1, clientX: 0, clientY: 0, bubbles: true }),
    );
    window.dispatchEvent(
      new PointerEvent("pointermove", { pointerId: 1, clientX: 192, clientY: 108, bubbles: true }),
    );
    window.dispatchEvent(
      new PointerEvent("pointerup", { pointerId: 1, clientX: 192, clientY: 108, bubbles: true }),
    );
    expect(moves).toEqual([{ positions: { "wss://r0.example.com": { x: 0.2, y: 0.2 } } }]);
    el.remove();
  });

  it("reports relay status by event, with attributes instead of properties", async () => {
    const me = makeAuthor();
    const el = await mountViewer({ relays: "wss://r0.example.com", pubkey: me.pk });
    const ws = FakeWS.instances[FakeWS.instances.length - 1];
    const statuses: unknown[] = [];
    el.addEventListener("tentacle-relay-status", (e) => statuses.push((e as CustomEvent).detail));
    ws.open();
    await flush();
    expect(statuses).toContainEqual({ url: "wss://r0.example.com", status: "open" });
    expect(el.relayStatus).toBeUndefined();
    expect(el.fetchReadRelays).toBeUndefined();
    expect(el.getAttribute("relays")).toBe("wss://r0.example.com");

    expect(el.relays).toBeUndefined();
    expect(el.customTheme).toBeUndefined();
    expect(el.relayPositions).toBeUndefined();
    expect(el.closeAbout).toBeUndefined();
    expect(el.applyPubkey).toBeUndefined();

    el.style.setProperty("height", "100vh");
    el.setAttribute("custom-theme", "#101010,#202020,#3366cc");
    el.setAttribute("theme", "custom");
    await flush();
    const themeRoot = el.shadowRoot?.querySelector(".themeroot") as HTMLElement;
    const stage = el.shadowRoot?.querySelector(".stage") as HTMLElement;
    expect(el.style.getPropertyValue("--t-bg")).toBe("");
    expect(el.style.getPropertyValue("height")).toBe("100vh");
    expect(stage.style.getPropertyValue("--t-bg")).toBe("");
    expect(themeRoot.style.getPropertyValue("--t-bg")).not.toBe("");
    const customBg = themeRoot.style.getPropertyValue("--t-bg");
    el.setAttribute("custom-theme", "");
    await flush();
    expect(themeRoot.style.getPropertyValue("--t-bg")).not.toBe(customBg);
    el.setAttribute("theme", "dark");
    await flush();
    expect(themeRoot.style.getPropertyValue("--t-bg")).toBe("");
    expect(themeRoot.style.getPropertyValue("color-scheme")).toBe("");
    expect(el.shadowRoot?.querySelectorAll(".node")).toHaveLength(1);
    el.removeAttribute("custom-theme");
    await flush();
    el.remove();
  });

  it("notifies the internal ready hook only once invalid attributes are fixed", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const el = document.createElement("tentacle-viewer") as ViewerEl;
      el.setAttribute("theme", "bogus");
      const onReady = vi.fn();
      viewerInternal(el as unknown as TentacleViewer)?.setHooks({ onReady });
      document.body.appendChild(el);
      await flush();
      expect(onReady).not.toHaveBeenCalled();
      el.setAttribute("theme", "dark");
      await flush();
      expect(onReady).toHaveBeenCalledTimes(1);
      el.remove();
    } finally {
      error.mockRestore();
    }
  });

  it("reports normalized relay URLs in relay-status details", async () => {
    const el = document.createElement("tentacle-viewer") as ViewerEl;
    el.setAttribute("relays", "r0.example.com/");
    const statuses: unknown[] = [];
    const onStatus = (e: Event) => statuses.push((e as CustomEvent).detail);
    document.addEventListener("tentacle-relay-status", onStatus);
    document.body.appendChild(el);
    await flush();
    document.removeEventListener("tentacle-relay-status", onStatus);
    expect(statuses).toContainEqual({ url: "wss://r0.example.com", status: "connecting" });
    el.remove();
  });

  it("applies data-saver toggles to cards shown after the change", async () => {
    const el = await mountViewer({ relays: "wss://r0.example.com" });
    const ws = FakeWS.instances.at(-1) as FakeWS;
    ws.open();
    const a = makeAuthor();
    el.setAttribute("data-saver", "");
    ws.push(["EVENT", "tentacle-main", signed(a, 1, "look https://example.com/cat.png")]);
    await waitFor(() => cards(el).length === 1);
    expect(cards(el)[0].querySelector("img")).toBeNull();
    el.removeAttribute("data-saver");
    ws.push(["EVENT", "tentacle-main", signed(a, 1, "again https://example.com/dog.png")]);
    await waitFor(() => cards(el).length === 2);
    const imgs = [...cards(el)].map((card) => card.querySelector("img")?.getAttribute("src"));
    expect(imgs).toContain("https://example.com/dog.png");
    el.remove();
  }, 20000);

  it("clears host custom theme tokens after the chrome is rebuilt", async () => {
    localStorage.setItem(
      "tentacle-settings",
      JSON.stringify({
        relays: [],
        positions: {},
        theme: "custom",
        customTheme: { bg: "#101010", surface: "#202020", accent: "#3366cc" },
      }),
    );
    const { el } = await mount(0);
    const hostStage = () => el.shadowRoot?.querySelector(".hoststage") as HTMLElement;
    expect(el.style.getPropertyValue("--t-bg")).toBe("");
    expect(hostStage().style.getPropertyValue("--t-bg")).not.toBe("");
    el.setAttribute("lang", "en");
    await flush();
    expect(hostStage().style.getPropertyValue("--t-bg")).not.toBe("");
    const seg = el.shadowRoot?.querySelector(".themebar ui-segmented-control") as unknown as {
      value?: string;
    } & HTMLElement;
    seg.value = "light";
    seg.dispatchEvent(new Event("change"));
    await flush();
    expect(hostStage().style.getPropertyValue("--t-bg")).toBe("");
    expect(hostStage().style.getPropertyValue("color-scheme")).toBe("");
    expect(hostStage().getAttribute("data-theme")).toBe("light");
    el.remove();
  });

  it("easy add fetches the host key's read relays into the host settings", async () => {
    const me = makeAuthor();
    seedRelays(["wss://r0.example.com"]);
    localStorage.setItem("tentacle-pubkey", me.pk);
    const { el, sockets } = await mount(0);
    const ws = FakeWS.instances[FakeWS.instances.length - 1];
    ws.open();
    await flush();
    expect(sockets).toEqual([]);
    (el.shadowRoot?.querySelector(".easywrap") as HTMLElement)?.dispatchEvent(new Event("action"));
    await flush();
    const query = FakeWS.instances[FakeWS.instances.length - 1];
    expect(query).not.toBe(ws);
    expect(query.url).toBe("wss://r0.example.com");
    query.open();
    const req = query.sent.find((m) => m[0] === "REQ" && m[1] === "tentacle-oneshot");
    expect(req).toEqual([
      "REQ",
      "tentacle-oneshot",
      { kinds: [10002], authors: [me.pk], limit: 1 },
    ]);
    query.push([
      "EVENT",
      "tentacle-oneshot",
      signed(me, 10002, "", [["r", "wss://read.example.com", "read"]]),
    ]);
    query.push(["EOSE", "tentacle-oneshot"]);
    await waitFor(() => el.shadowRoot?.querySelectorAll(".chip").length === 2);
    expect(el.shadowRoot?.querySelectorAll(".node")).toHaveLength(2);
    const saved = JSON.parse(localStorage.getItem("tentacle-settings") ?? "{}") as {
      relays: { url: string; on: boolean }[];
    };
    expect(saved.relays.map((r) => r.url)).toEqual([
      "wss://r0.example.com",
      "wss://read.example.com",
    ]);
    el.remove();
  });
});

describe("TentacleViewer review regressions", () => {
  it("serializes concurrent host clearLocalData without duplicating nodes", async () => {
    seedRelays(["wss://host.example.com"]);
    const { el } = await mount(0);
    await Promise.all([clearLocalData(el), clearLocalData(el), clearLocalData(el)]);
    expect(el.shadowRoot?.querySelectorAll(".node")).toHaveLength(0);
    expect(el.shadowRoot?.querySelectorAll(".chip")).toHaveLength(0);
    expect(localStorage.getItem("tentacle-settings")).toBeNull();
    el.remove();
  });

  it("serializes concurrent viewer clearCache without duplicating nodes", async () => {
    const el = await mountViewer({ relays: "wss://host.example.com" });
    await Promise.all([el.clearCache(), el.clearCache(), el.clearCache()]);
    expect(el.shadowRoot?.querySelectorAll(".node")).toHaveLength(1);
    expect(el.shadowRoot?.querySelectorAll(".chip")).toHaveLength(0);
    el.remove();
  });

  it("does not fire tentacle-ready or read window.nostr after fixing an invalid attribute", async () => {
    const pk = "e".repeat(64);
    let reads = 0;
    (window as unknown as { nostr?: unknown }).nostr = {
      getPublicKey: async () => {
        reads += 1;
        return pk;
      },
    };
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const el = document.createElement("tentacle-viewer") as ViewerEl;
    el.setAttribute("pubkey", "session");
    let ready = 0;
    el.addEventListener("tentacle-ready", () => {
      ready += 1;
    });
    document.body.appendChild(el);
    await flush();
    expect(el.shadowRoot?.innerHTML).toBe("");
    expect(reads).toBe(0);
    expect(error).toHaveBeenCalledTimes(1);
    expect(ready).toBe(0);
    el.removeAttribute("pubkey");
    await flush();
    expect(el.shadowRoot?.querySelector(".stage")).not.toBeNull();
    expect(ready).toBe(0);
    el.setAttribute("theme", "bogus");
    await flush();
    expect(el.shadowRoot?.querySelector(".stage")).toBeNull();
    expect(error).toHaveBeenCalledTimes(2);
    el.removeAttribute("theme");
    await flush();
    expect(el.shadowRoot?.querySelector(".stage")).not.toBeNull();
    expect(reads).toBe(0);
    expect(error).toHaveBeenCalledTimes(2);
    expect(ready).toBe(0);
    el.remove();
    error.mockRestore();
    delete (window as unknown as { nostr?: unknown }).nostr;
  });

  it("empties on relays removal, and the host loads the latest stored relays on reconnect", async () => {
    localStorage.setItem(
      "tentacle-settings",
      JSON.stringify({
        relays: [{ url: "wss://old.example.com", on: true }],
        positions: {},
      }),
    );
    const { el, viewer } = await mount(0);
    viewer.setAttribute("relays", "wss://host.example.com");
    await flush();
    expect(el.shadowRoot?.querySelectorAll(".node")).toHaveLength(1);
    localStorage.setItem(
      "tentacle-settings",
      JSON.stringify({
        relays: [{ url: "wss://new.example.com", on: true }],
        positions: {},
      }),
    );
    viewer.removeAttribute("relays");
    await flush();
    expect(el.shadowRoot?.querySelectorAll(".node")).toHaveLength(0);
    expect(el.shadowRoot?.querySelector(".chip")?.textContent).toContain("old.example.com");
    el.remove();
    const { el: reloaded } = await mount(0);
    expect(reloaded.shadowRoot?.querySelectorAll(".node")).toHaveLength(1);
    expect(reloaded.shadowRoot?.querySelector(".chip")?.textContent).toContain("new.example.com");
    reloaded.remove();
  });
});

describe("host clear races and invalid key changes", () => {
  function seedClearSettings() {
    localStorage.setItem(
      "tentacle-settings",
      JSON.stringify({
        relays: [{ url: "wss://mine.example.com", on: true }],
        positions: { "wss://mine.example.com": { x: 0.2, y: 0.3 } },
        theme: "dark",
        feed: "buzz",
        dataSaver: true,
      }),
    );
  }

  function gateShellCache() {
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    Object.defineProperty(globalThis, "caches", {
      configurable: true,
      value: {
        keys: async () => {
          await gate;
          return ["tentacle-test"];
        },
        delete: async () => true,
      },
    });
    return {
      release,
      restore: () => {
        delete (globalThis as { caches?: unknown }).caches;
      },
    };
  }

  function saverChecked(el: HTMLElement): boolean {
    return !!(el.shadowRoot?.querySelector(".saverbtn") as { checked?: boolean } | null)?.checked;
  }

  afterEach(() => {
    delete (globalThis as { caches?: unknown }).caches;
    delete (window as unknown as { nostr?: unknown }).nostr;
  });

  it("rejects edits while clearing and does not revive settings after disconnect", async () => {
    seedClearSettings();
    const { el } = await mount(0);
    expect(el.shadowRoot?.querySelectorAll(".node")).toHaveLength(1);
    expect(saverChecked(el)).toBe(true);
    const gate = gateShellCache();
    try {
      const clearing = clearLocalData(el);
      const input = el.shadowRoot?.querySelector(".addbox input") as HTMLInputElement;
      input.value = "wss://late.example.com";
      expect(
        captureErrors(() => input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter" })))
          .length,
      ).toBeGreaterThan(0);
      expect(input.value).toBe("wss://late.example.com");
      const saver = el.shadowRoot?.querySelector(".saverbtn") as HTMLElement & {
        checked?: boolean;
      };
      saver.checked = false;
      expect(captureErrors(() => saver.dispatchEvent(new Event("change"))).length).toBeGreaterThan(
        0,
      );
      expect(saverChecked(el)).toBe(true);
      const feedSeg = el.shadowRoot?.querySelector(
        ".feedpanel ui-segmented-control",
      ) as unknown as { value?: string } & HTMLElement;
      feedSeg.value = "public";
      expect(
        captureErrors(() => feedSeg.dispatchEvent(new Event("change"))).length,
      ).toBeGreaterThan(0);
      const themeSeg = el.shadowRoot?.querySelector(
        ".themebar ui-segmented-control",
      ) as unknown as { value?: string } & HTMLElement;
      themeSeg.value = "light";
      expect(
        captureErrors(() => themeSeg.dispatchEvent(new Event("change"))).length,
      ).toBeGreaterThan(0);
      gate.release();
      await clearing;
    } finally {
      gate.restore();
    }
    expect(localStorage.getItem("tentacle-settings")).toBeNull();
    el.remove();
    const { el: reloaded, viewer } = await mount(0);
    expect(reloaded.shadowRoot?.querySelectorAll(".node")).toHaveLength(0);
    expect(reloaded.shadowRoot?.querySelectorAll(".chip")).toHaveLength(0);
    expect(saverChecked(reloaded)).toBe(false);
    expect(reloaded.getAttribute("data-theme")).toBeNull();
    expect(viewer.getAttribute("relays")).toBeNull();
    expect(viewer.getAttribute("feed")).toBeNull();
    reloaded.remove();
  });

  it("reconnects during viewer clearCache and finishes clearing", async () => {
    const el = document.createElement("tentacle-viewer") as ViewerEl;
    el.setAttribute("relays", "wss://mine.example.com");
    const fn = vi.fn();
    el.addEventListener("tentacle-ready", fn);
    document.body.appendChild(el);
    await flush();
    const gate = gateShellCache();
    try {
      const clearing = el.clearCache();
      el.remove();
      document.body.appendChild(el);
      gate.release();
      await clearing;
    } finally {
      gate.restore();
    }
    await flush();
    expect(fn).not.toHaveBeenCalled();
    expect(el.shadowRoot?.querySelectorAll(".node")).toHaveLength(1);
    el.remove();
  });

  it("follows a clear from another tab and loads stored settings again on reconnect", async () => {
    seedClearSettings();
    const { el } = await mount(0);
    expect(el.shadowRoot?.querySelectorAll(".node")).toHaveLength(1);
    const old = localStorage.getItem("tentacle-settings");
    localStorage.removeItem("tentacle-settings");
    window.dispatchEvent(
      new StorageEvent("storage", { key: "tentacle-settings", oldValue: old, newValue: null }),
    );
    await waitFor(() => el.shadowRoot?.querySelectorAll(".node").length === 0);
    expect(localStorage.getItem("tentacle-settings")).toBeNull();
    el.remove();
    seedClearSettings();
    const { el: reloaded } = await mount(0);
    expect(reloaded.shadowRoot?.querySelectorAll(".node")).toHaveLength(1);
    reloaded.remove();
    localStorage.removeItem("tentacle-settings");
    const { el: cleared } = await mount(0);
    expect(cleared.shadowRoot?.querySelectorAll(".node")).toHaveLength(0);
    cleared.remove();
  });

  it("does not revive settings when invalidated during clear, and applies the key on recovery", async () => {
    seedClearSettings();
    const first = makeAuthor();
    const second = makeAuthor();
    localStorage.setItem("tentacle-pubkey", first.pk);
    const { el, viewer } = await mount(0);
    expect(viewer.getAttribute("pubkey")).toBe(first.pk);
    const gate = gateShellCache();
    try {
      const clearing = clearLocalData(el);
      await flush();
      viewer.setAttribute("theme", "bogus");
      viewer.setAttribute("pubkey", second.pk);
      expect(viewer.shadowRoot?.querySelector(".stage")).toBeNull();
      gate.release();
      await clearing;
    } finally {
      gate.restore();
    }
    expect(localStorage.getItem("tentacle-settings")).toBeNull();
    expect(localStorage.getItem("tentacle-pubkey")).toBeNull();
    expect(viewer.getAttribute("theme")).toBeNull();
    expect(viewer.getAttribute("pubkey")).toBe(second.pk);
    expect(viewer.shadowRoot?.querySelector(".stage")).not.toBeNull();
    expect(el.shadowRoot?.querySelectorAll(".node")).toHaveLength(0);
    expect(saverChecked(el)).toBe(false);
    el.remove();
  });

  it("does not revive settings when the language changes during clear", async () => {
    seedClearSettings();
    const { el } = await mount(0);
    const gate = gateShellCache();
    try {
      const clearing = clearLocalData(el);
      el.setAttribute("lang", "en");
      await flush();
      expect(el.shadowRoot?.querySelector(".toolbar .toolbtn")?.getAttribute("aria-label")).toBe(
        "Relay settings",
      );
      gate.release();
      await clearing;
    } finally {
      gate.restore();
    }
    expect(localStorage.getItem("tentacle-settings")).toBeNull();
    expect(el.shadowRoot?.querySelectorAll(".node")).toHaveLength(0);
    expect(el.shadowRoot?.querySelectorAll(".chip")).toHaveLength(0);
    expect(saverChecked(el)).toBe(false);
    el.remove();
  });

  it("clears local data while an invalid attribute hides the viewer", async () => {
    seedClearSettings();
    const { el, viewer } = await mount(0);
    viewer.setAttribute("theme", "bogus");
    await flush();
    expect(viewer.shadowRoot?.querySelector(".stage")).toBeNull();
    expect(el.shadowRoot?.querySelector(".toolbar")).not.toBeNull();
    await clearLocalData(el);
    expect(localStorage.getItem("tentacle-settings")).toBeNull();
    expect(viewer.getAttribute("theme")).toBeNull();
    expect(viewer.shadowRoot?.querySelector(".stage")).not.toBeNull();
    expect(el.shadowRoot?.querySelectorAll(".node")).toHaveLength(0);
    expect(saverChecked(el)).toBe(false);
    el.remove();
  });

  it("stays hidden for session with another invalid attribute and never reads window.nostr", async () => {
    const pk = "f".repeat(64);
    let reads = 0;
    (window as unknown as { nostr?: unknown }).nostr = {
      getPublicKey: async () => {
        reads += 1;
        return pk;
      },
    };
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const el = document.createElement("tentacle-viewer") as ViewerEl;
      el.setAttribute("relays", "wss://r0.example.com");
      el.setAttribute("feed", "follow");
      el.setAttribute("pubkey", "session");
      el.setAttribute("theme", "bogus");
      document.body.appendChild(el);
      await flush();
      expect(el.shadowRoot?.innerHTML).toBe("");
      expect(error).toHaveBeenCalledWith(
        "tentacle-viewer: invalid theme, pubkey attribute value; viewer is not displayed",
      );
      expect(warn).not.toHaveBeenCalled();
      expect(reads).toBe(0);
      el.removeAttribute("theme");
      await flush();
      expect(el.shadowRoot?.innerHTML).toBe("");
      expect(error).toHaveBeenCalledWith(
        "tentacle-viewer: invalid pubkey attribute value; viewer is not displayed",
      );
      expect(warn).not.toHaveBeenCalled();
      expect(reads).toBe(0);
      el.removeAttribute("pubkey");
      await flush();
      expect(el.shadowRoot?.querySelector(".stage")).not.toBeNull();
      expect(reads).toBe(0);
      const ws = FakeWS.instances[FakeWS.instances.length - 1];
      ws.open();
      await flush();
      expect(ws.sent.some((m) => m[0] === "REQ" && m[1] === "tentacle-contacts")).toBe(false);
      el.remove();
    } finally {
      warn.mockRestore();
      error.mockRestore();
    }
  });
});
