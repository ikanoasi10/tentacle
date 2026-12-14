import { BOOT_AUTH_WAIT_MS, SELF_LOGOUT_EXPIRY_MS } from "./constants";
import { registerServiceWorker } from "./pwa";
import { browserFlavor } from "./viewer/browser-flavor";
import { defineViewer } from "./viewer/viewer";

const initialAuth = new Promise<void>((resolve) => {
  const done = () => resolve();
  document.addEventListener("nlAuth", done, { once: true });
  window.setTimeout(done, BOOT_AUTH_WAIT_MS);
});
defineViewer({ ...browserFlavor, bootReady: initialAuth });
registerServiceWorker(import.meta.env.PROD);

interface Nip07 {
  getPublicKey(): Promise<string>;
}

interface TentacleViewerEl extends HTMLElement {
  setPubkey?: (v: string) => boolean;
  clearPubkey?: () => void;
  addRelays?: (urls: string[]) => void;
  enableLogin?: () => void;
}

interface NostrLoginWindow {
  tentacleNostrLogin?: boolean;
  tentacleNostrLoginLaunch?: () => void;
}

const nlStyle = document.createElement("style");
nlStyle.textContent = "dialog:has(> nl-auth) { padding:0; border:0; background:transparent; }";
document.head.appendChild(nlStyle);

const w = window as unknown as NostrLoginWindow;
w.tentacleNostrLogin = true;
w.tentacleNostrLoginLaunch = () => {
  document.dispatchEvent(new CustomEvent("nlLaunch", { detail: "welcome-login" }));
};
const viewer = document.querySelector("tentacle-viewer") as TentacleViewerEl | null;
viewer?.enableLogin?.();

const authState = { selfLogout: false, timer: 0 };

document.addEventListener("nlAuth", async (e) => {
  const detail = (e as CustomEvent).detail as { type?: string } | undefined;
  const viewer = document.querySelector("tentacle-viewer") as TentacleViewerEl | null;
  if (!viewer) return;
  if (detail?.type === "login" || detail?.type === "signup") {
    const nostr = (window as unknown as { nostr?: Nip07 }).nostr;
    if (!nostr) return;
    try {
      const pk = await nostr.getPublicKey();
      if (pk) {
        viewer.setPubkey?.(pk);
        authState.selfLogout = true;
        window.clearTimeout(authState.timer);
        authState.timer = window.setTimeout(() => {
          authState.selfLogout = false;
        }, SELF_LOGOUT_EXPIRY_MS);
        document.dispatchEvent(new Event("nlLogout"));
      }
    } catch {}
  } else if (detail?.type === "logout") {
    if (authState.selfLogout) {
      authState.selfLogout = false;
      window.clearTimeout(authState.timer);
      return;
    }
    viewer.clearPubkey?.();
  }
});
