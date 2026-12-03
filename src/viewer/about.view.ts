import {
  ABOUT_LICENCE_LABEL,
  ABOUT_LICENCE_NAME,
  ABOUT_NAME,
  ABOUT_VERSION_LABEL,
  COMMIT_SHA,
  COMMIT_SHORT_LEN,
  COMMIT_URL,
  LICENSE_URL,
} from "../constants";
import iconUrl from "../assets/icon.webp";
import { createCardElement, ensureAvatarImage } from "./cards.view";

export const aboutIcon = `<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"><circle cx="12" cy="12" r="8.5"/><path d="M12 11v5"/><path d="M12 7.8h.01" stroke-width="2.4"/></svg>`;

function aboutLine(label: string, value: string, href: string | undefined): HTMLElement {
  const el = document.createElement("div");
  el.append(`${label}: `);
  if (href) {
    const a = document.createElement("a");
    a.href = href;
    a.textContent = value;
    a.target = "_blank";
    a.rel = "noreferrer";
    el.appendChild(a);
  } else {
    el.append(value);
  }
  return el;
}

export interface AboutBuildInfo {
  sha?: string;
  url?: string;
  licenseUrl?: string;
}

export function createAboutCard(
  build: AboutBuildInfo = { sha: COMMIT_SHA, url: COMMIT_URL, licenseUrl: LICENSE_URL },
): HTMLElement {
  const view = createCardElement("");
  view.el.classList.add("about");
  const av = view.el.querySelector("ui-avatar");
  if (av) ensureAvatarImage(av as HTMLElement).src = iconUrl;
  view.name.textContent = ABOUT_NAME;
  view.npub.remove();
  if (build.sha) {
    view.body.appendChild(
      aboutLine(ABOUT_VERSION_LABEL, build.sha.slice(0, COMMIT_SHORT_LEN), build.url),
    );
  }
  view.body.appendChild(aboutLine(ABOUT_LICENCE_LABEL, ABOUT_LICENCE_NAME, build.licenseUrl));
  return view.el;
}
