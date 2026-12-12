# 专项验收

从仓库根运行。按[测试指南](./testing.md)准备环境，按[需求矩阵](./requirements.md#附件验收方案与功能映射)选择适用场景。当前结果见[路线](./plan.md)与[需求账本](./feature-status.json)。

| 要验证的能力                            | 入口                                                                                                      |
| --------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| 真实桌面、浏览器配对、双 Host 和接管    | [原生桌面](#原生桌面) · [配对浏览器与 LAN](#配对浏览器与-lan) · [真实配对工作台专项](#真实配对工作台专项) |
| 本机 HTTP 控制、版本拒绝和重启恢复      | [本机 HTTP 控制](#本机-http-控制)                                                                         |
| 固定 Node、签名包后台、Raw/派生流和 SDK | [签名运行时与 SDK](#签名运行时与-sdk)                                                                     |
| 市场目录、签名安装与升级                | [市场软件验收及正式发行条件](#fut-07-software-acceptance)                                                 |
| 签名终端、图表和自动化                  | [终端](#终端参考包验收) · [图表](#图表参考包后台采样) · [自动化](#自动化参考包后台应答)                   |
| 六个 Host 软件场景、T06 与录制校验      | [Host 软件验收](#host-软件验收) · [独立录制格式](#独立录制格式)                                           |
| TXT、CSV、JSONL 与 SQLite 日志          | [文本日志](#文本日志log-02) · [结构化日志](#结构化日志log-03)                                             |
| 录制默认名称、分卷与异步写盘            | [自动命名与分卷](#自动命名与分卷log-04) · [异步写盘](#异步写盘log-06)                                     |
| v1 冻结、安装升级和实机发行             | [M3 契约冻结](#m3-契约冻结) · [安装与发行验收](#安装与发行验收)                                           |

记录候选提交、平台、运行环境、执行的命令、实际测试数及对应证据。用例未触发、跳过，或要求的收据缺失时，对应场景仍待验。原生交互、真实配对、模拟设备、物理线路和发行实装分别按实际覆盖登记。

## 端口枚举与友好名（CONN-01）

在目标系统运行 `cargo test --locked -p serial-workbench-host --test serial_backend`。用两只同型号适配器核对 Host 只读枚举，并在配对的工作台分别选中两个端口，比较端口名、友好名称、制造商和驱动。Windows 以 `Win32_PnPEntity` 的端口名称、制造商及按设备实例连接的 `Win32_PnPSignedDriver` 提供商与版本作为独立来源。Linux 以 tty 对应的 sysfs 和 USB 祖先取值，macOS 读取 IOKit 注册表。

在窄窗打开「设备身份」，核对可读的 USB 标识、序列号、拓扑与身份依据。按 Esc 返回详情按钮，再切换设备，核对两只设备各自的字段。用缺少制造商、驱动或 USB 字段的夹具复验摘要仍可用。最近连接使用同一身份浮层。枚举和查看期间从 Host 请求记录核对实际打开端口次数为零。 [端口发现](../crates/host/src/device/serial/mod.rs) · [设备库测试](../src/features/workbench/device-library.test.tsx)

2026-12-09 在 Windows x64 比对两只同型号 CH340。Windows 分别识别为 COM4 和 COM5，制造商为 `wch.cn`，驱动为 `wch.cn 4.0.2026.2`。真实 Host 的配对浏览器读取到两条不同设备 ID，名称、制造商和驱动逐字段匹配 CIM。基线已返回友好名称，设备库缺少该行且身份入口为原始 JSON。候选在 420 px 和 1,240 px 窗口显示正确的设备摘要与字段式身份详情，切换和展开期间工具窗保持 448 px 高，Esc 返回触发按钮。两轮打开串口请求均为零。

本机证据位于 `.cache/conn-01-port-metadata-20261208-192654Z/`。Windows 独立字段快照 `windows-ports.json` 的 SHA-256 为 `d5fcb95678d08d4c8aab7e7c75c440cbe14e759623305ca2deb0a4e6f8e898c6`。候选 420 px 和 1,240 px 收据的 SHA-256 分别为 `b4154750c83cb1b02a9bdbeb6e73e83728b98f05e6f04d9ed6519ac21024b5ab` 和 `80ec5c7f27e9000ff954ef68e1eeb8d78fb7bbf31b75be35723686f39285216d`。

Windows 原生枚举测试、39 项 Chromium 用例和 78 项组件用例通过。`browser-complete.log` 的 SHA-256 为 `1068afc6b998d0826d59e676ac1f86d974140a4e6c030911fba566fcc525d58c`，`unit-complete.log` 为 `2b85d53671510bc87e98992763352415bbe4b4006767342c56e499109d558fe2`。实机两只适配器均提供了驱动版本，缺失字段用组件与浏览器夹具复验。Linux、macOS 的实际设备字段及正式发行待验。 [交付与验收记录](https://github.com/YanChao001/serial-workbench/pull/318)

## 串口热插拔（CONN-02）

Windows、Linux 与 macOS 分别在同一 Host 连续拔插适配器。打开设备库，选中仍在线的另一端口。观察拔插前后的目录与工具窗，核对列表原地更新、选择和窗口边界保持稳定。当前使用中的端口拔出时，核对原会话报告断开。再次插入后按重连策略验证身份确认及会话恢复。记录每次从系统发现变更到界面显示的时间、失败重试和是否存在任何额外的端口打开。发起枚举、启用重连和物理拔插分别记录。

软件回归复用 `cargo test --locked -p serial-workbench-host --test device_runtime --test device_runtime_host --test device_identity` 验证自动枚举投影，覆盖目录失败保留上次状态及恢复。`pnpm exec vitest run src/providers/host-controller.test.ts src/providers/host.test.tsx` 固定首次列表与订阅之间、显式枚举与增量之间的竞态。`pnpm test:ui e2e/browser/workbench-tool-layout.spec.ts` 在已打开的设备库模拟目录失效、拔出、恢复与重插，核对相同工具窗边界、所选在线端口及无额外显式枚举和打开端口请求。 [控制器回归](../src/providers/host-controller.test.ts) · [浏览器用例](../e2e/browser/workbench-tool-layout.spec.ts)

2026-12-09 Windows x64 验证候选 `1a075913`。基线的两个受控时序均复现旧端口残留。候选通过 44 项 Rust、127 项组件和 29 项 Chromium 用例。与本机回放同一封存录制的 LAN 用例缺少双 Host TLS 收据，按既有条件跳过。真实配对浏览器读取 COM4、COM5，三次目录读取由过期恢复到新鲜。目录稳定后观察 1.6 秒，无额外目录读取和串口打开。实机连续拔插、跨平台和正式发行待验。 [交付和验收记录](https://github.com/YanChao001/serial-workbench/pull/319)

本机证据位于 `.cache/conn-02-directory-refresh-20261209-0340/`。`baseline.log` 的 SHA-256 为 `1821bd346b5b295f9e865f7817e1088e4dbbc6e2e6d09172d7c814ac43256a9e`，`host.log` 为 `96b8d251ed34f27f1a38e0a06c6eb7443ee09b9c4cbc1122effd1eb34ca0d41d`，`unit-final.log` 为 `0a6fa7448a4cae9bd808d646b2f8ff1ae1eca466b912f821fcc2b49fd991e24e`，`browser-final.log` 为 `dcda5737c83ac43226f579910b2be8ecc5f05fdf31ba9f121b3a24c446bdadc5`，`actual-paired/receipt.json` 为 `3a5f945bd3e7b54bc3732b5540fd451b210b93f15cc42de071f3a8637e1cc1aa`。

## 设备身份与重绑定（CONN-03／CONN-18）

在工作区保存两只同型号设备中的一只，打开「设备 → 已保存」。切换绑定只切换正在查看的原设备。选另一只后对照 USB 位置、序列号及实际可用的身份字段，核对窗口和保存按钮位置固定。目录中候选的证据变更后，检查保存恢复为禁用并提示重新选择。保存前后检查工作区修订与串口打开请求，确认仅明确保存才更新绑定，并在下一次显式连接使用它。

在目标系统对照操作系统的设备位置及 USB 标识。用同型号设备进行无序列号、重复序列号和换插口检查。有唯一序列号的设备沿用原位置证据并更换系统端口号，再让不同硬件占用旧端口。视图跟随可验证的原设备或保持未匹配。只按端口名保存的旧配置继续按同 Host 的位置预选。记录目录代次、身份依据与原会话状态，并确认外部 Host 的同名设备不参与。物理拔插与跨平台另取实机证据。

软件验收运行 `cargo test --locked -p serial-workbench-host --test device_identity --test device_runtime_host` 和 `pnpm exec vitest run src/features/workbench/view-device.test.ts src/features/workbench/device-library.test.tsx`。旧位置或不同指纹须被 Host 拒绝并保留原工作区修订。使用 `pnpm test:ui e2e/browser/workbench-tool-layout.spec.ts e2e/browser/workspace-workflow.spec.ts` 复验窄窗和宽窗对照。 [Host 侧验收](../crates/host/tests/device_runtime_host.rs) · [预选回归](../src/features/workbench/view-device.test.ts)

2026-12-09 对照 `66a922ff` 与 `9f8e20d8` 的浏览器候选。原硬件已经改用 COM9，另一只设备占用 COM5 时，基线仍预选 COM5，候选随可靠序列号预选 COM9。分别在 420 px 中文窄窗和 1,240 px 英文宽窗选择候选，工具窗与保存按钮保持原位。本轮 186 项 Vitest 与 42 项 Chromium 通过。 [交付与验收记录](https://github.com/YanChao001/serial-workbench/pull/320)

本机证据位于 `.cache/conn-03-rebind-20261209-0351/`。`browser-collision-baseline.log` 的 SHA-256 为 `f181df7db8f97311b8564e3b78eb4dab3cba86dde41867e05b78072eb39ddb2b`，`browser-candidate.log` 为 `0d102b2433f87433156ddd9f21924d77244bf7b9cf0ac48bbf5df82b6f32f14b`。`unit-final.log` 为 `8e7309d3e04cbf98188a57858632ffdb11b85f6149f977bcb19b79665a90ae75`，独立系统快照 `windows-identities.json` 为 `cfa4216a238acfece4577c2f1c81692ce82d0bd3b73adad87d98e70f3b3d0b9a`。

Windows x64 使用真实配对浏览器与两只同型号 CH340。两端均无可用序列号，Host 的 VID/PID 和各自 USB 位置与系统结果一致。在隔离工作区确认由 COM5 改绑至 COM4，Host 提交一次，CLI 读回修订由 1 变为 2，串口参数和重连设置保持原值，打开端口请求为零。最终前端 `27f3d6b8` 确认成功后清理候选，补测同次修订的提前发布和内容不同的外部修订。188 项 Vitest、42 项 Chromium 和 45 项 Rust 测试通过。实际 USB 换插口、跨平台和正式发行待验。

同目录的 `actual-ack-final/receipt.json` 与 `actual-regular-ready/receipt.json` 分别来自集成测试同轮 Host 和常规构建，两份收据字节相同，SHA-256 为 `c05be90057163d0bfaca2c2a598419a6b1b38bbbbe79237f739d7f64080a8de6`。`host-tests.log` 为 `5be1786ef84baa01c7be54d31a0b3c7669fd6279f2e617616d03485977f52955`，`unit-ack.log` 为 `3f1eccad8f22d7512966b69803b08fc1f1221059f41cdc0c94bf906f53dc57d1`，`browser-ack.log` 为 `de4d02d1e6bbfe9b8f6f2e9f5f25d1af95752e27f83494ec9c244456d9f37262`。实机 Web 入口 `web-ack/index.html` 为 `2fb35b92793e6fec1bba0acb07b2fd26e95f7d659aadceb1362a147452c92a26`，集成测试同轮 Host 为 `f5f54b0b9cd70df46ad045a2d736f1869bc125a97e3875dd9ab80fe8d00976f0`，常规 Host 为 `7c8429dea2ca5cbca5d34f2b116aa230b8c9ea13ab6d44f5f7ca02c00295eec6`。

## 收藏与最近连接（CONN-04）

通过连接栏展开端口，核对当前工作区的「已保存」及当前 Host 的「最近连接」排在普通端口前。同端口用两个不同参数预设，分别选择保存项、最近项和普通端口。比较宽窗、窄窗中触发器和选择器边界。选择预设仅更新当前端口和参数，工作区修订及打开请求保持原样。显式打开后对照完整线路配置。刷新页面或重启 Host 后复读工作区收藏和最近连接。

在另一只适配器占用同名端口、目录失效、设备移除、会话已打开和 Host 切换的条件下重复选择。历史只有端口名时不用于匹配另一只设备。失效收藏通过「设备 → 已保存」核对身份后重绑定。旧历史缺少端口名仍可读取。 [Host 保存测试](../crates/host/tests/device_identity.rs) · [浏览器验收](../e2e/browser/workspace-workflow.spec.ts)

2026-12-09 Windows x64 的 45 项 Rust 和 331 项组件测试通过。隔离真实 Host 使用虚拟回环完成打开、保存收藏、进程停止和重新配对。1,240 px 窗口保存 19,200 波特的收藏，重启后在 420 px 窗口同时显示该收藏及 9,600 波特的历史。选择历史后，显式打开按原参数提交一次，预选期间没有打开请求，工作区修订保持为 2。实际串口换口、剩余适用平台和正式发行待验。 [交付与验收记录](https://github.com/YanChao001/serial-workbench/pull/321)

界面候选 `501a67c6` 的 42 项 Chromium 用例通过。1,050 px 英文暗色和 420 px 中文浅色中，端口选择器和工具栏保持原位置，收藏项和最近项各自恢复所有线路配置。扩展回归在主线复现模板两组参数错行和插件草稿断言未跟上 Native 窗口标记的问题。候选恢复宽窗参数并排对照和窄窗纵向阅读，同时验证插件打开前后 Native 草稿标记由有到无。

本机证据位于 `.cache/conn-04-presets-20261209-0417/`。`host-tests.log` 的 SHA-256 为 `2b915571c6396fcb6254c038950a296f15ca549f82ea6287838a637bc2e80f9b`，`unit.log` 为 `10af97207bcf5422397da8bf5c7acd529b45ec249e7423ebb1161855263c4ebb`，`preset-model-final.log` 为 `3a74a09d6840eb85b85c135b02cd2d2a72a77ee15e32816b35cd3498f00ba48d`。`actual-distinct-params/receipt.json` 为 `8e8a3f337e41cd688b2d5979977513e8538cb50d77b5846a4d0234dce2aec17d`，其 Web 入口 `web-delivery/index.html` 为 `069136406f3f5f8f5db18b58b75a7b93cba12ff2243c6a8567b13b66cf9b798e`。

`browser-baseline.log` 的 SHA-256 为 `afd6d3e566982f1b7fd8bc4acbee62e602a3c548f7249c5a064818157d399758`，`browser-delivery.log` 为 `7db81ee8135b7d696b5cb0ff50af79333d9e38db7f00f5dd0968bd60e87d451c`。

## 多端口并行（CONN-05）

在一个工作区保存两个串口视图和不同线路参数，依次显式连接。检查每个标签各自的状态和固定边界，切换查看并分别发送不同内容。按 Host 请求和回执核对会话 ID、代次和载荷。关闭一端时检查另一端仍连通，确认两路有效线路参数分别读回。观察某一路重新连接时的标签和选中状态。 [工作区浏览器验收](../e2e/browser/workspace-workflow.spec.ts) · [Host IPC 验收](../crates/host/tests/device_runtime_host.rs)

在适用系统以两只可独立控制的串口对端重复收发、关闭和重新连接。附着两个客户端并对同一会话并发修改配置，核对统一修订仲裁，再通过独立读回确认实际线路参数。对端回执、跨平台和发行证据分别登记。

2026-12-09 Windows x64 候选 `2f943499` 通过 24 项 Rust、171 项 Vitest 与 48 项 Chromium 用例。Host IPC 使用受控 COM42、COM43 同时打开 9,600 和 19,200 波特会话，分别读回实际配置。一次关闭后原会话进入关闭状态，另一会话仍打开且配置一致。浏览器在 1,240 px 和 440 px 下核对各端状态、独立发送和关闭请求的会话代次。组件覆盖一端重连时另一端维持连接及选择。双实物串口、多个客户端的配置仲裁和发行继续验收。 [交付与验收记录](https://github.com/YanChao001/serial-workbench/pull/323)

本机证据位于 `.cache/conn-05-multiport-20261209-0450/`。`host-final.log` 的 SHA-256 为 `763588e726c7a3e66e1d243400ae09c6c0362f6d5834f3c9dea0c4b2f95e7ad3`，`unit.log` 为 `8ba8c1ff1d64ab9b61d151f54230be961c6ee61df5d48f5fc7765d25c570b048`，`browser-final.log` 为 `213fd1e98adb90e992232ce2c55762ee88714ae7f8672109e828b3fd3f8fd7e2`，使用的 `web/index.html` 为 `ef90829ba1c0506c0ffe0445d4c9d174bdd9b4cec1468c933ab79123214c2eee`。

## 自动重连（CONN-07）

在已保存串口视图的连接配置中打开「自动重连」，设置首次间隔、最大间隔和最大重试次数。检查小窗浮层、键盘焦点及父窗口边界。核对工作区和设备请求，确保编辑只更新草稿。明确保存后，用匹配的端口和参数打开，Host 读回已登记的策略。临时修改参数后打开仍按当次选择。工作区导入和加载保持静态。

在可控串口对端模拟断开。等待和尝试期间，连接栏用同一位置显示停止操作。停止只向当前会话代次提交一次，旧结果不得影响已恢复的新会话。分别检查最大重试次数、退避、重新打开后的显示缓冲、断线前的发送队列、授权撤销以及要求重绑的路径。在设备页确认新身份后检查视图指向新端口，需要用户显式连接。

软件验收运行 `cargo test --locked -p serial-workbench-host --test device_identity --test device_runtime --test device_runtime_host`，从标准动作回执和目标快照核对原生设备目录中的绑定登记、代次、重连终态和 TX。无头浏览器使用受控串口目录检查配置浮层和实际提交参数。各适用系统用可控物理对端复验拔插，LAN 断网与恢复在双 Host 环境单独取证。 [Host 验收用例](../crates/host/tests/device_runtime_host.rs) · [工作区浏览器验收](../e2e/browser/workspace-workflow.spec.ts)

2026-12-09 Windows x64 候选 `e5d0c97a` 通过 46 项 Rust、351 项 Vitest 与 43 项 Chromium 用例。真实 Host IPC 用原生目录的受控 COM42 验证显式打开仅执行一次，按已保存的配置登记重连，快照为待命、重试次数为 0。工作台验证 440 px 视口的独立浮层和已保存策略接线，组件另覆盖等待、正在重试、停止时的精确代次以及确认重绑后改用新端口。实机拔插、显示缓冲贯穿实机断线、双 Host LAN 和正式发行继续验收。 [交付与验收记录](https://github.com/YanChao001/serial-workbench/pull/322)

本机证据位于 `.cache/conn-07-reconnect-20261209-0440/`。`host-reconnect.log` 的 SHA-256 为 `261d7e53374cc3ca376a1921ecac7b8a8b7ea06407db9a5a952fd6b86d64f7d3`，`units-delivery.log` 为 `720caf03eba44405a8e3abc77f873b1353692950010b14c0e56a1e5b90b6e341`，`browser-final.log` 为 `1fb38ec45442156b1e1ba47c8b1a08ec0d7192e67b83fe7097d7b77a389b6843`，使用的 `web-final/index.html` 为 `cdb2d1ee545ec504362c25ca19f65a28f3ed1a3854bf7eb7cd03a96cd96a48c6`。

## 连接故障与系统引导（CONN-08／CONN-09）

在连接栏打开目标端口。制造一次明确的共享冲突、一次系统拒绝访问和一次端口不可用。Windows 驱动阻止加载单独核对系统报告。打开连接按钮旁的「查看连接故障」，核对当前端口、分类和可执行步骤。明确的共享冲突提供系统侧查询占用者的方法。验证过程中只有实际查询确认的进程才计为占用者。系统拒绝访问无法区分原因时显示待检查，应用授权拒绝仍提供明确授权入口。

在窄窗展开「错误码」，确认弹层和窗口边界、连接栏尺寸及回焦。按「重试连接」时只提交一次原端口，换选端口后原错误不跟随。配对浏览器连接异机时，按设备所在系统核对指引。Windows 查看设备管理器，macOS 查看系统信息及适用的扩展设置，Linux 对照设备实际所属组与当前用户组。分别使用全新用户环境和实际硬件核对系统步骤，显式修复后从端口列表复查。诊断过程不执行系统变更。

软件验收运行 `cargo test --locked -p serial-workbench-host --lib device::serial::` 和 `pnpm test:ui e2e/browser/platform-guidance.spec.ts e2e/browser/troubleshooting.spec.ts --workers=1`。 [平台与尺寸回归](../e2e/browser/platform-guidance.spec.ts) · [显式复查](../e2e/browser/troubleshooting.spec.ts) · [Windows 系统错误](https://learn.microsoft.com/en-us/windows/win32/debug/system-error-codes--1000-1299-)

2026-12-09 Windows x64 候选 `90e7a333` 通过 31 项 Rust、167 项 Vitest 与 27 项 Chromium 用例。串口后端分别核对 Windows 共享冲突、拒绝访问、设备断开和驱动阻止加载。浏览器在 420 px 中文暗色和 880 px 英文浅色核对故障入口、窗口边界、错误码按需展开、移除重复通知、键盘回焦和单次打开请求。物理端口占用、全新系统用户环境与正式发行继续验收。 [交付与验收记录](https://github.com/YanChao001/serial-workbench/pull/325)

本机证据位于 `.cache/conn-08-open-diagnostics-20261209-0505/`。`host.log` 的 SHA-256 为 `4c9b4f83e748de1e8eb43c8072d1ef80ad9f1968daf4925707427ae0d57f0961`，`unit-delivery.log` 为 `62489a57644c6b30b6754af2a6c588a8ddf53d4fcd1b0eb86ad5fbfcb65940e6`，`browser-delivery.log` 为 `bebe4de7c67732f8cc7f8a110426023e1e85edbe16515506fdff9d3a7dbf2802`，`browser-notice.log` 为 `6532dd0869ae2d3c4650fadb6baa47a055915bf2eef38ef23fcbfe12be408090`。两轮浏览器用的 `web-delivery/index.html` 为 `12908c71e3a2d51e7375d9c878106f29aff9bac69c9ee5536c1bfac206e5272b`。

## 原生桌面

按[桌面边界](./testing.md#桌面边界)安排运行环境，再运行 `pnpm e2e:build`。`pnpm test:e2e --interactive --skip-build` 执行 `fresh`、`persisted` 和 `centered` 三个基础阶段。签名参考包、接管与双 Host 由本文各专项参数选择。用构建收据核对桌面及相邻 Host、CLI、MCP 同源，使用独立 profile。工作台重启场景核对旧实例退出、新 epoch、显式重新附着、订阅和未发草稿。 [运行器](../e2e/run.mjs)

Windows 测试应用在初始化 WebView 前加入自己的 Job，runner 通过独立 profile 收据核对 PID 并按持有的进程句柄停止应用。应用退出关闭 Job 并回收子进程。启动失败或回收未知时保留现场。 [进程管理](../e2e/process.mjs)

签名插件用 `pnpm e2e:build --with-node-runtime` 准备固定 Node 和同源工具。用 `pnpm test:e2e --interactive --skip-build --with-node-runtime` 复用时，runner 在开窗前重查构建收据中的资源、模式和允许的链接。 [终端参考包](#终端参考包验收)

WebDriver 命令报错前可能已触发原生副作用，按一次投递观察结果。日常可用独立 HTTP 夹具复验驱动配置，实际界面等待由只读状态确认。 [传输用例](../e2e/webdriver-transport.test.mjs)

Native 刷新需观察旧文档被替换，再检查新窗口 IPC 就绪。同一阶段串行复用 profile，首个失败后保留现场；成功时核对实际进程退出、非空阶段日志及零意外 RPC 冲突。系统文件选择夹具、条件跳过和无头截图分别标明，不计为真实系统交互。

隔离插件视图须在各平台实际验证。Windows Wry 会把标记为仅主框架的初始化脚本注入子框架，Linux 的原生 IPC 请求也可能报告主框架 URL。验证子框架拿不到 Tauri 全局和通用原生 IPC，并检查导航、旧消息端口失效、关窗回收、焦点、语言、主题及缩放。 [锁定版 Wry 接口](https://docs.rs/wry/0.57.1/wry/struct.WebViewBuilder.html) · [插件视图契约](./contracts/node-extension-v0.md#5-web-ui-与客户端效果)

## 本机 HTTP 控制

AUTO-12 的 HTTP、WebSocket 和 LAN TCP 使用同一候选。附着拒绝核对 `supportedProtocolVersions` 和 `upgradeTarget`，实际收发比较源 Host、会话代次、游标和原始事件。三类入口使用各自的认证和当前 Host 授权。

```sh
cargo test --locked -p serial-workbench-host --test http_control --test browser_pairing -- --test-threads=1
cargo test --locked -p serial-workbench-host --lib paired_host_uses_owner_session_for_tx_and_raw_and_unpair_closes_only_lan
cargo build --locked -p serial-workbench-host -p serial-workbench-cli --bins
node e2e/http-control.mjs <Host绝对路径> <CLI绝对路径> <新证据目录>
```

HTTP 用例以实际 Virtual Echo 核对获准的写入、同一请求重试、改参冲突、读页接续及撤权，并确认未完成的 HTTP 正文不会阻止正式 Host 退出。进程专项使用同轮且相邻的 Host 和 CLI，启动独立 profile，经继承管道取得 HTTP 入口，使用实际 CLI 授权、撤权和停止。重开时核对 Host 与 actor 保持、实例代次递增、旧凭据失效、授予范围保留以及两次进程退出。原始收据记录程序摘要，失败保留独立 profile 与进程日志。 [进程验收入口](../e2e/http-control.mjs) · [HTTP 契约](./contracts/host-v0.md#本机-http-控制)

## 配对浏览器与 LAN

### 配对浏览器

配对浏览器定向验证先运行 `pnpm exec playwright install --only-shell chromium` 和 `pnpm e2e:build --with-node-runtime`。从 `src-tauri/target/e2e/build.json` 的 `components` 取同候选的 Host、CLI、MCP 路径，保留 Host 相邻的固定 Node 资源布局。该构建也为 macOS Host 设置匹配的运行时镜像。用当前构建生成的 `dist/`，运行 `node e2e/paired-browser.mjs <Host> <CLI> dist <新证据目录> <MCP>`。脚本包含签名规则、命令序列及首方 TCP 注册检查。脚本经本机继承管道启动独立 Host，显式授权临时浏览器身份。无头 Chromium 验证错码拒绝、虚拟串口回显、保存布局及刷新后的会话代次，CLI 对照工作区与共享设置。传入 MCP 程序时，同一场景用两组命名身份和两个窗口复验跟随范围、查询轮询、暂停及草稿保留。实际设备查询在草稿编辑期间等待，离开输入框后只在绑定窗口打开目录指定面板，查询轮询不重新打开。暂停期间从实际 MCP 发送并经 Virtual Echo 回显。浏览器发起接管后从 CLI 核对等待确认的客户端与串口。关闭请求窗口后核对清理及原写入权。失败时 WebSocket 诊断记录消息类型、动作和结果码。

签名终端使用同源正式工作台资源、签名归档与固定 Node，并按上文先安装 Chromium headless shell。在无头 Chromium 配对只读身份后，从「插件」页打开实际签名终端。设置 `SWB_TEST_BROWSER_ASSETS` 为 `dist/`、`SWB_TEST_BROWSER_NODE_BIN` 为固定 Node 程序、`SWB_TEST_SIGNED_TERMINAL_RECEIPT` 为签名收据、`SWB_NODE_RUNTIME_TEST_ROOT` 为准备好的 runtime 目录、`SWB_TEST_BROWSER_TERMINAL_OUTPUT` 为新的证据目录。使用绝对路径，运行 `cargo test --locked -p serial-workbench-host --test browser_pairing paired_chromium_opens_and_retires_a_signed_terminal_view -- --ignored --nocapture`。测试核对包摘要、opaque frame、实际 Virtual Echo 的原始回显、关页后焦点和读取者回收、重开补读、实测撤销执行信任和原会话继续运行。浏览器签名终端支持相对路径的预构建普通脚本和样式。

签名图表复用同一配对夹具。按[后台采样](#图表参考包后台采样)准备签名图表与固定 Node，另设 `SWB_TEST_SIGNED_CHART_RECEIPT` 和新的 `SWB_TEST_BROWSER_CHART_OUTPUT` 绝对路径，运行 `cargo test --locked -p serial-workbench-host --test browser_pairing paired_chromium_reads_and_retires_a_signed_chart_view -- --ignored --nocapture`。用已签名的视图接收 Virtual Echo 派生样本，核对专属 Raw 页面确认、关页后采样继续并重开补读、浏览器与本机 Host 的样本及源字节范围一致。最后撤销执行信任，检查旧视图释放且原工作台连接与串口会话仍可用。

参考图表 0.1.4 的配对场景另核对持续接收、语言切换和重开后的均值与缺点分母。浏览器无头用例 `pnpm test:ui e2e/browser/chart-view.spec.ts e2e/browser/replay-layout.spec.ts e2e/browser/framing-tool.spec.ts --workers=1` 核对过期派生序号、无效样本、工作台校验失败、固定宽度回放缺帧和筛选后的统计口径。

首方 `swb.builtin.chart` 由 Host 按完整归档摘要登记。隔离 profile 的 `native_node_bundled_protocol_registers_on_first_start_and_restart` 用例检查自动激活、无会话授权时拒绝、授权后跨块采样及 SVG 文件，并核对重启后归档摘要与安装 revision 保持。浏览器夹具覆盖共享视图的统计计算。正式离线安装需另从插件页打开「Voltage Chart」，核对随包来源、实际采样、统计和桌面 SVG 保存。

视图契约变更时，运行 `node --test scripts/generate-host-contracts.test.mjs scripts/product-chart.test.mjs`。无关 RPC DTO 的变更应保留视图生成字节，实际接收的 DTO 变更应反映在构建中。视图的 Raw 与派生通道分别用 `pnpm test:ui e2e/browser/plugin-view.spec.ts e2e/browser/chart-view.spec.ts --workers=1` 核对。随包图表 0.1.3 按现行会话快照契约支持文件协议任务租约，保留 0.1.0、0.1.1 和 0.1.2 的签名前驱，用 `known_predecessor_upgrades_and_preserves_the_profile_decision` 验收启用、停用和卸载后的更新结果。

更新内嵌归档时，从仓库根目录构建同目录的后台和视图，然后按 `sign_builtin_chart <main.js> <32 字节种子文件> <新归档 ZIP> swb.product <版本专用 key ID>` 调用 `cargo run -p serial-workbench-host --example sign_builtin_chart --`。将签名收据的归档摘要和来源审批写入 `crates/host/resources/node-packages/chart.json`，同时记录后台、清单、HTML、CSS、视图脚本的 SHA-256。用 `node --test scripts/product-chart.test.mjs` 核对仓库源码和签名描述。

```sh
pnpm exec esbuild packages/plugin-sdk/examples/reference-chart/builtin.ts --bundle --platform=node --target=node26 --format=esm --charset=utf8 --legal-comments=none --outfile=.cache/builtin-chart/main.js
pnpm exec esbuild packages/plugin-sdk/examples/reference-chart/view.ts --bundle --format=iife --minify --charset=utf8 --legal-comments=none --outfile=.cache/builtin-chart/view.js
```

`cargo test --locked -p serial-workbench-host --test browser_pairing` 启动独立测试 Host 与 profile，验证本机配对、只读授权、撤销和接管。撤销后确认两个浏览器连接关闭，再在同一串口会话核对桌面发送的终态。接管用实际 WebSocket 发起，核对浏览器不能自行批准，拒绝及断开后原写入权保留，批准后只有所选 MCP 失去当前串口写入权。桌面设置的无头用例为 `pnpm test:ui e2e/browser/browser-access.spec.ts --workers=1`，验证配对与停用、窄窗口和焦点，以及明确显示端口和客户端后传递当前确认编号。正式桌面验收从实际设置页生成配对码，用该候选安装资源打开浏览器，再从真实桌面窗口确认浏览器发起的接管。

Windows 托管原生作业复用同一 E2E 构建，准备 Chromium headless shell 后运行 `pnpm test:e2e --interactive --skip-build --browser-takeover`。本机只在独立环境或约定的前台时段运行。原生设置页选「查看与操作」并生成配对码，无头 Chromium 使用该入口及实际资源加入。原生确认后检查浏览器收到终态、所选 MCP 失去写入权及另一客户端仍可发送。关闭浏览器访问后核对连接退出和原会话的真实回显。`artifacts/e2e/browser-takeover-*` 保留同源构建收据、原生确认截图、权限与会话结果及日志，截图隐藏配对码。

#### 四目标浏览器工作台验收（FUT-08）

在 `ci.yml` 的手动运行中选择 `paired_workbench=true`，一次提交覆盖 Windows x64、Ubuntu x64 和两种架构的 macOS。各作业先执行现有 Host 配对与授权测试，再构建本平台实际使用的桌面和组件。

首轮 Ubuntu 和 Apple Silicon 在 Host 交接前退出。Unix 上 Node 启动子进程时的默认流基于 socketpair，而 Host 只通过实际继承管道交接凭据。夹具在自己的私有目录创建 FIFO，打开读写句柄后移除路径，再启动 Host。`node --test e2e/host-startup-handoff.test.mjs` 核对 stdout 的实际类型、完整帧交付和提前退出。

浏览器与 HTTP 验收先解析系统临时目录的真实路径再建隔离 profile，沿用原生桌面验收的做法。macOS 的 `/var` 别名由此在启动前解析，与 Host 逐级检查私有目录的规则一致。启动失败收据保留阶段、退出状态和允许公开的错误码。

用 `node e2e/paired-workbench-acceptance.mjs <当前 Rust 目标> <新证据目录>` 验证同源 E2E 构建。验收绑定 Git 提交、原生目标、Host、CLI、MCP、固定 Node 和实际服务的浏览器资源。无头浏览器保持工作台页面打开，由 CLI 更新共享设置。分别核对在线更新和断开期间更新，恢复 Control 和 Raw 后核对原 Host、原授权身份、会话代次及 Virtual Echo。专项要求 MCP 跟随、暂停、编辑保护与接管断开清理都有成功回执。

Windows 原生作业在同一份构建上运行桌面配对及撤权，再用相同命令附加 `--verify-native` 复核原生收据。取证归档保留摘要、明确的断言结果和脱敏诊断。一次性码、重连凭据与测试配置目录只用于隔离运行。

候选 `6cc3d0155e030e65ed665b6b11e6f6b3e132b3d1` 的 Ubuntu x64 和 Apple Silicon 原生运行时验收通过。实际 Host 通过继承 FIFO 启动。Apple Silicon 的系统临时路径存在别名，Ubuntu 的路径已经规范。浏览器验证了在线设置修订 2，实际断开两条连接后由 CLI 保存修订 3，在原文档中重试并同步至修订 3。Host、授权身份和会话代次一致，恢复后的 Raw 收发与独立 CLI 读数一致。只有绑定窗口跟随指定 MCP，暂停时仍可收发，接管请求窗口断开时清除待确认项。 [Ubuntu 收据](https://github.com/YanChao001/serial-workbench/actions/runs/48950993535/artifacts/16606727712) · [Apple Silicon 收据](https://github.com/YanChao001/serial-workbench/actions/runs/48950993535/artifacts/16606584311)

同候选的 Windows x64 通过完整无头流程和 Tauri 原生设置页验证。桌面只撤销选定 MCP 的当前写入权。停用浏览器访问后，浏览器连接全部退出，另一 MCP 仍可在原会话发送并收到回显。原生和无头收据核对了同一桌面、Host、CLI 和 MCP。权限进程证据与脱敏字段均已独立校验。 [Windows 收据](https://github.com/YanChao001/serial-workbench/actions/runs/48950993535/artifacts/16607321421)

同候选的 Intel macOS 通过实际 FIFO 交接和完整无头流程。临时目录的别名在创建 profile 前已解析。浏览器在原页面恢复两条连接，读取断开期间保存的设置，沿用原身份和会话。独立 Raw 读回、指定 MCP 跟随、草稿保护、暂停和接管请求清理均通过。 [Intel macOS 收据](https://github.com/YanChao001/serial-workbench/actions/runs/48950993535/artifacts/16607935078)

### 真实配对工作台专项

在独立环境从仓库根运行 `pnpm exec playwright install --only-shell chromium` 和 `pnpm build:web`。这些用例用 `dist-web/` 启动隔离 Host，再从无头 Chromium 实际配对。按所验场景把表中的输出变量指向新的绝对目录。字符映射和 MicroPython 设备文件需按签名运行时专项准备固定 Node，并设置 `SWB_NODE_RUNTIME_TEST_ROOT`。运行 MicroPython 用例前还需构建其独立签名入口。 [签名运行时与 SDK](#签名运行时与-sdk) · [设备文件配对准备](#micropython-设备文件真实配对xfer-06)

| 场景                                             | 输出变量                               | 通过时的非空收据                              |
| ------------------------------------------------ | -------------------------------------- | --------------------------------------------- |
| [文件交接](#文件拖放发送io-18)                   | `SWB_TEST_BROWSER_TRANSFER_OUTPUT`     | `browser-transfer-receipt.json`               |
| [实验包交换](#复现实验包sess-09)                 | `SWB_TEST_EXPERIMENT_BROWSER_OUTPUT`   | `host-receipt.json`                           |
| [字符重映射](#字符重映射line-10)                 | `SWB_TEST_MAPPED_CAPTURE_OUTPUT`       | `host-receipt.json` 和 `browser-receipt.json` |
| [按住连发](#一键与热键发送io-08)                 | `SWB_TEST_HOLD_SEND_OUTPUT`            | `host-receipt.json` 和 `browser-receipt.json` |
| [设备文件](#micropython-设备文件真实配对xfer-06) | `SWB_TEST_DEVICE_FILES_BROWSER_OUTPUT` | `host-receipt.json` 和 `browser-receipt.json` |

例如在 PowerShell 中为按住连发指定唯一的本机输出目录。

```powershell
$env:SWB_TEST_HOLD_SEND_OUTPUT = Join-Path ([System.IO.Path]::GetTempPath()) ("serial-workbench-hold-" + [guid]::NewGuid())
```

选择对应命令，顺序运行需要复验的场景。

```sh
cargo test --locked -p serial-workbench-host --test browser_pairing browser_file_upload_sends_the_selected_range_once_and_returns_quota_after_revocation -- --test-threads=1
cargo test --locked -p serial-workbench-host --test capture_api_host experiment_browser::paired_browsers_exchange_experiment_between_two_hosts -- --ignored --exact --test-threads=1
cargo test --locked -p serial-workbench-host --test capture_api_host mapped_capture_browser::paired_browser_maps_signed_tcp_bytes_and_keeps_raw_recording_and_receipts -- --ignored --exact --test-threads=1
cargo test --locked -p serial-workbench-host --test capture_api_host hold_send_browser::paired_browser_held_send_settles_two_writes_and_stops_on_release -- --ignored --exact --test-threads=1
cargo test --locked -p serial-workbench-host --test client_parity paired_browser_uses_signed_micropython_device_file_actions -- --ignored --test-threads=1
```

确认每条命令命中一个用例、通过且有对应收据。实验包场景另保留浏览器生成的 `browser-receipt.json`，用于复查实际操作。文件交接在缺少输出变量时仍可完成 Host 交接断言，实际 Chromium 场景以浏览器收据为准。保留脱敏日志、收据和必要截图。Windows CI 的 `paired-workbench-x86_64-pc-windows-msvc` 制品保留三条用例已生成的日志、收据和实验包界面截图，失败时也归档。 [里程碑工作流](../.github/workflows/ci.yml)

### 双 Host

LAN 进程验收使用同源且相邻的 Host、CLI 和 MCP 程序，运行 `node e2e/lan-route.mjs <Host> <CLI> <MCP> <新证据目录>`。脚本启动两份独立 Host，在 B 打开 Virtual Echo 并共享。A 的实际 CLI 验证授权前拒绝、跨进程读写 B 的会话与原操作回执，实际 MCP 验证 B 对命名客户端的独立归属。撤销 A 的 CLI 路由权后 MCP 仍可读取，A 解除配对后确认原 MCP 路由失效，B 本地会话仍可读。收据和命令日志用于软件验收。跨机网卡、USB 设备和控制租约恢复各按相应场景验收。

同机双栈角色模拟运行 `node e2e/lan-route.mjs <Host> <CLI> <MCP> <新证据目录> --loopback-roles`。runner 直接启动并持有同一对 Host，给两份独立 profile 各开一个 Virtual Echo。双方在 IPv4 和 IPv6 回环地址轮流作发起端与会话所属端，逐次核对配对身份、Host 和会话代次、CLI 写入终态以及本地与远端读回的 Raw 来源、游标和字节。每轮停用监听并确认端口释放、客户端收到连接不可用，再从原监听地址重新连接。核对同一配对 actor、Host 实例、会话代次、旧 TX 回执及原 Raw 游标，恢复后仅比较显式发起的新写入，并确认两个自有进程正常退出。四目标原生 Rust 作业复用该脚本。原始事件、程序摘要及进程日志保留在场景证据目录。

CLI 授权或撤权后按操作 ID 读到 `authorization_changed` 终态，再打开设备或验证路由。授权切换时被拒绝的只读终态查询可继续等待，授权和撤权各提交一次。CI 失败时从 `rust-failures-<target>` 取回场景收据、命令结果与独立 Host 日志。

### IPv6 链路本地地址（NET-09）

在本机监听和远端路由输入中，IPv6 端点使用方括号和端口。链路本地地址须包含这台机器使用的数字接口索引，例如 `[fe80::1%12]:8022`。在接收端填写监听网卡的索引，在发起端填写通往对端的本地网卡索引，两台机器的索引可以不同。先核对缺失或为零的索引被拒绝，再使用各机实测索引检查端点和配对指纹。普通 IPv6 回环、ULA 和 IPv4 继续沿用现有格式。 [IPv6 区域索引](https://datatracker.ietf.org/doc/html/rfc4007#section-11) · [Rust 套接字地址](https://doc.rust-lang.org/std/net/struct.SocketAddrV6.html)

同机链路本地专项运行 `node e2e/lan-route.mjs <Host> <CLI> <MCP> <新证据目录> --link-local '<本机 IPv6 地址%数字接口索引>'`。使用可用网卡的链路本地地址，由系统分配端口。恢复步骤通过停用并重开本轮 Host 的监听完成。Windows 的两种角色均通过，实际监听地址保留作用域，停用后套接字和 CLI 路由都拒绝连接，重开后沿用原配对身份、会话代次、TX 回执和 Raw 游标。两份本地 Raw 与相应远端 Raw 一致，两个自有进程正常退出。候选使用 `main@1dbb7d1b` 的同源应用程序，证据在 `.cache/ipv6-link-local/windows-scoped-initial/receipt.json`。

同源 Windows 应用程序用 `--loopback-roles` 复验 IPv4 和 IPv6 的四种家族与角色组合。四个场景及两个进程的退出均通过，收据在 `.cache/ipv6-link-local/windows-loopback-roles/receipt.json`。

`lan-addresses` 专项在隔离 runner 上分别运行 `--loopback-roles` 和 `--link-local`。后者省略地址时先探测实际可达的本机链路本地地址及数字接口索引。Host 和 CLI 使用数字索引。独立 Node 探测在 Unix 上把数字索引解析为系统接口名，用实际套接字核对监听停止后的连接拒绝。两种模式分别保存 `receipt.json`。同一地址用于复验签名 TCP 双角色、RFC 2217 协商和 UDP 单播。 [Node 接口信息](https://nodejs.org/download/release/v26.13.0/docs/api/os.html#osnetworkinterfaces)

2026-12-09，候选 `40614d5c` 的 Windows x64、Linux x64、macOS Apple Silicon 和 Intel 专项通过。每个目标核对四个双栈回环场景和两个链路本地角色，复查监听停止后重开、同一配对身份、会话代次、Raw 游标和两个自有进程退出。签名 TCP 0.1.1、RFC 2217 0.1.2、UDP 0.1.1 在同一个有作用域的地址上与独立套接字实际通信。四目标复验旧签名包升级保留 profile 的启用和信任决定。双物理机的纯 IPv6 链路、实际 USB 串口、物理断网及正式发行待验。 [四目标收据](https://github.com/YanChao001/serial-workbench/actions/runs/48206923781) · [交付 PR #337](https://github.com/YanChao001/serial-workbench/pull/337)

签名 TCP 和 RFC 2217 专项可用 `SWB_TEST_LINK_LOCAL_IPV6=fe80::…%<数字接口索引>` 指定独立对端的本机 IPv6 地址。按[签名运行时与 SDK](#签名运行时与-sdk)准备固定 Node 和参考包夹具，再运行以下用例。

```sh
cargo test --locked --offline -j1 -p serial-workbench-host --lib native_node_bundled_tcp_opens_both_roles_and_sends_exact_bytes -- --ignored --nocapture
cargo test --locked --offline -j1 -p serial-workbench-host --test client_parity native_node_dynamic_transport_rfc2217_requires_confirmed_serial_settings -- --ignored --nocapture
```

在 Windows 上，随包签名 TCP 的客户端与服务端均和独立对端逐字节核对 5 字节，关闭会话后对端读到 EOF。RFC 2217 使用签名参考包，核对波特率不匹配及静默对端会关闭连接、协商成功后读回 7 字节、重开后取得新会话代次。两项的链路本地和默认 IPv4 回归均通过。日志在 `.cache/ipv6-link-local/` 的 `windows-scoped-tcp.log`、`windows-loopback-tcp.log`、`windows-scoped-rfc2217-retry.log` 和 `windows-loopback-rfc2217.log`。

在两台独立机器上互换角色，检查纯 IPv6 环境中的实际串口和链路本地地址。断开链路后核对未确认写入及旧会话的实际状态。链路恢复后显式打开同一配对路由，校验当前 Host 与会话代次，再从已知游标恢复观察。通过 TCP 和 RFC 2217 连接的 IPv6 收发分别保留对端和 Raw 证据。同机回环、作用域解析和独立 IPv6 套接字用例提供软件证据。两台 Windows 实机、USB 串口及安装验证继续按 M6 执行。

活动跟随核对两个 Host 所见的活动编号和操作者一致。A 只能订阅获准会话的活动，B 收回共享后终止订阅。工作台按所选客户端定位共享会话和配置面板。

S12 软件用例运行 `cargo test --locked -p serial-workbench-host --lib stopped_caller_host_loses_its_interactive_lease_but_owner_settles_independent_tx`。B 共享尚未打开的 Virtual Echo 设备。A 经真实 TCP 请求打开、发现新会话并使用其收发。测试时钟只推进 B 的租约时间，派发屏障控制断线或撤权的时机。核对 B 的原始 TX/RX、旧请求回执、独立任务和 A 重启后重连。B 人工接管选中的客户端时，核对已接纳写入取消、同一对端另一客户端与 B 本机继续写入、所选客户端继续读且重连仍拒绝写入。B 重新授权后试读旧回执并发送新 TX。最后撤销整项共享，核对 A 独立任务在派发前取消而 B 本机写入继续。

桌面 LAN 桥的无窗口检查在准备 `dist` 后运行 `cargo test --locked -p serial-workbench --lib desktop_lan_switch_uses_remote_business_and_local_management`。两份真实 Host 以 TCP 相连。用例核对失败切换保留本机代次，成功切换使用 B 的普通身份收发。窗口的原本机连接继续读取 A 的共享设置，配对管理也落在 A。随后验证远端重连沿用所选身份，返回本机沿用原代次并释放远端连接，B 的会话继续运行。

桌面 LAN 界面用 `pnpm test:ui e2e/browser/lan-access.spec.ts --workers=1` 验证设置中的配对、监听、授权与撤销，以及工作台的连接重试、收发显示、草稿和设置归属。真实 TCP、授权及收发由桌面桥和 LAN 用例验证。

Windows 原生用例复用桌面 CI 的同源构建，在隔离桌面运行 `pnpm test:e2e --interactive --skip-build --lan`。运行器持有两份 Host 和配置，依次启动 B 和 A 的桌面。B 在设置中共享已打开的串口，接管实际转发的一个 MCP 客户端，验证其他客户端和 B 本机继续收发。A 从工作台连接并打开同一会话，通过桌面收发，跟随命名 MCP 客户端的参数动作，再回到本机 Host。收据、截图、进程日志和构建信息保存在 `artifacts/e2e/lan-desktop-*`。全量四目标 CI 的 Windows 原生作业执行该用例。物理机和实际 USB 串口按 M6 矩阵验收。

候选 `a34739fa` 的 Windows x64 原生双 Host 收据已核对。A 与 B 指向同一 B 端会话。B 接管时只移除选中客户端的写权，读取权限和 B 的回显继续有效。A 从桌面收发，保留本机草稿并跟随 MCP 的参数操作到 19200 波特，B 的会话保持打开。两端进程退出记录与启动进程一致。 [Windows 原生收据与截图](https://github.com/YanChao001/serial-workbench/actions/runs/47229809655/artifacts/15787246801)

### 多客户端写入仲裁（NET-11）

在上述双 Host S12 场景中，A 的两个独立客户端从同一个 Raw 游标开始读，各自确认已收到的批次。一个读者暂不授予流量额度，另一个持续读取。持有独占租约的客户端写入含 `00` 和 `FF` 的数据后，持续读者收到完整回显，竞争写入仍在排队。暂停的读者取得额度后，核对同一份字节、源事件和会话代次。释放独占租约后，核对竞争者的写入结果和两个读者的回显。回执还核对租约持有人、两笔写入的操作者和定向接管的本机操作者。

`lan-write` 专项同时验证按操作者轮转且单笔写入完整、定向接管等待已下发写入且保留另一客户端的租约、BREAK 清理结果未知时的保护，以及租约、排队和写入的独立期限。物理复验使用两台机器互换角色和已获准的 USB 串口回环，沿用同样的原始字节、授权变更和操作回执检查。 [运行方式](./testing.md#rust-与生成)

2026-12-09 候选 `8867f893` 在 Windows x64、Linux x64、macOS Apple Silicon 和 macOS Intel 各通过五个定向用例及 Host Clippy。每个目标的 `lan-write-route.log` 记录独立读者、独占释放、事务过期、定向接管和共享撤销的结果。物理双机、USB 串口回环和正式发行继续验收。 [四目标作业与原始日志](https://github.com/YanChao001/serial-workbench/actions/runs/48196261755) · [验收 PR #335](https://github.com/YanChao001/serial-workbench/pull/335)

### 固定版本录制共享

已封存录制可从 B 端本机控制的 `lan --params-json` 配置共享。将 B 的录制发布回执 `captureRef` 的 Host 和 ID 用作 `target`，设 `target.kind = "capture"`、`access = "readOnly"` 和 `captureRevision` 为回执的固定版本。提交的 `setShares` 同时保留该对端其余授权项。A 由获准客户端通过原 LAN 路由提交 `capture.verify`、`capture.tail` 或 `replay.open`，传完整固定引用。撤销录制共享后复查现有回放读者和录制引用，并对照 B 的独立本地会话。

B 的桌面在「设置 → 局域网共享」中选择录制及版本，A 连接 B 后从工作台菜单打开「共享录制」。`pnpm test:ui e2e/browser/lan-access.spec.ts e2e/browser/capture-tail.spec.ts --workers=1` 用桌面 IPC 夹具验证窄窗授权、同一对端的串口授权保留、A 打开指定版本的只读录制、焦点返回、撤权后清除已显示内容及重开目录后不再列出记录。录制页复用最多 100 条、256 KiB 的验证尾部。截图保存在 `artifacts/browser/`。双 Host 用例同时在真实 TLS 链路验证目录在授权前、撤权后以及旧版本失效时为空，重新授权后只列出获准新版本。

运行 `cargo test --locked -p serial-workbench-host --lib paired_host_reads_only_the_explicitly_shared_capture_revision -- --test-threads=1 --nocapture`。B 在 Virtual Echo 上录制 A 实际经 TLS 发送的二进制字节。录制封存后，A 从原 LAN 通道验证录制并读取回放，逐事件比对 B 的实时 Raw，覆盖两种方向、会话及实例代次、序号与源端时间。没有录制授权、请求中省略 revision、用操作权限共享录制或指定错误版本均被拒绝。撤销录制授权同时收回只读尾部与已打开的回放，B 的实时会话保持原样。B 续录发布第 2 版后，旧授权只能指向已失效的第 1 版。明确授权第 2 版才可读取，旧回放读者仍被拒绝。日志记录原始样本、指纹、已验证条数和代次。

### 从 A 发起 B 端录制

运行 `cargo test --locked -p serial-workbench-host --lib paired_client_starts_and_rejoins_an_owner_host_recording -- --test-threads=1 --nocapture`。用独立 Host profile、真实 TLS 和 B 的 Virtual Echo。B 保持串口共享并单独启用当前会话的 `recording`。A 用 `lan.recording.start` 以 B 的会话目标和 `independent` 接纳录制。拒绝缺少录制授权、错误会话代次及远端传入的路径。断开 A 的连接后用原 actor、requestContext 和 request ID 确认同一运行操作，再读取进度并调用 `capture.stop`。核对固定录制中结算的 TX、RX、B 的 Host ID 与会话代次。其他远端 actor 不能查看该录制回执或内容。移除录制授权后，正在运行的远端录制结算失败，已封存录制的内容访问收回，同一串口仍能正常收发。B 的录制作业查询在重连后返回同一运行回执，能读取终态，并按发起 actor 和原会话授权过滤。撤销会话共享后查询为空。

桌面用 `pnpm test:ui e2e/browser/lan-access.spec.ts e2e/browser/capture-tail.spec.ts --workers=1`。B 在 420×780 深色窄窗中单独启停录制许可，核对同一串口和已封存录制的共享。A 从已共享会话的「录制」面板开始作业，核对授权前不可操作、目标为对端、未打开本机选址、重连后保留同一运行作业。比较停止后的等待提示和封存后的「打开录制」，确认对端固定引用通过 Raw 接口读取。截图在 `artifacts/browser/`。无头测试走桌面 IPC 夹具，真实 TLS 和原始字节使用双 Host 用例验证。跨平台和物理双机按各自条件继续验收。

### LAN 远端完整回放

Windows 双 Host 用例沿用 `cargo test --locked -p serial-workbench-host --lib lan:: -- --test-threads=1 --nocapture`。由 A 以 B 的固定版本开启回放，逐记录比对与验证尾部和在线 Raw 的原始数据。核对同一对端的其他 actor 不能访问这个读者，暂停定位回执、单步、字节搜索和关闭有效。撤权后读取与既有控制回执均被拒绝。重新授予同一版本可重新读取。只授予续录版本时旧控制回执仍不可读。另一用例从 A 自己在 B 封存的录制回放，验证相同来源的控制和关闭回执。

桌面执行 `pnpm test:ui e2e/browser/lan-access.spec.ts e2e/browser/replay-layout.spec.ts --workers=1`。从工作台「打开回放」选择共享录制固定版本，核对无本机文件选择器、原回放区加载、暂停和单步、撤权清除已显示记录。宽窗录制选择与窄窗回放的截图保存在 `artifacts/browser/`。实际 TLS 与源端授权由双 Host 用例验证。

### LAN 同样本字段与图表

本机从仓库根目录准备可写的 `.cache/`，将同一收据路径传给双 Host 和无头 Chromium。以下为 PowerShell 命令。

```powershell
$env:SWB_TEST_LAN_REPLAY_RECEIPT = Join-Path (Get-Location).Path '.cache/lan-replay-parity.json'
cargo test --locked -p serial-workbench-host --lib paired_host_reads_only_the_explicitly_shared_capture_revision -- --nocapture
pnpm test:ui e2e/browser/lan-access.spec.ts e2e/browser/replay-layout.spec.ts --workers=1
```

双 Host 用 Virtual Echo 发送两次 `00 FF 52 58 0D 0A`，等待 Raw 与写入回执后封存一次录制。在 B 本机和已配对的 A 分别打开同一固定版本，逐条对照来源、方向、序号、时钟与时间、字节范围和原始数据，核对源端两次 RX 的时间差为正。Host 收据保存两份实际回放响应及已核验的源录制指纹。

无头桌面将两份响应分别喂给本机活动定位和 LAN 共享录制入口。按起点 0、帧宽 2、大端无符号整数、倍率 0.5 与单位 V 解析，同样应得到 6 帧、数值 127.5／10540／1669 各两次、相同的曲线点和 CSV。第 6 帧的 `0D 0A` 定位到原录制第 5 条记录的字节区间 `[10, 12)`。撤权场景核对图表与 HEX 一并清除。无头用例在 `artifacts/browser/` 保存两张截图和 `sealed-replay-parity.json`。环境变量未设置时，日常浏览器测试仍覆盖远端的选区预填和撤权清除。物理双机、USB 串口及安装验证继续按 M6 执行。

Windows 候选 `c0021e4` 中 Host 局域网 7 项、前端定向 32 项、无头 LAN 与回放 16 项通过。用于无头对照的源录制指纹为 `0430d11f9448daf62f8fafca3270e24cdb397387c45b415a58ffbdeb39bee46c`，RX 源端时间差为 52 ms。机读对照摘要的 SHA-256 为 `18533d5177e63ec4908fdf6c73864e1f2211b11e450a6e91f01a7a8505b596e3`，本机复查目录为 `.cache/lan-replay-field-parity/0430d11f/`。 [交付 PR #200](https://github.com/YanChao001/serial-workbench/pull/200)

Windows 从 `main@98b5d6e8` 的代码单机复验 Virtual Echo。Host 封存 6 条记录，两次 RX 的源端时间差为 62 ms。本地与 LAN 的工作台对照得到 6 帧，相同曲线、CSV 和字节定位 `[10, 12)`。Host 与浏览器收据的 SHA-256 分别为 `22c5646dafcad3729743f2442c9764fde90647fdd409d17460a5b9219effb287` 与 `9f34abd31e45a095792592e202beac6e04867ab626f0c34bc28cb81d1ebff34f`。本机证据在 `.cache/lan-replay-parity-20261204-073346/`。

四目标里程碑的 Rust 作业在原有工作区测试中保存双 Host TLS 回放收据，复用已构建的工作台和同一收据运行 Chromium 对照。双栈角色互换和 MCP 原操作恢复共用该批次编译的 Host、CLI 和 MCP。每个目标保留 `lan-core-<target>`，内含回放 Host 与浏览器收据、双栈和 MCP 收据、截图及日志。 在同一作业进入运行时构建与故障用例前上传，以便后续阶段中断时仍能复查已取得的 LAN 证据。物理双机与正式安装仍按各自专项留证。

候选 `fffb7a62` 的四目标 Rust、原生桌面和质量门禁均通过。已核对同一封存录制的原字节、字段、曲线、CSV 与字节定位，以及 IPv4/IPv6 角色互换和 MCP 断线后的原操作、重复与冲突请求。候选与 `main@8bdb32bf` 的提交树一致。具体收据按目标查看。 [Windows x64](https://github.com/YanChao001/serial-workbench/actions/runs/47270355952/artifacts/15813116262) · [Linux x64](https://github.com/YanChao001/serial-workbench/actions/runs/47270355952/artifacts/15812386478) · [macOS ARM64](https://github.com/YanChao001/serial-workbench/actions/runs/47270355952/artifacts/15812921789) · [macOS Intel](https://github.com/YanChao001/serial-workbench/actions/runs/47270355952/artifacts/15813162356) · [完整门禁](https://github.com/YanChao001/serial-workbench/actions/runs/47270355952)

Windows x64 原生桌面还核对了授权共享会话上的系统文件选择器、快捷发送、高级选区及关闭时的草稿确认。Windows 同机 COM5 证据覆盖设备和会话两级授权、源端异常重启、只读诊断、实际配对浏览器与 LAN 的写入顺序。正式 CLI 批次通过两个隔离 Host 核对会话引用、原操作恢复和失败后的零写入。独立物理双机、USB 拔插及正式签名安装继续按各自条件验收。 [Windows 原生收据](https://github.com/YanChao001/serial-workbench/actions/runs/47270355952/artifacts/15810889424) · [交付 PR 与本机收据索引](https://github.com/YanChao001/serial-workbench/pull/208)

### LAN 签名分帧与独立定时发送

在当前目标准备已验证的 `SWB_NODE_RUNTIME_TEST_ROOT`，按签名 SDK 验收执行 `pnpm plugin-sdk:fixture`。用现有的 Host 客户端回归执行两个专项。

```sh
cargo test --locked -p serial-workbench-host --test client_parity native_node_dynamic_reference_framing_reads_real_session_and_preserves_ranges -- --ignored --test-threads=1 --nocapture
cargo test --locked -p serial-workbench-host --test client_parity native_node_dynamic_lan_repeat_remains_on_the_owner_while_caller_is_disconnected -- --ignored --test-threads=1 --nocapture
```

只读共享下，A 以 MCP 身份调用 B 本机已确认的签名分帧插件。B 的原始字节产生相同两帧和来源区间，文件引用属于 B 并经 Raw 读取。撤销共享后，旧引用读取被拒绝。

可操作共享下，A 发起由 B 的随包签名自动化接纳的独立定时发送，之后停止 B 的 LAN 监听。B 在断线期间完成三笔写入，逐笔核对终态并读回全部九字节。A 重新附着后查询原任务，核对输出中的三笔写入 ID 与 B 的 Raw 一致。按原请求上下文重试仍返回同一操作。Windows 本机两个用例已运行，四目标在已有签名 Node 动态验收步骤复验。

### COM5 实机封存录制与 LAN 回放

Windows 上已确认 COM5 为 TX/RX 短接回环并允许测试写入时，从仓库根目录运行。每次选用一个新的证据目录。

```powershell
$evidence = '.cache/lan-physical-replay-new'
New-Item -ItemType Directory -Path $evidence | Out-Null
$env:SWB_TEST_LAN_LOOPBACK_PORT = 'COM5'
$env:SWB_TEST_LAN_REPLAY_RECEIPT = Join-Path (Resolve-Path $evidence).Path 'host-replay-receipt.json'
cargo test --locked -p serial-workbench-host --lib paired_host_replays_physical_loopback_recording -- --ignored --test-threads=1 --nocapture
pnpm test:ui e2e/browser/lan-access.spec.ts e2e/browser/replay-layout.spec.ts --workers=1
```

B 从系统枚举中选择明示端口，按 115200 8N1、无流控打开，在源侧启动原始录制。A 经实际 TLS 分两次发送 `00 FF 52 58 0D 0A`，逐字节核对回环，等待录制写入后封存一次。对照在线 Raw、固定版本验证尾部、B 的本机回放与 A 的 LAN 回放，核对原始数据、TX 接纳范围、记录号、Host 与会话代次、方向和源端时间。继续检查单步、搜索、撤权，以及只授权追加后的新版本时旧读者仍不能读取。完成后关闭实际串口。测试保存初版 `host-replay-receipt.swbr` 和通过全部检查后写出的机读收据。

无头工作台使用两条路径实际读出的响应，沿用同样本字段配置，检查 6 帧数值、曲线及 CSV 一致。最后一帧的 `0D 0A` 要定位到实际覆盖 `[10, 12)` 的原录制记录，允许该区间由多个 RX 记录组成。本次单机串口回环保留 LAN-01 和 LOG-01 可复查的实机证据。物理双机、故障注入、异常退出恢复与正式安装按对应范围继续验收。

Windows 候选 `6592950` 通过 Host LAN 7 项、显式 COM5 实机 1 项、使用实机回放响应的无头 Chromium 16 项，复用 Virtual Echo 收据的同样本用例另行通过。实机样本产生 6 条记录，两次首条 RX 的源端时间相差 123 ms。Host 和浏览器机读收据的 SHA-256 分别为 `74cef2e543de95fa27b48827f848c257aa5f5c8b0131566616368abaf1d3c916` 与 `d3d35f42c2e49de2b498b4380a9fa69403434e8791547895617f1acab79d7dc4`。原始目录、收据与两条路径的图表位于 `.cache/lan-physical-replay/2a0a44c5/`。 [交付 PR #202](https://github.com/YanChao001/serial-workbench/pull/202)

### LAN MCP 断线恢复与串口回环

在仓库根目录用以下命令构建同源 Host、CLI 和 MCP，使用新证据目录运行生产协议上的双 Host 场景。

```powershell
cargo build --locked -p serial-workbench-host -p serial-workbench-cli -p serial-workbench-mcp
$bin = 'src-tauri/target/debug'
node e2e/lan-route.mjs "$bin/serial-workbench-host.exe" "$bin/serial-workbench-cli.exe" "$bin/serial-workbench-mcp.exe" .cache/lan-mcp-virtual
```

A 通过实际 MCP 进程写入 B，B 的本机活动和受限会话投影指向同一 actor、请求和操作。暂停 B 的监听以断开原链路，再在同一地址启用。保留同一 MCP 进程，查询原操作终态并以原请求号重复调用。相同内容返回原操作，冲突内容返回 `REQUEST_CONFLICT`。从写入确认后的 Raw 游标查询，检查额外原始事件为零。随后复验参数同步、撤销配对和 B 本机会话连续性。

Windows 已接线且明确允许 115200 8N1 的 TX/RX 短接回环时，可把证据目录改为新的目录并在末尾传入 `--serial-loopback COM5`。B 只打开明确指定的端口，使用 115200 8N1 且关闭流控。CLI 的 `00 41 0D 0A FF` 和 MCP 的 `5A` 必须逐字节回读。收据保存实际配置、原始事件、进程和二进制摘要。此场景使用一台电脑上的两个隔离 Host。

工作台无头场景运行 `pnpm test:ui e2e/browser/lan-access.spec.ts e2e/browser/host-unavailable.spec.ts e2e/browser/replay-layout.spec.ts --workers=1`。保持已选择的 MCP 跟随对象，断开并在离线期间产生一条新的会话活动。显式重试后定位到新活动及原会话，已有活动不再打开旧面板，观察行为不得提交设备操作。回本机后继续检查原工作区设置与草稿。完整物理双机、USB 拔插、跨平台及发行取证依各自范围继续。

Windows 候选 `6030b6f` 通过 Host LAN 7 项、MCP Rust 17 项及无头 Chromium 23 项。Virtual Echo 和 COM5 的进程测试均用实际 TLS，COM5 还确认两个隔离 Host 正常退出。收据 SHA-256 为 `c304dee5282c2cdeda94cdbc54a909b3a39cdfef33ecc45938fc5d875fe4e0a9`。本机日志和截图保存在 `.cache/lan-mcp-reconnect/`。 [交付 PR #201](https://github.com/YanChao001/serial-workbench/pull/201)

LAN 写入故障专项运行 `cargo test --locked -p serial-workbench-host --test session_tx lan_receipts::mcp_route -- --test-threads=1`。两份隔离 Host 通过实际 TLS 连接，A 以 MCP 客户端身份使用正常路由。B 的测试传输只接纳五字节中的两字节，分别返回部分写入和尾部结果未知。断开监听后以原地址重新连接，A 核对同一操作、已接纳区间 `[0, 2)` 和各自的未知区间。保留原接纳上下文重试时，B 在整个场景仅调用一次写入后端。

独立进程故障用例等 B 的写入已下发、范围仍未知时终止该测试进程。B 使用原配置重启后，A 查询到原操作为 `unknown`，保留 `[0, 5)`、原请求和调用者。旧 Host 代次的请求被拒绝，新实例零后端打开和零写入。两项场景均已在 Windows 本机运行，适用平台复验随 LAN-01 里程碑取证。

### LAN 慢读者的 Raw 缺口

运行 `cargo test --locked -p serial-workbench-host --test stream_budget small_raw_reader_can_deliver_exact_gap_after_zero_credit_backlog -- --exact`。订阅使用 64 KiB 队列与零初始授信，源端生成 24 组发送意图、终态回执和回显。恢复授信后，核对缺口、已发送记录和游标按源序号无重叠地覆盖原范围，RX 与 TX 缺失区间分别匹配源字节偏移。源端可读取全部记录，同一订阅仍可继续接收。读者内存与授信沿用原预算。

### LAN 文件发送

Windows Host 专项运行 `cargo test --locked -p serial-workbench-host --test session_tx lan_file_handoff -- --test-threads=1`。两端经实际 TLS 连接。只读配对、直接本机 IPC 和其他 Host 目标的上传均被拒绝。暂停或撤权前只存在临时上传时，后续分块和旧上传编号无法继续使用。有效连接封存五字节并发送区间 `[1, 4)`，B 的传输端只收到 `02 03 04`。写入接纳后断开 B 的监听，重连以原请求上下文查询到同一操作和三字节回执，未发生第二次写入。

Windows 桌面桥接运行 `cargo test --locked -p serial-workbench --lib desktop_lan_switch_uses_remote_business_and_local_management -- --test-threads=1`。A 的桌面原生服务读取 65,553 字节的本机文件，通过两个上传分块交接给 B。测试拒绝用另一窗口、另一连接代次或同一票据重领文件。B 的原操作终态为成功，Raw TX 逐字节等于来源文件的选定区间，未知字节为零。前端定向测试核对取消选择和会话切换后不提交。

Windows 里程碑复用原生双 Host 桌面场景。在 A 的已授权共享会话点击「发送文件」，先取消系统选择并核对 B 的接纳和未知字节计数，再通过同一选择器打开中文文件名的样本。B 的接纳数只增加样本字节数，A 读到回显，选择器回焦。该场景在隔离 Windows CI 中保存截图和回执。物理双机用同一入口复验实际串口。

Windows 上使用已明确授权的 TX/RX 短接端口，通过 `SWB_TEST_LAN_FILE_COM` 指定端口，再运行 `cargo test --locked -p serial-workbench --lib desktop_lan_file_approved_com_loopback -- --ignored --nocapture --test-threads=1`。两份独立 profile 经 TLS 连接，只有 B 打开串口。COM5（CH340）在 115200 8N1、无流控条件下，两次均接纳 513 字节并逐字节回读 513 字节，未知为零。来源文件 SHA-256 为 `c2525d534358baf2020a2560015aa2adbd23d94eeec6455c24092aafdd8cf1b5`。本机复查收据在 `.cache/lan-file-com5-20261204-085353/com5-receipt.json`，产品候选为 `74f8e0b`，收据同时保留测试源码和实际测试程序的摘要。M6 的独立物理双机与正式安装继续验收。

Windows 双 Host 还用 65,553 字节文件核对「传输选项」。预览从 A 的已选句柄读取，最长 16 字节，未接纳发送。B 按偏移 `37`、长度 `65497`、分块 `4096`、每秒 `512000` 字节和 `2` 毫秒分块间隔发送。Raw TX 逐字节等于选区，首笔回执保留原文件偏移并与第一个发送块一致，未知字节为零。前端用例覆盖修改范围和速率、换会话时释放票据。 候选 `43456119` 的无头预检复现了共享会话中源文件无法选择。修复后从生产工作台菜单打开共享会话的传输选项。无头夹具只替换原生命令，核对选区 HEX、一次发送请求及其偏移、长度和速率，并验证 Provider 继续隔离本机文件登记与可信脚本入口。隔离 Windows 场景安排系统选文件、预览未发送及实际选区回显，随四目标里程碑运行。 [已取消的四目标批次](https://github.com/YanChao001/serial-workbench/actions/runs/47243528732)

候选 `9d3f6242` 的 Windows 原生取证已观察到系统选择器发送后的回显，但 B 的会话指标漏计分块写入。Host 回归复现了回执已接纳 3 字节、未知 1 字节而会话接纳量仍为 0。修复后运行 `cargo test --locked -p serial-workbench-host --test file_transfer`，14 项通过。测试核对分块和普通发送累加、未知范围单列、速率计数与取消后的已知前缀。双 Host 桌面桥接额外检查 B 的计数增量等于传输回执。COM5 修复后再次逐字节回读 513 字节，会话接纳量增加 513，未知量增量为 0。本机复查日志为 `.cache/lan-milestone-ci-47246506731/com5-bridge-metrics.log`。原生窗口继续按相同增量断言复验。 [失败的 Windows 原生作业](https://github.com/YanChao001/serial-workbench/actions/runs/47246506731/job/144751019111) · [候选 PR #208](https://github.com/YanChao001/serial-workbench/pull/208)

候选 `cab42667` 的 Windows 原生场景核对了整文件回显和 B 端累计字节，随后高级面板因快捷发送只留有接纳回执而持续显示排队。上层继续按原操作 ID 读取至终态。定向回归覆盖关闭提交界面后保留观察，生产构建的无头工作台用例核对排队时禁用、终态后启用选源、选区预览阶段零新增发送及最终精确参数。Windows Rust 同批在 10 秒等待多块传输结束时超时。桌面桥复验改用与工作台相同的查询和 250 毫秒轮询，在资源竞争的运行器上保留 45 秒总限并输出最后观察到的进度，原始字节、偏移及未知量断言不变。 [Windows 原生失败](https://github.com/YanChao001/serial-workbench/actions/runs/47249522486/job/144774999686) · [Windows Rust 超时](https://github.com/YanChao001/serial-workbench/actions/runs/47249522486/job/144777657130)

候选 `d41349a4` 的 Windows 原生截图确认整文件已经完成，B 接纳 32 字节且未知为零。高级面板的选源仍禁用。用真实双 Host 查询确认配对客户端的目录缺少普通 `transfer.file`，同时当前共享会话的 `session.tx` 可用且授权通过。原生交接入口改用当前会话的发送授权；浏览器路径继续核对其独立交接所需的动作目录。回归先按真实目录缺项复现，然后核对拒绝时禁用、允许时可选文件与精确预览、提交前零写入。 [Windows 定向复验现场](https://github.com/YanChao001/serial-workbench/actions/runs/47258160144/artifacts/15805874542)

候选 `4a4f3f0d` 的 Windows 原生验收通过取消选择、32 字节整文件发送、选区预览以及 14 字节高级发送的回显和累计计数。测试随后在关闭面板时停在未保存设置的确认窗。验收脚本现显式放弃本次临时选项并继续，核对关闭后仍为同一共享会话、接纳计数与未知计数保持结算值。 [Windows 高级发送现场](https://github.com/YanChao001/serial-workbench/actions/runs/47260576280/artifacts/15806244255)

同机以 WLAN IPv4 和带作用域的 IPv6 分别连接两个隔离 Host。Host、CLI 和 MCP 的可执行文件摘要一致，B 使用 CH340 COM5 驱动 `4.0.2026.2`（wch.cn），按 115200 8N1 逐字节回读两条测试载荷。每种地址的断线前后各记录 32 次已附着的只读会话查询，保留本机 IPC、网络转发与 Host 处理的合计往返，以及按 1 毫秒墙钟粒度计算的偏移区间。两次均验证恢复原操作和重复请求不新增 Raw。本机收据在 `.cache/lan-milestone-ci-47258160144/com5-dual-stack-local-summary.json`。独立物理双机的链路 RTT、载荷一致性、时钟偏移误差及升级继续按 M6 取证。

### 本机接管

桌面人工接管在「活动」中选择 MCP 客户端，再接管当前串口。Host 定向用例用 `cargo test --locked -p serial-workbench-host --test control_state takeover` 核对排队、在途结算和无法确认的控制结果。`takeover_waits_for_the_selected_admission_but_not_another_serial_port` 检查接纳中的请求与其他串口并发。准备 `dist` 后运行 `cargo test --locked -p serial-workbench --lib desktop_takeover_revokes_the_selected_actor_and_keeps_the_session`，使用无窗口桌面桥和实际 Host 确认撤销范围、终态及原会话代次。真实窗口按桌面运行前提验收。

## 签名运行时与 SDK

**真实 Node 包：** 先按[资源准备](../resources/runtime/README.md)准备目标平台的正式资源根，用绝对路径设置 `SWB_NODE_RUNTIME_TEST_ROOT`；macOS 在构建前还须绑定同套 `SWB_NODE_RUNTIME_BUILD_IMAGE`。完整环境及执行顺序以[专项工作流](../.github/workflows/runtime-preflight.yml)为准。按影响从下列入口选用，默认 workspace 的 ignored 项不计通过：

```sh
cargo test --locked -p serial-workbench-host --test node_packages verified_backend_ -- --ignored --test-threads=1
cargo test --locked -p serial-workbench-host --lib native_node_ -- --ignored --test-threads=1 --nocapture
```

前者经签名包安装、确认、启用运行实际处理器；后者覆盖撤权与提交竞态、恢复、父子任务、worker 故障、结果访问与 Raw/Capture 连续性。macOS 另跑 `cargo test --locked -p serial-workbench-host --lib native_macos_ -- --ignored --test-threads=1` 核验监护和实际退出。逻辑时钟推进、取消 ACK 与 OS 进程退出是不同证据。

托管定向复测启用 `runtime_preflight` 并选择单一 `runtime_preflight_target`。`runtime_preflight_suite=host-ipc` 运行串口写入入队后的轮转、派生和 Raw 管道及 Host 与 Node 自动恢复。`macos-signature` 在所选 macOS 架构运行已复现失败的后台用例及原生安装布局与启动故障。默认 `all` 执行基础运行时检查。安装布局、Windows 安装器与更新、Linux／macOS 离线安装及 macOS 签名诊断各用独立 suite。`runtime_preflight` 与 `native_preflight` 互斥。里程碑仍用同一候选的完整四目标工作流验收。

任务 Raw 专项使用同一原生资源根。测试持续接收 Virtual 数据，在后端准备页后暂缓交付，并核对四个 Raw 名额用满时的控制回执、取消、内存释放与录制回放。

```sh
cargo test --locked -p serial-workbench-host --lib native_node_task_raw_lane -- --ignored --test-threads=1 --nocapture
```

任务派生专项使用签名包从实际 Raw 事件发布样本，检查字节范围、配置摘要、满额时控制和录制、两路分页、过期、撤权及取消后的名额释放。将 `SWB_TEST_CLI_BIN` 和 `SWB_TEST_MCP_BIN` 指向同源程序，可对照相同 Operation 的公开成功回包。需要保留签名 ZIP 与实际回包时，将 `SWB_TEST_DERIVED_EVIDENCE` 设为尚不存在的证据目录。仍按 T06 核验固定负载的延迟与峰值。

```sh
cargo test --locked -p serial-workbench-host --lib native_node_task_derived_lane -- --ignored --test-threads=1 --nocapture
```

**作者 SDK 与 CLI/MCP：** `pnpm plugin-sdk:fixture` 检查作者类型并编译示例。将 `SWB_TEST_NODE_SDK_FIXTURE` 指向 `.cache/plugin-sdk/examples/native-parity.js` 的绝对路径，`SWB_TEST_CLI_BIN` / `SWB_TEST_MCP_BIN` 指向同源两程序，再运行：

```sh
cargo test --locked -p serial-workbench-host --test client_parity native_node_dynamic_ -- --ignored --test-threads=1 --nocapture
```

这组通过官方 MCP SDK 和实际 CLI 检查公开目录、动作/查询、重放、结果读取与窄撤权，不替代 GUI、隔离视图或真实 MCP 产品客户端。

### 宿主市场目录与归档（FUT-07）

从仓库根运行 `cargo test --locked -p serial-workbench-host --test marketplace`。初始化 `marketplace/` 并将固定 Node 26.13.0 放到 `PATH` 后，用 `-- --include-ignored` 同时运行独立市场签发互通。测试使用隔离 Host 存储和临时目录，不需要公网服务。核对签名覆盖原始字节、目录身份与公钥、有效期、序号并发和重启后的回退拒绝。搜索核对兼容版本顺序、中文与全角检索、评分时间和公开讨论出处。

SDK 兼容验收在同一签名目录中列出 `"0.1"`、`"0.2"`、`"0.3"` 和未知兼容值。核对当前 Host 选择最新的兼容发行，以及 SDK 值变化或同代际升级新增具名执行资源后重新确认执行信任。隔离 HTTPS 验收下载 SDK 声明不符的归档、错误声明为 `"0.1"` 的固件首字节规则和目录错标为 `"0.2"` 的具名映像，确认拒绝时安装记录保持原样。再用声明相符的目录安装同一份归档。安装记录验收核对旧 Host 拒绝未来格式并保留原件。新版在移除最后一个需要格式 `"3"` 的包后恢复到相应的格式 `"2"` 或 `"1"`。

Windows x64 隔离对照使用 `ac4a65a1` 的 Host 和 CLI，以及两份一次性签名的测试包。两份归档分别声明 SDK `"0.2"` 和带首字节规则的历史 SDK `"0.1"`。新版经实际本机 IPC 安装后，修订从 12 增至 13，格式从 `"1"` 变为 `"2"`。旧版均返回 `FUTURE_FORMAT`，SQLite 安装字段及各自的全部包文件逐字节一致。新版卸载后，修订为 14，格式恢复 `"1"`。旧版重新读到原有 12 个包，初始安装内容及 101 个包文件保持原字节。隔离收据 `.cache/market-sdk-compatibility/downgrade-proof/compatibility-roundtrip-receipt.json` 记录新旧二进制和测试归档的摘要。约 32 MB 的历史双平台 esptool 测试包在旧调试 Host 达到 30 秒安装上限。正式目录及实际归档的安装耗时继续按发行专项核对。

SDK `"0.3"` 在 Windows x64 用同一独立 profile 逐次安装签名的 `"0.2"` 包和声明具名映像的 `"0.3"` 包，再逐个卸载。真实本机 IPC 写入格式 `"1"` → `"2"` → `"3"` → `"2"` → `"1"`，修订由 12 增至 16。新版重启可读格式 `"3"`。支持 SDK `"0.2"` 的旧 Host 重启后返回 `FUTURE_FORMAT` 并保留原件。两次卸载后旧版分别读回格式 `"2"` 和 `"1"`，正文和插件文件逐字节对照各自的原始状态。工具未启用。收据在 `.cache/linux-named-image/roundtrip/restart-proof-p0ilmxtl/receipt.json`。

下方 Windows 市场结果为早期候选证据，本机 `.cache/` 日志供原环境复查。当前软件状态查[四目标验收](#fut-07-software-acceptance)。 [早期交付 PR #126](https://github.com/YanChao001/serial-workbench/pull/126)

Windows 的归档用例核对来源未获认可及已撤销时拒绝、归档字节变化及清单版本不符时拒绝、同源相容升级继承启用和执行信任、扩张用途后要求重新确认。独立市场使用固定 Node 的五项检查也通过。Host 初次归档集成日志在 `.cache/host-marketplace/windows-host-upgrade.log`。

本机操作入口用 `market search`，配置方法见[宿主市场来源](./development.md#宿主市场来源)。Windows 的七项 `marketplace` 集成测试通过，其中实际 IPC 核对普通身份、缺失配置、HTTP URL 和将来配置格式的拒绝，签名目录核对两页评分投影与摘要变化。另有一项隔离 HTTPS 测试通过，覆盖临时 CA 信任链、未受信证书、分块响应、重定向、压缩及超额数据。用 `cargo test --locked -p serial-workbench-host --test marketplace_https market_https_checks_tls -- --ignored` 复验传输边界，机器上需有 OpenSSL 3 或将 `SWB_TEST_OPENSSL` 指向其绝对路径。日志在 `.cache/host-marketplace/https/windows-https-tests.log`。公开正式目录、独立原生桌面和跨平台发行继续验收。

同源 CLI 与 Host 在独立 profile 检查缺失配置、HTTP 来源、续页缺少摘要和选择 LAN 路由这四种调用，确认 JSON 错误及退出码。自有 Host 用 `host stop` 正常结束。带二进制摘要的收据在 `.cache/host-marketplace/https/cli-receipt.json`。

Windows 的联网安装用例在同一 Host 进程启用临时 CA，使用真实本机 IPC、回环 HTTPS 和签名 ZIP。普通身份和未经认可的来源均被拒绝。旧目录选择不触发 ZIP 请求。首次安装生成停用包，重试返回同一操作且仅下载一次。夹具批准并启用该包后，同源相容升级保留执行信任和启用状态。取消下载和撤销来源分别让服务端观察到连接关闭，两个失败路径均保留升级后的安装摘要和 revision 4。结果为 7 项市场集成和 2 项隔离 HTTPS 测试通过。日志在 `.cache/host-marketplace/install/windows-market-install.log`。

同源 CLI 冒烟取当前安装 revision 后提交独立操作。两个 CLI 进程复用保存的市场上下文和请求 ID，得到同一操作 ID。无市场配置的操作以 `MARKET_NOT_CONFIGURED` 结算，向已结算操作请求取消不改变终态。普通上下文、调用方提供的归档 URL 和对非市场操作的市场取消均被拒绝。隔离 Host 正常退出，候选二进制摘要与结果见 `.cache/host-marketplace/install/cli-install-receipt.json`。

Windows 无头工作台运行 `pnpm test:ui e2e/browser/plugins.spec.ts --workers=1`，10 项通过。1240 × 840 英文场景核对显式搜索、评分数量与时间、讨论 URL、分页摘要、公钥指纹、版本切换和准确安装回执。410 × 520 中文场景实测展开侧栏时的窄正文，收起后核对按钮可达。取消接纳时焦点移至等待状态，实际结算后在同一处读到取消终态，安装列表保持原值。无头场景使用受控 Native IPC，与隔离 HTTPS 集成共同取证。日志和宽窄画面在 `.cache/host-marketplace/workbench/`。正式目录、原生窗口和适用平台按阶段接续验收。

运行 `cargo test --locked -p serial-workbench-host --example stage_market_release`，按[整理市场发布候选](./development.md#整理市场发布候选)生成实际静态目录。Windows 8 项测试覆盖原样目录、签名、所有版本的归档、签名来源和清单、摘要不符、静态路径冲突、后续归档缺失时清理，以及过期前版的回退和同序号变更拒绝。独立 Node 签发工具使用临时目录密钥为实际 IO-15 ZIP 签发两个序号，候选工具保留原始索引、签名与归档字节，Node 搜索复核第二版摘要和包 ID。回环 HTTPS 用例读取候选工具生成的静态文件并经真实 Host 安装同一个 ZIP，之后运行 IO-15 收发闭环。日志及收据在 `.cache/host-marketplace/publication/`。正式目录仍需发行者签发，以及实际公开评分来源和 HTTPS 端点验收。

在 `main@35a21f15` 上复验时，8 项发布整理、7 项市场 Host、3 项真实 HTTPS、10 项固定 Node 和 17 项无头 Chromium 通过。真实 HTTPS 核对兼容升级、旧目录选择拒绝、取消和撤权后的下载连接关闭。IO-15 的测试归档 SHA-256 为 `834bed7081d941430fd66e09d97320ff216313cc11836fed2ece96cabbe106d2`。收发各 450 字节，独立接收端校验认证标签并恢复 `00 41 FF`。无效公钥及仅有查询权时均为零 TX。浏览器复验评分出处、版本选择、取消及预览失败时零发送。同源 CLI 在隔离 profile 核对同键回执、缺少市场来源的失败终态、取消后的终态保持及调用方提供 URL 时的拒绝，Host 正常结束。从 `.cache/host-marketplace/main-sync-evidence-path.txt` 定位带二进制摘要的收据、日志和宽窄窗截图。 [交付 PR #126](https://github.com/YanChao001/serial-workbench/pull/126)

在 `main@106b806b` 的 Windows x64 环境复验时，签名归档升级偶发在移动暂存目录时收到系统拒绝访问。当前 FUT-07 修复对短暂占用做限时重试，每次恢复目录守卫并复核身份，重新检查取消和授权后才允许原子移动。用 `cargo test --locked -p serial-workbench-host --lib node_packages::install::tests::windows_publish -- --test-threads=1` 验证占用解除后完成发布、重试前撤权时保留暂存目录。修复后两项目录回归、两项隔离 HTTPS 和连续 15 轮市场目录套件通过。本机收据在 `.cache/fut07-baseline/` 的 `windows-installer-origin-8-106b806b.log`、`windows-fix-windowsPublish.log`、`windows-fix-https.log` 与 `windows-fix-catalog-stress.log`。

里程碑的 `marketplace_e2e` 在四个隔离桌面用临时 HTTPS 目录和签名测试包。桌面检查评分和来源提示，显式认可发布者后安装首个版本，再搜索并升级第二个版本。宿主读回核对已验证来源、版本和归档摘要，独立回环对端核对两笔实际下载。收据为 `marketplace-desktop-receipt.json` 和 `signed-peer-receipt.json`，随原生桌面产物保留。公开发行端点与正式签发材料继续独立验收。

#### 四目标软件验收

<a name="fut-07-software-acceptance"></a>

候选 `80a3540c62f4d3d8d0c7b28d9c6dc2ab89e38c51` 的完整四目标 CI 通过。固定 Node 的独立签发、Host 市场目录、隔离 HTTPS 和发布整理在每个 Rust 目标分别通过 5、7、2 和 8 项。Windows 本机综合检查通过。 [交付 PR #216](https://github.com/YanChao001/serial-workbench/pull/216) · [四目标 CI](https://github.com/YanChao001/serial-workbench/actions/runs/47499400721)

原生桌面核对评分时间与讨论出处、发布者认可、签名包 `1.0.0` 的首次安装及 `1.1.0` 的相容升级。每个平台均从独立对端观察到两次实际归档请求。用各运行器签发目录中的 SHA-256 核对安装回执，ZIP 的平台标记由各运行器的归档库写入。

| 平台        | Host 收据                                                                                                                     | 原生桌面收据                                                                                                          |
| ----------- | ----------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| Windows x64 | [签发、目录、HTTPS 与发布整理](https://github.com/YanChao001/serial-workbench/actions/runs/47499400721/artifacts/15924693303) | [搜索、签名安装与升级](https://github.com/YanChao001/serial-workbench/actions/runs/47499400721/artifacts/15924507145) |
| Linux x64   | [签发、目录、HTTPS 与发布整理](https://github.com/YanChao001/serial-workbench/actions/runs/47499400721/artifacts/15924841474) | [搜索、签名安装与升级](https://github.com/YanChao001/serial-workbench/actions/runs/47499400721/artifacts/15924326743) |
| macOS arm64 | [签发、目录、HTTPS 与发布整理](https://github.com/YanChao001/serial-workbench/actions/runs/47499400721/artifacts/15924676804) | [搜索、签名安装与升级](https://github.com/YanChao001/serial-workbench/actions/runs/47499400721/artifacts/15924054538) |
| macOS Intel | [签发、目录、HTTPS 与发布整理](https://github.com/YanChao001/serial-workbench/actions/runs/47499400721/artifacts/15924279912) | [搜索、签名安装与升级](https://github.com/YanChao001/serial-workbench/actions/runs/47499400721/artifacts/15924377143) |

市场软件场景使用隔离 HTTPS、合成归档和测试签发材料，硬件验收不适用。正式发行需要公开目录身份、实际评分出处、正式签发和 HTTPS 端点。收到相应公开配置和签发归档后，按[整理市场发布候选](./development.md#整理市场发布候选)复核目录与归档的原始字节，再在正式端点复验搜索、安装和升级。

## 签名参考包

桌面 Rust 用例先运行 `pnpm build` 准备 dist。真实窗口使用[同源原生构建](#原生桌面)。

### 字符重映射（LINE-10）

在工作区菜单打开「字符重映射」。先接收含 CR、LF、CRLF 和 BS 的文本，再在发送区准备不同的文本草稿。分别改变接收和发送规则，切换方向时核对配置与输入保持各自归属。对照映射前后的转义文本，核对自定义替换、大小写、退格和错误定位。使用无设备的内置示例核对相同逻辑。二进制报文留在 Raw 和 HEX，预览选择最近可用的连续文本样本，报文边界和缺口两侧不拼接。

运行 `pnpm test src/features/workbench/character-remap.test.ts` 和 `pnpm test:ui e2e/browser/character-remap.spec.ts --workers=1`。无头测试分别检查宽窗英文与窄窗中文。按键移除规则后核对焦点，关闭时核对确认和返回菜单。预览前后比较原始 RX、发送草稿和 Host 写入计数。开启已订阅的静默会话，在第一批字节到来前应用 RX 规则。验证分块 CRLF 和退格、冻结期间收到新字节、恢复显示、返回同一原始 HEX 范围，以及 128 KiB 报文的尾部定位直接打开第 2 页。持住 Raw 重授权回执时核对映射内容立即移除。释放回执后撤销的旧规则仍停用。

在可写会话的文本发送区应用 TX 规则。确认应用时写入数仍为零。核对发送区原稿、最终字节数和点击发送后的请求，核对 HEX 模式暂时绕过规则、返回文本恢复、清除时焦点回到原稿。独立 Host 软件验收运行 `cargo test --locked -j 1 -p serial-workbench-host --test operation_visibility_host`，对照操作回执和受授权的 `operation.input`，复验原稿与最终字节不同、规则摘要校验及撤权。

本机软件整链路先运行 `pnpm build:web`，使用已验证的固定 Node 资源根 `SWB_NODE_RUNTIME_TEST_ROOT`、无头 Chromium 和独立输出目录 `SWB_TEST_MAPPED_CAPTURE_OUTPUT`。运行 `cargo test --locked -j 1 -p serial-workbench-host --test capture_api_host paired_browser_maps_signed_tcp_bytes_and_keeps_raw_recording_and_receipts -- --ignored --test-threads=1`。配对浏览器在首方签名 TCP 窗口连接独立回环对端。核对界面映射、原始 HEX、对端字节、独立 Raw 查询、授权的原稿规则、录制封存和正式回放。CI 的日志、截图和两份验证收据留在运行器临时目录。

异常写入用同一已验证固定 Node 运行时。先运行 `pnpm plugin-sdk:fixture`，再运行 `cargo test --locked -j 1 -p serial-workbench-host --test client_parity native_node_dynamic_transport_preserves_mapped_tx_on_partial_and_unknown_writes -- --ignored --test-threads=1`。签名 TCP 夹具为映射的 CRLF 只递送第一个字节，为下一条消息递送完整字节后丢弃写入确认。逐项核对实际对端字节、Host 结算、原稿、Raw 意图、封存录制和同请求号重读。发送详情回归覆盖非零 TX 偏移、超出 JavaScript 安全整数的偏移，以及部分接纳、结果未知和后端未接纳字节各自的文案。

候选 `20c78f65` 的生产 Chromium 五项字符映射用例通过。Windows Host 通过原稿授权及撤权、部分写入和结果未知用例。签名 TCP 对端分别收到 `0D` 和 `510D0A`，与 Raw 和封存数据一致，同键回查保持原操作。Windows 和 Linux 的真实配对归档复核了两条原始 RX、独立对端字节、写入区间 `[0,8)`、原稿和录制。 [浏览器作业](https://github.com/YanChao001/serial-workbench/actions/runs/48914613083/job/150439870380) · [Windows Host 作业](https://github.com/YanChao001/serial-workbench/actions/runs/48914613083/job/150442017692) · [Windows 归档](https://github.com/YanChao001/serial-workbench/actions/runs/48914613083/artifacts/16593420136) · [Linux 归档](https://github.com/YanChao001/serial-workbench/actions/runs/48914613083/artifacts/16592706873)

再通过应用规则的入口启动独立串口对端完成实机验收。比较 RX 映射显示和同段原始录制，核对缺口、分片、撤权及视图切换。比较发送前预览、独立对端实际收到的字节、Raw TX、写入回执和受授权的原稿及变换记录。分别复验空结果、不可编码、超限、取消、部分写入和场景切换，协议字节与 HEX 发送继续按其原有入口发送。

### 不可信终端序列（SEC-08）

实时与历史记录都沿用工作台的 ANSI 和 HEX 入口。夹具使用合成字节，在正常窗口和窄窗口核对显示、滚动范围、可见焦点与原始内容。实时 OSC 8 只在用户主动激活后通过宿主 HTTP(S) 策略。相同记录出现在录制标签和回放时保留文字与颜色，终端链接列表和链接激活动作都关闭。查看录制的 HEX 或原始字节时，控制指令仍可按数据读取。

检查终端收包期间原生或浏览器剪贴板、外链、文件保存和发送都没有新增调用。显式保存彩色快照时只写渲染文字与 SGR 颜色，显式复制继续复用已有剪贴板授权。窗口宽窄验证沿用现有工作台布局与控件，历史标签保持原展示位置。

```sh
pnpm test:ui e2e/browser/ansi-interactions.spec.ts e2e/browser/ansi-screen.spec.ts e2e/browser/capture-tail.spec.ts e2e/browser/replay-layout.spec.ts --workers=1
```

本机无头 Chromium 的 24 项用例通过，包含 420×640 的录制尾部和 1240×760 的录制回放。覆盖生产界面和宿主动作的测试接线。四目标候选、实际 WebView 外链和剪贴板及正式安装另按适用环境复验。 [桌面边界](./testing.md#桌面边界)

### 无头批次与退出契约（AUTO-11／AUTO-17）

使用真实 CLI 和独立 Host 检查附着、离线与多步骤执行。附着用已有 Host，对照设备列表、Virtual Echo 打开及最终发送回执。重放相同请求上下文及请求 ID，核对同一操作。检查拒绝授权、Host 目标不匹配和目录空闲时的纯附着行为。批次期限用长任务区分接纳与终态，并按原上下文恢复查询。Unix 用例向批次自己的 CLI 子进程发送终止信号，核对取消回执和后续真实终态。

离线第一次运行针对已被 Host 占用的 profile，确认拒绝且原 Host 继续运行。关闭原测试 Host 后，使用已核准的 profile 运行同套 Host 可执行文件。检查真实终态、实际独立进程退出及 profile 仍可访问。

```sh
cargo build --locked -p serial-workbench-cli -p serial-workbench-host --bins
cargo test --locked -p serial-workbench-cli --test commands headless_ -- --test-threads=1
cargo test --locked -p serial-workbench-cli --test commands headless_offline_ -- --ignored --test-threads=1
```

离线用例的 `SWB_TEST_HEADLESS_HOST_BIN` 指向同次构建的独立 Host 可执行文件。现场串口、四目标门禁和正式离线包按各自环境验收。

组合验收使用真实 CLI 在同一批次开始录制搜索、执行控制查询并继续第二页。核对 64 和 6 个命中及原始字节边界，再用第二个批次请求原游标，确认该游标仍归属第一条 Raw 通道。将 `SWB_TEST_CLI_BIN` 指向同源 CLI，运行 `cargo test --locked -p serial-workbench-host --test capture_api_host cli_batch_replay_search_ -- --ignored --test-threads=1`。

### 终端参考包验收

「串口监听」通过公开 SDK 提供所选串口的只读收发视图。以同一候选的桌面、Host、CLI 和 MCP 在独立 profile 验收，真实窗口遵守[桌面边界](./testing.md#桌面边界)。收据记录包摘要、Host、会话代次和 Virtual 输入的字节范围及摘要。

终端源码位于 [SDK 示例](../packages/plugin-sdk/examples/reference-terminal/)。先运行 `pnpm plugin-sdk:fixture`。签名工具读取单独准备的 32 字节 Ed25519 测试种子，输出 ZIP 和一行包含包摘要、来源 ID 和公钥的 JSON。保存 stdout 作为本轮签名收据，公钥用该收据核对。

已交付的签名参考包变更后递增版本，用原来源签发。验收包内修复时从上一版已安装状态升级，核对启用、执行信任和新的界面表现。

```sh
cargo run --locked -p serial-workbench-host --example sign_reference_terminal -- .cache/plugin-sdk/examples/reference-terminal/main.js <测试种子文件> <新ZIP绝对路径> terminal-reference local-acceptance
```

按[真实 Node 包](#签名运行时与-sdk)准备 `SWB_NODE_RUNTIME_TEST_ROOT`，将 `SWB_TEST_SIGNED_TERMINAL_RECEIPT` 设为签名收据的绝对路径。无头桥接测试使用文件选择夹具，覆盖实际管理事务、精确 Virtual 会话上的视图资源与 Raw reader、撤权和重新激活。测试关闭 reader 后继续录制，重开读取留存数据，并回放已完成的录制核对关闭前、中、后的 RX 字节与会话代次。嵌入式 Host 场景暂缓视图确认，用正常 Virtual Echo 输入验证缺口与后续数据，再核对协议上限的 TX 意图完整到达。Host 分段测试检查后段同长度篡改。无头 Chromium 测试载入实际壳脚本和 SDK 终端包，检查 sandbox 端口、确认序号、缺口提示、恢复后的内容、设备文字安全和 iframe 重载。原生窗口、实际产品客户端及平台差异按下面的场景验收。

将 `SWB_TEST_CLI_BIN` 和 `SWB_TEST_MCP_BIN` 指向同源的两个程序。无头桥接用例会在同一 Host 上对照桌面 reader、实际 CLI 和官方 MCP SDK 读到的会话数据与录制结果，再撤销 MCP 对该会话和录制的读取授权，复核 CLI 仍可读取。两个变量均缺失时日志会记录跳过这部分用例，四目标里程碑 CI 提供两个程序。

同时将 `SWB_TEST_TERMINAL_HOST_BIN` 指向按[发行资源布局](./contracts/runtime-distribution.md#安装布局与启动)准备、能自行定位固定 Node 的同源正式 Host 程序。正式进程用例在独立 profile 和无关工作目录启动该二进制，进程环境去掉 PATH，核对已持有的 Host PID 和实际 Node PID。签名终端共用管理、视图、录制和三入口断言，最后由实际 CLI 停止 Host 并等待真实退出。仅复跑嵌入式 Host 时，可用全名 `native_reference_terminal_install_enable_and_revoke_through_desktop_bridge` 选择用例。

```sh
pnpm build
cargo build --locked -p serial-workbench-cli -p serial-workbench-mcp --bins
cargo test --locked -p serial-workbench-host --lib pages_retain_the_verified_digest
cargo test --locked -p serial-workbench --lib native_reference_terminal_ -- --ignored --test-threads=1 --nocapture
pnpm test:ui e2e/browser/plugin-view.spec.ts
```

要在同一正式 Host 上加跑 Claude Code MCP 客户端验收，将 `SWB_TEST_CLAUDE_CODE_BIN` 设为已安装程序的绝对路径，将 `SWB_TEST_TERMINAL_PRODUCT_OUTPUT` 指向本轮新建的空目录，然后只运行 `native_reference_terminal_uses_installed_runtime_through_formal_host`。Windows 若需要指定 Git Bash，请设置 `CLAUDE_CODE_GIT_BASH_PATH`。用例给实际 stdio 适配器授予同一 Virtual 会话及录制输出的精确读取权，通过客户端发现并调用签名动作，核对完成录制的引用和正文。撤销授权后用同一身份重新连接，检查目录和原引用。客户端使用临时配置及本地预设模型响应，记录目录保留客户端事件和授权前后的调用。

在独立桌面或已约定的前台时段，保持 `SWB_TEST_SIGNED_TERMINAL_RECEIPT` 指向本轮签名收据并运行 `pnpm test:e2e --interactive --terminal-manual --skip-build`。runner 核对已准备固定 Node 的构建，启动独立 Host 和桌面程序，并输出 `terminal-inputs.json`。从该文件复制来源 ID、密钥 ID 和公钥十六进制，使用实际文件对话框选择其中的 ZIP 和录制路径。在无其他输入的 Virtual Echo 会话中依次发送 `writes` 中的三个 HEX 值，分别在关窗前、关窗期间和重开后发送，关闭发送区的额外行尾。完成录制、停用和撤权步骤后退出应用。runner 等待本轮 Host 停止，再按本轮 Host 及实例代次回放核对完整录制、同一会话和全部 69 字节。窗口焦点、显示、语言、主题、缩放及隔离观察另记录在同一 `artifacts/e2e/signed-terminal-*` 目录。

四目标独立桌面通过 `pnpm test:e2e --interactive --terminal-automated --skip-build` 执行签名场景。`pnpm e2e:build --with-node-runtime` 在同一次 Cargo 构建准备桌面、伴随程序、签名工具和录制核对工具。runner 校验收据中的工具路径和摘要，再在 Host 退出后运行预编译的录制核对工具。场景使用真实主窗、Host 和独立 Wry 渲染器。从主窗安装并显式授权，录制期间通过实际 CLI 追加读取权，核对关闭和重开中的 Raw 确认位置、累计 RX 字节、撤权停止及最终回放。

Windows 四目标桌面作业和 Windows 原生预检各用真实系统对话框执行一次完整签名场景。先构建并自检一次辅助程序，WebDriver 在打开和保存时调用同一个程序。它只操作该次启动的应用 PID 所拥有的前台对话框，确认文件名控件持有键盘焦点后由系统键盘输入路径，读回核对再按 Enter。随后按 Host 实际登记的目标路径验证开始录制。打开和保存分别记录原生窗口句柄、所属应用、输入方式、提交路径和焦点返回。证据为 `native-picker-open.json`、`native-picker-save.json` 和同一次原生场景日志。Linux 与 macOS 的自动化使用文件选择夹具，其他原生桌面观察按阶段出口验收。

同一次 Windows 签名场景用系统键盘输入 `Ctrl+=` 和 `Ctrl+0`，从真实 WebView2 controller 观察前台主窗和插件窗各自的放大与恢复。插件窗口在确认回读录制期间的输入后保留放大前后的原生截图。仅复验签名场景时，在[手动 CI](../.github/workflows/ci.yml)设置 `native_preflight=true`、Windows x64 目标和 `desktop_e2e=false`。四目标里程碑继续执行基础桌面用例和参考包场景。

验收撤权后重新信任并启用同一个签名包。从恢复的目录入口新开视图，核对桌面连接的 generation 未变化、旧视图已关闭、新视图确认了关窗前后的完整 RX。Windows 还通过桌面控件把英语深色切换为中文浅色，待新视图确认读取后保存原生截图，和先前的英语深色截图一起核对。

需要从桌面核对录制正文时，用本地用户控制入口给桌面身份授予所选输出引用的 `content.read`。验证录制期间追加权限时，先开始录制，再提交这项授权。随后发送已知字节，停止录制并回放核对。Host 定向用例使用 `cargo test --locked -p serial-workbench-host --test capture_api_host`。同组还覆盖源读取或目标写入撤销后空闲录制的真实终态。

1. 在桌面插件页打开「管理来源」，认可测试来源。点击「安装插件」，选择来源和文件。核对列表显示插件名称、版本和「等待授权」，展开行核对签名来源。归档摘要通过 Host 回执核对。用普通 MCP 身份检查目录，再用正确的包摘要和当前 revision 请求确认执行信任。应观察到目录隐藏该动作、请求被拒绝，信任记录和 revision 保持原值。随后由本地用户确认同一份包并显式启用。
2. 用同一 Virtual 会话录制已知输入。为核对结果，给验收身份单独授予所选录制输出的 `content.read`。打开只读终端的隔离 iframe，关页后继续输入，再重开视图。核对录制覆盖关页前、中、后的字节及顺序，旧视图订阅已释放，新视图按快照与游标接续。慢读者或游标过期时应显示缺口或从可用录制补读，核对恢复区间，不能用屏幕最后一行推断录制完整。
3. 给三个入口的测试身份授予相同的目标读取范围，对照同一源、会话代次和字节区间的可见结果。选一个身份读取录制的结果引用，确认可读后撤销其内容权限。再次读取原区间和该引用，正文均应被拒绝，其余获准读者仍可读取。验证有副作用的动作时，用一次接纳的回执观察终态，独立调用分别核对接纳和实际执行次数。

保留同一桌面连接复查执行信任撤销及重新启用。签名终端桥接用例逐次对照实际 Host 目录可见性和传给窗口的目录变更通知。`pnpm exec vitest run src/providers/host-controller.test.ts` 同时检查旧连接通知和晚到目录页。

`pnpm test:ui e2e/browser/plugins.spec.ts e2e/browser/smoke.spec.ts` 通过受控桌面 IPC 检查安装页、按名称和版本识别插件、来源、信任后显式启用及失败提示。用例检查界面中的权限说明和实际意图携带的原包摘要，覆盖暗色和中文窄窗口。原生文件对话框和实际窗口仍用前述独立或前台环境验收。

### 图表参考包后台采样

先按终端参考包步骤运行 `pnpm build` 并构建同源 CLI 和 MCP，再执行 `pnpm plugin-sdk:fixture`。图表后台编译为单个入口，签名归档从该文件读取 `dist/main.mjs`。复用独立的 32 字节 Ed25519 测试种子和已准备的固定 Node。将签名 stdout 保存为收据，并把 `SWB_TEST_SIGNED_CHART_RECEIPT` 设为其绝对路径。`SWB_TEST_CLI_BIN` 和 `SWB_TEST_MCP_BIN` 分别指向同源 CLI 和 MCP 程序。

```sh
cargo run --locked -p serial-workbench-host --example sign_reference_chart -- .cache/plugin-sdk/examples/reference-chart/main.js <测试种子文件> <新ZIP绝对路径> chart-reference local-acceptance
cargo test --locked -p serial-workbench --lib native_chart_samples_exact_rx_from_the_signed_reference_package -- --ignored --test-threads=1 --nocapture
node --test scripts/reference-chart.test.mjs
pnpm test:ui e2e/browser/plugin-view.spec.ts e2e/browser/chart-view.spec.ts
```

在独立 Virtual Echo 会话安装签名包，确认执行信任后启用。核对签名清单的解析器通过 Host 目录可发现，跨 RX 事件拼成的样本携带实际事件游标与原始字节区间。CLI 和实际 stdio MCP 对照桌面桥的分页结果。验证普通身份的会话授权边界及撤销执行信任后的目录撤回。超长输入失败时保留原始输入和此前样本，用受控 SDK 输入验证未完成记录不会跨缺口发布。

桌面桥接用例在生产 Operation 运行中开启图表。首个样本发布前视图保持等待，输入两个完整样本后先读取这两项，再发送最后一段并经同一视图读完。重开后对照留存页，撤销执行信任后复查读页。用例还经真实 MCP 发起离屏 SVG、PNG 和 CSV 导出，核对同一结果引用的字节与桌面保存的文件一致。CSV 列出样本序号、十进制电压及确切会话的事件和字节区间。PNG 为 640 × 360，验证文件签名、分块校验、刻度及与 SVG 对应的采样像素。无头 Chromium 用实际壳和图表脚本验证 iframe 隔离、留存缺口、曲线与样本值。

实际图表窗口可在[手动 CI](../.github/workflows/ci.yml)选择 `native_preflight=true`、目标和 `native_preflight_chart=true`。独立桌面上经插件页安装签名包，开窗后切回工作台发送一组电压。第一个样本获实际隔离 iframe 确认后关闭图表，再发送两个样本。回到插件页分别选择「另存为 SVG…」「另存为 CSV…」和「另存为 PNG…」，核对曲线坐标、CSV 样本与范围、PNG 画面和三个文件的摘要。Windows CI 通过实际系统保存对话框选择目标并记录焦点返回，其他平台由夹具提供目标。重开图表并核对同一任务的三项样本。随后让 runner 停止并重启持有的 Host，核对新进程和代次，以及重开的原生窗口随旧连接关闭。SVG、收据与原始日志保存在 `artifacts/e2e/signed-chart-*`。需验收图表的完整四目标候选设置 `desktop_chart=true`，Windows 桌面作业共用一套构建和固定 Node，并执行签名终端及图表场景。

### 自动化参考包后台应答

先按终端参考包步骤运行 `pnpm build` 并构建同源 CLI 和 MCP，再执行 `pnpm plugin-sdk:fixture`。复用独立的 32 字节 Ed25519 测试种子和已准备的固定 Node。把签名 stdout 保存为收据，将 `SWB_TEST_SIGNED_AUTOMATION_RECEIPT` 设为其绝对路径。`SWB_TEST_CLI_BIN` 和 `SWB_TEST_MCP_BIN` 分别指向同源 CLI 和 MCP 程序。

```sh
cargo run --locked -p serial-workbench-host --example sign_reference_automation -- .cache/plugin-sdk/examples/reference-automation/main.js <测试种子文件> <新ZIP绝对路径> automation-reference local-acceptance
cargo test --locked -p serial-workbench --lib native_automation_uses_exact_responses_and_keeps_capture_running -- --ignored --nocapture
```

用例在 Virtual Echo 会话核对两次应答和 RX 范围，再验证应答不符、收到前缀后超时、迟到应答和等待应答时取消。测试暂停一条设备回显，在观察到原始写入回执且越过配置的应答期限后放行。同一 Host 时钟核对实际到达时间，原请求仍结算为超时，迟到证据指回该请求和原始字节区间，后续步骤不执行。两条用例均从独立 MCP 身份送入竞争写入，检查原始流中的排队意图及租约结算后的实际发送。停止录制后逐字节核对 55 字节。真实 MCP 程序在同一会话另执行一步，CLI 读取同一结果引用并核对正文。撤销 MCP 的会话读取权限后复查结果读取工具和 CLI 的独立读取权。

`node --test scripts/node-backend-cancellation.test.mjs` 向实际 Node bootstrap 先发送带 `CANCELLED` 的 Raw 回执，并验证任务在收到取消控制帧之前已报告取消。真实 Host 中的授权复核、父动作终态和录制连续性仍由原生用例验证。

长脚本用同一签名包与运行时执行 `cargo test --locked -p serial-workbench --lib native_automation_long_script_survives_caller_disconnect_and_settles_workers -- --ignored --nocapture`。实际 MCP 以独立模式接纳六轮脚本，关停发起进程后观察任务进度继续推进，重新连接后通过 MCP 和 CLI 读回同一结果。第二次运行在观察到首轮完成且 worker 仍存活时提交取消，分别核对接纳与终态、未提交后续子项、worker 实际退出以及录制的原始字节和会话代次。

完整四目标 CI 的原生 runtime 验收步骤使用每个目标实际安装布局，构建、签名并运行终端、图表、自动化和 MDF4 四个参考包的无窗口用例。产物分别保留在 `artifacts/reference-terminal`、`artifacts/reference-chart`、`artifacts/reference-automation` 和 `artifacts/reference-mdf4`。各平台的原生窗口和实际离线安装遵循阶段出口另行验收。

### 命令序列（IO-10）

自动化参考包提供 `swb.reference.automation.sequence`。已授权的调用者传入所选会话、UTF-8 JSON 文档字符串 `definition` 和当前 Raw 游标 `startEventSeq`。用 `stream.cursor` 为同一 Host 会话代次取快照，提交其 `cursor.position + 1`。可用 `pnpm plugin-sdk:fixture` 构建当前参考包，然后按本页的签名参考场景安装和授权。发送目录、鉴权和取消使用普通 Host 动作入口。

```json
{
  "version": 1,
  "variables": { "channel": "01" },
  "steps": [
    {
      "kind": "send",
      "hex": "AA ${channel}",
      "expect": { "hex": "4F 4B", "timeoutMs": 200 }
    },
    {
      "kind": "repeat",
      "count": 2,
      "steps": [
        { "kind": "delay", "milliseconds": 20 },
        { "kind": "send", "hex": "50" }
      ]
    },
    {
      "kind": "if",
      "variable": "channel",
      "equals": "01",
      "then": [{ "kind": "send", "hex": "BB" }]
    }
  ]
}
```

预校验覆盖所有分支、变量、HEX 和最坏执行路径。`onMatch` 是匹配当前应答后执行的可选步骤组。`onTimeout` 是终止前可选的无应答补救组。该组最多执行明确配置的发送和等待，任务保留超时结果，避免后续匹配被旧应答触发。错误应答、源事件断档、配置变化和部分写入结束任务。应答结果保留本轮 TX 操作 ID、定义位置及匹配字节的 Raw 区间。等待和执行后续分支时，前一轮事务租约已释放。

用 `node --test scripts/command-sequence.test.mjs` 核对循环顺序、匹配与超时分支、无写入拒绝、未确认写入和取消。签名后台用例 `native_automation_uses_exact_responses_and_keeps_capture_running` 还直接调用当前序列动作，核对两次匹配应答的源区间、实际 TX 终态，以及超时补救后停止后续步骤。独立对端分别提供匹配、超时、错误及分段应答，将发送日志与每次 TX 回执和源字节范围对照。在工作区菜单打开「命令序列」，载入示例或打开已有 UTF-8 JSON。检查目标会话、展开的发送字节、延时和匹配或超时分支，另存时核对版本与内容。点击运行后核对当前 Raw 游标、独立任务和回执中的接收区间。关闭并重开面板后，可以从原任务继续观察或停止。`pnpm test:ui e2e/browser/command-sequence.spec.ts e2e/browser/repeat-send.spec.ts --workers 1` 覆盖文件、预览、显式启动、最新游标、拒权和实际取消。取消选文件或导入错误保留编辑中的定义。桌面保存等待真实写盘回执，浏览器按钮只发起下载。任务状态查询失败后可重查或请求停止，错误 Raw 作用域在提交前被拒绝。

首方 `swb.builtin.automation` 自 0.1.1 起在同一包登记 `swb.builtin.automation.sequence` 和定时发送。`node --test scripts/product-automation.test.mjs scripts/components-build.test.mjs` 核对当前锁定归档和组件描述。四目标的 `native_node_bundled_protocol_registers_on_first_start_and_restart` 验证首启、重启、写权限拒绝、两轮 Virtual Echo 与延时，`node_packages::product::tests` 核对 0.1.0 升级时启用、停用和卸载状态。正式签名包在独立环境断网安装后，复验动作登记、工作台入口和上述对端场景。

### 响应匹配与重试（IO-16）

通用入口在工作区的「命令序列」。步骤 `expect` 中配置应答 HEX 与 `timeoutMs`，省略 `retry` 时只发送一次。显式重试最多三次，每次提供不同的请求 `hex` 与可区分的预期应答 `expectHex`。只有一次完整写入确认、连续 Raw 证据以及无应答超时均成立时才尝试下一帧。迟到应答、应答前缀、交错写入、Raw 缺口以及任何未知写入范围均应停止自动发送。Modbus 工作台的重试入口仅接受单播读取。

签名自动化专项配置发送 `53`、期待 `A4`，让对端静默，再配置一次发送 `54` 并回复 `A5`。核对两次不同的 TX 操作标识、对端实际发送顺序、首次超时、第二次匹配及来源区间。关闭重试时核对首次超时后零补发。重连场景等待首笔 `55` 的 Raw TX 确认，再制造读端断线并重新打开同一设备。同一会话 ID 的新代次收到迟到字节 `A6`，旧任务结束且对端未接收重试帧 `56`。通过公开 `operation.get` 按原操作 ID 取回与原始事件相同的 TX 回执，并核对操作仍归属旧任务树。

运行 `node --test scripts/command-sequence.test.mjs scripts/modbus-transaction.test.mjs scripts/product-automation.test.mjs`，并用命令序列的无头 Chromium 检查逐次预览、定义错误和结果。用固定 Node 运行 `native_node_bundled_protocol_registers_on_first_start_and_restart` 核对签名包的实际重试和显式重开；`device_runtime` 中的 `reconnect_after_settled_disconnect_uses_same_session_new_epoch_and_does_not_replay_tx` 另核对自动重连。实机需要可独立控制应答与断线的物理串口对端，按相同字节和时序对照设备接收记录与 Host 回执。正式签名候选可用后，在独立环境断网安装并复验随包动作登记、工作台入口和重连。 [签名重试交付](https://github.com/YanChao001/serial-workbench/pull/73) · [历史四目标门禁](https://github.com/YanChao001/serial-workbench/actions/runs/45410295894)

### 自动应答（PROTO-14）

在「规则触发」载入自动应答示例。当前会话确实位于帧边界时，保留 `startAtBoundary: true`。规则使用 `{ "kind": "hex", "hex": "50 49 4E 47" }` 匹配完整请求，并通过 `effect` 的 `bytesBase64` 指定应答。`responseDelayMs` 接受 0–10,000 的整数毫秒，省略时为 0。预览核对请求 `50 49 4E 47`、应答 `50 4F 4E 47` 和 250 毫秒延时。正则或字段条件也可使用相同的延时发送效果。

武装后先发一个等长的不匹配帧，再把匹配请求分成两段注入。核对单次武装仅回复一次，保存匹配原始字节范围和应答写入回执。等待延时期间的手工发送可以完成，实际应答以同一事务租约完整发送。另在等待中取消、造成原始缺口或改变线路配置，核对零应答且无残留租约。新一次武装使用新游标。

用产品固定 Node 运行 `node --test scripts/rule-condition.test.mjs scripts/rule-trigger.test.mjs scripts/product-automation.test.mjs`，核对对齐、限值、取消和重新验权。运行 `pnpm test:ui e2e/browser/rule-trigger.spec.ts --workers=1` 检查宽窄界面、定义错误和提交参数。隔离 Host 的签名包首启与重启测试使用独立虚拟对端，核对真实 RX/TX 及并发手工发送的顺序。物理串口和正式发行另行验收。

### 规则触发（AUTO-07）

工具窗先列目标会话，再给规则编辑器。定义错误紧随编辑器，成功验证后在操作按钮前展示条件、效果和时限。载入、保存、武装与停止共用工具窗小尺寸。宽窗按钮并排，窄窗自然换行。接纳、武装、取消与结果放在独立状态区，长操作标识和通知消息在区内换行。显式武装时将初始状态带入可见范围，键盘焦点留在原来的控件。命令效果使用当前 Host 目录的动作类型和目标。在宽窄窗都把未登记、不能从会话执行或应改用专用效果的提示紧贴定义字段。错误沿用主题语义色和现有字号，自然换行并关联键盘焦点。在可用命令点击武装后，沿用下方任务状态区反馈当前授权结果。编辑和保存仍可继续，窄窗按钮依旧按空间换行。

```text
宽窗                                  窄窗
目标会话                              目标会话
[规则定义编辑器]                      [规则定义编辑器]
定义或动作目标反馈                    定义或动作目标反馈
条件、效果和时限                      条件、效果和时限
[载入示例] [保存] [武装] [停止]         [载入示例] [保存]
任务状态与来源                        [武装] [停止]
                                      任务状态与来源
```

在工作台菜单打开「规则触发」，明确选择当前可写会话并检查规则条件、效果和观察时限。载入示例后点击「武装规则」，待收到 Host 武装进度，再由对端分块发送包含 `ALARM` 的 UTF-8 行。首个换行用于同步边界。核对通知内容、原会话代次和准确的接收字节区间。定长字段规则从明确对齐的空闲位置武装，分别用正确校验、错误校验、源断档、配置变化和会话关闭验证派发范围。

用相同条件在两个客户端同时武装，核对唯一的活动监听和重复武装的 `already_armed` 结果。分别验证串口效果的确认写入、取消与租约释放，以及向同会话已授权插件转交写库或命令动作的真实结果。切换或撤销客户端权限后，确认后续动作按最新授权拒绝。正式发行环境另核对插件安装登记和 0.1.3 升级。

分别在权限预检和 Host 接纳回执期间停止。预检中止后没有派发请求，已派发时等待确切的操作标识再申请取消。关闭面板后切到设置，等候通知并重开面板核对来源。再验证任务结果早于接纳回执到达，以及关闭面板时已发起的取消继续结算。

定向软件验证使用 `node --test scripts/rule-condition.test.mjs scripts/rule-trigger.test.mjs scripts/product-automation.test.mjs` 和 `pnpm test:ui e2e/browser/rule-trigger.spec.ts --workers=1`。隔离原生环境沿用随包自动化首次登记与重启专项，真实设备与发行分别收集独立证据。

带固定 Node 布局的生产 Host 使用本章的 `e2e/paired-browser.mjs`。在配对浏览器武装规则后关闭面板，确认放弃未保存的定义。向 Virtual Echo 发送带起始换行的 `RULE:BENCH` 行，重开面板查看同一任务和命令序列回执。用 CLI 核对两个操作的共同根、会话代次、规则命中的 11 字节来源，以及序列一次写出并匹配的 `RULE:ACK`。将 `workspace.save` 设为规则效果，核对 420 像素宽窗提示目标不支持，武装按钮不可用，WebSocket 没有发送该规则，工作区内容和修订保持一致。浏览器夹具还验证未登记和保留动作的提示、精确会话参数的 Host 预检、拒权后保留草稿，以及修正定义时清除旧反馈。`receipt.json` 的 `ruleCommand` 保留配对证据。单独的写库插件、实机对端和发行安装仍按本项验收。

### 连接时序编排（CONN-10）

在未连接串口的参数窗打开「连接时序」。核对设备与配置，编辑连接前等待和连接后的线路、延时、发送、就绪步骤。用错误的 HEX 和被硬件流控占用的线路检查确认不可用。添加步骤后焦点进入该步骤。展开类型下拉时检查窗口与「连接并运行」的位置，步骤增多时只滚动内容。重排步骤与改变时间后核对同一序列，再显式运行。观察底部状态、停止和实际结果。就绪步骤显示匹配字节数，原始区间按 Host 回执核对。关闭并重开查看原结果，通过「查看会话」定位同一代次。

用 `node --test scripts/connection-sequence.test.mjs scripts/reference-repeat-send.test.mjs scripts/product-automation.test.mjs` 核对输入、匹配、取消与签名包。将 `SWB_NODE_RUNTIME_TEST_ROOT` 指向验证过的固定 Node 运行时根目录，运行 `cargo test --locked -p serial-workbench-host --lib native_node_connection_sequence_owns_fresh_session_and_stops_before_tail -- --ignored --nocapture --test-threads=1`。Windows 本机隔离 Host 使用实际首方签名包和 Virtual Echo，核对就绪原始范围、超时后尾步跳过、已打开端口无新增写入、会话换代和打开前取消零子操作。唤醒后取消时核对只留下已接纳的唤醒字节。发起者只能查看已结算 TX 子操作的状态，读取写入结果、输入和 Raw 仍需要会话权限。

运行 `cargo test --locked -p serial-workbench-host --lib node_packages::product::tests` 核对签名与受信前驱升级的启用、停用及卸载状态。运行 `cargo test --locked -p serial-workbench --lib adoption_requires_the_owners_successful_fresh_direct_open` 核对查看会话时使用同一窗口业务身份、首方签名依赖、直接新开子回执与原代次。

实际接线验收时以可独立观察的对端确认 DTR/RTS 低高顺序、复位间隔和完整唤醒帧。将就绪串分成两次交付，再分场景断开、超时或停止，并核对收据保留的实际前缀。其他适用平台和正式签名安装依阶段安排复验。

2026-12-09 Windows x64 候选 `e9de675c` 通过 105 项工作区组件回归和 17 项 Chromium 用例。420 px 下核对步骤下拉展开、焦点、输入全可见、底部主动作位置和单次运行。1,240 px 下核对结果、重新打开及返回原会话。同一 Host 源码通过 16 项 Node 脚本、10 项首方包签名回归及 1 项固定 Node 的真实 Host 时序。后者核对成功尾步、超时停步、已打开端口无新增写入、打开前取消无子操作，以及已确认唤醒后取消的终态归属。实际控制线电平、适用平台与正式发行继续验收。 [交付与验收记录](https://github.com/YanChao001/serial-workbench/pull/326)

本机证据位于 `.cache/conn-10-sequence-20261209-0511/`。`host-baseline.log` 的 SHA-256 为 `37185eed334f8b4fb52fb882477faf5017bd5380ac2d0e01b436c367a9206555`，`host-package.log` 为 `2245880a7e0b5a95b91472fc7c6e8404ce59bb9097fc1bad9836b64e77fa6915`，`scripts-baseline.log` 为 `1d82de2d49b587a9942da587693650f537086112f37be62d3abdd2d97d9adb48`。`unit-candidate.log` 为 `8257fd8e70e691ab875c9e3416a816448f9df0fcd5aeb7e39f85930576818240`，`browser-candidate.log` 为 `770480212a96dcc2cdbf2d24dc5d576b55bbc1487460ccddad1eb3a94d541e5e`，使用的 `web-candidate/index.html` 为 `6c61762bb2334160f09f1c9d430d01ea7c91429a487b677ec8541dfe3905b176`。

### 虚拟串口对（CONN-11）

在独立 Linux 或 macOS Host 执行 `virtual-pair create`。核对两端真实系统路径、当前用户的 `0600` 模式和目录身份。用一端接工作台、另一端接独立程序双向发送含 `00`、`0A`、`FF` 的二进制帧。暂缓读取目标端触发背压后恢复，逐字节对照传输顺序。关闭工作台会话后重新打开同一端口。重新关闭后执行 `virtual-pair release <资源 ID>`，核对原路径被释放或已断开、目录去除原端点，随后创建的同名端口仍使用新资源身份。

软件定向命令为 `cargo test --locked -p serial-workbench-host --lib device::serial::pty_pair::tests -- --test-threads=1` 和 `cargo test --locked -p serial-workbench-host --test virtual_serial_pairs -- --test-threads=1`。前者核对独立进程、二进制转发、从端占用、失败回收与身份，后者使用真实 Host IPC，核对本机权限、幂等请求、创建与释放终态。Windows 实测分别登记用户控制与平台能力返回，以及已安装 com0com 的实际设备。Linux tty0tty 记录驱动提供的系统端点、所属组、双向传输和释放后的驱动状态。 [PTY 自动化用例](../crates/host/src/device/serial/pty_pair_tests.rs) · [Host IPC 用例](../crates/host/tests/virtual_serial_pairs.rs)

2026-12-09，Host 候选 `0324d534` 在 Linux x64、macOS arm64 和 macOS x64 各通过四项原生端点用例与一项真实 Host IPC。Windows x64 的真实 IPC 确认普通附着被拒，受控请求得到 Unix PTY 能力不可用的实际任务终态。Linux x64 和 macOS arm64 跨目标严格 Clippy 通过。 [交付 PR #327](https://github.com/YanChao001/serial-workbench/pull/327) · [Linux x64](https://github.com/YanChao001/serial-workbench/actions/runs/48166530248) · [macOS arm64](https://github.com/YanChao001/serial-workbench/actions/runs/48166538923) · [macOS x64](https://github.com/YanChao001/serial-workbench/actions/runs/48166548478)

在桌面工作台打开「设备 → 虚拟串口」，验证新建后两端的系统路径、复制、释放占用提示和成功后键盘焦点回到「创建串口对」。Windows 无头 Chromium 的 12 项设备及工具布局回归通过。补查 420 px 中文浅色与 1,240 px 英文深色，确认剪贴板收到两端路径，窗体位置和尺寸在切换、错误和释放时保持一致。桌面 IPC 绑定由 Windows 构建核对。适用目标真实 WebView、tty0tty、com0com 和正式发行仍按原生范围分别验收。 [界面回归用例](../e2e/browser/workbench-tool-layout.spec.ts)

本机证据位于 `.cache/conn-11-virtual-pair-20261209-0535/`。原生 Windows `windows-ipc-retry.log` 的 SHA-256 为 `1bf5c4b131840c886f3b645983054c09b6cb4feac9ca78851a7f3eee47fd4a1a`，最终中英 UI `gui-theme-copy-final.log` 为 `01711e5fcc9d9565b6ba6d1addb85ebe33b83f5d2d5b59788654ce970412d81c`，桌面 IPC `desktop-bindings-check.log` 为 `71fd1b626f7f671090c748cd6be78a5035432206c2e2157beb03d0f6431e4693`。

Linux 外部驱动发现的定向检查为 `cargo test --locked -p serial-workbench-host --lib tty0tty_requires_the_registered_driver_node_class_and_range`。在装有 tty0tty 的隔离 Linux 环境，使用普通 Host 用户刷新「在线设备」，核对 `/dev/tnt0` 与 `/dev/tnt1` 及驱动名称。未授权访问按系统权限拒绝，授权后用工作台和独立程序双向发送二进制帧，确认配置读回和 BREAK 入口。关闭会话后确认两端仍由系统驱动提供，再由环境维护者卸载驱动并验证刷新后的目录收回。 [tty0tty 的端点与权限](https://github.com/lcgamboa/tty0tty#module)

2026-12-09，候选 `bec36c83` 的 Linux x64 运行器通过驱动表识别用例、四项原生 PTY 回归及一项真实 Host IPC。Linux x64 和 macOS arm64 严格 Clippy 通过。 [交付 PR #328](https://github.com/YanChao001/serial-workbench/pull/328) · [Linux 测试日志](https://github.com/YanChao001/serial-workbench/actions/runs/48170836616/job/147848228135)

`linux-tty0tty` 预检在一次性 Linux VM 对固定上游提交构建临时内核模块。加载前和卸载后，公用串口目录均未列出这对端口。加载后记录系统端点、设备号及权限。先验证普通用户在无读写权限时被系统拒绝，再赋予组读写权限完成连接。真实串口后端使用配置读回并验证两端身份，独立子进程直接打开对端，双向对照含零字节、换行及 `FF` 的不同报文。独立读回 DTR 到 DSR 和载波、RTS 到 CTS，检查关闭后双端可重开。脚本记录内核版本、源码提交与已加载模块摘要，退出时回收临时模块。 [预检入口](./testing.md#rust-与生成) · [上游源码快照](https://github.com/lcgamboa/tty0tty/tree/e2ab36ea251ab24f91925d3dfe7bf8798d29468c)

2026-12-09，候选 `45a01774` 在 GitHub 托管的 Ubuntu 22.04 x64 和 `6.8.0-1073-azure` 内核上通过实际驱动专项。`/dev/tnt0`、`/dev/tnt1` 的设备号分别为 `237:0` 和 `237:1`。将首端设为 `000` 后，普通用户得到 `ACCESS_DENIED`。以 `root:runner` 和 `0660` 打开后，通过默认 `9600 8N1` 配置读回、双向字节、三组控制线状态与两端关闭后重开。模块卸载后，系统节点和原串口目录均未列出这对端口。`tty0tty-native.log` 的 SHA-256 为 `e9a600b66a6ad76d765af3778a95851aaa65f4d30f3b2790287db1597ce35f6b`。Windows com0com、真实桌面操作与发行继续按原范围验收。 [实际 Linux 运行](https://github.com/YanChao001/serial-workbench/actions/runs/48174636719/job/147861449490) · [交付 PR #331](https://github.com/YanChao001/serial-workbench/pull/331)

`windows-com0com` 预检在一次性 Windows VM 核验上游 x64 安装包后，按系统当前策略请求两个标准 COM 端口。通过条件包括两个端口的 PnP 状态正常、真实串口目录可发现、配置读回一致、占用时第二个打开请求被拒绝、独立进程双向收发字节、关闭后两端可重开，以及移除后两端从目录消失。日志记录安装退出码与实际设备状态。 [预检入口](./testing.md#rust-与生成) · [上游发行包](https://sourceforge.net/projects/com0com/files/com0com/3.0.0.0/)

在已装有可用 com0com 的独立 Windows 环境，先确认同一对标准 COM 端口的 PnP 状态正常。把两端名称分别设为 `SWB_COM0COM_PORT` 和 `SWB_COM0COM_PEER`，执行 `cargo test --locked -p serial-workbench-host --test com0com_native com0com_transfers_and_releases_standard_ports -- --ignored --exact --nocapture`。由测试环境维护者移除这一对端口后，保留两项环境变量，以同一命令运行 `removed_com0com_pair_is_absent`，记录结果与实际驱动版本。 [原生串口测试](../crates/host/tests/com0com_native.rs)

2026-12-09，候选 `48d79085` 在托管 Windows x64 作业完成测试编译和上游安装器签名核验。25 分钟作业时限到达时，安装器及其 `setupc` 子进程仍在运行，尚未取得 PnP 及 COM 收发结果。后续候选分开文件部署和非交互的驱动注册。 [首轮 Windows 作业](https://github.com/YanChao001/serial-workbench/actions/runs/48176364071/job/147867514937)

候选 `d03e2593` 在 Windows Server 2022 Datacenter x64（`10.0.20348`，运行器的 Secure Boot 为关闭）完成原生测试编译，独立文件部署以 `0` 退出。上游 `setupc preinstall` 在非交互模式下超过 60 秒，系统未列出 com0com 设备。随后完成卸载，系统仍未列出相关设备。 [分阶段 Windows 作业](https://github.com/YanChao001/serial-workbench/actions/runs/48181344350/job/147889248613)

候选 `6742966c` 改用系统 PnPUtil。Windows 记录了开始添加 `cncport.inf`，直到 6 分钟步骤时限仍未返回驱动存储结果，未进入端口创建或收发。当前 Windows 验收需要一台能在现有系统策略下正常启动 com0com 的独立环境。真实桌面操作和正式发行继续取证。 [PnPUtil 作业](https://github.com/YanChao001/serial-workbench/actions/runs/48183669269/job/147893097620)

最终脚本候选 `a6b35673` 复现同一阻塞。命令等待 60 秒后退出，继续完成卸载，未发现残留的 com0com 设备，并上传了 `com0com-native.log`。该日志的 SHA-256 为 `243c4c84ab909adfb4698db3edd79da4eff2090f965419a3c2a32b5cbff72661`。 [最终复验作业](https://github.com/YanChao001/serial-workbench/actions/runs/48185380299/job/147899038201) · [日志产物](https://github.com/YanChao001/serial-workbench/actions/runs/48185380299/artifacts/16228383381)

### 通知与托盘（UX-07）

在桌面偏好启用关闭窗口后继续运行。打开一个接收会话，在「规则触发」用示例关键字或设置自己的 UTF-8 行匹配规则，选择通知动作并开启本次武装的托盘提醒。用独立对端或 Virtual Echo 建立对齐的 RX 行，先送入不匹配行，再从窗口关闭按钮隐藏到托盘并送入匹配行。核对规则的 Host 结果和原位置，确认通知内容是规则提示文字，系统显示一次通知并播放平台允许的铃声。从托盘恢复后核对原规则结果。重复前台命中、关闭提醒、任务取消、超时、重载、另一窗口观察同一规则和托盘不可用的场景，核对预期投递次数与操作状态。

Windows、macOS 和 Linux 在独立桌面分开记录系统通知权限、启用、关闭、静音或勿扰时的实际投递与播放。Linux 记录桌面环境及通知服务。使用独立正式签名安装验证安装后的应用标识和系统通知入口。无头回归 `pnpm test:ui e2e/browser/rule-trigger.spec.ts --workers=1` 核对发起窗口的提醒请求、状态文字、焦点及挂起时的 Host 终态。系统接收、实际可见性、权限和铃声用真实桌面取证。对端可统一使用 Virtual Echo，独立硬件验收不适用于本项。

### 示例工程（UX-09）

打开工作台「会话模板」，分别选择 Arduino 采样、AT 模组和 Modbus RTU 读寄存器，查看线路、发送格式和应答金样。保存 `swb-example-peer.mjs`，在 Host 所在机器用 `node swb-example-peer.mjs arduino`、`at` 或 `modbus` 启动对应模式。默认监听 `127.0.0.1:7411`，第二参数可指定端口。在工作台使用 TCP 客户端连接这个地址。串口保留模板线路，按实际设备的串口参数调整，再从现有发送区明确发送。

未配置 Node 的 PATH 时，将命令开头的 `node` 换成随包 Node 的完整路径。应用资源根下的相对路径见[安装布局](./contracts/runtime-distribution.md#安装布局与启动)。Linux 使用随包 Node 时将同套运行时的 `lib` 目录加入 `LD_LIBRARY_PATH`。

Arduino 发送 `READ` 加 CRLF，核对 `3.250` 及 CRLF。Arduino 真板上传随包 `SwbExample.ino` 后复验同一请求。AT 发送 `AT+CREG?` 加 CRLF，在 AT 工具核对回显、注册应答及 `OK`，真模组的注册值按实际状态解释。Modbus 发送 HEX `01 03 00 00 00 02 C4 0B`，关闭额外行尾，在分帧工具选 Modbus RTU 核对模拟应答 `01 03 04 12 34 00 2A 3F 5A`、CRC 和两个寄存器。实物使用对应站号、线路和可读地址，记录原始字节及实际寄存器值。

核对预览和保存阶段无连接请求或发送，打开连接后只发确认请求。`node --test scripts/sample-projects.test.mjs` 在随机环回端口运行独立进程，覆盖分段请求、精确应答、无效请求及断开重连。`pnpm test:ui e2e/browser/session-templates.spec.ts --workers=1` 核对宽窄布局、固定示例导出及下载内容，原生桌面核对系统保存对话框，正式离线安装复验三个入口和资源。

### 日历定时任务（AUTO-08）

按工具窗内容宽度分列。定点模式保留时间和字节输入，cron 模式宽窗两列排日期条件，窄窗依序纵排。UTC 预览与有效性提示置于操作之前。观察区使用统一反馈和等宽数字，长收据按文字边界换行，在有界列表中可用键盘滚动。显式武装时将初始状态带入可见范围，后续状态更新保持当前滚动位置。

```text
日历宽窗                               日历窄窗
目标会话 [定点][cron]                  目标会话 [定点][cron]
[表达式]        [时区]                [表达式]
[结束时间]      [次数]                [时区]
[发送字节 / 载入]                     [结束时间]
UTC 预览 [武装] [停止]                 [次数] [发送字节 / 载入]
任务状态 [逐轮收据]                    UTC 预览 [武装] [停止]
                                       任务状态 [逐轮收据]
```

首方自动化 0.1.5 和参考自动化 0.1.10 分别登记 `swb.builtin.automation.calendar` 与 `swb.reference.automation.calendar`。在工作台菜单打开「日历定时任务」，选择指定时刻或 cron，填写发送字节或导入当前发送草稿。核对目标会话和 UTC 预览，在明确武装后检查独立任务。Host 接纳后先等待武装进度。关闭并重新打开面板，按原操作 ID 等待停止终态或查看回执。同会话有另一活动计划时，继续核对原操作。未提交的表单由未保存工作确认保护。一次执行提供 `schedule: { kind: "once", at }`，`at` 带明确的 UTC 偏移。循环执行提供 `schedule: { kind: "cron", expression, timeZone }` 和带偏移的 `endAt`。cron 按分钟、小时、日、月、星期填写，支持列表、区间、步进和英文月、星期缩写。指定日期和星期范围时任一匹配即可，两者之一覆盖全部范围时按另一字段。时区采用 IANA 名称。还须传当前会话修订 `sessionRevision` 和 `bytesBase64`，循环可设置 1–32 次尝试，默认 1 次。Host 已确认零写入的超窗尝试计入次数并留存操作 ID。单次武装的结束时间最多距 Host 当前时间 366 天。

运行 `node --test scripts/calendar-*.test.mjs` 核对夏令时跨越、已过期定点、休眠后跳过错过的时隙、回拨、派发前再次复核、取消、用完和归还配额，以及真实回执结构下的逐次结算。检查每轮操作 ID、计划与观察时间、跳过的区间和写入确认。运行 `cargo test --locked -p serial-workbench-host --lib tx_calendar_window_is_checked_at_device_dispatch_after_host_waiting`，用可控 Host 时钟核对有效窗口、已过期的请求，以及正常接纳后停在设备派发前直至过期的请求。用 `pnpm test:ui e2e/browser/calendar-schedule.spec.ts --workers=1` 验证入口、无效日期、权威会话修订变更和关闭面板后的停止。隔离真实 Host 的 `native_node_bundled_protocol_registers_on_first_start_and_restart` 核对签名登记、定点写入和实际子回执。另武装一个未来计划后正常关停，重启后复用原授权身份。经过原时隙及迟到窗口，复核原操作的真实非成功终态、修订和零子操作保持一致。独立设备对端与正式安装环境另行收集证据。

异常退出专项使用独立临时 profile。将 `SWB_TEST_CALENDAR_HOST_BIN` 设为已准备固定 Node 布局中的 Host 程序绝对路径，将 `SWB_TEST_CALENDAR_CRASH_OUTPUT` 设为新证据目录的绝对路径。运行 `cargo test --locked -p serial-workbench-host --test startup_main calendar_process_recovery::signed_calendar_does_not_replay_after_host_process_loss -- --ignored --exact --test-threads=1`。测试在计划武装后、原时隙前终止自己启动的 Host。重启后核对 Host 与操作者身份、递增的 Host 与会话代次，以及已派发父任务的 `unknown` 终态。跨过原时隙和迟到窗口后，核对修订稳定、零子操作及零原始收发。显式武装新计划应产生一次 Virtual Echo 收发。`receipt.json` 记录程序和签名归档摘要、代次和两项操作。

改参数和撤权专项使用相同环境变量与另一个证据目录。运行 `cargo test --locked -p serial-workbench-host --test startup_main calendar_process_recovery::signed_calendar_checks_reconfiguration_and_revocation_before_writing -- --ignored --exact --test-threads=1`。先在任务已武装后将 Virtual Echo 从 9600 改为 19200，核对配置回读和新修订。原计划应留下 `transmit_unconfirmed` 结果，指向以 `REVISION_CONFLICT` 拒绝的子写入，已接纳与未知范围均为空。再武装一个新计划并撤销发起者的 `device.modify`。计划应在到期前以 `PERMISSION_DENIED` 中止，无子写入。跨过两个原时隙及迟到窗口后对照 Raw，确认零实际写入、零回显。恢复权限后显式武装新计划，核对精确收发字节以及两个旧终态保持稳定。

### 手工发送录制（AUTO-04）

沿用接收区确认窗和发送区录制弹层。宽窗按目标、HEX、确认与回执顺序。窄窗同一列换行，保持原有共用按钮高度。取消或关闭预览保留接收区焦点，仅确认发送可加入录制。录制计数继续显示已确认的动作，另在命令序列查看发送顺序。

```text
宽窗                            窄窗
目标 · 字节数 · 来源            目标 · 字节数
[原始 HEX 预览]                 来源
[确认发送] [实际回执]           [原始 HEX 预览]
                                [确认发送]
                                实际回执
```

打开可写会话，在发送区选择「录制手工发送」，明确开始后手工发送一段普通字节。从接收区选取连续 HEX 字节，先预览并取消，再打开预览并明确确认。再在发送历史预览一条旧发送，确认重发前没有新增写入。明确确认重发后，以本次写入的回执加入录制。停止录制并检查完整回执计数，在命令序列中预览相同的 HEX、写入期限和有证据的等待。单次写入期限超出 5 秒时，录制保留已确认前缀。等待用工作台观察到完整写入后到下次手工提交的单调时钟，线级时序继续用实际线路采样核对。预览、另存和运行分别触发。生成到编辑器前后的未保存内容受同一离开流程保护。独立对端验收记录原始 TX 和发送顺序。

用 `pnpm test src/features/workbench/manual-send-recording.test.ts src/features/workbench/send-history.test.tsx` 核对完整回执、顺序、缺失证据、写入交错及等待上限。用 `pnpm test:ui e2e/browser/command-sequence.spec.ts e2e/browser/receive-context.spec.ts --workers 1` 核对录制稿、选区取消、精确修订和显式运行。真实配对浏览器沿用本章的 `e2e/paired-browser.mjs`。先用 CLI 核对取消选区预览后仅有原手工 TX，再确认发送两字节并立即关闭预览，观察录制仍保留两项真实回执。复核草稿的发送顺序、写入期限和选区 HEX，显式运行后用独立 Raw 读数核对新增两次 TX。`receipt.json` 的 `manualRecording` 保存证据。用 `node --test scripts/command-sequence.test.mjs` 核对执行器使用指定写入期限，旧定义沿用默认期限。首方自动化 0.1.2 保留 0.1.0、0.1.1 作为可验证前驱。其他手工动作、系统密钥解析和长文件动作继续按同项验收。

#### 录制字节的输入引用

在原录制弹层用共享复选框选择「将发送字节保存为输入引用」。默认保留原录制方式。引用模式按确认顺序给每段发送分配名称。命令序列工具内沿用已有的定义和预览分栏，临时 HEX 字段置于预览栏。窄窗先显示定义和文件操作，再显示临时输入与预览。输入用共享高度、等宽字体和掩码，长名称可换行。未填或无效时可导出定义，运行保持不可用。

```text
宽窗                                  窄窗
[JSON 定义]   [运行所需输入]           [JSON 定义]
[另存 JSON]   [recorded_send_1]       [另存 JSON]
              [发送引用、等待]         [运行所需输入]
[运行]         任务状态                [recorded_send_1]
                                      [发送引用、等待] [运行]
```

从原录制切到引用模式，发送两段测试字节后生成草稿。核对 JSON 只含名称、占位符、顺序及时限。保存并重新打开，确认临时值为空。输入不完整的 HEX 时不接纳 Host 操作。输入替换字节后，预览显示引用，显式运行使用本次值。再次另存和重开均只含引用。退出面板或替换定义会清除临时输入。用独立 Raw 读端对照原发送与替换后的实际 TX。引用使用版本 1 的 `variables`，值为 `null`，须用于顶层发送步骤的完整 HEX 模板，原有字面变量继续适用。工作台在运行前绑定为普通版本 1 JSON。`manual-reference-sequence.json` 与收据 `manualRecording` 可从配对专项取用。

每项引用可在掩码输入旁选择二进制文件。宽栏保持输入和「选择文件」并排，窄栏在同一引用下排列，状态紧随对应输入。选择后显示绑定的字节数。取消、空文件、超过 256 字节及读取失败保留该输入原有值。关闭工具或更换定义后忽略未完成的文件读取。

```text
宽栏                              窄栏
recorded_send_2                   recorded_send_2
[掩码 HEX] [选择文件]             [掩码 HEX]
已绑定 4 字节                     [选择文件]
                                  已绑定 4 字节
```

重新打开带引用的 JSON 后，用文件选择器为其中一项绑定含 00 和 FF 的短文件。复验取消、257 字节越界、重新导出、输入清空以及显式运行后的独立 Raw TX。序列不包含本地文件路径，打开时由用户重新选择。`receipt.json` 中的 `manualRecording.selectedFileHex` 记录独立 TX 已核对的四字节样本。无头回归持住已选文件的读取，关窗后重新导入同一引用，再释放旧读，核对新窗口仍缺输入且没有 Host 接纳。桌面原生文件选择器沿用隔离环境的原生窗口验收。

为含输入引用的发送步骤配置三个重试帧，其中一个由普通变量展开为 `00`。打开草稿能预览全部重试，输入绑定为 `00` 后定位到冲突的重试帧并禁用运行。改用不同的输入后，显式运行只提交一次，Host 入参包含实际绑定值。配对验收先通过独立 Raw 端确认冲突期间没有新增 TX，再由 Virtual Echo 返回预期应答，核对实际文件字节及匹配后没有多发重试帧。

#### 长文件范围的录制和重绑

命令序列宽窗仍用「序列定义」和「执行预览」两栏。预览中每个文件槽按名称显示偏移、长度和写入期限，临时绑定在同一槽内。窄窗按定义、文件操作、槽位、预览和运行纵排。取消选择保留原绑定，换定义或关窗清除各次运行的文件选择。

文件传输专项用一个 770 字节文件，从偏移 1 发送 768 字节，按 256 字节分块。用 `cargo test --locked -p serial-workbench-host --test file_transfer -- --test-threads=1` 核对实际写入的三个分块、封卷首尾页和原 TX 区间。另在首块阻塞时接纳一笔普通发送，核对整段文件的物理写入独占保持，但首尾 TX 跨度含其他请求的预留位置。录制遇这种证据只保留前缀。用 `pnpm exec vitest run src/features/workbench/manual-send-recording.test.ts` 检查生成的版本 2 定义只含槽位、偏移、长度和时序参数。无头工作台检查窄窗预览、导出和未绑定零写入。使用 `pnpm test:ui e2e/browser/command-sequence.spec.ts e2e/browser/transfer-progress.spec.ts --workers=1` 从传输表单确认同样的范围，关窗时丢弃表单草稿，停止录制后等待原操作封卷，核对文件槽位和确切参数。

完整重绑验收须从实际传输入口录制，另存并重开，将另一份满足范围的文件选入同一槽位。确认前用独立 Raw 核对零写入，显式运行后核对文件写入子任务、偏移和三个实际分块。另验缺文件、文件长度不足、版本过期、关闭后晚结果和中途取消。原生选择器、配对文件交接、系统密钥及实物线路按各自路径取证。

签名 Host 回执专项复用固定 Node 资源根 `SWB_NODE_RUNTIME_TEST_ROOT`。运行 `cargo test --locked -p serial-workbench-host --lib native_signed_user_script_is_bound_to_operator_source_and_session -- --ignored --nocapture --test-threads=1`。文件来源无读取权时，序列在接纳前返回 `PERMISSION_DENIED`。授权后以同一会话执行 `FE`、文件范围、`FD`，查询父子记录和 768 字节接纳回执，再从独立 Raw 按游标读完所有页，逐字节核对两个普通发送和三个文件分块。第二次执行在源授权有效时查询前一序列的文件回执，期望 `PERMISSION_DENIED`。再在本次文件子任务回执交付前撤权，核对原文件子任务终态仍为成功，父任务以 `PERMISSION_DENIED` 停止，尾部 `F1` 的发送未接纳。

实际配对录制和重绑沿用 `node e2e/paired-browser.mjs <Host> <CLI> dist <新证据目录> <MCP>`。同源 Host 相邻放置固定 Node 资源。独立 CLI 从录制前的游标核对浏览器预览零 TX，显式发送后同一操作留下三个分块。停止录制后下载 `manual-file-range-sequence.json`，重新导入并核对偏移、长度、时序和文件槽。编辑时添加第二槽和首尾字节。分别选择两份替换文件，核对预览没有任何上传或 TX。用键盘显式运行，检查只有一次 `begin`、`append`、`seal` 和 `submitSequence`，后者与内部调用共用请求 ID。独立 Raw 逐字节核对 `FE`、第一槽 `[1, 769)` 的三个分块、第二槽 `[5, 517)` 的两个分块和 `FD`。`manual-recording-receipt.json` 保留事件号、操作 ID、范围、分块长度和 SHA-256。完整配对套件通过时，`receipt.json` 同时记录 Host 的正常退出结果。

2026-11-29 的 Windows 签名 Host 与配对 Chromium 通过完整配对套件。两个文件槽合计 1,280 字节，加上首尾两次普通发送，共 7 笔确认写入。本机收据和宽窄窗截图在 `.cache/recorded-command-sequence/paired-multi-slot-079a8000afa94e428f76ca778801575b/evidence-verified/`。另用 `cargo test --locked -p serial-workbench-host --test browser_pairing` 回归进行中的浏览器文件回执、跨连接上传拒绝、同键查回和撤权回收。

#### 系统密钥槽的录制和重绑

先运行 `cargo test --locked -p serial-workbench-host --lib credential_store::tests -- --test-threads=1`。Windows 测试以独有名称创建并清理合成系统凭据。真实本机 IPC 核对普通连接拒绝、用户控制连接接纳与客户端原身份。隔离 Host 对端回查完整写入和部分未知范围，检查缺失、跨 Host、修订冲突、派发前撤权时无凭据写入，同键查回只用原回执。Raw 和操作数据库用字节及 Base64 检查样本正文；存在 WAL 时同样检查。当前 Windows 本机证明保留在 `.cache/recorded-command-sequence/windows-confirmed-credential-retest.log`。

`cargo test --locked -p serial-workbench-ipc --lib serial_credentials::tests -- --test-threads=1` 使用私有 profile 验证创建锁、同名同值重试和同名异值拒绝。Host 用例再从同一原生创建接口保存测试凭据，经真实 Control IPC 显式确认，并由独立测试对端核对实际写入。两部分日志为 `.cache/recorded-command-sequence/windows-named-credential.log`。

`pnpm test:ui e2e/browser/credential-send.spec.ts --workers=1` 用桌面桥接夹具验证英文宽窗和中文窄窗。遮罩输入只进入保存命令，保存后清空。凭据名称、端口、代次与时限进入发送确认，返回和重新预览期间均零次写入。模拟接纳回执丢失后，重查复用原请求 ID，夹具记录一次写入。模拟 Host 保留未知终态时，界面显示 1 字节已接纳和 1 字节未确认，确认面退出且原请求只派发一次。窗口截图和回归结果保留在 `.cache/recorded-command-sequence/credential-workbench-ui/`。本机真实窗口按原生桌面门禁复验。

`pnpm test:ui e2e/browser/credential-send.spec.ts e2e/browser/command-sequence.spec.ts --workers=1` 使用桌面桥接夹具，从同一会话依次发送普通首帧、凭据帧和普通尾帧。三个回执确认后，生成稿按顺序显示两条普通帧和一个带写入期限的凭据槽。保存的 JSON 与预览稿一致，省略本机名称、HEX 和 Base64 正文。预览和导出期间没有额外写入或序列提交。截图与结果在 `.cache/recorded-command-sequence/credential-recording-ui-retest/`。定向 Vitest 核对回执乱序、未知写入截停及非法凭据槽字段。

Linux 的通用凭据测试使用独立 D-Bus 会话和已解锁的测试集合。设置 `SWB_TEST_ISOLATED_SECRET_SERVICE=1`，运行 `cargo test --locked -p serial-workbench-ipc --lib linux_named_credential_round_trip_is_idempotent_and_bound_to_host -- --ignored --nocapture`。用例核对原始二进制字节、同值重试、同名异值拒绝、不同 Host 无匹配项和测试清理。继续从工作台保存，再确认发送及序列重绑，用独立对端与原始录制核对结果。 [Secret Service](https://specifications.freedesktop.org/secret-service/latest/)

四目标候选启用 `device_tls_e2e` 时，系统身份作业同时运行本机凭据用例并保留 `credential-control-receipt.json`。macOS 使用隔离用户的临时默认钥匙串，在作业结束后还原默认钥匙串和搜索列表。Linux 使用独立 D-Bus 与已解锁的测试集合。测试经真实本机 Control 创建凭据并确认发送，核对普通连接、外部 Host 和旧代次的拒绝、同名重试、独立测试对端的精确字节和 Raw 脱敏缺口。

重绑用例在 430×620 的无头窗口录入每槽的本机名称。进入确认页前禁止接纳，确认页初始焦点在「返回」。缺失引用得到拒绝，夹具记录零写入。换为另一凭据后模拟丢失提交回执，重查使用原请求 ID、游标、已选引用和会话修订。夹具记录一次序列执行，定义保持便携。18 项界面回归在 `.cache/recorded-command-sequence/credential-rebind-ui/`，凭据界面复验及窄窗截图在 `.cache/recorded-command-sequence/credential-rebind-final-ui/`。固定 Node 26.13.0 的命令序列与签名产物测试核对只越过本次确切 TX 缺口、相邻缺口截停、未确认凭据写入截停和当前归档摘要。收据在 `.cache/recorded-command-sequence/node-signed-credential-sequence.log`。

按[签名运行时与 SDK](#签名运行时与-sdk)准备对应平台的固定 Node 资源根，设置 `SWB_NODE_RUNTIME_TEST_ROOT`。在 macOS 上先将同套资源的 `runtime/node-image.json` 绑定到 `SWB_NODE_RUNTIME_BUILD_IMAGE`。在隔离环境运行 `cargo test --locked -p serial-workbench-host --lib native_system_credential_sequence_binds_all_slots_before_writing -- --ignored --nocapture --test-threads=1`。macOS 使用临时默认钥匙串并设置 `SWB_TEST_ISOLATED_KEYCHAIN=1`。Linux 使用私有 D-Bus 会话及独立、已解锁的 Secret Service 集合，并设置 `SWB_TEST_ISOLATED_SECRET_SERVICE=1`。里程碑的 `device_tls_e2e` 在四个目标上准备环境并保留 `credential-sequence-<target>-attempt-<attempt>` 收据，内含候选提交和测试日志。

隔离 Host 随包加载签名自动化，从真实本机 Control IPC 保存和读取系统凭据。普通连接、跨 Host 引用及第二个槽缺失均在写入前拒绝。模拟原生传输对端核对普通首帧、凭据帧和普通尾帧。独立 Raw 读者看见两笔普通 TX 及唯一的脱敏凭据区间。确认样本凭据删除后，同键查回原操作，替换同键绑定返回冲突。另核对撤权和取消后的尾步、会话换代重绑及混合文件序列。原 Windows 专项的收据在 `.cache/recorded-command-sequence/windows-signed-credential-control-ipc-retest.log`。

同一用例分别在凭据子写入已进入后端、实际回执仍等待时提交用户取消或撤销该会话的写入授权。取消回执先报告父操作「取消中」，两个场景均等子写入结算。后端报告已接纳后，保留子写入的完整范围，父操作分别结算 `CANCELLED` 和 `PERMISSION_DENIED`，持有的事务租约到期，尾帧无接纳。独立对端与 Raw 核对首帧及唯一凭据区间。同键重查回到原终态，旧会话修订的新请求被拒绝。SQLite 和存在的 WAL 中均无合成凭据字节、Base64 或本机名称。收据在 `.cache/recorded-command-sequence/windows-signed-credential-interruption.log`。

录制用例由本机控制身份登记 `.swbr` 目标，获准的普通客户端经真实 IPC 开始和停止 Raw 录制。等签名序列结算并完成录制封存后，用容器验证器检查 5 条记录和完整封存状态。精确读回两笔普通 TX 及 `[1, 9)` 的 TX 脱敏区间。容器可完整校验，源连续性按脱敏缺口标记，普通写入均已结算。逐条记录及目录文件均无合成凭据字节、Base64 或本机名称。收据在 `.cache/recorded-command-sequence/windows-signed-credential-capture.log`。

会话换代用例由普通客户端经真实 IPC 关闭、重开同一模拟原生端口，核对会话 ID 保持原值、代次递增。重开前生成的确认在新代次返回 `EPOCH_MISMATCH`，独立对端写入数和新代次 Raw 游标均保持原值。取得新修订、配置修订和 Raw 起点后显式确认，独立对端核对普通首帧、凭据帧和普通尾帧。收据在 `.cache/recorded-command-sequence/windows-signed-credential-session-epoch.log`。

换代回归再以版本 3 混合序列复验。录制模型的单测用普通帧、凭据、文件范围和尾帧的连续回执生成 JSON，文件槽保留偏移 1 和长度 768，草稿省略本地文件引用和操作标识。18 项无头 Chromium 中的组合用例核对文件与凭据都绑定后才能确认，导出省略本地绑定，接纳响应丢失后原请求保留两个绑定。Windows 固定 Node 签名执行器经真实 Control IPC 接受混合确认。文件未获读取授权时返回 `PERMISSION_DENIED`，模拟对端和 Raw 没有新增写入。授予该文件的读取权限后，以同一请求发送首帧、凭据帧、三个 256 字节文件块和尾帧。文件子回执属于本次父任务，接纳 768 字节，未知 0 字节。独立 Raw 核对五笔普通 TX 和凭据的 `[1, 9)` 脱敏区间。同键重查返回同一操作，模拟对端仅收到六笔写入。收据为 `.cache/recorded-command-sequence/windows-mixed-recording-unit.log`、`.cache/recorded-command-sequence/windows-mixed-sequence-ui.log` 和 `.cache/recorded-command-sequence/windows-signed-mixed-sequence.log`。

Windows 日志尾部与保存回归另核对分组 HEX 和带引号 Base64 凭据的脱敏。用合成样本从磁盘读取日志尾部并原子写出 JSON，检查保存的字节与预览相同，两个凭据字段完整遮蔽，状态字段和源日志保留。见[桌面诊断包](#桌面诊断包diag-06)的修复前后收据。

生产前端、Host、CLI、MCP 和固定 Node 的真实配对复验以 `6a81d4f4` 为产品候选。长文件重绑仍以一次上传发出七笔匹配范围的 TX。配对浏览器能预览版本 3 并提示在本机桌面端重绑。浏览器无名称绑定字段，运行按钮不可用，独立 CLI Raw 和交接信封核对预览零写入、零新增上传。Host 正常退出。证据在 `.cache/recorded-command-sequence/windows-paired-automation-012-e61561c61ca44b9a8d05d0026d963539/evidence/`。

SEC-05 的候选 `90ade42b` 在 Windows x64、Linux x64、macOS arm64 和 macOS Intel 通过软件验收。各目标使用实际系统凭据提供方，经本机 Control IPC 验证保存、授权、重绑和签名序列。隔离测试对端核对实际送达的字节，录制核对只保留精确的 TX 脱敏区间。Windows 收据取自第二轮定向复跑，其余目标沿用同一候选第一轮的通过结果。 [四目标门禁](https://github.com/YanChao001/serial-workbench/actions/runs/47463336513/attempts/2) · [Windows x64 签名序列](https://github.com/YanChao001/serial-workbench/actions/runs/47463336513/artifacts/15914208676) · [Linux x64 签名序列](https://github.com/YanChao001/serial-workbench/actions/runs/47463336513/artifacts/15908938429) · [macOS arm64 签名序列](https://github.com/YanChao001/serial-workbench/actions/runs/47463336513/artifacts/15910516941) · [macOS Intel 签名序列](https://github.com/YanChao001/serial-workbench/actions/runs/47463336513/artifacts/15911833536)

同一候选在 Windows 本机的两个隔离 Host 间导入公开配置，旧引用在目标 Host 被拒绝，重建后才使用目标系统凭据。无窗口桌面桥接验证真实 Control IPC 和凭据管理器。12 项桌面库测试与 24 项前端测试覆盖诊断脱敏、公开证书指纹和保存行为。本机收据在 `.cache/sec05-cross/` 的 `windows-90ade42b-local-evidence.json` 和 `windows-90ade42b-diagnostics-evidence.json`。独立物理接线、跨物理机与正式签名安装需各自取证。

隔离原生桌面和物理对端复验使用本机临时凭据。从工作台依次发送普通首帧、凭据帧和普通尾帧，停止录制并保存。核对生成稿只保留槽名、顺序和写入期限，预览时没有读取实际凭据或派发写入。重新打开草稿后先以缺失和其他 Host 的引用确认零写入，再绑定同一 Host 的另一项合成凭据。显式运行后由对端核对两个普通帧及替换后的凭据帧，Raw 中间只保留对应 TX 区间的 `redacted` 缺口。检查导出序列、录制文件和诊断省略出站样本的正文及编码形式。另验会话换代、撤权、取消与同键重查，并用新的 Host 复验原引用需要重新绑定。

### 测试用例与断言（AUTO-05）

从工作区打开「命令序列」。配置 `{"kind":"send","hex":"53","expect":{"hex":"A4","timeoutMs":100,"retry":[{"hex":"54","expectHex":"A5"}]}}` 作为一个步骤。对端收到 53 时保持静默，收到 54 时回 A5。预览应显示备用请求和期望应答。显式运行后，从回执展开核对首轮超时、第二轮匹配、两个不同操作 ID 以及第二轮的 RX 区间。确认设备支持同一业务动作的重试，并提供可在应答中区分每次尝试的相关字节。

用 `node --test scripts/command-sequence.test.mjs` 核对迟到旧应答、部分写入、缺失 TX 证据、重试之间的外部写入、预算和最终超时分支。用 `pnpm test:ui e2e/browser/command-sequence.spec.ts --workers 1` 核对预览、重叠应答拒绝、显式运行和逐次结果。固定 Node 原生用例 `native_node_bundled_protocol_registers_on_first_start_and_restart` 对照签名包的完整写入与进程内独立对端响应。实际串口对端和正式离线发行继续专项验收。

### 测试套件与报告（AUTO-06）

在可写会话的工作区菜单打开「测试套件」。载入示例，或打开 `{"version":1,"name":"Bench","cases":[{"name":"Echo","sequence":{"version":1,"steps":[{"kind":"send","hex":"53","expect":{"hex":"53"}}]}}]}`。也可给某项设置 `"skip":true`。用独立对端分别给出正确应答、错误应答和迟到应答，核对用例按顺序接纳、失败或无法确认后跳过其余项。停止时核对请求阶段与 Host 取消终态分别显示，报告保留原任务 ID。导出 JUnit XML 和 HTML，核对内容与面板一致。JUnit 用 skipped 元素承载取消记录并另列取消计数，HTML 显示各自状态和最近实际趋势。同一窗口重新打开面板时核对报告仍属于原会话与原定义。逐次核对新游标和 Host 配置修订。仅写入且没有应答断言时，保留当前真实结果并阻止后续用例。存在未归属应答时要求确认对端已结束上一轮并重新打开会话。

运行 `pnpm test src/features/workbench/test-suite.test.ts` 核对报告可解析、显示转义、取消和不确定结果。用 `pnpm test:ui e2e/browser/test-suite.spec.ts --workers 1` 核对工作台接线、二次运行趋势和实际保存请求。桌面原生选择器与真实串口对端继续结合正式候选验收。

### 参数化与数据驱动（AUTO-09）

在「测试套件」载入「载入数据驱动示例」，再从「CSV 输入」替换用例的 CSV。首行使用唯一的列名。用 `"data":{"csv":"Byte\\n83\\n84\\n","bindings":{"payload":{"column":"Byte","type":"u8"}}}` 为 `${payload}` 提供两轮输入。也可用 `"table":{"columns":["Byte"],"rows":[[83],[84]]}` 替换 `csv` 字段。绑定类型支持十六进制字节 `hex`、十进制字节 `u8`、编码成十六进制的 UTF-8 字节 `utf8` 和字面文本 `text`。每轮按序列中的模板位置验证转换结果。

核对一份带表头、跨行引号字段的 UTF-8 CSV。结果应显示每条记录开始的物理行号，变量表从第 1 个数据行计数。让第一轮匹配、第二轮超时、第三轮跳过，核对面板、JUnit XML 和 HTML 的来源位置，以及前两轮的 Host 操作 ID。在最后一行设置越界字节，核对导入拒绝并保留原草稿。编辑定义时也应禁止运行无效套件。运行 `pnpm exec vitest run src/features/workbench/test-suite.test.ts` 和 `pnpm test:ui e2e/browser/test-suite.spec.ts --workers 1` 复验。真实串口对端按同一顺序核对实际字节、应答与报告，正式发行使用同一候选验收。

### 一键与热键发送（IO-08）

在可写实时会话输入 `AT`。短按「发送」或在草稿内用当前平台的主修饰键加 Enter，核对恰好一次调用。按住同一个发送按钮 350 ms 后核对首笔。上一笔未终态时等待，确认完整写入后至少间隔 180 ms，第二笔使用同一目标、修订和字节。用鼠标、Space 或 Enter 复验。松手、Escape、失焦、隐藏、撤权、断线、换代、修改草稿或部分写入时停止后续提交。分别在按钮内和按钮外松开，确认连发后零额外写入。保留已提交操作的回执。

用 `pnpm test:ui e2e/browser/large-send.spec.ts` 验证 1200 波特率下的 16.50 KB 草稿。相同操作分别返回排队、执行与终态回执。排队或执行期间发送按钮保持忙碌，草稿仍可编辑，编辑器发送快捷键不提交第二笔。收到终态后恢复按钮，并保留草稿和回执。

运行 `pnpm test src/features/workbench/send-panel.test.tsx` 和 `pnpm test:ui e2e/browser/hold-send.spec.ts --workers=1`。宽窄窗核对唯一的发送按钮与草稿顶边和高度一致，键盘焦点可达，松手后仍保留原稿。配对浏览器的入口限当前页面。实际浏览器配对使用[按住连发专项](#真实配对工作台专项)。核对两条浏览器请求、独立 Raw TX 回执，以及 Virtual Echo 的实际回显。

#### 桌面全局发送热键

运行 `pnpm test:ui e2e/browser/global-send.spec.ts --workers=1`。无头用例经 IPC 夹具核对宽窄弹窗、捕获焦点、应用内冲突、原生拒绝后的旧键位、目标切换、授权拒绝与旧事件丢弃。普通浏览器的速查中只有页面内入口。Linux 的隔离原生 CI 在 Xvfb 与 Openbox 下由独立 X11 进程占用 Ctrl+Shift+F10，确认冲突后原键仍被工作台独占。另一个应用置前时按住原组合，从独立 Raw 读回核对一笔 TX、一致的操作 ID 和完整 Virtual Echo 回环。停用后再次按原键，Raw 不得新增记录，独立进程应能注册原键。结果见 `artifacts/e2e/fresh/native-global-send.json`。

X11 再次注册 F9 后保存 Ctrl+Shift+F8。独立客户端必须能接管旧键，另一应用保持前台，原键零写入，新键仅产生一笔已接纳 TX 与逐字节回环。

隔离原生用例启用「关窗后在后台运行」，经原生关窗入口确认工作台隐藏。独立应用保持前台，按当前注册键时 Raw 不得新增记录。X11 使用 F8，Windows 和 macOS 使用已核对系统占用的 F9，Wayland v1、v2 使用门户交接后重新申请的键位。收据记录托盘状态、原生可见性、前台应用和 Raw 页。X11 还在恢复同一窗口后从相同游标读回一笔 F8 写入和完整回环。用例结束时恢复原偏好。

无头回归从可写实时视图进入空稿和只读回放，核对前后两代热键事件均不新增 TX。工作台收到 Host 断线事件后撤回发送目标。断线发生在按住连发期间时，确认发送按钮禁用且后续时隙没有新增 TX。

Windows 与 macOS 的隔离原生 E2E 在原有桌面阶段内构建并启动一个独立辅助应用。它占用主修饰键加 Shift+F10，核对更改失败后仍显示 F9，并向系统确认 F9 仍被原窗口独占。独立应用获得前台后按住 F9 组合并发送重复按下，验收从同一会话的源尾游标独立读取 Raw。要求一笔完整 TX、一致的操作 ID 和精确的 Virtual Echo RX。停用后，辅助应用应能重新注册 F9。结果及受控进程日志见 `artifacts/e2e/fresh/native-global-send.json` 与 `global-send-peer.log`。macOS 缺少系统输入授权时记录该项缺口，可保留冲突和释放证据，跨应用触发仍须在已授权的独立会话中验证。

X11、Windows 与 macOS 在切换到独立应用前，还在工作台获得前台焦点时独立按一次 F9。Windows 与 macOS 用例先观察原生发送目标获准，探针只向实际处于前台且由测试启动器持有的工作台进程投递。macOS 探针保持一次 120 ms 按压后释放。收据须确认工作台保持焦点，Raw 仅新增一笔已接纳 TX 和完整回环。前台路径失败时继续收集跨应用和释放证据。Wayland 同样在独立客户端场景前核对工作台前台发送。

macOS 辅助程序通过 Launch Services 启动一个专用计算器实例。切换和按键前后核对系统报告的前台进程与该实例一致，并记录实际及预期的进程 ID。探针在登录会话中分别投递修饰键和带平台标志的功能键。先确认独占的 F10 收到一次系统按下与释放回调，再以相同方式投递 F9，检查工作台写入。发送超时时保留最后一页 Raw 并继续验证停用与释放。辅助程序退出时请求结束其启动的计算器实例。系统回调缺失时，先运行[两架构输入诊断](./testing.md#持续集成)，确认系统能收到探针的 F10 按下和释放，再运行工作台的 F9 与 Raw 收发。

在独立 Windows、macOS 和 Linux 桌面运行同一候选，记下系统版本和 Linux 会话类型。

1. 用 F1 或菜单打开「快捷键速查」，搜索「全局发送热键」。确认初始状态关闭。在可写实时会话输入唯一短草稿，显式录入并保存独占组合。分别在工作台前台和另一应用前台按下，使用 Raw TX 与对端核对每次只写一笔最终字节。保持按键超过系统连发延迟并确认只有一笔。
2. 尝试与发送编辑器、应用内键位及另一个应用的独占键位冲突。核对错误位置、草稿和原注册。换键与停用后旧键应能由另一个应用注册，关闭或重载窗口后重新打开速查显示关闭。
3. 切换到另一打开会话并用不同草稿复验，只允许当前已授权会话产生 TX。检查空稿、断连、撤权、回放、速查弹窗、非工作台页面和托盘隐藏时无新增 TX。打开次窗口并置前，核对热键不会发送到另一个窗口。
4. 保留候选 SHA、实际按键、前台窗口、注册及冲突记录、Host 操作与字节范围、对端回执。系统热键的独立桌面证据、物理串口和正式安装包分别登记。

Wayland 专项另外记录 `xdg-desktop-portal`、GlobalShortcuts 接口及桌面后端版本，从系统弹窗核对批准、取消、拒绝和实际分配的键位。启用后从原编辑入口打开系统设置（v2），或按提示在桌面设置（v1）修改组合。尝试冲突及取消，检查原绑定保留。确认改动后核对速查显示实际分配的新键，旧键没有新增 TX，新键只对当前授权目标有效。撤回系统绑定后核对「已关闭」。用另一个系统应用获得前台，再以一个物理按键周期核对一笔 TX。关窗或重载时检查待定请求及原会话释放。无头 IPC 夹具检查设置入口、错误反馈、状态回执和目标失效。真实系统分配、冲突与按键在独立 Wayland 桌面验证。系统缺少 GlobalShortcuts 服务时，记录发行版及桌面环境并检查明确反馈，保留该环境的兼容验收。

门户退出或 D-Bus 服务名交接后，核对绑定关闭、旧会话零新增 TX，然后显式申请新绑定。Rust 测试使用 D-Bus 信号核对进程断开以外的服务名交接。

在运行候选的同一图形会话记录以下输出。测试源码候选时 `HEAD` 应与构建输入一致，测试安装包时同时记录包的 SHA-256。

```sh
git rev-parse HEAD
printf 'session=%s desktop=%s\n' "$XDG_SESSION_TYPE" "$XDG_CURRENT_DESKTOP"
gdbus call --session --dest org.freedesktop.portal.Desktop \
  --object-path /org/freedesktop/portal/desktop \
  --method org.freedesktop.DBus.Properties.Get \
  org.freedesktop.portal.GlobalShortcuts version
```

### 大块粘贴与粘贴保护

IO-12 和 TERM-10 共用 Host 的 `transfer.paste`。在可写会话的接收区切到「ANSI 终端」，启用「发送键盘输入」，聚焦终端后粘贴多行文本。确认区出现后先取消，核对没有发送请求。对端启用括号粘贴后重复，分别保留和关闭「本次使用括号粘贴」，对照待发送字节数、换行转换及包裹序列。每次确认只提交一个绑定当前会话代次的独立任务。应用按当前串口配置计算限速和块长，配置的最小块间隔为 20 毫秒。

用 `pnpm test:ui e2e/browser/ansi-screen.spec.ts --workers=1` 核对 Chromium 的剪贴板事件、焦点、确认前静默和两种发送字节。1200 波特、8N1 的会话在两种括号模式下均应提交 120 B/s、12 字节块和 20 毫秒最小间隔。用 `pnpm exec vitest run src/features/workbench/use-ansi-paste.test.ts` 核对接纳回执前请求取消时，客户端等到原操作 ID 才提交取消，并保持等待直到收到结算。等待期间不接纳另一份粘贴。

用 `cargo test --locked -p serial-workbench-host --test file_transfer paste_` 在可控时钟下检查分片顺序、限速等待、独占租约和编号回执。让另一写任务在两块间尝试发送，核对它在粘贴分片之后写入。第一次分片后取消时，从原操作回执核对已写前缀、未知范围，并确认后续分片未提交。确认后若要停止等待或取消发送，分别按[Host 操作契约](./contracts/host-v0.md)处理。

实机用独立串口对端收集粘贴长文本、普通发送和取消后的接收字节及时间。覆盖缓冲受限的实际目标、各自的可用波特率和括号模式，核对块间时序、没有交错及停止后无额外粘贴字节。正式签名包在独立环境安装后复验系统剪贴板、键盘焦点和同一发送场景。

### 用户脚本运行（AUTO-01）

在本机工作台打开已授权的 Virtual Echo 会话，选「运行脚本」，粘贴 [SDK 示例](../packages/plugin-sdk/README.md#本机用户脚本)。确认窗核对目标、语言及源码摘要。返回编辑后修改一字，旧摘要无法提交。普通配对客户端或未确认的通用动作请求应被拒绝。业务客户端没有当前精确会话读写权时，本机确认仍不能执行。

选择确认后从任务回执核对原始 `00 FF`、TX 操作 ID、日志及真实终态。从独立 Raw 连接对照 TX 回执和 RX。打开另一个会话后提交旧修订，检查拒绝且原会话无新增发送。运行带长延时的脚本，等 worker 已开始后请求停止，等真实退出后核对 `liveWorkers=0` 与零后续写入。撤权后按相同场景核对已有任务收回及后续调用被拒绝。宽窄窗分别验证关闭后草稿与任务归属、待确认的提示、焦点返回和不同会话的晚结果。

在 `SWB_NODE_RUNTIME_TEST_ROOT` 指向经过验证的发行资源目录时，运行 `cargo test --locked -p serial-workbench-host --lib native_signed_user_script_is_bound_to_operator_source_and_session -- --ignored --nocapture --test-threads=1`。该用例断言相同请求键重放仍为原操作，持久输入仅保留源码摘要，取消和撤权均实际回收 worker，独立 Raw 没有后续写入，同时拒绝该 Raw 读取者取得脚本结果正文。运行 `node --test scripts/trusted-script-worker.test.mjs scripts/node-backend-cancellation.test.mjs scripts/product-automation.test.mjs` 复查源码摘要、失败日志、worker 终态、任务 Raw 通道与归档。无头工作台复验使用 `pnpm test:ui e2e/browser/trusted-script-tool.spec.ts --workers=1`。Lua/Python 与外部适配器按 M5 的专用运行时另行验收。

### 脚本编辑器（AUTO-02）

在无头或隔离本机工作台打开 Virtual Echo 和「运行脚本」。以宽窗检查片段与源码、行号与高亮、语法诊断和回执；在窄窗检查片段菜单、滚动边界和底部按钮。切换 JS/TS 后复查同一草稿。语法错误跳回具体行，修改后消失。输入 `serial.s` 后用补全选 `send`。Esc 先关闭补全，Tab 可走出源码区。插入片段和撤销都保留当前选区的编辑次序，操作前后核对 Host 无新增任务。

就地选择「确认并运行…」，返回编辑时核对焦点和原稿。确认后核对源码摘要、当前会话、输出、任务状态与实际停止。用活动回执复验已接纳任务在关窗后仍可查看，中文窄窗保持源码和输出从上到下排列。正式安装后按相同路径核对编辑器、随包许可和离线加载。

无头路径使用 `pnpm test:ui e2e/browser/trusted-script-tool.spec.ts e2e/browser/loopback-tool.spec.ts --workers=1`。正式与预览构建的许可证使用 `node --test scripts/vite-license.test.mjs scripts/portable.test.mjs` 校验。真实会话、签名 Host、授权与 worker 回收复用 [AUTO-01 专项](#用户脚本运行auto-01)。

### 用户脚本调试（AUTO-03）

使用已授权的 Virtual Echo，在同一源码编辑器设定断点并显式调试。选择带类型声明和本地函数的 TS 示例。核对命中行与原稿一致，单步进入后可选择调用者栈帧查看变量，单步越过和继续遵守当前暂停版本。切换帧、继续或换代后重发旧指令，检查旧暂停不可修改。普通配对客户端和共享同一串口的其他业务身份不能读取或控制该调试会话。

暂停期间由独立客户端验证串口流可读，由另一插件验证激活和查询可完成。先运行一次普通脚本，再重复调试，覆盖 Inspector 会话编号与实际线程 ID 分离。核对进程只使用内部 Inspector 会话。在发送语句前的断点请求取消或撤权，观察真实退出、`liveWorkers=0` 和独立 Raw 零新增写入。源码摘要、会话代次、后续输出与停止均保留实际操作归属。重开工具时只能恢复仍属于当前会话和身份的任务视图。

运行 `node --test scripts/node-backend-cancellation.test.mjs scripts/trusted-script-worker.test.mjs scripts/product-automation.test.mjs` 复查生产 Node 启动器、相邻任务、栈帧、取消和签名归档。固定原生运行时用 [AUTO-01 签名 Host 命令](#用户脚本运行auto-01) 复验普通脚本、实际暂停中独立业务身份读取 Raw、取消及撤权后的 worker 回收。运行 `cargo test --locked -p serial-workbench-host --lib queued_debug_snapshot_requires_its_business_actor_at_delivery`，核对已经排队的快照在业务撤权后返回拒绝。外部语言按 M5 对应运行时另验。

运行 `pnpm test:ui e2e/browser/trusted-script-tool.spec.ts e2e/browser/loopback-tool.spec.ts --workers=1`，保存英文宽窗及中文窄窗的无头画面。检查行号和键盘断点、确切源码和断点确认、切换调用帧、源码定位、等待与焦点移交。窄窗重开后保持当前任务可停止，撤权或实际终态到达后丢弃迟到的变量和调用栈。

### 定时与循环发送（IO-09）

签名自动化参考包 0.1.6 提供 `swb.reference.automation.repeat`。在独立任务中对确切会话代次提交 `sendBase64`、`periodMs` 和 `count`，可设置首次延时、抖动、RX 启动或终止条件，以及本轮期望应答。周期为 10 至 60,000 ms，每次最多 64 轮。抖动须小于半周期，以保证计划时隙的顺序。开始条件从延时后的当前源尾部起算。持有租约期间核对本轮写入和应答，轮间等待释放租约。观察到终止条件后停止接纳下一轮，已经提交的写入仍按实际结果结算。跨留存缺口或配置换代停止。每轮记录预计时隙、提交子动作前的任务时钟及操作 ID，实际写入时间和范围从该 ID 对照 Host 回执。

用 `node --test scripts/reference-repeat-send.test.mjs scripts/reference-automation.test.mjs` 核对单调调度、错过时隙、拆段触发、旧数据隔离、应答与取消。上面的签名后台用例还以 Virtual Echo 检查三次确切完整 TX、每轮应答及终止条件停止后续写入。在工作台菜单打开「定时发送」，核对当前端口、会话代次和每轮预览。用 `pnpm test:ui e2e/browser/repeat-send.spec.ts --workers 1` 核对使用现有发送草稿、独立任务、禁止按回车误发、权限拒绝、重开后继续停止及真实终态。默认 Host 嵌入 `swb.builtin.automation`，工作台优先选择 `swb.builtin.automation.repeat`。独立安装的自动化参考包仍能提供同一调度契约。`node --test scripts/product-automation.test.mjs scripts/components-build.test.mjs` 核对首方编译、归档摘要和发行描述。随包签名更新使用 `sign_builtin_automation`，参数顺序与 `sign_builtin_chart` 相同。原生首次启动与重启测试 `native_node_bundled_protocol_registers_on_first_start_and_restart` 核对首方动作登记、拒权和 Virtual Echo 应答。实际串口验收用独立对端记录完整字节和各轮接收时刻。分别检查固定周期、抖动范围、错过时隙后的发送间隔，以及拆分起止标记、逐轮应答和取消后停止。把对端原始记录与 Host TX 回执关联。正式发行安装用同一发行候选核对离线首次启动和重启的动作登记，再运行上述收发场景。

### 已打开视图的语言切换（UX-13）

用[签名终端和图表的配对浏览器场景](#配对浏览器)暂缓首次 iframe 文档响应。在工作台切换语言后继续加载，核对 iframe 地址及视图首次接到数据后的 `lang`。在同一个已打开视图中中英文往返，再核对图表标题或终端无障碍名称、原输入仍在，以及同一读连接确认切换后的新数据。收据的 `localeDuringLoad` 和 `localeChanges` 分别记录加载及打开后的语言。使用已签发的 0.1.2 包复跑时设置 `SWB_TEST_BROWSER_LEGACY_VIEW=1`，核对工作台切换语言后，旧视图使用打开时的语言，原读流继续交付数据。

Windows 上使用 `main@1dbb7d1b` 的同源 Host 和工作台、固定 Node 26.13.0。签名终端 0.1.3、签名参考图表 0.1.5 与两份原签名 0.1.2 归档均通过。加载期间工作台从 `zh-CN` 切换到 `en`，现行视图进入 `en`，0.1.2 保持 `zh-CN`。四组均核对原读连接继续收取并确认数据，关闭、重开和撤销信任按各自的场景核对。日志和浏览器、Host 收据在 `.cache/plugin-view-locale/rerun/`。

`pnpm test:ui e2e/browser/plugin-view.spec.ts e2e/browser/chart-view.spec.ts --workers=1` 的两项无头用例通过。终端用例运行实际 `shell.js`，收到首个快照请求后暂缓响应，切换壳语言再释放，在同一 iframe 核对插件语言和后续 Raw。另有 18 项词典和插件视图单测通过。隔离桌面终端场景仍需在候选上核对主窗口保存设置、Wry 就绪时读取最终提交语言及同一视图确认后续字节。

### 高级统计窗口（VIZ-05）

高级统计扩展的动作是 `swb.reference.statistics.windows`，作用目标为 Host。输入包含 `firstPosition`、`expectedSlots`、`samples` 和 `window`，可附 `unit`。样本值可用安全整数或十进制字符串传输，小数用字符串。以下输入声明 5、6、7 三个计划槽位，提交其中两个值。

```json
{
  "firstPosition": "5",
  "expectedSlots": 3,
  "unit": "V",
  "samples": [
    { "position": "5", "value": "1.25" },
    { "position": "7", "value": 2 }
  ],
  "window": { "kind": "count", "length": "2", "step": "1" }
}
```

前两窗分别覆盖 `[5, 7)`、`[6, 8)`，两窗的缺值率均为 1/2。最后一窗裁剪为 `[7, 8)`，缺值率为 0。时间窗使用 `kind: "time"`，并声明 `clockId`、`originMonoNs` 和 `periodNs`，窗口长度和步长用纳秒。单次上限为 8192 个计划槽、512 个样本及 128 个窗口。

运行 `node --test scripts/reference-statistics.test.mjs`，验证输入和报告 schema、半开边界、高位整数、尾窗、全缺样、无计划采样点及取消。准备验收包时，使用 `pnpm exec esbuild packages/plugin-sdk/examples/reference-statistics/main.ts --bundle --platform=node --format=esm --target=node26 --outfile=.cache/reference-statistics/main.js`，再调用 `sign_reference_statistics` 示例签名。安装后按来源信任流程登记，并通过 Host 动作读回报告文件。

四目标原生检查复用实际 Host 的 `native_node_dynamic_statistics_reads_windows_from_signed_package`。用 `pnpm plugin-sdk:fixture` 编译时纳入同源窗口扩展，测试按真实包清单和临时密钥签名。核对来源验证、显式执行信任、启用、Host 调用和有界结果读取，同时检查高位时间边界及两类空窗。

插件详情在统计包已启用并获得执行信任后显示「高级统计窗口」。样本区接收计划槽位和已有样本的 JSON。载入示例与样本标签同区，窄窗在输入前换行。时间窗才显示时钟标识、原点和采样周期。宽窗左侧放样本区，右侧放窗口条件。窄窗按样本、条件、计算、报告纵排。

```text
宽窗                                         窄窗
样本 JSON   [载入示例] │ 窗口条件            样本 JSON   [载入示例]
计划槽位与数据说明     │ 类型 [按样本 ▾]      计划槽位与数据说明
[可编辑的样本 JSON]    │ 长度输入   步长输入   [可编辑的样本 JSON]
                      │ 单位、可选时钟参数    窗口条件
[计算] 运行状态或失败                        类型、长度、步长、可选时钟参数
报告摘要                                    [计算] 运行状态或失败
选择窗口 ▾                                  报告摘要
序号与时间边界、有效及缺值 │ 统计值          选择窗口 ▾
展开对比表（表内滚动）                       序号与时间边界、有效及缺值
                                            统计值、展开对比表（表内滚动）
```

长度和步长同组，标签允许换行，输入沿底边对齐。类型下拉铺满窗口条件区，与输入用相同的共享控件高度。长度、步长和所有纳秒输入以十进制文本保留完整精度。计算区紧接表单，等待期间在操作旁显示状态，输入不合法时把焦点移到出错字段。失败后保留输入。

报告摘要显示声明的采样范围、窗口参数及时钟。先用下拉按序号查看明细，有跨窗比较需求时再展开下方的表。明细宽窗按范围与覆盖、统计值两组并排，窄窗按同一顺序换行。技术值和数字沿用等宽字和等宽数字。对比表只在自身区域滚动。用键盘核对窗口选择、对比表和半开边界。全缺样显示缺值率 100%，没有计划采样点时显示缺值率不可用。尾窗保留实际结束边界和裁剪说明。修改条件后清理旧报告。运行 `pnpm test:ui e2e/browser/plugins.spec.ts --grep "professional window statistics" --workers=1`，核对中英、明暗、宽窄表单与结果、长时钟、64 位纳秒、不同分母、尾窗、两种空窗和报告一致性拒绝。签名 Host 用例用十进制字符串输入 4.25 并从实际结果文件读回。

### 专业频谱、瀑布图与直方图（VIZ-04）

通过签名统计扩展调用 Host 动作 `swb.reference.statistics.spectrum`。声明 `clockId`、`firstPosition`、`expectedSlots` 和 `periodNs`，提交带十进制字符串位置及数值的 `samples`。遗漏槽位即缺样。在 `window` 选 8 至 512 点的二次幂长度，设定不大于长度的 `hop`，选择矩形或周期 Hann 窗、保留均值或去均值，以及缺样跳过（`skip`）或补零（`zero`）。跨越末尾的不足窗保留尾部数量。每次最多 4096 个计划槽及 32 个完整窗。

已知金样用 1 ms 间隔输入 `0, 2, 0, -2, 0, 2, 0, -2`，选 8 点矩形窗。核对 1000 Hz 采样率、250 Hz 主峰和约 6.021 dB 幅度。直方图范围选 0 至 2、分两箱，低于范围的计数为 2，范围内依次为 4 和 2。另接八个缺样槽时，瀑布图第二行仍保留起止位置、相对时间与空窗标记。用混合正弦和周期 Hann 窗对照逐频点直接 DFT。相关命令为 `node --test scripts/reference-statistics.test.mjs`。签名 Host 用例在同一包中实际调用频谱动作并读回报告。

启用受信统计扩展，在插件详情展开「频谱与分布」，载入频率示例并计算。核对首窗 250 Hz、第二窗 500 Hz、第三窗全缺样，以及两端在内的分箱计数和上下溢出。运行 `pnpm test:ui e2e/browser/plugins.spec.ts --grep "professional spectrum" --workers=1`，以模拟 Host 的有界结果读取验证界面和选窗。设备实录和市场发行分别保留独立证据。

### 专业跨源 XY 与李萨如（VIZ-06）

通过高级统计签名扩展调用 Host 动作 `swb.reference.statistics.alignXY`。`x` 和 `y` 都要提供 `sourceId`、`clockId` 和按时间非递减的 `samples`，每轴最多 128 点。样本包含十进制字符串 `monoNs` 和 `value`，空值使用 `null`。已知采集中断在之后的第一个样本标记 `gapBefore: true`。以 X 的样本为输出位置，设置 `method: "exact"` 仅配对同一时刻，或用 `method: "linear"` 在同一连续区段的两个 Y 样本间插值。`maxGapNs` 为 X 时钟上的最大 Y 点间隔，超限也会断开连续曲线。

共享时钟使用同一 `clockId` 并省略 `anchors`。两个时钟分别读到同一同步事件时，传入 `{ "xMonoNs": "18000000000000000000", "yMonoNs": "100" }` 作为一对锚点。第二次同步事件定义漂移斜率。以上述锚点及 `{ "xMonoNs": "18000000000000000003", "yMonoNs": "102" }` 为例，Y 的一个纳秒对应 X 的 1.5 纳秒。Y 的 `100`、`101` 分别取值 `0`、`6` 时，X 时间 `18000000000000000001` 的插值为 `4`，权重为 `2/3`。报告保留两端时间和数组索引。连续图形按 `breakBefore` 断线。缺值、无精确匹配、区段断开、多个同刻 Y 候选或超过 Y 两端时核对报告原因。

运行 `node --test scripts/reference-statistics.test.mjs`，核对高位时间、比例、间隙、范围外和取消。使用相位差四分之一周期的正弦、余弦样本，比对两路时钟校准后的李萨如单位圆。四目标 CI 的 `native_node_dynamic_statistics_reads_windows_from_signed_package` 在相同签名安装上用真实 Host 验证插值报告。在工作台「插件」页展开已经启用且获得执行信任的统计窗口与 XY 包，打开「跨源 XY」。载入李萨如示例并对齐通道，核对 33 个配对点、两个时钟、同步锚点、比率和散点切换。用样本序号选择第二点，核对两条原始 Y 记录和权重。运行 `pnpm test:ui e2e/browser/plugins.spec.ts --grep "professional XY" --workers=1`，覆盖完整插件入口、结果摘要、键盘定位和非法 JSON 的焦点。在实时分帧或只读回放的「字段曲线」绘制当前范围，选择字段后分别「暂存为 X 轴」和「暂存为 Y 轴」。打开跨源 XY，载入暂存通道，核对原始十进制值、帧末接收时间和缺口。相同采集时钟可直接对齐，独立时钟先录入锚点。在结果中选点，核对暂存帧号、事件、字节范围和回放录制序号。撤回回放权限后，核对已载入的 JSON 与来源定位清除，重新授权时旧暂存不会恢复。实时与回放入口分别在 `framing-tool.spec.ts` 和 `replay-layout.spec.ts` 复验。独立设备和发行继续专项验收。

## 签名主题

按[签名运行时](#签名运行时与-sdk)准备固定 Node，并在独立环境运行 Host 和无头界面检查。

```sh
pnpm plugin-sdk:fixture
cargo test --locked -p serial-workbench-host --test client_parity native_node_dynamic_theme_ -- --ignored --test-threads=1 --nocapture
pnpm test:ui e2e/browser/theme-colors.spec.ts --workers=1
```

Host 用例通过实际 IPC 安装测试签名包、确认执行信任、启用、停用和撤权。核对目录的包和主题 ID、原归档摘要、颜色及实际配置查询。另测签名正确但含未知字段或违反发布者 schema 的资源被拒绝执行确认，以及通过执行确认的未签名包不提供主题。无头界面用受控 Host 回复核对选色、保存引用、归档变更和断线时的回退。原生桌面与真实配对浏览器的同源显示按阶段出口复验。

签名工具读取单独准备的 32 字节 Ed25519 测试种子，生成桌面安装夹具。

```sh
cargo run --locked -p serial-workbench-host --example sign_reference_theme -- .cache/plugin-sdk/examples/reference-theme/main.js <测试种子文件> <新ZIP绝对路径> theme-reference local-acceptance
```

## Host 软件验收

正式六场景 T01/T03/T04/T05/T06/T08 不随 workspace 测试自动执行。构建同源三程序和 harness，随后运行：

```sh
cargo build --locked -p serial-workbench-host -p serial-workbench-cli -p serial-workbench-mcp --bins
cargo build --locked -p serial-workbench-host --example software_scenarios
node scripts/test-host-scenarios.mjs --harness <harness绝对路径> --output <尚不存在的证据目录>
```

默认 harness 在 `src-tauri/target/debug/examples/`，Windows 带 .exe；从相邻 debug 查找正式程序。wrapper 只接受实际 600 秒 T06、六场景/18 断言、有效源与相对证据路径、telemetry 及全部自有进程退出记录。成功后才删除临时 profile，失败保留现场；POSIX 持有进程组有界停止，Windows 由持有的 Job 收容子进程。

Windows 的 `software_scenarios` 在专用 4 MiB 栈上启动 Tokio，普通 `cargo build` 即可准备验收程序。旧候选若出现 `0xC00000FD`，可用 `harness.log` 确认栈溢出后，仅以 `-C link-arg=/STACK:4194304` 重链该候选的验收程序。保留首次失败并用同一负载复验，Host、Node runtime 和性能预算沿用原候选。

| 场景 | 必须覆盖                                                 |
| ---- | -------------------------------------------------------- |
| T01  | 三客户端同会话，RX/TX hash，partial/unknown 不重放       |
| T03  | 客户端离开后任务继续，退出结算，重启 epoch 不重发        |
| T04  | 能力/逐字段配置结果、BREAK 清理和隔离                    |
| T05  | 写盘故障、轮转恢复、崩溃前缀；注入错误与真实满盘分别记录 |
| T06  | 慢读者隔离、控制响应、丢失核算及 600 秒遥测              |
| T08  | 离页继续录制、完成验证、只读回放/seek                    |

完整 JSON/断言名称由 [wrapper](../scripts/test-host-scenarios.mjs) 和 [harness](../crates/host/examples/software_scenarios.rs) 维护。样本须覆盖时长、单调时间与字节、相邻不超过 3 秒；RSS 为实际进程树，队列取 Host 指标，延迟取客户端单调时钟并按 nearest-rank 核对。11,520 B/s 是软件参考负载；记录实际目标、系统和程序哈希。

Node 组合负载在同一套六场景上复用 T06 的发生器、Raw 慢读者、控制遥测和录制。先运行 `pnpm plugin-sdk:fixture`，然后指定已校验资源目录及编译后的公开 SDK 示例。证据目录与基座运行分别提供。

```sh
node scripts/test-host-scenarios.mjs --harness <harness绝对路径> --output <新证据目录> --node-runtime <已准备的资源目录> --node-parser .cache/plugin-sdk/examples/t06-parser.js
```

发生器在录制、读者及签名解析任务就绪后启动。验收核对发生器、快速 Raw 读者、解析器、回放的字节与 SHA-256，以及派生页的全部偏移范围、慢读者过期和恢复。逐秒校验派生留存和读页占用、峰值与限额；读页排空后确认读页占用归零，历史峰值与留存样本仍可观测。Node 运行在独立私有 Host，并由实际 CLI 停止该 Host，再确认 Node 进程退出。组合 RSS 采集 Host、验收客户端及实际 Node owner，辅助进程另行取证。原始包、派生样本、逐秒控制及队列遥测、录制和退出证据随报告留存。

Ubuntu 手动 CI 在联网安装/构建后运行 `scripts/test-host-offline.mjs`，以独立 network namespace、原 runner UID/GID 执行同一六场景。前后核对命名空间、仅未启用 lo、无 IP/双栈路由及父环境不变，并从外部上传原始证据。失败不回退联网；本地单元测试只验证接线。

### 四目标签名解析器组合负载

在[手动 CI](../.github/workflows/ci.yml)设置 `runtime_preflight=true`、`runtime_preflight_suite=host-signed-t06` 和 `runtime_preflight_target=all`。每个目标从同一候选构建 Host、CLI、MCP 和 `software_scenarios`，用 `pnpm plugin-sdk:fixture` 准备解析器。六个场景使用同一组构建产物。T06 在固定 Node 上运行签名解析器并持续 600 秒。Linux 在断网命名空间经 `scripts/test-host-offline.mjs` 执行，Windows 和两种 macOS 架构经 `scripts/test-host-scenarios.mjs` 执行。

从 `host-signed-t06-<target>-attempt-<n>` 核对候选提交、目标架构、程序与解析器摘要和固定 Node 的清单摘要。逐目标检查发生器、快速 Raw、解析器和录制的字节与摘要一致。慢 Raw 读者报告缺口，派生读者从过期游标恢复，全部派生样本可读回，排空后的读页占用归零。控制延迟、队列峰值和实际进程树 RSS 应有连续样本，所有自有进程均须退出。Linux 在 `offline/` 下另有隔离前后的网络观察和运行收据。归档只收录合成场景证据，Linux 隔离目录中的临时文件、主目录和私有 profile 留在运行器。图表可见帧率、物理高波特率和发行长稳仍走各自验收。

候选 `d4e6698efbced0e9f7034802c6e771e148490b87` 在四个原生目标均通过六场景和 18 项断言。独立复核校验签名包内的解析器、逐条读回封存录制，并核对发生器、快速 Raw 读者、解析器及录制的字节与摘要。各平台收到 59 或 60 处慢读者缺口，派生游标恢复后读回全部样本，读页占用排空至零。每个平台记录 602 个遥测样本，13 个自有进程与独立统计的 Node 解析器进程均已退出。 [同候选四目标作业](https://github.com/YanChao001/serial-workbench/actions/runs/48953856061)

| 目标                | 负载时长（秒） |  接收字节 | 派生样本 | 控制往返 P95（毫秒） | 原始归档                                                                                              |
| ------------------- | -------------: | --------: | -------: | -------------------: | ----------------------------------------------------------------------------------------------------- |
| Windows x64         |        600.060 | 6,911,400 |      598 |                5.855 | [收据](https://github.com/YanChao001/serial-workbench/actions/runs/48953856061/artifacts/16607958631) |
| Ubuntu x64          |        600.053 | 6,911,302 |      599 |                2.236 | [收据](https://github.com/YanChao001/serial-workbench/actions/runs/48953856061/artifacts/16609095531) |
| macOS Apple Silicon |        600.070 | 6,909,481 |      542 |                4.300 | [收据](https://github.com/YanChao001/serial-workbench/actions/runs/48953856061/artifacts/16608823680) |
| macOS Intel         |        600.187 | 6,911,257 |      549 |                5.929 | [收据](https://github.com/YanChao001/serial-workbench/actions/runs/48953856061/artifacts/16609777119) |

Ubuntu 单独核对网络命名空间在负载前后保持隔离。运行身份为同一普通用户，只有关闭的回环接口，没有能对外通信的地址和路由。各归档仅包含候选收据和合成场景证据。

#### 背压与流控（PERF-04）

本次四目标的签名负载与既有慢盘、Raw 停止专项共同完成软件验收。慢读者的缺口不会改变快速读者和录制的数据。暂停数据卷写入后，录制到达独立队列上限会停止并释放额度，采集及快速读者继续收取。选择 Raw 停止策略时可观察到 `READER_OVERFLOW`。当前公开订阅以 `UNSUPPORTED_CAPABILITY` 拒绝源端流控请求，设备流控仍由用户明确配置。上述两个专项已在 `20c78f65` 的四目标 Rust 日志中独立查到通过，相关流与录制代码和用例逐文件等同于本次候选。本机以当前候选复验 `stream_budget` 和 `capture_integrity`，65 项通过，百万条压力用例沿用默认跳过。实体线路流控与正式发行继续验收。 [四目标策略日志](https://github.com/YanChao001/serial-workbench/actions/runs/48914613083) · [订阅契约](./contracts/stream-and-operations-v0.md#原始事件与独立-reader)

### Windows 签名解析器组合负载复验

2026-12-12 在 Windows x64 候选 `3ec3ad5d` 上，普通调试构建的验收程序在 T03/T08 前序场景出现 `0xC00000FD`。保留原日志，仅把验收程序重链为 4 MiB 栈。Host、CLI、MCP、签名解析器和固定 Node 资源的 SHA-256 在重试中一致。重试通过六场景和 18 项断言，所有 13 个自有进程均已退出。

采样持续 600.13 秒，共 602 个样本，实际吞吐约 11,518 B/s。发生器、快速 Raw 读者、签名解析器和封存录制均核对了 6,912,115 字节及同一 SHA-256。慢 Raw 读者得到 59 个缺口，解析读者确认 `CURSOR_EXPIRED` 后恢复，597 个派生样本全部读回，派生读页内存排空至 0 B。控制请求往返 P95 为 5.92 ms、P99 为 9.50 ms。Host、验收客户端与 Node owner 的进程树 RSS 峰值为 195.9 MiB。源、读者、录制队列峰值依次为 16.00、6.07、4.18 MiB。

输入摘要与首次失败在 `.cache/t06-current-node-3ec3ad5d/`。成功收据 `receipt-retry-stack/result.json` 的 SHA-256 为 `87fbd8c6a19bfc4ec19fb9ecd6860d59ff7d26dc5bcd7a951133c1cd215b888d`，`T06-samples.json` 的 SHA-256 为 `72ce3c473d7511c1fd5565fd5a1b7033f44dcd65728b58fbbda76052425490a1`。本轮覆盖 Windows 软件参考负载。实时 60 FPS、物理高波特率、其他平台与 72 小时发行长稳继续验收。

标准 Cargo 构建的 `07c91b1e` 验收程序保留 PE 默认的 1 MiB 栈保留，由专用线程以 4 MiB 栈运行。7 项 example 单测通过，随后六场景再次通过 18 项断言和 13 个自有进程退出核对。采样 600.09 秒，602 个样本，发生器、快速 Raw、解析器及封存录制均核对同一份 6,911,759 字节。慢读者报告 59 个缺口，派生读者从过期游标恢复并读回全部 597 项。控制响应 P95 为 5.72 ms、P99 为 10.06 ms，采样进程树 RSS 峰值 199.1 MiB。标准构建收据 `receipt-stock/result.json` 的 SHA-256 为 `1bc1faf2beefab0462d6453fe096d4eb6b172881fd52d5ad061a8107ec755cea`，对应组件摘要见 `input-stock.json`。

### 文本日志（LOG-02）

在录制工具的「回放与修复」中选择已封存录制，将导出格式设为「文本日志（TXT）」。用包含跨块文字及无效字节的样本检查逻辑行可直接搜索。验证接收时间、源时间及其回退标记、收发方向、转义与原始字节范围。切换到 CSV 或 JSONL 时核对 TXT 设置与目标文件分别保存。脱敏录制的 TXT 只包含已变换正文与省略记录。 [TXT 格式](./contracts/capture-container-v0.md) · [录制工具检查](../src/features/workbench/capture-tools.test.tsx)

Windows x64 实现候选 `547f31de0220d1707d32000ee52ad45e44e3c893` 通过 `cargo test --locked -p serial-workbench-host --lib capture::text_export` 的 9 项和 `cargo test --locked -p serial-workbench-host --test capture_api_host` 的 23 项，后者有 14 项依默认配置跳过。通过实际 Host 保存及独立文件读回核对 TXT 字节、方向过滤、源时间回退与脱敏。另用中英文无头 Chromium 在 1240 和 420 px 窗口检查格式及选项，截图在本机 `.cache/log02-ui-results/`。两个 Rust 日志的 SHA-256 依次为 `69dc2407965ae0aed38632c380aadebbd769a71c01c91681a35c8ea0ef59c3c5` 和 `d5cb347eb847b92c3a0c497230b55229eb239ec4b33e3cbec9c2f331da27546b`。各平台原生保存对话框、物理串口及正式发行按适用范围续验。 [交付 PR #289](https://github.com/YanChao001/serial-workbench/pull/289)

### 结构化日志（LOG-03）

在串口工作台的录制工具中打开「回放」，选择已封存的录制和导出位置。CSV、JSONL 随应用提供。安装并启用独立签名的 SQLite 录制导出插件后，同一格式菜单提供 SQLite。先选格式再选其对应的目标文件，切换格式时保留各自选过的位置。停用插件后先确认 SQLite 选项与目标消失，再导出 CSV 或 JSONL。 [录制工具检查](../src/features/workbench/capture-tools.test.tsx)

软件验收使用当前候选的固定 Node。将包含 `runtime/` 的目录设为 `SWB_NODE_RUNTIME_TEST_ROOT`，将当前 Rust 目标三元组设为 `SWB_SQLITE_LOG_TARGET`。macOS 同时将 `runtime/node-image.json` 的绝对路径设为 `SWB_NODE_RUNTIME_BUILD_IMAGE`。运行 `node scripts/ci-sqlite-log.mjs`。测试通过本机 Host 安装、确认执行信任并启用独立签名包，导出超过 1 MiB 的数据库。以独立 SQLite 连接执行 `integrity_check`，核对首末记录、超过 JavaScript 安全整数范围的来源序号、150 KB BLOB 和录制指纹。重复请求应返回同一回执，另一次请求写入已有目标应报冲突且保留原文件。成功后私有暂存目录应为空。四个目标的 `sqlite-log-host-<target>-attempt-<n>` 收据带候选、运行时和包摘要。 [可复现实验](../scripts/ci-sqlite-log.mjs) · [数据批次回归](../scripts/sqlite-log-export.test.mjs)

里程碑工作流使用 `sqlite_log_e2e` 开启上述定向验收。实机取证使用经允许的已知串口字节。保留发送和接收样本、原录制指纹、导出回执及独立 SQLite 查询结果，核对原始字节与录制坐标。市场分发和正式签名安装使用各自的发行候选。

候选 `e3a424cd` 在 Windows x64、Ubuntu x64、macOS arm64 和 macOS Intel 通过软件验收。四份签名 Host 收据均记录 1,200 条、超过 1 MiB 的数据库、64 位源序号、幂等回执、拒绝覆盖及暂存清理。第二次尝试定向复跑 Ubuntu 原生崩溃恢复及 macOS Intel 的 Rust 作业，四目标原生桌面及最终质量门禁通过。 [最终门禁](https://github.com/YanChao001/serial-workbench/actions/runs/47746730440/attempts/2) · [Windows x64](https://github.com/YanChao001/serial-workbench/actions/runs/47746730440/artifacts/16030123965) · [Ubuntu x64](https://github.com/YanChao001/serial-workbench/actions/runs/47746730440/artifacts/16030945541) · [macOS arm64](https://github.com/YanChao001/serial-workbench/actions/runs/47746730440/artifacts/16030390070) · [macOS Intel](https://github.com/YanChao001/serial-workbench/actions/runs/47746730440/artifacts/16035177467)

Windows x64 候选 `e3a424cd` 在 COM5 短接回环（115200 8N1，无流控）持续收发 120.316 秒，每个方向 788,480 字节，封存 4,015 条记录。独立签名包将实录导出为 4,755,456 字节的 SQLite。独立只读连接通过 `integrity_check`，按录制顺序核对双向字节摘要、字节范围、首末事件、写入意图和终态回执。按同一请求重放得到原回执。封存副本按源文件 SHA-256 核实，导出指纹与该副本一致。SQLite 收据 SHA-256 为 `03b14a03eec81d126885c730256d62d9458c76c661679e65d1b98d33b8a08091`，本机原件在 `.cache/log03-com5-e3a424cd/`。 [实机证据索引](https://github.com/YanChao001/serial-workbench/pull/236)

### 自动命名与分卷（LOG-04）

从串口工作台的录制入口打开保存对话框，核对建议名称包含打开会话的端口、实时波特率、UTC 时间及短标识。同秒打开两次时建议名称不同。选用已存在的录制目录时，新建拒绝写入，原录制指纹保持一致。按默认阈值，待写记录会使当前卷超过 64 MiB，或距该卷首条记录已满 60 分钟时，Host 将完整记录写入下一卷。

运行 `cargo test --locked -p serial-workbench --lib file_resource_commands::tests::capture_name` 校验文件名和实际日期边界。运行 `cargo test --locked -p serial-workbench-host --test capture_integrity --test capture_storage_limits`，用短阈值分别触发时间和大小分卷。独立校验卷及索引，逐条比对记录序号、原始字节范围与回放正文。样例使用 UTC 午夜前后的接收时间并模拟系统时钟回拨，核对换卷继续按单调录制时间。用同名路径重复新建并核对原件指纹。 [录制容器格式](./contracts/capture-container-v0.md)

Windows x64 候选 `94785ceeabde28ce3b8aa0e0f82adcca29212d86` 通过桌面命名测试 4 项、Host 录制完整性与容量测试 36 项，以及工作台入口和桥接测试 33 项。Host 另有 1 项规模测试按默认配置跳过。两个 Rust 日志的 SHA-256 依次为 `e4e0e8a6a102a655a655cceb3a4bb94b94d7f71d0468293f5941894bf6edb5c7` 和 `f33998fc48948be6b3d35b3c47a04d238534f2b091ae54170299e985754a5d2f`。各平台真实保存对话框、物理串口长跑及发行按适用范围续验。 [交付 PR #290](https://github.com/YanChao001/serial-workbench/pull/290)

### 追加与覆盖（LOG-05）

在「录制」选择写入方式。新建由保存对话框选择路径，追加和覆盖由目录选择器选择既有录制。先完成一段录制，再改变同一会话的串口参数，确认追加拒绝且指纹仍一致。恢复原设置再追加，核对原卷和索引逐字节相同，同一录制发布新修订，旧修订被拒绝。通过只读回放核对暂停期间的配置事件被 `capture_paused` 缺口覆盖，新接收字节与已发送的样本一致。

覆盖使用当前目标指纹并要求显式确认。尝试以过期指纹覆盖，确认拒绝且目标目录无变化。正确覆盖从单独候选开始，在校验接收内容后才发布新录制，原卷、索引、清单在历史目录逐字节保留。核对异常退出时的已验证前缀及同名路径冲突。 [Host 录制测试](../crates/host/tests/capture_api_host.rs) · [容器验证测试](../crates/host/tests/capture_integrity.rs)

界面用中英文窄窗和宽窗检查录制、回放及 TXT 选项。标签和控件同行，控件的两侧边缘和高度一致。文件选择器的图标按钮贴右，长文件名可聚焦选中。文件传输、工作区和实验包导入复用文件行，在极窄窗口验证单列回退。 [工具窗布局测试](../e2e/browser/workbench-tool-layout.spec.ts)

Windows x64 实现候选 `14b04a1b6276e0e7a0323af19d2da098c2a2d6bf` 通过 67 项 Host 录制、完整性、恢复和容量测试，另有 15 项按默认配置跳过。还通过 15 项桌面文件选择授权测试、55 项前端单测及 18 项无头 Chromium 定向测试。浏览器覆盖中英、浅深、窄窗和 320 px 时的单列回退。主截图在 `.cache/log05-browser-final-results/`，附加验证在 `.cache/log05-related-results/`。Host 与主浏览器日志的 SHA-256 分别为 `8a5418d545b94643955d476efd352e033cac9034e4e9183f2d39b1caa0b34716`、`22a996e2d574aaea2c3d4ab777dfe6679ec7b9a0a572e80bc81a7f5cfbb0580b`。各适用平台的真实系统对话框、物理串口和发行继续验收。 [交付 PR #291](https://github.com/YanChao001/serial-workbench/pull/291)

### 异步写盘（LOG-06）

用 `cargo test --locked -p serial-workbench-host --test capture_integrity --test capture_storage_limits --test capture_recovery --test capture_api_host` 验证录制线程和独立 Raw 读者。慢写入夹具阻塞数据卷，在队列溢出前后核对读者仍按序收到事件、录制队列受限并释放额度。容量、预留空间与注入的磁盘已满错误分别验证。部分写入保留失败卷，校验仅恢复完整的已提交前缀。

在磁盘同步处阻塞并注入失败。检查状态查询可报告写入 2 条、刷新 2 条、同步 1 条、独立验证 0 条，持久任务进度仍为 1 条，另一个读者仍能收到新事件。放行后检查停止回执为写盘失败，独立扫描仍只验证第一条。Windows 另外复验清单的只读与共享句柄保护。录制状态面板显示四种水位。 [Host 录制完整性](../crates/host/tests/capture_integrity.rs) · [状态面板](../src/features/workbench/capture-status.test.tsx)

物理串口复用 [Windows 串口持续收发与录制](#windows-串口持续收发与录制)，保存最终四种水位并与封存回放逐事件对照。故障注入与实际文件系统耗尽各自取证。

Windows x64 候选 `2bcf3f337c21e2a9d29da871c7fd302576ab175a` 通过 Host 的录制 API、完整性、恢复、存储限额和 Windows 元数据保护共 71 项，另有 15 项按默认配置跳过。状态及回放面板的 Vitest 共 30 项通过。Host 和界面测试日志 SHA-256 分别为 `ebc6d89cdc4703a6f2990bde8c01829aa8365719d934df5736adafa294057115`、`e585303ccd64b1c12e9f48b9660c79d7e75a6c98014371bce00dcea5bb6822f8`。 [交付 PR #292](https://github.com/YanChao001/serial-workbench/pull/292)

同一候选在已授权的 Windows CH340 COM5 短接回环以 115200 8N1 无流控持续 120.084 秒，双向各 774,144 字节，378 个发送回执，无未知区间。封存 3,889 条记录，四种水位均为 3,889。独立 Node 读回核对卷摘要、记录摘要、索引和收发字节。Host 与独立读回收据 SHA-256 分别为 `e99bc2b818dbc0f67c327a1887124d82306f34276119e49bf628854d2a772899`、`d36e813b6214103e5b5438be668be632142b3fc79ac999fc6773c983d2ee482b`，本机证据在 `.cache/log06-com5-retry-20261208-112913/`。首次回环出现接收字节与样本不一致，日志 SHA-256 为 `65473aeae50c933728d168784ef05fe6c3f6422e11a2bbaaf1c397059c97b0cf`，复跑通过，首次差异原因待查。故障注入覆盖慢盘与写满错误。真实文件系统耗尽、其余适用平台和发行继续验收。

### 磁盘保护（LOG-11）

用 `cargo test --locked -p serial-workbench-host --test capture_storage_limits` 核对录制的容量、预留、记录数及卷数。夹具读取目标盘的实际可用空间，并调整测试预警阈值验证空闲时先告警。分别触发三个硬限制，独立扫描已提交前缀并检查原件指纹，核对并行录制仍继续。跨卷用例比较保护前卷数与归档实际可读的记录数。 [Host 磁盘保护测试](../crates/host/tests/capture_storage_limits.rs)

用 `pnpm test:ui e2e/browser/lan-access.spec.ts e2e/browser/workbench-tool-layout.spec.ts e2e/browser/m1b-observability.spec.ts --workers=2` 核对记录工具和配对路径。关闭录制面板后接收一次低空间通知，收发区位置保持稳定。重开面板检查可用空间、预留和卷数，终态的具体停止原因另由组件测试核对。 [浏览器回归](../e2e/browser/lan-access.spec.ts) · [状态面板回归](../src/features/workbench/capture-status.test.tsx)

Windows x64 实现候选 `412644ddf07781ccaef2e2b6afa889d4a41be15d` 通过 69 项 Host、41 项组件及 17 项无头 Chromium 检查。Host 按默认条件跳过 16 项，浏览器跳过 1 项需另行启用的回放图表用例。两套契约生成检查与 TypeScript 检查通过。Host、组件和浏览器日志 SHA-256 分别为 `90a64d9f202d6c27a8f789687bfb463e0f3c8d85527253ebd465e00c2e547b50`、`e3cedabc00b68e226f046117b7d9ea8a2ff86287e417229e78a9faed0f3e87b3` 和 `fc997b2ba7993403a699369cd9c1417083c55295cf79cf413b0ffa5f0a14bd2d`。实际文件系统耗尽和四平台发行继续验收。 [交付 PR #295](https://github.com/YanChao001/serial-workbench/pull/295)

### 崩溃安全（LOG-12）

用 `cargo test --locked -p serial-workbench-host --test capture_recovery --test capture_integrity --test capture_api_host` 检查跨卷半记录。第一、二卷完整，第三卷被截断，第四卷保持完好。只另存前两条并核对可读字节区间、恢复副本的未完成状态及原指纹。查询与提交均拒绝占用目标和源目录内的目标，拒绝时保留原件及已有目标。用 `cargo test --locked -p serial-workbench-host --lib capture::` 检查复制中的源变化以及发布前撤销源读取或目标写入。 [跨卷与冲突](../crates/host/tests/capture_integrity.rs) · [Host 入口](../crates/host/tests/capture_api_host.rs)

Windows x64 实现候选 `9763e761d556fec079e85460b1f8887bec93fd25` 通过 65 项 Host 集成测试和 37 项 Host 单测。集成测试按默认配置跳过 16 项，Host 单测按录制模块筛选。恢复预览、独立选择和实际收据通过 41 项组件及 17 项无头 Chromium 检查。Host 集成、Host 单测、组件和无头回归日志的 SHA-256 分别为 `1722fc739afbbf5a1728857378d73f0bbe2500cd87d31b4feb991beb084cfa32`、`902a6432dc15e5b21c9329aea3d55f2b5bacb710190850696b86f7e000ed15c4`、`dd7ff72053388a2f7c96cb816a2a03888670086364fc38a17218f377ff3e735d` 和 `315b52d2e631007a4b2705690c5b9aa397416c980842742481f7bb80de70cc56`。 [交付 PR #296](https://github.com/YanChao001/serial-workbench/pull/296)

同一候选的隔离 Windows Host 使用已授权的 COM5 短接回环，线路为 115200 8N1、无流控。实际终止进程后 Host 代次从 1 增至 2，旧任务为 unknown，零子任务、零重发。只读标签显示「录制未完成」，保留 3 条验证前缀以及双向各 6 字节 `00 FF 52 58 0D 0A`。另存后原清单、索引和卷逐文件一致。COM5 收据 SHA-256 为 `bb80e0a990fb5ed4765a508f9093a5f5221001eab6278a5f2ea359ced08389cc`，使用该收据的无头回归日志 SHA-256 为 `077ee550c75f714fe2ca6e5c99955888e337a6977fe1a36cae4fc60a658393ce`。整机断电与正式发行继续按里程碑验收。 [COM5 复验步骤](#windows-com5-实机恢复)

### 日志来源和时间基准（LOG-13）

用 `cargo test --locked -p serial-workbench-host --lib capture::` 与 `cargo test --locked -p serial-workbench-host --test capture_api_host --test capture_integrity --test capture_storage_limits --test replay_readonly` 核对源身份、格式与权限。跨记录 UTF-8 样本包含主机读取、设备与采样时钟。对照源事件与 JSONL、CSV 中的序号、配置修订、字节范围和时钟，在缺口与断连处复核记录。续录保持历史格式与未知设备，已登记设备变化时拒绝写入。独立读盘按照清单检查设备登记和新卷格式。 [跨记录导出](../crates/host/src/capture/text_export_tests.rs) · [独立录制格式](#独立录制格式)

用 `pnpm test:ui e2e/browser/replay-layout.spec.ts` 打开回放详情，选择记录并读取跨多个分块的正文。在「录制来源」展开采样时钟，核对 64 位单调时间、分辨率、同步方式和来源设备。再选一条发送回执，核对接纳范围和设备确认。过程中比较弹层尺寸及收发区坐标，并检查没有原始 JSON、校验值或操作 ID。尾部查询使用同一来源详情。 [界面回归](../e2e/browser/replay-layout.spec.ts)

Windows 短接回环沿用[已授权端口步骤](#原始字节日志log-01)。设置 `SWB_TEST_LOG13_LOOPBACK_PORT` 为已授权端口，设置 `SWB_TEST_LOG13_OUTPUT` 为未创建的本机绝对路径。运行 `cargo test --locked -p serial-workbench-host --test capture_api_host serial_loopback_capture::windows_serial_loopback_preserves_capture_provenance -- --ignored --exact --test-threads=1`。逐事件对照实录、只读回放及 JSONL 的设备 ID、RX/TX、序号、配置修订、主机读取时钟和独立的录制时间。设备与采样时钟由软件夹具核对，实体设备提供相应时钟时按其能力继续验收。 [实机录制与对照](../crates/host/tests/support/serial_loopback_capture.rs)

Windows x64 实现候选 `0013690129ff430ede6d900214b48fa234947895` 通过 38 项 Host 录制单测、71 项 Host 集成检查、20 项 Node 独立读盘、40 项组件测试和 31 项无头 Chromium 检查。独立 Node 验证了实际 Host 的 0.5 脱敏录制。生成契约与绑定、TypeScript 及修改文件的 ESLint 和格式检查通过。采样时钟截图 SHA-256 为 `88417a6fa4486e0f5dac951546deda7b4e959ef8277958a1b748f1bee4f08451`。 [交付 PR #298](https://github.com/YanChao001/serial-workbench/pull/298)

已授权的 Windows COM5 以 115200 8N1、无流控通过双向各 4,096 字节的短样本验收。封存 20 条记录，实录、只读回放及 JSONL 的设备 ID、序号、配置修订、方向与 `host_read` 时钟一致。收据和 JSONL 的 SHA-256 分别为 `593ecd5dac4f1fad5a72855a4801087b4210ede5fabfaf8a78127d4ad190517b`、`ccb02b11a6f2b6cdf788458c22e39d545d4a19c1f7b0d4c0b80269f57226739a`。本机证据在 `.cache/log-13-provenance-com5-20261208-140804/`。同一端口的短脱敏录制、导出及独立读盘也通过。实机收据和独立读盘报告的 SHA-256 分别为 `611624ac2fcb5dc24b484a3d44554c505116ac65fbce7da6fa8fc5704d5e6288`、`5971bf2c7edbb85e52b62f90c5ff135e37ba85f4d2008ce997a0d434eb9dd0b7`。持续回环两次分别在第 70、141 段出现 RX 字节不一致，复跑日志 SHA-256 为 `65be1dd6593c89c58d1f5d1e9ffa74820ac7046d51fda4c8686058e9ac3f2187`，差异原因仍待查。设备与采样时钟的对应实机、持续回环以及四平台正式发行继续验收。

记录详情复验使用 880 px 英文深色、1,240 px 英文和 420 px 中文窗口。打开详情即可选择记录。读取正文后焦点回到记录选择器，选中发送回执可读出接纳范围，切换或展开来源时弹层尺寸和收发区坐标保持一致。49 条同页其他记录的详细内容无需一起绘制。无头 Chromium 的 10 项回放测试、149 项定向单测及类型、样式检查通过。日志 `.cache/replay-record-details-20261209-0305/layout-final.log` 的 SHA-256 为 `615feff443b5a9602a701afe5abd5d7fe2b9f4148bfbddeb3a3d42c0fbc29712`，中文窄窗截图的 SHA-256 为 `57fcc41e9c7c4f844f7afb9f2358a42cd1c1dddfa36e770baeca8261eb4b4196`。

同一产物通过 4 项录制尾部界面检查，覆盖录制来源、窄窗、撤权和晚结果。需真实崩溃收据的用例在本轮跳过。`.cache/replay-record-details-20261209-0305/capture-tail-final.log` 的 SHA-256 为 `d476c81845560444efd9f4f6d5b1db9a648f917cf6ba94b33f6a83411a13c4ec`。 [记录详情 PR #316](https://github.com/YanChao001/serial-workbench/pull/316)

### 原始字节日志（LOG-01）

运行 `pnpm build:web`，准备当前平台已校验的固定 Node 资源目录，设为 `SWB_NODE_RUNTIME_TEST_ROOT`。在 macOS 上，将同一资源目录下 `runtime/node-image.json` 的绝对路径设为 `SWB_NODE_RUNTIME_BUILD_IMAGE`，供 Cargo 编译验收用例。设置 `SWB_TEST_MAPPED_CAPTURE_OUTPUT` 指向新的证据目录，再运行以下用例。

```sh
cargo test --locked -p serial-workbench-host --test capture_api_host paired_browser_maps_signed_tcp_bytes_and_keeps_raw_recording_and_receipts -- --ignored --test-threads=1
cargo test --locked -p serial-workbench-host --test capture_integrity --test capture_recovery --test capture_storage_limits --test stream_budget -- --test-threads=1
```

无头 Chromium 通过真实 Host 配对后使用签名 TCP 传输。独立对端写入带退格、CR 和 LF 的已知字节，并核对收到的八字节 TX。分别从 Raw 和封存后的只读回放读取两种方向，逐事件核对原字节、会话代次与序号。以 TX 的操作 ID 查询终态，对照最终字节、接纳范围 `[0, 8)` 和未知范围。收据同时记录录制指纹、验证前缀与源连续性。里程碑的四个 Rust 作业各自上传 `mapped-capture-<target>`，包含同一目标的 Host 收据、配对浏览器收据和测试日志。

三类缺口分别验证。声明的源缺口可完整封存，独立复核确认源不连续。数据卷部分写入返回 `CAPTURE_IO_FAILED`，验证前缀停在已提交处。慢 Raw 读者收到带精确事件范围与 RX 字节范围的 `reader_overflow`，快速读者和录制消费者仍给出与发生器一致的 SHA-256。

部分和未知写入复验先运行 `pnpm plugin-sdk:fixture`，设置 `SWB_TEST_NODE_SDK_FIXTURE` 为本次构建的 `.cache/plugin-sdk/examples/native-parity.js` 绝对路径。运行 `cargo test --locked -p serial-workbench-host --test client_parity native_node_dynamic_transport_preserves_mapped_tx_on_partial_and_unknown_writes -- --ignored --test-threads=1 --nocapture`，核对实际对端字节、原 Raw 和档案回执，以及原请求重试沿用同一操作。

候选 `5de045db` 在 Windows x64、Ubuntu x64、macOS ARM64 和 macOS Intel 通过三个缺口场景，并核对了独立 TCP 对端的双向原始字节、八字节 TX 终态和三条封存验证前缀。 [Windows x64](https://github.com/YanChao001/serial-workbench/actions/runs/47214521632/artifacts/15781767255) · [Ubuntu x64](https://github.com/YanChao001/serial-workbench/actions/runs/47214521632/artifacts/15782332174) · [macOS ARM64](https://github.com/YanChao001/serial-workbench/actions/runs/47214521632/artifacts/15782811499) · [macOS Intel](https://github.com/YanChao001/serial-workbench/actions/runs/47214521632/artifacts/15785220631)

#### Windows 串口持续收发与录制

准备一只已将 TX 和 RX 短接、允许写入测试数据的串口适配器。用例以 115200 8N1、无流控打开指定端口，用确定性二进制数据持续发送和回环接收至少 120 秒。将下例的端口改为获准使用的端口，证据目录每次使用新路径。

```powershell
[void][IO.Directory]::CreateDirectory((Join-Path $PWD '.cache'))
$env:SWB_TEST_LOG01_LOOPBACK_PORT = 'COM5'
$env:SWB_TEST_LOG01_OUTPUT = Join-Path $PWD ".cache/log01-com5-$(Get-Date -Format 'yyyyMMdd-HHmmss')"
cargo test --locked -p serial-workbench-host --test capture_api_host windows_serial_loopback_records_sustained_bytes_and_receipts -- --ignored --test-threads=1 --nocapture
```

从实时 Raw 按序读到每笔发送的意图、最终接纳回执及完整回环 RX，再封存录制。核对每笔操作与对应的字节范围、两个方向的累计字节、归档验证前缀以及回放与实时事件的一致性。保存 `receipt.json` 和 `serial-loopback.swbr` 原样副本，收据包含串口配置、实际时长、每方向字节数、载荷 SHA-256、封存指纹和各归档文件的摘要。支持速率矩阵、独立物理双机持续负载、接入故障和正式签名安装各用相应场景补齐。

### 会话崩溃恢复（SESS-06）

复用[签名定时发送的异常退出用例](#日历定时任务auto-08)及它的隔离 Host 和固定 Node 布局。先在 Virtual Echo 录制 `00 FF 52 58 0D 0A` 的双向原始字节，保存包含录制引用的工作区。接收到录制任务的已同步进度后，武装一项未来发送，再终止测试启动的 Host。用同一 profile 重启，跨过旧时隙及宽限期，核对旧任务仍为 `unknown`，新会话零写入、零回显。

从原工作区 revision 读取保存的录制引用。状态与只读尾部均报告未完成，完整同步的前缀仍通过容器校验。核对历史 Host 和会话代次、实际收发字节与 TX 操作 ID。显式恢复到新目录后，核对新副本的记录与原前缀一致，清单记录原指纹，逐字节复查原清单、索引和数据卷。恢复前后新会话仍无收发，显式安排新任务后才出现一笔收发。四目标里程碑 Rust 作业随运行时收据上传 `session-crash-recovery/receipt.json`。

将 `SWB_TEST_SESSION_CRASH_RECEIPT` 指向本轮隔离 Host 的 `session-crash-recovery/receipt.json`，用 `pnpm test:ui e2e/browser/capture-tail.spec.ts --workers=1` 检查工作台恢复的只读标签。四目标 Rust 作业复用该目标的进程收据执行这一场景，将进程收据、浏览器日志、截图和 Axe 结果保存到 `session-crash-workbench-<target>`。即使容器校验通过，也要显示「录制未完成」并保留已验证的接收内容。覆盖权限撤销、工作区替换和晚结果，核对恢复标签未发送设备操作。正式签名安装候选按同一路径验收。

候选 `5de045db` 的 Windows x64、Ubuntu x64、macOS ARM64 和 macOS Intel 进程与配对工作台收据已核对。恢复后工作区修订为 1，原件保留三条验证前缀，旧任务零重放。无头工作台显示未完成的只读历史，Axe 检查通过。 [Windows x64](https://github.com/YanChao001/serial-workbench/actions/runs/47214521632/artifacts/15781652313) · [Ubuntu x64](https://github.com/YanChao001/serial-workbench/actions/runs/47214521632/artifacts/15782397096) · [macOS ARM64](https://github.com/YanChao001/serial-workbench/actions/runs/47214521632/artifacts/15782536870) · [macOS Intel](https://github.com/YanChao001/serial-workbench/actions/runs/47214521632/artifacts/15784836115)

#### 隔离原生桌面恢复

仅在隔离原生环境或安排好的前台时段运行 `pnpm e2e:build --with-node-runtime` 和 `pnpm test:e2e --interactive --skip-build --session-crash`。该阶段先保存包含录制引用的默认工作区，等待六字节收发进入同步前缀，武装定时发送并终止本次启动的 Host。使用同一 profile 启动 Host 和桌面，由工作台首次加载默认工作区。核对新 Host 代次、原修订、只读标签、录制未完成、HEX 原字节和发送禁用。

超过旧时隙和宽限期后，以只读方式核对操作账本中没有新增设备打开、发送或恢复副本操作，旧任务保持 `unknown` 且没有子任务。核对原件清单、索引和数据卷的摘要，并保留 `crash-seed.json`、`native-session-crash.json`、原生截图与日志。四目标里程碑的原生桌面作业执行本专项，产物不含隔离 profile。

候选 `5de045db` 的四个原生桌面作业均通过。四份收据核对了同一配置的工作区修订、Host 代次从 1 到 2、原录制的三条验证前缀和可见 HEX 字节。原件摘要一致，旧任务零子操作且未重放。 [Windows x64](https://github.com/YanChao001/serial-workbench/actions/runs/47214521632/artifacts/15778849151) · [Ubuntu x64](https://github.com/YanChao001/serial-workbench/actions/runs/47214521632/artifacts/15778658526) · [macOS ARM64](https://github.com/YanChao001/serial-workbench/actions/runs/47214521632/artifacts/15778003764) · [macOS Intel](https://github.com/YanChao001/serial-workbench/actions/runs/47214521632/artifacts/15778254972)

#### Windows COM5 实机恢复

准备有已验证固定 Node 资源的同源 Host 布局。将下例的 Host 路径指向该布局。COM5 必须已短接回环并允许测试写入，端口参数为 115200 8N1、无流控。每次使用新的证据目录。

```powershell
$env:SWB_TEST_CALENDAR_HOST_BIN = (Resolve-Path 'src-tauri/target/x86_64-pc-windows-msvc/release/serial-workbench-host.exe').Path
$env:SWB_TEST_CALENDAR_CRASH_OUTPUT = Join-Path (Get-Location).Path '.cache/sess06-com5-new'
$env:SWB_TEST_CRASH_LOOPBACK_PORT = 'COM5'
cargo test --locked -p serial-workbench-host --test startup_main calendar_process_recovery::physical_capture_recovers_after_host_process_loss -- --ignored --exact --test-threads=1 --nocapture
$env:SWB_TEST_SESSION_CRASH_RECEIPT = Join-Path $env:SWB_TEST_CALENDAR_CRASH_OUTPUT 'receipt.json'
pnpm test:ui e2e/browser/capture-tail.spec.ts --workers=1
```

试验在隔离 profile 中运行。等待回环和对应 Raw 记录全部同步，再终止该测试创建的 Host。重启后逐条比对复验前缀与断线前 Raw 的数据、序号、接纳回执和源端时钟。新会话跨过旧计划的执行窗口，确认零收发，再验证一次明确发起的新任务。检查恢复副本的清单指向原指纹，原件清单、索引和卷的字节保持相同。

实机收据包含恢复的工作区和实际验证尾部。无头工作台以这两份响应启动，核对「录制未完成」、只读 HEX、原草稿和零设备操作。原录制和恢复副本随 Host 收据保存，实机截图和无障碍结果在浏览器测试产物中。适用平台和正式安装按里程碑取证。

Windows 候选 `0830972` 通过 COM5 实机、Virtual Echo 恢复、生产启动与签名日历回归，以及 5 项无头 Chromium。实机 Host 实例从 1 到 2，旧任务为 `unknown`，3 条已同步记录与原件摘要一致。Host 收据 SHA-256 为 `2c26c11fcc1607eda7abc4da930042a3eab6bf91d005223f1dcaffb2d14673a1`。原件、副本、收据与工作台截图保留于 `.cache/sess06-serial-recovery/501b8e6f/`。 [交付 PR #203](https://github.com/YanChao001/serial-workbench/pull/203)

### 只读回放控制

用 `cargo test --locked -p serial-workbench-host --test replay_readonly --test capture_integrity` 复验 LOG-08。用可控时钟核对播放中切换倍率、暂停期间调整及跳转后的精确到期点。打开同一录制的两个 reader，检查断点只影响对应游标。核对单步保持暂停、未跨过下一条记录、大记录可按引用读回原始 JSON 和摘要，以及预算不足时游标保留。控制终态沿用原回执格式，单独查询状态不会推进游标。

用 `pnpm exec vitest run src/features/workbench/replay-panel.test.tsx` 和 `pnpm test:ui e2e/browser/replay-layout.spec.ts --workers=1` 复验界面。通过工作台的录制入口打开只读回放，检查原时序、最快、暂停和跳转。调整倍率，设置记录断点，读取至断点，再单步读取保留原始来源的下一条记录。恢复、清除断点和读取失败均检查当前 reader 的展示和精确会话代次。

Windows 使用 `main@1dbb7d1b` 复验。7 项只读回放、31 项录制完整性、19 项面板单测和 10 项无头 Chromium 用例均通过。完整性测试按原有设置跳过百万条长测，该规模的结果见[百万行基准](#大缓冲渲染与百万行基准disp-15perf-06)。补跑 `cargo test --locked -p serial-workbench-host --test capture_api_host trusted_capture_keeps_independent_owner_after_client_disconnect_and_replays_raw` 也通过，用真实 Host 和 Virtual Echo 核对客户端断开后继续录制、重新查询和回放原始字节。浏览器的控速、断点和单步使用工作台夹具。对应 `windows-host.log`、`windows-panel.log`、`windows-browser.log` 和 `windows-host-raw-replay.log` 在 `.cache/replay-readonly/`。

原生验收在隔离桌面中用系统文件选取打开已封存录制。按同一已知记录序列复跑变速、断点、单步和跳转，核对缺口及未知 TX 在工作台仍保留。四目标原生软件收据和实际串口源的复验范围见本节后续记录。正式签名安装候选仍待验。

`native_preflight_target=replay-readonly` 使用十条记录的封存样本。从工作区打开回放，验证单步仍暂停，200% 变速后停在第 3 条之前，再切回最快。跳转并单步读取第 6 条未知 TX 和第 9 条缺口，核对详情中的原始来源与事件范围。读完尾记录后复算档案摘要，并核对独立 Virtual Echo 零新增事件。原生收据保存为 `native-replay-readonly.json`。

Windows x64、macOS ARM64 和 macOS Intel 的原生收据来自候选 `366780fc`，Linux x64 的定向收据来自 `c2163a5c`。两候选的产品代码与样本相同。四份收据独立核对事件范围 `[8, 10)`、未知 TX 的源代次、档案索引和数据卷摘要。实际串口源的只读复验见下节。正式签名安装候选继续按适用条件验收。 [Windows x64](https://github.com/YanChao001/serial-workbench/actions/runs/47016897024/artifacts/15678327350) · [macOS ARM64](https://github.com/YanChao001/serial-workbench/actions/runs/47016897024/artifacts/15677903420) · [macOS Intel](https://github.com/YanChao001/serial-workbench/actions/runs/47016897024/artifacts/15676589167) · [Linux x64](https://github.com/YanChao001/serial-workbench/actions/runs/47041049734/artifacts/15688440985)

#### COM5 封存录制的只读回放

复用 [Windows 串口持续收发与录制](#windows-串口持续收发与录制) 输出的 `receipt.json` 与 `serial-loopback.swbr`。把输入环境变量设为这两个条目的共同目录，输出使用新路径。

```powershell
$env:SWB_TEST_LOG08_INPUT = (Resolve-Path '.cache/log01-serial-loopback/20261204-023146-com5').Path
$env:SWB_TEST_LOG08_OUTPUT = Join-Path $PWD ".cache/log08-com5-$(Get-Date -Format 'yyyyMMdd-HHmmss')"
cargo test --locked -p serial-workbench-host --test capture_api_host physical_serial_archive_replay_preserves_timing_and_read_only_controls -- --ignored --test-threads=1 --nocapture
```

隔离 Host 通过操作回执和 Raw 接口核对两条相邻实机事件的原速与 200% 到期边界。断点时当前游标停在该记录之前，单步后继续暂停，另一个读取器可照常读取。跳转更新读取器代次，尾条单步后到达末尾，最快模式逐条匹配封存目录，并核对原始双向载荷摘要。另开的实时会话保持相同 Raw 游标和事件列表，传输后端零写入。输出收据记录原封存指纹、回放副本指纹以及内容一致的清单、索引和数据卷摘要。用例通过已有录制取证，运行时无需连接串口。使用同一实机档案的隔离原生文件选取与正式签名包仍待验收。

### 录制交互模拟（LOG-09）

先封存一份连续单流 Raw 录制。在工作区菜单用「打开回放」检查被动查看，再用「模拟录制对端」选择同一录制。分别输入匹配前缀、包含错误字节的片段和正确的余下字节。核对前缀后的进度、错误位置及重试、匹配后的 RX 原始字节和录制序号。模拟标签单独显示输入与响应，关闭命令以模拟会话为目标。每次完整匹配返回该请求后的响应记录。初始状态可以包含首笔请求前的 RX。互动模拟接受完整、未脱敏和未恢复的单来源字节流，最多 4,096 条记录、512 KiB 原始请求与响应字节、4 MiB 编码记录及 8 MiB 录制目录。交互模式的原生选取在登记文件时执行目录上限。超限和无法确认连续性时使用被动回放查看已有记录。

Host 专项用 `cargo test --locked -p serial-workbench-host --lib recorded_peer` 和 `cargo test --locked -p serial-workbench-host --test capture_api_host recorded_peer -- --test-threads=1`。用 Virtual Echo 的已确认 TX 与实际 RX 封存录制。用普通 `operation.get` 重查匹配、失败位置和幂等回执，对照 `replay.peer.state` 的累计字节和录制序号。提交多轮后用旧进度回执的范围重新核对早先的响应。核对第二调用者、旧修订、源文件变化和撤权。源内容撤权后由原所有者关闭并查询清理回执。取消先于效果提交时保留原位置并释放预留名额。普通发送须被拒绝，原设备 Raw 游标保持原值。准备桌面 `dist` 后，用 `cargo test --locked -p serial-workbench --lib capture_source_selection_registers_real_directory_and_replay_observes_revocation` 核对桌面桥拒绝超限目录、撤销后不重新授权和合格录制的登记。工作台用 `pnpm test:ui e2e/browser/replay-layout.spec.ts e2e/browser/capture-tail.spec.ts --workers=1`，覆盖宽窄窗、错误输入保留、模拟动作目标、超限后清除响应和撤权后关闭。

独立环境用已接线设备录制已知请求和响应，记录原始 TX/RX、来源序号和实际对端日志。断开真实设备后，从原生文件选取打开两种模式，重现同样的请求和响应。各适用平台保留原生工作台收据。正式签名安装包在独立环境复验同一封存录制的打开、交互、关闭和普通会话隔离。

软件定向预检选择 `native_preflight=true`、`desktop_e2e=false` 和 `native_preflight_target=recorded-peer`，一次运行四个桌面目标。用 Host 写入器封存「示例录制」，由真实系统目录选择器分别打开被动回放和模拟对端。核对被动读取三条记录、取消时保留回放、分段输入 `01` 后错误字节 `FF` 的定位及重试，再以 `02 03` 读回录制第 3 条的 `4F 4B 0A`。关闭模拟后核对已打开的 Virtual Echo 无新增 Raw 事件，并复算源目录内的文件摘要。产物 `native-recorded-peer.json` 的候选和架构与作业对应。独立物理对端和正式签名安装按前述场景取证。

候选 `499dced6` 的四目标原生软件收据已独立核对。各目标三次原生选择操作均回到原窗口，模拟结果和原始录制摘要一致。独立接线设备、已知且获准的请求响应和测试时段待确认。待取得正式签名安装包。 [原生预检](https://github.com/YanChao001/serial-workbench/actions/runs/47001525433) · [Windows x64](https://github.com/YanChao001/serial-workbench/actions/runs/47001525433/artifacts/15669128513) · [Linux x64](https://github.com/YanChao001/serial-workbench/actions/runs/47001525433/artifacts/15669363169) · [macOS ARM64](https://github.com/YanChao001/serial-workbench/actions/runs/47001525433/artifacts/15669364613) · [macOS Intel](https://github.com/YanChao001/serial-workbench/actions/runs/47001525433/artifacts/15669488830)

### 离线录制夹具（AUTO-19）

CLI 专项构建并运行同一候选的相邻 Host 与 CLI。使用独立给定的两轮请求和四条 RX 记录封存合成录制。测试进程转发验证通过的虚拟输入并逐条比较独立期望，核对中文相对路径、无配置目录副作用、原子导出、重复运行相同 JSON、不同种子导致的已知时钟差，以及错误路径、请求偏移和录制序号。

```sh
cargo build --locked -p serial-workbench-host -p serial-workbench-cli --bins
cargo test --locked -p serial-workbench-cli --test offline_fixture -- --ignored --skip signed_
cargo test --locked -p serial-workbench-host --lib recorded_peer
```

断言失败保留可检查的报告。损坏记录、未来执行器版本、未封存录制或已有目标均须被拒绝且不写入新文件。

协议场景在独立目录放置同源 CLI、Host 和[已验签的运行时资源](#签名运行时与-sdk)，布局沿用目标平台的安装形状。将 `SWB_TEST_FIXTURE_CLI_BIN` 设为该 CLI 的绝对路径，再运行以下命令。检查两个 RX 记录合成同一帧、字段读数的原始字节和数值、虚拟空闲分帧的未完成尾部、破坏预期后获得的定位，以及修改包摘要或使用未知规则后的拒绝。Node 版本和双方归档摘要应在导出与运行报告中一致。

```sh
cargo test --locked -p serial-workbench-cli --test offline_fixture signed_ -- --ignored --test-threads=1
```

独立对端场景另设 `SWB_NODE_RUNTIME_TEST_ROOT` 为已验签资源根目录。隔离 Host 通过随包 TCP 客户端发送请求，由回环监听端校验请求并发送已知响应。封存后关闭 Host 与对端，再运行同一地址无关的夹具两次。比较独立写出的帧与字段期望、两次完整报告和缺席的 profile 目录。

```sh
cargo test --locked -p serial-workbench-host --test capture_api_host mapped_capture_browser::records_independent_tcp_peer_then_repeats_signed_protocol_fixture_offline -- --ignored --exact --test-threads=1 --nocapture
```

工作台用 `pnpm test:ui e2e/browser/offline-fixture.spec.ts --workers=1` 核对英文浅色宽窗、中文暗色窄窗、选择取消、开始与返回焦点、断言定位、签名摘要换行和导出。将 `SWB_TEST_FIXTURE_HOST_BIN` 设为同源 Host 程序的绝对路径，并在同一安装布局准备已验签 Node，再执行实际后端命令桥验收。

```sh
cargo test --locked -p serial-workbench --lib fixture_commands::tests::offline_fixture_native_worker_creates_exports_and_reports_failures -- --ignored --exact --test-threads=1
```

真实桌面验收用独立环境打开工作台。Windows x64 定向运行「里程碑检查」，开启 `native_preflight` 并选择 `windows-offline-fixture`。该作业用 Host 写入器封存合成录制，通过真实系统选择器在中文路径创建、运行及导出签名分帧夹具。核对取消后保留草稿并回焦、已有文件未覆盖、错误帧定位到原始序号，以及导出副本和原件的 CLI 结果逐字节一致。候选摘要、原生对话框动作和执行报告见产物中的 `native-offline-fixture.json`。其他适用平台和发行签名安装包各自留收据。 [夹具用法](./development.md#离线录制夹具)

Windows x64 候选 `66195cb370fadd1b62028e112c7f6ba8dda5d6ba` 通过隔离 Runner 的原生专项。收据核对源目录「示例录制」、14 次对话框操作、断言失败的录制第 3 条及已有文件内容。中文原件和副本摘要同为 `752188a936df91e7606fefc03cfe70bd48d3ff4434f2755f4c019b8e2266eac7`。同包 CLI 用 Node 26.13.0 比较一帧，虚拟终点为 1010 ns，两次报告一致且未创建配置目录。 [定向运行](https://github.com/YanChao001/serial-workbench/actions/runs/46883741786) · [原生收据](https://github.com/YanChao001/serial-workbench/actions/runs/46883741786/artifacts/15604717341)

Linux x64 的定向入口选择 `linux-offline-fixture`。Ubuntu Runner 在独立 X11 显示与 D-Bus 会话中运行工作台，使用 GTK 3 真实系统选择器。测试用独立配置中的 GTK 书签进入夹具目录，按应用 PID 和前台窗口约束操作。通过 AT-SPI 确认中文条目、保存名称和覆盖确认，并复用同一场景与收据格式。

Linux x64 候选 `29f57cc915515b1c0dd29b602af2daa9479050f8` 通过 GTK 3 原生专项。独立核对 14 次对话框操作及「示例录制」的真实列表选择，连续选择在同一应用内交接焦点。已有文件的原始字节保持一致，两份中文夹具与 Windows 的文件摘要一致。完整 CLI 报告在两平台一致，失败断言定位到录制第 3 条。 [定向运行](https://github.com/YanChao001/serial-workbench/actions/runs/46893184988) · [原生收据](https://github.com/YanChao001/serial-workbench/actions/runs/46893184988/artifacts/15611107041)

macOS 的定向入口选择 `macos-offline-fixture`，分别在 arm64 和 Intel Runner 运行。助手先检查隔离会话的可访问性和原生事件权限，再通过 AppKit 面板导航、选择中文文件、处理覆盖确认及检查回焦。两种架构各保留自己的选择器与离线执行收据。

macOS 候选 `0ddd1e80fc77e9f4d04261554ce5bbab1ed22a3b` 在两种架构各通过 14 次原生操作。核对系统文件列表选中「示例录制」、取消时回焦、保存时使用中文名，以及确认覆盖后已有文件字节保持不变。两种架构的夹具原件与副本均匹配 Windows 和 Linux 的 SHA-256。完整 CLI 报告在四个桌面目标一致，Node 版本为 26.13.0，终点为 1010 ns，比较一帧，未创建配置目录。错误用例定位到录制第 3 条的预期帧。 [定向运行](https://github.com/YanChao001/serial-workbench/actions/runs/46914978899) · [arm64 收据](https://github.com/YanChao001/serial-workbench/actions/runs/46914978899/artifacts/15625230914) · [Intel x64 收据](https://github.com/YanChao001/serial-workbench/actions/runs/46914978899/artifacts/15625524064)

该需求采用封存录制、虚拟端口和独立 TCP 对端，硬件验收不适用。取得正式签名的安装候选后，在适用系统的隔离环境断网安装，以已安装的工作台和 CLI 复验同一录制、两份夹具、断言失败与覆盖保护。记录安装包摘要、随包解析器版本和执行收据。 [安装与发行验收](#安装与发行验收)

### 发送式回放保护（LOG-14）

准备一份封存 Raw 录制和一个已经打开的可写流式会话。在工作区菜单打开「发送式回放」，选取录制和会话。生成预览并核对当前设备、线路配置、TX 方向、实际字节、速率与原录制位置。编辑任一字段后检查旧确认失效。撤销目标写权限时确认按钮停用，撤销源读取权限时移除预览。独立发送运行时，若详情读取权撤销，允许查看摘要且有取消权限的操作者仍可请求停止。普通只读回放和交互模拟继续使用各自入口。Host 专项分别覆盖宿主管理的录制引用和通过目录选择器登记的录制文件引用，核对两种来源均能完成确认发送并保存结算回执。

用 `cargo test --locked -p serial-workbench-host --lib replay_transmit` 核对已确认前缀、未知尾段、源范围剪裁、多源歧义和相互冲突的证据。用 `cargo test --locked -p serial-workbench-host --test capture_api_host replay_transmit -- --test-threads=1` 打开隔离 Host 的 Virtual Echo。独立 Raw 游标确认预览、变速后旧摘要、目标代次不匹配和源文件变化期间零写入。对一次显式任务核对实际 TX、幂等重查、分片范围与公开回执权限。以每秒 1 字节启动 24 字节回放，首笔接纳后停止。核对停止终态、已接纳前缀和再次查询的封存收据。用 `cargo test --locked -p serial-workbench-host --lib replay_source_changed_after_mailbox_submission_is_known_zero_write` 暂停设备 owner，在分片进入邮箱后暂停元数据复核，核对设备仍能响应队列状态。改变录制目录再继续，核对无后端写入、零未知字节，且目标会话仍可写。用 `cargo test --locked -p serial-workbench-host --test transfer_evidence_storage` 核对回放分片随原操作清理，运行中的回执仍可读。

用 `pnpm test:ui e2e/browser/replay-transmit.spec.ts e2e/browser/replay-layout.spec.ts e2e/browser/capture-tail.spec.ts e2e/browser/broadcast-send.spec.ts --workers=1` 检查宽窄窗口、菜单按钮命中、范围和速率更新、源与目标权限变化、确认、关闭回放工具后在任务页查询和重开后恢复回执。独立环境进一步用接线设备和对应捕获样本核对实际方向、分段、限速、取消和换代，再按适用平台和正式安装候选取证。

独立桌面按 [持续集成](./testing.md#持续集成) 运行 `replay-transmit` 原生预检。使用系统目录选择器取消后再选择封存的「示例录制」，核对直接的实时目标、TX 字节 `01 02 03` 和原录制第 1 条。变更速率后应清除旧预览，重新预览后才可确认。用独立 Raw 查询取证确认前零事件、确认后一次 TX 和相同 RX，复算源目录摘要，并从任务列表和重新打开的工具取回同一终态。收据为 `native-replay-transmit.json`。

候选 `72c5af76` 的四目标原生软件收据已独立核对。各目标的两个对话框均返回原窗口，三个字节一次接纳且无未知字节，任务回执和录制文件保全通过。独立接线设备、已知且获准的请求响应和测试时段待确认。待取得正式签名安装包。 [原生预检](https://github.com/YanChao001/serial-workbench/actions/runs/47010803575) · [Windows x64](https://github.com/YanChao001/serial-workbench/actions/runs/47010803575/artifacts/15674229692) · [Linux x64](https://github.com/YanChao001/serial-workbench/actions/runs/47010803575/artifacts/15673847437) · [macOS ARM64](https://github.com/YanChao001/serial-workbench/actions/runs/47010803575/artifacts/15675321185) · [macOS Intel](https://github.com/YanChao001/serial-workbench/actions/runs/47010803575/artifacts/15673952839)

#### COM5 发送式回放实机验收

复用 [Windows 串口持续收发与录制](#windows-串口持续收发与录制) 的收据和封存目录。将目标设为已获准、TX/RX 短接的 COM 端口。用例按 115200 8N1、无流控打开，同时将选定的原始 TX 与此前生成的测试字节比对，选中范围匹配后才会发送。

```powershell
$env:SWB_TEST_LOG14_LOOPBACK_PORT = 'COM5'
$env:SWB_TEST_LOG14_INPUT = (Resolve-Path '.cache/log01-serial-loopback/20261204-023146-com5').Path
$env:SWB_TEST_LOG14_OUTPUT = Join-Path $PWD ".cache/log14-com5-$(Get-Date -Format 'yyyyMMdd-HHmmss')"
cargo test --locked -p serial-workbench-host --test capture_api_host physical_serial_replay_transmit_requires_confirmation_and_preserves_receipts -- --ignored --test-threads=1 --nocapture
```

对照预览的设备代次、线路参数、速率、TX 字节和原录制范围。验证预览、旧摘要、错误代次、只读权限均保持实机 Raw 游标。一次确认以 160 字节/秒回放 160 字节，同一请求重查返回原操作。逐分片核对实机 TX 意图、最终结算、RX 回环和原录制位置。另用每秒 1 字节的 24 字节预览，首片接纳后取消，核对零未知字节、封存的实际前缀以及下一个发送时隙零新增事件。保留 `receipt.json` 和 LOG-01 封存录制，收据可复核目标、操作和各分片。独立响应设备、使用该档案的隔离原生桌面流程以及正式签名安装各自取证。

### 录制内搜索（LOG-10）

回放搜索读层运行 `cargo test --locked -p serial-workbench-host --lib capture::replay::search::tests -- --test-threads=1`。由真实录制写入器生成可校验的卷及索引，核对跨页、重叠命中、跨源隔离、方向、缺口、配置修订和报文分片。密集命中跨页时，同一记录按字节偏移续查。通过阻断页末权限检查确认本页结果未提交，复查时从原偏移继续。已打开的回放游标保持在原位置，重开后用新搜索游标验证同样的命中。

归档打开后改写一帧，并为改写内容计算有效的帧内摘要。搜索拒绝发布新内容，返回 `SOURCE_CHANGED`，保留提交前的记录位置和字节偏移。

用 `cargo test --locked -p serial-workbench-host --test capture_api_host raw_replay_search_pages_keep_connection_and_source_authority -- --test-threads=1` 核对真实 Raw 查询。固定录制中单条记录跨两页返回原字节区间。用例覆盖相同页重试、并列连接隔离、撤权后重新授权的旧游标、停止、原 Raw 通道重新附着、关闭回放以及原回放位置。

Raw 断开时的收尾顺序用 `cargo test --locked -p serial-workbench-host --lib raw_disconnect_closes_output_before_releasing_connection_resources` 验证。使用本机 IPC，确认连接资源释放回调已观察到输出关闭，再允许旧连接资源回收。

工作台入口用 `pnpm test:ui e2e/browser/replay-layout.spec.ts --workers=1` 验证。窄短窗中文深色与宽窗英文浅色核对 Raw 搜索请求、跨记录字节范围、控件高度、精确定位、暂停状态、输入与返回焦点。组件回归覆盖首批结果前停止、已编辑条件与原结果隔离、录制源变化后清除结果。运行 `cargo test --locked -p serial-workbench-host --lib capture:: -- --test-threads=1` 验证 1,024 条、原始负载 4 MiB 的多卷录制。修改侧车索引的末记录偏移后，常规验证报告不完整，回放仍从已验证的卷重建索引。搜索分 16 页命中，跳到最后一条原始记录。重建保留原索引，修改最后一条记录的摘要字节后回放拒绝打开。真实客户端用例 `raw_replay_search_pages_keep_connection_and_source_authority` 在移走侧车后从正常文件登记入口打开回放并验证 Raw 分页。常规 `capture_api_host` 套件在 Windows 通过 15 项，需 Chromium 的独立实验包交换由专项门禁执行。该软件场景已随 #81 通过四目标门禁。下方近 1 GiB 数据保留为单次历史专项结果。 [四目标验收](https://github.com/YanChao001/serial-workbench/actions/runs/45640702694)

接近默认 1 GiB 容量的专项使用 `SWB_TEST_LARGE_CAPTURE_DIR` 选择已有的临时父目录，保留至少 2 GiB 可用空间。用例在独立子目录生成和回收录制。

```sh
cargo test --locked -p serial-workbench-host --test capture_api_host raw_replay_search_near_default_capture_capacity -- --ignored --test-threads=1 --show-output
```

2026-11-25 Windows 调试构建的基线为 1,005,067,271 字节、11,428 条记录。缺少原索引时，真实 IPC 文件登记、回放打开和搜索分别耗时 1.3 秒、27.4 秒和 89.2 秒。取消首轮搜索后，旧页请求返回 `NOT_FOUND`。重搜逐页前进，在第 244 页命中末记录。按命中字节范围单步读出原文，核对 reader 代次、暂停状态与原始内容。耗时是单次本机观测。

### 日志脱敏（LOG-07／SEC-02）

规则预览用真实 Host、客户端和独立 profile 复验。

```sh
cargo test --locked -p serial-workbench-host --test capture_api_host redaction_preview_ -- --test-threads=1
```

Windows 本机通过。用合成密钥和号码检查 Unicode、CRLF、字面替换及替换计数。错误表达式定位到规则，诊断正文与结构化错误均省略输入。超预算返回稳定错误。SQLite 主库与 WAL 中均没有样例密钥。预览认证沿用 Host 的请求连接。

写盘专项用 Virtual Echo 分四次发送，切开 UTF-8 字符、合成密钥和测试号码。Windows 本机走通开始、停止、固定引用、尾部、回放、CSV 导出和恢复。比对两个方向的原始字节与事件位置，读取所得均为变换后的文字。逐个检查卷、索引与清单，确认样例秘密及原始分块的 Base64 未写入。检查 SQLite 主库和 WAL 的规则样例，确认历史保持规则私密。缺规则的录制请求失败且目标目录未生成。另一个客户端经拒绝、授权读取和撤回再次拒绝，授权绑定原录制目标。

```sh
cargo test --locked -p serial-workbench-host --test capture_api_host redacted_recording_ -- --test-threads=1
cargo test --locked -p serial-workbench-host --lib capture:: -- --test-threads=1
```

本机分块用例覆盖从行内启动、换配置、非法 UTF-8、超长以及停止时残行，并检查两种格式互相拒绝。写盘专项还从状态、校验报告、尾部和回放核对脱敏模式。

录制工具接入内容类型、规则编辑和 Host 样例预览。规则与样例留在本次工具窗内存，开始录制只提交规则。定向测试覆盖编辑样例后丢弃晚到结果、定位错误规则、使用共享「追加」入口和回放仅有缺口时保留脱敏视图。无头 Chromium 使用 Host 夹具，在 410×460 中文深色和 1240×760 英文浅色分别复跑两次，核对字段对齐、同规则提示、实际追加参数及录制确认回执。关闭工具窗时，未保存确认显示「录制设置」，处理后焦点回到原入口。代表性截图已核对。桌面和独立设备继续用同一候选的实际 Host 验收。

独立 Node 读盘的合成 0.3 夹具覆盖双卷、录制时钟、索引、规则摘要和略过记录。负例核对混入原始事件、脱敏结果内携带原始字段、额外文件及规则摘要不一致。0.1／0.2 的原始卷回归继续通过。真实 Host 交叉用例在录制前依据输入建立预期文字、方向、源代次、原始字节范围和规则。Host 停止并结算后，Node 直接扫描卷、清单和索引，验证规则摘要、逐帧与逐卷摘要、索引偏移、时钟顺序和两向变换结果。现场目录和结果随测试临时目录回收。Windows 本机通过，四目标 Rust 工作流已接入该用例。 [独立读盘脚本](../scripts/test-capture-container-independent.mjs)

实际替换用例先通过 Host 生成原始录制，核对错误指纹使目标保持原样。候选录制期间复查旧卷，完成后逐字节核对旧卷归档，并从新引用读回两个方向的边界略过和脱敏文字。Windows 本机通过。

大记录用例通过真实 Host 录制逾 4 KiB 的脱敏行。尾部查询在 1 KiB 预算内返回有摘要的记录引用。获授权的观察者逐页读取，每页上限 1 KiB，拼接后比对长度、SHA-256、原始字节范围和脱敏文字。撤权后继续使用同一引用读取会被拒绝。Windows 本机通过。

源撤权用例先写入一条已授权的完整脱敏行，再将下一条接收行拆分。测试在末块入队前撤回本会话的读取权限。Host 以 `PERMISSION_DENIED` 结算。扫描卷只读到前一条已授权的 RX 文字，拼接中的接收行未进入卷，各文件均无合成原文。Windows 本机通过。

脱敏续录用例在 Windows 本机通过。连续追加保留首条新行及旧卷，向后移动源游标和篡改行末会被拒绝。缺少续录位置的旧 0.3 卷可以验证和读取，追加失败时原清单保持原样。真实 Host 用例以 Virtual Echo 检查暂停期间的精确事件缺口、重新识别行边界、原卷逐字节保留及同一录制 ID。改用原始模式或其他规则时，Host 拒绝追加，保留原清单和原卷。原始录制的续录缺口回归同时通过。

```sh
export SWB_TEST_CAPTURE_NODE_BIN="$(node -p 'process.execPath')"
cargo test --locked -p serial-workbench-host --test capture_api_host redacted_host_archive_passes_independent_readback -- --ignored --exact --test-threads=1
cargo test --locked -p serial-workbench-host --test capture_api_host redacted_replacement_verifies_old_fingerprint_and_archives_exact_prior_capture -- --exact --test-threads=1
cargo test --locked -p serial-workbench-host --lib redacted_capture_revokes_before_rx_suffix_and_preserves_only_authorized_receive_text -- --test-threads=1
cargo test --locked -p serial-workbench-host --lib redacted_contiguous_append_uses_saved_cursor_and_keeps_the_first_complete_line -- --test-threads=1
cargo test --locked -p serial-workbench-host --lib redacted_host_append_preserves_pause_gap_and_rejects_another_policy -- --test-threads=1
```

溢出缺口、慢盘恢复和目标撤权由录制服务专项用例覆盖。真实 Raw 连接的回放用例确认脱敏卷拒绝字节搜索，此后仍可从原位置读取完整脱敏记录。实际桌面、四平台门禁和发行实装需在候选上复验。

#### COM5 脱敏落盘与撤权

在 Windows 选择已获准写入并短接 TX/RX 的端口，使用 115200 8N1、无流控。用例发送合成密钥、号码和坐标，分别切开 UTF-8 字符、密钥及号码。独立 Node 读者按封存卷和索引核对两个方向的三次替换。另行检查 TXT、CSV、JSONL 的变换正文，撤销录制读权后复查旧回放、新导出以及原导出任务的回执。目标证据目录需为绝对路径且尚未存在。

```powershell
$env:SWB_TEST_CAPTURE_NODE_BIN = (node -p 'process.execPath').Trim()
$env:SWB_TEST_LOG07_LOOPBACK_PORT = 'COM5'
$env:SWB_TEST_LOG07_OUTPUT = '<新的证据目录绝对路径>'
cargo test --locked -p serial-workbench-host --test capture_api_host physical_redaction_keeps_only_transformed_capture_and_export -- --ignored --exact --test-threads=1
```

Windows x64 候选 `a84bd24c4f36cd13fedb4b22b5a6cc4f1a2310d5` 通过 Host 录制单测和 API 共 60 项，另有 15 项按默认配置跳过。独立读回与 COM5 场景分别显式运行通过。Raw 和状态订阅的撤权回归 2 项、独立读者测试 19 项、前端单测 34 项及无头 Chromium 4 项均通过。Host API 日志 SHA-256 为 `ad05e27e1d7f2f2d75190bc4c61f31695eff90d81e14b1219a3754570cce563e`，撤权事件日志为 `1f246e4028819f38db6fc02921f9d6bab807487dda830f6490ea1256948b660c`。 [交付 PR #293](https://github.com/YanChao001/serial-workbench/pull/293)

同一候选通过 COM5 实机短接回环。发送尝试和实际接收各覆盖 64 字节，各得到一条替换了三处的文字。Node 独立读盘核对原字节范围、分块跨越的记录位置、索引及摘要。三种导出无合成原文及原块 Base64。撤权后旧回放、新导出、原导出任务回执拒绝访问。Host 与独立读回收据 SHA-256 分别为 `dd71007ff0b4b2531ce861abe00676b961b0c5ccfc3dbb6d26dd2103c255e212`、`0eefe12de1ab98db5ede62fbea4a4bcbe27e75160937b8d62aae57e203db4839`，证据位于 `.cache/log07-candidate-com5-20261208-114759/`。适用平台的原生窗口及正式发行继续验收。

### 独立录制格式

```sh
cargo run --locked -p serial-workbench-host --example capture_fixture -- --output <新fixture绝对目录>
node scripts/test-capture-container-independent.mjs --fixture <该目录> --result <新的外部结果绝对路径>
```

Node reader 不依赖 Rust parser/SDK/IPC，扫描全部卷核对字节、索引、水位、摘要和 partial/unknown。两个输出位置尚不存在，结果文件在 fixture 外。格式见 [Capture](./contracts/capture-container-v0.md)。

录制的结构化文本导出复用 `capture.export`。运行 `cargo test --locked -p serial-workbench-host --lib capture::text_export` 和 `cargo test --locked -p serial-workbench-host --test capture_api_host`，核对源字节定位、跨记录编码、CSV 往返、冲突与源变更时的原件。桌面为 CSV 和 JSONL 分别选择文件，恢复目标单独登记。参数与操作可用性通过 `pnpm exec vitest run src/features/workbench/capture-tools.test.tsx` 复验。格式见[录制容器契约](./contracts/capture-container-v0.md)。

### 离线 UART 波形包（DIAG-08）

`swb.reference.uart-waveform.inspect` 接收 `format` 和原文件的 `captureBase64`。选 `csv` 时另传十进制字符串 `sampleRateHz`。支持 VCD 的一位数字变量、分层作用域、位索引和 `s` 至 `fs` 的 timescale，以及带表头的数字 CSV。按样本导出时首列用 `Sample Number`、`Sample Index` 或 `Sample`。按数字状态变化导出时首列用 `Time [s]`，支持精确十进制秒。保留 CSV 采样编号缺口、VCD 停止采集区间及 `X/Z`。单次输入上限为 384 KiB。

`swb.reference.uart-waveform.decode` 在相同输入上增加 `rx`、`tx` 中至少一个通道名，以及 `uart`。`baud` 为十进制字符串，数据位可选 5–8，校验支持无、奇、偶、mark、space，停止位支持 `"1"`、`"1.5"`、`"2"`，`inverted` 控制极性。结果按方向报告起始位、数据位、校验位和停止位的采样 tick，并区分 BREAK、毛刺、校验或停止位错误、未知和截断。时钟描述中的每 tick 时长是 `tickFs / tickDivisor` 飞秒。每路最多返回 48 个区间，续页向同一输入传相应的 `rxAfter` 或 `txAfter`，值为上一页的 `nextTick`。

工作台以所选 `file` 为动作目标，在 `sourceRef` 提供带修订的原文件引用。Host 校验该文件引用及字节，再交给签名动作。已有报告及操作回执的读取随原文件的读取授权生效或撤销。历史保存文件引用和分析参数，完整样本正文只用于本次执行。SDK 可用 `host` 目标直接提供样本，读取权限限定在调用目标。

运行 `pnpm plugin-sdk:fixture` 构建入口并准备[固定 Node 资源根](#签名运行时与-sdk)。Host 用例在隔离 profile 中以固定测试种子签发参考归档。复验独立签发时，可调用 `sign_reference_uart_waveform`，参数依次为 `.cache/plugin-sdk/examples/reference-uart-waveform/main.mjs`、32 字节测试种子文件、新 ZIP、来源 ID 和密钥 ID。隔离测试使用 `test-source`、`test-key` 及 32 个值为 7 的字节。将 `SWB_TEST_SIGNED_UART_WAVEFORM` 设为该归档的绝对路径。

首方 `swb.builtin.uart-waveform` 使用同一分析代码。用 esbuild 对 `reference-uart-waveform/builtin.ts` 加 `--bundle --platform=node --format=esm --target=node26 --charset=utf8 --legal-comments=none` 构建，再以 `sign_builtin_uart_waveform <编译入口> <32 字节版本种子文件> <新归档 ZIP> swb.product <版本专用 key ID>` 生成归档和收据。更新 `crates/host/resources/node-packages/uart-waveform.json` 中的归档、入口摘要及来源公钥，随同 ZIP 登记到 Host 内嵌列表。发行组件清单登记相同归档摘要。专项目标检查从空 profile 预置首方归档，启动固定 Node 并等待动作目录发布，再按动作依赖核对实际归档摘要。

```sh
node --test scripts/reference-uart-waveform.test.mjs
cargo test --locked -p serial-workbench-host --test client_parity native_node_dynamic_uart_ -- --ignored --test-threads=1 --nocapture
pnpm exec vitest run src/features/workbench/uart-waveform-tool.test.tsx
pnpm test:ui e2e/browser/uart-waveform.spec.ts
```

下方 UART 结果保留各候选的历史记录，本机 `.cache/` 指向原环境收据。后续主线闭环及候选摘要见本节末尾的交付 PR。

Windows 前一轮签名 Host 专项 2 项通过，覆盖 M3 金样回归及实际安装、显式批准后的参考归档。VCD 解得 `0x53`、有效偶校验、位中心 `8` 和 `108`、BREAK `115..247`，采样 CSV 解得 `0x53`、原始范围 `9007199254740998..9007199254741158`，倒序 CSV 得到拒绝。该参考归档 SHA-256 为 `c6ce217567fd5e4928f3d867f82662e6f1ced20b5e2cdab5dd73ad06820b33c9`。加入首方归档后固定 Node 专项 11 项通过，覆盖当前归档与重建入口摘要、超过安全整数的大样本、双向金样、非整数倍时钟、校验、BREAK、缺口和分页。日志放在 `.cache/uart-waveform/`。

追加 [sigrok 原始采样与来源](../scripts/test-fixtures/uart/README.md) 后，固定 Node 专项 14 项通过。ChronoVu LA8 在 1 MHz 下采集 115200 baud 的 8E1 和 8N1。转换前保留每个原样本，VCD 和数字 CSV 解码后逐位对照原电平与索引。8E1 的 56 字节和 8N1 的 41 个完整字节均与 sigrok 基准一致。2 MHz 双路捕获共核对 9 个完整 RX 字节、7 个完整 TX 字节与重叠区间。8N1 和双路捕获分别在 `[3564,3650)`、`[1617,1786)` 保留末帧的位观察并标记截断。前两段也从内嵌 ZIP 取出已核对入口摘要的实际模块，在固定 Node 中复验。日志与源哈希收据位于 `.cache/uart-waveform/sigrok-hardware/`。

从工作台菜单打开「离线 UART 波形」，选择文件。数字 CSV 填实际采样率，读取通道后为 RX、TX 指定线路和串口参数，再解码。对照两路时间轴、帧的原始范围和逐位 tick，检查空通道、校验错误、BREAK 两端及下一段。组件夹具覆盖 CSV 采样率、取消选择、两路原始位置与异 Host 回执拒绝。无头 Chromium 的 UART 和诊断回归 4 项通过，核对 1240 px 英文宽窗、410 px 中文窄窗、文件选择错误和关闭后焦点归还。Windows 构建时以 `RAYON_NUM_THREADS=1` 降低打包内存峰值。

工作台无头实测回归使用同一候选的生产页面。隔离桌面桥接按工作台实际请求读取原文件，运行与首方归档入口摘要一致的 Node 模块，并以文件引用、长度及 SHA-256 返回操作结果。CSV 路径核对 2 MHz 下 RX `58–232`、TX `500–674` 及 RX 截断采样 `1 @ 1781`。VCD 路径核对首帧 `1270–2225`、校验和位中心 `0 @ 1313`，并用原续页游标从 48 帧连续读完余下 8 帧。UART 4 项、诊断 2 项无头 Chromium 通过，日志为 `.cache/uart-waveform/windows-measured-uart-browser.log`。

本机资源恢复后，Windows 固定 Node 的三项原生 Host 复验通过。M3 双路金样和正式参考包安装均通过，空 profile 启动也进入首方检查、解码动作。首方依赖摘要为 `9822bbad0586ed0d38e84cf772ab3aacba8e65f3779c9ba8fb96542d8b50ce45`，本轮参考包为 `398e18f404f447508653add76d8a349762120be144cb761215ffed91a4cc593e`。两包均核对 VCD 的 `0x53`、有效偶校验和 BREAK `115..247`，CSV 的 `0x53` 与样本范围 `9007199254740998..9007199254741158`，以及倒序 CSV 拒绝。日志为 `.cache/uart-waveform/windows-uart-cold-start-confirmed.log`。真实系统文件对话框、现场仪器及其他适用平台继续在独立环境验收。

在 `main@e95f4781` 上复验的 [PR #123](https://github.com/YanChao001/serial-workbench/pull/123) 通过 3 项固定 Node 原生 Host、22 项 Node、2 项 Vitest 和 7 项无头 Chromium。Host 识别 `instrument.uart[0]` 与 `instrument.uart[1]`，拒绝等长但内容不同的输入和错误目标，接受同键重查并从历史省略原始样本。撤销原文件内容读取权后，真实 Raw 报告读取和操作回执查询均得到 `PERMISSION_DENIED`。空 profile 的首方归档 SHA-256 为 `0579b1e51e5f5c1707d9a292b147bad7c2a47e0225138ba0c35b01ebd76b9f45`。可从 `.cache/uart-waveform/file-authority-evidence-path.txt` 定位带摘要的本机收据。适用平台、隔离原生桌面、现场仪器和发行保留待验。

## M3 契约冻结

以至少两个仅使用公开 SDK 的参考插件验证终端、协议事务、长脚本、网络和独占工具交接、合成 UART 波形及图表离屏导出。核对 schema 与类型、获准入口的结果、revision/epoch、撤权、取消、unknown、写盘恢复及未来格式。完成不兼容版本拒绝、实际 MCP 产品客户端、正式 Node 离线包、后台整套升级和故障回收后冻结 v1。

DIAG-08 的 M3 金样由 [签名 Host 用例](../crates/host/tests/client_parity/uart_gold.rs) 生成双通道 8N1 电平，再通过 [公开 SDK 示例](../packages/plugin-sdk/examples/uart-gold.ts) 读取字节、原始采样区间和相对纳秒偏移。用例核对两路共用的采样时钟、超过 JavaScript 安全整数的采样序号，以及获准客户端通过文件引用读回的实际结果。先按[签名运行时](#签名运行时与-sdk)准备 `SWB_NODE_RUNTIME_TEST_ROOT` 并运行 `pnpm plugin-sdk:fixture`，再按需选择 `cargo test --locked -p serial-workbench-host --test client_parity native_node_dynamic_uart_gold_ -- --ignored --nocapture`。四目标 CI 的原生 runtime 检查包含该用例。VCD 和带采样率的 CSV 导入、校验位与 BREAK 在 M5 验收。

v1 候选在本机 IPC、HTTP、配对 WebSocket 和 LAN TCP 给 0.1 客户端返回 `PROTOCOL_UNSUPPORTED`。核对 `supportedProtocolVersions` 为 `["1.0"]`、`upgradeTarget` 为 `"1.0"`，并确认同一 Host 可随后接受 1.0 客户端。原签名扩展清单按 `hostProtocolVersion: "0.1"` 复验。

Windows 的 `windows-nsis-wire-v1` 运行时预检从已合入的 `ffff1fe` 构建旧套件，从当前候选构建新套件。测试密钥签名后执行实际桌面升级。两次 WebView 附着分别核对协议 0.1 与 1.0，以及相同 Host 身份、递增代次、原 profile 和卸载注册。收据记录两份源码提交、实际协商协议，以及旧 CLI 连接新 Host 时取得的版本拒绝和升级目标。正式发行签名按 T14 验收。

### 串口网络桥（NET-07）

`lan-write` 专项运行 `dispatch::serial_bridge::tests::serial_bridge_tcp_clients_share_rx_and_use_host_write_arbitration`。隔离 Host 通过真实本机控制套接字启用桥接，两条独立 TCP 连接读回 Virtual Echo 的二进制 RX。核对两条连接不同的发送主体、独占租约持有人先写、释放后竞争写入执行、定向撤权时所选客户端仍能读，以及停止桥时队列中未执行写入的接纳与未知区间均为空。再经 IPv6 启用只读桥，核对网络输入不会产生写入，关闭串口结束监听。允许列表测试覆盖环回以外的显式授权与 IPv4 映射地址。

无头工作台覆盖英文深色宽窗与中文浅色窄窗。从连接工具菜单进入，核对未打开串口时的入口状态、键盘启停、对端地址与权限、启停后对话框和底栏的位置及关闭回焦。物理验收使用采集端明确批准的 USB 串口回环和两台独立机器，核对原始收发、定向撤权、断线及停止后的实际端口回收。 [操作入口](./development.md#局域网共享)

2026-12-09，候选 `c05ca3ca` 在 Windows x64、Linux x64、macOS Apple Silicon 和 Intel 上通过定向验收。逐一核对七个 Host 用例、Host 严格 Clippy 和 CLI 编译收据。两条真实 TCP 连接分别收到同一会话的 RX，停止桥接时排队写入的已发送和未知区间均为空。IPv6 只读监听随会话关闭。Linux 的契约和 Tauri 绑定重新生成检查通过，生成输入与候选一致。无头 Chromium 在 1100 px 英文深色和 420 px 中文浅色窗口通过启停坐标及 Esc 回焦检查。物理双机、USB 串口回环和正式发行待验。 [四目标日志](https://github.com/YanChao001/serial-workbench/actions/runs/48202035784) · [绑定一致性](https://github.com/YanChao001/serial-workbench/actions/runs/48199788757/job/147948869739) · [交付 PR #336](https://github.com/YanChao001/serial-workbench/pull/336)

### 签名插件传输

先按[签名运行时](#签名运行时与-sdk)准备固定 Node、设置 `SWB_NODE_RUNTIME_TEST_ROOT`。共用命令覆盖 TCP、UDP、WebSocket 和 RFC 2217 的签名 Host 与工作台。按需执行共用命令及下列协议专项。

```sh
pnpm plugin-sdk:fixture
cargo test --locked -p serial-workbench-host --test client_parity native_node_dynamic_transport_ -- --ignored --test-threads=1 --nocapture
pnpm test:ui e2e/browser/plugin-transport.spec.ts --workers=1
```

用例安装实际签名参考包，通过标准 Host IPC 对批准的插件设备执行打开、写入和关闭。独立本机 TCP 对端核对实际二进制字节，Raw 核对 Host 实例、会话代次和来源。未经授权的打开不能到达对端，撤销用户读取授权终止其 Raw 交付。显式关闭、重新打开的新会话代次和停用后的实际对端断开分别核对。故障用例单独签名测试包装，实际写入后在返回线路回执前退出所属 Node 进程。TCP 对端核对已到达的字节和关闭，Host 核对派发区间仍为 `unknown`、卸下设备目录条目并拒绝过期操作。四目标 CI 的原生运行时检查运行主动连接、侦听与进程退出三种用例。桌面参数输入、跨机适配和发行候选证据沿用各阶段的专项。

在同一原生传输测试集合中，`native_node_dynamic_transport_keeps_message_boundaries_in_raw_and_recording` 安装仅用于验收的签名消息插件。独立 UDP 回环对端发送 UTF-8 文本、零字节数据报和跨 16 KiB 的二进制消息。核对会话语义、原 Raw 字节、消息标识、偏移和录制读取。空消息有事件而不推进字节水位，部分写入结算为未知，输入结束更新实际会话状态。运行 `node --test scripts/node-message-transport.test.mjs` 核对私有线路上的等待、空消息、EOF、超限、未声明类型及传统字节流回执。WebSocket 与 UDP 产品提供方仍各自按协议验收。

工作台用例核对显式提交、失败保留输入及成功清理草稿。TCP 的参数校验和独立对端由签名 Host 用例核对。

`remote-serial` 专项在选定目标分别使用独立套接字复验三个协议。TCP 运行签名产品的两种角色和参考包侦听回归。RFC 2217 直接运行随包签名提供方的波特率应答、参数拒绝、线路回执、Raw 和停用回收。WebSocket 运行签名产品的两种角色、消息边界、正常断开和隔离 CA。协议脚本还检查 TCP 半关闭和取消、Telnet 帧分段及 WebSocket 帧上限。各目标的通过记录随 `remote-serial-*.log` 保存。 [专项入口](./testing.md#rust-与生成)

2026-12-09，候选 `69a31fa0` 在 Windows x64、Linux x64、macOS arm64 和 macOS x64 各通过 20 项协议检查、4 项原生 Host 测试和 Host 全目标严格 Clippy。每个目标都验证了随包 TCP、RFC 2217 和 WebSocket 的独立对端。RFC 2217 核对不同波特率的拒绝回执、已提交控制线超时后的未知结果、实际断线和下一代会话。结合已交付的工作台证据及独立 ser2net 互通，`CONN-12`、`NET-01`、`NET-03` 和 `NET-06` 的软件验收通过。 [四目标专项](https://github.com/YanChao001/serial-workbench/actions/runs/48191705629) · [ser2net 复验](https://github.com/YanChao001/serial-workbench/actions/runs/48191246034/job/147919468120) · [交付 PR #334](https://github.com/YanChao001/serial-workbench/pull/334)

首轮 Intel macOS 的 WebSocket 取消用例在 TCP 返回 `ECONNRESET` 时提前报错。复验用例在收到 FIN 后结束测试对端的写入侧，收到重置时仍等待 `close`，并保留其他错误。Intel macOS 的定向协议日志复核为 20 项通过。物理串口服务器、两台设备之间的传输和正式发行继续取证。 [首轮 Intel 作业](https://github.com/YanChao001/serial-workbench/actions/runs/48189741876/job/147914259001) · [Intel 复验](https://github.com/YanChao001/serial-workbench/actions/runs/48191705629/job/147921088878)

TCP 参考包兼容原有的端口参数。添加 `role` 选择 `client` 或 `server`，可用 `host` 指定目标地址或要侦听的本机 IP。默认 `127.0.0.1`。侦听用例先核对未授权的请求未占用端口、无对端写入的回执无接纳或未知区间，再由独立对端核对双向二进制字节、Raw 会话代次、重开和停用。运行 `node --test scripts/reference-transport.test.mjs` 复验端口占用、取消打开和读取、不会接纳第二位对端以及先交付半关闭前已收到的字节。

首方 `swb.builtin.tcp` 0.1.1 与参考包共用 TCP 实现，归档摘要进入 Host 组件清单。隔离启动核对首次自动登记与同一 profile 重启。通过设备目录打开两种角色后，以独立 TCP 对端核对零字节、FF 和其他二进制字节及关闭。工作台 TCP 表单另以无头 Chromium 核对中英、明暗、宽窄、键盘、无效配置不提交、Host 拒绝保留草稿及唯一错误提示。

```sh
cargo test --locked -p serial-workbench-host --lib native_node_bundled_ -- --ignored --test-threads=1 --nocapture
node --test scripts/reference-transport.test.mjs scripts/components-build.test.mjs
```

重建包时以 esbuild 针对 Node 26 打包 `reference-transport/builtin.ts`，使用 `sign_builtin_tcp <编译入口> <32 字节版本种子文件> <新归档> swb.product <版本专用 key ID>`。收到验签结果后登记归档、入口、清单摘要与来源公钥。正式发行与跨设备收发继续按 T11 和 T14 验收。

#### UDP（NET-02）

SDK、签名 Host 与工作台命令见[共用传输检查](#签名插件传输)。

首方 `swb.builtin.udp` 0.1.1 随 Host 登记。从工作台选择「UDP 数据报」，在连接表单选择地址族、模式、目标地址与端口。单播的本机地址和端口可留空，由系统绑定。IPv4 广播使用明确输入的限域广播地址，或选择本机接口 IP 后输入该网段的定向广播地址。组播用通配地址在目标端口入组，可填写独立本机端口。IPv4 组播接口填写本机 IPv4 地址，IPv6 填写数字接口索引。链路本地 IPv6 单播地址附 `%索引`。

```sh
node --test scripts/udp-transport.test.mjs scripts/components-build.test.mjs
cargo test --locked -p serial-workbench-host --lib native_node_bundled_protocol_registers_on_first_start_and_restart -- --ignored --nocapture
```

独立 UDP 对端核对 IPv4、IPv6 单播收发和错误来源过滤、IPv4 定向回环广播及组播的显式接口。Windows 在回环接口 1 验证 IPv6 组播，其他平台在支持组播的隔离接口上设置 `SWB_UDP_IPV6_MULTICAST_INDEX` 后复验。通过实际签名 Host 分别打开 IPv4 和 IPv6 单播，核对拒绝未授权打开、对端实收、空数据报的事件水位、20,001 字节数据报的同 ID 分片、会话换代和关闭后端口回收。打开表示本机套接字就绪。写入成功表示本机套接字接纳单个数据报，对端收据单独核对。

`udp-interfaces` 定向专项选择隔离 runner 的双栈非回环接口。参考套接字与真实签名 Host 分别核对 IPv4 限域及定向广播、IPv4 与 IPv6 组播、双栈与链路本地单播。定向广播通过选择的本机地址发送并接收独立对端的单播应答，限域广播接收和组播使用对应地址族的通配地址。Host 专项检查不匹配的广播目的地址或无效接口索引会使打开失败，正确配置随后能使用同一端口。每个场景确认实际发送地址和端口、空报文与非空报文的独立 ID 及字节边界，以及关闭后的端口回收。结果见 `udp-interfaces-node.log` 和 `udp-interfaces-host.log`。

2026-12-09，候选 `69f49cbc` 的 Windows x64 和 Linux x64 运行结果已核对。各通过九项参考用例，随包签名 UDP 在实际 Host 中各通过七种模式，含双栈单播、链路本地单播、IPv4 定向及限域广播、双栈组播。原始回执覆盖空报文、报文边界、发送地址及端口重用。 [四目标专项运行](https://github.com/YanChao001/serial-workbench/actions/runs/48215653345)

同一候选的两个 macOS 作业通过九项参考用例及原生套接字单次收发。签名 Host 在限域广播检查中观察到额外 Raw 事件。Intel 作业读取的前两条均为空报文，Apple Silicon 作业的同一查询已返回两条以上。复验让独立原生套接字和签名 Host 在同一接口各发送空报文与非空报文，并记录额外收包与事件元数据，核对差异出现在哪一层。 [Intel 日志](https://github.com/YanChao001/serial-workbench/actions/runs/48215653345/job/148003280557) · [Apple Silicon 日志](https://github.com/YanChao001/serial-workbench/actions/runs/48215653345/job/148003280595)

候选 `9e768e88` 的 Apple Silicon 和 Intel 原生套接字都收到额外的限域广播副本。两种架构的签名 Host 各记录两条空报文和两条四字节报文，分别保留独立消息 ID。macOS 的隔离虚拟以太网夹具据此在限域广播场景检查两份副本，独立原生套接字先核对数量，签名 Host 再核对每份报文的 ID、长度及连续字节范围。 [Apple Silicon 对照](https://github.com/YanChao001/serial-workbench/actions/runs/48217241663/job/148008197813) · [Intel 对照](https://github.com/YanChao001/serial-workbench/actions/runs/48217241663/job/148008197732)

候选 `cfada334` 已在 Windows x64、Linux x64、Apple Silicon 和 Intel macOS 各通过九项参考用例以及七种签名 Host 模式。两种 macOS 的独立原生套接字各收到两条空报文和两条四字节报文，签名 Host 逐条核对独立消息 ID，共保留 8 字节，两条空报文各有零长度范围。Windows、Linux 的限域广播各保留一条空报文和四个负载字节。四目标均核对实际发出地址、端口、报文边界及关闭后重新绑定。 [四目标通过日志](https://github.com/YanChao001/serial-workbench/actions/runs/48218044288)

macOS 专项在隔离 runner 建立测试专用虚拟以太网对和目的地址路由。普通账户编译测试，系统账户只运行指定的原生网络、签名 Host 和参考用例。结束后移除临时路由和网卡。托管 runner 的普通账户用例曾以系统服务和本机 SSH 启动，仍复现网络操作被系统拒绝。桌面包声明中英本地网络用途，权限交互按以下步骤单独验收。 [Apple 本地网络权限说明](https://developer.apple.com/documentation/technotes/tn3179-understanding-local-network-privacy)

`macos-offline-installer` 在独立 runner 从实际 DMG 复制 `.app`，从包内 `Info.plist` 和 `zh-Hans.lproj/InfoPlist.strings` 核对两种用途说明，收据在 `install.log`。正式签名包的弹窗和权限行为用普通桌面账户复验。

2026-12-09，Apple Silicon 候选 `472a48da` 的离线 DMG 安装及随包参考用例通过。已下载 `install.log` 与 `source.txt`，核对从挂载映像复制的 `.app` 中英文与简体中文用途文本均与仓库一致。作业用 `--no-sign` 构建，普通桌面授权留在正式签名候选上复验。 [实际 DMG 证据](https://github.com/YanChao001/serial-workbench/actions/runs/48218746011)

1. 在有独立对端的 macOS 15 或更新系统中，使用干净的普通桌面账户或安装前的虚拟机快照。从 Finder 启动用 Apple 签发身份签名的候选 `.app`，在工作台实际发起本地 UDP 操作。核对系统弹窗显示应用名和当前语言的用途说明。中英各复验一次首次弹窗。
2. 拒绝后重试发送，核对独立对端没有收到数据，并记录工作台提示、写入终态和保留的连接配置。区分套接字已打开和对端已收到报文。
3. 在「系统设置 → 隐私与安全性 → 本地网络」允许该应用，再次打开原配置，核对单播、广播和组播的实际收发。重启桌面应用后复验权限保留。收据记录系统版本、架构、候选包、所选接口、应用提示和独立对端结果。

重建归档运行 `pnpm plugin-sdk:fixture`，将 `.cache/plugin-sdk/examples/reference-udp/builtin.js` 交给 `sign_builtin_udp <编译入口> <32 字节版本种子文件> <新归档> swb.product <版本专用 key ID>`。核对公钥、归档、编译入口与清单摘要，验证首次登记及同一 profile 重启。双机上复验实际网卡的限域及定向广播、IPv4 和 IPv6 组播、独立端口和选错接口时的反馈，然后记录适用平台与发行套件证据。

#### WebSocket 设备（NET-03、CONN-12）

SDK、签名 Host 与工作台命令见[共用传输检查](#签名插件传输)。

工作台选「WebSocket 设备」打开连接窗。主动连接使用 `ws://` 或 `wss://` URL，侦听指定本机 IP、端口及握手路径。回环场景可以用独立浏览器作为对端，在连接窗填该页面的 HTTP 来源。每个侦听会话接纳一个对端。主机的配对页面继续通过原配对控制通道工作。发送类型可选二进制或 UTF-8 文本。

```sh
node --test scripts/websocket-transport.test.mjs scripts/components-build.test.mjs
```

独立套接字验证消息分片、空消息、128 KiB 上限、错误路径和浏览器来源、取消握手、正常与异常断连以及再次绑定。独立 Chromium 用浏览器原生 WebSocket 和设备侦听互发文本及二进制。签名 Host 的双角色用例用独立 Rust WebSocket 对端，核对未授权打开被拒、实际线上的发送类型、Raw 数据与同消息标识、旧会话终态和端口回收。先准备固定 Node，再按签名启动用例核对首启、重启及准确归档。WSS 可用本机专用测试证书验证，默认信任配置拒绝未授权证书，仅将测试证书设为一轮隔离 Node 进程的额外信任根后验证文本交换。

首方 `swb.builtin.websocket` 归档由 `sign_builtin_websocket <编译入口> <32 字节版本种子文件> <新归档> swb.product <版本专用 key ID>` 生成，编译入口位于 `.cache/plugin-sdk/examples/reference-websocket/builtin.js`。归档内的 `third-party/ws.LICENSE` 对照锁定依赖随产品分发。独立设备与网络上的运行、客户证书及正式发行按相应专项继续验收。

#### WSS 服务器证书指纹（NET-08）

从受信任的途径取得对端叶证书的 SHA-256 指纹。在 WebSocket 主动连接窗输入 `wss://` 地址和指纹，可用连续的 64 个十六进制字符或冒号分隔的 32 字节。轮换期间以逗号分隔两枚不同的指纹。对端换证后关闭原会话，用新指纹重新连接，然后复验只允许新证书。字段留空时采用现有信任链和主机名检查。

用固定 Node 运行 `node --test scripts/websocket-transport.test.mjs scripts/components-build.test.mjs`。独立回环 TLS 对端在同一地址轮换两张测试叶证书。核对不受信任、主机名不符、指纹不匹配和明文地址被拒，匹配时可交换字节。测试信任根只装入本次 Node 测试进程。用 `pnpm test:ui e2e/browser/plugin-transport.spec.ts --workers=1` 核对中英宽窄窗、错误聚焦、原输入保留、明文校验及提交的指纹。用 Windows 固定 Node 运行签名 Host 的 `native_node_dynamic_transport_opens_bundled_websocket_and_preserves_frames`，核对带指纹的明文请求在对端零连接，同时复验原有不带指纹的双角色收发。`node_packages::product::tests` 核对同 profile 从 0.1.0 升级时保留已启用、停用或主动卸载的决定。验证日志放在 `.cache/device-tls/`。

Windows 本机收据为 `.cache/device-tls/fixed-node.log`、`browser.log`、`windows-signed-websocket.log` 和 `windows-product-upgrade.log`。无头 Chromium 宽窄截图位于 `.cache/device-tls/ui/`。首方 0.1.1 归档 SHA-256 为 `de8a5591fb614dcf3c78d3ba9a3ee17ab3e1a0184ffd9f7c1a479df3c786550e`。严格 Clippy 在与 `main` 一致的 `node_backend/owner.rs` 报 `clippy::enum_variant_names`。临时忽略该项后 Host 和 `client_parity` 的 Clippy 通过，原始与定向日志均在同一证据目录。

合入候选以 `main@c9eb3f40` 为基线。14 项固定 Node、14 项无头 Chromium、8 项 TLS Host 库、8 项归档升级和两项签名 Host 专项通过。签名 IPC 核对明文地址带指纹、失去 CA 授权、CA 源变化和未获系统身份时的零新增连接，正向场景用独立对端核对 `00 FF` 与 Raw 文本回传。双向认证专项核对 CNG、会话关闭后换证、两个隔离 Host 的公开配置重建、录制导出和错误凭据在持久接纳前拒绝。当前首方 0.1.2 归档经复核，SHA-256 为 `e4243f80099b17d30f8120e1977157c7ad220935e59cfd114a8cf1cbf3cd4cbb`。从 `.cache/device-tls/main-sync-evidence-path.txt` 定位候选收据与日志。 [交付 PR #125](https://github.com/YanChao001/serial-workbench/pull/125)

#### 专用 CA 证书导入（NET-08）

在本机桌面的 WSS 连接窗选择 PEM 或 DER CA 文件。可选择单张 DER 证书，或包含至多八张证书的 PEM 文件，文件上限为 32 KiB。选择后显示文件名，显式连接时才读取信任根。选用的 CA 仅用于此连接，常规证书链、主机名和已填指纹均须通过。清除文件重新连接时使用默认信任根。更换源文件内容后需要重新选择，旧引用应拒绝并保留连接草稿。

固定 Node 使用测试 CA 与独立回环 TLS 对端，核对选中 CA 时连接成立、未选时拒绝、叶证书无法充当 CA，以及下一次连接的默认信任未受影响。原生签名 Host 的 `native_node_dynamic_transport_opens_bundled_websocket_and_preserves_frames` 运行实际 `file.register`、Control IPC 与独立 TLS 对端。CA 内容不得进入普通连接参数，操作者必须具有选定文件的内容和元数据读取权限。分别复验无权限、撤权和修改源文件时的对端连接数，以及授权后准确收发。用 `pnpm bindings:check` 核对原生选择器契约，用无头传输用例核对中文窄窗选取、失败保留和明文地址聚焦。

本机签名 Host 的初始夹具回了 WebSocket 关闭帧，但仍持有 TLS 写端，复现了 `CONTROL_UNKNOWN`。夹具增加 TLS 关闭通知后，Host 主动关闭正常结算，两次复验均通过。`.cache/device-tls/` 保留 `ca-signed-websocket-before-tls-shutdown.log`、`ca-signed-websocket.log`、`ca-signed-websocket-retest.log`、`ca-input.log`、`ca-product-upgrade.log`、`ca-fixed-node.log`、`ca-browser.log`、`ca-keyboard.log` 和 `ca-bindings-check.log`。窄窗按 Tab 到达连接按钮，按 Enter 再次提交同一证书绑定。0.1.2 归档 SHA-256 为 `e4243f80099b17d30f8120e1977157c7ad220935e59cfd114a8cf1cbf3cd4cbb`。

隔离原生窗口、实际 TLS 对端、跨平台产品及正式发行按对应环境取证。 [Node.js 证书验证](https://nodejs.org/api/tls.html#tlscheckserveridentityhostname-cert)

#### Windows 系统客户端身份（NET-08、SEC-05）

```sh
cargo test --locked --offline -j1 -p serial-workbench-host --lib device::websocket_tls
```

隔离夹具使用仅在内存打开的合成 PFX。通过公开指纹选择客户端叶证书，由 Windows CNG 完成 TLS 1.3 签名。回环服务端要求并校验客户端证书链，记下实际叶证书指纹，核对收到 `00 FF` 并返回 `ACK`。分别覆盖 ECDSA P-256、P-384、RSA-PSS，并确认三个密钥句柄都拒绝明文导出。夹具在握手之前关闭外层证书库句柄，验证签名器保有该证书上下文。 [Windows 临时证书库](https://learn.microsoft.com/en-us/windows/win32/api/wincrypt/nf-wincrypt-pfximportcertstore)

拒绝场景覆盖找不到指纹、服务端专用证书、服务端名称错误、证书解析后撤回授权，以及客户端未提供身份证书。名称错误时应在请求 CNG 签名之前拒绝。当前用户的个人证书库以只读方式检查不存在的指纹，测试身份留在隔离库。

Windows 本机四项定向测试通过，收据为 `.cache/device-tls/windows-client-identity.log` 和 `windows-client-identity-retest.log`。前期收据 `windows-client-identity-initial.log`、`windows-client-identity-cache.log` 和 `windows-client-identity-curves.log` 保留了临时 CNG 密钥获取和 Windows 对 EC 密钥的算法命名差异。最终复验沿用同一夹具。

Host 全 target 的严格 Clippy 命中与 `main` 一致的 `node_backend/owner.rs` 枚举命名告警。排除 `clippy::enum_variant_names` 后通过。收据为同目录的 `windows-client-identity-clippy.log` 和 `windows-client-identity-clippy-retest.log`。

在独立 Windows 环境给当前用户个人证书库配置可签名的 CNG 客户端证书。用公开叶证书 DER 取得 SHA-256。打开工作台的 WebSocket 主动连接窗，填写 `wss://` 端点和客户端证书指纹，按服务端信任配置选择专用 CA 或系统根。服务端须请求客户端证书，并按独立配置校验证书链。使用真实端点核对客户端指纹、Raw 收发和关闭回执。换证时关闭原连接并填写新指纹，移除旧证书后复验旧指纹。换机重建需要在目标机器重新配置证书和信任，导出与日志中应只出现公开引用。

本机自动化使用上述 Host 库命令，并沿用固定 Node 运行 `native_node_dynamic_transport_opens_bundled_websocket_and_preserves_frames`。产品 Host 通过正常 IPC 验证普通身份不能颁发使用授权、修改端点会失去授权、已授权但查不到系统证书时零新增对端连接。隔离内存证书库测试经同一 Windows WSS 后端收发实际 WebSocket 帧，核对 TX 范围、RX 消息分片及零长度消息、关闭、错误服务端指纹和未发出客户端挑战。后两种在 WebSocket 升级前拒绝。无头浏览器用 `pnpm test:ui e2e/browser/plugin-transport.spec.ts --workers=1` 核对本机 Windows 表单。真实原生窗口使用安装的系统证书、实际跨机重建、桌面诊断包和发行候选仍待独立取证。

Windows 本机 7 项定向 Host 测试、固定 Node 26.13.0 签名 IPC 专项和 12 项无头 Chromium 复验通过。后端实测发送 `00 FF`，接收文本 `ACK OK` 和空二进制消息。签名 IPC 的三类身份拒绝场景合计对端零新增连接。短窗核对了键盘提交，以及提交失败后错误和重试按钮同时可见。收据位于 `.cache/device-tls/` 的 `windows-wss-host-test.log`、`windows-wss-signed-ipc.log` 和 `windows-wss-browser-retest.log`，最终宽窄图在 `windows-wss-ui/`。

最终源码的常规 Host 库复验因 LLVM 内存不足中止。待前端构建完成，在同一命令增加 `--config profile.test.package.serial-workbench-host.debug=0` 后七项均通过，见 `windows-wss-host-retest.log` 与 `windows-wss-host-low-debug-retest.log`。Host 全 target Clippy 排除既有枚举告警后通过。Host 契约、Tauri 绑定、TypeScript 和桌面前端构建已核对，收据为 `windows-wss-host-clippy.log`、`windows-wss-contracts-check.log`、`windows-wss-bindings-check.log`、`windows-wss-typecheck-final.log` 和 `windows-wss-desktop-build-final.log`。

设置固定 Node 的 `SWB_NODE_RUNTIME_TEST_ROOT`，运行正向签名 IPC 专项。夹具使用两个隔离的 Host profile，沿用签名包注册、Control 授权、设备和 Raw 接口。客户端证书查询由 Windows 内存证书库提供。

```sh
cargo test --locked --offline -j1 --config profile.test.package.serial-workbench-host.debug=0 -p serial-workbench-host --lib signed_host_wss_identity_survives_rotation_with_public_receipts_and_export -- --ignored --nocapture
```

独立对端收到 `00 FF`，Host Raw 核对对应发送回执、文本和空二进制消息，封存录制后以正式动作导出 JSONL。证书换为 P-384 时，未关闭的 P-256 会话拒绝替换。关闭并移除旧证书后，旧指纹导致零新增对端连接，新指纹在同一端点实际建立第 2 代会话。第二个 Host 通过公开输入重建连接，拒绝原 Host 的 CA 引用。重新登记 CA 后，系统身份缺失仍导致零新增对端连接。为第二个 Host 配置内存证书后重新握手成功。

旧候选接受了误填在客户端指纹中的合成私钥标记，标记出现在隔离 SQLite 中。修复后，分别复验错误指纹、私钥字段和错误 CA 引用，三者均在接纳前拒绝，按请求编号查不到操作。关闭 Host 后核对 SQLite、公开连接输入和 JSONL 导出中的合成私钥、PFX 及测试密码标记。收据位于 `.cache/device-tls/` 的 `windows-wss-credential-admission-before.log`、`windows-wss-credential-admission-before-sqlite.log` 和 `windows-wss-credential-admission-after.log`。

同一候选的七项 TLS 库测试和原有签名 IPC 回归通过。回归核对普通 WebSocket 双角色、专用 CA 和系统身份拒绝，使用生产证书查找入口。收据为 `windows-wss-credential-lib.log` 和 `windows-wss-credential-signed-regression.log`。Host 全 target Clippy 排除既有枚举告警后通过，见 `windows-wss-credential-clippy.log`。

Windows 系统库回环可在独立 Windows 用户环境运行。从 [合成夹具](../scripts/test-fixtures/device-websocket-windows-client.json)的 `identities.p256.pfx`、`identities.p384.pfx` 和 `identities.rsa.pfx` 解码测试 PFX。将 `$fixturePath` 设为解码后的文件路径，逐一导入，再运行[系统身份回环](#系统身份回环net-08sec-05)。测试密码为 `loopback-test-only`。PFX 包含共用中间证书，须保留以供 Host 构造客户端证书链。客户端系统证书库无需信任合成根证书。临时 PFX 和证书库随隔离环境清理。 [Certutil 导入参数](https://learn.microsoft.com/en-us/windows-server/administration/windows-commands/certutil#importpfx)

```powershell
certutil.exe -user -p loopback-test-only -csp 'Microsoft Software Key Storage Provider' -importPFX My $fixturePath 'NoExport,NoRoot'
```

本机查询 Windows 可选功能时系统要求管理员权限，且没有可执行的 Windows Sandbox 或 `.wsb` 文件关联。使用已安装身份的原生回环保留为独立 Windows 环境取证。

#### macOS 系统客户端身份（NET-08、SEC-05）

在独立 macOS 用户环境，将测试客户端身份装入当前用户文件型钥匙串搜索列表，并允许候选 Host 在无交互下使用签名密钥。源证书的叶 DER SHA-256 即连接参数。复用 Windows 专项的回环对端、Raw、录制和两机重建步骤。分别核对 P-256、P-384、P-521 和 RSA-PSS 的握手与发送回执。增加已锁钥匙串、未获密钥访问、证书仅用于服务端、过期证书以及缺少客户端证书挑战的用例。拒绝时观察钥匙串提示窗、对端连接与 WebSocket 升级次数。默认系统信任和专用 CA 各连接一次，再替换服务端叶指纹复验拒绝。真机改用已签名的候选程序和分别配置身份的机器，记录证书轮换、公开配置导入和诊断包中有无私钥材料。 [Apple 钥匙串 API](https://developer.apple.com/documentation/Technotes/tn3137-on-mac-keychains)

本机通过 8 项 TLS 库测试和正向签名 Windows Host WebSocket 专项。合成证书解析核对 CA 标志、客户端用途、有效期和截短拒绝。13 项无头 Chromium 覆盖 Windows 和 macOS 用户代理下的宽窄窗对齐、WSS 指纹规范化、拒绝明文端点、保留草稿与键盘提交。TypeScript 检查通过。收据位于 `.cache/device-tls/` 的 `macos-shared-wss-windows.log`、`macos-shared-wss-windows-signed.log` 和 `macos-shared-wss-ui.log`。

Windows Host 库全量检查通过 298 项，82 项按测试标记跳过，见 `macos-shared-wss-host-lib.log`。Host 全 target Clippy 排除既有枚举命名告警后通过，见 `macos-shared-wss-clippy.log`。本轮修改的 TypeScript 和文档通过 ESLint、格式及需求账本检查。

Windows 上运行 `cargo check --locked --offline -j1 --target aarch64-apple-darwin -p serial-workbench-host` 时，Clang 在编译 `ring` 时报告缺少 Apple SDK 的 `TargetConditionals.h`，见 `macos-host-cross-check.log`。随后用 `.cache/device-tls/macos-identity-check/Cargo.toml` 引用产品的钥匙串认证与 DER 筛选模块，使用相同版本的 Security.framework 包装和 Rustls 类型。修正 FFI 的 Boolean 转换后局部类型检查与 Clippy 通过，见 `macos-identity-cross-retest.log` 和 `macos-identity-cross-clippy-retest.log`。完整 Host 目标构建、macOS 钥匙串访问及 TLS 握手、隔离原生窗口、实际跨机重建和正式发行仍待验。

本轮使用 Zig 0.15.2 的 Darwin C 头文件通过 `aarch64-apple-darwin` 的 Host 全 target 交叉 Clippy。交叉工具链设置沿用 Linux 专项，目标 C 编译器为 `zig cc -target aarch64-macos.14.0`，并指定 `MACOSX_DEPLOYMENT_TARGET=14.0`，收据为 `.cache/device-tls/macos-host-cross-clippy-zig.log`。原生链接、实际钥匙串及握手仍在待验范围。

#### Linux 系统客户端身份（NET-08、SEC-05）

在独立 Linux 用户环境，通过系统 p11-kit 配置软件或硬件令牌提供方。用 `p11-kit list-modules` 核对模块及令牌已出现。令牌需要可公开查询的 X.509 证书对象，以及相同对象 ID 的签名私钥。所用密钥应支持会话级认证。需要软件 PIN 的令牌可在已解锁的当前用户 Secret Service 登记 PIN。令牌制造商、型号和序列号采用去除末尾填充空格的原值，证书指纹采用小写十六进制。以下命令在终端提示输入 PIN。 [p11-kit 模块配置](https://p11-glue.github.io/p11-glue/p11-kit/manual/pkcs11-conf.html) · [secret-tool 手册](https://manpages.debian.org/trixie/libsecret-tools/secret-tool.1.en.html)

```sh
secret-tool store --label="Serial Workbench PKCS#11 PIN" \
  application serial-workbench purpose pkcs11-pin \
  certificate-sha256 "$cert_sha256" token-manufacturer "$manufacturer" \
  token-model "$token_model" token-serial "$token_serial"
```

Linux 产品验收再验证硬件受保护认证、锁定或缺少 PIN 条目、插拔、令牌上两条并行连接、默认系统信任与专用 CA 切换及证书轮换。复用 [Windows 签名 Host 的场景](#windows-系统客户端身份net-08sec-05)，检查从公开配置跨机重建以及录制、诊断包与日志中的凭据边界。原生令牌、桌面与发行候选须按实际环境取证。

Windows 工作区使用 SHA-256 校验过的 Zig 0.15.2 提供 Linux C 工具链。将 `CC_x86_64_unknown_linux_gnu` 设为 `zig cc -target x86_64-linux-gnu.2.35`，归档器使用 LLVM，设置 `CRATE_CC_NO_DEFAULTS=1` 及目标 CFLAGS `-fPIC` 后运行 `cargo clippy --locked --offline -j1 --target x86_64-unknown-linux-gnu -p serial-workbench-host --all-targets -- -D warnings -A clippy::enum_variant_names`。静态检查通过，收据为 `.cache/device-tls/linux-pkcs11-host-clippy-final.log`。14 项无头 Chromium 通过，其中 Linux 工作台验证指纹字段、宽窄窗、拒绝明文端点、输入保留和键盘提交，见 `linux-pkcs11-ui.log`。

共享 TLS 代码在 Windows 复验通过 8 项库测试与两项固定 Node 的签名 Host 专项。正向用例对端实际收到 `00 FF`，日志记录第 2 代会话、重新配置后的第二 Host、公开引用和录制导出。不合法输入与测试私钥标记均未留在操作库。接纳回归复验普通 WebSocket 双角色、专用 CA、仅限本机 Control 发放授权、修改端点导致授权失效和缺少系统身份时对端零连接。收据位于 `.cache/device-tls/` 的 `linux-pkcs11-windows-tests.log`、`linux-pkcs11-windows-signed.log` 和 `linux-pkcs11-windows-admission.log`。

#### 系统身份回环（NET-08、SEC-05）

在隔离用户环境装入 [合成测试身份](../scripts/test-fixtures/device-websocket-windows-client.json)的 P-256、P-384 与 RSA 证书和对应密钥。Windows 使用当前用户的个人证书库，由 CNG 软件提供方持有密钥。Linux 令牌中的每对证书和密钥使用不同对象 ID。macOS 钥匙串应允许正在运行用例的进程签名。用例经真实平台适配器和共享 WSS 后端核对对端收到预期证书和 `00 FF`，以及 Host 收到文本分片、空消息并完成关闭。错误服务端指纹和未发客户端证书挑战均应在签名及 WebSocket 升级前拒绝。

```sh
cargo test --locked --offline -j1 -p serial-workbench-host --lib installed_system_identity_wss_exchanges_frames_and_releases_socket -- --ignored --nocapture
```

Windows 通过 8 项普通 TLS 库测试与固定 Node 签名 Host 回归。Host 测试首次在 LLVM 阶段内存不足，关闭增量构建并为 Host 设置 `debug=0` 和 `codegen-units=64` 后复验通过。收据位于 `.cache/device-tls/` 的 `tls-installed-fixture-windows.log`、`tls-installed-fixture-windows-retest.log` 和 `tls-installed-fixture-windows-signed.log`。Linux x86_64 与 macOS Apple arm64 的 Host 全目标交叉 Clippy 通过，收据为同目录的 `tls-installed-fixture-linux-clippy.log` 和 `tls-installed-fixture-macos-clippy.log`。其时使用系统已安装身份的回环仍待验。

里程碑候选选择完整四目标检查并开启 `device_tls_e2e`，在隔离托管 runner 上运行同一个库用例。Windows 使用当前用户 CNG 证书库。macOS 使用临时钥匙串，只授权当前候选的测试程序并在结束时恢复搜索列表。Linux 在独立 D-Bus 会话与临时用户目录中使用 p11-kit、SoftHSM 与 Secret Service，核对软件令牌 PIN 查找与真实 TLS 签名。每个目标保留候选 SHA、三种合成客户端证书的 WSS 帧收发与关闭结果、错误指纹及缺少证书挑战的拒绝记录。适用原生桌面、物理令牌、独立跨机和正式发行继续按上面的步骤验收。 [Apple 钥匙串命令](https://github.com/apple-oss-distributions/Security/blob/main/SecurityTool/macOS/security.c) · [p11-kit 用户配置](https://p11-glue.github.io/p11-glue/p11-kit/manual/pkcs11-conf.html)

候选 `c319a9f0` 的四目标运行通过。四份收据分别确认 P-256、P-384 和 RSA-PSS 已通过 TLS 1.3 双向认证，独立对端收到预期叶指纹与 `00 FF`，Host 收到文本分片、空消息并完成关闭。错误服务端指纹与服务端缺少客户端证书挑战均在签名前拒绝。Linux 使用实际 SoftHSM 令牌和 Secret Service，macOS 来自隔离文件型钥匙串，Windows 来自当前用户 CNG 证书库。四个平台的原生桌面基线与中断恢复均有同一候选收据。工作台的证书选源、握手及诊断导出的原生端到端场景继续取证。 [Windows x64](https://github.com/YanChao001/serial-workbench/actions/runs/47314886261/artifacts/15840741744) · [Linux x64](https://github.com/YanChao001/serial-workbench/actions/runs/47314886261/artifacts/15832257093) · [macOS ARM64](https://github.com/YanChao001/serial-workbench/actions/runs/47314886261/artifacts/15840682424) · [macOS Intel](https://github.com/YanChao001/serial-workbench/actions/runs/47314886261/artifacts/15834986427) · [四目标门禁](https://github.com/YanChao001/serial-workbench/actions/runs/47314886261/attempts/2) · [交付 PR #210](https://github.com/YanChao001/serial-workbench/pull/210)

同一候选的 Windows 固定 Node 签名 Host 另通过两项专项。换证回归覆盖公开连接引用、录制导出和第二个独立 Host 的引用重建。传输回归覆盖自定义 CA、默认信任拒绝及无授权时零连接。 [本机专项结果](https://github.com/YanChao001/serial-workbench/pull/210)

#### 工作台原生 WSS 证书与诊断（NET-08）

完整四目标候选启用 `desktop_e2e` 与 `device_tls_e2e`。工作台从系统文件对话框导入专用 CA，先确认导入前拒绝连接，再验证旧新服务端指纹重叠时接受新证书、移除旧指纹后拒绝旧证书。独立 WSS 对端核对系统客户端证书、三次二进制收发和关闭。

原生保存对话框关闭后检查焦点归还，并逐字节比较落盘文件与当前预览。测试检查合成客户端 PFX、私钥文本与测试 PIN 未进入报告。验收制品保留报告字节数与 SHA-256 摘要。

候选 `c396990` 经四目标门禁通过，与 `main@77387d30` 的提交树一致。Windows 首轮签名终端回归在撤权后的重新启用阶段超时，第二轮原生桌面定向复验通过。Windows 收据取自第二轮，其余原生桌面和四目标系统身份收据沿用首轮。 [Windows x64](https://github.com/YanChao001/serial-workbench/actions/runs/47403033824/artifacts/15885269932) · [Ubuntu x64](https://github.com/YanChao001/serial-workbench/actions/runs/47403033824/artifacts/15877838502) · [macOS ARM64](https://github.com/YanChao001/serial-workbench/actions/runs/47403033824/artifacts/15879681240) · [macOS Intel](https://github.com/YanChao001/serial-workbench/actions/runs/47403033824/artifacts/15880266047) · [四目标门禁](https://github.com/YanChao001/serial-workbench/actions/runs/47403033824/attempts/2) · [Windows 首轮](https://github.com/YanChao001/serial-workbench/actions/runs/47403033824/job/145286250592) · [交付 PR #212](https://github.com/YanChao001/serial-workbench/pull/212)

物理令牌在具备相应系统提供方的独立环境复验。先核对令牌及公开证书，再用令牌持有的私钥完成双向认证和实际收发，随后覆盖拔出、认证拒绝和恢复。记录平台、提供方、令牌型号、公开证书指纹、对端握手及帧收据。证据使用公开引用、状态码和摘要。

独立跨机复验仅转移公开配置。在目标机通过当地系统提供方重新选择客户端身份，核对缺少绑定时拒绝连接，重新绑定后完成实际握手与收发，报告仍通过脱敏检查。两端证据记录各自的 Host 实例、平台、公开指纹和收发摘要。

正式发行使用目标平台的最终安装候选，在隔离的支持系统实际安装，从已安装的工作台复验 CA 导入、双向认证、轮换与诊断导出。收据记录候选提交、签名范围、安装器摘要、系统版本和场景结果。 [安装与发行验收](#安装与发行验收)

#### RFC 2217（NET-06）

SDK、签名 Host 与工作台命令见[共用传输检查](#签名插件传输)。

参考包 `reference.rfc2217` 使用独立设备贡献 `reference.rfc2217.transport`。通过已有插件参数入口指定 `host`、`port` 与整数 `baudRate`。默认 8N1、无流控，可显式提交 `dataBits`、`parity`、`stopBits`、`flowControl`、`dtr`、`rts`。停止位取字符串 `1`、`1.5`、`2`，1.5 适用于 5 数据位。选用硬件流控时由流控管理 RTS。 [RFC 2217](https://www.rfc-editor.org/rfc/rfc2217)

```sh
node --test scripts/rfc2217.test.mjs scripts/reference-transport.test.mjs
cargo run --locked -p serial-workbench-host --example sign_reference_rfc2217 -- .cache/plugin-sdk/examples/reference-rfc2217/main.js <32字节种子文件> <新归档> <可信来源ID> <keyID>
```

用独立本机对端验证七项串口设置、确认值不同、拒绝选项、取消、超时、Telnet 分段、控制通知隔离和流控暂停。签名 Host 场景请求 115200 波特率并由对端应答 9600，核对打开失败及实际断连。重新协商成功后核对线路上的八个 Telnet 字节和 Host Raw 中的七个原始字节，末尾验收撤权、重开和停用。

首方 `swb.builtin.rfc2217` 0.1.2 随 Host 登记。工作台从设备下拉选择「RFC 2217 远程串口」，输入远端地址、端口与波特率。展开线路设置以修改串口格式、流控和控制线。在实际宽窄窗口核对输入高度、字段对齐、短窗滚动、错误全文和焦点。选用硬件流控时，RTS 由对端流控接管，表单保留切换前的手动选项。Host 使用同次已确认的波特率、数据位、校验位、停止位和流控构建会话，调用方设置的本地等待和退避时间继续生效。签名场景故意提交不同的会话线路参数，通过 `session.get` 核对实际协商值。主按钮显示协商等待，失败保留草稿供重试。

```sh
cargo test --locked -p serial-workbench-host --lib native_node_bundled_protocol_registers_on_first_start_and_restart -- --ignored --nocapture
node --test scripts/rfc2217.test.mjs scripts/reference-transport.test.mjs scripts/components-build.test.mjs
```

生成首方归档时以 esbuild 针对 Node 26 打包 `reference-rfc2217/builtin.ts`。使用 `sign_builtin_rfc2217 <编译入口> <32 字节版本种子文件> <新归档> swb.product <版本专用 key ID>`，登记并核对归档、入口、清单摘要和来源公钥。原生首启重启用例以实际归档摘要核对来源、激活状态和设备登记。

打开失败继续报告 `PLUGIN_TRANSPORT_OPEN_FAILED`。当前请求的终态可附带 `details.protocol = rfc2217`、`reason` 和具体 `field`。参数不符时提供 `requestedValue` 与 `reportedValue`。无效应答只保留可核验的请求值。工作台按字段显示可读值，例如波特率用 bit/s，流控和控制线复用已有名称。未识别的故障继续显示通用提示。

再次使用签名参考包场景。独立对端回报不同波特率和完全静默时，分别核对 `different_value` 与 `timeout` 终态、确切值和实际断连，再建立新会话核对 Raw。窄窗复验错误全文、重复提示、重试和还原焦点。

进入已打开连接的「控制线与回执」。在宽窗核对两组等高按钮同行，在窄窗核对 DTR 和 RTS 各自同排。等待时显示当前操作。若线路由硬件流控接管，保持该组禁用并显示原因。回执保留请求值、实际值和确认状态。

独立对端复验 DTR 请求置位但回报复位，以及 RTS 确认置位。发送 Raw 字节后再回复 DTR，检查 Host 的回执前 Raw 已推进。无权限的命令不得上网，流控暂停期间超时的待提交命令可明确结算未发送。发出后静默则观察未知终态、实际断连和新一代会话。用 `cargo test --locked -p serial-workbench-host --lib known_predecessor_upgrades_and_preserves_the_profile_decision` 复验 0.1.0 的启用、停用和卸载意图能正确迁移。

Linux 的 `linux-ser2net` 专项以随包签名的 RFC 2217 提供方连接独立 ser2net 进程。ser2net 直接打开内核 PTY。在本机回环先核对未经授权的请求不建立连接，随后核对 Host 与 PTY 均读到协商后的波特率。两端互发含 `00`、`FF`、CR 和 LF 的不同字节，校验发送回执与原始接收。关闭首代后检查对端套接字释放，以新波特率重开并核对代次，再结束 ser2net 检查 Host 检测到断开。物理串口服务器、跨机网络及正式发行分别取证。 [专项入口](./testing.md#rust-与生成) · [ser2net 配置](https://manpages.ubuntu.com/manpages/jammy/man5/ser2net.yaml.5.html)

2026-12-09，候选 `05230f2a` 在 Ubuntu 22.04 x64 通过 ser2net 4.3.4 专项。随包签名提供方 `0.1.1` 的两次会话分别将串口设置为 115200 和 38400 bit/s，Host 与 Linux `termios` 的读回一致。两代均通过含 `FF` 的独立双向收发。拒绝请求未建立连接，首代关闭释放连接，第二代在服务端退出后进入断开状态，侦听端口也已回收。同次通过参考 RFC 2217 的参数拒绝和控制线回执、随包 UDP 和 WebSocket，以及 Host 全目标严格 Clippy。`ser2net.log` 的 SHA-256 为 `fbffd4bf6fb12905fd479ccc7013ca87b38e153ad0882e245faf7250a2c52d1d`。 [实测作业](https://github.com/YanChao001/serial-workbench/actions/runs/48188486076/job/147909884046) · [收据](https://github.com/YanChao001/serial-workbench/actions/runs/48188486076/artifacts/16230536610) · [交付 PR #333](https://github.com/YanChao001/serial-workbench/pull/333)

### 有序会话钩子

按[签名运行时](#签名运行时与-sdk)准备资源后，运行 `cargo test --locked -p serial-workbench-host --lib native_node_task_session_hooks_ -- --ignored --nocapture`。签名任务通过 Virtual Echo 核对原代次的打开、实际 RX、最终 TX 回执与关闭，并在回调失败时验证 reader 名额释放。运行 `cargo test --locked -p serial-workbench-host --test session_lifecycle --test stream_budget` 覆盖底层故障、未结算 TX、撤权重授与旧代次的收尾。 `node --test scripts/node-backend-cancellation.test.mjs` 复验迟到页、租约释放及缺口续读。

### 命令库变量与行尾（IO-05、IO-07）

在工作区命令库打开已保存的命令。`${name}` 代入指定值，`$${name}` 保留字面量。变量名区分大小写，以 ASCII 字母或下划线开头，后续可包含 ASCII 字母、数字、下划线、点和连字符。重复变量使用同一个值，替换值中的占位符保持原样。确认有显式空值选项，未赋值和超出草稿字节上限时无法载入草稿。

载入命令后核对发送格式、编码、覆盖行尾及恢复发送行尾的操作。由未绑定草稿连接设备时，确认正文和命令参数一起转入该会话。核对正文先按发送格式编码，接着追加行尾，最后追加校验。按校验设置分别核对计算范围是否包括行尾。对照最终预览与实际 TX，验证载入草稿时 TX 计数保持原值，替换后含非法 HEX 时发送不可用。软件回归使用 `pnpm test:ui e2e/browser/command-library.spec.ts`。实体串口与发行候选按各自阶段验收。

### 发送与命令库的编辑撤销（UX-12）

发送区沿用多行编辑器的撤销与重做。在命令库打开一个命令或分组后，名称、备注、正文、发送格式、编码和行尾按编辑顺序进入当前草稿的撤销栈。保留原始输入，撤销、重做不完整的自定义 HEX 行尾时同时恢复校验文本和保存可用性。连续输入按同字段的短时编辑合并，切换控件、粘贴和修改选项保留独立步骤。

```text
宽窗                                窄窗
名称 [Modem reset       ]            名称 [Modem reset]
备注 [恢复模组默认设置  ]            备注 [恢复模组默认设置]
正文 [ATZ               ]            正文 [ATZ       ]
格式 [文本]  编码 [UTF-8]  行尾 [LF]  格式、编码、行尾
[撤销编辑] [重做编辑]      [取消][保存] [撤销编辑] [重做编辑]
                                    [取消][保存]
```

复用两个同高的次操作按钮，宽窗在操作栏左侧，窄窗随空间换行。键盘可在当前表单用 Ctrl/Cmd+Z、Ctrl/Cmd+Shift+Z，Windows 和 Linux 也可用 Ctrl+Y。保持焦点，动态宣告编辑结果。撤销到初始值后，关闭无需再确认丢弃。撤销后新编辑清空重做分支。切换编辑对象、取消或收到保存终态时结束该草稿的历史。保存失败保留草稿及历史。撤销和重做本身不提交命令库变更或串口写入。

无头验证命令字段跨控件撤销、键盘和按钮、窄窗换行、无保存副作用、新编辑截断重做、无效输入复原、保存结算及不同编辑对象隔离。发送编辑器回归同时核对正文、缩进、注释、选区和发送的字节。

### 命令库归档（IO-07）

从桌面命令库导出 `.swb-commands.jsonl`，再导入另一个工作区，核对分组、顺序、正文、备注、编码和行尾。目标已有相同 ID 时，确认原命令仍能读取，导入副本位于自己的分组。取消文件选择后复查命令库 revision。用截断文件、已存在的导出路径和过期 revision 核对失败。用满盘夹具复查导入事务回滚，原有记录和 revision 仍可读取。

运行 `cargo test --locked -p serial-workbench-host --test shared_documents_host command_archives` 核对真实 IPC 和落盘。存储用例 `cargo test --locked -p serial-workbench-host --lib command_archive` 对照跨页顺序和失败回滚。`pnpm test:ui e2e/browser/command-library.spec.ts` 使用无头浏览器核对选择、取消和终态刷新。Windows 原生桌面门禁使用同一应用窗口的打开与保存对话框，核对导入后列表、导出归档的正文、备注、编码和行尾。保存路径的写入授权可读取导出终态，读取归档正文仍需独立文件授权。该作业保留 `command-archive-roundtrip.json`，记录对话框归属、焦点归还、归档 revision、文件字节数和摘要。

### 通用分帧（PROTO-01）

通用分帧通过 `swb.reference.framing.scan` 动作读取获准会话代次的 Raw RX。`startEventSeq` 和 `endEventSeq` 选定左闭右开的已留存事件区间。返回的帧包含原始字节、起止事件及字节范围。`incompleteBytes` 统计范围内未组成完整帧的字节，包括噪声、超长候选和未闭合帧。

签名分帧包启用后，选择实际串口会话，从「工作区菜单」打开「协议分帧」。用「使用已接收范围」填入当前可见接收数据的区间，或手动填写事件序号。扫描提交时复核动作授权。成功后核对十六进制帧、事件和字节位置，结果有续页时可请求下一页。关闭面板停止等待，已接纳的操作由 Host 结算。手动安装与启用测试签名包用现有插件管理流程，正式随包分发按发行环境验收。

安装并发回归用固定 Node 触发已有包恢复，定点暂停恢复名额的归还。对另一签名包发起安装后，核对操作保持排队且尚未执行。解除恢复屏障后，核对原安装操作成功结算，新包仍待启用。用例为 `native_node_install_waits_for_other_package_recovery`，与正式 Host 首启后安装参考终端的 CI 场景互补。

正式 Host 的参考终端验收还检查共享 Node 的卸载保护。停用终端并撤销其来源后，分帧仍活动时卸载返回 `HOST_BUSY`，安装快照及分帧登记保持一致。通过本机管理入口停用分帧后，按新的安装 revision 卸载终端，再恢复原分帧包。验收核对同一归档和来源、重新登记及最终安装快照。

每次扫描最多处理 1024 个事件和 65,536 个 RX 字节，最多返回 128 帧。还有可返回的帧时，结果包含 `nextCursor`。下一次调用沿用原来的 `endEventSeq` 和分帧配置，把游标的 `eventSeq`、`byteStart` 分别传给 `startEventSeq`、`startByte`。未完成字节计数覆盖本次处理的区间，到下一帧起点为止。即使相邻帧在同一个 Raw 事件中，后续调用仍可从准确字节继续。

- 用 `fixedLength`、`delimiterBase64` 或 `lengthField` 选择主边界。长度字段按给出的偏移、位宽和端序读无符号整数，再加 `adjustment` 得到整帧原始字节数。
- 可添加 `headerBase64` 和 `footerBase64` 核对帧头帧尾。仅用帧尾时，它也是结束标记。指定独立分隔符时，帧尾紧邻分隔符之前。`escapeByte` 保护紧随其后的一个字节，输出保留原始转义。
- `idleTimeoutMs` 可独立分帧，也可结束其他模式的连续段。仅按静默分帧时，由同源接收时钟的下一次收块确认边界。换钟、来源精度变化、回退、缺口和未观测到后续收块的末段保留为未完成数据。

先按[签名运行时与 SDK](#签名运行时与-sdk)准备固定 Node 和 `SWB_NODE_RUNTIME_TEST_ROOT`，然后运行分帧的软件与原生验收。

```sh
node --test scripts/reference-framing.test.mjs
pnpm plugin-sdk:fixture
cargo test --locked -p serial-workbench-host --test client_parity native_node_dynamic_reference_framing_ -- --ignored --nocapture
```

软件测试核对跨页字节、超长帧恢复、转义、缺口与同源静默。原生测试用本轮测试签名的清单安装并启用插件，以 Virtual Echo 返回一段包含无效长度的输入。通过真实 Host IPC 调用解析器，核对两帧的正文及来源和三字节未完成计数。独立设备上的线路静默和正式发行包按各自条件验收。

首方归档使用 `node --test scripts/product-framing.test.mjs` 对照 TypeScript 编译结果、清单和完整 ZIP 摘要。运行 `cargo test --locked -p serial-workbench-host --lib node_packages::product::tests` 核对签名、原子安装后的内容证明和外部安装入口的来源隔离。发行描述的 `bundledNodePackages` 记录包版本、归档摘要及承载它的 Host 组件。

在同一固定运行时环境执行 `cargo test --locked -p serial-workbench-host --lib native_node_bundled_protocol_ -- --ignored --nocapture`。用独立 profile 验证首次自动登记、真实 Node 解析器发布、重启后 Host 换代及安装 revision 保持。产品单测另验取消后重试、同 ID 本地包保持原信任，以及停用和卸载后继续尊重用户选择。断网安装、打开真实桌面和线路样本按发行与实机专项覆盖。

### 会话对比（PROTO-11）

运行 `pnpm exec vitest run src/features/workbench/session-comparison-model.test.ts`。使用相同帧长读取两段只读录制，以原始事件和字节界限核对数据。位置模式保留已知缺失帧的序号，前缀和多字段模式分别用插入帧、重复键、无法解码的键及乱序设备地址核对配对。字节差检查零基半开区间，字段差检查同字段的原值和解码值。右侧相对耗时减左侧相对耗时，跨时钟、采集缺口或非单调时间返回未知。夹具校对高位纳秒、跨接收块来源及两侧边界。打开两份只读回放，各读取需要对照的页，在字段图表输入已知帧起点和帧长。把第一份用作基准、第二份用作对照，再从回放工具栏打开「会话对比」。切换对齐键后重新计算，展开结果行核对原始 HEX、事件和录制序号，以及右侧相对时间减左侧相对时间。运行 `pnpm test:ui e2e/browser/replay-layout.spec.ts --grep "two recordings compare" --workers=1`，模拟 Host 对照两份样本并验证访问撤销后收回原始内容。通过当前有内容读取权限的会话调用字段包动作 `swb.reference.fields.compareSessions`。每侧传入有序的 `position` 和 `bytesBase64`，可提供精确纳秒和连续片段编号。首次读取核对全窗摘要，使用零基 `detail.rowIndex` 选择明细，分别用 `byteOffset` 和 `fieldOffset` 分页。运行 `node --test scripts/protocol-field-actions.test.mjs scripts/product-protocol-fields.test.mjs` 核对契约、签名包一致性及分页金样。原生固定 Node 用例 `native_node_bundled_protocol_registers_on_first_start_and_restart` 核对未授权拒绝、授权后读回原始差异与精确时差。对 0.1.0 和 0.2.0 分别核对启用、停用、卸载和重复启动后身份保持。

### 双会话对比（DISP-17）

在同一个工作台打开两个不同的串口会话，在「工作台菜单」选择「双会话对比」。检查会话名称和接收记录，宽窗并排，窄窗上下排列。两端的记录区均可独立聚焦和滚动。选择一条记录可逐页查看其完整 HEX 及半开字节范围。打开、滚动和查看字节期间核对既有读流持续运行且无新增发送。

分别选择按时间、事件号和 RX 字节偏移。时间定位需要同一单调源时钟和对侧连续记录，落在容差内时显示实际差值。事件号定位只使用对侧同号记录，偏移定位检查对侧实际包含字节的半开区间。对侧缺失时留在原位置，显示无可定位记录。关闭联动时保留当前滚动位置。撤销某一会话的读取后，原字节和所选详情从该侧消失，另一侧仍可查看。

用 `pnpm exec vitest run src/features/workbench/live-session-comparison-model.test.ts` 核对 64 位坐标、时钟与缺口，用 `pnpm test:ui e2e/browser/live-session-comparison.spec.ts --workers=1` 核对真实界面中的滚动、两侧位置、授权和焦点。实机使用两个不同数据源，分别注入长短不同的字节串及接收缺口，对照两侧 Host Raw 坐标和工具位置。

Windows x64 无头 Chromium 用基线 `5fafacd9` 复现右侧读流撤权时，左侧从 1008 CSS px 跳回顶部。候选 `45486745` 在对话框打开期间向两侧分别追加 3 条 RX 记录，左、右滚动位置保持 1008、1904 CSS px。撤销右侧后，右侧字节及展开详情消失，左侧事件 19 仍在视口里，位置仍为 1008 CSS px，焦点保持。已复核宽窗并排、窄窗上下排列、三种定位规则、读流缺口时对侧留在原位和关闭后焦点恢复。整个流程复用两条 Raw 读流，无发送动作。

9 项对比模型测试、6 项无头 Chromium 回归、生产界面构建、类型检查及限定 lint 通过。基线和候选日志分别为 `.cache/disp17-position-red.log` 和 `.cache/disp17-comparison-final.log`，SHA-256 分别为 `5898b10b2813ec75338ac9e5623f48accc2e2f21abeacc6a9ae39d3a56bf0c80` 和 `5d0a1bd5a66f4b78125555eb6695ef0000de232daeb6259b4bf64746614e2052`。候选的宽窄截图保存在 `.cache/disp17-comparison-final/`，滚动测量记录位于 `.cache/disp17-final-comparison-results.json` 的 `independent-positions` 附件。双数据源实机、原生 WebView 和其余适用平台待验。 [交付 PR #285](https://github.com/YanChao001/serial-workbench/pull/285)

### 帧字段定义与报文构造（PROTO-02、PROTO-05、PROTO-07、PROTO-19）

在分帧结果选择一帧，然后选择 JSON 或 YAML，填写版本为字符串 `"1"` 的定义。`byteLength` 是整帧字节数。每个字段用 `id`、`kind`、`byteOffset` 和宽度或校验算法描述。字节偏移位于帧内，结果显示折算后的半开原始字节范围和实际 HEX。十进制比例 `scale` 与偏移 `bias` 使用字符串，枚举 `labels` 以原始整数为键，可选 `unit`。整数和位域使用指定端序与符号位。校验字段以 `coverageStart` 和 `coverageEnd` 选定计算区间。

在桌面工作台用「打开定义文件」选择 UTF-8 的 `.json`、`.yaml` 或 `.yml`，核对文件名、自动选择的格式和定义错误的行列。取消选择、文件超限或内容摘要不符时，先前草稿应保留。读取延迟期间继续编辑，再核对晚到的文件结果保留最新草稿。

选择「编辑字段值」后输入整数或浮点值，再点「预览报文」。未连接串口时可从全零字节开始。以捕获帧为底稿时保留定义之外的字节与位。预览核对整数宽度及浮点端序、HEX 字节、解码回读和从 0 开始的生成范围。输入溢出时定位字段，修改格式、定义或字段值后检查旧结果立即失效。将同一定义改用 YAML，核对解析、构造及不支持版本的路径和行列。

随包签名字段包提供 `swb.reference.fields.decode` 和 `swb.reference.fields.encode`。两者接收 `definition` 文本，`definitionFormat` 可指定为 `yaml`，缺省为 `json`。解码接收 `bytesBase64`，构造接收字符串映射 `values`，可用 `baseBytesBase64` 保留未定义位。对定义错误核对返回的 `path` 和 `position`，对字节或工程值错误核对 `path`。两个动作均沿用目标会话的读取授权。

运行 `node --test scripts/protocol-fields.test.mjs scripts/protocol-field-actions.test.mjs scripts/product-protocol-fields.test.mjs` 核对位宽、浮点、严格 UTF-8、独立物理位、64 位精确往返、校验依赖、定义错误、取消及归档来源。使用 `pnpm test:ui e2e/browser/framing-tool.spec.ts` 核对分帧结果上的字段值、原始字节绝对偏移、数值构造及 YAML 行列。用同一原生启动用例对照两个独立包的重启登记、会话授权、真实操作终态和文件结果。

### 结构化表格（DISP-18）

在工作台的协议分帧范围验证固定帧起点，使用含数值、带单位字段、校验和标定的定义开始跟随。在已确认的帧头前放入噪声，拆分同一帧横跨两个 RX 事件，随后连续送入多帧。另用转义头尾、跨事件帧头和源静默验证拆帧。核对表格只显示最新完整帧，并能按原始绝对字节范围定位。制造坏校验、标定表外值、读者缺口和源配置变更。检查质量文字、无完整值时的状态以及来源失效后不沿用旧数据。切换会话、关闭重开或编辑定义后需要重新对准，历史和构造预览继续独立使用。

在寄存器监视读取保持表，观察连续读回的值与质量。从第二行进入写入，检查确认前保持零发送、地址与线上的字一致，确认后显示真正匹配的设备应答。设备拒绝或超时按原状态显示，输入寄存器保持只读。宽窄窗核对表头、滚动和焦点。

本地软件回归使用 `node --test scripts/reference-framing.test.mjs scripts/product-framing.test.mjs scripts/protocol-fields.test.mjs scripts/protocol-field-actions.test.mjs scripts/product-protocol-fields.test.mjs` 对照参考分帧处理器和字段管线。`pnpm test:ui e2e/browser/framing-tool.spec.ts --workers=1` 核对 420 × 460 和 1240 × 760 窗口、绝对字节回查，以及模拟对端返回的匹配写回应答和设备异常。实物用 Modbus 对端核对选址、写回应答与独立读回。独立原生窗口及正式安装后复跑该场景和 T10 的带单位金样。 [验收方案与功能映射](./requirements.md#附件验收方案与功能映射)

Windows x64 无头 Chromium 的基线 `9ae8f480` 收到正确的 FC16 写回应答后，寄存器表及第二行值 `1` 消失。候选 `9c21a49d` 保留该行并标为先前读回值，显示关联的 RX 响应范围 `[12, 20)`。确认前无额外发送。明确确认后，线缆请求为 PDU 地址 102、寄存器字 `5678 1234`。下一次 FC03 独立读取才使该行更新为 `305419896`。写入拒绝及响应超时保留读数与质量，并分别显示异常码和超时。切换至输入寄存器清除旧表、隐藏写入入口。

同一候选在 420 × 460 和 1240 × 760 的真实界面核对字段值、摄氏度单位、校验与标定质量、半开 RX 字节范围、跨块续帧和读者缺口后的重建。清除来源后重新扫描，再从表格回到实际 HEX 选区。Node 用例覆盖带转义分帧、源静默、紧接新帧、字段精度和签名归档。主线的图表整数采样方法曾进入两个随包编解码模块，导致协议字段及串口自动化模块与锁定摘要不一致。候选将其改为图表独立导入，两个模块重新构建后的摘要均与原签名归档匹配，归档和信任描述未修改。

36 项 Node 回归、15 项 Vitest、4 项无头 Chromium 回归、类型检查、生产界面构建及限定 lint 通过。基线与候选日志分别为 `.cache/disp18-register-red.log` 和 `.cache/disp18-field-final.log`，SHA-256 分别为 `f94cff4e26bcada170c3e0bf7b00065a0ef893094a6d7790e9d151a66e0885da` 和 `feaf273ca38349b6ee753d520ef45143f73893723768032f90d2eb25d35f7724`。候选截图保存在 `.cache/disp18-field-final/`。实物对端、原生 WebView 与正式候选仍待验。 [交付 PR #286](https://github.com/YanChao001/serial-workbench/pull/286)

### 帧模板（IO-14）

从工作台「协议分帧」展开「帧模板」，以线上顺序查看帧头、长度、序号、负载、校验和帧尾。模板可调整无符号字段宽度和端序，给序号和负载命名，选择 HEX 或 UTF-8 负载，以及指定长度和校验覆盖范围。整帧上限为 4,096 字节。可从「模板 JSON」读取或应用版本为字符串 `"1"` 的定义。无效或未来版本应保留当前定义和待修正文本。

默认模板输入序号 `258` 和负载 `10 20 30`，预览 `AA 55 03 02 01 10 20 30 03 0D`。长度 `03` 来自 `[5, 8)`，序号为小端的 `02 01`，XOR 校验 `03` 来自 `[3, 8)`。用同一定义反解，核对命名变量与 6 段原字节范围。替换校验为 `04`，应定位校验错误。改用多字节 UTF-8 时按编码后字节计算长度。整个工具可离线使用，预览、反解和应用定义都保持零发送请求。

随包字段包 0.4.0 的 `swb.reference.fields.frameTemplate` 接收 `template` JSON 字符串。`mode` 为 `assemble` 时传 `values` 字符串映射，为 `decode` 时传 `bytesBase64`。用有读取权限的会话核对 `verified` 报告、精确帧字节及每段覆盖范围，损坏数据返回 `invalid` 及路径。没有相应权限时应拒绝执行。使用隔离原生 Host 的 `native_node_bundled_protocol_registers_on_first_start_and_restart` 验证首启和重启。迁移可用 `known_predecessor_upgrades_and_preserves_the_profile_decision` 核对原启用、停用或卸载选择。

定向脚本测试使用 `node --test scripts/frame-template.test.mjs scripts/protocol-fields.test.mjs scripts/protocol-field-actions.test.mjs scripts/product-protocol-fields.test.mjs`。界面用 `pnpm test:ui e2e/browser/framing-tool.spec.ts`，在窄短窗和宽窗核对共享尺寸、对齐、结果表独立滚动、修改后清除过期预览，以及错误字段与原字节定位。

此项实机验收不适用。工作台预览和随包编解码动作均对显式提供的完整字节构造和反解。T07 中涉及实时来源与线路的场景按相应分帧和传输条目验收。正式签名包在独立环境断网安装后，核对随包字段包自动登记、重启可用及同一金样的构造和反解。 [验收方案与功能映射](./requirements.md#附件验收方案与功能映射)

### 发送前预处理（IO-15）

打开有发送编辑器的会话，在发送区打开「发送前预处理」，启用后填写 JSON 步骤数组，再选「生成预览」。数组可配置一到八步，定义上限为 16,384 个 UTF-16 码元。每步接收上一阶段的字节。字符映射和发送编码先得到正文，预处理完成后追加选定的行尾，再按发送校验设置计算校验。正文、中间数据与最终发送各受 128 KiB 上限约束。

- 编码转换使用 `{"kind":"encoding","from":"utf-8","to":"gb18030"}`。以 UTF-8 输入「你」，确认预览正文为 `C4 E3`。再将目标改为 ASCII，检查第 1 步报错且无发送。
- JSON 封装使用 `{"kind":"json","field":"data","format":"text"}`，要求正文为有效 UTF-8。二进制正文选择 `"base64"`。以 UTF-8 输入 `A你`、行尾设为 CRLF、校验设为 Sum-8，确认 18 字节预览以 `0D 0A D6` 结尾。改成 `B你` 后原预览失效，重新生成后校验字节为 `D7`。
- Node 扩展使用 `{"kind":"query","actionId":"example.transform","input":"payload","output":"result","params":{"mode":"sample"}}`。替换为当前 Host 目录中已安装、有执行信任且支持该会话的 SDK 查询。查询权限限于 `metadata.read` 和 `content.read`，由 Host 检查实际授权。输入和输出字段传递标准 Base64，`params` 可省略且不能占用输入字段。核对请求目标、解析结果和最终字节，拒权、无效 Base64、空结果、超限或换目标时预览失效。

未生成预览、等待、失败或草稿过期时，核对发送不可用且 Host 收不到写入。生成成功后核对单次发送、按住连发及全局热键均取当前最终预览并继续沿用写入授权。关闭设置时丢弃等待中的晚结果。同一视图重连或会话换代后保留步骤和启用状态，重新生成前仍禁止发送。两个已打开的视图各自保留设置，切回启用的视图必须重新生成。运行 `pnpm exec vitest run src/features/workbench/send-preprocess.test.ts src/features/workbench/send-panel.test.tsx` 与 `pnpm test:ui e2e/browser/send-preprocess.spec.ts e2e/browser/hold-send.spec.ts e2e/browser/global-send.spec.ts`。

M4 的签名 Host 检查使用固定 Node 和独立的 Virtual Echo 会话。按[签名运行时与 SDK](#签名运行时与-sdk)设置 `SWB_NODE_RUNTIME_TEST_ROOT`，运行 `cargo test --locked -p serial-workbench-host --test client_parity native_node_dynamic_send_preprocess_ -- --ignored --test-threads=1`。独立客户端先因缺少会话读取权限被拒，获准后查询将 `00 41 FF` 转换为 `FF 41 00`。继续核对查询授权不包含发送，另获写入授权后仅接纳 3 个转换字节，回执属于原会话和代次。 [签名用例](../crates/host/tests/client_parity/node_plugins.rs)

M5 的市场包 `swb.reference.send-preprocess` 提供 zlib 及 JWE 查询。通过市场安装，明确执行信任后启用。在发送预处理编辑器填写步骤。压缩可以独立使用，也可以放在加密之前。把下面的占位值换成接收方 2048 至 4096 位 RSA 公钥的 DER SPKI 标准 Base64。

```json
[
  {
    "kind": "query",
    "actionId": "swb.reference.send-preprocess.compressZlib",
    "input": "payload",
    "output": "output"
  },
  {
    "kind": "query",
    "actionId": "swb.reference.send-preprocess.encryptJwe",
    "input": "payload",
    "output": "output",
    "params": { "recipientPublicKey": "<Base64 DER SPKI>" }
  }
]
```

压缩输出是 zlib 帧。加密输出是 ASCII JWE 紧凑序列化，接收端用 RSA-OAEP-256 解封内容密钥，验证 A256GCM 标签并解密。每次重新生成加密预览均使用新的内容密钥和随机 IV。写入使用已确认的完整预览。 [JWE](https://www.rfc-editor.org/rfc/rfc7516.html) · [算法定义](https://www.rfc-editor.org/rfc/rfc7518.html)

运行 `pnpm plugin-sdk:fixture`，再用 Host 示例 `sign_reference_send_preprocess` 签发 ZIP。参数依次为 `.cache/plugin-sdk/examples/reference-send-preprocess/main.mjs`、发行者 32 字节种子文件、新 ZIP、来源 ID、密钥 ID。签发收据的 `archiveSha256` 和 `sourceApproval` 用于目录发布。复现隔离验收时用测试来源 `test-source`、密钥 ID `test-key` 和 32 个值为 7 的字节作为临时种子。设置 `SWB_TEST_SEND_PREPROCESS_ARCHIVE` 为输出 ZIP 的绝对路径，并依照[签名运行时](#签名运行时与-sdk)设置 `SWB_NODE_RUNTIME_TEST_ROOT`。构建 `cargo build --locked -p serial-workbench-host --example stage_market_release`，将 `SWB_TEST_MARKET_STAGE_TOOL` 指向生成的程序绝对路径。同时准备 OpenSSL 3，可通过 `SWB_TEST_OPENSSL` 指定路径。

```sh
node --test scripts/reference-send-preprocess.test.mjs
cargo test --locked -p serial-workbench-host --test marketplace_https market_https_installs_preprocessing -- --ignored --nocapture
pnpm test:ui e2e/browser/send-preprocess.spec.ts e2e/browser/hold-send.spec.ts e2e/browser/global-send.spec.ts --workers=1
```

Windows 本机的隔离 HTTPS 用例安装了签发工具输出的原始 ZIP，经本机 IPC 确认执行信任并启用。固定 Node 将输入 `00 41 FF` 压缩为 `78 9C 63 70 FC 0F 00 01 84 01 41`。无效公钥和仅查询授权期间 Raw 均为零 TX。补授写入后仅接纳一笔 450 字节的 JWE，Virtual Echo 回显完全一致。独立接收进程使用 Web Crypto 验证认证标签并解密，解压后恢复原 3 字节。5 项 Node、10 项 Host 市场集成和 7 项无头工作台用例通过。无头工作台用实际处理器结果核对两步顺序、失败时零发送和预览字节与写入完全一致。签发收据、ZIP 和日志在 `.cache/host-marketplace/preprocess/`。实机使用独立对端比对最终字节，正式签名候选在独立环境断网安装后复验固定运行时、已取得的扩展和同一发送路径。

复验四目标软件时启用 `send_preprocess_e2e` 和 `desktop_e2e`。Host 专项复用该目标已验证的固定运行时，收据记录候选提交、运行时清单及测试 ZIP 的 SHA-256。隔离原生工作台从市场认可签发密钥、安装同一签名插件并启用，验证无效公钥时发送按钮禁用且 Raw 没有发送或写入意图。有效配置核对预览的 450 字节和实际 TX、RX 一致，接收端验证认证标签并解压回 `00 41 FF`。本机可用 `SWB_SEND_PREPROCESS_TARGET`、`SWB_NODE_RUNTIME_TEST_ROOT` 及 OpenSSL 3 配置运行 `node scripts/ci-send-preprocess.mjs`，从 `artifacts/send-preprocess/host-*/receipt.json` 核对本机收据。 [里程碑参数与产物](./testing.md#持续集成)

候选 `955b08fb` 的四个 Host 和四个隔离原生桌面均通过。各目标的签发收据、Host 测试与原生安装使用同一包摘要。原生按一次归档下载、无效公钥零写入、有效配置唯一一笔 450 字节 TX 和完整 RX 验收。独立接收端验证认证标签并恢复 `00 41 FF`。Windows CH340 COM5 在 115200 8N1、无流控下通过物理短接回环。实机收据保留发送操作 ID、双向载荷摘要和已关闭会话，详见交付 PR。独立物理串口对端和正式签名安装待验。 [交付 PR #218](https://github.com/YanChao001/serial-workbench/pull/218) · [四目标 CI](https://github.com/YanChao001/serial-workbench/actions/runs/47512698986)

### CRC 识别与验证（PROTO-03）

在工作台的「协议分帧」内展开「CRC 识别」。分别填写参与计算的 HEX 字节和从实物或样本读取的校验字节。可限定目录中的位宽或校验字节序，也可自动寻找同字节长度的候选。非整字节位宽右对齐填写。输入 `31 32 33 34 35 36 37 38 39` 与 `37 4B`，选择 16 位，核对列出低位字节在前的 CRC-16/MODBUS，并仍提示补充样本。重复该输入时不同样本计数保持为 1，给相同报文输入不同校验值时显示冲突。

添加 `01 03 00 00 00 0A` 与 `C5 CD`，核对同一目录候选与两条报文相符，多项式、初始值、输入与输出反射、末异或可读。切换为大端后核对没有匹配。另用 `00` 与 `00` 在 8 位目录核对多个候选可见。目录的范围由 104 个已列出模型定义。 [CRC 参数与金样](https://reveng.sourceforge.io/crc-catalogue/all.htm)

`swb.reference.fields.identifyCrc` 以目标会话为范围。输入 `samples` 中每项含 `bytesBase64` 与 `checksumBase64`，最多 16 项，每项覆盖字节最多 4096。可传 `width` 与 `order`。核对未授权拒绝、获准后读取实际结果引用、不同样本数、候选参数和补样本提示。运行 `node --test scripts/crc-recognition.test.mjs scripts/protocol-field-actions.test.mjs` 和上述分帧浏览器、原生启动用例。

### 总线负载（VIZ-10）

在实时或回放的字段工具完成分帧后，展开「总线负载」，选择 10、100 或 1000 ms 窗口。检查源时钟、最大时间刻度和观测范围。只统计 RX 字节区间及 TX 最终回执的已确认区间，发送意图与未知部分不进入已确认速率。分帧核对留存来源，以帧末时间入窗，启用字段定义后再核对协议错误率。跨源或缺口不能补成完整窗口，最后一个未观测完的窗口显示已知量。翻至分帧续页或从回放块内选定起点时，检查分帧范围不足的窗口仍保留已知原始吞吐，帧率和协议错误率留空。运行 `pnpm exec vitest run src/features/workbench/bus-load-model.test.ts` 核对边界、坏校验、部分发送和高位源时间。物理线路奇偶校验和帧错误待受控设备及独立仪器核对。

### 帧异常检查（PROTO-08）

在「协议分帧」扫描有权读取的会话范围，再在「协议字段」下打开「帧异常」。字段定义提供期望长度、校验字段和可选整数或位序号。填入序号字段、允许推断的最大缺帧数及帧间时限。相邻序号按字段位宽回绕。有限的向前缺失显示实收序号和预期序号，越过界限显示跳变。也可显式开启相邻完整字节重复检查。

用独立对端发送回绕、跳号、重复、错误校验和长度不符的帧，核对每条异常的原字节与事件区间。断开源事件或换时钟再比较，检查证据不足提示。最后一帧以后需有同源原始事件才能确认超时。运行 `pnpm exec vitest run src/features/workbench/framing-anomalies-model.test.ts` 和 `pnpm test:ui e2e/browser/framing-tool.spec.ts --grep "scans only visible"`。真实对端和发行实装按同一候选验证。

### 协议学习模式（PROTO-12、FUT-05）

从工作台「协议分帧」扫描实时 RX 留存选区，再在「协议学习模式」勾选完整帧。工作台优先调用已安装启用的 `swb.market.protocol-learning.infer`。动作目录只有旧首方或参考包时，依次检查 `swb.builtin.protocol-learning.infer` 与 `swb.reference.protocol-learning.infer`。三种来源的 `samples` 都是按原顺序排列的 1–16 帧 canonical Base64，每帧 1–4096 字节。回执保留独立样本及重复计数。独立样本不足三帧时返回 `insufficient`。

封存录制从「回放字段图」选样。可扫描当前来源的固定宽度帧，也可在 HEX 原文选区带入的偏移和长度上逐个添加样本，再勾选送分析的帧。已登记样本按源字节偏移排序。学习动作以当前实时或回放会话为目标，由持有会话的 Host 按当前读取授权接纳。回放结果随原录制的授权收回。SDK 自带样本使用 Host 目标及 Host 内容读取权。操作数据库保留源授权和调用摘要，省略样本正文。

候选给出帧首或帧尾锚点、宽度和各样本的原序号、半开区间与观测值。当前分析在前 32 字节比较固定区、长度、枚举、文本与回绕序号。校验检查帧末以及最多四个公共末尾字节之前的字段，覆盖从帧首或公共帧头之后到校验字段之前。算法沿用字段编解码器的 SUM、XOR、Modbus CRC、CCITT 与 CRC-32。生成的版本 1 草案按实际帧长分组，固定样本支持多个重叠解释时保留原始字节。草案可交由现有字段定义编译器复验。

```sh
pnpm plugin-sdk:fixture
node --test scripts/reference-protocol-learning.test.mjs scripts/crc-recognition.test.mjs scripts/components-build.test.mjs
cargo test --locked -p serial-workbench-host --test client_parity native_node_dynamic_protocol_learning -- --ignored --test-threads=1 --nocapture
pnpm test:ui e2e/browser/protocol-learning.spec.ts e2e/browser/replay-layout.spec.ts --workers=1
```

参考编译入口是 `.cache/plugin-sdk/examples/reference-protocol-learning/main.mjs`。签发器 `sign_reference_protocol_learning` 接受编译入口、32 字节种子文件、新 ZIP、来源 ID 和密钥 ID。运行 Host 用例前准备 `SWB_NODE_RUNTIME_TEST_ROOT`。可将 `SWB_TEST_SIGNED_PROTOCOL_LEARNING` 指向测试来源签发的参考归档。

产品组件清单和全新 profile 均不包含协议学习包。升级旧 profile 时，Host 按[旧首方签名记录](../crates/host/resources/node-packages/previous/protocol-learning-0.1.0.json)复核已安装归档。Windows x64 重启验收覆盖空 profile 不预置、原启用副本重新运行、停用后重启不登记动作、卸载后重启不重装，以及仍有当前权限的客户端读取旧报告。完整签名归档只保留为[迁移测试夹具](../crates/host/tests/node_packages/retired-protocol-learning-0.1.0.zip)。修改该归档的验证被拒绝。

独立市场入口为同目录的 `market.mjs`。签发器 `sign_market_protocol_learning` 复用参考清单的输入、输出、权限及许可，使用独立市场包 ID 与动作 ID。参数与参考签发器相同。可把输出归档交给既有[目录候选整理](./development.md#整理市场发布候选)。本地验收使用独立测试发布者，先核对未认可来源时零下载，再认可来源、按目录与归档摘要安装。首次安装需另行确认执行信任并启用。

```sh
cargo run --locked -p serial-workbench-host --example sign_market_protocol_learning -- <market.mjs> <32-byte-seed> <new-zip> <source-id> <key-id>
cargo test --locked -p serial-workbench-host --features marketplace-e2e --test marketplace_https market_https_installs_signed_protocol_learning_by_catalog_digest -- --ignored --test-threads=1 --nocapture
```

通过 `SWB_TEST_SIGNED_MARKET_PROTOCOL_LEARNING` 将同一测试签名 ZIP 交给 HTTPS、Host 与真实配对回放专项。Windows 本机可通过 `SWB_TEST_OPENSSL` 指定 OpenSSL 3 的绝对路径。市场包的原生保存和其他适用平台由市场里程碑验收。完整四目标 CI 使用 `desktop_e2e=true` 与 `marketplace_e2e=true`。公开目录分发按发行环境另行取证。

隔离桌面从空 profile 查找市场包。认可发布者前安装入口禁用，认可后只下载一次，安装回执和启用运行时核对同一签名归档 SHA-256。Virtual Echo 依次回显 `A5 F1 03 7E`、`A5 F1 05 7E`、`A5 F1 08 7E` 三帧，工作台核对三个候选依据的固定头。草案字段改名后通过系统保存对话框取消，检查草案仍留在编辑器且目标文件未写入。再次保存后，目标文件按 UTF-8 逐字节匹配编辑器内容，三帧分析与保存期间没有新增 TX。原生收据登记候选、签名 ZIP 和草案摘要、系统对话框回焦及截图。四份 Host 收据覆盖空 profile、升级后停用和卸载、HTTPS 安装与签名推断。Windows 配套真实浏览器验证原文回指、草案及授权收回。

候选 `44ae326d9f428825adea7fbe4e569b1670ee3806` 的四平台 Rust、原生桌面及汇总门禁通过。原生收据使用对应目标 Host 收据中的同一测试签名归档，确认首次配置无预置、未认可来源时零下载、认可后一次下载及原生保存。取消零写入，取消与保存后焦点返回同一窗体。四份 363 字节草案逐字节相同，SHA-256 为 `6c30637e601071a844567c507f4c093f9ee881b47aa44703af25121638315f81`。生产浏览器 453 项通过、2 项按条件跳过，零重试。 [四目标门禁](https://github.com/YanChao001/serial-workbench/actions/runs/47573254668) · [Windows x64 原生收据](https://github.com/YanChao001/serial-workbench/actions/runs/47573254668/artifacts/15955886120) · [Linux x64 原生收据](https://github.com/YanChao001/serial-workbench/actions/runs/47573254668/artifacts/15956100154) · [macOS ARM64 原生收据](https://github.com/YanChao001/serial-workbench/actions/runs/47573254668/artifacts/15955711334) · [macOS Intel 原生收据](https://github.com/YanChao001/serial-workbench/actions/runs/47573254668/artifacts/15956231832)

四个平台的签名 Host 复验空配置、旧安装迁移和市场推断。Windows 配套 Chromium 对封存变长样本回指原文，撤权后拒绝再次读取报告与操作回执。 [Windows x64 Host 收据](https://github.com/YanChao001/serial-workbench/actions/runs/47573254668/artifacts/15957315720) · [Linux x64 Host 收据](https://github.com/YanChao001/serial-workbench/actions/runs/47573254668/artifacts/15957240228) · [macOS ARM64 Host 收据](https://github.com/YanChao001/serial-workbench/actions/runs/47573254668/artifacts/15955889618) · [macOS Intel Host 收据](https://github.com/YanChao001/serial-workbench/actions/runs/47573254668/artifacts/15957661776)

同一候选在 Windows CH340 COM5（115200 8N1、无流控）完成短接回环。收发各 12 字节，十六进制均为 `a51001a52002cca53003dd7e`。实机等待每次接收前缀完整再发送下一段，留下四个连续的 RX 事件和 12 条封存记录。真实配对 Chromium 选取 3、4、5 字节三帧，识别帧首偏移 2 的字段，回到第 5 条录制的 `[2, 3)` 区间并选中 `01`。改名后的草案 SHA-256 为 `504bab1c30e7f07df943e3e8a5ed2fbab6489fd5d5b607f649a7778826565363`。撤回录制读取权后，浏览器收回归档和分析入口，Host 拒绝报告及回执查询。测试关闭实际串口会话。封存指纹为 `bc2566233736cc0ca16538863b6713b2e3904af2dd59e4915aafa5e903202d0d`，本机证据清单 SHA-256 为 `df710df834196d2361acb4d1e0c8befbe010ef08c16c31c7bf184c7b927116d6`。 [实机证据摘要](https://github.com/YanChao001/serial-workbench/pull/224)

同一 CH340 在同一候选发送既有 Modbus CRC 金样，一笔 TX 接纳 1,111 字节，按 Raw 游标逐页读取四条 RX 事件，接收字节逐一匹配。六帧宽度为 12、265、522、267、21、24 字节。识别帧首偏移 2 的大端长度、偏移 4 的枚举 `0x10` 和 `0x20`，以及距帧尾 1 字节的小端 Modbus CRC。六份草案均可解码对应实收帧，校验结果正确。两个独立样本加一份重复样本时返回 `insufficient`，无候选和草案。串口会话已关闭，证据清单 SHA-256 为 `b30ba5a6df7ed63736dc0ed415a141472cba53b1c1fa3e40a44222556e9dc8ab`。 [实机签名 Host 收据摘要](https://github.com/YanChao001/serial-workbench/pull/224)

正式分发仍待可公开核对的目录身份、公钥、签发的目录及归档、实际 HTTPS 地址。取得后，使用正式安装候选在适用桌面从空配置核对来源、唯一归档下载、启用、推断和草案保存，并按同一发布者与归档摘要登记。 [市场发布整理](./development.md#整理市场发布候选)

早期 Windows 固定 Node 的 17 项通过，覆盖两字节长度、枚举证据、回绕序号、尾部 CRC、有冲突的校验假设、去重、取消、草案编译、当时的首方入口复建摘要和发行清单。迁移后重新运行 17 项测试，核对退役归档摘要及当前产品组件清单。另用打包入口执行 16 帧、每帧 4096 字节的边界语料。早期两项签名 Host 用例通过。当时的首方包从空配置等待动作目录发布，动作依赖摘要为 `977121871300f76a13ea53afbbaf2d051e18b56bd675158c2eade7ee49de433b`。参考包经来源验证、执行信任和启用，动作依赖摘要为 `6bfbf74da9a6d23eb0ed2bd7b289842b63f2f1538b48f63f1f20523246ea41bf`。两条路径均核对六个独立样本、长度调整量 6、距帧尾 1 字节的 SUM 位置及六份草案。 [签名 Host 用例](../crates/host/tests/client_parity/protocol_learning.rs)

48 项定向 Vitest 和 13 项无头 Chromium 通过。覆盖跨 RX 事件和超过 JavaScript 安全整数的源偏移、回执内容校验、换选区后的晚回执、取消保存后继续编辑、提交前拒权、回执读前权限变化及在途撤权。实时学习的 Chromium 场景覆盖 420 px 中文窄窗中市场动作优先、1240 px 英文宽窗中旧首方优先，以及草案保存和原文回指。参考动作仍由回放场景核对。

回放学习的 420 px 英文 Chromium 场景从 HEX 选区带入 `9007199254740997`，登记 3、4、5 字节的完整帧。核对跨事件样本、缺口拒绝、切换来源后旧样本清除、翻页后新页从空选区开始、宿主回放会话参与授权。在相同三帧上识别帧首偏移 2 的长度字段，三份观测值分别为 `01`、`02`、`03`，值加 2 等于帧长。点击第一份证据回到第二条原始记录并选中 `01`。这组 Chromium 场景使用桌面桥接夹具，保存路径由夹具提供。日志保存在 `.cache/protocol-learning/`。

真实配对回放专项使用 `dist-web/`、固定 Node 和独立 Host profile。按[签名运行时与 SDK](#签名运行时与-sdk)设置 `SWB_NODE_RUNTIME_TEST_ROOT`，并将 `SWB_TEST_PROTOCOL_LEARNING_OUTPUT` 指向新的绝对路径。

```sh
pnpm build:web
cargo test --locked -p serial-workbench-host --test capture_api_host paired_browser_learns_from_a_sealed_replay_with_the_signed_host -- --ignored --test-threads=1 --nocapture
```

Host 装入 `SWB_TEST_SIGNED_MARKET_PROTOCOL_LEARNING` 指定的签名市场包，录制 Virtual Echo 的四条 RX 事件并封存，首帧跨前两条事件。配对 Chromium 从「活动」定位回放，读取归档并分析用户勾选的 3、4、5 字节帧。核对浏览器动作地址与样本、Host 操作所依赖的市场归档、已验证分析文件摘要、回指原文和编辑后的下载字节。撤销录制读取授权后检查归档内容和分析入口收回。用例输出 Host 与浏览器两份收据、字段定义及原文与证据截图。 [配对 Host 用例](../crates/host/tests/support/protocol_learning_browser.rs)

独立市场包首轮在 Windows x64 通过。隔离 HTTPS 目录中，来源未认可时零下载，认可后唯一一次下载对应 ZIP SHA-256 `26c751aa2e92c8422ef430145195780136999e2d52293afa853778186b42f3d9`。同一 ZIP 在固定 Node 的 Host 中核对六个独立样本、长度调整量 6、校验位置及六份草案。在真实配对浏览器选取封存回放时，Host 回执记录市场动作和相同 ZIP 摘要。原文回指选中 `01`。撤销来源权限后，同请求重查、操作回执与文件读取按各自场景拒权，持久输入省略样本正文。Host 和浏览器的市场回放收据位于 `.cache/protocol-learning/market-first/paired-market-authorized/`。报告 SHA-256 为 `94a65d047d942fd71d0cb302cde5f0b32e0469b1729fe1b6a03b7dd43ac3ae07`，编辑后下载的草案 SHA-256 为 `504bab1c30e7f07df943e3e8a5ed2fbab6489fd5d5b607f649a7778826565363`。

Windows 的旧首方真实配对专项通过。封存归档含 12 条记录，浏览器回指并选中第 5 条记录的 RX 区间 `[2,3)`。首方归档摘要与冷启动专项相同，Host 与 Chromium 各自读取的分析结果 SHA-256 为 `94a65d047d942fd71d0cb302cde5f0b32e0469b1729fe1b6a03b7dd43ac3ae07`。显式下载的版本 1 草案保留改名为 `recorded_header` 的字段，两端核对相同下载摘要。撤销录制内容授权后，归档字节收回，分析入口关闭。首次构建在 LLVM 代码生成时耗尽 Windows 提交内存，限制 Rust 后端为单作业后编译及验收通过。候选与证据摘要记录在 `.cache/protocol-learning/paired-replay-candidate-receipt.json`。桌面保存对话框、公开市场分发及其他适用平台待验。

在 `main@906b3e0a` 上重建协议学习签名入口。首方归档 SHA-256 为 `daded5961fff517e09d9e54202f0ac90a917b7ebddcc8e41eb5a0b356a1f9503`。两项签名 Host、32 项固定 Node、28 项定向 Vitest、13 项无头 Chromium 和真实配对专项通过。实时会话核对同键回执及撤权后重查拒绝。回放核对原字段证据与草案下载，单独撤销原录制读取权后，Raw 报告读取和操作查询均得 `PERMISSION_DENIED`。本机隔离库确认持久输入省略样本。可从 `.cache/protocol-learning/main-sync-evidence-path.txt` 定位候选、摘要和浏览器收据。 [交付 PR #124](https://github.com/YanChao001/serial-workbench/pull/124)

### 字段标定（PROTO-16）

字段可用 `calibration: {kind: "linear", revision: "probe-1", scale: "0.25", bias: "-1"}` 标识一组线性系数。原始码值 8 应显示物理值 1，结果保留码值 8、原字节及系数版本。已有 `scale` 和 `bias` 定义继续按原格式读写。

整数与位字段可用 `kind: "table"`、`revision` 和按原始码值递增的 `points`。每点含十进制字符串 `raw` 与 `value`。默认采用精确查表。选择 `interpolation: "linear"` 时，以单调标定点验证升序、降序与分段插值。表外应显示未映射并保留原始证据。构造须能反解至唯一原始码值。运行 `node --test scripts/protocol-fields.test.mjs scripts/protocol-field-actions.test.mjs` 和 `pnpm test:ui e2e/browser/framing-tool.spec.ts --grep "packet editor constructs"`。

整数与位字段也可用 `kind: "polynomial"`、`revision`、`coefficients` 和可选的 `rawRange: {min, max}`。系数为一至六个十进制字符串，按常数项至最高次项排列，每项支持 18 位小数。范围端点为字段位宽内的十进制整数字符串，含两个端点。省略范围时使用完整字段码域。例如 `["1", "0", "0.25"]` 计算 `1 + 0.25 × raw²`。在 `0..5` 中，从物理值 `3.25 V` 构造 `03`，解码保留原值 3、单位和系数版本。在有符号码域中，能同时对应正负码的物理值应拒绝构造。指定负半轴后验证相同物理值的唯一负码、正码未映射、底层位范围和原始字节。

按签名运行时专项准备固定 Node，运行下列入口。字段包与自动化规则的测试覆盖精确解码、全宽阈值和归档摘要。

```sh
node --test scripts/protocol-fields.test.mjs scripts/protocol-field-actions.test.mjs scripts/rule-condition.test.mjs scripts/product-protocol-fields.test.mjs scripts/product-automation.test.mjs
cargo test --locked -p serial-workbench-host --test capture_api_host bundled_polynomial_calibration -- --ignored --test-threads=1 --nocapture
cargo test --locked -p serial-workbench-host --lib known_predecessor_upgrades_and_preserves_the_profile_decision
pnpm test:ui e2e/browser/framing-tool.spec.ts --grep "packet editor constructs"
```

图表按系数版本 `sensor-3` 从 258 得到 `16642 V`，原字节 `01 02` 跨两个 RX 事件，范围外码值 8 留存并形成图表断点。工作台从 `3.25 V` 构造 `03` 并拒绝无法精确构造的 `3.251 V`。再向 64 位无符号五次标定字段粘贴 137 位物理值。输入应完整保留，构造出 `FF FF FF FF FF FF FF FF`，解码仍显示精确值、原始码 `18446744073709551615` 和版本 `wide-sensor`。规则用同一编解码器核对多项式阈值和显式原值比较。

字段包 0.5.0 和首方自动化 0.1.11 由仓库的 Rust 签名器生成，并通过 Host 的 ZIP、清单、摘要及 Ed25519 校验。字段包 SHA-256 为 `21d2f632c4df218a46a7a4032766e1d9d4d154b654cef639338a830e55ce8f2e`，自动化包为 `6aaf151ed89918f307b15d50d7bdeb95c9d87844aa19c46d69c21cee18b5a444`。在 Windows 原生 Host 冷启动装载两份归档，以固定 Node 26.13.0 调用字段动作。从 `2 V` 构造 `E000`，解回码值 `-2`、物理值 `2 V`、位区间 `[4, 8)` 和版本 `probe-3`。`2000` 解回原码 `2` 并标记为未映射。

字段包 0.4.0 和首方自动化 0.1.10 的原归档及清单与前次随包交付逐字节相同。在独立 profile 核对已启用、已停用及已卸载的状态，重复初始化确认快照幂等。归档和日志摘要见 `.cache/polynomial-calibration/candidate-receipt.json`。

专用标定由独立市场包 `swb.market.calibration` 提供。通过公开动作 `swb.market.calibration.interpolate` 提交二至六个测量点、版本 `revision` 及可选单位 `unit`。每点的 `raw` 和 `value` 使用十进制字符串。返回现有字段编辑器可读取的 `calibration`、原始点、预测值及残差。样例点 `(0,0)` 与 `(3,1)` 生成系数 `["0","0.333333333333333333"]`，原始码 3 的残差为 `-0.000000000000000001`。读回核对版本与原码；系数只应用于首末标定点之间。

运行 `node --test scripts/market-calibration.test.mjs` 核对五次标定、精确 64 位码值、取整残差和取消。准备固定 Node 运行时后，设置 `SWB_CALIBRATION_TARGET` 为目标三元组，再运行 `node scripts/ci-calibration.mjs`。该脚本使用 OpenSSL 3 启动隔离 HTTPS 市场，用同一签名 ZIP 核对未认可来源时零下载、认可后仅下载一份、独立执行授权后实际调用，以及随包字段解码回归。四目标在市场里程碑集中运行，验收保留包摘要和日志。独立设备、正式签发、公开市场安装及版本回退按各自范围继续验收。 [市场发布整理](./development.md#整理市场发布候选)

候选 `8896b072` 的四目标 HTTPS 市场安装、独立授权后的 Host 标定和随包多项式回归通过。四个平台的包内文件与 Ed25519 签名逐字节一致。Windows 和 Unix 归档的摘要差异只来自 ZIP 中央目录的创建平台字段。Linux CI 的原始归档在 Windows 重新完成 HTTPS 安装和 Host 标定。Windows 本机的 CLI 和 MCP 还通过公开目录发现动作，核对原始参考点、舍入残差及同一请求重试仍得到原操作和完整结果。 [四目标门禁](https://github.com/YanChao001/serial-workbench/actions/runs/47717336539/attempts/1) · [Windows x64 收据](https://github.com/YanChao001/serial-workbench/actions/runs/47717336539/artifacts/16018188770) · [Linux x64 收据](https://github.com/YanChao001/serial-workbench/actions/runs/47717336539/artifacts/16017879285) · [macOS ARM64 收据](https://github.com/YanChao001/serial-workbench/actions/runs/47717336539/artifacts/16018865122) · [macOS Intel 收据](https://github.com/YanChao001/serial-workbench/actions/runs/47717336539/artifacts/16018607312)

Windows COM5 的原生 Host 以 115200 8N1 单次发送 `03 01`。Raw 第 3 条收到同样的字节，发送终态接纳 `[0, 2)`，未知范围为空。用给定参考点生成版本 `loopback-reference-1` 后，现有字段解码保留原始码 259 和区间 `[0, 2)`，得到 `3.25 V` 并构造回原字节。会话已关闭。收据 SHA-256 为 `7d22b206e0eec3605a116308a9c8be5ddbdd92c12a87adc4760356495be467a0`。独立物理参考量与设备仍待验。 [交付 PR #234](https://github.com/YanChao001/serial-workbench/pull/234)

### 字段图表 CSV（VIZ-13）

在实时分帧或回放字段图表绘制数值字段，点击「导出 CSV」。打开压缩曲线后核对 CSV 行数仍与当前范围的帧数一致。再选择「最近 32 帧」及 XY，核对 CSV 从原图表帧序号开始，包含同一帧的 X 和 Y、原始码值以及各自来源。已确认的采集缺口保留缺失帧数，校验失败和无法确认来源的帧标为无效。对跨收块样本检查事件和字节半开区间、录制序号及原始 HEX。取消系统保存对话框时界面不显示保存成功。

运行 `pnpm exec vitest run src/features/workbench/field-chart-model.test.ts` 和 `pnpm test:ui e2e/browser/replay-layout.spec.ts` 检查精确偏移、压缩及筛选、同帧配对与保存入口。离屏 PNG 的原生检查见上文，MDF4 的专业导出与读回见下文。真实系统保存对话框按对应场景验收。

### MDF4 专业导出（VIZ-13）

专业动作 `swb.pro.mdf4.exportMdf4` 接收 `startTimeNs`（UTC 起点）、1 至 16 个 `channels` 和至多 256 个 `samples`。每个样本含 `elapsedNs` 及与通道顺序对应的 `values`。时间、浮点和整数均以十进制字符串提交，`null` 标记该通道缺值。输出为有序 MDF 4.10，保留秒主通道、精确纳秒列、单位和无效位。帧的事件和字节范围沿用半开区间，首末录制序号均包含对应记录。

文件头链接到文件历史块，保存创建工具及插件版本。历史时间取自快照最后一个样本的 UTC 时间。同一快照在不同机器或导出入口得到相同字节。独立读回同时核对历史块与测量数据。

签名包的原生无窗口用例还会封存虚拟串口录制，打开只读回放，在桌面桥接与实际 stdio MCP 上分别导出同一快照并比较字节。仅有实时会话授权时，MCP 回放导出被拒绝。撤回原录制的读取授权后，MCP 无法读取已生成的文件和操作回执。桌面在保存选择返回前撤回同一授权时不落盘。

运行 `node --test scripts/mdf4-export.test.mjs` 核对格式标识、上下界、倒退时间和取消。可将 `asammdf==8.8.33` 安装到独立目录，将 `SWB_MDF4_READER_ROOT` 设为其绝对路径后复验。读取器检查三个不等间隔样本、UTF-8 单位、缺值过滤、超安全整数的定位及有符号 64 位边界。用 `pnpm plugin-sdk:fixture` 准备专业包入口，再用 `sign_reference_mdf4` 对编译后的 `.cache/plugin-sdk/examples/reference-mdf4/main.js` 签名。工作台在已启用专业包时显示「导出 MDF4」。运行 `pnpm test:ui e2e/browser/replay-layout.spec.ts` 核对最近 32 帧的双轴、原始时间、录制序号、缺口、回放代次与保存取消。四目标 CI 和离线安装场景运行 `native_mdf4_saved_bytes_match_the_signed_mcp_export`。它用独立 profile 安装并启用签名包，拒绝无会话授权的调用，再从桌面和实际 stdio MCP 用同一快照发起两次操作。核对取消保存、已签名归档摘要和文件逐字节相等。运行后保留验收文件及 SHA-256 日志。 [ASAM MDF](https://www.asam.net/standards/detail/mdf/) · [asammdf](https://pypi.org/project/asammdf/8.8.33/)

候选 `de931df5` 在四个隔离桌面完成系统保存和取消，核对焦点回到工作台。SVG、PNG 和 MDF4 各自逐字节一致。CSV 核对样本值、事件半开区间和原始字节位置。两种 macOS 架构的实际选择路径指向已验签的归档和未改动的回放副本。 [Windows x64](https://github.com/YanChao001/serial-workbench/actions/runs/47703241426/artifacts/16010718012) · [Ubuntu x64](https://github.com/YanChao001/serial-workbench/actions/runs/47703241426/artifacts/16009728361) · [macOS ARM64](https://github.com/YanChao001/serial-workbench/actions/runs/47703241426/artifacts/16009908471) · [macOS Intel](https://github.com/YanChao001/serial-workbench/actions/runs/47703241426/artifacts/16010004059)

四个目标均用同一快照核对桌面与实际 stdio MCP 的四种格式输出，并复验撤回读取授权后文件无法读取。四个目标的回放 MDF4 逐字节一致。 [Windows Host/MCP](https://github.com/YanChao001/serial-workbench/actions/runs/47703241426/artifacts/16011544538) · [Ubuntu Host/MCP](https://github.com/YanChao001/serial-workbench/actions/runs/47703241426/artifacts/16014576618) · [macOS ARM64 Host/MCP](https://github.com/YanChao001/serial-workbench/actions/runs/47703241426/artifacts/16012000645) · [macOS Intel Host/MCP](https://github.com/YanChao001/serial-workbench/actions/runs/47703241426/artifacts/16011829411)

MATLAB R2025b Update 7 与 Vehicle Network Toolbox 25.2 读回 Ubuntu 的系统保存文件和桌面与 MCP 使用同一快照导出的文件。收据记录两份原始文件的摘要，验收核对纳秒时间、无效样本、64 位数值和录制来源。 [质量门禁](https://github.com/YanChao001/serial-workbench/actions/runs/47703241426/job/146286350267) · [MATLAB 收据](https://github.com/YanChao001/serial-workbench/actions/runs/47703241426/artifacts/16015050654)

图表导出使用固定的实时样本与封存录制核对精度，采集设备的专用验收归对应的接入与采集需求。正式发行需在发布方签发的公开 HTTPS 目录安装 MDF4，并用正式签名应用复验四格式导出和 MATLAB 读回。

### Modbus 报文模板（PROTO-04、PROTO-20）

工作台「协议分帧」的「Modbus 报文」支持 RTU、ASCII、TCP，方向明确选择请求或响应。以读取 10 个保持寄存器的请求为例，报文 JSON 使用 `{"unitId":1,"pdu":{"functionCode":3,"address":0,"quantity":10}}`。RTU 预览为 `01 03 00 00 00 0A C5 CD`，ASCII 预览为 `:01030000000AF2` 后接 CRLF。添加 `"transactionId":1` 再构造 TCP，预览为 `00 01 00 00 00 06 01 03 00 00 00 0A`。用同一面板回读并核对单元号、零基地址、数量和事务 ID。 [Modbus 应用协议](https://www.modbus.org/file/secure/modbusprotocolspecification.pdf) · [串行规范](https://www.modbus.org/file/secure/modbusoverserial.pdf) · [TCP 实现指南](https://www.modbus.org/file/secure/messagingimplementationguide.pdf)

FC01/02 的独立响应保留装有位值和填充的 `bitBytes`，FC03/04 响应给出 16 位 `values`。FC05 使用布尔值，FC06 使用单个寄存器值，FC15/16 请求使用 `values`，响应回显地址与数量。异常响应保留基础功能码和 `exceptionCode`。串行单元 0 只接受写请求，TCP 单元 0 按普通标识解析。验收逐项核对校验损坏、字节计数、FC15 填充位、范围超限、错误 MBAP 协议号和长度。实时主从、字序映射、迟到响应和重试按事务专项继续核验。

随包动作 `swb.reference.fields.modbus` 接受 `transport` 和 `direction`。用 `mode:"encode"` 送入 `packet`，取回 `bytesBase64`，用 `mode:"decode"` 送入 `bytesBase64`，取回 `packet` 和 `broadcast`。运行 `node --test scripts/modbus-frame.test.mjs scripts/protocol-field-actions.test.mjs` 对照三个封装、八个功能码、异常和错误路径。原生启动用例仍核对具体会话读取授权，浏览器测试核对工作台预览与回读。

工作台选择「比对请求与响应」并载入示例，核对匹配后修改 TCP 单元标识，确认默认网关模式报告单元不符，直连模式仍要求事务 ID 一致。核对非零位填充、读数量、写回显、异常码、串行广播和响应留空的状态。响应损坏时定位到响应输入。随包动作使用 `mode:"compare"`、`transport`、`requestBase64` 和可选 `responseBase64`，TCP 直连传 `unitRouting:"direct"`。固定 Node 的隔离 Host 用例 `native_node_bundled_protocol_registers_on_first_start_and_restart` 核对缺会话读取授权时拒绝，授权后从结果文件读回匹配的设备异常。实际事务仍要在设备场景定时等待。

### Modbus 从站模拟（PROTO-17、PROTO-20）

在工作台「协议分帧」中展开「Modbus 从站模拟」。设备模型 JSON 包含 `unitId` 和 `tables`。可在 `coils`、`discreteInputs`、`holdingRegisters`、`inputRegisters` 中分别配置若干 `{"start":0,"values":[...]}` 块。线圈和离散输入使用布尔值，寄存器使用 0 至 65535 的整数。每表最多 16 块、2000 个地址，`start` 为协议零基地址。相邻块可连读，跨空洞的请求返回异常 2。设备模型可加 `faults`，以 `{"functionCode":6,"behavior":"exception","exceptionCode":6}` 模拟异常，或用 `behavior:"silent"` 模拟静默。

选择 TCP 并载入示例，执行 FC06 后将事务号改为 2 并用 FC03 读回地址 1。预期响应为 `00 02 00 00 00 05 01 03 02 01 02`。用 FC03 读未映射地址核对异常，随后恢复初始模型并再次读回初值。RTU 与 ASCII 的单元 0 只接受写入并保持静默。测试时还应核对目标单元错误、CRC/LRC 损坏以及一次跨空洞写入对模型的影响。

随包动作 `swb.reference.fields.modbusServer` 接收 `transport`、`requestBase64`、`model` 和可选的 TCP `unitRouting`。每次调用返回新模型，需要继续模拟时将其传给后续调用。正常或异常回复的线缆字节位于 `responseBase64`。运行 `node --test scripts/modbus-server.test.mjs scripts/modbus-frame.test.mjs`，并用固定 Node 的隔离 Host 验证授权、回显与返回的寄存器模型。 [应用协议](https://www.modbus.org/file/secure/modbusprotocolspecification.pdf) · [串行规范](https://www.modbus.org/file/secure/modbusoverserial.pdf) · [TCP 实现指南](https://www.modbus.org/file/secure/messagingimplementationguide.pdf)

实时模式沿用当前地址模型。打开并选中可写会话，在同一面板设定 100 至 120000 ms 的接收时限、1 至 64 帧和 0 至 2000 ms 的应答延迟后启动。首方动作 `swb.reference.modbus.slave.serve` 从留存尾部读取 Raw，在 65536 字节预算及同一可续期事务租约内工作。连接建立与关闭由 Host 管理。RTU 现场接线使用无本地回显的链路，真实字符间静默和线路计时仍需独立对端和仪器确认。

先送分块 FC06，再在同一接收块附带 FC03。两次应答应由对端按原序收到，读取返回更新后的值，结果可查请求字节区间与发送确认。RTU 广播更新地址模型并保持静默。点击「请求停止」后核对操作真实取消与租约可重用。任务完成时回填返回的地址模型，取消时保留工作台上一次已收到的模型。运行 `node --test scripts/modbus-live-slave.test.mjs scripts/product-modbus.test.mjs` 校验组帧、广播、断档、发送不确定和签名归档，再用隔离 Host 原生用例与无头工作台验证授权、回执和入口。

### Modbus 主站事务参考动作（PROTO-09、PROTO-17、PROTO-20）

在生产启动配置的首次启动中核对 Host 自动登记首方 `swb.reference.modbus`，并在已打开且授予 `metadata.read`、`content.read` 和 `device.modify` 的会话调用 `swb.reference.modbus.transaction`。独立签名自动化参考包继续通过 `swb.reference.automation.modbus` 复验相同动作逻辑。参数为 `transport`、完整请求 `requestBase64` 和可选的 `startEventSeq`、`responseTimeoutMs`、`lateResponseWaitMs`。前置游标应位于当前留存范围。TCP 可指定 `unitRouting:"direct"`。默认只发一帧，串行广播按 `broadcastTurnaroundMs` 持有租约再完成。

`retryLimit` 可显式开启 1 或 2 次重发，仅用于 FC01—04 单播读取。串行重试要求 `lateResponseWaitMs` 至少 50 ms。所有尝试的发送终态和观察预算须适配 30 秒租约，并预留释放时间。每次只有完整发送且响应与迟到窗口内都未配对时才允许重发。写入、广播或超预算组合在获取租约前拒绝。既有匹配迟到帧、设备异常、来源变化或不完整帧会结束尝试。启用重试时 `attempts` 保留每个操作编号和结算结果，顶层返回最终尝试。TCP 重发递增并回绕事务 ID。串行重发后的帧可能来自之前任何一次尝试，保留 TX 和 RX 源时间并设置 `attemptAttribution: "indeterminate"`，省略 `elapsedNs`。

向受控对端发 FC03，先返回不同事务 ID 的完整帧，再将本次响应拆成两块。报告应跳过第一帧，返回配对的字节区间、同一源时钟的 TX 完成及末段 RX 时间和各自精度。让设备异常超出主超时但仍在迟到窗口内时，结果仍为超时，异常与原始帧保存在 `lateResponse`，随后不再发送。让对端丢弃事务 ID 65535 的首发，并在收到事务 ID 0 的重发后连续返回两条响应。结果包含两个发送操作，跳过首发的迟到帧，并将第二条响应定位到本次精确字节范围。实际用例为 `native_automation_modbus_matches_owned_tx_and_reports_a_late_exception`，使用隔离 Host 和受控虚拟对端。另用 `node --test scripts/modbus-transaction.test.mjs` 验证 RTU、ASCII 的尝试归属、重试上限、半帧与租约预算。RTU 目前按支持的功能长度与 CRC 配帧，线路静默精度、事务时序图和真实设备继续专项验收。 [串行规范](https://www.modbus.org/file/secure/modbusoverserial.pdf) · [TCP 实现指南](https://www.modbus.org/file/secure/messagingimplementationguide.pdf)

从工作台「协议分帧」展开「Modbus 主站时序」。已打开且可写的会话会核对目录中首方主站动作是否支持 `includeTrace`。在插件页停用该包后，工作台隐藏发送表单。选择封装，填入完整请求 HEX，设置超时、迟到窗口和读取重试次数后显式发送。关闭面板停止本地等待，由 Host 继续结算动作。单次操作持有独占事务租约。

本面板使用动作返回的 TX 事件和配对 RX 首尾事件绘制共同时间轴。核对各次发送的起点和应答时限，拆帧应分别显示首末接收偏移、分块跨度、源时钟、精度以及原始字节范围。相同请求与源时钟的首发成功样本至少两次时显示最近八次的耗时极差。该值来自 Host 观测。设备定时、串行线路采样、其他协议时序和正式安装包继续专项验收。

运行 `pnpm test:ui e2e/browser/framing-tool.spec.ts --grep "Modbus master timeline"`，核对实际工作台入口、错误请求不会发送、精确会话调用、超时与重发分行、共用轴和经摘要检查的结果文件。隔离 Host 另核对首发有确证 TX、分块 RX 首尾引用与重发的真实原始范围。`native_node_bundled_protocol_registers_on_first_start_and_restart` 核对随包登记、重启不改 revision、缺少会话写权限时拒绝及授权后 Virtual Echo 会话的实际 TX 终态。组件清单按 Host 记录包 ID、版本与归档摘要。

#### 首方主站与从站的归档升级

Modbus 主站和从站分别从 0.1.0 升到 0.1.1。通过 `pnpm plugin-sdk:fixture` 重建两份入口，用 `sign_reference_modbus` 和 `sign_reference_modbus_slave` 各自签名，并执行 `node --test scripts/product-modbus.test.mjs` 核对编译产物、清单及归档摘要。原签名包作为已知前驱，`node_packages::product::tests::known_predecessor_upgrades_and_preserves_the_profile_decision` 覆盖已启用、已停用与已卸载三种配置及再次启动不重复安装。隔离原生启动用例核对新版归档在两个 Host 实例代次的实际激活，并执行主站 TX 和从站分块请求应答。实体线路和正式安装包仍按各专项验收。

### Modbus 寄存器与监视（PROTO-10、PROTO-20）

在可写会话打开「协议分帧」中的「Modbus 寄存器与监视」。选择 RTU、ASCII 或 TCP，设置单元标识、地址基准、变量数和响应时限。保持寄存器读取使用 FC03，输入寄存器使用 FC04。核对零基地址 100 与一基地址 101 生成相同 PDU 地址。16 位格式每变量使用一字，32 位和浮点格式每变量使用两字。检查 AB、BA 及 ABCD、BADC、CDAB、DCBA 对照样本，核对表中原始寄存器字和变量值。 [Modbus 应用协议](https://www.modbus.org/file/secure/modbusprotocolspecification.pdf)

以 250 至 60000 ms 间隔启动监视，核对每次读取在前次结算之后安排。停止监视后等待在途读取结算，核对调用数停止增长。对保持寄存器选择一个对齐地址，核对 FC06 或 FC16 与预览的线缆字，确认写回执和随后重新读取的表值。输入寄存器只提供读取。返回异常 2 或让响应逾时，核对异常或迟到范围并确认监视停止。运行 `pnpm exec vitest run src/features/workbench/modbus-register-model.test.ts` 和 `pnpm test:ui e2e/browser/framing-tool.spec.ts --grep "Modbus registers"`。实际设备按三种封装分别验证。

### NMEA 0183 报文模板（PROTO-04）

在工作台「协议分帧」中展开「NMEA 0183」，使用示例或粘贴带 XOR 校验的样本，每行一条，最多 32 条。GGA 核对定位质量、经纬度、海拔和大地水准面差。RMC 核对 UTC、日期、数据状态、航速和航向。GSA 核对十二个卫星槽位及 DOP，GSV 核对片号、卫星槽位和可选信号标识，VTG 核对真航向、磁航向和两种速度单位。空字段保持缺失，RMC 日期保留两位年。点击字段原文应选中对应行的字节区间，修改某行 XOR 后应能定位错误并继续查看其余结果。

随包动作 `swb.reference.fields.nmea` 接收 `text`，按原始行号返回字段、`invalid` 或 `unsupported`。运行 `node --test scripts/nmea.test.mjs` 核对五类报文、旧版与新版尾字段、扩展精度、无定位、错误范围和输入上限。隔离 Host 核对随包动作的会话读取权限和实际结果文件。实际接收器、真实串口数据和离线发行实装继续按 T12 验收。 [u-blox M10 接口说明第 2 章](https://content.u-blox.com/sites/default/files/documents/u-blox-M10-SPG-5.30_InterfaceDescription_UBXDOC-304424225-20395.pdf)

### AT 响应与主动上报模板（PROTO-04）

在「协议分帧」展开「AT 响应」，载入示例并核对 `AT+CREG?` 回显、`+CREG: 5` 主动上报、`+CREG: 2,5` 查询响应和 `OK` 结果。可留空命令独立浏览接收记录。在 ATV0 下用数字 `2` 与 `0` 核对来电和结束结果。另核对输入提示、`+CME ERROR`、`+CMS ERROR`、`CONNECT` 后数据和原始行号。只分析一条在途命令，使用 CR、LF 或 CRLF 分行，留空不将结果归给特定命令。

收到 SMS PDU 头时按声明长度验证后续十六进制行。文本短信或损坏 PDU 的正文边界无法确定时保留后续原文，并避免把其中的 `OK` 当成终态。粘贴的发送短信样本若混有输入提示之后的正文回显，先按采集边界选取设备响应。随包动作 `swb.reference.fields.at` 接收 `text` 及可选 `command`、`format`，`format` 缺省为 `verbose`。运行 `node --test scripts/at-response.test.mjs` 验证交错结果、PDU 边界和输入上限。实际调制解调器、不同厂商的专有上报与离线发行实装继续按设备及包件验收。 [ITU-T V.250](https://www.itu.int/rec/T-REC-V.250-200307-I) · [3GPP TS 27.007](https://www.etsi.org/deliver/etsi_ts/127000_127099/127007/18.07.00_60/ts_127007v180700p.pdf) · [3GPP TS 27.005](https://www.etsi.org/deliver/etsi_ts/127000_127099/127005/18.00.00_60/ts_127005v180000p.pdf)

### 接收区右键操作（UX-08）

在接收记录或准确的 HEX 字节选区打开上下文菜单。右键从指针打开，键盘从当前选区或聚焦的记录打开。菜单依次提供复制格式、发送选区预览、时间书签、在此分屏。失去选区或写入权限时，就近显示可用条件。

```text
宽窗                             窄窗
接收记录 [文本  |  HEX]          接收记录
右键 [复制为 ▸]                  [复制为 ▸]
     [预览发送选区]               [预览发送选区]
     [添加时间书签]              [添加时间书签]
     [在此分屏]                  [在此分屏]
预览：端口 / 原始字节 / 确认       预览：端口
                                  最终字节
                                  [确认发送]
```

复用共享菜单和对话框。确认前显示目标端口、会话原始事件及实际发送的十六进制字节。交互发送不替换现有草稿。换会话、换代、失去写权限或选区失效时重新选择。只读回放保留复制、书签和分屏。书签记录源事件引用和原时间，定位入口按实际留存数据跳转，不按会变化的显示行号跳转。分屏展开同一条记录的文本和 HEX。对跨事件合并显示的 RX 行，从选区首字节对应的源事件取得时间和引用。核对预览、书签和分屏使用同一引用，并在确认发送时再次校验留存字节和引用。复验未确认无 TX、全量字节相符、焦点返回、清屏后书签不可用及回放写入拒绝。

运行 `pnpm test:ui e2e/browser/receive-context.spec.ts e2e/browser/command-sequence.spec.ts --workers=1` 核对合并行内的精确事件、预览、书签和分屏。真实配对沿用 `e2e/paired-browser.mjs` 和带固定 Node 的隔离产品布局，核对跨事件选区的剪贴板、预览事件号、未确认零 TX 和确认后独立 Raw 字节读回。 [配对验收入口](#真实配对工作台专项) · [运行时布局](./contracts/runtime-distribution.md#安装布局与启动)

### 大缓冲渲染与百万行基准（DISP-15、PERF-06）

先用 `pnpm test:ui e2e/browser/receive-history.spec.ts e2e/browser/receive-follow-geometry.spec.ts --workers=1` 验证已有留存缓冲。分批追加 600 条互相分开的 12 字节 RX，核对尾部在视口内并记录已挂载行数。上滚后追加第 601 条，核对继续接收和待看数。按事件 14 跳转到偏移 36，关闭定位后检查焦点，恢复后核对尾部偏移 7200。搜索屏外的 `packet-0011`，确认偏移 120 的匹配在 1240 × 760 与 420 × 530 的窗口可见。中英留存测试用键盘滚动检查 1500 条的两端，接着检查暂停、缩容与恢复。短报文历史视口反复切换宽窄窗口，检查同一记录的位置差在 1 像素以内。用 420 条 640 字节折行记录测量多段历史，再从窄窗拉宽，核对仍留存的中段原始偏移保持可见。第 193 条到达并滚动后，检查键盘焦点和 HEX 选区起止偏移。展开长记录到第 2 页，滚离并重新挂载后核对页码。

录制容器的规模检查运行 `cargo test --locked -p serial-workbench-host --test capture_integrity native_indexed_recording_replays_the_millionth_record -- --ignored --nocapture`。用例写入 1,000,000 条连续合成 RX，经 Host 回放服务登记、打开并直接读尾页及反向页。核对尾条原始序号、字节范围与内容，以及浏览后序号仍为 1 的播放游标。记录卷数、位置索引字节数和各阶段耗时。日常定向测试覆盖检查点原地追加、断写前缀恢复、孤立新卷、旧格式和新卷未创建时的容量拒绝。 [0.4 格式](./contracts/capture-container-v0.md#原始卷和分卷索引-04)

运行 `pnpm test:ui e2e/browser/replay-layout.spec.ts --grep "indexed replay" --workers=1`，在英文宽窗与中文窄窗用可控的已附着回放。选择「浏览归档」，按序号跳到最后 100 条，检查首条位置、滚动到尾条、禁用下一页、返回上一页、重叠页复位、翻页键焦点及撤权收回。页面仅保留当前归档页。用 raw Host 录制搜索用例核对命中序号、原字节范围、分页读回与源授权。用组件用例核对搜索命中大记录的引用读回、脱敏页复位、读取发现源已变化时的清理，以及退出浏览后继续从原播放位置操作。

百万行基准由两个需求共享。隔离 profile 使用实际 Host RPC、设备读取线程和录制服务。确定性输入以 `SWB0000001\n` 开始，每条含 11 字节，收到当前批次的已写水位后放行下一批。配对 Chromium 经工作台活动定位到实时会话，抽样核对尾条已出现在视口中。

```powershell
pnpm exec playwright install --only-shell chromium
pnpm build:web
$env:SWB_MILLION_ROWS_OUTPUT = Join-Path (Get-Location).Path ('artifacts/million-row-' + (Get-Date -Format 'yyyyMMdd-HHmmss'))
cargo test --locked -p serial-workbench-host --test capture_api_host paired_browser_million_rows_search_scroll_and_record_together -- --ignored --nocapture --test-threads=1
```

在已核验的百万条录制上打开回放，并在同一设备会话上录制序列后续数据。浏览器逐次验证首段、中段、末页、反向翻页和原始字节搜索。滚动从首个可见位置开始连续操作。独立 Raw 连接在这段窗口中持续执行字节搜索，记录同步水位的实际增长，之后再滚动一次并确认目标可见。浏览器深处搜索另保留同时录制的水位。独立 Node 读者逐卷核对两个录制的分卷索引、序号、原字节范围、连续性及 SHA-256。配置 `SWB_MILLION_ROWS_PILOT` 可以先试跑指定行数。

配对 Chromium 使用默认完整动效。`browser-receipt.json` 记录约 600 ms 空闲及独立搜索与持久化并行期间的动画回调间隔和长帧。按键到目标可见的延迟另行计时。`SWB_MILLION_ROWS_SCROLL_THROTTLE=1` 可在滚动阶段启用 Chromium 的 4 倍 CPU 降速诊断，搜索前恢复正常。桌面窗口的实际呈现需另行验收。

排查授权续检长尾时设置 `SWB_MILLION_ROWS_TRACE_REPLAY=1`。测试日志以请求 ID 关联 `Replay Host` 的查询处理耗时与 `Replay wire` 的浏览器往返耗时、授权结果和连接关闭。耗时使用各自的单调时钟。同机诊断还可用系统时间区分浏览器发送观测到 Host 处理器开始，以及处理器完成到浏览器接收观测。两段包含处理器之外的排队、传输和调度。对齐前核对系统时间差与各自单调耗时是否一致，保留观测顺序偏差。以相同档案分别运行常速和降速。成功时在滚动阶段结束时输出最近的浏览器记录，滚动失败时在关闭页面时输出。诊断只记录计时和协议状态，产品授权流程沿用原实现。

设置 `SWB_MILLION_ROWS_RENDER_TRACE=1` 在滚动阶段保存 `replay-render-trace.json.gz`，包含 Chromium 的布局调用栈和主线程 CPU 采样。以 `swb-replay-scroll-start` 和 `swb-replay-scroll-end` 对齐同一渲染线程。断言失败时仍尝试保存追踪。正式帧时对照关闭此项。

设置 `SWB_MILLION_ROWS_TRACE_REPLAY_TRAFFIC=1` 时，测试日志额外按通道、帧类型与活动动作汇总滚动期间的帧数和 UTF-8 字节数。`Replay traffic` 仅保留汇总，不记录帧正文。

视口断言首次失败时，`Replay scroll position` 尝试读取接收区的滚动偏移、挂载行数、首尾行位置与键盘焦点。成功路径保持原有采样。设置 `SWB_MILLION_ROWS_TRACE_SCROLL_POSITION=1` 可在按键前后同时采样。采样失败仅写日志，视口断言仍使用原失败结果。

Windows x64 在同一份 4,096 条封存归档上验证取证流程。临时把翻页后的预期目标设为视口外的第 4,032 条，首次失败记录 `scrollTop=0`、100 行已挂载和首行位置，保留原视口断言失败，独立读回原归档 4,096 条。恢复原断言后，同档案的滚动、搜索与并行录制全部通过，独立读回 448 条新增记录。正常轮未额外输出位置采样。日志在 `.cache/replay-failure-probe-20261209-123151/`，故意失败和正常对照的 `run.log` SHA-256 分别为 `25e0c430193a6d36c9dbb39f292f4786b8d25a42c9e565e2a4a487c33944f087`、`0115502382cda51518a844f5ddfd8ff7b9e574e916546fad02c6e1d6d5ee5309`。

比较 Host 候选时，在预生成模式下为各轮指定相同的 `SWB_MILLION_ROWS_ARCHIVE_DIR` 和不同的收据目录。首次运行在该目录创建录制及生成摘要，之后用同一份录制注册只读回放。每轮重新打开核验归档、运行浏览器和 Raw 搜索、封存并行录制及独立读回。改变记录数时另选测试归档目录。

设置 `SWB_MILLION_ROWS_PREPARE_ARCHIVE=1` 可单独复验百万条归档回放、搜索、滚动与并行实录。先用原生写入器封存 0.5 归档，再经实际 Host 登记并配对 Chromium。并行录制从独立的实时设备会话接收后续编号，字节偏移从零开始。两份录制都执行独立读回。收据用 `archiveMode` 标记数据来源，预生成耗时记入 `archivePreparationMs`。实时采集、留存和连续建档用默认流程验证。`SWB_MILLION_ROWS_ASSETS` 可指向同一候选已构建的界面资源目录。

`host-receipt.json` 保留输入尾条至可见、已写和已同步水位的观测样本，以及承载隔离 Host 的 Rust 集成进程 RSS、源流、读者和录制队列峰值。`browser-receipt.json` 保留滚动至目标可见及搜索至命中的耗时、采样的挂载行数和 Chromium 进程 RSS。两个 `*-readback.json` 保留独立读回的字节范围和摘要。回放或浏览器后续步骤失败时，清理前仍尝试读回已封存录制，整轮保留原失败结果。实录批次超时在运行日志保留请求行号、已产生行号、最后水位、已完成回执数及当前请求的等待时长。实录阶段失败后，Host 若在退出时封存了连续的非空前缀，删除隔离目录前将其独立读回到 `aborted-live-archive-readback.json`。观测延迟包含采样轮询和测试进程间转发。登记运行候选、平台、浏览器版本、样本数量和分位数。留存从 Host 的 Raw 历史游标和浏览器 Home／End 实际可见的记录核对。

Windows 候选 `ad768963` 已通过完整百万条联合验收，历史整轮耗时约 5 小时 18 分钟。`22902d63` 的定向复验保留同一负载，运行目录 `.cache/receive-wrap-million-20261208-044850/` 缺终态收据。 [历史联合验收](https://github.com/YanChao001/serial-workbench/pull/113)

Windows x64 候选 `a3dd1bb2` 的录制预算与信用额度复用已计量的 RawBatch JSON 字节数，避免再次序列化和分配。30 项 Raw 读者预算用例和 23 项录制集成用例通过，包括实际 JSON 长度核对、慢读者缺口及录制撤权。无头配对的 1,024 条试跑在滚动及搜索期间另录制 448 条，均完整封存。独立读回核对原始区间 `[0,11264)` 和 `[11264,16192)`。该次短规模取证目录为 `.cache/capture-raw-byte-length-paired-20261208-051036/`，Host 和 Chromium 收据 SHA-256 分别为 `543ee9d6bb60cc4fd21e0e9567629b161beec77c34c8708c3cba6188a95c9ede` 和 `a65f4e8f818e481c5cdc9a58b75affc5013f2f806e079dbe371648607329136d`。 [PR #274](https://github.com/YanChao001/serial-workbench/pull/274)

#### 百万条归档与并行录制复验

跨平台定向 CI 使用 `runtime_preflight=true`、`runtime_preflight_target=all` 和 `runtime_preflight_suite=replay-million`。每个目标先生成一份百万条封存归档，串行执行常速及四倍降速的滚动阶段，后续搜索恢复常速。两轮共用归档并分别对并行录制执行独立读回。`runtime-preflight-<target>` 保留候选提交、两套 Host 与浏览器收据、读回报告及运行日志。实录建档与正式发行按各自范围另行取证。

2026-12-09，Windows x64 `a4262229` 用实际 Host 与无头 Chromium 复用已封存归档。三轮 4,096 条预跑均完成，独立读回并行新增的 704、768 和 704 条。随后在同一百万条归档执行两轮四倍降速，均通过并行滚动和后续深处搜索。两轮分别读回 1,000,000 条原归档及 2,496、2,560 条新增录制，按键至目标可见的 P95 为 288.6、289.1 ms，动画回调间隔 P95 为 66.6、50.0 ms。搜索分别耗时 28.389、23.445 秒，独立 Raw 读取均为 245 页。此轮在同一机器上串行执行。

收据位于 `.cache/replay-main-content-trace-20261209-113231/`。两轮完整测试的 `run.log` SHA-256 分别为 `40de0239786046d6b1c4dec6d749556a731eb59ec8799e1b544fd56eb3879162` 和 `7f4a5a0d2887cefe6f1348911f40a0d86791ff60345963c8de2b4aaf42f02ea9`。两轮的 `archive-readback.json` 均为 `536ab378dadad2233f8938b51f772391a6aff3354b29d7e4715fa5383ecc5d20`。

候选 `a0bd8948` 的首次四目标运行中，Windows、Linux、Apple Silicon 的常速和四倍降速均通过，Intel macOS 的常速通过。各目标的两轮共用一份封存归档。七份通过回执分别核对了主归档的 1,000,000 条、并行录制的写盘水位及滚动、搜索各自的水位增长。Intel 的四倍降速在回退归档页后未能在视口找到目标行。归档读页成功，最后三次续检返回允许并分别耗时 2,060、1,970、1,400 ms，均超过本地观察的 1 秒有效期。失败后独立读回主归档 1,000,000 条及 11,000,000 字节。 [四目标原始运行](https://github.com/YanChao001/serial-workbench/actions/runs/48222798028) · [Intel 失败日志](https://github.com/YanChao001/serial-workbench/actions/runs/48222798028/job/148027098860)

| 目标                | CPU 降速 | 并行新增条数 | 按键 P95（ms） | 帧间隔 P95（ms） | 深处搜索（s） | Host RSS 峰值（MiB） | 浏览器树 RSS 采样峰值（MiB） | 录制队列峰值（MiB） |
| ------------------- | -------- | -----------: | -------------: | ---------------: | ------------: | -------------------: | ---------------------------: | ------------------: |
| Windows x64         | 1 倍     |        6,208 |           97.1 |             16.7 |        38.332 |                145.4 |                        493.2 |                 4.3 |
| Windows x64         | 4 倍     |        6,592 |          248.3 |             33.3 |        38.242 |                124.1 |                        442.6 |                 4.2 |
| Linux x64           | 1 倍     |        7,168 |           77.9 |             16.7 |        32.588 |                196.5 |                        643.7 |                 4.2 |
| Linux x64           | 4 倍     |        8,512 |          602.5 |            100.0 |        33.160 |                188.5 |                        599.1 |                 4.2 |
| macOS Apple Silicon | 1 倍     |        7,680 |          202.1 |            100.1 |        25.220 |                160.7 |                        590.7 |                 4.3 |
| macOS Apple Silicon | 4 倍     |        7,872 |         1238.3 |            133.3 |        24.863 |                168.3 |                        619.0 |                 4.3 |
| macOS Intel         | 1 倍     |        7,616 |          196.8 |            100.0 |        40.307 |                160.0 |                        594.5 |                 4.2 |

按键延迟止于目标行进入视口。Host RSS 包含同进程的 Rust 集成夹具，浏览器树 RSS 为独立采样，所有完成的深处搜索均读取 245 页。四倍降速失败时另存 `cpu-4-diagnostic` 的授权、布局、滚动和流量证据，作业结论沿用原验收轮。

Intel 的定向诊断复现了同页定位失败。按 Home 前滚动区只有 479 px 高，正文没有挂载。按键后的采样已挂载 100 行，但 `scrollTop` 为 4,137 px，首行位于视口上方。最终仍以视口断言失败结束。托管作业的两个收据上传步骤均报 `ENOTFOUND`，该轮诊断以作业日志为证。 [Intel 定向诊断](https://github.com/YanChao001/serial-workbench/actions/runs/48225223223/job/148035256182)

续检候选 `d515bf95` 保持 1 秒观察有效期。回放来源的旧授权和在途续检都过期时，可使用空余名额发起下一轮，旧请求继续占用并发名额。测试覆盖保留原隐藏期限、两次在途上限和忽略被替换的迟到允许。123 项 Host、授权和回放单测及英文宽窗、中文窄窗的归档浏览通过。

Windows 用相同 Host 和百万条归档，按基线、候选、候选、基线的顺序串行完成四倍降速、搜索及并行录制。四轮各独立读回 1,000,000 条主归档和 2,304、2,432、2,304、2,368 条新增。按键至目标可见 P95 为 328.3、325.6、340.0、392.9 ms，动画帧间隔 P95 为 66.8、66.7、66.7、66.7 ms。交叉结果用于核对本机回归，Intel 降速继续在托管环境复验。 [续检候选四目标](https://github.com/YanChao001/serial-workbench/actions/runs/48226173255)收据位于 `.cache/replay-renewal-cross-over-20261209-120832/`，两轮候选 `run.log` SHA-256 分别为 `03251018ceae7a0a168b81111bc7f38666e616724ac3e36481bc5a386a1e63ff`、`e7bf5ab559ac2e8e053e9581a54f1729d3c690101c9e3ff3b99b93a9d67665d2`。

续检候选在 Windows 和 Linux 上的常速与四倍降速均通过。Apple Silicon 的常速通过，四倍降速回退归档页后目标 `SWB0999837` 已挂载但视口交集为零。该次读页用时 14 ms，失败前最近的续检在 1–558 ms 内返回允许。附加诊断轮通过，原轮仍记为失败。单测单独复现了同页隐藏时按 Home 或 End 的位置恢复，旧实现会把两次操作都覆盖成旧像素位置 400。 [Apple Silicon 作业与收据](https://github.com/YanChao001/serial-workbench/actions/runs/48226173255/job/148038431464) · [页内定位单测](../src/features/workbench/stream-view.test.tsx)

同一续检候选的 Intel 常速通过，独立读回原归档 1,000,000 条及并行新增 10,688 条。按键 P95 为 286.3 ms，动画间隔 P95 为 100.0 ms，深处搜索用时 82.116 秒、共 245 页。该平台原四倍降速在跳到第 500,000 条后未挂载目标行。Raw 归档页在 934 ms 内回到浏览器，随后多次授权往返超过 1 秒，最长为 2,405 ms。附加诊断轮越过中段，末页的 Raw 请求在 461 ms 内返回，但范围栏在断言期限内为空，最后几次授权往返为 2,388、1,640、1,875 ms。两次失败均独立读回原归档的全部 1,000,000 条和 11,000,000 字节。 [Intel 作业与收据](https://github.com/YanChao001/serial-workbench/actions/runs/48226173255/job/148038431418)

位置恢复候选的中文窄窗及英文宽窗都验证了两次续检。未按键时恢复原位置，正文隐藏时按 Home 则恢复到页首。两次恢复均沿用当前已读页。 [宽窄窗浏览器用例](../e2e/browser/replay-layout.spec.ts)

位置修复 `372330b8` 在本机 Windows x64 用实际 Host、无头 Chromium 和同一封存归档串行复验。四倍降速滚动及后续搜索期间独立录制继续推进。独立读回原归档 1,000,000 条和并行新增 2,368 条，测试历时 76.99 秒。收据在 `.cache/replay-position-final-20261209-122451/`，`run.log` 的 SHA-256 为 `53ed9d582e8e29a89ed3a7d503501dd5031389db387b11f5d55c21f933e4e111`。 [同一候选四目标运行](https://github.com/YanChao001/serial-workbench/actions/runs/48228425917)

同一位置修复的接收历史、滚动几何和回放三组无头 Chromium 用例共 34 项通过。覆盖四种缩放和动效配置、宽窄窗归档续检、回放对比、撤权及已录制对端的发送边界。日志 `browser-receive-and-replay.log` 的 SHA-256 为 `b708c836cdb6f82da8f53189e165ed0d70e1e6014e36a0114b74e6806af326d3`，与上述读回收据同目录。

位置候选 `372330b8` 的 Windows、Linux 和 Apple Silicon 常速及四倍降速均通过，Intel 常速独立读回原归档 1,000,000 条及并行新增 9,216 条。Intel 常速按键 P95 为 253.5 ms，深处搜索用时 54.731 秒。Intel 降速常规轮在中段等待第 500,099 条进视口时失败。此前 Raw 页在 781 ms 内返回，最近的多次续检超过 1 秒。附加诊断轮在首段按 Home 后仍没有挂载正文，两轮均独立读回原归档的全部 1,000,000 条和 11,000,000 字节。 [位置候选四目标运行](https://github.com/YanChao001/serial-workbench/actions/runs/48228425917) · [Intel 原始作业](https://github.com/YanChao001/serial-workbench/actions/runs/48228425917/job/148049152730)

Intel 附加诊断的 45.50 秒滚动追踪收到 3,868 个 Raw 批次。`sourceItems` 与 `items` 的 CPU 采样分别为 15,500.8 和 3,471.3 ms。同轮最近 12 次有对应请求 ID 的续检在 Host 内部耗时 2.9–12.6 ms，处理完成至浏览器消息观测耗时 1,278–5,479 ms。该段包括传输和调度，主线程追踪另记录其间的工作。`replay-render-trace.json.gz` 的 SHA-256 为 `22e1d095f182ab3bd2377153135af9c9e67ac5cb9ad3b0dbbee1280b0a8478b5`。 [Intel 诊断收据](https://github.com/YanChao001/serial-workbench/actions/runs/48228425917/job/148049152730)

Windows x64 同档案追踪显示，位置修复原版滚动标记间隔 23.78 秒，浏览器收到 1,456 个 Raw 批次，`sourceItems` 与 `items` 的 CPU 采样合计 1,543.9 ms。按读取时构造快照的初版候选对应为 15.20 秒、1,024 个批次和 25.4 ms。两轮实际 Host 均完成四倍降速滚动、搜索及独立读回。滚动时长和批次数有差异，另用无追踪交叉对照核对按键、帧间隔和内存。两份 `replay-render-trace.json.gz` 的 SHA-256 为 `ab3ba38ce1e6b39c63cbca568a8db0fbf26484c65008bac01f18eb2190292ad4`、`5e6174b8f6a2ffddc01be3b24dea5a1860692c04ff4e54594172a86ab89efa1`。

同一 Host 和已封存百万条归档按基线、初版候选、初版候选、基线串行复验。四轮各独立读回全部 1,000,000 条原记录，新增分别为 2,304、2,368、2,368、2,368 条。按键至目标可见 P95 分别为 346.0、321.9、306.0、337.8 ms，动画间隔 P95 分别为 83.3、66.6、66.6、66.7 ms，Chromium 树 RSS 的采样峰值分别为 611.8、613.1、583.9、609.7 MiB。原始收据及汇总位于 `.cache/replay-stream-snapshots-20261209-123911/`。这组数据衡量快照策略，通道建连时早到批次的恢复另由回归用例验证。

包含早到批次恢复的快照候选通过 176 项 Host、观察器和历史单测及 34 项无头 Chromium 用例。同一构建在 Windows x64 用实际 Host 完成四倍降速和独立读回，读回原归档 1,000,000 条及并行新增 2,432 条。按键 P95 为 287.8 ms，动画间隔 P95 为 66.6 ms。收据在 `.cache/replay-stream-snapshots-final-20261209-124723/`，其中 `source.txt` 固定源码，`acceptance-summary.json` 的 SHA-256 为 `0d12f8ad12854fea9d757694d4a10a329e02b2344ed5e2b72c9d1e394965ac8e`。

同一快照实现 `ab213df3` 通过 TypeScript 检查、204 个文件的 3,083 项单测和 801 项脚本测试，另有 9 项脚本用例按各自条件跳过。本机日志位于 `.cache/replay-snapshot-full-regression-20261209/`，单测和脚本日志 SHA-256 分别为 `eef7f3b67a415a86fe707e3abe022faf32a260305764e27ee1ac49ef7054a0d3`、`87cfaa363589663badc19d65fc30d61c46dc2474cc868a36a5f34aebcb2c475c`。 [Windows 专项](https://github.com/YanChao001/serial-workbench/actions/runs/48231849822) · [Linux 专项](https://github.com/YanChao001/serial-workbench/actions/runs/48231844424) · [Apple Silicon 专项](https://github.com/YanChao001/serial-workbench/actions/runs/48231854515) · [Intel 专项](https://github.com/YanChao001/serial-workbench/actions/runs/48231714507)

Windows x64 使用 `ab213df3` 在实际 Host 和模拟串口上实时接收 16,640 条，随后在同一会话回放并另录 576 条。常速无头 Chromium 留存第 15,617–16,640 条。两个封存终态的四项水位分别为 16,640 和 576，独立读回核对连续字节区间 `[0,183040)` 及 `[183040,189376)`。滚动和搜索阶段写入水位分别从 99 增至 256、从 256 增至 562，原实录和并行封存均完整。整轮 217.22 秒，日志在 `.cache/replay-snapshot-live-20261209-125649/`，`run.log` SHA-256 为 `48410be5aa7ff4abe315e0db2fdec123886e10a7b5f01d0c0426ffefd26e1f20`。

本机同树 lint 通过。`capture_api_host` 的 28 项常规用例及 `stream_budget` 的 30 项用例通过，另有 16 项专项用例按默认配置忽略。`host-tests.log` 和脚本回归日志同目录，SHA-256 为 `f3b2089f8ee484dfcad91363c587c99096be28ed76d2c9686453cd885c45605f`。

快照候选 `ab213df3` 的四平台常速与四倍降速共八轮通过，同一平台的两轮复用同一封存归档。每轮独立读回全部 1,000,000 条原归档及列出的并行新增记录，滚动与搜索各自的录制水位均推进。各轮深处搜索均为 245 页。`DISP-15` 和 `PERF-06` 的软件验收通过，实机及正式发行按各自适用范围继续验收。 [Windows](https://github.com/YanChao001/serial-workbench/actions/runs/48231849822) · [Linux](https://github.com/YanChao001/serial-workbench/actions/runs/48231844424) · [Apple Silicon](https://github.com/YanChao001/serial-workbench/actions/runs/48231854515) · [Intel](https://github.com/YanChao001/serial-workbench/actions/runs/48231714507)

| 目标                | CPU 降速 | 并行新增条数 | 按键 P95（ms） | 帧间隔 P95（ms） | 深处搜索（s） | Host RSS 峰值（MiB） | 浏览器树 RSS 采样峰值（MiB） | 录制队列峰值（MiB） |
| ------------------- | -------: | -----------: | -------------: | ---------------: | ------------: | -------------------: | ---------------------------: | ------------------: |
| Windows x64         |     1 倍 |        4,864 |           60.0 |             16.7 |        24.809 |                145.1 |                        463.4 |                 4.8 |
| Windows x64         |     4 倍 |        5,504 |          187.6 |             16.8 |        24.252 |                122.5 |                        449.9 |                 4.9 |
| Linux x64           |     1 倍 |        5,696 |           50.4 |             16.7 |        22.346 |                200.2 |                        658.6 |                 4.9 |
| Linux x64           |     4 倍 |        6,464 |          224.5 |             49.9 |        21.278 |                193.0 |                        632.1 |                 4.4 |
| macOS Apple Silicon |     1 倍 |        6,272 |          121.7 |            100.0 |        22.643 |                208.2 |                        652.6 |                 4.2 |
| macOS Apple Silicon |     4 倍 |        6,656 |          249.6 |            100.0 |        23.630 |                164.6 |                        589.0 |                 4.2 |
| macOS Intel         |     1 倍 |        8,512 |          144.7 |            100.0 |        50.512 |                159.9 |                        636.6 |                 4.2 |
| macOS Intel         |     4 倍 |        8,064 |          708.7 |            116.7 |        35.138 |                159.9 |                        580.5 |                 4.2 |

同一软件实现的 Windows 本机原生索引用例另外写入 1,000,000 条合成记录，封存 8 卷、位置索引共 12,000,056 字节。用例核对第 1,000,000 条的载荷和原字节区间、反向页范围，以及浏览归档后的播放游标。读取末条与反向页分别耗时 2.647 和 74.733 ms。日志在 `.cache/replay-native-index-final-20261209-130634/`，`run.log` SHA-256 为 `8a284251052cdbc769e31c740da3560efaa2b06bdc3f0de25cd8f9575421549c`。

Windows x64 候选 `111e987d` 的界面资源在 Chromium 156.0.8078.4 配对实际 Host。按上述预生成流程构造 8 卷共 1,000,000 条 0.5 记录，耗时 330.8 秒，整轮 543.8 秒。独立 Node 读者核对归档的 11,000,000 个 RX 字节及并行封存的 6,592 条、72,512 个 RX 字节。持续滚动期间，独立 Raw 找到第 250,000 条及原始区间 `[2749989,2749999)`，同步水位由 71 进到 138。浏览器搜索阶段录制已写水位从 1,113 增至 6,539，最终已写、落盘及验证水位均为 6,592。

第 500,000 条和末页定位分别耗时 197.9 和 164.2 ms。618 次滚动操作到目标可见的中位数、P95 和最大值为 39.7、66.1 和 119.4 ms。前四次浅层搜索为 240.5–298.6 ms，搜索第 999,991 条原始字节 `[10999890,10999900)` 耗时 146.1 秒。Host 进程峰值 RSS 为 202.6 MiB，无头 Chromium 进程组观测峰值为 684.5 MiB。源流、读者与录制队列峰值分别为 13.38、8.00 和 4.16 MiB。逐次收据与独立读回摘要在 `.cache/million-replay-full-prepared-20261208-153330/acceptance-summary.json`，SHA-256 为 `75e08591b1bacd92841d808ecd1e344a3bb98582e1cefb54c6f11a562024ca4e`。

Windows x64 候选 `03698d69` 首次完整复测验证同样的 1,000,000 条归档记录、11,000,000 个原始字节和并行封存的 6,400 条记录。独立 Raw 以相同的 245 页找到第 250,000 条，耗时从 24.7 秒降到 19.1 秒。浏览器第 999,991 条的原字节区间保持一致，耗时从 146.1 秒增至 151.7 秒。两轮各自生成归档，准备耗时分别为 330.8 和 454.3 秒。这轮结果无法确认浏览器端的提速。复测收据摘要在 `.cache/replay-search-candidate-full-20261208-161140/acceptance-summary.json`，SHA-256 为 `257423f208496d9f88a24720ec52ab784df60b753a402d8324d213a126b56cae`。

在同一份固定归档上按主线 `8dc95173`、解码候选 `03698d69`、主线顺序复测。独立读回逐卷核验八个卷的摘要，三轮分别完整验证新录制的 6,592、4,992、5,248 条。浏览器尾部搜索依次为 131.1、147.4、158.0 秒。独立 Raw 到第 250,000 条均用 245 页，依次为 18.8、24.7、23.5 秒。尾部和四分之一处的命中字节区间一致。解码候选在主线波动范围内，独立 Raw 也未见改善，已撤回。对照摘要见 `.cache/replay-search-fixed-full-20261208-162917/comparison.json`，SHA-256 为 `8b2fbe82b104123ac2d876790f353a55b7ea7cf01e0c65a76e4fa7ceeb0cae6d`。

继续使用同一份固定归档，在 Windows x64 调试构建和 Chromium 156.0.8078.4 下按分页候选 `662a89d7`、主线 `8dc95173`、分页候选顺序复测。浏览器搜索第 999,991 条的 `[10999890,10999900)` 依次耗时 51.0、135.4、48.1 秒。独立 Raw 搜索第 250,000 条的 `[2749989,2749999)` 依次耗时 11.7、22.5、9.0 秒，分别请求 62、245、62 页。独立读回核对同样的八卷摘要，并完整验证新录制的 3,200、6,592、3,200 条。三轮的滚动 P95 分别为 144.1、63.7、46.8 ms。首轮候选的慢样本集中在滚动末段，第二轮未复现。对照摘要见 `.cache/replay-search-batch-full-20261208-164741/comparison.json`，SHA-256 为 `3b70db01c4106c22a885d25d2af989b4958f82bb3d8affca5cf97cd9f665f5ba`。

分页回归覆盖首批 1,024 条、后续最多 4,096 条、续页中断后从提交前的位置重试、跨页定位及改写帧的摘要拒绝。真实 Raw 集成核对连接、源授权、停止和页重试。大缓冲及百万行的软件验收继续跟踪尾部搜索响应和滚动长尾，适用平台与发行验收另行登记。 [PR #303](https://github.com/YanChao001/serial-workbench/pull/303)

#### 回放搜索逐页取证

配对收据记录每页 Raw 请求发出、响应到达和已扫描条数，以及按键派发、目标可见、内存采样的时间。只保存时间和定位数据。Host 收据另计打开完整录制的耗时。按键和内存采样共用浏览器测试进程的时间基准，可在滚动长尾出现时对照。

Windows x64 主线 `7cb51e56` 使用同一固定归档打开回放耗时 23.0 秒，浏览器深处搜索耗时 49.0 秒。245 页的 WebSocket 往返合计 48.6 秒，相邻响应与下一页发出之间合计 6.4 ms。Host 搜索处理函数约用 30.7 秒，余下约 18.0 秒包含传输及 Host 其他层的等待。243 个满续页中，读取校验帧及解码用 20.8 秒，重复摘要用 2.2 秒。336 次滚动的 P95 为 46.5 ms，独立读回验证并行封存的 3,328 条。收据摘要见 `.cache/replay-page-trace-full-20261208-171239/phase-summary.json`，SHA-256 为 `14a2cd9c463052abbd86357896bbdc56a69c1cd5fe930e07fab57a51564dc652`。

同档案复测本机回环小包立即发送，深处搜索为 49.7 秒，Host 搜索处理函数以外的用时为 18.2 秒。338 次滚动的 P95 为 45.0 ms，独立读回验证并行封存的 3,264 条。该次改动未见提速，已撤回。对照摘要见 `.cache/replay-page-nodelay-full-20261208-171850/comparison.json`，SHA-256 为 `4f6d9dd86b08ca20861ab654abd5b5deaeadbdede169dd94d43ec0c710798d8e`。

继续使用同一份固定归档，按单次解码候选 `7574ee1d`、主线 `7cb51e56`、单次解码候选顺序复测，关闭 Host 临时分段探针。打开回放分别耗时 21.4、23.9、22.2 秒。浏览器深处搜索均请求 245 页，分别耗时 35.97、47.60、35.98 秒，命中第 999,991 条的 `[10999890,10999900)`。独立 Raw 四分之一处搜索均请求 62 页，分别耗时 6.90、9.39、6.95 秒。并行滚动到目标可见的 P95 分别为 44.9、45.3、47.0 ms。独立读回逐卷核对相同的八卷摘要，并完整验证新录制的 2,624、3,328、2,496 条。对照摘要见 `.cache/replay-typed-decode-full-20261208-172620/comparison.json`，SHA-256 为 `cc583a9443e278600602916bafc3db8667af6776afcba0900dad25b6b77e8d95`。 [PR #304](https://github.com/YanChao001/serial-workbench/pull/304)

Windows x64 主线 `28e4011a` 在固定归档上临时测量 Raw 查询链路。浏览器尾部搜索耗时 41.0 秒，245 页往返合计 40.4 秒。搜索扫描及校验占 20.6 秒，capture API 的两次授权、捕获授权版本及复核合计 6.1 秒，dispatcher 在 capture API 之外用时 9.5 秒，输出队列的授权检查和发送合计 0.32 秒。独立读回验证并行封存的 2,432 条。摘要见 `.cache/replay-pipeline-profile-20261208-174303/pipeline-summary.json`，SHA-256 为 `dc7a446d670f7174eced117d1ad07c70ac89c51e3db3aa448d22f6635a38a358`。

关闭临时探针后，以活动记录候选 `808bc7e7`、主线 `28e4011a`、候选的顺序复测同一份归档。浏览器尾部搜索分别为 25.65、38.75、26.74 秒，均用 245 页命中第 999,991 条的 `[10999890,10999900)`。最后 60 个满续页的往返中位数分别为 101.6、174.4、105.7 ms。独立 Raw 到第 250,000 条均用 62 页，耗时分别为 6.87、7.42、6.78 秒。滚动到目标可见的 P95 为 52.2、52.8、49.6 ms。独立读回逐卷核验相同的八卷摘要，并验证并行封存的 1,920、2,368、1,984 条。真实 Raw 回归同时核对开始搜索后能在活动列表找到原请求，以及续页、重试和停止前后同一列表保持一致。对照摘要见 `.cache/replay-activity-fixed-full-20261208-175020/comparison.json`，SHA-256 为 `6f973cf2f8e6f0c75bc6704806b42fe350c1b65b27b691a62c8316c24d039f29`。 [PR #305](https://github.com/YanChao001/serial-workbench/pull/305)

#### 授权快照存储排队对照

授权单元测试开启存储请求计数，核对普通客户端创建授权快照只使用一次存储任务。同一快照内可检查权限与授权版本。由独立 `AuthService` 写入撤权后，新快照拒绝先前的授权版本，重新授权后仍拒绝该旧版本。真实 Raw 回归同时核对连接隔离、源引用、续页重试和停止。

Windows x64 第一组固定归档按授权快照候选 `e5bef9fb`、主线 `7c345eae`、候选运行。打开回放分别耗时 43.3、28.8、20.7 秒，浏览器尾部搜索分别耗时 46.2、24.0、22.3 秒。三轮命中相同的原始字节区间，独立验证并行封存的 2,240、2,048、2,112 条。该组的运行耗时波动较大。对照摘要见 `.cache/replay-auth-queue-fixed-full-20261208-180741/comparison.json`，SHA-256 为 `f36e772c36184e23b1ae409032aacd5773385f8afd69cb432dd8c573480d4c35`。

第二组用同一归档按主线、候选、主线反序复测。打开回放分别耗时 21.4、20.7、24.0 秒。浏览器尾部搜索均请求 245 页，分别耗时 22.84、23.39、27.16 秒。独立 Raw 到第 250,000 条均请求 62 页，分别耗时 6.12、5.83、7.29 秒。滚动到目标可见的 P95 分别为 47.4、46.2、50.9 ms，独立读回验证并行录制的 2,112、2,048、1,920 条。候选的浏览器耗时在两次主线之间，交付依据为单阶段授权快照的存储任务从两次减少到一次及授权回归。对照摘要见 `.cache/replay-auth-queue-repeat-20261208-181303/comparison.json`，SHA-256 为 `daa91de739d268d82983e10b49f47f4062ecd93996ea518749b3e68a4ac416f8`。 [PR #306](https://github.com/YanChao001/serial-workbench/pull/306)

预生成和默认实时模式各复验 512 条，独立读回分别核对并行 384 条从字节 0 开始，以及并行 448 条从字节 5,632 接续。共用的 Raw 搜索授权与分页回归通过。全量实时建档、深处搜索耗时、四目标平台和发行继续验收。 [交付 PR #302](https://github.com/YanChao001/serial-workbench/pull/302)

#### 完整动效下的并发滚动

Windows x64 在同一份 8 卷预生成归档上，以实际 Host 和 Chromium 156.0.8078.4 验证百万条回放。持续滚动约 6.32 秒期间，独立 Raw 搜索通过 62 页命中第 250,000 条，并行录制同步水位从 187 增至 228。共采集 378 个回调间隔，中位数为 16.7 ms，P95 和最大值均为 16.8 ms，超过 25 ms 的间隔为 0。全轮 206 次按键到目标可见的延迟中位数为 31.8 ms，P95 为 49.2 ms，最大值为 72.1 ms。独立读回校验归档 1,000,000 条和并行封存的 1,984 条。

证据目录为 `.cache/million-scroll-frame-full-20261208-183142/native-rate/`。`acceptance-summary.json` 的 SHA-256 为 `fa232070a5fb2a42c59deee567c1bad124aa983d6143445524fa08986b85ccfd`，帧采样原始收据 `browser-receipt.json` 的 SHA-256 为 `00d852ff5667e568bb8dad26f68f447b36944197e256eca89b102f07de5b5d84`。

4,096 条归档在 4 倍 CPU 降速下复现中段定位后回放内容清空。一次同轮记录到 Host 控制输出因 `EPOCH_MISMATCH` 关闭，另一次有相同的界面症状和浏览器失败，但没有出现该日志。保留断连和回放权限状态的诊断，降速结果暂未验收。复测日志见 `.cache/million-scroll-frame-diagnostic-20261208-183343/run.log`，SHA-256 为 `f8b9ea9c58e2d13c456c381204be3b42ae58aaf70f2998434cd6de0c98bc1eb0`。 [PR #307](https://github.com/YanChao001/serial-workbench/pull/307)

在此前 4,096 条降速预跑中，中段归档页已返回。两次 `replay.read` 授权检查相隔 1,016 ms，超出 1 秒观察期限。续检随后返回允许，回放区仍为空。这次控制连接持续有效，早期偶发断连仍单独核对。时序记录位于 `.cache/replay-scope-trace-20261208-184159/run.log`。SHA-256 为 `b4d9145777c78c27048adedb6ea5c1449da86537a6db04b81731984b1f382ca6`。

同档案真实常速预跑通过。独立读回确认归档 4,096 条与并行录制 448 条。早期两版降速候选均在中段定位失败，日志显示成功读页与超过 1 秒的授权续检交错，第二轮也记录到控制输出的 `EPOCH_MISMATCH`。常速及第二轮降速日志分别位于 `.cache/replay-resume-20261209-003800/normal/run.log` 和 `.cache/replay-resume-20261209-003800/slow/run.log`。

授权续检候选在 Windows x64 复用同一份百万条预制归档。实际 Host 与默认动效 Chromium 完成滚动、深处搜索和并行录制，独立读回确认归档 1,000,000 条、新增录制 1,984 条。并发滚动窗口的 417 个动画回调间隔 P95 为 16.8 ms。全轮 208 次按键到目标可见 P95 为 54.0 ms。搜索第 999,991 条耗时 26.78 秒，共读取 245 页。浏览器运行进程树 RSS 抽样峰值为 664.9 MiB。本轮验证状态恢复与数据连续性。浏览器收据位于 `.cache/replay-resume-full-20261209-004155/browser-receipt.json`，SHA-256 为 `d48a1ab5c426ca25a48ef2f470c821b5fada98e1aa84ed757e5c267ed133444e`。 [交付 PR #311](https://github.com/YanChao001/serial-workbench/pull/311)

4,096 条同档案的常速预跑再次通过。四倍 CPU 降速下，在首次页内滚动时连续三次续检耗时 1,882、1,323 和 1,059 毫秒，均返回允许。窗口在等待续检时隐藏了归档正文。诊断只记录到一次初始归档读取，控制通道仍能返回续检结果。保留这次诊断，继续定位续检长尾。日志位于 `.cache/replay-resume-20261209-004054/slow/run.log`，SHA-256 为 `3f576bb03ea3b4e5844fe46e58571662fa9bbe290cb6708ae26408a7434748f9`。

Windows x64 候选 `ceb9fa04` 用同一份 4,096 条固定归档复验失败后读回。常速滚动和搜索完成后，预留的 `host-receipt.json` 触发 `AlreadyExists`。原文件保留，测试按预期失败，独立读回仍核对 4,096 条原归档及 384 条并行录制。结果在 `.cache/replay-readback-runtime-20261209-010316/blocked-receipt-20261209-010858/verification.json`，SHA-256 为 `9a7a69d41c9a048a605a8eaeae592167eb04c3e2b8be10ae1ea49ea91c84e949`。

同候选的四倍降速诊断在另一进程进行百万条实录时执行。它在首次页内滚动时无法找到预期条目，仍独立读回 4,096 条已封存归档。14 次浏览器续检回复均关联了 Host 处理记录。三次超期续检的浏览器往返为 1,508、1,406 和 1,524 ms，Host 处理分别为 3.5、15.5 和 16.9 ms，均返回允许。该段未观察到控制连接关闭。差值把定位重点缩小至 Host 处理器以外，包含排队、发送和浏览器收包调度。这轮用于故障定位，性能对照另行串行取证。配对摘要在 `.cache/replay-readback-runtime-20261209-010316/throttled-probe-20261209-010925/replay-trace-summary.json`，SHA-256 为 `5fc2f20a17ab887bb9260d7726b88f541619f499ad62eee1043095a4415ade8a`。

候选 `7823886f` 用同一归档依次执行常速与四倍降速，另一进程仍在实录。常速通过联合验证，独立读回 4,096 条原归档及 448 条新增录制。四倍降速再次在页内滚动时未找到预期条目，独立读回了封存的 4,096 条。常速 9 次、降速 12 次续检回复均完成配对，单调耗时与系统时间差的最大偏差 1 ms。降速时五次超期且允许的检查，发送观测到 Host 处理开始为 0–3 ms，Host 处理为 4.0–13.6 ms，处理完成到浏览器接收观测为 1,358–1,751 ms。常速与降速此次后半段样本中位数分别为 7 和 517 ms。下一步在 WebSocket 实际发送处分段。降速摘要位于 `.cache/replay-direction-trace-20261209-011145/cpu-4/replay-direction-summary.json`，SHA-256 为 `5090100ff3bdff6f905a7e29f7ae81341e5460b6350ac4fefd0fb507de3dbe6c`。

临时 WebSocket 探针在 `c1a090e9` 的隔离构建上复验同一场景，构建后还原发送代码。常速通过，四倍降速在页内滚动时复现失败，15 次续检均完成浏览器、处理器和发送三段配对。三次超期且允许的检查，从处理器完成到进入 WebSocket 写入分别等待 367、196 和 127 ms，写入在毫秒精度内完成。写入返回至 Playwright 观测到响应分别经过 1,004、1,476 和 1,344 ms。该段仍包含底层传输和浏览器观测调度，后续核对应用消息回调与滚动帧。另一进程的百万条实录在两轮期间持续运行。探针补丁和收据位于 `.cache/replay-websocket-trace-20261209-011425/`，降速 `replay-websocket-summary.json` 的 SHA-256 为 `6b42b64d78b8e6c09fb271ac22375552c11533906b3541923186aed9b27e8156`。

浏览器探针 `8126cf90` 在应用消息派发前记录同一 WebSocket 事件与同期长帧。常速通过。四倍降速的两次超期匹配中，Host 写入到应用消息监听器耗时 1,550 和 1,245 ms，监听器到 Playwright 观测各为 7 ms。记录期捕获 80 个动画回调，最大间隔 749.9 ms。`1f726743` 增加脚本位置后再次发现超期续检。最慢 `MessagePort.onmessage` 映射到工作台打包的 React 调度器，用时 637.3 ms，其中强制样式或布局 340.6 ms。以上两轮均与另一进程的百万条实录重叠，用于定位浏览器主线程负载。来源摘要位于 `.cache/replay-renderer-source-20261209-012046/cpu-4/replay-renderer-summary.json`，SHA-256 为 `cbefa858bc865af229d8b53b60196849109e7eb66db99301914ac357458ee4db`。

固定页候选 `1f87d99f` 跳过未启用虚拟窗口时的重复位置更新，并减少 Home／End 后的实时跟随处理。65 项视图与回放测试、独立 Web 构建及同档案常速预跑通过。四倍降速仍在滚动时丢失可见条目，两次 Host 写入至应用监听器耗时 1,637 和 1,584 ms，最大动画回调间隔 883.3 ms，与上一轮基线相同。已在 `31a6f2d7` 撤回候选并保留证据。候选降速摘要在 `.cache/replay-fixed-scroll-candidate-20261209-012224/cpu-4/replay-renderer-summary.json`，SHA-256 为 `80e4ea91f1d41668369edf3d80c236c5c92a5331130a4862f173b09aa17c7a46`。

布局追踪在 `bed73f07` 的四倍降速基线上把 26.1 ms 样式更新与 55.6 ms 布局指向 `StreamView` 实时跟随的同一次 `clientHeight` 读取。修复 `66472f59` 在授权续检隐藏正文时保留原固定页模式，回归用例确认隐藏期间没有任何挂载记录行、未切换跟随，续检成功后复用原页。65 项定向测试、独立构建和常速联合预跑通过。降速候选未再出现该调用栈，仍未通过可见性断言。基线与候选的调用栈摘要分别位于 `.cache/replay-layout-stack-20261209-012728/cpu-4/layout-call-summary.json` 和 `.cache/replay-fixed-scope-20261209-012848/cpu-4/layout-call-summary.json`，SHA-256 分别为 `ca8f8980ecc8c428311fc4bc2c11d743b78b903f5d9e83be24a9d686cb7101e6` 和 `1100704ce8db8df4cf34d466b86604adfe1cab4f55591ae6516ed086a26d4aeb`。

同一基线追踪中，Host WebSocket 帧内递归 JSON 校验占约 529 ms 叶节点采样。用 64 条合成记录的约 19 KB 对象做隔离校验对照，27 项输入保持相同接受结果。每轮 600 次，首轮原 schema 为 237–367 ms，按类型分派原型为 149–157 ms。再次交叉对照中，原 schema 为 203–209 ms，按类型分派为 92–103 ms，只停止收集后续错误为 183–189 ms。该样本反映递归校验自身开销，端到端继续用生成产物和真实回放核对。收据在 `.cache/replay-layout-stack-20261209-012728/json-validation-prototype.json`。

共用的 Chromium 追踪读取入口也通过实时图表预跑，四通道从各 32,768 点追加至 65,536 点，验证了同一批真实 Host 字节与封存录制。浏览器收据包含 14 个布局样本和 128 个字形整形样本，位于 `.cache/shared-chart-trace-20261209-013219/browser-receipt.json`，SHA-256 为 `4b05907ca6ab3b257538b7c5c90fb1622e4cfe726ef3777191fa1313ec65ce1b`。

`4b58eaf9` 仅在完整校验器中按类型合并可识别的递归 JSON 分支，继续使用 Rust 安全整数范围并校验每一层数组和对象。Rust schema、契约向量及独立签名视图验证器字节一致。1,089 项 Rust 向量、245 个递归输入与相应的 245 个状态增量帧均与基线等价。1,224 项契约与 Host 读取回归通过。约 19 KB 的完整状态帧每轮校验 1,000 次，基线 330.1–356.6 ms，候选 157.9–163.3 ms。等价收据位于 `.cache/replay-compact-validator-20261209-013508/validator-equivalence.json`，SHA-256 为 `2483048207f69fceccc65ce1ecd9087f2d64f669a3391baad8f46f3d2dfa46e5`。

Windows 用同一 Host、4,096 条固定档案和两份 Web 包复验。候选常速通过，滚动 P95 为 68.2 ms，独立读回 4,096 条原归档和 384 条并行录制。四倍降速按基线、候选、候选、基线顺序执行，四轮均未通过滚动可见性断言，均独立验证了 4,096 条已封存归档。最大动画回调间隔依次为 800.0、816.7、849.9、833.2 ms。单独同类 Chromium 剖面中，完整帧校验累计采样由 774.5 ms 降至 483.5 ms，对应窗口分别观测到 448 和 510 次 WebSocket 消息处理。两组诊断均与另一进程的百万条实录重叠。交叉收据与剖面分别保存为上述目录的 `browser-cross-over.json` 与 `profile-wire-validation-comparison.json`，SHA-256 为 `bcae1b6b663a676a54ba0e5124a8b3a06d6bf47a47cbf11d37aa71a2aec8d9c8` 和 `9b3c3acfb90478823ba5810f2acf8ee027858d3893e1dc028b0d73ddf365bb9e`。

用同一 Web 包统计失败前的滚动流量。四倍降速的一轮收到 570 帧、5,450,022 字节，其中 118 份 `activity.changed` 占 4,975,935 字节。按最新活动归类的另一轮收到 182 份 `capture.status` 活动快照，占全窗口 10,871,728 字节中的 10,083,978 字节。Host 活动按全量投影发布，录制状态进度查询放大了更新。来源收据位于 `.cache/replay-activity-origin-20261209-014542/candidate-4x/frame-traffic.json`，SHA-256 为 `d5f7c3e26ea7a4a49bc6647c59990dffb0b56d5827059b8bd52c10950db2c22e`。

`bddc0a6f` 将录制状态轮询纳入现有的后台观察排除列表。实际 Host 回归核对了实时水位、活动快照及游标、显式目录查询的活动更新和录制封存。回归收据位于 `.cache/replay-capture-status-quiet-20261209-014655/capture-status-regression.log`，SHA-256 为 `bf89601196319237d92137d85f3c26eca08e0a40c710c7cef7ea276ed4e493b5`。

同一 Host 二进制的常规录制集成测试通过 25 项。另有 16 个需独立环境或输入的用例按默认配置忽略，其中固定归档复验另行运行。集成日志位于 `.cache/replay-capture-status-quiet-20261209-014655/capture-api-regression.log`，SHA-256 为 `9e20690e849902591ef723dd42626306a5723e9a8493cbd6c522850d2ad06bbb`。

同一 Web 包和 4,096 条固定归档交叉复测。旧 Host 带 WebSocket 写入计时探针，四倍降速两轮失败，分别收到 176 份和 127 份录制轮询活动，约 9.60 MB 和 5.60 MB。新 Host 的常速及两轮降速均收到零份轮询活动，其他活动和实时 Raw 批次继续送达。常速完成全部流程并独立读回 4,096 条归档与 384 条新增记录。四倍降速一轮完成，独立读回 4,096 条归档与 896 条新增记录，按键至目标可见的 P95 为 1,264.1 ms。另一轮第 4,032 行一度进入 DOM，随后未在视口内完成断言，最后几次允许响应仍有 1,087 ms 和 1,439 ms 的尾部耗时。四倍降速仍待通过。交叉收据位于 `.cache/replay-capture-status-quiet-20261209-014655/browser-cross-over.json`，SHA-256 为 `d0cfe9587595d3c117c7c59274a76bc0cd13436b1e821228a57e2a4e197aec5f`。

同一候选复用八卷、1,000,000 条封存归档。Windows 无头 Chromium 常速完成并行滚动、录制和深处搜索，按键至目标可见的 P95 为 57.8 ms，独立读回 1,000,000 条原始记录与 2,112 条新增记录。四倍降速在并行滚动时未能使第 500,099 行进入视口，失败后独立读回全部 1,000,000 条封存记录。两轮均收到零份录制轮询活动。独立实时建档与这两轮同时运行。汇总位于 `.cache/replay-capture-status-million-20261209-015217/browser-cross-over.json`，SHA-256 为 `4ccce05873b6795b1ce516e2f6c327297e218f789780bd242c0d98936c11ae93`。

合入提交 `d7b7e751` 用同一 4,096 条固定归档启动四倍降速的 Chromium 主线程采样。第 2,147 行的视口断言失败，独立归档读回通过。16.504 秒的记录窗口内有 16 次主线程布局，共 3,103.3 ms。七次布局各为 349.1–427.3 ms，涉及 386–391 个布局对象。失败诊断的无障碍树快照也出现在采样中。常规归档页含 100 条记录，低于共享行窗口化的 192 行门槛，下一轮验证只挂载邻近视口的行能否减少布局耗时。轨迹摘要位于 `.cache/replay-main-render-profile-20261209-015959/main-4x/trace-summary.json`，SHA-256 为 `7fc4d5610085f4f1acd056efa78e3de642e9542a7bdb2f99929c9a197ffe11e0`。 [并行录制优化 PR #312](https://github.com/YanChao001/serial-workbench/pull/312)

固定页窗口化实验复用原有行组，试用 48 行门槛和一组预渲染。独立构建、65 项定向测试、类型和限定 lint 通过。相同 Host 的一轮常速、两轮四倍降速均在首次 End 时复现第 100 行已挂载但未进入视口。已撤回实验。基线四倍降速两轮也失败，保持待验。五轮均独立读回 4,096 条归档。后续先核对端点操作和估算行高更新前后的实际位置。交叉摘要位于 `.cache/replay-archive-window-20261209-020242/browser-cross-over.json`，SHA-256 为 `edddf9b0a7bb112e6490e4af5f4da30be1d95e9b6e1110cca8b51eb0e9cace57`。

设置 `SWB_MILLION_ROWS_TRACE_SCROLL_POSITION=1` 可在 Home／End 按键前、按键后和视口断言结束时记录滚动位置、布局尺寸及挂载范围。常速主线首个 End 从 0 到达页底 4,137 px，第 100 行底边距视口底边 8 px。缩窗实验首屏只挂载 48 行，估算滚动总高 4,304 px。按 End 后挂载末段 52 行，实测总高变为 4,616 px，滚动位置仍为按键时计算出的 3,825 px。第 100 行底边在视口下方 304 px。主线通过，实验再次失败。位置对照位于 `.cache/replay-page-edge-geometry-20261209-020641/edge-position-comparison.json`，SHA-256 为 `d7d27ce67f002405145d0ed86b8496727da4b1b4a0dfb672b81ac9b4f3cfa31b`。

补偿候选在末段测量后回到 4,137 px，常速通过并独立读回 4,096 条归档和 448 条新增记录。65 项定向测试及英文 1,240 px、中文 420 px 两项浏览器端点和定位测试通过。四倍降速一轮完成全部流程，另一轮仍在第 2,147 行失败。关闭诊断探针再做四轮交叉，全部通过流程，主线按键至目标可见的 P95 为 51.6–66.9 ms，候选为 120.9–131.8 ms。候选在常速下延迟增加，已一并撤回缩窗和端点补偿。常速对照位于 `.cache/replay-archive-normal-cross-over-20261209-021311/normal-scroll-comparison.json`，SHA-256 为 `563e65deda0c8c8407eec4102875b8cac6b369de680a83ee01dd4f1862fecbac`。

主线 `f12c8d60` 的固定归档诊断复用 `SWB_MILLION_ROWS_TRACE_REPLAY=1` 收集正文实际挂载行数，并与 Chromium 布局事件对齐。常速无正文卸载，通过全部流程。两轮四倍降速分别观察到 8 次和 6 次完整的隐藏与恢复，隐藏约 388–1,288 ms。两轮日志各有 2 次归档读页回复，反复恢复来自已读页面。共有 12 次布局在正文重挂载后约 14–27 ms 启动，各为 335–465 ms。两轮均失败，4,096 条原归档的独立读回通过。摘要位于 `.cache/replay-renewal-visibility-20261209-021804/archive-visibility-summary.json`，SHA-256 为 `e62b29ea99f43f5fb535031ab22fedff49fb781f83544936b4afa97f67d9b2ac`。 [滚动诊断 PR #313](https://github.com/YanChao001/serial-workbench/pull/313)

固定归档改用普通文本渲染的候选通过常速预跑、159 项定向测试和类型检查。相同 Host 和归档的四次降速交叉仍失败。在每组各七次邻近正文恢复的长布局中，主线中位数为 373.8 ms，候选为 385.3 ms，单次涉及 385 个布局对象。已撤回候选。交叉摘要位于 `.cache/replay-fixed-text-restoration-20261209-022043/archive-visibility-summary.json`，SHA-256 为 `912a74bc7bbb39690373485367462576991d9f80f04340e2b935381d61c1201a`。

用 Windows 无头 Chromium 的工作台夹具延迟一次回放权限检查 2 秒。在 1,240 px 英文及 420 px 中文的末页场景中，两轮基线在等待期收回 100 行，重新允许后恢复 100 行，读页次数相同。原本可见的第 1,000,000 条恢复后停在视口外。宽窗的接收区域保持同一元素，滚动位置从 4,137 px 归零。首版补偿在尺寸观察回调移回 4,137 px，约 13 ms 后原滚动锚点再次归零。最终候选在写回位置时同步共享滚动窗口，两种语言和窗口均恢复原像素位置及末行可见性，后续 Home、定位和撤权断言通过。159 项定向测试、类型及限定 lint 通过。基线和修复日志分别位于 `.cache/replay-fixed-text-restoration-20261209-022043/layout-baseline-final-assertions.log` 和 `.cache/replay-scroll-anchor-sync-20261209-023216/layout-candidate-renewal.log`，SHA-256 分别为 `831c61ccf6a505ee2f3269b1621bf524203b6755965f73553a685f79facc5cb5` 和 `c33e588a8ac76964d745d1a632d3c1422db6e657d4f6e8bebe4841b8a42947f9`。

位置恢复候选在实际 Host 上通过 4,096 条固定归档的常速流程。四倍降速的主线和候选各两轮均未通过滚动或定位的视口断言，四轮独立读回 4,096 条归档。随后关闭附加诊断，在同一候选的常速百万条归档中独立验证 1,000,000 条存档和 2,112 条并行新增记录。274 次按键至目标可见的 P95 为 56.5 ms，并行滚动窗口的 640 个帧间隔 P95 为 16.7 ms。尾部第 999,991 条的匹配耗时 37.0 秒，245 页回报字节区间 `[10999890,10999900)`。摘要位于 `.cache/replay-scroll-anchor-sync-20261209-023216/candidate-million-1x/acceptance-summary.json`，SHA-256 为 `a52aa5ba82829a00e79405a48bf3eadd39c06660fa99afc5653e746c1e2dc1b9`。

同一 Web 产物通过 `replay-layout.spec.ts` 的 10 项 Chromium 回归，覆盖固定页、色彩、大记录、字段图、回放比较、搜索、只读控制与撤权。日志位于 `.cache/replay-scroll-anchor-sync-20261209-023216/layout-suite.log`，SHA-256 为 `034284e32d43a480fd977e87936b7c69d98d9eba642ed7038e4425f4b03d45f4`。 [页内位置恢复 PR #314](https://github.com/YanChao001/serial-workbench/pull/314)

从 `57d0cf90` 的生产界面复制同一百行固定页，以四倍降速在 1,240 px 和 420 px 两种窗口交叉测量首次插入至完成布局。独立改变基线对齐、换行贡献或每行布局约束，均未在两种窗口同时改善中位数和 P95。隐藏方向栏使宽窗中位数从 545.1 ms 降至 418.7 ms，窄窗由 451.8 ms 降至 378.3 ms，正文位置与总滚动高度一致。开启原生离屏跳过后总滚动高度多出 100 px。隔离摘要位于 `.cache/replay-style-layout-20261209-0242/style-summary.json`，SHA-256 为 `671c9441dca323aa3f46fad170139168d0e9fc7f22e69f37570c1753a7eb2cdb`。

保留方向栏的第二组隔离对照分别尝试块布局、局部布局约束、停用 SVG、等尺寸字符与掩膜。等尺寸向下箭头的两种窗口中位数由 563.7、496.4 ms 降到 406.3、436.2 ms，P95 由 636.5、561.0 ms 降到 531.5、522.0 ms。首行尺寸、正文坐标与总滚动高度一致。字符复用现有的接收方向提示。隔离摘要位于 `.cache/replay-direction-layout-20261209-0245/style-summary.json`，SHA-256 为 `4ad4643a31a08ed344c7695a5a523ba8ff814687f2cef1b94bc632914a1d1fd6`。

按主线、字符候选、字符候选、主线的顺序，在同一实际 Host 和固定归档上用四倍 CPU 降速复测。将每次正文恢复与其后 100 ms 内的布局对应。两对的布局中位数分别由 382.7 ms 降至 317.0 ms、由 386.8 ms 降至 306.5 ms。四轮仍在视口断言处失败，独立读回核对原有 4,096 条记录。比较描述的是一次恢复的布局成本，实际窗口内的恢复次数随负载变化。布局摘要位于 `.cache/replay-receive-glyph-20261209-024745/restore-layout-comparison.json`，SHA-256 为 `d2d06d201949fe924782da9a82bb45d316e356e5b5c07904678c13c6d57611e6`。

关闭附加诊断后，字符候选常速完成实际 Host 的百万条归档滚动、搜索和并行录制，独立读回 1,000,000 条归档与 2,048 条新增记录。298 次按键至目标可见的 P95 为 50.2 ms，并发窗口的 582 个帧间隔 P95 为 16.8 ms。第 999,991 条用 245 页命中原字节区间 `[10999890,10999900)`。159 项定向单测和类型检查通过。收据位于 `.cache/replay-receive-glyph-20261209-024745/candidate-million-1x/acceptance-summary.json`，SHA-256 为 `200682076585d601f0dbe0eeec21ffa03133f7b33bf43411ae9046e021b95e0c`。

同一产物通过全部 10 项回放布局 Chromium 回归。英文 1,240 px 及中文 420 px 核对方向提示可见、装饰字符排除于无障碍树之外，并复验末行滚动、正文收回、许可恢复和实际定位。日志位于 `.cache/replay-receive-glyph-20261209-024745/layout-suite.log`，SHA-256 为 `4b16d27f8b54777d1b83afc8c18475235feaa2fb74c0f9dd1a04aa6b7614e785`。 [方向渲染 PR #315](https://github.com/YanChao001/serial-workbench/pull/315)

按请求 ID 对齐上述四轮的 Host 处理记录和浏览器消息。11 条从发送到页面回调超过一秒的允许响应，在 Host 内耗时 4.8–23.6 ms，从 Host 处理结束到浏览器消息事件经过约 997–1,680 ms。等待期间轨迹多次记录长脚本任务、布局及绘制。浏览器事件时间接近页面回调，现有记录无法单独量出网络进程及渲染进程各自的排队时间。摘要位于 `.cache/replay-receive-glyph-20261209-024745/replay-check-timing-summary.json`，SHA-256 为 `9aeba5d8aaf6344efa14b2bea7f946ab0d632647abc318971de92dcd4a3a7a72`。

随后固定回放面板的配置与对比回调，跳过由其他会话数据触发的重复渲染。四倍降速的两组交叉对照中，单次恢复布局中位数分别从 305.0 ms 变为 318.2 ms、从 319.6 ms 变为 294.6 ms。四轮仍在视口断言处失败，均独立读回原有 4,096 条记录。方案已撤回。摘要位于 `.cache/replay-stable-panel-20261209-030002/restore-layout-comparison.json`，SHA-256 为 `aa288fe6adc5a6c7f8611b1ee5bd55a611989c8d1deaedec8c6b46f922f0aa0b`。

#### 实时建档复验终态

2026-12-09，Windows x64 基线 `912af817` 使用实际 Host、模拟串口和常速无头 Chromium 复验完整百万条实录。运行 17,601.93 秒后，实录阶段的单批水位等待超过 30 秒，整轮失败。隔离 Host 退出时封存了连续的 728,832 条记录，四项水位均为 728,832。用独立读者核对了八个分卷、每条 RX 数据、顺序和 8,017,152 字节的范围。该结果保留为原候选的失败取证。

证据位于 `.cache/million-live-main-20261209-004644/`。`run.log` 的 SHA-256 为 `a4d240e36fa54279addb1fe65640b9471b977eb46d8dba6a224a332a2271bdf4`，`aborted-prefix-readback.json` 为 `6d0000373be48aec88e2419b45ebbdc8c5581d9b392fa9956a4b20f509fa1c3c`，`capture-operation-readback.json` 为 `99bd743c05f9a81ffabf7d95fcbbb00f55a8b1bf18b100062ee9ff3bcc2e55a9`。

增加超时诊断后，Windows x64 的三项定向用例通过，覆盖输入未推进、Host 回执挂起，以及真实 Host 退出后保留封存前缀。常速无头 Chromium 联合预跑用时 76.04 秒，完成实录、回放、滚动、搜索和并行录制。独立读回了 4,096 条初始实录和随后新增的 576 条。收据位于 `.cache/million-live-timeout-20261209-060608/pilot/`，`host-receipt.json` 的 SHA-256 为 `e8464b1813315500c17dc6d70a8fa4a2ed4200d8d02bba97d614b0dd8f067893`，`browser-receipt.json` 为 `552d5b6801b01a518cd1d07b8df8def84e04c0e7f7fa0bb0239e374f492f29bf`。

Windows x64 的完整实录于 2026-12-09 通过。候选 `b950f5beca38daab755f2a1ce1af4e1a7f11922f` 与合入提交 `23d04329` 的源树一致。实际 Host 接受模拟串口输入，按原设定每批 256 条、单批等待上限 30 秒。常速无头 Chromium 156.0.8078.4 开启完整动效，测试用时 14,430.31 秒。首次录制和并行录制的写入、刷新、同步和核验水位分别全到 1,000,000 与 2,752。独立读者核对首份录制 11 卷的第 1–1,000,000 条及 11,000,000 字节，另核对并行录制第 1,000,001–1,002,752 条及 30,272 字节。滚动期间并行写入水位从 135 到 712，搜索期间从 714 到 2,752。

| Windows x64 完整实录指标       |                结果 |
| ------------------------------ | ------------------: |
| 实时建档耗时                   |        14,248.547 s |
| 打开回放耗时                   |            33.780 s |
| 独立 Raw 深处搜索              |    38.681 s，245 页 |
| 并行滚动动画回调间隔 P95       | 16.8 ms，500 个间隔 |
| Host 与 Rust 测试进程 RSS 峰值 |           160.6 MiB |
| 录制队列峰值                   |         6,689,240 B |

本机收据位于 `.cache/million-live-timeout-20261209-060608/full/`。Host 收据 SHA-256 为 `77bf485102db62965859671a97effb11132874cb9f93184c7fdb4ab4be7d5740`，浏览器收据为 `82a5072f9b1cd1919591fda5690ce3c043c2b834f249689268b2614426ef0add`。独立读回 `archive-readback.json` 为 `726678bf9628085a9a19b0ebe69fc7f9c91fe5dc81d00789e0b4c614defd5cb4`，`concurrent-readback.json` 为 `c7a8ce71f3361fa59c1766f3fc27fb64335128cee1cb241f3206567e0e3c1e52`。剩余平台、四倍降速下的回放中段定位与正式发行仍待验。 [对应主线交付 PR #330](https://github.com/YanChao001/serial-workbench/pull/330)

### 发送历史（IO-06）

在工作台菜单打开「发送历史」，按端口、时间和会话搜索。固定一条留存记录，关闭桌面后重开同一窗口，或重载配对工作台的同一标签页，核对固定记录随窗口存档恢复。旧操作移出当前投影后按 ID 查询，验证撤权清除记录内容。选择多条并预览原请求字节，核对可写目标的端口、会话和代次。浏览记录、固定及预览期间 TX 接纳数应保持为零。重发按选取顺序，每条等待其新操作的完整写入回执。部分写入、未知终态、输入发生变化、撤销权限和停止等待均阻止后续项，已接纳的操作仍可在任务中核对。

用 `pnpm exec vitest run src/features/workbench/send-history.test.tsx` 验证输入撤权、字节变化和部分结算。用 `pnpm test:ui e2e/browser/workbench-tools-layout.spec.ts --grep "send history"` 核对完整工作台入口。Rust ClientState 测试核对桌面存档、窗口隔离与无效输入保护。实际串口及发行候选继续验证。

### 发送草稿转义（IO-03）

在文本草稿使用“将转义转为 HEX”展开 `\r`、`\n`、`\t`、`\0`、`\xNN`、独立的 `0xNN`、`\h(4F 4B)` 和 `<CR>`、`<LF>`。普通正文沿用选定发送编码，转义生成的字节直接保留，正文空白和另选行尾分别处理。核对草稿保留与选区、保存大小边界、转换后的预览和随后独立发送的字节。转换沿用现有草稿登记。

HEX 草稿或自定义行尾输入奇数个数字、非法字母及补充平面字符时，核对对应字段显示的字符位置。在该字段按发送快捷键，核对错误范围被选中和 TX 接纳数保持为零。补全字节后重新核对预览。

### 发送校验（IO-13）

在发送栏打开「发送校验」，选择 Sum-8、XOR-8、CRC-16/Modbus、CRC-16/CCITT-FALSE 或 CRC-32/ISO-HDLC。CRC 支持两种字节序，Modbus 默认低位字节在前。范围使用从零开始的编码字节偏移，包含起点、排除终点。起点和终点分别留空时使用开头和末尾。默认只计算正文，可将已配置的行尾纳入。校验值总是追加在正文和行尾之后。切换草稿或会话代次后需要重新选择校验。 [Modbus 串行规范](https://www.modbus.org/file/secure/modbusoverserial.pdf)

运行 `pnpm exec vitest run src/features/workbench/send-checksum.test.ts src/features/workbench/send-panel.test.tsx` 核对标准向量、两种字节序、UTF-16LE、行尾、非法偏移和会话隔离。用 `pnpm test:ui e2e/browser/send-conversion.spec.ts` 在中文窄窗口核对 `02 07 41 12`、范围错误阻止提交和关闭面板后的焦点。

### 快捷键速查（DIAG-05）

按 F1、从帮助菜单选择“键盘快捷键”，或在快捷操作中选择同名命令。用 `pnpm test:ui e2e/browser/smoke.spec.ts` 核对搜索焦点、按键与文本联合过滤、收发工作台的文本和 HEX 发送模式，以及 Escape 后的焦点恢复。注册命令共享按键时，速查显示冲突提示。发送快捷键仅在发送编辑区生效。

在速查中修改快速操作、设置、侧栏或全屏的绑定。核对冲突提示、应用新绑定、重新加载、取消与恢复默认键位。F1、Escape 和会话发送键沿用固定作用域。

### 桌面诊断包（DIAG-06）

NET-08 与 SEC-05 的 Windows 无头回归使用合成 PFX、PIN 和私钥字段。修复前，脱敏和保存用例均复现凭据残留。修复后使用正式日志尾部采集、共用脱敏和原子写入，实际读取保存的 JSON，核对预览字节、公开 SHA-256 指纹和普通失败说明。PIN、PFX、私钥 Base64 与 PEM 正文均未出现。脱敏和诊断各 5 项通过。收据在 `.cache/device-tls/` 的 `tls-diagnostics-before-low-debug.log`、`tls-redaction-after.log` 和 `tls-diagnostics-after.log`。首次编译命中 Windows 页文件错误，复验对桌面和 Host 两个包设置了 `profile.test.package.*.debug=0`。

合入候选保留了主线原有的分组 HEX 与 TLS 脱敏。6 项共享脱敏和 6 项桌面诊断库测试通过，使用实际日志尾部与原子保存核对公开指纹、预览字节、分组 HEX、令牌 PIN、PFX 和私钥。候选收据包含 `redaction.log`、`diagnostics.log`、Host 契约及原生绑定检查。 [交付 PR #125](https://github.com/YanChao001/serial-workbench/pull/125)

在诊断页展开报告，核对 JSON 包的 `formatVersion`、采集时间、系统名称和架构、应用与 Tauri 版本、已提交配置修订和日志尾部。保存并逐字节比对预览。用独立 profile 的应用日志核对记录首行的配对码与凭据脱敏，以及截断半行和续行的排除。取消系统保存后可以重试，保存使用本次预览，源日志保持原样。真实对话框按桌面边界安排。

Windows 签名终端原生专项在独立 runner 的同一桌面应用中使用真实对话框保存诊断包。候选 `358265d` 已核对当前语言、格式版本、对话框归属、操作后焦点和预览字节。`diagnostics-export.json` 收据记录选择路径、长度和摘要。 [Windows 专项收据](https://github.com/YanChao001/serial-workbench/actions/runs/45180993433/artifacts/14822645595)

Windows 无头 Rust 回归复现了未加引号的分组 HEX 凭据在旧诊断导出中保留后续字节。修复后，5 项诊断和 5 项共享脱敏测试通过，核对写入字节与预览相同，凭据正文全部遮蔽，状态字段及源日志保留。7 项诊断页 Vitest 另核对预览、复制与保存的前端接线。修复前后收据为 `.cache/recorded-command-sequence/windows-diagnostics-credential-before.log` 和 `.cache/recorded-command-sequence/windows-diagnostics-credential-after.log`，前端收据为 `.cache/recorded-command-sequence/windows-diagnostics-credential-ui.log`。真实对话框继续随当前候选复验。

### 文件协议独占会话（XFER-10）

Windows 候选 `6d6e54a` 使用固定 Node 26.13.0、签名测试包、Host IPC 和 Virtual Echo。独立 Raw 分页核对 RX、TX 各 12 字节。旧循环达到冲突终态，同键查询返回原操作，显式新操作才追加发送。取消父任务后留存过期租约，同会话可发出新字节。21 项 Host 调度、27 项会话和文件发送、80 项定向 Vitest、5 项无头 Chromium、Host 契约及原生绑定通过。本机命令输出和散列见 `.cache/file-protocol-lease/candidate-receipt.json`。 [交付 PR #127](https://github.com/YanChao001/serial-workbench/pull/127)

用固定 Node 运行时在隔离的 Host profile 安装并授权签名测试包。运行 `cargo test --locked -p serial-workbench-host --test client_parity native_node_file_protocol_lease -- --ignored --nocapture`。同一会话的普通身份只能操作通用租约，签名任务通过 `lease.acquire` 得到活动 `file_protocol` 租约。用同一身份的其他根操作尝试复用租约，核对写入、续租和释放均失败。核对携带转换参数的写入拒绝，协议写入 `00 0A 0A FF` 由独立客户端从 Raw 的 TX 和 RX 逐字节对照。

让循环第一笔写入结算后等待，再获取和释放协议租约。在原循环被唤醒时核对零后续写入，同键重试返回原操作。明确启动新操作并核对后续字节。取消另一笔持租父任务，核对实际终态、原租约过期和新手动发送。工作台连发通过 `pnpm exec vitest run src/features/workbench/send-panel.test.tsx` 核对租约到来时结束当前按住动作，释放后由新手势触发。实际串口对端、独立原生工作台及正式包继续使用同一场景复验。

### XMODEM 收发（XFER-01）

Windows 代码候选 `c53ce453` 的签名包 SHA-256 为 `e41bc38296bb6b7f29302a9ae7ded6ffe654aed2e475f05c1b5369715b4230ba`。7 项 Node 字节协议、2 项原生 Host 签名专项、8 项产品包签名和启动测试、92 项定向 Vitest、5 项无头 Chromium、桌面与 Web 构建和契约检查通过。本机输出、截图散列和合入核对见 `.cache/xmodem-transfer/candidate-receipt.json`。 [交付 PR #128](https://github.com/YanChao001/serial-workbench/pull/128)

在可写的本机流式会话中打开「文件传输」，切换到 XMODEM。发送时选固定源和 128 字节或 1K 块，明确开始后等待对端协商。接收时选保存位置，可填预期长度。已知长度时核对最终文件的精确长度和二进制字节。留空时按协议保留最后一块填充。单文件上限为 64 MiB。接收逐块写入目标同目录的临时文件，发布完成后才发最终 ACK。核对现有目标保护、实际取消终态及未发布临时文件回收。

Windows 使用首方签名文件协议包和固定 Node 26.13.0。运行 `node --test scripts/xmodem.test.mjs`，以独立编解码检查 CRC 与校验和协商、混合块、块号回绕、重复块、取消和长度。运行 `cargo test --locked -p serial-workbench-host --test client_parity native_node_builtin_xmodem -- --ignored --nocapture`，由独立字节对端经原生 Host 双向传输各 1,025 字节。验证 NAK 后重发原帧、重复块只保存一次、最终 ACK 前已发布、其他业务身份的目标被拒绝及取消清理。另复验 XFER-10 的原始流和租约隔离。

运行 `pnpm test:ui e2e/browser/xmodem-transfer.spec.ts e2e/browser/transfer-progress.spec.ts e2e/browser/hold-send.spec.ts --workers=1`。核对原始流默认入口、键盘切换、英文浅色 1240 和 420 像素、中文深色 420 像素、系统选取请求的目标角色、预期长度校验和显式开始。隔离原生窗口使用真实文件对话框重复操作。实机用独立串口对端对照字节、EOT 和取消，其他适用平台及正式包按同一场景验收。YMODEM 批传、ZMODEM 双向与续传、目标策略和自动接收按 XFER-01 后续交付验收。

### YMODEM 批量收发（XFER-01）

Windows 代码候选 `a673b7a0` 的 0.2.0 签名包 SHA-256 为 `d99ccc23d56dd1de1348f6381073da9dc542f94104c3128ac9b3282fd27e4525`。14 项 Node 协议、2 项原生 Host 签名回归、8 项产品包、8 项文件回执回归、94 项定向 Vitest、7 项无头 Chromium、桌面与 Web 构建、Host 契约和 Tauri 绑定通过。测试输出和两张无头截图的散列见 `.cache/ymodem-batch/candidate-receipt.json`。 [交付 PR #129](https://github.com/YanChao001/serial-workbench/pull/129)

在可写的本机流式会话打开「文件传输」的 YMODEM 页。发送添加两份文件，核对选取顺序和可编辑的对端文件名。接收选择系统保存文件夹，检查现有文件保持原内容。选取文件或文件夹后核对零发送，明确开始后核对会话独占。单文件 64 MiB，一批最多 32 个文件和 256 MiB。长度缺失时保留尾块填充。文件名限定为互不重复的 ASCII 单段名。

运行 `node --test scripts/xmodem.test.mjs scripts/ymodem.test.mjs`，以独立对端验证分片、短块和长块、0 号头块的重发、空文件与空批次、非法文件名和长度、已完成文件与后续取消。使用固定 Node 26.13.0 和首方签名包运行 `cargo test --locked -p serial-workbench-host --test client_parity native_node_builtin_ -- --ignored --nocapture --test-threads=1`，核对双向各两份文件，正文各 1,025 字节。对端收到 EOT 确认时，逐字节读取保存的文件。取消第二份文件后检查终态、第一份文件和登记回执、第二份文件及临时文件清理。用原 XMODEM 测试复验旧入口，产品包专项复验 0.1.0 到 0.2.0 的升级和已有启停设置。

运行 `pnpm test:ui e2e/browser/ymodem-transfer.spec.ts e2e/browser/xmodem-transfer.spec.ts e2e/browser/transfer-progress.spec.ts e2e/browser/hold-send.spec.ts --workers=1`，核对光标焦点、英文宽窗发送清单、中文深色窄窗接收目录以及选取后保持等待。隔离原生工作台用真实系统选择器复验。实际串口以独立对端核对文件名、长度、EOT 序列及取消，不同平台和正式发行按同一场景验收。

### ZMODEM 双向与续传（XFER-01）

Windows 代码候选 `5acaf320` 的 0.3.0 签名包 SHA-256 为 `7daee212e4fd933ce8ebcf69097aa50e1085d896fd44a6ae17f886cd3d9e8d55`。26 项 Node 协议、3 项原生 Host 签名测试、8 项产品包、8 项文件回执回归、96 项定向 Vitest、9 项无头 Chromium、桌面和 Web 构建、Host 契约和 Tauri 绑定通过。命令输出、截图散列和合入核对见 `.cache/zmodem-transfer/candidate-receipt.json`。 [交付 PR #130](https://github.com/YanChao001/serial-workbench/pull/130)

在可写的本机流式会话打开「文件传输」的 ZMODEM 页。发送选择固定文件和对端文件名。接收选保存位置，并可另选已有前缀。每次选取后维持等待，明确开始后核对独占租约。测试接收从零开始、前缀校验成功后的非零偏移、前缀不符时从零重新接收、源前缀保留、取消和保存结果。单文件上限为 64 MiB。

运行 `node --test scripts/zmodem-wire.test.mjs scripts/ymodem.test.mjs scripts/xmodem.test.mjs`，检查十六进制与两种 CRC 的二进制帧、转义、全部 256 种字节、坏包后的精确偏移、双方 FIN、匹配和不匹配的前缀、以及对端命令帧拒绝。用固定 Node 26.13.0 和首方签名包运行 `cargo test --locked -p serial-workbench-host --test client_parity native_node_builtin_ -- --ignored --nocapture --test-threads=1`。Windows 独立对端核对 1,025 字节文件的双向续传，起点为 512，余量为 513。CRC 不匹配时重收全部 1,025 字节。接收返回确认前读取完成文件，检查原前缀保持 512 字节，取消后目标及临时文件均清理。

运行 `pnpm test:ui e2e/browser/zmodem-transfer.spec.ts e2e/browser/ymodem-transfer.spec.ts e2e/browser/xmodem-transfer.spec.ts e2e/browser/transfer-progress.spec.ts e2e/browser/hold-send.spec.ts --workers=1`，核对中英文、宽窄窗、焦点、显式开始和前缀移除。隔离原生工作台复验实际系统选择器。实机用独立串口对端核对续传协商与文件摘要，适用平台和发行分别登记。自动接收需另做目标策略与启动时点验收。

### ZMODEM 单次自动接收（XFER-01）

Windows 代码候选 `b1dd662a` 的 0.4.0 签名包 SHA-256 为 `04c6b44746a05d95ec4855d786400d67a821ee717c60a9cf69cdb1f9144624fd`。29 项协议、4 项原生签名 Host、8 项产品包、8 项文件回执、97 项定向 Vitest、10 项无头 Chromium 及构建与契约检查通过。并行构建时首轮 XMODEM 接纳遇到一次目录版本变化，同候选串行复验四项全部通过。首次和最终运行、60 秒超时输出及无头截图散列见 `.cache/zmodem-auto-receive/candidate-receipt.json`。 [交付 PR #131](https://github.com/YanChao001/serial-workbench/pull/131)

在 ZMODEM 接收页选择保存位置和可选前缀，再按「等待对端发起」。观察在没有保存位置时等待按钮禁用。已进入等待时查看同一操作，继续从工作台普通发送，核对独占租约尚未建立。让独立对端发出有效启动帧，对照收到帧的会话代次和 Raw 事件序号。任务在匹配后申请独占租约，并沿用已选择的位置发布一次。

运行 `node --test scripts/zmodem-arm.test.mjs scripts/zmodem-wire.test.mjs scripts/ymodem.test.mjs scripts/xmodem.test.mjs`，核对边界分片、坏校验、停止时的晚结果、TX 过滤和会话结束。固定 Node 26.13.0 和签名包复跑 `cargo test --locked -p serial-workbench-host --test client_parity native_node_builtin_ -- --ignored --nocapture --test-threads=1`。原生对端检查历史 RX、TX、坏帧和半帧保持等待，完整合法分片只触发一次。同一操作保存 `00 18 11 FF`，先发布再发完成确认。等待取消后发启动帧，核对零新协议写入。空等 60 秒后读超时报告，核对没有目标文件、临时文件或协议写入。

运行 `pnpm test:ui e2e/browser/zmodem-transfer.spec.ts e2e/browser/ymodem-transfer.spec.ts e2e/browser/xmodem-transfer.spec.ts e2e/browser/transfer-progress.spec.ts e2e/browser/hold-send.spec.ts --workers=1`。核对窄窗等待与直接接收入口、目标选择后的焦点及等待和解除的操作标识。真实原生窗口、独立串口对端、适用平台和正式发行沿用此场景验收。

### ASCII 文本文件发送（XFER-02）

Windows 代码候选 `3de64c10be95e0492b1222ed02fcdc2feda6a7ea` 的随包 0.5.0 归档 SHA-256 为 `4094668d37ac5a27ca77bbac20b256ec4f05277eb67fd3287fbfdb3e5cb7921a`。通过 33 项协议、5 项随包原生 Host 和 1 项独占租约回归、8 项签名归档与升级、214 项定向 Vitest 和 12 项无头 Chromium。TypeScript、SDK 夹具类型、定向 lint、Host 契约和桌面及 Web 前端构建通过。测试命令、截图和摘要见本机 `.cache/ascii-file-transfer/candidate-receipt.json`。 [交付 PR #132](https://github.com/YanChao001/serial-workbench/pull/132)

在可写流会话的「文件传输」切到「ASCII」。先让独立对端准备接收文本，再选文件、保留或选择行尾、输入字节速率及行间等待。选文件、修改参数和切换页签时，检查对端无写入。按「用 ASCII 发送」后逐字节对照 CR、LF、CRLF、跨 4096 字节读块和无末行换行。按「停止」时查看同一操作的取消回执和对端已接收字节，待终态后从工作台发送一笔普通字节。独立对端分别记录接收量和实测间隔，Host 回执呈现本地已接受字节及对端未确认。

运行 `node --test scripts/ascii-transfer.test.mjs scripts/xmodem.test.mjs scripts/ymodem.test.mjs scripts/zmodem-wire.test.mjs scripts/zmodem-arm.test.mjs`。用固定 Node 26.13.0 及本机运行时资源运行 `cargo test --locked -p serial-workbench-host --test client_parity native_node_builtin_ -- --ignored --nocapture --test-threads=1`。Windows 独立流对端收到确切的 `A\nB\nC\nD`，在配置 100 字节/秒和 500 毫秒行间等待后，首两次写入实测相隔 615 毫秒。带高位字节的文件在源偏移 3 返回错误，保留 Host 已接受的 3 字节。另一次在行间等待取消，保留 2 字节，核对无迟到写入且普通发送有回执。

运行 `pnpm test:ui e2e/browser/ascii-transfer.spec.ts e2e/browser/xmodem-transfer.spec.ts e2e/browser/ymodem-transfer.spec.ts e2e/browser/zmodem-transfer.spec.ts e2e/browser/transfer-progress.spec.ts e2e/browser/hold-send.spec.ts --workers=1`，核对显式开始、宽窄窗、翻译、焦点和相邻模式。当前四目标软件结果、COM5 回环与复验范围见[四目标验收和物理回环](#四目标验收和物理回环)。

### Kermit 短包单文件收发（XFER-02）

Windows 代码候选 `d5a301c513e114a62293e6fa42c512e14201f050` 的 0.6.0 签名包 SHA-256 为 `40550dd27627b99de4b1b442f3cebf28d61be57f3233704ec3651e1964e26914`。38 项协议、6 项原生签名 Host、1 项独占租约、8 项签名包与升级、214 项定向 Vitest、14 项无头 Chromium、契约和桌面与 Web 前端构建通过。初次原生接收已发布文件，查询最终报告时遇到 `REQUEST_CONFLICT`。收敛到既有的文件 ID 匹配规则后，原生测试核对同一操作先持久保留文件，再给出最终结构化报告。日志、独立对端源码与截图摘要见 `.cache/kermit-file-transfer/candidate-receipt.json`。 [交付 PR #133](https://github.com/YanChao001/serial-workbench/pull/133)

运行 `node --test scripts/kermit-transfer.test.mjs scripts/ascii-transfer.test.mjs scripts/xmodem.test.mjs scripts/ymodem.test.mjs scripts/zmodem-wire.test.mjs scripts/zmodem-arm.test.mjs`，核对独立短包金样、全字节引用、对端包宽和包尾、序列回绕、原包重试、重复数据、发布顺序及越限停止。独立互通复验使用 E-Kermit 1.8 官方归档 `ek18.zip`，SHA-256 为 `48c00f2ed27d7e85c28859ca4c8df6366e5fc464ef9cf9d697c0fd34102e8fc3`。用 MinGW `gcc -O0 -DNODEBUG -DP_PKTLEN=94` 编译原协议引擎和本机管道适配，固定 Node 与独立进程逐字节对照双向各 4,097 字节。样本和两份输出的 SHA-256 都是 `3b34ef01bf0b26b74e23f75c8752791b406c4befbc271b68dd7f015fbd4b7891`。握手显式声明零扩展能力位，避免旧实现保留默认扩展。 [E-Kermit 1.8](https://kermitproject.org/ek.html) · [短包参考](https://www.kermitproject.org/kpackets.html)

用固定 Node 26.13.0 运行 `cargo test --locked -p serial-workbench-host --test client_parity native_node_builtin_ -- --ignored --nocapture --test-threads=1`。独立流对端收到 1,025 字节发送，拒绝一次数据包后收到完全相同的重传，发出最终确认前原操作保持运行。接收侧送入分片握手、包含路径片段的对端名字、坏包和重复包。选定目标最后只有 6 个预期字节，文件在结束确认前发布。中途停止另一笔操作，检查实际取消、临时文件清除和未生成目标。

运行 `pnpm test:ui e2e/browser/kermit-transfer.spec.ts e2e/browser/ascii-transfer.spec.ts e2e/browser/xmodem-transfer.spec.ts e2e/browser/ymodem-transfer.spec.ts e2e/browser/zmodem-transfer.spec.ts e2e/browser/transfer-progress.spec.ts e2e/browser/hold-send.spec.ts --workers=1`。对照两方向、宽窄窗、名称校验、用户明确开始和选择器焦点。实际系统选择器、其他适用平台、物理串口和正式发行沿用同一范围分别复验。

文件传输里程碑使用 `desktop_e2e=true` 和 `file_transfer_e2e=true`。四个签名 Host 专项核对 ASCII 行尾、节流、取消和 Kermit 双向收发。隔离真实桌面从工作台连接独立 TCP 对端，走系统选择器选源和保存。确认选择或取消后焦点回到原按钮，选择文件和配置期间对端零收发。ASCII 对端逐字节匹配 CRLF 输出并独立计时，取消后保留已到达的首行。Kermit 核对原包重传、对端最终确认、重复包只落盘一次及目标名由本机保存选择确定。 [CI 运行方式](./testing.md#持续集成)

Host 证据位于 `file-transfer-host-<target>-attempt-<attempt>`。原生收据位于 `desktop-e2e-<target>` 中的 `file-transfer-*/file-transfer-receipt.json`。分别核对精确候选、同一首方签名包、ASCII 对端未确认和 Kermit 最终确认。物理串口验收需要独立串口对端，正式发行使用已签名安装包。

#### 四目标验收和物理回环

四目标签名 Host 和原生桌面软件验收通过，已随 PR #226 合入 `main@accbb77a`。第二次尝试复用首轮的九项成功作业，前端与 Ubuntu 桌面及 Rust 定向复跑后通过最终门禁。 [完整 CI](https://github.com/YanChao001/serial-workbench/actions/runs/47587804708) · [最终质量门禁](https://github.com/YanChao001/serial-workbench/actions/runs/47587804708/job/145916837264)

四项原生桌面收据对应候选 `a753528f2f577b9f710d1e25d3bd1488597fb25e` 和首方签名归档 SHA-256 `9f91be7f27ebd5df4979910a47f6b9cd81da9123bb69fa422c5e40d3c35e0c47`。各平台从系统选择器选源、取消和保存，五次选择均回到原控件。独立 TCP 对端核对 ASCII 的 `410d0a420d0a4343`，取消仅保留首行 `410d0a`。Kermit 最终确认通过，接收文件为 `000a232680ff`，发送样本和保存文件的 SHA-256 均为 `4ac8b16915da54d8018722633cc15567c9956fafd64582f3b476f8a80bcda425`。 [交付 PR #226](https://github.com/YanChao001/serial-workbench/pull/226)

| 桌面目标    | ASCII 首两行间隔 | 原生收据                                                                                                  | 签名 Host 收据                                                                                             |
| ----------- | ---------------: | --------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| Windows x64 |           640 ms | [原生](https://github.com/YanChao001/serial-workbench/actions/runs/47587804708/artifacts/15960884759)     | [Host](https://github.com/YanChao001/serial-workbench/actions/runs/47587804708/artifacts/15962996388)      |
| Ubuntu x64  |           442 ms | [原生复验](https://github.com/YanChao001/serial-workbench/actions/runs/47587804708/artifacts/15964631563) | [Host 复验](https://github.com/YanChao001/serial-workbench/actions/runs/47587804708/artifacts/15965675182) |
| macOS ARM64 |           447 ms | [原生](https://github.com/YanChao001/serial-workbench/actions/runs/47587804708/artifacts/15961377992)     | [Host](https://github.com/YanChao001/serial-workbench/actions/runs/47587804708/artifacts/15963110657)      |
| macOS Intel |           421 ms | [原生](https://github.com/YanChao001/serial-workbench/actions/runs/47587804708/artifacts/15962106742)     | [Host](https://github.com/YanChao001/serial-workbench/actions/runs/47587804708/artifacts/15964070407)      |

Windows 签名 Host 另与官方 E-Kermit 1.8 原协议引擎进程互通，4,097 字节双向文件均完成最终确认且摘要一致，对端发来的空文件也通过。向该旧版引擎发送空文件时，对端保存零字节并确认 EOF，随后退出。Host 六次发送相同结束包，返回 `KERMIT_RETRY_LIMIT` 的协议失败回执。正向互通和缺最终确认的收据摘要分别为 `036f24c4bf26eeef204a34e9a7e07b2cf2fa038eb7083226107237fe768b852b` 和 `fadeb2cde5e173dc2f0e358e2b02047c8a49d75c52f3bb6e06616ab049ca580a`。 [独立对端证据](https://github.com/YanChao001/serial-workbench/pull/226)

Windows CH340 COM5 在 115200 8N1、无流控的物理短接回环中，ASCII 收发各 13 字节逐字节一致，行间隔 650 毫秒，取消后 5,150 毫秒无新增收发。Kermit 的 16 字节起始包实际回读一致，取消后 5,256 毫秒无新增收发，普通发送 `51` 回读成功，串口会话正常关闭。两份实机收据摘要分别为 `7aec946d30b9a9771fd385e2efe224a6d3bca8302c15ec508eb5b319eb3c63f9` 和 `4b4e2a353b2bf4c334718739c13240580e7bc09e735cc4ed84563b7b521ce003`。硬件验收继续使用独立物理串口对端复验两种模式，正式发行在独立环境安装正式签名包后复验。 [COM5 实机证据](https://github.com/YanChao001/serial-workbench/pull/226)

### 设备回读摘要比对（XFER-05）

Windows 代码候选 `30d5f07fecd00774ec3220ad291d073e71a4c607` 的 0.7.0 签名归档 SHA-256 为 `83d5bc8ba540e3f4e6a62dbebddedecb25fd0eaec2ed493e12ef7f24205c4292`，可从源码重建的入口模块 SHA-256 为 `b6e5379144b47ae81e1060acf93b5c4ab949a6e487a8b802c2384090842d8e78`。41 项协议及摘要、7 项原生签名 Host、1 项独占租约、8 项签名包与升级、215 项定向 Vitest 和 16 项无头 Chromium 通过。日志、宽窄截图和候选校验见 `.cache/transfer-readback-verification/candidate-receipt.json`。 [交付 PR #134](https://github.com/YanChao001/serial-workbench/pull/134)

运行 `node --test scripts/transfer-readback.test.mjs` 验证 MD5、SHA-256、CRC-32 的已知向量、分块边界、短读和取消。用固定 Node 26.13.0 运行 `cargo test --locked -p serial-workbench-host --test client_parity native_node_builtin_readback -- --ignored --nocapture --test-threads=1`。同一会话向独立流对端发送 6 个字节并等待最终确认，再通过两次 Kermit 接收保存匹配和等长但不同内容的样本。校验绑定两次原操作 ID、会话和确切文件。核对撤去回读内容权限后请求被拒、回执互换被拒、改变源文件版本后校验失败且无摘要结果，校验期间零新增 TX。

运行 `pnpm test:ui e2e/browser/transfer-readback.spec.ts --workers=1`，核对英文宽窗的并排证据选择、中文深色窄窗的换行和键盘算法选择。定向组件测试覆盖实际提交、两份来源摘要、早期回读和不同会话过滤，以及改选算法后清除活动摘要。允许同名覆盖的对端接续[单次重传专项](#kermit-单次重传xfer-05)。

### Kermit 单次重传（XFER-05）

Windows 代码候选 `57fbdf33ed1b0019f5391e188717e84b4e8a945c` 的 0.8.0 签名归档 SHA-256 为 `9f91be7f27ebd5df4979910a47f6b9cd81da9123bb69fa422c5e40d3c35e0c47`，源码重建的入口模块 SHA-256 为 `ea5c53277b670ac8ed17aa4ff12b6b9b7723009554278dfda07f36abbd00be3c`。41 项协议与摘要、7 项签名 Host、1 项独占租约、8 项产品包、232 项定向 Vitest、16 项无头 Chromium、契约和前端构建通过。宽窄截图和候选日志摘要见 `.cache/transfer-readback-retry/candidate-receipt.json`。同批首次复跑时两项用例在授权完成后的调用收到 `CATALOG_CHANGED`，两笔调用均未接纳。固定 Node 后续串行复验通过七项。 [交付 PR #135](https://github.com/YanChao001/serial-workbench/pull/135)

用固定 Node 26.13.0 运行 `cargo test --locked -p serial-workbench-host --test client_parity native_node_builtin_readback -- --ignored --nocapture --test-threads=1`。独立流对端在匹配时观察零发送，等长内容不匹配后收到一次同名、同内容的 6 字节重传。结束包的确认送入前任务仍在运行。错误文件名在接纳前拒绝，重复使用旧回读得到阻止回执且零新增 TX。从设备再收一份新副本，比对原始范围得到匹配。原只读校验继续核对逆序、撤权与变更源文件。

运行 `pnpm test:ui e2e/browser/transfer-readback.spec.ts --workers=1`，核对默认只读、显式启用、单段对端文件名、键盘开关、开始按钮、英文宽窗和中文深色窄窗。物理端复验要预先确认设备支持按同名覆盖并在重传前等待接收。可信 Node 按[市场 Node 传后校验专项](#市场-node-传后校验xfer-05)复验。

四目标里程碑继续使用 `file_transfer_e2e=true` 和 `desktop_e2e=true`。原生工作台先完成 Kermit 发送和匹配回读，再选取同一会话中内容不同的后续回读。对照真实文件的 SHA-256，确认只读校验和修改同名覆盖设置时零写入。显式提交后，TCP 对端核对原文件名、6 个原字节和结束包，最终确认前原生控件仍忙。重复用旧回读提交时工作台提示接收新副本，对端零新增写入。最后另存新回读并再次验证摘要。系统选择器、三个回读操作 ID、摘要、重传字节和写入计数位于原生 `file-transfer-receipt.json` 的 `readback` 段。签名 Host 收据同时保留首方回读和市场参考包的独立记录。 [里程碑执行方式](./testing.md#持续集成)

### 市场 Node 传后校验（XFER-05）

Windows 代码候选 `15067e187bfb1b354cbfa86c68c465834cafeb40` 使用 0.8.0 首方归档和独立发布身份签名的 0.1.0 参考包。测试参考归档 SHA-256 为 `c5c8156111a7cfc3449fe3a84106f67aa9a699a187c9dad1b9ba6f86933aef58`，公开 SDK 编译入口 SHA-256 为 `afcd157835164a2788e8a9a926419f23332f2bef6f3d49a8bde7413ab69a986e`。日志与候选校验见 `.cache/transfer-readback-sdk/candidate-receipt.json`。 [交付 PR #136](https://github.com/YanChao001/serial-workbench/pull/136)

运行 `pnpm exec tsc -p packages/plugin-sdk/tsconfig.fixture.json`。用固定 Node 26.13.0 运行 `cargo test --locked -p serial-workbench-host --test client_parity native_node_market_readback -- --ignored --nocapture --test-threads=1`。隔离 Host 核对归档签名、独立执行信任和主动启用。参考包通过公开 SDK 调用首方子操作，核对相同调用者、会话代次、父操作与真实报告引用，独立流对端确认原范围 6 字节重传及重新回读。回执逆序拒绝，撤去回读文件的读取权限后拒绝接纳新的子操作及读取已结算报告。归档安装按当时包列表的 revision 执行，文件授权只覆盖测试归档和参与校验的已登记文件。

公开目录启用该签名参考包时，以实际市场下载和执行信任重新取证。实机和正式发行按下节复验。 [参考包 SDK 接线](../packages/plugin-sdk/examples/reference-transfer-verification/main.ts)

#### 传后校验四目标验收

候选 `c44f87977c56a13f7f5f5388343d93bc1528bc81` 随 PR #228 合入 `main@77828006`。Windows x64、Ubuntu x64、macOS ARM64 和 macOS Intel 均取得成对的原生桌面和签名 Host 收据。 [交付 PR #228](https://github.com/YanChao001/serial-workbench/pull/228) · [四目标 CI](https://github.com/YanChao001/serial-workbench/actions/runs/47600095479) · [质量门禁](https://github.com/YanChao001/serial-workbench/actions/runs/47600095479/job/145943017940)

系统文件选择器在每个目标完成七次选取、保存或取消操作，关闭后回到原控件。工作台真实保存匹配和不匹配回读，原文件和新回读副本的字节均为 `000a232680ff`，损坏副本为 `010a232680ff`。独立 TCP 对端核对匹配与重复旧回读零新增 TX、显式同名重传的六个原字节，以及最终确认前的忙状态。首方签名 Host 核对文件权限和源版本，独立签名市场参考包核对 SDK 调用身份、同范围重传和撤权后的报告查询。

| 桌面目标    | 原生收据                                                                                              | 签名 Host 收据                                                                                        |
| ----------- | ----------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| Windows x64 | [原生](https://github.com/YanChao001/serial-workbench/actions/runs/47600095479/artifacts/15966289967) | [Host](https://github.com/YanChao001/serial-workbench/actions/runs/47600095479/artifacts/15967878924) |
| Ubuntu x64  | [原生](https://github.com/YanChao001/serial-workbench/actions/runs/47600095479/artifacts/15966807609) | [Host](https://github.com/YanChao001/serial-workbench/actions/runs/47600095479/artifacts/15967509060) |
| macOS ARM64 | [原生](https://github.com/YanChao001/serial-workbench/actions/runs/47600095479/artifacts/15966707691) | [Host](https://github.com/YanChao001/serial-workbench/actions/runs/47600095479/artifacts/15968367930) |
| macOS Intel | [原生](https://github.com/YanChao001/serial-workbench/actions/runs/47600095479/artifacts/15968035187) | [Host](https://github.com/YanChao001/serial-workbench/actions/runs/47600095479/artifacts/15968289773) |

同候选在 Windows 签名首方及市场 SDK 路径补验 MD5 `d4b2ac5b27771a10d45031a1d16b0fad` 和 CRC-32 `63b4f446`，比对期间零新增 TX。隔离 HTTPS 目录核对发布者批准前零归档下载、批准后一次下载且签名和校验值匹配。同候选的桌面文件资源 Rust 回归十四项全部通过，覆盖发布前拒读、授权范围和撤权。同一参考包用临时测试密钥通过生产发行整理器预演，保留归档、目录和签名的原字节，拒绝降序后接受后续版本。正式签发和公开 HTTPS 市场分发仍待验。实机使用支持 Kermit 和同名覆盖的独立串口对端，正式发行按同一场景从正式签名安装包复验。 [补充日志与摘要](https://github.com/YanChao001/serial-workbench/pull/228)

### MicroPython 设备文件读取（XFER-06）

Windows 代码候选 `e2bf4acfe8e1a353c9a99b2a02f26bfe0372a0a0` 使用固定 Node 26.13.0。0.1.0 测试签名归档 SHA-256 为 `c8ef7fbd461b983d336c4c204325b015a1ae44c6febde41f3f10c6a16c657e79`，源码编译入口 SHA-256 为 `e909273cb8133432bab906aee7bd86d2fa741bbf1888a1aaeb5b70901e5ece6b`。7 项协议、1 项签名 Host、1 项独占租约、SDK 类型检查和清单通过。日志与候选校验见 `.cache/device-files/candidate-receipt.json`。 [交付 PR #137](https://github.com/YanChao001/serial-workbench/pull/137)

复核 0.1.0 时使用上述代码候选，从根目录运行 `node --test scripts/micropython-device-files.test.mjs`，核对分片、UTF-8 目录名、有界范围和错误确认。停止时核对取消后无晚写入，设备异常和交互提示符未确认得到各自结果。运行 `pnpm exec esbuild packages/plugin-sdk/examples/reference-device-files/main.ts --bundle --platform=node --format=esm --target=node26 --charset=utf8 --legal-comments=none --outfile=.cache/device-files/main.mjs`，再运行 `cargo test --locked -p serial-workbench-host --test client_parity native_node_market_micropython -- --ignored --nocapture --test-threads=1`。当前版本复验见[设备文件新建专项](#micropython-设备文件新建xfer-06)。

独立流对端先在旧 RX 放一份合法提示符，确认任务只在收到新提示符后发送固定程序。核对未确认空白 REPL 时零写入，两项目录带下一页起点 4，读取偏移 19 后实际返回 `00 04 FF 0A` 和续读标记。确认字段错误时保留未知状态，线上只有一次 Ctrl-D。实际设备复验时记录型号、固件、会话参数、挂载点、测试文件摘要和操作回执。工作台、写入、显式删除、公开市场、其他适用平台和正式发行继续验收。 [MicroPython REPL](https://docs.micropython.org/en/v1.29.0/reference/repl.html#raw-mode-and-raw-paste-mode) · [文件接口](https://docs.micropython.org/en/v1.29.0/library/os.html#filesystem-access)

### 设备文件工作台（XFER-06）

Windows 代码候选 `2c92980b48d1a2c57a1d000fc4c9f328d5475411` 通过 234 项定向 Vitest、18 项无头 Chromium、类型检查和桌面与 Web 前端构建。截图及日志摘要见 `.cache/device-files-workbench/candidate-receipt.json`，其设备动作范围沿用签名 Host 的[读取专项](#micropython-设备文件读取xfer-06)。 [交付 PR #138](https://github.com/YanChao001/serial-workbench/pull/138)

运行 `pnpm test:ui e2e/browser/device-files.spec.ts --workers=1`。英文 1240×790 宽窗从文件传输切到设备文件，确认选定会话、绝对路径、键盘确认与显式开始。中文深色 375×640 窄窗读取偏移 19 的 4 字节，确认 `00 04 FF 0A` 和实际范围显示在底栏上方。组件测试再核对选择文件后不发起新操作、路径重新获得焦点、使用新的 RX 游标，以及动作授权撤回后隐藏回执和禁用读取。

实际桌面与设备用相同模式分别复验目录、二进制范围、会话切换、取消与控制台提示符。设备写入、显式删除、其他适用固件、公开市场、其他平台及正式发行继续验收。

### MicroPython 设备文件新建（XFER-06）

Windows 代码候选 `48f0857fb1f647906cf393dc68458f067bc19586` 使用固定 Node 26.13.0。0.2.0 测试签名归档 SHA-256 为 `3bf4099155ac97980fd53c537e408251686cf0ef615c408e8c62c43f88c1e964`，源码编译入口 SHA-256 为 `fc8ed6a65124fdd9a59b46a1d62aa428960cec6c916f98ec42fb143a2bf45887`。44 项协议及摘要、签名 Host 流对端和独占租约、SDK 类型检查、定向 lint 与清单检查通过。本机收据见 `.cache/device-files-create/candidate-receipt.json`。 [交付 PR #139](https://github.com/YanChao001/serial-workbench/pull/139)

复核 0.2.0 时使用上述代码候选，在固定 Node 下运行 `node --test scripts/micropython-device-files.test.mjs`。设置 `SWB_TEST_PYTHON` 为 Python 3 可执行文件路径可复跑独立文件对端，其在临时目录执行实际送出的程序。核对空文件与 4 KiB 边界、4 个实际二进制字节、同名文件或目录保留、路径边界、未知挂载拒绝、排他打开前的同名竞争，以及普通打开错误、短写、刷新或关闭失败、读回不匹配和回执丢失。清理临时目录前比较故障后设备文件的实际字节。

从根目录运行 `pnpm exec esbuild packages/plugin-sdk/examples/reference-device-files/main.ts --bundle --platform=node --format=esm --target=node26 --charset=utf8 --legal-comments=none --outfile=.cache/device-files-create/main.mjs`，再运行 `cargo test --locked -p serial-workbench-host --test client_parity native_node_market_micropython -- --ignored --nocapture --test-threads=1`。签名 Host 经公开会话动作校验创建确认、已经存在的目标和恢复交互提示符，沿用目录及读取回归。收到不确定结果后在重新确认空闲时用只读入口检查当前路径。真板记录实际固件、FAT 或 LittleFS 挂载、真实字节、失败后留存及掉电结果。工作台新建、显式删除、公开市场、其他适用平台和正式发行继续验收。 [设备文件架构](./architecture.md#设备文件系统的-micropython-操作xfer-06)

### 工作台新建设备文件（XFER-06）

Windows 产品代码候选 `726d91ae9b86fae2e96dd6d51005d44faefd5dbd` 通过 130 项定向 Vitest、17 项无头 Chromium、类型检查、定向 lint 及桌面和 Web 前端构建。签名 Host 的设备操作另见[新建专项](#micropython-设备文件新建xfer-06)。截图及候选日志见 `.cache/device-file-create-workbench/candidate-receipt.json`。 [交付 PR #140](https://github.com/YanChao001/serial-workbench/pull/140)

工作台回归 `pnpm exec vitest run src/features/workbench src/providers/host.test.tsx --maxWorkers=2` 共 928 项通过。帧结果和字段预览可能同时渲染 `AA`，该轮把帧游标测试的断言限定在帧结果区的字节行。

运行 `pnpm test:ui e2e/browser/device-files.spec.ts --workers=1`。英文浅色 1240×790 使用键盘选择本地源，确认源文件大小与目标路径，显式提交 `00 04 FF 0A` 并读取匹配回执。中文深色 375×640 提交同一绝对路径，核对长文件名完整换行、冲突提示在底栏中可读、再次提交需要重新确认。工作台组件同时验证超限、空文件、源文件变化、配对浏览器的本地文件句柄、晚读取被隔离与动作授权撤回。窗口通过受控桌面桥运行，实际系统对话框、配对部署与固件分别纳入对应环境验收。

显式删除、真板 FAT 与 LittleFS、公开市场来源、其他适用平台及正式发行待验。

### MicroPython 设备文件删除（XFER-06）

Windows 代码候选 `e259b87f7781cf148576484a95da15f17acc64dc` 使用固定 Node 26.13.0。0.3.0 测试签名归档 SHA-256 为 `324fb24136be5af7e42a39c52ec97539319102d456c893b40b55e7a1dbbf1846`，源码编译入口 SHA-256 为 `484d319f97bce1fc2656f02b6683abc4b5b4dc8990c118cb58b1391771a5cb77`。46 项协议及摘要、2 项 Windows 原生 Host 检查、SDK 类型检查、定向 lint 与清单校验通过。本机收据见 `.cache/device-files-delete/candidate-receipt.json`。 [交付 PR #141](https://github.com/YanChao001/serial-workbench/pull/141)

复核 0.3.0 时使用上述代码候选，从根目录在固定 Node 下运行 `node --test scripts/micropython-device-files.test.mjs`。将 `SWB_TEST_PYTHON` 指向 Python 3 可执行文件可复跑独立文件对端。该对端在临时目录执行实际送出的命令，核对一次移除后原路径消失、相邻文件保留、已有目录及挂载根拒绝、FAT 尾部歧义路径拒绝、挂载变化、父目录消失、同名重建、权限和 I/O 错误，以及接纳后回执截断无补发。后查与命令回执分别验收。

运行 `pnpm exec esbuild packages/plugin-sdk/examples/reference-device-files/main.ts --bundle --platform=node --format=esm --target=node26 --charset=utf8 --legal-comments=none --outfile=.cache/device-files-delete/main.mjs`，再运行 `cargo test --locked -p serial-workbench-host --test client_parity native_node_market_micropython -- --ignored --nocapture --test-threads=1`。签名 Host 确认当前串流独占、路径与确认逐字匹配、缺少停写确认时零发送、相同目标分别得到已删除或原已缺失的结果，以及 ACK 不明时零补发。工作台删除、实际 MicroPython 固件和介质的持续状态、公开市场、其他适用平台及发行继续验收。 [删除与恢复取舍](./architecture.md#设备文件系统的-micropython-操作xfer-06)

### 工作台删除设备文件（XFER-06）

Windows 代码候选 `d635939760b805a1b80249d44e26601f0bc12a15` 通过 930 项工作台及 Host 组件回归、19 项无头 Chromium、类型检查、定向 lint 及桌面和 Web 前端构建。本机截图与日志见 `.cache/device-file-delete-workbench/candidate-receipt.json`，设备协议继续使用[签名 Host 删除专项](#micropython-设备文件删除xfer-06)。 [交付 PR #142](https://github.com/YanChao001/serial-workbench/pull/142)

运行 `pnpm test:ui e2e/browser/device-files.spec.ts --workers=1`。在目录页确认普通文件行拥有删除入口，目录行可继续打开。英文浅色 1240×790 用键盘选中 `/flash/wave.bin`，核对确认层聚焦输入框，错误路径和未选中停写确认均禁止提交。Escape 后焦点回到原文件行，重新打开需要重新确认。中文深色 375×640 用长设备文件名复验换行、完整路径、确认按钮和底栏回执。独立确认后只提交该路径一次，宽窗显示已删除，窄窗显示原已缺失。组件另核对动作授权撤回、回执路径和回执不完整时保留的命令阶段。

以上窗口由受控桌面桥驱动。隔离原生与配对部署、物理 FAT 与 LittleFS 设备、公开市场来源、其他适用平台和正式发行继续验收。

### MicroPython 设备文件真实配对（XFER-06）

Windows 代码候选 `7b4ae8c9d4f2e088750188757ecdd93ef7462ee2` 采用隔离 Host 和实际配对 Chromium 的回环连接。0.3.1 测试签名归档 SHA-256 为 `5762b74545e402a0fbe00b5b3d1e54c40305c0cf0997b970c8ddfc1b16edba74`，入口 SHA-256 为 `79d0512160dbabfdd2c5826556f06fac1bc04c1a0f1915d2517508775bbb8052`。48 项定向 Node、3 项原生 Host 及 5 次真实配对复验通过。日志、代码与截图摘要和各轮回执在 `.cache/device-files-paired/candidate-receipt.json`。 [交付 PR #143](https://github.com/YanChao001/serial-workbench/pull/143)

准备固定 Node 26.13.0、现行 `dist-web/`、Chromium 和唯一的 `SWB_TEST_DEVICE_FILES_BROWSER_OUTPUT` 绝对目录。运行 `pnpm exec esbuild packages/plugin-sdk/examples/reference-device-files/main.ts --bundle --platform=node --format=esm --target=node26 --charset=utf8 --legal-comments=none --outfile=.cache/device-files-paired/main.mjs`，再运行表中的实际配对命令。

每轮从浏览器选择隔离串流会话。目录起初包含原文件，读取偏移 0 得到 `00 04 FF 0A`。从实际文件选择器送入 `AB 00 FE 07` 后读回确认新建。在目录中逐字确认后删除新文件，再次列目录观察原文件仍在。记录六笔操作、六次执行分隔符和 32 个真实写入块。浏览器与独立获授权的 Host Raw 读端取得同一结果摘要，记录每笔目标会话代次及递增游标。受控设备对端模拟固件回复，物理板与介质按实机专项验收。

此前实际配对回归观察到 Host 请求容量短时饱和。新包定向覆盖 `HOST_BUSY`、同一子动作意图、原读取游标、撤权和终止等待。现场硬件、公开市场来源与正式发行按下节继续验收。

原生同键回归用 `cargo test --locked -p serial-workbench-host --lib native_node_h12_h13_child_tx_retries_and_ordering_preserve_actual_effect_counts -- --ignored --test-threads=1`。实际接纳回执丢失后同意图重取原操作，改变参数得到冲突。SDK 与 Host 的两条隔离父任务各取得三笔实际 TX，重放父动作没有新增写入。

四目标里程碑使用 `device_files_e2e=true` 和 `desktop_e2e=true`。Host 专项先验证签名市场审批前后归档下载次数，再用同一归档执行文件操作并核对真实配对 Chromium 的操作 ID 和结果摘要。隔离原生桌面安装市场包并单独确认执行信任，从系统选择器取消或选定测试文件后复核归焦。独立 TCP 对端核对目录、二进制读取、实际上传字节、再次读回、逐路径确认删除及原文件保留。选源和删除确认期间对端保持零新增写入，系统选择器、Host 操作结果、摘要和对端记录保存在桌面 `device-files-desktop-receipt.json`。 [里程碑执行方式](./testing.md#持续集成)

#### 设备文件系统四目标验收

候选 `fec3000bb02c90c9689d56af40e70d5712899fea` 随 PR #230 合入 `main@b85584d2`。Windows x64、Ubuntu x64、macOS ARM64 和 macOS Intel 均获得配对的原生桌面与签名 Host 收据。 [交付 PR #230](https://github.com/YanChao001/serial-workbench/pull/230) · [四目标 CI](https://github.com/YanChao001/serial-workbench/actions/runs/47641886260) · [质量门禁](https://github.com/YanChao001/serial-workbench/actions/runs/47641886260/job/146074118487)

隔离原生桌面验收在四个目标从隔离 HTTPS 市场安装签名参考包 0.3.1，发布者批准前无归档下载，批准后一次下载，执行另行授权。系统选择器的取消和选取均还焦。选择和删除确认期间零新增 TX。八笔操作与独立 TCP 对端逐项对应，读取原文件 `00 04 FF 0A`、新建及重读 `AB 00 FE 07`、显式删除且保留原文件。签名 Host 与真实配对 Chromium 核对六笔操作、32 个设备写入块和相同结果摘要，各目标的桌面与 Host 使用同一归档。

| 桌面目标    | 原生收据                                                                                              | 签名 Host 收据                                                                                        |
| ----------- | ----------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| Windows x64 | [原生](https://github.com/YanChao001/serial-workbench/actions/runs/47641886260/artifacts/15984198034) | [Host](https://github.com/YanChao001/serial-workbench/actions/runs/47641886260/artifacts/15986440919) |
| Ubuntu x64  | [原生](https://github.com/YanChao001/serial-workbench/actions/runs/47641886260/artifacts/15984383964) | [Host](https://github.com/YanChao001/serial-workbench/actions/runs/47641886260/artifacts/15985811854) |
| macOS ARM64 | [原生](https://github.com/YanChao001/serial-workbench/actions/runs/47641886260/artifacts/15984902470) | [Host](https://github.com/YanChao001/serial-workbench/actions/runs/47641886260/artifacts/15985089211) |
| macOS Intel | [原生](https://github.com/YanChao001/serial-workbench/actions/runs/47641886260/artifacts/15985042800) | [Host](https://github.com/YanChao001/serial-workbench/actions/runs/47641886260/artifacts/15986905125) |

同一提交的 Linux 签名插件后台通过全部 108 项测试，验收收据保留了测试输出、运行时来源与归档摘要。 [签名后台测试收据](https://github.com/YanChao001/serial-workbench/actions/runs/47641886260/artifacts/15984780948)

Ubuntu 同一候选的定向复验核对设备文件的八笔操作和 SESS-06 原生恢复。崩溃后六个原始接收字节 `00FF52580D0A` 可只读查看，未产生新的设备操作。 [Ubuntu 原生复验收据](https://github.com/YanChao001/serial-workbench/actions/runs/47641084310/artifacts/15983489425)

ARM64 运行时定向复验确认首方插件首次启动与重启后的登记。验证等待传输注册表解除暂时忙碌后，再检查 TCP、RFC 2217、UDP 和 WebSocket。 [ARM64 运行时收据](https://github.com/YanChao001/serial-workbench/actions/runs/47631778950/artifacts/15980189546)

本机 MicroPython v1.29.0 使用 FAT、LittleFS v1 和 v2 的内存块设备。三种挂载各通过 11 笔实际 Raw REPL 往返，包括目录分页、4 KiB 排他新建、同名保护、完整及分段读回、删除和缺失复查。Windows 测试构建用二进制管道接入官方解释器的命令收发并禁用本机历史文件。收据 SHA-256 为 `ed3b1f76e86c65a83c7f3835c8c4432a9d5651a2d9dc86c4c5f4d91817bf7054`。独立原版 VFS 探针确认卸载和重新挂载后原文件仍可读取。 [本机证据与摘要](https://github.com/YanChao001/serial-workbench/pull/230) · [MicroPython 源码](https://github.com/micropython/micropython/tree/0fd6c573ea815774668bbb16b8e197c8822368b2)

独立测试签名下的生产发行整理预演核对原目录、签名和归档字节，拒绝回退、同序号替换和篡改归档。物理验收使用能提供实际 MicroPython REPL 的目标设备，分别核对适用的 FAT 与 LittleFS 固件、介质和真串口。公开市场分发与正式签名安装继续按正式来源验收。

### Windows esptool 单固件烧录（XFER-07）

Windows 代码候选 `7c4adbecc11b202e4bb66263b31f3df06b11a912` 通过 4 项 esptool 定向测试、3 项独占端口交还回归、1 项本机 IPC 回归及 1,154 项生成契约测试。官方程序在 Host 管理的 Windows Job 内完成版本与帮助探测。模拟工具按实际进程输出和退出状态验证写入进度、校验、失败及取消。0.1.0 参考签名包的归档 SHA-256 为 `a0a6469470d211d06e399d89bb951a8732ea2fbc754921e8587e17b2f893f9a6`。本机收据和检查摘要见 `.cache/esptool/candidate-receipt.json`。工作台入口、真板及公开市场发行待验。 [交付 PR #144](https://github.com/YanChao001/serial-workbench/pull/144)

从官方发行取得 Windows x64 ZIP，核对 SHA-256 为 `c97911246149141eab535b3a6dd5367cd3c16ba17098bce27ac6af780708c9e9`。其中 `esptool.exe` 的 SHA-256 为 `a98579b64ff42147e43dabfdcdc17fe9ae697d78af0eed129cf8bc016ac31916`。测试归档从同一 ZIP 组装并纳入其 `GPL-2.0-or-later` 许可证。当前签名配方见后文。 [Espressif 官方归档](https://github.com/espressif/esptool/releases/expanded_assets/v5.7.0) · [参考包清单](../packages/plugin-sdk/examples/reference-esptool/manifest.json)

设置 `SWB_ESPTOOL_OFFICIAL_ZIP` 为该 ZIP 的绝对路径。使用本轮的验收签名密钥，从根目录执行以下命令。

```text
pnpm exec esbuild packages/plugin-sdk/examples/reference-esptool/main.ts --bundle --platform=node --format=esm --target=node26 --outfile=.cache/esptool/main.mjs
cargo run --locked -p serial-workbench-host --example sign_reference_esptool -- .cache/esptool/main.mjs <32字节种子文件> <新归档路径> acceptance-esptool test-key
```

设置 `SWB_ESPTOOL_ACCEPTANCE_EXE` 为官方 ZIP 中解出的 `esptool.exe` 的绝对路径。运行 `cargo test --locked -p serial-workbench-host --lib legacy_esptool::tests -- --include-ignored --test-threads=1`，核对 Job 内官方离线版本和帮助、固定参数、有界输出、擦除范围校验、进度递增和模拟退出结果。运行 `cargo test --locked -p serial-workbench-host --lib tool_handoff -- --test-threads=1` 及 `cargo test --locked -p serial-workbench-host --features firmware-e2e --test tool_handoff -- --test-threads=1`，复验授权、取消、独占句柄、身份核对与重开。

用 `SWB_SIGNED_LEGACY_ESPTOOL_ARCHIVE` 和 `SWB_SIGNED_LEGACY_ESPTOOL_RECEIPT` 指定原始 0.1.0 签名包及公开来源收据。运行 `cargo test --locked -p serial-workbench-host --lib official_legacy_esptool_package -- --ignored --test-threads=1`，核对原包没有配方时仍可验签、安装、确认信任及登记固件，验证共享执行器启动实际官方版本探针并生成原字段的回执。用下节的原签名 0.2.0 配方复验通用入口。

从 `249ea337` 接续的共享执行器在 Windows x64 通过原签名 0.1.0 和 0.2.0 包的安装及官方探针。旧回执用原字段进行 JSON 往返。模拟子进程核对完整行与 EOF 尾行、进度、写后校验、非零退出和取消。另通过五项交接回归及一项走本机 IPC 的隔离 COM 集成测试，确认输入拒绝后原会话可用，以及成功交接后设备重新可写。同一执行器也通过原签名 AVRDUDE 内存干跑和 BOSSA 在端口不存在时的失败回归。Linux x64、macOS Apple Silicon 和 Intel 的 Host 与测试目标通过交叉编译检查。日志和签名收据在 `.cache/esptool-shared-runner/`。板卡烧录和正式发行继续验收。

旧任务重启专项使用相同的原始包和来源收据。以 `cargo test --locked -p serial-workbench-host --features firmware-e2e --test tool_handoff windows_legacy_esptool_receipt_survives_host_restart -- --ignored --exact --test-threads=1` 运行 Windows 集成测试。跨版本对照可将 `SWB_WINDOWS_LEGACY_ESPTOOL_HOST` 指向用基线源码和相同夹具功能构建的 Host。首次启动使用基线进程，第二次使用当前构建。夹具先证明所用 COM 未映射到实际设备，在隔离配置提交旧请求并等待官方进程失败结算。原会话交还后再次发送。重启后原客户端分别按操作 ID 和原请求读取完整旧回执，同一操作员身份下未登记固件的另一客户端应收到拒绝。 [原生 IPC 用例](../crates/host/tests/tool_handoff.rs)

Windows x64 用 `249ea337de82ac6feb8dea2f9e056f60574b7671` 的独立构建生成真实旧回执，同一配置重启到 `97ebf1235729dbc2d209b224048c77e626703703`。官方进程在未映射的 COM 上返回非零退出，回执保持实际已启动、未经写入验证及原格式字段。原会话代次递增且可继续发送。重启后保持 Host 和操作员身份，按操作 ID 与原请求读到完整一致的回执。同一操作员身份的另一客户端因未登记固件收到 `PERMISSION_DENIED`。同一候选的独立 SDK `0.3` 签名工具也使用 `esptool` ID，仍按配方在探测前拒绝 `Q`，随后写入并校验以冒号开头的普通二进制。五项无头界面回归覆盖旧、新提示与确认流程。两份程序和原版签名包摘要、本机日志见 `.cache/esptool-receipt-format/windows-receipt.json`。 [交付 PR #367](https://github.com/YanChao001/serial-workbench/pull/367)

实机在已安排的隔离 Windows 环境验证。按实际板卡与构建产物核对完整擦除区间和偏移，登记固件的固定文件引用。在当前本机控制会话以独立操作提交 `session.toolHandoff`，由 `recipe` 字段选择已启用的 esptool 签名配方。记录板卡型号、设备身份、固件摘要、擦除区间、操作 ID、进度、进程退出码、写后校验以及新会话代次。分别复验用户取消、写入期间断连和设备身份不匹配。结束后用已知启动证据确认运行状态。校验缺失、进程未退出或重开失败时，按同一操作回执记录实际证据。

接续的通用工具验收按 [AUTO-18 架构](./architecture.md#通用受控工具交接)执行。记录同一版 Host 和桌面的程序摘要、两个签名包各自的来源和版本、设备要求及实际授权。依次验证按目录发现、显式确认、进度、取消、失败、交还、同源升级、撤权与卸载。当前首版收据继续证明其已覆盖的软件范围。通用契约、另一配方和真板另外记账。

### esptool 兼容边界（AUTO-18／XFER-07）

候选 `a784646ad311b8f2c148f9f710a38f2bae12e285` 把旧 Windows 请求转换与原格式回执移到兼容模块。Windows x64 通过映像和 SDK 版本三项检查、旧输出与官方离线探测四项检查。原签名 0.1.0 包及带配方的签名 0.2.0 包分别验签安装，均运行实际 esptool 5.7.0 版本探针。0.1.0 包继续使用原固定参数和原回执字段。 [验收汇总](https://github.com/YanChao001/serial-workbench/pull/370)

用 `249ea337` 的 Host 生成旧回执后由候选读回，按操作和原请求取得相同回执，另一控制客户端依然因缺少文件授权被拒绝。候选同版本重启首次在测试的 20 秒等待内未附着 Host，原命令与输入单独复跑通过。通用签名配方也验证了在交接前拒绝未许可输入，以及暂存补齐后的回执报告原始固件字节数。Windows 本机日志在 `.cache/esptool-compatibility-boundary/windows-a784646a/` 保留首次结果和复跑结果。

同候选在 Ubuntu x64 以 tty0tty 对接 ESP32 仿真 UART。旧 SDK `0.2` 归档通过固定官方 Linux 映像启动，使用 ROM 配方。新版 SDK `0.3` 归档使用签名声明的具名启动及默认配方。原始 UART 应答显示两条路径分别完成 ROM 写入和下载程序握手及写入。逐字节核对两份 4 MiB Flash，确认各写入 4,099 字节、两个擦除扇区的余量与范围外原值。两条路径交还串口后，独立对端均收到 Host 发出的数据。通用具名和封存启动以及 AVRDUDE、BOSSA 的交还回归同步通过。 [Linux 原始工件](https://github.com/YanChao001/serial-workbench/actions/runs/48942839017/artifacts/16603311876)

同候选在 Apple Silicon 和 Intel macOS 分别通过 3 项通用签名串口原生 PTY 测试和 17 项单元测试。核对了 8 字节写入回读、原会话新代次交还、取消回收和进程身份验证。强制结束 Host 后，原端点保持隔离，独立端点收到 3 字节。本组证据使用 `example.tool-handoff` 通用夹具，覆盖共用准备与交接。实体 ESP32 板卡及各平台正式市场扩展另行验收。 [Apple Silicon 工件](https://github.com/YanChao001/serial-workbench/actions/runs/48942839826/artifacts/16603164186) · [Intel 工件](https://github.com/YanChao001/serial-workbench/actions/runs/48942840192/artifacts/16603910983)

### macOS esptool 独立签名扩展（AUTO-18／XFER-07）

候选 `ec47926aee337188179c3b5685459bd4f3138b09` 将 esptool 5.7.0、固定 CPython 和烧录需要的资源置于扩展制品。旧候选的原版 Mach-O 与对应源码证明用于对照。通用 Host 的产品代码沿用原有执行入口。 [构建取舍](./architecture.md#macos-esptool-扩展构建)

Windows 使用隔离 CPython 3.13.14 从同一固定输入得到两份逐字节一致的 19,481,418 字节载荷，SHA-256 为 `9f6f83ba39e2d3cdada406d3b9a906759529074ddbfe36c6b43e440570a7b2c7`。真实 esptool 报告 5.7.0，上游 ESP32 loader 读取 6,436 字节 stub。另核对 Host 使用的相对 `firmware.bin`、私有暂存清理、被篡改来源及标准库拒绝。五项入口测试、28 项工作流测试及两个 Darwin 目标的 Rust 交叉 Clippy 通过。载荷收据见 `.cache/esptool-payload-smoke-altntwcj/`。

原生专项在 [手动 CI](../.github/workflows/ci.yml) 启用 `runtime_preflight`，选择 `macos-esptool-extension` 和一个对应的 Darwin 目标。脚本编译及签署当前架构的薄 Mach-O，测试签包留在隔离运行器。结果归档记录代码提交、固定来源、映像和包摘要、签名诊断及真 Host 用例日志。用例验证工具和配方拒绝 Intel HEX，继而在隔离 PTY 观察实际 ROM 同步帧，等待取消和原会话的新代次，复验串口发送。完整写入、独立读回、工作台文件选择和最低支持系统另行验收。

首轮两架构卡在 OpenSSL 的完整软件安装目标。并行安装重复编译相同应用目标，竞争临时依赖文件，Python 构建和两项原生断言均未执行。候选 `ecc77d04ac1598b81fd61ec79e9ca9a8d70bbbda` 只构建所需静态库，再串行安装开发文件。 [Apple Silicon 首轮归档](https://github.com/YanChao001/serial-workbench/actions/runs/48968505952/artifacts/16613699471) · [Intel 首轮归档](https://github.com/YanChao001/serial-workbench/actions/runs/48968512575/artifacts/16614082735) · [Apple Silicon 复验](https://github.com/YanChao001/serial-workbench/actions/runs/48968979702) · [Intel 复验](https://github.com/YanChao001/serial-workbench/actions/runs/48968980446)

第二轮两架构完成 OpenSSL 和静态 CPython 构建。打包阶段因精简运行时缺少 lzma 而无法打开 xz 归档。候选 `b65ba1f8076029515059eac1c3e371bf9df1a8a2` 改用同版本官方 gzip 源包，解压后的完整 tar 逐字节一致，重新生成的载荷摘要也与本机前一轮一致。Windows 另用两份官方原版 Mach-O 验证签名器的架构选择、包内路径、原始映像字节、拒绝 Intel HEX 的配方和签名回执摘要。该控制样本只验证包结构，实际执行由新制品的原生作业取证。 [第二轮 Apple Silicon 归档](https://github.com/YanChao001/serial-workbench/actions/runs/48968979702/artifacts/16614911308) · [第二轮 Intel 归档](https://github.com/YanChao001/serial-workbench/actions/runs/48968980446/artifacts/16614338328) · [官方 CPython 源包](https://www.python.org/downloads/release/python-31318/#files) · [Apple Silicon 复验](https://github.com/YanChao001/serial-workbench/actions/runs/48969586646) · [Intel 复验](https://github.com/YanChao001/serial-workbench/actions/runs/48969587891)

Apple Silicon 在 macOS 15.8.3、Xcode 16.4 构建并签署 35,833,072 字节的 ARM64 工具，映像最低版本字段为 14.0。固定 17 个来源和 ZIP 载荷摘要与已登记值一致。两项真实 Host 测试绑定同一签包与可执行文件。第一项在启动工具前拒绝 Intel HEX，原会话可收发。第二项观察到 46 字节的实际 ROM 同步帧，取消后确认操作未完成写入，原会话换代并恢复发包。 [Apple Silicon 原始证据](https://github.com/YanChao001/serial-workbench/actions/runs/48969586646/artifacts/16614749234)

Intel 在同版本 macOS 和 Xcode 构建 36,052,000 字节的 x86_64 工具，载荷与 Apple Silicon 逐字节一致。两项真实 Host 测试均通过，拒绝 Intel HEX 保留原会话，实际同步后取消能归还串口，并在原会话新代次复验发送。此次验收使用隔离 PTY，最低支持系统上的运行、完整写入与独立读回、原生工作台、实物及发行待验。 [Intel 原始证据](https://github.com/YanChao001/serial-workbench/actions/runs/48969587891/artifacts/16614929248)

#### macOS esptool 默认 stub 写入与整片读回

`macos-esptool-extension` 原生专项沿用同一次运行生成的签名包。完成拒绝和取消后，以固定 Espressif QEMU 源码和对应架构的官方 ROM 准备隔离对端，核对 UART 寄存器。Host 通过私有 Unix socket 转发的原生 PTY 写入，QEMU 正常退出后保存整片 Flash 和原始 UART。验收检查默认 stub 握手、`0x10000` 起的 4,099 个固件字节、至 `0x12000` 的擦除余量及全部范围外字节。还核对操作收据和串口交还后原会话的新代次。 [固定 QEMU 发布](https://github.com/espressif/qemu/releases/tag/esp-develop-9.2.2-20261109) · [验收脚本](../scripts/ci-macos-esptool-extension.sh)

候选 `2b6698cd71904d5faee02b28f3aaa1b0116fc03c` 的 Linux x64 原生回归通过 ROM 与默认 stub 写入和串口交还。两份独立 4 MiB 快照经逐字节校验，都只改动确认的两个扇区，整片 SHA-256 均为 `3a68071c879399d9c9bd091ca097046ffd6e471c175dfaa9ff1206750a931ce7`。默认 stub UART 出现一次握手，ROM 路径没有该握手。三目标 Rust 严格 Clippy、29 项工作流测试、Bash 语法和共享校验器的故障注入通过。 [Linux 原始归档](https://github.com/YanChao001/serial-workbench/actions/runs/48972446446/artifacts/16615862876)

Apple Silicon 首轮通过签名扩展的拒绝和取消交还，并完成 QEMU 链接。架构检查把文件路径解析为架构参数，运行停在 UART 检查与完整烧录前。修正候选 `1bac706c70e3abd8cef2685195d2009a504581af` 直接读取产物架构并核对当前目标。Linux 回归用到的测试和夹具源码一致。 [首轮原始归档](https://github.com/YanChao001/serial-workbench/actions/runs/48972463333/artifacts/16616218385) · [Apple Silicon 复验](https://github.com/YanChao001/serial-workbench/actions/runs/48973511946) · [Intel 复验](https://github.com/YanChao001/serial-workbench/actions/runs/48973525884)

Apple Silicon 在 macOS 15.8.3 通过 UART 寄存器检查与真实 Host 的默认 stub 写入。原始 QEMU UART 含一次 stub 握手，写后校验成功，随后由独立 QEMU 读回 4,194,304 字节。完整快照的 SHA-256 与 Linux 两份快照一致，确认固件、擦除余量和全部范围外内容。串口交还后原会话以新代次恢复发送。归档中的实际操作、签包与工具处于同一次运行。 [Apple Silicon 原始归档](https://github.com/YanChao001/serial-workbench/actions/runs/48973511946/artifacts/16616692537)

Intel 首轮通过两项原生交接检查，随后在准备 QEMU 时从源码构建 Homebrew 依赖，作业已取消。候选 `4ccb77efc44026b5079684545dbbe85f4b3028a3` 缩减验收夹具的依赖，保留无网卡场景所需的 QEMU 组件、同一 ROM、UART 补丁和 Host 测试。运行仍使用 CI 作业时限及 Host 操作时限。 [Intel 首轮部分归档](https://github.com/YanChao001/serial-workbench/actions/runs/48972457644/artifacts/16617226219) · [精简后 Apple Silicon 作业](https://github.com/YanChao001/serial-workbench/actions/runs/48975945068) · [精简后 Intel 作业](https://github.com/YanChao001/serial-workbench/actions/runs/48975954518)

精简依赖后的两架构作业均跳过 slirp 依赖探测，却仍编译了 `net/slirp.c`，因缺少 `libslirp.h` 退出。固定版本的 Espressif Meson 在关闭选项时仍会构造该依赖。候选 `1cb7b7f4b0157e7190cbd4616728460f3e176c32` 修正这一配置条件，并在编译前核对生成的 `config-host.h`。 [固定 Meson 源码](https://github.com/espressif/qemu/blob/7411393a2f61e6f0b05af00276d30780769e0839/meson.build#L1218-L1232) · [Apple Silicon 编译归档](https://github.com/YanChao001/serial-workbench/actions/runs/48975945068/artifacts/16617043515) · [Intel 编译归档](https://github.com/YanChao001/serial-workbench/actions/runs/48975954518/artifacts/16618330354) · [当前 Apple Silicon](https://github.com/YanChao001/serial-workbench/actions/runs/48977432199) · [当前 Intel](https://github.com/YanChao001/serial-workbench/actions/runs/48977469679)

最终候选 `1cb7b7f4b0157e7190cbd4616728460f3e176c32` 在 Apple Silicon 与 Intel macOS 均通过。两次原生构建确认 slirp 已禁用，UART 寄存器检查通过。每种架构在同一次运行中使用各自构建的同一份测试签名 esptool 5.7.0 归档，完成 Intel HEX 拒绝、实际同步后取消并交还串口、默认 stub 写入并交还串口。两个原始 UART 均有一次 stub 握手。对每份 4,194,304 字节的原始快照独立逐字节验证，固件、擦除余量和范围外字节一致，整片 SHA-256 与 Linux 回归相同。两次恢复后均在原会话的新代次实测发送。验收使用原生 PTY 与隔离 ESP32 仿真。原生工作台、最低支持 macOS、实体板及正式发行仍待验。 [Apple Silicon 最终归档](https://github.com/YanChao001/serial-workbench/actions/runs/48977432199/artifacts/16617864647) · [Intel 最终归档](https://github.com/YanChao001/serial-workbench/actions/runs/48977469679/artifacts/16618239585) · [交付 PR #377](https://github.com/YanChao001/serial-workbench/pull/377)

### Windows 签名串口配方（AUTO-18／XFER-07）

Windows 本地验证覆盖一项官方签名 esptool 离线探测、四项隔离交接、四项旧 esptool 检查、一项本机 IPC 和五项文件 API 回归。0.2.0 验收归档 SHA-256 为 `38735bf1e20a0d32a08bc53b712c9b4ea6067c0228d723533387815bf550e834`。 [交付 PR #170](https://github.com/YanChao001/serial-workbench/pull/170)

用当前参考清单和前一节的官方 ZIP 生成新的本地签名包。签名例程的 JSON 标准输出保存为收据，包含归档摘要与本地测试来源公钥。模拟固件用于隔离进程和设备夹具。真板使用与板卡匹配的固件。

```sh
pnpm exec esbuild packages/plugin-sdk/examples/reference-esptool/main.ts --bundle --platform=node --format=esm --target=node26 --outfile=.cache/esptool/main.mjs
cargo run --locked -p serial-workbench-host --example sign_reference_esptool -- .cache/esptool/main.mjs <32字节测试种子> <新归档路径> acceptance-esptool test-key
cargo test --locked -p serial-workbench-host --lib tool_handoff -- --test-threads=1
cargo test --locked -p serial-workbench-host --features firmware-e2e --test tool_handoff -- --test-threads=1
cargo test --locked -p serial-workbench-host --lib official_package_recipe -- --include-ignored --test-threads=1
```

`official_package_recipe` 读取 `SWB_SIGNED_SERIAL_TOOL_ARCHIVE` 指定的归档与 `SWB_SIGNED_SERIAL_TOOL_RECEIPT` 指定的签名收据，核对 Host 验签、安装、执行信任、固件引用及 Windows Job 内的实际版本输出。模拟串口使用另一个签名包检查合法参数、未确认范围、其他控制客户端的引用、进度、零退出缺少校验、非零退出、取消与串口交还。桌面发现、安装升级与撤销联动、各工具的真板和正式发行按对应场景继续验收。

### Linux esptool 签名参考包（AUTO-18／XFER-07）

从官方发行取得 `esptool-v5.7.0-linux-amd64.tar.gz`，核对归档 SHA-256 `f35ac7ab299b1fcdcf2a583ef447705dcc2409c48ecf34178bb30587253b042b`。从中提取 `esptool-linux-amd64/esptool` 和同目录的 `LICENSE`，以 `SWB_ESPTOOL_OFFICIAL_LINUX_ELF` 和 `SWB_ESPTOOL_OFFICIAL_LINUX_LICENSE` 指定这两个文件，沿用上节签名命令。只提供一种平台的输入时，签名包只声明对应目标。可同时指定官方 Windows ZIP 以组装双平台参考包。0.3.2 本地签发配方开始声明原始二进制输入的首字节限制。0.3.3 将该规则声明为 SDK `"0.2"`。0.3.4 声明 SDK `"0.3"`，其 Linux 资源采用具名启动。ROM 测试包使用独立包 ID 和 SDK `"0.2"`，由 Host 按已知官方映像身份兼容。 [官方归档](https://github.com/espressif/esptool/releases/expanded_assets/v5.7.0) · [参考包清单](../packages/plugin-sdk/examples/reference-esptool/manifest.json)

配方输入声明的独立回归运行 `cargo test --locked -p serial-workbench-host --features firmware-e2e --test tool_handoff windows_signed_recipe_rejects_first_byte_before_handoff -- --exact --test-threads=1`。签名夹具拒绝指定首字节后，操作没有开始或产出结果，探测和写入标记均未出现，原模拟串口仍能写且保持独占。同一独立签名配方接受以 `:` 开头的原始输入，核对实际进程、固件摘要、回执及交还后的代次。浏览器验收分别核对 esptool 原始二进制提示及通用格式提示。

在 GitHub 的 `linux-tty0tty` 专项运行隔离检查。将含 Intel HEX 标记的文件以 `.bin` 文件名登记，核对拒绝终态后原会话代次可写。登记普通二进制后启动签名配方，等待独立对端收到官方工具的串口握手，再请求取消。核对接纳取消、工具退出、写入未验证，以及原会话 ID 和增加后的代次。对端再次接收工作台 Host 发出的字节。签名收据为 `esptool-signing.json`。实物写入、独立读回和公开签名分发分别验收。 [隔离验收脚本](../scripts/ci-tty0tty.sh) · [用例](../crates/host/tests/tool_handoff.rs)

候选 `ddaf804ba3b5434c5b217f41a6de2ff123858aef` 在 Ubuntu x64 核对了格式拒绝、官方握手、取消及交还。Host 在交接前结算格式错误，原代次继续写入。取消普通二进制时，原生 `tty0tty` 对端已收齐同步帧，Host 确认工具退出后保留会话 ID、增加一代。对端从新代次收到 3 字节。签名归档摘要为 `140bcf34a0e08d2f52ee556ae616b8e89f8eefd158b9a7f903d34e3276900893`，日志摘要为 `5d1034e107f11a4f3fc163f9a5c0adb7ed66af16a08719a717f1bcc43d518de6`。首轮记录了格式错误，测试在对照交接前终态时中止。修正预期后复验完成。 [复验收据](https://github.com/YanChao001/serial-workbench/actions/runs/48261168610/artifacts/16262708892) · [首轮日志](https://github.com/YanChao001/serial-workbench/actions/runs/48260320395) · [交付 PR #346](https://github.com/YanChao001/serial-workbench/pull/346)

同一专项使用已核对的官方 QEMU Linux x64 归档，将仿真的 ESP32 UART 直接接到 `tty0tty` 的对端。候选 `2e49e39e` 的默认配方已收到 ROM 同步、寄存器响应和下载程序执行确认，仿真 UART 没有返回下载程序启动握手，Host 到期后交还原串口。后续使用另一个签名测试包的 `--no-stub` 配方，通过 ROM 写入 4,099 字节。工具结算后通过进程管道停止 QEMU，以独立 Flash 文件核对写入字节、两个擦除扇区及范围外初始数据。默认配方的写入仍需实物或能完整运行其下载程序的仿真环境验证。 [默认配方的仿真诊断](https://github.com/YanChao001/serial-workbench/actions/runs/48264079785/artifacts/16263752821) · [Espressif QEMU 下载模式](https://github.com/espressif/esp-toolchain-docs/blob/main/qemu/esp32/README.md#using-esptoolpy-and-espefusepy-to-interact-with-qemu) · [仿真夹具](../crates/host/tests/support/esp32_qemu.rs)

候选 `d100a30aee66d3115f818a9325a5b276f7074954` 在 Ubuntu x64 通过 ROM 模式写入及默认配方取消。Flash 读回验证 `[0x10000, 0x12000)` 中头 4,099 字节与输入一致，剩余字节为擦除值，整个范围以外保持初始字节。Host 记录写入已验证和 100% 进度，确认串口交还后独立对端收到新代次发出的 3 字节。ROM 签名归档摘要为 `0536b76c0ac1e63de023ff0fbc7bfabba4d3dd84725eee811e20f771b3d3ca29`，专项日志摘要为 `b01178149c6258ff503a0655afbdafb225528a40326446dcefe911f2ef370580`。 [签名、串口及 Flash 读回收据](https://github.com/YanChao001/serial-workbench/actions/runs/48265608165/artifacts/16263669134)

Windows 本机用 0.3.0 双平台参考包完成签名安装、执行信任和版本探测，旧 Windows 调用的官方版本和帮助复验通过。无头 Chromium 的 4 个烧录场景包含格式提示，Windows 隔离原生工作台复验既有双签名、USB DFU 和 OpenOCD。 [Windows 原生回归](https://github.com/YanChao001/serial-workbench/actions/runs/48262097321/artifacts/16262769731) · [无头烧录场景](../e2e/browser/firmware.spec.ts)

候选 `34650f20` 保留了 ROM 模式的原始 Flash 和 UART 工件。独立核对了 4,099 字节有效载荷、8 KiB 擦除范围和范围外初始值。4 月与 11 月两版 QEMU 的默认配方均在 ROM 应答 `MEM_END` 后缺少下载程序的启动握手，原始 UART 输出逐字节一致。Host 到期后按原会话 ID 交还串口。 [ROM Flash 工件](https://github.com/YanChao001/serial-workbench/actions/runs/48603497407/artifacts/16433192471)

候选 `27030d58` 用 QMP 核对了默认下载程序的入口字节，并将活跃核心定位在 ROM 的 `uart_tx_wait_idle`。该函数清除后读取 UART 发送完成位，11 月 QEMU 在发送队列为空时立即重置该位。隔离夹具在发送完成时置位，仿真芯片上的程序可写 1 清除该位。 [QMP 寄存器工件](https://github.com/YanChao001/serial-workbench/actions/runs/48604024792/artifacts/16432879486) · [UART 模型源码](https://github.com/espressif/qemu/blob/esp-develop-9.2.2-20261109/hw/char/esp32_uart.c)

候选 `737d13396e7b22f2f684ac623a3c3d3f96c3eaf3` 在 Ubuntu x64 从固定 QEMU 源码构建夹具，沿用已校验的官方 ROM。寄存器用例验证实际发送置位、写一清位、空闲保持清零及后续发送重新置位。官方 esptool 5.7.0 默认签名配方通过 SLIP 下载程序握手和完整写入。下载归档后独立比对默认配方及 ROM 基线的两份 4 MiB Flash，各核对 4,099 字节内容、8 KiB 擦除范围和所有范围外字节。Host 交还原会话并核对新代次收发。默认配方取消回归也通过。实物板卡和正式签名分发继续验收。 [UART 和 Flash 原始工件](https://github.com/YanChao001/serial-workbench/actions/runs/48610871537/artifacts/16435023807) · [交付 PR #350](https://github.com/YanChao001/serial-workbench/pull/350)

### Linux 签名工具具名启动（AUTO-18／XFER-07）

在 `linux-tty0tty` 专项中，用两份独立签名的串口测试包复验。普通工具由封存的描述符运行。SDK `"0.3"` 工具在离线探测和实际串口写入阶段从 `/proc/self/exe` 找到并打开同一个真实映像。对端核对工具提交的字节，以及 Host 在交还后的同会话新代次中写出的字节。官方 esptool 另核对 0.3.4 清单和 SDK `"0.2"` 的 ROM 对照。 [专项脚本](../scripts/ci-tty0tty.sh)

在隔离 Linux 运行 `cargo test --locked -p serial-workbench-host --test linux_tool_owner -- --test-threads=1`。验证独立复制的 ELF 可以通过具名描述符启动并重读原字节。以错误长度或摘要、替换 inode、额外链接、权限差异及已有写句柄复验启动拒绝。用 `linux-usb-dfu` 和 `linux-openocd` 复验封存映像、工具退出和设备预约。

候选 `094ce1a13cc3f145bfb69137e33cffc9d02a8dca` 在 Ubuntu x64 通过两份独立签名串口工具的原生交接，每条链路核对工具的 29 字节和交还后 Host 的 3 字节。官方默认包声明 SDK `0.3`，ROM 对照包声明 `0.2`。分别从对端保存的 4 MiB Flash 核对固件、完整擦除范围和邻接内容。同一候选的 USB DFU 完成 10 项进程监护，实际写入和独立读回 16,387 字节，并通过读回损坏、并发预约拒绝、取消及重试。OpenOCD 同候选通过封存和实际隔离 USB 复验。实体板卡和正式发行继续取证。 [串口原始工件](https://github.com/YanChao001/serial-workbench/actions/runs/48933497182/artifacts/16599418673) · [DFU 原始工件](https://github.com/YanChao001/serial-workbench/actions/runs/48933496381/artifacts/16599232672) · [OpenOCD 原始工件](https://github.com/YanChao001/serial-workbench/actions/runs/48933495329/artifacts/16599736487) · [交付 PR #366](https://github.com/YanChao001/serial-workbench/pull/366)

候选 `563d8c792edb13134b0b9cb71ac78fc35198ee9c` 的 Linux 原生串口验收用有效 Intel HEX 记录将一个字节指向 `0x20000`，在实际确认的首个 4 KiB 扇区之外。SDK `0.3` 原版签名工具在预约和探测前按配方返回 `FIRMWARE_FORMAT_UNSUPPORTED`，原会话随后继续发送。再用原始固件实测同步后取消和交还。默认 SDK `0.3` 包与旧 SDK `0.2` ROM 对照均写入和独立核对 4 MiB Flash 工件，验证数据、擦除范围及邻接区域。 [Linux 原生工件](https://github.com/YanChao001/serial-workbench/actions/runs/48936113102/artifacts/16601245100) · [交付 PR #367](https://github.com/YanChao001/serial-workbench/pull/367)

### Windows AVRDUDE 串口单固件烧录（XFER-07）

使用 AVRDUDE 8.2 官方 MSVC x64 归档，SHA-256 为 `e2a89a921e1b2fe675a319248ea968c7e28c7edc44c5fd836e2879a3e094c9cf`。从相同上游标签取 `COPYING`，打包器校验许可及归档的固定摘要，收录原始 `avrdude.exe`、`avrdude.conf` 和许可。该包通过批准来源按需装入，适用 Windows x64 与 Arduino Uno 的 ATmega328P Optiboot。选择 raw BIN，零起始偏移，最大 32,256 字节。 [官方归档](https://github.com/avrdudes/avrdude/releases/expanded_assets/v8.2) · [上游 COPYING](https://github.com/avrdudes/avrdude/blob/v8.2/COPYING) · [参考清单](../packages/plugin-sdk/examples/reference-avrdude/manifest.json)

从仓库根目录构建参考入口。在环境中将 `SWB_AVRDUDE_OFFICIAL_ZIP` 和 `SWB_AVRDUDE_COPYING` 指向已下载的上游输入。用 32 字节临时测试种子生成新归档，保留 stdout 的来源批准和归档摘要 JSON。将 `SWB_SIGNED_AVRDUDE_ARCHIVE` 和 `SWB_SIGNED_AVRDUDE_RECEIPT` 指向生成的两份文件后运行专项。

```sh
pnpm exec esbuild packages/plugin-sdk/examples/reference-avrdude/main.ts --bundle --platform=node --format=esm --target=node26 --outfile=.cache/avrdude/main.mjs
cargo run --locked --quiet -p serial-workbench-host --example sign_reference_avrdude -- .cache/avrdude/main.mjs <测试种子> <新归档> acceptance-avrdude test-key
cargo test --locked -p serial-workbench-host --lib official_avrdude_recipe_stages_signed_config_and_verifies_dryrun_bytes -- --ignored --test-threads=1
```

离线专项安装签名归档、核对暂存配置的签名摘要并运行上游版本探测。测试中的准备对象仅在执行阶段选择官方内存 dryrun 后端，核对包含尾部 `0xff` 的 8 字节原始输入、管道进度、零退出和整行读回校验。真板专项复验 Optiboot 串口打开、正确设备签名、各页擦写、写后运行、取消及当前会话交还。市场签名分发按对应源码与许可另验。Windows 本机的签名安装、官方内存 dryrun 和按字节校验已通过。 [交付 PR #173](https://github.com/YanChao001/serial-workbench/pull/173)

### Linux AVRDUDE 签名参考包（XFER-07）

使用同版 AVRDUDE 8.2 官方 Linux x64 归档。核对归档 SHA-256 `1523274dfb4bfe535896b484853595ccecb22205525759586d81c56ff80635a9` 后提取 `bin/avrdude`、`etc/avrdude.conf` 和 `LICENSE.txt`。打包器分别核对文件摘要。沿用上面的构建和签名命令，将 `SWB_AVRDUDE_OFFICIAL_LINUX_ELF`、`SWB_AVRDUDE_OFFICIAL_LINUX_CONFIG` 和 `SWB_AVRDUDE_COPYING` 指向这三个文件。生成仅含 Linux x64 资源的签名包，继续复用同一 Arduino Uno 配方。 [官方归档](https://github.com/avrdudes/avrdude/releases/expanded_assets/v8.2)

临时测试签名生成的归档通过本机签名验证，独立核对摘要 `4e5403c4d1bf4fb43aa88386c917b739aa59b0e257a4983528ed67730bff6b4f` 与签发收据一致。

在 GitHub 的 `linux-tty0tty` 专项运行 `scripts/ci-tty0tty.sh`。脚本验证官方归档、编译参考插件入口并生成临时签名包，收据为 `avrdude-signing.json`。正式 Host 通过原 Arduino Uno 配方调用 AVRDUDE 8.2。独立 Optiboot 对端检查两页写入、原样读回和损坏读回。取消场景先确认第一页，再收取第二页的完整请求并暂缓确认。正式 IPC 分别查询在途状态、提交取消、等待真实终态，再核对串口交还。实际板卡与正式签名分发分别取证。

候选 `ef1e2154` 已探测到官方版本，但工具在打开串口前非零退出，Host 成功交还。AVRDUDE 8.2 会规范化 `-C` 路径并打开规范文件名。Host 改用私有目录内的普通只读配置，每次运行前校验文件身份、权限、长度和摘要。 [初次执行收据](https://github.com/YanChao001/serial-workbench/actions/runs/48248981258/artifacts/16257866934) · [上游配置读取](https://github.com/avrdudes/avrdude/blob/v8.2/src/config.c#L397-L411)

候选 `8e44eedf3d468807c9fd5eb88ec0eecb07eac070` 在 Ubuntu x64 通过正式 Host IPC、签名配置规范路径和两类原生串口专项。成功场景独立核对 ATmega328P 签名、两页共 256 字节，保留末尾 `0xff` 并检查原样读回和 100% 进度。损坏读回场景报告工具失败及未验证写入。在两场景中，原串口均交还给新会话，独立对端核对 Host 随后写出的 3 字节。配置替换和改写均被拒绝。签名归档摘要为 `3b2b7977fb1492f05db8e72b1829b792bae49d7f7e0f9e7eacdf22c1d53fe638`，`tty0tty-native.log` 摘要为 `3279e7408d591b145084874762959043786606cac8b15fc65b85136b0e7c0875`。板卡端由 Optiboot 夹具模拟，Linux 官方工具取消、实际板卡、原生桌面与正式分发接续。 [签名及串口收据](https://github.com/YanChao001/serial-workbench/actions/runs/48250081940/artifacts/16257373800) · [Host 收据](https://github.com/YanChao001/serial-workbench/actions/runs/48250089151/artifacts/16257294042) · [交付 PR #343](https://github.com/YanChao001/serial-workbench/pull/343)

候选 `110068cde8a6532c50c0708e4766048f487afd25` 在 Ubuntu x64 通过写入中途取消、正常写入和损坏读回三项。独立对端确认第一页 128 字节，并收到第二页的完整请求后暂缓确认。Host 的取消回执先进入 `cancel_requested`，写入在工具退出后结算为 `cancelled`，写入验证为否。对端只确认了第一页，第二页保持擦除态。Host 保留会话 ID、增加一代并重新打开串口，独立对端收到新代次发出的 3 字节。`tty0tty-native.log` 摘要为 `8930a17d7b4e34a73e39ae85e202ac41e1c22405ed590aefb182f7270fdd4041`。 [取消及交还收据](https://github.com/YanChao001/serial-workbench/actions/runs/48252297314/artifacts/16259961591) · [交付 PR #344](https://github.com/YanChao001/serial-workbench/pull/344)

### Linux 原生工作台烧录（AUTO-18／XFER-07）

在手动 CI 选择 `native_preflight=true`、`native_preflight_target=linux-firmware` 和 `desktop_e2e=false`。隔离的 X11 桌面通过实际 GTK 对话框选择两个独立签名包与固件。先在工作台打开 `tty0tty` 串口，再选择配方，审阅擦除范围并启动。运行通用签名配方，以及官方 AVRDUDE 的成功、损坏读回和写入中取消。独立对端复用 Optiboot 夹具，核对固件字节、串口交还后的工作台发送及回显。桌面收据 `native-firmware-lifecycle.json` 记录包来源、程序摘要、文件选择、回执和各次会话代次。真实板卡及正式分发分别取证。 [手动 CI](../.github/workflows/ci.yml)

候选 `b5d3c3213bd956f266fb4c3e9fc5ca812342c1a2` 在 Ubuntu x64 通过原生工作台双签名验收。两次选包和四次选固件均使用 GTK 文件列表，并恢复应用焦点。通用配方写入 29 字节，AVRDUDE 成功及损坏读回场景写入 256 字节，取消时模拟对端已确认 128 字节。真实界面分别显示已验证、失败与已取消。每次交还都保留原会话 ID、增加一代，四次从代次 1 递增到 5，每代分别核对一笔 TX 和一笔回显。桌面收据摘要为 `d4f1a73a628e4245fbe72e776dd995eebd8190fd6d4842d571e2f9e9d2bd945a`。初次构建通过，原生启动前发现测试 ELF 超出签名器输入上限，精简测试制品后复验通过。 [Linux 原生收据及截图](https://github.com/YanChao001/serial-workbench/actions/runs/48256525781/artifacts/16260343708) · [首轮诊断](https://github.com/YanChao001/serial-workbench/actions/runs/48254369982/artifacts/16260238091)

同一任务的候选 `c83ba5bb` 通过 Linux Host 官方工具三种终态及驱动回收，Windows x64 复验原生双签名包、USB DFU 和 OpenOCD。 [Linux Host 收据](https://github.com/YanChao001/serial-workbench/actions/runs/48254514316/artifacts/16260271774) · [Windows 原生收据](https://github.com/YanChao001/serial-workbench/actions/runs/48254520766/artifacts/16260372264) · [交付 PR #345](https://github.com/YanChao001/serial-workbench/pull/345)

### macOS 原生工作台烧录（AUTO-18／XFER-07）

手动 CI 选择 `native_preflight=true`、`native_preflight_target=macos-firmware` 和 `desktop_e2e=false`，在两种 macOS 架构的独立桌面运行。复用固定源码及工具链构建的签名 AVRDUDE、BOSSA 包，用真实系统选择器安装并启用两个独立来源，再选择固件、审阅范围和启动。两种工具各覆盖成功、读回损坏与第二页确认前取消。 [工作流](../.github/workflows/native-e2e.yml) · [专项脚本](../scripts/ci-macos-firmware.sh)

PTY 及 Host 均由 runner 持有控制管道。Host 和桌面共用 PTY 分配、Optiboot／SAM-BA 协议及独立 Flash 证明。串口交还后，先握手清理 master 方向的工具尾部数据，再从工作台发送本例载荷，保留尚未读取的回显。关闭控制管道后核对正常退出收据。终态通过既有受控命令按原请求查询，私有测试数据库只读观察请求身份。 [共用证明](../crates/host/tests/support/firmware_peer.rs) · [原生对端](../crates/host/examples/macos_firmware_peer.rs)

产品及共用原生流程使用候选 `e0cbdfee`。Windows 候选 `953a6ea8` 仅同步其专有撤权流程的一处空态文案断言，产品与共用测试逻辑相同。各平台只计下表实际执行的范围，本批未作为完整四目标里程碑验收。

| 平台                | 候选与实际结果                                                                                    | 完整证据                                                                                                                                                                                                     |
| ------------------- | ------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| macOS Apple Silicon | `e0cbdfee`：六场景、真实选择器、独立 Flash、工具选择保留及控制管道关闭通过。                      | [原生作业](https://github.com/YanChao001/serial-workbench/actions/runs/48719847390/job/149763426557) · [产物](https://github.com/YanChao001/serial-workbench/actions/runs/48719847390/artifacts/16490412971) |
| macOS Intel         | `e0cbdfee`：六场景、真实选择器、独立 Flash、工具选择保留及控制管道关闭通过。                      | [原生作业](https://github.com/YanChao001/serial-workbench/actions/runs/48719847390/job/149763426953) · [产物](https://github.com/YanChao001/serial-workbench/actions/runs/48719847390/artifacts/16490113948) |
| Linux x64           | `e0cbdfee`：Raw 与 AVRDUDE 四场景、GTK 选文件、工具及偏移保留、恢复收发、最终汇总与驱动卸载通过。 | [原生作业](https://github.com/YanChao001/serial-workbench/actions/runs/48719852844) · [产物](https://github.com/YanChao001/serial-workbench/actions/runs/48719852844/artifacts/16489787404)                  |
| Windows x64         | `953a6ea8`：双签名包三次烧录、升级、取消、工具选择保留、停用、撤权及卸载通过。                    | [原生作业](https://github.com/YanChao001/serial-workbench/actions/runs/48721025747) · [产物](https://github.com/YanChao001/serial-workbench/actions/runs/48721025747/artifacts/16491065249)                  |

四个目标的完整产物均已下载，按源码身份、桌面／Host 摘要、签名来源、原件字节和实际回执独立核对，并查看当前结果图。macOS 两架构均有严格 Clippy 与真实 PTY 方向性回归通过；各自 AVRDUDE 写入及损坏读回各为 256 字节，取消保留 128 字节；BOSSA 前两例各为 377 字节，取消保留 256 字节，整片擦除范围为 512 KiB。六次会话代次由 1 到 7，每次均有一笔实际 TX 和 RX。Linux 的四例独立写入分别为 29、256、256、128 字节，代次由 1 到 5。Windows 的三例各有独立八字节证明和一笔恢复 TX／RX。

`native-firmware-lifecycle.json` 保存逐次操作、原生选择器、工具选择和会话代次；macOS 的 `macos-serial-peer/` 保存独立写入、恢复与退出收据，`native-firmware-summary.json` 绑定候选、源码、实际二进制及完整出口。每个 macOS 场景还即时保存 `serial-case-*.json`。选择器等待 Go to Folder 层实际关闭，点击后确认文件选中；同一字段仍聚焦且路径未变时，在原有七秒窗口内允许一次补全确认。

本批固定了单行传输页签，简化中英标签并移除冗余元信息。本机 19 项传输界面回归通过，含八页签的宽窄几何、键盘可达性和固定栏高；工具选择修复另通过 6 项状态测试及 8 项烧录界面回归，覆盖串口、DFU、OpenOCD 的次选工具、取消、晚结果和重新选择文件／设备。TypeScript、定向 ESLint、格式检查及 36 项相关 Node 脚本测试通过。 [选择归属](../src/features/workbench/firmware-selection.ts) · [状态回归](../src/features/workbench/firmware-selection.test.ts) · [界面回归](../e2e/browser/firmware.spec.ts)

复验期间的两处脚本问题已修正：Linux 在关窗后再次读取工具控件；Windows 撤权后仍等待旧空态文案。前者改为关窗前保存核验结果，后者同步现行标签，再定向复验受影响的系统。

本批补齐原生工作台的软件验收，交付与当前界面修正见 [PR #359](https://github.com/YanChao001/serial-workbench/pull/359)。AUTO-18、XFER-07 整项保持进行中，剩余适用平台、最低支持系统、Windows 实物板卡和正式分发继续验收。

### Windows BOSSA 串口单固件烧录（XFER-07）

使用包含复位等待的上游提交 `3532de82efd28fadbabc2b258d84dddf14298107`，源码 ZIP 的 SHA-256 为 `e9e48d393f0da41ac365651b500d2ad4c5f7bea2ecd8705b28f12f0352724104`。从仓库根使用 MinGW-Builds `x86_64-win32-seh-rev1` 15.2.0 构建。脚本校验上游归档，构建命令行版本，核对程序 SHA-256 和离线版本。使用临时测试种子签名，保留归档摘要和来源批准 JSON。 [上游固定源码 ZIP](https://codeload.github.com/shumatech/BOSSA/zip/3532de82efd28fadbabc2b258d84dddf14298107) · [参考包清单](../packages/plugin-sdk/examples/reference-bossac/manifest.json)

```sh
node packages/plugin-sdk/examples/reference-bossac/build.mjs <上游源码.zip> <新的输出目录>
pnpm exec esbuild packages/plugin-sdk/examples/reference-bossac/main.ts --bundle --platform=node --format=esm --target=node26 --outfile=.cache/bossac/main.mjs
cargo run --locked --quiet -p serial-workbench-host --example sign_reference_bossac -- .cache/bossac/main.mjs <测试种子> <新归档> acceptance-bossac test-key
cargo test --locked -p serial-workbench-host --lib official_bossac_probes_and_fails_cleanly_on_an_absent_port -- --ignored --test-threads=1
```

将 `SWB_BOSSAC_EXE` 和 `SWB_BOSSAC_LICENSE` 指向构建输出里的 `bossac.exe` 和上游源码目录中的 `LICENSE`。签名包核对两者的固定摘要。运行专项时将 `SWB_SIGNED_BOSSAC_ARCHIVE` 和 `SWB_SIGNED_BOSSAC_RECEIPT` 指向新归档及来源批准 JSON。核对真实程序版本、USB 标识过滤、4 字节固件的 512 KiB 整片确认以及明确不存在的端口导致的非零退出。分片输出测试核对百分比与独立校验文本。

Windows 本机从两个目录复现同一程序摘要。实际签名归档通过 Host 版本探测、设备匹配和无端口的失败回执。无头 Chromium 从工作台入口确认 4 字节提交完整 `[0x0, 0x80000)` 且使用零偏移。 [交付 PR #174](https://github.com/YanChao001/serial-workbench/pull/174)

实机使用 Arduino Due 的 Programming Port 和可验证的设备序列号。烧录前备份测试板数据，确认工作台显示 `[0x0, 0x80000)`。核对 1200 波特触发、同端口等待、写入、校验、复位和原会话收发。各用例保留实际进程结果、取消终态、设备身份和交还证据。分别验证短映像、最大映像、工具失败和过程取消。Native USB、其他适用平台和市场签名分发按各自范围验收。

### Linux BOSSA 签名参考包（AUTO-18／XFER-07）

使用与 Windows 相同的固定上游源码。从 Ubuntu x64 用 `g++-11` 运行 `node packages/plugin-sdk/examples/reference-bossac/build.mjs <上游源码.zip> <新的输出目录>`。构建器核对源归档与目标制品，签名器再次核对制品和许可证。Linux 设置 `SWB_BOSSAC_LINUX_ELF` 及 `SWB_BOSSAC_LICENSE` 后沿用 Windows 小节的签名命令。也可以同时提供 `SWB_BOSSAC_EXE` 生成双平台签名参考包。 [固定构建输入](../packages/plugin-sdk/examples/reference-bossac/build-inputs.json) · [签名配方](../packages/plugin-sdk/examples/reference-bossac/manifest.json)

在 GitHub 的 `linux-tty0tty` 专项通过原生设备节点发起交接。隔离测试的 Host 给 `tty0tty` 对端登记 Arduino Due Programming Port 的固定测试身份。独立的 SAM-BA 对端建立两片初始非空的 Flash，逐页核对 XMODEM、编程、读回和启动请求。377 字节的固件跨两个页，暂存副本用 `0xff` 填满末页。覆盖擦除区间不足时的交接前拒绝、校验不符及第二页未确认时的取消。各场景分别核对进程终态和交还后的原会话收发。实物 USB 桥复位时序、烧录后启动和正式分发继续取证。 [隔离串口用例](../crates/host/tests/tool_handoff.rs) · [SAM-BA 对端](../crates/host/tests/support/sam_ba_peer.rs)

候选 `c5fedfaa563cd83df79623ee38247f56b3c54e56` 在 Ubuntu x64 通过三项验收。成功场景核对两片擦除、377 字节原始固件、135 字节擦除值填充、两页独立读回和启动请求。损坏读回触发失败且无启动请求。取消时对端已提交第一页的 256 字节，收到第二页后暂缓确认。三种终态之后 Host 保留原会话 ID、增加一代，对端收到新代次发出的 3 字节。签名归档摘要为 `37a14accbb86f26304070850ce8d2fd49ff28b7b0cbe7c568d4959abf6a92d70`，串口日志摘要为 `d5fac209faf7200754d3d8a16ae6285a951045402afd29625f8383a2613eead3`。 [签名与串口验收收据](https://github.com/YanChao001/serial-workbench/actions/runs/48269016812/artifacts/16266803517) · [构建初验](https://github.com/YanChao001/serial-workbench/actions/runs/48267462636/artifacts/16266175930) · [交付 PR #347](https://github.com/YanChao001/serial-workbench/pull/347)

Windows 用固定编译器复现原 `bossac.exe`，以 0.2.0 本地签名包通过官方版本探测、VID/PID 筛选、4 字节原件末页补齐以及不存在端口的失败回执。4 项无头工作台烧录用例通过。 [Windows 用例](../crates/host/src/transmission/serial_tool_recipe/tests.rs) · [无头烧录场景](../e2e/browser/firmware.spec.ts)

同一 Linux 候选还通过了原生工作台的共用签名流程回归。两次实际 GTK 选包后，通用配方及 AVRDUDE 的成功、读回失败、取消均在隔离桌面恢复了原串口。BOSSA 的写入、校验和取消证据来自独立的 Host 串口专项。 [原生回归收据与截图](https://github.com/YanChao001/serial-workbench/actions/runs/48269812003/artifacts/16266163237)

### Windows USB DFU 目标发现（AUTO-18／XFER-07）

从官方 `dfu-util-0.11-binaries.tar.xz` 提取 `win64/dfu-util-static.exe` 和归档的 `COPYING`。发布页 SHA-256 为 `6450de30a7dcd8d8c1273f43f0b153f054fd24d85f7f38296b1ad8edbd2ddb25`。把 `SWB_DFU_UTIL_EXE`、`SWB_DFU_UTIL_COPYING` 和 `SWB_DFU_UTIL_LIBUSB_COPYING` 分别指向提取的可执行文件、归档许可及 libusb 1.0.24 的 `COPYING`。打包器核对三个固定摘要。测试用临时种子，保留来源批准与归档摘要 JSON。 [官方归档](https://sourceforge.net/projects/dfu-util/files/dfu-util-0.11-binaries.tar.xz/download) · [libusb 许可](https://github.com/libusb/libusb/blob/v1.0.24/COPYING) · [参考清单](../packages/plugin-sdk/examples/reference-dfu-util/manifest.json)

```sh
pnpm exec esbuild packages/plugin-sdk/examples/reference-dfu-util/main.ts --bundle --platform=node --format=esm --target=node26 --outfile=.cache/dfu-util/probe.mjs
cargo run --locked --quiet -p serial-workbench-host --example sign_reference_dfu_util -- .cache/dfu-util/probe.mjs <测试种子> <新归档> acceptance-dfu-util test-key
cargo test --locked -p serial-workbench-host --lib official_dfu_util_query_uses_verified_installation_and_current_local_control -- --ignored --test-threads=1 --nocapture
```

运行时将 `SWB_SIGNED_DFU_UTIL_ARCHIVE` 和 `SWB_SIGNED_DFU_UTIL_RECEIPT` 指向归档和签名 JSON。用正常 Host 查询验证安装、执行信任、本机控制权限、过期 revision、未知探测和来源撤销。无设备时预期成功及空列表。有实际板卡时，切入 ROM DFU 并用现有驱动验证 Host 观察到的 VID/PID、路径、设备地址、接口、备用设置和序列号。用测试输出验证两个备用设置、驱动无法打开、格式异常和位置冲突。烧录验收见下节。 [上游 DFU 模式与选择器](https://dfu-util.sourceforge.net/dfu-util.1.html)

本机操作者也可使用 `serial-workbench-cli --profile <绝对目录> dfu targets --params-json <参数文件> --json` 复查发现结果。参数按 `UsbDfuTargetsParams` 填入已安装包的 ID、安装 revision、归档摘要、`toolId` 和 `probeId`。参考包的工具和探测 ID 分别为 `dfu-util` 与 `swb.reference.dfu-util.stm32-rom`。命令沿用当前 profile 的本机控制凭据。

Windows 本机实测签名包通过版本和空列表核对，并以同一入口验证实际权限、旧 revision、未知探测和来源撤销。程序归档和输入签名摘要见交付记录。 [交付 PR #175](https://github.com/YanChao001/serial-workbench/pull/175)

### 固件配方末页补齐（AUTO-18／XFER-07）

SDK `0.4` 的 Windows 独立签名工具用 `cargo test --locked -p serial-workbench-host --features firmware-e2e --test tool_handoff windows_signed_recipe_counts_staged_padding_and_reports_original_firmware -- --exact` 验证。先给出不足的确认范围，核对无暂存、探测或交出，原串口仍可发送。足量范围写入时，独立进程须读到 17 字节原件和 15 个 `0xff`，并报告 32 字节。Host 回执与原件长度、摘要及确认区间对照。

官方 BOSSA 新包沿用 Windows 签发步骤，版本为 0.3.0，声明 256 字节对齐。指定 `SWB_SIGNED_BOSSAC_ARCHIVE` 和 `SWB_SIGNED_BOSSAC_RECEIPT` 后运行 `official_bossac_probes_and_fails_cleanly_on_an_absent_port`。用 `SWB_SIGNED_LEGACY_BOSSAC_ARCHIVE` 和 `SWB_SIGNED_LEGACY_BOSSAC_RECEIPT` 分别提供原版 0.1.0、0.2.0 归档与收据，运行 `official_legacy_bossac_probes_and_keeps_implicit_padding`。两项为 Windows Host 的 `--lib` 忽略测试，均核对 4 字节原件和补齐后的 256 字节。Linux tty0tty 与两架构 macOS 原生 PTY 核对真实 BOSSA 进程的整片擦除范围、写入、独立读回、取消与交还。

安装兼容验收使用相同隔离配置，以旧 Host 安装并重启读回 SDK `0.3` 原包，再用新 Host 安装 SDK `0.4` 的签名包。旧 Host 应拒绝未来格式并保留原件。用新版卸载 0.4 包后恢复格式 3，旧版须能重启并读出同一份旧安装数据。另用混合签名目录和隔离 HTTPS 检查 SDK 筛选、错标归档拒绝及同代际补齐规则变化后的执行信任。 [配方及分发契约](./contracts/node-extension-v0.md#外部工具与配方)

Windows 候选 `d577a23b5090b140f61c7666753c6f8874dc1527` 的独立签名工具实测 17 字节输入、32 字节暂存与真实子进程验证，拒绝不完整范围时原串口仍可发送。新版 BOSSA 0.3.0 和原签名 0.1.0、0.2.0 均实际探测工具版本，并核对从 4 到 256 字节的暂存结果。SDK `0.3` 的旧 Host 拒绝直接安装实际签名的 BOSSA 0.3.0。新版安装后重启读到格式 4，旧版返回 `FUTURE_FORMAT` 并保留原登记和文件。新版卸载后，格式从 4 回到 3，旧 Host 重启再次读到原登记正文和 109 个相同文件。整个过程的格式为 `3 → 4 → 3`，修订为 `13 → 14 → 15`。收据见 `.cache/signed-firmware-padding/sdk04-proof-b0i1b_tc/receipt.json`。 [交付 PR #368](https://github.com/YanChao001/serial-workbench/pull/368)

候选 `37af9f11131ed0366e36977f07887185eb4c20b7` 的 Apple Silicon 与 Intel macOS 原生 BOSSA 签名包均核对版本 0.3.0、SDK `0.4`、256 字节对齐和 512 KiB 整片范围。实际 PTY 复验 377 字节写入与独立读回、损坏读回以及首个 256 字节提交后取消。独立 SAM-BA 对端检查待提交的末页中有 135 个 `0xff`。三个场景均归还串口。Linux tty0tty 同候选复验了 BOSSA 三个场景、独立 Flash 边界、短确认范围拒绝和旧 esptool 回归。Windows 在此候选之后只调整旧 esptool 专用测试的初始化值。 [Apple Silicon 工件](https://github.com/YanChao001/serial-workbench/actions/runs/48938138033/artifacts/16601825475) · [Intel macOS 工件](https://github.com/YanChao001/serial-workbench/actions/runs/48938138783/artifacts/16601622305) · [Linux 工件](https://github.com/YanChao001/serial-workbench/actions/runs/48938138772/artifacts/16601880634)

签名市场的混合目录、隔离 HTTPS、离线整理和三项安装回归均通过。当签名目录把声明补齐的 SDK `0.4` 归档错标为 `0.3` 时，Host 拒绝安装。补齐规则从无到有、数值变化及移除均清除旧执行信任。五项烧录工作台无头回归通过。实物板卡和正式市场继续验收。

### Windows USB DFU 烧录与独立读回（AUTO-18／XFER-07）

使用上一节签名流程构建 Windows 参考包。已有的 0.2.0 软件验收在无设备的隔离 Windows profile 运行。采用对应源码参考描述符和实际受监督的签名工具夹具，验证非均匀扇区、无权限及错误固件拒绝、重复请求、同路径独占、写后设备变化、读回摘要不符、截短读回、取消、撤权和确认退出后的租约释放。独立运行已验签的官方程序，验证空列表及目标缺席时写入在派发前被拒绝。夹具模拟 Flash 存储。 [交付 PR #176](https://github.com/YanChao001/serial-workbench/pull/176) · [参考几何](../packages/plugin-sdk/examples/reference-dfu-util/manifest.json) · [上游 DfuSe 地址选项](https://dfu-util.sourceforge.net/dfuse.html)

```sh
cargo test --locked -p serial-workbench-host --lib transmission::usb_dfu -- --nocapture
cargo test --locked -p serial-workbench-host --lib official_dfu_util_query_uses_verified_installation_and_current_local_control -- --ignored --test-threads=1 --nocapture
```

通过同一隔离 profile 使用 CLI 的 `dfu targets --params-json <探测参数>` 和 `dfu register --firmware <raw BIN>`。将探测选项、完整目标、地址、确认字节长度、确认擦除上界和超时填入 `UsbDfuFlashParams.selection`，把固件登记终态的 `fileRef` 填入 `sourceRef`。地址和范围为字节单位，`timeoutMs` 沿用 Core 的十进制字符串。参考配方从 `0x08000000` 写入 47 字节时，擦除上界是 `0x08004000`。实际操作按已列出设备确认数据和整扇区范围。

```sh
serial-workbench-cli --profile <隔离目录> dfu context --out <新上下文文件>
serial-workbench-cli --profile <隔离目录> dfu flash --params-json <烧录参数> --request-id <UUID> --request-context-json <上下文文件>
serial-workbench-cli --profile <隔离目录> dfu status <操作ID>
serial-workbench-cli --profile <隔离目录> dfu cancel <操作ID>
```

Windows x64 的同一隔离 profile 通过 CLI 固定文件登记、提交、按请求找回、按操作 ID 查询、同请求重试与取消入口。官方工具枚举到 0 个匹配目标。提交缺席目标后保留目标变化的终态，并在写入派发前拒绝。 [交付 PR #176](https://github.com/YanChao001/serial-workbench/pull/176)

### Linux USB DFU 烧录与独立读回（AUTO-18／XFER-07）

候选 `db3f7340c5eb89086273d921982a0b9db1e450e4` 在 Ubuntu x64、内核 `6.8.0-1073-azure` 完成三个 USB 场景和四项进程监护用例。成功写入 16,387 字节并核对 32,768 字节的擦除边界与范围外不变。读回损坏触发 `TOOL_WRITE_UNVERIFIED`。取消场景在已写入 1,024 字节后停止，第二个 Host 尝试同设备时返回 `DEVICE_BUSY`，随后原 Host 能重新提交并完成读回。记录包含构建来源、签名归档摘要及三份 USB 对端轨迹。 [Linux 验收工件](https://github.com/YanChao001/serial-workbench/actions/runs/48585803307/artifacts/16424905305) · [交付 PR #348](https://github.com/YanChao001/serial-workbench/pull/348)

Windows x64 候选 `6639f651340548d851eb656f4f58db1a696c97c5` 通过六项 USB DFU 回归，包含签名工具夹具的发现、确认范围、写入和取消。两项无头工作台 DFU 交互用例也通过，覆盖宽窗确认、窄窗取消和异步扫描结果。 [Windows 回归](https://github.com/YanChao001/serial-workbench/actions/runs/48584725154/artifacts/16424970199) · [无头用例](../e2e/browser/usb-dfu.spec.ts)

Linux x64 参考包使用 Debian `dfu-util` 0.11-1 的 ELF，运行时由系统提供 `libusb-1.0.so.0`。签名参考工具以 `SWB_DFU_UTIL_LINUX_ELF` 接收该 ELF，以 `SWB_DFU_UTIL_COPYING` 接收上游许可。一个归档可同时包含 Windows 和 Linux 工具。Linux 用户须能访问所选 DFU 设备节点。 [Debian 工具包](https://packages.debian.org/bookworm/dfu-util) · [参考清单](../packages/plugin-sdk/examples/reference-dfu-util/manifest.json)

在[定向运行时预检](./testing.md#持续集成)选择 Linux x64 和 `linux-usb-dfu`。脚本通过 Dummy HCD 与 Raw Gadget 在独立 runner 上挂接 STM32 DfuSe 仿真设备，由已签名的 `dfu-util` 通过系统 USB 栈通讯。Host 和仿真设备以普通用户运行。验收通过真实 Host IPC 确认 USB 路径与设置、拒绝过期的目标选择、写入跨两个擦除扇区的 16,387 字节、发起独立读回，并以仿真对端的 Flash 核对尾部与相邻区域。损坏读回必须报错。取消路径还验证并发预约拒绝、写入停止及同设备可重试。该流程适用软件验收，实物板卡和正式分发另行取证。 [Linux 脚本](../scripts/ci-linux-usb-dfu.sh) · [独立 DFU 对端](../crates/host/tests/support/dummy_usb_dfu.c) · [Host IPC 用例](../crates/host/tests/support/usb_dfu_peer.rs)

候选 `9dec7e3fe43fb1bfbed2c6196fcf1ef90b3514b5` 在 Ubuntu x64 原生工作台用 GTK 选择签名包与 16,387 字节固件，两次均回焦。确认窗显示 `[0x08000000, 0x08008000)`，Esc 后没有派发烧录。提交后 Host 记录独立操作成功，界面显示写入已验证及 USB 已交还。复核归档的 1 MiB Flash、签名包和原始 USB 轨迹，确认两个 16 KiB 扇区擦除、17 帧写入与后续 17 帧独立读回，以及擦除尾部和范围外字节。确认与结果截图随同一候选保留。Linux OpenOCD 和 Windows 的 USB DFU、OpenOCD 桌面流程也通过同候选复验。 [DFU 原始工件](https://github.com/YanChao001/serial-workbench/actions/runs/48623420838/artifacts/16442992786) · [Linux OpenOCD 回归](https://github.com/YanChao001/serial-workbench/actions/runs/48623413419/artifacts/16444636790) · [Windows 烧录回归](https://github.com/YanChao001/serial-workbench/actions/runs/48623423277/artifacts/16444752144) · [交付 PR #352](https://github.com/YanChao001/serial-workbench/pull/352)

CLI 退出后可以继续查询。若受理回包丢失，用原上下文和 UUID 执行 `dfu status --request-id … --request-context-json …` 找回已接纳的操作。实机用独立测试板、备份数据及现有 USB 驱动，分别验证跨两种扇区大小的写入、摘要一致、缺席或换机、写入期间取消及再次枚举。保留操作终态、擦除范围、实际摘要与设备选择器。真实板卡、其他适用平台和市场发行另行登记。

### USB DFU 签名工具平台准入（AUTO-18／XFER-07）

用 `cargo test --locked -p serial-workbench-host --features firmware-e2e --test node_packages signed_usb_dfu_installation_` 核对已验签的 Windows、Linux 单平台和双平台包。两个错版本方向分别在首次安装和升级时拒绝，并检查安装记录修订、执行信任、原签名 ZIP 及已安装文件。用 `cargo test --locked -p serial-workbench-host --features firmware-e2e --example stage_market_release` 核对签名目录收录混合版本包时整理失败，原目录和归档可继续使用。

以旧 Host 在两个隔离配置中分别安装混合包。新 Host 重启后核对旧安装仍可管理，当前平台满足版本的工具允许只读枚举，当前平台版本错误的工具不显示并拒绝直接查询。检查两种混合包在新版的新装或升级路径被拒绝，旧包可正常卸载，同一配置中的其他签名包及其文件保持一致。复验新签发的 0.3.1 双平台参考包，以及原 Windows 签名包的当前权限和缺席设备处理。 [DFU 准入契约](./contracts/node-extension-v0.md#usb-dfu-探测与烧录)

候选 `f2eb4d243acc9709dd1578fd464caa3b3316e1ed` 在 Ubuntu x64 通过 USB DFU 原生预检。`swb.reference.dfu-util` 0.3.1 使用已签名的 Linux `dfu-util` 0.11，通过系统 USB 栈写入隔离设备。原始 USB 记录中，每次完整操作擦除两个 16 KiB 扇区，以各 17 帧完成 16,387 字节写入和独立读回，尾帧为 3 字节。损坏读回被检出，过期的设备选择在写入前被拒。取消时只写入首帧 1,024 字节，另一 Host 的并发请求被拒绝，随后在同一 USB 路径和序列号上成功重试。工件记录签名收据、原始 USB 请求与独立 Flash 断言。 [Linux 原生 USB 工件](https://github.com/YanChao001/serial-workbench/actions/runs/48940305090/artifacts/16602222087)

同候选的 4 项无头浏览器用例通过，覆盖 USB DFU 和 OpenOCD 的非均匀擦除范围、窄窗口确认、停止等待和晚结果。 [USB DFU 用例](../e2e/browser/usb-dfu.spec.ts) · [OpenOCD 用例](../e2e/browser/openocd.spec.ts)

同候选的 Ubuntu x64 原生工作台完成 GTK 归档与固件选择，两次均回焦。按 Esc 退出确认后没有派发。重新确认后，工作台通过 Linux USB 栈枚举隔离设备并完成独立 `usb.dfuFlash`。原始工件包含可独立验签的 0.3.1 Linux 参考包、17 帧写入与 17 帧读回轨迹和 1 MiB Flash 数据。复核了尾部擦除值与相邻范围原值。 [Linux 原生工作台工件](https://github.com/YanChao001/serial-workbench/actions/runs/48940304893/artifacts/16602367373)

同候选的 Windows x64 原生工作台使用独立签名的 `swb.test.firmware-dfu` 0.3.1 测试夹具。归档和固件经过系统文件对话框并回焦。可写接口筛选只保留 alt 0，确认层显示 47 字节固件及 `[0x08000000, 0x08004000)` 擦除范围。进程记录包含写入和独立读回，停止路径在写入后结束且无读回，撤回执行信任后候选消失。 [Windows 工作台工件](https://github.com/YanChao001/serial-workbench/actions/runs/48940304794/artifacts/16602522010)

Windows x64 本机候选 `4bf8191cb17cf4ee2b2e0ea703de5f7b611bcd5c` 通过 2 项签名安装测试、9 项市场整理测试和 7 项 DFU 检查。它和上面的原生候选仅相差测试夹具的版本输出一行。用 0.3.1 双平台归档及原 Windows 0.2.0 签名归档分别运行实际 `dfu-util`，两次均完成只读枚举，并在目标缺席时拒绝派发。双平台包独立验过 Ed25519 签名、全部成员及两份工具摘要，对应归档 `56dc91d822ba9ccd4e3178de813363bd47e68cb88dd8667145d76db39cf4646c`。实物板卡和正式分发继续验收。 [验收汇总](https://github.com/YanChao001/serial-workbench/pull/369)

旧 Host `d577a23b` 在两个隔离配置中安装了版本不一致的签名包，分别将 Windows 和 Linux 的工具版本标为 `0.12`。新版重新打开后，Windows 声明为 `0.11` 的旧包仍可只读枚举，另一包仍可管理，直接查询返回 `UNSUPPORTED_CAPABILITY`。新版拒绝带错版本的新装和升级，安装文件及登记未改变。卸载两份旧包后，逐字节核对了同一配置的其他归档和文件，随后成功安装并用合规双平台包枚举。重启复验收据 SHA-256 为 `c3dda57c15341190fced35440927b81815d4eaee0a78615ed3b92e208b4fbbfe`。 [验收汇总](https://github.com/YanChao001/serial-workbench/pull/369)

### Windows 工作台 USB DFU（AUTO-18／XFER-07）

从工作区菜单打开「文件传输」，切换「固件」中的 USB DFU。保持串口关闭。选择已启用的签名配方，扫描并明确选择设备，再通过系统文件选择器登记 raw BIN。确认层核对设备路径和序列号、固件字节和整扇区擦除范围。按 Esc 退回，焦点回到确认按钮。设备进度和停止在原工具中显示。读回校验通过后检查设备仍处于 DFU 模式。

```sh
pnpm build:web
pnpm exec playwright test e2e/browser/usb-dfu.spec.ts e2e/browser/firmware.spec.ts
cargo test --locked -p serial-workbench-host --lib transmission::usb_dfu
```

无头验收覆盖宽窗英文浅色和窄窗中文深色，确认 65,537 字节跨非均匀扇区时的完整擦除范围，验证首次扫描打不开驱动、选择配方后的晚结果、取消确认焦点、丢失受理回包以及等待实际取消。原生验收复用 `windows-firmware` 流程，使用独立的签名 USB DFU 夹具。Host 同时收到内部 Flash 和只读 OTP 描述，工作台只显示可写接口。取证文件为 `native-usb-dfu-workbench.json`，包括确定的擦除范围、写入及独立读回进程顺序、取消后未读回和撤权后不可选。候选与收据见[交付 PR #177](https://github.com/YanChao001/serial-workbench/pull/177)。物理测试板按 [DFU 烧录专项](#windows-usb-dfu-烧录与独立读回auto-18xfer-07) 另验。

### Windows 工作台 OpenOCD（AUTO-18／XFER-07）

从工作区菜单打开「文件传输」，进入「固件 → OpenOCD」。保持串口关闭，选择已启用且受信的可写配方，扫描并选择一支探针。读取芯片后核对 IDCODE、UID 和容量，选择原始 BIN。确认层应显示探针序列号、USB 位置、芯片身份、固件字节数及覆盖文件的整扇区范围。按 Esc 关闭时，焦点回到「确认烧录」且没有提交。启动后在同一工具观察进度、取消和读回回执。

```sh
pnpm build:web
pnpm exec playwright test e2e/browser/openocd.spec.ts e2e/browser/usb-dfu.spec.ts e2e/browser/firmware.spec.ts
cargo test --locked -p serial-workbench-host --lib transmission::openocd
```

无头场景覆盖宽窗英文浅色及窄窗中文深色。65,537 字节跨非均匀扇区时，核对对齐及未保护起点、完整擦除边界、歧义探针、重扫后的晚读数、确认焦点、丢失受理回包及等待实际取消。Host 专项用签名包复验执行信任、启用状态、旧只读档案、撤权和本机控制。原生桌面回执与实板擦写是独立证据。 [固定固件写入验收](#windows-openocd-固定固件写入auto-18xfer-07)

原生取证使用隔离 Windows CI 的 `windows-firmware` 目标。该流程编译专用验收 Host，生成临时签名 OpenOCD 包，运行真实桌面与系统文件选择器。固定探针由验收夹具提供，Host 走生产的配方筛选、身份复核、权限、设备预留、擦写、读回和取消路径。核对 `native-openocd-workbench.json` 的签名包与输入摘要、精确擦除范围、系统文件选择器焦点、不同写入和读回进程、取消后缺少读回，以及撤权后列表为空。截图与 JSON 随同一候选的原生测试产物保留。 [单目标预检](./testing.md#持续集成)

候选 `ffa5bc28c7c8ba244837adfe3a675a4b0ff85ce6` 的 Windows 原生套件三项通过。OpenOCD 收据记录 65,537 字节的输入、`[0x08010000, 0x08040000)`、写入 PID 1308、读回 PID 4328，以及取消后仅到写入阶段。复核系统文件选择器归还焦点、读回 SHA-256 与输入一致及撤权后列表为空。该候选使用签名模拟工具和固定探针记录。 [原生预检 #46826410528](https://github.com/YanChao001/serial-workbench/actions/runs/46826410528) · [原生收据与截图](https://github.com/YanChao001/serial-workbench/actions/runs/46826410528/artifacts/15578610662)

### Windows OpenOCD 探针发现（AUTO-18／XFER-07）

使用官方 `openocd-v0.12.0-i686-w64-mingw32.tar.gz`。归档 SHA-256 为 `d7168545a6d5df4772b6090d470650f3eb8c9732dbd19b1f9027824c7f4a6fa3`。将打包器列出的文件按相对位置放入 `SWB_OPENOCD_INPUT`，其中 `input/` 对应官方归档的发布目录。其余文件来自列明版本的上游源码许可。打包器逐项验证字节数及摘要。验收使用临时 32 字节测试签名种子，签名后保留来源批准及归档摘要 JSON。 [官方归档](https://github.com/openocd-org/openocd/releases/tag/v0.12.0) · [上游 Windows 构建](https://github.com/openocd-org/openocd/blob/v0.12.0/.github/workflows/snapshot.yml) · [打包输入清单](../crates/host/examples/sign_reference_openocd.rs) · [参考包](../packages/plugin-sdk/examples/reference-openocd/manifest.json)

```powershell
pnpm exec esbuild packages/plugin-sdk/examples/reference-openocd/main.ts --bundle --platform=node --format=esm --target=node26 --outfile=.cache/openocd-0.12.0/probe.mjs
cargo run --locked --quiet -p serial-workbench-host --example sign_reference_openocd -- .cache/openocd-0.12.0/probe.mjs <测试种子> <新归档> acceptance-openocd test-key
cargo test --locked -p serial-workbench-host --lib transmission::openocd
cargo test --locked -p serial-workbench-host --lib official_openocd_requires_signed_runtime_and_current_local_control -- --ignored --test-threads=1 --nocapture
```

专项目录使用 `SWB_SIGNED_OPENOCD_ARCHIVE` 和 `SWB_SIGNED_OPENOCD_RECEIPT` 指向已签归档和签名 JSON。测试通过普通 Host 查询核对当前信任、版本、DLL 暂存、非本机控制调用、过期 revision、未知探测及来源撤销。固定数据覆盖复合接口、没有唯一序列号、属性不可取及序列号或位置重复。无探针时，官方程序应通过版本校验，Host 返回空列表。

本机可用 `serial-workbench-cli --profile <绝对目录> openocd adapters --params-json <参数文件> --json` 复核。在该 profile 批准签名来源，安装、确认执行信任并启用参考包。参数按 `OpenOcdAdaptersParams` 填入已安装包 ID、实际安装 revision、归档摘要、工具 `openocd` 和探测 `swb.reference.openocd.stlink-v2-1`。实物验收接入 ST-LINK/V2.1（`0483:374b`），对照 Windows 设备属性及探针实物记录，拔插验证候选变化，记录 USB 位置及序列号。读取芯片 ID、Flash 几何、写入、独立读回和公开签名分发各需对应证据。 [ST-LINK 上游配置](https://github.com/openocd-org/openocd/blob/v0.12.0/tcl/interface/stlink.cfg) · [Windows USB 实例 ID](https://learn.microsoft.com/windows-hardware/drivers/install/device-instance-ids)

### Windows OpenOCD 芯片与 Flash 复核（AUTO-18／XFER-07）

按探针发现专项组装签名参考包 0.2.0。使用实际官方程序验证配置到达 `SWB_CONFIG_READY`，测试在 `init` 前退出。用签名包的本机 Host 入口复验普通客户端拒绝、安装 revision 冲突、选定探针缺席及来源撤销。固定输入覆盖 512 KiB 和 1 MiB 扇区几何、保护位、错误芯片或容量、重复与缺失读数。竞争相同探针应返回忙，工具退出后的候选位置改变应丢弃观察。

实物使用具备有效 USB 唯一序列号的 ST-LINK/V2.1 和 STM32F40x/F41x 对应档案。先查询 `openocd adapters`，确认只连接一支匹配探针。再写入 `OpenOcdTargetParams` JSON，并运行 `serial-workbench-cli --profile <绝对目录> openocd target --params-json <参数> --json`。参数中 `probe` 是原扫描参数，`adapter` 是用户选定的原样扫描对象。复核芯片 ID、96 位 UID、Flash 容量、各扇区位置和已有保护状态。可用 USB 拔插、不同容量的板和双探针复验拒绝路径。记录调试连接期间设备状态及工具退出，区分配置探测、连接和有效芯片读数。 [STM32F407/F417 芯片文档](https://www.st.com/en/microcontrollers-microprocessors/stm32f407-417/documentation.html)

### Windows OpenOCD 固定固件写入（AUTO-18／XFER-07）

使用带 `enableFlash: true` 的签名目标档案、具备唯一序列号的 ST-LINK/V2.1 和允许擦写的 STM32F40x/F41x 板卡。参考包 0.3.0 对应 1 MiB Flash。只读档案仍可复核目标。确认板卡可暂停、选择的扇区内容可覆盖，并提前保存板卡可恢复状态。

1. 用 `openocd target` 获取当前芯片的探针、IDCODE、UID 和扇区。用 `openocd register --firmware <绝对路径>` 从同一 Host 注册原始 BIN。保留文件引用和字节数。
2. 按 `OpenOcdFlashParams` 填写参数。沿用 `OpenOcdTargetParams` 与实际 IDCODE、UID。起始地址必须是扇区起点，`confirmedByteLength` 用固件字节数，`confirmedEraseEnd` 用覆盖固件的最后一个扇区的排他结束地址。
3. 用 `openocd flash --params-json <参数>` 接纳操作，再用 `openocd status <operationId>` 等待终态。可用 `openocd context --out <新文件>` 和显式请求 ID 保存可恢复的查询上下文。取消使用 `openocd cancel <operationId>`，随后继续查终态和回执。
4. 成功回执应包含 `writeCompleted`、独立读回 SHA-256、`writeVerified` 和 `deviceRevalidated`。核对两次工具退出、芯片身份、确认区间和相邻未选择扇区。操作不会自动复位或启动芯片。中断或失败后复核设备、被擦写区间和回执，再决定恢复动作。

软件验证用 `cargo test --locked -p serial-workbench-host --lib transmission::openocd`。指定的签名工具测试会在未初始化硬件的情况下验证 Flash bank 配置和 Tcl 检查分支。签名工具执行、模拟读回与真板读回分别登记证据。 [OpenOCD Flash 命令](https://openocd.org/doc-release/html/Flash-Commands.html)

### OpenOCD 写入前版本探测（AUTO-18／XFER-07）

用 `cargo test --locked -p serial-workbench-host --lib signed_fixture_writes_then_reads_back_with_a_second_process -- --nocapture` 复验直接写入。签名工具清单保持 `0.12.0`，隔离程序先报告 `0.12.1`。核对只有 `--version` 进程、工作目录未暂存固件、写入未派发且无回执，独立对端的模拟 Flash 原样保留。恢复正确版本后检查先探测，再由不同进程写入和独立读回，并复验损坏读回。

候选 `d53dd4b08da4b6ea275a2154742469d2d35b73fb` 在 Windows x64 通过 11 项 OpenOCD 检查，包含上面的错版本回归。官方 0.12.0 归档及五个 DLL 通过已签安装、版本探测和无设备的固定 Tcl 检查。其 Ed25519 签名和 26 个签名成员均经独立复核，归档 SHA-256 为 `f6d2888c1a0cd29126c3df06d885193742a8255af95322b018d4f3a07e9e863a`。同候选通过 4 项无头 OpenOCD 和 USB DFU 用例，覆盖确认范围、窄窗中止和丢弃晚结果。 [交付 PR #371](https://github.com/YanChao001/serial-workbench/pull/371)

同候选在 Ubuntu x64 从固定源码两次构建出字节一致的 0.12.0 程序，并完成签名 ST-LINK/V2.1 原生 USB 专项。隔离对端记录一次 `[0x08000000, 0x08004000)` 擦除、129 次写入请求和 2 次独立读回请求，核对 257 字节固件、擦除余量和相邻范围。身份不符在擦写前被拒，损坏读回被检出。取消时只写入首个 2 字节，并发 Host 未能预约，随后同一探针成功重试。原始 USB 日志记录的是设备请求，版本输出保存在构建收据。 [Linux USB 工件](https://github.com/YanChao001/serial-workbench/actions/runs/48944778167/artifacts/16604054589)

同候选的 Ubuntu x64 原生工作台用 GTK 选择签名包与固件，两次均回焦，按 Esc 关闭确认时没有派发。重新确认后完成独立烧录操作。原始工件中的 0.4.1 签名包及 13 个成员独立验签和验摘要通过，工具为同一固定 ELF。核对了完整 1 MiB 模拟 Flash、257 字节固件、擦除余量及相邻原值。 [Linux 原生工作台工件](https://github.com/YanChao001/serial-workbench/actions/runs/48944778002/artifacts/16603953773)

同候选在 Windows x64 原生工作台以签名 `swb.test.firmware-openocd` 0.4.1 夹具运行 65,537 字节写入。成功轨迹依次记录版本探测、芯片复核、写入前版本探测、写入及独立读回，进程各自独立。取消场景在写入阶段结束，撤权后候选清空。系统选择器回焦、擦除范围和读回摘要均通过。 [Windows 原生工作台工件](https://github.com/YanChao001/serial-workbench/actions/runs/48944777807/artifacts/16603344711)

### Linux OpenOCD 探测与写入读回（AUTO-18／XFER-07）

Ubuntu 22.04 x64 构建候选 `eb5ed4bf08ab5e1ee0ff403d3fcf58540d293f10` 以固定 0.12.0 源码在两个不同目录构建。两个 ELF 逐字节一致，长度 3,679,512 字节，运行时依赖 libc 和系统 libusb。签名参考脚本核对该产物的长度与 SHA-256，并保留 OpenOCD 与随附 JimTcl 的许可。 [构建收据](https://github.com/YanChao001/serial-workbench/actions/runs/48591886169/artifacts/16427895182) · [签名输入](../packages/plugin-sdk/examples/reference-openocd/build-inputs.json)

候选 `58622a6e00fb7f8991b00f2e354049976f6ddf23` 通过 Windows 的 10 项 OpenOCD 与 6 项 DFU 回归、Linux DFU 的写入、损坏读回与取消，以及四项无头工作台交互。原版 Windows 上游材料通过新的单平台签名流程。工作台保留校验结论与探针复核状态，任务回执保留完整摘要。 [Windows 回归](https://github.com/YanChao001/serial-workbench/actions/runs/48593551032/artifacts/16427559903) · [Linux DFU 回归](https://github.com/YanChao001/serial-workbench/actions/runs/48593570353/artifacts/16429380516) · [交付 PR #349](https://github.com/YanChao001/serial-workbench/pull/349)

`runtime_preflight_suite=linux-openocd` 定向预检用隔离 USB 总线上的 ST-LINK/V2.1 对端运行签名工具。Host IPC 覆盖映射到 USB 拓扑的探针发现、芯片身份复核、确认范围、实际写入、独立读回、读回损坏和取消后的重新预约。对端记录收到的范围，并保留独立 Flash 映像供验收比对。实物板卡和正式分发另行取证。 [预检脚本](../scripts/ci-linux-openocd.sh) · [ST-Link 对端](../crates/host/tests/support/dummy_usb_stlink.c) · [Host 用例](../crates/host/tests/support/openocd_peer.rs)

候选 `29b7a08d30b58875dedf410d3b61990010ece2e2` 在 Ubuntu x64 通过五项探针与目标校验及三个隔离 USB 场景。成功场景写入并独立读回 257 字节，核对 16 KiB 擦除范围和相邻 Flash；错误芯片在擦除前被拒绝，故意损坏读回触发 `TOOL_WRITE_UNVERIFIED`。取消场景在首个 2 字节写入后暂停，第二个 Host 收到 `DEVICE_BUSY`，取消后原 Host 重新提交并完成读回。验收工件包含候选提交、签名包摘要、三个场景的 Flash 映像和 USB 操作轨迹。 [Linux USB 验收工件](https://github.com/YanChao001/serial-workbench/actions/runs/48598029085/artifacts/16428919448)

候选 `089e74577c0e2c6a25ed117afd4d09203e22d103` 通过 Linux 与 Windows 原生工作台复验。Linux 在隔离 X11 桌面用 GTK 选择签名包和 257 字节固件，分别核对回焦。确认窗初始焦点为取消，Esc 关闭时 Host 没有新增烧录操作。提交后工作台显示写入已验证，Host 发布唯一成功终态。下载的 1 MiB Flash 工件与签名收据独立核对通过，USB 轨迹覆盖 16 KiB 擦除与 257 字节写入，两次独立读请求共取回 257 字节，擦除范围外字节保持初值。Windows 同候选通过 65,537 字节写入、独立读回和中途取消，并核对独立的写入和读回进程及工作台回焦。两平台在确认窗稳定后保留截图。 [Linux 原生工件](https://github.com/YanChao001/serial-workbench/actions/runs/48617463694/artifacts/16439504200) · [Windows 原生工件](https://github.com/YanChao001/serial-workbench/actions/runs/48617455164/artifacts/16439152717) · [交付 PR #351](https://github.com/YanChao001/serial-workbench/pull/351)

候选 `094ce1a13cc3f145bfb69137e33cffc9d02a8dca` 使用锁定的 Ubuntu GCC `11.4.0-1ubuntu1~22.04.4` 在两个独立目录重建。ELF 长度 3,679,512，摘要为 `ecd3f07f7eca787bf1a184e2cfcbe9e496ed59e2a14cf5a9003ac4e493c08836`。签发的 OpenOCD 扩展版本为 0.4.1，封存映像通过实际 Host 的 ST-LINK 探测、写入和读回、读回损坏、取消及重新预约。 [OpenOCD 原始工件](https://github.com/YanChao001/serial-workbench/actions/runs/48933495329/artifacts/16599736487) · [签发输入](../packages/plugin-sdk/examples/reference-openocd/build-inputs.json)

同一候选的隔离 X11 工作台通过两次真实 GTK 选择、回焦和 Esc 取消确认。实际提交后，Host 在没有串口会话的情况下只结算一次成功。对端轨迹和独立 1 MiB Flash 复核了 257 字节写入和读回、16 KiB 擦除范围及邻区初值。桌面加载的 0.4.1 签名包内 ELF 与新锁一致。 [Linux 原生工作台工件](https://github.com/YanChao001/serial-workbench/actions/runs/48933640563/artifacts/16598578674)

### Host 数据库提交中断恢复（SESS-06）

在隔离 profile 中启动独立 SQLite 写入进程。用小页缓存将未提交修改写入主库，强制结束并回收进程，从只读连接得到 `SQLITE_READONLY_ROLLBACK` 后，再启动实际 Host。验证已提交的 v1、v2 文档、Host 身份和原数据恢复，v2 串口预约仍保留，原回滚日志由 SQLite 清理。用同组操作恢复测试核对未知回执和旧请求去重。 [实际子进程用例](../crates/host/src/storage/hot_rollback_tests.rs) · [复验入口](./testing.md#持续集成)

未来格式用例保留真实热日志，另外将主库头改成已支持版本，模拟中断发生在版本页已写出时。Host 以回滚后的已提交版本为准。未来数据库、Host 身份不匹配、外部超级日志引用、零页主库旁的日志和 WAL 边车分别验证拒绝及原件逐字节保留。 [SQLite 回滚错误](https://www.sqlite.org/rescode.html#readonly_rollback)

候选 `8a98394b66b92e4780542b9a891c0107406226b7` 的 Windows x64、Linux x64、macOS Intel 与 Apple Silicon 均实际运行并通过 6 项启动恢复和 17 项操作恢复用例。四份工件均含同一检出提交、目标三元组、v1/v2 已提交状态恢复和未来格式原件逐字节保留的日志。 [Windows x64](https://github.com/YanChao001/serial-workbench/actions/runs/48638272478/artifacts/16453306647) · [Linux x64](https://github.com/YanChao001/serial-workbench/actions/runs/48638272478/artifacts/16452906482) · [macOS Intel](https://github.com/YanChao001/serial-workbench/actions/runs/48638272478/artifacts/16453056979) · [Apple Silicon](https://github.com/YanChao001/serial-workbench/actions/runs/48638272478/artifacts/16451942614) · [交付 PR #355](https://github.com/YanChao001/serial-workbench/pull/355)

同一候选通过 Linux 原生 tty0tty 回归。再次确认 Host 与监护失联后旧请求未重发、受保护目标收到零字节，另一个端口能正常传输。AVRDUDE、esptool 和 BOSSA 的写入、独立读回及取消交还也通过。 [Linux 串口原始工件](https://github.com/YanChao001/serial-workbench/actions/runs/48639561890/artifacts/16451479187)

### Linux 烧录失联后的串口隔离（AUTO-18／XFER-07）

以 Linux x64 的 `linux-tty0tty` 定向预检运行同一 profile 的真实 Host IPC 场景。签名探针通过私有 Unix socket 报告身份，随后停在第一次打开目标串口之前。验收进程确认旧 Host 已停止，强制结束实际监护及 Host，核对探针仍在运行。新 Host 的实例代次递增，重新枚举得到新的目录标识。查询旧操作得到 `Unknown`，旧请求被拒绝且签名工具未再次启动。提交目标的普通连接，预期 `TOOL_EXIT_UNCONFIRMED` 且独立对端无新增字节。随后连接不同可靠身份的 `/dev/tnt2`，通过 `/dev/tnt3` 核对实际收发。 [崩溃用例](../crates/host/tests/tool_handoff.rs) · [预检脚本](../scripts/ci-tty0tty.sh)

同一套件保留签名工具正常交还、失败和取消的实际串口验收。SQLite 回归在不同 Store 实例重开，核对同一启动身份或未知身份时保留预约、有可信新启动身份时清理、损坏记录保护，以及活跃预约期间的旧格式保护。真实系统重启和板卡继续取证。 [持久预约测试](../crates/host/src/storage/serial_tool_guards.rs)

候选 `e50b95d9e9bc2798324c10da75f4d5072f562d40` 在 Ubuntu 22.04 x64 通过预约已提交后的双故障验收。日志确认旧操作保持未知、原样重发被拒、目标对端收到零字节，而不同端点的独立对端收到 3 字节。同候选通过签名夹具及 AVRDUDE、esptool、BOSSA 的正常交还、失败或取消回归。 [Linux 原始工件](https://github.com/YanChao001/serial-workbench/actions/runs/48632703505/artifacts/16450241993) · [交付 PR #354](https://github.com/YanChao001/serial-workbench/pull/354)

Windows x64 同一候选通过 Host IPC、烧录配方、DFU 和 OpenOCD 的定向回归。 [Windows 原始工件](https://github.com/YanChao001/serial-workbench/actions/runs/48632692552/artifacts/16451016894)

本用例的故障断点在预约提交之后。SQLite 事务在提交中断、回滚日志尚待处理时，按独立启动场景复验。 [Host 数据库提交中断恢复](#host-数据库提交中断恢复sess-06)

### macOS 受控烧录进程前置验收（AUTO-18／XFER-07）

在 GitHub 托管的 Apple Silicon 和 Intel macOS 上分别运行 `macos-tool-owner`。使用普通用户运行独立 C 夹具。先确认普通探针能创建并回收直接子进程，再仅为受限探针设置 `RLIMIT_NPROC` 软硬上限为零。要求 `fork`、`vfork`、`posix_spawn` 返回 `EAGAIN`，普通用户提高硬上限返回 `EPERM`。最终核对协调进程的上限保持原值。 [运行方式](./testing.md#持续集成) · [工具探针](../crates/host/tests/support/macos_tool_owner_probe.c)

独立监护进程用私有管道接收取消或 Host 断开，按直接子进程的 PID 回收并发布退出状态。自然退出场景先让工具输出伪终态并保持运行，核对监护进程尚未发布收据，然后允许工具以状态 23 退出。取消、超时和 Host 替身实际被 `SIGKILL` 三种场景均须观察到同一直接子进程被 `SIGKILL` 并由 `waitpid` 回收。工件保留源码提交、系统版本、编译器、两份原生 Mach-O 的架构及每个场景的结果。 [监护夹具](../crates/host/tests/support/macos_tool_owner_preflight.c) · [预检入口](../scripts/ci-macos-tool-owner.sh)

Intel macOS 15.7.9 在 `9d89bdf9c8a88f46fac8b820f886825e43814348` 通过。Apple Silicon macOS 26.7.3 在 `58fb85781aa1d0059d28c4d6fbf5d0e7c23fa131` 通过。备用运行只调整 CI 的 runner 和并发分组，编译及执行脚本与探针源码一致。两个工件均核对了原生架构、子进程创建限制及四种进程回收结果。 [Intel 工件](https://github.com/YanChao001/serial-workbench/actions/runs/48627639670/artifacts/16444659315) · [Apple Silicon 工件](https://github.com/YanChao001/serial-workbench/actions/runs/48629285662/artifacts/16445679274)

这份证据适用于固定探针的直接子进程限制和回收。正式 Host 接入前还需验证签名映像身份、监护进程意外退出及 Host 重启后的设备隔离。最低支持系统 macOS 14、原生烧录、实物板卡和正式分发分别验收。

### macOS 签名串口配方（AUTO-18／XFER-07）

在独立托管环境用普通用户为 Apple Silicon 和 Intel 分别运行 `macos-signed-serial` 专项。实际 Host 安装、信任并启用签名夹具包，通过串口配方写入由独立端持有的原生 PTY。核对固件字节、子进程限制、取消后的工具退出与串口交还。另核对未强化 Mach-O 交接拒绝时原会话仍可发送，以及内核签名身份不匹配时工具代码未运行。Host 在工具运行期间意外退出后，同一个 profile 重启须保留原串口预约和未知终态，另一条端点仍可传输。开机 UUID、活动预约数据库格式及回滚恢复另用 Host 单元测试复验。 [专项运行方式](./testing.md#持续集成)

候选 `b7ab4320` 已在 Intel macOS 15.8.3 和 Apple Silicon macOS 15.8.2 通过。Apple Silicon macOS 26.7.3 的 `118a1a61` 复验使用同一产品源码，CI 临时选择对应执行器。三组实际交接均核对 8 字节写入和读回，确认工具不能创建子进程，取消及 Host 意外退出后均完成回收。重启后原设备仍受预约保护，另一条端点传输 3 字节。每组另通过 17 项签名解析、开机 UUID、预约表和 SQLite 回滚恢复检查。 [Intel 原生收据](https://github.com/YanChao001/serial-workbench/actions/runs/48656217121/artifacts/16460156899) · [Apple Silicon macOS 15 收据](https://github.com/YanChao001/serial-workbench/actions/runs/48656230727/artifacts/16472687222) · [Apple Silicon macOS 26 收据](https://github.com/YanChao001/serial-workbench/actions/runs/48683205314/artifacts/16473896443)

macOS 26 的前一轮发现签名预留区残留旧页哈希，已按 SuperBlob 声明长度修复误拒。回归覆盖非零尾部、越界索引和跨界子结构。原始诊断保留原生编译器、加载命令、签名信息和测试映像。 [诊断产物](https://github.com/YanChao001/serial-workbench/actions/runs/48655455397/artifacts/16459663526) · [XNU 签名边界](https://github.com/apple-oss-distributions/xnu/blob/xnu-12377.121.6/bsd/kern/ubc_subr.c)

正式工具包、最低支持系统、真实板卡烧录和发行仍需各自验收。

固件格式变更候选 `563d8c792edb13134b0b9cb71ac78fc35198ee9c` 在两种架构各通过 17 项 Host 检查及 3 项签名串口原生 PTY 用例。实际核对 8 字节写入、独占归还、取消、内核映像拒绝及 Host 意外退出后的预约隔离。Windows 验收候选 `97ebf123` 在此基础上只迁移 Windows 专用测试的夹具调用。 [Apple Silicon 原生工件](https://github.com/YanChao001/serial-workbench/actions/runs/48936112182/artifacts/16600422284) · [Intel 原生工件](https://github.com/YanChao001/serial-workbench/actions/runs/48936114704/artifacts/16600958034)

### macOS AVRDUDE 签名参考包（AUTO-18／XFER-07）

在普通用户的托管 macOS 环境为 Apple Silicon 和 Intel 分别运行 `macos-avrdude` 专项。从固定 AVRDUDE 8.2 提交构建工具，校验源码和许可证摘要，使用 Xcode 16.4、系统动态库及强化运行时签名。两处独立构建目录的可执行文件、配置和构建摘要须完全一致，最终签名包只接收已登记的产物摘要。 [固定构建输入](../packages/plugin-sdk/examples/reference-avrdude/build-inputs.json) · [构建脚本](../packages/plugin-sdk/examples/reference-avrdude/build-macos.mjs)

安装并信任该签名包，经实际 Host 和原生 PTY 执行 Uno／Optiboot 配方。独立对端核对两页共 256 字节、读回损坏和第二页确认前取消。比较已写页、保留区、进度及回执，再验证同一会话的新代次可发送。收据保存在 `artifacts/runtime-preflight/macos-avrdude/`，含候选与系统版本、工具链、两轮构建、签名包及 Host 用例日志。最低支持系统、真实 Uno 板卡和正式分发继续验收。

2026-12-11，候选 `7e428edf` 在 Apple Silicon macOS 15.8.3 和 Intel macOS 15.7.9 各通过三项实际工具用例。两处构建的产物逐字节相同。成功和损坏场景各写入 256 字节，取消场景只提交第一页的 128 字节，三个场景均交还原串口并完成后续发送。 [Apple Silicon 收据](https://github.com/YanChao001/serial-workbench/actions/runs/48689239586/artifacts/16476034783) · [Intel 收据](https://github.com/YanChao001/serial-workbench/actions/runs/48689244467/artifacts/16476433685) · [交付 PR #357](https://github.com/YanChao001/serial-workbench/pull/357)

同一候选还通过两架构的签名串口监护回归，涵盖错误映像拒绝、取消回收、设备交还、Host 异常退出后的隔离、预约与数据库恢复。 [Apple Silicon 回归](https://github.com/YanChao001/serial-workbench/actions/runs/48690147424) · [Intel 回归](https://github.com/YanChao001/serial-workbench/actions/runs/48690153998)

### macOS BOSSA 签名参考包（AUTO-18／XFER-07）

在普通用户的托管 macOS 环境为 Apple Silicon 和 Intel 分别运行 `macos-bossac` 专项。沿用 Windows、Linux 的固定 BOSSA 提交，由 Xcode 16.4 编译 POSIX 串口与 macOS 端口枚举实现。构建器核对源码、许可证、目标架构、系统动态库及强化签名，并比较两处独立目录的产物。签名包只接收已固定摘要的本机工具。 [固定输入](../packages/plugin-sdk/examples/reference-bossac/build-inputs.json) · [构建脚本](../packages/plugin-sdk/examples/reference-bossac/build.mjs) · [共用签名检查](../scripts/macos-tool-build.mjs)

专项经实际 Host 安装、信任并启用签名参考包，复用 Linux 的独立 SAM-BA 对端，在原生 PTY 上执行 Due 配方。测试构建仅向目标 PTY 登记固定 Due 测试身份，仍核对两个端点的实际节点及归属。成功场景拒绝不足 512 KiB 的擦除确认后继续用原会话发送，再核对两片擦除、377 字节固件、末页 135 字节填充、两页读回与启动请求。另覆盖读回损坏和第二页确认前取消，三种终态均须交还原会话并用新代次发送。 [原生 Host 用例](../crates/host/tests/support/macos_serial_peer.rs) · [SAM-BA 对端](../crates/host/tests/support/sam_ba_peer.rs)

收据保存在 `artifacts/runtime-preflight/macos-bossac/`，包含候选与系统版本、工具链、两轮构建、Mach-O 签名、签名归档、路径拒绝检查、Clippy 和三个 Host 用例。共用签名步骤与交接测试的改动同时复验两架构 AVRDUDE。最低支持系统、真实 Due 的 USB 桥复位、重新枚举、烧录后启动、原生工作台操作和正式市场分发继续验收。

2026-12-11，候选 `6673f505` 在 Apple Silicon macOS 15.8.2 和 Intel macOS 15.8.3 各通过三个实际工具用例、路径检查及 Host tests/examples 严格 Clippy。两处独立构建产物逐字节一致。成功与损坏场景各写入 377 字节，取消时只提交第一页的 256 字节。成功场景还核对了末页的 135 字节填充，两种失败都没有启动请求。三个场景交还同一会话后均发送 3 字节。 [Apple Silicon 收据](https://github.com/YanChao001/serial-workbench/actions/runs/48696235787/artifacts/16478648177) · [Intel 收据](https://github.com/YanChao001/serial-workbench/actions/runs/48696243256/artifacts/16479377256) · [交付 PR #358](https://github.com/YanChao001/serial-workbench/pull/358)

首轮严格 Clippy 在实际写入前检出 Mac 专属写法及共享辅助函数的作用域问题。修正后沿用原有断言通过复验，未放宽告警。 [首轮诊断](https://github.com/YanChao001/serial-workbench/actions/runs/48693981210/artifacts/16478383627) · [辅助函数诊断](https://github.com/YanChao001/serial-workbench/actions/runs/48695334202/artifacts/16480020021)

同一候选在两架构各通过三项 AVRDUDE 实际工具用例，以及三项通用签名串口用例。每架构另通过 17 项签名解析、开机 UUID、预约与数据库回滚恢复检查，核对错误内核身份时工具没有运行、Host 意外退出后回收工具，以及重启后原目标保持隔离、无关端点仍可发送。 [AVRDUDE Apple Silicon 回归](https://github.com/YanChao001/serial-workbench/actions/runs/48697442839/artifacts/16480690043) · [AVRDUDE Intel 回归](https://github.com/YanChao001/serial-workbench/actions/runs/48697454921/artifacts/16480356580) · [监护 Apple Silicon 回归](https://github.com/YanChao001/serial-workbench/actions/runs/48697449136/artifacts/16479233542) · [监护 Intel 回归](https://github.com/YanChao001/serial-workbench/actions/runs/48697460634/artifacts/16479088304)

### 工作台烧录配方发现与确认（AUTO-18／XFER-07）

交付候选通过 Windows 隔离 Host 4 项、无头 Chromium 8 项及相关 Vitest 1,228 项。 [交付 PR #171](https://github.com/YanChao001/serial-workbench/pull/171)

无头 Chromium 使用两种配方摘要模拟桌面命令，从实际文件传输菜单进入烧录页签。核对宽窗英文的范围确认与验证回执，窄窗中文的长文件名、取消和串口交还。核对未对齐的偏移禁用提交、确认层初始焦点为取消，以及关闭面板或丢失接纳回执后仍用原请求 ID 查询终态。测试截图位于 `artifacts/browser-firmware-recipes-final`。

```sh
pnpm test:ui e2e/browser/firmware.spec.ts e2e/browser/device-files.spec.ts --output=artifacts/browser-firmware-recipes-final
cargo test --locked -p serial-workbench-host --lib tool_handoff -- --test-threads=1
```

隔离 Windows Host 使用实际签名安装和模拟独占串口。核对本机控制可查配方、普通客户端和旧会话代次不可查询、停用或来源撤销后配方消失。观察烧录、取消及交还回执时绑定原请求与会话代次。原生生命周期专项另用同一版桌面及 Host，真实选择本地安装包及固件文件，并记录两个独立来源的签名指纹。

通过隔离 Windows CI 的 `windows-firmware` 目标运行 `pnpm e2e:build --firmware-fixture` 与 `pnpm test:e2e --interactive --skip-build --firmware`。核对两个签名包的安装、启用、回显进度、失败或取消后的端口交还、同源升级、停用、撤销及卸载。工具夹具读取确切固件字节并尝试独占同一个模拟设备句柄。每次交还后从原工作台写入并核对回显。安装恢复占用接纳名额时，按同一安装摘要和未派发的忙回执限时复查。共享 Node 仍持有待卸载包的代码时，检查已派发的忙回执并保留已安装快照，然后使用同一个 Host 二进制与隔离配置重启，确认旧进程退出和新代次，再复验卸载。产物保存签名来源和输入摘要、`native-firmware-lifecycle.json`、Host 日志及原生窗口截图。真实板卡、正式工具包和公开市场仍按各自交付范围验收。 [原生预检](./testing.md#持续集成)

Windows x64 原生专项在候选 `f5b0b478` 上通过。两个独立签名的工具分别解析十六进制地址和百分比。原生工作台经过确认、校验通过、工具退出失败和 42% 时取消，工具分别核对 8 字节输入，三次交还后各收发一次。同源升级保留启用和信任，停用与撤销分别移除对应配方，两包最终卸载。同一 Host 实例完成全场景。收据记录未派发的暂时忙、两次卸载操作 ID、桌面和 Host 摘要及来源公钥指纹。 [原生专项产物](https://github.com/YanChao001/serial-workbench/actions/runs/46731795184/artifacts/15532784665) · [交付 PR #172](https://github.com/YanChao001/serial-workbench/pull/172)

取消回执回归用 `pnpm exec vitest run src/features/workbench/use-firmware-task.test.tsx src/pages/overview.test.tsx`，共通过 64 项。用可控返回顺序核对取消时立即采用已完成回执，以及轮询先收到终态时忽略晚到的取消异常。用 `pnpm test:ui e2e/browser/firmware.spec.ts e2e/browser/usb-dfu.spec.ts e2e/browser/openocd.spec.ts` 通过 7 项 Chromium 工作台验收，覆盖收据丢失恢复、取消等待和设备交还的界面反馈。本次使用模拟 Host 回执，实机和正式分发仍按各专项验收。 [交付 PR #257](https://github.com/YanChao001/serial-workbench/pull/257)

配方发现和交接的系统范围通过 `host-ipc` 专项核对。安装、启用并信任一份目标匹配的签名夹具后，支持受监督执行的平台应返回对应配方摘要。其余平台返回同一安装修订的空列表。通过真实 IPC 核对本机控制客户端可查询配方，普通客户端无权查询或交接，缺少执行者的平台在接纳操作前报告能力不可用。每次拒绝后用原会话代次继续发送并核对字节回执。这个专项覆盖平台能力与权限边界，实际工具和板卡沿用上面的生命周期验收。 [预检入口](./testing.md#持续集成)

候选 `24ba5ac0` 在 Windows 本机用隔离 profile 和模拟独占端口执行 `cargo test --locked -p serial-workbench-host --lib transmission::tool_handoff_sim_tests:: -- --test-threads=1`，两项通过。复验签名配方执行和校验、取消、真实终态记录、原串口交还及重连权限撤销。日志保存在 `.cache/serial-tool-platform-gate-20261209-131611/windows-signed-lifecycle.log`，SHA-256 为 `b0439578323a29f65b735539f38307193f5860eabc31d9745168d84dca35412a`。 [交付 PR #341](https://github.com/YanChao001/serial-workbench/pull/341)

同一候选的 Linux 和 Apple Silicon IPC 回归发现，入口的旧平台判断先于本机控制授权，普通客户端收到 `UNSUPPORTED_CAPABILITY`。旧判断也会拦截配方查询。后续候选移除这处分支，接纳调用在验证本机控制身份后复用执行能力检查，配方查询沿用统一的列表服务。 [Linux 首次结果](https://github.com/YanChao001/serial-workbench/actions/runs/48235012291) · [Apple Silicon 首次结果](https://github.com/YanChao001/serial-workbench/actions/runs/48235016432)

修正候选 `33a227d0aa0fc501e3bf13240bc9b5c9ae022135` 本机通过 5 项串口交接单元测试和 1 项真实 IPC 测试。Windows x64、Linux x64、Apple Silicon 和 Intel Mac 的 `host-ipc` 定向步骤通过。逐一核对同一提交的 `tool-handoff-recipes.log` 与 `tool-handoff-ipc.log`，两项各实际执行一次并通过。 [Windows 收据](https://github.com/YanChao001/serial-workbench/actions/runs/48235980328/artifacts/16252374940) · [Linux 收据](https://github.com/YanChao001/serial-workbench/actions/runs/48235965888/artifacts/16251389581) · [Apple Silicon 收据](https://github.com/YanChao001/serial-workbench/actions/runs/48235970706/artifacts/16252680356) · [Intel 收据](https://github.com/YanChao001/serial-workbench/actions/runs/48235975450/artifacts/16252886113)

同一候选在隔离 Windows 原生桌面完成两份签名包的安装和配方发现。用例仍按旧结构查找「选择固件」按钮的可见文本，在文件选择前超时。原生截图确认新控件显示文件输入框与图标按钮，测试统一按共享控件的可访问名称定位。 [原生首次收据](https://github.com/YanChao001/serial-workbench/actions/runs/48236087916/artifacts/16252706105)

修改原生定位器后，本机 Web 预览构建和 `pnpm test:ui e2e/browser/firmware.spec.ts e2e/browser/usb-dfu.spec.ts e2e/browser/openocd.spec.ts --workers=1` 的 7 项 Chromium 场景通过。覆盖选择固件、审阅实际擦除范围、取消、操作接纳和交还反馈。浏览器场景使用 Host 夹具。

候选 `2cba006a3aa13c4e89e5ab9dbb9b49ff56f7b841` 通过隔离 Windows 原生双签名包复验，产品及 Host 定向测试代码与 `33a227d0` 一致。两份独立签名来源通过实际原生选择器安装和启用。签名配方分别完成写入校验、工具失败和取消，三次都核对了实际 8 字节输入、擦除范围及串口交还，交还后各记录一笔 TX 和一笔回显。复验同源升级、停用、撤销和卸载。原生收据 `native-firmware-lifecycle.json` 的 SHA-256 为 `93e71b55af71380d1f066951a224df600a78be44195d96ffd27aa9517bee9284`。板卡与正式市场分发继续按各工具验收。 [原生复验收据](https://github.com/YanChao001/serial-workbench/actions/runs/48237555337/artifacts/16252873832)

Linux 候选 `e17c3b0a` 通过 Ubuntu `host-ipc` 专项。真实进程断言确认回收已另建会话的后代后才报告终态、控制管道关闭后停止运行中的工具、拒绝未封存映像，以及独立转发 stdout 和 stderr。签名配方发现和真实 IPC 拒绝两项各执行一次并通过。独立串口专项首次在工具启动前退出，测试改用正式 Host 初始化程序创建配置及身份钉扎，并保留启动诊断。 [Host 收据](https://github.com/YanChao001/serial-workbench/actions/runs/48242395354/artifacts/16255321999) · [串口专项首次结果](https://github.com/YanChao001/serial-workbench/actions/runs/48242400971)

候选 `e07c29e6` 的签名测试工具已完成写入校验，原生串口在交还阶段收到 `DISCOVERY_STALE`。交接改为使用同次扫描的原生目录。候选 `bd9f7302` 通过 Windows 目录回归和 5 项交接单元测试，以及 Linux 4 项进程监护、配方发现和真实 IPC 拒绝。Linux 原生串口已成功交还。测试客户端缺少新会话的内容读权限，未能检查发送回执中的字节。夹具随后只对新会话补授 `content.read`。 [目录失败收据](https://github.com/YanChao001/serial-workbench/actions/runs/48245195751/artifacts/16256546443) · [Linux Host 收据](https://github.com/YanChao001/serial-workbench/actions/runs/48246088593/artifacts/16255734902) · [交还后回执检查](https://github.com/YanChao001/serial-workbench/actions/runs/48246095094/artifacts/16256213336)

候选 `30cdf9a2fffacf5b4133b3e207bd5d7ec1e484cc` 在 Ubuntu x64 通过独立 `tty0tty` 专项。正式 Host IPC 接纳签名测试配方，工具校验并写出 29 字节，串口交还后 Host 以新会话发送 3 字节。独立对端确认字节与顺序，Host 正常退出，卸载驱动后目录复验通过。隔离构建只为实际 `tty0tty` 端点提供测试身份。`tty0tty-native.log` 的 SHA-256 为 `3a21be8fdd32ed0bee348fbfeae83bdd7bd9e41af59573d738fd96b086b54840`。官方 Linux 工具实际执行、板卡、其余适用平台和正式签名分发继续验收。 [原生串口收据](https://github.com/YanChao001/serial-workbench/actions/runs/48246748470/artifacts/16256549140) · [交付 PR #342](https://github.com/YanChao001/serial-workbench/pull/342)

### 五种烧录工具的离线市场整理（AUTO-18／XFER-07）

Windows x64 在宿主检出 `405e7855` 和市场快照 `4b5f2e29` 上，用实际参考归档验证 esptool 0.2.0、AVRDUDE 0.1.0、BOSSA 0.1.0、dfu-util 0.2.0 和 OpenOCD 0.3.0。按[市场候选整理](./development.md#整理市场发布候选)使用一次性目录签名。匹配协议和运行时的五个版本均可检索，其他运行时的版本被筛除。先后整理序号 1 和 2，逐字节核对签名目录和全部归档，确认低序号、同序号换内容及包签名来源不匹配均被拒绝，失败时无候选残留。

本机收据位于 `.cache/firmware-market-offline-GNjihY/verification.json`，SHA-256 为 `aea910bee2bb95f7845e8c3f0295c513db02c65d8db195f272bae2f65c0130f9`，记录原包摘要、目录和整理器摘要。公开 HTTPS 安装、正式签发与板卡仍按适用专项验收。 [验收 PR #258](https://github.com/YanChao001/serial-workbench/pull/258)

### 文件传输进度（XFER-04）

在可写会话打开「文件传输选项」，选定文件和范围，降低发送速率以观察多次累计更新。文件发送和任务面板的进度条均以 Host 确认的已接纳字节为分子，以请求字节为分母。对照块回执和实际写入量，设备确认单独读取协议结果。观察速率和预计剩余时间在进度增长后出现，超过五秒无新增或任务结算后停止显示估算。

显式取消发送，检查取消请求先沿用原操作 ID，再按实际终态保留已接纳和未知字节数。用 `pnpm exec vitest run src/features/workbench/transfer-progress.test.tsx src/features/workbench/transfer-options.test.tsx src/features/workbench/operation-panel.test.tsx src/features/workbench/operation-actions.test.tsx` 检查百分比、单调速率、估算失效及权限。用 `pnpm test:ui e2e/browser/transfer-progress.spec.ts --workers=1` 确认工作台通过操作订阅读到累计值和终态。在第二块写入未结算时观察已读量先于已接纳量，取消后再查询同一操作的封存回执。用 `cargo test --locked -p serial-workbench-host --test file_transfer --test file_api_host --test transfer_evidence_storage` 核对分块读取、取消、旧回执未知、撤权、过期回收和原子回滚。用真实对端记录实际接收量和确认，与 Host 写入回执分别对照。正式发行包沿用同一场景复验。

### 文件发送与原始流传输

IO-11 和 XFER-03 共用工作区菜单中的「文件传输」和 Host 的 `transfer.file`。在文件传输选项中设置范围、分块、限速与块间隔。显式确认后，查看同一操作的读取量、写入量、顺序块回执及取消结果。按块编号和原始偏移拼接已接纳部分，与来源选区逐字节比对。注入部分写入或取消时，保留已接纳前缀和未知范围，核对后续块未发出。进度和取消沿用[文件传输进度](#文件传输进度xfer-04)的检查。

运行 `cargo test --locked -p serial-workbench-host --lib transmission::file_transfer::` 核对速率、首块额度和块间隔。回执、取消及源修订复用上面的 `file_transfer` 集成测试。真实配对选区按[文件交接专项](#真实配对工作台专项)打开生产工作台，用独立 Raw 读端对照实际发送的范围。工作台应按 Host 回执呈现已接纳写入。裸流设备确认来自独立对端，在 Host 回执中保持未确认。

实机验收时，从工作台分别发送一份已知 UTF-8 文本和一份含 `00`、`FF` 的二进制文件。检查完整文件和非零偏移选区。使用独立串口对端记录起点、长度、收到的字节、块间时序及摘要，核对范围、全量和取消前缀。接收端确认及日志单独附在 Host 操作和块回执后。正式签名包在独立环境断网安装后，经系统选取文件并重跑同一场景。

### 协议字节分色（DISP-08）

在分帧或只读回放的字段预览选择一帧。先显示完整 HEX，再显示可选字段及其说明。窄窗让十六进制段和字段按钮自然换行，详情置于字段之后。宽窄版均可用键盘选择字段，详情显示值、原始字节、绝对半开区间和适用的位范围。

定义中的校验类型与名称为 `header`、`address`、`length`、`payload`、`checksum` 的字段提供初始颜色。用户可为当前定义选定展示角色。任意名称的字段默认保留普通字节颜色。共享同一字节的字段可分别用字段按钮检查。解析失败后保留可读的完整原始 HEX。复验未覆盖字节、多个字段共用字节、明暗、错误定义、选择其他帧和只读回放。

### 接收选区导出（DISP-20）

从接收区的 HEX 或 ASCII 选取同一方向的连续原始字节。打开字节选区，确认方向、起止字节和总数，再选择 HTML 或 SVG。两种格式用同一份 HEX 和可打印 ASCII 展示数据。宽弹层将格式、主题和分页放在标签右侧，窄弹层按标签、选项与预览顺序纵排。保存按钮紧随预览，取消文件对话框保留当前选择。

HTML 保存完整范围，打印时按段分页。SVG 每页最多 64 个十六字节行，一次保存当前页，选择器标明页号，文件内保留该页和完整范围。浅色或深色由用户明确选择。ASCII 中的尖括号、引号和 `&` 只作为文字输出。复验 64 位字节偏移、跨事件连续选区、缺口拒绝、短末页、权限变化及键盘选择。配对浏览器沿用本章的 `e2e/paired-browser.mjs`。通过「查找字节」的「记录筛选」选择 RX，在 420 像素宽度下跨两条记录选取 4 字节。以独立 CLI 读取的 Raw 事件核对下载的深色 HTML 和浅色 SVG 的文件名、字节范围、HEX、ASCII 转义和背景。结果记录在 `receipt.json` 的 `selectionDownloads`。原生保存对话框和发行包按[桌面边界](./testing.md#桌面边界)验收。

Windows x64 候选 `cc4014fa` 通过隔离 Host、CLI 与无头 Chromium 的完整配对流程，Host 正常退出。独立 CLI 读回 RX 事件 9 和 12，与浏览器收到的事件一致。窄窗跨事件选取 `[61, 65)`，实际下载深色 `serial-selection-rx-61.html` 和浅色 `serial-selection-rx-61-p1.svg`。两份文件均含 `3C 26 3E 22`、同一半开范围和 `&lt;&amp;&gt;&quot;` 转义。键盘打开上下文菜单，复制取得同一组字节，未确认的发送预览产生 0 次 TX。收据与截图位于 `.cache/disp20-paired-cc4014fa/`，`receipt.json` SHA-256 为 `2b220206cbef8507853b28446d0df87ec9f888bd5267bba3c56507e89f34cf11`。HTML 与 SVG SHA-256 分别为 `3985d2eb7ea99e82b19d1f9c59fca1d9e2bcfc5a682d569095c56913912acf52`、`b204ca3e4f4b5d44bfbd88342af04d0cedf95e38e2cd7ae6b4c9eb10368b6fd6`。

无头 Chromium 的界面夹具另在超过 JavaScript 安全整数的绝对偏移选取 1028 字节。选择 SVG 第 2 页后，预览和保存均只含 4 字节短末页，图幅为 860 × 100，文件同时标明整段范围与末页范围。切换 HTML 后，两页均保存。7 项 Vitest 覆盖选区有效性、转义、分页、保存前重新读取和取消保存。浏览器回归、类型、限定 lint 及生产配对构建通过。原生系统保存对话框、其他适用平台和正式发行仍待验。 [交付 PR #288](https://github.com/YanChao001/serial-workbench/pull/288)

### 多端口广播（IO-17）

在同一工作台的当前 Host 选择至少两个已打开的可写会话。预览一份最终发送字节并明确确认目标列表。宽窗让目标列表与字节预览并排，窄窗依次显示目标、字节、确认和逐目标状态。端口名自然换行，字节数和会话代次使用等宽数字。逐目标的停止及重查与该行状态相邻。

```text
宽窗                              窄窗
目标端口        │ 最终发送字节    目标端口
[ ] COM14      │ 53 54 41        [ ] COM14
[ ] COM15      │ 3 字节          [ ] COM15
[确认并行发送]                    最终发送字节
COM14  已接纳 [停止]              [确认并行发送]
COM15  终态                       COM14  已接纳 [停止]
                                  COM15  终态
```

并行送入各自的 Host TX 队列。验证两路相同字节、第三路拒权或配置修订变化、既有发送仲裁和独立完成顺序。接纳前取消不得投递。接纳响应在途时记录停止意图，收到确切操作 ID 后请求停止。检查部分、未知和失去观察的状态。重查只读取原操作。实际两设备、独立 Host 目标和正式发行分别记录已验证范围。

运行 `e2e/paired-browser.mjs` 时，使用含固定 Node 和首方 TCP 包的 Host，在同一独立 profile 打开 Virtual Echo 与 TCP 侦听。先不连接 TCP 对端，确认预览阶段没有提交。显式广播 `00 A5 FF 0A` 后，Virtual Echo 接纳并回显四字节，TCP 回执为拒绝、零接纳、零未确认。连接独立 TCP 对端后广播 `00 FF 0D 0A 80`，两路各接纳五字节，TCP 对端只收到这一帧。逐路用 CLI 对照操作 ID、会话代次和 Raw TX 回执，重开工具确认沿用原回执。关闭会话后由对端确认实际断连，关闭临时页签并保存测试布局后继续 MCP 验收。结果保存为 `receipt.json` 中的 `multiportBroadcast`，保留宽窄逐端口截图。

仲裁场景由独立 CLI 客户端先持有 TCP 会话的事务租约，再从配对工作台向两路广播 `43 00 54`。Virtual Echo 需先完成三字节回显。TCP 路必须已产生原始 TX 意图且仍在等待，随后只点击 TCP 行的「停止此端口」。核对同一操作结算为已取消，界面显示「已停止」和零接纳、零未确认。取消后的 CLI 和 Raw 回执一致，重开工具仍读原操作。原租约应保持有效至 CLI 显式释放，TCP 对端此时及关闭前都不应收到额外字节。实机需要两台已接线的独立对端，复验每路的实际接收、既有写入仲裁和独立停止。正式签名候选可用后，在独立环境断网安装并复验同一路径。

### 文件拖放发送（IO-18）

在可写的本机桌面会话打开「文件传输」，将单个普通文件拖到源文件字段。常规页显示文件名、大小、全文件范围和开头至多 16 字节的 HEX。到高级页调整偏移和长度，检查样本按当前选区更新。读取期间发送按钮等待，读取失败时原位提示并保留选区。临时清空传输速率等高级参数仍应保留选区预览。确认发送后 Host 才接纳操作，并继续复核写入授权。拖到字段外、同时拖入多个文件、切换窗口、重载或换代后使用旧票据，均不应将该文件带入预览。复用物理串口对端核对确认后的实际字节。用 `pnpm test:ui e2e/browser/transfer-progress.spec.ts --workers=1` 验证落点、代次和确认，桌面 Rust 单测核对票据归属、一次性、过期及多文件限制。三平台操作系统的实际拖放与配对浏览器文件交接结果见下方。独立物理串口对端及正式发行继续验收。

原生预检在临时 Host profile 运行。Linux 的 GTK 文件源提供文件 URI，Windows 的 WinForms 源提供系统文件拖放数据，macOS 的 AppKit 源提供逐项文件 URL。各平台用真实系统指针先拖到字段外，再向字段拖入两个文件，检查预览为空。拖入单文件后核对文件名和选区 `FE 23`，确认前 Raw 无 TX，确认后 Virtual Echo 仅回显选中的 2 字节。将另一个文件拖到命令正文，应用前保留原稿，保存并重开后核对 `09 FF 00 41`，命令槽全程零 TX。每个作业在 `artifacts/e2e/fresh` 保存以 `x11`、`windows` 或 `macos` 为前缀的收据和两张截图，并核对候选提交。定向预检在 X11 以 2 倍缩放运行并核对实际设备像素比。 [原生工作流](../.github/workflows/native-e2e.yml)

候选 `955b08fb21b0820922a067abd741cf966c019746` 通过完整四目标 CI，至 `main@8e7ed1a192b4f350bb7085a78da32c69e4093d83` 只有文档差异。四份 `file-drop-receipt.json` 对应相同候选与实际原生窗口。原生场景拒绝字段外和多文件落点，确认前保持零 TX。确认后 Virtual Echo 仅回显偏移 1、长度 2 的 `FE 23`，有效区间为 `[0, 2)`。命令槽保存并重开为 `09 FF 00 41`，全程零 TX。 [四目标 CI](https://github.com/YanChao001/serial-workbench/actions/runs/47512698986) · [Windows x64](https://github.com/YanChao001/serial-workbench/actions/runs/47512698986/artifacts/15931033994) · [Ubuntu X11 x64](https://github.com/YanChao001/serial-workbench/actions/runs/47512698986/artifacts/15931328204) · [macOS ARM64](https://github.com/YanChao001/serial-workbench/actions/runs/47512698986/artifacts/15930974212) · [macOS Intel](https://github.com/YanChao001/serial-workbench/actions/runs/47512698986/artifacts/15930834763)

Windows CI 同轮通过真实配对浏览器文件交接步骤，校验收据存在。主线本机 14 项无头 Chromium 及 1 项真实配对 Chromium 复验通过。实际 Host 依次执行 begin、append、seal 和单次 submit，核对请求信封、偏移 1、长度 2 和 2 字节接纳回执，独立 Raw 读端收到 `FE 23`。撤权后归还交接配额，命令槽保存并重开为 `09 FF 00 41`。本机文件 `.cache/io18/8e7ed1a1-20261205-212813/paired-transfer/browser-transfer-receipt.json` 的 SHA-256 为 `e084d8031db7e2b0a6faaf997e7175b93b72c674cfe06ac38465bba3ae252f74`。 [交付 PR #98](https://github.com/YanChao001/serial-workbench/pull/98) · [真实配对测试](../crates/host/tests/browser_pairing/file_handoff.rs) · [验收登记 PR #220](https://github.com/YanChao001/serial-workbench/pull/220)

#### 浏览器交接草稿

配对浏览器打开与桌面共用的文件传输工具。只读配对显示当前权限和禁用原因。有操作权限时可选择一个文件或将它拖到源文件字段。字段显示可读取的完整文件名和大小，范围以原始字节计。样本区用等宽字显示所选范围开头的少量十六进制字节及实际偏移，窄窗在样本区内换行。选择或拖放只在浏览器更新预览。确认后显示交接进度与取消入口。提交接纳期间保留同一请求号，连接恢复后按原请求查回执。Host 接纳后显示设备写入进度和停止入口，等待停止结果后才显示实际终态。切换会话、换源或关页后，迟到结果归原请求。已接纳的任务可从任务列表按原操作继续查看。只在当前标签页保留待查的提交信封，信封按 Host 代次、配对身份和目标隔离。回执不明时先丢弃可能仍在的交接文件，再按原请求号查回执。没有接纳记录时恢复选取或确认入口。浏览器端保持共享文件字段、控件尺寸、表单边距和按钮层级。全文件名可键盘读取，字节预览限制为选区开头 16 字节。 常规页将大小放在源文件标签旁，偏移和长度并排，选区预览紧跟两个输入。速率与分块参数一起放进高级页，让矮窗同时能看到文件名、范围、预览和确认操作。

```text
宽窗                           窄窗
源文件 [firmware.bin][浏览]   源文件
范围   [起始][长度]           [firmware.bin][浏览]
选区字节数 / 选区开头         范围 [起始][长度]
高级 [速率与分块参数]         选区字节数 / 选区开头
                [确认发送]    高级 [速率与分块参数]
交接进度 [取消] 或停止发送                 [确认发送]
                               交接进度 [取消]
                               写入进度 [停止发送]
```

交接软测以真实配对连接和 Virtual Echo 比较范围对应的原始字节，分别触发接纳前关页、撤销、断开重连，以及接纳后停止和回执重查。检查第二个连接无法复用临时引用，失败和重启回收磁盘，用户确认前设备保持静默。

Host 分块交接运行 `cargo test --locked -p serial-workbench-host --lib --test browser_pairing browser_file -- --test-threads=1`，核对磁盘上的封存字节、SHA-256、错序、写失败、闲置回收、连接隔离、撤权后重新授权与撤销配对。封存 `00 FF 24 7B` 后选择偏移 1、长度 2，使用 Virtual Echo 的独立 Raw 读端核对恰好收到 `FF 24`。发起连接取得接纳回执后断开，从同一配对身份的另一个连接以原请求号查询同一操作。修改选区后复用请求号应拒绝，另起请求也无法再使用已转移或已丢弃的封存文件。完整配对回归另外覆盖只读权限、连接来源与通道边界。需要真实配对 Chromium 时，按[文件交接专项](#真实配对工作台专项)准备前端、设置输出变量和收集收据。测试由隔离 Host 服务 `dist-web`，经真实配对进入 Virtual Echo，在 420×610 和 1240×820 检查文件选取、拖放命中、长文件名、完整选区预览及硬盘文件交接前的静默。确认后核对同一调用信封、2 B 写入回执和独立 Raw 读端的 `FE 23`，保存宽窄截图和脱敏回执。独立物理串口对端与正式发行继续专项验收。

#### 命令槽文件导入

浏览器与桌面共用正文标题、载入按钮及预览。宽窗在正文标题右侧放载入按钮，窄窗在各自容器内换行。预览展示完整文件名、字节数和开头的 HEX。已有正文时给出替换提示，取消将焦点还给载入按钮，确认将焦点移到正文。保存按钮沿用编辑器固定操作栏。

```text
宽窗                                      窄窗
命令正文  拖入一个文件          [载入文件]   命令正文           [载入文件]
[正文编辑区，文件只接受此区拖放]             拖入一个文件
文件名  字节数  HEX     [取消] [替换正文]    [正文编辑区]
                                    [预览文件名、字节数和 HEX]
                                           [取消] [替换正文]
```

浏览器只读取用户选择的单个非空文件，读取前检查正文预算。选取和预览在当前标签内完成。显式应用只写入本地命令草稿，保存时使用现有工作区修订合同提交正文。取消、关闭编辑器、切换命令或 Host 换代后，迟到的文件结果不能修改当前草稿。桌面仍通过当前窗口持有的票据读取并校验 Host 文件。

预定义命令槽从所选分组的命令编辑页接收单个文件。正文区使用同高的文件入口，可用键盘选择。把文件的原始字节填入 HEX 草稿，保留名称、备注、选定编码和命令行尾，并明确标出待保存状态。已有正文先提示替换，取消时保留原稿及焦点。正文预算按现有命令库序列化上限计算。空文件、超出预算和读取错误提示原因，原草稿可继续编辑。Host 换代后旧票据和迟到读取无法应用。保存沿用命令库的修订号和真实回执。之后可从命令库载入发送稿并走独立确认。

用中文窄窗和英文宽窗键盘完成文件选择、确认和取消。核对有效落点、多个文件、长文件名、任意二进制、空文件和边界尺寸。命令槽运行 `pnpm test:ui e2e/browser/command-library.spec.ts e2e/browser/transfer-progress.spec.ts --workers=1`。核对拖放落点和代次、键盘浏览、取消后焦点、HEX 替换和撤销、准确的最大长度、空文件与越界、关闭后忽略迟到读取、保存后再次打开还原相同 HEX。真实配对复用 `SWB_TEST_BROWSER_TRANSFER_OUTPUT` 场景，在浏览器新建命令分组，核对单文件落点、多文件拒绝以及 0、21,845、21,846 字节的边界。确认替换后保留备注，将 `09 FF 00 41` 随修订保存并重开确认。命令槽选取和应用期间无文件发送交接请求。真实系统拖放、独立设备及正式发行分别留存证据。

### 会话配置包（CONN-06）

在工作区打开「文件」→「导出配置包」。选择快捷命令和签名脚本，预览后点击「保存配置包」生成 `.swb-config.json`。核对文件包含所选命令正文、工作区线路参数、收发模式与编码、包版本和归档摘要。凭据位置只读取槽位和不透明引用。通过「文件」→「导出工作区文件」另存普通工作区 JSON，复查文件可通过「导入配置」读取。

在另一个工作区打开「文件」→「导入配置」，选择配置包并点击「预览变更」。核对预览列出配置差异、待追加的命令、脚本状态和凭据归属。只读预览可取得两类修订。在无命令正文读取权的客户端预览同一文件后，确认仍不能读取和导出已有命令库。用独立客户端在预览后分别修改工作区和命令库。每次过期确认都显示冲突，原有工作区和命令均保持。配置包成功应用时也保留该工作区已有的录制引用。重新预览并确认，检查重名项保留、导入项的正文和分组、工作区重开和再次导出的凭据引用。确认后查看操作回执和同一原请求的重查结果，运行连接与脚本入口保持等待显式操作。

运行 `cargo test --locked -p serial-workbench-host --test shared_documents --test shared_documents_host -- --test-threads=1` 核对真实 IPC、独立修订、冲突、回执和重新导出。运行 `pnpm test:ui e2e/browser/workspace-configuration.spec.ts e2e/browser/workspace-workflow.spec.ts --workers=1` 核对宽窄窗和工作区真实入口。正式候选在原生窗口确认文件对话框、回焦和重启后的读回，再用启用或停用的签名包及系统凭据服务复验依赖状态和重新绑定。配置包只验证线路参数的保存和恢复，实际线路行为使用连接及线路参数专项验收。

2026-12-09 在 Windows x64 的主线 `084a7857` 上通过 36 项 Rust 与 1 项配置包 Chromium 专项验收。Rust 用例覆盖独立 IPC、工作区与命令库双修订冲突、文件预览权限、依赖状态与再次导出。浏览器在 420 px 导出并选择快捷命令，在 1,240 px 预览与应用另一工作区的配置包。窗口边界、重新选择输入、保存后的回焦和显式确认均通过。真实原生文件对话框、系统凭据实际绑定、适用平台与正式发行继续验收。 [交付与验收记录](https://github.com/YanChao001/serial-workbench/pull/324)

本机证据位于 `.cache/conn-06-configuration-20261209-0455/`。`host-baseline.log` 的 SHA-256 为 `71a0225af5b16a227d47adbb01987adba60361d819f4f680d64ee5d4bb8d6443`，`browser-baseline.log` 为 `750153c0035c6a7edf6d6ee11f4d010403ded62b3a3d69f9e05e26c3f8422334`。

### 工作区打开与恢复（SESS-02）

准备一个含两个不同会话视图、非默认布局及签名动作引用的工作区。保留一份未发送草稿。重开时核对视图、布局和草稿归属，连接及脚本保持等待。在工作区打开「连接与脚本」，逐项检查已保存线路参数、同一设备的共享会话、无法唯一匹配的端口，以及签名依赖的缺失、变化或不可用状态。

先只运行独立的 Host 脚本，核对目标、入参、实际包摘要和原操作回执，同时核对连接数与 Raw 无变化。再选择一个会话连接，确认只有所选端口及其线路参数进入接纳，另一个视图仍待连接，草稿无发送。对仅支持会话目标的脚本，重连后重新选择当前会话代次。脚本提交等待期间改动工作区修订、撤销包来源或切换 Host，同一请求不得跨修订或使用替代包运行。

用 `cargo test --locked -p serial-workbench-host --test shared_documents_host workspace_startup_plan -- --test-threads=1` 核对独立 IPC 客户端只读恢复。配置固定 Node 运行时后运行 `cargo test --locked -p serial-workbench-host --lib native_node_workspace_startup_pins_revision_package_and_receipt -- --ignored --test-threads=1`，覆盖并发保存、签名包摘要、重复请求和撤销。用 `pnpm test:ui e2e/browser/workspace-workflow.spec.ts e2e/browser/workspace-configuration.spec.ts --workers=1` 核对实际工作台入口及独立选择。独立原生桌面、已接线串口和签名候选就绪后，复验工作区重开、系统焦点、实际线路参数、无先行写入和回执。RFC 2217 在已保存的非默认线路下只填写端点，核对实际接纳参数，对当前传输不支持的保存流控明确重新选择。

### 复现实验包（SESS-09）

在工作区选择「文件」 → 「实验包」。在实际界面核对导出证据选择、脱敏预览、文件保存、导入依赖检查和配置替换。

导出时核对随包资料在固件版本之前。420 像素窄窗同时有多项连接预设时，录制选项在首屏可见，编辑固件版本时窗口和操作栏保持原位。已有录制使用可区分的编号，手动选取的文件显示文件名，预览沿用同一标签。导入预览核对异机录制的依赖状态，确认后仍可在目标工作区选择原有录制。异机引用留在依赖检查中。

Host 软件验收应核对一致修订、篡改与未来版本、源访问受限、解析器已禁用、录制缺失或摘要不符、空工作区、仅只读检查和导入后设备重新绑定。注入命令正文、USB 序列号、路径及错误详情作为样本，核对它们没有进入导出的 JSON。工作台验收另核对宽窄布局、稳定错误、键盘操作、保存取消、修改冲突和跨 Host 提示。

跨 Host 软件验收用[实验包交换专项](#真实配对工作台专项)。场景启动两个隔离 Host 和无头 Chromium。源端封存 Virtual Echo 录制，从配对浏览器下载脱敏包。目标端检查解析器缺失和异机录制，确认前保持工作区，确认后按修订保存。设备库只列出目标工作区 Host 上可供重新绑定的设备，用户确认后保留原线路配置并使用新设备身份。查看浏览器动作收据、Host 修订及截图。实体串口、不同机器与正式安装另按相应环境复验。

### 会话模板（SESS-03）

宽窗并排查看模板和当前连接的线路参数，窄窗按相同阅读顺序纵排。设备名可自然换行，线路值等宽显示。打开按钮沿用工具窗尺寸并置于状态提示后。无会话时仅显示模板参数。参数不同且已有会话时，两组值同时可见，提示先关闭当前连接。

```text
宽窗                             窄窗
会话模板 [AT 模组 ▾]              会话模板 [AT 模组 ▾]
目标设备与用途                    目标设备与用途
模板参数      │ 当前连接          模板参数
115200 / 8N1  │ 19200 / 8E1       115200 / 8N1
流控          │ 流控              当前连接
请先关闭当前连接                 19200 / 8E1
[按模板打开]                     请先关闭当前连接
                                 [按模板打开]
```

在工作台选择串口、PTY 或虚拟串口，从工作区菜单打开「会话模板」。STM32 调试和 AT 模组示例使用 115200 / 8N1，Modbus RTU 从站示例使用 19200 / 8E1。按设备文档核对线路参数后选择「按模板打开」。检查 Host 收到明确的配置，超时及重连间隔按原设备配置传入。打开已有会话时，切到线路参数不同的模板，核对仍显示原配置并要求先关闭。分别查看固件日志、载入 AT 示例，以及载入 Modbus 从站模型。只有显式发送、模拟请求或启动从站才执行对应操作。用 `pnpm test:ui e2e/browser/session-templates.spec.ts --workers 1` 核对两种从站动作可见性、参数和接线。

若从站动作缺失，从模板进入「管理插件」，用可信签名包启用或安装 Modbus Slave（`swb.reference.modbus.slave`），在工作台重新打开模板。检查目录已有从站动作，打开端口后以独立主站对照实际帧。STM32 接合适电平的串口设备读取启动日志，AT 模组按其实际设置核对命令回显、最终结果和异步通知。离线发行按同一签名候选分别复验首次启动和插件恢复。

### 环回自检（DIAG-01／LINE-15）

打开 Virtual Echo 会话，从工作区菜单进入「环回自检」。检查端口和虚拟来源、帧数、每帧字节数、种子、等待时间和发送总量。启动前核对没有测试 TX，运行后按源会话和实际任务检查每帧 TX 回执、RX 字节范围、误码位与比较位、吞吐和往返延迟。回环标记包含种子、序号和本次运行标识。吞吐使用首帧发送意图至最后一帧完整返回的 Host 单调时钟区间。误码率以通过标记核验的实际比较负载位数为分母。写入量只累计完整确认的帧，查询各帧的操作回执可见部分或未知写入。

- **软件。** 运行 `node --test scripts/loopback-test.test.mjs scripts/product-automation.test.mjs`，核对拆段、位翻转、标记错误、缺字节、超时、缺口、配置变化、部分写和取消。运行 `pnpm test:ui e2e/browser/loopback-tool.spec.ts --workers=1` 检查中英文宽窄窗、预览、接线确认与停止后的真实终态。原生签名集合中的 `native_node_bundled_tcp_opens_both_roles_and_sends_exact_bytes` 同时运行 Virtual Echo，自检四帧、256 个确认发送字节和 1,536 个比较位，并检查权限、来源和会话 revision 拒绝。
- **实体 TX/RX。** 在独立设备上按端口的电平与引脚定义短接该端口 TX/RX。记下设备、线路配置、精确候选和实际接线，打开对应端口后确认接线再运行。记录同种子多帧的接收范围、误码、吞吐、往返延迟与测试期间的真实回执。移除短接后重新发起，核对超时和缺字节提示。停止测试时以任务终态和最后一笔实际写入回执确认结束。虚拟回环和无头实体端口夹具的结果各保留其来源。
- **发行。** 用精确发行候选离线安装，核对首方自动化的签名摘要、首次启动及重启后的动作登记、0.1.6 升级前驱与既有启用意图。分别保存已验的虚拟与实体结果。

### 故障向导（DIAG-02）

从工作区菜单打开「故障定位」，选择要检查的问题。分别验证以下四条路径。

- **连接故障**。沿用[连接故障与系统引导](#连接故障与系统引导conn-08conn-09)的步骤，另核对应用授权不足和配置冲突的提示。
- **乱码**。从同一会话收到带 UTF-16 LE 字节顺序标记的样本，核对当前编码、候选、样本字节数及证据类型。应用候选后回到原视图核对文本，原始字节和发送量保持一致。改用只含 ASCII 的短样本时，界面应提示证据不足。
- **丢数据**。分别注入读端溢出和采集流缺口，核对两类记录计数。结束 Raw 时核对实际错误码，打开运行指标或返回十六进制查看。用独立对端的序号和校验对照实际链路丢包。
- **断连**。从 Host 会话断开设备，核对重连状态、尝试次数和错误码。槽位或设备身份变化时先确认目标，再显式重开。已接纳的写入按原回执结算。

运行 `pnpm exec vitest run src/features/workbench/diagnostic-panel.test.tsx` 和 `pnpm test:ui e2e/browser/troubleshooting.spec.ts e2e/browser/connection-notice.spec.ts --workers=1` 核对软件表现。物理断连与错误设备驱动使用正式候选验收。

## 安装与发行验收

Windows 更新准备的原生测试用 `cargo test --locked -p serial-workbench --lib updater::host::tests -- --test-threads=1 --nocapture`。用例在独立 profile 启动真实旧进程，观察正常退出、已释放锁时的等待和非零退出。关闭进程句柄后重试，检查原代次的失败仍会拒绝准备。

验证同协议的旧版与候选 Host 进程时，把 `SWB_TEST_UPDATER_LEGACY_HOST_BIN` 和 `SWB_TEST_UPDATER_CURRENT_HOST_BIN` 分别设为旧版和候选 Host 程序的绝对路径，选择 `desktop_install_recovers_through_current_host_after_legacy_shutdown` 并加上 `--ignored`。按 [Rust 与生成](./testing.md#rust-与生成)核对两份程序的构建与摘要。用例验证旧程序退出后提示重开工作台，再用候选启动同一 profile，核对新代次和正常关停。锁交接、替换与失败恢复须用两个实际安装包验证。

如果测试进程所在的 Windows Job 禁止自动启动独立 Host，保留原始结果，并设置 `SWB_TEST_UPDATER_MANUAL_HOST_START=1` 复验手动启动后恢复同一 profile。收据区分两种启动方式，自动启动仍需在允许独立 Host 启动的环境中验证。

Windows T14 同卷套件切换的软件专项用 `cargo test --locked -p serial-workbench-ipc --lib install_switch::tests -- --nocapture`。夹具使用独立 profile 和模拟的桌面、Host、CLI、MCP、Node 文件。核对写入意图受阻、归档旧套件后中断、新套件换入后提交前中断、处于 Windows 占用状态的目录无法移动、重新取得锁后可以恢复，以及摘要篡改。收据记录原身份、代次、profile 字节核对结果、两个套件的完整摘要及恢复结果。

`windows-nsis-switch` 运行时预检另在隔离 Windows runner 创建本轮专用卸载项，核对版本、安装容量和稳定注册字段。中断点位于新字段已落盘、套件意图尚未提交时，随后用同一操作收据恢复目录和注册表。`registry-recovery.log` 留存成功与回滚终态。旧版及发行候选的真实注册入口按发行范围核对。

安装协调进程先验证两套产物的完整摘要并记录操作 ID 和安装路径，经本机 Rust 接口 `InstallSwitch::open` 持有实例锁并核对旧 Host 退出，再调用 `replace`。重启后用同一操作 ID 和安装路径调用 `recover`。调用方负责在换入前排除其他程序写入安装目录，并在启动任何产品进程前完成恢复。当前用户版 NSIS 的暂存入口只接受同一条 `/S /SWB-STAGE` 参数组合，套件写入安装器自身的 `.swb-stage-<operation>` 目录。启动前该目录仅含协调进程已验签的安装器。实际接入须等待安装器退出，收回该份安装器副本并验证剩余目录摘要，再执行套件切换，覆盖注册表与快捷方式的提交和回滚。用两个真实安装包验证进程监督、锁交接和终态。

NSIS 暂存预检在[手动 CI](../.github/workflows/ci.yml)选择 `runtime_preflight=true`、`runtime_preflight_target=x86_64-pc-windows-msvc` 和 `runtime_preflight_suite=windows-nsis-stage`。隔离 runner 编译候选 NSIS，用相同工具链运行 `pnpm test:installer --interactive`。暂存夹具调用生产初始化函数，检查空操作目录写入、已有文件保护和错误目录名拒绝。实际安装器用一次性密钥签名，验证工具在调用暂存入口前拒绝常规签名、版本不符与内容篡改。成功后核对签名安装器副本已收回、Host/CLI/MCP 与 Node 的固定摘要，以及安装相关注册表项的前后状态。`installer-layout.log` 保留全套件、安装器、桌面程序、卸载器和各组件的摘要。正式签名、持锁换入、回滚与两个版本的实际升级各自验证。

候选 `efce804` 的隔离 Windows 收据覆盖 8.3 短名展开、重定向目录拒绝和真实安装器的组件摘要。原产物下载已失效，保留同一预检作业作为历史记录。 [Windows NSIS 暂存预检](https://github.com/YanChao001/serial-workbench/actions/runs/45162109634/job/137649951330)

在同一预检入口选 `windows-nsis-switch` 可额外构建两个版本的实际 NSIS，以一次性密钥分别测量并签署完整套件摘要。普通暂存要求 v2 签名声明，安装器退出后重新计算摘要。仅有安装器和版本签名、有效签名声明了错误套件摘要的场景均须拒绝，且无换入收据。成功收据包含 `suiteVerified: true`。

独立验证进程先核对旧安装和新套件摘要，摘要不符时旧 Host 必须继续运行。正确摘要进入真实关停和持锁换入，按原操作 ID 核对已提交终态，并重新运行新套件的 Host。检查原 Host ID、递增实例代次、profile 数据、旧套件摘要及注册表前后状态，保存 `installer-layout.log`。此验收覆盖同源版本号递增的套件和独立 Host，发行密钥、桌面自动重启、安装注册切换及旧版升级仍按实装场景验收。

旧前台进程屏障用旧套件随附的 Node 进程作隔离夹具。错误创建时间或镜像路径会在旧 Host 关停前被拒绝。确认协调器已持有 Host 锁后，核对夹具仍运行、旧套件摘要仍可读。由测试关闭这个进程的 stdin，等待它正常退出，再核对换入收据。真实桌面退出和自动重启另按产品更新流程验收。

同一 Windows 专项把旧套件内实际桌面程序复制到独立目录，向协调模式送入不完整的请求，核对进程退出、Host 保持运行和安装文件保持原样。产品端到端还需用已注册的当前用户版 NSIS，从桌面设置发起签名更新，核对就绪回执、旧进程退出和新桌面自动启动。

产品路径选择 `windows-nsis-desktop-update` 与 Windows x64 运行时预检。隔离 runner 构建两个实际 NSIS 版本，用一次性签名密钥和回环 HTTPS 发布候选。正常注册旧版安装后，通过旧桌面「应用更新」页检查、下载并确认安装。核对原进程正常退出、新进程自动启动、目标版本实际呈现、安装文件摘要、Host 身份与代次以及注册项稳定字段。收据放在 `artifacts/windows-desktop-update`。此夹具覆盖正常完成路径，中断恢复和正式发行凭据另行验收。

Host 未换代时，收据记录新旧桌面的进程号及 Host 发现代次。按新桌面进程号查看 `desktop-startup.log` 中的接入阶段和固定错误码。启动配置只记录来源类别，接入日志仅含状态和代次等字段。

专项使用隔离 runner 内的原生启动夹具，让旧桌面、升级协调器和自动重启后的新桌面继承同一个受控 Windows Job。该 Job 允许生产 Host 启动入口显式申请独立运行。收据使用实际旧桌面 PID 和它的退出状态，随后核对新版桌面及 Host 代次。

隔离 Windows 环境中，准备 Tauri 的 NSIS 编译器缓存后运行 `pnpm test:installer --interactive`。暂存夹具嵌入生产入口，在新目录执行并核对套件文件。已含其他文件和命名不符的目录都必须拒绝，保留原文件和安装器副本。此场景不写入已安装程序和注册信息。

M6 用发行候选在预先未安装 WebView2 Runtime 的独立 Windows x64 环境验证 NSIS。将本轮发行候选的安装包和同源验收材料转移到环境中，记录 WebView2 的系统和当前用户注册信息、网络状态及安装前后的版本。断网状态下实际安装并首次启动，使用已安装的程序运行三个签名参考场景。记录系统版本、安装退出码、组件摘要、首次打开窗口及用例结果。历史 M2 和 M3 证据覆盖固定 Node 安装布局与软件参考场景。M6 离线候选须按运行时契约记录生效的 `offlineInstaller` 配置和安装包 SHA-256，再检查其包含的 WebView2 离线材料和实装结果。最低系统和正式发行签名按 M6 矩阵验收。 [Windows 离线分发契约](./contracts/runtime-distribution.md#全新离线环境与-linux-libatomic) · [Microsoft 离线部署](https://learn.microsoft.com/en-us/microsoft-edge/webview2/concepts/distribution#offline-deployment)

Ubuntu x64 的实际 Debian 离线安装可在[手动 CI](../.github/workflows/ci.yml)选 `runtime_preflight=true`、`runtime_preflight_target=x86_64-unknown-linux-gnu` 和 `runtime_preflight_suite=linux-offline-installer`。作业在线构建同源 `.deb` 和签名参考包，进入仅有停用 loopback 的隔离网络后执行 `dpkg --install`。无外网环境中以普通用户运行现有参考包用例。终端使用安装后的 Host、CLI 与 MCP，图表和自动化使用安装后的 runtime 和客户端。收据保留 `.deb` 与安装组件摘要、隔离观察、三个签名包签名回执和测试输出。此专项用于 T14 的 Ubuntu 离线软件验收，原生窗口、最低系统和发行安装器另行验收。

macOS 使用 `runtime_preflight_suite=macos-offline-installer`，目标选择 `aarch64-apple-darwin` 或 `x86_64-apple-darwin`。作业检查 Seatbelt 实际拒绝 IPv4 和 IPv6 连接，保留本机 Unix socket。在同一规则下挂载实际 DMG，把 `.app` 复制到本轮独立安装目录，卸载映像后使用副本运行现有三个参考场景。记录系统、架构、进程隔离、映像与安装组件摘要。签名与公证按正式发行验收执行。

进入 M6 时，按[验收场景映射](./requirements.md#附件验收方案与功能映射)核对发行范围及前序阶段的软件证据。在候选阶段前，有条件的最低系统、实物对端和安装失败路径先做定向预验。阶段结果与正式发行证据分别登记。例如 T04 此时已有能力与配置回执，接线与仪器结果留在 M6 实测。PERF-08 的实际 72 小时在本阶段完成。T14 在 M2 验证离线包，在 M3 验证后台升级，M6 用发行候选核验 Windows 断网实装和最终产物。退出 M6 时逐项核对适用的软件、硬件和发行证据，排除或推迟项沿用账本中的范围决定。

安装升级前先按变更选择数据验证：CAS 冲突、未来格式拒写、读/写/备份失败、替换竞态及中断恢复均核对原件和最终状态。隔离恢复同时检查暂存、明确重启、归档及回滚；只读 fixture 或成功返回不足以确认恢复正确。

按实际系统覆盖安装、首次/重复启动、卸载、系统 WebView、协议关联、自启动与窗口恢复；更新使用两个不同版本核对下载/验签、工作协商、安装、重启和失败恢复。Windows portable 单独验证，macOS 签名/公证、Linux 包格式分别记录。

按[平台目标](./requirements.md#平台目标)在最低支持系统核验安装与运行。Windows 实测目标芯片、接线、流控、BREAK、拔插与休眠，并用两台物理机在 IPv4/IPv6 下互换 LAN 角色。macOS/Linux 做实现与虚拟设备验证。三平台各自用固定 release 和典型负载实际运行 72 小时，记录机器、完整进程树、吞吐、队列、CPU/RSS 和控制延迟。

初始软件参考负载为单会话 11,520 B/s、四会话各 100 KiB/s、八会话各 1 MiB/s。每次正式验收前固定候选摘要、机器与系统、负载和持续时间，登记控制延迟分位数、RSS 与队列预算及允许的资源增长。3/6/12 Mbps 对每种速率单列适配器、对端、流控和缺失、重复、乱序的判定。百万点/60FPS 固定通道、可见区及采样方法，记录帧时间与降采样覆盖。满队列保留实际缺口或停止原因。登记的阈值随候选留证，复跑沿用同一负载与判定。

### 字段折线降采样（VIZ-02）

测试用 `pnpm exec vitest run src/features/workbench/field-chart-trace.test.ts src/features/workbench/field-chart-model.test.ts src/pages/overview.test.tsx` 核对 LTTB 点位、段边界、极大有限值和单通道百万点的选点数量。实际实时字段图表与回放入口用 `pnpm test:ui e2e/browser/replay-layout.spec.ts e2e/browser/framing-tool.spec.ts --grep 'replay chart traces|scans only visible receive data' --workers=1`。回放从 46 个有效点绘制 32 个，曲线仍分两段，统计保持 1 / 47 缺点。CSV 保留全部有效记录，游标能定位压缩曲线对应的原始帧及跨记录字节。

本机 Windows x64、Intel Core 7 250H、Chromium 156.0.8078.4 环境，对预先构造的单通道 1,000,000 点连续快照选取 640 点。预热 10 次后测量 60 次，选点耗时中位数 3.9 ms，P95 为 4.3 ms，最长 4.6 ms。原始计时见 `.cache/field-trace-lttb/million-point-chromium.json`，SHA-256 为 `120e5781eeab9db8f8281c5f61778a80544f2ca7f3bc125acfe8e93da1c8abea`。测量区间为选点计算，持续收发、派生留存、全进程 RSS 和实际绘制帧时按 T06 继续验收。 [交付 PR #259](https://github.com/YanChao001/serial-workbench/pull/259)

### 长录制字段图表（VIZ-02）

在回放「浏览归档」，选定源和起始字节并扫描固定帧，填写字段定义后使用「绘制字段」。在「录制范围」选择帧数，从当前归档页向后读取，绘图区一次显示至多 4,096 个连续位置。游标显示该帧的原始记录序号和半开字节区间。每次最多请求 1,000,000 个固定位置且对应至多 64 MiB 的源字节范围，Worker 以每位置 25 字节的列缓冲保存数值、两端记录号和断点。归档读取代次、序号、内容权限和边界沿用回放权限。

Windows x64 无头 Chromium 产品夹具用 86 个数据归档页送入 1,000,000 个位置。Worker 接合跨页固定帧，保留 999,999 个有效点和一个缺口，核对首段与末段的 64 位原始字节位置。撤权后图表及缓存收回。用 `pnpm test:ui e2e/browser/replay-range-chart.spec.ts e2e/browser/replay-layout.spec.ts --grep 'recording range|replay chart traces|indexed replay displays' --workers=1` 复跑。单测包含旧读取代次、迟到页的取消与配置边界。

Windows x64 真实 Host 与配对 Chromium 在百万行工具的 512 条预跑中追加了录制范围验收。先构建 `dist-web`，设置 `SWB_MILLION_ROWS_PILOT=512`、`SWB_REPLAY_RANGE_PILOT=1` 及新输出目录，再运行[百万行配对验收](#大缓冲渲染与百万行基准disp-15perf-06)的 Host 命令。读取、解析和首次绘图耗时约 1.42 秒。核对最后一帧的原始记录 512、字节区间 `[5621, 5632)` 及数值。真实配对收据位于 `.cache/replay-range-chart/paired-20261208-010945/browser-receipt.json`，SHA-256 为 `fac8706337ee90f1fd738bcc1bac345c8a5ee9b68edf48c3607a8132a6af18bc`。持续绘制帧时与完整进程树 RSS 仍按 T06 继续验收。 [交付 PR #260](https://github.com/YanChao001/serial-workbench/pull/260)

### 字节字段图表联动（VIZ-16）

在串口工作台扫描固定帧并填写字段定义，展开「实时字段图表」。暂停跟随可用键盘移动游标。选中图点后点「在接收视图中显示字节」，工作台在 HEX 视图中选中该帧对应的原始区间。跨接收块时核对两端事件。留存缺口会提示无法定位，撤权会清除图表。离开有改动的字段定义沿用未保存工作确认。

用 `pnpm test:ui e2e/browser/live-field-chart.spec.ts e2e/browser/framing-tool.spec.ts e2e/browser/replay-layout.spec.ts --grep 'live field chart rolls|structured field table follows|scans only visible receive data|replay chart traces' --workers=1` 复跑。Windows x64 无头 Chromium 四项通过。实时图表的两个通道各采样 1,000,008 点，核对滚动留存、暂停、窄窗键盘游标与已淘汰来源。确认期间撤权会清除曲线、关闭独立读者并撤销待交接选区。恢复采样后所选字段值为 1 和 32,766，事件区间 `[3, 5)`、字节区间 `[4, 8)` 对应精确选中的 `00 01 7F FE`。分帧与回放同时复验字段表、压缩曲线、原始字节的双向定位、缺口和跨录制记录选区。另有 83 项定向 Vitest 通过，覆盖 64 位偏移、配置与时钟身份、缺口和留存。

候选 `dd00671d` 在 Windows x64 通过真实 Host、签名 TCP 回环和配对 Chromium。按下节四通道 Host 用例运行，增加环境变量 `SWB_LIVE_CHART_VERIFY_SOURCE=1`。四通道各 1,032,768 点、506 个 RX 事件、8,262,144 个原始字节及完整录制均核对通过。最后一个采样点通过确认返回接收视图，选中事件 507 的 `[8262136, 8262144)`，HEX 为 `C2 3F 3D C0 4F B9 85 A1`。收据与选区截图保存在 `.cache/live-chart-benchmark/viz16-live-source-20261208-070836/`。Chromium 与 Host 收据的 SHA-256 分别为 `e2578f83aeff770877da0e4647e4cd5e8cc7d88ac7cf09d391802da95daa49f7` 和 `fda2e738a7b8d286c7fcc2a894853c04569b2d515acaa13ef34eab342d3a2967`。正式发行继续验收。 [交付 PR #278](https://github.com/YanChao001/serial-workbench/pull/278)

### 实时字段图表（VIZ-02）

在串口工作台的分帧工具扫描无头尾标记、无空闲断帧条件的固定长度 RX 帧，填写等长字段定义，展开「实时字段图表」并开始采样。图表用已核对的起始帧定位授权 Raw 读页，最多选 4 个数值字段。Worker 为各通道保留最近 1,000,000 个位置，图表最多绘制连续 4,096 个位置。两通道列缓存占 41,000,000 字节，四通道占 57,000,000 字节，额外运行开销用 RSS 单独测量。暂停跟随期间继续采样，恢复后回到最新窗口。游标可读到原始事件和半开字节区间。已知接收缺口分段显示，撤权时清除缓存和图表。

Windows x64 无头 Chromium 用 `pnpm test:ui e2e/browser/live-field-chart.spec.ts e2e/browser/replay-range-chart.spec.ts e2e/browser/framing-tool.spec.ts --grep 'live field chart rolls|recording range decodes|structured field table follows' --workers=1`。实时测试经 168 个夹具 Raw 数据页将 1,000,000 个固定帧送入真实 Worker 和浏览器图表，核对双通道、跨事件帧、滚动淘汰、暂停与恢复、精确来源和撤权清除。另用 `cargo test --locked -p serial-workbench-host --test stream_budget host_raw_read_credit_and_close_use_real_dispatch_and_writer -- --test-threads=1` 核对真实 Host 的 Raw 读页、预算与资源释放。

Windows x64（Intel Core 7 250H，Chromium 156.0.8078.4）在 940 × 680 下记录首次采样至末帧来源显示期间的浏览器 `requestAnimationFrame` 间隔。共 103 个采样间隔，中位数 50.0 ms，P95 66.7 ms，最长 66.7 ms。原始计时见 `.cache/live-field-chart/browser-candidate/live-field-chart-live-fiel-50e62-r-an-independent-Raw-reader-chromium/live-chart-timing.json`，SHA-256 为 `750b152f8240577f1cfbc3819961ae8dc9ecade69bc2908e8798affca3ae7339`。同一无头场景在 550 × 560 下验证图表改为单列、无横向溢出并可通过键盘移动游标。真实 Host 组合负载下的帧时间、全进程 RSS、适用平台与发行仍需取证，当前帧间隔未达到 T06 的 60 FPS 目标。 [交付 PR #261](https://github.com/YanChao001/serial-workbench/pull/261)

配对专项使用独立 Host profile、已验证的固定 Node、随包签名 TCP 和分帧插件。先准备 [固定 Node](#签名运行时与-sdk)并运行 `pnpm build:web`，将 `SWB_LIVE_CHART_OUTPUT` 设为新的绝对证据目录，再运行下列命令。测试隔离构建时，可将 `SWB_LIVE_CHART_ASSETS` 指向另一个已构建的绝对目录。

```sh
cargo test --locked -p serial-workbench-host --test capture_api_host paired_live_field_chart_records_four_million_points_with_raw_provenance -- --ignored --nocapture --test-threads=1
```

独立 TCP 回环对端按每 16 毫秒至多 16 KiB 输入 8 字节固定帧。四通道同屏显示，目标为每通道 1,000,000 点，再追加 32,768 点验证暂停、恢复和滚动上限。可把 `SWB_LIVE_CHART_PILOT` 设为 32,768 到 999,999 的整数先验证链路。加设 `SWB_LIVE_CHART_PROFILE=1` 可另收集渲染进程 CPU profile。设置 `SWB_LIVE_CHART_LAYOUT=1` 时，浏览器收据另记采样期间 Chromium 的布局、样式重计算和主线程任务累计指标，布局及样式时长以秒计。设置 `SWB_LIVE_CHART_PHASES=1` 时，浏览器收据记录 Worker 读页、独立预览及随页返回的预览，并用折线更新时显示的采样总数匹配同一份预览。Worker 同时记录读页、窗口扫描、降采样和路径组装的内部耗时，无头 Chromium 在支持时附上长动画帧的脚本、强制布局、渲染与样式布局开始时间，以及观察回调中接收末行的显示状态。加设 `SWB_LIVE_CHART_FREEZE_TERMINAL=1` 可用产品的冻结显示操作做对照，Host 输入、图表独立 Raw 和录制仍运行。设置 `SWB_LIVE_CHART_RENDER_TRACE=1` 另存 Chromium 时间线 `render-trace.json.gz`，以 `swb-live-chart-sampling-start` 对齐本轮主线程事件，比较布局和绘制分段。加设 `SWB_LIVE_CHART_HIDE_INLINE_RX=1` 可在测试页隐藏接收内联正文，保留接收区更新与长记录摘要，以单独核对内联正文对布局的影响。常规帧时间基线关闭诊断并保持终端实时显示。录制期间采样 Host 与 Node 运行时资源、无头 Chromium 进程 RSS、实际图表路径更新和浏览器动画回调。独立 Raw 连接验证全部输入的 SHA-256、连续字节和两个游标的事件与字节区间。收据分别保留在 `host-receipt.json` 和 `browser-receipt.json`，另附同一运行的图表截图。

Host 收据按填充和暂停后追加分别记录每批发送的帧序号、字节数及写入起止时间。默认沿用旧负载的相对等待。设置 `SWB_LIVE_CHART_ABSOLUTE_PACING=1` 改用 16 ms 绝对节拍，过期时跳过已错过的节拍，保留所有输入数据。逐轮用实际发包时间计算发送速率。浏览器收据按两个阶段分别记录动画回调、折线 `d` 属性更新，以及观测到新增采样与路径变化的动画时隙。同一时隙只记最新一次提交。动画时隙用于估算新数据能否在下一帧送到绘制阶段，实际屏幕刷新另需绘制证据。

Windows x64（Intel(R) Core(TM) 7 250H，Chromium 156.0.8078.4）在 `b83b4356` 基线完成 8,262,144 字节的 506 个真实 RX 事件。计时时段录制已写水位从 1 增至 490，最终封存验证 506 个事件。浏览器动画回调间隔中位数 16.7 ms、P95 83.4 ms。采样计数与实际折线更新同批发生，观察到的 45 个更新间隔 P95 为 475 ms。基线收据目录为 `.cache/live-chart-benchmark/full-20261208-015717/`，Host 与 Chromium 收据 SHA-256 分别为 `249992043e307f0cded3994bc3313862209da35bee1084642a09b95a9893f6eb` 和 `3ca4e64d028800c94bad6263d1fd50c50f228fa9e532b6622e943d6f0e7f5c5a`。

CPU 采样将主要开销定位到工作台共享的 Base64 字节解码。改用连续写入预分配字节数组后，以同负载复测。动画回调间隔 P95 为 33.2 ms，折线更新间隔 P95 为 332.1 ms。采样期 Host 集成进程、固定 Node 进程和 Chromium 进程合计工作集的各自最大观测值分别为 91.7、61.9 和 768.4 MiB。原始 RX 摘要和两个游标区间与基线一致，末帧原始字节范围为 `[8262136, 8262144)`。复测收据目录为 `.cache/live-chart-benchmark/optimized-20261208-020133/`，Host 与 Chromium 收据 SHA-256 分别为 `4f7155df09620f5cc0dfd057972f15f7a197ae2c95b3423da966a8b09a118386` 和 `3ed84eb3b0f95032707df5a3ff4fee557d27740b3554ab5d8b9b358ad93f64d4`。

同负载第二次复测的动画回调间隔 P95 为 16.8 ms，折线更新间隔 P95 为 272.8 ms，源摘要、录制完整性和游标区间一致。收据目录为 `.cache/live-chart-benchmark/confirmation-20261208-020234/`，Host 与 Chromium 收据 SHA-256 分别为 `2fbee2fcd8fd52bd99392dfa72f5a38cf53ce41789c6085bdb4cd6256dc35410` 和 `536831eda526fbd483b8dee39f992935de8f0a492521b158348e2ac11a4316ae`。两个优化样本的折线更新间隔仍高于 60 FPS 对应的 16.7 ms。待分段测量更新延迟，并在适用平台补齐真实绘制和发行验收。 [交付 PR #262](https://github.com/YanChao001/serial-workbench/pull/262)

设置 `SWB_LIVE_CHART_PHASES=1` 可分段记录浏览器 Raw 请求、Worker 读页解码、预览及界面提交。Raw 阶段从发送请求计到收到 WebSocket 回复。Worker 阶段从发消息计到收到结果。界面提交取最近一次预览返回到采样计数写入 DOM 的间隔。记录只含时间、包长和计数。关闭诊断复验常态表现。

`SWB_LIVE_CHART_RENDER_TRACE=1` 在 `browser-receipt.json` 中附上 `timing.renderingTrace`。按同一渲染主线程上的采样起止标记，记录布局和字形整形的次数及累计毫秒，并列出超过 60 Hz 单帧预算的布局及其字形整形时间。原始 Chromium 时间线仍保留在 `render-trace.json.gz`。

Windows x64 对比 `bf4eb51a` 与普通整数采样优化。全定义为每字段最多 48 位、单位系数和零偏置的普通整数时，Worker 直接读取码值并写入数值列。复杂字段沿用完整解码。两次分段运行均核对四通道各 1,032,768 点、506 个收录的 RX 事件、8,262,144 字节和原始位置。

| 阶段间隔 P95              |   优化前 |   优化后 |
| ------------------------- | -------: | -------: |
| Raw 请求至 WebSocket 回复 |   123 ms |  78.4 ms |
| Worker 读页解码           | 212.3 ms |  42.6 ms |
| Worker 预览               |  32.9 ms |  31.7 ms |
| 预览返回至计数写入 DOM    |  97.5 ms |  71.4 ms |
| 图表折线更新              | 335.4 ms | 206.2 ms |

分段收据分别位于 `.cache/live-chart-benchmark/phases-before-20261208-020749/` 和 `.cache/live-chart-benchmark/phases-after-20261208-021128/`，两份 Chromium 收据 SHA-256 分别为 `876c3aab2bc8e0b5babe9eebe67f04759a8ad021dc5d8fb69484c91b5b812b71` 和 `fafa180f2b6482b63e78ae53e2fa77f61e5b6b368eb46a94ae31f513f4fca82d`。优化后有一次 Worker 预览往返达 783.3 ms。原始数据摘要与上一轮实测一致。

关闭诊断后的复测中，折线更新间隔 P95 为 192.7 ms，浏览器动画回调 P95 为 33.3 ms。录制及来源定位通过，Host 与 Chromium 收据位于 `.cache/live-chart-benchmark/fast-integers-20261208-021226/`，SHA-256 分别为 `13a171fa61c90f1af70b767e5de77a6ec3d1b79522c4a3e64b27368bab121094` 和 `cfd4ada54c11756509c6afcd689dbe019fa63df897f0f1680ce62ce25299e65c`。折线仍待 60 FPS 验收，后续继续验证 Raw 持续交付与界面提交。 [交付 PR #263](https://github.com/YanChao001/serial-workbench/pull/263)

实时字段图表先补页至已提交水位，再开启独立 Raw 订阅。Worker 消费后归还累计额度，订阅溢出时停止采样。暂停跟随与游标操作直接请求预览，空闲时无需周期发起 Raw 请求。无头夹具覆盖历史与订阅连续、重复确认同一游标以补额度、暂停中继续采样，以及只撤销图表读者。

Windows x64 同负载分段复测收到 489 个图表订阅批次，批次到达间隔中位数 13.5 ms、P95 52.3 ms。折线更新 P95 从读页方案的 206.2 ms 降到 103.6 ms，预览返回至计数写入 DOM 的 P95 为 59.6 ms。分段 Chromium 收据位于 `.cache/live-chart-benchmark/raw-subs-phase-20261208-023237/browser-receipt.json`，SHA-256 为 `539819f6ebeba4ec345c1d5f040c2c16a1b92aaab2e69bdc78167b0ab761719d`。首次订阅试跑曾观测到约 1.5 秒的折线更新间隔，收据位于 `.cache/live-chart-benchmark/raw-subscription-20261208-022357/browser-receipt.json`。后续两次复测未出现同等长停顿。

关闭诊断后，折线更新 P95 为 86.0 ms，动画回调 P95 为 16.8 ms。保持每通道 1,032,768 个采样、506 个 RX 事件、8,262,144 原始字节和同一 SHA-256，两个游标区间及完整录制均通过。Host 与 Chromium 收据位于 `.cache/live-chart-benchmark/raw-subs-normal-20261208-023258/`，SHA-256 分别为 `107cb4c72c834aadd5354f83ea1f09e98ab36aad7d9413cfb324fe286b7158dd` 和 `631d3b06acf8b073828c56399df0a393c41164014bd6bfad1f1a57c575dfe9bb`。VIZ-02 继续优化预览和提交路径，并在适用平台核对 60 FPS 及发行。 [交付 PR #264](https://github.com/YanChao001/serial-workbench/pull/264)

Raw 批次由 WebSocket 或原生 IPC 在进入工作台时校验一次。终端和图表继续核对订阅、会话和游标。终端跟随末行使用同一份滚动高度完成测量和定位，保留 CSS 亚像素补边及同步定位。

Windows x64 同一四通道负载的两次主线程 CPU 取样中，Base64 格式校验自用采样时间从约 1.14 秒降到 0.49 秒。分段计时的折线更新 P95 从 131.4 ms 降到 96.9 ms，预览返回到计数提交的 P95 从 70.0 ms 降到 54.2 ms。两份带诊断的 Chromium 收据目录为 `.cache/live-chart-benchmark/viewport-profile-before-20261208-023807/` 和 `.cache/live-chart-benchmark/viewport-profile-after-20261208-024356/`，SHA-256 分别为 `6c606331bc798e784666218e74e731c496ca2112a0dfc32914f651ee9f3ec600` 和 `b9dc8f6058b70e1d88adff8be43d87a61cebe7b68d7bd946a1fe07e07a00ecd5`。

同一候选关闭诊断后，折线更新 P95 为 78.4 ms，动画回调 P95 为 16.8 ms。四通道各 1,032,768 点、506 个 RX 事件、8,262,144 字节，以及封存录制、原始摘要和游标区间均通过。Host 与 Chromium 收据位于 `.cache/live-chart-benchmark/viewport-normal-after-20261208-024417/`，SHA-256 分别为 `74a052933b252c27976c04250fb2a60d666dd9b2942c727455b5d301f7360f20` 和 `fe03f2c0a5c7d4f6ae6b83bd34b72d42d7f91b3371c0afcbf737f6084629656b`。界面刷新仍待 60 FPS 验收。

在 1×、1.25×、1.5×、2× 缩放下复验连续接收跟随，采样中的分隔线、时间戳和末行位置漂移均为 0 CSS px。接收历史、帧字段表、实时折线和录制区间图表的 27 项无头 Chromium 回归通过。 [交付 PR #265](https://github.com/YanChao001/serial-workbench/pull/265)

长记录直接渲染摘要，按页读取展开后的原字节。同源连续的短记录如需继承解码状态，才补解码它前面的折叠正文。Windows x64 在四通道同负载下的匹配采样中，行级 Base64 与字符解码在基线合计约 0.88 秒，候选采样仅观测到少量行级字节解码。带诊断的折线更新 P95 从 96.9 ms 降至 75.4 ms，单次最长动画回调间隔仍达 1,583.2 ms。候选分段收据位于 `.cache/live-chart-benchmark/folded-decoding-matched-profile-20261208-030433/`，Chromium 收据 SHA-256 为 `c094c9a28a3ef2d5563963d104c99cf572579cfc9a1041485def6a579defe871`。

关闭诊断后，折线更新 P95 从基线的 78.4 ms 降至两次复测的 55.5 ms 和 53.0 ms。两次动画回调 P95 均为 16.7 ms，最长间隔分别为 183.3 ms 和 199.9 ms。每通道 1,032,768 点、506 个 RX 事件、8,262,144 字节和原始 SHA-256 `2cee420f2ea20a3c1ce1e240db9b0a3afbcddf20ed4cdad124684ebc8ceaf83e` 均一致，录制完整，末帧来源保持为事件 `[507,508)` 与字节 `[8262136,8262144)`。收据目录位于 `.cache/live-chart-benchmark/`，名称为 `folded-decoding-normal-20261208-030049` 和 `folded-decoding-confirmation-20261208-030433`。两份 Chromium 收据 SHA-256 分别为 `85c8dcf83ee0f8ca269d24d32fe48b87ee569ee79b3b235e240dc213f93b84a3` 和 `24026ab7587c9934f2707eb6dae82743b5697a5be69082ed440c2391bf8137f9`。54 项定向 Vitest 与 26 项无头 Chromium 回归通过。 [交付 PR #266](https://github.com/YanChao001/serial-workbench/pull/266)

接收滚动容器独立布局。内容足以放入视口时跳过末行补边和滚动，收缩时保留跟随。Windows x64 在 `c353c9f4` 和该候选上启用同一布局诊断。两次复测的样式重计算累计耗时由 1.669 秒降至 1.504 秒和 1.545 秒，主线程任务累计耗时由 8.379 秒降至 8.016 秒和 7.906 秒。布局耗时分别为 0.478 秒、0.607 秒和 0.466 秒。两次折线更新 P95 为 61.0 ms 和 58.3 ms，在基线的 59.6 ms 附近波动。三份 Chromium 收据名称依次为 `receive-layout-baseline-20261208-031050`、`receive-layout-candidate-verified-20261208-032040`、`receive-layout-candidate-verified-repeat-20261208-032102`，SHA-256 依次为 `679b5bf86d1f42dfee4b8cf4fd33a54dff98117aa4a83bac0c42d6bd992d5615`、`88f38b180add06a2a39822ce25169b93982ffcfdf87d37f13e12bb5b99cf6b4e`、`25e85230f25a3312d38ad4676ca5feca9b3280e5159a0a29c9e46153f4527fc8`。

关闭诊断后候选折线更新 P95 为 59.7 ms，动画回调 P95 为 16.8 ms，最长回调间隔为 166.7 ms。同一负载的四通道点数、506 个 RX 事件、8,262,144 个原始字节、原始摘要、末帧来源与封存录制均通过。收据位于 `.cache/live-chart-benchmark/receive-layout-normal-verified-20261208-032123/`，Chromium 收据 SHA-256 为 `324d9e8de520df3722e3fe945c8504eab191d7aedd18fed0caae7857711bbfdb`。55 项定向 Vitest 与 26 项无头 Chromium 回归通过。四档缩放均核对首次溢出后的跟随以及后续对齐，分隔线和时间戳采样漂移均为 0 CSS px。另检查了宽窗深色持续接收和 420 × 530 浅色搜索画面。 [交付 PR #267](https://github.com/YanChao001/serial-workbench/pull/267)

实时图表在 Worker 返回当前视图的预览后直接交给 React 更新。Windows x64 四通道固定负载按采样总数逐一匹配预览与折线路径更新。基线 `13e31c03` 的提交间隔中位数为 11.3 ms，P95 为 41.0 ms。两次候选的中位数为 4.5 ms 和 2.8 ms，P95 为 35.5 ms 和 33.8 ms。三次分别匹配 266、309、325 次提交。Chromium 收据在 `.cache/live-chart-benchmark/`，目录依次为 `chart-preview-exact-before-20261208-032840`、`chart-preview-exact-after-20261208-033030`、`chart-preview-exact-repeat-20261208-033052`，SHA-256 依次为 `fc4f1bb7b3d412524d9a0a9a73d82f22b91607895ba5dc965907005ae2aef701`、`f0d65ae9ab99ee352cabbb6de78bfa246f7d3302cdec2a36064cce040537e8cd`、`2e4ce266ec001fb52fdd558db7cb6337f04b04911a36ef37c9d2423e07d92204`。

关闭诊断后折线更新间隔中位数由 26.5 ms 降到 20.6 ms，P95 由 59.7 ms 降到 55.6 ms。候选动画回调 P95 为 16.8 ms，最长间隔为 200.0 ms。每通道 1,032,768 个点、506 个 RX 事件、8,262,144 个原始字节、录制完整性和末帧来源均通过核对。常规 Chromium 收据位于 `.cache/live-chart-benchmark/chart-preview-normal-after-20261208-033113/`，SHA-256 为 `2fb336d18866052bfd8b67a5691284b759231e75e9342b3717b62c4d14e53782`。19 项 Vitest 与实时、回放图表的 2 项无头 Chromium 回归通过，覆盖暂停、恢复、窄窗键盘游标和撤权。 [交付 PR #268](https://github.com/YanChao001/serial-workbench/pull/268)

预览到期时，待处理页和预览共用一次 Worker 往返。Windows x64 四通道专项中，基线 `eb361de3` 采样期有 489 个读页请求及 311 个独立预览。两次候选各完成 489 个读页，其中 179 和 189 页一并返回预览，独立预览分别为 175 和 173 次。统计的总往返由 800 次降至 664 和 662 次。按采样总数匹配的 Worker 返回至折线更新 P95 从 40.2 ms 降至 34.0 和 35.8 ms。带诊断的 Chromium 收据位于 `.cache/live-chart-benchmark/`，目录依次为 `chart-worker-batch-baseline-20261208-033628`、`chart-worker-batch-candidate-20261208-033841` 和 `chart-worker-batch-repeat-20261208-033902`，SHA-256 依次为 `bbdf7f162a64207c641298a181c1b9abf7620082694d83e6cf992dc9f85c0e95`、`8cd53529688a4ae9bc5a67e69f53ab02791073d8f349fea1351c00cc818e6218` 和 `293525c2f106a468b03b78e7dc33b49f1de9f05e77dbd3e4342d3684a30ed578`。

关闭诊断后，两次候选的折线更新中位数为 19.6 和 17.5 ms，P95 为 60.9 和 57.2 ms。上一版常规收据为 20.6 和 55.6 ms。两次候选动画回调 P95 均为 16.8 ms，最长间隔分别为 166.7 和 199.9 ms。四通道采样、506 个 RX 事件、8,262,144 个原始字节、原始摘要、末帧来源及封存录制均通过。两份 Chromium 收据位于 `.cache/live-chart-benchmark/chart-worker-batch-normal-20261208-033923/` 和 `.cache/live-chart-benchmark/chart-worker-batch-normal-repeat-20261208-034038/`，SHA-256 分别为 `1c7afea189ae17f20b50be29fa4b1d31d1fdf32b553d5482484e9c96a7cd7941` 和 `b17012c5b3af8e29f107f73c0e7f2d62dcde3696f73a2edd06d64fc901e526fa`。78 项定向 Vitest 与 2 项无头 Chromium 图表回归通过。 [交付 PR #269](https://github.com/YanChao001/serial-workbench/pull/269)

Windows x64 的四通道分段采样中，Worker 生成完整预览的 P95 为 0.7 ms。其中窗口扫描和降采样各约 0.4 ms，路径组装约 0.1 ms。各项分位数分别统计。主线程收到匹配预览到折线路径更新的 P95 为 38.3 ms。该次最长浏览器长动画帧为 256.6 ms，观察回调中的接收末行有 16,175 个内联字符。接收末行已折叠后仍观测到 56.0 ms 和 51.8 ms 的长动画帧。分段收据位于 `.cache/live-chart-benchmark/chart-stage-verified-20261208-035527/`，Chromium 收据 SHA-256 为 `ca8b68ebf7a6e70879dbee491299a558c1d2f1847fb8a4e21729432003cfbd60`。

同一构建、负载与诊断条件下，冻结终端显示和保持实时显示均通过四通道各 1,032,768 点、506 个 RX 事件、8,262,144 个原始字节、录制完整性和末帧来源检查。冻结时样式重计算累计 0.104 秒，折线更新 P95 为 43.9 ms，最长动画回调间隔为 16.8 ms。实时显示时相应数值为 1.539 秒、59.6 ms 和 466.6 ms。两次 Worker 预览计算 P95 均为 0.7 ms。对照收据目录为 `.cache/live-chart-benchmark/chart-stage-terminal-frozen-20261208-035658/` 和 `.cache/live-chart-benchmark/chart-stage-terminal-live-20261208-035720/`，Chromium 收据 SHA-256 分别为 `f3b2aa0e78dfc5425938c85b4802d87f58bda683af4b17c027382652ab88e68e` 和 `3c0c0a4528a0270942a97cc5eea309c3b1bcb56a7094df06c8a4d7cd48cb03cb`。以接收区实时显示继续验收 VIZ-02 及 T06。19 项定向 Vitest 和 2 项无头 Chromium 图表回归通过。 [交付 PR #270](https://github.com/YanChao001/serial-workbench/pull/270)

实时接收的内联纯文本沿用既有正文节点，连续增长时追加后缀并保留已选前缀。Windows x64 实时终端同屏负载的带诊断基线为 `bbf74185`。两次测量的样式重计算累计时间分别为 1.649 秒和 1.546 秒，布局累计从 0.509 秒到 0.467 秒，折线更新 P95 从 64.3 ms 到 56.2 ms。Chromium 收据目录为 `.cache/live-chart-benchmark/terminal-append-baseline-20261208-040159/` 和 `.cache/live-chart-benchmark/terminal-append-final-20261208-041844/`，SHA-256 分别为 `3dfb940e25881bb0d9901c9572bc41df18d0034c6ee87d16c36328c4d954f448` 和 `a1a0a0cb8155a5830405ef6952f2d6ba481794a6e88bf13cb7ed204db30373b0`。

关闭诊断的基线与最终候选，折线更新 P95 分别为 58.5 和 57.5 ms，动画回调 P95 均为 16.8 ms，最长动画回调间隔分别为 183.4 和 250.0 ms。四通道各 1,032,768 点、506 个 RX 事件、8,262,144 个原始字节、原始摘要、末帧来源与封存录制均通过。Chromium 收据目录为 `.cache/live-chart-benchmark/terminal-append-baseline-normal-20261208-040922/` 和 `.cache/live-chart-benchmark/terminal-append-normal-final-20261208-041823/`，SHA-256 分别为 `53dc975c1764b1452f389cd509a3921dd5e209429f3732710b111152c9607e55` 和 `64f3f162ba367b5671f1ed9250c5be8cd4e04f64951caaafcf4f73fd5ac6174a`。

56 项 Vitest 与 13 项无头 Chromium 用例通过，涵盖追加期间的文本选区、四档缩放的末行对齐、历史、高亮和录制回放。四档缩放采样中的分隔线与时间戳漂移均为 0 CSS px。 [PR #271](https://github.com/YanChao001/serial-workbench/pull/271)

Windows x64 以 `f1fe3365` 的界面资源复跑四通道负载。两次实时显示的最长单次 Chromium 布局耗时为 182.9 ms 和 339.2 ms，均在采样开始后 70 ms 内启动，最长动画回调间隔为 199.9 ms 和 350.0 ms。只隐藏内联接收正文的两轮对照，最长布局为 11.5 ms 和 12.8 ms，最长动画回调均为 33.4 ms。冻结终端显示的对照中，最长布局为 6.4 ms，最长动画回调间隔为 16.8 ms。各组合均通过四通道各 1,032,768 点、506 个 RX 事件、8,262,144 个原始字节、末帧来源和封存录制核对，原字节 SHA-256 为 `2cee420f2ea20a3c1ce1e240db9b0a3afbcddf20ed4cdad124684ebc8ceaf83e`。

最近一对压缩轨迹位于 `.cache/live-chart-benchmark/terminal-render-verify-live-20261208-043258/` 和 `.cache/live-chart-benchmark/terminal-render-verify-hidden-20261208-043235/`，SHA-256 分别为 `943addae994dd77a8fad53840de685f3ce5190591784a28c28e045d0df2745dd` 和 `fa89f262da2437815e6c9665409b9b7c7fdd7590719a4f9852461f13581632f1`。关闭诊断的同候选复跑通过完整性检查，动画回调 P95 为 16.8 ms，最长间隔为 1,666.6 ms，折线更新 P95 为 59.9 ms。对应 Chromium 收据位于 `.cache/live-chart-benchmark/terminal-render-verify-normal-20261208-043321/`，SHA-256 为 `f0317eaa50c3b8e857c2b887c69645bf181308f61dd0ed0c308f7a34468e0066`。产品继续使用完整接收正文，60 FPS 待验。 [PR #272](https://github.com/YanChao001/serial-workbench/pull/272)

在 Windows x64 的同一四通道负载上复验 `22902d63`，基线最长单次布局为 165.3 ms。将跟随补边从正文内移至外边距时为 186.0 ms，换行和字体策略候选为 208.3–649.5 ms，强制末行参加布局的两轮为 965.6 和 1,070.0 ms。各轮均核对原始字节及封存录制。独立 Chromium 样本按已有换行分块时，64 KiB 二进制转文本的布局仍约 700 ms，带离屏占位的尝试出现末行失位。此次候选均已撤回。基线、外边距和强制末行复测的时间线位于 `.cache/live-chart-benchmark/`，目录依次为 `terminal-wrap-control-20261208-043926`、`terminal-follow-margin-20261208-044233` 和 `terminal-wrap-last-visible-20261208-044042`，SHA-256 分别为 `d64cb859b62ea7a0daf83fba0d38f78f428e97d45321e6477318027dcc6e10a4`、`68a49d80d87f627ce27d6096ced4fabf174b3978236f4c481ec434b39f5d8f79` 和 `bb19b90c86b1308e30754c97939baa726a9aba90f5948bff2c7a5ecdb222f862`。

浏览器夹具用 `pnpm test:ui e2e/browser/receive-layout-cost.spec.ts --workers=1 --repeat-each=3` 比较 1 KiB 多语言 UTF-8、16 KiB 多语言 UTF-8 和 16 KiB 四通道固定帧按文本显示。检查完整正文、跨批 UTF-8 解码、选区和末行跟随。`receive-layout-cost.json` 分别记录观察到完整正文的时点、动画回调间隔，以及 Chromium 样式和布局累计用时。正文的观测时点取 DOM 内容一致的首个动画回调。

Windows x64 无头 Chromium 156.0.8078.4 在 1240 × 760 视口比较 `828fadd6` 与 `93aaab82`。1 KiB 多语言首批正文的观测时间从 66.6 ms 降到 16.6–33.3 ms，追加批从 49.9–66.7 ms 降到 16.6–16.7 ms。候选中 16 KiB 多语言追加布局用时 11.7–12.6 ms，16 KiB 固定帧二进制按文本显示为 306.4–434.1 ms。两种大小与二进制对照均通过完整正文、选区和末行跟随检查。18 次记录及其 SHA-256 汇总在 `.cache/receive-short-comparison.json`，汇总摘要为 `471002bf602ead4e9553c97c6fe695e0f8f9a2638e3d1533b103974242fce239`。

使用同一 Host 的四通道常规交叉测量，基线与最终候选两轮各保留 1,032,768 点／通道、506 个 RX 事件和 8,262,144 个原始字节，独立读回、末帧来源和封存录制通过。动画回调 P95 均为 16.8 ms，基线最长间隔为 333.3 ms，候选两轮均为 283.3 ms。折线更新 P95 分别为 82.9、73.2 和 75.4 ms。三份 Chromium 收据的目录位于 `.cache/live-chart-benchmark/`，依次为 `receive-short-baseline-cross-20261208-055221`、`receive-short-candidate-cross-20261208-055158` 和 `receive-short-candidate-cross-20261208-055246`，SHA-256 分别为 `0f9451eb4b55b2dfc78633b54aa122e18a953f8a08563b00b9c337732a7e2025`、`6263e2ad01e170fae657938f5a332f4859fa276079106a75e9110e9a97bf2adc` 和 `76e017d9ea272b506fdde90847eb8eacc9f757358ad46bd87df3f1519c08df5e`。

两个更宽的即时通知候选在密集接收时出现约 33 ms 的动画回调 P95，均已撤回。早期候选还有一次录制在采样途中进入失败状态，当时未采到原因，后续交叉重跑完成了封存及原始字节核对。持续同屏的长帧、60 FPS、适用平台和发行继续验收。

183 项定向 Vitest、候选的 9 项浏览器重复测量和 10 项无头回归通过。四档缩放下分隔线、时间戳和末行剩余距离在采样期间的漂移均为 0 CSS px。 [PR #275](https://github.com/YanChao001/serial-workbench/pull/275)

#### 固定发送节拍与折线更新

Windows x64 无头 Chromium 使用 `ab09b898` 的构建，与最多合并四个已排队 Raw 批次及按预览截止时间补偿的两个候选对照。相对节拍做六轮正反序比较，另做三轮绝对节拍常规比较及两轮分段诊断。11 轮均核对四通道各 1,032,768 点、506 个 RX 事件、8,262,144 个原始字节、独立 Raw、两处来源和录制封存。

相对节拍实测为每秒 52.5–54.2 批。固定节拍常规对照为每秒 61.5–61.9 批，基线、合批和截止时间候选的折线 DOM 更新间隔 P95 分别为 49.5、51.1、53.9 ms。在采用动画帧时间戳判定首次时隙的这批对照中，三者分别为每秒 26.2、24.3、24.2 个带新增采样的时隙。两轮固定节拍分段诊断的 Raw WebSocket 到达间隔 P95 为 38.2 和 38.4 ms，Worker 内部读页为 0.8 和 0.9 ms，浏览器观察到的读页往返为 16.3 和 21.1 ms。两种性能候选均已撤回。已经稳定超过每秒 60 批的对端发送仍出现约 50 ms 的折线更新尾部，继续检查发送至 Raw 到达的分段排队，以及从 Worker 返回到图表提交的刷新延迟。

逐轮原始回执、构建摘要与指标索引为 `.cache/viz-chart-throughput/comparison.json`，SHA-256 为 `967de04dd009563becee0f554b88b068315dcb8f2b25530fa30042211fbad73b`。 [真实 Host 回归](../crates/host/tests/support/live_chart_workload.rs) · [浏览器回归](../e2e/paired-browser-live-chart.mjs)

采样在配置边界停止时，读取器等待最新游标版本的预览再退出。定向测试在旧版只看到版本 0 的有效采样，修复后看到版本 0 和 2，并核对超过 JavaScript 安全整数范围的精确字节位置、边界前的 Raw 额度和订阅回收。14 项定向 Vitest、实时百万点图表和长录制百万点回放的 2 项无头回归均通过。 [边界回归](../src/features/workbench/live-field-chart-reader.test.ts)

最终构建用固定节拍再跑两轮，通过原字节、四通道点数、游标来源和封存复验。诊断轮按序号和字节区间匹配 489 个浏览器 Raw 批次，相邻批次的对端发送、Host 采集、浏览器 Raw 观察间隔 P95 分别为 21.6、25.0、35.5 ms，Worker 页内工作 P95 为 0.8 ms，匹配到的预览返回到折线提交 P95 为 28.7 ms。各段分别计时。关闭诊断后，实际折线更新间隔 P95 为 47.9 ms，每秒约 36.4 个动画时隙观察到新路径，仍待核对目标帧率。最终构建、两轮回执与匹配明细见 `.cache/viz-chart-throughput/verified.json`，SHA-256 为 `0dc68c1f3bc095fe94ebfbaa502ddc6faeb9282f6c2a835b05655717975092fd`。

#### 配对浏览器的 Raw 消息派发

设置 `SWB_LIVE_CHART_NETWORK=1` 时，验收脚本按独立图表订阅和相邻 Raw 游标对齐 Chromium CDP、`MessageEvent.timeStamp` 与页面观察时间。CDP 事件记录 Blink 已收到的完整 WebSocket 消息，各端按自己的时钟计算相邻批次间隔。Worker 页样本同时记录首尾事件序号，折线提交只观察实际曲线路径。收据保存时间和游标，订阅标识在匹配后移除。 [浏览器验收脚本](../e2e/paired-browser-live-chart.mjs)

设置 `SWB_LIVE_CHART_NETLOG=1` 时同时启用 CDP，按消息类型、字节数及顺序，将同一图表 Raw 连接唯一匹配到 Chromium 网络进程的帧头。在各自的时钟上比较相邻游标的帧头和完整消息间隔。分片记录最后一片的帧头时刻。浏览器关闭后清理独立临时日志，证据只保存匹配计数和时间。 [Chromium 帧头事件](https://github.com/chromium/chromium/blob/main/net/log/net_log_event_type_list.h#L4902-L4912)

2026-12-12，Windows x64 用 `3ec3ad5d` 的前端及 Host、Chromium 156.0.8078.4、固定节拍和四通道百万点分别复验实时终端和冻结终端。两轮各匹配 489 个 Raw 批次和 488 对相邻游标。网络进程帧头间隔的 P95 均为 26.0 ms，Blink 完整消息间隔 P95 分别为 37.0 和 30.9 ms，页面观察分别为 37.0 和 31.0 ms。实时轮在网络进程观察到 28 对相邻间隔不超过 4 ms，到 Blink 增至 68 对。由此优先验证图表独立 Raw 在 Worker 中接收的路径；帧头和完整消息处于不同阶段，间隔用各自时钟计算。

两轮各通过四通道 1,032,768 点、506 个真实 RX 事件、8,262,144 原始字节、游标源字节跳转和录制封存。折线更新间隔 P95 分别为 48.6 和 38.9 ms，观察到新路径的动画时隙约为 32.8 和 38.5 个/秒。收据位于 `.cache/viz-netlog-3ec3ad5d/{live,frozen}/`。两轮 Chromium 收据的 SHA-256 分别为 `b237310861b7106bb8403bc32e36f744b9a1eeb5de78fe7d5a800714f7318dc5` 和 `5c7e588b51f10d5924ae5f250061cdd9b1a8e453f59a5180d891e062e51f147e`。

#### 独立连接与 Raw Worker 对照

2026-12-12 在 Windows x64 用 `621b1857` 的 Host 和 Chromium 156.0.8078.4 固定节拍对照三种接线。原路径沿用工作台共享 Control 和 Raw。两个独立连接候选均复用同一配对身份和独立视图 Control，分别在页面和 Worker 收发及校验 Raw。Worker 还在本线程完成补页、还额度、解码和预览。正式六轮顺序为共享、独立页面、独立 Worker、独立 Worker、独立页面、共享。全部核对四通道各 1,032,768 点、506 个 RX 事件、8,262,144 字节、封存录制和实际接收区末帧来源。两轮 Worker 验证真实启动和停止后的退出。

| 接线            | 两轮折线更新间隔 P95 | 每秒观测到新路径的动画时隙 |
| --------------- | -------------------- | -------------------------- |
| 工作台共享 Raw  | 48.4、47.3 ms        | 34.0、35.7                 |
| 独立页面 Raw    | 49.6、48.3 ms        | 32.7、34.3                 |
| 独立 Worker Raw | 53.6、46.1 ms        | 33.2、39.2                 |

独立 Worker 的脚本为 1,433,520 B，gzip 后为 139,426 B。原解码 Worker 为 209,407 B，gzip 后为 48,310 B。本轮交叉对照未得到稳定刷新收益，产品保留现有接线。后续继续核对从解码预览到 SVG 提交，以及提交与接收区末行布局的竞争。原始收据和摘要在 `.cache/viz-worker-raw-621b1857/`，`summary.json` 的 SHA-256 为 `ad2a7f9f4dd1a565d0c41c687fb8ca00e737863bed7689a0d97f801976ac6652`，`worker-candidate.patch` 的 SHA-256 为 `2811c4ba9553b994650b8fc5743082aa0dcbdee272fce08e8d6f7b7804c42038`。

#### 立即提交当前图表预览

读取器维持 60 Hz 的预览间隔并核对视图版本。组件收到当前版本的预览后直接提交。浏览器收据按同一采样数匹配 Worker 消息的派发时刻和 SVG 路径变更。设置 `SWB_LIVE_CHART_INPUT=1` 时，脚本在测量前半段交替发出八次 Tab 和 Shift+Tab，记录可信 `keydown` 派发时间与测试控制端的往返时间。常规帧时间测量关闭输入探针。

2026-12-12 在 Windows x64、Chromium 156.0.8078.4 上，以 `621b1857` 为基线，按基线、候选、候选、基线交叉测量。两轮基线的预览消息至路径更新 P95 分别为 25.0 和 29.6 ms，候选为 1.7 和 2.0 ms，全部路径样本均可匹配同一采样数。折线更新间隔 P95 从 50.2–54.4 ms 降至 40.8–41.7 ms，观察到带新路径的动画时隙由约 31.4–34.7 个/秒增加到 42.2–42.6 个/秒。每组 16 次 Tab 的控制端往返 P95 为 25.0 和 19.8 ms，页面派发 P95 为 4.9 和 4.3 ms。四轮的动画回调间隔 P95 均为 16.7–16.8 ms。候选两轮实际布局次数为 600 和 565，基线为 540 和 528。

各轮均核对四通道各 1,032,768 点、8,262,144 原始字节、两个游标、封存录制，以及末帧实际 HEX 选区 `C2 3F 3D C0 4F B9 85 A1`。收据汇总为 `.cache/viz-preview-input-621b1857/summary.json`，SHA-256 为 `1c42592f37ab4f0792a26b27936b79697335fa226329b41ba086cae981f862b2`。实际新路径时隙和屏幕绘制仍待达到 60 FPS 目标。

相同源码经标准 `pnpm build:web` 构建后关闭阶段和键盘诊断，两轮折线更新间隔 P95 均为 39.9 ms，每秒观察到约 42.3 和 42.4 个带新路径的动画时隙。两轮原始字节、末帧来源和封存结果一致。另通过 112 项定向 Vitest 和 3 项无头 Chromium 回归，覆盖实时和回放的百万点、来源撤权及结构化字段表。常规复验收据汇总为 `.cache/viz-preview-final-621b1857/summary.json`，SHA-256 为 `1629899a159b04a7be2163106d0ca5a8f0f6544e0a9b2dc7bf763b4287acf80d`。

#### 预览节拍与合成画面

2026-12-12 在 Windows x64、Chromium 156.0.8078.4、候选 `398c5da3` 上分别做两组四轮交叉对照。固定预览截止点的两轮 P95 为 45.7 和 39.7 ms，基线为 39.3 和 39.1 ms。临近截止点时随 Raw 页提前准备预览，将两轮独立预览请求从 150 和 146 次降至 59 和 42 次。折线 P95 从 42.1–42.2 ms 变为 42.2–47.0 ms，因此两项试验均已撤回。所有轮次核对同一批 506 个 RX 事件、8,262,144 字节、末帧来源和封存录制。摘要分别在 `.cache/viz-preview-pacing-398c5da3/summary.json` 与 `.cache/viz-prepared-preview-398c5da3/summary.json`，SHA-256 分别为 `29a026c725cb919752cf942e5c235e962585a59b45ad56124dfff8caf7277078` 与 `ea359951cf3f537ad29d679b0b1dea310f8e5437bf0825c09f4dace7504e225e`。

设置 `SWB_LIVE_CHART_COMPOSITOR=1` 只采集图表 SVG 更新标记及 Chromium 合成事件。在采样时段用原始 64 位 ID 精确匹配 renderer 提交、Viz 聚合和显示交换确认，浏览器收据另记匹配线程上的反馈事件数。这些显示交换属于整个浏览器表面。Windows 实时终端的单轮 8.03 秒、四通道各 1,032,768 点测量记录了 352 次折线路径变化，401 个 renderer 表面提交全部匹配到交换确认，对应约 49.9 次/秒。交换确认间隔 P95 为 35.3 ms。原始 `compositor-trace.json.gz` 位于 `.cache/viz-compositor-position-398c5da3/compositor/`，SHA-256 为 `1ae768206a97b53320ca8aebd7463d698a82013b4209b86c2e1c03329ad365d7`。实际显示器呈现另取硬件反馈证据。 [Chromium 合成与反馈](https://chromium.googlesource.com/chromium/src/+/HEAD/components/viz/service/display/display.cc)

`SWB_LIVE_CHART_SURFACE=1` 从采样稳态抓取 Chromium 合成表面的 PNG，取 `position` 折线绘图区中段，避开游标和外框。绘图区移位、裁切或抓帧溢出时拒绝结果。停止抓帧后在独立空白页解码，收据只保留时刻、裁切和像素摘要。实时终端记录了 5.15 秒内的 259 帧，其中 233 帧与上一帧的折线像素不同，变化间隔 P95 为 50.0 ms。冻结终端记录了 6.05 秒内的 291 帧，其中 281 帧有变化，P95 为 33.3 ms。两轮均核对四通道百万点、录制和末帧源字节。抓帧时钟用于观测合成图像，实际屏幕仍按独立硬件证据验收。稳态收据汇总在 `.cache/viz-stable-position-398c5da3/summary.json`，SHA-256 为 `706db11d993cd998a4d7e6654c3ec021fb957c316e6dc6ab0d8fdc51ccd1b208`。 [Chromium 抓帧时间](https://chromium.googlesource.com/chromium/src/+/refs/heads/main/content/browser/devtools/protocol/page_handler.cc)

Windows x64 使用相同四通道百万点固定节拍，按基线、关闭 Nagle、复用未变折线图元、复用图元、关闭 Nagle、基线的顺序做六轮。两轮基线的路径间隔 P95 为 48.9 和 63.0 ms，两个候选分别为 48.4–51.3 和 48.6–48.9 ms。两轮基线的动画最长间隔为 50.0 和 416.6 ms，两个候选也分别出现 150.0 和 150.1 ms 的长间隔。两项实验均撤回，保留候选补丁供复查。

四轮浏览器诊断各匹配 489 个 Raw 批次。终端实时显示的三轮中，CDP 相邻消息间隔 P95 为 36.4–39.2 ms，页面观察间隔 P95 为 36.5–39.3 ms，页面事件时刻到观察函数 P95 均约 0.9 ms。冻结终端的一轮中，CDP 间隔 P95 为 29.7 ms，Worker 页往返 P95 由实时基线的 15.6 ms 降到 9.0 ms，预览返回到路径提交 P95 由 28.2 ms 降到 17.5 ms，折线路径更新 P95 为 39.0 ms。冻结仅作对照，正常验收保持终端实时显示。

临时 Host 写出探针分别在终端实时显示和冻结时匹配 489 个同一游标批次。写出间隔 P95 分别为 28.57 和 28.50 ms，单次授权后到 WebSocket 写完的 P95 为 1.25 和 0.94 ms。同两轮 CDP 批次间隔 P95 为 37.3 和 31.4 ms，页面观察到提交 Worker 的 P95 为 16.7 和 1.2 ms，预览返回到折线提交为 33.7 和 15.1 ms。继续追踪浏览器主线程中接收区刷新和图表提交的竞争。Host 探针及两项产品候选均只留本机复跑材料。

13 轮均核对四通道各 1,032,768 点、8,262,144 原始字节、独立 Raw、末帧来源和录制封存。另单独启用 CDP 模式，仍匹配全部 489 个批次，并从图表定位到实际接收区源字节。逐轮收据、候选补丁及临时探针摘要见 `.cache/viz-chart-websocket/summary.json`，SHA-256 为 `e5268c8e2b105f501dcca61218ab21fb638c2976bd77b00a7700cd82ac92d62d`。

#### 接收区主线程与关闭会话命令

Windows x64 以同一签名 TCP 和固定节拍采集实时与冻结终端的 CPU 样本及独立渲染轨迹。实时终端在 React 提交时同步跟随末行，读取视口高度、滚动高度及正文边界。已按构建文件的位置核对该调用，直接归入该栈帧的采样累计为 1,364.3 ms，冻结轮未采到该回调。独立轨迹中，实时与冻结的布局累计分别为 881.5 与 292.0 ms，样式重算为 884.5 与 44.3 ms，主线程 Paint 为 308.6 与 287.0 ms。这里的采样与时间线分别运行，均保持原有采集和录制负载。

仅跳过已同步处理的正文尺寸通知时，两轮滚动跟随候选的折线更新 P95 为 50.7 和 49.2 ms，相邻基线为 50.3 和 51.7 ms。另一次 CPU 样本中同步跟随仍累计 1,344.5 ms，候选已撤回。

接收数据原先会让关闭会话命令注销并重新注册，进而重新发布命令目录。现沿用当前注册，点击时使用最近一次已提交的会话、动作和权限。回归确认接收数据更新不再触发重新注册，撤权和同一会话换代后旧回调退出，新回调只关闭当前代次。四轮常规对照中，基线折线更新 P95 分别为 51.2 和 54.9 ms，候选为 47.9 和 47.3 ms，最长动画回调间隔分别为 149.9、200.0 和 50.0、66.6 ms。该改动消除了命令目录的额外更新，候选 CPU 样本中同步跟随仍累计 1,363.5 ms。继续优化实时收发时的同步末行排版。

14 轮真实 Host 对照均核验四通道各 1,032,768 点、8,262,144 原始字节、封存录制及末帧来源。关闭命令对照另外验证了图表到接收区的实际原字节定位。逐轮收据和源码摘要见 `.cache/viz-terminal-main-thread/summary.json`，SHA-256 为 `b8f6b84a545cc9cbb19cf5bc52bd1bc50182ea50ef7fe0615ad55049d0022446`。 [命令注册实现](../src/features/workbench/workspace-layout.tsx) · [工作台回归](../src/features/workbench/workspace-layout.test.tsx)

最终运行 177 项定向 Vitest 和 21 项无头 Chromium 回归。无头用例包含工作区连接与切换、百万点图表，以及四档缩放下的接收分隔线、时间戳和末行对齐，四档逐帧漂移均为 0 CSS px。

#### 长报文折叠与样式规则重算

基线浏览器轨迹中，142 个 React 调度回调各触发一次实际布局。第二次几何检查均未触发额外布局，累计约 0.74 ms。持续大块接收延长通知窗口的两轮折线更新 P95 分别为 61.8 和 49.5 ms，相邻基线为 49.5 和 49.7 ms，候选已撤回。CSS 内在尺寸补边在独立原型中从首次溢出后保持四档像素比的几何和选区相同，实际工作台的 11 项无头回归通过。其诊断轨迹仍有 133 次活跃规则集失效，实时基线为 127 次，候选已撤回。

普通 DOM 观察在实时场景未捕获到样式节点变化。Chromium CDP 探针按活动样式表匹配到反复创建的 177 字符规则，DOM 树将其定位到浏览器为原生 `details` 创建的 Shadow DOM。包含全部失效事件的轨迹超过 Chromium 缓冲区，改用常规渲染轨迹、CDP 样式表计数和有时限的 DOM 树快照分别取证。接收区与回放的长报文现用带 `aria-expanded` 的按钮控制展开，共用原有折叠区的边框、内边距、背景和圆角。HEX 复制、数值检查及选区定位从实际挂载的展开页读取字节。

最终构建的 CDP 诊断中，样式表新增和移除由基线的 129 次与 128 次降到 0。最终独立渲染轨迹中，匹配到的样式节点处理和规则集失效也为 0。四轮常规 Host 交叉对照中，基线折线更新 P95 为 49.2 与 49.5 ms，最终候选为 50.5 与 50.8 ms。同步末行布局和 60 FPS 继续验收。

2026-12-12，Windows x64 在相同真实 Host 上按基线、候选、候选、基线做四轮固定节拍对照。候选仅在缓存裁剪长 RX 记录时复用外层行节点，保留实际字节偏移和分页定位。两轮基线各有 117 和 122 次样式重算涉及 367 个元素，候选仍有 118 和 122 次。折线更新 P95 在基线为 47.4–47.6 ms，在候选为 47.1–48.9 ms，候选布局累计耗时更长，试验已撤回。四轮均核对相同的 8,262,144 原始字节、506 个 RX 事件、封存录制和末帧源字节。逐轮收据及补丁摘要在 `.cache/viz-row-shell/summary.json`，SHA-256 为 `f3c83ab80553a01e331a705cedb7d88a159f420022bfbd428d0f850aa06d6ec9`。

59 项定向 Vitest 与 9 项无头 Chromium 回归通过，涵盖键盘展开、分页、第二页 HEX 字节复制和查找、回放矩形及四档缩放的末行对齐。24 轮完整真实 Host 对照均核对四通道各 1,032,768 点、8,262,144 原始字节、末帧来源和录制封存。最终构建六轮还从图表回跳到实际接收区，核对末帧的选中字节。源码、候选补丁、临时探针和收据摘要见 `.cache/viz-follow-layout/summary.json`，SHA-256 为 `2a5f0791650c40f565c8b4dc8fe45dc14f648f2b961640f7c27fb9ad31ebd9ea`。 [长报文视图](../src/features/workbench/stream-long-record-view.tsx) · [分页回归](../e2e/browser/receive-history.spec.ts)

#### 收窄壳层样式匹配范围

工具浮层层级、侧栏拖拽和浏览器紧凑导航按实际直接子元素匹配，保留原样式优先级。持续接收新增和替换的节点由此减少相关样式失效检查。使用 `adbaa5d3` 基线和只修改两份 CSS 的构建，保持实时终端、四条曲线、独立 Raw、录制和末点字节回跳。Windows x64 使用 Chromium 156.0.8078.4，按基线、候选、候选、基线交叉运行。

关闭抓帧并启用布局和 Tab 诊断时，约 8.1–8.6 秒负载的样式重算累计由 904–1,155 ms 降至 158–161 ms。每轮 8 次可信按键的派发最大值由 13.9–18.3 ms 降至 4.6–4.9 ms。另四轮合成画面对照的折线路径更新间隔 P95 由 40.4–41.3 ms 降至 33.8–34.1 ms，`position` 绘图区像素变化间隔 P95 均为 33.3 ms。持续显示 60 FPS 和数据年龄继续验收。

八个成功收据均核对四通道各 1,032,768 点、506 条 RX、8,262,144 个相同字节、完整封存及末点来源。一次基线在同步 222 条后报告 `READER_OVERFLOW`，保留失败记录并在同条件下复跑通过。旧实验的选区节点标签断言在两组都没有匹配当前 DOM。现行三项接收选区、十项浮层及导航回归通过，另两轮对照的侧栏拖拽、浮层几何、通知层级和焦点恢复一致。汇总收据位于 `.cache/viz-style-scope-adbaa5d3/summary.json`，SHA-256 为 `cfa6f80d9d91f9abd9672f1d90a566c7cffc176f2355ce00ce9d862290a38879`。

#### Raw 投递计账与录制异常取证

Raw reader 用空 Base64 字段计算 IPC 封装，再加入已知的正文编码长度。持队列锁期间省去一次完整 Base64 的 JSON 扫描。预算以实际序列化交叉核对，覆盖要补位的载荷、16 KiB RX、转义及多字节元数据、TX 意图和 TX 回执。Raw 额度与录制完整性合计 65 项集成回归通过，百万条压力项按默认配置跳过。另通过录制入队前撤权的定向用例。

以 `3e5f8126` 为基线、`63a06ba0` 为候选，在 Windows 的同一 Chromium 和生产界面上按基线、候选、候选、基线交叉运行。四轮均核对四通道各 1,032,768 点、506 个 RX 事件、8,262,144 字节、独立 Raw、封存和末点字节回跳。图表 Raw 到达间隔 P95 为基线 31.4–34.0 ms、候选 30.8–31.5 ms。折线路径更新 P95 为基线 33.3–34.4 ms、候选 31.2–34.1 ms。这两组的延迟区间重叠。四轮均未重现录制溢出。收据汇总 `.cache/raw-frame-accounting-3e5f8126/summary.json` 的 SHA-256 为 `4b8eed2efb0da6105863e69b6f3561804ee13f67553164bf8cab923413096601`。

基准若在负载采样中看到录制终止，会尽量将所有者错误码、录制水位和阶段资源快照保存到独立输出的 `host-failure-receipt.json`，仍按失败退出。

Windows x64 另用独立基准把录制容量设为 2 MiB、预留设为 0。负载填充期间按 `CAPTURE_IO_FAILED` 退出，保留先前两次采样、录制队列峰值 4,523,576 字节及已写入、刷新、同步各 94 条的水位。基准进程按预期返回 101。此轮只验证取证流程，先前偶发的 `READER_OVERFLOW` 根因待查。复验配置及原始收据摘要见 `.cache/raw-frame-accounting-3e5f8126/capacity-limit-proof.json`，原始收据 SHA-256 为 `1b472e521e8be3cacdd260facad202b2233155d5de6e267cb929a9a863256959`。

候选 `63a06ba0b7ceaebd2f4d2295b8a16b3272ab92b5` 的签名 T06 标准软件负载另经原生作业复验。表中每个目标均完成六个场景及 18 项断言。独立比对了生产端、快速 Raw 读者、录制与签名解析器的字节和摘要，并核对慢读者缺口、派生游标恢复、队列预算和全部受管进程退出。Ubuntu 保持独立断网命名空间。

| 目标                | 负载时长（秒） |  接收字节 | 派生样本 | 控制往返 P95（毫秒） | 原始归档                                                                                              |
| ------------------- | -------------: | --------: | -------: | -------------------: | ----------------------------------------------------------------------------------------------------- |
| Windows x64         |        600.107 | 6,911,952 |      598 |               12.568 | [收据](https://github.com/YanChao001/serial-workbench/actions/runs/48963085088/artifacts/16613126145) |
| Ubuntu x64          |        600.043 | 6,911,238 |      600 |                1.482 | [收据](https://github.com/YanChao001/serial-workbench/actions/runs/48963085088/artifacts/16612815707) |
| macOS Apple Silicon |        600.104 | 6,910,959 |      541 |                3.615 | [收据](https://github.com/YanChao001/serial-workbench/actions/runs/48963085088/artifacts/16613171086) |
| macOS Intel         |        600.173 | 6,911,735 |      549 |                5.939 | [收据](https://github.com/YanChao001/serial-workbench/actions/runs/48963085088/artifacts/16613069777) |

四目标签名 T06 首轮的 Intel macOS 在签名解析器制包前返回 `Elapsed(())`。其余五个场景通过，T06 的三项断言均未运行，也没有负载采样。超时时专用 Host 进程仍在，随后由夹具回收。现有证据将超时定位到专用 Host 和控制客户端的准备流程。仅复跑同一候选的 Intel 作业，第二轮通过完整负载。本机另通过正式 Host 的就绪发布、客户端注册锁及启动凭据通过私有管道传递的三项定向回归。 [Intel 首轮原始归档](https://github.com/YanChao001/serial-workbench/actions/runs/48963085088/artifacts/16612207968)

### 连续接收正文布局（VIZ-02、DISP-15）

Windows x64 无头 Chromium 156.0.8078.4 在同一 1240 × 760 视口比较 `209b4f0c` 的界面资源与 `7cc253da`。每组接收三批，各重复三次。内联正文沿已有换行分段，后续批次继续追加到末段。两版的完整正文、跨批 UTF-8 解码、已有选区、整段原生选区、末行跟随及最终行高、滚动高度和滚动位置一致。

16 KiB 固定帧按文本显示时，第二批的 Chromium 布局累计用时从 334.7–405.6 ms 降至 271.6–327.6 ms，第三批从 841.0–859.1 ms 降至 366.4–583.2 ms。首批分别为 239.9–273.8 ms 和 246.6–332.0 ms。仅在第二批开始分段的候选出现 394.4–506.0 ms 的第二批布局，已撤回。16 KiB 多语言 UTF-8 的第三批从 18.6–19.7 ms 降至 5.6–7.3 ms。18 份逐次测量及其 SHA-256 汇总在 `.cache/receive-segment-comparison.json`，汇总摘要为 `b96b9ba295357e71a22cf542dec0cd5f18c6dcf04934313534f1a8a1a53ae155`。

同一 Host 以两种运行顺序各交叉测量两对。每轮核对四通道各 1,032,768 点、506 个 RX 事件、8,262,144 个原始字节、末帧来源及封存录制。按测试顺序配对，基线到候选的动画回调 P95 依次为 33.3 → 50.0、16.8 → 33.2、16.8 → 16.8、33.3 → 33.3 ms。最长间隔波动较大，逐轮数据、曲线更新间隔及 Chromium 收据摘要集中在 `.cache/receive-segment-cross-comparison.json`，汇总 SHA-256 为 `f302903d04fc5b6789d324e9482484b4942896aed482cc442cf9b8e7669ddeb4`。

候选的 74 项定向 Vitest 与 11 项无头回归通过。四档缩放下分隔线、时间戳和末行剩余距离的漂移均为 0 CSS px。考虑同屏动画回调的回退，撤回正文分段改动，保留三批浏览器回归。接收长帧、60 FPS、适用平台与正式发行继续验收。 [PR #276](https://github.com/YanChao001/serial-workbench/pull/276)

浏览器回归增加每批的 Chromium `LayoutCount`。Windows x64 对照 `2ebab97c` 与用相对位置补偿末行的候选 `10991d15`。直接用向上取整的位移在 1、1.25 和 1.5 倍缩放下出现 1 CSS px 跳动。改用最接近的整数后，四档缩放的分隔线、时间戳与末行距离均无漂移。三类正文的重排次数仍是首批 2 次、随后两批各 1 次。六轮固定帧交叉测量中，首批基线为 173.5–230.5 ms，候选为 177.8–204.2 ms。第二、三批的相邻对照均变慢，已撤回相对位置候选。逐次测量见 `.cache/receive-follow-layout-cross.json`，SHA-256 为 `88d1b5155d9495416af6e631b17856fdf05d03113bb94ba690b74a6553a458c5`。

既有实时同屏 Chromium 轨迹中，正文长帧前紧邻的一次布局耗时 3.5 或 8.1 ms，随后在动画回调与绘制准备阶段之间进行的正文布局耗时 339.2 或 165.3 ms。另用同一固定帧的三批 16 KiB 数据在独立 Chromium 文本容器中做字符类别对照。只在诊断样本中替换非空白 C0 控制字符和 DEL，首批布局测时由 184.1–215.4 ms 降至 70.6–85.5 ms，第三批由 648.9–676.4 ms 降至 167.3–183.8 ms。字符替换同时改变了正文高度。该证据用于定位排版开销，产品保留原文和原生选区。复跑脚本为 `.cache/receive-follow-glyph-diagnostic.cjs`，三轮结果为 `.cache/receive-follow-glyph-diagnostic.jsonl`，SHA-256 分别为 `48585a1827593e9867bec8da22d338fbe1ec2c85393d54516e32035f7cbfba4e` 和 `78d823faaab06d2ca0896ca6e369348c640cf37c99d320d2ab3abd891046aa30`。 [PR #277](https://github.com/YanChao001/serial-workbench/pull/277)

Windows x64 同源 Host 对 `76ca4a5e` 和仅由尺寸通知跟随的候选 `d92a7e57` 分别做一次 Chromium 采样。基线在 React 提交时的跟随回调累计约 1,444.5 ms 样本，最长布局 603 ms。候选最长布局为 264 ms，两轮四通道各 1,032,768 点、506 个 RX 事件和封存录制均通过。持续跟随回归观察到最多 119 CSS px 的漂移。末端滚动锚点的诊断把剩余滚动距离稳定为零，三档缩放仍有 0.625 CSS px 的分隔线漂移。这两种跟随方案均已撤回。两份布局轨迹位于 `.cache/live-chart-benchmark/t06-web-main-profile-20261208-071843/` 和 `.cache/live-chart-benchmark/t06-observed-follow-profile-20261208-072525/`，SHA-256 分别为 `1b46e62c1a674ebd25a110038af6a8a55df78f835a4cb71f8b66a9c1a7c0a062` 和 `83b31e852aa54ae8dd114fad2debc28463aecc932b697719f122ff7bd7d6ece3`。

只在接收内容首次撑满视口前延后布局读取的候选 `e0170408` 通过四档稳定像素检查。Windows x64 两组反向运行的常规四通道对照中，基线到候选的动画回调 P95 分别为 33.4 → 33.3 ms 和 16.8 → 50.0 ms。候选已撤回。四轮常规运行及另一次诊断采样均通过四通道各 1,032,768 点、506 个事件、8,262,144 个字节及独立读回和封存。收据与摘要见 `.cache/t06-first-overflow-cross.json`，SHA-256 为 `ed62f94682d9c970af567e9d6932d19449b1937de70d4b91f080552016a0fb8b`。

#### 相邻文本节点的连续追加验收

Windows x64 无头 Chromium 156.0.8078.4 在 1240 × 760 比较 `5fb29936` 和 `6949983f`。普通 RX 正文沿已有换行保留相邻文本节点，追加时复用已排完的节点。独立五类排版对照复现了换行块包装和控制字符字形设置引起的高度差异。预热控制字符的成本为 49.3–62.3 ms，首批仍需 135.6–146.4 ms。产品沿用原字体和换行规则。

三轮每批 16 KiB 的二进制样本中，首批累计布局时间为基线 163.9–544.8 ms、候选 155.9–313.5 ms，第二批为 310.0–423.6 ms 和 180.2–188.2 ms，第三批为 553.9–967.0 ms 和 249.8–308.1 ms。短多语言、16 KiB 多语言和固定帧各跑三轮，18 次均核对完整正文、跨批 UTF-8、整段原生选区和追加前选区。两版最终行高、滚动高度及位置一致。同一二进制接收区的两份无头截图 SHA-256 均为 `2019e219640e41c96d07a9525e9a41f7edc1ddf7a78c9ec29914a522621cf918`。

真实 Host 的签名 TCP 回环采用基线、候选、候选、基线顺序交叉运行。每轮保留四通道各 1,032,768 点、506 个 RX 事件和完整的 8,262,144 字节，校验独立 Raw 读回、末帧来源和封存录制。动画回调 P95 依次为 16.8、16.7、16.8、16.8 ms，最长间隔为 516.7、216.7、250.0、200.0 ms。折线更新 P95 为 59.7、52.5、55.7、52.8 ms。逐次结果和收据摘要在 `.cache/receive-text-nodes-comparison.json`，SHA-256 为 `8a903120c4a08a8feab6d3c4dc5f38fdfd4656db65d65a2c6a11cbe068aae344`。

49 项定向 Vitest、30 项无头接收历史、原始字节选区及尺寸回归和 9 次候选布局测量通过。四档缩放下分隔线、时间戳和末行距离漂移均为 0 CSS px。首批控制字符排版的长帧、T06 60 FPS、适用平台和正式发行继续验收。 [交付 PR #299](https://github.com/YanChao001/serial-workbench/pull/299)

#### 首批字形整形和同屏长帧

Windows x64 无头 Chromium 156.0.8078.4 用同一首批 16 KiB 固定帧做独立控件对照。正常换行时单次布局 158.4 ms，其中 `InlineNode::ShapeTextIncludingFirstLine` 为 154.3 ms。关闭换行后分别为 154.0 和 151.2 ms。字形整形含字体回退，现有轨迹无法单独量出字体检索时间。五种显式调整回退字体的候选均改变了接收区截图。复查脚本为 `.cache/receive-first-layout-probe.cjs`，留存正常换行原始轨迹 `receive-first-wrapped-trace.json.gz`，SHA-256 为 `bf10ec5dcaee7df5d199d2865dd44c6451ea4d0670843c2623a00760dde4a1d9`。 [Chromium 内联排版](https://chromium.googlesource.com/chromium/src/+/refs/heads/main/third_party/blink/renderer/core/layout/inline/README.md)

界面 `49afd7db` 在同一真实 Host 的四通道负载中以正常显示、隐藏内联正文、隐藏内联正文、正常显示的顺序交叉运行。四轮均完成每通道 1,032,768 点、506 个事件、8,262,144 字节、独立读回和录制封存。两次正常显示累计整形分别为 339.5 和 529.7 ms，最长布局中整形分别占 309.3／313.3 和 303.2／307.4 ms。两轮隐藏正文的诊断累计整形降到 29.7 和 32.2 ms，动画回调最长间隔从正常显示的 333.2、316.6 ms 降到两轮各 33.4 ms。逐次结果与收据摘要在 `.cache/receive-shaping-cross-comparison.json`，SHA-256 为 `a80a92e66875aa6fc31f666454e011f22b8301a31b9e09159b63ea3c91883867`。

独立控件按自然换行分批，用 9 ms 帧内目标动态调整批量。三轮首段可见时间为 16.7–33.3 ms，整批完成为 216.7–233.3 ms，同组一次排版对照为 166.6–183.2 ms。两组截图、末端位置和原生选区一致。分批仍有约 33 ms 帧间隔，产品保留当前渲染路径。后续需在实际工作台同时核对完整正文的呈现延迟、键鼠响应、缓存追赶和跟随位置，再复验 T06。分批逐次结果 `.cache/receive-first-adaptive-yield.jsonl` 的 SHA-256 为 `319fb8ec83231ce4fae824cabd40d6b761e4729a3d3f82c3d00046b7ced8fd61`。 [交付 PR #300](https://github.com/YanChao001/serial-workbench/pull/300)

#### 工作台分帧和连续正文追赶

在 Windows x64 无头 Chromium 156.0.8078.4 比较 `18058205` 和实际工作台分帧候选。候选只在实时跟随末行对含控制字符的长正文分帧追加。两版各通过 9 次短多语言、16 KiB 多语言和固定帧正文检查，核对完整正文、跨批解码、选区及末行位置。常规收据增加首次观察到正文和整批观察到正文各自的下一动画回调时间，用于区分 DOM 写入与随后发生的布局。

在 1240 × 760 工作台连续输入三批共 48 KiB 固定帧，并从发送区执行按键和鼠标点击。两版事件、原生选区和末行位置通过，最终截图 SHA-256 均为 `2019e219640e41c96d07a9525e9a41f7edc1ddf7a78c9ec29914a522621cf918`。反向复测三组的首段下一动画回调由基线 716.6–933.1 ms 提前到 149.9–183.2 ms，完整正文的下一回调则由 716.6–933.1 ms 延至 1,716.5–1,816.5 ms。按键操作往返在基线为 20.7–923.3 ms，在候选为 25.5–165.6 ms。点击操作往返分别为 5.4–24.8 和 6.6–78.7 ms。

同一真实 Host 四通道按基线、候选、候选、基线交叉运行。动画回调 P95 均为 16.8 ms，最长间隔依次为 1,149.9、66.6、50.0 和 183.4 ms。四轮均完成四通道各 1,032,768 点、506 个事件、8,262,144 字节、末帧来源、独立读回及封存录制。候选的整批追赶延迟增加，已撤回产品改动。实验补丁和用例保留为 `.cache/receive-staged-candidate.patch` 和 `.cache/receive-staged-interaction.spec.ts`，全部对照与收据摘要汇总于 `.cache/receive-staged-comparison.json`，SHA-256 为 `c1a8375a34fd9bd8321482d1b496442ebbf091f49d2bf012f81f0558fb67e8a1`。接收正文长帧及完整 T06 继续验收。 [交付 PR #301](https://github.com/YanChao001/serial-workbench/pull/301)

#### 固定帧首批排版与输入等待

在 Windows x64 无头 Chromium 156.0.8078.4 的 1240 × 760 工作台，以 `77fa935d` 为基线按 A/B/B/A 测量更细的 CR/LF 文本节点分段。36 次测试均核对完整正文、跨批 UTF-8、原生选区及末行跟随。固定帧首批排版为基线 149.2–185.1 ms、候选 149.7–196.6 ms，完整正文的下一动画回调分别为 200.0–233.4 ms 和 216.6–266.7 ms。末批下一动画回调从 283.3–349.9 ms 变为 266.6–399.9 ms。候选的独立容器收益在实际工作台未稳定复现，已撤回。独立换行块另有一行高度差，空白行及 CRLF 的跨块原生选区少了换行，同样未采用。

新增连续三批共 48 KiB 的工作台用例，通过首个观察到正文的动画回调通知控制端并发发出实际按键和点击。浏览器记录事件的接收与处理，控制端单独记录往返，计时后核对完整文本、原生选区和底部跟随，再切回 HEX 独立核对所有原始字节。三轮中 DOM 在 66.6–83.4 ms 显示完整文本，随后一帧是 633.3–716.6 ms。键盘往返为 596.8–666.3 ms，鼠标为 595.6–665.5 ms，三轮原始字节 SHA-256 均为 `b7dd7a642906d7dcc81d71d87e62ddf61f26b1e2f49c0fd2b7fd9b35450a036c`。当前测试区分 DOM 完成和可交互呈现，接收长帧及完整 T06 仍待优化和复验。

以 `pnpm test:ui e2e/browser/receive-layout-cost.spec.ts --workers=1 --repeat-each=3` 复验。修改验收用例后的 12 次检查通过，四档缩放的分隔线、时间戳和末行跟随复验均无像素漂移。实验补丁、36 份对照以及输入检查收据由 `.cache/receive-first-layout-evidence.json` 索引，汇总 SHA-256 为 `4faf9ad132c42a376bfcfe35a7231e041a19709a7036be01ef389ec9a49a1209`。 [浏览器验收用例](../e2e/browser/receive-layout-cost.spec.ts)

#### 优先响应输入的长正文追加

工作台在支持任务优先级的浏览器中，对实时跟随且含较多控制或替代字符的大段普通 RX 文本，先按原有换行显示一小段，再以后台优先级追加后续正文。正文沿用相邻文本节点及原有字号、换行、选区和末行跟随。停止跟随、冻结或打开搜索时同步补足当前正文，清空、来源替换和卸载取消旧任务。独立块和字体别名对照仍有像素或选择差异，保留原字体和行内排版。 [呈现实现](../src/features/workbench/receive-text.tsx) · [浏览器任务优先级](https://developer.mozilla.org/en-US/docs/Web/API/Scheduler/postTask)

Windows x64 无头 Chromium 156.0.8078.4 在 1240 × 760 按基线、候选、候选、基线分别测三次。48 KiB 连续固定帧的键盘往返从 581.8–666.3 ms 降至 156.9–333.1 ms，鼠标从 581.2–665.5 ms 降至 156.4–332.5 ms。最长帧从 550.0–633.2 ms 降至 183.3–200.0 ms。完整正文随后的一帧从 599.9–716.6 ms 变为 699.9–766.6 ms。单批 16 KiB 固定帧的首段随后一帧由 216.6–250.0 ms 提前到 99.9–150.0 ms，整批随后一帧为 249.9–283.3 ms。保留此方案以缩短长帧期间的输入等待，整批追赶仍需继续优化。每轮核对原生选区、滚动高度、末行和全部原始 HEX 字节。

签名 TCP 回环与真实 Host 也按基线、候选、候选、基线执行，四轮均实时显示终端并同时绘图和录制。各轮保留每通道 1,032,768 点、506 个 RX 事件和 8,262,144 个原始字节，独立 Raw SHA-256、两处游标来源、录制同步水位及封存完整性一致。首轮填充至百万点的计时段内，同屏动画最长间隔依次为 316.6、150.0、133.3、366.6 ms，折线更新 P95 依次为 49.6、51.4、49.7、50.4 ms。浏览器进程树采样 RSS 峰值依次为 722、734、732、731 MiB。实际折线更新与完整 T06 仍需达到 60 FPS，并完成适用平台验收。

通过 51 项定向 Vitest，候选通过 24 次无头 Chromium 检查，四档缩放均保存分隔线、时间戳和末行对齐。工作台和真实 Host 逐次收据、实验补丁及候选源文件摘要汇总在 `.cache/viz-receive-staging-evidence.json`，SHA-256 为 `bd9d03ec5afc80bf0d60931829016af90c01c5e0f15ceeffbe93c2e1e5dbfdd1`。 [工作台验收用例](../e2e/browser/receive-layout-cost.spec.ts)

最终候选在切换 ANSI 终端、字符映射或搜索时补足待显示的普通正文。连续接收与键鼠输入、ANSI、正则过滤、字符映射各做两轮无头 Chromium 检查，均通过。签名 TCP 回环再次核对四通道点数、独立 Raw、末帧来源和封存。该轮折线更新 P95 为 49.6 ms，动画回调 P95 为 16.7 ms。最终源码、构建产物及回执索引为 `.cache/viz-receive-staging-view-switches.json`，SHA-256 为 `fb059c24356d87504743e323b6ed853625014c6744ccd3fedda439c6757472e6`。

### 长记录翻页（DISP-15、PERF-06）

交付与验证见 [PR #279](https://github.com/YanChao001/serial-workbench/pull/279)。

以 `76ca4a5e` 和 `f2f8d41f` 查看同一条 524,299 字节 UTF-8 接收记录的第 9 页。Windows x64 无头 Chromium 三次由第 8 页翻到第 9 页，基线每次解开 699,088 个 Base64 字符，候选各解开 24 个。两版页码、绝对偏移和 `中LONG-TAIL` 一致。点击到正文写入 DOM 的样本分别为 1.8–3.9 ms 和 0.3–0.5 ms。复跑脚本为 `.cache/t06-record-page-probe.spec.ts`，两组 `record-page.json` 分别位于 `.cache/t06-record-page-probe-baseline/` 与 `.cache/t06-record-page-probe-candidate/` 的测试子目录，SHA-256 为 `cae6dafd0388ae78c575da90bc56facf51407bd12a0f4c5f953180345e9548` 和 `3ee186ade5af53e0e5330931df858a17e95708578a76ef341547ec38d20c6a31`。

`stream-long-record.test.ts` 覆盖晚页的 4 字节回看、跨页边界与跨原始块续接、正文内 BOM、无效和未结束的 UTF-8，以及旧 UTF-16 的跨页代理对。Windows 通过 54 项定向 Vitest 和 10 项无头 Chromium 回归，涵盖查阅、恢复页码、HEX 原字节选择、只读回放和四档跟随像素对齐。持续接收首批长帧、60 FPS 与 T06 适用平台继续验收。

### 长帧折叠（DISP-19）

Windows x64 无头 Chromium 用基线 `88e62e22` 复现分帧列表在用户点击前呈现完整的 600 字节 HEX。候选 `09e2f879` 默认显示长度、事件与字节范围。短帧 `DE AD` 直接显示，扫描摘要持续标明 2 个未成帧字节。键盘展开后依次核对三页的全部 256、256、88 字节。第 3 页保留超过 JavaScript 安全整数的精确偏移 `[9007199254741612, 9007199254741700)`。收起移除正文节点、保留摘要焦点，重新展开停在上次页，分页未新增扫描。浏览器复核了 420 × 460 和 1240 × 760 窗口。

原始流复验了 65,547 字节跨接收块长记录的部分数据提示、单页呈现、跨页 UTF-8 与 HEX 字节选择，以及返回记录时的页码恢复。发送失败夹具在折叠状态保留 65,537 字节、部分接纳和 IO_ERROR，正文仅在展开后呈现。分帧动作沿用授权并校验源范围与结果文件，展开从同一已验证结果取当前页。

55 项定向 Vitest、12 项 Node 分帧与签名归档回归、5 项无头 Chromium 回归、类型检查、生产界面构建及限定 lint 通过。基线和候选日志分别为 `.cache/disp19-framing-red.log` 和 `.cache/disp19-final.log`，SHA-256 分别为 `b981f8ad86988978ce3aafb502bc22c37113671a3c407f9f17b8c8cbf0e52d05` 和 `9c78e79d4e57a4dd4efe9f04ff4fb70a89649d761da89b8e7b3a5d443a95138e`。窄窗截图为 `.cache/disp19-final/` 用例目录中的 `framing-preview-narrow.png`。原生 WebView、其他适用平台和正式候选仍待验。 [交付 PR #287](https://github.com/YanChao001/serial-workbench/pull/287)

### 接收视图冻结（DISP-11）

Windows x64 用无头 Chromium 156.0.8078.4 和 `c64aab1d` 的界面资源，按[实时图表复跑步骤](#实时字段图表viz-02)设置 `SWB_LIVE_CHART_FREEZE_TERMINAL=1`，关闭源码跳转专项。真实 Host 通过签名 TCP 插件接收独立回环对端的数据，显示缓存为 1 MiB。冻结后只显示偏移 0 的 `SWBtrace` 及 8 B 计数。负载结束时仍保留这份快照，状态区提示待显示更新与缓存裁剪。恢复显示后，跳到缓存开头，首条 RX 记录的可访问字节偏移为 7,213,568，恰为 8,262,144 减去 1,048,576。缓存裁剪提示仍可见，读者或录制队列缺口提示未出现。

独立 Raw 读回连续的 506 个 RX 事件和 8,262,144 个字节，SHA-256 为 `2cee420f2ea20a3c1ce1e240db9b0a3afbcddf20ed4cdad124684ebc8ceaf83e`。录制正常封存，来源连续、容器完整，写入、落盘与验证水位均为 506。本轮收据在 `.cache/live-chart-benchmark/disp11-freeze-acceptance-20261208-075239/`，`host-receipt.json` 和 `browser-receipt.json` 的 SHA-256 分别为 `91400ee0f7b4c0cb0947907bbf8c459ab5561e033e9eae4f8b95e845b8075c7a` 和 `49b9137ebbd771f10bfeffb5ea2e0ec4e8beca3f876bd3a4ea3baa1fccbd7b4b`。

54 项定向 Vitest 和 4 项中英文无头 Chromium 回归通过，涵盖冻结、恢复、固定状态区及在冻结期间缩小显示缓存。四目标与正式发行的复验随 T06 里程碑。 [交付 PR #280](https://github.com/YanChao001/serial-workbench/pull/280)

### 查找与过滤的录制一致性（DISP-12）

复用[字符重映射的真实配对用例](#字符重映射line-10)，由签名 TCP 插件连接独立回环对端，并启动原始录制。无头 Chromium 在接收区启用正则并选定 RX 方向，核对仅显示匹配及隐藏匹配。两个过滤条件生效时，从 420 CSS px 宽窗发送 8 字节，对端校验后回送 9 字节 `FILTER-RX`。接收区确认有两条待显示更新，画面中 RX 和 TX 行均已隐藏。恢复显示后，核对 HEX 原始值，切回双向后恢复 TX 行。

Windows x64 使用 `5c9b71b2` 对应的界面资源。独立 Raw 查询与完整封存后的回放逐事件一致，包含两次 RX 共 26 字节及一次已接纳 TX 共 8 字节。录制来源连续，验证前缀为 4 条，包含 TX 意图。收据位于 `.cache/disp12-record-filter-isolated-20261208-080714/`，`host-receipt.json` 和 `browser-receipt.json` 的 SHA-256 分别为 `88f4b352b65725df76d38172f67c6675992935c5db3d57e5518a11044e347e72` 和 `f76928298df563ee14b46142076a3dcc9c00b64944986f0459e3e3ed2e833c39`。

为保留正在运行的百万行测试，使用与 `capture_api_host.rs` 字节相同的临时 Cargo 测试入口生成独立程序。复跑可通过 `SWB_TEST_MAPPED_CAPTURE_ASSETS` 指定已构建的界面资源绝对路径，默认用 `dist-web`。59 项定向 Vitest、2 项无头 Chromium 回归与 Host 全目标 Clippy 通过。浏览器回归另覆盖跨记录正则、TX 专用过滤、隐藏匹配、非法正则及原事件定位。其余平台按阶段候选集中复验。 [交付 PR #281](https://github.com/YanChao001/serial-workbench/pull/281)

### 多格式复制（DISP-13）

在 Windows x64 无头 Chromium 生产界面中，从相邻 RX 事件选择同一个 5 字节区间 `[9007199254741022, 9007199254741027)`，包含一个跨事件的 UTF-8 字符。核对夹具收到的剪贴板写入内容，包括普通文本、HEX、带时间戳文本、C 数组、Python bytes 和 Base64。普通文本分别按 UTF-8 和 Latin-1 解码。时间戳分别选来源时间和接收时间，来源时间缺失的事件回退到接收时间，字节偏移完整保留。

`bbdfedaf` 的界面资源可复现旧选区。选好字节后在复制按钮上按下鼠标，移出按钮释放并清除选区，再用 Enter 打开，旧版仍显示 5 字节供复制。候选 `861c9d6e` 的复制、数值查看、图表选区和显示选项共用激活处理。复核取消后的 Enter 或空格只读当前选区，正常点击仍能取得原选区，调整 HEX 排版不会恢复已清除的选区。写剪贴板返回失败时，保留当前格式与范围，重试得到相同字节。

61 项定向 Vitest、5 项 Chromium 回归、类型和限定 lint 检查通过。复跑用 `e2e/browser/receive-history.spec.ts`、`receive-context.spec.ts` 和 `protocol-learning.spec.ts` 的选区场景。旧版失败日志为 `.cache/disp13-selection-stale-baseline.log`。修复后 `.cache/disp13-copy-verified/` 的用例子目录保存 `selection-copy.json`，SHA-256 为 `60304c675cf2413df30fbd293e9a2f13437cb5a0810146db68e83b07e70fcb53`。真实系统剪贴板和其他平台随阶段候选复验。 [交付 PR #282](https://github.com/YanChao001/serial-workbench/pull/282)

### 行号、包号与原事件定位（DISP-14）

Windows x64 无头 Chromium 使用 `a72db32e` 的界面资源复现旧行为。两段连续 RX 分别为事件 3 和事件 4，合并后只显示事件 4。候选 `f06eabf8` 保持行 1、包 1，标明两个原事件。分别按事件号跳转并复制事件 4 的定位号，核对其原始偏移为 2。右键预览、书签和分屏从同一范围取得来源。长记录按第二段事件号直接打开第 2 页，保持大于 JavaScript 安全整数的原字节偏移。

发送意图及最终回执共用同一显示行和包号。最终回执到达后，仍能使用之前复制的发送意图标识定位。按方向过滤后跳转至留存事件，恢复未过滤记录，清屏或来源元数据淘汰后提示原事件不可用。可查阅的留存行和包仍可按各自编号定位。

宽窗英文与窄窗中文的只读归档夹具都验证了从已加载页面跳转、复制并粘贴完整定位号。原会话代次与事件号独立于回放会话和归档序号。66 项定向 Vitest、7 项无头 Chromium 回归、生产界面构建、类型及限定 lint 检查通过。旧版和候选日志分别为 `.cache/disp14-number-red-verified.log` 和 `.cache/disp14-location-browser.log`，SHA-256 为 `7e22b67fa36eec4819071661f9fe2d535bbf9fc14e6ef92b2c49691cf3e3c91a` 和 `bb17d0acdc3f9b6b2f1d7fe882f0d35e206ab9e07a83b241671810e9be3f36b0`。其余适用平台随阶段候选复验。 [交付 PR #283](https://github.com/YanChao001/serial-workbench/pull/283)

### 终端字体与 HEX 对齐（DISP-16、TERM-14）

Windows x64 无头 Chromium 从终端排版设置录入 20 px、175% 行高和比例字体。基线 `ddf4b506` 的两行对应列最大横向偏差为 26.15625 CSS px。初始 Canvas 判定把比例字体误判为等宽，候选 `3ac5da81` 改用实际浏览器文本布局校验可打印 ASCII 的字宽。回退场景和 1.5 倍显示缩放下的 24 px Courier New 场景，地址后的第一组 HEX、第二组 HEX 及 ASCII 栏偏差均为 0 CSS px，实测行距分别为 35 与 30 CSS px。行号、包号和事件号可见。实际鼠标跨行拖选后，两组均从同一字节偏移复制得到 `11 FF`。

设置回归核对中英文入口、保存值和发送区实际字体。ANSI 的连字开启和关闭均通过单元格选择及复制。154 项定向 Vitest、14 项无头 Chromium 回归、生产界面构建、类型及限定 lint 通过。持续接收在 1、1.25、1.5、2 倍显示缩放下的分隔线、时间戳和末行位置漂移为 0 CSS px。

正反对照日志在 `.cache/disp16-hex-baseline.log` 与 `.cache/disp16-hex-final-verified.log`。最终用例目录同时保存列坐标、复制结果及 `hex-typography.png`。比例字体回退和 Courier New 的 `hex-typography.json` SHA-256 分别为 `f37f2b299e4eb4d4f196357b0239d749cf46a97c94b5e436fe40bcdc5f2b6115` 和 `da77c10bf579d936caf664ada7546873de4485a493a1d97a48d977b59434ec2a`。其余平台与原生 WebView 字体渲染随阶段候选复验。 [交付 PR #284](https://github.com/YanChao001/serial-workbench/pull/284)
