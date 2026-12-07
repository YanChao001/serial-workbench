# 测试指南

<a name="测试与验收"></a>

从仓库根运行，选择与改动相关的检查。记录源码、平台、命令、结果和相关未测项。跨进程或实机的跑法见[专项验收](./acceptance.md)，通过的结果见[验证基线](./plan.md#验证基线)。

## 日常验证范围

| 变化                        | 选择                                                                                                           |
| --------------------------- | -------------------------------------------------------------------------------------------------------------- |
| 文档、链接或路径            | 检查 Markdown 格式、相对文件和标题链接。命令与事实对照脚本、配置或代码。涉及账本时核对阶段汇总并运行账本校验。 |
| TypeScript 业务、状态与组件 | 受影响 Vitest、typecheck、lint；界面接线再选 browser 场景                                                      |
| 工程脚本                    | `node --test <相关.test.mjs>`，核对实际命中及平台条件                                                          |
| Host/Rust                   | 受影响包/target 的测试、fmt/Clippy；独立程序交叉测试先构建同源入口                                             |
| DTO、命令注册或契约         | 对应生成/check、Rust 与 TS fixture，再验证语义边界                                                             |
| 存储、权限、取消、恢复      | 成功及实际失败路径、冲突、未来格式、原件、撤权、晚结果和资源责任                                               |
| 里程碑                      | 整体复审、`pnpm verify`、无头 UI、手动触发一次完整四目标 CI 和所属正式场景                                     |

文档修改可用 `pnpm exec prettier --check <文件>` 检查格式。涉及阶段和需求时，再运行 `pnpm planning:check` 与 `node --test scripts/check-feature-status.test.mjs`。已有验收结果需追溯到对应候选、命令及证据。仓库或应用配置的说明用 `pnpm config:check` 核对。

从实际用户行为、契约或故障后果选测试。优先复用能发现同类回归的现有用例，在真实系统、平台差异或跨进程行为会改变结论时做集成验证。夹具只准备用到的输入。定向检查足以支持当前判断时停止复跑，阶段出口执行相应正式验收。删除功能时同步清理专属用例。

异步用例分别核对接纳、执行者实际收到信号和最终结算。用真实状态或回执放行下一步，超时用于诊断缺少的阶段。跨进程就绪文件须在内容写完后原子发布。授权变更尤其要等执行者实际收到取消，再验旧任务结果和资源回收。

Rust 候选提交前，对受影响的包运行 `cargo clippy --locked -p <包> --all-targets -- -D warnings`。共享契约、清单校验、父模块导入或夹具发生变化时，纳入直接调用方、示例和集成测试。里程碑候选再运行工作区范围的检查。

共享文档默认值变更须同时核对 Core、生成 fixture 与 Host 文档集成测试；系统默认值和用户显式命名分别验证，不能只跑默认值所在包。

## 设计与复核测试门槛

- **先判断是否需要硬门槛。** 有明确用户预算、代表性负载和可重复结果的测量适合阻断交付。故障定位、趋势观察和探索性负载按需采样。从用户后果定指标、计时边界和典型设备、负载。人工降速、加压或通用经验值作为正式门槛前，用项目自己的基线校准。
- **核对指标的实际含义。** 把分位数、成功率或超时写成具体测试边界，明确样本单位、样本量、排序位次、允许失败次数与等于阈值时的结果。用可手算的样本检查边界。如果单个偶发样本足以改变结论，先审查样本量与统计口径。不同输入类型各自统计，避免一类工作掩盖另一类的问题。
- **用可重复的对照确定余量。** 在固定环境、运行时和负载下取得多轮基线，错开无关重负载并记录机器资源。用最小对照分离应用工作和平台等待。保留尾部样本，按观测波动和用户容忍度定预算。
- **失败后先决定下一次运行要回答什么。** 产品故障先修并定向验证，基础设施故障恢复后重跑受影响作业，两者难以区分时先用现有日志和小范围对照定位。定向验证提供新证据后，再按里程碑候选的复验需要进入完整矩阵。主动复核反复在临界值跳动的硬门槛：使用同一批样本比较现行规则和候选规则，判断两者能检出的用户回归，按用户确认更新验收标准。保留原样本与原判定。

## 前端与脚本

```sh
pnpm exec vitest run <受影响文件>
pnpm typecheck
pnpm lint
node --test <相关脚本.test.mjs>
pnpm verify --jobs 1
```

verify 的步骤见 [verify.mjs](../scripts/verify.mjs)，日志写入 `.cache/verify/`。共用预览端口或报告目录的浏览器测试串行运行。

组件测试 mock Tauri 门面，传输测试 mock 底层；进程测试用独立 profile 和自有进程。常规无头 UI 核对长草稿经过连续按键和大段插入后的完整内容。

输入性能排查时，设置 `SWB_TEST_COMPOSER_PERF=1` 并运行 `pnpm test:ui e2e/browser/composer-input-latency.spec.ts --workers=1`。诊断在 4 倍 CPU 降速下分别记录连续按键和大段插入从 `input` 事件到动画帧回调的样本，报告达到 100 毫秒参考值的次数。设置 `SWB_TEST_COMPOSER_NATIVE_CONTROL=1` 可同时采集原生文本框对照。100 毫秒参考值只用于诊断，T06 按固定负载和阶段预算验收。 [长草稿用例](../e2e/browser/composer-input-latency.spec.ts)

### 无头浏览器

新环境先安装 Chromium headless shell，再运行日常 UI 检查。

```sh
pnpm exec playwright install --only-shell chromium
pnpm test:ui
```

此入口构建生产 `dist-web/` 并运行 `e2e/browser/`，检查子路径资源、工作台/设置、键盘、无障碍、CSP 与运行时错误。视觉改动按 [GUI 验收与证据](./gui-design.md#验收与证据)对照宽窄草稿，核对中英、明暗、透明背景、减少动效、窄窗口和焦点，实际查看代表性生成截图。

## 桌面边界

真实应用窗口、测试 exe、原生截图和安装器测试仅在独立 CI、虚拟机或用户安排的前台时段运行。隐藏子进程控制台不能阻止 GUI 抢占焦点。`pnpm e2e:build` 只构建测试程序。`pnpm test:installer --interactive` 会启动原生测试 exe，适用同一前台边界。

实际窗口的构建、运行和证据保留见[原生桌面验收](./acceptance.md#原生桌面)。

## Rust 与生成

无头包可直接 `cargo test --locked -p serial-workbench-core`；根默认成员不包含桌面。桌面检查先 `pnpm build` 准备 dist，再选择包：

```sh
cargo test --locked -p serial-workbench --lib
cargo fmt --all -- --check
```

日常先复用默认 target，并顺序执行 Cargo 与生成任务。确认有用户正在使用的程序占用默认产物、且当前检查需要重建该产物时，可为无头检查复用 `--target-dir .cache/local-acceptance-target`，例如 `cargo test --locked --target-dir .cache/local-acceptance-target -p serial-workbench --lib`。仅设置 `--target` 仍会争用默认根目录锁。 [占用排查与清理](./development.md#排障与清理)

共享 target 的 Cargo 与生成顺序执行。跨工作树或恢复旧 mtime 后，核对受影响的本项目 crate 确实重编，并按产物路径与摘要确认实际运行版本。Windows 重建前确认占用产物的自有测试进程已退出。里程碑跑 `cargo test --locked --workspace` 和 `cargo clippy --locked --workspace --all-targets -- -D warnings`，生成入口见[开发指南](./development.md#契约与功能接线)。

**串口与客户端：** `cargo test --locked -p serial-workbench-host --test serial_backend --test pty_roundtrip` 在目标 OS 上运行；PTY 被 cfg 排除不计通过。先在同一 target 构建 Host、CLI、MCP，再跑 `cargo test --locked -p serial-workbench-host --test client_parity`。Host 夹具普通 Operation 等待为 5 秒，十子动作的 15 秒聚合观察不能算作 5 秒门槛通过。

Windows 连接耗时可在空闲实机端口上复测。先生成桌面 `dist/`，将 `SWB_CONNECT_SAMPLE_PORT` 设为端口名，再执行下列命令。测试在独立 Host 配置上打开并关闭端口三次，不发送字节。默认使用 9600 8N1，可用 `SWB_CONNECT_SAMPLE_CONFIGURATION` 提供 Core `SerialConfiguration` JSON。观察 `serial-connect` 回执中的授权、打开、查询和总耗时。

```sh
cargo test --locked -p serial-workbench --lib measure_native_serial_connection -- --ignored --nocapture --test-threads=1
```

需要固定 Node、签名包或实际 SDK 客户端时，见[签名运行时与 SDK](./acceptance.md#签名运行时与-sdk)。

## 文档验证

- 用 `git diff --check` 和 `pnpm exec prettier --check <文件>` 核对改动。全面复核时分别使用主库与市场仓库的 Git 跟踪文件清单。
- 核对相对路径、标题和草稿的运行时深链接。跨子模块链接指向当前 gitlink 对应的独立仓库版本。命令的入口、参数、环境和运行目录对照脚本或配置。
- 比对需求矩阵、账本、路线与专项验收，核对候选提交、实际执行的步骤和可查收据。报告区分当前状态、带日期的快照、历史证据及待验设计。变更产品范围或账本时运行 `pnpm planning:check` 及 `node --test scripts/check-feature-status.test.mjs`。
- 修改包分发清单时运行 `node --test scripts/components-build.test.mjs`，核对清单和实际内嵌归档。

## 持续集成

每次开发迭代先按改动做本机定向检查。各平台按需求的适用范围安排验证。逐个提交和普通 PR 使用已有证据与本机结果，集中到阶段或发行里程碑候选时才触发完整 GitHub CI。单目标预检用于确有需要的专项排查。仅改文档按[文档验证](#文档验证)检查。 [全平台路线](./plan.md#全平台开发与里程碑验收) · [桌面边界](#桌面边界) · [专项验收](./acceptance.md)

[手动 CI](../.github/workflows/ci.yml)覆盖 Windows x64、Linux x64、macOS arm64/x64。里程碑候选本机相关检查通过后，在其分支手动触发，使用 `desktop_e2e=true`、`native_preflight=false`、`runtime_preflight=false`，并按专项开启对应输入。对照候选 SHA 核对质量门禁、四个 Rust 和四个 Native 作业，以及适用专项的步骤结果和产物。只有实际执行通过的步骤及对应收据可计入验收。Ubuntu 正式场景须在隔离网络中运行。工作流另含前端、浏览器、IPC 和 Linux 插件检查。失败先读日志并定向复现。同一候选的 runner 或依赖故障恢复后，复跑受影响作业。

首发核心链路从各 Rust 目标的 `mapped-capture-<target>` 核对独立 TCP 对端、Raw 字节、封存回放与发送回执。从 `session-crash-workbench-<target>` 核对该目标的实际 Host 中断收据和无头工作台恢复结果。物理串口和隔离原生桌面按专项记录覆盖。 [LOG-01](./acceptance.md#原始字节日志log-01) · [SESS-06](./acceptance.md#会话崩溃恢复sess-06)

插件市场里程碑设 `marketplace_e2e=true` 和 `desktop_e2e=true`。从四个 `marketplace-host-<target>-attempt-<attempt>` 产物核对提交和市场子模块版本、独立签发目录、回环 HTTPS 的版本升级和取消，以及离线发布整理。从四目标的 `desktop-e2e-<target>` 核对实际桌面的来源认可、安装、升级和回环对端的两笔归档请求。宿主专项也可在已初始化子模块、准备固定 Node 和 OpenSSL 3 的环境运行 `node scripts/ci-marketplace.mjs`。字段标定使用 `calibration-host-<target>-attempt-<attempt>` 保存同一签名归档的市场和实际 Host 收据。公开发布按专项另验。 [FUT-07](./acceptance.md#宿主市场目录与归档fut-07) · [PROTO-16](./acceptance.md#字段标定proto-16)

发送前预处理里程碑设 `send_preprocess_e2e=true` 和 `desktop_e2e=true`。从 `send-preprocess-host-<target>-attempt-<attempt>` 和 `desktop-e2e-<target>` 核对同一候选、签名包摘要、失败时零发送及预览字节与实际收发一致。原生详细收据位于 `send-preprocess-desktop-*`，并保留回环市场的一次归档请求。 [IO-15](./acceptance.md#发送前预处理io-15)

Kermit、ASCII 与传后校验里程碑设 `file_transfer_e2e=true` 和 `desktop_e2e=true`。从四个 `file-transfer-host-<target>-attempt-<attempt>` 和原生桌面产物核对候选、签名归档及独立对端记录。原生场景用系统选择器核对选源、取消和保存，再对照相同、不同和重传后的真实回读。固定运行时就绪后，先运行 `pnpm exec tsc -p packages/plugin-sdk/tsconfig.fixture.json` 编译市场参考包，再用 `SWB_FILE_TRANSFER_TARGET` 和 `SWB_NODE_RUNTIME_TEST_ROOT` 运行 `node scripts/ci-file-transfer.mjs`，无需启动真实桌面。 [XFER-02](./acceptance.md#kermit-短包单文件收发xfer-02) · [XFER-05](./acceptance.md#kermit-单次重传xfer-05)

图表导出里程碑设 `desktop_e2e=true` 和 `desktop_chart=true`。四目标签名图表复用各自独立桌面的系统对话框，核对取消后无文件、焦点返回，以及 SVG、CSV、PNG 和 MDF4 的实际文件字节。MDF4 场景使用封存回放的三个时间点，核对字段值、精确纳秒、事件号、字节范围和录制序号。仅复验失败的原生目标时，设 `native_preflight=true`、对应的 `native_preflight_target` 和 `native_preflight_chart=true`。 [VIZ-13 专项](./acceptance.md#mdf4-专业导出viz-13)

完整图表里程碑用 MATLAB Vehicle Network Toolbox 读取本次 Ubuntu 原生系统保存文件和桌面与 MCP 的同源导出文件。读回检查依赖实际产物，并保留输入摘要、工具箱版本和实测读值。原生预检仅复验所选桌面目标。

MicroPython 设备文件里程碑设 `device_files_e2e=true` 和 `desktop_e2e=true`。四目标保留 `device-files-host-<target>-attempt-<attempt>` 与原生桌面收据。Host 复用已构建的浏览器工作台、Chromium、固定 Node 和隔离 HTTPS 市场。原生场景使用系统选择器和独立 TCP 对端核对文件操作。仅复验失败的原生目标时，使用对应的 `native_preflight_target`，同时开启 `native_preflight` 与 `device_files_e2e`。 Ubuntu 预检同时复验同一配置的崩溃恢复时，另外设 `desktop_e2e=true`，保留 SESS-06 的原生只读录制收据。 [XFER-06 专项](./acceptance.md#micropython-设备文件真实配对xfer-06)

原生预检设置 `native_preflight=true` 和 `desktop_e2e=true`。`native_preflight_target` 可选择单个目标，`macos` 一次复验两种 macOS 架构，`windows-and-macos` 同时复验 Windows。各目标复用原生 E2E 并分别保留日志和收据，完整候选继续按四目标验收。

`native_preflight_target=linux-desktop` 在一次预检中并行执行 Ubuntu 22.04 的 X11 原生场景和 Ubuntu 26.04 的双版本 Wayland 热键专项。两个作业分别保留收据，均通过后预检才通过。

`native_preflight_target=file-drop` 在一次预检中执行 Windows x64、macOS arm64/x64 和 Linux X11 的原生桌面作业。X11 在 2 倍缩放的隔离屏幕上运行，所有目标分别保留真实文件传输与命令槽收据。 [文件拖放专项](./acceptance.md#文件拖放发送io-18)

`native_preflight_target=device-tls` 在隔离的四个原生桌面目标复验系统 WSS 身份、证书导入、轮换和诊断导出。各目标保留证书对端收据、诊断落盘摘要和保存操作记录。预检结果用于定位及复验失败的原生专项，里程碑仍按完整四目标门禁验收。 [系统身份专项](./acceptance.md#系统身份回环net-08sec-05)

签名序列的系统凭据重绑在完整作业中失败时，设置 `runtime_preflight=true` 和 `runtime_preflight_suite=credential-sequence`，再用 `runtime_preflight_target` 选择失败目标。预检准备同一固定 Node，用同一项 Host 测试和收据断言，覆盖重绑、授权撤销、取消和原始记录脱敏。Linux 使用私有 D-Bus 会话，macOS 使用一次性 Keychain。通过后依据该提交及 `credential-sequence-preflight-<target>-attempt-<n>` 复核定向结果，再按里程碑执行完整门禁。 [系统密钥槽验收](./acceptance.md#系统密钥槽的录制和重绑)

Windows 文件对话框或崩溃恢复在完整作业中失败时，使用 `native_preflight_target=x86_64-pc-windows-msvc`，同时开启 `desktop_e2e` 和 `device_tls_e2e`。同一 Windows 作业按完整检查的顺序运行原生桌面、文件对话框、WSS 证书导入与诊断导出，以及同一配置的崩溃恢复。

`native_preflight_target=recorded-peer` 集中复验四个桌面目标的录制目录选择、被动回放、交互匹配和普通会话隔离。各目标分别保留录制摘要和真实桌面收据。 [录制交互模拟专项](./acceptance.md#录制交互模拟log-09)

热键里程碑候选在完整检查中选择 `desktop_e2e=true` 和 `wayland_e2e=true`。同一运行并行执行既定四目标与 KDE Wayland v1/v2，质量门禁要求两部分通过。普通完整检查默认仍按四目标执行。

`native_preflight_target=windows-firmware` 在隔离的 Windows x64 上构建同源调试桌面和 Host，通过原生文件选择器运行双签名串口烧录生命周期和签名 USB DFU 工作台专项。构建收据标识该入口，生产程序的构建不会启用模拟设备。 [烧录工作台验收](./acceptance.md#工作台烧录配方发现与确认auto-18xfer-07) · [USB DFU 工作台验收](./acceptance.md#windows-工作台-usb-dfuauto-18xfer-07)

`native_preflight_target=replay-transmit` 在 Windows x64、Linux X11 x64 和 macOS arm64/x64 的隔离桌面运行发送式回放专项。所有目标使用同一封存样本，分别记录系统目录选择器、重新预览前的零写入、一次确认发送的 Raw 字节和恢复的任务回执。 [发送式回放专项](./acceptance.md#发送式回放保护log-14)

`native_preflight_target=replay-readonly` 在同四个隔离桌面运行只读回放。从真实系统目录选择器打开包含未知 TX 和读取缺口的样本。相关证据包括 Host 播放状态、界面详情、实时会话隔离和原档案摘要。仅复验 Linux 时使用 `linux-replay-readonly`。 [只读回放专项](./acceptance.md#只读回放控制)

`native_preflight_target=macos-input` 只构建 macOS 热键探针并在两种架构运行，不安装项目依赖或构建工作台。探针确认带功能键标志的 F10 在独立应用前台时收到一对 Carbon 按下和释放回调。收据记录会话内标记事件的数量和修饰键。此结果用于定位系统投递问题，工作台发送仍按 [IO-08 专项](./acceptance.md#桌面全局发送热键)验收。

`native_preflight_target=wayland-global-send` 构建一次测试工作台，在 Ubuntu 26.04 的独立 KWin 会话分别验证批准、取消、清除系统分配后确认，以及系统弹窗待定时重载工作台。应用和前台辅助窗口连接 Wayland，外层 Xvfb 给 KWin 提供窗口及输入。批准会话核对同一个绑定在主工作台置前时写入一次，在速查、偏好设置及次窗口置前时没有新增 TX，返回原发送面后能向 Virtual Echo 再次写入。从工作台打开 KDE 快捷键设置，选择工作台的条目，操作捕获取消、系统键位冲突、换键和撤回。从 Virtual Echo 的独立 Raw 读回核对写入结果。另一个独立配置用同一组合键触发 KWin 的关闭窗口，用来检查输入是否被 KWin 当成全局热键。`wayland-global-send` 产物保存候选摘要、门户和后端版本、前台窗口、门户请求和会话关闭、KWin 注册日志与 Raw 收据。其它环境按 [IO-08 专项](./acceptance.md#桌面全局发送热键)取证。

同一预检用相同的工作台构建和 KDE 后端验收 GlobalShortcuts v1。作业从上游取得 `xdg-desktop-portal` 1.20.4 官方源码包并验证 SHA-256，编译后只在私有会话总线启动。隔离环境可用 `bash e2e/run-wayland.sh --portal-v1 /absolute/path/to/xdg-desktop-portal` 复验。脚本确认该进程持有门户服务名和接口版本 1，记录其版本及摘要。工作台显示手动设置指引后，从桌面直接打开系统快捷键页，复用冲突、换键和撤回的 Raw 断言。v1 收据保存到 `artifacts/e2e/wayland-v1`。 [上游 v1 接口](https://github.com/flatpak/xdg-desktop-portal/blob/1.20.4/src/global-shortcuts.c#L521)

两版均在独立会话实测门户服务名交接。另一 Wayland 应用置前时先验证旧门户的一笔发送，再启动第二个门户进程并核对实际服务名和进程身份。工作台回到关闭状态，原键零写入。用户显式重新申请后，再以同一前台窗口和工作台草稿核对一笔 TX 及精确回环。

缺少 GlobalShortcuts 的场景在独立配置中禁用该接口，先从真实门户的 D-Bus 接口清单确认 Settings 可用且 GlobalShortcuts 缺失。工作台应显示不可注册，前台辅助窗口收到按键且 Raw 无写入，随后从编辑器主动发送同一草稿并核对回环。重载场景将旧连接发出的请求关闭和会话关闭与新文档、弹窗消失及零写入一并留证。 [门户配置](https://flatpak.github.io/xdg-desktop-portal/docs/portals.conf.html)

Wayland 作业在构建前用 `python3 -B e2e/wayland-desktop.test.py` 验证观察探针遇到空节点时重扫，避免误报弹窗关闭或按钮缺失。KWin 的实际重载和门户关闭仍由后续桌面场景验证。

工作区测试已经构建 Host、CLI、MCP 和默认示例。按 `compiler-artifact` 核对路径与目标特性后复用，保留测试范围和负载。[Cargo 测试目标选择](https://doc.rust-lang.org/cargo/commands/cargo-test.html#target-selection)

启用 `device_tls_e2e` 时，同一份 Cargo 输出提供系统身份专项使用的 Host 库测试路径。工作区测试失败后仍可使用已构建的程序采集专项收据，工作区测试的失败保留在质量门禁。系统身份收据按目标和 GitHub 执行轮次命名，保留失败前后的证据。Intel 作业在此模式下为冷构建和后续回归预留 105 分钟。

同一选项在四个原生桌面目标运行工作台 WSS 场景。从系统文件对话框选用专用 CA，核对导入前的拒绝、已安装客户端身份、同地址双指纹轮换、移除旧指纹后的拒绝和诊断导出。 [系统身份专项](./acceptance.md#系统身份回环net-08sec-05)

固定运行时的探针和终端、图表、自动化、MDF4 四个签名工具使用同一 Cargo 包和运行时镜像。五个入口在一次调用构建，后续从原路径执行探针与签名。

完整模式将 Linux x64 的 `verified_backend_` 用例放在独立必跑作业。该作业按同一候选验签并准备固定运行时，串行执行原筛选范围，保存候选 SHA、完整测试输出、运行时收据和失败夹具。Ubuntu Rust 作业仍覆盖 workspace、离线六场景和 600 秒负载，并在同次未签名构建上验证运行时安装布局及终端、图表、自动化和 MDF4 四个签名参考包。两个作业均须通过，单项断言和原 60 分钟作业上限继续适用。

Linux 签名后台作业在完成固定运行时校验后保存完整归档，Ubuntu Rust 作业在未签名构建前可从同一锁定清单键恢复这些文件。两边都按签名、长度和摘要重新验证，部分下载与失败文件由原诊断步骤保留。

### 失败定位与复验顺序

1. 先查失败作业的第一个失败步骤和原始产物，记下候选、平台、缓存命中、耗时、实际执行到的断言及退出原因。依赖下载、runner、测试驱动和产品各有对应的复现入口。启动或安装前失败时，对应业务场景记为未测。时间上限触发时，先找出耗时阶段和它正在等待的对象。
2. 用同一输入和验收断言在失败平台定向复验。产品缺陷优先得到修复前后的对照。断言选用领域对象及其稳定身份。一个对象有多份投影时，选与验证行为对应的投影。用只读探针等待新代次、所有权或应用状态，在确认前置状态后单独执行有副作用的动作。真实窗口同时核对对话框关闭、焦点归属和 Host 实际接受的结果。并发或超时带来的晚结果先查当前状态。已有副作用的命令仍按一次投递观察，重试和首次结果都留证据。
3. 已知失败路径定向复验通过后，运行该候选适用的检查。里程碑候选汇合本机综合检查、完整无头 UI 和四目标 CI。仅依赖或 runner 被阻断时，在确认恢复后复跑受影响作业。记录缩短前后的构建、缓存及用例耗时，保留完整出口应有的目标、负载、断言及原始失败。

期限内的事件可能在下一次轮询才被读到。边界用例固定事件源时间，单独控制观察进度，核对最后一次读取和完整来源。真实运行再验证跨进程接线及结果一致性。

Windows x64 Rust 作业用同源 `dist-web`、无头 Chromium 和隔离 Host 跑文件交接、实验包交换、字符重映射和按住连发。MicroPython 设备文件按表中命令单独复验。 [真实配对工作台专项](./acceptance.md#真实配对工作台专项)Git Bash 以 `cygpath` 转换运行器临时路径供 Cargo 与 Node 共用。日志、截图和原始回执留在该目录，CI 分别报告进程失败和收据缺失。按住连发的 Host、浏览器两份回执均存在且用例通过后，作业摘要记录候选提交、两笔 Raw 写入、精确回显和松手停写。

## 依赖审计

`pnpm audit` 与 `cargo audit --file Cargo.lock` 使用当前锁文件；手动 audit workflow 保留。请求失败记为未完成，实际风险、升级和暂缓原因写入 PR，不将工具不可用记作通过。

## 专项验收

跨进程或实机步骤见[专项验收指南](./acceptance.md)。

- <a name="终端参考包验收"></a>[签名终端](./acceptance.md#终端参考包验收) · <a name="图表参考包后台采样"></a>[图表](./acceptance.md#图表参考包后台采样) · <a name="自动化参考包后台应答"></a>[自动化](./acceptance.md#自动化参考包后台应答)
- [离线 UART 波形包](./acceptance.md#离线-uart-波形包diag-08)
- [协议学习模式](./acceptance.md#协议学习模式proto-12fut-05)
- <a name="host-软件验收"></a>[Host 软件场景](./acceptance.md#host-软件验收) · <a name="独立录制格式"></a>[独立录制格式](./acceptance.md#独立录制格式)
- [WSS 服务器证书指纹](./acceptance.md#wss-服务器证书指纹net-08) · [专用 CA 导入](./acceptance.md#专用-ca-证书导入net-08) · [Windows 系统客户端身份](./acceptance.md#windows-系统客户端身份net-08sec-05) · [四目标系统身份回环](./acceptance.md#系统身份回环net-08sec-05)
- <a name="m3-契约冻结"></a>[M3 契约冻结](./acceptance.md#m3-契约冻结) · <a name="安装与发行验收"></a>[安装与发行验收](./acceptance.md#安装与发行验收)
