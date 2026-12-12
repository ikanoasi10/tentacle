import { LOGIN_WAIT_MS } from "../constants";
import type { PoolLike } from "../core/pool";
import { onRelays, type Settings } from "./settings";
import { createAddBox, createChip } from "./panel.view";

interface PanelDeps {
  root: ShadowRoot;
  settings: Settings;
  pool: PoolLike;
  addRelay: (url: string, manual?: boolean) => void;
  removeRelay: (url: string) => void;
  beginImport: () => void;
  save: () => void;
}

export class SettingsPanel {
  private root: ShadowRoot;
  private settings: Settings;
  private pool: PoolLike;
  private addRelayFn: (url: string, manual?: boolean) => void;
  private removeRelayFn: (url: string) => void;
  private beginImportFn: () => void;
  private saveFn: () => void;
  private loginWait = 0;

  constructor(deps: PanelDeps) {
    this.root = deps.root;
    this.settings = deps.settings;
    this.pool = deps.pool;
    this.addRelayFn = deps.addRelay;
    this.removeRelayFn = deps.removeRelay;
    this.beginImportFn = deps.beginImport;
    this.saveFn = deps.save;
  }

  syncSaverState() {
    const btn = this.root.querySelector(".saverbtn") as HTMLElement | null;
    if (!btn) return;
    btn.classList.toggle("on", !!this.settings.dataSaver);
    btn.setAttribute("aria-checked", String(!!this.settings.dataSaver));
  }

  wireSaver() {
    const wrap = this.root.querySelector(".saverwrap") as HTMLElement | null;
    if (!wrap) return;
    this.syncSaverState();
    wrap.addEventListener("action", () => {
      this.settings.dataSaver = this.settings.dataSaver ? undefined : true;
      this.saveFn();
      this.syncSaverState();
    });
  }

  showLogin() {
    const el = this.root.querySelector(".import") as HTMLElement | null;
    if (el) el.hidden = false;
  }

  importNote(text: string) {
    const note = this.root.querySelector(".import .importnote") as HTMLElement | null;
    if (note) note.textContent = text;
  }

  wireImport() {
    const login = this.root.querySelector(".loginwrap") as HTMLElement;
    login.addEventListener("action", () => {
      this.beginImportFn();
      const nl = window as unknown as {
        tentacleNostrLogin?: boolean;
        tentacleNostrLoginLaunch?: () => void;
      };
      this.setLoginLoading(true);
      if (nl.tentacleNostrLoginLaunch) {
        nl.tentacleNostrLoginLaunch();
        return;
      }
      if (nl.tentacleNostrLogin) {
        document.dispatchEvent(new CustomEvent("nlLaunch", { detail: "welcome-login" }));
        return;
      }
      this.setLoginLoading(false);
    });
  }

  private setLoginLoading(on: boolean) {
    const btn = this.root.querySelector(".loginbtn") as HTMLButtonElement | null;
    if (btn) {
      btn.classList.toggle("loading", on);
      btn.disabled = on;
    }
    window.clearTimeout(this.loginWait);
    if (!on) return;
    const obs = new MutationObserver(() => {
      if (document.querySelector("dialog")) {
        obs.disconnect();
        this.setLoginLoading(false);
      }
    });
    obs.observe(document.body, { childList: true });
    const onAuth = () => {
      obs.disconnect();
      this.setLoginLoading(false);
    };
    document.addEventListener("nlAuth", onAuth, { once: true });
    this.loginWait = window.setTimeout(() => {
      obs.disconnect();
      document.removeEventListener("nlAuth", onAuth);
      this.setLoginLoading(false);
    }, LOGIN_WAIT_MS);
  }

  renderChips() {
    const box = this.root.querySelector(".chips") as HTMLElement;
    if (!box) return;
    box.innerHTML = "";
    const add = createAddBox();
    const submit = () => {
      const v = add.input.value.trim();
      if (v) this.addRelayFn(v, true);
      add.input.value = "";
    };
    add.addButton.addEventListener("action", submit);
    add.input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") submit();
    });
    box.appendChild(add.el);
    onRelays(this.settings).forEach((url) => {
      const chip = createChip(url, this.pool.statusOf(url));
      chip.removeButton.addEventListener("action", () => this.removeRelayFn(url));
      box.appendChild(chip.el);
    });
  }
}
