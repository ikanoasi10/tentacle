import { locale } from "../core/i18n";
import { nosskeyErrorKind } from "./nosskey";

const STRINGS = {
  ja: {
    title: "ログイン",
    cancel: "キャンセル",
    nostrLogin: "nostr-loginでログイン",
    nosskey: "Nosskey（パスキー）でログイン",
    note: "nosskey.appのパスキーを使います",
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
    cancel: "Cancel",
    nostrLogin: "Log in with nostr-login",
    nosskey: "Log in with Nosskey (passkey)",
    note: "Uses a passkey from nosskey.app",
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
.tentacle-login-card { position:relative; width:min(360px,100%); max-height:100%; overflow:auto; box-sizing:border-box; display:flex; flex-direction:column; gap:10px; padding:20px; border:1px solid #26314a; border-radius:16px; background:#0b101d; box-shadow:0 18px 48px rgba(0,0,0,.5); }
.tentacle-login-title { margin:0 32px 4px 0; font-size:17px; font-weight:650; }
.tentacle-login-close-wrap { position:absolute; top:10px; right:10px; }
.tentacle-login-close { width:32px; height:32px; border:0; border-radius:50%; background:transparent; color:#a9c6f5; font:inherit; font-size:20px; cursor:pointer; }
.tentacle-login-close:disabled { opacity:.4; cursor:default; }
.tentacle-login-choice { display:block; }
.tentacle-login-choice button { width:100%; box-sizing:border-box; padding:11px 14px; border:1px solid #33507f; border-radius:10px; background:#22345a; color:#dbe7fa; font:inherit; font-size:14px; cursor:pointer; }
.tentacle-login-choice button:hover:not(:disabled) { background:#2a4068; }
.tentacle-login-choice button:disabled { opacity:.55; cursor:default; }
.tentacle-login-note { margin:-4px 2px 2px; color:#8fa6c4; font-size:12px; line-height:1.5; }
.tentacle-login-status { min-height:18px; margin:2px 2px 0; color:#a9c6f5; font-size:12px; line-height:1.5; }
.tentacle-login-status[hidden] { display:none; }
.tentacle-login-status a { color:#a9c6f5; }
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
  const card = document.createElement("div");
  card.className = "tentacle-login-card";
  card.setAttribute("role", "dialog");
  card.setAttribute("aria-modal", "true");
  card.setAttribute("aria-labelledby", "tentacle-login-title");

  const title = document.createElement("h2");
  title.id = "tentacle-login-title";
  title.className = "tentacle-login-title";
  title.textContent = strings.title;

  const closeWrap = document.createElement("ui-button");
  closeWrap.className = "tentacle-login-close-wrap";
  const closeButton = document.createElement("button");
  closeButton.type = "button";
  closeButton.className = "tentacle-login-close";
  closeButton.setAttribute("aria-label", strings.cancel);
  closeButton.textContent = "×";
  closeWrap.appendChild(closeButton);

  const nostrLoginButton = button(strings.nostrLogin, "tentacle-login-nostr-login");
  const nosskeyButton = button(strings.nosskey, "tentacle-login-nosskey");
  const note = document.createElement("p");
  note.className = "tentacle-login-note";
  note.textContent = strings.note;
  const status = document.createElement("p");
  status.className = "tentacle-login-status";
  status.setAttribute("role", "status");
  status.hidden = true;

  const view = { pending: false, closed: false };
  const previouslyFocused = document.activeElement as HTMLElement | null;
  const setPending = (pending: boolean) => {
    view.pending = pending;
    closeButton.disabled = pending;
    nostrLoginButton.disabled = pending;
    nosskeyButton.disabled = pending;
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
    if (focusable.length === 0) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  };
  state.overlay = overlay;
  state.close = close;

  closeButton.addEventListener("click", () => {
    if (!view.pending) close();
  });
  overlay.addEventListener("click", (event) => {
    if (event.target === overlay && !view.pending) close();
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
    status.hidden = false;
    status.setAttribute("role", "status");
    status.textContent = strings.waiting;
    void deps
      .onNosskey()
      .then(() => close())
      .catch((error: unknown) => {
        if (view.closed) return;
        const kind = nosskeyErrorKind(error);
        status.setAttribute("role", "alert");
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

  card.append(
    title,
    closeWrap,
    nostrLoginButton.parentElement as HTMLElement,
    nosskeyButton.parentElement as HTMLElement,
    note,
    status,
  );
  overlay.appendChild(card);
  document.body.appendChild(overlay);
  nostrLoginButton.focus();
}
