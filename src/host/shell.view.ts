import { t } from "../core/i18n";
import { toolbarRelayIcon } from "../viewer/nodes/nodes.view";
import { hostCss } from "./host.css";
import { panelContentHtml } from "./panel/panel.view";

export function hostShellHtml(relayListOnly = false, hint = ""): string {
  return `<style>${hostCss}</style>
    <div class="emptystage"><div class="empty"><div class="brand">Tentacle</div><div class="hint">${hint}</div></div></div>
    <tentacle-viewer></tentacle-viewer>
    ${hostStageHtml(relayListOnly)}`;
}

export function hostStageHtml(relayListOnly = false): string {
  const relayLabel = relayListOnly ? t().relayList : t().relaySettings;
  return `<div class="hoststage booting">
      <div class="bombbar"></div>
      <div class="portal-anchor"></div>
      <div class="feedbar"></div>
      <div class="themebar"></div>
      <div class="toolbar">
        <ui-popover>
          <ui-tooltip>
            <ui-tooltip-trigger>
              <ui-popover-trigger>
                <ui-button><button class="toolbtn" aria-label="${relayLabel}">${toolbarRelayIcon}</button></ui-button>
              </ui-popover-trigger>
            </ui-tooltip-trigger>
            <ui-tooltip-content class="tip" side="bottom" container=".portal-anchor">${relayLabel}</ui-tooltip-content>
          </ui-tooltip>
          <ui-popover-content class="bar" side="bottom" align="end" side-offset="8" container=".portal-anchor">
            ${panelContentHtml()}
          </ui-popover-content>
        </ui-popover>
      </div>
    </div>`;
}
