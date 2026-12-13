import { PIXEL_SHIFT_MS } from "../constants";
import { pixelShiftOffset } from "./stage";

export class PixelShiftControl {
  private timer: number | null = null;
  private step = 0;

  constructor(private stage: () => HTMLElement | null) {}

  start() {
    this.stop();
    this.timer = window.setInterval(() => {
      if (document.hidden) return;
      this.step += 1;
      const offset = pixelShiftOffset(this.step);
      const el = this.stage();
      if (el) el.style.transform = `translate(${offset.x}px, ${offset.y}px)`;
    }, PIXEL_SHIFT_MS);
  }

  stop() {
    if (this.timer !== null) window.clearInterval(this.timer);
    this.timer = null;
  }
}
