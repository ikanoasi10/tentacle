import { t } from "../../core/i18n";
import { type RelayStatus } from "../../core/pool";
import { easyAddIcon, leafIcon } from "../../assets/icons";
import { withTooltip } from "../../ui/tooltip.view";

export function panelContentHtml(): string {
  return `<div class="chips"></div>
              <div class="import" hidden>
                <div class="easybox">
                  <div class="row loginrow">
                    <span class="loginlabel">${easyAddIcon}${t().loginButton}</span>
                    <ui-button class="easywrap"><button class="loginbtn easybtn">${t().easyAddAction}</button></ui-button>
                  </div>
                  <div class="note loginnote">${t().loginNote}</div>
                </div>
              </div>
              <div class="saverbox">
                <ui-field>
                  <div class="row saverrow">
                    <ui-field-label class="saverlabel">${leafIcon}${t().dataSaver}</ui-field-label>
                    <ui-switch class="saverbtn"><ui-switch-thumb class="knob"></ui-switch-thumb></ui-switch>
                  </div>
                  <ui-field-description class="note savernote">${t().dataSaverNote}</ui-field-description>
                </ui-field>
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
  const removeWrap = chip.querySelector("ui-button") as HTMLElement;
  chip.appendChild(withTooltip(removeWrap, removeLabel, "bottom", { container: null }));
  chip.dataset.url = url;
  chip.classList.toggle("down", status === "closed" || status === "error");
  (chip.querySelector("[data-dot]") as HTMLElement).className = `dot ${status}`;
  return { el: chip, removeButton: removeWrap };
}

export function createAddBox(): {
  el: HTMLElement;
  input: HTMLInputElement;
  addButton: HTMLElement;
} {
  const add = document.createElement("span");
  add.className = "addbox";
  add.innerHTML = `<ui-input-group><ui-input><input placeholder="wss://relay.example.com" aria-label="${t().addRelay}" /></ui-input><ui-button><button aria-label="${t().addRelay}">＋</button></ui-button></ui-input-group>`;
  return {
    el: add,
    input: add.querySelector("input") as HTMLInputElement,
    addButton: add.querySelector("ui-button") as HTMLElement,
  };
}
