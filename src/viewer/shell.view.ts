import iconUrl from "../assets/icon.webp";
import { t } from "../core/i18n";
import { toolbarRelayIcon } from "./nodes.view";
import { panelContentHtml } from "./panel.view";
import { css } from "./viewer.css";

export function shellHtml(hint: string, relayListOnly = false): string {
  const relayLabel = relayListOnly ? t().relayList : t().relaySettings;
  return `<style>${css}</style>
      <div class="stage">
        <div class="empty"><div class="brand">Tentacle</div><div class="hint">${hint}</div></div>
        <svg class="edges"><defs><filter id="tentacle-silhouette" x="-20%" y="-20%" width="140%" height="140%"><feFlood class="silhouette-flood" result="color"/><feComposite in="color" in2="SourceAlpha" operator="in"/></filter></defs></svg>
        <div class="nodes"></div>
        <div class="cards"></div>
        <div class="aboutlayer"></div>
        <div class="aboutbar"></div>
        <div class="bombbar"></div>
        <div class="portal-anchor"></div>
        <div class="boot"><img src="${iconUrl}" alt="" /><div class="bootmsg"></div></div>
        <div class="feedbar"></div>
        <div class="themebar"></div>
        <div class="toolbar">
          <ui-popover>
            <ui-tooltip>
              <ui-tooltip-trigger>
                <ui-popover-trigger>
                  <button class="toolbtn" aria-label="${relayLabel}">${toolbarRelayIcon}</button>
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
