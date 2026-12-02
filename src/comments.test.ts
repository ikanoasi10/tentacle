import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const MARKER = "// allow-comment";

const POLICY =
  "Comment policy: comments are banned by default (AI-slop guard). " +
  "Keep one only when it states a present-tense why-don't principle — why an " +
  "alternative is deliberately not taken. Never restate what the code says, " +
  "never record project history. A kept comment needs a `// allow-comment` " +
  "marker line directly above it. Offending comments:";

function blankStrings(src: string): string {
  const chars = src.split("");
  type Mode = "code" | "single" | "double" | "template" | "lineComment" | "blockComment";
  let mode: Mode = "code";
  let braceDepth = 0;
  const templateDepths: number[] = [];
  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i];
    const next = chars[i + 1] ?? "";
    if (mode === "lineComment") {
      if (ch === "\n") mode = "code";
      continue;
    }
    if (mode === "blockComment") {
      if (ch === "*" && next === "/") {
        i++;
        mode = "code";
      }
      continue;
    }
    if (mode === "code") {
      if (ch === "/" && next === "/") {
        mode = "lineComment";
        i++;
        continue;
      }
      if (ch === "/" && next === "*") {
        mode = "blockComment";
        i++;
        continue;
      }
      if (ch === "'") mode = "single";
      else if (ch === '"') mode = "double";
      else if (ch === "`") mode = "template";
      else if (ch === "{") braceDepth++;
      else if (ch === "}") {
        if (templateDepths.length && braceDepth === templateDepths[templateDepths.length - 1]) {
          templateDepths.pop();
          chars[i] = " ";
          mode = "template";
        } else braceDepth--;
      }
      continue;
    }
    if (mode === "single" || mode === "double") {
      const quote = mode === "single" ? "'" : '"';
      if (ch === "\\") {
        chars[i] = " ";
        if (i + 1 < chars.length) chars[i + 1] = " ";
        i++;
        continue;
      }
      if (ch === quote) mode = "code";
      else chars[i] = " ";
      continue;
    }
    if (ch === "\\") {
      chars[i] = " ";
      if (i + 1 < chars.length) chars[i + 1] = " ";
      i++;
      continue;
    }
    if (ch === "`") {
      mode = "code";
      continue;
    }
    if (ch === "$" && next === "{") {
      templateDepths.push(braceDepth + 1);
      braceDepth++;
      chars[i] = " ";
      chars[i + 1] = " ";
      i++;
      mode = "code";
      continue;
    }
    chars[i] = " ";
  }
  return chars.join("");
}

export function unapprovedComments(src: string): string[] {
  const lines = blankStrings(src).split("\n");
  const bad: string[] = [];
  let inBlock = false;
  let inLineRun = false;
  lines.forEach((line, idx) => {
    const trimmed = line.trim();
    if (inBlock) {
      if (line.includes("*/")) inBlock = false;
      return;
    }
    if (trimmed === MARKER) {
      inLineRun = false;
      return;
    }
    const startsLine = trimmed.startsWith("//");
    const startsBlock = trimmed.startsWith("/*");
    if (startsLine && inLineRun) return;
    if (startsLine || startsBlock) {
      const prev = (lines[idx - 1] ?? "").trim();
      if (prev !== MARKER) bad.push(`${idx + 1}: ${trimmed.slice(0, 60)}`);
      inLineRun = startsLine;
      if (startsBlock && !line.includes("*/")) inBlock = true;
      return;
    }
    inLineRun = false;
    if (/\/\/|\/\*/.test(line)) bad.push(`${idx + 1}: ${trimmed.slice(0, 60)}`);
  });
  return bad;
}

describe("comment policy", () => {
  it("flags a comment with no marker", () => {
    expect(unapprovedComments("// stray\nconst x = 1;\n")).toHaveLength(1);
  });
  it("accepts a comment directly under a marker", () => {
    expect(unapprovedComments("// allow-comment\n// kept\nconst x = 1;\n")).toEqual([]);
  });
  it("ignores comment-like text inside strings", () => {
    expect(unapprovedComments('const u = "wss://relay.example.com";\n')).toEqual([]);
  });
  it("is not confused by apostrophes inside comments", () => {
    const src = "// allow-comment\n// the user's choice\nconst x = 1;\n// stray\n";
    expect(unapprovedComments(src)).toHaveLength(1);
  });
  for (const f of [
    "viewer/viewer.ts",
    "viewer/viewer.css.ts",
    "core/pool.ts",
    "core/aggregator.ts",
    "core/stores.ts",
    "core/query.ts",
    "viewer/settings.ts",
    "viewer/stage.ts",
    "viewer/theme.ts",
    "viewer/theme.view.ts",
    "viewer/panel.ts",
    "viewer/panel.view.ts",
    "viewer/nodes.view.ts",
    "viewer/shell.view.ts",
    "viewer/cards.ts",
    "viewer/cards.view.ts",
    "viewer/custom-theme.ts",
    "core/text.ts",
    "types.ts",
    "main.ts",
  ]) {
    it(`${f} has no comment without an allow-comment marker`, () => {
      const src = readFileSync(fileURLToPath(new URL(`./${f}`, import.meta.url)), "utf8");
      const bad = unapprovedComments(src);
      expect(bad, `${POLICY} ${bad.join("; ")}`).toEqual([]);
    });
  }
});
