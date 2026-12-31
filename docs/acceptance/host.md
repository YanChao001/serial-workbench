# Host 负载与契约验收

[专项验收目录](../acceptance.md) · [测试环境](../testing.md) · [需求账本](../feature-status.json)

[Host 软件场景](#host-软件验收) · [MCP 工具发现](#mcp-工具发现与调用fut-04) · [高吞吐短测](#受控高吞吐短测perf-01) · [解析器负载](#四目标签名解析器组合负载) · [背压与流控](#背压与流控perf-04) · [长稳证据](#长稳证据perf-08) · [Host 数据库提交中断恢复](#host-数据库提交中断恢复sess-06) · [M3 契约冻结](#m3-契约冻结)

## Host 软件验收

T01、T03、T04、T05、T06、T08 需要单独运行。用同一提交构建 Host、CLI、MCP 和测试程序，再运行下方脚本。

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

完整 JSON/断言名称由 [wrapper](../../scripts/test-host-scenarios.mjs) 和 [harness](../../crates/host/examples/software_scenarios.rs) 维护。样本须覆盖时长、单调时间与字节、相邻不超过 3 秒；RSS 为实际进程树，队列取 Host 指标，延迟取客户端单调时钟并按 nearest-rank 核对。11,520 B/s 是软件参考负载；记录实际目标、系统和程序哈希。

Node 组合负载在同一套六场景上复用 T06 的发生器、Raw 慢读者、控制遥测和录制。先运行 `pnpm plugin-sdk:fixture`，然后指定已校验资源目录及编译后的公开 SDK 示例。证据目录与基座运行分别提供。

```sh
node scripts/test-host-scenarios.mjs --harness <harness绝对路径> --output <新证据目录> --node-runtime <已准备的资源目录> --node-parser .cache/plugin-sdk/examples/t06-parser.js
```

发生器在录制、读者及签名解析任务就绪后启动。验收核对发生器、快速 Raw 读者、解析器、回放的字节与 SHA-256，以及派生页的全部偏移范围、慢读者过期和恢复。逐秒校验派生留存和读页占用、峰值与限额；读页排空后确认读页占用归零，历史峰值与留存样本仍可观测。Node 运行在独立私有 Host，并由实际 CLI 停止该 Host，再确认 Node 进程退出。组合 RSS 采集 Host、验收客户端及实际 Node owner，辅助进程另行取证。原始包、派生样本、逐秒控制及队列遥测、录制和退出证据随报告留存。

Ubuntu 手动 CI 在联网安装/构建后运行 `scripts/test-host-offline.mjs`，以独立 network namespace、原 runner UID/GID 执行同一六场景。前后核对命名空间、仅未启用 lo、无 IP/双栈路由及父环境不变，并从外部上传原始证据。失败不回退联网；本地单元测试只验证接线。

### MCP 工具发现与调用（FUT-04）

运行 `cargo test --locked -p serial-workbench-mcp --test stdio_roundtrip`。官方 Rust SDK 通过 stdio 启动 MCP，临时 Host 只提供 Virtual Echo。两种客户端生命周期都要收到本身份的授权变化通知。完整授权时必须实际翻页，逐页核对工具名唯一、输入输出 schema 和游标。授权及撤权后分别与同一身份的 `catalog.list`（每页 75 项）对照全部动作与顺序。撤权后旧游标应返回 `CATALOG_CHANGED`，重新发现时发送工具消失。

[Apple Silicon 冷启动失败](https://github.com/YanChao001/serial-workbench/actions/runs/49701768160/job/153103646056)发生在首次目录查询，随包动作登记期间返回 `CATALOG_CHANGED`。用 `first_page_restarts_only_for_transient_catalog_changes` 核对短暂变化恢复、连续变化达到上限、权限拒绝和关闭时立即返回。固定 Node 环境下，使用新临时配置运行 `native_node_mcp_protocol_draft_roundtrip`，验证初始化、工具发现、调用与结果读取。旧游标失效用例保留。

另验只读拒绝、授权收发与回执、显式取消部分配置后的回读和发送限制。取消等待不代表设备操作已停止。[已有 CI](https://github.com/YanChao001/serial-workbench/actions/runs/49662939135/job/152970219915) 覆盖内置工具 schema 解析及 Node 动态命令、查询和撤权。第三方产品客户端兼容性留在 M3 契约冻结前核对，正文访问范围按 SEC-12 单验。

#### Agent 默认只读与正文授权（SEC-12）

在上述 stdio 专项的 `sdk_stdio_virtual_open_tx_raw_read_receipt_and_close` 中，保留设备操作权并撤回 Host 范围的读取权。发送接纳后，`stream.read` 应不可见，`operation.input` 和 `operation.get` 应拒绝读取。仅给当前会话授予读取权，核对原操作回执与 TX 字节。撤权后用原参数复查三处拒绝，仍可关闭会话。重新授予读取权并重启 Host，按原操作 ID 取回相同回执。

另运行同组的 `sdk_stdio_file_content_is_scoped_and_rechecked_on_the_same_connection`。本地用户登记两份临时文件，MCP 默认只能查看元数据。只授权 A 时读取 A 的第一页，读取 B 应被拒绝。再授予 B 并撤销 A，沿用原连接和 A 的下一页偏移量应被拒绝，错误中不含文件名、正文或定位信息。A 的元数据和 B 的正文仍可读。

[Host 与三端 CI](https://github.com/YanChao001/serial-workbench/actions/runs/49662939135/job/152970219915) 补齐以下交付时检查。复验时按用例名核对实际结果。

- `terminal_client_parity` 核对桌面、CLI 与 MCP 收到相同字节，撤销 MCP 的原始流与录制授权后复核其他身份。日志扫描中撤权不返回正文，脱敏大记录引用只提供变换后的字节，撤权后停止交付（`capture_tail_revoked_during_scan_returns_no_content`、`redacted_large_record_reference_serves_only_transformed_bytes_until_revoked`）。
- `queued_debug_snapshot_requires_its_business_actor_at_delivery`、`queued_sensitive_event_is_denied_after_revoke_before_delivery` 和 `queued_delta_cannot_revive_after_revoke_and_reauthorize_before_writer_runs` 覆盖快照、事件和增量。重新授权不能恢复旧队列。
- `file_read_reply_stops_writing_sensitive_bytes_after_revocation` 检查在途文件回复，`operation_metadata_uses_tx_backend_failure_code_without_revealing_content` 检查操作摘要仅披露允许的错误码。

#### 日志诊断（FUT-02）

[#1696](https://github.com/YanChao001/serial-workbench/pull/1696) 用 `pnpm test:ui e2e/browser/capture-tail.spec.ts --grep "recording diagnosis retains|log diagnosis" --workers=2` 核对录制样本。

- 中英文大字号输入保留 4097 个 UTF-16 代码单元并显示上限，缩至 4096 可核对。JSON 语法错误和本地引用不符均不发起重读。核对时标明等待，焦点留在按钮，重复按键只读一次。390 × 360 下用 Shift+Tab 聚焦正文，按 End 检查最后一步。
- 工作区未固定版本时按已读版本重查。错版回执允许按原样本重试，指纹变化撤下建议。挂起回复后关闭再打开，旧结果不得填回新窗口。脱敏样本在撤权后不得重现。

- [MCP stdio](../../crates/mcp/tests/stdio_roundtrip.rs) 在虚拟会话读取已发送的 Hello，按 TX 事件序号提交建议，核对回执、原作者和正文。撤销正文权限后再读批注，工具不可用且不附带数据。Host [事件留存测试](../../crates/host/src/stream/mod.rs) 覆盖过期、未来序号、代次变化和容量淘汰。
- [#1697](https://github.com/YanChao001/serial-workbench/pull/1697) 运行 `pnpm test:ui e2e/browser/receive-context.spec.ts --grep "diagnos"`。400 × 520 中英界面按住回车只读一次，等待时焦点保留。用同一作者的两条不同原因核对顺序，按键查看和收起 RX 样本，核对不可用、普通文本回退、定位、撤权和零发送。验证步骤只作文字展示。
- [组件回归](../../src/features/workbench/log-diagnoses.test.tsx) 用 TX 样本核对历史窗口前移。原事件仍在时随它移动，淘汰时撤下预览，换代后同序号不可替代。读权限被拒后清空旧内容，关闭取消等待读取。
- 已停止的录制使用 `sdk_stdio_file_content_is_scoped_and_rechecked_on_the_same_connection`，真实写入两条 RX，限读末条，核对授权前后、源指纹、记录序号和字节。另用 [Host 尾部测试](../../crates/host/tests/support/capture_tail.rs) 验证脱敏大记录只提供变换后的内容及撤权。
- [录制界面](../../e2e/browser/capture-tail.spec.ts) 独立核对原始与脱敏样本。缺版本、错录制、错模式、越界、缺口、结算、仅有引用、指纹变化或附带动作均不得展示为已核对建议。撤权时关闭弹窗，晚结果不回填。640 × 600 下核对横向溢出、Escape 回焦、零发送。
- [实时会话](../development.md#从-mcp-诊断实时日志)和[录制诊断](../development.md#从-mcp-诊断已停止的录制)均通过软件验收。测试使用固定建议，不评估外部模型的判断准确性。

#### 外部协议草案（FUT-01）

按[调用示例](../development.md#从-mcp-预览协议草案)检查声明式草案。使用固定 Node 和 Virtual Echo，`SWB_NODE_RUNTIME_TEST_ROOT` 指向含 `runtime/` 的已验证运行时目录。

- `cargo test --locked -p serial-workbench-mcp --test stdio_roundtrip native_node_mcp_protocol_draft_roundtrip -- --ignored` 用官方 SDK 发现随包工具，提交两字节样本，核对已完成操作的 `operation.input` 返回对应定义、格式和样本。
- Host 的 `native_node_bundled_protocol_registers_on_first_start_and_restart` 覆盖 JSON、YAML、无效定义报告、无权读取及原插件结果。工作台组件测试核对同一会话跨代、运行中转为成功、重复投影、晚结果、用户编辑和采纳前撤权。
- [#1913](https://github.com/YanChao001/serial-workbench/pull/1913) [从活动定位外部草案](../../e2e/browser/protocol-draft.spec.ts)，先核对 `00 2A` 和 `rpm` 读数 42。420 像素中文深色、620 像素英文浅色下键盘展开定义，检查 JSON 键、数字、字符串的实际颜色及原文换行。收起后采纳，核对两次读取、编辑器原文与焦点、零发送。[组件测试](../../src/features/workbench/protocol-field-preview.test.tsx)另验 YAML 缩进、过期结果及撤权。浏览器使用受控回执，真实 MCP 与 Node 由上两项验证。

### 受控高吞吐短测（PERF-01）

在根目录运行 `cargo test --locked -p serial-workbench-host --test device_runtime_host paired_browser_reconnect::controlled_capture_rate::records_and_reads_three_payload_rates -- --exact --ignored --nocapture --test-threads=1`。只需本机临时目录和内存对端，无需物理串口、浏览器或签名包。[短测实现](../../crates/host/tests/support/controlled_capture_rate.rs)复用受控设备、IPC 和[录制读回](../../crates/host/tests/support/paired_browser_recording.rs)。

按 8N1 每字节 10 位换算目标负载。独立线程以单调时钟每 10 毫秒送一批递增的 64 位大端序号，每档 1,000 批。检查 `controlled_capture_rate` 收据里的供数耗时、最大迟到、满槽次数、控制查询及停止时点。`actualBytesPerSecond` 按输入字节与实际供数时长计算。`cadenceMet` 要求未遇满槽且最大迟到小于一个供数周期。满槽只重试到下一供数时点，持续占满即报未交付的批次。数据完整和按时供数分别判断。Raw 分页核对事件顺序、偏移和逐字节内容。停止操作与录制任务均结算后，独立验证封存、回放和摘要，并对照 `afterRelease` 检查读者及录制队列占用回到基线。

**三路序号核对。** 分别检查发生器的 `sourceSequence`、实时接收的 `rawSequence` 和独立封存回放的 `recording.sequence`。序号从 0 开始，跨读取边界拼齐 8 字节。缺失按预期范围内未出现的序号数计，重复按同一合法序号多出现的次数计。首次出现的合法序号小于此前最大值记一次乱序，越界序号和末尾不足 8 字节的残片另计。五项都为 0 才有 `intact=true`。等长内容异常先输出首个不同字节的零基偏移 `firstMismatchByte` 和封存统计，再判定失败。缺口、超时或封存不完整仍按原规则失败，缺少收据时不推定为零。

**Windows x64 复验（2026-12-23，`b5842a8f`）。** 同一构建连跑三轮，每轮按 3、6、12 Mbps 各供数 10 秒。九组共 6,300 万字节，三路序号异常均为零，独立重算的输入摘要与三路一致。各组写入、刷新、同步、验证水位均为 1,000，释放后读者与录制队列占用归零。

| 轮次 | 3 Mbps 最大入队迟到 |   6 Mbps |   12 Mbps | 节拍   |
| ---- | ------------------: | -------: | --------: | ------ |
| 1    |            1.436 ms | 1.873 ms |  3.780 ms | 通过   |
| 2    |           16.082 ms | 2.404 ms | 11.691 ms | 未通过 |
| 3    |            3.718 ms | 2.703 ms |  2.911 ms | 通过   |

本机第二轮 3、12 Mbps 供数线程分别晚醒 16.073、11.685 ms。九组均无满槽。

**隔离复验。** 在[运行时预检](../testing.md#运行时预检)选 `capture-rate` 和目标平台。各平台独立编译，在同一运行器串行执行三轮。查 `runtime-preflight-<目标>` 产物的 `capture-rate/source.txt` 和 `round-1.log` 至 `round-3.log`。每轮三档必须各有一份 `controlled_capture_rate`，三路序号完整、摘要一致、释放回到基线，且每组 `cadenceMet=true`。任何一轮失败均保留日志并判该平台失败。任务未启动、取消或缺收据均不算通过。

[Windows x64](https://github.com/YanChao001/serial-workbench/actions/runs/51159884082/job/158002294657) 和 [Linux x64](https://github.com/YanChao001/serial-workbench/actions/runs/51159884082/job/158002294591) 在 `4925a5f6` 各通过九组，最大入队迟到分别为 1.302、1.357 ms。每平台 6,300 万字节，三路摘要与独立生成的序号流一致，零满槽。

[Intel Mac 首测](https://github.com/YanChao001/serial-workbench/actions/runs/51159884082/job/158002294614)和[复验](https://github.com/YanChao001/serial-workbench/actions/runs/51163004996/job/158013158382)均在供数线程晚醒后因队列中上一批数据尚未取走而中断。[Apple Silicon 补跑](https://github.com/YanChao001/serial-workbench/actions/runs/51200378407/job/158198529242)已执行三轮九组。每组中断前，上一批的唤醒延迟为 15.455–40.570 ms，均超过 10 ms 上限。两种 Mac 均未取得完整收据，无法据此判断 Host 是否丢数。[Intel Mac 独立供数实验](https://github.com/YanChao001/serial-workbench/actions/runs/51289008491/job/158435365467)改为按单调时钟主动等待，仍只有一组通过，第二组数据完整但最大入队迟到 18.286 ms，其余七组超出满槽重试时间。对应的 [Apple Silicon 作业](https://github.com/YanChao001/serial-workbench/actions/runs/51289000402)在开始测试前取消，无收据。

**复验条件。** 不保留占用一核的实验代码。两种 Mac 转到专用环境，先确认对端能按固定起点每 10 ms 投递一批，再按原预算核验九组。仍要同时检查三路序号、摘要、满槽和回收。供数迟到单独记录，不作为 Host 丢数的证据。

实机逐档固定适配器、发生器、流控和持续时间，核对对端、接收、录制的缺失、重复和乱序。慢读者、Node 组合负载和长稳分别验收。

**失败定位。** 任一档超时、断言失败或未达节拍，整轮失败。先查 `controlled_source_rate`，再查 `controlled_capture_rate` 的封存与释放结果。

- **供数与接收。** `maxWakeLateUs` 记录最晚醒来时间相对计划的偏差。`peerRead` 统计接收批次、顺序与最大返回迟到 `maxTakeLateUs`。入队发生在 `try_send` 调用期间，读者可能先返回。`maxDelayLowerUs` 和 `maxDelayUpperUs` 给出入队到接收返回的最长时延范围。
- **满槽。** `firstFullSlot` 记录距上次入队的间隔和重试时间。`previous.read.beginVsSend` 标出上一批开始读取与发送调用的先后。读者已在等待也可能未及时返回，单凭满槽无法判断磁盘是否变慢。
- **录制。** [写入水位](../../crates/host/tests/support/paired_browser_recording.rs)的 `lastWriteWaitUs` 含查询与轮询间隔。`writeWait` 记录首次水位、首笔与最慢查询耗时和查询次数。提前结束时保存四项水位、存储停止原因、录制队列峰值和操作错误。

**历史异常。** 早期曾出现满槽超时、写入落后数秒，以及 12 Mbps 收齐原始字节但录制在第 629 批后因 `READER_OVERFLOW` 停止。[合并已到达的两批 RX](https://github.com/YanChao001/serial-workbench/pull/452)后九组封存完整，仍有一次 3 Mbps 晚醒 15.287 ms。[三路序号核对](https://github.com/YanChao001/serial-workbench/pull/1107)已覆盖正常读回。详见[历次短测记录](https://github.com/YanChao001/serial-workbench/blob/b5842a8ff86a3aa26ccd1da9bc6e014d66eb6a7d/docs/acceptance/host.md#受控高吞吐短测perf-01)。

### 四目标签名解析器组合负载

在[手动 CI](../../.github/workflows/ci.yml)设置 `runtime_preflight=true`、`runtime_preflight_suite=host-signed-t06` 和 `runtime_preflight_target=all`。每个目标从同一候选构建 Host、CLI、MCP 和 `software_scenarios`，用 `pnpm plugin-sdk:fixture` 准备解析器。六个场景使用同一组构建产物。T06 在固定 Node 上运行签名解析器并持续 600 秒。Linux 在断网命名空间经 `scripts/test-host-offline.mjs` 执行，Windows 和两种 macOS 架构经 `scripts/test-host-scenarios.mjs` 执行。

从 `host-signed-t06-<target>-attempt-<n>` 核对候选提交、目标架构、程序与解析器摘要和固定 Node 的清单摘要。逐目标检查发生器、快速 Raw、解析器和录制的字节与摘要一致。慢 Raw 读者报告缺口，派生读者从过期游标恢复，全部派生样本可读回，排空后的读页占用归零。控制延迟、队列峰值和实际进程树 RSS 应有连续样本，所有自有进程均须退出。Linux 在 `offline/` 下另有隔离前后的网络观察和运行收据。归档只收录合成场景证据，Linux 隔离目录中的临时文件、主目录和私有 profile 留在运行器。图表可见帧率、物理高波特率和发行长稳仍走各自验收。

候选 `d4e6698efbced0e9f7034802c6e771e148490b87` 在四个原生目标均通过六场景和 18 项断言。独立复核校验签名包内的解析器、逐条读回封存录制，并核对发生器、快速 Raw 读者、解析器及录制的字节与摘要。各平台收到 59 或 60 处慢读者缺口，派生游标恢复后读回全部样本，读页占用排空至零。每个平台记录 602 个遥测样本，13 个自有进程与独立统计的 Node 解析器进程均已退出。 [同候选四目标作业](https://github.com/YanChao001/serial-workbench/actions/runs/48953856061)

| 目标                | 负载时长（秒） |  接收字节 | 派生样本 | 控制往返 P95（毫秒） | 原始归档                                                                                              |
| ------------------- | -------------: | --------: | -------: | -------------------: | ----------------------------------------------------------------------------------------------------- |
| Windows x64         |        600.060 | 6,911,400 |      598 |                5.855 | [收据](https://github.com/YanChao001/serial-workbench/actions/runs/48953856061/artifacts/16607958631) |
| Ubuntu x64          |        600.053 | 6,911,302 |      599 |                2.236 | [收据](https://github.com/YanChao001/serial-workbench/actions/runs/48953856061/artifacts/16609095531) |
| macOS Apple Silicon |        600.070 | 6,909,481 |      542 |                4.300 | [收据](https://github.com/YanChao001/serial-workbench/actions/runs/48953856061/artifacts/16608823680) |
| macOS Intel         |        600.187 | 6,911,257 |      549 |                5.929 | [收据](https://github.com/YanChao001/serial-workbench/actions/runs/48953856061/artifacts/16609777119) |

Ubuntu 单独核对网络命名空间在负载前后保持隔离。运行身份为同一普通用户，只有关闭的回环接口，没有能对外通信的地址和路由。各归档仅包含候选收据和合成场景证据。

### 有界原始数据留存（PERF-03）

用 `cargo test --locked -p serial-workbench-host --test stream_budget -- --test-threads=1` 复验[原始数据留存](../../crates/host/tests/stream_budget.rs)。单源 48 KiB，分别写入四块带不同标记的 16 KiB 数据。拉取第 2 条或从游标 1 订阅均返回 `CURSOR_EXPIRED`，最早可恢复游标为 2，失败后读者预算归零。拉取从第 3 条开始，订阅从游标 2 之后开始。两路都应按序取得第 3、4 条及字节区间 `[32768, 65536)`，无重复或额外缺口。

[读页和派生来源校验](../../crates/host/src/stream/ring.rs)从留存链表较近的一端查找，尾端取得的页恢复正序。拉取只克隆事件引用，派生校验借用事件。已追平的订阅跳过历史扫描，有积压时仍按序逐项入队。Windows x64 调试构建留存 6,000 条单字节记录，每轮拉取末条 500 次。各六轮中位数从 440 ms 到 509 ms，包含授权与编码。尾页定位少遍历 5,999 条，尚未测得端到端提速。继续核对并发采集时的源锁占用与复制开销。

**工作台续订。** 订阅接纳前返回 `CURSOR_EXPIRED` 时，[读者](../../src/lib/host-session-readers.ts)只接受同一来源向前移动的留存边界。重新查询当前游标，复核权限、连接代次、会话和范围。成功打开或收到首批有效数据时，补记一次从上次提交位置加一到最早游标加一的左闭右开事件缺口，不推算字节。与授权恢复共用三次重试上限。

[单测](../../src/lib/host-reader.test.ts)覆盖首批先到、撤权、过期信息异常及边界持续前移。[无头浏览器](../../e2e/browser/receive-history.spec.ts)在订阅前淘汰前十条，核对仅显示一个 `reader_overflow [1, 11)`、第 11 条正文可读且只有一个活动订阅。

**PERF-10 软件验收通过。** [运行状态与排障](./display.md)核对 `host.metrics` 的队列用量和峰值、Raw 读者与来源字节范围，以及分帧结果和 Modbus 从站丢弃统计。[录制失败](./logging.md)用操作查询与独立扫描核对写盘失败、已同步和可恢复前缀。[图表降采样](./charts.md#字段折线降采样viz-02)以回放中的 46 个有效点绘制 32 点，压缩前后均只缺 1 / 47，CSV 保留有效原始记录。以上按不同层分别判定，实机与长稳另验。

**队列水位（PERF-10）。** 原始源、读者与录制队列共用[字节预算](../../crates/host/src/stream/ring.rs)。每次接纳按原子加账时的实际占用更新峰值。采样若先看到已加账的占用，也将它计入峰值。每个 Host 实例内，当前占用 ≤ 历史峰值 ≤ 限额。归还额度不会清除峰值，新 Host 独立计量。录制队列包括读者和写入预留，单录制上限 16 MiB，Host 合计 64 MiB；队列额度与进程 RSS 分开看。

Windows 用 `cargo test --locked -p serial-workbench-host --lib redacted_slow_writer_stops_on_backpressure_and_recovers_only_admitted_prefix -- --nocapture` 对照内部计量与 `host.metrics`。本次慢盘溢出时占用与峰值均为 16,738,388 字节，结束后占用归零，峰值不变。同进程另一个 Host 的占用和峰值均为零。该值随调度变化，复验按读数关系判断。

[持续接收回执](../../scripts/ci-receive.mjs)逐项核对开始前、仅录制、浏览器并行、停止录制及浏览器退出五个阶段。完整录制 192 条，队列峰值 4,415,608 字节。中途停止封存 99 条，浏览器并行时占用 4,403,292 字节，峰值 4,418,360 字节。两组停录后队列均回到基线，浏览器退出后读者额度归还。[440 像素工作台](../../e2e/browser/m1b-observability.spec.ts)回放中途停录样本，核对 4.40 MB、峰值 4.42 MB 和精确字节数，实例不匹配时清除旧值。

**短留存下的缺口诊断（PERF-10）。** 当前订阅分别保留最近一次读者缺口和源缺口的摘要，不计入正文条数。读者缺口显示缺失事件范围及接续序号，源缺口显示报告事件序号、原因和已确认的方向、字节数、字节区间。范围不明时显示未知。清空队列或脱敏也会产生源缺口，不能据此判断接收丢包。诊断面板只在当前订阅有效、Host 和会话代次相符时显示。缺口行被裁剪后，不回填历史、检索或导出。撤权后隐藏摘要。同一会话重新订阅时，历史与已处理游标可接续，最近缺口摘要随旧订阅结束。新订阅只显示自己收到的缺口或接续游标过期时已确认的缺口。

[短留存回归](../../e2e/browser/receive-history.spec.ts)先报告 RX 缺口 `[0, 37)`，再收到正常数据。仅保留后一条时两项留存计数均为 0，排障仍显示采集端丢失 37 字节。重新订阅后清除摘要，已收到的正文继续可读。

[读者测试](../../src/lib/host-reader.test.ts)把留存上限设为 1，订阅确认前收到第 5 条，显示和原始列表均仅保留该条。核对 `[1, 5)` 摘要与撤权清除。[浏览器测试](../../e2e/browser/receive-history.spec.ts)先收到第 11 条，再将上限改为 1，打开故障排查。当前留存的读者与来源缺口计数均为 0，最近读者缺口仍为 `[1, 11)`，下一事件序号为 11。模拟权限刷新并确认订阅已更换。原始正文仍在，新订阅接收下一条后也不再显示旧摘要。将上限改为 10 时，读者测试还要核对历史缺口行仍在，仅计入留存统计。

**解析任务摘要（PERF-10）。** 在「故障排查 → 丢数据」分别核对[最近一次分帧页](./protocols.md#通用分帧proto-01)的请求范围、帧数和未成帧字节，以及[最近一次在线 Modbus 从站任务](./protocols.md#modbus-从站模拟proto-17proto-20)的丢弃帧、其中校验失败数和停止时的残帧。未成帧或丢弃可与原始流零缺口同时出现。只替换对应工具最近已核验的摘要，失败、取消和离线模拟不覆盖；无结果时不填零。诊断不保留帧正文、模型或原始回执，不发起扫描或写入。

摘要限当前工作区视图、Host 连接、会话代次、配置修订和接收订阅。切换来源、清屏、撤权或对应动作不可用后清除；重新授权不接纳旧回调。用[诊断组件测试](../../src/features/workbench/diagnostic-panel.test.tsx)核对晚结果和中英文，用[浏览器测试](../../e2e/browser/framing-tool.spec.ts)核对窄窗、重复扫描、从站取消及撤权。

**留存缺口字节数（PERF-10）。** [故障排查](../../src/features/workbench/diagnostic-panel.tsx)按当前会话代次筛选，选择“丢数据”后分别统计读取和来源缺口。每类按 RX、TX 对已知半开区间[求并集](../../src/features/workbench/gap-bytes.ts)，不同类别不相加。读者缺口的空范围数组表示已知零字节，省略表示未知。部分未知时列出已知范围总量并提示有未计部分。历史裁剪后，最近缺口摘要不参与合计。事件序号、线路丢包与解析帧数不能互相换算。

**双读者反复追赶。** 用 `cargo test --locked -p serial-workbench-host --test device_runtime_host paused_reader_recovers_after_repeated_source_eviction -- --ignored --nocapture --test-threads=1` 运行[受控 Host IPC 场景](../../crates/host/tests/support/controlled_retention.rs)。每轮供入 1,500 批，每批 12,000 字节。快路连续拉取，慢路等供数结束后才拉取。原起点和返回边界之前的最后一条都须报告过期。用快路记录的 RX 事件号与字节末端确定恢复位置，从 `oldestCursor.position + 1` 读到当前末尾。配置事件占序号，不能直接用序号换算字节。

Windows x64 调试构建，默认单源 16 MiB。下表 RSS 为每轮追平时 Host 与夹具所在测试进程的工作集，包含复用的 18,036,000 字节输入。控制查询 P95 按轮统计。

| 累计接收字节 | 慢路恢复字节位置 | 本轮补读字节 | RSS（MiB） | 控制 P95（ms） |
| -----------: | ---------------: | -----------: | ---------: | -------------: |
|   18,000,000 |        3,456,000 |   14,544,000 |      82.90 |         15.506 |
|   36,000,000 |       21,468,000 |   14,532,000 |      83.07 |         18.975 |
|   54,000,000 |       39,468,000 |   14,532,000 |      84.00 |         14.961 |
|   72,000,000 |       57,468,000 |   14,532,000 |      84.22 |         12.739 |

四轮追平共 91.6 秒。源预算峰值 16,777,216 字节，首末样本 RSS 相差 1.32 MiB。快路逐字节通过，独立回放与输入 SHA-256 一致，四项水位均为 6,000，零发送。读者和录制队列归零。该时段不推断长期内存趋势。

同负载复测时，两路均追平，但录制队列预算峰值达到 16,658,432 字节，录制以 `CAPTURE_IO_FAILED` 停止。写入、刷新和同步各 956 批，验证为 0。原样重跑追平用时 89.8 秒，队列峰值 5,469,324 字节，四项水位均为 6,000，回放摘要一致。队列归零仅表明预算已释放。持续录制吞吐仍待核对，复现时按下述记录定位。

供数期间每秒输出 `raw_retention_progress`。用查询起止时间对齐已送入对端的批数、Host 录制队列占用和写入、刷新、同步、验证水位。供数计数不代表 Host 已接收，两个查询也不保证同一时刻返回。终态失败时查看[队列拒绝原因](../contracts/stream-and-operations-v0.md)与预算快照。分别核对读者追平和录制封存，不能用排空后的写入总数反推积压起点。

Windows x64 带采样复验共 92 次查询，四轮追平耗时 97.329 秒。采样时供数与写入的最大差值为 9 批，写入与同步最大相差 64 批，队列峰值 5,204,916 字节。封存后四项水位均为 6,000，独立回放摘要与输入一致。本轮未复现预算耗尽，原失败原因仍待复现。

**四目标复验。** [首轮](https://github.com/YanChao001/serial-workbench/actions/runs/49251191052)（`e451e447`）的 Windows、Ubuntu 和 Apple Silicon 通过。Intel Mac 四轮均追平，停录与录制任务未在共用的 8 秒内同时返回终态。常规归档上传时域名解析失败，保留[失败现场](https://github.com/YanChao001/serial-workbench/actions/runs/49251191052/artifacts/16734053028)。

[复验](https://github.com/YanChao001/serial-workbench/actions/runs/49252676392)（`44d2ed5d`）将停止接纳与终态分开记录。停止接纳仍限 8 秒，仅 72 MB 场景允许从发起停录算起 60 秒内取得两笔成功终态。独立回放、摘要和资源归还另行核对。时间限制用于测试判定，未修改产品超时。Intel Mac 在 12.503 ms 接纳，最后一笔终态在 14.884 秒返回。Windows 在供数 66 到 194 批之间，写入与刷新停在 65，同步停在 1。单录制预算仅余 34,328 字节，申请 75,720 字节失败，排空后写入 228 批。不能据此推定之前 956 批那轮的具体阻塞位置。

[第三轮](https://github.com/YanChao001/serial-workbench/actions/runs/49255172572)（`60245d79`）按[单写线程预留](../contracts/capture-container-v0.md)计费。四目标各通过 33 项流预算、2 项[阻塞写入](../../crates/host/tests/capture_integrity.rs)和 1 项 72 MB 负载。写线程阻塞 180 批后释放，全部写入且可验证。持续至 400 批触发限额，快读者仍能接收。每批 16 KiB。

四轮追平时间不含封存与回放。控制查询取四轮 P95 最大值，RSS 为第一、四轮追平时的工作集。停止接纳和两笔终态中较晚的一笔都从发起停录开始计时。

| 目标                | 追平（秒） | 控制 P95（ms） |      RSS（MiB） | 队列峰值（字节） | 接纳（ms） | 终态（秒） |
| ------------------- | ---------: | -------------: | --------------: | ---------------: | ---------: | ---------: |
| macOS Apple Silicon |     81.000 |          6.898 |   88.52 → 91.48 |        4,599,924 |      8.933 |      7.976 |
| macOS Intel         |     84.675 |         17.290 |   79.16 → 83.06 |        5,134,560 |      9.923 |     12.632 |
| Windows x64         |    100.181 |          4.020 |   79.09 → 80.50 |        4,565,792 |     49.053 |      4.298 |
| Ubuntu x64          |     74.403 |          4.320 | 116.50 → 117.01 |        8,194,552 |      5.872 |      6.595 |

四目标均确认快路 72,000,000 字节，慢路分四轮从留存边界恢复。录制四项水位均为 6,000，独立回放 SHA-256 与输入一致，读者与录制队列归零。持续超出写盘能力仍会停止录制。该场景不代表特定线路速率或长稳通过。

**正文复制边界。** [指针核对](../../crates/host/src/stream/reader.rs)用 12,000 字节的 RX 块验证入环、分页取引用、订阅与录制排队共享同一底层分配，以上交接新增原始正文副本均为 0。另验已编码正文进入录制队列时沿用原地址。四轮快慢两路收到的 Base64 正文分别为 96,000,000 和 77,520,000 字节，解码后为 72,000,000 和 58,140,000 字节。这些是传输与解码量，未统计系统管道、JSON 和驱动内部的临时复制。

**原始事件编码。** 分页与订阅先计量空正文的 JSON 和 Base64 准确长度，确认本次可以交付后才填入编码结果。用 `raw_pages_fit_exact_json_bytes_across_padding_and_tx_receipts` 核对空消息、三种填充、转义元数据、发送意图与回执及无正文的控制事件。各页预算取真实序列化长度及少一个字节，订阅按实际批次长度核对累计确认量。

Windows x64 调试构建与 `e5e9b1bd` 对照。每页上限 64 KiB，各测 121 次，去掉首轮。取两条 16 KiB 事件时，编码及计量中位数从 1.624 降至 0.431 ms，整页从 2.649 降至 1.260 ms。取 88 条 256 字节分片时，整页从 2.761 降至 2.227 ms。单字节尾页从 0.859 到 0.912 ms，锁内取引用约 2 微秒，读前、交付前两次授权复核各约 0.4 ms。以上为预填充后的本地读取，未覆盖并发写入。

**Node 回收期间的采集。** 用项目固定版本 Node 运行 `cargo test --locked -p serial-workbench-host --test device_runtime_host raw_progress_during_node_gc -- --ignored --test-threads=1 --nocapture`。[内存对端](../../crates/host/tests/support/controlled_node_gc.rs)每 5 ms 尝试送入一批 2,048 字节，满槽顺延。两条 Raw 连接分别读回与转交正文。[Node 子进程](../../e2e/controlled-node-gc.mjs)统计强制回收区间。前后各校时五次，用偏差范围收紧每段的起止边界。仅当一次成功送入的尝试开始和独立读者收到整批均在同一段内，才计入该批。没有符合条件的批次则测试失败。

Windows x64、Node 26.13.0 三轮各 400 批。24 段强制回收中有 18 段观测到整批交付，三轮分别为 10、8、7 批。各轮独立读者、转发读者、Node 与录制摘要均与 819,200 字节输入一致，四项水位均为 400，控制查询 P95 为 5.019、6.796、7.029 ms。未观察到整批的窗口不作停顿判断。第二路只验证最终完整性。

**Node 管道背压。** 将上面的测试过滤器换成 `raw_progress_during_node_pipe_backpressure`。Node 暂不读取标准输入，转发读者的同一笔写入等待 100 ms 后仍未完成。此后须有新批次进入，控制查询读到新增字节，独立读者取得全文，录制封存并读回。确认写入仍未完成才放行，慢路继续原写入，不重发。若管道能容纳全部数据，测试失败，不能当作已覆盖背压。

Windows x64、Node 26.13.0 三轮确认阻塞后又送入 355、365、364 批，控制查询 P95 为 11.241、10.151、8.409 ms。提取共用摘要校验后复测为 360 批、10.298 ms。四轮均收到 400 批共 819,200 字节，两路 Raw、Node 与录制摘要一致。写入、刷新、同步与核验水位均为 400，零误发，读者与录制队列占用恢复为零。尚未覆盖长期积压的常驻内存和签名插件长稳。

#### 背压与流控（PERF-04）

本次四目标的签名负载与既有慢盘、Raw 停止专项共同完成软件验收。慢读者的缺口不会改变快速读者和录制的数据。暂停数据卷写入后，录制到达独立队列上限会停止并释放额度，采集及快速读者继续收取。选择 Raw 停止策略时可观察到 `READER_OVERFLOW`。当前公开订阅以 `UNSUPPORTED_CAPABILITY` 拒绝源端流控请求，设备流控仍由用户明确配置。上述两个专项已在 `20c78f65` 的四目标 Rust 日志中独立查到通过，相关流与录制代码和用例逐文件等同于本次候选。本机以当前候选复验 `stream_budget` 和 `capture_integrity`，65 项通过，百万条压力用例沿用默认跳过。实体线路流控与正式发行继续验收。 [四目标策略日志](https://github.com/YanChao001/serial-workbench/actions/runs/48914613083) · [订阅契约](../contracts/stream-and-operations-v0.md#原始事件与独立-reader)

**发送预留与接收历史。** 以 Stop 和 DropWithGap 两种读者各保留一字节未读 RX。单源或全局预算无法容纳新发送时，若清空本源也无济于事，预留应返回 `LIMIT_EXCEEDED`，该字节仍可读。覆盖预留未提交、已提交、回执已结算但后端仍持有数据，以及另一会话占用全局预算。释放后重试应能按原策略回收历史。见[读者用例](../../crates/host/src/stream/reader.rs)。

**录制与 IPC 预算。** 给 [Raw 和录制读者](../../crates/host/src/stream/reader.rs)各分配 256 KiB，投递一块 16 KiB RX。两者应读到相同内容，预算差额等于 Raw 投递预留。用 [16 路录制回归](../../crates/host/tests/capture_integrity.rs)在最后一路发送 54 KiB，独立读回发送意图与回执，核对代次、字节与操作号。停止后录制队列和全部读者占用回到基线，回放不触发再次发送。

同一负载在按原始长度四倍预留时，54 KiB 发送已完成，录制却以 `LIMIT_EXCEEDED` 结束。改为按单份 Base64 长度预留后，两条记录均通过验证。另以 64 KiB 对照投递预算，内部录制能读到两条，普通 Raw 在同样大小的窗口中因额外的 IPC 预留超限。两者仍受逻辑队列约束。若 128 KiB 意图和回执同时积压，连同元数据会超过 256 KiB 窗口。

**缺口计账。** 用 `cargo test --locked -p serial-workbench-host --lib stream::reader::tests -- --test-threads=1` 覆盖慢读者。仅合并同方向的连续区间，空读和已脱敏的 TX 不计入丢失字节。分段超过读者预留空间或批次上限时仍给出精确事件范围，省略字节范围。连事件缺口都放不下时按 `READER_OVERFLOW` 结束，检查预算归还。回放遇缺口一律丢弃半帧。字节损失已知为空时从下一个对齐位置继续，范围未知时停在边界。[回放用例](../../src/features/workbench/session-comparison-model.test.ts)

### Windows 签名解析器组合负载复验

2026-12-12 在 Windows x64 候选 `3ec3ad5d` 上，普通调试构建的验收程序在 T03/T08 前序场景出现 `0xC00000FD`。保留原日志，仅把验收程序重链为 4 MiB 栈。Host、CLI、MCP、签名解析器和固定 Node 资源的 SHA-256 在重试中一致。重试通过六场景和 18 项断言，所有 13 个自有进程均已退出。

采样持续 600.13 秒，共 602 个样本，实际吞吐约 11,518 B/s。发生器、快速 Raw 读者、签名解析器和封存录制均核对了 6,912,115 字节及同一 SHA-256。慢 Raw 读者得到 59 个缺口，解析读者确认 `CURSOR_EXPIRED` 后恢复，597 个派生样本全部读回，派生读页内存排空至 0 B。控制请求往返 P95 为 5.92 ms、P99 为 9.50 ms。Host、验收客户端与 Node owner 的进程树 RSS 峰值为 195.9 MiB。源、读者、录制队列峰值依次为 16.00、6.07、4.18 MiB。

输入摘要与首次失败在 `.cache/t06-current-node-3ec3ad5d/`。成功收据 `receipt-retry-stack/result.json` 的 SHA-256 为 `87fbd8c6a19bfc4ec19fb9ecd6860d59ff7d26dc5bcd7a951133c1cd215b888d`，`T06-samples.json` 的 SHA-256 为 `72ce3c473d7511c1fd5565fd5a1b7033f44dcd65728b58fbbda76052425490a1`。本轮覆盖 Windows 软件参考负载。实时 60 FPS、物理高波特率、其他平台与 72 小时发行长稳继续验收。

标准 Cargo 构建的 `07c91b1e` 验收程序保留 PE 默认的 1 MiB 栈保留，由专用线程以 4 MiB 栈运行。7 项 example 单测通过，随后六场景再次通过 18 项断言和 13 个自有进程退出核对。采样 600.09 秒，602 个样本，发生器、快速 Raw、解析器及封存录制均核对同一份 6,911,759 字节。慢读者报告 59 个缺口，派生读者从过期游标恢复并读回全部 597 项。控制响应 P95 为 5.72 ms、P99 为 10.06 ms，采样进程树 RSS 峰值 199.1 MiB。标准构建收据 `receipt-stock/result.json` 的 SHA-256 为 `1bc1faf2beefab0462d6453fe096d4eb6b172881fd52d5ad061a8107ec755cea`，对应组件摘要见 `input-stock.json`。

## 长稳证据（PERF-08）

**先核对采样和退出回收。** 从仓库根目录运行以下命令。输出目录须不存在，重跑时换目录以保留原始样本。

```sh
cargo run --locked -j 2 -p serial-workbench-host --example software_scenarios -- --soak-smoke soak-check
node scripts/check-soak.mjs --smoke soak-check
```

[预演程序](../../crates/host/examples/software_scenarios/soak.rs)用临时 profile 启动独立 Host，只开放 `virtual:echo`。Rust 客户端通过本地 IPC 写六轮，每轮 1,024 字节。第三轮后关闭会话，重开设备并重新连接 Raw。逐轮核对回执、事件序号、接收偏移和原始字节。新会话的游标重新计数，累计收发不中断。每方向共 6,144 字节，首末样本增量各 5,120 字节。

每轮回显后等一秒采样，间隔上限五秒。核对 `<target>/samples.jsonl` 的两个进程身份、各自及合计的 RSS 和句柄。Windows 计进程句柄，Linux 与 macOS 计描述符并扣除采样目录自身。CPU 按两进程内核与用户时间增量之和除以单调时间差计算，单核满载记 100%。

关闭会话、Host 正常退出并移除临时 profile 后才有 `smoke.json`。用同目录下 `<target>/owned-processes.jsonl` 复核 Host 启动和退出。核对工具也能读取[旧版单进程收据](https://github.com/YanChao001/serial-workbench/actions/runs/51147382375)。预演只检查采样、重开和回收，`--progress` 和 `--release` 均拒绝预演样本。

[候选 `794f4635` 的四目标双进程预演](https://github.com/YanChao001/serial-workbench/actions/runs/51204210857/attempts/2)通过。Windows x64、Linux x64 与 Intel Mac 首轮完成，[Apple Silicon](https://github.com/YanChao001/serial-workbench/actions/runs/51204210857/job/158198573724) 在运行器恢复供应后补跑。复核四份原始样本，同一会话在第三轮后从第 1 代切到第 2 代，六轮各收发 1,024 字节。Host 正常退出，句柄或描述符首尾净增长为零。此项只验证短时采样和回收，72 小时长稳仍待验。

**复核 T06 和正式长稳。** [离线核对工具](../../scripts/check-soak.mjs)只读已有文件。用 `node scripts/check-soak.mjs --t06 <T06收据目录>` 复核 600 秒预演，输出 `rehearsal`。保留 `producer-probe.json`。报告与独立探针中的生成、送达字节和 SHA-256 必须与快速 Raw 读者及封存录制一致，丢弃和待投递均为零。另核对末偏移、容器完整和源连续，带解析器时再核对解析器结果。仅有通过标记或缺少前缀的旧录制不能证明全程字节一致。[正式验收](./release.md#安装与发行验收)另建目录，保留以下原始文件。可参照[单测中的字段样例](../../scripts/check-soak.test.mjs)，其中的模拟数值不作为预算。

1. **运行前**写入 `plan.json`，用 `node scripts/check-soak.mjs --plan <长稳目录>` 检查，单独留存输出的计划摘要。候选 `candidate` 用完整提交号，`runs` 至少覆盖 Windows、macOS、Linux。每项登记 `target`（Rust 目标）、`artifactSha256`（发行包）、`machine`（机器和系统）、`workload`、`reconnect`、`handleSource`（句柄或描述符统计口径）、`roles`（常驻进程角色）及最大采样间隔 `maxGapSeconds`。
2. **提前确定预算**。各项 `limits` 填进程树 RSS 和三个队列的峰值上限（沿用下方字节字段名）、同负载首尾净增长上限 `rssGrowthBytes` 和 `handleGrowth`、控制延迟 `controlP95Ms`。
3. **各目标独立采集** `<target>/samples.jsonl`，每行记录 `target`、从启动起单调递增的 `elapsedSeconds`、累计收发字节 `bytesObserved` 和 `bytesSent`、`cpuPercent`、`controlLatencyMs`、`sourceQueueBytes`、`readerQueueBytes`、`captureQueueBytes`。完整进程树 `ownedProcesses` 按进程记录 `pid`、`role`、`rssBytes`、`handles`，另记合计 `processTreeRssBytes`、`processTreeHandles`。缺测留因，不能补零。
4. **运行中**可用 `node scripts/check-soak.mjs --progress <长稳目录> <target>` 检查单个目标，使用已刷盘且最后一行完整的采样快照。`progress` 列出已覆盖的秒数、距 72 小时还缺的采样跨度、峰值、净增长、P95 和超预算项（有超限则退出码为 1）。`longestIdle` 分别列出收发计数连续不变的最长区间，时间相对启动，空值表示没有观察到这样的区间。结合负载与重连日志核对，不据此判定丢包。此模式不校验结束时间、实际发行包或停采后的空档，即使剩余为零也不能替代正式核验。
5. **运行后**在各目标目录保留 `result.json`。写入 `mode: "release"`、`planSha256`、实测候选及从 `target` 至 `handleSource` 的实际信息、带时区的 `startedAt` 与 `endedAt`、`sampleCount`、原始采样文件的 `samplesSha256`。摘要统一用小写十六进制。

用 `node scripts/check-soak.mjs --release <长稳目录>` 核对各平台采样时段、收发增量、峰值、增长和 P95。首尾样本须在运行窗口内，至少相隔 72 小时。若启动后 1 小时才开始采样，运行时间至少须达 73 小时。开头、结尾与相邻样本间的空档都不能超过 `maxGapSeconds`。输出 `manual-review` 后，仍须对照事先留存的计划、发行包与运行日志，复核进程树覆盖、吞吐中断、重连、数据缺口和资源趋势。

## Host 数据库提交中断恢复（SESS-06）

**启动时的任务历史。** 用[保留期限测试](../../crates/host/src/storage/operation_recovery_tests.rs)核对七天到期前能读到摘要和详情，到期时即使尚未清理，摘要也应消失，详情返回 `NOT_FOUND`。用[工作台测试](../../src/providers/host.test.tsx)让终态回执在列表和详情读取之间过期，其他任务仍可见，不提示连接失败。活动任务缺失和实际读取错误仍须报告。

在隔离 profile 中启动独立 SQLite 写入进程。在 `synchronous=FULL` 下更新 256 行，用 `cache_flush()` 将未提交页写入主库，确认事务仍打开。强制结束并回收进程，核对主库字节确有变化，从只读连接得到 `SQLITE_READONLY_ROLLBACK` 后，再启动实际 Host。验证已提交的 v1、v2 文档、Host 身份和原数据恢复，v2 串口预约仍保留，原回滚日志由 SQLite 清理。用同组操作恢复测试核对未知回执和旧请求去重。 [实际子进程用例](../../crates/host/src/storage/hot_rollback_tests.rs) · [复验入口](../testing.md#持续集成)

未来格式用例保留真实热日志，另外将主库头改成已支持版本，模拟中断发生在版本页已写出时。Host 以回滚后的已提交版本为准。未来数据库、Host 身份不匹配、外部超级日志引用、零页主库旁的日志和 WAL 边车分别验证拒绝及原件逐字节保留。 [SQLite 回滚错误](https://www.sqlite.org/rescode.html#readonly_rollback)

候选 `8a98394b66b92e4780542b9a891c0107406226b7` 的 Windows x64、Linux x64、macOS Intel 与 Apple Silicon 均实际运行并通过 6 项启动恢复和 17 项操作恢复用例。四份工件均含同一检出提交、目标三元组、v1/v2 已提交状态恢复和未来格式原件逐字节保留的日志。 [Windows x64](https://github.com/YanChao001/serial-workbench/actions/runs/48638272478/artifacts/16453306647) · [Linux x64](https://github.com/YanChao001/serial-workbench/actions/runs/48638272478/artifacts/16452906482) · [macOS Intel](https://github.com/YanChao001/serial-workbench/actions/runs/48638272478/artifacts/16453056979) · [Apple Silicon](https://github.com/YanChao001/serial-workbench/actions/runs/48638272478/artifacts/16451942614) · [交付 PR #355](https://github.com/YanChao001/serial-workbench/pull/355)

同一候选通过 Linux 原生 tty0tty 回归。再次确认 Host 与监护失联后旧请求未重发、受保护目标收到零字节，另一个端口能正常传输。AVRDUDE、esptool 和 BOSSA 的写入、独立读回及取消交还也通过。 [Linux 串口原始工件](https://github.com/YanChao001/serial-workbench/actions/runs/48639561890/artifacts/16451479187)

## M3 契约冻结

以至少两个仅使用公开 SDK 的参考插件验证终端、协议事务、长脚本、网络和独占工具交接、合成 UART 波形及图表离屏导出。核对 schema 与类型、获准入口的结果、revision/epoch、撤权、取消、unknown、写盘恢复及未来格式。完成不兼容版本拒绝、实际 MCP 产品客户端、正式 Node 离线包、后台整套升级和故障回收后冻结 v1。

DIAG-08 的 M3 金样由 [签名 Host 用例](../../crates/host/tests/client_parity/uart_gold.rs) 生成双通道 8N1 电平，再通过 [公开 SDK 示例](../../packages/plugin-sdk/examples/uart-gold.ts) 读取字节、原始采样区间和相对纳秒偏移。用例核对两路共用的采样时钟、超过 JavaScript 安全整数的采样序号，以及获准客户端通过文件引用读回的实际结果。先按[签名运行时](./extensions.md#签名运行时与-sdk)准备 `SWB_NODE_RUNTIME_TEST_ROOT` 并运行 `pnpm plugin-sdk:fixture`，再按需选择 `cargo test --locked -p serial-workbench-host --test client_parity native_node_dynamic_uart_gold_ -- --ignored --nocapture`。四目标 CI 的原生 runtime 检查包含该用例。VCD 和带采样率的 CSV 导入、校验位与 BREAK 在 M5 验收。

v1 候选在本机 IPC、HTTP、配对 WebSocket 和 LAN TCP 给 0.1 客户端返回 `PROTOCOL_UNSUPPORTED`。核对 `supportedProtocolVersions` 为 `["1.0"]`、`upgradeTarget` 为 `"1.0"`，并确认同一 Host 可随后接受 1.0 客户端。原签名扩展清单按 `hostProtocolVersion: "0.1"` 复验。

Windows 的 `windows-nsis-wire-v1` 运行时预检从已合入的 `ffff1fe` 构建旧套件，从当前候选构建新套件。测试密钥签名后执行实际桌面升级。两次 WebView 附着分别核对协议 0.1 与 1.0，以及相同 Host 身份、递增代次、原 profile 和卸载注册。收据记录两份源码提交、实际协商协议，以及旧 CLI 连接新 Host 时取得的版本拒绝和升级目标。正式发行签名按 T14 验收。
