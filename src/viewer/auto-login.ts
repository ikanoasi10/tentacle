import { AUTO_LOGIN_POLL_MS, AUTO_LOGIN_WAIT_MS } from "../constants";

export interface Nip07Like {
  getPublicKey(): Promise<string>;
}

export interface AutoLoginDeps {
  nostr: () => Nip07Like | undefined;
  apply: (pubkey: string) => void;
  clearOwn: () => void;
  miss: () => void;
  listen: (handler: (type: string | undefined) => void) => () => void;
}

export class AutoLoginControl {
  private unlisten: (() => void) | null = null;
  private timer: ReturnType<typeof setInterval> | undefined;

  constructor(private deps: AutoLoginDeps) {}

  start() {
    if (this.unlisten) return;
    this.unlisten = this.deps.listen((type) => this.onAuth(type));
    this.waitThenFetch();
  }

  stop() {
    this.unlisten?.();
    this.unlisten = null;
    this.clearTimer();
  }

  private onAuth(type: string | undefined) {
    if (!this.unlisten) return;
    if (type === "login" || type === "signup") this.waitThenFetch();
    else if (type === "logout") this.deps.clearOwn();
  }

  private clearTimer() {
    window.clearInterval(this.timer);
    this.timer = undefined;
  }

  private waitThenFetch() {
    const nostr = this.deps.nostr();
    if (nostr) {
      void this.fetchAndApply(nostr);
      return;
    }
    if (this.timer !== undefined) return;
    const deadline = Date.now() + AUTO_LOGIN_WAIT_MS;
    this.timer = window.setInterval(() => {
      const appeared = this.deps.nostr();
      if (appeared) {
        this.clearTimer();
        void this.fetchAndApply(appeared);
      } else if (Date.now() >= deadline) {
        this.clearTimer();
        this.deps.miss();
      }
    }, AUTO_LOGIN_POLL_MS);
  }

  private async fetchAndApply(nostr: Nip07Like) {
    const session = this.unlisten;
    try {
      const pubkey = await nostr.getPublicKey();
      if (session !== this.unlisten) return;
      if (pubkey) this.deps.apply(pubkey);
      else this.deps.miss();
    } catch {
      if (session === this.unlisten) this.deps.miss();
    }
  }
}
