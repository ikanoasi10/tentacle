import { createHash } from "node:crypto";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const dir = join(process.cwd(), "dist-napplet");
const indexPath = join(dir, "index.html");
let html = readFileSync(indexPath, "utf-8");

html = html.replace(
  /<script type="module"[^>]* src="\.\/(assets\/[^"]+)"[^>]*><\/script>/,
  (_m, src) => {
    const js = readFileSync(join(dir, src), "utf-8").replaceAll("</script", "<\\/script");
    return `<script type="module">${js}</script>`;
  },
);
html = html.replace(/<link rel="stylesheet"[^>]* href="\.\/(assets\/[^"]+)"[^>]*>/, (_m, href) => {
  const css = readFileSync(join(dir, href), "utf-8");
  return `<style>${css}</style>`;
});

if (html.includes("assets/")) throw new Error("uninlined asset reference remains");
writeFileSync(indexPath, html);
rmSync(join(dir, "assets"), { recursive: true, force: true });
const bytes = readFileSync(indexPath);
console.log(
  `dist-napplet/index.html: ${bytes.length} bytes, sha256 ${createHash("sha256").update(bytes).digest("hex")}`,
);
