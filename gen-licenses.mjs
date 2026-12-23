import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const root = process.cwd();

function licenseName(pkg) {
  const l = pkg.license;
  if (typeof l === "string") return l;
  if (l && typeof l.type === "string") return l.type;
  if (Array.isArray(pkg.licenses))
    return pkg.licenses.map((x) => (typeof x === "string" ? x : x.type)).join(" OR ");
  return "unknown";
}

function licenseText(dir) {
  const found = ["LICENSE", "LICENSE.md", "LICENSE.txt", "LICENCE", "LICENCE.md"]
    .map((name) => join(dir, name))
    .find((p) => existsSync(p));
  return found ? readFileSync(found, "utf-8") : "";
}

function collect(seeds) {
  const seen = new Map();
  const visit = (name) => {
    if (seen.has(name)) return;
    const dir = join(root, "node_modules", name);
    const pkgPath = join(dir, "package.json");
    if (!existsSync(pkgPath)) return;
    const pkg = JSON.parse(readFileSync(pkgPath, "utf-8"));
    seen.set(name, {
      name: pkg.name ?? name,
      version: pkg.version ?? "",
      license: licenseName(pkg),
      text: licenseText(dir) || licenseName(pkg),
    });
    Object.keys(pkg.dependencies ?? {}).forEach(visit);
  };
  seeds.forEach(visit);
  return [...seen.values()].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}

function writeLicenses(outPath, typeImport, list) {
  const out = `import type { HostLicense } from "${typeImport}";

export const licenses: HostLicense[] = ${JSON.stringify(list, null, 2)};
`;
  writeFileSync(outPath, out);
  console.log(`licenses: ${list.length} packages -> ${outPath}`);
  return outPath;
}

const viewerSeeds = ["nostr-tools", "@ui-sdk/web", "@ui-sdk/core"];
const outPaths = [
  writeLicenses(join(root, "src/viewer/licenses.generated.ts"), "./runtime", collect(viewerSeeds)),
  writeLicenses(
    join(root, "src/host/licenses.generated.ts"),
    "../viewer/runtime",
    collect([...viewerSeeds, "qrcode-generator", "nosskey-iframe"]),
  ),
];
const vp = join(root, "node_modules", ".bin", "vp");
if (existsSync(vp)) execFileSync(vp, ["check", "--fix", ...outPaths], { stdio: "inherit" });
