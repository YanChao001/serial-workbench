import path from "node:path";
import { pathToFileURL } from "node:url";
import { normalizePath, type Plugin } from "vite";

type Chinese = typeof import("../src/i18n/zh-CN.ts");
type English = typeof import("../src/i18n/en.ts");

// 仅在一次性构建中合并键名。开发与 watch 保留原模块和依赖图。
export function packedLocales(root: string): Plugin {
  const chinese = normalizePath(path.resolve(root, "src/i18n/zh-CN.ts"));
  const english = normalizePath(path.resolve(root, "src/i18n/en.ts"));
  return {
    name: "packed-locales",
    apply: (config, { command }) => command === "build" && !config.build?.watch,
    async load(id) {
      if (id === english) return 'export { en } from "./zh-CN.ts";';
      if (id !== chinese) return;

      const { zhCN }: Chinese = await import(pathToFileURL(chinese).href);
      const { en }: English = await import(pathToFileURL(english).href);
      const keys = Object.keys(zhCN) as (keyof typeof zhCN)[];
      if (
        keys.length !== Object.keys(en).length ||
        keys.some((key) => !Object.hasOwn(en, key))
      )
        throw new Error("Locale keys differ");
      // 两份词典顺序不同。逐键配对，不将文件中的位置作为翻译标识。
      const entries = keys.map((key) => [key, zhCN[key], en[key]]);
      return `export const zhCN = {}, en = {};
        for (const [key, chinese, english] of ${JSON.stringify(entries)}) {
          zhCN[key] = chinese;
          en[key] = english;
        }`;
    },
  };
}
