import { CONTACTS_FALLBACK_MS, ARMED_IMPORT_TIMEOUT_MS, RELAY_LIST_TIMEOUT_MS } from "../constants";
import type { PoolLike } from "../core/pool";
import { fetchContactsViaLookup, fetchRelayListViaLookup } from "../core/query";
import { isNewerReplaceable, type RelayListStore } from "../core/stores";
import { followeesOf, isLocalRelayUrl, parsePubkey, readRelaysOf } from "../core/text";
import type { NostrEvent } from "../types";
import { isFollowFeed, onRelays, type Settings } from "./settings";

export interface IdentityDeps {
  settings: Settings;
  pool: PoolLike;
  relayLists: RelayListStore;
  save: () => void;
  addRelay: (url: string, manual?: boolean) => void;
  retainAuthors: (authors: Set<string>) => void;
  dropBacklog: () => void;
  onImportBusy?: (busy: boolean) => void;
  onRelayList?: (pubkey: string) => void;
  followAvailable: () => boolean;
  hosted?: () => boolean;
  relaysFixed?: () => boolean;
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

type ImportPhase = "idle" | "armed" | "awaiting";

type BootstrapState = "not-tried" | "running" | "tried";

export class IdentityControl {
  private isAwaiting(): boolean {
    return this.importPhase === "awaiting";
  }

  private settings: Settings;
  private pool: PoolLike;
  private relayLists: RelayListStore;
  private rlistSeen: Watermark = NO_EVENT;
  private importPhase: ImportPhase = "idle";
  private localImportAllowed = false;
  private bootstrap: BootstrapState = "not-tried";
  private relayListGeneration = 0;
  private contactsGeneration = 0;
  private importTimer: ReturnType<typeof setTimeout> | undefined;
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
    return this.importPhase !== "idle";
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

  private clearImportTimer() {
    clearTimeout(this.importTimer);
    this.importTimer = undefined;
  }

  private armImportTimeout(ms = RELAY_LIST_TIMEOUT_MS) {
    this.clearImportTimer();
    this.importTimer = setTimeout(() => {
      this.importTimer = undefined;
      this.relayListGeneration++;
      if (this.bootstrap === "running") this.bootstrap = "tried";
      this.importPhase = "idle";
      this.notifyImportWaiters();
    }, ms);
  }

  cancelImport() {
    this.clearImportTimer();
    this.importPhase = "idle";
    this.localImportAllowed = false;
    this.notifyImportWaiters();
  }

  whenImportSettled(): Promise<void> {
    if (!this.importBusy) return Promise.resolve();
    return new Promise((resolve) => this.importWaiters.push(resolve));
  }

  private get feedSweepPending(): boolean {
    return isFollowFeed(this.settings) && !!this.settings.pubkey && !this.settings.followees;
  }

  setPubkey(value: string): boolean {
    const pk = parsePubkey(value);
    if (!pk) return false;
    this.applyPubkey(pk);
    return true;
  }

  clearPubkey() {
    this.relayListGeneration++;
    this.contactsGeneration++;
    if (this.bootstrap === "running") this.bootstrap = "tried";
    this.cancelImport();
    delete this.settings.pubkey;
    delete this.settings.followees;
    this.contacts.seen = NO_EVENT;
    this.rlistSeen = NO_EVENT;
    this.deps.save();
    this.applyFeed();
  }

  beginImport() {
    this.localImportAllowed = true;
    this.importPhase = this.isAwaiting() ? "awaiting" : "armed";
    if (!this.isAwaiting()) this.armImportTimeout(ARMED_IMPORT_TIMEOUT_MS);
  }

  resumeImport() {
    if (this.importPhase === "armed" && this.settings.pubkey) this.importRelays();
  }

  importRelays() {
    const pk = this.settings.pubkey;
    if (!pk) return;
    this.beginImport();
    if (this.bootstrap !== "running") this.bootstrap = "not-tried";
    this.importPhase = "awaiting";
    this.armImportTimeout();
    this.emitImportBusy();
    this.pool.wantRelayList(pk);
    if (!onRelays(this.settings).length) void this.bootstrapFromLookup(pk);
  }

  private settleAwaitingList() {
    if (!this.isAwaiting()) return;
    this.importPhase = "armed";
    this.notifyImportWaiters();
  }

  applyRelayList(ev: NostrEvent) {
    this.relayLists.put(ev);
    this.deps.onRelayList?.(ev.pubkey);
    if (!this.settings.pubkey || ev.pubkey !== this.settings.pubkey) return;
    const manual = this.manualArmed;
    if (!isNewer(ev, this.rlistSeen) && !(isSame(ev, this.rlistSeen) && manual)) {
      this.settleAwaitingList();
      return;
    }
    this.rlistSeen = watermarkOf(ev);
    this.clearImportTimer();
    this.importPhase = "idle";
    const allowLocal = manual || this.localImportAllowed;
    this.localImportAllowed = false;
    this.notifyImportWaiters();
    readRelaysOf(ev)
      .filter((url) => allowLocal || !isLocalRelayUrl(url))
      .forEach((url) => {
        try {
          this.deps.addRelay(url, manual);
        } catch {}
      });
  }

  async bootstrapFromLookup(pk: string) {
    if (this.deps.hosted?.() || this.deps.relaysFixed?.()) {
      this.settleAwaitingList();
      return;
    }
    if (this.bootstrap !== "not-tried") {
      this.settleAwaitingList();
      return;
    }
    this.bootstrap = "running";
    this.emitImportBusy();
    const generation = ++this.relayListGeneration;
    const ev = await fetchRelayListViaLookup(pk);
    if (generation !== this.relayListGeneration) {
      this.notifyImportWaiters();
      return;
    }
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
    if (!isFollowFeed(this.settings) || !this.deps.followAvailable()) {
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
    if (this.deps.hosted?.() || this.deps.relaysFixed?.()) return;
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
    if (this.deps.hosted?.() || this.deps.relaysFixed?.()) return;
    if (this.contacts.triedFor === pk) return;
    this.contacts.triedFor = pk;
    const generation = this.contactsGeneration;
    const ev = await fetchContactsViaLookup(pk);
    if (generation !== this.contactsGeneration || this.settings.pubkey !== pk) return;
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
    if (isFollowFeed(this.settings)) {
      const pk = this.settings.pubkey;
      this.pool.setFeedAuthors([...new Set([...this.settings.followees, pk])]);
      if (sweep) this.deps.retainAuthors(new Set([...this.settings.followees, pk]));
    }
  }

  private applyPubkey(pk: string) {
    if (pk !== this.settings.pubkey && !this.manualArmed) this.localImportAllowed = false;
    if (pk !== this.settings.pubkey) {
      this.rlistSeen = NO_EVENT;
      this.relayListGeneration++;
      this.contactsGeneration++;
      if (this.bootstrap === "running") this.bootstrap = "tried";
    }
    this.settings.pubkey = pk;
    delete this.settings.followees;
    this.resetContacts();
    this.deps.save();
    if (isFollowFeed(this.settings)) this.applyFeed();
    if (!this.manualArmed) return;
    if (this.bootstrap !== "running") this.bootstrap = "not-tried";
    this.importPhase = "awaiting";
    this.armImportTimeout();
    this.emitImportBusy();
    this.pool.wantRelayList(pk);
    if (!onRelays(this.settings).length) void this.bootstrapFromLookup(pk);
  }

  reset() {
    this.relayListGeneration++;
    this.contactsGeneration++;
    this.bootstrap = "not-tried";
    this.resetContacts();
    this.rlistSeen = NO_EVENT;
    this.clearImportTimer();
    if (!this.manualArmed) this.localImportAllowed = false;
    this.importPhase = this.manualArmed ? "armed" : "idle";
    if (this.manualArmed) this.armImportTimeout(ARMED_IMPORT_TIMEOUT_MS);
    this.notifyImportWaiters();
    window.clearTimeout(this.contacts.timer);
  }

  stop() {
    window.clearTimeout(this.contacts.timer);
    this.contactsGeneration++;
    if (this.bootstrap === "running") this.bootstrap = "tried";
    this.clearImportTimer();
    if (this.isAwaiting()) this.importPhase = "idle";
    if (this.manualArmed) this.armImportTimeout(ARMED_IMPORT_TIMEOUT_MS);
    this.notifyImportWaiters();
  }
}
