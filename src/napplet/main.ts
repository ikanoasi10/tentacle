import { defineHost } from "../host/host";
import { NapPool } from "./nap-pool";
import { fetchOwnReadRelays } from "./own-relays";
import { nappletSettingsStore } from "./storage";

Object.defineProperty(window, "indexedDB", {
  value: {
    open: () => {
      throw new Error("indexedDB is not available in a napplet");
    },
  },
  configurable: true,
});

const { store, flush } = nappletSettingsStore(window.napplet?.storage);
const initialSettings = await store.load();
const link = window.napplet?.link;
const resource = window.napplet?.resource;
const outbox = window.napplet?.outbox;
defineHost(
  {
    settingsStore: store,
    initialSettings,
    hasStorage: Boolean(window.napplet?.storage),
    relayListOnly: true,
    buzzEnabled: false,
    getPubkey: async () => (await window.napplet?.identity?.getPublicKey()) ?? null,
    fetchOwnRelays: (pubkey) => fetchOwnReadRelays(outbox, pubkey),
    onClear: () => flush(),
  },
  {
    createPool: () => new NapPool(outbox),
    buzzEnabled: false,
    lookupEnabled: false,
    directProfileFetch: false,
    wakeLockAlways: true,
    autoMountNodes: true,
    openExternal: link
      ? (url, label) => {
          void link.open(url, { label });
        }
      : undefined,
    resolveImage: resource
      ? async (url) => URL.createObjectURL(await resource.bytes(url))
      : undefined,
    buildLabel: "napplet",
  },
);
document.getElementById("boot")?.remove();
