import ts from "typescript";

const parameters = new Map([
  ["required", "missingProperty"],
  ["type", "type"],
  ["additionalProperties", "additionalProperty"],
  ["const", "allowedValue"],
  ["enum", "allowedValues"],
  ["pattern", "pattern"],
  ["maxLength", "limit"],
  ["minLength", "limit"],
  ["maxItems", "limit"],
  ["minItems", "limit"],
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
function diagnostic(object) {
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
  const prefix = path.text.slice(0, -suffix.length);
  return { keyword, instance, prefix, value };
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
helpers.set(
  "__swbObject",
  `function __swbObject(data) {
  return data && typeof data == "object" && !Array.isArray(data);
}`,
);
helpers.set(
  "__swbPresent",
  `function __swbPresent(value, data, key) {
  return value !== void 0 && func0.call(data, key);
}`,
);
helpers.set(
  "__swbPrefix",
  `function __swbPrefix(prefix) {
  return typeof prefix === "number" ? "#/oneOf/" + prefix : prefix;
}`,
);

for (const keyword of parameters.keys()) {
  const name = factory(keyword);
  const add = "__swbAdd_" + keyword;
  const field = "__swbProperty_" + keyword;
  helpers.set(
    add,
    `function ${add}(errors, path, value, prefix = "#") {
    return __swbAppend(errors, ${name}(path, __swbPrefix(prefix), value));
  }`,
  );
  helpers.set(
    field,
    `function ${field}(errors, path, value, suffix, prefix = "#") {
    return __swbAppend(errors, ${name}(path + suffix, __swbPrefix(prefix) + "/properties" + suffix, value));
  }`,
  );
}

function appendedName(node, file) {
  if (!ts.isIfStatement(node) || !node.elseStatement) return;
  return /^if \(vErrors === null\) \{\s+vErrors = \[(err\d+)\];\s+\} else \{\s+vErrors\.push\(\1\);\s+\}$/.exec(
    node.getText(file),
  )?.[1];
}

// 只有完整的三句错误分支才能合并。带副作用的表达式仍在读取 vErrors 之前求值。
function appendedDiagnostic(block, file) {
  if (block.statements.length !== 3) return;
  const [statement, append, count] = block.statements;
  if (!ts.isVariableStatement(statement) || count.getText(file) !== "errors++;")
    return;
  const list = statement.declarationList;
  if (!(list.flags & ts.NodeFlags.Const) || list.declarations.length !== 1)
    return;
  const { name, initializer } = list.declarations[0];
  if (
    !ts.isIdentifier(name) ||
    !initializer ||
    !ts.isObjectLiteralExpression(initializer) ||
    appendedName(append, file) !== name.text
  )
    return;
  const match = diagnostic(initializer);
  if (!match) return;
  const { keyword, instance, prefix, value } = match;
  const literal =
    ts.isStringLiteral(value) ||
    ts.isNumericLiteral(value) ||
    [
      ts.SyntaxKind.TrueKeyword,
      ts.SyntaxKind.FalseKeyword,
      ts.SyntaxKind.NullKeyword,
    ].includes(value.kind);
  if (!literal && !(ts.isIdentifier(value) && /^key\d+$/.test(value.text)))
    return;
  let suffix;
  if (
    ts.isBinaryExpression(instance) &&
    instance.operatorToken.kind === ts.SyntaxKind.PlusToken &&
    ts.isIdentifier(instance.left) &&
    instance.left.text === "instancePath" &&
    ts.isStringLiteral(instance.right)
  ) {
    suffix = instance.right.text;
  } else if (!ts.isIdentifier(instance) || instance.text !== "instancePath")
    return;

  // 仅当分支号可逐字还原时传数字，保留前导零、符号和超界路径原文。
  const tail = literal && suffix && "/properties" + suffix;
  const field = tail && prefix.endsWith(tail);
  const base = field ? prefix.slice(0, -tail.length) : prefix;
  const branch = /^#\/oneOf\/(0|[1-9]\d*)$/.exec(base)?.[1];
  const numeric = branch !== undefined && Number.isSafeInteger(Number(branch));
  const shared = field && (base === "#" || numeric);
  const helper = shared ? "__swbProperty_" + keyword : "__swbAdd_" + keyword;
  const args = [
    shared ? "instancePath" : instance.getText(file),
    value.getText(file),
  ];
  if (shared) args.push(JSON.stringify(suffix));
  if (numeric) args.push(branch);
  else if (!shared && prefix !== "#") args.push(JSON.stringify(prefix));
  return {
    target: block,
    name: helper,
    dependencies: ["__swbAppend", "__swbPrefix", factory(keyword)],
    call: `{ vErrors = ${helper}(vErrors, ${args.join(", ")}); errors++; }`,
  };
}

// 只替换 esbuild 输出中完整的语法节点。模板、字段或转义有变时保留原实现。
function fragment(node, file) {
  if (ts.isBlock(node)) return appendedDiagnostic(node, file);
  if (
    ts.isVariableDeclaration(node) &&
    ts.isIdentifier(node.name) &&
    /^err\d+$/.test(node.name.text) &&
    node.initializer &&
    ts.isObjectLiteralExpression(node.initializer)
  ) {
    const match = diagnostic(node.initializer);
    if (match) {
      const { keyword, instance, prefix, value } = match;
      const name = factory(keyword);
      return {
        target: node.initializer,
        name,
        call: `${name}((${instance.getText(file)}), ${JSON.stringify(prefix)}, (${value.getText(file)}))`,
      };
    }
  }
  const appended = appendedName(node, file);
  if (appended)
    return {
      target: node,
      name: "__swbAppend",
      call: `vErrors = __swbAppend(vErrors, ${appended});`,
    };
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

// 只接受可直接移除的静态数据，忽略计算属性、展开、访问器和原型设置。
function staticData(node) {
  if (ts.isObjectLiteralExpression(node))
    return node.properties.every(
      (field) =>
        ts.isPropertyAssignment(field) &&
        (ts.isIdentifier(field.name) || ts.isStringLiteral(field.name)) &&
        field.name.text !== "__proto__" &&
        staticData(field.initializer),
    );
  if (ts.isArrayLiteralExpression(node)) return node.elements.every(staticData);
  return (
    ts.isStringLiteral(node) ||
    ts.isNumericLiteral(node) ||
    node.kind === ts.SyntaxKind.TrueKeyword ||
    node.kind === ts.SyntaxKind.FalseKeyword ||
    node.kind === ts.SyntaxKind.NullKeyword ||
    (ts.isPrefixUnaryExpression(node) &&
      node.operator === ts.SyntaxKind.MinusToken &&
      ts.isNumericLiteral(node.operand))
  );
}

// Ajv 对宽对象用 func0.call(schemaN.properties, keyN) 检查额外属性。
// 同一遍遍历核对引用和内建对象。Object、Array 或 func0 有同名绑定时保留原表和检查。
function propertyTables(file) {
  const tables = new Map();
  const allowed = new WeakSet();
  let own;
  for (const statement of file.statements) {
    if (!ts.isVariableStatement(statement) || statement.modifiers?.length)
      continue;
    const { declarations } = statement.declarationList;
    if (declarations.length !== 1) continue;
    const { name, initializer } = declarations[0];
    if (!ts.isIdentifier(name) || !initializer) continue;
    if (
      name.text === "func0" &&
      initializer.getText(file) === "Object.prototype.hasOwnProperty"
    )
      own = name;
    if (
      /^schema\d+$/.test(name.text) &&
      ts.isObjectLiteralExpression(initializer)
    )
      tables.set(name.text, { name, initializer, used: false });
  }

  function observe(node) {
    if (!own) return;
    if (
      ts.isPropertyAccessExpression(node) &&
      ts.isIdentifier(node.expression) &&
      (node.expression.text === "Object" || node.expression.text === "Array")
    )
      allowed.add(node.expression);
    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      ts.isIdentifier(node.expression.expression) &&
      node.expression.expression.text === "func0" &&
      node.expression.name.text === "call"
    ) {
      allowed.add(node.expression.expression);
      const [table, key] = node.arguments;
      if (
        node.arguments.length === 2 &&
        ts.isIdentifier(key) &&
        /^key\d+$/.test(key.text) &&
        ts.isPropertyAccessExpression(table) &&
        table.name.text === "properties" &&
        ts.isIdentifier(table.expression)
      ) {
        const row = tables.get(table.expression.text);
        if (row) {
          allowed.add(table.expression);
          row.used = true;
        }
      }
    }
    if (!ts.isIdentifier(node) || allowed.has(node)) return;
    if (
      node.text === "Object" ||
      node.text === "Array" ||
      (node.text === "func0" && node !== own)
    )
      own = undefined;
    const row = tables.get(node.text);
    if (row && node !== row.name) tables.delete(node.text);
  }

  function project(edits) {
    if (!own) return;
    for (const { initializer, used } of tables.values()) {
      if (!used || !staticData(initializer)) continue;
      const fields = initializer.properties.filter(
        (p) => p.name.text === "properties",
      );
      if (fields.length !== 1) continue;
      const value = fields[0].initializer;
      if (!ts.isObjectLiteralExpression(value)) continue;
      const properties = Object.fromEntries(
        value.properties.map((p) => [p.name.text, 0]),
      );
      edits.push({ target: initializer, call: JSON.stringify({ properties }) });
    }
  }
  return { observe, project, hasOwn: () => Boolean(own) };
}

// 仅匹配完整的 if 条件。保留静态属性访问和每次 getter 求值，不合并前后两次检查。
function guard(target, file) {
  const text = target.getText(file);
  if (text === 'data && typeof data == "object" && !Array.isArray(data)')
    return { target, name: "__swbObject", call: "__swbObject(data)" };
  const match =
    /^data\.([A-Za-z_$][\w$]*) (=== void 0 \|\| !|!== void 0 && )func0\.call\(data, "\1"\)$/.exec(
      text,
    );
  if (!match) return;
  const [, key, check] = match;
  const not = check.startsWith("===") ? "!" : "";
  return {
    target,
    name: "__swbPresent",
    call: `${not}__swbPresent(data.${key}, data, "${key}")`,
  };
}

// 用相同模板构造共享函数和待比对的分支，参数以外的语句必须完全相同。
function tagged(kind, branch, key, tag, validate) {
  return `{
        if (__swbObject(data)) {
          if (!__swbPresent(data.kind, data, "kind")) { vErrors = __swbAdd_required(vErrors, instancePath, "kind", ${branch}); errors++; }
          if (!__swbPresent(data.value, data, "value")) { vErrors = __swbAdd_required(vErrors, instancePath, "value", ${branch}); errors++; }
          for (const ${key} of Object.keys(data)) {
            if (!(${key} === "kind" || ${key} === "value")) { vErrors = __swbAdd_additionalProperties(vErrors, instancePath, ${key}, ${branch}); errors++; }
          }
          if (__swbPresent(data.kind, data, "kind")) {
            let ${tag} = data.kind;
            if (typeof ${tag} !== "string") { vErrors = __swbProperty_type(vErrors, instancePath, "string", "/kind", ${branch}); errors++; }
            if (${kind} !== ${tag}) { vErrors = __swbProperty_const(vErrors, instancePath, ${kind}, "/kind", ${branch}); errors++; }
          }
          if (__swbPresent(data.value, data, "value")) {
            if (!${validate}(data.value, __swbChild((instancePath + "/value"), (data), ("value"), (rootData)))) {
              vErrors = __swbMerge(vErrors, ${validate}.errors);
              errors = vErrors.length;
            }
          }
        } else { vErrors = __swbAdd_type(vErrors, instancePath, "object", ${branch}); errors++; }
      }`;
}
helpers.set(
  "__swbTagged",
  `function __swbTagged(data, instancePath, rootData, validate, kind, branch) {
  let vErrors = null;
  let errors = 0;
  ${tagged("kind", "branch", "key", "tag", "validate")}
  return vErrors;
}`,
);

// 仅识别顶层、独占一次分派且错误计数从零开始的标准校验器。
function tagCases(fn, file, cases) {
  const prefix = `function ${fn.name.text}(data, { instancePath = "", parentData, parentDataProperty, rootData = data } = {}) {
  let vErrors = null;
  let errors = 0;
  if (data && typeof data == "object" && !Array.isArray(data)) {
    const tag0 = data.kind;
    if (typeof tag0 == "string") {`;
  if (!file.text.startsWith(prefix, fn.getStart(file))) return;
  const [, , object, assign, result] = fn.body.statements;
  const checks = object.thenStatement.statements;
  const tests = checks[1].thenStatement.statements;
  if (
    fn.body.statements.length !== 5 ||
    checks.length !== 2 ||
    tests.length !== 1 ||
    assign.getText(file) !== `${fn.name.text}.errors = vErrors;` ||
    result.getText(file) !== "return errors === 0;"
  )
    return;
  let node = tests[0];
  for (let branch = 0; node && ts.isIfStatement(node); branch++) {
    const kind = /^tag0 === ("\w+")$/.exec(node.expression.getText(file))?.[1];
    if (!kind) break;
    cases.push({ target: node.thenStatement, kind, branch });
    node = node.elseStatement;
  }
}

function render(file, edits, start = 0, stop = file.end) {
  const parts = [];
  for (const { target, call } of edits) {
    parts.push(file.text.slice(start, target.getStart(file)), call);
    start = target.end;
  }
  parts.push(file.text.slice(start, stop));
  return parts.join("");
}

/** 共享 Host 诊断和字段上下文，保留校验分支、调用次序和错误计数。 */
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
  const tables = propertyTables(file);
  const edits = [];
  const checks = [];
  const cases = [];
  const validators = new Map();
  let parent;
  for (const fn of file.statements) {
    if (ts.isFunctionDeclaration(fn) && /^validate\d+$/.test(fn.name?.text)) {
      validators.set(fn.name.text, fn.name);
      tagCases(fn, file, cases);
    }
  }
  let validatorBody;
  let end = 0;
  let collision = false;

  function visit(node) {
    const outer = validatorBody;
    if (ts.isFunctionLike(node)) {
      const first = node.parameters[0];
      validatorBody =
        ts.isFunctionDeclaration(node) &&
        /^validate\d+$/.test(node.name?.text) &&
        first?.getText(file) === "data"
          ? node.body
          : undefined;
    }
    tables.observe(node);
    // 子函数只放行顶层声明、直接调用、属性读取和别名，重绑或遮蔽时不合并。
    if (ts.isIdentifier(node) && validators.has(node.text)) {
      const read =
        (ts.isVariableDeclaration(parent) && node === parent.initializer) ||
        (node === parent.expression &&
          (ts.isCallExpression(parent) ||
            ts.isPropertyAccessExpression(parent)));
      if (!read && validators.get(node.text) !== node)
        validators.delete(node.text);
    }
    if (ts.isIdentifier(node) && helpers.has(node.text)) collision = true;
    if (node.pos >= end) {
      if (
        validatorBody &&
        node.pos >= validatorBody.pos &&
        ts.isIfStatement(node)
      ) {
        const edit = guard(node.expression, file);
        if (edit) checks.push(edit);
      }
      const match = fragment(node, file);
      if (match) {
        edits.push(match);
        end = match.target.end;
        used.add(match.name);
        for (const helper of match.dependencies ?? []) used.add(helper);
      }
    }
    const previous = parent;
    parent = node;
    ts.forEachChild(node, visit);
    parent = previous;
    validatorBody = outer;
  }
  visit(file);
  if (collision) return source;
  tables.project(edits);
  if (checks.length && tables.hasOwn()) {
    for (const check of checks) {
      used.add(check.name);
      edits.push(check);
    }
  }
  if (!edits.length) return source;
  edits.sort((a, b) => a.target.pos - b.target.pos);
  let i = 0;
  for (const { target, kind, branch } of cases) {
    while (edits[i]?.target.end <= target.pos) i++;
    let j = i;
    while (edits[j]?.target.end <= target.end) j++;
    if (i === j) continue;
    const start = target.getStart(file);
    const body = render(file, edits.slice(i, j), start, target.end);
    const key = /for \(const (key\d+) of/.exec(body)?.[1];
    const tag = /let (data\d+) = data\.kind;/.exec(body)?.[1];
    const child = /if \(!(validate\d+)\(data\.value,/.exec(body)?.[1];
    if (!key || !tag || !validators.has(child)) continue;
    if (body !== tagged(kind, branch, key, tag, child)) continue;
    const call = `{ vErrors = __swbTagged(data, instancePath, rootData, ${child}, ${kind}, ${branch}); errors = vErrors?.length ?? 0; }`;
    edits.splice(i, j - i, { target, call });
    used.add("__swbTagged");
  }
  const body = render(file, edits);
  return used.size
    ? body + "\n" + [...used].map((name) => helpers.get(name)).join("\n") + "\n"
    : body;
}
