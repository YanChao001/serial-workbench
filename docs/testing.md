# 测试指南

<a name="测试与验收"></a>

从仓库根目录运行，按改动选择检查。记录候选提交、平台、命令、实际命中的用例及结果。工作树有影响结果的未提交改动时注明范围。过滤后零命中、平台跳过、缺少依赖或未执行的场景单列待验。跨进程与实机步骤见[专项验收](./acceptance.md)，逐项结果见[需求账本](./feature-status.json)。

[日常检查](#日常验证范围) · [桌面边界](#桌面边界) · [Rust 与生成](#rust-与生成) · [文档验证](#文档验证) · [CI 模式](#持续集成) · [失败复验](#失败定位与复验顺序)

## 日常验证范围

| 变化                        | 选择                                                                                             |
| --------------------------- | ------------------------------------------------------------------------------------------------ |
| 文档、链接或路径            | 按[文档验证](#文档验证)核对格式、链接、命令与证据。                                              |
| TypeScript 业务、状态与组件 | 相关 Vitest、`pnpm typecheck`、`pnpm lint`，界面接线再选无头浏览器场景                           |
| 工程脚本                    | `node --test <相关.test.mjs>`，核对实际命中及平台条件                                            |
| Host/Rust                   | 受影响包和目标的测试、格式及 Clippy 检查，跨程序测试先构建同源入口                               |
| DTO、命令注册或契约         | [对应生成与检查](./development.md#契约与功能接线)、Rust 和 TS 样例，以及实际调用语义             |
| 存储、权限、取消、恢复      | 选取受影响的成功与失败路径，如保存冲突、未来格式保护、撤权、晚到结果或资源回收                   |
| 里程碑                      | 综合复审、`pnpm verify`、无头 UI、工作区 Rust 检查，集中运行[完整四目标 CI](#完整候选)和适用专项 |

运行完整脚本测试 `pnpm test:scripts` 时，先用 `node -v` 核对 [CI 使用的 Node 版本](../.nvmrc)。日历和自动化用例会直接加载插件代码，依赖 `Temporal` 和 `node:worker_threads` 的 `locks`。若提示这些能力缺失，先核对实际运行测试的 Node。

可在同一轮脚本测试中启用两个独立对端。将 `SWB_TEST_PYTHON` 设为 Python 3 可执行文件路径，复验[设备文件新建与删除](./acceptance/transfer.md#micropython-设备文件新建xfer-06)。将 `SWB_MDF4_READER_ROOT` 设为独立安装 `asammdf==8.8.33` 的目录绝对路径，并确保 `python` 可用，复验 [MDF4 读回](./acceptance/analysis.md#mdf4-专业导出viz-13)。两项都不需要物理串口。

从实际用户行为、契约或故障后果选测试。优先复用能发现同类回归的现有用例，在真实系统、平台差异或跨进程行为会改变结论时做集成验证。夹具只准备用到的输入。定向检查足以支持当前判断时停止复跑，阶段出口执行相应正式验收。删除功能时同步清理专属用例。

变更[基座与插件边界](./architecture.md#宿主随包和市场插件)涉及本机串口时，在离线且相关插件停用的环境中验证受影响的基本操作。插件参与设备操作时，再按实际流程核对授权、写入仲裁和资源交还。

异步用例分别核对接纳、执行者实际收到信号和最终结算。用真实状态或回执放行下一步，超时用于诊断缺少的阶段。跨进程就绪文件须在内容写完后原子发布。授权变更尤其要等执行者实际收到取消，再验旧任务结果和资源回收。

Rust 候选提交前，对受影响的包运行 `cargo clippy --locked -p <包> --all-targets -- -D warnings`。共享契约、清单校验、父模块导入或夹具发生变化时，纳入直接调用方、示例和集成测试。里程碑候选再运行工作区范围的检查。

变更工作区等共享数据的默认值时，同时核对 Core、生成样例与 Host 的[共享文档测试](../crates/host/tests/shared_documents.rs)和[Host IPC 用例](../crates/host/tests/shared_documents_host.rs)。系统默认值和用户显式命名分别验证。

## 设计与复核测试门槛

- **先判断是否需要硬门槛。** 有明确用户预算、代表性负载和可重复结果的测量适合阻断交付。故障定位、趋势观察和探索性负载按需采样。从用户后果定指标、计时边界和典型设备、负载。人工降速、加压或通用经验值作为正式门槛前，用项目自己的基线校准。
- **核对指标的实际含义。** 把分位数、成功率或超时写成具体测试边界，明确样本单位、样本量、排序位次、允许失败次数与等于阈值时的结果。用可手算的样本检查边界。如果单个偶发样本足以改变结论，先审查样本量与统计口径。不同输入类型各自统计，避免一类工作掩盖另一类的问题。
- **用可重复的对照确定余量。** 在固定环境、运行时和负载下取得多轮基线，错开无关重负载并记录机器资源。用最小对照分离应用工作和平台等待。保留尾部样本，按观测波动和用户容忍度定预算。
- **失败后先决定下一次运行要回答什么。** 产品故障先修并定向验证，基础设施故障恢复后重跑受影响作业，两者难以区分时先用现有日志和小范围对照定位。定向验证提供新证据后，再按里程碑候选的复验需要进入完整矩阵。主动复核反复在临界值跳动的硬门槛：使用同一批样本比较现行规则和候选规则，判断两者能检出的用户回归，按用户确认更新验收标准。保留原样本与原判定。

## 前端与脚本

日常按上表选择。例如修改连接默认值的前端处理时，用 `pnpm exec vitest run src/lib/client-connection-defaults.test.ts`。修改验证调度时，用 `node --test scripts/verify.test.mjs`。

`pnpm verify` 运行 Vitest、脚本测试、格式、lint、类型、配置、品牌和版本检查。全部通过后构建桌面前端。默认最多并行三组，资源紧张时用 `pnpm verify --jobs 1`。日志见 `.cache/verify/`。无头 UI、Rust、Host 契约与 Native 绑定检查、`pnpm planning:check` 需要按范围另行运行。[执行顺序](../scripts/verify.mjs) · [命令定义](../package.json)

组件测试 mock Tauri 门面，传输测试 mock 底层；进程测试用独立 profile 和自有进程。常规无头 UI 核对长草稿经过连续按键和大段插入后的完整内容。

输入性能排查时，设置 `SWB_TEST_COMPOSER_PERF=1` 并运行 `pnpm test:ui e2e/browser/composer-input-latency.spec.ts --workers=1`。诊断在 4 倍 CPU 降速下分别记录连续按键和大段插入从 `input` 事件到动画帧回调的样本，报告达到 100 毫秒参考值的次数。设置 `SWB_TEST_COMPOSER_NATIVE_CONTROL=1` 可同时采集原生文本框对照。100 毫秒参考值只用于诊断，T06 按固定负载和阶段预算验收。 [长草稿用例](../e2e/browser/composer-input-latency.spec.ts)

### 无头浏览器

新环境先安装 Chromium headless shell，再运行日常 UI 检查。

```sh
pnpm exec playwright install --only-shell chromium
pnpm test:ui
```

此入口先构建 `dist-web/`，再运行 `e2e/browser/`。定向复验可用 `pnpm test:ui e2e/browser/capture-tail.spec.ts --workers=1`。已确认预览产物与候选一致时，可用 `pnpm test:browser` 复用该构建。

[Playwright 配置](../playwright.config.ts)默认用两个 worker。多次运行共用端口 1435 和 `artifacts/browser/`，等上一轮结束后再开下一轮。默认仅失败时自动截图并保留 trace。视觉改动按[界面验收](./gui-design.md#验收与证据)查看用例显式保存的代表性画面或在允许的环境核对实际窗口。

## 桌面边界

Windows x64 不接线或需隔离系统端口时，优先选[托管预检](#原生预检)的 `windows-virtual`。在独立测试机上也可用 `pnpm e2e:build --virtual-only` 构建。安排好前台时段后运行 `pnpm test:e2e --interactive --skip-build --virtual-only`，核对初次启动、持久化和居中三组真实窗口场景。此模式使用随包 Node 和空系统端口目录，不与其他专项混用。常规验收重新构建相应的测试程序。Windows 无驱动时先用[私有管道和虚拟窗口](./acceptance/connections.md#虚拟串口对conn-11)，Linux 和 macOS 使用系统 PTY。负载计时先单独运行，并发压力另记。

真实应用窗口、测试 exe、原生截图和交互式安装器测试仅在独立 CI、虚拟机或用户安排的前台时段运行。隐藏子进程控制台不能阻止 GUI 抢占焦点。`pnpm e2e:build` 只构建测试程序。`pnpm test:installer` 默认跳过需启动原生安装器的用例。Windows 上备齐所需工具后，按同一前台边界运行 `pnpm test:installer --interactive`。[安装器测试](../scripts/installer-layout.test.mjs)

实际窗口的构建、运行和证据保留见[原生桌面验收](./acceptance/clients.md#原生桌面)。

## Rust 与生成

无头包可直接运行 `cargo test --locked -p serial-workbench-core`。根 [Cargo.toml](../Cargo.toml) 的默认成员不含桌面包，`--workspace` 包含桌面包。桌面检查先用 `pnpm build` 准备 `dist/`，生成绑定遇到旧类型阻塞时按[生成顺序](./development.md#契约与功能接线)处理。

```sh
cargo test --locked -p serial-workbench --lib
cargo fmt --all -- --check
```

优先复用默认 target。已有程序占用且必须重建产物时，可为无头检查指定独立目录，例如 `cargo test --locked --target-dir .cache/local-acceptance-target -p serial-workbench-host --lib`。只设置 `--target` 仍会争用根目录锁。[占用排查与清理](./development.md#排障与清理)

共享 target 的 Cargo 与生成顺序执行。跨工作树或恢复旧 mtime 后，核对受影响的本项目 crate 确实重编，并按产物路径与摘要确认实际运行版本。Windows 重建前确认占用产物的自有测试进程已退出。里程碑跑 `cargo test --locked --workspace` 和 `cargo clippy --locked --workspace --all-targets -- -D warnings`，生成入口见[开发指南](./development.md#契约与功能接线)。

### 串口与客户端

`cargo test --locked -p serial-workbench-host --test serial_backend --test pty_roundtrip` 在目标 OS 上运行；PTY 被 cfg 排除不计通过。先在同一 target 构建 Host、CLI、MCP，再跑 `cargo test --locked -p serial-workbench-host --test client_parity`。Host 夹具普通 Operation 等待为 5 秒，十子动作的 15 秒聚合观察不能算作 5 秒门槛通过。

Windows 连接耗时可在空闲实机端口上复测。先生成桌面 `dist/`，将 `SWB_CONNECT_SAMPLE_PORT` 设为端口名，再执行下列命令。测试在独立 Host 配置上打开并关闭端口三次，不发送字节。默认使用 9600 8N1，可用 `SWB_CONNECT_SAMPLE_CONFIGURATION` 提供 Core `SerialConfiguration` JSON。观察 `serial-connect` 回执中的授权、打开、查询和总耗时。

```sh
cargo test --locked -p serial-workbench --lib measure_native_serial_connection -- --ignored --nocapture --test-threads=1
```

需要固定 Node、签名包或实际 SDK 客户端时，见[签名运行时与 SDK](./acceptance/extensions.md#签名运行时与-sdk)。

## 文档验证

- **日常修改**　用 `git diff --check` 检查未暂存差异，暂存后用 `git diff --cached --check`。对改动的文件运行 Prettier，例如 `pnpm exec prettier --check docs/testing.md CONTRIBUTING.md`。新文件也要纳入检查。
- **链接和命令**　核对相对路径、标题锚点、运行目录、参数及环境。移动章节时搜索旧路径、标题和跨节指引。跨子模块链接使用主库 gitlink 对应的独立仓库版本。
- **需求和进度**　对照矩阵、账本、界面入口与路线统计，运行 `pnpm planning:check` 和 `node --test scripts/check-feature-status.test.mjs`。命令按矩阵明细重算优先级和主责汇总，按账本中纳入的条目核对路线的三阶段统计。分级或主责变化时，另核对[插件索引](./requirements.md#按场景查插件)、[任务顺序](./plan.md#当前任务顺序)及暂缓清单。验收变化按实际场景、候选和收据逐项核对。
- **配置与模板**　PR 模板用 `node --test scripts/release-notes.test.mjs`，仓库或应用配置用 `pnpm config:check`，包分发清单用 `node --test scripts/components-build.test.mjs`。涉及工作流条件时，用 `node --test scripts/ci-workflow.test.mjs scripts/ci-quality-gate.test.mjs` 核对调用关系、参数组合和结果判定。
- **全面复核**　用 `git ls-files "*.md"` 取主库清单，另查未跟踪文件。市场已初始化时用 `git -C marketplace ls-files "*.md"` 单独核对。批量格式检查可用 `pnpm exec prettier --check "docs/**/*.md"`，按清单补查其他目录。

## 持续集成

日常按改动范围做本地检查，里程碑候选按[全平台路线](./plan.md#全平台开发与里程碑验收)集中运行一次完整 CI。进入[手动工作流](../.github/workflows/ci.yml)，选择候选分支和下列一种模式。

| 目的                       | 工作流输入                                                                             | 查看结果                                                                            |
| -------------------------- | -------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| 完整四目标验收             | `desktop_e2e=true`，其余三个模式开关都关闭                                             | [完整候选](#完整候选)                                                               |
| 单独检查配对浏览器         | `paired_workbench=true`                                                                | [四目标浏览器与 Windows 桌面授权](./acceptance/lan.md#四目标浏览器工作台验收fut-08) |
| 原生桌面定向复验           | `native_preflight=true`，指定 `native_preflight_target`                                | [原生预检](#原生预检)                                                               |
| Host、运行时或安装定向复验 | `runtime_preflight=true`，指定 `runtime_preflight_suite` 和 `runtime_preflight_target` | [运行时预检](#运行时预检)                                                           |

**三个专项开关互斥。** `paired_workbench`、`runtime_preflight`、`native_preflight` 同时开启两个或以上会导致作业失败。需要多个专项时，对同一候选分别派发。`desktop_e2e` 控制桌面覆盖范围，可与原生预检配合使用。[配对检查](../.github/workflows/paired-workbench.yml) · [运行时检查](../.github/workflows/runtime-preflight.yml)

### 完整候选

Rust 作业按平台设置时限。Linux 为 60 分钟，Windows 为 90 分钟，macOS arm64 为 95 分钟，macOS Intel 为 135 分钟。启用设备 TLS、市场、发送预处理或设备文件专项时，Windows 和两种 Mac 各增加 15 分钟。[Apple Silicon](https://github.com/YanChao001/serial-workbench/actions/runs/52970600391/job/164008724499) 在第 60 分钟仍在编译原生测试，预留后续运行时及配对验收时间。[Intel 缓存命中后](https://github.com/YanChao001/serial-workbench/actions/runs/49729931577/job/153201523370)仍到第 89 分钟才开始原生 runtime 检查，120 分钟时取消。[通过样本](https://github.com/YanChao001/serial-workbench/actions/runs/49662939135/job/152970220219)的这一步和余下检查合计约 35 分钟。保留串行检查以复用同一份构建。若再次超时，优先评估拆分作业及重复编译成本。

完整浏览器回归按测试文件分为 4 片，每片使用两个 worker，各自保留 `browser-smoke-序号` 截图和失败 trace。失败时可用 `pnpm test:browser --shard=2/4` 复现第 2 片。四片全部通过才计为浏览器通过。`linux-terminal` 专项只执行一次。

核对同一 SHA 的前端、浏览器、Rust、Linux Node 后台、生成物和原生桌面作业。Rust 与原生桌面覆盖 Windows x64、Linux x64、macOS arm64/x64。`desktop_e2e=false` 时[质量门禁](../scripts/ci-quality-gate.mjs)可接受桌面作业跳过，这样的运行不能登记为完整四目标验收。首发核心链路还核对 `mapped-capture-<target>` 和 `session-crash-workbench-<target>`。 [原始录制](./acceptance/logging.md#原始字节日志log-01) · [崩溃恢复](./acceptance/logging.md#会话崩溃恢复sess-06)

| 完整候选的附加选项         | 对应收据或验收                                                                                                                                                                                                                                                                                 |
| -------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `marketplace_e2e=true`     | `marketplace-host-*`、`calibration-host-*` 和 `desktop-e2e-*`。 [市场](./acceptance/extensions.md#宿主市场目录与归档fut-07) · [字段标定](./acceptance/protocols.md#字段标定proto-16)                                                                                                           |
| `send_preprocess_e2e=true` | `send-preprocess-host-*`、`desktop-e2e-*` 中的 `send-preprocess-desktop-*`。 [发送前预处理](./acceptance/protocols.md#发送前预处理io-15)                                                                                                                                                       |
| `file_transfer_e2e=true`   | `file-transfer-host-*` 及原生桌面收据。 [示例导出](./acceptance/desktop.md#示例工程ux-09) · [X/Y/ZMODEM](./acceptance/transfer.md#xmodem-收发xfer-01) · [ASCII 和 Kermit](./acceptance/transfer.md#kermit-短包单文件收发xfer-02) · [传后校验](./acceptance/transfer.md#kermit-单次重传xfer-05) |
| `desktop_chart=true`       | 四目标系统保存收据，以及 MATLAB Vehicle Network Toolbox 对本轮 Ubuntu 桌面和 MCP 导出的读回结果。 [图表导出](./acceptance/analysis.md#mdf4-专业导出viz-13)                                                                                                                                     |
| `device_files_e2e=true`    | `device-files-host-*` 及原生桌面收据。 [设备文件](./acceptance/transfer.md#micropython-设备文件真实配对xfer-06)                                                                                                                                                                                |
| `sqlite_log_e2e=true`      | 四目标 `sqlite-log-host-*` 收据。 [结构化日志](./acceptance/logging.md#结构化日志log-03)                                                                                                                                                                                                       |
| `device_tls_e2e=true`      | 系统身份 Host 收据和四目标原生 WSS 收据。 [系统身份](./acceptance/network.md#系统身份回环net-08sec-05)                                                                                                                                                                                         |
| `wayland_e2e=true`         | 附加 KDE Wayland GlobalShortcuts v1/v2 验收。 [桌面全局发送](./acceptance/io.md#桌面全局发送热键)                                                                                                                                                                                              |

市场 Host 可在已初始化子模块、固定 Node 和 OpenSSL 3 的环境运行 `node scripts/ci-marketplace.mjs`。文件协议 Host 可在固定运行时就绪后先运行 `pnpm exec tsc -p packages/plugin-sdk/tsconfig.fixture.json`，再设置 `SWB_FILE_TRANSFER_TARGET`、`SWB_NODE_RUNTIME_TEST_ROOT` 运行 `node scripts/ci-file-transfer.mjs`。
完整检查中，Linux x64 签名插件后台单独执行 `verified_backend_`，与 Ubuntu Rust 的 workspace、隔离网络软件场景、600 秒负载和安装布局检查共同纳入门禁。Ubuntu 使用锁定归档缓存时重新核验其签名、长度和摘要。同源 Cargo 产物按 `compiler-artifact` 核对路径与特性后复用。 [工作流](../.github/workflows/ci.yml)

### 原生预检

`windows-virtual`、`linux-virtual` 和 `macos-virtual` 各自复用本次构建，以独立配置运行[双窗口插件联验](./acceptance/desktop.md#已打开视图的语言切换ux-13)。在桌面产物中查 `plugin-windows/plugin-windows.json`，按候选提交核对窗口身份、系统名称、焦点和采样回执。失败时对照该目录的 `native.log` 与作业日志。

Linux 托管桌面首次运行保留运行器的 Ubuntu 镜像顺序，重跑时优先使用 Ubuntu 主站。依赖下载限时 480 秒，退出码 124 时先核对 `APT source` 和下载日志。下载失败不进入安装，单次重跑可对照另一条下载路径。

常规桌面场景启用 `desktop_e2e=true`。`native_preflight_target` 可选单个目标，`macos` 覆盖两种架构，`windows-and-macos` 还包括 Windows。其他选择见下表。

| 预检目标                                                                    | 复验范围与附加条件                                                                                                                                                 |
| --------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `unix-pty`                                                                  | Linux x64 和两种 Mac 的[原生虚拟串口对](./acceptance/connections.md#虚拟串口对conn-11)。仅连接新建的 PTY，核对双向字节、占用与释放。                               |
| `linux-virtual`                                                             | [读屏、托盘、通知和跨屏](./acceptance/desktop.md)及[拼音](./acceptance/io.md#一键与热键发送io-08)按 X11、Wayland 分组。查 `linux-virtual-desktop`。                |
| `macos-virtual` 或 `macos-virtual-arm26`                                    | 两种 Mac 验[菜单栏、Dock](./acceptance/desktop.md#通知与托盘ux-07)、双语焦点与草稿。默认用 macOS 15，后者仅将 ARM 换成 26。查 `<目标>-desktop-<镜像>`。            |
| `windows-virtual`                                                           | Windows x64 验空端口、Virtual Echo、双语焦点、跨窗、托盘、报警回看、200% 缩放、重启与居中。见 `windows-virtual-desktop`。不含签名、驱动和文件拖放。                |
| `linux-browser`                                                             | 单独跑 Ubuntu 22.04 浏览器全部四片，保留与里程碑相同的依赖、用例和产物。结果仅计入浏览器回归。                                                                     |
| `linux-terminal`                                                            | Ubuntu 22.04 上用无头 Chromium 验证 [Vim、htop、menuconfig、独立回放和跨屏行数](./acceptance/display.md#全屏与尺寸回放term-02)，不启动桌面矩阵。                   |
| `linux-desktop`                                                             | Ubuntu 22.04 X11 与 Ubuntu 26.04 KDE Wayland v1/v2。                                                                                                               |
| `file-drop`                                                                 | 四目标真实系统文件拖放和命令槽，X11 使用 2 倍缩放。 [文件拖放](./acceptance/transfer.md#文件拖放发送io-18)                                                         |
| `device-tls`                                                                | 四目标原生 WSS。单独复验 Windows 对话框或同配置恢复时，选 `x86_64-pc-windows-msvc` 并加选 `device_tls_e2e=true`。                                                  |
| `recorded-peer`                                                             | 四目标录制选择、被动回放与互动匹配。 [录制模拟](./acceptance/replay.md#录制交互模拟log-09)                                                                         |
| `windows-offline-fixture`、`linux-offline-fixture`、`macos-offline-fixture` | 在对应平台验证工作台的[离线录制夹具](./acceptance/replay.md#离线录制夹具auto-19)。macOS 包含两种架构。                                                             |
| `replay-transmit`、`replay-readonly`                                        | 四目标发送式或只读回放。`linux-replay-readonly` 只复验 Linux。 [发送式](./acceptance/replay.md#发送式回放保护log-14) · [只读](./acceptance/replay.md#只读回放控制) |
| `windows-firmware`                                                          | Windows 双签名包烧录生命周期、USB DFU 和 OpenOCD 原生工作台。 [烧录专项](./acceptance/firmware.md#工作台烧录配方发现与确认auto-18xfer-07)                          |
| `linux-firmware`                                                            | Ubuntu x64 的原生工作台、真实 GTK 文件选择和双签名包烧录。 [Linux 烧录专项](./acceptance/firmware.md#linux-原生工作台烧录auto-18xfer-07)                           |
| `macos-firmware`                                                            | macOS 两架构的原生文件选择、AVRDUDE、BOSSA、esptool 烧录及串口交还。 [Mac 烧录专项](./acceptance/firmware.md#macos-原生工作台烧录auto-18xfer-07)                   |
| `linux-openocd`                                                             | Ubuntu x64 原生工作台使用 GTK 选择签名包和固件，烧录后从独立 ST-Link 对端核对 Flash。                                                                              |
| `linux-usb-dfu`                                                             | Ubuntu x64 原生工作台使用 GTK 选择签名包和固件，通过独立 USB DFU 对端核对跨两个扇区的写入和读回。                                                                  |
| `macos-input`                                                               | 两种 macOS 架构的系统投递探针，覆盖 Carbon 按下与释放。                                                                                                            |
| `wayland-global-send`                                                       | 同一工作台构建下的 KDE Wayland v1/v2 全局热键专项。                                                                                                                |

- 图表与签名主题原生复验选失败目标和 `native_preflight_chart=true`。`linux-desktop` 和 `file-drop` 不启用仅测图表的模式。设备文件另选 `device_files_e2e=true`。`file-drop` 加 `file_transfer_e2e=true` 可在四目标桌面复验系统保存、文件传输和示例导出。单平台复验选目标三元组（如 `x86_64-apple-darwin`），同时开启 `desktop_e2e`、`native_preflight` 和 `file_transfer_e2e`，关闭 `native_preflight_chart`。完整 Host 文件协议收据仍由里程碑生成。
- 原生桌面同时复验 SESS-06 时，开启 `desktop_e2e`，关闭 `native_preflight_chart`，选择 `x86_64-unknown-linux-gnu`、`aarch64-apple-darwin`、`x86_64-apple-darwin`、`macos` 或 `windows-and-macos`。联合预检在 Windows 与两种 Mac 架构都执行崩溃恢复。若 macOS 因容量取消，仅补派缺失架构，核对 `native-session-crash.json` 的提交、原字节和零新增操作。定向结果单独登记，完整候选仍按同一 SHA 验收。
- 仅复验 Windows 签名参考包时，选 `x86_64-pc-windows-msvc` 和 `desktop_e2e=false`。[参考包场景](./acceptance/extensions.md#签名运行时与-sdk)

Wayland v1 可在隔离环境用 `bash e2e/run-wayland.sh --portal-v1 /absolute/path/to/xdg-desktop-portal` 复验，收据在 `artifacts/e2e/wayland-v1`。CI 核验 1.20.4 官方源码包摘要，并先运行 `python3 -B e2e/wayland-desktop.test.py` 检查观察探针。门户交接、缺接口和重载按[热键专项](./acceptance/io.md#桌面全局发送热键)取证。

### 运行时预检

从[手动 CI](../.github/workflows/ci.yml)启用 `runtime_preflight`，用 `runtime_preflight_suite` 选择场景，`runtime_preflight_target` 选择目标。CI 调用[运行时工作流](../.github/workflows/runtime-preflight.yml)校验组合。套件 `all` 只跑常规预检，目标 `all` 表示四个平台目标。下表标注“四目标”的专项可选 `all` 或单个目标，其他专项每次指定一个适用目标。

完整 CI 和常规运行时预检均按 `native_node_` 筛选 Host 库中需固定 Node 的忽略用例。两处也单独运行 MCP 的 `native_node_mcp_protocol_draft_roundtrip`，覆盖冷启动期间的目录变化和[协议草案回读](./acceptance/host.md#外部协议草案fut-01)。新增或改名时运行 `cargo test --locked -p serial-workbench-host --lib native_node_ -- --ignored --list` 核对是否入选。依赖系统凭据或特定平台的用例保留独立入口。

| 平台        | 目标值                                                                                                  |
| ----------- | ------------------------------------------------------------------------------------------------------- |
| Windows x64 | `x86_64-pc-windows-msvc`                                                                                |
| Linux x64   | `x86_64-unknown-linux-gnu`                                                                              |
| macOS       | Apple Silicon 用 `aarch64-apple-darwin`，Intel 用 `x86_64-apple-darwin`。双架构复验用同一候选分别派发。 |

#### 主机、网络与性能

| 套件                   | 目标      | 复核重点                                                                                                                                                                                                                                                                                                                                               |
| ---------------------- | --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `host-ipc`             | 单个目标  | Host IPC、PTY 和串口回收。`tool-handoff-*.log` 查配方发现和交接拒绝后的收发，Linux `rs485-*.log` 查[方向互锁](./acceptance/connections.md#rs-485-方向控制line-09)。[虚拟串口对](./acceptance/connections.md#虚拟串口对conn-11) · [烧录交接验收](./acceptance/firmware.md#工作台烧录配方发现与确认auto-18xfer-07)                                       |
| `credential-sequence`  | 单个目标  | Linux 私有 D-Bus、macOS 临时 Keychain。核对 `credential-sequence-preflight-<target>-attempt-<n>`。[系统密钥槽](./acceptance/automation.md#系统密钥槽的录制和重绑)                                                                                                                                                                                      |
| `linux-capture-enospc` | Linux x64 | 在私有 4 MiB 内存文件系统上复验实际写满、同步前缀、异盘恢复和卸载。核对 `capture-enospc/result.log`。[满盘验收](./acceptance/logging.md#隔离文件系统写满perf-05)                                                                                                                                                                                       |
| `sqlite-startup`       | 四目标    | 检查进程中断后的热回滚、已提交数据和未来格式原件。收据为 `hot-rollback.log` 和 `operation-recovery.log`。[Host 数据库提交中断验收](./acceptance/host.md#host-数据库提交中断恢复sess-06)                                                                                                                                                                |
| `remote-serial`        | 四目标    | TCP 两角色、RFC 2217 协商与控制线、WebSocket 消息和权限、MQTT 明文及 TLS 环回、[HTTP 推送](./acceptance/lan.md#单批-http-推送net-05)认证预检、撤权与幂等重试、[SCPI 身份识别](./acceptance/connections.md#设备信息来源diag-03)只读联测。[签名插件传输](./acceptance/network.md#签名插件传输)                                                           |
| `lan-write`            | 四目标    | 双 Host TLS 游标、共享变更、同指纹重配、租约、竞争写入、接管与置线断连。桥接日志 `lan-write-serial-bridge*.log`。[多客户端写入仲裁](./acceptance/lan.md#多客户端写入仲裁net-11) · [串口网络桥](./acceptance/network.md#串口网络桥net-07)                                                                                                               |
| `lan-addresses`        | 四目标    | 双栈回环与本机链路本地地址的角色互换和断线恢复。[IPv6 专项](./acceptance/lan.md#ipv6-链路本地地址net-09)                                                                                                                                                                                                                                               |
| `udp-interfaces`       | 四目标    | 签名 UDP 单播、IPv4 广播和双栈组播。[UDP 专项](./acceptance/network.md#udpnet-02)                                                                                                                                                                                                                                                                      |
| `replay-million`       | 四目标    | 对同一封存归档依次验证常速和四倍降速下的滚动、搜索与并行录制。[百万条验收](./acceptance/archive.md#百万条归档与并行录制复验)                                                                                                                                                                                                                           |
| `paired-theme`         | 四目标    | [签名主题](./acceptance/desktop.md#签名主题)验证后台进程退出与恢复，配对 Chromium 核对停用、卸载、重装和撤权。                                                                                                                                                                                                                                         |
| `plugin-sdk`           | 四目标    | [离线开发目录](./acceptance/extensions.md#四类扩展验收auto-13)在仓库外构建连接、分帧、终端、图表与主题。核对 `plugin-sdk/source.txt` 与 `build.log`。                                                                                                                                                                                                  |
| `worker-isolation`     | 四目标    | [任务线程与堆采样](./acceptance/desktop.md#任务线程与堆采样sec-09)验证分帧、字段定义和控制帧边界，以及七种原生任务隔离场景与虚拟串口录制连续性。另验受信脚本及[双语言传感器包](./acceptance/automation.md#按需脚本适配m5)，日志随目标归档。                                                                                                            |
| `rule-sqlite`          | 四目标    | [规则触发](./acceptance/automation.md#规则触发auto-07)使用固定 Node 与 Virtual Echo 验证 SQLite 子动作、撤权后仍只有一行，以及零重试无头交互。[规则通知点击](./acceptance/desktop.md#通知与托盘ux-07)核对原生元数据及来源任务，查 `rule-alert.log`、`observations.log` 和 `browser.log`。Linux 私有 D-Bus 回执见同目录的 `linux-notification.log`。    |
| `firmware-symbols`     | 四目标    | [离线固件解码](./acceptance/firmware.md#esp-回溯转换diag-07)按目标核对 SDK、隔离 Host 生成的 ESP 回执、桌面 Worker 同版与错版配对及无头浏览器。浏览器零重试。                                                                                                                                                                                          |
| `connection-presets`   | 四目标    | [收藏与最近连接](./acceptance/connections.md#收藏与最近连接conn-04)及[配对写权](./acceptance/lan.md#多客户端写入仲裁net-11)。Intel Mac 限 50 分钟，组件串行每项 15 秒。浏览器零重试。`access/` 查两端回执，`browser.log` 查 95 例连接与配对，`keyboard.log` 查 98 例交互，`keyboard/` 查截图及 21 份无障碍报告。失败轨迹在 `browser/` 和 `keyboard/`。 |
| `slow-receive`         | 四目标    | [慢视图接收](./acceptance/charts.md#连续接收正文布局viz-02disp-15)含完整录制和中途停录。单目标采样主线程，`printable/` 为等长对照，`reverse/` 交换顺序。四目标录制只测原始帧，不采样主线程。核对两组收据及 `long-lines.log` 中的稀疏换行、无换行用例。                                                                                                 |
| `soak-smoke`           | 四目标    | [长稳预演](./acceptance/host.md#长稳证据perf-08)用虚拟回环核对会话重开、双向字节、双进程资源和退出回收。查 `soak-smoke/` 下的 `source.txt`、`host.log`、`run/` 原始样本与 `report.json`。                                                                                                                                                              |
| `capture-rate`         | 四目标    | [三档接收与独立录制](./acceptance/host.md#受控高吞吐短测perf-01)每轮 3、6、12 Mbps 各 10 秒，同一构建串行跑三轮。查 `capture-rate/` 下的候选与三轮日志。                                                                                                                                                                                               |
| `raw-retention`        | 四目标    | 仅用 Rust 受控对端。核对 `raw-retention/source.txt`、`disconnect.log` 的断连回执和停录顺序、`writer-stall.log` 的短时追平与满载停录、`stream-budget.log` 的拉取与订阅过期边界及 `retention.log` 的 72 MB [双读者恢复](./acceptance/host.md#有界原始数据留存perf-03)。四轮追平后须有一次独立封存校验。排查积压时对照供数、队列与写入水位。              |
| `host-signed-t06`      | 四目标    | 逐目标核对 `host-signed-t06-<target>-attempt-<n>` 中的候选、报告和遥测。Linux 另查断网观测。[T06 专项](./acceptance/host.md#四目标签名解析器组合负载)                                                                                                                                                                                                  |

常规产物在 `runtime-preflight-<target>`。网络桥界面可单独运行 `pnpm test:ui e2e/browser/serial-bridge.spec.ts --workers=1`。

#### 驱动与设备工具

| 套件                      | 平台    | 复核重点                                                                                                                                                                                                                                                                                                                                                                                 |
| ------------------------- | ------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `windows-usb-serial`      | Windows | 仅限一次性 GitHub 托管 Windows x64 环境。作业安装 USB/IP 控制器驱动，由系统 `usbser.sys` 接管两个虚拟 CDC ACM 端口。查 `windows-usb-serial.log` 中的端口归属、双向字节数与卸载记录。[虚拟串口对](./acceptance/connections.md#虚拟串口对conn-11)                                                                                                                                          |
| `windows-com0com`         | Windows | 隔离 VM 的安装、配对、PnP 状态和卸载。用 `com0com-native.log` 区分驱动部署与实际收发。[虚拟串口对](./acceptance/connections.md#虚拟串口对conn-11)                                                                                                                                                                                                                                        |
| `linux-tty0tty`           | Linux   | 隔离 VM 先验 PTY 和 tty0tty，卸载后再用 [QEMU 双串口](./acceptance/connections.md#虚拟串口对conn-11)核对接收积压时的 XOFF/XON。检查 `tty0tty-native.log` 中的失联隔离、旧操作未重发和其他端点收发。[Linux 烧录失联后的串口隔离](./acceptance/firmware.md#linux-烧录失联后的串口隔离auto-18xfer-07) · [esptool 专项验收](./acceptance/firmware.md#linux-esptool-签名参考包auto-18xfer-07) |
| `linux-ser2net`           | Linux   | 从 Ubuntu 签名源解包，在回环地址验证 RFC 2217，核对 `ser2net.log`。[RFC 2217](./acceptance/network.md#rfc-2217net-06)                                                                                                                                                                                                                                                                    |
| `linux-usb-dfu`           | Linux   | 核对 USB 对端、擦除范围、独立读回和终态。[Linux USB DFU](./acceptance/firmware.md#linux-usb-dfu-烧录与独立读回auto-18xfer-07)                                                                                                                                                                                                                                                            |
| `linux-openocd`           | Linux   | 核对同源双目录构建、签名包和 ST-Link 对端的写入、读回与取消。[Linux OpenOCD](./acceptance/firmware.md#linux-openocd-探测与写入读回auto-18xfer-07)                                                                                                                                                                                                                                        |
| `macos-tool-owner`        | macOS   | 普通用户下的子进程限制、取消、超时和 Host 退出后的回收。[macOS 受控烧录进程前置验收](./acceptance/firmware.md#macos-受控烧录进程前置验收auto-18xfer-07)                                                                                                                                                                                                                                  |
| `macos-signed-serial`     | macOS   | 在原生 PTY 上验证签名配方交接。[macOS 签名串口配方](./acceptance/firmware.md#macos-签名串口配方auto-18xfer-07)                                                                                                                                                                                                                                                                           |
| `macos-avrdude`           | macOS   | 比较两次构建，安装签名参考包，核对三个 Host 用例。[macOS AVRDUDE](./acceptance/firmware.md#macos-avrdude-签名参考包auto-18xfer-07)                                                                                                                                                                                                                                                       |
| `macos-bossac`            | macOS   | 整片擦除确认、末页填充、读回损坏、取消及串口交还。[macOS BOSSA](./acceptance/firmware.md#macos-bossa-签名参考包auto-18xfer-07)                                                                                                                                                                                                                                                           |
| `macos-esptool-extension` | macOS   | 独立扩展、隔离对端、默认 stub 写入与整片读回。[原生 Host 证据](./acceptance/firmware.md#macos-esptool-默认-stub-写入与整片读回)                                                                                                                                                                                                                                                          |

macOS 进程和串口配方的 `source.txt` 与 `result.log` 位于产物的 `artifacts/runtime-preflight/<套件名>/`。原生工作台另选[原生预检](#原生预检)。[macos-firmware 七个场景](./acceptance/firmware.md#macos-esptool-工作台场景)分别核对系统选文件、确认、独立读回和串口交还。

#### 签名、安装与升级

| 平台    | 套件                                                                                                                                                                 |
| ------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Windows | `windows-nsis-stage` 检查暂存布局和配对，`windows-nsis-switch` 验证整套切换与恢复，`windows-nsis-desktop-update` 验证桌面更新，`windows-nsis-wire-v1` 验证协议升级。 |
| macOS   | `macos-signature` 检查签名，`macos-offline-installer` 检查离线安装与回环配对。                                                                                       |
| Linux   | `linux-pairing-offline-installer` 验证 Debian 断网安装、许可和[安装版配对](./acceptance/release.md#安装版配对)。`linux-offline-installer` 另验签名参考插件。         |

按[Windows 套件切换](./acceptance/release.md#windows-套件切换)、[Windows 断网实装](./acceptance/release.md#windows-断网实装)或[Linux 与 macOS 离线安装](./acceptance/release.md#linux-与-macos-离线安装)记录结果。核对[安装后参考测试](./acceptance/release.md#安装后参考测试)，区分测试签名和正式签名。

### 失败定位与复验顺序

1. 先查失败作业的第一个失败步骤和原始产物，记下候选、平台、缓存命中、耗时、实际执行到的断言及退出原因。依赖下载、runner、测试驱动和产品各有对应的复现入口。启动或安装前失败时，对应业务场景记为未测。时间上限触发时，先找出耗时阶段和它正在等待的对象。
2. 用同一输入和验收断言在失败平台定向复验。产品缺陷优先得到修复前后的对照。断言选用领域对象及其稳定身份。一个对象有多份投影时，选与验证行为对应的投影。用只读探针等待新代次、所有权或应用状态，在确认前置状态后单独执行有副作用的动作。真实窗口同时核对对话框关闭、焦点归属和 Host 实际接受的结果。并发或超时带来的晚结果先查当前状态。已有副作用的命令仍按一次投递观察，重试和首次结果都留证据。
3. 已知失败路径定向复验通过后，运行该候选适用的检查。里程碑候选汇合本机综合检查、完整无头 UI 和四目标 CI。仅依赖或 runner 被阻断时，在确认恢复后复跑受影响作业。记录缩短前后的构建、缓存及用例耗时，保留完整出口应有的目标、负载、断言及原始失败。

期限内的事件可能在下一次轮询才被读到。边界用例固定事件源时间，单独控制观察进度，核对最后一次读取和完整来源。真实运行再验证跨进程接线及结果一致性。

Windows x64 Rust 作业用同源 `dist-web`、无头 Chromium 和隔离 Host 跑文件交接、实验包交换、字符重映射、[历史重发](./acceptance/io.md#发送历史io-06)和按住连发。MicroPython 设备文件按专项步骤单独复验。 [真实配对工作台专项](./acceptance/lan.md#真实配对工作台专项)

Git Bash 以 `cygpath` 转换运行器临时路径供 Cargo 与 Node 共用。日志、截图和原始回执留在该目录，CI 分别报告进程失败和收据缺失。按住连发的 Host、浏览器两份回执均存在且用例通过后，作业摘要记录候选提交、两笔 Raw 写入、精确回显和松手停写。

## 依赖审计

npm 镜像返回 `ERR_PNPM_AUDIT_ENDPOINT_NOT_EXISTS` 时，可用 `pnpm audit --registry=https://registry.npmjs.org` 查询官方公告。该参数只用于本次命令。

`pnpm audit` 与 `cargo audit --file Cargo.lock` 使用当前锁文件；手动 audit workflow 保留。请求失败记为未完成，实际风险、升级和暂缓原因写入 PR，不将工具不可用记作通过。

## 专项验收

[按主题查找全部专项](./acceptance.md#按主题查找)，或从下列常用用例开始。

- <a name="终端参考包验收"></a>[签名终端](./acceptance/extensions.md#终端参考包验收) · <a name="图表参考包后台采样"></a>[图表](./acceptance/extensions.md#图表参考包后台采样) · <a name="自动化参考包后台应答"></a>[自动化](./acceptance/extensions.md#自动化参考包后台应答)
- [离线 UART 波形包](./acceptance/analysis.md#离线-uart-波形包diag-08)
- [协议学习模式](./acceptance/protocols.md#协议学习模式proto-12fut-05)
- <a name="host-软件验收"></a>[Host 软件场景](./acceptance/host.md#host-软件验收) · <a name="独立录制格式"></a>[独立录制格式](./acceptance/logging.md#独立录制格式)
- [WSS 服务器证书指纹](./acceptance/network.md#wss-服务器证书指纹net-08) · [专用 CA 导入](./acceptance/network.md#专用-ca-证书导入net-08) · [Windows 系统客户端身份](./acceptance/network.md#windows-系统客户端身份net-08sec-05) · [四目标系统身份回环](./acceptance/network.md#系统身份回环net-08sec-05)
- <a name="m3-契约冻结"></a>[M3 契约冻结](./acceptance/host.md#m3-契约冻结) · <a name="安装与发行验收"></a>[安装与发行验收](./acceptance/release.md#安装与发行验收)
