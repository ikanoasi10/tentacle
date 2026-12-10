import { SETTINGS_KEY } from "../constants";
import { isPubkeyHex, normalizeRelayUrl } from "../core/text";
import { isValidCustomTheme, type CustomTheme } from "./custom-theme";

export interface RelayEntry {
  url: string;
  on: boolean;
}

export interface Settings {
  relays: RelayEntry[];
  positions: Record<string, { x: number; y: number }>;
  pubkey?: string;
  feed?: string;
  followees?: string[];
  theme?: string;
  customTheme?: CustomTheme;
  dataSaver?: boolean;
}

export const onRelays = (s: Settings): string[] => s.relays.filter((r) => r.on).map((r) => r.url);

function relayEntries(raw: unknown[]): RelayEntry[] {
  const seen = new Set<string>();
  return raw.flatMap((r) => {
    if (!r || typeof r !== "object") return [];
    const { url, on } = r as { url?: unknown; on?: unknown };
    const normalized = typeof url === "string" ? normalizeRelayUrl(url) : null;
    if (!normalized || seen.has(normalized)) return [];
    seen.add(normalized);
    return [{ url: normalized, on: on === true }];
  });
}

function isLegacy(p: Record<string, unknown>): boolean {
  return "removed" in p || (Array.isArray(p.relays) && p.relays.some((r) => typeof r === "string"));
}

export function loadSettings(): Settings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (raw) {
      const p = JSON.parse(raw) as Settings;
      if (Array.isArray(p.relays) && !isLegacy(p as Record<string, unknown>))
        return {
          relays: relayEntries(p.relays),
          positions: p.positions ?? {},
          pubkey: p.pubkey,
          feed: p.feed === "follow" ? "follow" : undefined,
          followees: Array.isArray(p.followees)
            ? [...new Set(p.followees.filter(isPubkeyHex))]
            : undefined,
          theme:
            p.theme === "light" || p.theme === "dark" || p.theme === "custom" ? p.theme : undefined,
          customTheme: isValidCustomTheme(p.customTheme) ? p.customTheme : undefined,
          dataSaver: p.dataSaver === true ? true : undefined,
        };
    }
  } catch {}
  // allow-comment
  // No relays are baked in: relays are the user's free choice (Nostr is
  // decentralized), so a first run starts empty until they add some.
  return { relays: [], positions: {} };
}
