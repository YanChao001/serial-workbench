# 收发与命令库验收

[专项验收目录](../acceptance.md) · [测试环境](../testing.md) · [需求账本](../feature-status.json)

[字符重映射](#字符重映射line-10) · [一键与热键发送](#一键与热键发送io-08) · [大块粘贴与粘贴保护](#大块粘贴与粘贴保护) · [定时与循环发送](#定时与循环发送io-09) · [命令库变量与行尾](#命令库变量与行尾io-05io-07)

[发送与命令库的编辑撤销](#发送与命令库的编辑撤销ux-12) · [命令库归档](#命令库归档io-07) · [发送历史](#发送历史io-06) · [发送草稿转义](#发送草稿转义io-03) · [发送校验](#发送校验io-13)

[多端口广播](#多端口广播io-17)

## 字符重映射（LINE-10）

[#1842](https://github.com/YanChao001/serial-workbench/pull/1842) 在 Chromium 虚拟串口中将 `a` 映射为“值”，原稿为 `a1`。替换框输入候选 `shi`，预览保持“值1”。按住「应用到发送」再确认“是”，预览改为“值是1”，生效规则保留。按住切换方向或移除再取消选词，草稿和行数不变。跨行粘贴保留原值并在行下提示，制表符原样保留。还原后显式发送一次，核对 UTF-8 字节 `E5 80 BC 31`。系统输入法另验。

[#1553](https://github.com/YanChao001/serial-workbench/pull/1553) 用[浏览器](../../e2e/browser/character-remap.spec.ts)核对方向与操作栏常驻。添加后直接编辑源字符，移除后转到相邻行或「添加替换」，长按 Enter 不会重新添加或应用规则。输入多个源字符或超过 32 个 UTF-16 代码单元的替换文本时保留原输入、标出错误并禁止应用，缩回上限可用。填满 16 行后仍看得见焦点和还原操作。

「还原修改」只恢复当前方向最后一次应用的规则，尚未应用时恢复默认值，保留样本选择及另一方向的草稿。已启用发送映射时，编辑过程中仍使用上次应用的规则。对照还原后的预览与显式发送请求，原稿不变，编辑、还原与应用本身不发送。

在工作区菜单打开「字符重映射」。先接收含 CR、LF、CRLF 和 BS 的文本，再在发送区准备不同的文本草稿。分别改变接收和发送规则，切换方向时核对配置与输入保持各自归属。对照映射前后的转义文本，核对自定义替换、大小写、退格和错误定位。使用无设备的内置示例核对相同逻辑。二进制报文留在 Raw 和 HEX，预览选择最近可用的连续文本样本，报文边界和缺口两侧不拼接。

运行 `pnpm test src/features/workbench/character-remap.test.ts` 和 `pnpm test:ui e2e/browser/character-remap.spec.ts --workers=1`。无头测试分别检查宽窗英文与窄窗中文。按键移除规则后核对焦点，关闭时核对确认和返回菜单。预览前后比较原始 RX、发送草稿和 Host 写入计数。开启已订阅的静默会话，在第一批字节到来前应用 RX 规则。验证分块 CRLF 和退格、冻结期间收到新字节、恢复显示、返回同一原始 HEX 范围，以及 128 KiB 报文的尾部定位直接打开第 2 页。持住 Raw 重授权回执时核对映射内容立即移除。释放回执后撤销的旧规则仍停用。

在可写会话的文本发送区应用 TX 规则。确认应用时写入数仍为零。核对发送区原稿、最终字节数和点击发送后的请求，核对 HEX 模式暂时绕过规则、返回文本恢复、清除时焦点回到原稿。独立 Host 软件验收运行 `cargo test --locked -j 1 -p serial-workbench-host --test operation_visibility_host`，对照操作回执和受授权的 `operation.input`，复验原稿与最终字节不同、规则摘要校验及撤权。

本机软件整链路先运行 `pnpm build:web`，使用已验证的固定 Node 资源根 `SWB_NODE_RUNTIME_TEST_ROOT`、无头 Chromium 和独立输出目录 `SWB_TEST_MAPPED_CAPTURE_OUTPUT`。运行 `cargo test --locked -j 1 -p serial-workbench-host --test capture_api_host paired_browser_maps_signed_tcp_bytes_and_keeps_raw_recording_and_receipts -- --ignored --test-threads=1`。配对浏览器在首方签名 TCP 窗口连接独立回环对端。核对界面映射、原始 HEX、对端字节、独立 Raw 查询、授权的原稿规则、录制封存和正式回放。CI 的日志、截图和两份验证收据留在运行器临时目录。

异常写入用同一已验证固定 Node 运行时。先运行 `pnpm plugin-sdk:fixture`，再运行 `cargo test --locked -j 1 -p serial-workbench-host --test client_parity native_node_dynamic_transport_preserves_mapped_tx_on_partial_and_unknown_writes -- --ignored --test-threads=1`。签名 TCP 夹具为映射的 CRLF 只递送第一个字节，为下一条消息递送完整字节后丢弃写入确认。逐项核对实际对端字节、Host 结算、原稿、Raw 意图、封存录制和同请求号重读。发送详情回归覆盖非零 TX 偏移、超出 JavaScript 安全整数的偏移，以及部分接纳、结果未知和后端未接纳字节各自的文案。

候选 `20c78f65` 的生产 Chromium 五项字符映射用例通过。Windows Host 通过原稿授权及撤权、部分写入和结果未知用例。签名 TCP 对端分别收到 `0D` 和 `510D0A`，与 Raw 和封存数据一致，同键回查保持原操作。Windows 和 Linux 的真实配对归档复核了两条原始 RX、独立对端字节、写入区间 `[0,8)`、原稿和录制。 [浏览器作业](https://github.com/YanChao001/serial-workbench/actions/runs/48914613083/job/150439870380) · [Windows Host 作业](https://github.com/YanChao001/serial-workbench/actions/runs/48914613083/job/150442017692) · [Windows 归档](https://github.com/YanChao001/serial-workbench/actions/runs/48914613083/artifacts/16593420136) · [Linux 归档](https://github.com/YanChao001/serial-workbench/actions/runs/48914613083/artifacts/16592706873)

再通过应用规则的入口启动独立串口对端完成实机验收。比较 RX 映射显示和同段原始录制，核对缺口、分片、撤权及视图切换。比较发送前预览、独立对端实际收到的字节、Raw TX、写入回执和受授权的原稿及变换记录。分别复验空结果、不可编码、超限、取消、部分写入和场景切换，协议字节与 HEX 发送继续按其原有入口发送。

## 一键与热键发送（IO-08）

[#1821](https://github.com/YanChao001/serial-workbench/pull/1821) **组字时按下按钮（IO-08、UX-02）。** [无头 Chromium](../../e2e/browser/composer-input.spec.ts) 在受控会话输入 `AT+` 并预编辑 `ceshi`。原先按下按钮导致失焦，点击会发出或保存拼音，也能清空正文。现逐项核对发送、保存和清空，首次点击保留候选和编辑焦点，按下后先提交「测试」再松手也不得执行。再次独立点击只执行一次，发送和保存核对完整的 `AT+测试`。按住选词回车移到清空和保存时不多插换行、不误写。取消下一次选词保留已提交内容。系统输入法的候选窗和平台按键顺序仍需在独立原生环境复验。

**长按跨焦点（IO-08、UX-02）。** 按住 Enter 保存，Shift+Tab 移到清空。重复回车应保留正文。松开再按才清空当前视图，继续按住移回保存不得覆盖已存版本。全程无发帧。

**连按与选区（IO-02、UX-02）。** 把打开另一窗口改绑到 Ctrl+Shift+Enter，在[发送草稿](../../e2e/browser/composer-input.spec.ts)全选 `AT+KEEP` 后按住该组合键，先松 Ctrl 再松 Shift，期间重复 Enter。窗口请求应只有一次，保留全文、选区和焦点，零发送。换用 ⌘ 复查。按住新的 Enter 或 Shift+Enter 仍可连续换行。在[混合输入](../../e2e/browser/mixed-send.spec.ts)按住 Enter 移焦后返回，全选已有内容。重复键、组字期间无标记的回车和选词后的重复键都不得替换选区。另核对浅色、深色和系统强制配色下的选区可辨识。

[#1757](https://github.com/YanChao001/serial-workbench/pull/1757) **回执确认中断（IO-08、UX-02）。** [发送组件](../../src/features/workbench/send-panel.test.tsx)模拟已接纳但查询失败和过期终态。保留操作号，显示结果未确认与重发前核对提示，迟到成功后撤下提示。另验后端收全但方向未确认时，下一笔等待接纳和被拒都保留上次警告与收全事实，新错误单独记账。回执展开时由简短状态区更新，详情不重复播报字节表。[受控发送](../../e2e/browser/hold-send.spec.ts)在 360 × 660 下核对重发提示、未知区间和设备未应答同屏，Esc 回到回执按钮，不追加写入。原生读屏与真实方向线另验。

**发送目标与回执（IO-08、UX-02）。** 在[两个虚拟串口](../../e2e/browser/workspace-workflow.spec.ts)中，第二个发 B 排队，切回第一个发 A。分别核对会话、代次、草稿、操作编号、设备名与最终状态，模拟端只收到 B 和 A。用[发送组件](../../src/features/workbench/send-panel.test.tsx)检查新提交等待接纳或失败时仍标「上次回执」，设备名沿用提交时的值。撤销回执后迟到结果不能恢复内容，新回执须主动打开。[按住发送](../../e2e/browser/hold-send.spec.ts)检查排队到运行保持展开、未知字节与拒绝范围分开、Esc 回到回执按钮。

**发送模式与转义（IO-03、IO-08、UX-02）。** 在[发送区](../../e2e/browser/composer-input.spec.ts)输入字面量 `AT\r`，按住 Enter，从文本用方向键移到行输入，或用 Tab 移到展开转义。重复按键须保留文本模式和原文。独立确认行输入后，320 px 宽度下提示和字节数应同时可见。模拟组字期间无标记回车不能插入换行或发送。明确展开转义才得到 `41 54 0D`，焦点回草稿。用[命令库](../../e2e/browser/command-library.spec.ts)预览后明确替换，检查原文、命令行尾与首次连接。载入命令和更换会话都退出行输入，明确发送前无写入。

**连续保存草稿。** 用[发送区用例](../../e2e/browser/composer-input.spec.ts)延迟首次保存，编辑后再次保存，再放行首笔。核对两次提交的正文和顺序，重载后只恢复最后一版，发送记录为空。[窗口存储用例](../../src/features/workbench/client-drafts.test.ts)另验停止等待后的写入、取消排队、失败后续存和版本冲突。偏好或图库单独变化时保留新值。遇到其他草稿内容时不覆盖，已写入相同正文时不重复写入。

**关闭次窗口。** 在隔离桌面让两个工作台打开同一 Virtual Echo 会话。在次窗口编辑草稿，用空登记模拟首次编辑上报迟到，再通过系统窗口接口请求关闭。确认框打开时，从两个窗口分别调用「打开另一窗口」和通知恢复命令 `restore_rule_alert_window`。四次都应收到 `CONFLICT`，确认请求编号不变。按 Esc 取消，等协商结束后从主窗口唤回原次窗。次窗通知恢复命令应成功，原稿仍可保存。再次关闭，核对新的请求编号并明确选择丢弃，应只剩主窗口，主窗口草稿、会话及代次不变，Raw 无发送意图和写入。[Windows x64 `3b762b1a`](https://github.com/YanChao001/serial-workbench/actions/runs/51346559314) 已通过[双窗口用例](../../e2e/specs/workbench.mjs)，日志含 `native_window_close secondary=cancelled draft=preserved discard=closed reuse=blocked-both-then-restored`。用[窗口协商测试](../../src/providers/unsaved-work.test.tsx)复验保存和取消期间重复收到同一请求，只保存一次，取消后不重开。

**发送草稿保存边界。** 用 [composer-input](../../e2e/browser/composer-input.spec.ts) 输入 21,845 个“中”和 `AB`。草稿共 65,537 个 UTF-8 字节，保存禁用，退出列出原因，取消后原文完整。去掉 `B` 后保存并重载，核对全文和零发送。另用中文窄窗连接受控对端，显式发送 65,537 字节 ASCII，核对只收到一次完整正文。用 [workspace-workflow](../../e2e/browser/workspace-workflow.spec.ts) 切换视图 ID 相同的工作区，另一侧应提示其他草稿阻塞保存。返回修正后共同保存，核对两份独立正文。

**找回阻塞保存的草稿。** 在 [composer-input](../../e2e/browser/composer-input.spec.ts) 复制已连接的虚拟视图，输入超限正文后关闭副本。通过「检查草稿」修正副本，按 Esc 返回当前正文，显式保存后核对两份内容和零发送。跨工作区同名视图见 [workspace-workflow](../../e2e/browser/workspace-workflow.spec.ts)。检查以下边界。

- 已有 128 条时再写一条。用方向键、Home 和 End 定位，移除确认默认聚焦取消。取消保留原稿，确认后只移除选定项，明确保存后再写入本地。
- 受控端按 512 KiB 拒绝过大的完整记录。缩短后保存并重载，确认旧保存失败没有替换原件，重试后提示消失。隔离原生多窗另验共用文件接近上限时的失败提示、释放空间和两窗重读。

**取消退出后继续编辑。** 从已保存的 A 改为 B，退出时选择保存，延迟写入回执，再取消退出。B 写入成功后应清除未保存提示。改回 A 并再次退出，必须重新询问，保存后重载应恢复 A，零发送。用同一[发送区用例](../../e2e/browser/composer-input.spec.ts)核对两次退出分别拒绝和同意。若在回执前已撤销到 A，[草稿测试](../../src/features/workbench/draft-store.test.ts)还要核对等待期间保留登记，B 成功时 A 仍待保存，B 失败时 A 仍是已保存内容。

**连接时编辑草稿。** 在 `workspace-layout.test.tsx` 让 Host 返回打开成功，紧接着在当前输入框键入 `AT+KEEP`。会话标签激活后，草稿应完整保留，未发送任何字节。另用 `composer-input.spec.ts` 等只读会话就绪，填入并选中草稿。按住 Ctrl+Enter 或 ⌘↵，先松开修饰键，重复回车不能替换选区。输入法选词确认后仍按住回车，也不能换行覆盖选区。全部松开再按，普通回车应能连续换行。浏览器注入组字事件并用实际重复按键核对草稿。组件另验 `isComposing` 和键码 229 不触发发送。

**草稿与发送按钮改键（UX-02）。** 在 F1 把快速操作改为 Ctrl+Shift+Enter（macOS 用 ⌘⇧↵）。用同一草稿分别在文本和行输入模式打开快速操作，再按 Esc 返回。焦点移到发送按钮后，按相同组合打开快速操作，保持按键并按 Esc 返回按钮。先松修饰键、最后松回车，既不重复打开也不发送。组字期间不触发命令。行输入下未绑定的 Shift+Enter 和 Alt+Enter 不能换行或发送。核对草稿原文，再按 Ctrl+Enter 或 ⌘↵，对端只收到一笔完整草稿。见 [composer-input.spec.ts](../../e2e/browser/composer-input.spec.ts)。

**Linux 拼音选词（UX-02）。** 在[隔离桌面](../testing.md#持续集成)按 F6 进入 Virtual Echo 草稿。用 [IBus 候选表](../../e2e/pinyin-panel.py)与 [WebKit 组字事件](../../e2e/specs/linux-pinyin.mjs)同时确认正在选词。输入 `nihao`，按空格确认「你好」，核对 `UNSENT你好` 共 12 字节。输入 `ni`，候选「你」出现时按 Esc，焦点、草稿和字节预览应恢复。再次出现「你」时按 Ctrl+Enter，检查没有发送意图、写入或回显。结束组字后再明确按一次，核对唯一一次写入、操作 ID 和完整 UTF-8 回显。

**X11 与 IBus。** 读屏和通知复验结束后退出测试启动的 Orca，沿用原会话测试拼音。[修复前](https://github.com/YanChao001/serial-workbench/actions/runs/51075503295)在候选期间误发 12 字节。[修复后](https://github.com/YanChao001/serial-workbench/actions/runs/51077252322)通过。查 `linux-virtual-desktop` 中的 `atspi-focus/pinyin.json`。

**Wayland 与 IBus。** [候选 `6b3dd469`](https://github.com/YanChao001/serial-workbench/actions/runs/51182071340) 在[嵌套 Weston 桌面](../../e2e/linux-wayland-pinyin.sh)复用上述断言。外层 X11 只向合成器投递按键，工作台进程使用私有 Wayland 显示且没有 X11 显示变量。核对 `wayland-pinyin/pinyin.json` 中的候选提交、`wayland`、`libpinyin`、选词、取消、焦点、零误发和一次明确发送。该场景覆盖 GTK IBus。原生输入协议与候选框位置见下文。

**Fcitx 候选定位。** [Linux x64 候选 `e251d61c`](https://github.com/YanChao001/serial-workbench/actions/runs/51112246864) 在[独立 X11 桌面](../../e2e/linux-fcitx.sh)复用同一构建和发送断言。切换拼音的提示消失后再输入，核对[候选框](../../e2e/specs/fcitx-panel.mjs)位于草稿附近、完整显示在屏幕内，确认或取消后关闭。在 `UNSENT你好` 行首和行尾分别输入 `ni`，候选框左边缘从 156 移到 232 像素。选词、取消和组字快捷键均无写入，明确发送一次。查 `linux-virtual-desktop` 中 `fcitx/pinyin.json` 的 `positions` 和三张 `candidate-*.png`。

**Wayland 与 Fcitx。** [Linux x64 候选 `f02618d1`](https://github.com/YanChao001/serial-workbench/actions/runs/51279337257) 用私有 D-Bus 连接 Fcitx 和 GTK 输入模块。工作台只连接 Weston，从[合成器窗口信息](../../e2e/weston-windows.mjs)核对同一进程的主窗与候选框。行首和行尾输入 `ni` 时，候选框左边缘分别在 179 和 257 像素处，截图中完整可见。选词「你好」和取消后草稿仍有焦点，零误发，主动发送一次。查 `wayland-fcitx/pinyin.json` 和同目录的三张候选截图。另验 Windows 和 macOS 输入法与跨应用全局热键。

**Wayland 原生输入（UX-02）。** [Linux x64 候选 `208ef502`](https://github.com/YanChao001/serial-workbench/actions/runs/51315981351) 在隔离的 Sway 1.9 中通过 Fcitx 的 `input-method-v2` 和工作台的 `text-input-v3` 核对组字与提交。选词「你好」、取消和组字时按 Ctrl+Enter 均未误发，确认后主动发送一次，回显字节一致。查 `sway-fcitx/pinyin.json` 和 `preedit-*.png`。行首和行尾输入 `ni` 时，光标横坐标从 76 移到 154，截图可见组字文本。该环境没有显示候选浮窗。在[支持浮窗的 Sway 版本](https://fcitx-im.org/wiki/Using_Fcitx_5_on_Wayland#Sway)复验浮窗跟随与屏幕边界。

[同口双视图回归](../../src/features/workbench/workspace-layout.test.tsx)覆盖发送后、接纳前和接纳后的标签切换。原视图等待期间，按钮和快捷键都不能重复提交，另一视图仍能独立发送。回到原视图可查实际回执，包括部分写入。关闭视图或会话换代只结束本地等待，旧结果不得进入新视图。

**回执版本倒退。** [Host 轮询](../../src/providers/host.test.tsx)每次对照上次确认的操作，发送面板以接纳回执为基准。操作号、执行 Host、动作与完整目标均须匹配，修订号按无符号 64 位整数比较。同版本可重新验权读取。运行中版本为 `9007199254740993` 时，迟到的 `9007199254740992` 成功结果不能结束等待或覆盖运行记录。[长按发送](../../src/features/workbench/send-panel.test.tsx)遇到低于接纳版本的成功回执，保留已接纳状态并提示等待失败，950 毫秒内只提交一次。

**视图回执保留与撤权。** [回执跟踪](../../src/features/workbench/view-send.test.ts)和[发送面板](../../src/features/workbench/send-panel.test.tsx)覆盖后台标签、等待失败后的迟到终态和下一笔接纳失败。终态只取代本笔的等待错误，部分写入与未知字节区间保持可查。用 [Host 投影](../../src/providers/host.test.tsx)送入 128 条其他记录，原回执退出共享列表。授权快照复核不得挤掉新记录。轮询或快照拒绝读取时，连同后台视图一起清除该笔详情，旧等待返回也不能恢复。

**发送排队期间撤权。** 用[受控设备](../../crates/host/src/transmission/fix_round1_tests.rs)暂停设备线程，等普通发送通过调度验权并持久化预记回执，再撤回写权限。分别保持撤权和立即重新授权，然后放行设备线程。即使异步取消尚未生效，旧发送也应返回 `Rejected` 和 `PERMISSION_DENIED`，已接纳和未知范围都为空，对端写入零次。运行 `cargo test --locked -p serial-workbench-host --lib transmission::fix_round1_tests:: -- --test-threads=1`。

在可写实时会话输入 `AT`。短按「发送」或在草稿内用当前平台的主修饰键加 Enter，核对恰好一次调用。按住同一个发送按钮 350 ms 后核对首笔。上一笔未终态时等待，确认完整写入后至少间隔 180 ms，第二笔使用同一目标、修订和字节。用鼠标、Space 或 Enter 复验。聚焦发送按钮，按 Shift+Enter、Shift+Space 或按住带修饰键的 Enter，均不得触发原生点击发送。输入法组合按键（含键码 229）和系统重复按键不得启动新手势。辅助技术直接激活仍单发一次。松手、Escape、失焦、隐藏、撤权、断线、换代、修改草稿或部分写入时停止后续提交。分别在按钮内和按钮外松开，确认连发后零额外写入。保留已提交操作的回执。

[候选 `ac45df7a` 的四目标结果](https://github.com/YanChao001/serial-workbench/actions/runs/50537917223)均为两次独立写入，Raw TX 区间为 `[0, 2)` 和 `[2, 4)`，回显为 `ATAT`，松开后没有第三笔写入。

[四目标配对检查](../../.github/workflows/paired-workbench.yml)在原生候选核对后，以独立 Virtual Echo 会话依次验证按住连发和三轮环回。对照 `hold-send/` 中的浏览器与 Host 收据，组合键不得提交写请求，随后按住空格只发两笔 `AT`，松开并等待两个间隔后原始回显应为 `ATAT`。

用 `pnpm test:ui e2e/browser/large-send.spec.ts` 验证 1200 波特率下的 16.50 KB 草稿。相同操作分别返回排队、执行与终态回执。排队或执行期间发送按钮保持忙碌，草稿仍可编辑，编辑器发送快捷键不提交第二笔。收到终态后恢复按钮，并保留草稿和回执。

运行 `pnpm test src/features/workbench/send-panel.test.tsx` 和 `pnpm test:ui e2e/browser/hold-send.spec.ts --workers=1`。宽窄窗核对唯一的发送按钮与草稿顶边和高度一致，键盘焦点可达。松开 Space 时若写入仍在排队，按钮保留焦点和忙碌提示，按 Enter 或 Space 不新增发送。普通草稿声明 Ctrl+Enter（macOS 为 Command+Enter），行输入另声明 Enter。配对浏览器的入口限当前页面。在[受控回执场景](../../e2e/browser/hold-send.spec.ts)中先核对整笔拒收，再核对排队、执行和结果未知。松键后保留操作号，分别标明后端已接收、未知与未接收的字节区间。等待期间编辑的草稿不得被回执覆盖。实际浏览器配对使用[按住连发专项](./lan.md#真实配对工作台专项)。核对两条浏览器请求、独立 Raw TX 回执，以及 Virtual Echo 的实际回显。

### 桌面全局发送热键

[#1665](https://github.com/YanChao001/serial-workbench/pull/1665) 在[受控热键用例](../../e2e/browser/global-send.spec.ts)选中 `AT`，收起发送面板，在展开按钮上按住空格，用 F6 回到草稿。空格续键不能覆盖选区。折叠期间和恢复后分别重投折叠前及折叠期间的事件，均应零写入。新热键只提交一次 `41 54`。在[混合输入](../../e2e/browser/mixed-send.spec.ts)从取消按钮移回编辑区，续键应保留 `41 42` 和末尾换行。在编辑区重新长按可连续输入空格。原生系统热键和输入法按各平台复验。

运行 `pnpm test:ui e2e/browser/global-send.spec.ts --workers=1`。无头用例经 IPC 夹具核对宽窄弹窗、捕获焦点、应用内冲突、原生拒绝后的旧键位、目标切换、授权拒绝与旧事件丢弃。普通浏览器的速查中只有页面内入口。Linux 的隔离原生 CI 在 Xvfb 与 Openbox 下由独立 X11 进程占用 Ctrl+Shift+F10，确认冲突后原键仍被工作台独占。另一个应用置前时按住原组合，从独立 Raw 读回核对一笔 TX、一致的操作 ID 和完整 Virtual Echo 回环。停用后再次按原键，Raw 不得新增记录，独立进程应能注册原键。结果见 `artifacts/e2e/fresh/native-global-send.json`。

X11 再次注册 F9 后保存 Ctrl+Shift+F8。独立客户端必须能接管旧键，另一应用保持前台，原键零写入，新键仅产生一笔已接纳 TX 与逐字节回环。

隔离原生用例启用「关窗后在后台运行」，经原生关窗入口确认工作台隐藏。独立应用保持前台，按当前注册键时 Raw 不得新增记录。X11 使用 F8，Windows 和 macOS 使用已核对系统占用的 F9，Wayland v1、v2 使用门户交接后重新申请的键位。收据记录托盘状态、原生可见性、前台应用和 Raw 页。X11 还在恢复同一窗口后从相同游标读回一笔 F8 写入和完整回环。用例结束时恢复原偏好。

**菜单与全局发送。** 在已授权的实时会话输入草稿，依次展开行尾列表、发送面板布局菜单以及会话标签的右键菜单。在行尾列表用方向键移动但不确认。展开期间和按 Esc 关闭后，分别重投展开前与展开时的热键事件，均应零写入、草稿不变。恢复后新按键只发送一次，沿用已确认的行尾。

**X11 上的拼音与系统热键。** [修复前](https://github.com/YanChao001/serial-workbench/actions/runs/51296940425)按 Ctrl+Shift+F9 收起 Fcitx 候选时，WebKitGTK 在组字结束后补送较早的按键，重复插入同一段拼写。[候选 `1413d9a6`](https://github.com/YanChao001/serial-workbench/actions/runs/51298759414) 已用真实候选与 Virtual Echo 复验。本次组字只提交一次 `ni`，第二笔在写入前取消，原草稿 `UNSENT你好ni` 变为 `UNSENT你好nini`（16 字节）。候选期间无发送意图、写入或回显。查 `fcitx/pinyin.json` 的 `globalSend`，核对首次按下与禁发版本相同，恢复后的版本更新。再按一次，原游标起只有一次完整写入和 UTF-8 回显。另用[草稿测试](../../src/features/workbench/send-panel.test.tsx)确认新一轮组字可连续输入相同内容，保留光标、后文和原始 CRLF。

**输入法与全局热键。** 草稿 `AT` 获得授权后，分别在草稿和 ANSI 屏内查找框开始组字，立即投递原生热键。切到其他应用而文档焦点仍在原输入框时，目标应保持撤回。候选文字停顿到权限检查通过也不得发送。确认选词或明确移出输入框后，只允许当前通过授权的草稿重新注册。重投旧事件应为零写入，新按键只发送一次。浏览器注入组字、焦点和系统回调，实际输入法与前后台切换需按平台复验。

**系统改绑。** 将 `new` 设置为发送前转大写。按下全局热键，在字符映射准备完成前由系统改绑。旧按键不得写入，改绑后再按一次新键，对端只收到一笔 `NEW`。

在可写会话打开「发送预处理」，还未编辑时投递打开前和弹层内的热键，均不应写入。加载示例并生成预览，弹层仍开着时热键保持暂停。关闭后再次投递旧按键，确认没有补发。新按键只写入一次最终预览的字节。

无头回归从可写实时视图进入空稿和只读回放，核对前后两代热键事件均不新增 TX。工作台收到 Host 断线事件后撤回发送目标。断线发生在按住连发期间时，确认发送按钮禁用且后续时隙没有新增 TX。

Windows 与 macOS 的隔离原生 E2E 在原有桌面阶段内构建并启动一个独立辅助应用。它占用主修饰键加 Shift+F10，核对更改失败后仍显示 F9，并向系统确认 F9 仍被原窗口独占。独立应用获得前台后按住 F9 组合并发送重复按下，验收从同一会话的源尾游标独立读取 Raw。要求一笔完整 TX、一致的操作 ID 和精确的 Virtual Echo RX。停用后，辅助应用应能重新注册 F9。结果及受控进程日志见 `artifacts/e2e/fresh/native-global-send.json` 与 `global-send-peer.log`。macOS 缺少系统输入授权时记录该项缺口，可保留冲突和释放证据，跨应用触发仍须在已授权的独立会话中验证。

[Windows 隔离桌面预检](https://github.com/YanChao001/serial-workbench/actions/runs/50942144381)在 `ef502290` 通过。已核对 `native-global-send.json` 的 `preprocess`，授权版本 14 的两次按键均禁发，版本 15 仅写入一次 35 字节 JSON，回显与预览相同。在预处理面板打开时、载入 JSON 示例并生成预览后分别按一次系统热键。两次都应收到主窗口的首次按下事件，目标禁用，Raw 无新增发送意图、TX 或 RX。关闭面板并等新授权稳定后再按一次。从打开面板前的游标复查，仅一笔已接纳的写入，字节及回显与最终预览相同。恢复原设置后再验跨应用发送。

X11、Windows 与 macOS 在切换到独立应用前，还在工作台获得前台焦点时独立按一次 F9。Windows 与 macOS 用例在工作台前台、独立应用前台两次投递前，都要连续两次观察主窗口最新授权版本一致且已启用。结果分别记入 `workbenchTarget` 和 `crossAppTarget`，回执缺失时不重发。工作台前台探针只向测试启动器持有的前台工作台进程投递。macOS 探针保持一次 120 ms 按压后释放。收据须确认工作台保持焦点，Raw 仅新增一笔已接纳 TX 和完整回环。前台路径失败时继续收集跨应用和释放证据。Wayland 同样在独立客户端场景前核对工作台前台发送。

macOS 辅助程序通过 Launch Services 启动一个专用计算器实例。切换和按键前后核对系统报告的前台进程与该实例一致，并记录实际及预期的进程 ID。探针在登录会话中分别投递修饰键和带平台标志的功能键。先确认独占的 F10 收到一次系统按下与释放回调，再以相同方式投递 F9，检查工作台写入。发送超时时保留最后一页 Raw 并继续验证停用与释放。辅助程序退出时请求结束其启动的计算器实例。系统回调缺失时，先运行[两架构输入诊断](../testing.md#持续集成)，确认系统能收到探针的 F10 按下和释放，再运行工作台的 F9 与 Raw 收发。

在独立 Windows、macOS 和 Linux 桌面运行同一候选，记下系统版本和 Linux 会话类型。

1. 用 F1 或菜单打开「快捷键速查」，搜索「全局发送热键」。确认初始状态关闭。在可写实时会话输入唯一短草稿，显式录入并保存独占组合。分别在工作台前台和另一应用前台按下，使用 Raw TX 与对端核对每次只写一笔最终字节。保持按键超过系统连发延迟并确认只有一笔。
2. 尝试与发送编辑器、应用内键位及另一个应用的独占键位冲突。核对错误位置、草稿和原注册。换键与停用后旧键应能由另一个应用注册，关闭或重载窗口后重新打开速查显示关闭。
3. 切换到另一打开会话并用不同草稿复验，只允许当前已授权会话产生 TX。检查空稿、断连、撤权、回放、速查弹窗、发送预处理面板、非工作台页面和托盘隐藏时无新增 TX。打开次窗口并置前，核对热键不会发送到另一个窗口。
4. 保留候选 SHA、实际按键、前台窗口、注册及冲突记录、Host 操作与字节范围、对端回执。系统热键的独立桌面证据、物理串口和正式安装包分别登记。

Wayland 专项另外记录 `xdg-desktop-portal`、GlobalShortcuts 接口及桌面后端版本，从系统弹窗核对批准、取消、拒绝和实际分配的键位。启用后从原编辑入口打开系统设置（v2），或按提示在桌面设置（v1）修改组合。尝试冲突及取消，检查原绑定保留。确认改动后核对速查显示实际分配的新键，旧键没有新增 TX，新键只对当前授权目标有效。撤回系统绑定后核对「已关闭」。用另一个系统应用获得前台，再以一个物理按键周期核对一笔 TX。关窗或重载时检查待定请求及原会话释放。无头 IPC 夹具检查设置入口、错误反馈、状态回执和目标失效。真实系统分配、冲突与按键在独立 Wayland 桌面验证。系统缺少 GlobalShortcuts 服务时，记录发行版及桌面环境并检查明确反馈，保留该环境的兼容验收。

门户退出或 D-Bus 服务名交接后，核对绑定关闭、旧会话零新增 TX，然后显式申请新绑定。Rust 测试使用 D-Bus 信号核对进程断开以外的服务名交接。

在运行候选的同一图形会话记录以下输出。测试源码候选时 `HEAD` 应与构建输入一致，测试安装包时同时记录包的 SHA-256。

```sh
git rev-parse HEAD
printf 'session=%s desktop=%s\n' "$XDG_SESSION_TYPE" "$XDG_CURRENT_DESKTOP"
gdbus call --session --dest org.freedesktop.portal.Desktop \
  --object-path /org/freedesktop/portal/desktop \
  --method org.freedesktop.DBus.Properties.Get \
  org.freedesktop.portal.GlobalShortcuts version
```

## 大块粘贴与粘贴保护

[#1777](https://github.com/YanChao001/serial-workbench/pull/1777) [双标签切换](../../e2e/browser/ansi-screen.spec.ts)用两个同名端口，分别设置不同的 LF 回列选项。在第二个会话展开旧正文，聚焦发送并按住空格。用鼠标或 Shift+F8 切到第一个会话，松开空格，再用鼠标或 F8 返回。两次切换均核对焦点落在活动标签上，键盘发送关闭，无旧预览、粘贴请求或按键发送。重新启用并确认 `NEW`，仅第二个会话收到一次粘贴请求，内容为 `4E 45 57`。主动改回 HEX 或会话换代后不再恢复原 ANSI 视图。

[#1659](https://github.com/YanChao001/serial-workbench/pull/1659) [中英终端](../../e2e/browser/ansi-interactions.spec.ts)展开正文后从操作目录移除 `transfer.paste`，保留 `session.tx`。预览消失，焦点从正文控件回到键盘发送开关，原位提示可粘贴到发送区。Windows 上回到终端按 Ctrl+V、Shift+Insert、`x`，只发送 `78`。恢复能力后须重新粘贴，正文保持隐藏。同会话[已提交的粘贴](../../src/features/workbench/use-ansi-paste.test.ts)仍可请求取消，按回执分别显示已写与未知字节数。

[#1649](https://github.com/YanChao001/serial-workbench/pull/1649) 在[终端确认区](../../e2e/browser/ansi-screen.spec.ts)核对同名设备标识和含括号的字节总数。已有待确认粘贴时，只改变设备标识，原会话号与代次不变。确认区应关闭，键盘发送应关闭，切回原设备也不能恢复。核对没有新增粘贴或手动发送。

IO-12 和 TERM-10 共用 Host 的 `transfer.paste`。在可写会话的接收区切到「ANSI 终端」，启用「发送键盘输入」，聚焦终端后粘贴多行文本。确认区出现后先取消，核对没有发送请求。对端启用括号粘贴后重复，分别保留和关闭「本次使用括号粘贴」，对照待发送字节数、换行转换及包裹序列。每次确认只提交一个绑定当前会话代次的独立任务。默认自动分块，按当前串口配置计算限速和块长，块间至少等待 20 毫秒。

**确认区核对。** 用[中英文无头测试](../../e2e/browser/ansi-interactions.spec.ts)粘贴两行含制表符、末尾带换行的内容。核对目标、字节数、两行、末尾 CR 和 1 个其他控制字符。CRLF 和 LF 统一为 CR，末尾 CR 不另计空行。字节总数包含括号包裹，控制字符统计只看正文。正文默认不挂载，按 Tab 和 Enter 查看转义文本。下拉选项与确认区分层响应 Esc，取消后焦点回到终端。再次粘贴相同或不同文本都要隐藏正文并重新聚焦确认区，发送门关闭或配置换代后撤销草稿。以上步骤累计零写入。用[组件测试](../../src/features/workbench/use-ansi-paste.test.ts)核对 UTF-16、连续换行、双向控制符、超限和更换目标。

**确认前对端切换模式。** 对端开启括号粘贴后粘贴一行 `echo 7`（含末尾换行），预览应为 19 字节。对端关闭括号粘贴后按住 Enter，确认区应提示模式已变更，标明正文末尾 CR 可能执行命令并更新为 7 字节，保持零写入。松开并再次确认才提交一次 `echo 7\r`。从其他控件移入确认按钮的重复回车也不得发送。见[粘贴与尺寸应答测试](../../e2e/browser/ansi-interactions.spec.ts)。

**UTF-8 字符与行间隔（LINE-12）。** 关闭本次括号粘贴后，可在确认区选择 1 至 1000 毫秒之间的预设间隔。每个 Unicode 标量单独发送，组合字符可能含多个标量。间隔从上次写入结束起算，实际等待还受限速和设备写入影响。切换括号模式或重新粘贴后恢复自动分块。非 UTF-8 或启用括号粘贴时隐藏此选项。

粘贴 `A中😀` 并选 50 毫秒，确认前应显示 8 字节且不发送。确认后只提交一次 `transfer.paste`，带 `utf8Characters: true`、4 字节块上限和选定间隔。用 `cargo test --locked -p serial-workbench-host --test file_transfer utf8_paste` 验证三次写入的字节范围为 [0, 1)、[1, 4)、[4, 8)，并核对非法 UTF-8 或超出块上限的字符会在发送任何前缀前被拒绝。

粘贴多行文本时可另选行间隔，单行或仅末尾有换行时隐藏。粘贴 `A中\r\n😀`，选 10 毫秒字符间隔与 250 毫秒行间隔，确认将换行转为 CR，提交一次共 9 字节。Host 对 CR、LF 和跨块 CRLF 分别只计一次行尾。行尾等待至少 250 毫秒，其余字符等待至少 10 毫秒。间隔与速率限制取最大值，最后一块完成即结算。用 `cargo test --locked -p serial-workbench-host --lib --test file_transfer paste` 核对混合换行、末尾换行、部分回执和取消后无尾部写入。

用 `pnpm test:ui e2e/browser/ansi-screen.spec.ts --workers=1` 核对 Chromium 的剪贴板事件、焦点、确认前静默和两种发送字节。自动分块时，1200 波特、8N1 的会话在两种括号模式下均应提交 120 B/s、12 字节块和 20 毫秒最小间隔。用 `pnpm exec vitest run src/features/workbench/use-ansi-paste.test.ts` 核对接纳回执前请求取消时，客户端等到原操作 ID 才提交取消，并保持等待直到收到结算。等待期间不接纳另一份粘贴。

[终端粘贴](../../src/features/workbench/use-ansi-paste.ts)等待 Host 的真实终态。取消时保留已写前缀，存在结果未知的字节时单列数量。仅在成功、已写字节等于提交长度且未知字节为零时显示发送完成。浏览器用例分别核对取消后已写 12 字节，以及停止后已写 12 字节、另有 3 字节结果未知。每次确认对应一次提交，不能自动补发。

用 `cargo test --locked -p serial-workbench-host --test file_transfer paste_` 在可控时钟下检查分片顺序、限速等待、独占租约和编号回执。让另一写任务在两块间尝试发送，核对它在粘贴分片之后写入。第一片后取消时，核对已写 2 字节、未知 0 字节。另将 5 字节分成 2、2、1 字节三片，第二片只确认 1 字节，核对累计已写 3 字节、未知 1 字节，末片未提交。对照指标和两条分片回执，确认关停后仍可查证。确认后若要停止等待或取消发送，分别按[Host 操作契约](../contracts/host-v0.md)处理。

实机用独立串口对端收集粘贴长文本、普通发送和取消后的接收字节及时间。覆盖缓冲受限的实际目标、各自的可用波特率和括号模式，核对块间时序、没有交错及停止后无额外粘贴字节。正式签名包在独立环境安装后复验系统剪贴板、键盘焦点和同一发送场景。

## 定时与循环发送（IO-09）

[#1894](https://github.com/YanChao001/serial-workbench/pull/1894) 的[停止回归](../../e2e/browser/tool-stop.spec.ts)覆盖定时发送、日历任务和命令序列。按住停止时，同一会话的后台任务从 A 换成 B。原先前两项会误停 B，命令序列丢失焦点。鼠标和空格键各验一次，松开后取消请求为零，焦点落在 B 的状态上。重新按下停止，期间只刷新 B 的进度，松开后仅取消 B 一次。

[#1891](https://github.com/YanChao001/serial-workbench/pull/1891) 在[同名会话](../../e2e/browser/repeat-send.spec.ts)中用第一个设备提交一次 `CA FE`，进度读取失败后切到第二个设备，不能查询或停止第一个任务。返回原会话，375 × 420 下焦点落在重查，重查与停止同排，辅助说明都含设备与会话代次。重查后请求停止，切到第二个设备输入 `BB`，迟到的停止错误不改草稿、焦点和状态。只有原会话能查到停止终态，主机只收到一次启动和一次停止。

[#1863](https://github.com/YanChao001/serial-workbench/pull/1863) 用 `scheduled send keeps confirmed` 在 `01 02` 后输入候选 ` FF`，每轮预览保持 2 B，输入框不移动。选词时按住启动、载入草稿再确认，松手不请求授权也不覆盖编辑。接收条件取消选词不展开超时。重新启动才提交 `01 02 FE` 和 250 ms 周期。

[#1708](https://github.com/YanChao001/serial-workbench/pull/1708) [按住开始期间改稿](./automation.md#按住启动期间改稿)取消旧按压。[定时发送组件](../../src/features/workbench/repeat-send-tool.test.tsx)同时验证仅接收游标从 1 推进到 27 时原按钮保持可用，松手提交一次，沿用原发送内容并使用游标 27。

[#1703](https://github.com/YanChao001/serial-workbench/pull/1703) 在英文浅色窗按住「开始定时发送」，虚拟会话切换为参数待确认再恢复。松开鼠标或空格后未启动任务、未写出字节，目标处保留焦点和未提交提示。核对原始字节 `01 FF`、周期 250 毫秒，重新按回车只提交一次当前会话和代次。

运行 `pnpm test:ui e2e/browser/repeat-send.spec.ts e2e/browser/calendar-schedule.spec.ts e2e/browser/rule-trigger.spec.ts --grep "press expires"`，用[同一按压步骤](../../e2e/browser/schedule-activation.ts)分别检查[日历任务](./automation.md#日历定时任务auto-08)和[自动应答](./automation.md#规则触发auto-07)。

[#1612](https://github.com/YanChao001/serial-workbench/pull/1612) [定时发送](../../e2e/browser/repeat-send.spec.ts)在 410 像素窄窗选中轮次 2，整段插入分行的 1 与 2。原生数字框原先会显示 12 并允许启动。现在清空无效项、提示 1 到 64 并禁用启动。分隔空格、夹字母、单位或逗号同样拒绝。更正后核对上下键各步进一次。仅在空值会阻止执行的表单使用这一控件。

**编辑与校验。** [#1525](https://github.com/YanChao001/serial-workbench/pull/1525) 同时输入半字节 A、9 毫秒周期和 65 轮，核对三个输入框各自的错误，修复后恢复预览。100 毫秒周期的抖动上限为 49 毫秒，改为 101 后允许 50。折叠时标出时间参数错误，清空接收条件后隐藏的超时不阻塞也不提交，恢复条件时重新校验。按住 Enter 移到「使用发送草稿的字节」不覆盖原值。重开任务只恢复观察，默认参数标为本地草稿。

**停止与重查。** [#1524](https://github.com/YanChao001/serial-workbench/pull/1524) 在 375 × 420 窄窗模拟任务查询失败，核对目标、任务状态、停止入口和操作后焦点。关闭重开后复查同一任务，停止请求发出后继续等待真实终态。用[组件回归](../../src/features/workbench/repeat-send-tool.test.tsx)分别让停止回执先到、查询先得到终态以及查询失败。确认同一时刻只有一次观察，迟到的失败不再报警，旧列表不会把终态改回运行中。

**HEX 完整性。** 在发送、启动、停止和期望应答四个字段分别执行[长输入回归](../../e2e/browser/repeat-send.spec.ts)。用 `41` 加空格补到 1,024 个字符，再追加 `42`，保留尾部并提示字符上限。连续输入 257 字节时提示 256 字节上限。`A` 和 `B` 分行粘贴时仍是两个无效半字节。任一输入有误时撤下帧预览并禁止启动。接收条件有误时，折叠后仍显示提示。四项都改为分行的 `41` 和 `42` 后，明确启动才提交，核对四项均为 `QUI=`。

**键盘确认（UX-02）。** [受控发送回归](https://github.com/YanChao001/serial-workbench/pull/1223)在 HEX 输入框按住 Enter，用 Tab 移到开始按钮。重复的 Enter 不应发起定时任务授权。松开再按才可提交。多端口广播和[发送式回放](./replay.md#发送式回放保护log-14)同样检查确认前零发送。保留编辑区换行和专用按住发送功能。

签名自动化参考包 0.1.6 提供 `swb.reference.automation.repeat`。在独立任务中对确切会话代次提交 `sendBase64`、`periodMs` 和 `count`，可设置首次延时、抖动、RX 启动或终止条件，以及本轮期望应答。周期为 10 至 60,000 ms，每次最多 64 轮。抖动须小于半周期，以保证计划时隙的顺序。开始条件从延时后的当前源尾部起算。持有租约期间核对本轮写入和应答，轮间等待释放租约。观察到终止条件后停止接纳下一轮，已经提交的写入仍按实际结果结算。跨留存缺口或配置换代停止。每轮记录预计时隙、提交子动作前的任务时钟及操作 ID，实际写入时间和范围从该 ID 对照 Host 回执。

用 `node --test scripts/reference-repeat-send.test.mjs scripts/reference-automation.test.mjs` 核对单调调度、错过时隙、拆段触发、旧数据隔离、应答与取消。[自动化参考包](./extensions.md#自动化参考包后台应答)的签名后台用例还以 Virtual Echo 检查三次确切完整 TX、每轮应答及终止条件停止后续写入。

**草稿保护。** 进入「定时发送」，输入 `AA 55`，将周期改为 314 毫秒。按 Esc 关闭时应询问是否放弃未提交的内容。取消后字节和周期都保留，明确丢弃后重开恢复默认值。任务结束后再次编辑也要保护新内容。共享会话另见[定时发送撤权验收](./lan.md#多客户端写入仲裁net-11)。

在工作台菜单打开「定时发送」，核对当前端口、会话代次和每轮预览。用 `pnpm test:ui e2e/browser/repeat-send.spec.ts --workers 1` 核对使用现有发送草稿、独立任务、禁止按回车误发、权限拒绝、重开后继续停止及真实终态。配置待确认、控制结果未知、文件协议独占或正在释放时，保留草稿并禁止启动。挂起授权检查，暂停写入后恢复，再返回允许。此时应提示未提交，只有再次点击才会启动。已接纳任务在暂停写入期间仍可观察和停止。任务接纳后拒绝读取进度，关闭再重开面板，核对原任务 ID 仍在且不能重复启动。恢复读取后复查并停止，确认只提交过一次，收到取消终态才可再次编辑和启动。

默认 Host 嵌入 `swb.builtin.automation`，工作台优先选择 `swb.builtin.automation.repeat`。独立安装的自动化参考包仍能提供同一调度契约。`node --test scripts/product-automation.test.mjs scripts/components-build.test.mjs` 核对首方编译、归档摘要和发行描述。随包签名更新使用 `sign_builtin_automation`，参数顺序与 `sign_builtin_chart` 相同。原生首次启动与重启测试 `native_node_bundled_protocol_registers_on_first_start_and_restart` 核对首方动作登记、拒权和 Virtual Echo 应答。

实际串口验收用独立对端记录完整字节和各轮接收时刻。分别检查固定周期、抖动范围、错过时隙后的发送间隔，以及拆分起止标记、逐轮应答和取消后停止。把对端原始记录与 Host TX 回执关联。正式发行安装用同一发行候选核对离线首次启动和重启的动作登记，再运行上述收发场景。

## 命令库变量与行尾（IO-05、IO-07）

[#1898](https://github.com/YanChao001/serial-workbench/pull/1898) [空库首屏](../../e2e/browser/command-library.spec.ts)覆盖中文 1120 × 740 和英文 375 × 360。无分组时隐藏禁用的筛选和空列表，保留新建和归档操作。返回列表与取消选择文件后分别回焦新建、导入按钮，不写入。新建第一组和导入首份归档各写入一次，收到回执后显示分组，短窗首行可完整点选。等待时移焦关闭按钮，回执不抢焦点。草稿保留，零发送。

[#1823](https://github.com/YanChao001/serial-workbench/pull/1823) [命令库选词复验](../../e2e/browser/command-library.spec.ts)。在无头 Chromium 输入 `ceshi`，旧版点击保存会写入一次，点击替换会把拼音带入发送草稿。现分别在命令正文和分组名称按住保存，确认“测试”后松手，焦点仍在原框。一次撤销回到原值，取消另一轮选词后仍能重做。明确保存一次，重开核对中文，零发送。

模板中将可选参数设为空值，按住替换再确认必填参数，原草稿 `AT+STATUS` 保持不变。取消可选参数和正文中的选词后，保留空值和两处引用，重新确认才载入。文件预览打开时按住替换正文并取消选词，正文和预览均保留。系统输入法与真实窗口另验。

[#1798](https://github.com/YanChao001/serial-workbench/pull/1798) 在 406 × 640 英文窗口筛选两页都命中的命令，鼠标编辑末页模板并保存。原提示曾使分组下移 26 像素。现筛选和导入、导出同排，位置保持不变。保存回执只标记对应行，移焦后仍可核对备注，翻页后清除标记。返回列表无需重读，重开命令填写变量得到 `AT+READ=7`，发送草稿仍是 `AT+STATUS`。一次写入、零发送。

[#1759](https://github.com/YanChao001/serial-workbench/pull/1759) [命令库回归](../../e2e/browser/command-library.spec.ts)先跨页移动，再在 760 × 640 下新建分组。输入 Recovery 与等待新回执期间均不显示上一笔保存成功，第二笔成功后才重新显示。另验开始移动和按 Esc 取消不会带回旧成功提示，焦点回到来源命令，未多写或发送。导出后新建命令，名称框获焦，导出提示消失。

按住「使用空值」时用 Shift+Tab 把变量从 1 改成 2，再将鼠标移回按钮松手。保留 2 和输入焦点。按住「替换发送草稿」再把 2 改成 3，预览中两处引用都更新，原草稿仍为 `AT+STATUS`。重新按 Enter 后才加载当前预览并回焦命令库入口。两次操作不保存命令，不发送字节。

[#1740](https://github.com/YanChao001/serial-workbench/pull/1740) [分组编辑与空分组](../../e2e/browser/command-library.spec.ts)。中文深色 1400×925 下，分组编辑窗从 768×576 缩到 544×192。英文浅色 375×360 下，连续长组名换行，名称和返回操作完整可见。新建与编辑分别标明用途，编辑保留原组名。进入聚焦名称，用回车激活「返回列表」后恢复原窗口尺寸、焦点回到各自入口，零写入、零发送。空组浏览时提示新建或移入，移动时提示「放到组末尾」，保留单独的筛选无匹配状态。

[#1739](https://github.com/YanChao001/serial-workbench/pull/1739) [命令库按压复验](../../e2e/browser/command-library.spec.ts)。从 Modem 选中 Command 0，按住「放到组末尾」再用键盘切到 Controller。释放鼠标后未移动，焦点留在新组的落点，辅助说明包含命令、来源和目标。重新按回车后只移动一次。

分别编辑分组和命令，按住保存、取消或确认删除期间改名，松开后仍聚焦名称并保留最新草稿。确认删除失焦后恢复普通删除，Tab 与 Shift+Tab 可依序往返。单独保存一次后显示最终名称，全程零发送。

[#1710](https://github.com/YanChao001/serial-workbench/pull/1710) [命令库编辑](../../e2e/browser/command-library.spec.ts)在 420 × 580 中文深色窗口用 Page Down、↓ 和 Enter 编辑第二页命令。原先保存后跳回第一页，筛选清空。现等待回执后原位更新，保留筛选的大小写和空格，回焦已保存条目。再次点当前组不重读目录，往返翻页重开可见新备注。1060 × 640 英文浅色窗口同时翻到分组和命令第二页，原来分组栏的下一页单独换行。两栏现用带提示的前后翻页图标，四个按钮保持同高对齐。改名后仍匹配备注时保留筛选。406 像素窄窗改名后不再匹配时清除筛选并解释，保持第二页和新名称。每例一次保存、零发送。主动移焦到关闭按钮时不拉回。

[存储回归](../../crates/host/src/storage/command_library.rs)用 34 条命令核对覆盖第 33 条的名称、备注、正文后分页边界及顺序保持，旧版本续读被拒，新版本返回修改后的条目和相邻命令。运行 `cargo test --locked -p serial-workbench-host --lib storage::command_library::tests -- --test-threads=1`。

[#1669](https://github.com/YanChao001/serial-workbench/pull/1669) [模板变量](../../e2e/browser/command-library.spec.ts)从有值删至空时恢复待填，不再自动填入空参数。可定位首个缺项、显式使用空值或撤销空值。仅含空格时提示并保留原文。420 像素中文单变量模板展开为零字符时，解释原因并禁用替换，Esc 后 `AT+STATUS` 保持。580 像素英文两行控件对齐，第二个视图载入后第一个视图的 `AT+FIRST` 和末位选区保持。载入零写入，主动发送一次的 UTF-16 LE 正文、首尾空格和 CRLF 与预览及行尾设置相符。

[#1668](https://github.com/YanChao001/serial-workbench/pull/1668) 在[命令库](../../e2e/browser/command-library.spec.ts)选中变量 `中`，按 Tab 到“使用空值”，按住空格再 Shift+Tab 回到变量。重复键不覆盖选区，两个引用的预览一致。直接在输入框内按住空格仍能连续输入。Esc 保留 `AT+STATUS`，零保存、零发送。取消文件替换保留 `41 42`，按住 Enter 确认后正文严格为 `00 FF 24 7B`，没有额外换行，撤销、重做和保存重开保持一致。

**主发送区行尾。** 在[自定义行尾](../../e2e/browser/send-conversion.spec.ts)中分行粘贴 `A` 与 `B`，两个半字节仍分开，提示错误位置，发送快捷键只选中错误字符。关闭浮层后仍禁发。重新打开，分行粘贴 `0D` 与 `0A`，正文 `A` 主动发送一次得到 `41 0D 0A`。

**编辑与装载上限。** [字段校验](../../src/features/workbench/command-library-validation.test.ts)按 UTF-8 计数，分组名和命令名最多 192 字节，备注最多 1,024 字节，正文最多 65,536 字节，与发送编码无关。在[命令库](../../e2e/browser/command-library.spec.ts)超限时保留原文，撤销和重做同步字段提示。按钮、回车和离开确认均不能保存无效命令。修正后保存，重新打开核对完整正文。

**变量与行尾。** 仅填写变量时不写命令库。用单变量模板检查展开超过 65,536 字节时无法替换草稿，修正后核对多行预览和载入文本。粘贴自定义行尾时，分行的 `A` 与 `B` 不能合成 `AB`，分行的 `0D` 与 `0A` 可以保存。

在工作区命令库打开已保存的命令。`${name}` 代入指定值，`$${name}` 保留字面量。变量名区分大小写，以 ASCII 字母或下划线开头，后续可包含 ASCII 字母、数字、下划线、点和连字符。重复变量使用同一个值，替换值中的占位符保持原样。确认有显式空值选项，未赋值和超出草稿字节上限时无法载入草稿。

在 A 视图输入 `AT` 并手选 CRLF，切到 B 再切回 A，预览仍为 4 字节。将自定义行尾改成未写完的 HEX，切回后应保留输入并禁止发送。显式连接时，未绑定草稿的正文、手动行尾与命令选项一起转入当前视图。手选行尾仅在本次编辑期间保留。

**编辑原始换行。** 从 HEX 转入文本时，CRLF、CR 和 LF 在输入框里都显示为一次换行。已有换行未被编辑时保留原始字节，新输入的换行按文本框的 LF 处理。用[转换回归](../../e2e/browser/send-conversion.spec.ts)在相邻 CRLF 和 LF 之间分别退格、删除，切回 HEX 核对保留的是另一组字节。删除 `A\rX\nB` 中的 X 后显示一个换行，撤销和重做保留焦点、选区及原始字节。另见[配对设备的逐笔回执](./connections.md#在线配置恢复conn-16)。

[草稿回归](../../src/features/workbench/workspace-send-panel.test.tsx)将全局自定义行尾设为 `00 FF 0A`，输入 `A`，切到 LF 后再切回自定义。预览与发送均为 `41 00 FF 0A`。没有手动编辑过自定义字节时使用最新全局值。手动清空表示不追加字节，未完成的 HEX 保留原文并禁止发送。

载入命令后核对发送格式与编码。命令自带行尾优先，恢复时回到该视图原来的手动值或默认值。分别用 Enter 恢复文本行尾、空格恢复自定义 HEX 行尾，按钮消失后焦点回到发送草稿，正文和选区不变，不追加发送。核对正文先按发送格式编码，接着追加行尾，最后追加校验。按校验设置分别核对计算范围是否包括行尾。对照最终预览与实际 TX，验证载入草稿时 TX 计数保持原值，替换后含非法 HEX 时发送不可用。软件回归使用 `pnpm test:ui e2e/browser/command-library.spec.ts`。实体串口与发行候选按各自阶段验收。

### 命令库编辑冲突

[#1711](https://github.com/YanChao001/serial-workbench/pull/1711) [无头复验](../../e2e/browser/command-library.spec.ts)模拟其他窗口改名并递增版本。旧界面重载后仍拿旧稿版本保存，再次被拒。修正后，430 × 660 英文窗口保留本地名称和撤销、重做，旧稿无法保存、删除或载入发送区。尝试关闭时无「保存并继续」。目录可读但命令页权限被撤销时不替换编辑状态，恢复权限后再查看新版本。

确认框默认聚焦取消。显示最新版本号、本地名称和放弃范围，最新页中能按 ID 找到原条目时显示已保存名称。Esc 回到查看按钮，旧稿仍在。明确放弃后回到新名称，重开编辑只提交一次。核对范围为新目录的分组首页和该页仍包含原组时的命令首页，不按名称猜测已移动或删除的目标。

425 × 680 中文窗口里，删除时版本已变化，冲突说明与操作同屏。没有本地改动时重载直接回到原条目，零写入。两个场景都没有发送数据。另用存储已满复验普通写入失败，撤销、重做并重试成功。

## 发送与命令库的编辑撤销（UX-12）

[#1666](https://github.com/YanChao001/serial-workbench/pull/1666) 在[同一会话的两个视图](../../e2e/browser/global-send.spec.ts)都输入 `AT`。第一份从末尾反选 `T`，第二份光标放在开头。切回后按 F6，第一份输入 `B` 得到 `AB`，第二份输入 `C` 得到 `CAT`。旧热键事件均不写入，新热键仅发一次 `CAT`。用[60 行草稿](../../e2e/browser/composer-input.spec.ts)检查切回前后的滚动位置、选区和方向。切换标签不抢焦点，F6 后键入只替换原行。另测[正文更新、清空与重新载入](../../src/features/workbench/draft-store.test.ts)，旧编辑器不能把坐标写到新正文。

[#1609](https://github.com/YanChao001/serial-workbench/pull/1609) [发送编辑器](../../e2e/browser/mixed-send.spec.ts)粘贴超过保存限制的长行。继续增加缩进不得改变选区或正文。即使减一次缩进后仍超限，也能逐步缩短并撤销，还原完整内容。编辑期间零连接、零发送。

发送区沿用多行编辑器的撤销与重做。在命令库打开一个命令或分组后，名称、备注、正文、发送格式、编码和行尾按编辑顺序进入当前草稿的撤销栈。保留原始输入，撤销、重做不完整的自定义 HEX 行尾时同时恢复校验文本和保存可用性。连续输入按同字段的短时编辑合并，切换控件、粘贴和修改选项保留独立步骤。

```text
宽窗                                窄窗
名称 [Modem reset       ]            名称 [Modem reset]
备注 [恢复模组默认设置  ]            备注 [恢复模组默认设置]
正文 [ATZ               ]            正文 [ATZ       ]
格式 [文本]  编码 [UTF-8]  行尾 [LF]  格式、编码、行尾
[撤销编辑] [重做编辑]      [取消][保存] [撤销编辑] [重做编辑]
                                    [取消][保存]
```

复用两个同高的次操作按钮，宽窗在操作栏左侧，窄窗随空间换行。键盘可在当前表单用 Ctrl/Cmd+Z、Ctrl/Cmd+Shift+Z，Windows 和 Linux 也可用 Ctrl+Y。保持焦点，动态宣告编辑结果。撤销到初始值后，关闭无需再确认丢弃。撤销后新编辑清空重做分支。切换编辑对象、取消或收到保存终态时结束该草稿的历史。保存失败保留草稿及历史。撤销和重做本身不提交命令库变更或串口写入。

无头验证命令字段跨控件撤销、键盘和按钮、窄窗换行、无保存副作用、新编辑截断重做、无效输入复原、保存结算及不同编辑对象隔离。发送编辑器回归同时核对正文、缩进、注释、选区和发送的字节。

2026-12-13，Windows Chromium 复验 [IO-01 与 UX-12 的离线草稿](../../e2e/browser/mixed-send.spec.ts)和[命令编辑、行尾覆盖](../../e2e/browser/command-library.spec.ts)。撤销与重做保留焦点，Ctrl+Y 可恢复缩进和未完成的 HEX，编辑期间不连接、不发送。IO-05 另用 [Host 录制回归](../../crates/host/tests/support/tx_capture.rs)核对 UTF-16LE 编码后追加 CRLF 再计算 Sum8，完整、部分和结果未知的写入按实际回执归档。[PR #379](https://github.com/YanChao001/serial-workbench/pull/379)

## 命令库归档（IO-07）

[#1916](https://github.com/YanChao001/serial-workbench/pull/1916) 挂起首次读取时检查[命令库](../../e2e/browser/command-library.spec.ts)只显示加载状态，不提前挂载筛选、新建和导入。此时关闭并切换工作区，旧读取返回后不应覆盖新库。空库读回后显示新建分组和导入，已有分组时显示列表工具栏。Windows 文件对话框按此顺序核对导入、导出与焦点。

[#1897](https://github.com/YanChao001/serial-workbench/pull/1897) 在[跨组拖放](../../e2e/browser/command-library.spec.ts)的 `during a command drag` 场景中，从 Modem 拖命令 2 到 Controller。缩窗或将筛选改到只剩命令 21 后，原先仍会提交移动命令 2。现在缩窗、切换筛选或窗口失焦均撤销落点，松手零写入。重新拖动时只改查询的大小写和首尾空格，仍只提交命令 2 一次。退出后保留发送草稿，全程零发送。

[#1655](https://github.com/YanChao001/serial-workbench/pull/1655) [移动与回焦](../../e2e/browser/command-library.spec.ts)选中命令 0 再拖命令 2 到另一组，受控 Host 不应收到请求。取消后重新拖动只提交命令 2 一次。筛选后拖动应只标一个落点，Esc 撤销并保留筛选和发送草稿。保存回执后回到移动按钮，条目已离开当前页时回到命令标题。等待期间另行移焦则不抢回。

在第二页筛选第 33 条，点移动、翻到第一页，再切至空组。顶部标出原组与命令，焦点落在「放到组末尾」。点取消或按一次 Esc，回到原组第二页，恢复筛选和移动按钮焦点，无额外读取或写入。进入分组编辑后返回，旧移动不再生效。

在 33 条命令的组中分别验证第二页首条移到第一页首条、第一页末条移到组尾。每页只读 32 条摘要，打开命令才读取正文。拖放到另一命令前或另一组时，等写入回执后再刷新列表。原位放置不发起写入。另一窗口改名引起冲突后，重新加载应清除旧的移动选择。

**命令库选词（UX-02）。** 在下方命令库用例中，模拟名称或模板变量组字期间的未标记回车。输入框保持焦点，命令不保存，发送草稿不替换。结束组字后，在名称框重新按 Enter 只保存一次。在变量框重新按 Enter 应保持焦点，再按 Esc 退出，原草稿 `AT+STATUS` 不变，零保存、零发送。系统输入法另验。

**模板载入（IO-07）。** 变量赋值后核对预览与载入的正文一致。空草稿用 Tab 移到「用作发送草稿」，空格载入后焦点返回命令库入口。有正文时按钮显示「替换发送草稿」，聚焦后按 Enter 才替换。两条路径都不提交命令库变更或发帧。

[#1632](https://github.com/YanChao001/serial-workbench/pull/1632) [同前缀工位和命令](../../e2e/browser/command-library.spec.ts)在 410 × 640 和 1400 × 925 都曾只显示相同的前缀。检查站位 A 和 B、同一通道的前端和后端，分组、当前标题、浏览和选择落点时均保留末尾标识。Tab 到移动按钮，确认后取消，焦点返回原按钮。重新打开后端命令核对名称与 HEX 模板。未改动时「返回列表」回到原行，改动后「取消」放弃编辑，标题栏关闭整个命令库。浏览和取消不写入、不发送。

**命令库浏览（IO-07）。** 在[命令库浏览器用例](../../e2e/browser/command-library.spec.ts)中用中文深色宽窗检查两栏首行对齐，用英文浅色窄窗检查长备注。初始提示选择分组，选中空组显示无命令。名称与移动同排，翻页栏完整可见，切换分组不写入或发送。

**按页筛选（IO-07）。** [#1383](https://github.com/YanChao001/serial-workbench/pull/1383) 选择分组后，按名称或备注筛选本页，忽略大小写及条件两端空白。首屏查下一页的命令应提示本页无匹配，不预读正文或其他页。手动翻页保留条件，切组清空。按 ↓ 聚焦首项，筛选框内按 Esc 先清空。移动时恢复全部落点，原页取消后恢复条件和焦点，不写入或发送。共用的[列表筛选](../../src/features/workbench/workbench-list-filter.tsx)另用[设备库用例](../../e2e/browser/workbench-tool-layout.spec.ts)核对组字期间的选中设备。

[#1636](https://github.com/YanChao001/serial-workbench/pull/1636) 在有多页命令的分组中查第 33 条，本页没有匹配时提示翻页键。筛选框内按 Page Down 后保留输入和焦点，按 ↓ 定位命令。回到筛选框按 Page Up 返回，Esc 清空。首尾越界、长按重复、带修饰键或组字时不读取新页。每次有效翻页只读取一页摘要，不打开正文、不保存、不发送。

**键盘编辑与删除（UX-02）。** 进入分组或命令编辑后，焦点落到名称。取消应回到原入口，保存刷新后按条目身份返回，条目不在当前页时回到列表标题。等待回执时移到弹窗关闭按钮，刷新不得抢焦点。按住 Enter 进入编辑或选择「删除」均不得写入，正文仍可连续换行。Tab 离开删除按钮应解除确认。重新选择并独立确认后只写入一次，焦点回到对应列表标题。用[命令库浏览器用例](../../e2e/browser/command-library.spec.ts)分别复验命令和空分组。

**键盘移动（UX-02）。** 在「移动」上再按 Enter、点「取消」或原位放置，应回到原命令的移动按钮且无写入。选中第二页首条后翻到上一页，焦点移到第一个可放置位置。按 Enter 并等候保存刷新，焦点跟到已移动的命令。若命令不在刷新后的页面，焦点落到命令列表标题。等候期间主动聚焦「关闭」时，回执不得抢回焦点。见[命令库浏览器用例](../../e2e/browser/command-library.spec.ts)。

[Linux 存储与 IPC 测试](https://github.com/YanChao001/serial-workbench/actions/runs/49545847933/job/152586665955)覆盖跨页顺序、满盘和回执缺失时事务回滚、权限及版本冲突。[Windows 原生桌面](https://github.com/YanChao001/serial-workbench/actions/runs/49560296628/job/152651541616)已核对单组单条归档的导入导出和焦点归还。

从桌面命令库导出 `.swb-commands.jsonl`，再导入另一个工作区，核对分组、顺序、正文、备注、编码和行尾。目标已有相同 ID 时，确认原命令仍能读取，导入副本位于自己的分组。取消文件选择后复查命令库 revision。用截断文件、已存在的导出路径和过期 revision 核对失败。用满盘夹具复查导入事务回滚，原有记录和 revision 仍可读取。

运行 `cargo test --locked -p serial-workbench-host --test shared_documents_host command_archives` 核对真实 IPC 和落盘。存储用例 `cargo test --locked -p serial-workbench-host --lib command_archive` 对照跨页顺序和失败回滚。`pnpm test:ui e2e/browser/command-library.spec.ts` 使用无头浏览器核对选择、取消和终态刷新。Windows 原生桌面门禁使用同一应用窗口的打开与保存对话框，核对导入后列表、导出归档的正文、备注、编码和行尾。保存路径的写入授权可读取导出终态，读取归档正文仍需独立文件授权。该作业保留 `command-archive-roundtrip.json`，记录对话框归属、焦点归还、归档 revision、文件字节数和摘要。

## 发送历史（IO-06）

[#1760](https://github.com/YanChao001/serial-workbench/pull/1760) [配对端受控复验](../../e2e/browser/lan-access.spec.ts)选择两条记录，重发第一条已接纳时撤销写权限。重新预览并恢复写权限后，重发按钮上方和辅助说明中均保留上次中断、已确认数量与操作号 `manual-tx-3`。键盘聚焦后回执与按钮同屏，写入请求保持 3 次（原始两次、重发一次）。[发送历史组件](../../src/features/workbench/send-history.test.tsx)另验清空选择、重选和下一笔未接纳均保留上次中断回执。新写入接纳后只显示新操作号。

[#1706](https://github.com/YanChao001/serial-workbench/pull/1706) [共享会话](../../e2e/browser/lan-access.spec.ts)选择 `STATUS?` 和 `VER?`，按住重发时暂停写权限再恢复。松开鼠标或空格后仍只有原来两笔写入，保留两项勾选和预览，聚焦目标并提示未发送。重新按回车后才新增两笔。[停止回归](../../e2e/browser/workbench-tools-layout.spec.ts)在首笔读取完成前按住停止，刷新同一目标的会话版本再松手，解除读取等待后零写入，焦点回到预览按钮。

[#1670](https://github.com/YanChao001/serial-workbench/pull/1670) [发送历史](../../src/features/workbench/send-history.test.tsx)中勾选第 1 条后展开更多记录，焦点落在第 41 条。按空格将它选作第二项，未读原始字节。按 Enter [固定、重载再恢复](../../e2e/browser/workbench-tools-layout.spec.ts)，焦点分别留在固定按钮、回到恢复记录。等待中改去搜索框，记录到达不移焦。420 像素英文[配对端](../../e2e/browser/lan-access.spec.ts)筛选只剩第二项时仍显示 `Resend #2`，时间戳整段换行。取消再勾选会清除旧预览，新预览按新顺序排列。清空选择回到可见行，全程无额外写入。640 像素中文复验列表倒序、预览与重发按勾选顺序，字节依次对应 `STATUS?` 和 `VER?`。

[#1649](https://github.com/YanChao001/serial-workbench/pull/1649) [列表、预览和重发按钮](../../e2e/browser/workbench-tools-layout.spec.ts)按各自来源区分同名设备。只更换设备标识就清空本次选择和预览，切回后仍需重新选择。核对组字和换设备期间零写入。[记录归属](../../src/features/workbench/send-history.test.tsx)按会话号和代次核对。打开回执不带代次，仅在没有当前快照且历史设备唯一时补全端口。同号换代或不同打开回执指向不同设备时保留记录，显示端口不可用。

在工作台菜单打开「发送历史」，按端口、时间和会话搜索。固定一条留存记录，关闭桌面后重开同一窗口，或重载配对工作台的同一标签页，核对固定记录随窗口存档恢复。旧操作移出当前投影后按 ID 查询，验证撤权清除记录内容。选择多条并预览原请求字节，核对可写目标的端口、会话和代次。浏览记录、固定及预览期间 TX 接纳数应保持为零。重发按选取顺序，每条等待其新操作的完整写入回执。部分写入、未知终态、输入发生变化、撤销权限和停止等待均阻止后续项，已接纳的操作仍可在任务中核对。

**共享会话。** 用 `pnpm test:ui e2e/browser/lan-access.spec.ts -g "LAN send history"` 复验。只给会话权限，发送两条命令。历史列表应显示当前连接中这两项回执。按勾选顺序预览并重发，核对实际提交字节与次数。复读时收回写权限应零新增提交。首条已接纳再撤权，应保留操作编号并停止后续提交，恢复后不续发。收回读取权限后隐藏预览和选择，焦点移至说明，Esc 返回菜单。等待期间关闭并换视图，或断线重连同一设备，迟到结果都不得写入。断线应关闭原窗口，工作区菜单与快捷操作都不可打开空窗口。

**历史筛选与键盘重发。** 在[工具窗用例](../../e2e/browser/workbench-tools-layout.spec.ts)中勾选并预览，组字期间列表保持不变。确认筛选后标出未显示的已选项，Esc 清空条件，↓ 聚焦可选记录。核对预览和已选顺序不变，输入法键码 229 不触发重发。 按住 Enter 确认重发，按钮切换为“停止”后，按键自动重复不能中断批次。松开再按才停止。复读历史字节时停止应无新增写入，重发前需重新预览。若焦点仍在操作按钮，结束后回到预览；已移到搜索框则保留原位。

**真实 Host 联测。** 运行 `pnpm build:web`，将 `SWB_TEST_HISTORY_BROWSER_OUTPUT` 设为新的收据目录绝对路径。执行 `cargo test --locked -p serial-workbench-host --test device_runtime_host paired_browser_reconnect::paired_browser_resends_history_in_preview_order -- --ignored --exact --test-threads=1`。受控对端只打开一次，不访问系统串口。先发送 FIRST，固定并重载同一标签页，再发送 SECOND。按相反顺序勾选，预览时对端仍只有两笔。确认后按 SECOND、FIRST 重发。独立 Raw 读取核对同一会话代次的四个操作编号及连续字节范围 [0,5)、[5,11)、[11,17)、[17,22)。以 `browser-receipt.json` 和 `host-receipt.json` 交叉核对。Windows 里程碑 CI 归档在 `paired-workbench/history/`。

用 `pnpm exec vitest run send-history` 验证输入撤权、字节变化、部分结算及未知终态。用 `pnpm test:ui e2e/browser/workbench-tools-layout.spec.ts --grep "send history"` 核对完整工作台入口。Rust ClientState 测试核对桌面存档、窗口隔离与无效输入保护。实际串口及发行候选继续验证。

## 混合输入（IO-02、IO-04）

在[混合输入回归](../../e2e/browser/mixed-send.spec.ts)将 `41` 补空格至 65,536 个 UTF-16 代码单元，再加 `42`。保留尾部，撤下预览，禁止装载。点击提示定位超出部分，边界处的补充字符应整对选中。退出保留原发送草稿。缩短空格使 `42` 正好落在上限内，预览和装载均为 `41 42`，主动发送后才收到 `41 42 0D 0A`（选 CRLF）。转换后的 HEX 草稿另按客户端保存上限检查。

## 发送草稿转义（IO-03）

[#1822](https://github.com/YanChao001/serial-workbench/pull/1822) [选词与 HEX 转换](../../e2e/browser/mixed-send.spec.ts)（IO-02、IO-03）。在 `A` 后预编辑 `ni`，检查 HEX 切换、展开转义和打开混合输入。再用 `KEEP` 作为主草稿，在混合输入的 `41 ""` 引号内预编辑同一拼音。选词时隐藏着色层，候选文字由原生编辑框显示，暂停缩进、注释和临时字节预览。点击应用保留候选和主草稿，确认后恢复着色与字节预览。深浅主题复核字符串、HEX 和注释，使用共享代码语法色。按下后先提交「你」再松开，旧按压仍不生效。重新点击才可转换，按 UTF-8 得到 `41 E4 BD A0`，全程零发送。

在文本草稿使用“将转义转为 HEX”展开 `\r`、`\n`、`\t`、`\0`、`\xNN`、独立的 `0xNN`、`\h(4F 4B)` 和 `<CR>`、`<LF>`。普通正文沿用选定发送编码，转义生成的字节直接保留，正文空白和另选行尾分别处理。核对草稿保留与选区、保存大小边界、转换后的预览和随后独立发送的字节。转换沿用现有草稿登记。转义不完整或转换超限时，保留草稿并选中问题文本。关闭错误通知后重新聚焦输入框，屏读仍能读出纠错说明，修改后清除旧说明。

HEX 草稿或自定义行尾输入奇数个数字、非法字母及补充平面字符时，核对对应字段显示的字符位置。在该字段按发送快捷键，核对错误范围被选中和 TX 接纳数保持为零。补全字节后重新核对预览。

## 发送校验（IO-13）

**切换发送模式。** [#1805](https://github.com/YanChao001/serial-workbench/pull/1805) [发送转换](../../e2e/browser/send-conversion.spec.ts)选择 Shift-JIS、CRLF 和仅校验正文的 Sum-8。`87 54` 可转成「Ⅰ」再转回，最终帧始终为 `87 54 0D 0A DB`。换成同样解读为「Ⅰ」的 `FA 4A`，切换文本和行输入均保留 HEX 草稿并提示原因。核对最终帧仍为 `FA 4A 0D 0A 44`，关闭校验浮层后焦点回到触发按钮。主动发送前零写入，发送后模拟端只收到这 5 字节一次。

**跨页与行尾。** 用[发送转换](../../e2e/browser/send-conversion.spec.ts)输入 64 个 A 和一个 B，选择 CRLF、Sum-8。默认校验范围为 `[0, 65)`，纳入行尾后自动终点变为 67，输入框仍为空。起点改为 64，核对末页 `[64, 68)` 显示 `42 0D 0A 59`。翻回首页核对 `[0, 64)`，再回末页，草稿不变且无写入。明确发送后核对模拟端收到的全部 68 字节。用[预处理](../../e2e/browser/send-preprocess.spec.ts)核对生成的 15 字节正文、CRLF 和校验值在两个面板中合计 18 字节。

**范围输入。** 在[校验回归](../../e2e/browser/send-conversion.spec.ts)输入 `02 07`，选 CRC-16/Modbus。起点 0、终点 2 均可补前导零至 16 位。再加一位或分行粘贴数字，保留完整输入并禁发，撤下追加字节和最终帧。终点填 3 时只标记终点有误，提示当前最大值 2。修正后主动发送一次，核对收到 `02 07 41 12`。

在发送栏打开「发送校验」，选择 Sum-8、XOR-8、CRC-16/Modbus、CRC-16/CCITT-FALSE 或 CRC-32/ISO-HDLC。CRC 支持两种字节序，Modbus 默认低位字节在前。范围使用从零开始的编码字节偏移，包含起点、排除终点。起点和终点分别留空时使用开头和末尾。默认只计算正文，可将已配置的行尾纳入。校验值总是追加在正文和行尾之后。切换草稿或会话代次后需要重新选择校验。 [Modbus 串行规范](https://www.modbus.org/file/secure/modbusoverserial.pdf)

运行 `pnpm exec vitest run src/features/workbench/send-checksum.test.ts src/features/workbench/send-panel.test.tsx` 核对标准向量、两种字节序、UTF-16LE、行尾、非法偏移和会话隔离。用 `pnpm test:ui e2e/browser/send-conversion.spec.ts` 在中文窄窗口核对 `02 07 41 12`、范围错误阻止提交和关闭面板后的焦点。

## 多端口广播（IO-17）

[#1862](https://github.com/YanChao001/serial-workbench/pull/1862) 用 `broadcast waits` 选择两个虚拟端口，在 `00` 后输入候选 ` FF`。字节预览仍为 `00`，摘要仍为每端口 1 B。按住确认按钮并完成选词，松手不发送。载入草稿、撤销替换时也要取消原按压，保留勾选和原稿。重新确认 `00 FE` 后，核对两端各收到一份相同的两字节请求和独立回执。

[#1705](https://github.com/YanChao001/serial-workbench/pull/1705) 在 480 × 710 中文深色窗选两个虚拟端口，填入 `00 FF`。按住鼠标或空格，让一端临时限写再恢复。另在鼠标按下后将一端波特率从 115200 改为 9600，确认按钮全程可用。[广播回归](../../e2e/browser/broadcast-send.spec.ts)核对松手时两端零调用、无新增回执，保留勾选与原稿并聚焦摘要。再按回车，每端各接纳一次原始两字节。与[发送式回放](./replay.md#发送式回放保护log-14)共用[按压复验](../../e2e/browser/schedule-activation.ts)，恢复后松手时指针仍命中确认按钮。另在按住确认时用 Shift+Tab 返回编辑框，把末位 `F` 替换为 `E`。`00 FE` 始终合法，松手仍不能发送或抢走编辑焦点。重新确认后两端各收到一份 `00 FE`。

**逐路停止和重查。** [#1528](https://github.com/YanChao001/serial-workbench/pull/1528) 在[受控测试](../../src/features/workbench/broadcast-send.test.ts)让停止失败分别早于、晚于原写入结算。等待期间能看到停止失败，读到终态后只呈现原回执。两路等待授权时，用键盘停止第一路，焦点留在该行。Tab 到第二路核对按钮关联的端口与代次，放行后只有第二路提交一次，焦点随按钮回到第二行。重查期间按钮消失也由原行接续焦点。

按[键盘确认步骤](#定时与循环发送io-09)检查两路模拟端口。确认前两路均未收到字节，重新按键后各收到一份相同载荷。

在同一工作台的当前 Host 选择至少两个已打开的可写会话。同名目标按完整设备目录标明来源。让其中一路暂时不可写，核对另一路的标识和勾选不变。预览一份最终发送字节并明确确认目标列表。宽窗让目标列表与字节预览并排，窄窗依次显示目标、字节、确认和逐目标状态。端口名自然换行，字节数和会话代次使用等宽数字。逐目标的停止及重查与该行状态相邻。

```text
宽窗                              窄窗
目标端口        │ 最终发送字节    目标端口
[ ] COM14      │ 53 54 41        [ ] COM14
[ ] COM15      │ 3 字节          [ ] COM15
[确认并行发送]                    最终发送字节
COM14  已接纳 [停止]              [确认并行发送]
COM15  终态                       COM14  已接纳 [停止]
                                  COM15  终态
```

[选择测试](../../src/features/workbench/broadcast-send-tool.test.tsx)中先选三路。若确认前一路变为只读、配置待确认、控制状态未知或处于文件协议独占期，禁止整组提交。勾选其他端口不会移除该路。原会话恢复可写后用最新修订，或显式移除不可用目标再确认。

**广播中断与恢复。** 运行 `pnpm test:ui e2e/browser/broadcast-send.spec.ts`。用两个受控端口发送 `00 FF`，让一路等候授权，另一路完成。分别将等待中的端口改为只读、撤销写权限或关闭面板。恢复权限并放行旧答复，核对只有已完成端口提交过一次，原回执仍在，另一行标明未发送及原因。两路均在检查时按 Esc，停在草稿确认框放行旧答复，取消关闭后核对原字节和两路零提交。会话换代、配置修订变化和文件独占另用选择测试核对。

**选择与草稿。** [#1529](https://github.com/YanChao001/serial-workbench/pull/1529) 两路已选时让一路不可写，确认区列出已选数、可写数和恢复方式。显式移除后焦点优先回到仍勾选的端口。按住 Enter 从 HEX 编辑区切到载入草稿按钮不替换，松开再按才载入。继续编辑或确认发送前可一步撤销，恢复原换行、焦点和选择。部分写入或结果未知后，修改空格仍提示本次会发送给全部选中端口，直到不再包含上次可能写入的会话。

**预览与结果。** 核对长于 64 字节的预览标明截取范围，完整字节数用于发送上限检查。中文深色窄窗保留失效目标的名称、代次和原因。确认后焦点进入逐端口结果，窄窗也能直接看到两路结果。部分失败或结果未知时，原表单的再次发送按钮应明确覆盖所有选中端口。重查只读取原回执。

确认后各路独立验权，并行送入各自的 Host TX 队列。验证两路相同字节、第三路拒权或配置修订变化、既有发送仲裁和独立完成顺序。接纳前取消不得投递。接纳响应在途时记录停止意图，收到确切操作 ID 后请求停止。对排队后取消或写入未知的端口，首次收到终态即展示已接纳和未确认字节数，移除停止按钮。失去观察时提示结果未知。手动重查只读取该行原操作，失败时保留已知回执，不重新发送。实际两设备、独立 Host 目标和正式发行分别记录已验证范围。

运行 `e2e/paired-browser.mjs` 时，使用含固定 Node 和首方 TCP 包的 Host，在同一独立 profile 打开 Virtual Echo 与 TCP 侦听。先不连接 TCP 对端，确认预览阶段没有提交。显式广播 `00 A5 FF 0A` 后，Virtual Echo 接纳并回显四字节，TCP 回执为拒绝、零接纳、零未确认。连接独立 TCP 对端后广播 `00 FF 0D 0A 80`，两路各接纳五字节，TCP 对端只收到这一帧。逐路用 CLI 对照操作 ID、会话代次和 Raw TX 回执，重开工具确认沿用原回执。关闭会话后由对端确认实际断连，关闭临时页签并保存测试布局后继续 MCP 验收。结果保存为 `receipt.json` 中的 `multiportBroadcast`，保留宽窄逐端口截图。

仲裁场景由独立 CLI 客户端先持有 TCP 会话的事务租约，再从配对工作台向两路广播 `43 00 54`。Virtual Echo 需先完成三字节回显。TCP 路必须已产生原始 TX 意图且仍在等待，随后只点击 TCP 行的「停止此端口」。核对同一操作结算为已取消，界面显示「已停止」和零接纳、零未确认。取消后的 CLI 和 Raw 回执一致，重开工具仍读原操作。原租约应保持有效至 CLI 显式释放，TCP 对端此时及关闭前都不应收到额外字节。实机需要两台已接线的独立对端，复验每路的实际接收、既有写入仲裁和独立停止。正式签名候选可用后，在独立环境断网安装并复验同一路径。
