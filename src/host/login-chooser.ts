import "@ui-sdk/web/button";
import "@ui-sdk/web/dialog";
import type { UiDialogElement } from "@ui-sdk/web/dialog";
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
  themeSource?: () => HTMLElement | null;
}

const THEME_TOKENS = [
  "--t-text",
  "--t-panel-bg",
  "--t-border",
  "--t-shadow",
  "--t-accent-text",
  "--t-border-strong",
  "--t-btn-bg",
  "--t-btn-text",
  "--t-muted",
  "--t-accent",
] as const;

function applyTheme(targets: HTMLElement[], source: HTMLElement): void {
  const computed = getComputedStyle(source);
  const colorScheme =
    computed.colorScheme !== "normal"
      ? computed.colorScheme
      : panelColorScheme(computed.getPropertyValue("--t-panel-bg").trim());
  targets.forEach((target) => {
    THEME_TOKENS.forEach((token) => {
      const value = computed.getPropertyValue(token).trim();
      if (value) target.style.setProperty(token, value);
      else target.style.removeProperty(token);
    });
    target.style.colorScheme = colorScheme;
  });
}

function panelColorScheme(panelBg: string): string {
  const hex = panelBg.replace(/^#/, "");
  const expanded = hex.length === 3 ? Array.from(hex, (digit) => digit + digit).join("") : hex;
  if (!/^[0-9a-f]{6}$/i.test(expanded)) return "normal";
  const [r, g, b] = [0, 2, 4].map((index) => parseInt(expanded.slice(index, index + 2), 16) / 255);
  const luminance = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return luminance > 0.5 ? "light" : "dark";
}

interface ChooserState {
  dialog: HTMLElement | null;
  close: (() => void) | null;
}

const state: ChooserState = { dialog: null, close: null };

function ensureStyle(): void {
  if (document.querySelector("style[data-tentacle-login-chooser]")) return;
  const style = document.createElement("style");
  style.dataset.tentacleLoginChooser = "";
  style.textContent = `
.tentacle-login-backdrop { position:fixed; inset:0; z-index:9999; margin:0; padding:0; border:0; background:rgba(0,0,0,.45); }
.tentacle-login-card { position:fixed; z-index:9999; left:50%; top:50%; translate:-50% -50%; margin:0; width:min(360px,calc(100vw - max(32px,env(safe-area-inset-left) + env(safe-area-inset-right)))); max-height:calc(100dvh - max(32px,env(safe-area-inset-top) + env(safe-area-inset-bottom))); overflow:auto; box-sizing:border-box; display:flex; flex-direction:column; gap:18px; padding:20px; border:1px solid var(--t-border,#26314a); border-radius:16px; background:var(--t-panel-bg,#0b101d); box-shadow:0 18px 48px var(--t-shadow,rgba(0,0,0,.5)); color:var(--t-text,#e6edf3); font-family:system-ui,-apple-system,"Hiragino Sans",sans-serif; }
.tentacle-login-intro { display:flex; flex-direction:column; gap:6px; }
.tentacle-login-header { display:flex; align-items:center; justify-content:space-between; gap:12px; }
.tentacle-login-description { margin:0; color:var(--t-text,#e6edf3); font-size:13px; line-height:1.5; }
.tentacle-login-title { margin:0; font-size:17px; font-weight:650; }
.tentacle-login-close { flex:none; width:40px; height:40px; margin-right:-10px; padding:0; border:0; border-radius:50%; background:transparent; color:var(--t-accent-text,#a9c6f5); font:inherit; font-size:20px; line-height:1; cursor:pointer; }
.tentacle-login-close:disabled { opacity:.4; cursor:default; }
.tentacle-login-choice-group { display:flex; flex-direction:column; gap:4px; }
.tentacle-login-choice button { width:100%; min-height:44px; box-sizing:border-box; padding:11px 14px; line-height:1.4; border:1px solid var(--t-border-strong,#33507f); border-radius:10px; background:var(--t-btn-bg,#22345a); color:var(--t-btn-text,#dbe7fa); font:inherit; font-size:14px; cursor:pointer; }
.tentacle-login-choice button:hover:not(:disabled) { background:color-mix(in srgb, var(--t-btn-bg,#22345a) 82%, black); }
.tentacle-login-choice button:disabled { opacity:.55; cursor:default; }
.tentacle-login-note { margin:0 2px; color:var(--t-muted,#8fa6c4); font-size:12px; line-height:1.5; text-wrap:balance; }
.tentacle-login-status { margin:6px 0 0; padding:8px 10px; border:1px solid var(--t-border,#26314a); border-radius:8px; background:var(--t-panel-bg,#0b101d); color:var(--t-text,#e6edf3); font-size:12px; line-height:1.5; }
.tentacle-login-status:empty { height:0; margin:0; padding-top:0; padding-bottom:0; border-width:0; overflow:hidden; }
.tentacle-login-status a { color:var(--t-accent-text,#a9c6f5); }
.tentacle-login-card:focus { outline:none; }
.tentacle-login-card :focus-visible { outline:2px solid var(--t-accent,#57a7ff); outline-offset:2px; }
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
  if (state.dialog?.isConnected) return;
  state.close?.();
  ensureStyle();

  const strings = STRINGS[locale()];
  const dialog = document.createElement("ui-dialog") as UiDialogElement;
  dialog.className = "tentacle-login-chooser";
  // allow-comment
  // Keep the chooser out of the top layer: the Nosskey iframe overlay
  // must stay above it while a login is pending, so this is trap-focus
  // rather than a full modal.
  dialog.setAttribute("modal", "trap-focus");
  dialog.lang = locale();
  const backdrop = document.createElement("ui-dialog-backdrop");
  backdrop.className = "tentacle-login-backdrop";
  backdrop.hidden = true;
  const card = document.createElement("ui-dialog-content");
  card.className = "tentacle-login-card";
  card.hidden = true;
  card.setAttribute("inline", "");
  card.lang = locale();
  card.setAttribute("initial-focus", "content");

  const theme = { source: deps.themeSource?.() ?? null };
  const observeTheme = () => {
    if (!theme.source) return;
    themeObserver.observe(theme.source, {
      attributes: true,
      attributeFilter: ["style", "data-theme"],
    });
    themeObserver.observe(theme.source.parentNode ?? theme.source.getRootNode(), {
      childList: true,
    });
  };
  const syncTheme = () => {
    const next = deps.themeSource?.() ?? null;
    if (next !== theme.source) {
      theme.source = next;
      themeObserver.disconnect();
      observeTheme();
    }
    if (theme.source) applyTheme([card], theme.source);
  };
  const themeObserver = new MutationObserver(syncTheme);
  if (theme.source) applyTheme([card], theme.source);
  observeTheme();

  const title = document.createElement("ui-dialog-title");
  title.className = "tentacle-login-title";
  title.textContent = strings.title;

  const header = document.createElement("div");
  header.className = "tentacle-login-header";
  const closePart = document.createElement("ui-dialog-close");
  const closeWrap = document.createElement("ui-button");
  const closeButton = document.createElement("button");
  closeButton.type = "button";
  closeButton.className = "tentacle-login-close";
  closeButton.setAttribute("aria-label", strings.cancel);
  closeButton.textContent = "×";
  closeWrap.appendChild(closeButton);
  closePart.appendChild(closeWrap);

  const description = document.createElement("ui-dialog-description");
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

  const view = { pending: false, closed: false };
  const setPending = (pending: boolean) => {
    view.pending = pending;
    if (pending) dialog.setAttribute("dismissible", "false");
    else dialog.removeAttribute("dismissible");
    closeButton.disabled = pending;
    nostrLoginButton.disabled = pending;
    nosskeyButton.disabled = pending;
    if (pending) card.focus();
  };
  const finalize = () => {
    if (view.closed) return;
    view.closed = true;
    themeObserver.disconnect();
    dialog.remove();
    if (state.dialog === dialog) {
      state.dialog = null;
      state.close = null;
    }
  };
  const close = () => {
    if (view.closed) return;
    dialog.api.close();
    finalize();
  };
  state.dialog = dialog;
  state.close = close;
  dialog.addEventListener("openchangecomplete", (event) => {
    if (!event.detail.value) finalize();
  });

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

  header.append(title, closePart);
  const intro = document.createElement("div");
  intro.className = "tentacle-login-intro";
  intro.append(header, description);
  card.append(
    intro,
    choiceGroup(nostrLoginButton, nostrLoginNote),
    choiceGroup(nosskeyButton, note, status),
  );
  dialog.append(backdrop, card);
  document.body.appendChild(dialog);
  dialog.open = true;
}
