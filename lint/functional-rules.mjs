import { definePlugin, defineRule } from "vite-plus/lint/plugins";

const noLet = defineRule({
  meta: {
    messages: {
      unexpected: "Unexpected let, use const instead.",
    },
  },
  create(context) {
    return {
      VariableDeclaration(node) {
        if (node.kind === "let") {
          context.report({ node, messageId: "unexpected" });
        }
      },
    };
  },
});

const noLoopStatements = defineRule({
  meta: {
    messages: {
      unexpected: "Unexpected loop, use map or reduce instead.",
    },
  },
  create(context) {
    const report = (node) => context.report({ node, messageId: "unexpected" });
    return {
      ForStatement: report,
      ForInStatement: report,
      ForOfStatement: report,
      WhileStatement: report,
      DoWhileStatement: report,
    };
  },
});

export default definePlugin({
  meta: { name: "functional" },
  rules: {
    "no-let": noLet,
    "no-loop-statements": noLoopStatements,
  },
});
