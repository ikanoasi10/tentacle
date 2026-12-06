import {
  BOOT_FADE_MS,
  BOOT_MAX_MS,
  BOOT_MESSAGE_DELAY_MS,
  BOOT_MIN_MS,
  BOOT_ROTATE_MS,
  BOOT_SWAP_MS,
} from "../constants";
import { t } from "../core/i18n";

export interface BootScreen {
  finish(ready: Promise<unknown>): void;
  stop(): void;
}

const NOOP: BootScreen = { finish() {}, stop() {} };

export function startBootScreen(root: ShadowRoot): BootScreen {
  const el = root.querySelector(".boot");
  const msg = root.querySelector(".bootmsg");
  if (!el || !msg) return NOOP;
  const started = performance.now();
  let index = Math.floor(Math.random() * t().loadingMessages.length);
  const paint = () => {
    msg.textContent = t().loadingMessages[index];
    msg.classList.add("on");
  };
  let rotate: number | undefined;
  let swapTimer: number | undefined;
  const messageTimer = window.setTimeout(() => {
    paint();
    rotate = window.setInterval(() => {
      msg.classList.remove("on");
      swapTimer = window.setTimeout(() => {
        let next = Math.floor(Math.random() * t().loadingMessages.length);
        if (next === index) next = (next + 1) % t().loadingMessages.length;
        index = next;
        paint();
      }, BOOT_SWAP_MS);
    }, BOOT_ROTATE_MS);
  }, BOOT_MESSAGE_DELAY_MS);
  let done = false;
  let removeTimer: number | undefined;
  const clearTimers = () => {
    window.clearTimeout(messageTimer);
    if (rotate !== undefined) window.clearInterval(rotate);
    if (swapTimer !== undefined) window.clearTimeout(swapTimer);
    window.clearTimeout(maxTimer);
  };
  const hide = () => {
    if (done) return;
    done = true;
    clearTimers();
    el.classList.add("done");
    removeTimer = window.setTimeout(() => el.remove(), BOOT_FADE_MS);
  };
  const maxTimer = window.setTimeout(hide, BOOT_MAX_MS);
  return {
    finish(ready) {
      void Promise.resolve(ready)
        .catch(() => {})
        .then(() => {
          const wait = Math.max(0, BOOT_MIN_MS - (performance.now() - started));
          window.setTimeout(hide, wait);
        });
    },
    stop() {
      clearTimers();
      if (removeTimer !== undefined) window.clearTimeout(removeTimer);
    },
  };
}
