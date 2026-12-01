import { defineConfig } from "vite-plus";
import { cdnPaths } from "./cdn";

export default defineConfig({
  server: {
    host: "127.0.0.1",
    port: 5173,
    strictPort: true,
    allowedHosts: true,
  },
  build: {
    rollupOptions: {
      external: [/^nostr-tools\//, /^@ui-sdk\/web\//],
      output: { paths: cdnPaths },
    },
  },
});
