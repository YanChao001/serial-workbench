import { CompletionContext } from "@codemirror/autocomplete";
import { javascript } from "@codemirror/lang-javascript";
import { EditorState } from "@codemirror/state";
import { expect, test } from "vitest";
import {
  completeScriptSdk,
  scriptSyntaxDiagnostics,
} from "./script-editor-model";
import { allSessionHooks, sessionHooksSource } from "./script-session-hooks";

async function completions(doc: string) {
  const state = EditorState.create({ doc, extensions: javascript() });
  const result = await completeScriptSdk(
    new CompletionContext(state, doc.length, true),
  );
  return result?.options.map((option) => option.label) ?? [];
}

test("SDK completion belongs to direct serial access, including optional chaining", async () => {
  expect(await completions("await serial.s")).toEqual([
    "followSession",
    "read",
    "send",
  ]);
  expect(await completions("await serial.")).toEqual([
    "followSession",
    "read",
    "send",
  ]);
  expect(await completions("await serial ?. se")).toEqual([
    "followSession",
    "read",
    "send",
  ]);
  expect(await completions("await other.serial.s")).toEqual([]);
  expect(await completions("await other . serial.s")).toEqual([]);
  expect(await completions('const quoted = "serial.s')).toEqual([]);
});

test("session templates bound the start sequence and keep mandatory errors", () => {
  for (const invalid of [
    "0",
    "01",
    "-1",
    "1.2",
    '1");',
    "18446744073709551616",
  ]) {
    expect(sessionHooksSource("js", invalid)).toBeUndefined();
  }
  const source = sessionHooksSource("ts", "18446744073709551615", {
    ...allSessionHooks,
    onSend: false,
    onReceive: false,
  });
  expect(source).toContain('serial.followSession("18446744073709551615"');
  expect(source).toContain("onConnect(");
  expect(source).toContain("onDisconnect(");
  expect(source).toContain("onError(");
  expect(source).not.toContain("onSend(");
  expect(source).not.toContain("onReceive(");
});

test("JS and TS session handlers parse in the editor and do not send", () => {
  for (const language of ["js", "ts"] as const) {
    const doc = sessionHooksSource(language, "9");
    expect(doc).toContain("onReceive(");
    expect(doc).toContain("onSend(");
    expect(doc).toContain("stop()");
    expect(doc).not.toContain("serial.send(");
    const state = EditorState.create({
      doc,
      extensions: [javascript({ typescript: language === "ts" })],
    });
    expect(scriptSyntaxDiagnostics(state, "invalid")).toEqual([]);
  }
});
