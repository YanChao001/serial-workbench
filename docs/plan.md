# 路线与进度

**开发已暂停（2026-12-12）。** 记录基于主线 [`3b90a1f6`](https://github.com/YanChao001/serial-workbench/commit/3b90a1f6de14c7e67e5fda100f34e043beb04614)。恢复时从 [macOS 工作台烧录](#当前任务顺序)接续。

[恢复开发前](#恢复开发前) · [验收统计](#验收统计) · [软件进展](#软件验收进展) · [首发范围](#首发范围与平台决策) · [阶段路线](#阶段路线) · [历史证据](#历史证据与阶段交付)

## 当前执行与下一步

### 恢复开发前

1. 在主工作区运行 `git status --short --branch` 和 `git log -1 --oneline`，对照上方基准确认暂停后的变化。
2. 暂停时检出的分支为 `test/macos-esptool-desktop`，工作树中的 [macOS 测试对端](../crates/host/examples/macos_firmware_peer.rs)有未提交改动。用 `git diff HEAD -- crates/host/examples/macos_firmware_peer.rs` 查看当前差异。这部分尚未计入主线验收。
3. 对照[烧录需求](./requirements.md#文件传输与固件烧录--9-条)、[补充需求](./requirements.md#旧项目补充需求承接--28-条)和[预检选项](./testing.md#运行时预检)，确认本轮要补的证据。沿用[单任务流程](./conventions.md#主工作区与单任务)。

### 当前任务顺序

1. **AUTO-18 / XFER-07，macOS esptool。** Apple Silicon 和 Intel 已用独立签名扩展和隔离对端验证版本探测、非法输入拒绝、取消、默认 stub 写入、整片读回和串口交还。恢复后在原生工作台验证系统选文件、擦除范围确认和串口恢复后的双向收发。[扩展验收](./acceptance/firmware.md#macos-esptool-默认-stub-写入与整片读回) · [已有 AVRDUDE 和 BOSSA 工作台用例](./acceptance/firmware.md#macos-原生工作台烧录auto-18xfer-07)
2. **首发核心流程。** 软件验收已覆盖 AUTO-19、LOG-01、LOG-08、LOG-09、LOG-14、SESS-06 和 LAN-01。按条件补测独立接线、USB 拔插、跨物理机通信和签名安装。[原始日志](./acceptance/logging.md#原始字节日志log-01) · [会话恢复](./acceptance/logging.md#会话崩溃恢复sess-06) · [配对与 LAN](./acceptance/lan.md#配对浏览器与-lan)
3. **按需扩展与发行。** 对照[首发范围](#首发范围与平台决策)选择工具和适用平台，补齐实物板卡、最低系统和公开市场签名分发证据。[烧录配方](./acceptance/firmware.md#工作台烧录配方发现与确认auto-18xfer-07) · [市场验收](./acceptance/extensions.md#fut-07-software-acceptance)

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

- **配对浏览器与收发。** FUT-08 已通过四目标软件验收，Windows 另测了原生桌面的配对、接管与撤权。LINE-10 已验证字符映射、部分写入和结果未知。[浏览器验收](./acceptance/lan.md#四目标浏览器工作台验收fut-08) · [字符重映射](./acceptance/io.md#字符重映射line-10)
- **实时图表与接收。** VIZ-02 在 Windows 已验证四通道百万点和并行录制。用 Host 与浏览器的单调时钟校准从采样到显示的延迟，复核首批长帧、合成画面、实际屏幕帧率和录制完整性。[Raw 投递对照](./acceptance/charts.md#raw-投递计账与录制异常取证) · [连续接收](./acceptance/charts.md#连续接收正文布局viz-02disp-15)
- **负载与背压。** PERF-04 已通过四目标 600 秒签名解析器负载和背压测试。PERF-02 还需测慢视图下的工作台控制响应。物理高波特率和 72 小时长稳分别验收。[负载收据](./acceptance/host.md#四目标签名解析器组合负载) · [背压与流控](./acceptance/host.md#背压与流控perf-04)
- **百万条回放。** DISP-15、PERF-06 已在四目标通过常速和四倍降速软件验收。八轮均独立读回百万条原记录和并行新增记录。[早期失败](https://github.com/YanChao001/serial-workbench/actions/runs/48228425917/job/148049152730) · [复验收据](./acceptance/archive.md#百万条归档与并行录制复验)
- **连接与驱动。** Windows 双 CH340 已验证身份与改绑，实际换口、持续拔插、断线重连和控制线仍待验。com0com 在托管作业中驱动注册超时，需在允许驱动启动的独立 Windows 环境验证发现、收发和移除。[重绑定](./acceptance/connections.md#设备身份与重绑定conn-03conn-18) · [虚拟串口对](./acceptance/connections.md#虚拟串口对conn-11)
- **网络与存储。** UDP 仍需检查普通 macOS 账号的本地网络许可。日志还需验证真实文件系统耗尽和整机断电。[UDP](./acceptance/network.md#udpnet-02) · [异步写盘](./acceptance/logging.md#异步写盘log-06) · [崩溃恢复](./acceptance/logging.md#崩溃安全log-12)

### 已合入待发行验收

LOG-03 的独立签名 SQLite 导出已通过四目标软件及 Windows COM5 实录验收。公开市场签名分发和正式发行使用各自的发布候选继续验收。 [SQLite 专项](./acceptance/logging.md#结构化日志log-03) · [交付 PR #236](https://github.com/YanChao001/serial-workbench/pull/236) · [四目标 CI](https://github.com/YanChao001/serial-workbench/actions/runs/47746730440/attempts/2)

### 全平台开发与里程碑验收

开发中做受影响的本地检查。阶段或发行候选集中触发一次四目标完整 CI。共享能力覆盖 Windows x64、Linux x64 和 macOS 两种架构，系统专属能力按适用平台验收。证据须记录候选、平台、执行范围及结果。软件、实机和正式发行分别登记。 [测试流程](./testing.md#持续集成) · [专项验收](./acceptance.md)

## 首发范围与平台决策

需求矩阵的 244 个纳入项是长期交付范围。首发候选按代表性用户流程独立验收，公开前确认具体范围与支持承诺。

| 范围             | 候选内容与验收入口                                                                                                                                         |
| ---------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 首发核心候选     | 串口设备识别与连接、Text/HEX 收发、会话与工作区、录制回放、异常与重连、授权以及可验证的安装与升级。桌面、CLI、MCP 和配对浏览器分别核对所声明的入口与权限。 |
| 首批签名扩展候选 | 通用分帧、自动化等随包流程，及能证明工具契约可复用的按需烧录配方。市场先验可信来源的签名、实际安装、相容升级与撤销。                                       |
| 后续分批         | 其他烧录器、专业协议和分析、仪器与 USB/BLE、数据库和网关按场景拆分。各项保留原需求 ID 和适用验收。批量烧录依赖单工具稳定闭环。                             |

正式发布前需要确认以下产品决策。

- **正式支持平台。** 现有平台矩阵保留为验收输入。Windows 候选优先用仍受支持的 Windows 11 x64 版本验证。24H2 按版本类型登记，Windows 10 22H2 保留兼容验证项并单独确认维护责任。macOS 两架构和 Linux 既有目标按实际安装及运行时证据复核。 [平台目标](./requirements.md#平台目标) · [最低系统与供应商支持](./contracts/runtime-distribution.md#最低系统与供应商支持)
- **市场发布者范围。** 首批候选使用明确批准的发布者，独立发布身份、端点和撤销有证据后确认公开范围。面向更多第三方投稿时，先明确审查和运行边界。 [市场架构](./architecture.md#宿主插件市场fut-07)
- **放行证据。** 首发按确认的功能和平台表检查真机、最低系统和正式签名包。软件报告、兼容性观察和对外支持承诺各自记录。其他纳入项按对应版本继续验收。 [安装与发行验收](./acceptance/release.md#安装与发行验收)

### 验收边界与未决问题

- Windows COM5 的 115200 8N1 短接回环覆盖持续收发、录制、回放与恢复。物理双机 IPv4/IPv6 角色互换、独立接线设备与适用实机继续取证。 [持续串口验收](./acceptance/logging.md#windows-串口持续收发与录制) · [实机恢复](./acceptance/logging.md#windows-com5-实机恢复)
- M6 仍需最低系统、正式签名安装及三平台各 72 小时长稳。Windows x64 断网实装须在没有 WebView2 的隔离环境测同一候选，保留生效配置、内置安装材料及产物摘要。负载报告核对完整进程树峰值 RSS 与全局 CPU。 [安装与发行验收](./acceptance/release.md#安装与发行验收) · [平台边界](./contracts/runtime-distribution.md#windows-10-的供应商支持冲突)

## 阶段路线

| 阶段   | 交付边界                                                                                                                  |
| ------ | ------------------------------------------------------------------------------------------------------------------------- |
| M0–M1b | 契约与独立 Host 基座，系统串口、PTY、Virtual、三入口收发、录制回放和工作区。                                              |
| M2     | 可信 Node、Web UI、worker、离线 runtime、三个参考包、配对浏览器与 LAN 双 Host 软件验收。                                  |
| M3     | 用公开 SDK 和真实参考场景验证协议协商、预算、升级和故障恢复，冻结 v1。 [冻结前验收](./acceptance/host.md#m3-契约冻结)     |
| M4     | 交付终端、协议、图表、自动化、传输网络与诊断内置能力。                                                                    |
| M5     | 交付专业设备、烧录和分析插件、市场收录分发与离线工具。M4/M5 按需求 ID 选择独立对端及失败、取消场景。                      |
| M6     | 入口核对前序软件证据。出口逐项通过 [T01—T14](./requirements.md#附件验收方案与功能映射) 的适用实机、平台、长稳与发行验收。 |

平台验收范围见[需求矩阵](./requirements.md#平台目标)。公开部署和发布的触发条件见[交付检查](./development.md#交付检查)。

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
