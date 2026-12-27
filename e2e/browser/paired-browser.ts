import type { Page } from "@playwright/test";
import { build } from "esbuild";

// 在网页预览中挂载真实的配对端组件，Host 交互由各自的夹具提供。
export async function mountBrowserFixture(
  page: Page,
  name: "browser-pairing" | "paired-view",
) {
  const bundle = await build({
    entryPoints: [`e2e/browser/${name}.fixture.tsx`],
    bundle: true,
    platform: "browser",
    format: "esm",
    write: false,
    minify: true,
    tsconfig: "tsconfig.json",
    define: { "import.meta.env": "{}" },
  });
  await page.route("**/assets/index-*.js", (route) =>
    route.fulfill({
      contentType: "text/javascript",
      body: bundle.outputFiles[0]!.text,
    }),
  );
}
