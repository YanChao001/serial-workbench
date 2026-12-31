# 插件与市场验收

[专项验收目录](../acceptance.md) · [测试环境](../testing.md) · [需求账本](../feature-status.json)

[扩展授权](#扩展授权sec-07) · [签名运行时与 SDK](#签名运行时与-sdk) · [市场目录与归档](#宿主市场目录与归档fut-07) · [签名参考包](#签名参考包) · [终端参考包验收](#终端参考包验收) · [图表参考包后台采样](#图表参考包后台采样) · [自动化参考包后台应答](#自动化参考包后台应答)

## 扩展授权（SEC-07）

[#1872](https://github.com/YanChao001/serial-workbench/pull/1872) 用 `local install starts fresh` 在 364 × 448 中文深色、英文浅色窗口选定 Workbench，等待文件时按 Esc，立即重开安装框，再返回上次的文件。来源回到「本地文件 · 来源未经验证」，焦点留在选择文件按钮，文件为空且安装不可用。再次选定 Workbench 后仅取消文件选择，来源保持不变。退出后焦点回到安装入口，两次均无安装请求。系统文件窗口另验。

[#1671](https://github.com/YanChao001/serial-workbench/pull/1671) [中英插件回归](../../e2e/browser/plugins.spec.ts)中，筛选同名包只剩一项，360 × 280 中文撤销、740 × 280 英文授权及两种语言卸载时，标题、插件 ID 与取消按钮均完整可见。展开权限后仍可核对 ID 和操作。Esc 或按回车取消后回到原按钮，未提交请求。撤销执行信任和来源信任均使用危险操作样式。另验来源变化、同包撤权和刷新失败时关闭旧确认并定位提示。共用[滚动焦点](../../src/lib/overflow-tab-stop.ts)复查[蓝牙、TCP、本地管道、UDP 与 WebSocket 预览](../../e2e/browser/plugin-transport.spec.ts)。

软件验收已通过。插件按本机用户权限运行，Host 的能力检查只约束通过 Host API 发出的请求。

- 从已安装列表或市场进入「安装插件」。选取 ZIP 后核对来源、文件名和大小。更换文件时取消应保留原文件，关窗后晚到的选择无效。变更来源密钥或已安装清单后重新核对。长按 Enter 移焦不安装，再按一次仅提交一次。首次安装保持停用。
- [插件页回归](../../e2e/browser/plugins.spec.ts)延迟安装回执，关闭后保留用户当前页和搜索焦点。前台成功打开详情，失败原位重选。复验[模板入口](../../e2e/browser/session-templates.spec.ts)。在独立桌面环境用[参考插件](../../e2e/specs/reference-plugin.mjs)复核系统文件选择器、返回焦点和明确安装。
- [运行状态回归](../../e2e/browser/plugins.spec.ts)覆盖已启用但未运行、启动、运行、停止、失败和归档不符。列表不逐项查询后台，启停过渡期间只轮询运行状态。刷新失败时旧工具不可操作，重试后核对分析草稿。启停后焦点移至下一可用操作，用户已移焦时保持原位。
- 在「插件 → 管理来源」添加或撤销来源时，向发布者核对来源名、密钥名和完整公钥 SHA-256 指纹。取消不提交。添加来源用于核验签名，执行信任和业务权限分别核对。撤销后检查依赖该来源的后台退出。
- 在[插件页回归](../../e2e/browser/plugins.spec.ts)输入超长公钥或无效名称，原文保留，焦点落在首个错误字段。[#1916](https://github.com/YanChao001/serial-workbench/pull/1916) 来源保存成功后直接关窗，焦点应回到「管理来源」。重开后核对新来源可见、输入已清空。关闭已编辑的来源表单时，取消保留草稿，明确放弃后重开为空。长按 Enter 打开信任或卸载确认框，再 Tab 到确认按钮，重复键不得提交。松开重按仅提交一次。
- 导入含匹配脚本引用的配置，经过修订冲突、重新预览、应用、重开与选择运行目标，均不执行脚本。点击运行后仅提交一次，核对当前修订、引用、参数和目标。生成的脚本片段只写进编辑器。复验 `e2e/browser/plugins.spec.ts`、`workspace-configuration.spec.ts` 和 `trusted-script-tool.spec.ts`。
- 插件信任框按 Host API 的对象及权限说明请求。加载 [BLE 模拟器清单](../../packages/plugin-sdk/examples/reference-ble-simulator/manifest.json)，核对设备连接、主机信息两项，再展开明细逐组比对。会话收发、文件内容与元数据分开核对。这里只展示声明，确认执行信任不会代替业务授权。
- [市场查找与安装](../../e2e/browser/plugins.spec.ts)在中英文各返回两页同名同版本结果。组字不查目录，长按 Enter 只查一次。分页等待时按钮位置稳定，不重发查询。翻页后核对卡片和详情的包 ID。长按 Enter 打开详情再 Tab 到安装，不提交请求。松开后再按一次，核对唯一请求中的包 ID 和归档摘要。缩短窗口后，说明与正文一起滚动。
- 在[插件页回归](../../e2e/browser/plugins.spec.ts)中载入两个同名同版本包。按 ID 筛选到一个结果后，卡片、详情、信任、撤权和卸载确认仍应显示所选 ID。核对弹窗无障碍描述和窄窗换行。按 Esc 不提交操作，名称唯一时隐藏 ID。
- [执行信任与撤销](../../e2e/browser/plugins.spec.ts)使用同一发布者的两把模拟密钥，核对签名所用密钥名和可展开的完整公钥指纹。批准和撤销默认聚焦取消。升级扩大声明后，核对新权限及提交的归档与修订。确认后焦点落到「启用」，撤销后回到「信任此插件」。
- 只换来源指纹，保持安装修订不变。旧授权框应关闭并聚焦提示，失效来源不能确认或启用。后台仍报告运行时，旧工具不可操作，停用和撤销仍可用。恢复原来源后复核同一归档草稿。本地未签名包和[配对端随包视图](../../src/features/plugins/package-details.test.tsx)分别验收。
- 打开已安装插件的「信任此插件」，确认名称、版本，展开「核对归档 SHA-256」。预期摘要可留空。粘贴缺位或不匹配的摘要应提示并禁止确认，收起后仍然生效。取消后重开应清空。正确值兼容大小写和首尾空白，匹配时仍须明确确认。只向 Host 提交原插件 ID、归档摘要及预期修订，不自动启用。
- 在统计面板加载时打开「更多操作」，菜单应保持可用，不触发停用。打开卸载或移除来源信任的确认框，再从另一客户端撤权。分别核对安装清单和来源清单修订。修订变化后关闭旧确认，焦点回到更新提示。同一归档保留详情，来源表单保留草稿。刷新失败时「更多操作」禁用，按[插件排障步骤](../development.md#插件启动失败)重新加载列表，恢复后仍须重新确认。
- [#1796](https://github.com/YanChao001/serial-workbench/pull/1796) 保持归档和安装修订不变，打开卸载确认。核对名称、版本、签名来源及操作后果，确认读屏描述中后果只出现一次。另一窗口新增同发布者的其他密钥时保留确认，当前签名失去或恢复信任时关闭旧确认并聚焦提示。重开后按需展开原签名指纹，明确确认才卸载一次。复验用例为 `uninstall review tracks`。
- 另一窗口替换同 ID 的归档后，关闭旧确认和详情，提示重新选择，焦点返回插件搜索框，不提交卸载。用户重新发起的卸载只按最新修订提交一次。重装同一归档不应自动重开旧面板。以上场景用 `pnpm test:ui e2e/browser/plugins.spec.ts` 复验。
- Windows 隔离 Host 通过执行信任、撤权、子操作和结果交付测试。普通已授权动作直接执行，重放不重复执行，撤权后拒绝读取。停用保留执行信任，运行中的任务以 `CATALOG_CHANGED` 中断，线程退出后清理插件，另一插件仍能在原代次执行。用下节环境运行 `cargo test --locked -p serial-workbench-host --lib native_node_task_worker_disable_ -- --ignored --test-threads=1`。新增停用用例的跨平台回归随完整 CI 执行。

## 签名运行时与 SDK

### 四类扩展验收（AUTO-13）

**自建分帧器。** 按[离线示例](../../packages/plugin-sdk/offline.md#试用自建分帧器)构建 ZIP。运行 `pnpm test:ui e2e/browser/framing-tool.spec.ts -g "offline SDK framing"`，用包内处理器按 LF 拆分受控 TCP 数据。通过模拟 Host 在 420 和 1240 像素工作台核对 `lab.demo.frames.scan` 只调用一次，事件 [3, 6) 中能定位跨批帧 [18, 21)。切换回参考动作应清空结果、保留分隔符，不自动扫描。用同文件的 `removing the last frame parser` 撤下最后一个解析器。旧结果应消失，恢复后分隔符和字段定义仍在，扫描次数不变。组件测试另验接口兼容性、旧游标与错误回执。安装版的签名、撤权和卸载单独验证。

**视图与连接目标。** 在[插件详情](../../e2e/browser/plugins.spec.ts)打开多视图插件，样本数填 129，只有样本数提示错误。改为 4 后在打开按钮上按住空格，让同名会话重连再松键。焦点应回到连接框，重选前不发起采样。重选后核对默认范围、目标代次、视图 ID 和中英标题。另用[组件测试](../../src/features/plugins/plugin-view-launcher.test.tsx)核对两条连接剩一条时仍待选择、旧请求晚到不覆盖新任务、其他动作撤下时按钮名称不变。

**配对视图中断。** 在[无头视图测试](../../e2e/browser/paired-view.spec.ts)中先等隔离帧收到会话快照，再切断独立读取连接。提示应指向读取中断。用 Tab 到「重新加载视图」，长按 Enter 只增加一条读取连接，沿用原操作并重新核验资源。Esc 关闭后焦点回到原入口。主连接断开时显示重连提示，原入口失效时焦点回到可用位置。同一插件换运行代次时旧帧退出。主连接断开、视图失效或拒绝授权均不提供原位重载。用[组件测试](../../src/features/plugins/browser-plugin-view.test.tsx)核对加载时切换语言、主动停止后保留画面和关闭清理。

**运行代次和动作撤下。** 用 [视图组件测试](../../src/features/plugins/plugin-view-launcher.test.tsx)在同一会话打开图表。撤下无关导出动作时图表仍可读。撤下采样动作时关闭配对视图，若仍在等待启动则结束本次等待。恢复动作后旧视图不能自动重现，重新打开应发起新采样。同一归档换运行代次也应重新采样。

**配对打开随包图表。** 在没有用户批准来源的配对浏览器中，打开已启用并获执行授权的随包电压图表。Host 核验产品来源 `swb.product`，无需登记用户来源。选会话，从事件 17 采样 3 点，核对任务目标、参数和返回的视图归属。浏览器不显示桌面文件导出。用 `package-details.test.tsx` 对照产品清单和外部参考清单。缺失产品来源回执、来源未核验、停用或未获执行授权时隐藏入口。外部签名来源仍须匹配当前批准的来源、密钥 ID 和指纹。组件测试使用受控 Host，实际安装版配对开窗另验。

- 按[插件启动排障](../development.md#插件启动失败)核对错误提示。用 `plugin-error.test.tsx` 对照操作失败和详情中的九类运行时及后台错误。未知错误回退到通用提示，原始路径不显示。用 `pnpm test:ui e2e/browser/plugins.spec.ts -g "offline plugin diagnostics"` 核对中英窄窗。只显示当前归档的故障，重开详情不自动重试。安装包的运行时文件和依赖另按[安装材料](./release.md#安装材料与构建来源)验收。
- 在统计插件填写窗口参数和三组自定义 JSON。按 Esc 重开、切页返回或后台故障后手动重启，同窗口、同连接、同一归档应保留输入。切页后仍提示未保存。关闭详情后不恢复报告、不重跑分析。卸载重装、更换归档或连接应清空草稿，替换捕获轴只清空引用原轴的 XY 草稿。用 `pnpm test:ui e2e/browser/plugins.spec.ts -g "statistics drafts"` 复验。
- [市场升级和本地换包](../../e2e/browser/plugins.spec.ts)前如有未保存的分析输入或窗口参数，确认框列出受影响的面板名，隐藏输入内容。升级显示版本变化和发布者，选取本地 ZIP 时只提示可能替换统计插件。取消返回原按钮，长按 Enter 不提交，确认期间清单变化须重新核对。失败保留原稿，成功换包后新表单为空，不自动分析。卸载沿用一次确认。
- 市场只对更高版本显示「升级到」，同版不同摘要和降级仍不可提交。按[升级规则](../contracts/node-extension-v0.md#安装事务与执行信任基础)核对信任提示，完整权限以安装后的清单为准。[原生市场场景](../../e2e/specs/marketplace.spec.mjs)在独立桌面环境复查升级入口和回执。

[离线开发目录](../../packages/plugin-sdk/README.md#导出离线开发目录)用 `node --test scripts/export-plugin-sdk.test.mjs` 复验。测试搬移目录后从五个模板分别创建独立 ID 的插件。原示例与自建项目共十个包，逐包核对归档身份、资源和后台注册，执行图表采样和修改后的终端动作。对 BLE 原包和自建包分别调用发现及连接入口，按两份 JSON 验证 20 + 1 与 64 + 1 字节的通知、回显和关闭后读写，确认示例参数没有随 ZIP 分发。另查类型错误、非法 ID、未声明文件与拒绝覆盖。四目标预检选 `plugin-sdk`。

用 `pnpm test:ui e2e/browser/chart-view.spec.ts e2e/browser/plugin-transport.spec.ts -g "offline SDK"` 复验自建插件。[自建 BLE 插件](../../packages/plugin-sdk/offline.md#试用自建-ble-串口)分别用 JSON 和服务选择器连接。确认只有主动选择时才查询同包目录，刷新后须重选，异常目录禁止提交，切回 JSON 保留草稿。两种方式提交的 UART B 参数均交给新建 ZIP，核对 64 + 1 字节回显。

从新建的 `lab.demo.voltage` 离线 ZIP 读取清单、解析器和视图。在 420 px 工作台用键盘从同名的实时与回放连接中选中实时会话，核对返回焦点和请求中的会话 ID、代次。从事件 11 取 4 个样本。用实际请求参数驱动解析器，核对跨段样本、微伏精度、游标字节范围和中英文切换。安装版断网启动和签名能力另验。

**停止和继续等待。** 在上述[自建图表用例](../../e2e/browser/chart-view.spec.ts)中让任务排队。长按回车不能连带停止或恢复。停止等待后关闭详情，让后台开始采样。重开详情，确认会话和范围仍在，按空格才打开视图。核对采样只调用一次。[组件测试](../../src/features/plugins/plugin-view-launcher.test.tsx)另验桌面 CSV。停止后晚到结果不能弹出保存框，恢复原范围再续查只保存一次。临时读取失败保留入口，权限拒绝、动作撤下、任务失败、会话或插件换代清除入口。

图表、终端和 [HTTP 推送](./lan.md#单批-http-推送net-05)的连接选项显示设备名、会话 ID 和代次。同名设备按工作台目录补充来源，目录缺失时显示设备 ID。编辑图表范围后再打开另一连接，应保留原选择与范围。原会话关闭或换代后须重新选择，不能将旧范围用于新会话。推送面板在目录新增同名设备时保留已填地址，授权参数仍绑定原会话，不能自动推送。

[本地打包](../../packages/plugin-sdk/README.md#打包本地插件)用 `node --test scripts/pack-local-plugin.test.mjs` 核对归档内容、摘要、可重复构建和拒绝覆盖。准备固定 Node 运行时后执行 `node scripts/test-http-push-host.mjs`，核对安装回执与 SDK 输出 ZIP 的 SHA-256 一致，确认执行和启用后再用 Virtual Echo 验证[单批推送](./lan.md#单批-http-推送net-05)。

- **连接。** [管道](./connections.md#连接类型与能力conn-15)已验四目标 Host 和配对工作台的请求、响应及关闭。安装包使用 BLE 模拟器验连接扩展，另记真实蓝牙结果。
- **协议。** `cc9bfe0f` 的 [Windows](https://github.com/YanChao001/serial-workbench/actions/runs/50035054159) 与 [Linux](https://github.com/YanChao001/serial-workbench/actions/runs/50035046831) 通过签名分帧联测。撤销远端共享后卸载，动作从目录移除，旧请求被拒，原会话继续发送。同批 `native_node_uninstall_waits_for_other_package_recovery` 验证卸载等另一包恢复后只提交一次，重放取回原回执。该联测远端为 MCP。安装版另验停用恢复。停用分帧后目录撤下动作、旧调用返回 `UNSUPPORTED_CAPABILITY`。同一 Virtual Echo 会话继续接收 5 字节。重新启用后核对原两帧不变，第三帧来自同代次 RX 的 `[11,16)`，`framing_installed` 应包含 `stale_rejected=true restored_frames=3 restored_rx_bytes=16`。
- **控件。** [Windows 原生终端](https://github.com/YanChao001/serial-workbench/actions/runs/50031991292)开窗时读者额度从 8 MiB 增至 12 MiB，关窗后回到 8 MiB。独立回读关窗前、关窗期间及重开后的录制，共 3 次接收、69 字节。[四目标桌面桥](https://github.com/YanChao001/serial-workbench/actions/runs/49972330386)均记录同代次 69 字节。[四目标完整 CI `d6328c14`](https://github.com/YanChao001/serial-workbench/actions/runs/50071243520) 已逐平台核对终端三次订阅清理、同一图表任务两次清理，以及撤权后沿用原连接读取详情。[四目标候选 `681822cc`](https://github.com/YanChao001/serial-workbench/actions/runs/50511323836) 的 8 份浏览器收据均为 `done`。首次打开只点击一次，核对一次请求和一次接纳。完整流程结束后，`diagnostics.launchRequests` 与 `launchAdmitted` 在终端均为 3，在图表均为 1。复验时对照 `artifacts/reference-{terminal,chart}/paired-browser/` 中 Host 与浏览器两份收据。终端和图表撤权后都应关闭视图并撤下打开入口。由另一客户端撤权时，保持插件详情打开，核对已安装列表与详情随目录通知更新，无需手动刷新，工作台不提交管理操作。返回目录核对「等待授权」，再读详情。比较 `workbenchAfterClose` 与 `workbenchAfterRevoke`，两次成功读取应使用同一工作台控制连接。核对浏览器实际收到的归档摘要和 Host 会话身份。详见[终端验收](#终端参考包验收)。
- **主题。** [四目标原生与配对浏览器](./desktop.md#签名主题)已验证同一归档的启停、卸载、重装和撤权。安装版 `24497c74` 在 [Debian](https://github.com/YanChao001/serial-workbench/actions/runs/50132858301)、[Apple Silicon](https://github.com/YanChao001/serial-workbench/actions/runs/50136011362)、[Intel Mac](https://github.com/YanChao001/serial-workbench/actions/runs/50136016084) 断网环境和 [Windows 暂存环境](https://github.com/YanChao001/serial-workbench/actions/runs/50134309767) 均通过配置写入、停用拒查和重新启用。核对 `theme_installed` 的归档摘要与签名收据一致。Windows 暂存保留网络，崩溃恢复另查 Host 重启测试。

[候选 `b504a10d` 的安装预检](./release.md#许可清单sec-06)中，Linux x64 的 Debian 包和两种 Mac 的 DMG 副本均通过七项断网测试及一项仅开放本机回环的 BLE 模拟测试。Windows 暂存允许联网，八项合并运行。检查 `installed-reference.log` 和分开运行时的 `installed-transport.log`，核对主题停用后拒绝旧查询并成功恢复，分帧恢复至 3 帧 16 字节，BLE 回传 41 字节且停用后撤下提供方。全新 Windows 断网实装另验。

### 运行时准备

先按[资源准备](../../resources/runtime/README.md)准备目标平台的正式资源根，用绝对路径设置 `SWB_NODE_RUNTIME_TEST_ROOT`；macOS 在构建前还须绑定同套 `SWB_NODE_RUNTIME_BUILD_IMAGE`。完整环境及执行顺序以[专项工作流](../../.github/workflows/runtime-preflight.yml)为准。按影响从下列入口选用，默认 workspace 的 ignored 项不计通过：

```sh
cargo test --locked -p serial-workbench-host --test node_packages verified_backend_ -- --ignored --test-threads=1
cargo test --locked -p serial-workbench-host --lib native_node_ -- --ignored --test-threads=1 --nocapture
```

前者经签名包安装、确认、启用运行实际处理器；后者覆盖撤权与提交竞态、恢复、父子任务、worker 故障、结果访问与 Raw/Capture 连续性。macOS 另跑 `cargo test --locked -p serial-workbench-host --lib native_macos_ -- --ignored --test-threads=1` 核验监护和实际退出。逻辑时钟推进、取消 ACK 与 OS 进程退出是不同证据。

托管定向复测启用 `runtime_preflight` 并选择单一 `runtime_preflight_target`。`runtime_preflight_suite=host-ipc` 先验真实 Host 启动管道、随包首次安装、重启和提交失败恢复，再运行串口写入入队后的轮转、派生和 Raw 管道及 Host 与 Node 自动恢复。`macos-signature` 在所选 macOS 架构运行已复现失败的后台用例及原生安装布局与启动故障。默认 `all` 执行基础运行时检查。安装布局、Windows 安装器与更新、Linux／macOS 离线安装及 macOS 签名诊断各用独立 suite。`runtime_preflight` 与 `native_preflight` 互斥。里程碑仍用同一候选的完整四目标工作流验收。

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

### 完整性与认证分离（SEC-10）

Windows x64 使用测试目录、临时身份和回环验证以下三类拒绝，软件验收通过。独立发行签名与真实设备另验。Rust 用例均在根目录执行 `cargo test --locked -p serial-workbench-host` 加表内参数。

| 失败场景                  | 复验入口                                                                                                | 结果                                                                                     |
| ------------------------- | ------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| RTU 分片跨页且 CRC 错一位 | `node --test --test-name-pattern "split CRC failure" scripts/modbus-live-slave.test.mjs`                | `frame.crc`，坏帧不改寄存器也不回复，同页下一帧正常                                      |
| 市场目录签名错一位        | `--test marketplace marketplace_rejects_wrong_signature_identity_invalid_metadata_and_time -- --exact`  | 原文、公钥和编码不变，拒绝原因是 `INTEGRITY_FAILED / catalogSignature`，恢复原签名后通过 |
| 包来源或公钥不符          | `--test node_packages rejects_unknown_source_wrong_key_missing_signature_and_weak_key -- --exact`       | `PERMISSION_DENIED`，本地导入不能自动获得来源信任                                        |
| 局域网双向指纹不符        | `--lib lan::tests::wrong_keys_and_incompatible_protocol_are_rejected_before_server_delivery -- --exact` | 交付请求前拒绝，`LAN_AUTHENTICATION_FAILED` 与 `LAN_PROTOCOL_MISMATCH` 分开              |

运行 `pnpm test:ui e2e/browser/plugins.spec.ts -g "market" --workers=1`。首次搜索遇目录标识不符、翻页遇签名错误时显示对应提示，清空旧结果和续页入口，不展示内部错误。修复来源后重新搜索可恢复。

### 宿主市场目录与归档（FUT-07）

[#1899](https://github.com/YanChao001/serial-workbench/pull/1899) [插件结果键盘复验](../../e2e/browser/plugins.spec.ts)覆盖中英文、已安装和市场页签。组字、Shift 组合键和空结果保留输入焦点。方向键只进入当前结果，详情关闭回原卡片。两列末行只有一项时可到达，改为单列后按新位置导航。市场第二页在途时只改首尾空格，已读项保留，续页正常追加，共两次查询，零插件变更。

[#1813](https://github.com/YanChao001/serial-workbench/pull/1813) [版本选择与筛选](../../e2e/browser/plugins.spec.ts)。从市场选择已安装的 0.1.2，Esc 回到卡片，加载更多、切到已安装再返回，卡片和详情均保留 0.1.2，主操作仍为管理。重新搜索才恢复首项 0.1.3。已安装列表按 0.1.2 命中、按 0.1.3 无匹配，退出详情焦点回到原卡片，全程未请求安装。390 像素中文窗的三个操作同排，1060 像素英文窗与搜索框居中对齐。

[#1747](https://github.com/YanChao001/serial-workbench/pull/1747) [核对发布者](../../e2e/browser/plugins.spec.ts)。360 × 460 中英文窗口单击只选中 64 位指纹，SHA-256 说明和来源另列，无横滚。打开时按住 Enter 不写入，主动复制只写指纹，等待时重复按下不重交。受控剪贴板拒写后就地提示，焦点保留，可重试。Esc 回到核对按钮，重开不显示旧回执，不触发插件操作。复验[帮助链接](../../e2e/browser/help-command-targets.spec.ts)及[配对码](../../e2e/browser/browser-access.spec.ts)。

[#1745](https://github.com/YanChao001/serial-workbench/pull/1745) [版本与操作](../../e2e/browser/plugins.spec.ts)。选中本机已安装的同一归档时，版本旁直接显示「管理已安装插件」，只说明一次已安装状态。410 像素中文窄窗下两控件底边对齐，Tab 从版本进入管理按钮。英文窗口切换到旧版，外框位置和大小保持稳定，管理入口消失，禁止降级并说明原因。同版不同归档仍显示摘要差异，卸载后可重新安装。另验短窗长描述、版本切换、安装等待和取消。

[#1744](https://github.com/YanChao001/serial-workbench/pull/1744) [市场详情的三层返回](../../e2e/browser/plugins.spec.ts)。410×640 英文窗口从市场打开已安装详情，再进入卸载确认。初始聚焦取消，按住 Esc 只退到「更多操作」，再次按住只退到「管理已安装插件」，第三次按下回到原市场卡片。组字 Esc 和 229 尾键保持当前层，未请求卸载、授权或启用。另验中文窄窗、入口失效和列表恢复。[共享弹窗](../../src/components/dialog.test.tsx)分别检查模态和非模态编辑，重复和组字 Esc 保留草稿及焦点，独立按键正常返回。

[#1725](https://github.com/YanChao001/serial-workbench/pull/1725) [插件搜索的输入法候选](../../e2e/browser/plugins.spec.ts)在中英文下用 Chromium 组字事件检查已安装列表、受控市场首页与延迟返回的下一页。预编辑不改变过滤条件，第二页返回后不抢焦点。取消组字保留首尾空格和两张同名卡的不同 ID。确认新字才清空旧结果，另按 Enter 只查询一次。全程无安装、启用或删除请求。另在启用失败用例核对两条错误通知的底色和边框一致，按 Alt+T 展开后标题对齐。

[#1673](https://github.com/YanChao001/serial-workbench/pull/1673) [插件市场的安装与取消](../../e2e/browser/plugins.spec.ts)使用受控下载。退出、重开详情再改搜索词，切到已安装页后仍能核对提交时的包 ID、版本并取消一次。取消请求受理后按钮禁用，等待原任务回执。360 像素中文深色窗口里，等待中的按钮位置不变，终态留在状态文字。英文浅色窗口里，等待期间移到搜索框，回执不抢焦点，缩到 320 像素仍能关闭结果。另验安装成功、切换版本和重新进入详情时不串用回执。

[#1672](https://github.com/YanChao001/serial-workbench/pull/1672) 用[已安装和市场列表](../../e2e/browser/plugins.spec.ts)对照末尾分别为 RX、TX 的长名称。340 × 460 英文深色窗口能读完名称、版本和待授权状态。打开详情后缩到 320 × 230，用 Tab 到达授权或安装按钮。市场包 ID 仍可见，Esc 后原卡片获得焦点并完整进入视野，未产生插件操作。另查中英文同名筛选与跨页追加、中文宽窗短名卡片高度和启停前后位置。

[#1618](https://github.com/YanChao001/serial-workbench/pull/1618) [中英插件搜索](../../e2e/browser/plugins.spec.ts)使用受控目录。已安装与市场共用搜索词，按 [Host 规则](../../crates/host/src/marketplace/api.rs)校验去掉首尾空白后的 256 个 Unicode 码点。255 个英文字符后追加一个补充平面字符仍可完整检索。再多一位时保留输入并说明限制，不筛选或提交前缀。更正后只按完整内容查询。翻页等待时改成超长词，迟到结果不得恢复。

在市场选择已安装的归档，按 Enter 打开「管理已安装插件」，核对本机声明和权限。刚安装的包也能直接查看，进入详情不授信、不启用。Esc 返回原按钮，保留搜索词、分页和所选版本。换成其他归档时不显示原包的管理入口、安装进度、取消操作和回执。在详情内需切回原版本才能取消，也可退出详情，从插件页的安装任务取消。两处都只取消原任务。明确卸载后返回搜索框，保留市场结果。

从仓库根运行 `cargo test --locked -p serial-workbench-host --test marketplace`。初始化 `marketplace/` 并将固定 Node 26.13.0 放到 `PATH` 后，用 `-- --include-ignored` 同时运行独立市场签发互通。测试使用隔离 Host 存储和临时目录，不需要公网服务。核对签名覆盖原始字节、目录身份与公钥、有效期、序号并发和重启后的回退拒绝。搜索核对兼容版本顺序、中文与全角检索、评分时间和公开讨论出处。

插件市场用键盘打开首项，关闭详情后 Tab 到“加载更多”。按 Enter 后焦点应移至第一张新增卡片。等待期间重复按键只请求一页，移开焦点后结果返回不抢焦点。翻页途中切到设置页再返回，保留搜索词与已读卡片，不自动联网。手动续页后，旧响应不得追加卡片或解除新请求的等待状态。续页验签失败时清除旧结果，回到搜索框重试。中英文宽窄窗口见[插件页回归](../../e2e/browser/plugins.spec.ts)。

SDK 兼容验收在同一签名目录中列出 `"0.1"`、`"0.2"`、`"0.3"` 和未知兼容值。核对当前 Host 选择最新的兼容发行，以及 SDK 值变化或同代际升级新增具名执行资源后重新确认执行信任。隔离 HTTPS 验收下载 SDK 声明不符的归档、错误声明为 `"0.1"` 的固件首字节规则和目录错标为 `"0.2"` 的具名映像，确认拒绝时安装记录保持原样。再用声明相符的目录安装同一份归档。安装记录验收核对旧 Host 拒绝未来格式并保留原件。新版在移除最后一个需要格式 `"3"` 的包后恢复到相应的格式 `"2"` 或 `"1"`。

Windows x64 隔离对照使用 `ac4a65a1` 的 Host 和 CLI，以及两份一次性签名的测试包。两份归档分别声明 SDK `"0.2"` 和带首字节规则的历史 SDK `"0.1"`。新版经实际本机 IPC 安装后，修订从 12 增至 13，格式从 `"1"` 变为 `"2"`。旧版均返回 `FUTURE_FORMAT`，SQLite 安装字段及各自的全部包文件逐字节一致。新版卸载后，修订为 14，格式恢复 `"1"`。旧版重新读到原有 12 个包，初始安装内容及 101 个包文件保持原字节。隔离收据 `.cache/market-sdk-compatibility/downgrade-proof/compatibility-roundtrip-receipt.json` 记录新旧二进制和测试归档的摘要。约 32 MB 的历史双平台 esptool 测试包在旧调试 Host 达到 30 秒安装上限。正式目录及实际归档的安装耗时继续按发行专项核对。

SDK `"0.3"` 在 Windows x64 用同一独立 profile 逐次安装签名的 `"0.2"` 包和声明具名映像的 `"0.3"` 包，再逐个卸载。真实本机 IPC 写入格式 `"1"` → `"2"` → `"3"` → `"2"` → `"1"`，修订由 12 增至 16。新版重启可读格式 `"3"`。支持 SDK `"0.2"` 的旧 Host 重启后返回 `FUTURE_FORMAT` 并保留原件。两次卸载后旧版分别读回格式 `"2"` 和 `"1"`，正文和插件文件逐字节对照各自的原始状态。工具未启用。收据在 `.cache/linux-named-image/roundtrip/restart-proof-p0ilmxtl/receipt.json`。

下方 Windows 市场结果为早期候选证据，本机 `.cache/` 日志供原环境复查。当前软件状态查[四目标验收](#fut-07-software-acceptance)。 [早期交付 PR #126](https://github.com/YanChao001/serial-workbench/pull/126)

Windows 的归档用例核对来源未获认可及已撤销时拒绝、归档字节变化及清单版本不符时拒绝、同源相容升级继承启用和执行信任、扩张用途后要求重新确认。独立市场使用固定 Node 的五项检查也通过。Host 初次归档集成日志在 `.cache/host-marketplace/windows-host-upgrade.log`。

本机操作入口用 `market search`，配置方法见[宿主市场来源](../development.md#宿主市场来源)。Windows 的七项 `marketplace` 集成测试通过，其中实际 IPC 核对普通身份、缺失配置、HTTP URL 和将来配置格式的拒绝，签名目录核对两页评分投影与摘要变化。另有一项隔离 HTTPS 测试通过，覆盖临时 CA 信任链、未受信证书、分块响应、重定向、压缩及超额数据。用 `cargo test --locked -p serial-workbench-host --test marketplace_https market_https_checks_tls -- --ignored` 复验传输边界，机器上需有 OpenSSL 3 或将 `SWB_TEST_OPENSSL` 指向其绝对路径。日志在 `.cache/host-marketplace/https/windows-https-tests.log`。公开正式目录、独立原生桌面和跨平台发行继续验收。

同源 CLI 与 Host 在独立 profile 检查缺失配置、HTTP 来源、续页缺少摘要和选择 LAN 路由这四种调用，确认 JSON 错误及退出码。自有 Host 用 `host stop` 正常结束。带二进制摘要的收据在 `.cache/host-marketplace/https/cli-receipt.json`。

Windows 的联网安装用例在同一 Host 进程启用临时 CA，使用真实本机 IPC、回环 HTTPS 和签名 ZIP。普通身份和未经认可的来源均被拒绝。旧目录选择不触发 ZIP 请求。首次安装生成停用包，重试返回同一操作且仅下载一次。夹具批准并启用该包后，同源相容升级保留执行信任和启用状态。取消下载和撤销来源分别让服务端观察到连接关闭，两个失败路径均保留升级后的安装摘要和 revision 4。结果为 7 项市场集成和 2 项隔离 HTTPS 测试通过。日志在 `.cache/host-marketplace/install/windows-market-install.log`。

同源 CLI 冒烟取当前安装 revision 后提交独立操作。两个 CLI 进程复用保存的市场上下文和请求 ID，得到同一操作 ID。无市场配置的操作以 `MARKET_NOT_CONFIGURED` 结算，向已结算操作请求取消不改变终态。普通上下文、调用方提供的归档 URL 和对非市场操作的市场取消均被拒绝。隔离 Host 正常退出，候选二进制摘要与结果见 `.cache/host-marketplace/install/cli-install-receipt.json`。

Windows 无头工作台运行 `pnpm test:ui e2e/browser/plugins.spec.ts --workers=1`，10 项通过。1240 × 840 英文场景核对显式搜索、评分数量与时间、讨论 URL、分页摘要、公钥指纹、版本切换和准确安装回执。410 × 520 中文场景实测展开侧栏时的窄正文，收起后核对按钮可达。取消接纳时焦点移至等待状态，实际结算后在同一处读到取消终态，安装列表保持原值。无头场景使用受控 Native IPC，与隔离 HTTPS 集成共同取证。日志和宽窄画面在 `.cache/host-marketplace/workbench/`。正式目录、原生窗口和适用平台按阶段接续验收。

运行 `cargo test --locked -p serial-workbench-host --example stage_market_release`，按[整理市场发布候选](../development.md#整理市场发布候选)生成实际静态目录。Windows 8 项测试覆盖原样目录、签名、所有版本的归档、签名来源和清单、摘要不符、静态路径冲突、后续归档缺失时清理，以及过期前版的回退和同序号变更拒绝。独立 Node 签发工具使用临时目录密钥为实际 IO-15 ZIP 签发两个序号，候选工具保留原始索引、签名与归档字节，Node 搜索复核第二版摘要和包 ID。回环 HTTPS 用例读取候选工具生成的静态文件并经真实 Host 安装同一个 ZIP，之后运行 IO-15 收发闭环。日志及收据在 `.cache/host-marketplace/publication/`。正式目录仍需发行者签发，以及实际公开评分来源和 HTTPS 端点验收。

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

市场软件场景使用隔离 HTTPS、合成归档和测试签发材料，硬件验收不适用。正式发行需要公开目录身份、实际评分出处、正式签发和 HTTPS 端点。收到相应公开配置和签发归档后，按[整理市场发布候选](../development.md#整理市场发布候选)复核目录与归档的原始字节，再在正式端点复验搜索、安装和升级。

## 签名参考包

桌面 Rust 用例先运行 `pnpm build` 准备 dist。真实窗口使用[同源原生构建](./clients.md#原生桌面)。

## 终端参考包验收

[#1881](https://github.com/YanChao001/serial-workbench/pull/1881) 用 [long paired view title](../../e2e/browser/paired-view.spec.ts) 在 328 × 264 配对窗口核对长标题。标题最多两行，可悬停查看全名或从语言框按 Shift+Tab、End 读到末尾。读取中断后就地重试，切换英文后正文高度不变，弹窗和内嵌视图仍有完整名称，读取不重启，Esc 回到原按钮。宽窗短标题不占 Tab 顺序。

[#1814](https://github.com/YanChao001/serial-workbench/pull/1814) [配对端内嵌视图](../../e2e/browser/paired-view.spec.ts)。中英文下等待视图就绪时，从 960 × 640 缩至 360 × 320，侧栏自动收起，加载提示和关闭按钮完整可见。弹窗内 Ctrl+B 不改侧栏偏好。中断读取连接，按 Tab 到重新加载，Enter 后只重新附着一次并显示原会话。恢复宽窗并关闭，焦点回到入口，Ctrl+B 恢复生效。未发现需要修改的界面问题。

[#1754](https://github.com/YanChao001/serial-workbench/pull/1754) [监视器](../../e2e/browser/plugin-view.spec.ts)延迟返回首份会话信息，切换语言后核对等待文字和标题，快照送达才显示正文。[图表](../../e2e/browser/chart-view.spec.ts)分别阻断页面握手、会话回执和批次确认，另验插件提前停止。等待时 Tab 不进入未就绪页面。批次超时时，焦点从失效的样本表回到恢复提示。补送迟到快照并推进 10.5 秒，核对停止原因不变、只请求一次停止且不再拉取。

运行 `pnpm test:ui e2e/browser/plugin-view.spec.ts -g "offline SDK terminal"` 复验[自建终端](../../packages/plugin-sdk/offline.md#试用只读终端)。从同一 ZIP 加载后台和页面资源。核对 `lab.demo.monitor.open` 返回的会话 ID 与代次，再用对应快照驱动隔离页面。检查中英切换、跨批换行、收发与缺口显示、停止后保留正文且不再轮询。该场景使用受控页面外壳，安装和原生权限另验。

[监听视图](../../e2e/browser/plugin-view.spec.ts)显示会话、代次和设备。用空格或回车暂停显示并选中文本。按住回车，后台继续收取 RX、TX 与缺口，选区与正文位置保持不动。收到新数据后提示积压，超过 262144 个 UTF-16 码元后提示缓冲截短。切到「显示最新」再检查末尾和截短提示。暂停中停止读取可再显示最后收到的内容一次，焦点回到文本区。

隔离壳加载参考源码与离线 SDK ZIP，分别验证状态和停止读取。参考源码另验两种异常。会话代次错误时停止监听，保留此前合法数据。壳连接中断或视图被重载时移除旧页面。核对深浅主题、中英切换，以及 285 px 窄窗下用 Tab 进入长设备名、End 查看末尾。签名及原生验收另计。

[#1752](https://github.com/YanChao001/serial-workbench/pull/1752) 独立窗口异常停止后，先读原因和从工作台重开的步骤，再单击选中错误码。285 × 136 窗口用 Tab 聚焦提示，End 滚至代码，切换语言后代码不变。主动停止后仍可查看正文，若再重载隔离页面，应提示页面已变更，不能出现空窗、恢复拉取或再次请求停止。[图表](../../e2e/browser/chart-view.spec.ts)另验工作台结束视图、未知码保留原文、重开后只读新快照。

[#1753](https://github.com/YanChao001/serial-workbench/pull/1753) [配对端](../../e2e/browser/paired-view.spec.ts)在视图内聚焦后重载插件页面，提示从插件详情重开，焦点回到关闭按钮。加载期间聚焦语言选择器，10 秒内未收到就绪回复时，提示检查插件运行状态，焦点留在选择器。两者均不重新连接，Esc 返回原入口。另验单独的读取连接中断可就地重试，主连接断开或插件重启时不提供重试按钮。

可见画面和暂停期间的最新缓冲各保留至多 262,144 个 UTF-16 码元。裁剪到代理对中间时舍弃整个字符，保留同批其余文本。恢复时「仅显示最近数据」表示显示窗口已裁剪，原始流的缺口仍在正文单独标出。Host 录制不受影响。

AUTO-13 的只读视图使用 `pnpm test:ui e2e/browser/plugin-view.spec.ts e2e/browser/chart-view.spec.ts --workers=1` 核对隔离页面。快照到达前「暂停显示」和「停止读取」均不可用。收到数据后用空格键停止，核对焦点回到文本区，收发内容仍可复制，壳只请求一次 `VIEW_STOPPED`。推进 10.5 秒，确认不再拉取空页。图表停止时核对在途页面无法改写最后的表格。原生联测另核对独立读取资源回收、原会话继续收发及重新打开视图。

[SDK 异常回收](../../e2e/browser/chart-view.spec.ts)使用只显示错误的第三方视图，先确认它读到 `configuration_trial` 会话快照。分别让快照回调异步失败、语言回调同步或异步失败、派生页回调在确认前失败。每次都应在确认超时前发出一次 `VIEW_STOPPED`，10.5 秒后不再拉取，仍可查看首个错误。语言切换不等待快照回调完成。视图关闭后，快照的晚到异常不再报告。

[连接扩展断连](../../crates/host/src/capture/final_fix_tests.rs)用 `cargo test --locked -p serial-workbench-host --lib -- plugin_disconnect_during_write backend_fault_ --test-threads=1` 复验。受控对端经插件数据通道收到全部 5 字节后不回执即断开。核对 Host 回执与磁盘回读均为全范围未知，操作去重、旧代拒发、录制失败且前缀可恢复，读取预算归还。重开使用虚拟回环，新代发送成功，原操作仍为未知。另测断连与停录顺序、预留回收及普通订阅立即结束。已安装包另用 `remote-serial` 的 `tcp-owner-exit` 验证。

[连接包崩溃后重装](../../crates/host/tests/client_parity/node_transport.rs)使用独立测试配置。TCP 对端收到 4 字节后，插件进程在回执前退出。先确认设备消失、旧入口拒绝打开，再停用占用共享运行时的测试包并卸载故障包。仅解除测试故障，重新安装同一摘要的归档，重新确认执行并启用。核对设备和会话 ID 沿用、代次递增，旧代拒发，新代授权前拒读写。授权后核对 7 字节往返、Raw 来源和关闭重开，并回查原操作的未知区间未变。以 `remote-serial-tcp-owner-exit.log` 的单项通过和对端实收为准。[四目标 `7fe90d9b`](https://github.com/YanChao001/serial-workbench/actions/runs/50097713116) 的崩溃恢复用例均通过。Intel Mac 同批 MQTT 安装排队超时，按 Host 安装期限[复验 `e36a8f01`](https://github.com/YanChao001/serial-workbench/actions/runs/50102538991) 后明文、TLS 和重装均通过。实测对端收到 4 字节，Host 记录 4 字节未知。重装后第 2 代会话往返 7 字节，关闭后再开进入第 3 代。

「串口监听」通过公开 SDK 提供所选串口的只读收发视图。以同一候选的桌面、Host、CLI 和 MCP 在独立 profile 验收，真实窗口遵守[桌面边界](../testing.md#桌面边界)。收据记录包摘要、Host、会话代次和 Virtual 输入的字节范围及摘要。

终端源码位于 [SDK 示例](../../packages/plugin-sdk/examples/reference-terminal/)。先运行 `pnpm plugin-sdk:fixture`。签名工具读取单独准备的 32 字节 Ed25519 测试种子，输出 ZIP 和一行包含包摘要、来源 ID 和公钥的 JSON。保存 stdout 作为本轮签名收据，公钥用该收据核对。

已交付的签名参考包变更后递增版本，用原来源签发。验收包内修复时从上一版已安装状态升级，核对启用、执行信任和新的界面表现。

```sh
cargo run --locked -p serial-workbench-host --example sign_reference_terminal -- .cache/plugin-sdk/examples/reference-terminal/main.js <测试种子文件> <新ZIP绝对路径> terminal-reference local-acceptance
```

按[真实 Node 包](#签名运行时与-sdk)准备 `SWB_NODE_RUNTIME_TEST_ROOT`，将 `SWB_TEST_SIGNED_TERMINAL_RECEIPT` 设为签名收据的绝对路径。无头桥接测试使用文件选择夹具，覆盖实际管理事务、精确 Virtual 会话上的视图资源与 Raw reader、撤权和重新激活。测试关闭 reader 后继续录制，重开读取留存数据，并回放已完成的录制核对关闭前、中、后的 RX 字节与会话代次。嵌入式 Host 场景暂缓视图确认，用正常 Virtual Echo 输入验证缺口与后续数据，再核对协议上限的 TX 意图完整到达。Host 分段测试检查后段同长度篡改。无头 Chromium 测试载入实际壳脚本和 SDK 终端包，检查 sandbox 端口、确认序号、缺口提示、恢复后的内容、设备文字安全和 iframe 重载。原生窗口、实际产品客户端及平台差异按下面的场景验收。

将 `SWB_TEST_CLI_BIN` 和 `SWB_TEST_MCP_BIN` 指向同源的两个程序。无头桥接用例会在同一 Host 上对照桌面 reader、实际 CLI 和官方 MCP SDK 读到的会话数据与录制结果，再撤销 MCP 对该会话和录制的读取授权，复核 CLI 仍可读取。两个变量均缺失时日志会记录跳过这部分用例，四目标里程碑 CI 提供两个程序。

同时将 `SWB_TEST_TERMINAL_HOST_BIN` 指向按[发行资源布局](../contracts/runtime-distribution.md#安装布局与启动)准备、能自行定位固定 Node 的同源正式 Host 程序。正式进程用例在独立 profile 和无关工作目录启动该二进制，进程环境去掉 PATH，核对已持有的 Host PID 和实际 Node PID。签名终端共用管理、视图、录制和三入口断言，最后由实际 CLI 停止 Host 并等待真实退出。仅复跑嵌入式 Host 时，可用全名 `native_reference_terminal_install_enable_and_revoke_through_desktop_bridge` 选择用例。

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

同一次 Windows 签名场景用系统键盘输入 `Ctrl+=` 和 `Ctrl+0`，从真实 WebView2 controller 观察前台主窗和插件窗各自的放大与恢复。插件窗口在确认回读录制期间的输入后保留放大前后的原生截图。仅复验签名场景时，在[手动 CI](../../.github/workflows/ci.yml)设置 `native_preflight=true`、Windows x64 目标和 `desktop_e2e=false`。四目标里程碑继续执行基础桌面用例和参考包场景。

验收撤权后重新信任并启用同一个签名包。从恢复的目录入口新开视图，核对桌面连接的 generation 未变化、旧视图已关闭、新视图确认了关窗前后的完整 RX。Windows 还通过桌面控件把英语深色切换为中文浅色，待新视图确认读取后保存原生截图，和先前的英语深色截图一起核对。

需要从桌面核对录制正文时，用本地用户控制入口给桌面身份授予所选输出引用的 `content.read`。验证录制期间追加权限时，先开始录制，再提交这项授权。随后发送已知字节，停止录制并回放核对。Host 定向用例使用 `cargo test --locked -p serial-workbench-host --test capture_api_host`。同组还覆盖源读取或目标写入撤销后空闲录制的真实终态。

1. 在桌面插件页打开「管理来源」，认可测试来源。点击「安装插件」，选择来源和文件。核对列表显示插件名称、版本和「等待授权」，展开行核对签名来源。归档摘要通过 Host 回执核对。用普通 MCP 身份检查目录，再用正确的包摘要和当前 revision 请求确认执行信任。应观察到目录隐藏该动作、请求被拒绝，信任记录和 revision 保持原值。随后由本地用户确认同一份包并显式启用。
2. 用同一 Virtual 会话录制已知输入。为核对结果，给验收身份单独授予所选录制输出的 `content.read`。打开只读终端的隔离 iframe，关页后继续输入，再重开视图。核对录制覆盖关页前、中、后的字节及顺序，旧视图订阅已释放，新视图按快照与游标接续。慢读者或游标过期时应显示缺口或从可用录制补读，核对恢复区间，不能用屏幕最后一行推断录制完整。
3. 给三个入口的测试身份授予相同的目标读取范围，对照同一源、会话代次和字节区间的可见结果。选一个身份读取录制的结果引用，确认可读后撤销其内容权限。再次读取原区间和该引用，正文均应被拒绝，其余获准读者仍可读取。验证有副作用的动作时，用一次接纳的回执观察终态，独立调用分别核对接纳和实际执行次数。

保留同一桌面连接复查执行信任撤销及重新启用。签名终端桥接用例逐次对照实际 Host 目录可见性和传给窗口的目录变更通知。`pnpm exec vitest run src/providers/host-controller.test.ts` 同时检查旧连接通知和晚到目录页。

`pnpm test:ui e2e/browser/plugins.spec.ts e2e/browser/smoke.spec.ts` 通过受控桌面 IPC 检查安装页、按名称和版本识别插件、来源、信任后显式启用及失败提示。用例检查界面中的权限说明和实际意图携带的原包摘要，覆盖暗色和中文窄窗口。原生文件对话框和实际窗口按[桌面边界](../testing.md#桌面边界)验收。

## 图表参考包后台采样

[#1909](https://github.com/YanChao001/serial-workbench/pull/1909) [等待结束时松开按钮](../../e2e/browser/plugins.spec.ts)。中英环境按住“停止等待”，让排队采样进入运行，再在原视图按钮上松手。修复前两次打开同一图表，修复后只打开一次。新按空格可再次打开，沿用会话代次 2、起点 11、数量 4 的同一次采样。390 和 850 像素下等待说明与停止按钮完整可见，按钮关联说明。[CSV 导出](../../src/features/plugins/plugin-view-launcher.test.tsx)核对等待结束只调用一次保存，停止后继续查询原回执。[配对视图](../../e2e/browser/paired-view.spec.ts)核对关闭后焦点。

[#1831](https://github.com/YanChao001/serial-workbench/pull/1831) [插件详情采样范围](../../e2e/browser/plugins.spec.ts)。中英文受控环境曾在候选 8 未确认时调用采样。重连后选定会话代次 2，样本数选词时按住打开、确认 4 再松手，起点选词时按住 CSV、确认 11 再松手，两次均零提交。独立打开指定视图只调用一次，参数为起点 11、数量 4。390 和 850 像素窗口均保持两个视图同排、三种导出同组。[离线图表](../../e2e/browser/chart-view.spec.ts)另验 420 像素下打开、停止等待和继续。

[导出与任务复用](../../src/features/plugins/plugin-view-launcher.test.tsx)核对原会话候选失效、选词不替换已接纳任务、恢复等待不重复调用，以及明确提交后只保存对应 CSV 一次。系统输入法与原生文件选择器另验。

[#1755](https://github.com/YanChao001/serial-workbench/pull/1755) [图表候选](../../e2e/browser/chart-view.spec.ts)从暂停按钮按住回车，Tab 到样本标题，再次独立按下回车并移到统计标题。重复键不能展开下一项或收起刚打开的内容，组字确认不切换，空格仍可折叠。切换语言后保持暂停和游标可用。[终端](../../e2e/browser/plugin-view.spec.ts)从暂停移到停止再返回，继续读取并保留选区，松开后可单独停止。

[#1763](https://github.com/YanChao001/serial-workbench/pull/1763) 随包 0.1.3 和候选均在 [375 像素窄窗](../../e2e/browser/chart-view.spec.ts)按住回车从样本移至统计。只展开样本，焦点保留在统计。组字确认不切换，独立空格、回车和点击正常。[配对子帧](../../e2e/browser/plugin-view.spec.ts)长按只切换一次，滑块方向键和未消费的 Esc 仍可用。无头 Chromium 加载与桌面相同的[按键脚本](../../resources/plugin-summary.js)，桌面和 Host 已做离线编译检查。系统 WebView 与真实输入法留待独立原生环境复验。

先按终端参考包步骤运行 `pnpm build` 并构建同源 CLI 和 MCP，再执行 `pnpm plugin-sdk:fixture`。图表后台编译为单个入口，签名归档从该文件读取 `dist/main.mjs`。复用独立的 32 字节 Ed25519 测试种子和已准备的固定 Node。将签名 stdout 保存为收据，并把 `SWB_TEST_SIGNED_CHART_RECEIPT` 设为其绝对路径。`SWB_TEST_CLI_BIN` 和 `SWB_TEST_MCP_BIN` 分别指向同源 CLI 和 MCP 程序。

```sh
cargo run --locked -p serial-workbench-host --example sign_reference_chart -- .cache/plugin-sdk/examples/reference-chart/main.js <测试种子文件> <新ZIP绝对路径> chart-reference local-acceptance
cargo test --locked -p serial-workbench --lib native_chart_samples_exact_rx_from_the_signed_reference_package -- --ignored --test-threads=1 --nocapture
node --test scripts/reference-chart.test.mjs
pnpm test:ui e2e/browser/plugin-view.spec.ts e2e/browser/chart-view.spec.ts
```

在独立 Virtual Echo 会话安装签名包，确认执行信任后启用。核对签名清单的解析器通过 Host 目录可发现，跨 RX 事件拼成的样本携带实际事件游标与原始字节区间。CLI 和实际 stdio MCP 对照桌面桥的分页结果。验证普通身份的会话授权边界及撤销执行信任后的目录撤回。超长输入失败时保留原始输入和此前样本，用受控 SDK 输入验证未完成记录不会跨缺口发布。

桌面桥接用例在生产 Operation 运行中开启图表。首个样本发布前视图保持等待，输入两个完整样本后先读取这两项，再发送最后一段并经同一视图读完。重开后对照留存页，撤销执行信任后复查读页。用例还经真实 MCP 发起离屏 SVG、PNG 和 CSV 导出，核对同一结果引用的字节与桌面保存的文件一致。CSV 列出样本序号、十进制电压及确切会话的事件和字节区间。PNG 为 640 × 360，验证文件签名、分块校验、刻度及与 SVG 对应的采样像素。无头 Chromium 用实际壳和图表脚本验证 iframe 隔离、留存缺口、曲线与样本值。

实际图表窗口可在[手动 CI](../../.github/workflows/ci.yml)选择 `native_preflight=true`、目标和 `native_preflight_chart=true`。独立桌面上经插件页安装签名包，开窗后切回工作台发送一组电压。第一个样本获实际隔离 iframe 确认后关闭图表，再发送两个样本。回到插件页分别选择「另存为 SVG…」「另存为 CSV…」和「另存为 PNG…」，核对曲线坐标、CSV 样本与范围、PNG 画面和三个文件的摘要。Windows CI 通过实际系统保存对话框选择目标并记录焦点返回，其他平台由夹具提供目标。重开图表并核对同一任务的三项样本。随后让 runner 停止并重启持有的 Host，核对新进程和代次，以及重开的原生窗口随旧连接关闭。SVG、收据与原始日志保存在 `artifacts/e2e/signed-chart-*`。需验收图表的完整四目标候选设置 `desktop_chart=true`，Windows 桌面作业共用一套构建和固定 Node，并执行签名终端及图表场景。

## 自动化参考包后台应答

先按终端参考包步骤运行 `pnpm build` 并构建同源 CLI 和 MCP，再执行 `pnpm plugin-sdk:fixture`。复用独立的 32 字节 Ed25519 测试种子和已准备的固定 Node。把签名 stdout 保存为收据，将 `SWB_TEST_SIGNED_AUTOMATION_RECEIPT` 设为其绝对路径。`SWB_TEST_CLI_BIN` 和 `SWB_TEST_MCP_BIN` 分别指向同源 CLI 和 MCP 程序。

```sh
cargo run --locked -p serial-workbench-host --example sign_reference_automation -- .cache/plugin-sdk/examples/reference-automation/main.js <测试种子文件> <新ZIP绝对路径> automation-reference local-acceptance
cargo test --locked -p serial-workbench --lib native_automation_uses_exact_responses_and_keeps_capture_running -- --ignored --nocapture
```

用例在 Virtual Echo 会话核对两次应答和 RX 范围，再验证应答不符、收到前缀后超时、迟到应答和等待应答时取消。测试暂停一条设备回显，在观察到原始写入回执且越过配置的应答期限后放行。同一 Host 时钟核对实际到达时间，原请求仍结算为超时，迟到证据指回该请求和原始字节区间，后续步骤不执行。两条用例均从独立 MCP 身份送入竞争写入，检查原始流中的排队意图及租约结算后的实际发送。停止录制后逐字节核对 55 字节。真实 MCP 程序在同一会话另执行一步，CLI 读取同一结果引用并核对正文。撤销 MCP 的会话读取权限后复查结果读取工具和 CLI 的独立读取权。

`node --test scripts/node-backend-cancellation.test.mjs` 向实际 Node bootstrap 先发送带 `CANCELLED` 的 Raw 回执，并验证任务在收到取消控制帧之前已报告取消。真实 Host 中的授权复核、父动作终态和录制连续性仍由原生用例验证。

长脚本用同一签名包与运行时执行 `cargo test --locked -p serial-workbench --lib native_automation_long_script_survives_caller_disconnect_and_settles_workers -- --ignored --nocapture`。实际 MCP 以独立模式接纳六轮脚本，关停发起进程后观察任务进度继续推进，重新连接后通过 MCP 和 CLI 读回同一结果。第二次运行在观察到首轮完成且 worker 仍存活时提交取消，分别核对接纳与终态、未提交后续子项、worker 实际退出以及录制的原始字节和会话代次。

完整四目标 CI 的原生 runtime 验收步骤使用每个目标实际安装布局，构建、签名并运行终端、图表、自动化和 MDF4 四个参考包的无窗口用例。产物分别保留在 `artifacts/reference-terminal`、`artifacts/reference-chart`、`artifacts/reference-automation` 和 `artifacts/reference-mdf4`。各平台的原生窗口和实际离线安装遵循阶段出口另行验收。
