import { t } from "../core/i18n";
import { toolbarRelayIcon } from "../viewer/nodes/nodes.view";
import { hostCss } from "./host.css";
import { panelContentHtml } from "./panel/panel.view";
import type { PopoverPlacement } from "./popover.view";

export function relayToolbarHtml(
  label: string,
  { align = "end", side = "bottom" }: PopoverPlacement = {},
): string {
  return `<div class="toolbar">
        <ui-popover>
          <ui-tooltip>
            <ui-tooltip-trigger>
              <ui-popover-trigger>
                <ui-button><button class="toolbtn" aria-label="${label}">${toolbarRelayIcon}</button></ui-button>
              </ui-popover-trigger>
            </ui-tooltip-trigger>
            <ui-tooltip-content class="tip relaytip" side="${side}" container=".portal-anchor">${label}</ui-tooltip-content>
          </ui-tooltip>
          <ui-popover-content class="bar" side="${side}" align="${align}" side-offset="8" container=".portal-anchor">
            ${panelContentHtml()}
          </ui-popover-content>
        </ui-popover>
      </div>`;
}

export function hostShellHtml(relayListOnly = false): string {
  return `<style>${hostCss}</style>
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
      ${relayToolbarHtml(relayLabel)}
    </div>`;
}
