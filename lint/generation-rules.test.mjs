import { describe, it } from "vitest";
import { RuleTester } from "vite-plus/lint/plugins-dev";

import plugin from "./generation-rules.mjs";

RuleTester.describe = describe;
RuleTester.it = it;

const tester = new RuleTester({
  languageOptions: { sourceType: "module" },
});

tester.run("consistent-comparison", plugin.rules["consistent-comparison"], {
  valid: [
    "class A { m() { const generation = this.generation; return generation !== this.generation; } }",
    "class A { m() { const generation = ++this.connectGeneration; return generation === this.connectGeneration; } }",
    "class A { m() { const generation = this.session.generation; const stale = () => generation !== this.session.generation; return stale(); } }",
    "function m(authState) { const generation = authState.generation; return generation === authState.generation; }",
    "class A { m(generation) { return generation !== this.session.generation; } }",
    "class A { m(cached) { return cached.generation === this.planGeneration; } }",
    "class A { m() { const g = this.aGeneration; { const g = 0; return g !== this.bGeneration; } } }",
    "class A { m(g) { { const g = this.aGeneration; } return g !== this.bGeneration; } }",
    'class A { m() { const g = this.bGeneration; return g !== this["bGeneration"]; } }',
    "class A { m() { const g = this.bGeneration; return g !== this?.bGeneration; } }",
    "class A { m() { const g = this.generation; return g === g; } }",
    "class A { m() { const g = this.generation; const h = g; return h !== this.generation; } }",
    "class A { m() { const { generation: g } = this; return g !== this.generation; } }",
    "class A { m() { const g = this.aGeneration; try { this.x(); } catch (g) { return g !== this.bGeneration; } } }",
    "class A { m() { const s = this.session; const g = s.generation; return g !== this.session.generation; } }",
    "class A { m() { const self = this; const g = self.generation; return g !== this.generation; } }",
  ],
  invalid: [
    {
      code: "class A { m() { const generation = this.importGeneration; return generation !== this.pubkeyGeneration; } }",
      errors: [{ messageId: "mismatched" }],
    },
    {
      code: "class A { m() { const generation = this.generation; return generation == this.generation; } }",
      errors: [{ messageId: "operator" }],
    },
    {
      code: "class A { m() { const generation = this.generation; return generation < this.generation; } }",
      errors: [{ messageId: "operator" }],
    },
    {
      code: "class A { m() { const generation = this.generation; return generation !== 0; } }",
      errors: [{ messageId: "mismatched" }],
    },
    {
      code: "class A { m() { const generation = this.generation; return function () { return generation !== this.generation; }; } }",
      errors: [{ messageId: "mismatched" }],
    },
    {
      code: "class A { m() { const g = this.aGeneration; const h = g; return h !== this.bGeneration; } }",
      errors: [{ messageId: "mismatched" }],
    },
    {
      code: "class A { m() { const a = this.aGeneration; const b = this.bGeneration; return a === b; } }",
      errors: [{ messageId: "mismatched" }],
    },
    {
      code: "class A { m(g = this.aGeneration) { return g !== this.bGeneration; } }",
      errors: [{ messageId: "mismatched" }],
    },
    {
      code: "class A { m() { const g = this.generation; return g < g; } }",
      errors: [{ messageId: "operator" }],
    },
  ],
});
