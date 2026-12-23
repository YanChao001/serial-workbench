import { createHash } from "node:crypto";
import webNotices from "./scripts/web-notices.json" with { type: "json" };
import path from "node:path";
import process from "node:process";
import { readFileSync } from "node:fs";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { packedLocales } from "./scripts/vite-locales.ts";
import {
  shouldIgnoreDevWatchPath,
  linkedPackagesDevConfig,
} from "./scripts/vite-linked-packages.ts";

const host = process.env.TAURI_DEV_HOST;
const inventoryPath = "third-party/frontend-licenses.json";

// https://vite.dev/config/
export default defineConfig(({ mode, command, isPreview }) => {
  const linked =
    command === "serve" && !isPreview
      ? linkedPackagesDevConfig(import.meta.dirname)
      : undefined;
  const notices = Object.entries(webNotices).map(([source, fileName]) => ({
    source,
    fileName,
    bytes: readFileSync(path.resolve(import.meta.dirname, source)),
  }));
  return {
    define: {
      __WEB_NOTICES__: JSON.stringify(
        notices.map(({ source, fileName, bytes }) => ({
          path:
            command === "serve" && !isPreview && !source.startsWith("public/")
              ? source
              : fileName,
          sha256: createHash("sha256").update(bytes).digest("hex"),
        })),
      ),
    },
    cacheDir: linked?.cacheDir,
    optimizeDeps: linked?.optimizeDeps,
    plugins: [
      ...(linked ? [linked.plugin] : []),
      react(),
      tailwindcss(),
      packedLocales(import.meta.dirname),
      {
        name: "project-license-files",
        apply: "build",
        generateBundle: {
          // 依赖许可由 Vite 在产出阶段生成，摘要必须来自这次构建的原始字节。
          order: "post",
          handler(_, bundle) {
            for (const { fileName, source, bytes } of notices) {
              if (!source.startsWith("public/"))
                this.emitFile({ type: "asset", fileName, source: bytes });
            }
            const html = bundle["index.html"];
            const inventory = bundle[inventoryPath];
            if (html?.type !== "asset" || inventory?.type !== "asset")
              throw new Error(
                "Missing application entry or frontend license inventory",
              );
            const page = Buffer.from(html.source).toString("utf8");
            if (!page.includes("</head>"))
              throw new Error("Missing application head");
            const digest = createHash("sha256")
              .update(inventory.source)
              .digest("hex");
            html.source = page.replace(
              "</head>",
              `<meta name="swb-frontend-licenses-sha256" content="${digest}">\n</head>`,
            );
          },
        },
      },
      ...(mode === "web-preview"
        ? [
            {
              name: "browser-preview-csp",
              transformIndexHtml() {
                return [
                  {
                    tag: "meta",
                    attrs: {
                      "http-equiv": "Content-Security-Policy",
                      content:
                        "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob:; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'self'",
                    },
                    injectTo: "head-prepend" as const,
                  },
                ];
              },
            },
          ]
        : []),
    ],

    resolve: {
      alias: {
        "@": path.resolve(import.meta.dirname, "./src"),
        buffer: "buffer/",
        string_decoder: "string_decoder/",
      },
    },

    // 浏览器预览与桌面共用入口；相对地址支持项目子路径和独立域名。
    base: mode === "web-preview" ? "./" : "/",
    build: {
      outDir: mode === "web-preview" ? "dist-web" : "dist",
      license: { fileName: inventoryPath },
      // 校验器和语言包独立缓存，切换文案无需重新传输整份 Host 契约。
      rolldownOptions: {
        output: {
          codeSplitting: {
            groups: [
              // 首屏共用的会话定位与读取模块，按需面板也复用同一份。
              {
                name: "host-session",
                includeDependenciesRecursively: false,
                test: /\/src\/lib\/host-(?:reader|scope|target)\.ts$/,
              },
              // 首屏已依赖的提示与进度模块按用途合并，避免按需面板把它们拆成小请求。
              {
                name: "workbench-notices",
                includeDependenciesRecursively: false,
                test: /\/src\/(?:lib\/(?:notifications|user-log)|components\/scoped-notice|features\/workbench\/workbench-notice)\.tsx?$/,
              },
              {
                name: "operation-progress",
                includeDependenciesRecursively: false,
                test: /\/src\/features\/workbench\/(?:operation-text|metric-format)\.ts$/,
              },
              // 首屏与按需工具共用会话和规则结果模型，编辑器及规则定义校验按需加载。
              {
                name: "workbench-models",
                includeDependenciesRecursively: false,
                // 规则列表初始化时即读取动作 ID，不能从稍后才执行的入口分块反向导入。
                test: /\/(?:src\/features\/workbench\/(?:workspace-model|view-device|serial-configuration|reconnect-status|stream-model|rule-trigger-model)|packages\/plugin-sdk\/examples\/reference-rule-sqlite\/actions)\.ts$/,
              },
              {
                name: "workbench-actions",
                includeDependenciesRecursively: false,
                test: /\/src\/features\/workbench\/(?:transfer-capture-actions|use-tool-action-availability|workbench-dialog-exit|workbench-icon-button|operation-details)\.tsx?$/,
              },
              {
                name: "host-validators",
                test: /\/contracts\/src\/generated\/validators\.mjs$/,
              },
              {
                name: "locales",
                test: /\/src\/i18n\/(?:en|zh-CN)(?:-shell)?\.ts$/,
              },
            ],
          },
        },
      },
    },
    worker: { format: "es" },

    // 保留终端输出，便于查看 Tauri 开发与构建过程中的 Rust 错误。
    clearScreen: false,
    // Tauri 使用固定开发端口，端口被占用时直接报错。
    server: {
      warmup: { clientFiles: ["./src/main.tsx", "./src/pages/overview.tsx"] },
      port: 1420,
      strictPort: true,
      host: host || false,
      hmr: host
        ? {
            protocol: "ws",
            host,
            port: 1421,
          }
        : undefined,
      watch: {
        // 用仓库内路径过滤，允许位于其他工作区 .cache 下的源码热更新。
        ignored: (file) => shouldIgnoreDevWatchPath(import.meta.dirname, file),
      },
    },
  };
});
