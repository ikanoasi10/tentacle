import { locale } from "../core/i18n";
import { parsePubkey } from "../core/text";
import { browserRuntime } from "../viewer/runtime";
import { isAppleWebApp } from "./apple-web-app";
import { defineHost, hostInternal, type TentacleHost } from "./host";
import { licenses } from "./licenses.generated";
import { closeLoginDialog, openLoginDialog } from "./login-dialog";
import { destroyNosskey, loginWithNosskey, releaseNosskey } from "./nosskey";
import { applyQueryImport, stripQueryImport, stripQueryParam } from "./query-import";
import { localSettingsStore, type Settings } from "./settings";

const SAVED_PUBKEY_KEY = "tentacle-pubkey";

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
  const authState = { generation: 0 };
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
        closeLoginDialog();
        destroyNosskey();
        discardPendingPubkey();
      },
      login: {
        launch: () => {
          openLoginDialog({
            themeSource: () =>
              host()?.shadowRoot?.querySelector(".hoststage") as HTMLElement | null,
            showNosskey: !isAppleWebApp({
              standalone: (navigator as Navigator & { standalone?: boolean }).standalone,
              userAgent: navigator.userAgent,
              displayModeStandalone: window.matchMedia("(display-mode: standalone)").matches,
            }),
            onPubkey: (pubkey) => {
              authState.generation += 1;
              releaseNosskey();
              discardPendingPubkey();
              applyPubkey(pubkey);
            },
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
          closeLoginDialog();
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
    },
    tag,
  );

  const host = () => document.querySelector(tag) as TentacleHost | null;
  const applyPubkey = (value: string | null) => {
    const el = host();
    if (el) hostInternal(el)?.applyPubkey(value);
  };
  window.addEventListener("storage", (e) => {
    if (e.key === SAVED_PUBKEY_KEY && e.newValue === null && e.oldValue !== null) {
      authState.generation += 1;
      closeLoginDialog();
      releaseNosskey();
      discardPendingPubkey();
      applyPubkey(null);
    }
  });
}
