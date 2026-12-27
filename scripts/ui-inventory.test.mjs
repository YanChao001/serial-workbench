import test from "node:test";
import assert from "node:assert/strict";
import { inspectUi, reviewEntries } from "./ui-inventory.mjs";

test("reports each JSX site once and ignores markup in comments or strings", () => {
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
