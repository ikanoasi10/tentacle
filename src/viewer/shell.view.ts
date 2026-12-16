import iconUrl from "../assets/app-icon.webp";
import { t } from "../core/i18n";
import { toolbarRelayIcon } from "./nodes/nodes.view";
import { panelContentHtml } from "./panel/panel.view";
import { css } from "./viewer.css";

export function shellHtml(hint: string, relayListOnly = false): string {
  const relayLabel = relayListOnly ? t().relayList : t().relaySettings;
  return `<style>${css}</style>
      <div class="stage">
        <div class="empty"><div class="brand">Tentacle</div><div class="hint">${hint}</div></div>
        <svg class="edges"></svg>
        <div class="nodes"></div>
        <div class="cards"></div>
        <div class="aboutlayer"></div>
        <div class="aboutbar"></div>
        <div class="bombbar"></div>
        <div class="portal-anchor"></div>
        <div class="boot"><img src="${iconUrl}" alt="" /><div class="bootmsg"></div></div>
        <div class="loader" hidden aria-hidden="true"><ui-progress class="spin"><ui-progress-track><ui-progress-indicator></ui-progress-indicator></ui-progress-track></ui-progress><div class="loadermsg">${t().pubkeyFetching}</div></div>
        <div class="loaderstatus" role="status"></div>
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
