import { CONTACTS_FALLBACK_MS } from "../constants";
import type { PoolLike } from "../core/pool";
import { fetchContactsViaLookup } from "../core/query";
import { isNewerReplaceable, type RelayListStore } from "../core/stores";
import { followeesOf, parsePubkey } from "../core/text";
import type { NostrEvent } from "../types";
import { isFollowFeed, onRelays, type ViewerState } from "./state";

export interface IdentityDeps {
  settings: ViewerState;
  pool: PoolLike;
  relayLists: RelayListStore;
  retainAuthors: (authors: Set<string>) => void;
  dropBacklog: () => void;
  onRelayList: (pubkey: string) => void;
  lookupEnabled?: () => boolean;
}

interface Watermark {
  createdAt: number;
  id: string;
}

const NO_EVENT: Watermark = { createdAt: -1, id: "" };

const watermarkOf = (ev: NostrEvent): Watermark => ({ createdAt: ev.created_at, id: ev.id });

const isNewer = (ev: NostrEvent, mark: Watermark): boolean =>
  isNewerReplaceable(ev, { createdAt: mark.createdAt, eventId: mark.id });

export class IdentityControl {
  private settings: ViewerState;
  private pool: PoolLike;
  private relayLists: RelayListStore;
  private contactsGeneration = 0;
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
    this.contactsGeneration++;
    delete this.settings.pubkey;
    delete this.settings.followees;
    this.contacts.seen = NO_EVENT;
    this.applyFeed();
  }

  applyRelayList(ev: NostrEvent) {
    this.relayLists.put(ev);
    this.deps.onRelayList(ev.pubkey);
  }

  applyFeed() {
    this.deps.dropBacklog();
    if (!isFollowFeed(this.settings) || !this.settings.pubkey) {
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
    if (this.deps.lookupEnabled && !this.deps.lookupEnabled()) return;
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
    if (this.deps.lookupEnabled && !this.deps.lookupEnabled()) return;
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
    if (isFollowFeed(this.settings)) {
      const pk = this.settings.pubkey;
      this.pool.setFeedAuthors([...new Set([...this.settings.followees, pk])]);
      if (sweep) this.deps.retainAuthors(new Set([...this.settings.followees, pk]));
    }
  }

  private applyPubkey(pk: string) {
    if (pk !== this.settings.pubkey) this.contactsGeneration++;
    this.settings.pubkey = pk;
    delete this.settings.followees;
    this.resetContacts();
    if (isFollowFeed(this.settings)) this.applyFeed();
  }

  reset() {
    this.contactsGeneration++;
    this.resetContacts();
    window.clearTimeout(this.contacts.timer);
  }

  stop() {
    window.clearTimeout(this.contacts.timer);
    this.contactsGeneration++;
  }
}
