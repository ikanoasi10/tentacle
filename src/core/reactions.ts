import {
  REACTION_BUFFER_CAP,
  REACTION_CARD_CAP,
  REACTION_DUR_MIN_MS,
  REACTION_DUR_RANGE_MS,
  REACTION_EDGE_OFFSET_RATIO,
  REACTION_EXTEND_MS,
  REACTION_MAX_LIFE_MS,
  REACTION_MID_OFFSET,
  REACTION_MID_OPACITY_RATIO,
  REACTION_PEAK_OFFSET,
  REACTION_PEAK_OPACITY,
  REACTION_RISE_RATIO,
  REACTION_ROT_RANGE_DEG,
  REACTION_SCALE_END,
  REACTION_SCALE_MID,
  REACTION_SCALE_START,
  REACTION_SIZE_MIN_PX,
  REACTION_SIZE_RANGE_PX,
  REACTION_SPIN_RANGE_DEG,
  REACTION_TRAVEL_MIN_PX,
  REACTION_TRAVEL_RANGE_PX,
} from "../constants";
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

export interface ReactionFlight {
  size: number;
  dur: number;
  frames: Keyframe[];
}

export function reactionFlight(
  card: { left: number; top: number; width: number; height: number },
  stage: { left: number; top: number },
  rand: readonly [number, number, number, number, number, number],
): ReactionFlight {
  const [rSize, rAng, rDist, rDur, rRot, rSpin] = rand;
  const size = REACTION_SIZE_MIN_PX + rSize * REACTION_SIZE_RANGE_PX;
  const ang = rAng * Math.PI * 2;
  const cx = card.left - stage.left + card.width / 2;
  const cy = card.top - stage.top + card.height / 2;
  const sx =
    cx + (Math.cos(ang) * card.width) / 2 + Math.cos(ang) * size * REACTION_EDGE_OFFSET_RATIO;
  const sy =
    cy + (Math.sin(ang) * card.height) / 2 + Math.sin(ang) * size * REACTION_EDGE_OFFSET_RATIO;
  const dist = REACTION_TRAVEL_MIN_PX + rDist * REACTION_TRAVEL_RANGE_PX;
  const ex = sx + Math.cos(ang) * dist;
  const ey = sy + Math.sin(ang) * dist - dist * REACTION_RISE_RATIO;
  const dur = REACTION_DUR_MIN_MS + rDur * REACTION_DUR_RANGE_MS;
  const rot = (rRot - 0.5) * REACTION_ROT_RANGE_DEG;
  const spin = (rSpin - 0.5) * REACTION_SPIN_RANGE_DEG;
  const at = (t: number, scale: number) =>
    `translate(${sx + (ex - sx) * t}px, ${sy + (ey - sy) * t}px) translate(-50%,-50%) rotate(${rot + spin * t}deg) scale(${scale})`;
  const frames: Keyframe[] = [
    { transform: at(0, REACTION_SCALE_START), opacity: 0 },
    {
      transform: at(REACTION_PEAK_OFFSET, 1),
      opacity: REACTION_PEAK_OPACITY,
      offset: REACTION_PEAK_OFFSET,
    },
    {
      transform: at(REACTION_MID_OFFSET, REACTION_SCALE_MID),
      opacity: REACTION_PEAK_OPACITY * REACTION_MID_OPACITY_RATIO,
      offset: REACTION_MID_OFFSET,
    },
    { transform: at(1, REACTION_SCALE_END), opacity: 0 },
  ];
  return { size, dur, frames };
}

export function holdReaction(
  buffer: ReadonlyMap<string, NostrEvent[]>,
  id: string,
  ev: NostrEvent,
): Map<string, NostrEvent[]> {
  const held = buffer.get(id) ?? [];
  if (held.length >= REACTION_CARD_CAP || held.some((h) => h.id === ev.id)) {
    return new Map(buffer);
  }
  const next = new Map(buffer);
  next.delete(id);
  next.set(id, [...held, ev]);
  if (next.size > REACTION_BUFFER_CAP) {
    const oldest = next.keys().next().value;
    if (oldest !== undefined) next.delete(oldest);
  }
  return next;
}

export function extendDeadline(deadline: number, shownAt: number, now: number): number {
  return Math.min(Math.max(deadline, now + REACTION_EXTEND_MS), shownAt + REACTION_MAX_LIFE_MS);
}
