import { IME_PROCESS_KEY_CODE } from "../../constants";
import type { PoolLike } from "../../core/pool";
import { onRelays, type Settings } from "../settings";
import { createAddBox, createChip } from "./panel.view";

interface PanelDeps {
  root: ShadowRoot;
  settings: Settings;
  pool: PoolLike;
  addRelay: (url: string, manual?: boolean) => boolean;
  removeRelay: (url: string) => void;
  importRelays: () => void;
  beginImport: () => void;
  save: () => void;
  readOnly?: () => boolean;
  hosted?: () => boolean;
  clearing?: () => boolean;
  showLogin: () => boolean;
  launchLogin: () => void;
}

export class SettingsPanel {
  private root: ShadowRoot;
  private settings: Settings;
  private pool: PoolLike;
  private addRelayFn: (url: string, manual?: boolean) => boolean;
  private removeRelayFn: (url: string) => void;
  private importRelaysFn: () => void;
  private beginImportFn: () => void;
  private saveFn: () => void;

  constructor(private deps: PanelDeps) {
    this.root = deps.root;
    this.settings = deps.settings;
    this.pool = deps.pool;
    this.addRelayFn = deps.addRelay;
    this.removeRelayFn = deps.removeRelay;
    this.importRelaysFn = deps.importRelays;
    this.beginImportFn = deps.beginImport;
    this.saveFn = deps.save;
  }

  private saverEl: (HTMLElement & { checked?: boolean }) | null = null;
  private importElement: HTMLElement | null = null;
  private chipsEl: HTMLElement | null = null;

  private saverBtn(): (HTMLElement & { checked?: boolean }) | null {
    if (!this.saverEl?.isConnected)
      this.saverEl = this.root.querySelector(".saverbtn") as
        | (HTMLElement & { checked?: boolean })
        | null;
    return this.saverEl;
  }

  private importEl(): HTMLElement | null {
    if (!this.importElement?.isConnected)
      this.importElement = this.root.querySelector(".import") as HTMLElement | null;
    return this.importElement;
  }

  private chipsBox(): HTMLElement | null {
    if (!this.chipsEl?.isConnected)
      this.chipsEl = this.root.querySelector(".chips") as HTMLElement | null;
    return this.chipsEl;
  }

  syncSaverState() {
    const btn = this.saverBtn();
    if (btn) btn.checked = !!this.settings.dataSaver;
  }

  wireSaver() {
    const btn = this.saverBtn();
    if (!btn) return;
    this.syncSaverState();
    btn.addEventListener("change", () => {
      if (this.deps.clearing?.()) {
        this.syncSaverState();
        throw new Error("tentacle-viewer: data saver is not editable while clearing local data");
      }
      this.settings.dataSaver = btn.checked ? true : undefined;
      this.saveFn();
    });
  }

  syncImport() {
    const el = this.importEl();
    if (el)
      el.hidden =
        !!this.deps.hosted?.() ||
        !!this.deps.readOnly?.() ||
        !(this.deps.showLogin() || this.settings.pubkey);
  }

  wireImport() {
    const easy = this.root.querySelector(".easywrap") as HTMLElement | null;
    easy?.addEventListener("action", () => {
      if (this.deps.clearing?.())
        throw new Error("tentacle-viewer: easy add is not available while clearing local data");
      if (
        this.deps.hosted?.() ||
        this.deps.readOnly?.() ||
        !(this.deps.showLogin() || this.settings.pubkey)
      )
        throw new Error("tentacle-viewer: easy add is not available");
      if (this.settings.pubkey) this.importRelaysFn();
      else {
        this.beginImportFn();
        this.launchLogin();
      }
    });
  }

  launchLogin() {
    this.deps.launchLogin();
  }

  renderChips() {
    this.syncImport();
    const box = this.chipsBox();
    if (!box) return;
    box.innerHTML = "";
    if (this.deps.readOnly?.() || this.deps.hosted?.()) {
      onRelays(this.settings).forEach((url) => {
        const chip = createChip(url, this.pool.statusOf(url));
        chip.removeButton.remove();
        box.appendChild(chip.el);
      });
      return;
    }
    const add = createAddBox();
    const submit = () => {
      if (this.deps.hosted?.())
        throw new Error("tentacle-viewer: relays are not editable in hosted mode");
      if (this.deps.readOnly?.())
        throw new Error("tentacle-viewer: relays are fixed by the relays attribute");
      const v = add.input.value.trim();
      if (!v || this.addRelayFn(v, true)) add.input.value = "";
    };
    add.addButton.addEventListener("action", submit);
    // allow-comment
    // Safari can deliver the confirming Enter after compositionend, when
    // isComposing is already false, so the IME process key code is checked
    // too; isComposing alone would submit on that Enter.
    add.input.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && !e.isComposing && e.keyCode !== IME_PROCESS_KEY_CODE) submit();
    });
    box.appendChild(add.el);
    onRelays(this.settings).forEach((url) => {
      const chip = createChip(url, this.pool.statusOf(url));
      chip.removeButton.addEventListener("action", () => {
        if (this.deps.hosted?.())
          throw new Error("tentacle-viewer: relays are not editable in hosted mode");
        if (this.deps.readOnly?.())
          throw new Error("tentacle-viewer: relays are fixed by the relays attribute");
        this.removeRelayFn(url);
      });
      box.appendChild(chip.el);
    });
  }
}
