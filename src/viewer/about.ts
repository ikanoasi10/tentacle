import {
  EDGE_DRAW_MS,
  EDGE_SETTLE_MS,
  EXIT_EDGES_MS,
  EXIT_FADE_MS,
  EXIT_SHRINK_MS,
} from "../constants";
import { aboutIcon, createAboutCard } from "./about.view";
import { arcPath } from "./stage";

export class AboutControl {
  private card: HTMLElement | null = null;
  private line: SVGPathElement | null = null;
  private btn: HTMLElement | null = null;
  private closing = false;
  private onResize = () => this.drawLine();
  private onOutside = (e: PointerEvent) => {
    const t = e.target as Node | null;
    if (t && (this.card?.contains(t) || this.btn?.contains(t))) return;
    this.close();
  };

  constructor(private root: ShadowRoot) {}

  wire() {
    const bar = this.root.querySelector(".aboutbar");
    if (!bar) return;
    const btn = document.createElement("button");
    btn.className = "toolbtn aboutbtn";
    btn.title = "About";
    btn.innerHTML = aboutIcon;
    btn.addEventListener("click", () => this.toggle());
    bar.appendChild(btn);
    this.btn = btn;
  }

  private toggle() {
    if (this.card) this.close();
    else this.open();
  }

  private open() {
    const layer = this.root.querySelector(".aboutlayer");
    if (!layer) return;
    const card = createAboutCard();
    layer.appendChild(card);
    this.card = card;
    this.root.addEventListener("pointerdown", this.onOutside);
    this.showLine();
    requestAnimationFrame(() => card.classList.add("in", "reveal"));
  }

  private showLine() {
    const svg = this.root.querySelector("svg.edges");
    if (!svg) return;
    const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
    path.classList.add("aboutlink");
    svg.appendChild(path);
    this.line = path;
    this.drawLine();
    window.addEventListener("resize", this.onResize);
    if (!path.getAttribute("d")) return;
    path.setAttribute("pathLength", "1");
    path.style.strokeDasharray = "1";
    path.style.strokeDashoffset = "1";
    void path.getBBox();
    path.style.transition = `stroke-dashoffset ${EDGE_DRAW_MS}ms ease-out`;
    path.style.strokeDashoffset = "0";
    window.setTimeout(() => {
      path.style.strokeDasharray = "";
      path.style.strokeDashoffset = "";
      path.style.transition = "";
      path.removeAttribute("pathLength");
    }, EDGE_DRAW_MS + EDGE_SETTLE_MS);
  }

  private drawLine() {
    const stage = this.root.querySelector(".stage");
    if (!this.line || !this.card || !this.btn || !stage) return;
    const sr = stage.getBoundingClientRect();
    const cr = this.card.getBoundingClientRect();
    const br = this.btn.getBoundingClientRect();
    if (cr.width === 0 || br.width === 0) return;
    const cx = cr.left - sr.left + cr.width / 2;
    const cy = cr.top - sr.top + cr.height / 2;
    const bx = br.left - sr.left + br.width / 2;
    const by = br.top - sr.top + br.height / 2;
    this.line.setAttribute("d", arcPath(cx, cy, bx, by));
  }

  private close() {
    const card = this.card;
    if (!card || this.closing) return;
    this.closing = true;
    window.removeEventListener("resize", this.onResize);
    this.root.removeEventListener("pointerdown", this.onOutside);
    const line = this.line;
    card.classList.add("leaving");
    window.setTimeout(() => {
      card.classList.add("shrink");
      if (line) {
        line.style.transition = `opacity ${EXIT_EDGES_MS}ms ease`;
        line.style.opacity = "0";
      }
      window.setTimeout(() => {
        line?.remove();
        card.remove();
        if (this.card === card) {
          this.card = null;
          this.line = null;
        }
        this.closing = false;
      }, EXIT_SHRINK_MS);
    }, EXIT_FADE_MS);
  }
}
