import { QUERY_RELAY_LIMIT } from "../constants";
import { isLocalRelayUrl } from "../core/text";
import {
  parseCustomThemeAttribute,
  parseFeedAttribute,
  parsePubkeyAttribute,
  parseRelaysAttribute,
  parseThemeAttribute,
} from "../viewer/attributes";
import type { Settings } from "./settings";

const QUERY_KEYS = [
  "relays",
  "pubkey",
  "feed",
  "theme",
  "custom-theme",
  "data-saver",
  "lang",
] as const;

export interface QueryImport {
  settings: Settings;
  pubkey: string | null | undefined;
  lang: string | null | undefined;
  recognized: boolean;
  changed: boolean;
  invalid: string[];
}

function parseQueryRelays(values: string[], securePage: boolean): Settings["relays"] | null {
  const relays = parseRelaysAttribute(values.join(" "));
  if (relays === null || relays.length === 0) return relays;
  const kept = relays.filter(
    (relay) => !isLocalRelayUrl(relay.url) && !(securePage && relay.url.startsWith("ws://")),
  );
  return kept.length === 0 ? null : kept.slice(0, QUERY_RELAY_LIMIT);
}

function parseQueryPubkey(value: string | null): string | null | undefined {
  if (value === null) return undefined;
  if (value.trim() === "") return null;
  return parsePubkeyAttribute(value) ?? undefined;
}

function parseQueryDataSaver(value: string): boolean | undefined | null {
  const trimmed = value.trim();
  if (trimmed === "" || trimmed === "1" || trimmed === "true") return true;
  if (trimmed === "0" || trimmed === "false") return undefined;
  return null;
}

function parseQueryLang(value: string): string | null | undefined {
  const trimmed = value.trim();
  if (trimmed === "") return null;
  return /^[A-Za-z]{1,8}([_-][A-Za-z0-9]+)*$/.test(trimmed) ? trimmed : undefined;
}

export function applyQueryImport(
  search: string,
  settings: Settings,
  securePage = false,
): QueryImport {
  const params = new URLSearchParams(search);
  const recognized = QUERY_KEYS.some((key) => params.has(key));
  const invalid: string[] = [];
  const next: Settings = { ...settings };
  const applied = { count: 0 };
  const langValue = params.get("lang");
  const lang = langValue === null ? undefined : parseQueryLang(langValue);

  const relayValues = params.getAll("relays");
  if (relayValues.length > 0) {
    const relays = parseQueryRelays(relayValues, securePage);
    if (relays === null) invalid.push("relays");
    else {
      next.relays = relays;
      const kept = new Set(relays.map((relay) => relay.url));
      next.positions = Object.fromEntries(
        Object.entries(settings.positions).filter(([url]) => kept.has(url)),
      );
      applied.count += 1;
    }
  }

  const pubkeyValue = params.get("pubkey");
  const pubkey = parseQueryPubkey(pubkeyValue);
  if (pubkeyValue !== null) {
    if (pubkey === undefined) invalid.push("pubkey");
    else {
      if (pubkey) next.pubkey = pubkey;
      else delete next.pubkey;
      applied.count += 1;
    }
  }

  const feedValue = params.get("feed");
  if (feedValue !== null) {
    const feed = parseFeedAttribute(feedValue);
    if (feed === null) invalid.push("feed");
    else {
      next.feed = feed;
      applied.count += 1;
    }
  }

  const themeValue = params.get("theme");
  if (themeValue !== null) {
    const theme = parseThemeAttribute(themeValue);
    if (theme === null) invalid.push("theme");
    else {
      next.theme = theme;
      applied.count += 1;
    }
  }

  const customThemeValue = params.get("custom-theme");
  if (customThemeValue !== null) {
    const customTheme = parseCustomThemeAttribute(customThemeValue);
    if (customTheme === null) invalid.push("custom-theme");
    else {
      next.customTheme = customTheme;
      applied.count += 1;
    }
  }

  const dataSaverValue = params.get("data-saver");
  if (dataSaverValue !== null) {
    const dataSaver = parseQueryDataSaver(dataSaverValue);
    if (dataSaver === null) invalid.push("data-saver");
    else {
      next.dataSaver = dataSaver;
      applied.count += 1;
    }
  }

  if (langValue !== null && lang === undefined) invalid.push("lang");

  return {
    settings: next,
    pubkey,
    lang,
    recognized,
    changed: applied.count > 0,
    invalid,
  };
}

function stripQueryKeys(search: string, keys: readonly string[]): string {
  const body = search.startsWith("?") ? search.slice(1) : search;
  const kept = body.split("&").filter((part) => {
    if (part === "") return false;
    const key = [...new URLSearchParams(part).keys()][0];
    return !keys.includes(key);
  });
  return kept.length > 0 ? `?${kept.join("&")}` : "";
}

export function stripQueryImport(search: string): string {
  return stripQueryKeys(search, QUERY_KEYS);
}

export function stripQueryParam(search: string, key: string): string {
  return stripQueryKeys(search, [key]);
}
