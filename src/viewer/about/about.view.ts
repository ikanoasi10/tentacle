import {
  ABOUT_LICENCE_LABEL,
  ABOUT_LICENCE_NAME,
  ABOUT_LICENSES_LABEL,
  ABOUT_NAME,
  ABOUT_VERSION_LABEL,
  COMMIT_SHA,
  COMMIT_SHORT_LEN,
  COMMIT_URL,
  LICENSE_URL,
} from "../../constants";
import iconUrl from "../../assets/app-icon.webp";
import { createCardElement, ensureAvatarImage } from "../cards/cards.view";
import { aboutIcon } from "../../assets/icons";
import type { HostLicense } from "../runtime";

export { aboutIcon };

function aboutLine(
  label: string,
  value: string,
  href: string | undefined,
  openExternal?: (url: string, label?: string) => void,
): HTMLElement {
  const el = document.createElement("div");
  el.append(`${label}: `);
  if (href) {
    const a = document.createElement("a");
    a.href = href;
    a.textContent = value;
    a.target = "_blank";
    a.rel = "noreferrer";
    if (openExternal) {
      a.addEventListener("click", (e) => {
        e.preventDefault();
        openExternal(href, label);
      });
    }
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
  licenses?: HostLicense[];
  openExternal?: (url: string, label?: string) => void;
  buildLabel?: string;
}

export function createAboutCard(
  build: AboutBuildInfo = {},
  onLicenses: () => void = () => {},
): HTMLElement {
  const sha = build.sha ?? COMMIT_SHA;
  const url = build.url ?? COMMIT_URL;
  const licenseUrl = build.licenseUrl ?? LICENSE_URL;
  const view = createCardElement("");
  view.el.classList.add("about");
  const av = view.el.querySelector("ui-avatar");
  if (av) ensureAvatarImage(av as HTMLElement).src = iconUrl;
  view.name.textContent = ABOUT_NAME;
  view.npub.parentElement?.remove();
  if (sha) {
    const line = aboutLine(
      ABOUT_VERSION_LABEL,
      sha.slice(0, COMMIT_SHORT_LEN),
      url,
      build.openExternal,
    );
    if (build.buildLabel) line.append(`\u00A0(${build.buildLabel})`);
    view.body.appendChild(line);
  } else if (build.buildLabel) {
    view.body.appendChild(aboutLine(ABOUT_VERSION_LABEL, build.buildLabel, undefined));
  }
  view.body.appendChild(
    aboutLine(ABOUT_LICENCE_LABEL, ABOUT_LICENCE_NAME, licenseUrl, build.openExternal),
  );
  if (build.licenses && build.licenses.length > 0) {
    const row = document.createElement("button");
    row.className = "licrow";
    row.textContent = ABOUT_LICENSES_LABEL;
    const wrap = document.createElement("ui-button");
    wrap.appendChild(row);
    row.addEventListener("click", () => onLicenses());
    view.body.appendChild(wrap);
  }
  return view.el;
}

export function createLicensesPanel(licenses: HostLicense[]): HTMLElement {
  const dialog = document.createElement("ui-dialog");
  dialog.setAttribute("modal", "false");
  const panel = document.createElement("ui-dialog-content");
  panel.className = "licpanel";
  panel.setAttribute("inline", "");
  panel.setAttribute("keep-mounted", "");
  panel.setAttribute("initial-focus", "content");
  panel.hidden = true;
  const title = document.createElement("ui-dialog-title");
  title.className = "lictitle";
  title.textContent = ABOUT_LICENSES_LABEL;
  panel.appendChild(title);
  const list = document.createElement("ui-accordion");
  licenses.forEach((lic) => {
    const item = document.createElement("ui-accordion-item");
    item.setAttribute("value", lic.name);
    const head = document.createElement("ui-accordion-header");
    const trigger = document.createElement("ui-accordion-trigger");
    const btn = document.createElement("button");
    btn.textContent = `${lic.name} ${lic.version} (${lic.license})`;
    trigger.appendChild(btn);
    head.appendChild(trigger);
    const body = document.createElement("ui-accordion-panel");
    const text = document.createElement("pre");
    text.textContent = lic.text;
    body.appendChild(text);
    item.append(head, body);
    list.appendChild(item);
  });
  panel.appendChild(list);
  dialog.appendChild(panel);
  return dialog;
}
