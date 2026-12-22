# Serial Workbench

[English](./README.en.md) · [工程文档](./docs/README.md) · [贡献](./CONTRIBUTING.md)

**项目开发中。** [路线与进度](./docs/plan.md#当前执行与下一步)记录当前任务、验收结果和首发待决事项。

Serial Workbench 是跨平台串口调试工具，支持文本与 HEX 收发、文件发送、录制和只读回放。Tauri 桌面、命令行（CLI）和 MCP 客户端共用同一个 Rust 后台服务（Host）和工作区。也可以[配对浏览器](./docs/development.md#浏览器访问)，或[在局域网共享串口](./docs/development.md#局域网共享)。

Host 和随包 Node 插件提供常用功能，特定设备和专业工具可通过[独立签名插件](./docs/architecture.md#宿主随包和市场插件)扩展。公共市场和正式发行尚在[规划中](./docs/plan.md#首发范围与平台决策)。

## 从源码运行

先按[环境清单](./docs/development.md#环境与启动)准备 rustup、平台依赖和运行时工具。Node 版本见 [.nvmrc](./.nvmrc)，pnpm 版本见 [package.json](./package.json)。在仓库根目录运行以下命令。

```sh
pnpm install --frozen-lockfile
rustup toolchain install
pnpm run doctor
pnpm app:dev
```

只预览界面用 `pnpm dev`，连接设备用 `pnpm app:dev`。依赖安装失败时，可直接运行 `node scripts/doctor.mjs`，参见[排障指南](./docs/development.md#排障与清理)。

用 `node scripts/doctor.mjs --disk` 单独查看 Rust 构建目录所在磁盘的可用空间。[桌面构建脚本](./docs/development.md#桌面构建空间)在可用空间低于 20 GiB 时警告，低于 5 GiB 时停止本次构建。

## 不接硬件试收发

1. 在桌面工作台顶部的设备列表选择 `virtual:echo`，点「打开」。连接后会出现「关闭会话」按钮。
2. 在接收工具栏点「录制 → 开始录制」，选择新的保存位置，等到「录制中」后关闭录制面板。
3. 在底部选「文本」，行尾选「无」，关闭发送校验。在「发送草稿」输入 `PING`，确认显示 4 字节，点「发送」。接收区的 RX 应出现 `PING`。切到 HEX 查看，四个字节是 `50 49 4E 47`。
4. 回到「录制」，点「停止录制」，等到「录制完成」再关闭面板。从「工作区菜单 → 打开回放」选择刚保存的录制目录，用「单步读取」查看记录。
5. 结束后回到 `virtual:echo` 标签，点「关闭会话」。

TX 表示发送，RX 表示收到的数据。虚拟设备会把数据原样送回。真实设备是否回复取决于它的协议。[常见问题](./docs/development.md#收发与录制排障) · [更多收发操作](./docs/development.md#接收与发送)

要接入另一个串口程序，Linux 和 macOS 可在「设备 → 虚拟串口」[创建串口对](./docs/development.md#虚拟串口对)，两个程序各开一端。用完先关闭两端，再点「释放」。

## 构建与维护

- 用 `pnpm app:build` 构建安装包，Windows 免安装包用 `pnpm app:portable`。免安装包仍需 WebView2，设置保存在当前用户目录。产物与签名见[构建与发布](./docs/development.md#构建与发布)。
- 维护独立市场目录时，在仓库根目录运行 `git submodule update --init -- marketplace`，再进入 `marketplace/`。 [市场维护入口](https://github.com/YanChao001/serial-workbench-plugins/blob/4b5f2e294b1f134f888185283ea0777a2152cd21/README.md#维护)

## 许可与安全

采用 [Apache-2.0](./LICENSE)，保留 [NOTICE](./NOTICE) 和第三方归属。漏洞按 [SECURITY.md](./SECURITY.md) 私密报告；编码智能体从 [AGENTS.md](./AGENTS.md) 开始。
