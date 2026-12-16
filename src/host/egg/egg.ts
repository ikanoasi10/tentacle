import { EGG_FADE_MS, EGG_MESSAGE_MS } from "../../constants";
import { t } from "../../core/i18n";

interface EggDeps {
  initialOn?: boolean;
  hint: () => HTMLElement | null;
  emptyHint: () => boolean;
  updateEmpty: () => void;
}

export class EggControl {
  on = false;
  private timer: number | null = null;
  private swapTimer: number | null = null;
  private index = -1;

  constructor(private deps: EggDeps) {
    if (deps.initialOn) {
      this.on = true;
      this.rotate(true);
      this.timer = window.setInterval(() => this.rotate(), EGG_MESSAGE_MS);
    }
  }

  stop() {
    this.on = false;
    this.stopTimers();
  }

  private stopTimers() {
    window.clearInterval(this.timer ?? undefined);
    this.timer = null;
    window.clearTimeout(this.swapTimer ?? undefined);
    this.swapTimer = null;
  }

  toggle() {
    this.on = !this.on;
    this.stopTimers();
    if (this.on) {
      this.rotate(true);
      this.timer = window.setInterval(() => this.rotate(), EGG_MESSAGE_MS);
    } else {
      const hint = this.deps.hint();
      if (hint) {
        hint.classList.remove("fading");
        hint.textContent = this.deps.emptyHint() ? t().emptyHint : "";
      }
    }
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
    this.swapTimer = window.setTimeout(() => {
      this.swapTimer = null;
      hint.textContent = msgs[next];
      hint.classList.remove("fading");
    }, EGG_FADE_MS);
  }
}
