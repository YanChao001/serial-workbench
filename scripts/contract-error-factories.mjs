import ts from "typescript";

const parameters = new Map([
  ["required", "missingProperty"],
  ["type", "type"],
  ["additionalProperties", "additionalProperty"],
  ["const", "allowedValue"],
]);
const factory = (keyword) => `__swbError_${keyword}`;

function property(node, key) {
  if (
    ts.isPropertyAssignment(node) &&
    ts.isIdentifier(node.name) &&
    node.name.text === key
  )
    return node.initializer;
  if (
    ts.isShorthandPropertyAssignment(node) &&
    node.name.text === key &&
    !node.objectAssignmentInitializer
  )
    return node.name;
}

// 仅匹配 Ajv 生成的完整诊断对象。路径和参数仍在原位置按原顺序求值。
function diagnostic(object, file) {
  if (object.properties.length !== 4) return;
  const [a, b, c, d] = object.properties;
  const instance = property(a, "instancePath");
  const path = property(b, "schemaPath");
  const tag = property(c, "keyword");
  const params = property(d, "params");
  if (
    !instance ||
    !path ||
    !ts.isStringLiteral(path) ||
    !tag ||
    !ts.isStringLiteral(tag) ||
    !params ||
    !ts.isObjectLiteralExpression(params) ||
    params.properties.length !== 1
  )
    return;
  const keyword = tag.text;
  const key = parameters.get(keyword);
  const suffix = "/" + keyword;
  if (!key || !path.text.endsWith(suffix)) return;
  const value = property(params.properties[0], key);
  if (!value) return;
  const prefix = JSON.stringify(path.text.slice(0, -suffix.length));
  const call = `${factory(keyword)}((${instance.getText(file)}), ${prefix}, (${value.getText(file)}))`;
  return { keyword, call };
}

function declaration(keyword) {
  return `function ${factory(keyword)}(instancePath, prefix, value) {
    return { instancePath, schemaPath: prefix + "/${keyword}", keyword: "${keyword}", params: { ${parameters.get(keyword)}: value } };
  }`;
}

const helpers = new Map(
  [...parameters.keys()].map((keyword) => [
    factory(keyword),
    declaration(keyword),
  ]),
);
helpers.set(
  "__swbAppend",
  `function __swbAppend(errors, entry) {
  if (errors === null) return [entry];
  errors.push(entry);
  return errors;
}`,
);
helpers.set(
  "__swbMerge",
  `function __swbMerge(errors, added) {
  return errors === null ? added : errors.concat(added);
}`,
);
helpers.set(
  "__swbChild",
  `function __swbChild(instancePath, parentData, parentDataProperty, rootData) {
  return { instancePath, parentData, parentDataProperty, rootData };
}`,
);

// 只替换 esbuild 输出中完整的语法节点。模板、字段或转义有变时保留原实现。
function fragment(node, file) {
  if (
    ts.isVariableDeclaration(node) &&
    ts.isIdentifier(node.name) &&
    /^err\d+$/.test(node.name.text) &&
    node.initializer &&
    ts.isObjectLiteralExpression(node.initializer)
  ) {
    const match = diagnostic(node.initializer, file);
    if (match)
      return {
        target: node.initializer,
        name: factory(match.keyword),
        call: match.call,
      };
  }
  if (ts.isIfStatement(node) && node.elseStatement) {
    const match =
      /^if \(vErrors === null\) \{\s+vErrors = \[(err\d+)\];\s+\} else \{\s+vErrors\.push\(\1\);\s+\}$/.exec(
        node.getText(file),
      );
    if (match)
      return {
        target: node,
        name: "__swbAppend",
        call: `vErrors = __swbAppend(vErrors, ${match[1]});`,
      };
  }
  if (ts.isExpressionStatement(node)) {
    const match =
      /^vErrors = vErrors === null \? (validate\d+\.errors) : vErrors\.concat\(\1\);$/.exec(
        node.getText(file),
      );
    if (match)
      return {
        target: node,
        name: "__swbMerge",
        call: `vErrors = __swbMerge(vErrors, ${match[1]});`,
      };
  }
  if (
    ts.isCallExpression(node) &&
    ts.isIdentifier(node.expression) &&
    /^validate\d+$/.test(node.expression.text) &&
    node.arguments.length === 2
  ) {
    const target = node.arguments[1];
    if (!ts.isObjectLiteralExpression(target) || target.properties.length !== 4)
      return;
    // 路径由 Ajv 在原位置计算，保留转义、数组索引和父级参数的求值顺序。
    const args = [
      "instancePath",
      "parentData",
      "parentDataProperty",
      "rootData",
    ].map((name, index) => property(target.properties[index], name));
    if (args.every(Boolean))
      return {
        target,
        name: "__swbChild",
        call: `__swbChild(${args.map((arg) => "(" + arg.getText(file) + ")").join(", ")})`,
      };
  }
}

/** 共享 Host 诊断、错误列表与字段上下文。保留校验分支、调用次序和错误计数。 */
export function shareHostValidationErrors(source) {
  const file = ts.createSourceFile(
    "validators.mjs",
    source,
    ts.ScriptTarget.Latest,
    false,
    ts.ScriptKind.JS,
  );
  if (file.parseDiagnostics.length) return source;
  const used = new Set();
  const parts = [];
  let end = 0;
  let collision = false;

  function visit(node) {
    if (ts.isIdentifier(node) && helpers.has(node.text)) collision = true;
    if (node.pos >= end) {
      const match = fragment(node, file);
      if (match) {
        parts.push(source.slice(end, match.target.getStart(file)), match.call);
        end = match.target.end;
        used.add(match.name);
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(file);
  if (collision || !used.size) return source;
  return (
    parts.join("") +
    source.slice(end) +
    "\n" +
    [...used].map((name) => helpers.get(name)).join("\n") +
    "\n"
  );
}
