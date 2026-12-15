import { readFileSync, existsSync } from "node:fs";

const accepted = JSON.parse(readFileSync("mutator.accepted.json", "utf8"));
const entries = Object.entries(accepted);
const parsed = entries.map(([id, entry]) => ({
  id,
  where: entry.where ?? "",
  match: /^(src\/[^:]+):(\d+):(\d+) /.exec(entry.where ?? ""),
}));
const errors = parsed.flatMap(({ id, where, match }) =>
  !match
    ? [`${id}: cannot parse where: ${where}`]
    : !existsSync(match[1])
      ? [`${id}: missing file ${match[1]}`]
      : [],
);
const warnings = parsed.flatMap(({ id, match }) => {
  if (!match || !existsSync(match[1])) return [];
  const lines = readFileSync(match[1], "utf8").split("\n");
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
[...warnings, ...duplicateWarnings].forEach((warning) => console.warn(warning));
if (errors.length) {
  console.error(errors.join("\n"));
  process.exit(1);
}
console.log(
  `accepted: ${entries.length} entries, all locations exist, ${warnings.length + duplicateWarnings.length} drift warnings`,
);
