# Serial Workbench

A cross-platform serial workbench. The Tauri desktop app, CLI and MCP share a Rust Host for text/hex I/O, file sending, recording, read-only replay and shared workspaces. Trusted Node plugins extend the workbench. The desktop app pairs with browsers, and the Host shares serial ports over LAN. [Roadmap and status](./docs/plan.md)

[中文](./README.md) · [Engineering docs](./docs/README.md) · [Contributing](./CONTRIBUTING.md)

The Host and bundled plugins provide common workflows. Separately signed plugins can add support for specific devices, chipsets, and professional tools. The [first-release plan](./docs/plan.md#首发范围与平台决策) tracks public marketplace and release availability. [Plugin responsibilities](./docs/architecture.md#宿主随包和市场插件)

## Run from source

Use the Node version in [.nvmrc](./.nvmrc), the pnpm version in [package.json](./package.json), and rustup. Install the [platform prerequisites](./docs/development.md#环境与启动), then run from the repository root:

```sh
pnpm install --frozen-lockfile
rustup toolchain install
pnpm run doctor
pnpm app:dev
```

Use `pnpm dev` for a UI preview and `pnpm app:dev` for local devices. Set up [browser pairing](./docs/development.md#浏览器访问) in the desktop settings. If installation fails, run `node scripts/doctor.mjs` directly to check the environment. [Startup and troubleshooting](./docs/development.md#环境与启动)

To maintain the standalone marketplace catalog, run `git submodule update --init -- marketplace` from the repository root, then enter `marketplace/`. [Marketplace maintenance](https://github.com/YanChao001/serial-workbench-plugins/blob/646f0253df5cc85f97759b7d16e8b2169e2b8bc6/docs/README.md)

Use `pnpm app:build` for installers and `pnpm app:portable` for the Windows portable package. See [build and release](./docs/development.md#构建与发布) for artifacts and signing.

## License and security

Licensed under [Apache-2.0](./LICENSE), with attribution in [NOTICE](./NOTICE). Follow [SECURITY.md](./SECURITY.md) for private vulnerability reports and [AGENTS.md](./AGENTS.md) for coding-agent instructions.
