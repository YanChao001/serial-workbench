import { parser } from "@lezer/python";

function* children(node) {
  for (let child = node.firstChild; child; child = child.nextSibling)
    if (child.name !== "Comment") yield child;
}

// Collect only bindings. Never evaluate attributes, subscriptions or defaults.
function bind(node, names, text) {
  if (node.name === "VariableName" && names.size < 24) names.add(text(node));
  if (node.name === "TupleExpression" || node.name === "ArrayExpression")
    for (const item of children(node)) bind(item, names, text);
}

export function instrument(source, breakpoints) {
  const original = source.split(/\r\n?|\n/);
  source = original.join("\n");
  const tree = parser.parse(source);
  const text = (node) => source.slice(node.from, node.to);
  const starts = new Map();
  let offset = 0;
  for (const [index, line] of original.entries()) {
    const column = line.search(/[^ \t]/);
    if (column >= 0) starts.set(offset + column, index + 1);
    offset += line.length + 1;
  }
  const insertions = new Map();
  // A long parameter name repeated on every line can dwarf the input.
  let expanded = source.length;
  function insert(line, hook) {
    expanded += hook.length;
    if (expanded > 1024 * 1024)
      throw new Error("Python debug source exceeds 1 MiB");
    insertions.set(line, hook);
  }
  const pending = new Set(breakpoints);
  tree.iterate({
    enter(node) {
      if (node.type.isError) throw new Error("Invalid Python syntax");
      if (node.name === "VariableName" && text(node).startsWith("_swb_"))
        throw new Error("Reserved Python debug prefix _swb_");
      if (
        ["async", "yield", "DecoratedStatement", "ClassDefinition"].includes(
          node.name,
        )
      )
        throw new Error(
          "Only plain synchronous Python functions can be debugged",
        );
    },
  });

  // A branch may never execute. Its assignments are visible only within it.
  function block(body, names, functionBody = false) {
    let first = functionBody;
    for (const node of children(body)) {
      if (node.name === ":") continue;
      const doc =
        first &&
        node.name === "ExpressionStatement" &&
        node.firstChild?.name === "String";
      first = false;
      if (doc) continue;
      const line = starts.get(node.from);
      if (
        !line ||
        !node.name.endsWith("Statement") ||
        [
          "DeleteStatement",
          "ScopeStatement",
          "TryStatement",
          "MatchStatement",
        ].includes(node.name)
      )
        throw new Error("Unsupported Python debug statement: " + node.name);
      pending.delete(line);
      const locals = [...names].map(
        (name) => JSON.stringify(name) + ":" + name,
      );
      insert(line, "_swb_line(" + line + ", {" + locals.join(",") + "})");

      const parts = [...children(node)];
      if (node.name === "AssignStatement") {
        const last = parts.findLastIndex((part) => part.name === "AssignOp");
        for (const item of parts.slice(0, Math.max(0, last)))
          bind(item, names, text);
      }
      for (const nested of node.getChildren("Body")) {
        const inner = new Set(names);
        if (
          node.name === "ForStatement" &&
          nested.from === node.getChild("Body").from
        ) {
          for (const item of parts) {
            if (item.name === "in") break;
            bind(item, inner, text);
          }
        }
        block(nested, inner);
      }
    }
  }

  for (const func of children(tree.topNode)) {
    if (func.name !== "FunctionDefinition") continue;
    const name = text(func.getChild("VariableName"));
    insert(starts.get(func.from), "@_swb_trace(" + JSON.stringify(name) + ")");
    const names = new Set();
    let parameter = true;
    for (const node of children(func.getChild("ParamList"))) {
      if (node.name === ",") parameter = true;
      else if (node.name === "VariableName" && parameter) {
        bind(node, names, text);
        parameter = false;
      }
    }
    block(func.getChild("Body"), names, true);
  }
  if (pending.size)
    throw new Error(
      "No executable Python statement at breakpoint " + [...pending].join(","),
    );

  const code = [],
    lines = [];
  for (const [index, row] of original.entries()) {
    const hook = insertions.get(index + 1);
    if (hook) {
      code.push(row.match(/^[ \t]*/)[0] + hook);
      lines.push(index + 1);
    }
    code.push(row);
    lines.push(index + 1);
  }
  return { source: code.join("\n"), lines };
}
