import { defineConfig } from "vite-plus";

export default defineConfig({
  root: "src/napplet",
  base: "./",
  build: {
    outDir: "../../dist-napplet",
    emptyOutDir: true,
    assetsInlineLimit: 100_000_000,
    cssCodeSplit: false,
    chunkSizeWarningLimit: 8192,
    rollupOptions: { output: { inlineDynamicImports: true } },
  },
});
