import { LOGIN_WAIT_MS, PROFILE_TTL_MS, SPINNER_WAIT_MAX_FRAMES } from "../constants";
import { type RelayPool } from "../nostr/pool";
import { fetchProfilesViaOutbox } from "../nostr/query";
import { type Settings } from "./settings";
import { type ProfileStore, type RelayListStore } from "../nostr/stores";

interface PanelDeps {
  root: ShadowRoot;
  settings: Settings;
  pool: RelayPool;
  profiles: ProfileStore;
  relayLists: RelayListStore;
  addRelay: (url: string, manual?: boolean) => void;
  removeRelay: (url: string) => void;
  beginImport: () => void;
}

export class SettingsPanel {
  private root: ShadowRoot;
  private settings: Settings;
  private pool: RelayPool;
  private profiles: ProfileStore;
  private relayLists: RelayListStore;
  private addRelayFn: (url: string, manual?: boolean) => void;
  private removeRelayFn: (url: string) => void;
  private beginImportFn: () => void;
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
      let tries = 0;
      const apply = () => {
        if (!this.profileFetching) return;
        const b = this.root.querySelector(".profwrap button") as HTMLElement | null;
        if (!b) return;
        if (b.getClientRects().length > 0 || ++tries > SPINNER_WAIT_MAX_FRAMES) {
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
        this.profNote = "キャッシュ済みのプロフィールはありません";
        this.syncProfileState();
        return;
      }
      this.profileFetching = true;
      this.profNote = `${pubkeys.length} 人のリレーリストを取得中…`;
      this.syncProfileState();
      try {
        await this.profiles.clearMisses(pubkeys);
        const listMap = new Map<string, { relays: string[]; fresh: boolean }>();
        for (const pk of pubkeys) {
          const rec = this.relayLists.get(pk) ?? (await this.relayLists.load(pk));
          if (rec)
            listMap.set(pk, {
              relays: rec.relays,
              fresh: Date.now() - rec.fetchedAt <= PROFILE_TTL_MS,
            });
        }
        const res = await fetchProfilesViaOutbox(
          this.settings.relays,
          pubkeys,
          (ev) => this.profiles.put(ev),
          listMap,
          (ev) => this.relayLists.put(ev),
        );
        this.pool.wantProfiles(pubkeys, true);
        this.profNote = `再取得しました（リスト ${res.lists} 人・プロフィール ${res.profiles} 件）`;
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
    for (const url of this.settings.relays) {
      const chip = document.createElement("span");
      chip.className = "chip";
      chip.innerHTML = `<span class="dot" data-dot></span><span></span><ui-button><button title="remove">×</button></ui-button>`;
      (chip.querySelector("span:nth-child(2)") as HTMLElement).textContent = url.replace(
        "wss://",
        "",
      );
      (chip.querySelector("ui-button") as HTMLElement).addEventListener("action", () =>
        this.removeRelayFn(url),
      );
      chip.dataset.url = url;
      const s = this.pool.statusOf(url);
      chip.classList.toggle("down", s === "closed" || s === "error");
      (chip.querySelector("[data-dot]") as HTMLElement).className = `dot ${s}`;
      box.appendChild(chip);
    }
    const add = document.createElement("span");
    add.className = "addbox";
    add.innerHTML = `<ui-input><input placeholder="wss://relay.example.com" /></ui-input><ui-button><button>＋ リレー追加</button></ui-button>`;
    const input = add.querySelector("input") as HTMLInputElement;
    (add.querySelector("ui-button") as HTMLElement).addEventListener("action", () => {
      const v = input.value.trim();
      if (v) this.addRelayFn(v, true);
      input.value = "";
    });
    box.appendChild(add);
  }
}
