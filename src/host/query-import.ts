import { QUERY_RELAY_LIMIT } from "../constants";
import { isLocalRelayUrl, normalizeRelayUrl } from "../core/text";
import {
  parseCustomThemeAttribute,
  parseFeedAttribute,
  parseThemeAttribute,
} from "../viewer/attributes";
import type { Settings } from "./settings";

const QUERY_KEYS = ["relays", "feed", "theme", "custom-theme", "data-saver", "lang"] as const;

export interface QueryImport {
  settings: Settings;
  lang: string | null | undefined;
  recognized: boolean;
  changed: boolean;
  invalid: string[];
}

function parseQueryRelays(values: string[]): Settings["relays"] | null {
  const tokens = values.flatMap((value) => {
    const trimmed = value.trim();
    return trimmed === "" ? [] : trimmed.split(/\s+/);
  });
  if (tokens.length === 0) return [];
  const urls = tokens.map((token) => normalizeRelayUrl(token));
  if (urls.some((url) => url === null)) return null;
  const kept = [...new Set(urls as string[])].filter((url) => !isLocalRelayUrl(url));
  if (kept.length === 0) return null;
  return kept.slice(0, QUERY_RELAY_LIMIT).map((url) => ({ url, on: true }));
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

export function applyQueryImport(search: string, settings: Settings): QueryImport {
  const params = new URLSearchParams(search);
  const recognized = QUERY_KEYS.some((key) => params.has(key));
  const invalid: string[] = [];
  const next: Settings = { ...settings };
  const applied = { count: 0 };
  const langValue = params.get("lang");
  const lang = langValue === null ? undefined : parseQueryLang(langValue);

  const relayValues = params.getAll("relays");
  if (relayValues.length > 0) {
    const relays = parseQueryRelays(relayValues);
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
    lang,
    recognized,
    changed: applied.count > 0,
    invalid,
  };
}

export function stripQueryImport(search: string): string {
  const body = search.startsWith("?") ? search.slice(1) : search;
  const kept = body.split("&").filter((part) => {
    if (part === "") return false;
    const key = [...new URLSearchParams(part).keys()][0];
    return !(QUERY_KEYS as readonly string[]).includes(key);
  });
  return kept.length > 0 ? `?${kept.join("&")}` : "";
}
