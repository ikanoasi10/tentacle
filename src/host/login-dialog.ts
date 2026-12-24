import "@ui-sdk/web/button";
import "@ui-sdk/web/dialog";
import "@ui-sdk/web/field";
import "@ui-sdk/web/input";
import "@ui-sdk/web/separator";
import type { UiDialogElement } from "@ui-sdk/web/dialog";
import { npubEncode } from "nostr-tools/nip19";
import qrcode from "qrcode-generator";
import {
  checkIcon,
  copyIcon,
  iconElement,
  keyIcon,
  loginConnectIcon,
  loginExtensionIcon,
  loginNosskeyIcon,
} from "../assets/icons";
import { COPY_CHECK_MS, EXTENSION_POLL_MS } from "../constants";
import { locale } from "../core/i18n";
import { pubkeyColor } from "../core/pubkey-color";
import { shortNpub } from "../core/text";
import { cancelInterval, cancelTimeout, scheduleInterval, scheduleTimeout } from "../core/schedule";
import {
  hasNip07Extension,
  loginErrorKind,
  loginWithBunker,
  loginWithExtension,
  loginWithPubkeyInput,
  startNostrConnect,
  type NostrConnectLogin,
} from "./login";
import { nosskeyErrorKind } from "./nosskey";

const STRINGS = {
  ja: {
    title: "ログイン",
    cancel: "閉じる",
    back: "戻る",
    extension: "拡張機能でログイン",
    extensionChoice: "ブラウザ拡張",
    extensionNote: "ブラウザ拡張機能を使います",
    connect: "Connectでログイン",
    connectChoice: "Connect",
    connectNote: "署名アプリでQRコードを読み取るか、bunker URLを入力します",
    nosskey: "Nosskeyでログイン",
    nosskeyChoice: "Nosskey",
    nosskeyNote: "Nosskeyでパスキーを使ってログインします",
    connectTitle: "Connectでログイン",
    connectGuide: "署名アプリでQRコードを読み取ってください。",
    waiting: "接続を待っています",
    copyUri: "接続URLをコピー",
    copied: "コピーしました",
    copyFailed: "コピーできませんでした",
    bunkerLabel: "bunker URL",
    bunkerAction: "接続する",
    pubkeyLabel: "ユーザー情報",
    toolMethods: "または、ツールでログイン",
    confirmGuide: "このユーザーの公開鍵でログインします",
    copyNpub: "公開鍵をコピー",
    confirmScope:
      "このページは公開鍵のみを利用し、読み取り専用で動作します。ユーザーがフォローしている人や接続リレーを読み取るだけで、ユーザーとして投稿やリアクション、プロフィール編集などの書き込みはできません。",
    confirmCancel: "キャンセル",
    pubkeyAction: "ログインする",
    checking: "確認しています",
    authLink: "署名アプリで承認する",
    qrLabel: "Connect接続用QRコード",
    retry: "もう一度試す",
    unavailable: "拡張機能が見つかりませんでした",
    rejected: "拒否されました",
    invalid: "公開鍵として読み取れませんでした",
    invalidBunker: "bunker URLとして読み取れませんでした",
    secretKey: "秘密鍵は入力できません。公開鍵を入力してください",
    timeout: "時間切れになりました。もう一度お試しください",
    failed: "ログインできませんでした",
    nosskeyWaiting: "Nosskeyの画面で許可してください",
    noKey:
      "Nosskeyのパスキーが見つかりませんでした。nosskey.appでパスキーを作ってから、もう一度お試しください",
    open: "nosskey.appを開く",
    nosskeyRejected: "Nosskeyで拒否されました",
    rateLimited: "少し待ってから、もう一度お試しください",
    nosskeyFailed: "Nosskeyでログインできませんでした",
  },
  en: {
    title: "Login",
    cancel: "Close",
    back: "Back",
    extension: "Log in with an extension",
    extensionChoice: "Browser extension",
    extensionNote: "Use a browser extension",
    connect: "Log in with Connect",
    connectChoice: "Connect",
    connectNote: "Scan the QR code with a signer app, or enter a bunker URL",
    nosskey: "Log in with Nosskey",
    nosskeyChoice: "Nosskey",
    nosskeyNote: "Use a passkey with Nosskey to log in",
    connectTitle: "Log in with Connect",
    connectGuide: "Scan the QR code with your signer app.",
    waiting: "Waiting for a connection",
    copyUri: "Copy the connection URL",
    copied: "Copied",
    copyFailed: "Could not copy",
    bunkerLabel: "bunker URL",
    bunkerAction: "Connect",
    pubkeyLabel: "User info",
    toolMethods: "Or log in with a tool",
    confirmGuide: "You will log in with this user's public key",
    copyNpub: "Copy the public key",
    confirmScope:
      "This page uses only the public key and works in read-only mode. It only reads who the user follows and their connected relays; it cannot write as the user, such as posting, reacting, or editing their profile.",
    confirmCancel: "Cancel",
    pubkeyAction: "Log in",
    checking: "Checking",
    authLink: "Approve in your signer app",
    qrLabel: "QR code for Connect",
    retry: "Try again",
    unavailable: "No extension was found",
    rejected: "The request was declined",
    invalid: "That could not be read as a public key",
    invalidBunker: "That could not be read as a bunker URL",
    secretKey: "Do not enter a secret key. Enter a public key",
    timeout: "The request timed out. Please try again",
    failed: "Could not log in",
    nosskeyWaiting: "Approve in the Nosskey screen",
    noKey: "No Nosskey passkey was found. Create one at nosskey.app, then try again",
    open: "Open nosskey.app",
    nosskeyRejected: "The request was declined in Nosskey",
    rateLimited: "Wait a moment, then try again",
    nosskeyFailed: "Could not log in with Nosskey",
  },
} as const;

type Strings = (typeof STRINGS)["ja"] | (typeof STRINGS)["en"];

export interface LoginDialogDeps {
  onPubkey: (pubkey: string) => void;
  onNosskey: () => Promise<string>;
  showNosskey: boolean;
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
  "--t-toolbtn-bg",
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

interface DialogState {
  dialog: HTMLElement | null;
  close: (() => void) | null;
}

const state: DialogState = { dialog: null, close: null };

function ensureStyle(): void {
  if (document.querySelector("style[data-tentacle-login-dialog]")) return;
  const style = document.createElement("style");
  style.dataset.tentacleLoginDialog = "";
  style.textContent = `
.tentacle-login-backdrop { position:fixed; inset:0; z-index:9999; margin:0; padding:0; border:0; background:rgba(0,0,0,.45); }
.tentacle-login-card { position:fixed; z-index:9999; left:50%; top:50%; translate:-50% -50%; margin:0; width:min(360px,calc(100vw - max(32px,env(safe-area-inset-left) + env(safe-area-inset-right)))); max-height:calc(100dvh - max(32px,env(safe-area-inset-top) + env(safe-area-inset-bottom))); overflow:auto; box-sizing:border-box; display:flex; flex-direction:column; gap:18px; padding:20px; border:1px solid var(--t-border,#26314a); border-radius:16px; background:var(--t-panel-bg,#0b101d); box-shadow:0 18px 48px var(--t-shadow,rgba(0,0,0,.5)); color:var(--t-text,#e6edf3); font-family:system-ui,-apple-system,"Hiragino Sans",sans-serif; }
.tentacle-login-intro { display:flex; flex-direction:column; gap:6px; }
.tentacle-login-header { display:flex; align-items:center; justify-content:space-between; gap:12px; }
.tentacle-login-title { margin:0; font-size:17px; font-weight:650; }
.tentacle-login-close { flex:none; width:40px; height:40px; margin-right:-10px; padding:0; border:0; border-radius:50%; background:transparent; color:var(--t-accent-text,#a9c6f5); font:inherit; font-size:20px; line-height:1; cursor:pointer; }
.tentacle-login-close:disabled { opacity:.4; cursor:default; }
.tentacle-login-screen { display:flex; flex-direction:column; gap:14px; }
.tentacle-login-screen[hidden] { display:none; }
.tentacle-login-methods-group { display:flex; flex-direction:column; gap:10px; }
.tentacle-login-methods-heading { margin:0; color:var(--t-muted,#8fa6c4); font-size:12px; line-height:1.5; text-align:center; }
.tentacle-login-confirm-identity { display:flex; align-items:center; gap:7px; margin:0 2px; }
.tentacle-login-confirm-head { display:flex; flex-direction:column; gap:6px; }
.tentacle-login-confirm-guide { margin:0 2px; font-size:13px; line-height:1.5; }
.tentacle-login-confirm-scope { margin:0 2px; color:var(--t-muted,#8fa6c4); font-size:12px; line-height:1.6; }
.tentacle-login-confirm-key { display:grid; place-items:center; flex:none; }
.tentacle-login-confirm-npub { font-family:ui-monospace,SFMono-Regular,Menlo,monospace; font-size:13px; overflow-wrap:anywhere; }
.tentacle-login-confirm-copy { flex:none; width:32px; height:32px; margin:-6px 0 -6px -3px; padding:0; border:0; border-radius:50%; background:transparent; color:var(--t-accent-text,#a9c6f5); display:grid; place-items:center; cursor:pointer; }
.tentacle-login-confirm-copy:hover:not(:disabled) { background:var(--t-toolbtn-bg,#0f1521); }
.tentacle-login-confirm-copy:disabled { opacity:.55; cursor:default; }
.tentacle-login-copy-fallback { position:fixed; left:0; top:0; width:1px; height:1px; opacity:0; pointer-events:none; }
.tentacle-login-confirm-actions { display:flex; gap:10px; }
.tentacle-login-confirm-actions .tentacle-login-action { flex:1 1 0; min-width:0; }
.tentacle-login-confirm-actions button.tentacle-login-confirm-cancel { background:transparent; color:var(--t-text,#e6edf3); }
.tentacle-login-confirm-actions button.tentacle-login-confirm-cancel:hover:not(:disabled) { background:var(--t-toolbtn-bg,#0f1521); }
.tentacle-login-methods { display:flex; justify-content:center; align-items:start; gap:8px; }
.tentacle-login-method { flex:1 1 0; max-width:96px; min-width:0; display:flex; justify-content:center; container-type:inline-size; }
.tentacle-login-separator { display:block; height:1px; background:var(--t-border,#26314a); }
.tentacle-login-pubkey-group { display:flex; align-items:stretch; }
.tentacle-login-pubkey-group ui-input { flex:1; min-width:0; display:flex; }
.tentacle-login-field .tentacle-login-pubkey-group input { border-radius:10px 0 0 10px; }
.tentacle-login-pubkey-group .tentacle-login-action { display:flex; }
.tentacle-login-pubkey-group .tentacle-login-action button { width:auto; white-space:nowrap; border-left:0; border-radius:0 10px 10px 0; }
.tentacle-login-pubkey-group input:focus-visible { position:relative; z-index:1; }
.tentacle-login-method button { min-width:0; width:fit-content; max-width:calc(100cqw + 6px); display:flex; flex-direction:column; align-items:center; gap:8px; padding:0; border:0; background:transparent; color:var(--t-text,#e6edf3); font:inherit; cursor:pointer; }
.tentacle-login-method-icon { width:min(56px,100cqw); aspect-ratio:1; box-sizing:border-box; display:grid; place-items:center; border:1px solid var(--t-border,#26314a); border-radius:50%; background:var(--t-toolbtn-bg,#0f1521); color:var(--t-accent-text,#a9c6f5); }
.tentacle-login-method button:hover:not(:disabled) .tentacle-login-method-icon { border-color:var(--t-accent-text,#a9c6f5); }
.tentacle-login-method button:disabled { opacity:.55; cursor:default; }
.tentacle-login-method-label { max-width:calc(100cqw + 6px); font-size:12px; line-height:1.25; text-align:center; overflow-wrap:anywhere; }
.tentacle-login-sr-only { position:absolute; width:1px; height:1px; overflow:hidden; clip-path:inset(50%); white-space:nowrap; }
.tentacle-login-action button { width:100%; min-height:44px; box-sizing:border-box; padding:11px 14px; line-height:1.4; border:1px solid var(--t-border-strong,#33507f); border-radius:10px; background:var(--t-btn-bg,#22345a); color:var(--t-btn-text,#dbe7fa); font:inherit; font-size:14px; cursor:pointer; }
.tentacle-login-action button:hover:not(:disabled) { background:color-mix(in srgb, var(--t-btn-bg,#22345a) 82%, black); }
.tentacle-login-action button:disabled { opacity:.55; cursor:default; }
.tentacle-login-note { margin:0 2px; color:var(--t-muted,#8fa6c4); font-size:12px; line-height:1.5; text-wrap:balance; }
.tentacle-login-status { overflow-wrap:anywhere; margin:6px 0 0; padding:8px 10px; border:1px solid var(--t-border,#26314a); border-radius:8px; background:var(--t-panel-bg,#0b101d); color:var(--t-text,#e6edf3); font-size:12px; line-height:1.5; }
.tentacle-login-status:empty { height:0; margin:0; padding-top:0; padding-bottom:0; border-width:0; overflow:hidden; }
.tentacle-login-status a { color:var(--t-accent-text,#a9c6f5); }
.tentacle-login-back { align-self:flex-start; padding:4px 2px; border:0; background:transparent; color:var(--t-accent-text,#a9c6f5); font:inherit; font-size:13px; cursor:pointer; }
.tentacle-login-qr { align-self:center; width:min(220px,100%); aspect-ratio:1; box-sizing:border-box; overflow:hidden; border-radius:12px; background:#fff; }
.tentacle-login-qr[hidden] { display:none; }
.tentacle-login-qr svg { display:block; width:100%; height:auto; aspect-ratio:1; }
.tentacle-login-field { display:flex; flex-direction:column; gap:6px; font-size:13px; }
.tentacle-login-field input { width:100%; min-height:44px; box-sizing:border-box; padding:10px 12px; border:1px solid var(--t-border-strong,#33507f); border-radius:10px; background:var(--t-panel-bg,#0b101d); color:var(--t-text,#e6edf3); font:inherit; font-size:13px; }
.tentacle-login-card:focus { outline:none; }
.tentacle-login-card :focus-visible { outline:2px solid var(--t-accent,#57a7ff); outline-offset:2px; }
`;
  document.head.appendChild(style);
}

function button(label: string, className: string): HTMLButtonElement {
  const wrap = document.createElement("ui-button");
  wrap.className = "tentacle-login-action";
  const el = document.createElement("button");
  el.type = "button";
  el.className = className;
  el.textContent = label;
  wrap.appendChild(el);
  return el;
}

function methodButton(
  icon: string,
  label: string,
  className: string,
  fullLabel: string,
  note: string,
): HTMLButtonElement {
  const wrap = document.createElement("ui-button");
  wrap.className = "tentacle-login-method";
  const el = document.createElement("button");
  el.type = "button";
  el.className = className;
  el.setAttribute("aria-label", fullLabel);
  const noteEl = document.createElement("span");
  noteEl.id = `${className}-note`;
  noteEl.className = "tentacle-login-sr-only";
  noteEl.textContent = note;
  el.setAttribute("aria-describedby", noteEl.id);
  const circle = document.createElement("span");
  circle.className = "tentacle-login-method-icon";
  circle.appendChild(iconElement(icon, 28));
  const text = document.createElement("span");
  text.className = "tentacle-login-method-label";
  text.textContent = label;
  el.append(circle, text);
  wrap.append(el, noteEl);
  return el;
}

function copyTextFallback(text: string, container: HTMLElement): boolean {
  const area = document.createElement("textarea");
  area.className = "tentacle-login-copy-fallback";
  area.value = text;
  area.setAttribute("readonly", "");
  try {
    container.appendChild(area);
    area.select();
    area.setSelectionRange(0, text.length);
    return document.execCommand("copy");
  } catch {
    return false;
  } finally {
    area.remove();
  }
}

function qrSvg(uri: string, label: string): SVGSVGElement {
  const qr = qrcode(0, "M");
  qr.addData(uri);
  qr.make();
  const count = qr.getModuleCount();
  const path = Array.from({ length: count }, (_, row) =>
    Array.from({ length: count }, (_, col) =>
      qr.isDark(row, col) ? `M${col} ${row}h1v1h-1z` : "",
    ).join(""),
  ).join("");
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", `-4 -4 ${count + 8} ${count + 8}`);
  svg.setAttribute("width", "220");
  svg.setAttribute("height", "220");
  svg.setAttribute("role", "img");
  svg.setAttribute("aria-label", label);
  const rect = document.createElementNS("http://www.w3.org/2000/svg", "rect");
  rect.setAttribute("x", "-4");
  rect.setAttribute("y", "-4");
  rect.setAttribute("width", String(count + 8));
  rect.setAttribute("height", String(count + 8));
  rect.setAttribute("fill", "#fff");
  const shape = document.createElementNS("http://www.w3.org/2000/svg", "path");
  shape.setAttribute("d", path);
  shape.setAttribute("fill", "#000");
  svg.append(rect, shape);
  return svg;
}

function errorText(strings: Strings, error: unknown, invalid: string): string {
  const kind = loginErrorKind(error);
  return kind === "unavailable"
    ? strings.unavailable
    : kind === "rejected"
      ? strings.rejected
      : kind === "invalid"
        ? invalid
        : kind === "timeout"
          ? strings.timeout
          : strings.failed;
}

export function closeLoginDialog(): void {
  state.close?.();
}

export function openLoginDialog(deps: LoginDialogDeps): void {
  if (state.dialog?.isConnected) return;
  state.close?.();
  ensureStyle();

  const strings: Strings = STRINGS[locale()];
  const dialog = document.createElement("ui-dialog") as UiDialogElement;
  dialog.className = "tentacle-login-dialog";
  // allow-comment
  // Keep the dialog out of the top layer: the Nosskey iframe overlay
  // must stay above it while a login is pending, so this is trap-focus
  // rather than a full modal.
  dialog.setAttribute("modal", "trap-focus");
  dialog.lang = locale();
  const backdrop = document.createElement("ui-dialog-backdrop");
  backdrop.className = "tentacle-login-backdrop";
  backdrop.hidden = true;
  // allow-comment
  // The backdrop carries its own click listener so iOS Safari
  // synthesizes a click for a tap on it: the SDK dismisses touch
  // outside presses on click, and a plain backdrop element never
  // produces one there. Do not replace this with cursor:pointer,
  // which would invite a click where a cursor is visible.
  backdrop.addEventListener("click", () => {
    if (dialog.getAttribute("dismissible") !== "false") dialog.api.close();
  });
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
  header.append(title, closePart);

  const intro = document.createElement("div");
  intro.className = "tentacle-login-intro";
  intro.append(header);

  const status = document.createElement("p");
  status.className = "tentacle-login-status";
  status.setAttribute("role", "status");

  const view = {
    pending: false,
    closed: false,
    attempt: 0,
    connect: null as NostrConnectLogin | null,
    extensionWatch: null as number | null,
    pendingPubkey: null as string | null,
    copyCheckTimer: null as number | null,
  };
  const allButtons: HTMLButtonElement[] = [];
  const lockButtons: HTMLButtonElement[] = [closeButton];
  const lockInputs: HTMLInputElement[] = [];
  const setPending = (pending: boolean, lock = false) => {
    view.pending = pending;
    if (pending && lock) dialog.setAttribute("dismissible", "false");
    else dialog.removeAttribute("dismissible");
    allButtons.forEach((el) => {
      el.disabled = pending;
    });
    lockButtons.forEach((el) => {
      el.disabled = pending && lock;
    });
    lockInputs.forEach((el) => {
      el.disabled = pending;
    });
    if (pending && lock) card.focus();
  };
  const finalize = () => {
    if (view.closed) return;
    view.closed = true;
    view.attempt += 1;
    view.connect?.cancel();
    view.connect = null;
    cancelInterval(view.extensionWatch);
    view.extensionWatch = null;
    cancelTimeout(view.copyCheckTimer);
    view.copyCheckTimer = null;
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

  const succeed = (attempt: number, pubkey: string) => {
    if (view.closed || attempt !== view.attempt) return;
    showConfirmation(pubkey);
  };
  const showAuthLink = (attempt: number) => (url: string) => {
    if (view.closed || attempt !== view.attempt) return;
    if (!url.startsWith("https://")) return;
    const link = document.createElement("a");
    link.href = url;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    link.textContent = strings.authLink;
    status.replaceChildren(link);
  };

  const screens = {
    choices: document.createElement("div"),
    connect: document.createElement("div"),
    confirm: document.createElement("div"),
  };
  Object.values(screens).forEach((screen) => {
    screen.className = "tentacle-login-screen";
  });
  const show = (name: keyof typeof screens) => {
    Object.entries(screens).forEach(([key, screen]) => {
      screen.hidden = key !== name;
    });
    title.textContent = name === "connect" ? strings.connectTitle : strings.title;
    if (name === "confirm")
      card.setAttribute(
        "aria-describedby",
        "tentacle-login-confirm-guide tentacle-login-confirm-npub tentacle-login-confirm-scope",
      );
    else card.removeAttribute("aria-describedby");
  };
  const backButton = (className: string) => {
    const wrap = document.createElement("ui-button");
    const el = document.createElement("button");
    el.type = "button";
    el.className = `tentacle-login-back ${className}`;
    el.textContent = `‹ ${strings.back}`;
    wrap.appendChild(el);
    lockButtons.push(el);
    el.addEventListener("click", () => {
      view.attempt += 1;
      view.connect?.cancel();
      view.connect = null;
      status.textContent = "";
      show("choices");
    });
    return wrap;
  };

  const extensionButton = methodButton(
    loginExtensionIcon,
    strings.extensionChoice,
    "tentacle-login-extension",
    strings.extension,
    strings.extensionNote,
  );
  const connectButton = methodButton(
    loginConnectIcon,
    strings.connectChoice,
    "tentacle-login-connect",
    strings.connect,
    strings.connectNote,
  );
  const nosskeyButton = methodButton(
    loginNosskeyIcon,
    strings.nosskeyChoice,
    "tentacle-login-nosskey",
    strings.nosskey,
    strings.nosskeyNote,
  );
  allButtons.push(extensionButton, connectButton, nosskeyButton);

  extensionButton.addEventListener("click", () => {
    if (view.pending) return;
    const attempt = (view.attempt += 1);
    setPending(true);
    status.textContent = "";
    void loginWithExtension()
      .then((pubkey) => succeed(attempt, pubkey))
      .catch((error: unknown) => {
        if (view.closed || attempt !== view.attempt) return;
        status.textContent = errorText(strings, error, strings.failed);
        setPending(false);
        extensionButton.focus();
      });
  });

  const qrBox = document.createElement("div");
  qrBox.className = "tentacle-login-qr";
  const copyButton = button(strings.copyUri, "tentacle-login-copy-uri");
  const retryButton = button(strings.retry, "tentacle-login-connect-retry");
  retryButton.parentElement?.setAttribute("hidden", "");
  const bunkerField = document.createElement("ui-field");
  bunkerField.className = "tentacle-login-field";
  const bunkerLabel = document.createElement("ui-field-label");
  bunkerLabel.textContent = strings.bunkerLabel;
  const bunkerInputWrap = document.createElement("ui-input");
  const bunkerInput = document.createElement("input");
  bunkerInput.className = "tentacle-login-bunker-input";
  bunkerInput.placeholder = "bunker://";
  bunkerInput.autocomplete = "off";
  bunkerInput.setAttribute("aria-label", strings.bunkerLabel);
  bunkerInputWrap.appendChild(bunkerInput);
  lockInputs.push(bunkerInput);
  bunkerField.append(bunkerLabel, bunkerInputWrap);
  const bunkerButton = button(strings.bunkerAction, "tentacle-login-bunker-action");
  allButtons.push(copyButton, retryButton, bunkerButton);

  const startConnect = () => {
    const attempt = (view.attempt += 1);
    const started = ((): { connect: NostrConnectLogin; qr: SVGSVGElement } | null => {
      try {
        const connect = startNostrConnect(showAuthLink(attempt));
        try {
          return { connect, qr: qrSvg(connect.uri, strings.qrLabel) };
        } catch {
          connect.cancel();
          return null;
        }
      } catch {
        return null;
      }
    })();
    if (!started) {
      view.connect = null;
      qrBox.replaceChildren();
      qrBox.hidden = true;
      copyButton.parentElement?.setAttribute("hidden", "");
      status.textContent = strings.failed;
      retryButton.parentElement?.removeAttribute("hidden");
      return;
    }
    const { connect, qr } = started;
    view.connect = connect;
    qrBox.replaceChildren(qr);
    qrBox.hidden = false;
    copyButton.parentElement?.removeAttribute("hidden");
    status.textContent = strings.waiting;
    retryButton.parentElement?.setAttribute("hidden", "");
    void connect.promise
      .then((pubkey) => succeed(attempt, pubkey))
      .catch((error: unknown) => {
        if (view.closed || attempt !== view.attempt) return;
        status.textContent = errorText(strings, error, strings.failed);
        view.connect = null;
        qrBox.replaceChildren();
        qrBox.hidden = true;
        copyButton.parentElement?.setAttribute("hidden", "");
        retryButton.parentElement?.removeAttribute("hidden");
      });
  };
  connectButton.addEventListener("click", () => {
    if (view.pending) return;
    status.textContent = "";
    show("connect");
    startConnect();
  });
  retryButton.addEventListener("click", () => {
    if (view.pending) return;
    startConnect();
  });
  copyButton.addEventListener("click", () => {
    const uri = view.connect?.uri;
    if (!uri) return;
    const attempt = view.attempt;
    if (!navigator.clipboard) {
      status.textContent = uri;
      return;
    }
    void navigator.clipboard.writeText(uri).then(
      () => {
        if (!view.closed && attempt === view.attempt) status.textContent = strings.copied;
      },
      () => {
        if (!view.closed && attempt === view.attempt) status.textContent = uri;
      },
    );
  });
  bunkerButton.addEventListener("click", () => {
    if (view.pending) return;
    const attempt = (view.attempt += 1);
    view.connect?.cancel();
    view.connect = null;
    setPending(true);
    status.textContent = strings.waiting;
    void loginWithBunker(bunkerInput.value, showAuthLink(attempt))
      .then((pubkey) => succeed(attempt, pubkey))
      .catch((error: unknown) => {
        if (view.closed || attempt !== view.attempt) return;
        setPending(false);
        startConnect();
        status.textContent = errorText(strings, error, strings.invalidBunker);
        bunkerButton.focus();
      });
  });

  const pubkeyField = document.createElement("ui-field");
  pubkeyField.className = "tentacle-login-field";
  const pubkeyLabel = document.createElement("ui-field-label");
  pubkeyLabel.textContent = strings.pubkeyLabel;
  const pubkeyInputWrap = document.createElement("ui-input");
  const pubkeyInput = document.createElement("input");
  pubkeyInput.className = "tentacle-login-pubkey-input";
  pubkeyInput.placeholder = "npub or name@domain";
  pubkeyInput.autocomplete = "off";
  pubkeyInput.setAttribute("aria-label", strings.pubkeyLabel);
  pubkeyInputWrap.appendChild(pubkeyInput);
  lockInputs.push(pubkeyInput);
  const pubkeyAction = button("→", "tentacle-login-pubkey-action");
  pubkeyAction.setAttribute("aria-label", strings.pubkeyAction);
  const pubkeyGroup = document.createElement("ui-input-group");
  pubkeyGroup.className = "tentacle-login-pubkey-group";
  pubkeyGroup.append(pubkeyInputWrap, pubkeyAction.parentElement as HTMLElement);
  pubkeyField.append(pubkeyLabel, pubkeyGroup);
  allButtons.push(pubkeyAction);
  const submitPubkey = () => {
    if (view.pending) return;
    const value = pubkeyInput.value.trim();
    if (!value.includes("@") && (/^nsec1/i.test(value) || /^ncryptsec1/i.test(value))) {
      status.textContent = strings.secretKey;
      pubkeyInput.setAttribute("aria-invalid", "true");
      pubkeyInput.focus();
      return;
    }
    const attempt = (view.attempt += 1);
    setPending(true);
    pubkeyInput.setAttribute("aria-busy", "true");
    status.textContent = strings.checking;
    void loginWithPubkeyInput(value)
      .then((pubkey) => succeed(attempt, pubkey))
      .catch((error: unknown) => {
        if (view.closed || attempt !== view.attempt) return;
        setPending(false);
        pubkeyInput.removeAttribute("aria-busy");
        status.textContent = errorText(strings, error, strings.invalid);
        pubkeyInput.setAttribute("aria-invalid", "true");
        pubkeyInput.focus();
      });
  };
  pubkeyAction.addEventListener("click", submitPubkey);
  pubkeyInput.addEventListener("input", () => pubkeyInput.removeAttribute("aria-invalid"));
  pubkeyInput.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && !event.isComposing) submitPubkey();
  });
  bunkerInput.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && !event.isComposing) bunkerButton.click();
  });

  nosskeyButton.addEventListener("click", () => {
    if (view.pending) return;
    const attempt = (view.attempt += 1);
    setPending(true, true);
    status.textContent = strings.nosskeyWaiting;
    void deps
      .onNosskey()
      .then((pubkey) => succeed(attempt, pubkey))
      .catch((error: unknown) => {
        if (view.closed || attempt !== view.attempt) return;
        const kind = nosskeyErrorKind(error);
        status.textContent =
          kind === "no-key"
            ? strings.noKey
            : kind === "rejected"
              ? strings.nosskeyRejected
              : kind === "rate-limited"
                ? strings.rateLimited
                : kind === "timeout"
                  ? strings.timeout
                  : strings.nosskeyFailed;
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

  const confirmGuide = document.createElement("p");
  confirmGuide.id = "tentacle-login-confirm-guide";
  confirmGuide.className = "tentacle-login-confirm-guide";
  confirmGuide.textContent = strings.confirmGuide;
  const confirmIdentity = document.createElement("div");
  confirmIdentity.className = "tentacle-login-confirm-identity";
  const confirmKey = document.createElement("span");
  confirmKey.className = "tentacle-login-confirm-key";
  confirmKey.appendChild(iconElement(keyIcon, 14));
  const confirmNpub = document.createElement("span");
  confirmNpub.id = "tentacle-login-confirm-npub";
  confirmNpub.className = "tentacle-login-confirm-npub";
  const confirmCopyWrap = document.createElement("ui-button");
  const confirmCopy = document.createElement("button");
  confirmCopy.type = "button";
  confirmCopy.className = "tentacle-login-confirm-copy";
  confirmCopy.setAttribute("aria-label", strings.copyNpub);
  confirmCopy.appendChild(iconElement(copyIcon, 16));
  confirmCopyWrap.appendChild(confirmCopy);
  confirmIdentity.append(confirmKey, confirmNpub, confirmCopyWrap);
  const setConfirmCopyIcon = (copied: boolean) => {
    confirmCopy.replaceChildren(iconElement(copied ? checkIcon : copyIcon, 16));
    confirmCopy.setAttribute("aria-label", copied ? strings.copied : strings.copyNpub);
  };
  const resetConfirmCopy = () => {
    cancelTimeout(view.copyCheckTimer);
    view.copyCheckTimer = null;
    setConfirmCopyIcon(false);
  };
  const confirmScope = document.createElement("p");
  confirmScope.id = "tentacle-login-confirm-scope";
  confirmScope.className = "tentacle-login-confirm-scope";
  confirmScope.textContent = strings.confirmScope;
  const confirmCancel = button(strings.confirmCancel, "tentacle-login-confirm-cancel");
  const confirmAction = button(strings.pubkeyAction, "tentacle-login-confirm-action");
  allButtons.push(confirmCopy, confirmCancel, confirmAction);
  const confirmActions = document.createElement("div");
  confirmActions.className = "tentacle-login-confirm-actions";
  confirmActions.append(
    confirmCancel.parentElement as HTMLElement,
    confirmAction.parentElement as HTMLElement,
  );
  const confirmHead = document.createElement("div");
  confirmHead.className = "tentacle-login-confirm-head";
  confirmHead.append(confirmGuide, confirmIdentity);
  screens.confirm.append(confirmHead, confirmScope, confirmActions);
  function showConfirmation(pubkey: string): void {
    view.attempt += 1;
    view.pendingPubkey = pubkey;
    setPending(false);
    status.textContent = "";
    qrBox.replaceChildren();
    qrBox.hidden = true;
    bunkerInput.value = "";
    pubkeyInput.value = "";
    pubkeyInput.removeAttribute("aria-busy");
    pubkeyInput.removeAttribute("aria-invalid");
    confirmKey.style.color = pubkeyColor(pubkey);
    confirmNpub.textContent = shortNpub(pubkey);
    resetConfirmCopy();
    show("confirm");
    confirmCancel.focus();
  }
  confirmCopy.addEventListener("click", () => {
    const pubkey = view.pendingPubkey;
    if (!pubkey || view.closed) return;
    const attempt = view.attempt;
    const report = (ok: boolean) => {
      if (view.closed || attempt !== view.attempt) return;
      if (!ok) {
        resetConfirmCopy();
        status.textContent = strings.copyFailed;
        return;
      }
      status.textContent = "";
      cancelTimeout(view.copyCheckTimer);
      setConfirmCopyIcon(true);
      view.copyCheckTimer = scheduleTimeout(() => {
        view.copyCheckTimer = null;
        if (!view.closed && attempt === view.attempt) setConfirmCopyIcon(false);
      }, COPY_CHECK_MS);
    };
    const fallback = (npub: string) => {
      if (view.closed || attempt !== view.attempt) return;
      const ok = copyTextFallback(npub, card);
      confirmCopy.focus();
      report(ok);
    };
    const npub = ((): string | null => {
      try {
        return npubEncode(pubkey);
      } catch {
        return null;
      }
    })();
    if (!npub) {
      report(false);
      return;
    }
    if (typeof navigator.clipboard?.writeText !== "function") {
      fallback(npub);
      return;
    }
    void navigator.clipboard.writeText(npub).then(
      () => report(true),
      () => fallback(npub),
    );
  });
  confirmCancel.addEventListener("click", () => {
    view.pendingPubkey = null;
    close();
  });
  confirmAction.addEventListener("click", () => {
    const pubkey = view.pendingPubkey;
    if (!pubkey || view.closed) return;
    view.pendingPubkey = null;
    close();
    deps.onPubkey(pubkey);
  });

  const separator = document.createElement("ui-separator");
  separator.className = "tentacle-login-separator";
  const methodsHeading = document.createElement("p");
  methodsHeading.className = "tentacle-login-methods-heading";
  methodsHeading.id = "tentacle-login-methods-heading";
  methodsHeading.textContent = strings.toolMethods;
  const methods = document.createElement("div");
  methods.className = "tentacle-login-methods";
  methods.append(
    connectButton.parentElement as HTMLElement,
    ...(deps.showNosskey ? [nosskeyButton.parentElement as HTMLElement] : []),
  );
  // allow-comment
  // Gate on the injected provider, not the platform name: extensions can
  // appear after the dialog opens, so keep watching while it is open and
  // add the choice in place instead of guessing from the environment.
  const syncExtensionChoice = () => {
    if (view.closed || !hasNip07Extension()) return;
    if (extensionButton.parentElement?.parentElement !== methods) {
      extensionButton.disabled = view.pending;
      methods.prepend(extensionButton.parentElement as HTMLElement);
    }
    cancelInterval(view.extensionWatch);
    view.extensionWatch = null;
  };
  syncExtensionChoice();
  if (extensionButton.parentElement?.parentElement !== methods)
    view.extensionWatch = scheduleInterval(syncExtensionChoice, EXTENSION_POLL_MS);
  const methodsGroup = document.createElement("div");
  methodsGroup.className = "tentacle-login-methods-group";
  methodsGroup.setAttribute("role", "group");
  methodsGroup.setAttribute("aria-labelledby", methodsHeading.id);
  methodsGroup.append(separator, methodsHeading, methods);
  screens.choices.append(pubkeyField, methodsGroup);
  const connectGuide = document.createElement("p");
  connectGuide.className = "tentacle-login-note";
  connectGuide.textContent = strings.connectGuide;
  screens.connect.append(
    backButton("tentacle-login-connect-back"),
    connectGuide,
    qrBox,
    copyButton.parentElement as HTMLElement,
    retryButton.parentElement as HTMLElement,
    bunkerField,
    bunkerButton.parentElement as HTMLElement,
  );
  show("choices");
  card.append(intro, screens.choices, screens.connect, screens.confirm, status);
  dialog.append(backdrop, card);
  document.body.appendChild(dialog);
  dialog.open = true;
}
