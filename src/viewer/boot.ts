import { t } from "../core/i18n";

const MIN_MS = 700;
const MAX_MS = 3000;
const MESSAGE_DELAY_MS = 1500;
const ROTATE_MS = 1400;
const SWAP_MS = 240;
const FADE_MS = 350;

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
      }, SWAP_MS);
    }, ROTATE_MS);
  }, MESSAGE_DELAY_MS);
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
    removeTimer = window.setTimeout(() => el.remove(), FADE_MS);
  };
  const maxTimer = window.setTimeout(hide, MAX_MS);
  return {
    finish(ready) {
      void Promise.resolve(ready)
        .catch(() => {})
        .then(() => {
          const wait = Math.max(0, MIN_MS - (performance.now() - started));
          window.setTimeout(hide, wait);
        });
    },
    stop() {
      clearTimers();
      if (removeTimer !== undefined) window.clearTimeout(removeTimer);
    },
  };
}
