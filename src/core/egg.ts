import { locale, type Locale } from "./i18n";

const MESSAGES: Record<Locale, string[]> = {
  ja: [
    "網状スプラインを処理しています…",
    "触手をほどいています…",
    "いかを説得しています…",
    "海流を計算しています…",
    "潮が満ちるのを待っています…",
    "足どりを追う準備をしています…",
  ],
  en: [
    "Reticulating splines…",
    "Untangling tentacles…",
    "Persuading the squid…",
    "Calculating ocean currents…",
    "Waiting for the tide to come in…",
    "Preparing to track the footprints…",
  ],
};

export function eggMessages(): string[] {
  return MESSAGES[locale()];
}
