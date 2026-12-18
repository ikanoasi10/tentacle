import { definePlugin, defineRule } from "vite-plus/lint/plugins";

const COMPARISON_OPERATORS = new Set(["===", "!==", "==", "!=", "<", ">", "<=", ">="]);

function unwrap(node) {
  if (
    node?.type === "TSAsExpression" ||
    node?.type === "TSNonNullExpression" ||
    node?.type === "TSSatisfiesExpression" ||
    node?.type === "ChainExpression"
  ) {
    return unwrap(node.expression);
  }
  if (node?.type === "UnaryExpression" && node.operator === "+") {
    return unwrap(node.argument);
  }
  if (
    node?.type === "LogicalExpression" &&
    node.operator === "??" &&
    node.right?.type === "Literal"
  ) {
    return unwrap(node.left);
  }
  return node;
}

function memberPath(node) {
  const unwrapped = unwrap(node);
  if (unwrapped?.type === "ThisExpression") return "this";
  if (unwrapped?.type === "Identifier") return unwrapped.name;
  if (unwrapped?.type !== "MemberExpression") return null;
  const property = unwrapped.computed
    ? unwrapped.property?.type === "Literal" && typeof unwrapped.property.value === "string"
      ? unwrapped.property.value
      : null
    : unwrapped.property?.type === "Identifier"
      ? unwrapped.property.name
      : null;
  if (property === null) return null;
  const object = memberPath(unwrapped.object);
  return object === null ? null : `${object}.${property}`;
}

function resolveAlias(path, env) {
  if (path === null) return null;
  const [root, ...rest] = path.split(".");
  const alias = env.get(`@${root}`)?.source;
  return alias ? [alias, ...rest].join(".") : path;
}

function generationPath(node, env) {
  const path = resolveAlias(memberPath(node), env);
  if (path === null || !path.includes(".")) return null;
  return /generation$/i.test(path) ? path : null;
}

function captureSource(init, env) {
  const unwrapped = unwrap(init);
  if (unwrapped?.type === "UpdateExpression") {
    return generationPath(unwrapped.argument, env);
  }
  if (unwrapped?.type === "Identifier") {
    return env.get(unwrapped.name)?.source ?? null;
  }
  return generationPath(unwrapped, env);
}

function patternNames(pattern) {
  if (!pattern) return [];
  if (pattern.type === "Identifier") return [pattern.name];
  if (pattern.type === "AssignmentPattern") return patternNames(pattern.left);
  if (pattern.type === "RestElement") return patternNames(pattern.argument);
  if (pattern.type === "ObjectPattern") {
    return pattern.properties.flatMap((prop) =>
      patternNames(prop.type === "RestElement" ? prop : prop.value),
    );
  }
  if (pattern.type === "ArrayPattern") {
    return pattern.elements.flatMap((el) => patternNames(el));
  }
  return [];
}

function withoutShadowed(env, names) {
  const next = new Map(env);
  names.forEach((name) => {
    next.delete(name);
    next.delete(`@${name}`);
    [...next.entries()].forEach(([key, capture]) => {
      if (capture.source.split(".")[0] === name) next.delete(key);
    });
  });
  return next;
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
      const left = unwrap(node.left);
      const right = unwrap(node.right);
      if (
        left.type === "Identifier" &&
        right.type === "Identifier" &&
        left.name === right.name &&
        (node.operator === "===" || node.operator === "!==")
      ) {
        return;
      }
      const sides = [
        [left, right],
        [right, left],
      ].filter(([side]) => side.type === "Identifier" && env.has(side.name));
      if (sides.length === 0) return;
      if (node.operator !== "===" && node.operator !== "!==") {
        context.report({ node, messageId: "operator" });
        return;
      }
      if (sides.length === 2) {
        const [a, b] = sides.map(([side]) => env.get(side.name));
        const staleThis = [a, b].some(
          (capture) => capture.source.startsWith("this.") && capture.thisDepth !== thisDepth,
        );
        if (a.source !== b.source || staleThis) {
          context.report({
            node,
            messageId: "mismatched",
            data: { source: a.source },
          });
        }
        return;
      }
      const [[side, other]] = sides;
      const capture = env.get(side.name);
      const otherPath = resolveAlias(memberPath(other), env);
      const sameThis = !capture.source.startsWith("this.") || capture.thisDepth === thisDepth;
      if (otherPath !== capture.source || !sameThis) {
        context.report({
          node,
          messageId: "mismatched",
          data: { source: capture.source },
        });
      }
    };

    const walk = (node, env, thisDepth) => {
      if (!node || typeof node.type !== "string") return env;
      if (node.type === "Program") {
        return node.body.reduce((current, statement) => walk(statement, current, thisDepth), env);
      }
      if (node.type === "BlockStatement") {
        node.body.reduce((current, statement) => walk(statement, current, thisDepth), env);
        return env;
      }
      if (node.type === "VariableDeclaration") {
        return node.declarations.reduce(
          (current, declaration) => walk(declaration, current, thisDepth),
          env,
        );
      }
      if (node.type === "VariableDeclarator") {
        walk(node.init, env, thisDepth);
        const names = patternNames(node.id);
        const next = withoutShadowed(env, names);
        if (node.id.type === "Identifier") {
          const source = captureSource(node.init, env);
          if (source !== null) {
            next.set(node.id.name, { source, thisDepth });
          } else {
            const alias = resolveAlias(memberPath(node.init), env);
            if (alias !== null && (alias === "this" || alias.includes("."))) {
              next.set(`@${node.id.name}`, { source: alias, thisDepth });
            }
          }
          return next;
        }
        if (node.id.type === "ObjectPattern") {
          const base = resolveAlias(memberPath(node.init), env);
          if (base !== null) {
            node.id.properties.forEach((prop) => {
              if (prop.type !== "Property" || prop.value.type !== "Identifier") {
                return;
              }
              const key = prop.key.type === "Identifier" ? prop.key.name : prop.key.value;
              const source = `${base}.${key}`;
              if (/generation$/i.test(source)) {
                next.set(prop.value.name, { source, thisDepth });
              }
            });
          }
        }
        return next;
      }
      if (node.type === "ExpressionStatement") {
        const expr = node.expression;
        walk(expr, env, thisDepth);
        if (
          expr.type === "AssignmentExpression" &&
          expr.operator === "=" &&
          expr.left.type === "Identifier"
        ) {
          const next = withoutShadowed(env, [expr.left.name]);
          const source = captureSource(expr.right, env);
          if (source !== null) {
            next.set(expr.left.name, { source, thisDepth });
          }
          return next;
        }
        return env;
      }
      if (
        node.type === "ForStatement" ||
        node.type === "ForInStatement" ||
        node.type === "ForOfStatement"
      ) {
        const inner = node.init ? walk(node.init, env, thisDepth) : env;
        [node.test, node.update, node.right, node.body].forEach((child) => {
          if (child) walk(child, inner, thisDepth);
        });
        return env;
      }
      if (
        node.type === "FunctionDeclaration" ||
        node.type === "FunctionExpression" ||
        node.type === "ArrowFunctionExpression"
      ) {
        const names = node.params.flatMap((param) => patternNames(param));
        const inner = withoutShadowed(env, names);
        const depth = node.type === "ArrowFunctionExpression" ? thisDepth : thisDepth + 1;
        node.params.forEach((param) => {
          if (param.type === "AssignmentPattern") {
            walk(param.right, inner, depth);
            if (param.left.type === "Identifier") {
              const source = captureSource(param.right, env);
              if (source !== null) {
                inner.set(param.left.name, { source, thisDepth: depth });
              }
            }
          }
        });
        walk(node.body, inner, depth);
        return env;
      }
      if (node.type === "CatchClause") {
        const inner = withoutShadowed(env, patternNames(node.param));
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
