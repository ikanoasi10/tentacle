import process from "node:process";
import { defineConfig } from "vite-plus";

// Library builds: self-contained ES modules registering
// <tentacle-viewer> alone, and <tentacle-host> (viewer plus the
// official host UI) for embedding with the full chrome. Each entry
// is built on its own so neither file needs a shared chunk.
const host = process.env.LIB_ENTRY === "host";

export default defineConfig({
  build: {
    lib: {
      entry: host ? "src/host/entry.ts" : "src/viewer/entry.ts",
      formats: ["es"],
      fileName: () => (host ? "tentacle-host.js" : "tentacle-viewer.js"),
    },
    outDir: "dist-lib",
    emptyOutDir: !host,
    rollupOptions: {
      output: { inlineDynamicImports: true },
    },
  },
});
