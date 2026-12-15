import { AUTO_LOGIN_POLL_MS, AUTO_LOGIN_WAIT_MS } from "../constants";

export interface Nip07Like {
  getPublicKey(): Promise<string>;
}

export interface AutoLoginDeps {
  nostr: () => Nip07Like | undefined;
  apply: (pubkey: string) => void;
  miss: () => void;
}

export class AutoLoginControl {
  private running = false;
  private generation = 0;
  private timer: ReturnType<typeof setInterval> | undefined;

  constructor(private deps: AutoLoginDeps) {}

  start() {
    if (this.running) return;
    this.running = true;
    this.generation += 1;
    this.waitThenFetch(this.generation);
  }

  stop() {
    this.running = false;
    this.generation += 1;
    this.clearTimer();
  }

  private current(generation: number) {
    return this.running && generation === this.generation;
  }

  private clearTimer() {
    window.clearInterval(this.timer);
    this.timer = undefined;
  }

  private waitThenFetch(generation: number) {
    const nostr = this.deps.nostr();
    if (nostr) {
      void this.fetchAndApply(nostr, generation);
      return;
    }
    if (this.timer !== undefined) return;
    const deadline = Date.now() + AUTO_LOGIN_WAIT_MS;
    this.timer = window.setInterval(() => {
      const appeared = this.deps.nostr();
      if (appeared) {
        this.clearTimer();
        void this.fetchAndApply(appeared, generation);
      } else if (Date.now() >= deadline) {
        this.clearTimer();
        this.deps.miss();
      }
    }, AUTO_LOGIN_POLL_MS);
  }

  private async fetchAndApply(nostr: Nip07Like, generation: number) {
    try {
      const pubkey = await nostr.getPublicKey();
      if (!this.current(generation)) return;
      if (pubkey) this.deps.apply(pubkey);
      else this.deps.miss();
    } catch {
      if (this.current(generation)) this.deps.miss();
    }
  }
}
