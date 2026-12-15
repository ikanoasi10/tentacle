import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const root = new URL("../", import.meta.url);
const read = (name) => readFileSync(new URL(name, root), "utf8");
const accepted = JSON.parse(read("mutator.accepted.json"));
const baseline = JSON.parse(read("scripts/check-accepted.baseline.json"));
const entries = Object.entries(accepted);
const parsed = entries.map(([id, entry]) => ({
  id,
  where: entry.where ?? "",
  match: /^(src\/[^:]+):(\d+):(\d+) /.exec(entry.where ?? ""),
}));
const errors = parsed.flatMap(({ id, where, match }) =>
  !match
    ? [`${id}: cannot parse where: ${where}`]
    : !existsSync(fileURLToPath(new URL(match[1], root)))
      ? [`${id}: missing file ${match[1]}`]
      : [],
);
const warnings = parsed.flatMap(({ id, match }) => {
  if (!match || !existsSync(fileURLToPath(new URL(match[1], root)))) return [];
  const lines = read(match[1]).split("\n");
  const line = Number(match[2]);
  return line < 1 || line > lines.length || lines[line - 1].trim() === ""
    ? [`${id}: ${match[1]}:${line} may have drifted (blank or out of range)`]
    : [];
});
const duplicateWarnings = parsed.flatMap(({ id, where }, index) =>
  parsed.slice(0, index).some((prev) => prev.where === where)
    ? [`${id}: duplicate where: ${where}`]
    : [],
);
const current = [...warnings, ...duplicateWarnings].sort();
const known = new Set(baseline);
const fresh = current.filter((warning) => !known.has(warning));
const stale = baseline.filter((warning) => !current.includes(warning));
if (errors.length || fresh.length || stale.length) {
  if (errors.length) console.error(errors.join("\n"));
  if (fresh.length) console.error(`new warnings:\n${fresh.join("\n")}`);
  if (stale.length) console.error(`baseline warnings gone, remove them:\n${stale.join("\n")}`);
  process.exit(1);
}
console.log(
  `accepted: ${entries.length} entries, all locations exist, ${current.length} known drift warnings`,
);
