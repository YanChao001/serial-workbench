import { expect, type Page, type Locator } from "@playwright/test";

// 让 Chromium 产生实际的候选输入。传空串取消候选，提交时由输入法替换预编辑文字。
export async function withComposition(
  page: Page,
  run: (
    compose: (text: string) => Promise<void>,
    commit: (text: string) => Promise<void>,
  ) => Promise<void>,
) {
  const ime = await page.context().newCDPSession(page);
  try {
    await run(
      async (text) => {
        await ime.send("Input.imeSetComposition", {
          text,
          selectionStart: text.length,
          selectionEnd: text.length,
        });
      },
      async (text) => {
        await ime.send("Input.insertText", { text });
      },
    );
  } finally {
    await ime.detach();
  }
}

export async function composeDefinition(
  page: Page,
  editor: Locator,
  action: Locator,
  original: string,
  candidate: string,
  confirmed: string,
) {
  const initial = await editor.inputValue();
  const at = initial.indexOf(original);
  expect(at).toBeGreaterThanOrEqual(0);
  await editor.focus();
  await editor.evaluate(
    (field: HTMLTextAreaElement, { start, end }) =>
      field.setSelectionRange(start, end),
    { start: at, end: at + original.length },
  );
  await withComposition(page, async (compose, commit) => {
    await compose(candidate);
    await expect(editor).toHaveValue(initial.replace(original, candidate));
    await action.scrollIntoViewIfNeeded();
    await confirmWhilePressed(page, action, async () => {
      await expect(editor).toBeFocused();
      await commit(confirmed);
    });
  });
  const result = initial.replace(original, confirmed);
  await expect(editor).toBeFocused();
  await expect(editor).toHaveValue(result);
  return result;
}

// 直接点击禁用控件的实际位置。再按一次，在释放前完成选词，检查原按压不会被接管。
export async function confirmWhilePressed(
  page: Page,
  button: Locator,
  confirm: () => Promise<void>,
) {
  await expect(button).toBeDisabled();
  const box = await button.boundingBox();
  if (!box) throw new Error("Missing draft action");
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await expect(button).toBeDisabled();
  await page.mouse.down();
  try {
    await confirm();
    await expect(button).toBeEnabled();
  } finally {
    await page.mouse.up();
  }
}

// 输入法用回车完成选词后，系统仍可能重复派发同一按键。
export async function holdCompositionEnter(page: Page, field: Locator) {
  await field.focus();
  await field.dispatchEvent("compositionstart");
  try {
    await page.keyboard.down("Enter");
    await field.dispatchEvent("compositionend");
    await page.keyboard.down("Enter");
  } finally {
    await page.keyboard.up("Enter");
  }
  await expect(field).toBeFocused();
}

// 核对控件是否拦截浏览器自动重复和组字确认，真实按键另验展开、停止等结果。
export async function expectGuardedEnter(control: Locator) {
  for (const options of [
    { repeat: true },
    { isComposing: true },
    { keyCode: 229 },
  ]) {
    expect(
      await control.evaluate(
        (el, props) =>
          el.dispatchEvent(
            new KeyboardEvent("keydown", {
              key: "Enter",
              cancelable: true,
              bubbles: true,
              ...props,
            }),
          ),
        options,
      ),
    ).toBe(false);
  }
}

export async function holdEnter(page: Page, target: Locator) {
  await target.focus();
  try {
    await page.keyboard.down("Enter");
    await page.keyboard.down("Enter");
  } finally {
    await page.keyboard.up("Enter");
  }
}

// 保持回车按下，沿工具的实际键盘顺序移动焦点，模拟系统继续派发重复按键。
export async function repeatEnterAfterTab(
  page: Page,
  source: Locator,
  button: Locator,
  popupTrigger?: Locator,
) {
  await source.focus();
  await page.keyboard.down("Enter");
  try {
    if (popupTrigger) {
      await page.keyboard.press("Escape");
      await expect(popupTrigger).toBeFocused();
    }
    for (let i = 0; i < 12; i++) {
      await page.keyboard.press("Tab");
      if (await button.evaluate((el) => el === document.activeElement)) break;
    }
    await expect(button).toBeFocused();
    await page.keyboard.down("Enter");
  } finally {
    await page.keyboard.up("Enter");
  }
}
