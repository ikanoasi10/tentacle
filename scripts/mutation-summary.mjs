import { existsSync, readFileSync } from "node:fs";

const path = process.argv[2] ?? ".mutator/report/mutation.json";
const warn = (msg) => console.log(`## Mutation\n\n${msg}\n`);
if (!existsSync(path)) {
  warn("No mutation report was produced.");
  process.exit(0);
}
const data = (() => {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return null;
  }
})();
if (data === null) {
  warn("Mutation report could not be parsed; see the artifact.");
  process.exit(0);
}
if (!data || typeof data !== "object" || !data.files || typeof data.files !== "object") {
  warn("Mutation report has an unexpected format; see the artifact.");
  process.exit(0);
}
const mutants = Object.entries(data.files).flatMap(([file, f]) =>
  (f.mutants ?? []).map((m) => ({ file, ...m })),
);
if (mutants.length === 0) {
  warn("Mutation report contains no mutants; see the artifact.");
  process.exit(0);
}
const counts = mutants.reduce((acc, m) => {
  const s = m.status ?? "Unknown";
  return { ...acc, [s]: (acc[s] ?? 0) + 1 };
}, {});
const undetected = mutants.filter((m) => m.status === "Survived" || m.status === "NoCoverage");
const pending = counts.Pending ?? 0;
const loc = (m) =>
  `${m.file}:${m.location?.start?.line ?? "?"}:${m.location?.start?.column ?? "?"}`;
console.log("## Mutation\n");
console.log("| Status | Count |\n| --- | ---: |");
Object.entries(counts)
  .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
  .forEach(([s, n]) => console.log(`| ${s} | ${n} |`));
console.log(
  `\nUndetected: **${undetected.length}**${pending ? ` (Pending, not run: ${pending})` : ""}\n`,
);
undetected.slice(0, 50).forEach((m) => {
  const desc = `${m.mutatorName ?? ""} -> ${m.replacement ?? ""}`.replaceAll("|", "\\|");
  console.log(`- \`${loc(m)}\` ${m.status} ${desc}`);
});
if (undetected.length > 50) console.log(`- …and ${undetected.length - 50} more (see artifact)`);
