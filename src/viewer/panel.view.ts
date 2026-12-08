import { t } from "../core/i18n";
import { type RelayStatus } from "../core/pool";

export function panelContentHtml(): string {
  return `<div class="chips"></div>
              <div class="import" hidden>
                <div class="row">
                  <ui-button class="loginwrap"><button class="loginbtn">${t().loginButton}</button></ui-button>
                </div>
                <div class="note"></div>
              </div>
              <div class="profbox">
                <div class="row">
                  <ui-button class="profwrap"><button class="loginbtn">${t().refetchProfiles}</button></ui-button>
                </div>
                <div class="note profnote"></div>
              </div>
              <div class="saverbox">
                <div class="row saverrow">
                  <span class="saverlabel">${t().dataSaver}</span>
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
