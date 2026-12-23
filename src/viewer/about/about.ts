import { iconElement } from "../../assets/icons";
import { createToolButton } from "../../ui/tool-button.view";
import { t } from "../../core/i18n";
import {
  EDGE_DRAW_MS,
  EDGE_SETTLE_MS,
  EXIT_FADE_MS,
  EXIT_SHRINK_MS,
  PACKET_MS,
} from "../../constants";
import { cancelTimeout, scheduleTimeout } from "../../core/schedule";
import { syncToolButtonLabel, withTooltip } from "../../ui/tooltip.view";
import { aboutIcon, createAboutCard, createLicensesPanel } from "./about.view";
import type { HostLicense } from "../runtime";
import { createPacket } from "../cards/cards.view";
import { arcPath } from "../stage";

export class AboutControl {
  private stageEl(): Element | null {
    return this.root.querySelector(".stage");
  }

  private card: HTMLElement | null = null;
  private licPanel: HTMLElement | null = null;
  private line: SVGPathElement | null = null;
  private btn: HTMLElement | null = null;
  private closing = false;
  private timers = new Set<number>();
  private onResize = () => this.drawLine();
  private onOutside = (e: PointerEvent) => {
    const t = e.target as Node | null;
    if (t && (this.card?.contains(t) || this.btn?.contains(t) || this.licPanel?.contains(t)))
      return;
    this.close();
  };

  constructor(
    private root: ShadowRoot,
    private onAvatarTap: () => void = () => {},
    private isEggOn: () => boolean = () => false,
    private licenses?: HostLicense[],
    private openExternal?: (url: string, label?: string) => void,
    private buildLabel?: string,
  ) {}

  private later(fn: () => void, ms: number) {
    const id = scheduleTimeout(() => {
      this.timers.delete(id);
      fn();
    }, ms);
    this.timers.add(id);
  }

  stop() {
    this.timers.forEach((id) => cancelTimeout(id));
    this.timers.clear();
    window.removeEventListener("resize", this.onResize);
    this.root.removeEventListener("pointerdown", this.onOutside);
  }

  wire() {
    const bar = this.root.querySelector(".aboutbar");
    if (!bar) return;
    const { wrap, btn } = createToolButton("aboutbtn", t().about, iconElement(aboutIcon));
    btn.setAttribute("aria-expanded", "false");
    wrap.addEventListener("action", () => this.toggle());
    bar.appendChild(withTooltip(wrap, t().about, "top", { tipClass: "abouttip" }));
    this.btn = btn;
  }

  private toggle() {
    if (this.card) this.close();
    else this.open();
  }

  private open() {
    const layer = this.root.querySelector(".aboutlayer");
    if (!layer) return;
    const card = createAboutCard(
      { licenses: this.licenses, openExternal: this.openExternal, buildLabel: this.buildLabel },
      () => this.toggleLicenses(),
    );
    layer.appendChild(card);
    this.card = card;
    const av = card.querySelector("ui-avatar");
    av?.addEventListener("click", () => {
      if (!this.closing) this.onAvatarTap();
    });
    this.root.addEventListener("pointerdown", this.onOutside);
    if (this.btn) {
      this.btn.textContent = "×";
      syncToolButtonLabel(this.btn, t().about, true);
    }
    this.btn?.setAttribute("aria-expanded", "true");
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
    this.later(() => {
      path.style.strokeDasharray = "";
      path.style.strokeDashoffset = "";
      path.style.transition = "";
      path.removeAttribute("pathLength");
    }, EDGE_DRAW_MS + EDGE_SETTLE_MS);
  }

  private drawLine() {
    const stage = this.stageEl();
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

  private toggleLicenses() {
    if (this.closing || !this.licenses || this.licenses.length === 0) return;
    if (!this.licPanel) {
      const stage = this.stageEl();
      if (!stage) return;
      this.licPanel = createLicensesPanel(this.licenses);
      stage.appendChild(this.licPanel);
    }
    const dialog = this.licPanel as HTMLElement & { open: boolean };
    dialog.open = !dialog.open;
  }

  close() {
    const card = this.card;
    if (!card || this.closing) return;
    this.btn?.setAttribute("aria-expanded", "false");
    this.closing = true;
    this.licPanel?.remove();
    this.licPanel = null;
    window.removeEventListener("resize", this.onResize);
    this.root.removeEventListener("pointerdown", this.onOutside);
    const line = this.line;
    card.classList.add("leaving");
    this.later(() => {
      card.classList.add("shrink");
      this.later(() => {
        card.classList.add("gone");
        if (line) this.flyToButton(card, line);
        else this.finishClose(card, line);
      }, EXIT_SHRINK_MS);
    }, EXIT_FADE_MS);
  }

  private flyToButton(card: HTMLElement, line: SVGPathElement) {
    const stage = this.stageEl();
    if (!stage) {
      this.finishClose(card, line);
      return;
    }
    const packet = createPacket(this.isEggOn());
    stage.appendChild(packet);
    const start = performance.now();
    const step = (now: number) => {
      const t = Math.min(1, Math.max(0, (now - start) / PACKET_MS));
      try {
        const len = line.getTotalLength();
        const pt = line.getPointAtLength(t * len);
        packet.style.left = `${pt.x}px`;
        packet.style.top = `${pt.y}px`;
        line.setAttribute("pathLength", "1");
        line.style.strokeDasharray = `0 ${t} ${1 - t}`;
      } catch {
        packet.remove();
        this.finishClose(card, line);
        return;
      }
      if (t < 1) requestAnimationFrame(step);
      else {
        packet.remove();
        this.finishClose(card, line);
      }
    };
    requestAnimationFrame(step);
  }

  private finishClose(card: HTMLElement, line: SVGPathElement | null) {
    line?.remove();
    card.remove();
    if (this.btn) {
      this.btn.replaceChildren(iconElement(aboutIcon));
      syncToolButtonLabel(this.btn, t().about, false);
    }
    if (this.card === card) {
      this.card = null;
      this.line = null;
    }
    this.closing = false;
  }
}
