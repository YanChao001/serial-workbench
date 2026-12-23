import { browser } from "@wdio/globals";

export const state = () =>
  browser.execute(() => {
    const input = document.querySelector("textarea.workbench-draft");
    return {
      ...input.imeProbe,
      text: input.value,
      caret:
        input.selectionStart === input.selectionEnd
          ? input.selectionStart
          : null,
      preview: document.querySelector(".workbench-draft-bytes").textContent,
      focused: document.hasFocus() && document.activeElement === input,
    };
  });

export async function waitDraft(description, predicate) {
  let observed;
  await browser
    .waitUntil(async () => {
      observed = await state();
      return observed.focused && predicate(observed);
    })
    .catch((error) => {
      throw new Error(description + " " + JSON.stringify(observed), {
        cause: error,
      });
    });
  return observed;
}

export async function settled(expected) {
  return waitDraft(
    "Expected committed draft " + expected,
    (s) =>
      !s.active &&
      s.ends === s.starts &&
      s.text === expected &&
      s.preview === Buffer.byteLength(expected) + " B",
  );
}

export async function observeDraftComposition() {
  // 只观察隔离桌面的原生输入，不向编辑器注入事件。
  await browser.execute(() => {
    const input = document.querySelector("textarea.workbench-draft");
    const probe = {
      starts: 0,
      updates: 0,
      ends: 0,
      active: false,
      keys: 0,
      inputs: 0,
    };
    input.addEventListener("keydown", (event) => {
      if (event.isTrusted) probe.keys++;
    });
    input.addEventListener("input", (event) => {
      if (event.isTrusted) probe.inputs++;
    });
    input.imeProbe = probe;
    for (const type of [
      "compositionstart",
      "compositionupdate",
      "compositionend",
    ]) {
      input.addEventListener(type, (event) => {
        if (!event.isTrusted) return;
        if (type === "compositionstart") {
          probe.starts++;
          probe.active = true;
        }
        if (type === "compositionupdate") probe.updates++;
        if (type === "compositionend") {
          probe.ends++;
          probe.active = false;
        }
      });
    }
  });
}
