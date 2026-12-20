import { writeFile } from "node:fs/promises";
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, type TestInfo } from "@playwright/test";

export async function auditAccessibility(
  page: Page,
  info: TestInfo,
  view: string,
) {
  const { violations } = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
    .analyze();
  const body = JSON.stringify(violations, null, 2);
  await writeFile(info.outputPath(`axe-${view}.json`), body);
  await info.attach(view, {
    body,
    contentType: "application/json",
  });
  expect.soft(violations, view).toEqual([]);
}
