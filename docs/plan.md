# 路线与进度

[需求矩阵](./requirements.md)定义 247 项的范围及验收条件。纳入范围为 244 项，FUT-10、CONN-19 排除，NET-13 延期。逐项状态与证据以[需求账本](./feature-status.json)为准。

[当前任务](#当前任务顺序) · [已合入待发行验收](#已合入待发行验收) · [首发范围](#首发范围与平台决策) · [验收边界](#验收边界与未决问题) · [阶段路线](#阶段路线)

## 当前执行与下一步

### 全平台开发与里程碑验收

开发中做受影响的本地检查。阶段或发行候选集中触发一次四目标完整 CI。共享能力覆盖 Windows x64、Linux x64 和 macOS 两种架构，系统专属能力按适用平台验收。证据须记录候选、平台、执行范围及结果。软件、实机和正式发行分别登记。 [测试流程](./testing.md#持续集成) · [专项验收](./acceptance.md)

### 当前任务顺序

依赖和外部条件按下表接续。在主工作区只推进一个任务。已有证据、阻塞条件和恢复步骤记在对应任务。 [主工作区与单任务](./conventions.md#主工作区与单任务)

| 顺序                      | 当前接续                                                                                                                                                                                                                                                                                    |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| AUTO-18／XFER-07 共用烧录 | Windows 的双签名包及 esptool、AVRDUDE、BOSSA、USB DFU、OpenOCD 已有原生或工具专项证据。OpenOCD 工作台已通过隔离原生验收，五包已通过离线市场整理。板卡、剩余适用平台和正式市场签名分发待验。 [工作台烧录验收](./acceptance.md#工作台烧录配方发现与确认auto-18xfer-07)                        |
| 首发核心链路              | AUTO-19、LOG-01、LOG-08、LOG-09、LOG-14、SESS-06、LAN-01 已通过各自的软件验收。独立接线设备、跨物理机、USB 拔插及正式签名安装按专项安排。 [原始日志](./acceptance.md#原始字节日志log-01) · [会话恢复](./acceptance.md#会话崩溃恢复sess-06) · [配对与 LAN](./acceptance.md#配对浏览器与-lan) |
| 按需扩展和发行            | FUT-07、IO-15、IO-18、PROTO-12、FUT-05、XFER-02、XFER-05、XFER-06、VIZ-13、PROTO-16 已通过软件验收。已合入的发行待验项见下节。真板、公开市场和发行按各需求继续取证。                                                                                                                        |

烧录配方的发现和交接接纳已通过四平台定向复验。Windows 和 Linux 的双签名包已在隔离原生工作台复验成功、失败及取消后的串口交还。Linux 验收包含实际 GTK 文件选择和官方 AVRDUDE 8.2，经独立对端核对固件与恢复后的收发。后续按工具推进其余适用平台、板卡和签名分发。 [工作台烧录验收](./acceptance.md#工作台烧录配方发现与确认auto-18xfer-07) · [Linux 原生烧录验收](./acceptance.md#linux-原生工作台烧录auto-18xfer-07) · [交付 PR #345](https://github.com/YanChao001/serial-workbench/pull/345)

Linux x64 的官方 esptool 5.7.0 默认签名配方已通过输入格式拒绝、取消与交还，以及 ESP32 隔离仿真的下载握手、写入和独立读回。默认配方与 ROM 基线各写入 4,099 字节，核对两个擦除扇区和范围外内容。实物板卡及正式分发继续验收。 [esptool 专项验收](./acceptance.md#linux-esptool-签名参考包auto-18xfer-07) · [签名包 PR #346](https://github.com/YanChao001/serial-workbench/pull/346) · [默认配方验收 PR #350](https://github.com/YanChao001/serial-workbench/pull/350)

烧录工具和设备配方按需签名安装。Windows 的旧 esptool 请求已复用通用执行器。SDK `0.3` 允许签名包声明 Linux 具名启动，旧归档沿用固定映像凭据。Windows 已验证混合签名市场、安装登记回退，以及重构前的任务回执和来源授权。Linux 验证了 esptool 的越界 Intel HEX 在交接前被拒，并通过默认和旧 ROM 流程。 [旧回执与输入检查 PR #367](https://github.com/YanChao001/serial-workbench/pull/367) · [Windows 共享执行器 PR #365](https://github.com/YanChao001/serial-workbench/pull/365) · [Linux 具名启动 PR #366](https://github.com/YanChao001/serial-workbench/pull/366)

SDK `0.4` 将 Arduino Due 的末页补齐迁入签名配方。Windows 已实测安装记录 `3 → 4 → 3`、执行信任和旧包。Linux tty0tty 和两架构 macOS 的原生 PTY 核对了擦除范围、补齐、独立读回与交还。USB DFU 在新装、升级与离线发布时逐个核对目标平台和工具版本。历史签名安装仍可管理，并可在当前平台符合要求时查询。 [固件补齐 PR #368](https://github.com/YanChao001/serial-workbench/pull/368) · [DFU 平台准入 PR #369](https://github.com/YanChao001/serial-workbench/pull/369) · [DFU 验收记录](./acceptance.md#usb-dfu-签名工具平台准入auto-18xfer-07)

Espressif 的旧 Windows 请求在交接入口解析，历史回执由兼容模块生成。Linux 旧包的具名启动按固定官方映像兼容。现行烧录按签名扩展声明继续运行。OpenOCD 在暂存固件和预约探针前执行固定版本探测，再将同一份工具用于写入和独立读回。 [esptool 兼容边界 PR #370](https://github.com/YanChao001/serial-workbench/pull/370) · [OpenOCD 版本探测 PR #371](https://github.com/YanChao001/serial-workbench/pull/371)

macOS esptool 以独立签名扩展交付，在扩展侧静态构建固定运行时，复用通用 Host 监护。早期验收原型 `5fcde125` 的官方原版映像、对应源码和离线验签收据仍用于对照。后续按当前包迁移可复用的验收夹具及已核实的发行材料。Apple Silicon 与 Intel 已通过版本探测、Intel HEX 拒绝、实际同步、取消、默认 stub 写入、整片读回和串口交还。下一项原生工作台验收覆盖系统选文件、擦除范围确认和串口恢复后的双向收发。最低支持系统、实体板和正式发行另行验收。 [架构取舍](./architecture.md#macos-esptool-扩展构建) · [原生证据](./acceptance.md#macos-esptool-默认-stub-写入与整片读回)

BOSSA 已接入 Linux x64 的同源构建签名包。隔离 SAM-BA 对端复验 Arduino Due 的 512 KiB 整片确认、末页补齐、独立读回、取消和串口交还。实物板卡与正式分发继续验收。 [BOSSA 专项验收](./acceptance.md#linux-bossa-签名参考包auto-18xfer-07) · [交付 PR #347](https://github.com/YanChao001/serial-workbench/pull/347)

Linux x64 已接入 dfu-util 0.11 签名参考包。隔离 USB 总线验证了设备身份、双扇区的写入和读回、读回不符、跨 Host 预约、取消和同设备重试。原生工作台已完成 GTK 选文件、双扇区写入与独立读回。实物板卡和正式分发仍待验。 [Linux USB DFU 专项验收](./acceptance.md#linux-usb-dfu-烧录与独立读回auto-18xfer-07) · [签名包 PR #348](https://github.com/YanChao001/serial-workbench/pull/348) · [原生验收 PR #352](https://github.com/YanChao001/serial-workbench/pull/352)

Linux x64 的 OpenOCD 0.12.0 签名参考包已合入主线 `f6210c42`。隔离 USB 总线验证了探针识别、目标身份、写入和独立读回、读回损坏、跨 Host 预约与同探针重试。Linux 原生工作台已验证真实 GTK 选文件、烧录确认和独立读回。Windows 同一候选通过原生烧录与取消复验。实物板卡和正式分发仍待验。 [Linux OpenOCD 专项验收](./acceptance.md#linux-openocd-探测与写入读回auto-18xfer-07) · [签名包 PR #349](https://github.com/YanChao001/serial-workbench/pull/349) · [原生验收 PR #351](https://github.com/YanChao001/serial-workbench/pull/351)

macOS 受控烧录的独立夹具已在 Apple Silicon 26.7.3 和 Intel 15.7.9 通过。两边均验证普通用户下的子进程限制，以及自然退出、取消、超时和 Host 退出后的直接子进程回收。 [进程前置验收](./acceptance.md#macos-受控烧录进程前置验收auto-18xfer-07) · [交付 PR #353](https://github.com/YanChao001/serial-workbench/pull/353)

Linux 已通过签名工具与 Host 双故障后的串口隔离验收。预约提交后，在工具尚未打开设备时结束监护与 Host。新 Host 拒绝原设备，另一个端点可传输，旧请求保持未知且没有重发。正常取得回收收据时仍能交还串口。 [Linux 失联隔离验收](./acceptance.md#linux-烧录失联后的串口隔离auto-18xfer-07) · [交付 PR #354](https://github.com/YanChao001/serial-workbench/pull/354)

Host 的 SQLite 启动恢复已在四目标通过。用实际进程中断验证已提交的 v1、v2 数据恢复，v2 串口预约仍有效，旧操作不再派发。未来格式及回滚日志按原字节保存。 [数据库启动恢复验收](./acceptance.md#host-数据库提交中断恢复sess-06) · [交付 PR #355](https://github.com/YanChao001/serial-workbench/pull/355)

macOS 签名串口配方在 Apple Silicon 和 Intel 原生 Host 已通过写入、内核映像拒绝、取消回收、设备交还和异常重启后的预约隔离。 [macOS 签名串口配方验收](./acceptance.md#macos-签名串口配方auto-18xfer-07) · [交付 PR #356](https://github.com/YanChao001/serial-workbench/pull/356)

AVRDUDE 8.2 已通过 macOS 两架构的固定源码构建和签名包验收。两次独立构建完全一致，实际 Host 与 Optiboot 对端完成两页写入、读回损坏、取消和串口交还。同一候选通过既有监护回归。 [macOS AVRDUDE 验收](./acceptance.md#macos-avrdude-签名参考包auto-18xfer-07) · [交付 PR #357](https://github.com/YanChao001/serial-workbench/pull/357)

BOSSA 已通过 macOS 两架构的同源构建及签名包验收。实际 Host 与独立 SAM-BA 对端核对了 512 KiB 整片确认、377 字节写入、末页填充、读回损坏、取消和串口交还。两架构均通过 Host tests/examples 严格 Clippy，同一候选通过既有 AVRDUDE 与监护回归。 [macOS BOSSA 验收](./acceptance.md#macos-bossa-签名参考包auto-18xfer-07) · [交付 PR #358](https://github.com/YanChao001/serial-workbench/pull/358)

macOS 原生工作台已通过两架构的 AVRDUDE 与 BOSSA 六场景验收，包含真实系统选文件、独立 Flash 校验、取消及串口交还。Windows 和 Linux 同批完成受影响原生流程复验。传输页签固定为一行，精简中英标签；串口、DFU、OpenOCD 共用工具选择恢复，文件和设备重新选择与校验。本机 19 项传输回归、6 项状态测试及 8 项烧录界面定向复验通过。四个目标的当前产物已独立核对，并查看全部结果图及代表性确认图。后续按工具推进剩余适用平台、最低支持系统、Windows 实物板卡和正式分发；AUTO-18、XFER-07 整项保持进行中。 [工作台验收](./acceptance.md#macos-原生工作台烧录auto-18xfer-07) · [交付 PR #359](https://github.com/YanChao001/serial-workbench/pull/359)

### 当前的软件接续

FUT-08 软件验收已通过。Windows x64、Ubuntu x64、Apple Silicon 和 Intel macOS 的同一源码候选均通过配对、共享状态、原页重连和 MCP 跟随，Windows 另通过原生桌面的签发、接管确认和撤权。实机和正式发行按各自条件继续验收。 [专项验收](./acceptance.md#四目标浏览器工作台验收fut-08) · [交付 PR #372](https://github.com/YanChao001/serial-workbench/pull/372)

LINE-10 完成软件验收。收发规则分别验证，配对浏览器覆盖原始字节定位、实际发送、原稿读取与撤权。独立签名 TCP 验证部分写入及结果未知。实体串口和发行按各自条件验收。 [专项验收](./acceptance.md#字符重映射line-10) · [交付与归档](https://github.com/YanChao001/serial-workbench/pull/360)

VIZ-02 的独立候选已改善连续接收重排时的键鼠响应。长段含控制字符的实时跟随正文按自然换行先显示一段，余下部分以后台任务追加。48 KiB 固定帧的输入往返和最长帧下降，完整呈现略延后。真实 Host 四轮通过四通道各 1,032,768 点、独立 Raw、末帧来源与封存录制，最长动画间隔缩短，折线更新 P95 仍约 50 ms。完整 T06、60 FPS 和适用平台继续验收。 [实测与证据](./acceptance.md#优先响应输入的长正文追加)

固定节拍对照已将实际发送率提高到每秒 61.5–61.9 批，两个刷新实验因收益不稳已撤回。已修复采样在配置边界停止时的游标切换，并按同一批次核对发送、Host 采集和浏览器 Raw 到达。最终构建关闭诊断后，折线更新 P95 仍为 47.9 ms。接续定位 Host 采集至浏览器 Raw 到达的间隔，以及 Worker 返回至图表提交的等待。 [固定节拍对照](./acceptance.md#固定发送节拍与折线更新)

配对浏览器的 CDP、页面接收与 Host 写出已按相邻游标对齐。冻结终端的对照中，Host 写出间隔 P95 仍约 28.5 ms，页面提交 Worker 和折线路径的等待明显缩短。关闭 Nagle 和缓存未变折线图元均未带来稳定收益，已撤回。接续测量浏览器主线程上终端通知到布局、Raw 处理和图表提交的竞争。完整 T06、60 FPS 和适用平台继续验收。 [配对 Raw 对照](./acceptance.md#配对浏览器的-raw-消息派发)

主线程采样确认普通终端的同步末行定位占用显著时间，合并已处理尺寸通知的收益落在波动区间，已撤回。关闭会话命令改为复用注册，持续接收不再触发命令目录重发，撤权和换代已复验。相同真实 Host 对照的折线更新 P95 为 47.3–47.9 ms，同步末行排版和完整 60 FPS 验收继续推进。 [终端主线程对照](./acceptance.md#接收区主线程与关闭会话命令)

接收长报文使用保留共用样式和键盘语义的折叠按钮，消除了原生折叠节点反复挂载产生的 Shadow DOM 样式表重建。最终构建的选区、分页、回放与原始字节定位已复验，常规 Host 折线更新间隔 P95 仍约 50 ms。此批接收与 Host 修复经四目标验收合入主线 `5a1a4ed2`。同步末行布局、60 FPS 与完整 T06 继续验收。 [长报文折叠专项](./acceptance.md#长报文折叠与样式规则重算) · [交付 PR #360](https://github.com/YanChao001/serial-workbench/pull/360) · [四目标 CI](https://github.com/YanChao001/serial-workbench/actions/runs/48914613083)

四个原生目标的签名解析器均通过 600 秒 Host 软件负载，慢读者、控制响应、录制和自有进程退出均已核对。结合慢盘和流控策略专项，PERF-04 完成软件验收。PERF-02 接续实际慢视图下的工作台控制操作及阶段预算，60 FPS、物理高波特率和 72 小时发行长稳各自继续验收。 [四目标软件证据](./acceptance.md#四目标签名解析器组合负载) · [背压与流控](./acceptance.md#背压与流控perf-04) · [交付 PR #373](https://github.com/YanChao001/serial-workbench/pull/373)

此前 Windows 图表对照中，网络进程帧头间隔 P95 为 26.0 ms，实时终端的 Blink 完整消息间隔 P95 为 37.0 ms。 [配对 Raw 对照](./acceptance.md#配对浏览器的-raw-消息派发)

图表 Raw 已交叉对照共享连接、独立页面连接与独立 Worker。独立 Worker 通过百万点、录制和原始字节定位，刷新收益未能稳定超过页面连接，试验已撤回。组件直接提交当前版本的 Worker 预览后，Windows 实时终端的折线更新 P95 降至 40.8–41.7 ms，并通过采样中的 Tab 输入和末帧定位复验。接续定位稳定提交后仍存在的接收区布局和实际绘制间隔。 [独立连接与 Worker 对照](./acceptance.md#独立连接与-raw-worker-对照) · [预览提交与键盘对照](./acceptance.md#立即提交当前图表预览)

Chromium 已按 64 位帧 ID 匹配 renderer 表面提交和交换确认，并分别核对实时与冻结终端时 `position` 折线的合成像素。实时终端的表面交换约为 49.9 次/秒，绘图区的可见像素变化间隔 P95 为 50.0 ms。固定预览节拍和 Raw 页提前准备预览均已撤回。接续核对稳态 Raw 派发及接收正文后台追加造成的长帧，继续实际屏幕和 60 FPS 验收。 [预览节拍与合成画面](./acceptance.md#预览节拍与合成画面)

浮层层级、侧栏拖拽和紧凑导航已限定到各自的实际子元素。Windows 真实 Host 的四通道对照中，样式重算由 904–1,155 ms 降至 158–161 ms，折线路径更新 P95 同步降低，合成绘图区的像素间隔 P95 仍为 33.3 ms。接续定位数据显示年龄、合成绘制间隔和高负载录制队列一次溢出的原因。 [样式作用范围对照](./acceptance.md#收窄壳层样式匹配范围)

Raw 投递已将 IPC 封装和正文编码长度分开计入预算，并补齐负载中录制异常的取证。Windows 四轮交叉对照保留完整录制和末点字节回跳，延迟区间仍有重叠。下一步用 Host 和浏览器的单调时钟校准数据显示年龄，同时核对合成画面和录制完整性。 [Raw 投递与取证](./acceptance.md#raw-投递计账与录制异常取证)

烧录板卡、剩余适用平台和正式市场端点待环境齐备后续验。VIZ-02 的长录制分页绘图、独立 Raw 订阅，以及 Windows 四通道各百万点与并行录制已有软件证据。空闲后首个短接收块的额外通知等待已缩短。按原有换行分段减少了连续追加的布局用时，但同屏交叉测量的动画回调 P95 在两对中变长，方案已撤回。位置补偿对照仍触发同样次数的布局，第二、三批变慢，已撤回。字符类别对照把下一轮性能定位缩小到二进制正文的控制字符排版及同屏长帧。VIZ-16 的实时滚动图表游标、字段及源字节定位已通过软件验收。长记录翻页已缩小 UTF-8 解码范围。末行尺寸通知和只在首次溢出时延后定位的候选分别因像素漂移及同屏帧间隔回退而撤回。DISP-11 已完成软件验收，检查了真实 Host 冻结期间的采集、录制、恢复与缓存裁剪偏移。DISP-12 已完成软件验收，过滤期间真实收发与封存回放逐事件一致。DISP-13 已完成软件验收，同一跨记录选区的六种复制格式及解码、时间戳选项通过，取消操作留下的选区已修复。DISP-14 已完成软件验收，合并行及回执更新后的原始事件可定位，并验证已加载的回放页。DISP-16 和 TERM-14 已完成共享排版的软件验收。DISP-17 已完成双会话拆屏、实时追加与独立位置的软件验收。DISP-18 的实时字段、来源及写回应答已通过软件验收。DISP-19 已完成长报文摘要、异常及按需展开的软件验收。DISP-20 已完成真实配对下载、选区导出的字节范围、主题、HTML 转义及长图分页的软件验收。LOG-02 已完成文本日志的软件验收。LOG-04 已完成自动命名及分卷边界的软件验收。LOG-05 已完成显式追加、覆盖与目录选择的软件验收。LOG-06 的异步写盘、独立水位与注入故障已通过软件验收，COM5 正常封存已另行取证，实际文件系统耗尽续验。LOG-07 与 SEC-02 已完成脱敏落盘、导出、撤权及 Windows COM5 验收。LOG-11 已通过容量保护、剩余空间告警、停止原因及已提交前缀的软件验收。LOG-12 已通过跨卷半记录、目标保护、只读恢复和 Windows COM5 进程中断验收，整机断电待验。LOG-13 已通过软件验收。实录、回放与导出使用同一设备身份和源时钟，历史录制缺少设备登记时保持未知。VIZ-02／DISP-15 已通过相邻文本节点的连续追加验收。同屏的动画回调 P95 为 16.7–16.8 ms，首批仍可出现长帧。T06 轨迹确认首批长布局主要耗在字形整形。实测分帧缩短了首段等待和同屏长帧，但完整正文追赶明显变慢，已撤回候选。首批长帧保留待验，DISP-15／PERF-06 的百万条预生成归档现已复验回放、搜索、滚动、并行录制和独立读回。固定归档对照中，增加续页扫描上限使深处搜索由 135.4 秒降至 48.1–51.0 秒，独立 Raw 请求由 245 页降至 62 页。续用固定归档后，按已核验方向解码使深处搜索从 47.6 秒降至两轮均约 36.0 秒。并行滚动 P95 为 44.9–47.0 ms，先前的滚动长尾未复现。活动历史改为记录搜索发起后，同档案深处搜索从 38.7 秒缩短到 25.6–26.7 秒，并行滚动 P95 为 49.6–52.8 ms。普通授权快照的存储任务从两次合并为一次，独立授权服务写入撤权后的复核通过。反序复测中浏览器搜索耗时落在主线波动范围内，完整动效下，百万条归档并发滚动窗口的 378 个 Chromium 动画回调间隔 P95 为 16.8 ms，按键到目标可见的全轮 P95 为 49.2 ms。四倍降速的早期定位失败保留为历史证据，Windows 在同一百万条封存归档上已通过两轮复验。Windows x64 已完成百万条实时建档、回放、搜索及并行录制，独立读回全部 1,002,752 条。其他平台与正式发行继续验收。LOG-13 剩余实机平台和发行继续验收。 [日志来源验收](./acceptance.md#日志来源和时间基准log-13) [长录制图表](./acceptance.md#长录制字段图表viz-02) · [实时字段图表](./acceptance.md#实时字段图表viz-02) · [连续接收正文布局](./acceptance.md#连续接收正文布局viz-02disp-15) · [字节字段图表联动](./acceptance.md#字节字段图表联动viz-16) · [长记录翻页](./acceptance.md#长记录翻页disp-15perf-06) · [百万条归档与并行录制](./acceptance.md#百万条归档与并行录制复验) · [接收视图冻结](./acceptance.md#接收视图冻结disp-11) · [查找与过滤](./acceptance.md#查找与过滤的录制一致性disp-12) · [多格式复制](./acceptance.md#多格式复制disp-13) · [行号、包号与原事件定位](./acceptance.md#行号包号与原事件定位disp-14) · [终端字体与 HEX 对齐](./acceptance.md#终端字体与-hex-对齐disp-16term-14) · [双会话对比](./acceptance.md#双会话对比disp-17) · [结构化表格](./acceptance.md#结构化表格disp-18) · [长帧折叠](./acceptance.md#长帧折叠disp-19) · [接收选区导出](./acceptance.md#接收选区导出disp-20) · [文本日志](./acceptance.md#文本日志log-02) · [自动命名与分卷](./acceptance.md#自动命名与分卷log-04) · [追加与覆盖](./acceptance.md#追加与覆盖log-05) · [异步写盘](./acceptance.md#异步写盘log-06) · [日志脱敏](./acceptance.md#日志脱敏log-07sec-02) · [磁盘保护](./acceptance.md#磁盘保护log-11) · [崩溃安全](./acceptance.md#崩溃安全log-12)

### 并行录制时的回放续检

`DISP-15` 与 `PERF-06` 共用百万条回放、搜索、滚动和并行录制验收。主线已区分同页授权续检与目录或来源失效，缩减完整 Host 帧校验开销，并移除录制水位轮询带来的活动快照重发。Windows 已独立读回固定归档的 1,000,000 条记录及并行新增记录。 [授权续检 PR #311](https://github.com/YanChao001/serial-workbench/pull/311) · [并行录制优化 PR #312](https://github.com/YanChao001/serial-workbench/pull/312)

同页位置恢复通过英文宽窗和中文窄窗的 Chromium 续检对照。续检期间收回正文，新检查允许后恢复已读页及原滚动位置。Windows 常速完成百万条固定归档的滚动、搜索和并行录制，独立读回全部归档和 2,112 条新增记录。 [页内位置恢复 PR #314](https://github.com/YanChao001/serial-workbench/pull/314)

早期四倍 CPU 降速曾出现长帧和目标行不可见。时间线显示，反复恢复百行正文后紧跟 335–465 ms 的布局。缩小窗口与改用普通文本渲染的实验均已撤回。固定归档接收行复用字符箭头后，两轮的单次恢复布局中位数降至 317.0 ms、306.5 ms。慢响应在 Host 内耗时 4.8–23.6 ms，结束后到浏览器消息事件约有 997–1,680 ms 的间隔。跳过其他会话数据引起的面板渲染在交叉对照中未能稳定改善恢复布局，方案已撤回。早期 Windows 实录在等待单批水位时超时，独立读回了 728,832 条已封存记录。增加输入、水位和回执诊断后，4,096 条预跑与百万条完整实录均通过。完整复验沿用每批 256 条和 30 秒时限，回放搜索及滚动时独立录制继续写入，记录延迟、RSS 和队列峰值。最新 Windows 主线的两轮百万条固定归档降速复验通过，其他平台接续相同负载。 [实录终态](./acceptance.md#实时建档复验终态) [滚动诊断 PR #313](https://github.com/YanChao001/serial-workbench/pull/313) · [方向渲染 PR #315](https://github.com/YanChao001/serial-workbench/pull/315) · [专项验收](./acceptance.md#百万条归档与并行录制复验)

早期 Intel 四倍降速仍遇到目标行未挂载，追踪定位到浏览器逐批生成接收历史的开销。按需生成快照后，Windows、Linux、Apple Silicon 和 Intel 的同一软件候选均通过常速和四倍降速。八轮分别独立读回 1,000,000 条原记录及并行新增记录，`DISP-15` 与 `PERF-06` 完成软件验收。实机及正式发行按各自适用范围继续验收。 [原始失败](https://github.com/YanChao001/serial-workbench/actions/runs/48228425917/job/148049152730) · [验收 PR #340](https://github.com/YanChao001/serial-workbench/pull/340) · [专项收据](./acceptance.md#百万条归档与并行录制复验)

### 端口枚举与友好名

`CONN-01` 在 Windows 的真实配对环境核对了两只同型号 CH340。设备库直接展示所选端口的友好名称、厂商和驱动，在线与最近连接共用精简的「设备身份」浮层。Linux、macOS 的实际字段及正式发行继续验收。浏览器初始化期间观察到个别缓存目录返回 `stale=true`，宽窗后续收到当前列表，主动刷新与 USB 拔插按 `CONN-02` 继续核对。 [端口枚举验收](./acceptance.md#端口枚举与友好名conn-01)

`CONN-02` 的客户端接续覆盖首次订阅快照及枚举期间收到的设备变化，待本轮读完再按当前授权补读，避免设备库停在旧目录。软件回归验证了模拟拔出、目录恢复和重插时保持设备库原位。Windows 真实配对验证缓存目录自动恢复。真实 USB 连续拔插、平台差异和正式发行按各自条件验收。 [串口热插拔验收](./acceptance.md#串口热插拔conn-02) · [交付 PR #319](https://github.com/YanChao001/serial-workbench/pull/319)

`CONN-03`／`CONN-18` 将可靠指纹优先用于设备预选。「已保存」并排呈现原绑定和候选，Host 用操作者确认的事实及文档修订核对保存。Windows 双 CH340 已对照独立 USB 位置并复验从 COM5 改绑到 COM4、一次确认及持久化读回。真实换插口、剩余适用平台和正式发行继续验收。 [设备身份与重绑定验收](./acceptance.md#设备身份与重绑定conn-03conn-18) · [交付 PR #320](https://github.com/YanChao001/serial-workbench/pull/320)

`CONN-04` 在连接栏统一展示已保存预设、最近连接和普通端口。选择时恢复完整配置，显式打开才提交给 Host。设备页共用最近连接读取。Windows 真实 Host 重启后读回不同波特率的收藏和历史，虚拟回环按明确选择的历史参数重新打开。实际串口换口、剩余适用平台和发行按专项继续验收。 [收藏与最近连接验收](./acceptance.md#收藏与最近连接conn-04) · [交付 PR #321](https://github.com/YanChao001/serial-workbench/pull/321)

`CONN-05` 的会话标签按当前会话显示连接角标，发送与关闭沿用各自会话代次。Windows 的真实 Host IPC 使用两路受控串口验证独立配置与关闭，工作台验证独立发送和宽窄窗状态。双实物串口、多个客户端的配置仲裁和发行按专项继续验收。 [多端口验收](./acceptance.md#多端口并行conn-05) · [交付 PR #323](https://github.com/YanChao001/serial-workbench/pull/323)

`CONN-06` 已在 Windows 主线复验窄窗导出、宽窗导入预览与显式应用、窗口边界和回焦。真实 Host IPC 覆盖工作区与命令库双修订冲突、依赖状态和再次导出。原生文件对话框、系统凭据实际绑定、适用平台与发行按专项继续验收。 [会话配置包验收](./acceptance.md#会话配置包conn-06) · [验收记录 PR #324](https://github.com/YanChao001/serial-workbench/pull/324)

### 自动重连

`CONN-07` 补齐工作区重连配置、显式打开时的已保存绑定登记、连接栏停止和设备重绑入口。原生串口与 PTY 沿用 Host 的身份定位和关闭流程。Windows 的真实 Host IPC 通过受控串口目录确认显式打开和策略登记，组件与浏览器验证状态、停止和重绑路径。物理断线、跨平台、LAN 恢复和发行按专项继续验收。 [自动重连验收](./acceptance.md#自动重连conn-07) · [交付 PR #322](https://github.com/YanChao001/serial-workbench/pull/322)

### 连接故障与系统引导

`CONN-08`／`CONN-09` 在连接栏原控制按钮位置提供故障入口，区分设备占用、访问拒绝、端口不可用和有依据的驱动故障。按需查看错误码并显式重试原端口。Windows 后端通过错误分类定向测试，浏览器复验中英文宽窄窗、设备所在系统的提示、回焦与单次重试。实际占用者查询、全新用户环境和发行继续验收。 [连接故障验收](./acceptance.md#连接故障与系统引导conn-08conn-09) · [交付 PR #325](https://github.com/YanChao001/serial-workbench/pull/325)

`CONN-10` 的连接时序采用共享固定底栏。步骤独立滚动，添加时聚焦新步骤。就绪结果显示匹配字节数。Windows 真实签名 Host 和 Virtual Echo 已复验正常唤醒、就绪、超时停步、端口复用防护及两类取消。实际控制线电平、其他适用平台和发行继续验收。 [连接时序验收](./acceptance.md#连接时序编排conn-10) · [交付 PR #326](https://github.com/YanChao001/serial-workbench/pull/326)

### 虚拟串口对

`CONN-11` 的 Unix PTY 双端转发、本机 CLI 与设备库虚拟串口页复用原设备发现和连接授权。Linux x64 和 macOS 两种架构已验证独立进程收发、失败回收与真实 Host IPC。Windows 本机 IPC 已核对普通附着无权创建，以及不支持 Unix PTY 的实际终态。Linux 实际 tty0tty 驱动已验证目录、系统权限、双向字节、控制线和卸载回收。 [虚拟串口对验收](./acceptance.md#虚拟串口对conn-11) · [PTY 交付 PR #327](https://github.com/YanChao001/serial-workbench/pull/327) · [tty0tty 驱动验收 PR #331](https://github.com/YanChao001/serial-workbench/pull/331)

Windows com0com 的原生测试已在 Windows Server 2022 x64 编译，安装器签名和文件部署已核验。上游工具及 PnPUtil 均未在托管作业时限内完成驱动注册。接续时在系统策略允许驱动正常启动的独立 Windows 环境，对实际 COM 对执行发现、收发与移除专项。原生桌面操作与正式发行继续验收。 [Windows 验收 PR #332](https://github.com/YanChao001/serial-workbench/pull/332) · [系统驱动作业](https://github.com/YanChao001/serial-workbench/actions/runs/48183669269/job/147893097620)

### 远程串口

`CONN-12`、`NET-01`、`NET-03`、`NET-06` 的软件验收已通过。四目标已分别复验随包签名 TCP、RFC 2217 和 WebSocket。Linux 上的独立 ser2net 4.3.4 另行核对了内核 PTY 的波特率读回、二进制双向传输和关闭后重连。物理串口服务器、跨机网络及正式发行继续验收。 [签名传输验收](./acceptance.md#签名插件传输) · [ser2net PR #333](https://github.com/YanChao001/serial-workbench/pull/333) · [四目标验收 PR #334](https://github.com/YanChao001/serial-workbench/pull/334)

`NET-11` 的软件验收已通过。四目标在实际双 Host TLS 路由上复验独立 Raw 游标、事务及独占租约、竞争写入和定向接管。物理双机、USB 串口回环和发行仍待验。 [多客户端写入仲裁验收](./acceptance.md#多客户端写入仲裁net-11) · [验收 PR #335](https://github.com/YanChao001/serial-workbench/pull/335)

`NET-07` 的通用串口网络桥通过四目标定向软件验收。真实 TCP 客户端独立接收同一会话的数据，发送沿用 Host 的队列、租约与接管；停止时等待已接纳写入结算。工作台宽窄窗实测启停后的底栏位置及关闭回焦。物理双机、USB 串口回环与正式发行继续验收。 [串口网络桥验收](./acceptance.md#串口网络桥net-07) · [验收 PR #336](https://github.com/YanChao001/serial-workbench/pull/336)

`NET-09` 通过四目标定向软件验收。链路本地双角色和双栈回环保留配对恢复收据，签名 TCP、RFC 2217 和 UDP 复用数字接口索引解析。双物理机、USB 串口及正式发行待验。 [IPv6 专项](./acceptance.md#ipv6-链路本地地址net-09) · [验收 PR #337](https://github.com/YanChao001/serial-workbench/pull/337)

`NET-02` 的七种签名 UDP 模式通过 Windows x64、Linux x64 及 macOS 两种架构的定向协议验收。macOS 在隔离虚拟网卡上核对报文和字节边界，普通桌面账号的本地网络许可、物理双机及正式发行继续验收。 [UDP 专项](./acceptance.md#udpnet-02) · [交付 PR #338](https://github.com/YanChao001/serial-workbench/pull/338)

### 已合入待发行验收

LOG-03 的独立签名 SQLite 导出已通过四目标软件及 Windows COM5 实录验收。公开市场签名分发和正式发行使用各自的发布候选继续验收。 [SQLite 专项](./acceptance.md#结构化日志log-03) · [交付 PR #236](https://github.com/YanChao001/serial-workbench/pull/236) · [四目标 CI](https://github.com/YanChao001/serial-workbench/actions/runs/47746730440/attempts/2)

### 首发范围与平台决策

需求矩阵的 244 个纳入项是长期交付范围。首发候选按代表性用户流程独立验收，公开前确认具体范围与支持承诺。

| 范围             | 候选内容与验收入口                                                                                                                                         |
| ---------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 首发核心候选     | 串口设备识别与连接、Text/HEX 收发、会话与工作区、录制回放、异常与重连、授权以及可验证的安装与升级。桌面、CLI、MCP 和配对浏览器分别核对所声明的入口与权限。 |
| 首批签名扩展候选 | 通用分帧、自动化等随包流程，及能证明工具契约可复用的按需烧录配方。市场先验可信来源的签名、实际安装、相容升级与撤销。                                       |
| 后续分批         | 其他烧录器、专业协议和分析、仪器与 USB/BLE、数据库和网关按场景拆分。各项保留原需求 ID 和适用验收。批量烧录依赖单工具稳定闭环。                             |

正式发布前需要确认以下产品决策。

- **正式支持平台。** 现有平台矩阵保留为验收输入。Windows 候选优先用仍受支持的 Windows 11 x64 版本验证。24H2 按版本类型登记，Windows 10 22H2 保留兼容验证项并单独确认维护责任。macOS 两架构和 Linux 既有目标按实际安装及运行时证据复核。 [平台目标](./requirements.md#平台目标) · [最低系统与供应商支持](./contracts/runtime-distribution.md#最低系统与供应商支持)
- **市场发布者范围。** 首批候选使用明确批准的发布者，独立发布身份、端点和撤销有证据后确认公开范围。面向更多第三方投稿时，先明确审查和运行边界。 [市场架构](./architecture.md#宿主插件市场fut-07)
- **放行证据。** 首发按确认的功能和平台表检查真机、最低系统和正式签名包。软件报告、兼容性观察和对外支持承诺各自记录。其他纳入项按对应版本继续验收。 [安装与发行验收](./acceptance.md#安装与发行验收)

## 历史证据与阶段交付

现行操作步骤和实测结果见[专项验收](./acceptance.md)。按日期复查完整开发过程、候选、作业和本机收据时使用[历史路线快照](https://github.com/YanChao001/serial-workbench/blob/76de8b4ddede80b06a237c313070c1aed1fdede5/docs/plan.md#历史证据与阶段交付)。快照含历史产物的可用性说明；部分下载已失效，可回查同次作业。

### M3 契约与产品证据

Host RPC 1.0 已合入。M3 记录公开 SDK、签名参考包、配对图表、固定运行时和安装升级的交付证据。 [Host 1.0 PR #62](https://github.com/YanChao001/serial-workbench/pull/62) · [冻结验收](./acceptance.md#m3-契约冻结) · [候选与收据](https://github.com/YanChao001/serial-workbench/blob/76de8b4ddede80b06a237c313070c1aed1fdede5/docs/plan.md#m3-契约与产品证据)

### M0–M6 界面审查

共享控件、宽窄布局和实测规则见 GUI 规范。#77 的主线合入、四目标验收与 Windows 签名图表窗口结果有独立记录。 [GUI 规范](./gui-design.md) · [交付 PR #77](https://github.com/YanChao001/serial-workbench/pull/77) · [四目标 CI](https://github.com/YanChao001/serial-workbench/actions/runs/45503989022)

### M4 已有实现与待验

终端、收发、协议、自动化、传输和会话功能的分批交付见[M4 实现快照](https://github.com/YanChao001/serial-workbench/blob/76de8b4ddede80b06a237c313070c1aed1fdede5/docs/plan.md#m4-已有实现与待验)。是否通过软件、硬件或发行验收按需求 ID 查[账本](./feature-status.json)。

### M5 已有实现与待验

专业协议、分析和设备工具按签名包逐项交付。近期 VIZ-13 与 PROTO-16 已通过软件验收，公开市场及正式签名安装继续按各自范围取证。 [MDF4 导出](./acceptance.md#mdf4-专业导出viz-13) · [字段标定](./acceptance.md#字段标定proto-16) · [M5 实现快照](https://github.com/YanChao001/serial-workbench/blob/76de8b4ddede80b06a237c313070c1aed1fdede5/docs/plan.md#m5-已有实现与待验)

## 验证基线

- M0–M1b 的独立 Host、桌面、CLI、MCP 和原始录制由基座与工作台 PR 记录。COM14 是当时的定向回环证据。 [基座 PR #40](https://github.com/YanChao001/serial-workbench/pull/40) · [工作台 PR #47](https://github.com/YanChao001/serial-workbench/pull/47)
- M2 的可信 Node、三类签名参考包、配对和 LAN 有四目标基线。Debian 和两种 macOS 架构的断网参考包验收另有对应作业。 [M2 软件出口](https://github.com/YanChao001/serial-workbench/actions/runs/44829397705) · [逐项基线](https://github.com/YanChao001/serial-workbench/blob/76de8b4ddede80b06a237c313070c1aed1fdede5/docs/plan.md#验证基线)
- M3 的独立事务、撤权、录制一致性及 T06 600 秒软件负载见对应验收。 [M3 CI](https://github.com/YanChao001/serial-workbench/actions/runs/44853898708) · [Host 软件验收](./acceptance.md#host-软件验收)
- 早期逐项实现、源码入口和部分实现的核查可从[需求核对快照](https://github.com/YanChao001/serial-workbench/blob/76de8b4ddede80b06a237c313070c1aed1fdede5/docs/requirements-alignment.md)追溯。当前验收状态直接查[需求账本](./feature-status.json)。

### 验收边界与未决问题

- Windows COM5 的 115200 8N1 短接回环覆盖持续收发、录制、回放与恢复。物理双机 IPv4/IPv6 角色互换、独立接线设备与适用实机继续取证。 [持续串口验收](./acceptance.md#windows-串口持续收发与录制) · [实机恢复](./acceptance.md#windows-com5-实机恢复)
- M6 仍需最低系统、正式签名安装及三平台各 72 小时长稳。Windows x64 断网实装须在没有 WebView2 的隔离环境测同一候选，保留生效配置、内置安装材料及产物摘要。负载报告核对完整进程树峰值 RSS 与全局 CPU。 [安装与发行验收](./acceptance.md#安装与发行验收) · [平台边界](./contracts/runtime-distribution.md#windows-10-的供应商支持冲突)

## 阶段路线

| 阶段   | 交付边界                                                                                                                  |
| ------ | ------------------------------------------------------------------------------------------------------------------------- |
| M0–M1b | 契约与独立 Host 基座，系统串口、PTY、Virtual、三入口收发、录制回放和工作区。                                              |
| M2     | 可信 Node、Web UI、worker、离线 runtime、三个参考包、配对浏览器与 LAN 双 Host 软件验收。                                  |
| M3     | 用公开 SDK 和真实参考场景验证协议协商、预算、升级和故障恢复，冻结 v1。 [冻结前验收](./acceptance.md#m3-契约冻结)          |
| M4     | 交付终端、协议、图表、自动化、传输网络与诊断内置能力。                                                                    |
| M5     | 交付专业设备、烧录和分析插件、市场收录分发与离线工具。M4/M5 按需求 ID 选择独立对端及失败、取消场景。                      |
| M6     | 入口核对前序软件证据。出口逐项通过 [T01—T14](./requirements.md#附件验收方案与功能映射) 的适用实机、平台、长稳与发行验收。 |

平台验收范围见[需求矩阵](./requirements.md#平台目标)。公开部署和发布的触发条件见[交付检查](./development.md#交付检查)。

## 工作区连接与运行弹层

以 `34f5e1b5` 为基准在 `fix/workspace-run-popover` 完成紧凑单列布局。独立检出 `.cache/workspace-run-popover-20261208/` 保存候选与本机证据，原回放工作树继续保留，候选随合入清理。弹层贴着触发按钮，会话名及必要的端口标识靠左，连接操作和状态右对齐，脚本区随内容滚动。 [布局规范](./gui-design.md#布局模式)

Windows 本机 38 项组件测试与 3 项无头浏览器场景通过，覆盖 1240 像素深色中文单会话、420 像素窄窗脚本和会话连接交接。已查看深色和窄窗画面，复验 Esc 返回触发位置。Web 预览构建、TypeScript、定向 ESLint 和格式检查通过。 [界面回归](../e2e/browser/workspace-workflow.spec.ts)

### 全局浮层与菜单尺寸

在同一候选盘点宿主的 123 处弹出面板、下拉选择、菜单和对话框入口。共享菜单按动作、图标和快捷键确定宽度。工作区操作、文件和导出入口复用紧凑动作列表。选择列表和设置搜索限制随触发框扩大的范围。少量字段和短确认使用较紧凑的外框。原始回执、包预览及参数密集工具按阅读与编辑安排空间。该轮将配置包预览移到触发处上方，保存按钮与可滚动内容分开。 [界面规范](./gui-design.md#控件文字与材质)

Windows 本机无头 Chromium 分批通过 145 项场景，覆盖 320 至 1400 像素、中英文、明暗主题、125% 缩放、长标签换行及 Esc 焦点回归。1 项双 Host 回放场景需要真实 TLS 录制回执，按用例条件跳过。全量 Vitest 通过 3022 项，壁纸缩略图、录制引用归属及回放授权的 3 项失败在 `0249fa9c` 基线同样复现。Web 预览构建、TypeScript、改动文件 ESLint、格式及路线账本检查通过。 [工作区菜单](../e2e/browser/workspace-workflow.spec.ts) · [窄窗配置](../e2e/browser/workspace-configuration.spec.ts) · [共用菜单](../e2e/browser/ui-spacing-final.spec.ts)

### 工作区子界面排版

在 `fix/workspace-run-popover` 的主检出继续复查工作区。通过实际打开的无头界面核对目录、新建、另存为、删除、增删视图、颜色与图标、预设、连接与运行、配置导入和导出及实验包。空编辑器和文件入口按内容定高。导入在正文提供可展开的 JSON 输入及变更明细，文件菜单直达不同导出类型。实验包用同列固件输入呈现预设，导入空态与预览随内容调整，确认动作始终位于独立底栏。 [界面规范](./gui-design.md#布局模式)

本机最终候选通过 51 项无头 Chromium 场景与 56 项组件及模型测试。检查了 420 至 1400 像素工作区、明暗主题、中英文、七条连接预设、预览和确认按钮可见性及键盘焦点。Web 预览构建、TypeScript、改动文件 ESLint、格式及路线账本检查通过。原生桌面窗口待验。 [工作区流程](../e2e/browser/workspace-workflow.spec.ts) · [配置导入与导出](../e2e/browser/workspace-configuration.spec.ts) · [实验包](../e2e/browser/experiment-package.spec.ts)

### 工作区固定框架与操作顺序

针对复验发现的窗口跳动、顶栏空档和用词问题，在主检出的界面分支重做工作区的尺寸与操作结构。目录、连接和管理共用一条顶栏。编辑、导入、导出及实验包切换时共用窗口尺寸和底栏边界。主要操作在右下角，返回及文件入口靠左。配置按选择、预览、确认顺序执行。更新中英文界面词汇并以实际点击后的窗口、底栏和焦点位置验收。预览精简为可读名称、变更及依赖状态，窗口正文移除内部修订、哈希与原始 JSON 差异。 [界面规范](./gui-design.md#布局模式)

本机通过 37 项工作区浏览器场景与 64 项组件及模型测试。最终 Web 预览复跑配置包和两种窗口尺寸的实验包，共 3 项通过。验收包括 420 至 1400 像素窗口的目录、颜色、图标和流程切换坐标，窄窗一行底栏，以及切换导入方式后丢弃过期预览。TypeScript、改动文件 ESLint、格式和路线账本检查通过。原生桌面窗口待验。 [工作区](../e2e/browser/workbench-tools-layout.spec.ts) · [配置预览](../e2e/browser/workspace-configuration.spec.ts) · [实验包](../e2e/browser/experiment-package.spec.ts)

### 全应用界面复查

在工作区候选上复查主应用页面、工作台工具、录制回放、插件、设置、更新和诊断。工作台按工具确定窗口尺寸，加载、详情及结果状态复用同一外框。插件和诊断采用共享固定滚动窗口。录制覆盖先选文件再确认，录制详情以完整性、来源、字节范围和可读结果为主。任务和设备回执使用状态、时间及已有的参数表。诊断报告原文和市场发布者指纹各有明确查看入口。 [界面规范](./gui-design.md#固定布局模板) · [实时对比](../e2e/browser/live-session-comparison.spec.ts) · [诊断](../e2e/browser/diagnostics-layout.spec.ts) · [录制回放](../e2e/browser/capture-tail.spec.ts)

Windows 本机共复验 83 个不同的无头 Chromium 场景和 100 项定向组件测试。通过全路由窄窗溢出检查、明暗主题的自动化无障碍扫描、长报告滚动、实时对比尺寸、录制覆盖核验、录制尾部和回执浮层焦点。真实崩溃回执场景按用例条件跳过。Web 预览构建、TypeScript、定向 ESLint、格式和需求账本检查通过。原生桌面与四目标里程碑独立验收。 [诊断与设置](../e2e/browser/diagnostics-layout.spec.ts) · [工具窗](../e2e/browser/workbench-tool-layout.spec.ts)

## 桌面开发首屏

2026-12-08 从 `34f5e1b5` 在 `fix/dev-startup-latency` 验证。原工作树的回放候选保留在 `fix/replay-during-capture`，独立检出在 `.cache/dev-startup-20261208/`。开发依赖扫描限定为工作台入口，监听按仓库内路径排除生成目录，HTML 取得后在 React 挂载前提供启动状态。 [开发启动](./development.md#环境与启动)

Windows 上在同一主工作树清空 Vite 依赖缓存做对照。扫描开始到进入预构建，默认入口范围两轮约 47–51 秒，仅工作台入口两轮约 2–4 秒。另一次 Vite 因配置变化重新优化的对照中，扫描约从 66 秒降至 52 秒，监听到工作台内容出现约从 72.1 秒降至 56.8 秒。一组冷、热缓存整页对照仍在约 55–63 秒内波动，隔离候选的一次实际开发首屏约 8.4 秒。原生窗口到前端就绪的最慢记录仍待独立桌面环境复验。

本机 44 项启动、配置及 Vite 脚本测试和 2 项无头浏览器测试通过。实际开发页面可在同一文档中接收 CSS 更新。桌面前端资源和 Web 预览构建、TypeScript、定向 ESLint、格式及账本检查通过。

2026-12-09 从 `b7dd95f3` 续验。固定 Node 26.13.0、同一工作树和同一 Vite 配置，用独立依赖缓存在 Chromium 对照。应用样式来源限定到 `src/` 与根目录 `index.html`，Tailwind 扫描器报告的文件数由 2,019 降至 687。HTML 和首屏的时间从导航开始计量。

| 测量                          | 主线    | 限定样式来源后 |
| ----------------------------- | ------- | -------------- |
| 冷缓存，收到 HTML             | 65.6 秒 | 2.3、5.5 秒    |
| 冷缓存，工作台可见            | 71.4 秒 | 7.9、10.2 秒   |
| 热缓存，工作台可见            | 6.7 秒  | 6.8、7.5 秒    |
| 冷缓存，Tailwind 登记文件依赖 | 62.1 秒 | 0.11、0.31 秒  |
| 桌面前端资源构建              | 72.4 秒 | 2.55 秒        |

桌面产物对照中，余下 1,442 项 CSS 选择器及声明一致，移除六项应用模板未使用的通用工具类。无头开发页面直接修改实际工作台模板和导入新增样式来源均在同一文档完成 TSX 和 CSS 热更新。独立且未导入的探针文件未触发即时样式更新。Web 预览构建通过。原生 WebView2 从创建窗口到就绪的耗时待独立环境复验。对照摘要位于 `.cache/dev-css-sources-20261208-191239Z/startup-comparison.json`，SHA-256 为 `a68808380bc0c95652a03a62ab9f22044e6605b6ba58fedcc0b9db3d16f993f0`。 [样式入口](../src/index.css)

同一 Web 产物通过真实 Host 配对、归档搜索、滚动和并行录制，独立读回 4,096 条归档和 384 条新增记录。收据位于 `.cache/dev-css-sources-20261208-191239Z/actual-host/`，两份读回报告的 SHA-256 为 `f6d2bdad1b85c7bd7e3fcb4ce7bea0578ff91572dc77e568948f61a0badeeac2` 和 `5a7e2cb33389499cd921d19bf06143b08486b92a386005d6153c60b1af51ab39`。

Windows 共通过 86 项无头 Chromium 检查，覆盖启动提示、草稿、主题、明暗无障碍、中英窄窗、诊断、回放及工作区流程。26 项启动与 Vite 脚本检查、TypeScript、格式和需求账本检查通过。浏览器日志 `.cache/dev-css-sources-20261208-191239Z/browser.log` 的 SHA-256 为 `4084ca7c9bdfe469cc538f5dfc7215db72cd3c62a1c4a8b3a15256c947301c07`。

## 仓库审查接续

2026-12-08 从 `34f5e1b5` 建立短期分支 `fix/repository-audit-20261208`。在 `.cache/repository-audit-20261208/` 的独立工作树审查和修复，主工作区 `fix/replay-during-capture` 的回放候选和复现记录保留供原任务接续。此批检查覆盖主库及宿主锁定的市场版本。市场按独立仓库规范校验，市场改动、合入和 gitlink 更新走各自交付。

Windows 使用固定 Node 26.13.0、pnpm 12.16.1 和 Rust 1.99.1。Vitest 通过 200 个文件的 3,037 项测试，最终生产构建与无头浏览器的 45 项工作台、配对、草稿和回放场景通过。Host 单测通过 349 项，另有 91 项按运行条件标为忽略。设备身份、只读回放和共享文档集成测试合计通过 54 项。Core、IPC、客户端、CLI 和 MCP 的无头单测通过 104 项。工程脚本通过 791 项，另有 8 项按条件跳过。桌面系统命令测试通过 7 项。类型、lint、格式、配置、账本、Host 契约、桌面绑定、全工作区全目标 Clippy 和 Linux X11 热键交叉编译通过。 [测试指南](./testing.md#日常验证范围)

独立市场提交 `9ec5db0` 的 6 项本机测试和宿主签名目录互操作通过，Unix 命名管道测试按平台跳过。真实桌面、串口实机、四目标里程碑和正式签名发行按各自环境继续验收。

- 录制恢复先发布目录，再登记并封存 Host 引用。存储异常时可能留下完整恢复目录，重试遇到同名目标。后续验收应按原始归档指纹和实际目录身份幂等完成发布，并覆盖目录发布后、引用登记前后的故障与重启。 [恢复发布](../crates/host/src/capture/recovery.rs) · [引用登记](../crates/host/src/capture/mod.rs)
- 校准参考实现按清单的 Unicode 代码点计数验证 24 字上限，已覆盖边界。内置协议字段、自动化和独立市场协议学习共用的字段解析器仍按 UTF-16 代码单元计数，补充平面字符的跨插件兼容需要随各自的新签名版本复验。Web SDK 关闭视图后仍可能收到异步错误，随图表的新签名版本修复并复验浏览器生命周期、旧包兼容和当前归档摘要。 [Web SDK](../packages/plugin-sdk/src/web.ts) · [图表制品检查](../scripts/product-chart.test.mjs)

- 依赖复审清除了本轮发现的 6 条 Rust 和 9 条 npm 公告。Rust 保留 6 条停止维护警告和 Linux GTK3 的 `glib 0.18.5` 警告，后者需随 Tauri 的 GTK 依赖栈评估。 [依赖审计](./testing.md#依赖审计)
- 构建报告中的 `i18n-context` 分块主要包含生成的 Host 契约校验器。多语言字典和工作台工具也占用首屏体积。调整加载边界时需测量真实首屏、对话框焦点，以及生成校验器和签名插件的兼容性。 [契约与功能接线](./development.md#契约与功能接线)
- 4 worker 的无头验收曾在 410 像素宽的录制检索场景观察到回放区清空。最终候选用 2 workers 通过两种宽度的检索场景。并发压力下的授权续检与百万条归档组合沿原回放任务继续核对。 [百万条归档与并行录制复验](./acceptance.md#百万条归档与并行录制复验)

### 共享实现

通知统一经应用通知入口提交。插件和工作台共用状态通知生命周期，实际操作事件继续用回执身份做跨工具去重。取消按钮和焦点恢复复用共享对话框。串口固件、USB DFU 和 OpenOCD 共用文件与范围展示、确认或扫描控件，各工具继续按自身授权参数提交。文件传输共用方向、块大小、状态和取消控件。三种语法高亮共用分析预算和文本渲染。 [界面规范](./conventions.md#界面)

工作台和设置保存统一识别操作的进行态与终态。会话回执统一核对执行主机与目标会话身份。图表、帧分析和协议诊断共用来源事件的主机、会话与轮次校验。Host SDK 共用停止等待、定时器清理和晚结果处理，原生与浏览器传输继续负责各自的底层请求。Rust 调用方共用新请求 ID 生成和桌面 RPC 回包提取，已有请求 ID 随原业务操作传递。 [应用操作状态](../src/lib/operation-state.ts) · [Host SDK 等待](../packages/host-client/src/wait.ts)

专项 CI 脚本共用候选身份、日志和收据，只有预期用例实际通过才生成成功收据。HTTP 控制与浏览器配对共用有界启动帧读取，录制场景共用文件指纹快照。多个内置插件共用来源、清单和成品摘要测试。 [专项验证证据](../scripts/ci-host-evidence.mjs) · [启动帧读取](../e2e/host-startup-handoff.mjs)

Windows 本机复验通过 202 个 Vitest 文件的 3,047 项测试、800 项 Node 脚本测试和 56 个不同的无头浏览器场景。脚本测试另有 8 项按条件跳过。Rust 六个包的库与二进制单测通过 651 项，另有 106 项按套件条件忽略。桌面生产构建、Web 预览构建、类型、lint、格式、配置、账本和全工作区全目标 Clippy 通过。真实桌面、串口与烧录硬件、四目标 CI 和签名发布仍按对应环境验收。 [测试指南](./testing.md)
