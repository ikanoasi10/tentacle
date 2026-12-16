import iconUrl from "../assets/app-icon.webp";
import { t } from "../core/i18n";
import { css } from "./viewer.css";

export function shellHtml(): string {
  return `<style>${css}</style>
      <div class="stage">
        <svg class="edges"></svg>
        <div class="nodes"></div>
        <div class="cards"></div>
        <div class="aboutlayer"></div>
        <div class="aboutbar"></div>
        <div class="portal-anchor"></div>
        <div class="boot"><img src="${iconUrl}" alt="" /><div class="bootmsg"></div></div>
        <div class="loader" hidden aria-hidden="true"><ui-progress class="spin"><ui-progress-track><ui-progress-indicator></ui-progress-indicator></ui-progress-track></ui-progress><div class="loadermsg">${t().pubkeyFetching}</div></div>
        <div class="loaderstatus" role="status"></div>
      </div>`;
}
