import { SETTINGS_KEY } from "../constants";
import type { LiveFeedMode } from "../core/pool";
import { normalizeRelayUrl, parsePubkey } from "../core/text";
import { isValidCustomTheme, type CustomTheme } from "./theme/custom-theme";

export interface RelayEntry {
  url: string;
  on: boolean;
}

export interface Settings {
  relays: RelayEntry[];
  positions: Record<string, { x: number; y: number }>;
  pubkey?: string;
  legacyPubkey?: string;
  feed?: "follow" | "buzz";
  followees?: string[];
  theme?: string;
  customTheme?: CustomTheme;
  dataSaver?: boolean;
}

export type FeedMode = LiveFeedMode;

export function isFollowFeed(settings: Settings): boolean {
  return settings.feed === "follow";
}

export function followAvailable(settings: Settings, showLogin: boolean): boolean {
  return showLogin || !!settings.pubkey;
}

export function feedMode(settings: Settings, buzzEnabled: boolean, followEnabled = true): FeedMode {
  if (isFollowFeed(settings) && followEnabled) return "follow";
  if (settings.feed === "buzz" && buzzEnabled) return "buzz";
  return "public";
}

export const onRelays = (s: Settings): string[] => s.relays.filter((r) => r.on).map((r) => r.url);

function isRelayEntry(r: unknown): r is RelayEntry {
  if (!r || typeof r !== "object") return false;
  const { url, on } = r as { url?: unknown; on?: unknown };
  return typeof url === "string" && typeof on === "boolean";
}

function validPositions(raw: unknown): Record<string, { x: number; y: number }> {
  if (!raw || typeof raw !== "object") return {};
  return Object.fromEntries(
    Object.entries(raw as Record<string, unknown>).filter(([, v]) => {
      if (!v || typeof v !== "object") return false;
      const { x, y } = v as { x?: unknown; y?: unknown };
      return Number.isFinite(x) && Number.isFinite(y);
    }),
  ) as Record<string, { x: number; y: number }>;
}

function relayEntries(raw: RelayEntry[]): RelayEntry[] {
  const seen = new Set<string>();
  return raw.flatMap((r) => {
    const url = normalizeRelayUrl(r.url);
    if (!url || seen.has(url)) return [];
    seen.add(url);
    return [{ url, on: r.on }];
  });
}

const scrubWarning = { shown: false };

export function loadSettings(): Settings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (raw) {
      const p = JSON.parse(raw) as Settings;
      if (Array.isArray(p.relays) && p.relays.every(isRelayEntry)) {
        const loaded: Settings = {
          relays: relayEntries(p.relays),
          positions: validPositions(p.positions),
          legacyPubkey:
            typeof p.pubkey === "string" ? (parsePubkey(p.pubkey) ?? undefined) : undefined,
          feed:
            p.feed === "follow" || p.feed === "buzz"
              ? p.feed
              : p.feed === "recommend"
                ? "buzz"
                : undefined,
          theme:
            p.theme === "light" || p.theme === "dark" || p.theme === "custom" ? p.theme : undefined,
          customTheme: isValidCustomTheme(p.customTheme) ? p.customTheme : undefined,
          dataSaver: p.dataSaver === true ? true : undefined,
        };
        const known = new Set([
          "relays",
          "positions",
          "pubkey",
          "feed",
          "theme",
          "customTheme",
          "dataSaver",
        ]);
        if (Object.keys(p).some((k) => !known.has(k))) {
          try {
            localStorage.setItem(
              SETTINGS_KEY,
              JSON.stringify(persistedSettings(loaded, {}, loaded)),
            );
            scrubWarning.shown = false;
          } catch (error) {
            if (!scrubWarning.shown) {
              scrubWarning.shown = true;
              console.warn("tentacle-viewer: failed to save settings", error);
            }
          }
        }
        return loaded;
      }
    }
  } catch {}
  // allow-comment
  // No relays are baked in: relays are the user's free choice (Nostr is
  // decentralized), so a first run starts empty until they add some.
  return { relays: [], positions: {} };
}

export interface HostConfig {
  relays?: RelayEntry[];
  theme?: string;
}

export function persistedSettings(
  settings: Settings,
  host: HostConfig,
  stored: Settings,
): Settings {
  const relays = host.relays ? stored.relays : settings.relays;
  const relayUrls = new Set(relays.map((r) => r.url));
  return {
    ...settings,
    relays,
    positions: Object.fromEntries(
      Object.entries(settings.positions).filter(([url]) => relayUrls.has(url)),
    ),
    pubkey: stored.legacyPubkey,
    legacyPubkey: undefined,
    followees: undefined,
    theme: host.theme ? stored.theme : settings.theme,
    customTheme: host.theme ? stored.customTheme : settings.customTheme,
  };
}
