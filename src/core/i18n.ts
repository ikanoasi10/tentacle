import { pageLocale, toLocale } from "@ui-sdk/core";

export type Locale = "ja" | "en";

export interface Strings {
  relaySettings: string;
  relayList: string;
  emptyHint: string;
  loginButton: string;
  loginNote: string;
  dataSaver: string;
  dataSaverNote: string;
  addRelay: string;
  removeRelay: string;
  feed: string;
  feedPublic: string;
  feedFollow: string;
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
  splattedByAuthor: string;
  quote: string;
  imported: string;
  noNewRelays: string;
  noRelayList: string;
  pubkeyFetching: string;
  pubkeySearching: string;
  loadingMessages: string[];
}

const ja: Strings = {
  relaySettings: "リレー設定",
  relayList: "リレー一覧",
  emptyHint: "右上のリレー設定からリレーを追加してください",
  loginButton: "らくらく追加",
  loginNote: "ログインしたユーザーの読み込みリレーを追加します。",
  dataSaver: "データセーバー",
  dataSaverNote: "有効にすると、画像表示を省略します",
  addRelay: "リレーを追加",
  removeRelay: "リレーを削除",
  feed: "フィード",
  feedPublic: "パブリック",
  feedFollow: "フォロー",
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
  splattedByAuthor: "本人が墨塗りしました",
  quote: "引用あり",
  imported: "リレーリストから追加しました",
  noNewRelays: "新しいリレーは見つかりませんでした",
  noRelayList: "リレーリストが見つかりませんでした。右上のリレー設定から追加してください",
  pubkeyFetching: "公開鍵を設定しました。リレーリストを取得しています…",
  pubkeySearching: "公開鍵を設定しました。検索リレーからリレーリストを探しています…",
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
  loginNote: "Adds the read relays of the logged-in user.",
  dataSaver: "Data saver",
  dataSaverNote: "When on, image display is omitted",
  addRelay: "Add relay",
  removeRelay: "Remove relay",
  feed: "Feed",
  feedPublic: "Public",
  feedFollow: "Following",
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
  splattedByAuthor: "Splatted by the author",
  quote: "has a quote",
  imported: "Added from your relay list",
  noNewRelays: "No new relays were found",
  noRelayList: "No relay list found. Add relays from the relay settings at the top right",
  pubkeyFetching: "Public key set. Fetching your relay list…",
  pubkeySearching: "Public key set. Searching lookup relays for your relay list…",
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

export function localeForTag(tag: string | null | undefined): Locale {
  const primary = toLocale(tag)?.split("-")[0].toLowerCase();
  if (!primary) return "ja";
  return primary === "ja" ? "ja" : "en";
}

export function resolveLocale(el?: Element): Locale {
  return localeForTag(pageLocale(el));
}
