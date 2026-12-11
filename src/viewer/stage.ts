import {
  ARC_LIFT_MAX,
  CARD_MARGIN_PX,
  ARC_LIFT_RATIO,
  IMAGE_FRAME_MAX_H_PX,
  IMAGE_FRAME_MAX_W_PX,
  NODE_RING_RX,
  NODE_RING_RY,
  STAGE_CENTER_X,
  STAGE_CENTER_Y,
} from "../constants";
import { type Imeta } from "../core/text";

function arcControl(x1: number, y1: number, x2: number, y2: number): { qx: number; qy: number } {
  const mx = (x1 + x2) / 2;
  const my = (y1 + y2) / 2;
  const dist = Math.hypot(x2 - x1, y2 - y1);
  const lift = Math.min(ARC_LIFT_MAX, dist * ARC_LIFT_RATIO);
  return { qx: mx, qy: my - lift };
}

export function arcPath(x1: number, y1: number, x2: number, y2: number): string {
  const { qx, qy } = arcControl(x1, y1, x2, y2);
  return `M ${x1} ${y1} Q ${qx} ${qy}, ${x2} ${y2}`;
}

export function arcPathFrom(x1: number, y1: number, x2: number, y2: number, t: number): string {
  if (t <= 0) return arcPath(x1, y1, x2, y2);
  const { qx, qy } = arcControl(x1, y1, x2, y2);
  const ax = x1 + (qx - x1) * t;
  const ay = y1 + (qy - y1) * t;
  const bx = qx + (x2 - qx) * t;
  const by = qy + (y2 - qy) * t;
  const px = ax + (bx - ax) * t;
  const py = ay + (by - ay) * t;
  return `M ${px} ${py} Q ${bx} ${by}, ${x2} ${y2}`;
}

export function arcPathTo(x1: number, y1: number, x2: number, y2: number, t: number): string {
  if (t >= 1) return arcPath(x1, y1, x2, y2);
  const { qx, qy } = arcControl(x1, y1, x2, y2);
  const ax = x1 + (qx - x1) * t;
  const ay = y1 + (qy - y1) * t;
  const bx = qx + (x2 - qx) * t;
  const by = qy + (y2 - qy) * t;
  const px = ax + (bx - ax) * t;
  const py = ay + (by - ay) * t;
  return `M ${x1} ${y1} Q ${ax} ${ay}, ${px} ${py}`;
}

export function defaultPos(i: number, n: number): { x: number; y: number } {
  const angle = (i / Math.max(n, 1)) * Math.PI * 2 - Math.PI / 2;
  return {
    x: STAGE_CENTER_X + Math.cos(angle) * NODE_RING_RX,
    y: STAGE_CENTER_Y + Math.sin(angle) * NODE_RING_RY,
  };
}

export function separateFromNodes(
  point: { x: number; y: number },
  others: { x: number; y: number }[],
  minDist: number,
): { x: number; y: number } {
  return Array.from({ length: 4 }).reduce<{ x: number; y: number }>(
    (p) =>
      others.reduce((q, o) => {
        const dx = q.x - o.x;
        const dy = q.y - o.y;
        const dist = Math.hypot(dx, dy);
        if (dist >= minDist) return q;
        if (dist === 0) return { x: o.x + minDist, y: o.y };
        return { x: o.x + (dx / dist) * minDist, y: o.y + (dy / dist) * minDist };
      }, p),
    point,
  );
}

export function relaxNodes(
  points: { x: number; y: number }[],
  minDist: number,
): { x: number; y: number }[] {
  return Array.from({ length: 8 }).reduce(
    (pts) =>
      pts.map((p, i) =>
        pts.reduce((q, o, j) => {
          if (i === j) return q;
          const dx = q.x - o.x;
          const dy = q.y - o.y;
          const dist = Math.hypot(dx, dy);
          if (dist >= minDist) return q;
          if (dist === 0) return { x: q.x + (i < j ? -minDist / 2 : minDist / 2), y: q.y };
          const push = (minDist - dist) / 2;
          return { x: q.x + (dx / dist) * push, y: q.y + (dy / dist) * push };
        }, p),
      ),
    points,
  );
}

export function localCenter(
  rect: { left: number; top: number; width: number; height: number },
  stage: { left: number; top: number },
): { x: number; y: number } {
  return { x: rect.left - stage.left + rect.width / 2, y: rect.top - stage.top + rect.height / 2 };
}

export function clampCardCenter(
  cx: number,
  cy: number,
  stageW: number,
  stageH: number,
  halfW: number,
  halfH: number,
): { cx: number; cy: number } {
  return {
    cx: Math.min(stageW - halfW - CARD_MARGIN_PX, Math.max(halfW + CARD_MARGIN_PX, cx)),
    cy: Math.min(stageH - halfH - CARD_MARGIN_PX, Math.max(halfH + CARD_MARGIN_PX, cy)),
  };
}

export function frameSizeFor(w: number, h: number): { width: number; height: number } {
  const scale = Math.min(IMAGE_FRAME_MAX_W_PX / w, IMAGE_FRAME_MAX_H_PX / h);
  return {
    width: Math.max(1, Math.round(w * scale)),
    height: Math.max(1, Math.round(h * scale)),
  };
}

export function imageBlock(
  url: string,
  resolveImage?: (url: string) => Promise<string>,
  track?: (objectUrl: string) => boolean,
  badge?: string,
  onSettled?: () => void,
  meta?: Imeta,
): HTMLElement {
  const wrap = document.createElement("span");
  wrap.className = "imgwrap";
  const frame = document.createElement("span");
  frame.className = "imgframe";
  if (meta?.width && meta?.height) {
    const size = frameSizeFor(meta.width, meta.height);
    frame.style.width = `${size.width}px`;
    frame.style.height = `${size.height}px`;
  }
  const img = document.createElement("img");
  img.className = "imgthumb";
  img.alt = meta?.alt ?? "";
  img.loading = "lazy";
  img.decoding = "async";
  const settleState = { settled: false };
  const settle = () => {
    if (settleState.settled) return;
    settleState.settled = true;
    onSettled?.();
  };
  img.onload = () => {
    img.classList.add("ready");
    settle();
  };
  frame.append(img);
  if (badge) {
    const b = document.createElement("span");
    b.className = "imgbadge";
    b.textContent = badge;
    frame.append(b);
  }
  const attempts = [url, ...(meta?.fallbacks ?? [])];
  const loadState = { attempt: 0 };
  const tryLoad = (): void => {
    const current = attempts[loadState.attempt] ?? url;
    if (resolveImage) {
      resolveImage(current)
        .then((src) => {
          if (src.startsWith("blob:") && track && !track(src)) {
            URL.revokeObjectURL(src);
            settle();
            return;
          }
          img.src = src;
        })
        .catch(() => fail());
    } else {
      img.src = current;
    }
  };
  const fail = () => {
    loadState.attempt++;
    if (loadState.attempt < attempts.length) tryLoad();
    else settle();
  };
  img.onerror = () => fail();
  tryLoad();
  wrap.append(frame);
  return wrap;
}

export function emojiImage(
  shortcode: string,
  url: string,
  resolveImage?: (url: string) => Promise<string>,
  track?: (objectUrl: string) => boolean,
  onSettled?: () => void,
): HTMLElement {
  const img = document.createElement("img");
  img.className = "emoji";
  img.alt = `:${shortcode}:`;
  img.loading = "lazy";
  img.decoding = "async";
  const settleState = { settled: false };
  const settle = () => {
    if (settleState.settled) return;
    settleState.settled = true;
    onSettled?.();
  };
  img.onload = () => settle();
  img.onerror = () => settle();
  if (resolveImage) {
    resolveImage(url)
      .then((src) => {
        if (src.startsWith("blob:") && track && !track(src)) {
          URL.revokeObjectURL(src);
          settle();
          return;
        }
        img.src = src;
      })
      .catch(() => settle());
  } else {
    img.src = url;
  }
  return img;
}
