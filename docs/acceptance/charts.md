# 实时图表与接收性能验收

[专项验收目录](../acceptance.md) · [测试环境](../testing.md) · [需求账本](../feature-status.json)

[字段折线降采样](#字段折线降采样viz-02) · [长录制字段图表](#长录制字段图表viz-02) · [字节字段图表联动](#字节字段图表联动viz-16) · [实时字段图表](#实时字段图表viz-02) · [连续接收正文布局](#连续接收正文布局viz-02disp-15) · [Raw 投递取证](#raw-投递计账与录制异常取证)

四通道百万点与并行录制已有 Windows 配对结果。四目标 T06 签名软件负载通过。图表实际更新和屏幕呈现仍需分别验证，动画回调达到 60 Hz 不能证明折线达到 60 FPS。

## 字段折线降采样（VIZ-02）

测试用 `pnpm exec vitest run src/features/workbench/field-chart-trace.test.ts src/features/workbench/field-chart-model.test.ts src/pages/overview.test.tsx` 核对 LTTB 点位、段边界、极大有限值和单通道百万点的选点数量。实际实时字段图表与回放入口用 `pnpm test:ui e2e/browser/replay-layout.spec.ts e2e/browser/framing-tool.spec.ts --grep 'replay chart traces|scans only visible receive data' --workers=1`。回放从 46 个有效点绘制 32 个，曲线仍分两段，统计保持 1 / 47 缺点。CSV 保留全部有效记录，游标能定位压缩曲线对应的原始帧及跨记录字节。

本机 Windows x64、Intel Core 7 250H、Chromium 156.0.8078.4 环境，对预先构造的单通道 1,000,000 点连续快照选取 640 点。预热 10 次后测量 60 次，选点耗时中位数 3.9 ms，P95 为 4.3 ms，最长 4.6 ms。这里只计选点耗时。[交付 PR #259](https://github.com/YanChao001/serial-workbench/pull/259)

## 长录制字段图表（VIZ-02）

在回放「浏览归档」，选定源和起始字节并扫描固定帧，填写字段定义后使用「绘制字段」。在「录制范围」选择帧数，从当前归档页向后读取，绘图区一次显示至多 4,096 个连续位置。游标显示该帧的原始记录序号和半开字节区间。每次最多请求 1,000,000 个固定位置且对应至多 64 MiB 的源字节范围，Worker 以每位置 25 字节的列缓冲保存数值、两端记录号和断点。归档读取代次、序号、内容权限和边界沿用回放权限。

Windows x64 无头 Chromium 产品夹具用 86 个数据归档页送入 1,000,000 个位置。Worker 接合跨页固定帧，保留 999,999 个有效点和一个缺口，核对首段与末段的 64 位原始字节位置。撤权后图表及缓存收回。用 `pnpm test:ui e2e/browser/replay-range-chart.spec.ts e2e/browser/replay-layout.spec.ts --grep 'recording range|replay chart traces|indexed replay displays' --workers=1` 复跑。单测包含旧读取代次、迟到页的取消与配置边界。

Windows x64 真实 Host 与配对 Chromium 在百万行工具的 512 条预跑中追加了录制范围验收。先构建 `dist-web`，设置 `SWB_MILLION_ROWS_PILOT=512`、`SWB_REPLAY_RANGE_PILOT=1` 及新输出目录，再运行[百万行配对验收](./archive.md#大缓冲渲染与百万行基准disp-15perf-06)的 Host 命令。读取、解析和首次绘图耗时约 1.42 秒。核对最后一帧的原始记录 512、字节区间 `[5621, 5632)` 及数值。[交付 PR #260](https://github.com/YanChao001/serial-workbench/pull/260)

## 字节字段图表联动（VIZ-16）

在串口工作台扫描固定帧并填写字段定义，展开「实时字段图表」。暂停跟随可用键盘移动游标。选中图点后点「在接收视图中显示字节」，工作台在 HEX 视图中选中该帧对应的原始区间。跨接收块时核对两端事件。留存缺口会提示无法定位，撤权会清除图表。离开有改动的字段定义沿用未保存工作确认。

用 `pnpm test:ui e2e/browser/live-field-chart.spec.ts e2e/browser/framing-tool.spec.ts e2e/browser/replay-layout.spec.ts --grep 'live field chart rolls|structured field table follows|scans only visible receive data|replay chart traces' --workers=1` 复跑。Windows x64 无头 Chromium 四项通过。实时图表的两个通道各采样 1,000,008 点，核对滚动留存、暂停、窄窗键盘游标与已淘汰来源。确认期间撤权会清除曲线、关闭独立读者并撤销待交接选区。恢复采样后所选字段值为 1 和 32,766，事件区间 `[3, 5)`、字节区间 `[4, 8)` 对应精确选中的 `00 01 7F FE`。分帧与回放同时复验字段表、压缩曲线、原始字节的双向定位、缺口和跨录制记录选区。另有 83 项定向 Vitest 通过，覆盖 64 位偏移、配置与时钟身份、缺口和留存。

候选 `dd00671d` 在 Windows x64 通过真实 Host、签名 TCP 回环和配对 Chromium。按下节四通道 Host 用例运行，增加环境变量 `SWB_LIVE_CHART_VERIFY_SOURCE=1`。四通道各 1,032,768 点、506 个 RX 事件、8,262,144 个原始字节及完整录制均核对通过。最后一个采样点通过确认返回接收视图，选中事件 507 的 `[8262136, 8262144)`，HEX 为 `C2 3F 3D C0 4F B9 85 A1`。[交付 PR #278](https://github.com/YanChao001/serial-workbench/pull/278)

## 实时字段图表（VIZ-02）

在串口工作台的分帧工具扫描无头尾标记、无空闲断帧条件的固定长度 RX 帧，填写等长字段定义，展开「实时字段图表」并开始采样。图表用已核对的起始帧定位授权 Raw 读页，最多选 4 个数值字段。Worker 为各通道保留最近 1,000,000 个位置，图表最多绘制连续 4,096 个位置。两通道列缓存占 41,000,000 字节，四通道占 57,000,000 字节，额外运行开销用 RSS 单独测量。暂停跟随期间继续采样，恢复后回到最新窗口。游标可读到原始事件和半开字节区间。已知接收缺口分段显示，撤权时清除缓存和图表。

Windows x64 无头 Chromium 用 `pnpm test:ui e2e/browser/live-field-chart.spec.ts e2e/browser/replay-range-chart.spec.ts e2e/browser/framing-tool.spec.ts --grep 'live field chart rolls|recording range decodes|structured field table follows' --workers=1`。实时测试经 168 个夹具 Raw 数据页将 1,000,000 个固定帧送入真实 Worker 和浏览器图表，核对双通道、跨事件帧、滚动淘汰、暂停与恢复、精确来源和撤权清除。另用 `cargo test --locked -p serial-workbench-host --test stream_budget host_raw_read_credit_and_close_use_real_dispatch_and_writer -- --test-threads=1` 核对真实 Host 的 Raw 读页、预算与资源释放。

### 四通道联合负载

配对专项使用独立 Host profile、已验证的固定 Node、随包签名 TCP 和分帧插件。测试从启动到刷新都使用纯虚拟设备目录，只允许出现虚拟设备和插件传输。先准备 [固定 Node](./extensions.md#签名运行时与-sdk)并运行 `pnpm build:web`，将 `SWB_LIVE_CHART_OUTPUT` 设为新的绝对证据目录，再运行下列命令。测试隔离构建时，可将 `SWB_LIVE_CHART_ASSETS` 指向另一个已构建的绝对目录。

```sh
cargo test --locked -p serial-workbench-host --test capture_api_host paired_live_field_chart_records_four_million_points_with_raw_provenance -- --ignored --nocapture --test-threads=1
```

独立 TCP 回环对端按每 16 毫秒至多 16 KiB 输入 8 字节固定帧。四通道同屏显示，目标为每通道 1,000,000 点，再追加 32,768 点验证暂停、恢复和滚动上限。可把 `SWB_LIVE_CHART_PILOT` 设为 32,768 到 999,999 的整数先验证链路。

- **Host** 在 `host-receipt.json` 分别记录首次填充和暂停后追加的批次、字节、写入起止时间及资源采样。用实际发送时间计算速率。
- **浏览器** 在 `browser-receipt.json` 分别记录动画回调、折线 SVG 路径变化和同一动画时隙的最新提交。另查进程树 RSS 和图表截图。
- **完整性** 用独立 Raw 连接核对输入字节连续性、SHA-256、两处游标的事件及字节区间，封存后从磁盘[逐条回放](../../crates/host/tests/support/rx_recording.rs)，核对会话、记录序号、连续字节区间和四项写入水位。`host-receipt.json` 中 `readBack` 的记录数、字节数与摘要须对应 `rawEvents`、`rawBytes` 和 `rawSha256`。全量参考值为每通道 1,032,768 点、506 个 RX 事件、8,262,144 字节。

**2026-12-13 Windows 受控复验。** 同一入口用 32,768 点预跑，再做两轮全量复验，均设置 `SWB_LIVE_CHART_VERIFY_SOURCE=1`。全量每通道累计 1,032,768 点，保留最新 1,000,000 点。506 条 RX 记录和 8,262,144 字节独立读回，四项水位都为 506。回放、Raw 和发生器的 SHA-256 均为 `2cee420f2ea20a3c1ce1e240db9b0a3afbcddf20ed4cdad124684ebc8ceaf83e`。末点定位至事件 507 的 `[8262136, 8262144)`。首次填充阶段两轮分别为 9.62 和 9.57 秒。折线更新 434 和 435 次，间隔 P95 为 32.7 和 33.6 毫秒，最长 183.9 和 115.5 毫秒。两轮动画回调间隔 P95 均为 16.7 毫秒。该专项使用工作台实时字段图，随包参考图表的签名升级单独验收。

### 按问题选择诊断开关

常规测量保持终端实时显示，关闭额外探针。[Host 夹具](../../crates/host/tests/support/live_chart_workload.rs) · [浏览器脚本](../../e2e/paired-browser-live-chart.mjs) · [历次实验与取舍](https://github.com/YanChao001/serial-workbench/blob/3b90a1f6de14c7e67e5fda100f34e043beb04614/docs/acceptance.md#实时字段图表viz-02)

| 设置                               | 观测内容                                                                                                              |
| ---------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| `SWB_LIVE_CHART_ABSOLUTE_PACING=1` | 相对等待改为 16 ms 绝对节拍。跳过已过期的节拍，保留全部数据                                                           |
| `SWB_LIVE_CHART_PHASES=1`          | 按采样数匹配 Raw 往返、Worker 读页与解码、预览返回和 DOM 提交                                                         |
| `SWB_LIVE_CHART_NETWORK=1`         | 按游标对齐 CDP 完整消息、`MessageEvent.timeStamp` 和页面观察时间。各端独立计算相邻批次间隔                            |
| `SWB_LIVE_CHART_NETLOG=1`          | 同时启用 CDP，对照网络进程帧头与完整消息间隔。分片取最后一片                                                          |
| `SWB_LIVE_CHART_PROFILE=1`         | 采集渲染进程 CPU profile                                                                                              |
| `SWB_LIVE_CHART_LAYOUT=1`          | 统计布局、样式重算和主线程任务，布局与样式耗时单位为秒                                                                |
| `SWB_LIVE_CHART_RENDER_TRACE=1`    | 在 `render-trace.json.gz` 按 `swb-live-chart-sampling-start` 对齐布局、字形整形和绘制，汇总见 `timing.renderingTrace` |
| `SWB_LIVE_CHART_FREEZE_TERMINAL=1` | 冻结终端显示，保留 Host 输入、图表独立 Raw 和录制                                                                     |
| `SWB_LIVE_CHART_HIDE_INLINE_RX=1`  | 仅隐藏接收区行内正文，保留更新和长记录摘要                                                                            |
| `SWB_LIVE_CHART_INPUT=1`           | 交替发送 Tab 和 Shift+Tab 共八次，记录键盘派发与控制端往返                                                            |
| `SWB_LIVE_CHART_COMPOSITOR=1`      | 用 64 位 ID 匹配渲染提交、Viz 聚合和整个浏览器表面的交换确认                                                          |
| `SWB_LIVE_CHART_SURFACE=1`         | 从合成表面 PNG 裁出折线中段，以像素变化核对实际图像更新                                                               |

### Raw 投递计账与录制异常取证

Raw reader 用空 Base64 字段计算 IPC 封装，再加入已知的正文编码长度。持队列锁期间省去一次完整 Base64 的 JSON 扫描。预算以实际序列化交叉核对，覆盖要补位的载荷、16 KiB RX、转义及多字节元数据、TX 意图和 TX 回执。Raw 额度与录制完整性合计 65 项集成回归通过，百万条压力项按默认配置跳过。另通过录制入队前撤权的定向用例。

以 `3e5f8126` 为基线、`63a06ba0` 为候选，在 Windows 的同一 Chromium 和生产界面上按基线、候选、候选、基线交叉运行。四轮均核对四通道各 1,032,768 点、506 个 RX 事件、8,262,144 字节、独立 Raw、封存和末点字节回跳。图表 Raw 到达间隔 P95 为基线 31.4–34.0 ms、候选 30.8–31.5 ms。折线路径更新 P95 为基线 33.3–34.4 ms、候选 31.2–34.1 ms。这两组的延迟区间重叠。四轮均未重现录制溢出。

基准若在负载采样中看到录制终止，会尽量将所有者错误码、录制水位和阶段资源快照保存到独立输出的 `host-failure-receipt.json`，仍按失败退出。

一次基线在同步 222 条后报 `READER_OVERFLOW`，同条件复跑通过，根因待查。另设 2 MiB 容量、零预留时触发 `CAPTURE_IO_FAILED`，该轮只验证失败收据。[溢出记录](https://github.com/YanChao001/serial-workbench/blob/3b90a1f6de14c7e67e5fda100f34e043beb04614/docs/acceptance.md#收窄壳层样式匹配范围) · [计账与容量对照](https://github.com/YanChao001/serial-workbench/blob/3b90a1f6de14c7e67e5fda100f34e043beb04614/docs/acceptance.md#raw-投递计账与录制异常取证)

### T06 签名软件负载

候选 `63a06ba0b7ceaebd2f4d2295b8a16b3272ab92b5` 的签名 T06 标准软件负载另经原生作业复验。表中每个目标均完成六个场景及 18 项断言。独立比对了生产端、快速 Raw 读者、录制与签名解析器的字节和摘要，并核对慢读者缺口、派生游标恢复、队列预算和全部受管进程退出。Ubuntu 保持独立断网命名空间。

| 目标                | 负载时长（秒） |  接收字节 | 派生样本 | 控制往返 P95（毫秒） | 原始归档                                                                                              |
| ------------------- | -------------: | --------: | -------: | -------------------: | ----------------------------------------------------------------------------------------------------- |
| Windows x64         |        600.107 | 6,911,952 |      598 |               12.568 | [收据](https://github.com/YanChao001/serial-workbench/actions/runs/48963085088/artifacts/16613126145) |
| Ubuntu x64          |        600.043 | 6,911,238 |      600 |                1.482 | [收据](https://github.com/YanChao001/serial-workbench/actions/runs/48963085088/artifacts/16612815707) |
| macOS Apple Silicon |        600.104 | 6,910,959 |      541 |                3.615 | [收据](https://github.com/YanChao001/serial-workbench/actions/runs/48963085088/artifacts/16613171086) |
| macOS Intel         |        600.173 | 6,911,735 |      549 |                5.939 | [收据](https://github.com/YanChao001/serial-workbench/actions/runs/48963085088/artifacts/16613069777) |

Intel macOS [首轮](https://github.com/YanChao001/serial-workbench/actions/runs/48963085088/artifacts/16612207968)在准备专用 Host 和控制客户端时超时，未进入 T06 采样。仅重跑同一候选的 Intel 作业后通过，表中列复跑结果。

## 连续接收正文布局（VIZ-02、DISP-15）

**先独立运行，再测并发。** 2026-12-13，Windows 真实 Host 与降速四倍的配对 Chromium 每轮接收 192 批，共 49,152 字节。与全套浏览器回归并发时，两例收满后才恢复或读取冻结计数，未通过交互时序。保留失败收据，不能用独立轮覆盖并发结果。

手动冻结复用只读快照。[组件回归](../../src/features/workbench/stream-view.test.tsx)验证同一快照冻结和恢复的额外解码从两次降为零。单独运行 `cargo test --locked -p serial-workbench-host --test device_runtime_host paired_browser_reconnect::paired_browser_ -- --ignored --test-threads=1` 前先构建 `pnpm build:web`。前后两版各通过五例，字节摘要一致。末批到完整正文的延迟在仅接收时为 718、620 毫秒，并行录制时为 1,560、976 毫秒。后一版录制时仍有两次输入到下一帧达到 100 毫秒。每版各一轮，继续观察负载下的响应。

**慢视图与控制响应。** 构建 `pnpm build:web` 后运行 `pnpm test:browser e2e/browser/receive-layout-cost.spec.ts --grep "slow receive view" --workers=1 --repeat-each=2`。无头 Chromium 在四倍 CPU 降速下独立投递 192 批 × 256 B。检查冻结时显示不变、接收继续、恢复前后可编辑，最后以 HEX 摘要核对 49,152 B。用 `receive-slow-view.json` 分别查看实际到达、事件排队、下一帧与末批呈现，不能把定时器间隔当作实际吞吐。

2026-12-13 在 Windows 上复测两轮，字节摘要一致。投递耗时 9.56 和 9.45 秒，最后一批到正文出现为 181 和 382 毫秒。两轮最长帧间隔均在最后 16 KiB。此项仅覆盖软件夹具。

同日各做两轮调度对照。基线累计布局 4.18–4.71 秒，末批延迟 286–322 毫秒。合并到后台任务后布局降至 2.57–3.59 秒，末批延迟却达 1.89–3.85 秒。限制在两次动画回调内合并后布局为 2.62–3.09 秒，末批仍需 441–588 毫秒。两种方案均未采用。

**真实 Host 持续接收（PERF-02）。** 沿用[受控重连环境](./connections.md#自动重连conn-07)，将 `SWB_TEST_RECEIVE_BROWSER_OUTPUT` 设为本次独立收据目录的绝对路径。运行 `cargo test --locked -p serial-workbench-host --test device_runtime_host paired_browser_reconnect::paired_browser_receives_while_control_stays_responsive -- --ignored --exact --test-threads=1`。内存对端按 20 ms 目标间隔送入同一份样本，独立 IPC 客户端查询 `session.metrics`。浏览器四倍降速，冻结显示期间继续输入，恢复后核对正文、末行和 HEX。读 `host-receipt.json` 中的控制响应与实际送入时刻，读 `browser-receipt.json` 中从最后一批消息到正文完整出现的时长。跨时钟估计见下表，单次查询的 2 秒超时只用于识别卡死。完整 T06 负载与长稳另验。

**交叉复测。** 默认使用 `dist-web`。构建对照版本时可把 `SWB_TEST_PAIRED_ASSETS` 设为各自静态产物目录的绝对路径，保持 Host 二进制和输入相同。每轮单独留存两份收据，交替运行，不同时编译或压测。

**同负载并行录制。** 将 `SWB_TEST_CAPTURE_BROWSER_OUTPUT` 设为新的收据目录绝对路径，将上一条命令中的用例名换成 `paired_browser_reconnect::paired_browser_records_while_control_stays_responsive`。浏览器在首批到达后开始输入，通过空格键冻结和恢复，全部按键必须在投递期间发生。若操作断言失败，查看 `receive-timing.json` 中各次输入对应的批数和时点。若 Host 已完成核对，但第二次校时未完成，`host-failure-receipt.json` 单独保留失败阶段、原因、首次校时样本和已核验的 Host 数据。不得据此计算跨时钟延迟或判定场景通过。

对照 `host-receipt.json` 的 `recording` 与浏览器收据。检查停止请求接纳、停止操作终态和原录制终态的分别用时。独立验证并分页读回 192 条记录，四项水位均为 192，来源、字节区间及 SHA-256 与输入和浏览器一致。录制停止后释放队列，浏览器退出后读者预算回到基线。会话未关，源缓冲仍保留。

**持续接收中途停录。** 复用并行录制命令和新的收据目录，改跑 `paired_browser_reconnect::paired_browser_stops_recording_during_receive`。写入至少 96 批时，独立 IPC 客户端请求停录。接纳及原录制、停止两笔终态共用 8 秒防阻塞时限。两笔操作须指向同一录制、固定版本和摘要。按实际封存批数读回连续前缀，核对四项水位和 SHA-256，允许停录在途的批次写入。

查看 `stop-during-receive/` 下的收据。两笔终态到达后，对端还须送入新数据。要求同一会话代次的后续采样满足 `bytesSentByStop < rxProgressAfterStop.rxBytes < 49152`，最终浏览器完整收到 192 批，录制队列和读者占用分别回到基线。浏览器在供数期间编辑、冻结和恢复。该测试不测界面停录按钮时延。

2026-12-13 在 Windows 用 [#381](https://github.com/YanChao001/serial-workbench/pull/381) 的 `c43b82a9` 连续复验三轮。依次封存 101、100、100 批，两笔终态后再送入 74、73、80 批，每轮均收齐 49,152 字节。控制查询 P95 为 8.83–19.28 ms。[T06 固定负载](./host.md#四目标签名解析器组合负载)另核对慢读者、队列峰值和录制预算。

**投递与呈现分段计时。** 只在负载前后校准。每次用测试进程的单调时钟包住一次页面 `performance.now()` 采样，前后各五次。每组取往返最短的一次，两组偏移的最小下界与最大上界组成 `hostMinusPageMs`。从 `host-receipt.json` 的 `clockSamples` 可复算估计范围。未计入页面计时取整、过程漂移或线程抢占，区间仅供定位。

供数起点取内存对端成功入队后的打点，按每批末字节匹配页面收到并解析的 WebSocket 消息。页面首次观察到完整 DOM 记为正文完整，此后的动画回调另记为 `lastToNextFrameMs`。两者均不能证明物理屏幕已显示。Windows 上四倍降速、192 批并行录制的四轮复验如下，单位为毫秒。

| 轮次 | 供数到页面 P95 |  末批供数到页面 | 末批到达页面后到正文完整 | 末批供数到正文完整 |
| ---- | -------------: | --------------: | -----------------------: | -----------------: |
| 1    |    454.7–455.4 | 1,527.7–1,528.4 |                    275.0 |    1,802.7–1,803.4 |
| 2    |    558.7–559.4 |       13.8–14.5 |                  1,023.7 |    1,037.5–1,038.2 |
| 3    |    792.8–793.5 |     792.8–793.5 |                    521.4 |    1,314.2–1,314.9 |
| 4    |    803.2–804.0 |     466.7–467.5 |                  1,379.0 |    1,845.7–1,846.5 |

四轮 Host 控制查询 P95 为 8.38–10.48 毫秒，录制全部读回，零发送，退出后读者和队列占用归零。一次早期复测在恢复后先等待按钮断言，最后两个字符到第 192 批才输入，未通过。改为恢复后立即输入再核对按钮，冻结与恢复批数按实际事件记录。四轮最后输入分别在第 92、97、124、118 批。保留全部输入必须发生在投递期间的断言。

**接收历史编码。** [历史缓冲测试](../../src/lib/receive-history.test.ts)每追加 256 B 就读取快照，逐批比对正文和原始字节。连续 192 批仍在同一段内，复用前一快照完整的 Base64 组，只重算尾部最多两个字节和新增数据。裁掉段首后从保留字节重新编码。该样本送入 `btoa` 的累计字节数从 4,743,168 降至 49,344。这项计数不含浏览器解码与布局。

Windows 受控并行录制在编码调整前后各测三轮。控制查询和停止按 Host 时钟计时，正文延迟按页面时钟计时。样本少且有波动，仅用于后续对照。

| 轮次   | 控制查询 P95   | 停止接纳       | 两笔终态均已观察到 | 末批到完整正文 |
| ------ | -------------- | -------------- | ------------------ | -------------- |
| 调整前 | 7.19–14.50 ms  | 17.09–22.04 ms | 245.28–307.53 ms   | 2.16–5.76 s    |
| 调整后 | 10.29–14.93 ms | 17.11–18.34 ms | 226.61–228.25 ms   | 2.58–3.31 s    |

**排版对照。** 仅凭字节完整不能判定显示达标。按换行拆成独立排版块后，三轮并行录制的末批延迟中位数从 2.72 s 降至 2.66 s，但同宽二进制样本的正文从 17,539 px 增至 17,581 px。只靠尺寸变化跟随、扩大后续分段或用 `contain: inline-size` 也未获得稳定收益。将 `overflow-wrap` 从 `anywhere` 换成 `break-word`，交错测量四次。固定帧追加到读出行高的累计耗时中位数在 1,040 px 宽时从 800 降至 749 毫秒，522 px 宽时从 573 增至 601 毫秒。保留原排版。

临时计时发现后台任务曾等待 1.61 秒，节点追加后同步跟随末行也曾用时 0.93 秒。Windows 四倍降速、192 批并行录制的两轮中，分段追加后首次读取 `clientHeight` 分别最多等待 659 和 852 毫秒。随后设置 `scrollTop` 单次均不足 1 毫秒。首次读取可能触发此前积累的排版，不能将全部耗时归于属性读取。

对未换行的末节点试过满 256 个代码单元便改用新节点。交叉各三轮，首批到完整正文的中位数从 5.58 秒变为 5.67 秒，最长动画回调间隔中位数从 727 毫秒变为 735 毫秒。六轮录制均完整，保留原追加方式。

浏览器夹具用 `pnpm test:ui e2e/browser/receive-layout-cost.spec.ts --workers=1 --repeat-each=3` 比较 1 KiB 多语言 UTF-8、16 KiB 多语言 UTF-8 和 16 KiB 四通道固定帧按文本显示。检查完整正文、跨批 UTF-8 解码、选区和末行跟随。`receive-layout-cost.json` 分别记录观察到完整正文的时点、动画回调间隔，以及 Chromium 样式和布局累计用时。正文的观测时点取 DOM 内容一致的首个动画回调。

[浏览器验收用例](../../e2e/browser/receive-layout-cost.spec.ts)还需核对四档缩放下的分隔线、时间戳、末行对齐，以及切换 ANSI、字符映射和搜索后正文是否完整。

### 优先响应输入的长正文追加

工作台在支持任务优先级的浏览器中，对实时跟随且含较多控制或替代字符的大段普通 RX 文本，先按原有换行显示一小段。首次显示的大块文本仍在后台分段追加。已有正文需要追赶新数据时，改用 `user-visible` 优先级，每段从 4,096 个 UTF-16 代码单元处向后找换行。正文沿用相邻文本节点及原有字号、换行、选区和末行跟随。停止跟随、冻结或打开搜索时同步补足当前正文，清空、来源替换和卸载取消旧任务。独立块和字体别名对照仍有像素或选择差异，保留原字体和行内排版。 [呈现实现](../../src/features/workbench/receive-text.tsx) · [浏览器任务优先级](https://developer.mozilla.org/en-US/docs/Web/API/Scheduler/postTask)

**持续追加复验。** 2026-12-13 在 Windows 上按原版、候选、候选、原版、原版、候选的顺序复跑上述四倍降速和并行录制。两版均逐条核验 192 条记录，四项水位均为 192，摘要一致。下表列各三轮的中位数与范围，单位为秒。

| 页面时钟指标     | 原版              | 短分段候选        |
| ---------------- | ----------------- | ----------------- |
| 首末批到达跨度   | 4.19（4.08–5.07） | 5.28（4.51–5.48） |
| 首批到完整正文   | 6.08（5.44–7.06） | 5.61（5.59–6.31） |
| 末批到完整正文   | 1.89（0.36–2.98） | 0.30（0.12–1.81） |
| 最长动画回调间隔 | 0.96（0.91–1.12） | 0.82（0.67–0.90） |

**已有正文的分段门槛。** 保留首次显示的 8,192 个代码单元，单独把后续门槛降到 4,096，且首个合格换行后至少还剩 2,048 个单元。按原版、候选、候选、原版、原版、候选、候选、原版的顺序交错复验。八轮各读回 192 条完整录制，摘要一致。下表给出中位数和范围，单位为毫秒。供数到正文按两次时钟校准所得区间的中点估计。

| 指标               | 原版                 | 降低门槛             |
| ------------------ | -------------------- | -------------------- |
| 首批到完整正文     | 6,309（5,398–8,664） | 6,261（5,993–6,754） |
| 末批供数到完整正文 | 2,021（1,142–4,538） | 2,031（1,736–2,432） |
| 累计排版耗时       | 3,157（2,771–4,511） | 3,149（2,915–3,718） |
| 最长动画回调间隔   | 792（765–1,029）     | 876（530–1,596）     |

降低门槛未稳定缩短追赶时间，候选最长间隔曾达到 1.60 秒。保留原门槛。原版也出现过末批供数后 4.54 秒才追平的情况，继续按投递与呈现两段定位。

检查[浏览器收据](../../e2e/browser/receive-view.ts)的 `deliverySpanMs`、`firstBatchToTextMs` 和 `lastBatchToTextMs`。结合 `textProgress` 首个样本与 `expectedCodeUnits` 判断末批后还剩多少正文。投递跨度变长，只看末批会高估改善。候选仍有长帧，另一次短测恢复按钮到动画回调用了 338 毫秒。实际呈现和屏幕帧率仍需在真实窗口核对。

**编码菜单对照。** 2026-12-13 的无头预跑中，192 批数据到达期间，关闭的收发编码菜单合计重复渲染 93 次。稳定回调并缓存菜单后为零。去掉计数代码，按原版、候选、候选、原版、候选、原版、原版、候选交替运行真实 Host 和并行录制。原版通过 3/4，候选通过 2/4。原版一轮、候选两轮的末段按键都晚于正文完整，其中候选一轮的恢复操作也晚至第 192 批。失败轮没有完整的录制核对收据。五轮通过的场景均独立读回 192 条记录。未证实末段输入得到改善，保留原实现。

**末段输入。** 另设 `SWB_TEST_RECEIVE_TAIL_INPUT=1` 运行上述并行录制。收满至少四分之三后，向草稿再输入一个字符并点击草稿框，不发送。核对 `tailControls` 的按键、指针按下、实际批数及下一次动画回调。若首次按键晚于全文，重测，不计入负载期响应。Windows 三轮按键和点击分别落在第 158、161、152 批。事件到下一次动画回调分别为按键 60、29、49 毫秒，指针 8、40、10 毫秒。三轮原始字节、录制和零发送检查通过。

在投递前读取草稿框位置，将四分之三进度确认和开启采样合并为一次页面调用。仍按可信事件和实际目标检查。Windows 四轮中，按键和点击分别落在第 163、160、156、151 批，按键到下一次动画回调用时 32、23、236、222 毫秒。四轮均独立核对 192 条录制。另用隔离页面拦下字符 `x`，按预期触发草稿不符，Host 失败收据保留了四项水位 192，未生成成功收据。

**定位长帧。** 设置 `SWB_TEST_RECEIVE_LONG_FRAMES=1` 后，配对接收场景复用[回放长帧观察器](../../e2e/paired-browser-frame-probe.mjs)。对齐页面事件时给每个 `startMs` 加上 `frameProbe.pageStartMs - pageStartMs`。对照按键的 `eventMs`、`deliveredMs`、`nextFrameMs` 和脚本的 `forcedStyleAndLayoutMs`，区分事件排队和回调前等待。无支持时 `longFrames` 为 `null`。观察器不额外读取布局或复制正文。

两轮最长帧分别为 606、577 毫秒，脚本内样式与排版占 478、506 毫秒。另做三轮临时计时，布局累计 3.02–3.29 秒，正文追加后首次读取视口高度单次最多等待 724 毫秒。尺寸观察回调触发的跟随每轮累计约 2 毫秒。其中一轮已发布第 192 批，页面仍先显示第 172 批，用时 360 毫秒才追到下一次提交。该现象并非每轮都有，避免据此跳过正常的中间追加或跟随。

**追加与跟随对照（2026-12-13）。** 在相同受控对端、四倍降速、并行录制和长帧观察下，每版各跑三轮，轮换先后。原版从首批到全文的中位数为 6.07 秒，末段按键到下一次动画回调为 26–83 毫秒。把不足 256 个码元的末尾残段合入前一任务后分别为 6.13 秒、27–340 毫秒。按帧合并中间滚动测量时，仅两轮通过，另一次恢复后的输入晚至第 192 批。九轮均读回 49,152 字节，写入、刷新、同步与核验水位均为 192。保留原分段与末行跟随。

**首次大块输入。** Windows x64 无头 Chromium 156.0.8078.4 在 1240 × 760 下交叉测量 48 KiB 连续固定帧。输入等待缩短，完整正文显示仍需优化。

| 指标（ms）             |        基线 |    分段追加 |
| ---------------------- | ----------: | ----------: |
| 键盘往返               | 581.8–666.3 | 156.9–333.1 |
| 鼠标往返               | 581.2–665.5 | 156.4–332.5 |
| 最长帧                 | 550.0–633.2 | 183.3–200.0 |
| 完整正文出现后的下一帧 | 599.9–716.6 | 699.9–766.6 |

最终候选切换 ANSI、字符映射或搜索时会补足待显示的正文。签名 TCP 回环复验中，四通道点数、独立 Raw、末帧来源和封存核对通过。**折线更新间隔 P95 为 49.6 ms，动画回调间隔 P95 为 16.7 ms**。[布局实验](https://github.com/YanChao001/serial-workbench/blob/3b90a1f6de14c7e67e5fda100f34e043beb04614/docs/acceptance.md#连续接收正文布局viz-02disp-15) · [输入与完整性复验](https://github.com/YanChao001/serial-workbench/blob/3b90a1f6de14c7e67e5fda100f34e043beb04614/docs/acceptance.md#优先响应输入的长正文追加)
