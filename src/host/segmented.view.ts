import { iconElement } from "../assets/icons";
import { t, type Strings } from "../core/i18n";
import { withTooltip } from "../ui/tooltip.view";

export function createSegmented(
  label: string,
  items: readonly (readonly [string, keyof Strings, string])[],
): HTMLElement {
  const seg = document.createElement("ui-segmented-control");
  seg.setAttribute("aria-label", label);
  items.forEach(([value, labelKey, d]) => {
    const itemLabel = t()[labelKey];
    const item = document.createElement("ui-segmented-control-item");
    item.setAttribute("value", value);
    item.setAttribute("aria-label", itemLabel);
    const icon = document.createElement("span");
    icon.setAttribute("aria-label", itemLabel);
    icon.appendChild(iconElement(d, 15));
    item.appendChild(withTooltip(icon, itemLabel, "bottom", { container: null }));
    seg.appendChild(item);
  });
  return seg as unknown as HTMLElement;
}
