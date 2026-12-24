// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { npubEncode } from "nostr-tools/nip19";
import {
  hasNip07Extension,
  loginWithBunker,
  loginWithExtension,
  loginWithPubkeyInput,
  startNostrConnect,
} from "./login";

const mocks = vi.hoisted(() => ({
  connectParams: null as Record<string, unknown> | null,
  fromBunker: vi.fn(),
  signer: {
    connect: vi.fn(async () => {}),
    getPublicKey: vi.fn(async () => "d".repeat(64)),
    logout: vi.fn(async () => {}),
    close: vi.fn(async () => {}),
  },
}));

vi.mock("nostr-tools/nip46", () => ({
  parseBunkerInput: async (input: string) =>
    input.startsWith("bunker://")
      ? { relays: ["wss://relay.example.com"], pubkey: "e".repeat(64), secret: "secret-value" }
      : null,
  createNostrConnectURI: (params: Record<string, unknown>) => {
    mocks.connectParams = params;
    return "nostrconnect://client?relay=wss%3A%2F%2Frelay.example.com";
  },
  BunkerSigner: {
    fromBunker: (...args: unknown[]) => {
      mocks.fromBunker(...args);
      return mocks.signer;
    },
    fromURI: (_secret: unknown, _uri: string, _params: unknown, signal: AbortSignal) =>
      new Promise((_resolve, reject) => {
        signal.addEventListener("abort", () => reject(new Error("aborted")));
      }),
  },
}));

afterEach(() => {
  delete (window as unknown as { nostr?: unknown }).nostr;
  vi.clearAllMocks();
});

describe("login boundary", () => {
  it("returns only the public key from an extension", async () => {
    (window as unknown as { nostr: unknown }).nostr = {
      getPublicKey: async () => "a".repeat(64),
    };
    await expect(loginWithExtension()).resolves.toBe("a".repeat(64));
  });

  it("reports a missing extension", async () => {
    await expect(loginWithExtension()).rejects.toMatchObject({ kind: "unavailable" });
  });

  it("detects an extension only when getPublicKey is callable", () => {
    expect(hasNip07Extension()).toBe(false);
    (window as unknown as { nostr: unknown }).nostr = {};
    expect(hasNip07Extension()).toBe(false);
    (window as unknown as { nostr: unknown }).nostr = { getPublicKey: "yes" };
    expect(hasNip07Extension()).toBe(false);
    (window as unknown as { nostr: unknown }).nostr = {
      getPublicKey: async () => "a".repeat(64),
    };
    expect(hasNip07Extension()).toBe(true);
  });

  it("accepts npub input and refuses other input", async () => {
    const pk = "b".repeat(64);
    await expect(loginWithPubkeyInput(npubEncode(pk))).resolves.toBe(pk);
    await expect(loginWithPubkeyInput("nsec1qqqq")).rejects.toMatchObject({ kind: "invalid" });
  });

  it("resolves name@domain through NIP-05", async () => {
    const pk = "b".repeat(64);
    const fetchMock = vi.fn(async () => ({
      status: 200,
      json: async () => ({ names: { alice: pk } }),
    }));
    vi.stubGlobal("fetch", fetchMock);
    try {
      await expect(loginWithPubkeyInput("Alice@Example.com")).resolves.toBe(pk);
      expect(fetchMock).toHaveBeenCalledWith(
        "https://example.com/.well-known/nostr.json?name=alice",
        expect.objectContaining({ headers: { Accept: "application/json" }, redirect: "manual" }),
      );
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("refuses name@domain that NIP-05 cannot resolve", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({ status: 200, json: async () => ({ names: {} }) })),
    );
    try {
      await expect(loginWithPubkeyInput("alice@example.com")).rejects.toMatchObject({
        kind: "invalid",
      });
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("reports NIP-05 communication failure separately", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({ status: 302, json: async () => ({}) })),
    );
    try {
      await expect(loginWithPubkeyInput("alice@example.com")).rejects.toMatchObject({
        kind: "failed",
      });
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("connects to a bunker, reads the public key, and logs out", async () => {
    await expect(loginWithBunker("bunker://abc?relay=wss://relay.example.com")).resolves.toBe(
      "d".repeat(64),
    );
    expect(mocks.fromBunker).toHaveBeenCalledWith(
      expect.anything(),
      {
        relays: ["wss://relay.example.com"],
        pubkey: "e".repeat(64),
        secret: "secret-value",
      },
      { onauth: undefined },
    );
    expect(mocks.signer.connect).toHaveBeenCalledWith({ name: "Tentacle" }, ["get_public_key"]);
    expect(mocks.signer.logout).toHaveBeenCalled();
    await expect(loginWithBunker("not a bunker")).rejects.toMatchObject({ kind: "invalid" });
  });

  it("does not wait long for a signer that never answers logout", async () => {
    vi.useFakeTimers();
    try {
      mocks.signer.logout.mockImplementationOnce(() => new Promise<void>(() => {}));
      const promise = loginWithBunker("bunker://abc?relay=wss://relay.example.com");
      await vi.advanceTimersByTimeAsync(2000);
      await expect(promise).resolves.toBe("d".repeat(64));
      expect(mocks.signer.close).toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("asks Connect only for the public key and can cancel", async () => {
    vi.stubGlobal("crypto", {
      getRandomValues: (bytes: Uint8Array) => bytes.fill(0xab),
    });
    const connect = (() => {
      try {
        return startNostrConnect();
      } finally {
        vi.unstubAllGlobals();
      }
    })();
    expect(mocks.connectParams?.perms).toEqual(["get_public_key"]);
    expect(mocks.connectParams?.secret).toBe("ab".repeat(16));
    connect.cancel();
    await expect(connect.promise).rejects.toMatchObject({ kind: "failed" });
  });
});
