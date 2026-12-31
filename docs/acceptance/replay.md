# 回放与脱敏验收

[专项验收目录](../acceptance.md) · [测试环境](../testing.md) · [需求账本](../feature-status.json)

[只读回放控制](#只读回放控制) · [录制交互模拟](#录制交互模拟log-09) · [离线录制夹具](#离线录制夹具auto-19) · [发送式回放保护](#发送式回放保护log-14) · [录制内搜索](#录制内搜索log-10)

[日志脱敏](#日志脱敏log-07sec-02)

## 只读回放控制

**记录号与断点。** [#1537](https://github.com/YanChao001/serial-workbench/pull/1537) 用[面板单测](../../src/features/workbench/replay-panel.test.tsx)和[只读回放场景](../../e2e/browser/replay-layout.spec.ts)核对 64 位记录号、换行粘贴和百万条索引越界。错误关联输入框，归档定位显示有效范围，保留当前页。定位回车后按住并移焦到跳转按钮不再重复提交。设置或清除断点后焦点回到记录号，单步、变速和断点停靠按实际控制回执及快照验证。

**历史缺口（LOG-01、LOG-08、LOG-13）。** [回放学习](../../e2e/browser/protocol-learning.spec.ts)在 420 × 610 下显示事件缺口 `[5, 6)` 和高位 RX 字节范围。打开字段图后，不隐藏通知、不等待告警过期，检查第二行可操作、第一行可定位。换页后旧缺口退出。[回放图表](../../e2e/browser/replay-layout.spec.ts)保留来源与读者缺口，未知范围不计作零字节。[断线前历史](../../e2e/browser/session-reconnect.spec.ts)检查零字节缺口和导出原文。[通知回归](../../src/features/workbench/stream-gap-notices.test.tsx)检查历史页不记实时日志，不推进同源告警去重位置，实时新缺口仍能提示。

**键盘单步与跳转（LOG-08、UX-02）。** [按住 Enter 单步](https://github.com/YanChao001/serial-workbench/pull/1221)，等待读取时焦点留在按钮，按空格不能重复提交。回执到达后长按不继续读取，松开再按才前进一条。等待期间按 Tab 可移到跳转输入框，读取完成后焦点不跳回。到达末尾时禁用单步，全程不发送串口数据。 在跳转框输入有效记录号。组字期间按回车、键码 229、长按重复和带修饰键的回车都应保留当前位置，不暂停回放。结束组字后单独按一次回车，只提交一次定位。

**连续解码（TERM-06）。** 在[回放面板](../../src/features/workbench/replay-panel.test.tsx)和[浏览器回放](../../e2e/browser/replay-layout.spec.ts)中，将 `41 F0 9F` 与 `9A 80 42` 分两次单步读入。文本应依次显示 `A` 和 `🚀B`，后一页的 HEX 只含 `9A 80 42`。交错 RX、TX 时分别续接。暂停不丢失半个字符。跳转、缺口、换源、改编码时清空相应状态。跳到另一个后半段不能拼回原字符，再定位到完整记录应恢复。冻结正文后继续单步，后台仍按顺序接收分段。遇到未展开引用时冻结正文不变。恢复后只显示最新页，HEX 和计数来自这一页。单独分页的长记录和未展开的引用保持独立边界。

用 `cargo test --locked -p serial-workbench-host --test replay_readonly --test capture_integrity` 复验 LOG-08。用可控时钟核对播放中切换倍率、暂停期间调整及跳转后的精确到期点。打开同一录制的两个 reader，检查断点只影响对应游标。核对单步保持暂停、未跨过下一条记录、大记录可按引用读回原始 JSON 和摘要，以及预算不足时游标保留。控制终态沿用原回执格式，单独查询状态不会推进游标。

用 `pnpm exec vitest run src/features/workbench/replay-panel.test.tsx` 和 `pnpm test:ui e2e/browser/replay-layout.spec.ts --workers=1` 复验界面。通过工作台的录制入口打开只读回放，检查原时序、最快、暂停和跳转。调整倍率，设置记录断点，读取至断点，再单步读取保留原始来源的下一条记录。恢复、清除断点和读取失败均检查当前 reader 的展示和精确会话代次。

Windows 使用 `main@1dbb7d1b` 复验。7 项只读回放、31 项录制完整性、19 项面板单测和 10 项无头 Chromium 用例均通过。完整性测试按原有设置跳过百万条长测，该规模的结果见[百万行基准](./archive.md#大缓冲渲染与百万行基准disp-15perf-06)。补跑 `cargo test --locked -p serial-workbench-host --test capture_api_host trusted_capture_keeps_independent_owner_after_client_disconnect_and_replays_raw` 也通过，用真实 Host 和 Virtual Echo 核对客户端断开后继续录制、重新查询和回放原始字节。浏览器的控速、断点和单步使用工作台夹具。对应 `windows-host.log`、`windows-panel.log`、`windows-browser.log` 和 `windows-host-raw-replay.log` 在 `.cache/replay-readonly/`。

原生验收在隔离桌面中用系统文件选取打开已封存录制。按同一已知记录序列复跑变速、断点、单步和跳转，核对缺口及未知 TX 在工作台仍保留。四目标原生软件收据和实际串口源的复验范围见本节后续记录。正式签名安装候选仍待验。

`native_preflight_target=replay-readonly` 使用十条记录的封存样本。从工作区打开回放，验证单步仍暂停，200% 变速后停在第 3 条之前，再切回最快。跳转并单步读取第 6 条未知 TX 和第 9 条缺口，核对详情中的原始来源与事件范围。读完尾记录后复算档案摘要，并核对独立 Virtual Echo 零新增事件。原生收据保存为 `native-replay-readonly.json`。

Windows x64、macOS ARM64 和 macOS Intel 的原生收据来自候选 `366780fc`，Linux x64 的定向收据来自 `c2163a5c`。两候选的产品代码与样本相同。四份收据独立核对事件范围 `[8, 10)`、未知 TX 的源代次、档案索引和数据卷摘要。实际串口源见 [COM5 只读回放](#com5-封存录制的只读回放)。正式签名安装候选继续按适用条件验收。 [Windows x64](https://github.com/YanChao001/serial-workbench/actions/runs/47016897024/artifacts/15678327350) · [macOS ARM64](https://github.com/YanChao001/serial-workbench/actions/runs/47016897024/artifacts/15677903420) · [macOS Intel](https://github.com/YanChao001/serial-workbench/actions/runs/47016897024/artifacts/15676589167) · [Linux x64](https://github.com/YanChao001/serial-workbench/actions/runs/47041049734/artifacts/15688440985)

### COM5 封存录制的只读回放

复用 [Windows 串口持续收发与录制](./logging.md#windows-串口持续收发与录制) 输出的 `receipt.json` 与 `serial-loopback.swbr`。把输入环境变量设为这两个条目的共同目录，输出使用新路径。

```powershell
$env:SWB_TEST_LOG08_INPUT = (Resolve-Path '.cache/log01-serial-loopback/20261204-023146-com5').Path
$env:SWB_TEST_LOG08_OUTPUT = Join-Path $PWD ".cache/log08-com5-$(Get-Date -Format 'yyyyMMdd-HHmmss')"
cargo test --locked -p serial-workbench-host --test capture_api_host physical_serial_archive_replay_preserves_timing_and_read_only_controls -- --ignored --test-threads=1 --nocapture
```

隔离 Host 通过操作回执和 Raw 接口核对两条相邻实机事件的原速与 200% 到期边界。断点时当前游标停在该记录之前，单步后继续暂停，另一个读取器可照常读取。跳转更新读取器代次，尾条单步后到达末尾，最快模式逐条匹配封存目录，并核对原始双向载荷摘要。另开的实时会话保持相同 Raw 游标和事件列表，传输后端零写入。输出收据记录原封存指纹、回放副本指纹以及内容一致的清单、索引和数据卷摘要。用例通过已有录制取证，运行时无需连接串口。使用同一实机档案的隔离原生文件选取与正式签名包仍待验收。

## 录制交互模拟（LOG-09）

[#1861](https://github.com/YanChao001/serial-workbench/pull/1861) 用 `recorded peer keeps tentative HEX` 在 `0` 后输入候选 `1`。按住提交并完成选词后松开，剩余请求仍为 3 B。取消后续候选并往返两个对端，原标签保留 `01`，另一标签为空。重新提交一次才变为 2 B，全程无串口写入。中文窄窗在读取进度失败后选词，保留失败原因和输入，按住重读按钮不能触发重试。宽窗核对输入与录制响应对齐，窄窗核对错误底色及重试入口。

[#1809](https://github.com/YanChao001/serial-workbench/pull/1809) [进度读取](../../e2e/browser/replay-layout.spec.ts)失败时，明确提示重新读取模拟对端进度。中文窄窗连续两次失败仍保留 HEX、焦点和禁用的提交按钮。重读成功后才允许手动提交。若先前输入已接收，保留回执并清空已提交内容。英文窄窗下来源变化提示重新打开，撤权时收起输入和响应，恢复访问只查进度。全程无真实串口写入。

**选取录制的归属（LOG-08、LOG-09）。** [#1775](https://github.com/YanChao001/serial-workbench/pull/1775) [浏览器复验](../../e2e/browser/replay-layout.spec.ts)从快捷操作发起模拟，在工作区 B 编辑名称时交回 A 的文件，焦点留在名称框，后台没有打开旧对端。重新选取只提交新文件一次。420 像素中英文窗口从工作区菜单停止等待，焦点回到菜单。录制弹窗内原位停止、按 Esc 关闭或转到运行状态后，迟到的选择均不打开回放、不启动录制。普通串口零写入。[组件复验](../../src/features/workbench/workspace-layout.test.tsx)核对旧选择不能解除新等待，提交后切换工作区不会撤销操作。停止等待只忽略本次结果，系统文件窗口可能仍需手动关闭，原生窗口回焦另验。

**跨标签输入。** [#1773](https://github.com/YanChao001/serial-workbench/pull/1773) [双对端复验](../../e2e/browser/replay-layout.spec.ts)分别从快捷操作和工作区菜单打开录制。切换后保留各自未提交的 HEX，包括半个字节，已接收的输入不会回填。响应不全时切走再返回仍须重读，恢复后显示第 8 条的 `DE AD`，保留下一轮的 `04`。再次读取失败不复用旧接收提示。420 像素中文深色窗口核对重试焦点，普通串口零写入。[视图测试](../../src/features/workbench/view-send.test.ts)核对工作区、会话换代和卸载时清除临时内容，响应正文不缓存。

[#1719](https://github.com/YanChao001/serial-workbench/pull/1719) [独立录制对端回归](../../e2e/browser/replay-layout.spec.ts)在 A 的关闭按钮按住鼠标，用 F8 切到 B 后原位松手。两份录制都保留，焦点在 B 标签。重新聚焦关闭按钮并按 Enter，只关闭 B 当前代次一次，焦点回到 B 标签。切回 A 仍可操作，全程没有串口发送。

**提交和进度恢复。** [#1539](https://github.com/YanChao001/serial-workbench/pull/1539) 用 `pnpm test:ui e2e/browser/replay-layout.spec.ts -g "simulated peer"` 核对快捷操作和工作区菜单。初读失败允许先编辑，重新读取保留输入。残缺 HEX、超过本轮剩余字节和按住回车切到提交按钮均不提交。差异位置关联输入，修改后清除提示。成功回执清空本次输入，读取失败或响应范围不全时隐藏旧进度并禁用提交。重读核对原回执、保留下轮草稿并将焦点归还输入框。核对操作序列、录制序号、撤权隐藏和普通串口零写入。

先封存一份连续单流 Raw 录制。在工作区菜单用「打开回放」检查被动查看，再用「模拟录制对端」选择同一录制。分别输入匹配前缀、包含错误字节的片段和正确的余下字节。核对前缀后的进度、错误位置及重试、匹配后的 RX 原始字节和录制序号。模拟标签单独显示输入与响应，关闭命令以模拟会话为目标。每次完整匹配返回该请求后的响应记录。初始状态可以包含首笔请求前的 RX。互动模拟接受完整、未脱敏和未恢复的单来源字节流，最多 4,096 条记录、512 KiB 原始请求与响应字节、4 MiB 编码记录及 8 MiB 录制目录。交互模式的原生选取在登记文件时执行目录上限。超限和无法确认连续性时使用被动回放查看已有记录。

Host 专项用 `cargo test --locked -p serial-workbench-host --lib recorded_peer` 和 `cargo test --locked -p serial-workbench-host --test capture_api_host recorded_peer -- --test-threads=1`。用 Virtual Echo 的已确认 TX 与实际 RX 封存录制。用普通 `operation.get` 重查匹配、失败位置和幂等回执，对照 `replay.peer.state` 的累计字节和录制序号。提交多轮后用旧进度回执的范围重新核对早先的响应。核对第二调用者、旧修订、源文件变化和撤权。源内容撤权后由原所有者关闭并查询清理回执。取消先于效果提交时保留原位置并释放预留名额。普通发送须被拒绝，原设备 Raw 游标保持原值。准备桌面 `dist` 后，用 `cargo test --locked -p serial-workbench --lib capture_source_selection_registers_real_directory_and_replay_observes_revocation` 核对桌面桥拒绝超限目录、撤销后不重新授权和合格录制的登记。工作台用 `pnpm test:ui e2e/browser/replay-layout.spec.ts e2e/browser/capture-tail.spec.ts --workers=1`，覆盖宽窄窗、错误输入保留、模拟动作目标、超限后清除响应和撤权后关闭。

独立环境用已接线设备录制已知请求和响应，记录原始 TX/RX、来源序号和实际对端日志。断开真实设备后，从原生文件选取打开两种模式，重现同样的请求和响应。各适用平台保留原生工作台收据。正式签名安装包在独立环境复验同一封存录制的打开、交互、关闭和普通会话隔离。

软件定向预检选择 `native_preflight=true`、`desktop_e2e=false` 和 `native_preflight_target=recorded-peer`，一次运行四个桌面目标。用 Host 写入器封存「示例录制」，由真实系统目录选择器分别打开被动回放和模拟对端。核对被动读取三条记录、取消时保留回放、分段输入 `01` 后错误字节 `FF` 的定位及重试，再以 `02 03` 读回录制第 3 条的 `4F 4B 0A`。关闭模拟后核对已打开的 Virtual Echo 无新增 Raw 事件，并复算源目录内的文件摘要。产物 `native-recorded-peer.json` 的候选和架构与作业对应。独立物理对端和正式签名安装按前述场景取证。

候选 `499dced6` 的四目标原生软件收据已独立核对。各目标三次原生选择操作均回到原窗口，模拟结果和原始录制摘要一致。独立接线设备、已知且获准的请求响应和测试时段待确认。待取得正式签名安装包。 [原生预检](https://github.com/YanChao001/serial-workbench/actions/runs/47001525433) · [Windows x64](https://github.com/YanChao001/serial-workbench/actions/runs/47001525433/artifacts/15669128513) · [Linux x64](https://github.com/YanChao001/serial-workbench/actions/runs/47001525433/artifacts/15669363169) · [macOS ARM64](https://github.com/YanChao001/serial-workbench/actions/runs/47001525433/artifacts/15669364613) · [macOS Intel](https://github.com/YanChao001/serial-workbench/actions/runs/47001525433/artifacts/15669488830)

## 离线录制夹具（AUTO-19）

[#1873](https://github.com/YanChao001/serial-workbench/pull/1873) 用 `cancelling a fixture export` 在 410 × 460 中英文窗口运行失败样本。按 Enter 导出副本，等待时禁用运行和导出。模拟取消后焦点回到导出，仍可核对原文件名、失败字段与录制序号 4。再次导出成功后，副本回执替换运行结果。下一次取消不再显示旧成功提示。全程一次运行、三次明确导出请求。

[#1919](https://github.com/YanChao001/serial-workbench/pull/1919) 在 [Linux GTK](https://github.com/YanChao001/serial-workbench/actions/runs/52961676546) 和 [Windows](https://github.com/YanChao001/serial-workbench/actions/runs/52964408141) 先打开失败样本，再选择另一份夹具导出。取消保存后焦点回到导出，原文件名、失败字段和录制序号 3 仍在。成功导出后取消选源，旧回执清除。原件与已有副本字节保持不变。见 `native-offline-fixture.json` 和 `cancel-export.png`。Linux 截图暴露固定大窗留白，改为按内容定高，Windows 首轮还发现等待时焦点丢失。触发按钮保留焦点并拦截重复提交，复验新布局及两次取消均通过。[Intel Mac 和 Apple Silicon](https://github.com/YanChao001/serial-workbench/actions/runs/52966579500) 在 `456eb94b` 上通过同一组检查，两份回执均确认取消后保留第 3 条失败定位、焦点归还、已有文件未改、上次导出回执已清除。

**编辑与选文件。** [#1531](https://github.com/YanChao001/serial-workbench/pull/1531) 在[定义测试](../../src/features/workbench/offline-fixture-definition.test.ts)核对无符号整数、时钟余量、原始帧数量、字节总量与超长断言。运行 `pnpm test:ui e2e/browser/offline-fixture.spec.ts`，在种子最大值后再粘一位，提交应保留全部数字，焦点回到种子。坏帧提示轮次和字段。按住 Enter 从断言区移到创建按钮，确认没有文件请求。取消选择保留草稿和焦点。创建后再编辑，旧成功回执消失。切到文件页核对失败路径、录制序号、执行器摘要和副本文件名。

CLI 专项构建并运行同一候选的相邻 Host 与 CLI。使用独立给定的两轮请求和四条 RX 记录封存合成录制。测试进程转发验证通过的虚拟输入并逐条比较独立期望，核对中文相对路径、无配置目录副作用、原子导出、重复运行相同 JSON、不同种子导致的已知时钟差，以及错误路径、请求偏移和录制序号。

```sh
cargo build --locked -p serial-workbench-host -p serial-workbench-cli --bins
cargo test --locked -p serial-workbench-cli --test offline_fixture -- --ignored --skip signed_
cargo test --locked -p serial-workbench-host --lib recorded_peer
```

断言失败保留可检查的报告。损坏记录、未来执行器版本、未封存录制或已有目标均须被拒绝且不写入新文件。

协议场景在独立目录放置同源 CLI、Host 和[已验签的运行时资源](./extensions.md#签名运行时与-sdk)，布局沿用目标平台的安装形状。将 `SWB_TEST_FIXTURE_CLI_BIN` 设为该 CLI 的绝对路径，再运行以下命令。检查两个 RX 记录合成同一帧、字段读数的原始字节和数值、虚拟空闲分帧的未完成尾部、破坏预期后获得的定位，以及修改包摘要或使用未知规则后的拒绝。Node 版本和双方归档摘要应在导出与运行报告中一致。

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

真实桌面验收用独立环境打开工作台。Windows x64 定向运行「里程碑检查」，开启 `native_preflight` 并选择 `windows-offline-fixture`。该作业用 Host 写入器封存合成录制，通过真实系统选择器在中文路径创建、运行及导出签名分帧夹具。核对取消后保留草稿并回焦、已有文件未覆盖、错误帧定位到原始序号，以及导出副本和原件的 CLI 结果逐字节一致。候选摘要、原生对话框动作和执行报告见产物中的 `native-offline-fixture.json`。其他适用平台和发行签名安装包各自留收据。 [夹具用法](../development.md#离线录制夹具)

Windows x64 候选 `66195cb370fadd1b62028e112c7f6ba8dda5d6ba` 通过隔离 Runner 的原生专项。收据核对源目录「示例录制」、14 次对话框操作、断言失败的录制第 3 条及已有文件内容。中文原件和副本摘要同为 `752188a936df91e7606fefc03cfe70bd48d3ff4434f2755f4c019b8e2266eac7`。同包 CLI 用 Node 26.13.0 比较一帧，虚拟终点为 1010 ns，两次报告一致且未创建配置目录。 [定向运行](https://github.com/YanChao001/serial-workbench/actions/runs/46883741786) · [原生收据](https://github.com/YanChao001/serial-workbench/actions/runs/46883741786/artifacts/15604717341)

Linux x64 的定向入口选择 `linux-offline-fixture`。Ubuntu Runner 在独立 X11 显示与 D-Bus 会话中运行工作台，使用 GTK 3 真实系统选择器。测试用独立配置中的 GTK 书签进入夹具目录，按应用 PID 和前台窗口约束操作。通过 AT-SPI 确认中文条目、保存名称和覆盖确认，并复用同一场景与收据格式。

Linux x64 候选 `29f57cc915515b1c0dd29b602af2daa9479050f8` 通过 GTK 3 原生专项。独立核对 14 次对话框操作及「示例录制」的真实列表选择，连续选择在同一应用内交接焦点。已有文件的原始字节保持一致，两份中文夹具与 Windows 的文件摘要一致。完整 CLI 报告在两平台一致，失败断言定位到录制第 3 条。 [定向运行](https://github.com/YanChao001/serial-workbench/actions/runs/46893184988) · [原生收据](https://github.com/YanChao001/serial-workbench/actions/runs/46893184988/artifacts/15611107041)

macOS 的定向入口选择 `macos-offline-fixture`，分别在 arm64 和 Intel Runner 运行。助手先检查隔离会话的可访问性和原生事件权限，再通过 AppKit 面板导航、选择中文文件、处理覆盖确认及检查回焦。两种架构各保留自己的选择器与离线执行收据。

macOS 候选 `0ddd1e80fc77e9f4d04261554ce5bbab1ed22a3b` 在两种架构各通过 14 次原生操作。核对系统文件列表选中「示例录制」、取消时回焦、保存时使用中文名，以及确认覆盖后已有文件字节保持不变。两种架构的夹具原件与副本均匹配 Windows 和 Linux 的 SHA-256。完整 CLI 报告在四个桌面目标一致，Node 版本为 26.13.0，终点为 1010 ns，比较一帧，未创建配置目录。错误用例定位到录制第 3 条的预期帧。 [定向运行](https://github.com/YanChao001/serial-workbench/actions/runs/46914978899) · [arm64 收据](https://github.com/YanChao001/serial-workbench/actions/runs/46914978899/artifacts/15625230914) · [Intel x64 收据](https://github.com/YanChao001/serial-workbench/actions/runs/46914978899/artifacts/15625524064)

该需求采用封存录制、虚拟端口和独立 TCP 对端，硬件验收不适用。取得正式签名的安装候选后，在适用系统的隔离环境断网安装，以已安装的工作台和 CLI 复验同一录制、两份夹具、断言失败与覆盖保护。记录安装包摘要、随包解析器版本和执行收据。 [安装与发行验收](./release.md#安装与发行验收)

## 发送式回放保护（LOG-14）

**等待文件与预览。** [#1772](https://github.com/YanChao001/serial-workbench/pull/1772) [受控会话](../../e2e/browser/replay-transmit.spec.ts)在 420 像素中英文窗口核对无可写会话时停止选取，焦点回到原按钮。重选期间撤销发送确认，按空格停止后保留原文件。旧文件选择晚到不结束下一次预览。生成预览时目标转只读，速率恢复可编辑，焦点从失效按钮转到目标框。恢复可写后必须重选并生成新预览，旧结果 `DE AD BE` 不能覆盖 `01 02 03`。上述等待和重试均未调用发送。停止等待不取消已接纳的发送任务。

[#1736](https://github.com/YanChao001/serial-workbench/pull/1736) [回放与连接时序共用复验](../../e2e/browser/tool-stop.spec.ts)。在 A 等待执行时按住停止，A 结束且 B 开始后松开鼠标或空格，取消请求均为零，焦点回到 B 的状态。重新按回车只取消 B 一次，收到终态才显示已停止。另将 A 的取消失败延迟到 B 接替之后，B 仍可独立停止，不显示 A 的错误。

在没有本地可写会话的窗口，从活动查看另一客户端的回放。仅显示该任务、来源、目标会话和代次，可返回活动。定位不触发写入，受控 Host 允许取消时，明确按下「停止发送」只请求该任务。

[#1705](https://github.com/YanChao001/serial-workbench/pull/1705) [回放回归](../../e2e/browser/replay-transmit.spec.ts)预览 `01 02 03`，按住确认时暂时撤回写权限，读取权限不变。恢复后松开鼠标或空格，只保留一次预览、零发送，焦点回到最终字节。辅助说明包含目标、会话代次、3 字节与 1024 B/s。重新按回车后只提交一次，确认接纳 3 字节。单独撤回读取权限或切换会话代次时，旧预览失效。

**目标失效。** [#1643](https://github.com/YanChao001/serial-workbench/pull/1643) 在[受控会话](../../e2e/browser/replay-transmit.spec.ts)核对中英文无可写会话时的操作提示和键盘焦点，选择录制仍可用。展开目标列表时将唯一会话改为只读，列表关闭且焦点回到目标栏，保留录制和速率。恢复同代会话后须重选，第二次预览完成才可确认，两次预览共零次发送。

**单次确认与范围输入。** [#1536](https://github.com/YanChao001/serial-workbench/pull/1536) 用 `pnpm test:ui e2e/browser/replay-transmit.spec.ts` 在受控会话核对重选文件后取消仍保留原文件，发送须重新预览。模拟拒绝后确认停用，重新预览清除旧错误且不重发。验证速率上限及越界、跨行粘贴、折叠后的范围错误、旧配置版本、按住回车移焦、撤权及同名会话重连。最后仅对重新选择并独立确认的新代次提交一次。

[键盘确认](./io.md#定时与循环发送io-09)从速率输入框开始。预览已就绪且目标可写时，按住 Enter 并用 Tab 移到确认按钮，重复按键不得提交。松开再按只提交一次，回执仍应匹配预览目标和字节。

[受控发送用例](../../crates/host/tests/support/tx_capture.rs)通过真实 IPC 核对回执、对端、Raw、录制和预览。用工作台的固定样本 `ABC` 加 CRLF，按 UTF-16LE 编码后对字节区间 `[2, 10)` 求 Sum-8，最终发送 `41 00 42 00 43 00 0D 00 0A 00 9C`。再发送 `01 02 03 04 05`，对端收到 `01 03 04`，后端乱序确认 `04` 和 `01`，`03` 的结果未知。预览只应按原偏移给出 `01 04`，录制保留原回执。写入立即报错且含未知范围时，后续发送应暂停。

准备一份封存 Raw 录制和一个已经打开的可写流式会话。在工作区菜单打开「发送式回放」，选取录制和会话。生成预览并核对当前设备、线路配置、TX 方向、实际字节、速率与原录制位置。最终字节旁核对设备名、会话 ID 和代次。即使设备名、会话 ID 和配置不变，重连换代后也应清空目标与预览，保留录制和速率。重选目标、生成新预览并确认前，发送请求数保持为零。编辑任一字段后检查旧确认失效。撤销目标写权限时确认按钮停用，撤销源读取权限时移除预览。独立发送运行时，若详情读取权撤销，允许查看摘要且有取消权限的操作者仍可请求停止。普通只读回放和交互模拟继续使用各自入口。Host 专项分别覆盖宿主管理的录制引用和通过目录选择器登记的录制文件引用，核对两种来源均能完成确认发送并保存结算回执。

用 `cargo test --locked -p serial-workbench-host --lib replay_transmit` 核对已确认前缀、未知尾段、源范围剪裁、多源歧义和相互冲突的证据。用 `cargo test --locked -p serial-workbench-host --test capture_api_host replay_transmit -- --test-threads=1` 打开隔离 Host 的 Virtual Echo。独立 Raw 游标确认预览、变速后旧摘要、目标代次不匹配和源文件变化期间零写入。对一次显式任务核对实际 TX、幂等重查、分片范围与公开回执权限。以每秒 1 字节启动 24 字节回放，首笔接纳后停止。核对停止终态、已接纳前缀和再次查询的封存收据。用 `cargo test --locked -p serial-workbench-host --lib replay_source_changed_after_mailbox_submission_is_known_zero_write` 暂停设备 owner，在分片进入邮箱后暂停元数据复核，核对设备仍能响应队列状态。改变录制目录再继续，核对无后端写入、零未知字节，且目标会话仍可写。用 `cargo test --locked -p serial-workbench-host --test transfer_evidence_storage` 核对回放分片随原操作清理，运行中的回执仍可读。

用 `pnpm test:ui e2e/browser/replay-transmit.spec.ts e2e/browser/replay-layout.spec.ts e2e/browser/capture-tail.spec.ts e2e/browser/broadcast-send.spec.ts --workers=1` 检查宽窄窗口、菜单按钮命中、范围和速率更新、源与目标权限变化、确认、关闭回放工具后在任务页查询和重开后恢复回执。独立环境进一步用接线设备和对应捕获样本核对实际方向、分段、限速、取消和换代，再按适用平台和正式安装候选取证。

独立桌面按 [持续集成](../testing.md#持续集成) 运行 `replay-transmit` 原生预检。使用系统目录选择器取消后再选择封存的「示例录制」，核对取消时文件名为空、选中后显示目录名。两次预览均核对实时目标设备、会话 ID、代次、TX 字节 `01 02 03` 和原录制第 1 条。变更速率后应清除旧预览，重新预览后才可确认。用独立 Raw 查询取证确认前零事件、确认后一次 TX 和相同 RX，复算源目录摘要，并从任务列表和重新打开的工具取回同一终态。收据为 `native-replay-transmit.json`。

[候选 `7284a31d` 的四目标原生预检](https://github.com/YanChao001/serial-workbench/actions/runs/50526919392)通过。已逐份核对 [Windows x64](https://github.com/YanChao001/serial-workbench/actions/runs/50526919392/artifacts/17325193008)、[Linux x64](https://github.com/YanChao001/serial-workbench/actions/runs/50526919392/artifacts/17324783910)、[Apple Silicon](https://github.com/YanChao001/serial-workbench/actions/runs/50526919392/artifacts/17324669512) 和 [Intel Mac](https://github.com/YanChao001/serial-workbench/actions/runs/50526919392/artifacts/17326186595) 的原生收据。系统目录选择器取消、重选和回焦通过。从 1024 改为 2048 B/s 后旧预览失效，两次预览均核对目标会话和代次。确认前无事件，确认后 Virtual Echo 只接纳一次 3 字节发送，未知 0 字节，回显 `01 02 03`。从任务页取回同一回执，原录制摘要未变。独立接线和正式安装包另验。 [前次预检](https://github.com/YanChao001/serial-workbench/actions/runs/47010803575)

### COM5 发送式回放实机验收

复用 [Windows 串口持续收发与录制](./logging.md#windows-串口持续收发与录制) 的收据和封存目录。将目标设为已获准、TX/RX 短接的 COM 端口。用例按 115200 8N1、无流控打开，同时将选定的原始 TX 与此前生成的测试字节比对，选中范围匹配后才会发送。

```powershell
$env:SWB_TEST_LOG14_LOOPBACK_PORT = 'COM5'
$env:SWB_TEST_LOG14_INPUT = (Resolve-Path '.cache/log01-serial-loopback/20261204-023146-com5').Path
$env:SWB_TEST_LOG14_OUTPUT = Join-Path $PWD ".cache/log14-com5-$(Get-Date -Format 'yyyyMMdd-HHmmss')"
cargo test --locked -p serial-workbench-host --test capture_api_host physical_serial_replay_transmit_requires_confirmation_and_preserves_receipts -- --ignored --test-threads=1 --nocapture
```

对照预览的设备代次、线路参数、速率、TX 字节和原录制范围。验证预览、旧摘要、错误代次、只读权限均保持实机 Raw 游标。一次确认以 160 字节/秒回放 160 字节，同一请求重查返回原操作。逐分片核对实机 TX 意图、最终结算、RX 回环和原录制位置。另用每秒 1 字节的 24 字节预览，首片接纳后取消，核对零未知字节、封存的实际前缀以及下一个发送时隙零新增事件。保留 `receipt.json` 和 LOG-01 封存录制，收据可复核目标、操作和各分片。独立响应设备、使用该档案的隔离原生桌面流程以及正式签名安装各自取证。

## 录制内搜索（LOG-10）

**输入和定位。** [#1538](https://github.com/YanChao001/serial-workbench/pull/1538) 用 `pnpm test:ui e2e/browser/replay-layout.spec.ts -g "recording search"` 核对中文深色和英文浅色。组字回车、Shift+回车、超出 256 字节的文本和不完整的 HEX 不发查询。多行文本保留原输入并提示如何搜索换行，HEX 按行分隔字节。改写条件后不显示先前的字段错误。按住回车只发起一轮搜索，核对一次启动和一次自动翻页，结果跳转按钮关联方向、记录与字节范围，关闭后焦点回到入口。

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

## 日志脱敏（LOG-07／SEC-02）

**规则和样例边界。** [#1532](https://github.com/YanChao001/serial-workbench/pull/1532) 运行 `pnpm test:ui e2e/browser/workbench-tool-layout.spec.ts -g "capture tools"`。在 256 个 ASCII 字符后追加正则结尾符，核对完整保留。替换为 129 个 ASCII 字符、43 个中文字符或两行文本，均应提示对应字段，禁止开始录制。修正规则后输入超过 8192 个 UTF-8 字节或 64 行的样例，只阻止预览。核对 64 行末尾带换行仍可预览、切换样例后旧结果失效，开始录制仅提交当前规则。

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

独立 Node 读盘的合成 0.3 夹具覆盖双卷、录制时钟、索引、规则摘要和略过记录。负例核对混入原始事件、脱敏结果内携带原始字段、额外文件及规则摘要不一致。0.1／0.2 的原始卷回归继续通过。真实 Host 交叉用例在录制前依据输入建立预期文字、方向、源代次、原始字节范围和规则。Host 停止并结算后，Node 直接扫描卷、清单和索引，验证规则摘要、逐帧与逐卷摘要、索引偏移、时钟顺序和两向变换结果。现场目录和结果随测试临时目录回收。Windows 本机通过，四目标 Rust 工作流已接入该用例。 [独立读盘脚本](../../scripts/test-capture-container-independent.mjs)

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

### COM5 脱敏落盘与撤权

在 Windows 选择已获准写入并短接 TX/RX 的端口，使用 115200 8N1、无流控。用例发送合成密钥、号码和坐标，分别切开 UTF-8 字符、密钥及号码。独立 Node 读者按封存卷和索引核对两个方向的三次替换。另行检查 TXT、CSV、JSONL 的变换正文，撤销录制读权后复查旧回放、新导出以及原导出任务的回执。目标证据目录需为绝对路径且尚未存在。

```powershell
$env:SWB_TEST_CAPTURE_NODE_BIN = (node -p 'process.execPath').Trim()
$env:SWB_TEST_LOG07_LOOPBACK_PORT = 'COM5'
$env:SWB_TEST_LOG07_OUTPUT = '<新的证据目录绝对路径>'
cargo test --locked -p serial-workbench-host --test capture_api_host physical_redaction_keeps_only_transformed_capture_and_export -- --ignored --exact --test-threads=1
```

Windows x64 候选 `a84bd24c4f36cd13fedb4b22b5a6cc4f1a2310d5` 通过 Host 录制单测和 API 共 60 项，另有 15 项按默认配置跳过。独立读回与 COM5 场景分别显式运行通过。Raw 和状态订阅的撤权回归 2 项、独立读者测试 19 项、前端单测 34 项及无头 Chromium 4 项均通过。Host API 日志 SHA-256 为 `ad05e27e1d7f2f2d75190bc4c61f31695eff90d81e14b1219a3754570cce563e`，撤权事件日志为 `1f246e4028819f38db6fc02921f9d6bab807487dda830f6490ea1256948b660c`。 [交付 PR #293](https://github.com/YanChao001/serial-workbench/pull/293)

同一候选通过 COM5 实机短接回环。发送尝试和实际接收各覆盖 64 字节，各得到一条替换了三处的文字。Node 独立读盘核对原字节范围、分块跨越的记录位置、索引及摘要。三种导出无合成原文及原块 Base64。撤权后旧回放、新导出、原导出任务回执拒绝访问。Host 与独立读回收据 SHA-256 分别为 `dd71007ff0b4b2531ce861abe00676b961b0c5ccfc3dbb6d26dd2103c255e212`、`0eefe12de1ab98db5ede62fbea4a4bcbe27e75160937b8d62aae57e203db4839`，证据位于 `.cache/log07-candidate-com5-20261208-114759/`。适用平台的原生窗口及正式发行继续验收。
