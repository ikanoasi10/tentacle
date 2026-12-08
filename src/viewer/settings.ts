import { SETTINGS_KEY } from "../constants";
import { normalizeRelayUrl } from "../core/text";
import { isValidCustomTheme, type CustomTheme } from "./custom-theme";

export interface Settings {
  relays: string[];
  positions: Record<string, { x: number; y: number }>;
  removed: string[];
  pubkey?: string;
  feed?: string;
  followees?: string[];
  theme?: string;
  customTheme?: CustomTheme;
  dataSaver?: boolean;
}

export function loadSettings(): Settings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (raw) {
      const p = JSON.parse(raw) as Settings;
      if (Array.isArray(p.relays))
        return {
          relays: [
            ...new Set(p.relays.map((r) => normalizeRelayUrl(r)).filter((u): u is string => !!u)),
          ],
          positions: p.positions ?? {},
          removed: [
            ...new Set(
              (p.removed ?? []).map((r) => normalizeRelayUrl(r)).filter((u): u is string => !!u),
            ),
          ],
          pubkey: p.pubkey,
          feed: p.feed === "follow" ? "follow" : undefined,
          followees: Array.isArray(p.followees)
            ? [...new Set(p.followees.filter((k) => /^[0-9a-f]{64}$/.test(k)))]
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
  return { relays: [], positions: {}, removed: [] };
}
