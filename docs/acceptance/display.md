# 接收视图与终端验收

[专项验收目录](../acceptance.md) · [测试环境](../testing.md) · [需求账本](../feature-status.json)

[文本与 HEX 并排](#文本与-hex-并排disp-01) · [编码识别与重解](#编码识别与重解term-07) · [HEX 格式与数值解释](#hex-格式与数值解释disp-02disp-03) · [ANSI 与原始字节](#ansi-与原始字节disp-06) · [ANSI 基础序列](#ansi-基础序列term-01) · [全屏与尺寸回放](#全屏与尺寸回放term-02) · [尺寸上报](#尺寸上报term-03) · [键盘映射](#键盘映射term-04) · [Shell 环境](#shell-环境term-12) · [接收换行与发送行尾](#接收换行与发送行尾term-08) · [本地回显与彩色导出](#本地回显与彩色导出term-09term-13) · [ANSI 历史与搜索](#ansi-历史与搜索term-15term-16) · [不可信终端序列](#不可信终端序列sec-08) · [接收区右键操作](#接收区右键操作ux-08) · [文本高亮规则](#文本高亮规则disp-07) · [协议字节分色](#协议字节分色disp-08) · [静默分帧](#静默分帧disp-09) · [接收选区导出](#接收选区导出disp-20) · [长记录翻页](#长记录翻页disp-15perf-06)

[长帧折叠](#长帧折叠disp-19) · [接收视图冻结](#接收视图冻结disp-11) · [查找与过滤的录制一致性](#查找与过滤的录制一致性disp-12) · [多格式复制](#多格式复制disp-13) · [行号、包号与原事件定位](#行号包号与原事件定位disp-14)

[状态栏与运行状态](#状态栏与运行状态ux-06) · [时间格式与精度](#时间格式与精度disp-04perf-11) · [终端字体与 HEX 对齐](#终端字体与-hex-对齐disp-16term-14)

## 文本与 HEX 并排（DISP-01）

[#1664](https://github.com/YanChao001/serial-workbench/pull/1664) 在 360 × 320 中英窗口[从显示选项进入缓存设置](../../e2e/browser/receive-history.spec.ts)。标题行进入高亮编辑，下一行切换「文本 + HEX」或 ANSI，选中项带勾。静默分帧的当前值在首屏可见。倒选 `63 6B` 后启用 HEX 小写。用 Tab 到记录上限，展开后按 Home、Esc，三条记录均应保留。到字节策略后按 End 可读末尾说明。退出后焦点回到入口，选区为 `63 6b`。按住 Enter 进入高亮规则，Esc 返回后续键不再打开显示选项。全程零发送。

[#1572](https://github.com/YanChao001/serial-workbench/pull/1572) 在 [接收日志](../../e2e/browser/receive-history.spec.ts) 中复验 `split view aligns`、`folds long receive` 和 `Tab skips receive`。原先 `OK` 与字节连成 `OK4F 4B`。1080 px 深色窗口下三条不同长度的记录各自对齐，HEX 列起点一致。368 px 时文本在上，HEX 在下，日志无需左右滚动。第二条 `27.5 °C` 的原始偏移为 2，切入 ANSI、返回并排和改用单列 HEX 后仍为 2。长记录第 2 页保留跨页字符、字节偏移和整行分页控件。

[字符重映射](../../e2e/browser/character-remap.spec.ts) 从映射切换到并排，再回到映射，核对选中态、原始字节定位和 Esc 回焦。另验[右键分屏和只读回放](#接收区右键操作ux-08)。

## 收发方向和回放来源（DISP-05）

[#1573](https://github.com/YanChao001/serial-workbench/pull/1573) 用 `pnpm test:ui e2e/browser/receive-history.spec.ts e2e/browser/replay-layout.spec.ts -g "TX receipt state|replay TX copies"` 复验。360 px 中文窗口注入四笔相同的 `Hello`。在首行「暂无回执」时打开详情，迟到的回执应更新原行，后端接纳 `[0, 2)`，未接纳 `[2, 5)`，设备确认未提供。第二笔请求从偏移 5 开始，接纳 `[5, 7)`，结果未知 `[7, 10)`。回执内区间相对单次写入，展示时只加一次起点。另核对拒绝、后端全量接纳、Esc 返回原按钮、重复和组字回车、英文只读回放的独立回执，全程零发送。

[#1570](https://github.com/YanChao001/serial-workbench/pull/1570) 在 360 px 中文深色窗口发送和接收记录均为 `STATUS?`。选中 TX 的前两个字节，关闭「显示发送内容」。RX 仍显示全部 7 字节，TX 显示隐藏提示并保留回执。右键隐藏行不能复制或预览发送旧选区。重新显示后两行原字节不变，全程零发送。

在 340 px 英文窗口用正则匹配跨行 RX 和隐藏的 TX。两种命中交替时「查找下一个」位置不变。长按回车不恢复显示，单独确认后显示发送内容，回到搜索框并保留命中序号和偏移。

[收发视图](../../src/features/workbench/stream-view.test.tsx)用相同内容核对 RX、TX 的方向、可读标签和发送回执。[终端交互](../../e2e/browser/ansi-interactions.spec.ts)区分本地键盘回显和设备实际返回。[回放面板](../../src/features/workbench/replay-panel.test.tsx)对同一内容分别单步读取发送与接收，核对回放标记和方向。历史配置边界保留在回放内，不能触发实时通知或新增串口日志。档案翻页仍按固定页显示。

## 多字符编码（TERM-05）

[#1624](https://github.com/YanChao001/serial-workbench/pull/1624) 在 [410 × 258 短窗](../../e2e/browser/ui-spacing-final.spec.ts)打开接收编码，按 End 到 UTF-16 BE，再按 Home 到首项。两次均应完整显示焦点项，Esc 返回触发按钮。[#1626](https://github.com/YanChao001/serial-workbench/pull/1626) 把滚动余量留在列表内部，保留[波特率、会话与录制菜单](../../e2e/browser/business-dropdowns.spec.ts)原有的 4 px 外层内边距。另用[紧凑设置](../../e2e/browser/window-layout-settings.spec.ts)分别核对中英文桌面开关对齐、浏览器限制说明和放宽窗口后恢复侧栏。

[已知字节与切分位置](../../src/lib/text-encoding.test.ts)覆盖 UTF-8、GBK、GB18030、Big5、Shift-JIS、Latin-1、UTF-16 小端和大端。核对发送预览、编码结果、各拆分位置的解码、无效序列和当前编码无法表示的字符。[浏览器用例](../../e2e/browser/text-encoding.spec.ts)核对手动切换、对已接收内容重新解释、保存和 UTF-16 行尾。与[连续单步](./replay.md#只读回放控制)共用原始字节，切换解释方式不改写数据。

## 编码识别与重解（TERM-07）

[#1870](https://github.com/YanChao001/serial-workbench/pull/1870) 用 `terminal page aligns` 在 420 × 550、导航靠右、已开启键盘发送的中英文窗口切换接收编码。空列表与编码框同宽，无零字节说明。方向键移到 GBK，Esc 返回原控件并保留 UTF-8 与键盘开关。重新打开确认 GBK，首次加载解码器暂停键盘发送，就绪后须手动开启，切页仍保留草稿，全程零发送。收发调试在 410 × 258 下另验首末项可见和 Esc 回焦。

[#1569](https://github.com/YanChao001/serial-workbench/pull/1569) 在英文 340 px 窗口延迟识别模块，输入 `gb1` 定位 GB18030。返回候选后该项位置和焦点不变。按住 Enter 确认一次，再打开移到 Big5，Esc 取消，仍保留 GB18030。识别失败时核对自动模式失败提示，改选 Latin-1 后错误消失。

在中文深色 320 px 窗口先打开空样本菜单，按 End 聚焦 UTF-16 BE。分块注入带字节顺序标记的 UTF-16 LE 后，末项名称完整可见，位置变化不超过 1 px。模拟组字回车不提交，Home 回到自动识别后确认，核对工具栏完整显示「自动 · UTF-16 LE」、正文正确且零发送。原生输入法另验。

用[编码浏览器用例](../../e2e/browser/text-encoding.spec.ts)分块送入 GBK 中文，自动模式应识别为 GB18030。切到 Latin-1，打开接收编码菜单，对照样本长度、开头最多 12 字节的 HEX、当前文字和候选文字。候选注明 BOM、有效 UTF-8 或字节分布得分。样本不足时不强行判定，检测延迟或失败不得覆盖手选结果。

预览不改变正文。选中 GB18030 后从原字节重解，不重新订阅、不改写录制。搜索“串口”并移到第 2 项，改用 GBK 后，若同一来源、相同字节区间仍匹配，保留第 2 项，继续查找应到第 3 项。

## HEX 格式与数值解释（DISP-02、DISP-03）

[#1630](https://github.com/YanChao001/serial-workbench/pull/1630) 选项退场曾吞掉紧接着的 Esc。即使只播放 1 ms 动画，浏览器也可能在下一帧才移除旧列表。减少动效下检查数值面板和列表均无开合动画。列表打开时按 Esc 仅关闭列表，回到端序框，保留原值。普通动效下选低字节优先，检查列表立即卸载，结果变为 128，再按 Esc 退出面板。另核对[转到接收区的焦点](./connections.md#rs-485-方向控制line-09)。

[#1562](https://github.com/YanChao001/serial-workbench/pull/1562) 在[工作台回归](../../e2e/browser/receive-history.spec.ts)中反选 `4B 0D 0A`，默认 16 位取 `4B 0D`，末尾 `0A` 单列。切换小端得到 `0D4B`，切到 8 位时端序禁用，恢复 16 位仍为小端。Esc 后核对选区方向、回焦与零发送。64 位二进制换行后选取结果仍为连续 64 位。切换大小写、分组、列宽和 ASCII 后，跨行正反选仍指向原始字节。

[格式模型](../../src/features/workbench/stream-hex.test.ts)覆盖 1、2、4、8 字节分组、尾部不足一组和长偏移。[数值模型](../../src/features/workbench/stream-number.test.ts)覆盖有符号与无符号、四种进制、跨块缺口、负零、无穷大与 NaN。[PR #379](https://github.com/YanChao001/serial-workbench/pull/379)

## ANSI 与原始字节（DISP-06）

[#1662](https://github.com/YanChao001/serial-workbench/pull/1662) [键盘切换](../../e2e/browser/ansi-interactions.spec.ts)先在发送区留一份草稿，在 ANSI 终端粘贴另一段文字。从确认区按住 Enter 移到 HEX，重复键和组字期间的回车应保留原预览。松开后单独按 Enter 切到 HEX，焦点留在 HEX，原始字节为 `4F 4B`。再切到 ANSI，退出显示选项后焦点回到入口，旧预览与键盘发送不恢复，显示 `OK`，发送草稿原样保留。全程零写入。

用 `pnpm test:ui e2e/browser/ansi-interactions.spec.ts e2e/browser/ansi-screen.spec.ts --workers=1` 核对明暗主题的基本色、索引色、真彩色、光标移动、备用屏幕和缺口重置。

[跨视图接收](https://github.com/YanChao001/serial-workbench/pull/654)先在 ANSI 下开启键盘发送，接收 `ESC[31mA CR B ESC[`，屏幕显示红色 B。切到 HEX，焦点留在 HEX，偏移 0 的 10 字节仍含被覆盖的 A。继续接收 `32mC ESC[0mD`，核对合并行完整的 19 字节。切回 ANSI 后应显示红色 B、绿色 C 和默认色 D。整个过程只订阅一次，键盘发送恢复关闭，按键不产生写入。此处空格仅用于分隔示意，ESC、CR 各占一个字节。

## ANSI 基础序列（TERM-01）

[#1866](https://github.com/YanChao001/serial-workbench/pull/1866) 用 `terminal page aligns` 在 1120 × 740 中英文窗口对比收发调试和独立终端的工具栏四边。左侧未连接、右侧连接和开启键盘输入后分别核对 7、8、10 个可见按钮的中心线，屏幕与统计区连续。Esc 关闭搜索归还焦点。返回收发调试保留侧栏位置、原会话和草稿，再进终端键盘发送已关闭，受控对端未收到数据。

运行 `pnpm test:ui e2e/browser/framing-tool.spec.ts -g "terminal page aligns|direct tool routes|dedicated workspace pages"`。在同一窗口从收发调试切到终端，核对工具栏高度、左右边界和控件中心。深浅主题下屏幕与统计之间无异色条，仅切页时发送字节为零。

[#1810](https://github.com/YanChao001/serial-workbench/pull/1810) [独立终端工具栏](../../e2e/browser/framing-tool.spec.ts)在 1120 × 740 下七个控件垂直居中。在 420 × 640 下保留展开的侧栏，未连接时用「发送按键」或 Send keys。英文工具栏从三行缩到两行，默认终端从 17 行增至 18 行。中英文下历史与搜索同排靠右，Enter 打开，Esc 关闭并归还焦点。

[固定屏幕回归](https://github.com/YanChao001/serial-workbench/pull/664)分别整包输入和跨 ESC、CSI 参数切成七段。切块时先确认第 4 行显示 `old`，再清屏。清除默认制表位并在第 5 列设位，首行应为 `A   B`。保存光标与红色属性、跨行移动、覆盖并擦除行尾后，第二行显示红色 `RS` 和恢复默认颜色的句点，第三行只剩 `X!`，第四行为空。切到 HEX 逐字节核对原始 RX，包含已擦除的文字和全部控制序列。全程无发送。

运行 `pnpm test:ui e2e/browser/ansi-interactions.spec.ts e2e/browser/ansi-screen.spec.ts --workers=1 -g "ANSI fixed screen|ANSI soft wrapping|ANSI and HEX|ANSI screen interprets"`。全屏应用及尺寸事件重放按 TERM-02 单独验收。

## 全屏与尺寸回放（TERM-02）

在 ANSI 历史中查看当前列数 × 行数，选择“导出 ANSI 回放”。用支持 [asciicast v2](https://docs.asciinema.org/manual/asciicast/v2/) 尺寸事件的播放器打开 `serial-workbench-ansi.cast.txt`，需要文件关联时去掉末尾的 `.txt`。文件包含当前连续段送入终端的解码内容，包括已擦除文字和控制序列。仅回放可信来源，分享前检查敏感信息。键盘输入、本地回显和 TX 不进入文件，对端发回的回显属于 RX。

首帧记录初始行列，后续输出与尺寸按本地显示时间排序。授权向对端报告尺寸与导出相互独立。接收缺口、来源替换或重建终端后重新计时。若原始事件保留范围短于显示历史，回退到显示历史重建。超过 16,384 个记录点或 8 MiB 时提示超限，不导出残缺文件。需要设备原始时序和字节时使用[原始录制](./logging.md)。

用 `pnpm test:ui e2e/browser/ansi-interactions.spec.ts --workers=1 -g "ANSI replay follows|ANSI reports local"` 核对备用屏、固定标题与滚动区、恢复主屏、调整窗口、缺口及零发送。用 `pnpm exec vitest run stream-long-record.test.ts` 核对跨批次多字节字符、事件上限和原始范围。浏览器用例在独立页面将实际导出文本交给 `asciinema-player` 3.19.0，按录制时间核对缩放前后的行列、备用屏标题、滚动区末行和退出后的主屏。播放器仅用于测试。[Linux 定向预检](https://github.com/YanChao001/serial-workbench/actions/runs/51086489958)已通过独立回放、三种全屏应用交互和[固定窗口跨比例行数检查](./desktop.md#跨屏窗口尺寸ux-04)。

在隔离的 Linux 环境安装 `htop`、`kconfig-frontends-nox` 和提供 `script` 的 util-linux，运行 `SWB_TEST_CURSES=1 pnpm test:ui e2e/browser/ansi-interactions.spec.ts -g "htop|menuconfig"`。也可用[原生预检](../testing.md#原生预检)的 `linux-terminal` 同时检查 Vim 和独立回放。

- htop 只显示自身进程。按 `h` 打开帮助，空格返回，按 `q` 退出并恢复主屏。
- menuconfig 读取测试目录中的单项 Kconfig。按 `y` 启用选项，连续按两次 Esc 后确认保存，核对勾选状态、配置文件与主屏。两个应用均按工作台初始行列启动，不覆盖运行中 PTY 缩放。

### Vim、鼠标与链接（TERM-02、TERM-11）

[#1661](https://github.com/YanChao001/serial-workbench/pull/1661) [实时 OSC 8](../../e2e/browser/ansi-interactions.spec.ts)从合法链接直接切换到含用户信息的网址，在第二个引导符中间分包。新文字保留绿色，不继承上一个网址或链接下划线。点击它不打开、不发送。文件地址同样显示普通文字。设备设置的下划线仍可见，切换 HEX 后原始字节完整。[逐字符拆包](../../src/features/workbench/ansi-links.test.ts)同时覆盖两种 OSC 引导符与其他控制序列。

[#1658](https://github.com/YanChao001/serial-workbench/pull/1658) [切窗回归](../../e2e/browser/ansi-interactions.spec.ts)在对端启用 `1002` 和 `1006` 后按住 Enter 和鼠标左键。模拟窗口失焦，输入框仍是当前元素。此前已发的回车和按下各保留一次，后台按键、点击和返回前台后的旧重复键、拖动、松开均不追加字节。重新按 `x` 再单击应收到 `78` 和一对按下、松开报告。原生跨窗焦点另验。

设置 `SWB_TEST_VIM=1` 后运行 `pnpm test:ui e2e/browser/ansi-interactions.spec.ts e2e/browser/capture-tail.spec.ts --workers=1 -g "real Vim|negotiated mouse|OSC 8"`。Windows 使用 Git 自带的 `C:/Program Files/Git/usr/bin/vim.exe`，Linux 完整浏览器任务准备并启用 Vim。未启用时跳过真实编辑器用例。

[独立 Vim 对端](../../e2e/browser/terminal-peer.ts)通过管道读取工作台发出的按键和鼠标报告。按当前行列启动空白编辑器，在备用屏点击第三行，用 `rZ` 改首字符，按 `G` 跳到第 80 行，退出后恢复原屏。只转发逐字节核对过的输入。此场景只验证初始行列与交互，运行中调整 PTY 尺寸另验。

鼠标须经对端协商、用户开启并聚焦。模拟点击、失焦点击和按修饰键选区不得发送。实时 OSC 8 只响应显式激活并走宿主外链入口，录制中的链接保持纯文本。

## 尺寸上报（TERM-03）

[#1626](https://github.com/YanChao001/serial-workbench/pull/1626) [短窗布局调整后](https://github.com/YanChao001/serial-workbench/actions/runs/52048732194)缩小终端仍保留原来的 24 行。终端内容不再决定接收区最小高度。[Linux 预检](https://github.com/YanChao001/serial-workbench/actions/runs/52049954597)在 `65fc2d66` 验证 Vim 缩放重绘、htop、menuconfig、鼠标、固定视口和回放。联查[短窗工具栏](../../e2e/browser/panel-dock.spec.ts)无重叠。

**配对 PTY。** 在 Linux 或 macOS 本机创建[受管配对](../architecture.md#虚拟串口对conn-11)，工作台打开 A，外部终端程序使用 B。在 ANSI 视图开启键盘输入，选择「调整配对 PTY 尺寸」。首次启用先探测 B；若尺寸不符，窗口稳定后按当前行列调整。界面显示的是内核读回值，不能据此判断程序是否完成重绘。关闭后不再跟随窗口，重新连接需再次启用。

原生控制与持续 CSI 上报互斥，切换前先关闭当前方式。B 被 Host 会话或工具占用、会话变更或读回不符时，停止调整，不写入终端字节。普通串口、远程连接和回放不提供此开关。

- `pnpm test:ui e2e/browser/ansi-interactions.spec.ts -g "paired PTY|ANSI reports local"` 核对探测、调整、关闭与零发送。
- 在 Unix 上用 `cargo test --locked -p serial-workbench-host --test virtual_serial_pairs` 验证真实 Host 的授权、代次、修订、忙端和独立从端读回。用 `cargo test --locked -p serial-workbench-host --lib device::serial::pty_pair::tests` 验证双向选择、零字节和旧实例失效。

[Linux x64](https://github.com/YanChao001/serial-workbench/actions/runs/49738439090) 与 [Apple Silicon](https://github.com/YanChao001/serial-workbench/actions/runs/49738476292) 在同一候选 `935e407c` 上通过上述两组原生测试。两端读回验证内核尺寸，应用重绘另见下文的 Vim 实测。

[#1838](https://github.com/YanChao001/serial-workbench/pull/1838) [独立终端尺寸查询](../../e2e/browser/ansi-interactions.spec.ts)使用固定高度的底栏。原先 760 × 560 窗口收到查询后少一行，实际回复也少一行。现按查询前的行列数比对中英文窗口与受控对端收到的字节。回复后焦点落在本机写入状态，按住回车再遇新查询或按住按钮后撤权均不补发。内嵌终端仍在原按钮回复。

**单次回复。** 开启键盘发送后，对端发来 `CSI 18 t` 时显示查询提示。点击「发送一次尺寸」按当时的行列回复一次。分片查询可识别，多余参数、历史重放和设备设置窗口的请求不能触发回复。撤销键盘授权、接收缺口或 TX 暂停后旧提示失效。用 `pnpm test:ui e2e/browser/ansi-interactions.spec.ts --workers=1 -g "CSI 18t|size queries expire"` 复验。

**持续上报。** 仅对已约定接收 CSI 行列报告的对端开启键盘发送和“发送 CSI 窗口尺寸”。当前尺寸显示为列 × 行，发送顺序是行、列。以 80 列 24 行为例，字节为 `ESC [ 8 ; 2 4 ; 8 0 t`（不含空格）。开启时及调整窗口稳定后发送，连续调整合并到最后一次。收到设备发来的窗口操作序列不自动修改窗口或回送。

[写入状态](https://github.com/YanChao001/serial-workbench/pull/669)只在当前授权下收到成功的 TX 接受回执时更新。Host 写入成功不能证明对端已重排。关闭后再开启相同尺寸，旧回执不能点亮新状态。按键与尺寸混合写入时，部分成功仍停止键盘发送。用 `pnpm exec vitest run ansi-keyboard.test.ts` 和 `pnpm test:ui e2e/browser/ansi-interactions.spec.ts --workers=1 -g "reports local window"` 复验。另用 `pnpm test:ui e2e/browser/ansi-interactions.spec.ts --workers=1 -g "full-screen peer"` 验证约定的对端。测试只从实际发送流读取行列，回传备用屏标题与等宽页脚，核对初始、缩小、放大及退出备用屏后的内容。

Linux 同一用例通过 [PTY 夹具](../../scripts/fixtures/ansi-size-peer.py)把三份报告按顺序应用到同一个私有伪终端，从另一端读回尺寸。需要 Python 3，其他系统只跑受控对端。此处由测试对端翻译 CSI，收到字符尺寸查询只说明对端请求这次回复。[Linux 预检](https://github.com/YanChao001/serial-workbench/actions/runs/49734753669) 用同一夹具的 `--vim` 模式启动真实 Vim。工作台初次上报、缩小和放大后，核对倒数第二行状态栏中 Vim 自己读取的 `&columns` 与 `&lines`，退出后恢复主屏。用 `linux-terminal` 复验。此处应用重排由对端翻译 CSI 触发。

## 键盘映射（TERM-04）

[切窗](#vim鼠标与链接term-02term-11)结束本轮长按。前台恢复后，原会话的键盘发送开关保持原值。

在 ANSI 工具栏打开“终端键位”，核对终端聚焦时仍由应用处理的命令及当前绑定。未授权时按键不发送。开启键盘发送时，终端先解除只读再接收焦点。Shift+Tab 离开后收包不得抢回焦点。上键应发 `ESC [ A`，收到 `ESC [ ? 1 h` 后改发 `ESC O A`（均不含空格）。F2、Ctrl+A、Alt+X、Tab 分别发送 `ESC O Q`、`01`、`1B 78`、`09`，后三项为十六进制。

**跨控件回车（UX-02、UX-14）。** 按住 Enter，再把焦点移到「发送一次尺寸」或 Shell 插入按钮。重复按键不得应答尺寸或插入命令。松开后重新按下，尺寸只回复一次，焦点留在按钮上。两窗口同时收到尺寸请求时，仅前台窗口公告，查找焦点和未发草稿保持不变。

**输入法与查找。** 开启键盘发送，在终端开始组字。即使 F4、上键和回车没有组字标记，也应保持焦点且零写入。结束组字后再按上键，核对预期字节。[ANSI 查找](../../e2e/browser/ansi-interactions.spec.ts)命中两处后，分别模拟组字标记、键码 229 和长按，Enter 不跳转，Esc 不关闭。另在组字期间按未标记的回车，确认浏览器没有提交查找表单。结束后用 Enter 和 Shift+Enter 前后切换，Esc 退出并返回查找入口。

[浏览器](../../e2e/browser/ansi-screen.spec.ts)按住 F1 打开帮助，按 Escape 回到终端，继续按住 F1 不重开帮助、不发字节。在终端内按住方向键或 Enter 可重复发送。按住 Enter 取消粘贴，或按住时移出焦点再返回，均不得追加回车。Shift+Tab 回到键盘开关后不再转发。另在[原生工作台](../../e2e/specs/workbench.mjs)用 Virtual Echo 从按键前的事件游标开始，核对接受的 TX、回显 RX、帮助关闭后焦点和未发送草稿。内嵌 WebDriver 派发的合成方向键必须零写入。隔离 CI 确认前台窗口属于本次工作台进程后，以系统级按键核对上键和 F2、Ctrl+A、Alt+X 的回显。无系统按键权限时记录跳过，不能计作原生收发通过。

[浏览器键盘与模式](https://github.com/YanChao001/serial-workbench/pull/672)和[原生焦点与回显](https://github.com/YanChao001/serial-workbench/pull/678)已分层验证。隔离桌面 [Linux](https://github.com/YanChao001/serial-workbench/actions/runs/49630362028/job/152849488005)、[Windows](https://github.com/YanChao001/serial-workbench/actions/runs/49633558646/job/152860969495)、[Apple Silicon](https://github.com/YanChao001/serial-workbench/actions/runs/49633879233/job/152862130954) 和 [Intel Mac](https://github.com/YanChao001/serial-workbench/actions/runs/49640919813/job/152887303249) 分别核对接受的 TX 和回显 RX 均为 `1B 5B 41 1B 4F 51 01 1B 78`。这些结果来自不同候选，仅用于 TERM-04 的软件验收。

## Shell 环境（TERM-12）

[#1836](https://github.com/YanChao001/serial-workbench/pull/1836) [独立终端工具栏](../../e2e/browser/framing-tool.spec.ts)。1400 × 924 中文和 900 × 680 英文开启键盘发送后仍为一行。输入设置和 Shell 各自浮出，Esc 回到原按钮。鼠标报告、窗口尺寸和本地回显按需启用。启用的选项在按钮上有标记，悬停可核对名称。收到尺寸请求才显示单次回复，关闭键盘发送并重开不恢复先前授权或请求。

[受控终端](../../e2e/browser/ansi-interactions.spec.ts)在 440 × 470 下关闭再打开 Shell，检查 TERM、行列与发送目标。三项输入选词期间按住插入再取消候选，原命令不变，零写入。独立插入只写一次预览字节，末尾无回车，焦点回到屏幕。嵌入式 ANSI 保留原先就地展开的设置。真实对端和系统输入法另验。

仅在当前会话的空 POSIX shell 提示符处使用。开启键盘发送，选择真彩色，设置 `screen-256color`、37 行、112 列。预览应为 `export TERM=screen-256color COLORTERM=truecolor LINES=37 COLUMNS=112`。无效名称或越界尺寸禁用插入。在输入框按 Enter 不发送。点击或按住 Enter 插入，只发送预览内容。焦点回到终端后松开再按 Enter 才追加 CR。

[浏览器用例](../../e2e/browser/ansi-interactions.spec.ts)核对发送字节、留空跟随屏幕及冻结后关闭入口。`ANSI shell validates` 覆盖中英和窄窗。粘贴 64 个 `x` 再接分号、跨行名称、`12a4`、`1e2`、单独的减号及跨行数字，均须标出无效字段、撤掉预览并禁用插入。修正后用鼠标和方向键各加一行，Esc 回到入口，重开保留本次编辑。核对预览完整、目标可读，会话换代关闭入口，全程零写入。[组件测试](../../src/features/workbench/ansi-shell-controls.test.tsx)另查组字、步进边界与入队失败后的重试。

另在 Git Bash 的 POSIX 模式执行上述命令，由子进程读取四个变量，再切换到单色、24 行、80 列，确认依次得到 `vt100`、空值、`24`、`80`。普通 UART 不自动协商这些变量，入队提示不代表对端执行成功。

## 接收换行与发送行尾（TERM-08）

在 ANSI 终端的显示选项中切换 LF 回到首列。向同一会话输入 `AB\n` 和跨行长文本，第二行首个字符应在第 1 列与第 3 列之间切换。屏幕按宽度折行，切回 HEX 仍逐字节等于原始输入。显示设置不改变发送草稿、行尾或[原始录制](./io.md)。

发送区打开“发送校验”查看最终发送字节。每页 64 字节，默认显示末页。用草稿 `A` 分别选择 CR、LF 和 CRLF，预览与实际提交依次为 `41 0D`、`41 0A`、`41 0D 0A`。启用校验后核对编码、行尾和校验字节的顺序，范围无效时撤下预览。翻页不修改草稿或触发发送。

[软件验收](https://github.com/YanChao001/serial-workbench/pull/661)用 `pnpm test:ui e2e/browser/ansi-interactions.spec.ts e2e/browser/ansi-screen.spec.ts e2e/browser/command-library.spec.ts --workers=1 -g "ANSI soft wrapping|ANSI screen interprets|predefined commands expand"`。分页、UTF-16LE 与无效范围用 `pnpm exec vitest run send-panel.test.tsx send-checksum.test.ts text-encoding.test.ts`。独立设备接收留待实机验证。

## 本地回显与彩色导出（TERM-09、TERM-13）

[#1890](https://github.com/YanChao001/serial-workbench/pull/1890) 用[独立终端](../../e2e/browser/ansi-interactions.spec.ts)的 `terminal local echo` 在深色中文和浅色英文分别输入 137 字节。1120 × 740 下开启回显前后搜索按钮、统计区位置不变，长命令两行可读。缩至 420 × 460，末尾 `END` 无需补按键即可看见。关闭键盘后回显清空，恢复原屏幕尺寸。模拟端仅收到键入的字节，设备屏保留 `READY>`，统计区延续屏幕底色。

[同会话验收](https://github.com/YanChao001/serial-workbench/pull/658)用 `pnpm test:ui e2e/browser/ansi-interactions.spec.ts --workers=1 -g "ANSI local echo|across theme changes"`，编辑和长度边界用 `pnpm exec vitest run ansi-local-echo ansi-keyboard`。

- **本地回显。** 开启键盘后手动启用回显，在标明本机来源的区域核对键入、退格和换行。对端返回相同文字时，设备输出仍可见。彩色导出包含设备返回的内容，排除仅在本地输入的尾部。停用键盘、冻结、暂停发送或更换串口配置后，本地文本应清空。恢复发送后重新开启回显，初始内容应为空。
- **颜色。** 同一会话只输入一次色样。从浅色切换到深色，再从深色起始独立复验反向切换。基础红色随主题变化，索引色 196 和 21 分别保持红色前景和蓝色背景，真彩色前景和背景分别为 `#123456` 和 `#1C4264`。核对两次独立导出的 SGR 颜色、可见文本和末尾复位，链接地址不进入文件。全程保持一次接收订阅且没有写入。

## ANSI 历史与搜索（TERM-15、TERM-16）

[#1837](https://github.com/YanChao001/serial-workbench/pull/1837) [回滚上限与行号](../../e2e/browser/ansi-interactions.spec.ts)在独立和内嵌终端各接收 240 行。选词中按下按钮、松手前确认或取消、关闭再打开均未保存或跳转，仍能定位首行。明确应用 10 行后仅保存一次，焦点留在上限框，设备零写入。独立终端在 500 像素宽时裁剪前后历史按钮等宽，浮层内可查生效值和裁剪提示。

[#1835](https://github.com/YanChao001/serial-workbench/pull/1835) [独立终端](../../e2e/browser/framing-tool.spec.ts)在 440 × 440、中英大字号下展开搜索，原来屏幕从 10 行缩到 2 行。改用按钮浮层后，搜索与历史相互切换，屏幕保留 34 × 10，按钮不移位，历史内容可纵向滚动。Esc 回焦，重开保留查询。另验 1120 × 740 七个控件居中、420 × 640 右侧同排。

[受控会话](../../e2e/browser/ansi-interactions.spec.ts)启用键盘发送，键入 READY，回车定位第二处后收起浮层。保留命中选区，下一次接收后清除，零写入。收发调试里的 ANSI 仍内嵌展开，关闭清除搜索选区。

[#1727](https://github.com/YanChao001/serial-workbench/pull/1727) [屏幕搜索](../../e2e/browser/ansi-interactions.spec.ts)用正则定位第二处 `X43`，输入拼音候选再取消仍显示 `2/2`，下一次 Enter 回到首项。浅色原有选区叠在白底上无色差，现与深色一起按截图比较选区及旁边空白。提交新词才移除旧命中，Esc 回到搜索入口，全程零发送。[延迟查询](../../src/features/workbench/ansi-search-controls.test.tsx)另验候选不撤销在途请求。

[#1618](https://github.com/YanChao001/serial-workbench/pull/1618) [ANSI 屏幕搜索](../../e2e/browser/ansi-interactions.spec.ts)中，原生长度限制曾丢弃正则末尾的左括号，错误显示命中两处。现在按 1024 个 UTF-16 码元校验完整输入，超出时清掉原匹配、说明限制并停用搜索和翻页。另验[撤销等待、旧结果迟到与刚好达到上限](../../src/features/workbench/ansi-search-controls.test.tsx)。

[#1615](https://github.com/YanChao001/serial-workbench/pull/1615) [历史设置](../../e2e/browser/ansi-interactions.spec.ts)粘贴分行数字后不能应用上限或跳行，原值仍有效。[原事件定位](../../e2e/browser/receive-context.spec.ts)同样保留分隔，回车提示位置无效。

[浏览器验收](https://github.com/YanChao001/serial-workbench/pull/657)用 `pnpm test:ui e2e/browser/ansi-interactions.spec.ts --workers=1 -g "ANSI history|ANSI screen search"`。

- **回滚。** 上限默认 3,000 行，允许 0 到 50,000。设为 12,500 后接收 12,000 行，分别跳到第 6,001 行、首行和末尾。冻结期间继续接收，恢复后显示新增行。搜索首行后把上限降到 10，核对淘汰提示、旧结果失效和重新搜索无匹配。切换备用屏幕检查当前范围。刷新后恢复上限，新会话不带入旧屏幕。磁盘录制从录制列表单独打开。
- **查找。** 屏幕搜索连接软折行，保留硬换行边界。正则匹配后用 Enter、Shift+Enter 和前后按钮循环跳转。Esc 清除高亮并把焦点还给入口。重新打开保留查询。切换备用屏幕后旧高亮消失，被覆盖的文本仍可从原始字节搜索找到。
- **长按与回焦。** 用[中英文回归](../../e2e/browser/ansi-interactions.spec.ts)的 `ANSI history keeps held Enter` 检查从终端按住 Enter 移到上限输入框、回放导出、彩色导出和下一处匹配。上限应保持 3,000，结果停在 1/2，不写偏好、不导出、不发串口数据。组字时不提交，Esc 收起对应区域并回焦入口。重开历史保留未应用的输入。超过上限显示有效范围，调低时提示较早回滚行可能丢失。松开后独立按 Enter 只保存一次。
- **导出重试。** 让回放保存暂缓，两处导出都应暂不可用，焦点留在原按钮。模拟失败后在回放入口显示错误，重试成功清除。分别核对回放文件和当前彩色屏幕文件。复查窄窗折叠入口与前后匹配按钮的排列。
- **晚结果。** 用 `pnpm exec vitest run ansi-search-controls stream-search-client client-settings` 核对查询变更、关闭面板和更换终端后的取消、选区归属及回滚偏好边界。旧任务迟到时不得滚动当前屏幕或覆盖新匹配。

## 不可信终端序列（SEC-08）

[#1660](https://github.com/YanChao001/serial-workbench/pull/1660) [实时终端](../../e2e/browser/ansi-interactions.spec.ts)的链接入口在宽窗与历史、搜索同排。展开后长地址在 410 像素窗口内换行。按 Esc 收起并返回标题。组字期间模拟未标记回车、按住 Enter 从标题移到链接，均不打开。松开后独立回车、单击与中键各打开一次。共用控件另验[深浅色更新说明](../../e2e/browser/update-notes.spec.ts)与[浏览器访问](../../e2e/browser/browser-access.spec.ts)，后者只打开当前有效的地址。外链请求由测试对端记录。

实时与历史记录都沿用工作台的 ANSI 和 HEX 入口。夹具使用合成字节，在正常窗口和窄窗口核对显示、滚动范围、可见焦点与原始内容。实时 OSC 8 只在用户主动激活后通过宿主 HTTP(S) 策略。相同记录出现在录制标签和回放时保留文字与颜色，终端链接列表和链接激活动作都关闭。查看录制的 HEX 或原始字节时，控制指令仍可按数据读取。

在录制尾部和回放中混入 OSC 52 读写、OSC 1337 文件请求和 CSI 查询。与实时接收一样，检查浏览器剪贴板及原生调用测试入口、外链、文件保存和发送均无新增动作。切换标签的路由持久化单独处理。显式保存彩色快照时只写渲染文字与 SGR 颜色，显式复制继续复用已有剪贴板授权。窗口宽窄验证沿用现有工作台布局与控件，历史标签保持原展示位置。

```sh
pnpm test:ui e2e/browser/ansi-interactions.spec.ts e2e/browser/ansi-screen.spec.ts e2e/browser/capture-tail.spec.ts e2e/browser/replay-layout.spec.ts --workers=1
```

[软件验收](https://github.com/YanChao001/serial-workbench/pull/876)覆盖 Windows 无头 Chromium 420×640 的录制尾部、1240×760 的录制回放和实时终端。主动保存只收到一次文本导出调用。运行 `cargo test --locked -p serial-workbench-host --test capture_api_host replay_search_host::imported_terminal_sequences_preserve_bytes_without_granting_access -- --exact` 验证外部 SWBC。即使 RX 声明本机身份、观察者 ID 和权限，观察者仍需显式获得来源读取权，授权后读出的原始字节与导入内容一致。实际 WebView、四目标和安装环境另按[桌面边界](../testing.md#桌面边界)复验。

## 状态栏与运行状态（UX-06）

在 440 px 窗口打开具备会话指标权限的 Virtual Echo。底栏收发字节数统计当前显示的数据，冻结和过滤后仍按视图计算。用键盘聚焦底栏的「运行状态」，按 Enter 查看 Host 的会话累计量和速率，按 Escape 关闭并回到入口。未打开详情时不额外轮询。会话累计量跨重连保留。撤权、读取失败或指标来自其他 Host、实例或会话时，清除对应旧值并显示不可用。下一次有效采样应恢复显示。用 [m1b-observability](../../e2e/browser/m1b-observability.spec.ts) 核对窄窗、显示口径和焦点。

**采样等待和读数时效。** [#1545](https://github.com/YanChao001/serial-workbench/pull/1545) 用 `pnpm test:ui e2e/browser/m1b-observability.spec.ts -g "runtime status|session metrics display|driver line reports"` 核对中英文和深浅色。360 px 中文窄窗分别挂起首次和后续会话采样。首次显示加载中，主机内存可独立读取。首个样本到达后，核对设备、更新时间和首屏收发速率。后续请求超过一个采样间隔时，将 222 B/s 标为上次采样，仍只等待原请求。返回 567 B/s 后提示消失。失败时清除对应读数。权限不足时原位说明授权后自动恢复，其他无效样本提示自动重试。同一故障连续采样只记一轮日志，不重复弹窗。核对关闭后的焦点。宽窗同时对照收发值，短窗用键盘滚动查看主机缓冲区峰值。

**指标与排障（PERF-10）。** 在 440 px 窄窗从底栏打开「运行状态」，Tab 到「检查缺口」，Enter 应直接进入「丢数据」并聚焦问题选择框。核对[最近分帧页](../../e2e/browser/framing-tool.spec.ts)仍属于当前会话，撤销接收权限后隐藏快捷入口和旧统计。由诊断返回指标，再进入「录制」。360 px 下按钮换行，无横向溢出。「回放与修复」打开选源页，未选文件前校验不可用，不触发文件选择或写入。Escape 返回最初的底栏按钮。[局域网录制](../../e2e/browser/lan-access.spec.ts)不显示本机修复入口。

**独立恢复。** 在上述窄窗中让 `session.metrics` 返回 `PERMISSION_DENIED`，旧累计量和 222 B/s 应消失，Host 内存仍显示 104.86 MB。恢复会话采样，同时让 `host.metrics` 返回其他实例的结果。会话显示新累计量和 444 B/s，Host 内存应清空并提示不可用。恢复正确实例后核对精确值 110,000,000 B，关闭弹窗后焦点回到底栏。此处使用受控响应。真实 Host 的[撤权与退出](./lan.md#多客户端写入仲裁net-11)另验累计字节。

**波特率与帧格式。** 线路参数来自当前会话的 Host 快照，如 `115200 / 8N1`。变更待确认时只显示提示，确认后更新参数，不重启指标轮询。断线、会话换代、无线路配置能力或会话采样失败时隐藏参数。用[状态面板测试](../../src/features/workbench/metrics-panel.test.tsx)核对换代、改参和采样次数。

**按协议查看帧数。** Host 未提供会话累计帧数时，运行状态始终显示「不可用」。已登记分帧动作且可读取当前会话时，另外提供「协议分帧」入口，撤权后隐藏。进入时不自动扫描。手动扫描显示[本页帧数与未成帧字节](./protocols.md#通用分帧proto-01)，重复扫描、翻页和换规则均不累加到会话计数。用 [420 px 窄窗和长帧用例](../../e2e/browser/framing-tool.spec.ts)核对键盘进入、两次扫描均为两帧和两字节未成帧、零发送及关闭后的焦点。签名解析器的会话授权与原始来源另由 [Host 分帧测试](../../crates/host/tests/client_parity/reference_framing.rs)覆盖。

**写入错误计数。** 受控时钟推进到写入期限后，检查运行状态中的 `txWriteErrors`。后端及时返回取消并归为 `WRITE_TIMEOUT`，或 150 ms 清理期结束后由 Host 结算超时，两种情况都只计一次。用户主动取消不算写入错误。未确认范围仍按未知字节统计，迟到结果不再追加计数。见[设备线程测试](../../crates/host/src/device/sessions.rs)与[会话指标测试](../../crates/host/tests/session_observability.rs)。

## 接收区右键操作（UX-08）

[#1758](https://github.com/YanChao001/serial-workbench/pull/1758) 在[320 × 680 英文浅色窗](../../e2e/browser/receive-history.spec.ts)保留侧栏，按 Home 回看首条，再按 Shift+F10 复制文本。原反馈使宽 184 像素的状态行需要 211 像素。复验提示在统计行上方，回到最新按钮完整可见且位置不变。提示消失后焦点和首条可见记录不变，按 Enter 恢复跟随，全程零发送。[接收菜单](../../src/features/workbench/stream-context-menu.test.tsx)另验样本失效与撤权再授权后不恢复旧提示。

[#1657](https://github.com/YanChao001/serial-workbench/pull/1657) 在 410 × 520 中文深色窗口中选 `4F 4B`，按 Shift+F10，[接收菜单](../../e2e/browser/receive-context.spec.ts)在选区下方显示。无选区时跟随焦点行。选「复制为」，按 ← 或 Esc 回到上级，长按 Esc 和组字不连退。再按 → 选 HEX，独立确认后仅复制一次。撤销读取权限应收起两层并回到接收区，不复制、不发送。恢复授权后旧菜单不自动打开。

**逐行操作（UX-02／10／14）。** 在文本或 HEX 接收区按 Enter 暂停跟随，聚焦可见的定位结果，没有定位结果时从首个可见行开始。上下键逐行移动，Shift+F10 打开菜单，关闭后回到原行。再按 Esc 返回接收区，按 End 回到最新。非空选区仍可直接打开菜单，旧的折叠光标不能代替焦点行。用 `receive-context.spec.ts` 的只读分片报文和 `receive-history.spec.ts` 的 600 条记录验证复制、定位、回焦和零发送。

消息型连接无选区时，右键非空 RX 报文，点「复制整条报文为 HEX」。从留存的原始分片重组，最多 65,536 字节。缺片、来源或配置变化时不复制部分内容。核对只读会话也能复制，剪贴板只含该条正文，发送区与 TX 记录保持不变。

在接收记录或准确的 HEX 字节选区打开上下文菜单。右键从指针打开，键盘从当前选区或聚焦的记录打开。菜单依次提供复制格式、发送选区预览、时间书签、在此分屏。发送不可用时，菜单和预览项通过同一条说明提示缺少 HEX 选区、当前无可写会话或目标已变化。用右键和 Shift+F10 分别核对，切回原目标仍须重选。

- **选区发送。** [#1561](https://github.com/YanChao001/serial-workbench/pull/1561) 核对端口、主机、会话和代次，预览显示原始事件、方向、字节范围及实际 HEX 内容。合并显示的记录中选择第二段，核对事件 4、`RX [2, 4)` 和 `0D 0A`。来源区间与发送回执分别核对。确认时重查留存字节与事件引用，失效则隐藏旧内容并禁止发送。切换会话、换代或失去权限后须重选。
- **键盘与回执。** 在 HEX 预览中按住 Enter，用 Tab 移到确认按钮，未松开前不可调用 `session.tx`。重新按下只发送一次，焦点移至「关闭视图」。360 × 320 下两个底部操作保持可见。排队后取消或结果未知时保留操作编号，核对首字节已接纳、末字节未接纳或结果未知，不自动补发。关闭后核对原草稿和接收区焦点。
- **撤销读取权限。** 冻结后分别打开选区发送、复制导出和数值解析，再撤权。正文和预览字节应隐藏，查找、导出和解析面板关闭。发送预览保留原因并禁用确认，恢复权限后旧预览仍不可发送。核对没有写入、复制或导出，恢复后的正文继续跟随。
- **书签与分屏。** 预览、书签和分屏都用选区首字节对应的源事件和原时间，覆盖多事件合并的 RX 行。书签按留存记录定位，清屏后不可用。分屏展开同一记录的文本和 HEX。只读回放保留复制、书签和分屏，拒绝写入。

运行 `pnpm test:ui e2e/browser/receive-context.spec.ts e2e/browser/command-sequence.spec.ts e2e/browser/replay-layout.spec.ts --workers=1` 核对合并行内的精确事件、预览、书签和分屏。共用回放夹具时，原始会话与回放会话使用不同标识。选中 `BCDE` 里的 `CD`，复制从偏移 2 开始，书签和分屏定位到原事件 42 的起点 1，不打开设备或写入。

**真实 Host 与内存对端。** 在根目录运行 `pnpm build:web`，将 `SWB_TEST_SELECTION_BROWSER_OUTPUT` 设为新的收据目录绝对路径。执行 `cargo test --locked -p serial-workbench-host --test device_runtime_host paired_browser_reconnect::paired_browser_confirms_cross_event_selection -- --ignored --exact --test-threads=1`。此项只用[测试目录与内存对端](../../crates/host/tests/support/paired_browser_reconnect.rs)，不枚举系统串口。

对端分两次送入 `AB` 和 `CD\r\n`。[无头浏览器](../../e2e/paired-browser-reconnect.mjs)跨事件选中 `BC`，复制与预览均为 `42 43`，预览指向第一条 RX，确认前零发送。确认后核对原草稿、焦点和接纳范围 `[0, 2)`。独立 Raw 连接核对两条连续 RX 和唯一的 TX 回执，对端只收到一次 `BC`。对照 `browser-receipt.json` 与 `host-receipt.json`。

[隔离产品布局](../contracts/runtime-distribution.md#安装布局与启动)可另跑完整的 `e2e/paired-browser.mjs`。仅运行[四目标配对专项](./lan.md#四目标浏览器工作台验收fut-08)时使用 `--fut-08`，不含选区复制与确认发送。

## 文本高亮规则（DISP-07）

[#1841](https://github.com/YanChao001/serial-workbench/pull/1841) [规则与试样](../../e2e/browser/receive-history.spec.ts)用 Chromium 输入法候选复验。接收“超时 42”后，在规则“超”后输入拼音 `shi`，再接收“超时 43”。确认前预览和两条接收记录都只突出“超”，确认后才同时突出“超时”。取消试样选词及按住移位、删除、添加时均不改顺序和数量。跨行粘贴保留原值，明确上移后再打开仍为新顺序。系统输入法另验。

[#1634](https://github.com/YanChao001/serial-workbench/pull/1634) [批次交接](../../src/features/workbench/use-stream-highlights.test.ts)分别从空视口和单条超限数据开始。挂起不含可匹配文本的规则校验，收到首行后再交回校验结果，不追加第二行。核对首行只补算一次，保留旧页淘汰和超限保护。[浏览器回归](../../e2e/browser/receive-history.spec.ts)另验编辑预览、退出、首行颜色和零发送。

**规则编辑**　[#1566](https://github.com/YanChao001/serial-workbench/pull/1566) 在 470 × 554 窗口复现编辑第 4 条时预览滚出视口、按住上移跳到第 2 条。现在只有规则列表滚动，按住上移停在第 3 条。8 条时添加按钮仍可见，移焦到删除按钮不会误删，主动删除后回到相邻表达式。360 × 412 窗口用 Tab 进入长预览，用 End 查看末尾。中文深色窗口复核加粗效果。

试样与表达式各输入 257 个 ASCII 字符，原值不变且输入框关联长度反馈。256 个字符完整匹配。全部样式关闭时提示选择样式，同次编辑开关颜色保留选色。无效正则的说明关联表达式输入框。无头测试另验控件延迟、加载失败后仍能关闭并接收、匹配超时恢复与零发送。原生输入法与颜色选取窗口另验。

在[接收历史回归](../../e2e/browser/receive-history.spec.ts)中高亮 `ERR`。选中整段 `INFO ERR 中文 42` 和末尾换行，再从末尾反选到第二个字母。普通复制和 Shift+F10 菜单「复制为文本」均应逐字符保留选区与换行。跨记录选择保留浏览器的分隔，关闭菜单回焦日志，全程不发送。

**键盘编辑（UX-02）。** 添加后直接输入表达式。用 Enter 或空格移动规则，焦点跟随同一条规则的方向按钮，到达首尾后转到表达式。移除规则后聚焦下一条表达式，删除末条时回到上一条，清空后回到「添加规则」。全程不发送数据。

[工作台回归](../../e2e/browser/receive-history.spec.ts)在中文深色窄窗检查试样中的「超时」是否加粗，英文窗口核对关键字、正则、颜色与排序。以 `ERROR code=42` 为例，关键字 `ERR` 优先时高亮 `ERR`、`OR`、`42`，正则上移后高亮 `ERROR`、`42`。试样仅用于预览，不写入收发记录。按 Esc 关闭面板，焦点回到显示选项。首个长记录页有 257 段匹配时显示前 256 段，下一页只有 1 段时清除超限提示，保留无效规则提示。

同一包先收到 `ER` 再收到 `R42`，正则 `ERR\d+$` 命中，追加 `X` 后失效。[#1623](https://github.com/YanChao001/serial-workbench/pull/1623) 将首次加载延迟 680 ms，仍应匹配短试样。共享的[搜索客户端](../../src/features/workbench/stream-search-client.test.ts)给线程最多 2 秒启动，未就绪不交付内容，取消即终止。线程就绪后才开始计算 500 ms 匹配预算。模拟已启动的线程不回应，追加 ` ERR` 后核对超时释放。超时后继续接收 `84`，修改正则后恢复两处匹配，全程单订阅、零发送。[缓存回归](../../src/features/workbench/use-stream-highlights.test.ts)核对翻页后丢弃迟到结果，清空后释放旧正文。

## 协议字节分色（DISP-08）

在分帧或只读回放的字段预览选择一帧。先显示完整 HEX，再显示可选字段及其说明。窄窗让十六进制段和字段按钮自然换行，详情置于字段之后。宽窄版均可用键盘选择字段，详情显示值、原始字节、半开区间和适用的位范围。原始帧沿用数据源偏移，构造预览从 0 计数。

定义中的校验类型与名称为 `header`、`address`、`length`、`payload`、`checksum` 的字段提供初始颜色。用户可为当前定义选定展示角色。任意名称的字段默认保留普通字节颜色。重复点击共享字节轮换位字段，也可直接点字段按钮。解析失败后保留可读的完整原始 HEX。选中字段按钮后，辅助技术可读取对应详情。切换帧后清除旧详情，重新解码时保留当前定义的展示角色和所选字段名，用新帧重新计算范围和读数。修改定义会重置角色与选择。

[软件验收](https://github.com/YanChao001/serial-workbench/pull/655)用 `pnpm exec vitest run protocol-byte-map` 核对共享字节 `12` 的高四位 [4, 8) 为 1、低四位 [0, 4) 为 2。位范围相对字段，字节范围相对数据源。用 `pnpm test:ui e2e/browser/replay-layout.spec.ts e2e/browser/framing-tool.spec.ts --workers=1 -g "replay protocol colors|the workbench scans only visible"` 核对明暗主题下五类字节与字段同色、420 和 1240 像素宽度的键盘操作、只读切帧、未覆盖字节及错误定义回退。

[来源与读数回归](https://github.com/YanChao001/serial-workbench/pull/1485)在分帧中将原始 `41 0A` 的 `[7, 9)` 与生成 `42 0A` 的 `[0, 2)` 对照，再次改值后字节图回到原始帧。回放中连续点击 `A5`，核对高低四位分别为 10、5，按向右方向键进入校验字段，核对实际 `09` 与期望 `B0`。标定越界时核对原始码值和版本。[长帧](../../e2e/browser/protocol-field-edits.spec.ts)在 420 × 610 下用 End 滚到完整输出末尾，再用 Enter 定位 `[4095, 4096)`，保持字段按钮焦点且零发送。

## 静默分帧（DISP-09）

[#1568](https://github.com/YanChao001/serial-workbench/pull/1568) 在接收静默间隔下拉框按 Enter、Home 到 1 ms，Esc 取消后仍为 100 ms，焦点回到下拉框。改成 10 ms 后，在 360 px 窗口用 Shift+F10 依次查看 `AB`、`CD` 的行时间详情，分别显示 100 ms 和 10 ms，接收时间分别取 B 和 D。Esc 回到对应行。中文窄窗用右键核对原阈值。带独立消息边界的分片不显示静默间隔。

[无头工作台](../../e2e/browser/receive-history.spec.ts)先用默认 100 ms 间隔接收相隔 50 ms 的 A、B。改为 10 ms 后依次接收 C、D、E、F，相邻间隔为 9,999,999、10,000,000、10,000,001 ns。核对四包 `AB`、`CD`、`E`、`F`，长度为 2、2、1、1 字节，时间分别取 B、D、E、F。旧包保留原阈值，订阅数仍为一。核对 Host 收块来源、1,000 ns 分辨率与 USB 合块提示。

[协议示例](../../scripts/reference-framing.test.mjs)从 C 开始跨页读取，在 D 后翻页。核对 `CD` 和 `E` 的源事件和原字节范围。接收区已显示的 `F` 在扫描结果中仍为 1 字节未完成尾段。这组纳秒差值只用于测试边界比较，实际可观测的间隔受来源精度和 USB 合块影响。

## 接收选区导出（DISP-20）

**范围与回执**　[#1563](https://github.com/YanChao001/serial-workbench/pull/1563) 在 360 × 395 窗口复验 1028 字节选区。预览超过三行会注明截取范围。保存按钮常驻，SVG 显示当前页码，末页只写入 4 字节。HTML 按钮显示保存全部两页，夹具核对首尾内容和转义。按住回车移到按钮不会触发保存。组件测试模拟桌面取消后保留选择、等待期间关闭再打开时隔离上次回执，浏览器只提示已请求下载。此次未调用系统保存窗口或重跑真配对。

从接收区的 HEX 或 ASCII 选取同一方向的连续原始字节。打开字节选区，确认方向、起止字节和总数，再选择 HTML 或 SVG。两种格式用同一份 HEX 和可打印 ASCII 展示数据。宽弹层将格式、主题和分页放在标签右侧，窄弹层按标签、选项与预览顺序纵排。保存按钮紧随预览，取消文件对话框保留当前选择。

HTML 保存完整范围，打印时按段分页。SVG 每页最多 64 个十六字节行，一次保存当前页，选择器标明页号，文件内保留该页和完整范围。浅色或深色由用户明确选择。ASCII 中的尖括号、引号和 `&` 只作为文字输出。复验 64 位字节偏移、跨事件连续选区、缺口拒绝、短末页、权限变化及键盘选择。配对浏览器沿用[配对浏览器用例](./lan.md#配对浏览器) `e2e/paired-browser.mjs`。通过「查找字节」的「记录筛选」选择 RX，在 420 像素宽度下跨两条记录选取 4 字节。以独立 CLI 读取的 Raw 事件核对下载的深色 HTML 和浅色 SVG 的文件名、字节范围、HEX、ASCII 转义和背景。结果记录在 `receipt.json` 的 `selectionDownloads`。原生保存对话框和发行包按[桌面边界](../testing.md#桌面边界)验收。

Windows x64 候选 `cc4014fa` 通过隔离 Host、CLI 与无头 Chromium 的完整配对流程，Host 正常退出。独立 CLI 读回 RX 事件 9 和 12，与浏览器收到的事件一致。窄窗跨事件选取 `[61, 65)`，实际下载深色 `serial-selection-rx-61.html` 和浅色 `serial-selection-rx-61-p1.svg`。两份文件均含 `3C 26 3E 22`、同一半开范围和 `&lt;&amp;&gt;&quot;` 转义。键盘打开上下文菜单，复制取得同一组字节，未确认的发送预览产生 0 次 TX。收据与截图位于 `.cache/disp20-paired-cc4014fa/`，`receipt.json` SHA-256 为 `2b220206cbef8507853b28446d0df87ec9f888bd5267bba3c56507e89f34cf11`。HTML 与 SVG SHA-256 分别为 `3985d2eb7ea99e82b19d1f9c59fca1d9e2bcfc5a682d569095c56913912acf52`、`b204ca3e4f4b5d44bfbd88342af04d0cedf95e38e2cd7ae6b4c9eb10368b6fd6`。

无头 Chromium 的界面夹具另在超过 JavaScript 安全整数的绝对偏移选取 1028 字节。选择 SVG 第 2 页后，预览和保存均只含 4 字节短末页，图幅为 860 × 100，文件同时标明整段范围与末页范围。切换 HTML 后，两页均保存。7 项 Vitest 覆盖选区有效性、转义、分页、保存前重新读取和取消保存。浏览器回归、类型、限定 lint 及生产配对构建通过。原生系统保存对话框、其他适用平台和正式发行仍待验。 [交付 PR #288](https://github.com/YanChao001/serial-workbench/pull/288)

## 长记录翻页（DISP-15、PERF-06）

[#1564](https://github.com/YanChao001/serial-workbench/pull/1564) 接收区曾在折叠后丢失手动页码。无头 Chromium 在 360 × 620 窗口重开部分接收记录，仍显示第 2 页、跨页字符和精确字节偏移。翻到首尾页时焦点留在对应按钮。另验虚拟列表返回、搜索命中、HEX 选择与只读回放。三页组件用例从定位页翻到第 3 页，折叠和重挂载保留第 3 页，新的定位请求返回第 2 页。这里只复核交互，性能基准见下文。

交付与验证见 [PR #279](https://github.com/YanChao001/serial-workbench/pull/279)。

以 `76ca4a5e` 和 `f2f8d41f` 查看同一条 524,299 字节 UTF-8 接收记录的第 9 页。Windows x64 无头 Chromium 三次由第 8 页翻到第 9 页，基线每次解开 699,088 个 Base64 字符，候选各解开 24 个。两版页码、绝对偏移和 `中LONG-TAIL` 一致。点击到正文写入 DOM 的样本分别为 1.8–3.9 ms 和 0.3–0.5 ms。复跑脚本为 `.cache/t06-record-page-probe.spec.ts`，两组 `record-page.json` 分别位于 `.cache/t06-record-page-probe-baseline/` 与 `.cache/t06-record-page-probe-candidate/` 的测试子目录，SHA-256 为 `cae6dafd0388ae78c575da90bc56facf51407bd12a0f4c5f953180345e9548` 和 `3ee186ade5af53e0e5330931df858a17e95708578a76ef341547ec38d20c6a31`。

`stream-long-record.test.ts` 覆盖晚页的 4 字节回看、跨页边界与跨原始块续接、正文内 BOM、无效和未结束的 UTF-8，以及旧 UTF-16 的跨页代理对。Windows 通过 54 项定向 Vitest 和 10 项无头 Chromium 回归，涵盖查阅、恢复页码、HEX 原字节选择、只读回放和四档跟随像素对齐。持续接收首批长帧、60 FPS 与 T06 适用平台继续验收。

## 长帧折叠（DISP-19）

[#1564](https://github.com/YanChao001/serial-workbench/pull/1564) 在协议分帧和[接收长记录](#长记录翻页disp-15perf-06)复现长按回车刚展开就收起。共用展开按钮，显式标出开合方向。无头 Chromium 用 600 字节帧复验长按展开、翻页只前进一步、下一页从顶部开始、重开保留第 2 页且不重新扫描。窄窗核对长偏移、页码与并排按钮。原生 WebView 另验。

Windows x64 无头 Chromium 用基线 `88e62e22` 复现分帧列表在用户点击前呈现完整的 600 字节 HEX。候选 `09e2f879` 默认显示长度、事件与字节范围。短帧 `DE AD` 直接显示，扫描摘要持续标明 2 个未成帧字节。键盘展开后依次核对三页的全部 256、256、88 字节。第 3 页保留超过 JavaScript 安全整数的精确偏移 `[9007199254741612, 9007199254741700)`。收起移除正文节点、保留摘要焦点，重新展开停在上次页，分页未新增扫描。浏览器复核了 420 × 460 和 1240 × 760 窗口。

原始流复验了 65,547 字节跨接收块长记录的部分数据提示、单页呈现、跨页 UTF-8 与 HEX 字节选择，以及返回记录时的页码恢复。发送失败夹具在折叠状态保留 65,537 字节、部分接纳和 IO_ERROR，正文仅在展开后呈现。分帧动作沿用授权并校验源范围与结果文件，展开从同一已验证结果取当前页。

55 项定向 Vitest、12 项 Node 分帧与签名归档回归、5 项无头 Chromium 回归、类型检查、生产界面构建及限定 lint 通过。基线和候选日志分别为 `.cache/disp19-framing-red.log` 和 `.cache/disp19-final.log`，SHA-256 分别为 `b981f8ad86988978ce3aafb502bc22c37113671a3c407f9f17b8c8cbf0e52d05` 和 `9c78e79d4e57a4dd4efe9f04ff4fb70a89649d761da89b8e7b3a5d443a95138e`。窄窗截图为 `.cache/disp19-final/` 用例目录中的 `framing-preview-narrow.png`。原生 WebView、其他适用平台和正式候选仍待验。 [交付 PR #287](https://github.com/YanChao001/serial-workbench/pull/287)

## 原始事件缓存（PERF-07）

[#1888](https://github.com/YanChao001/serial-workbench/pull/1888) 在[双会话测试](../../e2e/browser/live-session-comparison.spec.ts)中以 380 × 420 中英文窗口打开记录上限，按 Home 聚焦 1 条。原先提示挤成竖排，后台影响被截。现在列表和控件同宽，首项完整显示本会话移除 5 条、另有 1 个会话受影响。选项名称含数量和两项影响，列表无横滚。Esc 回到上限控件，切换会话核对两边各保留 6 条。

[软件验收通过](https://github.com/YanChao001/serial-workbench/pull/1054)。[窗口偏好](../development.md#接收缓存与显示)只控制本地缓存，Host 游标、慢读者缺口和录制队列的处理保持独立。录制队列溢出时停止。

Windows 候选 `4218861f` 已分层复验。

- [Host 留存与读者额度](./host.md#有界原始数据留存perf-03)的 `stream_budget` 33 项通过，覆盖超长 RX 分片与尾部偏移、慢读者缺口和撤权后的额度归还。
- `node --test scripts/reference-framing.test.mjs` 16 项通过。4,097 字节帧上限在读取前被拒绝，跨页扫描超出 64 KiB 时失败。超长帧后应能重同步，不能拼接缺口两侧的数据。
- `pnpm test:ui e2e/browser/m1b-observability.spec.ts -g "runtime status|session metrics|capture limits" --workers=1` 五项通过，覆盖队列用量、峰值、上限以及录制参数。

[#1571](https://github.com/YanChao001/serial-workbench/pull/1571) 运行 `pnpm test:ui e2e/browser/live-session-comparison.spec.ts -g "receive retention"`。在 440 px 窗口两会话各有 6 条时展开列表，后台增加到 18 条后，10 条选项应提示另有 1 个会话受影响。重复或组字回车不生效，Esc 归还焦点，两边保留 6 和 18 条。切到后台会话预估移除 8 条。回到原会话确认后，原会话仍有 6 条，后台显示保留 10 条、累计裁剪 16 B，18 个原始事件仍在。

实时会话在「显示选项 → 显示保留」分别列出显示记录和原始事件的队列用量。两者各自受所选字节上限约束，显示层按配置的静默间隔分组，原始层最多保留 16,384 条。发送意图和回执在显示层只计一次，在原始层分别计入。字节数只统计收发数据。发生裁剪时，两层分别显示当前缓存累计移除的完整条数和字节数。仅截掉接收记录前缀时只增加字节数。两层可能包含相同数据，不能相加当作丢包。清屏、冻结和过滤仅改变视图，撤销读取权限后不再显示用量。

用 `pnpm test:ui e2e/browser/receive-history.spec.ts -g "byte eviction policy|receive retention saves" --workers=1` 复验。冻结后填满 1 MiB（64 条各 16 KiB），再收 12 B。默认两层各裁 12 B，保留 65 条。切至「优先整条淘汰」再收 12 B，两层累计各移除 1 条、16,384 B，剩余 1,032,216 B，订阅仍为 1。单测另验单条超限保尾、冻结后缩容以及发送意图和回执仅在原始层超限的情况。

中英文分别验证偏好重载。冻结后共收到 1,510 条各 12 字节的记录。展开显示条数列表，100 条选项应提示当前会话将裁剪 1,410 条，5,000 条无提示。按 Esc 取消后缓存不变。字节选项标出当前超限的缓存层，其他会话即使两层均超限也只计一次。把显示上限改成 100 条，显示队列应为 1,200 B，累计裁剪 1,410 条、16,920 B，原始队列仍为 18,120 B。恢复后核对最后一条记录及订阅数。

运行 `pnpm test:ui e2e/browser/receive-history.spec.ts -g "source retention warns"`。连续注入 16,385 个单字节事件。原始事件缓存只保留最近 16,384 条，接收区应提示「原始事件已裁剪」，合并文本仍包含全部字节。清屏后提示消失，只有裁剪越过清屏位置才再次提示。显示记录也被裁剪时优先显示「缓存已裁剪」。本地裁剪不产生读者缺口，也不代表设备丢包。

## 接收视图冻结（DISP-11）

**回看与选择（DISP-10）。** 拖动滚动条向上回看，分别让新数据和松手先于滚动事件到达。视图应停在阅读位置，提示新到记录数。缩放后若仍在底部，保持跟随。不换行正文获得焦点后，PageUp 可回看，PageDown 滚到底部恢复跟随。横向移动和子控件自身的滚动不改变跟随状态。

**持续追加。** 正向或反向选中一条正文，连续追加两段，原选区内容应不变。重新全选可读完整正文。[组件测试](../../src/features/workbench/receive-text.test.tsx)和[无头场景](../../e2e/browser/receive-layout-cost.spec.ts)覆盖文本节点内部及容器末尾两种选区边界。

Windows x64 用无头 Chromium 156.0.8078.4 和 `c64aab1d` 的界面资源，按[实时图表复跑步骤](./charts.md#实时字段图表viz-02)设置 `SWB_LIVE_CHART_FREEZE_TERMINAL=1`，关闭源码跳转专项。真实 Host 通过签名 TCP 插件接收独立回环对端的数据，显示缓存为 1 MiB。冻结后只显示偏移 0 的 `SWBtrace` 及 8 B 计数。负载结束时仍保留这份快照，状态区提示待显示更新与缓存裁剪。恢复显示后，跳到缓存开头，首条 RX 记录的可访问字节偏移为 7,213,568，恰为 8,262,144 减去 1,048,576。缓存裁剪提示仍可见，读者或录制队列缺口提示未出现。

独立 Raw 读回连续的 506 个 RX 事件和 8,262,144 个字节，SHA-256 为 `2cee420f2ea20a3c1ce1e240db9b0a3afbcddf20ed4cdad124684ebc8ceaf83e`。录制正常封存，来源连续、容器完整，写入、落盘与验证水位均为 506。本轮收据在 `.cache/live-chart-benchmark/disp11-freeze-acceptance-20261208-075239/`，`host-receipt.json` 和 `browser-receipt.json` 的 SHA-256 分别为 `91400ee0f7b4c0cb0947907bbf8c459ab5561e033e9eae4f8b95e845b8075c7a` 和 `49b9137ebbd771f10bfeffb5ea2e0ec4e8beca3f876bd3a4ea3baa1fccbd7b4b`。

54 项定向 Vitest 和 4 项中英文无头 Chromium 回归通过，涵盖冻结、恢复、固定状态区及在冻结期间缩小显示缓存。四目标与正式发行的复验随 T06 里程碑。 [交付 PR #280](https://github.com/YanChao001/serial-workbench/pull/280)

## 查找与过滤的录制一致性（DISP-12）

[#1802](https://github.com/YanChao001/serial-workbench/pull/1802) [接收历史](../../e2e/browser/receive-history.spec.ts)关闭换行，切换到 UTF-16 LE，查找同行首尾的「通道07」。原来第二处显示偏移 1818，画面仍停在第一处。现在 Enter 滚到行尾并突出命中文字，460 缩至 360 px 仍可见，Shift+Enter 返回行首。核对复制命中和整行、跨行正则、隐藏 TX 及零发送。只换算当前命中在可见行或页内的字节，跨页残字无法可靠映射时保留行标记。

[#1726](https://github.com/YanChao001/serial-workbench/pull/1726) [中英文查找](../../e2e/browser/workbench-command-search.spec.ts)在文本模式启用区分大小写、整词和正则，切到 HEX 后三项禁用并显示未选中。受控接收 `Hello`，查找 `6C` 定位第二处，修改发送编码后仍是 `2/2 RX @3`。恢复跟随后改收发编码不再冻结。切回文本恢复选项。只查 RX 时改发送编码、只查 TX 时改接收编码，均保持跟随。手选当前查找方向的编码仍会重查。草稿不变，零发送。

[#1714](https://github.com/YanChao001/serial-workbench/pull/1714) [中英文无头复验](../../e2e/browser/workbench-command-search.spec.ts)输入拼音 `zhong`，停留 250 毫秒后送入「温度正常 · 中文记录」。原来画面已冻结，现在新记录可见，取消候选继续跟随。再次输入并确认「中」才显示 `1/1 RX @16`，焦点与发送草稿保留，零写入。[接收区单测](../../src/features/workbench/stream-view.test.tsx)在 120 毫秒延迟内清屏、恢复或开始组字，推进到 200 毫秒仍能跟随。取消组字保留第 2/3 处命中。自动识别变为 UTF-16 LE 后仍跟随，手动选择同一编码或按 Enter 可重新定位。

[#1663](https://github.com/YanChao001/serial-workbench/pull/1663) 在 360 × 320 窗口[用键盘查找](../../e2e/browser/workbench-command-search.spec.ts) `[`。按住 Enter，用 Tab 移到正则按钮，重复回车和组字回车均保留普通文本模式。单独按空格后才提示表达式无效。匹配选项、结果导航各自同排。进入筛选后仍按住 Enter 不展开方向列表，单独打开后两次 Esc 分别回到方向框和筛选按钮。长按关闭只返回查找入口，重新打开时查询和错误仍在，发送草稿不变，全程零写入。

在两条 RX 之间穿插一条 TX。正则命中跨行 RX 和独立 TX 时，按 Enter 和 Shift+Enter，标记应随方向和首字节偏移切换，焦点留在输入框。隐藏时显示匹配处数，恢复后重新标出命中行，错误查询与关闭查找均清除标记。查找跨页长记录末段，在 320 px 窗口核对完整偏移和第二页内容。手动折叠后再次定位同一结果仍应展开。

用[接收历史浏览器用例](../../e2e/browser/receive-history.spec.ts)核对文本搜索。只收到“中”的前两个 UTF-8 字节时，搜索“中”应提示结果不完整，选择「仅显示匹配」仍保留已有记录。补齐最后一个字节，恢复接收并重新搜索后，只显示匹配记录。非法编码与末尾未齐分别提示，HEX 始终按原字节搜索。

到达报文声明的末尾时，正文和 ANSI 终端都要结束本条解码。将 `41 E4` 与 `B8 AD 42` 作为两条独立报文，正文应分别显示 `A�`、`��B`，ANSI 屏幕保留两条内容。普通串口或同一报文的连续两片应显示 `A中B`。检查[浏览器跨行复制](../../e2e/browser/receive-history.spec.ts)和[跨页解码](../../src/features/workbench/stream-long-record.test.ts)。

用 UTF-16 大端和小端各投递一次 `ABC`，裁掉首字节，正文和文本搜索仍可定位 `BC`。对齐以报文内偏移为准，后续分片连续解码。HEX 保留全部留存字节，真正截断的末尾仍须报告不完整。见[裁剪与定位](../../src/features/workbench/stream-model.test.ts)。

普通串口和同一消息的连续分片允许跨块匹配。把 `E4` 与 `B8 AD` 分别放进两条独立消息，解码不能拼成“中”，文本、正则或 HEX 也不能跨消息命中。手动跨行选中这三字节时，文本复制逐条解码，HEX 仍复制 `E4 B8 AD`。另测空消息和错误分片偏移。见[检索用例](../../src/features/workbench/stream-model.test.ts)。

复用[字符重映射的真实配对用例](./io.md#字符重映射line-10)，由签名 TCP 插件连接独立回环对端，并启动原始录制。无头 Chromium 在接收区启用正则并选定 RX 方向，核对仅显示匹配及隐藏匹配。两个过滤条件生效时，从 420 CSS px 宽窗发送 8 字节，对端校验后回送 9 字节 `FILTER-RX`。接收区确认有两条待显示更新，画面中 RX 和 TX 行均已隐藏。恢复显示后，核对 HEX 原始值，切回双向后恢复 TX 行。

Windows x64 使用 `5c9b71b2` 对应的界面资源。独立 Raw 查询与完整封存后的回放逐事件一致，包含两次 RX 共 26 字节及一次已接纳 TX 共 8 字节。录制来源连续，验证前缀为 4 条，包含 TX 意图。收据位于 `.cache/disp12-record-filter-isolated-20261208-080714/`，`host-receipt.json` 和 `browser-receipt.json` 的 SHA-256 分别为 `88f4b352b65725df76d38172f67c6675992935c5db3d57e5518a11044e347e72` 和 `f76928298df563ee14b46142076a3dcc9c00b64944986f0459e3e3ed2e833c39`。

为保留正在运行的百万行测试，使用与 `capture_api_host.rs` 字节相同的临时 Cargo 测试入口生成独立程序。复跑可通过 `SWB_TEST_MAPPED_CAPTURE_ASSETS` 指定已构建的界面资源绝对路径，默认用 `dist-web`。59 项定向 Vitest、2 项无头 Chromium 回归与 Host 全目标 Clippy 通过。浏览器回归另覆盖跨记录正则、TX 专用过滤、隐藏匹配、非法正则及原事件定位。其余平台按阶段候选集中复验。 [交付 PR #281](https://github.com/YanChao001/serial-workbench/pull/281)

## 多格式复制（DISP-13）

[复制格式菜单](#接收区右键操作ux-08)返回上级时保留选区。[失效选区回归](../../src/features/workbench/stream-context-menu.test.tsx)覆盖重新授权、原偏移和长度不变但内容已变化的情况，操作反馈应提示选区不可用。

[#1563](https://github.com/YanChao001/serial-workbench/pull/1563) 复现按住回车移入复制按钮重复写入。已验长按移焦不写入、主动复制六种格式和两种时间来源。复制与[导出](#接收选区导出disp-20)共用写入前的方向、偏移和字节复核。原始数据失效不写入，只有时间信息失效时仍能复制普通字节。使用受控剪贴板。

单个纯文本正文内，复制选区须保留选中的末尾换行。Chromium 的选区字符串可能省略最后一个 LF，菜单按 DOM 范围取文本，复制事件在选区丢失末尾换行时补写纯文本。跨记录选择和 HEX 字节复制沿用原逻辑。[短续段回归](../../e2e/browser/receive-layout-cost.spec.ts)在宽窄窗口全选分段接收的正文，分别核对模拟复制事件和菜单交给剪贴板夹具的内容。

在 Windows x64 无头 Chromium 生产界面中，从相邻 RX 事件选择同一个 5 字节区间 `[9007199254741022, 9007199254741027)`，包含一个跨事件的 UTF-8 字符。核对夹具收到的剪贴板写入内容，包括普通文本、HEX、带时间戳文本、C 数组、Python bytes 和 Base64。普通文本分别按 UTF-8 和 Latin-1 解码。时间戳分别选来源时间和接收时间，来源时间缺失的事件回退到接收时间，字节偏移完整保留。

[同一显示行内的两条 RX 事件](../../e2e/browser/receive-context.spec.ts)分别包含 `OK` 和 CRLF。框选四字节后，右键和工具栏复制带时间戳文本都要保留两条来源记录，偏移分别为 0 和 2。工具栏切到接收时间只改变时间列。若原始事件已淘汰而显示字节仍在，工具栏提示时间不可用，保留普通文本和 HEX 复制。

`bbdfedaf` 的界面资源可复现旧选区。选好字节后在复制按钮上按下鼠标，移出按钮释放并清除选区，再用 Enter 打开，旧版仍显示 5 字节供复制。候选 `861c9d6e` 的复制、数值查看、图表选区和显示选项共用激活处理。复核取消后的 Enter 或空格只读当前选区，正常点击仍能取得原选区，调整 HEX 排版不会恢复已清除的选区。写剪贴板返回失败时，保留当前格式与范围，重试得到相同字节。

61 项定向 Vitest、5 项 Chromium 回归、类型和限定 lint 检查通过。复跑用 `e2e/browser/receive-history.spec.ts`、`receive-context.spec.ts` 和 `protocol-learning.spec.ts` 的选区场景。旧版失败日志为 `.cache/disp13-selection-stale-baseline.log`。修复后 `.cache/disp13-copy-verified/` 的用例子目录保存 `selection-copy.json`，SHA-256 为 `60304c675cf2413df30fbd293e9a2f13437cb5a0810146db68e83b07e70fcb53`。真实系统剪贴板和其他平台随阶段候选复验。 [交付 PR #282](https://github.com/YanChao001/serial-workbench/pull/282)

## 行号、包号与原事件定位（DISP-14）

**定位与书签**　[#1565](https://github.com/YanChao001/serial-workbench/pull/1565) 在无头 Chromium 复现输入 4097 字符后按截断内容跳转、长按回车重复复制、移焦误删和书签时间重叠。保留完整输入再校验，错误不触发跳转。行号和包号从 1 开始。对同一显示行，手填事件 3 后选择事件 4 的书签，书签区显示原始偏移 2，保留手填值。按住回车只复制一次，移焦不删除。主动移除后焦点转到相邻书签或定位输入框。

[接收区回归](../../e2e/browser/receive-context.spec.ts)核对 390 × 590 英文双书签、340 × 480 中文深色单书签、模拟组字按键和零发送。另验筛选后跳转、清屏后失效、收发原事件与只读回放。记录定位与 HEX 显示选项的开关点击区均曾横向溢出 3 px，调整右侧留白后在两处复核。系统输入法和原生剪贴板另验。

Windows x64 无头 Chromium 使用 `a72db32e` 的界面资源复现旧行为。两段连续 RX 分别为事件 3 和事件 4，合并后只显示事件 4。候选 `f06eabf8` 保持行 1、包 1，标明两个原事件。分别按事件号跳转并复制事件 4 的定位号，核对其原始偏移为 2。右键预览、书签和分屏从同一范围取得来源。长记录按第二段事件号直接打开第 2 页，保持大于 JavaScript 安全整数的原字节偏移。

发送意图及最终回执共用同一显示行和包号。记录仍在时，最终回执到达后沿用原发送意图标识定位。在意图与回执之间插入接收数据，让意图因行数或字节数超限而被淘汰。回执不能恢复旧发送或挤掉新接收。整批和逐条投递的显示与原始记录应一致。按方向过滤后跳转至留存事件，恢复未过滤记录，清屏或来源元数据淘汰后提示原事件不可用。可查阅的留存行和包仍可按各自编号定位。

用[接收历史浏览器用例](../../e2e/browser/receive-history.spec.ts)在同一 RX 偏移投递多条空消息。冻结期间保持原画面，恢复后按条显示。清屏后在原偏移再发空消息和非空消息，只显示新事件。[书签定位](../../src/features/workbench/stream-location.test.ts)按来源和事件号查找，原事件淘汰后不能指向邻近数据。

清屏与容量淘汰都按半开区间处理读者缺口。例如移除 `[100,151)` 后，序号 151 的源事件仍可见。核对[接收历史](../../src/lib/receive-history.test.ts)的显示记录与原始记录一致，缺口自身不会重现。

宽窗英文与窄窗中文的只读归档夹具都验证了从已加载页面跳转、复制并粘贴完整定位号。原会话代次与事件号独立于回放会话和归档序号。66 项定向 Vitest、7 项无头 Chromium 回归、生产界面构建、类型及限定 lint 检查通过。旧版和候选日志分别为 `.cache/disp14-number-red-verified.log` 和 `.cache/disp14-location-browser.log`，SHA-256 为 `7e22b67fa36eec4819071661f9fe2d535bbf9fc14e6ef92b2c49691cf3e3c91a` 和 `bb17d0acdc3f9b6b2f1d7fe882f0d35e206ab9e07a83b241671810e9be3f36b0`。其余适用平台随阶段候选复验。 [交付 PR #283](https://github.com/YanChao001/serial-workbench/pull/283)

## 时间格式与精度（DISP-04、PERF-11）

在接收区的「显示选项」切换时间模式。默认使用本地日期和时刻，最多显示到毫秒，也可以只显示本地时刻或改用 UTC。秒的小数位取所选精度、原始墙钟小数和记录分辨率允许的最小值。相对时间与行间隔独立于墙钟，共用另一组单位。切换仅影响当前视图，原始时间、数据订阅与录制内容保持不变。悬停时间可查看来源和分辨率，普通主机收块也保留这两项，缺口不推断来源。

选择「自定义本地时间」或「自定义 UTC」后，可用 `YYYY`、`MM`、`DD`、`HH`、`mm`、`ss` 排列年月日和时分秒。各字段最多出现一次，可以相邻或用空格、`-`、`/`、`.`、`:` 分隔。小数跟随秒，UTC 自动加 `Z`。模板无效时提示错误并暂用对应时区的默认日期和时间。

- [#1567](https://github.com/YanChao001/serial-workbench/pull/1567) 在 420 px 英文窗口用整秒和一位小数的样本核对 UTC 毫秒显示，保留 `07Z` 和 `08.1Z`。给合法的 32 字符模板追加 `!`，输入仍完整，显示 `33/32`，回退到 UTC 日期和时间。改为 `HH:mm` 后恢复自定义显示。
- 在日志按 Enter、↓、Shift+F10，选择「行时间详情」。核对第二行的源时间、单调时间和分辨率，按 Esc 回到第二行，再按 Esc 回到日志。340 px 中文深色窗口用右键打开，核对接收时间和未同步状态。撤销读取权限后详情关闭，两个流程均未发送数据。
- 在 720 px 窗口输入 `DD/MM/YYYY HH:mm:ss`，核对 UTC 日期、精度和字节列。输入 `HH:xx:ss` 后修正，往返相对模式，模板应保留。把显示缩到 `HH:mm` 再复制带时间的选区，仍应得到原始时间。
- 在[接收历史用例](../../e2e/browser/receive-history.spec.ts)中展开侧栏，在 320、400、720 px 宽度核对本地时间与自定义 UTC。时间和字节数均须完整可见，320 px 可分行，400 和 720 px 的样例保持同行。关闭显示选项回焦原按钮。墙钟为 `.123456789`、分辨率为 1,000 ns 时，纳秒视图只显示 `.123456`。对照同一时间样本的实时选区复制、回放发送意图复制与书签，原值均保留 `.123456789Z`。回放意图分辨率为 1,000 ns，单独回执为 1 ns，分别核对提示。间隔 200,000,001 ns 改用毫秒显示为 200.000001 ms。
- 在[时间展示测试](../../src/features/workbench/stream-presentation.test.ts)中，检查合并段以首块计算相对时间，行尾仍显示末块时间。例如前一行结束于 10 ns，下一行从 5 ns 合并到 15 ns，相对时间为 10 ns，行间隔未知。容量裁剪或手动清屏移除整个首块后，从保留的原始记录恢复起点。来源、会话代次、时钟和起始偏移必须一致。缺少匹配记录时从尚可核实的时间起算。清屏后连续到达三批、间隔各 1 ms 时，同一行应依次显示 0、1、2 ms。冻结后缩小容量时，若三字节各间隔 7 ns，裁掉首字节后剩余两字节的相对时间应从 14 ns 变为 7 ns。其他视图仍使用各自的起点。
- 合并显示的记录取行尾时间，首行、缺口、时钟变更、换代与时钟回退处不推算间隔。[只读回放](../../e2e/browser/replay-layout.spec.ts)同页包含 TX 意图和回执时，核对合并行、带时间复制和书签均取意图时间，书签定位原发送事件。页内只有回执时保留回执时间与序号。两种情况都不得发送。核对设备采样和跨机时间的来源、同步方式、往返、偏移及估计误差。[录制详情](../../e2e/browser/capture-tail.spec.ts)与实时视图均须区分未知误差和 0 ns。仅报告偏移时显示误差未知，偏移和误差均未提供时省略两项。[时间展示测试](../../src/features/workbench/stream-presentation.test.ts)分别核对主机读块、设备、采样时钟和线级仪器的分辨率及同步信息。跨机偏移和误差见[设备时间轴](./charts.md#多设备时间轴viz-15)，外部仪器实际同步精度单独验收。

[双来源录制回归](../../crates/host/src/capture/text_export_tests.rs)让两个 Host 共用会话号和代次，远端字符“中”的两段字节之间插入本地的“A”。远端接收墙钟逆序，源序号仍递增。封存后逐条比对回放事件。JSONL 的正文应为“A中”，跨记录的两个来源片段须保留原时钟、超过 JS 安全整数范围的纳秒值及 −2 秒偏移，首段误差缺省，次段明确为 0 ns。CSV 的来源片段与 JSONL 逐行一致。该用例使用已知输入，实际两机偏移测量和网络乱序仍按 [S18](../contracts/stream-and-operations-v0.md) 验收。

## 终端字体与 HEX 对齐（DISP-16、TERM-14）

[#1675](https://github.com/YanChao001/serial-workbench/pull/1675) 用[终端排版回归](../../e2e/browser/terminal-hex-typography.spec.ts)复验。原先 `1A8` 会按 18 px 保存，两行数字会拼接，`MONO,,` 保存后预览仍显示旧字体。现在混合字符、分行字号、带单位行高、跨行字体和错误候选列表均定位到对应字段，Enter 和 Tab 后无设置写入。380 px 英文深色窗口保留 14 px、21 px 行距的已应用示例。复原后能保存带引号的候选列表，输入 18 再按上方向键，预览和失焦保存均为 19 px。360 px 中文浅色窗口复核错误、复原与应用。

**排版草稿（UX-02）。** 用[排版回归](../../e2e/browser/terminal-hex-typography.spec.ts)模拟选词期间无标记回车，以及按住 Enter 后输入新字体，检查设置写入数为零。确认输入后重新按 Enter 只保存一次。360 像素宽时临时字号 48、行高 150% 的样例行距为 72 像素，字号 7 时禁用应用并展示已应用值。改回原值、用鼠标或键盘复原都不写入。点击应用或复原后焦点回到排版分组。用[分组导航](../../e2e/browser/ui-review-regressions.spec.ts)确认标题焦点可见，分组边线不穿过文字。[切窗交接](../../e2e/browser/session-window.spec.ts)编辑时保留选区，复原后仅新请求可接管。原生输入法和跨窗口实际前台焦点另验。

Windows x64 无头 Chromium 从终端排版设置录入 20 px、175% 行高和比例字体。基线 `ddf4b506` 的两行对应列最大横向偏差为 26.15625 CSS px。初始 Canvas 判定把比例字体误判为等宽，候选 `3ac5da81` 改用实际浏览器文本布局校验可打印 ASCII 的字宽。回退场景和 1.5 倍显示缩放下的 24 px Courier New 场景，地址后的第一组 HEX、第二组 HEX 及 ASCII 栏偏差均为 0 CSS px，实测行距分别为 35 与 30 CSS px。行号、包号和事件号可见。实际鼠标跨行拖选后，两组均从同一字节偏移复制得到 `11 FF`。

设置回归核对中英文入口、保存值和发送区实际字体。ANSI 的连字开启和关闭均通过单元格选择及复制。154 项定向 Vitest、14 项无头 Chromium 回归、生产界面构建、类型及限定 lint 通过。持续接收在 1、1.25、1.5、2 倍显示缩放下的分隔线、时间戳和末行位置漂移为 0 CSS px。

正反对照日志在 `.cache/disp16-hex-baseline.log` 与 `.cache/disp16-hex-final-verified.log`。最终用例目录同时保存列坐标、复制结果及 `hex-typography.png`。比例字体回退和 Courier New 的 `hex-typography.json` SHA-256 分别为 `f37f2b299e4eb4d4f196357b0239d749cf46a97c94b5e436fe40bcdc5f2b6115` 和 `da77c10bf579d936caf664ada7546873de4485a493a1d97a48d977b59434ec2a`。其余平台与原生 WebView 字体渲染随阶段候选复验。 [交付 PR #284](https://github.com/YanChao001/serial-workbench/pull/284)
