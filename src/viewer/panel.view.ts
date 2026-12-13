import { t } from "../core/i18n";
import { type RelayStatus } from "../core/pool";
import { DB_PATHS } from "./nodes.view";

const leafIcon = `<svg viewBox="0 0 24 24" width="17" height="17" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M5.5 18.5C5.5 11 10.5 5.5 19 5c.3 8.5-4.7 13.5-12 13.5"/><path d="M5.5 18.5C8 14 11.5 10.5 16 8"/></svg>`;

const easyAddIcon = `<svg viewBox="0 0 24 24" width="17" height="17" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><mask id="easy-add-cut"><rect width="24" height="24" fill="#fff"/><g stroke="#000" stroke-width="3.8"><path d="M19 16.2v5.6M16.2 19h5.6"/><path d="M19 2.2l.8 2.2 2.2.8-2.2.8-.8 2.2-.8-2.2-2.2-.8 2.2-.8z"/></g></mask><g transform="translate(-1.5 .5) scale(.92)" mask="url(#easy-add-cut)">${DB_PATHS}</g><path d="M19 16.2v5.6M16.2 19h5.6"/><path d="M19 2.2l.8 2.2 2.2.8-2.2.8-.8 2.2-.8-2.2-2.2-.8 2.2-.8z"/></svg>`;

export function panelContentHtml(): string {
  return `<div class="chips"></div>
              <div class="import" hidden>
                <div class="row loginrow">
                  <span class="loginlabel">${easyAddIcon}${t().loginButton}</span>
                  <ui-button class="loginwrap"><button class="loginbtn">${t().loginAction}</button></ui-button>
                </div>
                <div class="note loginnote">${t().loginNote}</div>
              </div>
              <div class="saverbox">
                <div class="row saverrow">
                  <span class="saverlabel">${leafIcon}${t().dataSaver}</span>
                  <ui-button class="saverwrap"><button class="saverbtn" role="switch" aria-checked="false"><span class="knob"></span></button></ui-button>
                </div>
                <div class="note savernote">${t().dataSaverNote}</div>
              </div>`;
}

export function createChip(
  url: string,
  status: RelayStatus,
): { el: HTMLElement; removeButton: HTMLElement } {
  const chip = document.createElement("span");
  chip.className = "chip";
  chip.innerHTML = `<span class="dot" data-dot></span><span></span><ui-button><button>×</button></ui-button>`;
  (chip.querySelector("span:nth-child(2)") as HTMLElement).textContent = url.replace("wss://", "");
  const removeLabel = `${t().removeRelay}: ${url.replace("wss://", "")}`;
  const removeBtn = chip.querySelector("button") as HTMLButtonElement;
  removeBtn.setAttribute("aria-label", removeLabel);
  removeBtn.title = removeLabel;
  chip.dataset.url = url;
  chip.classList.toggle("down", status === "closed" || status === "error");
  (chip.querySelector("[data-dot]") as HTMLElement).className = `dot ${status}`;
  return { el: chip, removeButton: chip.querySelector("ui-button") as HTMLElement };
}

export function createAddBox(): {
  el: HTMLElement;
  input: HTMLInputElement;
  addButton: HTMLElement;
} {
  const add = document.createElement("span");
  add.className = "addbox";
  add.innerHTML = `<ui-input-group><ui-input><input placeholder="wss://relay.example.com" /></ui-input><ui-button><button aria-label="${t().addRelay}">＋</button></ui-button></ui-input-group>`;
  return {
    el: add,
    input: add.querySelector("input") as HTMLInputElement,
    addButton: add.querySelector("ui-button") as HTMLElement,
  };
}
