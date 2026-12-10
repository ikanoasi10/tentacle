import { isHttpUrl } from "./text";
import { type NostrEvent } from "../types";

export type ReactionGlyph = { type: "glyph"; glyph: string } | { type: "image"; url: string };

export function reactionTargetId(ev: NostrEvent): string | null {
  const targets = ev.tags.filter((t) => t[0] === "e" && t[1]);
  return targets.length ? targets[targets.length - 1][1] : null;
}

const SHORTCODE = /^:([a-zA-Z0-9_-]+):$/;
const PICTOGRAPH = /\p{Extended_Pictographic}/u;

export function parseReaction(ev: NostrEvent): ReactionGlyph | null {
  const content = ev.content.trim();
  if (content === "" || content === "+") return { type: "glyph", glyph: "⭐" };
  if (content === "-") return { type: "glyph", glyph: "👎" };
  const shortcode = SHORTCODE.exec(content)?.[1];
  if (shortcode) {
    const url = ev.tags.find((t) => t[0] === "emoji" && t[1] === shortcode)?.[2];
    return isHttpUrl(url) ? { type: "image", url } : null;
  }
  if (/\s/.test(content) || [...content].length > 8 || !PICTOGRAPH.test(content)) return null;
  return { type: "glyph", glyph: content };
}
