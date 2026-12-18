import { NosskeyIframeClient, NosskeyIframeError } from "nosskey-iframe";
import { cancelTimeout, scheduleTimeout } from "../core/schedule";
import { parsePubkey } from "../core/text";

const NOSSKEY_IFRAME_URL = "https://nosskey.app/#/iframe";
const NOSSKEY_READY_TIMEOUT_MS = 15000;

export type NosskeyErrorKind = "no-key" | "rejected" | "rate-limited" | "timeout" | "failed";

interface NosskeyState {
  clientPromise: Promise<NosskeyIframeClient> | null;
  overlay: HTMLElement | null;
  teardown: (() => void) | null;
  active: boolean;
  attempt: number;
  activeAttempt: number;
  pending: number;
  generation: number;
}

const state: NosskeyState = {
  clientPromise: null,
  overlay: null,
  teardown: null,
  active: false,
  attempt: 0,
  activeAttempt: 0,
  pending: 0,
  generation: 0,
};

export interface NosskeyLogin {
  pubkey: string;
  attempt: number;
}

export function releaseNosskey(attempt?: number): void {
  if (attempt !== undefined && attempt !== state.activeAttempt) return;
  state.active = false;
  state.activeAttempt = 0;
  state.overlay?.classList.remove("visible");
}

export function destroyNosskey(): void {
  state.generation += 1;
  state.active = false;
  state.activeAttempt = 0;
  state.pending = 0;
  state.teardown?.();
  state.teardown = null;
  state.clientPromise = null;
  state.overlay = null;
}

export function nosskeyErrorKind(error: unknown): NosskeyErrorKind {
  if (error instanceof NosskeyIframeError) {
    if (error.code === "NO_KEY") return "no-key";
    if (error.code === "USER_REJECTED") return "rejected";
    if (error.code === "RATE_LIMITED") return "rate-limited";
    return "failed";
  }
  if (
    error instanceof Error &&
    (error.message.startsWith("Nosskey iframe request timed out") ||
      error.message.startsWith("Nosskey iframe did not load"))
  )
    return "timeout";
  return "failed";
}

async function track<T>(generation: number, promise: Promise<T>): Promise<T> {
  state.pending += 1;
  try {
    return await promise;
  } finally {
    if (generation === state.generation) state.pending -= 1;
  }
}

function ensureOverlayStyle(): void {
  if (document.querySelector("style[data-tentacle-nosskey]")) return;
  const style = document.createElement("style");
  style.dataset.tentacleNosskey = "";
  style.textContent = `
.tentacle-nosskey-overlay { position:fixed; inset:0; z-index:10000; display:flex; align-items:center; justify-content:center; padding:16px; box-sizing:border-box; pointer-events:none; background:transparent; }
.tentacle-nosskey-overlay.visible { pointer-events:auto; background:rgba(0,0,0,.45); }
.tentacle-nosskey-overlay:not(.visible) iframe { visibility:hidden; pointer-events:none; }
.tentacle-nosskey-overlay iframe { width:min(420px,100%); height:min(560px,90vh); border:0; border-radius:12px; background:#141414; pointer-events:auto; }
`;
  document.head.appendChild(style);
}

async function createClient(lang: "ja" | "en", generation: number): Promise<NosskeyIframeClient> {
  ensureOverlayStyle();
  const overlay = document.createElement("div");
  overlay.className = "tentacle-nosskey-overlay";
  document.body.appendChild(overlay);
  const client = (() => {
    try {
      return new NosskeyIframeClient({
        iframeUrl: NOSSKEY_IFRAME_URL,
        container: overlay,
        theme: "neutral-dark",
        lang,
      });
    } catch (error) {
      overlay.remove();
      throw error;
    }
  })();
  const observer = new MutationObserver(() => {
    const open = client.iframe.style.display !== "none";
    // allow-comment
    // Do not show a keyless iframe after an unrequested open: it would
    // show its no-key card again whenever the tab becomes visible.
    const suppressed =
      open && generation === state.generation && state.pending === 0 && !state.active;
    overlay.classList.toggle("visible", open && !suppressed);
  });
  observer.observe(client.iframe, { attributes: true, attributeFilter: ["style"] });
  const teardown = () => {
    observer.disconnect();
    client.destroy();
    overlay.remove();
  };
  state.overlay = overlay;
  state.teardown = teardown;
  try {
    await new Promise<void>((resolve, reject) => {
      const timer = scheduleTimeout(
        () => reject(new Error("Nosskey iframe did not load")),
        NOSSKEY_READY_TIMEOUT_MS,
      );
      client.ready().then(
        () => {
          cancelTimeout(timer);
          resolve();
        },
        (error: unknown) => {
          cancelTimeout(timer);
          reject(error instanceof Error ? error : new Error(String(error)));
        },
      );
    });
    return client;
  } catch (error) {
    if (state.teardown === teardown) destroyNosskey();
    else teardown();
    throw error;
  }
}

function getClient(lang: "ja" | "en", generation: number): Promise<NosskeyIframeClient> {
  if (!state.clientPromise) {
    const promise = createClient(lang, generation).catch((error: unknown) => {
      if (state.clientPromise === promise) state.clientPromise = null;
      throw error;
    });
    state.clientPromise = promise;
  }
  return state.clientPromise;
}

export async function loginWithNosskey(lang: "ja" | "en"): Promise<NosskeyLogin> {
  const generation = state.generation;
  state.attempt += 1;
  const attempt = state.attempt;
  try {
    const value = await track(
      generation,
      getClient(lang, generation).then((client) => {
        if (client.iframe.style.display !== "none") state.overlay?.classList.add("visible");
        return client.getPublicKey();
      }),
    );
    const pubkey = parsePubkey(value);
    if (!pubkey) throw new Error("Nosskey returned an invalid public key");
    if (generation === state.generation && attempt === state.attempt) {
      state.active = true;
      state.activeAttempt = attempt;
    }
    return { pubkey, attempt };
  } catch (error) {
    if (generation === state.generation && attempt === state.attempt && !state.active)
      releaseNosskey();
    throw error;
  }
}
