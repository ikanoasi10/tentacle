import { EGG_FADE_MS, EGG_MESSAGE_MS } from "../../constants";
import { t } from "../../core/i18n";
import {
  cancelInterval,
  cancelTimeout,
  scheduleInterval,
  scheduleTimeout,
} from "../../core/schedule";

interface EggDeps {
  hint: () => HTMLElement | null;
  updateEmpty: () => void;
}

export class EggControl {
  on = false;
  private timer: number | null = null;
  private swapTimer: number | null = null;
  private index = -1;

  constructor(private deps: EggDeps) {}

  start() {
    if (!this.on || this.timer !== null) return;
    this.rotate(true);
    this.timer = scheduleInterval(() => this.rotate(), EGG_MESSAGE_MS);
  }

  stop() {
    this.stopTimers();
  }

  private stopTimers() {
    cancelInterval(this.timer ?? undefined);
    this.timer = null;
    cancelTimeout(this.swapTimer ?? undefined);
    this.swapTimer = null;
  }

  toggle() {
    this.on = !this.on;
    this.stopTimers();
    if (this.on) this.start();
    else this.deps.hint()?.classList.remove("fading");
    this.deps.updateEmpty();
  }

  private rotate(immediate = false) {
    const hint = this.deps.hint();
    if (!hint) return;
    const msgs = t().loadingMessages;
    const roll = (): number => Math.floor(Math.random() * msgs.length);
    const pick = (): number => {
      const n = roll();
      return msgs.length > 1 && n === this.index ? pick() : n;
    };
    const next = pick();
    this.index = next;
    if (immediate) {
      hint.textContent = msgs[next];
      return;
    }
    hint.classList.add("fading");
    this.swapTimer = scheduleTimeout(() => {
      this.swapTimer = null;
      hint.textContent = msgs[next];
      hint.classList.remove("fading");
    }, EGG_FADE_MS);
  }
}
