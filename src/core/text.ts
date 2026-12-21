import {
  HEX_PREFIX_LEN,
  HOLD_BASE_MS,
  HOLD_MAX_MS,
  HOLD_MIN_MS,
  HOLD_PER_CHAR_MS,
  NPUB_PREFIX_LEN,
  NPUB_SUFFIX_LEN,
  URL_DISPLAY_MAX_CHARS,
  URL_HOST_MAX_CHARS,
} from "../constants";
import { decode, npubEncode } from "nostr-tools/nip19";
import { type EventBody } from "../types";

function segmentLength(
  seg: Segment,
  nameOf: (pubkey: string) => string | null,
  imeta: ReadonlyMap<string, Imeta>,
): number {
  switch (seg.type) {
    case "text":
      return splitBodyText(seg.text, imeta).reduce(
        (n, part) => n + (part.type === "text" ? [...part.text].length : 0),
        0,
      );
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
  const imeta = parseImeta(tags);
  return parseMentions(content, tags).reduce((n, seg) => n + segmentLength(seg, nameOf, imeta), 0);
}

export const isHttpUrl = (v: unknown): v is string =>
  typeof v === "string" &&
  (v.slice(0, 8).toLowerCase() === "https://" || v.slice(0, 7).toLowerCase() === "http://");

export const isPubkeyHex = (v: unknown): v is string =>
  typeof v === "string" && /^[0-9a-f]{64}$/.test(v);

export function holdMsForLength(len: number): number {
  return Math.min(HOLD_MAX_MS, Math.max(HOLD_MIN_MS, HOLD_BASE_MS + len * HOLD_PER_CHAR_MS));
}

function parseRelayUrl(raw: string): URL | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const v = trimmed.includes("://") ? trimmed : `wss://${trimmed}`;
  try {
    const u = new URL(v);
    if (u.hostname.includes(",")) return null;
    return u.protocol === "wss:" || u.protocol === "ws:" ? u : null;
  } catch {
    return null;
  }
}

export function normalizeRelayUrl(raw: string): string | null {
  const u = parseRelayUrl(raw);
  if (!u) return null;
  const path = u.pathname.replace(/\/+$/, "");
  return `${u.protocol}//${u.host}${path}${u.search}`;
}

export function normalizedRelayUrls(urls: string[]): string[] {
  return [...new Set(urls.map((u) => normalizeRelayUrl(u)).filter((u): u is string => !!u))];
}

const IPV4_NON_PUBLIC_RANGES: readonly (readonly [number, number])[] = [
  [0x00000000, 8],
  [0x0a000000, 8],
  [0x64400000, 10],
  [0x7f000000, 8],
  [0xa9fe0000, 16],
  [0xac100000, 12],
  [0xc0a80000, 16],
  [0xe0000000, 4],
  [0xf0000000, 4],
];

function isNonPublicIpv4(ip: number): boolean {
  return IPV4_NON_PUBLIC_RANGES.some(
    ([base, prefix]) => ip >>> (32 - prefix) === base >>> (32 - prefix),
  );
}

function parseIpv4(host: string): number | null {
  const m = host.match(/^(\d+)\.(\d+)\.(\d+)\.(\d+)$/);
  if (!m) return null;
  const octets = m.slice(1).map(Number);
  return ((octets[0] << 24) | (octets[1] << 16) | (octets[2] << 8) | octets[3]) >>> 0;
}

function ipv6Groups(host: string): number[] {
  const [head, tail] = host.split("::");
  const headGroups = head ? head.split(":") : [];
  const tailGroups = tail ? tail.split(":") : [];
  const zeros = Array.from({ length: 8 - headGroups.length - tailGroups.length }, () => "0");
  return [...headGroups, ...zeros, ...tailGroups].map((g) => parseInt(g, 16));
}

// allow-comment
// ブラウザでは接続前に解決先を固定できないため、DNS 解決先では判定しない
export function isLocalRelayUrl(raw: string): boolean {
  const u = parseRelayUrl(raw);
  if (!u) return false;
  const hostname = u.hostname.replace(/\.+$/, "");
  const host = hostname.startsWith("[") ? hostname.slice(1, -1) : hostname;
  const ipv4 = parseIpv4(host);
  if (ipv4 !== null) return isNonPublicIpv4(ipv4);
  if (
    !host.includes(":") &&
    (!host.includes(".") ||
      host.endsWith(".localhost") ||
      host.endsWith(".local") ||
      host === "home.arpa" ||
      host.endsWith(".home.arpa") ||
      host.endsWith(".internal") ||
      host.endsWith(".localdomain"))
  )
    return true;
  if (!host.includes(":")) return false;
  const groups = ipv6Groups(host);
  const embedded = ((groups[6] << 16) | groups[7]) >>> 0;
  return (
    (groups.slice(0, 6).every((g) => g === 0) && isNonPublicIpv4(embedded)) ||
    (groups.slice(0, 5).every((g) => g === 0) &&
      groups[5] === 0xffff &&
      isNonPublicIpv4(embedded)) ||
    (groups[0] & 0xfe00) === 0xfc00 ||
    (groups[0] & 0xffc0) === 0xfe80 ||
    (groups[0] & 0xffc0) === 0xfec0 ||
    (groups[0] & 0xff00) === 0xff00
  );
}

export type BodyPart = { type: "text"; text: string } | { type: "image"; url: string };

const IMAGE_FORMATS = [
  ["image/png", ["png"]],
  ["image/apng", ["apng"]],
  ["image/jpeg", ["jpg", "jpeg"]],
  ["image/gif", ["gif"]],
  ["image/webp", ["webp"]],
  ["image/avif", ["avif"]],
] as const;
const IMAGE_RE = new RegExp(
  `\\.(${IMAGE_FORMATS.flatMap(([, exts]) => exts).join("|")})([?#]\\S*)?$`,
  "i",
);
const IMAGE_MIME_TYPES = new Set(IMAGE_FORMATS.map(([mime]) => mime));

export function mediaUrlKey(url: string): string {
  try {
    const parsed = new URL(url);
    parsed.hash = "";
    return parsed.href;
  } catch {
    return url;
  }
}

const TRAILING_PUNCT = /[)\]」』、。,.!?;:']+$/;

const UNSAFE_NAME_CHARS = /[\p{Cc}\u061C\u200B\u200E\u200F\u2028-\u202E\u2066-\u2069\uFEFF]/gu;

export function sanitizeName(name: unknown): string | undefined {
  if (typeof name !== "string" || !name) return undefined;
  const cleaned = name.replace(UNSAFE_NAME_CHARS, "");
  return cleaned === "" ? undefined : cleaned;
}

const graphemeSegmenter =
  typeof Intl.Segmenter === "function" ? new Intl.Segmenter(undefined) : null;

function graphemes(text: string): string[] {
  return graphemeSegmenter
    ? [...graphemeSegmenter.segment(text)].map((part) => part.segment)
    : [...text];
}

export function shortenUrlForDisplay(url: string): string {
  const rest = url.slice(url.toLowerCase().startsWith("https://") ? 8 : 7);
  const authorityEnd = rest.search(/[/?#\\]/);
  const authority = authorityEnd === -1 ? rest : rest.slice(0, authorityEnd);
  const tail = authorityEnd === -1 ? "" : rest.slice(authorityEnd);
  const rawHost = authority.slice(authority.lastIndexOf("@") + 1);
  const host =
    rawHost &&
    [...rawHost].length <= URL_HOST_MAX_CHARS &&
    (/^\[[^\]]+\](:\d+)?$/.test(rawHost) || !rawHost.includes(":") || /^[^:]+:\d+$/.test(rawHost))
      ? rawHost.toLowerCase()
      : "";
  const shownTail = tail === "/" ? "" : tail;
  const display = host ? `${host}${shownTail}` : `…${shownTail}`;
  const parts = graphemes(display);
  if (parts.length <= URL_DISPLAY_MAX_CHARS || !shownTail) return display;
  const cut = Math.max(URL_DISPLAY_MAX_CHARS - 1, graphemes(host).length);
  return `${parts.slice(0, cut).join("")}…`;
}

function peelTrailingPunct(match: string): { url: string; tail: string } {
  const t = match.match(TRAILING_PUNCT);
  const tail = t ? t[0] : "";
  return { url: match.slice(0, match.length - tail.length), tail };
}

export function shortenUrlsForDisplay(text: string): string {
  return text.replace(URL_RE, (m) => {
    const { url, tail } = peelTrailingPunct(m);
    return `${shortenUrlForDisplay(url)}${tail}`;
  });
}

export function splitBodyText(
  text: string,
  imeta: ReadonlyMap<string, Imeta> = new Map(),
): BodyPart[] {
  const scan = [...text.matchAll(URL_RE)].reduce<{ parts: BodyPart[]; pos: number }>(
    (st, m) => {
      const { url, tail } = peelTrailingPunct(m[0]);
      const meta = imeta.get(mediaUrlKey(url));
      if (!(meta ? isImetaImage(url, meta) : IMAGE_RE.test(url))) return st;
      const before: BodyPart[] =
        m.index > st.pos ? [{ type: "text", text: text.slice(st.pos, m.index) }] : [];
      const parts: BodyPart[] = [...st.parts, ...before, { type: "image", url }];
      const pos = m.index + url.length + tail.length;
      return tail
        ? { parts: [...parts, { type: "text" as const, text: tail }], pos }
        : { parts, pos };
    },
    { parts: [], pos: 0 },
  );
  const parts: BodyPart[] =
    scan.pos < text.length
      ? [...scan.parts, { type: "text", text: text.slice(scan.pos) }]
      : scan.parts;
  const displayParts = parts.map((part): BodyPart =>
    part.type === "text" ? { type: "text", text: shortenUrlsForDisplay(part.text) } : part,
  );
  return displayParts.length ? displayParts : [{ type: "text", text }];
}

// allow-comment
// Lookup relays are only ever asked for a relay list; they don't become read relays.
export function readRelaysOf(ev: EventBody): string[] {
  return relaysOfKind(ev, "read");
}

export function writeRelaysOf(ev: EventBody): string[] {
  return relaysOfKind(ev, "write");
}

function relaysOfKind(ev: EventBody, kind: "read" | "write"): string[] {
  const urls = ev.tags
    .filter((t) => t[0] === "r" && !!t[1] && (!t[2] || t[2] === kind))
    .map((t) => t[1].trim())
    .filter((url) => url.startsWith("wss://") || url.startsWith("ws://"));
  return [...new Set(urls)];
}

export function expirationAt(ev: EventBody): number | undefined {
  if (!Array.isArray(ev.tags)) return undefined;
  return ev.tags.reduce<number | undefined>((earliest, t) => {
    if (
      !Array.isArray(t) ||
      t[0] !== "expiration" ||
      typeof t[1] !== "string" ||
      !/^[0-9]+$/.test(t[1])
    )
      return earliest;
    const at = Number(t[1]);
    return earliest === undefined || at < earliest ? at : earliest;
  }, undefined);
}

export function isExpiredAt(ev: EventBody, nowSec: number): boolean {
  const at = expirationAt(ev);
  return at !== undefined && at <= nowSec;
}

export function contentWarning(ev: EventBody): string | null {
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
  mime?: string;
  width?: number;
  height?: number;
  alt?: string;
  fallbacks: string[];
}

export function isImetaImage(url: string, meta: Imeta): boolean {
  return meta.mime ? IMAGE_MIME_TYPES.has(meta.mime) : IMAGE_RE.test(url);
}

export function parseImeta(tags: string[][]): Map<string, Imeta> {
  return tags.reduce((map, t) => {
    const parsed = parseImetaTag(t);
    if (parsed && !map.has(parsed[0])) map.set(parsed[0], parsed[1]);
    return map;
  }, new Map<string, Imeta>());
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
  const entry = fields.reduce<Imeta>(
    (acc, [key, value]) => {
      if (key === "dim") {
        const m = /^(\d+)x(\d+)$/.exec(value);
        if (m && Number(m[1]) > 0 && Number(m[2]) > 0) {
          acc.width = Number(m[1]);
          acc.height = Number(m[2]);
        }
      } else if (key === "m") {
        const mime = value.toLowerCase().split(";")[0].trim();
        if (/^[a-z0-9][a-z0-9!#$&^_.+-]*\/[a-z0-9][a-z0-9!#$&^_.+-]*$/.test(mime)) acc.mime = mime;
      } else if (key === "alt") {
        acc.alt = value;
      } else if (key === "fallback" && isHttpUrl(value)) {
        acc.fallbacks.push(value);
      }
      return acc;
    },
    { fallbacks: [] },
  );
  return [mediaUrlKey(url), entry];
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
const URL_RE = /https?:\/\/[^\s。、！？：；・…〜｜「」『』【】（）"<>`]+/gi;

export function followeesOf(ev: EventBody): string[] {
  const pks = ev.tags
    .filter((t) => t[0] === "p" && /^[0-9a-f]{64}$/.test(t[1] ?? ""))
    .map((t) => t[1]);
  return [...new Set(pks)];
}

export function parsePubkey(value: string): string | null {
  const v = value.trim();
  return isPubkeyHex(v) ? v : pubkeyFromBech32(v);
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
  const hitsFrom = (
    ms: IterableIterator<RegExpMatchArray>,
    segOf: (m: RegExpMatchArray) => Segment | null,
  ): Hit[] =>
    [...ms].flatMap((m) => {
      const seg = segOf(m);
      return seg && !inUrl(m.index, m.index + m[0].length)
        ? [{ start: m.index, end: m.index + m[0].length, seg }]
        : [];
    });
  const emojis = emojiUrls(tags);
  const hits: Hit[] = [
    ...hitsFrom(content.matchAll(URI_RE), (m) => {
      const pk = pubkeyFromBech32(m[1]);
      return pk ? { type: "mention", pubkey: pk } : null;
    }),
    ...hitsFrom(content.matchAll(TAG_RE), (m) => {
      const t = tags[Number(m[1])];
      return t && t[0] === "p" && isPubkeyHex(t[1]) ? { type: "mention", pubkey: t[1] } : null;
    }),
    ...hitsFrom(content.matchAll(QUOTE_RE), (m) => (isQuoteUri(m[1]) ? { type: "quote" } : null)),
    ...(emojis.size
      ? hitsFrom(content.matchAll(EMOJI_RE), (m) => {
          const url = emojis.get(m[1]);
          return url ? { type: "emoji", shortcode: m[1], url } : null;
        })
      : []),
  ];
  const scan = hits
    .sort((a, b) => a.start - b.start)
    .reduce<{ segs: Segment[]; pos: number }>(
      (st, h) => {
        if (h.start < st.pos) return st;
        const before: Segment[] =
          h.start > st.pos ? [{ type: "text", text: content.slice(st.pos, h.start) }] : [];
        return { segs: [...st.segs, ...before, h.seg], pos: h.end };
      },
      { segs: [], pos: 0 },
    );
  const segs: Segment[] =
    scan.pos < content.length
      ? [...scan.segs, { type: "text", text: content.slice(scan.pos) }]
      : scan.segs;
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
