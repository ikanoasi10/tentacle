import { t } from "../../core/i18n";
import type { PopoverPlacement } from "../popover.view";
import { relayToolbarHtml } from "../shell.view";

export type PartKind = "feed" | "relay" | "theme" | "clear";

export const partCss = `
:host { display:inline-block; position:relative; width:var(--ctl); height:var(--ctl);
  overflow:visible; background:transparent; color:var(--t-text);
  font-family: system-ui, -apple-system, "Hiragino Sans", sans-serif; }
.hoststage { position:relative; inset:auto; width:100%; height:100%; }
.feedbar, .themebar, .toolbar, .bombbar { position:static; inset:auto; }
.portal-anchor { position:absolute; inset:0; }
`;

export function partBarHtml(kind: PartKind, placement: PopoverPlacement): string {
  if (kind === "feed") return `<div class="feedbar"></div>`;
  if (kind === "theme") return `<div class="themebar"></div>`;
  if (kind === "clear") return `<div class="bombbar"></div>`;
  return relayToolbarHtml(t().relaySettings, placement);
}
