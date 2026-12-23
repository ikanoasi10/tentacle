import { CLEAR_DELAY_MS } from "../../constants";
import { t } from "../../core/i18n";
import { cancelTimeout, scheduleTimeout } from "../../core/schedule";
import { syncToolButtonLabel } from "../../ui/tooltip.view";
import type { PopoverPlacement } from "../popover.view";
import { bombButtonIcon, createBombControl } from "./bomb.view";

interface BombDeps {
  root: ShadowRoot;
  onClear: () => void;
  placement?: PopoverPlacement;
}

export class BombControl {
  private open = false;
  private timer: number | undefined;

  constructor(private deps: BombDeps) {}

  stop() {
    cancelTimeout(this.timer);
    this.timer = undefined;
  }

  wire() {
    const bar = this.deps.root.querySelector(".bombbar");
    if (!bar) return;
    const { pop, btn, armBtn, armWrap } = createBombControl(this.deps.placement);
    const disarm = () => {
      cancelTimeout(this.timer);
      this.timer = undefined;
      armBtn.disabled = true;
      armBtn.classList.remove("armed");
    };
    pop.addEventListener("openchange", (e) => {
      this.open = (e as CustomEvent).detail.value as boolean;
      if (this.open) {
        btn.textContent = "×";
        disarm();
        this.timer = scheduleTimeout(() => {
          this.timer = undefined;
          armBtn.disabled = false;
          armBtn.classList.add("armed");
        }, CLEAR_DELAY_MS);
      } else {
        btn.replaceChildren(bombButtonIcon());
        disarm();
      }
      syncToolButtonLabel(btn, t().bomb, this.open);
    });
    armWrap.addEventListener("action", () => {
      if (armBtn.disabled) throw new Error("tentacle-viewer: clear is not armed yet");
      disarm();
      this.deps.onClear();
      if (this.open) btn.click();
    });
    bar.appendChild(pop);
  }
}
