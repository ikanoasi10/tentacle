import process from "node:process";
import { defineConfig } from "vite-plus";
import { cdnGuard, cdnPath, nostrLoginVersion } from "./cdn";

export default defineConfig({
  // The site is served from a subpath (GitHub Pages), so asset URLs
  // in the build must be relative.
  base: "./",
  // index.html carries a placeholder in the nostr-login script tag;
  // stamp the installed version in, so the version is written only
  // in package.json.
  plugins: [
    cdnGuard(),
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
  build: {
    rollupOptions: {
      external: [/^nostr-tools\//, /^@ui-sdk\/web\//, /^@ui-sdk\/core$/],
      output: { paths: cdnPath },
    },
  },
});
