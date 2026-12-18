import { existsSync, readFileSync } from "node:fs";

const path = process.argv[2] ?? ".mutator/report/mutation.json";
if (!existsSync(path)) {
  console.log("## Mutation\n\nNo mutation report was produced.\n");
  process.exit(0);
}
const data = JSON.parse(readFileSync(path, "utf8"));
const mutants = Array.isArray(data)
  ? data
  : Array.isArray(data.mutants)
    ? data.mutants
    : Object.entries(data.files ?? {}).flatMap(([file, f]) =>
        (f.mutants ?? []).map((m) => ({ file, ...m })),
      );
const counts = {};
for (const m of mutants) counts[m.status ?? "Unknown"] = (counts[m.status ?? "Unknown"] ?? 0) + 1;
const undetected = mutants.filter((m) => m.status === "Survived" || m.status === "NoCoverage");
const loc = (m) => {
  const file = m.file ?? m.path ?? m.filePath ?? "?";
  const line = m.location?.start?.line ?? m.line ?? "?";
  return `${file}:${line}`;
};
console.log("## Mutation\n");
console.log(`| Status | Count |\n| --- | ---: |`);
for (const [s, n] of Object.entries(counts).sort()) console.log(`| ${s} | ${n} |`);
console.log(`\nUndetected: **${undetected.length}**\n`);
for (const m of undetected.slice(0, 50)) {
  const desc = String(m.description ?? m.mutatorName ?? m.id ?? "").replaceAll("|", "\\|");
  console.log(`- \`${loc(m)}\` ${m.status} ${desc}`);
}
if (undetected.length > 50) console.log(`- …and ${undetected.length - 50} more (see artifact)`);
