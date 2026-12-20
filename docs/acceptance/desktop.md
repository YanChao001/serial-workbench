# 界面与诊断验收

[专项验收目录](../acceptance.md) · [测试环境](../testing.md) · [需求账本](../feature-status.json)

[可访问性矩阵](#可访问性矩阵ux-14) · [通知与托盘](#通知与托盘ux-07) · [示例工程](#示例工程ux-09) · [已打开视图的语言切换](#已打开视图的语言切换ux-13) · [配色导入与导出](#配色导入与导出ux-03) · [签名主题](#签名主题) · [快捷键速查](#快捷键速查diag-05)

[桌面诊断包](#桌面诊断包diag-06) · [环回自检](#环回自检diag-01line-15) · [故障向导](#故障向导diag-02)

## 可访问性矩阵（UX-14）

对工作台、内置工具和市场插件分别核对下表。按 Windows、Linux、两种架构 macOS 和配对浏览器记录候选、环境、场景、结果及证据，复用对应功能的验收记录。

| 项目         | 操作与预期                                                                                        |
| ------------ | ------------------------------------------------------------------------------------------------- |
| 键盘与焦点   | 由键盘进入标签页、搜索、卡片和详情。Esc 逐层关闭，焦点返回原入口。安装、执行和发送仍需明确操作。  |
| 读屏与公告   | 用 Narrator、Orca 或 VoiceOver 核对名称、状态与错误。手动移动图表游标能读取数值，持续接收不抢读。 |
| 对比度与缩放 | 深浅主题分别核对普通文字、选中态和焦点。放大到 200% 后仍可到达主操作，窄窗能读完整错误。          |
| 中英与多窗口 | 切换语言，核对已打开插件的名称、说明和单位。切换主次窗口后焦点回到正确会话，另一窗口不重复公告。  |

**主次窗口往返。** 在标题栏、快捷操作或「设置 → 窗口与运行」选择「打开另一窗口」。首次打开次窗口，再从次窗口切回主窗口。已打开的窗口应直接复用，原页面、会话和未发送草稿保留。托盘分别提供主窗口和次窗口入口。用 `desktop-ui.spec.ts` 核对中英文键盘选择、仅调用一次、焦点返回及零发送，用 `fresh.spec.mjs` 核对往返时的窗口句柄、页面和设置同步。实际前台焦点及读屏公告仍按平台复验。

**同一会话的多窗口公告。** 用 `session-reconnect.spec.ts` 的两个受控页面复现等待重试和重新打开，切换前后台时只让可见且聚焦的窗口主动播报。后台仍可查阅重连状态、会话控制回执、图表计数和帧读数，恢复前台不抢焦点。用 `replay-layout.spec.ts` 核对隐藏和恢复后的图表读数，持续采样和滑块键盘操作沿用下述静音规则。阈值报警在开始采样前准备好状态区。用 `live-field-chart.spec.ts` 在失焦时触发报警，确认摘要可读且不主动播报。回前台后让数值恢复，原状态区应更新为恢复摘要，滑块焦点不变。声音和托盘通知独立处理。浏览器用例模拟焦点与可见性，真实双窗仍需验证实际读屏次数。

在回放字段图、XY 图和录制范围图中聚焦帧游标，按方向键、Home 和 End。滑块当前值与图下首行一致，包含帧号和读数，按图表保留单位、双轴、标定来源或缺口说明。聚焦时下方状态区暂停自动公告，移出后用图形选择或翻页，复核状态区恢复。用读屏工具另验每次移动只播报一次。

用 `receive-history.spec.ts` 的 `compact keyboard search` 场景，以英文浅色和中文深色、设备像素比 2 复验。用键盘从打开失败进入故障排查，明确重试后返回工作区菜单。查找字节时，640×360 和 420×360 下命中正文不被搜索栏遮挡，从宽窗缩回窄窗仍能看到当前匹配。Esc 回到查找按钮，移到发送区后仅明确发送一次。系统缩放和跨屏另验。

在接收区聚焦不换行文本或分组 HEX 正文，左右键横滚不暂停跟随。用 PageUp 或 Shift+空格翻看历史，追加数据后保留阅读位置。回到最新后恢复跟随。用 `receive-history.spec.ts` 的 `receive text and HEX line` 场景核对分组 HEX。

工作台的标签增删、切换和空态焦点见[视图切换](#视图切换ux-02)。用 `pnpm test:ui e2e/browser/plugins.spec.ts -g "plugin keyboard navigation" --workers=1` 检查英文浅色宽窗、中文深色窄窗的已安装列表、市场结果和详情。每个页面保留 axe 检查结果。无头检查只覆盖浏览器键盘流程及可自动检测的规则，真实读屏、系统缩放与多窗口另验。

## 跨屏窗口尺寸（UX-04）

[候选 `c149b811` 四目标原生预检](https://github.com/YanChao001/serial-workbench/actions/runs/50532374895)的四份 `fresh/window-placement-size-presets.json` 均确认紧凑档为 960 × 640，重置后位置不变。Windows x64 恢复为 1008 × 720，Linux x64（X11，2 倍缩放）为 1120 × 740，macOS Apple Silicon 为 1024 × 684，macOS Intel 为 1120 × 740。此项只覆盖各自单屏环境。

将标准窗口部分移出屏幕左侧，切到紧凑档。按目标外框和所在屏幕的缩放计算，至少有一块有效屏幕能容纳 128 × 24 逻辑像素的标题栏拖动区时保留位置，否则移回工作区。用 `window_geometry::tests` 核对缩小后消失、125% 左屏的 160 与 159 物理像素边界、混合缩放跨屏和无效屏幕。实机再验能否拖回。

拔掉副屏时，若系统暂时返回空工作区列表，保留原任务，下一轮重新读取，无需再移动或聚焦窗口。最小化、最大化或全屏时拔屏，恢复普通窗口后应先完整移回剩余工作区，后续仍允许用户将窗口部分拖出。`window_geometry::tests` 模拟两种时序，原生复验还要核对双窗各自的尺寸偏好和会话草稿。

移动或缩放监听注册失败时，尺寸预设应禁用，单次读取成功仍保留重试。重试后按当前屏幕重新计算可用档位，不改变窗口大小。离开设置页后，已注册和迟到的监听都应释放。

在「设置 → 窗口」将焦点放到「舒适」，移到可用区域更小的屏幕。从移动开始到读回新范围，预设保留布局并标为暂不可用。点击、Enter 或空格均不提交尺寸。切回同一屏幕时，仍可用的档位保留键盘焦点。另在应用预设或重置偏好尚未返回时跨屏，旧回执先于复核返回也不得提前恢复档位。移动和缩放结束后核对实际尺寸，超出新屏幕范围的预设应禁用。读取失败时所有预设禁用，重试成功后按新范围恢复。窗口位置和大小不变时，在其他应用调整屏幕可用区域，切回设置页后也应刷新预设。移回大屏后复核可用档位。刷新只读取当前窗口，不重复应用预设或重置其他窗口。

`pnpm test src/pages/settings.test.tsx` 模拟跨屏事件与延迟回执，`desktop-ui.spec.ts` 用受控窗口复核焦点、布局和零写入。原生 `fresh.spec.mjs` 在最大化后等预设可用，点击并核对选中态与系统读回值。重置后确认标准档选中、窗口位置保持，用 `fresh/window-placement-size-presets.json` 核对目标、两次尺寸与工作区。三平台异缩放、拔屏恢复、标题栏可达和清晰度另在原生多屏环境核对。

## 通知与托盘（UX-07）

**先检查系统通知。** 在桌面设置或命令面板搜索「系统通知」。进入设置、聚焦控件和后台规则命中均不申请权限。主动选择「发送测试通知」后才检查权限，必要时由系统询问。测试只使用应用名、固定文字和后台规则的系统提示音，不读会话内容，不改变后台运行、系统音量或规则设置。等待权限时测试按钮保留焦点，重复点击不再申请，新建窗口和开机启动仍可操作。离开设置页后即使系统允许，也不继续发送这次测试通知。返回后可重新测试。已提交给系统的通知不会撤回。拒绝后按提示在系统设置中允许通知，再次点击复查。应用提示已请求发送时，还需分别核对通知中心、勿扰或静音状态、实际显示和声音。无头用例只核对请求中的提示音，不能证明系统已播放。浏览器端不提供该按钮。

**返回待提醒规则。** 勾选托盘提醒并武装后关闭面板，接收工具栏应出现铃铛。按 Enter 打开当前会话中对应的待提醒规则，不增加任务。切换到其他会话或重连换代后不显示旧提醒。静音、结果已返回或关闭后台运行后核对入口消失。此标记只表示本窗口仍在等待规则结果，实际通知另验。

**回看已命中的通知。** 武装带提醒的规则 A，切到同会话中仍在等待的 B。A 在后台命中后保持选中 B。用键盘从规则任务列表选择标为「已命中」的 A，核对提示文字、RX 字节范围和托盘请求状态。关闭重开应保留选择，回看不重新武装、不再请求通知，也不提供停止 A 的操作。切回 B 仍能停止 B。回看只使用本窗口原有的任务缓存，换会话或重连换代后不显示旧结果。

**只关闭本次提醒。** 武装带托盘提醒的通知规则，关闭面板再打开。用键盘选择「关闭本次托盘提醒」，核对焦点移到任务状态，任务仍在等待。匹配后保留规则结果和原字节位置，没有托盘请求。其他任务和后台偏好保持不变。提醒请求已发出时不再提供此操作。再次武装时可重新勾选。

在桌面偏好启用关闭窗口后继续运行。打开一个接收会话，在「规则触发」用示例关键字或设置自己的 UTF-8 行匹配规则，选择通知动作并开启本次武装的托盘提醒。用独立对端或 Virtual Echo 建立对齐的 RX 行，先送入不匹配行，再从窗口关闭按钮隐藏到托盘并送入匹配行。核对规则的 Host 结果和原位置，确认通知内容是规则提示文字，系统显示一次通知并播放平台允许的铃声。从托盘恢复后核对原规则结果。保持面板打开，首次命中后不再勾选提醒，重新武装并命中。两次都应显示规则结果，只有首次请求系统通知。编辑规则后也需重新勾选。重复前台命中、关闭提醒、任务取消、超时、重载、另一窗口观察同一规则和托盘不可用的场景，核对预期投递次数与操作状态。前台命中、停用后台、托盘不可用和缺少通知权限时，分别核对跳过原因，保留命中结果。检查权限期间恢复窗口或关闭后台，返回后不再投递。

Windows、macOS 和 Linux 在独立桌面分开记录系统通知权限、启用、关闭、静音或勿扰时的实际投递与播放。Linux 记录桌面环境及通知服务。使用独立正式签名安装验证安装后的应用标识和系统通知入口。无头回归 `pnpm test:ui e2e/browser/rule-trigger.spec.ts --workers=1` 核对发起窗口的提醒请求、状态文字、焦点及挂起时的 Host 终态。系统接收、实际可见性、权限和铃声用真实桌面取证。对端可统一使用 Virtual Echo，独立硬件验收不适用于本项。

## 示例工程（UX-09）

**软件验收通过。** [受控 Host 联测](https://github.com/YanChao001/serial-workbench/pull/756)覆盖三个示例的请求、应答及录制回读。[四目标原生预检 `21a625d8`](https://github.com/YanChao001/serial-workbench/actions/runs/49778074943)通过，Windows、Linux 和两种 macOS 架构的导出收据均已复核。取消未写文件，选择器返回焦点，模拟器和 Arduino 源码与随包样本一致。真板和正式分发另验。

打开工作台「会话模板」，分别选择 Arduino 采样、AT 模组和 Modbus RTU 读寄存器，查看线路、发送格式和应答金样。保存 `swb-example-peer.mjs`，在 Host 所在机器用 `node swb-example-peer.mjs arduino`、`at` 或 `modbus` 启动对应模式。默认监听 `127.0.0.1:7411`。端口占用时，在模板中修改模拟对端端口，核对连接地址和命令第二参数同步变化。输入为空、非十进制或超出 1–65535 时隐藏命令和地址。切换示例恢复默认值。预览和导出不自动连接或发送。

启动对端后点「预填 TCP 客户端参数」，核对客户端角色、`127.0.0.1` 和端口，再点连接。此入口仅在随包 TCP 可用且没有活动 TCP 会话时显示。手动连接也可使用相同地址。确认期间切换端口或提供方时，旧操作失效。连接成功后从发送区明确发送请求。实机串口按模板和实际设备调整线路参数。

未配置 Node 的 PATH 时，将命令开头的 `node` 换成随包 Node 的完整路径。应用资源根下的相对路径见[安装布局](../contracts/runtime-distribution.md#安装布局与启动)。Linux 使用随包 Node 时将同套运行时的 `lib` 目录加入 `LD_LIBRARY_PATH`。

Arduino 和 AT 可勾选「显示含 CRLF 的原始字节（HEX）」。逐字节对照请求和预期应答，每行末尾均为 `0D 0A`。点请求或应答旁的复制按钮，得到完整 HEX 字节，文本预览下也包含 CRLF。粘贴到 HEX 发送区时关闭额外行尾。启动命令旁的复制按钮使用当前端口。端口无效时不提供命令。复制不修改草稿、不连接、不发送。切换模板会恢复默认显示。

Arduino 发送 `READ` 加 CRLF，核对 `3.250` 及 CRLF。Arduino 真板上传随包 `SwbExample.ino` 后复验同一请求。AT 发送 `AT+CREG?` 加 CRLF，在 AT 工具核对回显、注册应答及 `OK`，真模组的注册值按实际状态解释。Modbus 发送 HEX `01 03 00 00 00 02 C4 0B`，关闭额外行尾，在分帧工具选 Modbus RTU 核对模拟应答 `01 03 04 12 34 00 2A 3F 5A`、CRC 和两个寄存器。实物使用对应站号、线路和可读地址，记录原始字节及实际寄存器值。

核对预览和保存阶段无连接请求或发送，打开连接后只发确认请求。`node --test scripts/sample-projects.test.mjs` 在随机环回端口运行独立进程，覆盖分段请求、精确应答、无效请求及断开重连。`pnpm test:ui e2e/browser/session-templates.spec.ts --workers=1` 核对宽窄布局、固定示例导出及下载内容，原生桌面核对系统保存对话框，正式离线安装复验三个入口和资源。

按[固定 Node 验证入口](../testing.md#持续集成)准备运行时，执行 `cargo test --locked -p serial-workbench-host --lib native_node_example_projects -- --ignored --test-threads=1`。Windows 已通过三个示例。每个示例独立启动随包对端，Host 仅接入虚拟设备和随包插件，通过 TCP 客户端打开随机环回端口。核对发送回执的会话和代次，封存录制后回读发送意图、实际发送和按序拼接的应答，逐字节比对模板，最后关闭会话并回收对端。此项不枚举系统串口。

原生导出与[文件传输专项](../testing.md#完整候选)共用隔离窗口和系统保存框。启用 `desktop_e2e=true` 与 `file_transfer_e2e=true`，检查各平台的 `example-export-receipt.json`。取消后无文件和成功提示，保存对端和 Arduino 源码后焦点回到相应按钮，两个文件与候选源码逐字节相同。只有四目标实际通过后才登记原生导出验收。

## 已打开视图的语言切换（UX-13）

用[签名终端和图表的配对浏览器场景](./lan.md#配对浏览器)暂缓首次 iframe 文档响应。在工作台切换语言后继续加载，核对 iframe 地址及视图首次接到数据后的 `lang`。在同一个已打开视图中中英文往返，再核对图表标题或终端无障碍名称、原输入仍在，以及同一读连接确认切换后的新数据。收据的 `localeDuringLoad` 和 `localeChanges` 分别记录加载及打开后的语言。使用已签发的 0.1.2 包复跑时设置 `SWB_TEST_BROWSER_LEGACY_VIEW=1`，核对工作台切换语言后，旧视图使用打开时的语言，原读流继续交付数据。

Windows 上使用 `main@1dbb7d1b` 的同源 Host 和工作台、固定 Node 26.13.0。签名终端 0.1.3、签名参考图表 0.1.5 与两份原签名 0.1.2 归档均通过。加载期间工作台从 `zh-CN` 切换到 `en`，现行视图进入 `en`，0.1.2 保持 `zh-CN`。四组均核对原读连接继续收取并确认数据，关闭、重开和撤销信任按各自的场景核对。日志和浏览器、Host 收据在 `.cache/plugin-view-locale/rerun/`。

`pnpm test:ui e2e/browser/plugin-view.spec.ts e2e/browser/chart-view.spec.ts --workers=1` 的两项无头用例通过。终端用例运行实际 `shell.js`，收到首个快照请求后暂缓响应，切换壳语言再释放，在同一 iframe 核对插件语言和后续 Raw。另有 18 项词典和插件视图单测通过。

[四目标候选 `b7f50a74`](https://github.com/YanChao001/serial-workbench/actions/runs/49662939135) 的 Windows、Ubuntu 和两种 Mac 原生作业均通过。终端场景在已打开的 Wry 视图中往返切换中英文，核对主窗口保存的设置、壳语言和后续字节。

加载期间切换语言用 `--terminal-automated` 的首次打开场景。仅在测试构建暂缓壳脚本，按视图 ID 等到 `e2e_terminal_shell_waiting`。主窗保存中文后放行，核对同一视图的 `e2e_node_view_locale` 先为 `zh-CN`，切回英文后为 `en`，再核对原始字节摘要与关窗释放。超时或关窗应中止等待。[Ubuntu 原生作业 `0dddb7a5`](https://github.com/YanChao001/serial-workbench/actions/runs/49681702313/job/153032470006) 已通过，首个视图等待加载后依次确认中文、英文，收到 21 字节并关闭。Windows 和两种 Mac 的加载时序随下轮原生回归核对。

[编码与语言切换](../../e2e/browser/text-encoding.spec.ts)在已连接的受控会话中从英文切到中文，核对 GBK 分片 `C4 E3 BA C3` 显示为「你好」，UTF-8 草稿不变。切换本身无发送，点击发送只得到一次 `E4 BD A0 E5 A5 BD`。词典完整性与插值参数由 `src/i18n/registry.test.ts` 核对。

工作台接收历史、缺失数据诊断和录制来源共用中英文缺口原因。切换语言后核对原缺失区间与搜索焦点。裁剪历史后当前订阅保留诊断，切换订阅后清除。原始事件与录制文件保留契约中的原因代码。

## 配色导入与导出（UX-03）

在「设置 → 外观」导出 `workbench-colors.json`。文件只保留模式（跟随系统、浅色或深色）和当前强调色。预设保留名称，自定义色与可用插件主题保存 RGB 色值。插件不可用时导出当前回退的基础色。接收方无需安装插件，也不会获得插件引用、背景图片或其他偏好。

导入后先看预览。自定义色显示浅色与深色按钮的文字对比度，自动调整过的样本另列实际色值。确认应用才替换当前配色并解除插件主题选择，选择预设保留上次自定义色。取消后焦点回到导入按钮。版本 1 使用 `{"format":"serial-workbench.colors","version":1,"theme":"system","accent":"#33AADD"}`，文件上限 4 KiB。未知版本、额外字段、非法模式或颜色均不改动当前偏好。

运行 `pnpm test:ui e2e/browser/theme-colors.spec.ts e2e/browser/theme-cache.spec.ts e2e/browser/plugin-view.spec.ts --workers=1`。在 390×720 窗口核对拒绝、预览、取消、键盘应用、重载和下载内容。桌面桥接夹具另验插件色值导出、替换前提示和确认后重载。Windows 终端原生专项从外观页保存 `active-colors.json`，核对窗口归属、返回焦点、文件内容及设置修订未变。

[四目标配对验收](./lan.md#配对浏览器)在浏览器导入深色与 `#33AADD`。预览时 CLI 读回的原文档不变，按回车后共享修订恰好加一，其他设置保持原值，下载内容与输入相同。Windows 桌面同时核对深色与实际强调色，再从桌面选择玫瑰色，检查原浏览器实时跟随，控制权和虚拟会话继续按原流程验收。核对 `paired/receipt.json` 和 `native.json` 中的 `colorScheme`。

软件验收已通过。三种模式均可往返，跟随系统在重载后仍响应深浅变化。13 组预设和 4 组自定义色在两种模式下的常态与悬停共 68 种组合，主按钮文字对比度均达到 4.5∶1。参考终端在隔离 iframe 中将打开时的主题标记应用到 `data-theme` 和 `color-scheme`。

`cfdb43a0` 的[四目标配对回执](https://github.com/YanChao001/serial-workbench/actions/runs/49805247040)均记录修订从 1 到 2，导出深色与 `#33AADD`。[Windows 原生保存](https://github.com/YanChao001/serial-workbench/actions/runs/49806118333/job/153450589473)另验浅色 `lime`、焦点返回和修订不变。

## 任务线程与堆采样（SEC-09）

运行带工作线程的 Node 任务，在任务详情中核对进度、当前线程数和峰值。收到内存样本后，核对最近一次 V8 堆用量、参与采样的线程数和采样时间。堆用量只覆盖该次采到的工作线程，不能据此推算整个进程的 RSS。

- 首次采样前显示「暂无样本」。取消后以 Host 回执为准，当前线程数归零时仍保留最后一次采样及峰值。没有线程观测的任务不显示这些字段。
- 活动列表只有摘要时，须匹配同一 Host、任务 ID 和修订号的完整任务才能显示采样。切换目标或修订变化后不沿用旧样本。
- [Host 观测用例](../../crates/host/src/node_actions/task_worker_tests/observation_tests.rs)核对进度合并、取消、内存和并行采集。界面回归用 `pnpm test src/features/workbench/workbench-dialog.test.tsx` 和 `pnpm test:ui e2e/browser/workbench-tool-layout.spec.ts -g "task details" --workers=1`。界面用例只验证回执展示。

准备好 `SWB_NODE_RUNTIME_TEST_ROOT` 后运行 `node scripts/test-worker-isolation.mjs`。七个原生 Host 用例只使用 Virtual Echo，串行核对取消、线程故障、进度与内存、V8 超限、Raw 读取上限、主进程退出和解析器无响应。超限用例要求收到真正的 V8 内存错误、线程退出、任务中断，再同时占用八个名额并拒绝第九个。超限前、中断后、满额和释放后分别通过虚拟会话收发，停止录制后逐字节核对 RX 和来源连续性。[四目标原生专项](https://github.com/YanChao001/serial-workbench/actions/runs/49991998631)在 `2e702c2e` 各通过六个用例，超限场景的 73 字节 RX 均与录制一致。

[四目标隔离专项](https://github.com/YanChao001/serial-workbench/actions/runs/49995447940)在 `a8d32cdd` 通过。Windows x64、Linux x64、macOS Intel 和 Apple Silicon 各通过 55 项 Node 测试、1 项 Rust 解码边界测试和 7 项原生隔离用例。四个目标的无响应场景均核实旧进程回收、新请求成功和旧请求未重放，五段原始 RX 与归档均为 93 字节且逐字节一致。结合任务详情的采样展示回归，SEC-09 软件验收通过。虚拟会话不替代实机及发行包验收。

无响应场景在会话解析器中阻塞主线程。核对 Rust 报告 `backendHeartbeat`，旧进程实际退出后以新进程和新代次恢复同一归档。原请求已派发，效果无法确认，重查须保持 `unknown` 且不重放。新请求应成功。分别在阻塞前、阻塞时、进程退出后、恢复后和停用插件后写入虚拟会话，停止录制后核对五段 RX 与归档一致。

解析器边界另用 `node --test scripts/reference-framing.test.mjs scripts/protocol-field-actions.test.mjs scripts/node-backend-cancellation.test.mjs` 验证。

- 单帧上限 4,096 字节，跨页 RX 输入合计上限 64 KiB。超过一字节时拒绝，缩小范围后可重试。第 129 帧留给续页，按事件号和字节位置继续。
- JSON、YAML 字段定义超过六层时返回字段路径与位置。后台对动作和查询分别验证 126 层结果可回读、127 层拒绝，非法 Unicode 和超出控制帧预算的结果不得影响下一次正常请求。Rust 对应测试为 `handler_result_depth_matches_node_control_frame`。[四目标解析器专项](https://github.com/YanChao001/serial-workbench/actions/runs/49993561304)在 `b0aaf983` 各通过 55 项 Node 测试、1 项 Rust 解码测试和 6 项原生隔离测试，不含后来增加的无响应场景。

## 插件声明与入口（AUTO-13）

在 `e2e/browser/plugins.spec.ts` 的安装用例中，启用已信任插件后暂缓列表刷新，关闭详情并切回工作台。放行旧查询后返回插件页，核对最新卡片已启用、「管理来源」和「安装插件」可用，再撤销信任。切页只停止页面等待，不重发启用请求，也不把未确认的市场安装写成已取消。

返回插件页时让来源列表查询返回 `HOST_BUSY`。在保留的插件详情中应能看到错误和「重新加载插件列表」，管理动作仍禁用。恢复查询后按 Enter 重试，核对原详情仍在、动作恢复且没有执行插件。来源管理弹窗也应能重试。原生签名终端场景只允许在出现该提示时手动重读列表一次，仍须打开真实插件窗口。[Windows 原生预检](https://github.com/YanChao001/serial-workbench/actions/runs/50146492142)已通过签名终端和录制回读，未观察到列表重试。失败后的弹窗恢复由[浏览器注入错误](https://github.com/YanChao001/serial-workbench/pull/996)验证。

卸载遇到可重试的 `HOST_BUSY` 时，只提示一次并保留详情入口。仅在回执明确返回 `nodePackage` 的 `installationCodeStillLoaded` 时提示停用目标插件、保存工作并重启 Host 后再卸载。普通繁忙只提示稍后重试。用 `pnpm test:ui e2e/browser/plugins.spec.ts --grep uninstall` 核对两类提示。不得自动重试、停止其他插件或重启 Host。[隔离联测](./lan.md#mqtt-发布订阅net-04)

在插件详情和信任确认框展开“权限声明明细”，逐组核对 Host API 对象、权限、执行用途和外部工具。用终端核对 `session → content.read`，用烧录插件核对 `firmware-flash` 和 `esptool`。Enter 展开、空格收起后焦点留在标题。收起时仍显示确认框的能力摘要。清单表达插件请求，实际调用还要检查当前授权；受信代码以当前系统用户权限运行。

在插件详情展开“声明的扩展与入口”。按安装清单核对连接、解析器、视图、主题数量和后台、网页入口。未授权时也能查看，展开不得启动后台或打开视图。分别检查有网页视图的终端和仅后台的插件，确认零项、无网页界面、中英文及窄窗布局。声明不代表当前可用，启动仍按执行授权、来源和运行状态判断。

## 签名主题

[Linux 996ee506](https://github.com/YanChao001/serial-workbench/actions/runs/50028499664) 和 [Windows、Intel Mac、Apple Silicon 84bedbfe](https://github.com/YanChao001/serial-workbench/actions/runs/50033473058) 均通过。逐目标比对 `native-theme.json` 与 `webdriver.log`，桌面及配对浏览器使用同一归档，启停后恢复选色。首次卸载因 `installationCodeStillLoaded` 返回 `HOST_BUSY`，停用并重启隔离 Host 后，新操作卸载成功。重装未继承执行信任，重新授权后恢复选色，撤权后回退。设置修订号始终为 2。各目标独立制作测试包，归档摘要只在同一目标内比对。

按[签名运行时](./extensions.md#签名运行时与-sdk)准备固定 Node，并在独立环境运行 Host 和无头界面检查。

```sh
pnpm plugin-sdk:fixture
cargo test --locked -p serial-workbench-host --lib native_node_theme_restart_preserves_selection_and_restores_configuration -- --ignored --test-threads=1 --nocapture
cargo test --locked -p serial-workbench-host --test client_parity native_node_dynamic_theme_ -- --ignored --test-threads=1 --nocapture
pnpm test:ui e2e/browser/theme-colors.spec.ts --workers=1
```

`paired-theme` 专项另用测试包在首次配置查询时退出 Node 进程。恢复前核对旧进程已回收、主题目录为空。恢复后核对运行代次增加、原归档与配色重新出现、旧查询未重放，再显式查询并停用。全程核对保存的主题引用、基础色和设置修订号不变。证据见 `restart.log`。

Host 用例通过实际 IPC 安装测试签名包、确认执行信任、启用、停用、卸载、重装和撤权。卸载后目录清空，设置和修订号不变。重装原归档须重新确认执行并启用，才能再次列出主题。核对目录的包和主题 ID、原归档摘要、颜色及实际配置查询。另测签名正确但含未知字段或违反发布者 schema 的资源被拒绝执行确认，以及通过执行确认的未签名包不提供主题。无头界面用受控 Host 回复核对选色、保存引用和断线回退。目录读取失败时显示重试，正常空目录不报读取错误。对比基础色和主题色的渲染结果，重试或重新登记后仅恢复摘要一致的主题，自动回退与恢复均不写设置。`paired_browser_tracks_signed_theme_lifecycle` 用真实 Host 配对无头 Chromium，在设置页核对 Bench Teal 的目录、提示、主色像素与回退。停用和卸载后恢复基础色，重装后刷新页面仍须等待重新确认与启用，撤权后再次回退。结束时核对偏好与修订号不变。Linux 和 macOS 未打包的 E2E 应用从测试程序旁的 `browser-workbench` 配对，正式包另验系统资源目录。原生预检选择 `native_preflight_chart=true`，用系统文件选择器安装签名主题包，在设置页选择 Bench Teal。核对 Host 保存的包 ID、主题 ID 与归档摘要，停用和撤权后恢复基础色，重新启用后恢复所选主题，自动切换不改变共享设置与修订号。在桌面选色前从该窗口配对 Chromium，核对浏览器初始基础色和主题目录。桌面选色、停用、恢复、撤权时，浏览器不刷新页面，逐次核对目录、提示和主色像素。另从桌面卸载启用中的包，按新增操作 ID 查询终态。如果收到可重试的 `HOST_BUSY` 失败且回执明确为 `installationCodeStillLoaded`，先验证原包仍启用且两端配色不变，再停用并核对回退。回到工作台，重启隔离测试 Host，从工具栏重连并确认同一 Host 换代。回设置页重新配对，核对两端仍使用基础色，再显式卸载一次。核对成功回执的包 ID 和归档摘要，以及两端回退。沿用已信任来源重装原归档，桌面仍需确认插件信任，浏览器刷新后目录仍为空。确认并启用后两端恢复原色，再撤权。每步核对共享设置及修订号不变。`native-theme.json` 记录候选、主色和两端归档摘要，须与本次安装包一致。[四目标配对专项](https://github.com/YanChao001/serial-workbench/actions/runs/49998873649)已通过，原生窗口与浏览器共用同一包的结果单独核对。

签名工具读取单独准备的 32 字节 Ed25519 测试种子，生成桌面安装夹具。

```sh
cargo run --locked -p serial-workbench-host --example sign_reference_theme -- .cache/plugin-sdk/examples/reference-theme/main.js <测试种子文件> <新ZIP绝对路径> theme-reference local-acceptance
```

## 快捷键速查（DIAG-05）

在 F1 速查中搜索 `F1`，结果不含 F10 或 F11。输入 `Control + K`（Mac 用 `Cmd + K`）查默认快速操作，增减修饰键应改变匹配结果。用屏读核对多项数量、单项名称与键位、无结果提示。焦点移到改键按钮时应能读到当前键位。

F1 搜索框按 ↑ 或 ↓ 跳到最后或第一个可改键按钮，越过列表首尾回到搜索框。只匹配一个可改键项目时按 Enter 进入录入，取消后焦点回到对应按钮。多项、只读、组合输入和快捷键修饰键不能触发搜索框改键。

**旧快捷键与原生全选（UX-02）。** [四目标预检](https://github.com/YanChao001/serial-workbench/actions/runs/50552019815)在 `01dc8cac` 各通过 65 项 Chromium 用例。发送草稿、ANSI 终端和工具栏均用运行平台的全选组合键。旧版快捷操作与全选冲突时，草稿选区须覆盖全文，输入新字符只替换草稿，发送次数为零。macOS 使用 Command，Windows 和 Linux 使用 Ctrl。原生读屏与多窗口焦点仍按矩阵复查。

改键（UX-02）用 `pnpm test:ui e2e/browser/smoke.spec.ts e2e/browser/global-send.spec.ts --workers=1` 复验。录入候选后再按不支持的键，候选应清空，保存禁用，读屏可取得错误说明，原绑定仍生效。单按修饰键、输入法组合或长按重复不替换候选。重新录入或选择默认键位后重新检查冲突，保存前不更改注册。

在 ANSI 键盘发送模式悬停「新建视图」，分别在提示出现前后按 F1。速查搜索框聚焦时背景提示应消失且不再弹出。单按 Esc，速查应关闭，焦点回到终端，Virtual Echo 无新增字节。输入法组合或长按重复的 Esc 应保留弹窗。双 Mac [原生预检](../testing.md#原生预检)选 `macos`，查看 `ANSI shortcut Escape route`。实际投递后，`down.trusted`、`down.search`、`down.focused` 均须为真。缺少按下回执时先检查投递和 WebView 焦点；有回执但未关闭时核对 `imeCode`、`altGraph`、`tooltip` 和 `preventedAtSearch`，区分组合输入与浮层先行处理。原生输入不可用时的合成按键不算原生通过。

按 F1、从帮助菜单选择“键盘快捷键”，或在快捷操作中选择同名命令。用 `pnpm test:ui e2e/browser/smoke.spec.ts` 核对搜索焦点、按键与文本联合过滤、收发工作台的文本和 HEX 发送模式，以及 Escape 后的焦点恢复。注册命令共享按键时，速查显示冲突提示。发送快捷键仅在发送编辑区生效。

在速查中修改快速操作、设置、侧栏、全屏或上一个/下一个视图的绑定。核对冲突提示、应用新绑定、重新加载、取消与恢复默认键位。F1、Escape 和会话发送键沿用固定作用域。

将快速操作改为 Ctrl+Shift+Y，全屏改为 Ctrl+Shift+F7。标题栏悬浮提示、菜单和实际操作应使用新键位。核对两个按钮的 `aria-keyshortcuts`，主修饰键在 Mac 为 `Meta`，其他平台为 `Control`。仅在全屏时追加 `Escape`，退出后恢复单一组合键。

在会话标签和数据区用 Shift+F10 或菜单键打开上下文菜单。长按只打开一次，Ctrl+Shift+F10 不应误开菜单。普通改键和全局发送都要提示 Shift+F10 已占用。全局发送和输入框内可用的命令（如快捷操作、全屏）改键时，核对 Ctrl+A/C/V/X/Z/Y、Ctrl+Shift+Z/V 都提示文本编辑冲突。Ctrl+Enter 保留给发送编辑器。macOS 用 Command。冲突时不能保存，原绑定不变。旧配置若占用编辑键，发送草稿中仍可正常编辑，普通按钮上原命令仍可执行，ANSI 键盘输入不得因此向设备透传原保留键。系统门户自行重绑的结果另行实测。

在 `global-send.spec.ts` 延迟全局发送的改键回执，按 Esc 关闭速查。核对旧键仍暂停，重开速查可见等待提示，普通改键和全局改键都不可用。返回冲突后应提示失败并保留原键，不能关闭新打开的速查。离开速查后旧版本的按键无效，当前可写视图上的新按键只发送一次。另在等待期间切到设置页，返回成功后核对新键已登记，留在设置页仍不可发送。

## 视图切换（UX-02）

按 `Shift+F8` 切到上一个视图，按 `F8` 切到下一个。焦点应移到目标标签。发送草稿和其他普通输入框保留焦点，弹窗内不切换背景视图。开启 ANSI 键盘发送时，单视图也不能把绑定键发给设备。在设置页用 F1 改键，核对重载后新键占用、旧键释放，不能与另一方向或发送键冲突。

按 Ctrl+K 打开快捷操作，选择「上一个视图」或「下一个视图」。只有一个视图时隐藏两项。用三个视图置顶中间一项，从置顶标签向前切到末尾，再向后回到置顶项。核对焦点、各自的发送草稿和连接状态，切换不能触发发送、重连或关闭会话。

为「上一个视图」设置 Ctrl+Shift+1（macOS 用 ⌘ 代替 Ctrl）。在 ANSI 键盘发送区按下组合键，即使键盘报告 `!`，也应切换视图且不发送字节。再给「下一个视图」录入同一组合，应提示冲突并禁止保存。用 Shift 加逗号、句点、斜杠和主修饰键复查。当前布局产生的可绑定字符优先，组合输入和 AltGr 不触发命令。

从标签栏聚焦「新建视图」，连续按 Enter 新建八次，每次焦点都留在按钮上，最新标签滚入可见区。用 `e2e/browser/workbench.spec.ts` 的 `overflowing tab strip` 用例复验。

从发送草稿按 Ctrl+K 新建视图，焦点应落在新标签。关闭当前视图后聚焦相邻标签，关闭其他视图后聚焦保留的标签。关闭最后一个或全部视图后聚焦设备选择器。再从工作区菜单用 Enter 关闭其他或全部视图，核对同样的焦点落点。用 `pnpm test:ui e2e/browser/workbench-command-search.spec.ts e2e/browser/workspace-workflow.spec.ts --workers=1` 复验。

## 桌面诊断包（DIAG-06）

NET-08 与 SEC-05 的 Windows 无头回归使用合成 PFX、PIN 和私钥字段。修复前，脱敏和保存用例均复现凭据残留。修复后使用正式日志尾部采集、共用脱敏和原子写入，实际读取保存的 JSON，核对预览字节、公开 SHA-256 指纹和普通失败说明。PIN、PFX、私钥 Base64 与 PEM 正文均未出现。脱敏和诊断各 5 项通过。收据在 `.cache/device-tls/` 的 `tls-diagnostics-before-low-debug.log`、`tls-redaction-after.log` 和 `tls-diagnostics-after.log`。首次编译命中 Windows 页文件错误，复验对桌面和 Host 两个包设置了 `profile.test.package.*.debug=0`。

合入候选保留了主线原有的分组 HEX 与 TLS 脱敏。6 项共享脱敏和 6 项桌面诊断库测试通过，使用实际日志尾部与原子保存核对公开指纹、预览字节、分组 HEX、令牌 PIN、PFX 和私钥。候选收据包含 `redaction.log`、`diagnostics.log`、Host 契约及原生绑定检查。 [交付 PR #125](https://github.com/YanChao001/serial-workbench/pull/125)

在诊断页展开报告，核对 JSON 包的 `formatVersion`、采集时间、系统名称和架构、应用与 Tauri 版本、已提交配置修订和日志尾部。保存并逐字节比对预览。用独立 profile 的应用日志核对记录首行的配对码与凭据脱敏，以及截断半行和续行的排除。取消系统保存后可以重试，保存使用本次预览，源日志保持原样。真实对话框按桌面边界安排。

Windows 签名终端原生专项在独立 runner 的同一桌面应用中使用真实对话框保存诊断包。候选 `358265d` 已核对当前语言、格式版本、对话框归属、操作后焦点和预览字节。`diagnostics-export.json` 收据记录选择路径、长度和摘要。 [Windows 专项收据](https://github.com/YanChao001/serial-workbench/actions/runs/45180993433/artifacts/14822645595)

Windows 无头 Rust 回归复现了未加引号的分组 HEX 凭据在旧诊断导出中保留后续字节。修复后，5 项诊断和 5 项共享脱敏测试通过，核对写入字节与预览相同，凭据正文全部遮蔽，状态字段及源日志保留。7 项诊断页 Vitest 另核对预览、复制与保存的前端接线。修复前后收据为 `.cache/recorded-command-sequence/windows-diagnostics-credential-before.log` 和 `.cache/recorded-command-sequence/windows-diagnostics-credential-after.log`，前端收据为 `.cache/recorded-command-sequence/windows-diagnostics-credential-ui.log`。真实对话框继续随当前候选复验。

## 环回自检（DIAG-01／LINE-15）

**准备与接纳期间停止。** 在 Virtual Echo 单轮自检中暂缓核权。按 Tab 移到「停止」，按 Enter 后禁止重复停止。释放核权后应提示提交前已停止，Host 未收到自检请求，重新启动才提交一次。已提交但尚未返回标识时，停止后即使关闭面板，也只对同一 Host、会话代次和动作返回的活动任务请求取消。已在取消、已终结或不匹配的回执不再发取消。面板打开时按真实终态显示结果。仅关闭面板不会取消已提交的独立任务。

**连续短测（AUTO-10）。** Virtual Echo 可设 1 至 100 轮，默认一轮。每轮沿用原参数和配置版本，重新读取会话游标。每轮最多 16 帧，按帧数与单帧等待时间核对 15 秒上限。设 3 轮、每轮 4 帧、每帧 64 B，预览 768 B。只点击一次运行，核对三个独立操作、运行标识和累计 4,608 个比较位。展开累计结果，按轮查看误码、平均延迟和吞吐。汇总只计完整轮次，末轮详情单独核对。超时、不完整报告、重复操作或拒绝后不再续发。停止时核对受理中的任务也能按返回标识取消。关闭面板后不再追加轮次，已受理的独立任务仍由 Host 结算。实体串口仍需接线确认，每次只运行一轮。

**首次误码定位。** 多轮汇总显示含误码的完整轮数、首次误码轮次和该轮首个误码帧序号。导出核对 `totals.errorRounds`、`firstErrorRound`、`firstErrorSequence`，轮次和帧序号从 1 开始。各轮另存 `firstErrorSequence`。没有误码时两个位置均为 `null`。首次误码轮缺少逐帧测量时保留轮次，帧序号显示未知并导出 `null`，不使用后续轮次补位。中断轮单列，不计入汇总。

**误码停测。** Virtual Echo 多轮测试可勾选「出现误码时，完成本轮后停止」，默认关闭。用受控报告在三轮中的第二轮注入两个误码，完整计入前两轮，不等待轮间间隔或启动第三轮。导出应有 `settings.stopOnBitError=true` 和 `stopReason="bit_errors"`，没有中断轮。手动停止、报告不完整或仅最后一轮出现误码时不标为误码提前停止。改动选项不改变原结果。

**连续环回延迟（AUTO-10）。** 在完整轮中按帧统计往返延迟，界面显示有效样本数、P50、P95、P99 和首次达到最大值的轮次与帧号。导出按 `rounds[].frameLatencyNs` 的顺序核对 `totals.latency`。时钟不可比较或缺少测量时保留 `null`，零延迟参与统计。升序排列有效样本，取向上取整的百分位名次（从 1 开始）。没有有效样本时汇总为 `null`，中断轮另列。

**多轮帧统计（AUTO-10）。** 界面和 JSON 的 `frameCounts` 合计完整轮及已核验的中断轮。计划帧数等于已确认发送、发送未确认和无逐帧报告三者之和。已确认发送包含已比较和确认后未完成比较的帧。设 3 轮、每轮 4 帧，第二轮首帧应答不足时应显示已确认 5 帧、已比较 4 帧、已确认但未比较 1 帧、无逐帧报告 7 帧。无报告可能是未执行或结果无法核验，不能据此推断丢包。

**运行中导出（AUTO-10）。** Virtual Echo 多轮测试核验完首轮后，点「导出当前进度（JSON）」。快照 `loopback-snapshot-N.json` 只含点击时已核验的前 N 轮和当时可用的内存样本，`inProgress=true`、`complete=false`，不含停止原因。尚无报告的帧不计为丢包。保存时轮间倒计时和后续轮次照常进行。桌面显示已保存的截止轮次，浏览器仅提示已请求下载。取消保存不改变上次提示。结束后另存最终报告。

**导出多轮结果（AUTO-10）。** 测试结束且有完整轮或经核对的中断轮时，点「导出轮次（JSON）」保存 `loopback-series.json`。`origin` 保留启动时的 Host ID、实例代次、会话 ID、会话代次和配置修订。完整和中断报告均应与首次调用的目标及配置一致，不含端口路径。文件记录启动时的参数、计划与完成轮数、累计发送字节、误码和比较位数。逐轮核对操作 ID、运行标识、累计毫秒、平均延迟、吞吐和 Host RSS 字节数字符串。未采到的内存为 `null`。不含原始收发内容。完整序列省略 `stopReason`。提前结束时区分误码停测 `bit_errors`、手动请求停止 `user_stop`、访问失效 `access_lost`、会话或配置变化 `session_changed`、有中断报告 `round_interrupted` 和未取得可信轮次结果 `round_unverified`。停止请求不证明在途写入被取消，缺失的结果不计作丢包。

`totals` 和 `rounds` 只包含完整轮次。首轮超时也能导出，`completedRounds` 为 0。用 64 B 帧测试第二轮只收 57 B，检查 `interruptedRound` 的操作 ID、运行标识、已确认发送和已比较帧数、末帧序号及接收字节数。缺少 7 B，第三轮不得启动。超时但收到完整应答时 `missingBytes` 为 0。发送未确认、标识不符、达到时限或数据源变化时该值为 `null`，不据此推断链路丢包。无可核对报告的取消或拒绝不生成中断轮。

- 三轮完成后改动表单再导出，原参数与 768 B、4,608 位应保持不变。`complete` 表示所有计划轮次都已核验，误码另看 `totals.bitErrors`。
- 设两轮、间隔 60 秒，等待时停止。应只导出第一轮，`complete` 为 `false`，保存取消或失败不会重新发送。关闭面板或开始下一批前按需导出。
- 配对浏览器用下方联测命令实际下载文件，逐轮对照页面、Host 原始收发及运行标识。原生保存对话框随桌面另验。

**键盘停止与重启（UX-02／10／14）。** 在 Virtual Echo 设两轮、间隔 60 秒。核对轮间倒计时从 00:01:00 递减，按单调时间校正。仅轮次提示使用状态公告，计时器不逐秒播报。停止后倒计时消失。聚焦启动后按 Enter，轮间等待时焦点仍在启动，再按空格不追加任务。按 Tab 到停止，按 Enter 后焦点留在停止，空格不重复取消。按 Shift+Tab 回到启动，改短间隔后可重新运行。未确认实体短接、参数无效时仍禁止启动。

**真实 Host 三轮复验。** [候选 42e2d1c6 的实测回执](https://github.com/YanChao001/serial-workbench/actions/runs/50107159789)覆盖 Windows x64、Linux x64、macOS ARM64 和 Intel。四组浏览器与 Host 回执均核对到 3 个相同的运行标识、12 笔独立写入、768 B 原样回显和 4,608 个比较位。该候选早于报告新增的 `origin`，来源字段由无头工作台单独验证。长稳和实体线路另验。

[配对工作台四目标 CI](../../.github/workflows/paired-workbench.yml) 在候选核对后使用同源浏览器构建、随包 Node 和空系统设备目录。仅本机复验时先运行 `pnpm build:web`，设置 `SWB_NODE_RUNTIME_TEST_ROOT` 为包含已核验 `runtime/` 的目录，`SWB_TEST_LOOPBACK_OUTPUT` 为新建证据目录的绝对路径，运行 `cargo test --locked -p serial-workbench-host --test capture_api_host loopback_series_browser::paired_browser_virtual_loopback_series -- --ignored --exact`。对照 `browser-receipt.json` 和 `host-receipt.json`，检查三轮间各等待一秒、逐轮累计用时、递增的会话版本和游标、固定的配置版本、三个运行标识、12 笔完整写入和 768 B 原样回显。比较两份收据的 `lastRoundFrames`。浏览器从末轮详情读取 4 个实际写操作 ID、接收序号和收发 CRC-32，Host 从独立读取的原始收发记录按 64 B 分帧复算。两侧逐帧一致，且界面显示无重复回显。配对脚本按每轮 4 帧核对导出的帧数，并从逐帧往返时间复算有效样本数、P50、P95、P99 和首次峰值位置。另在无头夹具暂缓第二轮授权，分别停止、改配置或改变会话版本，确认无第二次提交。

**软件验收（AUTO-10）。** [四目标配对](https://github.com/YanChao001/serial-workbench/actions/runs/50537917223)用同一候选 `ac45df7a` 验证每目标 3 轮、12 笔写入、收发各 768 B 和 4,608 个比较位。逐一核对两端收据的运行标识与 `lastRoundFrames`，并从原始回显按 64 B 复算末轮 4 帧 CRC-32，均与浏览器及 Host 一致。macOS Intel 首轮下载工具链时域名解析失败，原提交单独重跑通过。

[Windows x64 受控复验](https://github.com/YanChao001/serial-workbench/pull/1098)通过 3 轮分时和 100 轮零间隔测试。百轮从 13 页原始记录核对 400 笔写入、收发各 25,600 B、153,600 个比较位和零误码，100 轮均取得 Host RSS 样本。两次末轮的 4 帧均逐帧匹配。已核对预览与汇总自动截图。百轮关闭后读队列、采集队列和活动 Worker 归零，来源缓存仍占 9,698,528 B。实体接线、原生保存和固定候选的 72 小时长稳另验。

**真实计时的分时联测（AUTO-10）。** 上述命令默认 3 轮、间隔 1 秒。可在独立测试进程设置 `SWB_TEST_LOOPBACK_ROUNDS`（3–100）和 `SWB_TEST_LOOPBACK_INTERVAL_S`（0–3600），每次使用新的输出目录。百轮复验设为 100 和 1，核对 400 笔独立写入、收发各 25,600 B、153,600 个比较位。Raw 每页最多读取 100 个事件，按下一事件序号续读。任何缺口、重复序号或不一致的字节范围都应使测试失败。

- `preview.png` 和 `summary.png` 只截取隔离浏览器中的 Virtual Echo 面板。配对 CI 默认保留短测收据和这两张截图。
- 按轮次对照 `browser-receipt.json` 的 `elapsedSeconds`、`memory`、`runTags` 和 `host-receipt.json` 的运行标识、`rawPages` 与原始回显。内存为 Host 进程 RSS 字节数，缺样保留 `null`，不补零。计时从运行开始到各轮核验结束，包含等待。
- `host-receipt.json` 的 `resources` 保存浏览器启动前、浏览器退出后、会话关闭后三次 `host.metrics`。比较 `source`、`reader`、`captureQueue` 的已用与峰值，核对 Node 采样年龄和活动 Worker 数。Host RSS 与独立 Node 进程 RSS 分列。关闭后立即采样，不要求进程工作集立即回落。
- 百轮短测验证轮次上限、收发和采样链路。72 小时验收还需要独立环境下的持续负载、进程树采样和退出检查，见[长稳证据](./host.md#长稳证据perf-08)。

**暂停轮间倒计时（AUTO-10）。** Virtual Echo 设两轮、间隔 60 秒，启动后按两次 Tab 到「暂停倒计时」。按 Enter 暂停，确认剩余时间冻结、没有准备或发送第二轮。继续后仅等待剩余时长，可再次暂停。倒计时结束时，若焦点仍在暂停按钮，转到「停止」。第二轮重新检查会话、配置与权限，累计用时含暂停时间。另测暂停后停止，只导出首轮结果。失去访问或关闭面板后不得续发。物理串口仅单轮，无此操作。

**分时环回（AUTO-10）。** 仅 Virtual Echo 多轮显示轮间等待，取 0–3600 整秒，默认 0。预览累计等待为（轮数 − 1）× 轮间等待，不含任务执行和核验时间。设两轮、间隔 60 秒，首轮结束后点停止应立即可重启，独立调用仍只有一次。改为 1 秒后重新运行，确认同一会话和配置下的版本已刷新，两轮完成后没有末尾等待。逐轮累计用时从点击运行计至该轮报告核验完成，包含等待。切换会话、关闭面板或失去访问后不再续发。

用 `pnpm exec vitest run src/features/workbench/loopback-tool.test.tsx` 在虚拟时钟下验证 100 轮、99 次一小时等待。它只验证调度和汇总边界。实际持续时长、后台计时器节流及资源趋势另验。

**连续回环内存观察（AUTO-10）。** 在上面的三轮测试中核对 Host 常驻内存的采样轮数、首末样本、变化量和峰值首次出现的轮次。导出 JSON 的 `memory` 使用实际采样轮次，`changeBytes` 为末次减首次的十进制字节串。仅一次采样时变化量为 `null`，无样本时整个 `memory` 为 `null`。展开汇总，至少完成两轮且有样本时显示趋势图。横轴按轮次等距排列，纵轴按已采样的最小值和最大值缩放。缺测处断线，不插值。聚焦游标后用左右键、Home 和 End 核对轮次、该轮报告核验完成时的累计毫秒数及 RSS 原始字节，缺样显示「未采样」。移动游标不触发采样或收发。采样来自当前 Host 实例的 `host.metrics`，表示整个 Host 进程的 RSS，不含独立 Node 进程。单轮不查询。每个完整轮次后尝试一次，前次仍在读取时跳过，缺样显示「—」。拒权后本次连续测试不再查询，收发和停止保持可用。配对浏览器回执的 `memory` 与 `runTags` 按轮对齐，缺样记为 `null`。短测峰值仅表示已采样轮次的最大值，72 小时长稳另验。

**往返时延变化（AUTO-10）。** 每轮仅对同一时间源、时序可比且相邻的完整测量帧求往返时延差的绝对值，再取平均。5、7、3 ms 对应 2 对、平均 3 ms。相等的样本可得零，缺测不能跨帧配对。无可比时间源或没有有效帧对时显示不可用。多轮 JSON 的 `roundTripVariation` 保存 `pairs` 和 `meanAbsoluteDeltaMs`，不可用时为 `null`。中断轮只用已有的完整测量。虚拟回环不代表物理线路抖动。

**短测复核（AUTO-10）。** 在报告中展开帧详情，用本轮种子、运行标识和序号核对 TX 与 RX 的 CRC-32。仅在当前订阅保留了同会话、同配置的完整发送意图、确认回执和返回字节时计入。重复回显必须逐字节匹配本轮先前已确认的帧。测试缺口、超时、切换代次和历史淘汰时应显示无法核对，不能推算丢包或改写任务终态。运行 `pnpm exec vitest run loopback-review`。长稳验收另核对[资源趋势和退出](./host.md#长稳证据perf-08)。

打开 Virtual Echo 会话，从工作区菜单进入「环回自检」。检查端口和虚拟来源、帧数、每帧字节数、种子、等待时间和发送总量。启动前核对没有测试 TX，运行后按源会话和实际任务检查每帧 TX 回执、RX 字节范围、误码位与比较位、吞吐和往返延迟。回环标记包含种子、序号和本次运行标识。吞吐使用首帧发送意图至最后一帧完整返回的 Host 单调时钟区间。误码率以通过标记核验的实际比较负载位数为分母。写入量只累计完整确认的帧，查询各帧的操作回执可见部分或未知写入。

- **软件。** 运行 `node --test scripts/loopback-test.test.mjs scripts/product-automation.test.mjs`，核对拆段、位翻转、标记错误、缺字节、超时、缺口、配置变化、部分写和取消。运行 `pnpm test:ui e2e/browser/loopback-tool.spec.ts --workers=1` 检查中英文宽窄窗、预览、接线确认与停止后的真实终态。原生签名集合中的 `native_node_bundled_tcp_opens_both_roles_and_sends_exact_bytes` 同时运行 Virtual Echo，自检四帧、256 个确认发送字节和 1,536 个比较位，并检查权限、来源和会话 revision 拒绝。
- **LINE-15。** [逐帧对照](../../scripts/loopback-test.test.mjs)按 24 字节一帧，扣除 16 字节标记，两帧各比较 64 位。只翻转第二帧 4 位，帧详情应分别为 0/64、4/64，合计 4/128，往返各 20 ms，吞吐 400 B/s。没有逐帧测量时不从汇总反推。
- **DIAG-01。** [工作台](../../e2e/browser/loopback-tool.spec.ts)确认启动前无写入，运行标识、种子和帧长跟随报告，后续编辑不改旧结果。Virtual Echo 原生作业均记录 4 帧、256 B、1,536 个比较位、0 误码，并核对延迟和吞吐。候选 `a7792a62` 覆盖 [Windows](https://github.com/YanChao001/serial-workbench/actions/runs/49577744862/job/152714612772)、[macOS ARM](https://github.com/YanChao001/serial-workbench/actions/runs/49577744862/job/152714612977) 和 [macOS Intel](https://github.com/YanChao001/serial-workbench/actions/runs/49577744862/job/152714612724)，[Ubuntu](https://github.com/YanChao001/serial-workbench/actions/runs/49560296628/job/152655054663) 使用 `5502ef12`。这些记录仅证明该用例。
- **实体 TX/RX。** 在独立设备上按端口的电平与引脚定义短接该端口 TX/RX。记下设备、线路配置、精确候选和实际接线，打开对应端口后确认接线再运行。记录同种子多帧的接收范围、误码、吞吐、往返延迟与测试期间的真实回执。移除短接后重新发起，核对超时和缺字节提示。停止测试时以任务终态和最后一笔实际写入回执确认结束。虚拟回环和无头实体端口夹具的结果各保留其来源。
- **发行。** 用精确发行候选离线安装，核对首方自动化的签名摘要、首次启动及重启后的动作登记、0.1.6 升级前驱与既有启用意图。分别保存已验的虚拟与实体结果。

## 故障向导（DIAG-02）

从工作区菜单打开「故障定位」，选择要检查的问题。也可从「运行状态」按 Enter 进入「检查缺口」，此时「检查项」应聚焦并选中「丢数据」。当前会话可读取共享日志诊断时，Tab 移到读取按钮，Shift+Tab 回到检查项。仅移动焦点不会读取日志或启动操作。[键盘路径](../../e2e/browser/m1b-observability.spec.ts) · [共享诊断与撤权](../../e2e/browser/receive-context.spec.ts)

分别验证以下四条路径。

- **连接故障**。沿用[连接故障与系统引导](./connections.md#连接故障与系统引导conn-08conn-09)的步骤，另核对应用授权不足和配置冲突的提示。
- **乱码**。从同一会话收到带 UTF-16 LE 字节顺序标记的样本，核对当前编码、候选、样本字节数及证据类型。应用候选后回到原视图核对文本，原始字节和发送量保持一致。改用只含 ASCII 的短样本时，界面应提示证据不足。
- **丢数据**。分别注入读端溢出和采集流缺口，核对两类记录计数。读端缺失 128 B、采集端缺失量未知时，返回原会话查看后续 `4F 4B 0D 0A`。核对订阅、草稿不变且零发送。结束 Raw 时核对实际错误码和运行指标。用独立对端的序号和校验对照实际链路丢包。
- **断连**。从 Host 会话断开设备，核对重连状态、尝试次数和错误码。需要重绑时从「查看设备绑定」进入本次会话的设备页，确认后再显式重开。[重号设备回归](../../e2e/browser/session-reconnect.spec.ts)核对复核与保存不自动连接，重开一次后保留草稿且零发送。Host 或会话代次变化后不能沿用原复核入口。已接纳的写入按原回执结算。

运行 `pnpm exec vitest run src/features/workbench/diagnostic-panel.test.tsx` 和 `pnpm test:ui e2e/browser/troubleshooting.spec.ts e2e/browser/connection-notice.spec.ts e2e/browser/session-reconnect.spec.ts --workers=1` 核对四类故障的软件表现。物理断连与错误设备驱动使用正式候选验收。
