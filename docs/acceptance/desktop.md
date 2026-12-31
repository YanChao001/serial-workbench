# 界面与诊断验收

[专项验收目录](../acceptance.md) · [测试环境](../testing.md) · [需求账本](../feature-status.json)

[可访问性矩阵](#可访问性矩阵ux-14) · [通知与托盘](#通知与托盘ux-07) · [示例工程](#示例工程ux-09) · [已打开视图的语言切换](#已打开视图的语言切换ux-13) · [配色导入与导出](#配色导入与导出ux-03) · [签名主题](#签名主题) · [快捷键速查](#快捷键速查diag-05)

[桌面诊断包](#桌面诊断包diag-06) · [环回自检](#环回自检diag-01line-15) · [故障向导](#故障向导diag-02)

## 可访问性矩阵（UX-14）

[#1882](https://github.com/YanChao001/serial-workbench/pull/1882) 用 [render recovery](../../e2e/browser/render-recovery.spec.ts) 在 352 × 304 窗口触发页面和应用渲染失败。两者都先聚焦标题，详情按需展开并移除示例网址中的查询参数。Tab 进入长详情，End 到末尾，无横向溢出，操作仍可见。按住 Enter 后移焦到重新加载，不会重载。

- 中文单页失败时，取消浏览器离开提示后再重试当前页，另一处登记的未保存草稿保留。
- 英文根组件失败时，界面可脱离应用服务独立显示。重新按回车才加载窗口。此时应用服务已卸载，不承诺恢复内存中的草稿。原生窗口的系统离开提示另验。

[#1849](https://github.com/YanChao001/serial-workbench/pull/1849) [TCP 角色列表](../../e2e/browser/plugin-transport.spec.ts)开启完整动效，从 1120 × 740 缩至 390 × 530。原弹窗宽高仍在过渡，字段宽度从 466 逐帧降至 328 像素，旧检查跨帧比较连续 6 次失败。移除尺寸过渡后，同一帧核对字段和列表，宽窗、窄窗和恢复宽窗后各采 11 帧，左右偏差均不超过 1 像素，宽度差小于 0.5 像素。按 Esc 或改变窗口尺寸收起列表后焦点回到角色框，下方向键可重新打开。修改后连续 6 次通过。

[#1750](https://github.com/YanChao001/serial-workbench/pull/1750) [工作区菜单与快速操作](../../e2e/browser/workbench-command-search.spec.ts)。双视图各留一份草稿。按住「关闭其他视图」滚动到「关闭所有视图」，或按住后者增高窗口让前者移到指针下。[核实实际落点](../../e2e/browser/press-choice.ts)后松手，两份草稿与视图均保留。重新点击、从按钮拖选仍可关闭指定视图。快速操作按压期间连接晚到并切换目标，松手和回车都不关闭视图。[接收区](../../e2e/browser/receive-context.spec.ts)从 HEX 滑到其他复制格式松手，剪贴板不变，明确点选 HEX 才复制原选区。

[#1749](https://github.com/YanChao001/serial-workbench/pull/1749) [工作区菜单](../../e2e/browser/workbench-tools-layout.spec.ts)。高 960 像素时下方有 896 像素，原先内容区只显示 286 像素。调整后英文 460 像素宽、中文 1024 像素宽均完整显示。高 340 像素时用 Home、End 定位可用项，滚轮可读到底部禁用项，菜单无横滚。Esc 回原入口，草稿保留且零发送。[会话页签](../../e2e/browser/session-window.spec.ts)换设备再切回后按 Shift+F10，重复 Esc 不关闭，独立按键回到原标签。没有发出跨窗请求，再次打开并确认才提交。

[#1746](https://github.com/YanChao001/serial-workbench/pull/1746) [核对发布者](../../e2e/browser/plugins.spec.ts)时按住 Esc，重新打开后重复 Esc 和 229 尾键保留指纹。独立 Esc 回到核对按钮。直接点击版本框后列表接管焦点，退出列表回到版本框，未提交插件操作。[工作区图标](../../e2e/browser/workbench-tools-layout.spec.ts)组字取消或重复 Esc 后保留输入和焦点。复验[设置搜索](../../e2e/browser/desktop-ui.spec.ts)保留查询与结果，[自定义配色](../../e2e/browser/theme-colors.spec.ts)点到搜索框后不回抢焦点、不保存草稿。

[#1743](https://github.com/YanChao001/serial-workbench/pull/1743) [下拉确认](../../e2e/browser/business-dropdowns.spec.ts)。按住回车打开数据位或行尾，方向键让焦点移到 7 或 CR。重复回车、空格、Esc 和组字边界均不提交，原值仍为 8 或无。重新按 Esc 后回到原控件，重新打开并独立确认可改值，全程零连接、零发送。复验[语言和字体](../../e2e/browser/appearance-input.spec.ts)以及[收发编码](../../e2e/browser/text-encoding.spec.ts)的选项、焦点与实际字节。

[连接专项 `c5011802`](https://github.com/YanChao001/serial-workbench/actions/runs/51007684736)在 Windows x64、Linux x64、macOS Apple Silicon 和 Intel 各通过 669 项组件、95 项连接与配对、98 项交互测试。两组浏览器测试均为零重试，覆盖组字期间的全局发送、跨窗焦点、管道参数、撤权和延期安装。核对各平台来源、日志和 21 份 `keyboard/**/axe-*.json`，含中英文窄窗的许可清单不匹配、恢复及导出。[自动检查](../../e2e/browser/accessibility.ts)启用的 WCAG 2.0、2.1 A 和 AA 规则均未检出违规。系统输入法、原生读屏、缩放和实际焦点按下表另验。

对工作台、内置工具和市场插件分别核对下表。按 Windows、Linux、两种架构 macOS 和配对浏览器记录候选、环境、场景、结果及证据，复用对应功能的验收记录。

| 项目         | 操作与预期                                                                                        |
| ------------ | ------------------------------------------------------------------------------------------------- |
| 键盘与焦点   | 由键盘进入标签页、搜索、卡片和详情。Esc 逐层关闭，焦点返回原入口。安装、执行和发送仍需明确操作。  |
| 读屏与公告   | 用 Narrator、Orca 或 VoiceOver 核对名称、状态与错误。手动移动图表游标能读取数值，持续接收不抢读。 |
| 对比度与缩放 | 深浅主题分别核对普通文字、选中态和焦点。放大到 200% 后仍可到达主操作，窄窗能读完整错误。          |
| 中英与多窗口 | 切换语言，核对已打开插件的名称、说明和单位。切换主次窗口后焦点回到正确会话，另一窗口不重复公告。  |

**放大与减动。** 用 [同名端口测试](../../e2e/browser/ble-simulator.spec.ts)核对 420×360、减少动态效果下的两个长 ID。列表应静态换行，完整显示不同的末尾。收起后应能同时辨认短端口名和来源末尾。按方向键选择不打开设备，确认打开才连接所选目标。用 [面板快捷键测试](../../e2e/browser/workbench-command-search.spec.ts)在 440×330 下输入无效正则表达式，用 F6 定位发送草稿，用 Ctrl+Shift+F 回到搜索框，再通过「快速操作」往返一次。每次定位后输入框都应完整可见。设备选择、接收和草稿的辅助功能快捷键应与当前绑定一致。改键后旧键失效，草稿仍可用原发送组合键。ANSI 模式只标记接收外框，定位不进入直发输入框。组字、键码 229 和重复 Esc 不应关闭搜索。松开后再按 Esc，焦点返回查找按钮，草稿和发送记录不变。点「恢复显示」后应能看到后续收发回执。

[Windows 虚拟桌面 `21a3628a`](https://github.com/YanChao001/serial-workbench/actions/runs/50948945471) 已核对主窗口 WebView2 的实际缩放系数 100% → 200% → 100%。在 504×360 的视口中，用系统按键 F4、Shift+F6、Ctrl+Shift+F 和 F6 定位设备、接收区、搜索框和草稿，用 WebDriver 的 Enter 和 Esc 验证展开与返回。错误可见，恢复实时显示后原会话和草稿不变，缩放用例零写入。在 `artifacts/e2e/fresh/` 查看 `zoom-workbench.json` 和两张 `zoom-*.png`。系统显示缩放、跨屏拖动和读屏另验。

**Windows 辅助功能焦点。** [候选 `b88a80fa`](https://github.com/YanChao001/serial-workbench/actions/runs/51153347221) 在 `windows-virtual` 中用系统按键 F4、Shift+F6、Ctrl+Shift+F、F6 依次定位设备、接收区、查找框和草稿。中英文各四次，WebView2 焦点与 UI Automation 名称和角色（ComboBox、Group、Edit、Edit）一致。沿父级核对控件属于主窗口。空查找按 Esc 后焦点返回查找按钮，接收保持实时。切回英文后仍为原会话和草稿，零发送意图和写入。在 `windows-virtual-desktop` 查看 `artifacts/e2e/fresh/windows-focus.json`，与同目录 `tray-restore.json` 对照进程和窗口句柄。Narrator 实听另验。

**macOS 辅助功能焦点。** [两种 Mac 同候选](https://github.com/YanChao001/serial-workbench/actions/runs/51200279565)在重开主窗口后各通过中英文十次定位。按 F4、Shift+F6、⌘⇧F、Esc、F6，依次核对设备、接收、查找框、查找按钮和草稿。[系统焦点](../../e2e/macos-focus.swift)依次为 AXComboBox、AXGroup、AXTextField、AXButton、AXTextArea，名称与页面焦点匹配。查 `macos-restore/focus.json` 和 [重开记录](#通知与托盘ux-07)，确认候选、架构、进程、窗口、会话及代次一致，草稿保留、零写入。VoiceOver 实听另验。

**Linux 辅助功能焦点。** [候选 `c0751567`](https://github.com/YanChao001/serial-workbench/actions/runs/51019473134) 在 Linux x64 实测通过。中英文各四次定位，系统依次返回组合框（`combo box`）、日志（`log`）和两个输入框（`entry`）。用 [`linux-virtual` 预检](../testing.md#原生预检)打开 Virtual Echo 并输入未发送草稿。依次按 F4、Shift+F6、Ctrl+Shift+F、F6，核对设备选择、接收、查找和草稿在 [WebView](../../e2e/specs/atspi-focus.spec.mjs) 与 [AT-SPI](../../e2e/atspi-focus.py) 中的焦点一致。切至中文再走一遍，控件名称应随语言更新，角色和顺序保持一致。会话、代次与草稿不变，Host 不出现发送意图或写入。查 `artifacts/e2e/atspi-focus/atspi-focus.json`，实际发声和听感另验。

**Orca 读屏。** [Linux x64 候选 `150f320a`](https://github.com/YanChao001/serial-workbench/actions/runs/51030367547) 在同一隔离桌面用 [Orca](../../e2e/linux-orca.sh) 核对了每次按键后生成的朗读文本。中英文均读出上述四个控件名称及草稿的发送格式。查找时启用正则，输入 `[` 后读出「表达式无效」，Esc 返回「查找字节」按钮，英文分别为 “Invalid expression” 和 “Search bytes”。切换语言后重开非空查询，先核对名称，再按退格清除旧错误，重新输入并复核新提示。收据保留 `speech`、`errors` 和 `zhErrors`。此环境下中文界面的部分系统角色仍为英文（如 combo box）。中文语音环境和实际听感另验。

**实时图表游标与双窗口。** [Linux x64 双窗口复验](https://github.com/YanChao001/serial-workbench/actions/runs/51266414948/job/158360540840)使用 [TCP 对端](../../e2e/specs/chart-samples.mjs)和 [Orca](../../e2e/specs/atspi-chart.mjs)。查 `linux-virtual-desktop` 的 `atspi-focus.json`，候选 `33ec85cf` 在以下 14 次操作中每次只读出一个帧值。

1. 依次送入 41、53、71，Tab 聚焦第 3 帧，读出 71 V。再送入 82、95，仍在原帧，接收不插播。连续三轮按 Home、右、End、左，依次核对第 1、2、5、4 帧的 41、53、95、82 V。
2. 在次窗口按 F4 聚焦设备选择框。送入 106，次窗口的 Raw 读者应收到该字节，`chart.background.utterances` 为零。Alt+Tab 回到原主窗口，核对 X11 窗口、AT-SPI 滑块焦点及保留的第 4 帧。切窗提示与手动选帧分开记录。
3. 按一次 End，读出第 6 帧 106 V。核对六个字节、原会话代次、未发送草稿和零写入。另验[字节定位和过期提示](./charts.md#实时字段图表viz-02)。

**Windows 与 macOS 系统读数。** [共用操作](../../e2e/specs/native-chart-focus.mjs)从第 3 帧开始，只在起点聚焦滑块。读取初始状态、两次追加、三轮各四次按键、切回和最后一次 End，共 17 次。次窗口 F4 后核对接收 106 前后焦点都在同一个设备选择框。重新激活主窗口，滑块仍停在第 4 帧 82 V，按 End 才到第 6 帧 106 V。原会话、代次和草稿保留，图表会话和原会话均零写入。

- [Windows x64 `796e68e3`](https://github.com/YanChao001/serial-workbench/actions/runs/51268417242) 在 `fresh/windows-focus.json` 记录 UI Automation 滑块序号和带单位的值。主窗沿用原句柄，次窗由前台窗口和进程归属确认。
- [Apple Silicon 与 Intel `33ec85cf`](https://github.com/YanChao001/serial-workbench/actions/runs/51266399901) 在 `macos-restore/focus.json` 记录 `AXValue` 和 `AXValueDescription`。同一辅助进程用窗口对象区分两个同名窗口。

这里按窗口身份激活，核对系统暴露的值。另用 Narrator 和 VoiceOver 实际键盘切窗，复验后台静默和每次手动选帧的播报次数。

[#1628](https://github.com/YanChao001/serial-workbench/pull/1628) 在 [055d2171](https://github.com/YanChao001/serial-workbench/actions/runs/52048708114) 第一次按左方向键时，帧号和文本各变更一次，Orca 处理了两次值事件，读了两遍第 4 帧的 82 V。[d0d2dde1](https://github.com/YanChao001/serial-workbench/actions/runs/52051496871) 保留原有断言并逐层记数。13 次换帧各有一批属性更新、两个排队事件、一个处理事件和一次朗读，首次 Tab 只移焦。遇到复发时对照 `domBatches`、`changes`、`queuedValueEvents`、`valueEvents` 和 `readings`。保留[滑块数值和带单位的读数](https://www.w3.org/WAI/ARIA/apg/patterns/slider/)，继续按每键一次朗读验收。仍需跨环境复核系统事件合并。

滑块和「查看接收字节」按钮暂时失去窗口焦点时应保留当前帧。若用户已移焦则不能抢回。遇到[漏读](https://github.com/YanChao001/serial-workbench/actions/runs/51259013219/job/158336372752)或[重复朗读](https://github.com/YanChao001/serial-workbench/actions/runs/51190124536/job/158106771522)，对齐 `background.returned.focusTrace`、每次操作的属性变化、系统事件和实际语音。其他系统的读屏效果另验。

**标题栏与菜单。** 按[标题栏回归](../../e2e/browser/title-navigation.spec.ts)在 721 与 720 CSS 像素之间往返。菜单关闭后焦点落在合并按钮或原分组，浏览器侧栏与页面选择器接续当前页，草稿输入不受影响。720 × 520 下三组完整可见，440 像素高时按 End 仍能滚动到「关于」。长按 Enter 或空格打开菜单不执行首项，长按 Enter 只切换一次主题。在「视图」隐藏菜单栏后可直接用键盘打开快速操作。为「打开另一窗口」改键，核对按钮提示与无障碍快捷键。实机另验组字、读屏和窗口拖动。

**快速操作。** 按[按键回归](../../e2e/browser/quick-actions-keys.spec.ts)长按 Enter 打开面板，松开后应留在搜索框。组字时方向键和回车留给输入法。筛选到无匹配和单项时，搜索框保持原位，结果区随内容收缩。只有重新按下 Enter 才执行选中的操作。核对窗口请求仅一次、焦点返回、草稿保留和零发送。在[插件回归](../../e2e/browser/plugins.spec.ts)中检查窄窗长名称末尾、同前缀插件的选中项、同名插件 ID 与打开详情不执行插件。

**窗口命令。** [窗口命令回归](../../e2e/browser/window-command-labels.spec.ts)从普通和已最大化两种窗口启动。受控桌面切换成功但不发尺寸通知时，标题栏与快速操作仍应同步显示下一步，回车还原只执行一次。浏览器全屏时快速操作只列一个退出项，F1 仍可查到 F11 和 Esc。第一次 Esc 关闭速查，第二次退出全屏，焦点和草稿保留。实机另核对系统贴靠、双击标题栏与跨屏还原。

**沉浸全屏。** 在[全屏导航回归](../../e2e/browser/immersive-focus.spec.ts)中选中草稿文字，聚焦顶部或侧边入口后按 Esc，检查草稿与选区。用 Shift+Tab 连续切换两个入口，退出后回到来处。失焦后重新进入则不沿用旧的编辑目标。唤出面板后立即移焦正文，延迟展开不能抢回焦点。在菜单内长按 Esc 只关闭菜单，再按一次才退出全屏。聚焦侧栏后按 F11 退出，721 px 保留原控件，720 px 浏览器回到页面选择器。用 `desktop-ui.spec.ts` 复核触屏、减动和菜单停留，用 `sidebar-dock.spec.ts` 检查右侧停靠。

**通知状态色。** [#1686](https://github.com/YanChao001/serial-workbench/pull/1686) 用[桌面消息](../../e2e/browser/window-actions.spec.ts)依次模拟复制诊断成功、通知权限拒绝、开窗失败。用[工作台消息](../../e2e/browser/configuration-events.spec.ts)模拟配置已确认、结果不确定和订阅中断。在中英、深浅主题下按 Alt+T 展开，三种状态文字明确、底色各异。两类通知用[同一检查](../../e2e/browser/notifications.fixture.ts)读取实际颜色，在黑白衬底上核对文字对比度至少 4.5∶1。

**多窗口偏好与跨页回执。** [#1685](https://github.com/YanChao001/serial-workbench/pull/1685) 在[中英场景](../../e2e/browser/window-actions.spec.ts)中从 `?focus=windows` 用 Tab 查看说明。隐藏菜单栏、折叠侧栏各写一次当前窗口偏好，共享设置不变。再同时请求打开另一窗口和移回主屏，回工作台输入草稿后让两项失败。提示分别点名操作，焦点和草稿不变。用 Alt+T 展开两条提示，从标题栏重试开窗，成功后只保留移回主屏的错误。确认零发送。关闭发起窗口后不再提示，见[组件回归](../../src/components/desktop-settings.test.tsx)。实际双屏移动另验。

**跨入口等待。** 用[窗口操作回归](../../e2e/browser/window-actions.spec.ts)延迟回执。先从设置或标题栏打开另一窗口，切换入口或按改绑的快捷键只调用一次，焦点保留，登录启动仍可用。长按 Enter 不连开。移回主窗口失败时只提示一次，快速操作中的唯一匹配可直接按 Enter 重试。复查窄窗英文长按钮、中英等待态和零写入。

**主次窗口往返。** 在标题栏、快捷操作或「设置 → 窗口与运行」选择「打开另一窗口」。首次打开次窗口，再从次窗口切回主窗口。已打开的窗口应直接复用，原页面、会话和未发送草稿保留。托盘分别提供主窗口和次窗口入口。[关闭确认期间](./io.md#一键与热键发送io-08)拒绝双向唤起，取消后可复用原窗口。用 `desktop-ui.spec.ts` 核对中英文键盘选择、仅调用一次、焦点返回及零发送，用 `fresh.spec.mjs` 核对往返时的窗口句柄、页面和设置同步。实际前台焦点及读屏公告仍按平台复验。

**macOS 组合输入（UX-02、UX-14）。** [候选 `793bfb61`](https://github.com/YanChao001/serial-workbench/actions/runs/51323446398) 在 macOS 26 Apple Silicon 与 macOS 15 Intel 核对重开后的草稿。按 F6 后用 ⌘→ 移至末尾，按 ⌥N 再按 A，核对[原生组字事件](../../e2e/specs/draft-composition.mjs)和 `macos-restore/focus.json` 的 `composition`。草稿从 `UNSENT ON MAC` 变为 `UNSENT ON MACã`（15 字节），一次退格恢复原文和插入点，焦点仍在原草稿，零发送。中文候选选择、取消和组字时的发送键另验。

**组字期间的快捷键（UX-02）。** [Linux 原生复验 `b88a80fa`](https://github.com/YanChao001/serial-workbench/actions/runs/51153096282) 已通过 IBus、Fcitx 拼音选词、取消和一次明确发送，Orca 的双语焦点、错误与返回提示也通过。后续查找表单的默认回车提交修复 `edaddd48` 用无头 Chromium 复验。用[工作台焦点用例](../../e2e/browser/workbench-command-search.spec.ts)分别在草稿和字节查找框开始组字。即使后续按键没有组字标记，F4、Shift+F6、Ctrl+Shift+F、F6 和 Esc 也不能切走编辑焦点或提前关闭查找。确认组字或切换输入框后再按，快捷键恢复。按住已绑定的面板键时拦住重复事件，避免浏览器接管或工作台重复切换。核对草稿不变且零发送。[ANSI 终端](./display.md#键盘映射term-04)另验开启键盘发送后的行为。

[#1633](https://github.com/YanChao001/serial-workbench/pull/1633) [文件菜单与设置搜索](../../e2e/browser/desktop-ui.spec.ts)在同一设置页重复导航时，旧菜单曾把焦点从搜索框取回。中英文分别核对方向键展开后 Esc 返回文件按钮。首次和重复执行「设置」清空检索并回页首，卸载后继续输入应进入搜索框。弹层与下拉菜单共用焦点判断。另验快捷键和[接收区焦点交接](./connections.md#rs-485-方向控制line-09)。

**工作区菜单（UX-02、SESS-01）。** 在 A 打开两个视图，等待 B 连接时用键盘聚焦「关闭其他视图」。B 连上并切换后，旧菜单应关闭，焦点回到入口，三个视图均保留。重新打开菜单并明确执行后只保留 B，两个会话都保持连接。按住 Enter 移到菜单项、新建或关闭按钮时，视图数不变。用[工作区命令测试](../../e2e/browser/workbench-command-search.spec.ts)的 `workspace menu` 场景复验。

**组字与交接（UX-02、UX-14）。** 在 `session-window.spec.ts` 模拟另一窗口接管会话。焦点到达标签后，带组字标记或键码 229 的方向键和 Delete 不应切换或关闭视图。正常长按方向键仍可切换。用 `plugin-transport.spec.ts` 的三种管道参数模拟选词，Enter 不打开，Esc 不关窗，Tab 移出再返回后可以明确提交一次。另验[原生拼音与发送草稿](./io.md#一键与热键发送io-08)和[全局热键](./io.md#桌面全局发送热键)。

**Modbus 键盘防误发（UX-02）。** 用 [framing-tool.spec.ts](../../e2e/browser/framing-tool.spec.ts) 在受控会话中按住 Enter，按 Tab 切到读取、轮询、写入、主站超时与迟到窗口、发送或从站启动控件。重复键不能新增调用。松开再按，核对 FC16 仅写一次，仪表等独立 FC03 读回后更新。主站仅提交一次事务，TCP、RTU、ASCII 从站各启动一次并能停止。

**确认与取消（UX-02）。** 用 [插件连接](../../e2e/browser/plugin-transport.spec.ts) 的 `plugin connection sends only valid JSON` 模拟连接失败。按住回车重试，按 Esc 后从取消切到丢弃。重复回车不能丢弃草稿。长按 Esc 或输入法组字时不得跳过确认。重新按一次 Esc，返回后 JSON 不变，连接请求没有增加。再次关闭并主动丢弃，焦点回到连接入口。[下载与重启确认](./release.md#更新与安装确认)也要松开回车再按。

**工作区命名（UX-02）。** 用[工作区管理场景](../../e2e/browser/workbench-tools-layout.spec.ts)分别新建和另存副本。名称输入框组字时按 Enter 和 Esc，焦点、名称和原工作区不变，目录没有写入。结束组字后重新按 Enter，只保存一次并切到新工作区，不连接设备。[组件测试](../../src/features/workbench/workspace-picker.test.tsx)另验组字标记、键码 229、长按和正常 Esc 退出。系统输入法另验。

[#1674](https://github.com/YanChao001/serial-workbench/pull/1674) 在[设置搜索](../../e2e/browser/desktop-ui.spec.ts)按中英文逐条核对 29 个索引项。含 340 × 260 大字号浏览器和 400 × 260 桌面模拟，目标上缘位于正文内，浏览器隐藏 3 个桌面专属项。在 [360 × 260 英文和 400 × 260 中文窗口](../../e2e/browser/window-presets.spec.ts)搜索窗口大小，标题和说明完整可见。按住 Enter 后 Tab 到紧凑预设，重复回车不改尺寸，Ctrl+, 返回已清空的搜索框。

[#1815](https://github.com/YanChao001/serial-workbench/pull/1815) [设置直达与语言切换](../../e2e/browser/desktop-ui.spec.ts)。大字号下在 340 × 260 浏览器和 400 × 260 桌面模拟中搜索「运行环境」，按住 Enter 后「应用信息」保持展开，环境值完整可见。Ctrl+, 回到搜索，定位「语言」后用 Tab 和 Home 或 End 切换语言，焦点回到选择器。新语言下再次搜索可看到翻译后的环境值。浏览器刷新后保留中文，桌面模拟只提交一次英文设置，无串口发送。

[#1884](https://github.com/YanChao001/serial-workbench/pull/1884) 在[设置搜索](../../e2e/browser/desktop-ui.spec.ts)查 `a`，按 ↑ 到末项。中英文大字号下从 1050 × 700 缩至 360 × 320，末项和焦点框完整可见，Esc 清词回焦，重新打开后从首项显示，再次定位和缩窗仍生效。宽窗与输入框两侧对齐，窄窗说明可向侧边展开，不越出窗口。

**设置搜索定位（UX-01、UX-02）。** 在[设置页](../../e2e/browser/desktop-ui.spec.ts)按[注册表](../../src/commands/settings-search.ts)逐项搜索中英文标题，确认首项匹配，回车后目标获得焦点且可见。浏览器不列桌面专用入口。输入 `font`，用 ↑ ↓ 在搜索框、字体、字号和终端排版间移动。越过边界回到输入框且保留原词，Esc 清空并返回。空结果时按住 Enter，再输入匹配词。重复回车不能跳转，松开后重新按下才定位首项。对照[快捷键搜索](../../e2e/browser/smoke.spec.ts)复验多项匹配不改键、唯一可编辑项可直达。

[#1729](https://github.com/YanChao001/serial-workbench/pull/1729) [设置搜索](../../e2e/browser/desktop-ui.spec.ts)在 360 × 520 中英文窗口查 `a`，↑ 到末项、↓ 回到输入框，改查 `e`。原先仍显示「多窗口」，Enter 却定位「诊断与恢复」。现在首项可见，回车与首项一致。拼音候选与取消保留列表位置，提交中文后才筛选。按住 Esc 清词再输入 `font`，重复键不能清掉新词。

**设置搜索选词（UX-02）。** 在[设置搜索](../../e2e/browser/desktop-ui.spec.ts)输入有匹配结果的词。模拟组字开始，用浏览器键盘依次按 ↓、Enter、Esc，搜索词、焦点和结果列表应保留。结束组字后再按 Esc 应正常关闭列表。用[组件测试](../../src/components/settings-search.test.tsx)补验标有 `isComposing` 和键码 229 的 Esc，以及普通回车选中结果。实际输入法候选另验。

**设置保存失败。** 用 `update-notes.spec.ts` 的 `unsaved startup` 模拟写入失败。全局通知只播报一次，设置页不重复公告。通知消失后聚焦「重试」仍能读到失败原因。按住 Enter 重试，等待时焦点保留，再次失败后长按不得触发新请求。松开再按，保存成功后焦点交给设置搜索。等待期间主动移开焦点则不抢回。实际语音在平台读屏矩阵复验。

**更新与重启（UX-02、SEC-04）。** [受控更新](../../e2e/browser/update-notes.spec.ts)在 999 / 1000 字节时显示 99%，无总量时显示接收量。安装完成后核对重启弹窗中的目标版本和未保存工作提示。延迟重启回执，Esc 不应让请求看起来已取消。失败在弹窗内提示，保留重试焦点。再按一次只请求重启，不会重复检查、下载或安装。原生接纳请求后其他窗口仍可取消。

**启动恢复（UX-02、DIAG-06）。** [受控恢复页](../../e2e/browser/update-notes.spec.ts)首次确认失败后，焦点应留在原操作。按住 Enter 从打开移到确认、从失败到重试、从重试到重启，都不能代替下一次按键。等待时显示准备进度，不接受重复确认。成功只表示已安排，另按一次才请求重启。[页面单测](../../src/pages/recovery.test.tsx)覆盖另一窗口已安排后的状态核对、读回失败保留错误、离开后报告不写剪贴板。[#1797](https://github.com/YanChao001/serial-workbench/pull/1797) 补验关窗后重试失败，重开仍显示原件信息并允许再次安排。

- 运行 `pnpm test:ui e2e/browser/update-notes.spec.ts -g "startup recovery"`。延迟重试回执，在启动恢复和诊断页之间双向切换。两页共享等待状态，成功后返回不再弹出旧确认，不自动聚焦或执行重启。
- 在无头浏览器关闭请求窗口，由模拟对端完成安排。重开时核对原件归档提示、可用按钮和零自动重启。原生复验需在独立桌面用临时配置区分隐藏到托盘与实际退出，核对安排阶段原件不变，下次启动按实际结果归档或恢复。见[客户端恢复实现与测试](../../src-tauri/src/recovery.rs)。

**重试与重置（UX-02）。** 用[新版存档用例](../../e2e/browser/update-notes.spec.ts)让第一次写入失败，重试时返回未来格式。焦点仍在重试按钮时交给说明按钮，按住 Enter 不展开，重新按下可查阅，Esc 关闭后归还焦点。两次请求后不再写入，也不触发后台更新检查。360 像素宽时，通知消失后重置按钮旁仍说明需升级应用。[设置页测试](../../src/pages/settings.test.tsx)核对已知存储故障和未来格式均不调用窗口重置、不写偏好，普通故障解除后恢复入口。若窗口已重置才遇到新的写入错误，显示实际尺寸并允许取消。

**终端搜索与图表计数。** [ANSI 搜索](../../e2e/browser/ansi-interactions.spec.ts)在两个页面输入不同草稿，查询相同内容。两次送入相同的新行，中间交换模拟焦点。两个页面都应提示屏幕已变化，仅前台使用 `polite`。Esc 返回搜索入口，草稿不变、发送零字节。

[参考图表](../../e2e/browser/chart-view.spec.ts)用新版源码在隔离视图中逐页接收。计数可读但不主动播报。让数据出现缺口，聚焦图表时只公告过期提示。焦点移回外层后继续接收并切换中文，计数和提示均更新且保持静默。返回图表再检查公告属性。绘制失败时停止提示仍可读。随包 0.1.3 保持原样。上述检查覆盖页面状态，系统实听和升级后的签名包另验。

**同一会话的多窗口公告。** 用 `session-reconnect.spec.ts` 的两个受控页面复现等待重试和重新打开，切换前后台时只让可见且聚焦的窗口主动播报。后台仍可查阅重连状态、会话控制回执、图表计数和帧读数，恢复前台不抢焦点。用 `replay-layout.spec.ts` 核对隐藏和恢复后的图表读数，持续采样和滑块键盘操作沿用下述静音规则。阈值报警在开始采样前准备好状态区。用 `live-field-chart.spec.ts` 在失焦时触发报警，确认摘要可读且不主动播报。回前台后让数值恢复，原状态区应更新为恢复摘要，滑块焦点不变。声音和托盘通知独立处理。浏览器用例模拟焦点与可见性，真实双窗仍需验证实际读屏次数。

在回放字段图、XY 图和录制范围图中聚焦帧游标，按方向键、Home 和 End。滑块当前值与图下首行一致，包含帧号和读数，按图表保留单位、双轴、标定来源或缺口说明。聚焦时下方状态区暂停自动公告，移出后用图形选择或翻页，复核状态区恢复。用读屏工具另验每次移动只播报一次。

用 `receive-history.spec.ts` 的 `compact keyboard search` 场景，以英文浅色和中文深色、设备像素比 2 复验。用键盘从打开失败进入故障排查，明确重试后返回工作区菜单。查找字节时，640×360 和 420×360 下命中正文不被搜索栏遮挡，从宽窗缩回窄窗仍能看到当前匹配。Esc 回到查找按钮，移到发送区后仅明确发送一次。系统缩放和跨屏另验。

**接收区键盘导航。** 用 [receive-history.spec.ts](../../e2e/browser/receive-history.spec.ts) 的 `Tab skips receive payloads` 在 40 条并排记录中按 [接收区操作](../development.md#接收与发送)逐层检查。Tab 和 Shift+Tab 往返要保留阅读位置。Home 回到第一条记录，立即按 Tab 和 Shift+Tab 仍应停在首条。用 [组件测试](../../src/features/workbench/stream-view.test.tsx) 的 `keeps Home across` 覆盖滚动事件晚于焦点返回的情况。追加数据时保持位置，End 返回最新。长按 Enter 只进入一层，菜单关闭回原正文，Esc 依次返回记录和日志。核对零写入和无障碍报告。

用 `receive text and HEX line` 核对直接聚焦正文后左右键横滚不暂停跟随，PageUp 或 Shift+空格翻看历史后追加数据不改变阅读位置。回到最新后恢复跟随。隐藏发送正文时 Tab 和 Shift+Tab 仍可访问发送回执。

工作台的标签增删、切换和空态焦点见[视图切换](#视图切换ux-02)。用 `pnpm test:ui e2e/browser/plugins.spec.ts -g "plugin keyboard navigation" --workers=1` 检查英文浅色宽窗、中文深色窄窗的已安装列表、市场结果和详情。每个页面保留 axe 检查结果。无头检查只覆盖浏览器键盘流程及可自动检测的规则，真实读屏、系统缩放与多窗口另验。

## 跨屏窗口尺寸（UX-04）

[#1621](https://github.com/YanChao001/serial-workbench/pull/1621) [设置页与语言切换](../../e2e/browser/desktop-ui.spec.ts)区分浏览器与桌面。浏览器只解释尺寸由浏览器管理。受控桌面在 880、920 像素显示两列，1120、1280 像素显示四列，拉宽侧栏后重新分列。菜单开关及切换中文保留滚动位置、内容宽度和焦点，不发起窗口调整。

**[终端与壁纸](https://github.com/YanChao001/serial-workbench/pull/1300)。** 用 `pnpm test:ui e2e/browser/ansi-interactions.spec.ts e2e/browser/bundled-wallpapers.spec.ts -g "fixed ANSI viewport|bundled wallpaper keeps"` 复验固定窗口。两种场景分别覆盖系统发出尺寸事件和仅像素比变化。

- 终端在 100% 下容纳 15 行。启用键盘，保持 CSI 尺寸上报关闭。依次模拟 125%、150%、175%、200%、100%，再往返一次 200% 和 100%。每次派发窗口 resize，末行完整可见，原文保留。两次回到 100% 均恢复 15 行，全程零写入。[Linux 终端专项](https://github.com/YanChao001/serial-workbench/actions/runs/51122897994)已复验此流程、独立回放和四项真实 PTY 场景。
- 壁纸预览在深浅主题下从 200% 切到 100%、125% 再回到 200%，不额外派发 resize。缩略图宽高按显示尺寸乘像素比向上取整。原图与选中项保持不变。窗口隐藏时暂停共用检查，恢复后按当前比例更新。

**静态电压图。** [随包 0.1.3 与 SDK 候选](https://github.com/YanChao001/serial-workbench/pull/1298)已用 [无头浏览器](../../e2e/browser/chart-view.spec.ts)在无新样本、窗口尺寸固定时模拟 100% → 125% → 200% → 100%。两版画布均随像素比重绘，最终布局和读数保持不变，隐藏或关闭后停止检查。

仅随包 0.1.3 由可信父页将视图临时收窄 1 CSS 像素，下一帧还原，触发原有尺寸监听。[配对页单测](../../src/features/plugins/browser-plugin-view.test.tsx)已验版本范围、宽度还原和撤权。真实配对页和原生跨屏复验时，检查坐标刻度、读数和短暂布局变化，确认视图没有重载。拔屏按下文另验。

[候选 `c149b811` 四目标原生预检](https://github.com/YanChao001/serial-workbench/actions/runs/50532374895)的四份 `fresh/window-placement-size-presets.json` 均确认紧凑档为 960 × 640，重置后位置不变。Windows x64 恢复为 1008 × 720，Linux x64（X11，2 倍缩放）为 1120 × 740，macOS Apple Silicon 为 1024 × 684，macOS Intel 为 1120 × 740。此项只覆盖各自单屏环境。

**Wayland 双屏。** [候选 `aa333169`](https://github.com/YanChao001/serial-workbench/actions/runs/51194197394) 使用[隔离 Sway](../../e2e/linux-displays.sh)和 Virtual Echo。把同一浮动窗口从 1440 × 960（1×）移到 2880 × 1920（2×），停用 2× 输出后检查窗口回到剩余工作区。页面保持 1120 × 740 逻辑像素，窗口客户区从 1120 × 740 变为 2240 × 1480 物理像素，最后恢复原值。会话、代次和草稿保持不变，发送意图和实际写入均为零。

复验选 [`linux-virtual`](../testing.md#原生预检)，查看 `wayland-displays/screens.json`。对照[跨屏用例](../../e2e/specs/wayland-displays.spec.mjs)的合成器窗口标识与可见区域、原生尺寸、页面像素比和显示器列表。虚拟输出验证桌面迁移和缩放，物理热插拔与清晰度另验。

**窗口快捷键。** 在[中英文桌面场景](../../e2e/browser/desktop-ui.spec.ts)中按 F1，分别给「打开另一窗口」「将主窗口移回主屏」改键。拒绝占用发送、复制或另一命令的键位。在草稿中按键，每次只请求对应窗口操作一次。长按、组字和速查弹层内不触发。移除一项后另一项仍有效，草稿保留且零发送。实际窗口位置按下项复验。

**找回主窗口。** 主窗口在副屏最大化或全屏时，分别从托盘、次窗口的快速操作和多窗口设置执行「将主窗口移回主屏」。核对主窗口退出特殊状态并在主屏工作区居中，次窗口不动。主屏较小时允许临时缩小，移回大屏后应恢复偏好尺寸。双屏下主屏工作区或缩放与显示器列表不符时，应保留请求并重新读取，避免在副屏居中后提前结束。最后一次仍不一致时回退到可用工作区。单屏或系统未指定主屏时直接按可用工作区定位。用 `window_geometry::tests` 模拟负坐标副屏与 125% 主屏，托盘路径见[托盘验收](#通知与托盘ux-07)。多屏断接另验。

[Linux 单屏预检](https://github.com/YanChao001/serial-workbench/actions/runs/51272464405)在主窗口隐藏后，从次窗口用 Ctrl+K 找回。核对 `atspi-focus/command-placement.json` 的两窗位置与尺寸、`notification.json` 的 `commandRecovery`。主窗口应居中并获得系统焦点，次窗口位置和尺寸不变，原会话和草稿保留，零写入。

将标准窗口部分移出屏幕左侧，切到紧凑档。按目标外框和所在屏幕的缩放计算，至少有一块有效屏幕能容纳 128 × 24 逻辑像素的标题栏拖动区时保留位置，否则移回工作区。用 `window_geometry::tests` 核对缩小后消失、125% 左屏的 160 与 159 物理像素边界、混合缩放跨屏和无效屏幕。实机再验能否拖回。

拔掉副屏时，若系统暂时返回空工作区列表，保留原任务，下一轮重新读取，无需再移动或聚焦窗口。最小化、最大化或全屏时拔屏，恢复普通窗口后应先完整移回剩余工作区，后续仍允许用户将窗口部分拖出。`window_geometry::tests` 模拟两种时序，原生复验还要核对双窗各自的尺寸偏好和会话草稿。

[尺寸预设与启动位置](../../e2e/browser/window-presets.spec.ts)先用设置搜索定位「窗口大小」。按住 Enter 移焦不提交，重新按下可应用预设。写入时焦点留在原按钮，按 Enter 和空格不重复提交。请求 1280 × 800、返回 1272 × 792 时只显示实际尺寸，不选中近似档位。[#1687](https://github.com/YanChao001/serial-workbench/pull/1687) 写入失败时若焦点仍在本组，只显示行内错误并聚焦「重新读取尺寸」。已移到搜索框时保留焦点，另发提醒。重新读取期间显示核对进度，成功后撤下提醒并返回尺寸区域，不再次写入。模拟换到 1000 × 700 工作区，确认标准档标明适配、不可用档可用 Tab 查看原因，Enter 和空格均不应用。跨屏后原按钮消失也回到尺寸区域。桌面版启动位置写入当前客户端，重载后保留，不移动已打开的窗口。浏览器搜索「居中」、窗口大小、登录启动、后台运行和多窗口，均应定位到对应的只读说明。按 Enter、点击或切换定位后，已有客户端偏好和共享设置均不变。

移动或缩放监听注册失败时，尺寸预设应禁用，单次读取成功仍保留重试。重试后按当前屏幕重新计算可用档位，不改变窗口大小。离开设置页后，已注册和迟到的监听都应释放。

切到工作台后将窗口移至较小屏幕，返回设置页前让上次尺寸写入完成。读回新屏范围前，按 Enter 或空格不能提交旧档位。模拟新范围 1000 × 700，确认「舒适」不可用，「紧凑」可重新选择并读回 960 × 640。另测空闲时离页，返回也要先复核。

在「设置 → 窗口」将焦点放到「舒适」，移到可用区域更小的屏幕。从移动开始到读回新范围，预设保留布局并标为暂不可用。点击、Enter 或空格均不提交尺寸。切回同一屏幕时，仍可用的档位保留键盘焦点。另在应用预设或重置偏好尚未返回时跨屏，旧回执先于复核返回也不得提前恢复档位。移动和缩放结束后核对实际尺寸，超出新屏幕范围的预设应禁用。读取失败时所有预设禁用，重试成功后按新范围恢复。窗口位置和大小不变时，在其他应用调整屏幕可用区域，切回设置页后也应刷新预设。移回大屏后复核可用档位。刷新只读取当前窗口，不重复应用预设或重置其他窗口。

`pnpm test src/pages/settings.test.tsx` 模拟跨屏事件与延迟回执，`desktop-ui.spec.ts` 用受控窗口复核焦点、布局和零写入。原生 `fresh.spec.mjs` 在最大化后等预设可用，点击并核对选中态与系统读回值。重置后确认标准档选中、窗口位置保持，用 `fresh/window-placement-size-presets.json` 核对目标、两次尺寸与工作区。三平台异缩放、拔屏恢复、标题栏可达和清晰度另在原生多屏环境核对。

## 通知与托盘（UX-07）

**实时数据停止。** [#1574](https://github.com/YanChao001/serial-workbench/pull/1574) 用[接收通知用例](../../e2e/browser/connection-notice.spec.ts)注入 `CURSOR_EXPIRED`，确认原始内容和草稿保留，提示先保存记录再重开会话。410 px 英文浅色窗口下详情箭头与提示首行对齐。中文深色窗口核对 Alt+T、Tab、重复和组字回车、Esc 回焦。打开长详情后卡片不动，详情可滚动。组件测试核对后端断开与未分类错误的不同指引，[共享端用例](../../e2e/browser/lan-access.spec.ts)核对撤权后隐藏记录、阻止写入和保留草稿。

**工作台日志。** [#1554](https://github.com/YanChao001/serial-workbench/pull/1554) 在[本机服务失联用例](../../e2e/browser/host-unavailable.spec.ts)检查启动失败与会话中断。设备选择器刷新失败只由连接状态报告一次，草稿保留。通知消失后从工作区菜单打开「日志」，按模块、级别、内容、设备或错误代码筛选。无匹配时禁用清除。中英核对 880 px 与 410 px 的布局，详情复制与显示文本一致，错误代码可查，原始异常中的敏感路径和参数不进入详情。

[日志面板测试](../../src/features/workbench/workbench-log-panel.test.tsx)核对隐去的模块、确认期间新增的记录和更新的重复计数不被删除。清除按打开确认时的条目计数，默认聚焦取消。Esc 回到清除按钮，确认后回到搜索框。复制失败可重试，旧复制完成不为更新后的内容显示成功。

**工作台通知层级。** [接收历史](../../e2e/browser/receive-history.spec.ts)用 420 × 660 暗色窗在实时缺口提示有效时打开工作区菜单和故障排查，核对前后层级、Esc 返回焦点与原提示恢复。再次打开并结束订阅，核对缺口统计、失败提示与工具窗边界。[断线前记录](../../e2e/browser/session-reconnect.spec.ts)检查实际历史窗口，[连接通知](../../e2e/browser/connection-notice.spec.ts)检查中英详情和悬停。[连续缺口](../../src/features/workbench/stream-gap-notices.test.tsx)按事件计数，同一段告警只提示一次，后续缺口不延长五秒倒计时。

**配对端外观。** [配对设置回归](../../e2e/paired-settings-access.mjs)在共享设置只读时核对语言、主题、配色、字体、圆角、动效与皮肤。标题栏和视图菜单不能切换主题，快捷操作不提供切换命令。导出配色和调整侧栏不触发共享写入。编辑终端字体时撤权，失焦仍保留输入，可复制或复原，禁止应用。重新授权后明确选择语言才提交，撤权后保留已保存语言。

**配对端重置偏好。** 用[临时 Host 和配对浏览器](../../e2e/paired-browser.mjs)的 `--settings-access` 模式运行[重置回归](../../e2e/paired-settings-access.mjs)。只读时可调整侧栏，不能重置。确认框内撤回 `settings.modify` 后，焦点移到原因，按 Enter 无写入，Esc 返回原行说明。重新授权并确认后，共享版本只增加一次，重载后侧栏恢复默认。若提交时才被拒绝，不改本地偏好，不在重试或重连时补交重置。若共享提交成功但本地版本已变化，保留新的本地编辑并提示冲突。

**启动时检查更新。** [开关与更新来源](../../e2e/browser/update-preference.spec.ts)在已配置更新的桌面版从设置直达自动检查，按住 Enter 再用 Tab 移至开关，偏好应保持关闭且零写入。松开后按 Enter 只开启一次，空格可关闭。按住 Enter 展开更新来源不应再次折叠。浏览器保留定位和桌面限制说明，不显示可切换的开关。[启动检查](../../e2e/browser/update-notes.spec.ts)用受控服务区分首次启动、保存失败和已明确开启三种情况。

**应用信息。** [中英文回归](../../e2e/browser/runtime-settings.spec.ts)在窄窗按住 Enter 展开应用信息，松开前不应再次折叠。折叠后用快捷操作或设置链接定位运行环境，应自动展开并聚焦标题。桌面读到原生版本时显示应用版本，读取失败和浏览器端只显示界面版本。浏览器工作台与预览应分别标明环境。

**网络连接。** [网络模式回归](../../e2e/browser/network-settings.spec.ts)从设置搜索直达网络连接。桌面按住 Enter 展开菜单后按 End，把焦点移到直接连接。重复的 Enter 不提交，Esc 返回选框。松开后重新选择只保存一次，鼠标可切回系统代理。浏览器以两种代理偏好分别进入，均显示由浏览器管理，不改动存档。用 Tab 打开说明并检查窄窗可读性。

**通知自检与多窗口。** [受控回归](../../e2e/browser/window-actions.spec.ts)从 `#/settings?focus=notifications` 启动，恢复上次页面后仍应聚焦系统通知。320 px 宽、中文和英文大字号下，通知和窗口按钮应完整可读。按住 Enter 只请求一次模拟授权，等待时保留焦点，通过后仅发一条测试通知，不开窗、不移动窗口、不写串口。另从设置与标题栏分别发起开窗，确认两处共享等待状态，移回主屏失败时可从快捷操作重试。

**登录启动。** [受控回归](../../e2e/browser/autostart-settings.spec.ts)模拟读取慢、读取失败和构建不支持。托盘可用时，后台运行开关仍可操作。写入只采信系统返回的当前值，失败后仅复核该项。复核失败时重试只读取，成功后键盘焦点回到开关。请求在缓存页隐藏期间完成，返回后应重新显示实际值且允许操作。此项不改动实际登录启动配置。

**关闭与退出。** 用[托盘偏好回归](../../e2e/browser/tray-preference.spec.ts)模拟托盘不可用。设置行直接说明关窗不会隐藏，已有偏好仍能关闭，关闭后焦点留在原因说明。托盘可用时用 `?focus=background` 定位，再按 Tab 查看帮助，长按 Enter 只切换一次。[#1682](https://github.com/YanChao001/serial-workbench/pull/1682) 另从可视区底部的登录启动开关按 Tab，自动滚动后说明仍可见，Esc 关提示且保留焦点，移回后手动滚动也能关闭。单窗区分关闭与退出，双窗退出和重启说明操作及影响范围，保存草稿时取消按钮不发生上下跳动，按 Esc 取消后核对原草稿、焦点及零写入。原生菜单分别显示主窗口、移回主屏、打开次窗口和退出，在隔离桌面复核隐藏与唤回。

[#1684](https://github.com/YanChao001/serial-workbench/pull/1684) 在[通知自检](../../e2e/browser/window-actions.spec.ts)让模拟系统先后两次抛错，再允许提交。按 Enter、空格、Enter 逐次重试，错误只保留一条本地化提示，成功后只显示已请求发送。焦点保持在按钮，模拟系统仅收到一条固定测试通知，设备发送和设置写入均为零。

**先检查系统通知。** 在桌面设置或命令面板搜索「系统通知」。进入设置、聚焦控件和后台规则命中均不申请权限。选择「发送测试通知」后，核对是否提交请求，再到系统通知设置核对授权。测试只使用应用名、固定文字和后台规则的系统提示音，不读会话内容，不改变后台运行、系统音量或规则设置。等待权限时测试按钮保留焦点，重复点击不再申请，新建窗口和开机启动仍可操作。离开设置页后即使系统允许，也不继续发送这次测试通知。返回后可重新测试。已提交给系统的通知不会撤回。拒绝后按提示在系统设置中允许通知，再次点击复查。应用提示已请求发送时，还需分别核对通知中心、勿扰或静音状态、实际显示和声音。配对浏览器不提供该按钮。

当前桌面通知插件 2.7.0 的权限接口固定返回已授权。系统仍可能阻止显示或发声。拒绝、延迟授权和取消用受控回执验证，原生桌面另记实际投递结果。

**提醒缺少权限时原位自检。** 回看提示未获通知权限的规则或图表报警。在面板按「发送测试通知」才检查权限，测试只用固定文字。等待授权时关闭规则面板，模拟系统随后允许，确认没有发送。重新打开并主动测试一次，核对原命中内容和 RX 范围仍在，不重新武装或重发原提醒。图表保留一个自检入口，冷却或合并事件不改变权限判断，后续提醒提交成功后收起入口，历史事件仍显示各自结果。用 `rule-trigger.spec.ts` 和 `live-field-alarm.test.tsx` 复验，实际系统弹窗和声音另验。

**点击系统通知。** 在 A 会话武装通知规则，切到 B 留下草稿。隐藏原窗口并触发 A。点击横幅，应回到原窗口的 A，核对任务 ID、提示和 RX 范围。按 Esc 后焦点回到 A 标签。切回 B，草稿不变。核对只武装一次、发送零字节、没有取消任务。

- [关闭确认期间](./io.md#一键与热键发送io-08)两个窗口的通知恢复命令都应被拒绝。另用 `rule-trigger.spec.ts` 模拟恢复冲突，焦点和草稿保留，仍可手动回看。
- 让两个任务显示相同文字，按不同顺序点击。每次都应打开对应命中。已处理、结果淘汰、窗口重建或会话换代的点击不再跳转。自检和图表提醒不定位规则。
- 在 A 请求关闭后暂缓回执，Host 仍报告在线。切回 B，点击 A 的通知应保留 B 的焦点和草稿，关闭完成后不补跳、不重连、零发送。用 `session-window.spec.ts` 同时复核该会话不接受跨窗定位，「在另一窗口打开」暂不可用。
- 用 `rule-trigger.spec.ts` 暂缓窗口聚焦。B 原本正在输入或已有弹窗时应留在原处。在 B 打开「发送前预处理」并载入 JSON 示例，让焦点停在按钮上。点击 A 的系统提醒只唤起窗口，B 的按钮焦点、步骤定义和草稿应保持不变，零发送。按 Esc 关闭面板后可手动回看 A 的任务。再分别在等待期间编辑 B 的草稿后移焦、用方向键或鼠标切到 A 再回 B。恢复窗口后应留在 B，保留最新草稿，不弹出 A 的规则面板。手动回看仍能定位原任务和 RX 范围。聚焦失败时提示手动回看。A 换代后到达的聚焦回执不得打开旧结果。重复点击不能再次唤起窗口。平台没有回传点击时，按[多会话规则提醒](../development.md#多会话规则提醒)手动回看。
- 分开记录屏幕横幅和通知中心。Windows 先点仍在屏幕上的横幅，Linux 记录桌面通知服务是否支持动作，macOS 核对回传的默认点击。无头浏览器从收到点击后开始验证。

**Linux 通知服务。** [候选 `5993ac8e`](https://github.com/YanChao001/serial-workbench/actions/runs/51015334976) 已通过 Linux x64 [`rule-sqlite` 专项](../testing.md#持续集成)。复验查 `artifacts/runtime-preflight/rule-sqlite/linux-notification.log`。用私有 D-Bus 会话和无窗口测试运行时调用[桌面通知构造与点击解析](../../src-tauri/src/desktop.rs)。[受控通知服务](../../src-tauri/src/desktop/linux_notification.rs)应收到三条同文案通知，均带默认动作和 `message-new-instant` 音效名。按相反顺序点击两条规则通知，应返回对应窗口、实例和请求 ID。未知编号、关闭后的点击和无规则标识的提醒不得定位任务。此项不检查实际显示、发声或窗口恢复。

**Windows 报警回看。** `windows-virtual` 另起测试进程。[用例](../../e2e/specs/windows-notification.spec.mjs)只点击系统横幅中同时匹配测试版标题和本次唯一正文的目标。查 `windows-virtual-desktop` 的 `windows-notification/notification.json`，按候选提交核对 `path`。

- `toast` 表示点击横幅后原窗口自动定位到规则，Esc 返回所属标签。点击后未跳转即失败。
- `manual` 表示未观察到可安全点击的横幅。此时从托盘唤回，选择有命中标记的会话，手动查看最近一次命中。单独记录横幅待验。系统设置为 `unavailable` 只表示未读到状态。

两条路径都核对原进程和窗口、任务、通知正文、RX 范围 `[5, 11)`、原会话和草稿。两会话均不得有发送意图或写入。[候选 `98a6840f`](https://github.com/YanChao001/serial-workbench/actions/runs/51342840864) 在 Windows 通过手动回看，接收 11 字节，系统设置不可读，未观察到横幅。[Linux `74e6e1ff`](https://github.com/YanChao001/serial-workbench/actions/runs/51349417964) 复验下述私有通知服务的激活和回跳。

**Windows 原生窗口。** [候选 `1c942b13`](https://github.com/YanChao001/serial-workbench/actions/runs/51233814188) 在托管桌面用 Virtual Echo 保留一份未发送草稿。启用后台运行，两次关窗隐藏，分别通过再次启动应用和点击通知区域的测试版图标唤回主窗口。[测试助手](../../e2e/windows-terminal-picker.cs)按测试版产品名定位图标，鼠标移入后复核图标唯一且命中。同名或移位时重新定位。单击一次，核对 `native.log` 新增 `Windows main-tray left up`。[工作台用例](../../e2e/specs/workbench.mjs)核对原进程和前台窗口句柄、页面焦点、唯一窗口、原标签、会话 ID 和代次、草稿，以及零发送意图和写入。

[Windows 托盘菜单复验 `637a00ec`](https://github.com/YanChao001/serial-workbench/actions/runs/51285019341)在单屏工作区先将窗口移至左上方。左键唤回保持原位。再次隐藏，右键选择「将主窗口移回主屏」。工作区为 1024 × 728，外框由 (30, 30) 移至 (64, 60)，尺寸保持 896 × 608。再次启动、左键和菜单唤回均回到原窗口，焦点、会话和草稿符合预期，写入均为零。图标直接可见，未验折叠区。复验查 `windows-virtual-desktop` 的 `fresh/tray-restore.json`，核对三次唤回的进程、窗口句柄、零写入以及主窗口移动前后的外框。多屏断接、通知横幅及点击跳转另验。

**macOS 重开、菜单栏和 Dock 恢复。** 复验选 `macos-virtual`，核对两份 `build.json` 的 `virtualOnly=true`。[用例](../../e2e/specs/macos-restore.spec.mjs)启用后台运行，保留 Virtual Echo 草稿。

1. 主窗可见和关窗隐藏后分别发送[系统重开事件](../../e2e/macos-reopen.swift)。打开次窗、隐藏主窗后再重开，次窗保持焦点，主窗仍隐藏。`native.log` 中的 `Reopen visible` 依次为 `true`、`false`、`true`。
2. 两窗均隐藏后，[助手](../../e2e/macos-focus.swift)核对菜单栏图标位置、命中项与测试进程，再发送鼠标左键按下和抬起。日志出现 `macOS main-tray left up`，原主窗恢复焦点，次窗保持隐藏。对照 `restore.json` 与 `menu.json`，窗口无新增，会话和代次不变、草稿保留、零发送意图和写入。
3. 主次窗口再次隐藏后，核对系统 Dock、运行中图标指向的可执行文件、唯一测试进程和鼠标命中项。无法确认归属时终止检查。点击一次 Dock 图标，检查从本次点击前开始的新日志中出现 `macOS Reopen visible=false`。主窗恢复焦点，次窗保持隐藏。对照 `dock.json`、`menu.json` 和 `restore.json`，确认应用进程与 Dock 进程不同，窗口、会话、代次和草稿不变，发送意图和写入为零。

[Apple Silicon](https://github.com/YanChao001/serial-workbench/actions/runs/51221258448/job/158219857128) 和 [Intel](https://github.com/YanChao001/serial-workbench/actions/runs/51221258448/job/158211622970) 在同一候选 `4bc6646d` 通过以上三步和双语焦点检查。测试使用未打包的虚拟设备应用，安装版和系统通知另验。

**Linux 原生窗口。** [候选 `0d7cdf35`](https://github.com/YanChao001/serial-workbench/actions/runs/51172384332) 在隔离 X11 单屏运行[双会话测试](../../e2e/specs/notification-return.mjs)。TCP 对端送入 IDLE 行，切回保留草稿的 Virtual Echo，把主窗口移到工作区角落。每次关窗后依次验证一个入口。

1. **显示主窗口。** [私有 D-Bus 服务](../../e2e/linux-notifications.py)按进程 ID 找到托盘菜单。激活后核对前台焦点、原位置、原标签和草稿，无弹窗。
2. **将主窗口移回主屏。** 此次在 1280 × 1024 工作区从 (30, 30) 移到中心位置 (80, 142)。外框保持 1120 × 740，会话和草稿保留，无弹窗。
3. **通知点击。** 再次隐藏后送入 ALARM 行。检查正文、默认动作和音效名，激活唯一一条通知。核对前台焦点、原任务和 RX 范围 `[5, 11)`。Esc 返回规则所属标签，切回原会话草稿仍在。

复验查 `linux-virtual-desktop` 中的 `tray-placement.json` 和 `notification.json`。共接收 11 字节，两会话均无发送意图或写入，对端收到 0 字节。真实桌面的图标可见性、系统权限、横幅和声音另验。

**跨会话快速操作（UX-02、UX-07）。** 在 B 编辑草稿时，打开快速操作并搜索 A 的名称。核对等待中的规则，按 Esc 返回 B 的草稿。分别让 A 命中和首次读取失败，用 Enter 回看或重查，核对任务和接收字节范围。关闭面板后焦点应落在 A 标签，B 的草稿原样保留。让 A 在搜索时重连，旧入口应消失。在规则面板打开时重连，应提示失效，不得改查其他任务。用[双会话用例](../../e2e/browser/rule-trigger.spec.ts)复验，核对只请求一次通知，没有重复武装、取消或发送。

**跨会话查找提醒。** 在 A 会话武装托盘提醒，转到 B 输入草稿。A 标签应保留连接状态和铃铛。分别模拟 A 在后台命中、首次读取结果失败。检查 A 标签的图标、悬停说明和无障碍描述，B 不显示 A 的入口，焦点与草稿不变。按方向键返回 A，从接收工具栏回看或重查。核对只发起一次通知请求，无重复武装、取消或发送。静音后等待标记消失，换代后不显示旧结果。用 `rule-trigger.spec.ts` 的双会话用例复验。

**返回待提醒规则。** 勾选托盘提醒并武装后关闭面板，接收工具栏应出现铃铛。按 Enter 打开当前会话中对应的待提醒规则，不增加任务。切换到其他会话或重连换代后不显示旧提醒。静音、结果已返回或关闭后台运行后核对入口消失。此标记只表示本窗口仍在等待规则结果，实际通知另验。

**重新查询中断的托盘提醒。** 关闭已武装规则的面板，让 Host 命中后首次读取报告返回 `HOST_BUSY`。此时不显示已命中，也不请求通知。用接收工具栏的「重新查询中断的托盘提醒」打开原任务，核对 RX 范围和通知结果。仍失败时可在面板重查或关闭本次提醒。并存任务在列表中分别标注待重查和已命中，不能用新会话代次恢复旧任务。用 `rule-trigger.spec.ts` 验证重查后只请求一次通知，无重复武装、停止或发送。

**回看已命中的通知。** 武装带提醒的规则 A，切到同会话中仍在等待的 B。A 在后台命中后保持选中 B。用键盘从规则任务列表选择标为「已命中」的 A，核对提示文字、RX 字节范围和托盘请求状态。关闭重开应保留选择，回看不重新武装、不再请求通知，也不提供停止 A 的操作。切回 B 仍能停止 B。在接收工具栏按「查看最近命中的通知规则」直接聚焦命中结果，Esc 返回入口。该入口按本窗口校验结果的先后顺序选取，重看旧任务不改变顺序。未启用托盘也能回看。只使用原有任务缓存，换会话或重连换代后不显示旧结果。

**定位命中字节。** 从最近命中入口或任务列表回看规则，按「定位命中字节」。接收区应聚焦并选中对应的 HEX 原文，跨读块时也只选中回执范围。若有未保存的编辑，取消离开应保留草稿。数据已淘汰、中间有缺口或字节位置相同但事件号不符时，提示原文不可用并保留结果。定位不触发发送、重新武装或重复通知。

**只关闭本次提醒。** 武装带托盘提醒的通知规则，关闭面板再打开。用键盘选择「关闭本次托盘提醒」，核对焦点移到任务状态，任务仍在等待。匹配后保留规则结果和原字节位置，没有托盘请求。其他任务和后台偏好保持不变。提醒请求已发出时不再提供此操作。再次武装时可重新勾选。

在桌面偏好启用关闭窗口后继续运行。打开一个接收会话，在「规则触发」用示例关键字或设置自己的 UTF-8 行匹配规则，选择通知动作并开启本次武装的托盘提醒。用独立对端或 Virtual Echo 建立对齐的 RX 行，先送入不匹配行，再从窗口关闭按钮隐藏到托盘并送入匹配行。核对规则的 Host 结果和原位置，确认通知内容是规则提示文字，系统显示一次通知并播放平台允许的铃声。从托盘恢复后核对原规则结果。保持面板打开，首次命中后不再勾选提醒，重新武装并命中。两次都应显示规则结果，只有首次请求系统通知。编辑规则后也需重新勾选。重复前台命中、关闭提醒、任务取消、超时、重载、另一窗口观察同一规则和托盘不可用的场景，核对预期投递次数与操作状态。前台命中、停用后台、托盘不可用和缺少通知权限时，分别核对跳过原因，保留命中结果。检查权限期间恢复窗口或关闭后台，返回后不再投递。

在 Windows、macOS 和 Linux 独立桌面分别记录开启通知、禁用、静音或勿扰时的投递和播放。用正式签名安装版验证应用标识和通知入口。对端可用 Virtual Echo，本项不需串口硬件。

**软件回归。** 运行 `pnpm test:ui e2e/browser/rule-trigger.spec.ts e2e/browser/session-window.spec.ts --workers=1`。核对提醒请求、状态文字、来源标签、焦点和 Host 终态。

[`ef221453` 四目标专项](https://github.com/YanChao001/serial-workbench/actions/runs/50977917368)通过。Windows x64、Linux x64 和两种 Mac 各通过 31 项无头规则用例、12 项观察与桥接测试、Rust 点击元数据检查。已核对同文任务、重复点击、编辑保护和换代失效。原生点击由构造事件驱动，系统投递与回调仍按上文实测。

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

**标题与焦点（UX-14）。** 用 [插件组件测试](../../src/features/plugins/browser-plugin-view.test.tsx)暂缓目录订阅，在挂载前切到中文。确认内置电压图表按当前语言打开。首批数据后切回英文，对话框和 iframe 名称同步，语言选择器保留焦点，iframe 地址、读取任务和订阅不变。第三方名称沿用清单。

用 `pnpm test:ui e2e/browser/plugin-view.spec.ts e2e/browser/chart-view.spec.ts --retries=0` 复验。[终端场景](../../e2e/browser/plugin-view.spec.ts)运行桌面可信壳脚本，暂缓首个快照，核对壳文档和 iframe 的中英文标题，含引号、尖括号和 &。放行后检查原视图继续接收数据。[离线 SDK 图表](../../e2e/browser/chart-view.spec.ts)核对交给模拟桌面入口的两个名称均为发布者原名。

在[启动器测试](../../src/features/plugins/plugin-view-launcher.test.tsx)中暂缓首次采样，切到中文后放行，模拟原生入口应收到中文和原操作 ID，采样只提交一次。用单会话打开图表，加入第二个会话并改变列表顺序，关闭后检查原会话及代次仍选中，打开按钮可聚焦。撤权和换代仍须清除失效视图。

[桌面单元测试](../../src-tauri/src/node_view.rs)覆盖标题与壳语言分别失败，只重试未同步的一侧。原生联验使用[双窗口用例](../../e2e/specs/plugin-windows.spec.mjs)和已有签名的内置电压图表。主次窗口共用一个指向 `127.0.0.1` 受控对端的 TCP 会话。图表连续 5 秒无输入会停止，联验期间由对端每秒供数，保留实际序列。

1. 主窗口打开英文图表，核对首个样本 `1.25` 和首批确认。次窗口打开同一插件，仅暂缓第二个视图的壳脚本。主窗口切到中文，两个系统标题和无障碍名称都应为「电压图表」，语言选择器保留焦点。
2. 放行后核对第二个壳和 iframe 的名称及首个样本。次窗口切回英文，两个图表窗口身份不变，标题恢复为 `Voltage Chart`，焦点留在次窗口的语言选择器。
3. 对端以 `-2` 结束供数。两个视图应在各自原采样任务中按序确认全部样本，对端收到的应用写入为零。从次窗口关闭第二个视图，核对留下的是第一个窗口，再由主窗口关闭。

候选 `3426e1f7` 四目标均通过。两视图各自确认的样本数为 [Windows 9 个](https://github.com/YanChao001/serial-workbench/actions/runs/51237576020)、[Linux 11 个](https://github.com/YanChao001/serial-workbench/actions/runs/51237554646)、[Apple Silicon 13 个](https://github.com/YanChao001/serial-workbench/actions/runs/51237529522/job/158276628802)、[Intel Mac 17 个](https://github.com/YanChao001/serial-workbench/actions/runs/51237529522/job/158265992216)。数量随操作用时变化，按同次供数序列逐项比对，应用写入为零。

系统名称由 Windows UI Automation、Linux AT-SPI 和 macOS 辅助功能接口读取。macOS 遮住图表时会暂停拉取，先核对语言选择器焦点，再依次显示原视图并检查补收。实听和插件内部文案另验。下列终端历史作业仅验证壳语言和收数。

[四目标候选 `b7f50a74`](https://github.com/YanChao001/serial-workbench/actions/runs/49662939135) 的 Windows、Ubuntu 和两种 Mac 原生作业均通过。终端场景在已打开的 Wry 视图中往返切换中英文，核对主窗口保存的设置、壳语言和后续字节。

加载期间切换语言用 `--terminal-automated` 的首次打开场景。仅在测试构建暂缓壳脚本，按视图 ID 等到 `e2e_terminal_shell_waiting`。主窗保存中文后放行，核对同一视图的 `e2e_node_view_locale` 先为 `zh-CN`，切回英文后为 `en`，再核对原始字节摘要与关窗释放。超时或关窗应中止等待。[Ubuntu 原生作业 `0dddb7a5`](https://github.com/YanChao001/serial-workbench/actions/runs/49681702313/job/153032470006) 已通过，首个视图等待加载后依次确认中文、英文，收到 21 字节并关闭。终端首次加载时序在 Windows 和两种 Mac 上仍需单独复验。

[编码与语言切换](../../e2e/browser/text-encoding.spec.ts)在已连接的受控会话中从英文切到中文，核对 GBK 分片 `C4 E3 BA C3` 显示为「你好」，UTF-8 草稿不变。切换本身无发送，点击发送只得到一次 `E4 BD A0 E5 A5 BD`。词典完整性与插值参数由 `src/i18n/registry.test.ts` 核对。

工作台接收历史、缺失数据诊断和录制来源共用中英文缺口原因。切换语言后核对原缺失区间与搜索焦点。裁剪历史后当前订阅保留诊断，切换订阅后清除。原始事件与录制文件保留契约中的原因代码。

## 菜单与侧栏布局

[#1816](https://github.com/YanChao001/serial-workbench/pull/1816) [折叠菜单](../../e2e/browser/title-navigation.spec.ts)。浏览器从 721 缩到 320 像素后切换英文和大字号。侧栏命令完整显示自定义 Ctrl+Shift+F7，可访问名称只含命令名，快捷键单独提供。禁用或无绑定的命令不声明可执行快捷键。Esc 返回菜单按钮。页面列表与触发框等宽对齐，主从站和收发调试可见。原 Ctrl+B 不再折叠，新键生效，放宽到 721 像素后显示已折叠的侧栏。

[#1801](https://github.com/YanChao001/serial-workbench/pull/1801) [侧栏分隔条](../../e2e/browser/sidebar-dock.spec.ts)分别在左右停靠下从 216 px 拖到 264 px，按住鼠标从 1120 缩至 880 px。宽度上限未变，原先旧拖动仍可提交。现缩放即终止预览，松手不改宽度。缩至 320 px 时暂限 120 px，草稿完整可见。放大后焦点仍在分隔条，明确保存一次，重开恢复原停靠侧和 216 px，零发送。

[#1683](https://github.com/YanChao001/serial-workbench/pull/1683) 在[浏览器标题栏](../../e2e/browser/title-navigation.spec.ts)用 390 px 窗口选择「加宽后折叠侧栏」，放宽到 721 px 后应为折叠。缩至 720 px，在快速操作输入旧词「切换侧栏」，选择「加宽后展开侧栏」，放宽后应为展开。保持 720 px 进入全屏，命令和设置不再提示加宽，退出全屏后恢复提示。中英各验一次。

[#1682](https://github.com/YanChao001/serial-workbench/pull/1682) 用[标题栏与快速操作](../../e2e/browser/title-navigation.spec.ts)搜索「菜单栏」，可见时结果为「菜单栏设置」和「隐藏菜单栏」。隐藏后从快速操作恢复。用「切换侧栏」找到当前可执行的折叠或展开动作。四次切换只改对应客户端偏好。两个设置入口分别聚焦目标行，不执行切换。中英复验均未发送设备数据。另见[托盘帮助](#通知与托盘ux-07)。

[#1679](https://github.com/YanChao001/serial-workbench/pull/1679) 用[侧栏停靠](../../e2e/browser/sidebar-dock.spec.ts)延迟布局保存回执。已有 176 px 的工作区靠右调到 184 px 并保存，等待时再靠左调到 216 px。首个回执到达后，焦点留在分隔条，实际宽度及读数保持 216 px。再次保存应依次写入右侧 184 和左侧 216。核对全屏导航和重载，受控对端未收到数据。

[#1680](https://github.com/YanChao001/serial-workbench/pull/1680) 在下方侧栏宽度滑块按下后移动 10 步，从 144 px 预览到 319 px，实际侧栏保持原位。拖动时按方向键不改值，Esc 后继续移动再松手、窗口失焦后松手均恢复 144 px，客户端零写入。正常松手只写一次，右方向键逐像素调至 320 px，重载恢复，未写入共享设置。

[菜单与侧栏设置](../../e2e/browser/window-layout-settings.spec.ts)用中英文分别搜索折叠和宽度，Tab 到控件。按住 Enter 只切换一次。菜单栏、折叠侧栏、登录启动和后台运行的标签与开关在可用宽度内同排对齐。侧栏设为 173 px 后右移一格应为 174 px。390 px 桌面窗口中，设为 360 px 时实际显示 150 px，放宽和重载恢复 360 px。折叠及浏览器改用顶部导航时，控件旁说明生效条件。

## 配色导入与导出（UX-03）

[#1677](https://github.com/YanChao001/serial-workbench/pull/1677) 在[配色回归](../../e2e/browser/theme-colors.spec.ts)比较色块与应用后的主色像素。深色靛蓝原为 `#4F46E5`，应用后为 `#7279FF`，修复后 13 个预设的深浅两种模式均一致。360 px 窗口先后选择 `bench-A`、`bench-B` 开头的同后缀文件，名称完整换行，应用前主色和插件选择保持不变。导入深色靛蓝、浅色中性、跟随系统的松石色及黑白自定义色，核对系统切换、文件原色与调整后的色样。确认后仅写一次，焦点回到导入。

[外观键盘回归](../../e2e/browser/appearance-input.spec.ts)按住 Enter，移到同组相邻按钮或语言、字体菜单中另一项。重复事件不能确认或写入，松开重按只改一次，菜单归焦后长按不重开。中英大字号窄窗核对分段按钮同排、文字不裁切、两个下拉框等高。

[#1681](https://github.com/YanChao001/serial-workbench/pull/1681) 从隐藏开始拖到 90%，滑块读数和当前窗口背景同时变化，共享设置不写入。Esc 取消回到隐藏，焦点仍在滑块。再次拖动时切到工作台再松手，返回设置页仍为 0%。正常松手只保存 90%，再按左方向键调至 80%，重载恢复。

[壁纸可见度](../../e2e/browser/wallpaper-visibility.spec.ts)用 Home 隐藏、End 完全显示，方向键每步 10%。切至纯色后显示禁用原因，滑块关联说明，点击轨道不写设置。选择其他背景沿用原档位，重载验证持久化。旧称「背景透明度」和 `Background transparency` 仍能搜索定位。

[壁纸预览](../../e2e/browser/wallpaper-preview.spec.ts)让当前图片解码失败，核对窗口和缩略图共用的资源只释放一次。修复对端后按 Enter 重试，背景恢复，焦点留在卡片，不写偏好。未选中卡片重试只恢复预览。若当前壁纸已移出图库，重新加载失败时从图库标题下方重试，不重建已移除的条目。

[壁纸导入](../../e2e/browser/background-import.spec.ts)延迟图库写入，期间改选纯色。完成时新条目入库，保留纯色，主动选择后才应用。重复选择当前壁纸不写偏好。限制窗口存储使保存失败，恢复后点重试，只保存原选择，不重开选取器。图库达到 24 条时，点击或键盘激活添加按钮均不打开文件选取器，保留当前背景。移除一条后可再添加。

[#1678](https://github.com/YanChao001/serial-workbench/pull/1678) 在 [400 px 深色窗口](../../e2e/browser/wallpaper-gallery.spec.ts)取消添加无写入。导入两个同名资源和一个名称自带 `(1)` 的资源，显示编号使用 `(2)`、`(3)`，选择、改名和移除共用同一标识，改名框只含原名。取消回原入口。按住 Enter 移除第一项，焦点留在相邻预览，重复键不换背景。刷新后按资源引用核对保留下来的第二项，编号不写入图库。另验中英文工作区同名项的复制、切换和删除。

[自定义图库](../../e2e/browser/wallpaper-gallery.spec.ts)在 360 像素宽度下检查中英文操作和长文件名。移除默认聚焦取消，按住回车移焦不能确认。取消回原按钮，确认后等待弹窗关闭，核对仅当前窗口的图库记录移除，刷新后背景仍生效。改名时按住回车或组字不提交，超过 120 个字符提示原因。外部替换同一条目或改名后，旧操作保留草稿并提示重新加载，不覆盖新记录。

[主题模式](../../e2e/browser/theme-cache.spec.ts)从浅色开始，在设置、视图菜单和快捷操作重复选择浅色，不写设置。按住 Enter 选深色，Tab 到跟随系统不能误选，松开后再次按下才保存。外观相同时从跟随系统切到固定模式仍保存一次。核对系统变色、标题栏切换目标及 390 和 260 像素中英文布局。

在「设置 → 外观」导出 `workbench-colors.json`。文件只保留模式（跟随系统、浅色或深色）和当前强调色。预设保留名称，自定义色与可用插件主题保存 RGB 色值。插件不可用时导出当前回退的基础色。插件切换等待保存时，导出和对比度样本沿用屏幕实际生效的颜色。接收方无需安装插件，也不会获得插件引用、背景图片或其他偏好。

在设置搜索或[快捷操作](../../e2e/browser/help-command-targets.spec.ts)输入「导入配色」或「导出配色」，定位「配色方案」。导入后核对文件名、模式和色样。自定义色显示浅色与深色按钮的文字对比度，自动调整过的样本另列实际色值。确认应用才替换当前配色并解除插件主题选择，选择预设保留上次自定义色。

[自定义主题色](../../e2e/browser/theme-colors.spec.ts)输入 `#3ad`。长按回车和组字期间的回车、Esc 不提交也不关闭，单独确认仅保存一次 `#33AADD`。焦点回到入口，长按不重开。点取消后重新打开应显示原色。360×400 中文深色窗口输入 `#12` 后，错误说明与输入框关联，Tab 可依次到达三个滑块、取消和应用。插件主题生效时，修改基础色保留插件选择，核对主色像素不变。延迟保存「使用基础主题色」，完成前导出插件颜色，完成后再导出基础色。

[配色键盘回归](../../e2e/browser/theme-colors.spec.ts)用 360 像素宽的模拟桌面导入长文件名的方案。Tab 从导入移到应用，按钮说明含文件名、模式、颜色和插件替换提示。按住 Enter 不应用，松开再确认只写一次。Tab 到取消或在预览区按 Esc 均不写入，组字时的 Esc 留给输入法。应用和取消后焦点回到导入，长按不会再次选文件。

版本 1 使用 `{"format":"serial-workbench.colors","version":1,"theme":"system","accent":"#33AADD"}`，文件上限 4 KiB。未知版本、额外字段、非法模式或颜色均不改动当前偏好。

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

[#1889](https://github.com/YanChao001/serial-workbench/pull/1889) 的[主题选择测试](../../e2e/browser/theme-colors.spec.ts)在 390 × 530 窗口用大字号核对两个同名、包内名称也相同的选项。中英文均能在一行读完名称和来源，列表与控件同宽。用方向键聚焦第一项，撤回该包后列表关闭，焦点回到基础主题色选项所在的选择框，无设置写入。重新展开并确认余下主题，控件宽度不变，仅保存一次，包、主题和归档均匹配。

[#1676](https://github.com/YanChao001/serial-workbench/pull/1676) 在 [355 px 大字号窗口](../../e2e/browser/theme-colors.spec.ts)核对中文浅色和英文深色。按住 Enter 打开列表后按 End，重复键不写偏好。重新按一次才应用，焦点返回后保持收起。长主题名和撤回说明完整换行。目录撤回再恢复不写偏好，保留精确的主题和归档引用。加载失败时从选择框移到重试，重试成功后回到选择框。焦点在字体下拉框时不移动。长按空格切到基础色按钮不清除引用，明确确认才清除，空目录隐藏整行时焦点回到主题色分组。

用 `pnpm test:ui e2e/browser/theme-colors.spec.ts -g "plugin theme"` 复验受控主题目录。在 390 px 窗口用键盘区分同包、跨包同名主题和与基础选项重名的主题。核对选中的包 ID、主题 ID 和归档摘要。重排目录后保持选择，撤下时回到基础色，恢复原归档后还原选色，全程无需改写偏好。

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

[#1729](https://github.com/YanChao001/serial-workbench/pull/1729) [速查筛选](../../e2e/browser/shortcut-reference.spec.ts)在 320 × 330 从末项回搜索框，查 `Ctrl` 后首项可见。按 `Ctrl+Shift+F7` 查到唯一改键项，输入候选文字不替换结果或改写读屏提示。取消后仍可按 Enter 进入原条目的改键框，退出保留发送草稿且无新窗口请求。

用[快捷键回归](../../e2e/browser/shortcut-reference.spec.ts)检查中英文全量、单项与空态。搜索框保持原位，列表随结果收缩。320 × 330 下确认冲突说明、保存与取消可见，重复点击当前改键按钮回到录入框并保留候选。长按 Enter 保存、取消或移除后不会重新进入改键。按原键位查找并修改，若原条目不再匹配，焦点回到搜索框。关闭速查后草稿保留，窗口调用和发送记录均为空。

在 F1 速查中搜索 `F1`，结果不含 F10 或 F11。输入 `Control + K`（Mac 用 `Cmd + K`）查默认快速操作，增减修饰键应改变匹配结果。用屏读核对多项数量、单项名称与键位、无结果提示。焦点移到改键按钮时应能读到当前键位。

F1 搜索框按 ↑ 或 ↓ 跳到最后或第一个可改键按钮，越过列表首尾回到搜索框。只匹配一个可改键项目时按 Enter 进入录入。保存或取消后，原按钮恢复可用时重新获得焦点。若用户已转到搜索框，焦点留在搜索框。多项、只读、组合输入和快捷键修饰键不能触发搜索框改键。

**保存发送草稿（UX-02）。** 在同一会话的两个视图输入不同内容，清空第一个，在第二个选中末尾字符。用 Enter 保存，按钮禁用后焦点回到编辑器。按住 Enter 不应插入换行、覆盖选区或发送。核对两个视图的保存快照，再明确发送第二个草稿。用 [中英文双视图用例](../../e2e/browser/composer-input.spec.ts) 复验。

**混合输入注释（UX-02）。** F1 查询 `Ctrl+/`（Mac 用 `⌘/`），核对注释用途。快速操作和全局发送不能占用这个键，带 Shift 或 Alt 的其他组合仍按原规则处理。旧配置中的冲突命令应在编辑区外可用，在混合输入中只切换注释，关闭后原草稿不变且没有发送。[改键检查](../../e2e/browser/global-send.spec.ts)使用受控系统入口，系统级注册另验。

**旧快捷键与原生全选（UX-02）。** [四目标预检](https://github.com/YanChao001/serial-workbench/actions/runs/50552019815)在 `01dc8cac` 各通过 65 项 Chromium 用例。发送草稿、ANSI 终端和工具栏均用运行平台的全选组合键。旧版快捷操作与全选冲突时，草稿选区须覆盖全文，输入新字符只替换草稿，发送次数为零。macOS 使用 Command，Windows 和 Linux 使用 Ctrl。原生读屏与多窗口焦点仍按矩阵复查。

改键（UX-02）用 `pnpm test:ui e2e/browser/smoke.spec.ts e2e/browser/global-send.spec.ts --workers=1` 复验。录入候选后再按不支持的键，候选应清空，保存禁用，读屏可取得错误说明，原绑定仍生效。单按修饰键、输入法组合或长按重复不替换候选。重新录入或选择默认键位后重新检查冲突，保存前不更改注册。

在 ANSI 键盘发送模式悬停「新建视图」，分别在提示出现前后按 F1。速查搜索框聚焦时背景提示应消失且不再弹出。单按 Esc，速查应关闭，焦点回到终端，Virtual Echo 无新增字节。输入法组合或长按重复的 Esc 应保留弹窗。双 Mac [原生预检](../testing.md#原生预检)选 `macos`，查看 `ANSI shortcut Escape route`。实际投递后，`down.trusted`、`down.search`、`down.focused` 均须为真。缺少按下回执时先检查投递和 WebView 焦点；有回执但未关闭时核对 `imeCode`、`altGraph`、`tooltip` 和 `preventedAtSearch`，区分组合输入与浮层先行处理。原生输入不可用时的合成按键不算原生通过。

按 F1、从帮助菜单选择「快捷键速查」，或在快速操作中选择同名命令。用 `pnpm test:ui e2e/browser/smoke.spec.ts` 核对搜索焦点、按键与文本联合过滤、收发工作台的文本、行输入和 HEX 发送模式，以及 Escape 后的焦点恢复。注册命令共享按键时，速查显示冲突提示。发送快捷键仅在发送编辑区生效。

在速查中修改快速操作、设置、侧栏、全屏或上一个/下一个视图的绑定。核对冲突提示、应用新绑定、重新加载、取消与恢复默认键位。F1、Escape 和会话发送键沿用固定作用域。

**固定键冲突。** [旧配置恢复用例](../../e2e/browser/shortcut-reference.spec.ts)同时载入与 F1、Ctrl+Enter、Shift+F10 冲突的旧绑定。F1 应能打开速查，改键按钮应读出原键位和占用者。只查看不写入偏好，移除或恢复默认后仅更新对应项。在[ANSI 键盘发送](../../e2e/browser/ansi-screen.spec.ts)中复查，原保留键不能触发窗口或透传给设备。

将快速操作改为 Ctrl+Shift+Y，全屏改为 Ctrl+Shift+F7。标题栏悬浮提示、菜单和实际操作应使用新键位。核对两个按钮的 `aria-keyshortcuts`，主修饰键在 Mac 为 `Meta`，其他平台为 `Control`。仅在全屏时追加 `Escape`，退出后恢复单一组合键。

在会话标签和数据区用 Shift+F10 或菜单键打开上下文菜单。长按只打开一次，Ctrl+Shift+F10 不应误开菜单。普通改键和全局发送都要提示 Shift+F10 已占用。全局发送和输入框内可用的命令（如快捷操作、全屏）改键时，核对 Ctrl+A/C/V/X/Z/Y、Ctrl+Shift+Z/V 都提示文本编辑冲突。Ctrl+Enter 保留给发送编辑器。macOS 用 Command。冲突时不能保存，原绑定不变。旧配置若占用编辑键，发送草稿中仍可正常编辑，普通按钮上原命令仍可执行，ANSI 键盘输入不得因此向设备透传原保留键。系统门户自行重绑的结果另行实测。

在 `global-send.spec.ts` 延迟全局发送的改键回执，按 Esc 关闭速查。核对旧键仍暂停，重开速查可见等待提示，普通改键和全局改键都不可用。返回冲突后应提示失败并保留原键，不能关闭新打开的速查。离开速查后旧版本的按键无效，当前可写视图上的新按键只发送一次。另在等待期间切到设置页，返回成功后核对新键已登记，留在设置页仍不可发送。

## 视图切换（UX-02）

在普通串口视图按 `F4` 聚焦设备选择框，按 `Enter` 才展开。单独定位不刷新、不切换设备、不开关连接。按住回车从草稿经 F4 和两次 Tab 到达打开或关闭按钮。重复回车不能开关端口，松开再按只执行一次。停止重连时也需独立按键。按 `F6` 聚焦发送草稿，按 `Shift+F6` 聚焦接收区。也可从快捷操作执行，或在 F1 中改键。折叠时只展开目标面板，保留草稿及选区。开启 ANSI 键盘发送后，接收焦点应落在面板上，三条命令都不能产生串口写入。弹窗与展开的列表内不移动背景焦点。

用 `panel-dock.spec.ts`、`workbench-command-search.spec.ts` 和 `interaction-polish.spec.ts` 复验「查找字节」。折叠接收区后按 Ctrl+Shift+F（macOS 用 ⌘⇧F）或执行快捷操作，查找框应聚焦，再按选中查询，Esc 返回按钮。核对五处匹配从首项按 Shift+Enter 到末项，再按 Enter 回首项。输入后立即手动查找只移动一次。开启 ANSI 键盘发送后从查找进入原始记录，核对零写入、改键冲突、弹窗隔离及新绑定的辅助说明。

按 `Shift+F8` 切到上一个视图，按 `F8` 切到下一个。焦点应移到目标标签。发送草稿和其他普通输入框保留焦点，弹窗内不切换背景视图。开启 ANSI 键盘发送时，单视图也不能把绑定键发给设备。在设置页用 F1 改键，核对重载后新键占用、旧键释放，不能与另一方向或发送键冲突。

按 Ctrl+K 打开快捷操作，选择「上一个视图」或「下一个视图」。只有一个视图时隐藏两项。用三个视图置顶中间一项，从置顶标签向前切到末尾，再向后回到置顶项。核对焦点、各自的发送草稿和连接状态，切换不能触发发送、重连或关闭会话。

为「上一个视图」设置 Ctrl+Shift+1（macOS 用 ⌘ 代替 Ctrl）。在 ANSI 键盘发送区按下组合键，即使键盘报告 `!`，也应切换视图且不发送字节。再给「下一个视图」录入同一组合，应提示冲突并禁止保存。用 Shift 加逗号、句点、斜杠和主修饰键复查。当前布局产生的可绑定字符优先，组合输入和 AltGr 不触发命令。

从标签栏聚焦「新建视图」，连续按 Enter 新建八次，每次焦点都留在按钮上，最新标签滚入可见区。用 `e2e/browser/workbench.spec.ts` 的 `overflowing tab strip` 用例复验。

从发送草稿按 Ctrl+K 新建视图，焦点应落在新标签。关闭当前视图后聚焦相邻标签，关闭其他视图后聚焦保留的标签。关闭最后一个或全部视图后聚焦设备选择器。再从工作区菜单用 Enter 关闭其他或全部视图，核对同样的焦点落点。用 `pnpm test:ui e2e/browser/workbench-command-search.spec.ts e2e/browser/workspace-workflow.spec.ts --workers=1` 复验。

## 桌面诊断包（DIAG-06）

[#1548](https://github.com/YanChao001/serial-workbench/pull/1548) 用 [诊断报告](../../e2e/browser/diagnostics-layout.spec.ts) 与 [运行环境](../../e2e/browser/runtime-settings.spec.ts) 核对设置页和独立路由，覆盖 380 px 英文大字号、410 px 中文和 1240 px 宽窗。按 PageDown 滚动长报告，Escape 返回原按钮。复制和保存与当前报告逐字一致，取消后按住 Enter 不再发起第二次保存，松开重按可再次选择。关闭诊断页后从帮助菜单独立采集，不触发保存。

[报告状态用例](../../src/pages/diagnostics.test.tsx) 核对首次失败重试保留焦点，刷新时暂不可查看、复制和保存旧正文。刷新失败后摘要与详情都标记上一次报告。日志为空、不可用或已包含分别显示，偏好修订取自同一份报告。保存接口只返回是否成功，实际写入位置由原生专项核对。

NET-08 与 SEC-05 的 Windows 无头回归使用合成 PFX、PIN 和私钥字段。修复前，脱敏和保存用例均复现凭据残留。修复后使用正式日志尾部采集、共用脱敏和原子写入，实际读取保存的 JSON，核对预览字节、公开 SHA-256 指纹和普通失败说明。PIN、PFX、私钥 Base64 与 PEM 正文均未出现。脱敏和诊断各 5 项通过。收据在 `.cache/device-tls/` 的 `tls-diagnostics-before-low-debug.log`、`tls-redaction-after.log` 和 `tls-diagnostics-after.log`。首次编译命中 Windows 页文件错误，复验对桌面和 Host 两个包设置了 `profile.test.package.*.debug=0`。

合入候选保留了主线原有的分组 HEX 与 TLS 脱敏。6 项共享脱敏和 6 项桌面诊断库测试通过，使用实际日志尾部与原子保存核对公开指纹、预览字节、分组 HEX、令牌 PIN、PFX 和私钥。候选收据包含 `redaction.log`、`diagnostics.log`、Host 契约及原生绑定检查。 [交付 PR #125](https://github.com/YanChao001/serial-workbench/pull/125)

在诊断页展开报告，核对 JSON 包的 `formatVersion`、采集时间、系统名称和架构、应用与 Tauri 版本、已提交配置修订和日志尾部。保存并逐字节比对预览。用独立 profile 的应用日志核对记录首行的配对码与凭据脱敏，以及截断半行和续行的排除。取消系统保存后可以重试，保存使用本次预览，源日志保持原样。真实对话框按桌面边界安排。

Windows 签名终端原生专项在独立 runner 的同一桌面应用中使用真实对话框保存诊断包。候选 `358265d` 已核对当前语言、格式版本、对话框归属、操作后焦点和预览字节。`diagnostics-export.json` 收据记录选择路径、长度和摘要。 [Windows 专项收据](https://github.com/YanChao001/serial-workbench/actions/runs/45180993433/artifacts/14822645595)

Windows 无头 Rust 回归复现了未加引号的分组 HEX 凭据在旧诊断导出中保留后续字节。修复后，5 项诊断和 5 项共享脱敏测试通过，核对写入字节与预览相同，凭据正文全部遮蔽，状态字段及源日志保留。7 项诊断页 Vitest 另核对预览、复制与保存的前端接线。修复前后收据为 `.cache/recorded-command-sequence/windows-diagnostics-credential-before.log` 和 `.cache/recorded-command-sequence/windows-diagnostics-credential-after.log`，前端收据为 `.cache/recorded-command-sequence/windows-diagnostics-credential-ui.log`。真实对话框继续随当前候选复验。

## 环回自检（DIAG-01／LINE-15）

[#1812](https://github.com/YanChao001/serial-workbench/pull/1812) [双会话复查](../../e2e/browser/loopback-tool.spec.ts)在 390 × 340 切换虚拟回环和模拟的未接线端口。原先长端口名使确认框完全移出首屏。现将名称首尾与端口类型同行显示，确认框紧邻目标，悬停或读屏可核对全名。切回原端口仍未勾选，启动不可用。确认、关闭和切页不启动任务，不发送字节。另验 Host 或会话换代后撤销确认。实体接线另验。

[#1613](https://github.com/YanChao001/serial-workbench/pull/1613) [虚拟回环](../../e2e/browser/loopback-tool.spec.ts)向每帧字节数粘贴两行数字，保留范围说明，不得拼成可启动的帧长。更正后核对计划字节数、轮间等待和停止。

**接线确认与启动。** [#1549](https://github.com/YanChao001/serial-workbench/pull/1549) 在[模拟端口](../../src/features/workbench/loopback-tool.test.tsx)上勾选接线后刷新同一目标，保留确认。变更端口名、线路配置、来源或暂时失去访问后，必须重新确认。准备中切换端口，放行旧请求后应提示未提交，调用次数为零。已接纳任务仍按真实回执处理。

[工作台实操](../../e2e/browser/loopback-tool.spec.ts)用模拟实体端口检查 420 × 460 中文窗口。4 帧各等 5000 ms 时，帧数和等待时间都关联 15 秒上限提示，启动不可用。改为 500 ms 后，启动旁可见计划发送 256 B。核对英文虚拟回环的每帧字节数越界提示、取消、暂停与结果导出。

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

[#1811](https://github.com/YanChao001/serial-workbench/pull/1811) 在「运行状态 → 检查缺口」中，HEX 只切换原始视图。「定位接续记录 · HEX」按[原会话与接续序号](../../e2e/browser/receive-history.spec.ts)查找保留的非空 RX，暂停跟随并高亮目标。读取缺口用缺失范围右端，来源缺口用报告事件的下一序号。两类分别定位，不跳过缺失记录去猜测位置。换订阅、撤权或记录已被裁剪时不提供相应定位。

受控会话刷新指标后，缺口为 `[1, 11)`，已有 600 条记录，向导打开时再追加 5 条。从收发调试或终端定位到事件 11 的偏移 120，后续追加不抢走阅读位置。回到收发调试后 Enter 进入目标行，↓ 到偏移 132。草稿、订阅不变，无发送。

从工作区菜单打开「故障定位」，选择要检查的问题。也可从「运行状态」按 Enter 进入「检查缺口」，此时「检查项」应聚焦并选中「丢数据」。[#1547](https://github.com/YanChao001/serial-workbench/pull/1547) 核对虚拟会话按 Tab 先到 HEX，Shift+Tab 回到检查项。运行状态紧邻 HEX，共享日志诊断在本次检查结果之后。仅移动焦点不会读取日志或启动操作。[键盘路径](../../e2e/browser/m1b-observability.spec.ts) · [共享诊断与撤权](../../e2e/browser/receive-context.spec.ts)

分别验证以下四条路径。

- **连接故障**。沿用[连接故障与系统引导](./connections.md#连接故障与系统引导conn-08conn-09)的步骤，另核对应用授权不足和配置冲突的提示。
- **乱码**。从同一会话收到带 UTF-16 LE 字节顺序标记的样本，核对当前编码、候选、样本字节数及证据类型。应用候选后回到原视图核对文本，原始字节和发送量保持一致。改用只含 ASCII 的短样本时，界面应提示证据不足。[#1698](https://github.com/YanChao001/serial-workbench/pull/1698) 运行 `pnpm test:ui e2e/browser/troubleshooting.spec.ts --grep "encoding"`，在 360 × 560 中英文大字号下延迟并阻断自动识别模块。样本仍为 4 字节，检查项按 Tab 直达 HEX，加载失败时焦点不变，不提供应用按钮。回车返回原会话核对 `4F 4B 0D 0A`，订阅与草稿不变，零发送。[组件测试](../../src/features/workbench/diagnostic-panel.test.tsx) 核对按键重复和组字时的 Enter 不切换视图，会话换代后撤下旧候选，失权时隐藏样本与 HEX 入口。
- **丢数据**。分别注入读端溢出和采集流缺口，核对两类记录计数。360 px 窄窗下读端缺失 128 B、采集端缺失量未知，首屏可见 HEX 和读端缺失量，无水平滚动。宽窗核对最近缺口与后续事件序号。记录裁剪后保留本次订阅的最近缺口，订阅更替后清除。接收中断时核对 420 × 660 窗口的失败提示在对话框下方。用 HEX 返回原会话查看后续 `4F 4B 0D 0A`。核对订阅、草稿不变且零发送。结束 Raw 时核对实际错误码和运行指标。用独立对端的序号和校验对照实际链路丢包。
- **断连**。从 Host 会话断开设备，核对重连状态、尝试次数和错误码。需要重绑时从「查看设备绑定」进入本次会话的设备页，确认后再显式重开。[错误码和重试](./connections.md#连接故障与系统引导conn-08conn-09)核对按键重复与操作失效后的焦点。[重号设备回归](../../e2e/browser/session-reconnect.spec.ts)核对复核与保存不自动连接，重开一次后保留草稿且零发送。Host 或会话代次变化后不能沿用原复核入口。已接纳的写入按原回执结算。

运行 `pnpm exec vitest run src/features/workbench/diagnostic-panel.test.tsx` 和 `pnpm test:ui e2e/browser/troubleshooting.spec.ts e2e/browser/connection-notice.spec.ts e2e/browser/session-reconnect.spec.ts --workers=1` 核对四类故障的软件表现。物理断连与错误设备驱动使用正式候选验收。
