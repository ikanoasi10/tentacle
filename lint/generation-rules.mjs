import { definePlugin, defineRule } from "vite-plus/lint/plugins";

const COMPARISON_OPERATORS = new Set(["===", "!==", "==", "!=", "<", ">", "<=", ">="]);

function memberPath(node) {
  if (node?.type === "ThisExpression") return "this";
  if (node?.type === "Identifier") return node.name;
  if (node?.type !== "MemberExpression" || node.computed) return null;
  if (node.property?.type !== "Identifier") return null;
  const object = memberPath(node.object);
  return object === null ? null : `${object}.${node.property.name}`;
}

function generationPath(node) {
  const path = memberPath(node);
  if (path === null || !path.includes(".")) return null;
  return /generation$/i.test(path) ? path : null;
}

function capturePath(init) {
  if (init?.type === "UpdateExpression") return generationPath(init.argument);
  return generationPath(init);
}

function paramNames(params) {
  return params.flatMap((param) => {
    if (param.type === "Identifier") return [param.name];
    if (param.type === "AssignmentPattern") return paramNames([param.left]);
    if (param.type === "RestElement") return paramNames([param.argument]);
    if (param.type === "ObjectPattern") {
      return param.properties.flatMap((prop) =>
        paramNames([prop.type === "RestElement" ? prop : prop.value]),
      );
    }
    if (param.type === "ArrayPattern") {
      return param.elements.flatMap((el) => (el ? paramNames([el]) : []));
    }
    return [];
  });
}

const consistentComparison = defineRule({
  meta: {
    messages: {
      mismatched:
        "Compare a captured generation only with the counter it was captured from ({{source}}).",
      operator: "Compare a captured generation with === or !== only.",
    },
  },
  create(context) {
    const checkComparison = (node, env, thisDepth) => {
      if (!COMPARISON_OPERATORS.has(node.operator)) return;
      const sides = [
        [node.left, node.right],
        [node.right, node.left],
      ];
      sides.forEach(([side, other]) => {
        if (side.type !== "Identifier") return;
        const capture = env.get(side.name);
        if (!capture) return;
        if (node.operator !== "===" && node.operator !== "!==") {
          context.report({ node, messageId: "operator" });
          return;
        }
        const otherPath = memberPath(other);
        const sameThis = !capture.source.startsWith("this.") || capture.thisDepth === thisDepth;
        if (otherPath !== capture.source || !sameThis) {
          context.report({
            node,
            messageId: "mismatched",
            data: { source: capture.source },
          });
        }
      });
    };

    const walk = (node, env, thisDepth) => {
      if (!node || typeof node.type !== "string") return env;
      if (node.type === "Program" || node.type === "BlockStatement") {
        return node.body.reduce((current, statement) => walk(statement, current, thisDepth), env);
      }
      if (node.type === "VariableDeclaration") {
        return node.declarations.reduce(
          (current, declaration) => walk(declaration, current, thisDepth),
          env,
        );
      }
      if (node.type === "VariableDeclarator") {
        walk(node.init, env, thisDepth);
        const source = node.id.type === "Identifier" ? capturePath(node.init) : null;
        if (source === null) return env;
        return new Map(env).set(node.id.name, { source, thisDepth });
      }
      if (node.type === "FunctionDeclaration" || node.type === "FunctionExpression") {
        const inner = new Map(env);
        paramNames(node.params).forEach((name) => inner.delete(name));
        walk(node.body, inner, thisDepth + 1);
        return env;
      }
      if (node.type === "ArrowFunctionExpression") {
        const inner = new Map(env);
        paramNames(node.params).forEach((name) => inner.delete(name));
        walk(node.body, inner, thisDepth);
        return env;
      }
      if (node.type === "BinaryExpression") {
        checkComparison(node, env, thisDepth);
      }
      Object.entries(node).forEach(([key, value]) => {
        if (key === "parent" || key === "loc" || key === "range") return;
        if (Array.isArray(value)) {
          value.forEach((child) => walk(child, env, thisDepth));
        } else {
          walk(value, env, thisDepth);
        }
      });
      return env;
    };

    return {
      Program(node) {
        walk(node, new Map(), 0);
      },
    };
  },
});

export default definePlugin({
  meta: { name: "generation" },
  rules: {
    "consistent-comparison": consistentComparison,
  },
});
