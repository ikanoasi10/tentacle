import {
  verifyEvent,
  generateSecretKey,
  getPublicKey,
  finalizeEvent,
  type Event,
} from "nostr-tools/pure";
import { decode, npubEncode } from "nostr-tools/nip19";
import {
  AGGREGATION_WINDOW_MS,
  DB_NAME,
  DB_VERSION,
  HEX_PREFIX_LEN,
  HOLD_BASE_MS,
  HOLD_MAX_MS,
  HOLD_MIN_MS,
  HOLD_PER_CHAR_MS,
  LOOKUP_CONCURRENCY,
  NPUB_PREFIX_LEN,
  NPUB_SUFFIX_LEN,
  OUTBOX_CONCURRENCY,
  OUTBOX_TOP_RELAYS,
  PROFILE_AUTHOR_CAP,
  PROFILE_CHUNK,
  PROFILE_DEBOUNCE_MS,
  PROFILE_TIMEOUT_MS,
  QUEUE_MAX,
  RECONNECT_MS,
  RELAY_LIST_TIMEOUT_MS,
  RESUB_BASE_MS,
  RESUB_MAX_ATTEMPTS,
  RESUB_MAX_MS,
  SHOWN_CAP,
  SHOWN_EVICT_BATCH,
} from "./constants";

export type NostrEvent = Event;

export interface ShowItem {
  event: NostrEvent;
  relays: string[];
}

export type RelayStatus = "connecting" | "open" | "closed" | "error";

const sinceNow = () => Math.floor(Date.now() / 1000);

class RelayConnection {
  ws: WebSocket | null = null;
  status: RelayStatus = "closed";
  private retry: number | undefined;
  private closedByUs = false;
  lastAuthId = "";
  mainAttempts = 0;
  authResub = false;
  private resubTimer: number | undefined;

  constructor(
    readonly url: string,
    private pool: RelayPool,
  ) {}

  connect() {
    this.closedByUs = false;
    this.setStatus("connecting");
    try {
      this.ws = new WebSocket(this.url);
    } catch {
      this.setStatus("error");
      this.scheduleRetry();
      return;
    }
    this.ws.onopen = () => {
      this.setStatus("open");
      this.mainAttempts = 0;
      this.authResub = false;
      window.clearTimeout(this.resubTimer);
      this.sendMainReq();
      this.pool.sendProfileSubs(this);
      this.pool.flushRelayList(this);
    };
    this.ws.onmessage = (msg) => this.onMessage(String(msg.data));
    this.ws.onerror = () => this.setStatus("error");
    this.ws.onclose = () => {
      this.setStatus("closed");
      this.pool.connClosed(this);
      if (!this.closedByUs) this.scheduleRetry();
    };
  }

  close() {
    this.closedByUs = true;
    window.clearTimeout(this.retry);
    window.clearTimeout(this.resubTimer);
    try {
      this.ws?.close();
    } catch {}
    this.ws = null;
    this.setStatus("closed");
    this.pool.connClosed(this);
  }

  send(data: unknown[]) {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(data));
    }
  }

  sendMainReq() {
    this.send(["REQ", this.pool.subId, { kinds: [1], since: sinceNow() }]);
  }

  scheduleResubscribe(delay: number) {
    window.clearTimeout(this.resubTimer);
    this.resubTimer = window.setTimeout(() => {
      this.authResub = false;
      this.sendMainReq();
    }, delay);
  }

  resubscribeNow() {
    window.clearTimeout(this.resubTimer);
    this.authResub = false;
    this.sendMainReq();
  }

  private setStatus(s: RelayStatus) {
    this.status = s;
    this.pool.onStatus(this.url, s);
  }

  private scheduleRetry() {
    window.clearTimeout(this.retry);
    this.retry = window.setTimeout(() => this.connect(), RECONNECT_MS);
  }

  private onMessage(data: string) {
    let parsed: unknown[];
    try {
      parsed = JSON.parse(data);
    } catch {
      return;
    }
    if (!Array.isArray(parsed)) return;
    const [type, a, b] = parsed as [string, unknown, unknown];
    if (type === "EVENT" && b && typeof b === "object") {
      const ev = b as NostrEvent;
      try {
        if (!verifyEvent(ev)) return;
      } catch {
        return;
      }
      if (ev.kind === 1) this.pool.onEvent(ev, this.url);
      else if (ev.kind === 0) this.pool.onProfile(ev);
      else if (ev.kind === 10002) this.pool.onRelayList(ev);
    } else if (type === "EOSE" && typeof a === "string") {
      this.pool.onEose(this, a);
    } else if (type === "CLOSED" && typeof a === "string") {
      this.pool.onClosedSub(this, a, typeof b === "string" ? b : "");
    } else if (type === "OK" && typeof a === "string" && typeof b === "boolean") {
      if (b && a === this.lastAuthId && this.authResub) this.resubscribeNow();
    } else if (type === "AUTH" && typeof a === "string") {
      const authEvent = finalizeEvent(
        {
          kind: 22242,
          created_at: Math.floor(Date.now() / 1000),
          tags: [
            ["relay", this.url],
            ["challenge", a],
          ],
          content: "",
        },
        this.pool.secretKey,
      );
      this.lastAuthId = authEvent.id;
      this.send(["AUTH", authEvent]);
    }
  }
}

export function closedAction(message: string): "resubscribe" | "wait-auth" | "ignore" {
  const prefix = (message.split(":", 1)[0] ?? "").trim().toLowerCase();
  switch (prefix) {
    case "duplicate":
    case "blocked":
    case "restricted":
    case "invalid":
    case "pow":
    case "unsupported":
      return "ignore";
    case "auth-required":
      return "wait-auth";
    default:
      return "resubscribe";
  }
}

export function resubDelayMs(attempt: number): number {
  return Math.min(RESUB_MAX_MS, RESUB_BASE_MS * 2 ** Math.max(0, attempt - 1));
}

export class RelayPool {
  readonly subId = "tentacle-main";
  readonly secretKey = generateSecretKey();
  readonly publicKey = getPublicKey(this.secretKey);
  private relays = new Map<string, RelayConnection>();
  private profileAuthors: string[] = [];
  private profileAuthorSet = new Set<string>();
  private profileSubs = new Map<RelayConnection, { issued: Set<string>; eosed: Set<string> }>();
  private profileTimer: number | undefined;

  onEvent: (ev: NostrEvent, relay: string) => void = () => {};
  onProfile: (ev: NostrEvent) => void = () => {};
  onProfileSettled: () => void = () => {};
  onRelayList: (ev: NostrEvent) => void = () => {};
  onStatus: (url: string, s: RelayStatus) => void = () => {};

  setRelays(urls: string[]) {
    for (const [url, conn] of this.relays) {
      if (!urls.includes(url)) {
        conn.close();
        this.relays.delete(url);
      }
    }
    for (const url of urls) {
      if (!this.relays.has(url)) {
        const conn = new RelayConnection(url, this);
        this.relays.set(url, conn);
        conn.connect();
      }
    }
  }

  statusOf(url: string): RelayStatus {
    return this.relays.get(url)?.status ?? "closed";
  }

  wantProfiles(pubkeys: string[], force = false) {
    let changed = false;
    for (const pk of pubkeys) {
      if (force && this.profileAuthorSet.delete(pk)) {
        this.profileAuthors.splice(this.profileAuthors.indexOf(pk), 1);
      }
      if (!this.profileAuthorSet.has(pk)) {
        this.profileAuthorSet.add(pk);
        this.profileAuthors.push(pk);
        changed = true;
      }
    }
    while (this.profileAuthors.length > PROFILE_AUTHOR_CAP) {
      const old = this.profileAuthors.shift() as string;
      this.profileAuthorSet.delete(old);
    }
    if (changed) this.scheduleProfileSubs();
  }

  private scheduleProfileSubs() {
    window.clearTimeout(this.profileTimer);
    this.profileTimer = window.setTimeout(() => {
      for (const conn of this.relays.values()) this.sendProfileSubs(conn);
    }, PROFILE_DEBOUNCE_MS);
  }

  sendProfileSubs(conn: RelayConnection) {
    if (conn.status !== "open") return;
    const issued = new Set<string>();
    for (let i = 0; i < this.profileAuthors.length; i += PROFILE_CHUNK) {
      const chunk = this.profileAuthors.slice(i, i + PROFILE_CHUNK);
      const subId = `tentacle-prof-${i / PROFILE_CHUNK}`;
      issued.add(subId);
      conn.send(["REQ", subId, { kinds: [0], authors: chunk }]);
    }
    this.profileSubs.set(conn, { issued, eosed: new Set() });
    this.checkProfileSettled();
  }

  onEose(conn: RelayConnection, subId: string) {
    if (subId === this.subId) {
      conn.mainAttempts = 0;
      return;
    }
    const st = this.profileSubs.get(conn);
    if (!st || !st.issued.has(subId)) return;
    st.eosed.add(subId);
    this.checkProfileSettled();
  }

  onClosedSub(conn: RelayConnection, subId: string, message = "") {
    if (subId !== this.subId) {
      this.onEose(conn, subId);
      return;
    }
    const action = closedAction(message);
    if (action === "ignore") return;
    if (conn.mainAttempts >= RESUB_MAX_ATTEMPTS) return;
    conn.mainAttempts++;
    if (action === "wait-auth") conn.authResub = true;
    conn.scheduleResubscribe(resubDelayMs(conn.mainAttempts));
  }

  connClosed(conn: RelayConnection) {
    this.profileSubs.delete(conn);
    this.checkProfileSettled();
  }

  private checkProfileSettled() {
    if (this.profileAuthors.length === 0) return;
    let anyOpen = false;
    for (const conn of this.relays.values()) {
      if (conn.status !== "open") continue;
      anyOpen = true;
      const st = this.profileSubs.get(conn);
      if (!st) return;
      for (const id of st.issued) if (!st.eosed.has(id)) return;
    }
    if (anyOpen) this.onProfileSettled();
  }

  private relayListAuthor: string | null = null;

  wantRelayList(pubkey: string) {
    this.relayListAuthor = pubkey;
    for (const conn of this.relays.values()) this.flushRelayList(conn);
  }

  flushRelayList(conn: RelayConnection) {
    if (conn.status !== "open" || !this.relayListAuthor) return;
    conn.send([
      "REQ",
      "tentacle-rlist",
      { kinds: [10002], authors: [this.relayListAuthor], limit: 1 },
    ]);
  }
}

export function readableLength(
  content: string,
  tags: string[][],
  nameOf: (pubkey: string) => string | null,
): number {
  let n = 0;
  for (const seg of parseMentions(content, tags)) {
    if (seg.type === "text") {
      n += [...seg.text.replace(URL_RE, "")].length;
    } else {
      n += 1 + (nameOf(seg.pubkey) ?? shortNpub(seg.pubkey)).length;
    }
  }
  return n;
}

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
export const LOOKUP_RELAYS = [
  "wss://purplepag.es",
  "wss://user.kindpag.es",
  "wss://indexer.coracle.social",
];

export async function fetchRelayListViaLookup(
  pubkey: string,
  relays: string[] = LOOKUP_RELAYS,
): Promise<NostrEvent | null> {
  const all: NostrEvent[] = [];
  await runLimited(relays, LOOKUP_CONCURRENCY, async (url) => {
    all.push(
      ...(await oneShotQuery(url, { kinds: [10002], authors: [pubkey] }, RELAY_LIST_TIMEOUT_MS)),
    );
  });
  let best: NostrEvent | null = null;
  for (const ev of all) {
    if (
      !best ||
      ev.created_at > best.created_at ||
      (ev.created_at === best.created_at && ev.id < best.id)
    )
      best = ev;
  }
  return best;
}

export function readRelaysOf(ev: NostrEvent): string[] {
  const out: string[] = [];
  for (const t of ev.tags) {
    if (t[0] !== "r" || !t[1]) continue;
    if (t[2] && t[2] !== "read") continue;
    const url = t[1].trim();
    if (!url.startsWith("wss://") && !url.startsWith("ws://")) continue;
    if (!out.includes(url)) out.push(url);
  }
  return out;
}

export function writeRelaysOf(ev: NostrEvent): string[] {
  const out: string[] = [];
  for (const t of ev.tags) {
    if (t[0] !== "r" || !t[1]) continue;
    if (t[2] && t[2] !== "write") continue;
    const url = t[1].trim();
    if (!url.startsWith("wss://") && !url.startsWith("ws://")) continue;
    if (!out.includes(url)) out.push(url);
  }
  return out;
}

function oneShotQuery(
  url: string,
  filter: Record<string, unknown>,
  timeoutMs: number,
): Promise<NostrEvent[]> {
  return new Promise((resolve) => {
    let ws: WebSocket;
    try {
      ws = new WebSocket(url);
    } catch {
      resolve([]);
      return;
    }
    const events: NostrEvent[] = [];
    let done = false;
    let timer = 0;
    const finish = () => {
      if (done) return;
      done = true;
      window.clearTimeout(timer);
      try {
        ws.close();
      } catch {}
      resolve(events);
    };
    timer = window.setTimeout(finish, timeoutMs);
    ws.onopen = () => ws.send(JSON.stringify(["REQ", "tentacle-oneshot", filter]));
    ws.onmessage = (msg) => {
      let parsed: unknown[];
      try {
        parsed = JSON.parse(String(msg.data));
      } catch {
        return;
      }
      if (!Array.isArray(parsed)) return;
      if (parsed[0] === "EVENT" && parsed[2] && typeof parsed[2] === "object") {
        const ev = parsed[2] as NostrEvent;
        try {
          if (verifyEvent(ev)) events.push(ev);
        } catch {}
      } else if (parsed[0] === "EOSE" || parsed[0] === "CLOSED") {
        finish();
      }
    };
    ws.onerror = () => finish();
    ws.onclose = () => finish();
  });
}

async function runLimited<T>(
  items: T[],
  limit: number,
  fn: (item: T) => Promise<void>,
): Promise<void> {
  let i = 0;
  const workers = Array.from({ length: Math.min(limit, Math.max(items.length, 1)) }, async () => {
    while (i < items.length) {
      const item = items[i++];
      await fn(item);
    }
  });
  await Promise.all(workers);
}

export interface OutboxFetchResult {
  lists: number;
  profiles: number;
}

export async function fetchProfilesViaOutbox(
  bootstrapUrls: string[],
  pubkeys: string[],
  onProfile: (ev: NostrEvent) => void,
  cachedLists?: Map<string, { relays: string[]; fresh: boolean }>,
  onList?: (ev: NostrEvent) => void,
): Promise<OutboxFetchResult> {
  const usable = new Map<string, string[]>();
  const needFetch: string[] = [];
  for (const pk of pubkeys) {
    const c = cachedLists?.get(pk);
    if (c?.fresh && c.relays.length) usable.set(pk, c.relays);
    else needFetch.push(pk);
  }
  if (needFetch.length) {
    const latest = new Map<string, NostrEvent>();
    await runLimited(bootstrapUrls, OUTBOX_CONCURRENCY, async (url) => {
      const evs = await oneShotQuery(
        url,
        { kinds: [10002], authors: needFetch },
        RELAY_LIST_TIMEOUT_MS,
      );
      for (const ev of evs) {
        if (ev.kind !== 10002) continue;
        const cur = latest.get(ev.pubkey);
        if (!cur || isNewerProfile(ev, { createdAt: cur.created_at, eventId: cur.id }))
          latest.set(ev.pubkey, ev);
      }
    });
    for (const pk of needFetch) {
      const list = latest.get(pk);
      if (list) {
        onList?.(list);
        const relays = normalizedRelayUrls(writeRelaysOf(list));
        if (relays.length) {
          usable.set(pk, relays);
          continue;
        }
      }
      const stale = cachedLists?.get(pk);
      if (stale?.relays.length) usable.set(pk, stale.relays);
    }
  }
  const byRelay = new Map<string, string[]>();
  for (const [pk, relays] of usable) {
    for (const url of relays) {
      const arr = byRelay.get(url) ?? [];
      if (!arr.includes(pk)) arr.push(pk);
      byRelay.set(url, arr);
    }
  }
  const targets = [...byRelay.entries()]
    .sort((a, b) => b[1].length - a[1].length)
    .slice(0, OUTBOX_TOP_RELAYS);
  let profiles = 0;
  await runLimited(targets, OUTBOX_CONCURRENCY, async ([url, authors]) => {
    for (let i = 0; i < authors.length; i += PROFILE_CHUNK) {
      const evs = await oneShotQuery(
        url,
        { kinds: [0], authors: authors.slice(i, i + PROFILE_CHUNK) },
        PROFILE_TIMEOUT_MS,
      );
      for (const ev of evs) {
        if (ev.kind !== 0) continue;
        profiles++;
        onProfile(ev);
      }
    }
  });
  return { lists: usable.size, profiles };
}

function normalizedRelayUrls(urls: string[]): string[] {
  return [...new Set(urls.map((u) => normalizeRelayUrl(u)).filter((u): u is string => !!u))];
}

export interface StoredRelayList {
  pubkey: string;
  relays: string[];
  createdAt: number;
  eventId: string;
  fetchedAt: number;
}

export class RelayListStore {
  private mem = new Map<string, StoredRelayList>();
  private db: Promise<IDBDatabase> | null = null;

  get(pubkey: string): StoredRelayList | undefined {
    return this.mem.get(pubkey);
  }

  async load(pubkey: string): Promise<StoredRelayList | undefined> {
    const hit = this.mem.get(pubkey);
    if (hit) return hit;
    const db = await this.open();
    if (!db) return undefined;
    return new Promise((resolve) => {
      try {
        const req = db.transaction("lists").objectStore("lists").get(pubkey);
        req.onsuccess = () => {
          const raw = req.result as StoredRelayList | undefined;
          if (raw) this.mem.set(pubkey, raw);
          resolve(raw);
        };
        req.onerror = () => resolve(undefined);
      } catch {
        resolve(undefined);
      }
    });
  }

  put(ev: NostrEvent) {
    if (ev.kind !== 10002) return;
    if (!isNewerProfile(ev, this.mem.get(ev.pubkey))) return;
    const rec: StoredRelayList = {
      pubkey: ev.pubkey,
      relays: normalizedRelayUrls(writeRelaysOf(ev)),
      createdAt: ev.created_at,
      eventId: ev.id,
      fetchedAt: Date.now(),
    };
    this.mem.set(ev.pubkey, rec);
    void this.open().then((db) => {
      if (!db) return;
      try {
        db.transaction("lists", "readwrite").objectStore("lists").put(rec);
      } catch {}
    });
  }

  private open(): Promise<IDBDatabase | null> {
    if (!this.db) {
      this.db = new Promise((resolve) => {
        try {
          const req = indexedDB.open(DB_NAME, DB_VERSION);
          req.onupgradeneeded = () => {
            const db = req.result;
            if (!db.objectStoreNames.contains("profiles"))
              db.createObjectStore("profiles", { keyPath: "pubkey" });
            if (!db.objectStoreNames.contains("misses"))
              db.createObjectStore("misses", { keyPath: "pubkey" });
            if (!db.objectStoreNames.contains("lists"))
              db.createObjectStore("lists", { keyPath: "pubkey" });
          };
          req.onsuccess = () => resolve(req.result);
          req.onerror = () => resolve(null as unknown as IDBDatabase);
        } catch {
          resolve(null as unknown as IDBDatabase);
        }
      });
    }
    return this.db;
  }
}

export function contentWarning(ev: NostrEvent): string | null {
  const tag = ev.tags.find((t) => t[0] === "content-warning");
  if (!tag) return null;
  return tag[1] ?? "";
}

export type Segment = { type: "text"; text: string } | { type: "mention"; pubkey: string };

const URI_RE =
  /(?:nostr:)?(npub1[023456789acdefghjklmnpqrstuvwxyz]{58}|nprofile1[023456789acdefghjklmnpqrstuvwxyz]{50,})/g;
const TAG_RE = /#\[(\d+)\]/g;
const URL_RE = /https?:\/\/[^\s]+/g;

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
  type Hit = { start: number; end: number; pubkey: string };
  const hits: Hit[] = [];
  for (const m of content.matchAll(URI_RE)) {
    const pk = pubkeyFromBech32(m[1]);
    if (pk && !inUrl(m.index, m.index + m[0].length))
      hits.push({ start: m.index, end: m.index + m[0].length, pubkey: pk });
  }
  for (const m of content.matchAll(TAG_RE)) {
    const t = tags[Number(m[1])];
    if (t && t[0] === "p" && t[1] && !inUrl(m.index, m.index + m[0].length))
      hits.push({ start: m.index, end: m.index + m[0].length, pubkey: t[1] });
  }
  hits.sort((a, b) => a.start - b.start);
  const segs: Segment[] = [];
  let pos = 0;
  for (const h of hits) {
    if (h.start < pos) continue;
    if (h.start > pos) segs.push({ type: "text", text: content.slice(pos, h.start) });
    segs.push({ type: "mention", pubkey: h.pubkey });
    pos = h.end;
  }
  if (pos < content.length) segs.push({ type: "text", text: content.slice(pos) });
  return segs.length ? segs : [{ type: "text", text: content }];
}

export class Aggregator {
  private pending = new Map<string, { event: NostrEvent; relays: Set<string>; timer: number }>();
  private queue: ShowItem[] = [];
  private queued = new Map<string, ShowItem>();
  private shown = new Set<string>();

  onShow: (item: ShowItem) => void = () => {};
  onExtraCopy: (eventId: string, relay: string) => void = () => {};
  canShow: () => boolean = () => true;

  constructor(private windowMs = AGGREGATION_WINDOW_MS) {}

  push(ev: NostrEvent, relay: string) {
    if (this.shown.has(ev.id)) {
      const waiting = this.queued.get(ev.id);
      if (waiting) {
        if (!waiting.relays.includes(relay)) waiting.relays.push(relay);
        return;
      }
      this.onExtraCopy(ev.id, relay);
      return;
    }
    const cur = this.pending.get(ev.id);
    if (cur) {
      cur.relays.add(relay);
      return;
    }
    const entry = {
      event: ev,
      relays: new Set<string>([relay]),
      timer: window.setTimeout(() => this.release(ev.id), this.windowMs),
    };
    this.pending.set(ev.id, entry);
  }

  private release(id: string) {
    const entry = this.pending.get(id);
    if (!entry) return;
    this.pending.delete(id);
    this.shown.add(id);
    if (this.shown.size > SHOWN_CAP) {
      const it = this.shown.values();
      for (let i = 0; i < SHOWN_EVICT_BATCH; i++) this.shown.delete(it.next().value as string);
    }
    const item: ShowItem = { event: entry.event, relays: [...entry.relays] };
    this.queue.push(item);
    this.queued.set(id, item);
    if (this.queue.length > QUEUE_MAX) {
      const dropped = this.queue.splice(0, this.queue.length - QUEUE_MAX);
      for (const d of dropped) this.queued.delete(d.event.id);
    }
    this.drain();
  }

  drain() {
    while (this.queue.length > 0 && this.canShow()) {
      const item = this.queue.shift() as ShowItem;
      this.queued.delete(item.event.id);
      this.onShow(item);
    }
  }

  removeRelay(url: string) {
    for (const [id, entry] of this.pending) {
      entry.relays.delete(url);
      if (entry.relays.size === 0) {
        window.clearTimeout(entry.timer);
        this.pending.delete(id);
      }
    }
    const kept: ShowItem[] = [];
    for (const item of this.queue) {
      item.relays = item.relays.filter((r) => r !== url);
      if (item.relays.length > 0) kept.push(item);
      else this.queued.delete(item.event.id);
    }
    this.queue = kept;
  }

  dropBacklog() {
    for (const entry of this.pending.values()) window.clearTimeout(entry.timer);
    this.pending.clear();
    this.queue = [];
    this.queued.clear();
  }
}

export interface Profile {
  name?: string;
  picture?: string;
}

export interface StoredProfile extends Profile {
  pubkey: string;
  createdAt: number;
  eventId: string;
  fetchedAt: number;
}

export function isNewerProfile(
  ev: { created_at: number; id: string },
  cur: { createdAt: number; eventId: string } | undefined,
): boolean {
  if (!cur) return true;
  if (ev.created_at !== cur.createdAt) return ev.created_at > cur.createdAt;
  return ev.id < cur.eventId;
}

export class ProfileStore {
  private mem = new Map<string, StoredProfile>();
  private missMem = new Map<string, number>();
  private db: Promise<IDBDatabase> | null = null;
  onUpdate: (pubkey: string, p: Profile) => void = () => {};

  get(pubkey: string): StoredProfile | undefined {
    return this.mem.get(pubkey);
  }

  async load(pubkey: string): Promise<StoredProfile | undefined> {
    const hit = this.mem.get(pubkey);
    if (hit) return hit;
    const db = await this.open();
    if (!db) return undefined;
    return new Promise((resolve) => {
      const req = db.transaction("profiles").objectStore("profiles").get(pubkey);
      req.onsuccess = () => {
        const raw = req.result as Partial<StoredProfile> | undefined;
        if (!raw) return resolve(undefined);
        const v: StoredProfile = {
          pubkey,
          name: raw.name,
          picture: raw.picture,
          createdAt: raw.createdAt ?? 0,
          eventId: raw.eventId ?? "",
          fetchedAt: raw.fetchedAt ?? 0,
        };
        this.mem.set(pubkey, v);
        resolve(v);
      };
      req.onerror = () => resolve(undefined);
    });
  }

  put(ev: NostrEvent) {
    let parsed: { name?: string; display_name?: string; picture?: string };
    try {
      parsed = JSON.parse(ev.content);
    } catch {
      return;
    }
    if (!isNewerProfile(ev, this.mem.get(ev.pubkey))) return;
    const rec: StoredProfile = {
      pubkey: ev.pubkey,
      name: parsed.display_name || parsed.name,
      picture: parsed.picture,
      createdAt: ev.created_at,
      eventId: ev.id,
      fetchedAt: Date.now(),
    };
    this.mem.set(ev.pubkey, rec);
    this.missMem.delete(ev.pubkey);
    this.onUpdate(ev.pubkey, rec);
    void this.open().then((db) => {
      if (!db) return;
      db.transaction("profiles", "readwrite").objectStore("profiles").put(rec);
      try {
        db.transaction("misses", "readwrite").objectStore("misses").delete(ev.pubkey);
      } catch {}
    });
  }

  async missAt(pubkey: string): Promise<number | undefined> {
    const m = this.missMem.get(pubkey);
    if (m) return m;
    const db = await this.open();
    if (!db) return undefined;
    return new Promise((resolve) => {
      try {
        const req = db.transaction("misses").objectStore("misses").get(pubkey);
        req.onsuccess = () => {
          const v = (req.result as { at: number } | undefined)?.at;
          if (v) this.missMem.set(pubkey, v);
          resolve(v);
        };
        req.onerror = () => resolve(undefined);
      } catch {
        resolve(undefined);
      }
    });
  }

  async putMiss(pubkey: string) {
    const at = Date.now();
    this.missMem.set(pubkey, at);
    const db = await this.open();
    if (!db) return;
    try {
      db.transaction("misses", "readwrite").objectStore("misses").put({ pubkey, at });
    } catch {}
  }

  async allPubkeys(): Promise<string[]> {
    const keys = new Set<string>([...this.mem.keys(), ...this.missMem.keys()]);
    const db = await this.open();
    if (db) {
      for (const store of ["profiles", "misses"] as const) {
        const ks = await new Promise<string[]>((resolve) => {
          try {
            const req = db.transaction(store).objectStore(store).getAllKeys();
            req.onsuccess = () => resolve((req.result as IDBValidKey[]).map(String));
            req.onerror = () => resolve([]);
          } catch {
            resolve([]);
          }
        });
        for (const k of ks) keys.add(k);
      }
    }
    return [...keys];
  }

  async clearMisses(pubkeys: string[]) {
    for (const pk of pubkeys) this.missMem.delete(pk);
    const db = await this.open();
    if (!db) return;
    try {
      const store = db.transaction("misses", "readwrite").objectStore("misses");
      for (const pk of pubkeys) store.delete(pk);
    } catch {}
  }

  private open(): Promise<IDBDatabase | null> {
    if (!this.db) {
      this.db = new Promise((resolve) => {
        try {
          const req = indexedDB.open(DB_NAME, DB_VERSION);
          req.onupgradeneeded = () => {
            const db = req.result;
            if (!db.objectStoreNames.contains("profiles"))
              db.createObjectStore("profiles", { keyPath: "pubkey" });
            if (!db.objectStoreNames.contains("misses"))
              db.createObjectStore("misses", { keyPath: "pubkey" });
            if (!db.objectStoreNames.contains("lists"))
              db.createObjectStore("lists", { keyPath: "pubkey" });
          };
          req.onsuccess = () => resolve(req.result);
          req.onerror = () => resolve(null as unknown as IDBDatabase);
        } catch {
          resolve(null as unknown as IDBDatabase);
        }
      });
    }
    return this.db;
  }
}

export function shortNpub(pubkey: string): string {
  try {
    const n = npubEncode(pubkey);
    return `${n.slice(0, NPUB_PREFIX_LEN)}…${n.slice(-NPUB_SUFFIX_LEN)}`;
  } catch {
    return `${pubkey.slice(0, HEX_PREFIX_LEN)}…`;
  }
}
