import { readFileSync } from "node:fs";

function installedVersion(pkg: string): string {
  const url = new URL(`./node_modules/${pkg}/package.json`, import.meta.url);
  return JSON.parse(readFileSync(url, "utf8")).version as string;
}

const nostrTools = installedVersion("nostr-tools");
const uiSdkWeb = installedVersion("@ui-sdk/web");
const uiSdkCore = installedVersion("@ui-sdk/core");

export const nostrLoginVersion = installedVersion("nostr-login");

// Built files import the runtime dependencies by absolute CDN URL, so
// they carry no third-party code and embedding needs no import map.
// Versions come from the installed packages only; don't write them
// anywhere else.
export const cdnPaths: Record<string, string> = {
  "nostr-tools/pure": `https://esm.sh/nostr-tools@${nostrTools}/pure`,
  "nostr-tools/nip19": `https://esm.sh/nostr-tools@${nostrTools}/nip19`,
  "@ui-sdk/core": `https://esm.sh/@ui-sdk/core@${uiSdkCore}`,
  "@ui-sdk/web/popover": `https://esm.sh/@ui-sdk/web@${uiSdkWeb}/popover`,
  "@ui-sdk/web/avatar": `https://esm.sh/@ui-sdk/web@${uiSdkWeb}/avatar`,
  "@ui-sdk/web/button": `https://esm.sh/@ui-sdk/web@${uiSdkWeb}/button`,
  "@ui-sdk/web/input": `https://esm.sh/@ui-sdk/web@${uiSdkWeb}/input`,
  "@ui-sdk/web/segmented-control": `https://esm.sh/@ui-sdk/web@${uiSdkWeb}/segmented-control`,
  "@ui-sdk/web/tooltip": `https://esm.sh/@ui-sdk/web@${uiSdkWeb}/tooltip`,
};

export function cdnGuard() {
  return {
    name: "cdn-guard",
    generateBundle(_options: unknown, bundle: Record<string, { type: string; code?: string }>) {
      for (const file of Object.values(bundle)) {
        if (file.type !== "chunk" || !file.code) continue;
        for (const m of file.code.matchAll(
          /(?<![\w"'=!])(?:import|export)\b[^"';]*?["']([^"'\s<>{}$`]+)["']/g,
        )) {
          const spec = m[1];
          if (!/^(https?:|data:|\.|\/)/.test(spec)) {
            throw new Error(
              `cdn: bare import "${spec}" would reach the browser unmapped; add it to cdnPaths in cdn.ts`,
            );
          }
        }
      }
    },
  };
}

export function cdnPath(id: string): string {
  const url = cdnPaths[id];
  if (!url) {
    throw new Error(`cdn: no CDN URL mapped for "${id}"; add it to cdnPaths in cdn.ts`);
  }
  return url;
}
