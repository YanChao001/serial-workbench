import type { Page } from "@playwright/test";
import { build } from "esbuild";

// 在网页预览中挂载真实的配对端组件，Host 交互由各自的夹具提供。
export async function mountBrowserFixture(
  page: Page,
  name: "browser-pairing" | "paired-view" | "render-recovery",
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
    // 浏览器预览已载入生产样式。夹具只挂载指定路由，不打包其他懒加载页面。
    external: ["@/pages/*"],
    loader: { ".css": "empty", ".svg": "dataurl" },
  });
  await page.route("**/assets/index-*.js", (route) =>
    route.fulfill({
      contentType: "text/javascript",
      body: bundle.outputFiles[0]!.text,
    }),
  );
}
