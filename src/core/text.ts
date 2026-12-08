import {
  HEX_PREFIX_LEN,
  HOLD_BASE_MS,
  HOLD_MAX_MS,
  HOLD_MIN_MS,
  HOLD_PER_CHAR_MS,
  NPUB_PREFIX_LEN,
  NPUB_SUFFIX_LEN,
} from "../constants";
import { decode, npubEncode } from "nostr-tools/nip19";
import { type NostrEvent } from "../types";

function segmentLength(seg: Segment, nameOf: (pubkey: string) => string | null): number {
  switch (seg.type) {
    case "text":
      return [...seg.text.replace(URL_RE, "")].length;
    case "mention":
      return 1 + (nameOf(seg.pubkey) ?? shortNpub(seg.pubkey)).length;
    case "emoji":
      return 1;
    case "quote":
      return 0;
  }
}

export function readableLength(
  content: string,
  tags: string[][],
  nameOf: (pubkey: string) => string | null,
): number {
  return parseMentions(content, tags).reduce((n, seg) => n + segmentLength(seg, nameOf), 0);
}

const isHttpUrl = (v: string): boolean => v.startsWith("https://") || v.startsWith("http://");

export function holdMsForLength(len: number): number {
  return Math.min(HOLD_MAX_MS, Math.max(HOLD_MIN_MS, HOLD_BASE_MS + len * HOLD_PER_CHAR_MS));
}

export function normalizeRelayUrl(raw: string): string | null {
  let v = raw.trim();
  if (!v) return null;
  if (!v.includes("://")) v = `wss://${v}`;
  let u: URL;
  try {
    u = new URL(v);
  } catch {
    return null;
  }
  if (u.protocol !== "wss:" && u.protocol !== "ws:") return null;
  const path = u.pathname.replace(/\/+$/, "");
  return `${u.protocol}//${u.host}${path}${u.search}`;
}

export type BodyPart = { type: "text"; text: string } | { type: "image"; url: string };

const IMAGE_RE = /\.(png|jpe?g|gif|webp|avif)(\?\S*)?$/i;
const TRAILING_PUNCT = /[)\]」』、。]+$/;

const UNSAFE_NAME_CHARS = /[\p{Cc}\u061C\u200B\u200E\u200F\u2028-\u202E\u2066-\u2069\uFEFF]/gu;

export function sanitizeName(name: string | undefined): string | undefined {
  if (!name) return undefined;
  const cleaned = name.replace(UNSAFE_NAME_CHARS, "");
  return cleaned === "" ? undefined : cleaned;
}

export function splitBodyText(text: string): BodyPart[] {
  const parts: BodyPart[] = [];
  let pos = 0;
  for (const m of text.matchAll(URL_RE)) {
    let url = m[0];
    let tail = "";
    const t = url.match(TRAILING_PUNCT);
    if (t) {
      tail = t[0];
      url = url.slice(0, url.length - tail.length);
    }
    if (!IMAGE_RE.test(url)) continue;
    if (m.index > pos) parts.push({ type: "text", text: text.slice(pos, m.index) });
    parts.push({ type: "image", url });
    pos = m.index + url.length;
    if (tail) {
      parts.push({ type: "text", text: tail });
      pos += tail.length;
    }
  }
  if (pos < text.length) parts.push({ type: "text", text: text.slice(pos) });
  return parts.length ? parts : [{ type: "text", text }];
}

// allow-comment
// Lookup relays are only ever asked for a relay list; they don't become read relays.
export function readRelaysOf(ev: NostrEvent): string[] {
  return relaysOfKind(ev, "read");
}

export function writeRelaysOf(ev: NostrEvent): string[] {
  return relaysOfKind(ev, "write");
}

function relaysOfKind(ev: NostrEvent, kind: "read" | "write"): string[] {
  const urls = ev.tags
    .filter((t) => t[0] === "r" && !!t[1] && (!t[2] || t[2] === kind))
    .map((t) => t[1].trim())
    .filter((url) => url.startsWith("wss://") || url.startsWith("ws://"));
  return [...new Set(urls)];
}

export function contentWarning(ev: NostrEvent): string | null {
  const tag = ev.tags.find((t) => t[0] === "content-warning");
  if (!tag) return null;
  return tag[1] ?? "";
}

export type Segment =
  | { type: "text"; text: string }
  | { type: "mention"; pubkey: string }
  | { type: "emoji"; shortcode: string; url: string }
  | { type: "quote" };

export interface Imeta {
  width?: number;
  height?: number;
  alt?: string;
  fallbacks: string[];
}

export function parseImeta(tags: string[][]): Map<string, Imeta> {
  const map = new Map<string, Imeta>();
  for (const t of tags) {
    const parsed = parseImetaTag(t);
    if (parsed && !map.has(parsed[0])) map.set(parsed[0], parsed[1]);
  }
  return map;
}

function parseImetaTag(t: string[]): [string, Imeta] | null {
  if (t[0] !== "imeta") return null;
  const fields = t.slice(1).flatMap((field) => {
    const sp = field.indexOf(" ");
    if (sp <= 0) return [];
    const value = field.slice(sp + 1).trim();
    return value ? [[field.slice(0, sp), value] as const] : [];
  });
  const url = fields.filter(([key]) => key === "url").at(-1)?.[1];
  if (!url || !isHttpUrl(url)) return null;
  const entry: Imeta = { fallbacks: [] };
  for (const [key, value] of fields) {
    if (key === "dim") {
      const m = /^(\d+)x(\d+)$/.exec(value);
      if (m && Number(m[1]) > 0 && Number(m[2]) > 0) {
        entry.width = Number(m[1]);
        entry.height = Number(m[2]);
      }
    } else if (key === "alt") {
      entry.alt = value;
    } else if (key === "fallback" && isHttpUrl(value)) {
      entry.fallbacks.push(value);
    }
  }
  return [url, entry];
}

export function emojiUrls(tags: string[][]): Map<string, string> {
  return tags.reduce((map, t) => {
    if (t[0] === "emoji" && t[1] && t[2] && isHttpUrl(t[2]) && !map.has(t[1])) map.set(t[1], t[2]);
    return map;
  }, new Map<string, string>());
}

const URI_RE =
  /(?:nostr:)?(npub1[023456789acdefghjklmnpqrstuvwxyz]{58}|nprofile1[023456789acdefghjklmnpqrstuvwxyz]{50,})/g;
const QUOTE_RE =
  /(?:nostr:)?(note1[023456789acdefghjklmnpqrstuvwxyz]{58}|nevent1[023456789acdefghjklmnpqrstuvwxyz]{50,})/g;

export function hasQuoteTag(tags: string[][]): boolean {
  return tags.some((t) => t[0] === "q" && !!t[1]);
}

function isQuoteUri(bech: string): boolean {
  try {
    const d = decode(bech);
    return d.type === "note" || d.type === "nevent";
  } catch {
    return false;
  }
}
const TAG_RE = /#\[(\d+)\]/g;
const EMOJI_RE = /:([A-Za-z0-9_-]+):/g;
const URL_RE = /https?:\/\/[^\s]+/g;

export function followeesOf(ev: NostrEvent): string[] {
  const pks = ev.tags
    .filter((t) => t[0] === "p" && /^[0-9a-f]{64}$/.test(t[1] ?? ""))
    .map((t) => t[1]);
  return [...new Set(pks)];
}

export function pubkeyFromBech32(bech: string): string | null {
  try {
    const d = decode(bech);
    if (d.type === "npub") return d.data as string;
    if (d.type === "nprofile") return (d.data as { pubkey: string }).pubkey;
  } catch {
    return null;
  }
  return null;
}

export function parseMentions(content: string, tags: string[][]): Segment[] {
  const urlSpans = [...content.matchAll(URL_RE)].map(
    (m) => [m.index, m.index + m[0].length] as const,
  );
  const inUrl = (s: number, e: number) => urlSpans.some(([a, b]) => s < b && a < e);
  type Hit = { start: number; end: number; seg: Segment };
  const hits: Hit[] = [];
  for (const m of content.matchAll(URI_RE)) {
    const pk = pubkeyFromBech32(m[1]);
    if (pk && !inUrl(m.index, m.index + m[0].length))
      hits.push({
        start: m.index,
        end: m.index + m[0].length,
        seg: { type: "mention", pubkey: pk },
      });
  }
  for (const m of content.matchAll(TAG_RE)) {
    const t = tags[Number(m[1])];
    if (t && t[0] === "p" && t[1] && !inUrl(m.index, m.index + m[0].length))
      hits.push({
        start: m.index,
        end: m.index + m[0].length,
        seg: { type: "mention", pubkey: t[1] },
      });
  }
  for (const m of content.matchAll(QUOTE_RE)) {
    if (isQuoteUri(m[1]) && !inUrl(m.index, m.index + m[0].length))
      hits.push({ start: m.index, end: m.index + m[0].length, seg: { type: "quote" } });
  }
  const emojis = emojiUrls(tags);
  if (emojis.size) {
    for (const m of content.matchAll(EMOJI_RE)) {
      const url = emojis.get(m[1]);
      if (url && !inUrl(m.index, m.index + m[0].length))
        hits.push({
          start: m.index,
          end: m.index + m[0].length,
          seg: { type: "emoji", shortcode: m[1], url },
        });
    }
  }
  hits.sort((a, b) => a.start - b.start);
  const segs: Segment[] = [];
  let pos = 0;
  for (const h of hits) {
    if (h.start < pos) continue;
    if (h.start > pos) segs.push({ type: "text", text: content.slice(pos, h.start) });
    segs.push(h.seg);
    pos = h.end;
  }
  if (pos < content.length) segs.push({ type: "text", text: content.slice(pos) });
  return segs.length ? segs : [{ type: "text", text: content }];
}

export function shortNpub(pubkey: string): string {
  try {
    const n = npubEncode(pubkey);
    return `${n.slice(0, NPUB_PREFIX_LEN)}…${n.slice(-NPUB_SUFFIX_LEN)}`;
  } catch {
    return `${pubkey.slice(0, HEX_PREFIX_LEN)}…`;
  }
}
