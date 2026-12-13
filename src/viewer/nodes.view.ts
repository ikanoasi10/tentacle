import { DB_PATHS, iconHtml } from "../assets/icons";

const dbIcon = `<svg viewBox="0 0 24 24" aria-hidden="true">${DB_PATHS}</svg>`;
export const toolbarRelayIcon = iconHtml(DB_PATHS, 17);

export function createNodeElement(url: string): HTMLElement {
  const el = document.createElement("div");
  el.className = "node";
  el.dataset.status = "connecting";
  el.innerHTML = `<div class="db">${dbIcon}</div><div class="label"></div>`;
  (el.querySelector(".label") as HTMLElement).textContent = url;
  return el;
}
