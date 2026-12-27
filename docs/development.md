# 开发指南

从仓库根目录运行命令。首次启动见[环境与启动](#环境与启动)，设备操作见[工作区](#工作区操作)和[收发](#接收与发送)。

- 连接与自动化　[命令行入门](#从命令行查看目录) · [MCP](#mcp-与共享配置) · [浏览器](#浏览器访问) · [局域网](#局域网共享) · [无头批次](#无头批次auto-11auto-17)
- 开发与交付　[功能接入](#契约与功能接线) · [市场配置](#宿主市场来源) · [构建与发布](#构建与发布)
- 排障　[设备与数据](#收发与录制排障) · [启动与构建](#排障与清理) · [插件启动失败](#插件启动失败) · [清理产物](#清理构建产物)

## 环境与启动

按使用方式准备环境。首次安装和启动命令见[项目首页](../README.md#从源码运行)。

| 使用方式                      | 需要的工具                                                                                                                                                                                              |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 界面预览                      | [Node](../.nvmrc) 和 [pnpm](../package.json)（`packageManager`）。项目接受的版本范围见 `engines`。                                                                                                      |
| Rust Host、CLI、MCP           | rustup 和[固定 Rust 工具链](../rust-toolchain.toml)，以及本机编译工具。                                                                                                                                 |
| 桌面开发                      | 上述工具，加上对应平台的 [Tauri 依赖](https://v2.tauri.app/start/prerequisites/)。Windows 用 C++ Build Tools、Windows SDK 和 WebView2，macOS 用 Xcode Command Line Tools，Linux 需要 WebKitGTK 开发库。 |
| 桌面启动与打包时准备随包 Node | `gpgv` 和系统 `tar`，Linux 另需 `dpkg-deb`。首次准备会获取[固定运行时资源](../resources/runtime/README.md#准备目标资源)。                                                                               |

本机 Node 运行开发脚本。插件使用构建时准备的固定 Node，安装版用户无需另装 Node。

`pnpm run doctor` 只读诊断，未装依赖可用 `node scripts/doctor.mjs`。工作区补丁查 [pnpm-workspace.yaml](../pnpm-workspace.yaml)，Rust target 查 [.cargo/config.toml](../.cargo/config.toml)。

| 场景               | 命令或入口                                                         | 资源                                               |
| ------------------ | ------------------------------------------------------------------ | -------------------------------------------------- |
| 界面开发预览       | `pnpm dev`                                                         | Vite 热更新，可预览界面与本地设置                  |
| 桌面开发与本机设备 | `pnpm app:dev`                                                     | Vite 开发页面、同源 Host/CLI，配对页面使用 `dist/` |
| 浏览器静态构建预览 | `pnpm build:web` 后运行 `pnpm exec vite preview --outDir dist-web` | `dist-web/`，用于网页预览和无头浏览器验收          |
| 桌面配对浏览器     | 桌面[「设置 → 浏览器访问」](#浏览器访问)                           | 由 Host 提供同一构建的工作台资源并执行授权         |

### 桌面构建空间

`node scripts/doctor.mjs --disk` 只读检查 Rust target 所在卷的可用空间，无需安装依赖或运行 Cargo。检查依次采用 `CARGO_TARGET_DIR`、`CARGO_BUILD_TARGET_DIR` 和仓库默认值 `src-tauri/target`。相对路径从仓库根目录解析，目录尚未创建时检查最近的已有父目录。

桌面开发与打包（`pnpm app:dev`、`pnpm app:build`、`pnpm app:portable`）以及契约生成与核对（`pnpm contracts:generate`、`pnpm contracts:check`）在编译 Rust 前检查实际目标卷。目标路径来自 Cargo 元数据。`app:dev` 优先采用传给 Cargo 的 `--target-dir`，相对路径从 `src-tauri/` 解析。单独诊断不会解析这些构建参数。`pnpm app:portable --skip-build`、纯前端命令和直接运行的 Cargo 命令不经过这项检查。

可用空间低于 5 GiB 时停止本次构建，`--disk` 诊断返回退出码 1。剩余空间达到 5 GiB 但不足 20 GiB，或无法读取余量时，只警告并继续。空间不足时先核对[可清理的构建产物](#清理构建产物)，也可将 `CARGO_TARGET_DIR` 指向空间充足的磁盘后重试。

### 桌面启动与重启

`pnpm app:dev` 在缺少 `dist/index.html` 时先构建配对页面，再按[运行时说明](../resources/runtime/README.md)准备固定 Node，随后构建同源 Host 和 CLI。程序从 `.cache/dev-runtime/` 中按内容标识的副本启动，避免 Windows 锁住 Cargo 输出。缓存齐全时可设置 `SWB_RUNTIME_OFFLINE=1`。

| 变化或现象                            | 处理                                                                   |
| ------------------------------------- | ---------------------------------------------------------------------- |
| 修改 TSX 或 CSS                       | Vite 热更新开发页面。刷新 Host 提供的配对页面需运行 `pnpm build`。     |
| 修改 Rust、capability 或平台配置      | 重新构建并重启对应原生进程。关闭桌面窗口后 Host 仍可运行。             |
| `resource path ../dist doesn't exist` | 运行 `pnpm build`，确认 `dist/index.html` 存在后再启动。               |
| `DEV_RUNTIME_MISMATCH`                | 正在运行的 Host 与当前副本不同。确认可以结束其会话，再按下方步骤停止。 |
| `PROTOCOL_UNSUPPORTED`                | 用与运行实例兼容的旧版入口正常退出，再用同一 profile 启动当前构建。    |

停止开发 Host 时，沿用原 `SWB_PROFILE` 运行 `pnpm host:stop --json`，也可用 `pnpm host:stop --profile "<实际绝对目录>" --json` 指定目录。`stopped: true` 表示已停止，`alreadyStopped: true` 表示该 profile 已无运行实例。确认结果后重新启动。

准备阶段和桌面均使用 `src-tauri` 工作目录，相对 `SWB_PROFILE` 从此解析。target、release、target-dir、profile 和 config 参数同步给准备构建；命令行自定义 runner 被拒绝。Cargo env 注入、配置内 runner 或自定义 cwd 组合尚未验证。IDE 的 Windows Job 禁止独立启动时，可在允许独立运行的终端启动 Host，再连接同一绝对 profile。

### 安装更新前查看本机活动

在「设置 → 应用更新」确认下载后，如有活动会话或未结束的任务，展开「查看会话和任务」。清单只列出当前窗口可见的本机活动。设备目录有效时，串口显示端口名，其他连接显示传输类型。会话编号只用于在当前清单中核对任务归属。等候重连的会话和已请求停止的任务仍可能受到安装影响。

按 Tab 进入清单，用方向键或 Home、End 浏览。选择「稍后安装」或「取消」可保留会话和草稿。清单变空后仍需确认。无法核实本机状态时，先推迟安装并在工作台核对。[安装前复核](./acceptance/release.md#更新与安装确认)

### 前端热更新与首屏排查

React Provider 的组件模块只导出组件，Context、工厂和 Hook 放在相邻模块，避免实现编辑时触发 Fast Refresh 不兼容并使整个页面重载。草稿 Provider 的回归使用当前安装的 Vite React runtime 检查实际导出兼容性，见 [react-refresh.test.mjs](../scripts/react-refresh.test.mjs)。

Vite 只从工作台的 [index.html](../index.html) 发现前端依赖。独立插件页面、验收产物及编译目录使用各自入口。文件监听以当前检出为界排除编译产物和缓存，位于上级 `.cache` 的隔离检出也可热更新。HTML 收到后会立即提供中英启动状态，脚本挂载时由实际界面替换。排查桌面启动延迟时，用终端中的 Cargo/Vite 输出区分窗口出现前的构建耗时，再在应用日志比较 `window-created`、`window-reveal-fallback` 与 `frontend-ready`。 [依赖预构建](../scripts/vite-linked-packages.ts) · [桌面阶段记录](../src-tauri/src/desktop.rs)

中英文仍分别维护在[默认词典](../src/i18n/zh-CN.ts)和[英文词典](../src/i18n/en.ts)，键名、占位符需一致，排列顺序可不同。[构建插件](../scripts/vite-locales.ts)仅在一次性构建时按键合并，两种语言仍可即时切换。开发和监听模式保留原模块。修改词典入口时，运行 `node --test scripts/vite-locales.test.mjs` 核对两种构建的全部译文。

应用的 Tailwind 工具类从 `src/` 和根目录 `index.html` 生成。若新增位于这两处之外并使用应用样式的模板，在共享样式入口登记其来源。独立插件页面继续随插件加载自己的样式。 [样式入口](../src/index.css) · [Tailwind 源文件配置](https://tailwindcss.com/docs/detecting-classes-in-source-files#explicitly-registering-sources)

## Host、CLI 与 MCP

```sh
cargo build --locked -p serial-workbench-host -p serial-workbench-cli -p serial-workbench-mcp --bins
```

### 从命令行查看目录

默认输出在 `src-tauri/target/debug/`，Host、CLI 和 MCP 位于同一目录。Windows 的程序名带 `.exe`。在仓库根目录按当前终端选择一组命令。例子使用单独的 profile，不打开设备。首次执行 `catalog` 时，CLI 可以启动相邻的 Host。

**Windows PowerShell**

```powershell
$swbCli = (Resolve-Path -LiteralPath '.\src-tauri\target\debug\serial-workbench-cli.exe').Path
$swbDir = Join-Path ([IO.Path]::GetTempPath()) ("swb-demo-" + [guid]::NewGuid().ToString('N'))
& $swbCli --help
& $swbCli --profile $swbDir catalog --json
```

**macOS 或 Linux**

```sh
swb_cli=./src-tauri/target/debug/serial-workbench-cli
"$swb_cli" --help
swb_dir="$(mktemp -d)" && "$swb_cli" --profile "$swb_dir" catalog --json
```

帮助应列出可用命令，`catalog` 输出当前身份能发现的动作和参数。普通客户端默认只有元数据权限。完成后在同一终端停止示例 Host，PowerShell 用 `& $swbCli --profile $swbDir host stop --json`，macOS/Linux 用 `"$swb_cli" --profile "$swb_dir" host stop --json`。确认 `stopped: true` 或 `alreadyStopped: true`。示例目录留在系统临时目录。

目录默认每页最多 100 项。用 `catalog --page-size 20 --json` 读取首页。若结果包含 `nextPageToken`，保持同一 profile、路由和页大小，执行 `catalog --page-size 20 --page-token <nextPageToken> --catalog-version <catalogVersion> --json`，直至不再返回续页标记。遇到 `CATALOG_CHANGED` 时丢弃已收集的旧页，从首页重新读取当前身份可用的操作。

### 查询、提交与重试

下文假设程序目录已加入 PATH。命令中的 `<…>` 需换成实际值，含空格的路径用引号包裹。参数文件按目录及 [Core 类型](../crates/core/src/)准备。

| 目的                        | CLI 子命令                                                                                                                              |
| --------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| 查询数据                    | `query <actionId> --target-json target.json --params-json params.json`                                                                  |
| 保存本次附着上下文          | `context --out request-context.json`，新建 UTF-8 文件。文件已存在时换一个名称。                                                         |
| 提交操作                    | `invoke <actionId> --target-json target.json --params-json params.json --request-id <uuid> --request-context-json request-context.json` |
| 根据操作 ID 查终态          | `operation get <operationId>`                                                                                                           |
| 未收到操作 ID，按原请求查询 | `operation get --request-id <原uuid> --request-context-json request-context.json`                                                       |
| 请求取消并复查结果          | `operation cancel <operationId>` 后再次执行 `operation get <operationId>`                                                               |

每个子命令前加 `serial-workbench-cli --profile <绝对目录>`。有修订要求的写入附 `--expected-revision`。目录变化后重新查询可用动作，已接纳任务按原回执跟踪。

`invoke` 返回已接纳的 Operation，客户端退出后任务可以继续。重试同一请求时复用原上下文、请求 ID 和参数。换参数会得到 `REQUEST_CONFLICT`。Host 重启后用原上下文查询持久结果，不重发旧操作。[参数与退出码](../crates/cli/src/args.rs) · [去重规则](./contracts/host-v0.md#去重与持久状态)

### 虚拟串口对

需要在工作台与另一个串口程序之间传输数据时使用此功能。单独体验收发可直接选 [`virtual:echo`](../README.md#不接硬件试收发)。

**Linux 和 macOS 桌面。** 在本地工作台打开「设备 → 虚拟串口」。窄窗从「工作区菜单」进入「设备」。

1. 点「创建串口对」。复制第一条路径，在外部串口程序打开它。
2. 点第二条路径旁的「选用」，核对连接栏后点「打开」。仅选用不会打开端口或发送草稿。若提示端点不可用，到「在线设备」刷新并核对端口后重试。
3. 关闭自动追加行尾，发送 `PING`。外部程序收到后回复 `PONG`，在工作台 RX 核对。两端独立收发，没有自动回显。
4. 关闭外部端口和工作台会话，再回到「虚拟串口」点「释放」。如果提示占用，先关闭占用该端点的会话。重新创建时即使路径相同，也要重新选用。

**命令行。** 用 `serial-workbench-cli --profile <目录> virtual-pair create` 创建两端，`virtual-pair list` 查看当前资源。关闭会话后用 `virtual-pair release <资源 ID>` 回收。用 `virtual-pair status <操作 ID>` 查询终态。跨进程重试前用 `virtual-pair context --out <新文件>` 固定上下文，重试沿用原请求 ID 和上下文文件。

**Windows。** 两个独立程序联调时使用已安装并受信任的虚拟端口对。工作台内的 Virtual Echo 不创建系统 COM 口。[各后端验收范围](./acceptance/connections.md#虚拟串口对conn-11)

### MCP 与共享配置

在 MCP 客户端中把启动程序设为 `serial-workbench-mcp` 的实际路径，参数依次为 `--profile` 和目标 profile 的绝对路径。与桌面共用数据时填同一目录。通过 `tools/list` 查看当前身份可用的工具。MCP 的 stdout 只传输协议消息，取消工具等待后仍可用 `operation.cancel` 请求停止任务。

本地用户通过 `authorize` 和 `revoke` 管理权限。普通请求使用自身身份。仅有 `device.modify` 时可以提交发送。要读取该次发送的输入、详细回执或原始流，还需对目标会话授予 `content.read`。撤销读取权后，查询旧回执也会被拒绝。遇到查询被拒绝时先核对权限，避免重复发送。文件先经 `file.register` 登记，后续业务使用 ObjectRef。[权限与客户端](./contracts/host-v0.md#权限客户端与-lan) · [插件 SDK](../packages/plugin-sdk/README.md)

需要在同一 Host 上区分多个 MCP 客户端时，为各自的 MCP 配置追加 `--client-id <名称>`。名称用字母、数字及 `._:-`，作为该客户端的授权身份和工作台「活动」中的选择项。已有未命名的配置沿用 `serial-workbench-mcp`。新增名称首次连接按新身份注册，由本地用户按实际目标授权。

Host/CLI/MCP 按 `--profile`、`SWB_PROFILE`、平台默认目录选择配置。相对路径绑定启动 cwd，变量和 `~` 保持原样。Windows 盘符相对或根相对路径会被拒绝。日志写 stderr，CLI JSON 和 MCP 协议写 stdout。`SWB_LOG_LEVEL` 的可用级别及默认值由[启动配置](../crates/ipc/src/startup_config.rs)维护，`serial-workbench-cli config show --json` 可在启动 Host 前预览本次 CLI 的脱敏配置来源。`startup.config.get` 查询已运行的 Host，两者可有不同启动参数。

### 从 MCP 诊断实时日志

1. 通过工具目录找到 `stream.read`。在获准的会话和代次内指定起始序号、事件数和字节上限。仅分析实际返回的 RX、TX 样本。遇到缺口或游标过期时先核对范围，不能据此断言设备漏发。
2. 只读助手可直接向用户说明结果。写回共享批注还需同一会话的 `device.modify` 和 `content.read`，前者也允许设备操作。仅为阅读建议时保留只读权限。已获写权的助手用原会话目标调用 `session.annotate`，以下为事件 3 的示例参数。

```json
{
  "eventSeq": "3",
  "text": "SWB-DIAG/1 {\"cause\":\"可能缺少行尾\",\"steps\":[\"对照协议要求检查 TX 末尾是否有 0D 0A\"]}"
}
```

3. 每条批注关联一个事件，`text` 含前缀最多 512 个 UTF-8 字节。填写一个可能原因和 1 至 5 条单行验证步骤。确认操作成功后，在工作区菜单打开诊断，选择「读取共享日志诊断」，按作者和事件展开「查看样本」。界面显示原字节区间及最多前 64 字节。也可在收发区右键打开会话批注，点建议跳回原事件。
4. 批注对同一会话获准读取正文的客户端可见，作者由 Host 标识。建议来自外部客户端，需人工判断，不会触发发送。会话最多保留最近 64 条批注，样本过期后刷新列表。关闭会话后批注不再可用。

### 从 MCP 诊断已停止的录制

给助手授予目标录制的 `content.read`。让它调用 `capture.tail`，最多读取末尾 100 条、262144 字节。选择返回的内联 RX、TX 或脱敏文本，请助手按以下格式返回一个 JSON 对象。用本次结果的完整 `captureRef`（含返回的修订）、`sourceFingerprint` 和记录的 `recordOrdinal` 替换示例值。未返回 `mode` 时填 `raw`。

```json
{
  "captureRef": {
    "hostId": "local",
    "kind": "capture",
    "id": "example",
    "revision": "8"
  },
  "sourceFingerprint": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
  "mode": "redacted",
  "recordOrdinal": "41",
  "cause": "设备标识可能被脱敏规则替换",
  "steps": ["对照规则确认替换范围", "检查后续响应是否完整"]
}
```

在工作台打开同一录制，从录制工具栏进入「日志诊断」，粘贴 JSON，选择「核对样本」。建议包含 1 至 5 条手动步骤，全文限 4096 个 UTF-16 代码单元。客户端重读后展示记录序号及脱敏文本或原始数据的前 64 字节。缺口、单独回执、已省略正文和仅有引用的大记录不能用作样本。核对失败时重新查询，勿手改指纹。诊断仅在弹窗内查看，不修改录制。

### 从 MCP 预览协议草案

在当前可写会话上给外部助手授予 `content.read`，启用随包协议字段插件。让助手根据报文说明生成版本 1 的 JSON 或 YAML 字段定义，通过 `tools/list` 找到 `swb.reference.fields.decode`。启动时随包工具会分批注册。收到工具变更通知或 `CATALOG_CHANGED` 时从第一页重新发现。调用时用当前会话的完整 `target`（含 Host、会话 ID 和代次），把以下示例作为 `params`。其中样本为十六进制 `00 2A`，预期 `rpm` 为 42。

```json
{
  "definitionFormat": "json",
  "definition": "{\"version\":\"1\",\"byteLength\":2,\"fields\":[{\"id\":\"rpm\",\"kind\":\"integer\",\"byteOffset\":0,\"width\":2,\"order\":\"big\",\"signed\":false}]}",
  "bytesBase64": "ACo="
}
```

拿到操作 ID 后查询终态。打开工作台「活动」，定位已完成的解码操作，或提前选择跟随该助手。核对「外部协议草案」的定义、样本和解析值，再点「采纳到编辑器」。采纳只更新当前编辑器，保存和发送分别由用户操作。若已有未保存的定义或构造值，先处理原稿。定义或样本无效时，请助手修正并重新提交。重连后须使用新代次。

### 宿主市场来源

本机操作者可在实际 Host profile 根目录写入 `marketplace-v1.json`，以发布端通过独立渠道提供的目录 ID、公钥和 HTTPS 地址为准。

```json
{
  "formatVersion": "1",
  "catalogId": "swb.market.example",
  "catalogPublicKey": "<32 字节 Ed25519 公钥编码为 64 个小写十六进制字符>",
  "catalogUrl": "https://plugins.example.org/catalog.json",
  "signatureUrl": "https://plugins.example.org/catalog.sig"
}
```

目录和签名 URL 使用直接 HTTPS 响应，证书按平台信任链验证。配置中的目录公钥用于验签索引。安装包的签名来源由插件管理单独认可。使用 `serial-workbench-cli --profile <实际绝对目录> market search --text "统计" --json` 读取兼容版本，续页提交 `--after <包 ID> --catalog-digest <首张收据的摘要>`。搜索会重新读取配置。续页期间目录改变，CLI 返回 `REVISION_CONFLICT`，可重新从首张快照搜索。 [市场目录规范](https://github.com/YanChao001/serial-workbench-plugins/blob/4b5f2e294b1f134f888185283ea0777a2152cd21/docs/catalog.md) · [市场验收](./acceptance/extensions.md#宿主市场目录与归档fut-07)

安装时从检索结果取 `catalogDigest`、插件 `id`、版本 `version` 与该版本的 `archiveSha256`，以 `{catalogDigest,packageId,version,archiveSha256}` 写入参数 JSON。用 `node.packages.list` 的当前 `revision` 作为 `--expected-revision`，再运行 `market install --params-json <文件> --expected-revision <revision> --profile <实际绝对目录> --json`。发行来源需已在插件管理中认可。CLI 返回已接纳操作，使用 `operation get <操作 ID>` 查询终态，使用 `market cancel <操作 ID>` 请求停止下载或安装。首次安装后可按工作台原有流程分别确认执行信任并启用。需要跨 CLI 进程重试时，先用 `market context --out <新文件>` 保存本机控制上下文，重试沿用同一 `--request-id` 和 `--request-context-json <文件>`。 [市场 RPC](./contracts/node-extension-v0.md#2-正式包与-manifest)

在本机工作台的「插件 → 插件市场」搜索并展开结果。已配置目录后可查看公开讨论、评分日期和兼容版本。选择版本后核对发布来源和公钥指纹。需要认可来源时，在「管理来源」使用从发布者取得的准确公钥。页面取消操作会等待 Host 确认安装终态，首次安装后的执行信任和启用仍在已安装包详情。 [市场安装验收](./acceptance/extensions.md#宿主市场目录与归档fut-07)

### 整理市场发布候选

在主库根运行 `git submodule update --init -- marketplace`，进入 `marketplace/` 后按独立目录规范签发。候选的 `catalog.json`、`catalog.sig` 和来源配置 `marketplace-v1.json` 放在同一输入目录。整理前回到主库根目录。目录公钥由发布者通过独立渠道确认。静态布局使用同一个 HTTPS 基础目录，目录和签名分别命名为 `catalog.json` 和 `catalog.sig`，每项归档的 URL 采用 `packages/<sha256>.zip`。把原始签名 ZIP 按 `<sha256>.zip` 命名放入第二个输入目录。 [来源配置](#宿主市场来源)

```text
cargo run --locked -p serial-workbench-host --example stage_market_release -- <已签发目录> <归档目录> <现有输出父目录> [上次已发布的public目录]
```

首次整理省略最后一个参数。更新时传入同一目录身份和公钥此前已发布的索引与签名。工具按签发时间验证前版，随后以其签名序号和摘要检查候选。较低序号或同序号换内容均拒绝。每个 ZIP 通过原始长度、摘要、包签名及清单 ID、版本、协议和运行时核验后，工具输出一个新候选目录。主命令返回候选路径和收据，目录内的 `receipt.json` 可供交付核对。

把候选的 `public/` 对应到配置中的 HTTPS 基础目录，核对索引、签名和归档均直接返回原字节。在托管端将整份候选作为同一版本切换，之后按实际端点复验工作台检索、评分出处、安装及升级。外层的 `marketplace-v1.json` 和 `receipt.json` 用于分发与验收交接。 [独立目录签发](https://github.com/YanChao001/serial-workbench-plugins/blob/4b5f2e294b1f134f888185283ea0777a2152cd21/docs/catalog.md) · [市场验收](./acceptance/extensions.md#宿主市场目录与归档fut-07)

### 局域网共享

在两台桌面的「局域网共享」设置交换并核对配对信息。持口端 B 连接串口，选择对端的查看或操作权限，并在对端可达的地址开启监听。使用端 A 从工作台打开「局域网连接」，粘贴 B 开启监听后复制的信息，再选择共享串口。设置和工作区仍保存在 A。停止监听保留配对，解除配对收回对端身份。

已配对的电脑可在对应会话旁编辑。没有活动共享串口时，从会话列表下方的已配对电脑进入，无需再粘贴邀请。选择「解除配对」后核对完整对端 ID 和影响范围，确认只撤销该电脑的访问权限。按 Esc 可取消并返回原位置。

保存、确认解除配对或启停监听前，先松开 Enter，再按一次确认。若另一窗口变更了配对或共享权限，过期选择会清空。重新选择对端，核对会话、操作权和录制许可后再提交。

CLI 管理用同一 profile 的本机用户控制身份。`lan status` 查看身份与共享，`lan --params-json <文件>` 提交 `setShares` 或 `unpair`。`lan enable <ip:port>` 启用监听，IPv6 地址加方括号。`lan disable` 停止监听，Host 重启后须显式启用。 [LAN DTO](../crates/core/src/lan.rs)

在本机桌面打开一个可写的字节流会话和一个可写的消息会话（例如串口与 MQTT）。从任一端的连接工具打开「串口网络桥」，在「桥接到」选择另一端，核对双方设备并确认自动互发。请先关闭设备回显，避免接收的数据被对端再次送回。每个字节流 RX 块作为独立消息发送，消息端按完整消息写回字节流。零字节消息保留在接收记录中，桥接不向字节流写入任何内容，后续消息照常转发。Host 在面板关闭后继续转发，需要结束时从任一端停止。会话重新打开后需重新选择并确认。

看到「状态待核实」时，工作台会自动重查。此时不能启动新桥，仍可请求停止原有转发。若随后显示「已停止」，此前的查询错误会保留到关闭提示或重新启动。双向转发启动前，任一端失去写权限或桥接状态查询失败，原来的确认都会取消。恢复后核对两端再勾选。

把已打开的本机串口提供给普通 TCP 客户端时，从连接工具菜单打开「串口网络桥」。默认监听 `127.0.0.1:7000`，客户端只能收数据。对外监听时填写允许的客户端 IP，需要客户端发送时勾选「允许客户端发送」。更改监听范围或线路配置、切换桥接目标或停止后再启动，都要重新勾选。监听期间区分新客户端权限和现有客户端的实际权限，已连接列表可单独撤销一个客户端的发送权。CLI 使用同一 profile 运行 `serial-bridge --params-json <文件>`，文件按 `SerialBridgeParams` 指定 `start`、`status` 或 `stop` 及目标会话代次。停止桥接后串口仍可本机使用，关闭串口会停止其监听。 [网络桥 DTO](../crates/core/src/serial_bridge.rs)

在 A 用 `authorize` 为已注册的 CLI 或命名 MCP 客户端授予 `lan.connect`。授权目标的 `hostId` 用 A 的 Host ID，`kind` 为 `swb:lan-peer`，`id` 用 B 的 Host ID。CLI 的查询、操作与回执命令和 MCP 启动参数都可加 `--lan-peer <B Host ID> --lan-address <B IP:端口>`，`--profile` 继续使用 A 的本机配置。业务目标使用 B 命名空间，CLI 调用需用同一路由保存的上下文。配对、授权与停止 Host 仍在所属机器执行。可复现流程见 [LAN 进程验收](../e2e/lan-route.mjs)。

### 浏览器访问

桌面在「设置」中打开「浏览器访问」，选择仅查看或查看与操作，生成配对码，再用「在浏览器打开」进入本机工作台。配对页按浏览器语言显示，连接后使用 Host 的共享语言。停用后桌面串口会话继续运行，下次配对默认「仅查看」。

另一窗口重新配对或停用后，切回旧窗口时会清除失效的配对码和链接。提示访问已变更时，先核对当前权限，再决定是否重新配对或停用。

若提示访问状态未确认，原有授权可能仍然有效。选「重新查询状态」核对当前权限，或直接选「停用浏览器访问」。查询不会找回配对码。需要新码时选「重新配对」，已连接的浏览器会断开。

安装版和 Windows 便携版从 `browser-workbench/` 提供同源页面。开发版见[启动资源](#环境与启动)。

### 本机 HTTP 控制

本机调用方启动受信任的 Host 程序时可显式开启 HTTP。将下方示例保存为仓库根目录的 `http-demo.mjs`。用 `node http-demo.mjs <Host程序绝对路径> <独立profile绝对路径>` 启动。启动器通过[共享读取器](../e2e/host-startup-handoff.mjs)读取有界启动帧，并把本轮凭据直接放入请求头。

```js
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readHostStartupHandoff } from "./e2e/host-startup-handoff.mjs";

const [, , hostExe, profile] = process.argv;
if (!hostExe || !profile) {
  throw new Error("Usage: node http-demo.mjs <host> <profile>");
}

const host = spawn(hostExe, ["--profile", profile, "--http-control-stdio"], {
  stdio: ["ignore", "pipe", "inherit"],
  windowsHide: true,
});
const { url, clientId, credential } = await readHostStartupHandoff(
  host.stdout,
  "HTTP control handoff",
);
const response = await fetch(url, {
  method: "POST",
  redirect: "error",
  headers: {
    authorization: `Bearer ${credential}`,
    connection: "close",
    "content-type": "application/json",
  },
  body: JSON.stringify({
    requestId: randomUUID(),
    request: {
      method: "host.attach",
      params: {
        supportedProtocolVersions: ["1.0"],
        clientKind: "cli",
        clientId,
      },
    },
  }),
});
const attach = await response.json();
if (!attach.ok) throw new Error(attach.error.code);
console.log("Attached to the local Host");
```

看到 `Attached to the local Host` 后，示例仍在等待子进程退出。用另一个终端对同一 profile 执行下方 `host stop` 即可结束。要继续调用，在示例内用附着回执构建 `catalog.list` 的 Query，按当前身份的目录选择后续动作。授权参数文件用交付中的 `clientId`、所需权限和实际目标，撤权参数文件用附着结果的 `actorId`、对应权限和目标。 [RPC 信封](./contracts/host-v0.md#附着版本与目录) · [授权 DTO](../crates/core/src/auth.rs) · [本机 HTTP 控制验收](./acceptance/clients.md#本机-http-控制)

以下授权和撤权命令仅供需要调整权限时选用。

```text
serial-workbench-cli --profile <绝对目录> authorize --params-json grants.json
serial-workbench-cli --profile <绝对目录> revoke --params-json revocations.json
serial-workbench-cli --profile <绝对目录> host stop
```

### 无头批次（AUTO-11／AUTO-17）

在脚本或 CI 中用 `run` 执行版本化 JSON 批次。附着模式使用所选 profile 的已运行 Host。离线模式要求显式指定本机 profile，由 CLI 启动同套 Host，验证其进程身份并在批次结束后关闭该进程。若 profile 已被占用，离线执行返回 `HOST_BUSY`（退出码 5），现有 Host 继续运行。两种模式都用原 CLI 身份和当前授权。附着批次结束不影响独立 Host，已接纳任务继续按原执行模式结算。

最小的 `batch.json` 示例查询设备列表。

```json
{
  "schemaVersion": 1,
  "steps": [
    {
      "kind": "query",
      "actionId": "device.list",
      "target": { "kind": "host" },
      "params": {}
    }
  ]
}
```

```text
serial-workbench-cli --profile <已有Host目录> run --mode attach --timeout-ms 10000 --batch-json batch.json
serial-workbench-cli --profile <独立或已停止的本机目录> run --mode offline --timeout-ms 15000 --batch-json batch.json
```

两条命令任选其一。示例成功时，报告的 `ok` 为 `true`，`steps[0].result.kind` 为 `devices`。离线批次正常关闭自有 Host 时，`offlineHostExit` 为 `graceful`。[CLI 集成用例](../crates/cli/tests/commands.rs)

每个批次包含 1 到 64 步。目标可用 `{"kind":"host"}` 指向经认证的当前 Host，也可使用完整 Host RPC Target。`{"openedBy":0}` 使用第 0 步返回的会话 ID 和代次。只能引用之前的 `invoke`。若引用的内置动作不会返回 `OpenResult`，CLI 在执行第一步前拒绝整批。动态动作仍在执行时核对实际回执。写入步骤为 `invoke`，须提供唯一的 `requestId`、动作、目标和参数，可选原调用支持的 `expectedRevision`、`leaseId`、`executionMode`。写入批次用 `--context-out new-context.json` 保存新上下文，复验同一批次用 `--request-context-json saved-context.json`。CLI 先写入并同步同目录临时文件，成功后再发布到新路径。失败可以原名重试，同名文件已存在时保留原件。原上下文和请求 ID 是恢复查询依据，同一 Host 代次内可重试原参数。离线 Host 每次启动使用新的代次，重启后用旧上下文查询原操作。

同一批次中的录制搜索开始、后续页和停止共用本次 Raw 通道。普通控制查询可以穿插执行。批次退出释放通道，下一批次需要重新开始搜索。

执行期限以毫秒计，范围 1 到 1,800,000，覆盖附着或启动及所有步骤。按 Ctrl+C 请求取消。超时停止等待并保留已观察的回执。Ctrl+C 对已经确认接纳的当前操作提交一次取消请求，报告分别保留取消接纳与原操作状态。离线 Host 正常停止和进程确认分别报告，可能晚于执行期限。

stdout 仅写一行 JSON。报告给出 `schemaVersion`、`mode`、`ok`、步骤编号和状态，以及适用的请求 ID、操作 ID、响应或错误。stderr 输出诊断。退出码沿用 [CLI 定义](../crates/cli/src/args.rs)，批次另有 6、7 和 130。参数或定义校验失败使用既有 CLI 错误信封。超时或取消后可用报告中的操作 ID，或原请求 ID 和上下文文件执行 `operation get`。请求上下文留在指定文件。

| 退出码 | 含义                                    |
| ------ | --------------------------------------- |
| 0 / 1  | 成功 / 其他失败                         |
| 2 / 3  | 输入无效或不支持的动作 / 认证或权限问题 |
| 4 / 5  | 冲突或状态过期 / 不可用、忙或超时       |
| 6 / 7  | 部分传输 / 结果未确认或中断             |
| 130    | 操作或批次收到取消                      |

设备打开失败时，`DEVICE_BUSY` 返回 5，`ACCESS_DENIED` 返回 3。明确的排队、写入或 Node 启动超时返回 5。报告保留原错误码。若已有部分写入、结果未确认或操作取消，分别按 6、7、130 处理。判断是否重试前先核对原操作回执。

设置 DTR 或 RTS 后，若已确认的实际电平与请求相反，或配置回执中有被拒绝的字段，批次停止并返回 1。原始操作仍可显示 `succeeded`，可按请求上下文重查实际值。

插件操作返回 `kind: "reference"` 时，`succeeded` 表示已生成结果引用。若后续写入依赖业务结果，先结束当前批次，按 `value.resultRef` 读取并核对报告。例如[命令序列](./acceptance/automation.md#命令序列io-10)遇到部分写入可返回 `transmit_unconfirmed`，此时应先查明已写范围。

批次还会逐项检查线路配置回执。即使 Host 已执行配置操作（`succeeded`），有字段结果未知时仍返回 7。其余情况下，字段明确被拒绝返回 1，配置仍待确认返回 7。三种情况都保留原回执并停止后续步骤。

`session.purge` 要区分操作结果和丢弃范围。驱动已完成清空但不提供字节偏移时，操作为 `succeeded`，批次继续，回执保留 `unknownExtent: true`。依赖精确范围的流程应在此结束批次，检查回执后再决定下一步。操作本身为 `unknown` 时返回 7。等待驱动仲裁时取消会返回 130。若应用阶段已清除部分待发项，检查 `partial` 回执中的操作号，避免重复提交。见[仲裁与取消回归](../crates/host/src/transmission/fix_round1_tests.rs)。

### 离线录制夹具

`fixture` 直接操作本地文件，不接受 `--profile` 或 LAN 路由。它和上面的 `run --mode offline` 是两个独立入口。

先封存一份连续的单来源 Raw 录制，再另写 `definition.json`。`preambleBase64` 是首轮请求前顺序到达的 RX 记录。每轮声明实际要提交的完整请求和预期 RX 记录，空响应可用空数组。使用标准 Base64 和字符串形式的无符号十进制时钟及种子。

```json
{
  "schemaVersion": 1,
  "virtualPort": "recorded",
  "clock": { "startNs": "1000", "tickNs": "5" },
  "seed": "42",
  "preambleBase64": [],
  "turns": [{ "requestBase64": "AQID", "responsesBase64": ["T0sK"] }]
}
```

```text
serial-workbench-cli fixture create --capture <已封存录制目录> --definition definition.json --out case.json
serial-workbench-cli fixture export --fixture case.json --out shared-case.json
serial-workbench-cli fixture run --fixture shared-case.json
```

两个写入命令都要求新路径。夹具内含原始录制事件和原始字节，共享前按录制数据复核。夹具分别固定格式和执行器版本，运行不需要原录制目录。时钟在每次虚拟提交和每条收到的 Raw RX 上前进一个 tick。两次相同输入的报告应一致。失败给出定义路径、适用的录制序号或从零起的请求字节偏移。退出 0 表示成功，1 表示断言失败或其他运行错误，2 表示定义、版本或来源无效，4 表示目标已存在，5 表示无法写入或启动同包执行器。结果写 stdout，诊断写 stderr。

单份 JSON 最多 4 MiB，支持最多 4096 条录制记录，原始请求和 RX 共用 512 KiB 匹配预算，定义的输入与预期响应另按同一上限检查。

可为同一份定义增加 `protocol`。下例在 Raw 记录匹配后，用随包分帧规则比较一个以换行结尾的响应帧。

```json
{
  "framing": { "delimiterBase64": "Cg==" },
  "expectedFrames": [{ "bytesBase64": "T0sK" }],
  "expectedIncompleteBytes": 0
}
```

`framing` 使用随包分帧的公开参数，事件起止与起始字节由执行器决定。开启 `fields` 后，给出 `definition` 字符串及可选 `definitionFormat`（`json` 或 `yaml`），并在每个预期帧中填写完整的 `readings` 数组。运行复用对应的字段解码动作，按顺序比较帧和读数。协议断言覆盖最多 1024 个连续事件序号的范围、64 KiB RX 和 128 帧。未成帧字节数可用 `expectedIncompleteBytes` 声明。

纯 Raw 夹具保留执行器第 1 版。含协议断言的夹具生成执行器第 2 版和 `parserPins`，记录随包分帧、可选字段包的版本与签名归档摘要，以及 Node 版本。运行第 2 版需与 CLI 同包的 Host 和已验签 Node 资源。身份不匹配返回 `FIXTURE_PARSER_VERSION`。失败报告定位到规则、期望帧或字段，并在实际帧存在时给出对应录制序号。 [离线夹具验收](./acceptance/replay.md#离线录制夹具auto-19)

### 工作台中的离线录制夹具

桌面「工作区菜单 → 离线录制夹具」可在没有打开串口的情况下使用。创建页编辑起点、步长和种子，断言区填写 `preambleBase64`、`turns` 及可选 `protocol`。点击「从录制创建…」先检查时钟范围、种子和原始帧断言，按提示修正字段后再选封存录制目录及新的 JSON 文件。协议断言和录制内容由 Host 校验。保存前的编辑由工作台未保存提示保护。

「夹具文件」页可选择已有夹具运行或导出到新文件。结果报告显示轮次、响应、帧、虚拟时间和断言失败位置。展开「执行器及签名摘要」核对版本与来源摘要。CLI 和桌面使用同一格式。配对浏览器的工作区菜单按本地文件选择能力展示。

## 工作区操作

编辑器可以从当前布局或空白工作区开始。选择视图只切换配置表单。「复制视图」创建独立的视图和绑定。「移除视图」确认后只修改当前工作区草稿，保存后生效。「保存」提交视图、设备绑定与连接预设。「保存副本」包含当前未保存的配置修改，发送草稿和运行中的连接留在原工作区。加载配置不会打开端口，关闭标签也不会自动断开设备。

目录用编号区分同名工作区。删除时请核对确认区的名称和编号。删除后原件保留，界面返回默认工作区。默认工作区不可删除。

选好视图后展开「实时图表绑定」，编辑字段定义并点「应用定义」。可选 1–4 个数值通道，仪表仍在使用的通道需要先改绑或移除控件。添加仪表页时输入名称并按 Enter，选择格位、通道和控件类型后点「添加控件」。拖动或按方向键移动，两个已占用的格位会互换。最后保存工作区。详见[图表绑定](./acceptance/clients.md#视图图表绑定viz-12)。

「还原…」会在确认后放弃当前工作区所有未保存的配置修改，包括其他视图的编辑。「文件」中的工作区文件和配置包使用已保存的工作区配置。要导出本次修改，请先保存。

通过「文件」→「导入配置」选择文件或粘贴 JSON。「修改输入」保留两种来源的内容，预览仅使用当前来源。确认「导入」会覆盖工作区的未保存修改。需要保留修改时，选择「取消导入」，先保存工作区。

标签的设备框跟随运行来源或保存的绑定。Host 重启后仅在同一 Host、同类传输下唯一匹配时恢复预选；歧义或未匹配需要手动选择。草稿按 Host、工作区和视图隔离，断连、切换和重命名不能串用正文。

## 接收与发送

拖动收发区工具栏的手柄可改变停靠位置，按 Esc 取消。点击手柄或聚焦后按 Enter 可选择位置、折叠或重置布局。工作台较窄时，左侧停靠的面板临时置顶，右侧的临时置底。放宽窗口后恢复左右排列。选择「保存当前布局」保留偏好。

### 从无线串口选择设备

在「工作区菜单 → 无线串口」切换目标。SPP 区域列出系统串口，请对照系统配对记录选择映射端口。同名端口看名称后的来源。勾选标记表示当前目标，方向键只移动焦点，按 Enter 或空格选择后回到设备选择框。核对连接栏后点「打开」。

选择「TCP 透传」后点「打开」。地址和端口分开填，IPv6 地址直接填 `::1`，按钮旁会显示 `[::1]:端口`。新建连接首次切到监听时会带入当前手填值，断线重开时则从 `127.0.0.1` 和空端口开始。之后切换角色会保留各自的输入，核对目标后再连接或开始监听。

### 查看工作台任务

从「工作区菜单 → 任务」查看已加载的任务。进行中的任务靠前，同组按受理时间从新到旧排列。多条任务时可按任务名、目标或时间筛选。按 ↓ 定位首条结果的详情按钮，按 Enter 展开，Esc 返回。焦点在筛选框时，Esc 先清空条件。

查看中的任务收到终态后会更新状态，并暂时保留位置。筛选不会取消任务。停止前请核对目标、代次和时间，收到终态后再判断结果。

「已读取源文件字节」只反映源文件读取量。没有可用读数时显示「—」，查询出错时显示「查询失败」，后端已接受字节和设备确认分别显示。收起传输详情或筛掉任务会暂停该处的进度查询，传输继续。重新显示时查询最新读数。

文件发送任务中，点「回执」查看每块的源文件偏移和发送区间。页码旁显示本页范围和总条数。封存只说明回执清单已定稿，设备确认另看进度下方的说明。「刷新」和「重试」都读取当前请求的页，不会重发文件。再次点「回执」收起并停止读取，重新展开从首页开始。

### 刷新串口烧录工具

打开可写的本机串口，在「文件传输 → 固件 → 串口」选择烧录工具。安装或更新插件后，点「刷新烧录工具」。若当前列表为空，点「重新查询」。查询失败时可重试，成功前不能确认烧录。

列表换序会保留所选工具、固件和偏移。若原配方已移除或工具包已更换，请重新选择工具和文件，核对写入偏移与擦除范围。USB DFU 和 OpenOCD 刷新后也会核对工具包摘要和工具 ID。若提示原配方不可用，请重选工具、重新扫描并核对设备。刷新不会启动烧录。提交后在[烧录回执](./acceptance/firmware.md#工作台烧录配方发现与确认auto-18xfer-07)中核对写入结果与串口交还状态。

### 多会话规则提醒

在「设置 → 窗口与运行」开启「关闭后后台运行」。在「规则触发」选择通知动作，勾选本次托盘提醒并武装。把窗口隐藏到托盘后，规则命中会请求系统通知。

- 在桌面按 F1，搜索「打开另一窗口」或「将主窗口移回主屏」，选择「改键」后录入并保存。两项默认未设置，仅在当前窗口生效。再次进入「改键」可移除快捷键，快速操作入口仍保留。
- 从托盘选择「显示主窗口」可在原位置继续工作。找不到主窗口时，在任一桌面工作台按 Ctrl+K（macOS 用 ⌘K），搜索「找回」并执行「将主窗口移回主屏」。也可从托盘执行。主窗口恢复普通大小并居中，次窗口位置、会话和草稿不变。没有托盘图标时，可再次启动同一桌面应用唤回已有主窗口。
- 点击系统横幅回看原任务，按 Esc 回到来源标签。关闭窗口、退出或安装更新正在等待确认时，点击提醒不会抢走焦点。处理完确认框后，可手动回看。原会话正在关闭、当前在编辑或操作菜单、窗口未能回到前台时，工作台保留当前页面。等待恢复期间继续输入、点击或切换标签也会取消自动跳转。
- 使用支持[独立连续监测](./acceptance/automation.md#独立连续监测viz-14)的插件时，点击监测通知会定位到触发报警的记录。即使随后恢复，也能看到当时的值、时间和 RX 范围。记录移出最近 64 条变化后，旧通知失效。错过提醒时，按 Ctrl+K（macOS 用 ⌘K）搜索会话名，选择「回看最近一次监测报警」。也可点接收工具栏的波形图标。按 Esc 返回目标会话标签。
- 手动回看一次性规则时，在原窗口按 Ctrl+K（macOS 用 ⌘K）打开快速操作，输入会话名。按 Enter 查看等待中的规则、重查中断的托盘提醒或回看最近命中。Esc 关闭规则面板并返回目标标签。原会话重连后，旧任务入口会消失。
- 也可以切回原会话，从接收工具栏查看最近命中。查找更早的结果时，在规则任务列表中选取，再点「定位命中字节」。
- 对齐串口日志和波形时，在「离线 UART 波形」点「提取会话事件」保留最近 64 条。要找更早的通知，可在解码前或解码后点「提取命中附近事件」，从当前连续段提取最近一次命中及其前后事件。解码后展开「与串口日志对齐」，在「事件」中选「最近命中」。核对接收块序号和时间，手动选为校时点。若快照未保留完整的命中范围，此筛选不会出现。详见[离线校时](./acceptance/analysis.md#离线-uart-波形包diag-08)。

铃铛表示正在等待，循环箭头表示结果待重查，消息图标表示规则已有命中，波形图标表示监测历史中有报警。多个状态并存时，图标优先显示待重查，随后依次为等待、规则命中、监测报警，悬停可查看全部状态。命中记录无需开启托盘，系统通知是否送达须另行确认。[通知与托盘验收](./acceptance/desktop.md#通知与托盘ux-07)

### 接收缓存与显示

- 实时数据停止时，查看通知中的恢复指引。接收位置失效时先保存所需记录，再重新打开会话。若读取权限被撤销，原视图会隐藏接收内容。按 Alt+T 进入通知，Tab 移至「错误详情」，Esc 返回。
- 在「工作台菜单 → 双会话对比」选择两个已打开的会话。可按时间、事件号或 RX 字节偏移联动滚动，也可关闭联动独立查看。「交换会话」让位置跟随设备。Tab 切换控件，进入记录区后按 ↑ ↓ 选行，Enter 查看完整 HEX，超过 256 字节可翻段。焦点在详情内时按 Esc 返回记录。
- 在双会话对比中打开「设备时间轴」，点「固定此条」或移动滑块选定接收记录。无匹配时点「固定最新」可将该设备的最新记录设为比较基准。点「跟随最新」解除固定。校准前异钟分开，偏移与误差按可精确表示的单位显示，源时间保留纳秒。返回对比时，仍在原读流缓存中的记录可恢复到原位置。
- 要对比两次录制，在两份只读回放的「回放字段曲线」分别分帧，选「用作基准」和「用作对照」。从回放工具栏打开「会话对比」，按帧位置、字节前缀或 1 至 4 个协议字段对齐。差异按钮跳到内容变化或未配对的行，单纯的时差不参与跳转。↑ ↓ 逐行，Enter 看详情，Esc 返回原行。超过 256 字节时两侧同步翻段。撤权后可复制未保存的协议定义。
- 在「工作区菜单 → 协议分帧」中，点「使用已接收范围」取当前会话最近的可用范围。手填时包含起始事件，不含截止事件，最多跨 1024 个事件号。选分帧规则后点「扫描帧」。静默间隔按接收块的时间计算，同一块内无法判断线路静默。改动参数后，旧页仅供核对，重新扫描后再从新结果取样。点「返回分帧参数」可定位首个错误字段。
- 在「协议分帧 → 帧模板」里点「预览帧」核对字节与覆盖范围。「填入反解报文」仅在反解框为空时出现，点「校验并反解」后可比较原变量。修改「模板 JSON」后先应用或还原，再使用表单。还原后可撤销，继续修改定义会清除这次撤销记录。
- 预览或反解成功后，核对目标和字节数，再点「填入发送草稿」。仅写入空草稿，保留模板供核对。发送区启用了预处理或额外校验时，先处理这些设置再加载。关闭工具后检查 HEX、行尾及字节数，点「发送」才会发出。完整帧本次不追加行尾，发送栏可恢复原行尾。重新打开已保存的正文时请再核对发送格式。
- 在「协议分帧」或「回放字段图」展开「协议学习模式」，手动勾选完整帧，或一键选取前 16 个不同帧（不足 16 个时选取全部不同帧）。点「分析所选帧」后，按原帧号核对证据，点「查看原始字节」跳回对应范围。按帧长选择候选，点「编辑此草案」再修改。保存仅导出 JSON，当前字段定义和发送草稿保持不变。
- 在「协议分帧 → 协议字段」输入 JSON 或 YAML，点「编辑字段值」再「预览报文」。未连接时从全零字节开始。改值后点「定位字段值」回到输入区。修改定义或切换源帧前先「还原字段值」，误点可立即撤销。打开文件或加载示例前若提示替换，请核对名称和格式。超限输入保留全文，缩短后才能预览。
- 「协议字节图」标题旁显示来源和范围。原始字节沿用接收偏移，生成帧从 0 开始。改值后上次生成结果失效，有源帧时重新显示原始字节。点击同一字节可轮换查看共用它的位字段，聚焦字节区后也可按左右键查看。
- 在「协议分帧」里使用协议示例时，空栏直接填入。会覆盖已有输入时，先核对列出的字段。Modbus 报文的「载入 HEX 解码」只填入解码框，点「验证报文」才执行本地校验。这两步都不发送数据。
- 「协议分帧 → Modbus 主站时序」填入请求 HEX 后，读取可直接发送。串行重发需留至少 50 ms 迟到窗口。选择重发两次时，响应等待和迟到窗口合计最多 4666 ms。写入先核对设备、单元、PDU 地址和值。串行单元 0 是广播，确认后可能影响整条总线。TCP 单元 0 仍按所选寻址规则处理。详见[主站事务验收](./acceptance/protocols.md#modbus-主站事务参考动作proto-09proto-17proto-20)。
- 「字段曲线 → 打开跨源 XY」前核对两轴的字段、单位、帧范围、会话和时钟。「替换 X 轴」保留已暂存的 Y 轴。重合点可用样本序号逐个定位，点击同一位置保留当前选择。详见[跨源 XY](./acceptance/analysis.md#专业跨源-xy-与李萨如viz-06)。
- 「字段曲线」的压缩只改变绘图点数，CSV 和 MDF4 按按钮旁的帧范围导出。「最近 32 帧」同时改变观察和导出范围。回放的「录制范围」独立扫描，改帧数后重新绘制才更新结果。点「跳至首个缺口」可直接检查缺失位置。详见[长录制字段图表](./acceptance/charts.md#长录制字段图表viz-02)。
- 「协议分帧 → 实时字段图表」可同时选 1 至 4 个通道。暂停跟随时采样和报警继续，最新事件与游标帧号分开显示。竖虚线和缺口说明标出缺失帧位。报警明细在曲线下方，停止后仍可导出，重新采样或折叠前先保存。详见[阈值报警](./acceptance/charts.md#阈值报警viz-14)。
- 「协议分帧 → Modbus 从站模拟」和「会话模板 → Modbus 从站」共用模拟器。「模拟请求」仅修改本地模型。启动实时应答前核对设备、单元范围和模型来源。TCP 直连处理所有单元号。关面板不会停止已受理的独立任务，需停止时点「请求停止」并核对 Host 终态。详见[从站验收](./acceptance/protocols.md#modbus-从站模拟proto-17proto-20)。
- 「协议分帧 → Modbus 寄存器与监视」切换零基或一基时保留实际地址。停止监视后不再发起下一轮，已受理的读取仍会返回结果。只读端打开「仪表面板」可跟随会话读数，无需发起读取。
- 从保持寄存器的读数行进入写入，填值后点「核对写入」。对照设备、单元、显示地址、PDU 地址和实际写入值，再点「写入设备」。设备应答后，可主动读取一次或开启监视，查看[首次回读比对](./acceptance/protocols.md#modbus-寄存器与监视proto-10proto-20)。

- 「显示选项 → 显示保留」按窗口应用到所有会话，调低上限会裁剪实时缓存和冻结快照。选项按可见用量预估当前会话的影响，另列本窗口其他超限会话数。数据到达后预估随之更新，按 Esc 可取消本次选择。字节超限时默认只截去最早接收内容的超额部分。「优先整条淘汰」分别移除最早的显示记录和原始事件。单条接收本身超限时仍保留尾部。已移除的内容不会随设置恢复，完整历史请用录制保存。
- 收发编码独立，HEX 不改变原字节。自动识别只使用连续 RX 前缀，证据不足可手选编码。发送以所选编码计算正文与行尾的最终字节，不可表示时报错并保留草稿。超过生成的 `TX_MAX_BYTES` 使用文件发送，不将单次手动发送拆成可穿插的动作。
- UDP、WebSocket 等按消息收取。空消息单独显示为「空消息 · 0 B」，不增加字节数。解码和搜索可以跨同一消息的连续分片，不能跨独立消息。
- 接收编码菜单用同一份样本的前 12 字节对照 HEX 和各编码预览。识别结果原位更新，统计候选附字节分布得分。方向键浏览不会改写正文，Enter 按所选编码重解原字节，Esc 保留当前选择。可恢复自动识别或保存到当前工作区视图。
- 切换到 HEX 视图后，在显示选项调整每行字节数、1/2/4/8 字节分组和大小写。地址栏和 ASCII 栏使用固定行宽，首次启用时默认每行 16 字节。ASCII 不可打印字节显示为点号。关闭显示选项时按来源和字节位置恢复原选区。
- 在接收日志中，TX 行会标明暂无回执、部分接受、结果未知或已拒绝。悬停发送箭头可核对状态和请求范围，点击查看各段字节的结果与设备确认。后端接受不代表设备已确认。
- 关闭「显示发送内容」会隐藏本视图的 TX 正文，保留发送回执和设备返回的 RX。搜索仍可命中 TX，用搜索栏的眼睛按钮恢复全部发送内容。
- 在接收日志按 Enter 进入逐行导航，方向键选行，Shift+F10 或右键打开「行时间详情」。核对源时钟、接收时间和分辨率。自定义时间模板最多 32 个字符，超限时保留输入并暂用对应时区的默认格式。
- 在「显示选项」更改「接收静默间隔」只影响后续分包。用「行时间详情」查看该包实际采用的阈值。USB 合块可能掩盖线路静默，有独立消息边界时不显示此阈值。
- 在接收视图的「显示选项」打开「文本高亮规则」。关键字和正则按大小写匹配，可启停、排序并设置文字色、背景色和加粗。最多 8 条，优先级从上到下。长记录仅匹配当前展开的文本页。试样与表达式各限 256 个 UTF-16 代码单元，超限时保留修改前的内容。关闭面板后试样丢弃，不写入会话。
- 实时接收视图的「显示选项」可切换当前会话的静默间隔。阈值只应用于后续收到的块。将指针停在包时间上可查看当时的门限、时间来源和分辨率。
- 超过 64 KiB 的长记录先显示摘要。展开后逐页查看当前留存的文本或 HEX，通过原始字节偏移对照记录。协议消息的声明长度和已留存长度分开显示，缺失片段可见。发送错误保留在摘要和发送回执中。
- 「终端排版」的字体、字号、行高和连字用于收发、ANSI、HEX 和回放。文本示例可预览草稿。字段有效时按 Enter 或离开字段即可应用，输入无效时示例保留已应用的值。复原可放弃当前草稿。ANSI 连字由所选字体塑形，鼠标仍可单独选择其中的字符。
- 终端的显示选项可以关闭接收文本自动折行或隐藏发送回显的正文。发送回显标为 TX，隐藏正文时仍可打开发送回执。设备发回相同字节时，仍显示对应的 RX 记录。选项作用于当前打开的终端视图，记录边界、搜索位置和录制字节保持原样。

### 定位、搜索与选区

- 工具栏的「记录定位」可显示行、包与原事件编号，也可按其中一项跳转。包号表示工作台的显示记录分组。点击行上的复制按钮会复制首个事件的定位号，也可先按事件号跳到同一行中的其他事件再复制。完整定位号可粘贴到仍留存该事件的接收或回放视图。跳转时暂停刷新，恢复后接续当前接收。行号和包号从 1 开始。右键添加时间书签后，在「记录定位」里点书签可查看对应事件和字节偏移，手填的定位内容会保留。
- 按 F4 聚焦设备选择框，按 Enter 展开列表。同名端口可按完整来源区分，收起后仍显示来源末尾。选中设备后，按「打开」才会连接。按 F6 回到发送草稿，内容不会自动发送。
- 在「显示选项」启用「文本 + HEX」，或右键某条记录选「在此分屏」。同一条记录的文本和 HEX 一起滚动，接收区较窄时分为上下两行。点「文本」或「HEX」回到单一视图。
- 按 Shift+F6 聚焦接收日志。按 Enter 从当前可见记录开始查看，上下键换行。关闭文本换行或指定 HEX 每行字节数后，再按 Enter 进入正文，左右键横滚。并排显示时继续按 Enter 可在文本、HEX 和所在行间循环。Shift+F10 打开当前记录的操作菜单，Esc 逐层返回。Tab 跳过连续正文，仍能访问发送回执和长帧分页控件。
- 在工作台按 Ctrl+Shift+F（macOS 用 ⌘⇧F）或从快速操作打开「查找字节」。已打开时再次执行会选中查询。输入后自动预览，Enter 和 Shift+Enter 分别循环定位下一处和上一处，Esc 关闭并返回查找按钮。也可在 F1 中改键。从 ANSI 终端打开时切回原始记录，保留原始字节和发送草稿。查找终端画面用「搜索 ANSI 屏幕」。
- 「查找字节」可选择 RX、TX 或收发双向。文字可以按正则搜索，HEX 按原字节查找。查找栏显示序号、方向和首字节偏移，例如 `1/2 RX @7`。左侧竖线标出当前命中涉及的同方向记录，长记录展开到首字节所在页。正则或 HEX 格式有误时，查找框会关联具体错误，修改查询后清除旧提示。超时、解码和查找任务失败分别提示。选择「仅显示匹配」或「隐藏匹配」筛选当前快照中的完整记录。隐藏时显示匹配处数，暂停前后跳转。达到搜索上限或解码不完整时，界面提示且保留匹配筛选前的记录。关闭搜索返回全部方向。
- 查找时接收区会暂停刷新，设备仍可收发。Esc 只关闭查找栏。要查看新数据，点接收工具栏的「恢复显示」。
- 在 HEX 或并排视图选择同一流的连续字节，再打开「字节选区」。支持文本、HEX、带时间戳文本、C 数组、Python bytes 和 Base64。文本可选择解码，带时间戳的格式还可切换来源或接收时间。每行输出时间、RX/TX、原始字节偏移及 JSON 字符串正文。同一面板提供浅色或深色 HTML 与 SVG。HTML 保存完整选区，SVG 按 1024 字节分页并保存当前页。复制和导出的选区均以 64 KiB 为上限。
- 在 HEX 或 ASCII 栏选中同一流中的连续 1 至 8 字节，再打开工具栏的「解释数值」。面板显示源偏移和选区长度，默认从起点按能完整读取的最大位宽（8、16、32 或 64 位）解析，剩余字节单列。8 位不区分端序。结果含有符号与无符号十进制、HEX、BIN、OCT，32 位和 64 位另显示浮点值。

### 发送编辑与设备回执

在「命令库」拖动命令，横线表示插到该行之前，组名虚线框表示移到组尾。要跨页移动，点命令右侧的「移动」，核对顶部来源，切换分组或翻页后选「放到前面」或「放到组末尾」。按 Esc 或点「取消」回到原页和筛选结果。进入编辑会结束移动。移动不会发送命令。

- 可以先写发送草稿再打开连接。首次连接时，若目标视图没有草稿，连接过程中输入的内容会一起带入。若目标视图已有草稿，保留原文。打开连接不会自动发送草稿。
- 发送栏的混合输入接受两位 HEX、双引号文本及字节转义，例如 `41 42 "AB" \r\n`。引号内的普通字符按发送编码转换。编辑器实时预览正文并定位无效片段。确认后正文写入当前视图的 HEX 草稿，行尾和校验沿用发送栏预览，使用发送操作时才提交 Host。
- 文本模式按 Enter 换行，Ctrl+Enter（macOS 用 ⌘↵）发送。选择「行输入」后，可发送的单行草稿左下角会显示 Enter 发送提示。先确认输入法候选、目标和字节数，再按 Enter 发送。载入命令、切到 HEX 或更换会话后，需要重新选择「行输入」。
- 切换串口标签后，回到原标签查看发送回执。按设备名和操作编号核对结果。「上次回执」属于前一笔，本次提交尚未接纳或提交失败。后端接收的字节范围和设备应答分开显示。
- 在「发送校验」中，起止留空时自动取对应边界。校验范围和最终发送字节都从 0 计数，`[0, 2)` 表示偏移 0 和 1 的两个字节。启用预处理后先生成预览，再核对行尾和追加字节。
- 发送编辑区用主修饰键（Windows/Linux 为 Ctrl，macOS 为 Command）加右或左方括号缩进或减少缩进，每一级两个空格。混合输入可用主修饰键加斜杠切换区块注释，也可用编辑器按钮。应用前核对排除注释后的 HEX 预览，普通文本里的注释符号仍按字面发送。
- 在「控制线与回执」手动操作 DTR、RTS 时，先看按钮下方的占用说明。DSR/DTR 管理 DTR，RTS/CTS 管理 RTS。若驱动接管 RTS，该线也不能手动设置。操作后核对请求值与有效值，出现「确认值与请求不符」时按有效值判断当次结果。
- 在「控制线与回执 → 实际输入采样」按列查看 CTS、DSR、RI、CD。次数只统计连续采样间观测到的变化。打开时间旁的详情可复制当前样本，实时表继续更新。关闭再打开可取新样本。
- 在「控制线与回执 → 回执」查看本次会话已加载的控制记录。页签标出总数，按受理时间从新到旧列出最近 12 条。用「显示更早回执」展开其余记录。详情按动作和毫秒时间区分，按 Esc 返回原入口。
- 「等待队列结算」适用于有权限的只读和可写会话。可手填截止操作 ID，或从当前会话同一代次的近期操作中选取。选取只填入 ID。点击后从 Host 受理起计时，等待到该操作为止的队列项全部结束。后续入队不延长等待，超时或停止等待不取消原操作。各项是否成功需查回执。
- 「等待输出排空」需要可写且支持排空的连接。取消请求发出后等最终回执，结果未知时先核对连接。排空成功也不能证明对端已收到。
- 在「控制线与回执 → 操作系统发送队列」点「等待归零」，最多观察 5 秒。停止或超时保留最后样本，不会中断发送。0 B 只说明该次采样没有待发字节。读取失败时查看原位提示，手动重试。
- 在「控制线与回执」清理队列时，先核对端口、Host、方向和范围。应用层只能取消尚未提交给驱动的排队发送。驱动层会丢弃所选方向的缓冲数据。清理保留接收历史。
- 在「回执」查看清理结果、受影响的发送和驱动报告的字节范围。操作成功时，丢弃量仍可能未知。配置回执、写入接受范围、排空和物理线状态的区别见[系统串口与 PTY 能力](./architecture.md#系统串口与-pty-能力)。

### ANSI 终端与输入

- 在终端的显示选项打开 ANSI 终端查看光标、颜色和屏幕序列。可选择收到 LF 时回到首列。选择文本、HEX 或搜索可回到原始记录。HEX 保留控制序列和被光标覆盖的字节。重新进入 ANSI 时需再次启用键盘发送，切换显示不会取消已接纳的独立粘贴任务。视图从最近连续 RX 段重建，缺口和来源变化会重置终端状态。
- 无回显设备可在启用键盘发送后开启「本地键入回显」。在独立区域查看最近的本机输入，通过「活动」确认发送结果。关闭回显或键盘发送会清除该处文本。
- 开启「发送键盘输入」后，在 ANSI 终端粘贴文本并确认字节数即可发送。剪贴板换行按终端惯例转为 CR，正文使用当前发送编码。设备启用括号粘贴时，可在本次确认中关闭。使用 UTF-8 且未勾选括号粘贴时，可选字符间隔。粘贴多行命令时还可设置行间隔，让设备处理完上一行再接收下一行。两项同时设置时，行尾取较长间隔。每次粘贴默认恢复自动分块，关闭行间隔。Host 按线路速率与分片间隔发送，编码后的上限为 128 KiB。操作终态和分片回执可在「活动」查看。
- 设备启用 xterm 鼠标追踪后，可在 ANSI 终端单独开启「发送鼠标报告」。终端已聚焦时报告才会发送。按 Shift（macOS 按 Option）可使用本地选区。鼠标追踪期间可从「终端链接」打开 OSC 8 链接。链接列表支持键盘和中键，浏览器在新标签页打开。
- 启用「发送键盘输入」后，焦点内的方向键、功能键和控制键按终端模式发送。应用快捷键优先。`F8` 和 `Shift+F8` 分别切换到下一个、上一个视图。单视图时终端也保留这两个键，避免误发。若要把 F8 发给设备，先按 F1 为视图切换改键。按 Shift+Tab 移出终端焦点。需要发送粘贴文本或输入法组合文本时，可使用发送编辑区预览。活动页保留实际发送回执。
- 对端约定接收 CSI 行列时，在可写会话中开启「发送键盘输入」和「发送 CSI 窗口尺寸」。开启后先发送当前行列，后续在本地窗口尺寸稳定时上报。快速缩放只保留最新待发尺寸。冻结或重新连接后需重新启用。 [xterm 控制序列](https://invisible-island.net/xterm/ctlseqs/ctlseqs.html)
- 对端提供 POSIX shell 时，在可写 ANSI 会话中开启键盘输入并展开「POSIX shell 终端设置」。先选择颜色兼容级别，切换时会重设 TERM。按需调整 TERM 和行列。行列填 1–65535 的十进制整数，留空时读取当前屏幕。真彩色将 `COLORTERM` 设为 `truecolor`，其他级别由 `TERM` 告知对端。核对目标和完整预览，在空提示符处插入命令，再到终端按 Enter，使随后启动的程序继承变量。 [terminfo 能力](https://invisible-island.net/ncurses/man/terminfo.5.html)

### ANSI 历史、搜索与导出

- 展开「ANSI 历史」查看当前视口行号、保留行数和早期行淘汰状态，可跳到首行、最新行或指定的保留行。回滚上限为 0 到 50,000 行，默认 3,000，按窗口偏好保存。调整后从当前保留的连续 RX 重建。冻结只固定显示，接收和录制继续运行。盘上录制从录制列表打开。
- 展开「搜索 ANSI 屏幕」检索当前活动屏幕和可用回滚历史，可按正则和大小写查找，并高亮当前匹配。搜索框中按 Enter 从第一项开始，再按跳到下一项。Shift+Enter 从末项开始或跳到上一项。到达首尾后循环。Esc 关闭面板并清除搜索高亮，重新展开时保留查询。屏幕改写、模式切换或折行变化会撤销旧结果。频繁收到数据时可冻结显示后搜索。「查找字节」检索原始数据，仍能查到已被屏幕覆盖的文本或控制序列。
- 「导出 ANSI 彩色屏幕」保存当前可见行的文本和显示颜色。文件为带 SGR 样式的 UTF-8 文本，可用支持真彩色的终端查看。录制及原始字节导出仍用于核对设备发来的控制序列。

## 契约与功能接线

Rust 包、共享 profile 和默认成员读取根 [Cargo.toml](../Cargo.toml)，共用 Cargo.lock 与 [.cargo/config.toml](../.cargo/config.toml) 的 target。只检查无头 Rust 包时无需前端产物。桌面 Rust 检查和 Native 绑定生成先准备 `dist/`，浏览器用的 `dist-web/` 不能替代它。

1. 对照[需求](./requirements.md#归属与阶段)和[共用任务](./plan.md#合并与暂缓)，选一个可验收的操作。按[基座、内置和市场分工](./architecture.md#宿主随包和市场插件)复用已有接口，分别核对相关编号的成功与失败结果。页面放 `src/pages/`，有独立业务规则时建立 `src/features/<domain>/`。
2. `src/routes.tsx` 注册路由、布局、懒加载与导航；共用操作进入 `src/commands/`，同步深链和窗口路由白名单。
3. 局部草稿由组件拥有，偏好复用 Provider/同步器；未保存工作登记 `useUnsavedWork`，文案补齐中英词典。
4. 业务能力进入 Host 服务与目录，系统交互进入 Native 服务；命令处理边界适配，手写前端经 `src/lib/tauri.ts`。
5. 按下表更新受影响的生成物，核对差异并与源码一起提交。共用 target 的生成和 Cargo 任务依次执行。
6. 按[测试范围](./testing.md#日常验证范围)验证业务规则和真实入口。移除功能按[模块与类型](./conventions.md#模块与类型)核对调用方和关联资源。

| 变更来源                                                                       | 依次执行                                                             | 核对并提交                                                                                                     |
| ------------------------------------------------------------------------------ | -------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| Host wire DTO、目录、共享默认值或样例                                          | `pnpm contracts:generate`、`pnpm contracts:check`                    | [Host 生成目录](../packages/contracts/src/generated/)中的类型、draft-07 schema、校验器、目录、默认值和正负样例 |
| [Native 注册](../src-tauri/src/bindings.rs)、命令签名、关联 DTO 或客户端默认值 | 准备 `dist/`，再运行 `pnpm bindings:generate`、`pnpm bindings:check` | [Native 生成目录](../src/lib/generated/)中的 `bindings.ts` 和 `client-defaults.json`                           |

调整 `IpcMessage` 时同步核对[消息方向](./architecture.md#客户端入口)和生成器中的 `hostMessages`，用同一批 Rust 样本验证双向入口及客户端收帧入口。Host 校验器按导出名编译，再逐条核对正负样本。只增删或重排样本时，`validators.mjs` 应逐字节不变。视图输入仍单独编译，签名包重建按[视图验收](./acceptance/lan.md)核对。

两边都受影响时先更新 Host 契约。一般用 `pnpm build` 准备桌面前端。旧绑定导致类型检查无法先通过时，可沿用 [CI 的生成物检查流程](../.github/workflows/ci.yml)，先用 `pnpm exec vite build` 准备 `dist/`，生成后再跑 `pnpm typecheck` 和受影响的测试。客户端仍需校验未知输入。

### 生成器如何复用定义

生成器在单一 Ajv 根下复用相同定义。发生冲突时，该定义及依赖保留原命名空间。出现独立 URI 或锚点时沿用原编译方式。完整校验器按类型合并可识别的 `JsonValue` 递归分支，沿用 Rust 安全整数边界。

主校验器[复用诊断构造、错误累积和子字段上下文](../scripts/contract-error-factories.mjs)。仅当某个静态 schema 的所有读取都是对 `properties` 的自有字段检查时，才用同名键表替代嵌套定义。枚举、类型值及其他读取保留原样。仅复用校验函数体内完整匹配的静态字段存在性判断。保留每次属性读取、短路顺序与自有字段检查。只合并完整匹配的诊断构造、追加和计数语句。实例路径与 schema 路径的静态字段后缀完全一致时可复用。`#/oneOf/N` 只在分支号可逐字还原时传数字，保留带前导零、符号或超出安全整数范围的路径原文。动态参数保留原求值顺序。错误计数和校验分支不变。生成后运行 `node --test scripts/contract-error-factories.test.mjs`。[差分测试](../scripts/contract-error-factories.test.mjs)遍历全部导出，用 Rust 夹具、启动默认值和边界样本对照 Ajv 的判定、错误路径、参数和顺序。升级生成依赖时另测冷启动和连续校验开销。Rust schema 和独立签名视图校验器保持原状。

## 身份、资源与依赖

[app.config.json](../app.config.json) 管理名称、标识符、深链、浏览器存储空间和更新信任，`pnpm config:sync --config <配置补丁.json> --dry-run` 预览，去掉 dry-run 同步，再 `pnpm config:check`。身份变化可能改变数据位置，脚本保留原用户数据，已分发身份迁移另行设计。

同步器在 identifier 或 repositoryUrl 改变时清空原更新端点和公钥，只改变更新端点时也会清空公钥；同一产品迁移需要保留信任时，在补丁中显式提供匹配的端点和公钥，见 [init-lib.mjs](../scripts/init-lib.mjs)。配置同步不迁移磁盘数据。

[repository.config.json](../repository.config.json) 管理仓库、分支、市场和链接模板，修改后运行 `pnpm repository:sync` / `pnpm repository:check`，提交生成同步结果。同步更新受管链接与模板，不配置远端权限、Secrets、签名门户或域名；平台 API 在 `scripts/hosting/` 适配。

`repository.generated.json` 保存上次同步的公开配置，用于识别旧链接，和配置一起提交。修改链接优先改模板；更换托管平台须实现发布适配器，再设置 provider，子模块 gitUrl 不承担插件下载或信任配置。

品牌源在 `resources/branding/`，修改 SVG 后执行 `pnpm branding:generate` / `pnpm branding:check`，提交 icons 和安装器生成结果。安装器保留原生文字区、高 DPI 缩放和本地修复；升级 Tauri 时审查 NSIS/WiX 模板差异。皮肤和内置图片分别按 [skins](../resources/skins/README.md)、[wallpapers](../resources/wallpapers/README.md) 维护。

新增共享外观字段从 `crates/core` 的设置 DTO/默认值和生成结果开始，再接前端归一化、`applySettings`、语义 token 及设置控件；客户端窗口偏好走 ClientState。设置搜索控件 ID 与索引同步维护。

新依赖评估用途、替代方案、许可、平台、包体与安装脚本，提交最小清单/锁差异。锁冲突先合并清单，再用规定工具链基于已有锁重新解析；避免删除锁文件整体升级。

ReactDOM 的[本地补丁](../patches/react-dom@19.3.1.patch)仅跳过 textarea 未变默认值的重复写入。升级时用 `pnpm patch` / `patch-commit` 维护精确版本与锁摘要；核对输入、表单 reset、受控值更新、[输入性能](./testing.md#前端与脚本)及冻结安装，不改 `node_modules`。

## 构建与发布

当前发布/Pages 模板停用，签名和更新配置待启用。手动 CI 见[测试指南](./testing.md#持续集成)，安装包和实机验证见[安装与发行验收](./acceptance/release.md#安装与发行验收)。

```sh
pnpm version:check
pnpm app:build
```

普通本机构建不改版本号。Windows 如只需 NSIS 安装包，改用 `pnpm app:build --bundles nsis`；需要便携包时用 `pnpm app:portable`。
macOS 的 DMG 验收构建用 `pnpm app:build --bundles app,dmg`，保留 `.app` 供安装组件收据核对。

仅在准备新版本时运行 `pnpm version:set <新版本号>` 并复核差异。版本脚本同步 npm/workspace、Tauri、Cargo 共享版本与锁文件。MSI/NSIS 的版本范围及预发布限制由 [version.mjs](../scripts/version.mjs) 校验，不能仅靠选择其他 bundle 绕过配置约束；已发布版本号不复用。

构建收集同源桌面、Host、CLI、MCP 和组件清单；`--optimize size|speed` 均为 release，默认 size。固定 Node 由构建机验签并准备，需 `gpgv` 和系统 `tar`，Linux 另需 `dpkg-deb`。离线缓存、许可和跨目标准备见 [runtime 输入](../resources/runtime/README.md)。

交付从 `artifacts/<version>/<target-triple>/installers/` 或 `portable/` 取文件，manifest 记录版本、target 和文件 SHA-256。同一版本/target 的该类产物整体替换，保留其他版本和另一类，失败恢复旧 bundle。Windows 产出 NSIS/MSI，macOS app/DMG，Linux 格式由 Tauri bundle.targets 决定。

在「关于 → 随包许可与归属」可离线核对并导出各份原文。若文件缺失或摘要不符，先检查安装来源并恢复同一构建的文件，再选择「重新核对随包文件」。

「前端依赖许可」按包名、版本或许可筛选，导出始终保留完整清单。若提示「摘要不符」，核对构建和文件的两份摘要，恢复同一次构建的文件后点「重试」，原筛选条件会保留。若显示「未核实」，可导出后与原构建收据核对。[发行核对步骤](./acceptance/release.md#许可清单sec-06)

Windows portable 包含程序、组件和许可证，需要 WebView2，数据写当前用户目录；应用内更新会转为安装版。`--skip-build` 核对构建收据、配置和组件哈希，源码变化需重新构建，复用 speed 时同时指定策略。macOS 和 Linux 分别使用 app/DMG 与 AppImage/系统包。

### 签名与更新

代码签名验证系统发布者，更新签名验证包和版本。**先确定最终交付字节，再生成更新签名与清单。**

- Windows 可选 SignPath 配置当前只覆盖 x64 NSIS 外层，安装后 exe、MSI 和第三方组件须另行处理。启用前确认服务资格、证书主体、审批人和最小 Secret 权限；后签改变字节，现模板拒绝与更新签名同时使用。
- SignPath 的提供方和公开签名策略入口、账号 MFA、人工审批及 `.signpath/artifact-configuration.xml` 随启用一起核对；token 仅限提交签名请求。PFX 和 SignPath 二选一，硬件或其他托管签名尚未接线，需实现工具与 signCommand。
- PFX 使用 `WINDOWS_CERTIFICATE` / `WINDOWS_CERTIFICATE_PASSWORD`；macOS 的证书、身份与公证 Secrets 读取 [release 模板](../.github/workflows-disabled/release.yml)。正式 macOS 分发完成 Developer ID 签名、公证与 stapling；Linux 当前提供哈希，未配置独立包签名。凭据通过受控渠道提供。
- 更新在 app.config 配置匹配端点、公钥，发布端配置 `TAURI_SIGNING_PRIVATE_KEY`，加密私钥另设 password Secret。公钥固定在安装包内，deployment 仅可覆盖 HTTPS 镜像或以空端点禁用，不能替换公钥。
- 启用后发布模板核验四目标、最终资产、签名版本和唯一 latest.json。无公钥的旧客户端需手动安装可信版本，换钥使用过渡版本或手动安装。
- Windows 当前用户版 NSIS 在隔离目录测量最终安装包的输出，用发布密钥绑定套件摘要和版本，再重新暂存核对。草稿的 Windows 更新签名资产与 `latest.json` 使用这次复验的同一份签名。
- 发布准备保留正式源、tag、构建环境、许可、组件收据、签名及最终哈希；验收升级时采用两个不同版本，覆盖发现、下载、验签、未保存协商、安装和重启。

### 交付检查

1. 确认可交付候选、需求范围和有效里程碑 CI，在 PR 准备用户可见摘要及升级限制。
2. 启用模板或首次可能触发时，先核对 Actions 完整 SHA、参数、平台、Secrets 和发布授权。Pages 模板合入 `.github/workflows/pages.yml` 即命中路径过滤，合入前完成预览检查，并固定模板内仍使用版本标签的 Actions。 [Pages 模板](../.github/workflows-disabled/pages.yml)
3. 打发行标签或手动触发前完成同源候选的适用验收，核对最终摘要、发布者、许可、安装／卸载、协议关联、自启动、更新及失败恢复。Windows MSI 按机器卸载不保证清除原账户 HKCU，需要在原账户关闭自启动。
4. 授权后在相应 main 提交打 `v<version>` 标签，或按模板选择已确认的标签手动触发。Release 模板同源构建四目标，通过资产、更新清单与必要作业的门禁后自动公开同一 Release。需要人工审批间隔时，先调整模板门禁再启用。 [Release 模板](../.github/workflows-disabled/release.yml)
5. 有 draft 时，失败或取消后的 draft 用于排查。公开后观察安装和更新报告。撤回有误的清单或资产时保留证据并使用更高修复版本，留存已公开版本的原始产物。

发布说明从 tag 源提交对应的已合入 PR 读取“变更内容”和“影响范围”，也支持显式的“变更摘要”和“升级与限制”；这些标题是工具契约。版本 PR 覆盖上一公开正式版以来的全部变化，可用 `pnpm release:notes` 预览（需完整 Git 历史及 gh 认证）。命令读取 GitHub 并写入本地 `artifacts/<version>/release-notes.md`，已有同路径文件会被覆盖。更新清单生成后再编辑 Release 正文不会自动同步其中的说明。

## 收发与录制排障

先用 [`virtual:echo`](../README.md#不接硬件试收发) 验证工作台。回环通过后，再换成目标设备，逐项核对串口参数和协议。

- **启动时出现提示**　「部分工作台数据未能更新」表示某次读取失败。先核对会话状态和发送回执，避免重复发送。若显示「本机服务连接失败」，用「重试连接本机服务」恢复连接。已过期的任务会自动从历史列表移除。
- **怀疑丢数据**　从会话底栏打开「运行状态」，选「检查缺口」直接进入「丢数据」。读取缺口表示读端漏取事件，来源缺口由采集流报告。最近缺口跟随当前订阅，记录数与字节数只统计留存范围。点 HEX 回到原会话看字节，或点「运行状态」查看队列占用和峰值。
- **回看缺口**　回放、录制尾部及「断线前的收发记录」在原行列出缺口原因、已知事件序号和字节范围。`[5, 6)` 表示包含 5、不含 6。「未知」表示无法确定丢失量，`0 B` 表示确定没有丢失收发字节。超过两段时，`+N` 表示另有 N 段。
- **录制失败**　从「运行状态」打开「录制」，对照失败原因和已同步条数。本地选择「回放与修复」，手动选择原录制并校验，按报告确认可恢复范围。未封存的引用可能被后续追加复用，工具不会自动选源或启动恢复。远端录制请在保存文件的主机上校验。

| 现象                   | 先检查                                           | 下一步                                                                                                         |
| ---------------------- | ------------------------------------------------ | -------------------------------------------------------------------------------------------------------------- |
| 找不到设备或无法打开   | 确认使用桌面或已配对的浏览器，查看连接栏的错误码 | 刷新设备。若只缺物理端口，检查系统设备列表、驱动和访问权限。                                                   |
| 查找后看不到新数据     | 检查接收区底栏是否提示「显示已暂停」             | 点接收工具栏的「恢复显示」，再核对 TX 和 RX。                                                                  |
| 能发送，没看到回复     | 区分 TX 和 RX，检查过滤、暂停和跟随状态          | 查看发送回执。若写入完整，核对设备要求的波特率、校验位、行尾和请求格式。                                       |
| 收到乱码或多出几个字节 | 切换 HEX，核对原始字节                           | 只改显示时调整接收编码。发送前核对发送编码、行尾、校验和字节数。                                               |
| 发送结果未知           | 在「任务」中查询原操作和回执                     | 对照已接纳与未知范围。先确认设备实际状态，避免重复执行同一命令。                                               |
| 看不到早先的数据       | 区分实时缓存和录制                               | 上滚只停止跟随，暂停固定显示快照。查看已保存的历史请打开录制目录。                                             |
| 回放未显示新记录       | 检查录制是否完成、目录是否正确及是否有读取权限   | 用「单步读取」观察下一条记录。不完整录制先保留原目录，再查[恢复步骤](./acceptance/logging.md#崩溃安全log-12)。 |

### 哪个操作会停止任务

- **暂停显示、关闭视图**只改变查看方式。录制和独立任务可以继续运行。要取消[日历定时任务](./acceptance/automation.md#日历定时任务auto-08)，重新打开面板，核对任务编号，选择「停止计划」并等待 Host 确认。
- **停止录制**后等到「录制完成」再核对文件。普通「打开回放」只读，向设备写入需另选「发送式回放」。
- **关闭会话**用于释放本次连接。关闭整个桌面窗口后，Host 仍可能在运行。需要更换开发构建时按[桌面启动与重启](#桌面启动与重启)处理。

## 排障与清理

设备、数据和回放问题先查[收发与录制排障](#收发与录制排障)。启动或构建问题请记录应用版本或源码提交、系统、错误码和触发步骤，再检查进程及日志。设置中的诊断区按 UTC 显示采集时间。打开「报告与日志」复核脱敏结果和私有内容，复制或保存当前预览。需要新报告时先刷新，或从帮助菜单点「采集并复制诊断」。[日志来源与脱敏](../src-tauri/src/diagnostics.rs)由桌面端处理。

| 现象                                                | 检查                                                                                                                                                                                                |
| --------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 窗口不出现/白屏                                     | 已有实例、托盘/显示器、WebView、终端和原生日志、资源路径/CSP；真实窗口按[桌面边界](./testing.md#桌面边界)安排                                                                                       |
| `HOST_START_FAILED`                                 | 正式相邻 Host、相同 profile、程序源身份及 Windows Job 限制                                                                                                                                          |
| Host 失效后重试失败                                 | 检查是否已显式重新附着到新 epoch，保留本地草稿，不重复发送旧动作                                                                                                                                    |
| command not found / permission denied               | 当前二进制、命令注册、生成绑定、capability、窗口身份及目标授权                                                                                                                                      |
| 串口无法连接                                        | 使用工作台平台引导，核对实际设备、驱动、权限和原始错误；拒绝访问不能据此猜测占用进程                                                                                                                |
| 1420 端口冲突                                       | 确认进程归属；改端口同步 Vite、Tauri devUrl 和编辑器调试配置                                                                                                                                        |
| Rust 长时间无输出                                   | CPU/磁盘、实际编译/链接进程与日志；保留缓存，顺序执行共享 target 的任务                                                                                                                             |
| `Blocking waiting for file lock on build directory` | 另一 Cargo 正在使用同一 target；先核对任务归属并等待或停止自己的检查。显式 `--target` 仍共享根构建目录锁；无头检查可用独立 `--target-dir .cache/local-acceptance-target`，真实桌面验收优先放独立 CI |
| Windows 无法覆盖 `serial-workbench-host.exe`        | 后台 Host 仍在运行；先核对该 profile 的在途工作，再用已构建 CLI 的 `--profile <实际绝对目录> host stop --json` 正常停止并等待 `stopped: true`，随后重试构建                                         |
| Windows 的 `tar: Cannot connect to D:`              | 核对启动的是否为当前仓库的准备脚本，以及 `%SystemRoot%\System32\tar.exe` 是否可用。当前准备器直接调用系统 tar，避免使用 `PATH` 上的其他实现。 [固定 Node 资源](../resources/runtime/README.md)      |
| EPERM / 归档失败                                    | 确认占用来自本轮程序或扫描，停止自己的相关进程再重试；保留失败证据                                                                                                                                  |
| 图标或安装器仍旧                                    | 核对源 SVG、生成资源、实际 exe/快捷方式和系统图标缓存，重新构建                                                                                                                                     |
| 保存/恢复失败                                       | 区分 Host CAS 与 ClientState，重读冲突，损坏/未来格式保留原件，不编辑版本号强行覆盖                                                                                                                 |

### 插件启动失败

在运行 Host 的电脑上打开「插件」。若列表加载失败，先点「重新加载插件列表」。另一窗口变更授权或替换插件后，重新核对归档和权限，再发起需要确认的操作。

打开插件详情，选择「更多操作 → 刷新详情」，记录版本和错误码。

- 缺少运行时或依赖、平台不符、完整性检查失败时，核对操作系统和处理器架构，用可信的完整安装包修复。源码运行按[固定 Node 运行时](../resources/runtime/README.md#准备目标资源)准备资源，安装系统 Node 无法替代随包文件。
- 报告不兼容时，核对插件声明和 Host 所用发行版本。提示中的 Node.js 版本来自[当前客户端的配套清单](../resources/runtime/node-release.json)，远端 Host 的实际版本需要单独确认。
- 启动超时、后台中断或进程退出未确认时，先核对进程、任务结果与设备状态，确认可以安全重试后再点「重新启动插件」。

### 清理构建产物

日常优先清理已确认闲置、可重建的具体目录。使用下表的清理命令前，给同一命令追加 `--dry-run` 预览实际路径。运行中的 Host、仍要复查的验收证据和正常使用的编译缓存需要保留。

| 命令                            | 处理范围                                                          | 需留意                                                                                                                     |
| ------------------------------- | ----------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `pnpm clean:outputs`            | 前端、测试、安装暂存，以及 `artifacts/` 和 `.cache/` 里的生成内容 | 保留默认 Cargo 缓存，安装暂存 `release/bundle/` 仍列入清理。在 `artifacts/` 和 `.cache/` 中识别并保留带 Cargo 标记的目录。 |
| `pnpm clean:artifacts`          | 整个 `artifacts/`                                                 | 含版本归档和临时验收产物。                                                                                                 |
| `pnpm clean:temporary`          | 临时报告、前端输出、默认 Rust target、工具缓存和旧便携包备份      | 保留正式版本归档和已安装依赖。后续 Rust 构建会重建默认 target。                                                            |
| `pnpm clean` / `pnpm clean:all` | 默认构建输出与整个 `artifacts/`。all 还清根 `node_modules/`       | 重装依赖使用冻结锁文件。                                                                                                   |

例如运行 `pnpm clean:outputs --dry-run` 后，先核对 `.cache/dev-runtime/`、验收收据和版本归档。预览含需保留的文件时，直接选定可重建的闲置子目录处理，或先把需保留的证据留存到清理范围外。准确范围见 [clean-lib.mjs](../scripts/clean-lib.mjs)。自定义 target 先确认归属和占用。磁盘活跃时间长期接近 100% 时，在主工作区复用依赖和默认 target，顺序执行共享 target 的检查；日常先选相关无头检查或 `cargo check`。需要链接时按[测试指南](./testing.md#rust-与生成)准备资源。清理后核对目录与可用空间，额外 worktree 随[合入与清理](./conventions.md#合入与清理)收尾。

默认 Cargo target 是 `src-tauri/target`。检查增长时先看 `debug/deps`、`debug/incremental` 和 `e2e`。硬链接可能被重复计入文件大小，余量以 `node scripts/doctor.mjs --disk` 为准。开发和测试共用只含文件名和行号的调试信息，默认关闭增量编译，未变化的 Cargo 产物仍可复用。连续修改 Rust 时可在当前终端为单次任务设置 `CARGO_INCREMENTAL=1`。需要在调试器里查看变量时，可临时设置 `CARGO_PROFILE_DEV_DEBUG=2`，调试测试时用 `CARGO_PROFILE_TEST_DEBUG=2`。

Windows 上的系统临时目录通常在 C 盘。将仓库放到其他盘时，可从仓库根目录在当前 PowerShell 会话设置临时目录，再在同一终端执行构建和测试：

```powershell
$env:TEMP = [IO.Directory]::CreateDirectory((Join-Path (Get-Location).Path '.cache/local-temp')).FullName
$env:TMP = $env:TEMP
```

独立验收必须使用额外 target 时，优先复用 `.cache/local-acceptance-target`。归档收据后核对该目录是否还需保留。旧的增量产物可在确认 Cargo 已退出后单独清理，例如默认 target 下的 `debug/incremental`。

带 `-Force` 的检查与删除、修改、服务启停分开调用。遇到 blocked by policy，检查是否混用操作并核验实际结果，记录仍失败的命令和错误。
