import { DRAG_MAX_X, DRAG_MAX_Y, DRAG_MIN_X, DRAG_MIN_Y, NODE_ANCHOR_Y } from "../../constants";
import type { ViewerState } from "../state";
import { defaultPos, relaxNodes } from "../stage";
import { createNodeElement } from "./nodes.view";

export interface NodeDeps {
  root: () => ShadowRoot;
  stage: () => HTMLElement;
  settings: () => ViewerState;
  relayCount: () => number;
  clearing?: () => boolean;
  pokeEdges: () => void;
  onMove: () => void;
}

export class NodeControl {
  private nodes = new Map<string, HTMLElement>();
  private nodeFrac = new Map<string, { x: number; y: number }>();
  private appliedPositions = new Set<string>();
  private dragging = new Set<string>();
  private dragCleanups = new Set<() => void>();
  private relaxing = false;

  constructor(private deps: NodeDeps) {}

  has(url: string): boolean {
    return this.nodes.has(url);
  }

  urls(): string[] {
    return [...this.nodes.keys()];
  }

  positions(): Record<string, { x: number; y: number }> {
    return Object.fromEntries([...this.nodeFrac.entries()].map(([url, pos]) => [url, { ...pos }]));
  }

  get(url: string): HTMLElement | undefined {
    return this.nodes.get(url);
  }

  remove(url: string) {
    this.nodes.get(url)?.remove();
    this.nodes.delete(url);
    this.nodeFrac.delete(url);
  }

  applyPositions(positions: Record<string, { x: number; y: number }>) {
    this.nodes.forEach((_el, url) => {
      const pos = positions[url];
      if (pos) this.nodeFrac.set(url, { ...pos });
      else if (this.appliedPositions.has(url))
        this.nodeFrac.set(
          url,
          defaultPos([...this.nodes.keys()].indexOf(url), this.deps.relayCount()),
        );
    });
    this.appliedPositions = new Set(Object.keys(positions));
    this.placeAll();
  }

  placeAll() {
    this.relax();
    this.nodes.forEach((_el, url) => this.place(url));
  }

  markDeliveredBy(deliveredBy: Set<string> | null) {
    this.nodes.forEach((el) => el.classList.remove("marked"));
    if (!deliveredBy) return;
    deliveredBy.forEach((url) => this.nodes.get(url)?.classList.add("marked"));
  }

  pulse(url: string) {
    const db = this.nodes.get(url)?.querySelector(".db");
    if (!db) return;
    db.classList.remove("pulse");
    (db as HTMLElement).getBoundingClientRect();
    db.classList.add("pulse");
  }

  mount(url: string) {
    if (this.nodes.has(url)) {
      this.place(url);
      return;
    }
    const layer = this.deps.root().querySelector(".nodes") as HTMLElement;
    const el = createNodeElement(url);
    layer.appendChild(el);
    this.nodes.set(url, el);
    const pos =
      this.deps.settings().positions[url] ??
      defaultPos([...this.nodes.keys()].indexOf(url), this.deps.relayCount());
    this.nodeFrac.set(url, pos);
    this.relax();
    this.nodes.forEach((_el, u) => this.place(u));
    el.addEventListener("pointerdown", (e) => this.drag(e, url));
  }

  relax() {
    if (this.dragging.size || this.relaxing) return;
    this.relaxing = true;
    const r = this.deps.stage().getBoundingClientRect();
    if (!r.width || !r.height) {
      this.relaxing = false;
      return;
    }
    const urls = [...this.nodeFrac.keys()];
    const nodeWidth = this.nodes.get(urls[0])?.getBoundingClientRect().width ?? 0;
    if (!nodeWidth) {
      this.relaxing = false;
      return;
    }
    const relaxed = relaxNodes(
      urls.map((u) => {
        const f = this.nodeFrac.get(u)!;
        return { x: f.x * r.width, y: f.y * r.height };
      }),
      nodeWidth / 2,
    );
    urls.forEach((u, i) => {
      this.nodeFrac.set(u, {
        x: Math.min(DRAG_MAX_X, Math.max(DRAG_MIN_X, relaxed[i].x / r.width)),
        y: Math.min(DRAG_MAX_Y, Math.max(DRAG_MIN_Y, relaxed[i].y / r.height)),
      });
    });
    this.relaxing = false;
  }

  place(url: string) {
    this.relax();
    const el = this.nodes.get(url);
    const frac = this.nodeFrac.get(url);
    if (!el || !frac) return;
    const r = this.deps.stage().getBoundingClientRect();
    el.style.left = `${frac.x * r.width}px`;
    el.style.top = `${frac.y * r.height}px`;
  }

  private drag(e: PointerEvent, url: string) {
    if (this.deps.clearing?.()) return;
    e.preventDefault();
    if (this.dragging.has(url)) return;
    this.dragging.add(url);
    const id = e.pointerId;
    const move = (ev: PointerEvent) => {
      if (ev.pointerId !== id || this.deps.clearing?.()) return;
      const r = this.deps.stage().getBoundingClientRect();
      const fx = Math.min(DRAG_MAX_X, Math.max(DRAG_MIN_X, (ev.clientX - r.left) / r.width));
      const fy = Math.min(DRAG_MAX_Y, Math.max(DRAG_MIN_Y, (ev.clientY - r.top) / r.height));
      this.deps.settings().positions[url] = { x: fx, y: fy };
      this.nodeFrac.set(url, { x: fx, y: fy });
      this.place(url);
      this.deps.pokeEdges();
    };
    const cleanupRef: { fn?: () => void } = {};
    const up = (ev: PointerEvent) => {
      if (ev.pointerId !== id) return;
      cleanupRef.fn?.();
      if (this.deps.clearing?.()) return;
      this.nodes.forEach((_el, u) => this.place(u));
      const frac = this.nodeFrac.get(url);
      if (frac) this.deps.settings().positions[url] = { ...frac };
      this.deps.pokeEdges();
      if (this.nodeFrac.has(url)) this.deps.onMove();
    };
    const cleanup = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
      this.dragging.delete(url);
      this.dragCleanups.delete(cleanup);
    };
    cleanupRef.fn = cleanup;
    this.dragCleanups.add(cleanup);
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
  }

  stop() {
    [...this.dragCleanups].forEach((cleanup) => cleanup());
    this.nodes.clear();
    this.nodeFrac.clear();
  }

  center(url: string): { x: number; y: number } | null {
    const el = this.nodes.get(url);
    if (!el) return null;
    const sr = this.deps.stage().getBoundingClientRect();
    const nr = el.getBoundingClientRect();
    if (nr.width === 0) return null;
    return { x: nr.left - sr.left + nr.width / 2, y: nr.top - sr.top + NODE_ANCHOR_Y };
  }
}
