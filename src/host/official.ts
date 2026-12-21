import { init, launch, logout } from "nostr-login";
import { BOOT_AUTH_WAIT_MS, DISPOSABLE_LOGOUT_EXPIRY_MS } from "../constants";
import { locale } from "../core/i18n";
import { cancelTimeout, scheduleTimeout } from "../core/schedule";
import { parsePubkey } from "../core/text";
import { browserRuntime } from "../viewer/runtime";
import { isAppleWebApp } from "./apple-web-app";
import { defineHost, hostInternal, type TentacleHost } from "./host";
import { licenses } from "./licenses.generated";
import { closeLoginChooser, openLoginChooser } from "./login-chooser";
import { destroyNosskey, loginWithNosskey, releaseNosskey } from "./nosskey";
import { applyQueryImport, stripQueryImport, stripQueryParam } from "./query-import";
import { localSettingsStore, type Settings } from "./settings";

const SAVED_PUBKEY_KEY = "tentacle-pubkey";

const nostrLoginCardFit = { installed: false };

interface Nip07 {
  getPublicKey(): Promise<string>;
}

export function defineOfficialHost(tag = "tentacle-host"): void {
  const search = window.location.search;
  const importState = {
    pending: true,
    needsSave: false,
    recognized: false,
    pubkey: undefined as string | null | undefined,
    pubkeySaved: true,
    scrubLegacy: false,
  };
  const pubkeyStore = {
    load() {
      try {
        return parsePubkey(localStorage.getItem(SAVED_PUBKEY_KEY) ?? "");
      } catch {
        return null;
      }
    },
    save(pk: string | null): boolean {
      try {
        if (pk) localStorage.setItem(SAVED_PUBKEY_KEY, pk);
        else localStorage.removeItem(SAVED_PUBKEY_KEY);
        return true;
      } catch (error) {
        console.warn(
          pk
            ? "tentacle-viewer: failed to save the login key"
            : "tentacle-viewer: failed to delete the saved login key",
          error,
        );
        return false;
      }
    },
  };
  const applyImportedPubkey = (settings: Settings): Settings => {
    if (importState.pubkey === undefined) return settings;
    if (!importState.pubkeySaved) importState.pubkeySaved = pubkeyStore.save(importState.pubkey);
    if (importState.pubkeySaved && importState.pubkey) settings.pubkey = importState.pubkey;
    else delete settings.pubkey;
    if (importState.pubkeySaved) delete settings.legacyPubkey;
    return settings;
  };
  const discardPendingPubkey = () => {
    if (importState.pubkey === undefined) return;
    importState.pubkey = undefined;
    importState.pubkeySaved = true;
    importState.scrubLegacy = true;
    const stored = localSettingsStore.load();
    if (stored.legacyPubkey) {
      delete stored.legacyPubkey;
      localSettingsStore.save(stored);
    }
    try {
      window.history.replaceState(
        window.history.state,
        "",
        `${window.location.pathname}${stripQueryParam(window.location.search, "pubkey")}${window.location.hash}`,
      );
    } catch {}
  };
  const initialSettings = (el: HTMLElement) => {
    const settings = localSettingsStore.load();
    if (!importState.pending) {
      if (importState.scrubLegacy) delete settings.legacyPubkey;
      return applyImportedPubkey(settings);
    }
    importState.pending = false;
    const imported = applyQueryImport(search, settings, window.location.protocol === "https:");
    importState.needsSave = imported.changed;
    importState.recognized = imported.recognized;
    importState.pubkey = imported.pubkey;
    importState.pubkeySaved = imported.pubkey === undefined;
    if (imported.invalid.length > 0)
      console.warn(
        `tentacle-host: ignored invalid query parameter(s): ${imported.invalid.join(", ")}`,
      );
    if (imported.lang !== undefined) {
      if (imported.lang) el.setAttribute("lang", imported.lang);
      else el.removeAttribute("lang");
    }
    return applyImportedPubkey(imported.settings);
  };
  void init({
    darkMode: true,
    theme: "ocean",
    noBanner: true,
    methods: ["connect", "extension", "readOnly"],
    perms: "",
    // allow-comment
    // Keep localSignup on without the local method: nostr-login only then
    // hides its sign-up entry, and a locally created key would be discarded
    // by the disposable logout after the public key is read.
    localSignup: true,
  }).catch(() => {});
  const initialAuth = new Promise<void>((resolve) => {
    const done = () => resolve();
    document.addEventListener("nlAuth", done, { once: true });
    scheduleTimeout(done, BOOT_AUTH_WAIT_MS);
  });
  const authState = { ownLogout: false, timer: 0, generation: 0 };
  defineHost(
    {
      settingsStore: localSettingsStore,
      initialSettings,
      persistInitialSettings: () => importState.needsSave,
      afterInitialSettingsSave: (saved) => {
        if (!importState.recognized) return;
        if (importState.needsSave && !saved) return;
        if (importState.pubkey !== undefined && !importState.pubkeySaved) return;
        importState.needsSave = false;
        importState.recognized = false;
        importState.pubkey = undefined;
        importState.pubkeySaved = true;
        try {
          window.history.replaceState(
            window.history.state,
            "",
            `${window.location.pathname}${stripQueryImport(window.location.search)}${window.location.hash}`,
          );
        } catch {}
      },
      hasStorage: true,
      syncClear: true,
      ownsShellCache: true,
      onClear: () => {
        authState.generation += 1;
        closeLoginChooser();
        destroyNosskey();
        discardPendingPubkey();
      },
      login: {
        launch: () => {
          const launchNostrLogin = () => void launch("welcome-login").catch(() => {});
          if (
            isAppleWebApp({
              standalone: (navigator as Navigator & { standalone?: boolean }).standalone,
              userAgent: navigator.userAgent,
              displayModeStandalone: window.matchMedia("(display-mode: standalone)").matches,
            })
          ) {
            launchNostrLogin();
            return;
          }
          openLoginChooser({
            themeSource: () =>
              host()?.shadowRoot?.querySelector(".hoststage") as HTMLElement | null,
            onNostrLogin: launchNostrLogin,
            onNosskey: async () => {
              const generation = authState.generation;
              const { pubkey, attempt } = await loginWithNosskey(locale());
              if (generation !== authState.generation || !host()?.isConnected) {
                releaseNosskey(attempt);
                return;
              }
              authState.generation += 1;
              discardPendingPubkey();
              applyPubkey(pubkey);
            },
          });
        },
        onLogout: () => {
          authState.generation += 1;
          closeLoginChooser();
          releaseNosskey();
          discardPendingPubkey();
        },
      },
      pubkeyStore,
    },
    {
      ...browserRuntime,
      lookupEnabled: true,
      directProfileFetch: true,
      licenses,
      bootReady: initialAuth,
    },
    tag,
  );

  const host = () => document.querySelector(tag) as TentacleHost | null;
  const applyPubkey = (value: string | null) => {
    const el = host();
    if (el) hostInternal(el)?.applyPubkey(value);
  };
  if (!nostrLoginCardFit.installed) {
    nostrLoginCardFit.installed = true;
    const nlDialogStyle = document.createElement("style");
    nlDialogStyle.textContent =
      "dialog:has(> nl-auth) { padding:0; border:0; background:transparent; }";
    document.head.appendChild(nlDialogStyle);
    // allow-comment
    // The card sits in nl-auth's shadow tree under a fixed full-viewport
    // root, so sizing the dialog from outside cannot inset it; the width
    // cap has to be restated inside the shadow tree, or the card runs
    // edge to edge on narrow screens. The .nl-bg class is an upstream
    // internal, so a rename there silently restores the full-width card;
    // a test pins the class in the installed package to catch that.
    const fitNostrLoginCard = (root: ParentNode) => {
      const els =
        root instanceof Element && root.matches("nl-auth")
          ? [root, ...root.querySelectorAll("nl-auth")]
          : [...root.querySelectorAll("nl-auth")];
      els.forEach((el) => {
        const shadow = el.shadowRoot;
        if (!shadow || shadow.querySelector("style[data-tentacle-nl-card]")) return;
        const style = document.createElement("style");
        style.dataset.tentacleNlCard = "";
        style.textContent =
          ".nl-bg{width:min(512px,calc(100% - 32px))!important;" +
          "margin-inline:auto!important;" +
          "max-height:calc(100% - 32px)!important;" +
          "overflow-x:hidden!important;overflow-y:auto!important}";
        shadow.appendChild(style);
      });
    };
    new MutationObserver((records) => {
      records.forEach((record) => {
        record.addedNodes.forEach((node) => {
          if (node instanceof Element) fitNostrLoginCard(node);
        });
      });
    }).observe(document.documentElement, { childList: true, subtree: true });
  }

  window.addEventListener("storage", (e) => {
    if (e.key === SAVED_PUBKEY_KEY && e.newValue === null && e.oldValue !== null) {
      authState.generation += 1;
      closeLoginChooser();
      releaseNosskey();
      discardPendingPubkey();
      applyPubkey(null);
    }
  });

  document.addEventListener("nlAuth", async (e) => {
    const detail = (e as CustomEvent).detail as { type?: string } | undefined;
    if (!host()?.isConnected) return;
    if (detail?.type === "login" || detail?.type === "signup") {
      const nostr = (window as unknown as { nostr?: Nip07 }).nostr;
      if (!nostr) return;
      const generation = authState.generation;
      try {
        const pk = await nostr.getPublicKey();
        if (pk && generation === authState.generation) {
          authState.generation += 1;
          closeLoginChooser();
          releaseNosskey();
          discardPendingPubkey();
          applyPubkey(pk);
          authState.ownLogout = true;
          cancelTimeout(authState.timer);
          authState.timer = scheduleTimeout(() => {
            authState.ownLogout = false;
          }, DISPOSABLE_LOGOUT_EXPIRY_MS);
          void logout().catch(() => {});
        }
      } catch {}
    } else if (detail?.type === "logout") {
      if (authState.ownLogout) {
        authState.ownLogout = false;
        cancelTimeout(authState.timer);
        return;
      }
      authState.generation += 1;
      closeLoginChooser();
      releaseNosskey();
      discardPendingPubkey();
      applyPubkey(null);
    }
  });
}
