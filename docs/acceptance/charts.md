# 实时图表与接收性能验收

[专项验收目录](../acceptance.md) · [测试环境](../testing.md) · [需求账本](../feature-status.json)

[字段折线降采样](#字段折线降采样viz-02) · [长录制字段图表](#长录制字段图表viz-02) · [字节字段图表联动](#字节字段图表联动viz-16) · [实时字段图表](#实时字段图表viz-02) · [连续接收正文布局](#连续接收正文布局viz-02disp-15) · [Raw 投递取证](#raw-投递计账与录制异常取证)

## 字段折线降采样（VIZ-02）

测试用 `pnpm exec vitest run src/features/workbench/field-chart-trace.test.ts src/features/workbench/field-chart-model.test.ts src/pages/overview.test.tsx` 核对 LTTB 点位、段边界、极大有限值和单通道百万点的选点数量。实际实时字段图表与回放入口用 `pnpm test:ui e2e/browser/replay-layout.spec.ts e2e/browser/framing-tool.spec.ts --grep 'replay chart traces|scans only visible receive data' --workers=1`。回放从 46 个有效点绘制 32 个，曲线仍分两段，统计保持 1 / 47 缺点。CSV 保留全部有效记录，游标能定位压缩曲线对应的原始帧及跨记录字节。

本机 Windows x64、Intel Core 7 250H、Chromium 156.0.8078.4 环境，对预先构造的单通道 1,000,000 点连续快照选取 640 点。预热 10 次后测量 60 次，选点耗时中位数 3.9 ms，P95 为 4.3 ms，最长 4.6 ms。原始计时见 `.cache/field-trace-lttb/million-point-chromium.json`，SHA-256 为 `120e5781eeab9db8f8281c5f61778a80544f2ca7f3bc125acfe8e93da1c8abea`。测量区间为选点计算，持续收发、派生留存、全进程 RSS 和实际绘制帧时按 T06 继续验收。 [交付 PR #259](https://github.com/YanChao001/serial-workbench/pull/259)

## 长录制字段图表（VIZ-02）

在回放「浏览归档」，选定源和起始字节并扫描固定帧，填写字段定义后使用「绘制字段」。在「录制范围」选择帧数，从当前归档页向后读取，绘图区一次显示至多 4,096 个连续位置。游标显示该帧的原始记录序号和半开字节区间。每次最多请求 1,000,000 个固定位置且对应至多 64 MiB 的源字节范围，Worker 以每位置 25 字节的列缓冲保存数值、两端记录号和断点。归档读取代次、序号、内容权限和边界沿用回放权限。

Windows x64 无头 Chromium 产品夹具用 86 个数据归档页送入 1,000,000 个位置。Worker 接合跨页固定帧，保留 999,999 个有效点和一个缺口，核对首段与末段的 64 位原始字节位置。撤权后图表及缓存收回。用 `pnpm test:ui e2e/browser/replay-range-chart.spec.ts e2e/browser/replay-layout.spec.ts --grep 'recording range|replay chart traces|indexed replay displays' --workers=1` 复跑。单测包含旧读取代次、迟到页的取消与配置边界。

Windows x64 真实 Host 与配对 Chromium 在百万行工具的 512 条预跑中追加了录制范围验收。先构建 `dist-web`，设置 `SWB_MILLION_ROWS_PILOT=512`、`SWB_REPLAY_RANGE_PILOT=1` 及新输出目录，再运行[百万行配对验收](./archive.md#大缓冲渲染与百万行基准disp-15perf-06)的 Host 命令。读取、解析和首次绘图耗时约 1.42 秒。核对最后一帧的原始记录 512、字节区间 `[5621, 5632)` 及数值。真实配对收据位于 `.cache/replay-range-chart/paired-20261208-010945/browser-receipt.json`，SHA-256 为 `fac8706337ee90f1fd738bcc1bac345c8a5ee9b68edf48c3607a8132a6af18bc`。持续绘制帧时与完整进程树 RSS 仍按 T06 继续验收。 [交付 PR #260](https://github.com/YanChao001/serial-workbench/pull/260)

## 字节字段图表联动（VIZ-16）

在串口工作台扫描固定帧并填写字段定义，展开「实时字段图表」。暂停跟随可用键盘移动游标。选中图点后点「在接收视图中显示字节」，工作台在 HEX 视图中选中该帧对应的原始区间。跨接收块时核对两端事件。留存缺口会提示无法定位，撤权会清除图表。离开有改动的字段定义沿用未保存工作确认。

用 `pnpm test:ui e2e/browser/live-field-chart.spec.ts e2e/browser/framing-tool.spec.ts e2e/browser/replay-layout.spec.ts --grep 'live field chart rolls|structured field table follows|scans only visible receive data|replay chart traces' --workers=1` 复跑。Windows x64 无头 Chromium 四项通过。实时图表的两个通道各采样 1,000,008 点，核对滚动留存、暂停、窄窗键盘游标与已淘汰来源。确认期间撤权会清除曲线、关闭独立读者并撤销待交接选区。恢复采样后所选字段值为 1 和 32,766，事件区间 `[3, 5)`、字节区间 `[4, 8)` 对应精确选中的 `00 01 7F FE`。分帧与回放同时复验字段表、压缩曲线、原始字节的双向定位、缺口和跨录制记录选区。另有 83 项定向 Vitest 通过，覆盖 64 位偏移、配置与时钟身份、缺口和留存。

候选 `dd00671d` 在 Windows x64 通过真实 Host、签名 TCP 回环和配对 Chromium。按下节四通道 Host 用例运行，增加环境变量 `SWB_LIVE_CHART_VERIFY_SOURCE=1`。四通道各 1,032,768 点、506 个 RX 事件、8,262,144 个原始字节及完整录制均核对通过。最后一个采样点通过确认返回接收视图，选中事件 507 的 `[8262136, 8262144)`，HEX 为 `C2 3F 3D C0 4F B9 85 A1`。收据与选区截图保存在 `.cache/live-chart-benchmark/viz16-live-source-20261208-070836/`。Chromium 与 Host 收据的 SHA-256 分别为 `e2578f83aeff770877da0e4647e4cd5e8cc7d88ac7cf09d391802da95daa49f7` 和 `fda2e738a7b8d286c7fcc2a894853c04569b2d515acaa13ef34eab342d3a2967`。正式发行继续验收。 [交付 PR #278](https://github.com/YanChao001/serial-workbench/pull/278)

## 实时字段图表（VIZ-02）

在串口工作台的分帧工具扫描无头尾标记、无空闲断帧条件的固定长度 RX 帧，填写等长字段定义，展开「实时字段图表」并开始采样。图表用已核对的起始帧定位授权 Raw 读页，最多选 4 个数值字段。Worker 为各通道保留最近 1,000,000 个位置，图表最多绘制连续 4,096 个位置。两通道列缓存占 41,000,000 字节，四通道占 57,000,000 字节，额外运行开销用 RSS 单独测量。暂停跟随期间继续采样，恢复后回到最新窗口。游标可读到原始事件和半开字节区间。已知接收缺口分段显示，撤权时清除缓存和图表。

Windows x64 无头 Chromium 用 `pnpm test:ui e2e/browser/live-field-chart.spec.ts e2e/browser/replay-range-chart.spec.ts e2e/browser/framing-tool.spec.ts --grep 'live field chart rolls|recording range decodes|structured field table follows' --workers=1`。实时测试经 168 个夹具 Raw 数据页将 1,000,000 个固定帧送入真实 Worker 和浏览器图表，核对双通道、跨事件帧、滚动淘汰、暂停与恢复、精确来源和撤权清除。另用 `cargo test --locked -p serial-workbench-host --test stream_budget host_raw_read_credit_and_close_use_real_dispatch_and_writer -- --test-threads=1` 核对真实 Host 的 Raw 读页、预算与资源释放。

Windows x64（Intel Core 7 250H，Chromium 156.0.8078.4）在 940 × 680 下记录首次采样至末帧来源显示期间的浏览器 `requestAnimationFrame` 间隔。共 103 个采样间隔，中位数 50.0 ms，P95 66.7 ms，最长 66.7 ms。原始计时见 `.cache/live-field-chart/browser-candidate/live-field-chart-live-fiel-50e62-r-an-independent-Raw-reader-chromium/live-chart-timing.json`，SHA-256 为 `750b152f8240577f1cfbc3819961ae8dc9ecade69bc2908e8798affca3ae7339`。同一无头场景在 550 × 560 下验证图表改为单列、无横向溢出并可通过键盘移动游标。真实 Host 组合负载下的帧时间、全进程 RSS、适用平台与发行仍需取证，当前帧间隔未达到 T06 的 60 FPS 目标。 [交付 PR #261](https://github.com/YanChao001/serial-workbench/pull/261)

配对专项使用独立 Host profile、已验证的固定 Node、随包签名 TCP 和分帧插件。先准备 [固定 Node](./extensions.md#签名运行时与-sdk)并运行 `pnpm build:web`，将 `SWB_LIVE_CHART_OUTPUT` 设为新的绝对证据目录，再运行下列命令。测试隔离构建时，可将 `SWB_LIVE_CHART_ASSETS` 指向另一个已构建的绝对目录。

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

### 固定发送节拍与折线更新

Windows x64 无头 Chromium 使用 `ab09b898` 的构建，与最多合并四个已排队 Raw 批次及按预览截止时间补偿的两个候选对照。相对节拍做六轮正反序比较，另做三轮绝对节拍常规比较及两轮分段诊断。11 轮均核对四通道各 1,032,768 点、506 个 RX 事件、8,262,144 个原始字节、独立 Raw、两处来源和录制封存。

相对节拍实测为每秒 52.5–54.2 批。固定节拍常规对照为每秒 61.5–61.9 批，基线、合批和截止时间候选的折线 DOM 更新间隔 P95 分别为 49.5、51.1、53.9 ms。在采用动画帧时间戳判定首次时隙的这批对照中，三者分别为每秒 26.2、24.3、24.2 个带新增采样的时隙。两轮固定节拍分段诊断的 Raw WebSocket 到达间隔 P95 为 38.2 和 38.4 ms，Worker 内部读页为 0.8 和 0.9 ms，浏览器观察到的读页往返为 16.3 和 21.1 ms。两种性能候选均已撤回。已经稳定超过每秒 60 批的对端发送仍出现约 50 ms 的折线更新尾部，继续检查发送至 Raw 到达的分段排队，以及从 Worker 返回到图表提交的刷新延迟。

逐轮原始回执、构建摘要与指标索引为 `.cache/viz-chart-throughput/comparison.json`，SHA-256 为 `967de04dd009563becee0f554b88b068315dcb8f2b25530fa30042211fbad73b`。 [真实 Host 回归](../../crates/host/tests/support/live_chart_workload.rs) · [浏览器回归](../../e2e/paired-browser-live-chart.mjs)

采样在配置边界停止时，读取器等待最新游标版本的预览再退出。定向测试在旧版只看到版本 0 的有效采样，修复后看到版本 0 和 2，并核对超过 JavaScript 安全整数范围的精确字节位置、边界前的 Raw 额度和订阅回收。14 项定向 Vitest、实时百万点图表和长录制百万点回放的 2 项无头回归均通过。 [边界回归](../../src/features/workbench/live-field-chart-reader.test.ts)

最终构建用固定节拍再跑两轮，通过原字节、四通道点数、游标来源和封存复验。诊断轮按序号和字节区间匹配 489 个浏览器 Raw 批次，相邻批次的对端发送、Host 采集、浏览器 Raw 观察间隔 P95 分别为 21.6、25.0、35.5 ms，Worker 页内工作 P95 为 0.8 ms，匹配到的预览返回到折线提交 P95 为 28.7 ms。各段分别计时。关闭诊断后，实际折线更新间隔 P95 为 47.9 ms，每秒约 36.4 个动画时隙观察到新路径，仍待核对目标帧率。最终构建、两轮回执与匹配明细见 `.cache/viz-chart-throughput/verified.json`，SHA-256 为 `0dc68c1f3bc095fe94ebfbaa502ddc6faeb9282f6c2a835b05655717975092fd`。

### 配对浏览器的 Raw 消息派发

设置 `SWB_LIVE_CHART_NETWORK=1` 时，验收脚本按独立图表订阅和相邻 Raw 游标对齐 Chromium CDP、`MessageEvent.timeStamp` 与页面观察时间。CDP 事件记录 Blink 已收到的完整 WebSocket 消息，各端按自己的时钟计算相邻批次间隔。Worker 页样本同时记录首尾事件序号，折线提交只观察实际曲线路径。收据保存时间和游标，订阅标识在匹配后移除。 [浏览器验收脚本](../../e2e/paired-browser-live-chart.mjs)

设置 `SWB_LIVE_CHART_NETLOG=1` 时同时启用 CDP，按消息类型、字节数及顺序，将同一图表 Raw 连接唯一匹配到 Chromium 网络进程的帧头。在各自的时钟上比较相邻游标的帧头和完整消息间隔。分片记录最后一片的帧头时刻。浏览器关闭后清理独立临时日志，证据只保存匹配计数和时间。 [Chromium 帧头事件](https://github.com/chromium/chromium/blob/main/net/log/net_log_event_type_list.h#L4902-L4912)

2026-12-12，Windows x64 用 `3ec3ad5d` 的前端及 Host、Chromium 156.0.8078.4、固定节拍和四通道百万点分别复验实时终端和冻结终端。两轮各匹配 489 个 Raw 批次和 488 对相邻游标。网络进程帧头间隔的 P95 均为 26.0 ms，Blink 完整消息间隔 P95 分别为 37.0 和 30.9 ms，页面观察分别为 37.0 和 31.0 ms。实时轮在网络进程观察到 28 对相邻间隔不超过 4 ms，到 Blink 增至 68 对。由此优先验证图表独立 Raw 在 Worker 中接收的路径；帧头和完整消息处于不同阶段，间隔用各自时钟计算。

两轮各通过四通道 1,032,768 点、506 个真实 RX 事件、8,262,144 原始字节、游标源字节跳转和录制封存。折线更新间隔 P95 分别为 48.6 和 38.9 ms，观察到新路径的动画时隙约为 32.8 和 38.5 个/秒。收据位于 `.cache/viz-netlog-3ec3ad5d/{live,frozen}/`。两轮 Chromium 收据的 SHA-256 分别为 `b237310861b7106bb8403bc32e36f744b9a1eeb5de78fe7d5a800714f7318dc5` 和 `5c7e588b51f10d5924ae5f250061cdd9b1a8e453f59a5180d891e062e51f147e`。

### 独立连接与 Raw Worker 对照

2026-12-12 在 Windows x64 用 `621b1857` 的 Host 和 Chromium 156.0.8078.4 固定节拍对照三种接线。原路径沿用工作台共享 Control 和 Raw。两个独立连接候选均复用同一配对身份和独立视图 Control，分别在页面和 Worker 收发及校验 Raw。Worker 还在本线程完成补页、还额度、解码和预览。正式六轮顺序为共享、独立页面、独立 Worker、独立 Worker、独立页面、共享。全部核对四通道各 1,032,768 点、506 个 RX 事件、8,262,144 字节、封存录制和实际接收区末帧来源。两轮 Worker 验证真实启动和停止后的退出。

| 接线            | 两轮折线更新间隔 P95 | 每秒观测到新路径的动画时隙 |
| --------------- | -------------------- | -------------------------- |
| 工作台共享 Raw  | 48.4、47.3 ms        | 34.0、35.7                 |
| 独立页面 Raw    | 49.6、48.3 ms        | 32.7、34.3                 |
| 独立 Worker Raw | 53.6、46.1 ms        | 33.2、39.2                 |

独立 Worker 的脚本为 1,433,520 B，gzip 后为 139,426 B。原解码 Worker 为 209,407 B，gzip 后为 48,310 B。本轮交叉对照未得到稳定刷新收益，产品保留现有接线。后续继续核对从解码预览到 SVG 提交，以及提交与接收区末行布局的竞争。原始收据和摘要在 `.cache/viz-worker-raw-621b1857/`，`summary.json` 的 SHA-256 为 `ad2a7f9f4dd1a565d0c41c687fb8ca00e737863bed7689a0d97f801976ac6652`，`worker-candidate.patch` 的 SHA-256 为 `2811c4ba9553b994650b8fc5743082aa0dcbdee272fce08e8d6f7b7804c42038`。

### 立即提交当前图表预览

读取器维持 60 Hz 的预览间隔并核对视图版本。组件收到当前版本的预览后直接提交。浏览器收据按同一采样数匹配 Worker 消息的派发时刻和 SVG 路径变更。设置 `SWB_LIVE_CHART_INPUT=1` 时，脚本在测量前半段交替发出八次 Tab 和 Shift+Tab，记录可信 `keydown` 派发时间与测试控制端的往返时间。常规帧时间测量关闭输入探针。

2026-12-12 在 Windows x64、Chromium 156.0.8078.4 上，以 `621b1857` 为基线，按基线、候选、候选、基线交叉测量。两轮基线的预览消息至路径更新 P95 分别为 25.0 和 29.6 ms，候选为 1.7 和 2.0 ms，全部路径样本均可匹配同一采样数。折线更新间隔 P95 从 50.2–54.4 ms 降至 40.8–41.7 ms，观察到带新路径的动画时隙由约 31.4–34.7 个/秒增加到 42.2–42.6 个/秒。每组 16 次 Tab 的控制端往返 P95 为 25.0 和 19.8 ms，页面派发 P95 为 4.9 和 4.3 ms。四轮的动画回调间隔 P95 均为 16.7–16.8 ms。候选两轮实际布局次数为 600 和 565，基线为 540 和 528。

各轮均核对四通道各 1,032,768 点、8,262,144 原始字节、两个游标、封存录制，以及末帧实际 HEX 选区 `C2 3F 3D C0 4F B9 85 A1`。收据汇总为 `.cache/viz-preview-input-621b1857/summary.json`，SHA-256 为 `1c42592f37ab4f0792a26b27936b79697335fa226329b41ba086cae981f862b2`。实际新路径时隙和屏幕绘制仍待达到 60 FPS 目标。

相同源码经标准 `pnpm build:web` 构建后关闭阶段和键盘诊断，两轮折线更新间隔 P95 均为 39.9 ms，每秒观察到约 42.3 和 42.4 个带新路径的动画时隙。两轮原始字节、末帧来源和封存结果一致。另通过 112 项定向 Vitest 和 3 项无头 Chromium 回归，覆盖实时和回放的百万点、来源撤权及结构化字段表。常规复验收据汇总为 `.cache/viz-preview-final-621b1857/summary.json`，SHA-256 为 `1629899a159b04a7be2163106d0ca5a8f0f6544e0a9b2dc7bf763b4287acf80d`。

### 预览节拍与合成画面

2026-12-12 在 Windows x64、Chromium 156.0.8078.4、候选 `398c5da3` 上分别做两组四轮交叉对照。固定预览截止点的两轮 P95 为 45.7 和 39.7 ms，基线为 39.3 和 39.1 ms。临近截止点时随 Raw 页提前准备预览，将两轮独立预览请求从 150 和 146 次降至 59 和 42 次。折线 P95 从 42.1–42.2 ms 变为 42.2–47.0 ms，因此两项试验均已撤回。所有轮次核对同一批 506 个 RX 事件、8,262,144 字节、末帧来源和封存录制。摘要分别在 `.cache/viz-preview-pacing-398c5da3/summary.json` 与 `.cache/viz-prepared-preview-398c5da3/summary.json`，SHA-256 分别为 `29a026c725cb919752cf942e5c235e962585a59b45ad56124dfff8caf7277078` 与 `ea359951cf3f537ad29d679b0b1dea310f8e5437bf0825c09f4dace7504e225e`。

设置 `SWB_LIVE_CHART_COMPOSITOR=1` 只采集图表 SVG 更新标记及 Chromium 合成事件。在采样时段用原始 64 位 ID 精确匹配 renderer 提交、Viz 聚合和显示交换确认，浏览器收据另记匹配线程上的反馈事件数。这些显示交换属于整个浏览器表面。Windows 实时终端的单轮 8.03 秒、四通道各 1,032,768 点测量记录了 352 次折线路径变化，401 个 renderer 表面提交全部匹配到交换确认，对应约 49.9 次/秒。交换确认间隔 P95 为 35.3 ms。原始 `compositor-trace.json.gz` 位于 `.cache/viz-compositor-position-398c5da3/compositor/`，SHA-256 为 `1ae768206a97b53320ca8aebd7463d698a82013b4209b86c2e1c03329ad365d7`。实际显示器呈现另取硬件反馈证据。 [Chromium 合成与反馈](https://chromium.googlesource.com/chromium/src/+/HEAD/components/viz/service/display/display.cc)

`SWB_LIVE_CHART_SURFACE=1` 从采样稳态抓取 Chromium 合成表面的 PNG，取 `position` 折线绘图区中段，避开游标和外框。绘图区移位、裁切或抓帧溢出时拒绝结果。停止抓帧后在独立空白页解码，收据只保留时刻、裁切和像素摘要。实时终端记录了 5.15 秒内的 259 帧，其中 233 帧与上一帧的折线像素不同，变化间隔 P95 为 50.0 ms。冻结终端记录了 6.05 秒内的 291 帧，其中 281 帧有变化，P95 为 33.3 ms。两轮均核对四通道百万点、录制和末帧源字节。抓帧时钟用于观测合成图像，实际屏幕仍按独立硬件证据验收。稳态收据汇总在 `.cache/viz-stable-position-398c5da3/summary.json`，SHA-256 为 `706db11d993cd998a4d7e6654c3ec021fb957c316e6dc6ab0d8fdc51ccd1b208`。 [Chromium 抓帧时间](https://chromium.googlesource.com/chromium/src/+/refs/heads/main/content/browser/devtools/protocol/page_handler.cc)

Windows x64 使用相同四通道百万点固定节拍，按基线、关闭 Nagle、复用未变折线图元、复用图元、关闭 Nagle、基线的顺序做六轮。两轮基线的路径间隔 P95 为 48.9 和 63.0 ms，两个候选分别为 48.4–51.3 和 48.6–48.9 ms。两轮基线的动画最长间隔为 50.0 和 416.6 ms，两个候选也分别出现 150.0 和 150.1 ms 的长间隔。两项实验均撤回，保留候选补丁供复查。

四轮浏览器诊断各匹配 489 个 Raw 批次。终端实时显示的三轮中，CDP 相邻消息间隔 P95 为 36.4–39.2 ms，页面观察间隔 P95 为 36.5–39.3 ms，页面事件时刻到观察函数 P95 均约 0.9 ms。冻结终端的一轮中，CDP 间隔 P95 为 29.7 ms，Worker 页往返 P95 由实时基线的 15.6 ms 降到 9.0 ms，预览返回到路径提交 P95 由 28.2 ms 降到 17.5 ms，折线路径更新 P95 为 39.0 ms。冻结仅作对照，正常验收保持终端实时显示。

临时 Host 写出探针分别在终端实时显示和冻结时匹配 489 个同一游标批次。写出间隔 P95 分别为 28.57 和 28.50 ms，单次授权后到 WebSocket 写完的 P95 为 1.25 和 0.94 ms。同两轮 CDP 批次间隔 P95 为 37.3 和 31.4 ms，页面观察到提交 Worker 的 P95 为 16.7 和 1.2 ms，预览返回到折线提交为 33.7 和 15.1 ms。继续追踪浏览器主线程中接收区刷新和图表提交的竞争。Host 探针及两项产品候选均只留本机复跑材料。

13 轮均核对四通道各 1,032,768 点、8,262,144 原始字节、独立 Raw、末帧来源和录制封存。另单独启用 CDP 模式，仍匹配全部 489 个批次，并从图表定位到实际接收区源字节。逐轮收据、候选补丁及临时探针摘要见 `.cache/viz-chart-websocket/summary.json`，SHA-256 为 `e5268c8e2b105f501dcca61218ab21fb638c2976bd77b00a7700cd82ac92d62d`。

### 接收区主线程与关闭会话命令

Windows x64 以同一签名 TCP 和固定节拍采集实时与冻结终端的 CPU 样本及独立渲染轨迹。实时终端在 React 提交时同步跟随末行，读取视口高度、滚动高度及正文边界。已按构建文件的位置核对该调用，直接归入该栈帧的采样累计为 1,364.3 ms，冻结轮未采到该回调。独立轨迹中，实时与冻结的布局累计分别为 881.5 与 292.0 ms，样式重算为 884.5 与 44.3 ms，主线程 Paint 为 308.6 与 287.0 ms。这里的采样与时间线分别运行，均保持原有采集和录制负载。

仅跳过已同步处理的正文尺寸通知时，两轮滚动跟随候选的折线更新 P95 为 50.7 和 49.2 ms，相邻基线为 50.3 和 51.7 ms。另一次 CPU 样本中同步跟随仍累计 1,344.5 ms，候选已撤回。

接收数据原先会让关闭会话命令注销并重新注册，进而重新发布命令目录。现沿用当前注册，点击时使用最近一次已提交的会话、动作和权限。回归确认接收数据更新不再触发重新注册，撤权和同一会话换代后旧回调退出，新回调只关闭当前代次。四轮常规对照中，基线折线更新 P95 分别为 51.2 和 54.9 ms，候选为 47.9 和 47.3 ms，最长动画回调间隔分别为 149.9、200.0 和 50.0、66.6 ms。该改动消除了命令目录的额外更新，候选 CPU 样本中同步跟随仍累计 1,363.5 ms。继续优化实时收发时的同步末行排版。

14 轮真实 Host 对照均核验四通道各 1,032,768 点、8,262,144 原始字节、封存录制及末帧来源。关闭命令对照另外验证了图表到接收区的实际原字节定位。逐轮收据和源码摘要见 `.cache/viz-terminal-main-thread/summary.json`，SHA-256 为 `b8f6b84a545cc9cbb19cf5bc52bd1bc50182ea50ef7fe0615ad55049d0022446`。 [命令注册实现](../../src/features/workbench/workspace-layout.tsx) · [工作台回归](../../src/features/workbench/workspace-layout.test.tsx)

最终运行 177 项定向 Vitest 和 21 项无头 Chromium 回归。无头用例包含工作区连接与切换、百万点图表，以及四档缩放下的接收分隔线、时间戳和末行对齐，四档逐帧漂移均为 0 CSS px。

### 长报文折叠与样式规则重算

基线浏览器轨迹中，142 个 React 调度回调各触发一次实际布局。第二次几何检查均未触发额外布局，累计约 0.74 ms。持续大块接收延长通知窗口的两轮折线更新 P95 分别为 61.8 和 49.5 ms，相邻基线为 49.5 和 49.7 ms，候选已撤回。CSS 内在尺寸补边在独立原型中从首次溢出后保持四档像素比的几何和选区相同，实际工作台的 11 项无头回归通过。其诊断轨迹仍有 133 次活跃规则集失效，实时基线为 127 次，候选已撤回。

普通 DOM 观察在实时场景未捕获到样式节点变化。Chromium CDP 探针按活动样式表匹配到反复创建的 177 字符规则，DOM 树将其定位到浏览器为原生 `details` 创建的 Shadow DOM。包含全部失效事件的轨迹超过 Chromium 缓冲区，改用常规渲染轨迹、CDP 样式表计数和有时限的 DOM 树快照分别取证。接收区与回放的长报文现用带 `aria-expanded` 的按钮控制展开，共用原有折叠区的边框、内边距、背景和圆角。HEX 复制、数值检查及选区定位从实际挂载的展开页读取字节。

最终构建的 CDP 诊断中，样式表新增和移除由基线的 129 次与 128 次降到 0。最终独立渲染轨迹中，匹配到的样式节点处理和规则集失效也为 0。四轮常规 Host 交叉对照中，基线折线更新 P95 为 49.2 与 49.5 ms，最终候选为 50.5 与 50.8 ms。同步末行布局和 60 FPS 继续验收。

2026-12-12，Windows x64 在相同真实 Host 上按基线、候选、候选、基线做四轮固定节拍对照。候选仅在缓存裁剪长 RX 记录时复用外层行节点，保留实际字节偏移和分页定位。两轮基线各有 117 和 122 次样式重算涉及 367 个元素，候选仍有 118 和 122 次。折线更新 P95 在基线为 47.4–47.6 ms，在候选为 47.1–48.9 ms，候选布局累计耗时更长，试验已撤回。四轮均核对相同的 8,262,144 原始字节、506 个 RX 事件、封存录制和末帧源字节。逐轮收据及补丁摘要在 `.cache/viz-row-shell/summary.json`，SHA-256 为 `f3c83ab80553a01e331a705cedb7d88a159f420022bfbd428d0f850aa06d6ec9`。

59 项定向 Vitest 与 9 项无头 Chromium 回归通过，涵盖键盘展开、分页、第二页 HEX 字节复制和查找、回放矩形及四档缩放的末行对齐。24 轮完整真实 Host 对照均核对四通道各 1,032,768 点、8,262,144 原始字节、末帧来源和录制封存。最终构建六轮还从图表回跳到实际接收区，核对末帧的选中字节。源码、候选补丁、临时探针和收据摘要见 `.cache/viz-follow-layout/summary.json`，SHA-256 为 `2a5f0791650c40f565c8b4dc8fe45dc14f648f2b961640f7c27fb9ad31ebd9ea`。 [长报文视图](../../src/features/workbench/stream-long-record-view.tsx) · [分页回归](../../e2e/browser/receive-history.spec.ts)

### 收窄壳层样式匹配范围

工具浮层层级、侧栏拖拽和浏览器紧凑导航按实际直接子元素匹配，保留原样式优先级。持续接收新增和替换的节点由此减少相关样式失效检查。使用 `adbaa5d3` 基线和只修改两份 CSS 的构建，保持实时终端、四条曲线、独立 Raw、录制和末点字节回跳。Windows x64 使用 Chromium 156.0.8078.4，按基线、候选、候选、基线交叉运行。

关闭抓帧并启用布局和 Tab 诊断时，约 8.1–8.6 秒负载的样式重算累计由 904–1,155 ms 降至 158–161 ms。每轮 8 次可信按键的派发最大值由 13.9–18.3 ms 降至 4.6–4.9 ms。另四轮合成画面对照的折线路径更新间隔 P95 由 40.4–41.3 ms 降至 33.8–34.1 ms，`position` 绘图区像素变化间隔 P95 均为 33.3 ms。持续显示 60 FPS 和数据年龄继续验收。

八个成功收据均核对四通道各 1,032,768 点、506 条 RX、8,262,144 个相同字节、完整封存及末点来源。一次基线在同步 222 条后报告 `READER_OVERFLOW`，保留失败记录并在同条件下复跑通过。旧实验的选区节点标签断言在两组都没有匹配当前 DOM。现行三项接收选区、十项浮层及导航回归通过，另两轮对照的侧栏拖拽、浮层几何、通知层级和焦点恢复一致。汇总收据位于 `.cache/viz-style-scope-adbaa5d3/summary.json`，SHA-256 为 `cfa6f80d9d91f9abd9672f1d90a566c7cffc176f2355ce00ce9d862290a38879`。

### Raw 投递计账与录制异常取证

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

## 连续接收正文布局（VIZ-02、DISP-15）

Windows x64 无头 Chromium 156.0.8078.4 在同一 1240 × 760 视口比较 `209b4f0c` 的界面资源与 `7cc253da`。每组接收三批，各重复三次。内联正文沿已有换行分段，后续批次继续追加到末段。两版的完整正文、跨批 UTF-8 解码、已有选区、整段原生选区、末行跟随及最终行高、滚动高度和滚动位置一致。

16 KiB 固定帧按文本显示时，第二批的 Chromium 布局累计用时从 334.7–405.6 ms 降至 271.6–327.6 ms，第三批从 841.0–859.1 ms 降至 366.4–583.2 ms。首批分别为 239.9–273.8 ms 和 246.6–332.0 ms。仅在第二批开始分段的候选出现 394.4–506.0 ms 的第二批布局，已撤回。16 KiB 多语言 UTF-8 的第三批从 18.6–19.7 ms 降至 5.6–7.3 ms。18 份逐次测量及其 SHA-256 汇总在 `.cache/receive-segment-comparison.json`，汇总摘要为 `b96b9ba295357e71a22cf542dec0cd5f18c6dcf04934313534f1a8a1a53ae155`。

同一 Host 以两种运行顺序各交叉测量两对。每轮核对四通道各 1,032,768 点、506 个 RX 事件、8,262,144 个原始字节、末帧来源及封存录制。按测试顺序配对，基线到候选的动画回调 P95 依次为 33.3 → 50.0、16.8 → 33.2、16.8 → 16.8、33.3 → 33.3 ms。最长间隔波动较大，逐轮数据、曲线更新间隔及 Chromium 收据摘要集中在 `.cache/receive-segment-cross-comparison.json`，汇总 SHA-256 为 `f302903d04fc5b6789d324e9482484b4942896aed482cc442cf9b8e7669ddeb4`。

候选的 74 项定向 Vitest 与 11 项无头回归通过。四档缩放下分隔线、时间戳和末行剩余距离的漂移均为 0 CSS px。考虑同屏动画回调的回退，撤回正文分段改动，保留三批浏览器回归。接收长帧、60 FPS、适用平台与正式发行继续验收。 [PR #276](https://github.com/YanChao001/serial-workbench/pull/276)

浏览器回归增加每批的 Chromium `LayoutCount`。Windows x64 对照 `2ebab97c` 与用相对位置补偿末行的候选 `10991d15`。直接用向上取整的位移在 1、1.25 和 1.5 倍缩放下出现 1 CSS px 跳动。改用最接近的整数后，四档缩放的分隔线、时间戳与末行距离均无漂移。三类正文的重排次数仍是首批 2 次、随后两批各 1 次。六轮固定帧交叉测量中，首批基线为 173.5–230.5 ms，候选为 177.8–204.2 ms。第二、三批的相邻对照均变慢，已撤回相对位置候选。逐次测量见 `.cache/receive-follow-layout-cross.json`，SHA-256 为 `88d1b5155d9495416af6e631b17856fdf05d03113bb94ba690b74a6553a458c5`。

既有实时同屏 Chromium 轨迹中，正文长帧前紧邻的一次布局耗时 3.5 或 8.1 ms，随后在动画回调与绘制准备阶段之间进行的正文布局耗时 339.2 或 165.3 ms。另用同一固定帧的三批 16 KiB 数据在独立 Chromium 文本容器中做字符类别对照。只在诊断样本中替换非空白 C0 控制字符和 DEL，首批布局测时由 184.1–215.4 ms 降至 70.6–85.5 ms，第三批由 648.9–676.4 ms 降至 167.3–183.8 ms。字符替换同时改变了正文高度。该证据用于定位排版开销，产品保留原文和原生选区。复跑脚本为 `.cache/receive-follow-glyph-diagnostic.cjs`，三轮结果为 `.cache/receive-follow-glyph-diagnostic.jsonl`，SHA-256 分别为 `48585a1827593e9867bec8da22d338fbe1ec2c85393d54516e32035f7cbfba4e` 和 `78d823faaab06d2ca0896ca6e369348c640cf37c99d320d2ab3abd891046aa30`。 [PR #277](https://github.com/YanChao001/serial-workbench/pull/277)

Windows x64 同源 Host 对 `76ca4a5e` 和仅由尺寸通知跟随的候选 `d92a7e57` 分别做一次 Chromium 采样。基线在 React 提交时的跟随回调累计约 1,444.5 ms 样本，最长布局 603 ms。候选最长布局为 264 ms，两轮四通道各 1,032,768 点、506 个 RX 事件和封存录制均通过。持续跟随回归观察到最多 119 CSS px 的漂移。末端滚动锚点的诊断把剩余滚动距离稳定为零，三档缩放仍有 0.625 CSS px 的分隔线漂移。这两种跟随方案均已撤回。两份布局轨迹位于 `.cache/live-chart-benchmark/t06-web-main-profile-20261208-071843/` 和 `.cache/live-chart-benchmark/t06-observed-follow-profile-20261208-072525/`，SHA-256 分别为 `1b46e62c1a674ebd25a110038af6a8a55df78f835a4cb71f8b66a9c1a7c0a062` 和 `83b31e852aa54ae8dd114fad2debc28463aecc932b697719f122ff7bd7d6ece3`。

只在接收内容首次撑满视口前延后布局读取的候选 `e0170408` 通过四档稳定像素检查。Windows x64 两组反向运行的常规四通道对照中，基线到候选的动画回调 P95 分别为 33.4 → 33.3 ms 和 16.8 → 50.0 ms。候选已撤回。四轮常规运行及另一次诊断采样均通过四通道各 1,032,768 点、506 个事件、8,262,144 个字节及独立读回和封存。收据与摘要见 `.cache/t06-first-overflow-cross.json`，SHA-256 为 `ed62f94682d9c970af567e9d6932d19449b1937de70d4b91f080552016a0fb8b`。

### 相邻文本节点的连续追加验收

Windows x64 无头 Chromium 156.0.8078.4 在 1240 × 760 比较 `5fb29936` 和 `6949983f`。普通 RX 正文沿已有换行保留相邻文本节点，追加时复用已排完的节点。独立五类排版对照复现了换行块包装和控制字符字形设置引起的高度差异。预热控制字符的成本为 49.3–62.3 ms，首批仍需 135.6–146.4 ms。产品沿用原字体和换行规则。

三轮每批 16 KiB 的二进制样本中，首批累计布局时间为基线 163.9–544.8 ms、候选 155.9–313.5 ms，第二批为 310.0–423.6 ms 和 180.2–188.2 ms，第三批为 553.9–967.0 ms 和 249.8–308.1 ms。短多语言、16 KiB 多语言和固定帧各跑三轮，18 次均核对完整正文、跨批 UTF-8、整段原生选区和追加前选区。两版最终行高、滚动高度及位置一致。同一二进制接收区的两份无头截图 SHA-256 均为 `2019e219640e41c96d07a9525e9a41f7edc1ddf7a78c9ec29914a522621cf918`。

真实 Host 的签名 TCP 回环采用基线、候选、候选、基线顺序交叉运行。每轮保留四通道各 1,032,768 点、506 个 RX 事件和完整的 8,262,144 字节，校验独立 Raw 读回、末帧来源和封存录制。动画回调 P95 依次为 16.8、16.7、16.8、16.8 ms，最长间隔为 516.7、216.7、250.0、200.0 ms。折线更新 P95 为 59.7、52.5、55.7、52.8 ms。逐次结果和收据摘要在 `.cache/receive-text-nodes-comparison.json`，SHA-256 为 `8a903120c4a08a8feab6d3c4dc5f38fdfd4656db65d65a2c6a11cbe068aae344`。

49 项定向 Vitest、30 项无头接收历史、原始字节选区及尺寸回归和 9 次候选布局测量通过。四档缩放下分隔线、时间戳和末行距离漂移均为 0 CSS px。首批控制字符排版的长帧、T06 60 FPS、适用平台和正式发行继续验收。 [交付 PR #299](https://github.com/YanChao001/serial-workbench/pull/299)

### 首批字形整形和同屏长帧

Windows x64 无头 Chromium 156.0.8078.4 用同一首批 16 KiB 固定帧做独立控件对照。正常换行时单次布局 158.4 ms，其中 `InlineNode::ShapeTextIncludingFirstLine` 为 154.3 ms。关闭换行后分别为 154.0 和 151.2 ms。字形整形含字体回退，现有轨迹无法单独量出字体检索时间。五种显式调整回退字体的候选均改变了接收区截图。复查脚本为 `.cache/receive-first-layout-probe.cjs`，留存正常换行原始轨迹 `receive-first-wrapped-trace.json.gz`，SHA-256 为 `bf10ec5dcaee7df5d199d2865dd44c6451ea4d0670843c2623a00760dde4a1d9`。 [Chromium 内联排版](https://chromium.googlesource.com/chromium/src/+/refs/heads/main/third_party/blink/renderer/core/layout/inline/README.md)

界面 `49afd7db` 在同一真实 Host 的四通道负载中以正常显示、隐藏内联正文、隐藏内联正文、正常显示的顺序交叉运行。四轮均完成每通道 1,032,768 点、506 个事件、8,262,144 字节、独立读回和录制封存。两次正常显示累计整形分别为 339.5 和 529.7 ms，最长布局中整形分别占 309.3／313.3 和 303.2／307.4 ms。两轮隐藏正文的诊断累计整形降到 29.7 和 32.2 ms，动画回调最长间隔从正常显示的 333.2、316.6 ms 降到两轮各 33.4 ms。逐次结果与收据摘要在 `.cache/receive-shaping-cross-comparison.json`，SHA-256 为 `a80a92e66875aa6fc31f666454e011f22b8301a31b9e09159b63ea3c91883867`。

独立控件按自然换行分批，用 9 ms 帧内目标动态调整批量。三轮首段可见时间为 16.7–33.3 ms，整批完成为 216.7–233.3 ms，同组一次排版对照为 166.6–183.2 ms。两组截图、末端位置和原生选区一致。分批仍有约 33 ms 帧间隔，产品保留当前渲染路径。后续需在实际工作台同时核对完整正文的呈现延迟、键鼠响应、缓存追赶和跟随位置，再复验 T06。分批逐次结果 `.cache/receive-first-adaptive-yield.jsonl` 的 SHA-256 为 `319fb8ec83231ce4fae824cabd40d6b761e4729a3d3f82c3d00046b7ced8fd61`。 [交付 PR #300](https://github.com/YanChao001/serial-workbench/pull/300)

### 工作台分帧和连续正文追赶

在 Windows x64 无头 Chromium 156.0.8078.4 比较 `18058205` 和实际工作台分帧候选。候选只在实时跟随末行对含控制字符的长正文分帧追加。两版各通过 9 次短多语言、16 KiB 多语言和固定帧正文检查，核对完整正文、跨批解码、选区及末行位置。常规收据增加首次观察到正文和整批观察到正文各自的下一动画回调时间，用于区分 DOM 写入与随后发生的布局。

在 1240 × 760 工作台连续输入三批共 48 KiB 固定帧，并从发送区执行按键和鼠标点击。两版事件、原生选区和末行位置通过，最终截图 SHA-256 均为 `2019e219640e41c96d07a9525e9a41f7edc1ddf7a78c9ec29914a522621cf918`。反向复测三组的首段下一动画回调由基线 716.6–933.1 ms 提前到 149.9–183.2 ms，完整正文的下一回调则由 716.6–933.1 ms 延至 1,716.5–1,816.5 ms。按键操作往返在基线为 20.7–923.3 ms，在候选为 25.5–165.6 ms。点击操作往返分别为 5.4–24.8 和 6.6–78.7 ms。

同一真实 Host 四通道按基线、候选、候选、基线交叉运行。动画回调 P95 均为 16.8 ms，最长间隔依次为 1,149.9、66.6、50.0 和 183.4 ms。四轮均完成四通道各 1,032,768 点、506 个事件、8,262,144 字节、末帧来源、独立读回及封存录制。候选的整批追赶延迟增加，已撤回产品改动。实验补丁和用例保留为 `.cache/receive-staged-candidate.patch` 和 `.cache/receive-staged-interaction.spec.ts`，全部对照与收据摘要汇总于 `.cache/receive-staged-comparison.json`，SHA-256 为 `c1a8375a34fd9bd8321482d1b496442ebbf091f49d2bf012f81f0558fb67e8a1`。接收正文长帧及完整 T06 继续验收。 [交付 PR #301](https://github.com/YanChao001/serial-workbench/pull/301)

### 固定帧首批排版与输入等待

在 Windows x64 无头 Chromium 156.0.8078.4 的 1240 × 760 工作台，以 `77fa935d` 为基线按 A/B/B/A 测量更细的 CR/LF 文本节点分段。36 次测试均核对完整正文、跨批 UTF-8、原生选区及末行跟随。固定帧首批排版为基线 149.2–185.1 ms、候选 149.7–196.6 ms，完整正文的下一动画回调分别为 200.0–233.4 ms 和 216.6–266.7 ms。末批下一动画回调从 283.3–349.9 ms 变为 266.6–399.9 ms。候选的独立容器收益在实际工作台未稳定复现，已撤回。独立换行块另有一行高度差，空白行及 CRLF 的跨块原生选区少了换行，同样未采用。

新增连续三批共 48 KiB 的工作台用例，通过首个观察到正文的动画回调通知控制端并发发出实际按键和点击。浏览器记录事件的接收与处理，控制端单独记录往返，计时后核对完整文本、原生选区和底部跟随，再切回 HEX 独立核对所有原始字节。三轮中 DOM 在 66.6–83.4 ms 显示完整文本，随后一帧是 633.3–716.6 ms。键盘往返为 596.8–666.3 ms，鼠标为 595.6–665.5 ms，三轮原始字节 SHA-256 均为 `b7dd7a642906d7dcc81d71d87e62ddf61f26b1e2f49c0fd2b7fd9b35450a036c`。当前测试区分 DOM 完成和可交互呈现，接收长帧及完整 T06 仍待优化和复验。

以 `pnpm test:ui e2e/browser/receive-layout-cost.spec.ts --workers=1 --repeat-each=3` 复验。修改验收用例后的 12 次检查通过，四档缩放的分隔线、时间戳和末行跟随复验均无像素漂移。实验补丁、36 份对照以及输入检查收据由 `.cache/receive-first-layout-evidence.json` 索引，汇总 SHA-256 为 `4faf9ad132c42a376bfcfe35a7231e041a19709a7036be01ef389ec9a49a1209`。 [浏览器验收用例](../../e2e/browser/receive-layout-cost.spec.ts)

### 优先响应输入的长正文追加

工作台在支持任务优先级的浏览器中，对实时跟随且含较多控制或替代字符的大段普通 RX 文本，先按原有换行显示一小段，再以后台优先级追加后续正文。正文沿用相邻文本节点及原有字号、换行、选区和末行跟随。停止跟随、冻结或打开搜索时同步补足当前正文，清空、来源替换和卸载取消旧任务。独立块和字体别名对照仍有像素或选择差异，保留原字体和行内排版。 [呈现实现](../../src/features/workbench/receive-text.tsx) · [浏览器任务优先级](https://developer.mozilla.org/en-US/docs/Web/API/Scheduler/postTask)

Windows x64 无头 Chromium 156.0.8078.4 在 1240 × 760 按基线、候选、候选、基线分别测三次。48 KiB 连续固定帧的键盘往返从 581.8–666.3 ms 降至 156.9–333.1 ms，鼠标从 581.2–665.5 ms 降至 156.4–332.5 ms。最长帧从 550.0–633.2 ms 降至 183.3–200.0 ms。完整正文随后的一帧从 599.9–716.6 ms 变为 699.9–766.6 ms。单批 16 KiB 固定帧的首段随后一帧由 216.6–250.0 ms 提前到 99.9–150.0 ms，整批随后一帧为 249.9–283.3 ms。保留此方案以缩短长帧期间的输入等待，整批追赶仍需继续优化。每轮核对原生选区、滚动高度、末行和全部原始 HEX 字节。

签名 TCP 回环与真实 Host 也按基线、候选、候选、基线执行，四轮均实时显示终端并同时绘图和录制。各轮保留每通道 1,032,768 点、506 个 RX 事件和 8,262,144 个原始字节，独立 Raw SHA-256、两处游标来源、录制同步水位及封存完整性一致。首轮填充至百万点的计时段内，同屏动画最长间隔依次为 316.6、150.0、133.3、366.6 ms，折线更新 P95 依次为 49.6、51.4、49.7、50.4 ms。浏览器进程树采样 RSS 峰值依次为 722、734、732、731 MiB。实际折线更新与完整 T06 仍需达到 60 FPS，并完成适用平台验收。

通过 51 项定向 Vitest，候选通过 24 次无头 Chromium 检查，四档缩放均保存分隔线、时间戳和末行对齐。工作台和真实 Host 逐次收据、实验补丁及候选源文件摘要汇总在 `.cache/viz-receive-staging-evidence.json`，SHA-256 为 `bd9d03ec5afc80bf0d60931829016af90c01c5e0f15ceeffbe93c2e1e5dbfdd1`。 [工作台验收用例](../../e2e/browser/receive-layout-cost.spec.ts)

最终候选在切换 ANSI 终端、字符映射或搜索时补足待显示的普通正文。连续接收与键鼠输入、ANSI、正则过滤、字符映射各做两轮无头 Chromium 检查，均通过。签名 TCP 回环再次核对四通道点数、独立 Raw、末帧来源和封存。该轮折线更新 P95 为 49.6 ms，动画回调 P95 为 16.7 ms。最终源码、构建产物及回执索引为 `.cache/viz-receive-staging-view-switches.json`，SHA-256 为 `fb059c24356d87504743e323b6ed853625014c6744ccd3fedda439c6757472e6`。
