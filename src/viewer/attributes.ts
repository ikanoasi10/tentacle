import { normalizeRelayUrl, parsePubkey } from "../core/text";
import { isValidCustomTheme } from "./custom-theme";
import type { CustomTheme, RelayEntry } from "./state";

export function parseThemeAttribute(value: string | null): string | undefined | null {
  const trimmed = value?.trim();
  if (!trimmed) return undefined;
  return trimmed === "light" || trimmed === "dark" || trimmed === "custom" ? trimmed : null;
}

export function parseFeedAttribute(value: string | null): "follow" | "buzz" | undefined | null {
  const trimmed = value?.trim();
  if (!trimmed || trimmed === "public") return undefined;
  return trimmed === "follow" || trimmed === "buzz" ? trimmed : null;
}

export function parsePubkeyAttribute(value: string | null): string | undefined | null {
  if (!value || value.trim() === "") return undefined;
  return parsePubkey(value);
}

export function parseRelaysAttribute(value: string | null): RelayEntry[] | null {
  const trimmed = value?.trim();
  if (!trimmed) return [];
  const urls = trimmed.split(/\s+/).map((s) => normalizeRelayUrl(s));
  if (urls.some((u) => !u)) return null;
  return [...new Set(urls as string[])].map((url) => ({ url, on: true }));
}

export function parseCustomThemeAttribute(value: string | null): CustomTheme | undefined | null {
  if (value === null || value.trim() === "") return undefined;
  const parts = value.split(",").map((part) => part.trim());
  if (parts.length !== 3) return null;
  const theme = { bg: parts[0], surface: parts[1], accent: parts[2] };
  return isValidCustomTheme(theme) ? theme : null;
}
