import { CLEAR_DELAY_MS } from "../constants";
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

  wire() {
    const bar = this.deps.root.querySelector(".bombbar");
    if (!bar) return;
    const { pop, btn, armBtn } = createBombControl();
    this.btn = btn;
    const disarm = () => {
      window.clearTimeout(this.timer);
      this.timer = undefined;
      armBtn.disabled = true;
      armBtn.classList.remove("arming", "armed");
    };
    pop.addEventListener("openchange", (e) => {
      this.open = (e as CustomEvent).detail.value as boolean;
      if (this.open) {
        btn.textContent = "×";
        disarm();
        armBtn.classList.add("arming");
        this.timer = window.setTimeout(() => {
          this.timer = undefined;
          armBtn.disabled = false;
          armBtn.classList.remove("arming");
          armBtn.classList.add("armed");
        }, CLEAR_DELAY_MS);
      } else {
        btn.replaceChildren(bombButtonIcon());
        disarm();
      }
    });
    armBtn.addEventListener("click", () => {
      if (armBtn.disabled) return;
      disarm();
      this.deps.onClear();
      if (this.open) btn.click();
    });
    bar.appendChild(pop);
  }
}
