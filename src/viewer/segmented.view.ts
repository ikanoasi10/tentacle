import { iconElement } from "../assets/icons";
import { t, type Strings } from "../core/i18n";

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
    item.title = itemLabel;
    item.appendChild(iconElement(d, 15));
    seg.appendChild(item);
  });
  return seg as unknown as HTMLElement;
}
