import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const root = process.cwd();
const seeds = ["nostr-tools", "@ui-sdk/web", "@ui-sdk/core"];
const seen = new Map();

function licenseName(pkg) {
  const l = pkg.license;
  if (typeof l === "string") return l;
  if (l && typeof l.type === "string") return l.type;
  if (Array.isArray(pkg.licenses))
    return pkg.licenses.map((x) => (typeof x === "string" ? x : x.type)).join(" OR ");
  return "unknown";
}

function licenseText(dir) {
  for (const name of ["LICENSE", "LICENSE.md", "LICENSE.txt", "LICENCE", "LICENCE.md"]) {
    const p = join(dir, name);
    if (existsSync(p)) return readFileSync(p, "utf-8");
  }
  return "";
}

function visit(name) {
  if (seen.has(name)) return;
  const dir = join(root, "node_modules", name);
  const pkgPath = join(dir, "package.json");
  if (!existsSync(pkgPath)) return;
  const pkg = JSON.parse(readFileSync(pkgPath, "utf-8"));
  seen.set(name, {
    name: pkg.name ?? name,
    version: pkg.version ?? "",
    license: licenseName(pkg),
    text: licenseText(dir),
  });
  for (const dep of Object.keys(pkg.dependencies ?? {})) visit(dep);
}

for (const seed of seeds) visit(seed);

const list = [...seen.values()].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
const out = `import type { HostLicense } from "./flavor";

export const licenses: HostLicense[] = ${JSON.stringify(list, null, 2)};
`;
const outPath = join(root, "src/viewer/licenses.generated.ts");
writeFileSync(outPath, out);
console.log(`licenses: ${list.length} packages`);
const vp = join(root, "node_modules", ".bin", "vp");
if (existsSync(vp)) execFileSync(vp, ["check", "--fix", outPath], { stdio: "inherit" });
