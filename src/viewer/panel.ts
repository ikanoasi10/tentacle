import { LOGIN_WAIT_MS, PROFILE_TTL_MS, SPINNER_WAIT_MAX_FRAMES } from "../constants";
import { t } from "../core/i18n";
import type { PoolLike } from "../core/pool";
import { fetchProfilesViaOutbox } from "../core/query";
import { type Settings } from "./settings";
import { createAddBox, createChip } from "./panel.view";
import { type ProfileStore, type RelayListStore } from "../core/stores";

interface PanelDeps {
  root: ShadowRoot;
  settings: Settings;
  pool: PoolLike;
  profiles: ProfileStore;
  relayLists: RelayListStore;
  addRelay: (url: string, manual?: boolean) => void;
  removeRelay: (url: string) => void;
  beginImport: () => void;
  save: () => void;
}

export class SettingsPanel {
  private root: ShadowRoot;
  private settings: Settings;
  private pool: PoolLike;
  private profiles: ProfileStore;
  private relayLists: RelayListStore;
  private addRelayFn: (url: string, manual?: boolean) => void;
  private removeRelayFn: (url: string) => void;
  private beginImportFn: () => void;
  private saveFn: () => void;
  private profileFetching = false;
  private profNote = "";
  private loginWait = 0;

  constructor(deps: PanelDeps) {
    this.root = deps.root;
    this.settings = deps.settings;
    this.pool = deps.pool;
    this.profiles = deps.profiles;
    this.relayLists = deps.relayLists;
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
    const note = this.root.querySelector(".import .note") as HTMLElement | null;
    if (note) note.textContent = text;
  }

  syncProfileState(deferSpin = false) {
    const note = this.root.querySelector(".profnote") as HTMLElement | null;
    if (note && this.profNote) note.textContent = this.profNote;
    const btn = this.root.querySelector(".profwrap button") as HTMLElement | null;
    if (!btn) return;
    if (!this.profileFetching) {
      btn.classList.remove("loading");
      return;
    }
    if (deferSpin) {
      btn.classList.remove("loading");
      const spin = { tries: 0 };
      const apply = () => {
        if (!this.profileFetching) return;
        const b = this.root.querySelector(".profwrap button") as HTMLElement | null;
        if (!b) return;
        if (b.getClientRects().length > 0 || ++spin.tries > SPINNER_WAIT_MAX_FRAMES) {
          b.classList.add("loading");
          return;
        }
        requestAnimationFrame(apply);
      };
      requestAnimationFrame(apply);
      return;
    }
    if (btn.classList.contains("loading")) {
      btn.classList.remove("loading");
      void btn.offsetWidth;
    }
    btn.classList.add("loading");
  }

  wireProfile() {
    const wrap = this.root.querySelector(".profwrap") as HTMLElement | null;
    if (!wrap) return;
    wrap.addEventListener("action", async () => {
      if (this.profileFetching) return;
      const pubkeys = await this.profiles.allPubkeys();
      if (!pubkeys.length) {
        this.profNote = t().profNone;
        this.syncProfileState();
        return;
      }
      this.profileFetching = true;
      this.profNote = t().profFetching(pubkeys.length);
      this.syncProfileState();
      try {
        await this.profiles.clearMisses(pubkeys);
        const listMap = new Map<string, { relays: string[]; fresh: boolean }>();
        const fillListMap = async (pks: string[]): Promise<void> => {
          const [pk, ...rest] = pks;
          if (pk === undefined) return;
          const rec = this.relayLists.get(pk) ?? (await this.relayLists.load(pk));
          if (rec)
            listMap.set(pk, {
              relays: rec.relays,
              fresh: Date.now() - rec.fetchedAt <= PROFILE_TTL_MS,
            });
          await fillListMap(rest);
        };
        await fillListMap(pubkeys);
        const res = await fetchProfilesViaOutbox(
          this.settings.relays,
          pubkeys,
          (ev) => this.profiles.put(ev),
          listMap,
          (ev) => this.relayLists.put(ev),
        );
        this.pool.wantProfiles(pubkeys, true);
        this.profNote = t().profRefetched(res.lists, res.profiles);
      } finally {
        this.profileFetching = false;
        this.syncProfileState();
      }
    });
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
    this.settings.relays.forEach((url) => {
      const chip = createChip(url, this.pool.statusOf(url));
      chip.removeButton.addEventListener("action", () => this.removeRelayFn(url));
      box.appendChild(chip.el);
    });
    const add = createAddBox();
    add.addButton.addEventListener("action", () => {
      const v = add.input.value.trim();
      if (v) this.addRelayFn(v, true);
      add.input.value = "";
    });
    box.appendChild(add.el);
  }
}
