# 百万条归档与回放性能验收

[专项验收目录](../acceptance.md) · [测试环境](../testing.md) · [需求账本](../feature-status.json)

[大缓冲渲染与百万行基准](#大缓冲渲染与百万行基准disp-15perf-06) · [百万条归档与并行录制复验](#百万条归档与并行录制复验) · [回放搜索逐页取证](#回放搜索逐页取证) · [授权快照存储排队对照](#授权快照存储排队对照) · [完整动效下的并发滚动](#完整动效下的并发滚动)

[实时建档复验终态](#实时建档复验终态)

## 大缓冲渲染与百万行基准（DISP-15、PERF-06）

先用 `pnpm test:ui e2e/browser/receive-history.spec.ts e2e/browser/receive-follow-geometry.spec.ts --workers=1` 验证已有留存缓冲。分批追加 600 条互相分开的 12 字节 RX，核对尾部在视口内并记录已挂载行数。上滚后追加第 601 条，核对继续接收和待看数。按事件 14 跳转到偏移 36，关闭定位后检查焦点，恢复后核对尾部偏移 7200。搜索屏外的 `packet-0011`，确认偏移 120 的匹配在 1240 × 760 与 420 × 530 的窗口可见。中英留存测试用键盘滚动检查 1500 条的两端，接着检查暂停、缩容与恢复。短报文历史视口反复切换宽窄窗口，检查同一记录的位置差在 1 像素以内。用 420 条 640 字节折行记录测量多段历史，再从窄窗拉宽，核对仍留存的中段原始偏移保持可见。第 193 条到达并滚动后，检查键盘焦点和 HEX 选区起止偏移。展开长记录到第 2 页，滚离并重新挂载后核对页码。

录制容器的规模检查运行 `cargo test --locked -p serial-workbench-host --test capture_integrity native_indexed_recording_replays_the_millionth_record -- --ignored --nocapture`。用例写入 1,000,000 条连续合成 RX，经 Host 回放服务登记、打开并直接读尾页及反向页。核对尾条原始序号、字节范围与内容，以及浏览后序号仍为 1 的播放游标。记录卷数、位置索引字节数和各阶段耗时。日常定向测试覆盖检查点原地追加、断写前缀恢复、孤立新卷、旧格式和新卷未创建时的容量拒绝。 [0.4 格式](../contracts/capture-container-v0.md#原始卷和分卷索引-04)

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

### 百万条归档与并行录制复验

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

续检候选在 Windows 和 Linux 上的常速与四倍降速均通过。Apple Silicon 的常速通过，四倍降速回退归档页后目标 `SWB0999837` 已挂载但视口交集为零。该次读页用时 14 ms，失败前最近的续检在 1–558 ms 内返回允许。附加诊断轮通过，原轮仍记为失败。单测单独复现了同页隐藏时按 Home 或 End 的位置恢复，旧实现会把两次操作都覆盖成旧像素位置 400。 [Apple Silicon 作业与收据](https://github.com/YanChao001/serial-workbench/actions/runs/48226173255/job/148038431464) · [页内定位单测](../../src/features/workbench/stream-view.test.tsx)

同一续检候选的 Intel 常速通过，独立读回原归档 1,000,000 条及并行新增 10,688 条。按键 P95 为 286.3 ms，动画间隔 P95 为 100.0 ms，深处搜索用时 82.116 秒、共 245 页。该平台原四倍降速在跳到第 500,000 条后未挂载目标行。Raw 归档页在 934 ms 内回到浏览器，随后多次授权往返超过 1 秒，最长为 2,405 ms。附加诊断轮越过中段，末页的 Raw 请求在 461 ms 内返回，但范围栏在断言期限内为空，最后几次授权往返为 2,388、1,640、1,875 ms。两次失败均独立读回原归档的全部 1,000,000 条和 11,000,000 字节。 [Intel 作业与收据](https://github.com/YanChao001/serial-workbench/actions/runs/48226173255/job/148038431418)

位置恢复候选的中文窄窗及英文宽窗都验证了两次续检。未按键时恢复原位置，正文隐藏时按 Home 则恢复到页首。两次恢复均沿用当前已读页。 [宽窄窗浏览器用例](../../e2e/browser/replay-layout.spec.ts)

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

### 回放搜索逐页取证

配对收据记录每页 Raw 请求发出、响应到达和已扫描条数，以及按键派发、目标可见、内存采样的时间。只保存时间和定位数据。Host 收据另计打开完整录制的耗时。按键和内存采样共用浏览器测试进程的时间基准，可在滚动长尾出现时对照。

Windows x64 主线 `7cb51e56` 使用同一固定归档打开回放耗时 23.0 秒，浏览器深处搜索耗时 49.0 秒。245 页的 WebSocket 往返合计 48.6 秒，相邻响应与下一页发出之间合计 6.4 ms。Host 搜索处理函数约用 30.7 秒，余下约 18.0 秒包含传输及 Host 其他层的等待。243 个满续页中，读取校验帧及解码用 20.8 秒，重复摘要用 2.2 秒。336 次滚动的 P95 为 46.5 ms，独立读回验证并行封存的 3,328 条。收据摘要见 `.cache/replay-page-trace-full-20261208-171239/phase-summary.json`，SHA-256 为 `14a2cd9c463052abbd86357896bbdc56a69c1cd5fe930e07fab57a51564dc652`。

同档案复测本机回环小包立即发送，深处搜索为 49.7 秒，Host 搜索处理函数以外的用时为 18.2 秒。338 次滚动的 P95 为 45.0 ms，独立读回验证并行封存的 3,264 条。该次改动未见提速，已撤回。对照摘要见 `.cache/replay-page-nodelay-full-20261208-171850/comparison.json`，SHA-256 为 `4f6d9dd86b08ca20861ab654abd5b5deaeadbdede169dd94d43ec0c710798d8e`。

继续使用同一份固定归档，按单次解码候选 `7574ee1d`、主线 `7cb51e56`、单次解码候选顺序复测，关闭 Host 临时分段探针。打开回放分别耗时 21.4、23.9、22.2 秒。浏览器深处搜索均请求 245 页，分别耗时 35.97、47.60、35.98 秒，命中第 999,991 条的 `[10999890,10999900)`。独立 Raw 四分之一处搜索均请求 62 页，分别耗时 6.90、9.39、6.95 秒。并行滚动到目标可见的 P95 分别为 44.9、45.3、47.0 ms。独立读回逐卷核对相同的八卷摘要，并完整验证新录制的 2,624、3,328、2,496 条。对照摘要见 `.cache/replay-typed-decode-full-20261208-172620/comparison.json`，SHA-256 为 `cc583a9443e278600602916bafc3db8667af6776afcba0900dad25b6b77e8d95`。 [PR #304](https://github.com/YanChao001/serial-workbench/pull/304)

Windows x64 主线 `28e4011a` 在固定归档上临时测量 Raw 查询链路。浏览器尾部搜索耗时 41.0 秒，245 页往返合计 40.4 秒。搜索扫描及校验占 20.6 秒，capture API 的两次授权、捕获授权版本及复核合计 6.1 秒，dispatcher 在 capture API 之外用时 9.5 秒，输出队列的授权检查和发送合计 0.32 秒。独立读回验证并行封存的 2,432 条。摘要见 `.cache/replay-pipeline-profile-20261208-174303/pipeline-summary.json`，SHA-256 为 `dc7a446d670f7174eced117d1ad07c70ac89c51e3db3aa448d22f6635a38a358`。

关闭临时探针后，以活动记录候选 `808bc7e7`、主线 `28e4011a`、候选的顺序复测同一份归档。浏览器尾部搜索分别为 25.65、38.75、26.74 秒，均用 245 页命中第 999,991 条的 `[10999890,10999900)`。最后 60 个满续页的往返中位数分别为 101.6、174.4、105.7 ms。独立 Raw 到第 250,000 条均用 62 页，耗时分别为 6.87、7.42、6.78 秒。滚动到目标可见的 P95 为 52.2、52.8、49.6 ms。独立读回逐卷核验相同的八卷摘要，并验证并行封存的 1,920、2,368、1,984 条。真实 Raw 回归同时核对开始搜索后能在活动列表找到原请求，以及续页、重试和停止前后同一列表保持一致。对照摘要见 `.cache/replay-activity-fixed-full-20261208-175020/comparison.json`，SHA-256 为 `6f973cf2f8e6f0c75bc6704806b42fe350c1b65b27b691a62c8316c24d039f29`。 [PR #305](https://github.com/YanChao001/serial-workbench/pull/305)

### 授权快照存储排队对照

授权单元测试开启存储请求计数，核对普通客户端创建授权快照只使用一次存储任务。同一快照内可检查权限与授权版本。由独立 `AuthService` 写入撤权后，新快照拒绝先前的授权版本，重新授权后仍拒绝该旧版本。真实 Raw 回归同时核对连接隔离、源引用、续页重试和停止。

Windows x64 第一组固定归档按授权快照候选 `e5bef9fb`、主线 `7c345eae`、候选运行。打开回放分别耗时 43.3、28.8、20.7 秒，浏览器尾部搜索分别耗时 46.2、24.0、22.3 秒。三轮命中相同的原始字节区间，独立验证并行封存的 2,240、2,048、2,112 条。该组的运行耗时波动较大。对照摘要见 `.cache/replay-auth-queue-fixed-full-20261208-180741/comparison.json`，SHA-256 为 `f36e772c36184e23b1ae409032aacd5773385f8afd69cb432dd8c573480d4c35`。

第二组用同一归档按主线、候选、主线反序复测。打开回放分别耗时 21.4、20.7、24.0 秒。浏览器尾部搜索均请求 245 页，分别耗时 22.84、23.39、27.16 秒。独立 Raw 到第 250,000 条均请求 62 页，分别耗时 6.12、5.83、7.29 秒。滚动到目标可见的 P95 分别为 47.4、46.2、50.9 ms，独立读回验证并行录制的 2,112、2,048、1,920 条。候选的浏览器耗时在两次主线之间，交付依据为单阶段授权快照的存储任务从两次减少到一次及授权回归。对照摘要见 `.cache/replay-auth-queue-repeat-20261208-181303/comparison.json`，SHA-256 为 `daa91de739d268d82983e10b49f47f4062ecd93996ea518749b3e68a4ac416f8`。 [PR #306](https://github.com/YanChao001/serial-workbench/pull/306)

预生成和默认实时模式各复验 512 条，独立读回分别核对并行 384 条从字节 0 开始，以及并行 448 条从字节 5,632 接续。共用的 Raw 搜索授权与分页回归通过。全量实时建档、深处搜索耗时、四目标平台和发行继续验收。 [交付 PR #302](https://github.com/YanChao001/serial-workbench/pull/302)

### 完整动效下的并发滚动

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

### 实时建档复验终态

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
