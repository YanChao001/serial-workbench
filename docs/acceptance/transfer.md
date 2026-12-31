# 文件传输与设备文件验收

[专项验收目录](../acceptance.md) · [测试环境](../testing.md) · [需求账本](../feature-status.json)

[文件协议独占会话](#文件协议独占会话xfer-10) · [XMODEM 收发](#xmodem-收发xfer-01) · [YMODEM 批量收发](#ymodem-批量收发xfer-01) · [ZMODEM 双向与续传](#zmodem-双向与续传xfer-01) · [ZMODEM 单次自动接收](#zmodem-单次自动接收xfer-01)

[ASCII 文本文件发送](#ascii-文本文件发送xfer-02) · [Kermit 短包单文件收发](#kermit-短包单文件收发xfer-02) · [设备回读摘要比对](#设备回读摘要比对xfer-05) · [Kermit 单次重传](#kermit-单次重传xfer-05) · [市场 Node 传后校验](#市场-node-传后校验xfer-05)

[MicroPython 设备文件读取](#micropython-设备文件读取xfer-06) · [设备文件工作台](#设备文件工作台xfer-06) · [MicroPython 设备文件新建](#micropython-设备文件新建xfer-06) · [工作台新建设备文件](#工作台新建设备文件xfer-06) · [MicroPython 设备文件删除](#micropython-设备文件删除xfer-06)

[工作台删除设备文件](#工作台删除设备文件xfer-06) · [MicroPython 设备文件真实配对](#micropython-设备文件真实配对xfer-06) · [文件传输进度](#文件传输进度xfer-04) · [文件发送与原始流传输](#文件发送与原始流传输) · [文件拖放发送](#文件拖放发送io-18)

## 文件协议独占会话（XFER-10）

**重开传输面板。** [#1906](https://github.com/YanChao001/serial-workbench/pull/1906) [中英文受控会话](../../e2e/browser/xmodem-transfer.spec.ts)分别注入本窗口和另一客户端的 XMODEM 接收，同名会话另一代次的 YMODEM 不抢占。重开直接显示协议、来源、提交时间和 200 B / 800 B。手动切页后进度更新到 400 B，不抢焦点。取消只请求一次，先显示已请求停止，终态保留已收量。[ZMODEM](../../src/features/workbench/zmodem-transfer.test.tsx) 等待对端时不显示任务编号，首条进度改为接收，缺总量不画比例。

**按住启动再改动。** [#1905](https://github.com/YanChao001/serial-workbench/pull/1905) 在虚拟会话中按住按钮，分别修改 [ASCII 行尾、速率、行间隔](../../e2e/browser/ascii-transfer.spec.ts)、[回读重传的对端文件名](../../e2e/browser/transfer-readback.spec.ts)，或让 [ZMODEM 等待接收](../../e2e/browser/zmodem-transfer.spec.ts)经历写权限制和恢复。五种情况原先松手即提交。修复后均未提交，重新按下才使用新参数发起一次。窄窗核对提示、焦点、目标和等待说明。另回归 X/YMODEM 与 Kermit 的共用按钮。

**文件选择中断。** [#1767](https://github.com/YanChao001/serial-workbench/pull/1767) [XMODEM](../../e2e/browser/xmodem-transfer.spec.ts) 选取保存位置期间转为只读。恢复后可立即重选，旧路径不回填，未提交接收。[Kermit](../../e2e/browser/kermit-transfer.spec.ts) 在中文窄窗用空格停止等待，焦点回到选择按钮，重选后仍需明确接收。[组件](../../src/features/workbench/xmodem-transfer.test.tsx)覆盖写权限、会话修订、协议占用和离开请求。替换源文件中断保留已选文件，旧应答不能改写或解锁下一轮。X/Y/ZMODEM、Kermit 和 ASCII 共用选取逻辑。仅停止界面等待，系统文件窗口需单独关闭。

**启动前复核。** [#1646](https://github.com/YanChao001/serial-workbench/pull/1646) 在 [XMODEM](../../e2e/browser/xmodem-transfer.spec.ts) 选好文件后延迟返回流位置。会话转为只读再恢复，旧准备不提交，明确重试才发起一次调用。[组件测试](../../src/features/workbench/xmodem-transfer.test.tsx)另验版本变化和其他协议占用。旧响应在新请求等待期间到达，不能提交或解锁新请求。换设备后原保存位置清空。[ZMODEM](../../e2e/browser/zmodem-transfer.spec.ts) 的直接接收与等待对端都关联参数待确认提示，恢复后保留同设备的保存位置。X/Y/ZMODEM 与 Kermit 共用准备逻辑，ASCII 和回读共用状态栏。

**软件验收通过。** [四目标候选 `9d48e507`](https://github.com/YanChao001/serial-workbench/actions/runs/49767158500) 的 Windows、Linux 和两种架构 macOS 均生成 `file-transfer-receipt.json`。四份收据的 `leaseReturnedOnSameSession` 均为真，取消前缀为 `410d0a`，新发送为 `524553554d45`。Linux 后续示例导出和独立的万字节采样失败，整轮预检未通过。

Windows 干净候选 `438e5852` 使用 Node 26.13.0 运行 `node scripts/ci-file-transfer.mjs`，九项通过。[独占用例](../../crates/host/tests/client_parity/file_protocol_lease.rs)核对协议字节 `00 0A 0A FF` 未被改写、异根操作被拒绝、旧循环不自行重启、取消后原租约过期。另通过 80 项发送面板与浏览器上传单测、72 项自动化与发送浏览器场景。

文件传输里程碑的 Host 收据在 `fileLease` 单独记录虚拟回环测试包摘要和每方向 12 字节的原始流结果。原生工作台用独立 TCP 对端，在 ASCII 第一行到达时核对活动租约。取消后等过下一行的发送时间，确认未多发、原会话代次未变、租约已交还且写入门就绪。再从发送区手动发送 `RESUME`，对端只应收到首行和这次新发送。

**自动化任务启动前复查。** 运行 `pnpm test:ui calendar-schedule.spec.ts rule-trigger.spec.ts test-suite.spec.ts repeat-send.spec.ts command-sequence.spec.ts loopback-tool.spec.ts trusted-script-tool.spec.ts --workers=2`。在授权等待期间让 Host 取得独占或开始释放，保持工作台旧快照可写。授权返回后重新查询 `session.get`，核对会话代次、会话与配置修订、可写状态及租约。命令序列、回环、日历发送、规则和测试套件遇冲突均不提交。当前规则动作声明 `device.modify`，[Host 按动作检查独占](../../crates/host/src/node_actions.rs)，纯通知也不能启动。释放后须主动重试。

- 浏览器文件序列在上传封存后复查，失败时丢弃上传，不留下待恢复的提交。用 `pnpm test browser-file-transfer` 验证清理和回执恢复。
- 脚本收到独占状态后关闭旧确认并保留草稿，释放后重新审阅。[定时发送](./io.md#定时与循环发送io-09)另查授权期间的会话推送。
- 套件当前用例记为未核验，后续用例跳过。JUnit 和 HTML 保留 `FILE_PROTOCOL_CONFLICT`，不写入后端原始错误文本。

[换代回归](../../crates/host/src/transmission/file_protocol.rs)用受控后端关闭再重开同一会话。在独立的发送调度表中模拟旧代收尾晚于新代取得独占。即使新代两次发送之间只剩调度表持有状态，旧代释放也不能让其他任务通过。旧代和未发生的代次均返回 `EPOCH_MISMATCH`，当前代次在独占期间返回 `FILE_PROTOCOL_CONFLICT`，由本代释放后才允许新任务进入。运行 `cargo test --locked -p serial-workbench-host --lib late_epoch_lookup_preserves_new_file_protocol_ownership`。自动重连和实机拔插另验。

用固定 Node 运行时在隔离的 Host profile 安装并授权签名测试包。运行 `cargo test --locked -p serial-workbench-host --test client_parity native_node_file_protocol_lease -- --ignored --nocapture`。同一会话的普通身份只能操作通用租约，签名任务通过 `lease.acquire` 得到活动 `file_protocol` 租约。用同一身份的其他根操作尝试复用租约，核对写入、续租和释放均失败。核对携带转换参数的写入拒绝，协议写入 `00 0A 0A FF` 由独立客户端从 Raw 的 TX 和 RX 逐字节对照。

让循环第一笔写入结算后等待，再获取和释放协议租约。在原循环被唤醒时核对零后续写入，同键重试返回原操作。明确启动新操作并核对后续字节。取消另一笔持租父任务，核对实际终态、原租约过期和新手动发送。工作台连发通过 `pnpm exec vitest run src/features/workbench/send-panel.test.tsx` 核对租约到来时结束当前按住动作，释放后由新手势触发。实际串口对端和正式包继续使用同一场景复验。

## XMODEM 收发（XFER-01）

[#1605](https://github.com/YanChao001/serial-workbench/pull/1605) [输入边界](../../e2e/browser/file-transfer.fixture.ts)核对 XMODEM 接收长度、Y/ZMODEM 和 Kermit 发送文件名。67108864 字节、255 或 64 字符在相应边界可用，再追加一位需保留全文并禁用操作。分行粘贴的数字不拼接，按 Enter 不启动任务。恢复合法值后按原目标收发。

**单文件与批量确认。** 在 [XMODEM](../../e2e/browser/xmodem-transfer.spec.ts) 的预计字节数和 [YMODEM](../../e2e/browser/ymodem-transfer.spec.ts) 的对端文件名中按住回车，移焦到接收或批量发送，重复按键不得提交。松开后独立确认，应只提交一次。窄窗核对目标设备、会话、代次与主操作同时可见。用[连续任务用例](../../src/features/workbench/xmodem-transfer.test.tsx)核对同一会话的下一笔接收可以取消，旧代任务与回退版本不得覆盖结果。 YMODEM 批量添加五个文件后，滚到首行仍能看到文件总数与字节总量。从首行、末行和唯一一行分别移除，焦点应落到相邻文件名或「添加文件」，不得提交。

**XFER-01 软件验收通过。** [四目标完整 CI `1c40f5e2`](https://github.com/YanChao001/serial-workbench/actions/runs/49813896004) 在 Windows x64、Linux x64、Apple Silicon 和 Intel Mac 通过。Apple Silicon 容量取消后补跑同一候选。四份 Host 收据与四份原生桌面收据的协议包 SHA-256 均为 `9f91be7f27ebd5df4979910a47f6b9cd81da9123bb69fa422c5e40d3c35e0c47`。实机线路、设备互通与发行另验。

四目标 XMODEM 均发送 2,192 个线上字节，回复为 `43 15 06 06 06 06`。源和目标均为 1,025 字节且摘要相同。Host 确认重传内容一致、重复块只保存一次、最终确认前已发布文件、取消后移除未完成文件。

文件传输里程碑启用 `desktop_e2e=true` 和 `file_transfer_e2e=true`。四目标的 `file-transfer-host-*` 收据应包含同一随包协议摘要下的 XMODEM 重试去重、YMODEM 批传取消、ZMODEM 双向续传和单次自动接收。自动接收需实等至少 60 秒，确认到期无发送。原生桌面预检用系统对话框选择源和目标，独立 TCP 对端检查 1,025 字节样本的 1K 块、短尾块、NAK 重传、坏 CRC 和重复块。最终 ACK 到达时文件必须已完整可读。CI 复核 `file-transfer-receipt.json` 的发送字节数、握手序列、源和目标摘要及实际内容。Host 收据与实机互通单独验收。

Windows 代码候选 `c53ce453` 的签名包 SHA-256 为 `e41bc38296bb6b7f29302a9ae7ded6ffe654aed2e475f05c1b5369715b4230ba`。7 项 Node 字节协议、2 项原生 Host 签名专项、8 项产品包签名和启动测试、92 项定向 Vitest、5 项无头 Chromium、桌面与 Web 构建和契约检查通过。本机输出、截图散列和合入核对见 `.cache/xmodem-transfer/candidate-receipt.json`。 [交付 PR #128](https://github.com/YanChao001/serial-workbench/pull/128)

在可写的本机流式会话中打开「文件传输」，切换到 XMODEM。发送时选固定源和 128 字节或 1K 块，明确开始后等待对端协商。接收时选保存位置，可填预期长度。已知长度时核对最终文件的精确长度和二进制字节。留空时按协议保留最后一块填充。单文件上限为 64 MiB。接收逐块写入目标同目录的临时文件，发布完成后才发最终 ACK。核对现有目标保护、实际取消终态及未发布临时文件回收。

Windows 使用首方签名文件协议包和固定 Node 26.13.0。运行 `node --test scripts/xmodem.test.mjs`，以独立编解码检查 CRC 与校验和协商、混合块、块号回绕、重复块、取消和长度。运行 `cargo test --locked -p serial-workbench-host --test client_parity native_node_builtin_xmodem -- --ignored --nocapture`，由独立字节对端经原生 Host 双向传输各 1,025 字节。验证 NAK 后重发原帧、重复块只保存一次、最终 ACK 前已发布、其他业务身份的目标被拒绝及取消清理。另复验 XFER-10 的原始流和租约隔离。

运行 `pnpm test:ui e2e/browser/xmodem-transfer.spec.ts e2e/browser/transfer-progress.spec.ts e2e/browser/hold-send.spec.ts --workers=1`。核对原始流默认入口、键盘切换、英文浅色 1240 和 420 像素、中文深色 420 像素、系统选取请求的目标角色、预期长度校验和显式开始。隔离原生窗口使用真实文件对话框重复操作。实机用独立串口对端对照字节、EOT 和取消，其他适用平台及正式包按同一场景验收。YMODEM 批传、ZMODEM 双向与续传、目标策略和自动接收按下节分别验收。

## YMODEM 批量收发（XFER-01）

Windows 代码候选 `a673b7a0` 的 0.2.0 签名包 SHA-256 为 `d99ccc23d56dd1de1348f6381073da9dc542f94104c3128ac9b3282fd27e4525`。14 项 Node 协议、2 项原生 Host 签名回归、8 项产品包、8 项文件回执回归、94 项定向 Vitest、7 项无头 Chromium、桌面与 Web 构建、Host 契约和 Tauri 绑定通过。测试输出和两张无头截图的散列见 `.cache/ymodem-batch/candidate-receipt.json`。 [交付 PR #129](https://github.com/YanChao001/serial-workbench/pull/129)

[候选 `cbaed714` 的原生预检](https://github.com/YanChao001/serial-workbench/actions/runs/49779696994) 在 Windows x64、Linux x64、Apple Silicon 和 Intel Mac 全部通过。四份收据的 XMODEM 线上发送量均为 2,192 字节，源与保存文件摘要一致。YMODEM 均发送 1,565 字节，完整和中断批次的应答序列分别为 `4306430606150643064315064306` 和 `4306430606150643064306`。从产物复核，`FIRST.BIN` 和 `KEEP.BIN` 的摘要均与源文件一致，`EMPTY.BIN` 为零字节，未发布 `STOP.BIN`。

原生桌面预检通过系统文件框选取 1,025 字节源和空文件，先验证对端名称仅大小写不同也会阻止启动，再核对改名后的发送顺序。接收选择隔离目录 `ymodem-in`，独立对端在每份文件的第二次 EOT 获确认时立即读取。再次接收时，在第二份的首块获确认后点取消，核对已停止、仅登记一份、`KEEP.BIN` 内容完整、`STOP.BIN` 未发布且没有待写临时文件。CI 复核收据内的握手序列和实际文件。

在可写的本机流式会话打开「文件传输」的 YMODEM 页。发送添加两份文件，核对选取顺序、可编辑的对端文件名、逐文件字节数和批次总量。单文件或整批刚好达到上限时允许发送，超出 1 字节时标明超出量并禁止启动。长度未知的本地源需重新选择。接收选择系统保存文件夹，检查现有文件保持原内容。选取文件或文件夹后核对零发送，明确开始后核对会话独占。单文件 64 MiB，一批最多 32 个文件和 256 MiB。长度缺失时保留尾块填充。文件名限定为互不重复的 ASCII 单段名。

运行 `node --test scripts/xmodem.test.mjs scripts/ymodem.test.mjs`，以独立对端验证分片、短块和长块、0 号头块的重发、空文件与空批次、非法文件名和长度、已完成文件与后续取消。使用固定 Node 26.13.0 和首方签名包运行 `cargo test --locked -p serial-workbench-host --test client_parity native_node_builtin_ -- --ignored --nocapture --test-threads=1`，核对双向各两份文件，正文各 1,025 字节。对端收到 EOT 确认时，逐字节读取保存的文件。取消第二份文件后检查终态、第一份文件和登记回执、第二份文件及临时文件清理。用原 XMODEM 测试复验旧入口，产品包专项复验 0.1.0 到 0.2.0 的升级和已有启停设置。

运行 `pnpm test:ui e2e/browser/ymodem-transfer.spec.ts e2e/browser/xmodem-transfer.spec.ts e2e/browser/transfer-progress.spec.ts e2e/browser/hold-send.spec.ts --workers=1`，核对光标焦点、英文宽窗发送清单、中文深色窄窗接收目录以及选取后保持等待。隔离原生工作台用真实系统选择器复验。实际串口以独立对端核对文件名、长度、EOT 序列及取消，不同平台和正式发行按同一场景验收。

## ZMODEM 双向与续传（XFER-01）

[ZMODEM](../../e2e/browser/zmodem-transfer.spec.ts) 与 [Kermit](../../e2e/browser/kermit-transfer.spec.ts) 共用协议操作栏。在保存位置或对端文件名中按住回车，移焦到等待或发送按钮，重复按键不得触发调用。核对设备、会话和代次，选择前缀后显示其字节数，移除后焦点回到前缀选择按钮。前缀大小不代表已协商的续传偏移。

[任务与回执](../../src/features/workbench/zmodem-transfer.test.tsx)覆盖重新进入时的等待任务、首个零字节进度和取消。等待和实际接收沿用同一任务。插件正常退出后仍需读取协议回执，延迟返回的超时结果不得先显示成功。

同一四目标候选的 `zmodem-receipt.json` 均记录 803 个发送字节。双向续传偏移为 512，错误前缀协商回零。续传、从零重收、单次自动接收的输出均与源文件摘要一致，原前缀保持不变。Host 对分片启动帧只触发一次，实等 60 秒到期后无 TX。macOS 原生复验将源文件和前缀放入独立的 `zmodem-picker-inputs`，由 AppKit 确认选中，保存目标仍在本轮输出根目录。

原生文件传输预检为 ZMODEM 新开受控 TCP 会话，用系统文件框选择 1,025 字节源和 512 字节前缀。独立对端验证发送从 512 继续，接收分别协商 512 和 0。核对 `zmodem-receipt.json` 中的候选、平台、文件选择回焦与收发长度，逐字节检查源、未修改的前缀和三个输出文件。自动接收先移除前缀，确认等待期间发送可用且未占用独占租约，错误校验和不启动，分片有效帧只触发一次，完成回执属于原等待操作。

Windows 代码候选 `5acaf320` 的 0.3.0 签名包 SHA-256 为 `7daee212e4fd933ce8ebcf69097aa50e1085d896fd44a6ae17f886cd3d9e8d55`。26 项 Node 协议、3 项原生 Host 签名测试、8 项产品包、8 项文件回执回归、96 项定向 Vitest、9 项无头 Chromium、桌面和 Web 构建、Host 契约和 Tauri 绑定通过。命令输出、截图散列和合入核对见 `.cache/zmodem-transfer/candidate-receipt.json`。 [交付 PR #130](https://github.com/YanChao001/serial-workbench/pull/130)

在可写的本机流式会话打开「文件传输」的 ZMODEM 页。发送选择固定文件和对端文件名。接收选保存位置，并可另选已有前缀。每次选取后维持等待，明确开始后核对独占租约。测试接收从零开始、前缀校验成功后的非零偏移、前缀不符时从零重新接收、源前缀保留、取消和保存结果。单文件上限为 64 MiB。

运行 `node --test scripts/zmodem-wire.test.mjs scripts/ymodem.test.mjs scripts/xmodem.test.mjs`，检查十六进制与两种 CRC 的二进制帧、转义、全部 256 种字节、坏包后的精确偏移、双方 FIN、匹配和不匹配的前缀、以及对端命令帧拒绝。用固定 Node 26.13.0 和首方签名包运行 `cargo test --locked -p serial-workbench-host --test client_parity native_node_builtin_ -- --ignored --nocapture --test-threads=1`。Windows 独立对端核对 1,025 字节文件的双向续传，起点为 512，余量为 513。CRC 不匹配时重收全部 1,025 字节。接收返回确认前读取完成文件，检查原前缀保持 512 字节，取消后目标及临时文件均清理。

运行 `pnpm test:ui e2e/browser/zmodem-transfer.spec.ts e2e/browser/ymodem-transfer.spec.ts e2e/browser/xmodem-transfer.spec.ts e2e/browser/transfer-progress.spec.ts e2e/browser/hold-send.spec.ts --workers=1`，核对中英文、宽窄窗、焦点、显式开始和前缀移除。隔离原生工作台复验实际系统选择器。实机用独立串口对端核对续传协商与文件摘要，适用平台和发行分别登记。自动接收需另做目标策略与启动时点验收。

## ZMODEM 单次自动接收（XFER-01）

Windows 代码候选 `b1dd662a` 的 0.4.0 签名包 SHA-256 为 `04c6b44746a05d95ec4855d786400d67a821ee717c60a9cf69cdb1f9144624fd`。29 项协议、4 项原生签名 Host、8 项产品包、8 项文件回执、97 项定向 Vitest、10 项无头 Chromium 及构建与契约检查通过。并行构建时首轮 XMODEM 接纳遇到一次目录版本变化，同候选串行复验四项全部通过。首次和最终运行、60 秒超时输出及无头截图散列见 `.cache/zmodem-auto-receive/candidate-receipt.json`。 [交付 PR #131](https://github.com/YanChao001/serial-workbench/pull/131)

在 ZMODEM 接收页选择保存位置和可选前缀，再按「等待对端发起」。观察在没有保存位置时等待按钮禁用。已进入等待时查看同一操作，继续从工作台普通发送，核对独占租约尚未建立。让独立对端发出有效启动帧，对照收到帧的会话代次和 Raw 事件序号。任务在匹配后申请独占租约，并沿用已选择的位置发布一次。

运行 `node --test scripts/zmodem-arm.test.mjs scripts/zmodem-wire.test.mjs scripts/ymodem.test.mjs scripts/xmodem.test.mjs`，核对边界分片、坏校验、停止时的晚结果、TX 过滤和会话结束。固定 Node 26.13.0 和签名包复跑 `cargo test --locked -p serial-workbench-host --test client_parity native_node_builtin_ -- --ignored --nocapture --test-threads=1`。原生对端检查历史 RX、TX、坏帧和半帧保持等待，完整合法分片只触发一次。同一操作保存 `00 18 11 FF`，先发布再发完成确认。等待取消后发启动帧，核对零新协议写入。空等 60 秒后读超时报告，核对没有目标文件、临时文件或协议写入。

运行 `pnpm test:ui e2e/browser/zmodem-transfer.spec.ts e2e/browser/ymodem-transfer.spec.ts e2e/browser/xmodem-transfer.spec.ts e2e/browser/transfer-progress.spec.ts e2e/browser/hold-send.spec.ts --workers=1`。核对窄窗等待与直接接收入口、目标选择后的焦点及等待和解除的操作标识。真实原生窗口、独立串口对端、适用平台和正式发行沿用此场景验收。

## ASCII 文本文件发送（XFER-02）

[#1610](https://github.com/YanChao001/serial-workbench/pull/1610) 速率与行间隔复用裸传的数字输入。分行粘贴后提示当前字段，按 Enter 不提交。更正后保留源文件和行尾设置。

[发送确认](../../e2e/browser/ascii-transfer.spec.ts)显示源文件字节数、目标设备、会话及代次。预检最多读取开头 4,096 字节。读取期间不能发送，发现高位字节时报告从零开始的源偏移，拦截本次发送。较大文件只检查首块，无法读取时明确提示未预检。这两种情况下仍可显式提交，发送器逐块处理，后续异常前的内容可能已写出。

用 `41 0A 42 80 43` 验证偏移 3 和零调用。把异常字节移到偏移 4,096，核对部分检查提示。用[组件测试](../../src/features/workbench/ascii-transfer.test.tsx)延迟首个文件的结果，重新选取后不沿用旧样本，修改节流参数不重复读取。

Windows 代码候选 `3de64c10be95e0492b1222ed02fcdc2feda6a7ea` 的随包 0.5.0 归档 SHA-256 为 `4094668d37ac5a27ca77bbac20b256ec4f05277eb67fd3287fbfdb3e5cb7921a`。通过 33 项协议、5 项随包原生 Host 和 1 项独占租约回归、8 项签名归档与升级、214 项定向 Vitest 和 12 项无头 Chromium。TypeScript、SDK 夹具类型、定向 lint、Host 契约和桌面及 Web 前端构建通过。测试命令、截图和摘要见本机 `.cache/ascii-file-transfer/candidate-receipt.json`。 [交付 PR #132](https://github.com/YanChao001/serial-workbench/pull/132)

在可写流会话的「文件传输」切到「ASCII」。先让独立对端准备接收文本，再选文件、保留或选择行尾、输入字节速率及行间等待。选文件、修改参数和切换页签时，检查对端无写入。按「用 ASCII 发送」后逐字节对照 CR、LF、CRLF、跨 4096 字节读块和无末行换行。按「停止」时查看同一操作的取消回执和对端已接收字节，待终态后从工作台发送一笔普通字节。独立对端分别记录接收量和实测间隔，Host 回执呈现本地已接受字节及对端未确认。

运行 `node --test scripts/ascii-transfer.test.mjs scripts/xmodem.test.mjs scripts/ymodem.test.mjs scripts/zmodem-wire.test.mjs scripts/zmodem-arm.test.mjs`。用固定 Node 26.13.0 及本机运行时资源运行 `cargo test --locked -p serial-workbench-host --test client_parity native_node_builtin_ -- --ignored --nocapture --test-threads=1`。Windows 独立流对端收到确切的 `A\nB\nC\nD`，在配置 100 字节/秒和 500 毫秒行间等待后，首两次写入实测相隔 615 毫秒。带高位字节的文件在源偏移 3 返回错误，保留 Host 已接受的 3 字节。另一次在行间等待取消，保留 2 字节，核对无迟到写入且普通发送有回执。

运行 `pnpm test:ui e2e/browser/ascii-transfer.spec.ts e2e/browser/xmodem-transfer.spec.ts e2e/browser/ymodem-transfer.spec.ts e2e/browser/zmodem-transfer.spec.ts e2e/browser/transfer-progress.spec.ts e2e/browser/hold-send.spec.ts --workers=1`，核对显式开始、宽窄窗、翻译、焦点和相邻模式。当前四目标软件结果、COM5 回环与复验范围见[四目标验收和物理回环](#四目标验收和物理回环)。

## Kermit 短包单文件收发（XFER-02）

Windows 代码候选 `d5a301c513e114a62293e6fa42c512e14201f050` 的 0.6.0 签名包 SHA-256 为 `40550dd27627b99de4b1b442f3cebf28d61be57f3233704ec3651e1964e26914`。38 项协议、6 项原生签名 Host、1 项独占租约、8 项签名包与升级、214 项定向 Vitest、14 项无头 Chromium、契约和桌面与 Web 前端构建通过。初次原生接收已发布文件，查询最终报告时遇到 `REQUEST_CONFLICT`。收敛到既有的文件 ID 匹配规则后，原生测试核对同一操作先持久保留文件，再给出最终结构化报告。日志、独立对端源码与截图摘要见 `.cache/kermit-file-transfer/candidate-receipt.json`。 [交付 PR #133](https://github.com/YanChao001/serial-workbench/pull/133)

运行 `node --test scripts/kermit-transfer.test.mjs scripts/ascii-transfer.test.mjs scripts/xmodem.test.mjs scripts/ymodem.test.mjs scripts/zmodem-wire.test.mjs scripts/zmodem-arm.test.mjs`，核对独立短包金样、全字节引用、对端包宽和包尾、序列回绕、原包重试、重复数据、发布顺序及越限停止。独立互通复验使用 E-Kermit 1.8 官方归档 `ek18.zip`，SHA-256 为 `48c00f2ed27d7e85c28859ca4c8df6366e5fc464ef9cf9d697c0fd34102e8fc3`。用 MinGW `gcc -O0 -DNODEBUG -DP_PKTLEN=94` 编译原协议引擎和本机管道适配，固定 Node 与独立进程逐字节对照双向各 4,097 字节。样本和两份输出的 SHA-256 都是 `3b34ef01bf0b26b74e23f75c8752791b406c4befbc271b68dd7f015fbd4b7891`。握手显式声明零扩展能力位，避免旧实现保留默认扩展。 [E-Kermit 1.8](https://kermitproject.org/ek.html) · [短包参考](https://www.kermitproject.org/kpackets.html)

用固定 Node 26.13.0 运行 `cargo test --locked -p serial-workbench-host --test client_parity native_node_builtin_ -- --ignored --nocapture --test-threads=1`。独立流对端收到 1,025 字节发送，拒绝一次数据包后收到完全相同的重传，发出最终确认前原操作保持运行。接收侧送入分片握手、包含路径片段的对端名字、坏包和重复包。选定目标最后只有 6 个预期字节，文件在结束确认前发布。中途停止另一笔操作，检查实际取消、临时文件清除和未生成目标。

运行 `pnpm test:ui e2e/browser/kermit-transfer.spec.ts e2e/browser/ascii-transfer.spec.ts e2e/browser/xmodem-transfer.spec.ts e2e/browser/ymodem-transfer.spec.ts e2e/browser/zmodem-transfer.spec.ts e2e/browser/transfer-progress.spec.ts e2e/browser/hold-send.spec.ts --workers=1`。对照两方向、宽窄窗、名称校验、用户明确开始和选择器焦点。实际系统选择器、其他适用平台、物理串口和正式发行沿用同一范围分别复验。

文件传输里程碑使用 `desktop_e2e=true` 和 `file_transfer_e2e=true`。四目标签名 Host 除 XFER-01 外还核对 ASCII 行尾、节流、取消和 Kermit 双向收发。隔离真实桌面从工作台连接独立 TCP 对端，走系统选择器选源和保存。确认选择或取消后焦点回到原按钮，选择文件和配置期间对端零收发。ASCII 对端逐字节匹配 CRLF 输出并独立计时，取消后保留已到达的首行。Kermit 核对原包重传、对端最终确认、重复包只落盘一次及目标名由本机保存选择确定。 [CI 运行方式](../testing.md#持续集成)

Host 证据位于 `file-transfer-host-<target>-attempt-<attempt>`。原生收据位于 `desktop-e2e-<target>` 中的 `file-transfer-*/file-transfer-receipt.json`。分别核对精确候选、同一首方签名包、ASCII 对端未确认和 Kermit 最终确认。物理串口验收需要独立串口对端，正式发行使用已签名安装包。

### 四目标验收和物理回环

四目标签名 Host 和原生桌面软件验收通过，已随 PR #226 合入 `main@accbb77a`。第二次尝试复用首轮的九项成功作业，前端与 Ubuntu 桌面及 Rust 定向复跑后通过最终门禁。 [完整 CI](https://github.com/YanChao001/serial-workbench/actions/runs/47587804708) · [最终质量门禁](https://github.com/YanChao001/serial-workbench/actions/runs/47587804708/job/145916837264)

四项原生桌面收据对应候选 `a753528f2f577b9f710d1e25d3bd1488597fb25e` 和首方签名归档 SHA-256 `9f91be7f27ebd5df4979910a47f6b9cd81da9123bb69fa422c5e40d3c35e0c47`。各平台从系统选择器选源、取消和保存，五次选择均回到原控件。独立 TCP 对端核对 ASCII 的 `410d0a420d0a4343`，取消仅保留首行 `410d0a`。Kermit 最终确认通过，接收文件为 `000a232680ff`，发送样本和保存文件的 SHA-256 均为 `4ac8b16915da54d8018722633cc15567c9956fafd64582f3b476f8a80bcda425`。 [交付 PR #226](https://github.com/YanChao001/serial-workbench/pull/226)

| 桌面目标    | ASCII 首两行间隔 | 原生收据                                                                                                  | 签名 Host 收据                                                                                             |
| ----------- | ---------------: | --------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| Windows x64 |           640 ms | [原生](https://github.com/YanChao001/serial-workbench/actions/runs/47587804708/artifacts/15960884759)     | [Host](https://github.com/YanChao001/serial-workbench/actions/runs/47587804708/artifacts/15962996388)      |
| Ubuntu x64  |           442 ms | [原生复验](https://github.com/YanChao001/serial-workbench/actions/runs/47587804708/artifacts/15964631563) | [Host 复验](https://github.com/YanChao001/serial-workbench/actions/runs/47587804708/artifacts/15965675182) |
| macOS ARM64 |           447 ms | [原生](https://github.com/YanChao001/serial-workbench/actions/runs/47587804708/artifacts/15961377992)     | [Host](https://github.com/YanChao001/serial-workbench/actions/runs/47587804708/artifacts/15963110657)      |
| macOS Intel |           421 ms | [原生](https://github.com/YanChao001/serial-workbench/actions/runs/47587804708/artifacts/15962106742)     | [Host](https://github.com/YanChao001/serial-workbench/actions/runs/47587804708/artifacts/15964070407)      |

Windows 签名 Host 另与官方 E-Kermit 1.8 原协议引擎进程互通，4,097 字节双向文件均完成最终确认且摘要一致，对端发来的空文件也通过。向该旧版引擎发送空文件时，对端保存零字节并确认 EOF，随后退出。Host 六次发送相同结束包，返回 `KERMIT_RETRY_LIMIT` 的协议失败回执。正向互通和缺最终确认的收据摘要分别为 `036f24c4bf26eeef204a34e9a7e07b2cf2fa038eb7083226107237fe768b852b` 和 `fadeb2cde5e173dc2f0e358e2b02047c8a49d75c52f3bb6e06616ab049ca580a`。 [独立对端证据](https://github.com/YanChao001/serial-workbench/pull/226)

Windows CH340 COM5 在 115200 8N1、无流控的物理短接回环中，ASCII 收发各 13 字节逐字节一致，行间隔 650 毫秒，取消后 5,150 毫秒无新增收发。Kermit 的 16 字节起始包实际回读一致，取消后 5,256 毫秒无新增收发，普通发送 `51` 回读成功，串口会话正常关闭。两份实机收据摘要分别为 `7aec946d30b9a9771fd385e2efe224a6d3bca8302c15ec508eb5b319eb3c63f9` 和 `4b4e2a353b2bf4c334718739c13240580e7bc09e735cc4ed84563b7b521ce003`。硬件验收继续使用独立物理串口对端复验两种模式，正式发行在独立环境安装正式签名包后复验。 [COM5 实机证据](https://github.com/YanChao001/serial-workbench/pull/226)

## 设备回读摘要比对（XFER-05）

Windows 代码候选 `30d5f07fecd00774ec3220ad291d073e71a4c607` 的 0.7.0 签名归档 SHA-256 为 `83d5bc8ba540e3f4e6a62dbebddedecb25fd0eaec2ed493e12ef7f24205c4292`，可从源码重建的入口模块 SHA-256 为 `b6e5379144b47ae81e1060acf93b5c4ab949a6e487a8b802c2384090842d8e78`。41 项协议及摘要、7 项原生签名 Host、1 项独占租约、8 项签名包与升级、215 项定向 Vitest 和 16 项无头 Chromium 通过。日志、宽窄截图和候选校验见 `.cache/transfer-readback-verification/candidate-receipt.json`。 [交付 PR #134](https://github.com/YanChao001/serial-workbench/pull/134)

运行 `node --test scripts/transfer-readback.test.mjs` 验证 MD5、SHA-256、CRC-32 的已知向量、分块边界、短读和取消。用固定 Node 26.13.0 运行 `cargo test --locked -p serial-workbench-host --test client_parity native_node_builtin_readback -- --ignored --nocapture --test-threads=1`。同一会话向独立流对端发送 6 个字节并等待最终确认，再通过两次 Kermit 接收保存匹配和等长但不同内容的样本。校验绑定两次原操作 ID、会话和确切文件。核对撤去回读内容权限后请求被拒、回执互换被拒、改变源文件版本后校验失败且无摘要结果，校验期间零新增 TX。

运行 `pnpm test:ui e2e/browser/transfer-readback.spec.ts --workers=1`，核对英文宽窗的并排证据选择、中文深色窄窗的换行和键盘算法选择。定向组件测试覆盖实际提交、两份来源摘要、早期回读和不同会话过滤，以及改选算法后清除活动摘要。允许同名覆盖的对端接续[单次重传专项](#kermit-单次重传xfer-05)。

## Kermit 单次重传（XFER-05）

[#1647](https://github.com/YanChao001/serial-workbench/pull/1647) 在输入对端名时切到只读。重传保持可见、取消勾选并说明原因，焦点从撤下的文件名回到开关。空格和点击都不能启用重传。恢复后重新勾选，名称为空。若重传能力移除，焦点回到摘要算法。已移到算法或开始校验的焦点保持原位。连接参数待确认时点击校验，只提交原发送与回读记录的比对请求。

[#1605](https://github.com/YanChao001/serial-workbench/pull/1605) 在 375 像素中文深色窗口和英文窗口输入 64 字符文件名，覆盖提示显示完整目标。第 65 个字符与分行粘贴均不得启用重试。原名匹配仍由协议校验，界面不推断设备允许覆盖。

在[回读面板](../../e2e/browser/transfer-readback.spec.ts)核对发送与回读记录。末八位相同时显示完整编号。按住回车从文件名移到重传按钮不得提交。改选记录、切换摘要算法、失去写权限或提交一次后，重传勾选和文件名都清空。[组件测试](../../src/features/workbench/transfer-readback.test.tsx)覆盖权限恢复和重传结果，恢复写权限后保留仍有效的比对记录，默认只校验。

Windows 代码候选 `57fbdf33ed1b0019f5391e188717e84b4e8a945c` 的 0.8.0 签名归档 SHA-256 为 `9f91be7f27ebd5df4979910a47f6b9cd81da9123bb69fa422c5e40d3c35e0c47`，源码重建的入口模块 SHA-256 为 `ea5c53277b670ac8ed17aa4ff12b6b9b7723009554278dfda07f36abbd00be3c`。41 项协议与摘要、7 项签名 Host、1 项独占租约、8 项产品包、232 项定向 Vitest、16 项无头 Chromium、契约和前端构建通过。宽窄截图和候选日志摘要见 `.cache/transfer-readback-retry/candidate-receipt.json`。同批首次复跑时两项用例在授权完成后的调用收到 `CATALOG_CHANGED`，两笔调用均未接纳。固定 Node 后续串行复验通过七项。 [交付 PR #135](https://github.com/YanChao001/serial-workbench/pull/135)

用固定 Node 26.13.0 运行 `cargo test --locked -p serial-workbench-host --test client_parity native_node_builtin_readback -- --ignored --nocapture --test-threads=1`。独立流对端在匹配时观察零发送，等长内容不匹配后收到一次同名、同内容的 6 字节重传。结束包的确认送入前任务仍在运行。错误文件名在接纳前拒绝，重复使用旧回读得到阻止回执且零新增 TX。从设备再收一份新副本，比对原始范围得到匹配。原只读校验继续核对逆序、撤权与变更源文件。

运行 `pnpm test:ui e2e/browser/transfer-readback.spec.ts --workers=1`，核对默认只读、显式启用、单段对端文件名、键盘开关、开始按钮、英文宽窗和中文深色窄窗。物理端复验要预先确认设备支持按同名覆盖并在重传前等待接收。可信 Node 按[市场 Node 传后校验专项](#市场-node-传后校验xfer-05)复验。

四目标里程碑继续使用 `file_transfer_e2e=true` 和 `desktop_e2e=true`。原生工作台先完成 Kermit 发送和匹配回读，再选取同一会话中内容不同的后续回读。对照真实文件的 SHA-256，确认只读校验和修改同名覆盖设置时零写入。显式提交后，TCP 对端核对原文件名、6 个原字节和结束包，最终确认前原生控件仍忙。重新勾选重传并再次输入原文件名，使用旧回读提交时工作台提示接收新副本，对端零新增写入。最后另存新回读并再次验证摘要。系统选择器、三个回读操作 ID、摘要、重传字节和写入计数位于原生 `file-transfer-receipt.json` 的 `readback` 段。签名 Host 收据同时保留首方回读和市场参考包的独立记录。 [里程碑执行方式](../testing.md#持续集成)

## 市场 Node 传后校验（XFER-05）

Windows 代码候选 `15067e187bfb1b354cbfa86c68c465834cafeb40` 使用 0.8.0 首方归档和独立发布身份签名的 0.1.0 参考包。测试参考归档 SHA-256 为 `c5c8156111a7cfc3449fe3a84106f67aa9a699a187c9dad1b9ba6f86933aef58`，公开 SDK 编译入口 SHA-256 为 `afcd157835164a2788e8a9a926419f23332f2bef6f3d49a8bde7413ab69a986e`。日志与候选校验见 `.cache/transfer-readback-sdk/candidate-receipt.json`。 [交付 PR #136](https://github.com/YanChao001/serial-workbench/pull/136)

运行 `pnpm exec tsc -p packages/plugin-sdk/tsconfig.fixture.json`。用固定 Node 26.13.0 运行 `cargo test --locked -p serial-workbench-host --test client_parity native_node_market_readback -- --ignored --nocapture --test-threads=1`。隔离 Host 核对归档签名、独立执行信任和主动启用。参考包通过公开 SDK 调用首方子操作，核对相同调用者、会话代次、父操作与真实报告引用，独立流对端确认原范围 6 字节重传及重新回读。回执逆序拒绝，撤去回读文件的读取权限后拒绝接纳新的子操作及读取已结算报告。归档安装按当时包列表的 revision 执行，文件授权只覆盖测试归档和参与校验的已登记文件。

公开目录启用该签名参考包时，以实际市场下载和执行信任重新取证。实机和正式发行按[传后校验](#传后校验四目标验收)复验。 [参考包 SDK 接线](../../packages/plugin-sdk/examples/reference-transfer-verification/main.ts)

### 传后校验四目标验收

候选 `c44f87977c56a13f7f5f5388343d93bc1528bc81` 随 PR #228 合入 `main@77828006`。Windows x64、Ubuntu x64、macOS ARM64 和 macOS Intel 均取得成对的原生桌面和签名 Host 收据。 [交付 PR #228](https://github.com/YanChao001/serial-workbench/pull/228) · [四目标 CI](https://github.com/YanChao001/serial-workbench/actions/runs/47600095479) · [质量门禁](https://github.com/YanChao001/serial-workbench/actions/runs/47600095479/job/145943017940)

系统文件选择器在每个目标完成七次选取、保存或取消操作，关闭后回到原控件。工作台真实保存匹配和不匹配回读，原文件和新回读副本的字节均为 `000a232680ff`，损坏副本为 `010a232680ff`。独立 TCP 对端核对匹配与重复旧回读零新增 TX、显式同名重传的六个原字节，以及最终确认前的忙状态。首方签名 Host 核对文件权限和源版本，独立签名市场参考包核对 SDK 调用身份、同范围重传和撤权后的报告查询。

| 桌面目标    | 原生收据                                                                                              | 签名 Host 收据                                                                                        |
| ----------- | ----------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| Windows x64 | [原生](https://github.com/YanChao001/serial-workbench/actions/runs/47600095479/artifacts/15966289967) | [Host](https://github.com/YanChao001/serial-workbench/actions/runs/47600095479/artifacts/15967878924) |
| Ubuntu x64  | [原生](https://github.com/YanChao001/serial-workbench/actions/runs/47600095479/artifacts/15966807609) | [Host](https://github.com/YanChao001/serial-workbench/actions/runs/47600095479/artifacts/15967509060) |
| macOS ARM64 | [原生](https://github.com/YanChao001/serial-workbench/actions/runs/47600095479/artifacts/15966707691) | [Host](https://github.com/YanChao001/serial-workbench/actions/runs/47600095479/artifacts/15968367930) |
| macOS Intel | [原生](https://github.com/YanChao001/serial-workbench/actions/runs/47600095479/artifacts/15968035187) | [Host](https://github.com/YanChao001/serial-workbench/actions/runs/47600095479/artifacts/15968289773) |

同候选在 Windows 签名首方及市场 SDK 路径补验 MD5 `d4b2ac5b27771a10d45031a1d16b0fad` 和 CRC-32 `63b4f446`，比对期间零新增 TX。隔离 HTTPS 目录核对发布者批准前零归档下载、批准后一次下载且签名和校验值匹配。同候选的桌面文件资源 Rust 回归十四项全部通过，覆盖发布前拒读、授权范围和撤权。同一参考包用临时测试密钥通过生产发行整理器预演，保留归档、目录和签名的原字节，拒绝降序后接受后续版本。正式签发和公开 HTTPS 市场分发仍待验。实机使用支持 Kermit 和同名覆盖的独立串口对端，正式发行按同一场景从正式签名安装包复验。 [补充日志与摘要](https://github.com/YanChao001/serial-workbench/pull/228)

## MicroPython 设备文件读取（XFER-06）

Windows 代码候选 `e2bf4acfe8e1a353c9a99b2a02f26bfe0372a0a0` 使用固定 Node 26.13.0。0.1.0 测试签名归档 SHA-256 为 `c8ef7fbd461b983d336c4c204325b015a1ae44c6febde41f3f10c6a16c657e79`，源码编译入口 SHA-256 为 `e909273cb8133432bab906aee7bd86d2fa741bbf1888a1aaeb5b70901e5ece6b`。7 项协议、1 项签名 Host、1 项独占租约、SDK 类型检查和清单通过。日志与候选校验见 `.cache/device-files/candidate-receipt.json`。 [交付 PR #137](https://github.com/YanChao001/serial-workbench/pull/137)

复核 0.1.0 时使用上述代码候选，从根目录运行 `node --test scripts/micropython-device-files.test.mjs`，核对分片、UTF-8 目录名、有界范围和错误确认。停止时核对取消后无晚写入，设备异常和交互提示符未确认得到各自结果。运行 `pnpm exec esbuild packages/plugin-sdk/examples/reference-device-files/main.ts --bundle --platform=node --format=esm --target=node26 --charset=utf8 --legal-comments=none --outfile=.cache/device-files/main.mjs`，再运行 `cargo test --locked -p serial-workbench-host --test client_parity native_node_market_micropython -- --ignored --nocapture --test-threads=1`。当前版本复验见[设备文件新建专项](#micropython-设备文件新建xfer-06)。

独立流对端先在旧 RX 放一份合法提示符，确认任务只在收到新提示符后发送固定程序。核对未确认空白 REPL 时零写入，两项目录带下一页起点 4，读取偏移 19 后实际返回 `00 04 FF 0A` 和续读标记。确认字段错误时保留未知状态，线上只有一次 Ctrl-D。实际设备复验时记录型号、固件、会话参数、挂载点、测试文件摘要和操作回执。工作台、写入、显式删除、公开市场、其他适用平台和正式发行继续验收。 [MicroPython REPL](https://docs.micropython.org/en/v1.29.0/reference/repl.html#raw-mode-and-raw-paste-mode) · [文件接口](https://docs.micropython.org/en/v1.29.0/library/os.html#filesystem-access)

## 设备文件工作台（XFER-06）

[#1847](https://github.com/YanChao001/serial-workbench/pull/1847) [活动定位与刷新回执](../../e2e/browser/device-files.spec.ts)核对列目录、读取、新建和删除四类主机活动，其中删除在 375 像素中文窄窗复验。回车打开详情可选取完整操作编号，Esc 退回原按钮。420 像素英文窄窗中断删除结果查询，「刷新回执」只查询原任务，列目录和删除各执行一次。

[#1762](https://github.com/YanChao001/serial-workbench/pull/1762) [受控浏览器](../../e2e/browser/device-files.spec.ts)在 390 像素中文深色窗暂缓返回接收游标。回车取消后焦点回到路径，再次等待时切只读再恢复，旧游标返回前已可操作，保留路径并要求重新确认。旧请求零调用，主动重试仅一次。420 像素英文浅色窗核对删除前取消按钮关联文件路径与等待说明。[组件](../../src/features/workbench/device-files-tool.test.tsx)另验旧选源结果不覆盖现有文件、旧内容读取不解除新等待、离开面板时未提交的删除不再发出。

[#1761](https://github.com/YanChao001/serial-workbench/pull/1761) 在 420 像素宽的[受控浏览器](../../e2e/browser/device-files.spec.ts)删除 `/flash/wave.bin`，分别中断任务状态查询和设备报告读取。结果未知时保留路径，任务编号可在详情中核对。回车刷新回执后显示设备核验结果，焦点回到路径，空闲确认保持未选。全程仅调用一次列目录、一次删除。[组件回归](../../src/features/workbench/device-files-tool.test.tsx)覆盖取消、失败、中断和未知终态解锁，拒绝旧版本和其他任务的终态，等待报告期间撤权再恢复也不能沿用确认。

[#1613](https://github.com/YanChao001/serial-workbench/pull/1613) [设备文件](../../e2e/browser/device-files.spec.ts)在 375 像素中文界面分别粘贴两行偏移、读取长度，再输入有效但相加越界的数值。核对控件关联错误且不能读取，改回偏移 19、长度 4 后只请求一次。

[#1505](https://github.com/YanChao001/serial-workbench/pull/1505) 从「活动」定位设备文件操作，列目录和删除落在目录页，读取和新建分别落在文件范围和新建页。核对主机动作、状态和详情中的完整操作编号。主机活动完成不代表设备已写入或删除。历史记录不回填路径、不恢复确认、不重放请求，实际文件状态可重新列目录核实。

运行 `pnpm test src/features/workbench/workspace-layout.test.tsx` 验证主机、执行主机、连接代次和动作可用性，重连后清除旧定位。运行 `pnpm test:ui e2e/browser/device-files.spec.ts e2e/browser/firmware.spec.ts` 核对四类定位均零调用、窄窗直达和窗口缩小时选中页签仍可见，以及键盘 End 与鼠标切换。

Windows 代码候选 `2c92980b48d1a2c57a1d000fc4c9f328d5475411` 通过 234 项定向 Vitest、18 项无头 Chromium、类型检查和桌面与 Web 前端构建。截图及日志摘要见 `.cache/device-files-workbench/candidate-receipt.json`，其设备动作范围沿用签名 Host 的[读取专项](#micropython-设备文件读取xfer-06)。 [交付 PR #138](https://github.com/YanChao001/serial-workbench/pull/138)

运行 `pnpm test:ui e2e/browser/device-files.spec.ts --workers=1`。英文 1240×790 宽窗从文件传输切到设备文件，确认选定会话、绝对路径、键盘确认与显式开始。中文深色 375×640 窄窗读取偏移 19 的 4 字节，确认 `00 04 FF 0A` 和实际范围显示在底栏上方。组件测试再核对选择文件后不发起新操作、路径重新获得焦点、使用新的 RX 游标，以及动作授权撤回后隐藏回执和禁用读取。

实际桌面与设备用相同模式分别复验目录、二进制范围、会话切换、取消与控制台提示符。设备写入、显式删除、其他适用固件、公开市场、其他平台及正式发行继续验收。

## MicroPython 设备文件新建（XFER-06）

Windows 代码候选 `48f0857fb1f647906cf393dc68458f067bc19586` 使用固定 Node 26.13.0。0.2.0 测试签名归档 SHA-256 为 `3bf4099155ac97980fd53c537e408251686cf0ef615c408e8c62c43f88c1e964`，源码编译入口 SHA-256 为 `fc8ed6a65124fdd9a59b46a1d62aa428960cec6c916f98ec42fb143a2bf45887`。44 项协议及摘要、签名 Host 流对端和独占租约、SDK 类型检查、定向 lint 与清单检查通过。本机收据见 `.cache/device-files-create/candidate-receipt.json`。 [交付 PR #139](https://github.com/YanChao001/serial-workbench/pull/139)

复核 0.2.0 时使用上述代码候选，在固定 Node 下运行 `node --test scripts/micropython-device-files.test.mjs`。设置 `SWB_TEST_PYTHON` 为 Python 3 可执行文件路径可复跑独立文件对端，其在临时目录执行实际送出的程序。核对空文件与 4 KiB 边界、4 个实际二进制字节、同名文件或目录保留、路径边界、未知挂载拒绝、排他打开前的同名竞争，以及普通打开错误、短写、刷新或关闭失败、读回不匹配和回执丢失。清理临时目录前比较故障后设备文件的实际字节。

从根目录运行 `pnpm exec esbuild packages/plugin-sdk/examples/reference-device-files/main.ts --bundle --platform=node --format=esm --target=node26 --charset=utf8 --legal-comments=none --outfile=.cache/device-files-create/main.mjs`，再运行 `cargo test --locked -p serial-workbench-host --test client_parity native_node_market_micropython -- --ignored --nocapture --test-threads=1`。签名 Host 经公开会话动作校验创建确认、已经存在的目标和恢复交互提示符，沿用目录及读取回归。收到不确定结果后在重新确认空闲时用只读入口检查当前路径。真板记录实际固件、FAT 或 LittleFS 挂载、真实字节、失败后留存及掉电结果。工作台新建、显式删除、公开市场、其他适用平台和正式发行继续验收。 [设备文件架构](../architecture.md#设备文件系统的-micropython-操作xfer-06)

## 工作台新建设备文件（XFER-06）

[#1846](https://github.com/YanChao001/serial-workbench/pull/1846) [设备路径与范围](../../e2e/browser/device-files.spec.ts)使用 Chromium 受控选词。目录、读取及新建只接纳确认后的输入。读取偏移 19 处的 `00 04 FF 0A` 后，编辑路径、偏移和长度再取消，原偏移和回执都保留。确认不同路径才清除结果并将偏移归零。新建选词时按住选文件或提交再取消，保留源文件和确认。改名后即使改回原路径也须重新确认。列目录、读取和新建各自仅明确提交一次。系统输入法另验。

[#1738](https://github.com/YanChao001/serial-workbench/pull/1738) [受控浏览器复验](../../e2e/browser/device-files.spec.ts)。目录、新建与删除确认已就绪时，用原生文本插入和模拟粘贴、拖放输入分行路径。浏览器曾将换行改为空格。现在清空有误的输入，撤销确认，字段提示重新输入单行路径。新建保留源文件，重新确认后仅发一次原始四字节。按住列目录或读取再改路径或偏移量，松开不提交，焦点仍在修改处。

Windows 产品代码候选 `726d91ae9b86fae2e96dd6d51005d44faefd5dbd` 通过 130 项定向 Vitest、17 项无头 Chromium、类型检查、定向 lint 及桌面和 Web 前端构建。签名 Host 的设备操作另见[新建专项](#micropython-设备文件新建xfer-06)。截图及候选日志见 `.cache/device-file-create-workbench/candidate-receipt.json`。 [交付 PR #140](https://github.com/YanChao001/serial-workbench/pull/140)

工作台回归 `pnpm exec vitest run src/features/workbench src/providers/host.test.tsx --maxWorkers=2` 共 928 项通过。帧结果和字段预览可能同时渲染 `AA`，该轮把帧游标测试的断言限定在帧结果区的字节行。

运行 `pnpm test:ui e2e/browser/device-files.spec.ts --workers=1`。英文浅色 1240×790 使用键盘选择本地源，确认源文件大小与目标路径，显式提交 `00 04 FF 0A` 并读取匹配回执。中文深色 375×640 提交同一绝对路径，核对长文件名完整换行、冲突提示在底栏中可读、再次提交需要重新确认。工作台组件同时验证超限、空文件、源文件变化、配对浏览器的本地文件句柄、晚读取被隔离与动作授权撤回。窗口通过受控桌面桥运行，实际系统对话框、配对部署与固件分别纳入对应环境验收。

显式删除、真板 FAT 与 LittleFS、公开市场来源、其他适用平台及正式发行待验。

## MicroPython 设备文件删除（XFER-06）

Windows 代码候选 `e259b87f7781cf148576484a95da15f17acc64dc` 使用固定 Node 26.13.0。0.3.0 测试签名归档 SHA-256 为 `324fb24136be5af7e42a39c52ec97539319102d456c893b40b55e7a1dbbf1846`，源码编译入口 SHA-256 为 `484d319f97bce1fc2656f02b6683abc4b5b4dc8990c118cb58b1391771a5cb77`。46 项协议及摘要、2 项 Windows 原生 Host 检查、SDK 类型检查、定向 lint 与清单校验通过。本机收据见 `.cache/device-files-delete/candidate-receipt.json`。 [交付 PR #141](https://github.com/YanChao001/serial-workbench/pull/141)

复核 0.3.0 时使用上述代码候选，从根目录在固定 Node 下运行 `node --test scripts/micropython-device-files.test.mjs`。将 `SWB_TEST_PYTHON` 指向 Python 3 可执行文件可复跑独立文件对端。该对端在临时目录执行实际送出的命令，核对一次移除后原路径消失、相邻文件保留、已有目录及挂载根拒绝、FAT 尾部歧义路径拒绝、挂载变化、父目录消失、同名重建、权限和 I/O 错误，以及接纳后回执截断无补发。后查与命令回执分别验收。

运行 `pnpm exec esbuild packages/plugin-sdk/examples/reference-device-files/main.ts --bundle --platform=node --format=esm --target=node26 --charset=utf8 --legal-comments=none --outfile=.cache/device-files-delete/main.mjs`，再运行 `cargo test --locked -p serial-workbench-host --test client_parity native_node_market_micropython -- --ignored --nocapture --test-threads=1`。签名 Host 确认当前串流独占、路径与确认逐字匹配、缺少停写确认时零发送、相同目标分别得到已删除或原已缺失的结果，以及 ACK 不明时零补发。工作台删除、实际 MicroPython 固件和介质的持续状态、公开市场、其他适用平台及发行继续验收。 [删除与恢复取舍](../architecture.md#设备文件系统的-micropython-操作xfer-06)

## 工作台删除设备文件（XFER-06）

[#1844](https://github.com/YanChao001/serial-workbench/pull/1844) [受控删除](../../e2e/browser/device-files.spec.ts)在中文长路径和英文连续空格路径上用候选补齐最后一位。候选即使与设备路径逐字相同也不能删除，按住删除或确认勾选再结束选词，焦点保留在输入框，删除请求为零。重新明确提交一次，核对原路径与回执。[撤权回归](../../src/features/workbench/device-files-tool.test.tsx)在选词时撤销再恢复权限，旧输入框迟到的选词结果不能恢复路径和勾选。系统输入法另验。

[#1738](https://github.com/YanChao001/serial-workbench/pull/1738) [删除复验](../../e2e/browser/device-files.spec.ts)。英文文件名含两个连续空格。按住删除后改成一个空格，提示核对空格和大小写，改回后松手不提交。重新独立按下只删除原路径一次，回执保留两个空格。另验分行输入失效、取消后返回原行、中文 375 像素深色窗口长路径与错误提示。

[#1504](https://github.com/YanChao001/serial-workbench/pull/1504) 在设备文件页和删除窗口核对设备、会话和代次。复跑 `pnpm test:ui e2e/browser/device-files.spec.ts`，按住 Enter 从输入框移焦到列目录、读取、新建、删除按钮，均应零请求。松开再独立操作只提交一次。375 像素中文深色下长文件名可换行，逐字确认路径，Esc 退回原行。英文宽窗核对删除成功，中文核对原已缺失。

`pnpm test src/features/workbench/device-files-tool.test.tsx` 覆盖改选源文件与改写目标路径后重置新建确认，删除权限恢复后重新输入路径并确认停写。读取源文件或等待 RX 游标时撤权再恢复、卸载后晚返回均不提交。已接纳的操作继续按实际回执判断。另跑 `node --test e2e/device-files-peer.test.mjs` 核对受控 TCP 对端字节。原生与真实配对脚本已同步选择按钮、文件名及长度定位，待独立环境复跑。

Windows 代码候选 `d635939760b805a1b80249d44e26601f0bc12a15` 通过 930 项工作台及 Host 组件回归、19 项无头 Chromium、类型检查、定向 lint 及桌面和 Web 前端构建。本机截图与日志见 `.cache/device-file-delete-workbench/candidate-receipt.json`，设备协议继续使用[签名 Host 删除专项](#micropython-设备文件删除xfer-06)。 [交付 PR #142](https://github.com/YanChao001/serial-workbench/pull/142)

运行 `pnpm test:ui e2e/browser/device-files.spec.ts --workers=1`。在目录页确认普通文件行拥有删除入口，目录行可继续打开。英文浅色 1240×790 用键盘选中 `/flash/wave.bin`，核对确认层聚焦输入框，错误路径和未选中停写确认均禁止提交。Escape 后焦点回到原文件行，重新打开需要重新确认。中文深色 375×640 用长设备文件名复验换行、完整路径、确认按钮和底栏回执。独立确认后只提交该路径一次，宽窗显示已删除，窄窗显示原已缺失。组件另核对动作授权撤回、回执路径和回执不完整时保留的命令阶段。

以上窗口由受控桌面桥驱动。隔离原生与配对部署、物理 FAT 与 LittleFS 设备、公开市场来源、其他适用平台和正式发行继续验收。

## MicroPython 设备文件真实配对（XFER-06）

Windows 代码候选 `7b4ae8c9d4f2e088750188757ecdd93ef7462ee2` 采用隔离 Host 和实际配对 Chromium 的回环连接。0.3.1 测试签名归档 SHA-256 为 `5762b74545e402a0fbe00b5b3d1e54c40305c0cf0997b970c8ddfc1b16edba74`，入口 SHA-256 为 `79d0512160dbabfdd2c5826556f06fac1bc04c1a0f1915d2517508775bbb8052`。48 项定向 Node、3 项原生 Host 及 5 次真实配对复验通过。日志、代码与截图摘要和各轮回执在 `.cache/device-files-paired/candidate-receipt.json`。 [交付 PR #143](https://github.com/YanChao001/serial-workbench/pull/143)

准备固定 Node 26.13.0、现行 `dist-web/`、Chromium 和唯一的 `SWB_TEST_DEVICE_FILES_BROWSER_OUTPUT` 绝对目录。运行 `pnpm exec esbuild packages/plugin-sdk/examples/reference-device-files/main.ts --bundle --platform=node --format=esm --target=node26 --charset=utf8 --legal-comments=none --outfile=.cache/device-files-paired/main.mjs`，再运行表中的实际配对命令。

每轮从浏览器选择隔离串流会话。目录起初包含原文件，读取偏移 0 得到 `00 04 FF 0A`。从实际文件选择器送入 `AB 00 FE 07` 后读回确认新建。在目录中逐字确认后删除新文件，再次列目录观察原文件仍在。记录六笔操作、六次执行分隔符和 32 个真实写入块。浏览器与独立获授权的 Host Raw 读端取得同一结果摘要，记录每笔目标会话代次及递增游标。受控设备对端模拟固件回复，物理板与介质按实机专项验收。

此前实际配对回归观察到 Host 请求容量短时饱和。新包定向覆盖 `HOST_BUSY`、同一子动作意图、原读取游标、撤权和终止等待。现场硬件、公开市场来源与正式发行按[设备文件系统验收](#设备文件系统四目标验收)继续核对。

原生同键回归用 `cargo test --locked -p serial-workbench-host --lib native_node_h12_h13_child_tx_retries_and_ordering_preserve_actual_effect_counts -- --ignored --test-threads=1`。实际接纳回执丢失后同意图重取原操作，改变参数得到冲突。SDK 与 Host 的两条隔离父任务各取得三笔实际 TX，重放父动作没有新增写入。

四目标里程碑使用 `device_files_e2e=true` 和 `desktop_e2e=true`。Host 专项先验证签名市场审批前后归档下载次数，再用同一归档执行文件操作并核对真实配对 Chromium 的操作 ID 和结果摘要。隔离原生桌面安装市场包并单独确认执行信任，从系统选择器取消或选定测试文件后复核归焦。独立 TCP 对端核对目录、二进制读取、实际上传字节、再次读回、逐路径确认删除及原文件保留。选源和删除确认期间对端保持零新增写入，系统选择器、Host 操作结果、摘要和对端记录保存在桌面 `device-files-desktop-receipt.json`。 [里程碑执行方式](../testing.md#持续集成)

### 设备文件系统四目标验收

候选 `fec3000bb02c90c9689d56af40e70d5712899fea` 随 PR #230 合入 `main@b85584d2`。Windows x64、Ubuntu x64、macOS ARM64 和 macOS Intel 均获得配对的原生桌面与签名 Host 收据。 [交付 PR #230](https://github.com/YanChao001/serial-workbench/pull/230) · [四目标 CI](https://github.com/YanChao001/serial-workbench/actions/runs/47641886260) · [质量门禁](https://github.com/YanChao001/serial-workbench/actions/runs/47641886260/job/146074118487)

隔离原生桌面验收在四个目标从隔离 HTTPS 市场安装签名参考包 0.3.1，发布者批准前无归档下载，批准后一次下载，执行另行授权。系统选择器的取消和选取均还焦。选择和删除确认期间零新增 TX。八笔操作与独立 TCP 对端逐项对应，读取原文件 `00 04 FF 0A`、新建及重读 `AB 00 FE 07`、显式删除且保留原文件。签名 Host 与真实配对 Chromium 核对六笔操作、32 个设备写入块和相同结果摘要，各目标的桌面与 Host 使用同一归档。

| 桌面目标    | 原生收据                                                                                              | 签名 Host 收据                                                                                        |
| ----------- | ----------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| Windows x64 | [原生](https://github.com/YanChao001/serial-workbench/actions/runs/47641886260/artifacts/15984198034) | [Host](https://github.com/YanChao001/serial-workbench/actions/runs/47641886260/artifacts/15986440919) |
| Ubuntu x64  | [原生](https://github.com/YanChao001/serial-workbench/actions/runs/47641886260/artifacts/15984383964) | [Host](https://github.com/YanChao001/serial-workbench/actions/runs/47641886260/artifacts/15985811854) |
| macOS ARM64 | [原生](https://github.com/YanChao001/serial-workbench/actions/runs/47641886260/artifacts/15984902470) | [Host](https://github.com/YanChao001/serial-workbench/actions/runs/47641886260/artifacts/15985089211) |
| macOS Intel | [原生](https://github.com/YanChao001/serial-workbench/actions/runs/47641886260/artifacts/15985042800) | [Host](https://github.com/YanChao001/serial-workbench/actions/runs/47641886260/artifacts/15986905125) |

同一提交的 Linux 签名插件后台通过全部 108 项测试，验收收据保留了测试输出、运行时来源与归档摘要。 [签名后台测试收据](https://github.com/YanChao001/serial-workbench/actions/runs/47641886260/artifacts/15984780948)

Ubuntu 同一候选的定向复验核对设备文件的八笔操作和 SESS-06 原生恢复。崩溃后六个原始接收字节 `00FF52580D0A` 可只读查看，未产生新的设备操作。 [Ubuntu 原生复验收据](https://github.com/YanChao001/serial-workbench/actions/runs/47641084310/artifacts/15983489425)

ARM64 运行时定向复验确认首方插件首次启动与重启后的登记。验证等待传输注册表解除暂时忙碌后，再检查 TCP、RFC 2217、UDP 和 WebSocket。 [ARM64 运行时收据](https://github.com/YanChao001/serial-workbench/actions/runs/47631778950/artifacts/15980189546)

本机 MicroPython v1.29.0 使用 FAT、LittleFS v1 和 v2 的内存块设备。三种挂载各通过 11 笔实际 Raw REPL 往返，包括目录分页、4 KiB 排他新建、同名保护、完整及分段读回、删除和缺失复查。Windows 测试构建用二进制管道接入官方解释器的命令收发并禁用本机历史文件。收据 SHA-256 为 `ed3b1f76e86c65a83c7f3835c8c4432a9d5651a2d9dc86c4c5f4d91817bf7054`。独立原版 VFS 探针确认卸载和重新挂载后原文件仍可读取。 [本机证据与摘要](https://github.com/YanChao001/serial-workbench/pull/230) · [MicroPython 源码](https://github.com/micropython/micropython/tree/0fd6c573ea815774668bbb16b8e197c8822368b2)

独立测试签名下的生产发行整理预演核对原目录、签名和归档字节，拒绝回退、同序号替换和篡改归档。物理验收使用能提供实际 MicroPython REPL 的目标设备，分别核对适用的 FAT 与 LittleFS 固件、介质和真串口。公开市场分发与正式签名安装继续按正式来源验收。

## 文件传输进度（XFER-04）

[#1908](https://github.com/YanChao001/serial-workbench/pull/1908) 修改[文件传输选项](../../e2e/browser/transfer-progress.spec.ts)或[录制设置](../../e2e/browser/workbench-tool-layout.spec.ts)后离开，确认框按工具列出更改，未接入保存时仅提供取消与放弃。中英文下将限速改为 240 B/s，取消后保留数字并回焦。按住 Enter 转到放弃按钮不执行，重新按下才还原选项。期间未发送、取消任务或保存工作区。另验[已提供保存回调的调用方](../../src/features/workbench/transfer-options.test.tsx)。

[#1907](https://github.com/YanChao001/serial-workbench/pull/1907) [直接发送](../../e2e/browser/transfer-progress.spec.ts)在 420 × 540 下核对折叠摘要和高级表单。停止后已接纳 4 B / 10 B、结果未知 0 B 时收起明细，保留设备确认状态和分块设置。重新展开显示源文件已读 8 B。重开后另验结果未知 1 B 的停止任务，自动展开，未重复发送或停止。[接替任务](../../src/features/workbench/transfer-options.test.tsx)按发起方显示来源，取消描述不沿用旧文件名。

[#1848](https://github.com/YanChao001/serial-workbench/pull/1848) [任务列表](../../e2e/browser/transfer-progress.spec.ts)和[设备文件](../../e2e/browser/device-files.spec.ts)共用「主机任务状态」，设备结果未知时仍须核实回执。提交、开始、结束和采样时间按本地年月日与毫秒显示，保留原始时间属性。[活动详情](../../src/features/workbench/activity-panel.test.tsx)核对跨午夜的提交与结束时间，均与默认收发记录一致。中英文筛选后移除选中行，焦点回到搜索，不会取消邻行。

**源文件读取进度。** [#1582](https://github.com/YanChao001/serial-workbench/pull/1582) 用[传输面板和任务列表](../../e2e/browser/transfer-progress.spec.ts)复验。收起进度详情或筛掉任务后推进模拟时钟 1.25 秒，两处各自新增的查询从 2 次降为 0 次。展开详情时重新查询，焦点保留在摘要。

- 360 像素中文深色和 820 像素英文浅色下，清空筛选条件后模拟查询失败，不泄露路径，焦点留在筛选框。恢复采样后源文件读数为 7 B，收到停止终态后为 8 B，随即停止轮询。后端已接受量保持 4 B，筛选期间没有额外发送或取消。
- [受控延时测试](../../src/features/workbench/transfer-progress.test.tsx)核对同一回执换版时立即撤下 150 B，忽略旧版迟到的 999 B。终态取消未完成的采样，单独取得 170 B 的最终读数。

**分块回执分页。** [#1581](https://github.com/YanChao001/serial-workbench/pull/1581) 在[文件传输场景](../../e2e/browser/transfer-progress.spec.ts)通过受控对端每块发送 2 B，共 70 B。360 像素中文深色和 820 像素英文浅色下，原末页只有三行，读取失败原因在弹窗外消失，返回首页丢失焦点。

- 展开后核对第 1–32 条、总数 35 与封存状态。设备确认仍单列。按 Enter 查看首块详情，Esc 回到同一按钮。滚到最后一行时仍能翻页。
- 第二页拒绝读取时，清空旧内容，在任务内显示原因并聚焦「重试」。重试读取第 33–35 条，按住 Enter 刷新只发起一次读取。回首页后焦点落在「下一页」，收起回执后仍可用键盘展开。五次请求起点依次为 0、32、32、32、0，只有最初一次发送，无取消请求。
- [组件测试](../../src/features/workbench/transfer-receipts.test.tsx)核对空清单、刷新、切换引用、收起后重开、移焦、晚到结果、精确区间与错误脱敏。每页按 Host 返回的游标定位，条数和字节上限可能提前截断一页。

**按状态查任务。** [#1790](https://github.com/YanChao001/serial-workbench/pull/1790) 用 `pnpm test:ui e2e/browser/transfer-progress.spec.ts -g "task status filters|task list keeps"` 复验 360 像素中文深色和 960 像素英文浅色。任务名称、状态与详情同排。关键词可与状态叠加，「进行中」包含排队、执行和已请求停止。「已结束」包含结果未知的终态，成功与否以每行显示为准。

- 打开详情后该项退出筛选，详情关闭，焦点回到搜索框。按住空格时任务结束，无论列表清空还是仍有相邻的取消按钮，均无取消请求。整行从数据源移除且筛选框不再显示时，焦点回到任务区。
- 清除关键词后单独取消文件传输，仅提交一次，收到停止请求回执时保持原行，收到已停止终态才退出「进行中」。切到「已停止」可查看传输量及回执。

**任务筛选与详情。** [#1580](https://github.com/YanChao001/serial-workbench/pull/1580) 在[任务场景](../../e2e/browser/transfer-progress.spec.ts)用受控对端推送 13 条同名校验任务。360 像素中文深色和 960 像素英文浅色下，修改前进度更新把第 3 行移到第 13 行，详情移出视口。修改后进行中的两项靠前，同组按受理时间倒序。

- 在筛选框按 ↓，按 Enter 打开首项。详情保留目标，进度从 10 B 到 20 B 再到 100 B。接收终态后仍留在原位，Esc 回到原按钮。焦点回到筛选框后恢复正常排序。
- 依次查找一个目标和不存在的目标，筛选框纵坐标不变。Esc 先清空条件，再退出面板。无新增操作请求。
- [组件回归](../../src/features/workbench/operation-panel.test.tsx)另验同毫秒乱序、组字、筛选后保留取消和回执、历史错误不重复报警、其他客户端停止时的回焦。

**任务列表与停止。** [#1543](https://github.com/YanChao001/serial-workbench/pull/1543) 用 `pnpm test:ui e2e/browser/transfer-progress.spec.ts -g "task cancellation requires"` 打开虚拟设备，发送文件后从工作区菜单进入任务。420 px 英文浅色和 1240 px 中文深色均核对提交时间、设备、会话和代次。按住回车再用 Tab 移到取消，取消请求为零。松开后单独按一次只取消所选传输，焦点留在任务行。主机报告已请求停止时只显示一处等待状态，收到终态后再显示已停止，保留传输计数和回执入口。

[任务行](../../src/features/workbench/operation-panel.test.tsx)和[取消控件](../../src/features/workbench/operation-actions.test.tsx)另验重连不借用新设备名、跨主机同号任务隔离、拒绝后原位重试和权限变化。

[分块回执](../../src/features/workbench/transfer-receipts.test.tsx)中的未知范围相对本块。界面分别加上 TX 起点和源偏移，显示两个半开区间，详情保留原值。用超过 `2^53` 的 TX 起点和不同的源偏移复验。操作终态为 `unknown` 时，即使最后保存的未知计数为零，也提示先核对设备收到的范围。写入暂记为未知时不提前提示重发。

[发送状态测试](../../e2e/browser/transfer-progress.spec.ts)在已选源、权限有效的情况下切换到 `control_unknown`，检查发送暂停、文件名保留、没有提交。停止原任务、查回执和只读查验分别判断。

[启动与首用](../../e2e/browser/workbench-startup.spec.ts)分别从新页面打开连接参数和文件传输，核对两个入口不下载对方的面板，单独打开文件传输也不加载固件编辑器或手工录制引擎。用 [传输进度测试](../../e2e/browser/transfer-progress.spec.ts) 暂停面板脚本下载，按 Esc 后继续修改发送草稿。下载完成后焦点仍在草稿，重开只加载一次，拖入监听随打开和关闭从 0 到 1 再回到 0。全程不选文件、不发送。用 [命令序列](../../e2e/browser/command-sequence.spec.ts) 验证已接纳的传输关窗后仍按最终回执录入文件范围。

在可写会话打开「文件传输选项」，选定文件和范围，降低发送速率以观察多次累计更新。文件发送和任务面板的进度条均以 Host 确认的已接纳字节为分子，以请求字节为分母。对照块回执和实际写入量，设备确认单独读取协议结果。观察速率和预计剩余时间在进度增长后出现，超过五秒无新增或任务结算后停止显示估算。

显式取消发送，检查取消请求先沿用原操作 ID，再按实际终态保留已接纳和未知字节数。用 `pnpm exec vitest run src/features/workbench/transfer-progress.test.tsx src/features/workbench/transfer-options.test.tsx src/features/workbench/operation-panel.test.tsx src/features/workbench/operation-actions.test.tsx` 检查百分比、单调速率、估算失效及权限。用 `pnpm test:ui e2e/browser/transfer-progress.spec.ts --workers=1` 确认工作台通过操作订阅读到累计值和终态。在第二块写入未结算时观察已读量先于已接纳量，取消后再查询同一操作的封存回执。用 `cargo test --locked -p serial-workbench-host --test file_transfer --test file_api_host --test transfer_evidence_storage` 核对分块读取、取消、旧回执未知、撤权、过期回收和原子回滚。用真实对端记录实际接收量和确认，与 Host 写入回执分别对照。正式发行包沿用同一场景复验。

## 文件发送与原始流传输

[#1904](https://github.com/YanChao001/serial-workbench/pull/1904) [按住发送再改动](../../e2e/browser/transfer-progress.spec.ts)分别用同名同为 10 字节的第二份文件、长度 6 字节、速率 8 B/s 复验。松开鼠标零提交，预览下方提示未发送，按钮可读到同一提示。重新按 Enter 只提交一次，核对会话代次、文件引用、长度和速率，清除旧提示。

**替换源文件。** [#1768](https://github.com/YanChao001/serial-workbench/pull/1768) [本机选取和拖放](../../e2e/browser/transfer-progress.spec.ts)在 420 像素宽窗中保留旧文件与 `[2, 5)` 预览。选取期间只读再恢复，或按空格停止加载拖入的文件，旧请求返回不改动这 3 个字节，不提交发送。重选成功才重置范围。编辑分块值后重新显示参数错误或耗时估算。[组件测试](../../src/features/workbench/transfer-options.test.tsx)核对离开请求仅中止选取，已提交传输继续跟踪。局域网撤权恢复后可重选，旧凭据释放一次，新请求保持锁定。浏览器撤权前的文件窗口不能再覆盖当前选择。真实系统选取、桌面拖放及跨机文件交接另验。

[#1645](https://github.com/YanChao001/serial-workbench/pull/1645) 在[裸传高级设置](../../e2e/browser/transfer-progress.spec.ts)选择 10 字节文件，分块设为 4 字节。依次模拟参数待确认、控制结果未知、只读、文件协议独占、独占释放中和连接参数试用。发送按钮停用并关联对应原因。460 × 700 窗口下最后一行输入框、限制说明与目标同时完整可见。恢复后保留文件和分块值，重新显示 3 块的预计耗时。410 × 530 中文深色窗口保留完整长文件名和目标，从发送按钮按 Shift+Tab 可滚动到「写入等待」，文件名和发送按钮仍完整可见。两项用例全程没有提交发送请求。

[#1616](https://github.com/YanChao001/serial-workbench/pull/1616) 在 375 像素窗口核对[设备文件](../../e2e/browser/device-files.spec.ts)页签。原先相邻协议只露出末尾字母，难以发现隐藏选项。320 像素时整屏翻页还会把 ZMODEM 切在两页之间。翻页改从被切开的页签衔接，逐个核对协议名称和按钮边框。两端箭头到边界禁用，保留选中任务、路径与焦点，未调用设备。Home、End 和[方向键](../../e2e/browser/ascii-transfer.spec.ts)选择的页签完整可见。恢复宽窗后无需滚动时收起按钮。

[#1610](https://github.com/YanChao001/serial-workbench/pull/1610) [裸传](../../e2e/browser/transfer-progress.spec.ts)分别给偏移、长度、分块、限速、间隔和等待时间粘贴两行数字。保留数字间分隔，错误关联到该项，禁发并撤下时长估计。分块、速率、间隔或等待越界时只列出有误的参数及各自范围。更正后核对原选区、估计时长和单次发送。

IO-11 和 XFER-03 共用工作区菜单中的「文件传输」和 Host 的 `transfer.file`。在文件传输选项中设置范围、分块、限速与块间隔。显式确认后，查看同一操作的读取量、写入量、顺序块回执及取消结果。按块编号和原始偏移拼接已接纳部分，与来源选区逐字节比对。注入部分写入或取消时，保留已接纳前缀和未知范围，核对后续块未发出。进度和取消沿用[文件传输进度](#文件传输进度xfer-04)的检查。

**发送前核对。** 在[本机拖放与传输进度](../../e2e/browser/transfer-progress.spec.ts)核对常规和高级两页。正文下方显示文件名、半开区间、总字节数及开头至多 16 字节，目标设备、会话与代次紧邻主操作。裸发长度至少为 1 字节，不影响文件协议对空文件的支持。改选区时清掉旧样本，读取期间不能发送，失败时保留选区并提示。按住回车移焦到发送按钮不得触发写入。

[组件回归](../../src/features/workbench/transfer-options.test.tsx)延迟浏览器文件首次读取，改为另一段后切到高级页，旧结果返回时仍只显示新样本。运行中将正文让给进度，取消针对当前会话对应的操作，终态到达后再恢复参数。同一会话中出现另一笔传输时隐藏旧文件样本，停止后保留新操作的编号与回执。另核对[共享连接撤权](../../e2e/browser/lan-access.spec.ts)与[文件步骤录制](../../e2e/browser/command-sequence.spec.ts)。

**输出节流（LINE-12）。** 在「高级」修改块大小、每秒速率、块间隔和写入等待。超过 Host 范围时标出错误并禁用发送。普通和高级页显示分块数及预计节流等待，不计上传、排队、设备读写或确认时间。首块无需等待，后续每块取补足该块字节所需时间与块间隔的较大值，尾块按实际长度计算。以 10 字节、每块 4 字节、每秒 8 字节、间隔 300 毫秒为例，三块共等待约 800 毫秒（500 + 300）。一字节一块时按字节节流，终端字符与行间隔见 [UTF-8 粘贴](./io.md#大块粘贴与粘贴保护)。

用 `pnpm exec vitest run transfer-pacing transfer-options` 和 `pnpm test:ui e2e/browser/transfer-progress.spec.ts --workers=1` 核对范围、参数上限、尾块和显式发送。[Linux Host 测试](https://github.com/YanChao001/serial-workbench/actions/runs/49545847933/job/152586665955)分别验证单块额度、尾块等待、取消唤醒和发送者轮转。

用 `cargo test --locked -p serial-workbench-host --lib paced_paste_cancellation` 联测取消和轮转。A 粘贴 5 字节，首块 `01 02` 确认后，依次排入 A1、A2、B1、B2。冻结模拟时钟并取消粘贴，原任务应为 `Cancelled`，已接纳 2 字节、未知 0 字节。四次普通发送均应成功，对端依次收到 `21 11 22 12`（B1、A1、B2、A2），无需推进 700 毫秒间隔。

用 `pnpm exec vitest run manual-send-recording` 和 `node --test scripts/command-sequence.test.mjs` 核对录制与内置序列。文件步骤应把选定范围、块大小、速率、间隔和写入等待原样交给 Host 的 `transfer.file`。子任务排队、运行期间不得抢发下一步。仅在 513 字节全部接纳且未知字节为零时继续，部分或未知回执均停在文件步骤。

[软件验收记录](https://github.com/YanChao001/serial-workbench/pull/653)覆盖受控 Host、内置序列处理器和浏览器。实机另用独立对端记录每段到达时间、字节和取消后的前缀，按回执对照。模拟时钟只核对调度顺序与等待下界。

运行 `cargo test --locked -p serial-workbench-host --lib transmission::file_transfer::` 核对速率、首块额度和块间隔。回执、取消及源修订复用上面的 `file_transfer` 集成测试。真实配对选区按[文件交接专项](./lan.md#真实配对工作台专项)打开生产工作台，用独立 Raw 读端对照实际发送的范围。工作台应按 Host 回执呈现已接纳写入。裸流设备确认来自独立对端，在 Host 回执中保持未确认。

实机验收时，从工作台分别发送一份已知 UTF-8 文本和一份含 `00`、`FF` 的二进制文件。检查完整文件和非零偏移选区。使用独立串口对端记录起点、长度、收到的字节、块间时序及摘要，核对范围、全量和取消前缀。接收端确认及日志单独附在 Host 操作和块回执后。正式签名包在独立环境断网安装后，经系统选取文件并重跑同一场景。

## 文件拖放发送（IO-18）

[#1806](https://github.com/YanChao001/serial-workbench/pull/1806) [同名文件替换](../../e2e/browser/transfer-progress.spec.ts)在 420 × 580 用受控拖放事件复核。旧 `payload.bin` 选区为 `[2, 8) / 10`，每块 4 字节、每秒 8 字节。拖入同名 3 字节文件，加载时禁发并撤下旧等待估算。完成后核对范围 `[0, 3) / 3`、样本 `00 FE 23`、分块数从 2 变为 1、预计节流等待从 250 ms 变为 0 ms（不含实际写入）。目标会话和代次不变，明确发送后只提交一次新文件引用。

在可写的本机桌面会话打开「文件传输」，将单个普通文件拖到源文件字段。常规页显示文件名、大小、全文件范围和开头至多 16 字节的 HEX。到高级页调整偏移和长度，检查样本按当前选区更新。读取期间发送按钮等待，读取失败时原位提示并保留选区。临时清空传输速率等高级参数仍应保留选区预览。确认发送后 Host 才接纳操作，并继续复核写入授权。拖到字段外、同时拖入多个文件、切换窗口、重载或换代后使用旧票据，均不应将该文件带入预览。复用物理串口对端核对确认后的实际字节。用 `pnpm test:ui e2e/browser/transfer-progress.spec.ts --workers=1` 验证落点、代次和确认，桌面 Rust 单测核对票据归属、一次性、过期及多文件限制。三平台操作系统的实际拖放与配对浏览器文件交接结果见下方。独立物理串口对端及正式发行继续验收。

原生预检在临时 Host profile 运行。Linux 的 GTK 文件源提供文件 URI，Windows 的 WinForms 源提供系统文件拖放数据，macOS 的 AppKit 源提供逐项文件 URL。各平台用真实系统指针先拖到字段外，再向字段拖入两个文件，检查预览为空。拖入单文件后核对文件名和选区 `FE 23`，确认前 Raw 无 TX，确认后 Virtual Echo 仅回显选中的 2 字节。将另一个文件拖到命令正文，应用前保留原稿，保存并重开后核对 `09 FF 00 41`，命令槽全程零 TX。每个作业在 `artifacts/e2e/fresh` 保存以 `x11`、`windows` 或 `macos` 为前缀的收据和两张截图，并核对候选提交。定向预检在 X11 以 2 倍缩放运行并核对实际设备像素比。 [原生工作流](../../.github/workflows/native-e2e.yml)

候选 `955b08fb21b0820922a067abd741cf966c019746` 通过完整四目标 CI，至 `main@8e7ed1a192b4f350bb7085a78da32c69e4093d83` 只有文档差异。四份 `file-drop-receipt.json` 对应相同候选与实际原生窗口。原生场景拒绝字段外和多文件落点，确认前保持零 TX。确认后 Virtual Echo 仅回显偏移 1、长度 2 的 `FE 23`，有效区间为 `[0, 2)`。命令槽保存并重开为 `09 FF 00 41`，全程零 TX。 [四目标 CI](https://github.com/YanChao001/serial-workbench/actions/runs/47512698986) · [Windows x64](https://github.com/YanChao001/serial-workbench/actions/runs/47512698986/artifacts/15931033994) · [Ubuntu X11 x64](https://github.com/YanChao001/serial-workbench/actions/runs/47512698986/artifacts/15931328204) · [macOS ARM64](https://github.com/YanChao001/serial-workbench/actions/runs/47512698986/artifacts/15930974212) · [macOS Intel](https://github.com/YanChao001/serial-workbench/actions/runs/47512698986/artifacts/15930834763)

Windows CI 同轮通过真实配对浏览器文件交接步骤，校验收据存在。主线本机 14 项无头 Chromium 及 1 项真实配对 Chromium 复验通过。实际 Host 依次执行 begin、append、seal 和单次 submit，核对请求信封、偏移 1、长度 2 和 2 字节接纳回执，独立 Raw 读端收到 `FE 23`。撤权后归还交接配额，命令槽保存并重开为 `09 FF 00 41`。本机文件 `.cache/io18/8e7ed1a1-20261205-212813/paired-transfer/browser-transfer-receipt.json` 的 SHA-256 为 `e084d8031db7e2b0a6faaf997e7175b93b72c674cfe06ac38465bba3ae252f74`。 [交付 PR #98](https://github.com/YanChao001/serial-workbench/pull/98) · [真实配对测试](../../crates/host/tests/browser_pairing/file_handoff.rs) · [验收登记 PR #220](https://github.com/YanChao001/serial-workbench/pull/220)

### 浏览器交接草稿

[交接测试](../../src/lib/browser-file-transfer.test.ts)模拟接纳回执丢失。同目标同类型的并发上传不能覆盖原请求，上传失败后可重试。只有请求号、执行 Host、动作和完整目标一致的操作回执才能确认成功。切到新会话代次时，[传输表单](../../src/features/workbench/transfer-options.test.tsx)清空临时选源与未保存的速率，重新选源后按新参数核权。旧等待结束不能在新会话显示取消入口。

配对浏览器打开与桌面共用的文件传输工具。只读配对显示当前权限和禁用原因。有操作权限时可选择一个文件或将它拖到源文件字段。字段显示可读取的完整文件名和大小，范围以原始字节计。样本区用等宽字显示所选范围开头的少量十六进制字节及实际偏移，窄窗在样本区内换行。选择或拖放只在浏览器更新预览。确认后显示交接进度与取消入口。提交接纳期间保留同一请求号，连接恢复后按原请求查回执。Host 接纳后显示设备写入进度和停止入口，等待停止结果后才显示实际终态。切换会话、换源或关页后，迟到结果归原请求。已接纳的任务可从任务列表按原操作继续查看。只在当前标签页保留待查请求，按 Host 及实例代次、配对身份、目标会话及代次、提交类型（裸传或命令序列）隔离。回执不明时先丢弃可能仍在的交接文件，再按原请求号查回执。没有接纳记录时恢复选取或确认入口。浏览器端保持共享文件字段、控件尺寸、表单边距和按钮层级。全文件名可键盘读取，字节预览限制为选区开头 16 字节。 常规页将大小放在源文件标签旁，偏移和长度并排，选区预览紧跟两个输入。速率与分块参数一起放进高级页，让矮窗同时能看到文件名、范围、预览和确认操作。

```text
宽窗                           窄窗
源文件 [firmware.bin][浏览]   源文件
范围   [起始][长度]           [firmware.bin][浏览]
选区字节数 / 选区开头         范围 [起始][长度]
高级 [速率与分块参数]         选区字节数 / 选区开头
                [确认发送]    高级 [速率与分块参数]
交接进度 [取消] 或停止发送                 [确认发送]
                               交接进度 [取消]
                               写入进度 [停止发送]
```

交接软测以真实配对连接和 Virtual Echo 比较范围对应的原始字节，分别触发接纳前关页、撤销、断开重连，以及接纳后停止和回执重查。检查第二个连接无法复用临时引用，失败和重启回收磁盘，用户确认前设备保持静默。

Host 分块交接运行 `cargo test --locked -p serial-workbench-host --lib --test browser_pairing browser_file -- --test-threads=1`，核对磁盘上的封存字节、SHA-256、错序、写失败、闲置回收、连接隔离、撤权后重新授权与撤销配对。封存 `00 FF 24 7B` 后选择偏移 1、长度 2，使用 Virtual Echo 的独立 Raw 读端核对恰好收到 `FF 24`。发起连接取得接纳回执后断开，从同一配对身份的另一个连接以原请求号查询同一操作。修改选区后复用请求号应拒绝，另起请求也无法再使用已转移或已丢弃的封存文件。完整配对回归另外覆盖只读权限、连接来源与通道边界。需要真实配对 Chromium 时，按[文件交接专项](./lan.md#真实配对工作台专项)准备前端、设置输出变量和收集收据。测试由隔离 Host 服务 `dist-web`，经真实配对进入 Virtual Echo，在 420×610 和 1240×820 检查文件选取、拖放命中、长文件名、完整选区预览及硬盘文件交接前的静默。确认后核对同一调用信封、2 B 写入回执和独立 Raw 读端的 `FE 23`，保存宽窄截图和脱敏回执。独立物理串口对端与正式发行继续专项验收。

### 命令槽文件导入

浏览器与桌面共用正文标题、载入按钮及预览。宽窗在正文标题右侧放载入按钮，窄窗在各自容器内换行。预览展示完整文件名、字节数和开头的 HEX。已有正文时给出替换提示，取消将焦点还给载入按钮，确认将焦点移到正文。保存按钮沿用编辑器固定操作栏。

```text
宽窗                                      窄窗
命令正文  拖入一个文件          [载入文件]   命令正文           [载入文件]
[正文编辑区，文件只接受此区拖放]             拖入一个文件
文件名  字节数  HEX     [取消] [替换正文]    [正文编辑区]
                                    [预览文件名、字节数和 HEX]
                                           [取消] [替换正文]
```

浏览器只读取用户选择的单个非空文件，读取前检查正文预算。选取和预览在当前标签内完成。显式应用只写入本地命令草稿，保存时使用现有工作区修订合同提交正文。取消、关闭编辑器、切换命令或 Host 换代后，迟到的文件结果不能修改当前草稿。桌面仍通过当前窗口持有的票据读取并校验 Host 文件。

预定义命令槽从所选分组的命令编辑页接收单个文件。正文区使用同高的文件入口，可用键盘选择。把文件的原始字节填入 HEX 草稿，保留名称、备注、选定编码和命令行尾，并明确标出待保存状态。已有正文先提示替换，取消时保留原稿及焦点。正文预算按现有命令库序列化上限计算。空文件、超出预算和读取错误提示原因，原草稿可继续编辑。Host 换代后旧票据和迟到读取无法应用。保存沿用命令库的修订号和真实回执。之后可从命令库载入发送稿并走独立确认。

用中文窄窗和英文宽窗键盘完成文件选择、确认和取消。核对有效落点、多个文件、长文件名、任意二进制、空文件和边界尺寸。命令槽运行 `pnpm test:ui e2e/browser/command-library.spec.ts e2e/browser/transfer-progress.spec.ts --workers=1`。核对拖放落点和代次、键盘浏览、取消后焦点、HEX 替换和撤销、准确的最大长度、空文件与越界、关闭后忽略迟到读取、保存后再次打开还原相同 HEX。真实配对复用 `SWB_TEST_BROWSER_TRANSFER_OUTPUT` 场景，在浏览器新建命令分组，核对单文件落点、多文件拒绝以及 0、21,845、21,846 字节的边界。确认替换后保留备注，将 `09 FF 00 41` 随修订保存并重开确认。命令槽选取和应用期间无文件发送交接请求。真实系统拖放、独立设备及正式发行分别留存证据。
