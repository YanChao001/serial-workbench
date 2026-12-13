import js from "@eslint/js";
import reactHooks from "eslint-plugin-react-hooks";
import globals from "globals";
import tseslint from "typescript-eslint";

const nativeImportPattern = {
  group: ["@tauri-apps/**"],
  message:
    "系统能力统一收敛在 src/lib/tauri.ts。页面、组件、hooks 请调用那里的函数，不要直接引入 Tauri API。",
};

export default tseslint.config(
  {
    ignores: [
      "dist/**",
      "dist-web/**",
      "artifacts/**",
      ".cache/**",
      ".pnpm-store/**",
      ".superpowers/**",
      ".claude/worktrees/**",
      "node_modules/**",
      "marketplace/**",
      "src-tauri/**",
      "packages/*/src/generated/**",
    ],
  },
  {
    files: ["**/*.{js,mjs,cjs,ts,tsx}"],
    // 上游控件保留编码风格；下方独立的原生边界规则仍覆盖此目录。
    ignores: ["src/components/ui/**"],
    extends: [js.configs.recommended, ...tseslint.configs.recommended],
    languageOptions: {
      ecmaVersion: 2023,
      sourceType: "module",
    },
    plugins: { "react-hooks": reactHooks },
    rules: {
      "react-hooks/rules-of-hooks": "error",
      "react-hooks/exhaustive-deps": "error",
      "@typescript-eslint/no-unused-vars": [
        "error",
        { argsIgnorePattern: "^_", varsIgnorePattern: "^_" },
      ],
    },
  },
  {
    files: ["src/components/ui/**/*.{ts,tsx}"],
    languageOptions: { parser: tseslint.parser },
  },
  {
    // Specta 生成通用错误适配代码，仅对生成目录放宽此规则。
    files: ["src/lib/generated/bindings.ts"],
    rules: { "@typescript-eslint/no-explicit-any": "off" },
  },
  {
    // 应用源码是浏览器环境：误用 process、Buffer 这类 Node API 会直接报错
    files: ["src/**/*.{ts,tsx}", "packages/*/src/**/*.{ts,tsx}"],
    languageOptions: { globals: globals.browser },
  },
  {
    // 构建脚本、配置及 Host 后台引导运行于 Node。
    files: [
      "*.config.{js,ts}",
      "scripts/**/*.mjs",
      "e2e/**/*.mjs",
      "wdio*.mjs",
      "crates/host/src/node_backend/**/*.mjs",
    ],
    languageOptions: { globals: globals.node },
  },
  {
    // TypeScript 规则集关闭了 no-undef，纯 JS 脚本仍需检查平台分支中的未声明引用。
    files: [
      "*.config.js",
      "scripts/**/*.mjs",
      "e2e/**/*.mjs",
      "wdio*.mjs",
      "crates/host/src/node_backend/**/*.mjs",
    ],
    rules: { "no-undef": "error" },
  },
  {
    // 驱动脚本还会把回调交给浏览器执行。
    files: ["e2e/**/*.mjs", "scripts/ci-windows-desktop-update.mjs"],
    languageOptions: { globals: globals.browser },
  },
  {
    files: ["e2e/specs/**/*.mjs"],
    languageOptions: { globals: { describe: "readonly", it: "readonly" } },
  },
  {
    // owner.rs 将 transport.mjs 与引导脚本合并后执行。
    files: ["crates/host/src/node_backend/bootstrap.mjs"],
    languageOptions: { globals: { createPluginTransportLane: "readonly" } },
  },
  {
    files: ["src/**/*.{ts,tsx}", "packages/*/src/**/*.{ts,tsx}"],
    ignores: ["src/components/ui/**", "src/lib/generated/**"],
    rules: {
      "no-restricted-syntax": [
        "error",
        {
          selector: "TSEnumDeclaration",
          message: "手写 TypeScript 使用字面量联合类型，不使用 enum。",
        },
      ],
    },
  },
  {
    // 架构约束：系统能力只能从 lib/tauri.ts 出去。
    // 将 architecture.md 中的模块边界要求落实为静态检查。
    files: ["src/**/*.{ts,tsx}", "packages/*/src/**/*.{ts,tsx}"],
    // 测试文件需要直接 mock @tauri-apps 模块，属于规则的有效例外
    ignores: [
      "src/lib/tauri.ts",
      "src/lib/generated/**",
      "src/**/*.test.{ts,tsx}",
      "src/**/*.spec.{ts,tsx}",
      "packages/*/src/**/*.test.{ts,tsx}",
      "packages/*/src/**/*.spec.{ts,tsx}",
    ],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [nativeImportPattern],
        },
      ],
      // no-restricted-imports 只检查静态导入，动态 import() 需单独约束。
      "no-restricted-syntax": [
        "error",
        {
          selector: "TSEnumDeclaration",
          message: "手写 TypeScript 使用字面量联合类型，不使用 enum。",
        },
        {
          selector:
            "Program > :not(ImportDeclaration):not(ExpressionStatement[directive]) ~ ImportDeclaration",
          message: "导入声明统一放在模块顶部。",
        },
        {
          selector:
            ":matches(JSXElement[openingElement.name.name='WorkbenchNotice'], JSXElement[openingElement.name.name='ScopedNotice'], JSXElement[openingElement.name.name='NotificationContent'], CallExpression[callee.name='notifyCustom'], CallExpression[callee.name='notifyUpdating']) JSXOpeningElement[name.name='details']",
          message:
            "通知详情使用共享 NotificationDetails，避免原位展开改变通知尺寸。",
        },
        {
          selector: String.raw`ImportExpression[source.value=/^@tauri-apps\//]`,
          message:
            "系统能力统一收敛在 src/lib/tauri.ts。页面、组件、hooks 请调用那里的函数，不要直接引入 Tauri API。",
        },
      ],
    },
  },
  {
    files: ["src/**/*.{ts,tsx}"],
    ignores: [
      "src/components/ui/sonner.tsx",
      "src/lib/notifications.tsx",
      "src/lib/tauri.ts",
      "src/lib/generated/**",
      "src/**/*.test.{ts,tsx}",
      "src/**/*.spec.{ts,tsx}",
    ],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [nativeImportPattern],
          paths: [
            {
              name: "sonner",
              message:
                "应用通知使用 lib/notifications 或共享 ScopedNotice，保持通知样式和生命周期一致。",
            },
          ],
        },
      ],
    },
  },
);
