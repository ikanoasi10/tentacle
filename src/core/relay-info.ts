import { RELAY_INFO_TIMEOUT_MS } from "../constants";

export function relayInfoUrl(relayUrl: string): string | null {
  try {
    const u = new URL(relayUrl);
    if (u.protocol === "wss:") u.protocol = "https:";
    else if (u.protocol === "ws:") u.protocol = "http:";
    else return null;
    return u.toString();
  } catch {
    return null;
  }
}

export function parseMaxSubscriptions(doc: unknown): number | null | undefined {
  if (typeof doc !== "object" || doc === null || Array.isArray(doc)) return undefined;
  const lim = (doc as { limitation?: unknown }).limitation;
  if (lim === undefined) return null;
  if (typeof lim !== "object" || lim === null || Array.isArray(lim)) return undefined;
  const max = (lim as { max_subscriptions?: unknown }).max_subscriptions;
  if (max === undefined) return null;
  if (typeof max !== "number" || !Number.isFinite(max) || max < 1) return undefined;
  return Math.floor(max);
}

export interface SubNeeds {
  main: number;
  meta: number;
  prof: number;
  react: number;
}

export function subAllowances(maxSubs: number | null, needs: SubNeeds): SubNeeds {
  if (maxSubs === null) return { ...needs };
  const main = Math.min(needs.main, maxSubs);
  const meta = Math.min(needs.meta, maxSubs - main);
  const prof = Math.min(needs.prof, maxSubs - main - meta);
  const react = Math.min(needs.react, maxSubs - main - meta - prof);
  return { main, meta, prof, react };
}

export async function fetchMaxSubscriptions(relayUrl: string): Promise<number | null | undefined> {
  const url = relayInfoUrl(relayUrl);
  if (!url) return undefined;
  try {
    const res = await fetch(url, {
      headers: { Accept: "application/nostr+json" },
      signal: AbortSignal.timeout(RELAY_INFO_TIMEOUT_MS),
    });
    if (!res.ok) return undefined;
    return parseMaxSubscriptions(await res.json());
  } catch {
    return undefined;
  }
}
