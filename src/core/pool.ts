import {
  CONNECT_TIMEOUT_MS,
  FEED_APPLY_DELAY_MS,
  KIND_CONTACTS,
  KIND_DELETE,
  KIND_NOTE,
  KIND_PROFILE,
  KIND_REACTION,
  KIND_RELAY_LIST,
  MAIN_AUTHORS_CHUNK,
  PROFILE_AUTHOR_CAP,
  PROFILE_CHUNK,
  PROFILE_DEBOUNCE_MS,
  PROFILE_FLUSH_MAX_WAIT_MS,
  PROFILE_RELAYS_PER_AUTHOR,
  PROFILE_SETTLED_TIMEOUT_MS,
  REACTION_TARGET_DEBOUNCE_MS,
  RECONNECT_BASE_MS,
  RECONNECT_MAX_MS,
  RESUB_BASE_MS,
  RESUB_MAX_ATTEMPTS,
  RESUB_MAX_MS,
} from "../constants";
import { finalizeEvent, generateSecretKey, getPublicKey } from "nostr-tools/pure";
import { fetchMaxSubscriptions, subAllowances, type SubNeeds } from "./relay-info";
import { isExpiredAt } from "./text";
import { sharedVerified } from "./verified";
import { type NostrEvent } from "../types";

export type RelayStatus = "connecting" | "open" | "closed" | "error";

const sinceNow = () => Math.floor(Date.now() / 1000);

class RelayConnection {
  ws: WebSocket | null = null;
  status: RelayStatus = "closed";
  private retry: number | undefined;
  private connectTimer: number | undefined;
  private retryCount = 0;
  private closedByUs = false;
  lastAuthId = "";
  maxSubs: number | null = null;
  private infoStarted = false;
  mainAttempts = 0;
  auxAttempts = 0;
  authResub = false;
  reactionIssued = false;
  private resubTimer: number | undefined;

  constructor(
    readonly url: string,
    private pool: RelayPool,
  ) {}

  connect() {
    this.closedByUs = false;
    if (!this.infoStarted) {
      this.infoStarted = true;
      void fetchMaxSubscriptions(this.url).then((max) => {
        if (max === null) return;
        this.maxSubs = max;
        this.pool.invalidatePlans();
        this.sendMainReq();
        this.pool.sendProfileSubs(this);
        this.pool.sendReactionReq(this);
      });
    }
    this.setStatus("connecting");
    if (this.closedByUs) return;
    const ws = ((): WebSocket | null => {
      try {
        return new WebSocket(this.url);
      } catch {
        return null;
      }
    })();
    if (!ws) {
      this.setStatus("error");
      if (!this.closedByUs) this.scheduleRetry();
      return;
    }
    this.ws = ws;
    this.connectTimer = window.setTimeout(() => {
      if (this.ws !== ws) return;
      this.ws = null;
      try {
        ws.close();
      } catch {}
      this.setStatus("closed");
      this.pool.connClosed(this);
      if (!this.closedByUs) this.scheduleRetry();
    }, CONNECT_TIMEOUT_MS);
    ws.onopen = () => {
      if (this.ws !== ws) return;
      window.clearTimeout(this.connectTimer);
      this.setStatus("open");
      this.retryCount = 0;
      this.mainAttempts = 0;
      this.authResub = false;
      window.clearTimeout(this.resubTimer);
      this.sendMainReq();
      this.pool.sendProfileSubs(this);
      this.pool.sendReactionReq(this);
      this.pool.flushRelayList(this);
      this.pool.flushContacts(this);
    };
    ws.onmessage = (msg) => {
      if (this.ws === ws) this.onMessage(String(msg.data));
    };
    ws.onerror = () => {
      if (this.ws === ws) this.setStatus("error");
    };
    ws.onclose = () => {
      if (this.ws !== ws) return;
      window.clearTimeout(this.connectTimer);
      this.ws = null;
      this.setStatus("closed");
      this.pool.connClosed(this);
      if (!this.closedByUs) this.scheduleRetry();
    };
  }

  close() {
    this.closedByUs = true;
    window.clearTimeout(this.retry);
    window.clearTimeout(this.connectTimer);
    window.clearTimeout(this.resubTimer);
    const ws = this.ws;
    this.ws = null;
    try {
      ws?.close();
    } catch {}
    this.setStatus("closed");
    this.pool.connClosed(this);
  }

  send(data: unknown[]) {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(data));
    }
  }

  private mainIds: string[] = [];

  sendMainReq() {
    const reqs = this.pool.mainReqs(sinceNow()).slice(0, this.pool.mainAllowance(this));
    const wanted = new Set(reqs.map((r) => r.id));
    this.mainIds.filter((id) => !wanted.has(id)).forEach((id) => this.send(["CLOSE", id]));
    this.mainIds = reqs.map((r) => r.id);
    reqs.forEach((r) => this.send(["REQ", r.id, r.filter]));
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
    if (this.status === s) return;
    this.status = s;
    this.pool.onStatus(this.url, s);
  }

  private scheduleRetry() {
    window.clearTimeout(this.retry);
    const delay = reconnectDelay(this.retryCount, Math.random());
    this.retryCount++;
    this.retry = window.setTimeout(() => this.connect(), delay);
  }

  private onMessage(data: string) {
    const msg = parseRelayMessage(data);
    if (!msg) return;
    switch (msg.type) {
      case "EVENT":
        this.onEventMessage(msg.event);
        break;
      case "EOSE":
        this.pool.onEose(this, msg.subId);
        break;
      case "CLOSED":
        this.pool.onClosedSub(this, msg.subId, msg.message);
        break;
      case "OK":
        if (msg.ok && msg.eventId === this.lastAuthId && this.authResub) this.resubscribeNow();
        break;
      case "AUTH":
        this.onAuthMessage(msg.challenge);
        break;
    }
  }

  private onEventMessage(ev: NostrEvent) {
    // allow-comment
    // Kinds the live plan excludes and events already expired on arrival
    // are dropped before verification, so a relay still answering a
    // replaced subscription cannot make us pay signature checks for
    // events that would only be discarded.
    if (isExpiredAt(ev, Date.now() / 1000)) return;
    if (ev.kind === KIND_NOTE && !this.pool.acceptsNote(ev.pubkey)) return;
    if (ev.kind === KIND_REACTION && !this.pool.acceptsReaction()) return;
    if (!this.pool.verifyOnce(ev)) return;
    this.pool.noteAuthorSource(ev.pubkey, this.url);
    if (ev.kind === KIND_NOTE) this.pool.onEvent(ev, this.url);
    else if (ev.kind === KIND_DELETE) {
      ev.tags.forEach((t) => {
        if (t[0] === "e" && t[1]) this.pool.onDelete(t[1], ev.pubkey);
      });
    } else if (ev.kind === KIND_REACTION) this.pool.onReaction(ev);
    else if (ev.kind === KIND_PROFILE) this.pool.onProfile(ev);
    else if (ev.kind === KIND_CONTACTS) this.pool.onContacts(ev);
    else if (ev.kind === KIND_RELAY_LIST) this.pool.onRelayList(ev);
  }

  private onAuthMessage(challenge: string) {
    const authEvent = finalizeEvent(
      {
        kind: 22242,
        created_at: Math.floor(Date.now() / 1000),
        tags: [
          ["relay", this.url],
          ["challenge", challenge],
        ],
        content: "",
      },
      this.pool.secretKey,
    );
    this.lastAuthId = authEvent.id;
    this.send(["AUTH", authEvent]);
  }
}

export type RelayMessage =
  | { type: "EVENT"; event: NostrEvent }
  | { type: "EOSE"; subId: string }
  | { type: "CLOSED"; subId: string; message: string }
  | { type: "OK"; eventId: string; ok: boolean }
  | { type: "AUTH"; challenge: string };

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}

export function parseRelayMessage(data: string): RelayMessage | null {
  const parsed: unknown = parseJson(data);
  if (!Array.isArray(parsed)) return null;
  const [type, a, b] = parsed as [string, unknown, unknown];
  if (type === "EVENT" && b && typeof b === "object")
    return { type: "EVENT", event: b as NostrEvent };
  if (type === "EOSE" && typeof a === "string") return { type: "EOSE", subId: a };
  if (type === "CLOSED" && typeof a === "string")
    return { type: "CLOSED", subId: a, message: typeof b === "string" ? b : "" };
  if (type === "OK" && typeof a === "string" && typeof b === "boolean")
    return { type: "OK", eventId: a, ok: b };
  if (type === "AUTH" && typeof a === "string") return { type: "AUTH", challenge: a };
  return null;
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

export interface MainReq {
  id: string;
  filter: Record<string, unknown>;
}

export type LiveFeedMode = "public" | "follow" | "buzz";

export interface LiveSubscriptionPlan {
  mainKinds: number[];
  reactions: boolean;
}

// allow-comment
// The live plan is derived from (mode, dataSaver) alone so the main
// subscription, the reaction subscription and the pre-verification gates
// cannot drift apart. Buzz shows fetched candidates, not live notes, so
// its main subscription carries deletions only: a deletion by any author
// must still splat a shown card and tombstone a queued candidate, which
// is why that req stays unfiltered by author. Profiles, contacts and
// relay lists stay want-driven (named authors only) in every mode.
export function liveSubscriptionPlan(mode: LiveFeedMode, dataSaver: boolean): LiveSubscriptionPlan {
  return {
    mainKinds: mode === "buzz" ? [KIND_DELETE] : [KIND_NOTE, KIND_DELETE],
    reactions: !dataSaver,
  };
}

export function buildMainReqs(
  authors: string[] | null,
  since: number,
  mainKinds: number[] = [KIND_NOTE, KIND_DELETE],
): MainReq[] {
  if (authors === null || !mainKinds.includes(KIND_NOTE))
    return [{ id: "tentacle-main", filter: { kinds: [...mainKinds], since } }];
  return Array.from({ length: Math.ceil(authors.length / MAIN_AUTHORS_CHUNK) }, (_, i) => ({
    id: `tentacle-main-${i}`,
    filter: {
      kinds: [...mainKinds],
      authors: authors.slice(i * MAIN_AUTHORS_CHUNK, (i + 1) * MAIN_AUTHORS_CHUNK),
      since,
    },
  }));
}

export function isMainSubId(subId: string): boolean {
  return subId === "tentacle-main" || subId.startsWith("tentacle-main-");
}

export const UNKNOWN_RELAY = "unknown";

export interface PoolLike {
  onEvent: (ev: NostrEvent, relay: string) => void;
  onDelete: (eventId: string, pubkey: string) => void;
  onProfile: (ev: NostrEvent) => void;
  onProfileSettled: (pubkeys: string[]) => void;
  onRelayList: (ev: NostrEvent) => void;
  onContacts: (ev: NostrEvent) => void;
  onReaction: (ev: NostrEvent) => void;
  onStatus: (url: string, s: RelayStatus) => void;
  setRelays(urls: string[]): void;
  statusOf(url: string): RelayStatus;
  wantProfiles(pubkeys: string[], force?: boolean): void;
  acceptsNote(pubkey: string): boolean;
  setFeedAuthors(authors: string[] | null): void;
  setLivePlan(mode: LiveFeedMode, dataSaver: boolean): void;
  wantContacts(pubkey: string): void;
  wantRelayList(pubkey: string): void;
  setReactionTargets(ids: string[]): void;
  clearWants(): void;
  stop(): void;
}

export class RelayPool implements PoolLike {
  readonly subId = "tentacle-main";
  readonly secretKey = generateSecretKey();
  readonly publicKey = getPublicKey(this.secretKey);
  private connections = new Map<string, RelayConnection>();
  private relaysGeneration = 0;
  private profileAuthors: string[] = [];
  private profileAuthorSet = new Set<string>();
  private authorSources = new Map<string, Set<string>>();

  verifyOnce(ev: NostrEvent): boolean {
    return sharedVerified.verify(ev);
  }

  noteAuthorSource(pubkey: string, url: string) {
    const prev = this.authorSources.get(pubkey);
    if (prev?.has(url)) {
      this.authorSources.delete(pubkey);
      this.authorSources.set(pubkey, prev);
      return;
    }
    const affects =
      this.profileAuthorSet.has(pubkey) && (!prev || prev.size < PROFILE_RELAYS_PER_AUTHOR);
    if (prev) {
      prev.add(url);
      this.authorSources.delete(pubkey);
      this.authorSources.set(pubkey, prev);
    } else {
      this.authorSources.set(pubkey, new Set([url]));
      const excess = this.authorSources.size - PROFILE_AUTHOR_CAP;
      if (excess > 0)
        [...this.authorSources.keys()]
          .filter((k) => !this.profileAuthorSet.has(k))
          .slice(0, excess)
          .forEach((k) => this.authorSources.delete(k));
    }
    if (affects) {
      this.invalidatePlans();
      this.scheduleProfileSubs();
    }
  }

  private profileChunksFor(conn: RelayConnection) {
    const current = new Set(this.connections.keys());
    const authors = this.profileAuthors.filter((pk) => {
      const seen = this.authorSources.get(pk);
      if (!seen) return true;
      const live = [...seen].filter((u) => current.has(u)).slice(0, PROFILE_RELAYS_PER_AUTHOR);
      return live.length === 0 || live.includes(conn.url);
    });
    return Array.from({ length: Math.ceil(authors.length / PROFILE_CHUNK) }, (_, i) => ({
      subId: `tentacle-prof-${i}`,
      chunk: authors.slice(i * PROFILE_CHUNK, (i + 1) * PROFILE_CHUNK),
    }));
  }
  private profileSubs = new Map<
    RelayConnection,
    { issued: Set<string>; eosed: Set<string>; authors: Set<string> }
  >();
  private profileTimer: number | undefined;
  private profilePending = new Map<string, { at: number; issued: boolean } | undefined>();
  private profileSettleTimer: number | undefined;

  onEvent: (ev: NostrEvent, relay: string) => void = () => {};
  onDelete: (eventId: string, pubkey: string) => void = () => {};
  onProfile: (ev: NostrEvent) => void = () => {};
  onProfileSettled: (pubkeys: string[]) => void = () => {};
  onRelayList: (ev: NostrEvent) => void = () => {};
  onContacts: (ev: NostrEvent) => void = () => {};
  onReaction: (ev: NostrEvent) => void = () => {};
  onStatus: (url: string, s: RelayStatus) => void = () => {};

  stop() {
    this.setRelays([]);
  }

  setRelays(urls: string[]) {
    const generation = ++this.relaysGeneration;
    const unique = [...new Set(urls)];
    const removed = [...this.connections.keys()].filter((url) => !unique.includes(url));
    const added = unique.filter((url) => !this.connections.has(url));
    removed.forEach((url) => {
      if (generation !== this.relaysGeneration) return;
      const conn = this.connections.get(url);
      this.connections.delete(url);
      conn?.close();
    });
    added.forEach((url) => {
      if (generation !== this.relaysGeneration) return;
      const conn = new RelayConnection(url, this);
      this.connections.set(url, conn);
      conn.connect();
    });
    if (generation === this.relaysGeneration && removed.length + added.length > 0) {
      this.invalidatePlans();
      this.scheduleProfileSubs();
    }
  }

  statusOf(url: string): RelayStatus {
    return this.connections.get(url)?.status ?? "closed";
  }

  wantProfiles(pubkeys: string[], force = false) {
    const changed = pubkeys.reduce((acc, pk) => {
      if (force && this.profileAuthorSet.delete(pk)) {
        this.profileAuthors.splice(this.profileAuthors.indexOf(pk), 1);
      }
      if (this.profileAuthorSet.has(pk)) {
        if (this.profilePending.has(pk)) return acc;
        this.profilePending.set(pk, undefined);
        return true;
      }
      this.profileAuthorSet.add(pk);
      this.profileAuthors.push(pk);
      this.profilePending.set(pk, undefined);
      return true;
    }, false);
    const overflow = this.profileAuthors.length - PROFILE_AUTHOR_CAP;
    if (overflow > 0) {
      this.profileAuthors.splice(0, overflow).forEach((old) => {
        this.profileAuthorSet.delete(old);
        if (this.profilePending.get(old) === undefined) this.profilePending.delete(old);
      });
    }
    if (changed) {
      this.invalidatePlans();
      this.scheduleProfileSubs();
    }
  }

  private profilePendingSince: number | undefined;

  private scheduleProfileSubs() {
    const now = Date.now();
    this.profilePendingSince ??= now;
    const remaining = PROFILE_FLUSH_MAX_WAIT_MS - (now - this.profilePendingSince);
    window.clearTimeout(this.profileTimer);
    this.profileTimer = window.setTimeout(
      () => {
        this.profilePendingSince = undefined;
        this.connections.forEach((conn) => this.sendProfileSubs(conn));
      },
      Math.min(PROFILE_DEBOUNCE_MS, Math.max(0, remaining)),
    );
  }

  private planGeneration = 0;
  private planCache = new Map<
    RelayConnection,
    { generation: number; plan: ReturnType<RelayPool["buildPlan"]> }
  >();

  invalidatePlans() {
    this.planGeneration++;
  }

  private planFor(conn: RelayConnection) {
    const cached = this.planCache.get(conn);
    if (cached && cached.generation === this.planGeneration) return cached.plan;
    const plan = this.buildPlan(conn);
    this.planCache.set(conn, { generation: this.planGeneration, plan });
    return plan;
  }

  private buildPlan(conn: RelayConnection) {
    const profileChunks = this.profileChunksFor(conn);
    const needs: SubNeeds = {
      main: this.mainReqs(0).length,
      meta: (this.relayListAuthor ? 1 : 0) + (this.contactsAuthor ? 1 : 0),
      prof: profileChunks.length,
      react: this.plan.reactions && this.reactionTargets.length ? 1 : 0,
    };
    return { allowances: subAllowances(conn.maxSubs, needs), profileChunks };
  }

  mainAllowance(conn: RelayConnection): number {
    return this.planFor(conn).allowances.main;
  }

  sendProfileSubs(conn: RelayConnection) {
    if (conn.status !== "open") return;
    const plan = this.planFor(conn);
    const chunks = plan.profileChunks.slice(0, plan.allowances.prof);
    const issued = new Set(chunks.map((c) => c.subId));
    this.profileSubs.get(conn)?.issued.forEach((id) => {
      if (!issued.has(id)) conn.send(["CLOSE", id]);
    });
    chunks.forEach(({ subId, chunk }) =>
      conn.send(["REQ", subId, { kinds: [KIND_PROFILE], authors: chunk }]),
    );
    const now = Date.now();
    const issuedAuthors = new Set(chunks.flatMap(({ chunk }) => chunk));
    [...this.profilePending].forEach(([pk, pending]) => {
      if (pending === undefined)
        this.profilePending.set(pk, { at: now, issued: issuedAuthors.has(pk) });
      else if (!pending.issued && issuedAuthors.has(pk))
        this.profilePending.set(pk, { at: now, issued: true });
    });
    this.profileSubs.set(conn, { issued, eosed: new Set(), authors: issuedAuthors });
    this.scheduleProfileSettleDeadline();
    this.checkProfileSettled();
  }

  private feedAuthors: string[] | null = null;
  private feedAuthorSet: Set<string> | null = null;

  private liveMode: LiveFeedMode = "public";
  private liveDataSaver = false;

  private get plan(): LiveSubscriptionPlan {
    return liveSubscriptionPlan(this.liveMode, this.liveDataSaver);
  }

  acceptsNote(pubkey: string): boolean {
    return (
      this.plan.mainKinds.includes(KIND_NOTE) &&
      (this.feedAuthorSet === null || this.feedAuthorSet.has(pubkey))
    );
  }

  acceptsReaction(): boolean {
    return this.plan.reactions;
  }

  mainReqs(since: number): MainReq[] {
    return buildMainReqs(this.feedAuthors, since, this.plan.mainKinds);
  }

  setLivePlan(mode: LiveFeedMode, dataSaver: boolean) {
    if (mode === this.liveMode && dataSaver === this.liveDataSaver) return;
    const prev = this.plan;
    this.liveMode = mode;
    this.liveDataSaver = dataSaver;
    this.invalidatePlans();
    const next = this.plan;
    if (next.mainKinds.join() !== prev.mainKinds.join()) this.scheduleMainReqs();
    if (next.reactions !== prev.reactions) this.scheduleReactionReqs();
  }

  setFeedAuthors(authors: string[] | null) {
    const cur = this.feedAuthors;
    if (cur === authors) return;
    if (cur && authors && cur.length === authors.length && cur.every((a, i) => a === authors[i]))
      return;
    this.invalidatePlans();
    this.feedAuthors = authors ? [...authors] : null;
    this.feedAuthorSet = authors ? new Set(authors) : null;
    this.scheduleMainReqs();
  }

  private scheduleMainReqs() {
    // allow-comment
    // With no open connection there is nothing to re-issue to: the next
    // open sends the current plan, so a timer would only duplicate it.
    if (![...this.connections.values()].some((conn) => conn.status === "open")) return;
    window.clearTimeout(this.feedTimer);
    this.feedTimer = window.setTimeout(() => {
      this.connections.forEach((conn) => conn.sendMainReq());
    }, FEED_APPLY_DELAY_MS);
  }

  private feedTimer: number | undefined;

  onEose(conn: RelayConnection, subId: string) {
    if (isMainSubId(subId)) {
      conn.mainAttempts = 0;
      return;
    }
    this.settleProfileSub(conn, subId);
  }

  private settleProfileSub(conn: RelayConnection, subId: string) {
    const st = this.profileSubs.get(conn);
    if (!st || !st.issued.has(subId)) return;
    st.eosed.add(subId);
    this.checkProfileSettled();
  }

  onClosedSub(conn: RelayConnection, subId: string, message = "") {
    if (subId === "tentacle-react" || subId === "tentacle-rlist" || subId === "tentacle-contacts") {
      if (closedAction(message) === "ignore") return;
      if (conn.auxAttempts >= RESUB_MAX_ATTEMPTS) return;
      conn.auxAttempts++;
      if (subId === "tentacle-react") conn.reactionIssued = false;
      window.setTimeout(() => {
        if (subId === "tentacle-react") this.sendReactionReq(conn);
        else if (subId === "tentacle-rlist") this.flushRelayList(conn);
        else this.flushContacts(conn);
      }, resubDelayMs(conn.auxAttempts));
      return;
    }
    if (!isMainSubId(subId)) {
      this.settleProfileSub(conn, subId);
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
    if (![...this.connections.values()].some((c) => c.status === "open")) {
      window.clearTimeout(this.profileSettleTimer);
      this.profileSettleTimer = undefined;
      [...this.profilePending.keys()].forEach((pk) => this.profilePending.set(pk, undefined));
    }
    this.checkProfileSettled();
  }

  private scheduleProfileSettleDeadline() {
    window.clearTimeout(this.profileSettleTimer);
    this.profileSettleTimer = undefined;
    const ats = [...this.profilePending.values()]
      .filter((pending) => pending !== undefined)
      .map((pending) => pending.at);
    if (ats.length === 0) return;
    const delay = Math.min(...ats) + PROFILE_SETTLED_TIMEOUT_MS - Date.now();
    this.profileSettleTimer = window.setTimeout(
      () => this.expireProfilePending(),
      Math.max(0, delay),
    );
  }

  private expireProfilePending() {
    this.profileSettleTimer = undefined;
    const now = Date.now();
    const expired = [...this.profilePending].filter(
      ([, pending]) => pending !== undefined && now - pending.at >= PROFILE_SETTLED_TIMEOUT_MS,
    );
    expired.forEach(([pk]) => this.profilePending.delete(pk));
    this.scheduleProfileSettleDeadline();
    if (expired.length > 0) this.onProfileSettled(expired.map(([pk]) => pk));
  }

  private checkProfileSettled() {
    if (this.profileAuthors.length === 0) return;
    const open = [...this.connections.values()].filter((conn) => conn.status === "open");
    const settled = open.every((conn) => {
      const st = this.profileSubs.get(conn);
      return st !== undefined && [...st.issued].every((id) => st.eosed.has(id));
    });
    if (open.length > 0 && settled) {
      const currentAuthors = new Set(
        open.flatMap((conn) => [...(this.profileSubs.get(conn)?.authors ?? [])]),
      );
      const pubkeys = [...this.profilePending]
        .filter(([pk, pending]) => pending?.issued && currentAuthors.has(pk))
        .map(([pk]) => pk);
      pubkeys.forEach((pk) => this.profilePending.delete(pk));
      this.scheduleProfileSettleDeadline();
      this.onProfileSettled(pubkeys);
    }
  }

  private relayListAuthor: string | null = null;

  wantRelayList(pubkey: string) {
    this.invalidatePlans();
    this.relayListAuthor = pubkey;
    this.connections.forEach((conn) => this.flushRelayList(conn));
  }

  flushRelayList(conn: RelayConnection) {
    if (conn.status !== "open" || !this.relayListAuthor) return;
    if (this.planFor(conn).allowances.meta < 1) return;
    conn.send([
      "REQ",
      "tentacle-rlist",
      { kinds: [KIND_RELAY_LIST], authors: [this.relayListAuthor], limit: 1 },
    ]);
  }

  private contactsAuthor: string | null = null;

  clearWants() {
    this.invalidatePlans();
    this.relayListAuthor = null;
    this.contactsAuthor = null;
    window.clearTimeout(this.profileSettleTimer);
    this.profileSettleTimer = undefined;
    [...this.profilePending.keys()].forEach((pk) => this.profilePending.set(pk, undefined));
    this.scheduleProfileSubs();
    this.setReactionTargets([]);
  }

  private reactionTargets: string[] = [];
  private reactionTimer: number | undefined;

  setReactionTargets(ids: string[]) {
    const next = [...new Set(ids)].sort();
    if (
      next.length === this.reactionTargets.length &&
      next.every((id, i) => id === this.reactionTargets[i])
    )
      return;
    this.invalidatePlans();
    this.reactionTargets = next;
    this.scheduleReactionReqs();
  }

  private scheduleReactionReqs() {
    if (![...this.connections.values()].some((conn) => conn.status === "open")) return;
    window.clearTimeout(this.reactionTimer);
    this.reactionTimer = window.setTimeout(() => {
      this.connections.forEach((conn) => this.sendReactionReq(conn));
    }, REACTION_TARGET_DEBOUNCE_MS);
  }

  sendReactionReq(conn: RelayConnection) {
    if (conn.status !== "open") return;
    if (
      !this.plan.reactions ||
      !this.reactionTargets.length ||
      this.planFor(conn).allowances.react < 1
    ) {
      if (conn.reactionIssued) conn.send(["CLOSE", "tentacle-react"]);
      conn.reactionIssued = false;
      return;
    }
    conn.reactionIssued = true;
    conn.send([
      "REQ",
      "tentacle-react",
      { kinds: [KIND_REACTION], "#e": this.reactionTargets, since: sinceNow() },
    ]);
  }

  wantContacts(pubkey: string) {
    this.invalidatePlans();
    this.contactsAuthor = pubkey;
    this.connections.forEach((conn) => this.flushContacts(conn));
  }

  flushContacts(conn: RelayConnection) {
    if (conn.status !== "open" || !this.contactsAuthor) return;
    if (this.planFor(conn).allowances.meta < (this.relayListAuthor ? 2 : 1)) return;
    conn.send([
      "REQ",
      "tentacle-contacts",
      { kinds: [KIND_CONTACTS], authors: [this.contactsAuthor], limit: 1 },
    ]);
  }
}

export function reconnectDelay(attempt: number, rand: number): number {
  const cap = Math.min(RECONNECT_MAX_MS, RECONNECT_BASE_MS * 2 ** attempt);
  return Math.round(cap * (0.5 + rand * 0.5));
}
