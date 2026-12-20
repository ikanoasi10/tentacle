import {
  customColorScheme,
  DEFAULT_CUSTOM_THEME,
  deriveCustomTokens,
} from "../../viewer/custom-theme";
import type { Settings } from "../settings";

export function syncThemeStage(stage: HTMLElement, settings: Settings) {
  const want = settings.theme;
  const custom = settings.customTheme ?? DEFAULT_CUSTOM_THEME;
  const tokens = deriveCustomTokens(custom);
  const light =
    want === "light" ||
    (want !== "dark" && window.matchMedia("(prefers-color-scheme: light)").matches);
  Object.keys(tokens).forEach((key) => stage.style.removeProperty(key));
  stage.style.removeProperty("color-scheme");
  if (want === "custom") {
    Object.entries(tokens).forEach(([key, value]) => stage.style.setProperty(key, value));
    stage.style.setProperty("color-scheme", customColorScheme(custom));
    stage.removeAttribute("data-theme");
  } else if (light) stage.setAttribute("data-theme", "light");
  else stage.removeAttribute("data-theme");
}
