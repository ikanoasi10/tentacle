import { readFileSync } from "node:fs";
import process from "node:process";
import { defineConfig } from "vite-plus";

const nostrLoginVersion = (
  JSON.parse(readFileSync("node_modules/nostr-login/package.json", "utf-8")) as {
    version: string;
  }
).version;

export default defineConfig({
  lint: {
    jsPlugins: ["./lint/functional-rules.mjs"],
    rules: {
      "functional/no-let": "error",
      "functional/no-loop-statements": "error",
      // Its autofix calls a string spread useless and silently rewrites
      // [...str].map(...) into str.map(...), which throws at runtime.
      "unicorn/no-useless-spread": "off",
    },
    overrides: [
      {
        files: ["**/*.test.ts"],
        rules: {
          "functional/no-let": "off",
          "functional/no-loop-statements": "off",
        },
      },
    ],
  },
  // The site is served from a subpath (GitHub Pages), so asset URLs
  // in the build must be relative.
  base: "./",
  // index.html carries a placeholder in the nostr-login script tag;
  // stamp the installed version in, so the version is written only
  // in package.json.
  plugins: [
    {
      name: "nostr-login-version",
      transformIndexHtml(html: string): string {
        return html.replaceAll("__NOSTR_LOGIN_VERSION__", nostrLoginVersion);
      },
    },
  ],
  server: {
    // No machine address is committed; the serving host opts in via DEV_HOST.
    host: process.env.DEV_HOST ?? "127.0.0.1",
    port: 5173,
    strictPort: true,
    allowedHosts: true,
  },
});
