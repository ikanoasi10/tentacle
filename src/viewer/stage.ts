import {
  ARC_LIFT_MAX,
  ARC_LIFT_RATIO,
  NODE_RING_RX,
  NODE_RING_RY,
  STAGE_CENTER_X,
  STAGE_CENTER_Y,
} from "../constants";

export function arcPath(x1: number, y1: number, x2: number, y2: number): string {
  const mx = (x1 + x2) / 2;
  const my = (y1 + y2) / 2;
  const dist = Math.hypot(x2 - x1, y2 - y1);
  const lift = Math.min(ARC_LIFT_MAX, dist * ARC_LIFT_RATIO);
  return `M ${x1} ${y1} Q ${mx} ${my - lift}, ${x2} ${y2}`;
}

export function defaultPos(i: number, n: number): { x: number; y: number } {
  const angle = (i / Math.max(n, 1)) * Math.PI * 2 - Math.PI / 2;
  return {
    x: STAGE_CENTER_X + Math.cos(angle) * NODE_RING_RX,
    y: STAGE_CENTER_Y + Math.sin(angle) * NODE_RING_RY,
  };
}

export function imageBlock(
  url: string,
  resolveImage?: (url: string) => Promise<string>,
  track?: (objectUrl: string) => boolean,
): HTMLElement {
  const wrap = document.createElement("span");
  wrap.className = "imgwrap";
  const img = document.createElement("img");
  img.className = "imgthumb";
  img.alt = "";
  img.loading = "lazy";
  img.onerror = () => img.remove();
  if (resolveImage) {
    resolveImage(url)
      .then((src) => {
        if (src.startsWith("blob:") && track && !track(src)) {
          URL.revokeObjectURL(src);
          return;
        }
        img.src = src;
      })
      .catch(() => img.remove());
  } else {
    img.src = url;
  }
  const label = document.createElement("span");
  label.className = "imgurl";
  label.textContent = url;
  wrap.append(img, label);
  return wrap;
}
