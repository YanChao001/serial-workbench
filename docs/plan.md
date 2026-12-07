# 路线与进度

[需求矩阵](./requirements.md)的 247 项中，244 项纳入，移动端 FUT-10、CONN-19 排除，NET-13 留给零安装 Web Serial。逐项状态见[需求账本](./feature-status.json)，逐轮测试和本机收据见[历史验收记录](https://github.com/YanChao001/serial-workbench/blob/49067ea2fbc284e995fb337fe565e86a61d09f30/docs/plan.md)。

[M3 主线证据](#m3-契约与产品证据) · [M4 实现](#m4-已有实现与待验) · [M5 实现](#m5-已有实现与待验) · [待合入候选](#待合入候选) · [验收边界](#验收边界与未决问题)

部分历史验收产物的下载链接已失效。相应引用指向同一次运行的作业，用于复查候选、步骤和结论。

## 当前执行与下一步

### 全平台开发与里程碑验收

M1–M6 按需求依赖及各项适用平台推进。共享功能核对 Windows、Linux 和 macOS 的实现与行为，系统专属功能按实际平台验收。开发迭代在手边的环境做受影响的定向检查，记录平台与实际覆盖。

阶段或发行里程碑形成可验收候选后，集中手动触发一次 GitHub 四目标完整 CI。平台专属问题优先利用现有证据和可用环境定位，里程碑遇到问题时按失败范围复验。真板、双机、最低系统、签名安装及长稳按各自的场景和条件安排。 [持续集成](./testing.md#持续集成)

逐项登记实际验证的平台、范围、候选和证据。缺少独立设备、系统、长稳时段或签名条件时，记录受影响的需求 ID、已取得的证据和恢复步骤，保留该项待验并接续可执行任务。每项软件通过仍以需求的全部适用平台证据为准，硬件与正式发行分别登记。原有验收证据继续按实际覆盖使用。 [需求账本](./feature-status.json) · [专项验收](./acceptance.md)

### 当前任务顺序

按依赖顺序只推进队列中的当前任务。日常交付以相关检查和待验记录衔接。里程碑候选再核对完整四目标 CI。工作区和分支按[主工作区与单任务](./conventions.md#主工作区与单任务)管理，交付合入时按[合入与清理](./conventions.md#合入与清理)收尾。

| 恢复顺序                         | 当前状态                                                                                             | 接续和判定                                                                                          |
| -------------------------------- | ---------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| 1. AUTO-18／XFER-07 共用烧录能力 | Windows 原生双签名包、esptool、AVRDUDE、BOSSA、USB DFU 和 OpenOCD 的工作台入口已有软件验收证据。     | OpenOCD 已完成 Windows 隔离原生取证。板卡、适用平台和市场签名分发待验，先接续可验证的首发核心链路。 |
| 2. 首发核心链路                  | AUTO-19、LOG-01、LOG-08、LOG-09、LOG-14、SESS-06 和 LAN-01 已通过各自的四目标软件验收。              | LAN-01 的独立物理双机、USB 拔插和正式签名安装按 M6 继续取证。接续可验证的按需扩展。                 |
| 3. 按需扩展和发行                | FUT-07、IO-15、IO-18、PROTO-12、FUT-05、XFER-02、XFER-05、XFER-06、VIZ-13 和 PROTO-16 软件验收通过。 | 接续可验证的 M5 扩展。真板、公开市场和发行按各自专项继续取证。                                      |

AUTO-18／XFER-07 已取得 Windows x64 原生双签名包验收证据。修复工作台查询的 Host 代次，以及串口交还后原客户端的会话授权。工具成功、失败和取消后的新会话均可从工作台收发。正式烧录包、真板与市场分发继续按各自范围登记。 [交付 PR #172](https://github.com/YanChao001/serial-workbench/pull/172) · [原生专项产物](https://github.com/YanChao001/serial-workbench/actions/runs/46731795184/artifacts/15532784665) · [工作台烧录验收](./acceptance.md#工作台烧录配方发现与确认auto-18xfer-07) · [esptool 专项](./acceptance.md#windows-esptool-单固件烧录xfer-07) · [验收边界](#验收边界与未决问题)

AVRDUDE 8.2 的 Windows x64 参考包已验证官方程序、同包配置的签名暂存、串口配方参数和实际工具的内存 dryrun。第一个配方覆盖 Arduino Uno 的 ATmega328P Optiboot 和 raw BIN。真实板卡、公开市场、其他工具及其适用平台仍按原范围验收。 [交付 PR #173](https://github.com/YanChao001/serial-workbench/pull/173) · [AVRDUDE 专项](./acceptance.md#windows-avrdude-串口单固件烧录xfer-07)

BOSSA 的 Windows x64 签名参考包已通过固定源码复现、工具离线探测、USB 标识过滤及无设备失败验收。工作台核对 Arduino Due Programming Port 的短固件也显示整片擦除范围。真实板卡、Native USB、适用平台及市场分发继续验收。 [交付 PR #174](https://github.com/YanChao001/serial-workbench/pull/174) · [BOSSA 专项](./acceptance.md#windows-bossa-串口单固件烧录xfer-07)

USB DFU 只读发现已在 Windows x64 使用实际签名的官方 dfu-util 0.11 复验。Host 查询核对本机控制、当前安装与来源，用可追踪的 USB 选择器解析测试验证多备用设置和歧义拒绝。后续烧录复用这些选择器。 [交付 PR #175](https://github.com/YanChao001/serial-workbench/pull/175) · [USB DFU 专项](./acceptance.md#windows-usb-dfu-目标发现auto-18xfer-07)

USB DFU 的 Windows Host 与 CLI 已接入扇区确认、同路径独占、固定 raw BIN 写入、独立受限读回和交还。签名夹具覆盖回读不符、实际工具失败、换目标、取消和撤权。[交付 PR #176](https://github.com/YanChao001/serial-workbench/pull/176) · [DFU 烧录专项](./acceptance.md#windows-usb-dfu-烧录与独立读回auto-18xfer-07)

Windows 工作台已接入 USB DFU。串口关闭时仍可加载签名配方、选择可写设备、确认整扇区范围，并跟踪独立读回及取消。宽窄无头验收和签名 Host 专项覆盖设备扫描、确认、丢失受理回包与撤权。原生收据与候选关联见交付 PR。 [交付 PR #177](https://github.com/YanChao001/serial-workbench/pull/177) · [工作台 DFU 专项](./acceptance.md#windows-工作台-usb-dfuauto-18xfer-07)

Windows x64 已验证 OpenOCD 0.12.0 签名包的 Host 探针发现，并提供对应 CLI 入口。官方程序与配套 DLL 从同一验签包暂存，本机查询核对当前授权及来源。无匹配探针的实测返回空列表，USB 身份过滤和歧义拒绝由固定数据验证。接续实际调试接口、芯片和 Flash 几何复核。 [交付 PR #178](https://github.com/YanChao001/serial-workbench/pull/178) · [OpenOCD 专项](./acceptance.md#windows-openocd-探针发现auto-18xfer-07)

OpenOCD 目标复核在 Windows x64 接入探针独占、已选探针复查及 STM32F40x/F41x 芯片和 Flash 几何读取。官方签名包验证配置入口，实测 CLI 拒绝缺席探针。扇区、保护、竞争和设备变化由夹具验证。接续在同一预留下重查芯片身份和确认范围，再写入与独立读回。 [交付 PR #179](https://github.com/YanChao001/serial-workbench/pull/179) · [OpenOCD 目标复核](./acceptance.md#windows-openocd-芯片与-flash-复核auto-18xfer-07)

OpenOCD 的 Windows Host 和 CLI 已支持固定固件确认、精确扇区烧录和独立读回。官方 0.12.0 的测试签名包验证 Flash 配置与芯片守卫，签名夹具验证两次独立进程和读回摘要。[交付 PR #181](https://github.com/YanChao001/serial-workbench/pull/181) · [固定固件写入验收](./acceptance.md#windows-openocd-固定固件写入auto-18xfer-07)

Windows 工作台已接入 OpenOCD。关闭串口时可选择可写签名配方、读取明确选定的探针和芯片、确认整扇区范围及跟踪进度。无头宽窄验收覆盖重扫后的晚结果、受理回包丢失、取消终态和读回回执。已在本机用新旧签名包复验配方筛选和撤权。 [交付 PR #182](https://github.com/YanChao001/serial-workbench/pull/182) · [工作台 OpenOCD 验收](./acceptance.md#windows-工作台-openocdauto-18xfer-07)

Windows 隔离原生专项验证了 OpenOCD 的系统文件选择器、确认回焦、整扇区区间、两次独立工具进程、取消终态与来源撤权，并修复 Windows 启动器拒绝芯片读取脚本双引号的问题。本机此时无匹配 ST-LINK/V2.1 或 DFU 设备，物理板卡与公开签名包分发仍需取证。具备条件后接续相应验收，当前先推进首发核心链路。 [交付 PR #183](https://github.com/YanChao001/serial-workbench/pull/183) · [Windows 原生收据](https://github.com/YanChao001/serial-workbench/actions/runs/46826410528/artifacts/15578610662)

离线确定性夹具（AUTO-19）已提供封存 Raw 录制的 CLI 创建、向新文件导出及独立运行。Windows x64 用同源程序核对三项 CLI 场景、四项对端单元回归及一项 Host 集成回归。相同夹具的报告逐字节一致，断言失败定位请求字节偏移和原录制序号。 [交付 PR #184](https://github.com/YanChao001/serial-workbench/pull/184) · [CLI 夹具专项](./acceptance.md#离线录制夹具auto-19)

离线夹具已支持随包签名分帧和字段断言。Windows x64 通过五项 CLI 检查及独立 TCP 实录。Host 与对端关闭后，两次运行报告逐字节一致，核对一帧及实际字段值。覆盖模拟空闲边界、失败录制序号、版本和摘要拒绝，并复跑配对浏览器与固定 Node 探针。[交付 PR #185](https://github.com/YanChao001/serial-workbench/pull/185) · [CLI 夹具专项](./acceptance.md#离线录制夹具auto-19)

工作台离线录制夹具已支持创建、运行和导出副本，沿用同包 CLI 执行器。Windows x64 核对真实 Host 进程和签名 Node 的中文文件名、覆盖保护和断言位置。无头英文浅色宽窗与中文暗色窄窗核对草稿、焦点、错误位置和长摘要。[交付 PR #186](https://github.com/YanChao001/serial-workbench/pull/186) · [宽窄草稿](./ui-design.md#离线录制夹具草稿auto-19) · [夹具专项](./acceptance.md#离线录制夹具auto-19)

Windows x64 的工作台离线录制夹具已通过原生选择器专项。14 次对话框操作覆盖中文源目录、创建和导出、取消回焦，以及确认覆盖后的已有文件保护。错误帧定位到录制第 3 条，原文件和副本的 SHA-256 与两次 CLI 执行报告一致。[交付 PR #187](https://github.com/YanChao001/serial-workbench/pull/187) · [Windows 专项收据](https://github.com/YanChao001/serial-workbench/actions/runs/46883741786/artifacts/15604717341)

Linux x64 已在 Ubuntu X11 隔离桌面通过 AUTO-19 的 14 次 GTK 系统对话框操作。从文件列表选择中文录制目录，核对取消回焦、已有文件保护与录制第 3 条的断言定位。Linux 与 Windows 的夹具文件摘要和完整离线 CLI 报告一致。 [交付 PR #188](https://github.com/YanChao001/serial-workbench/pull/188) · [Linux 专项收据](https://github.com/YanChao001/serial-workbench/actions/runs/46893184988/artifacts/15611107041)

macOS arm64 和 Intel x64 各通过 14 次 AppKit 系统对话框操作，覆盖中文路径、取消回焦、创建、运行、导出和已有文件保护。两种架构均得到录制第 3 条的断言失败定位，原件与副本摘要及完整 CLI 报告和 Windows、Linux 一致。AUTO-19 软件验收通过。封存录制、虚拟对端和独立 TCP 对端均可在无物理设备的环境复现，硬件验收不适用。发行验收等待正式签名安装包，取得后在隔离环境断网复验同一场景。 [交付 PR #189](https://github.com/YanChao001/serial-workbench/pull/189) · [arm64 收据](https://github.com/YanChao001/serial-workbench/actions/runs/46914978899/artifacts/15625230914) · [Intel x64 收据](https://github.com/YanChao001/serial-workbench/actions/runs/46914978899/artifacts/15625524064)

LOG-09 候选 `499dced6` 在 Windows x64、Linux x64、macOS ARM64 和 macOS Intel 的隔离桌面通过原生软件验收。被动档案保持只读，模拟在错误字节后保持匹配位置并返回录制第 3 条，关闭后 Virtual Echo 无新增 Raw 事件。四个目标的录制索引与事件卷摘要一致，原目录保全。独立接线设备、已知且获准的请求响应和测试时段待确认。待取得正式签名安装包后复验。 [交付 PR #190](https://github.com/YanChao001/serial-workbench/pull/190) · [原生预检](https://github.com/YanChao001/serial-workbench/actions/runs/47001525433) · [Windows x64](https://github.com/YanChao001/serial-workbench/actions/runs/47001525433/artifacts/15669128513) · [Linux x64](https://github.com/YanChao001/serial-workbench/actions/runs/47001525433/artifacts/15669363169) · [macOS ARM64](https://github.com/YanChao001/serial-workbench/actions/runs/47001525433/artifacts/15669364613) · [macOS Intel](https://github.com/YanChao001/serial-workbench/actions/runs/47001525433/artifacts/15669488830)

LOG-14 候选 `72c5af76` 在 Windows x64、Linux x64、macOS ARM64 和 macOS Intel 的隔离桌面通过原生软件专项。同一封存录制显示 TX `01 02 03` 和原录制第 1 条。修改速率后旧预览失效，确认前零写入，确认后一次匹配的 TX 与 RX。任务页和重新打开的工具可查询收据，原目录摘要保持一致。Host 已修复目录导入时误记普通文件读取进度的缺陷。Windows 本机另通过 25 项 Host 回归、1 项桌面桥接和 16 项无头 Chromium。独立接线设备、已知且获准的请求响应和测试时段待确认。待取得正式签名安装包后复验。 [交付 PR #191](https://github.com/YanChao001/serial-workbench/pull/191) · [原生预检](https://github.com/YanChao001/serial-workbench/actions/runs/47010803575) · [Windows x64](https://github.com/YanChao001/serial-workbench/actions/runs/47010803575/artifacts/15674229692) · [Linux x64](https://github.com/YanChao001/serial-workbench/actions/runs/47010803575/artifacts/15673847437) · [macOS ARM64](https://github.com/YanChao001/serial-workbench/actions/runs/47010803575/artifacts/15675321185) · [macOS Intel](https://github.com/YanChao001/serial-workbench/actions/runs/47010803575/artifacts/15673952839)

LOG-08 四桌面原生软件验收通过。Windows x64、macOS ARM64 和 macOS Intel 使用候选 `366780fc`，Linux x64 用 `c2163a5c` 单独复验。两候选的产品代码与录制样本一致，Linux 修正了测试关闭播放弹层的操作。四份收据均核对 200% 变速、停在第 3 条之前、单步、跳到第 6 条的未知 TX 与第 9 条缺口以及尾部记录。原档案摘要一致，实时 Virtual Echo 无新增事件。COM5 封存录制的具体取证见本节实机进展。正式签名安装包待取得后复验。 [交付 PR #192](https://github.com/YanChao001/serial-workbench/pull/192) · [Windows x64](https://github.com/YanChao001/serial-workbench/actions/runs/47016897024/artifacts/15678327350) · [macOS ARM64](https://github.com/YanChao001/serial-workbench/actions/runs/47016897024/artifacts/15677903420) · [macOS Intel](https://github.com/YanChao001/serial-workbench/actions/runs/47016897024/artifacts/15676589167) · [Linux x64](https://github.com/YanChao001/serial-workbench/actions/runs/47041049734/artifacts/15688440985)

LOG-01 候选 `5de045db` 在四个桌面目标核对独立 TCP 对端、Raw、封存回放与发送终态。源缺口保留可验证的封存，数据卷部分写入停在已提交的前缀，慢读者溢出有独立区间。Windows COM5 的持续收发见本节实机进展。正式签名安装随发行候选复验。 [交付 PR #207](https://github.com/YanChao001/serial-workbench/pull/207) · [四目标门禁](https://github.com/YanChao001/serial-workbench/actions/runs/47214521632) · [原始字节日志验收](./acceptance.md#原始字节日志log-01)

SESS-06 同一候选在四个桌面目标验隔离 Host 异常退出、配对工作台与原生桌面重启，保留工作区修订、三条已同步记录和可复查原件。旧任务零重放，恢复后显示未完成的只读历史，可显式生成恢复副本。实机和正式签名安装按各自条件继续验收。 [交付 PR #207](https://github.com/YanChao001/serial-workbench/pull/207) · [四目标门禁](https://github.com/YanChao001/serial-workbench/actions/runs/47214521632) · [崩溃恢复验收](./acceptance.md#会话崩溃恢复sess-06)

LAN-01 已交付固定版本录制的只读共享。Windows 双 Host 对照在线 Raw、验证尾部与回放，原始事件、字节、时序和接纳回执一致。撤权阻止既有读者继续读取，续录完成后的新版本需要显式授权。 [交付 PR #195](https://github.com/YanChao001/serial-workbench/pull/195)

LAN-01 已接入 B 的工作台共享和 A 的录制目录与只读尾部。Windows 双 Host 和无头桌面分别验证版本筛选、逐项授权和撤权清除。[交付 PR #196](https://github.com/YanChao001/serial-workbench/pull/196) · [验收步骤](./acceptance.md#固定版本录制共享)

LAN-01 的 Host 已接纳从 A 发起的独立录制，B 按明确共享会话在自己的配置目录封存。Windows 双 Host 已验证断开重连保留同一操作、收发原字节、撤权终态及设备连续使用。[交付 PR #197](https://github.com/YanChao001/serial-workbench/pull/197) · [验收步骤](./acceptance.md#从-a-发起-b-端录制)

LAN-01 已接入 B 的桌面录制授权，以及 A 的开始、停止、重连继续跟踪和打开封存录制尾部。Windows 双 Host 与无头桌面分别验收回执归属与授权、宽窄窗口和停止到封存的状态顺序。[交付 PR #198](https://github.com/YanChao001/serial-workbench/pull/198)

LAN-01 的固定版本录制可在 A 的工作台直接回放。Windows 双 Host 验收暂停定位、单步、搜索、关闭和撤权，原始记录与同版本验证尾部一致。无头桌面覆盖远端目录、宽窄窗口和撤权清除。[交付 PR #199](https://github.com/YanChao001/serial-workbench/pull/199) · [验收步骤](./acceptance.md#lan-远端完整回放)

LAN-01 已通过 Windows 双 Host 与无头工作台同样本对照。固定版本原始记录逐条相等，源端时间保留，按同一字段定义得到相同的 6 帧、曲线、CSV 和原记录位置。HEX 选区在本地和 LAN 均预填帧起点与宽度，撤权清除图表。完整四目标软件验收按里程碑运行，物理双机、可用串口和正式安装待验。 [交付 PR #200](https://github.com/YanChao001/serial-workbench/pull/200) · [验收步骤](./acceptance.md#lan-同样本字段与图表)

LAN-01 已交付 MCP 远端操作的回执恢复与工作台跟随。Windows 双 Host 对照 Virtual Echo 和 CH340 COM5 实机回环，验证同一请求只写一次、冲突拒绝、原回执及限制范围内的活动恢复。无头桌面从断线恢复后定位到新活动且保持原草稿归属。完整物理双机、四目标软件和正式安装继续按里程碑验收。 [交付 PR #201](https://github.com/YanChao001/serial-workbench/pull/201) · [验收步骤](./acceptance.md#lan-mcp-断线恢复与串口回环)

COM5 已完成实机封存录制和同一样本的本机、LAN 回放对照。隔离 Host 用实际 TLS 对照 6 条记录、源端时间、字段、曲线和 CSV，保留封存初版。证据同时支持 LOG-01 的实机原字节与接纳回执验收，故障和速率场景待补。LAN-01 的独立物理双机及各适用发行证据待验。 [交付 PR #202](https://github.com/YanChao001/serial-workbench/pull/202) · [实机验收](./acceptance.md#com5-实机封存录制与-lan-回放)

LAN-01 已随 `8bdb32bf` 合入。候选 `fffb7a62` 的 Windows x64、Linux x64、macOS ARM64 和 macOS Intel Rust、原生桌面及质量门禁均通过。同一封存录制的本机与 LAN 回放得到一致的原字节、图表、CSV 和定位，双栈角色互换及 MCP 断线恢复均有四目标收据。Windows 原生工作台核对系统选源、32 字节快捷发送、非零偏移的 14 字节选区、草稿确认和实际回显。实机同机回环另核对 COM5 设备共享、参数投影、浏览器写入仲裁、重开及异常重启。独立物理双机、USB 拔插和正式签名安装待验。 [交付 PR #208](https://github.com/YanChao001/serial-workbench/pull/208) · [完整门禁](https://github.com/YanChao001/serial-workbench/actions/runs/47270355952) · [文件发送验收](./acceptance.md#lan-文件发送)

LAN-01 的慢读者在授信恢复时可能因组帧暂存与排队记录争用内存而关闭。修复后，Windows 本机隔离双 Host 使用 Virtual Echo，分别通过 IPv4、IPv6 回环 TLS 验证 64 KiB 队列、零初始授信和 24 次发送。四段缺口与源序号及字节偏移一致，回读 72 条与 B 逐条一致，补读零额外写入，原订阅继续收到后续发送意图、回显和终态回执。Host 的 30 项 Raw 回归通过。物理双机和正式安装继续按各自条件取证。 [交付 PR #208](https://github.com/YanChao001/serial-workbench/pull/208) · [慢读者验收](./acceptance.md#lan-慢读者的-raw-缺口)

SESS-06 的 COM5 异常退出恢复已取得 Windows 实机证据。重启后拒绝旧实时目标，原工作区 revision 保留，3 条已同步记录逐条匹配，原件和恢复副本可复查。旧任务为 `unknown`，零子操作和零重放；无头工作台按同一收据显示未完成的只读历史。其他实机条件与正式安装继续验收。 [交付 PR #203](https://github.com/YanChao001/serial-workbench/pull/203) · [实机验收](./acceptance.md#windows-com5-实机恢复)

LOG-01 已在 Windows CH340 COM5（115200 8N1、无流控）完成 120.162 秒持续回环。双向各 827,392 字节逐字节匹配，404 笔终态回执的接纳范围均为 `[0, 2048)`，未知范围为空。实时 Raw 与只读回放逐条一致，封存的验证前缀为 4,147 条，无源缺口和未结算操作。收据包含封存指纹与清单、索引及数据卷的 SHA-256。支持速率矩阵、物理双机持续负载、实机接入故障、其他适用实机平台和正式签名安装继续取证。 [交付 PR #204](https://github.com/YanChao001/serial-workbench/pull/204) · [持续串口验收](./acceptance.md#windows-串口持续收发与录制)

LOG-08 已用 Windows CH340 COM5 封存录制验证只读控制。实机第 1 到第 2 条相隔 87 毫秒，200% 模式在 43.5 毫秒到期。断点保留第 2 条，单步后仍暂停，另一个读取器继续工作。尾部跳转更新读取器代次，最快模式逐条核对 4,087 条录制，双向载荷摘要与录制收据一致。另开的实时会话零新增事件，后端零写入，录制副本的文件摘要保持一致。同一实机档案的隔离原生文件选取和正式签名安装待验。 [交付 PR #205](https://github.com/YanChao001/serial-workbench/pull/205) · [实机录制只读回放](./acceptance.md#com5-封存录制的只读回放)

LOG-14 已在 Windows CH340 COM5（115200 8N1、无流控）验证发送式回放。预览、旧摘要、错误代次和只读权限均保持 Raw 游标。确认原录制第 1 条的 TX 区间 `[7, 167)` 后，以 160 字节/秒为速率上限发送 160 字节，20 个分片的实机 TX、RX 和封存回执一致，重复请求返回原操作。每秒 1 字节场景请求 24 字节，取消后仅保留接纳的首字节，后续时隙零事件，源档案摘要一致。独立响应设备、同一档案的隔离原生流程和正式签名安装待验。 [交付 PR #206](https://github.com/YanChao001/serial-workbench/pull/206) · [COM5 发送式回放实机验收](./acceptance.md#com5-发送式回放实机验收)

账本的 `in-progress` 用于统计未完成验收的纳入项。排期时逐项记录是**待实现**、**待软件复验**，还是**待外部条件**，并写明已有证据、当前阻塞和可恢复的下一步。真实硬件和发行各自登记适用性；首次安排验收时核对不适用项。局部验收、跨平台通过与正式发行分别引用实际收据。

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

以下记录保留各候选的当时状态、实测及证据。当前任务和验收边界分别见[任务顺序](#当前任务顺序)与[验收边界](#验收边界与未决问题)。

### 历史本机复验与接续记录

以下按各次 Windows 交付的当时状态保留证据与接续描述。当前开工按上面的任务顺序。

XFER-06 的 Windows 真实配对验收通过。签名参考包 0.3.1 处理 Host 短时请求饱和，保持 SDK 子键和原游标。隔离 Host 与 Chromium 连续五次核对每轮六个动作、32 个设备写入块及相同报告摘要，确认从实际文件选择器新建、逐路径删除及复查原文件。48 项 Node 和 3 项原生 Host 检查通过。实机、隔离原生桌面、公开市场、其他适用平台和发行保留待验。 [真实配对专项](./acceptance.md#micropython-设备文件真实配对xfer-06) · [交付 PR #143](https://github.com/YanChao001/serial-workbench/pull/143)

XFER-06 的工作台已接通 MicroPython 单文件删除。已有普通文件行在授权时开放删除，确认层使用当前设备和实际目录名称，逐字校验完整路径、空闲 REPL 和停写确认。930 项工作台及 Host 组件回归与 19 项无头 Chromium 通过，宽窄复核已删除、原已缺失、取消还焦及长路径换行。接续同源配对或原生隔离环境验收。 [工作台删除验收](./acceptance.md#工作台删除设备文件xfer-06) · [交付 PR #142](https://github.com/YanChao001/serial-workbench/pull/142)

XFER-06 的 MicroPython 单文件删除通过 Windows 本地验收。签名市场参考包 0.3.0 验证当前会话、逐字确认的目标、设备停写和删除后原挂载复查。46 项协议及摘要和 2 项原生 Host 检查通过，独立文件对端确认目录、相邻文件和同名重建边界。工作台删除接续以所选目录项建立确认目标。 [设备文件删除专项](./acceptance.md#micropython-设备文件删除xfer-06) · [交付 PR #141](https://github.com/YanChao001/serial-workbench/pull/141)

XFER-06 的工作台已接通 MicroPython 设备文件新建。电脑上的文件引用和配对浏览器文件句柄都在确认后读取，按当前设备路径提交明确的字节。928 项工作台及 Host 组件回归与 17 项无头 Chromium 通过，复查英文宽窗的 4 字节成功回执、中文深色窄窗的同名冲突及长文件名换行。接续同一设备文件能力的显式删除。 [工作台新建验收](./acceptance.md#工作台新建设备文件xfer-06) · [交付 PR #140](https://github.com/YanChao001/serial-workbench/pull/140)

XFER-06 的 MicroPython 设备文件排他新建通过 Windows 本地验收。签名市场参考包 0.2.0 支持内置 FAT 或 LittleFS 挂载的 0 至 4 KiB 新建，核对同名保留、刷新和关闭后的完整读回。44 项协议及摘要和 2 项原生 Host 检查通过，独立文件对端验证实际程序与故障结果。接续同一设备文件能力的工作台新建与显式删除。 [设备文件新建专项](./acceptance.md#micropython-设备文件新建xfer-06) · [交付 PR #139](https://github.com/YanChao001/serial-workbench/pull/139)

XFER-06 的工作台设备文件页已接通目录和二进制范围读取。234 项定向 Vitest 与 18 项无头 Chromium 通过，复查英文宽窗目录、中文深色窄窗的四个实际渲染字节、授权撤回和路径焦点。沿用签名 Host 专项检查真实会话和设备回复。接续设备端写入与显式删除。 [工作台设备文件验收](./acceptance.md#设备文件工作台xfer-06) · [交付 PR #138](https://github.com/YanChao001/serial-workbench/pull/138)

XFER-06 的 MicroPython 目录与读取动作通过 Windows 本地验收。独立签名参考包经公开 Host 动作访问受控流对端，核对中文目录、下一页起点、原字节 `00 04 FF 0A`、旧提示符忽略和错误 ACK 后零补发。7 项协议、2 项原生 Host、SDK 类型检查与清单校验通过。适用固件与真板、公开市场、其他适用平台及发行待验。 [设备文件专项](./acceptance.md#micropython-设备文件读取xfer-06) · [交付 PR #137](https://github.com/YanChao001/serial-workbench/pull/137)

XFER-05 的市场 Node 接入通过 Windows 本地验收。独立签名参考包经公开 SDK 调用首方子动作，核对相同调用者、会话和报告引用。6 字节重传及重新回读通过，撤权后拒绝接纳和已结算报告回查。公开市场分发、隔离原生工作台、其他适用平台、物理串口和正式发行继续验收。 [市场 Node 传后校验专项](./acceptance.md#市场-node-传后校验xfer-05) · [交付 PR #136](https://github.com/YanChao001/serial-workbench/pull/136)

XFER-05 的 Kermit 单次重传通过 Windows 本地验收。独立流对端收到同名、同范围的 6 字节重传并确认，新的回读再次比对匹配。匹配、名称不符和重复使用旧回读均无重传写入。41 项协议及摘要、8 项原生 Host、8 项产品包、232 项定向 Vitest 和 16 项无头 Chromium 通过。 [单次重传专项](./acceptance.md#kermit-单次重传xfer-05) · [交付 PR #135](https://github.com/YanChao001/serial-workbench/pull/135)

XFER-05 的设备回读摘要比对通过 Windows 本地验收。签名 Host 在同一会话比对 Kermit 发送的 6 字节和之后成功保存的两份等长回读，分别得到匹配和不匹配。隔离测试核对源文件版本变化、权限不足、逆序回执和零新增 TX。41 项协议及摘要、8 项原生 Host、8 项产品包、215 项定向 Vitest 和 16 项无头 Chromium 通过。 [传后校验专项](./acceptance.md#设备回读摘要比对xfer-05) · [交付 PR #134](https://github.com/YanChao001/serial-workbench/pull/134)

XFER-02 四目标软件验收已随 PR #226 合入 `main@accbb77a`。候选 `a753528f` 的四份签名 Host 和四份原生桌面收据核对同一归档、系统选源和保存、ASCII 行尾与节流以及 Kermit 最终确认。COM5 短接回环验证 ASCII 收发、Kermit 起始包和取消后恢复。独立物理串口对端及正式签名安装仍待复验。 [交付 PR #226](https://github.com/YanChao001/serial-workbench/pull/226) · [四目标门禁](https://github.com/YanChao001/serial-workbench/actions/runs/47587804708) · [XFER-02 证据](./acceptance.md#四目标验收和物理回环)

官方 E-Kermit 1.8 对端的 4,097 字节双向收发和对端发来的空文件通过。工作台向该旧版对端发送空文件时，对端确认 EOF 后退出，Host 保留 `KERMIT_RETRY_LIMIT` 失败回执。零载荷数据包方案已通过隔离预览，需在更新的首方签名包内复验。 [兼容性证据](https://github.com/YanChao001/serial-workbench/pull/226)

XFER-01 的 ZMODEM 单次自动接收在 Windows 通过完整等待和保存流程。用户先选保存位置，任务只读取接纳水位之后的 RX，合法分片在原操作中取得租约并发布 4 字节文件。核对等待期间普通发送、旧帧和坏帧忽略、取消无晚触发、60 秒实等后超时且零协议写入。29 项协议、4 项原生签名 Host、97 项定向 Vitest、10 项无头 Chromium、桌面和 Web 构建及契约通过。XFER-01 的隔离原生工作台、其他适用平台、物理串口和正式发行仍待验。 [自动接收专项](./acceptance.md#zmodem-单次自动接收xfer-01) · [交付 PR #131](https://github.com/YanChao001/serial-workbench/pull/131)

XFER-01 的 ZMODEM Windows 切片交付手动二进制双向传输及已有前缀续传。独立对端用 1,025 字节文件验证从 512 起双向续传，校验不符从零重收，接收确认前原子发布，取消释放租约并清理临时文件。26 项协议、3 项 Windows 原生签名 Host、96 项定向 Vitest、9 项无头 Chromium、产品包升级、构建和契约检查通过。当前接续自动接收策略。隔离原生工作台、其他适用平台、实机和发行分别验收。 [ZMODEM 专项](./acceptance.md#zmodem-双向与续传xfer-01) · [交付 PR #130](https://github.com/YanChao001/serial-workbench/pull/130)

XFER-01 的 YMODEM 批传 Windows 切片接入有序清单、对端文件名和接收目录。签名包独立对端双向各传两份文件，正文各 1,025 字节。核对旧文件保护、发布后确认和取消第二份时保留第一份及回执。14 项协议、94 项定向 Vitest、7 项无头 Chromium、产品包签名与升级、桌面和 Web 构建及契约检查通过。接续 ZMODEM 双向与续传，之后核对自动接收目标策略。隔离原生工作台、适用平台、实机和发行分别验收。 [YMODEM 专项](./acceptance.md#ymodem-批量收发xfer-01) · [交付 PR #129](https://github.com/YanChao001/serial-workbench/pull/129)

XFER-01 的 XMODEM 128/1K Windows 切片接入文件传输工具。首方签名包与独立字节对端双向各传 1,025 字节，核对重发、重复块、接收文件在最终 ACK 前发布、外部业务身份拒绝与取消清理。7 项 Node 协议、92 项定向 Vitest、5 项无头 Chromium、桌面与 Web 构建及契约检查通过。软件保持进行中，接续 YMODEM 批传、ZMODEM 双向与续传及自动接收。隔离原生工作台、适用平台、实机和发行分别验收。 [XMODEM 专项](./acceptance.md#xmodem-收发xfer-01) · [交付 PR #128](https://github.com/YanChao001/serial-workbench/pull/128)

XFER-10 的 Windows 切片通过签名 Node 任务验证同根租约、原始 `00 0A 0A FF`、其他根操作拒绝和显式重启。独立 Raw 读端核对 RX 和 TX 各 12 字节，持租父任务取消后可新发。隔离原生工作台、其他适用平台、实机和发行继续验收。 [文件协议独占专项](./acceptance.md#文件协议独占会话xfer-10) · [交付 PR #127](https://github.com/YanChao001/serial-workbench/pull/127)

PROTO-16 的多项式标定已完成 Windows 本地验收。整数和位字段共用精确解码、唯一反解、范围外标记、图表回指和自动化条件。无头工作台以 137 位物理值构造并读回 64 位最大无符号码。原生 Host 冷启动以固定 Node 26.13.0 装载字段包 0.5.0 与首方自动化 0.1.11，核对真实编解码。专用标定扩展的后续四目标交付见 M5。 [字段标定专项](./acceptance.md#字段标定proto-16) · [交付 PR #118](https://github.com/YanChao001/serial-workbench/pull/118)

PROTO-12、FUT-05 随 PR #224 合入 `main@0c463e9d`。候选 `44ae326d` 通过 Windows x64、Linux x64、macOS ARM64 和 macOS Intel 的软件验收。四目标分别核对签名市场安装、旧安装继续可用、原生保存与取消后的同窗回焦。Windows CH340 COM5 回环覆盖实际收发、实时推断、录制封存、配对浏览器原文回指和草案下载。正式目录身份、签发归档及公开 HTTPS 端点待取得。 [交付 PR #224](https://github.com/YanChao001/serial-workbench/pull/224) · [四目标门禁](https://github.com/YanChao001/serial-workbench/actions/runs/47573254668) · [协议学习专项](./acceptance.md#协议学习模式proto-12fut-05)

AUTO-04 的 Windows 切片随 #117 合入 `main@9c357018`。合并 PROTO-16 后重建首方自动化 0.1.12，并逐字节保留 `main@d4bcfd94` 的 0.1.11 签名包与描述。版本 3 凭据重绑当前接入 Windows 凭据管理器，其他适用平台的系统密钥提供端及验收仍待补齐。隔离桌面及测试对端具备后复验。 [交付 PR #117](https://github.com/YanChao001/serial-workbench/pull/117)

FUT-07 与 IO-15 的 Windows 切片复验签名目录、评分出处、安装和升级、取消下载及专用预处理。独立接收端验证 450 字节回环并恢复原始数据。公开发行身份、评分来源和正式 HTTPS 端点具备后复验公开目录，独立原生、其他适用平台和实机按专项接续。 [市场验收](./acceptance.md#宿主市场目录与归档fut-07) · [交付 PR #126](https://github.com/YanChao001/serial-workbench/pull/126)

DIAG-08 的 Windows 离线切片复验覆盖首方空配置启动、参考包安装、M3 双路金样、原文件撤权、VCD 双路位索引与公开实测采样。通过 3 项固定 Node 原生 Host、22 项 Node、2 项 Vitest 和 7 项无头 Chromium。真实桌面文件选择器、现场仪器、其他适用平台和发行仍待验。 [离线 UART 专项](./acceptance.md#离线-uart-波形包diag-08) · [交付 PR #123](https://github.com/YanChao001/serial-workbench/pull/123)

LOG-08 的只读回放控速、断点和单步随 #59 合入。Windows 从 `main@1dbb7d1b` 复验 39 项 Host、19 项面板单测和 10 项无头 Chromium，含真实 Host 的 Virtual Echo 录制与独立 Raw 回放。隔离原生文件选取、其他适用平台、实际串口源和发行仍待验。 [只读回放控制](./acceptance.md#只读回放控制)

UX-13 的 Windows 配对专项覆盖签名终端和图表加载期间切换语言。现行版本采用新语言，原签名 0.1.2 保持打开语言，四组均确认原读连接继续交付。隔离 Wry 就绪时序、其他适用平台和正式发行仍待验。 [视图语言切换](./acceptance.md#已打开视图的语言切换ux-13)

NET-09 的 Windows 实测覆盖实际网卡链路本地 IPv6 的双 Host 互换角色及监听恢复、IPv4 和 IPv6 四组回环，以及签名 TCP 和 RFC 2217 对端收发。原始候选、命令和收据见专项。跨机纯 IPv6、实际串口、其他适用平台和发行继续验收。 [IPv6 专项](./acceptance.md#ipv6-链路本地地址net-09)

### AUTO-04 接续点

2026-11-28 从 `feature/recorded-command-sequence` 接续 AUTO-04。文件回执在 `32f880f5` 修复，随后同步 `main@d4bcfd94` 并复验拆分上传、确切回执、Windows 凭据槽和多项式规则共用的首方包。逐项状态以账本为准。 [PR #117](https://github.com/YanChao001/serial-workbench/pull/117) · [需求账本](./feature-status.json)

- 同步后的 Windows 候选通过 2,935 项 Vitest、18 项无头 Chromium、36 项固定 Node 及 8 项 Host 随包检查。固定 Node 26.13.0 的签名 Host 对照撤权、源拒绝、768 字节分块写入和独立 Raw。签名文件专项连续三次通过。混合凭据序列核对六笔写入，其中凭据正文在 Raw 中保留脱敏区间。升级从 `main` 的 0.1.11 原归档出发，核对启用、停用和卸载分别保留。0.1.12 的归档 SHA-256 为 `6c4a2c94a49a5ae5a963249b891e3c9e6442fcb98cef74af2cf0079c5f780cd7`。 [系统密钥专项](./acceptance.md#系统密钥槽的录制和重绑)

- 已修复 Windows Rust 编译错误 `E0308` 和 `E0527`。加入自动化 0.1.10 前驱归档后，返回类型和缓存的数组长度均调整为 19。通过 `pnpm typecheck`、`pnpm exec tsc -p packages/plugin-sdk/tsconfig.fixture.json --noEmit`、`pnpm build` 和 `cargo build --locked -p serial-workbench --bin serial-workbench --no-default-features`，桌面程序已编译并链接。Host 首方归档与升级测试 8 项通过，序列与归档摘要的 Node 测试 23 项通过。
- Windows 的固定 Node 26.13.0 和首方自动化 0.1.11 专项复现旧候选的 `NODE_ACTION_FAILED`。隔离失败库核对到文件子任务已写入 768 字节，父任务停在查询该子任务的回执。修复后，Host 在文件来源未获授权时拒绝接纳，获准后报告 3 步完成。独立 Raw 从两页逐字节核对 `FE`、偏移 1 开始的三个 256 字节块、`FD`，传输回执记录 768 字节接纳和 0 字节未知。本机收据为 `.cache/recorded-command-sequence/windows-signed-sequence-paged-raw.log`。通过 14 项 Host 文件传输回归、23 项固定 Node 回归、2,918 项 Vitest 和 20 项无头 Chromium。430×620 的定向浏览器回归另核对选择替换文件只在显式运行时提交精确引用，原序列保持便携。 [长文件专项](./acceptance.md#长文件范围的录制和重绑)
- Windows 同源正式前端、固定 Node、Host、CLI、MCP 与真实配对 Chromium 复验通过。短 HEX 引用重放由独立 Raw 核对两笔写入，其中重新选择的文件是 `00 FF 3F 2B`。长文件在预览时零 TX，明确发送后从偏移 1 开始写入三个 256 字节块。生成的版本 2 序列保留槽名、偏移、长度和传输参数。收据和生成稿保留在 `.cache/recorded-command-sequence/windows-paired-e4d110e4c29445a0aab584ca5f8a9680/evidence-range-order/`。 [真实配对工作台](./acceptance.md#真实配对工作台专项)
- 签名文件回执的父任务归属及交付前撤权专项通过。源授权有效时，后一序列仍无法读取前一序列的文件子任务回执。持住已准备的本次回执，确认该文件子任务真实成功后撤销原文件读取授予。父序列以 `PERMISSION_DENIED` 停止，子操作水位仍为 1，尾部发送未获接纳。本机收据为 `.cache/recorded-command-sequence/windows-signed-sequence-scope.log`。共享回执交付另复验了工作区撤权与插件停用。
- 2026-11-29 的 Windows 配对验收重新导入下载的版本 2 序列，并编辑为两个文件槽。430×640 窄窗按 Enter 前没有上传或 TX，显式运行后一次封存上传承载两个槽。独立 Raw 核对 `FE`、偏移 1 的 768 字节、偏移 5 的 512 字节和 `FD`，共 7 笔确认写入。修复了配对文件传输接纳后、结算前查询偶发 `NOT_FOUND`。通过 2,920 项 Vitest、20 项无头 Chromium 和完整配对套件。桌面原生选择器、系统密钥、实物线路、其他平台与发行继续验收。 [长文件专项及本机收据](./acceptance.md#长文件范围的录制和重绑)
- 配对长文件实现保存在本地候选 `d1c0db599256009845036333043042d387939ac5`。系统密钥基础通过 Windows 合成凭据、Raw 区间和 31 项录制完整性回归。本机记录在 `.cache/recorded-command-sequence/windows-credential-foundation-6c3ada17be8b421a8fac1158dfb906ca/`。本地 `1db589cedfffe9e6d972bcb3e669941906af25d6` 接通本机确认的凭据发送。四项 Windows 测试核对真实本机 Control IPC、对端实际字节、未知写入范围、派发前撤权和同键重查。Raw 与操作数据库均省略样本正文。通过 3 项 Raw、16 项 Rust 契约、13 项前端回归、桌面编译检查与绑定复核。工作台凭据创建与绑定、录制和签名重放继续接线。 [系统密钥专项](./acceptance.md#系统密钥槽的录制和重绑) · [宽窄草稿](./ui-design.md#凭据发送与序列重绑auto-04sec-05)
- 2026-11-29 本地候选 `03c0f050` 接通工作台按名称创建、本机选择和显式确认凭据发送。共用 Windows 凭据提供端验证同名同值重试、同名异值拒绝和创建锁。真实 Host 用同一创建接口保存合成样本，经本机 Control IPC 确认，独立对端核对实际字节。通过 5 项 Windows 原生测试、23 项无头 Chromium、109 项 Vitest、桌面编译和契约生成复核。 [专项验收及收据](./acceptance.md#系统密钥槽的录制和重绑)
- 本地候选 `1bef0d7` 从连续的已确认写入录出版本 3 草稿。普通首帧和尾帧之间只保存凭据槽名和写入期限，导出省略本机名称和样本正文。114 项定向 Vitest 与 17 项无头 Chromium 通过，另复验 3 项凭据界面用例。 [系统密钥专项](./acceptance.md#系统密钥槽的录制和重绑)
- 首方自动化 0.1.12 接通本机重绑、独立确认和同键重查。18 项无头 Chromium 和 114 项定向 Vitest 通过，覆盖缺失绑定零写入、确认焦点及接纳回执丢失。固定 Node 和归档核对共 24 项通过。Host 接纳前检查全部槽位，子请求由 Host 固定对应会话修订，避免事务租约推进修订后沿用旧值。真实 Windows Control IPC 核对第二槽缺失时零写入，独立模拟对端核对首帧、替换凭据帧、尾帧和同键重查。8 项首方归档测试及签名脚本和长文件序列专项通过。SEC-05 软件记为进行中。隔离桌面、物理对端、其他适用平台和发行继续验收。 [系统密钥专项](./acceptance.md#系统密钥槽的录制和重绑) · [需求账本](./feature-status.json)
- 产品候选 `6a81d4f4` 的同源 Host、CLI、MCP 和生产前端通过完整真实配对 Chromium。版本 2 重绑仍以一次上传按范围形成七笔 TX。版本 3 可在浏览器预览，独立 Raw 核对零写入，浏览器未增加交接帧。Host 正常退出。 [系统密钥专项及收据](./acceptance.md#系统密钥槽的录制和重绑)
- Windows 签名凭据序列追加取消和撤权复验。模拟后端暂缓凭据子写入回执，确认父序列待写入真实结算后分别取消或中断。原凭据写入保留确认范围，尾帧无接纳，事务租约到期。同键找回原终态，旧修订新请求拒绝。SQLite 和 WAL 脱敏检查、4 项本机凭据回归及 Host Clippy 通过。 [系统密钥专项及收据](./acceptance.md#系统密钥槽的录制和重绑)
- Windows 专项追加签名凭据序列的 `.swbr` 录制。普通客户端通过真实 IPC 开始和封存录制，容器核对 5 条记录、两笔普通 TX 及 `[1, 9)` 脱敏区间，扫描确认目录文件省略合成凭据字节、Base64 和本机名称。隔离原生桌面、实际对端、诊断导出及其他适用平台继续验收。 [系统密钥专项及收据](./acceptance.md#系统密钥槽的录制和重绑)
- Windows 签名凭据序列通过会话换代复验。真实 IPC 关闭并重开同一模拟原生端口，旧确认返回 `EPOCH_MISMATCH`，独立对端写入数和新代次 Raw 游标均保持原值。取得新的代次、修订和游标后重新确认，模拟对端精确收到三帧。 [系统密钥专项及收据](./acceptance.md#系统密钥槽的录制和重绑)
- Windows 无头诊断导出复现并修复分组 HEX 凭据的部分遮蔽。10 项原生诊断和共享脱敏测试与 7 项诊断页 Vitest 通过。导出与预览字节一致，源日志和相邻状态字段保留。隔离原生桌面、物理对端、其他适用平台和发行验收仍需当前候选收据。 [诊断专项及收据](./acceptance.md#桌面诊断包diag-06)
- Windows 候选 `7b4c01f` 通过前端生产构建、桌面程序开发构建及 Host 和桌面 Clippy。候选提交和可执行文件 SHA-256 记录在 `.cache/recorded-command-sequence/windows-diagnostics-credential-desktop-build.log`。真实桌面专项需要隔离环境或安排前台时段。本机可见 `COM5`，实机发送需先确认已接线的测试对端。 [桌面边界](./testing.md#桌面边界) · [系统密钥专项](./acceptance.md#系统密钥槽的录制和重绑)
- 版本 3 混合序列通过 Windows 本机回归。11 项录制 Vitest 和 18 项无头 Chromium 核对文件与凭据一起录制、重绑、导出和同键重查。固定 Node 签名 Host 在文件授权前零写入，授权后模拟原生对端收到首帧、凭据帧、偏移 1 开始的三个文件块和尾帧。Raw 保留五笔普通 TX 与一个凭据脱敏区间，文件回执确认 768 字节接纳。隔离原生桌面和已接线对端仍待实测。 [混合序列专项及收据](./acceptance.md#系统密钥槽的录制和重绑)
- `7588698d` 保留首次混合序列证据。隔离桌面、可用测试对端、其他适用平台与发行按 PR #117 的集成候选接续。
- `7fe53f51` 记录连接响应早期本机复验。后续集成候选见下节，主线交付见 [PR #122](https://github.com/YanChao001/serial-workbench/pull/122)。

### 连接与工作台响应性

2026-11-28 的 Windows 响应性代码候选为 `f137788c68672d8c098bd39cc7dce44a4a1d09af`。首轮 `3ce31a0e` 压缩操作历史查询的扫描范围，连接期间让后台历史读取让路，并合并普通历史详情的界面更新。

- Windows 实测 COM5，采用独立 Host 配置和 9600 8N1，打开及关闭三次。原版耗时 160、150、109 毫秒，候选耗时 148、120、138 毫秒。测试只打开和关闭端口。正常工作区数据库的 2,227 条历史记录只读对照中，查询结果一致，中位耗时从 96.56 降至 3.17 毫秒。通过 206 项定向 Vitest、21 项无头 Chromium、2 项存储摘要和 2 项桌面连接阶段回归。 [实机复测命令](./testing.md#rust-与生成)
- COM5 首轮试用的 9 笔桌面连接回执为 165–545 毫秒。实际断开操作从 Host 接纳到终态为 35–244 毫秒。两组数据覆盖后端处理，鼠标到实窗呈现单独测量。本机 `.cache/connection-test-receipts/` 保留实机采样、只读历史查询对照和脱敏分段日志。
- 第二轮给连接、断开和发送三个按钮即时的按下和进行中反馈，关闭后直接应用经核验的会话终态。308 项定向 Vitest、6 项无头 Chromium、类型检查和桌面前端构建通过。控制 Host 回复的无头测量中，连接、发送、断开在第一个采样动画帧显示反馈，分别为 18.7、6.9、14.2 毫秒。本机回执为 `.cache/connection-test-receipts/first-button-feedback.json`。
- 最终代码候选保持 `closing` 投影期间的断开反馈，在切换端口后避免显示旧目标的关闭错误，并让新授权快照中断普通历史读取的连接等待。Windows 通过 2,922 项 Vitest、14 项无头 Chromium 和 2 项 Host 历史摘要回归。连接、发送、断开均在第一帧显示忙碌反馈，本轮分别为 28.9、6.7、13.3 毫秒。宽窗 1240×760 与收纳侧栏 840×600 的截图已核对。90 帧采样中两条主导航间距均为 2 CSS 像素，图标横向位置保持稳定。新回执和画面在 `.cache/connection-test-receipts/delivery-final-ui/`。 [无头响应测试](../e2e/browser/responsiveness.spec.ts) · [侧栏测试](../e2e/browser/ui-review-regressions.spec.ts)
- 原生实窗、其他适用平台、独立实机及发行场景按对应专项继续验收。

### NET-08 接续点

早期 Windows 切片使用固定 Node、签名 Host 和无头 Chromium，复验 WSS 指纹、专用 CA、系统身份双向认证与换证。原生工作台的后续验收见本节。 [TLS 专项](./acceptance.md#wss-服务器证书指纹net-08) · [交付 PR #125](https://github.com/YanChao001/serial-workbench/pull/125)

首方 WebSocket 0.1.1 接通 WSS 客户端叶证书指纹校验和双指纹轮换。固定 Node 回环对端核对信任链、主机名和指纹均须通过，删除旧指纹后拒绝旧证书。14 项固定 Node、11 项无头 Chromium、8 项首方归档与升级测试通过。签名 Windows Host 在带指纹的明文请求中核对对端零连接，并复验原有双角色收发。 [WSS 指纹专项及收据](./acceptance.md#wss-服务器证书指纹net-08) · [需求账本](./feature-status.json)

首方 WebSocket 0.1.2 接通专用 CA 导入。Windows 签名 Host 从授权的带修订文件引用读取信任根，独立 TLS 对端核对发送 `00 FF`，Host Raw 核对文本回传。默认信任拒绝该对端。未授权、撤权和源文件变化均核对对端零新增连接。固定 Node、CA 解析、归档升级及原生绑定复核通过。客户端证书、系统私钥和双向认证继续结合 SEC-05 实现。 [专用 CA 验收及收据](./acceptance.md#专用-ca-证书导入net-08)

本机 Windows 工作台接通系统客户端证书指纹。Control 发放绑定客户端、业务 actor、设备、请求和完整打开参数的一次性授权。隔离回环已验证 ECDSA P-256、P-384 和 RSA-PSS 的 TLS 1.3 签名，以及实际 WSS 文本、二进制、空消息、分片和关闭。错误服务端指纹或缺少客户端挑战时未升级 WebSocket。签名 Host 的正向 IPC 专项已覆盖 Raw 收发、同一端点的证书轮换、两个隔离 Host 的公开配置重建及正式录制导出。误填私钥及类型错误在接纳前被拒绝，复验时未留下操作或 SQLite 标记。NET-08 与 SEC-05 的软件状态均为进行中。当时的签名 Host 回归使用临时证书库。后续四目标回环的证据见本节末尾。 [Windows 系统客户端身份验收](./acceptance.md#windows-系统客户端身份net-08sec-05)

macOS 工作台接通当前用户文件型钥匙串中的客户端身份，经同一 Host WSS 连接和一次性授权执行。先完成 Apple arm64 局部类型检查，本轮用 Zig 提供 Darwin C 头文件后通过该目标的 Host 全 target 交叉 Clippy。后续两种 macOS 架构均有隔离钥匙串握手收据。原生工作台端到端和发行候选继续验收。 [macOS 系统客户端身份验收](./acceptance.md#macos-系统客户端身份net-08sec-05)

Linux 工作台接通系统 p11-kit 提供方。令牌签名复用 WSS 一次性授权，需认证的令牌可用硬件认证或当前用户 Secret Service 中的 PIN。Windows 上使用 Zig 0.15.2 完成 Linux x86_64 Host 全 target 交叉 Clippy，14 项无头 Chromium 通过。Linux 和 macOS 新增同一实际系统身份的回环用例。后续四目标隔离身份获得实际握手证据。物理令牌、独立跨机重建、原生诊断导出和正式发行继续验收。 [Linux 系统客户端身份验收](./acceptance.md#linux-系统客户端身份net-08sec-05)

Windows 共用原生回环现可用个人证书库中已安装的三个合成客户端身份运行。安装身份的正向试验随后在独立的 Windows x64 托管环境通过。无头桌面诊断复现了 PIN、PFX 和私钥字段残留，修复后复验日志读取、脱敏和原子保存，公开 SHA-256 指纹继续可用于排错。真实窗口保存与实际跨机重建仍待验。 [Windows 身份回环](./acceptance.md#windows-系统客户端身份net-08sec-05) · [诊断包验收](./acceptance.md#桌面诊断包diag-06)

四个目标使用各自系统提供方通过 NET-08 的客户端身份回环。候选 `c319a9f0` 与 `main@73cfa9c8` 的提交树一致。Windows CNG、Linux p11-kit 软件令牌和两种 macOS 钥匙串核对三个算法、WSS 收发与关闭，以及错误指纹和缺少客户端证书挑战时零签名。证据同时支持 SEC-05 的系统私钥引用。接续原生工作台的证书选源、握手、轮换和诊断导出，物理令牌、独立跨机与正式发行按各自条件取证。 [交付 PR #210](https://github.com/YanChao001/serial-workbench/pull/210) · [四目标门禁](https://github.com/YanChao001/serial-workbench/actions/runs/47314886261/attempts/2) · [系统身份收据](./acceptance.md#系统身份回环net-08sec-05)

NET-08 在 `main@77387d30` 通过软件验收。Windows x64、Ubuntu x64 与两种 macOS 架构各自完成系统证书双向认证、原生 CA 导入、指纹轮换和诊断导出。物理令牌、独立跨机及正式签名安装继续取证。SEC-05 的通用系统凭据与跨机重绑另按自身范围验收。 [交付 PR #212](https://github.com/YanChao001/serial-workbench/pull/212) · [四目标门禁](https://github.com/YanChao001/serial-workbench/actions/runs/47403033824/attempts/2) · [原生 WSS 专项](./acceptance.md#工作台原生-wss-证书与诊断net-08)

SEC-05 在 `main@e9a68bc4` 通过软件验收。Windows 凭据管理器、Linux Secret Service 与两种 macOS 架构的钥匙串均通过本机 Control 和签名序列验收。系统私钥只通过引用访问，导出的录制与诊断保留必要的公开信息。Windows 本机的两个隔离 Host 验证导入公开配置后须在目标侧重建凭据。通用凭据实窗、独立接线对端、跨物理机和正式签名安装继续按专项取证。 [交付 PR #214](https://github.com/YanChao001/serial-workbench/pull/214) · [四目标门禁](https://github.com/YanChao001/serial-workbench/actions/runs/47463336513/attempts/2) · [凭据专项](./acceptance.md#系统密钥槽的录制和重绑)

### FUT-07 接续点

FUT-07 在 `main@75e9c678` 通过四目标软件验收。Host 覆盖独立签发、目录校验、隔离 HTTPS 和静态发布整理。四个原生桌面通过来源认可、签名安装及升级。正式市场仍需公开目录身份、正式签发、实际评分出处和 HTTPS 端点。使用市场分发的 IO-15 软件验收见下文。 [交付 PR #216](https://github.com/YanChao001/serial-workbench/pull/216) · [四目标 CI](https://github.com/YanChao001/serial-workbench/actions/runs/47499400721) · [市场验收](./acceptance.md#宿主市场目录与归档fut-07)

`feature/host-plugin-marketplace` 从 `main@1dbb7d1b` 接入 Host 对 v1 市场目录的签名、有效期、持久检查点及兼容搜索。初次五项 Windows Host 集成测试验证独立签发互通、重启后拒绝回退、选中归档与清单绑定，以及既有安装器的相容升级和扩权处理。独立市场固定 Node 的五项测试通过。首次 Host 单测二进制编译遇 LLVM 内存不足，专项切到集成测试入口后通过。 [市场架构](./architecture.md#宿主插件市场fut-07) · [本机验收](./acceptance.md#宿主市场目录与归档fut-07)

本分支随后接入 profile 的 HTTPS 目录来源、本机用户控制查询及 CLI `market search`。Windows 七项市场集成测试和一项隔离 HTTPS 用例通过，复核签名、分页快照、IPC 权限和传输限额，日志在 `.cache/host-marketplace/https/`。随后接入 HTTPS 归档下载与 CLI `market install` 和 `market cancel`。Windows 九项市场集成测试通过，其中两项走隔离 HTTPS，核对首次安装、同源相容升级、请求重试、过期选择和下载中止。 [来源配置](./development.md#宿主市场来源)

桌面「插件」页已接入搜索、评分讨论、版本选择及安装。Windows 的 10 项无头插件页用例覆盖宽窗英文、窄窗中文、来源精确匹配、安装回执和取消终态。真实 HTTPS 和 IPC 的安装、升级及撤权证据见上一段。正式目录、独立原生桌面和其他适用平台继续验收。 [工作台草稿](./ui-design.md#插件市场草稿fut-07) · [验收日志](./acceptance.md#宿主市场目录与归档fut-07)

FUT-07 增加离线发布整理。Windows 8 项测试验证从签发材料生成静态 HTTPS 候选、所有版本逐包核验、前版防回滚和失败目录清理。独立 Node 工具为已验收的 IO-15 ZIP 签发两期目录，整理后的第二期可独立检索。实际 Host 经隔离 HTTPS 从整理产物安装同一 ZIP，并复验 IO-15 的零 TX 条件和 450 字节回环。正式发行身份、端点和评分继续按市场专项验收。 [发布整理](./development.md#整理市场发布候选) · [验收](./acceptance.md#宿主市场目录与归档fut-07)

Host wire 生成与 `contracts:check` 通过。默认 `pnpm bindings:generate` 在 Windows 链接阶段报 `LNK1102`。加 `--config profile.dev.package.serial-workbench.debug=0 --config profile.dev.package.serial-workbench.codegen-units=64` 运行同一 `export-bindings` 后，两次独立导出及格式化结果一致。日志在同一证据目录的 `windows-bindings-*-no-debug.log`。

### IO-15 发送前预处理

IO-15 在 `main@8eda2cb4` 通过四目标软件验收。候选 `955b08fb` 的 Host 核对签名包和写入权限。四个隔离原生桌面验证市场授权、安装、启用、失败零 TX，以及预览与唯一一笔 450 字节 TX、完整 RX 一致。独立接收端核验认证标签并恢复 `00 41 FF`。Windows CH340 COM5 在 115200 8N1、无流控下通过物理短接回环。独立物理串口对端、正式目录及签名安装继续验收。 [交付 PR #218](https://github.com/YanChao001/serial-workbench/pull/218) · [四目标 CI](https://github.com/YanChao001/serial-workbench/actions/runs/47512698986) · [Windows x64](https://github.com/YanChao001/serial-workbench/actions/runs/47512698986/artifacts/15931033994) · [Ubuntu x64](https://github.com/YanChao001/serial-workbench/actions/runs/47512698986/artifacts/15931328204) · [macOS ARM64](https://github.com/YanChao001/serial-workbench/actions/runs/47512698986/artifacts/15930974212) · [macOS Intel](https://github.com/YanChao001/serial-workbench/actions/runs/47512698986/artifacts/15930834763) · [预处理专项](./acceptance.md#发送前预处理io-15)

### 本轮交付与验收

- XFER-07 的 esptool 5.7.0 Windows x64 首版提供独立签名参考包和 Host 单文件烧录配方。代码候选 `7c4adbec` 通过官方离线版本与帮助探测、模拟进度和回执、AUTO-18 端口交还回归及契约检查。工作台入口、实机、公开市场、其他适用平台与剩余四种工具继续待验。 [交付 PR #144](https://github.com/YanChao001/serial-workbench/pull/144) · [专项验收](./acceptance.md#windows-esptool-单固件烧录xfer-07)

- AUTO-04 工作分支候选 `0509d236` 已将明确确认的发送历史重发和桌面、配对浏览器的文件传输提交接入录制。通过 16 项无头 Chromium 和 21 项 Vitest，覆盖关传输工具后等待原操作封卷、生成保留范围和时序参数的版本 2 草稿，以及浏览器交接保留会话修订。该分支的 14 项真实 Host 文件传输回归核对偏移 1 的 768 字节范围分三块写入，及其他发送预留打断 TX 连续性的判定。文件重绑、签名执行器、系统密钥引用与真实配对、隔离原生、实机和适用平台验收仍待补齐。 [草稿 PR #117](https://github.com/YanChao001/serial-workbench/pull/117) · [长文件专项](./acceptance.md#长文件范围的录制和重绑)

- AUTO-03 的 M4 本机 JS/TS 调试交付断点、暂停位置、单步、调用栈及有界变量预览。Windows 产品候选 `541afd74` 通过 22 项 Node、17 项 Host 连接回归、真实签名 Host 专项、7 项无头 Chromium 和 2,917 项 Vitest。真实 Host 核对 TS 第 3 行到第 4 行单步、暂停时独立 Raw 读取、旧暂停版本和其他业务身份拒绝。取消和撤权后 worker 存活数均为 0，排队快照失效，Raw 仅有原普通脚本的 `00 FF`。Node 专项核对暂停期间相邻任务与插件管理。工作台回归覆盖英文宽窗、中文窄窗、继续等待、键盘焦点和撤权晚结果。调试隔离可用 Virtual Echo 验证，实机收发归 AUTO-01。隔离原生桌面、其他适用平台、M5 外部语言和正式发行待验。 [交付 PR #116](https://github.com/YanChao001/serial-workbench/pull/116) · [调试专项](./acceptance.md#用户脚本调试auto-03)

- AUTO-02 的脚本编辑器复用 AUTO-01 的显式确认与任务输出。Windows 候选 `4ef0f10` 的 5 项无头 Chromium 核对宽窄窗、语法和调用高亮、JS/TS 切换保留源码、SDK 补全及接收者边界、片段选区和撤销、错误行定位、中文补全与组合态 Esc，以及原有确认和停止。2,917 项前端测试、12 项产物许可检查通过。脚本编辑使用 Virtual Echo 关联任务即可验收，物理串口归 AUTO-01。隔离原生桌面、其他适用平台和正式发行仍待验。 [交付 PR #115](https://github.com/YanChao001/serial-workbench/pull/115) · [编辑器专项](./acceptance.md#脚本编辑器auto-02)

- AUTO-01 的 M4 JS/TS 本机脚本入口复用签名自动化 0.1.9 和固定 Node 26.13.0。Windows 候选 `3ca8dd0` 的签名 Host 校验普通调用拒绝、源码和修订冲突、同键重放与持久化摘要。实际 TypeScript 经 Virtual Echo 收发 `00 FF`，独立 Raw 核对仅一笔同操作 ID 的 TX。长延时任务取消和撤权后 worker 存活数均为 0，共享会话的第二客户端可读 Raw，脚本结果正文拒读。4 项无头用例通过，覆盖脚本工具宽窄窗、重开后停止活跃任务及相邻环回回归。软件状态保持进行中，复验隔离原生桌面、其他适用平台及 M5 Lua/Python，实机和正式发行按各自范围登记。 [交付 PR #114](https://github.com/YanChao001/serial-workbench/pull/114) · [脚本专项](./acceptance.md#用户脚本运行auto-01)

- Windows 候选 `ad768963` 通过 DISP-15 与 PERF-06 共用的百万条联合验收。配对 Chromium 确认实时末条、归档首段／中段／尾页、反向翻页和原始字节定位。连续滚动与独立 Raw 搜索期间，后续录制的同步水位从 214 增至 247，Raw 命中第 250,000 条。独立 Node 逐卷核对 1,000,000 条归档与 7,616 条后续录制的索引、原始字节范围和 SHA-256。1,016 次滚动到可见的 p95 为 112.465 ms，深处查找到第 999,991 条用时 189.680 s。报告同时保留进程 RSS、队列峰值和全量样本数。两项软件状态保持进行中，继续补齐其他适用平台，实机及正式发行按各自范围登记。 [验收 PR #113](https://github.com/YanChao001/serial-workbench/pull/113) · [专项验收](./acceptance.md#大缓冲渲染与百万行基准disp-15perf-06)

- Windows 候选 `fe208d4` 为归档搜索复用卷内顺序读缓冲，并在页提交前核对已读卷。1,024 条配对 Chromium 试跑中，独立 Raw 查找第 256 条和连续滚动期间，后续录制的同步水位从 137 增至 179。独立 Node 核对 1,024 条归档与 512 条后续录制的索引和原始字节摘要。较早的量级运行在约 779 秒时同步 42,042 条，停止于封卷前以换用加强后的门禁。 [交付 PR #112](https://github.com/YanChao001/serial-workbench/pull/112) · [专项验收](./acceptance.md#大缓冲渲染与百万行基准disp-15perf-06)

- 回放按归档序号前后翻页及定位搜索命中，沿用录制源授权和原始字节范围。Windows 产品候选 `1edbb36` 通过英文宽窗和中文窄窗的 Chromium 归档验收。相同 Host 源码的原生测试读回 1,000,000 条录制的尾条与前 100 条，单次耗时分别为 3.881 ms 和 230.754 ms。尾条原始范围为 `[2999997, 3000000)`，播放游标仍在第 1 条。 [交付 PR #111](https://github.com/YanChao001/serial-workbench/pull/111) · [专项验收](./acceptance.md#大缓冲渲染与百万行基准disp-15perf-06)

- 0.4 原始录制采用分卷索引，每次检查点只追加本卷新增位置。Windows 候选 `b485115` 通过 31 项 Host 单测、70 项定向集成及 19 项独立 Node 校验。Rust 生成的样本独立核对 3 卷、8 条记录和 2 份回执。覆盖已提交前缀的断写恢复、额外未登记的卷、临界容量拒绝前的源指纹和 0.2 原格式续写。同源原生用例实测 1,000,000 条，分成 8 卷，位置索引 12,000,056 字节，打开后精确定位与读回末条用时 3.509 ms。 [交付 PR #110](https://github.com/YanChao001/serial-workbench/pull/110) · [专项验收](./acceptance.md#大缓冲渲染与百万行基准disp-15perf-06)

- DISP-15 与 PERF-06 的接收区前置交付按视口挂载留存记录，并保留焦点、HEX 原始选区、长记录手动页及历史读点。Windows 产品候选 `635a466` 通过 28 项无头 Chromium 和 2,905 项 Vitest。无头夹具的 600 条 RX 在尾部挂载 72 行，基线挂载 600 行。已验证追加、回到实时、整条裁剪后仍留存的选区和查找。 [交付 PR #109](https://github.com/YanChao001/serial-workbench/pull/109) · [专项验收](./acceptance.md#大缓冲渲染与百万行基准disp-15perf-06)

- UX-08 让接收区复制、发送预览、书签和分屏沿用留存选区首字节的原始事件。Windows 候选 `a3d090a` 通过 15 项无头 Chromium、2,904 项 Vitest 和带固定 Node 的隔离配对工作台。真实配对复制跨两个 RX 事件的 `3C 26 3E 22`，预览指向事件 9，未确认零 TX。确认发送另由独立 Raw 读回 `3C 26`，发送草稿保持原文。模拟合并行内的第二事件、只读权限、撤权与焦点恢复也有定向回归。原生 WebView、系统剪贴板、实物串口及正式发行验收待补。 [交付 PR #108](https://github.com/YanChao001/serial-workbench/pull/108) · [专项验收](./acceptance.md#接收区右键操作ux-08)

- UX-09 在会话模板中提供 Arduino 采样、AT 查询和 Modbus RTU 读寄存器的线路、请求、对照应答与独立回环模拟脚本。Windows 候选 `4a396f9` 的 4 项 Node、4 项无头 Chromium、2,903 项 Vitest、桌面构建与 Rust 绑定检查通过。三个对端实测拆分请求、错报文及重连。已核 Chromium 下载与随包资源字节一致，隔离 Host 签名 TCP 客户端、侦听及真实配对工作台的 Raw 收发和录制回归通过。独立原生保存、三例与真实配对下载和工作台 TCP 的组合、实物串口及正式离线安装待验。 [交付 PR #107](https://github.com/YanChao001/serial-workbench/pull/107) · [专项验收](./acceptance.md#示例工程ux-09)

- UX-07 可在通知规则上开启托盘提醒。规则命中后，原生入口按武装窗口、文档代次和当前后台状态发起一次系统通知和铃声请求。Windows 候选 `7cfbf24` 通过桌面前端构建、Rust 绑定检查、2,903 项 Vitest、25 项 Node 与 14 项无头 Chromium。覆盖面板关闭后命中、接纳回执晚到、提醒去重，以及通知接口挂起时仍可查看 Host 终态和再次武装。独立原生桌面的通知权限、托盘隐藏、系统投递与响铃，以及正式签名安装待验。 [交付 PR #106](https://github.com/YanChao001/serial-workbench/pull/106) · [专项验收](./acceptance.md#通知与托盘ux-07)

- DISP-18 在协议分帧中根据 Host 验证过的固定帧起点，实时显示最新完整帧的值、单位与质量，并可定位精确的 HEX 原字节。Windows 候选 `83810f8` 通过 31 项 Node、2,903 项 Vitest 和 17 项无头 Chromium。覆盖前置噪声、帧头和帧尾、转义、静默、校验失败、标定表外、读者缺口后的停止与重新对准。Modbus 从目标行进入同一确认流程，测试核对确认前零发送，以及与写事务匹配的成功应答和设备异常。独立原生窗口、其他适用平台、实物 Modbus 对端及正式签名安装待验。 [交付 PR #105](https://github.com/YanChao001/serial-workbench/pull/105) · [专项验收](./acceptance.md#结构化表格disp-18)

- CONN-10 在串口参数中配置打开前等待、DTR/RTS、延时、唤醒及就绪步骤。Windows 产品候选 `487f9ea` 使用实际首方签名包和 Virtual Echo 验证成功时写入 `01 02 03` 后执行尾步 `04`。就绪超时及取消时没有尾步，端口已打开时零新增写入。打开前取消无子操作，唤醒后取消保留本次已接纳发送的终态并核对发起者与会话内容权限。27 项 Node、13 项无头 Chromium 和 205 项组件回归通过。首方包升级与查看会话按原设备、启停决定和精确会话代次取证。独立原生窗口、其他适用平台、实物线路及正式签名安装待验。 [交付 PR #104](https://github.com/YanChao001/serial-workbench/pull/104) · [专项验收](./acceptance.md#连接时序编排conn-10)

- LOG-14 仅按明确确认的预览发送固定录制中已接纳的 TX。Windows 产品候选 `8547ed5` 在隔离 Host 验证预览、失效摘要、录制变化和目标代次不匹配时均零写入，实际一次写入 `01 02 03`，限速停止保留已接纳的前缀。设备邮箱中的慢源复核不阻塞队列状态，发现源变化以零接纳、零未知结算。通过 74 项录制、回放及传输 Host 回归、21 项来源范围与设备队列测试、26 项组件回归和 14 项无头 Chromium，任务关闭重开仍可找回原回执。其他适用平台、独立原生窗口、物理对端和正式签名安装待验。 [交付 PR #103](https://github.com/YanChao001/serial-workbench/pull/103) · [专项验收](./acceptance.md#发送式回放保护log-14)

- LOG-09 从工作区独立打开录制模拟。Windows 产品候选 `15ea1e6` 的真实 IPC 用两轮 Virtual Echo 录制核对分段匹配、失败位置、重复提交、回执范围以及原设备 Raw 游标不变。通过 4 项匹配与取消边界测试、54 项录制与回放 Host 回归和 12 项无头 Chromium。源内容撤权后，原所有者仍可关闭并查询清理回执。其他适用平台、独立原生窗口、物理对端和正式签名安装待验。 [交付 PR #101](https://github.com/YanChao001/serial-workbench/pull/101) · [专项验收](./acceptance.md#录制交互模拟log-09)

- SESS-02 从一次打开恢复视图、侧栏和发送区尺寸，并分别确认设备连接与固定签名脚本。Windows 产品候选 `4ef8040` 通过来源和调用者撤权、工作区并发修订以及幂等回执的真实签名 Host 专项、99 项工作台组件回归和 11 项无头 Chromium。共享文档复验 36 项通过，较早候选 `a8b6f7a` 的 2,896 项前端回归通过。当前软件等待独立 Windows 原生桌面和其他适用平台，实体串口和正式安装分别取证。 [交付 PR #100](https://github.com/YanChao001/serial-workbench/pull/100) · [专项验收](./acceptance.md#工作区打开与恢复sess-02)

- CONN-06 增加单文件配置包。从工作区预览线路与显示配置、所选命令、签名依赖和凭据引用，再明确确认导入或保存文件。Windows 定向真实 IPC 核对两个修订各自冲突时整体回滚、保留已有命令和录制引用、重查原操作回执及再次导出的凭据引用。签名依赖实测覆盖已批准的未签名包、可信签名和撤销来源。工作台无头 Chromium 核对预览前无写入、冲突后原文件重试和宽窄窗。软件继续等待其他平台、独立原生文件对话框及系统凭据绑定验收，配置包的线路参数持久化无需物理对端。 [交付 PR #99](https://github.com/YanChao001/serial-workbench/pull/99) · [专项验收](./acceptance.md#会话配置包conn-06)

- IO-18 交付候选 `acab79f` 在 Windows 本机通过 10 项文件传输组件测试、14 项无头 Chromium 用例及 3 项桌面票据单测。真实配对 Chromium 与隔离 Host 确认选区偏移 1、长度 2，独立 Raw 核对 `FE 23`，命令槽保存重开为 `09 FF 00 41`。历史候选 `3dfdc24` 的 Windows、两种 macOS 及 X11 四份原生收据均复现选区回显和命令槽收据。X11 完整作业在后续主题与焦点用例失败。账本保持软件待补齐，当前产品树的原生复验、物理串口和发行按专项取证。 [交付 PR #98](https://github.com/YanChao001/serial-workbench/pull/98) · [历史原生收据](https://github.com/YanChao001/serial-workbench/actions/runs/45946239044) · [专项验收](./acceptance.md#文件拖放发送io-18)
- IO-18 在 `main@8e7ed1a1` 通过软件验收。与主线产品及测试源相同的 `955b08fb` 通过四目标完整 CI，四份隔离原生桌面收据核对系统文件拖放、准确选区和唯一写入，以及命令槽保存重开且零写入。主线另有 14 项无头 Chromium 与 1 项真实配对浏览器本机复验。独立物理串口对端及正式安装继续验收。 [四目标 CI](https://github.com/YanChao001/serial-workbench/actions/runs/47512698986) · [专项验收与收据](./acceptance.md#文件拖放发送io-18)

- IO-18 在 `main@383bf53` 复验文件交接与命令槽。5 项无头用例覆盖预览、确认、边界尺寸与迟到读取。隔离 Host 的真实配对浏览器核对选区偏移 1、长度 2 的 `FE 23` 写入，命令槽保存并重开仍为 `09 FF 00 41`。2 项桌面库单测核对票据按窗口、文档及 Host 代次归属，以及一次性和失效规则。系统文件拖入原生窗口的命中、预览和确认继续等待独立桌面场景，软件验收待补齐。 [文件拖放专项](./acceptance.md#文件拖放发送io-18)

- IO-18 的本地候选补齐桌面十六进制样本，复用现有文件引用与 Host 读取权限。12 项组件测试和 2 项无头浏览器回归通过，覆盖 16 字节上限、精确偏移、迟到样本、420×540 窄窗和点击后才提交。已接入隔离 X11 测试，待实跑系统文件拖入源字段和命令正文，采集确认前静默、确认后回显及命令保存重开的收据。真实桌面、物理对端和发行结果按各自证据登记。 [桌面草稿](./ui-design.md#桌面文件拖放发送草稿) · [文件拖放专项](./acceptance.md#文件拖放发送io-18)

- 候选 `78c0c38` 在隔离 X11 实际拖入文件。偏移 1、长度 2 的样本为 `FE 23`，确认前 Raw 无写入，确认后一次接纳并精确回显。作业随后因弹窗关闭控件的测试定位失败，命令槽没有执行。下一批修正定位，统一高缩放落点单位，采用 Wry 0.57.1 处理 macOS 逐项文件 URL，并用同一原生预检覆盖其余桌面目标。 [X11 作业](https://github.com/YanChao001/serial-workbench/actions/runs/45943296148/job/140322208274) · [预览截图和失败现场](https://github.com/YanChao001/serial-workbench/actions/runs/45943296148/artifacts/15174350372)

- 候选 `e5be906` 的 X11（设备像素比 2）与 macOS arm64/x64 原生收据都确认样本 `FE 23`、一次接纳和同字节回显。命令槽步骤在列表初始化时找不到新建编辑器。夹具改为等待新建动作可用，并在关闭前等待 Host 保存后回读到的命令。同一候选的真实配对 Chromium 通过文件交接，命令保存后重开为 `09 FF 00 41`，收据和宽窄截图位于本机 `.cache/io18/e5be906-paired-browser/`。文件引用的 14 项桌面库测试通过，覆盖引用归属、撤权和不重新授权。 [原生预检](https://github.com/YanChao001/serial-workbench/actions/runs/45944353067) · [X11 收据](https://github.com/YanChao001/serial-workbench/actions/runs/45944353067/artifacts/15174056960) · [macOS arm64 收据](https://github.com/YanChao001/serial-workbench/actions/runs/45944353067/artifacts/15174133513) · [macOS x64 收据](https://github.com/YanChao001/serial-workbench/actions/runs/45944353067/artifacts/15174468748)

- 同一候选的 Windows 系统拖放已进入源文件初始样本。修改偏移时原范围暂时无效，输出节点被移除，测试继续读取旧节点得到 `null`。夹具改为重新查找渲染的范围与样本。无头回归覆盖无效期间移除旧范围和样本，以及合法范围重新显示。Windows 的确认发送和命令槽原生收据待复验。 [Windows 作业](https://github.com/YanChao001/serial-workbench/actions/runs/45944353067/job/140325537497) · [失败现场](https://github.com/YanChao001/serial-workbench/actions/runs/45944353067/artifacts/15174900233)

- IO-17 软件验收通过。4 项单元测试和 1 项无头浏览器回归通过。同源 Host、CLI、MCP 与工作台在固定 Node 和无头 Chromium 实际配对。TCP 未接入时 Virtual Echo 回显 `00 A5 FF 0A`，TCP 零接纳、零未确认。接入后两路各确认 `00 FF 0D 0A 80`。独立 CLI 持有 TCP 事务租约时，Virtual Echo 先完成 `43 00 54`，TCP 路接纳意图后由工作台单独停止，原始及公开查询回执均为零接纳、零未确认。重开查看保持「已停止」和原操作 ID；释放租约后对端仍未收到被停止的帧。双物理对端和正式签名安装待验。 [多端口广播专项](./acceptance.md#多端口广播io-17)

- IO-16 软件验收通过。59 项本地脚本和 11 项无头用例覆盖通用命令序列、Modbus 重试和随包自动化。Windows 固定 Node 的签名专项核对首次 `53` 超时、第二次 `54` 匹配 `A5` 及不同 TX 操作标识。首笔 `55` 确认后断线重开，新代次收到迟到的 `A6`，旧任务结算且对端未收到任何补发。公开查询返回原 TX 回执。物理串口需要能独立控制应答和断线的对端，正式签名安装按同一场景复验。 [响应匹配与重试专项](./acceptance.md#响应匹配与重试io-16)

- IO-15 的 M4 前置接入随工作台分发的编码、JSON 与现有 SDK 会话查询。67 项单元与组件测试覆盖取消、视图切换和同一视图换代后重新生成。9 项无头 Chromium 用例使用受控 IPC 核对宽窄入口、无效步骤时零发送，以及三种发送入口的最终字节。Windows 固定 Node 的签名 Host 专项用独立客户端核对读写分别授予、Virtual Echo 的精确 3 字节回执与会话代次。M5 的四目标软件及 COM5 实机回环证据见 [IO-15](#io-15-发送前预处理)。独立物理对端与正式签名安装继续验收。 [发送前预处理专项](./acceptance.md#发送前预处理io-15)

- IO-14 软件验收通过。23 项定向 Node 测试核对六段拼装、具名变量、UTF-8 字节长度、校验顺序、反解与锁定归档。420 和 1240 像素的两项无头 Chromium 用例确认最终 HEX、字段范围、校验错误提示和零发送。候选 `521057c` 的四目标签名 Host 用例通过无权限拒绝、授权后的构造与反解、损坏校验定位及重启登记。帧模板只处理明确提供的完整字节，硬件验收不适用。正式签名候选可用后，在独立环境断网安装并复验随包登记与金样。 [原交付 PR](https://github.com/YanChao001/serial-workbench/pull/82) · [四目标门禁](https://github.com/YanChao001/serial-workbench/actions/runs/45927017928) · [帧模板专项](./acceptance.md#帧模板io-14)

- IO-12、TERM-10 软件验收通过。3 项无头 Chromium 场景覆盖 ANSI 终端的键盘和剪贴板入口，核对确认前静默、每次只提交一项任务、括号模式开关及最终字节。6 项本地客户端检查包括晚接纳后的原操作取消，以及终态返回的实际写入前缀。2 项 Host 复验确认可控时钟下分片间隔、同会话写入独占、顺序回执及取消后无尾块。候选 `521057c` 的四目标均通过这两项 Host 断言。实机缺缓冲受限的已接线目标和独立串口对端，复验时对照实际收发字节及块间时序。系统剪贴板、键盘焦点和实际线路随正式签名安装场景继续核对。 [PR #59](https://github.com/YanChao001/serial-workbench/pull/59) · [四目标门禁](https://github.com/YanChao001/serial-workbench/actions/runs/45927017928) · [大块粘贴专项](./acceptance.md#大块粘贴与粘贴保护)

- IO-11、XFER-03 的软件验收通过。两项共用文件传输选项与 Host 的 `transfer.file`。26 项本地 Host 检查核对非零选区的独立 Raw 字节、分块与限速、20 块回执拼接摘要、授权、部分写入和取消后的已接纳前缀。21 项组件测试与 2 项无头工作台用例通过。当前产品树沿用候选 `521057c` 的四目标 Host 结果，Windows 的真实配对场景通过同一选区、独立 Raw 与浏览器收据检查。设备是否收到和校验以独立对端为准。缺已接线串口对端时保留实机待验，恢复后比较实际字节、时序与摘要。正式签名候选可用后，在独立环境断网安装并复验系统文件选取和发送。 [四目标门禁](https://github.com/YanChao001/serial-workbench/actions/runs/45927017928) · [Windows 配对场景](https://github.com/YanChao001/serial-workbench/actions/runs/45927017928/job/140271871183) · [文件发送专项](./acceptance.md#文件发送与原始流传输)

- IO-10 软件验收通过。30 项本地 Node 检查覆盖延时、等待应答、分支、循环、变量、迟到应答、部分写入和取消。14 项无头 Chromium 用例核对命令序列和定时发送的工作台入口、预览、拒权、重开与终态。当前产品树与候选 `521057c` 相同，四平台签名 Host 收据均确认两笔匹配应答及 Raw 区间，超时补救后停止后续步骤。首方动作通过首次启动、重启和真实写入授权检查。实机缺已接线的独立对端，恢复后复验匹配、超时、错误及分段应答。正式签名候选可用后，在独立环境断网安装并重跑专项，包括命令序列自己的系统另存对话框和落盘回执。 [PR #71](https://github.com/YanChao001/serial-workbench/pull/71) · [四目标门禁](https://github.com/YanChao001/serial-workbench/actions/runs/45927017928) · [命令序列专项](./acceptance.md#命令序列io-10)

- IO-09 软件验收通过。17 项本地 Node 定向测试覆盖单调调度、计划时隙、抖动、拆分起止标记、逐轮应答、次数和取消。3 项无头 Chromium 用例核对工作台预览、独立任务、拒权和重开取消。候选 `521057c` 的 Windows、Ubuntu 及两种 macOS 签名 Host 收据均确认三次完整 TX、逐轮应答和终止条件，首方自动化动作在首次启动和重启均登记成功。实机缺已接线的独立对端，恢复后以对端接收时刻和 Host 逐轮回执核对漂移与抖动。正式签名候选可用后，在独立环境断网安装并重跑专项。 [PR #70](https://github.com/YanChao001/serial-workbench/pull/70) · [四目标门禁](https://github.com/YanChao001/serial-workbench/actions/runs/45927017928) · [定时发送专项](./acceptance.md#定时与循环发送io-09)

- IO-08 按住连发随 #83 合入，桌面全局热键已随 #89 合入 `main@70db296`。精确候选 `521057c` 的 14 项适用作业通过。Windows、两种 macOS 架构、X11 和 Wayland v1/v2 核对键位冲突、当前授权目标、前台和跨应用单次写入及逐字节回环。隔离桌面使用 Virtual Echo。实机缺少独立桌面与已接线的串口对端，恢复后用专项的 Raw 操作 ID 和独立对端记录比对。发行待正式签名候选与独立安装环境，安装后重跑专项。 [PR #89](https://github.com/YanChao001/serial-workbench/pull/89) · [四目标门禁](https://github.com/YanChao001/serial-workbench/actions/runs/45927017928) · [桌面热键专项](./acceptance.md#桌面全局发送热键)

- 候选 `e5fa13d` 的 KDE Wayland v1/v2 均通过。两份重载收据都确认授权弹窗消失、新文档及草稿恢复、同一门户连接的请求和会话关闭、热键关闭及 Raw 零新增写入。Intel macOS 同轮前台测试确认进程获焦和 F9 仍被工作台独占，投递后 Raw 无事件且等待超时，尚未区分原生输入和目标授权时序。复验先观察关闭速查后的原生目标授权，再以一次真实按压周期投递。前台失败后仍收集跨应用证据并核对释放。 [Wayland 收据](https://github.com/YanChao001/serial-workbench/actions/runs/45921945976/artifacts/15165196152) · [Intel 桌面故障收据](https://github.com/YanChao001/serial-workbench/actions/runs/45921945976/artifacts/15165711380)

- 候选 `b306ed3` 完成 Apple Silicon 的窗口恢复复验。主窗保存时未最大化，尺寸为 `880×600`，位置是 `(30,55)`。重启恢复相同尺寸和位置，后续居中检查通过。Windows、X11 和两种 macOS 架构的原生桌面作业均通过，前台收据确认一笔已接纳 TX、精确回显和焦点保持。 [Apple Silicon 收据](https://github.com/YanChao001/serial-workbench/actions/runs/45916455328/artifacts/15162822568) · [Intel 收据](https://github.com/YanChao001/serial-workbench/actions/runs/45916455328/artifacts/15161994666) · [Windows 收据](https://github.com/YanChao001/serial-workbench/actions/runs/45916455328/artifacts/15162653474) · [X11 收据](https://github.com/YanChao001/serial-workbench/actions/runs/45916455328/artifacts/15162846763)

- 同一候选的 KDE Wayland v2 专项通过。v1 在重载前已确认授权弹窗存在，重载后 AT-SPI 枚举返回空窗口节点，观察脚本在确认关闭之前退出。本机以相同的空节点复现异常，验证观察脚本等待下一次完整扫描才报告关闭或控件缺失。真实门户请求关闭、会话关闭和新文档仍按原专项核对。 [Wayland 原始收据](https://github.com/YanChao001/serial-workbench/actions/runs/45916455328/artifacts/15162424268)

- 候选 `c77c8c2` 的 Windows、两种 macOS 架构、X11 和 Wayland v1/v2 热键收据均确认关窗隐藏时零写入，X11 恢复后同键写入一次并完整回环。Apple Silicon 的后续重启用例把 `1000×680` 近满屏窗口保存为 `maximized=true`。存档的当前位置是 `(24,29)`，其正常位置是 `(0,25)`，重启实际使用了正常位置。夹具改用已验证的 macOS 正常窗尺寸，保存前后核对最大化状态。重启按保存的位置与尺寸核对，居中阶段复用该尺寸。窗口恢复属于 SESS-01 与 UX-04，继续随 IO-08 综合门禁验收。 [候选门禁](https://github.com/YanChao001/serial-workbench/actions/runs/45908398322) · [Apple Silicon 窗口收据](https://github.com/YanChao001/serial-workbench/actions/runs/45908398322/artifacts/15159800471) · [Wayland 收据](https://github.com/YanChao001/serial-workbench/actions/runs/45908398322/artifacts/15159930621)

- 同一候选的 Ubuntu Rust 作业已通过等待授权终态后的 LAN-01 双栈恢复，并完成独立网络命名空间内的离线软件基线。收据确认 T01、T03、T04、T05、T06、T08 全部通过。T06 的末个样本在负载开始后 600.1 秒，慢读者隔离、控制响应和丢失记账均通过。物理串口和各平台 72 小时实跑仍按 M6 单独验收。 [Ubuntu Rust 作业](https://github.com/YanChao001/serial-workbench/actions/runs/45908398322/job/140212428284)

- 同一候选的 Windows 固定 Node 原生收据确认十项通过，独立安装目录中的链接按预期返回 `NODE_RUNTIME_INTEGRITY_FAILED`。Windows 真实配对工作台步骤也通过。按住连发新增候选结果摘要，记录两笔 Raw 写入、完整回显和松手停写。Ubuntu 和 Apple Silicon 的运行时收据分别核对了十一项和十项通过。 [Windows Rust 作业](https://github.com/YanChao001/serial-workbench/actions/runs/45908398322/job/140212428275) · [Ubuntu Rust 作业](https://github.com/YanChao001/serial-workbench/actions/runs/45908398322/job/140212428284) · [Apple Silicon Rust 作业](https://github.com/YanChao001/serial-workbench/actions/runs/45908398322/job/140212428214)

- 候选 `57b1d4a` 的 Windows 固定 Node 门禁已通过前九个运行时用例。目录链接拒绝用例在准备阶段重命名已加载过的 `runtime` 目录时收到 `EPERM`。本机用占用文件句柄的临时目录复现相同错误，并确认从另一个安装目录建立和移除链接时原文件保留。夹具用独立安装目录，由原生探针按实际安装路径验证 `NODE_RUNTIME_INTEGRITY_FAILED`。这项 M3 固定运行时回归随 IO-08 的综合门禁复验。 [Windows 故障作业](https://github.com/YanChao001/serial-workbench/actions/runs/45898242216/job/140179694716)

- IO-08 候选 `57b1d4a` 的四个原生桌面作业和 Wayland v1/v2 定向预检通过。完整门禁中的 Linux Rust 作业在 LAN-01 双栈恢复夹具获取普通 CLI 请求上下文时收到 `PERMISSION_DENIED`。同源本机探针确认授权先返回 `queued`，随后才出现 `authorization_changed`。夹具改为按操作 ID 等终态，并将失败收据归档。LAN-01 属于 M2 软件回归，复验纳入 IO-08 合入的综合门禁。 [桌面与 Wayland 收据](https://github.com/YanChao001/serial-workbench/pull/89) · [Linux 门禁失败步骤](https://github.com/YanChao001/serial-workbench/actions/runs/45898242216/job/140179694726)

- IO-08 候选 `9f21c6e` 通过 X11 独立进程占键冲突、停用后零写入和原键接管。Wayland v1、v2 均确认主窗单次写入，速查、应用设置页和次窗零写入，返回工作台后另一应用前台可再次发送。两版的门户交接在测试启动之前被场景白名单拦截，待修复启动器后在真实门户复验。 [X11 收据](https://github.com/YanChao001/serial-workbench/actions/runs/45895543201/artifacts/15154545154) · [Wayland 收据](https://github.com/YanChao001/serial-workbench/actions/runs/45895543201/artifacts/15153019670)

- IO-08 候选 `0ecc633` 以一次定向预检并行核对 X11 与 Wayland。X11 的系统占键冲突、原键保留、另一应用前台单次 TX 与停用后零写入均通过。停用后独立客户端接管 F9 仍返回 `BadAccess`。Wayland v1、v2 的主窗单次写入、速查及次窗零写入均通过，切到应用设置页后各产生一笔错误 TX。工作台路由的授权撤回和返回重订已通过本地无头回归。X11 注销改为等待服务端处理，通过 Linux 目标编译检查。两项修复与真实门户交接进入同一批原生复验，软件验收继续进行。 [合并预检](https://github.com/YanChao001/serial-workbench/actions/runs/45893732856) · [X11 收据](https://github.com/YanChao001/serial-workbench/actions/runs/45893732856/artifacts/15152792583) · [Wayland 收据](https://github.com/YanChao001/serial-workbench/actions/runs/45893732856/artifacts/15152533998)

- IO-08 的 Wayland 候选 `ce76aa3` 在 Ubuntu 26.04 构建通过。批准和取消两套 KWin 会话均有真实 Wayland 客户端连接，门户在会话变量生效前被启动，未暴露 GlobalShortcuts，工作台场景未执行。复验先确认 KDE 后端和已接管私有总线的门户，再运行批准、取消、改键与 Raw 收发。 [首轮诊断产物](https://github.com/YanChao001/serial-workbench/actions/runs/45878510321/artifacts/15145423839)
- Wayland 候选 `317a246` 在 KDE 6.6.7 与 `xdg-desktop-portal` 1.21.1 下确认 GlobalShortcuts v2。原生弹窗取消后速查显示关闭，另一 Wayland 客户端在前台时没有新增 TX。批准后速查显示系统分配的 Ctrl+Shift+F9，原始 Raw 读回仍为空，门户日志未报告激活。复验保留前台客户端按键、KGlobalAccel、KDE 后端和公共门户的信号。先核对这几段证据，再判断是否需要修改产品的收发路径。 [批准和取消收据](https://github.com/YanChao001/serial-workbench/actions/runs/45879721728/artifacts/15145488821)
- 候选 `958c43c` 的取消会话通过。前台 GTK Wayland 窗口收到一次带正确修饰键的 F9 按下与释放，Raw 无写入。批准前 KDE 未登记该组件，批准后组件出现且速查显示 F9。前台窗口仍收到 F9，KGlobalAccel、KDE 后端和公共门户都无激活信号。`ConfigureShortcuts` 已到 KDE 后端，系统设置窗口未出现。重载场景的旧门户连接已关闭，读取新文档超时。下一批核对 KWin 自身快捷键、KDE 实际键位与标准系统设置关联，并先从系统侧确认待定弹窗释放。 [输入、总线与重载证据](https://github.com/YanChao001/serial-workbench/actions/runs/45880795320/artifacts/15147805519)
- 候选 `a35cfe7` 确认 KWin 持有 KGlobalAccel。Alt+F4 有按下和释放信号，并关闭前台 GTK 窗口。取消场景通过。批准后 KDE 报告已分配 Ctrl+Shift+F9，首次及停用后再次注册均由前台窗口收到 F9，Raw 无写入，总线也无对应激活信号。系统设置打开了「快捷键」，该用例未找到改键控件。重载场景的应用总线连接已清理，待定授权弹窗仍出现在无障碍窗口列表中。跨应用写入、改键和重载释放继续待验。 [KDE 分配、按键与弹窗收据](https://github.com/YanChao001/serial-workbench/actions/runs/45882156250/artifacts/15148042023)
- 候选 `987a77b` 的隔离 KDE 构建、系统取消与零写入通过。KWin 确认注册工作台的 Ctrl+Shift+F9，但把注入的组合识别成 Ctrl+Alt+Shift+F9。在独立配置把同一键位登记给 KWin 自己时也复现。系统设置已实测选中工作台、取消捕获和取消冲突，应用改键后门户同时报告新增的 Ctrl+Alt+Shift+F10 与旧 F9。重载后授权窗仍可见且处于活动状态，未记录到应用发出的显式关闭调用。清除系统分配场景被测试入口拦下。下一批按 Xvfb 的原始键码注入，等待系统设置确认旧键已取消，改用 WebView 发起重载并核对新文档代次，同时补齐清除分配的场景入口。 [KWin 按键、系统改键与请求收据](https://github.com/YanChao001/serial-workbench/actions/runs/45884038808/artifacts/15149465075)
- 候选 `efc99bf` 的取消、清除系统分配及缺少 GlobalShortcuts 三个场景通过。缺少接口时全局按键无写入，编辑器仍可主动发送同一草稿并精确回环。原始键码使工作台和 KWin 对照均收到正确的 Ctrl+Shift+F9。保持一次按下时，KWin 最先报告原生连发，随后出现额外的释放与按下，Raw 共九笔写入。下一批关闭外层 Xvfb 的连发，继续要求 KWin 原生连发及单笔 Raw。KDE 设置在应用改键后报告 F9 与 F10，复验改为先录入 F10 再停用旧默认键。WebView 重载后弹窗仍在前台，应用发出的关闭调用和新文档均未取得证据。 [批准、拒绝、兼容和重载收据](https://github.com/YanChao001/serial-workbench/actions/runs/45885776566/artifacts/15150500392)
- 候选 `3cd1a21` 的独立 GTK 窗口置前后，KWin 报告 18 次原生连发，长按及松手后的第二次按键各产生一笔精确 TX 与回环。取消、清除分配、缺少接口和 KWin 对照继续通过。KDE 设置中旧键复选框显示停用，应用后门户仍报告 F9 与 F10。Qt 默认无障碍切换只修改复选框属性，下一批使用真实空格键触发 KDE 的快捷键模型并复验移除旧键后的重新分配。重载仅记录初始文档。测试从发送区保存草稿后重新申请热键，并核对弹窗关闭、新文档、草稿恢复和零写入。 [单笔 TX、改键与页面收据](https://github.com/YanChao001/serial-workbench/actions/runs/45887394595/artifacts/15149384309)
- 候选 `287519f` 的待定授权重载通过。WebView 提交新文档，同一原连接依次关闭 Request 和 Session，授权窗消失，已保存草稿完整恢复，另一应用前台时旧组合零写入。长按、第二次按键、取消、清除系统分配及缺少接口继续通过。KWin 收到空格且设置报告复选框已获焦点，复选框仍启用，测试停在应用改键之前。下一批用无障碍控件范围与 KWin 前台客户区定位同一真实复选框，由外层指针点击并继续核对替换、旧键零写入及撤回。 [重载及 KDE 改键收据](https://github.com/YanChao001/serial-workbench/actions/runs/45888967047/artifacts/15151261267)
- 候选 `531a69e` 在 KDE 设置中点击并停用旧键。KWin 撤销 F9，门户在同一会话依次报告无键位及仅有 Ctrl+Shift+F10，工作台显示新组合。设置打开成功后工作台已经退出编辑，测试却继续等待编辑区的「取消」，未执行换键后的 Raw 验证及撤回。长按期间 KWin 原生重复 14 次，长按及第二次按下各有一笔精确 TX 和回环。取消、清除分配、待定重载和缺少接口再次通过。后续通过速查的关闭按钮返回发送面，在设置仍处于前台时检查新旧键与撤回。v1 使用同一工作台构建、独立会话和实际 v1 前端。 [本轮 Wayland 收据](https://github.com/YanChao001/serial-workbench/actions/runs/45890784612/artifacts/15151916350)
- 候选 `ad441ec` 的 KDE Wayland 专项通过，两个会话使用工作台 SHA-256 相同的构建。v1 运行 `xdg-desktop-portal` 1.20.4，显示手动设置指引。v2 运行 1.21.1，从工作台打开设置。两组均以真实设置界面验证冲突取消、换键、旧 F9 零写入和新 F10 单笔 TX。操作 ID 与写入意图一致，回环逐字节匹配。撤回后速查显示关闭，F10 零写入。待定授权重载由原连接关闭请求和会话。v1、v2 长按分别有 16、14 次 KWin 原生重复，均只写一次。v2 的缺少接口场景与 KWin 同键对照通过。主窗和次窗发送边界及 X11 独占冲突另有本地用例待跨平台验证，精确候选全量门禁、物理串口及正式安装包继续待验。 [双版本 Wayland 专项](https://github.com/YanChao001/serial-workbench/actions/runs/45892054842) · [原始收据](https://github.com/YanChao001/serial-workbench/actions/runs/45892054842/artifacts/15152207618)

- M4 桌面热键（IO-08）的当前草稿授权、原生注册和 Wayland 系统改键进入 #89。`c80dfbd` 通过 X11 跨应用单次发送。`022ce13` 在 Windows 验证冲突、原键保留、后台单次发送、24 字节 Raw 回环和停用释放。`afb7e84` 在两种 macOS 架构通过同一组原生断言。计算器在前台时，F9 仅产生一笔已接纳的 TX，操作 ID 与写入意图一致，24 字节回显逐字节匹配。功能键标志的系统对照另有原始收据。Wayland 服务交接已通过本地协议测试。GlobalShortcuts v1 和 v2 的独立 KDE 桌面证据见上文。物理串口及正式安装包按专项验收。 [PR #89](https://github.com/YanChao001/serial-workbench/pull/89) · [X11 作业](https://github.com/YanChao001/serial-workbench/actions/runs/45863879445/job/140061636746) · [Windows 收据](https://github.com/YanChao001/serial-workbench/actions/runs/45866771347/artifacts/15141565894) · [Apple Silicon 工作台收据](https://github.com/YanChao001/serial-workbench/actions/runs/45875440582/artifacts/15143554953) · [Intel 工作台收据](https://github.com/YanChao001/serial-workbench/actions/runs/45875440582/artifacts/15143829850) · [两架构功能键标志对照](https://github.com/YanChao001/serial-workbench/actions/runs/45875033574)
- M4 工作台按住连发逐笔确认实际写入，松手、授权失效或写入状态无法确认时停止后续提交，并保留已接纳回执。四平台门禁、365 项本机无头 Chromium 回归和真实配对 Raw 写入复验通过。 [PR #83](https://github.com/YanChao001/serial-workbench/pull/83) · [四目标检查](https://github.com/YanChao001/serial-workbench/actions/runs/45774688836/attempts/2)
- M5 独立市场交付了签名目录、时效和回退检查、版本兼容筛选，以及评分来源与时间。宿主固定引用市场主线提交 `455348126b56c58a7b975f3b5075da8d925be23d`。 [Marketplace PR #3](https://github.com/YanChao001/serial-workbench-plugins/pull/3) · [目录四平台检查](https://github.com/YanChao001/serial-workbench-plugins/actions/runs/45790904133)

2026-11-27 已按 `main@383bf53` 和 IO-18 单项候选 `3dfdc24` 复核全部 247 项。逐项入口、部分实现和待验条件见[需求与实现核对](./requirements-alignment.md)。IO-18 的历史原生预检已在 Windows x64 和两种 macOS 架构取得通过收据，Linux X11 的文件拖放场景通过，整项作业受后续主题和焦点用例阻塞。IO-18 的后续交付与当前待验范围见本轮交付记录。 [历史预检](https://github.com/YanChao001/serial-workbench/actions/runs/45946239044) · [交付 PR #98](https://github.com/YanChao001/serial-workbench/pull/98)

下表以 `main@2fa2d8dd` 为产品基线，计入当前账本已登记的软件验收结果。每项按需求矩阵的最终目标里程碑计入一次。M0 基座与阶段出口见下方验证基线。实机和发行按账本及专项分别登记。

「待补齐」对应账本的 `in-progress`，包含仍需补实现或适用软件验收的需求。 [当前任务顺序](#当前任务顺序) · [需求账本](./feature-status.json)

| 软件需求 | 纳入 | 通过 | 待补齐 | 未启动 |
| -------- | ---: | ---: | -----: | -----: |
| M1       |   14 |    2 |     12 |      0 |
| M2       |    8 |    0 |      8 |      0 |
| M3       |   19 |    2 |     17 |      0 |
| M4       |  136 |   34 |     91 |     11 |
| M5       |   41 |   11 |      9 |     21 |
| M6       |   26 |    2 |     18 |      6 |
| 合计     |  244 |   51 |    155 |     38 |

IO-18 的 Windows x64、Ubuntu X11 x64、macOS ARM64 和 macOS Intel 原生桌面及真实配对浏览器软件验收通过。FUT-07 的正式市场条件见市场专项。实际串口、跨物理机和正式发行各有专项验收条件。 [文件拖放专项](./acceptance.md#文件拖放发送io-18)

### 已合入的旧分支收敛组

从历史分支逐项迁入了 12 项有效改动。候选 `cb01d39` 的 13 项必跑作业通过，已随 #82 合入 `main@dff3c2c`。 [PR #82](https://github.com/YanChao001/serial-workbench/pull/82) · [四目标验收](https://github.com/YanChao001/serial-workbench/actions/runs/45756264823)

1. 六段帧模板及首方协议字段包的签名升级。
2. 双实时会话拆屏对比和各自的接收范围。
3. 固定请求识别、延时自动应答及取消时序。
4. 落盘脱敏、脱敏视图以及与原字节搜索的模式隔离。
5. 附着和离线无头批次，复用当前录制搜索的 Raw 通道。
6. 环回自检与误码报告。
7. LAN IPv6 双栈连接恢复。
8. Node 报文边界和空报文。
9. 设备 UDP 单播、广播与组播。
10. 设备 WebSocket 客户端和侦听。
11. 收发字符映射与发送回执。
12. 图表样本交接。先验证源会话换代、撤权和 LAN 对端切换后的样本失效，再交付跨源 XY 接线。

终端外链和原字节录制搜索沿用 #79 和 #81 的主线实现。快捷键速查旧工作树的两处诊断夹具和 NSIS 验证正则已逐项与当前主线核对一致。

### M3 契约与产品证据

**Host RPC 1.0 已合入。** M3 签名参考场景、公开会话钩子、配对图表和 Windows 产品更新已有主线证据。当前接续任务与阶段顺序见[当前任务顺序](#当前任务顺序)。 [M3 Host 1.0](https://github.com/YanChao001/serial-workbench/pull/62)

PR #55 与 #56 对应候选均通过本机综合验收、208 项无头 UI 和完整四目标 CI 的 13 项必跑作业。Windows 真实图表保存与两轮 Intel macOS 首轮失败、同源复验均可从各自 CI 追溯。 [PR #55 四目标 CI](https://github.com/YanChao001/serial-workbench/actions/runs/44893314699) · [PR #56 四目标 CI](https://github.com/YanChao001/serial-workbench/actions/runs/44904815981)

| M3 事项                        | 已有证据与下一步                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| ------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 版本协商与签名 UART（DIAG-08） | 四个 Rust 目标通过版本不兼容引导与签名公开 SDK 的双向 UART 金样。VCD/CSV、校验位和 BREAK 按 M5 验收。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| 图表离屏导出（VIZ-13）         | Windows 真实保存对话框核对焦点返回、曲线和 Host 换代，签名参考场景核对 MCP 文件结果。其余格式按 M4/M5 验收。 [Windows 复验](https://github.com/YanChao001/serial-workbench/actions/runs/44893314699/artifacts/14702887521)                                                                                                                                                                                                                                                                                                                                                                                                                |
| 后台升级（T14）                | PR #60 的 `6775722` 在隔离 Windows 以验收密钥完成产品签名升级。0.1.0 正常退出，0.1.1 自动重启，Host 代次 1→2 并保留身份、profile 和卸载注册。PR #58 覆盖换入中断及注册回滚。正式发行签名和旧正式发行版升级继续按 T14 验收。 [桌面升级预检](https://github.com/YanChao001/serial-workbench/actions/runs/45230713894/job/137889316343) · [两版换入与注册回滚预检](https://github.com/YanChao001/serial-workbench/actions/runs/45175282344/job/137694909427)                                                                                                                                                                                 |
| 网络 API（AUTO-12）            | 本机 HTTP 已合入，和配对 WebSocket、LAN TCP 的独立认证与版本拒绝有同候选证据。HTTP 已实测来源、游标、重试和授权撤销。配对浏览器 Raw 与 IPC 的字节对照及 LAN 返回游标的双栈回环续读已定向通过，证据分别绑定实际构建。同一综合候选复验后核对软件账本。 [当前合入](https://github.com/YanChao001/serial-workbench/pull/56) · [专项验收](./acceptance.md#本机-http-控制)                                                                                                                                                                                                                                                                      |
| 公开 SDK 合约                  | 四目标签名参考场景和实际 Claude Code stdio MCP 已有证据。`a2926b6` 通过 13 项必跑作业并合入 `main@2641506`。隔离 Windows 从 RPC 0.1 升至 1.0，保留 Host 身份、profile 和卸载注册，旧 CLI 收到 `PROTOCOL_UNSUPPORTED`。Ubuntu 隔离断网安装后运行签名终端、图表和自动化。正式发行签名仍按 T14 验收。 [四目标门禁](https://github.com/YanChao001/serial-workbench/actions/runs/45281633279/attempts/2) · [Windows NSIS 升级预检](https://github.com/YanChao001/serial-workbench/actions/runs/45281626888/job/138067378437) · [Ubuntu 离线安装预检](https://github.com/YanChao001/serial-workbench/actions/runs/45286376831/job/138083773541) |

M3 会话钩子已随 #58 合入。公开 Node SDK 接收有序的连接、断开、收包、发送和错误事件。隔离 Host 用 Virtual Echo 核对真实 RX/TX、关闭与回调失败后的读端释放。AUTO-14 已开始验收，缺口后的解析器重置及跨代晚结果继续逐场景核对。公开 SDK 1.0 以 #62 的合入与四目标验收记录为准。 [PR #58](https://github.com/YanChao001/serial-workbench/pull/58) · [M3 Host 1.0](https://github.com/YanChao001/serial-workbench/pull/62)

### M0–M6 界面审查

M0–M6 界面候选 #77 通过精确候选的 13 项必跑作业及 Windows 签名图表窗口验收，已合入 `main@c404af9`。 [PR #77](https://github.com/YanChao001/serial-workbench/pull/77) · [四目标验收](https://github.com/YanChao001/serial-workbench/actions/runs/45503989022)

- 工作台与设置统一控件、窄窗、焦点和错误反馈，覆盖命令库、会话对比、回放、录制文件、任务与自动化。
- 配对、接管及插件视图统一权限、语言、关闭焦点和窄窗状态。M5 频谱、统计及跨源 XY 随 #80 复验。
- 更新、恢复和诊断已跑无头 Chromium。Windows 卸载清理选项通过 `makensis /WX` 夹具，原生窗口、缩放、系统剪贴板及三平台发行安装继续验收。

[界面设计](./ui-design.md) · [宽窄草稿](./ui-design.md#浏览器配对与写入接管草稿) · [命令库草稿](./ui-design.md#命令库和会话对比草稿)

### M4 已有实现与待验

传输批次随 #75 合入。M4 规则触发、日历任务、多端口广播、命令库撤销与接收区右键随后通过精确候选的四目标综合门禁，13 项通过，并随 #76 合入 `main@5de9f55`。该批次保留首方图表 0.1.2、自动化 0.1.5 和九个签名前驱。对应需求账本登记 PR 证据。专项中仍待的设备、故障和发行场景继续按各自范围验收。 [PR #76](https://github.com/YanChao001/serial-workbench/pull/76) · [四目标验收](https://github.com/YanChao001/serial-workbench/actions/runs/45478885978)

- 录制内搜索（LOG-10）随 #81 合入。Host 分页搜索文本或 HEX，支持取消、原字节定位和侧车重建。跳转保持暂停。四目标通过，近 1 GiB Windows 结果为历史专项。 [PR #81](https://github.com/YanChao001/serial-workbench/pull/81) · [四目标验收](https://github.com/YanChao001/serial-workbench/actions/runs/45640702694) · [专项验收](./acceptance.md#录制内搜索log-10)

- 不可信终端序列（SEC-08）随 #79 限制外链来源。实时 ANSI 仅允许用户显式打开合规链接，录制和回放保留文本与颜色。24 项无头回归通过，包含改动的 #82 通过四目标。原生 WebView 与其他导入来源待验。 [PR #79](https://github.com/YanChao001/serial-workbench/pull/79) · [专项验收](./acceptance.md#不可信终端序列sec-08)

- TCP 客户端和服务端（NET-01）随 #78 合入。隔离 Windows Host 与独立 TCP 对端验证双向收发、半关闭、撤权和回收，签名随包通过首启、重启及四目标。远程串口（CONN-12）包含 TCP、RFC 2217 和 #82 的 WebSocket。慢连接、第三方网关、跨机与发行待验。 [PR #78](https://github.com/YanChao001/serial-workbench/pull/78) · [专项验收](./acceptance.md#签名插件传输)

- RFC 2217 客户端（NET-06）随 #78 合入。隔离 Windows Host 验证不匹配、拒绝、超时、重开恢复和 DTR/RTS 不确定回执。随包 0.1.1 保留签名 0.1.0 前驱，已经核对首启、重启及四目标。第三方设备与发行待验。 [专项验收](./acceptance.md#rfc-2217net-06) · [宽窄草稿](./ui-design.md#rfc-2217-连接草稿)

- 规则与日历已随 #76 合入，整合时保留首方 0.1.5 签名归档与两个前驱。38 项脚本和 25 项无头 Chromium 用例通过，覆盖夏令时、休眠、停止、任务重新打开和源证据，以及 440 与 1240 像素的输入与状态位置。Host 及传输测试目标通过编译检查，Rust DTO 与桌面 IPC 生成核对通过。隔离原生运行与异常退出结果见下方专项。真实设备和正式发行继续验收。

- M4 传输批次 #75 交付读写进度、文件拖放、选区导出、字节分色、会话模板、故障向导和数据驱动。52 项单测、51 项无头用例、3 项自动化包用例、绑定检查及四目标通过。真实窗口、串口对端和发行待验。 [PR #75](https://github.com/YanChao001/serial-workbench/pull/75) · [四目标验收](https://github.com/YanChao001/serial-workbench/actions/runs/45453895436/attempts/2)

- 字段模板和 Modbus 主站已随 #64 合入 `main@0c3c283`。精确候选 `dbae69a` 通过完整四目标的 13 项必跑作业。字段定义、CRC 识别、JSON/YAML、双向编解码和数值报文编辑已核对软件证据。Modbus 独立对端、其余协议模板和正式发行继续验收。 [PR #64](https://github.com/YanChao001/serial-workbench/pull/64) · [四目标门禁](https://github.com/YanChao001/serial-workbench/actions/runs/45310433135)

- Modbus 实时从站、寄存器监视、字段标定、帧异常和开发启动修复已随 #65 合入 `main@5827258`。精确候选 `33af540` 在同一提交复跑 Apple Silicon 桌面后通过 13 项必跑作业。 [PR #65](https://github.com/YanChao001/serial-workbench/pull/65) · [首轮桌面失败](https://github.com/YanChao001/serial-workbench/actions/runs/45320639501/job/138198056122) · [四目标门禁](https://github.com/YanChao001/serial-workbench/actions/runs/45320639501/attempts/2)

- 冷检出开发启动已补齐资源准备。缺少 `dist/index.html` 时，`pnpm app:dev` 在启动桌面前生成配对浏览器资源。脚本回归验证缺失时准备、已有时复用和构建失败退出。真实窗口仍按桌面验收边界检查。

- Modbus 主站事务（PROTO-09、PROTO-17、PROTO-20）使用事务租约、真实 TX 和 Raw 来源。RTU/ASCII/TCP 可配对分块应答，FC01—04 可显式限次重试并标明迟到或尝试归属。主站动作随包，独立设备和发行待验。 [主站事务验收](./acceptance.md#modbus-主站事务参考动作proto-09proto-17proto-20)

- 会话对比（PROTO-11）已随 #69 合入，支持按帧位置、字节前缀和多个协议字段对齐，以及字节、字段和相对时间差。回放投影保留事件和录制序号，缺口不补时间值。只读回放可分别固定基准和对照帧窗，并从工作台查看来源及差异。字段随包 0.3.0 增加签名会话对比动作，返回匹配摘要和分页明细。原生用例核对授权及读回结果。候选通过四目标的 13 项必跑作业。实机录制与正式发行继续验收。 [PR #69](https://github.com/YanChao001/serial-workbench/pull/69) · [四目标门禁](https://github.com/YanChao001/serial-workbench/actions/runs/45364779379)

- Modbus 从站模拟（PROTO-17、PROTO-20）随 #65 支持三种封装、八个功能码、四张地址表及异常或静默。Windows Host 用虚拟对端核对分块读写、TX 和取消释放租约。线路时序、真实设备及发行待验。 [从站验收](./acceptance.md#modbus-从站模拟proto-17proto-20)

- Modbus 寄存器视图（PROTO-10、PROTO-20）随 #65 支持两类寄存器读取和监视、保持寄存器显式写回，可查看地址基准、字节序和异常。三种封装的设备对照与发行待验。 [寄存器验收](./acceptance.md#modbus-寄存器与监视proto-10proto-20)

- 字段标定（PROTO-16）已随 #65 合入，接通版本化线性系数、精确查表和单调插值。字段预览与随包签名动作保留原始码值、字节区间和标定版本，构造复用同一组系数反算。本机确认 0.1.0 升至 0.2.0 时保留启用、停用及卸载决定，真实 Host 核对标定的构造和解码。图表追溯和多项式扩展见后续交付。独立设备和正式发行继续验收。

- 帧异常检查（PROTO-08）已随 #65 合入，读取已验证的分帧结果。长度、校验和序号采用用户字段定义，通过来源事件和超时阈值判断帧间超时。断档、时钟变化和会话配置切换阻断跨段判断。独立对端注入及发行实装继续验收。

- 总线负载（VIZ-10）已随 #69 合入，接入实时与只读回放的分帧结果，显示固定源时钟窗口的 RX、确认 TX、分帧与协议错误率。软件夹具核对收发回执、损坏帧、缺口和续页分帧范围，软件候选通过四目标门禁。独立线路仪器和发行继续验收。

- 字段曲线联动（VIZ-16、PROTO-16）已随 #66 合入 `main@32d77ee`。字段曲线读取已验证分帧页，也可按明确的固定帧边界从当前回放页解码。曲线和字段表共享游标，显示原始字节范围和录制序号，并可按来源事件和字节偏移反查。主接收与回放的 HEX 选区可转入字段曲线，曲线可返回原接收位置。筛选和压缩保留原坐标，采集断档单独标出。同一候选通过四平台综合门禁，独立设备及发行实装继续验收。 [PR #66](https://github.com/YanChao001/serial-workbench/pull/66) · [四平台门禁](https://github.com/YanChao001/serial-workbench/actions/runs/45327829051)

- 基础图表统计（VIZ-05）已随 #67 合入 main 的字段曲线与图表插件。当前范围显示最小值、最大值、均值、总体标准差、P50/P95/P99、有效点及缺点比例。固定帧回放和派生图表使用可确认的缺失位置。首方图表 0.1.0 的签名归档列入 Host 随包和组件清单，外部参考图表保留独立身份。精确候选通过四目标门禁及 Windows 签名图表实际窗口。高级窗口随 #80 合入，见下文。 [PR #67](https://github.com/YanChao001/serial-workbench/pull/67) · [四目标门禁](https://github.com/YanChao001/serial-workbench/actions/runs/45336554720)

- AT 响应（PROTO-04）已随 #64 合入，接入工作台与随包动作，区分命令回显、最终结果、主动上报、输入提示和消息负载。真实调制解调器、设备实录及发行实装待验。

- NMEA 0183（PROTO-04）已随 #64 合入，接入 GGA、RMC、GSA、GSV 和 VTG 的随包动作与本地预览，保留原行号、字段源字节、校验结果及 GSV 片号。设备实录、发行实装及其余协议模板待验。

- 首方图表的离屏 SVG 随 #55 合入，字段曲线 CSV 和首方图表的离屏 PNG 随 #68 合入（VIZ-13）。CSV 保留筛选范围、逐帧精确数值和原始字节来源。图表导出由桌面与 MCP 共用 Host 文件结果。当前首方图表归档为 0.1.2。 [PR #68](https://github.com/YanChao001/serial-workbench/pull/68)

- Modbus 报文（PROTO-04、PROTO-20）已随 #64 合入，接通工作台与随包动作。RTU、ASCII、TCP 的独立金样及 FC01/02/03/04/05/06/15/16 请求响应往返通过，包含异常、广播、数量边界及 CRC/LRC/MBAP 失败定位。离线配对覆盖事务 ID、单元标识、功能码、读数量和填充、写回显、异常码及响应样本缺失。主站事务等待与重试见上文。其他协议模板、设备及发行仍待验收。

- M4 通用分帧（PROTO-01）已通过四目标的 13 项必跑作业并合入 `main@150209e`。工作台支持六模式组合、精确来源续页与首方登记。原生验收核对安装等待、共享 Node 卸载保护和恢复。线路静默的独立设备验收及正式离线安装继续按实机和发行专项完成。 [PR #63](https://github.com/YanChao001/serial-workbench/pull/63) · [四目标门禁](https://github.com/YanChao001/serial-workbench/actions/runs/45302722280)

- PR #58 的 `cf4b4fc` 在隔离 Windows 完成真实 NSIS 0.1.0 到 0.1.1 的换入、Host 代次 1 到 2、同一身份与 profile 恢复，以及摘要拒绝和注册写入中断恢复。这里的注册恢复由隔离验证程序执行。独立产品升级场景首轮完成两版构建后达到任务时限，新的复验分别记录证书准备和真实桌面升级阶段。 [PR #58](https://github.com/YanChao001/serial-workbench/pull/58) · [两版安装预检](https://github.com/YanChao001/serial-workbench/actions/runs/45194202380/job/137760349114) · [桌面更新复验](https://github.com/YanChao001/serial-workbench/actions/runs/45204372209)
- M4 工作台基础已随 #59 合入。集成范围包括混合发送、HEX 校验定位、转义与追加校验、带原始偏移的录制导出、多源只读回放、脱敏诊断、快捷键、插件视图语言和 ANSI 终端。精确候选 `bf1563b` 通过四个 Rust 目标、四个平台真实桌面及最终门禁，合入提交 `85f1190` 的文件树与候选一致。模拟串口验证 `transfer.paste` 的独占顺序、编号回执与取消前缀，物理串口和发行包继续按对应专项验收。 [PR #59](https://github.com/YanChao001/serial-workbench/pull/59) · [四目标综合 CI](https://github.com/YanChao001/serial-workbench/actions/runs/45218765368)
- 基础候选的快捷键速查（DIAG-05）通过 F1、命令搜索、发送模式、冲突和重载复验。诊断包（DIAG-06）通过脱敏测试及 Windows 原生保存。收据验证预览与落盘数据一致，记录格式、字节数与摘要，发行安装场景仍按 T14 验收。 [快捷键浏览器作业](https://github.com/YanChao001/serial-workbench/actions/runs/45218765368/job/137847867653) · [Windows 保存收据](https://github.com/YanChao001/serial-workbench/actions/runs/45218765368/artifacts/14840297881)
- 基础候选 `bf1563b` 的混合输入、发送转义、合法性校验与追加校验（IO-02、IO-03、IO-04、IO-13）通过 94 项定向单测。浏览器核对按所选编码生成字节、范围报错和 Modbus 预览与提交一致。设备实机和发行按各场景验收。 [基础 PR](https://github.com/YanChao001/serial-workbench/pull/59) · [浏览器作业](https://github.com/YanChao001/serial-workbench/actions/runs/45218765368/job/137847867653)

#### 终端与收发工具

终端增强与工作区命令库已随 #61 合入 `main@6b87766`，后续 #79 补齐录制外链边界。以下记录各软件场景及仍适用的原生、设备验收。 [PR #61](https://github.com/YanChao001/serial-workbench/pull/61) · [PR #79](https://github.com/YanChao001/serial-workbench/pull/79)

- ANSI 鼠标和链接（TERM-11）已接入实时 ANSI。无头 Chromium 核对 SGR 和经典鼠标原始字节、选区优先、真实焦点、合成事件拒绝，以及 OSC 8 的原生外链调用夹具、键盘和中键激活与接收缺口清理。真实桌面外链和设备端交互继续专项验收。
- 编码识别依据（TERM-07）已接入工作台。编码单元测试核对 BOM、UTF-8、GB18030 和证据不足。无头 Chromium 以跨包 GBK 数据对照样本数、字节分布得分、手动误选与候选重解码，并复查自动设置和 UTF-16 发送。
- ANSI 回滚历史（TERM-15）加入窗口偏好、保留范围、淘汰提示与行号跳转。无头 Chromium 以 12,000 行连续 RX 核对首次启用和保存行数上限、首尾与中段跳转、冻结时接收与恢复、缩小缓冲后的淘汰、以及应用切到备用屏幕和返回。真实桌面与物理串口继续专项验收。
- ANSI 屏幕搜索（TERM-16）复用可取消且有时限的搜索工作线程。无头 Chromium 核对正则错误、匹配高亮及前后跳转、跨软折行的宽字符、硬换行边界和备用屏幕切换。已被清屏覆盖的文字仍可在原始字节搜索中定位。真实桌面继续专项验收。
- ANSI 色彩（TERM-13）采用浅深主题各自的基本色表，并保留扩展索引色和设备真彩色。无头 Chromium 在两个主题下对照屏幕色样和保存内容，分别核对基本色、扩展索引色和真彩色前景及背景。快照保留文字，链接目标留在原始数据。真实桌面文件对话框继续专项验收。
- ANSI 字体（TERM-14，复用 DISP-16 偏好）接入编程连字。无头 Chromium 用具有明确替换字宽的合成字体对照启停，在 20 px 字号、175% 行高下缩放窗口，再用鼠标选取并复制连字内的单个字符。真实桌面字体和设备继续专项验收。
- ANSI 尺寸上报（TERM-03）以可写会话为范围，显式开启后交由 ANSI 发送队列结算。无头 Chromium 对照本地缩放后的行列和发送字节，核对默认静默、冻结撤销和对端命令不触发上报。队列测试覆盖在途写入、最新尺寸替换和撤销待发。仍待约定了 CSI 的实际对端验证。
- HEX 格式化（DISP-02）支持大小写、四种分组、每行字节数、地址和 ASCII 栏。单测对照 64 位地址与末行对齐。无头 Chromium 核对切换大小写、分组和附加列后保留跨行原字节选区，原数据读取连接保持同一订阅。真实桌面 WebView 的指针选区仍待同候选验证。
- 发送历史（IO-06）已随 #69 合入，复用 Host 的操作投影、原始请求与结算。工作台可按端口、时间、会话筛选，按窗口持久化固定项，按所选顺序预览原字节和可写目标。批量重发逐条重新验权并等待完整写入，部分写入、变更或未知时停止后续项。超出当前操作投影的固定项可按 ID 重新验权查询或解除固定。实际串口和发行证据仍待补齐。
- 命令库与变量（IO-05、IO-07）随 #61 接入分页、改序、按修订保存、变量预览、自定义行尾及归档。SQLite、IPC 和无头用例验证权限、原字节与写满回滚。完整要求的剩余验收见账本。 [变量与行尾](./acceptance.md#命令库变量与行尾io-05io-07) · [归档验收](./acceptance.md#命令库归档io-07)
- 规则触发（AUTO-07）随 #76 支持文本或字段匹配、来源定位、通知及已签名命令。隔离 Host 和真实配对浏览器核对跨窗口通知、重复武装、按命令授权、取消及跨工作区不发送。实际写库插件、串口对端与发行待验。 [专项验收](./acceptance.md#规则触发auto-07)

- 测试套件与报告（AUTO-06）已随 #74 合入。精确候选通过完整四目标的 13 项必跑作业。浏览器按同一会话运行签名序列，核对 JUnit XML 与 HTML、两轮实际趋势，以及失败、取消、跳过和无法确认的分类。原生保存对话框、实际对端和发行继续验收。 [PR #74](https://github.com/YanChao001/serial-workbench/pull/74) · [报告场景](https://github.com/YanChao001/serial-workbench/actions/runs/45437638803/job/138599722219) · [验收方法](./acceptance.md#测试套件与报告auto-06)
- 多端口广播（IO-17）随 #76 按目标独立验权、提交、取消和重查回执。真实配对浏览器用 Virtual Echo 和独立 TCP 对端核对精确收发与断连时的零接纳。双物理串口的仲裁、停止与发行待验。 [专项验收](./acceptance.md#多端口广播io-17)
- 撤销重做（UX-12）已随 #76 合入命令库，加入跨字段草稿历史，沿用发送区快捷键。8 项无头 Chromium 用例核对 420/1240 像素操作栏、跨字段撤销、焦点回退、保存冲突后保留历史及不同分组隔离。49 项发送编辑和模板单测通过。真实桌面键盘和发行候选继续验收。 [宽窄草稿与专项验收](./acceptance.md#发送与命令库的编辑撤销ux-12)
- 接收区右键操作（UX-08）已随 #76 合入，接入复制格式、发送选区预览、时间书签及在此分屏。无头 Chromium 核对右键和 Shift+F10、宽窄确认窗、源字节与 Host TX 请求一致、撤权和只读时禁用写入、原事件定位及清屏后的失效反馈。46 项接收、选区复制与定位单测通过。真实 WebView、系统剪贴板、串口与正式发行继续验收。 [宽窄草稿与专项验收](./acceptance.md#接收区右键操作ux-08)
- 文件拖放（IO-18）随 #75 接入桌面发送，#78 补齐桌面命令槽和配对浏览器。显式确认后才提交发送或应用 HEX 草稿。两批通过四目标，真实配对 Chromium 与独立 Raw 核对实际选区及回执。后续候选已通过四个原生桌面拖放场景。实体串口和发行待验。 [PR #78](https://github.com/YanChao001/serial-workbench/pull/78) · [四目标验收](https://github.com/YanChao001/serial-workbench/actions/runs/45532404818) · [专项验收](./acceptance.md#文件拖放发送io-18)
- 复现实验包（SESS-09）随 #78 合入。导出按修订选择证据并脱敏，导入先检查依赖，再显式保存和重绑。四目标门禁的 Windows 双 Host 实验核对确认前只读、缺失依赖及保留线路。原生文件对话框、物理设备、跨机及发行待验。 [设计与验收](./acceptance.md#复现实验包sess-09)
- 传输进度（XFER-04）随 #75 分别显示文件读取、Host 接纳、设备确认和取消终态。定向前端、Host、无头回归与四目标通过。真实设备确认与发行安装待验。 [验收方法](./acceptance.md#文件传输进度xfer-04)
- 会话模板（SESS-03）已随 #75 合入，接入 STM32 调试、AT 模组和 Modbus RTU 从站。模板预览当前设备及线路参数，显式打开沿用 Host 接纳和实际配置回执，已打开会话禁止套用新参数。缺少从站动作时转到插件管理，示例与实时动作分别触发。 24 项无头 Chromium 回归通过，覆盖缺依赖时打开管理页、目录登记后重开、线路参数和已打开会话保护。真实串口、插件签名恢复和正式发行继续验收。 [验收方法](./acceptance.md#会话模板sess-03)
- 故障向导（DIAG-02）已随 #75 合入，接入打不开、乱码、丢数据和断连四条路径。打开失败按连接栏端口归属，接收样本和重连数据按活动会话归属。用户可应用候选接收编码、查看字节或指标，或显式重试对应端口。 120 项定向单测与 7 项无头 Chromium 回归通过，浏览器核对实际请求的目标及应用编码后保留原视图和订阅。候选四目标门禁通过。实际串口故障与发行环境继续验收。 [验收方法](./acceptance.md#故障向导diag-02)
- 参数化与数据驱动（AUTO-09）已随 #75 合入，支持 CSV 和变量表，显式映射列与类型，按输入顺序在接纳前校验所有轮次。工作台支持导入 CSV 并在套件报告中保留物理行号或变量表行号。8 项定向单测覆盖跨行 CSV、类型转换、行上限与失败后的来源追踪。无头 Chromium 核对无效 CSV 保留草稿、按行下发、失败跳过、导出和更换输入后的报告归属。四目标门禁通过。实际串口对端和正式发行继续验收。 [验收方法](./acceptance.md#参数化与数据驱动auto-09)
- 测试用例与断言（AUTO-05）已随 #73 合入，复用命令序列。支持逐次 HEX 断言和显式配置的超时重试，保留各次写入 ID、定义路径和响应来源。覆盖迟到应答、部分写入、源证据缺失、交错写入及重试预算。独立设备和正式发行继续验收。 [验收方法](./acceptance.md#测试用例与断言auto-05)
- 手工发送录制（AUTO-04）随 #72 接入。只按完整 TX 和相邻源区间生成连续序列，配对场景核对发送区、选区、临时引用、256 字节文件重绑和重试冲突时零新增 TX。系统密钥、长文件传输、原生选择器、其他手工动作及独立串口待验。 [验收方法](./acceptance.md#手工发送录制auto-04)
- 命令序列（IO-10）随 #71 接入签名 Host 动作与工作台。支持 HEX、变量、延时、循环、应答分支及取消。四目标签名 Host 核对写入、应答与源游标，无头回归核对工作台授权与重试边界。独立对端与发行继续验收。 [验收方法](./acceptance.md#命令序列io-10)

- 日历定时任务（AUTO-08）以定点或带时区的 cron 武装，提交前复核修订和权限。Windows 隔离 Host 核对正常及异常重启后不补发、修订冲突和撤权时零收发。独立设备与发行待验。 [专项验收](./acceptance.md#日历定时任务auto-08)

- 定时与循环发送（IO-09）随 #70 合入 `main@192ebfc`，13 项四目标作业通过。签名 Host 验证周期、抖动、RX 起止、逐轮应答与取消，工作台可重开原任务查询。实体串口与发行安装待验。 [PR #70](https://github.com/YanChao001/serial-workbench/pull/70) · [四目标门禁](https://github.com/YanChao001/serial-workbench/actions/runs/45375317753) · [签名后台验收](./acceptance.md#定时与循环发送io-09)
- 多行发送编辑（IO-01）接入滚动行号、匹配模式的语法着色、双向选区缩进和混合草稿块注释。单测核对行边界、选区和注释解析。无头 Chromium 核对反向选区、原生撤销、行号同步、注释后的 HEX 预览和实际提交参数。真实桌面候选继续验收。
- 接收文本高亮（DISP-07）已接入窗口规则编辑、重叠优先级和可终止 Worker。单测覆盖 Unicode 偏移、无效规则、禁用、输出上限和 Worker 超时清理。无头 Chromium 核对样式、排序、无效正则期间继续接收、原样 HEX 和长记录展开页。真实桌面按专项验收。
- 接收静默分帧（DISP-09）可为当前会话选择收块间隔，保留既有包边界。包时间标明门限、来源及分辨率，字节数沿用实际留存范围。单测核对阈值包含关系、时钟粒度变化和冻结快照的边界保留。无头 Chromium 核对切换门限、按源时钟分包及同一 Raw 订阅。真实桌面和设备端时间精度继续专项验收。
- 长记录折叠（DISP-19）保留长度、缺片和错误，展开时逐页生成内容。单测核对完整 64 位长度、字节缺口、发送错误及 UTF-8 跨页。浏览器复验接收突发逐页等于原数据、消息的未留存片段和大型回放引用。真实桌面和签名传输对端待候选验收。
- 接收记录编号与定位（DISP-14）区分显示行、显示包和原事件。单测覆盖全宽事件号、重复来源、已淘汰范围和发送回执替换。浏览器验收检查按三种编号跳转、复制定位号、解除显示筛选后回到原事件，以及清空显示后的失效提示。录制实机与真实桌面剪贴板待候选验收。
- 接收查找与过滤（DISP-12）支持按 RX/TX 和正则或 HEX 命中显示或隐藏记录。单测核对双向连续性、跨记录区间和超限回退。无头 Chromium 核对方向切换、跨记录正则命中、可见字节统计、无效请求回退与原订阅保持。真实桌面和录制对照待同一候选验收。
- 多格式复制（DISP-13）以相同的 HEX 或 ASCII 原字节选区生成文本、HEX、带时间戳文本、C 数组、Python bytes 和 Base64。定向测试核对同一选区的六种结果、跨事件 UTF-8、可切换解码及时间来源。真实桌面剪贴板仍待同候选验证。
- 协议字节分色（DISP-08）在分帧、只读回放和报文构造共用字段预览。帧头、地址、长度、负载和校验可分色，选择字段可查看值、原始字节及范围。单测核对共用字节与 64 位偏移，无头 Chromium 核对键盘操作、录制来源以及解析失败回到原字节。真实桌面和发行继续验收。 [专项验收](./acceptance.md#协议字节分色disp-08)

- 选区导出（DISP-20）在工作台字节选区提供浅色或深色 HTML 和 SVG。HTML 保存整段，SVG 每页最多 1024 字节。单测核对转义、精确偏移、短末页、来源失效和取消保存。无头 Chromium 用实际跨事件选区核对文件名、范围及字节。配对 Chromium 用独立 Host 的两条 RX 事件，按 CLI Raw 结果复验 420 像素窗口中的 4 字节选区以及实际的深色 HTML 和浅色 SVG 下载。本地收据位于 `.cache/evidence/receive-selection-browser/accepted/receipt.json`。真实桌面保存和发行继续验收。 [专项验收](./acceptance.md#接收选区导出disp-20)
- 多进制数值解释（DISP-03）接入 HEX 与 ASCII 选区。单测核对跨记录的连续原字节、断档拒绝、64 位整数、浮点负零、无穷和 NaN。无头 Chromium 用实际接收视图对照 ASCII 选区、源偏移、位宽和端序切换。真实桌面选区仍待同候选复验。
- ANSI 本地键入回显（TERM-09）按会话显式开启。无头 Chromium 对照按键实际发送字节、退格、独立设备回显和 ANSI 彩色导出，并核对关闭或冻结时清除本地输入。单测核对 Unicode 组合字符和留存上限。实际无回显串口设备以及真实桌面仍待同一候选复验。
- ANSI 的 POSIX shell 设置（TERM-12）按可写会话选择 TERM、COLORTERM 和行列。无头 Chromium 核对自定义与当前尺寸、非法 TERM 拒绝、显式插入和 Enter 独立发送。本机 POSIX sh 对照单色和真彩色两组环境变量。仍待实际设备的 shell 启动脚本与平台验收。

### M5 已有实现与待验

- 设备文件系统（XFER-06）四目标软件验收通过。原生桌面和真实配对浏览器复核签名市场安装、目录与二进制读取、排他新建和显式删除。实际 MicroPython 复核 FAT、LittleFS v1 和 v2 的 4 KiB 读写与保护。真板、公开市场分发和正式安装待验。 [四目标专项](./acceptance.md#设备文件系统四目标验收) · [交付 PR #230](https://github.com/YanChao001/serial-workbench/pull/230)

- 传后校验（XFER-05）四目标软件验收通过。隔离原生桌面比对同一会话的真实保存文件，独立 TCP 对端核对同名同范围单次重传。签名首方包和独立签名市场参考包均通过。独立物理串口对端、公开市场实际分发和正式签名安装继续验收。 [四目标传后校验](./acceptance.md#传后校验四目标验收) · [交付 PR #228](https://github.com/YanChao001/serial-workbench/pull/228)

- 专业频谱（VIZ-04）随 #80 提供 FFT、逐窗瀑布图和直方图。金样、Chromium 与签名 Host 四目标覆盖采样率、主峰、缺样和分箱。独立设备实录与市场发行待验。 [PR #80](https://github.com/YanChao001/serial-workbench/pull/80) · [四目标验收](https://github.com/YanChao001/serial-workbench/actions/runs/45615772681/attempts/2) · [频谱验收](./acceptance.md#专业频谱瀑布图与直方图viz-04)

- 高级统计（VIZ-05）随 #80 按样本位置或固定时钟划窗。计算与无头用例核对半开边界和两类空窗，四目标签名 Host 核对缺样。独立实录与市场发行待验。 [专项验收](./acceptance.md#高级统计窗口viz-05)

- XY 与散点（VIZ-06）先随 #67 支持同帧配对，#80 增加时钟校准、漂移修正和可追溯插值，#82 接通实时及回放样本。连接或权限失效收回样本和报告。签名 Host 与样本交接通过四目标。独立设备和发行待验。 [专业 XY 验收](./acceptance.md#专业跨源-xy-与李萨如viz-06)

- MDF4（VIZ-13）随 #80 支持实时及回放字段导出 MDF 4.10。四个桌面目标均通过原生保存验收，四种格式的桌面文件与实际 MCP 输出一致，MATLAB R2025b 已读回 MDF4。公开市场和正式签名安装待验。 [交付 PR #232](https://github.com/YanChao001/serial-workbench/pull/232) · [四目标验收](https://github.com/YanChao001/serial-workbench/actions/runs/47703241426/attempts/2) · [MDF4 专项验收](./acceptance.md#mdf4-专业导出viz-13)

- 字段标定（PROTO-16）随 `2fa2d8dd` 合入。Windows、Linux 和两种 macOS 架构的签名市场包均完成来源认可、执行授权、实际标定和随包字段回归。Windows 原生 Host 用 COM5 短接回环取得实际 Raw 字节，按给定参考点核对原码、版本和反构造。独立设备、公开市场和正式签名安装待验。 [交付 PR #234](https://github.com/YanChao001/serial-workbench/pull/234) · [四目标门禁](https://github.com/YanChao001/serial-workbench/actions/runs/47717336539/attempts/1) · [字段标定专项](./acceptance.md#字段标定proto-16)

### 待合入候选

LOG-03 的 SQLite 导出候选 `cceb2f06` 已提交 PR，当前暂停。Windows 本机专项用独立签名包导出并读回 1,200 条录制。四目标原生桌面作业通过，四个 Rust 作业因同一处 Clippy 检查失败而跳过 SQLite 专项。恢复时先定向复验 Rust 检查，再按候选核对四份 SQLite 收据。软件验收仍为进行中，串口实录和正式发行待验。 [待合入 PR #236](https://github.com/YanChao001/serial-workbench/pull/236) · [候选 CI](https://github.com/YanChao001/serial-workbench/actions/runs/47738687095)

## 验证基线

| 已合入范围          | 可复用的证据                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| ------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| M0–M1b              | 独立 Host、GUI/CLI/MCP、基本收发、工作区、录制与只读回放已有软件证据。现场 COM14 回环是开发版定向复测。 [基座](https://github.com/YanChao001/serial-workbench/pull/40) · [现场复测](https://github.com/YanChao001/serial-workbench/pull/44) · [工作台修复](https://github.com/YanChao001/serial-workbench/pull/47)                                                                                                                                                                                                                                                                                         |
| M2 A 与 B           | 正式包、固定 runtime 布局、可信安装与执行信任、运行监督及公开 SDK 已交付。四目标真实桌面验证签名终端关窗持续录制、重开补读和撤权。Windows 通过真实打开、保存和焦点检查。 [A](https://github.com/YanChao001/serial-workbench/pull/48) · [B](https://github.com/YanChao001/serial-workbench/pull/49) · [B 四目标 CI](https://github.com/YanChao001/serial-workbench/actions/runs/44681253676)                                                                                                                                                                                                                |
| M2 C                | 终端、图表和自动化三个签名参考包通过四目标验证。实际 Debian x64 与 macOS 两种架构在断网环境安装，并用安装后的程序运行三包。 [PR #50](https://github.com/YanChao001/serial-workbench/pull/50) · [四目标 CI](https://github.com/YanChao001/serial-workbench/actions/runs/44705059778) · [Debian](https://github.com/YanChao001/serial-workbench/actions/runs/44618907763/job/135895042980) · [macOS arm64](https://github.com/YanChao001/serial-workbench/actions/runs/44625635016/job/135918712553) · [macOS x64](https://github.com/YanChao001/serial-workbench/actions/runs/44627559546/job/135925452105) |
| M2 配对浏览器与 LAN | 真实配对浏览器验证活动跟随、暂停、接管和授权边界。双 Host 验证会话共享、按客户端接管、断线结算、重连取回执，以及 Windows 原生双端读回与草稿归属。M2 软件出口完成。 [PR #51](https://github.com/YanChao001/serial-workbench/pull/51) · [PR #52](https://github.com/YanChao001/serial-workbench/pull/52) · [LAN 四目标 CI](https://github.com/YanChao001/serial-workbench/actions/runs/44829397705)                                                                                                                                                                                                          |
| M3 签名协议事务     | 验证独立租约、竞争写入、取消、按源时钟归属迟到应答及 GUI/CLI/MCP 的录制一致性。Ubuntu 在隔离网络运行六个软件场景和 T06 的 600 秒负载。Windows 本机另有签名解析器、快慢 Raw 读者和录制并行的 T06 证据。 [PR #53](https://github.com/YanChao001/serial-workbench/pull/53) · [四目标 CI](https://github.com/YanChao001/serial-workbench/actions/runs/44853898708)                                                                                                                                                                                                                                             |
| 串口监听参考包更新  | 同一签名来源的 `0.1.1` 到 `0.1.2` 原地升级保留启用及执行信任，正文直接显示收发数据。 [PR #54](https://github.com/YanChao001/serial-workbench/pull/54) · [四目标 CI](https://github.com/YanChao001/serial-workbench/actions/runs/44859539929)                                                                                                                                                                                                                                                                                                                                                               |

### 验收边界与未决问题

- Windows COM5 的 TX/RX 短接回环已有实机证据，覆盖 115200 8N1 的持续收发、录制与崩溃恢复。软件场景继续用 Virtual Echo、PTY、双 Host、故障注入和隔离 CI 验证。独立物理双机、其他适用设备、72 小时实跑和缺 WebView2 的断网实装待具备条件后验收。 [持续串口验收](./acceptance.md#windows-串口持续收发与录制) · [实机崩溃恢复](./acceptance.md#windows-com5-实机恢复)

- 历史 Windows x64 NSIS 验证覆盖固定 Node 与伴随程序。M6 仍需提供同一离线候选的生效配置、内置 WebView2 安装材料和安装包摘要，并在缺 WebView2 的独立环境断网实装与首次启动。该环境尚未就绪。 [安装与发行验收](./acceptance.md#安装与发行验收)
- Windows 两台物理机在 IPv4/IPv6 互换 LAN 角色、目标设备、最低系统、正式签名和三平台各 72 小时长稳均待 M6。既有回环、虚拟设备和组合负载证据沿用各自范围。完整进程树峰值 RSS 与全局 CPU 仍按候选和适用负载收集。
- 已打开的插件视图实时更新语言（UX-13）、只读回放的变速/单步/断点（LOG-08）、图表与原始数据的交叉定位以及 Windows portable 程序目录模式（UX-11）继续按各自阶段验收。
- Windows 10 22H2 的产品目标仍适用，正式发行前保留对 Node 上游支持冲突的确认。 [分发契约](./contracts/runtime-distribution.md#windows-10-的供应商支持冲突)

## 阶段路线

| 阶段   | 交付边界                                                                                                                  |
| ------ | ------------------------------------------------------------------------------------------------------------------------- |
| M0–M1b | 契约与独立 Host 基座，系统串口、PTY、Virtual、三入口收发、录制回放和工作区。                                              |
| M2     | 可信 Node、Web UI、worker、离线 runtime、三个参考包、配对浏览器与 LAN 双 Host 软件验收。                                  |
| M3     | 用公开 SDK 和真实参考场景验证协议协商、预算、升级和故障恢复，冻结 v1。 [冻结前验收](./acceptance.md#m3-契约冻结)          |
| M4     | 交付终端、协议、图表、自动化、传输网络与诊断内置能力。                                                                    |
| M5     | 交付专业设备、烧录和分析插件、市场收录分发与离线工具。M4/M5 按需求 ID 选择独立对端及失败、取消场景。                      |
| M6     | 入口核对前序软件证据。出口逐项通过 [T01—T14](./requirements.md#附件验收方案与功能映射) 的适用实机、平台、长稳与发行验收。 |

平台和适配器见[需求的平台目标](./requirements.md#平台目标)。公开部署、公开发布及会自动公开 Release 的触发条件见[交付检查](./development.md#交付检查)。已完成切片的逐轮记录从 Git、对应 PR 和 CI 回看。
