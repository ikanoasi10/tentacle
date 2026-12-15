import { getEventHash, verifyEvent } from "nostr-tools/pure";
import { VERIFIED_ID_CAP } from "../constants";
import type { NostrEvent } from "../types";

export class VerifiedCache {
  private ids = new Set<string>();

  constructor(private cap = VERIFIED_ID_CAP) {}

  verify(ev: NostrEvent): boolean {
    if (this.ids.has(ev.id)) {
      try {
        return getEventHash(ev) === ev.id;
      } catch {
        return false;
      }
    }
    try {
      if (!verifyEvent(ev)) return false;
    } catch {
      return false;
    }
    this.ids.add(ev.id);
    if (this.ids.size > this.cap) {
      const oldest = this.ids.values().next().value;
      if (oldest !== undefined) this.ids.delete(oldest);
    }
    return true;
  }
}

export const sharedVerified = new VerifiedCache();
