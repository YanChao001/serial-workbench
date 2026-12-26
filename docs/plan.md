# 路线与进度

**项目开发中（2026-12-25）。** [验收统计](#验收统计)按软件、硬件、发行分别计数。恢复开发先核对[当前执行与下一步](#当前执行与下一步)和主线，按[当前任务顺序](#当前任务顺序)选一个可独立验证的操作。

[接续开发](#接续开发) · [当前任务](#当前任务顺序) · [验收统计](#验收统计) · [首发范围](#首发范围与平台决策) · [合并与暂缓](#合并与暂缓) · [发行准备](#发行准备与验收顺序) · [后续功能依赖](#后续功能依赖) · [历史证据](#历史证据与阶段交付)

## 当前执行与下一步

### 持续开发目标

每次选一个可以独立验证的用户操作，写清需求 ID、现有行为、缺口和通过条件。先修误发、数据丢失、身份错绑和阻塞使用的故障，再按[当前任务顺序](#当前任务顺序)推进。独立审查和回归可并行，共用 Rust target 的任务串行执行，开工前检查磁盘余量。

**当前专注界面审查。** 功能补齐队列暂缓。工作区、连接与收发、设置等已查操作、证据和平台待验项见[界面审查进度](./ui-layout.md#界面审查进度)。已查启动恢复、更新重启、插件市场查找、来源管理、本地安装、卸载、启停、升级草稿保护、执行信任、多视图采样目标、配对视图故障恢复、HTTP 推送回执找回、终端粘贴确认、历史与搜索、ANSI 工具栏和 Shell 设置、实时双会话对比、设备时间轴、录制对比、协议分帧、帧模板与发送草稿交接、实时及回放的协议学习、字段定义与构造值保护、历史缺口与实时告警、通知与工具窗层级、字段解析与构造预览、字节图与源字节定位。已查 Modbus 寄存器读写、监视与只读跟随、离线报文构造、协议示例替换、主站写入与广播、读取重试和时序报告、从站离线模拟及实时应答。图表与监控已查实时曲线、阈值报警、字段曲线与录制范围、同帧与跨来源 XY、工作区图表绑定与仪表板配置。独立图表已分版本核对精度、游标、暂停缺口及重开。已查离线 UART 波形的通道、测量、解码、校时与翻页。已查终端参考包与插件视图壳的选区保持、暂停、失联和关闭。[文件传输](./acceptance/transfer.md)已查裸发、拖放、X/Y/ZMODEM、Kermit、ASCII、设备回读校验和重传确认。已查设备文件浏览、读取、新建、删除确认和活动记录定位。串口、USB DFU、OpenOCD 已查工具换包与刷新、目标扫描与切换、文件替换、烧录范围确认、状态查询、取消重试及旧结果隔离。交还与烧录回执、故障定位和 ESP 插件的离线解码已查。脚本已查重连与确认、编辑补全与片段、断点、单步、调用栈、监视、输出读取和长按移焦。已查测试套件的离线应答、重连、执行目标、停止与焦点。测试报告已查实际结果与模拟隔离、原因、耗时、导出和历史。已查套件定义和 CSV 替换的窄窗入口、长按、校验与原稿保留。[命令序列](./acceptance/automation.md#命令序列io-10)已查定义与预览、文件交接、运行参数替换、目标、失联重查、停止和历史回执。[定时发送](./acceptance/io.md#定时与循环发送io-09)已查草稿与参数、折叠条件、预览、任务重开、运行状态、停止和重查。[日历任务](./acceptance/automation.md#日历定时任务auto-08)已查时间输入、时区与预览、启用、重开、失联、停止及结果重读。[广播](./acceptance/io.md#多端口广播io-17)已查目标、草稿替换与撤销、再次发送范围、逐路停止、重查与焦点。[规则触发和自动应答](./acceptance/automation.md#规则触发auto-07)已查示例、草稿、预览、重开与任务切换。[离线录制夹具](./acceptance/replay.md#离线录制夹具auto-19)已查创建、校验、运行和导出。[录制脱敏](./acceptance/replay.md#日志脱敏log-07sec-02)已查规则、预览、样例边界与追加参数。[录制设置](./acceptance/logging.md#追加与覆盖log-05)已查目标类型、覆盖确认、容量和预留。[录制运行状态](./acceptance/logging.md#异步写盘log-06)已查停止、过期快照和重试。[回放与修复](./acceptance/logging.md#崩溃安全log-12)已查跨来源、验证结果及另存目标隔离。[发送式回放](./acceptance/replay.md#发送式回放保护log-14)已查预览失效、范围输入、授权变化与重连。[只读回放](./acceptance/replay.md#只读回放控制)已查打开、单步、速度、定位、断点和索引翻页。[录制内搜索](./acceptance/replay.md#录制内搜索log-10)已查组字、输入错误、分页和结果跳转。[录制模拟对端](./acceptance/replay.md#录制交互模拟log-09)已查输入校验、回执及进度重读。[录制导出](./acceptance/logging.md#结构化日志log-03)已查目标切换、重复提交、插件退出与跨主机回执。[录制恢复重试](./acceptance/logging.md#崩溃安全log-12)已查任务接纳、失败、重新校验与另存。[复现实验包](./acceptance/clients.md#复现实验包sess-09)已查固件版本边界、导入依赖、预览与确认按键。[离线录制夹具](./acceptance/replay.md#离线录制夹具auto-19)已复验创建、断言、运行和结果导出。[任务列表](./acceptance/transfer.md#文件传输进度xfer-04)已查目标、取消、真实终态与回执。[活动面板](./acceptance/lan.md#本机接管)已查跟随、定位、接管和切换目标。[运行状态](./acceptance/display.md#状态栏与运行状态ux-06)已查会话首屏、采样等待、失败和独立恢复。[设备时间轴](./acceptance/charts.md#多设备时间轴viz-15)已查缺口后首条、固定与恢复跟随、跨机校准和订阅回收。[故障向导](./acceptance/desktop.md#故障向导diag-02)已查缺口排查、回到原会话及中断提示。下一项核对独立诊断窗、环境自检和环回测试。各界面同步核对仅命令可达的入口。

**下次联验。** [局域网共享](./acceptance/lan.md#配对浏览器与-lan)已通过受控双页和四目标双 Host 回环。获准初始化隔离测试身份后，在 Windows 原生双窗口中确认旧草稿不能恢复已撤权限或解除新配对，原会话仍可收发。[更新流程](./acceptance/release.md#更新与安装确认)已用受控测试核对启动时旧快照失效、窗口恢复与手动刷新共用读取、新操作独立刷新、安装前活动清单，以及处理草稿时会话换代或任务替换后的再次确认。用签名候选在多窗口推迟安装，确认会话不中断，再安装并重启复核状态。按[许可清单](./acceptance/release.md#许可清单sec-06)对照同次构建的 `dist/` 和安装包摘要，在安装版「关于」复核八份随包文件、前端依赖清单及导出原文。

**切换条件。** 入口可用且软件断言通过就关联证据并核对账本。若只剩硬件、驱动、签名或发行环境，记下待验对象和恢复条件，转到下一项可开发功能。正常开发阶段，约七成以上投入用于功能、集成和必要验收。每完成 3–5 项任务，对照需求矩阵逐条核对本批涉及的 ID。已满足软件条件的当批更新账本，未满足的写明还缺哪条断言。若通过数没变，下一批优先补可验证的缺口，避免反复给同一操作追加相似用例。

**性能作为回归检查。** 首屏、图表、持续接收等专项保留现有预算与证据。只有明确影响使用、违反既定验收条件或出现可复现回归时才优先处理。同一瓶颈先测基线，再做一至两轮定向优化。收益不稳定、代价过高或明显退化时保留较优方案，转回功能队列。硬指标未达标时记录影响与恢复条件，继续保留未通过状态。逐轮数据放在专项验收或 PR。阶段候选集中核验四目标 CI，软件、实机和发行证据分开记账。

### 接续开发

1. 按[单任务流程](./conventions.md#主工作区与单任务)核对当前分支、未提交改动和 CI 候选。对照[首发范围](#首发范围与平台决策)确定入口、平台和验收条件。
2. **无硬件时先验软件。** 用受控对端复现身份变化、竞争和异常。用 [PTY 和虚拟驱动](./acceptance/connections.md#虚拟串口对conn-11)验证系统路径、权限、断开重开与双向字节。用[原生窗口](./testing.md#桌面边界)检查操作和回执。按实际覆盖的断言判定软件项，缺少某种驱动时继续独立场景。
3. **集中补实机。** 现场按 [T01–T14](./requirements.md#附件验收方案与功能映射)归组复用接线，保留适配器身份、物理拔插、波特率与时钟误差、电平、流控、故障和长稳记录。模拟结果不能填作这些实测。当前不枚举或操作本机现有串口，驱动安装只在隔离测试机进行。

### 当前任务顺序

按[需求分级](./requirements.md#归属与阶段)选取尚未通过的基座能力。已有证据见[软件验收进展](#软件验收进展)。环境不具备时跳到下一个能独立验证的操作，保留原验收条件。

1. **先做键盘与窗口操作。** UX-02、UX-04、UX-10、UX-14 共用[可访问性矩阵](./acceptance/desktop.md#可访问性矩阵ux-14)。已用无头浏览器复验[菜单、组字和改绑期间防止热键误发](./acceptance/io.md#桌面全局发送热键)、[终端焦点交接不误发](./acceptance/display.md#键盘映射term-04)和[静态图表、终端末行与壁纸缩放](./acceptance/desktop.md#跨屏窗口尺寸ux-04)。具备系统输入权限后补[跨平台发送热键](./acceptance/io.md#桌面全局发送热键)。在三平台异缩放实体双屏复验跨屏拖动、拔屏自动恢复，以及从托盘、次窗口命令面板和自定义快捷键找回主窗口。
2. **核验整套更新。** SEC-04 和 SEC-11 共用两版[安装材料](./acceptance/release.md#安装材料与构建来源)。三平台验在途任务推迟、结算后整套切换和失败恢复。SEC-04 核对签名与兼容组合，SEC-11 对照切换前后的依赖、运行时、工具版本及来源摘要。
3. **用发行候选验证长稳。** PERF-08 已在四目标用[双进程回环](./acceptance/host.md#长稳证据perf-08)核对会话重开、采样和退出回收。候选固定后，先核对实际进程树、负载和重连预算，再在三平台各跑满 72 小时。

### 软件验收进展

**桌面交互**

- **界面。** [四目标原生窗口](https://github.com/YanChao001/serial-workbench/actions/runs/50571014516)已复验主次窗口往返与复用。[跨屏尺寸恢复](./acceptance/desktop.md#跨屏窗口尺寸ux-04)已用 Wayland 双输出验证异缩放迁移和停用副屏后恢复。后台窗口暂停读屏公告已有模拟验证。Linux 单屏已验[托盘恢复和从次窗口找回主窗口](./acceptance/desktop.md#跨屏窗口尺寸ux-04)。[Windows 虚拟桌面](./acceptance/connections.md#虚拟串口对conn-11)已复验跨窗焦点、[关闭确认期间阻止切窗和通知抢焦点](./acceptance/io.md#一键与热键发送io-08)、重启恢复和[托盘找回主窗口与手动回看报警](./acceptance/desktop.md#通知与托盘ux-07)。[浏览器配对与撤权](./acceptance/lan.md#桌面配对与撤权恢复)已复验旧码清除与原会话保持。
- **键盘。** [四目标连接专项](https://github.com/YanChao001/serial-workbench/actions/runs/51007684736)已覆盖[草稿确认](https://github.com/YanChao001/serial-workbench/pull/1289)、[组字期间的全局发送、窗口交接与插件参数](https://github.com/YanChao001/serial-workbench/pull/1290)。已核对[无障碍报告](./acceptance/desktop.md#可访问性矩阵ux-14)和[写权回执](./acceptance/lan.md#多客户端写入仲裁net-11)。Windows 已验证 200% 缩放下的键盘定位、查找后恢复显示和草稿保留，以及全局发送热键的面板禁发与预览单次回显。[配对浏览器](./acceptance/lan.md#配对浏览器)已用既有签名终端和图表验证 Esc 退出、焦点返回、原会话和草稿保留。
- **读屏。** [Windows UI Automation、Linux AT-SPI 与两种 Mac 辅助功能](./acceptance/desktop.md#可访问性矩阵ux-14)已核对中英文设备、接收、查找和草稿焦点。Linux 上 Orca 生成了控件名称、表达式错误、Esc 返回提示和发送格式。[双窗口实时图表](./acceptance/desktop.md#可访问性矩阵ux-14)已验后台收数静默，Alt+Tab 返回原游标后可读末帧。14 次操作各读一次，草稿保留，零写入。
- **待验。** UX-02 已验[拼音组字防误发](./acceptance/io.md#一键与热键发送io-08)（X11 和 Wayland 均覆盖 GTK IBus、Fcitx，另核对 Fcitx 候选定位、Sway 原生组字与光标传递及 [X11 系统热键](./acceptance/io.md#桌面全局发送热键)）。已验[两种 Mac 的组合输入](./acceptance/desktop.md#可访问性矩阵ux-14)。补验原生 Wayland 候选浮窗位置、Windows 和 macOS 中文输入法、跨应用全局热键。UX-10 逐平台实听名称、错误和游标公告。UX-14 已验[多窗口公告](./acceptance/desktop.md#可访问性矩阵ux-14)，四目标均已核对[内置图表双窗口](./acceptance/desktop.md#已打开视图的语言切换ux-13)加载中和加载后的标题、系统名称、焦点与持续收数。Windows 和两种 Mac 已核对主次窗口往返时的系统焦点与选帧值，下一步用 Narrator 和 VoiceOver 核对键盘切窗后的实际播报和后台静默。

**已通过软件验收，实机和发行另验**

- **CONN-13 无线串口。** [SPP 映射、TCP 透传和 BLE UART](./acceptance/connections.md#ble-uart-模拟net-12conn-13)均已用受控对端验证身份、收发和重连。可选 [BlueZ 包](./acceptance/connections.md#linux-ble-uartbluez)适用于 Linux Host。真实无线链路、系统权限及其他平台原生 BLE 适配另验。
- **AUTO-13 插件 SDK。** [离线开发目录](../packages/plugin-sdk/README.md#导出离线开发目录)的五个模板、示例与自建共十个包通过[四目标仓库外构建](https://github.com/YanChao001/serial-workbench/actions/runs/50626362680)。[自建分帧器](../packages/plugin-sdk/offline.md#试用自建分帧器)已用离线 ZIP 和受控 TCP 验证工作台选择、跨批解析与切换。[四类扩展](./acceptance/extensions.md#四类扩展验收auto-13)已分场景核对原生和配对入口、关页续录、崩溃恢复、撤权、卸载与重装。
- **SEC-01 默认离线。** [冷启动](./acceptance/release.md#默认离线sec-01)已验常用页面无外发、配置更新源后仍需主动开启。安装版离线范围见下文。
- **SEC-06 许可清单。** [两套前端构建](./acceptance/release.md#已核对的候选)各核对 166 个前端包、12 个随包插件及通知材料，已验摘要错配拦截。正式交付按最终版本和分发范围复核许可义务。
- **XFER-07 固件烧录。** [工作台与受控对端](./acceptance/firmware.md#工作台烧录配方发现与确认auto-18xfer-07)覆盖 esptool、AVRDUDE、BOSSA 和 Windows、Linux 上的 dfu-util、OpenOCD。已验写入、读回、失败、取消和资源交还。按各工具声明的平台补真板和正式签名分发。

**安装预检。** 未签名候选 `b504a10d` 的[四目标安装材料](./acceptance/release.md#许可清单sec-06)与[八项参考测试](./acceptance/extensions.md#四类扩展验收auto-13)已复核。Debian 和两种 Mac 分断网、仅回环两组运行，Windows 只验证允许联网的 NSIS 暂存。下一步用同次构建的安装包、清单摘要和验收目录，在无 WebView2 的全新 Windows 上[断网安装并首次启动](./acceptance/release.md#windows-断网实装)。

Debian [安装版配对](./acceptance/release.md#安装版配对)已验证断网安装、三个程序与内置包清单、仅回环配对、录制回放和重连。获签名授权后，在两种 Mac 的 DMG 副本和 Windows 的 NSIS 暂存目录复验。Windows 另核对跨机包与原始 `components.json`，再单独记录断网实装。

**跟进与按需项的下一步**

| 需求          | 已有验证                                                                                                                                                                    | 继续条件与验收                                                                                          |
| ------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| UX-07、VIZ-14 | [窗口恢复与提醒](./acceptance/desktop.md#通知与托盘ux-07)、[阈值报警](./acceptance/charts.md#阈值报警viz-14)、[监测报警回看](./acceptance/automation.md#独立连续监测viz-14) | UX-07 待验 Windows 和 Mac 通知跳转、三平台权限、横幅与铃声。VIZ-14 用签名包验连续报警、离页提醒与恢复。 |
| VIZ-02        | [四通道百万点联测](./acceptance/charts.md#四通道联合负载)、[实时回看](./acceptance/charts.md#实时字段图表viz-02)与[录制帧定位](./acceptance/charts.md#长录制字段图表viz-02) | 在固定设备上测首批长帧、合成画面、实际帧率及 RSS，同时核对采集与录制完整性。                            |
| CONN-11       | [虚拟串口对](./acceptance/connections.md#虚拟串口对conn-11)已验 Linux 和两种 Mac 原生 PTY、tty0tty 及 Windows USB CDC                                                       | 在预装受信任 com0com 的隔离机验建对、收发和回收。USB 持口移除另见待验分支。                             |
| PERF-01       | [受控短测](./acceptance/host.md#受控高吞吐短测perf-01)                                                                                                                      | Windows、Linux 各九组通过。两种 Mac 仅在专用环境复验，保留每档 10 ms 节拍及三路核对。实机另核。         |
| FUT-09        | [命中附近取点与校时记录恢复](./acceptance/analysis.md#离线-uart-波形包diag-08)                                                                                              | 选定仪器 API，接入串口事件触发采集，核对同步来源和实测波形。                                            |

**尚未开始。** CONN-14 等明确 USB 类别和目标设备后再接入直连。XFER-08 等 STM32 型号、接线和引导时序确定后再做专用配方。另有 [9 项暂缓新增投入](#合并与暂缓)。这 11 项均计入长期范围。

**待验分支。** [连续帧首次命中草稿 #639](https://github.com/YanChao001/serial-workbench/pull/639)（`feat/background-threshold`）已通过规则、图表和浏览器测试。该草稿命中即结束。获签名授权后与[持续监测](./acceptance/automation.md#独立连续监测viz-14)一起核对清单并更新自动化包，复验 `scripts/product-automation.test.mjs` 与桌面托盘。

`test/windows-usb-reconnect` 的 `beb155ed` 已完成 Windows 本地编译、65 项 Host 测试和 31 项工作流测试。待获准推送后在一次性 Windows x64 环境运行 `windows-usb-serial`，核对持口移除、同身份重连和旧代拒发，保留原生与模拟结果的区别。

### 基座回归顺序

涉及共享能力时按下表选取受影响的回归场景。已通过的需求随变更复验，跨模块流程按[专项验收](./acceptance.md)核对。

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

**贯穿各步。** 从第一个界面就验 UX-02/04/10/13/14 的键盘、缩放、屏读和中英。首个入口就核对权限、取消与回执。[SEC-06 许可清单](./acceptance/release.md#许可清单sec-06)默认离线。用 `--desktop` 核对安装目录及内嵌工作台的许可副本，另核对依赖来源和分发条件。选依赖时先核许可。前四步可用受控对端与虚拟设备，实机到位按 [T01–T14](./requirements.md#附件验收方案与功能映射)补[现场证据](#验收边界与未决问题)。

### 验收统计

[需求矩阵](./requirements.md)共 247 项。下表只统计[账本](./feature-status.json)中长期纳入的 244 项。FUT-10、CONN-19 排除，NET-13 延期。每项需求分别记录软件、硬件和发行状态。

| 验收 | 通过 | 进行中 | 未开始 | 受阻 | 不适用 |
| ---- | ---: | -----: | -----: | ---: | -----: |
| 软件 |  220 |     13 |     11 |    0 |      0 |
| 硬件 |    5 |     15 |    207 |    9 |      8 |
| 发行 |    0 |      0 |    227 |   17 |      0 |

按开发优先级拆分软件验收。暂缓项仍计入长期范围。

| 软件分级 | 通过 | 进行中 | 未开始 | 受阻 | 不适用 |
| -------- | ---: | -----: | -----: | ---: | -----: |
| 先做     |   76 |      7 |      0 |    0 |      0 |
| 跟进     |   97 |      2 |      0 |    0 |      0 |
| 按需     |   47 |      4 |      2 |    0 |      0 |
| 暂缓     |    0 |      0 |      9 |    0 |      0 |

`in-progress` 表示已有工作、验收未完成。`blocked` 用于有明确阻塞条件的场景。当前纳入项没有 `failed`，出现时单列统计。三阶段分别判定，纳入项的软件阶段不能标为 `not-applicable`。

按需求 ID 查对应阶段的 `evidence`。标为 `passed` 时至少提供一条 HTTPS PR 或 Release 标签页链接。CI 作业、实测收据和复验步骤放在 PR 或[专项验收](./acceptance.md)。[账本检查](../scripts/check-feature-status.mjs)会核对编号、字段、链接格式、各优先级的软件进度与三阶段统计。证据覆盖范围仍需对照实际记录。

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

**外部服务适配。** NET-04 [MQTT 发布订阅](./acceptance/lan.md#mqtt-发布订阅net-04)和 NET-05 [单批 HTTP 推送](./acceptance/lan.md#单批-http-推送net-05)已通过软件验收。两者依赖用户自配服务，按市场插件交付，默认不随包。Host 保管凭据并核对目标和权限。MQTT 已验 TLS 账号认证、双向桥接和回环抑制，HTTP 已验私有 CA、认证批次、积压检查、重试和限流。接续时用专用账号复验系统凭据库、实际服务权限与去重，再验实机串口和正式安装。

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

**9 项暂缓新增投入。** 出现下列条件时只重评对应场景，现有实现继续维护。

- 缺少设备或样本。CONN-17 先证明可无扰旁路，DIAG-04 先有测量依据，VIZ-07—09 分别等 IMU、轨迹图源和图像流样本。
- 缺少明确的使用场景。PROTO-18 等多解析器对比需求，UX-11 等需要整套数据随程序迁移的场景。
- 规模扩张尚早。XFER-09 等单机稳定且有多工位需求。NET-10 等实际选定数据库或网关后，先验一条链路，再定其余适配顺序。

**不另建独立产品。** FUT-01—03 复用外部 AI 与 MCP，FUT-06 复用 LAN 观察和接管，AUTO-16 复用文件与版本管理。保留各自的工作台交互，省去内置模型、云账号和单独的协作服务器。

### 发行准备与验收顺序

1. **确定范围时就准备环境。** 按 SEC-06/11 核对依赖、工具、许可、来源和版本，确认签名与更新配置、离线安装材料、最低系统和实机可用性。复验[多窗口安装确认](https://github.com/YanChao001/serial-workbench/pull/1065)时，重查或取消后须拒绝旧确认。Windows [便携 ZIP](./development.md#构建与发布)当前把数据写入用户目录。若本版承诺 UX-11，需先实现程序目录存储，再测不可写目录与换机授权。
2. **定版前先做短测。** 用已选场景预验安装、升级、失败恢复与卸载。提前准备 PERF-01 的独立对端和逐速率样本，参考 AUTO-10 验证序号、校验和、资源趋势与停止逻辑。先跑短时组合负载，确认没有未解释的丢失、误发或持续资源增长。随功能核对 UX-02/04/10/13/14 的键盘、缩放、屏读和中英体验。
3. **固定候选后做正式验收。** 按[全平台验收](#全平台开发与里程碑验收)核对同一候选，记录最终包摘要。先验最低系统、签名安装、离线启动、跨版本升级、失败恢复和实机流程，再投入三平台各 72 小时的 PERF-08 长稳。中途用 `node scripts/check-soak.mjs --progress <目录> <目标>` 查看剩余时长和收发停滞区间，最终按 `--release` 复核。候选变化时核对受影响的证据，正式结果对应实际交付版本。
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

| 方向             | 前置能力与扩展条件                                                                                                                                                                                                                                                |
| ---------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 设备与收发       | 先核对[设备身份](./acceptance/connections.md#设备身份与重绑定conn-03conn-18)、权限和独占，再验[命令与序列](./acceptance/io.md)、[线路](./acceptance/connections.md)和[工具交还](./acceptance/transfer.md#文件协议独占会话xfer-10)。批量烧录依赖已验证的单机配方。 |
| 终端与工作台     | [终端](./acceptance/display.md)复用解码与原始事件。[布局恢复](./acceptance/clients.md#布局恢复sess-08)与停靠、跨窗、拖动和键盘替代一起回归。                                                                                                                      |
| 分析与仪器       | [分帧和字段](./acceptance/protocols.md#通用分帧proto-01)为图表、规则与仪表共用。按原始字节核对样本，跨设备分析复用[时间轴](./acceptance/charts.md#多设备时间轴viz-15)。SCPI 历史查询和直流读数不能证明触发采集。                                                  |
| 脚本与插件       | 先验[插件声明和授权](./acceptance/extensions.md#扩展授权sec-07)，再核对[脚本](./acceptance/automation.md)生命周期、事件订阅、崩溃隔离与资源回收。公开分发另查[市场](./acceptance/extensions.md#fut-07-software-acceptance)发布者、更新与撤销。                    |
| 网络与外部客户端 | 先验证[多端访问与仲裁](./acceptance/lan.md)，再验[协作调试](./acceptance/lan.md#协作调试fut-06)及[外部 AI 操作范围](./acceptance/host.md#agent-默认只读与正文授权sec-12)。双机换位、断网和恢复随 T11 复验。                                                       |

## 历史证据与阶段交付

[截至 #1229 的开发与验收快照](https://github.com/YanChao001/serial-workbench/blob/2ba295c089a35e0f774c1b60fe853299ae76717b/docs/plan.md#当前执行与下一步)保留逐项结论、历史性能对照和候选链接。当前状态以[账本](./feature-status.json)为准。

**四目标里程碑。** [候选 `681822cc`](https://github.com/YanChao001/serial-workbench/actions/runs/50511323836) 的四目标 Rust、原生桌面、前端、浏览器、IPC、Linux 签名插件后台与质量门禁通过。范围截至 #1069 与 #1064 的配对检查，后续提交按各自证据验收。DIAG-08 [离线 UART 波形](./acceptance/analysis.md#离线-uart-波形包diag-08)已通过软件验收。[XFER-01](./acceptance/transfer.md#xmodem-收发xfer-01) 的 Host 和原生桌面均已验收。

**macOS 烧录。** [对端和事件校验已合入 #378](https://github.com/YanChao001/serial-workbench/pull/378)。[两种架构的原生工作台](./acceptance/firmware.md#macos-esptool-工作台场景)各通过七例，覆盖 AVRDUDE、BOSSA 和 esptool，已核对签名包、选文件、整片读回、串口交还和独立收发。AUTO-18、XFER-07 仍需按[适用范围](./acceptance/firmware.md#macos-esptool-默认-stub-写入与整片读回)补板卡和正式分发证据。

- 烧录与工具交接　[macOS 进程回收 #353](https://github.com/YanChao001/serial-workbench/pull/353) · [签名串口配方 #356](https://github.com/YanChao001/serial-workbench/pull/356) · [Windows 共享执行器 #365](https://github.com/YanChao001/serial-workbench/pull/365)
- 连接与收发　[com0com 驱动 #332](https://github.com/YanChao001/serial-workbench/pull/332) · [UDP #338](https://github.com/YanChao001/serial-workbench/pull/338) · [字符重映射 #360](https://github.com/YanChao001/serial-workbench/pull/360) · [配对浏览器 #372](https://github.com/YanChao001/serial-workbench/pull/372)
- 性能与负载　[百万条归档 #340](https://github.com/YanChao001/serial-workbench/pull/340) · [签名解析器与背压 #373](https://github.com/YanChao001/serial-workbench/pull/373)

[暂停前的路线快照](https://github.com/YanChao001/serial-workbench/blob/3b90a1f6de14c7e67e5fda100f34e043beb04614/docs/plan.md) · [烧录工具](https://github.com/YanChao001/serial-workbench/blob/3b90a1f6de14c7e67e5fda100f34e043beb04614/docs/plan.md#当前任务顺序) · [图表与日志](https://github.com/YanChao001/serial-workbench/blob/3b90a1f6de14c7e67e5fda100f34e043beb04614/docs/plan.md#当前的软件接续) · [串口与网络](https://github.com/YanChao001/serial-workbench/blob/3b90a1f6de14c7e67e5fda100f34e043beb04614/docs/plan.md#端口枚举与友好名) · [工作区布局](https://github.com/YanChao001/serial-workbench/blob/3b90a1f6de14c7e67e5fda100f34e043beb04614/docs/plan.md#工作区连接与运行弹层) · [首屏测量](https://github.com/YanChao001/serial-workbench/blob/3b90a1f6de14c7e67e5fda100f34e043beb04614/docs/plan.md#桌面开发首屏) · [仓库审查](https://github.com/YanChao001/serial-workbench/blob/3b90a1f6de14c7e67e5fda100f34e043beb04614/docs/plan.md#仓库审查接续)

**原生复验。** `3f3cd7ac` 的 [Windows](https://github.com/YanChao001/serial-workbench/actions/runs/49608098097) 和 [macOS Intel](https://github.com/YanChao001/serial-workbench/actions/runs/49608105673) 已通过 [SESS-01 跨窗查看](./acceptance/clients.md#跨窗查看会话sess-01)和 PROTO-06 脚本编解码，Windows 另通过 WSS 诊断保存。[Windows `7f36cfa0`](https://github.com/YanChao001/serial-workbench/actions/runs/49612785617) 已通过 [SESS-06](./acceptance/logging.md#隔离原生桌面恢复) 录制详情、原始字节和零发送复验。[TERM-04 按键回显](./acceptance/display.md#键盘映射term-04) 已分平台通过。

## 验证基线

- **M0–M1b**　独立 Host、桌面、CLI、MCP、原始录制及 COM14 定向回环。[基座 PR #40](https://github.com/YanChao001/serial-workbench/pull/40) · [工作台 PR #47](https://github.com/YanChao001/serial-workbench/pull/47)
- **M2**　四目标软件验收，另有 Debian 和两种 macOS 架构的断网参考包作业。[M2 软件出口](https://github.com/YanChao001/serial-workbench/actions/runs/44829397705) · [逐项基线](https://github.com/YanChao001/serial-workbench/blob/76de8b4ddede80b06a237c313070c1aed1fdede5/docs/plan.md#验证基线)
- **M3**　Host RPC 1.0、独立事务、撤权、录制一致性和 T06 600 秒负载。[Host 1.0 PR #62](https://github.com/YanChao001/serial-workbench/pull/62) · [候选与收据](https://github.com/YanChao001/serial-workbench/blob/76de8b4ddede80b06a237c313070c1aed1fdede5/docs/plan.md#m3-契约与产品证据) · [M3 CI](https://github.com/YanChao001/serial-workbench/actions/runs/44853898708) · [Host 软件验收](./acceptance/host.md#host-软件验收)
- **M4**　内置功能分批交付。[M4 实现快照](https://github.com/YanChao001/serial-workbench/blob/76de8b4ddede80b06a237c313070c1aed1fdede5/docs/plan.md#m4-已有实现与待验)
- **M5**　VIZ-13 和 PROTO-16 软件验收。[MDF4 导出](./acceptance/analysis.md#mdf4-专业导出viz-13) · [字段标定](./acceptance/protocols.md#字段标定proto-16) · [M5 实现快照](https://github.com/YanChao001/serial-workbench/blob/76de8b4ddede80b06a237c313070c1aed1fdede5/docs/plan.md#m5-已有实现与待验)
- **跨阶段**　界面审查、四目标 CI 和 Windows 签名图表窗口。[GUI 规范](./gui-design.md) · [交付 PR #77](https://github.com/YanChao001/serial-workbench/pull/77) · [四目标 CI](https://github.com/YanChao001/serial-workbench/actions/runs/45503989022)

按日期追溯早期候选与收据见[历史路线快照](https://github.com/YanChao001/serial-workbench/blob/76de8b4ddede80b06a237c313070c1aed1fdede5/docs/plan.md#历史证据与阶段交付)，按需求查源码入口见[需求核对快照](https://github.com/YanChao001/serial-workbench/blob/76de8b4ddede80b06a237c313070c1aed1fdede5/docs/requirements-alignment.md)。部分旧产物已过期，可查同次作业日志。当前状态以[需求账本](./feature-status.json)为准。
