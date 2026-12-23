import { pageLocale, toLocale } from "@ui-sdk/core";

export type Locale = "ja" | "en";

export interface Strings {
  relaySettings: string;
  relayList: string;
  emptyHint: string;
  loginButton: string;
  loginNote: string;
  loginLabel: string;
  loginVerb: string;
  loginGuide: string;
  switchKey: string;
  logoutLabel: string;
  loggedIn: string;
  followGuide: string;
  easyAddAction: string;
  dataSaver: string;
  dataSaverNote: string;
  addRelay: string;
  removeRelay: string;
  feed: string;
  feedPublic: string;
  feedFollow: string;
  feedBuzz: string;
  theme: string;
  themeLight: string;
  themeDark: string;
  themeDefault: string;
  themeCustom: string;
  colorAccent: string;
  colorSurface: string;
  colorBg: string;
  bomb: string;
  bombButton: string;
  about: string;
  closePanel: string;
  splattedByAuthor: string;
  quote: string;
  pubkeyFetching: string;
  loadingMessages: string[];
}

const ja: Strings = {
  relaySettings: "リレー設定",
  relayList: "リレー一覧",
  emptyHint: "右上のリレー設定からリレーを追加してください",
  loginButton: "らくらく追加",
  loginNote: "ユーザーの読み取りリレーを追加します",
  loginLabel: "ログイン",
  loginVerb: "ログインする",
  loginGuide: "公開鍵を取得します",
  switchKey: "切り替え",
  logoutLabel: "ログアウトする",
  loggedIn: "ログイン済み",
  followGuide: "フォロー中のみ表示するには{login}が必要です",
  easyAddAction: "追加",
  dataSaver: "データセーバー",
  dataSaverNote: "有効にすると、画像とリアクションを省略します",
  addRelay: "リレーを追加",
  removeRelay: "リレーを削除",
  feed: "フィード",
  feedPublic: "パブリック",
  feedFollow: "フォロー",
  feedBuzz: "急上昇",
  theme: "テーマ",
  themeLight: "ライト",
  themeDark: "ダーク",
  themeDefault: "デフォルト",
  themeCustom: "カスタム",
  colorAccent: "アクセント",
  colorSurface: "カード",
  colorBg: "背景",
  bomb: "キャッシュ消去",
  bombButton: "設定とキャッシュを消す",
  about: "Tentacle について",
  closePanel: "{label}を閉じる",
  splattedByAuthor: "本人が墨塗りしました",
  quote: "引用あり",
  pubkeyFetching: "取得中です…",
  loadingMessages: [
    "網状スプラインを処理しています…",
    "触手をほどいています…",
    "いかを説得しています…",
    "海流を計算しています…",
    "潮が満ちるのを待っています…",
    "足どりを追う準備をしています…",
  ],
};

const en: Strings = {
  relaySettings: "Relay settings",
  relayList: "Relay list",
  emptyHint: "Add relays from the relay settings at the top right",
  loginButton: "Easy add",
  loginNote: "Adds the user's read relays",
  loginLabel: "Login",
  loginVerb: "Log in",
  loginGuide: "Gets your public key",
  switchKey: "Switch",
  logoutLabel: "Log out",
  loggedIn: "Logged in",
  followGuide: "The follow feed needs a {login}",
  easyAddAction: "Add",
  dataSaver: "Data saver",
  dataSaverNote: "When on, images and reactions are omitted",
  addRelay: "Add relay",
  removeRelay: "Remove relay",
  feed: "Feed",
  feedPublic: "Public",
  feedFollow: "Following",
  feedBuzz: "Buzz",
  theme: "Theme",
  themeLight: "Light",
  themeDark: "Dark",
  themeDefault: "System",
  themeCustom: "Custom",
  colorAccent: "Accent",
  colorSurface: "Card",
  colorBg: "Background",
  bomb: "Clear cache",
  bombButton: "Delete settings and cache",
  about: "About Tentacle",
  closePanel: "Close {label}",
  splattedByAuthor: "Splatted by the author",
  quote: "has a quote",
  pubkeyFetching: "Loading…",
  loadingMessages: [
    "Reticulating splines…",
    "Untangling tentacles…",
    "Persuading the squid…",
    "Calculating ocean currents…",
    "Waiting for the tide to come in…",
    "Preparing to track the footprints…",
  ],
};

const TABLE: Record<Locale, Strings> = { ja, en };

const state: { current: Locale } = { current: "ja" };

export function setLocale(next: Locale) {
  state.current = next;
}

export function locale(): Locale {
  return state.current;
}

export function t(): Strings {
  return TABLE[state.current];
}

export function closePanelLabel(label: string): string {
  return t().closePanel.replace("{label}", label);
}

export function localeForTag(tag: string | null | undefined): Locale {
  const primary = toLocale(tag)?.split("-")[0].toLowerCase();
  if (!primary) return "ja";
  return primary === "ja" ? "ja" : "en";
}

export function resolveLocale(el?: Element): Locale {
  return localeForTag(pageLocale(el));
}
