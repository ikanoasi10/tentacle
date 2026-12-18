import { PIXEL_SHIFT_MS } from "../constants";
import { cancelInterval, scheduleInterval } from "../core/schedule";
import { pixelShiftOffset } from "./stage";

export class PixelShiftControl {
  private timer: number | null = null;
  private step = 0;

  constructor(private stage: () => HTMLElement | HTMLElement[] | null) {}

  start() {
    this.stop();
    const apply = () => {
      if (document.hidden) return;
      this.step = Math.floor(Date.now() / PIXEL_SHIFT_MS);
      const offset = pixelShiftOffset(this.step);
      const els = this.stage();
      (Array.isArray(els) ? els : els ? [els] : []).forEach((el) => {
        el.style.transform = `translate(${offset.x}px, ${offset.y}px)`;
      });
    };
    apply();
    this.timer = scheduleInterval(apply, PIXEL_SHIFT_MS);
  }

  stop() {
    cancelInterval(this.timer ?? undefined);
    this.timer = null;
  }
}
