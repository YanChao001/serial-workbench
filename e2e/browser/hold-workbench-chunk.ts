import type { Page } from "@playwright/test";

// 保留原始脚本响应，只推迟下载。测试在 finally 中释放，避免关闭面板后仍卡住请求。
export async function holdWorkbenchChunk(page: Page, name: string) {
  const pattern = `**/assets/${name}-*.js`;
  let requests = 0;
  let release!: () => void;
  const allowed = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(pattern, async (route) => {
    requests++;
    await allowed;
    await route.continue();
  });
  return { pattern, requests: () => requests, release };
}
