# 路线与进度

**项目开发中（2026-12-16）。** [macOS 仿真对端](https://github.com/YanChao001/serial-workbench/pull/378)、[工作台专项修复](https://github.com/YanChao001/serial-workbench/pull/379)和 [Windows 虚拟 COM 验证](https://github.com/YanChao001/serial-workbench/pull/380)已合入主线。本地验证、CI、主线交付、实机和发行证据分别记录。

[接续开发](#接续开发) · [当前任务](#当前任务顺序) · [验收统计](#验收统计) · [首发范围](#首发范围与平台决策) · [合并与暂缓](#合并与暂缓) · [发行准备](#发行准备与验收顺序) · [后续功能依赖](#后续功能依赖) · [历史证据](#历史证据与阶段交付)

## 当前执行与下一步

### 持续开发目标

**以可交付功能和逐项验收推进全部规划。** 每次接续先查[需求账本](./feature-status.json)，选一个能完成的用户操作，写清需求 ID、缺少的行为和通过条件。先修阻塞使用或可能误发、丢数据的故障，再推进下列功能。按依赖并行审查、实现与回归，共用 Rust target 串行使用并检查磁盘余量。

1. **补齐 CONN-15 统一连接入口。** 已按[连接类型与能力](./acceptance/connections.md#连接类型与能力conn-15)展示参数。Windows 命名管道已通过工作台夹具与真实 SDK 的收发、关闭验证，文件回放已核对只读操作。Virtual Echo 和随包 TCP 已通过同一用户脚本收发。TCP 录制回读已核对原始事件。PTY 脚本和录制回读已在 Linux x64 和 macOS 双架构分别通过。按[四目标候选 `23c80361`](https://github.com/YanChao001/serial-workbench/actions/runs/49592278539)核对收发与显示回归。Windows 命名管道、Linux 和双架构 macOS 的 Unix 域套接字均已通过 Host 脚本收发与录制回读。签名安装后补工作台发现、打开和关闭联测。LINE-11 [收发模式独立](./acceptance/connections.md#在线配置恢复conn-16)已通过软件验收，覆盖行输入、映射清空和内置序列重放，原生输入法另验。
2. **复验工作台跨平台交互。** VIZ-11 [分页仪表](./acceptance/clients.md#分页仪表viz-11)已通过软件验收。与 UX-05 一起复验原生拖动、键盘移动和布局恢复。DISP-04 与 PERF-11 [时间格式与精度](./acceptance/display.md#时间格式与精度disp-04perf-11)已通过软件验收，真实两机和外部仪器精度留待 T10。
3. **推进内置功能与插件能力。** VIZ-01 [轮询电压候选](./acceptance/charts.md#有效样本横轴viz-01)已通过单通道及多通道软件验收，签名和随包升级待验。AUTO-14 [有序会话钩子](./acceptance/automation.md#有序会话钩子)已通过后台与用户脚本的软件验收。VIZ-14 [阈值报警](./acceptance/charts.md#阈值报警viz-14)已接入实时字段图。[后台单次通知草稿 #639](https://github.com/YanChao001/serial-workbench/pull/639)（`feat/background-threshold`）已通过规则、图表和浏览器测试。获签名授权后更新自动化包，复验 `scripts/product-automation.test.mjs` 与桌面托盘。持续后台监测另验。VIZ-03 [寄存器仪表](./acceptance/protocols.md#寄存器仪表viz-03)已验证统一读写与双客户端只读跟随。PROTO-06 [脚本帧编解码](./acceptance/protocols.md#脚本帧编解码proto-06)已验证选帧到受管 Worker 回执、取消和公开 SDK 类型，按[原生联测](./acceptance/protocols.md#脚本帧编解码proto-06)独立核对脚本回执，另查下文原生复验结果。VIZ-15 [设备时间轴](./acceptance/charts.md#多设备时间轴viz-15)与 PERF-11 已通过受控 LAN 只读测时和工作台联动的软件验收。两台实机间的时钟漂移与仪器精度留待 T10。VIZ-10 [总线负载](./acceptance/protocols.md#总线负载viz-10)已验证实时和回放趋势，物理线路错误待仪器实测。VIZ-12 [视图图表绑定](./acceptance/clients.md#视图图表绑定viz-12)和 AUTO-16 [跨环境共享](./acceptance/clients.md#跨环境共享与版本恢复auto-16)已通过软件验收。SESS-03 [会话模板](./acceptance/clients.md#会话模板sess-03)已验证缺包恢复与按模板打开。SESS-01 [跨窗查看会话](./acceptance/clients.md#跨窗查看会话sess-01)已通过软件验收，覆盖原生双向拖出、次窗位置恢复和配对浏览器关窗续读。异缩放多屏及移除显示器另验。SESS-08 [布局恢复](./acceptance/clients.md#布局恢复sess-08)已通过软件验收，覆盖侧栏停靠、分隔条、字段表列设置、双窗独立阅读与缺插件恢复。UX-05 [收发区停靠](./acceptance/clients.md#收发区停靠ux-05)已通过软件验收，覆盖侧栏与收发区拖动、键盘替代、折叠和双窗恢复。其余按[后续功能依赖](#后续功能依赖)推进，保留原基座、内置和市场归属。

**四目标里程碑。** [候选 `b7f50a74`](https://github.com/YanChao001/serial-workbench/actions/runs/49662939135) 的四目标 Rust、原生桌面、前端、浏览器、IPC、Linux 签名插件后台与质量门禁通过。后续修改按对应候选独立验收。DIAG-08 [离线 UART 波形](./acceptance/analysis.md#离线-uart-波形包diag-08)已通过软件验收。

**原生复验。** `3f3cd7ac` 的 [Windows](https://github.com/YanChao001/serial-workbench/actions/runs/49608098097) 和 [macOS Intel](https://github.com/YanChao001/serial-workbench/actions/runs/49608105673) 已通过 [SESS-01 跨窗查看](./acceptance/clients.md#跨窗查看会话sess-01)和 PROTO-06 脚本编解码，Windows 另通过 WSS 诊断保存。[Windows `7f36cfa0`](https://github.com/YanChao001/serial-workbench/actions/runs/49612785617) 已通过 [SESS-06](./acceptance/logging.md#隔离原生桌面恢复) 录制详情、原始字节和零发送复验。[TERM-04 按键回显](./acceptance/display.md#键盘映射term-04) 已分平台通过。

**切换条件。** 入口可用且软件断言通过就关联证据并核对账本。若只剩硬件、驱动、签名或发行环境，记下待验对象和恢复条件，转到下一项可开发功能。正常开发阶段，约七成以上投入用于功能、集成和必要验收。每完成 3–5 项任务核对新增行为、需求状态与阻塞原因。连续多项未推进需求时调整顺序。

**性能作为回归检查。** 首屏、图表、持续接收等专项保留现有预算与证据。只有明确影响使用、违反既定验收条件或出现可复现回归时才优先处理。同一瓶颈先测基线，再做一至两轮定向优化。收益不稳定、代价过高或明显退化时保留较优方案，转回功能队列。硬指标未达标时记录影响与恢复条件，继续保留未通过状态。逐轮数据放在专项验收或 PR。阶段候选集中核验四目标 CI，软件、实机和发行证据分开记账。

### 接续开发

**待验分支。** `test/windows-usb-reconnect` 的 `beb155ed` 已完成 Windows 本地编译、65 项 Host 测试和 31 项工作流测试。待获准推送后在一次性 Windows x64 环境运行 `windows-usb-serial`，核对持口移除、同身份重连和旧代拒发，保留原生与模拟结果的区别。

1. 按[单任务流程](./conventions.md#主工作区与单任务)核对当前分支、未提交改动和 CI 候选。对照[首发范围](#首发范围与平台决策)确定入口、平台和验收条件。
2. **无硬件时先验软件。** 用受控对端复现身份变化、竞争和异常。用 [PTY 和虚拟驱动](./acceptance/connections.md#虚拟串口对conn-11)验证系统路径、权限、断开重开与双向字节。用[原生窗口](./testing.md#桌面边界)检查操作和回执。按实际覆盖的断言判定软件项，缺少某种驱动时继续独立场景。
3. **集中补实机。** 现场按 [T01–T14](./requirements.md#附件验收方案与功能映射)归组复用接线，保留适配器身份、物理拔插、波特率与时钟误差、电平、流控、故障和长稳记录。模拟结果不能填作这些实测。当前不枚举或操作本机现有串口，驱动安装只在隔离测试机进行。

### 当前任务顺序

**优先核对尚未通过的基座能力。** [需求分级](./requirements.md#归属与阶段)中 83 项列为“先做”，软件已通过 62 项、进行中 21 项。优先补齐可用受控对端验证的缺口。已通过的设备身份、发送与记录流程随相关变更回归。

**按依赖选任务。** 先按[持续开发目标](#持续开发目标)选择可交付功能，再按下表核对依赖，用[专项验收](./acceptance.md)确认已有覆盖。前置能力已满足时直接进入下一项。因本版范围或依赖调整顺序时，在任务中说明原因和前置验证结果。

**当前接续点。** 真实 Host、内存对端与无头浏览器已连通下列流程。

- [打开回执](./acceptance/connections.md#设备身份与重绑定conn-03conn-18)按设备、会话、代次和修订核对。目录按本轮候选行回填身份，提供方重复使用临时 ID 时仍按各自指纹匹配。晚到的结果不能恢复旧权限或重新接入已关闭的会话。两个设备即使共用同一插件也应持有独立会话，拒绝同代跨设备回执。关闭后保留已收数据，不重开原始流。
- [重连](./acceptance/connections.md#自动重连conn-07)到期复核身份，打开期间换口又恢复也丢弃旧句柄。[四目标复验](./acceptance/connections.md#收藏与最近连接conn-04)确认，重号消失后即使指纹恢复唯一，设备 ID 改变仍须重绑。等待清理不计尝试次数，[打开期间撤权](https://github.com/YanChao001/serial-workbench/pull/506)后即使立即重授，首条通知也直接报告停止。重开时遇到重号，待句柄关闭成功才提示重绑，关闭失败则报告控制状态未知。重绑从接纳前监视到提交前，期间换口必须重选。诊断、模板、连接序列和[工作区启动](./acceptance/clients.md#工作区打开与恢复sess-02)也遵守重绑限制。启动时按视图核对原会话与候选设备，受限端口不影响另一端连接。确认模板时改变目标或关闭面板会撤销本次打开。
- [双端口](./acceptance/connections.md#多端口并行conn-05)已核对配置冲突与另一路独立收发。[多端写入](./acceptance/lan.md#多客户端写入仲裁net-11)在配置和 BREAK 结算前保持限制。[普通发送](https://github.com/YanChao001/serial-workbench/pull/468)在驱动调用前复核授权。[改参取消](https://github.com/YanChao001/serial-workbench/pull/472)只有明确未执行时才恢复原发送状态。换绑或明确拒读时清除冻结快照。
- [无头批次](./development.md#无头批次auto-11auto-17)执行前核对会话引用，区分设备忙、访问被拒、超时、部分写入和结果未知。输入错误保留可读原因，回执区分未知字节和明确拒收，超时按最终回执计一次错误。
- [录制恢复](./acceptance/logging.md#会话崩溃恢复sess-06)已用隔离进程重启和只读工作台复验。保存布局、放弃修改或撤销均保留其他客户端新增的录制引用。旧回放结果不再关闭新工具，停止搜索也取消等待旧游标释放的替换查询。上滚和选中正文时追加数据保留阅读位置和选区。

**本地复验（2026-12-14）。** Windows x64 在 `6c7484e1` 上通过全部 539 个无头场景。首次通过 537 个，另外两个用隔离进程生成的崩溃恢复与双 Host 回放收据在同一构建补验通过。`ac086b81` 通过 5 轮冷启动和 34 个协议与回放场景。`21194c5a` 通过 220 个文件的 3,427 项前端单测、类型检查和 15 个无头回放场景。真实 Host 与受控对端已联测断线重连、配置确认、多客户端撤权、跨事件选区发送、持续接收完整录制与中途停录。[设备权限恢复](https://github.com/YanChao001/serial-workbench/pull/473)用模拟端口核对显式重试和零误发。未操作系统串口。

**收发与时间。** [回放定位](./acceptance/display.md#时间格式与精度disp-04perf-11)已核对发送行、复制和书签使用同一事件，只有回执的页面保留回执时间。[配置确认联测](./acceptance/connections.md#在线配置恢复conn-16)已核对四次显式提交和原 27 字节接收内容，包括 HEX 转文本后编辑仍保留的 CRLF。组件测试覆盖粘贴空行、输入法组合与重复按键不误发。行输入按 Enter 仅追加一次所选行尾。

**多端配置与发送。** [定时发送](./acceptance/io.md#定时与循环发送io-09)在权限检查期间遇会话修订变化时不再提交，独占与释放期间保留已接纳任务的停止入口。[文件协议占用](./acceptance/transfer.md#文件协议独占会话xfer-10)在授权返回后再次核对，覆盖命令序列、回环、日历发送、规则和测试套件。纯通知规则也受独占限制。浏览器文件序列在上传封存后再查，脚本在收到占用通知后撤销旧确认。[在线配置](./acceptance/connections.md#在线配置恢复conn-16)按配置修订核对晚回执。确认[广播](./acceptance/io.md#多端口广播io-17)前若有目标暂停写入，须等待恢复或明确移除。确认后各端口独立结算，取消或结果未知时保留原回执，手动复查不会重发。定时发送读不到进度时，在原窗口和会话代次下保留任务 ID，确认终态前禁止重复启动。DTR 或 RTS 的已确认电平与请求相反时，[批次](./acceptance/automation.md#无头批次与退出契约auto-11auto-17)保留原回执并停止后续写入。异步置线结果未知时，首条断线通知须明确隔离发送，在线时长截止于断线。手动控制提示实际电平，仍保留 Host 原始终态。连接序列切换结果或会话换代后，旧的「显示会话」不再跳转。

**已验基线。** [丢数据诊断](./acceptance/host.md#有界原始数据留存perf-03)、[录制回执](./acceptance/logging.md#异步写盘log-06)、[文件协议独占](./acceptance/transfer.md#文件协议独占会话xfer-10)与[自动重连](./acceptance/connections.md#自动重连conn-07)已有受控对端证据。[图表候选](./acceptance/charts.md#有效样本横轴viz-01)已核对合帧、窗口淘汰、晚到投递与候选重建。首屏已拆出连接参数和文件传输。[突发与持续接收](./acceptance/charts.md#优先响应输入的长正文追加)保留宽窄窗对照和四平台收据，Intel Mac 中停三次慢输入主要在送达后。复验时保留原文、选择、跟随与总布局检查。

**输入与回执。** 草稿编辑已减少工具栏重建和全表比对，隔离权限预览引起的额外渲染。录制进度与详情合并通知，相同摘要仍复核授权。Host 轮询和发送面板拒绝版本倒退的回执。发送视图按最后一笔操作保留迟到终态，列表淘汰后仍复核权限，撤权则清除详情。

[原始数据留存](./acceptance/host.md#有界原始数据留存perf-03)已通过四目标 72 MB 双路读取、过期恢复与封存复验。工作台续订时重新验权，短留存裁掉缺口行后仍能查到当前读者最近的缺失范围。[录制队列诊断](./acceptance/logging.md#异步写盘log-06)区分两级预算、通道已满和关闭。[电压图表](./acceptance/charts.md#有效样本横轴viz-01)已按重建候选复验同帧淘汰和断点，正式签名升级待验。[实时字段图表](./acceptance/charts.md#实时字段图表viz-02)和回放已分开统计缺失帧位、整帧校验或解码失败、通道无效读数。[Modbus 从站](./acceptance/protocols.md#modbus-从站模拟proto-17proto-20)可按任务核对丢弃帧、校验失败和残帧。主站时序和寄存器面板按单次尝试显示跳过帧数，包含无关事务。[通用分帧](./acceptance/protocols.md#通用分帧proto-01)已区分本页结果和会话累计，改参后提示重扫。未提供的会话累计值保留未知。签名插件长稳、真实窗口、设备换口和持续拔插另验。

| 顺序 | 要验证的能力                                                                                                                                                                         | 验证结果                                                                                                                                                                            |
| ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1    | [设备识别与重绑定](./acceptance/connections.md#设备身份与重绑定conn-03conn-18) → [重连](./acceptance/connections.md#自动重连conn-07)。CONN-01—03/07—09/18、PERF-09                   | 区分占用、权限和移除。断线换代后只恢复已确认设备，停止与撤权有效。同型设备占用旧端口时用 CONN-04 的收藏验证不会误连。                                                               |
| 2    | [Host 会话与线路](./acceptance/host.md#host-软件验收)。CONN-05/15/16、SESS-01/07、NET-11、LINE-01—06/16/17                                                                           | 对同一会话开两个视图，验证只读与写入仲裁。关页不关口，超时和取消保留真实结果。配置部分成功或结果未知时暂停 TX，确认配置后恢复。                                                     |
| 3    | [文本与 HEX](./development.md#接收与发送) → [原始录制](./acceptance/logging.md#原始字节日志log-01)。LINE-11、TERM-05/06、IO-04/05、DISP-01/04/05/10/12、UX-06、LOG-01/13、PERF-11    | 复用 AUTO-19 的固定样本核对解码、方向、时间与行尾。基本模式独立收发，再接随包输入校验。对照预览、实际回执、对端和录制，标出部分写入与未知范围。                                     |
| 4    | [工作区恢复](./acceptance/clients.md#工作区打开与恢复sess-02) → [异常恢复](./acceptance/logging.md#会话崩溃恢复sess-06)。CONN-06、SESS-02/06、AUTO-15、SEC-05、LOG-05/06/08/11/12/14 | 中断、满盘后保留原件及可读前缀，另存恢复结果。打开配置和只读回放不自动连接、运行脚本或重发。凭据只存引用。                                                                          |
| 5    | [慢读者与并行录制](./acceptance/host.md#四目标签名解析器组合负载)。PERF-02—07/10、DISP-15                                                                                            | 在多端和图表扩展前测慢盘、慢视图与控制响应。对照采集量、录制量、缺口和资源峰值，区分按策略停止和[录制意外溢出](./acceptance/charts.md#raw-投递计账与录制异常取证)。                 |
| 6    | [无头批次](./acceptance/automation.md#无头批次与退出契约auto-11auto-17)与[多端访问](./acceptance/lan.md#配对浏览器与-lan)。AUTO-11/17、FUT-04/08、SEC-12、NET-08/09、LAN-01          | 桌面、CLI、MCP、配对浏览器对照操作目录、只读、授权写入、接管、撤权与终态。LAN 软件基线已通过，在两台 Windows 实机上核对换位、断网恢复、录制回放与持口端仲裁（T01、T03、T08、T11）。 |
| 7    | [插件契约](./acceptance/host.md#m3-契约冻结)。AUTO-13/14、SEC-03/07—10、PROTO-01/02                                                                                                  | 用分帧和字段包验证最小解析链。会话换代后丢弃旧结果。插件超限、被撤权或退出时，其他获准的收发、录制与停止仍可用。终端外部动作单独控制。                                              |
| 8    | [发行候选](#发行准备与验收顺序)。SEC-01/04/06/11、PERF-08                                                                                                                            | 根据本版清单核实软件、实机和依赖来源，用固定候选完成签名安装、升级、离线、失败恢复和长稳。                                                                                          |

**贯穿各步。** 从第一个界面就验 UX-02/04/10/13/14 的键盘、缩放、屏读和中英。首个入口就核对权限、取消与回执。[SEC-06 许可清单](./acceptance/release.md#许可清单sec-06)默认离线，可显式补查缺少本地清单的公开依赖。[PERF-08 长稳核对](./acceptance/host.md#长稳证据perf-08)已可离线运行。选依赖时先核许可，候选确定前先用短测核实采样。前四步可用受控对端与虚拟设备，实机到位按 [T01–T14](./requirements.md#附件验收方案与功能映射)补[现场证据](#验收边界与未决问题)。

**macOS 烧录。** [对端和事件校验已合入 #378](https://github.com/YanChao001/serial-workbench/pull/378)。[两种架构的原生工作台](./acceptance/firmware.md#macos-esptool-工作台场景)各通过七例，覆盖 AVRDUDE、BOSSA 和 esptool，已核对签名包、选文件、整片读回、串口交还和独立收发。AUTO-18、XFER-07 仍需按[适用范围](./acceptance/firmware.md#macos-esptool-默认-stub-写入与整片读回)补板卡和正式分发证据。

### 验收统计

[需求矩阵](./requirements.md)共 247 项。下表只统计[账本](./feature-status.json)中长期纳入的 244 项。FUT-10、CONN-19 排除，NET-13 延期。每项需求分别记录软件、硬件和发行状态。

| 验收 | 通过 | 进行中 | 未开始 | 受阻 | 不适用 |
| ---- | ---: | -----: | -----: | ---: | -----: |
| 软件 |  188 |     36 |     20 |    0 |      0 |
| 硬件 |    5 |     15 |    207 |    9 |      8 |
| 发行 |    0 |      0 |    227 |   17 |      0 |

`in-progress` 表示已有工作、验收未完成。`blocked` 用于有明确阻塞条件的场景。当前纳入项没有 `failed`，出现时单列统计。三阶段分别判定，纳入项的软件阶段不能标为 `not-applicable`。

按需求 ID 查对应阶段的 `evidence`。标为 `passed` 时至少提供一条 HTTPS PR 或 Release 标签页链接。CI 作业、实测收据和复验步骤放在 PR 或[专项验收](./acceptance.md)。[账本检查](../scripts/check-feature-status.mjs)会核对编号、字段、链接格式、分级与三阶段统计。证据覆盖范围仍需对照实际记录。

### 软件验收进展

UX-03 [主题](./acceptance/desktop.md#配色导入与导出ux-03)已通过软件验收。三种模式可往返导入导出，插件视图应用打开时的深浅主题，四目标配对回执一致。

AUTO-08 [日历定时任务](./acceptance/automation.md#日历定时任务auto-08)已通过软件验收。已验证时区与夏令时预览、受控时钟模拟休眠、派发前过期、正常与异常重启不补发、改参与撤权。物理设备和正式安装环境另验。

UX-09 [示例工程](./acceptance/desktop.md#示例工程ux-09)已通过软件验收。Arduino、AT 和 Modbus RTU 示例可用独立模拟对端完成收发和录制回读，四目标均已验证原生导出。

[四目标候选 `17b8c1e0`](https://github.com/YanChao001/serial-workbench/actions/runs/49720389001) 暴露全局发送授权切换和恢复录制详情点击问题。[原生预检 `b4cb816c`](https://github.com/YanChao001/serial-workbench/actions/runs/49726185145) 已在 Windows、Apple Silicon 和 Intel Mac 通过，覆盖授权稳定后单次投递、崩溃恢复后展开详情和只读零写入。命令面板空目录与弹窗焦点已在 [#738](https://github.com/YanChao001/serial-workbench/pull/738) 本地复验，合并后的四目标结果另记。

UX-02 [双 Mac 原生预检](https://github.com/YanChao001/serial-workbench/actions/runs/49716984268)通过。候选 `289f57bb` 在 Apple Silicon 与 Intel 上均验证 ANSI 输入时 F1 聚焦速查搜索框，单次原生 Esc 关闭弹窗，按键未发往串口。[运行状态转入故障排查的焦点修复](https://github.com/YanChao001/serial-workbench/pull/730)已通过本地浏览器复验。[快捷操作](./acceptance/desktop.md#视图切换ux-02)已验证多视图顺序、焦点和草稿保留，随下一轮四目标回归。

UX-01 [工作台命令搜索](./acceptance/clients.md#工作台命令搜索ux-01)软件验收通过。页面、设置、工作台工具、会话、录制和插件入口共用命令目录，权限或目标变化时撤销旧命令。后续新增入口随功能回归命令检索、焦点和终端零误发。

FUT-03 [外部 AI 操作跟随与接管](./acceptance/lan.md#本机接管)通过软件验收。暂停跟随只停止自动导航，接管按客户端和会话收回写权。FUT-04 [MCP 工具发现与调用](./acceptance/host.md#mcp-工具发现与调用fut-04)通过软件验收。SEC-12 [默认只读与正文授权](./acceptance/host.md#agent-默认只读与正文授权sec-12)通过软件验收。FUT-01 [外部协议草案](./acceptance/host.md#外部协议草案fut-01)通过声明式定义的软件验收。FUT-02 [日志诊断](./acceptance/host.md#日志诊断fut-02)通过实时事件和已停止录制的软件验收。

UX-13 [中英文与本地化](./acceptance/desktop.md#已打开视图的语言切换ux-13)通过软件验收。界面语言与会话编码独立，终端和图表按各自的浏览器与原生记录复验。

[会话克隆](./acceptance/clients.md#会话克隆sess-05)（SESS-05）通过软件验收。[#549](https://github.com/YanChao001/serial-workbench/pull/549) 验证同一连接上独立解码、选区与草稿，副本显式换绑保留配置和原连接。Host 重启后复核两个绑定。物理双口与发行另验。

[会话标签](./acceptance/clients.md#会话标签sess-04)（SESS-04）通过软件验收。[#548](https://github.com/YanChao001/serial-workbench/pull/548) 覆盖标签属性、置顶顺序、键盘与焦点、刷新恢复及双客户端读取，修复迟到的工作区更新覆盖新版本的问题。原生窗口与发行环境另验。

[连接时序编排](./acceptance/connections.md#连接时序编排conn-10)（CONN-10）通过软件验收。[#547](https://github.com/YanChao001/serial-workbench/pull/547) 用隔离 Host、随包签名插件和内存对端核对复位指令、分段就绪、断开停发和租约回收。浏览器核对流控冲突、重排和取消回执。电平、复位间隔及安装包另验。

[发送历史](./acceptance/io.md#发送历史io-06)（IO-06）通过软件验收。[#545](https://github.com/YanChao001/serial-workbench/pull/545) 覆盖在途撤权与停发，[#546](https://github.com/YanChao001/serial-workbench/pull/546) 在真实 Host 和内存对端核对固定恢复、反序预览、确认前零新增写入及四笔独立回执。实机串口与发行另验。

[配置即代码](./acceptance/automation.md#配置层与导入边界)（AUTO-15）通过软件验收。已核对启动配置来源、0.1 历史布局与并发冲突、v1 包双修订、凭据引用和未来格式原件保护。

[有界原始数据留存](./acceptance/host.md#有界原始数据留存perf-03)（PERF-03）通过软件验收。[工作台续订](https://github.com/YanChao001/serial-workbench/pull/487)与[四目标受控复验](https://github.com/YanChao001/serial-workbench/actions/runs/49255172572)补齐过期定位与恢复。PERF-10 [缺口诊断](./acceptance/host.md#有界原始数据留存perf-03)通过软件验收。高波特率无损与 72 小时长稳分别按 PERF-01、PERF-08 验收。

[静默分帧](./acceptance/display.md#静默分帧disp-09)（DISP-09）通过软件验收。[#454](https://github.com/YanChao001/serial-workbench/pull/454) 统一时间边界，[#456](https://github.com/YanChao001/serial-workbench/pull/456) 核对包末时间、长度和跨页扫描。USB 合块内的线路间隔仍待实测。

[文本高亮规则](./acceptance/display.md#文本高亮规则disp-07)（DISP-07）通过软件验收。[#455](https://github.com/YanChao001/serial-workbench/pull/455) 修复长记录翻页后残留的超限提示。[#458](https://github.com/YanChao001/serial-workbench/pull/458) 补齐中英文试样、重叠匹配与超时后继续接收的验证。

[PR #426](https://github.com/YanChao001/serial-workbench/pull/426) 和 [#429](https://github.com/YanChao001/serial-workbench/pull/429) 补齐[接收区右键操作](./acceptance/display.md#接收区右键操作ux-08)的软件验收（UX-08）。只读回放允许复制、书签与分屏，写入禁用时说明原因。可写会话跨两条 RX 选中 `BC`，预览与首事件一致，确认后独立 Raw 读回和对端均核对到唯一一次 `42 43`。

[PR #423](https://github.com/YanChao001/serial-workbench/pull/423) 补齐[状态栏与运行状态](./acceptance/display.md#状态栏与运行状态ux-06)的软件验收（UX-06）。底栏统计当前显示的字节，详情显示会话线路参数、Host 累计量和速率，按协议扫描查看本页帧数。已验证冻结、撤权、恢复和客户端退出。

[PR #394](https://github.com/YanChao001/serial-workbench/pull/394) 通过[收藏与最近连接](./acceptance/connections.md#收藏与最近连接conn-04)四目标软件验收（CONN-04）。收藏删除、改绑或换参后需重新选择，附着只读会话沿用实际参数。

[PR #383](https://github.com/YanChao001/serial-workbench/pull/383) 补齐 PERF-05 大日志写入与[满盘恢复](./acceptance/logging.md#隔离文件系统写满perf-05)的软件验收。[PR #381](https://github.com/YanChao001/serial-workbench/pull/381) 补齐 PERF-02 持续接收中途停录的软件验收。硬件和发行状态未变。

[PR #379](https://github.com/YanChao001/serial-workbench/pull/379) 新增 28 项软件通过。

- [设备与线路](./acceptance/connections.md#无硬件配置与设备回归)覆盖设备字段、目录刷新、身份匹配、多端口、重连与重绑、故障诊断、在线配置、控制线和队列等待（CONN-01/02/03/05/07/08/16/18、LINE-01/02/03/04/05/06/16）。[六类时限](./acceptance/connections.md#等待与超时line-17)分别核对到期、取消与恢复（LINE-17）。
- [会话配置](./acceptance/clients.md#会话配置包conn-06)核对双修订、依赖、凭据引用和跨进程恢复（CONN-06）。[多字符编码](./acceptance/display.md#多字符编码term-05)核对已知字节、拆分位置与手动切换（TERM-05）。
- [只读会话](./acceptance/connections.md#无硬件配置与设备回归)核对界面、Host 与 MCP 限制和显式解除（SESS-07）。[无头批次](./acceptance/automation.md#无头批次与退出契约auto-11auto-17)核对拒绝、超时、取消、异常退出码和原请求重查（AUTO-11/17）。
- [编辑与发送](./acceptance/io.md#发送与命令库的编辑撤销ux-12)覆盖多行草稿、行尾覆盖和撤销重做（IO-01/05、UX-12）。[单步回放](./acceptance/replay.md#只读回放控制)核对跨页解码与跳转清空（TERM-06）。[HEX 显示](./acceptance/display.md#hex-格式与数值解释disp-02disp-03)覆盖跨行选区、数值、端序与特殊浮点值（DISP-02/03）。[收发方向](./acceptance/display.md#收发方向和回放来源disp-05)区分实时、回显和回放（DISP-05）。这些操作在现有工作台验收，随包 Node 的独立签名与分发另验。

- **录制与恢复。** AUTO-19、LOG-01/08/09/14、SESS-06、LAN-01 已通过各自的软件验收。优先复用[录制夹具](./acceptance/replay.md#离线录制夹具auto-19)和[原始日志](./acceptance/logging.md#原始字节日志log-01)作为回归基线。
- **配对浏览器与收发。** FUT-08 在 [`ce9cd27a` 上通过四目标复验](https://github.com/YanChao001/serial-workbench/actions/runs/49168681655)，Windows 另测了原生桌面的配对、接管与撤权。LINE-10 已验证字符映射、部分写入和结果未知。[浏览器验收](./acceptance/lan.md#四目标浏览器工作台验收fut-08) · [字符重映射](./acceptance/io.md#字符重映射line-10)
- **[工作区恢复](./acceptance/clients.md#工作区打开与恢复sess-02)（SESS-02）。** [PR #404](https://github.com/YanChao001/serial-workbench/pull/404) 通过四目标软件复验。重开、单独执行脚本或连接时均保留两份草稿与已保存布局。[窄窗侧栏](https://github.com/YanChao001/serial-workbench/pull/406)随可用宽度变化，保留原偏好。切换 Host 或修订后，旧脚本回执不进入新工作区。原生窗口与真实接线另验。
- **时间显示。** [接收区时间选项](./acceptance/display.md#时间格式与精度disp-04perf-11)支持本地和 UTC 显示、精度选择和按显示行计算间隔。时间单位切换不修改原记录。实测设备与跨机同步误差仍待验。
- **受控吞吐。** PERF-01 进入软件验证。按 8N1 换算的[三档内存短测](./acceptance/host.md#受控高吞吐短测perf-01)曾遇录制提前终止、满槽和供数线程晚醒。修正满槽重试截止点后，两轮共 4,200 万字节逐字节一致，六组均无满槽，入队最迟 7.734 毫秒，均满足 10 毫秒节拍。实际串口线速和长稳待验。
- **实时图表与接收。** VIZ-02 在 Windows 通过纯虚拟目录、签名 TCP 回环和四通道百万点联测。[独立回放](./acceptance/charts.md#四通道联合负载)核对了 506 条录制、8,262,144 字节及末帧回跳。两轮折线更新间隔 P95 分别为 32.7 和 33.6 毫秒。用 Host 与浏览器的单调时钟校准从采样到显示的延迟，复核首批长帧、合成画面、实际屏幕帧率和录制完整性。[Raw 投递对照](./acceptance/charts.md#raw-投递计账与录制异常取证) · [连续接收](./acceptance/charts.md#连续接收正文布局viz-02disp-15)
- **首屏加载。** 三个客户端按接收方向加载 Host 校验器，首帧仍完整校验。416 个契约入口的 29,726 组结果与 79,494 条诊断一致。网页主校验器为 463,417 字节（gzip 64.50 kB），保留 500 kB 提示线。发送历史及 TCP、UDP、WebSocket、RFC2217 和通用插件参数表单按需加载。`be454405` 相较 `9d36cd4e`，网页工作台分块从 494,465 降至 473,946 字节，桌面从 494,630 降至 474,066 字节。Windows x64 无头 Chromium 各测 5 次[冷启动](../e2e/browser/workbench-startup.spec.ts)，首屏均为 47 个脚本，解码总量从 2,049,717 降至 2,028,955 字节。加载中按 Esc 可关闭，Tab 移开的焦点不会被迟到的表单夺回。
  - [文件传输](../src/features/workbench/transfer-panel.tsx)与连接参数拆分后，对比 `715caad8` 的[首用测试](../e2e/browser/workbench-startup.spec.ts)（Windows x64、Chromium、单 worker、禁用缓存，各 5 次）。两个入口首次新增脚本都从 8 个降到 7 个，解码后 JS 分别从 228,925 B 降到 67,601 B 和 173,582 B。可用时间中位数分别从 447.3 变为 452.0 ms、420.4 变为 411.1 ms。冷启动仍为 52 个脚本，增加 371 B 至 1,872,714 B，中位数从 917.1 变为 934.3 ms。收益集中在按需加载量，未观察到一致的提速。
  - [布局文案](../src/features/workbench/layout-labels.ts)与面板文案分开构造。[手工发送录制](./acceptance/automation.md#手工发送录制auto-04)、录制回放、分帧和诊断按需加载。Windows x64 无头 Chromium 禁用缓存，单进程对照 `d267f2a9` 各测五轮[启动与首用](../e2e/browser/workbench-startup.spec.ts)。首屏仍为 52 个脚本，解码后从 1,901,670 降至 1,872,343 字节，脚本耗时中位数从 175.0 到 162.9 ms，可操作时间从 940.0 到 930.0 ms。首次打开手工录制多加载 2 个脚本共 10,666 字节，等待中位数从 85.7 到 83.2 ms。首次打开连接参数仍为 8 个脚本，从 249,207 降至 228,925 字节，等待中位数从 401.8 到 413.7 ms。各组等待范围重叠，尚不能确认稳定提速。
  - [高亮规则控件](../src/features/workbench/highlight-rule-controls.tsx)打开编辑器时加载。样本输入、预览和接收匹配不等控件下载。Windows 无头 Chromium 禁用缓存各五轮，对照 `fbd3c1d2` 首屏从 1,898,778 降至 1,896,309 字节，脚本从 50 增至 51 个。首次打开连接参数多 1 个脚本、515 字节。两项耗时变化均在轮间波动内。
  - [接收选区预览](../src/features/workbench/stream-context-menu.tsx)与代码高亮共用纯文本展示结构，首屏不再加载 Rust、JSON 分词器。对照 `a2e32020`，Windows 无头 Chromium 禁用缓存各测五轮，首屏仍为 50 个脚本，解码后从 1,902,625 降到 1,898,778 字节。首次打开连接参数仍为 9 个脚本，多 30 字节。可操作时间中位数从 924.6 到 913.4 毫秒，差异小于轮间波动。
  - [快捷操作与快捷键](../src/components/command-palette.tsx)共用常驻弹窗，分别按需加载。F1 不下载命令搜索库。搜索框内 Ctrl+K 默认关闭面板，方向键切换选项。加载中按 Esc 可关闭，Tab 移到关闭按钮后不抢焦点。以 `394b8cee` 为基线，Windows 无头 Chromium 禁用缓存各跑五轮，首屏均为 50 个脚本，解码后从 1,918,261 降至 1,900,297 字节。可操作时间中位数从 966 到 953 毫秒，区间重叠。网页入口 454,074 字节，桌面入口 454,040 字节。后续分块同时核对脚本数和总量。
  - 工作区、命令序列、测试套件和规则触发的编辑器按需加载，后台规则结果仍由工作台跟踪。对照 `a6d836c4`，Windows 无头 Chromium 禁用缓存各跑五轮[启动与连接参数](../e2e/browser/workbench-startup.spec.ts)。首屏仍为 50 个脚本，解码后从 1,902,720 降至 1,901,257 字节。首次打开连接参数另载 9 个脚本，从 297,165 降至 271,103 字节。参数页可操作时间中位数从 398.8 升至 430.6 毫秒，按原版、候选、候选、原版各跑两次，合并后原版约 418 毫秒、候选约 404 毫秒，未确认稳定提速。工作台工具分块网页为 240,882 字节、桌面为 240,954 字节。加载中关闭和重开须核对焦点、单次请求、草稿和原会话。
  - 任务面板与传输回执按需加载，后台操作由 Host 继续跟踪。Windows 无头 Chromium 禁用缓存，对照 `fd7f2baf` 各跑五轮[冷启动](../e2e/browser/workbench-startup.spec.ts)。首屏脚本从 53 减到 52 个，解码后从 1,874,556 降至 1,863,979 字节。可操作时间中位数从 927.7 到 917.1 ms，区间重叠。加载中关闭后焦点返回菜单，重开复用同一请求。
  - 活动与日志面板在打开时加载，操作记录和日志缓冲仍独立更新。对照 `554d9022`，Windows x64 无头 Chromium 禁用缓存各跑 5 轮[冷启动](../e2e/browser/workbench-startup.spec.ts)，首屏脚本解码后从 1,922,700 降至 1,915,442 字节，共享依赖拆分让请求从 50 增至 54。可操作时间中位数从 939.2 到 935.4 毫秒，区间重叠。加载期间关闭、焦点返回和重开已验证。
  - 对照 `d4446e32`，仅合并首屏已有的通知和进度模块，保留公共运行时独立缓存。首屏脚本从 54 减至 51 个，解码后从 1,915,442 降至 1,914,757 字节。上述冷启动用例临时为每个 `**/assets/*.js` 请求增加 100 毫秒等待，禁用缓存、单进程各跑 5 轮，可操作时间中位数从 1,445.8 到 1,440.8 毫秒，区间重叠。仅模拟脚本延迟，未测真实弱网。
  - 首次打开[命令库面板](../src/features/workbench/command-library-panel.tsx)时并行加载界面与读取命令库。[加载中关闭](../e2e/browser/command-library.spec.ts)会释放会话，保留草稿和焦点。对照 `ec2ffd70`，Windows x64 无头 Chromium 禁用缓存各测 5 轮，首屏均为 50 个脚本，解码后从 1,943,464 降至 1,922,650 字节。可操作时间中位数从 929.7 到 923.5 毫秒，区间重叠。桌面构建的 `overview` 减少 20,820 字节，未测窗口启动时间。
  - 首屏仅判断[协议学习入口](../src/features/workbench/framing-action.ts)是否可用，打开工具后再加载字段分析与图表逻辑。对照 `6c7484e1`，Windows x64 无头 Chromium 禁用缓存各测 5 轮，首屏脚本从 53 减到 50 个，解码后从 1,960,880 降至 1,940,605 字节。可操作时间中位数从 924.9 到 936.8 毫秒，区间重叠。桌面构建静态依赖从 48 减到 45 个，少 20,295 字节，未测窗口启动时间。
  - [编码识别](../e2e/browser/text-encoding.spec.ts)在需要分析非空、无字节序标记的样本时加载。网页和桌面前端的识别分块均为 42,093 字节。对照 `d8f122b7`，Windows x64 无头 Chromium 禁用缓存各测 5 轮，首屏 JS 从 1,999,251 降至 1,959,205 字节，脚本从 50 增至 53 个，可操作时间中位数从 932.1 到 927.8 毫秒。两组耗时重叠，未确认稳定提速。加载失败或迟到时仍可手动切换编码。
  - 录制尾部和回放面板在选中对应标签后加载。[加载中关闭录制](../e2e/browser/capture-tail.spec.ts)只读取保留的标签，不改变草稿和焦点。相较 `8f8fec15`，工作台分块在网页从 474,386 降到 390,936 字节，在桌面从 474,506 降到 391,045 字节。Windows x64 无头 Chromium 各测 5 轮，首屏 JS 从 2,029,926 降至 1,998,523 字节，脚本从 47 增至 50 个，可操作时间中位数从 901.4 增至 934.8 毫秒。首屏少加载 31,403 字节，未观察到提速。
  - [生产词典](../scripts/vite-locales.ts)合并相邻词条的公共前缀。`bc816a36` 的桌面和网页词典分块均为 252,438 字节，网页原为 317,277 字节。两份中英文词典各 3,507 个键，逐项核对译文、顺序和缺词回退，运行时仍可立即切换语言。
  - Windows 无头 Chromium 禁用缓存，合并前（`f79d7b49` 同树候选 `c67863a5`）和合并后各跑五轮[冷启动](../e2e/browser/workbench-startup.spec.ts)。首批 JS 均为 47 个脚本，解码后从 2,112,736 降到 2,047,897 字节，减少 3.1%。可操作时间中位数分别为 954.2 和 954.3 毫秒，未观察到稳定提速。桌面窗口启动仍需单独计时。
  - 单独对照复用判别分支前后两版。Node 26.13.0 下各热身两轮、交替测十轮，交换加载顺序共跑六个进程。按各进程中位数再取中位数，256 B 帧从 3.52 到 3.49 微秒，16 KiB 帧从 45.37 到 45.40 微秒，回复从 4.86 到 4.73 微秒。
- **随包图表。** [未签名候选](./acceptance/charts.md#有效样本横轴viz-01)逐页更新 128 行样本和统计，保留选区，同一帧只绘制最新窗口。候选绘图失败或子页面退出时通知壳停止拉取，保留末页表格。已核对跨页小数、超出 JS 安全整数范围的源字节位置、派生页契约、微伏刻度、窄窗 20 位序号和缺点。重建摘要一致。随包后端与源码解析结果已逐项比对，随包和候选视图均通过三页交付及派生位置过期联测。[0.1.3 签名包](../scripts/product-chart.test.mjs)及对应源码保持原样，五个文件逐字节一致。Windows 受控 Host 已用该包复验首次启动、采样、重启和[连接时序编排](./acceptance/connections.md#连接时序编排conn-10)。新版待正式签名和升级验收。
- **收发历史。** [发送预算不足](./acceptance/host.md#背压与流控perf-04)时先核对能腾出的空间，避免无效淘汰。迟到回执不挤掉较新的 RX。搜索截尾字符时保留已解码前缀，补齐后可重新匹配。[消息边界](./acceptance/display.md#查找与过滤的录制一致性disp-12)区分同一消息的分片和独立消息，空消息保留事件号。压实接收历史时保留首块计时，合并行不再掩盖时钟回退。[发送草稿](./acceptance/io.md)恢复自定义行尾时区分继承、清空和手动编辑。
- **负载与背压。** PERF-04 已通过四目标 600 秒签名解析器负载和背压测试。PERF-02 结合该负载与[慢视图联测](./acceptance/charts.md#连续接收正文布局viz-02disp-15)通过软件验收。[四目标慢视图预检](./acceptance/charts.md#四目标慢视图复验)各独立读回 192 批。中途停录验证封存前缀、两笔终态后同代继续收数，以及录制队列和读者额度回收。[短分段交叉复验](./acceptance/charts.md#优先响应输入的长正文追加)中，首批到全文的中位数从 6.08 降至 5.61 秒。候选仍出现约 0.90 秒的长帧。物理高波特率和 72 小时长稳分别验收。[负载收据](./acceptance/host.md#四目标签名解析器组合负载) · [背压与流控](./acceptance/host.md#背压与流控perf-04)
- **配置共享与短测。** AUTO-16、VIZ-12 共用[配置包预览](./acceptance/clients.md#会话配置包conn-06)，可比对格式、布局、视图和脚本归档。两个隔离 Host 已验证文件版本恢复、权限差异与补装后匹配。跨操作系统分发和系统凭据重绑留待发行环境复验。AUTO-10 复用[环回自检](./acceptance/desktop.md#环回自检diag-01line-15)核对序号、CRC 与重复回显，仍需长时负载和资源趋势。
- **百万条回放。** DISP-15、PERF-06 已在四目标通过常速和四倍降速软件验收。八轮均独立读回百万条原记录和并行新增记录。调整分卷、序号检查与整帧写入后，在 Windows 复跑了 [Host 百万条索引回归](../crates/host/tests/capture_integrity.rs)，写入、封存和末页读回通过。Windows 本地用同一份百万条预制归档，对照搜索页内复用缓冲前后的常速和四倍降速滚动。四轮均独立读回原归档和并行新增记录。复用后搜索第 999,991 行仍需约 23 秒。[早期失败](https://github.com/YanChao001/serial-workbench/actions/runs/48228425917/job/148049152730) · [复验收据](./acceptance/archive.md#百万条归档与并行录制复验)
- **连接与驱动。** Windows 双 CH340 已验证身份与改绑，实际换口、持续拔插、断线重连和控制线仍待验。Linux 隔离机的 PTY 和 tty0tty 已验证软件流控、断线和双向收发。Windows 隔离机优先用 [USB 虚拟串口对](./acceptance/connections.md#虚拟串口对conn-11)验证发现、换参、独占、双向收发、重开和移除。私有管道另验等待中的读写取消。com0com 只在现有信任策略允许时补验。[重绑定](./acceptance/connections.md#设备身份与重绑定conn-03conn-18) · [虚拟串口对](./acceptance/connections.md#虚拟串口对conn-11)
- **网络与存储。** UDP 仍需检查普通 macOS 账号的本地网络许可。Linux 隔离文件系统已验证写满和异盘恢复。物理介质故障、其他平台的实际写满和整机断电待验。[UDP](./acceptance/network.md#udpnet-02) · [异步写盘](./acceptance/logging.md#异步写盘log-06) · [崩溃恢复](./acceptance/logging.md#崩溃安全log-12)

候选 `ee09893f` 的[配对工作台](https://github.com/YanChao001/serial-workbench/actions/runs/49065915610)、[签名解析器 600 秒负载](https://github.com/YanChao001/serial-workbench/actions/runs/49065919826)和[百万条回放](https://github.com/YanChao001/serial-workbench/actions/runs/49065923151)均已通过 Windows、Linux、Apple Silicon 和 Intel Mac 四个目标。

### 已合入待发行验收

账本中硬件受阻的 9 项也都在发行受阻的 17 项中。账本没有逐项列出原因，以下按建议复验条件分组。复验前先确认实际阻塞点，取得证据后分别更新。

| 待确认的条件                               | 对应受阻项                                       |
| ------------------------------------------ | ------------------------------------------------ |
| 独立接线对端、取消与发送回执               | TERM-10、IO-08/09/10/11/12、XFER-03 的硬件与发行 |
| 录制交互对端                               | LOG-09 的硬件与发行                              |
| 两台 Windows 物理机和真实串口              | LAN-01 的硬件与发行                              |
| 签名安装后的录制、恢复、离线夹具及发送验证 | IO-14、LOG-01/08/14、SESS-06、AUTO-19 的发行     |
| 市场发布者及正式分发                       | PROTO-12、FUT-05 的发行                          |

LOG-03 的独立签名 SQLite 导出已通过四目标软件及 Windows COM5 实录验收。公开市场签名分发和正式发行使用各自的发布候选继续验收。 [SQLite 专项](./acceptance/logging.md#结构化日志log-03) · [交付 PR #236](https://github.com/YanChao001/serial-workbench/pull/236) · [四目标 CI](https://github.com/YanChao001/serial-workbench/actions/runs/47746730440/attempts/2)

### 全平台开发与里程碑验收

开发中先做受影响的本地检查。跨平台改动形成可复验的候选就触发相关专项，阶段或发行候选集中触发四目标完整 CI。失败后保留原结论，修复提交须重新验证。共享能力覆盖 Windows x64、Linux x64 和 macOS 两种架构，系统专属能力按适用平台验收。证据须记录候选、平台、执行范围及结果。软件、实机和正式发行分别登记。 [测试流程](./testing.md#持续集成) · [专项验收](./acceptance.md)

## 首发范围与平台决策

首发必须能选对设备、准确收发、保存并恢复记录。选定版本时明确用户流程、入口、平台和随包内容。244 个纳入项是长期范围，“先做”含回归样本、共用约束和发行准备。按本版清单验收，内置与市场试点仅在选入本版时作为放行条件。

| 组成     | 基座要求与扩展候选                                                                                                                                  | 取舍依据                                                                                         |
| -------- | --------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| 基座     | 串口打开与重连 → Text/HEX 收发 → 原始录制 → 离线回放与恢复。核对桌面、CLI、MCP、配对浏览器及 LAN 的已选场景                                         | 即使停用领域插件，仍能完成基本收发、保存、停止和恢复。LAN-01 复用同一会话模型，双机证据单列。    |
| 首批内置 | 用 Modbus 对端录制一次问答，核对分帧、字段与折线回指。用命令库和周期发送再次请求，断言应答                                                          | 复用同一组样本和对端。终端、标准传输和诊断按[插件分工](./requirements.md#按场景查插件)分批补验。 |
| 首批市场 | 先用 LOG-03 的 [SQLite 导出](./acceptance/logging.md#结构化日志log-03)验证受控来源的安装、升级、撤销和离线使用。需要烧录时选 XFER-07 的一个工具试点 | 已有软件与实录证据可复用。用数据导出和独占工具分别检验两类权限，公开上架与正式发行另验。         |

**外部服务适配。** NET-04 MQTT、NET-05 HTTP 推送依赖用户自配服务，按市场插件开发，默认不随包。Host 管理凭据引用、目标授权和任务，协议包负责连接、重试与积压。若本版明确要求开箱可用的网关流程，按[随包条件](./architecture.md#宿主随包和市场插件)重新评估。两项软件均未开始，原阶段和验收目标保留。

选定首发流程后，按以下条件判断能否对外承诺。

- **正式支持平台。** 现有平台矩阵保留为验收输入。Windows 候选优先用仍受支持的 Windows 11 x64 版本验证。24H2 按版本类型登记，Windows 10 22H2 保留兼容验证项并单独确认维护责任。macOS 两架构和 Linux 既有目标按实际安装及运行时证据复核。 [平台目标](./requirements.md#平台目标) · [最低系统与供应商支持](./contracts/runtime-distribution.md#最低系统与供应商支持)
- **市场发布者范围。** 首批候选使用明确批准的发布者，独立发布身份、端点和撤销有证据后确认公开范围。面向更多第三方投稿时，先明确审查和运行边界。 [市场架构](./architecture.md#宿主插件市场fut-07)
- **放行证据。** 首发按确认的功能和平台表检查真机、最低系统和正式签名包。软件报告、兼容性观察和对外支持承诺各自记录。其他纳入项按对应版本继续验收。 [安装与发行验收](./acceptance/release.md#安装与发行验收)

### 合并与暂缓

**共用实现，逐项验收。** 多个编号涉及同一操作时，共用逻辑只实现一次，复用适用的测试夹具，差异在对应入口验证。每个 ID 按软件、硬件、发行分别判定，共用证据只覆盖实际测到的行为。

| 共用工作                                                             | 仍要分别验证的部分                           |
| -------------------------------------------------------------------- | -------------------------------------------- |
| IO-11 与 XFER-03 共用裸传，IO-12 与 TERM-10 共用粘贴分片             | 文件读取与进度、终端括号模式、取消后剩余写入 |
| LINE-15 与 DIAG-01 共用环回，LOG-07 与 SEC-02 共用脱敏               | 模拟与接线结果、落盘规则与跨入口数据授权     |
| DISP-15 与 PERF-06 共用百万条负载，UX-10 与 UX-14 共用界面走查       | 交互与资源指标、各平台的键盘和屏读结果       |
| PROTO-12 与 FUT-05 共用推断包，CONN-13 的 BLE 部分与 NET-12 共用适配 | 选样编辑与推断证据、通用连接与具体特征读写   |
| VIZ-12 与 AUTO-16 共用工程清单和导入预览                             | 图表绑定与缺包恢复、团队文件的版本和权限     |

**11 项暂缓新增投入。** 出现下列条件时只重评对应场景，现有实现继续维护。

- 缺少设备或样本。CONN-17 先证明可无扰旁路，LINE-13、DIAG-04 先有测量依据，VIZ-07—09 分别等 IMU、轨迹图源和图像流样本。
- 缺少明确的使用场景。PROTO-15 等状态模型，PROTO-18 等多解析器对比需求，UX-11 等需要整套数据随程序迁移的场景。
- 规模扩张尚早。XFER-09 等单机稳定且有多工位需求。NET-10 等实际选定数据库或网关后，先验一条链路，再定其余适配顺序。

**不另建独立产品。** FUT-01—03 复用外部 AI 与 MCP，FUT-06 复用 LAN 观察和接管，AUTO-16 复用文件与版本管理。保留各自的工作台交互，省去内置模型、云账号和单独的协作服务器。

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

按[需求分级](./requirements.md#归属与阶段)选本版流程，再按行内依赖推进。先复用[账本](./feature-status.json)已通过的部分。“按需”和“暂缓”项只在相应条件成立时扩展。

**先验证接口，再扩充品类。** [M3 契约冻结](./acceptance/host.md#m3-契约冻结)需要至少两个仅用公开 SDK 的参考插件。用现有样本覆盖终端、协议事务、长脚本、网络、独占交接、合成 UART 及离屏导出。AUTO-18、DIAG-08、VIZ-13 的接口验证提前做，更多烧录配方、波形格式和专业导出按需安排。冻结前还要核对真实 MCP 客户端、离线包、兼容性、升级和故障回收。

| 方向           | 推荐顺序与验证重点                                                                                                                                                                                                                                                                                                                                                                                                                  |
| -------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 连接与排障     | [故障向导](./acceptance/desktop.md#故障向导diag-02)四类问题已通过软件验收，接续 CONN-09 和 DIAG-03。LINE-07 [信号线面板](./acceptance/connections.md#信号线面板line-07)软件通过，实机核对电平。LINE-08 [定时 BREAK](./acceptance/connections.md#定时-breakline-08)软件通过，实机复核脉宽、清线和接收报告。CONN-10 实机核对复位电平、间隔与断开停发。CONN-11 的 Windows 驱动另取独立环境。                                           |
| 日常收发       | [IO-07 命令库](./acceptance/io.md#命令库归档io-07)已通过软件验收。[LINE-12 输出节流](./acceptance/transfer.md#文件发送与原始流传输)已通过软件验收，覆盖字符、行、分块、取消轮转和自动化文件步骤。IO-09 与 DISP-02/03 已通过软件验收，随相关改动回归。                                                                                                                                                                               |
| 终端与显示     | TERM-05/06、SEC-08 复验解码与控制序列。[TERM-02](./acceptance/display.md#全屏与尺寸回放term-02) Vim、htop、menuconfig 和独立回放已通过软件验收。[TERM-03](./acceptance/display.md#尺寸上报term-03) 已通过软件验收，覆盖 CSI 查询、单发、Vim 动态重排与原生 PTY 对端尺寸控制。TERM-04/11 已通过。[显示与终端](./acceptance/display.md)中的 DISP-06/08、TERM-01/07/08/09/12/13/15/16 已通过软件验收。                                 |
| 工作区与界面   | SESS-08 布局恢复随 UX-05 停靠与 VIZ-11 拖拽回归。SESS-01 另验原生多屏。VIZ-12、AUTO-16 复用导入预览。UX-01/03/06—09/12 随命令、主题、状态、通知、选区、示例和编辑操作复验。                                                                                                                                                                                                                                                         |
| 协议分析       | 复用[分帧与字段](./acceptance/protocols.md#通用分帧proto-01)。[PROTO-04 模板目录](./acceptance/protocols.md#协议模板目录proto-04)已通过软件验收，线路与设备互通留到 T12。[PROTO-09 多在途时序](./acceptance/protocols.md#多在途请求时序proto-09)已通过。[PROTO-13 样本回放](./acceptance/automation.md#离线应答错误注入proto-13)已验证同会话恢复。PROTO-08/10/11/14/17/20 已通过软件验收。PROTO-15 等状态模型。                     |
| 脚本与插件     | 先验证 AUTO-13/14、SEC-03/07/09 的授权、事件与资源回收。AUTO-02 编辑器与 AUTO-05 断言已通过软件验收。先验 AUTO-01 执行和取消，再按需加 AUTO-03/04 调试与录制。AUTO-07/08 核对重复触发和休眠。PROTO-06 脚本编解码先测单个解析器，再做 PROTO-18 多解析器隔离。                                                                                                                                                                        |
| 图表与仪器     | 先用 VIZ-16 从 VIZ-01 折线回到原字节，再核对 VIZ-02/10 的连续性、负载来源和显示性能。VIZ-03/14 复用字段和事件，VIZ-07—09 分别用姿态、轨迹和图像样本。VIZ-15 多设备同屏和 FUT-09 仪器联动先明确 PERF-11 的时钟来源与偏差。                                                                                                                                                                                                           |
| 线路与设备     | LINE-15、DIAG-01 已通过虚拟环回软件验收，待实体短接。LINE-09 需方向控制接线，LINE-13 区分轮试与硬件测量，LINE-14 [驱动报告](./acceptance/connections.md#线路错误统计line-14)已通过软件验收，待实机对照后汇总 DIAG-04。DIAG-08 离线解码已通过，实采另验。CONN-13 的 BLE 路径先验 NET-12 服务与特征，CONN-14 直连、CONN-17 旁路分别验证后端能力。                                                                                     |
| 传输与烧录     | [XFER-10 独占与交还](./acceptance/transfer.md#文件协议独占会话xfer-10)已通过软件验收。XFER-01 续核同版 Host 与桌面收据、ZMODEM 续传与自动接收。AUTO-18 用两种独立配方在同版 Host 与桌面验证通用交接，再选 [XFER-07 单工具配方](./acceptance/firmware.md#工作台烧录配方发现与确认auto-18xfer-07)做真板和分发验证。XFER-08 逐型号验证引导时序。XFER-09 批量执行只接入已验证终态和交还的单设备配方。DIAG-07 先核对镜像摘要与符号版本。 |
| 网络与协作     | AUTO-12 先对照[本机 HTTP](./acceptance/clients.md#本机-http-控制)与 CLI、MCP，再核对 WebSocket 和 TCP。NET-02 补系统权限，NET-04/05 在选定服务后分别验授权与积压。NET-10 先用一个数据库或网关验证重试与去重。FUT-06 [共享会话、定向接管与多人标注](./acceptance/lan.md#协作调试fut-06)通过软件验收，随 T11 复验真实双机。                                                                                                           |
| 外部 AI 与市场 | 先验证 FUT-04、SEC-12 的读写范围和撤权，再用 FUT-03 验人工接管，按需补 FUT-01/02 解析草案和日志诊断。公开分发前按 SEC-10 区分完整性与身份校验，核对 [FUT-07 市场](./acceptance/extensions.md#fut-07-software-acceptance)的发布者、安装、升级与撤销。                                                                                                                                                                                |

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
