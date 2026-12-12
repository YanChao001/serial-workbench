# 路线与进度

**开发已暂停（2026-12-12）。** 记录基于主线 [`3b90a1f6`](https://github.com/YanChao001/serial-workbench/commit/3b90a1f6de14c7e67e5fda100f34e043beb04614)。恢复时先核对 macOS 烧录现场，串口主线从[设备身份与重连](#当前任务顺序)接续。

[恢复开发前](#恢复开发前) · [当前任务](#当前任务顺序) · [验收统计](#验收统计) · [首发范围](#首发范围与平台决策) · [发行准备](#发行准备与验收顺序) · [后续功能依赖](#后续功能依赖) · [历史证据](#历史证据与阶段交付)

## 当前执行与下一步

### 恢复开发前

1. 在主工作区运行 `git status --short --branch` 和 `git log -1 --oneline`，对照上方基准。暂停时的开发分支为 `test/macos-esptool-desktop`。用 `git diff HEAD -- crates/host/examples/macos_firmware_peer.rs` 确认[测试对端](../crates/host/examples/macos_firmware_peer.rs)的未提交改动。未提交的内容只在工作树中，先核对并保留，不能仅凭分支名判断进度。
2. 对照[首发候选](#首发范围与平台决策)确认本轮要交付的流程、入口和平台。尽早核对实机、最低系统、离线安装环境和签名材料是否可用。尚未确定的扩展留在候选清单，保留各平台原有验收目标。

### 当前任务顺序

**先收尾 macOS esptool，再回到串口主线。** AUTO-18、XFER-07 的[扩展专项](./acceptance/firmware.md#macos-esptool-默认-stub-写入与整片读回)已通过。下一步按[桌面接入顺序](./acceptance/firmware.md#待接入的-macos-esptool-工作台场景)补对端测试。本轮收尾条件是 Apple Silicon 与 Intel 均通过原六例及新增的 esptool 成功场景，并核实独立读回、串口交还和双向收发。新工具和批量烧录留到[后续批次](#后续功能依赖)。

若缺少[原生预检](./testing.md#原生预检)环境或本轮未选烧录，按[单任务流程](./conventions.md#主工作区与单任务)留下恢复条件，直接做第 1 项的断线恢复联测。实物板卡和正式分发继续单独验收。

**后续选任务时优先完成已有功能。** 按下表从上往下找一个能独立验证的场景，优先处理影响连接、收发、录制恢复和持续运行的 `in-progress` 项。对照[账本](./feature-status.json)和[专项验收](./acceptance.md)判断缺口。功能已有实现时先补验证，复现问题再修。只有实机或发行待验时，保留该阶段的待办，继续下一项软件工作。

| 顺序 | 先做什么                                                                                                                                                            | 这一步要验证的结果                                                                                                                                                  |
| ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1    | [设备识别与重绑定](./acceptance/connections.md#设备身份与重绑定conn-03conn-18) → [重连](./acceptance/connections.md#自动重连conn-07)。CONN-01—04/07/18、PERF-09     | 同型设备占用旧端口时，收藏和自动重连不得误连。身份不明确时提示重绑，另验重连期间停止与撤权。                                                                        |
| 2    | [Host 会话与线路](./acceptance/host.md#host-软件验收)。CONN-05/15/16、LINE-01—08/16/17、SESS-07                                                                     | 先验证只读、并发写入仲裁及逐字段配置回执。部分成功或结果未知时暂停发送，配置确认后恢复。再按驱动及接线实测流控和 BREAK。                                            |
| 3    | [文本与 HEX](./development.md#接收与发送) → [原始录制](./acceptance/logging.md#原始字节日志log-01)。LINE-11/12、TERM-05/06、IO-01—07、DISP-02—05、LOG-01/13         | 从固定样本开始，核对切块解码、行尾与校验顺序，再验历史和命令库重用、节流与取消。按字节对照预览、实际回执、对端和录制，标明部分写入与未知范围。                      |
| 4    | [工作区恢复](./acceptance/clients.md#工作区打开与恢复sess-02) → [异常恢复](./acceptance/logging.md#会话崩溃恢复sess-06)。CONN-06、SESS-02/06、AUTO-15、LOG-06/08/12 | 载入配置不自动连接或执行脚本。中断后核对原件、可读前缀、只读回放与未决操作。录制恢复到新目录，重启不重发。                                                          |
| 5    | [无头批次](./acceptance/automation.md#无头批次与退出契约auto-11auto-17)与[多端访问](./acceptance/lan.md#配对浏览器与-lan)。AUTO-11/17、FUT-04/08、SEC-12、NET-11    | 在同一会话上对照桌面、CLI、MCP 和配对浏览器的可用操作、撤权与终态。LAN-01 再单独验双机换位、断网与恢复。                                                            |
| 6    | [慢读者与并行录制](./acceptance/host.md#四目标签名解析器组合负载)。PERF-02/03/05/07/10                                                                              | 先核对采集和录制连续性、缺口来源、控制延迟及资源峰值，再优化慢视图与图表。区分慢读者按策略停止和[录制意外溢出](./acceptance/charts.md#raw-投递计账与录制异常取证)。 |
| 7    | [发行候选](#发行准备与验收顺序)。SEC-01/04/06/11、PERF-08                                                                                                           | 汇总本版软件与实机结果，用固定候选完成安装、升级、离线、失败恢复和长稳。                                                                                            |

**第 1 项从一次断线恢复开始。** [Host 用例](../crates/host/tests/device_runtime.rs)已覆盖换代、撤权和旧队列不重发，[工作台用例](../e2e/browser/workspace-workflow.spec.ts)已检查策略保存和打开。用受控对端联测 Host 和工作台，核对断线前的历史仍可读、恢复后收到新数据、旧 TX 没有重发。身份变化走重绑分支，确认前保持断开。

授权、取消、键盘与无障碍随功能验证。前四项先用受控对端与虚拟设备验证软件行为。设备到位时对照 [T01–T14](./requirements.md#附件验收方案与功能映射)补[实机证据](#验收边界与未决问题)。

### 验收统计

[需求矩阵](./requirements.md)共 247 项。下表只统计[账本](./feature-status.json)中长期纳入的 244 项。FUT-10、CONN-19 排除，NET-13 延期。每项需求分别记录软件、硬件和发行状态。

| 验收 | 通过 | 进行中 | 未开始 | 受阻 | 不适用 |
| ---- | ---: | -----: | -----: | ---: | -----: |
| 软件 |   84 |    124 |     36 |    0 |      0 |
| 硬件 |    5 |     15 |    207 |    9 |      8 |
| 发行 |    0 |      0 |    227 |   17 |      0 |

`in-progress` 表示已有工作、验收未完成，暂停时保留原状态。`blocked` 用于有明确阻塞条件的场景。当前纳入项没有 `failed`，出现时单列统计。三阶段分别判定，纳入项的软件阶段不能标为 `not-applicable`。

按需求 ID 查对应阶段的 `evidence`。标为 `passed` 时至少提供一条 HTTPS PR 或 Release 标签页链接。CI 作业、实测收据和复验步骤放在 PR 或[专项验收](./acceptance.md)。[账本检查](../scripts/check-feature-status.mjs)核对编号、字段和链接格式，验收范围与结果仍需对照实际记录。

### 软件验收进展

- **录制与恢复。** AUTO-19、LOG-01/08/09/14、SESS-06、LAN-01 已通过各自的软件验收。优先复用[录制夹具](./acceptance/replay.md#离线录制夹具auto-19)和[原始日志](./acceptance/logging.md#原始字节日志log-01)作为回归基线。
- **配对浏览器与收发。** FUT-08 已通过四目标软件验收，Windows 另测了原生桌面的配对、接管与撤权。LINE-10 已验证字符映射、部分写入和结果未知。[浏览器验收](./acceptance/lan.md#四目标浏览器工作台验收fut-08) · [字符重映射](./acceptance/io.md#字符重映射line-10)
- **实时图表与接收。** VIZ-02 在 Windows 已验证四通道百万点和并行录制。用 Host 与浏览器的单调时钟校准从采样到显示的延迟，复核首批长帧、合成画面、实际屏幕帧率和录制完整性。[Raw 投递对照](./acceptance/charts.md#raw-投递计账与录制异常取证) · [连续接收](./acceptance/charts.md#连续接收正文布局viz-02disp-15)
- **负载与背压。** PERF-04 已通过四目标 600 秒签名解析器负载和背压测试。PERF-02 还需测慢视图下的工作台控制响应。物理高波特率和 72 小时长稳分别验收。[负载收据](./acceptance/host.md#四目标签名解析器组合负载) · [背压与流控](./acceptance/host.md#背压与流控perf-04)
- **百万条回放。** DISP-15、PERF-06 已在四目标通过常速和四倍降速软件验收。八轮均独立读回百万条原记录和并行新增记录。[早期失败](https://github.com/YanChao001/serial-workbench/actions/runs/48228425917/job/148049152730) · [复验收据](./acceptance/archive.md#百万条归档与并行录制复验)
- **连接与驱动。** Windows 双 CH340 已验证身份与改绑，实际换口、持续拔插、断线重连和控制线仍待验。com0com 在托管作业中驱动注册超时，需在允许驱动启动的独立 Windows 环境验证发现、收发和移除。[重绑定](./acceptance/connections.md#设备身份与重绑定conn-03conn-18) · [虚拟串口对](./acceptance/connections.md#虚拟串口对conn-11)
- **网络与存储。** UDP 仍需检查普通 macOS 账号的本地网络许可。日志还需验证真实文件系统耗尽和整机断电。[UDP](./acceptance/network.md#udpnet-02) · [异步写盘](./acceptance/logging.md#异步写盘log-06) · [崩溃恢复](./acceptance/logging.md#崩溃安全log-12)

### 已合入待发行验收

暂停时，硬件受阻的 9 项也都在发行受阻的 17 项中。账本没有逐项列出原因，以下按建议复验条件分组。恢复时先确认实际阻塞点，取得证据后分别更新。

| 待确认的条件                               | 对应受阻项                                       |
| ------------------------------------------ | ------------------------------------------------ |
| 独立接线对端、取消与发送回执               | TERM-10、IO-08/09/10/11/12、XFER-03 的硬件与发行 |
| 录制交互对端                               | LOG-09 的硬件与发行                              |
| 两台 Windows 物理机和真实串口              | LAN-01 的硬件与发行                              |
| 签名安装后的录制、恢复、离线夹具及发送验证 | IO-14、LOG-01/08/14、SESS-06、AUTO-19 的发行     |
| 市场发布者及正式分发                       | PROTO-12、FUT-05 的发行                          |

LOG-03 的独立签名 SQLite 导出已通过四目标软件及 Windows COM5 实录验收。公开市场签名分发和正式发行使用各自的发布候选继续验收。 [SQLite 专项](./acceptance/logging.md#结构化日志log-03) · [交付 PR #236](https://github.com/YanChao001/serial-workbench/pull/236) · [四目标 CI](https://github.com/YanChao001/serial-workbench/actions/runs/47746730440/attempts/2)

### 全平台开发与里程碑验收

开发中做受影响的本地检查。阶段或发行候选集中触发一次四目标完整 CI。共享能力覆盖 Windows x64、Linux x64 和 macOS 两种架构，系统专属能力按适用平台验收。证据须记录候选、平台、执行范围及结果。软件、实机和正式发行分别登记。 [测试流程](./testing.md#持续集成) · [专项验收](./acceptance.md)

## 首发范围与平台决策

244 个纳入项是长期范围。优先验证用户能否选对设备、准确收发、保存并恢复记录。下表供版本取舍，开始准备候选前确认本版功能、平台及分发方式。

| 范围             | 候选内容与验收入口                                                                                                                                         |
| ---------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 首发核心候选     | 串口设备识别与连接、Text/HEX 收发、会话与工作区、录制回放、异常与重连、授权以及可验证的安装与升级。桌面、CLI、MCP 和配对浏览器分别核对所声明的入口与权限。 |
| 首批签名扩展候选 | 通用分帧、自动化等随包流程，及能证明工具契约可复用的按需烧录配方。市场先验可信来源的签名、实际安装、相容升级与撤销。                                       |
| 后续分批         | 其他烧录器、专业协议和分析、仪器与 USB/BLE、数据库和网关按场景拆分。各项保留原需求 ID 和适用验收。批量烧录依赖单工具稳定闭环。                             |

选定首发流程后，按以下条件判断能否对外承诺。

- **正式支持平台。** 现有平台矩阵保留为验收输入。Windows 候选优先用仍受支持的 Windows 11 x64 版本验证。24H2 按版本类型登记，Windows 10 22H2 保留兼容验证项并单独确认维护责任。macOS 两架构和 Linux 既有目标按实际安装及运行时证据复核。 [平台目标](./requirements.md#平台目标) · [最低系统与供应商支持](./contracts/runtime-distribution.md#最低系统与供应商支持)
- **市场发布者范围。** 首批候选使用明确批准的发布者，独立发布身份、端点和撤销有证据后确认公开范围。面向更多第三方投稿时，先明确审查和运行边界。 [市场架构](./architecture.md#宿主插件市场fut-07)
- **放行证据。** 首发按确认的功能和平台表检查真机、最低系统和正式签名包。软件报告、兼容性观察和对外支持承诺各自记录。其他纳入项按对应版本继续验收。 [安装与发行验收](./acceptance/release.md#安装与发行验收)

### 发行准备与验收顺序

1. **确定范围时就准备环境。** 按 SEC-06/11 核对依赖、工具、许可、来源和版本，确认签名与更新配置、离线安装材料、最低系统和实机可用性。Windows [便携 ZIP](./development.md#构建与发布)当前把数据写入用户目录。若本版承诺 UX-11，需先实现程序目录存储，再测不可写目录与换机授权。
2. **定版前先做短测。** 用已选场景预验安装、升级、失败恢复与卸载。提前准备 PERF-01 的独立对端和逐速率样本，参考 AUTO-10 验证序号、校验和、资源趋势与停止逻辑。先跑短时组合负载，确认没有未解释的丢失、误发或持续资源增长。随功能核对 UX-02/04/10/13/14 的键盘、缩放、屏读和中英体验。
3. **固定候选后做正式验收。** 按[全平台验收](#全平台开发与里程碑验收)核对同一候选，记录最终包摘要。先验最低系统、签名安装、离线启动、跨版本升级、失败恢复和实机流程，再投入三平台各 72 小时的 PERF-08 长稳。候选变化时核对受影响的证据，正式结果对应实际交付版本。
4. **发布前核对缺口。** 对照本版清单逐项核对适用的软件、实机和发行证据。仍受阻的功能需解决阻塞或明确调整本版范围。按[交付检查](./development.md#交付检查)核对授权、发布模板与更新清单。

### 验收边界与未决问题

- Windows COM5 的 115200 8N1 短接回环覆盖持续收发、录制、回放与恢复。物理双机 IPv4/IPv6 角色互换、独立接线设备与适用实机继续取证。 [持续串口验收](./acceptance/logging.md#windows-串口持续收发与录制) · [实机恢复](./acceptance/logging.md#windows-com5-实机恢复)
- Windows x64 断网实装须在没有 WebView2 的隔离环境测同一候选，保留生效配置、内置安装材料及产物摘要。负载报告核对完整进程树峰值 RSS 与全局 CPU。 [安装与发行验收](./acceptance/release.md#安装与发行验收) · [平台边界](./contracts/runtime-distribution.md#windows-10-的供应商支持冲突)

## 阶段路线

M0–M6 描述能力归属和验收阶段。Host RPC 1.0 已合入，公开 SDK、真实客户端和各平台安装升级仍按各自条件判定。M4 与 M5 可以交错推进，M6 的环境准备和定向预验可提前开展。

| 阶段   | 交付边界                                                                                                                  |
| ------ | ------------------------------------------------------------------------------------------------------------------------- |
| M0–M1b | 契约与独立 Host 基座，系统串口、PTY、Virtual、三入口收发、录制回放和工作区。                                              |
| M2     | 可信 Node、Web UI、worker、离线 runtime、三个参考包、配对浏览器与 LAN 双 Host 软件验收。                                  |
| M3     | 用公开 SDK 和真实参考场景验证协议协商、预算、升级和故障恢复，冻结 v1。 [冻结前验收](./acceptance/host.md#m3-契约冻结)     |
| M4     | 交付终端、协议、图表、自动化、传输网络与诊断内置能力。                                                                    |
| M5     | 交付专业设备、烧录和分析插件、市场收录分发与离线工具。M4/M5 按需求 ID 选择独立对端及失败、取消场景。                      |
| M6     | 入口核对前序软件证据。出口逐项通过 [T01—T14](./requirements.md#附件验收方案与功能映射) 的适用实机、平台、长稳与发行验收。 |

平台验收范围见[需求矩阵](./requirements.md#平台目标)。公开部署和发布的触发条件见[交付检查](./development.md#交付检查)。

### 后续功能依赖

先按本版用户流程选择一行，再按行内依赖推进。编号包含已实现的前置能力，当前状态查[账本](./feature-status.json)。这些方向可以分别交付。

| 方向           | 推荐顺序与验证重点                                                                                                                                                                                                                                                                                                    |
| -------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 连接与排障     | 先区分占用、拒绝访问和设备移除（CONN-08/09），再接诊断引导（DIAG-01—03）。CONN-10 连接时序要验证中途取消。CONN-11 的 Windows 驱动另取独立环境。                                                                                                                                                                       |
| 终端与显示     | TERM-05/06 切块解码和 SEC-08 序列处理先于终端兼容（TERM-01—04/07—13/15/16）。DISP-06—09 的颜色、高亮和分帧须能定位原字节。                                                                                                                                                                                            |
| 工作区与界面   | 先核对 SESS-01/03—05 的模板、克隆和多窗状态，再验 SESS-08、UX-05 布局恢复与 VIZ-11 拖拽。VIZ-12、AUTO-16 复用导入预览。UX-01/03/06—09/12 随命令、主题、状态、通知、选区、示例和编辑操作复验。                                                                                                                         |
| 协议分析       | 复用[分帧与字段](./acceptance/protocols.md#通用分帧proto-01)。先按 PROTO-20 核对事务、异常和迟到响应，再补 PROTO-04/09/10/14/17。用可重放样本核对 PROTO-08/11/13/15 的异常、对比、错误注入和状态流转。                                                                                                                |
| 脚本与插件     | 先验证 AUTO-13/14、SEC-03/07/09 的授权、事件与资源回收。AUTO-01—05 从运行和终态开始，再验编辑、调试、录制与断言。AUTO-07/08 核对重复触发和休眠。PROTO-06 脚本编解码先测单个解析器，再做 PROTO-18 多解析器隔离。                                                                                                       |
| 图表与仪器     | 先核对 VIZ-01/02/10 的数据连续性、负载来源和显示性能。VIZ-03/14 复用字段和事件，VIZ-07—09 分别用姿态、轨迹和图像样本。VIZ-15 多设备同屏和 FUT-09 仪器联动先明确 PERF-11 的时钟来源与偏差。                                                                                                                            |
| 线路与设备     | LINE-15 已知序列作对照。LINE-09 需方向控制接线，LINE-13 区分轮试与硬件测量，LINE-14 记录驱动或仪器来源，再汇总 DIAG-04。DIAG-08 离线波形先用已知采样验证。CONN-13 的 BLE 路径先验 NET-12 服务与特征，CONN-14 直连、CONN-17 旁路分别验证后端能力。                                                                     |
| 传输与烧录     | XFER-01 先核对 [XFER-10 独占与交还](./acceptance/transfer.md#文件协议独占会话xfer-10)。AUTO-18 通用交接先于 [XFER-07 单工具配方](./acceptance/firmware.md#工作台烧录配方发现与确认auto-18xfer-07)。XFER-08 逐型号验证引导时序。XFER-09 批量执行只接入已验证终态和交还的单设备配方。DIAG-07 先核对镜像摘要与符号版本。 |
| 网络与协作     | AUTO-12 先对照[本机 HTTP](./acceptance/clients.md#本机-http-控制)与 CLI、MCP，再核对 WebSocket 和 TCP。NET-02 补系统权限，NET-04/05 分别验授权与积压。NET-10 先用一个数据库或网关验证重试与去重。FUT-06 协作基于 LAN-01、NET-11 的观察与控制权。                                                                      |
| 外部 AI 与市场 | 先验证 FUT-04、SEC-12 的读写范围和撤权，再验 FUT-01—03 的解析草案、日志诊断和人工接管。公开分发前按 SEC-10 区分完整性与身份校验，核对 [FUT-07 市场](./acceptance/extensions.md#fut-07-software-acceptance)的发布者、安装、升级与撤销。                                                                                |

## 历史证据与阶段交付

- 烧录与工具交接　[macOS 进程回收 #353](https://github.com/YanChao001/serial-workbench/pull/353) · [签名串口配方 #356](https://github.com/YanChao001/serial-workbench/pull/356) · [Windows 共享执行器 #365](https://github.com/YanChao001/serial-workbench/pull/365)
- 连接与收发　[com0com 驱动 #332](https://github.com/YanChao001/serial-workbench/pull/332) · [UDP #338](https://github.com/YanChao001/serial-workbench/pull/338) · [字符重映射 #360](https://github.com/YanChao001/serial-workbench/pull/360) · [配对浏览器 #372](https://github.com/YanChao001/serial-workbench/pull/372)
- 性能与负载　[百万条归档 #340](https://github.com/YanChao001/serial-workbench/pull/340) · [签名解析器与背压 #373](https://github.com/YanChao001/serial-workbench/pull/373)

[暂停前的路线快照](https://github.com/YanChao001/serial-workbench/blob/3b90a1f6de14c7e67e5fda100f34e043beb04614/docs/plan.md) · [烧录工具](https://github.com/YanChao001/serial-workbench/blob/3b90a1f6de14c7e67e5fda100f34e043beb04614/docs/plan.md#当前任务顺序) · [图表与日志](https://github.com/YanChao001/serial-workbench/blob/3b90a1f6de14c7e67e5fda100f34e043beb04614/docs/plan.md#当前的软件接续) · [串口与网络](https://github.com/YanChao001/serial-workbench/blob/3b90a1f6de14c7e67e5fda100f34e043beb04614/docs/plan.md#端口枚举与友好名) · [工作区布局](https://github.com/YanChao001/serial-workbench/blob/3b90a1f6de14c7e67e5fda100f34e043beb04614/docs/plan.md#工作区连接与运行弹层) · [首屏测量](https://github.com/YanChao001/serial-workbench/blob/3b90a1f6de14c7e67e5fda100f34e043beb04614/docs/plan.md#桌面开发首屏) · [仓库审查](https://github.com/YanChao001/serial-workbench/blob/3b90a1f6de14c7e67e5fda100f34e043beb04614/docs/plan.md#仓库审查接续)

## 验证基线

- **M0–M1b**　独立 Host、桌面、CLI、MCP、原始录制及 COM14 定向回环。[基座 PR #40](https://github.com/YanChao001/serial-workbench/pull/40) · [工作台 PR #47](https://github.com/YanChao001/serial-workbench/pull/47)
- **M2**　四目标软件验收，另有 Debian 和两种 macOS 架构的断网参考包作业。[M2 软件出口](https://github.com/YanChao001/serial-workbench/actions/runs/44829397705) · [逐项基线](https://github.com/YanChao001/serial-workbench/blob/76de8b4ddede80b06a237c313070c1aed1fdede5/docs/plan.md#验证基线)
- **M3**　Host RPC 1.0、独立事务、撤权、录制一致性和 T06 600 秒负载。[Host 1.0 PR #62](https://github.com/YanChao001/serial-workbench/pull/62) · [候选与收据](https://github.com/YanChao001/serial-workbench/blob/76de8b4ddede80b06a237c313070c1aed1fdede5/docs/plan.md#m3-契约与产品证据) · [M3 CI](https://github.com/YanChao001/serial-workbench/actions/runs/44853898708) · [Host 软件验收](./acceptance/host.md#host-软件验收)
- **M4**　内置功能分批交付。[M4 实现快照](https://github.com/YanChao001/serial-workbench/blob/76de8b4ddede80b06a237c313070c1aed1fdede5/docs/plan.md#m4-已有实现与待验)
- **M5**　VIZ-13 和 PROTO-16 软件验收。[MDF4 导出](./acceptance/analysis.md#mdf4-专业导出viz-13) · [字段标定](./acceptance/protocols.md#字段标定proto-16) · [M5 实现快照](https://github.com/YanChao001/serial-workbench/blob/76de8b4ddede80b06a237c313070c1aed1fdede5/docs/plan.md#m5-已有实现与待验)
- **跨阶段**　界面审查、四目标 CI 和 Windows 签名图表窗口。[GUI 规范](./gui-design.md) · [交付 PR #77](https://github.com/YanChao001/serial-workbench/pull/77) · [四目标 CI](https://github.com/YanChao001/serial-workbench/actions/runs/45503989022)

按日期追溯早期候选与收据见[历史路线快照](https://github.com/YanChao001/serial-workbench/blob/76de8b4ddede80b06a237c313070c1aed1fdede5/docs/plan.md#历史证据与阶段交付)，按需求查源码入口见[需求核对快照](https://github.com/YanChao001/serial-workbench/blob/76de8b4ddede80b06a237c313070c1aed1fdede5/docs/requirements-alignment.md)。部分旧产物已过期，可查同次作业日志。当前状态以[需求账本](./feature-status.json)为准。
