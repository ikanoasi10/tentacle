import { t } from "../core/i18n";

const MIN_MS = 700;
const MAX_MS = 3000;
const ROTATE_MS = 1400;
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
  let index = Math.floor(Math.random() * t().eggMessages.length);
  const paint = () => {
    msg.textContent = t().eggMessages[index];
  };
  paint();
  const rotate = window.setInterval(() => {
    let next = Math.floor(Math.random() * t().eggMessages.length);
    if (next === index) next = (next + 1) % t().eggMessages.length;
    index = next;
    paint();
  }, ROTATE_MS);
  let done = false;
  let removeTimer: number | undefined;
  const hide = () => {
    if (done) return;
    done = true;
    window.clearInterval(rotate);
    window.clearTimeout(maxTimer);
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
      window.clearInterval(rotate);
      window.clearTimeout(maxTimer);
      if (removeTimer !== undefined) window.clearTimeout(removeTimer);
    },
  };
}
