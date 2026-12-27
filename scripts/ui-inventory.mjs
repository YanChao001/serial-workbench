import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import ts from "typescript";

// 只盘点源码可见的注册点、标签和事件。运行时实例、权限及实际可用性另行验证。
const lists = new Map([
  ["APP_ROUTES", ["route", "path"]],
  ["SETTINGS_SEARCH_ENTRIES", ["setting", "id"]],
  ["transportForms", ["transport", "provider"]],
]);

const tags = new Map();
for (const [kind, names] of Object.entries({
  form: "form ConnectionForm",
  input:
    "input textarea Input Textarea WorkbenchFileField WorkbenchListFilter SendDraftEditor",
  popup:
    "dialog DialogContent AlertDialogContent WorkbenchDialog PopoverContent DropdownMenuContent DropdownMenuSubContent ContextMenuContent SelectContent TooltipContent",
  control:
    "button Button summary select a Link NavLink Switch Checkbox Slider RadioGroupItem Toggle ToggleGroupItem DropdownMenuItem CommandMenuItem ContextMenuItem SelectItem DropdownMenuRadioItem DialogCancel DialogClose DialogPrimitive.Close ExternalLink OptionsSelect ColorPicker",
})) {
  for (const name of names.split(" ")) tags.set(name, kind);
}

const events = new Set([
  "onClick",
  "onDoubleClick",
  "onContextMenu",
  "onPointerDown",
  "onPointerUp",
  "onMouseDown",
  "onKeyDown",
  "onKeyUp",
  "onSubmit",
  "onDragStart",
  "onDrop",
  "contentEditable",
  "tabIndex",
]);

function tagKind(name) {
  const known = tags.get(name);
  if (known) return known;
  if (/(Input|Textarea)$/.test(name)) return "input";
  if (/(Button|Select|Trigger|Switch|DockHandle)$/.test(name)) return "control";
}

export function inspectUi(file, source) {
  const tree = ts.createSourceFile(file, source, ts.ScriptTarget.Latest);
  const diagnostic = tree.parseDiagnostics[0];
  if (diagnostic) {
    const { line, character } = tree.getLineAndCharacterOfPosition(
      diagnostic.start ?? 0,
    );
    throw new Error(
      `Cannot parse ${file}:${line + 1}:${character + 1} ${ts.flattenDiagnosticMessageText(diagnostic.messageText, " ")}`,
    );
  }
  const sites = [];
  function add(node, kind, label) {
    const { line, character } = tree.getLineAndCharacterOfPosition(
      node.getStart(tree),
    );
    sites.push({ file, line: line + 1, column: character + 1, kind, label });
  }
  function visit(node) {
    if (ts.isVariableDeclaration(node) && node.initializer) {
      const list = lists.get(node.name.getText(tree));
      if (list) {
        const [kind, key] = list;
        let init = node.initializer;
        while (ts.isAsExpression(init) || ts.isSatisfiesExpression(init))
          init = init.expression;
        if (!ts.isArrayLiteralExpression(init))
          throw new Error("Expected an array for " + node.name.getText(tree));
        for (const entry of init.elements) {
          const prop =
            ts.isObjectLiteralExpression(entry) &&
            entry.properties.find(
              (p) => ts.isPropertyAssignment(p) && p.name.getText(tree) === key,
            );
          add(entry, kind, prop ? prop.initializer.getText(tree) : "<dynamic>");
        }
      }
    }
    if (ts.isObjectLiteralExpression(node)) {
      // AppCommand 字面量也涵盖内置命令及由 map 生成的动态 ID。
      const keys = new Map(
        node.properties
          .filter((p) => p.name)
          .map((p) => [p.name.getText(tree), p]),
      );
      const id = keys.get("id");
      if (id && keys.has("labelKey") && keys.has("group") && keys.has("run")) {
        add(
          node,
          "command",
          ts.isPropertyAssignment(id) ? id.initializer.getText(tree) : "id",
        );
      }
    }
    if (ts.isCallExpression(node)) {
      const callee = node.expression;
      if (
        ts.isIdentifier(callee) &&
        ["useRegisterCommands", "registerScopedCommands"].includes(callee.text)
      )
        add(node, "registration", callee.text);
      if (
        ts.isPropertyAccessExpression(callee) &&
        callee.name.text === "setPointerCapture"
      )
        add(node, "pointerCapture", callee.name.text);
    }
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      const name = node.tagName.getText(tree);
      const kind = tagKind(name);
      if (kind) add(node, kind, name);
      else if (
        node.attributes.properties.some(
          (a) => ts.isJsxAttribute(a) && events.has(a.name.getText(tree)),
        )
      )
        add(node, "interaction", name);
    }
    ts.forEachChild(node, visit);
  }
  visit(tree);
  return sites;
}

export function reviewEntries(text) {
  const entries = [];
  for (const line of text.split(/\r?\n/)) {
    const row = /^\|\s*(P[012])\s*\|\s*([^|]+)\|(.+)\|\s*$/.exec(line);
    if (row)
      entries.push({
        priority: row[1],
        name: row[2].trim(),
        linked: /\/pull\/\d+/.test(row[3]),
      });
  }
  return entries;
}

if (import.meta.main) {
  const root = resolve(import.meta.dirname, "../src");
  const counts = new Map();
  const list = process.argv.includes("--list");
  for (const path of readdirSync(root, { recursive: true }).sort()) {
    if (!/\.tsx?$/.test(path) || /\.(?:test|spec|d)\.tsx?$/.test(path))
      continue;
    const file = "src/" + path.replaceAll("\\", "/");
    for (const site of inspectUi(
      file,
      readFileSync(join(root, path), "utf8"),
    )) {
      counts.set(site.kind, (counts.get(site.kind) ?? 0) + 1);
      if (list)
        console.log(
          `${file}:${site.line}:${site.column}\t${site.kind}\t${site.label}`,
        );
    }
  }
  console.log("Source sites only. Verify dynamic and native UI separately.");
  for (const [kind, total] of [...counts].sort()) console.log(kind, total);
  const entries = reviewEntries(
    readFileSync(resolve(root, "../docs/ui-layout.md"), "utf8"),
  );
  console.log("Documented operations", entries.length);
  for (const priority of ["P0", "P1", "P2"])
    console.log(
      priority,
      entries.filter((entry) => entry.priority === priority).length,
    );
  for (const entry of entries)
    if (!entry.linked) console.log("No PR link:", entry.priority, entry.name);
}
