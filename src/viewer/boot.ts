import {
  BOOT_FADE_MS,
  BOOT_MAX_MS,
  BOOT_MESSAGE_DELAY_MS,
  BOOT_MIN_MS,
  BOOT_ROTATE_MS,
  BOOT_SWAP_MS,
} from "../constants";
import { t } from "../core/i18n";
import { cancelInterval, cancelTimeout, scheduleInterval, scheduleTimeout } from "../core/schedule";

export interface BootScreen {
  finish(ready: Promise<unknown>): void;
  stop(): void;
}

const NOOP: BootScreen = { finish() {}, stop() {} };

export function startBootScreen(root: ShadowRoot, onHide: () => void = () => {}): BootScreen {
  const el = root.querySelector(".boot");
  const msg = root.querySelector(".bootmsg");
  if (!el || !msg) return NOOP;
  const started = performance.now();
  const state: {
    index: number;
    rotate: number | undefined;
    swapTimer: number | undefined;
    done: boolean;
    removeTimer: number | undefined;
    finishTimer: number | undefined;
  } = {
    index: Math.floor(Math.random() * t().loadingMessages.length),
    rotate: undefined,
    swapTimer: undefined,
    done: false,
    removeTimer: undefined,
    finishTimer: undefined,
  };
  const paint = () => {
    msg.textContent = t().loadingMessages[state.index];
    msg.classList.add("on");
  };
  const messageTimer = scheduleTimeout(() => {
    paint();
    state.rotate = scheduleInterval(() => {
      msg.classList.remove("on");
      state.swapTimer = scheduleTimeout(() => {
        const rolled = Math.floor(Math.random() * t().loadingMessages.length);
        state.index = rolled === state.index ? (rolled + 1) % t().loadingMessages.length : rolled;
        paint();
      }, BOOT_SWAP_MS);
    }, BOOT_ROTATE_MS);
  }, BOOT_MESSAGE_DELAY_MS);
  const clearTimers = () => {
    cancelTimeout(messageTimer);
    cancelInterval(state.rotate);
    cancelTimeout(state.swapTimer);
    cancelTimeout(maxTimer);
  };
  const hide = () => {
    if (state.done) return;
    state.done = true;
    clearTimers();
    onHide();
    el.classList.add("done");
    state.removeTimer = scheduleTimeout(() => el.remove(), BOOT_FADE_MS);
  };
  const maxTimer = scheduleTimeout(hide, BOOT_MAX_MS);
  const finished = { done: false };
  const stopped = { done: false };
  return {
    finish(ready) {
      if (finished.done) return;
      finished.done = true;
      void Promise.resolve(ready)
        .catch(() => {})
        .then(() => {
          if (stopped.done) return;
          const wait = Math.max(0, BOOT_MIN_MS - (performance.now() - started));
          state.finishTimer = scheduleTimeout(hide, wait);
        });
    },
    stop() {
      stopped.done = true;
      clearTimers();
      cancelTimeout(state.finishTimer);
      cancelTimeout(state.removeTimer);
    },
  };
}
