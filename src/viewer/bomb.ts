import { CLEAR_HOLD_MS } from "../constants";
import { bombButtonIcon, createBombControl } from "./bomb.view";

interface BombDeps {
  root: ShadowRoot;
  onClear: () => void;
}

export class BombControl {
  private btn: HTMLButtonElement | null = null;
  private open = false;
  private timer: number | undefined;

  constructor(private deps: BombDeps) {}

  private cancel(holdBtn: HTMLButtonElement) {
    window.clearTimeout(this.timer);
    this.timer = undefined;
    holdBtn.classList.remove("holding");
  }

  wire() {
    const bar = this.deps.root.querySelector(".bombbar");
    if (!bar) return;
    const { pop, btn, holdBtn } = createBombControl();
    this.btn = btn;
    pop.addEventListener("openchange", (e) => {
      this.open = (e as CustomEvent).detail.value as boolean;
      if (this.open) btn.textContent = "×";
      else {
        btn.replaceChildren(bombButtonIcon());
        this.cancel(holdBtn);
      }
    });
    holdBtn.addEventListener("contextmenu", (e) => e.preventDefault());
    holdBtn.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      if (this.timer !== undefined) return;
      holdBtn.classList.add("holding");
      this.timer = window.setTimeout(() => {
        this.timer = undefined;
        holdBtn.classList.remove("holding");
        this.deps.onClear();
        if (this.open) btn.click();
      }, CLEAR_HOLD_MS);
    });
    for (const ev of ["pointerup", "pointerleave", "pointercancel"] as const) {
      holdBtn.addEventListener(ev, () => this.cancel(holdBtn));
    }
    bar.appendChild(pop);
  }
}
