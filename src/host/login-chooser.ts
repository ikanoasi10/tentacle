import { locale } from "../core/i18n";
import { nosskeyErrorKind } from "./nosskey";

const STRINGS = {
  ja: {
    title: "ログイン",
    description: "Nostr Login または Nosskey でログインできます。",
    cancel: "閉じる",
    nostrLogin: "Nostr Loginでログイン",
    nostrLoginNote: "拡張機能や公開鍵の直接入力、Connectでログインします",
    nosskey: "Nosskeyでログイン",
    note: "Nosskeyでパスキーを使ってログインします",
    waiting: "Nosskeyの画面で許可してください",
    noKey:
      "Nosskeyのパスキーが見つかりませんでした。nosskey.appでパスキーを作ってから、もう一度お試しください",
    open: "nosskey.appを開く",
    rejected: "Nosskeyで拒否されました",
    rateLimited: "少し待ってから、もう一度お試しください",
    timeout: "時間切れになりました。もう一度お試しください",
    failed: "Nosskeyでログインできませんでした",
  },
  en: {
    title: "Login",
    description: "You can log in with Nostr Login or Nosskey.",
    cancel: "Close",
    nostrLogin: "Log in with Nostr Login",
    nostrLoginNote: "Use an extension, enter a public key directly, or use Connect to log in",
    nosskey: "Log in with Nosskey",
    note: "Use a passkey with Nosskey to log in",
    waiting: "Approve in the Nosskey screen",
    noKey: "No Nosskey passkey was found. Create one at nosskey.app, then try again",
    open: "Open nosskey.app",
    rejected: "The request was declined in Nosskey",
    rateLimited: "Wait a moment, then try again",
    timeout: "The request timed out. Please try again",
    failed: "Could not log in with Nosskey",
  },
} as const;

export interface LoginChooserDeps {
  onNostrLogin: () => void;
  onNosskey: () => Promise<void>;
}

interface ChooserState {
  overlay: HTMLElement | null;
  close: (() => void) | null;
}

const state: ChooserState = { overlay: null, close: null };

function ensureStyle(): void {
  if (document.querySelector("style[data-tentacle-login-chooser]")) return;
  const style = document.createElement("style");
  style.dataset.tentacleLoginChooser = "";
  style.textContent = `
.tentacle-login-chooser { position:fixed; inset:0; z-index:9999; display:flex; align-items:center; justify-content:center; padding:max(16px,env(safe-area-inset-top)) max(16px,env(safe-area-inset-right)) max(16px,env(safe-area-inset-bottom)) max(16px,env(safe-area-inset-left)); box-sizing:border-box; background:rgba(0,0,0,.45); color:#e6edf3; font-family:system-ui,-apple-system,"Hiragino Sans",sans-serif; }
.tentacle-login-card { position:relative; width:min(360px,100%); max-height:100%; overflow:auto; box-sizing:border-box; display:flex; flex-direction:column; gap:18px; padding:20px; border:1px solid #26314a; border-radius:16px; background:#0b101d; box-shadow:0 18px 48px rgba(0,0,0,.5); }
.tentacle-login-intro { display:flex; flex-direction:column; gap:6px; }
.tentacle-login-header { display:flex; align-items:center; justify-content:space-between; gap:12px; }
.tentacle-login-description { margin:0; color:#c7d7ee; font-size:13px; line-height:1.5; }
.tentacle-login-title { margin:0; font-size:17px; font-weight:650; }
.tentacle-login-close { flex:none; width:40px; height:40px; margin-right:-10px; padding:0; border:0; border-radius:50%; background:transparent; color:#a9c6f5; font:inherit; font-size:20px; line-height:1; cursor:pointer; }
.tentacle-login-close:disabled { opacity:.4; cursor:default; }
.tentacle-login-choice-group { display:flex; flex-direction:column; gap:4px; }
.tentacle-login-choice button { width:100%; min-height:44px; box-sizing:border-box; padding:11px 14px; line-height:1.4; border:1px solid #33507f; border-radius:10px; background:#22345a; color:#dbe7fa; font:inherit; font-size:14px; cursor:pointer; }
.tentacle-login-choice button:hover:not(:disabled) { background:#2a4068; }
.tentacle-login-choice button:disabled { opacity:.55; cursor:default; }
.tentacle-login-note { margin:0 2px; color:#8fa6c4; font-size:12px; line-height:1.5; text-wrap:balance; }
.tentacle-login-status { margin:6px 0 0; padding:8px 10px; border-radius:8px; background:rgba(87,167,255,.12); color:#cfe3ff; font-size:12px; line-height:1.5; }
.tentacle-login-status:empty { height:0; margin:0; padding-top:0; padding-bottom:0; overflow:hidden; }
.tentacle-login-status a { color:#a9c6f5; }
.tentacle-login-chooser .tentacle-login-card:focus { outline:none; }
.tentacle-login-chooser :focus-visible { outline:2px solid #57a7ff; outline-offset:2px; }
`;
  document.head.appendChild(style);
}

function button(label: string, className: string): HTMLButtonElement {
  const wrap = document.createElement("ui-button");
  wrap.className = "tentacle-login-choice";
  const el = document.createElement("button");
  el.type = "button";
  el.className = className;
  el.textContent = label;
  wrap.appendChild(el);
  return el;
}

function choiceGroup(choiceButton: HTMLButtonElement, ...rest: HTMLElement[]): HTMLElement {
  const group = document.createElement("div");
  group.className = "tentacle-login-choice-group";
  group.append(choiceButton.parentElement as HTMLElement, ...rest);
  return group;
}

function noteElement(id: string, text: string): HTMLElement {
  const note = document.createElement("p");
  note.id = id;
  note.className = "tentacle-login-note";
  note.textContent = text;
  return note;
}

export function closeLoginChooser(): void {
  state.close?.();
}

export function openLoginChooser(deps: LoginChooserDeps): void {
  if (state.overlay?.isConnected) return;
  state.close?.();
  ensureStyle();

  const strings = STRINGS[locale()];
  const overlay = document.createElement("div");
  overlay.className = "tentacle-login-chooser";
  overlay.lang = locale();
  const card = document.createElement("div");
  card.className = "tentacle-login-card";
  card.setAttribute("role", "dialog");
  card.setAttribute("aria-modal", "true");
  card.setAttribute("aria-labelledby", "tentacle-login-title");
  card.setAttribute("aria-describedby", "tentacle-login-description");
  card.tabIndex = -1;

  const title = document.createElement("h2");
  title.id = "tentacle-login-title";
  title.className = "tentacle-login-title";
  title.textContent = strings.title;

  const header = document.createElement("div");
  header.className = "tentacle-login-header";
  const closeWrap = document.createElement("ui-button");
  const closeButton = document.createElement("button");
  closeButton.type = "button";
  closeButton.className = "tentacle-login-close";
  closeButton.setAttribute("aria-label", strings.cancel);
  closeButton.textContent = "×";
  closeWrap.appendChild(closeButton);

  const description = document.createElement("p");
  description.id = "tentacle-login-description";
  description.className = "tentacle-login-description";
  description.textContent = strings.description;

  const nostrLoginButton = button(strings.nostrLogin, "tentacle-login-nostr-login");
  const nostrLoginNote = noteElement("tentacle-login-nostr-login-note", strings.nostrLoginNote);
  nostrLoginButton.setAttribute("aria-describedby", nostrLoginNote.id);
  const nosskeyButton = button(strings.nosskey, "tentacle-login-nosskey");
  const note = noteElement("tentacle-login-nosskey-note", strings.note);
  nosskeyButton.setAttribute("aria-describedby", note.id);
  const status = document.createElement("p");
  status.className = "tentacle-login-status";
  status.setAttribute("role", "status");

  const view = { pending: false, closed: false, pressedBackdrop: false };
  const previouslyFocused = document.activeElement as HTMLElement | null;
  const setPending = (pending: boolean) => {
    view.pending = pending;
    closeButton.disabled = pending;
    nostrLoginButton.disabled = pending;
    nosskeyButton.disabled = pending;
    if (pending) card.focus();
  };
  const close = () => {
    if (view.closed) return;
    view.closed = true;
    document.removeEventListener("keydown", onKeydown, true);
    overlay.remove();
    if (state.overlay === overlay) {
      state.overlay = null;
      state.close = null;
    }
    previouslyFocused?.focus?.();
  };
  const onKeydown = (event: KeyboardEvent) => {
    if (event.key === "Escape" && !view.pending) close();
    if (event.key !== "Tab") return;
    const focusable = [
      closeButton,
      nostrLoginButton,
      nosskeyButton,
      ...card.querySelectorAll("a[href]"),
    ].filter((el) => !(el as HTMLButtonElement).disabled) as HTMLElement[];
    if (focusable.length === 0) {
      event.preventDefault();
      return;
    }
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    const active = document.activeElement as HTMLElement;
    if (!focusable.includes(active)) {
      event.preventDefault();
      (event.shiftKey ? last : first).focus();
    } else if (event.shiftKey && active === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && active === last) {
      event.preventDefault();
      first.focus();
    }
  };
  state.overlay = overlay;
  state.close = close;

  closeButton.addEventListener("click", () => {
    if (!view.pending) close();
  });
  overlay.addEventListener("pointerdown", (event) => {
    view.pressedBackdrop = event.target === overlay;
  });
  overlay.addEventListener("click", (event) => {
    if (view.pressedBackdrop && event.target === overlay && !view.pending) close();
    view.pressedBackdrop = false;
  });
  document.addEventListener("keydown", onKeydown, true);

  nostrLoginButton.addEventListener("click", () => {
    if (view.pending) return;
    close();
    deps.onNostrLogin();
  });
  nosskeyButton.addEventListener("click", () => {
    if (view.pending) return;
    setPending(true);
    status.textContent = strings.waiting;
    void deps
      .onNosskey()
      .then(() => close())
      .catch((error: unknown) => {
        if (view.closed) return;
        const kind = nosskeyErrorKind(error);
        status.textContent =
          kind === "no-key"
            ? strings.noKey
            : kind === "rejected"
              ? strings.rejected
              : kind === "rate-limited"
                ? strings.rateLimited
                : kind === "timeout"
                  ? strings.timeout
                  : strings.failed;
        if (kind === "no-key") {
          const link = document.createElement("a");
          link.href = "https://nosskey.app";
          link.target = "_blank";
          link.rel = "noopener noreferrer";
          link.textContent = strings.open;
          status.append(" ", link);
        }
        setPending(false);
        nosskeyButton.focus();
      });
  });

  header.append(title, closeWrap);
  const intro = document.createElement("div");
  intro.className = "tentacle-login-intro";
  intro.append(header, description);
  card.append(
    intro,
    choiceGroup(nostrLoginButton, nostrLoginNote),
    choiceGroup(nosskeyButton, note, status),
  );
  overlay.appendChild(card);
  document.body.appendChild(overlay);
  card.focus();
}
