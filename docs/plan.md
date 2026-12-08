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

### 当前的软件接续

烧录板卡、剩余适用平台和正式市场端点待环境齐备后续验。VIZ-02 的长录制分页绘图、独立 Raw 订阅，以及 Windows 四通道各百万点与并行录制已有软件证据。空闲后首个短接收块的额外通知等待已缩短。按原有换行分段减少了连续追加的布局用时，但同屏交叉测量的动画回调 P95 在两对中变长，方案已撤回。位置补偿对照仍触发同样次数的布局，第二、三批变慢，已撤回。字符类别对照把下一轮性能定位缩小到二进制正文的控制字符排版及同屏长帧。VIZ-16 的实时滚动图表游标、字段及源字节定位已通过软件验收。长记录翻页已缩小 UTF-8 解码范围。末行尺寸通知和只在首次溢出时延后定位的候选分别因像素漂移及同屏帧间隔回退而撤回。DISP-11 已完成软件验收，检查了真实 Host 冻结期间的采集、录制、恢复与缓存裁剪偏移。百万行录制正在复验，封存后核对完整性。DISP-12 已完成软件验收，过滤期间真实收发与封存回放逐事件一致。DISP-13 已完成软件验收，同一跨记录选区的六种复制格式及解码、时间戳选项通过，取消操作留下的选区已修复。DISP-14 已完成软件验收，合并行及回执更新后的原始事件可定位，并验证已加载的回放页。DISP-16 和 TERM-14 已完成共享排版的软件验收。DISP-17 已完成双会话拆屏、实时追加与独立位置的软件验收。百万行录制期间接续 DISP-18，核对实时字段、质量及实际应答口径。大块正文首批布局、同屏 60 FPS、T06 适用平台及发行继续验收。 [长录制图表](./acceptance.md#长录制字段图表viz-02) · [实时字段图表](./acceptance.md#实时字段图表viz-02) · [连续接收正文布局](./acceptance.md#连续接收正文布局viz-02disp-15) · [字节字段图表联动](./acceptance.md#字节字段图表联动viz-16) · [长记录翻页](./acceptance.md#长记录翻页disp-15perf-06) · [接收视图冻结](./acceptance.md#接收视图冻结disp-11) · [查找与过滤](./acceptance.md#查找与过滤的录制一致性disp-12) · [多格式复制](./acceptance.md#多格式复制disp-13) · [行号、包号与原事件定位](./acceptance.md#行号包号与原事件定位disp-14) · [终端字体与 HEX 对齐](./acceptance.md#终端字体与-hex-对齐disp-16term-14) · [双会话对比](./acceptance.md#双会话对比disp-17) · [结构化表格](./acceptance.md#结构化表格disp-18)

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
