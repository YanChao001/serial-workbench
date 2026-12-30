# 日志与录制验收

[专项验收目录](../acceptance.md) · [测试环境](../testing.md) · [需求账本](../feature-status.json)

[文本日志](#文本日志log-02) · [结构化日志](#结构化日志log-03) · [自动命名与分卷](#自动命名与分卷log-04) · [追加与覆盖](#追加与覆盖log-05) · [异步写盘](#异步写盘log-06)

[磁盘保护](#磁盘保护log-11) · [崩溃安全](#崩溃安全log-12) · [日志来源和时间基准](#日志来源和时间基准log-13) · [原始字节日志](#原始字节日志log-01) · [会话崩溃恢复](#会话崩溃恢复sess-06)

[独立录制格式](#独立录制格式)

## 文本日志（LOG-02）

在录制工具的「回放与修复」中选择已封存录制，将导出格式设为「文本日志（TXT）」。用包含跨块文字及无效字节的样本检查逻辑行可直接搜索。验证接收时间、源时间及其回退标记、收发方向、转义与原始字节范围。切换到 CSV 或 JSONL 时核对 TXT 设置与目标文件分别保存。脱敏录制的 TXT 只包含已变换正文与省略记录。 [TXT 格式](../contracts/capture-container-v0.md) · [录制工具检查](../../src/features/workbench/capture-tools.test.tsx)

用 `cargo test --locked -p serial-workbench-host --lib -- capture::text_export::final_fix_tests:: replay_search_joins_only_contiguous_fragments_of_the_same_message` 验证消息边界。同一报文的两个连续分片 `E4` 和 `B8 AD` 可解出“中”。独立报文须分别解码。两条空报文即使起始位置相同，也要分别保留序号与零长区间。TXT 核对 `empty-message` 和字节转义，JSONL 与 CSV 逐条比对正文和来源。回放搜索不得越过空分片或消息类型变化。

Windows x64 实现候选 `547f31de0220d1707d32000ee52ad45e44e3c893` 通过 `cargo test --locked -p serial-workbench-host --lib capture::text_export` 的 9 项和 `cargo test --locked -p serial-workbench-host --test capture_api_host` 的 23 项，后者有 14 项依默认配置跳过。通过实际 Host 保存及独立文件读回核对 TXT 字节、方向过滤、源时间回退与脱敏。另用中英文无头 Chromium 在 1240 和 420 px 窗口检查格式及选项，截图在本机 `.cache/log02-ui-results/`。两个 Rust 日志的 SHA-256 依次为 `69dc2407965ae0aed38632c380aadebbd769a71c01c91681a35c8ea0ef59c3c5` 和 `d5cb347eb847b92c3a0c497230b55229eb239ec4b33e3cbec9c2f331da27546b`。各平台原生保存对话框、物理串口及正式发行按适用范围续验。 [交付 PR #289](https://github.com/YanChao001/serial-workbench/pull/289)

## 结构化日志（LOG-03）

**文件选择与切页。** [#1770](https://github.com/YanChao001/serial-workbench/pull/1770) [工具窗口](../../e2e/browser/workbench-tool-layout.spec.ts)在 410、520 和 1240 像素宽度分别延迟返回回放源、恢复副本位置和 JSONL 路径。选取中再次回车不重复打开。空格停止后焦点回到选取按钮，切到高级页可继续操作。旧选择不覆盖文件、校验结果和输出路径，实际更换回放源才清除关联目标，未误提交恢复、导出或回放。[组件测试](../../src/features/workbench/capture-tools.test.tsx)核对取消离开后的重试，以及停用、重新启用 SQLite 导出后旧窗口不能带回路径。停止界面等待不会关闭系统窗口。

**导出结果。** [#1540](https://github.com/YanChao001/serial-workbench/pull/1540) 用 `pnpm test:ui e2e/browser/workbench-tool-layout.spec.ts -g "capture tools"` 在 410、520 和 1240 px 先后选择两份 JSONL 目标。核对选定第二份文件时第一份的完成状态消失，两次导出均对应实际来源和目标，切换 TXT 后不沿用旧状态。用 `pnpm test src/features/workbench/capture-tools.test.tsx` 核对 TXT 方向变化与 SQLite 停用。用户主动切换格式保留各自的位置。当前插件退出时回到 JSONL，须重选文件，重新启用插件也不恢复旧目标。运行中不重复提交，其他主机的同号回执不能解锁，旧版本和近期任务列表淘汰不能让终态退回运行中。验证凭据更新后原恢复目标失效。

**保存位置。** [#1535](https://github.com/YanChao001/serial-workbench/pull/1535) 在同一来源内分别记住 JSONL、CSV 的目标。重新选定来源后清空各格式的保存位置，切回旧格式仍需重选。仅选文件不发起导出、恢复或回放。运行 `pnpm test:ui e2e/browser/workbench-tool-layout.spec.ts -g "capture tools"` 复查中英文布局及底栏。

在串口工作台的录制工具中打开「回放」，选择已封存的录制和导出位置。CSV、JSONL 随应用提供。安装并启用独立签名的 SQLite 录制导出插件后，同一格式菜单提供 SQLite。先选格式再选其对应的目标文件，切换格式时保留各自选过的位置。停用插件后先确认 SQLite 选项与目标消失，再导出 CSV 或 JSONL。 [录制工具检查](../../src/features/workbench/capture-tools.test.tsx)

软件验收使用当前候选的固定 Node。将包含 `runtime/` 的目录设为 `SWB_NODE_RUNTIME_TEST_ROOT`，将当前 Rust 目标三元组设为 `SWB_SQLITE_LOG_TARGET`。macOS 同时将 `runtime/node-image.json` 的绝对路径设为 `SWB_NODE_RUNTIME_BUILD_IMAGE`。运行 `node scripts/ci-sqlite-log.mjs`。测试通过本机 Host 安装、确认执行信任并启用独立签名包，导出超过 1 MiB 的数据库。以独立 SQLite 连接执行 `integrity_check`，核对首末记录、超过 JavaScript 安全整数范围的来源序号、150 KB BLOB 和录制指纹。重复请求应返回同一回执，另一次请求写入已有目标应报冲突且保留原文件。成功后私有暂存目录应为空。四个目标的 `sqlite-log-host-<target>-attempt-<n>` 收据带候选、运行时和包摘要。 [可复现实验](../../scripts/ci-sqlite-log.mjs) · [数据批次回归](../../scripts/sqlite-log-export.test.mjs)

里程碑工作流使用 `sqlite_log_e2e` 开启上述定向验收。实机取证使用经允许的已知串口字节。保留发送和接收样本、原录制指纹、导出回执及独立 SQLite 查询结果，核对原始字节与录制坐标。市场分发和正式签名安装使用各自的发行候选。

候选 `e3a424cd` 在 Windows x64、Ubuntu x64、macOS arm64 和 macOS Intel 通过软件验收。四份签名 Host 收据均记录 1,200 条、超过 1 MiB 的数据库、64 位源序号、幂等回执、拒绝覆盖及暂存清理。第二次尝试定向复跑 Ubuntu 原生崩溃恢复及 macOS Intel 的 Rust 作业，四目标原生桌面及最终质量门禁通过。 [最终门禁](https://github.com/YanChao001/serial-workbench/actions/runs/47746730440/attempts/2) · [Windows x64](https://github.com/YanChao001/serial-workbench/actions/runs/47746730440/artifacts/16030123965) · [Ubuntu x64](https://github.com/YanChao001/serial-workbench/actions/runs/47746730440/artifacts/16030945541) · [macOS arm64](https://github.com/YanChao001/serial-workbench/actions/runs/47746730440/artifacts/16030390070) · [macOS Intel](https://github.com/YanChao001/serial-workbench/actions/runs/47746730440/artifacts/16035177467)

Windows x64 候选 `e3a424cd` 在 COM5 短接回环（115200 8N1，无流控）持续收发 120.316 秒，每个方向 788,480 字节，封存 4,015 条记录。独立签名包将实录导出为 4,755,456 字节的 SQLite。独立只读连接通过 `integrity_check`，按录制顺序核对双向字节摘要、字节范围、首末事件、写入意图和终态回执。按同一请求重放得到原回执。封存副本按源文件 SHA-256 核实，导出指纹与该副本一致。SQLite 收据 SHA-256 为 `03b14a03eec81d126885c730256d62d9458c76c661679e65d1b98d33b8a08091`，本机原件在 `.cache/log03-com5-e3a424cd/`。 [实机证据索引](https://github.com/YanChao001/serial-workbench/pull/236)

## 自动命名与分卷（LOG-04）

[写入端回归](../../crates/host/src/capture/writer_tests.rs)用固定时钟分别模拟慢盘和积压后集中写入。0.2 起按批次入队的相对录制时间分卷，0.1 维持原计时。同步和磁盘检查仍按实际写盘时间。运行 `cargo test --locked -p serial-workbench-host --lib -- capture::writer::tests redacted_tail_ capture::redaction::recording::tests --test-threads=1`。脱敏录制在 0 ms 写入完整行，150 ms 追加未闭合片段，650 ms 停止。分卷阈值 100 ms 时应有两卷，收尾省略记录位置为 150 ms。同批残行应只生成一卷。

原始录制允许从会话中段开始。之后按源和代次分别检查事件与缺口的连续性，跨卷也不能跳号、回退或回绕。用 `node --test scripts/test-capture-container-independent.test.mjs` 对照独立读回，异常记录前的完整前缀应可定位。

从串口工作台的录制入口打开保存对话框，核对建议名称包含打开会话的端口、实时波特率、UTC 时间及短标识。同秒打开两次时建议名称不同。选用已存在的录制目录时，新建拒绝写入，原录制指纹保持一致。按默认阈值，待写记录会使当前卷超过 64 MiB，或距该卷首条记录已满 60 分钟时，Host 将完整记录写入下一卷。

运行 `cargo test --locked -p serial-workbench --lib file_resource_commands::tests::capture_name` 校验文件名和实际日期边界。运行 `cargo test --locked -p serial-workbench-host --test capture_integrity --test capture_storage_limits`，用短阈值分别触发时间和大小分卷。独立校验卷及索引，逐条比对记录序号、原始字节范围与回放正文。样例使用 UTC 午夜前后的接收时间并模拟系统时钟回拨，核对换卷继续按单调录制时间。用同名路径重复新建并核对原件指纹。 [录制容器格式](../contracts/capture-container-v0.md)

Windows x64 候选 `94785ceeabde28ce3b8aa0e0f82adcca29212d86` 通过桌面命名测试 4 项、Host 录制完整性与容量测试 36 项，以及工作台入口和桥接测试 33 项。Host 另有 1 项规模测试按默认配置跳过。两个 Rust 日志的 SHA-256 依次为 `e4e0e8a6a102a655a655cceb3a4bb94b94d7f71d0468293f5941894bf6edb5c7` 和 `f33998fc48948be6b3d35b3c47a04d238534f2b091ae54170299e985754a5d2f`。各平台真实保存对话框、物理串口长跑及发行按适用范围续验。 [交付 PR #290](https://github.com/YanChao001/serial-workbench/pull/290)

## 追加与覆盖（LOG-05）

[#1808](https://github.com/YanChao001/serial-workbench/pull/1808) [同名来源与长录制名](../../e2e/browser/m1b-observability.spec.ts)在 390 × 520 同时打开两个同名虚拟设备，录制来源为选中的第二个会话。高级页核对设备、代次、替换方式和文件名末尾的工位号。按 Enter 前往录制页，焦点落在未勾选的确认框，完整文件名可读。只有按空格确认后才允许开始，全程未提交录制。[组件测试](../../src/features/workbench/capture-tools.test.tsx)另验增加来源会清除旧勾选。

**录制来源变化。** [#1769](https://github.com/YanChao001/serial-workbench/pull/1769) [中英工作台](../../e2e/browser/m1b-observability.spec.ts)选好已有录制并确认替换，将会话改为只读再恢复。原目录仍在，勾选已清除，开始按钮保持禁用。重新按空格确认后，在高级页核对设备、会话、代次、替换方式和文件名。核对 410 像素中文深色长文件名、880 像素英文浅色、无可写会话的提示及全程零提交。[组件测试](../../src/features/workbench/capture-tools.test.tsx)另验设备改变、同名会话代次变化和断开后恢复，等值刷新不应清除勾选。实际替换仍校验文件指纹。

**切换写入方式。** [#1533](https://github.com/YanChao001/serial-workbench/pull/1533) 在[录制工具测试](../../src/features/workbench/capture-tools.test.tsx)及无头回归中从新建切到追加或覆盖，旧保存路径退出，原授权晚到也不能提交。追加与覆盖可共用已选目录，切回覆盖要重新确认。确认框关联录制名，高级页开始按钮旁核对方式和目标。取消重选、读取失败或更换连接后，旧确认无效。

在「录制」选择写入方式。新建由保存对话框选择路径，追加和覆盖由目录选择器选择既有录制。先完成一段录制，再改变同一会话的串口参数，确认追加拒绝且指纹仍一致。恢复原设置再追加，核对原卷和索引逐字节相同，同一录制发布新修订，旧修订被拒绝。通过只读回放核对暂停期间的配置事件被 `capture_paused` 缺口覆盖，新接收字节与已发送的样本一致。

覆盖使用当前目标指纹并要求显式确认。尝试以过期指纹覆盖，确认拒绝且目标目录无变化。正确覆盖从单独候选开始，在校验接收内容后才发布新录制，原卷、索引、清单在历史目录逐字节保留。核对异常退出时的已验证前缀及同名路径冲突。 [Host 录制测试](../../crates/host/tests/capture_api_host.rs) · [容器验证测试](../../crates/host/tests/capture_integrity.rs)

界面用中英文窄窗和宽窗检查录制、回放及 TXT 选项。标签和控件同行，控件的两侧边缘和高度一致。文件选择器的图标按钮贴右，长文件名可聚焦选中。文件传输、工作区和实验包导入复用文件行，在极窄窗口验证单列回退。 [工具窗布局测试](../../e2e/browser/workbench-tool-layout.spec.ts)

Windows x64 实现候选 `14b04a1b6276e0e7a0323af19d2da098c2a2d6bf` 通过 67 项 Host 录制、完整性、恢复和容量测试，另有 15 项按默认配置跳过。还通过 15 项桌面文件选择授权测试、55 项前端单测及 18 项无头 Chromium 定向测试。浏览器覆盖中英、浅深、窄窗和 320 px 时的单列回退。主截图在 `.cache/log05-browser-final-results/`，附加验证在 `.cache/log05-related-results/`。Host 与主浏览器日志的 SHA-256 分别为 `8a5418d545b94643955d476efd352e033cac9034e4e9183f2d39b1caa0b34716`、`22a996e2d574aaea2c3d4ab777dfe6679ec7b9a0a572e80bc81a7f5cfbb0580b`。各适用平台的真实系统对话框、物理串口和发行继续验收。 [交付 PR #291](https://github.com/YanChao001/serial-workbench/pull/291)

## 异步写盘（LOG-06）

**运行状态与停止。** [#1534](https://github.com/YanChao001/serial-workbench/pull/1534) 在[受控共享录制](../../e2e/browser/lan-access.spec.ts)中以 420 px 窄窗从精确字节按住回车移焦至停止，核对零调用，松开后再按只提交一次。请求中显示等待，封存后才可打开。刷新失败保留上次计数并标明快照，重试成功后清除标记，焦点留在状态。[状态单测](../../src/features/workbench/capture-status.test.tsx)另验首次读取失败、权限变化、停止失败可重试和已封存后晚到的停止错误。

**平台回归。** [候选 `3ffc1985`](https://github.com/YanChao001/serial-workbench/actions/runs/49630362028) 的 [Windows](https://github.com/YanChao001/serial-workbench/actions/runs/49630362028/job/152853874187)、[Linux](https://github.com/YanChao001/serial-workbench/actions/runs/49630362028/job/152853874178)、[Apple Silicon](https://github.com/YanChao001/serial-workbench/actions/runs/49630362028/job/152853874155) 和 [Intel Mac](https://github.com/YanChao001/serial-workbench/actions/runs/49630362028/job/152853874260) 均通过含启动回执回归的 Rust 单元测试。

**启动回执与状态查询。** [Host 回归](../../crates/host/src/capture/final_fix_tests.rs) `published_capture_reference_immediately_exposes_the_live_summary` 在新建和追加的回执可读后暂停启动流程。此时按引用查询必须匹配本次操作并返回 `Recording`，放行后验证写入和停止。回执写入失败时关闭订阅、撤销活动登记并保留原错误，未封存的前缀按恢复流程另存，禁止直接追加。

**录制队列诊断（PERF-10）。** [操作查询](../../crates/host/src/operation_inspection.rs)按[队列错误约定](../contracts/stream-and-operations-v0.md)筛选失败详情，不修改持久记录。[录制面板](../../src/features/workbench/capture-panel.tsx)仅在执行 Host、操作、操作者、动作、修订与失败状态一致时显示队列原因。缺少授权详情时沿用通用错误。中英文[局域网录制](../../e2e/browser/lan-access.spec.ts)重复打开两次，核对申请 75,720 字节、拒绝后采样可用 34,328 字节，同步 3 条、验证 0 条，不显示内部错误原文、不重复弹出通知。

多条录制按执行 Host、操作者、动作和操作编号归组，摘要迟到时保留正在等待的停止请求。状态中的录制编号必须与引用一致，已知归属操作必须匹配。追加换主后若轮询冲突，保留上次可信水位并禁用停止，重试读到匹配状态后再恢复操作。

[慢盘回归](../../crates/host/src/capture/final_fix_tests.rs)用受控对端阻塞写盘，核对同一操作的失败码、录制归属和进度。在队列溢出且收尾同步成功的样本中，进度与已同步条数一致，状态仍为已验证 0 条。独立扫描确认同一录制的可恢复前缀等于已同步条数。写盘本身失败时以独立扫描为准。

**写盘失败与恢复范围。** Windows 受控对端先提交 3 条，再注入故障。用 `cargo test --locked -p serial-workbench-host --lib capture_checkpoint_ -- --test-threads=1` 联查操作失败码、录制归属、同步进度、源文件指纹及恢复副本。

| 故障                 | 已写入 | 已刷新 | 已同步 | 已验证 | 独立恢复 |
| -------------------- | -----: | -----: | -----: | -----: | -------: |
| 下一帧只写入 12 字节 |      3 |      3 |      3 |      0 |        3 |
| 第二次清单替换失败   |      6 |      6 |      3 |      0 |        3 |

清单用例在隔离目录中暂存旧清单、阻止替换，故障后放回旧清单再扫描。两种情况都保留源文件尾部，恢复副本标为不完整。中英文[录制面板测试](../../e2e/browser/lan-access.spec.ts)用相同水位核对同步进度与恢复提示，仅第二种水位显示末尾未同步。

[封存回归](../../crates/host/src/capture/writer_tests.rs)另测追加时最终清单发布失败、两次扫描之间卷内容损坏，以及同一写入失败经 Host 收尾时不再重复生成失败候选。[Windows 替换测试](../../crates/host/tests/capture_metadata_windows.rs)核对读者持有文件时旧清单和失败候选仍可查。

用 `cargo test --locked -p serial-workbench-host --test capture_integrity --test capture_storage_limits --test capture_recovery --test capture_api_host` 验证录制线程和独立 Raw 读者。慢写入夹具阻塞数据卷，在队列溢出前后核对读者仍按序收到事件、录制队列受限并释放额度。容量、预留空间与注入的磁盘已满错误分别验证。

用计数写入器核对卷头及相邻两条记录。底层接受全部字节时，每条记录一次提交，逐字节核对长度、录制时间、JSON 和摘要。短写由同一次 `write_all` 继续补齐。若中途失败，保留失败卷，独立校验仅恢复完整的已提交前缀。

在磁盘同步处阻塞并注入失败。检查状态查询可报告写入 2 条、刷新 2 条、同步 1 条、独立验证 0 条，持久任务进度仍为 1 条，另一个读者仍能收到新事件。放行后检查停止回执为写盘失败，独立扫描仍只验证第一条。Windows 另外复验清单的只读与共享句柄保护。录制状态面板显示四种水位。 [Host 录制完整性](../../crates/host/tests/capture_integrity.rs) · [状态面板](../../src/features/workbench/capture-status.test.tsx)

运行 `cargo test --locked -p serial-workbench-host --lib capture_checkpoint_ -- --test-threads=1` 验证检查点的计时和状态交接。用手动时钟阻塞首条记录的同步并推进 1.1 秒。放行后写入三条时只应同步一条，空闲再满一秒必须同步三条。按大小触发的检查点、分卷和最终封存无需等待该时间间隔。停止时即使全部记录已同步，等待最终同步也应显示 `finalizing`。阻塞第三卷首写，`capture.status` 应已显示前两卷同步的 6 条记录。注入首写失败后，任务进度和独立恢复前缀均为 6，保留原始写盘错误与原件。运行中的任务进度按批更新，可能稍晚于状态查询。

物理串口复用 [Windows 串口持续收发与录制](#windows-串口持续收发与录制)，保存最终四种水位并与封存回放逐事件对照。故障注入与实际文件系统耗尽各自取证。

Windows x64 候选 `2bcf3f337c21e2a9d29da871c7fd302576ab175a` 通过 Host 的录制 API、完整性、恢复、存储限额和 Windows 元数据保护共 71 项，另有 15 项按默认配置跳过。状态及回放面板的 Vitest 共 30 项通过。Host 和界面测试日志 SHA-256 分别为 `ebc6d89cdc4703a6f2990bde8c01829aa8365719d934df5736adafa294057115`、`e585303ccd64b1c12e9f48b9660c79d7e75a6c98014371bce00dcea5bb6822f8`。 [交付 PR #292](https://github.com/YanChao001/serial-workbench/pull/292)

同一候选在已授权的 Windows CH340 COM5 短接回环以 115200 8N1 无流控持续 120.084 秒，双向各 774,144 字节，378 个发送回执，无未知区间。封存 3,889 条记录，四种水位均为 3,889。独立 Node 读回核对卷摘要、记录摘要、索引和收发字节。Host 与独立读回收据 SHA-256 分别为 `e99bc2b818dbc0f67c327a1887124d82306f34276119e49bf628854d2a772899`、`d36e813b6214103e5b5438be668be632142b3fc79ac999fc6773c983d2ee482b`，本机证据在 `.cache/log06-com5-retry-20261208-112913/`。首次回环出现接收字节与样本不一致，日志 SHA-256 为 `65473aeae50c933728d168784ef05fe6c3f6422e11a2bbaaf1c397059c97b0cf`，复跑通过，首次差异原因待查。该次写满错误由故障注入产生。Linux 实际写满见下节。

### 隔离文件系统写满（PERF-05）

从[运行时预检](../testing.md#运行时预检)选择 `linux-capture-enospc` 和 `x86_64-unknown-linux-gnu`。只在 GitHub 托管的 Linux 作业中运行。[测试脚本](../../scripts/ci-capture-enospc.sh)创建独立的 4 MiB 内存文件系统，降权后运行单个用例，退出时检查卸载。

第一条记录同步后，第二帧先通过容量检查。另一个文件随即占满剩余空间，要求数据卷本身写入返回 `ENOSPC`，Host 报告 `CAPTURE_IO_FAILED`，不归因于预留空间或录制限额。写入、刷新、同步各为 1，独立验证仍为 0。重开时只能读回第一条。源盘保持满载，另存到其他文件系统后复核副本字节和原件指纹。

查看 `capture-enospc/source.txt` 和 `result.log`。核对候选与平台、命中 1 个用例、`recovered=1 unchanged=true clean=true` 和 `unmounted=true`。该场景验证 Linux 返回的真实空间不足错误。物理介质故障和整机断电单独验收。

2026-12-13，[PR #383](https://github.com/YanChao001/serial-workbench/pull/383) 的 [Linux x64 作业](https://github.com/YanChao001/serial-workbench/actions/runs/49108422235/job/151062418983)在 `1aeecd79` 上通过上述检查。Windows x64 用同一录制代码通过 5 个检查点与慢盘测试、38 个完整性测试和 5 个限额测试。[百万条合成 RX](./archive.md#先做定向检查)分为 8 卷，索引共 12,000,056 字节，写入 173.094 秒、封存 36.356 秒。打开后直读末条和反向 100 条分别用时 6.293 和 361.215 毫秒。以上为单次调试构建观测。结合[四目标持续负载](./host.md#四目标签名解析器组合负载)，当前沿用整帧写入、分卷索引及有界队列，压缩按需另验。

2026-12-15 在 Windows 调试构建 [cad013e8](https://github.com/YanChao001/serial-workbench/pull/557) 复验。两次扫描之间释放首轮索引和逐条摘要。百万条合成 RX 分 8 卷，索引 12,000,056 字节。写入 157.689 秒，封存 32.955 秒，注册 384 毫秒，打开 16.684 秒。直读末条 2.121 毫秒，反向 100 条 90.571 毫秒，浏览后播放游标仍为 1。后段每 2 秒读取一次测试进程峰值工作集，28 次观测最高为 99,020,800 字节。以上是单次样本，未做同条件内存对照。

## 磁盘保护（LOG-11）

[#1610](https://github.com/YanChao001/serial-workbench/pull/1610) [录制容量回归](../../e2e/browser/m1b-observability.spec.ts)分别向容量和磁盘预留粘贴两行数字。旧有控件已保留分隔，核对字段标错、启动禁用和改回后的准确 MiB 换算。

**输入与定位。** [#1533](https://github.com/YanChao001/serial-workbench/pull/1533) 运行 `pnpm test:ui e2e/browser/m1b-observability.spec.ts -g "capture limits"`。容量与预留按整数 MiB 校验，下限分别为 1 和 0。容量输入 2.5 时仅该字段报错，回到录制页后开始按钮旁仍可定位到高级页的容量项。修正后对照授权与调用中的字节数，覆盖还需确认当前目标。

用 `cargo test --locked -p serial-workbench-host --test capture_storage_limits` 核对录制的容量、预留、记录数及卷数。夹具读取目标盘的实际可用空间，并调整测试预警阈值验证空闲时先告警。分别触发三个硬限制，独立扫描已提交前缀并检查原件指纹，核对并行录制仍继续。跨卷用例比较保护前卷数与归档实际可读的记录数。 [Host 磁盘保护测试](../../crates/host/tests/capture_storage_limits.rs)

用 `pnpm test:ui e2e/browser/lan-access.spec.ts e2e/browser/workbench-tool-layout.spec.ts e2e/browser/m1b-observability.spec.ts --workers=2` 核对记录工具和配对路径。关闭录制面板后接收一次低空间通知，收发区位置保持稳定。重开面板检查可用空间、预留和卷数。两项都显示 12.00 MB 时，用 Enter 打开「精确字节数」，核对可用 12000001 B、预留 12000000 B。按空格恢复简写，焦点留在原按钮。切换不新增读取，撤销权限后隐藏读数和按钮。终态的具体停止原因另由组件测试核对。 [浏览器回归](../../e2e/browser/lan-access.spec.ts) · [状态面板回归](../../src/features/workbench/capture-status.test.tsx)

Windows x64 实现候选 `412644ddf07781ccaef2e2b6afa889d4a41be15d` 通过 69 项 Host、41 项组件及 17 项无头 Chromium 检查。Host 按默认条件跳过 16 项，浏览器跳过 1 项需另行启用的回放图表用例。两套契约生成检查与 TypeScript 检查通过。Host、组件和浏览器日志 SHA-256 分别为 `90a64d9f202d6c27a8f789687bfb463e0f3c8d85527253ebd465e00c2e547b50`、`e3cedabc00b68e226f046117b7d9ea8a2ff86287e417229e78a9faed0f3e87b3` 和 `fc997b2ba7993403a699369cd9c1417083c55295cf79cf413b0ffa5f0a14bd2d`。Linux 实际写满见[隔离验收](#隔离文件系统写满perf-05)，四平台发行另验。 [交付 PR #295](https://github.com/YanChao001/serial-workbench/pull/295)

## 崩溃安全（LOG-12）

**校验结论。** [#1771](https://github.com/YanChao001/serial-workbench/pull/1771) [工具窗口](../../e2e/browser/workbench-tool-layout.spec.ts)在 410、520、1240 像素下核对受损分卷的三项结论，重选来源后清除旧结果。目标冲突后重新校验，容器完整但来源不连续，旧异常卷消失，恢复仍须另选位置。[组件测试](../../src/features/workbench/capture-tools.test.tsx)覆盖完整连续、无可恢复记录及任务结束却未收到报告。仅在报告允许时显示恢复入口，缺少回执不能推断发送失败。

**恢复后重试。** [#1541](https://github.com/YanChao001/serial-workbench/pull/1541) 恢复开始后，Host 会消耗本次校验凭据。用 `pnpm test src/features/workbench/capture-tools.test.tsx` 核对请求被拒时保留报告，任务接纳后锁定保存位置，运行中不能替换来源或重做校验。失败后重新校验、选择目标，下一次恢复只使用新凭据。用 `pnpm test:ui e2e/browser/workbench-tool-layout.spec.ts -g "capture tools"` 模拟目标已存在，核对中英文提示和键盘重试。重新校验只读，原目标清空，未另选位置时不能恢复。

**回放与修复。** [#1535](https://github.com/YanChao001/serial-workbench/pull/1535) 用[受损分卷夹具](../../e2e/browser/workbench-tool-layout.spec.ts)核对 410、520、1240 px 下的受损位置、已验证记录数和另存入口。缺少发送回执仅说明录制中没有对应结算。恢复目标只供当前验证 ID 与源指纹使用，验证中不能重复发起，失败不复用旧报告。[工具测试](../../src/features/workbench/capture-tools.test.tsx)同时核对取消保留、目标冲突、授权晚到和来源切换。

用 `cargo test --locked -p serial-workbench-host --test capture_recovery --test capture_integrity --test capture_api_host` 检查跨卷半记录。第一、二卷完整，第三卷被截断，第四卷保持完好。只另存前两条并核对可读字节区间、恢复副本的未完成状态及原指纹。查询与提交均拒绝占用目标和源目录内的目标，拒绝时保留原件及已有目标。用 `cargo test --locked -p serial-workbench-host --lib capture::` 检查复制中的源变化以及发布前撤销源读取或目标写入。 [跨卷与冲突](../../crates/host/tests/capture_integrity.rs) · [Host 入口](../../crates/host/tests/capture_api_host.rs)

Windows x64 实现候选 `9763e761d556fec079e85460b1f8887bec93fd25` 通过 65 项 Host 集成测试和 37 项 Host 单测。集成测试按默认配置跳过 16 项，Host 单测按录制模块筛选。恢复预览、独立选择和实际收据通过 41 项组件及 17 项无头 Chromium 检查。Host 集成、Host 单测、组件和无头回归日志的 SHA-256 分别为 `1722fc739afbbf5a1728857378d73f0bbe2500cd87d31b4feb991beb084cfa32`、`902a6432dc15e5b21c9329aea3d55f2b5bacb710190850696b86f7e000ed15c4`、`dd7ff72053388a2f7c96cb816a2a03888670086364fc38a17218f377ff3e735d` 和 `315b52d2e631007a4b2705690c5b9aa397416c980842742481f7bb80de70cc56`。 [交付 PR #296](https://github.com/YanChao001/serial-workbench/pull/296)

同一候选的隔离 Windows Host 使用已授权的 COM5 短接回环，线路为 115200 8N1、无流控。实际终止进程后 Host 代次从 1 增至 2，旧任务为 unknown，零子任务、零重发。只读标签显示「录制未完成」，保留 3 条验证前缀以及双向各 6 字节 `00 FF 52 58 0D 0A`。另存后原清单、索引和卷逐文件一致。COM5 收据 SHA-256 为 `bb80e0a990fb5ed4765a508f9093a5f5221001eab6278a5f2ea359ced08389cc`，使用该收据的无头回归日志 SHA-256 为 `077ee550c75f714fe2ca6e5c99955888e337a6977fe1a36cae4fc60a658393ce`。整机断电与正式发行继续按里程碑验收。 [COM5 复验步骤](#windows-com5-实机恢复)

## 日志来源和时间基准（LOG-13）

### 只读录制标签与读取恢复

[#1695](https://github.com/YanChao001/serial-workbench/pull/1695) 用 `pnpm test:ui e2e/browser/capture-tail.spec.ts e2e/browser/lan-access.spec.ts --grep "recording tab identity" --workers=2` 对照两个入口。

- [已保存工作区](../../e2e/browser/capture-tail.spec.ts)准备两份正文不同的录制。方向键切到第一条核对文件 ID 与固定版本，按 Delete 后第二条仍为「录制 2」，焦点、选中项和正文一致。未固定版本的引用在详情中显示实际读取版本。Esc 回到展开按钮，切回草稿确认原文保留且无发送。
- [共享录制](../../e2e/browser/lan-access.spec.ts)依次打开同一长 ID 的版本 7 和 8。给版本 7 返回版本 8 时不展示错版数据，390 × 520 下可见失败原因和「重试」。重试请求仍为版本 7。关闭后核对版本 8 的主机和完整 ID，重复打开复用原标签，版本 9 单独打开。
- [组件回归](../../src/features/workbench/capture-tail-panel.test.tsx)核对错误只入账一次，不回显原始路径，长按或组字回车不重试。重试中撤权须取消读取，忽略迟到正文，重新授权后才重新读取。原生桌面恢复另按[隔离步骤](#隔离原生桌面恢复)复核。

### 采集来源与时钟

用 `cargo test --locked -p serial-workbench-host --lib capture::` 与 `cargo test --locked -p serial-workbench-host --test capture_api_host --test capture_integrity --test capture_storage_limits --test replay_readonly` 核对源身份、格式与权限。跨记录 UTF-8 样本包含主机读取、设备与采样时钟。对照源事件与 JSONL、CSV 中的序号、配置修订、字节范围和时钟，在缺口与断连处复核记录。续录保持历史格式与未知设备，已登记设备变化时拒绝写入。独立读盘按照清单检查设备登记和新卷格式。 [跨记录导出](../../crates/host/src/capture/text_export_tests.rs) · [独立录制格式](#独立录制格式)

用 `pnpm test:ui e2e/browser/replay-layout.spec.ts` 打开回放详情，选择记录并读取跨多个分块的正文。在「录制来源」展开采样时钟，核对 64 位单调时间、分辨率、同步方式和来源设备。再选一条发送回执，核对接纳范围和设备确认。过程中比较弹层尺寸及收发区坐标，并检查没有原始 JSON、校验值或操作 ID。[界面回归](../../e2e/browser/replay-layout.spec.ts)

[#1603](https://github.com/YanChao001/serial-workbench/pull/1603) 在[录制尾部](../../e2e/browser/capture-tail.spec.ts)与[回放详情](../../e2e/browser/replay-layout.spec.ts)按编号和类型选记录。正文未读取时不猜测类型。切换到读取缺口、大记录或回执不串用先前的时钟与字节。发送意图不显示结算，源事件回执与独立回执均按发送流绝对偏移展示。五字节请求分别核对全部接纳和仅接纳前两字节、后三字节结果未知，两种情况均未收到设备确认。[尾部组件](../../src/features/workbench/capture-tail-panel.test.tsx)与[回放组件](../../src/features/workbench/replay-panel.test.tsx)覆盖超过安全整数范围的偏移。

Windows 短接回环沿用[已授权端口步骤](#原始字节日志log-01)。设置 `SWB_TEST_LOG13_LOOPBACK_PORT` 为已授权端口，设置 `SWB_TEST_LOG13_OUTPUT` 为未创建的本机绝对路径。运行 `cargo test --locked -p serial-workbench-host --test capture_api_host serial_loopback_capture::windows_serial_loopback_preserves_capture_provenance -- --ignored --exact --test-threads=1`。逐事件对照实录、只读回放及 JSONL 的设备 ID、RX/TX、序号、配置修订、主机读取时钟和独立的录制时间。设备与采样时钟由软件夹具核对，实体设备提供相应时钟时按其能力继续验收。 [实机录制与对照](../../crates/host/tests/support/serial_loopback_capture.rs)

Windows x64 实现候选 `0013690129ff430ede6d900214b48fa234947895` 通过 38 项 Host 录制单测、71 项 Host 集成检查、20 项 Node 独立读盘、40 项组件测试和 31 项无头 Chromium 检查。独立 Node 验证了实际 Host 的 0.5 脱敏录制。生成契约与绑定、TypeScript 及修改文件的 ESLint 和格式检查通过。采样时钟截图 SHA-256 为 `88417a6fa4486e0f5dac951546deda7b4e959ef8277958a1b748f1bee4f08451`。 [交付 PR #298](https://github.com/YanChao001/serial-workbench/pull/298)

已授权的 Windows COM5 以 115200 8N1、无流控通过双向各 4,096 字节的短样本验收。封存 20 条记录，实录、只读回放及 JSONL 的设备 ID、序号、配置修订、方向与 `host_read` 时钟一致。收据和 JSONL 的 SHA-256 分别为 `593ecd5dac4f1fad5a72855a4801087b4210ede5fabfaf8a78127d4ad190517b`、`ccb02b11a6f2b6cdf788458c22e39d545d4a19c1f7b0d4c0b80269f57226739a`。本机证据在 `.cache/log-13-provenance-com5-20261208-140804/`。同一端口的短脱敏录制、导出及独立读盘也通过。实机收据和独立读盘报告的 SHA-256 分别为 `611624ac2fcb5dc24b484a3d44554c505116ac65fbce7da6fa8fc5704d5e6288`、`5971bf2c7edbb85e52b62f90c5ff135e37ba85f4d2008ce997a0d434eb9dd0b7`。持续回环两次分别在第 70、141 段出现 RX 字节不一致，复跑日志 SHA-256 为 `65be1dd6593c89c58d1f5d1e9ffa74820ac7046d51fda4c8686058e9ac3f2187`，差异原因仍待查。设备与采样时钟的对应实机、持续回环以及四平台正式发行继续验收。

记录详情复验使用 880 px 英文深色、1,240 px 英文和 420 px 中文窗口。打开详情即可选择记录。读取正文后焦点回到记录选择器，选中发送回执可读出接纳范围，切换或展开来源时弹层尺寸和收发区坐标保持一致。49 条同页其他记录的详细内容无需一起绘制。无头 Chromium 的 10 项回放测试、149 项定向单测及类型、样式检查通过。日志 `.cache/replay-record-details-20261209-0305/layout-final.log` 的 SHA-256 为 `615feff443b5a9602a701afe5abd5d7fe2b9f4148bfbddeb3a3d42c0fbc29712`，中文窄窗截图的 SHA-256 为 `57fcc41e9c7c4f844f7afb9f2358a42cd1c1dddfa36e770baeca8261eb4b4196`。

同一产物通过 4 项录制尾部界面检查，覆盖录制来源、窄窗、撤权和晚结果。需真实崩溃收据的用例在本轮跳过。`.cache/replay-record-details-20261209-0305/capture-tail-final.log` 的 SHA-256 为 `d476c81845560444efd9f4f6d5b1db9a648f917cf6ba94b33f6a83411a13c4ec`。 [记录详情 PR #316](https://github.com/YanChao001/serial-workbench/pull/316)

## 原始字节日志（LOG-01）

运行 `pnpm build:web`，准备当前平台已校验的固定 Node 资源目录，设为 `SWB_NODE_RUNTIME_TEST_ROOT`。在 macOS 上，将同一资源目录下 `runtime/node-image.json` 的绝对路径设为 `SWB_NODE_RUNTIME_BUILD_IMAGE`，供 Cargo 编译验收用例。设置 `SWB_TEST_MAPPED_CAPTURE_OUTPUT` 指向新的证据目录，再运行以下用例。

```sh
cargo test --locked -p serial-workbench-host --test capture_api_host paired_browser_maps_signed_tcp_bytes_and_keeps_raw_recording_and_receipts -- --ignored --test-threads=1
cargo test --locked -p serial-workbench-host --test capture_integrity --test capture_recovery --test capture_storage_limits --test stream_budget -- --test-threads=1
```

无头 Chromium 通过真实 Host 配对后使用签名 TCP 传输。独立对端写入带退格、CR 和 LF 的已知字节，并核对收到的八字节 TX。分别从 Raw 和封存后的只读回放读取两种方向，逐事件核对原字节、会话代次与序号。以 TX 的操作 ID 查询终态，对照最终字节、接纳范围 `[0, 8)` 和未知范围。收据同时记录录制指纹、验证前缀与源连续性。里程碑的四个 Rust 作业各自上传 `mapped-capture-<target>`，包含同一目标的 Host 收据、配对浏览器收据和测试日志。

过滤验收先选 RX，再输入正则并等待当前查询命中 `1/1`。依次核对仅显示匹配、隐藏匹配及恢复原文，录制保持开启。浏览器准备好点击发送后，独立对端才开始计时等八字节 TX。若未进入发送阶段，先检查浏览器日志中的查询结果和过滤选项。

三类缺口分别验证。声明的源缺口可完整封存，独立复核确认源不连续。数据卷部分写入返回 `CAPTURE_IO_FAILED`，验证前缀停在已提交处。慢 Raw 读者收到带精确事件范围与 RX 字节范围的 `reader_overflow`，快速读者和录制消费者仍给出与发生器一致的 SHA-256。

部分和未知写入复验先运行 `pnpm plugin-sdk:fixture`，设置 `SWB_TEST_NODE_SDK_FIXTURE` 为本次构建的 `.cache/plugin-sdk/examples/native-parity.js` 绝对路径。运行 `cargo test --locked -p serial-workbench-host --test client_parity native_node_dynamic_transport_preserves_mapped_tx_on_partial_and_unknown_writes -- --ignored --test-threads=1 --nocapture`，核对实际对端字节、原 Raw 和档案回执，以及原请求重试沿用同一操作。

候选 `5de045db` 在 Windows x64、Ubuntu x64、macOS ARM64 和 macOS Intel 通过三个缺口场景，并核对了独立 TCP 对端的双向原始字节、八字节 TX 终态和三条封存验证前缀。 [Windows x64](https://github.com/YanChao001/serial-workbench/actions/runs/47214521632/artifacts/15781767255) · [Ubuntu x64](https://github.com/YanChao001/serial-workbench/actions/runs/47214521632/artifacts/15782332174) · [macOS ARM64](https://github.com/YanChao001/serial-workbench/actions/runs/47214521632/artifacts/15782811499) · [macOS Intel](https://github.com/YanChao001/serial-workbench/actions/runs/47214521632/artifacts/15785220631)

### Windows 串口持续收发与录制

准备一只已将 TX 和 RX 短接、允许写入测试数据的串口适配器。用例以 115200 8N1、无流控打开指定端口，用确定性二进制数据持续发送和回环接收至少 120 秒。将下例的端口改为获准使用的端口，证据目录每次使用新路径。

```powershell
[void][IO.Directory]::CreateDirectory((Join-Path $PWD '.cache'))
$env:SWB_TEST_LOG01_LOOPBACK_PORT = 'COM5'
$env:SWB_TEST_LOG01_OUTPUT = Join-Path $PWD ".cache/log01-com5-$(Get-Date -Format 'yyyyMMdd-HHmmss')"
cargo test --locked -p serial-workbench-host --test capture_api_host windows_serial_loopback_records_sustained_bytes_and_receipts -- --ignored --test-threads=1 --nocapture
```

从实时 Raw 按序读到每笔发送的意图、最终接纳回执及完整回环 RX，再封存录制。核对每笔操作与对应的字节范围、两个方向的累计字节、归档验证前缀以及回放与实时事件的一致性。保存 `receipt.json` 和 `serial-loopback.swbr` 原样副本，收据包含串口配置、实际时长、每方向字节数、载荷 SHA-256、封存指纹和各归档文件的摘要。支持速率矩阵、独立物理双机持续负载、接入故障和正式签名安装各用相应场景补齐。

## 会话崩溃恢复（SESS-06）

**单独验证录制恢复。** 将 `SWB_TEST_VIRTUAL_CRASH_RECEIPT` 指向已有目录下未占用的 JSON 绝对路径，运行以下命令。

```sh
cargo test --offline --locked -p serial-workbench-host --test startup_main calendar_process_recovery::capture_process_recovery::virtual_echo_recovers_after_process_loss -- --ignored --exact --test-threads=1
```

测试在临时目录启动仅含 Virtual Echo 的 Host 子进程，核对进程归属后中断录制，再用同一目录重启。核对实例换代、工作区引用、三个已验证记录、另存副本及原件摘要。可将生成的文件用作下方 `SWB_TEST_SESSION_CRASH_RECEIPT`。此项不枚举物理设备，生产启动和定时任务仍由下一场景覆盖。

**联合验证生产 Host 与签名任务。** 复用[签名定时发送的异常退出用例](./automation.md#日历定时任务auto-08)及它的隔离 Host 和固定 Node 布局。先在 Virtual Echo 录制 `00 FF 52 58 0D 0A` 的双向原始字节，保存包含录制引用的工作区。接收到录制任务的已同步进度后，武装一项未来发送，再终止测试启动的 Host。用同一 profile 重启，跨过旧时隙及宽限期，核对旧任务仍为 `unknown`，新会话零写入、零回显。

从原工作区 revision 读取保存的录制引用。状态与只读尾部均报告未完成，完整同步的前缀仍通过容器校验。核对历史 Host 和会话代次、实际收发字节与 TX 操作 ID。显式恢复到新目录后，核对新副本的记录与原前缀一致，清单记录原指纹，逐字节复查原清单、索引和数据卷。恢复前后新会话仍无收发，显式安排新任务后才出现一笔收发。四目标里程碑 Rust 作业随运行时收据上传 `session-crash-recovery/receipt.json`。

将 `SWB_TEST_SESSION_CRASH_RECEIPT` 指向本轮隔离 Host 的 `session-crash-recovery/receipt.json`，用 `pnpm test:ui e2e/browser/capture-tail.spec.ts --workers=1` 检查工作台恢复的只读标签。四目标 Rust 作业复用该目标的进程收据执行这一场景，将进程收据、浏览器日志、截图和 Axe 结果保存到 `session-crash-workbench-<target>`。即使容器校验通过，也要显示「录制未完成」并保留已验证的接收内容。覆盖权限撤销、工作区替换和晚结果，核对恢复标签未发送设备操作。正式签名安装候选按同一路径验收。

候选 `5de045db` 的 Windows x64、Ubuntu x64、macOS ARM64 和 macOS Intel 进程与配对工作台收据已核对。恢复后工作区修订为 1，原件保留三条验证前缀，旧任务零重放。无头工作台显示未完成的只读历史，Axe 检查通过。 [Windows x64](https://github.com/YanChao001/serial-workbench/actions/runs/47214521632/artifacts/15781652313) · [Ubuntu x64](https://github.com/YanChao001/serial-workbench/actions/runs/47214521632/artifacts/15782397096) · [macOS ARM64](https://github.com/YanChao001/serial-workbench/actions/runs/47214521632/artifacts/15782536870) · [macOS Intel](https://github.com/YanChao001/serial-workbench/actions/runs/47214521632/artifacts/15784836115)

### 隔离原生桌面恢复

[Windows](https://github.com/YanChao001/serial-workbench/actions/runs/49630362028/job/152849487991)、[Linux](https://github.com/YanChao001/serial-workbench/actions/runs/49630362028/job/152849488005)、[Intel Mac](https://github.com/YanChao001/serial-workbench/actions/runs/49655596361/job/152939981617) 和 [Apple Silicon](https://github.com/YanChao001/serial-workbench/actions/runs/49659861594/job/152955225762) 已分平台通过 SESS-06。两份 Mac 原生收据分别对应 `18ce090f` 和 `51ce2b63`，均读回 `00FF52580D0A`，旧任务为 `unknown`、子任务数为 0，新增设备操作列表为空。

仅在隔离原生环境或安排好的前台时段运行 `pnpm e2e:build --with-node-runtime` 和 `pnpm test:e2e --interactive --skip-build --session-crash`。该阶段先保存包含录制引用的默认工作区，等待六字节收发进入同步前缀，武装定时发送并终止本次启动的 Host。使用同一 profile 启动 Host 和桌面，由工作台首次加载默认工作区。核对新 Host 代次、原修订和只读标签。未完成录制的详情按钮应显示警示图标。窄窗下摘要可截断，打开详情应能读到“录制未完成”。按 Escape 收起后核对 HEX 原字节和发送禁用。

超过旧时隙和宽限期后，以只读方式核对操作账本中没有新增设备打开、发送或恢复副本操作，旧任务保持 `unknown` 且没有子任务。核对原件清单、索引和数据卷的摘要，并保留 `crash-seed.json`、`native-session-crash.json`、原生截图与日志。四目标里程碑的原生桌面作业执行本专项，产物不含隔离 profile。

候选 `5de045db` 的四个原生桌面作业均通过。四份收据核对了同一配置的工作区修订、Host 代次从 1 到 2、原录制的三条验证前缀和可见 HEX 字节。原件摘要一致，旧任务零子操作且未重放。 [Windows x64](https://github.com/YanChao001/serial-workbench/actions/runs/47214521632/artifacts/15778849151) · [Ubuntu x64](https://github.com/YanChao001/serial-workbench/actions/runs/47214521632/artifacts/15778658526) · [macOS ARM64](https://github.com/YanChao001/serial-workbench/actions/runs/47214521632/artifacts/15778003764) · [macOS Intel](https://github.com/YanChao001/serial-workbench/actions/runs/47214521632/artifacts/15778254972)

### Windows COM5 实机恢复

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

## 独立录制格式

```sh
cargo run --locked -p serial-workbench-host --example capture_fixture -- --output <新fixture绝对目录>
node scripts/test-capture-container-independent.mjs --fixture <该目录> --result <新的外部结果绝对路径>
```

Node reader 不依赖 Rust parser/SDK/IPC，扫描全部卷核对字节、索引、水位、摘要和 partial/unknown。两个输出位置尚不存在，结果文件在 fixture 外。格式见 [Capture](../contracts/capture-container-v0.md)。

录制的结构化文本导出复用 `capture.export`。运行 `cargo test --locked -p serial-workbench-host --lib capture::text_export` 和 `cargo test --locked -p serial-workbench-host --test capture_api_host`，核对源字节定位、跨记录编码、CSV 往返、冲突与源变更时的原件。桌面为 CSV 和 JSONL 分别选择文件，恢复目标单独登记。参数与操作可用性通过 `pnpm exec vitest run src/features/workbench/capture-tools.test.tsx` 复验。格式见[录制容器契约](../contracts/capture-container-v0.md)。
