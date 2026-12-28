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
    "dialog DialogContent AlertDialogContent WorkbenchDialog PopoverContent DropdownMenuContent DropdownMenuSubContent ContextMenuContent ContextMenuSubContent SelectContent TooltipContent",
  control:
    "button Button summary select a Link NavLink Switch Checkbox Slider RadioGroupItem Toggle ToggleGroup Tabs ToggleGroupItem DropdownMenuItem CommandMenuItem ContextMenuItem SelectItem DropdownMenuRadioItem DialogCancel DialogClose DialogPrimitive.Close ExternalLink OptionsSelect ColorPicker",
})) {
  for (const name of names.split(" ")) tags.set(name, kind);
}

// 单列浮层处理位置，避免已归类的控件和弹窗遮住按键与焦点逻辑。
const layerHandlers = new Set([
  "onOpenAutoFocus",
  "onCloseAutoFocus",
  "onEscapeKeyDown",
  "onInteractOutside",
  "onPointerDownOutside",
  "onFocusOutside",
  "onDismiss",
]);

const focusTargets = new Set([
  "autoFocus",
  "initialFocusRef",
  "returnFocusRef",
  "returnFocus",
  "focusAfterSelection",
]);

const events = new Set([
  "onClick",
  "onDoubleClick",
  "onAuxClick",
  "onContextMenu",
  "onPointerDown",
  "onPointerUp",
  "onMouseDown",
  "onKeyDown",
  "onKeyUp",
  "onSubmit",
  "onDragStart",
  "onDrop",
  "onDragOver",
  "onDragEnter",
  "onDragLeave",
  "onDragEnd",
  "onPointerEnter",
  "onPointerLeave",
  "onPointerMove",
  "onMouseUp",
  "onMouseMove",
  "onTouchStart",
  "onTouchMove",
  "onTouchEnd",
  "onTouchCancel",
  "onPointerCancel",
  "onLostPointerCapture",
  "onScroll",
  "onScrollEnd",
  "onWheel",
  "onFocus",
  "onBlur",
  "onChange",
  "onValueChange",
  "onCheckedChange",
  "onOpenChange",
  "onToggle",
  "onPressedChange",
  "onInvalid",
  "onSelect",
  "onPaste",
  "onCut",
  "onCopy",
  "onBeforeInput",
  "onInput",
  "onCompositionStart",
  "onCompositionEnd",
  "contentEditable",
  "tabIndex",
]);

const listeners = new Set([
  ...Array.from(events)
    .filter((name) => name.startsWith("on"))
    .map((name) => name.slice(2).toLowerCase()),
  "dblclick",
  "focusin",
  "focusout",
  "visibilitychange",
  "resize",
  "selectionchange",
  "fullscreenchange",
  "beforeunload",
  "storage",
  "load",
]);

function interactionProp(key) {
  return events.has(key) || events.has(key.replace(/Capture$/, ""));
}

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
      for (const prop of node.properties) {
        const name = prop.name;
        if (!name || !(ts.isIdentifier(name) || ts.isStringLiteral(name)))
          continue;
        const key = name.text;
        if (layerHandlers.has(key)) add(prop, "layerHandler", key);
        else if (focusTargets.has(key)) add(prop, "focusTarget", key);
        else if (interactionProp(key)) add(prop, "eventProp", key);
      }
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
      if (
        ts.isPropertyAccessExpression(callee) &&
        callee.name.text === "addEventListener"
      ) {
        const event = node.arguments[0];
        if (event && ts.isStringLiteral(event)) {
          // 插件浮层通过窗口消息请求关闭。Worker 和 WebSocket 同名消息由数据层处理。
          if (
            listeners.has(event.text) ||
            (event.text === "message" &&
              callee.expression.getText(tree) === "window")
          )
            add(node, "listener", event.text);
        } else if (event) {
          add(
            node,
            "listener",
            ts.isIdentifier(event) ? event.text : "<dynamic>",
          );
        }
      }
    }
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      const name = node.tagName.getText(tree);
      const kind = tagKind(name);
      const props = node.attributes.properties;
      if (kind) add(node, kind, name);
      else if (
        props.some((prop) => {
          if (!ts.isJsxAttribute(prop)) return false;
          return interactionProp(prop.name.getText(tree));
        })
      )
        add(node, "interaction", name);
      for (const prop of props) {
        if (!ts.isJsxAttribute(prop) || !ts.isIdentifier(prop.name)) continue;
        const key = prop.name.text;
        if (layerHandlers.has(key)) add(prop, "layerHandler", key);
        if (focusTargets.has(key)) add(prop, "focusTarget", key);
      }
      // 已知弹窗和控件也可能从调用方展开事件，位置与标签分开统计。
      const spreads = props.filter((prop) => !ts.isJsxAttribute(prop));
      if (spreads.length) {
        const labels = spreads.map(({ expression }) => {
          const source = ts.isCallExpression(expression)
            ? expression.expression
            : expression;
          return ts.isIdentifier(source) ||
            ts.isPropertyAccessExpression(source)
            ? source.getText(tree)
            : "<dynamic>";
        });
        add(node, "spread", name + " ..." + labels.join(" ..."));
      }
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
  console.log(
    "Source sites only. Review spread candidates, dynamic and native UI separately.",
  );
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
