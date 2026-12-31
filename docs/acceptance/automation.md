# 自动化与脚本验收

[专项验收目录](../acceptance.md) · [测试环境](../testing.md) · [需求账本](../feature-status.json)

[启动配置预览](#启动配置预览auto-15) · [无头批次与退出契约](#无头批次与退出契约auto-11auto-17) · [命令序列](#命令序列io-10) · [响应匹配与重试](#响应匹配与重试io-16) · [自动应答](#自动应答proto-14) · [规则触发](#规则触发auto-07)

[日历定时任务](#日历定时任务auto-08) · [手工发送录制](#手工发送录制auto-04) · [测试用例与断言](#测试用例与断言auto-05) · [测试套件与报告](#测试套件与报告auto-06) · [参数化与数据驱动](#参数化与数据驱动auto-09)

[用户脚本运行](#用户脚本运行auto-01) · [脚本编辑器](#脚本编辑器auto-02) · [用户脚本调试](#用户脚本调试auto-03) · [有序会话钩子](#有序会话钩子)

## 启动配置预览（AUTO-15）

运行 `serial-workbench-cli config show --json` 查看本次 CLI 的配置来源。命令只解析[共享启动配置](../development.md#mcp-与共享配置)，不访问 profile、不连接或启动 Host，也不接受 LAN 路由。两个进程的启动参数和环境可以不同。用 `startup.config.get` 查询运行中的 Host 时，需要目标当前的 `metadata.read` 权限。嵌入式 Host 若未注入配置快照，会返回 `STARTUP_CONFIG_UNAVAILABLE`。[Host 配置用例](../../crates/host/tests/startup_configuration_host.rs)

- 按 `--profile`、`SWB_PROFILE`、平台默认目录的优先级核对 `profileSource`。返回的 `profileReference` 固定为 `host:profile`，不公开路径。核对 `SWB_LOG_LEVEL` 对应的 `logLevel` 和 `logLevelSource`，未设置时应为 `info` 和 `default`。
- 用无效覆盖、未知字段和未来版本批次核对退出码 2 与 `INVALID_ARGUMENT`。反序列化错误只报告文件选项和行列，保留原文件。运行 `cargo test --locked -p serial-workbench-cli --test startup_config` 复验。工作区文档的迁移、冲突及恢复另按[工作区专项](./clients.md#工作区打开与恢复sess-02)核对。

### 配置层与导入边界

只有启动层读取上述两个环境变量。它们选择进程使用的配置目录和日志级别，不改写导入字段。将导出文件纳入 Git 前，先检查所选命令正文和设备信息。

| 配置层                                                | 可移交的内容                                               | 导入与冲突处理                                                                                     |
| ----------------------------------------------------- | ---------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| [共享设置](../../crates/core/src/settings.rs) 0.1     | 语言、外观、更新检查、网络与后台偏好、终端默认值           | 按目标文档修订保存。环境变量不覆盖这些字段。                                                       |
| [工作区 JSON](../../crates/core/src/workspace.rs) 0.1 | 名称、视图、设备绑定、收藏顺序、布局和录制引用             | 归档标记重置。按当前草稿预览差异，确认时核对工作区修订。                                           |
| [配置包](./clients.md#会话配置包conn-06) v1           | 工作区配置、所选命令及分组、脚本身份与摘要、凭据槽位及引用 | 保留目标录制引用。涉及命令时同时核对命令库修订。包内不含脚本源码、凭据值、信任授权或运行中的会话。 |

[导入预览](../../src/features/workbench/workspace-editor.tsx)只在 Host 接受输入后显示文件版本和差异。切换来源时清除旧预览。加载文件不会连接设备、运行脚本或授权。应用前核对目标 Host 和绑定。普通 JSON 的录制引用不包含录制文件。

[双客户端用例](../../crates/host/tests/shared_documents_host.rs)用 0.1 历史文档验证兼容读取。缺少归档与自定义尺寸标记时按默认值读取。另一客户端按相同尺寸显式保存后，旧修订必须失败，重新导出仍保留显式标记。重新读取、预览和确认后，文件内容可往返。未来版本和无效引用被拒绝，原文件和现有文档保留。这里只承诺同格式下的缺省字段兼容，不自动迁移旧软件或未知格式。

2026-12-14 在 Windows x64 通过 8 项 CLI、3 项 Host 启动配置、12 项文档、25 项共享文档 IPC 和 4 项配置包模型测试。另通过 58 项编辑器、配置与语言测试和 19 个无头浏览器场景。普通 JSON 在 420 px 下核对版本和覆盖说明，切换为 v1 包后旧版本提示消失。复验入口见[配置包](./clients.md#会话配置包conn-06)。

## 无头批次与退出契约（AUTO-11／AUTO-17）

[桌面桥回归](../../src-tauri/src/host_bridge/tests.rs) `destroying_window_releases_subscription_and_preserves_independent_open` 在虚拟设备打开已派发但尚未结束时销毁窗口实例。确认旧订阅已释放，新实例重附同一 Host 与代次，按原操作 ID 查到 `Running`。放行后同一请求和操作返回 `Succeeded` 与 `Opened`。此例验证显式独立模式，窗口生命周期由桥接夹具触发。交互模式另按[控制租约](../contracts/stream-and-operations-v0.md)核对断开行为。

使用真实 CLI 和独立 Host 检查附着、离线与多步骤执行。附着用已有 Host，对照设备列表、Virtual Echo 打开及最终发送回执。重放相同请求上下文及请求 ID，核对同一操作。检查拒绝授权、Host 目标不匹配和目录空闲时的纯附着行为。批次期限用长任务区分接纳与终态，并按原上下文恢复查询。Unix 用例向批次自己的 CLI 子进程发送终止信号，核对取消回执和后续真实终态。

离线第一次运行针对已被 Host 占用的 profile，确认返回 `HOST_BUSY`（退出码 5），原 Host 继续运行。关闭原测试 Host 后，使用已核准的 profile 运行同套 Host 可执行文件。检查真实终态、实际独立进程退出及 profile 仍可访问。

第三条命令显式运行离线用例，执行前将 `SWB_TEST_HEADLESS_HOST_BIN` 设为第一条命令构建的 Host 可执行文件绝对路径。默认目录见[命令行入门](../development.md#从命令行查看目录)。

```sh
cargo build --locked -p serial-workbench-cli -p serial-workbench-host --bins
cargo test --locked -p serial-workbench-cli --test commands headless_ -- --test-threads=1
cargo test --locked -p serial-workbench-cli --test commands headless_offline_ -- --ignored --test-threads=1
```

单独核对设备打开失败时，运行 `cargo test --locked -p serial-workbench-cli --test commands headless_device_open_reports_busy_and_access_denied_after_admission -- --exact --test-threads=1`。测试 Host 只提供虚拟对端。接纳后分别返回 `DEVICE_BUSY` 和 `ACCESS_DENIED`，核对退出码 5 和 3、失败终态、单行报告、后续步骤未执行及原请求上下文重查。

运行 `cargo test --locked -p serial-workbench-cli --test commands stops_before_tx_and_preserves_the_receipt -- --test-threads=1`。真实 CLI 附着到测试 Host。第一例接受 115200 波特率但拒绝偶校验。第二例请求拉高 DTR，虚拟对端确认实际电平为低。两例均保留 Host 的 `succeeded` 回执和实际值，批次返回 1。用原请求上下文查回同一回执，下一步发送请求应查无操作，虚拟对端没有收到写入。

用 `cargo test --locked -p serial-workbench-cli --test commands headless_incomplete_write_stops_before_next_tx_and_preserves_ranges -- --exact` 复验异常发送。真实 CLI 提交两步，受控对端只接收第一次调用。两例都确认首字节，部分写入退出码为 6，另有 `[1,3)` 结果未知时退出码为 7。核对单行 JSON、`WRITE_TIMEOUT` 与原请求重查的操作号、终态和完整范围。下一步请求查不到操作。[Linux CLI 验收](https://github.com/YanChao001/serial-workbench/actions/runs/49072974269/job/150955667488)另验证附着、离线独占与释放、期限和 Unix 信号取消。

批次参数和报告字段见[无头批次](../development.md#无头批次auto-11auto-17)。现场串口、四目标门禁和正式离线包按各自环境验收。

组合验收使用真实 CLI 在同一批次开始录制搜索、执行控制查询并继续第二页。核对 64 和 6 个命中及原始字节边界，再用第二个批次请求原游标，确认该游标仍归属第一条 Raw 通道。将 `SWB_TEST_CLI_BIN` 指向同源 CLI，运行 `cargo test --locked -p serial-workbench-host --test capture_api_host cli_batch_replay_search_ -- --ignored --test-threads=1`。

## 按住启动期间改稿

[#1708](https://github.com/YanChao001/serial-workbench/pull/1708) [共用操作](../../e2e/browser/schedule-activation.ts)按住启动按钮，用 Shift+Tab 回到编辑框，选中全文并换成另一份有效输入。鼠标重新命中可用按钮后松开。各入口均未提交，编辑框保留新值和焦点，目标旁提示任务未提交。重新按回车才启动一次。另用鼠标和空格复验临时限写再恢复。

| 入口                                                    | 变更                    | 重新启动后核对                                                            |
| ------------------------------------------------------- | ----------------------- | ------------------------------------------------------------------------- |
| [定时发送](../../e2e/browser/repeat-send.spec.ts)       | `01 FF` → `01 FE`       | 250 毫秒，发送 `01 FE`。另验[游标自然推进](./io.md#定时与循环发送io-09)。 |
| [日历计划](../../e2e/browser/calendar-schedule.spec.ts) | `AA 55` → `AA 56`       | 执行时刻保留，采用 `AA 56`，能停止并取得回执。                            |
| [命令序列](../../e2e/browser/command-sequence.spec.ts)  | 示例变量 `41` → `44`    | 原会话代次，提交修改后整份定义。                                          |
| [测试套件](../../e2e/browser/test-suite.spec.ts)        | 发送与匹配 `53` → `54`  | 松手没有新报告，重新确认后按新用例运行。                                  |
| [自动应答](../../e2e/browser/rule-trigger.spec.ts)      | 响应延时 250 → 251 毫秒 | 按新延时启用并等待匹配，尚未收到匹配请求时零发送。                        |

## 命令序列（IO-10）

[后台任务接替](./io.md#定时与循环发送io-09)时焦点回到当前序列状态。仅更新已完成步数时保留停止操作。

[#1892](https://github.com/YanChao001/serial-workbench/pull/1892) 用[命令序列](../../e2e/browser/command-sequence.spec.ts)的 `transient status read failure` 在 375 × 420 窗口中断进度读取。重查与停止同排，都关联设备和会话代次。Tab 从状态提示到重查，按住 Enter 完成重查，焦点回到状态提示。继续按 Tab 到停止，重复 Enter 不提交，松开重按才停止。核对一次启动和一次停止，目标分别为原会话和原任务。

[#1879](https://github.com/YanChao001/serial-workbench/pull/1879) 用 [short sequence review](../../e2e/browser/credential-send.spec.ts) 在 380 × 350 中英文窗口核对五个模拟引用。滚到末项仍可见端口、会话代次和操作，Esc 回到复核，零提交。确认一次后模拟丢回执，查询无记录时展开原序列至最后一步，重试说明和目标仍可见。Tab 从返回到重试，Shift+Tab 后回车回到查询，草稿保留。总计一次模拟请求和一次模拟写入。

[#1864](https://github.com/YanChao001/serial-workbench/pull/1864) 在 `masked sequence input` 中从文件载入 `AA`，追加候选 ` BB`，保留 1 B 绑定和掩码。选词时按住选择文件再取消，不打开选择器。按住运行再确认 ` CC`，松手不执行，重新按下只提交一次 `AA CC`。用 `a failed binary replacement` 复验换文件失败后取消选词仍保留错误、阻止运行旧值。

[#1825](https://github.com/YanChao001/serial-workbench/pull/1825) [序列选词与参数绑定](../../e2e/browser/command-sequence.spec.ts)。在虚拟会话中选中 HEX 字节 `41`，输入候选 `fa`。旧版会提交含 `fa` 的执行请求或保存该定义。现预览保留 `41`，选词期间点击、按住后确认 `42` 再松手均零提交、零导出，焦点留在编辑器。独立运行只提交一份含 `42` 的定义，独立保存只导出同一原文。412 × 610 下取消选词，已绑定文件参数 `AA` 与手填参数 `BB` 均保留。仅验受控请求，原生选词与实体线路另验。

[#1788](https://github.com/YanChao001/serial-workbench/pull/1788) [序列](../../e2e/browser/command-sequence.spec.ts)、[规则](../../e2e/browser/rule-trigger.spec.ts)和[套件定义](../../e2e/browser/test-suite.spec.ts)共用 JSON 高亮。受控浏览器检查浅色和深色下的键名、字符串、数字及布尔值。420 和 1024 像素宽度下，含中文、转义引号、表情和末尾换行的长文本与着色层等宽，滚动高度和位置相同。另验撤销、保留选区、不完整字符串、大量符号、模拟组字事件及强制颜色模式。编辑期间没有启动任务或发送字节。原生输入法待独立桌面复验。

[#1704](https://github.com/YanChao001/serial-workbench/pull/1704) [命令序列](../../e2e/browser/command-sequence.spec.ts)与[测试套件](#测试套件与报告auto-06)共用[按压步骤](../../e2e/browser/schedule-activation.ts)。按住运行按钮，让虚拟会话进入参数待确认再恢复。松开鼠标或空格均未提交、未写入，焦点移到目标说明，原稿保留。重新按回车只提交一次，核对会话、代次与原定义。另验文件读取晚到和只读时[仅取原上传回执](../../src/features/workbench/command-sequence-tool.test.tsx)。

[#1707](https://github.com/YanChao001/serial-workbench/pull/1707) [模拟凭据与文件序列](../../e2e/browser/credential-send.spec.ts)中，确认前按 Esc 保留输入，目标变化时旧确认禁用并回焦「返回」。模拟首次接纳后断连，关闭整个工具并重新打开。430 × 620 深浅色窗口保留查询入口，编辑框为空，未自动提交或查询。填写下一轮名称后查询，错配回执不提供重试，展开原序列仍显示首帧、凭据槽、文件范围和尾帧。

392 × 560 中文深色窗口用回车查询。查无记录且会话只读时显示原因，重试禁用并回焦「返回」。按 Esc 回到查询入口，回执可用后仍以只读方式获取，不再提交序列。查无记录时显示重试风险，按住重试期间限写再恢复，松手不提交。明确重试才沿用原请求号、文件引用、凭据引用和游标。两条路径都保留下一轮输入且只有一次模拟写入。[连接测试](../../src/providers/host.test.tsx)覆盖停止等待后回执晚到、跨连接与会话代次隔离、错误身份拒绝、旧拒绝晚到不会清除新一次重试、明确限写拒绝放行修正和匹配回执清理。另在[面板测试](../../src/features/workbench/command-sequence-tool.test.tsx)中打开确认后让运行中的序列出现，确认框收起，任务状态获焦，能直接停止。

[#1648](https://github.com/YanChao001/serial-workbench/pull/1648) 在 [410 × 540 浅色窗口](../../e2e/browser/command-sequence.spec.ts)连接两个同名候选中的 `device`。目标显示设备标识和代次，运行按钮与目标和限制说明关联。参数待确认时不能运行，等待授权时写入状态变为未知再恢复，迟到答复不触发提交。保留原稿，主动重试只向原会话提交一次。转为只读后仍能按原任务停止。

[#1521](https://github.com/YanChao001/serial-workbench/pull/1521) 在受控任务中让查询暂时失败，确认状态显示待核实，目标和重新查询、停止操作在 375 × 420 窄窗仍可见。按住 Enter 重新查询再 Tab 到停止不应请求取消。主动停止后焦点落在状态区。单测让重新查询先返回已取消，再分别返回停止成功和失败，确认不追加查询、不覆盖终态或补报旧错误。

**定义与预览。** [#1523](https://github.com/YanChao001/serial-workbench/pull/1523) 在 375 × 420 窄窗取消选取或导入未来版本，核对 A1 原稿保留。失败时焦点落到打开按钮关联的错误，编辑后清除。改为 A2 并保存，核对保存按钮焦点、导出内容和零提交。宽窗展开超时分支，运行示例后改成单步 A2，核对预览更新，原四步结果和回执标注上次运行且仍可查，提交总数仍为一次。

**运行参数。** [#1522](https://github.com/YanChao001/serial-workbench/pull/1522) 先给两个参数绑定有效值，再分别用空文件和读取异常替换。逐项保留掩码草稿、移除已绑定标记、关联错误。任一项未修正时不能运行。重新选文件和手动修改另一项后，仅主动运行一次并检查提交值为 DD 和 EF。

在[序列回归](../../e2e/browser/command-sequence.spec.ts)的掩码参数中复用 [HEX 完整性检查](./io.md#定时与循环发送io-09)。错误跟随参数，预览仍只显示参数名。修正并主动运行后，核对提交的定义仅绑定最终值。

**定义与执行预览。** 载入示例，宽窗核对编辑和步骤并排，窄窗核对先编辑后预览。粘贴超过 32 KiB 的文本，构造前 32 KiB 恰好为合法 JSON 的样例。编辑框应保留尾部字符，标明 UTF-8 长度上限并禁用运行。另验字符数在限额内但 UTF-8 字节超限的中文内容。修正后只恢复按钮，不自动运行。

**提交和停止。** 配置待确认或控制结果未知时保留定义并标明原因。延迟授权答复，分别改变会话状态、[收回共享读写权限](./lan.md#多客户端写入仲裁net-11)或按 Esc 进入草稿确认。放行旧答复，核对零提交、可继续编辑，恢复后须重新运行。已接纳任务切为只读后，仍可请求停止。收到 Host 终态再显示已停止。

**文件与凭据。** 用 `pnpm test src/features/workbench/command-sequence-tool.test.tsx src/lib/browser-file-transfer.test.ts` 验证文件交接前中断保留绑定，交接后继续观察，只读时仍可复查原上传回执。凭据确认后延迟游标读取，期间改为只读再恢复，原确认不得发起请求。

**移焦防误发（UX-02）。** 在[命令序列](../../e2e/browser/command-sequence.spec.ts)的 JSON 编辑框按住 Enter 换行，按 Tab 到「运行序列」后继续按住。此时没有任务提交。松开后重新按一次，只按最新游标启动一次。重开任务面板，按住 Enter 移到停止按钮，不能请求取消。重新按一次才请求停止，实际终态以 Host 回执为准。[定时发送](../../e2e/browser/repeat-send.spec.ts)也要在暂停写入时验证同一停止流程。

自动化参考包提供 `swb.reference.automation.sequence`。已授权的调用者传入所选会话、UTF-8 JSON 文档字符串 `definition` 和当前 Raw 游标 `startEventSeq`。用 `stream.cursor` 为同一 Host 会话代次取快照，提交其 `cursor.position + 1`。可用 `pnpm plugin-sdk:fixture` 构建当前参考包，然后按[自动化参考包](./extensions.md#自动化参考包后台应答)安装和授权。发送目录、鉴权和取消使用普通 Host 动作入口。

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

## 响应匹配与重试（IO-16）

通用入口在工作区的「命令序列」。步骤 `expect` 中配置应答 HEX 与 `timeoutMs`，省略 `retry` 时只发送一次。显式重试最多三次，每次提供不同的请求 `hex` 与可区分的预期应答 `expectHex`。只有一次完整写入确认、连续 Raw 证据以及无应答超时均成立时才尝试下一帧。迟到应答、应答前缀、交错写入、Raw 缺口以及任何未知写入范围均应停止自动发送。Modbus 工作台的重试入口仅接受单播读取。

签名自动化专项配置发送 `53`、期待 `A4`，让对端静默，再配置一次发送 `54` 并回复 `A5`。核对两次不同的 TX 操作标识、对端实际发送顺序、首次超时、第二次匹配及来源区间。关闭重试时核对首次超时后零补发。重连场景等待首笔 `55` 的 Raw TX 确认，再制造读端断线并重新打开同一设备。同一会话 ID 的新代次收到迟到字节 `A6`，旧任务结束且对端未接收重试帧 `56`。通过公开 `operation.get` 按原操作 ID 取回与原始事件相同的 TX 回执，并核对操作仍归属旧任务树。

运行 `node --test scripts/command-sequence.test.mjs scripts/modbus-transaction.test.mjs scripts/product-automation.test.mjs`，并用命令序列的无头 Chromium 检查逐次预览、定义错误和结果。用固定 Node 运行 `native_node_bundled_protocol_registers_on_first_start_and_restart` 核对签名包的实际重试和显式重开；`device_runtime` 中的 `reconnect_after_settled_disconnect_uses_same_session_new_epoch_and_does_not_replay_tx` 另核对自动重连。实机需要可独立控制应答与断线的物理串口对端，按相同字节和时序对照设备接收记录与 Host 回执。正式签名候选可用后，在独立环境断网安装并复验随包动作登记、工作台入口和重连。 [签名重试交付](https://github.com/YanChao001/serial-workbench/pull/73) · [历史四目标门禁](https://github.com/YanChao001/serial-workbench/actions/runs/45410295894)

## 自动应答（PROTO-14）

在「规则触发」载入自动应答示例。当前会话确实位于帧边界时，保留 `startAtBoundary: true`。规则使用 `{ "kind": "hex", "hex": "50 49 4E 47" }` 匹配完整请求，并通过 `effect` 的 `bytesBase64` 指定应答。`responseDelayMs` 接受 0–10,000 的整数毫秒，省略时为 0。预览核对请求 `50 49 4E 47`、应答 `50 4F 4E 47` 和 250 毫秒延时。正则或字段条件也可使用相同的延时发送效果。

武装后先发一个等长的不匹配帧，再把匹配请求分成两段注入。核对单次武装仅回复一次，保存匹配原始字节范围和应答写入回执。等待延时期间的手工发送可以完成，实际应答以同一事务租约完整发送。另在等待中取消、造成原始缺口或改变线路配置，核对零应答且无残留租约。新一次武装使用新游标。

用产品固定 Node 运行 `node --test scripts/rule-condition.test.mjs scripts/rule-trigger.test.mjs scripts/product-automation.test.mjs`，核对对齐、限值、取消和重新验权。运行 `pnpm test:ui e2e/browser/rule-trigger.spec.ts --workers=1` 检查宽窄界面、定义错误和提交参数。PROTO-14 已通过软件验收。[四目标 Host 签名包用例](https://github.com/YanChao001/serial-workbench/actions/runs/49630362028)均核对 `PING` 匹配范围和 1250 ms 延时，独立对端依次收到完整的 `MANUAL`、`PONG`。另在租约获取前后分别注入事件断档、游标过期和会话换代，均应停止应答，已获取的租约须原样归还。物理串口和正式发行另行验收。

## 规则触发（AUTO-07）

[#1893](https://github.com/YanChao001/serial-workbench/pull/1893) 在[规则选择测试](../../e2e/browser/rule-trigger.spec.ts)的 `switching active rules` 中按住第二条规则的停止按钮，Shift+Tab 回到任务列表，用键盘切到第一条，再在停止按钮上松手。原先会误停第一条。现在取消请求为零，焦点留在任务列表，状态提示未发送停止请求。明确重新点击才停止第一条，提示随即清除。

[#1826](https://github.com/YanChao001/serial-workbench/pull/1826) [自动应答](../../e2e/browser/rule-trigger.spec.ts)。原先候选内容会进入武装请求。现用受控组字分别按住保存和武装，确认后松手仍零提交，焦点留在原框，不提示权限变化。独立保存后核对文件全文，重新武装仅提交一次，响应为 `4F 4B`。编辑下一版选词时仍可停止当前规则。取消选词后停止，核对原任务回执。

[#1786](https://github.com/YanChao001/serial-workbench/pull/1786) [受控自动应答](../../e2e/browser/rule-trigger.spec.ts)提交 250 ms 延时，再把本地草稿改为 750 ms。取消退出保留草稿，放弃后切入空工作区，未选会话不能操作原任务。放弃临时视图不打断工作区切换。切回并选中原虚拟会话，摘要仍为 250 ms，只提交一次，只对原任务请求一次停止，未发送调试字节。摘要只在本窗口跟踪任务期间保留，[按任务和会话代次核验](../../src/features/workbench/rule-task-observations.test.ts)，不保存动作参数。未接真实设备。

[#1702](https://github.com/YanChao001/serial-workbench/pull/1702) 用 `pnpm test:ui e2e/browser/rule-trigger.spec.ts --grep "auto-reply press expires|rule blocks pending configuration|a delayed stop reply|a late admission receipt|stopping while the rule|a stop during admission"` 复验[自动应答](#自动应答proto-14)。在 430 × 580 深色窗按住鼠标或空格，让配置进入待确认再恢复。松手零调用，草稿保留，目标处提示未提交。仅聚焦不误报，编辑中的焦点不被抢走。重新按 Enter 只武装一次，未匹配时零写入。

第一次停止已获终态但取消请求的答复仍在路上时，延迟第二次武装的权限检查。准备期间焦点在状态区，停止可用，上次任务号和停止回执隐藏。接纳后只停止第二个任务，旧答复不结束当前等待。另让任务流先返回经核实的命中结果，延迟启动答复。等待启动回执时，新任务的编号与命中结果应及时可见。答复到达后清除等待提示、保留来源区间，后台提醒只记一次。

[#1648](https://github.com/YanChao001/serial-workbench/pull/1648) [深色自动应答回归](../../e2e/browser/rule-trigger.spec.ts)核对同名设备的标识、实际会话和代次。检查武装按钮的辅助说明，配置确认后只保留当前目标。匹配后切只读，窗口从 430 × 580 缩到 375 × 420，滚动编辑区仍能看到目标、命中状态、任务号和停止按钮。用 Enter 请求停止后聚焦状态，收到终态前只显示等待。编辑和预览独立滚动，命令序列与规则共用[状态栏](../../src/features/workbench/schedule-status.tsx)。

[#1614](https://github.com/YanChao001/serial-workbench/pull/1614) [图表通知草稿](../../e2e/browser/workspace-configuration.spec.ts)输入带负号、141 位整数和 18 位小数的阈值，再追加一位。保留超限数值并禁用创建，分行粘贴也不能改成有效数字。切换字段后重新填写，只有核对后显式启动才提交。

**草稿和任务。** [#1530](https://github.com/YanChao001/serial-workbench/pull/1530) 键盘载入自动应答示例后焦点到 JSON，编辑时隐藏示例，清空后可重新载入。保存后保持焦点，按住 Enter 移到武装按钮不提交。重新按键武装后聚焦任务状态。切换任务保留草稿全文，编辑区及预览明确属于本地，运行期间可复制。无草稿时重开运行中任务，直接核对操作 ID 和停止按钮关联的任务，停止只提交给选中操作。

**输入与预览。** 粘贴前 32,768 个 UTF-16 代码单元恰好为合法 JSON 的超长定义。保留尾部文本，禁用保存和武装，修正后不自动执行。定长字段条件在 `startAtBoundary: true` 时仍须检查字段、比较来源、运算符与阈值。用 `pnpm test src/features/workbench/rule-definition.test.ts` 对照执行器。用例另验阈值 `9007199254740993` 显示原文。宽窗并排，窄窗先编辑后预览。390 × 410 窗口中填入各 256 字节的请求和应答，用 Tab 从编辑器进入预览，用 End 滚到末尾，再用 Tab 到达保存和武装按钮，确认没有启动任务。

**授权与停止。** 延迟启动检查，按 Esc 打开未保存确认再放行。取消关闭后保留草稿，旧授权零提交。另验[共享读写撤权](./lan.md#多客户端写入仲裁net-11)。配置待确认时显示原因并禁用武装。任务已匹配且会话切为只读时，仍可对原操作请求停止。收到取消回执前保持等待，已提交的写入以实际结果为准。

**跨控件回车（UX-02）。** 分别在保存自动应答 JSON、确认监测帧边界和编辑测试套件时按住 Enter，用 Tab 移到相应的启动按钮。重复回车不能武装规则、启动监测或运行套件，经过离线故障开关时也不能切换模式。松开后重新按一次，核对目标任务只启动一次。

同一会话有多条活动规则时，在“规则任务”中按操作 ID 切换。切换只改变查看和停止的对象，不替换编辑器草稿或重新武装。关闭面板后让另一个客户端武装不同条件的规则，重开应保留上次查看的任务。切到另一条再重开，核对选中项和状态区的 ID 一致。切回原任务并停止，只应提交一次针对原 ID 的取消请求。用本机接纳回执先于操作流的场景复验，其他会话或代次的任务不得列入。

启用后台运行和托盘提醒，武装通知规则后关闭面板。在桌面设置关闭后台运行，再让对端触发规则。核对应用内消息和重开面板后的 RX 范围，托盘状态应为已跳过，原生通知请求应为零。保留后台运行时复验只请求一次。

工具窗先列目标会话，再给规则编辑器。定义错误紧随编辑器，成功验证后在操作按钮前展示条件、效果和时限。载入、保存、武装与停止共用工具窗小尺寸。宽窗按钮并排，窄窗自然换行。接纳、武装、取消与结果放在独立状态区，长操作标识和通知消息在区内换行。显式武装时将初始状态带入可见范围，键盘焦点留在原来的控件。命令预览列出具体动作 ID，按当前 Host 目录核对类型和目标。正则语法错误、定长帧未声明 `startAtBoundary: true`、通知为空或效果含多余字段时，禁止武装。在宽窄窗都把未登记、不能从会话执行或应改用专用效果的提示紧贴定义字段。错误沿用主题语义色和现有字号，自然换行并关联键盘焦点。在可用命令点击武装后，沿用下方任务状态区反馈当前授权结果。编辑和保存仍可继续，窄窗按钮依旧按空间换行。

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

**按工程字段通知。** 当前视图已保存图表绑定时，在空白规则中展开「用工程图表字段生成通知」。选择字段、比较方式和解码值阈值，点「生成通知草稿」。核对定长帧定义、单位和比较方向，在确认下一字节对齐帧起点后才武装。独立任务默认观察 30 秒，首次命中后结束。生成草稿不会武装、写串口或开启托盘提醒。切换字段需重新输入阈值，已有草稿不被覆盖。

用 `pnpm test:ui e2e/browser/workspace-configuration.spec.ts -g "workspace chart fields" --workers=1` 复验。把整数电压上限条件设为小于或等于 `23.999999999999999999`，使用生成的规则核对 24 不触发，跨块的 23 命中 RX [2, 4)。另见[连续阈值报警](./charts.md#阈值报警viz-14)的滞回与恢复事件。

在工作台菜单打开「规则触发」，明确选择当前可写会话并检查规则条件、效果和观察时限。载入示例后点击「武装规则」，待收到 Host 武装进度，再由对端分块发送包含 `ALARM` 的 UTF-8 行。首个换行用于同步边界。核对通知内容、原会话代次和准确的接收字节区间。定长字段规则从明确对齐的空闲位置武装，分别用正确校验、错误校验、源断档、配置变化和会话关闭验证派发范围。

用相同条件在两个客户端同时武装，核对唯一的活动监听和重复武装的 `already_armed` 结果。分别验证串口效果的确认写入、取消与租约释放，以及向同会话已授权插件转交写库或命令动作的真实结果。切换或撤销客户端权限后，确认后续动作按最新授权拒绝。正式发行环境另核对插件安装登记和 0.1.3 升级。

分别在权限预检和 Host 接纳回执期间停止。预检中止后没有派发请求，已派发时等待确切的操作标识再申请取消。关闭面板后切到设置，等候通知并重开面板核对来源。再验证任务结果早于接纳回执到达，以及关闭面板时已发起的取消继续结算。

定向软件验证使用 `node --test scripts/rule-condition.test.mjs scripts/rule-trigger.test.mjs scripts/product-automation.test.mjs` 和 `pnpm test:ui e2e/browser/rule-trigger.spec.ts --workers=1`。内存 SQLite 测试对端按 Host、会话和代次回查写入。转交期间重复武装只写一行，模拟拒权后行数不变。

将 `SWB_NODE_RUNTIME_TEST_ROOT` 指向已验证的运行时资源目录，运行 `cargo test --locked -p serial-workbench-host --lib native_node_bundled_protocol_registers_on_first_start_and_restart -- --ignored --nocapture --test-threads=1`。两个独立授权客户端在同一会话武装同一条件，第二方自行读取 `already_armed`，首方命中 6 字节 `ALARM\n`，确认 `ACK\n` 写入回执归属原规则和原会话。

带固定 Node 布局的生产 Host 使用[配对浏览器用例](./lan.md#配对浏览器) `e2e/paired-browser.mjs`。在配对浏览器武装规则后关闭面板，确认放弃未保存的定义。向 Virtual Echo 发送带起始换行的 `RULE:BENCH` 行，重开面板查看同一任务和命令序列回执。用 CLI 核对两个操作的共同根、会话代次、规则命中的 11 字节来源，以及序列一次写出并匹配的 `RULE:ACK`。将 `workspace.save` 设为规则效果，核对 420 像素宽窗提示目标不支持，武装按钮不可用，WebSocket 没有发送该规则，工作区内容和修订保持一致。浏览器夹具还验证未登记和保留动作的提示、精确会话参数的 Host 预检、拒权后保留草稿，以及修正定义时清除旧反馈。`receipt.json` 的 `ruleCommand` 保留配对证据。实机对端和发行安装另验。

### 独立连续监测（VIZ-14）

[#1713](https://github.com/YanChao001/serial-workbench/pull/1713) [无头复验](../../e2e/browser/threshold-monitor.spec.ts)按住启动后切换提示音或托盘、取消再确认帧首、折叠再展开。原来松手均会启动，现保留输入与焦点，零提交。按住空格期间动作权限收回再恢复，同样需要重新启动。显式启动一次，核对新游标 63 对应起始事件 64，焦点移到状态行。读取游标期间按 Esc，迟到结果不提交，重开可重置。只读会话已发起调用、接纳回执尚未返回时关闭，重开仍是原操作，零取消、零串口写入。

[#1612](https://github.com/YanChao001/serial-workbench/pull/1612) [监测表单](../../e2e/browser/threshold-monitor.spec.ts)在确认帧边界后粘贴两行样本数，撤销确认并阻止启动。阈值支持负小数，分隔数字不能合并。逐项关联阈值、滞回和样本数错误，核对零调用和零写入。

**工作台操作。** 连接具备监测动作的 Host，打开已保存图表绑定的工程视图，在「规则触发」展开「连续字段监测」。随包 0.1.12 只有上文的一次性规则，不显示此入口。自动化参考包 0.1.13 提供 `swb.reference.automation.monitor`。

1. 选择字段和上下限方向，输入阈值、滞回及连续点数，核对恢复边界。按需启用可见窗口提示音或后台托盘提醒。暂停对端发送，勾选「下一字节是帧首」，点击「开始监测」。
2. 等到监测运行后关闭面板或切到设置，恢复发送。回到原会话，核对最近 64 条报警和恢复记录的时间、字段值及 RX 区间。当前窗口为每个会话代次保留一轮监测。变更工程绑定不会改写运行中的规则。
3. 点「停止监测」，等待 Host 确认终态。读取中断时可恢复读取，沿用原操作和游标。撤权后清空读数，会话或 Host 连接失效时释放本窗口的观察器。重启客户端后到「活动」核对原任务。

[#1594](https://github.com/YanChao001/serial-workbench/pull/1594) 用[受控监测](../../e2e/browser/threshold-monitor.spec.ts)核对切换方向、字段或修改数值后必须重新确认帧首。下限 10、滞回 3 时，恢复条件为 ≥ 13。连续点数 10001 或负滞回会标出对应输入框，未启动任务。模拟一次读取中断，用键盘恢复、静音和停止，焦点留在监测状态行。静音后仍记录 `RX [2, 4)`，停止等待与已停止分开显示，全程仅启动一次。

**点击监测通知（UX-07、VIZ-14）。** [候选 `886e9e77`](https://github.com/YanChao001/serial-workbench/pull/1332) 已在 Windows 无头 Chromium 验证以下模拟点击流程。用[双会话用例](../../e2e/browser/threshold-monitor.spec.ts)在 440×780 下启用后台提醒。启动 A 的监测，在 B 留下草稿，焦点移到标签后切到设置。依次送入报警、恢复和同批报警与恢复。模拟点击首条通知，核对 A 的原操作 ID、四条历史和焦点所在的第一条报警 `RX [2, 4)`，整行可见。按 Esc 返回 A 标签。切到 B，草稿未变，重复点击不再唤起窗口。回到 A 手动打开监测面板，停止前只启动一次，发送零字节。系统横幅、声音及点击回调按[通知专项](./desktop.md#通知与托盘ux-07)另验。

**从其他会话回看最近报警（UX-02、VIZ-14）。** 在上面的 B 会话按 Ctrl+K，按会话名选择 A 的「回看最近一次监测报警」。焦点应落在最近一次报警 `RX [14, 16)`，即使同批最后一条是恢复 `RX [16, 18)`。Esc 返回 A 标签。重置后入口消失，B 的草稿保留，总共只启动一次监测，发送零字节。

用[监测单测](../../src/features/workbench/threshold-reader.test.ts)核对通知先于系统回执被点击、任务移除、撤权、原记录被第 65 条变化淘汰时的失效处理。同批触发后恢复时，定位对应的触发值。手动回看在执行时读取原任务的最新报警。撤权或任务被替换后旧入口失效。

**同批报警与恢复。** 运行中一次轮询最多读取两页。先报警后恢复时，窗口和托盘都显示恢复值及最近的触发值。仅恢复不另发托盘提醒。第二页读取中断时，从上次确认的位置重试，不重复启动任务。清空记录后，旧通知回执失效。恢复读取保留原静音选择。

**末批与权限。** 让两次轮询之间发生超限、恢复和来源变化。核对 `source_changed` 的 `lastPosition` 与读到的末页一致，合并提示本次新读到且仍留存的变化，点击通知定位原报警。主动停止、取消、撤权或末页不符时不补发。通知权限不足时，在监测面板主动发送测试通知。授权前关闭面板，迟到的授权不能发通知。重新打开后自检只发一条测试消息，原任务和历史保留，串口零写入。

**动作参数。** 以具有 `content.read` 的会话为目标。暂停对端发送，确认下一个字节是帧首，再设 `startAtBoundary=true`。传入当前 `configurationRevision` 和同代会话 `stream.cursor` 的 `cursor.position + 1` 作为 `startEventSeq`，两者均用十进制字符串。将下例序列化为 `definition`。下限监测用 `low` 代替 `high`。

```json
{
  "protocol": {
    "version": "1",
    "byteLength": 1,
    "fields": [
      {
        "id": "voltage",
        "kind": "integer",
        "width": 1,
        "byteOffset": 0,
        "order": "big"
      }
    ]
  },
  "field": "voltage",
  "high": 10,
  "hysteresis": 3,
  "consecutive": 2
}
```

- 监听建立后，按十进制依次输入字节 11、12、9、8、7、6。用该操作 ID 从 `after="0"` [读取派生流](../contracts/stream-and-operations-v0.md#原始事件与独立-reader)。核对 12 报警、6 恢复，`value.active` 依次为真、假，时间及 RX 区间指向各自的确认帧。按 `nextPosition` 续读。每条流最多留存 64 个样本，遇 `CURSOR_EXPIRED` 先报告缺口。
- 同一会话代次、同一字段重复启动返回 `already_armed`。尾部已前移、字节断续、来源缺口或下一次 RX 修订不符时返回 `source_changed`，重新确认帧首再启动。断开返回 `disconnected`，结果中的 `lastPosition` 为最后一次发布回执的位置，无事件时为 `"0"`。撤权、取消和后端故障按任务终态处理。

运行 `node --test scripts/threshold-monitor.test.mjs scripts/node-backend-cancellation.test.mjs scripts/product-automation.test.mjs`。真实 Node 启动器与受控 Host 已验证分批收帧、连续判定、发布和关闭读取器。运行 `pnpm test threshold-reader` 和 `pnpm test:ui e2e/browser/threshold-monitor.spec.ts e2e/browser/workspace-configuration.spec.ts --workers=1`，用受控 Host 核对离页提醒和停止。两字节工程帧的报警与恢复应分别指向 RX [2, 4) 和 [10, 12)。补验签名包、真实 Host 和三平台系统通知与声音。

### SQLite 事件记录

先用[浏览器用例](../../e2e/browser/rule-trigger.spec.ts)验证构建后的工作台。SQLite 的监听和写入动作均可用时，加载示例后应能武装，先预检写入权限，再启动对应的监听任务。缺任一动作时不得武装该规则。

按 [SDK 说明](../../packages/plugin-sdk/README.md#sqlite-事件记录)准备独立插件和本地目录。打开 Virtual Echo，在「规则触发」空白编辑器中选择「载入 SQLite 示例」。核对 `swb.market.rule-sqlite.append` 的目标、标签和数值，武装后发送 `\nALARM\n`。首个换行确定行边界，随后命中 6 字节。确认状态区给出的写入操作 ID 对应当前会话，数据库 `rule_events` 只有一条标签为 ALARM、值为 72 的记录。标签和值由规则定义提供，未从正文提取。

设置 `SWB_NODE_RUNTIME_TEST_ROOT` 后运行 `node scripts/test-rule-sqlite-host.mjs`。脚本使用临时目录和本地测试包。比对父子操作、插件摘要、调用者、请求、会话代次及 RX 范围。再次武装后撤销写权限，监听中断。保持撤权再从测试客户端启动，命中时不能接纳子动作，直接写入也须被拒绝。关闭 Host 后回读仍为一行。四目标复验选 `runtime_preflight_suite=rule-sqlite` 和目标 `all`。

[四目标专项](https://github.com/YanChao001/serial-workbench/actions/runs/49988217051)在 `9e092b2b` 上通过。Windows x64、Linux x64、macOS Intel 和 Apple Silicon 各通过 34 个 Node 测试、1 个隔离 Host 测试和 21 个浏览器测试。各目标撤权后关闭 Host 回读均只有一行。结合上述条件匹配、去重、防循环、发送、通知及授权命令验证，AUTO-07 软件验收通过。实机和发行包另验。

## 日历定时任务（AUTO-08）

[后台任务接替](./io.md#定时与循环发送io-09)时撤销旧按压。原任务更新时隙进度，停止仍有效。

[#1891](https://github.com/YanChao001/serial-workbench/pull/1891) 在[日历计划](../../e2e/browser/calendar-schedule.spec.ts)中分别模拟进度和报告读取失败。任务状态未知时，375 × 420 窗口同排展示重查和停止，两个按钮的辅助说明都指向原设备及代次。终态已知时没有停止入口，启用计划与重读报告均可用，重读不再次启用。

[#1863](https://github.com/YanChao001/serial-workbench/pull/1863) 用 `calendar rejects split` 验证分两行粘贴或插入的 `1` 和 `2` 不会变成 12 次。用 `cron keeps upcoming` 和 `a signed calendar plan` 核对单次时间、表达式、时区、结束时间、次数与字节候选。取消保留原时隙，确认修改才清除旧预览。选词时按住预览或启用，松手不执行。

[#1703](https://github.com/YanChao001/serial-workbench/pull/1703) 在 430 × 580 中文深色窗按[定时发送的复验步骤](./io.md#定时与循环发送io-09)操作「启用计划」。松开时零提交、零写入，目标处提示未提交，带 UTC 偏移的时间和 `AA 55` 保留。重新按回车只启用一次。模拟唯一时隙已结算、任务终态尚未收到，状态显示计划已生效，停止按钮可见。请求停止后先显示等待，收到终态后才确认停止，取消只提交一次。

**时间输入。** [#1527](https://github.com/YanChao001/serial-workbench/pull/1527) 将合法时间以空格补至 35 字符后追加无效尾部，核对完整值保留、字段解释 UTC 偏移、旧预览撤下且不能启用。cron 模式对 160 字符表达式、100 字符时区重复尾部检查，叠加不存在的日期及超出上限的次数。每项错误关联本字段。修正后恢复预览与启用，编辑和预览全程零提交。

**任务反馈。** [#1526](https://github.com/YanChao001/serial-workbench/pull/1526) 在 375 × 420 窄窗拒绝查询，确认目标、状态、重查和停止同屏，不展示旧进度。恢复后复查原任务，先确认已停止再返回失败的停止回执，不追加错误。检查阶段主动停止不提交计划或取消请求。任务已结束但报告读取失败时可重读，提交次数保持一次。改写草稿后原回执标为上次运行。

**发送内容。** 在[日历回归](../../e2e/browser/calendar-schedule.spec.ts)填入有效时刻后复用 [HEX 完整性检查](./io.md#定时与循环发送io-09)。出错时撤下旧的时刻与字节数预览，「启用计划」不可用。修正为 `41 42` 后预览恢复为 2 字节，主动启用一次只提交一次 `QUI=`。

**启动和停止。** 配置待确认、控制结果未知或会话只读时，在目标旁标明原因，保留表单并禁用「启用计划」。恢复可写后再次确认才能提交。检查期间撤权按[共享定时发送](./lan.md#多客户端写入仲裁net-11)验收。已接纳任务切至只读后仍可跟踪并按原操作 ID 请求停止。

**键盘确认。** 在时刻输入框按住 Enter，用 Tab 移到「启用计划」。重复回车不能开始检查或提交计划。松开后再按一次，只能提交一次。已生效的计划关页后继续运行，重新打开面板时，按住 Enter 切到停止按钮也不能发出取消请求。重新按键后按原操作 ID 核对取消和 Host 终态。见[日历键盘回归](../../e2e/browser/calendar-schedule.spec.ts)。

按工具窗内容宽度分列。定点模式保留时间和字节输入，cron 模式宽窗两列排日期条件，窄窗依序纵排。UTC 预览与有效性提示置于操作之前。cron 的「预览触发时间」按本机当前时间、所选时区和尝试次数列出截至结束时间的前三个时刻，沿用 Host 调度算法。核对夏令时跳跃、回拨、截止点、无匹配和超过 366 天的提示。编辑后清除预览。浏览器缺少 `Temporal` 时，用提示替代预览按钮，仍可编辑和启用计划。预览不提交任务，执行以 Host 时钟为准。观察区使用统一反馈和等宽数字，长收据按文字边界换行，在有界列表中可用键盘滚动。启用计划时将初始状态带入可见范围，后续状态更新保持当前滚动位置。

```text
日历宽窗                               日历窄窗
目标会话 [定点][cron]                  目标会话 [定点][cron]
[表达式]        [时区]                [表达式]
[结束时间]      [次数]                [时区]
[发送字节 / 载入]                     [结束时间]
UTC 预览 [启用计划] [停止计划]         [次数] [发送字节 / 载入]
任务状态 [逐轮收据]                    UTC 预览 [启用计划] [停止计划]
                                       任务状态 [逐轮收据]
```

首方自动化 0.1.5 和参考自动化 0.1.10 分别登记 `swb.builtin.automation.calendar` 与 `swb.reference.automation.calendar`。在工作台菜单打开「日历定时任务」，选择指定时刻或 cron，填写发送字节或导入当前发送草稿。核对目标会话和 UTC 预览，点击「启用计划」。确认 Host 已接纳，再等计划生效。关闭并重新打开面板，按原操作 ID 等待停止终态或查看回执。同会话有另一活动计划时，继续核对原操作。未提交的表单由未保存工作确认保护。一次执行提供 `schedule: { kind: "once", at }`，`at` 带明确的 UTC 偏移。循环执行提供 `schedule: { kind: "cron", expression, timeZone }` 和带偏移的 `endAt`。cron 按分钟、小时、日、月、星期填写，支持列表、区间、步进和英文月、星期缩写。指定日期和星期范围时任一匹配即可，两者之一覆盖全部范围时按另一字段。时区采用 IANA 名称。还须传当前会话修订 `sessionRevision` 和 `bytesBase64`，循环可设置 1–32 次尝试，默认 1 次。Host 已确认零写入的超窗尝试计入次数并留存操作 ID。一次提交的计划结束时间最多距 Host 当前时间 366 天。

使用项目固定的 Node 26.13.0（需要原生 `Temporal`）运行 `node --test scripts/calendar-*.test.mjs` 核对夏令时跨越、已过期定点、休眠后跳过错过的时隙、回拨、派发前再次复核、取消、用完和归还配额，以及真实回执结构下的逐次结算。检查每轮操作 ID、计划与观察时间、跳过的区间和写入确认。运行 `cargo test --locked -p serial-workbench-host --lib tx_calendar_window_is_checked_at_device_dispatch_after_host_waiting`，用可控 Host 时钟核对有效窗口、已过期的请求，以及正常接纳后停在设备派发前直至过期的请求。用 `pnpm test:ui e2e/browser/calendar-schedule.spec.ts --workers=1` 验证入口、无效日期、权威会话修订变更和关闭面板后的停止。隔离真实 Host 的 `native_node_bundled_protocol_registers_on_first_start_and_restart` 核对签名登记、定点写入和实际子回执。另武装一个未来计划后正常关停，重启后复用原授权身份。经过原时隙及迟到窗口，复核原操作的真实非成功终态、修订和零子操作保持一致。独立设备对端与正式安装环境另行收集证据。

以下两项进程测试在四目标 CI 中分别写入 `session-crash-recovery` 和 `calendar-guards`。Windows 本地无硬件复验时，使用 `cargo build --locked -p serial-workbench-host --features virtual-e2e` 的调试程序，在独立目录中与已校验的 `runtime/` 并列放置。两条测试命令都在 `--test startup_main` 前加 `--features virtual-e2e`。测试创建临时工作区，强制 Host 只使用虚拟设备。此模式不用于物理回环或桌面崩溃样本。

异常退出专项使用独立临时 profile。将 `SWB_TEST_CALENDAR_HOST_BIN` 设为已准备固定 Node 布局中的 Host 程序绝对路径，将 `SWB_TEST_CALENDAR_CRASH_OUTPUT` 设为新证据目录的绝对路径。运行 `cargo test --locked -p serial-workbench-host --test startup_main calendar_process_recovery::signed_calendar_does_not_replay_after_host_process_loss -- --ignored --exact --test-threads=1`。测试在计划武装后、原时隙前终止自己启动的 Host。重启后核对 Host 与操作者身份、递增的 Host 与会话代次，以及已派发父任务的 `unknown` 终态。跨过原时隙和迟到窗口后，核对修订稳定、零子操作及零原始收发。显式武装新计划应产生一次 Virtual Echo 收发。`receipt.json` 记录程序和签名归档摘要、代次和两项操作。

改参数和撤权专项使用相同环境变量与另一个证据目录。运行 `cargo test --locked -p serial-workbench-host --test startup_main calendar_process_recovery::signed_calendar_checks_reconfiguration_and_revocation_before_writing -- --ignored --exact --test-threads=1`。先在任务已武装后将 Virtual Echo 从 9600 改为 19200，核对配置回读和新修订。原计划应留下 `transmit_unconfirmed` 结果，指向以 `REVISION_CONFLICT` 拒绝的子写入，已接纳与未知范围均为空。再武装一个新计划并撤销发起者的 `device.modify`。计划应在到期前以 `PERMISSION_DENIED` 中止，无子写入。跨过两个原时隙及迟到窗口后对照 Raw，确认零实际写入、零回显。恢复权限后显式武装新计划，核对精确收发字节以及两个旧终态保持稳定。

## 手工发送录制（AUTO-04）

首次打开录制弹层才加载录制引擎。用 [启动测试](../../e2e/browser/workbench-startup.spec.ts) 延迟脚本下载，核对复选框先获焦，可勾选，开始按钮在引擎就绪前禁用。按 Esc 返回触发按钮，重开后保留勾选。中断首次下载后可重试。加载完成、关闭或重开都不启动录制或发送数据。

沿用接收区确认窗和发送区录制弹层。宽窗按目标、HEX、确认与回执顺序。窄窗同一列换行，保持原有共用按钮高度。取消或关闭预览保留接收区焦点，仅确认发送可加入录制。录制计数继续显示已确认的动作，另在命令序列查看发送顺序。

```text
宽窗                            窄窗
目标 · 字节数 · 来源            目标 · 字节数
[原始 HEX 预览]                 来源
[确认发送] [实际回执]           [原始 HEX 预览]
                                [确认发送]
                                实际回执
```

打开可写会话，在发送区选择「录制手工发送」，明确开始后手工发送一段普通字节。从接收区选取连续 HEX 字节，先预览并取消，再打开预览并明确确认。再在发送历史预览一条旧发送，确认重发前没有新增写入。明确确认重发后，以本次写入的回执加入录制。停止录制并检查完整回执计数，在命令序列中预览相同的 HEX、写入期限和有证据的等待。单次写入期限超出 5 秒时，录制保留已确认前缀。等待用工作台观察到完整写入后到下次手工提交的单调时钟，线级时序继续用实际线路采样核对。预览、另存和运行分别触发。首次预览时延迟加载命令序列编辑器，按 Esc 关闭，再次打开录制弹层，已确认数量和预览入口应保留。重试后核对原始 HEX 和写入期限。此时关闭编辑器应提示处理未保存内容，明确放弃后不再保留原录制，全程不重复发送。独立对端验收记录原始 TX 和发送顺序。

用 `pnpm test src/features/workbench/manual-send-recording.test.ts src/features/workbench/send-history.test.tsx` 核对完整回执、顺序、缺失证据、写入交错及等待上限。用 `pnpm test:ui e2e/browser/command-sequence.spec.ts e2e/browser/receive-context.spec.ts --workers 1` 核对录制稿、选区取消、精确修订和显式运行。真实配对浏览器沿用[配对浏览器用例](./lan.md#配对浏览器) `e2e/paired-browser.mjs`。先用 CLI 核对取消选区预览后仅有原手工 TX，再确认发送两字节并立即关闭预览，观察录制仍保留两项真实回执。复核草稿的发送顺序、写入期限和选区 HEX，显式运行后用独立 Raw 读数核对新增两次 TX。`receipt.json` 的 `manualRecording` 保存证据。四目标配对专项用 `--manual-recording` 运行，检查两笔原始发送与两笔重放、取消预览零发送、重试零额外写入。再导入录制的文件范围，预览不上传、不发送。重绑后确认七笔写入长度依次为 1、256、256、256、256、256、1 字节，并逐段比对实际内容。用 `node --test scripts/command-sequence.test.mjs` 核对执行器使用指定写入期限，旧定义沿用默认期限。首方自动化 0.1.2 保留 0.1.0、0.1.1 作为可验证前驱。长文件和系统密钥分别按下方的录制与重绑流程验收。

### 录制字节的输入引用

在原录制弹层用共享复选框选择「将发送字节保存为输入引用」。默认保留原录制方式。引用模式按确认顺序给每段发送分配名称。命令序列工具内沿用已有的定义和预览分栏，临时 HEX 字段置于预览栏。窄窗先显示定义和文件操作，再显示临时输入与预览。输入用共享高度、等宽字体和掩码，长名称可换行。未填或无效时可导出定义，运行保持不可用。

```text
宽窗                                  窄窗
[JSON 定义]   [运行所需输入]           [JSON 定义]
[另存 JSON]   [recorded_send_1]       [另存 JSON]
              [发送引用、等待]         [运行所需输入]
[运行]         任务状态                [recorded_send_1]
                                      [发送引用、等待] [运行]
```

从原录制切到引用模式，发送两段测试字节后生成草稿。核对 JSON 只含名称、占位符、顺序及时限。保存并重新打开，确认临时值为空。输入不完整的 HEX 时不接纳 Host 操作。输入替换字节后，预览显示引用，显式运行使用本次值。再次另存和重开均只含引用。退出面板或替换定义会清除临时输入。用独立 Raw 读端对照原发送与替换后的实际 TX。引用使用版本 1 的 `variables`，值为 `null`，须用于顶层发送步骤的完整 HEX 模板，原有字面变量继续适用。工作台在运行前绑定为普通版本 1 JSON。本地运行在证据目录保留 `manual-reference-sequence.json`。配对 CI 归档 `paired/receipt.json`，从其中的 `manualRecording` 核对引用、重绑和写入次数。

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

### 长文件范围的录制和重绑

命令序列宽窗仍用「序列定义」和「执行预览」两栏。预览中每个文件槽按名称显示偏移、长度和写入期限，临时绑定在同一槽内。窄窗按定义、文件操作、槽位、预览和运行纵排。取消选择保留原绑定。选到过短的文件或选择器报错时清除该槽，禁止沿用旧文件运行。手动解除绑定后焦点回到同槽的文件选择按钮。换定义或关窗清除所有槽。

文件传输专项用一个 770 字节文件，从偏移 1 发送 768 字节，按 256 字节分块。用 `cargo test --locked -p serial-workbench-host --test file_transfer -- --test-threads=1` 核对实际写入的三个分块、封卷首尾页和原 TX 区间。另在首块阻塞时接纳一笔普通发送，核对整段文件的物理写入独占保持，但首尾 TX 跨度含其他请求的预留位置。录制遇这种证据只保留前缀。用 `pnpm exec vitest run src/features/workbench/manual-send-recording.test.ts` 检查生成的版本 2 定义只含槽位、偏移、长度和时序参数。无头工作台在 430×620 下绑定两个文件，解除第一槽后核对第二槽仍在、运行禁用、重新导出只有定义。单槽从偏移 1 取 768 字节，换选 768 字节的文件应提示至少需要 769 字节，旧绑定失效。重绑后取消选择仍可显式运行，运行前接纳数为零。使用 `pnpm test:ui e2e/browser/command-sequence.spec.ts e2e/browser/transfer-progress.spec.ts --workers=1` 从传输表单确认同样的范围，关窗时丢弃表单草稿，停止录制后等待原操作封卷，核对文件槽位和确切参数。

完整重绑验收须从实际传输入口录制，另存并重开，将另一份满足范围的文件选入同一槽位。确认前用独立 Raw 核对零写入，显式运行后核对文件写入子任务、偏移和三个实际分块。另验缺文件、文件长度不足、版本过期、关闭后晚结果和中途取消。原生选择器、配对文件交接、系统密钥及实物线路按各自路径取证。

签名 Host 回执专项复用固定 Node 资源根 `SWB_NODE_RUNTIME_TEST_ROOT`。运行 `cargo test --locked -p serial-workbench-host --lib native_node_signed_user_script_is_bound_to_operator_source_and_session -- --ignored --nocapture --test-threads=1`。文件来源无读取权时，序列在接纳前返回 `PERMISSION_DENIED`。授权后以同一会话执行 `FE`、文件范围、`FD`，查询父子记录和 768 字节接纳回执，再从独立 Raw 按游标读完所有页，逐字节核对两个普通发送和三个文件分块。第二次执行在源授权有效时查询前一序列的文件回执，期望 `PERMISSION_DENIED`。再在本次文件子任务回执交付前撤权，核对原文件子任务终态仍为成功，父任务以 `PERMISSION_DENIED` 停止，尾部 `F1` 的发送未接纳。

在隔离环境运行 `node e2e/paired-browser.mjs <Host> <CLI> dist <新证据目录> <MCP> --manual-recording`，核对实际配对录制和重绑。同源 Host 相邻放置固定 Node 资源。独立 CLI 从录制前的游标核对浏览器预览零 TX，显式发送后同一操作留下三个分块。停止录制后下载 `manual-file-range-sequence.json`，重新导入并核对偏移、长度、时序和文件槽。编辑时添加第二槽和首尾字节。分别选择两份替换文件，核对预览没有任何上传或 TX。用键盘显式运行，检查只有一次 `begin`、`append`、`seal` 和 `submitSequence`，后者与内部调用共用请求 ID。独立 Raw 逐字节核对 `FE`、第一槽 `[1, 769)` 的三个分块、第二槽 `[5, 517)` 的两个分块和 `FD`。本地 `manual-recording-receipt.json` 和 CI 总回执中的 `manualRecording.recordedFileRange` 均保留事件号、操作 ID、范围、分块长度和 SHA-256。总回执还记录 Host 退出结果。

[配对专项 `fd0aa7ce`](https://github.com/YanChao001/serial-workbench/actions/runs/49860372817) 在 Windows x64、Linux x64、Intel Mac 和 Apple Silicon Mac 通过。逐平台核对 `candidate.json` 和总回执的 SHA-256。两次手工写入按引用重绑后回放两次，取消预览、冲突重试均无额外写入。重开文件定义后，预览零上传、零写入。显式运行后，独立 Raw 读端收到四个操作的七段数据，共 1,282 字节，SHA-256 均为 `26cbfabb2fbf9b63e79418360971ffe6706bf0ebf18d584ee826737713493d1f`。本地 25 项录制和发送历史单测、33 项命令序列与选区浏览器用例均通过，覆盖重开草稿、历史重发、会话换代和预览取消。AUTO-04 软件通过，实际线路时序与正式发行另验。

2026-11-29 的 Windows 签名 Host 与配对 Chromium 通过完整配对套件。两个文件槽合计 1,280 字节，加上首尾两次普通发送，共 7 笔确认写入。本机收据和宽窄窗截图在 `.cache/recorded-command-sequence/paired-multi-slot-079a8000afa94e428f76ca778801575b/evidence-verified/`。另用 `cargo test --locked -p serial-workbench-host --test browser_pairing` 回归进行中的浏览器文件回执、跨连接上传拒绝、同键查回和撤权回收。

### 系统密钥槽的录制和重绑

[#1880](https://github.com/YanChao001/serial-workbench/pull/1880) 用 [short direct credential receipt](../../e2e/browser/credential-send.spec.ts) 在 380 × 320 中英文窗口核对原设备、会话代次和 64 字符模拟引用。查询未果后，按住重试再切到只读，松手回到「稍后查看」。只显示限写原因和查询提示。Esc 关闭后重开须重新查询。两次查询合计一次模拟提交和一次模拟写入。

[#1865](https://github.com/YanChao001/serial-workbench/pull/1865) 用 `credential fields preserve` 在模拟对端核对跨行名称和时限。选词时按住复核、创建或保存，再确认或取消输入，松手不转页、不存储、不写入，编辑框保留焦点。重新复核才显示确认后的名称。用 `requires both file` 在深浅色窗口核对同一名称框，命令序列取消选词保留引用与文件绑定。仅使用模拟数据。

[#1709](https://github.com/YanChao001/serial-workbench/pull/1709) [模拟直发](../../e2e/browser/credential-send.spec.ts)先复现写入后丢回执，返回再确认产生两次写入。修正后，420 × 530 中文深色窗口用「稍后查看」和 Esc 退出再开，错配回执不显示重试。只读时查无记录禁用重试，随后成功查回，原端口仍可见。三次查询、一次提交、一次写入。445 × 570 英文浅色窗口模拟写入前断连，录制中不可重试。结束录制后须重新查询，明确重试沿用同一请求，首次写入发生在重试后。

[连接测试](../../src/providers/host.test.tsx)覆盖已接纳后等终态失败、按操作号查询、错配拒绝、撤销读取权限和重试被拒均不放行新请求。录制时延迟首次接纳，收起弹窗再放行，最终序列仍按两条普通帧夹一个凭据槽排列。仅用合成数据，系统存储和实机另验。

[#1612](https://github.com/YanChao001/serial-workbench/pull/1612) [模拟凭据发送](../../e2e/browser/credential-send.spec.ts)核对分行写入超时保留分隔，禁用发送复核，提示超时上限。未接触系统密钥。

先运行 `cargo test --locked -p serial-workbench-host --lib credential_store::tests -- --test-threads=1`。Windows 测试以独有名称创建并清理合成系统凭据。真实本机 IPC 核对普通连接拒绝、用户控制连接接纳与客户端原身份。隔离 Host 对端回查完整写入和部分未知范围，检查缺失、跨 Host、修订冲突、派发前撤权时无凭据写入，同键查回只用原回执。Raw 和操作数据库用字节及 Base64 检查样本正文；存在 WAL 时同样检查。当前 Windows 本机证明保留在 `.cache/recorded-command-sequence/windows-confirmed-credential-retest.log`。

`cargo test --locked -p serial-workbench-ipc --lib serial_credentials::tests -- --test-threads=1` 使用私有 profile 验证创建锁、同名同值重试和同名异值拒绝。Host 用例再从同一原生创建接口保存测试凭据，经真实 Control IPC 显式确认，并由独立测试对端核对实际写入。两部分日志为 `.cache/recorded-command-sequence/windows-named-credential.log`。

[#1591](https://github.com/YanChao001/serial-workbench/pull/1591) 用[模拟桌面桥](../../e2e/browser/credential-send.spec.ts)核对发送与序列绑定。65 字符的名称不能按前 64 字符提交，50000 毫秒不能按 5000 毫秒提交。超出 256 字节或 1024 字符、非 HEX 和半字节都禁止保存。检查掩码输入框的错误说明、键盘返回和退出清空。380 × 410 下错误和操作可见。取消尚未提交的确认后重开，回焦名称，保留名称与时限，零请求。已提交但首个应答丢失时，重开后按原请求号重查，只写一次。

[组件测试](../../src/features/workbench/credential-send-control.test.tsx)在确认后变更配置，旧确认不能提交。模拟保存或请求接纳晚到，切换会话代次后原等待终止，旧结果不回填新窗口。仅用合成夹具，未访问系统凭据。

`pnpm test:ui e2e/browser/credential-send.spec.ts --workers=1` 用桌面桥接夹具验证英文宽窗和中文窄窗。按住 Enter 再按 Tab 移到保存凭据、确认发送或确认凭据序列时，重复键不能触发操作。松开后重新按一次才提交。遮罩输入只进入保存命令，保存后清空。凭据名称、端口、代次与时限进入发送确认，返回和重新预览期间均零次写入。模拟接纳回执丢失后，重查复用原请求 ID，夹具记录一次写入。模拟 Host 保留未知终态时，界面显示 1 字节已接纳和 1 字节未确认，确认面退出且原请求只派发一次。窗口截图和回归结果保留在 `.cache/recorded-command-sequence/credential-workbench-ui/`。本机真实窗口按原生桌面门禁复验。

`pnpm test:ui e2e/browser/credential-send.spec.ts e2e/browser/command-sequence.spec.ts --workers=1` 使用桌面桥接夹具，从同一会话依次发送普通首帧、凭据帧和普通尾帧。三个回执确认后，生成稿按顺序显示两条普通帧和一个带写入期限的凭据槽。保存的 JSON 与预览稿一致，省略本机名称、HEX 和 Base64 正文。预览和导出期间没有额外写入或序列提交。截图与结果在 `.cache/recorded-command-sequence/credential-recording-ui-retest/`。定向 Vitest 核对回执乱序、未知写入截停及非法凭据槽字段。

Linux 的通用凭据测试使用独立 D-Bus 会话和已解锁的测试集合。设置 `SWB_TEST_ISOLATED_SECRET_SERVICE=1`，运行 `cargo test --locked -p serial-workbench-ipc --lib linux_named_credential_round_trip_is_idempotent_and_bound_to_host -- --ignored --nocapture`。用例核对原始二进制字节、同值重试、同名异值拒绝、不同 Host 无匹配项和测试清理。继续从工作台保存，再确认发送及序列重绑，用独立对端与原始录制核对结果。 [Secret Service](https://specifications.freedesktop.org/secret-service/latest/)

四目标候选启用 `device_tls_e2e` 时，系统身份作业同时运行本机凭据用例并保留 `credential-control-receipt.json`。macOS 使用隔离用户的临时默认钥匙串，在作业结束后还原默认钥匙串和搜索列表。Linux 使用独立 D-Bus 与已解锁的测试集合。测试经真实本机 Control 创建凭据并确认发送，核对普通连接、外部 Host 和旧代次的拒绝、同名重试、独立测试对端的精确字节和 Raw 脱敏缺口。

重绑用例在 430×620 的无头窗口录入每槽的本机名称。进入确认页前禁止接纳，确认页初始焦点在「返回」。缺失引用得到拒绝，夹具记录零写入。换为另一凭据后模拟丢失提交回执，重查使用原请求 ID、游标、已选引用和会话修订。夹具记录一次序列执行，定义保持便携。18 项界面回归在 `.cache/recorded-command-sequence/credential-rebind-ui/`，凭据界面复验及窄窗截图在 `.cache/recorded-command-sequence/credential-rebind-final-ui/`。固定 Node 26.13.0 的命令序列与签名产物测试核对只越过本次确切 TX 缺口、相邻缺口截停、未确认凭据写入截停和当前归档摘要。收据在 `.cache/recorded-command-sequence/node-signed-credential-sequence.log`。

按[签名运行时与 SDK](./extensions.md#签名运行时与-sdk)准备对应平台的固定 Node 资源根，设置 `SWB_NODE_RUNTIME_TEST_ROOT`。在 macOS 上先将同套资源的 `runtime/node-image.json` 绑定到 `SWB_NODE_RUNTIME_BUILD_IMAGE`。在隔离环境运行 `cargo test --locked -p serial-workbench-host --lib native_system_credential_sequence_binds_all_slots_before_writing -- --ignored --nocapture --test-threads=1`。macOS 使用临时默认钥匙串并设置 `SWB_TEST_ISOLATED_KEYCHAIN=1`。Linux 使用私有 D-Bus 会话及独立、已解锁的 Secret Service 集合，并设置 `SWB_TEST_ISOLATED_SECRET_SERVICE=1`。里程碑的 `device_tls_e2e` 在四个目标上准备环境并保留 `credential-sequence-<target>-attempt-<attempt>` 收据，内含候选提交和测试日志。

隔离 Host 随包加载签名自动化，从真实本机 Control IPC 保存和读取系统凭据。普通连接、跨 Host 引用及第二个槽缺失均在写入前拒绝。模拟原生传输对端核对普通首帧、凭据帧和普通尾帧。独立 Raw 读者看见两笔普通 TX 及唯一的脱敏凭据区间。确认样本凭据删除后，同键查回原操作，替换同键绑定返回冲突。另核对撤权和取消后的尾步、会话换代重绑及混合文件序列。原 Windows 专项的收据在 `.cache/recorded-command-sequence/windows-signed-credential-control-ipc-retest.log`。

同一用例分别在凭据子写入已进入后端、实际回执仍等待时提交用户取消或撤销该会话的写入授权。取消回执先报告父操作「取消中」，两个场景均等子写入结算。后端报告已接纳后，保留子写入的完整范围，父操作分别结算 `CANCELLED` 和 `PERMISSION_DENIED`，持有的事务租约到期，尾帧无接纳。独立对端与 Raw 核对首帧及唯一凭据区间。同键重查回到原终态，旧会话修订的新请求被拒绝。SQLite 和存在的 WAL 中均无合成凭据字节、Base64 或本机名称。收据在 `.cache/recorded-command-sequence/windows-signed-credential-interruption.log`。

录制用例由本机控制身份登记 `.swbr` 目标，获准的普通客户端经真实 IPC 开始和停止 Raw 录制。等签名序列结算并完成录制封存后，用容器验证器检查 5 条记录和完整封存状态。精确读回两笔普通 TX 及 `[1, 9)` 的 TX 脱敏区间。容器可完整校验，源连续性按脱敏缺口标记，普通写入均已结算。逐条记录及目录文件均无合成凭据字节、Base64 或本机名称。收据在 `.cache/recorded-command-sequence/windows-signed-credential-capture.log`。

会话换代用例由普通客户端经真实 IPC 关闭、重开同一模拟原生端口，核对会话 ID 保持原值、代次递增。重开前生成的确认在新代次返回 `EPOCH_MISMATCH`，独立对端写入数和新代次 Raw 游标均保持原值。取得新修订、配置修订和 Raw 起点后显式确认，独立对端核对普通首帧、凭据帧和普通尾帧。收据在 `.cache/recorded-command-sequence/windows-signed-credential-session-epoch.log`。

换代回归再以版本 3 混合序列复验。录制模型的单测用普通帧、凭据、文件范围和尾帧的连续回执生成 JSON，文件槽保留偏移 1 和长度 768，草稿省略本地文件引用和操作标识。18 项无头 Chromium 中的组合用例核对文件与凭据都绑定后才能确认，导出省略本地绑定，接纳响应丢失后原请求保留两个绑定。Windows 固定 Node 签名执行器经真实 Control IPC 接受混合确认。文件未获读取授权时返回 `PERMISSION_DENIED`，模拟对端和 Raw 没有新增写入。授予该文件的读取权限后，以同一请求发送首帧、凭据帧、三个 256 字节文件块和尾帧。文件子回执属于本次父任务，接纳 768 字节，未知 0 字节。独立 Raw 核对五笔普通 TX 和凭据的 `[1, 9)` 脱敏区间。同键重查返回同一操作，模拟对端仅收到六笔写入。收据为 `.cache/recorded-command-sequence/windows-mixed-recording-unit.log`、`.cache/recorded-command-sequence/windows-mixed-sequence-ui.log` 和 `.cache/recorded-command-sequence/windows-signed-mixed-sequence.log`。

Windows 日志尾部与保存回归另核对分组 HEX 和带引号 Base64 凭据的脱敏。用合成样本从磁盘读取日志尾部并原子写出 JSON，检查保存的字节与预览相同，两个凭据字段完整遮蔽，状态字段和源日志保留。见[桌面诊断包](./desktop.md#桌面诊断包diag-06)的修复前后收据。

生产前端、Host、CLI、MCP 和固定 Node 的真实配对复验以 `6a81d4f4` 为产品候选。长文件重绑仍以一次上传发出七笔匹配范围的 TX。配对浏览器能预览版本 3 并提示在本机桌面端重绑。浏览器无名称绑定字段，运行按钮不可用，独立 CLI Raw 和交接信封核对预览零写入、零新增上传。Host 正常退出。证据在 `.cache/recorded-command-sequence/windows-paired-automation-012-e61561c61ca44b9a8d05d0026d963539/evidence/`。

SEC-05 的候选 `90ade42b` 在 Windows x64、Linux x64、macOS arm64 和 macOS Intel 通过软件验收。各目标使用实际系统凭据提供方，经本机 Control IPC 验证保存、授权、重绑和签名序列。隔离测试对端核对实际送达的字节，录制核对只保留精确的 TX 脱敏区间。Windows 收据取自第二轮定向复跑，其余目标沿用同一候选第一轮的通过结果。 [四目标门禁](https://github.com/YanChao001/serial-workbench/actions/runs/47463336513/attempts/2) · [Windows x64 签名序列](https://github.com/YanChao001/serial-workbench/actions/runs/47463336513/artifacts/15914208676) · [Linux x64 签名序列](https://github.com/YanChao001/serial-workbench/actions/runs/47463336513/artifacts/15908938429) · [macOS arm64 签名序列](https://github.com/YanChao001/serial-workbench/actions/runs/47463336513/artifacts/15910516941) · [macOS Intel 签名序列](https://github.com/YanChao001/serial-workbench/actions/runs/47463336513/artifacts/15911833536)

同一候选在 Windows 本机的两个隔离 Host 间导入公开配置，旧引用在目标 Host 被拒绝，重建后才使用目标系统凭据。无窗口桌面桥接验证真实 Control IPC 和凭据管理器。12 项桌面库测试与 24 项前端测试覆盖诊断脱敏、公开证书指纹和保存行为。本机收据在 `.cache/sec05-cross/` 的 `windows-90ade42b-local-evidence.json` 和 `windows-90ade42b-diagnostics-evidence.json`。独立物理接线、跨物理机与正式签名安装需各自取证。

隔离原生桌面和物理对端复验使用本机临时凭据。从工作台依次发送普通首帧、凭据帧和普通尾帧，停止录制并保存。核对生成稿只保留槽名、顺序和写入期限，预览时没有读取实际凭据或派发写入。重新打开草稿后先以缺失和其他 Host 的引用确认零写入，再绑定同一 Host 的另一项合成凭据。显式运行后由对端核对两个普通帧及替换后的凭据帧，Raw 中间只保留对应 TX 区间的 `redacted` 缺口。检查导出序列、录制文件和诊断省略出站样本的正文及编码形式。另验会话换代、撤权、取消与同键重查，并用新的 Host 复验原引用需要重新绑定。

## 测试用例与断言（AUTO-05）

从工作区打开「命令序列」。配置 `{"kind":"send","hex":"53","expect":{"hex":"A4","timeoutMs":100,"retry":[{"hex":"54","expectHex":"A5"}]}}` 作为一个步骤。对端收到 53 时保持静默，收到 54 时回 A5。预览应显示备用请求和期望应答。显式运行后，从回执展开核对首轮超时、第二轮匹配、两个不同操作 ID 以及第二轮的 RX 区间。配置重试前先确认设备支持重复请求，并用不同应答区分各轮。两轮期望应分别显示 A4、A5，等待时限均为 100 ms。把草稿改为 B6 后，已接纳任务的回执仍显示 A5。重新打开工具接管任务时，若没有原任务的断言快照，仅显示 Host 回执。只有确认完整写入后等待应答超时才可按配置重试。无法确认完整写入时停止，核对设备状态后再决定是否重发。

用 `node --test scripts/command-sequence.test.mjs` 核对迟到旧应答、部分写入、缺失 TX 证据、重试之间的外部写入、预算和最终超时分支。用 `pnpm test:ui e2e/browser/command-sequence.spec.ts --workers 1` 核对预览、重叠应答拒绝、显式运行和逐次结果。原生用例 `native_node_bundled_protocol_registers_on_first_start_and_restart` 中，独立对端确认收到两次不同写入，首次超时、重试匹配。用例收据来自 `a7792a62` 的 [Windows](https://github.com/YanChao001/serial-workbench/actions/runs/49577744862/job/152714612772)、[macOS ARM](https://github.com/YanChao001/serial-workbench/actions/runs/49577744862/job/152714612977)、[macOS Intel](https://github.com/YanChao001/serial-workbench/actions/runs/49577744862/job/152714612724) 和 `5502ef12` 的 [Ubuntu](https://github.com/YanChao001/serial-workbench/actions/runs/49560296628/job/152655054663)。实际串口对端和正式离线发行继续专项验收。

## 测试套件与报告（AUTO-06）

[#1826](https://github.com/YanChao001/serial-workbench/pull/1826) [套件执行](../../e2e/browser/test-suite.spec.ts)。候选字节 `fa` 曾进入用例请求。现按住保存或运行再选词，零导出、零提交。独立保存后核对全文，重新运行只提交一条用例，发送值为已确认的 `55`，期望值仍为 `53`。使用受控对端，未操作真实串口。

[#1787](https://github.com/YanChao001/serial-workbench/pull/1787) [运行与重跑](../../e2e/browser/test-suite.spec.ts)在 375 × 420 英文浅色窗核对当前用例、排队项及停止等待，在 420 × 560 中文深色窗核对长用例名。运行时收起编辑器、历史与导出，当前行随进度移动，结束后保留 CSV 输入区原来的展开状态。停止请求未确认时允许重试，后续用例不再启动。

受控虚拟会话中，先让停止请求报错，再让当前用例匹配成功。核对报告为首项通过、次项跳过，错误撤回。另一次将旧停止错误延迟到重跑并再次请求停止之后，第二轮仍等待自己的终态。两轮各提交首项一次，各请求停止一次。第二轮取消后保留两份历史，需核对对端并重新打开会话才能继续。[执行器单测](../../src/features/workbench/test-suite.test.ts)另验终态后到达的错误不再通知界面。

[#1704](https://github.com/YanChao001/serial-workbench/pull/1704) 在 420 × 560 中文深色窗对单用例套件执行[按压复验](#命令序列io-10)。[运行检查](../../e2e/browser/test-suite.spec.ts)确认首次中断没有报告，重新运行才出现通过结果。再次中断保留上次运行记录，未产生第二次提交或新增报告。与执行途中跳过未提交用例的反馈分开。同一会话切换配置版本，面板重建后保留按压中断提示和草稿，回焦目标说明，执行与报告仍按配置隔离。

在 375 × 420 视口载入示例。按住 Enter 运行，焦点转到进度，Tab 到停止按钮，松开前不得取消。权限转为只读后继续核对已接纳的用例。重新按 Enter 请求停止，焦点回到等待状态，回执前没有“已取消”行。收到真实终态后首项取消、后项跳过，滚动结果仍可见目标、状态和操作。[#1518](https://github.com/YanChao001/serial-workbench/pull/1518)

在工作区菜单打开「测试套件」，核对端口和会话代次。配置待确认时应显示原因并禁用运行。粘贴前 32 KiB 恰好为合法 JSON 的超长文本，核对尾部仍在、运行和保存禁用、按 UTF-8 字节数提示上限。另验字符数未超限的多字节文本。

**中断和停止。** 载入示例，延迟首条授权，按 Esc 打开未保存工作确认后放行旧答复。取消关闭应保留原文，提交数为零。再让首条成功，在第二条授权期间切为只读并恢复。第一条保留操作 ID，第二条显示跳过，导出报告原因为 `scope_changed`。若切为只读时已有用例正在执行，仍可主动停止，结果按真实终态结算。另验[共享会话撤权](./lan.md#多客户端写入仲裁net-11)。

执行结束时，如果焦点仍在执行状态上，滚动到本次结果。核对用例、来源行、操作 ID 和耗时。悬停在本地化原因上核对原始代码，未知原因保留原文。连续两次运行后，核对历史按最新在前显示本地时间、通过数和用例总耗时。切换到离线模拟时隐藏实际结果、历史和报告导出，退出后原报告可用，调用次数不变。[#1519](https://github.com/YanChao001/serial-workbench/pull/1519)

**执行与导出。** 切到可写会话。载入示例，或打开 `{"version":1,"name":"Bench","cases":[{"name":"Echo","sequence":{"version":1,"steps":[{"kind":"send","hex":"53","expect":{"hex":"53"}}]}}]}`。也可给某项设置 `"skip":true`。用独立对端分别给出正确应答、错误应答和迟到应答，核对用例按顺序接纳、失败或无法确认后跳过其余项。停止时核对请求阶段与 Host 取消终态分别显示，报告保留原任务 ID。导出 JUnit XML 和 HTML，核对内容与面板一致。在编辑区末尾按住 Enter，再按 Tab 切到导出按钮，确保未生成文件。松开后重新按 Enter 应只导出一次。JUnit 用 skipped 元素承载取消记录并另列取消计数，HTML 显示各自状态和最近实际趋势。同一窗口重新打开面板时核对报告仍属于原会话与原定义。逐次核对新游标和 Host 配置修订。仅写入且没有应答断言时，保留当前真实结果并阻止后续用例。存在未归属应答时要求确认对端已结束上一轮并重新打开会话。

运行 `pnpm test src/features/workbench/test-suite.test.ts` 核对报告可解析、显示转义、取消和不确定结果。用 `pnpm test:ui e2e/browser/test-suite.spec.ts --workers 1` 核对工作台接线、二次运行趋势和实际保存请求。桌面原生选择器与真实串口对端继续结合正式候选验收。

## 离线应答错误注入（PROTO-13）

[#1612](https://github.com/YanChao001/serial-workbench/pull/1612) [离线注入](../../e2e/browser/test-suite.spec.ts)向位号粘贴分行数字，关联范围错误并隐藏导出。修正后再核对位翻转、校验、丢弃及延时结果。

用 `pnpm test:ui e2e/browser/test-suite.spec.ts` 在 Virtual Echo 示例将位号改为 7，确认 `53` 变为 `D3`。同一端口从第 1 代重开为第 2 代后仍显示 `D3`，运行按钮禁用。将套件改成无效 JSON 再恢复，预览回到默认的 `52`。退出模拟后才允许主动运行。全程检查命令序列调用与发送字节均为零。[#1517](https://github.com/YanChao001/serial-workbench/pull/1517)

打开「测试套件」，载入示例或已有套件，点「离线应答错误注入」。可在未连接设备时操作。选择已展开的轮次和含预期应答的发送步骤，跳过的用例不参与。模拟期间禁用「运行套件」。导出 `response-fault.json` 保留来源、原应答、变异参数、相对到达时间、输出帧及模拟结果。关闭模拟后原套件可照常使用，导出样本不计入实测报告。

- 字节偏移从 0 开始，位号 0 指最低位。选择「反转校验字节」时默认末字节，也可指定其他位置，将该字节与 FF 异或。校验字段位置由用户确认。
- 丢失应答产生零帧，重复应答产生两份独立帧。延迟用相对写入时间表示，等于超时值仍在时限内，超过才标记迟到。
- 在原套件选择「载入异常样本」。接受不超过 16 KiB 的 UTF-8 JSON，重算帧和结果，再核对套件名、用例、轮次、步骤、来源行、预期应答和超时。核对失败保留原预览。
- 用 `pnpm replay:response ./response-fault.json` 离线回放。内存对端按相对时间向自动化应答匹配器提供帧。核对模拟结果 `simulated`、匹配结果 `observed`、迟到标记 `lateResponse` 和未消费帧数 `remainingFrames`（重复应答应剩一帧）。`sameSessionRecovery` 从上次匹配游标继续，`sameSessionSource` 标明新请求命中的实际事件与字节半开区间。两字节重复样本的两份旧应答占 `0..4`，恢复必须命中 `4..6`。`recovery` 另验新会话从偏移 0 收到正常应答。文件无效或任一结果不符时命令以非零状态退出。
- 用 `node --test scripts/response-fault*.test.mjs scripts/replay-response.test.mjs scripts/command-sequence.test.mjs` 回归，用 `pnpm test:ui e2e/browser/test-suite.spec.ts --workers=1` 核对中文 CSV 行、窄窗、原稿不变及零发送。
- 原生 CI 用 `native_automation_response_faults` 将同一份 [五轮样本](../../scripts/fixtures/response-faults.json) 送入签名参考插件与 Host 虚拟对端联测。核对 `native-faults.log`、原始 RX 和迟到来源。重复应答占用字节区间 `6..10`，同会话新请求的正常应答必须来自 `10..12`。[Windows](https://github.com/YanChao001/serial-workbench/actions/runs/49630362028/job/152853874187)、[Linux](https://github.com/YanChao001/serial-workbench/actions/runs/49630362028/job/152853874178) 和 [Apple Silicon](https://github.com/YanChao001/serial-workbench/actions/runs/49630362028/job/152853874155) 的签名参考包日志均确认五轮结果与恢复范围。
- [独立进程对端](../../scripts/response-fault-peer.test.mjs)用同一条管道实等丢帧超时和 800 ms 迟到，逐轮比对原始字节。重复应答按字节拆分时，匹配第一份后余两字节。合为一块时，严格匹配器报告 `unexpected_response`。两种分块都只能用新应答 `10..12` 恢复。真实设备恢复和仪器线级故障另验。

## 参数化与数据驱动（AUTO-09）

在 375 × 440 窄窗使用长用例名，按住 Enter 展开「CSV 输入」，松开前不应反复开合。核对用例名换行且替换按钮完整。导入越界字节或无效 JSON 后，错误显示在对应入口附近，并保留原套件。核对失败路径、键盘焦点和零提交。编辑定义后旧导入提示消失，CSV 替换成功后焦点回到原按钮。打开有效 JSON 时先取消覆盖，核对原稿不变，再确认覆盖，展开 CSV 输入核对新用例可操作、旧入口消失。[#1520](https://github.com/YanChao001/serial-workbench/pull/1520)

在「测试套件」载入「载入数据驱动示例」，展开「CSV 输入」。按住 Enter 切换到替换按钮，确认未打开文件选择器。松开后主动选择 CSV 替换用例数据。首行使用唯一的列名。用 `"data":{"csv":"Byte\\n83\\n84\\n","bindings":{"payload":{"column":"Byte","type":"u8"}}}` 为 `${payload}` 提供两轮输入。也可用 `"table":{"columns":["Byte"],"rows":[[83],[84]]}` 替换 `csv` 字段。绑定类型支持十六进制字节 `hex`、十进制字节 `u8`、编码成十六进制的 UTF-8 字节 `utf8` 和字面文本 `text`。每轮按序列中的模板位置验证转换结果。

核对一份带表头、跨行引号字段的 UTF-8 CSV。结果应显示每条记录开始的物理行号，变量表从第 1 个数据行计数。让第一轮匹配、第二轮超时、第三轮跳过，核对面板、JUnit XML 和 HTML 的来源位置，以及前两轮的 Host 操作 ID。在最后一行设置越界字节，核对导入拒绝并保留原草稿。编辑定义时也应禁止运行无效套件。运行 `pnpm exec vitest run src/features/workbench/test-suite.test.ts` 和 `pnpm test:ui e2e/browser/test-suite.spec.ts --workers 1` 复验。真实串口对端按同一顺序核对实际字节、应答与报告，正式发行使用同一候选验收。

## 用户脚本运行（AUTO-01）

[#1878](https://github.com/YanChao001/serial-workbench/pull/1878) 用 `short script review` 在 380 × 350 窗口打开长名称虚拟设备。英文运行与中文调试确认框展开 36 行源码并按 End 后，设备尾号、主机、会话代次和两个操作仍完整可见。默认聚焦返回，源码预览后的 Tab 顺序与按钮左右顺序一致。按 Esc 或 Shift+Tab 后回车返回编辑器，源码末行保留。无脚本提交或串口写入。

[#1851](https://github.com/YanChao001/serial-workbench/pull/1851) [脚本输出与历史任务](../../e2e/browser/trusted-script-tool.spec.ts)。结束后在标题行显示提交时间，通过「主机任务详情」查看完整编号、主机、会话与代次。运行中或详情缺失时保留任务编号，停止按钮关联当前编号。375 像素宽窗内可用键盘展开详情并用 Esc 回焦。原记录被挤出或同一会话换任务时，旧浮层关闭，焦点回到输出标题。重新展开仅显示当前任务，无额外运行或取消。运行阶段的剩余高度用于源码，暂停和返回结果时保留调试与日志空间。

[#1735](https://github.com/YanChao001/serial-workbench/pull/1735) [任务归属与停止](../../e2e/browser/trusted-script-tool.spec.ts)。按住 A 的停止按钮，让 A 结束并在同一会话启动 B。鼠标或空格松开后取消请求均为零，焦点在状态栏。再次确认只取消 B 一次。延迟停止授权并关闭重开工具，底栏保持「正在请求停止」，等待接纳后显示「已请求停止」，终态回执到达后才显示「已停止」。

从活动打开自己的任务，先聚焦返回值或按住停止，再撤回详情。焦点回到输出标题，旧输出移除，保留任务编号及返回入口，恢复时不取消。用一条活动任务和 127 条终态记录移出原详情，历史页不能展示或停止其他任务。其他客户端的脚本只保留活动摘要和限制说明。重读输出不重新执行脚本。

**重连与草稿。** 用 `pnpm test:ui e2e/browser/trusted-script-tool.spec.ts` 打开 Virtual Echo，编辑 TypeScript 并添加断点。确认期间将同一会话从第 1 代重开到第 2 代。旧确认关闭，不得提交。核对源码、语言、断点和未保存提示，取消关闭后重新确认。仅允许向第 2 代提交一次。运行与调试确认均须展示会话身份。[#1514](https://github.com/YanChao001/serial-workbench/pull/1514)

AUTO-01 软件验收通过。[`e5fb052e` 四目标预检](https://github.com/YanChao001/serial-workbench/actions/runs/50062971740)在 Windows、Linux、Intel Mac 和 Apple Silicon 上验证了 JS/TS 的日志、定时器、串口读写与任务回收。各目标的签名 Host 均只写一次 `00 FF`，取消和撤权后存活 worker 均为零。Lua 与 MicroPython 传感器包分别通过坏帧拒绝和双向转换，归档摘要与各自构建一致。外部语言调试归 AUTO-03，实机及发行安装另验。

### 按需脚本适配（M5）

[Lua](../../packages/plugin-sdk/examples/reference-lua-codec/sensor.lua) 与 [MicroPython](../../packages/plugin-sdk/examples/reference-python-codec/sensor.py) 提供同一种测试台传感器帧的离线适配。脚本固定在可选包内，复用[选帧与执行授权](./protocols.md#脚本帧编解码proto-06)。不从调用参数接收源码，不调用系统解释器。外部语言断点调试另验。

1. 在项目根目录运行 `pnpm plugin-sdk:fixture`。从 `.cache/plugin-sdk/examples/` 下的 `reference-lua-codec/` 或 `reference-python-codec/` 选择 `sensor.zip`。两者分别共用本语言默认示例的包 ID，使用独立测试配置，按归档摘要核对所选变体，确认执行信任后启用。
2. 用 Virtual Echo 发送 `A5 01 1E FB E4 0C A9`。在「协议分帧」按 7 字节定长扫描，选择该行解码。前两字节为帧头和版本，接着是小端有符号温度（0.01 °C）及小端无符号电压（mV），各占两字节。末字节为前六字节异或。ASCII 应显示 `-1250,3300`，即 −12.50 °C 和 3300 mV。修改末字节为 `A8` 时报告脚本错误并清除旧结果。
3. 反向测试使用新接收的 ASCII `-1250,3300`（不加行尾），按 10 字节扫描后编码，核对原始七字节。两个方向都只处理选中帧。解码输出全为可打印 ASCII 时并列显示文本与 HEX，「复制 HEX」仍复制原字节的十六进制表示。
4. `node --test scripts/lua-codec.test.mjs` 核对边界和错误样本，`pnpm test:ui e2e/browser/lua-codec.spec.ts --workers=1` 核对实际包内 worker 与工作台。隔离 Host 设置 `SWB_NODE_RUNTIME_TEST_ROOT` 后运行 `cargo test --locked -p serial-workbench-host --test client_parity native_node_dynamic_sensor_scripts -- --ignored --nocapture`，分别核对坏帧拒绝后继续解码和编码的回执。
5. 四目标 `worker-isolation` 预检按 `source.txt` 核对提交和平台。`scripts.log` 记录脚本回归，`trusted-script.log` 验证操作者、源码和会话绑定，`sensors.log` 须同时包含 Lua 和 MicroPython 的成功回执，归档摘要须与各自构建的 `sensor.zip` 一致。

### 内置 JS 与 TS

在本机工作台打开已授权的 Virtual Echo 会话，选「运行脚本」，粘贴 [SDK 示例](../../packages/plugin-sdk/README.md#本机用户脚本)。确认窗核对端口、主机、会话 ID、代次和语言，展开源码核对正文及摘要。协议独占期间关闭待确认窗口，释放后保留草稿。同一会话仍可写但修订号变化时，旧确认也应失效。修改一字后重新核对摘要，只有再次确认才能按新修订提交一次。普通配对客户端或未确认的通用动作请求应被拒绝。业务客户端没有当前精确会话读写权时，本机确认仍不能执行。

选择确认后从任务回执核对原始 `00 FF`、TX 操作 ID、日志及真实终态。从独立 Raw 连接对照 TX 回执和 RX。打开另一个会话后提交旧修订，检查拒绝且原会话无新增发送。运行带长延时的脚本，等 worker 已开始后请求停止，等真实退出后核对 `liveWorkers=0` 与零后续写入。撤权后按相同场景核对已有任务收回及后续调用被拒绝。宽窄窗分别验证关闭后草稿与任务归属、待确认的提示、焦点返回和不同会话的晚结果。

将 `SWB_NODE_RUNTIME_TEST_ROOT` 指向经过验证的发行资源目录，运行 `cargo test --locked -p serial-workbench-host --lib native_node_signed_user_script_ -- --ignored --nocapture --test-threads=1`。本地管道和回环 TCP 核对 `00 FF` 发送、`81` 应答和会话关闭，Unix 另含私有 PTY。Virtual Echo 用例断言相同请求键重放仍为原操作，持久输入仅保留源码摘要，取消和撤权均实际回收 worker，独立 Raw 没有后续写入，同时拒绝该 Raw 读取者取得脚本结果正文。

运行 `node --test scripts/trusted-script-worker.test.mjs scripts/node-backend-cancellation.test.mjs scripts/product-automation.test.mjs` 复查源码摘要、失败日志、worker 终态、任务 Raw 通道与归档。无头工作台复验使用 `pnpm test:ui e2e/browser/trusted-script-tool.spec.ts --workers=1`。Lua/Python 与外部适配器按 M5 的专用运行时另行验收。

### 停止与撤权（SEC-03）

本机脚本按操作系统用户权限运行。确认源码只允许提交该脚本，Host API 仍逐次核对设备权限。点「停止」后，由原 Host 连接按操作 ID 处理。延迟取消预检，关闭再打开工具，原任务仍显示运行中，停止按钮禁用。放行后只提交一次，先显示停止请求，再按真实终态更新。拒绝时保留该任务的错误并允许重试。更换 Host 连接不续发旧请求。

[四目标 Host 验证](https://github.com/YanChao001/serial-workbench/actions/runs/49972330386)覆盖脚本执行、调试、取消、撤权与 Node 退出。核对 `script_host` 的四个 worker 回收计数均为零，越权读取被拒绝。`native_node_restart_preserves_rust_raw_and_capture_continuity` 在旧进程退出、恢复前和新进程运行后核对同一会话的原始字节与录制。Windows 使用当前实现复验四阶段共 79 字节一致。面板重开由无头用例另验。SEC-03 软件验收通过，实机收发另验。

## 脚本编辑器（AUTO-02）

[#1916](https://github.com/YanChao001/serial-workbench/pull/1916) [原生检查](https://github.com/YanChao001/serial-workbench/actions/runs/52946392856)中 Windows 和 Linux 截图有行号和字节数却看不到源码，WebKit 的选区检查超时。[受控回归](../../e2e/browser/framing-tool.spec.ts)给启动样式加上桌面同类的 nonce 限制，复现行号挤出正文。编辑器沿用文档的样式 nonce，保持原策略。在 420 × 460 窗口插入编解码片段，选中示例必须可见，再替换成会话帧。展开源码核对摘要，运行后从主机详情核对会话与代次，结果应为通道 1、读数 2，无额外发送。[原生脚本场景](../../e2e/specs/script-codec.spec.mjs)在 [Linux](https://github.com/YanChao001/serial-workbench/actions/runs/52951654584/job/163946746980)、[Intel Mac](https://github.com/YanChao001/serial-workbench/actions/runs/52955338314/job/163961850747) 和 [Apple Silicon](https://github.com/YanChao001/serial-workbench/actions/runs/52968130210/job/163997201792) 分别通过。Windows 与 Linux 同批检查通过编解码后停在命令库导入，修复后[文件选择专项](https://github.com/YanChao001/serial-workbench/actions/runs/52954876541/job/163953243801)通过。

[#1850](https://github.com/YanChao001/serial-workbench/pull/1850) [受控选词与模板插入](../../e2e/browser/trusted-script-tool.spec.ts)。空稿选词时点「插入事件处理」曾让源码失焦，提示变为需要空稿。现按住事件或编解码片段入口后取消选词，面板和源码位置不变，松手不插入。再次用键盘插入，单次撤销还原空稿。另在日志片段入口按住并确认「中」，选区替换后撤销，输入「文」只替换原选区。宽窗按钮和窄窗菜单均无脚本执行或串口写入。系统输入法另验。

[#1833](https://github.com/YanChao001/serial-workbench/pull/1833) [源码、运行与调试](../../e2e/browser/trusted-script-tool.spec.ts)。受控浏览器中，1240 × 760 英文浅色和 420 × 530 中文深色的源码滚动区分别超过 400 和 200 像素。选词时只在编辑器显示临时拼写，字节数按确认稿统计。取消后可继续编辑，按住运行或调试、确认“中”再松手仍保持源码焦点，未打开复核。独立复核后仅提交一次对应源码，零串口写入。重连至代次 2 只带回已确认的源码和断点。另验长日志重读、选区和位置。系统输入法另验。

[#1807](https://github.com/YanChao001/serial-workbench/pull/1807) [运行与输出](../../e2e/browser/trusted-script-tool.spec.ts)在 480 × 560 核对确认窗默认收起源码和摘要，可按键展开本次确认的源码。任务结束后才读取结果。模拟首次读取失败，重读等待时选中第 129 行并移焦。128 条日志一次返回后，焦点、编辑区和外层滚动位置保持不变。从底栏定位输出，按 End 阅读日志末尾，核对返回值着色。回到编辑区输入只替换原选区。脚本只提交一次，未发送串口数据。375 × 420 下两项确认入口同排。

用 `pnpm test:ui e2e/browser/trusted-script-tool.spec.ts` 核对宽窗运行示例后首屏可见返回值。缩窄窗口，滚动源码、调用栈和输出时状态及操作栏应保持可见，滚至末尾后返回值不与按钮重叠。重新读取后焦点落在输出标题，发出停止请求后焦点留在状态文字。核对未增加脚本提交。[#1515](https://github.com/YanChao001/serial-workbench/pull/1515)

在无头或隔离本机工作台打开 Virtual Echo 和「运行脚本」。以宽窗检查片段与源码、行号与高亮、语法诊断和回执；在窄窗检查片段菜单、滚动边界和底部按钮。切换 JS/TS 后复查同一草稿。语法错误跳回具体行，修改后消失。输入 `serial.s` 后用补全选 `send`。Esc 先关闭补全，Tab 可走出源码区。插入片段和撤销都保留当前选区的编辑次序，操作前后核对 Host 无新增任务。

就地选择「确认并运行…」，返回编辑时核对焦点和原稿。确认后核对源码摘要、当前会话、输出、任务状态与实际停止。用活动回执复验已接纳任务在关窗后仍可查看，中文窄窗保持源码和输出从上到下排列。脚本日志按顺序编号，返回值单独显示。执行失败时保留此前日志，核对错误码和消息，不显示成功返回值。正式安装后按相同路径核对编辑器、随包许可和离线加载。

[重新读取输出](../../e2e/browser/trusted-script-tool.spec.ts)使用一次性读取失败夹具。已完成任务仍显示完成，点击「重新读取输出」只读取该任务的结果引用并校验摘要。日志与返回值恢复后，核对脚本提交仍为一次。切换结果或关窗后，旧读取不得覆盖当前输出。

无头路径使用 `pnpm test:ui e2e/browser/trusted-script-tool.spec.ts e2e/browser/loopback-tool.spec.ts --workers=1`。正式与预览构建的许可证使用 `node --test scripts/vite-license.test.mjs scripts/portable.test.mjs` 校验。真实会话、签名 Host、授权与 worker 回收复用 [AUTO-01 专项](#用户脚本运行auto-01)。

## 用户脚本调试（AUTO-03）

[#1903](https://github.com/YanChao001/serial-workbench/pull/1903) [暂停点交接](../../e2e/browser/trusted-script-tool.spec.ts)让受控调试器先返回第 4 行快照，再确认第 3 行的单步请求。等待期间按下继续、单步跳过或调用帧，等按钮恢复才松开，调试器只收到最初的单步进入。另验按住鼠标后用 Enter 单步进入、按住空格等回执。保留原控件焦点，独立再按一次只对新暂停点发出一次命令。

调试确认按[运行确认框](#用户脚本运行auto-01)同样复验。断点与源码在中间滚动，返回编辑和开始调试保留在底部。

[#1852](https://github.com/YanChao001/serial-workbench/pull/1852) [选词与断点定位](../../e2e/browser/trusted-script-tool.spec.ts)。脚本第 2 行选词时点第 1 行断点曾跳行，点行号会失焦，点语言框会展开列表。现分别按住三个入口，确认「中」后松手，再输入「文」，仅第 2 行注释变成「中文」。重新按回车可定位第 1 行，切到 TypeScript 后断点仍在，未运行脚本。受控 Chromium 验中英文，系统输入法另验。

[#1734](https://github.com/YanChao001/serial-workbench/pull/1734) [Node 断点](../../scripts/node-backend-cancellation.test.mjs)核对同前缀变量。完整名称恰好占 96 个 UTF-16 代码单元，值为 17。再加一个字符的变量值为 27，预览保留首尾，切分处不拆代理对。[调试界面](../../e2e/browser/trusted-script-tool.spec.ts)可查到两个值，勾选完整名称仅监视 17。粘贴含 `…` 的预览不提供精确监视。宽窗和 420 像素窄窗核对名称、值和提示。

[#1733](https://github.com/YanChao001/serial-workbench/pull/1733) [调试失效](../../e2e/browser/trusted-script-tool.spec.ts)分别在变量筛选期间撤权、挂起一次快照查询后拒绝继续命令。焦点落在状态，空格或回车未发出取消请求。Tab 仍可到停止，恢复后不抢焦点，旧快照不能带回变量。英文宽窗主动继续后，确认运行才聚焦停止。按住回车不取消，松开再按只取消一次。

[#1731](https://github.com/YanChao001/serial-workbench/pull/1731) [变量筛选](../../e2e/browser/trusted-script-tool.spec.ts)输入 `COUNT` 后，预输入拼音再取消。结果仍为 `1 / 1`，保留 `count` 的勾选状态与区分大小写的精确监视名称。确认新词才更新，未新增调试命令或发送。切换调用帧期间回到筛选框，新快照清空旧词并保留输入焦点。仍在调用栈时不抢焦点。

用 `pnpm test:ui e2e/browser/trusted-script-tool.spec.ts` 检查以下键盘路径。[#1516](https://github.com/YanChao001/serial-workbench/pull/1516)

- 用 Enter 设置、定位或移除断点，按住至焦点回到源码。原稿逐行不变，无运行提交。在源码内重新按住 Enter 应能连续换行。
- 切换调用帧后核对暂停行与变量来源。监视区和变量区按相同顺序展示类型和值。用空格取消监视后聚焦下一项，末行回到上一项，列表清空后回到筛选框。移除监视不发送调试指令。

**跨焦点按键。** 用 `pnpm test:ui e2e/browser/trusted-script-tool.spec.ts` 核对长按 Enter。打开运行确认框后焦点留在“返回编辑”，重复事件不能关闭或提交。单步请求未返回和下一次暂停后均不得重复执行。继续运行后焦点转到“停止”，松开前应保持运行且没有取消请求。再按一次 Enter 才能停止当前脚本，核对只发出一次取消请求。[#1513](https://github.com/YanChao001/serial-workbench/pull/1513)

[`9257f57f` 四目标隔离预检](https://github.com/YanChao001/serial-workbench/actions/runs/50119705270)已核对 TCP 暂停采集、Virtual Echo 和两种运行时归档往返。[`1c12bcd7` 四目标预检](https://github.com/YanChao001/serial-workbench/actions/runs/50125272995)复验上述路径以及 Lua 与 MicroPython 的传感器单步、变量和调用栈。结合 [IPC 四目标检查](https://github.com/YanChao001/serial-workbench/actions/runs/50071243520)的撤权后快照拒绝、后台相邻任务和浏览器操作，[AUTO-03](https://github.com/YanChao001/serial-workbench/pull/985)通过软件验收。外部语言使用 SDK 本地源码调试，实机链路归 AUTO-01。检查 `debug-tcp.log`。受控 TCP 对端先回复 `81`，TS 脚本停在第 3 行后再发 `A5`。另一业务身份从暂停后的游标读取新增 RX，复查暂停修订与行号不变。单步到第 4 行后取消，核对 worker 归零、连接关闭前对端未收到额外字节。Virtual Echo 另验撤权与历史回读。

重开运行中的脚本时先立即查询调试器。连续三次收到 `SCRIPT_DEBUG_UNAVAILABLE` 后，每 2 秒复查一次。有效快照或其他响应恢复 200 毫秒间隔，换任务立即重新查询，关闭后停止。用 `pnpm test src/features/workbench/script-debug-panel.test.tsx` 核对虚拟时钟下持续不可用的前 10 秒共 7 次查询，以及迟到快照、换任务和卸载。

[Lua 编解码离线调试](../../packages/plugin-sdk/README.md#lua-和-python-编解码)使用独立 worker。运行 `node --test scripts/debug-lua-codec.test.mjs scripts/lua-codec.test.mjs`，核对传感器断点、嵌套调用、单步、二进制变量预览、取消、超时和归档隔离。此入口供 SDK 开发者使用，不调试已安装的包。MicroPython 通过 `node --test scripts/debug-python-codec.test.mjs` 核对真实 WASM 异常栈、嵌套调用、加载失败和无效输出。传感器帧在第 25 行暂停，进入 `checksum` 第 6 行，核对两层参数与第 7 行累加器。退出到第 27 行，继续至第 28 行查看解包结果。取消不得产生解码结果，损坏帧仍报原稿第 26 行。

使用已授权的 Virtual Echo，在同一源码编辑器设定断点并显式调试。选择带类型声明和本地函数的 TS 示例。核对命中行与原稿一致，单步进入后选择调用者栈帧查看变量。状态区同时标明执行暂停行和变量所属调用行，重开工具后仍能区分。调用栈以 `aria-current="location"` 标记执行帧，`aria-pressed` 标记正在查看的帧。切换帧、继续或换代后重发旧指令，检查旧暂停不可修改。普通配对客户端和共享同一串口的其他业务身份不能读取或控制该调试会话。

暂停时在变量筛选框输入尚未出现的完整名称，勾选「按完整名称监视」。首尾空白会移除，名称区分大小写。即使当前帧没有变量也可预设。进入函数后核对同名变量自动显示，退出后缺失的值不再显示。勾选变量名后单步或切换调用帧，监视区只按名称精确匹配当前快照，不执行表达式。同名变量逐条显示，缺失时显示「当前快照中未返回」，不保留上次的值。监视仅在本次打开的调试任务中有效。核对撤权、切换任务后清空，勾选和取消不发送命令。

在变量区核对名称、类型与值预览。筛选只在当前帧已返回的变量名中匹配，忽略大小写和首尾空白。用 `pnpm test:ui e2e/browser/trusted-script-tool.spec.ts --workers=1` 核对双变量快照。输入值 `16` 时显示 0 / 2，输入 `Ex` 时只显示 `next`（number，16）。查看调用者时清空筛选，显示 `count`（14）。核对筛选不追加调试命令。当前 Node 调试器每帧最多返回 24 个变量，计数仅覆盖快照。

暂停期间由独立客户端验证串口流可读，由另一插件验证激活和查询可完成。先运行一次普通脚本，再重复调试，覆盖 Inspector 会话编号与实际线程 ID 分离。核对进程只使用内部 Inspector 会话。在发送语句前的断点请求取消或撤权，观察真实退出、`liveWorkers=0` 和独立 Raw 零新增写入。源码摘要、会话代次、后续输出与停止均保留实际操作归属。重开工具时只能恢复仍属于当前会话和身份的任务视图。

运行 `node --test scripts/node-backend-cancellation.test.mjs scripts/trusted-script-worker.test.mjs scripts/product-automation.test.mjs` 复查生产 Node 启动器、相邻任务、栈帧、取消和签名归档。在 `node-backend-cancellation.test.mjs` 中核对生产调试器从第 7 行进入 `compute`，查看调用者后拒绝旧版本，单步越过嵌套调用停在第 5 行，`count` 为 16。单步退出回到第 8 行，继续前脚本没有读取 Raw，继续后只读一次，取消路径不读取。固定原生运行时用 [AUTO-01 签名 Host 命令](#用户脚本运行auto-01) 复验普通脚本、实际暂停中独立业务身份读取 Raw、取消及撤权后的 worker 回收。运行 `cargo test --locked -p serial-workbench-host --lib queued_debug_snapshot_requires_its_business_actor_at_delivery`，核对已经排队的快照在业务撤权后返回拒绝。外部语言按 M5 对应运行时另验。

运行 `pnpm test:ui e2e/browser/trusted-script-tool.spec.ts e2e/browser/loopback-tool.spec.ts --workers=1`，保存英文宽窗及中文窄窗的无头画面。用回车或空格激活断点行号，核对光标移到对应行首、焦点返回源码且断点保留。单步进入第 4 行后定位第 3 行，执行位置仍是第 4 行，移除按钮禁用，不追加调试命令。聚焦断点旁的移除按钮后用空格移除，两个及以上可用回车「清除全部断点」。两种操作都应将焦点送回源码，保留文本和光标，不提交任务。重新设点后核对确切源码和断点确认、切换调用帧、源码定位、等待与焦点移交。窄窗重开后保持当前任务可停止，撤权或实际终态到达后丢弃迟到的变量和调用栈。

## 有序会话钩子

[#1885](https://github.com/YanChao001/serial-workbench/pull/1885) 在 [375 × 480 中英文窗口](../../e2e/browser/trusted-script-tool.spec.ts)填写 `18446744073709551615` 并按 End，首尾数字同时可读。英文标签原先挤掉首位，现在空间不足时标签独占一行。非空稿不能插入，空稿插入后核对源码内序号一致，单次撤销还原空稿，未提交运行。

[#1833](https://github.com/YanChao001/serial-workbench/pull/1833) [中英插入验证](../../e2e/browser/trusted-script-tool.spec.ts)。从序号 3 输入候选 8，按住插入、确认 7 后松手，仍停在 37。取消勾选发送再点击，生成从 37 开始的处理代码，焦点回到源码，单次撤销回到空稿，零运行。

在已授权会话打开「运行脚本 → 会话事件」，输入正整数起始事件序号，选择连接、接收、发送或断开，错误处理必选。插入仅限空稿，可以一次撤销。核对源码并确认运行后，模板只观察事件，最多记录 32 条详情。所选连接、接收和发送累计 32 次或事件流结束时返回统计。若只选错误和断开，可手动停止任务。日志随最终结果展示，按原操作标注主机、会话和代次。

用 `pnpm test:browser e2e/browser/trusted-script-tool.spec.ts` 核对中英文、无效序号、非空禁用、撤销与显式确认。[#1604](https://github.com/YanChao001/serial-workbench/pull/1604) [起始事件](../../e2e/browser/trusted-script-tool.spec.ts)粘贴分行的 3 和 7 时不再拼成 37，保留分隔并标出合法范围。`node --test scripts/node-backend-cancellation.test.mjs` 将两种编辑器模板送入受管 worker，核对打开、RX、TX 结算、缺口、后端故障和终态。另验回调内读取后停止、异常释放和取消。固定 Node 下运行 `cargo test --locked -p serial-workbench-host --lib native_node_signed_user_script_is_bound_to_operator_source_and_session -- --ignored --nocapture`，经已确认脚本核对 Virtual Echo 的打开代次、`00 FF` 回显和已接纳回执。

按[签名运行时](./extensions.md#签名运行时与-sdk)准备资源后，运行 `cargo test --locked -p serial-workbench-host --lib native_node_task_session_hooks_ -- --ignored --nocapture`。签名任务通过 Virtual Echo 核对原代次的打开、实际 RX、最终 TX 回执与关闭。首次收到 17 字节回显后主动停止，同一任务再次从序号 1 跟随，仅真实关闭触发一次断开。回调失败时单独核对任务仍运行且读取器名额已释放。运行 `cargo test --locked -p serial-workbench-host --test session_lifecycle --test stream_budget` 覆盖底层故障、未结算 TX、撤权重授与旧代次的收尾。 `node --test scripts/node-backend-cancellation.test.mjs` 复验迟到页、租约释放及缺口续读。另核对混合代次页整页拒绝、嵌套跟随返回 `HOST_BUSY`、旧回调停止请求失效、同页停止后不再交付以及缺口两侧的半帧不会拼接。
