export const DB_PATHS = `<ellipse cx="12" cy="5.5" rx="7.5" ry="3"/><path d="M4.5 5.5v13c0 1.66 3.36 3 7.5 3s7.5-1.34 7.5-3v-13"/><path d="M4.5 12c0 1.66 3.36 3 7.5 3s7.5-1.34 7.5-3"/>`;
const dbIcon = `<svg viewBox="0 0 24 24" aria-hidden="true">${DB_PATHS}</svg>`;
export const toolbarRelayIcon = `<svg viewBox="0 0 24 24" width="17" height="17" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.7">${DB_PATHS}</svg>`;

export function createNodeElement(url: string): HTMLElement {
  const el = document.createElement("div");
  el.className = "node";
  el.dataset.status = "connecting";
  el.innerHTML = `<div class="db">${dbIcon}</div><div class="label"></div>`;
  (el.querySelector(".label") as HTMLElement).textContent = url;
  return el;
}
