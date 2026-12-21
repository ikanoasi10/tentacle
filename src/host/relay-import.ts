import { ARMED_IMPORT_TIMEOUT_MS } from "../constants";
import { cancelTimeout, scheduleTimeout } from "../core/schedule";
import type { EventBody } from "../types";
import type { FetchedReadRelays } from "./read-relays";

interface RelayImportDeps {
  pubkey: () => string | undefined;
  currentRelays: () => string[];
  blocked: () => boolean;
  stale?: () => boolean;
  launchLogin: () => void;
  fetch: (
    pubkey: string,
    currentRelays: string[],
    signal: AbortSignal,
  ) => Promise<FetchedReadRelays>;
  applyRelayList: (event: EventBody) => void;
  mergeRelays: (urls: string[]) => void;
  onBusyChange: (busy: boolean) => void;
}

export class RelayImport {
  busy = false;
  private pending = false;
  private timer: number | undefined;
  private generationCount = 0;
  private promise: Promise<void> | null = null;
  private abort: AbortController | null = null;

  constructor(private deps: RelayImportDeps) {}

  get generation(): number {
    return this.generationCount;
  }

  easyAdd() {
    if (this.deps.pubkey()) {
      void this.importRelays();
      return;
    }
    this.pending = true;
    cancelTimeout(this.timer);
    this.timer = scheduleTimeout(() => {
      this.pending = false;
    }, ARMED_IMPORT_TIMEOUT_MS);
    this.deps.launchLogin();
  }

  resumeAfterLogin() {
    if (!this.pending) return;
    this.pending = false;
    cancelTimeout(this.timer);
    void this.importRelays();
  }

  cancel() {
    this.generationCount++;
    this.abort?.abort();
    this.promise = null;
    this.setBusy(false);
  }

  disarmPending() {
    this.pending = false;
    cancelTimeout(this.timer);
  }

  private setBusy(busy: boolean) {
    this.busy = busy;
    this.deps.onBusyChange(busy);
  }

  private importRelays(): Promise<void> {
    if (this.promise) return this.promise;
    if (this.deps.blocked()) return Promise.resolve();
    const pubkey = this.deps.pubkey();
    if (!pubkey) return Promise.resolve();
    const generation = ++this.generationCount;
    const abort = new AbortController();
    this.abort = abort;
    this.setBusy(true);
    const run = (async () => {
      try {
        const { urls, event } = await this.deps.fetch(
          pubkey,
          this.deps.currentRelays(),
          abort.signal,
        );
        if (
          generation !== this.generationCount ||
          this.deps.pubkey() !== pubkey ||
          this.deps.stale?.()
        )
          return;
        if (event) this.deps.applyRelayList(event);
        try {
          this.deps.mergeRelays(urls);
        } catch {}
      } catch {
        return;
      } finally {
        if (generation === this.generationCount) this.setBusy(false);
        if (this.promise === run) this.promise = null;
        if (this.abort === abort) this.abort = null;
      }
    })();
    this.promise = run;
    return run;
  }
}
