# 百万条归档与回放性能验收

[专项验收目录](../acceptance.md) · [测试环境](../testing.md) · [需求账本](../feature-status.json)

[运行基准](#大缓冲渲染与百万行基准disp-15perf-06) · [四目标回放](#百万条归档与并行录制复验) · [Windows 实时建档](#实时建档复验终态)

只改回放、搜索或滚动时，可复用预生成归档。改采集、留存或连续写入时，用默认模式从模拟串口实时建档。两种模式都在回放期间录制新数据。

## 大缓冲渲染与百万行基准（DISP-15、PERF-06）

### 先做定向检查

[搜索切换用例](../../src/features/workbench/replay-panel.test.tsx)先让搜索 A 命中且保留游标。提交 B 时延迟 A 的停止回执，再点击停止。回执到达后应显示已停止，B 从未发出。若关闭后立即重开并提交 C，只启动 C。卸载面板不再启动任何查询。

- **接收视口**　运行 `pnpm test:ui e2e/browser/receive-history.spec.ts e2e/browser/receive-follow-geometry.spec.ts --workers=1`。检查追加、暂停、跳转和恢复跟随，确认宽窄切换后历史位置、键盘焦点、HEX 选区和长记录页码保持正确。
- **分卷索引**　运行 `cargo test --locked -p serial-workbench-host --test capture_integrity native_indexed_recording_replays_the_millionth_record -- --ignored --nocapture`。写入百万条合成 RX，直读尾页和反向页，核对序号、原字节范围和内容。浏览后播放游标仍为 1。[录制格式](../contracts/capture-container-v0.md#原始卷和分卷索引-04)
- **归档浏览**　运行 `pnpm test:ui e2e/browser/replay-layout.spec.ts --grep "indexed replay" --workers=1`。中英文宽窄窗分别检查末页、反向翻页、按键焦点和撤权。搜索命中后核对原始字节，退出浏览后从原位置继续播放。

### 联合基准

隔离 profile 使用实际 Host RPC、设备读取线程和录制服务。确定性输入以 `SWB0000001\n` 开始，每条含 11 字节，收到当前批次的已写水位后放行下一批。配对 Chromium 经工作台活动定位到实时会话，抽样核对尾条已出现在视口中。

```powershell
pnpm exec playwright install --only-shell chromium
pnpm build:web
$env:SWB_MILLION_ROWS_OUTPUT = Join-Path (Get-Location).Path ('artifacts/million-row-' + (Get-Date -Format 'yyyyMMdd-HHmmss'))
cargo test --locked -p serial-workbench-host --test capture_api_host paired_browser_million_rows_search_scroll_and_record_together -- --ignored --nocapture --test-threads=1
```

首次试跑可设置 `SWB_MILLION_ROWS_PILOT` 指定行数。默认模式核对 Raw 历史游标、浏览器 Home 和 End 可见记录，再打开封存的录制。浏览器验证首段、中段、末页、反向翻页和深处搜索。滚动时独立 Raw 连接持续搜索。滚动与搜索期间，录制水位都应推进。

预生成模式设置 `SWB_MILLION_ROWS_PREPARE_ARCHIVE=1`。原生写入器先封存 0.5 归档，Host 注册只读回放，另一个实时会话从字节偏移零开始录制后续编号。比较候选时用同一 `SWB_MILLION_ROWS_ARCHIVE_DIR`，每轮更换输出目录。改变行数时更换归档目录。复用同一候选的界面构建可指定 `SWB_MILLION_ROWS_ASSETS`。

| 输出                                                | 核对内容                                                                                                                        |
| --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `host-receipt.json`                                 | `archiveMode`（`live` 或 `prepared`）、预生成耗时 `archivePreparationMs`、尾条可见与写入同步水位、Host 和测试进程 RSS、队列峰值 |
| `browser-receipt.json`                              | 按键到目标行可见、搜索到命中、挂载行数、浏览器进程树 RSS、完整动效下的空闲与并发帧间隔                                          |
| `archive-readback.json`、`concurrent-readback.json` | 独立 Node 读者逐卷核对索引、序号、原字节范围、连续性和 SHA-256                                                                  |
| `aborted-live-archive-readback.json`                | 实录中断后，若 Host 封存了连续非空前缀，核对已保存部分。批次超时另查日志中的请求行号、已产生行号和最后水位                      |

记录候选、平台、浏览器版本和样本量。延迟包含采样轮询及测试进程间转发。读回成功只说明已封存的数据完整，整轮结果仍取决于各阶段断言。

### 诊断开关

按问题选择开关，正式测帧时关闭追踪。[Host 夹具](../../crates/host/tests/support/million_row_workload.rs) · [浏览器脚本](../../e2e/paired-browser-million-rows.mjs) · [滚动诊断 PR #313](https://github.com/YanChao001/serial-workbench/pull/313)

| 设置                                       | 用途                                                                                                           |
| ------------------------------------------ | -------------------------------------------------------------------------------------------------------------- |
| `SWB_MILLION_ROWS_SCROLL_THROTTLE=1`       | 只在滚动阶段将 Chromium CPU 降速四倍，搜索前恢复                                                               |
| `SWB_MILLION_ROWS_TRACE_REPLAY=1`          | 按请求 ID 对齐 Replay Host 处理和 Replay wire 往返。各端用自身单调时钟计时，往返还包含排队、传输和调度         |
| `SWB_MILLION_ROWS_RENDER_TRACE=1`          | 按 `swb-replay-scroll-start` 和 `swb-replay-scroll-end` 查看 `replay-render-trace.json.gz` 的布局栈及 CPU 采样 |
| `SWB_MILLION_ROWS_TRACE_REPLAY_TRAFFIC=1`  | 按通道、帧类型和动作统计帧数与 UTF-8 字节数，省略正文                                                          |
| `SWB_MILLION_ROWS_TRACE_SCROLL_POSITION=1` | 按键前后记录偏移、首尾行、挂载行数和焦点。默认只在视口断言首次失败时采样                                       |

### 百万条归档与并行录制复验

跨平台定向 CI 使用 `runtime_preflight=true`、`runtime_preflight_target=all` 和 `runtime_preflight_suite=replay-million`。每个目标先生成一份百万条封存归档，串行执行常速及四倍降速的滚动阶段，后续搜索恢复常速。两轮共用归档并分别对并行录制执行独立读回。`runtime-preflight-<target>` 保留候选提交、两套 Host 与浏览器收据、读回报告及运行日志。实录建档与正式发行按各自范围另行取证。

按键延迟止于目标行进入视口。Host RSS 包含同进程的 Rust 集成夹具，浏览器树 RSS 为独立采样。四倍降速失败时另存 `cpu-4-diagnostic` 的授权、布局、滚动和流量证据，作业结论沿用原验收轮。

候选 `ab213df3` 的四平台常速与四倍降速共八轮通过，同一平台的两轮复用同一封存归档。每轮独立读回全部 1,000,000 条原归档及列出的并行新增记录，滚动与搜索各自的录制水位均推进。各轮深处搜索均为 245 页。`DISP-15` 和 `PERF-06` 的软件验收通过，实机及正式发行按各自适用范围继续验收。 [Windows](https://github.com/YanChao001/serial-workbench/actions/runs/48231849822) · [Linux](https://github.com/YanChao001/serial-workbench/actions/runs/48231844424) · [Apple Silicon](https://github.com/YanChao001/serial-workbench/actions/runs/48231854515) · [Intel](https://github.com/YanChao001/serial-workbench/actions/runs/48231714507)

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

**Windows 本地复验（2026-12-13）。** Chromium 156.0.8078.4，内存对端。先实时采集 512 条带报文边界的样本，另录 384 条。再用同一份 8 卷预制归档验证百万条回放，四轮均独立读回 1,000,000 条原记录，校验结果一致。按行号重算输入摘要，并核对滚动和搜索期间录制水位继续推进。以下是本次工作树的测量，不计作百万条实时建档或实机结果。

| 搜索缓冲 | 滚动阶段 | 并行新增条数 | 按键 P95（ms） | 帧间隔 P95（ms） | 搜索第 999,991 行（s） | Host / 浏览器树 RSS 峰值（MiB） |
| -------- | -------- | -----------: | -------------: | ---------------: | ---------------------: | ------------------------------: |
| 逐帧申请 | 常速     |        1,984 |           33.4 |             16.7 |                 23.435 |                   160.6 / 579.4 |
| 逐帧申请 | 四倍降速 |        1,600 |          313.8 |             66.6 |                 31.079 |                   161.2 / 568.6 |
| 页内复用 | 常速     |        1,536 |           32.5 |             16.7 |                 22.938 |                   161.5 / 592.1 |
| 页内复用 | 四倍降速 |        1,600 |          210.3 |             50.0 |                 22.865 |                   161.4 / 564.7 |

仅滚动阶段降速。四轮深处搜索均在常速下扫描 245 页。[页内复用](../../crates/host/src/capture/search.rs)减少帧读取和解码的重复分配，仍逐条核对摘要和取消，游标不持有数据。长帧、空报文和短帧混排时，核对跨记录及单记录的命中区间。每种组合只测了一轮，尚不能确认稳定提速。

逐帧申请的常速轮，逐页请求到回复累计 22.79 秒，页面收到回复到发起下一页累计约 6.5 毫秒。排查时先分开测 Host 的读取、记录校验和匹配。不能据此将请求的全部等待时间归给其中任何一步。

[早期 Intel 降速失败](https://github.com/YanChao001/serial-workbench/actions/runs/48228425917/job/148049152730)发生在中段定位。需要排查类似问题时，可回看[逐页搜索](https://github.com/YanChao001/serial-workbench/blob/3b90a1f6de14c7e67e5fda100f34e043beb04614/docs/acceptance.md#回放搜索逐页取证)、[授权排队](https://github.com/YanChao001/serial-workbench/blob/3b90a1f6de14c7e67e5fda100f34e043beb04614/docs/acceptance.md#授权快照存储排队对照)和[并发滚动](https://github.com/YanChao001/serial-workbench/blob/3b90a1f6de14c7e67e5fda100f34e043beb04614/docs/acceptance.md#完整动效下的并发滚动)的对照记录。

### 实时建档复验终态

Windows x64 的完整实录于 2026-12-09 通过。候选 `b950f5beca38daab755f2a1ce1af4e1a7f11922f` 与合入提交 `23d04329` 的源树一致。实际 Host 接受模拟串口输入，按原设定每批 256 条、单批等待上限 30 秒。常速无头 Chromium 156.0.8078.4 开启完整动效，测试用时 14,430.31 秒。首次录制和并行录制的写入、刷新、同步和核验水位分别全到 1,000,000 与 2,752。独立读者核对首份录制 11 卷的第 1–1,000,000 条及 11,000,000 字节，另核对并行录制第 1,000,001–1,002,752 条及 30,272 字节。滚动期间并行写入水位从 135 到 712，搜索期间从 714 到 2,752。

| Windows x64 完整实录指标       |                结果 |
| ------------------------------ | ------------------: |
| 实时建档耗时                   |        14,248.547 s |
| 打开回放耗时                   |            33.780 s |
| 独立 Raw 深处搜索              |    38.681 s，245 页 |
| 并行滚动动画回调间隔 P95       | 16.8 ms，500 个间隔 |
| Host 与 Rust 测试进程 RSS 峰值 |           160.6 MiB |
| 录制队列峰值                   |         6,689,240 B |

[交付 PR #330](https://github.com/YanChao001/serial-workbench/pull/330) · [此前超时、封存前缀和完整实录收据摘要](https://github.com/YanChao001/serial-workbench/blob/3b90a1f6de14c7e67e5fda100f34e043beb04614/docs/acceptance.md#实时建档复验终态)
