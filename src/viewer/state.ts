import type { LiveFeedMode } from "../core/pool";

export interface RelayEntry {
  url: string;
  on: boolean;
}

export interface CustomTheme {
  bg: string;
  surface: string;
  accent: string;
}

export interface ViewerState {
  relays: RelayEntry[];
  positions: Record<string, { x: number; y: number }>;
  pubkey?: string;
  feed?: "follow" | "buzz";
  followees?: string[];
  theme?: string;
  customTheme?: CustomTheme;
  dataSaver?: boolean;
}

export type FeedMode = LiveFeedMode;

export function isFollowFeed(state: ViewerState): boolean {
  return state.feed === "follow";
}

export function feedMode(state: ViewerState, buzzEnabled: boolean): FeedMode {
  if (isFollowFeed(state) && state.pubkey) return "follow";
  if (state.feed === "buzz" && buzzEnabled) return "buzz";
  return "public";
}

export const onRelays = (s: ViewerState): string[] =>
  s.relays.filter((r) => r.on).map((r) => r.url);
