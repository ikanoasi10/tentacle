import { CONTACTS_FALLBACK_MS } from "../constants";
import { t } from "../core/i18n";
import type { PoolLike } from "../core/pool";
import { fetchContactsViaLookup, fetchRelayListViaLookup } from "../core/query";
import type { RelayListStore } from "../core/stores";
import { followeesOf, pubkeyFromBech32, readRelaysOf } from "../core/text";
import type { NostrEvent } from "../types";
import type { Settings } from "./settings";

export interface IdentityDeps {
  settings: Settings;
  pool: PoolLike;
  relayLists: RelayListStore;
  save: () => void;
  addRelay: (url: string, manual?: boolean) => void;
  importNote: (text: string) => void;
  retainAuthors: (authors: Set<string>) => void;
  dropBacklog: () => void;
}

export class IdentityControl {
  private settings: Settings;
  private pool: PoolLike;
  private relayLists: RelayListStore;
  private rlistSeen = { createdAt: -1, id: "" };
  private awaitingList = false;
  private importManual = false;
  private loginManual = false;
  private lookupTried = false;
  private contactsSeen = { createdAt: -1, id: "" };
  private contactsTriedFor: string | null = null;
  private feedSweepPending = false;
  private contactsTimer: number | undefined;

  constructor(private deps: IdentityDeps) {
    this.settings = deps.settings;
    this.pool = deps.pool;
    this.relayLists = deps.relayLists;
  }

  setPubkey(value: string): boolean {
    const v = value.trim();
    const pk = /^[0-9a-f]{64}$/.test(v) ? v : pubkeyFromBech32(v);
    if (!pk) return false;
    this.applyPubkey(pk);
    return true;
  }

  clearPubkey() {
    delete this.settings.pubkey;
    delete this.settings.followees;
    this.contactsSeen = { createdAt: -1, id: "" };
    this.deps.save();
    this.applyFeed();
  }

  addRelaysFromLogin(urls: string[]) {
    if (!this.loginManual) return;
    this.loginManual = false;
    urls.forEach((u) => this.deps.addRelay(u, true));
  }

  beginImport() {
    this.importManual = true;
  }

  private settleAwaitingList() {
    if (!this.awaitingList) return;
    this.awaitingList = false;
    this.importManual = false;
    this.deps.importNote(this.rlistSeen.createdAt >= 0 ? t().noNewRelays : t().noRelayList);
  }

  applyRelayList(ev: NostrEvent) {
    this.relayLists.put(ev);
    if (!this.settings.pubkey || ev.pubkey !== this.settings.pubkey) return;
    const seen =
      ev.created_at < this.rlistSeen.createdAt ||
      (ev.created_at === this.rlistSeen.createdAt && ev.id >= this.rlistSeen.id);
    const sameEvent = ev.created_at === this.rlistSeen.createdAt && ev.id === this.rlistSeen.id;
    if (seen && !(sameEvent && this.importManual)) {
      this.settleAwaitingList();
      return;
    }
    this.rlistSeen = { createdAt: ev.created_at, id: ev.id };
    const before = this.settings.relays.length;
    const manual = this.importManual;
    this.importManual = false;
    readRelaysOf(ev).forEach((url) => this.deps.addRelay(url, manual));
    const added = this.settings.relays.length - before;
    if (this.awaitingList) {
      this.awaitingList = false;
      this.deps.importNote(added ? t().imported : t().noNewRelays);
    }
  }

  async bootstrapFromLookup(pk: string) {
    if (this.lookupTried) {
      this.settleAwaitingList();
      return;
    }
    this.lookupTried = true;
    const ev = await fetchRelayListViaLookup(pk);
    if (ev) {
      this.applyRelayList(ev);
    } else {
      this.settleAwaitingList();
    }
  }

  applyFeed() {
    this.deps.dropBacklog();
    if (this.settings.feed !== "follow") {
      this.feedSweepPending = false;
      this.pool.setFeedAuthors(null);
      return;
    }
    if (this.settings.followees) {
      this.feedSweepPending = false;
      const keep = new Set<string>(this.settings.followees);
      if (this.settings.pubkey) keep.add(this.settings.pubkey);
      this.deps.retainAuthors(keep);
    } else if (this.settings.pubkey) {
      this.feedSweepPending = true;
    } else {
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
    if (this.contactsTriedFor === pk) return;
    if (!this.settings.relays.length) {
      void this.contactsFromLookup(pk);
      return;
    }
    window.clearTimeout(this.contactsTimer);
    this.contactsTimer = window.setTimeout(() => {
      if (this.settings.pubkey === pk && this.contactsSeen.createdAt < 0)
        void this.contactsFromLookup(pk);
    }, CONTACTS_FALLBACK_MS);
  }

  private async contactsFromLookup(pk: string) {
    if (this.contactsTriedFor === pk) return;
    this.contactsTriedFor = pk;
    const ev = await fetchContactsViaLookup(pk);
    if (ev) {
      this.applyContacts(ev);
      return;
    }
    if (this.settings.pubkey === pk && this.feedSweepPending && this.settings.feed === "follow") {
      this.settings.followees = [];
      this.deps.save();
      this.pool.setFeedAuthors([pk]);
      this.feedSweepPending = false;
      this.deps.retainAuthors(new Set([pk]));
    }
  }

  applyContacts(ev: NostrEvent) {
    if (!this.settings.pubkey || ev.pubkey !== this.settings.pubkey) return;
    if (
      ev.created_at < this.contactsSeen.createdAt ||
      (ev.created_at === this.contactsSeen.createdAt && ev.id >= this.contactsSeen.id)
    )
      return;
    this.contactsSeen = { createdAt: ev.created_at, id: ev.id };
    window.clearTimeout(this.contactsTimer);
    this.settings.followees = followeesOf(ev);
    this.deps.save();
    if (this.settings.feed === "follow") {
      const pk = this.settings.pubkey;
      this.pool.setFeedAuthors([...new Set([...this.settings.followees, pk])]);
      if (this.feedSweepPending) {
        this.feedSweepPending = false;
        this.deps.retainAuthors(new Set([...this.settings.followees, pk]));
      }
    }
  }

  private applyPubkey(pk: string) {
    this.settings.pubkey = pk;
    delete this.settings.followees;
    this.contactsSeen = { createdAt: -1, id: "" };
    this.contactsTriedFor = null;
    this.deps.save();
    if (this.settings.feed === "follow") this.applyFeed();
    this.awaitingList = true;
    this.loginManual = this.importManual;
    this.deps.importNote(this.settings.relays.length ? t().pubkeyFetching : t().pubkeySearching);
    this.pool.wantRelayList(pk);
    if (!this.settings.relays.length) void this.bootstrapFromLookup(pk);
  }

  reset() {
    this.contactsSeen = { createdAt: -1, id: "" };
    this.rlistSeen = { createdAt: -1, id: "" };
    this.contactsTriedFor = null;
    this.lookupTried = false;
    this.awaitingList = false;
    this.feedSweepPending = false;
    window.clearTimeout(this.contactsTimer);
  }

  stop() {
    window.clearTimeout(this.contactsTimer);
  }
}
