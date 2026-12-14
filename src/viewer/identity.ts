import { CONTACTS_FALLBACK_MS } from "../constants";
import type { PoolLike } from "../core/pool";
import { fetchContactsViaLookup, fetchRelayListViaLookup } from "../core/query";
import { isNewerReplaceable, type RelayListStore } from "../core/stores";
import { followeesOf, pubkeyFromBech32, readRelaysOf } from "../core/text";
import type { NostrEvent } from "../types";
import { onRelays, type Settings } from "./settings";

export interface IdentityDeps {
  settings: Settings;
  pool: PoolLike;
  relayLists: RelayListStore;
  save: () => void;
  addRelay: (url: string, manual?: boolean) => void;
  retainAuthors: (authors: Set<string>) => void;
  dropBacklog: () => void;
  onImportBusy?: (busy: boolean) => void;
}

interface Watermark {
  createdAt: number;
  id: string;
}

const NO_EVENT: Watermark = { createdAt: -1, id: "" };

const watermarkOf = (ev: NostrEvent): Watermark => ({ createdAt: ev.created_at, id: ev.id });

const isNewer = (ev: NostrEvent, mark: Watermark): boolean =>
  isNewerReplaceable(ev, { createdAt: mark.createdAt, eventId: mark.id });

const isSame = (ev: NostrEvent, mark: Watermark): boolean =>
  ev.created_at === mark.createdAt && ev.id === mark.id;

type ImportPhase = { phase: "idle" } | { phase: "armed" } | { phase: "awaiting"; manual: boolean };

type BootstrapState = "not-tried" | "running" | "tried";

const IDLE: ImportPhase = { phase: "idle" };
const ARMED: ImportPhase = { phase: "armed" };
const awaiting = (manual: boolean): ImportPhase => ({ phase: "awaiting", manual });

export class IdentityControl {
  private isAwaiting(): boolean {
    return this.importPhase.phase === "awaiting";
  }

  private settings: Settings;
  private pool: PoolLike;
  private relayLists: RelayListStore;
  private rlistSeen: Watermark = NO_EVENT;
  private importPhase: ImportPhase = IDLE;
  private bootstrap: BootstrapState = "not-tried";
  private relayListGeneration = 0;
  private importWaiters: (() => void)[] = [];
  private contacts: {
    seen: Watermark;
    triedFor: string | null;
    timer: number | undefined;
  } = { seen: NO_EVENT, triedFor: null, timer: undefined };

  private resetContacts() {
    this.contacts.seen = NO_EVENT;
    this.contacts.triedFor = null;
  }

  constructor(private deps: IdentityDeps) {
    this.settings = deps.settings;
    this.pool = deps.pool;
    this.relayLists = deps.relayLists;
  }

  private get manualArmed(): boolean {
    return (
      this.importPhase.phase === "armed" ||
      (this.importPhase.phase === "awaiting" && this.importPhase.manual)
    );
  }

  private get importBusy(): boolean {
    return this.isAwaiting() || this.bootstrap === "running";
  }

  private emitImportBusy() {
    this.deps.onImportBusy?.(this.importBusy);
  }

  private notifyImportWaiters() {
    this.emitImportBusy();
    if (this.importBusy) return;
    const waiters = this.importWaiters;
    this.importWaiters = [];
    waiters.forEach((resolve) => resolve());
  }

  whenImportSettled(): Promise<void> {
    if (!this.importBusy) return Promise.resolve();
    return new Promise((resolve) => this.importWaiters.push(resolve));
  }

  private get feedSweepPending(): boolean {
    return this.settings.feed === "follow" && !!this.settings.pubkey && !this.settings.followees;
  }

  setPubkey(value: string): boolean {
    const v = value.trim();
    const pk = /^[0-9a-f]{64}$/.test(v) ? v : pubkeyFromBech32(v);
    if (!pk) return false;
    this.applyPubkey(pk);
    return true;
  }

  clearPubkey() {
    this.relayListGeneration++;
    if (this.bootstrap === "running") this.bootstrap = "tried";
    delete this.settings.pubkey;
    delete this.settings.followees;
    this.contacts.seen = NO_EVENT;
    this.rlistSeen = NO_EVENT;
    this.deps.save();
    this.applyFeed();
  }

  beginImport() {
    this.importPhase = this.isAwaiting() ? awaiting(true) : ARMED;
  }

  importRelays() {
    const pk = this.settings.pubkey;
    if (!pk) return;
    this.beginImport();
    if (this.bootstrap !== "running") this.bootstrap = "not-tried";
    this.importPhase = awaiting(true);
    this.emitImportBusy();
    this.pool.wantRelayList(pk);
    if (!onRelays(this.settings).length) void this.bootstrapFromLookup(pk);
  }

  private settleAwaitingList() {
    if (!this.isAwaiting()) return;
    this.importPhase = this.manualArmed ? ARMED : IDLE;
    this.notifyImportWaiters();
  }

  applyRelayList(ev: NostrEvent) {
    this.relayLists.put(ev);
    if (!this.settings.pubkey || ev.pubkey !== this.settings.pubkey) return;
    const manual = this.manualArmed;
    if (!isNewer(ev, this.rlistSeen) && !(isSame(ev, this.rlistSeen) && manual)) {
      this.settleAwaitingList();
      return;
    }
    this.rlistSeen = watermarkOf(ev);
    this.importPhase = IDLE;
    this.notifyImportWaiters();
    readRelaysOf(ev).forEach((url) => this.deps.addRelay(url, manual));
  }

  async bootstrapFromLookup(pk: string) {
    if (this.bootstrap !== "not-tried") {
      this.settleAwaitingList();
      return;
    }
    this.bootstrap = "running";
    this.emitImportBusy();
    const generation = ++this.relayListGeneration;
    const ev = await fetchRelayListViaLookup(pk);
    if (generation !== this.relayListGeneration) return;
    this.bootstrap = "tried";
    this.notifyImportWaiters();
    if (ev) {
      this.applyRelayList(ev);
    } else {
      this.settleAwaitingList();
    }
  }

  applyFeed() {
    this.deps.dropBacklog();
    if (this.settings.feed !== "follow") {
      this.pool.setFeedAuthors(null);
      return;
    }
    if (this.settings.followees) {
      const keep = new Set<string>(this.settings.followees);
      if (this.settings.pubkey) keep.add(this.settings.pubkey);
      this.deps.retainAuthors(keep);
    } else if (!this.settings.pubkey) {
      this.deps.retainAuthors(new Set());
    }
    const pk = this.settings.pubkey;
    if (!pk) {
      this.pool.setFeedAuthors([]);
      return;
    }
    const cached = this.settings.followees;
    this.pool.setFeedAuthors(cached ? [...new Set([...cached, pk])] : []);
    this.ensureContacts(pk);
  }

  private ensureContacts(pk: string) {
    this.pool.wantContacts(pk);
    if (!onRelays(this.settings).length) {
      void this.contactsFromLookup(pk);
      return;
    }
    window.clearTimeout(this.contacts.timer);
    this.contacts.timer = window.setTimeout(() => {
      if (this.settings.pubkey === pk && this.contacts.seen.createdAt < 0)
        void this.contactsFromLookup(pk);
    }, CONTACTS_FALLBACK_MS);
  }

  private async contactsFromLookup(pk: string) {
    if (this.contacts.triedFor === pk) return;
    this.contacts.triedFor = pk;
    const ev = await fetchContactsViaLookup(pk);
    if (ev) {
      this.applyContacts(ev);
      return;
    }
    if (this.settings.pubkey === pk && !this.feedSweepPending) this.contacts.triedFor = null;
    if (this.settings.pubkey === pk && this.feedSweepPending) {
      this.settings.followees = [];
      this.deps.save();
      this.pool.setFeedAuthors([pk]);
      this.deps.retainAuthors(new Set([pk]));
    }
  }

  applyContacts(ev: NostrEvent) {
    if (!this.settings.pubkey || ev.pubkey !== this.settings.pubkey) return;
    if (!isNewer(ev, this.contacts.seen)) return;
    this.contacts.seen = watermarkOf(ev);
    window.clearTimeout(this.contacts.timer);
    const sweep = this.feedSweepPending;
    this.settings.followees = followeesOf(ev);
    this.deps.save();
    if (this.settings.feed === "follow") {
      const pk = this.settings.pubkey;
      this.pool.setFeedAuthors([...new Set([...this.settings.followees, pk])]);
      if (sweep) this.deps.retainAuthors(new Set([...this.settings.followees, pk]));
    }
  }

  private applyPubkey(pk: string) {
    if (pk !== this.settings.pubkey) {
      this.rlistSeen = NO_EVENT;
      this.relayListGeneration++;
      if (this.bootstrap === "running") this.bootstrap = "tried";
    }
    this.settings.pubkey = pk;
    delete this.settings.followees;
    this.resetContacts();
    this.deps.save();
    if (this.settings.feed === "follow") this.applyFeed();
    if (!this.manualArmed) return;
    if (this.bootstrap !== "running") this.bootstrap = "not-tried";
    this.importPhase = awaiting(this.manualArmed);
    this.emitImportBusy();
    this.pool.wantRelayList(pk);
    if (!onRelays(this.settings).length) void this.bootstrapFromLookup(pk);
  }

  reset() {
    this.relayListGeneration++;
    this.bootstrap = "not-tried";
    this.notifyImportWaiters();
    this.resetContacts();
    this.rlistSeen = NO_EVENT;
    this.importPhase = this.manualArmed ? ARMED : IDLE;
    window.clearTimeout(this.contacts.timer);
  }

  stop() {
    window.clearTimeout(this.contacts.timer);
    if (this.bootstrap === "running") this.bootstrap = "tried";
    if (this.isAwaiting()) this.importPhase = IDLE;
    this.notifyImportWaiters();
  }
}
