import { relayIcon } from "../../assets/icons";

const dbIcon = relayIcon.replace(/ width="17" height="17"/, "");
export const toolbarRelayIcon = relayIcon;

export function createNodeElement(url: string): HTMLElement {
  const el = document.createElement("div");
  el.className = "node";
  el.dataset.status = "connecting";
  el.innerHTML = `<div class="db">${dbIcon}</div><div class="label"></div>`;
  (el.querySelector(".label") as HTMLElement).textContent = url;
  return el;
}
