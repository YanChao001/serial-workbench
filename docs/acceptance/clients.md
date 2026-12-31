# 客户端与工作区验收

[专项验收目录](../acceptance.md) · [测试环境](../testing.md) · [需求账本](../feature-status.json)

[原生桌面](#原生桌面) · [本机 HTTP 控制](#本机-http-控制) · [会话配置包](#会话配置包conn-06) · [工作区打开与恢复](#工作区打开与恢复sess-02) · [复现实验包](#复现实验包sess-09)

[会话模板](#会话模板sess-03)

## 工作台命令搜索（UX-01）

[#1883](https://github.com/YanChao001/serial-workbench/pull/1883) 用 [short palette](../../e2e/browser/shortcut-reference.spec.ts) 在中英文大字号下选中末项，窗口从 1050 × 700 缩至 350 × 238。快速操作高亮项和速查当前改键按钮仍完整可见，可主动滚回首项。改键按钮的无障碍名称包含可见文字与命令名。F1 与 Ctrl+K 切换后按 Esc，发送草稿和焦点保留，未发送或新开窗口。

在工作台按 Ctrl+K 输入工具名称。完整标题优先于其他命令的模糊关键词。打开工具只进入对应界面，发送、脚本执行和线路变更仍需在工具内操作。

[#1595](https://github.com/YanChao001/serial-workbench/pull/1595) 选中的命令被撤下或操作目标变化时，应保留搜索词与焦点，提示重新选择。在用户修改搜索、用方向键定位或明确点击前，Enter 不执行替换项。

- 在[双会话](../../e2e/browser/rule-trigger.spec.ts)的 B 草稿中搜索 A 的等待规则。A 命中后按 Enter，面板仍打开。方向键重选后可查看匹配记录。Esc 返回，B 草稿不变，无额外规则或串口发送。
- 在[两个视图](../../e2e/browser/workbench-command-search.spec.ts)选中「关闭其他视图」。第三个连接的回执使当前视图切换后，按 Enter 再退出，三个视图都保留。同名的替换命令、组字与重新搜索见[组件测试](../../src/components/command-palette.test.tsx)。
- [插件命令](../../e2e/browser/plugins.spec.ts)按包 ID 区分同名插件。替换归档后不能用旧结果选择新包，包查询拒权后内置命令仍可用。
- 打开 ANSI 键盘发送，搜索「运行状态」并回车。焦点进入工具，Esc 返回工作区菜单按钮，对端应收到零字节。改绑后另验 [Ctrl+K 回到终端](../../e2e/browser/ansi-screen.spec.ts)。
- 搜索「打开回放」或「模拟录制对端」并选择录制，分别核对只读回放的目标和模拟会话的输入区。两者都不向串口发送字节。远端回放从共享录制中选择。见[回放测试](../../e2e/browser/replay-layout.spec.ts)。
- 搜索「打开」及设备名，选中「定位到」结果只移动焦点，在按钮上再次按回车才打开设备。列表过期时提示先刷新。连接恢复繁忙或目标变化后，旧命令不得重试。
- [重连与访问恢复](../../e2e/browser/session-reconnect.spec.ts)中，分别定位「停止重连」和「查看设备绑定」。定位不关闭会话，确认停止只关闭原会话代次一次。连接访问被撤销后搜索「恢复连接访问」，先定位工作区菜单，展开后仍须手动选择恢复项。
- 在发送框留一段草稿，用 Ctrl+K 选择「新建视图」，新视图草稿应为空。选择「关闭视图」回到相邻标签，原草稿保持不变，全程只建立一次连接。
- 打开两个视图，用 Ctrl+K 保存当前布局，再关闭其他视图，应保留选中项。关闭全部视图后不再显示批量关闭命令。关闭视图不应关闭会话、发起连接、发送数据或覆盖已保存布局。切换标签或工作区修订后，旧命令失效。
- 工作区已加载时，即使没有名称，也能搜「导出工作区文件」进入「工作区 · 文件」。选中命令只展开菜单。按 Esc 回到文件按钮，再按 Esc 回到工作区菜单。标题栏的「文件」菜单另用设置与退出命令。
- 未连接时搜索「控制线与回执」，应看到禁用原因。打开可控制的会话后重新搜索，入口可用。仅原生环境支持的工具不在浏览器显示。
- 桌面端搜索「局域网连接」。连接远端后可搜索「共享录制」，Esc 返回工作区菜单。保持搜索框打开并断开远端，目录入口应消失，重连后只恢复一个。仅撤销某条录制时目录仍可用，已撤权内容必须清空。见[局域网模拟用例](../../e2e/browser/lan-access.spec.ts)。
- 从工作台或插件页按包 ID、原始名称或本地化名称搜索已安装插件。同名项用包 ID 区分。回车只打开详情，未信任的插件仍需明确授权。搜索后若连接或包摘要变化，应提示重新选择。目录读取被拒绝后不得复用上次的搜索结果，内置命令仍可用。见[插件搜索测试](../../e2e/browser/plugins.spec.ts)。
- 撤回关闭会话权限后，旧命令必须立即失效。同一会话 ID 换代并重新授权后，只有新命令能关闭新会话。见[工作台会话测试](../../src/features/workbench/workspace-layout.test.tsx)。

[中英文模拟用例](../../e2e/browser/workbench-command-search.spec.ts) · [工具目录](../../src/features/workbench/workbench-connection.tsx)

## 原生桌面

按[桌面边界](../testing.md#桌面边界)安排运行环境，再运行 `pnpm e2e:build`。`pnpm test:e2e --interactive --skip-build` 执行 `fresh`、`persisted` 和 `centered` 三个基础阶段。按需选择[签名参考包](./extensions.md#签名参考包)、[本机接管](./lan.md#本机接管)和[双 Host](./lan.md#双-host)的专项参数。用构建收据核对桌面及相邻 Host、CLI、MCP 同源，使用独立 profile。工作台重启场景核对旧实例退出、新 epoch、显式重新附着、订阅和未发草稿。 [运行器](../../e2e/run.mjs)

Windows 测试应用在初始化 WebView 前加入自己的 Job，runner 通过独立 profile 收据核对 PID 并按持有的进程句柄停止应用。应用退出关闭 Job 并回收子进程。启动失败或回收未知时保留现场。 [进程管理](../../e2e/process.mjs)

签名插件用 `pnpm e2e:build --with-node-runtime` 准备固定 Node 和同源工具。用 `pnpm test:e2e --interactive --skip-build --with-node-runtime` 复用时，runner 在开窗前重查构建收据中的资源、模式和允许的链接。 [终端参考包](./extensions.md#终端参考包验收)

WebDriver 命令报错前可能已触发原生副作用，按一次投递观察结果。日常可用独立 HTTP 夹具复验驱动配置，实际界面等待由只读状态确认。 [传输用例](../../e2e/webdriver-transport.test.mjs)

Native 刷新需观察旧文档被替换，再检查新窗口 IPC 就绪。同一阶段串行复用 profile，首个失败后保留现场；成功时核对实际进程退出、非空阶段日志及零意外 RPC 冲突。系统文件选择夹具、条件跳过和无头截图分别标明，不计为真实系统交互。

隔离插件视图须在各平台实际验证。Windows Wry 会把标记为仅主框架的初始化脚本注入子框架，Linux 的原生 IPC 请求也可能报告主框架 URL。验证子框架拿不到 Tauri 全局和通用原生 IPC，并检查导航、旧消息端口失效、关窗回收、焦点、语言、主题及缩放。 [锁定版 Wry 接口](https://docs.rs/wry/0.57.1/wry/struct.WebViewBuilder.html) · [插件视图契约](../contracts/node-extension-v0.md#5-web-ui-与客户端效果)

## 本机 HTTP 控制

AUTO-12 已通过软件验收。[Windows 虚拟回环](https://github.com/YanChao001/serial-workbench/pull/834)在同一候选验证 HTTP、WebSocket 和 LAN TCP，并对照真实 CLI 与 MCP。正式进程重启及授权保留见[既有进程联测](https://github.com/YanChao001/serial-workbench/pull/56)，双机和发行环境另验。附着拒绝核对 `supportedProtocolVersions` 和 `upgradeTarget`，实际收发比较源 Host、会话代次、游标和原始事件。三类入口使用各自的认证和当前 Host 授权。

```sh
cargo build --locked -p serial-workbench-cli -p serial-workbench-mcp --bins
cargo test --locked -p serial-workbench-host --test client_parity cli_client_and_official_mcp_share_virtual_session_events_and_receipt -- --exact
cargo test --locked -p serial-workbench-host --test http_control --test browser_pairing -- --test-threads=1
cargo test --locked -p serial-workbench-host --lib paired_host_uses_owner_session_for_tx_and_raw_and_unpair_closes_only_lan
cargo build --locked -p serial-workbench-host -p serial-workbench-cli --bins
node e2e/http-control.mjs <Host绝对路径> <CLI绝对路径> <新证据目录>
```

真实 CLI、MCP 和 HTTP 连接同一隔离 Host。CLI 按 5 项分页，核对默认首页、版本和动作唯一性。只读 HTTP 与 MCP 能发现公共查询，不能发现发送动作。CLI 取消独占租约后，三方核对原操作的取消终态，再核对同一会话的一笔发送、原始事件和回显。撤销读取权限后各自不能再读该发送回执，CLI 旧页返回 `CATALOG_CHANGED`。

LAN TCP 用 `cargo test --locked -p serial-workbench-host --lib stopped_caller_host_loses_its_interactive_lease_but_owner_settles_independent_tx` 验证双 Host 回环。独占期间取消一笔排队写入，发起人分开读取取消请求与原操作终态，同对端另一客户端不能读取该取消回执。释放后保留下一笔正常写入，两路读取端的原始回显应一致且不含已取消内容。

HTTP 监听器和配对浏览器 WebSocket 文件发送用例共用 [Virtual Echo 取消检查](../../crates/host/tests/support/control_lease.rs)。各自取得独占租约后经 `operation.cancel` 取消，分别核对取消请求成功、原操作取消、同一租约失效。浏览器随后在原会话发送选定文件范围，HTTP 在原会话核对获准的写入、同一请求重试、改参冲突、读页接续及撤权，并确认未完成的 HTTP 正文不会阻止正式 Host 退出。进程专项使用同轮且相邻的 Host 和 CLI，启动独立 profile，经继承管道取得 HTTP 入口，使用实际 CLI 授权、撤权和停止。重开时核对 Host 与 actor 保持、实例代次递增、旧凭据失效、授予范围保留以及两次进程退出。原始收据记录程序摘要，失败保留独立 profile 与进程日志。 [进程验收入口](../../e2e/http-control.mjs) · [HTTP 契约](../contracts/host-v0.md#本机-http-控制)

## 会话配置包（CONN-06）

### 视图图表绑定（VIZ-12）

[#1913](https://github.com/YanChao001/serial-workbench/pull/1913) [配置包导出与导入预览](../../e2e/browser/workspace-configuration.spec.ts)默认只显示图表通道与格式。展开后按需渲染仪表清单与着色定义，核对原文一致、窄窗不横溢、焦点可达，收起后卸载原文。

在工作区选择视图，核对「实时图表绑定」旁的视图名。添加或编辑 JSON、YAML 字段定义，应用后选择 1–4 个数值通道并保存。移除绑定时核对通道，确认并保存，再次导出应省略该项。

[编辑与取消](https://github.com/YanChao001/serial-workbench/pull/1495)可用 `pnpm test:ui e2e/browser/workspace-configuration.spec.ts` 复验。删除末尾括号后补回，输入应保留。超出 16,384 个 UTF-16 码元、缺少数值字段或遗漏仪表所用通道时禁止应用。按 Esc 后继续编辑应保留原文，放弃后重新打开仍是原绑定。替换只在应用后更新草稿，并保留仍匹配的通道。

用普通工作区文件和配置包分别往返，核对视图、协议原文与通道顺序。配置包预览可展开查看原文，分享前检查其中的注释和设备信息。在目标视图打开「协议分帧 → 加载工作区图表」。未连接也可载入定义，已有未保存输入时先处理当前编辑。取得相同宽度的定长帧后，核对实时图表默认勾选所存通道，手动启动才开始监测。检查导入、加载均未连接设备或发送数据。

### 分页仪表（VIZ-11）

[#1896](https://github.com/YanChao001/serial-workbench/pull/1896) [工作区编辑](../../e2e/browser/workspace-configuration.spec.ts)从第 7 格拖到第 2 格后缩窗，原先仍会移动。现在清除落点，松手后控件留在第 7 格，保存仍禁用。重新拖放可移动到第 2 格。

[#1804](https://github.com/YanChao001/serial-workbench/pull/1804) [双通道回归](../../e2e/browser/workspace-configuration.spec.ts)在 420 × 460 将第 1、12 格按格号并排显示，长单位与 `4.294967295E9` 完整可读。暂停跟随后仍接收第二帧，恢复按钮旁说明采样继续，读数与两图游标停在第一帧。放宽到 1280 × 800 后保留原四列和中间空行，恢复跟随后同步到第二帧。全程沿用同一订阅，零发送、零配置写入。

[#1654](https://github.com/YanChao001/serial-workbench/pull/1654) [仪表编辑回归](../../e2e/browser/workspace-configuration.spec.ts)从第 7 格拖向第 2 格，按 Tab 后焦点在第 8 格，虚线落点消失。松手后电压仍在第 7 格，原编辑格保留下划线，保存仍禁用。拖动中切到另一页再返回，两页控件均未变。重新拖放可以移动，显式保存前无配置写入或发送。

1. 在[视图图表绑定](#视图图表绑定viz-12)中选择两个数值通道，添加仪表页并重命名。选定格位、通道和控件类型后添加控件。未选格位时放到首个空位。选中已有控件可改绑或删除。
   用键盘添加页面，直接输入新名称并按 Enter，焦点应回到改名后的页按钮。组字和重复回车不改名。新增、修改和删除控件后焦点回到对应格位，按住 Enter 应用修改不占用下一格。超过 32 个 UTF-16 码元的页名保留原文并禁止确认。删除时核对页序、名称与控件数，默认焦点在取消，取消后焦点回到删除按钮。确认删除最后一页后焦点回到「添加仪表页」。保存前核对零配置写入、零串口发送。
2. [#1619](https://github.com/YanChao001/serial-workbench/pull/1619) 在[仪表格](../../e2e/browser/workspace-configuration.spec.ts)拖动数值控件时按方向键，松手前保留原位置和预览。按 Esc 再松开，位置不变。在网格外松开也应取消。正常拖放后再用方向键移动，落到已有控件时互换位置。第二页添加趋势控件，保存工作区并重开，核对页序、名称、位置和通道。改绑或删除控件后才能取消对应通道。移除全部仪表页后可移除图表绑定。
3. 在配置包预览展开图表绑定和仪表板，核对每页控件类型、通道和格位。普通工作区导入对比也应显示位置变化。另一客户端先修改工作区时，旧修订不能覆盖新布局。编辑中收到不同绑定时，原弹窗禁止提交，文字仍可复制。格位控件改变时，重新选择才能修改或删除。
4. 手动加载工作区图表并展开实时字段图，启动采样前读数为 `—`。用[受控帧](../../e2e/browser/workspace-configuration.spec.ts)核对两页读数和趋势，切页不增加订阅、不发送。暂停后切页保持原快照，移除显示通道时不借用其他通道的值。

### 跨环境共享与版本恢复（AUTO-16）

团队可将 `.swb-config.json` 交给现有版本管理工具。提交前展开核对协议原文、命令正文、端口标识和凭据引用。默认沿用已保存脚本，选「不含脚本」可移除本次导出的脚本引用，勾选动作则只带所选引用。刷新后若包缺失或摘要已变，重新选择再预览。脚本代码由对应版本的签名包单独分发。

用 `cargo test --locked -p serial-workbench-host --test shared_documents_host configuration_sharing -- --test-threads=1` 复验。源 Host 导出后退出，目标 Host 用独立目录与 IPC 读取原文件。检查仅有工作区读取权时不显示安装状态，有包清单读取权时可依次识别缺包、旧版、精确匹配、停用和恢复。导入无脚本版后再恢复旧文件，核对原动作和归档摘要恢复，工作区修订继续递增。格式版本 0 和未来版本均不得写入。

### 文件与依赖

在工作区打开「文件」→「导出配置包」。选择快捷命令和签名脚本，预览后点击「保存配置包」生成 `.swb-config.json`。核对文件包含所选命令正文、工作区线路参数、收发模式与编码、包版本和归档摘要。凭据位置只读取槽位和不透明引用。通过「文件」→「导出工作区文件」另存普通工作区 JSON，复查文件可通过「导入配置」读取。

修改工作区名称后预览另一份 JSON。确认预览说明覆盖影响。切换文件和粘贴输入后各自保留内容。关闭预览所在窗口，核对未保存清单同时列出工作区修改与待导入配置，且无「保存并继续」。取消关闭应返回预览。「修改输入」回到对应控件。「取消导入」后保存的仍是原草稿。对配置包复查关闭路径，确认工作区和命令库均未写入。

在另一个工作区打开「文件」→「导入配置」，选择配置包并点击「预览变更」。按[导入边界](./automation.md#配置层与导入边界)先预览普通工作区 JSON，确认版本为 0.1，切换到配置包后清除旧版本提示。核对包格式版本、各视图的绑定与收发模式、配置差异、待追加的命令、脚本状态和凭据归属。对照包 ID 和版本，展开脚本归档的完整 SHA-256。两个包有同名动作时分别勾选，确认导出的引用与选择一致。含脚本的配置包可在补装或调整权限后点击「重新检查依赖」。原文保持不变，核对更新的脚本状态和配置差异。等待时禁用导入，失败后保留输入，重新预览才能导入。复查不安装或执行脚本，也不应用配置。只读预览可取得两类修订。在无命令正文读取权的客户端预览同一文件后，确认仍不能读取和导出已有命令库。用独立客户端在预览后分别修改工作区和命令库。每次过期确认都显示冲突，原有工作区和命令均保持。配置包成功应用时也保留该工作区已有的录制引用。重新预览并确认，检查重名项保留、导入项的正文和分组、工作区重开和再次导出的凭据引用。确认后查看操作回执和同一原请求的重查结果，运行连接与脚本入口保持等待显式操作。

运行 `cargo test --locked -p serial-workbench-host --test shared_documents --test shared_documents_host -- --test-threads=1` 核对真实 IPC、独立修订、冲突、回执和重新导出。运行 `pnpm test:ui e2e/browser/workspace-configuration.spec.ts e2e/browser/workspace-workflow.spec.ts --workers=1` 核对宽窄窗和工作区真实入口。正式候选在原生窗口确认文件对话框、回焦和重启后的读回，再用启用或停用的签名包及系统凭据服务复验依赖状态和重新绑定。配置包只验证线路参数的保存和恢复，实际线路行为使用连接及线路参数专项验收。

2026-12-09 在 Windows x64 的主线 `084a7857` 上通过 36 项 Rust 与 1 项配置包 Chromium 专项验收。Rust 用例覆盖独立 IPC、工作区与命令库双修订冲突、文件预览权限、依赖状态与再次导出。浏览器在 420 px 导出并选择快捷命令，在 1,240 px 预览与应用另一工作区的配置包。窗口边界、重新选择输入、保存后的回焦和显式确认均通过。真实原生文件对话框、系统凭据实际绑定、适用平台与正式发行继续验收。 [交付与验收记录](https://github.com/YanChao001/serial-workbench/pull/324)

本机证据位于 `.cache/conn-06-configuration-20261209-0455/`。`host-baseline.log` 的 SHA-256 为 `71a0225af5b16a227d47adbb01987adba60361d819f4f680d64ee5d4bb8d6443`，`browser-baseline.log` 为 `750153c0035c6a7edf6d6ee11f4d010403ded62b3a3d69f9e05e26c3f8422334`。

`e93fe1f6` 的 Windows 受控 Host 与 CLI 跨进程往返收据 `.cache/conn-06-native-export-name/real-host-roundtrip-verified.json` 已复核。进程重启后 Host 身份保持，代次从 1 增至 2。目标工作区修订从 1 增至 2，保留 57600、接收 HEX、发送 GB18030 和一条不透明凭据引用。[Linux Host 回归](https://github.com/YanChao001/serial-workbench/actions/runs/49072974269/job/150955667488)另核对双修订、重名命令、未来版本和预览不写入或授权。原生文件选择与系统凭据交互单独验收。

## 工作区打开与恢复（SESS-02）

[#1896](https://github.com/YanChao001/serial-workbench/pull/1896) [侧栏停靠](../../e2e/browser/sidebar-dock.spec.ts)从左右两侧分别拖到对边，再把窗口从 1120 × 680 改为 1200 × 620。原先高亮残留，松手会换边。现在撤下预览，继续移动再松手仍保留原侧、手柄焦点和发送草稿。重新拖动才换边，未写工作区或发送字节。

[#1701](https://github.com/YanChao001/serial-workbench/pull/1701) 运行 `pnpm test:ui e2e/browser/workspace-workflow.spec.ts --grep "startup connection ignores|reopens saved views"`。在虚拟端口上分别按住鼠标或空格，换成同名不同编号、同编号不同指纹的设备。松开后零连接、零写入，焦点留在原行，另一行可用。核对新序列号后重新按回车，只打开新设备一次。脚本参数输入期间换板，核对重选提示、输入焦点、参数内容与禁用状态。

用 `pnpm test src/features/workbench/workspace-startup.test.tsx` 延迟脚本授权。同编号换序列号或端口名后取消等待，换回原板再返回旧授权，执行次数仍为零。只更新描述时保留选择与等待。

[#1651](https://github.com/YanChao001/serial-workbench/pull/1651) [连接与脚本](../../e2e/browser/workspace-workflow.spec.ts)在 420 × 650 窄窗核对同名设备、别名、长标识和同端口的设备与会话选项。按 Enter 连接后焦点留在当前行，Tab 进入下一台可连接设备。从 JSON 输入框长按 Enter 移到运行按钮不启动，重新按下一次只运行一次。[受控授权](../../src/features/workbench/workspace-startup.test.tsx)等待期间更换设备再切回，保留参数、清空目标，旧授权返回也不启动。目录增加同名设备只更新名称，过期后恢复需重新选择设备。

[#1640](https://github.com/YanChao001/serial-workbench/pull/1640) [添加视图](../../e2e/browser/workspace-workflow.spec.ts)与连接栏共用[展开期间的身份核对](../../src/features/workbench/use-device-choices.ts)。用两个同名 COM5 核验来源和序列号。在第二项聚焦时替换同编号设备，旧选择不能添加，第一项仍可选。目录过期时暂停新增绑定。Esc 返回后重开，组字和长按回车不选择，独立确认后焦点回到「添加视图」。检查主动移焦、单项与多项绑定、实际保存的设备和序列号，确认没有连接或发送。

[#1609](https://github.com/YanChao001/serial-workbench/pull/1609) [工作区与工具布局回归](../../e2e/browser/workbench-tools-layout.spec.ts)使用前 128 位相同的三个名称，分别另存、新建、重开。核对原名和每个后缀，窄窗收起可辨后缀、展开可读全名，取消与组字不写入。图表绑定区属于滚动正文，独立核对首屏入口和固定页脚。切换文件传输与录制页签时保持窗口和操作条位置，裸传高级页核对六项网格，其余表单按行核对。

[目录与删除回归](../../e2e/browser/workspace-workflow.spec.ts)用不同视图名保存两份同名副本，切回第一份。确认区和删除按钮的辅助说明应保留目录里的同名编号。取消或 Esc 不写入。确认后只归档第一份，回到默认工作区，目录可继续用键盘切换。另一份仍有自己的视图名，全程零连接、零发送。

[目录测试](../../src/features/workbench/workspace-picker.test.tsx)核对确认后版本变化、处理未保存编辑期间切换 Host 或收到外部修改时不会误删。若新版本与本次保存的编辑相同，按新版本提交归档。原生多窗并发修改另验。

[工作区编辑回归](../../e2e/browser/workspace-workflow.spec.ts)同时修改工作区名和视图名。两个导出入口都应说明只用已保存的配置。导出普通文件一次，核对文件仍含原名，编辑仍在，未写入工作区、连接设备或发送数据。等待期间不得重复导出或在完成时抢回已移走的焦点。

[#1921](https://github.com/YanChao001/serial-workbench/pull/1921) 还原只需应用内确认，导出才打开系统保存框。[Windows 隔离桌面](https://github.com/YanChao001/serial-workbench/actions/runs/52971061605/job/164006894453)在 `9b7ad98a` 用 Esc 取消导出，`workspace-export-cancel.json` 确认草稿保留，焦点回到「文件」，明确还原后才恢复原名。该次截图中 `virtual:echo` 在当前视图框内折行。改为有视图时用带提示的加号，空工作区保留「添加视图」文字。浏览器在 390 和 980 像素宽复验，名称与两枚按钮同高，长名称和重名标识仍可换行。[#1924](https://github.com/YanChao001/serial-workbench/pull/1924) 在加号和文字之间切换时保留同一个按钮。键盘确认移除最后一个视图后，焦点回到「添加视图」，再次按 Enter 选串口，Esc 退回原按钮。

三个视图中的后两项同名。修改首项名称后，选择中间项并打开「移除视图」，确认显示所选编号且焦点在「取消」。长按回车、组字回车或 Esc 不得移除视图。确认后选中后一项，保存前不得写入，保存后按标识核对首项和末项的修改均保留。再核对移除唯一视图后焦点回到「添加视图」。

按「还原…」后焦点在「取消」。长按回车、组字回车或 Esc 均不能丢失编辑。明确放弃后两处恢复，焦点回到「文件」。[编辑器测试](../../src/features/workbench/workspace-editor.test.tsx)另验确认期间草稿或恢复目标变化时旧确认失效，以及无效列宽、冲突恢复和退出时已确认的放弃操作。

目录恢复用 `cargo test --locked -p serial-workbench-host --lib documents:: -- --test-threads=1` 复验。截断的 JSON 不应挡住其他工作区，未来格式中非文本名称可按未命名展示。核对重启和拒绝保存、导入后原件与修订不变。用含转义字符的长名称和无读取权限的工作区检查按实际响应字节分页，游标要前进，可见条目不得漏列或重复。单条超过响应预算时明确报告 `LIMIT_EXCEEDED`。

[工作区重开](../../e2e/browser/workspace-workflow.spec.ts)使用多个视图、同名设备、不同视图的未发送草稿、非默认布局和脚本引用。重开时连接与脚本保持等待。在「连接与脚本」核对线路参数、共享会话、无法唯一匹配的端口，以及签名依赖缺失、变化或不可用的原因。

在[连接栏回归](../../e2e/browser/workbench.spec.ts)中展开侧栏，从 320 像素逐步放宽。连接前后均可看到设备、连接操作、保存与工作区菜单。用键盘取消选择、打开和关闭菜单不连接设备。显式连接一次后新建视图并切回，保留原稿且零发送。另查[同名设备切换](../../e2e/browser/connection-notice.spec.ts)的来源和[局域网断线](../../e2e/browser/lan-access.spec.ts)的重试入口。

在[接收历史](../../e2e/browser/receive-history.spec.ts)中按住 Enter 冻结，Tab 到清空后继续按住，原记录和暂停状态应保留。新到数据计入待更新数量，恢复后显示。明确清空后下一条仍可见。返回最新和清空均回焦日志，继续按住不进入记录。在[ANSI 终端](../../e2e/browser/ansi-interactions.spec.ts)已开启键盘发送时清空，焦点停在面板，零误发。

在[接收工具栏回归](../../e2e/browser/workbench.spec.ts)中切换文本和 HEX，核对窄窗下显示设置、清空与接收正文可见。用 Enter 打开显示设置，Esc 返回原按钮，不横移、不改发送草稿。用[分帧定位](../../e2e/browser/framing-tool.spec.ts)跳到原始字节后收窄窗口，字节预览应留在工具栏下方。

在[发送工具栏回归](../../e2e/browser/workbench.spec.ts)中分别展开、收起侧栏，中英文检查 320 至 420 像素窗口。清空按钮不得单独换行。草稿框按 Shift+Tab 应聚焦清空，再按 Tab 返回编辑，保留原文且不发送。放宽后工具栏恢复单行。

重开、只运行 Host 脚本、只连接所选设备后各切换两份草稿，核对归属与累计零发送。420 × 650 的窗口展开侧栏时工具栏会换行，草稿框保留最小高度。放宽到 1,060 px 后，发送区总高应恢复到保存的 220 px，允许 1 px 取整误差。

[重连后保存布局](../../e2e/browser/session-reconnect.spec.ts)时，先让同一设备断线并恢复，再将新代会话改为 57,600 波特。确认工具栏与「保存当前布局」写入的完整配置一致，期间没有额外打开或发送。用[快照测试](../../src/features/workbench/window-layout-template.test.ts)核对旧代、其他 Host、设备或会话均不能覆盖标签保留的参数。

[逐视图连接](../../src/features/workbench/workspace-layout.test.tsx)要同时核对原会话、保存的设备 ID 和当前候选。让一端等待重连、尝试重连或等待重绑，在另一端的标签打开启动面板。受限行保留端口和原因，按钮禁用，直接请求也不能打开。模拟同号端口换 ID，分别让旧设备和新候选处于待确认状态。另一端须能独立按保存参数连接。

工作区修订不变时改变脚本可用性，关闭再展开「连接与脚本」。[重读计划](../../src/features/workbench/workspace-startup.test.tsx)期间，旧匹配结果不能用于选择脚本。核对新的不可用原因，保持连接和执行次数不变。

[#1617](https://github.com/YanChao001/serial-workbench/pull/1617) 在[侧栏回归](../../e2e/browser/sidebar-dock.spec.ts)中检查停靠手柄。当前版本的提示组件已使手柄保持透明底。显式标记透明样式，检查抓取光标和键盘焦点。拖动到目标侧后，回车或空格曾提前换边。修正后保留预览，Esc 取消，松开指针不换边。按住空格再松开指针，释放空格不触发第二次换边。

核对默认 144 px 下的英文标题和导航名称。手动调窄后用鼠标或 Tab 查看截断名称，移出或按 Esc 后提示消失。切换焦点时只保留当前提示。长按 Enter 只换边或折叠一次。拖动分隔条按 Esc 再松手，宽度和原偏好不变。中文窄窗折叠前后核对图标位置、选中状态与草稿。

将侧栏保存为 308 px，在 420 px 宽窗口重开。侧栏临时显示为 144 px，内容区起点与分隔条读数一致，短草稿可完整阅读。到达上限后再按 End、向右键或单击分隔条，放宽窗口仍恢复 308 px。拖动时缩窗也保留原值。按 Enter 或双击分隔条明确恢复默认值后，再放宽应保持 144 px。

在 [工作台浏览器回归](../../e2e/browser/workbench.spec.ts) 中将窗口缩到 420 px 宽。展开侧栏，用 Shift+Tab 从草稿回到清空按钮，检查焦点可见、无水平滚动且草稿不变。拖动草稿后显式保存布局，在同尺寸窗口重开，发送区总高与草稿高度均应恢复。旧工作区未标记的 240 px 应显示为自动紧凑布局。手动拖到总高 240 px 后保存，导入预览应识别变化，重开后仍为 240 px。再拖到 244 px 保存，确认手动标记已移除。等待回执时再次拖动，旧回执应保留新高度，下一次保存使用新值。缩短窗口时保留接收正文和发送按钮，放大后仍能反向拖小。全程不发数据。

两个客户端共用一个工作区。甲保存布局，乙在此后新增一份录制引用。让乙的修订在甲收到保存回执前后分别到达。甲应显示新录制，再次保存时保留它。等待回执期间产生的编辑仍按原修订检查冲突。明确放弃修改时，恢复同一工作区最新的已确认版本。用编辑器的放弃按钮和离开页面两种方式复验，不能自动连接或发送。若手动改回原名，输入期间仍显示当前内容，关闭后应保留另一端新增的录制。回放打开操作还在排队时另开工作区并输入，旧操作结束不能关闭编辑器或切走焦点。[回放与焦点](../../src/features/workbench/workspace-layout.test.tsx) · [布局保存](../../src/pages/overview.test.tsx) · [冲突后放弃](../../src/features/workbench/workspace-editor.test.tsx)

先只运行独立的 Host 脚本，核对目标、入参、实际包摘要和原操作回执，同时核对连接数与 Raw 无变化。再选择一个会话连接，确认只有所选端口及其线路参数进入接纳，另一个视图仍待连接，草稿无发送。对仅支持会话目标的脚本，重连后重新选择当前会话代次。脚本提交等待期间改动工作区修订、撤销包来源或切换 Host，同一请求不得跨修订或使用替代包运行。

[四目标工作区回归](https://github.com/YanChao001/serial-workbench/actions/runs/49151650483)在 Windows、Linux、Apple 芯片和 Intel Mac 各通过 23 项身份、3 项 Host、226 项组件和 29 项浏览器测试。四端均核对两份草稿、布局和脚本与连接的选择执行。Intel Mac 的三轮组件超时及逐例复验见 [PR #404](https://github.com/YanChao001/serial-workbench/pull/404)。

固定 Node 的启动测试在[四目标 CI](https://github.com/YanChao001/serial-workbench/actions/runs/47214521632)均有执行通过记录，覆盖真实测试包与回执。工作台的无头场景用受控响应复验选择与展示。

Windows 另用[固定 Node 测试](../../crates/host/src/node_actions/activation_tests.rs)预先打开一个与启动计划无关的内存回环会话。执行独立脚本后，核对输入 10、结果 10.25、调用一次及实际包摘要。首次执行、重复请求和撤权拒绝后，均只有原会话，原代次的 Raw 游标未推进。用已准备好的 `SWB_NODE_RUNTIME_TEST_ROOT` 运行 `cargo test --locked -p serial-workbench-host --lib native_node_workspace_startup_pins_revision_package_and_receipt -- --ignored --test-threads=1`，确认实际命中一项。[首页回归](../../src/pages/overview.test.tsx)保留普通刷新中的等待，切换 Host 或工作区修订才取消旧等待。旧回执迟到时不展示，也不在新环境补发请求。

用 `cargo test --locked -p serial-workbench-host --test shared_documents_host workspace_startup_plan -- --test-threads=1` 核对独立 IPC 客户端只读恢复。配置固定 Node 运行时后运行 `cargo test --locked -p serial-workbench-host --lib native_node_workspace_startup_pins_revision_package_and_receipt -- --ignored --test-threads=1`，覆盖并发保存、签名包摘要、重复请求和撤销。用 `pnpm test:ui e2e/browser/workspace-workflow.spec.ts e2e/browser/workspace-configuration.spec.ts --workers=1` 核对实际工作台入口及独立选择。独立原生桌面、已接线串口和签名候选就绪后，复验工作区重开、系统焦点、实际线路参数、无先行写入和回执。RFC 2217 在已保存的非默认线路下只填写端点，核对实际接纳参数，对当前传输不支持的保存流控明确重新选择。

### 调试页切换

[#1781](https://github.com/YanChao001/serial-workbench/pull/1781) [独立页面回归](../../e2e/browser/framing-tool.spec.ts)覆盖中英文与受控虚拟会话。

- 在「收发调试」保留草稿并暂停显示，切至「终端」恢复显示。主动开启键盘发送后进入插件再返回，键盘发送应关闭。
- 在「Modbus 主站」修改寄存器地址，切到插件再返回，随后到「Modbus 从站」编辑模型。往返两页保留各自输入。420 px 窄窗表单纵向滚动。回到收发页核对原输入框、草稿和单份原始流订阅。全程无寄存器事务、串口发送或工作区写入。
- 未连接时直接进入终端，按地址进入主站和从站再后退、重载。缺少主站动作时可进入插件管理。从站保留离线模拟。仅导航不得打开设备。
- [全局发送](../../e2e/browser/global-send.spec.ts)在终端、主站、从站逐一注入之前和当前的快捷键事件，收发页草稿仍在，写入数不增加。返回收发页后重新发布新目标。
- [窗口路由保存](../../src/hooks/use-workspace.test.tsx)与[桌面路由白名单](../../src-tauri/src/system_commands.rs)接受三个新路径，拒绝未注册的子路径或带发送参数的路径。原生重启时分别复验主次窗的落点和无自动收发。

[#1782](https://github.com/YanChao001/serial-workbench/pull/1782) 在同一虚拟会话从侧栏、协议分帧与目录进入 Modbus，按以下步骤交叉验证。

- 主站填入地址 42，返回收发调试，打开协议分帧，用 Enter 进入主站。焦点到寄存器标题，地址仍为 42。后退回到收发草稿。分帧有未保存报文时取消离开，核对原输入和位置。
- 挂起一次监视读取，从分帧回到主站，确认仍可停止该任务、只提交一次读取。按一基地址 103 读取的 PDU 地址仍为 102。420 px 窄窗按顺序排成单列，650 px 复核双列对齐。
- 写入确认时按住空格，换到同名设备。旧确认失效，写入值、读数和仪表范围清空，焦点回到新设备的写入区。保留原读取地址，松键不会提交。重新输入并确认才写入一次。
- 协议目录的时序条目应展开并聚焦主站时序。无设备时从站可离线模拟。连接模板核对见[会话模板](#会话模板sess-03)。

[#1783](https://github.com/YanChao001/serial-workbench/pull/1783) [独立页布局](../../e2e/browser/framing-tool.spec.ts)在 1400 × 924 中文深色、900 × 680 英文浅色复验。默认终端工具栏低于 44 px。900 × 680 下可见区域由 92 列 18 行增至 94 列 21 行。键盘发送默认关闭，离开后返回需重新授权。开启历史、搜索、尺寸报告或粘贴确认时允许展开。核对 [Modbus 主站选址](./protocols.md#modbus-寄存器与监视proto-10proto-20)及[从站地址表](./protocols.md#modbus-从站模拟proto-17proto-20)。

## 布局恢复（SESS-08）

[#1724](https://github.com/YanChao001/serial-workbench/pull/1724) [侧栏快捷折叠](../../e2e/browser/sidebar-dock.spec.ts)在中英文、左侧和右侧停靠下，分别从标题手柄和调宽分隔条按 Ctrl+B，焦点应到「展开侧栏」。直接按 Enter 展开，原停靠侧不变，焦点仍在开关。快速往返按 Shift+Tab 和 Tab，停靠与折叠提示不重叠，Esc 撤下当前提示。导航链接在折叠前后保留焦点。草稿中按 Ctrl+B 不折叠、不改文，整个流程没有发送或保存工作区。

- 比较旧工作区的 184 和 224 px 默认侧栏，预览应忽略两者之间的差异。手动设为同一数字时，预览须显示从当前默认宽度到手动宽度的变化，反向导入同理。
- 配置摘要显示恢复后的宽度，按工作台的上下限计算。仅预览不写回。见 `workspace-import.test.ts` 和 `workspace-configuration.spec.ts`。
- 在「工作区 → 字段表列设置」把值列设为 192 px，隐藏单位，保存并重载。用受控帧核对实时字段表的实际列宽、隐藏状态与质量提示。清空宽度恢复自动分配，「重置列设置」恢复全部默认值。错误宽度不得写入。见 `framing-tool.spec.ts`、`structured-field-table.test.tsx` 和 `workspace-editor.test.tsx`。
- 通过 `shared_documents_host` 核对列设置的读写、导出、非法宽度拒绝和过期修订冲突。配置包预览应展示自定义宽度与隐藏列。
- `session-window.spec.ts` 用两窗接收同一批受控帧。一窗上滚并切换设置页和标签，另一窗继续跟尾且草稿焦点不变。回到第一窗核对阅读位置和未发送草稿，选择「返回最新」后再切换仍跟尾。`receive-history.spec.ts` 另验虚拟化长历史在窗口变宽和切换标签后仍显示原记录。
- `workspace-configuration.spec.ts` 验证缺少分帧插件时仍可加载已保存的图表，显示插件入口，显式保存并重开后保留视图、图表及列设置。恢复不自动发送、安装或连接。
- 在工作台展开侧栏，拖动标题到对边高亮区后松开，或聚焦标题按 Enter / 空格换边。按 Esc 取消拖动。也可在「工作区」切换「侧栏停靠在右侧」。选择「保存当前布局」或在编辑器保存后重开，核对工作区各自恢复。
- [#1780](https://github.com/YanChao001/serial-workbench/pull/1780) [跨页停靠](../../e2e/browser/sidebar-dock.spec.ts)从工作台拖到右侧再打开插件，核对标题手柄、停靠边和 180 px 宽度。输入 UART 后拖回左侧，搜索词保留。按右方向键增至 188 px，返回工作台核对宽度、停靠边及原草稿，期间无发送或工作区写入。另验保存右侧布局后进入设置，停靠边不变，宽度取客户端偏好。在设置页用空格换边，返回工作台保留新位置和工作区自己的宽度。
- `sidebar-dock.spec.ts` 覆盖右侧分隔条的拖动和方向键、折叠、420 px 窄窗、恢复默认、延迟保存与受控全屏右边缘唤出。`workbench-tools-layout.spec.ts` 核对切换工作区。SESS-08 软件验收覆盖上述布局恢复。

### 收发区停靠（UX-05）

[#1817](https://github.com/YanChao001/serial-workbench/pull/1817) [桌面模拟](../../e2e/browser/panel-dock.spec.ts)全屏拖动发送区或接收区，组字尾键保留预览。独立 Esc 只取消拖动，松开鼠标前已释放指针捕获。按 ↓ 打开布局菜单，Esc 归焦手柄，下一次 Esc 才退出全屏。全程只有一次进入和一次退出，未更改停靠位置、草稿或发送数据。另验[侧栏](../../e2e/browser/sidebar-dock.spec.ts)取消后打开快速操作再关闭，焦点回到原手柄。

[#1652](https://github.com/YanChao001/serial-workbench/pull/1652) 拖动[发送区手柄](../../e2e/browser/panel-dock.spec.ts)到上方或拖动[侧栏标题](../../e2e/browser/sidebar-dock.spec.ts)到对边，按 Ctrl+K。搜索框聚焦时预览消失，松手不改布局，按 Esc 回到原手柄，仍可再次操作。另在右侧停靠时选中部分草稿，折叠接收区、打开会话控制并缩到 390 × 520。关闭后焦点回到可见入口，F6 返回原选区。展开接收区并放宽窗口后仍靠右，未发送数据。

[#1624](https://github.com/YanChao001/serial-workbench/pull/1624) 在 [410 × 258 的工作台](../../e2e/browser/panel-dock.spec.ts)上保留完整的接收工具栏和可读的接收区。高度不足时允许纵向滚动，聚焦草稿与接收编码均能看到焦点，Esc 退出菜单，恢复窗口后不多出滚动条，草稿和停靠不变，全程零发送。在 [420 × 360](../../e2e/browser/workbench.spec.ts) 下按收发区可用高度临时缩短编辑框，恢复窗口后应取回保存的面板高度。

- 在「发送区布局」中用键盘选择「调高草稿框」或「调低草稿框」（UX-02）。菜单显示当前高度，每次调整 24 像素，至上下限时停用对应项。调整后焦点返回手柄，草稿保持不变。左右并排或收起接收区时隐藏两项，窄窗恢复上下排列后可调。只在「保存当前布局」后持久化发送区总高。
- 按住 Enter 从手柄进入菜单，重复按键不得选择菜单项。按住 Enter 折叠面板，焦点应停在展开按钮。松开再按才展开，焦点回到手柄且菜单保持关闭。组字按键不得改变停靠位置。
- [#1619](https://github.com/YanChao001/serial-workbench/pull/1619) 窄窗拖动[收发区手柄](../../e2e/browser/panel-dock.spec.ts)时，对照高亮与松手后的位置。按回车、向下键或空格时不弹菜单，保留预览与焦点。按 Esc 取消后再点手柄，菜单仍可打开。菜单打开时放宽窗口，左右选项应去掉窄窗提示，保留原方向。
- 用手柄拖动或键盘菜单调整收发区，选择「保存当前布局」后重载。核对折叠状态、展开后的焦点和重置后的默认布局。左右并排时保存应保留原有上下布局的发送区高度。
- 在受控虚拟串口输入草稿，折叠接收区并注入数据，展开后仍可阅读。折叠再展开发送区，草稿保留，全程无发送。录制文件和回放视图沿用专用布局。
- `panel-dock.spec.ts` 覆盖上述工作台操作及双窗独立预览。工作台可用宽度小于 780 px 时，左停靠临时置顶，右停靠临时置底，恢复宽度后按原方向显示。Rust 工作区与 Host 共享文档测试核对缺省字段、非法值及布局读回。

## 跨窗查看会话（SESS-01）

[#1896](https://github.com/YanChao001/serial-workbench/pull/1896) [双窗口回归](../../e2e/browser/session-window.spec.ts)从两侧拖出标签再缩窗，松手曾打断另一窗口的设置操作。现在定位请求为零，原会话和草稿不变，另一窗口仍在设置页。再次拖出才定位一次。

[#1653](https://github.com/YanChao001/serial-workbench/pull/1653) [无头双页回归](../../e2e/browser/session-window.spec.ts)将标签拖过左、右边缘，按 Ctrl+K，再松手。关闭快速操作后焦点回到源标签，另页保留设置，跨窗请求为零。另验在同一会话号和代次下更换设备再切回，原手势失效，草稿保留，不发送也不关闭。重新拖动或按 Shift+F10 选择跨窗打开，均只提交本次会话目标一次。原生跨屏拖动仍需独立桌面复验。

- 在本机在线标签上右键或按 Shift+F10，选择「在另一窗口打开」。目标窗从设置页或其他会话切到工作台，选中并聚焦目标标签后才确认成功。源标签和未发草稿保留，两窗均无额外连接、发送或断开。
- 先把焦点留在「关闭会话」，分别请求查看当前端口和另一个端口。收到确认后按 Enter，两端口均应保持在线。编辑工作台草稿或打开弹窗、工作区菜单、设备列表时拒绝定位，保留输入和焦点。
- 在设置页输入终端字体并选中末尾字符。跨窗定位应保留页面、焦点、输入和选区，不写入设置。点击复原按钮，让焦点离开输入框。重投已拒绝的同号或更旧请求不得导航，新请求应定位到目标标签。
- 拖出窗口并松开鼠标应得到相同结果。取消、捕获丢失、拖动中重连均不触发定位。目标会话已换代时拒绝请求，源窗提示失败。离线、回放、录制文件和远端会话不提供跨窗操作。
- [目标会话稍晚出现](https://github.com/YanChao001/serial-workbench/pull/666)时，先打开设置窗口，再让同一 Host 的会话目录包含目标。每个缺失目标的请求只触发一次状态同步，不读取设备列表或枚举串口。原生端每 300 ms 重投同号请求，最多等待 12 秒。刷新回调本身不导航。同步结束后重投仍无目标，应立即拒绝一次，保留设置页。目标随后出现时，旧编号不再生效，只有新请求核对 Host 和会话代次后才能定位。换代、已关闭、回放或模态弹窗仍拒绝。
- 自动验证见 `session-tabs.test.tsx`、`session-window.spec.ts` 和 Rust 的 `session_window`、`window_geometry` 测试。原生 `fresh` 阶段在 Virtual Echo 双视图保存后，由 WebView 派发 Shift+F10 打开菜单，核对已有设置窗口切换、目标标签选中且获得焦点、会话代次不变、零写入和关闭次窗后源草稿可用。[Windows](https://github.com/YanChao001/serial-workbench/actions/runs/49608098097)、[Intel Mac](https://github.com/YanChao001/serial-workbench/actions/runs/49655596361/job/152939981617) 和 [Apple Silicon](https://github.com/YanChao001/serial-workbench/actions/runs/49659861594/job/152955225762) 的跨窗步骤已通过。
- [#1619](https://github.com/YanChao001/serial-workbench/pull/1619) [无头双页](../../e2e/browser/session-window.spec.ts)分别从左右边界拖出标签。拖动中按 Delete、方向键或 Shift+F10 不关闭或切换标签，也不弹菜单。第一次按 Esc 取消（右侧场景让键盘焦点留在草稿框），第二次模拟失焦后松开，第三次正常拖出并释放。核对仅一次请求与确认，原草稿和两页阅读位置独立，不增加连接、发送或断开。物理键盘、异缩放双屏及移除显示器后重开另验。[配对浏览器](../../e2e/paired-browser.mjs)在同一浏览器上下文显式新建首窗，次窗挂接同一个 Virtual Echo。关闭发起接管的首窗后，次窗应保留，回到工作台仍能读到 MCP 回显且没有继承首窗草稿。CLI 核对只有原会话、代次不变、接管请求已清除，原写入授权仍有效。[四目标 `05fe435e`](https://github.com/YanChao001/serial-workbench/actions/runs/49680623795) 均已核对 `mcpFollow.remainingWindowReadSameSession` 和接管清理收据。
- [原生拖出](../../e2e/specs/session-drag.mjs)在 GitHub 托管的隔离桌面中使用系统指针事件。Windows 使用工作台客户区物理像素，macOS 使用屏幕点，Ubuntu 使用 X11 显示坐标。从主窗向左拖出标签，核对次窗新建、聚焦和原会话代次，移动次窗并关闭。向右拖出同一标签后检查次窗位置误差不超过 2 个物理像素。两次关闭后主窗均保留原草稿，Virtual Echo 只有一个活动会话且无 TX 意图或写入。收据见 `artifacts/e2e/fresh/{x11,windows,macos}-session-drag.json`。
- 原生双向拖出用例已分别通过。次窗关闭前和重开后的位置一致，[Ubuntu](https://github.com/YanChao001/serial-workbench/actions/runs/49684984643/job/153043872891) 为 `(148, 24)`，[Windows](https://github.com/YanChao001/serial-workbench/actions/runs/49676090960/job/153012761645) 为 `(84, 0)`，[Apple Silicon](https://github.com/YanChao001/serial-workbench/actions/runs/49685922586/job/153047079704) 为 `(84, 25)`，[Intel Mac](https://github.com/YanChao001/serial-workbench/actions/runs/49686544033/job/153049199673) 为 `(788, 49)`。两种 Mac 均在首次显示时显式聚焦 WebView。上述平台分别通过原生预检，两个 Mac 作业还核对了配置回执、ANSI 键盘与文件拖放。异缩放多屏、移除显示器后恢复及物理键盘保留实机验收。

## 会话标签（SESS-04）

[#1799](https://github.com/YanChao001/serial-workbench/pull/1799) 模拟本地串口 `/dev/serial/by-id/usb-Controller-Bench-A017`，打开两个同名视图。选择器原先只保留公共前缀。在 320 至 960 像素间往返调整七种宽度，现选择器和当前标签同时保留 `A017`，另可辨认同名编号 `(2)`。悬停提示包含完整端口名，参数说明显示 115200，断开按钮可用，整栏无横向溢出。零发送、零断开。

[#1714](https://github.com/YanChao001/serial-workbench/pull/1714) [快捷操作](../../e2e/browser/workbench-command-search.spec.ts)关闭其他视图前后都核对选中标签的正文和无障碍名称为 `Virtual serial (2)`。浏览器会在分段渲染的名称之间插入换行，不再混用换行后的文本和原字符串。关闭所有视图后会话仍在，未发送也未关闭串口。

[#1712](https://github.com/YanChao001/serial-workbench/pull/1712) [工作区](../../e2e/browser/workspace-workflow.spec.ts)并排显示置顶的 A017 与两个同名前缀的 A018。修复前 1360 px 下只看到名称开头和重名编号，420 px 下中文选择框也遮住尾号。中英两组复验标签保留尾号及 `(2)`，键盘改选 `(1)` 后焦点回到选择框，零连接、零发送。[次窗](../../e2e/browser/session-window.spec.ts)从设置页接收会话，核对本窗长设备名、独立草稿及零重复连接。[双会话对比](../../e2e/browser/live-session-comparison.spec.ts)在 700 px 下仅一侧折行，两列首条记录齐平。缩至 420 px 后用空格交换，长名完整，焦点保留，零发送。

[#1667](https://github.com/YanChao001/serial-workbench/pull/1667) 用[窗口回归](../../e2e/browser/session-window.spec.ts)打开四个同名虚拟视图，在第四份草稿中选中 `AT+VIEW=4` 的末位。原来从 1400 缩到 720 像素时活动标签完全不可见。现在往返调整至 420–960 像素，选中标签与 `(4)` 完整可见，完整名称仍可读取，草稿焦点与选区保持。展开侧栏后当前视图仍可辨认，Home / End 能聚焦并显示首末标签，全程零发送、零关闭。

[#1649](https://github.com/YanChao001/serial-workbench/pull/1649) [默认标签](../../src/features/workbench/workspace-layout.test.tsx)在同名设备出现时补充来源，目录重排和当前设备暂时缺失都保留原标签和草稿。恢复唯一名称后省略来源。用户命名的视图沿用原名。对照[发送历史](./io.md#发送历史io-06)和[终端确认](./io.md#大块粘贴与粘贴保护)核对目标。

[#1635](https://github.com/YanChao001/serial-workbench/pull/1635) [工作区图标选择](../../e2e/browser/workbench-tools-layout.spec.ts)曾在减少动效时等退场动画，选择器已卸载。880 px 下启用常规动效，暂停退场并确认重开复用原节点。420、640、1400 px 下减少动效，确认关闭即卸载。两种路径均检查 Esc 回焦、保留自定义符号、重新打开后选择 USB 图标和保存结果。

1. 在含三个视图的工作区选中第二个，修改名称、颜色与图标，勾选「置顶标签」并保存。标签移到前面，选中项、设备与草稿保持不变。名称能区分视图，读屏可读出置顶状态。
2. 用方向键、Home 和 Delete 按可见顺序切换和关闭，核对焦点、活动面板与设备一致。多个置顶项保持组内顺序。刷新后检查标签属性，取消置顶并保存，再刷新确认恢复原顺序。
3. 两个客户端打开同一工作区。一个保存后，另一个应读到同一视图的名称、颜色、图标和置顶状态。旧查询、迟到的变更事件或其他工作区的更新不能回退当前文档。切换到版本号较小的其他工作区仍可正常加载。

运行 `pnpm test:browser workspace-workflow.spec.ts -g "pinning a renamed view"`、`pnpm exec vitest run src/providers/host.test.tsx src/features/workbench/workspace-layout.test.tsx src/features/workbench/workspace-editor.test.tsx` 和 `cargo test --locked -p serial-workbench-host --test shared_documents_host --test shared_documents`。浏览器用模拟 Host，Rust 联测用隔离 Host 的独立客户端。原生窗口和发行安装另验。

## 会话克隆（SESS-05）

在工作区的「视图操作」中复制视图，命名并保存。副本有独立的视图与设备绑定，沿用原串口参数和重连偏好。切换到副本后打开设备库，在已保存的绑定中核对名称与设备身份，再选新设备并保存绑定。工作区编辑器的绑定下拉用于改用已有配置。

- **同端口。** 原视图和副本只打开一次端口。用同一批数据在原视图选中 `OK`，切换到副本显示 HEX `4F 4B 0D 0A`。确认选区不串用，格式和发送草稿各自保留，没有发送请求。
- **换设备。** 在已连接的源视图上复制，设备库默认定位所选副本。确认换绑后原连接仍在，副本等待显式打开。核对两次打开使用不同设备和同一套参数。Host 重启后复查两个绑定、视图、收藏和重连策略。
- **复验。** 运行 `pnpm test:browser workspace-workflow.spec.ts -g "a cloned live view|a person can create two views"` 和 `cargo test --locked -p serial-workbench-host --test device_runtime_host host_favorites_and_rebind_share_document_cas_and_preserve_binding_preferences`。浏览器使用模拟设备目录，Host 使用隔离存储与受控提供方。物理双口并测另验。

## 复现实验包（SESS-09）

**同名替换。** [#1789](https://github.com/YanChao001/serial-workbench/pull/1789) 在 420 px 中文深色和 1240 px 英文浅色下用受控工作区和测试目录中的文件复验。重复录制只显示一次，未改动时可直达实验包。导入预览首屏显示替换范围。预览后覆盖同一路径，确认时重读所选文件，内容变化或读取失败均撤销确认并回焦文件按钮，工作区零写入。再次选择同名文件，从固件版本和波特率核对新预览。单独确认后只保存新配置一次，保留目标名称和本地录制关联。

**版本与确认。** [#1542](https://github.com/YanChao001/serial-workbench/pull/1542) 用 `pnpm test:ui e2e/browser/experiment-package.spec.ts` 核对 420 px 中文深色和 1240 px 英文浅色。固件版本可留空，填入 64 个合法字符仍能预览。追加第 65 个字符保留完整输入，多行粘贴保留分隔。两者均在对应预设行提示，禁止生成预览。保存和导入前，分别从预览区按住回车并用 Tab 切到确认按钮，文件保存和工作区写入均应为零。单独确认后核对导出内容与本地录制关联。

在工作区选择「文件」 → 「实验包」。在实际界面核对导出证据选择、脱敏预览、文件保存、导入依赖检查和配置替换。

导出时核对随包资料在固件版本之前。420 像素窄窗同时有多项连接预设时，录制选项在首屏可见，编辑固件版本时窗口和操作栏保持原位。已有录制使用可区分的编号，手动选取的文件显示文件名，预览沿用同一标签。导入预览核对异机录制的依赖状态，确认后仍可在目标工作区选择原有录制。异机引用留在依赖检查中。

Host 软件验收应核对一致修订、篡改与未来版本、源访问受限、解析器已禁用、录制缺失或摘要不符、空工作区、仅只读检查和导入后设备重新绑定。注入命令正文、USB 序列号、路径及错误详情作为样本，核对它们没有进入导出的 JSON。工作台验收另核对宽窄布局、稳定错误、键盘操作、保存取消、修改冲突和跨 Host 提示。

跨 Host 软件验收用[实验包交换专项](./lan.md#真实配对工作台专项)。场景启动两个隔离 Host 和无头 Chromium。源端封存 Virtual Echo 录制，从配对浏览器下载脱敏包。目标端检查解析器缺失和异机录制，确认前保持工作区，确认后按修订保存。设备库只列出目标工作区 Host 上可供重新绑定的设备，用户确认后保留原线路配置并使用新设备身份。查看浏览器动作收据、Host 修订及截图。实体串口、不同机器与正式安装另按相应环境复验。

## 会话模板（SESS-03）

[#1615](https://github.com/YanChao001/serial-workbench/pull/1615) [Arduino 示例](../../e2e/browser/session-templates.spec.ts)在端口旁保留 TCP 预填操作。分行端口禁用预填并关联原因，不生成可复制的错误命令。更正后只带入目标，不自动连接或发送。

[#1552](https://github.com/YanChao001/serial-workbench/pull/1552) 在[会话模板测试](../../src/features/workbench/session-template-tool.test.tsx)中延迟确认。确认期间更换设备、同名端口指纹变化、打开资格中断、实际提交的等待参数改变或关闭面板，旧点击失效，即使恢复原值也需重新操作。模板已覆盖的波特率变化不影响确认。连续点击只请求一次确认，按住 Enter 移焦不连接。[工作区测试](../../src/features/workbench/workspace-layout.test.tsx)另核对模板和连接序列在重绑前、确认后、指纹再次变化时的可用状态。

从[受控示例](../../e2e/browser/session-templates.spec.ts)核对模板用途和线路。打开前显示沿用的读取等待、写入等待及重连间隔。设备名紧邻「按模板打开」，按钮的辅助说明关联目标和参数。已有会话时宽窗并排对照线路，窄窗纵排，参数不同提示先关闭当前连接。

```text
宽窗                             窄窗
会话模板 [AT 模组 ▾]              会话模板 [AT 模组 ▾]
模板用途                          模板用途
模板参数      │ 当前连接          模板参数
115200 / 8N1  │ 19200 / 8E1       115200 / 8N1
流控          │ 流控              当前连接
请先关闭当前连接                 19200 / 8E1
目标设备    [按模板打开]         请先关闭当前连接
                                 目标设备   [按模板打开]
```

在工作台选择串口、PTY 或虚拟串口，从工作区菜单打开「会话模板」。STM32 调试和 AT 模组示例使用 115200 / 8N1，Modbus RTU 从站示例使用 19200 / 8E1。按设备文档核对线路参数后选择「按模板打开」。检查 Host 收到明确的配置，超时及重连间隔按原设备配置传入。打开已有会话时，切到线路参数不同的模板，核对仍显示原配置并要求先关闭。分别查看固件日志、载入 AT 示例。Modbus 从站模板连接成功且线路匹配后，进入从站页载入模型，核对没有重复打开设备。只有显式发送、模拟请求或启动从站才执行对应操作。用 `pnpm test:ui e2e/browser/session-templates.spec.ts --workers 1` 核对两种从站动作可见性、参数和接线。

若从站动作缺失，点击「管理插件」。先后退验证模板仍选中 Modbus 从机且不能打开，再进入管理页。已有插件可点「Modbus 从机详情」，缺包时从可信来源安装 `swb.reference.modbus.slave`，核对执行授权并启用。配对浏览器请在主机端处理。点击「返回 Modbus 从机模板」，检查自动恢复 19200 / 8E1 和原模板。动作登记后才可按模板打开，返回本身不连接、不发送、不启动从站。

无头浏览器用受控夹具验证安装、授权、启用和动作目录变化。Windows 原生 Host 的 `native_node_bundled_protocol_registers_on_first_start_and_restart` 已验证随包从站首次登记及重启恢复，受控对端收到两次应答，取消后可重新取得会话写权限。实机打开端口后以独立主站对照实际帧。STM32 接合适电平的串口设备读取启动日志，AT 模组按其实际设置核对命令回显、最终结果和异步通知。离线发行按同一签名候选分别复验首次启动和插件恢复。
