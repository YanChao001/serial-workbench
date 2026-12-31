# 串口连接与设备验收

[专项验收目录](../acceptance.md) · [测试环境](../testing.md) · [需求账本](../feature-status.json)

[端口枚举与友好名](#端口枚举与友好名conn-01) · [串口热插拔](#串口热插拔conn-02) · [设备身份与重绑定](#设备身份与重绑定conn-03conn-18) · [收藏与最近连接](#收藏与最近连接conn-04) · [多端口并行](#多端口并行conn-05)

[自动重连](#自动重连conn-07) · [在线配置恢复](#在线配置恢复conn-16) · [连接故障与系统引导](#连接故障与系统引导conn-08conn-09) · [连接时序编排](#连接时序编排conn-10) · [虚拟串口对](#虚拟串口对conn-11) · [无硬件配置与设备回归](#无硬件配置与设备回归) · [RS-485 方向控制](#rs-485-方向控制line-09)

## 无硬件配置与设备回归

[#1750](https://github.com/YanChao001/serial-workbench/pull/1750) [设备行替换](../../e2e/browser/connection-notice.spec.ts)。按住 Peer A，目录更新为同位置的 Peer B，分别静止和横移 1 像素后松开。列表保持打开，Esc 后仍选中 Virtual serial，原草稿保留。重新明确点选才能切到 Peer B，全程无连接和发送。

[#1748](https://github.com/YanChao001/serial-workbench/pull/1748) [无线串口](../../e2e/browser/connection-notice.spec.ts)。820 像素中文深色和 460 像素英文浅色窗口，按右方向键展开后聚焦模拟端口。组字取消与 229 尾键不关闭列表。按住 Esc 只退回无线父项，松开再按回到「工作区菜单」。设备仍为 Virtual serial，草稿保留，无连接、无发送。枚举失败与恢复后分别按左方向键，紧接 Esc 即可关闭父菜单。复验[接收区复制子菜单](../../e2e/browser/receive-context.spec.ts)的原字节选区和[全屏应用菜单](../../e2e/browser/immersive-focus.spec.ts)的独立退出。

[#1741](https://github.com/YanChao001/serial-workbench/pull/1741) [波特率预设](../../e2e/browser/business-dropdowns.spec.ts)与[在线参数](../../e2e/browser/configuration-events.spec.ts)。离线输入 31250，按住回车或 Esc 重新展开，重复键不得改成高亮的 1200 或关闭新列表。重新按 Esc 仅收起列表，Tab 到数据位，再按 Esc 返回参数入口，摘要仍为 31250。工作区点名称框后焦点留在该框，不打开设备、不保存工作区。[方向键和组字](../../src/features/workbench/serial-configuration-fields.test.tsx)保留连续浏览，只有独立回车选中一次。在线草稿 57600 在重复回车和退出预设后保留，未主动应用时不提交配置。

2026-12-13，[PR #379](https://github.com/YanChao001/serial-workbench/pull/379) 在 Windows x64 使用注入设备目录、受控 Host 和无头 Chromium 验证下列软件行为。初次配置组合见 `3072ffbd`，后续按下列用例补测。

- **CONN-01/08。** 复核[同型号设备](#端口枚举与友好名conn-01)原始字段、两份窗口收据和两份日志，摘要与记录一致。本轮使用历史文件，未查询系统串口。设备库和诊断 50 项通过。[手动重试](../../src/features/workbench/workspace-layout.test.tsx)另验占用、系统拒绝、驱动受阻、断开和未找到五种故障。检查原因、操作步骤及只重试原目标一次，恢复后旧提示消失。缺少端口时只建议检查驱动，不推断缺失原因。
- **CONN-02/03/18。** [身份与目录](../../crates/host/tests/device_identity.rs)和[运行时](../../crates/host/tests/device_runtime.rs)分别通过 23、29 项。检查拔出、重插、缺失和重复序列号、换口、跨 Host 同名。重绑在接纳后、提交前交换端口再换回，旧请求均被拒。420 和 1,240 px 下确认所选目标、比较依据和保存条件。
- **CONN-05。** [Host IPC](../../crates/host/tests/device_runtime_host.rs)默认 12 项通过，另有 6 项单独运行。核对两个客户端竞争同一修订、另一端口独立发送与读回、关闭一路后另一路可用。工作台切换标签后分别核对发送目标。
- **SESS-07。** [Host 只读控制](../../crates/host/tests/control_state.rs)验证提交修订、发送、DTR、BREAK、排空与清空。[工作台发送](../../src/features/workbench/send-panel.test.tsx)和[线路控件](../../src/features/workbench/session-controls.test.tsx)禁用对应操作。[真实 MCP 进程](../../crates/mcp/tests/stdio_roundtrip.rs)通过 `sdk_stdio_read_only_blocks_writes_and_controls_until_explicit_release`。注入受控回显后锁定会话，发送、DTR、BREAK 与改参均返回 `READ_ONLY`，配置快照不变，后端零调用。按当前修订解除后，显式发送 `OK` 仅写一次。范围限于本 Host 管理的会话，外部旁路监听和实体复位另验。
- **LINE-01。** [串口参数](../../src/features/workbench/serial-configuration-fields.test.tsx)和[会话操作](../../src/features/workbench/session-controls.test.tsx)覆盖常用档位、自定义、输入边界和提交回执。[Windows DCB](../../crates/host/src/device/serial/windows.rs)使用受控驱动检查 250000、上限、越界零调用，以及请求 1500000 确认读回 921600 的差异。实际线速用仪器另测。
- **LINE-02/03/04。** [控件用例](../../src/features/workbench/session-controls.test.tsx)覆盖 5-Mark-1.5、6-Space-2、7-Even-1、8-Odd-2 和 8-None-1。每组核对三个控件、提交前零请求、唯一配置请求的目标与修订、最终读回一致才保存。[虚拟后端](../../crates/host/src/device/virtual_backend.rs)和 [Windows 参数映射](../../crates/host/src/device/serial/windows.rs)分别验证枚举与驱动调用参数。实际适配器支持的组合及线上波形留到实机验证。
- **LINE-01 至 LINE-04 联测。** [Linux PTY 实测](https://github.com/YanChao001/serial-workbench/actions/runs/49076225689/job/150960835487)以 250000 8N1 打开，在线请求 1500000 7E2。独立从端通过 `TCGETS2` 读到双向 1500000、8N2。逐字段回执确认波特率和停止位，拒绝数据位与校验。按 8N2 重提后全部确认。再请求 9600 5N1.5 被拒，内核保留原参数。用[原生 PTY 用例](../../crates/host/tests/pty_roundtrip.rs)复验。

- **LINE-06 置线结果未知。** [受控 DTR 用例](../../crates/host/tests/control_state.rs)在连接后 137 毫秒模拟应答丢失。首条断线通知须同时给出 `disconnected` 和 `control_unknown`，同一修订的快照与投影一致。阻塞后端清理 800 毫秒，再推进 500 毫秒，在线时长都应保持 137 毫秒。[四目标 `lan-write` 专项](https://github.com/YanChao001/serial-workbench/actions/runs/49265966549)已逐目标核对，保留 `lan-write-line-unknown.log`。
- **LINE-05/06。** [Host 仲裁](../../crates/host/tests/control_state.rs)和[工作台控件](../../src/features/workbench/session-controls.test.tsx)分别核对无流控、RTS/CTS、DSR/DTR、XON/XOFF。占用的控制线在提交前被禁用，直接调用也在后端置线前被拒绝。Windows 受控 DCB 读回核对 XON、XOFF 为 `11`、`13`（十六进制）。[Linux 内核 PTY 与驱动专项](https://github.com/YanChao001/serial-workbench/actions/runs/49072970042/job/150950600829)通过。接收 XOFF 后，独立从端写入返回 `WouldBlock`，原生写入仍未完成。收到 XON 后同一写入完整交付 `OK\r\n`。[Linux](https://github.com/YanChao001/serial-workbench/actions/runs/49072974269/job/150955667488) 和 [macOS](https://github.com/YanChao001/serial-workbench/actions/runs/49072974269/job/150955667402) 的原生单测也验证了启用时必须读回正确的控制字符。
- **LINE-06。** [MCP stdio](../../crates/mcp/tests/stdio_roundtrip.rs) 的 `sdk_stdio_virtual_line_control_reports_readback_conflict_and_recovery` 启动真实子进程，使用注入的虚拟回显端。检查 DTR、RTS 的置位、流控占线冲突、释放后复位与终态读回。工作台只在即将打开串口时提示可能复位，复用会话或选择虚拟端口不提示。实际复位和电平留待接线测量。
- **LINE-16。** [控制回执](../../crates/host/tests/control_state.rs)与[队列观察](../../crates/host/tests/session_observability.rs)共通过 23 项，覆盖在途写入、清空的方向和范围、未知缺口及历史不改写。驱动队列为零时，仍可出现排空取消或超时且结果未知。[只读浏览器夹具](../../e2e/browser/m1b-observability.spec.ts)从 37 B 变到 0 B 后停止查询，无清空、排空或等待应用队列的请求。[组件](../../src/features/workbench/session-queue-wait.test.tsx)另验超时、停止、换代和撤权。

## 等待与超时（LINE-17）

[#1611](https://github.com/YanChao001/serial-workbench/pull/1611) [在线参数](../../e2e/browser/configuration-events.spec.ts)的波特率、读取等待以及 [RS-485 换向延时](../../e2e/browser/rs485.spec.ts)分行粘贴后保留分隔，标明错误。[网络参数](../../e2e/browser/plugin-transport.spec.ts)覆盖 TCP、UDP、WebSocket、RFC 2217 的端口，TCP 客户端输入分行端口后按 Enter 不得请求连接。

工作台与 MCP 按同一动作、同一会话代次核对。下表字段均以毫秒为单位。Host 的 `DurationMs` 用十进制字符串，首方 Node 的分帧和应答参数用整数。MCP 按当前授权和已启用包的动作目录传参。客户端停止等待后按原操作 ID 查终态，不自动补发。

| 入口与字段                          | 起算点                                                           | 到期与取消                                                                                                                                                                                                                 |
| ----------------------------------- | ---------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 连接配置 `readWaitMs`               | 每次调用后端读取，单轮最多 20 毫秒                               | 空读后继续检查控制请求和关闭信号。后端可提前返回或合批，空读不代表断线。                                                                                                                                                   |
| `session.tx.queueWaitMs`（可选）    | Host 登记已接纳的发送起，到取得队列执行权                        | 到期为 `interrupted`，发送回执为 `rejected`，错误码为 `QUEUE_TIMEOUT`。排队中取消为 `cancelled`，两者都不写设备。工作台手动发送未设置此项。队列面板的 `tx.waitBoundary` 从接纳起等指定前缀结算，超时或取消只结束这次等待。 |
| `session.tx.writeWaitMs`            | 后端实际开始写入前，排队不扣减。工作台手发按线路估算或使用固定值 | 到期请求后端取消。核对 `WRITE_TIMEOUT`、已接受与未知范围。用户取消不撤回已写字节，全部已接受仍可成功，无法判定则为 `unknown`。                                                                                             |
| 分帧 `idleTimeoutMs`                | 同一时钟及精度下，相邻非空 RX 块的源时间差                       | 间隔达到阈值才确认空闲。仅按空闲分帧时，扫描末尾无后续块的残段计入未完成字节。取消停止扫描，不改变 Raw。                                                                                                                   |
| 自动化与 Modbus `responseTimeoutMs` | 同一源时钟下，完整写入的 `tx` 回执到匹配应答最后一块 RX          | 等于阈值仍准时。支持 `lateResponseWaitMs` 的动作可单列迟到应答，仍为 `response_timeout`。取消后停止后续步骤，由 Host 结算已接纳子操作。                                                                                    |
| 已保存串口绑定 `reconnectBackoffMs` | 断线后旧持口和租约清理完成起，仍可重试时从打开失败结算后重新计时 | 间隔翻倍至 `maxDelayMs`，最多尝试 `maxAttempts` 次。到期后重新核对身份才打开。显式停止、关闭或撤权后停止重试，换代不重发旧队列。                                                                                           |

用[受控时钟](../../crates/host/tests/control_state.rs)让排队 5 毫秒到期，再让另一笔等待 15 毫秒后取得完整的 7 毫秒写入预算。用[分帧用例](../../scripts/reference-framing.test.mjs)和[应答用例](../../scripts/reference-automation.test.mjs)分别核对阈值、时钟变化与迟到结果。按[自动重连](#自动重连conn-07)复验退避、换代与停止。

[应答边界](../../scripts/reference-automation.test.mjs)将 TX 时刻设为 1 毫秒，主期限和额外观察窗口各 50 毫秒。RX 在第 51 毫秒仍准时，晚 1 纳秒计为迟到。第 101 毫秒仍保留迟到范围，再晚 1 纳秒不再归入本次应答。同一来源的快速回显可在写入回执之前到达。八种时序都只提交一次发送并释放租约。

[真实 MCP 子进程](../../crates/mcp/tests/stdio_roundtrip.rs)在同一会话取得独占租约，普通发送不带租约 ID。排队 100 毫秒到期，操作返回 `interrupted`，发送结果为 `rejected` 与 `QUEUE_TIMEOUT`。1 秒后端写入预算未动用，接受与未知范围均为空。释放租约不会补发过期请求。再次明确发送时，虚拟后端只收到一次 `OK`。定向复验用 `sdk_stdio_queue_timeout_does_not_write_after_exclusive_lease_release`。

## 设备信息来源（DIAG-03）

**软件验收通过。** 主线 `55c81028` 通过设备库 31 项、SCPI 应答解析 8 项、平台引导及 SCPI 无头浏览器 11 项。设备库核对目录过期、重名端口、拓扑和筛选，诊断从历史记录读取身份、电压和电流，未触发额外发送。[四目标 Host 专项](https://github.com/YanChao001/serial-workbench/actions/runs/50170428707)逐目标核对身份和直流电压两份日志，覆盖分段应答及读权限撤销。设备目录只呈现平台可提供的元数据，macOS 仅显示 IOService 类名。真实适配器驱动、拓扑、仪器接线与示值另验。

**仪器自报信息。** 安装并启用 [SCPI 身份插件](../../packages/plugin-sdk/README.md#scpi-仪器识别与-at-状态回放)，为当前会话授予读取权限。在已打开的会话里进入「诊断 → SCPI 仪器识别」，输入已有 `*IDN?` 的成功 TX 回执序号，或选择「最近匹配的查询」，再点「读取应答」。工作台从当前会话、Host 实例和配置的留存记录倒查已确认的 `*IDN?`，跳过后续无关发送。未找到时清空旧序号与结果。检查厂商、型号、仪器序列号、固件版本和首末 RX 事件号。输入变更、撤权或换代后不得沿用旧结果。

只解析独立一行查询之后的第一行四字段应答。用 [Node 测试](../../scripts/scpi-identity.test.mjs)验证跨页、断档、配置变化、另一条命令和长度边界，用[模拟工作台](../../e2e/browser/scpi-identity.spec.ts)验证诊断不发送字节。[四目标 `90f7545d`](https://github.com/YanChao001/serial-workbench/actions/runs/50086689921) 的 [Host 联测](../../crates/host/tests/client_parity/scpi_identity.rs)已验证半行拒绝、完整应答和撤权。[Intel Mac `efcf37dd`](https://github.com/YanChao001/serial-workbench/actions/runs/50104350631) 修正安装等待后再次通过。异步上报可能穿插在查询和应答间，结果仅供人工核对，不用于自动重绑或烧录。真实仪器及不同厂商格式另验。

[#1604](https://github.com/YanChao001/serial-workbench/pull/1604) [无头复验](../../e2e/browser/scpi-identity.spec.ts)覆盖身份、电压和电流。21 位事件号、前导零和分行数字均禁用读取，保留错误输入。合法序号按 Enter 读取一次，组字和按住不重复。历史查询跳过后续无关命令，撤权隐藏结果，未触发额外发送。

**仪器直流读数。** SCPI Identity 0.2.0 在「诊断 → SCPI 直流测量」按已确认的 TX 查询留存应答。选择 `MEAS:VOLT:DC?` 或 `:MEASure:CURRent:DC?` 的发送事件，或用「最近匹配的查询」选择两类直流查询中最新的一笔，跳过身份查询与其他命令。核对电压、电流分别标为 V、A，科学计数法和末位零保持原样。核对首末 RX 序号，修改 TX 或撤权清空旧结果。测量对象取决于仪器接线，不能将仪器历史读数或 USB 描述符认作当前设备的实际供电值。

运行 `node --test scripts/scpi-identity.test.mjs` 和 `pnpm test:ui e2e/browser/scpi-identity.spec.ts`。在 `remote-serial-scpi-measurement.log` 核对隔离 Host 对分段电压应答的先拒后读，写权限已撤回，只有一次测试查询。实机另核对接线、量程、仪器显示和采样时刻。

**隔离 Host。** 在 `remote-serial` 专项检查 `remote-serial-scpi-identity.log`。测试使用本地归档，在临时配置中安装、确认执行、启用插件。测试客户端发送一次 `*IDN?` 后撤销写权限。受控对端先返回半行，插件应报告不可识别。补齐后核对四个字段、首末 RX 序号和不变的流游标。撤销读取权限后再调用应被拒绝，对端始终只收到测试客户端的一次写入。

在工作台「诊断」中，用端口旁的身份按钮核对当前 Host、制造商、驱动、端口序列号、VID/PID 和拓扑路径。仅显示目录已有字段。与设备库共用指纹解释和同一 Host 内的重号提醒，不查询下游固件。目录过期时收起身份详情并暂停手动打开。换到另一个 Host 后，即便设备 ID 相同也不能使用旧的重试目标。用[平台引导测试](../../e2e/browser/platform-guidance.spec.ts)核对中英文、Enter 展开、Esc 返回按钮、无额外设备查询或连接。

在线设备搜索框按 ↓ 聚焦当前可见选择。列表用 ↑/↓ 或 Home/End 切换设备详情，Tab 离开列表。同名端口按 Host 和设备 ID 区分，切换不打开设备、不改变绑定。聚焦的设备行或详情标题随设备移除时，焦点回到搜索框并保留筛选词。设备重现不抢焦点。

**输入法筛选（UX-02、UX-14）。** 在[设备库用例](../../e2e/browser/workbench-tool-layout.spec.ts)用 Chromium 预编辑 `chuan`，核对筛选框显示拼音，列表和详情仍按原条件显示。取消后保留原选择，确认「串」后才按新词筛选。选词期间或按键带有键码 229 时，↓ 不移动焦点，Esc 不清空筛选或关闭面板。确认筛选词后，按一次 Esc 清空并恢复原选择，松开再按才关闭。用[组件测试](../../src/features/workbench/device-library.test.tsx)核对组字时设备移除、重现及未完成组字就失焦。

在线设备支持按空格组合筛选端口、描述、制造商、驱动、Host ID、设备 ID、连接类型、端口序列号、十六进制 VID:PID 和拓扑路径。核对列表和拓扑树只显示匹配设备，无结果时清空详情。同一主机有多个串口报告完全相同的非空序列号时，详情提示核对端口名和路径。筛选隐藏其他端口后仍提示，目录过期或重复消失时撤回。清空筛选后恢复上次明确选择，筛选期间不打开端口、不改变重绑候选。

[#1593](https://github.com/YanChao001/serial-workbench/pull/1593) 在[设备库](../../e2e/browser/workbench-tool-layout.spec.ts)模拟同一 Host 下两个 COM5，设备 ID 仅末位不同。420 像素宽窗展开深层串口拓扑，端口与在线列表共用完整目录的来源和选中样式。筛选隐藏其中一项时保留另一项的来源。重排后保持选择，移除焦点所在端口后返回筛选框，重名解除后恢复单行。全程没有连接请求或工作区写入。

设备库按当前条目的连接类型和 Host ID 标明来源。在线列表重名时显示 Host ID，同一 Host 内仍重名时显示设备 ID。选择两个同名端口，核对制造商和驱动随选择刷新。重排目录后保持原主机和设备，重名消失后恢复单行显示。串口身份中的端口序列号、VID/PID 和拓扑路径来自枚举指纹。核对重绑时，两侧应使用相同的字段含义。USB 转串口适配器的序列号不能用来推断下游固件串号。展开「串口拓扑」，用 Windows 位置路径、Linux sysfs 和 macOS IOService 路径分别核对同一 Host 的共享分支、端口选择和拔出刷新。点树中的端口只切换详情，不打开连接或重绑。设备目录过期时隐藏树，不透明标识仅保留原文。此视图只覆盖已枚举的串口及路径祖先。Windows 按系统报告显示驱动提供商和版本，Linux 仅从关联模块取版本，macOS 当前显示 IOService 类名。其他 USB 设备不在此树中。仪器自报信息和直流读数属于所选会话，不自动关联 USB 端口。

## 端口枚举与友好名（CONN-01）

[#1871](https://github.com/YanChao001/serial-workbench/pull/1871) 用 `right-docked device picker` 在 440 × 425 中英文窗口展开右侧导航。仅有模拟 COM42 和 TCP 时，列表由 272 像素收至与触发框同宽的 128 像素。焦点移到 TCP 后刷新并新增长名称端口，列表宽度与焦点不变。按 Esc 保持 COM42，重新选择 TCP 后名称保留词间距，关闭参数框回到打开按钮，零连接、零发送。`compact port picker` 在双倍像素密度核对同名长端口。两项尾号均完整可见，菜单不盖住右侧栏，取消保留 A，明确选择 B 并打开才请求 B。

[#1870](https://github.com/YanChao001/serial-workbench/pull/1870) `compact spacing and distinct device selection` 在 880、1120、1399 像素宽度核对中英文双会话。原先超过 12 个字符就占满 208 像素，现按实际内容占宽，`Virtual serial` 不超过 128 像素。长名称保留末尾编号，`compact port picker` 另验同名长端口的键盘定位与选择。

[#1639](https://github.com/YanChao001/serial-workbench/pull/1639) [连接栏](../../e2e/browser/connection-notice.spec.ts)用受控目录依次推送过期空清单、过期旧设备和有效空清单。只有最后一种显示「未发现串口」。过期时保留旧目标和禁连原因，刷新被拒时保留失败说明，原会话仍可用。中英深浅主题下按 Enter 重试，Esc 返回设备框，确认草稿不变、没有自动连接或发送。[录制视图](../../src/features/workbench/workspace-layout.test.tsx)的草稿详情不再把过期清单当作无设备。

[#1638](https://github.com/YanChao001/serial-workbench/pull/1638) 在[启动与断线用例](../../e2e/browser/host-unavailable.spec.ts)中延迟服务连接和草稿读取。[过期任务与真实失联](./host.md#host-数据库提交中断恢复sess-06)单独核对。[同一份空设备清单](../../src/pages/overview.test.tsx)在等待、已连接、失联时依次显示「服务连接中…」「未发现串口」「服务离线」。通知消退后仍可重试。恢复后显示设备，未选择连接前不打开端口。已连接后失联时，标签、设备说明与草稿保留，不能发送。另验[局域网重试](../../e2e/browser/lan-access.spec.ts)保留共享来源，检查中英、窄窗及键盘焦点。

[#1620](https://github.com/YanChao001/serial-workbench/pull/1620) 在[设备选择和无线菜单](../../e2e/browser/connection-notice.spec.ts)中让主动枚举持续被拒绝。只读重试用尽后，菜单内说明仍显示上次列表及本地化原因，不重复弹出通知。[连接日志](../../src/pages/overview.test.tsx)只记一次，不展示原始错误。Esc 返回触发按钮，权限恢复后重开清除提示。若先关闭再收到失败，通知不抢当前草稿焦点。已连接和未连接视图均保留草稿，不新增连接或发送。真正丢失连接按[服务断开](../../e2e/browser/host-unavailable.spec.ts)另验。

用[设备库用例](../../e2e/browser/workbench-tool-layout.spec.ts)在 420 像素中文和 1240 像素英文窗口切换同序列号设备。核对端口按钮和来源可见，缺失的厂商和驱动不沿用前一设备，展开长路径不撑宽工具窗，关闭身份详情返回原按钮。查看和切换期间不发起连接。

在目标系统运行 `cargo test --locked -p serial-workbench-host --test serial_backend`。用两只同型号适配器核对 Host 只读枚举，并在配对的工作台分别选中两个端口，比较端口名、友好名称、制造商和驱动。Windows 以 `Win32_PnPEntity` 的端口名称、制造商及按设备实例连接的 `Win32_PnPSignedDriver` 提供商与版本作为独立来源。Linux 按 tty 对应的 sysfs 和 USB 祖先取值。驱动名取自 `driver` 链接，仅在同一驱动的 `module/version` 有值时追加版本，缺失时只显示名称。`srcversion`、内核版本和固件版本不作替代。macOS 读取 IOKit 注册表。

在窄窗打开「设备身份」，核对可读的 USB 标识、序列号、拓扑与身份依据。按 Esc 返回详情按钮，再切换设备，核对两只设备各自的字段。用缺少制造商、驱动或 USB 字段的夹具复验摘要仍可用。最近连接使用同一身份浮层。枚举和查看期间从 Host 请求记录核对实际打开端口次数为零。 [端口发现](../../crates/host/src/device/serial/mod.rs) · [设备库测试](../../src/features/workbench/device-library.test.tsx)

2026-12-09 在 Windows x64 比对两只同型号 CH340。Windows 分别识别为 COM4 和 COM5，制造商为 `wch.cn`，驱动为 `wch.cn 4.0.2026.2`。真实 Host 的配对浏览器读取到两条不同设备 ID，名称、制造商和驱动逐字段匹配 CIM。基线已返回友好名称，设备库缺少该行且身份入口为原始 JSON。候选在 420 px 和 1,240 px 窗口显示正确的设备摘要与字段式身份详情，切换和展开期间工具窗保持 448 px 高，Esc 返回触发按钮。两轮打开串口请求均为零。

本机证据位于 `.cache/conn-01-port-metadata-20261208-192654Z/`。Windows 独立字段快照 `windows-ports.json` 的 SHA-256 为 `d5fcb95678d08d4c8aab7e7c75c440cbe14e759623305ca2deb0a4e6f8e898c6`。候选 420 px 和 1,240 px 收据的 SHA-256 分别为 `b4154750c83cb1b02a9bdbeb6e73e83728b98f05e6f04d9ed6519ac21024b5ab` 和 `80ec5c7f27e9000ff954ef68e1eeb8d78fb7bbf31b75be35723686f39285216d`。

Windows 原生枚举测试、39 项 Chromium 用例和 78 项组件用例通过。`browser-complete.log` 的 SHA-256 为 `1068afc6b998d0826d59e676ac1f86d974140a4e6c030911fba566fcc525d58c`，`unit-complete.log` 为 `2b85d53671510bc87e98992763352415bbe4b4006767342c56e499109d558fe2`。实机两只适配器均提供了驱动版本，缺失字段用组件与浏览器夹具复验。Linux、macOS 的实际设备字段及正式发行待验。 [交付与验收记录](https://github.com/YanChao001/serial-workbench/pull/318)

## 串口热插拔（CONN-02）

[#1800](https://github.com/YanChao001/serial-workbench/pull/1800) 在 460 像素窗口用模拟目录选中 COM5，按厂商筛选后用 ↓ 预览 COM4。刷新将 COM8 插到首行时，原先焦点仍在 COM4，选中和详情却跳到 COM8。现三者跟随同一主机和设备，清除筛选恢复 COM5。再用方向键选中 COM8，刷新重排保留选择，清空列表回焦搜索，恢复设备后不抢焦点。零连接、零发送、零工作区写入。

[#1719](https://github.com/YanChao001/serial-workbench/pull/1719) [连接栏回归](../../e2e/browser/connection-notice.spec.ts)在中英文窗口按住打开，依次推送同一虚拟端口的过期和有效目录，等到按钮禁用再启用后松手。没有连接请求，草稿仍在，焦点回到设备选择器。再次明确按 Enter 才打开一次，全程零发送。

[#1641](https://github.com/YanChao001/serial-workbench/pull/1641) [设备库](../../e2e/browser/workbench-tool-layout.spec.ts)在 420 像素宽度接收过期空清单和旧设备，切换在线与最近连接，确认提示保留且没有误报离线。手动刷新遇忙时只在设备库显示一次，重试等待中再按 Enter 不重复枚举。恢复后保留筛选和选择，焦点回当前页签或留在用户已转到的搜索框。核验无障碍报告及零连接、发送和工作区写入。[收藏与重绑](../../src/features/workbench/device-library.test.tsx)显示在线状态未知，恢复后需重新选择候选。以上使用受控对端。

按[平台目标](../requirements.md#平台目标)分开验收。Windows 在同一 Host 连续拔插适配器。Linux 与 macOS 用受控设备目录验证拔出与重插，用独立 PTY 验证系统挂断与恢复。记录身份来自系统还是测试夹具。

打开设备库，选中仍在线的另一端口。目录变化后，列表在原位更新，选择和窗口边界保持稳定。使用中的端口拔出时，原会话应报告断开。重新插入后按重连策略确认身份及会话恢复。记录从系统发现变更到界面显示的时间、失败重试和额外打开次数。分别列出主动枚举、自动重连和物理拔插。

软件回归复用 `cargo test --locked -p serial-workbench-host --test device_runtime --test device_runtime_host --test device_identity` 验证自动枚举投影，覆盖目录失败保留上次状态及恢复。`pnpm exec vitest run src/providers/host-controller.test.ts src/providers/host.test.tsx` 固定首次列表与订阅之间、显式枚举与增量之间的竞态。`pnpm test:ui e2e/browser/workbench-tool-layout.spec.ts` 在已打开的设备库模拟目录失效、拔出、恢复与重插，核对相同工具窗边界、所选在线端口及无额外显式枚举和打开端口请求。 [控制器回归](../../src/providers/host-controller.test.ts) · [浏览器用例](../../e2e/browser/workbench-tool-layout.spec.ts)

2026-12-09 Windows x64 验证候选 `1a075913`。基线的两个受控时序均复现旧端口残留。候选通过 44 项 Rust、127 项组件和 29 项 Chromium 用例。与本机回放同一封存录制的 LAN 用例缺少双 Host TLS 收据，按既有条件跳过。真实配对浏览器读取 COM4、COM5，三次目录读取由过期恢复到新鲜。目录稳定后观察 1.6 秒，无额外目录读取和串口打开。实机连续拔插、跨平台和正式发行待验。 [交付和验收记录](https://github.com/YanChao001/serial-workbench/pull/319)

本机证据位于 `.cache/conn-02-directory-refresh-20261209-0340/`。`baseline.log` 的 SHA-256 为 `1821bd346b5b295f9e865f7817e1088e4dbbc6e2e6d09172d7c814ac43256a9e`，`host.log` 为 `96b8d251ed34f27f1a38e0a06c6eb7443ee09b9c4cbc1122effd1eb34ca0d41d`，`unit-final.log` 为 `0a6fa7448a4cae9bd808d646b2f8ff1ae1eca466b912f821fcc2b49fd991e24e`，`browser-final.log` 为 `dcda5737c83ac43226f579910b2be8ecc5f05fdf31ba9f121b3a24c446bdadc5`，`actual-paired/receipt.json` 为 `3a5f945bd3e7b54bc3732b5540fd451b210b93f15cc42de071f3a8637e1cc1aa`。

## 设备身份与重绑定（CONN-03／CONN-18）

[#1871](https://github.com/YanChao001/serial-workbench/pull/1871) 用 `saved device comparison` 在 420 和 1240 像素窗口打开重绑定列表，聚焦 COM4 后替换其设备身份。提示出现后，原选项位置和尺寸不变，回车不会选中已替换的设备。

[#1721](https://github.com/YanChao001/serial-workbench/pull/1721) [设备选择器回归](../../e2e/browser/workspace-workflow.spec.ts)让已保存的 COM99 缺席，视图改用不含端口号的长名称。在 320、420、520 和 820 像素中英文窗口用 F4 聚焦，检查原端口、未匹配状态的真实文字边界和当前标签名称宽度。悬停标题和辅助说明保留全名。目录过期后显示过期，恢复后再判定未匹配。菜单中的旧项不可选，另选普通 COM5 后焦点回到选择器，旧状态清除，零连接、零发送、零工作区写入。

[#1716](https://github.com/YanChao001/serial-workbench/pull/1716) [切换绑定](../../e2e/browser/workbench-tool-layout.spec.ts)在 420 px 中文深色和 1240 px 英文浅色下为绑定 1 选 COM4，再切到绑定 2。确认框默认聚焦取消，核对原绑定与候选端口。取消保留原稿，放弃后切换，再切回时未选。按住收藏切换绑定、按住保存遇到换板、长按回车移焦及组字均不得写入。显式保存或保存并继续只改绑定 1 一次，不打开串口或发送。[组件测试](../../src/features/workbench/device-library.test.tsx)核对取消后旧错误不影响同目标重试、设备或工作区回执不符保留草稿、卸载后旧保存入口失效。

[#1642](https://github.com/YanChao001/serial-workbench/pull/1642) 在[重绑下拉列表](../../e2e/browser/workbench-tool-layout.spec.ts)内聚焦 COM4，模拟同编号换板。变化项不可选，旧焦点按回车不能带入新板，COM5 仍可选。目录过期时关闭列表并聚焦「新设备」区域。同名端口按来源区分。恢复后明确重选并保存，核对一次工作区写入的绑定 ID、设备 ID 和指纹，未发起连接。中英文分别验证 420 和 1240 像素宽度。

**重绑选择失效。** 在设备库选择替换端口后让目录过期，保留缓存中的同一条目。核对重绑按钮和离开时的保存均不可用，先前登记的保存回调不能提交。目录恢复后即便端口名、设备 ID 和指纹都相同，也要重新选择。仅调整在线筛选条件不影响候选。用 `pnpm exec vitest run device-library` 复验。

**目录身份。** 用 `cargo test --locked -p serial-workbench-host --test device_identity directory_matches_rows_even_when_provider_ids_collide`。模拟提供方在同一轮给两只设备相同的临时 ID，原设备由 COM7 改为 COM8，另一只出现在 COM1。分别从只认识原设备、已认识两只设备开始，交换枚举顺序。核对唯一指纹对应的原工作台 ID 保持不变，两只设备 ID 不同，仅顺序变化时不发布目录更新。临时 ID 不能作为匹配结果的回填键。此用例只使用模拟描述符。

**打开回执。** [原生桥](../../src-tauri/src/host_bridge/connect_device.rs)和[工作台](../../src/providers/host.test.tsx)核对普通打开与连接序列。让 `session.get` 返回另一设备、另一会话、不同代次或早于打开回执的修订，均不得接入，修正后可重试。延迟回执到达时，若同代会话已变为只读，沿用最新权限；若已换代或关闭，保留当前状态，不显示连接成功。

在工作区保存两只同型号设备中的一只，打开「设备 → 已保存」。未选候选时可直接切换绑定。选另一只后对照 USB 位置、序列号及实际可用的身份字段，核对窗口和保存按钮位置固定。候选暂时移除或身份信息变化后，即使原信息恢复，保存也应保持禁用，提示重新选择。仅驱动说明或其他设备变化时保留选择。[中英浏览器用例](../../e2e/browser/workbench-tool-layout.spec.ts)核对重新选择前零写入、键盘确认后只保存一次，全程不自动连接。保存前后检查工作区修订与串口打开请求，确认仅明确保存才更新绑定，并在下一次显式连接使用它。

[受控目录回归](../../crates/host/tests/device_runtime.rs)在原设备改号时加入同序列号的另一台设备，刷新后移除后者，再刷新并模拟断线。即使指纹恢复唯一，只要目录分配的设备 ID 已改变，原会话就须提示重绑，保持原代次，自动尝试和额外打开均为零。目录未刷新或设备暂时缺失时继续等待。四目标 `connection-presets` 的 `reconnect.log` 同时核对正常改号、同 ID 显式确认和打开期间换口。

在[工作台回归](../../src/features/workbench/workspace-layout.test.tsx)中使当前端口进入 `requires_rebind`。工具栏提示复核身份，故障排查的「打不开连接」也不得直接重试。确认绑定或改选另一台设备后，须显式点击才打开选定设备，全程不发送。使用会话模板和连接序列时也核对同一限制。保留另一个端口的活动标签，在连接选择器中选回待重绑端口，仍须复核该端口的保存绑定。未绑定的其他端口可独立选择。确认后从任一标签都只能显式打开，不得自动打开或发送。

在[重连浏览器回归](../../e2e/browser/session-reconnect.spec.ts)中，用重复序列号触发身份复核。在[工作区启动面板](./clients.md#工作区打开与恢复sess-02)核对端口及读屏提示。确认前无法连接，确认后恢复手动连接，面板无横向溢出。同一绑定的多个视图共享确认，另一绑定即使指向同一端口也须独立复核。

用受控目录分别在接纳回执发出后、工作区提交前暂停重绑。交换两台设备的端口再恢复，核对旧请求被拒绝、绑定和修订不变。重新选择后只提交一次，全程不打开设备。复验用 `cargo test --locked -p serial-workbench-host --lib rebind_rejects_a_port_swap_and_return -- --test-threads=1`。若界面未看到中间目录，也须以 Host 返回的设备缺失、目录失效或目标变化为准；迟到的失败不得清除用户的新选择。

在目标系统对照操作系统的设备位置及 USB 标识。用同型号设备进行无序列号、重复序列号和换插口检查。有唯一序列号的设备沿用原位置证据并更换系统端口号，再让不同硬件占用旧端口。视图跟随可验证的原设备或保持未匹配。只按端口名保存的旧配置继续按同 Host 的位置预选。记录目录代次、身份依据与原会话状态，并确认外部 Host 的同名设备不参与。物理拔插与跨平台另取实机证据。

软件验收运行 `cargo test --locked -p serial-workbench-host --test device_identity --test device_runtime_host` 和 `pnpm exec vitest run src/features/workbench/view-device.test.ts src/features/workbench/device-library.test.tsx`。旧位置或不同指纹须被 Host 拒绝并保留原工作区修订。使用 `pnpm test:ui e2e/browser/workbench-tool-layout.spec.ts e2e/browser/workspace-workflow.spec.ts` 复验窄窗和宽窗对照。 [Host 侧验收](../../crates/host/tests/device_runtime_host.rs) · [预选回归](../../src/features/workbench/view-device.test.ts)

2026-12-09 对照 `66a922ff` 与 `9f8e20d8` 的浏览器候选。原硬件已经改用 COM9，另一只设备占用 COM5 时，基线仍预选 COM5，候选随可靠序列号预选 COM9。分别在 420 px 中文窄窗和 1,240 px 英文宽窗选择候选，工具窗与保存按钮保持原位。本轮 186 项 Vitest 与 42 项 Chromium 通过。 [交付与验收记录](https://github.com/YanChao001/serial-workbench/pull/320)

本机证据位于 `.cache/conn-03-rebind-20261209-0351/`。`browser-collision-baseline.log` 的 SHA-256 为 `f181df7db8f97311b8564e3b78eb4dab3cba86dde41867e05b78072eb39ddb2b`，`browser-candidate.log` 为 `0d102b2433f87433156ddd9f21924d77244bf7b9cf0ac48bbf5df82b6f32f14b`。`unit-final.log` 为 `8e7309d3e04cbf98188a57858632ffdb11b85f6149f977bcb19b79665a90ae75`，独立系统快照 `windows-identities.json` 为 `cfa4216a238acfece4577c2f1c81692ce82d0bd3b73adad87d98e70f3b3d0b9a`。

Windows x64 使用真实配对浏览器与两只同型号 CH340。两端均无可用序列号，Host 的 VID/PID 和各自 USB 位置与系统结果一致。在隔离工作区确认由 COM5 改绑至 COM4，Host 提交一次，CLI 读回修订由 1 变为 2，串口参数和重连设置保持原值，打开端口请求为零。最终前端 `27f3d6b8` 确认成功后清理候选，补测同次修订的提前发布和内容不同的外部修订。188 项 Vitest、42 项 Chromium 和 45 项 Rust 测试通过。实际 USB 换插口、跨平台和正式发行待验。

同目录的 `actual-ack-final/receipt.json` 与 `actual-regular-ready/receipt.json` 分别来自集成测试同轮 Host 和常规构建，两份收据字节相同，SHA-256 为 `c05be90057163d0bfaca2c2a598419a6b1b38bbbbe79237f739d7f64080a8de6`。`host-tests.log` 为 `5be1786ef84baa01c7be54d31a0b3c7669fd6279f2e617616d03485977f52955`，`unit-ack.log` 为 `3f1eccad8f22d7512966b69803b08fc1f1221059f41cdc0c94bf906f53dc57d1`，`browser-ack.log` 为 `de4d02d1e6bbfe9b8f6f2e9f5f25d1af95752e27f83494ec9c244456d9f37262`。实机 Web 入口 `web-ack/index.html` 为 `2fb35b92793e6fec1bba0acb07b2fd26e95f7d659aadceb1362a147452c92a26`，集成测试同轮 Host 为 `f5f54b0b9cd70df46ad045a2d736f1869bc125a97e3875dd9ab80fe8d00976f0`，常规 Host 为 `7c8429dea2ca5cbca5d34f2b116aa230b8c9ea13ab6d44f5f7ca02c00295eec6`。

## 收藏与最近连接（CONN-04）

[#1717](https://github.com/YanChao001/serial-workbench/pull/1717) [中英端口菜单](../../e2e/browser/workspace-workflow.spec.ts)再次展开后聚焦 COM7 的最近连接，保持 57600 / 8O2 不变，将写等待从 123 ms 刷新为 725 ms。该行保留焦点并禁用，按 Enter 不选择。End 定位普通端口，向上跳过失效行到收藏。Esc 后重新展开才能选入最新参数，仅明确打开时提交一次。[收藏回归](../../src/features/workbench/workspace-layout.test.tsx)覆盖仅改名、仅改等待和改后回滚。内容不变的刷新不阻断选择。

[#1715](https://github.com/YanChao001/serial-workbench/pull/1715) [无头复验](../../e2e/browser/workspace-workflow.spec.ts)在中文深色窄窗和英文浅色宽窗中将 A 从 COM7 移到 COM9，B 占用 COM7。最近连接与已保存同时列出原端口和当前匹配。目录过期或两个候选序列号相同时撤下匹配。用受控目录让不同序列号的 B 沿用旧 ID，原绑定保留为不可选的未匹配项，只有普通 COM7 可选。按 Enter 后焦点回到端口框，打开请求、工作区写入和发送均为零。

通过连接栏展开端口，核对当前工作区的「已保存」及当前 Host 的「最近连接」排在普通端口前。同端口用两个不同参数预设，分别选择保存项、最近项和普通端口。比较宽窗、窄窗中触发器和选择器边界。选择预设仅更新当前端口和参数，工作区修订及打开请求保持原样。刷新页面或重启 Host 后复读工作区收藏和最近连接。

选中收藏或最近连接后临时改为 38,400 波特。重新展开菜单再按 Esc，保留参数草稿。直接重选同一预设，恢复其全部线路参数。期间不应打开设备或写入工作区。显式打开后只提交一次，核对完整配置。

在另一只适配器占用同名端口、目录失效、设备移除、会话已打开和 Host 切换的条件下重复选择。历史只有端口名时不用于匹配另一只设备。失效收藏通过「设备 → 已保存」核对身份后重绑定。旧历史缺少端口名仍可读取。 [Host 保存测试](../../crates/host/tests/device_identity.rs) · [浏览器验收](../../e2e/browser/workspace-workflow.spec.ts)

[2026-12-14 四目标复验](https://github.com/YanChao001/serial-workbench/actions/runs/49186183783)（`bc89cac2`）在 Windows x64、Linux x64、Apple Silicon 和 Intel Mac 上通过。逐份核对提交、目标与五份日志，每个目标通过 23 项身份、3 项 Host 集成、4 项重连、227 项组件和 31 项无头浏览器用例。其中 `reconnect.log` 核对正常改号、打开期间换口、同 ID 显式确认和重号消失后新 ID 必须重绑。目录与串口均为受控夹具，物理拔插另验。

**预设变化与恢复。** 运行[四目标预检](../testing.md#运行时预检)的 `connection-presets`。本机用 `cargo test --locked -p serial-workbench-host --test device_identity` 核对身份规则。再运行 [Host 集成测试](../../crates/host/tests/device_runtime_host.rs)中的 `host_directory_refresh`、`host_favorites_and_rebind` 和 `rebind_compares` 三例。隔离 Host 用同一临时目录重启，读回 19,200 波特的最近连接，以及 57,600 波特的重绑收藏和完整修订。两次重启均不应自动打开端口。

[组件回归](../../src/features/workbench/workspace-layout.test.tsx)中保持原端口在线，分别删除、改绑收藏或更新线路参数，旧选择应变为未匹配。另一客户端已打开只读会话时，附着请求应与显示的实际配置一致。用浏览器夹具让不同序列号的适配器接管同名端口，核对旧收藏不能打开。显式重绑后重新选择收藏并打开，只允许向新设备提交一次原配置，全程不发送数据。

[PR #394](https://github.com/YanChao001/serial-workbench/pull/394) 的[四目标复验](https://github.com/YanChao001/serial-workbench/actions/runs/49130230228)通过。[Windows x64](https://github.com/YanChao001/serial-workbench/actions/runs/49130230228/artifacts/16682654063)、[Linux x64](https://github.com/YanChao001/serial-workbench/actions/runs/49130230228/artifacts/16682718364)、[macOS x64](https://github.com/YanChao001/serial-workbench/actions/runs/49130230228/artifacts/16683602993)、[macOS arm64](https://github.com/YanChao001/serial-workbench/actions/runs/49130230228/artifacts/16683182138) 各通过 23 项身份测试、3 项 Host 集成测试、225 项组件与模型测试及 28 个无头浏览器场景。各平台均在同一临时目录重启隔离 Host，核对最近连接、重绑收藏及修订，重启期间没有自动打开设备。不同进程间的恢复另见下方 Windows 回环记录。实际串口换口和发行待验。

[首轮](https://github.com/YanChao001/serial-workbench/actions/runs/49128993129)仅 macOS arm64 的重连设置布局检查失败，测量时弹窗还在入场。复验等待动画结束，保留尺寸完全相等的断言，关闭重试。

2026-12-09 Windows x64 的 45 项 Rust 和 331 项组件测试通过。隔离真实 Host 使用虚拟回环完成打开、保存收藏、进程停止和重新配对。1,240 px 窗口保存 19,200 波特的收藏，重启后在 420 px 窗口同时显示该收藏及 9,600 波特的历史。选择历史后，显式打开按原参数提交一次，预选期间没有打开请求，工作区修订保持为 2。 [交付与验收记录](https://github.com/YanChao001/serial-workbench/pull/321)

界面候选 `501a67c6` 的 42 项 Chromium 用例通过。1,050 px 英文暗色和 420 px 中文浅色中，端口选择器和工具栏保持原位置，收藏项和最近项各自恢复所有线路配置。扩展回归在主线复现模板两组参数错行和插件草稿断言未跟上 Native 窗口标记的问题。候选恢复宽窗参数并排对照和窄窗纵向阅读，同时验证插件打开前后 Native 草稿标记由有到无。

本机证据位于 `.cache/conn-04-presets-20261209-0417/`。`host-tests.log` 的 SHA-256 为 `2b915571c6396fcb6254c038950a296f15ca549f82ea6287838a637bc2e80f9b`，`unit.log` 为 `10af97207bcf5422397da8bf5c7acd529b45ec249e7423ebb1161855263c4ebb`，`preset-model-final.log` 为 `3a74a09d6840eb85b85c135b02cd2d2a72a77ee15e32816b35cd3498f00ba48d`。`actual-distinct-params/receipt.json` 为 `8e8a3f337e41cd688b2d5979977513e8538cb50d77b5846a4d0234dce2aec17d`，其 Web 入口 `web-delivery/index.html` 为 `069136406f3f5f8f5db18b58b75a7b93cba12ff2243c6a8567b13b66cf9b798e`。

`browser-baseline.log` 的 SHA-256 为 `afd6d3e566982f1b7fd8bc4acbee62e602a3c548f7249c5a064818157d399758`，`browser-delivery.log` 为 `7db81ee8135b7d696b5cb0ff50af79333d9e38db7f00f5dd0968bd60e87d451c`。

## 多端口并行（CONN-05）

在一个工作区保存两个串口视图和不同线路参数，依次显式连接。检查每个标签各自的状态和固定边界，切换查看并分别发送不同内容。按 Host 请求和回执核对会话 ID、代次和载荷。关闭一端时检查另一端仍连通，确认两路有效线路参数分别读回。观察某一路重新连接时的标签和选中状态。 [工作区浏览器验收](../../e2e/browser/workspace-workflow.spec.ts) · [Host IPC 验收](../../crates/host/tests/device_runtime_host.rs)

冻结第一路接收区，再编辑草稿、追加数据和重命名工作区，确认冻结内容不变。将同一视图改绑至另一条同代次会话，检查标题和接收区一起切换，旧字节与选区不再显示，且没有额外打开或发送请求。 [视图回归](../../src/features/workbench/workspace-layout.test.tsx)

**首包与密集接收。** 用[双会话与换代测试](../../src/lib/host-reader.test.ts)固定页面时钟。A 连续接收时，B 的首个小块立即通知界面，快照同时包含 A 的待显示数据。旧计时器不再重复通知。两路随后密集接收时，32 ms 内共用一次通知。重连换代后也独立判断首包。这里的小块指单条不超过 1,024 字节的 RX，空闲按各订阅距上次投递至少 100 ms 判断，不代表设备的物理静默时间。

**双客户端配置仲裁。** 运行 `cargo test --locked -p serial-workbench-host --test device_runtime_host two_ipc_clients_arbitrate_one_revision_without_blocking_the_other_serial_port -- --exact --test-threads=1`。测试只使用内存对端。两个客户端按同一修订向第一路分别请求 38,400 和 57,600 波特。阻塞首份配置回执期间，第二路按 19,200 波特独立收发。放行后核对仅一笔配置实际生效，另一笔在派发前以 `interrupted` 和 `REVISION_CONFLICT` 结算，双方读回与实际应用记录一致。Windows 已连续通过三轮。

后续复验再用旧配置调用 `device.open`。读取公开操作回执，只能看到 `CONFIGURATION_CONFLICT` 和当时的会话修订号，不能打开第二个持口实例。撤销该设备的 `metadata.read` 后，同一查询应返回 `PERMISSION_DENIED` 且无详情。

在适用系统以两只可独立控制的串口对端重复收发、关闭和重新连接。附着两个客户端并对同一会话并发修改配置，核对统一修订仲裁，再通过独立读回确认实际线路参数。对端回执、跨平台和发行证据分别登记。

2026-12-09 Windows x64 候选 `2f943499` 通过 24 项 Rust、171 项 Vitest 与 48 项 Chromium 用例。Host IPC 使用受控 COM42、COM43 同时打开 9,600 和 19,200 波特会话，分别读回实际配置。一次关闭后原会话进入关闭状态，另一会话仍打开且配置一致。浏览器在 1,240 px 和 440 px 下核对各端状态、独立发送和关闭请求的会话代次。组件覆盖一端重连时另一端维持连接及选择。双实物串口的配置仲裁和发行继续验收。 [交付与验收记录](https://github.com/YanChao001/serial-workbench/pull/323)

本机证据位于 `.cache/conn-05-multiport-20261209-0450/`。`host-final.log` 的 SHA-256 为 `763588e726c7a3e66e1d243400ae09c6c0362f6d5834f3c9dea0c4b2f95e7ad3`，`unit.log` 为 `8ba8c1ff1d64ab9b61d151f54230be961c6ee61df5d48f5fc7765d25c570b048`，`browser-final.log` 为 `213fd1e98adb90e992232ce2c55762ee88714ae7f8672109e828b3fd3f8fd7e2`，使用的 `web/index.html` 为 `ef90829ba1c0506c0ffe0445d4c9d174bdd9b4cec1468c933ab79123214c2eee`。

## 自动重连（CONN-07）

[#1722](https://github.com/YanChao001/serial-workbench/pull/1722) [重连快捷操作](../../e2e/browser/session-reconnect.spec.ts)让模拟 COM5 等待重连。用 Ctrl+K 搜端口或组合动作名和端口，按 Enter 只聚焦停止按钮，草稿保留，无关闭、重开或发送。让同一指纹改为 COM9，选择器显示 COM9，等待状态和快捷操作仍标明原端口 COM5。搜索 COM9 找不到停止原会话的动作。再次明确按 Enter 才关闭原会话代次一次。设备绑定复核定位到待核对的绑定，读取撤权后的恢复访问定位到当前连接的工作区菜单。

[#1700](https://github.com/YanChao001/serial-workbench/pull/1700) 在中文深色壁纸窄窗和英文浅色宽窗核对目标、阶段与尝试次数。等待转为尝试时，停止按钮位置和焦点不变。分别按住鼠标或空格，在松开前让虚拟设备恢复。状态行收起，焦点退回设备选择器，新代会话零关闭、草稿不变、零写入。编辑草稿时切换阶段不抢焦点。取消复核回到原按钮，保存后回到设备选择器。

用 `pnpm test:ui e2e/browser/session-reconnect.spec.ts e2e/browser/workbench-command-search.spec.ts --grep "recovery between press|reconnect phase changes|duplicate serial numbers|quick actions require reselection"` 复验。快捷操作仅更新设备描述时保留选择，换板后要求重新选择，确认只定位按钮。[恢复访问测试](../../src/features/workbench/workspace-layout.test.tsx)分别替换端口、指纹或挂起关闭。旧菜单不能重新连接或发送。

[#1611](https://github.com/YanChao001/serial-workbench/pull/1611) [工作区](../../e2e/browser/workspace-workflow.spec.ts)在 440 像素宽下填入超出上限的次数后关闭重连，保留完整数值、错误和修正入口。禁用保存、另存和离开时保存。重开浮层聚焦首个错误，能连续修正多位数字。间隔次序只在开启时校验。切到另一个设备视图仍能看到出错的绑定。修正后仅在显式保存、打开时写入配置、请求连接。

**手动停止与焦点。** 在[等待重连和正在重开](../../e2e/browser/session-reconnect.spec.ts)时分别用键盘和鼠标停止，延迟关闭回执。进度按钮和状态文本应同步显示正在停止。焦点从原按钮移到设备选择器，按住回车不得展开列表。转到草稿输入后再放行回执，保留输入和焦点。另验[普通断开](../../e2e/browser/workbench-command-search.spec.ts)。每次只关闭一次，不额外连接或写入。

**长暂停后换号（PERF-09）。** [Windows 受控恢复](https://github.com/YanChao001/serial-workbench/pull/1127)通过全部 34 项设备运行时测试，结合[私有 PTY 断开重开](#虚拟串口对conn-11)和下方 Host IPC、工作台换代记录，软件验收通过。 运行 `cargo test --locked -p serial-workbench-host --test device_runtime reconnect_after_long_pause`。通过真实 Host、工作区绑定和受控设备目录打开 A，确认一次写入后注入断线。让同型号但序列号不同的 B 占用原端口，单调时钟跳过 8 小时。只见 B 时重连尝试为零。A 换号返回后，核对两次打开的指纹都属于 A，端口依次为旧号和新号。原会话仅前进一代，旧代写入返回 `EPOCH_MISMATCH`，写入计数仍为一。新代显式发送后，第二笔才是 `00 FF`。该场景不计入真实休眠时长或 USB 拔插实测。

**块内断线。** 用 `cargo test --locked -p serial-workbench-host --test device_runtime_host disconnect_during_file_write` 验证首块写入未返回就断线。原客户端经 Raw IPC 查到一条封存回执，已接纳范围为 `[0, 1)`，未知范围为 `[1, 2)`，余下两字节未提交。会话以 `CONTROL_UNKNOWN` 停止自动重连。显式重开只接受新请求，不能修改旧操作终态。[四目标连接预检](https://github.com/YanChao001/serial-workbench/actions/runs/49448109746)在 `f67c6d74` 逐目标通过 23 项身份、6 项 Host、9 项重连、232 项组件和 46 项浏览器检查。各目标的 `host.log` 均含首块后及块内断线两项。

**文件中断与手动发送。** [Host IPC 测试](../../crates/host/tests/device_runtime_host.rs)用受控端口分两块发送 `00 0A FF 01`。首块后断线，旧回执须保留 2 字节已接纳、0 字节未知。自动重开后拒绝旧代请求，未发出的 `FF 01` 不得补发。显式重发时在首块写入期间提交手动字节 `09`，后端写入顺序须为 `00 0A | 00 0A FF 01 | 09`。[四目标连接预检](https://github.com/YanChao001/serial-workbench/actions/runs/49441839324)已在 `3294815b` 核对每个目标的 23 项身份、5 项 Host、9 项重连、232 项组件和 46 项浏览器测试。`host.log` 包含文件中断和原始流订阅换代。

**重开期间撤权。** [设备运行时测试](../../crates/host/tests/device_runtime.rs)暂停第二次打开，撤销后立即重授设备修改权限，订阅原会话，再放行打开。旧授权已失效，首条会话更新须直接为已停止（`PERMISSION_DENIED`），尝试一次，保留原代次，两个句柄关闭，零写入。修复前曾先报等待重试。可恢复的打开失败仍从失败时起算退避。[四目标 `connection-presets`](https://github.com/YanChao001/serial-workbench/actions/runs/49280627751) 在 `71a14c06` 上通过。各目标的 `reconnect.log` 均已核对 7 个用例，包括撤权重授、最后一次失败与清理失败。

2026-12-14 在 Windows 用[受控端口换号](../../crates/host/tests/device_runtime.rs)验证重试上限。仅允许一次重试时，打开期间端口易主，旧句柄关闭后复核授权与清理，状态从尝试中转为已停止（`RECONNECT_EXHAUSTED`），不再显示等待或发起下一次扫描。初次打开和重试各一次，零写入。若句柄关闭失败，保留 `CONTROL_UNKNOWN`。[受控时钟](../../crates/host/tests/device_identity.rs)另验上限为两次时首次失败仍退避，最后一次打开结算前不提前报耗尽。

2026-12-13 在 Windows 分层验证。真实 Host IPC 与受控对端跑通断线、等待、重试和换代。旧状态与 Raw 订阅分别以 `EPOCH_MISMATCH`、`BACKEND_DISCONNECTED` 结束，按新目标重新订阅后读到新数据，旧数据仍可查，对端只收到一次发送。[工作台四项无头用例](../../e2e/browser/session-reconnect.spec.ts)用同样的终态驱动浏览器夹具，检查历史只读、旧帧迟到、撤权、重绑和停止。两组测试可独立运行。

[双 Host 换代回归](../../crates/host/tests/device_runtime_host.rs)（`56a2fe06`）暂时关闭 LAN 监听，再让持口端的受控设备掉线并自动重连。用户显式恢复 LAN 后，原共享仍指向旧代。旧代写入返回 `EPOCH_MISMATCH`，未经共享的新代拒绝读写。持口端按新代重新共享后只发送一笔新数据。端口总共打开两次，只写入 `before` 和 `after` 各一次。若重新发现目录时碰到换代，按原截止时间重查快照，不补发请求。双机断网、USB 重编号和休眠恢复另验。

**旧会话只读与导出反馈。** [#1555](https://github.com/YanChao001/serial-workbench/pull/1555) 在受控重连后打开旧记录，核对原代次、TX 可看但不导出、RX 与缺口可保存。长按 Enter 只触发一次，关闭后焦点回到历史入口，只有明确发送才写入新代次。宽窗与 420 px 窄窗检查操作和结果。组件测试另验仅有 TX 时保留代次且无导出按钮、组字、取消重试及第一卷失败后切换并保存第二卷。系统选择器返回与实机断线另验。

**保存断线前的接收记录。** 同一设备自动恢复后，在接收区打开「断线前的收发记录」，选择「导出上次接收」。再断线前保存所需分卷。每卷 JSON 不超过 8 MiB，只包含显示缓冲仍保留的接收数据、来源缺口和读取缺口。保留 Base64 字节、来源和偏移，接收段可能已合并或裁剪。核对 `sessionEpoch`，清屏或淘汰过记录时 `trimmed` 为真。分卷时按从 1 开始的 `part` 排序，检查总数 `parts`。需要完整的原始事件序列时应事先开启录制。

用 `session-reconnect.spec.ts` 核对旧记录中的应答和读取缺口。文件不得出现发送命令、已清空的数据、旧订阅迟到的字节或恢复后的数据。取消保存不提示成功，浏览器只提示已请求下载。导出不打开端口、不提交写入。

冻结当前会话后撤销读取权限。明确拒读后，正文、原始记录、冻结快照和上代历史都应隐藏。重新授权但新订阅仍在建立时保持隐藏。同代订阅成功后按原游标恢复，核对无重复、旧通道迟到的事件无效。普通断线仍可查看已收内容。 [读者回归](../../src/lib/host-reader.test.ts) · [视图回归](../../src/features/workbench/workspace-layout.test.tsx)

断线后先扫描身份。让第一次扫描仍返回原设备，再在退避期间更换同名端口的插口。到期后阻塞新扫描，检查不会沿用旧身份打开，仍可处理停止和撤权。放行后应进入 `requires_rebind`，不消耗重试次数。 [内存目录回归](../../crates/host/tests/device_runtime.rs)

**重号与清理失败同时发生。** 重开读取设备能力时加入同序列号的第二台设备，暂停未发布句柄的关闭。复核期间保持 `attempting`，即使退避已到期也不再尝试。关闭失败后必须以 `CONTROL_UNKNOWN` 停止，保留旧代次、一次尝试、零写入。关停报告仍包含原始关闭错误。修复前会提前报告重绑。四目标 `connection-presets` 的 `reconnect.log` 现要求 9 项通过，包含重号后的清理成功与失败两条路径。[四目标复验](https://github.com/YanChao001/serial-workbench/actions/runs/49293788686)已逐项核对候选 `fabe2691` 的来源、平台与用例。

**打开期间换口。** 在驱动打开或读取能力时阻塞第二次打开，让 A 换口、B 占用原端口，再分别保持换口和恢复原状。凡目录已观察到变更，迟到的句柄均须关闭，旧会话仍断开且代次不变。清理中不消耗尝试次数，清理失败时以 `CONTROL_UNKNOWN` 停止并在关停报告中保留原错。清理成功后才可重新扫描和打开。若接纳时出现重号，清理成功后才进入 `requires_rebind`。移除重号设备也不能自动恢复本次任务。[受控换口回归](../../crates/host/tests/device_runtime.rs)

**在线控制与重连。** 用[内存对端](../../crates/host/tests/device_runtime.rs)延迟同参数配置的读回，或用手动时钟保持 100 毫秒 BREAK，等候多轮重连复核。控制期间继续限制发送，不能仅因等待确认而停止重连。读回一致或确认清线后，断线应能换代。配置只应用一部分或清线失败时停止重连，后者在关停时还应报告会话隔离。配置仍在等待时撤销 `device.modify`，重连应先以 `PERMISSION_DENIED` 停止。恢复权限再放行配置，即使配置成功，下一次断线也不得自动重开。此时[诊断概览](../../e2e/browser/session-reconnect.spec.ts)仍显示已连接，同时说明自动重连已因撤权停止。错误详情只列错误码，不提示重新打开。手动停止且没有错误时不报故障。 断线后等待或尝试重连时提示先等待或停止重连，达到次数上限后再提示核对设备并手动打开。保持诊断概览打开，核对提示随状态更新、详情仅显示 `RECONNECT_EXHAUSTED`，无额外打开或写入。关闭、身份和配置冲突仍按原规则处理。

**真实 Host 与浏览器联测。** 在仓库根目录构建 `pnpm build:web`，准备项目要求的 Node 和无头 Chromium。将 `SWB_TEST_RECONNECT_BROWSER_OUTPUT` 设为本次独立收据目录的绝对路径，运行 `cargo test --locked -p serial-workbench-host --test device_runtime_host paired_browser_reconnect::paired_browser_reconnects_to_controlled_peer -- --ignored --exact --test-threads=1`。该用例默认跳过。[Host](../../crates/host/tests/support/paired_browser_reconnect.rs) 使用临时配置和内存对端，[浏览器](../../e2e/paired-browser-reconnect.mjs) 经本机配对访问同一实例。`COM42` 是测试提供的目录项，不访问系统串口。

三轮均从代次 1 切到 2。核对 `browser-receipt.json` 的订阅、旧历史只读和发送代次，以及 `host-receipt.json` 的打开次数和实际写入。断线前只写一次 `FIRST`，重试时禁止发送，重新订阅后可见新数据，显式提交才写入 `SECOND`。阻塞第二次打开期间，另一 IPC 客户端查询目标分别用时 16、17 和 22 毫秒。原生窗口、实机拔插和双机 LAN 仍待验证。

在已保存串口视图的连接配置中打开「自动重连」，设置首次间隔、最大间隔和最大重试次数。检查小窗浮层、键盘焦点及父窗口边界。核对工作区和设备请求，确保编辑只更新草稿。明确保存后，用匹配的端口和参数打开，Host 读回已登记的策略。临时修改参数后打开仍按当次选择。工作区导入和加载保持静态。

在可控串口对端模拟断开。等待和尝试期间，连接栏用同一位置显示停止操作。停止只向当前会话代次提交一次，旧结果不得影响已恢复的新会话。分别检查最大重试次数、退避、重新打开后的显示缓冲、断线前的发送队列、授权撤销以及要求重绑的路径。在设备页确认新身份后检查视图指向新端口，需要用户显式连接。

软件验收运行 `cargo test --locked -p serial-workbench-host --test device_identity --test device_runtime --test device_runtime_host`，从标准动作回执和目标快照核对原生设备目录中的绑定登记、代次、重连终态和 TX。无头浏览器使用受控串口目录检查配置浮层和实际提交参数。各适用系统用可控物理对端复验拔插，LAN 断网与恢复在双 Host 环境单独取证。 [Host 验收用例](../../crates/host/tests/device_runtime_host.rs) · [工作区浏览器验收](../../e2e/browser/workspace-workflow.spec.ts)

2026-12-09 Windows x64 候选 `e5d0c97a` 通过 46 项 Rust、351 项 Vitest 与 43 项 Chromium 用例。真实 Host IPC 用原生目录的受控 COM42 验证显式打开仅执行一次，按已保存的配置登记重连，快照为待命、重试次数为 0。工作台验证 440 px 视口的独立浮层和已保存策略接线，组件另覆盖等待、正在重试、停止时的精确代次以及确认重绑后改用新端口。实机拔插、显示缓冲贯穿实机断线、双 Host LAN 和正式发行继续验收。 [交付与验收记录](https://github.com/YanChao001/serial-workbench/pull/322)

本机证据位于 `.cache/conn-07-reconnect-20261209-0440/`。`host-reconnect.log` 的 SHA-256 为 `261d7e53374cc3ca376a1921ecac7b8a8b7ea06407db9a5a952fd6b86d64f7d3`，`units-delivery.log` 为 `720caf03eba44405a8e3abc77f873b1353692950010b14c0e56a1e5b90b6e341`，`browser-final.log` 为 `1fb38ec45442156b1e1ba47c8b1a08ec0d7192e67b83fe7097d7b77a389b6843`，使用的 `web-final/index.html` 为 `cdb2d1ee545ec504362c25ca19f65a28f3ed1a3854bf7eb7cd03a96cd96a48c6`。

## 信号线面板（LINE-07）

在「控制线与回执」查看 CTS、DSR、RI、CD（DCD）。每 500 毫秒尝试一次输入查询，上一次未完成时跳过。各线第一份有效样本的变化次数为零，之后只统计相邻有效读数间的电平变化。轮询可能漏掉短脉冲，不能据此推断硬件边沿总数。查询出错时显示未知，恢复、切换连接或重新打开面板后重新计数。只读会话可采样，无能力时停止轮询。

- `session_observability` 使用受控 Host 覆盖 16 种输入组合、采样时间和旧代拒绝。`session-inputs.test.tsx` 核对连续计数和失败后重新建立基线。
- [#1576](https://github.com/YanChao001/serial-workbench/pull/1576) 用[无头场景](../../e2e/browser/m1b-observability.spec.ts)核对只读与可写会话。中文深色 360 × 560、英文浅色 380 × 560 下，CTS 和 CD 变化时表内分别计一次，时间更新到毫秒。选中快照文字，下一次采样不得替换选区。Esc 返回入口，重新打开取新样本。检查表头与读数的无障碍名称，确认没有控制写入。
- 设备不支持采样时显示一次说明，四线状态未知、次数和时间显示横线，详情不可用。采样中断关闭旧快照，恢复后重新计数。手动切换 DTR、RTS 后核对各自回执。实机阶段按接线改变输入，另用仪器核对输出电平和短脉冲。

## 手动输出（LINE-06）

DTR 和 RTS 分别保留本次面板最近一次手动操作的回执。重新提交时只撤下该线的旧回执。回执说明当次操作结果，当前物理电平仍需实测。

[#1577](https://github.com/YanChao001/serial-workbench/pull/1577) 用[控制线场景](../../e2e/browser/m1b-observability.spec.ts)在 360 像素中文深色和 880 像素英文浅色窗口切换 DSR/DTR 与 RTS/CTS。占用说明随线路切换，关联该线的两个按钮。切换本身没有控制写入。按住 Enter 请求置位 DTR，受控对端返回未置位。仅提交一次，入口保留焦点，控制页与回执页都标明不符，警告列出操作和有效值。

[组件回归](../../src/features/workbench/session-controls.test.tsx)覆盖两条线分别被流控和驱动占用、软件流控、无流控与旧会话延迟回执。换代后不显示旧回执，不重发警告、不写入新日志、不抢焦点。

## 会话回执列表

[#1579](https://github.com/YanChao001/serial-workbench/pull/1579) 运行[会话控制场景](../../e2e/browser/m1b-observability.spec.ts)中的 `session receipt history`。在 360 像素中文深色与 880 像素英文浅色窗口打开空回执页。虚拟会话先复位 RTS，再交替操作 DTR 共 12 次，夹具让相邻两条的受理时间相差 100 毫秒。

- 修改前两种语言均只报 12 条，遗漏最新 DTR。修改后页签为 13 条，默认显示最近 12 条，首项和截止操作候选均为第 13 次操作。详情列出所选线路的请求值、有效值与状态，毫秒时间和列表一致，Esc 返回原按钮。
- Enter 展开可见最早的 RTS，空格收起后焦点保留在原按钮，浏览没有新增操作。范围只含当前 Host、会话及代次下已加载的控制记录。
- [组件回归](../../src/features/workbench/session-controls.test.tsx)另验早受理、晚到达的操作顺序、配置读回、旧代隔离及历史错误不重新通知。

## 定时 BREAK（LINE-08）

可写且支持定时 BREAK 的会话在「控制线与回执」输入正整数毫秒数并发送。需要提前结束时，在本面板底部点「停止 BREAK」。请求接纳后等原任务结束，期间禁止重复发送。关闭面板只结束观察，其他客户端的任务不提供此处的停止按钮。

在回执页分别核对置位和清线。到期、主动取消、撤权和接管都需等待清线结果。清线未确认时，发送与自动重连保持隔离。接收端从[驱动线路报告](#线路错误统计line-14)查看 BREAK 计数，缺少报告源时显示不可用。收到零字节不能证明发生了 BREAK。

- `cargo test --locked -p serial-workbench-host --test control_state break` 验证手动时钟下取消 60 秒任务只清线一次、撤权不恢复旧操作、清线失败时拒绝发送和重新打开。
- `device_runtime` 的 `reconnect_after_finite_break_depends_on_confirmed_clear` 验证到期清线与重连。浏览器 `m1b-observability.spec.ts` 核对停止请求、等待状态和双阶段回执。
- 实机阶段由对端触发接收报告，用仪器记录发送脉宽及取消后的释放时刻。软件回执和驱动计数不证明物理时序。

## RS-485 方向控制（LINE-09）

[#1779](https://github.com/YanChao001/serial-workbench/pull/1779) [按住发送切换目标](../../e2e/browser/rs485.spec.ts)前启用低有效 RTS、7 ms 与 19 ms 延时和回显折叠。用 F8、Shift+F8 往返两个标签，分别核对草稿 `A`、`B`。另在会话号与代次不变时换成同名设备。两条路径松开空格均无写入，手动控制已关闭。再次开启时为高有效、零延时，不折叠回显。关闭后重新单发，仅目标会话收到一次普通请求，不带 `rs485`。换向浮层打开时切回原设备，旧浮层关闭。

[#1706](https://github.com/YanChao001/serial-workbench/pull/1706) [420 × 640 中文浅色窗](../../e2e/browser/rs485.spec.ts)打开软件 RTS，设为发送时低电平，前后延时 7 ms 和 19 ms。按住发送按钮或空格期间切换到配置待生效再恢复。松开后零写入，提示未发送并回焦草稿 `A`。再次中断时，空格重复事件不会改稿，重新按下可以正常输入。回车确认后仅写入一次 `A`，方向和延时与原设置一致。[长按回归](../../src/features/workbench/send-panel.test.tsx)另核对单发不连发及延时变更使旧按压失效。

[#1630](https://github.com/YanChao001/serial-workbench/pull/1630) [选区回发](../../e2e/browser/rs485.spec.ts)在面板移除时把焦点交给接收区，延迟回焦曾将 Shift+F10 送到 RS-485 按钮。改正延时为 7 ms 后关闭，立即选定 `4F 4B`，保留接收区焦点，快捷菜单能预览原选区。确认前零写入，确认后核对方向控制。正常退出仍应回到原按钮。

[#1622](https://github.com/YanChao001/serial-workbench/pull/1622) [手动换向弹层](../../e2e/browser/rs485.spec.ts)分别输入无效的排空后延时和发送前延时。按 Esc 后在关闭状态刚提交时重开，焦点应留在首个无效字段，原值完整选中，迟到的回焦不打断修改。保持发送禁用，核对没有写入请求。

[Linux 换向预检](https://github.com/YanChao001/serial-workbench/actions/runs/50566838145)通过，LINE-09 已完成软件验收。 实机仍需核对 RTS 电平和换向时序。

**驱动控制。** Linux 打开已启用驱动方向控制的串口后，在发送工具栏点换向图标，核对「RS-485 · 驱动控制」、发送前后等待、RTS 状态和发送时接收设置。使用普通发送。RTS/CTS 选项不可选，单独置 RTS 和软件换向请求均应被拒。驱动报告 RS-422 时只显示相应模式。外部改变配置后关闭并重开串口，核对新状态。

**手动控制。** 适用于需要软件操作 RTS 的半双工适配器。若设备或驱动已自动换向，保持关闭。连接后在发送工具栏打开「RS-485」，启用单次发送控制，按适配器说明选择发送时的 RTS 状态，接收时取反。发送前、排空后的等待各为 0–1000 毫秒。仅影响本次会话的手动单发，包括发送框、接收区选中 HEX 字节后确认发送、发送历史重发一条。时延无效时，仍可复制或预览，不能发送。启用期间可预览多条历史，重发时只选一条。切换会话、更换设备或重连后重新设置。普通键盘终端、脚本和文件传输不继承此设置。

- [#1592](https://github.com/YanChao001/serial-workbench/pull/1592) 用[中文短窗](../../e2e/browser/rs485.spec.ts)在排空后输入 10001，保留原值并阻止发送。380 × 380 下错误完整显示在延时旁。Esc 后重开直接选中错误输入，键入 1000 可恢复。发送前输入 03 再开，焦点定位到发送前。长按 Enter 后退出不重开，零写入。[组件测试](../../src/features/workbench/rs485-settings.test.tsx)另验 RTS/CTS 占用时开关可操作并关联失效原因。
- `pnpm test:ui e2e/browser/rs485.spec.ts` 核对窄窗、非法时延、低有效发送参数和关闭后的普通发送。缺 RTS、排空能力或使用 RTS/CTS 时不提供启用入口。
- `cargo test --locked -p serial-workbench-host --test control_state rs485::` 用受控对端记录正反两种极性、时钟下限、写前取消、清线失败和排空失败。已写入的区间保持原样，结果未确认时暂停后续发送，重复请求不重发。
- `cargo test --locked -p serial-workbench-host --lib rs485_dispatch_window` 对照两种超时。置线前超窗不能碰 RTS，置线后等待跨窗须恢复接收。两者均不写字节，回执应为 `TX_DISPATCH_WINDOW_MISSED`。

仅在确认转换器存在本机回显时，按需启用「折叠 RS-485 本机回显」。实时文本和 HEX 会将完整匹配的接收段显示为一条提示。关闭折叠即可查看保留的原始内容。换向期间若有与发送内容完全相同的合法响应，也可能被折叠。校验此类协议时建议保持关闭。

[受控回显验收](https://github.com/YanChao001/serial-workbench/pull/878)用两次读取拼成完整回显，恢复接收后再返回相同内容，确认后者始终可见。错字节、缺尾、多尾、普通发送均不标记。浏览器按 1 和 150 毫秒间隔对照合并与分行，切换文本和 HEX、关闭折叠均不发送数据。

用 `cargo test --locked -p serial-workbench-host --lib linux_rs485` 对照模拟驱动标志、未启用和不支持查询的结果。受控对端同时覆盖驱动已接管且仍声明可置 RTS 的组合。手动换向不得写入或触碰 RTS，随后普通写入只有一次。中断后重试一次，连续中断或权限不足不得当作方向空闲。[Linux x64 原生预检](https://github.com/YanChao001/serial-workbench/actions/runs/50545253626)（`a9aa3a70`）的 `rs485-driver.log` 通过 4 项，含 `/dev/null` 和无效描述符对应的不支持查询与读回失败。`rs485-control.log` 通过 9 项受控换向用例。

[软件验收](https://github.com/YanChao001/serial-workbench/pull/1139)覆盖手动单发、受控换向和已有驱动设置的只读识别。用 `host-ipc` 的 `rs485-dispatch.log` 核对超窗用例。真实驱动读回及转换器另验。实测时对照 RTS、总线首末位、回到接收的间隔和对端首字节，另测相同内容的合法回复。模拟时钟只验证等待下限。

## 线路错误统计（LINE-14）

从底栏打开「运行状态」，查看当前连接的驱动线路错误报告。支持该能力的原生串口分别显示帧格式、奇偶校验、硬件接收溢出、接收缓冲区溢出和 BREAK。Windows 显示各标志的报告次数，驱动可能合并同类错误。Linux 显示连接以来驱动计数的增量。零次表示尚未观察到该类错误。报告随连接重新计数，收发总量与读写错误按会话累计。无报告源显示不可用。读写错误、协议 CRC、仪器测量分别记录。

- 用 `cargo test --locked -p serial-workbench-host --lib driver_reports` 检查模拟标志、饱和、重新打开清零及溢出错误。用 `--test session_observability` 检查查询不采样、不清零，不影响会话累计量。
- 用 `cargo test --locked -p serial-workbench-host --lib linux_line_reports` 核对历史基线、各字段增量、采样失败、回绕和计数重置。Linux 另测不支持查询的描述符。托管 PTY 和当前 macOS 后端不提供线路计数。
- `session_observability` 使用同一会话连续打开三次。首代断开后仍可查看最后报告，第二代忽略旧来源的晚到更新，第三代没有报告源时省略计数。[Linux 原生检查](https://github.com/YanChao001/serial-workbench/actions/runs/49662939135/job/152970219915)已覆盖不支持计数查询的描述符和独立增量。
- `m1b-observability.spec.ts` 验证窄窗、连接范围说明、零值、不可用及大整数。Windows 和 Linux 实机待核对驱动与仪器记录。Linux 还需在错误发生后重新连接，确认上次累计量未带入新会话。

## 同步串波特率测量（LINE-13）

**在线轮试交互。** [#1559](https://github.com/YanChao001/serial-workbench/pull/1559) 在无头浏览器挂载观察动作，核对重复候选的字段提示、只读再恢复须重新确认、按住回车移焦无租约、改参或发送请求。组件测试使用模拟 Host 核对修改及还原草稿、变更候选均撤销确认。改参已接纳后停止，等待结算及释放租约，再把焦点交还候选输入框。匹配结果只在手动填入后进入草稿并聚焦波特率。真实对端的信号质量另验。

安装并启用可选 [UART Sync Baud](../../packages/plugin-sdk/examples/reference-baud-sync/) 后，打开 UART 波形，选择 VCD 或数字 CSV，CSV 另填实际采样率。读取通道后选 RX，若要测 TX 则跳过 RX。按接线设置反相，点击「测量波特率」。核对估算值、同步帧数与首末跳变位置后，点击「应用到解码」，再解码检查字节。测量不会打开设备或调整在线配置。

- 使用已知连续 8N1 同步串，至少两个 0x55，每位至少 8 个采样点。按源时钟与跳变间隔推算，结果不证明线路身份。有缺口的区间不拼接；不同同步段估算值相差超过 2% 时不提供候选。无候选时检查通道、极性、采样率和截取范围。
- 运行 `node --test scripts/baud-sync.test.mjs` 核对 9600、115200、反相 VCD、缺口、冲突和取消。1 MHz 采样下的 115200 和 117600 波特长串应分别保留完整 100 帧，按首末边沿计算速率。`pnpm test:ui e2e/browser/uart-waveform.spec.ts` 验证选文件、测量、手动应用与随包解码。
- 执行 `pnpm plugin-sdk:fixture`，设置固定 Node 的 `SWB_NODE_RUNTIME_TEST_ROOT` 后运行 `cargo test --locked -p serial-workbench-host --test client_parity native_node_dynamic_uart_waveform_measures_sync -- --ignored --nocapture`。Windows 隔离 Host 已验证安装、选定文件内容核对、两帧 VCD 测得 100000 波特、重试复用原任务、历史不留原始波形和撤权后拒读报告与回执。

在线轮试的[临时配置租约](../contracts/stream-and-operations-v0.md#会话与租约)用 `cargo test --locked -p serial-workbench-host --test control_state configuration_trial` 验证。脚本化对端从 9600 切换到 115200，试探时携带租约发送必须零写入。分别在释放、取消、到期和撤权后核对同代恢复、两条配置边界与写入权限。恢复读回不全时租约结果未知，发送保持隔离。

在线轮试需要插件的会话读取权限和对端持续发送 8N1 的 0x55。打开已连接串口的参数页，先处理未应用的修改，再输入 2–8 个不同的候选波特率（1–4000000）。确认允许临时改参后点击「开始轮试」。每档从读回确认的配置边界起观察约 500 ms，连续收到至少四个 0x55 才算匹配。轮试不发送探测字节。

- 用 `pnpm exec vitest run baud-trial` 和上述 Node 测试核对唯一命中、多档命中、无匹配、缺口、跨配置和停止。停止时等已接纳的改参结算，核对租约终态与原配置。租约过期时复核终态和会话读回，即使已经恢复也丢弃候选。恢复未确认时提示核对参数。
- 仅一档命中且恢复后的配置版本仍有效时，可点击「填入草稿」，核对后再应用。匹配表示该档能读到同步串，无法证明对端的精确时钟。
- 参数页集成用例用模拟 Host 驱动真实轮试服务和插件处理函数。9600 收到 `UUUX`，19200 收到 `UUUU`，恢复 115200 后草稿仍为 115200，手动填入并应用才提交一次不带租约的正式改参。
- 使用固定 Node 并安装 pnpm 依赖后，运行 `cargo test --locked -p serial-workbench-host --test control_state configuration_trial -- --include-ignored --test-threads=1`。工作台轮试服务驱动隔离 Rust Host，参考插件读取 Host 的真实配置边界和接收页。受控对端在 19200 返回 `UUUX`，在 115200 返回 `UUUU`。应只命中 115200，恢复 9600、发送门禁就绪、设备零写入。[四目标连接预检](../testing.md#运行时预检)保留 `baud-trial.log`。
- [四目标连接预检](https://github.com/YanChao001/serial-workbench/actions/runs/49896703435)的 Windows x64、Linux x64、Apple Silicon 和 Intel Mac 均在 `fdf0089b` 上通过上述 7 项租约与轮试测试。结合离线波形测量和手动应用回归，LINE-13 两种模式通过软件验收。
- 预检由 Node 测试进程注册插件并提供结果文件。交付新版签名包时，仍须验证安装后动作可见、执行授权、以插件身份读页、报告读取和撤权。真实采样时钟与线路另验。

## BLE UART 模拟（NET-12、CONN-13）

**连接表单键盘重试（UX-02）。** 在 BLE、MQTT 和通用插件表单聚焦提交按钮，按住 Enter。模拟设备忙后焦点仍在按钮，参数不变，持续按键只有一次连接请求。松开再按才可重试。服务目录失效时仅可刷新，刷新失败后保留刷新按钮焦点。MQTT 遗嘱和 JSON 编辑器中的回车只换行。用 `pnpm test:ui e2e/browser/ble-simulator.spec.ts e2e/browser/mqtt-transport.spec.ts e2e/browser/plugin-transport.spec.ts` 复验，覆盖共用提交逻辑的 TCP、UDP、管道、WebSocket 和 RFC 2217。

**无线串口入口。** 在可选择设备的视图打开「工作区菜单 → 无线串口」。SPP 列出系统串口，由操作者对照设备所在电脑的配对结果选择映射端口。TCP 透传使用已有 TCP 连接表单。启用 BLE UART 模拟器后可选择模拟服务，启用 [Linux BlueZ 包](#linux-ble-uartbluez)后可选择已连接的外设。菜单只切换连接栏目标，焦点返回设备选择框，仍须明确打开并核对参数。目录过期时禁止选择。

- 无线菜单或设备列表展开后，聚焦 `COM11` 再模拟同名、同 ID 换板。原项应禁用并提示重新核对，按回车保留原目标。其他端口仍可选，重新展开后同一身份的刷新不打断选择。运行 `pnpm test:ui e2e/browser/ble-simulator.spec.ts --workers=1`，核对键盘切换和中文窄窗。
- 同名端口按设备库规则附加来源，菜单、选择框和打开按钮应指向同一设备。仅有同名提示时保持未匹配。仿真目录中用键盘选第二个 `COM11`，明确打开后只有该设备收到一次请求。
- 切换 TCP 和取消表单均不连接，重开并确认后只提交一次填写的地址与端口。无线菜单即使重选默认端口也要核对身份。同 ID 换板后在旧打开按钮按 Enter，或在填写 TCP 参数期间更换同 ID 传输包，均不得连接。原参数窗口应关闭。
- 用 `pnpm test:ui e2e/browser/plugin-transport.spec.ts -g "offline SDK BLE ZIP"` 验[自建包](../../packages/plugin-sdk/offline.md)。从 TCP 切到「BLE UART · lab.demo.uart」，切换和打开表单都不查询服务或连接。手动查询只发给当前 Host 的同包动作。切回 JSON 保留草稿，确认 UART B 后只打开该设备一次，65 字节分 64 和 1 字节回显。

**无线菜单和设备选择框。** [#1583](https://github.com/YanChao001/serial-workbench/pull/1583) 在[受控设备目录](../../e2e/browser/ble-simulator.spec.ts)复验。原无线子菜单在 360 像素窗口只显示约 53% 的端口项，按住空格移到另一目标会提前选中。现在按侧边可用宽度换行，当前目标保留勾选标记。

- 用两台同名设备，仅末尾的 A、B 有别。两倍像素密度下，核对 320 像素中文深色、360 像素英文浅色子菜单和 420 像素选择框的文字边界。方向键移到 B 时 A 仍是当前目标。选择 B 后回焦，重开菜单核对标记，再用鼠标重选。明确打开前零连接，打开后 B 收到一次请求。
- 两个入口分别按住 Enter 和空格，移动焦点后继续派发重复按键，再模拟组字和键码 229。目标仍为 A。单独按键选中 B，后续重复按键不重开列表，不连接、不写入。
- [窗口交接](../../e2e/browser/session-window.spec.ts)在菜单和设备列表展开期间分别送入会话请求，背景不接收焦点。Esc 退出后焦点回到对应入口，再发新请求才切换会话。另验设置定位链接、未保存的排版草稿及选区保留。

**断线窗口归属。** [BLE 与 TCP 受控回归](https://github.com/YanChao001/serial-workbench/pull/1220)覆盖没有可预填参数的重开。手选 UART A 或填写 TCP 地址后，同代状态刷新应保留输入。会话换代时旧窗口应关闭，不发起连接或发送。再次打开需重选服务或重填地址。

**TCP 地址和角色。** [#1584](https://github.com/YanChao001/serial-workbench/pull/1584) 在[连接表单](../../e2e/browser/plugin-transport.spec.ts)复验。新建客户端填 `localhost` 和 `43210`，切到监听后改为 `::1` 和 `43211`，来回切换应各自保留。角色列表按住 Enter 移焦不改角色。

- 地址粘贴 `debug.example:7000`，端口另填 `8000`。原表单会提交两份端口。现在回焦地址，提示端口单独填写，零请求。换成长主机名后用 Tab 进入预览、End 滚到底部。换成 `2001:db8::1` 后预览 `[2001:db8::1]:8000`，短预览不占 Tab，确认只提交一次。
- 宽窗地址和端口并排，420 像素中文窄窗分行。拒绝连接后保留输入，只显示一处错误，改址后清除旧错误。360 × 260 下聚焦端口，操作栏仍完整可见。取消并放弃后焦点回到打开按钮。

**TCP 透传断线重开。** 选择内置 TCP 客户端，连接成功后在连接栏核对主机和端口，IPv6 地址用方括号标示。悬停和辅助说明可查看完整目标。同名设备优先显示身份标识。发送 A、填写草稿 B。断线后撤下地址，再次打开，核对上次成功的客户端地址和端口。取消不连接，失败保留输入，修改地址后重新确认。新代次只在明确发送后收到 B。下次断线预填改址后的目标。同 ID 更换提供方或会话换代时收起旧表单。地址只在当前窗口、Host 和工作区有效，不写入绑定。新连接和监听不沿用该目标。重开时首次切到监听应为 `127.0.0.1` 和空端口，提交空端口只提示并聚焦端口。往返切换分别保留两份草稿，旧角色的失败提示不带入新角色。普通新建仅首次切到监听时带入客户端的手填值。

**连接确认与错误归属。** [#1589](https://github.com/YanChao001/serial-workbench/pull/1589) 在 [BlueZ 受控目录](../../e2e/browser/plugin-transport.spec.ts)中用同名外设、只差末位的长标识和同名服务检查选择。360 像素宽时设备名保持单行，标识可换行。操作栏显示外设标识、服务和写入模式，同名服务另列 UUID。用键盘可滚动长预览。仅打开选中的外设和特征一次。切回 JSON 保留草稿，不带入本次服务打开错误。

[模拟器](../../e2e/browser/ble-simulator.spec.ts)用 360 × 290 中文短窗核对设备忙时回到通知特征，刷新、打开与错误仍可见。目录失效时打开不可用，Shift+Tab 从刷新进入只读区滚动，Tab 返回刷新，恢复后再确认。

使用可选 [BLE UART 模拟包](../../packages/plugin-sdk/examples/reference-ble-simulator/)，无需配对或接线。工作台选模拟器，刷新服务，明确选择通知特征、写入特征和模式，再打开连接。UART A 可试两种写入，UART B 只允许无响应写入。切换服务后核对可用特征；打开失败保留草稿，目录查询失败禁止打开，刷新成功后再试。

- `pnpm plugin-sdk:fixture` 后运行 `node --test scripts/ble-simulator.test.mjs scripts/ble-stream.test.mjs`。检查过期版本、跨服务组合与非法模式被拒绝，20 / 64 字节边界分片回显、短读、满队列恢复、取消、关闭和重开隔离。
- `pnpm test:ui e2e/browser/ble-simulator.spec.ts` 核对中英文、窄屏和提交参数。选择第二个同名映射端口或确认 TCP 地址后发送一次，核对会话和字节。模拟映射端口断开时按发送快捷键，重开后草稿保留，只有再次明确发送才写入新代次。
- 从映射端口和改址后的 TCP 表单分别手动重开，检查新的 Raw 订阅从新代次位置 0 接管。延迟发给原订阅的最后一批数据，等新订阅建立后再释放。接收区只显示新回复，手动重开不展示自动恢复的历史快照。
- 在无线菜单选择模拟器的 UART B，用表单参数和工作台实际提交的字节驱动模拟流。63 个 `A` 后接「串口」，核对两次通知分别为 64、5 字节，接收区完整显示跨片的「串」。该场景不经过系统蓝牙栈。
- 断开 UART B 后手动重开。仅当前窗口、Host、工作区、设备与断线会话代次相同时预填上次成功的服务、通知及写入特征和模式。重新发现并核对完整目录，失败禁止打开，刷新成功后仍需确认。取消不连接，重开不重发草稿。其他会话换代后断开，须手选服务。
- 已准备固定 Node、设置 `SWB_NODE_RUNTIME_TEST_ROOT` 并完成 SDK 打包后，运行 `cargo test --locked -p serial-workbench-host --test client_parity node_transport::native_node_dynamic_transport_ble_simulator -- --ignored --exact --nocapture`。[四目标 Host](https://github.com/YanChao001/serial-workbench/actions/runs/49972330386)（`5468637d`）均已通过隔离 Host 安装、目录查询、拒绝旧版本和三次独立连接。每次连续发送两笔跨三片的数据，逐笔核对完整 TX 接纳区间和 Raw 回显。UART A 请求写、UART B 无响应写、UART A 无响应写分别回显 82、258、82 字节，逐次关闭。

**配对工作台与独立 TCP 对端。** Windows x64 的[配对浏览器](../../e2e/paired-browser-character-remap.mjs)经无线菜单打开内置 TCP，在连接栏核对回环地址和动态端口。[虚拟设备 Host](../../crates/host/tests/support/mapped_capture_browser.rs)核对对端实际收到的 8 字节、原始记录和发送回执，封存的录制包含两条 RX 和一条 TX。改址重连和映射端口的迟到帧隔离由上面的浏览器夹具验证。

NET-12 通过模拟 GATT 软件验收。另在[安装版与暂存版](./extensions.md#签名运行时与-sdk)核对签名包发现、请求写入和 41 字节回环。CONN-13 通过受控软件验收。SPP 使用映射端口仿真，TCP 另验独立回环，BLE 增加下述私有总线与 Host 联测。各平台的系统权限、物理 SPP、BLE 和网络模组仍待实机验收。

### Linux BLE UART（BlueZ）

按 [SDK 指南](../../packages/plugin-sdk/README.md#linux-ble-uart)构建独立包。先用私有对端验软件，再在有权限的 Linux Host 上连接两台同名、服务 UUID 相同的测试设备。

- 运行 `node --test scripts/bluez-dbus.test.mjs scripts/bluez-uart.test.mjs scripts/build-bluez-uart.test.mjs`。Linux 从 ZIP 加载入口，测试将系统总线地址重定向到私有 Unix 套接字。其他平台向同一后端注入私有回环总线。核对修订错配和打开前地址变化均不订阅，通知只来自选择的外设。零等待不发送，通知溢出中止，断开唤醒等待读取。
- 固定 Node 运行时就绪并设置 `SWB_NODE_RUNTIME_TEST_ROOT` 后，运行 `node scripts/test-bluez-host.mjs`。测试专用 ZIP 只连接脚本创建的回环总线。隔离 Host 从本地安装、确认执行信任并启用。查询可用时，未授权设备仍禁止打开。授权后分别以有响应、无响应模式发送 41 字节，逐片核对 20、20、1 字节、完整 TX 回执和 RX 原文。重开使用新的目录修订与会话，另一台设备不收任何写入。
- 运行 `pnpm test:ui e2e/browser/plugin-transport.spec.ts -g BlueZ`。空目录禁用打开，键盘切换同名外设后必须重选服务。刷新清空外设，连接请求仅带本次选择。400 × 760 窗口应直接看到操作按钮。缩至 400 × 360 后，从写入模式按两次 Tab，焦点依次到「刷新服务」和「打开」，按钮应完整可见。
- 实机另验系统权限、服务解析、通知、协商长度、断线和重连。断开再连同一外设，旧目录应被拒绝。关闭会话不应断开系统中的设备。记录系统、BlueZ 版本、适配器和外设型号。

**本轮证据。** [Linux x64 连接专项](https://github.com/YanChao001/serial-workbench/actions/runs/51001028547)（`682db0df`）核对 ZIP、私有 Unix 总线和窄窗表单。查看 `connection-presets` 的 `bluez.log` 和 `keyboard.log`。Windows x64 在 [#1288](https://github.com/YanChao001/serial-workbench/pull/1288) 的 `901caf58` 复验隔离 Host 与私有回环总线。同地址、同服务外设重新上线后，旧连接无法继续读写，重新选择后恢复收发。两次构建的交付包内五个文件逐字节相同。Windows 运行了测试专用入口，未接入 Windows 系统蓝牙。

## 连接类型与能力（CONN-15）

[#1860](https://github.com/YanChao001/serial-workbench/pull/1860) `plugin JSON composition` 在合法 JSON 字符串内输入候选，点击打开或按住到确认后才松开均无请求。重新点击只提交确认值 `line-二`。服务拒绝后取消候选，原错误和草稿应保留。`offline SDK BLE ZIP` 验证同一按压不会切换到发现模式或触发查询。长草稿的语法色与末行光标同步。失败后放弃草稿应回到同一设备可用的打开按钮，原按钮已替换且目标不匹配时优先回到设备选择框。中英文目录过期测试同时核对警告和完整设备名，恢复后仅保留设备名。

**通用插件参数。** [浏览器用例](../../e2e/browser/plugin-transport.spec.ts)用长 JSON 草稿复核宽窗和中英文短窗。末行编辑后按 Tab 到打开按钮，按住回车触发本地校验。错误可读，焦点返回编辑区，光标所在末行仍可见。长按既不新增换行也不发请求，松开再按可换行。有效参数被服务拒绝时保留提交焦点与草稿，重新按下才能重试。取消放弃后保留草稿，确认放弃后返回触发按钮。

未绑定设备且尚未打开会话时，展开设备列表并确认当前默认设备。让后台发现结果在列表首位插入其他设备，核对设备名和打开按钮仍指向原设备，刷新不得触发打开。在未绑定视图明确选择端口，依次模拟驱动描述更新、同 ID 换板、端口消失和替换板重新出现。仅更新驱动描述时保留选择。换板或消失后显示未匹配，不能沿用原选择或改开首项。明确重选后只打开一次。已有绑定的视图在临时选择的端口消失时回到原视图。

在工作台选择受控 TCP、UDP、WebSocket 和 RFC 2217 对端，检查连接入口和参数面板。打开前按插件与提供方识别类型，普通网络连接隐藏串口参数，RFC 2217 保留初始串口配置。打开后以当前设备的会话能力为准。切换设备时不能沿用上一个会话的能力。

无串口配置能力时隐藏串口字段并停用应用操作。单独核对读取等待、发送回执等仍可用的操作。用 `e2e/browser/plugin-transport.spec.ts` 对照 TCP 打开前后的摘要、参数与收发，用组件测试覆盖只读、PTY 和切换设备。

本机桌面按附着结果校验管道表单。用 `plugin-transport.spec.ts` 模拟三种本机平台，核对 Windows 拒绝 Unix 路径、Linux 拒绝裸管道名、macOS 拒绝 104 字节路径。错误时焦点留在输入框且无请求，修正后只提交一次。平台未知时保留下列跨平台提示。Windows 只填管道名，128 字符可用，129 字符拒绝。Unix 路径按 UTF-8 字节计数，输入 `/` 和 34 个「界」应显示 103 字节。104–107 字节提示仅 Linux 可用，108 字节回车应保留焦点且不发请求。配对浏览器不根据客户端系统排除远端合法路径。

[#1590](https://github.com/YanChao001/serial-workbench/pull/1590) 在[同一草稿](../../src/features/workbench/pipe-connection-parameters.test.tsx)切换 Host 平台，104 字节路径在 macOS 下禁止提交，在 Linux 下可用，Windows 需要裸管道名。未知平台保留跨平台提示。已知平台只显示对应的字节上限。非法路径无预览，提交回焦输入框。

[中文 360 × 265](../../e2e/browser/plugin-transport.spec.ts) 输入带连续空格的 94 字节路径。核对完整预览、输入框、设备忙、取消与打开。按住 Enter 只提交一次。设备忙不把合法路径标为错误，修改后再改回原值也不恢复旧反馈。解除忙状态后重新确认，逐字核对两次请求，零发送。三种平台另验组字不提交、Tab 经取消到打开及反向返回。

[本机管道参考包](../../packages/plugin-sdk/examples/reference-pipe/)通过 SDK 传输接口返回字节流，不声明串口控制。用 `node --test scripts/reference-pipe.test.mjs` 在 Windows 创建随机命名管道，在 Linux 和 macOS 创建临时 Unix 域套接字。核对含零字节的回显、短读后 EOF、取消读取后续读、停用时关闭和无效端点拒绝。执行 `pnpm plugin-sdk:pipe` 后用 `node scripts/reference-pipe.test.mjs --bundle` 隔离加载独立入口，复跑同一组断言。安装与授权由下方 Host 联测覆盖。

Windows 已通过随机命名管道验证。[工作台用例](../../e2e/browser/plugin-transport.spec.ts) 从「本机管道」表单取得端点，核对非法输入不提交、打开后仅显示字节流能力。在无头浏览器中发送 `00 FF 0D 0A`，夹具把请求交给真实 SDK 连接，分次读取回显并送回接收区。点击关闭会话后等待对端关闭，再交付关闭回执。全程只有一次发送。

[管道脚本联测](../../crates/host/src/node_actions/trusted_script_tests.rs)使用固定 Node，按下方脚本入口运行 `native_node_signed_user_script_records_local_pipe_exchange`。测试把已配对的 SDK 传输通道交给 Host 测试打开器。操作员注册临时录制，客户端普通身份获准写入该目标。确认脚本只发一次 `00 FF`，独立管道对端返回 `81`。封存后用回放读取器核对指纹、完整性、连续性、唯一发送意图与已接纳回执、实际 RX 及对端关闭。

候选 `1a428d62` 的 [Windows x64](https://github.com/YanChao001/serial-workbench/actions/runs/49729931577/job/153201523359)、[Linux x64](https://github.com/YanChao001/serial-workbench/actions/runs/49729931577/job/153201523571) 和 [Apple Silicon](https://github.com/YanChao001/serial-workbench/actions/runs/49729931577/job/153201523424) 均通过管道 SDK 与 Host 联测。[Intel Mac](https://github.com/YanChao001/serial-workbench/actions/runs/49733169711/job/153204067113) 在 `c5f8362f` 通过 Host 联测。Windows 用命名管道，Unix 用域套接字。[安装后工作台联测](../../crates/host/tests/client_parity/paired_pipe.rs)在 `5468637d` 的 [Windows](https://github.com/YanChao001/serial-workbench/actions/runs/49972330386/job/154083861668)、[Linux](https://github.com/YanChao001/serial-workbench/actions/runs/49972330386/job/154083861704)、[Apple Silicon](https://github.com/YanChao001/serial-workbench/actions/runs/49972330386/job/154083861732) 和 [Intel Mac](https://github.com/YanChao001/serial-workbench/actions/runs/49972330386/job/154083861679) 均通过。隔离 Host 仅启用虚拟设备和插件，安装测试签名的管道包后，配对浏览器从设备目录选中该提供方并只提交一次端点。独立对端收到 `PIPE-PING`，接收区显示 `PIPE-PONG`，关闭会话后对端收到 EOF。四份日志的 `paired_pipe` 均确认打开、接收和关闭成功。

复验时准备固定 Node 和无头 Chromium，设置 `SWB_NODE_RUNTIME_TEST_ROOT`，运行 `pnpm build:web`、`pnpm plugin-sdk:fixture` 和 `cargo test --locked -p serial-workbench-host --test client_parity node_transport::paired_browser_opens_installed_pipe -- --ignored --exact --nocapture`。Windows 用随机命名管道，Unix 用临时目录下的域套接字。

文件回放用 `e2e/browser/replay-layout.spec.ts` 核对只读边界。读取后仍可编辑草稿，Ctrl+Enter 保留草稿且不写入，发送与发送文件按钮说明只读原因。可以复制和定位原始字节。检查没有发起连接或写请求。向独立目标重放另见 `replay-transmit.spec.ts`。

脚本按[固定 Node 验证入口](../testing.md#持续集成)准备运行时，运行 `cargo test --locked -p serial-workbench-host --lib native_node_signed_user_script -- --ignored --test-threads=1`。同一份脚本分别通过 Virtual Echo、随包 TCP 和 Unix 私有 PTY 会话发送 `00 FF`。虚拟回环返回原字节，独立 TCP 和 PTY 对端返回 `81`。核对脚本读回、收发钩子、日志、会话代次和 TX 回执，关闭 TCP 会话后对端须读到 EOF。Windows 已通过虚拟回环和 TCP 联测。PTY 与录制回读复用同一非阻塞主端。三条路径均不枚举系统串口。

录制与回读共用同一组断言。独立对端接收包含零字节和 `FF` 的请求，返回不同的二进制响应。封存后验证容器完整、源连续、无未结操作，再通过 `replay.read` 逐项对照实时 Raw 的 RX、发送意图及 TX 回执，保留事件序号、时间和原始分块。

- 固定 Node 环境运行 `cargo test --locked -p serial-workbench-host --test capture_api_host bundled_tcp_replays_the_original_binary_exchange -- --ignored`。Windows 已通过随包 TCP 与独立回环对端联测。
- Unix 运行 `cargo test --locked -p serial-workbench-host --test capture_api_host pty_capture_replays_binary_exchange`。测试只打开本次新建的 PTY。

候选 `5502ef12` 的 [Linux x64](https://github.com/YanChao001/serial-workbench/actions/runs/49560296628/job/152655054663) 与 [macOS Intel](https://github.com/YanChao001/serial-workbench/actions/runs/49560296628/job/152655054591) 均通过私有 PTY 录制回读和用户脚本收发。核对日志时，普通测试轮跳过脚本用例，固定 Node 轮的 `native_node_signed_user_script_uses_private_pty_session` 才是执行结果。候选 a7792a62 的 [macOS Apple Silicon](https://github.com/YanChao001/serial-workbench/actions/runs/49577744862/job/152714612977) 已实际通过该脚本、pty_capture_replays_binary_exchange_with_independent_master 及跨进程 PTY 往返，整轮四目标门禁仍未通过。

## 在线配置恢复（CONN-16）

**授权与提交。** [#1776](https://github.com/YanChao001/serial-workbench/pull/1776) [双设备复验](../../e2e/browser/m1b-observability.spec.ts)挂起改参检查。按 Esc 出现未保存确认，放行旧检查后取消退出，保留 57600，零提交。380 × 425 窗口可停止等待并回焦应用按钮。继续编辑或切到同名设备也会撤回检查，切回保留原草稿。已提交 57600 后改填 38400，底栏仍列出提交值 57600。只发出一次请求，取消终态不覆盖新输入。[组件复验](../../src/features/workbench/session-controls.test.tsx)核对换设备和会话换代后，旧操作的取消入口及迟到回执不接管新表单。

[#1650](https://github.com/YanChao001/serial-workbench/pull/1650) [同名设备切换](../../e2e/browser/m1b-observability.spec.ts)在开端口前后都显示来源。同一会话和代次内，第一台输入 57600，换到第二台仍显示其实际值 115200，应用禁用。按 Esc 默认聚焦取消，取消后切回第一台可继续编辑，未提交配置。[组件回归](../../src/features/workbench/session-controls.test.tsx)核对同一设备改名保留编辑，还原一台不影响另一台，未编辑字段跟随最新值，试探期间不显示临时速率。

**在线编辑与还原。** [#1558](https://github.com/YanChao001/serial-workbench/pull/1558) 用 `pnpm test:ui e2e/browser/configuration-events.spec.ts` 核对端口和会话。原值 115200，本地输入 57600 后由另一视图更新为 38400，读取等待更新为 33 ms。保留本地波特率和外部等待值，底栏列出还原值 38400。在 380 × 425 窄窗填 0，错误关联输入框，还原与应用同排可见。还原后焦点回编辑字段，未改参或发送。中文深色场景在复核授权时撤权，保留草稿且不提交。

[组件回归](../../src/features/workbench/session-controls.test.tsx)另验提交期间可继续编辑、还原暂不可用。部分成功只更新确认过的还原值，可展开参数回执对照请求与实际状态。配置修订更新后，迟到的旧回执不覆盖新值。

[线路控制回归](../../src/features/workbench/session-controls.test.tsx)中分别模拟 DTR 请求开、实际关和 RTS 请求关、实际开。手动控制应提示一次「未应用」，回执保留请求值、实际值和 Host 的确认状态。值一致时不提示。再对照[无头批次](./automation.md#无头批次与退出契约auto-11auto-17)核对电平不符后零追加发送。

沿用[配对浏览器联测](#自动重连conn-07)环境，将 `SWB_TEST_CONFIGURATION_BROWSER_OUTPUT` 设为另一个独立收据目录的绝对路径，运行 `cargo test --locked -p serial-workbench-host --test device_runtime_host paired_browser_reconnect::paired_browser_confirms_partial_configuration_from_ipc -- --ignored --exact --test-threads=1`。

1. 浏览器输入草稿，另一 IPC 客户端请求偶校验。受控设备只拒绝校验位。即使操作终态为成功，也须检查字段状态、读回值和 `txGate`。参数待确认时禁止发送，草稿仍可编辑。
2. 记录配置边界与会话修订。自动重连停止也会推进会话修订。浏览器以最新会话修订重新提交完整读回值，允许直接确认未改动的字段。
3. 核对会话代次与持口不变，恢复可写后只在用户再次提交时写入。另用组件测试检查选择文件时变为只读、切换代次、配置变为待确认以及 LAN 票据释放。

**设备线程复核授权。** 运行 `cargo test --locked -p serial-workbench-host --lib regrant_does_not_revive -- --test-threads=1`。[受控回归](../../crates/host/src/transmission/fix_round1_tests.rs)在调度检查后、设备线程执行前撤销写权限并重新授权，延后异步通知。原发送零写入，原配置未到驱动，配置修订、Raw 游标不变。新请求仍可显式发送。

**配置投递。** 运行 `cargo test --locked -p serial-workbench-host --lib mailbox_configure -- --test-threads=1`。[受控设备队列](../../crates/host/src/device/sessions.rs)已满时返回 `HOST_BUSY`，已关闭时返回 `BACKEND_DISCONNECTED`，两者均为明确失败。满队列分别核对原本可写、待确认和控制状态未知的会话，内存与持久化快照、Raw 游标保持不变，原本可写的会话可再次显式发送。排队后在驱动调用前取消，应得到 `Cancelled`，配置回调未执行，原始数据、配置修订和发送权限不变。设备线程在关闭期间明确拒绝时也不产生配置边界。

**控制面板的目标和操作。** [#1557](https://github.com/YanChao001/serial-workbench/pull/1557) 在英文宽窗与中文 360 × 580 窄窗核对端口、主机、会话和代次。滚到清理区时仍可切换回执页，清理与观察 OS 队列之间有分隔。时长填 0 时按钮禁用，输入框关联可读范围。长按 Enter 启动队列观察，不得立即停止或排空队列。受控样本从 37 B 变为 0 B 后自动停止观察。

RTS 结算后焦点回到原按钮。发送定时 BREAK 后，停止可用时接收焦点，长按不会直接取消。单独按键请求停止后，收到清线终态前不得重新发送。焦点丢失时回到发送入口，期间转到回执页或切换会话代次则保留新位置。

**控制线与清理确认（LINE-06、LINE-08、LINE-16）。** 运行 `pnpm test:ui e2e/browser/m1b-observability.spec.ts -g "control lines require|queue review|purging queues|stopping a finite BREAK|OS queue" --workers=1`。在 BREAK 时长框按住 Enter，Tab 或 Shift+Tab 移至 BREAK 或 RTS 时重复键不得调用 Host。松开重新按键只执行一次。

清理确认默认聚焦取消，Esc 返回入口。按住回车进入确认后移到清理按钮，重复键不能清空队列。变为只读、换会话或修订号变化后原确认失效。窄窗复核中文「双向」与「应用 + 驱动」。只清驱动 TX 时应仅提交一次所选范围。用 [组件测试](../../src/features/workbench/session-controls.test.tsx) 检查部分完成的操作号、已知字节范围和未知标志分别显示。物理电平和驱动丢弃量另验。

[清空队列测试](../../crates/host/src/device/sessions.rs)中的 `queued_purge_distinguishes_refusal_from_lost_driver_reply` 对照排队期间取消和设备线程失联。驱动明确未执行时不产生数据缺口，丢失回执时保留范围未知。

若改参投递后失去回执，仍按[配置与读回](../architecture.md#配置与读回)处理。另用 [MCP 联测](../../crates/host/tests/session_tx/lan_receipts.rs)的 `mcp_route_cancels_inflight_configuration_without_hiding_partial_readback` 在驱动执行中取消，核对部分读回和待确认状态。

用[配置面板用例](../../src/features/workbench/session-controls.test.tsx)先推送配置修订 2 的 57600，再推送修订 3 的 38400，最后返回修订 2 的成功回执。面板应保持 38400，已有新草稿时仍可重置到 38400，设备记忆不写旧值。仅普通会话修订前进时，仍应采纳当前配置回执。

[MCP stdio 受控后端](../../crates/mcp/tests/stdio_roundtrip.rs)（`dadfb36e`）在波特率已改为 57600、偶校验被拒绝时申请取消。同一操作返回部分生效的逐字段结果。待确认期间写入为零，用最新修订确认读回值后，仅显式提交的 `OK` 写入一次。[参数面板](../../src/features/workbench/session-controls.test.tsx)（`3975661e`）另验已取消、部分生效、未知结果以及移除旧修订回执。其他客户端只展示当前回执，不能从本面板代为取消。[LAN 同步检查](./lan.md#lan-mcp-断线恢复与串口回环)另含在途取消与重连后幂等重提。

**收发模式独立（LINE-11）。** 2026-12-15 Windows 受控复验中，配置边界为 3，浏览器用会话修订 4 确认读回值，确认后为 5。Host 仅打开一次。核对[浏览器收据](../../e2e/paired-browser-reconnect.mjs)的 `independentModes` 和 [Host 对端](../../crates/host/tests/support/paired_browser_reconnect.rs)的逐笔写入。

1. **HEX 草稿。** 接收切到 HEX，核对 `check-config\r\nwrite-ready\r\n` 共 27 字节的摘要，发送仍为文本 `CHECK`。发送切到 HEX，将第八个字符改为 `Z`。接收改为每行 8 字节，核对分行为 8、6、8、5 字节，关闭显示选项后焦点回到原按钮。接收切回文本，核对两条原文、HEX 草稿和读屏错误位置。发送保持禁用，快捷键只选中错误字符。改为 `5` 后显示 5 B，点击发送仅写入一次 `43 48 45 43 4B`。
2. **多行文本。** 接收切回 HEX，发送切回文本。输入 A、Enter、B，草稿为 `A\nB`，预览 3 B。选择 CRLF 后预览 5 B，草稿不变，尚未新增写入。按 Ctrl/Cmd+Enter 后仅新增一次 `41 0A 42 0D 0A`。核对第二笔接纳区间 `[5, 10)`，排除首笔回执。只取 RX 复核原 27 字节和行宽，单独核对两笔 TX 回显。
3. **保留原始换行。** 将 `41 0D 0A 42` 从 HEX 切换为文本，预览含行尾为 6 B。只在末尾追加 C，预览为 7 B。再次显式提交，第三笔接纳区间为 `[10, 17)`，对端收到 `41 0D 0A 42 43 0D 0A`。正文的 CRLF 和追加的行尾分别保留，RX 分行不变。
4. **行输入。** 切换后保留第三笔多行草稿，多行和空稿按 Enter 均无新增写入。输入 `PING`，预览 6 B，按 Enter 后核对 `independentModes.singleLine` 第四笔接纳区间 `[17, 23)`，对端仅收到一次 `50 49 4E 47 0D 0A`。接收仍按 8、6、8、5 字节分行。

[命令序列联测](../../e2e/browser/command-sequence.spec.ts)在接收区按 8 字节显示 HEX，发送区选择行模式和 CRLF，设置字符 X 替换为空。空稿、多行和仅含 X 的草稿不得产生写入。输入 `XPING`，Shift+Enter、合成中的 Enter 和重复按键均不提交。按一次 Enter 后，录制仅保留实际写入的 `50 49 4E 47 0D 0A` 和 1001 ms 等待设置。审阅时不重放，显式运行才调用内置动作。切回工作台核对接收仍为 8、1 字节两行。

[内置处理器测试](../../scripts/command-sequence.test.mjs)通过随包注册入口执行同一录制步骤，受控写入恰好一次，不再追加行尾。[发送面板测试](../../src/features/workbench/send-panel.test.tsx)另验退格删除全部正文时不发裸行尾。真实输入法候选确认与原生快捷键另验，设备实际参数支持、驱动读回和控制线响应留待实机。

## 队列观察与清理（LINE-16）

[#1776](https://github.com/YanChao001/serial-workbench/pull/1776) [同端口换代](../../e2e/browser/m1b-observability.spec.ts)在清空确认按钮上按住空格，端口名不变、会话代次从 1 变为 2。与会话同步提供新代输入采样，核对 CTS 从开到关且没有报错。旧确认关闭，松键不清空，焦点留在控制页。重新打开时默认聚焦取消，按 Esc 回到清空入口。

[#1650](https://github.com/YanChao001/serial-workbench/pull/1650) [控制页与清空确认](../../e2e/browser/m1b-observability.spec.ts)在 420 × 540 窄窗显示相同的设备来源。换设备后确认关闭，焦点留在控制页，切回也不恢复确认，清空请求为零。另用[相同显示名和修订号](../../src/features/workbench/session-controls.test.tsx)验证仅设备标识变化也能撤销确认。

[#1578](https://github.com/YanChao001/serial-workbench/pull/1578) 在[受控会话](../../e2e/browser/m1b-observability.spec.ts)区分应用队列等待与驱动排空，计时口径见[等待与超时](#等待与超时line-17)。

- 中文深色 360 × 600 和英文浅色 880 × 600 的只读会话可等应用队列，无法排空驱动。非法 ID 和越界时长不提交。长按 Enter 只启动一次，取消目标是本次等待。最终取消或超时后焦点回到入口，改写草稿不改变底部显示的截止 ID。
- 从近期操作选取只填入 ID，明确提交后才等待。驱动排空分别返回已确认和取消后的未知结果，后者提示核对连接。未用队列结算或驱动排空代替对端收讫。
- [组件回归](../../src/features/workbench/session-controls.test.tsx)核对 Host、会话、代次、动作种类、ID 长度、权限撤回与其他客户端的待办归属。真实硬件缓冲与线路时序另验。

[#1575](https://github.com/YanChao001/serial-workbench/pull/1575) 用[无头场景](../../e2e/browser/m1b-observability.spec.ts)复查只读观察和可写清理。运行 `pnpm test:ui e2e/browser/m1b-observability.spec.ts -g "OS queue|purging queues"`。

- 中文深色 360 × 600 与英文浅色 380 × 600 下，按 Enter 开始、停止、重新等待到超时。按钮边界和下方输入区不动，最后的 20 位字节数完整，时间保留毫秒。服务忙时原位显示原因并撤下旧样本，手动重试到 0 B。全程没有控制写入。只读数值不证明驱动排空或对端收讫。
- [组件回归](../../src/features/workbench/session-queue-wait.test.tsx)覆盖授权未决、续期、撤权、换代和晚到的零值。停止与超时保留最后读数，撤权后清空，恢复权限不自动重启。
- 确认清理后暂扣回执，确认框关闭时入口仍禁用。回执到达后焦点从控制页返回清理按钮。期间已切换到回执页则保留新焦点。每次确认只提交一次。

## 连接故障与系统引导（CONN-08／CONN-09）

**打开目标与重试。** [同名对端](../../e2e/browser/connection-notice.spec.ts)延迟返回时，按住回车只发起一次打开，焦点回到设备选择器，列表保持收起。失败时通知应显示发起请求时的设备标识与可读原因，保留原目标时可用 Tab 定位后明确重试。若已改选另一设备并输入草稿，旧请求成功或失败都不得切回、改写输入或抢焦点。另一设备不显示原设备的诊断入口。

**软件验收（CONN-09）。** [四目标预检](https://github.com/YanChao001/serial-workbench/actions/runs/50554742470)在 `bc2cba22` 核对平台串口后端、中英文首次引导和权限恢复。各目标通过 353 项组件与 77 项 Chromium 测试，平台串口后端分别通过 Windows 43 项、Linux 36 项、两种 macOS 各 34 项。另有 24 项身份、6 项 Host、9 项重连和 7 项波特率轮试在四目标均通过。测试使用隔离配置和模拟目录。全新系统账号下的权限变更、驱动安装、实物识别及复查仍需单独验收。

**首次连接没有端口。** 打开「设备 → 在线设备 → 找不到串口？」。本机已知 Host 平台时预选对应系统。配对浏览器或远端平台未知时，手动选择设备所在电脑的系统。按提示检查后点击「刷新设备列表」，核对当前 Host 的串口数及新增、消失的端口名，再到连接栏选择目标。每次刷新以点击前的有效列表为参照，后续插拔会同步更新对照。刷新前列表已过期时只核对新总数。同名端口更换设备 ID 或枚举指纹时提示核对身份，身份信息未变时单独提示驱动变化。端口名唯一时并列显示刷新前和当前的驱动信息，未上报的一侧显示「未知」。重名时只提示变化，不推断驱动版本升降。重排列表不应误报。消失和新增的端口名均无重名、两次目录中序列号均唯一且作为身份依据、VID/PID 齐全且一致时，提示可能的端口名变化。若两块板互换端口名，两边都满足上述身份条件且能反向对应时，列出两个换口方向，保留身份变化提示，不计为新增或消失。只有单边证据时不推断互换。仍需人工核对。新增、身份变化或驱动变化的端口在当前目录中名称唯一时，可按 Enter 跳到设备详情标题。原筛选隐藏该设备时清空筛选，仍能看到时保留。重名、已消失和过期的条目不能跳转。刷新和查看均不自动打开设备，不修改绑定或系统设置。

[无头工作台](../../e2e/browser/missing-port-guide.spec.ts)用英文浅色宽窗和中文深色窄窗验证键盘展开、三平台提示与 axe 扫描。按 Enter 刷新，等待期间焦点留在按钮，重复按键只枚举一次。若按 Shift+Tab 回到系统选择框，刷新完成不抢焦点。仅有虚拟设备、目录清空及重新出现串口时均不打开设备。再次刷新后替换一个端口，核对总数不变、旧名消失和新名出现，长路径在窄窗内换行。[端口定位](https://github.com/YanChao001/serial-workbench/pull/1025)已核对按 Enter 后焦点落在详情标题，仅清除遮挡目标的搜索词，未追加刷新或连接请求。[组件测试](../../src/features/workbench/missing-port-guide.test.tsx)另验平台预选、刷新中重复操作、列表过期和失败后重试。[原生桌面首次启动](../../e2e/specs/workbench.mjs)在隔离配置首次连接前检查本机系统预选与对应步骤，刷新后核对端口数或无端口提示，并查询 Host 确认前后均无会话。候选 `d0779fe9` 的 [Linux](https://github.com/YanChao001/serial-workbench/actions/runs/50141733683) 与 [Windows、两种 Mac](https://github.com/YanChao001/serial-workbench/actions/runs/50141910357) 的首次刷新用例均通过。Windows 后续签名终端场景失败，单独跟踪 [#996](https://github.com/YanChao001/serial-workbench/pull/996)。全新系统账号下的驱动、权限变更和真实设备识别另验。

在连接栏打开目标端口。制造一次明确的共享冲突、一次系统拒绝访问和一次端口不可用。Windows 驱动阻止加载单独核对系统报告。打开连接按钮旁的「查看连接故障」，核对当前端口、分类和可执行步骤。明确的共享冲突提供系统侧查询占用者的方法。验证过程中只有实际查询确认的进程才计为占用者。系统拒绝访问无法区分原因时显示待检查，应用授权拒绝仍提供明确授权入口。

[#1699](https://github.com/YanChao001/serial-workbench/pull/1699) 在 360 × 520 中英大字号下按住 Enter 打开「错误码」。单行错误码按内容高度显示，Esc 返回触发按钮，Shift+Tab 移至重试。重复回车不增加虚拟设备的连接请求，松开重新按才增加一次。设备更替时焦点退回「检查项」，再按回车只展开选项。Esc 先关选项再关窗口。恢复访问另验组字中的回车和空格。

运行 `pnpm test:ui e2e/browser/troubleshooting.spec.ts e2e/browser/session-reconnect.spec.ts --grep "held Enter across|a focused retry|disconnection diagnostics review"`。断连需重新确认设备时，从错误码移焦同样不能误进设备绑定。明确进入并保存后仍须手动打开设备，草稿保留且零发送。

核对弹层、窗口边界和连接栏尺寸。换选端口后原错误不跟随，重试不能指向替换设备。即使设备 ID 相同，换 Host、端口名或指纹时也应撤下打开操作。关闭诊断、明确重选后再试。[浏览器回归](../../e2e/browser/troubleshooting.spec.ts) · [诊断面板](../../src/features/workbench/diagnostic-panel.test.tsx)

端口名无法确定系统时，本机诊断和缺失端口引导都使用 Host 提供的平台。用 Windows 浏览器标识测试 `/dev/ttyS0` 拒绝访问，核对 Linux、macOS 和 Windows Host 分别给出各自步骤。平台未知时显示通用检查方法，不根据浏览器猜测系统，不自动重试。

配对浏览器和 LAN 连接按设备所在系统核对指引。Windows 查看设备管理器，macOS 查看系统信息及适用的扩展设置。Linux 在设备所在电脑核对串口读写权限、所属组和运行 Host 的账号。分别使用全新用户环境和实际硬件核对系统步骤，显式修复后从端口列表复查。诊断过程不执行系统变更。

用 Windows 浏览器配对 Linux Host。打开 [`/dev/ttyUSB0`](https://docs.kernel.org/usb/usb-serial.html)、[`/dev/ttyACM0`](https://docs.kernel.org/usb/acm.html) 或驱动为 `tty0tty` 的 `/dev/tnt0`，系统拒绝访问时显示 Linux 步骤。远端平台未知且只有 `/dev/ttyS0` 或缺少驱动信息的 `/dev/tnt0` 时保留通用提示。应用拒绝授权时只引导恢复授权。打开诊断不应触发第二次连接或回退至本地串口。

**系统步骤。** 在「找不到串口？」中选择系统，分别核对 [Windows 11 的可选驱动更新](https://support.microsoft.com/zh-cn/windows/hardware/drivers/automatically-get-recommended-and-updated-hardware-drivers)、[macOS 15 前后的扩展入口](https://support.apple.com/zh-cn/120363)和 Linux 的端口路径示例及 Host 账号所属组。执行检查时使用设备所在电脑的实际端口。工作台只提供步骤，系统授权和安装由用户处理。

**设备权限恢复。** [中英文浏览器回归](../../e2e/browser/platform-guidance.spec.ts)覆盖 Windows、Linux 与 macOS 的模拟端口。Windows 和 Linux 先重试失败，按 Esc 回到诊断入口，刷新设备列表后再次打开诊断。三平台均在诊断中模拟权限恢复，不自动打开或订阅。按 Enter 后只对原设备新增一次请求，错误与重试入口消失，唯一的订阅收到 `OK`，全程零发送。全新账户的系统权限另验。

**设备更换。** 打开失败后，在进入诊断前或诊断期间更换同名同 ID 设备。核对 Host、设备 ID、系统名与指纹，序列号不同的设备不能沿用旧失败重试。仅更新厂商描述时保留诊断。

软件验收运行 `cargo test --locked -p serial-workbench-host --lib device::serial::`、`pnpm exec vitest run src/features/workbench/diagnostic-panel.test.tsx src/features/workbench/workspace-layout.test.tsx src/providers/host-controller.test.ts src/features/workbench/missing-port-guide.test.tsx` 和 `pnpm test:ui e2e/browser/missing-port-guide.spec.ts e2e/browser/platform-guidance.spec.ts e2e/browser/troubleshooting.spec.ts --workers=1`。 [平台与尺寸回归](../../e2e/browser/platform-guidance.spec.ts) · [显式复查](../../e2e/browser/troubleshooting.spec.ts) · [Windows 系统错误](https://learn.microsoft.com/en-us/windows/win32/debug/system-error-codes--1000-1299-)

2026-12-09 Windows x64 候选 `90e7a333` 通过 31 项 Rust、167 项 Vitest 与 27 项 Chromium 用例。串口后端分别核对 Windows 共享冲突、拒绝访问、设备断开和驱动阻止加载。浏览器在 420 px 中文暗色和 880 px 英文浅色核对故障入口、窗口边界、错误码按需展开、移除重复通知、键盘回焦和单次打开请求。物理端口占用、全新系统用户环境与正式发行继续验收。 [交付与验收记录](https://github.com/YanChao001/serial-workbench/pull/325)

本机证据位于 `.cache/conn-08-open-diagnostics-20261209-0505/`。`host.log` 的 SHA-256 为 `4c9b4f83e748de1e8eb43c8072d1ef80ad9f1968daf4925707427ae0d57f0961`，`unit-delivery.log` 为 `62489a57644c6b30b6754af2a6c588a8ddf53d4fcd1b0eb86ad5fbfcb65940e6`，`browser-delivery.log` 为 `bebe4de7c67732f8cc7f8a110426023e1e85edbe16515506fdff9d3a7dbf2802`，`browser-notice.log` 为 `6532dd0869ae2d3c4650fadb6baa47a055915bf2eef38ef23fcbfe12be408090`。两轮浏览器用的 `web-delivery/index.html` 为 `12908c71e3a2d51e7375d9c878106f29aff9bac69c9ee5536c1bfac206e5272b`。

## 连接时序编排（CONN-10）

[#1736](https://github.com/YanChao001/serial-workbench/pull/1736) [停止按压和迟到回执](../../e2e/browser/tool-stop.spec.ts)与[回放](./replay.md#发送式回放保护log-14)共用场景，核对同设备两次时序之间不转交按压和错误。窄窗从活动定位其他客户端的连接时序，顶部显示任务编号、设备、来源和执行状态，不提供取消或重新执行，返回活动无写入。

[#1612](https://github.com/YanChao001/serial-workbench/pull/1612) [连接序列](../../e2e/browser/connection-sequence.spec.ts)分别向打开前等待、步骤等待和就绪超时粘贴两行数字，保留分隔，标明有误的步骤并阻止启动。更正后按原序列提交。

[#1551](https://github.com/YanChao001/serial-workbench/pull/1551) 在[受控浏览器](../../e2e/browser/connection-sequence.spec.ts)复现长按 Enter 连续下移和删除后误添加 DTR 步骤。修复后，移到中间仍聚焦方向按钮，到边界转到该步骤类型，删除最后一步后停在「添加步骤」。恢复空白后直接关闭，编辑和校验期间未提交时序。

420 px 中文深色核对 DSR/DTR 占用、连接后等待和就绪超时合计 24000 ms 可运行，增加 1 ms 即提示总值和上限。英文浅色核对 RTS/CTS、连接前等待、单步时限、非法和超长 HEX，错误描述关联对应控件。窄窗和宽窗均核对运行位置。显式运行后检查步骤顺序和字节，取消后保留已打开会话的回执。

键盘编辑（UX-02）使用 Enter 连续移动同一步骤。可继续移动时焦点跟随方向按钮，到达首尾后回到该步的类型选择。删除后依次优先聚焦下一步、上一步、添加步骤。清空后不能运行。用 `pnpm test:ui e2e/browser/connection-sequence.spec.ts --workers=1` 核对焦点、流控冲突和提交顺序。

Windows x64 隔离 Host 加载随包签名插件。内存对端先确认 DTR、RTS 依次拉低，等待 30 ms 后依次拉高，再收到唤醒帧 `01 02 03`。分两次返回 `O` 和 `K`，核对就绪范围跨两个接收事件，随后仅发送一次 `04`。另一次在 `O` 后断开，父任务应在租约自然到期前报告会话变化，尾步跳过，对端和 Raw 均只记录唤醒帧的发送。此处只验证软件指令与收发记录，实际电平和间隔需接线测量。

在[显示会话回归](../../src/features/workbench/connection-sequence-tool.test.tsx)中，等待确认或接管时切换序列、换代或关闭面板。迟到的结果不能跳走、关闭新面板或报旧错误。同一代次的普通状态更新应允许原跳转完成，序列本身仍由 Host 结算。

在未连接串口的参数窗打开「连接时序」。核对设备与配置，编辑连接前等待和连接后的线路、延时、发送、就绪步骤。用错误的 HEX 和被硬件流控占用的线路检查确认不可用。添加步骤后焦点进入该步骤。展开类型下拉时检查窗口与「连接并运行」的位置，步骤增多时只滚动内容。重排步骤与改变时间后核对同一序列，再显式运行。观察底部状态、停止和实际结果。就绪步骤显示匹配字节数，原始区间按 Host 回执核对。关闭并重开查看原结果，通过「查看会话」定位同一代次。

用 `node --test scripts/connection-sequence.test.mjs scripts/reference-repeat-send.test.mjs scripts/product-automation.test.mjs` 核对输入、匹配、取消与签名包。将 `SWB_NODE_RUNTIME_TEST_ROOT` 指向验证过的固定 Node 运行时根目录，运行 `cargo test --locked -p serial-workbench-host --lib native_node_connection_sequence_owns_fresh_session_and_stops_before_tail -- --ignored --nocapture --test-threads=1`。Windows 本机隔离 Host 使用实际首方签名包和 Virtual Echo，核对就绪原始范围、超时后尾步跳过、已打开端口无新增写入、会话换代和打开前取消零子操作。唤醒后取消时核对只留下已接纳的唤醒字节。发起者只能查看已结算 TX 子操作的状态，读取写入结果、输入和 Raw 仍需要会话权限。

运行 `cargo test --locked -p serial-workbench-host --lib node_packages::product::tests` 核对签名与受信前驱升级的启用、停用及卸载状态。运行 `cargo test --locked -p serial-workbench --lib adoption_requires_the_owners_successful_fresh_direct_open` 核对查看会话时使用同一窗口业务身份、首方签名依赖、直接新开子回执与原代次。

实际接线验收时以可独立观察的对端确认 DTR/RTS 低高顺序、复位间隔和完整唤醒帧。将就绪串分成两次交付，再分场景断开、超时或停止，并核对收据保留的实际前缀。其他适用平台和正式签名安装依阶段安排复验。

2026-12-09 Windows x64 候选 `e9de675c` 通过 105 项工作区组件回归和 17 项 Chromium 用例。420 px 下核对步骤下拉展开、焦点、输入全可见、底部主动作位置和单次运行。1,240 px 下核对结果、重新打开及返回原会话。同一 Host 源码通过 16 项 Node 脚本、10 项首方包签名回归及 1 项固定 Node 的真实 Host 时序。后者核对成功尾步、超时停步、已打开端口无新增写入、打开前取消无子操作，以及已确认唤醒后取消的终态归属。实际控制线电平、适用平台与正式发行继续验收。 [交付与验收记录](https://github.com/YanChao001/serial-workbench/pull/326)

本机证据位于 `.cache/conn-10-sequence-20261209-0511/`。`host-baseline.log` 的 SHA-256 为 `37185eed334f8b4fb52fb882477faf5017bd5380ac2d0e01b436c367a9206555`，`host-package.log` 为 `2245880a7e0b5a95b91472fc7c6e8404ce59bb9097fc1bad9836b64e77fa6915`，`scripts-baseline.log` 为 `1d82de2d49b587a9942da587693650f537086112f37be62d3abdd2d97d9adb48`。`unit-candidate.log` 为 `8257fd8e70e691ab875c9e3416a816448f9df0fcd5aeb7e39f85930576818240`，`browser-candidate.log` 为 `770480212a96dcc2cdbf2d24dc5d576b55bbc1487460ccddad1eb3a94d541e5e`，使用的 `web-candidate/index.html` 为 `6c61762bb2334160f09f1c9d430d01ea7c91429a487b677ec8541dfe3905b176`。

## 虚拟串口对（CONN-11）

**设备库交互。** [#1560](https://github.com/YanChao001/serial-workbench/pull/1560) 在模拟目录中核对 A、B 端单独复制与选用、整对复制与释放。两端路径供读屏核对，长路径按列折行。已验 420 px 中文浅色与 1240 px 英文深色窗口，选用不自动打开或发送，路径被复用时拒绝旧选择。释放被占用后可重试，回执晚到不抢页签焦点，刷新后长按回车不重复创建。组字用合成事件验证，原生输入法和驱动另验。

**按后端验收。** 用同一对端口验证创建、双向收发、占用、关闭与失败回收。Unix 工作台内建 PTY。系统驱动提供的端口由对应环境创建和回收。Windows 的 USB CDC 和 com0com 分开记账。见[无硬件联测 #379](https://github.com/YanChao001/serial-workbench/pull/379)和[虚拟串口架构](../architecture.md#虚拟串口对conn-11)。

| 测试对象         | 已核对的行为                                                                                                                                                                                                                                                                                                                                    | 覆盖边界与待验项                                   |
| ---------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------- |
| Unix 原生工作台  | [`19bb598a` 三目标复验](https://github.com/YanChao001/serial-workbench/actions/runs/50972457657)通过。Linux x64、macOS arm64 与 x64 各创建一对 PTY，选用第二端后手动打开，占用时拒绝释放。核对 8 字节请求、9 字节应答、关闭及释放后两端路径消失。                                                                                               | 背压与重开见下方 Host 用例，实体信号另验           |
| Linux tty0tty    | [隔离 VM](https://github.com/YanChao001/serial-workbench/actions/runs/49076225689/job/150960835487) 使用 `/dev/tnt0` 和 `/dev/tnt1`，检查权限拒绝、不同提供者竞争打开、双向报文、DTR/DSR、载波、RTS/CTS、关口重开与卸载。                                                                                                                       | 实体线路电平和设备时钟                             |
| Windows USB CDC  | [系统 COM 实测](https://github.com/YanChao001/serial-workbench/actions/runs/49094330612/job/151017809278)通过。两端独立识别、换参读回、独占、双向二进制、重开和卸载。                                                                                                                                                                           | 实体线速、控制线、拔插和休眠                       |
| Windows com0com  | [首次暂存](https://github.com/YanChao001/serial-workbench/actions/runs/49064887976/job/150924825387) 60 秒无返回。[改用非交互 SetupAPI 后](https://github.com/YanChao001/serial-workbench/actions/runs/49068154342/job/150935318435)，系统返回 `0xE0000242`，驱动目录签名的发布者尚未受信任。卸载退出码为 0，未发现残留设备。                   | 仅在现有信任策略允许该驱动的独立环境复验端口和收发 |
| Windows 异步 I/O | [私有管道回归](../../crates/host/src/device/serial/windows.rs) 使用真实重叠 I/O。取消未完成读取后可双向传输，断开时保留前缀及后续错误。对端读到 128 KiB 写入的前 4 字节后分两路验证。取消写入时核对原生错误 995、整段未知、句柄隔离和关闭释放。取消同一句柄上的空读时，反向短帧仍可达，原写入逐字节一致且仅交付一次，回执覆盖全段，无未知范围。 | COM 驱动枚举、DCB 生效、流控和拔插                 |
| Windows 原生窗口 | [`abe8e3f2` 托管预检](https://github.com/YanChao001/serial-workbench/actions/runs/51131226119)确认 `virtualOnly=true`，38 项通过，覆盖空系统端口目录、万字节发送、Host 重启、跨窗焦点和[托盘恢复](./desktop.md#通知与托盘ux-07)。系统启用减少动态效果，跳过滚轮动画。                                                                           | 系统串口路径和硬件                                 |
| macOS 原生窗口   | [两种 Mac 的虚拟预检](https://github.com/YanChao001/serial-workbench/actions/runs/51136047205)使用空系统端口目录与 Virtual Echo，关窗后用[系统重开事件](./desktop.md#通知与托盘ux-07)恢复同一会话和草稿，零发送。                                                                                                                               | 系统串口路径和硬件                                 |

### Unix 工作台与 Host

**原生窗口。** 按[虚拟串口对](../development.md#虚拟串口对)在本地工作台创建。创建或释放成功后等待设备重新枚举。选中第二端后焦点应返回设备选择器，仍无会话。按当前 Host、串口对 ID、端点序号和路径核对在线设备。若路径已被替换、身份不唯一或设备离线，应留在面板且不打开端口。

在[原生预检](../testing.md#原生预检)选择 `unix-pty`。仅在托管 Linux 和 macOS 的独立桌面启动。查阅 `artifacts/e2e/unix-pty-*/native-unix-pty.json`、同级构建收据与 `unix-pty/` 下的日志。工作台打开第二端，独立进程只打开第一端。占用时释放应失败，原会话继续双向收发。关闭后再释放，核对 Host 列表、两端系统路径和创建按钮焦点。

**创建与释放的回执。** [受控桌面测试](https://github.com/YanChao001/serial-workbench/pull/1218)模拟等待 5 秒后仍在执行。此时焦点移到「刷新虚拟串口」。同一 Host 附着内关掉面板再打开，列表中即使已有新路径，仍不能再次创建或释放。刷新只查询原操作，查询失败可再次刷新。释放中的端点禁止复制和选用。即使重新枚举失败，也要保留成功回执、收回已释放的旧路径。端口占用时提示关闭占用会话。切换 Host 后忽略原查询的晚到结果。

**[界面回归](../../e2e/browser/workbench-tool-layout.spec.ts)。** 在 420 px 中文浅色和 1,240 px 英文深色下检查键盘、焦点及对话框位置。让第二端仅在重新枚举时出现，确认选用后仍需手动打开。

- 复制单端时只写该路径，按钮保留焦点。复制两端时按列表顺序用换行分隔。复制前重新读取串口对，任一端路径变化、转发停止、读取失败或关闭面板后收到结果，都不得改写剪贴板。
- 另一窗口释放后又创建同名端口，复制与选用都应更新列表、提示变化并聚焦刷新。设备目录仍是旧身份时继续拒绝选用。
- 释放中重复按 Enter 只提交一次。占用时保留按钮焦点，松开后可重试。已停止的串口对也可释放。
- 释放后让列表连续两次读取失败。成功回执保留，旧路径与释放入口消失。按 Enter 只重读列表。恢复后焦点回到「创建串口对」，持续按住回车不得触发创建。

**独立进程和二进制。** 在独立 Linux 或 macOS Host 执行 `virtual-pair create`。核对两端真实系统路径、当前用户的 `0600` 模式和目录身份。用一端接工作台、另一端接独立程序双向发送含 `00`、`0A`、`FF` 的二进制帧。暂缓读取目标端触发背压后恢复，逐字节对照传输顺序。关闭工作台会话后重新打开同一端口。重新关闭后执行 `virtual-pair release <资源 ID>`，核对原路径被释放或已断开、目录去除原端点，随后创建的同名端口仍使用新资源身份。

软件定向命令为 `cargo test --locked -p serial-workbench-host --lib device::serial::pty_pair::tests -- --test-threads=1` 和 `cargo test --locked -p serial-workbench-host --test virtual_serial_pairs -- --test-threads=1`。前者核对独立进程、二进制转发、从端占用、失败回收与身份，后者使用真实 Host IPC，核对本机权限、幂等请求、创建与释放终态。[PTY 自动化用例](../../crates/host/src/device/serial/pty_pair_tests.rs) · [Host IPC 用例](../../crates/host/tests/virtual_serial_pairs.rs)

2026-12-09，Host 候选 `0324d534` 在 Linux x64、macOS arm64 和 macOS x64 各通过四项原生端点用例与一项真实 Host IPC。Windows x64 的真实 IPC 确认普通附着被拒，受控请求得到 Unix PTY 能力不可用的实际任务终态。Linux x64 和 macOS arm64 跨目标严格 Clippy 通过。 [交付 PR #327](https://github.com/YanChao001/serial-workbench/pull/327) · [Linux x64](https://github.com/YanChao001/serial-workbench/actions/runs/48166530248) · [macOS arm64](https://github.com/YanChao001/serial-workbench/actions/runs/48166538923) · [macOS x64](https://github.com/YanChao001/serial-workbench/actions/runs/48166548478)

Unix 用 `cargo test --locked -p serial-workbench-host --test device_runtime_host native_pty_hangup_reopens_the_bound_session_and_rejects_old_tx` 验证两对私有 PTY。关闭第一主端后核对旧 Raw 订阅结束、新会话代次递增、拒绝旧代 TX 和新代收发。[首次 Linux 验证](https://github.com/YanChao001/serial-workbench/actions/runs/49068146040/job/150937078008)通过。macOS ARM 复现目录查询期间换代后，`ca8e592f` 仅在原期限内重查失效的目录，保留写入次数、换代与拒发断言。[Linux](https://github.com/YanChao001/serial-workbench/actions/runs/49076225689/job/150960835487) 与 [macOS arm64](https://github.com/YanChao001/serial-workbench/actions/runs/49072974269/job/150955667402) 均已复验通过。绑定身份由受控目录提供，实际 USB 重识别另验。

### Linux 虚拟驱动与流控

Linux 外部驱动发现的定向检查为 `cargo test --locked -p serial-workbench-host --lib tty0tty_requires_the_registered_driver_node_class_and_range`。在装有 tty0tty 的隔离 Linux 环境，使用普通 Host 用户刷新「在线设备」，核对 `/dev/tnt0` 与 `/dev/tnt1` 及驱动名称。未授权访问按系统权限拒绝，授权后用工作台和独立程序双向发送二进制帧，核对配置读回和控制线，确认隐藏不支持的 BREAK 操作。关闭会话后确认两端仍由系统驱动提供，再由环境维护者卸载驱动并验证刷新后的目录收回。 [tty0tty 的端点与权限](https://github.com/lcgamboa/tty0tty#module)

`linux-tty0tty` 预检在一次性 Linux VM 对固定上游提交构建临时内核模块。加载前和卸载后，公用串口目录均未列出这对端口。加载后记录系统端点、设备号及权限。先验证普通用户在无读写权限时被系统拒绝，再赋予组读写权限完成连接。串口后端读回配置并验证两端身份，独立子进程直接打开对端，双向对照含零字节、换行及 `FF` 的不同报文。独立读回 DTR 到 DSR 和载波、RTS 到 CTS，检查关闭后双端可重开。脚本记录内核版本、源码提交与已加载模块摘要，退出时回收临时模块。 [预检入口](../testing.md#rust-与生成) · [上游源码快照](https://github.com/lcgamboa/tty0tty/tree/e2ab36ea251ab24f91925d3dfe7bf8798d29468c)

2026-12-09，候选 `45a01774` 在 GitHub 托管的 Ubuntu 22.04 x64 和 `6.8.0-1073-azure` 内核上通过实际驱动专项。`/dev/tnt0`、`/dev/tnt1` 的设备号分别为 `237:0` 和 `237:1`。将首端设为 `000` 后，普通用户得到 `ACCESS_DENIED`。以 `root:runner` 和 `0660` 打开后，通过默认 `9600 8N1` 配置读回、双向字节、三组控制线状态与两端关闭后重开。模块卸载后，系统节点和原串口目录均未列出这对端口。`tty0tty-native.log` 的 SHA-256 为 `e9a600b66a6ad76d765af3778a95851aaa65f4d30f3b2790287db1597ce35f6b`。 [实际 Linux 运行](https://github.com/YanChao001/serial-workbench/actions/runs/48174636719/job/147861449490) · [交付 PR #331](https://github.com/YanChao001/serial-workbench/pull/331)

驱动识别与 Host 回归见[PR #328](https://github.com/YanChao001/serial-workbench/pull/328) 和 [Linux 测试日志](https://github.com/YanChao001/serial-workbench/actions/runs/48170836616/job/147848228135)。

**反向软件流控（LINE-05）。** Linux [TTY 接收路径](https://github.com/torvalds/linux/blob/master/drivers/tty/n_tty.c)对 PTY 单独处理。要观察接收积压触发的控制字节，使用 [UART 驱动](https://codebrowser.dev/linux/linux/drivers/tty/serial/serial_core.c.html#uart_throttle)和独立对端。

[隔离机复验](https://github.com/YanChao001/serial-workbench/actions/runs/49077770366/job/150965686910)通过。`linux-tty0tty` 专项卸载驱动后，在无网络、无设备直通的 QEMU 客体内运行[同一个 Rust 测试程序](../../crates/host/tests/pty_roundtrip.rs)。`ttyS1` 以 115200 8N1 和双向软件流控打开。[独立对端](../../scripts/fixtures/check-linux-uart.py)收到 `READY` 后送入 4000 字节。先观察到 `0x13`，再从另一条 `ttyS0` 控制台放行读取。收到 `0x11` 后才发送 `OK`。客体逐字节核对并关闭。验收需同时看到 `swb_uart_rx_bytes=4000 tail=OK` 和对端的 `XOFF=13`、`XON=11`。实体适配器门控、电平和时钟误差另验。

### Windows 系统端口与驱动

Windows 用 `cargo test --locked -p serial-workbench-host --lib device::serial::windows::tests:: -- --test-threads=1` 复验私有管道和事件句柄。模拟已收到部分字节后出现错误 995 或 1167，先交付已收到的字节，再由下一次读取报告原错。期间拒绝新写入、改参、排空、置 BREAK、线路变更和清空缓冲区，写入接纳和未知范围均为空。保留清除 BREAK 和关闭句柄的清理路径。

**Windows 无硬件联测。** 在 GitHub Actions 手动运行 `ci.yml`，选 `runtime_preflight=true`、`runtime_preflight_target=x86_64-pc-windows-msvc`、`runtime_preflight_suite=windows-usb-serial`。只在一次性托管机运行，端口号由 Windows 分配。复查 `windows-usb-serial.log`。

1. 核对 [USBip-Win2 安装包](https://github.com/vadimgrn/usbip-win2/releases/tag/v.0.9.8.1)摘要、两套驱动的签名和控制器状态。[SerialLoom 核心库](https://github.com/RahulP5/SerialLoom/tree/c9c9276ee937ad3142be2eb84716b410c270fbd3/crates/serialloom-core)通过本机回环模拟两个 USB CDC 设备。按本轮序列号核对父设备、`usbser.sys` 子接口和端口，排除既有端口。
2. 用项目串口后端与独立 .NET 进程通信。[短帧](https://github.com/YanChao001/serial-workbench/actions/runs/49093598232/job/151015496816)覆盖空字节、换行、`FF`、`11`、`13`。[大帧](https://github.com/YanChao001/serial-workbench/actions/runs/49094330612/job/151017809278)从 9600 切到 115200，核对 8N1、独占打开、4,105 字节请求和 4,106 字节应答，尾部 4,099 字节逆序返回。波特率只验配置和读回。
3. 关闭后重新枚举、比对两端序列号并重开。确认端口、临时设备和控制器均移除，驱动包无残留。物理握手、电平、真实拔插和持续线速留到 T03、T04、T06。

**com0com。** `windows-com0com` 预检在一次性 Windows VM 核验上游 x64 安装包后，按系统当前策略请求两个标准 COM 端口。通过条件包括两个端口的 PnP 状态正常、真实串口目录可发现、配置读回一致、占用时第二个打开请求被拒绝、独立进程双向收发字节、关闭后两端可重开，以及移除后两端从目录消失。日志记录安装退出码与实际设备状态。 [预检入口](../testing.md#rust-与生成) · [上游发行包](https://sourceforge.net/projects/com0com/files/com0com/3.0.0.0/)

在已装有可用 com0com 的独立 Windows 环境，先确认同一对标准 COM 端口的 PnP 状态正常。把两端名称分别设为 `SWB_COM0COM_PORT` 和 `SWB_COM0COM_PEER`，执行 `cargo test --locked -p serial-workbench-host --test com0com_native com0com_transfers_and_releases_standard_ports -- --ignored --exact --nocapture`。由测试环境维护者移除这一对端口后，保留两项环境变量，以同一命令运行 `removed_com0com_pair_is_absent`，记录结果与实际驱动版本。 [原生串口测试](../../crates/host/tests/com0com_native.rs)

先确认隔离机的现有信任策略允许加载驱动。早期[安装器](https://github.com/YanChao001/serial-workbench/actions/runs/48176364071/job/147867514937)、[分阶段部署](https://github.com/YanChao001/serial-workbench/actions/runs/48181344350/job/147889248613)和 [PnPUtil](https://github.com/YanChao001/serial-workbench/actions/runs/48183669269/job/147893097620) 都在注册阶段超时。[超时复验](https://github.com/YanChao001/serial-workbench/actions/runs/48185380299/job/147899038201)已核对卸载和清理。后续非交互注册返回的错误及恢复条件见上表。
