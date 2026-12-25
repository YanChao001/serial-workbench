import { readdirSync, readFileSync } from "node:fs";
import type { Page } from "@playwright/test";
import { appConfig } from "./json-fixtures";

// 仅在模拟已配置更新服务的页面中替换预览产物的空配置。原始产物留给不可用场景。
// 不改仓库配置、磁盘文件或原生策略。打包形态变化时明确报错。
let configured: { file: string; body: string } | undefined;
export async function seedConfiguredUpdateBuild(page: Page) {
  if (appConfig.updates.publicKey.trim()) return;
  if (!configured) {
    const empty = /updates:\{endpoint:[\x60'"]{2},publicKey:[\x60'"]{2}\}/;
    for (const file of readdirSync("dist-web/assets")) {
      if (!file.endsWith(".js")) continue;
      const body = readFileSync("dist-web/assets/" + file, "utf8");
      if (!body.includes(appConfig.identifier) || !empty.test(body)) continue;
      configured = {
        file,
        body: body.replace(
          empty,
          'updates:{endpoint:"https://example.com/latest.json",publicKey:"fixture"}',
        ),
      };
      break;
    }
  }
  if (!configured)
    throw new Error(
      "Could not locate empty app update settings in the preview build",
    );
  const { file, body } = configured;
  await page.route("**/assets/" + file, (route) =>
    route.fulfill({ contentType: "application/javascript", body }),
  );
}
