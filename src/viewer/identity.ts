import { CONTACTS_FALLBACK_MS } from "../constants";
import type { PoolLike } from "../core/pool";
import { fetchContactsViaLookup } from "../core/query";
import { cancelTimeout, scheduleTimeout } from "../core/schedule";
import { isNewerReplaceable, type RelayListStore } from "../core/stores";
import { followeesOf, parsePubkey } from "../core/text";
import type { EventBody } from "../types";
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

const watermarkOf = (ev: EventBody): Watermark => ({ createdAt: ev.created_at, id: ev.id });

const isNewer = (ev: EventBody, mark: Watermark): boolean =>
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

  applyRelayList(ev: EventBody) {
    this.relayLists.put(ev);
    this.deps.onRelayList(ev.pubkey);
  }

  applyFeed() {
    this.deps.dropBacklog();
    const pk = this.settings.pubkey;
    if (!isFollowFeed(this.settings) || !pk) {
      this.pool.setFeedAuthors(null);
      return;
    }
    if (this.settings.followees) {
      const keep = new Set<string>(this.settings.followees);
      keep.add(pk);
      this.deps.retainAuthors(keep);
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
    cancelTimeout(this.contacts.timer);
    this.contacts.timer = scheduleTimeout(() => {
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

  applyContacts(ev: EventBody) {
    if (!this.settings.pubkey || ev.pubkey !== this.settings.pubkey) return;
    if (!isNewer(ev, this.contacts.seen)) return;
    this.contacts.seen = watermarkOf(ev);
    cancelTimeout(this.contacts.timer);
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
    cancelTimeout(this.contacts.timer);
  }

  stop() {
    cancelTimeout(this.contacts.timer);
    this.contactsGeneration++;
  }
}
