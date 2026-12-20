/// <reference lib="dom" />
import { expect, test } from "@playwright/test";
import { seedWorkbenchFixture } from "./workbench.fixture";
import { workbenchStreamItems } from "./workbench-stream.fixture";
import { en } from "../../src/i18n/en";

test("delivers rapid animated theme clicks without selecting title bar text", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await seedWorkbenchFixture(page, {
    language: "zh",
    theme: "dark",
    sidebarCollapsed: true,
  });
  await page.goto("./#/");
  const button = page.getByRole("button", { name: "切换主题", exact: true });
  await button.waitFor();
  await button.evaluate((element) =>
    element.addEventListener("click", () =>
      element.setAttribute(
        "data-probe-clicks",
        String(Number(element.getAttribute("data-probe-clicks") ?? 0) + 1),
      ),
    ),
  );
  const box = await button.boundingBox();
  for (let i = 0; i < 12; i++) {
    await page.mouse.click(box!.x + box!.width / 2, box!.y + box!.height / 2);
    await page.waitForTimeout(35);
  }
  await expect(button).toHaveAttribute("data-probe-clicks", "12");
  await expect(page.locator("html")).toHaveClass(/dark/);
  expect(await page.evaluate(() => window.getSelection()?.toString())).toBe("");
});

test("a default view follows the preset accent after a different custom color was saved", async ({
  page,
}) => {
  await seedWorkbenchFixture(page, {
    language: "en",
    sharedSettings: { accent: "lime", customAccent: "#FF0000" },
  });
  await page.goto("./#/");
  await page
    .getByRole("button", { name: "Open Virtual serial", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Save current layout", exact: true })
    .click();
  const marker = page.locator(".workbench-view-color").first();
  await expect(marker).toBeVisible();
  const colors = await marker.evaluate((element) => {
    const primary = document.createElement("span");
    primary.style.backgroundColor = "var(--primary)";
    element.append(primary);
    const result = {
      marker: getComputedStyle(element).backgroundColor,
      primary: getComputedStyle(primary).backgroundColor,
    };
    primary.remove();
    return result;
  });
  expect(colors.marker).toBe(colors.primary);
});

test("deleting a saved workspace returns to the default and never lists the archived original again", async ({
  page,
}) => {
  await seedWorkbenchFixture(page, { language: "en", theme: "dark" });
  await page.goto("./#/");
  await page
    .getByRole("button", { name: en["workbench.tools.workspace"], exact: true })
    .click();
  const editor = page.getByRole("dialog", {
    name: en["workbench.tools.workspace"],
    exact: true,
  });
  const actions = editor.getByRole("button", {
    name: en["workbench.tools.manageWorkspaces"],
    exact: true,
  });
  const actionPanel = page.getByRole("dialog", {
    name: en["workbench.tools.manageWorkspaces"],
    exact: true,
  });
  await actions.click();
  await actionPanel
    .getByRole("button", {
      name: en["workbench.tools.newWorkspace"],
      exact: true,
    })
    .click();
  const create = page.getByRole("dialog", {
    name: en["workbench.tools.newWorkspace"],
    exact: true,
  });
  await create
    .getByRole("textbox", {
      name: en["workbench.tools.workspaceName"],
      exact: true,
    })
    .fill("Temporary bench");
  await create
    .getByRole("button", {
      name: en["workbench.tools.createWorkspace"],
      exact: true,
    })
    .click();
  const choose = editor.getByRole("combobox", {
    name: en["workbench.tools.chooseWorkspace"],
    exact: true,
  });
  await expect(choose).toHaveText("Temporary bench");
  const remove = actionPanel.getByRole("button", {
    name: en["workbench.tools.removeWorkspace"],
    exact: true,
  });
  await actions.click();
  await remove.click();
  const confirmation = page.getByRole("dialog", {
    name: en["workbench.tools.removeWorkspace"],
    exact: true,
  });
  await confirmation
    .getByRole("button", {
      name: en["workbench.tools.removeWorkspace"],
      exact: true,
    })
    .click();
  await expect(choose).toHaveText(en["workbench.tools.defaultWorkspace"]);
  await actions.click();
  await expect(remove).toBeDisabled();
  await actions.press("Escape");
  await expect(actionPanel).toBeHidden();
  await choose.click();
  await expect(
    page.getByRole("option", { name: "Temporary bench", exact: true }),
  ).toHaveCount(0);
  expect(
    await page.evaluate(() =>
      window.workbenchFixture.workspaceWrites.some((value) => value.archived),
    ),
  ).toBe(true);
});

for (const pathological of [false, true]) {
  test(
    pathological
      ? "terminates pathological regex without blocking draft editing"
      : "keeps focus and the first row visible during advanced search",
    async ({ page }, info) => {
      await page.setViewportSize({ width: 1400, height: 925 });
      await seedWorkbenchFixture(page, {
        language: "en",
        theme: "dark",
        sidebarCollapsed: true,
      });
      await page.goto("./#/");
      await page
        .getByRole("button", { name: "Open Virtual serial", exact: true })
        .click();
      const selectedPort = page.locator(
        '.workbench-device-select [data-slot="select-value"]',
      );
      await expect(selectedPort).toHaveText("Virtual serial");
      expect((await selectedPort.boundingBox())!.width).toBeGreaterThan(60);
      await expect
        .poll(() =>
          page.evaluate(() => window.workbenchFixture.rawSubscriptions.length),
        )
        .toBeGreaterThan(0);
      const item = workbenchStreamItems()[2]!;
      if (item.kind !== "source" || item.event.kind !== "rx")
        throw new Error("RX fixture unavailable");
      const text = pathological
        ? "a".repeat(20000) + "!"
        : "Cat cats 中cat cat中 CAT";
      item.event.payload = {
        bytesBase64: Buffer.from(text).toString("base64"),
        byteStart: "0",
        byteEnd: String(Buffer.byteLength(text)),
      };
      await page.evaluate(
        (item: unknown) => window.workbenchFixture.emitRaw([item]),
        item as unknown,
      );
      await expect(page.locator('[data-direction="rx"]')).toBeVisible();
      const receiver = page.locator(".workbench-receive-frame");
      const frame = await receiver.boundingBox();
      await page
        .getByRole("button", { name: en["workbench.search"], exact: true })
        .click();
      const search = page.getByRole("textbox", {
        name: en["workbench.search"],
        exact: true,
      });
      if (pathological)
        await page
          .getByRole("button", {
            name: en["workbench.searchRegex"],
            exact: true,
          })
          .click();
      await expect(search).toBeVisible();
      const opened = await receiver.boundingBox();
      await search.fill(pathological ? "(a+)+$" : "cat");
      const widget = page.locator(".workbench-stream-search");
      expect((await widget.boundingBox())!.height).toBeLessThan(60);
      await expect(widget.getByRole("status")).toContainText(
        pathological ? en["workbench.searchTimeout"] : "1/5",
      );
      if (!pathological) {
        await expect(search).toBeFocused();
        await search.press("Shift+Enter");
        await expect(widget.getByRole("status")).toContainText("5/5");
        await search.press("Enter");
        await expect(widget.getByRole("status")).toContainText("1/5");
        await search.press("Enter");
        await expect(widget.getByRole("status")).toContainText("2/5");
        await expect(search).toBeFocused();
        await page
          .getByRole("button", {
            name: en["workbench.searchWord"],
            exact: true,
          })
          .click();
        await expect(widget.getByRole("status")).toContainText("1/2");
        await widget
          .getByRole("radio", {
            name: `HEX ${en["workbench.search"]}`,
            exact: true,
          })
          .click();
        await search.fill("43 41 54");
        await expect(widget.getByRole("status")).toContainText("1/1");
        await widget
          .getByRole("radio", {
            name: `${en["workbench.text"]} ${en["workbench.search"]}`,
            exact: true,
          })
          .click();
        await search.fill("cat");
        await expect(widget.getByRole("status")).toContainText("1/2");
        expect(await receiver.boundingBox()).toEqual(opened);
        const box = await widget.boundingBox();
        if (!box || !frame || !opened) throw new Error("Missing search layout");
        expect(box.width).toBeLessThan(650);
        expect(opened.x).toBe(frame.x);
        expect(opened.width).toBe(frame.width);
        expect(opened.y + opened.height).toBeCloseTo(frame.y + frame.height, 0);
        expect(opened.y).toBeGreaterThanOrEqual(box.y + box.height);
        expect(opened.y - frame.y).toBeLessThanOrEqual(box.height + 8);
        const row = page.locator('[data-direction="rx"]');
        await expect(row).toBeInViewport({ ratio: 1 });
        expect(
          await row.evaluate((el) => {
            const rect = el.getBoundingClientRect();
            return el.contains(
              document.elementFromPoint(
                rect.x + rect.width / 2,
                rect.y + rect.height / 2,
              ),
            );
          }),
        ).toBe(true);
        await page.screenshot({ path: info.outputPath("compact-search.png") });
        await search.press("Escape");
        await expect(search).toBeHidden();
        expect(await receiver.boundingBox()).toEqual(frame);
      } else {
        const draft = page.getByRole("textbox", {
          name: "Send draft",
          exact: true,
        });
        await draft.fill("still responsive");
        await expect(draft).toHaveValue("still responsive");
      }
    },
  );
}
