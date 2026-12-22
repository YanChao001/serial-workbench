# Serial Workbench

[中文](./README.md) · [Engineering docs in Chinese](./docs/README.md) · [Contributing](./CONTRIBUTING.md)

**Development is active.** The [roadmap](./docs/plan.md#当前执行与下一步) tracks current work, verification results and open decisions for the first release.

Serial Workbench is a cross-platform serial debugging tool. Use the Tauri desktop app, CLI or MCP to send and receive text or hex data, send files, record traffic and replay captures in read-only mode. All three share a Rust Host and workspace. You can also [pair a browser](./docs/development.md#浏览器访问) or [share a serial port over a LAN](./docs/development.md#局域网共享).

The Host and bundled Node plugins cover common tasks. [Signed plugins](./docs/architecture.md#宿主随包和市场插件) add support for specific devices and tools. The public marketplace and the first release are [still in planning](./docs/plan.md#首发范围与平台决策).

## Run from source

Install rustup, `gpgv`, the system `tar` and the [platform prerequisites](./docs/development.md#环境与启动). Linux also needs `dpkg-deb`. Use the Node version in [.nvmrc](./.nvmrc) and the pnpm version in [package.json](./package.json). Run these commands from the repository root.

```sh
pnpm install --frozen-lockfile
rustup toolchain install
pnpm run doctor
pnpm app:dev
```

For a UI preview, run `pnpm dev`. Use `pnpm app:dev` to work with devices. If dependency installation fails, run `node scripts/doctor.mjs` and see [troubleshooting](./docs/development.md#排障与清理).

Run `node scripts/doctor.mjs --disk` to check free space on the drive used for Rust build output. The [desktop build scripts](./docs/development.md#桌面构建空间) warn below 20 GiB and stop the build below 5 GiB.

## Try it without hardware

1. In the desktop device list, select `virtual:echo` and click **Open**. When connected, the toolbar offers **Close session**.
2. In the receive toolbar, choose **Capture → Start capture**. Pick a new location. Once recording starts, close the capture panel.
3. Set the send mode to **Text**, set **Line ending** to **None** and turn off the send checksum. Type `PING` in **Send draft**. Check that the byte count is 4, then click **Send**. Look for `PING` in RX. In HEX view the bytes are `50 49 4E 47`.
4. Choose **Capture → Stop capture** and wait for **Recording complete**. Close the panel, then choose **Workspace menu → Open replay**, select the capture directory and use **Step one record** to inspect it.
5. Return to the `virtual:echo` tab and choose **Close session**.

TX shows what you sent. RX shows what came back. The virtual device echoes the bytes it receives. A physical device replies according to its protocol.

To connect another serial application on Linux or macOS, choose **Devices → Virtual ports → Create port pair**. Open one endpoint in each application. Close both before choosing **Release**.

## Build and maintain

- Use `pnpm app:build` for installers and `pnpm app:portable` for the Windows ZIP package. The ZIP requires WebView2 and stores settings in the current user’s profile. See [build and release](./docs/development.md#构建与发布) for artifacts and signing.
- To maintain the standalone marketplace catalog, run `git submodule update --init -- marketplace` from the repository root, then enter `marketplace/`. [Marketplace maintenance](https://github.com/YanChao001/serial-workbench-plugins/blob/4b5f2e294b1f134f888185283ea0777a2152cd21/README.md#维护)

## License and security

Licensed under [Apache-2.0](./LICENSE), with attribution in [NOTICE](./NOTICE). Follow [SECURITY.md](./SECURITY.md) for private vulnerability reports and [AGENTS.md](./AGENTS.md) for coding-agent instructions.
