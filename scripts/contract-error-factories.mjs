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

/** 不改校验条件、错误累积和导出，仅共享常见错误的构造函数。 */
export function shareHostValidationErrors(source) {
  const file = ts.createSourceFile(
    "validators.mjs",
    source,
    ts.ScriptTarget.Latest,
    false,
    ts.ScriptKind.JS,
  );
  if (file.parseDiagnostics.length) return source;
  const names = new Set([...parameters.keys()].map(factory));
  const used = new Set();
  const parts = [];
  let end = 0;
  let collision = false;

  function visit(node) {
    if (ts.isIdentifier(node) && names.has(node.text)) collision = true;
    if (
      node.pos >= end &&
      ts.isVariableDeclaration(node) &&
      ts.isIdentifier(node.name) &&
      /^err\d+$/.test(node.name.text) &&
      node.initializer &&
      ts.isObjectLiteralExpression(node.initializer)
    ) {
      const match = diagnostic(node.initializer, file);
      if (match) {
        parts.push(
          source.slice(end, node.initializer.getStart(file)),
          match.call,
        );
        end = node.initializer.end;
        used.add(match.keyword);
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
    [...used].map(declaration).join("\n") +
    "\n"
  );
}
