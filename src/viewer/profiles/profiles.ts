import {
  MISS_TTL_MS,
  PROFILE_DEBOUNCE_MS,
  PROFILE_TTL_MS,
  REVALIDATE_INTERVAL_MS,
  REVALIDATE_SESSION_CAP,
} from "../../constants";
import type { PoolLike } from "../../core/pool";
import { fetchProfilesViaOutbox } from "../../core/query";
import { cancelTimeout, scheduleTimeout } from "../../core/schedule";
import type { ProfileStore, RelayListStore } from "../../core/stores";

export interface ProfileDeps {
  profiles: ProfileStore;
  relayLists: RelayListStore;
  pool: () => PoolLike;
  directProfileFetch: () => boolean;
  relays: () => string[];
  onRelayList?: (pubkey: string) => void;
}

export class ProfileControl {
  constructor(private deps: ProfileDeps) {}

  private awaiting = new Set<string>();
  private sessionSeen = new Set<string>();
  private revalidatePending = new Set<string>();
  private revalidateTimer: number | undefined;
  private stopped = false;
  private generation = 0;

  drainAwaiting(settled: string[]): string[] {
    const pubkeys = settled.filter((pk) => this.awaiting.has(pk));
    pubkeys.forEach((pk) => this.awaiting.delete(pk));
    return pubkeys;
  }

  async ensure(pubkey: string) {
    if (this.stopped) return;
    const generation = this.generation;
    const stale = (fetchedAt: number) => Date.now() - fetchedAt > PROFILE_TTL_MS;
    const firstSight = !this.sessionSeen.has(pubkey);
    if (firstSight) this.sessionSeen.add(pubkey);
    const mem = this.deps.profiles.get(pubkey);
    if (mem) {
      const revalidated = firstSight && this.revalidate(pubkey);
      if (!revalidated && stale(mem.fetchedAt)) this.deps.pool().wantProfiles([pubkey], true);
      return;
    }
    const cached = await this.deps.profiles.load(pubkey);
    if (this.stopped || generation !== this.generation) return;
    if (cached) {
      const revalidated = firstSight && this.revalidate(pubkey);
      if (!revalidated && stale(cached.fetchedAt)) this.deps.pool().wantProfiles([pubkey], true);
      return;
    }
    const miss = await this.deps.profiles.missAt(pubkey);
    if (this.stopped || generation !== this.generation) return;
    if (miss && Date.now() - miss < MISS_TTL_MS) {
      if (firstSight) this.revalidate(pubkey);
      return;
    }
    this.awaiting.add(pubkey);
    this.deps.pool().wantProfiles([pubkey]);
  }

  private revalidateCount = 0;
  private revalidateLastFlush = 0;

  private revalidate(pubkey: string): boolean {
    if (this.revalidateCount >= REVALIDATE_SESSION_CAP) return false;
    this.revalidateCount++;
    if (!this.deps.directProfileFetch()) {
      this.deps.pool().wantProfiles([pubkey], true);
      return true;
    }
    this.revalidatePending.add(pubkey);
    this.scheduleRevalidate();
    return true;
  }

  stop() {
    this.stopped = true;
    cancelTimeout(this.revalidateTimer);
    this.revalidateTimer = undefined;
    this.revalidatePending.clear();
    this.awaiting.clear();
  }

  start() {
    this.stopped = false;
  }

  cancel() {
    this.generation += 1;
    this.awaiting.clear();
    this.revalidatePending.clear();
    cancelTimeout(this.revalidateTimer);
    this.revalidateTimer = undefined;
  }

  private scheduleRevalidate() {
    if (this.stopped || this.revalidateTimer !== undefined) return;
    const wait = Math.max(
      PROFILE_DEBOUNCE_MS,
      this.revalidateLastFlush + REVALIDATE_INTERVAL_MS - Date.now(),
    );
    this.revalidateTimer = scheduleTimeout(() => {
      this.revalidateTimer = undefined;
      this.revalidateLastFlush = Date.now();
      void this.flushRevalidate();
    }, wait);
  }

  private async flushRevalidate() {
    const generation = this.generation;
    const pubkeys = [...this.revalidatePending];
    this.revalidatePending.clear();
    if (!pubkeys.length) return;
    const listMap = new Map<string, { relays: string[]; fresh: boolean }>();
    const fill = async (pks: string[]): Promise<void> => {
      const [pk, ...rest] = pks;
      if (pk === undefined) return;
      const rec = this.deps.relayLists.get(pk) ?? (await this.deps.relayLists.load(pk));
      if (rec) {
        listMap.set(pk, {
          relays: rec.relays,
          fresh: Date.now() - rec.fetchedAt <= PROFILE_TTL_MS,
        });
        this.deps.onRelayList?.(pk);
      }
      await fill(rest);
    };
    await fill(pubkeys);
    if (generation !== this.generation || !this.deps.directProfileFetch()) return;
    await fetchProfilesViaOutbox(
      this.deps.relays(),
      pubkeys,
      (ev) => {
        if (generation === this.generation) this.deps.profiles.put(ev);
      },
      listMap,
      (ev) => {
        if (generation !== this.generation) return;
        this.deps.relayLists.put(ev);
        this.deps.onRelayList?.(ev.pubkey);
      },
    );
  }
}
