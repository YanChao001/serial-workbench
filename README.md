# Serial Workbench

[English](./README.en.md) · [工程文档](./docs/README.md) · [贡献](./CONTRIBUTING.md)

**项目已暂停开发。** [路线与进度](./docs/plan.md)记录暂停时的验收结果、恢复开发的起点和首发待决事项。

在 Tauri 桌面、CLI 或 MCP 中收发文本和十六进制数据、发送文件、录制串口数据并只读回放。三个入口共用 Rust Host 和工作区。也可以[配对浏览器](./docs/development.md#浏览器访问)，或[在局域网共享串口](./docs/development.md#局域网共享)。

Host 和随包 Node 插件提供常用功能，特定设备和专业工具可通过[独立签名插件](./docs/architecture.md#宿主随包和市场插件)扩展。公共市场和正式发行尚在[规划中](./docs/plan.md#首发范围与平台决策)。

## 从源码运行

安装 rustup 和[平台依赖](./docs/development.md#环境与启动)，按 [.nvmrc](./.nvmrc) 和 [package.json](./package.json) 准备 Node 与 pnpm。在仓库根目录运行以下命令。

```sh
pnpm install --frozen-lockfile
rustup toolchain install
pnpm run doctor
pnpm app:dev
```

只预览界面用 `pnpm dev`，连接设备用 `pnpm app:dev`。依赖安装失败时，可直接运行 `node scripts/doctor.mjs`，参见[排障指南](./docs/development.md#排障与清理)。

## 构建与维护

- 用 `pnpm app:build` 构建安装包，Windows 便携包用 `pnpm app:portable`。产物与签名见[构建与发布](./docs/development.md#构建与发布)。
- 维护独立市场目录时，在仓库根目录运行 `git submodule update --init -- marketplace`，再进入 `marketplace/`。 [市场维护入口](https://github.com/YanChao001/serial-workbench-plugins/blob/4b5f2e294b1f134f888185283ea0777a2152cd21/README.md#维护)

## 许可与安全

采用 [Apache-2.0](./LICENSE)，保留 [NOTICE](./NOTICE) 和第三方归属。漏洞按 [SECURITY.md](./SECURITY.md) 私密报告；编码智能体从 [AGENTS.md](./AGENTS.md) 开始。
