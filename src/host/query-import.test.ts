import { npubEncode, nprofileEncode } from "nostr-tools/nip19";
import { describe, expect, it } from "vitest";
import { QUERY_RELAY_LIMIT } from "../constants";
import { applyQueryImport, stripQueryImport, stripQueryParam } from "./query-import";
import type { Settings } from "./settings";

const base = (): Settings => ({
  relays: [
    { url: "wss://old.example.com", on: false },
    { url: "wss://keep.example.com", on: true },
  ],
  positions: {
    "wss://old.example.com": { x: 0.1, y: 0.2 },
    "wss://keep.example.com": { x: 0.3, y: 0.4 },
  },
  pubkey: "a".repeat(64),
  legacyPubkey: "b".repeat(64),
  feed: "follow",
  theme: "dark",
  customTheme: { bg: "#000000", surface: "#111111", accent: "#222222" },
  dataSaver: true,
});

describe("applyQueryImport", () => {
  it("leaves settings alone without recognized parameters", () => {
    const result = applyQueryImport("?other=1", base());
    expect(result.recognized).toBe(false);
    expect(result.changed).toBe(false);
    expect(result.invalid).toEqual([]);
    expect(result.pubkey).toBeUndefined();
    expect(result.lang).toBeUndefined();
    expect(result.settings).toEqual(base());
  });

  it("imports every recognized parameter and replaces relays", () => {
    const search =
      "?relays=wss%3A%2F%2Fkeep.example.com%2F+wss%3A%2F%2Fnew.example.com" +
      "&relays=wss%3A%2F%2Fnew.example.com" +
      `&pubkey=${npubEncode("c".repeat(64))}` +
      "&feed=buzz&theme=custom&custom-theme=%23aabbcc%2C%23ddeeff%2C%23112233" +
      "&data-saver&lang=en-US";
    const result = applyQueryImport(search, base());
    expect(result.recognized).toBe(true);
    expect(result.changed).toBe(true);
    expect(result.invalid).toEqual([]);
    expect(result.pubkey).toBe("c".repeat(64));
    expect(result.settings.pubkey).toBe("c".repeat(64));
    expect(result.settings.legacyPubkey).toBe("b".repeat(64));
    expect(result.lang).toBe("en-US");
    expect(result.settings.relays).toEqual([
      { url: "wss://keep.example.com", on: true },
      { url: "wss://new.example.com", on: true },
    ]);
    expect(result.settings.positions).toEqual({
      "wss://keep.example.com": { x: 0.3, y: 0.4 },
    });
    expect(result.settings.feed).toBe("buzz");
    expect(result.settings.theme).toBe("custom");
    expect(result.settings.customTheme).toEqual({
      bg: "#aabbcc",
      surface: "#ddeeff",
      accent: "#112233",
    });
    expect(result.settings.dataSaver).toBe(true);
  });

  it("resets keys given empty values", () => {
    const result = applyQueryImport(
      "?relays=&pubkey=&feed=&theme=&custom-theme=&data-saver=0&lang=",
      base(),
    );
    expect(result.invalid).toEqual([]);
    expect(result.changed).toBe(true);
    expect(result.pubkey).toBeNull();
    expect(result.settings.pubkey).toBeUndefined();
    expect(result.settings.legacyPubkey).toBe("b".repeat(64));
    expect(result.lang).toBeNull();
    expect(result.settings.relays).toEqual([]);
    expect(result.settings.positions).toEqual({});
    expect(result.settings.feed).toBeUndefined();
    expect(result.settings.theme).toBeUndefined();
    expect(result.settings.customTheme).toBeUndefined();
    expect(result.settings.dataSaver).toBeUndefined();
  });

  it("imports pubkey as hex, npub, or nprofile and keeps the first value", () => {
    const pk = "d".repeat(64);
    expect(applyQueryImport(`?pubkey=${pk}`, base()).pubkey).toBe(pk);
    expect(applyQueryImport(`?pubkey=${npubEncode(pk)}`, base()).settings.pubkey).toBe(pk);
    expect(
      applyQueryImport(`?pubkey=${nprofileEncode({ pubkey: pk, relays: [] })}`, base()).pubkey,
    ).toBe(pk);
    const repeated = applyQueryImport(`?pubkey=${pk}&pubkey=${"e".repeat(64)}`, base());
    expect(repeated.pubkey).toBe(pk);
    expect(repeated.changed).toBe(true);
    expect(applyQueryImport("?pubkey=%20", base()).pubkey).toBeNull();
    const invalid = applyQueryImport("?pubkey=session", base());
    expect(invalid.invalid).toEqual(["pubkey"]);
    expect(invalid.changed).toBe(false);
    expect(invalid.settings.pubkey).toBe("a".repeat(64));
  });

  it("accepts public feed and data-saver spellings", () => {
    expect(applyQueryImport("?feed=public", base()).settings.feed).toBeUndefined();
    expect(
      applyQueryImport("?data-saver=1", { ...base(), dataSaver: undefined }).settings.dataSaver,
    ).toBe(true);
    expect(
      applyQueryImport("?data-saver=true", { ...base(), dataSaver: undefined }).settings.dataSaver,
    ).toBe(true);
    expect(
      applyQueryImport("?data-saver=%20true%20", { ...base(), dataSaver: undefined }).settings
        .dataSaver,
    ).toBe(true);
    expect(applyQueryImport("?data-saver=TRUE", base()).invalid).toEqual(["data-saver"]);
    expect(applyQueryImport("?data-saver=false", base()).settings.dataSaver).toBeUndefined();
  });

  it("ignores invalid keys one by one and applies the rest", () => {
    const result = applyQueryImport(
      "?relays=https%3A%2F%2Frelay.example.com&pubkey=nope&feed=nope&theme=nope&custom-theme=red&data-saver=maybe&lang=%21ja&theme=light",
      base(),
    );
    expect(result.recognized).toBe(true);
    expect(result.invalid).toEqual([
      "relays",
      "pubkey",
      "feed",
      "theme",
      "custom-theme",
      "data-saver",
      "lang",
    ]);
    expect(result.changed).toBe(false);
    expect(result.pubkey).toBeUndefined();
    expect(result.lang).toBeUndefined();
    expect(result.settings).toEqual(base());
    const partial = applyQueryImport("?feed=nope&theme=light", base());
    expect(partial.invalid).toEqual(["feed"]);
    expect(partial.changed).toBe(true);
    expect(partial.settings.feed).toBe("follow");
    expect(partial.settings.theme).toBe("light");
  });

  it("excludes local relays and rejects an all-local set", () => {
    const mixed = applyQueryImport(
      "?relays=ws%3A%2F%2F127.0.0.1%3A8080+wss%3A%2F%2Frelay.example.com+ws%3A%2F%2Fprinter.local",
      base(),
    );
    expect(mixed.invalid).toEqual([]);
    expect(mixed.settings.relays).toEqual([{ url: "wss://relay.example.com", on: true }]);
    const localOnly = applyQueryImport("?relays=ws%3A%2F%2F192.168.1.2", base());
    expect(localOnly.invalid).toEqual(["relays"]);
    expect(localOnly.changed).toBe(false);
    expect(localOnly.settings.relays).toEqual(base().relays);
  });

  it("excludes ws relays only on a secure page", () => {
    const search = "?relays=ws%3A%2F%2Fplain.example.com+wss%3A%2F%2Fsecure.example.com";
    expect(applyQueryImport(search, base()).settings.relays).toEqual([
      { url: "ws://plain.example.com", on: true },
      { url: "wss://secure.example.com", on: true },
    ]);
    expect(applyQueryImport(search, base(), true).settings.relays).toEqual([
      { url: "wss://secure.example.com", on: true },
    ]);
    const plainOnly = applyQueryImport("?relays=ws%3A%2F%2Fplain.example.com", base(), true);
    expect(plainOnly.invalid).toEqual(["relays"]);
    expect(plainOnly.changed).toBe(false);
    expect(plainOnly.settings.relays).toEqual(base().relays);
  });

  it("caps imported relays", () => {
    const urls = Array.from(
      { length: QUERY_RELAY_LIMIT + 3 },
      (_, i) => `wss://relay${i}.example.com`,
    );
    expect(QUERY_RELAY_LIMIT).toBe(32);
    const result = applyQueryImport(`?relays=${encodeURIComponent(urls.join(" "))}`, base());
    expect(result.settings.relays).toHaveLength(QUERY_RELAY_LIMIT);
    expect(result.settings.relays[0].url).toBe("wss://relay0.example.com");
    expect(result.settings.relays[QUERY_RELAY_LIMIT - 1].url).toBe(
      `wss://relay${QUERY_RELAY_LIMIT - 1}.example.com`,
    );
  });

  it("rejects a relay set with one invalid relay among valid ones", () => {
    const result = applyQueryImport(
      "?relays=wss%3A%2F%2Frelay.example.com++https%3A%2F%2Frelay.example.com",
      base(),
    );
    expect(result.invalid).toEqual(["relays"]);
    expect(result.settings.relays).toEqual(base().relays);
    const spaced = applyQueryImport(
      "?relays=%20wss%3A%2F%2Frelay.example.com++wss%3A%2F%2Fother.example.com%20",
      base(),
    );
    expect(spaced.invalid).toEqual([]);
    expect(spaced.settings.relays).toEqual([
      { url: "wss://relay.example.com", on: true },
      { url: "wss://other.example.com", on: true },
    ]);
  });

  it("recognizes custom-theme on its own", () => {
    const result = applyQueryImport("?custom-theme=%23aabbcc%2C%23ddeeff%2C%23112233", base());
    expect(result.recognized).toBe(true);
    expect(stripQueryImport("?custom-theme=%23aabbcc&other=1")).toBe("?other=1");
  });

  it("marks single-key imports as changed", () => {
    expect(applyQueryImport("?feed=buzz", base()).changed).toBe(true);
    expect(applyQueryImport("?relays=wss%3A%2F%2Frelay.example.com", base()).changed).toBe(true);
    expect(
      applyQueryImport("?custom-theme=%23aabbcc%2C%23ddeeff%2C%23112233", base()).changed,
    ).toBe(true);
    expect(applyQueryImport("?data-saver", base()).changed).toBe(true);
    expect(applyQueryImport("?theme=light", base()).changed).toBe(true);
    expect(applyQueryImport(`?pubkey=${"f".repeat(64)}`, base()).changed).toBe(true);
    expect(applyQueryImport("?pubkey=", base()).changed).toBe(true);
  });

  it("trims lang and rejects trailing junk", () => {
    expect(applyQueryImport("?lang=%20ja%20", base()).lang).toBe("ja");
    const junk = applyQueryImport("?lang=ja!", base());
    expect(junk.invalid).toEqual(["lang"]);
    expect(junk.lang).toBeUndefined();
  });

  it("does not mark lang-only imports as changed", () => {
    const result = applyQueryImport("?lang=ja_JP", base());
    expect(result.recognized).toBe(true);
    expect(result.changed).toBe(false);
    expect(result.lang).toBe("ja_JP");
    expect(result.settings).toEqual(base());
  });

  it("does not let excluded local relays consume the cap", () => {
    const urls = Array.from({ length: 32 }, (_, i) => `wss://relay${i}.example.com`);
    const result = applyQueryImport(
      `?relays=${encodeURIComponent(["ws://127.0.0.1", ...urls].join(" "))}`,
      base(),
    );
    expect(result.settings.relays).toHaveLength(32);
    expect(result.settings.relays[31].url).toBe("wss://relay31.example.com");
  });

  it("keeps the first value of a repeated scalar key", () => {
    const result = applyQueryImport("?theme=light&theme=dark&lang=ja&lang=en", base());
    expect(result.settings.theme).toBe("light");
    expect(result.lang).toBe("ja");
  });
});

describe("stripQueryImport", () => {
  it("removes recognized keys and keeps unknown ones verbatim", () => {
    expect(
      stripQueryImport("?feed=buzz&other=a%20b&relays=wss%3A%2F%2Fx.example.com&pubkey=npub1x"),
    ).toBe("?other=a%20b");
    expect(stripQueryImport("?theme=dark&lang=ja")).toBe("");
    expect(stripQueryImport("")).toBe("");
    expect(stripQueryImport("?")).toBe("");
    expect(stripQueryImport("feed=buzz&other=1")).toBe("?other=1");
  });

  it("removes a single key and keeps the rest verbatim", () => {
    expect(stripQueryParam("?pubkey=npub1x&theme=dark&other=a%20b", "pubkey")).toBe(
      "?theme=dark&other=a%20b",
    );
    expect(stripQueryParam("?theme=dark", "pubkey")).toBe("?theme=dark");
  });

  it("removes encoded recognized keys and keeps malformed ones", () => {
    expect(stripQueryImport("?%72elays=wss%3A%2F%2Fx.example.com&%zz=1")).toBe("?%zz=1");
    expect(stripQueryImport("?&data-saver&data-saver=0&other=1")).toBe("?other=1");
    expect(stripQueryImport("?data+saver=1&other=1")).toBe("?data+saver=1&other=1");
  });
});
