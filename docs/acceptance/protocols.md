# 协议解析与报文验收

[专项验收目录](../acceptance.md) · [测试环境](../testing.md) · [需求账本](../feature-status.json)

[通用分帧](#通用分帧proto-01) · [会话对比](#会话对比proto-11) · [双会话对比](#双会话对比disp-17) · [帧字段定义与报文构造](#帧字段定义与报文构造proto-02proto-05proto-07proto-19) · [结构化表格](#结构化表格disp-18)

[帧模板](#帧模板io-14) · [发送前预处理](#发送前预处理io-15) · [CRC 识别与验证](#crc-识别与验证proto-03) · [总线负载](#总线负载viz-10) · [帧异常检查](#帧异常检查proto-08)

[协议学习模式](#协议学习模式proto-12fut-05) · [字段标定](#字段标定proto-16) · [Modbus 报文模板](#modbus-报文模板proto-04proto-20) · [Modbus 从站模拟](#modbus-从站模拟proto-17proto-20) · [Modbus 主站事务参考动作](#modbus-主站事务参考动作proto-09proto-17proto-20)

[Modbus 寄存器与监视](#modbus-寄存器与监视proto-10proto-20) · [协议模板目录](#协议模板目录proto-04) · [DMX512 与 S.Bus](#dmx512-与-sbusproto-04) · [MIDI 1.0](#midi-10-字节流proto-04) · [SLIP 与 DLE](#slip-与-dleproto-04) · [NMEA 0183 报文模板](#nmea-0183-报文模板proto-04) · [AT 响应与主动上报模板](#at-响应与主动上报模板proto-04)

## 通用分帧（PROTO-01）

[#1887](https://github.com/YanChao001/serial-workbench/pull/1887) [范围编辑复验](../../e2e/browser/framing-tool.spec.ts)。已收范围为 `[3, 4)`，手填起点选词时按住「使用已接收范围」，确认 17 再松手，保留手填起点和焦点。截止事件 50 后输入候选 0，按住扫描再取消候选，未发起扫描。主动回车只请求一次 `[17, 50)`。帧头取消选词不影响上次结果。重新使用已收范围只更新草稿，未发送数据。420 × 460 下扫描按钮可见，420 × 560 下中英文两端均能读全 20 位序号。

通用分帧默认通过 `swb.reference.framing.scan`，也可选择[兼容的 SDK 分帧器](./extensions.md#四类扩展验收auto-13)，从而读取获准会话代次的 Raw RX。`startEventSeq` 和 `endEventSeq` 选定左闭右开的已留存事件区间。返回的帧包含原始字节、起止事件及字节范围。`incompleteBytes` 统计范围内未组成完整帧的字节，包括噪声、超长候选和未闭合帧。

签名分帧包启用后，选择实际串口会话，从「工作区菜单」打开「协议分帧」。用「使用已接收范围」填入当前可见接收数据的区间，或手动填写事件序号。扫描提交时复核动作授权。成功后核对十六进制帧、事件和字节位置，结果有续页时可请求下一页。关闭面板或更换订阅时停止等待，已接纳的操作由 Host 结算。换订阅应保留分帧参数草稿，清除旧页、续页游标和关联的总线负载。用 `bus load marks` 验证重新扫描可用。用组件测试核对旧请求晚于新请求返回、原订阅名重新出现时都不会恢复旧结果。

- [浏览器用例](../../e2e/browser/framing-tool.spec.ts) `framing preserves` 在中文深色窄窗核对无 RX 时保留手填范围。高位事件号相差 1025 时拦截，相差 1024 时允许扫描。切换到静默规则后仅提交有效参数，返回帧头帧尾规则后恢复原帧尾。
- `long framing results` 在英文 420 和 1240 像素窗口核对 129 字符帧头和 21 位事件号保留原文、无效值不扫描。跨行半字节不能合并，粘贴后直接改回原值能再次扫描。组字确认不提交，按住 Enter 只扫描一次。修改条件时旧帧不再提供给样本选择器，已导入的草稿保留。
- 600 字节长帧分三段查看，末段重复激活不越界、不丢焦点。`bus load marks` 核对续页定位到摘要，总线负载仍展开并按新页重算。

手动安装与启用测试签名包用现有插件管理流程，正式随包分发按发行环境验收。

**从帧定位接收原文。** 点击帧下方的字节范围，或聚焦后按 Enter，回到接收区查看整帧的 HEX 选区。跨读块帧也应只选中该范围。若原始字节已淘汰或与分帧结果不符，留在工具内提示重新扫描。放弃草稿的确认期间切换订阅、换页或淘汰原文，旧定位失效。

**解析器换代（AUTO-13）。** 用 `scripts/reference-framing.test.mjs` 在第二页返回前启动同 ID 的新代扫描。新代从事件 1、字节 0 单独成帧。旧页混入新代或取消后迟到均不发布结果，也不继续读取下一页。用 `e2e/browser/framing-tool.spec.ts` 的受控 TCP 对端和实际分帧处理器检查跨读块的 `FA 00 0A` 定位到字节 [18, 21)。原生安装后的任务回收另验。

安装并发回归用固定 Node 触发已有包恢复，定点暂停恢复名额的归还。对另一签名包发起安装后，核对操作保持排队且尚未执行。解除恢复屏障后，核对原安装操作成功结算，新包仍待启用。用例为 `native_node_install_waits_for_other_package_recovery`，与正式 Host 首启后安装参考终端的 CI 场景互补。

正式 Host 的参考终端验收还检查共享 Node 的卸载保护。停用终端并撤销其来源后，分帧仍活动时卸载返回 `HOST_BUSY`，安装快照及分帧登记保持一致。通过本机管理入口停用分帧后，按新的安装 revision 卸载终端，再恢复原分帧包。验收核对同一归档和来源、重新登记及最终安装快照。

**扫描范围（PERF-10）。** 本页计数旁显示本次请求的事件范围，续页再标出起始字节。请求上限不代表本页已经处理到该事件。修改规则或范围后，保留上次结果并提示重新扫描，禁用续页；改回原参数可继续翻页。重扫后只按新结果统计，空页也标出范围。未成帧字节不能折算为丢帧数或会话累计量。[范围与游标测试](../../src/features/workbench/framing-tool.test.tsx)

每次扫描最多处理 1024 个事件和 65,536 个 RX 字节，最多返回 128 帧。还有可返回的帧时，结果包含 `nextCursor`。下一次调用沿用原来的 `endEventSeq` 和分帧配置，把游标的 `eventSeq`、`byteStart` 分别传给 `startEventSeq`、`startByte`。未完成字节计数覆盖本次处理的区间，到下一帧起点为止。即使相邻帧在同一个 Raw 事件中，后续调用仍可从准确字节继续。

- 用 `fixedLength`、`delimiterBase64` 或 `lengthField` 选择主边界。长度字段按给出的偏移、位宽和端序读无符号整数，再加 `adjustment` 得到整帧原始字节数。
- 可添加 `headerBase64` 和 `footerBase64` 核对帧头帧尾。仅用帧尾时，它也是结束标记。指定独立分隔符时，帧尾紧邻分隔符之前。`escapeByte` 保护紧随其后的一个字节，输出保留原始转义。
- `idleTimeoutMs` 可独立分帧，也可结束其他模式的连续段。仅按静默分帧时，下一块与上一块的同源接收时间差达到阈值即确认边界。换钟、来源精度变化、回退、缺口和未观测到后续收块的末段保留为未完成数据。
- [接收区](../../e2e/browser/receive-history.spec.ts)和[实时字段](../../src/features/workbench/live-field-source.ts)对字节流采用相同的时间边界。以 10 ms 为例，间隔少 1 ns 时合并，恰好达到和多 1 ns 时另起一组。接收区可直接展示末段，修改阈值保留历史分组，显式报文的连续片段不因静默拆开。

先按[签名运行时与 SDK](./extensions.md#签名运行时与-sdk)准备固定 Node 和 `SWB_NODE_RUNTIME_TEST_ROOT`，然后运行分帧的软件与原生验收。

```sh
node --test scripts/reference-framing.test.mjs
pnpm plugin-sdk:fixture
cargo test --locked -p serial-workbench-host --test client_parity native_node_dynamic_reference_framing_ -- --ignored --nocapture
```

软件测试核对跨页字节、超长帧恢复、转义、缺口与同源静默。原生测试用本轮测试签名的清单安装并启用插件，以 Virtual Echo 返回一段包含无效长度的输入。通过真实 Host IPC 调用解析器，核对两帧的正文及来源和三字节未完成计数。撤销远端共享后卸载同一归档，核对回执摘要和修订、分页动作目录移除分帧入口、卸载前准备但未提交的调用返回 `UNSUPPORTED_CAPABILITY`，原代次会话仍能发送。独立设备上的线路静默和正式发行包按各自条件验收。

首方归档使用 `node --test scripts/product-framing.test.mjs` 对照 TypeScript 编译结果、清单和完整 ZIP 摘要。运行 `cargo test --locked -p serial-workbench-host --lib node_packages::product::tests` 核对签名、原子安装后的内容证明和外部安装入口的来源隔离。发行描述的 `bundledNodePackages` 记录包版本、归档摘要及承载它的 Host 组件。

在同一固定运行时环境执行 `cargo test --locked -p serial-workbench-host --lib native_node_bundled_protocol_ -- --ignored --nocapture`。用独立 profile 验证首次自动登记、真实 Node 解析器发布、重启后 Host 换代及安装 revision 保持。产品单测另验取消后重试、同 ID 本地包保持原信任，以及停用和卸载后继续尊重用户选择。断网安装、打开真实桌面和线路样本按发行与实机专项覆盖。

## 会话对比（PROTO-11）

[#1859](https://github.com/YanChao001/serial-workbench/pull/1859) 用 `comparison keeps` 选中第 3 帧，在前缀长度、字段 ID 和协议定义中分别输入候选。取消后保留帧、报告和原值，确认修改后清掉旧报告。选词时按住「对比报文」或「清除对比」，即使松手前结束选词也不执行。JSON 平时着色，选词时显示原生文本。撤销基准读取权限时收回报告，保留编辑中的协议定义及焦点。

[#1858](https://github.com/YanChao001/serial-workbench/pull/1858) 用 `comparison distinguishes recordings` 在 420 px 窗口对比同名、同代次但实例不同的录制。基准和对照的摘要与逐帧详情应分别标明实例 1 和 9，字节起点为 100 和 200。悬停或聚焦「来源详情」可查完整身份。聚焦基准详情时撤销该侧读取权限，核对提示、基准来源及两侧对比字节消失，对照来源保留，焦点回到状态说明，全程零发送。

运行 `pnpm exec vitest run src/features/workbench/session-comparison-model.test.ts`。使用相同帧长读取两段只读录制，以原始事件和字节界限核对数据。位置模式保留已知缺失帧的序号，前缀和多字段模式分别用插入帧、重复键、无法解码的键及乱序设备地址核对配对。字节差检查零基半开区间，字段差检查同字段的原值和解码值。右侧相对耗时减左侧相对耗时，跨时钟、采集缺口或非单调时间返回未知。夹具校对高位纳秒、跨接收块来源及两侧边界。首帧或后续帧内部的时钟回退会使该帧及后续相对时差未知，仍保留字节区间和字段差异。

打开两份只读回放，各读取需要对照的页，在字段图表输入已知帧起点和帧长。把第一份用作基准、第二份用作对照，再从回放工具栏打开「会话对比」。切换对齐键后重新计算，展开结果行核对原始 HEX、事件和录制序号，以及右侧相对时间减左侧相对时间。运行 `pnpm test:ui e2e/browser/replay-layout.spec.ts --grep "two recordings compare" --workers=1`，模拟 Host 对照两份样本并验证访问撤销后收回原始内容。定义宽度不符时，两侧显示解码失败位置和原字节。用求和校验比较 `03 07 0A` 和 `03 08 0A`，核对前者通过、后者期望 `0B`。

- 只选基准时不提供对比操作，Esc 返回原入口。英文窄窗 420 像素下输入 `unit,,register`、重复或不存在的 ID，均不得生成报告。将 `unit` 补空格到第 256 个字符后追加 `,register`，仍按两个字段对齐。16,385 字符定义完整保留并提示超限，前缀多行粘贴不能拼成整数。组字确认不提交，按住 Enter 生成报告后停在帧表。
- 跳过仅相差 −6 ns 的帧，进入只有对照侧的第 3 帧，详情仅显示 `03 08 0A`。Esc 返回原行。撤销基准读取后旧 HEX 和报告消失，对照来源与自填定义保留，取消清除不丢稿。
- 中文深色下用 259 字节帧，翻至 `[256, 259)` 对照 `01 08 0B` 和 `01 08 4D`，变化区间为 `[258, 259)`。换行后两侧回到第 1 段。两组用例均检查无串口写入。

通过当前有内容读取权限的会话调用字段包动作 `swb.reference.fields.compareSessions`。每侧传入有序的 `position` 和 `bytesBase64`，可提供精确纳秒和连续片段编号。首次读取核对全窗摘要，使用零基 `detail.rowIndex` 选择明细，分别用 `byteOffset` 和 `fieldOffset` 分页。运行 `node --test scripts/protocol-field-actions.test.mjs scripts/product-protocol-fields.test.mjs` 核对契约、签名包一致性及分页金样。原生固定 Node 用例 `native_node_bundled_protocol_registers_on_first_start_and_restart` 核对未授权拒绝、授权后读回原始差异与精确时差。[Linux 原生收据](https://github.com/YanChao001/serial-workbench/actions/runs/49545847933/job/152586665955)中 `bundled_session_comparison` 记录授权前拒绝、1 字节差异和 −6 ns 时差。对 0.1.0 和 0.2.0 分别核对启用、停用、卸载和重复启动后身份保持。

## 双会话对比（DISP-17）

[#1803](https://github.com/YanChao001/serial-workbench/pull/1803) 两个模拟会话同名，原先对比页用临时编号，一侧断开后两侧标识都变了。现沿用连接栏的设备来源。关闭联动，两侧滚到第 14、33 条记录，在滚动事件派发前交换，位置随设备移动。在第 33 条详情打开时断开该侧，原设备名和断开状态可见，详情和旧字节清除，焦点回到同侧记录区，交换和联动禁用。会话换代后再次交换，对侧仍在第 14 条，原数据不回显，零发送。

[#1718](https://github.com/YanChao001/serial-workbench/pull/1718) [双会话交互回归](../../e2e/browser/live-session-comparison.spec.ts)按住鼠标或空格准备交换时让 B 换代。B 的旧字节消失，松手后来源顺序保持不变。按住联动按钮时换代也不切换状态。对照只追加 A 的接收记录，松手应正常生效。用 End 聚焦 A 的末行后撤销读取权限，与查看分页详情期间撤权对照。旧字节和详情清除，焦点回到 A 记录区，Tab 可移到 B 的选择器，B 仍可读。全程没有发送。

在同一个工作台打开两个不同的串口会话，在「工作台菜单」选择「双会话对比」。检查会话名称和接收记录，宽窗并排，窄窗上下排列。两端的记录区均可独立聚焦和滚动。选择一条记录可逐页查看其完整 HEX 及半开字节范围。打开、滚动和查看字节期间核对既有读流持续运行且无新增发送。

分别选择按时间、事件号和 RX 字节偏移。时间定位需要同一单调源时钟和对侧连续记录，落在容差内时显示实际差值。事件号定位只使用对侧同号记录，偏移定位检查对侧实际包含字节的半开区间。对侧缺失时留在原位置，显示无可定位记录。关闭联动时保留当前滚动位置。撤销某一会话的读取后，原字节和所选详情从该侧消失，另一侧仍可查看。

[双会话交互回归](../../e2e/browser/live-session-comparison.spec.ts)覆盖以下操作。

- 440×550 英文窗口中，Tab 从 A 记录区到 B 选择器，Shift+Tab 返回。按住 Enter 只切换一次联动。方向键逐条浏览，Home 和 End 跨越未渲染区。打开详情应直接看到字节，Esc 返回原行。
- 关闭联动，两端分别滚到事件 14 和 33。交换后设备和位置成对调换，重新联动可定位事件 20。再次交换，旧详情和定位标记消失。只保留原有两条订阅，全程不发送。
- 460×630 中文窗口中检查 513 字节记录。前两段各 256 字节，最后只显示 1 字节。翻段从顶部显示，末段按钮保留焦点，关闭并重开从头读。详情内撤权后清除原字节，焦点回到该侧记录区。当前会话的权限提示在对话框内标明设备，另一侧选择器可操作。

用 `pnpm exec vitest run src/features/workbench/live-session-comparison-model.test.ts` 核对 64 位坐标、时钟与缺口，用 `pnpm test:ui e2e/browser/live-session-comparison.spec.ts --workers=1` 核对真实界面中的滚动、两侧位置、授权和焦点。实机使用两个不同数据源，分别注入长短不同的字节串及接收缺口，对照两侧 Host Raw 坐标和工具位置。

Windows x64 无头 Chromium 用基线 `5fafacd9` 复现右侧读流撤权时，左侧从 1008 CSS px 跳回顶部。候选 `45486745` 在对话框打开期间向两侧分别追加 3 条 RX 记录，左、右滚动位置保持 1008、1904 CSS px。撤销右侧后，右侧字节及展开详情消失，左侧事件 19 仍在视口里，位置仍为 1008 CSS px，焦点保持。已复核宽窗并排、窄窗上下排列、三种定位规则、读流缺口时对侧留在原位和关闭后焦点恢复。整个流程复用两条 Raw 读流，无发送动作。

9 项对比模型测试、6 项无头 Chromium 回归、生产界面构建、类型检查及限定 lint 通过。基线和候选日志分别为 `.cache/disp17-position-red.log` 和 `.cache/disp17-comparison-final.log`，SHA-256 分别为 `5898b10b2813ec75338ac9e5623f48accc2e2f21abeacc6a9ae39d3a56bf0c80` 和 `5d0a1bd5a66f4b78125555eb6695ef0000de232daeb6259b4bf64746614e2052`。候选的宽窄截图保存在 `.cache/disp17-comparison-final/`，滚动测量记录位于 `.cache/disp17-final-comparison-results.json` 的 `independent-positions` 附件。双数据源实机、原生 WebView 和其余适用平台待验。 [交付 PR #285](https://github.com/YanChao001/serial-workbench/pull/285)

## 帧字段定义与报文构造（PROTO-02、PROTO-05、PROTO-07、PROTO-19）

[#1839](https://github.com/YanChao001/serial-workbench/pull/1839) [字段编辑](../../e2e/browser/protocol-field-edits.spec.ts)在中英宽窄窗分别复验选词、撤销还原、跨行粘贴与越界回焦。跨行值不插入，原值和预览均保留。定义或数值仍在选词时不生成报文，取消后保留结果和撤销记录。[接收帧复验](../../e2e/browser/framing-tool.spec.ts)用 `41 0A` 构造 `42 0A`。取消选词后字节图仍显示生成范围 `[0, 2)`，确认修改后才回到原始范围 `[7, 9)`。

[#1668](https://github.com/YanChao001/serial-workbench/pull/1668) [报文编辑](../../e2e/browser/framing-tool.spec.ts)中按住 Enter 载入数值示例，光标落在首个 `{` 前。编辑框内重新按住可连续插入两个换行，再次载入并取消保留这两行和插入点，显式替换后只留下原示例。

在原始或构造字节区按左右键，按偏移逐项查看字段。共用起点的位字段按定义顺序查看，跳过未分类字节，到边界停住。长帧应在字节区内显示目标。点击字节后再按方向键，焦点回到字节区。用字段按钮定位时焦点留在按钮上。Tab 仍可进入字段按钮。用 `pnpm test protocol-byte-map` 和 `pnpm test:ui e2e/browser/framing-tool.spec.ts -g "scans only visible"` 复验（UX-02）。

在分帧结果选择一帧，然后选择 JSON 或 YAML，填写版本为字符串 `"1"` 的定义。`byteLength` 是整帧字节数。每个字段用 `id`、`kind`、`byteOffset` 和宽度或校验算法描述。字节偏移位于帧内，结果显示折算后的半开原始字节范围和实际 HEX。十进制比例 `scale` 与偏移 `bias` 使用字符串，枚举 `labels` 以原始整数为键，可选 `unit`。整数和位域使用指定端序与符号位。校验字段以 `coverageStart` 和 `coverageEnd` 选定计算区间。

在桌面工作台用「打开定义文件」选择 UTF-8 的 `.json`、`.yaml` 或 `.yml`，核对文件名、自动选择的格式和定义错误的行列。取消选择、文件超限或内容摘要不符时，先前草稿应保留。读取延迟期间继续编辑，再核对晚到的文件结果保留最新草稿。文件或示例将覆盖修改时，确认框应默认聚焦取消。取消回到入口，接受后回到新定义。

选择「编辑字段值」后输入整数或浮点值，再点「预览报文」。未连接串口时可从全零字节开始。以捕获帧为底稿时保留定义之外的字节与位。预览核对整数宽度及浮点端序、HEX 字节、解码回读和从 0 开始的生成范围。输入溢出时检查错误字段。已修改的值锁定定义、格式、解析和换帧。还原后检查旧预览消失，按住 Enter 不得触发撤销，另按一次撤销后恢复原值与原预览。还原字段值后，将同一定义改用 YAML，核对解析、构造及不支持版本的路径和行列。

[编辑保护实操](../../e2e/browser/protocol-field-edits.spec.ts)核对第 16385 个字符不丢失，单字节 HEX 输入 `ABCD` 时保留全部输入且无法预览，改为 `AB` 后才生成该字节。中英文均检查键盘、溢出与零连接、零发送。[字段预览单测](../../src/features/workbench/protocol-field-preview.test.tsx)另查只读回放、UTF-8 文本和源帧失效后的只读保留、取消与放弃。

随包签名字段包提供 `swb.reference.fields.decode` 和 `swb.reference.fields.encode`。两者接收 `definition` 文本，`definitionFormat` 可指定为 `yaml`，缺省为 `json`。解码接收 `bytesBase64`，构造接收字符串映射 `values`，可用 `baseBytesBase64` 保留未定义位。对定义错误核对返回的 `path` 和 `position`，对字节或工程值错误核对 `path`。两个动作均沿用目标会话的读取授权。

运行 `node --test scripts/protocol-fields.test.mjs scripts/protocol-field-actions.test.mjs scripts/product-protocol-fields.test.mjs` 核对位宽、浮点、严格 UTF-8、独立物理位、64 位精确往返、校验依赖、定义错误、取消及归档来源。使用 `pnpm test:ui e2e/browser/framing-tool.spec.ts` 核对分帧结果上的字段值、原始字节绝对偏移、数值构造及 YAML 行列。用同一原生启动用例对照两个独立包的重启登记、会话授权、真实操作终态和文件结果。

## 结构化表格（DISP-18）

在工作台的协议分帧范围验证固定帧起点，使用含数值、带单位字段、校验和标定的定义开始跟随。在已确认的帧头前放入噪声，拆分同一帧横跨两个 RX 事件，随后连续送入多帧。另用转义头尾、跨事件帧头和源静默验证拆帧。核对表格只显示最新完整帧，并能按原始绝对字节范围定位。制造坏校验、标定表外值、读者缺口和源配置变更。检查质量文字、无完整值时的状态以及来源失效后不沿用旧数据。切换会话、关闭重开或编辑定义后需要重新对准，历史和构造预览继续独立使用。

在寄存器监视读取保持表，观察连续读回的值与质量。从第二行进入写入，检查确认前保持零发送、地址与线上的字一致，确认后显示真正匹配的设备应答。设备拒绝或超时按原状态显示，输入寄存器保持只读。宽窄窗核对表头、滚动和焦点。

在预检期间停止监视或折叠面板，确认不再派发读取。已派发的操作仍等原回执。切换线路配置后保留草稿，清除旧读数和时间线统计，晚到的回复不更新新表。将有重试的单播读改为写入或广播，检查重试为零且原始帧不变。 [事务回归](../../src/features/workbench/modbus-transaction.test.tsx)

本地软件回归使用 `node --test scripts/reference-framing.test.mjs scripts/product-framing.test.mjs scripts/protocol-fields.test.mjs scripts/protocol-field-actions.test.mjs scripts/product-protocol-fields.test.mjs` 对照参考分帧处理器和字段管线。`pnpm test:ui e2e/browser/framing-tool.spec.ts --workers=1` 核对 420 × 460 和 1240 × 760 窗口、绝对字节回查，以及模拟对端返回的匹配写回应答和设备异常。实物用 Modbus 对端核对选址、写回应答与独立读回。独立原生窗口及正式安装后复跑该场景和 T10 的带单位金样。 [验收方案与功能映射](../requirements.md#附件验收方案与功能映射)

Windows x64 无头 Chromium 的基线 `9ae8f480` 收到正确的 FC16 写回应答后，寄存器表及第二行值 `1` 消失。候选 `9c21a49d` 保留该行并标为先前读回值，显示关联的 RX 响应范围 `[12, 20)`。确认前无额外发送。明确确认后，线缆请求为 PDU 地址 102、寄存器字 `5678 1234`。下一次 FC03 独立读取才使该行更新为 `305419896`。写入拒绝及响应超时保留读数与质量，并分别显示异常码和超时。切换至输入寄存器清除旧表、隐藏写入入口。

同一候选在 420 × 460 和 1240 × 760 的真实界面核对字段值、摄氏度单位、校验与标定质量、半开 RX 字节范围、跨块续帧和读者缺口后的重建。清除来源后重新扫描，再从表格回到实际 HEX 选区。Node 用例覆盖带转义分帧、源静默、紧接新帧、字段精度和签名归档。主线的图表整数采样方法曾进入两个随包编解码模块，导致协议字段及串口自动化模块与锁定摘要不一致。候选将其改为图表独立导入，两个模块重新构建后的摘要均与原签名归档匹配，归档和信任描述未修改。

36 项 Node 回归、15 项 Vitest、4 项无头 Chromium 回归、类型检查、生产界面构建及限定 lint 通过。基线与候选日志分别为 `.cache/disp18-register-red.log` 和 `.cache/disp18-field-final.log`，SHA-256 分别为 `f94cff4e26bcada170c3e0bf7b00065a0ef893094a6d7790e9d151a66e0885da` 和 `feaf273ca38349b6ee753d520ef45143f73893723768032f90d2eb25d35f7724`。候选截图保存在 `.cache/disp18-field-final/`。实物对端、原生 WebView 与正式候选仍待验。 [交付 PR #286](https://github.com/YanChao001/serial-workbench/pull/286)

## 帧模板（IO-14）

[#1834](https://github.com/YanChao001/serial-workbench/pull/1834) [拼装、反解与模板定义](../../e2e/browser/framing-tool.spec.ts)。受控浏览器在帧头、帧尾、序号与负载的名称和值逐项选词。按住填入并取消候选，保留上次结果和焦点，发送草稿仍为空。按住拼装并把序号从 258 改为 259 后松手，旧结果失效。重新拼装和独立反解得到 `AA 55 03 03 01 10 20 30 02 0D`，显式填入后字节一致，零发送。模板 JSON 默认折叠，420 像素深色窗口核对着色、撤销候选后恢复原文，以及按住应用期间结束选词仍需重新确认。系统输入法另验。

[#1818](https://github.com/YanChao001/serial-workbench/pull/1818) [长帧定位](../../e2e/browser/framing-tool.spec.ts) `long frame errors` 在中英 420 × 460 窄窗检查混合制表符、换行的 247 字节报文。校验不符时选中原文 `fe` 并滚入视野，显示字段范围 `[245, 246)` 和计算值 `03`，不推断损坏位置或改写报文。手动修正后可展开长负载，用字节范围按钮回到原文，拼装模式定位只读结果。核对连续 HEX 中的非法字符、长度错误、已有草稿和零发送。[定位单测](../../src/features/workbench/frame-template-location.test.ts) 对照编解码器的字段范围检查四种校验覆盖、空负载、多字节 UTF-8 与 4,096 字节上限。

从工作台「协议分帧」展开「帧模板」，以线上顺序查看帧头、长度、序号、负载、校验和帧尾。模板可调整无符号字段宽度和端序，给序号和负载命名，选择 HEX 或 UTF-8 负载，以及指定长度和校验覆盖范围。整帧上限为 4,096 字节。可从「模板 JSON」读取或应用版本为字符串 `"1"` 的定义。无效或未来版本应保留当前定义和待修正文本。

默认模板输入序号 `258` 和负载 `10 20 30`，预览 `AA 55 03 02 01 10 20 30 03 0D`。长度 `03` 来自 `[5, 8)`，序号为小端的 `02 01`，XOR 校验 `03` 来自 `[3, 8)`。用同一定义反解，核对命名变量与 6 段原字节范围。替换校验为 `04`，应定位校验错误。改用多字节 UTF-8 时按编码后字节计算长度。整个工具可离线使用，预览、反解和应用定义都保持零发送请求。

[浏览器用例](../../e2e/browser/framing-tool.spec.ts) `frame templates trace` 在中文深色 420 × 460 和英文浅色 1240 × 760 下核对以下行为。

- 超长帧头、变量名、序号、负载、反解报文与模板 JSON 保留原文，不能用截断的前缀预览。跨行的半字节或十进制数字不能自动拼接。组字确认不触发预览。
- 拼装成功后仅可填入空反解框，切换模式保留已有报文。反解时帧头不匹配或校验失败应指向报文，模板不变。
- 修改 JSON 后清除旧结果并暂停表单操作。超过 16,384 个字符或版本无效时保留输入。核对版本错误定位、还原、撤销还原、重新应用、无障碍扫描及零发送。

同文件 `frame draft` 用例检查发送草稿交接。长按 Enter 跨按钮和组字确认均不加载。已有正文、只读、预览后撤权、发送预处理或附加校验启用时不得写入。未连接草稿接入受控会话后仍为 HEX。载入后保留模板，取消退出后可继续编辑，放弃模板修改也保留已转入的草稿。关闭后焦点回到发送区。

在原行尾为 CRLF 的受控会话中，默认帧加载后仍为 10 字节。只在另点「发送」后收到一次 `AA 55 03 02 01 10 20 30 03 0D`。用[交接单测](../../src/features/workbench/frame-draft.test.tsx)核对换视图、会话换代、权限变化和关闭后的旧入口失效，提交时再次检查空草稿，清空后恢复手填行尾。

随包字段包 0.4.0 的 `swb.reference.fields.frameTemplate` 接收 `template` JSON 字符串。`mode` 为 `assemble` 时传 `values` 字符串映射，为 `decode` 时传 `bytesBase64`。用有读取权限的会话核对 `verified` 报告、精确帧字节及每段覆盖范围，损坏数据返回 `invalid` 及路径。没有相应权限时应拒绝执行。使用隔离原生 Host 的 `native_node_bundled_protocol_registers_on_first_start_and_restart` 验证首启和重启。迁移可用 `known_predecessor_upgrades_and_preserves_the_profile_decision` 核对原启用、停用或卸载选择。

定向脚本测试使用 `node --test scripts/frame-template.test.mjs scripts/protocol-fields.test.mjs scripts/protocol-field-actions.test.mjs scripts/product-protocol-fields.test.mjs`。界面用 `pnpm test:ui e2e/browser/framing-tool.spec.ts`，在窄短窗和宽窗核对共享尺寸、对齐、结果表独立滚动、修改后清除过期预览，以及错误字段与原字节定位。

此项实机验收不适用。工作台预览和随包编解码动作均对显式提供的完整字节构造和反解。T07 中涉及实时来源与线路的场景按相应分帧和传输条目验收。正式签名包在独立环境断网安装后，核对随包字段包自动登记、重启可用及同一金样的构造和反解。 [验收方案与功能映射](../requirements.md#附件验收方案与功能映射)

## 发送前预处理（IO-15）

**完整输入与移焦。** 在[预处理回归](../../e2e/browser/send-preprocess.spec.ts)将合法查询补空格至定义上限再加一个字符。编辑框保留尾部，旧预览失效，不能查询或发送。改回原文仍须重新生成预览。按住回车从定义框移到「载入 JSON 示例」或「生成预览」，重复回车不得替换或执行。主动载入示例后，在手动编辑前可恢复本视图的原步骤，关闭再打开浮层仍可恢复。

打开有发送编辑器的会话，在发送区打开「发送前预处理」，启用后填写 JSON 步骤数组，再选「生成预览」。数组可配置一到八步，定义上限为 16,384 个 UTF-16 码元。每步接收上一阶段的字节。字符映射和发送编码先得到正文，预处理完成后追加选定的行尾，再按发送校验设置计算校验。正文、中间数据与最终发送各受 128 KiB 上限约束。

- 编码转换使用 `{"kind":"encoding","from":"utf-8","to":"gb18030"}`。以 UTF-8 输入「你」，确认预览正文为 `C4 E3`。再将目标改为 ASCII，检查第 1 步报错且无发送。
- JSON 封装使用 `{"kind":"json","field":"data","format":"text"}`，要求正文为有效 UTF-8。二进制正文选择 `"base64"`。以 UTF-8 输入 `A你`、行尾设为 CRLF、校验设为 Sum-8，确认 18 字节预览以 `0D 0A D6` 结尾。改成 `B你` 后原预览失效，重新生成后校验字节为 `D7`。
- Node 扩展使用 `{"kind":"query","actionId":"example.transform","input":"payload","output":"result","params":{"mode":"sample"}}`。替换为当前 Host 目录中已安装、有执行信任且支持该会话的 SDK 查询。查询权限限于 `metadata.read` 和 `content.read`，由 Host 检查实际授权。输入和输出字段传递标准 Base64，`params` 可省略且不能占用输入字段。核对请求目标、解析结果和最终字节，拒权、无效 Base64、空结果、超限或换目标时预览失效。

未生成预览、等待、失败或草稿过期时，核对发送不可用且 Host 收不到写入。生成成功后关闭面板，再核对单次发送、按住连发及[全局热键](./io.md#桌面全局发送热键)均取当前最终预览并沿用写入授权。关闭设置时丢弃等待中的晚结果。同一视图重连或会话换代后保留步骤和启用状态，重新生成前仍禁止发送。两个已打开的视图各自保留设置，切回启用的视图必须重新生成。运行 `pnpm exec vitest run src/features/workbench/send-preprocess.test.ts src/features/workbench/send-panel.test.tsx` 与 `pnpm test:ui e2e/browser/send-preprocess.spec.ts e2e/browser/hold-send.spec.ts e2e/browser/global-send.spec.ts`。

M4 的签名 Host 检查使用固定 Node 和独立的 Virtual Echo 会话。按[签名运行时与 SDK](./extensions.md#签名运行时与-sdk)设置 `SWB_NODE_RUNTIME_TEST_ROOT`，运行 `cargo test --locked -p serial-workbench-host --test client_parity native_node_dynamic_send_preprocess_ -- --ignored --test-threads=1`。独立客户端先因缺少会话读取权限被拒，获准后查询将 `00 41 FF` 转换为 `FF 41 00`。继续核对查询授权不包含发送，另获写入授权后仅接纳 3 个转换字节，回执属于原会话和代次。 [签名用例](../../crates/host/tests/client_parity/node_plugins.rs)

M5 的市场包 `swb.reference.send-preprocess` 提供 zlib 及 JWE 查询。通过市场安装，明确执行信任后启用。在发送预处理编辑器填写步骤。压缩可以独立使用，也可以放在加密之前。把下面的占位值换成接收方 2048 至 4096 位 RSA 公钥的 DER SPKI 标准 Base64。

```json
[
  {
    "kind": "query",
    "actionId": "swb.reference.send-preprocess.compressZlib",
    "input": "payload",
    "output": "output"
  },
  {
    "kind": "query",
    "actionId": "swb.reference.send-preprocess.encryptJwe",
    "input": "payload",
    "output": "output",
    "params": { "recipientPublicKey": "<Base64 DER SPKI>" }
  }
]
```

压缩输出是 zlib 帧。加密输出是 ASCII JWE 紧凑序列化，接收端用 RSA-OAEP-256 解封内容密钥，验证 A256GCM 标签并解密。每次重新生成加密预览均使用新的内容密钥和随机 IV。写入使用已确认的完整预览。 [JWE](https://www.rfc-editor.org/rfc/rfc7516.html) · [算法定义](https://www.rfc-editor.org/rfc/rfc7518.html)

运行 `pnpm plugin-sdk:fixture`，再用 Host 示例 `sign_reference_send_preprocess` 签发 ZIP。参数依次为 `.cache/plugin-sdk/examples/reference-send-preprocess/main.mjs`、发行者 32 字节种子文件、新 ZIP、来源 ID、密钥 ID。签发收据的 `archiveSha256` 和 `sourceApproval` 用于目录发布。复现隔离验收时用测试来源 `test-source`、密钥 ID `test-key` 和 32 个值为 7 的字节作为临时种子。设置 `SWB_TEST_SEND_PREPROCESS_ARCHIVE` 为输出 ZIP 的绝对路径，并依照[签名运行时](./extensions.md#签名运行时与-sdk)设置 `SWB_NODE_RUNTIME_TEST_ROOT`。构建 `cargo build --locked -p serial-workbench-host --example stage_market_release`，将 `SWB_TEST_MARKET_STAGE_TOOL` 指向生成的程序绝对路径。同时准备 OpenSSL 3，可通过 `SWB_TEST_OPENSSL` 指定路径。

```sh
node --test scripts/reference-send-preprocess.test.mjs
cargo test --locked -p serial-workbench-host --test marketplace_https market_https_installs_preprocessing -- --ignored --nocapture
pnpm test:ui e2e/browser/send-preprocess.spec.ts e2e/browser/hold-send.spec.ts e2e/browser/global-send.spec.ts --workers=1
```

Windows 本机的隔离 HTTPS 用例安装了签发工具输出的原始 ZIP，经本机 IPC 确认执行信任并启用。固定 Node 将输入 `00 41 FF` 压缩为 `78 9C 63 70 FC 0F 00 01 84 01 41`。无效公钥和仅查询授权期间 Raw 均为零 TX。补授写入后仅接纳一笔 450 字节的 JWE，Virtual Echo 回显完全一致。独立接收进程使用 Web Crypto 验证认证标签并解密，解压后恢复原 3 字节。5 项 Node、10 项 Host 市场集成和 7 项无头工作台用例通过。无头工作台用实际处理器结果核对两步顺序、失败时零发送和预览字节与写入完全一致。签发收据、ZIP 和日志在 `.cache/host-marketplace/preprocess/`。实机使用独立对端比对最终字节，正式签名候选在独立环境断网安装后复验固定运行时、已取得的扩展和同一发送路径。

复验四目标软件时启用 `send_preprocess_e2e` 和 `desktop_e2e`。Host 专项复用该目标已验证的固定运行时，收据记录候选提交、运行时清单及测试 ZIP 的 SHA-256。隔离原生工作台从市场认可签发密钥、安装同一签名插件并启用，验证无效公钥时发送按钮禁用且 Raw 没有发送或写入意图。有效配置核对预览的 450 字节和实际 TX、RX 一致，接收端验证认证标签并解压回 `00 41 FF`。本机可用 `SWB_SEND_PREPROCESS_TARGET`、`SWB_NODE_RUNTIME_TEST_ROOT` 及 OpenSSL 3 配置运行 `node scripts/ci-send-preprocess.mjs`，从 `artifacts/send-preprocess/host-*/receipt.json` 核对本机收据。 [里程碑参数与产物](../testing.md#持续集成)

候选 `955b08fb` 的四个 Host 和四个隔离原生桌面均通过。各目标的签发收据、Host 测试与原生安装使用同一包摘要。原生按一次归档下载、无效公钥零写入、有效配置唯一一笔 450 字节 TX 和完整 RX 验收。独立接收端验证认证标签并恢复 `00 41 FF`。Windows CH340 COM5 在 115200 8N1、无流控下通过物理短接回环。实机收据保留发送操作 ID、双向载荷摘要和已关闭会话，详见交付 PR。独立物理串口对端和正式签名安装待验。 [交付 PR #218](https://github.com/YanChao001/serial-workbench/pull/218) · [四目标 CI](https://github.com/YanChao001/serial-workbench/actions/runs/47512698986)

## CRC 识别与验证（PROTO-03）

[#1886](https://github.com/YanChao001/serial-workbench/pull/1886) [中英样本编辑](../../e2e/browser/framing-tool.spec.ts)。第二条样本的报文输入 `A` 后选词，按住移除，确认 `F` 再松手。第二条样本原先被删除，现在保留 `AF` 和焦点。校验字节 `01` 选词期间按住识别，取消候选再松手，不分析临时文本。重新移除后焦点回到第一条报文，校验字节保留，主动分析可用，未发送字节。

在工作台的「协议分帧」内展开「CRC 识别」。分别填写参与计算的 HEX 字节和从实物或样本读取的校验字节。可限定目录中的位宽或校验字节序，也可自动寻找同字节长度的候选。非整字节位宽右对齐填写。输入 `31 32 33 34 35 36 37 38 39` 与 `37 4B`，选择 16 位，核对列出低位字节在前的 CRC-16/MODBUS，并仍提示补充样本。重复该输入时不同样本计数保持为 1，给相同报文输入不同校验值时显示冲突。

添加 `01 03 00 00 00 0A` 与 `C5 CD`，核对同一目录候选与两条报文相符，多项式、初始值、输入与输出反射、末异或可读。切换为大端后核对没有匹配。另用 `00` 与 `00` 在 8 位目录核对多个候选可见。目录的范围由 104 个已列出模型定义。 [CRC 参数与金样](https://reveng.sourceforge.io/crc-catalogue/all.htm)

[#1597](https://github.com/YanChao001/serial-workbench/pull/1597) 在[分帧回归](../../e2e/browser/framing-tool.spec.ts)中检查 420 像素宽窗。校验框保留第 13 个字符并选中非法的 `G`，跨行的两个半字节不能拼接。报文超过 4096 字节或单个输入超过 16384 个字符时保留原文并定位。增删样本后焦点移到新行或相邻行，按住 Enter 切到移除按钮不会误删。候选表保留三列，修改输入后清空旧结果。全过程发送零字节。

`swb.reference.fields.identifyCrc` 以目标会话为范围。输入 `samples` 中每项含 `bytesBase64` 与 `checksumBase64`，最多 16 项，每项覆盖字节最多 4096。可传 `width` 与 `order`。核对未授权拒绝、获准后读取实际结果引用、不同样本数、候选参数和补样本提示。运行 `node --test scripts/crc-recognition.test.mjs scripts/protocol-field-actions.test.mjs` 和上述分帧浏览器、原生启动用例。

## 总线负载（VIZ-10）

实时分帧和回放共用最近 60 窗的趋势与明细。切换接收、确认发送、帧率和协议错误率，核对选中窗口与表格一致。中间短横线表示速率不可用，底线表示零。分辨率粗于窗口时保留已知量，可改选较宽窗口。

[#1854](https://github.com/YanChao001/serial-workbench/pull/1854) 回放和实时共用折叠标题按键处理。按住 Enter 开合总线负载、帧异常、字段图表或统计，一次只切换一次，焦点保留在标题。实时页用空格重新展开后仍显示 10 ms、帧率和 200–210 ms 选中行。回放保留序号字段与跳过的断档。

[#1601](https://github.com/YanChao001/serial-workbench/pull/1601) [实时分帧](../../e2e/browser/framing-tool.spec.ts)续页后选中 200–300 ms 的 10 帧/秒，改用 10 ms 窗，仍看帧率，选中 200–210 ms。窄窗按 End 后明细跟到末窗，横向滚动仍能对照偏移和覆盖情况。改到 1000 ms 时尚无完整窗口，速率不可用。更换读取来源后旧图表消失。[回放双缺口](../../e2e/browser/replay-layout.spec.ts)只显示已观测到的 94 B。用 `pnpm test:browser --grep "bus load marks|replay chart traces"` 复验。

[#1855](https://github.com/YanChao001/serial-workbench/pull/1855) 在 420 px 窗口用 `bus load marks` 切换 RX、确认 TX、帧率和协议错误率。当前列表头与选中行同时标明位置，固定时间列不能遮住指标。手动横滚后按 Home 只切换时间点。Tab 聚焦帮助查看统计口径，Esc 关闭说明。缺少定义时，选择协议错误率才在图前提示。共享横向滚动另用 `resized tab strip` 和 `local port and duplicate view` 核对缩窗与输入焦点。

用回放测试 `replay chart traces` 核对事件 51 至 56。读取缺口覆盖 `[53, 54)`，事件 55 报告采集缺口。同一窗口应同时显示两者，保留已观测的 94 B，速率留空。仅用同一 Host、实例、会话和代次的事件区间解释跳号。区间并集未覆盖的部分标为原因未知，不能按跳号推算丢失字节或帧数。

实时用 `bus load marks` 在分帧续页核对事件 6 到 8 之间的读取缺口。300–400 和 400–500 ms 各显示已观测的 1 B 及读取缺口，帧率留空。200–300 ms 显示 10 帧/秒，500–600 ms 保持部分覆盖。快照只保留与请求范围相交的同会话读取报告。单侧缺少相邻事件时，不能把缺口指定到没有时间证据的窗口。

在实时或回放的字段工具完成分帧后，展开「总线负载」，选择 10、100 或 1000 ms 窗口。检查源时钟、最大时间刻度和观测范围。只统计 RX 字节区间及 TX 最终回执的已确认区间，发送意图与未知部分不进入已确认速率。分帧核对留存来源，以帧末时间入窗，启用字段定义后再核对协议错误率。跨源或缺口不能补成完整窗口，最后一个未观测完的窗口显示已知量。翻至分帧续页或从回放块内选定起点时，检查分帧范围不足的窗口仍保留已知原始吞吐，帧率和协议错误率留空。运行 `pnpm exec vitest run src/features/workbench/bus-load-model.test.ts` 核对边界、坏校验、部分发送和高位源时间。物理线路奇偶校验和帧错误待受控设备及独立仪器核对。

## 帧异常检查（PROTO-08）

在「协议分帧」扫描有权读取的会话范围，再在「协议字段」下打开「帧异常」。字段定义提供期望长度、校验字段和可选整数或位序号。填入序号字段、允许推断的最大缺帧数及帧间时限。相邻序号按字段位宽回绕。有限的向前缺失显示实收序号和预期序号，越过界限显示跳变。也可显式开启相邻完整字节重复检查。

点击异常行的「查看原始字节」定位到原文。来源缺失或字节不符时跳过该帧。断档、回放断点和时钟变化两侧不比较。坏帧只按显式开启的字节检查报告相同内容，不推断序号。末尾超时需要后续同源事件作证。

- `pnpm exec vitest run framing-anomalies-model` 核对跨页、回放断点、字节不符、重复坏帧及末尾超时。
- [#1602](https://github.com/YanChao001/serial-workbench/pull/1602) 序号 ID 超过 64 字符时保留全文并拒绝检查，未知字段回焦。缺帧上限 0–65535，帧间时限 1–60000 ms 或留空。上限为 0 时只报跳变，不推断缺帧数。更改规则清除旧报告，组字回车不触发检查。[回放](../../e2e/browser/replay-layout.spec.ts)核对 46 帧，单独报告跳过的 1 个断档区间，未将断档算作缺帧。
- [#1853](https://github.com/YanChao001/serial-workbench/pull/1853) 序号、缺帧上限和帧间时限选词期间保留已检查的报告，不按拼写报错。按住检查、重复帧开关或定位时完成选词，松手不补操作。取消保留报告及回放断档提示，确认改值才清除。5 ms 改为 50 ms 后重新检查，首项从帧间超时改为缺帧。460 px 窗口内前三项可同时对照，定位按钮读出完整范围。
- `pnpm test:ui e2e/browser/framing-tool.spec.ts e2e/browser/replay-layout.spec.ts --grep "TCP peer anomalies|anomaly rule|scans only visible|replay chart traces" --workers=1` 使用独立回环 TCP 服务端、随包 TCP 客户端和分帧解析器。浏览器夹具以受控 Raw 时间和读取边界重放 23 字节。八帧中 255→0 正常回绕，0→3 缺两帧，随后重复 3、跳至 249、校验错、短帧。20 ms 间隔超过 5 ms 时限，共六条异常。核对跨块的 `FA 00 0A` 定位到字节 `[18, 21)`，取消未保存提示保留结果，焦点回到原行的定位按钮。
- 实际设备时序、原生 Host 全链路和发行实装在对应环境另验。

## 协议学习模式（PROTO-12、FUT-05）

[#1901](https://github.com/YanChao001/serial-workbench/pull/1901) [候选依据表](../../e2e/browser/protocol-learning.spec.ts)核对 420 px 中文实时分帧、1240 px 英文分帧和 360 px 英文回放。回放的 3、4、5 字节帧分别显示 `01`、`02`、`03`，同列对齐，定位按钮与数值同行。编辑 5 字节草案后定位首帧，Esc 保留草案并回到首行定位按钮，明确放弃后选中 `01`，零导出、零发送。

[#1824](https://github.com/YanChao001/serial-workbench/pull/1824) [草案编辑与导出](../../e2e/browser/protocol-learning.spec.ts)。420 × 610 中文深色和 1240 × 760 英文浅色下，旧版在字段名选词时点保存会导出 `ceshi_header`。现用 Chromium 受控组字，按住保存后确认、按住丢弃后取消，均保留焦点与草案，零导出。独立保存才导出含 `serial_header` 的原文。组字期间显示原生文本，结束后恢复 JSON 语法色。撤销丢弃后核对反向选区、来源及着色层滚动。系统输入法和原生保存窗口另验。

[#1819](https://github.com/YanChao001/serial-workbench/pull/1819) [候选与草案换样](../../e2e/browser/protocol-learning.spec.ts)先用帧 1、3、4 编辑草案，切换帧头与帧尾候选，再用内容相同的帧 2 替换帧 1。新证据与候选显示帧 2、3、4，编辑区和撤销恢复的草案仍标明帧 1、3、4 及原推断来源。保存只导出编辑正文，不发送数据。[权限回归](../../src/features/workbench/protocol-learning-tool.test.tsx)核对撤权隐藏来源、恢复权限保留手改文本，分帧条件变更后标明先前扫描。

[#1668](https://github.com/YanChao001/serial-workbench/pull/1668) [协议草案](../../e2e/browser/protocol-learning.spec.ts)在 420 和 1240 像素下选中末尾字符，放弃修改后按住 Enter 撤销。恢复原文、焦点、反向选择与滚动位置，重复按键不插入换行，输入法选词不保存。

从工作台「协议分帧」扫描实时 RX 留存选区，再在「协议学习模式」勾选完整帧。工作台优先调用已安装启用的 `swb.market.protocol-learning.infer`。动作目录只有旧首方或参考包时，依次检查 `swb.builtin.protocol-learning.infer` 与 `swb.reference.protocol-learning.infer`。三种来源的 `samples` 都是按原顺序排列的 1–16 帧 canonical Base64，每帧 1–4096 字节。回执保留独立样本及重复计数。独立样本不足三帧时返回 `insufficient`。

封存录制从「回放字段图」选样。可扫描当前来源的固定宽度帧，也可在 HEX 原文选区带入的偏移和长度上逐个添加样本，再勾选送分析的帧。已登记样本按源字节偏移排序。[#1902](https://github.com/YanChao001/serial-workbench/pull/1902) [回放选样](../../e2e/browser/protocol-learning.spec.ts)验证 `5` 改成 `05` 再按 Enter 保留勾选、分析结果与草案来源，不重新推断。选满 16 条后拒绝第 17 个起点，仍能把第一条由 1 字节替换为 2 字节。越界替换保留原值，清空后焦点回到偏移输入框。学习动作以当前实时或回放会话为目标，由持有会话的 Host 按当前读取授权接纳。回放结果随原录制的授权收回。SDK 自带样本使用 Host 目标及 Host 内容读取权。操作数据库保留源授权和调用摘要，省略样本正文。

候选给出帧首或帧尾锚点、宽度和各样本的原序号、半开区间与观测值。当前分析在前 32 字节比较固定区、长度、枚举、文本与回绕序号。校验检查帧末以及最多四个公共末尾字节之前的字段，覆盖从帧首或公共帧头之后到校验字段之前。算法沿用字段编解码器的 SUM、XOR、Modbus CRC、CCITT 与 CRC-32。生成的版本 1 草案按实际帧长分组，固定样本支持多个重叠解释时保留原始字节。草案可交由现有字段定义编译器复验。

[无头回归](../../e2e/browser/protocol-learning.spec.ts)检查重复帧跳过后，样本 1、2、3 对应原帧 1、3、4。回放以超过安全整数的偏移检查 3、4、5 字节分组和原文定位。中英文实测超出 16384 字符保留全文并禁用保存，清空后仍保护草案，检查字段错误位置、放弃与键盘撤销、取消与保存、无额外连接和零发送。[组件回归](../../src/features/workbench/protocol-learning-tool.test.tsx)检查撤权后旧定位和回执失效、手改文本保留、保存失败后重试和防重复导出。

```sh
pnpm plugin-sdk:fixture
node --test scripts/reference-protocol-learning.test.mjs scripts/crc-recognition.test.mjs scripts/components-build.test.mjs
cargo test --locked -p serial-workbench-host --test client_parity native_node_dynamic_protocol_learning -- --ignored --test-threads=1 --nocapture
pnpm test:ui e2e/browser/protocol-learning.spec.ts e2e/browser/replay-layout.spec.ts --workers=1
```

参考编译入口是 `.cache/plugin-sdk/examples/reference-protocol-learning/main.mjs`。签发器 `sign_reference_protocol_learning` 接受编译入口、32 字节种子文件、新 ZIP、来源 ID 和密钥 ID。运行 Host 用例前准备 `SWB_NODE_RUNTIME_TEST_ROOT`。可将 `SWB_TEST_SIGNED_PROTOCOL_LEARNING` 指向测试来源签发的参考归档。

产品组件清单和全新 profile 均不包含协议学习包。升级旧 profile 时，Host 按[旧首方签名记录](../../crates/host/resources/node-packages/previous/protocol-learning-0.1.0.json)复核已安装归档。Windows x64 重启验收覆盖空 profile 不预置、原启用副本重新运行、停用后重启不登记动作、卸载后重启不重装，以及仍有当前权限的客户端读取旧报告。完整签名归档只保留为[迁移测试夹具](../../crates/host/tests/node_packages/retired-protocol-learning-0.1.0.zip)。修改该归档的验证被拒绝。

独立市场入口为同目录的 `market.mjs`。签发器 `sign_market_protocol_learning` 复用参考清单的输入、输出、权限及许可，使用独立市场包 ID 与动作 ID。参数与参考签发器相同。可把输出归档交给既有[目录候选整理](../development.md#整理市场发布候选)。本地验收使用独立测试发布者，先核对未认可来源时零下载，再认可来源、按目录与归档摘要安装。首次安装需另行确认执行信任并启用。

```sh
cargo run --locked -p serial-workbench-host --example sign_market_protocol_learning -- <market.mjs> <32-byte-seed> <new-zip> <source-id> <key-id>
cargo test --locked -p serial-workbench-host --features marketplace-e2e --test marketplace_https market_https_installs_signed_protocol_learning_by_catalog_digest -- --ignored --test-threads=1 --nocapture
```

通过 `SWB_TEST_SIGNED_MARKET_PROTOCOL_LEARNING` 将同一测试签名 ZIP 交给 HTTPS、Host 与真实配对回放专项。Windows 本机可通过 `SWB_TEST_OPENSSL` 指定 OpenSSL 3 的绝对路径。市场包的原生保存和其他适用平台由市场里程碑验收。完整四目标 CI 使用 `desktop_e2e=true` 与 `marketplace_e2e=true`。公开目录分发按发行环境另行取证。

隔离桌面从空 profile 查找市场包。认可发布者前安装入口禁用，认可后只下载一次，安装回执和启用运行时核对同一签名归档 SHA-256。Virtual Echo 依次回显 `A5 F1 03 7E`、`A5 F1 05 7E`、`A5 F1 08 7E` 三帧，工作台核对三个候选依据的固定头。草案字段改名后通过系统保存对话框取消，检查草案仍留在编辑器且目标文件未写入。再次保存后，目标文件按 UTF-8 逐字节匹配编辑器内容，三帧分析与保存期间没有新增 TX。原生收据登记候选、签名 ZIP 和草案摘要、系统对话框回焦及截图。四份 Host 收据覆盖空 profile、升级后停用和卸载、HTTPS 安装与签名推断。Windows 配套真实浏览器验证原文回指、草案及授权收回。

候选 `44ae326d9f428825adea7fbe4e569b1670ee3806` 的四平台 Rust、原生桌面及汇总门禁通过。原生收据使用对应目标 Host 收据中的同一测试签名归档，确认首次配置无预置、未认可来源时零下载、认可后一次下载及原生保存。取消零写入，取消与保存后焦点返回同一窗体。四份 363 字节草案逐字节相同，SHA-256 为 `6c30637e601071a844567c507f4c093f9ee881b47aa44703af25121638315f81`。生产浏览器 453 项通过、2 项按条件跳过，零重试。 [四目标门禁](https://github.com/YanChao001/serial-workbench/actions/runs/47573254668) · [Windows x64 原生收据](https://github.com/YanChao001/serial-workbench/actions/runs/47573254668/artifacts/15955886120) · [Linux x64 原生收据](https://github.com/YanChao001/serial-workbench/actions/runs/47573254668/artifacts/15956100154) · [macOS ARM64 原生收据](https://github.com/YanChao001/serial-workbench/actions/runs/47573254668/artifacts/15955711334) · [macOS Intel 原生收据](https://github.com/YanChao001/serial-workbench/actions/runs/47573254668/artifacts/15956231832)

四个平台的签名 Host 复验空配置、旧安装迁移和市场推断。Windows 配套 Chromium 对封存变长样本回指原文，撤权后拒绝再次读取报告与操作回执。 [Windows x64 Host 收据](https://github.com/YanChao001/serial-workbench/actions/runs/47573254668/artifacts/15957315720) · [Linux x64 Host 收据](https://github.com/YanChao001/serial-workbench/actions/runs/47573254668/artifacts/15957240228) · [macOS ARM64 Host 收据](https://github.com/YanChao001/serial-workbench/actions/runs/47573254668/artifacts/15955889618) · [macOS Intel Host 收据](https://github.com/YanChao001/serial-workbench/actions/runs/47573254668/artifacts/15957661776)

同一候选在 Windows CH340 COM5（115200 8N1、无流控）完成短接回环。收发各 12 字节，十六进制均为 `a51001a52002cca53003dd7e`。实机等待每次接收前缀完整再发送下一段，留下四个连续的 RX 事件和 12 条封存记录。真实配对 Chromium 选取 3、4、5 字节三帧，识别帧首偏移 2 的字段，回到第 5 条录制的 `[2, 3)` 区间并选中 `01`。改名后的草案 SHA-256 为 `504bab1c30e7f07df943e3e8a5ed2fbab6489fd5d5b607f649a7778826565363`。撤回录制读取权后，浏览器收回归档和分析入口，Host 拒绝报告及回执查询。测试关闭实际串口会话。封存指纹为 `bc2566233736cc0ca16538863b6713b2e3904af2dd59e4915aafa5e903202d0d`，本机证据清单 SHA-256 为 `df710df834196d2361acb4d1e0c8befbe010ef08c16c31c7bf184c7b927116d6`。 [实机证据摘要](https://github.com/YanChao001/serial-workbench/pull/224)

同一 CH340 在同一候选发送既有 Modbus CRC 金样，一笔 TX 接纳 1,111 字节，按 Raw 游标逐页读取四条 RX 事件，接收字节逐一匹配。六帧宽度为 12、265、522、267、21、24 字节。识别帧首偏移 2 的大端长度、偏移 4 的枚举 `0x10` 和 `0x20`，以及距帧尾 1 字节的小端 Modbus CRC。六份草案均可解码对应实收帧，校验结果正确。两个独立样本加一份重复样本时返回 `insufficient`，无候选和草案。串口会话已关闭，证据清单 SHA-256 为 `b30ba5a6df7ed63736dc0ed415a141472cba53b1c1fa3e40a44222556e9dc8ab`。 [实机签名 Host 收据摘要](https://github.com/YanChao001/serial-workbench/pull/224)

正式分发仍待可公开核对的目录身份、公钥、签发的目录及归档、实际 HTTPS 地址。取得后，使用正式安装候选在适用桌面从空配置核对来源、唯一归档下载、启用、推断和草案保存，并按同一发布者与归档摘要登记。 [市场发布整理](../development.md#整理市场发布候选)

早期 Windows 固定 Node 的 17 项通过，覆盖两字节长度、枚举证据、回绕序号、尾部 CRC、有冲突的校验假设、去重、取消、草案编译、当时的首方入口复建摘要和发行清单。迁移后重新运行 17 项测试，核对退役归档摘要及当前产品组件清单。另用打包入口执行 16 帧、每帧 4096 字节的边界语料。早期两项签名 Host 用例通过。当时的首方包从空配置等待动作目录发布，动作依赖摘要为 `977121871300f76a13ea53afbbaf2d051e18b56bd675158c2eade7ee49de433b`。参考包经来源验证、执行信任和启用，动作依赖摘要为 `6bfbf74da9a6d23eb0ed2bd7b289842b63f2f1538b48f63f1f20523246ea41bf`。两条路径均核对六个独立样本、长度调整量 6、距帧尾 1 字节的 SUM 位置及六份草案。 [签名 Host 用例](../../crates/host/tests/client_parity/protocol_learning.rs)

48 项定向 Vitest 和 13 项无头 Chromium 通过。覆盖跨 RX 事件和超过 JavaScript 安全整数的源偏移、回执内容校验、换选区后的晚回执、取消保存后继续编辑、提交前拒权、回执读前权限变化及在途撤权。实时学习的 Chromium 场景覆盖 420 px 中文窄窗中市场动作优先、1240 px 英文宽窗中旧首方优先，以及草案保存和原文回指。参考动作仍由回放场景核对。

回放学习的 420 px 英文 Chromium 场景从 HEX 选区带入 `9007199254740997`，登记 3、4、5 字节的完整帧。核对跨事件样本、缺口拒绝、切换来源后旧样本清除、翻页后新页从空选区开始、宿主回放会话参与授权。在相同三帧上识别帧首偏移 2 的长度字段，三份观测值分别为 `01`、`02`、`03`，值加 2 等于帧长。点击第一份证据回到第二条原始记录并选中 `01`。这组 Chromium 场景使用桌面桥接夹具，保存路径由夹具提供。日志保存在 `.cache/protocol-learning/`。

真实配对回放专项使用 `dist-web/`、固定 Node 和独立 Host profile。按[签名运行时与 SDK](./extensions.md#签名运行时与-sdk)设置 `SWB_NODE_RUNTIME_TEST_ROOT`，并将 `SWB_TEST_PROTOCOL_LEARNING_OUTPUT` 指向新的绝对路径。

```sh
pnpm build:web
cargo test --locked -p serial-workbench-host --test capture_api_host paired_browser_learns_from_a_sealed_replay_with_the_signed_host -- --ignored --test-threads=1 --nocapture
```

Host 装入 `SWB_TEST_SIGNED_MARKET_PROTOCOL_LEARNING` 指定的签名市场包，录制 Virtual Echo 的四条 RX 事件并封存，首帧跨前两条事件。配对 Chromium 从「活动」定位回放，读取归档并分析用户勾选的 3、4、5 字节帧。核对浏览器动作地址与样本、Host 操作所依赖的市场归档、已验证分析文件摘要、回指原文和编辑后的下载字节。撤销录制读取授权后检查归档内容和分析入口收回。用例输出 Host 与浏览器两份收据、字段定义及原文与证据截图。 [配对 Host 用例](../../crates/host/tests/support/protocol_learning_browser.rs)

独立市场包首轮在 Windows x64 通过。隔离 HTTPS 目录中，来源未认可时零下载，认可后唯一一次下载对应 ZIP SHA-256 `26c751aa2e92c8422ef430145195780136999e2d52293afa853778186b42f3d9`。同一 ZIP 在固定 Node 的 Host 中核对六个独立样本、长度调整量 6、校验位置及六份草案。在真实配对浏览器选取封存回放时，Host 回执记录市场动作和相同 ZIP 摘要。原文回指选中 `01`。撤销来源权限后，同请求重查、操作回执与文件读取按各自场景拒权，持久输入省略样本正文。Host 和浏览器的市场回放收据位于 `.cache/protocol-learning/market-first/paired-market-authorized/`。报告 SHA-256 为 `94a65d047d942fd71d0cb302cde5f0b32e0469b1729fe1b6a03b7dd43ac3ae07`，编辑后下载的草案 SHA-256 为 `504bab1c30e7f07df943e3e8a5ed2fbab6489fd5d5b607f649a7778826565363`。

Windows 的旧首方真实配对专项通过。封存归档含 12 条记录，浏览器回指并选中第 5 条记录的 RX 区间 `[2,3)`。首方归档摘要与冷启动专项相同，Host 与 Chromium 各自读取的分析结果 SHA-256 为 `94a65d047d942fd71d0cb302cde5f0b32e0469b1729fe1b6a03b7dd43ac3ae07`。显式下载的版本 1 草案保留改名为 `recorded_header` 的字段，两端核对相同下载摘要。撤销录制内容授权后，归档字节收回，分析入口关闭。首次构建在 LLVM 代码生成时耗尽 Windows 提交内存，限制 Rust 后端为单作业后编译及验收通过。候选与证据摘要记录在 `.cache/protocol-learning/paired-replay-candidate-receipt.json`。桌面保存对话框、公开市场分发及其他适用平台待验。

在 `main@906b3e0a` 上重建协议学习签名入口。首方归档 SHA-256 为 `daded5961fff517e09d9e54202f0ac90a917b7ebddcc8e41eb5a0b356a1f9503`。两项签名 Host、32 项固定 Node、28 项定向 Vitest、13 项无头 Chromium 和真实配对专项通过。实时会话核对同键回执及撤权后重查拒绝。回放核对原字段证据与草案下载，单独撤销原录制读取权后，Raw 报告读取和操作查询均得 `PERMISSION_DENIED`。本机隔离库确认持久输入省略样本。可从 `.cache/protocol-learning/main-sync-evidence-path.txt` 定位候选、摘要和浏览器收据。 [交付 PR #124](https://github.com/YanChao001/serial-workbench/pull/124)

## 字段标定（PROTO-16）

字段可用 `calibration: {kind: "linear", revision: "probe-1", scale: "0.25", bias: "-1"}` 标识一组线性系数。原始码值 8 应显示物理值 1，结果保留码值 8、原字节及系数版本。已有 `scale` 和 `bias` 定义继续按原格式读写。

整数与位字段可用 `kind: "table"`、`revision` 和按原始码值递增的 `points`。每点含十进制字符串 `raw` 与 `value`。默认采用精确查表。选择 `interpolation: "linear"` 时，以单调标定点验证升序、降序与分段插值。表外应显示未映射并保留原始证据。构造须能反解至唯一原始码值。运行 `node --test scripts/protocol-fields.test.mjs scripts/protocol-field-actions.test.mjs` 和 `pnpm test:ui e2e/browser/framing-tool.spec.ts --grep "packet editor constructs"`。

整数与位字段也可用 `kind: "polynomial"`、`revision`、`coefficients` 和可选的 `rawRange: {min, max}`。系数为一至六个十进制字符串，按常数项至最高次项排列，每项支持 18 位小数。范围端点为字段位宽内的十进制整数字符串，含两个端点。省略范围时使用完整字段码域。例如 `["1", "0", "0.25"]` 计算 `1 + 0.25 × raw²`。在 `0..5` 中，从物理值 `3.25 V` 构造 `03`，解码保留原值 3、单位和系数版本。在有符号码域中，能同时对应正负码的物理值应拒绝构造。指定负半轴后验证相同物理值的唯一负码、正码未映射、底层位范围和原始字节。

按签名运行时专项准备固定 Node，运行下列入口。字段包与自动化规则的测试覆盖精确解码、全宽阈值和归档摘要。

```sh
node --test scripts/protocol-fields.test.mjs scripts/protocol-field-actions.test.mjs scripts/rule-condition.test.mjs scripts/product-protocol-fields.test.mjs scripts/product-automation.test.mjs
cargo test --locked -p serial-workbench-host --test capture_api_host bundled_polynomial_calibration -- --ignored --test-threads=1 --nocapture
cargo test --locked -p serial-workbench-host --lib known_predecessor_upgrades_and_preserves_the_profile_decision
pnpm test:ui e2e/browser/framing-tool.spec.ts --grep "packet editor constructs"
```

图表按系数版本 `sensor-3` 从 258 得到 `16642 V`，原字节 `01 02` 跨两个 RX 事件，范围外码值 8 留存并形成图表断点。工作台从 `3.25 V` 构造 `03` 并拒绝无法精确构造的 `3.251 V`。再向 64 位无符号五次标定字段粘贴 137 位物理值。输入应完整保留，构造出 `FF FF FF FF FF FF FF FF`，解码仍显示精确值、原始码 `18446744073709551615` 和版本 `wide-sensor`。规则用同一编解码器核对多项式阈值和显式原值比较。

字段包 0.5.0 和首方自动化 0.1.11 由仓库的 Rust 签名器生成，并通过 Host 的 ZIP、清单、摘要及 Ed25519 校验。字段包 SHA-256 为 `21d2f632c4df218a46a7a4032766e1d9d4d154b654cef639338a830e55ce8f2e`，自动化包为 `6aaf151ed89918f307b15d50d7bdeb95c9d87844aa19c46d69c21cee18b5a444`。在 Windows 原生 Host 冷启动装载两份归档，以固定 Node 26.13.0 调用字段动作。从 `2 V` 构造 `E000`，解回码值 `-2`、物理值 `2 V`、位区间 `[4, 8)` 和版本 `probe-3`。`2000` 解回原码 `2` 并标记为未映射。

字段包 0.4.0 和首方自动化 0.1.10 的原归档及清单与前次随包交付逐字节相同。在独立 profile 核对已启用、已停用及已卸载的状态，重复初始化确认快照幂等。归档和日志摘要见 `.cache/polynomial-calibration/candidate-receipt.json`。

专用标定由独立市场包 `swb.market.calibration` 提供。通过公开动作 `swb.market.calibration.interpolate` 提交二至六个测量点、版本 `revision` 及可选单位 `unit`。每点的 `raw` 和 `value` 使用十进制字符串。返回现有字段编辑器可读取的 `calibration`、原始点、预测值及残差。样例点 `(0,0)` 与 `(3,1)` 生成系数 `["0","0.333333333333333333"]`，原始码 3 的残差为 `-0.000000000000000001`。读回核对版本与原码；系数只应用于首末标定点之间。

运行 `node --test scripts/market-calibration.test.mjs` 核对五次标定、精确 64 位码值、取整残差和取消。准备固定 Node 运行时后，设置 `SWB_CALIBRATION_TARGET` 为目标三元组，再运行 `node scripts/ci-calibration.mjs`。该脚本使用 OpenSSL 3 启动隔离 HTTPS 市场，用同一签名 ZIP 核对未认可来源时零下载、认可后仅下载一份、独立执行授权后实际调用，以及随包字段解码回归。四目标在市场里程碑集中运行，验收保留包摘要和日志。独立设备、正式签发、公开市场安装及版本回退按各自范围继续验收。 [市场发布整理](../development.md#整理市场发布候选)

候选 `8896b072` 的四目标 HTTPS 市场安装、独立授权后的 Host 标定和随包多项式回归通过。四个平台的包内文件与 Ed25519 签名逐字节一致。Windows 和 Unix 归档的摘要差异只来自 ZIP 中央目录的创建平台字段。Linux CI 的原始归档在 Windows 重新完成 HTTPS 安装和 Host 标定。Windows 本机的 CLI 和 MCP 还通过公开目录发现动作，核对原始参考点、舍入残差及同一请求重试仍得到原操作和完整结果。 [四目标门禁](https://github.com/YanChao001/serial-workbench/actions/runs/47717336539/attempts/1) · [Windows x64 收据](https://github.com/YanChao001/serial-workbench/actions/runs/47717336539/artifacts/16018188770) · [Linux x64 收据](https://github.com/YanChao001/serial-workbench/actions/runs/47717336539/artifacts/16017879285) · [macOS ARM64 收据](https://github.com/YanChao001/serial-workbench/actions/runs/47717336539/artifacts/16018865122) · [macOS Intel 收据](https://github.com/YanChao001/serial-workbench/actions/runs/47717336539/artifacts/16018607312)

Windows COM5 的原生 Host 以 115200 8N1 单次发送 `03 01`。Raw 第 3 条收到同样的字节，发送终态接纳 `[0, 2)`，未知范围为空。用给定参考点生成版本 `loopback-reference-1` 后，现有字段解码保留原始码 259 和区间 `[0, 2)`，得到 `3.25 V` 并构造回原字节。会话已关闭。收据 SHA-256 为 `7d22b206e0eec3605a116308a9c8be5ddbdd92c12a87adc4760356495be467a0`。独立物理参考量与设备仍待验。 [交付 PR #234](https://github.com/YanChao001/serial-workbench/pull/234)

## Modbus 报文模板（PROTO-04、PROTO-20）

[#1876](https://github.com/YanChao001/serial-workbench/pull/1876) 用 `Modbus packet editor` 在 420 × 610 中文深色与 970 × 610 英文浅色窗口解码 RTU 示例。解码预览和构造编辑区的 JSON 键、数值异色，进入编辑保留原文，预览得到相同 HEX。选词时隐藏着色层，取消保留结果，确认修改使旧结果失效，Ctrl+Z 恢复内容和着色。按住跨模式载入或示例时结束选词不替换草稿。用 `Modbus examples protect` 在请求与响应中分别取消候选，保留匹配结论和焦点。未发起主站事务、从站服务或串口写入。

[#1598](https://github.com/YanChao001/serial-workbench/pull/1598) [分帧回归](../../e2e/browser/framing-tool.spec.ts)在宽窗并排比对请求与响应，窄窗按顺序上下排列。将有效样本用空格补至 1539 字符再追加非法字节，或在 24576 字符的 JSON 后继续输入。原文应保留，选中超限部分，不能用前缀生成结果。输入 `00 0X` 应选中 `X`，校验和错误可从对应字段读出。离线比对不发送。

工作台「协议分帧」的「Modbus 报文」支持 RTU、ASCII、TCP，方向明确选择请求或响应。以读取 10 个保持寄存器的请求为例，报文 JSON 使用 `{"unitId":1,"pdu":{"functionCode":3,"address":0,"quantity":10}}`。RTU 预览为 `01 03 00 00 00 0A C5 CD`，ASCII 预览为 `:01030000000AF2` 后接 CRLF。添加 `"transactionId":1` 再构造 TCP，预览为 `00 01 00 00 00 06 01 03 00 00 00 0A`。用同一面板回读并核对单元号、零基地址、数量和事务 ID。 [Modbus 应用协议](https://www.modbus.org/file/secure/modbusprotocolspecification.pdf) · [串行规范](https://www.modbus.org/file/secure/modbusoverserial.pdf) · [TCP 实现指南](https://www.modbus.org/file/secure/messagingimplementationguide.pdf)

FC01/02 的独立响应保留装有位值和填充的 `bitBytes`，FC03/04 响应给出 16 位 `values`。FC05 使用布尔值，FC06 使用单个寄存器值，FC15/16 请求使用 `values`，响应回显地址与数量。异常响应保留基础功能码和 `exceptionCode`。串行单元 0 只接受写请求，TCP 单元 0 按普通标识解析。验收逐项核对校验损坏、字节计数、FC15 填充位、范围超限、错误 MBAP 协议号和长度。实时主从、字序映射、迟到响应和重试按事务专项继续核验。

随包动作 `swb.reference.fields.modbus` 接受 `transport` 和 `direction`。用 `mode:"encode"` 送入 `packet`，取回 `bytesBase64`，用 `mode:"decode"` 送入 `bytesBase64`，取回 `packet` 和 `broadcast`。运行 `node --test scripts/modbus-frame.test.mjs scripts/protocol-field-actions.test.mjs` 对照三个封装、八个功能码、异常和错误路径。原生启动用例仍核对具体会话读取授权，浏览器测试核对工作台预览与回读。

在「比对请求与响应」中填入请求和响应，点「使用 Modbus 示例」。只填响应时应只提示替换响应。取消后核对两栏原文和焦点。先在 JSON 编辑框和 HEX 解码框保留不同的草稿。用解码结果替换 JSON、用生成报文替换 HEX，分别确认后核对目标输入框获得焦点。按住 Enter 确认不会追加换行，松开后在输入框内重新长按应能连续换行。主站用示例替换无效请求后，事务数仍为零。从站已有模拟写入时，取消换示例和取消恢复初始模型均须保留当前值。运行 `pnpm test:ui e2e/browser/framing-tool.spec.ts -g "Modbus"` 复测。

工作台选择「比对请求与响应」并载入示例，核对匹配后修改 TCP 单元标识，确认默认网关模式报告单元不符，直连模式仍要求事务 ID 一致。核对非零位填充、读数量、写回显、异常码、串行广播和响应留空的状态。响应损坏时定位到响应输入。随包动作使用 `mode:"compare"`、`transport`、`requestBase64` 和可选 `responseBase64`，TCP 直连传 `unitRouting:"direct"`。固定 Node 的隔离 Host 用例 `native_node_bundled_protocol_registers_on_first_start_and_restart` 核对缺会话读取授权时拒绝，授权后从结果文件读回匹配的设备异常。实际事务仍要在设备场景定时等待。

## Modbus 从站模拟（PROTO-17、PROTO-20）

[#1868](https://github.com/YanChao001/serial-workbench/pull/1868) 用 `Modbus slave keeps confirmed` 在 440 × 550 下检查本地表。站号和起始地址选词时按住建表，松开后须重新点击才按站号 15、地址 6002 建两格。初始值从 42 选词至 421，应用前原格仍为 0。取消另一次编辑再打开，仍为 421。数量从 2 预选到 21，撤销候选并取消替换后保留两格与原值。明确替换整表后仅有 6002–6004 三格且均为零，未启动从站或发送数据。

[#1827](https://github.com/YanChao001/serial-workbench/pull/1827) [从站站号与模拟值](../../e2e/browser/framing-tool.spec.ts)。原先取消选词会丢失离线写入的寄存器值，点启动时还会把候选站号带入确认框。现用受控 TCP 会话在 1240 × 760 下同时显示高级编辑器与启动按钮。输入候选 8 时表格仍显示站号 1，按住启动确认 7 再松手，表格更新到 7，未打开启动确认。恢复 1 后独立启动，核对会话、代次、模型站号和单次请求。

离线请求选词时按住模拟再取消，不执行。独立写入地址 1 的值 258，编辑初始模型时点模拟、取消选词后仍能读回 258。初始模型和当前值共用 JSON 配色，当前值只读。420 × 540 与 720 × 650 下同时展开两份模型，均在视口内独立滚动，浮层无需再滚动。另验 RTU、ASCII 的回执与停止，原生输入法和实际线路待独立环境复验。

[#1613](https://github.com/YanChao001/serial-workbench/pull/1613) 从站运行时限、请求数和延迟共用数字输入控件。RTU 应答延迟粘贴两行数字后禁用启动，更正为零后核对接收、应答与回执。

[#1608](https://github.com/YanChao001/serial-workbench/pull/1608) [受控回归](../../e2e/browser/framing-tool.spec.ts)在有效样例后追加超限字符。从站 JSON 超过 65536 字符时，离线模拟和启动前复核都需原样保留并选中超限段。模拟请求超过 1539 字符或含非法 HEX 时定位到请求，不更新模型。纠正后写入再读回，确认模型可用。启动只复核其实际使用的模型和参数。

PROTO-17 已通过软件验收。主站按下节事务用例核对，三种封装和八个功能码由[独立回环对端](../../scripts/modbus-peer.test.mjs)覆盖。运行 `pnpm test:ui e2e/browser/framing-tool.spec.ts --grep "live .*slave"` 核对三种封装的从站入口、回执、模型更新与停止。ASCII 样例 `:010600010102F5` 含末尾 CRLF 共 17 字节，原始范围为 [10, 27)。物理串口与发行另验。

[#1785](https://github.com/YanChao001/serial-workbench/pull/1785) 直接在表内设置初始值，JSON 和请求报文默认隐藏。取消重新建表后保留 4660 并归还焦点，确认后换为 33 个线圈，翻页编辑末尾地址。全程没有启动在线从站。

[#1783](https://github.com/YanChao001/serial-workbench/pull/1783) [无头回归](../../e2e/browser/framing-tool.spec.ts)在本地新建 16 个保持寄存器，检查起址 65535 时拒绝越界创建。将地址 3 的值设为 4660，核对 HEX 1234。65536 不可保存。载入从 41 开始的 33 个线圈，在第二页修改地址 73。只接受 0 和 1。编辑初始模型不会启动从站，运行后对照当前值。无效 JSON 不保留旧地址表。

从侧栏进入「Modbus 从站」，核对「Modbus 从站模拟」。设备模型 JSON 包含 `unitId` 和 `tables`。可在 `coils`、`discreteInputs`、`holdingRegisters`、`inputRegisters` 中分别配置若干 `{"start":0,"values":[...]}` 块。线圈和离散输入使用布尔值，寄存器使用 0 至 65535 的整数。每表最多 16 块、2000 个地址，`start` 为协议零基地址。相邻块可连读，跨空洞的请求返回异常 2。设备模型可加 `faults`，以 `{"functionCode":6,"behavior":"exception","exceptionCode":6}` 模拟异常，或用 `behavior:"silent"` 模拟静默。

选择 TCP 并载入示例，执行 FC06 后将事务号改为 2 并用 FC03 读回地址 1。预期响应为 `00 02 00 00 00 05 01 03 02 01 02`。用 FC03 读未映射地址核对异常，随后恢复初始模型并再次读回初值。RTU 与 ASCII 的单元 0 只接受写入并保持静默。测试时还应核对目标单元错误、CRC/LRC 损坏以及一次跨空洞写入对模型的影响。

随包动作 `swb.reference.fields.modbusServer` 接收 `transport`、`requestBase64`、`model` 和可选的 TCP `unitRouting`。每次调用返回新模型，需要继续模拟时将其传给后续调用。正常或异常回复的线缆字节位于 `responseBase64`。运行 `node --test scripts/modbus-server.test.mjs scripts/modbus-frame.test.mjs`，并用固定 Node 的隔离 Host 验证授权、回显与返回的寄存器模型。 [应用协议](https://www.modbus.org/file/secure/modbusprotocolspecification.pdf) · [串行规范](https://www.modbus.org/file/secure/modbusoverserial.pdf) · [TCP 实现指南](https://www.modbus.org/file/secure/messagingimplementationguide.pdf)

**[实时应答与停止](https://github.com/YanChao001/serial-workbench/pull/1491)。** 从「协议分帧」及「会话模板」载入示例。启动时核对设备、会话代次、模型来源、接收时限、帧数和延迟。串行单元号仅限 1 至 247，广播写入静默。TCP 网关仅匹配模型单元号，直连处理全部单元号。默认聚焦取消。取消或长按回车移焦均不启动，独立确认后仅提交一次。重置模型时立即按 Escape，只取消重置并回到原按钮。

运行 `pnpm test:ui e2e/browser/framing-tool.spec.ts e2e/browser/session-templates.spec.ts --grep "live .*slave|Modbus slave|Modbus simulator"`。核对实际应答、写入后的模型和停止等待。停止请求提交中、已提交和已确认停止分别显示，以 Host 终态为准，迟到的停止错误不能覆盖已完成报告。用 `pnpm test src/features/workbench/modbus-server-tool.test.tsx` 验证撤权后旧预检不得派发，已接纳的操作按原身份结算，换线路后旧报告不得更新模型和诊断统计。

实时模式沿用当前地址模型。打开并选中可写会话，在同一面板设定 100 至 120000 ms 的接收时限、1 至 64 帧和 0 至 2000 ms 的应答延迟后启动。首方动作 `swb.reference.modbus.slave.serve` 从留存尾部读取 Raw，在 65536 字节预算及同一可续期事务租约内工作。连接建立与关闭由 Host 管理。RTU 现场接线使用无本地回显的链路，真实字符间静默和线路计时仍需独立对端和仪器确认。

**任务丢弃统计（PERF-10）。** 从站终态的 `plugin_result` 中，每条 `processed[].status = discarded` 计一帧。其中 `path` 为 `frame.crc` 或 `frame.lrc` 的计入校验失败子集。静默、广播、忽略其他站号和异常应答均不算丢弃。停止时有残帧（`pendingFrame`）单独提示。只统计本次任务已返回的完整请求，不能外推到整个会话。

[受控脚本](../../scripts/modbus-live-slave.test.mjs)将一个 RTU 请求的错误 CRC 分到两页，第二页紧接有效写请求。[工作台](../../e2e/browser/framing-tool.spec.ts)应显示处理 2 帧，丢弃 1 帧，其中校验失败 1 帧。两帧共享接收事件，字节范围分别为 [10, 18) 和 [18, 26)。只有第二帧更新寄存器并有确认回执。[原生 Host 用例](../../crates/host/src/dispatch.rs)在取消前一任务后运行同一组 RTU 请求。[四目标 Rust 作业](https://github.com/YanChao001/serial-workbench/actions/runs/49630362028)均记录收到 16 字节、丢弃 1 帧、确认 1 帧，以及授权、分块写后读、两次确认、取消和租约复用。

先送分块 FC06，再在同一接收块附带 FC03。两次应答应由对端按原序收到，读取返回更新后的值，结果可查请求字节区间与发送确认。RTU 广播更新地址模型并保持静默。点击「请求停止」后核对操作真实取消与租约可重用。任务完成时回填返回的地址模型，取消时保留工作台上一次已收到的模型。运行 `node --test scripts/modbus-live-slave.test.mjs scripts/product-modbus.test.mjs` 校验组帧、广播、断档、发送不确定和签名归档，再用隔离 Host 原生用例与无头工作台验证授权、回执和入口。

## 多在途请求时序（PROTO-09）

[#1598](https://github.com/YanChao001/serial-workbench/pull/1598) 把 1000 ms 改为 3 ms 后，报告保留原时限，界面提示重新分析。恢复原值后提示消失。提交 60001 ms 或超过 `u64` 的起始事件号时，焦点回到错误字段，保留上次快照。改正后按 Enter 可重新分析。

在有原始读取权限的在线会话中打开「分帧与协议定义 → Modbus TCP · 已记录的事务」，选网关或直连，设置 1–60000 ms 的观察时限，点「分析快照」。此操作只读取已留存的原始数据，不发送请求。起始事件号留空取最新连续段（最多 512 个事件），也可从已知帧边界开始。超过 64 KiB 或 256 帧时缩小范围。末尾半帧单独提示。

- 用 `pnpm test:ui e2e/browser/framing-tool.spec.ts -g "passive TCP trace|master timeline"` 复验。两个读请求按 ID 1、2 发出，先分块返回 2，再返回 1。按请求顺序显示 7 ms、2 ms，极差 5 ms。改为 3 ms 后重新分析，只有 1 迟到。改从第二个请求开始，1 的应答没有已确认的请求。核对无新增发送，撤销读取权限后报告消失。
- 用 `pnpm exec vitest run modbus-trace modbus-transaction.test.tsx` 复验同 ID 冲突、例外响应、超时、跨块收发、时间倒退、旧代次和数据上限。观察截至快照末事件，未满时限显示观察不足。正常配对按相同单元和请求内容分组，忽略 TCP 事务 ID，以最大耗时减最小耗时表示极差。
- 横条按同一源时钟从 TX 接纳末段画到 RX 末段，缺少应答时延伸到观察末端。核对首末接收事件、时间来源与分辨率。分块和调度均会影响耗时，不能据此认定设备处理时间或线路丢包。主动事务和串行重试见下节。

## Modbus 主站事务参考动作（PROTO-09、PROTO-17、PROTO-20）

[#1830](https://github.com/YanChao001/serial-workbench/pull/1830) [主站结果摘要](../../e2e/browser/framing-tool.spec.ts)。420 × 540 下超时结论曾完全落在视口外。现保留焦点，提交区仍可见时露出新结果。核对 1000 ms 时限下 1050 ms 的迟到响应仍计超时、残帧停止重发、设备异常码 2 和广播周转时间。720 × 650 下直接显示匹配与 5.000 ms 耗时。改写地址后仍标明上次实际请求为 PDU 101。

英文 TCP 重发按尝试显示 ID 1 超时、ID 2 匹配和末次耗时 27.000 ms。[串行响应归属不确定](../../src/features/workbench/modbus-transaction.test.tsx)时不报耗时，不进入首发样本。Enter 或空格展开请求与计时明细，保留原帧、等待参数、时钟来源、精度、事件和字节范围。新请求另起结果，明细默认收起。

[#1829](https://github.com/YanChao001/serial-workbench/pull/1829) [主站时序请求与等待参数](../../e2e/browser/framing-tool.spec.ts)。受控 Chromium 曾在候选请求未确认时发出地址 111 的 FC03。现在请求、响应超时或迟到窗口选词期间不能发送、复核或载入示例。按住发送、确认后再松手零提交。独立点击只提交一次，核对地址 101、响应超时 750 ms、迟到窗口 150 ms。取消广播后暂选单站，再反向暂选广播，核对警告、复核目标和最终 FC06 字节。原生输入法和专用设备另验。

720 × 650 中文 RTU 短请求与封装并排，等待与重试三控件顶边差不超过 1 像素，提交后无需滚动即可看到本次统计。420 × 540 保留参数错误提示。英文复验 TCP 路由、长明细与串行广播。

[#1778](https://github.com/YanChao001/serial-workbench/pull/1778) [主站从广播改回单站](../../e2e/browser/framing-tool.spec.ts)时，先取消 RTU 单元 0 的 FC06 广播，再换成单元 1 的新地址和值。广播警告和无应答提示消失，恢复等待配置。确认前零请求，确认后仅提交修改过的报文，核对不重试和匹配应答。

[#1613](https://github.com/YanChao001/serial-workbench/pull/1613) 向超时与迟到窗口分别粘贴两行数字，输入框提示范围，发送禁用，按 Enter 不提交。更正后再验最小窗口、重试总时限与广播不带等待参数。

[#1608](https://github.com/YanChao001/serial-workbench/pull/1608) 主站时间线输入有效请求后补至 2048 个字符，再追加一位。提交应选中超限段，不启动事务。更正后核对收发、只读重试与写入复核。

PROTO-20 已通过软件验收。三种封装和八个功能码见[报文模板](#modbus-报文模板proto-04proto-20)，地址基准、单元号和字序见[寄存器监视](#modbus-寄存器与监视proto-10proto-20)。独占、广播、迟到与有界重试由事务测试覆盖。[四目标 Rust 作业](https://github.com/YanChao001/serial-workbench/actions/runs/49630362028)验证随包登记与受控对端。工作台分别显示首末段时间来源和分辨率，同一事件的时间或精度互相矛盾时拒绝该报告。

在生产启动配置的首次启动中核对 Host 自动登记首方 `swb.reference.modbus`，并在已打开且授予 `metadata.read`、`content.read` 和 `device.modify` 的会话调用 `swb.reference.modbus.transaction`。独立签名自动化参考包继续通过 `swb.reference.automation.modbus` 复验相同动作逻辑。参数为 `transport`、完整请求 `requestBase64` 和可选的 `startEventSeq`、`responseTimeoutMs`、`lateResponseWaitMs`。前置游标应位于当前留存范围。TCP 可指定 `unitRouting:"direct"`。默认只发一帧，串行广播按 `broadcastTurnaroundMs` 持有租约再完成。

`retryLimit` 可显式开启 1 或 2 次重发，仅用于 FC01—04 单播读取。串行重试要求 `lateResponseWaitMs` 至少 50 ms。所有尝试的发送终态和观察预算须适配 30 秒租约，并预留释放时间。每次只有完整发送且响应与迟到窗口内都未配对时才允许重发。写入、广播或超预算组合在获取租约前拒绝。既有匹配迟到帧、设备异常、来源变化或不完整帧会结束尝试。启用重试时 `attempts` 保留每个操作编号和结算结果，顶层返回最终尝试。TCP 重发递增并回绕事务 ID。串行重发后的帧可能来自之前任何一次尝试，保留 TX 和 RX 源时间并设置 `attemptAttribution: "indeterminate"`，省略 `elapsedNs`。

**[主站写入核对](https://github.com/YanChao001/serial-workbench/pull/1489)。** 用受控虚拟会话复测。FC05、06、15、16 先核对设备、会话代次、单元、PDU 地址范围与实际写入值，默认聚焦取消。RTU 单元 0 的 FC16 向地址 102、103 写入 `0x1234`、`0xFFFF`，核对十进制 `4660`、`65535`。取消、长按回车移焦、换线路或撤权都不能提交。独立确认后仅提交一次，不重试。广播等待结束仅表示已发送并等待周转时间，不表示各设备已执行。

TCP 单元 0 的 FC15 按直连模式核对事务 ID 65535，预览 1968 个线圈的写入值。从取消按 Shift+Tab 进入明细，按 End 可见最后一组地址 1964–1979。按 Esc 后焦点回到核对按钮，核对事务数为零。用 `pnpm test:ui e2e/browser/framing-tool.spec.ts -g "Modbus master|register review"` 和 `pnpm test src/features/workbench/modbus-transaction.test.tsx` 核对。

**[读取重试与结果](https://github.com/YanChao001/serial-workbench/pull/1490)。** RTU 的 FC03 选择重发两次，迟到窗口 49 ms 时禁止发送。改为 3000 ms，响应等待 1667 ms 时提示合计超限，回车保留焦点且不调用插件。改为 1666 ms 后回车仅提交一次。30 秒租约扣除 4 秒释放预留，每次发送再预留 4 秒，三次尝试的单次合计上限为 4666 ms。用 `node --test scripts/modbus-transaction.test.mjs` 核对同一边界。

报告按提交时的上限显示实际重发次数。首发超时后如因残帧或剩余事务时间不足停止，显示对应原因。将上限从两次改为一次，旧报告仍应显示原上限。用 `pnpm test:ui e2e/browser/framing-tool.spec.ts --grep "Modbus read retries"` 复验。

工作台时序图保留本次首发 HEX、传输方式和 TCP 匹配规则。重试后的事务 ID 看各次标题。修改草稿和等待窗口，旧报告应保持原值且不再次发送。超时次数按本次全部尝试中的 `response_timeout` 计，迟到是其中的子集。发送未确认和来源变化不计为超时，广播只显示周转等待。超时不能证明线路丢包。

向受控对端发 FC03，先返回不同事务 ID 的完整帧，再将本次响应拆成两块。报告应跳过第一帧，返回配对的字节区间、同一源时钟的 TX 完成及末段 RX 时间和各自精度。让设备异常超出主超时但仍在迟到窗口内时，结果仍为超时，异常与原始帧保存在 `lateResponse`，随后不再发送。让对端丢弃事务 ID 65535 的首发，并在收到事务 ID 0 的重发后连续返回两条响应。结果包含两个发送操作，跳过首发的迟到帧，并将第二条响应定位到本次精确字节范围。实际用例为 `native_automation_modbus_matches_owned_tx_and_reports_a_late_exception`，使用隔离 Host 和受控虚拟对端。另用 `node --test scripts/modbus-transaction.test.mjs` 验证 RTU、ASCII 的尝试归属、重试上限、半帧与租约预算。RTU 目前按支持的功能长度与 CRC 配帧，线路静默精度和真实设备继续专项验收。 [串行规范](https://www.modbus.org/file/secure/modbusoverserial.pdf) · [TCP 实现指南](https://www.modbus.org/file/secure/messagingimplementationguide.pdf)

从「Modbus 主站」展开「Modbus 主站时序」，或通过协议目录直达。已打开且可写的会话会核对目录中首方主站动作是否支持 `includeTrace`。在插件页停用该包后，工作台隐藏发送表单。选择封装，填入完整请求 HEX，设置超时、迟到窗口和读取重试次数后显式发送。关闭面板停止本地等待，由 Host 继续结算动作。单次操作持有独占事务租约。

本面板使用动作返回的 TX 事件和配对 RX 首尾事件绘制共同时间轴。核对各次发送的起点和应答时限，拆帧应分别显示首末接收偏移、分块跨度、源时钟、精度以及原始字节范围。相同请求、等待窗口与时钟精度下，首发成功至少两次时显示最近八次有效样本的最小值、最大值和极差。TCP 配对仍核对事务 ID，统计时允许仅该编号变化。切换单元或地址后从新样本开始。清空耗时样本保留当前报告和请求草稿，不发送请求。该值来自 Host 观测。设备定时、串行线路采样、其他协议时序和正式安装包继续专项验收。

运行 `pnpm test:ui e2e/browser/framing-tool.spec.ts --grep "Modbus master timeline"`，核对实际工作台入口、错误请求不会发送、精确会话调用、超时与重发分行、共用轴和经摘要检查的结果文件。隔离 Host 另核对首发有确证 TX、分块 RX 首尾引用与重发的真实原始范围。`native_node_bundled_protocol_registers_on_first_start_and_restart` 核对随包登记、重启不改 revision、缺少会话写权限时拒绝及授权后 Virtual Echo 会话的实际 TX 终态。组件清单按 Host 记录包 ID、版本与归档摘要。

### 首方主站与从站的归档升级

Modbus 主站和从站分别从 0.1.0 升到 0.1.1。通过 `pnpm plugin-sdk:fixture` 重建两份入口，用 `sign_reference_modbus` 和 `sign_reference_modbus_slave` 各自签名，并执行 `node --test scripts/product-modbus.test.mjs` 核对编译产物、清单及归档摘要。原签名包作为已知前驱，`node_packages::product::tests::known_predecessor_upgrades_and_preserves_the_profile_decision` 覆盖已启用、已停用与已卸载三种配置及再次启动不重复安装。隔离原生启动用例核对新版归档在两个 Host 实例代次的实际激活，并执行主站 TX 和从站分块请求应答。实体线路和正式安装包仍按各专项验收。

## Modbus 寄存器与监视（PROTO-10、PROTO-20）

[#1895](https://github.com/YanChao001/serial-workbench/pull/1895) 的[跨页布局回归](../../e2e/browser/framing-tool.spec.ts)用 440 × 520 英文大字号窗口和同一虚拟会话切换收发调试、主站、从站和终端。原先主从站工具栏多出 4.25 像素上边距，首个按钮比相邻图标高 1.5 像素。现在各页工具栏的上边界、左右边界与首个按钮对齐，主从站图标保持单行。读取设置、建表和终端搜索都在窗口内，Esc 返回原按钮，内容区尺寸不变。没有发字节、提交主站事务或启动从站。

[#1869](https://github.com/YanChao001/serial-workbench/pull/1869) 用 `register toolbar` 在 420 × 535 中英文窗口核对站号 247、FC03。Tab 到读取按钮显示一基地址 65473、32 个 Float32，对应 PDU 起始 65472、64 个寄存器字。改到 17 号站、FC04 后悬停监视按钮，摘要与提示同步，未执行请求。站号与地址选词期间按住读取或监视，确认或撤销候选后松手，保持输入焦点且零请求。`register banks keep` 另验撤销站号候选后保留读数与末行待写值。

[#1867](https://github.com/YanChao001/serial-workbench/pull/1867) 在 `register banks keep` 中读取 32 个 Float32，按 End 定位末项，将中英文窗口从 1160 × 750 缩到 480 × 550。长负数与科学计数法不跨行，工具栏和表头可见。按 Enter 复核一基地址 65535、PDU 65534 和 `BDCC CCCD`。取消保留待写值，Esc 返回原格，全程仅一次读取。再缩到 420 × 480，核对 `FF7F FFFF` 两个字完整，Home 返回首行且不被表头遮挡。`dedicated workspace pages` 另验从站保存 4660 后焦点回到地址 3，HEX 显示 `1234`。

[#1828](https://github.com/YanChao001/serial-workbench/pull/1828) [寄存器与仪表写入](../../e2e/browser/framing-tool.spec.ts)。中英文窗口曾在候选 8 未确认时弹出 FC06 复核，显示 0008。现在选词期间不展示编码字，按住复核、确认 42 再松手仍不打开对话框。地址 101 暂选 100 再确认 101，保留 42。独立复核后确认一次，解码受控请求核对单元 1、PDU 101、002A。换同名设备或会话代次后，原输入框和候选一并失效。

仪表选词时点其他行，目标和滑块不跟随候选。确认后只更新待写值。另验 FC16 浮点选词、舍入与取消零提交，一基地址 103 对应 PDU 102，CDAB 字序为 5678 1234。覆盖 420 × 480 深色中文与 1010 × 680 浅色英文，系统输入法和实物线路待独立验证。

[#1788](https://github.com/YanChao001/serial-workbench/pull/1788) [中英文从站](../../e2e/browser/framing-tool.spec.ts)在地址 3 填入 4660，核对表格 HEX 为 1234。展开高级设置后，模型 JSON 按类型着色，着色文本与原稿相同。验证模型超长、单元标识越界和输入框回焦。原有 HEX 请求框不应用 JSON 语法色。

[#1778](https://github.com/YanChao001/serial-workbench/pull/1778) [确认中改变单元号](../../src/features/workbench/modbus-transaction.test.tsx)后旧按钮不得进入授权检查。[中英双设备](../../e2e/browser/framing-tool.spec.ts)先取消单元 7 的确认，改为单元 1。按住确认键时换成同名设备，保持会话号与代次不变。松键后无请求，焦点回到新目标写入组，按 Tab 核对地址。重新输入并确认只发一帧 FC06，单元 1、PDU 101、值 42。切回原设备清除旧应答与待回读提示。设备在授权检查期间变化则不提交，已接纳的操作仍按原目标结算。

[#1613](https://github.com/YanChao001/serial-workbench/pull/1613) [寄存器监视](../../e2e/browser/framing-tool.spec.ts)分别核对读取地址、写地址、写值与仪表范围。分行写地址让旧值失效，分行浮点值保留分隔，均不能打开写入确认。更正后核对 Float32 舍入、线缆字和取消零写入。量程无效时撤下滑块。

PROTO-10 已通过软件验收。工作台用例覆盖地址基准、字序、写后回读、异常 2 和超时停止轮询。独立进程覆盖三种封装的请求与响应。[四目标 Rust 作业](https://github.com/YanChao001/serial-workbench/actions/runs/49630362028)分别通过随包主从插件首次登记、授权调用与重启用例。实机与发行另验。

**无硬件联调。** 在源码根目录运行 `pnpm simulate:modbus rtu 7411`，在 Host 所在机器用 TCP 客户端连接输出的回环地址。参数可换成 `ascii` 或 `tcp`，工作台选择相同的 Modbus 封装。端口 0 让系统分配空闲端口。每次只接受一个本机客户端。RTU 和 ASCII 在此通过字节流传输，不测物理线路时序。

默认使用工作台的[从站示例](../../resources/examples/workbench/modbus-server.json)。选单元 1、零基地址 0、三个保持寄存器和 U16，读到 `1234 0000 5678`。在地址 1 写入十进制 258，主动回读应显示 `0102`。再从地址 3 读取检查异常 2。连接内保留写入，断开重连恢复初值。要复现其他地址表和故障规则，可在端口后追加工作台从站定义 JSON 路径，文件最大 64 KiB。TCP 按网关模式核对单元号。按 Ctrl+C 停止对端。

[#1785](https://github.com/YanChao001/serial-workbench/pull/1785) [中英文主从站回归](../../e2e/browser/framing-tool.spec.ts)先检查未连接与初始页面。读取设置和写入浮层不挤动表格，Esc 归还焦点。主站手动设为 64 个寄存器，读取后分四组。上下键跨组，Home 和 End 到首尾，仍只有一次读取。写入浮层默认关闭，选值打开，切换地址清理旧写值。持续监视时核对上次值与当前值。未更改初始请求数量。

[#1783](https://github.com/YanChao001/serial-workbench/pull/1783) [主站地址表](../../e2e/browser/framing-tool.spec.ts)覆盖地址 42 起的 16 行。1400 px 中文窗口的常用参数排成一行，900 px 英文窗口排成两行。读取前数值和 HEX 均为横线，状态为未读取。选地址 45 只移动待写地址和焦点。按住回车从变量数移到读取、监视时不发请求。换设备后旧值清除，换算和写入按新目标重新确认。

在可写会话打开「Modbus 主站」中的「Modbus 寄存器与监视」。选择 RTU、ASCII 或 TCP，设置单元标识、地址基准、变量数和响应时限。保持寄存器读取使用 FC03，输入寄存器使用 FC04。核对零基地址 100 与一基地址 101 生成相同 PDU 地址。16 位格式每变量使用一字，32 位和浮点格式每变量使用两字。检查 AB、BA 及 ABCD、BADC、CDAB、DCBA 对照样本，核对表中原始寄存器字和变量值。 [Modbus 应用协议](https://www.modbus.org/file/secure/modbusprotocolspecification.pdf)

主站寄存器面板显示本次尝试的非零跳过帧数。先收到无关回复再匹配时，核对有效读数与跳过数同时出现。超时无响应时仍显示已跳过的帧数。下一次结果为零或切换配置后清除旧计数。无关事务、无效帧和部分残帧都可能被跳过，不计作会话缺口或校验失败总数。

Float32 写入拒绝溢出和舍入成零的非零输入。核对 `1e-50` 禁用 FC16，`0` 和最小非零值附近的 `1e-45` 可预览写入。

**[地址与监视](https://github.com/YanChao001/serial-workbench/pull/1487)。** 零基地址填 `102`，清空单元号后切至一基，显示值应为 `103`。补回单元号后开始监视，核对 FC03 请求的 PDU 地址仍为 `102`。空地址或越界地址换基准后保持空白。读取已受理时停止，按钮显示「正在停止…」，再按 Enter 不追加请求，当前结果返回后恢复「开始监视」并保留焦点。下一轮读取失败时，表和仪表只能把上次读数标为历史值，不能同时显示本次成功。换源后即使操作 ID 相同也要重新核验，只读端等到下次有效读数再更新，不主动发送。

**[写入核对](https://github.com/YanChao001/serial-workbench/pull/1486)。** 点「核对写入」只打开确认框，焦点在取消。核对设备、会话及代次、单元、地址基准、PDU 地址、字序与寄存器字。420 × 460 中文窗输入 Float32 `0.1`，同时显示编码值 `0.10000000149011612` 和 `3DCC CCCD`。保留草稿并点取消或按 Esc，焦点应回到原按钮。从核对按钮按住 Enter 再 Tab 到「写入设备」，重复键不提交。换线路、换会话、撤权或改变地址与数值后，原确认失效。独立确认后只发一次，设备异常或超时不自动重试。

**写后回读比对。** 设备确认 FC06 或 FC16 后，面板保留本次提交的单元、显示地址、值和原始寄存器字。手动读取一次或启动监视后，用首次成功的本地 FC03 按写入偏移逐字比对。超时、迟到和异常保留待回读状态。后续监视只更新表和仪表，首次比对结果保持不变。编辑写入值或切换编辑行不会改写快照。重新写入、修改寄存器配置、切换线路或跟随其他客户端时清空比对。整个过程不自动补发。

以 250 至 60000 ms 间隔启动监视，核对每次读取在前次结算之后安排。停止监视后等待在途读取结算，核对调用数停止增长。对保持寄存器选择一个对齐地址，核对 FC06 或 FC16 与预览的线缆字，确认写回执和随后重新读取的表值。输入寄存器只提供读取。返回异常 2 或让响应逾时，核对异常或迟到范围并确认监视停止。运行 `pnpm exec vitest run src/features/workbench/modbus-register-model.test.ts` 和 `pnpm test:ui e2e/browser/framing-tool.spec.ts --grep "Modbus registers|register review|register watch keeps|register meters"`。实际设备按三种封装分别验证。

### 寄存器仪表（VIZ-03）

在「Modbus 寄存器与监视」勾选「仪表面板」。表盘、量程条和状态灯对应所选地址的读回值。整数默认使用格式可表示范围，浮点数需设置两个能区分的端点。量程只影响显示和滑块。超量程时保留数字原值。手填地址或从表格换行都会清除前一地址的待写值。滑块和文本框共用草稿，核对后点「写入设备」才提交。回执保留当次单元、显示地址和按实际寄存器字解码的提交值。设备确认写入后仍标为上次读数，下一次成功读取才刷新。

另一客户端需能查看 Host 操作列表，并有该会话的元数据和内容读取权限。可写会话勾选「跟随会话读数（只读）」。只读附着时打开仪表即跟随，不能切回主动读写。两端匹配当前单元、传输、表、起始地址和寄存器字数。该模式不发起串口读写。只检查最近 256 条留存记录，按 Host 实例、会话代次和配置版本查找匹配的 TX 请求，核对已授权的父子操作、时间线、响应和事务号。缺少证据、发生缺口或已经换代时等待下一次可核验的读取。折叠寄存器面板后停止跟随。

[浏览器联测](../../e2e/browser/framing-tool.spec.ts)按一基地址 103、U32、CDAB 验证 End 键只修改草稿。一次 FC16 写入 PDU 地址 102、字 `5678 1234`，原读数 1 保留至下一次 FC03 返回 305419896。输入寄存器没有写入控件。[组件回归](../../src/features/workbench/modbus-transaction.test.tsx)模拟另一客户端的操作与原始事件，核对读数从 75 更新至 96，拒绝错误地址、迟到结果及旧实例。

用 `pnpm test:browser e2e/browser/framing-tool.spec.ts --grep "register meters"` 验证两个独立浏览器上下文。主动端读取 FC03，受控 Host 夹具把请求、父子操作与结果文件转给只读端，分别先送原始流和先送操作列表。两端都应从 75 更新到 96，只读端不提交事务或 TX。

另用固定 Node 在隔离配置下运行 `cargo test --locked -p serial-workbench-host --lib native_node_bundled_protocol_registers_on_first_start_and_restart -- --ignored --nocapture`。真实 Host 加载随包 Modbus 插件，第二个只读用户从操作投影发现同会话的两级操作，核对原始 TX、RX 及结果文件。受控 TCP 对端只收到一次 FC03，事务号 17，读数 4660。双浏览器和真实 Host 分层验证，两个原生窗口直连同一 Host、物理设备和跨平台另验。

## 协议模板目录（PROTO-04）

[#1877](https://github.com/YanChao001/serial-workbench/pull/1877) 用 `short protocol catalog` 在 360 × 430 中英文窗口搜索 RFC 1055、选择离线条件。重置按钮与条件框垂直居中，匹配模板和打开按钮同排且完整可见。进入 SLIP 工具输入 `C0 42 C0`。从标题用 Tab 到「返回模板目录」并按 Enter，焦点回到搜索框，筛选不变。再进工具保留原文，鼠标返回后重置条件，焦点回到搜索框。无串口写入。

[#1840](https://github.com/YanChao001/serial-workbench/pull/1840) [目录折叠与定位](../../e2e/browser/framing-tool.spec.ts)在 420 像素中文深色与 1040 像素英文浅色窗口复验。搜索 `RFC 1055` 后收起、展开仍保留筛选。选词时按下打开按钮无动作，独立按住 Enter 只展开一次，焦点落在 SLIP 与 DLE 标题，首次加载后输入框和编码按钮均可见。用空格收起后从目录再打开，`DE AD BE EF` 草稿保留，全程零发送。

[#1730](https://github.com/YanChao001/serial-workbench/pull/1730) [目录回归](../../e2e/browser/framing-tool.spec.ts)离线选择 `Modbus FC03 / FC04`，预输入 `RFC 1055` 再取消。中英文均保留原模板、请求示例、缺少会话提示和禁用态，340 × 780 下能读全主站要求，按钮与禁用原因同时可见。确认后才显示 SLIP 及其示例，按 Enter 打开转义工具并聚焦标题，全程零发送。

打开「协议分帧 → 协议模板目录」。可组合搜索协议、版本或功能，例如 `RFC 1055`、`NMEA 0183`、`FC03`，再按角色和使用条件筛选。选中模板可查看能力说明和只读输入示例。点「打开工具」展开对应面板，焦点移到标题。按需选择对应格式、复制示例并粘贴，原有草稿不会被替换。

**[替换示例](https://github.com/YanChao001/serial-workbench/pull/1488)。** Modbus、AT、NMEA、DMX512、S.Bus 和 MIDI 的工具内示例可直接填入空栏。已有不同内容时，核对会被替换的具体字段，默认聚焦取消。按 Esc 后原文、解析结果或错误提示保留，焦点回到示例按钮。重复加载同一示例不清除结果。AT 还要核对命令和数字结果格式。载入与取消都不发送。

离线模板无需连接硬件。会话分析需要原始读取权限，主站事务和在线从站还需要可写会话与对应插件动作。缺少条件时可预览示例。入口可用性随当前会话更新，执行仍由目标工具和 Host 核验。

用 `pnpm exec vitest run protocol-samples` 校验示例，用 `pnpm test:ui e2e/browser/framing-tool.spec.ts -g "protocol template catalog|passive TCP trace"` 核对组合筛选、键盘导航、草稿、撤权和零发送。

## DMX512 与 S.Bus（PROTO-04）

[#1875](https://github.com/YanChao001/serial-workbench/pull/1875) 在 420 × 548 中文深色窗口运行 `HEX sample composition`。帧首选词期间按住解析或定位并取消候选，结果表、原文与光标位置不变。再次定位，DMX512 末通道选中 `FF`，S.Bus 数字通道选中 `0D`。按住示例时确认新增字节，旧结果失效，松手不覆盖。再点示例按 Esc 保留改动。解析按钮与输入框左边缘对齐，发送字节为零。

[#1599](https://github.com/YanChao001/serial-workbench/pull/1599) 在 420 像素窗口查看第 512 个数据槽，按住 Enter 定位到 `AB`。S.Bus 第 18 通道定位到标志字节 `0D`。取消示例替换保留原值和结果，超限时选中多余输入。

在目录选择协议，使用内置示例、粘贴 HEX 或导入已分好的单帧。点击通道行的字节按钮可定位原文。百分比按编码满量程计算，未做设备校准。两个模板均只读，不驱动设备。

- [DMX512](https://tsp.esta.org/tsp/documents/docs/ANSI%20E1.11%20-%202024.pdf) 由采集端根据 BREAK 和 MAB 确定边界，输入零起始码和 1–512 个数据槽。每组显示 32 个通道。核对满帧末槽、切回短帧及拒绝非零起始码。原始 HEX 无法验证线路时序。
- [经典 S.Bus](https://github.com/bolderflight/sbus/blob/main/README.md) 用支持反相的接口按 100000 8E2 采集，输入还原后的 25 字节，首尾为 `0F` 和 `00`。核对 16 路 11 位值、两路开关、丢帧和失控保护标志。拒绝保留位及不支持的尾码，不覆盖 S.Bus2 遥测。

用 `pnpm exec vitest run channel-frame protocol-samples` 和 `pnpm test:ui e2e/browser/framing-tool.spec.ts -g "DMX512|S.Bus"` 复验。线路和设备互通留到 T12 实测。

## MIDI 1.0 字节流（PROTO-04）

[#1875](https://github.com/YanChao001/serial-workbench/pull/1875) 英文浅色窗口复验[HEX 样本选词与定位](#dmx512-与-sbusproto-04)。取消候选后仍能定位到最后一条消息的完整字节区间，确认编辑才清除旧表。

[#1599](https://github.com/YanChao001/serial-workbench/pull/1599) 在窄窗同时核对范围、状态、通道、消息和数值。在消息下方整行展开 16127 字节的只读系统专用载荷，折叠后滚至第 256 条消息，按住 Enter 应定位末尾 `F8` 并保留整个输入。

在协议模板目录搜索 MIDI 1.0，打开工具后点「使用 MIDI 示例」或从当前分帧页导入样本。离线输入原始字节，不带 MIDI 文件时间增量或 USB 包头。单次最多 16384 字节、256 条消息。按[消息类型](https://midi.org/summary-of-midi-1-0-messages)查看通道、状态和数据，系统专用消息（SysEx）可展开查看载荷。

- 解析 `90 3C F8 64 3C 00 E0 00 40`，按完成顺序显示时钟、通道 1 键号 60 力度 100 的音符开启、沿用状态的音符关闭、中心弯音 0。点音符开启的范围应选中 `90 3C F8 64`。中间的 `F8` 单独显示，不算作音符数据。
- `F0 01 F8` 缺少结束字节，报告截断并清空旧表。保留状态字、意外状态或缺少通道状态时定位错误。系统公共与系统专用消息会终止[沿用状态](https://somascape.org/midi/tech/spec.html)，实时消息可穿插。
- 用 `pnpm exec vitest run midi.test.ts` 和 `pnpm test:ui e2e/browser/framing-tool.spec.ts -g "MIDI 1.0|long framing results"` 复验。仅离线解读，不自动发送，不包含硬件接口或后台动作。

## SLIP 与 DLE（PROTO-04）

[#1875](https://github.com/YanChao001/serial-workbench/pull/1875) 在 `SLIP and DLE` 中选中第二帧后输入候选字节，协议选择及解码暂不可用。按住解码并取消候选，保留第二帧输出 `C0 02`，定位仍指向 `DBDC 02 C0`。

[#1599](https://github.com/YanChao001/serial-workbench/pull/1599) [分帧回归](../../e2e/browser/framing-tool.spec.ts)覆盖导入、取消和来源暂时不可用。Esc 返回选择框，导入 `DE AD` 后聚焦编辑框。按住 Enter 定位 SLIP 第二帧 `DBDC 02 C0` 时保留原文和选区。另验 DLE 双写还原 4096 字节、坏转义、缺尾和第 65537 个字符定位。

在工作台「协议分帧 → SLIP 与 DLE 帧」输入 HEX，或在输入框为空时从当前分帧页导入样本。导入后是独立草稿。工具离线封装载荷、拆解完整帧，不需要硬件，不自动发送。单帧载荷限 4096 字节，拆帧输入限 16384 字节、64 帧。

- [SLIP](https://www.rfc-editor.org/rfc/rfc1055.html) 用 `C0` 分隔。封装 `00 C0 DB FF` 得到 `C0 00 DB DC DB DD FF C0`。拆帧允许省略前导分隔符，忽略空分隔。仅处理字节封装，不验证 IP 内容。
- DLE 采用 STX/ETX 双写变体。`10 02 41 10 10 10 03` 拆出 `41 10`。设备另附长度、校验或使用其他转义时，按对应变体处理。
- 多帧拆解后选择帧并定位原文。范围按输入字节计，从零开始，含帧尾、不含结束偏移。坏转义选中错误字节，缺尾时光标停在末端，整次结果清空。

用 `pnpm exec vitest run escaped-frame` 验证全字节往返和长度边界，用 `pnpm test:ui e2e/browser/framing-tool.spec.ts -g "SLIP and DLE|long framing results"` 复验导入、原文定位和零发送。工作台使用 SDK 参考模块，当前签名包未新增后台动作。

## NMEA 0183 报文模板（PROTO-04）

[#1874](https://github.com/YanChao001/serial-workbench/pull/1874) 用 `offline sample composition` 在 420 × 550 英文浅色窗口解析示例。选词期间按住解析并取消候选，原句、解析结果和焦点不变。按住示例时完成选词，旧结果失效，松开不载入。再次点击才提示替换，按 Esc 保留改动并回到示例按钮。发送字节为零。

[#1600](https://github.com/YanChao001/serial-workbench/pull/1600) [窄窗分帧回归](../../e2e/browser/framing-tool.spec.ts)核对经纬度和原文同屏。错误在第 2、4 行时，连续三次定位应依次选中第 2、4、2 行的错误片段。单行超过 256 字符可选中超限部分。超过 32 条或 8192 个字符时保留输入、聚焦并定位，不再显示上轮结果。

在工作台「协议分帧」中展开「NMEA 0183」，使用示例或粘贴带 XOR 校验的样本，每行一条，最多 32 条。GGA 核对定位质量、经纬度、海拔和大地水准面差。RMC 核对 UTC、日期、数据状态、航速和航向。GSA 核对十二个卫星槽位及 DOP，GSV 核对片号、卫星槽位和可选信号标识，VTG 核对真航向、磁航向和两种速度单位。空字段保持缺失，RMC 日期保留两位年。点击字段原文应选中对应行的字节区间，修改某行 XOR 后应能定位错误并继续查看其余结果。

随包动作 `swb.reference.fields.nmea` 接收 `text`，按原始行号返回字段、`invalid` 或 `unsupported`。运行 `node --test scripts/nmea.test.mjs` 核对五类报文、旧版与新版尾字段、扩展精度、无定位、错误范围和输入上限。隔离 Host 核对随包动作的会话读取权限和实际结果文件。实际接收器、真实串口数据和离线发行实装继续按 T12 验收。 [u-blox M10 接口说明第 2 章](https://content.u-blox.com/sites/default/files/documents/u-blox-M10-SPG-5.30_InterfaceDescription_UBXDOC-304424225-20395.pdf)

## AT 响应与主动上报模板（PROTO-04）

[#1874](https://github.com/YanChao001/serial-workbench/pull/1874) 在 420 × 550 中文深色窗口对待处理命令和接收记录分别执行[选词复验](#nmea-0183-报文模板proto-04)。取消候选保留分类结果。仅修改接收记录后，示例确认框只列出接收记录。未发送数据。

[#1600](https://github.com/YanChao001/serial-workbench/pull/1600) 在协议分帧粘贴多行命令、第 513 个命令字符和第 8193 个记录字符，保留原文、提示错误并清空旧报告。第 65 条记录拒绝分类，更正至 64 条后可再分析。在[会话模板](../../e2e/browser/session-templates.spec.ts)补入最终结果，核对等待、清空旧报告和重新分类。切换模板后按 Esc 或点取消，焦点回选择框，原命令、记录和结果保留。离线分析不建立连接、不发送。

在「协议分帧」展开「AT 响应」，载入示例并核对 `AT+CREG?` 回显、`+CREG: 5` 主动上报、`+CREG: 2,5` 查询响应和 `OK` 结果。可留空命令独立浏览接收记录。在 ATV0 下用数字 `2` 与 `0` 核对来电和结束结果。另核对输入提示、`+CME ERROR`、`+CMS ERROR`、`CONNECT` 后数据和原始行号。只分析一条在途命令，使用 CR、LF 或 CRLF 分行，留空不将结果归给特定命令。

收到 SMS PDU 头时按声明长度验证后续十六进制行。文本短信或损坏 PDU 的正文边界无法确定时保留后续原文，并避免把其中的 `OK` 当成终态。粘贴的发送短信样本若混有输入提示之后的正文回显，先按采集边界选取设备响应。随包动作 `swb.reference.fields.at` 接收 `text` 及可选 `command`、`format`，`format` 缺省为 `verbose`。运行 `node --test scripts/at-response.test.mjs` 验证交错结果、PDU 边界和输入上限。实际调制解调器、不同厂商的专有上报与离线发行实装继续按设备及包件验收。 [ITU-T V.250](https://www.itu.int/rec/T-REC-V.250-200307-I) · [3GPP TS 27.007](https://www.etsi.org/deliver/etsi_ts/127000_127099/127007/18.07.00_60/ts_127007v180700p.pdf) · [3GPP TS 27.005](https://www.etsi.org/deliver/etsi_ts/127000_127099/127005/18.00.00_60/ts_127005v180000p.pdf)

## 脚本帧编解码（PROTO-06）

在已授权的会话打开「工作区菜单 → 运行脚本」，选择 JS 或 TS，在空白源码中插入「帧编解码」。修改 `encode(2, -300)` 的通道和读数，或把采集的一帧作为 `Uint8Array` 传给 `decode`。核对源码后确认运行。模板只记录十六进制并返回解码字段，未调用串口收发。非空源码不能再插入整个模板，插入后可一次撤销。

默认样本为 `a5 02 d4 fe 8d`，依次为帧头、通道、16 位小端有符号读数、前四字节异或值。固定 Node 下运行 `node --test scripts/trusted-script-worker.test.mjs`，用实际模板和受管脚本 Worker 核对两种语言的字节、视图偏移、边界值以及长度、帧头、校验错误。脚本停止按[自动化验收](./automation.md)单独验证。

**使用会话帧。** 在分帧结果点「用于脚本」，回到同一会话的「运行脚本」，核对字节及事件范围，点「插入会话帧」。空稿生成通用解码函数，返回长度和原始字节。已有脚本只在光标处插入字节数组或替换选区。例如选取 `A5 01 02 00 A6` 后在空稿插入「帧编解码」，编辑器会选中 `encode(2, -300)`。点「插入会话帧」即可替换示例，确认运行后应返回通道 1、读数 2。首次撤销恢复示例，再次撤销移除模板。其他帧格式需按协议修改解码函数。

只保留当前订阅中最近一次成功扫描页明确选择的一帧（最多 4096 字节）。更换结果页、切换来源或失去订阅权限后，旧选择失效。已插入的字节是普通草稿内容，不随新数据变化。插入可撤销，不自动运行或发送。

浏览器用受控 Host 验证选帧、插入和撤销。确认执行时核对完整源码和摘要，再用实际脚本 Worker 运行固定样本，回显日志和解码值。另测 JS/TS 输入和最大帧输出，`scripts/trusted-script-worker.test.mjs` 使用仓库的 `tsconfig.node.json`，对生成的 TS 模板和会话帧脚本按公开 SDK 的 `TrustedScriptApi` 严格检查。

**原生联测。** 完整桌面 CI 自动运行。在独立前台环境可用 `pnpm test:e2e --interactive --script-codec` 单独复验。临时配置使用随包 Node，向 Virtual Echo 发送一次 `A5 01 02 00 A6`。按 5 字节分帧，核对原始 RX 和脚本面板的字节、事件范围相同。确认框摘要匹配后再运行，核对会话代次、十六进制日志、通道 1 和读数 2。全过程仅允许样本对应的一次 TX 意图和一次已接受写入。结果见 `artifacts/e2e/script-codec-*`。[同一候选的四目标桌面作业](https://github.com/YanChao001/serial-workbench/actions/runs/49956156929)（`63dbbb0b`）均已通过 `script-codec.spec.mjs`。该轮前端格式和浏览器标签栏用例失败，不能据此判定整轮 CI 通过。PROTO-18 按并行比对需求和预算条件暂缓。

**Lua 和 Python 离线编解码。** 从根目录运行 `pnpm plugin-sdk:fixture`，从 `.cache/plugin-sdk/examples/` 安装 `reference-lua-codec/lua-codec.zip` 和 `reference-python-codec/python-codec.zip`。核对包来源、版本与摘要，确认执行信任后启用。使用有 `content.read` 的 Host 目标，按[命令行提交与查询](../development.md#查询提交与重试)分别调用 `swb.market.lua-codec.convert` 和 `swb.market.python-codec.convert`。参数 `{"direction":"encode","bytesBase64":"AP+A"}` 应返回 `{"status":"ok","bytesBase64":"qgD/gA=="}`。以 `decode` 解码原输入应报 `scriptError`，随后解码带帧头的结果应还原 `00 FF 80`。只提交测试字节，不开串口。

**工作台选帧。** 启用任一编解码包后，在「协议分帧」扫描当前会话的接收数据。在结果行展开「Lua 编解码」或「Python 编解码」，核对 Python 面板说明使用 MicroPython。切换语言应清空旧结果。选择「解码」或「编码」。两个方向都从该行原始帧开始。默认插件将 `AA 00 FF 80` 解码为 `00 FF 80`，编码为 `AA AA 00 FF 80`。「复制 HEX」复制完整结果，不向设备发送。未登记动作时入口隐藏，超时或脚本错误可重新尝试。切换订阅、换页或修改分帧参数后需重新核对来源。

运行 `pnpm test:ui e2e/browser/lua-codec.spec.ts --workers=1`，在受控 Host 下使用实际 ZIP 的 Worker 回执，核对双向字节、复制、窄屏和零发送。两项动作同时登记时，切到另一项再切回来，结果与复制按钮都应清空，切换本身不能触发转换。运行 `pnpm exec vitest run frame-codec-model framing-tool` 核对来源淘汰、插件重启、归档错配及超长结果。原生 Host 安装联测另见下文。

[自定义源码和限制](../../packages/plugin-sdk/README.md#lua-和-python-编解码)。运行 `node --test scripts/lua-codec.test.mjs scripts/node-backend-cancellation.test.mjs` 复查全字节往返、包内容、无效脚本、取消与死循环超时。准备固定 Node 并设置 `SWB_NODE_RUNTIME_TEST_ROOT` 后运行 `cargo test --locked -p serial-workbench-host --test client_parity node_plugins::lua_codec:: -- --ignored --test-threads=1`，直接安装构建出的 ZIP。用 16,383 字节载荷加上单字节帧头，核对恰好 16 KiB 的编码输出和解码输入逐字节往返。[运行时预检](https://github.com/YanChao001/serial-workbench/actions/runs/49958629999)（`43303256`）中 Windows x64、Linux x64、Apple Silicon 和 [Intel Mac](https://github.com/YanChao001/serial-workbench/actions/runs/49958629999/job/153988160918) 均通过两个插件的 Host 安装、双向转换和错误帧恢复。新增 16 KiB 边界在 Windows Host 验证。外部语言调试及市场分发另验。

## AT 状态回放（PROTO-15）

PROTO-15 软件验收通过。候选 `212e6d3f` 的[Windows、Linux 和 Intel Mac](https://github.com/YanChao001/serial-workbench/actions/runs/50122196254)与[Apple Silicon 补验](https://github.com/YanChao001/serial-workbench/actions/runs/50125497179)均通过 Host 会话授权、分段应答定位和零额外发送。原 Apple Silicon 作业未分配到托管机。[浏览器复验](https://github.com/YanChao001/serial-workbench/pull/983)另覆盖 `NO CARRIER` 在注册查询中的歧义、`+CME ERROR` 错误及详情隐藏。

[AT 状态包](../../packages/plugin-sdk/examples/reference-at-state/)使用已有 AT 文本应答模型。安装并启用后，在工作台工具中输入当前会话已确认的 `AT+CREG?` 发送事件序号。回放只读已记录事件，无需再次查询设备。

- 让受控对端分段返回回显、注册状态和 `OK`，核对默认定位最后一步、前后切换、按行跳转和每行 RX 起止序号。未知行显示未确定，`ERROR` 显示错误，`CONNECT` 后停止解析。
- 插入另一条发送、改变配置或制造数据缺口，应拒绝错误归因。修改序号或撤权清空旧结果。核对窄窗、键盘操作和零额外发送。
- [#1604](https://github.com/YanChao001/serial-workbench/pull/1604) [无头回放](../../e2e/browser/at-state.spec.ts)未找到最近确认的 TX 时清除旧序号并禁用读取。Tab 直接进入当前行，上下键切换，Home / End 跳到首末行。深浅色均只突出当前行，错误状态保留文字。
- 运行 `node --test scripts/at-state.test.mjs` 与 `pnpm test:ui e2e/browser/at-state.spec.ts`。四目标 remote-serial 用例 `host_at_state_replays_confirmed_exchange` 核对真实 Host 安装、授权、撤权与受控收发。安装版桌面与设备互通另验。
