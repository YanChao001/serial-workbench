import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { JSDOM } from "jsdom";
import ts from "typescript";

// 只盘点源码可见的注册点、标签和事件。运行时实例、权限及实际可用性另行验证。
const lists = new Map([
  ["APP_ROUTES", ["route", "path"]],
  ["SETTINGS_SEARCH_ENTRIES", ["setting", "id"]],
  ["transportForms", ["transport", "provider"]],
]);

const tags = new Map();
for (const [kind, names] of Object.entries({
  frame: "iframe",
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
  "pagehide",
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

const liveRoles = new Set(["status", "alert", "log"]);

function hasLiveRole(value) {
  if (!value) return false;
  if (ts.isStringLiteralLike(value)) return liveRoles.has(value.text);
  if (ts.isJsxExpression(value) || ts.isParenthesizedExpression(value))
    return hasLiveRole(value.expression);
  return (
    ts.isConditionalExpression(value) &&
    (hasLiveRole(value.whenTrue) || hasLiveRole(value.whenFalse))
  );
}

function isAnnouncement(key, value) {
  return key === "aria-live" || (key === "role" && hasLiveRole(value));
}

function inspectHtml(file, source) {
  // 只读原始标记和位置信息，不加载页面资源或执行插件脚本。
  const dom = new JSDOM(source, { includeNodeLocations: true });
  const sites = [];
  function scan(root) {
    for (const element of root.querySelectorAll("*")) {
      const tag = element.localName;
      const location = dom.nodeLocation(element);
      if (location) {
        const label = element.id ? tag + "#" + element.id : tag;
        const { startLine: line, startCol: column } = location;
        const add = (kind) => sites.push({ file, line, column, kind, label });
        const kind = tagKind(tag);
        if (kind) add(kind);
        else if (
          element.hasAttribute("tabindex") ||
          element.hasAttribute("contenteditable")
        )
          add("interaction");
        if (
          element.hasAttribute("aria-live") ||
          liveRoles.has(element.getAttribute("role"))
        )
          add("announcement");
      }
      if (tag === "template" && element.content) scan(element.content);
    }
  }
  try {
    scan(dom.window.document);
    return sites;
  } finally {
    dom.window.close();
  }
}

export function inspectUi(file, source) {
  if (file.endsWith(".html")) return inspectHtml(file, source);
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
    if (
      ts.isBinaryExpression(node) &&
      node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
      ts.isPropertyAccessExpression(node.left) &&
      node.left.name.text === "tabIndex"
    )
      add(node, "focusTarget", "tabIndex");
    if (ts.isCallExpression(node)) {
      const callee = node.expression;
      if (
        ts.isPropertyAccessExpression(callee) &&
        callee.name.text === "setAttribute"
      ) {
        const [key, value] = node.arguments;
        if (
          key &&
          ts.isStringLiteralLike(key) &&
          isAnnouncement(key.text, value)
        )
          add(node, "announcement", key.text);
      }
      if (
        ts.isPropertyAccessExpression(callee) &&
        callee.name.text === "createElement" &&
        ts.isIdentifier(callee.expression) &&
        callee.expression.text === "document"
      ) {
        const tag = node.arguments[0];
        if (tag && ts.isStringLiteralLike(tag)) {
          const kind = tagKind(tag.text);
          if (kind) add(node, kind, tag.text);
        }
      }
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
      if (
        props.some(
          (prop) =>
            ts.isJsxAttribute(prop) &&
            ts.isIdentifier(prop.name) &&
            isAnnouncement(prop.name.text, prop.initializer),
        )
      )
        add(node, "announcement", name);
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

const stages = ["待修", "待复验", "待审", "待环境", "已验"];

function tableRows(text, heading) {
  const rows = [];
  let active = false;
  for (const line of text.split(/\r?\n/)) {
    if (line.startsWith("## ")) {
      active = line.trim() === "## " + heading;
      continue;
    }
    if (!active || !line.startsWith("|")) continue;
    const cells = line
      .trim()
      .slice(1, -1)
      .split("|")
      .map((value) => value.trim());
    if (!["区域", "分区"].includes(cells[0]) && !/^[-:]+$/.test(cells[0]))
      rows.push(cells);
  }
  return rows;
}

// 队列只跟踪明确的检查条件，源码命中数和历史 PR 数均不参与完成率计算。
export function auditReviewQueue(text) {
  const areas = new Set(
    tableRows(text, "界面位置")
      .map(([name]) => name)
      .filter((name) => !name.startsWith("范围边界／")),
  );
  const issues = [];
  const key = (value) => value.normalize("NFKC").replace(/\s+/g, "");
  const history = new Map();
  for (const entry of reviewEntries(text)) {
    const id = key(entry.name);
    if (history.has(id)) issues.push("历史操作重名：" + entry.name);
    history.set(id, entry);
  }
  const seen = new Set();
  const covered = new Set();
  const tasks = [];
  if (!areas.size) issues.push("缺少界面分区");
  for (const row of tableRows(text, "分区复查队列")) {
    const [area, priority, name, scenario, status] = row;
    if (
      row.length !== 5 ||
      row.some((value) => !value) ||
      !/^P[012]$/.test(priority) ||
      !stages.includes(status)
    ) {
      issues.push("无效的复查行：" + row.join(" / "));
      continue;
    }
    if (!areas.has(area)) issues.push("未知分区：" + area);
    const ref = history.get(key(name));
    if (!ref && !name.startsWith("新增／"))
      issues.push("找不到对照操作：" + name);
    if (status === "已验" && !ref?.linked)
      issues.push("已验项缺少证据：" + name);
    const id = key(name) + "\n" + key(scenario);
    if (seen.has(id)) issues.push("重复场景：" + name + " / " + scenario);
    seen.add(id);
    covered.add(area);
    tasks.push({ area, priority, name, scenario, status });
  }
  if (!tasks.length) issues.push("缺少复查场景");
  for (const area of areas)
    if (!covered.has(area)) issues.push("分区未安排复查：" + area);
  // 同优先级内先处理已知缺陷和回归，再依表中顺序检查新条件。
  const ready = tasks
    .filter((task) => ["待修", "待复验", "待审"].includes(task.status))
    .sort(
      (a, b) =>
        a.priority.localeCompare(b.priority) ||
        stages.indexOf(a.status) - stages.indexOf(b.status),
    );
  return { tasks, ready, issues };
}

function printQueue(text, details) {
  const { tasks, ready, issues } = auditReviewQueue(text);
  console.log("复查条件（仅已登记场景）", tasks.length);
  for (const status of stages) {
    const subset = tasks.filter((task) => task.status === status);
    console.log(
      status,
      subset.length,
      ...["P0", "P1", "P2"].map(
        (p) => p + "=" + subset.filter((t) => t.priority === p).length,
      ),
    );
  }
  for (const task of details ? ready : ready.slice(0, 1))
    console.log(
      task.priority,
      task.status,
      task.area,
      task.name,
      "→",
      task.scenario,
    );
  for (const issue of issues) console.error(issue);
  if (issues.length) process.exitCode = 1;
}

function* sources(root) {
  yield "index.html";
  for (const dir of [
    "src",
    "src-tauri/src",
    "crates/host/src/ipc/browser",
    "packages/plugin-sdk/examples",
  ]) {
    for (const path of readdirSync(join(root, dir), {
      recursive: true,
    }).sort()) {
      if (
        !/\.(?:html|[cm]?[jt]sx?)$/.test(path) ||
        /\.(?:test|spec|d)\.[cm]?[jt]sx?$/.test(path)
      )
        continue;
      yield dir + "/" + path.replaceAll("\\", "/");
    }
  }
}

if (import.meta.main) {
  const root = resolve(import.meta.dirname, "..");
  const document = readFileSync(resolve(root, "docs/ui-layout.md"), "utf8");
  const counts = new Map();
  const list = process.argv.includes("--list");
  for (const file of sources(root)) {
    for (const site of inspectUi(
      file,
      readFileSync(join(root, file), "utf8"),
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
  const entries = reviewEntries(document);
  console.log("Documented operations", entries.length);
  for (const priority of ["P0", "P1", "P2"])
    console.log(
      priority,
      entries.filter((entry) => entry.priority === priority).length,
    );
  for (const entry of entries)
    if (!entry.linked) console.log("No PR link:", entry.priority, entry.name);
  printQueue(document, process.argv.includes("--queue"));
}
