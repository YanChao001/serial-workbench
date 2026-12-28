import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { auditReviewQueue, inspectUi, reviewEntries } from "./ui-inventory.mjs";

test("finds the original HTML controls, announcements and focusable output without running scripts", () => {
  const sites = inspectUi(
    "examples/index.html",
    [
      "<!doctype html><title>Panel</title>",
      "<!-- <button>skip</button> --><script>throw Error('never run')</script>",
      '  <button id="hold" disabled>Hold</button>',
      '<details><summary id="samples">Samples</summary></details>',
      '<pre tabindex="0" id="receive"></pre>',
      '<p role="status">Opening</p><span aria-live="polite"></span>',
      '<template><iframe title="Plugin"></iframe></template>',
    ].join("\r\n"),
  );
  assert.deepEqual(
    sites.map(({ line, kind, label }) => [line, kind, label]),
    [
      [3, "control", "button#hold"],
      [4, "control", "summary#samples"],
      [5, "interaction", "pre#receive"],
      [6, "announcement", "p"],
      [6, "announcement", "span"],
      [7, "frame", "iframe"],
    ],
  );
  assert.equal(sites[0].column, 3);
});

test("locates native control creation, focus changes and plugin retirement", () => {
  const sites = inspectUi(
    "shell.js",
    `
    const follow = document.createElement("button");
    const cursor = document.createElement("input");
    document.createElement("span");
    other.createElement("button");
    status.tabIndex = 0;
    if (status.tabIndex === 0) status.focus();
    window.addEventListener("pagehide", stop);
    document.createElement("iframe");
    label.setAttribute("aria-live", focused ? "polite" : "off");
  `,
  );
  assert.deepEqual(
    sites.map(({ line, kind, label }) => [line, kind, label]),
    [
      [2, "control", "button"],
      [3, "input", "input"],
      [6, "focusTarget", "tabIndex"],
      [8, "listener", "pagehide"],
      [9, "frame", "iframe"],
      [10, "announcement", "aria-live"],
    ],
  );
});

test("lists live JSX regions once even when both status and live level are specified", () => {
  const sites = inspectUi(
    "alerts.tsx",
    '<><div role="alert" aria-live="assertive"/><p aria-live={mode}/><aside role="note"/><p role="status"/><small role={failure?"alert":loading?"status":undefined}/><section role={ok?"toolbar":undefined}/></>',
  );
  assert.deepEqual(
    sites.map(({ kind, label }) => [kind, label]),
    [
      ["announcement", "div"],
      ["announcement", "p"],
      ["announcement", "p"],
      ["announcement", "small"],
    ],
  );
});

test("classifies each JSX tag once and ignores markup in comments or strings", () => {
  const file = "src/demo.tsx";
  const sites = inspectUi(
    file,
    [
      "// <Button />",
      'const placeholder = "<form>";',
      "<form><Button onClick={save}>Save</Button>",
      "<SingleTokenInput/><section onKeyDown={read}><DialogContent/></section></form>;",
      "ref.current?.setPointerCapture(1);",
      "<><summary>Details</summary><OptionsSelect/><TabsTrigger/><div tabIndex={0}/><ColorPicker/></>;",
    ].join("\n"),
  );
  assert.deepEqual(
    sites.map(({ line, kind, label }) => [line, kind, label]),
    [
      [3, "form", "form"],
      [3, "control", "Button"],
      [4, "input", "SingleTokenInput"],
      [4, "interaction", "section"],
      [4, "popup", "DialogContent"],
      [5, "pointerCapture", "setPointerCapture"],
      [6, "control", "summary"],
      [6, "control", "OptionsSelect"],
      [6, "control", "TabsTrigger"],
      [6, "interaction", "div"],
      [6, "control", "ColorPicker"],
    ],
  );
  assert.equal(sites[0].file, file);
  assert.equal(sites[0].column, 1);
});

test("locates layer handlers and forwarded props on known controls and custom tags", () => {
  const sites = inspectUi(
    "src/layers.tsx",
    `
    const keys = { onEscapeKeyDown() {}, "onInteractOutside": prevent };
    <DialogContent onOpenAutoFocus={open} onCloseAutoFocus={close} returnFocusRef={trigger} {...keys}>
      <Button {...callbacks} onClick={save}/>
      <Wrapper onDismiss={cancel} onFocusOutside={handle} />
      <PopoverContent {...confirmationKeys(busy, cancel)} onPointerDownOutside={stop} />
      <nav onPointerEnter={show} onPointerLeave={hide}/>
      <div onTouchMoveCapture={pan}/><pre onScrollEnd={stop}/>
    </DialogContent>;
  `,
  );
  assert.deepEqual(
    sites.map(({ line, kind, label }) => [line, kind, label]),
    [
      [2, "layerHandler", "onEscapeKeyDown"],
      [2, "layerHandler", "onInteractOutside"],
      [3, "popup", "DialogContent"],
      [3, "layerHandler", "onOpenAutoFocus"],
      [3, "layerHandler", "onCloseAutoFocus"],
      [3, "focusTarget", "returnFocusRef"],
      [3, "spread", "DialogContent ...keys"],
      [4, "control", "Button"],
      [4, "spread", "Button ...callbacks"],
      [5, "layerHandler", "onDismiss"],
      [5, "layerHandler", "onFocusOutside"],
      [6, "popup", "PopoverContent"],
      [6, "layerHandler", "onPointerDownOutside"],
      [6, "spread", "PopoverContent ...confirmationKeys"],
      [7, "interaction", "nav"],
      [8, "interaction", "div"],
      [8, "interaction", "pre"],
    ],
  );
});

test("includes shared props and browser UI listeners without counting transport callbacks", () => {
  const sites = inspectUi(
    "src/gestures.tsx",
    `
 const gesture = {
   onPointerDownCapture(event) {},
   "onPointerUpCapture": release,
   onLostPointerCapture,
   onDragLeave: cancel,
   onKeyDownOutside: ignore,
   onFrame: message,
   returnFocusRef,
 };
 <section onAuxClick={open} {...gesture}/>;
 <Button onClick={save}/>;
 document.addEventListener("auxclick",open);
 document.addEventListener("fullscreenchange",sync);
 window.addEventListener("beforeunload",warn);
 window.addEventListener("storage",theme);
 frame.addEventListener("load",ready);
 window.addEventListener("message",plugin);
 socket.addEventListener("message",transport);
 worker.addEventListener("message",reply);
 signal.addEventListener("abort",cleanup);`,
  );
  assert.deepEqual(
    sites.map(({ line, kind, label }) => [line, kind, label]),
    [
      [3, "eventProp", "onPointerDownCapture"],
      [4, "eventProp", "onPointerUpCapture"],
      [5, "eventProp", "onLostPointerCapture"],
      [6, "eventProp", "onDragLeave"],
      [9, "focusTarget", "returnFocusRef"],
      [11, "interaction", "section"],
      [11, "spread", "section ...gesture"],
      [12, "control", "Button"],
      [13, "listener", "auxclick"],
      [14, "listener", "fullscreenchange"],
      [15, "listener", "beforeunload"],
      [16, "listener", "storage"],
      [17, "listener", "load"],
      [18, "listener", "message"],
    ],
  );
});

test("keeps dynamic registrations visible without executing application code", () => {
  const sites = inspectUi(
    "src/list.ts",
    `
    const APP_ROUTES = [{path: settingsLocation()}, ...other] as const;
    const SETTINGS_SEARCH_ENTRIES = [{id: "search"}];
    const transportForms = [{provider: serial}] satisfies Entry[];
    const actions = [{ id:"find",labelKey:key,group:"tools",run:find }, { id,labelKey,group,run(){} }];
    registerScopedCommands(register, actions);
    useRegisterCommands(actions);
  `,
  );
  assert.deepEqual(
    sites.map(({ kind, label }) => [kind, label]),
    [
      ["route", "settingsLocation()"],
      ["route", "<dynamic>"],
      ["setting", '"search"'],
      ["transport", "serial"],
      ["command", '"find"'],
      ["command", "id"],
      ["registration", "registerScopedCommands"],
      ["registration", "useRegisterCommands"],
    ],
  );
  assert.throws(
    () => inspectUi("src/list.ts", "const APP_ROUTES = routes();"),
    /Expected an array/,
  );
  assert.throws(() => inspectUi("src/broken.tsx", "<Button>"), /Cannot parse/);
});

test("counts documented operations separately from source sites and flags missing links", () => {
  assert.deepEqual(
    reviewEntries(
      [
        "| 优先级 | 入口与操作 | 本轮结果及接续 |",
        "| P0   |  按住发送  | [#1](https://github.com/example/demo/pull/1) |",
        "| P2 | 导出 | 待验 |",
        "| 其他 | 系统 | 另验 |",
      ].join("\r\n"),
    ),
    [
      { priority: "P0", name: "按住发送", linked: true },
      { priority: "P2", name: "导出", linked: false },
    ],
  );
});

const reviewFixture = [
  "## 界面位置",
  "| 区域 | 入口 |",
  "| --- | --- |",
  "| 工具／回放 | 菜单 |",
  "| 设置／输入 | 搜索 |",
  "| 范围边界／范围外 | 不纳入 |",
  "## 界面审查进度",
  "| P0 | 生成预览 | [#1](https://github.com/example/demo/pull/1) |",
  "| P1 | 检查输入 | 待补证据 |",
  "## 分区复查队列",
  "| 分区 | 优先级 | 对照操作 | 检查条件 | 状态 |",
  "| --- | --- | --- | --- | --- |",
  "| 工具／回放 | P0 | 生成预览 | 首次打开 | 已验 |",
  "| 工具／回放 | P0 | 生成预览 | 多窗口 | 待环境 |",
  "| 设置／输入 | P1 | 检查输入 | 窄窗 | 待修 |",
  "| 工具／回放 | P0 | 生成预览 | 切换标签 | 待审 |",
  "| 工具／回放 | P0 | 新增／选择文件 | 取消 | 待复验 |",
].join("\r\n");

test("keeps independent conditions separate, prioritizes risks and skips external checks", () => {
  const { issues, ready, tasks } = auditReviewQueue(
    reviewFixture + "\n## 其他\n| 忽略 |",
  );
  assert.deepEqual(issues, []);
  assert.equal(tasks.length, 5);
  assert.deepEqual(
    ready.map((task) => task.scenario),
    ["取消", "切换标签", "窄窗"],
  );
  assert.equal(reviewEntries(reviewFixture).length, 2);
});
test("finds a duplicate even across priorities, formatting and areas", () => {
  const result = auditReviewQueue(
    reviewFixture + "\n| 设置／输入 | P2 | 生成 预览 | 切换 标签 | 待修 |",
  );
  assert.match(result.issues.join("\n"), /重复场景/);
});
test("catches unassigned areas, stale names, invalid states and unsupported claims", () => {
  const rows =
    reviewFixture
      .replace("工具／回放 | 菜单", "工具／录制 | 菜单")
      .replace("检查输入 | 窄窗 | 待修", "检查输入 | 窄窗 | 已验")
      .replace("生成预览 | 切换标签", "旧操作 | 切换标签")
      .replace("多窗口 | 待环境", "多窗口 | 不详") +
    "\n| 工具／回放 | P0 | 新增／重试 | 点击 | 已验 |";
  const { issues } = auditReviewQueue(rows);
  for (const expected of [
    "分区未安排复查",
    "未知分区",
    "找不到对照操作",
    "无效的复查行",
    "已验项缺少证据",
  ])
    assert.ok(
      issues.some((item) => item.includes(expected)),
      expected,
    );
  assert.equal(
    issues.filter((item) => item.includes("已验项缺少证据")).length,
    2,
  );
});
test("rejects duplicate operation names and missing queue sections", () => {
  const duplicate = reviewFixture.replace(
    "## 分区复查队列",
    "| P2 | 生成 预览 | 另一项说明 |\n## 分区复查队列",
  );
  assert.ok(
    auditReviewQueue(duplicate).issues.some((issue) =>
      issue.includes("历史操作重名"),
    ),
  );
  const missing = auditReviewQueue(reviewFixture.split("## 分区复查队列")[0]);
  assert.ok(missing.issues.includes("缺少复查场景"));
});
test("checks the live review queue against the same document's areas and evidence", () => {
  const source = readFileSync(
    new URL("../docs/ui-layout.md", import.meta.url),
    "utf8",
  );
  assert.deepEqual(auditReviewQueue(source).issues, []);
});

test("tracks interaction containers, event listener registrations and spread candidates separately", () => {
  const sites = inspectUi(
    "src/list.tsx",
    `
    const bindings = {onKeyDown: activate};
    <div onPasteCapture={paste} onKeyDownCapture={guard}>
      <ContextMenuSubContent onKeyDownCapture={guard} />
      <ToggleGroup onValueChange={select}/>
      <li {...style} {...dropTarget(group)}/>
      <li {...dropTarget(group, command)} onDragStart={startDrag}/>
      <li {...bindings}/>
      <div {...props}/>
      <details onToggle={change}><summary>More</summary></details>
    </div>;
    window.addEventListener("keydown", escape, true);
    panel?.addEventListener(dismissWorkbenchPopup, dismiss, true);
    signal.addEventListener("abort", cleanup);
    window.removeEventListener("keydown", escape, true);
  `,
  );
  assert.deepEqual(
    sites.map(({ line, kind, label }) => [line, kind, label]),
    [
      [2, "eventProp", "onKeyDown"],
      [3, "interaction", "div"],
      [4, "popup", "ContextMenuSubContent"],
      [5, "control", "ToggleGroup"],
      [6, "spread", "li ...style ...dropTarget"],
      [7, "interaction", "li"],
      [7, "spread", "li ...dropTarget"],
      [8, "spread", "li ...bindings"],
      [9, "spread", "div ...props"],
      [10, "interaction", "details"],
      [10, "control", "summary"],
      [12, "listener", "keydown"],
      [13, "listener", "dismissWorkbenchPopup"],
    ],
  );
});
