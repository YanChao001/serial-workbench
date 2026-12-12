# Serial Workbench

[中文](./README.md) · [Engineering docs](./docs/README.md) · [Contributing](./CONTRIBUTING.md)

**Development is paused.** The [roadmap](./docs/plan.md) records the last verified work, where to resume, and what remains before a public release.

Use the Tauri desktop app, CLI or MCP to send and receive text or hex data, send files, record traffic and replay captures in read-only mode. All three share a Rust Host and workspace. You can also [pair a browser](./docs/development.md#浏览器访问) or [share a serial port over a LAN](./docs/development.md#局域网共享).

The Host and bundled Node plugins cover common tasks. [Signed plugins](./docs/architecture.md#宿主随包和市场插件) add support for specific devices and tools. The public marketplace and the first release are [still in planning](./docs/plan.md#首发范围与平台决策).

## Run from source

Install rustup and the [platform prerequisites](./docs/development.md#环境与启动). Use the Node version in [.nvmrc](./.nvmrc) and the pnpm version in [package.json](./package.json). Run these commands from the repository root.

```sh
pnpm install --frozen-lockfile
rustup toolchain install
pnpm run doctor
pnpm app:dev
```

For a UI preview, run `pnpm dev`. Use `pnpm app:dev` to work with devices. If dependency installation fails, run `node scripts/doctor.mjs` and see [troubleshooting](./docs/development.md#排障与清理).

## Build and maintain

- Use `pnpm app:build` for installers and `pnpm app:portable` for the Windows portable package. See [build and release](./docs/development.md#构建与发布) for artifacts and signing.
- To maintain the standalone marketplace catalog, run `git submodule update --init -- marketplace` from the repository root, then enter `marketplace/`. [Marketplace maintenance](https://github.com/YanChao001/serial-workbench-plugins/blob/4b5f2e294b1f134f888185283ea0777a2152cd21/README.md#维护)

## License and security

Licensed under [Apache-2.0](./LICENSE), with attribution in [NOTICE](./NOTICE). Follow [SECURITY.md](./SECURITY.md) for private vulnerability reports and [AGENTS.md](./AGENTS.md) for coding-agent instructions.
