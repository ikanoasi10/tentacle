import { type Imeta } from "../core/text";
import { frameSizeFor } from "./stage";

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
    frame.style.aspectRatio = `${size.width} / ${size.height}`;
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
