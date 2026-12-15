import { BOOT_AUTH_WAIT_MS, DISPOSABLE_LOGOUT_EXPIRY_MS, SETTINGS_KEY } from "./constants";
import { parsePubkey } from "./core/text";
import { registerServiceWorker } from "./pwa";
import { browserFlavor } from "./viewer/browser-flavor";
import { defineViewer } from "./viewer/viewer";

const viewer = document.querySelector("tentacle-viewer");
const SAVED_PUBKEY_KEY = "tentacle-pubkey";

function savedPubkey(): string | null {
  try {
    const saved = parsePubkey(localStorage.getItem(SAVED_PUBKEY_KEY) ?? "");
    const legacy = JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? "{}") as {
      pubkey?: unknown;
    } & Record<string, unknown>;
    const legacyPk = typeof legacy.pubkey === "string" ? parsePubkey(legacy.pubkey) : null;
    if (legacyPk) {
      if (!saved) localStorage.setItem(SAVED_PUBKEY_KEY, legacyPk);
      delete legacy.pubkey;
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(legacy));
    }
    return saved ?? legacyPk;
  } catch {
    return null;
  }
}

function applyPubkey(pk: string | null) {
  try {
    if (pk) localStorage.setItem(SAVED_PUBKEY_KEY, pk);
    else localStorage.removeItem(SAVED_PUBKEY_KEY);
  } catch {}
  if (pk) viewer?.setAttribute("pubkey", pk);
  else viewer?.removeAttribute("pubkey");
}

const initial = savedPubkey();
if (initial) applyPubkey(initial);

const initialAuth = new Promise<void>((resolve) => {
  const done = () => resolve();
  document.addEventListener("nlAuth", done, { once: true });
  window.setTimeout(done, BOOT_AUTH_WAIT_MS);
});
defineViewer({
  ...browserFlavor,
  bootReady: initialAuth,
  login: {
    launch: () => document.dispatchEvent(new CustomEvent("nlLaunch", { detail: "welcome-login" })),
    logout: () => applyPubkey(null),
  },
  onClearLocalData: () => applyPubkey(null),
});
registerServiceWorker(import.meta.env.PROD);

interface Nip07 {
  getPublicKey(): Promise<string>;
}

const nlStyle = document.createElement("style");
nlStyle.textContent = "dialog:has(> nl-auth) { padding:0; border:0; background:transparent; }";
document.head.appendChild(nlStyle);

const authState = { ownLogout: false, timer: 0 };

document.addEventListener("nlAuth", async (e) => {
  const detail = (e as CustomEvent).detail as { type?: string } | undefined;
  if (!viewer?.isConnected) return;
  if (detail?.type === "login" || detail?.type === "signup") {
    const nostr = (window as unknown as { nostr?: Nip07 }).nostr;
    if (!nostr) return;
    try {
      const pk = await nostr.getPublicKey();
      if (pk) {
        applyPubkey(pk);
        authState.ownLogout = true;
        window.clearTimeout(authState.timer);
        authState.timer = window.setTimeout(() => {
          authState.ownLogout = false;
        }, DISPOSABLE_LOGOUT_EXPIRY_MS);
        document.dispatchEvent(new Event("nlLogout"));
      }
    } catch {}
  } else if (detail?.type === "logout") {
    if (authState.ownLogout) {
      authState.ownLogout = false;
      window.clearTimeout(authState.timer);
      return;
    }
    applyPubkey(null);
  }
});
