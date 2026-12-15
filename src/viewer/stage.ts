import {
  ARC_LIFT_MAX,
  CARD_MARGIN_PX,
  ARC_LIFT_RATIO,
  IMAGE_FRAME_MAX_H_PX,
  IMAGE_FRAME_MAX_W_PX,
  NODE_RING_RX,
  NODE_RING_RY,
  PIXEL_SHIFT_PX,
  SHOW_RETRY_MAX,
  STAGE_CENTER_X,
  STAGE_CENTER_Y,
} from "../constants";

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

export function relaxNodes(
  points: { x: number; y: number }[],
  minDist: number,
): { x: number; y: number }[] {
  const crowded = points.some((p, i) =>
    points.some((o, j) => i < j && Math.hypot(p.x - o.x, p.y - o.y) < minDist),
  );
  if (!crowded) return points;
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

export function pixelShiftOffset(step: number): { x: number; y: number } {
  const angle = (step % 8) * (Math.PI / 4);
  return {
    x: Math.round(Math.cos(angle) * PIXEL_SHIFT_PX) + 0,
    y: Math.round(Math.sin(angle) * PIXEL_SHIFT_PX) + 0,
  };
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

export type ShowAttempt = "show" | "retry" | "give-up";

export function showAttempt(width: number, height: number, retry: number): ShowAttempt {
  if (width > 0 && height > 0) return "show";
  return retry < SHOW_RETRY_MAX ? "retry" : "give-up";
}
