# 固件诊断与烧录验收

[专项验收目录](../acceptance.md) · [测试环境](../testing.md) · [需求账本](../feature-status.json)

[离线固件解码](#离线固件解码diag-07) · [Windows esptool 单固件烧录](#windows-esptool-单固件烧录xfer-07) · [macOS esptool](#macos-esptool-独立签名扩展auto-18xfer-07) · [整片读回](#macos-esptool-默认-stub-写入与整片读回) · [Linux esptool 签名参考包](#linux-esptool-签名参考包auto-18xfer-07) · [Windows AVRDUDE 串口单固件烧录](#windows-avrdude-串口单固件烧录xfer-07) · [Linux AVRDUDE 签名参考包](#linux-avrdude-签名参考包xfer-07)

[macOS 原生工作台烧录](#macos-原生工作台烧录auto-18xfer-07) · [Windows BOSSA 串口单固件烧录](#windows-bossa-串口单固件烧录xfer-07) · [Linux BOSSA 签名参考包](#linux-bossa-签名参考包auto-18xfer-07) · [Windows USB DFU 目标发现](#windows-usb-dfu-目标发现auto-18xfer-07) · [Linux USB DFU 烧录与独立读回](#linux-usb-dfu-烧录与独立读回auto-18xfer-07)

[Windows 工作台 OpenOCD](#windows-工作台-openocdauto-18xfer-07) · [Linux OpenOCD 探测与写入读回](#linux-openocd-探测与写入读回auto-18xfer-07) · [macOS 签名串口配方](#macos-签名串口配方auto-18xfer-07) · [工作台烧录配方发现与确认](#工作台烧录配方发现与确认auto-18xfer-07) · [五种烧录工具的离线市场整理](#五种烧录工具的离线市场整理auto-18xfer-07)

## 离线固件解码（DIAG-07）

用 `pnpm test:ui e2e/browser/firmware-symbols.spec.ts e2e/browser/esp-backtrace.spec.ts` 复验两个入口。长按 Enter 切到粘贴只切换一次，文本框内 Enter 正常换行。按住 Enter 解码时保留操作焦点，结果显示后不反复触发。窄窗核对长文件名、摘要、首个地址和文件行号。输入 256 个地址可滚至末行，添加第 257 个或摘要不符时清空原解码表。ESP 原始回溯保留。[#1512](https://github.com/YanChao001/serial-workbench/pull/1512)

打开「工作区菜单 → 故障定位 → 检查项 → 固件崩溃解码」，选择含符号的固件 ELF，再打开 UTF-8 文本文件或点「粘贴记录」输入文本，点击「核对并解码」。无需连接设备。记录第一项取自发生故障的构建所归档的**完整 ELF** 的 SHA-256，后续填 1–256 个十六进制链接地址，按空格或换行分隔。不要用当前候选文件的摘要替换原记录来消除不匹配。示例记录如下。

```text
96f195b0cb3d0ac9200d054246571787d4ccd2f6e21ce86647904dbfb798bda5
0x1014 0x1040 0x1054 0x1014
```

- 用同一记录分别导入文件和粘贴，逐行对照结果。编辑文本或切换输入时终止旧解码并清除结果。选择「使用记录文件」可重新核对之前选中的文件。切回粘贴时保留草稿。空白文本不能提交，超过 16 KiB 的 UTF-8 文本应报错，不能截断后继续解码。
- 粘贴后切到「概览」，等选择菜单关闭再按 Esc。关闭确认应列出「固件崩溃解码」。取消关闭后切回解码，核对草稿仍在，重新选择 ELF 后可再次解码。选择「放弃并继续」才关闭窗口。文本仅保留在当前诊断窗口内。
- 支持有节表的小端 ELF32 可执行文件（≤64 MiB）和文本记录（≤16 KiB）。直接查链接地址，不校正运行时重定位或返回地址。仅在已知函数范围内显示偏移，行表缺失或不支持时保留可核对的函数。解码器 v3 对压缩、重复或空行表提示无法读取，不解压或猜测行号。使用原摘要打开变更后的镜像仍须拒绝映射。节数据越过文件边界时整份镜像无效。数据留在本地。
- [自有 RISC-V 样本](../../scripts/fixtures/symbol-demo.c)使用 Clang/LLD 22.1.8 生成。[固定镜像](../../scripts/fixtures/symbol-demo.base64)按 Base64 解码即可使用。以下命令在仓库根目录复核，重新编译可能改变摘要。

```sh
node -e "const fs=require('node:fs');fs.writeFileSync('symbol-demo.elf',Buffer.from(fs.readFileSync('scripts/fixtures/symbol-demo.base64','utf8'),'base64'),{flag:'wx'})"
llvm-nm -n -S symbol-demo.elf
llvm-symbolizer --obj=symbol-demo.elf 0x1014 0x1040 0x1054
node --test scripts/firmware-symbols.test.mjs
pnpm test:ui e2e/browser/firmware-symbols.spec.ts
```

- 样本编译参数为 `clang --target=riscv32-none-elf -march=rv32i -mabi=ilp32 -g -gdwarf-4 '-fdebug-compilation-dir=.' -ffreestanding -nostdlib -O0 '-Wl,-e,sample,--image-base=0,-Ttext=0x1000,-N' -o rebuilt.elf scripts/fixtures/symbol-demo.c`。
- 核对第 1 行结果为 `increment +0x14`、源文件第 2 行，第 2 行结果为 `sample +0x14`、源文件第 6 行。函数结束地址 `0x1054` 显示未知，重复地址保留原序。替换同名不同内容的文件后旧结果消失，摘要不符时不显示任何映射。
- [DWARF 5 样本](../../scripts/fixtures/symbol-demo-v5.base64)沿用上方命令，将 `-gdwarf-4` 改为 `-gdwarf-5`。固定镜像 SHA-256 为 `69338506a147a0b739501b6c64570954719651277fa5d3f52e2c8a643af99015`。按相同地址核对行号，使用旧摘要必须拒绝解码。
- 解析 [DWARF 5 行表](https://dwarfstd.org/doc/DWARF5.pdf)时支持 32 位无分段地址、内联路径及 `.debug_line_str`、`.debug_str` 的直接偏移。引用缺失、越界或表单不支持时不显示源行。仅查镜像内数据，不读取本机源码。
- 运行 `node --test scripts/firmware-symbols.test.mjs scripts/esp-backtrace.test.mjs`，核对 [SDK 入口](../../packages/plugin-sdk/README.md#离线固件符号)在 Node 插件打包后仍能解码非零偏移的 Buffer 切片。调用后立即复用输入缓冲区，摘要与映射应来自同一快照。
- 先运行 `pnpm build`，再运行 `node e2e/firmware-symbols-desktop.mjs`。无头 Chromium 只加载桌面面板引用的构建版 Worker。两版样本各用正确与错误摘要，逐项比对 SDK 返回的行号、重复项、未知地址与错版结果。独立 Node 回执见下节，原生 WebView 与实际设备样本另验。

### ESP 回溯转换（DIAG-07）

[ESP Backtrace](../../packages/plugin-sdk/examples/reference-esp-backtrace/) 是按需安装的参考插件。包来源经核验、已授权执行并激活后，在「插件 → ESP Backtrace」填写原始构建归档的完整 ELF SHA-256，粘贴设备输出中一条完整的 `Backtrace:` 行。点击「转换栈帧」会把这两项交给当前 Host 上的插件。不要粘贴整份日志或把缩略摘要补零。

[ESP-IDF 回溯格式](https://docs.espressif.com/projects/esp-idf/en/stable/esp32/api-guides/fatal-errors.html)按每帧 PC、SP 成对排列。适配器接收 1–256 组 32 位十六进制地址，保留原始顺序和重复帧。核对 PC 和 SP 后，直接在同一页选择原始构建的 ELF，点击「核对并解码」。本地解码器只使用摘要和 PC，不会将 ELF 发送给插件。若要留档，点「保存崩溃记录」，以后可在「故障定位 → 固件崩溃解码」重新打开同版 ELF 和 `esp-backtrace.txt`。导出仅包含摘要与 PC。

更换 ELF 时应清除旧映射，原始回溯表保留。同名错版文件必须提示摘要不符，重新选择正确文件后可再次解码。修改原始摘要或回溯行会移除两张表，并终止仍在进行的本地解码。

对上方 RISC-V 样本使用模拟行 `Backtrace: 0x00001014:0x3ffb5030 0x00001040:0x3ffb5050`，预期映射到第 2、6 行。运行 `node --test scripts/esp-backtrace.test.mjs scripts/firmware-symbols.test.mjs` 复查实际 SDK 注册与转换，再用 `pnpm test:ui e2e/browser/esp-backtrace.spec.ts e2e/browser/firmware-symbols.spec.ts` 核对中英文面板、同页解码、手动导出与错版拒绝。浏览器用例用实际插件生成回执，由模拟 Host 返回，选取 ELF 和解码不应新增 Host 动作。另验签名安装、真机原始串口记录与对应的 ESP ELF，暂不推断多核日志的任务分组或重定位。

**独立 Node 与桌面解码。** 准备与目标平台一致的固定 Node 运行时，将 `SWB_NODE_RUNTIME_TEST_ROOT` 指向其资源根目录。将 `SWB_TEST_ESP_RECEIPT` 设为已有目录下的新 JSON 文件路径，在同一环境依次执行以下命令。Host 用隔离配置与虚拟设备入口安装未签名的本地样本，核对默认禁用、执行确认、启用及每次操作的包摘要。缺少 SP 的记录应返回无效。

```sh
pnpm exec tsc -p packages/plugin-sdk/tsconfig.fixture.json
pnpm build
cargo test --locked -p serial-workbench-host --test client_parity node_plugins::esp_backtrace::native_node_dynamic_esp_backtrace -- --ignored --exact --nocapture
node e2e/firmware-symbols-desktop.mjs
```

测试只向插件提交构建摘要和模拟回溯行。桌面脚本核对两份回执中四对 PC、SP 的顺序，再将摘要与 PC 交给构建版 Worker。同版样本依次定位第 2 行、第 6 行、未知地址和第 2 行，交叉配对应拒绝。未设置回执路径时两个测试独立运行。完整里程碑 CI 在四个目标的 `native_node_dynamic_` 组生成回执并立即运行桌面交叉配对，缺少回执即失败。核对 `node-runtime-<目标>` 产物中 `esp-backtrace/receipt.json` 与 `desktop.log`，两版样本均应输出 `ESP receipt matched SDK`。定向复验选 `runtime_preflight_suite=firmware-symbols`、目标 `all`。核对每个 `runtime-preflight-<目标>` 的 `firmware-symbols/source.txt` 指向同一提交及对应平台，`host.log` 通过后将 `receipt.json` 交给桌面 Worker，`desktop.log` 应有上述两条匹配结果。`sdk.log` 和 `browser.log` 另验插件、错版拒绝及行表不可读时的函数偏移。默认运行时预检只覆盖 Host 动作。

**软件验收通过。** [四目标专项](https://github.com/YanChao001/serial-workbench/actions/runs/49979458877)使用提交 `35ed7317`。Windows x64、Ubuntu x64、macOS Intel 与 Apple Silicon 各通过 14 项 SDK 与解码测试、1 项隔离 Host 测试及 5 项浏览器测试。每个目标的构建版 Worker 均通过两组同版定位与错版拒绝检查，四份 `receipt.json` 的 SHA-256 均为 `70bda752ae979c937e8c2c224068d0d546f781e0146273da303998cc3f9f6eba`。本次使用无头 Chromium 和模拟回溯，未覆盖签名安装、原生 WebView 或真机。

## 烧录运行与取消（AUTO-18／XFER-07）

[#1507](https://github.com/YanChao001/serial-workbench/pull/1507) 用 `pnpm test src/features/workbench/use-firmware-task.test.tsx` 和 `pnpm test:ui e2e/browser/firmware.spec.ts e2e/browser/usb-dfu.spec.ts e2e/browser/openocd.spec.ts` 核对状态归属。模拟串口任务达到 50% 后暂时查不到记录，隐藏旧百分比和进度条，继续查询原请求。恢复查询只更新状态，不重新发起烧录。终态必须匹配请求、动作、主机、目标、操作编号及不倒退的版本。

关闭再打开传输窗口后仍显示原串口、会话、代次和文件。长按 Enter 移焦不取消。取消回复丢失时，常规进度更新不会清除未确认提示。操作者可重试，已请求取消时禁止再次提交。取消和状态查询先后返回时以已核对的终态为准，保留工具退出未确认与设备仍被占用的区别。

## 烧录二次确认（XFER-07）

[#1845](https://github.com/YanChao001/serial-workbench/pull/1845) [核对位置](../../e2e/browser/firmware-receipt.fixture.ts)。在 USB DFU 和 OpenOCD 的 420 像素宽窗口滚到表单末尾，从起始地址按 Tab 到「确认烧录」。传输页签、当前烧录接口和焦点仍可见。串口配方另验中英文与横向标签溢出，切换接口或任务开始、结束时回到正文顶部核对目标、进度或回执。

[#1843](https://github.com/YanChao001/serial-workbench/pull/1843) [三种烧录入口共用的地址复验](../../e2e/browser/firmware-receipt.fixture.ts)使用 Chromium 输入法候选。串口偏移从 `0x1000` 补一位 `0`，确认前仍显示 `[0x1000, 0x3000)`，确认后才更新成 `[0x10000, 0x12000)`。USB DFU 和 OpenOCD 另验从无效地址变为有效地址。按住核对按钮再确认或取消选词，焦点留在输入框，不弹出复核框。明确核对后才可开始，受控对端按预期范围收到请求。系统输入法和实机另验。

[#1784](https://github.com/YanChao001/serial-workbench/pull/1784) 串口、USB DFU 和 OpenOCD 都默认收起摘要，展开「核对文件」可查看宿主登记的完整固件 SHA-256。受控串口取消确认后重选同名、同大小的另一镜像，核对新摘要、默认焦点和提交的文件引用。[组件测试](../../src/features/workbench/firmware-review.test.tsx)在确认中分别改变文件引用和摘要，旧确认失效。停止等待后，旧查询不得改写新选择。

[#1764](https://github.com/YanChao001/serial-workbench/pull/1764) [串口配方](../../e2e/browser/firmware.spec.ts)在按住核对按钮时把写入偏移从 `0x1000` 改为 `0x2000`，松手不进入确认框。与 [USB DFU](../../e2e/browser/usb-dfu.spec.ts)、[OpenOCD](../../e2e/browser/openocd.spec.ts) 共用[多行地址复验](../../e2e/browser/firmware-receipt.fixture.ts)。直接插入可能产生空格，粘贴和拖放则清空错误输入。三条路径均禁用核对并关联错误说明。保留文件，输入有效地址后按新范围重新核对。换配方丢弃旧文件选择，刷新 USB 或探针后旧扫描、读芯片结果不能恢复确认。均使用受控页面。

[#1506](https://github.com/YanChao001/serial-workbench/pull/1506) 串口、USB DFU、OpenOCD 共用确认窗口。目标与影响放在标题下，工具、固件、文件大小和擦除范围分行。地址区间左闭右开，擦除字节按终点减起点显示。核对 BOSSA 模拟样例的 4 字节固件和 524288 字节擦除范围，避免把固件大小当作擦除量。串口额外显示会话和代次，USB 和调试探针保留路径、芯片及重号提示。

运行 `pnpm test src/features/workbench/firmware-review.test.tsx` 和 `pnpm test:ui e2e/browser/firmware.spec.ts e2e/browser/usb-dfu.spec.ts e2e/browser/openocd.spec.ts`。默认聚焦取消，Esc 退回发起按钮。按键重复和组字不能直接提交，范围改变后旧确认失效，恢复原值也要重新打开。受控回归核对取消零启动及显式提交参数。原生桌面脚本的文件名和字节数核对随平台专项复跑。

## Windows esptool 单固件烧录（XFER-07）

Windows 代码候选 `7c4adbecc11b202e4bb66263b31f3df06b11a912` 通过 4 项 esptool 定向测试、3 项独占端口交还回归、1 项本机 IPC 回归及 1,154 项生成契约测试。官方程序在 Host 管理的 Windows Job 内完成版本与帮助探测。模拟工具按实际进程输出和退出状态验证写入进度、校验、失败及取消。0.1.0 参考签名包的归档 SHA-256 为 `a0a6469470d211d06e399d89bb951a8732ea2fbc754921e8587e17b2f893f9a6`。本机收据和检查摘要见 `.cache/esptool/candidate-receipt.json`。工作台入口、真板及公开市场发行待验。 [交付 PR #144](https://github.com/YanChao001/serial-workbench/pull/144)

从官方发行取得 Windows x64 ZIP，核对 SHA-256 为 `c97911246149141eab535b3a6dd5367cd3c16ba17098bce27ac6af780708c9e9`。其中 `esptool.exe` 的 SHA-256 为 `a98579b64ff42147e43dabfdcdc17fe9ae697d78af0eed129cf8bc016ac31916`。测试归档从同一 ZIP 组装并纳入其 `GPL-2.0-or-later` 许可证。当前签名配方见后文。 [Espressif 官方归档](https://github.com/espressif/esptool/releases/expanded_assets/v5.7.0) · [参考包清单](../../packages/plugin-sdk/examples/reference-esptool/manifest.json)

设置 `SWB_ESPTOOL_OFFICIAL_ZIP` 为该 ZIP 的绝对路径。使用本轮的验收签名密钥，从根目录执行以下命令。

```text
pnpm exec esbuild packages/plugin-sdk/examples/reference-esptool/main.ts --bundle --platform=node --format=esm --target=node26 --outfile=.cache/esptool/main.mjs
cargo run --locked -p serial-workbench-host --example sign_reference_esptool -- .cache/esptool/main.mjs <32字节种子文件> <新归档路径> acceptance-esptool test-key
```

设置 `SWB_ESPTOOL_ACCEPTANCE_EXE` 为官方 ZIP 中解出的 `esptool.exe` 的绝对路径。运行 `cargo test --locked -p serial-workbench-host --lib legacy_esptool::tests -- --include-ignored --test-threads=1`，核对 Job 内官方离线版本和帮助、固定参数、有界输出、擦除范围校验、进度递增和模拟退出结果。运行 `cargo test --locked -p serial-workbench-host --lib tool_handoff -- --test-threads=1` 及 `cargo test --locked -p serial-workbench-host --features firmware-e2e --test tool_handoff -- --test-threads=1`，复验授权、取消、独占句柄、身份核对与重开。

用 `SWB_SIGNED_LEGACY_ESPTOOL_ARCHIVE` 和 `SWB_SIGNED_LEGACY_ESPTOOL_RECEIPT` 指定原始 0.1.0 签名包及公开来源收据。运行 `cargo test --locked -p serial-workbench-host --lib official_legacy_esptool_package -- --ignored --test-threads=1`，核对原包没有配方时仍可验签、安装、确认信任及登记固件，验证共享执行器启动实际官方版本探针并生成原字段的回执。用原签名 0.2.0 配方复验[通用入口](#windows-签名串口配方auto-18xfer-07)。

从 `249ea337` 接续的共享执行器在 Windows x64 通过原签名 0.1.0 和 0.2.0 包的安装及官方探针。旧回执用原字段进行 JSON 往返。模拟子进程核对完整行与 EOF 尾行、进度、写后校验、非零退出和取消。另通过五项交接回归及一项走本机 IPC 的隔离 COM 集成测试，确认输入拒绝后原会话可用，以及成功交接后设备重新可写。同一执行器也通过原签名 AVRDUDE 内存干跑和 BOSSA 在端口不存在时的失败回归。Linux x64、macOS Apple Silicon 和 Intel 的 Host 与测试目标通过交叉编译检查。日志和签名收据在 `.cache/esptool-shared-runner/`。板卡烧录和正式发行继续验收。

旧任务重启专项使用相同的原始包和来源收据。以 `cargo test --locked -p serial-workbench-host --features firmware-e2e --test tool_handoff windows_legacy_esptool_receipt_survives_host_restart -- --ignored --exact --test-threads=1` 运行 Windows 集成测试。跨版本对照可将 `SWB_WINDOWS_LEGACY_ESPTOOL_HOST` 指向用基线源码和相同夹具功能构建的 Host。首次启动使用基线进程，第二次使用当前构建。夹具先证明所用 COM 未映射到实际设备，在隔离配置提交旧请求并等待官方进程失败结算。原会话交还后再次发送。重启后原客户端分别按操作 ID 和原请求读取完整旧回执，同一操作员身份下未登记固件的另一客户端应收到拒绝。 [原生 IPC 用例](../../crates/host/tests/tool_handoff.rs)

Windows x64 用 `249ea337de82ac6feb8dea2f9e056f60574b7671` 的独立构建生成真实旧回执，同一配置重启到 `97ebf1235729dbc2d209b224048c77e626703703`。官方进程在未映射的 COM 上返回非零退出，回执保持实际已启动、未经写入验证及原格式字段。原会话代次递增且可继续发送。重启后保持 Host 和操作员身份，按操作 ID 与原请求读到完整一致的回执。同一操作员身份的另一客户端因未登记固件收到 `PERMISSION_DENIED`。同一候选的独立 SDK `0.3` 签名工具也使用 `esptool` ID，仍按配方在探测前拒绝 `Q`，随后写入并校验以冒号开头的普通二进制。五项无头界面回归覆盖旧、新提示与确认流程。两份程序和原版签名包摘要、本机日志见 `.cache/esptool-receipt-format/windows-receipt.json`。 [交付 PR #367](https://github.com/YanChao001/serial-workbench/pull/367)

实机在已安排的隔离 Windows 环境验证。按实际板卡与构建产物核对完整擦除区间和偏移，登记固件的固定文件引用。在当前本机控制会话以独立操作提交 `session.toolHandoff`，由 `recipe` 字段选择已启用的 esptool 签名配方。记录板卡型号、设备身份、固件摘要、擦除区间、操作 ID、进度、进程退出码、写后校验以及新会话代次。分别复验用户取消、写入期间断连和设备身份不匹配。结束后用已知启动证据确认运行状态。校验缺失、进程未退出或重开失败时，按同一操作回执记录实际证据。

接续的通用工具验收按 [AUTO-18 架构](../architecture.md#通用受控工具交接)执行。记录同一版 Host 和桌面的程序摘要、两个签名包各自的来源和版本、设备要求及实际授权。依次验证按目录发现、显式确认、进度、取消、失败、交还、同源升级、撤权与卸载。当前首版收据继续证明其已覆盖的软件范围。通用契约、另一配方和真板另外记账。

## esptool 兼容边界（AUTO-18／XFER-07）

候选 `a784646ad311b8f2c148f9f710a38f2bae12e285` 把旧 Windows 请求转换与原格式回执移到兼容模块。Windows x64 通过映像和 SDK 版本三项检查、旧输出与官方离线探测四项检查。原签名 0.1.0 包及带配方的签名 0.2.0 包分别验签安装，均运行实际 esptool 5.7.0 版本探针。0.1.0 包继续使用原固定参数和原回执字段。 [验收汇总](https://github.com/YanChao001/serial-workbench/pull/370)

用 `249ea337` 的 Host 生成旧回执后由候选读回，按操作和原请求取得相同回执，另一控制客户端依然因缺少文件授权被拒绝。候选同版本重启首次在测试的 20 秒等待内未附着 Host，原命令与输入单独复跑通过。通用签名配方也验证了在交接前拒绝未许可输入，以及暂存补齐后的回执报告原始固件字节数。Windows 本机日志在 `.cache/esptool-compatibility-boundary/windows-a784646a/` 保留首次结果和复跑结果。

同候选在 Ubuntu x64 以 tty0tty 对接 ESP32 仿真 UART。旧 SDK `0.2` 归档通过固定官方 Linux 映像启动，使用 ROM 配方。新版 SDK `0.3` 归档使用签名声明的具名启动及默认配方。原始 UART 应答显示两条路径分别完成 ROM 写入和下载程序握手及写入。逐字节核对两份 4 MiB Flash，确认各写入 4,099 字节、两个擦除扇区的余量与范围外原值。两条路径交还串口后，独立对端均收到 Host 发出的数据。通用具名和封存启动以及 AVRDUDE、BOSSA 的交还回归同步通过。 [Linux 原始工件](https://github.com/YanChao001/serial-workbench/actions/runs/48942839017/artifacts/16603311876)

同候选在 Apple Silicon 和 Intel macOS 分别通过 3 项通用签名串口原生 PTY 测试和 17 项单元测试。核对了 8 字节写入回读、原会话新代次交还、取消回收和进程身份验证。强制结束 Host 后，原端点保持隔离，独立端点收到 3 字节。本组证据使用 `example.tool-handoff` 通用夹具，覆盖共用准备与交接。实体 ESP32 板卡及各平台正式市场扩展另行验收。 [Apple Silicon 工件](https://github.com/YanChao001/serial-workbench/actions/runs/48942839826/artifacts/16603164186) · [Intel 工件](https://github.com/YanChao001/serial-workbench/actions/runs/48942840192/artifacts/16603910983)

## macOS esptool 独立签名扩展（AUTO-18／XFER-07）

候选 `ec47926aee337188179c3b5685459bd4f3138b09` 将 esptool 5.7.0、固定 CPython 和烧录需要的资源置于扩展制品。旧候选的原版 Mach-O 与对应源码证明用于对照。通用 Host 的产品代码沿用原有执行入口。 [构建取舍](../architecture.md#macos-esptool-扩展构建)

Windows 使用隔离 CPython 3.13.14 从同一固定输入得到两份逐字节一致的 19,481,418 字节载荷，SHA-256 为 `9f6f83ba39e2d3cdada406d3b9a906759529074ddbfe36c6b43e440570a7b2c7`。真实 esptool 报告 5.7.0，上游 ESP32 loader 读取 6,436 字节 stub。另核对 Host 使用的相对 `firmware.bin`、私有暂存清理、被篡改来源及标准库拒绝。五项入口测试、28 项工作流测试及两个 Darwin 目标的 Rust 交叉 Clippy 通过。载荷收据见 `.cache/esptool-payload-smoke-altntwcj/`。

原生专项在 [手动 CI](../../.github/workflows/ci.yml) 启用 `runtime_preflight`，选择 `macos-esptool-extension` 和一个对应的 Darwin 目标。脚本编译及签署当前架构的薄 Mach-O，测试签包留在隔离运行器。结果归档记录代码提交、固定来源、映像和包摘要、签名诊断及真 Host 用例日志。用例验证工具和配方拒绝 Intel HEX，继而在隔离 PTY 观察实际 ROM 同步帧，等待取消和原会话的新代次，复验串口发送。完整写入、独立读回、工作台文件选择和最低支持系统另行验收。

首轮两架构卡在 OpenSSL 的完整软件安装目标。并行安装重复编译相同应用目标，竞争临时依赖文件，Python 构建和两项原生断言均未执行。候选 `ecc77d04ac1598b81fd61ec79e9ca9a8d70bbbda` 只构建所需静态库，再串行安装开发文件。 [Apple Silicon 首轮归档](https://github.com/YanChao001/serial-workbench/actions/runs/48968505952/artifacts/16613699471) · [Intel 首轮归档](https://github.com/YanChao001/serial-workbench/actions/runs/48968512575/artifacts/16614082735) · [Apple Silicon 复验](https://github.com/YanChao001/serial-workbench/actions/runs/48968979702) · [Intel 复验](https://github.com/YanChao001/serial-workbench/actions/runs/48968980446)

第二轮两架构完成 OpenSSL 和静态 CPython 构建。打包阶段因精简运行时缺少 lzma 而无法打开 xz 归档。候选 `b65ba1f8076029515059eac1c3e371bf9df1a8a2` 改用同版本官方 gzip 源包，解压后的完整 tar 逐字节一致，重新生成的载荷摘要也与本机前一轮一致。Windows 另用两份官方原版 Mach-O 验证签名器的架构选择、包内路径、原始映像字节、拒绝 Intel HEX 的配方和签名回执摘要。该控制样本只验证包结构，实际执行由新制品的原生作业取证。 [第二轮 Apple Silicon 归档](https://github.com/YanChao001/serial-workbench/actions/runs/48968979702/artifacts/16614911308) · [第二轮 Intel 归档](https://github.com/YanChao001/serial-workbench/actions/runs/48968980446/artifacts/16614338328) · [官方 CPython 源包](https://www.python.org/downloads/release/python-31318/#files) · [Apple Silicon 复验](https://github.com/YanChao001/serial-workbench/actions/runs/48969586646) · [Intel 复验](https://github.com/YanChao001/serial-workbench/actions/runs/48969587891)

Apple Silicon 在 macOS 15.8.3、Xcode 16.4 构建并签署 35,833,072 字节的 ARM64 工具，映像最低版本字段为 14.0。固定 17 个来源和 ZIP 载荷摘要与已登记值一致。两项真实 Host 测试绑定同一签包与可执行文件。第一项在启动工具前拒绝 Intel HEX，原会话可收发。第二项观察到 46 字节的实际 ROM 同步帧，取消后确认操作未完成写入，原会话换代并恢复发包。 [Apple Silicon 原始证据](https://github.com/YanChao001/serial-workbench/actions/runs/48969586646/artifacts/16614749234)

Intel 在同版本 macOS 和 Xcode 构建 36,052,000 字节的 x86_64 工具，载荷与 Apple Silicon 逐字节一致。两项真实 Host 测试均通过，拒绝 Intel HEX 保留原会话，实际同步后取消能归还串口，并在原会话新代次复验发送。此次验收使用隔离 PTY，最低支持系统上的运行、完整写入与独立读回、原生工作台、实物及发行待验。 [Intel 原始证据](https://github.com/YanChao001/serial-workbench/actions/runs/48969587891/artifacts/16614929248)

### macOS esptool 默认 stub 写入与整片读回

`macos-esptool-extension` 原生专项沿用同一次运行生成的签名包。完成拒绝和取消后，以固定 Espressif QEMU 源码和对应架构的官方 ROM 准备隔离对端，核对 UART 寄存器。Host 通过私有 Unix socket 转发的原生 PTY 写入，QEMU 正常退出后保存整片 Flash 和原始 UART。验收检查默认 stub 握手、`0x10000` 起的 4,099 个固件字节、至 `0x12000` 的擦除余量及全部范围外字节。还核对操作收据和串口交还后原会话的新代次。 [固定 QEMU 发布](https://github.com/espressif/qemu/releases/tag/esp-develop-9.2.2-20261109) · [验收脚本](../../scripts/ci-macos-esptool-extension.sh)

候选 `2b6698cd71904d5faee02b28f3aaa1b0116fc03c` 的 Linux x64 原生回归通过 ROM 与默认 stub 写入和串口交还。两份独立 4 MiB 快照经逐字节校验，都只改动确认的两个扇区，整片 SHA-256 均为 `3a68071c879399d9c9bd091ca097046ffd6e471c175dfaa9ff1206750a931ce7`。默认 stub UART 出现一次握手，ROM 路径没有该握手。三目标 Rust 严格 Clippy、29 项工作流测试、Bash 语法和共享校验器的故障注入通过。 [Linux 原始归档](https://github.com/YanChao001/serial-workbench/actions/runs/48972446446/artifacts/16615862876)

Apple Silicon 首轮通过签名扩展的拒绝和取消交还，并完成 QEMU 链接。架构检查把文件路径解析为架构参数，运行停在 UART 检查与完整烧录前。修正候选 `1bac706c70e3abd8cef2685195d2009a504581af` 直接读取产物架构并核对当前目标。Linux 回归用到的测试和夹具源码一致。 [首轮原始归档](https://github.com/YanChao001/serial-workbench/actions/runs/48972463333/artifacts/16616218385) · [Apple Silicon 复验](https://github.com/YanChao001/serial-workbench/actions/runs/48973511946) · [Intel 复验](https://github.com/YanChao001/serial-workbench/actions/runs/48973525884)

Apple Silicon 在 macOS 15.8.3 通过 UART 寄存器检查与真实 Host 的默认 stub 写入。原始 QEMU UART 含一次 stub 握手，写后校验成功，随后由独立 QEMU 读回 4,194,304 字节。完整快照的 SHA-256 与 Linux 两份快照一致，确认固件、擦除余量和全部范围外内容。串口交还后原会话以新代次恢复发送。归档中的实际操作、签包与工具处于同一次运行。 [Apple Silicon 原始归档](https://github.com/YanChao001/serial-workbench/actions/runs/48973511946/artifacts/16616692537)

Intel 首轮通过两项原生交接检查，随后在准备 QEMU 时从源码构建 Homebrew 依赖，作业已取消。候选 `4ccb77efc44026b5079684545dbbe85f4b3028a3` 缩减验收夹具的依赖，保留无网卡场景所需的 QEMU 组件、同一 ROM、UART 补丁和 Host 测试。运行仍使用 CI 作业时限及 Host 操作时限。 [Intel 首轮部分归档](https://github.com/YanChao001/serial-workbench/actions/runs/48972457644/artifacts/16617226219) · [精简后 Apple Silicon 作业](https://github.com/YanChao001/serial-workbench/actions/runs/48975945068) · [精简后 Intel 作业](https://github.com/YanChao001/serial-workbench/actions/runs/48975954518)

精简依赖后的两架构作业均跳过 slirp 依赖探测，却仍编译了 `net/slirp.c`，因缺少 `libslirp.h` 退出。固定版本的 Espressif Meson 在关闭选项时仍会构造该依赖。候选 `1cb7b7f4b0157e7190cbd4616728460f3e176c32` 修正这一配置条件，并在编译前核对生成的 `config-host.h`。 [固定 Meson 源码](https://github.com/espressif/qemu/blob/7411393a2f61e6f0b05af00276d30780769e0839/meson.build#L1218-L1232) · [Apple Silicon 编译归档](https://github.com/YanChao001/serial-workbench/actions/runs/48975945068/artifacts/16617043515) · [Intel 编译归档](https://github.com/YanChao001/serial-workbench/actions/runs/48975954518/artifacts/16618330354) · [当前 Apple Silicon](https://github.com/YanChao001/serial-workbench/actions/runs/48977432199) · [当前 Intel](https://github.com/YanChao001/serial-workbench/actions/runs/48977469679)

最终候选 `1cb7b7f4b0157e7190cbd4616728460f3e176c32` 在 Apple Silicon 与 Intel macOS 均通过。两次原生构建确认 slirp 已禁用，UART 寄存器检查通过。每种架构在同一次运行中使用各自构建的同一份测试签名 esptool 5.7.0 归档，完成 Intel HEX 拒绝、实际同步后取消并交还串口、默认 stub 写入并交还串口。两个原始 UART 均有一次 stub 握手。对每份 4,194,304 字节的原始快照独立逐字节验证，固件、擦除余量和范围外字节一致，整片 SHA-256 与 Linux 回归相同。两次恢复后均在原会话的新代次实测发送。验收使用原生 PTY 与隔离 ESP32 仿真。原生工作台、最低支持 macOS、实体板及正式发行仍待验。 [Apple Silicon 最终归档](https://github.com/YanChao001/serial-workbench/actions/runs/48977432199/artifacts/16617864647) · [Intel 最终归档](https://github.com/YanChao001/serial-workbench/actions/runs/48977469679/artifacts/16618239585) · [交付 PR #377](https://github.com/YanChao001/serial-workbench/pull/377)

## Windows 签名串口配方（AUTO-18／XFER-07）

Windows 本地验证覆盖一项官方签名 esptool 离线探测、四项隔离交接、四项旧 esptool 检查、一项本机 IPC 和五项文件 API 回归。0.2.0 验收归档 SHA-256 为 `38735bf1e20a0d32a08bc53b712c9b4ea6067c0228d723533387815bf550e834`。 [交付 PR #170](https://github.com/YanChao001/serial-workbench/pull/170)

用当前参考清单和[官方 Windows ZIP](#windows-esptool-单固件烧录xfer-07) 生成新的本地签名包。签名例程的 JSON 标准输出保存为收据，包含归档摘要与本地测试来源公钥。模拟固件用于隔离进程和设备夹具。真板使用与板卡匹配的固件。

```sh
pnpm exec esbuild packages/plugin-sdk/examples/reference-esptool/main.ts --bundle --platform=node --format=esm --target=node26 --outfile=.cache/esptool/main.mjs
cargo run --locked -p serial-workbench-host --example sign_reference_esptool -- .cache/esptool/main.mjs <32字节测试种子> <新归档路径> acceptance-esptool test-key
cargo test --locked -p serial-workbench-host --lib tool_handoff -- --test-threads=1
cargo test --locked -p serial-workbench-host --features firmware-e2e --test tool_handoff -- --test-threads=1
cargo test --locked -p serial-workbench-host --lib official_package_recipe -- --include-ignored --test-threads=1
```

`official_package_recipe` 读取 `SWB_SIGNED_SERIAL_TOOL_ARCHIVE` 指定的归档与 `SWB_SIGNED_SERIAL_TOOL_RECEIPT` 指定的签名收据，核对 Host 验签、安装、执行信任、固件引用及 Windows Job 内的实际版本输出。模拟串口使用另一个签名包检查合法参数、未确认范围、其他控制客户端的引用、进度、零退出缺少校验、非零退出、取消与串口交还。桌面发现、安装升级与撤销联动、各工具的真板和正式发行按对应场景继续验收。

## Linux esptool 签名参考包（AUTO-18／XFER-07）

从官方发行取得 `esptool-v5.7.0-linux-amd64.tar.gz`，核对归档 SHA-256 `f35ac7ab299b1fcdcf2a583ef447705dcc2409c48ecf34178bb30587253b042b`。从中提取 `esptool-linux-amd64/esptool` 和同目录的 `LICENSE`，以 `SWB_ESPTOOL_OFFICIAL_LINUX_ELF` 和 `SWB_ESPTOOL_OFFICIAL_LINUX_LICENSE` 指定这两个文件，沿用 [esptool 签名命令](#windows-签名串口配方auto-18xfer-07)。只提供一种平台的输入时，签名包只声明对应目标。可同时指定官方 Windows ZIP 以组装双平台参考包。0.3.2 本地签发配方开始声明原始二进制输入的首字节限制。0.3.3 将该规则声明为 SDK `"0.2"`。0.3.4 声明 SDK `"0.3"`，其 Linux 资源采用具名启动。ROM 测试包使用独立包 ID 和 SDK `"0.2"`，由 Host 按已知官方映像身份兼容。 [官方归档](https://github.com/espressif/esptool/releases/expanded_assets/v5.7.0) · [参考包清单](../../packages/plugin-sdk/examples/reference-esptool/manifest.json)

配方输入声明的独立回归运行 `cargo test --locked -p serial-workbench-host --features firmware-e2e --test tool_handoff windows_signed_recipe_rejects_first_byte_before_handoff -- --exact --test-threads=1`。签名夹具拒绝指定首字节后，操作没有开始或产出结果，探测和写入标记均未出现，原模拟串口仍能写且保持独占。同一独立签名配方接受以 `:` 开头的原始输入，核对实际进程、固件摘要、回执及交还后的代次。浏览器验收分别核对 esptool 原始二进制提示及通用格式提示。

在 GitHub 的 `linux-tty0tty` 专项运行隔离检查。将含 Intel HEX 标记的文件以 `.bin` 文件名登记，核对拒绝终态后原会话代次可写。登记普通二进制后启动签名配方，等待独立对端收到官方工具的串口握手，再请求取消。核对接纳取消、工具退出、写入未验证，以及原会话 ID 和增加后的代次。对端再次接收工作台 Host 发出的字节。签名收据为 `esptool-signing.json`。实物写入、独立读回和公开签名分发分别验收。 [隔离验收脚本](../../scripts/ci-tty0tty.sh) · [用例](../../crates/host/tests/tool_handoff.rs)

候选 `ddaf804ba3b5434c5b217f41a6de2ff123858aef` 在 Ubuntu x64 核对了格式拒绝、官方握手、取消及交还。Host 在交接前结算格式错误，原代次继续写入。取消普通二进制时，原生 `tty0tty` 对端已收齐同步帧，Host 确认工具退出后保留会话 ID、增加一代。对端从新代次收到 3 字节。签名归档摘要为 `140bcf34a0e08d2f52ee556ae616b8e89f8eefd158b9a7f903d34e3276900893`，日志摘要为 `5d1034e107f11a4f3fc163f9a5c0adb7ed66af16a08719a717f1bcc43d518de6`。首轮记录了格式错误，测试在对照交接前终态时中止。修正预期后复验完成。 [复验收据](https://github.com/YanChao001/serial-workbench/actions/runs/48261168610/artifacts/16262708892) · [首轮日志](https://github.com/YanChao001/serial-workbench/actions/runs/48260320395) · [交付 PR #346](https://github.com/YanChao001/serial-workbench/pull/346)

同一专项使用已核对的官方 QEMU Linux x64 归档，将仿真的 ESP32 UART 直接接到 `tty0tty` 的对端。候选 `2e49e39e` 的默认配方已收到 ROM 同步、寄存器响应和下载程序执行确认，仿真 UART 没有返回下载程序启动握手，Host 到期后交还原串口。后续使用另一个签名测试包的 `--no-stub` 配方，通过 ROM 写入 4,099 字节。工具结算后通过进程管道停止 QEMU，以独立 Flash 文件核对写入字节、两个擦除扇区及范围外初始数据。默认配方的写入仍需实物或能完整运行其下载程序的仿真环境验证。 [默认配方的仿真诊断](https://github.com/YanChao001/serial-workbench/actions/runs/48264079785/artifacts/16263752821) · [Espressif QEMU 下载模式](https://github.com/espressif/esp-toolchain-docs/blob/main/qemu/esp32/README.md#using-esptoolpy-and-espefusepy-to-interact-with-qemu) · [仿真夹具](../../crates/host/tests/support/esp32_qemu.rs)

候选 `d100a30aee66d3115f818a9325a5b276f7074954` 在 Ubuntu x64 通过 ROM 模式写入及默认配方取消。Flash 读回验证 `[0x10000, 0x12000)` 中头 4,099 字节与输入一致，剩余字节为擦除值，整个范围以外保持初始字节。Host 记录写入已验证和 100% 进度，确认串口交还后独立对端收到新代次发出的 3 字节。ROM 签名归档摘要为 `0536b76c0ac1e63de023ff0fbc7bfabba4d3dd84725eee811e20f771b3d3ca29`，专项日志摘要为 `b01178149c6258ff503a0655afbdafb225528a40326446dcefe911f2ef370580`。 [签名、串口及 Flash 读回收据](https://github.com/YanChao001/serial-workbench/actions/runs/48265608165/artifacts/16263669134)

Windows 本机用 0.3.0 双平台参考包完成签名安装、执行信任和版本探测，旧 Windows 调用的官方版本和帮助复验通过。无头 Chromium 的 4 个烧录场景包含格式提示，Windows 隔离原生工作台复验既有双签名、USB DFU 和 OpenOCD。 [Windows 原生回归](https://github.com/YanChao001/serial-workbench/actions/runs/48262097321/artifacts/16262769731) · [无头烧录场景](../../e2e/browser/firmware.spec.ts)

候选 `34650f20` 保留了 ROM 模式的原始 Flash 和 UART 工件。独立核对了 4,099 字节有效载荷、8 KiB 擦除范围和范围外初始值。4 月与 11 月两版 QEMU 的默认配方均在 ROM 应答 `MEM_END` 后缺少下载程序的启动握手，原始 UART 输出逐字节一致。Host 到期后按原会话 ID 交还串口。 [ROM Flash 工件](https://github.com/YanChao001/serial-workbench/actions/runs/48603497407/artifacts/16433192471)

候选 `27030d58` 用 QMP 核对了默认下载程序的入口字节，并将活跃核心定位在 ROM 的 `uart_tx_wait_idle`。该函数清除后读取 UART 发送完成位，11 月 QEMU 在发送队列为空时立即重置该位。隔离夹具在发送完成时置位，仿真芯片上的程序可写 1 清除该位。 [QMP 寄存器工件](https://github.com/YanChao001/serial-workbench/actions/runs/48604024792/artifacts/16432879486) · [UART 模型源码](https://github.com/espressif/qemu/blob/esp-develop-9.2.2-20261109/hw/char/esp32_uart.c)

候选 `737d13396e7b22f2f684ac623a3c3d3f96c3eaf3` 在 Ubuntu x64 从固定 QEMU 源码构建夹具，沿用已校验的官方 ROM。寄存器用例验证实际发送置位、写一清位、空闲保持清零及后续发送重新置位。官方 esptool 5.7.0 默认签名配方通过 SLIP 下载程序握手和完整写入。下载归档后独立比对默认配方及 ROM 基线的两份 4 MiB Flash，各核对 4,099 字节内容、8 KiB 擦除范围和所有范围外字节。Host 交还原会话并核对新代次收发。默认配方取消回归也通过。实物板卡和正式签名分发继续验收。 [UART 和 Flash 原始工件](https://github.com/YanChao001/serial-workbench/actions/runs/48610871537/artifacts/16435023807) · [交付 PR #350](https://github.com/YanChao001/serial-workbench/pull/350)

## Linux 签名工具具名启动（AUTO-18／XFER-07）

在 `linux-tty0tty` 专项中，用两份独立签名的串口测试包复验。普通工具由封存的描述符运行。SDK `"0.3"` 工具在离线探测和实际串口写入阶段从 `/proc/self/exe` 找到并打开同一个真实映像。对端核对工具提交的字节，以及 Host 在交还后的同会话新代次中写出的字节。官方 esptool 另核对 0.3.4 清单和 SDK `"0.2"` 的 ROM 对照。 [专项脚本](../../scripts/ci-tty0tty.sh)

在隔离 Linux 运行 `cargo test --locked -p serial-workbench-host --test linux_tool_owner -- --test-threads=1`。验证独立复制的 ELF 可以通过具名描述符启动并重读原字节。以错误长度或摘要、替换 inode、额外链接、权限差异及已有写句柄复验启动拒绝。用 `linux-usb-dfu` 和 `linux-openocd` 复验封存映像、工具退出和设备预约。

候选 `094ce1a13cc3f145bfb69137e33cffc9d02a8dca` 在 Ubuntu x64 通过两份独立签名串口工具的原生交接，每条链路核对工具的 29 字节和交还后 Host 的 3 字节。官方默认包声明 SDK `0.3`，ROM 对照包声明 `0.2`。分别从对端保存的 4 MiB Flash 核对固件、完整擦除范围和邻接内容。同一候选的 USB DFU 完成 10 项进程监护，实际写入和独立读回 16,387 字节，并通过读回损坏、并发预约拒绝、取消及重试。OpenOCD 同候选通过封存和实际隔离 USB 复验。实体板卡和正式发行继续取证。 [串口原始工件](https://github.com/YanChao001/serial-workbench/actions/runs/48933497182/artifacts/16599418673) · [DFU 原始工件](https://github.com/YanChao001/serial-workbench/actions/runs/48933496381/artifacts/16599232672) · [OpenOCD 原始工件](https://github.com/YanChao001/serial-workbench/actions/runs/48933495329/artifacts/16599736487) · [交付 PR #366](https://github.com/YanChao001/serial-workbench/pull/366)

候选 `563d8c792edb13134b0b9cb71ac78fc35198ee9c` 的 Linux 原生串口验收用有效 Intel HEX 记录将一个字节指向 `0x20000`，在实际确认的首个 4 KiB 扇区之外。SDK `0.3` 原版签名工具在预约和探测前按配方返回 `FIRMWARE_FORMAT_UNSUPPORTED`，原会话随后继续发送。再用原始固件实测同步后取消和交还。默认 SDK `0.3` 包与旧 SDK `0.2` ROM 对照均写入和独立核对 4 MiB Flash 工件，验证数据、擦除范围及邻接区域。 [Linux 原生工件](https://github.com/YanChao001/serial-workbench/actions/runs/48936113102/artifacts/16601245100) · [交付 PR #367](https://github.com/YanChao001/serial-workbench/pull/367)

## Windows AVRDUDE 串口单固件烧录（XFER-07）

使用 AVRDUDE 8.2 官方 MSVC x64 归档，SHA-256 为 `e2a89a921e1b2fe675a319248ea968c7e28c7edc44c5fd836e2879a3e094c9cf`。从相同上游标签取 `COPYING`，打包器校验许可及归档的固定摘要，收录原始 `avrdude.exe`、`avrdude.conf` 和许可。该包通过批准来源按需装入，适用 Windows x64 与 Arduino Uno 的 ATmega328P Optiboot。选择 raw BIN，零起始偏移，最大 32,256 字节。 [官方归档](https://github.com/avrdudes/avrdude/releases/expanded_assets/v8.2) · [上游 COPYING](https://github.com/avrdudes/avrdude/blob/v8.2/COPYING) · [参考清单](../../packages/plugin-sdk/examples/reference-avrdude/manifest.json)

从仓库根目录构建参考入口。在环境中将 `SWB_AVRDUDE_OFFICIAL_ZIP` 和 `SWB_AVRDUDE_COPYING` 指向已下载的上游输入。用 32 字节临时测试种子生成新归档，保留 stdout 的来源批准和归档摘要 JSON。将 `SWB_SIGNED_AVRDUDE_ARCHIVE` 和 `SWB_SIGNED_AVRDUDE_RECEIPT` 指向生成的两份文件后运行专项。

```sh
pnpm exec esbuild packages/plugin-sdk/examples/reference-avrdude/main.ts --bundle --platform=node --format=esm --target=node26 --outfile=.cache/avrdude/main.mjs
cargo run --locked --quiet -p serial-workbench-host --example sign_reference_avrdude -- .cache/avrdude/main.mjs <测试种子> <新归档> acceptance-avrdude test-key
cargo test --locked -p serial-workbench-host --lib official_avrdude_recipe_stages_signed_config_and_verifies_dryrun_bytes -- --ignored --test-threads=1
```

离线专项安装签名归档、核对暂存配置的签名摘要并运行上游版本探测。测试中的准备对象仅在执行阶段选择官方内存 dryrun 后端，核对包含尾部 `0xff` 的 8 字节原始输入、管道进度、零退出和整行读回校验。真板专项复验 Optiboot 串口打开、正确设备签名、各页擦写、写后运行、取消及当前会话交还。市场签名分发按对应源码与许可另验。Windows 本机的签名安装、官方内存 dryrun 和按字节校验已通过。 [交付 PR #173](https://github.com/YanChao001/serial-workbench/pull/173)

## Linux AVRDUDE 签名参考包（XFER-07）

使用同版 AVRDUDE 8.2 官方 Linux x64 归档。核对归档 SHA-256 `1523274dfb4bfe535896b484853595ccecb22205525759586d81c56ff80635a9` 后提取 `bin/avrdude`、`etc/avrdude.conf` 和 `LICENSE.txt`。打包器分别核对文件摘要。沿用上面的构建和签名命令，将 `SWB_AVRDUDE_OFFICIAL_LINUX_ELF`、`SWB_AVRDUDE_OFFICIAL_LINUX_CONFIG` 和 `SWB_AVRDUDE_COPYING` 指向这三个文件。生成仅含 Linux x64 资源的签名包，继续复用同一 Arduino Uno 配方。 [官方归档](https://github.com/avrdudes/avrdude/releases/expanded_assets/v8.2)

临时测试签名生成的归档通过本机签名验证，独立核对摘要 `4e5403c4d1bf4fb43aa88386c917b739aa59b0e257a4983528ed67730bff6b4f` 与签发收据一致。

在 GitHub 的 `linux-tty0tty` 专项运行 `scripts/ci-tty0tty.sh`。脚本验证官方归档、编译参考插件入口并生成临时签名包，收据为 `avrdude-signing.json`。正式 Host 通过原 Arduino Uno 配方调用 AVRDUDE 8.2。独立 Optiboot 对端检查两页写入、原样读回和损坏读回。取消场景先确认第一页，再收取第二页的完整请求并暂缓确认。正式 IPC 分别查询在途状态、提交取消、等待真实终态，再核对串口交还。实际板卡与正式签名分发分别取证。

候选 `ef1e2154` 已探测到官方版本，但工具在打开串口前非零退出，Host 成功交还。AVRDUDE 8.2 会规范化 `-C` 路径并打开规范文件名。Host 改用私有目录内的普通只读配置，每次运行前校验文件身份、权限、长度和摘要。 [初次执行收据](https://github.com/YanChao001/serial-workbench/actions/runs/48248981258/artifacts/16257866934) · [上游配置读取](https://github.com/avrdudes/avrdude/blob/v8.2/src/config.c#L397-L411)

候选 `8e44eedf3d468807c9fd5eb88ec0eecb07eac070` 在 Ubuntu x64 通过正式 Host IPC、签名配置规范路径和两类原生串口专项。成功场景独立核对 ATmega328P 签名、两页共 256 字节，保留末尾 `0xff` 并检查原样读回和 100% 进度。损坏读回场景报告工具失败及未验证写入。在两场景中，原串口均交还给新会话，独立对端核对 Host 随后写出的 3 字节。配置替换和改写均被拒绝。签名归档摘要为 `3b2b7977fb1492f05db8e72b1829b792bae49d7f7e0f9e7eacdf22c1d53fe638`，`tty0tty-native.log` 摘要为 `3279e7408d591b145084874762959043786606cac8b15fc65b85136b0e7c0875`。板卡端由 Optiboot 夹具模拟，Linux 官方工具取消、实际板卡、原生桌面与正式分发接续。 [签名及串口收据](https://github.com/YanChao001/serial-workbench/actions/runs/48250081940/artifacts/16257373800) · [Host 收据](https://github.com/YanChao001/serial-workbench/actions/runs/48250089151/artifacts/16257294042) · [交付 PR #343](https://github.com/YanChao001/serial-workbench/pull/343)

候选 `110068cde8a6532c50c0708e4766048f487afd25` 在 Ubuntu x64 通过写入中途取消、正常写入和损坏读回三项。独立对端确认第一页 128 字节，并收到第二页的完整请求后暂缓确认。Host 的取消回执先进入 `cancel_requested`，写入在工具退出后结算为 `cancelled`，写入验证为否。对端只确认了第一页，第二页保持擦除态。Host 保留会话 ID、增加一代并重新打开串口，独立对端收到新代次发出的 3 字节。`tty0tty-native.log` 摘要为 `8930a17d7b4e34a73e39ae85e202ac41e1c22405ed590aefb182f7270fdd4041`。 [取消及交还收据](https://github.com/YanChao001/serial-workbench/actions/runs/48252297314/artifacts/16259961591) · [交付 PR #344](https://github.com/YanChao001/serial-workbench/pull/344)

## Linux 原生工作台烧录（AUTO-18／XFER-07）

在手动 CI 选择 `native_preflight=true`、`native_preflight_target=linux-firmware` 和 `desktop_e2e=false`。隔离的 X11 桌面通过实际 GTK 对话框选择两个独立签名包与固件。先在工作台打开 `tty0tty` 串口，再选择配方，审阅擦除范围并启动。运行通用签名配方，以及官方 AVRDUDE 的成功、损坏读回和写入中取消。独立对端复用 Optiboot 夹具，核对固件字节、串口交还后的工作台发送及回显。桌面收据 `native-firmware-lifecycle.json` 记录包来源、程序摘要、文件选择、回执和各次会话代次。真实板卡及正式分发分别取证。 [手动 CI](../../.github/workflows/ci.yml)

候选 `b5d3c3213bd956f266fb4c3e9fc5ca812342c1a2` 在 Ubuntu x64 通过原生工作台双签名验收。两次选包和四次选固件均使用 GTK 文件列表，并恢复应用焦点。通用配方写入 29 字节，AVRDUDE 成功及损坏读回场景写入 256 字节，取消时模拟对端已确认 128 字节。真实界面分别显示已验证、失败与已取消。每次交还都保留原会话 ID、增加一代，四次从代次 1 递增到 5，每代分别核对一笔 TX 和一笔回显。桌面收据摘要为 `d4f1a73a628e4245fbe72e776dd995eebd8190fd6d4842d571e2f9e9d2bd945a`。初次构建通过，原生启动前发现测试 ELF 超出签名器输入上限，精简测试制品后复验通过。 [Linux 原生收据及截图](https://github.com/YanChao001/serial-workbench/actions/runs/48256525781/artifacts/16260343708) · [首轮诊断](https://github.com/YanChao001/serial-workbench/actions/runs/48254369982/artifacts/16260238091)

同一任务的候选 `c83ba5bb` 通过 Linux Host 官方工具三种终态及驱动回收，Windows x64 复验原生双签名包、USB DFU 和 OpenOCD。 [Linux Host 收据](https://github.com/YanChao001/serial-workbench/actions/runs/48254514316/artifacts/16260271774) · [Windows 原生收据](https://github.com/YanChao001/serial-workbench/actions/runs/48254520766/artifacts/16260372264) · [交付 PR #345](https://github.com/YanChao001/serial-workbench/pull/345)

## macOS 原生工作台烧录（AUTO-18／XFER-07）

手动 CI 选择 `native_preflight=true`、`native_preflight_target=macos-firmware` 和 `desktop_e2e=false`，在两种 macOS 架构的独立桌面运行。复用固定源码及工具链构建的签名 AVRDUDE、BOSSA 包，用真实系统选择器安装并启用两个独立来源，再选择固件、审阅范围和启动。两种工具各覆盖成功、读回损坏与第二页确认前取消。 [工作流](../../.github/workflows/native-e2e.yml) · [专项脚本](../../scripts/ci-macos-firmware.sh)

PTY 及 Host 均由 runner 持有控制管道。Host 和桌面共用 PTY 分配、Optiboot／SAM-BA 协议及独立 Flash 证明。串口交还后，先握手清理 master 方向的工具尾部数据，再从工作台发送本例载荷，保留尚未读取的回显。关闭控制管道后核对正常退出收据。终态通过既有受控命令按原请求查询，私有测试数据库只读观察请求身份。 [共用证明](../../crates/host/tests/support/firmware_peer.rs) · [原生对端](../../crates/host/examples/macos_firmware_peer.rs)

产品及共用原生流程使用候选 `e0cbdfee`。Windows 候选 `953a6ea8` 仅同步其专有撤权流程的一处空态文案断言，产品与共用测试逻辑相同。各平台只计下表实际执行的范围，本批未作为完整四目标里程碑验收。

| 平台                | 候选与实际结果                                                                                    | 完整证据                                                                                                                                                                                                     |
| ------------------- | ------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| macOS Apple Silicon | `e0cbdfee`：六场景、真实选择器、独立 Flash、工具选择保留及控制管道关闭通过。                      | [原生作业](https://github.com/YanChao001/serial-workbench/actions/runs/48719847390/job/149763426557) · [产物](https://github.com/YanChao001/serial-workbench/actions/runs/48719847390/artifacts/16490412971) |
| macOS Intel         | `e0cbdfee`：六场景、真实选择器、独立 Flash、工具选择保留及控制管道关闭通过。                      | [原生作业](https://github.com/YanChao001/serial-workbench/actions/runs/48719847390/job/149763426953) · [产物](https://github.com/YanChao001/serial-workbench/actions/runs/48719847390/artifacts/16490113948) |
| Linux x64           | `e0cbdfee`：Raw 与 AVRDUDE 四场景、GTK 选文件、工具及偏移保留、恢复收发、最终汇总与驱动卸载通过。 | [原生作业](https://github.com/YanChao001/serial-workbench/actions/runs/48719852844) · [产物](https://github.com/YanChao001/serial-workbench/actions/runs/48719852844/artifacts/16489787404)                  |
| Windows x64         | `953a6ea8`：双签名包三次烧录、升级、取消、工具选择保留、停用、撤权及卸载通过。                    | [原生作业](https://github.com/YanChao001/serial-workbench/actions/runs/48721025747) · [产物](https://github.com/YanChao001/serial-workbench/actions/runs/48721025747/artifacts/16491065249)                  |

四个目标的完整产物均已下载，按源码身份、桌面／Host 摘要、签名来源、原件字节和实际回执独立核对，并查看当前结果图。macOS 两架构均有严格 Clippy 与真实 PTY 方向性回归通过；各自 AVRDUDE 写入及损坏读回各为 256 字节，取消保留 128 字节；BOSSA 前两例各为 377 字节，取消保留 256 字节，整片擦除范围为 512 KiB。六次会话代次由 1 到 7，每次均有一笔实际 TX 和 RX。Linux 的四例独立写入分别为 29、256、256、128 字节，代次由 1 到 5。Windows 的三例各有独立八字节证明和一笔恢复 TX／RX。

`native-firmware-lifecycle.json` 保存逐次操作、原生选择器、工具选择和会话代次；macOS 的 `macos-serial-peer/` 保存独立写入、恢复与退出收据，`native-firmware-summary.json` 绑定候选、源码、实际二进制及完整出口。每个 macOS 场景还即时保存 `serial-case-*.json`。选择器等待 Go to Folder 层实际关闭，点击后确认文件选中；同一字段仍聚焦且路径未变时，在原有七秒窗口内允许一次补全确认。

本批固定了单行传输页签，简化中英标签并移除冗余元信息。本机 19 项传输界面回归通过，含八页签的宽窄几何、键盘可达性和固定栏高；工具选择修复另通过 6 项状态测试及 8 项烧录界面回归，覆盖串口、DFU、OpenOCD 的次选工具、取消、晚结果和重新选择文件／设备。TypeScript、定向 ESLint、格式检查及 36 项相关 Node 脚本测试通过。 [选择归属](../../src/features/workbench/firmware-selection.ts) · [状态回归](../../src/features/workbench/firmware-selection.test.ts) · [界面回归](../../e2e/browser/firmware.spec.ts)

复验期间的两处脚本问题已修正：Linux 在关窗后再次读取工具控件；Windows 撤权后仍等待旧空态文案。前者改为关窗前保存核验结果，后者同步现行标签，再定向复验受影响的系统。

本批覆盖上表列出的原生工作台场景，交付与界面修正见 [PR #359](https://github.com/YanChao001/serial-workbench/pull/359)。AUTO-18、XFER-07 整项保持进行中，剩余适用平台、最低支持系统、Windows 实物板卡和正式分发继续验收。

### macOS esptool 工作台场景

[PR #378](https://github.com/YanChao001/serial-workbench/pull/378) 已合入 [Rust 对端](../../crates/host/examples/macos_firmware_peer.rs)和[事件校验](../../e2e/firmware-peer.mjs)。[原六例](https://github.com/YanChao001/serial-workbench/actions/runs/49065273388)保留 AVRDUDE、BOSSA 的写入、异常读回和取消。设置 `SWB_ESP32_QEMU_STUB` 时，[桌面预检](../../scripts/ci-macos-firmware.sh)通过[夹具](../../e2e/firmware-fixture.mjs)接入同架构的签名参考包和仿真器，追加 `esptool-success`。

[Apple Silicon](https://github.com/YanChao001/serial-workbench/actions/runs/49068306760/job/150935731886) 和 [Intel](https://github.com/YanChao001/serial-workbench/actions/runs/49068306760/job/150935732077) 各通过七例。第七例从[工作台](../../e2e/specs/firmware.spec.mjs)打开系统文件选择器，确认前没有交接，确认后只有一次操作。核对 4,099 字节固件、擦除范围 `[0x10000, 0x12000)` 和 4 MiB 整片读回。交还后会话代次增加一次，分别比对实际发出和独立回复的字节，最后确认控制通道已关闭。

esptool 的拒绝与取消见[扩展专项](#macos-esptool-默认-stub-写入与整片读回)。测试使用隔离签名与模拟 Flash，实际板卡和正式分发单列验收。

## Windows BOSSA 串口单固件烧录（XFER-07）

使用包含复位等待的上游提交 `3532de82efd28fadbabc2b258d84dddf14298107`，源码 ZIP 的 SHA-256 为 `e9e48d393f0da41ac365651b500d2ad4c5f7bea2ecd8705b28f12f0352724104`。从仓库根使用 MinGW-Builds `x86_64-win32-seh-rev1` 15.2.0 构建。脚本校验上游归档，构建命令行版本，核对程序 SHA-256 和离线版本。使用临时测试种子签名，保留归档摘要和来源批准 JSON。 [上游固定源码 ZIP](https://codeload.github.com/shumatech/BOSSA/zip/3532de82efd28fadbabc2b258d84dddf14298107) · [参考包清单](../../packages/plugin-sdk/examples/reference-bossac/manifest.json)

```sh
node packages/plugin-sdk/examples/reference-bossac/build.mjs <上游源码.zip> <新的输出目录>
pnpm exec esbuild packages/plugin-sdk/examples/reference-bossac/main.ts --bundle --platform=node --format=esm --target=node26 --outfile=.cache/bossac/main.mjs
cargo run --locked --quiet -p serial-workbench-host --example sign_reference_bossac -- .cache/bossac/main.mjs <测试种子> <新归档> acceptance-bossac test-key
cargo test --locked -p serial-workbench-host --lib official_bossac_probes_and_fails_cleanly_on_an_absent_port -- --ignored --test-threads=1
```

将 `SWB_BOSSAC_EXE` 和 `SWB_BOSSAC_LICENSE` 指向构建输出里的 `bossac.exe` 和上游源码目录中的 `LICENSE`。签名包核对两者的固定摘要。运行专项时将 `SWB_SIGNED_BOSSAC_ARCHIVE` 和 `SWB_SIGNED_BOSSAC_RECEIPT` 指向新归档及来源批准 JSON。核对真实程序版本、USB 标识过滤、4 字节固件的 512 KiB 整片确认以及明确不存在的端口导致的非零退出。分片输出测试核对百分比与独立校验文本。

Windows 本机从两个目录复现同一程序摘要。实际签名归档通过 Host 版本探测、设备匹配和无端口的失败回执。无头 Chromium 从工作台入口确认 4 字节提交完整 `[0x0, 0x80000)` 且使用零偏移。 [交付 PR #174](https://github.com/YanChao001/serial-workbench/pull/174)

实机使用 Arduino Due 的 Programming Port 和可验证的设备序列号。烧录前备份测试板数据，确认工作台显示 `[0x0, 0x80000)`。核对 1200 波特触发、同端口等待、写入、校验、复位和原会话收发。各用例保留实际进程结果、取消终态、设备身份和交还证据。分别验证短映像、最大映像、工具失败和过程取消。Native USB、其他适用平台和市场签名分发按各自范围验收。

## Linux BOSSA 签名参考包（AUTO-18／XFER-07）

使用与 Windows 相同的固定上游源码。从 Ubuntu x64 用 `g++-11` 运行 `node packages/plugin-sdk/examples/reference-bossac/build.mjs <上游源码.zip> <新的输出目录>`。构建器核对源归档与目标制品，签名器再次核对制品和许可证。Linux 设置 `SWB_BOSSAC_LINUX_ELF` 及 `SWB_BOSSAC_LICENSE` 后沿用 Windows 小节的签名命令。也可以同时提供 `SWB_BOSSAC_EXE` 生成双平台签名参考包。 [固定构建输入](../../packages/plugin-sdk/examples/reference-bossac/build-inputs.json) · [签名配方](../../packages/plugin-sdk/examples/reference-bossac/manifest.json)

在 GitHub 的 `linux-tty0tty` 专项通过原生设备节点发起交接。隔离测试的 Host 给 `tty0tty` 对端登记 Arduino Due Programming Port 的固定测试身份。独立的 SAM-BA 对端建立两片初始非空的 Flash，逐页核对 XMODEM、编程、读回和启动请求。377 字节的固件跨两个页，暂存副本用 `0xff` 填满末页。覆盖擦除区间不足时的交接前拒绝、校验不符及第二页未确认时的取消。各场景分别核对进程终态和交还后的原会话收发。实物 USB 桥复位时序、烧录后启动和正式分发继续取证。 [隔离串口用例](../../crates/host/tests/tool_handoff.rs) · [SAM-BA 对端](../../crates/host/tests/support/sam_ba_peer.rs)

候选 `c5fedfaa563cd83df79623ee38247f56b3c54e56` 在 Ubuntu x64 通过三项验收。成功场景核对两片擦除、377 字节原始固件、135 字节擦除值填充、两页独立读回和启动请求。损坏读回触发失败且无启动请求。取消时对端已提交第一页的 256 字节，收到第二页后暂缓确认。三种终态之后 Host 保留原会话 ID、增加一代，对端收到新代次发出的 3 字节。签名归档摘要为 `37a14accbb86f26304070850ce8d2fd49ff28b7b0cbe7c568d4959abf6a92d70`，串口日志摘要为 `d5fac209faf7200754d3d8a16ae6285a951045402afd29625f8383a2613eead3`。 [签名与串口验收收据](https://github.com/YanChao001/serial-workbench/actions/runs/48269016812/artifacts/16266803517) · [构建初验](https://github.com/YanChao001/serial-workbench/actions/runs/48267462636/artifacts/16266175930) · [交付 PR #347](https://github.com/YanChao001/serial-workbench/pull/347)

Windows 用固定编译器复现原 `bossac.exe`，以 0.2.0 本地签名包通过官方版本探测、VID/PID 筛选、4 字节原件末页补齐以及不存在端口的失败回执。4 项无头工作台烧录用例通过。 [Windows 用例](../../crates/host/src/transmission/serial_tool_recipe/tests.rs) · [无头烧录场景](../../e2e/browser/firmware.spec.ts)

同一 Linux 候选还通过了原生工作台的共用签名流程回归。两次实际 GTK 选包后，通用配方及 AVRDUDE 的成功、读回失败、取消均在隔离桌面恢复了原串口。BOSSA 的写入、校验和取消证据来自独立的 Host 串口专项。 [原生回归收据与截图](https://github.com/YanChao001/serial-workbench/actions/runs/48269812003/artifacts/16266163237)

## Windows USB DFU 目标发现（AUTO-18／XFER-07）

用 `pnpm test:ui e2e/browser/usb-dfu.spec.ts --workers=1` 验证两台同序列号设备。按 USB 路径切换后核对设备地址、配置、接口、备用设置和存储区，展开查看扫描返回的原始描述符。确认框须显示所选路径与重复提示，提交目标与所选设备一致。单台设备不提示重复。这里的序列号来自 DFU 接口，不推断应用固件身份。

从官方 `dfu-util-0.11-binaries.tar.xz` 提取 `win64/dfu-util-static.exe` 和归档的 `COPYING`。发布页 SHA-256 为 `6450de30a7dcd8d8c1273f43f0b153f054fd24d85f7f38296b1ad8edbd2ddb25`。把 `SWB_DFU_UTIL_EXE`、`SWB_DFU_UTIL_COPYING` 和 `SWB_DFU_UTIL_LIBUSB_COPYING` 分别指向提取的可执行文件、归档许可及 libusb 1.0.24 的 `COPYING`。打包器核对三个固定摘要。测试用临时种子，保留来源批准与归档摘要 JSON。 [官方归档](https://sourceforge.net/projects/dfu-util/files/dfu-util-0.11-binaries.tar.xz/download) · [libusb 许可](https://github.com/libusb/libusb/blob/v1.0.24/COPYING) · [参考清单](../../packages/plugin-sdk/examples/reference-dfu-util/manifest.json)

```sh
pnpm exec esbuild packages/plugin-sdk/examples/reference-dfu-util/main.ts --bundle --platform=node --format=esm --target=node26 --outfile=.cache/dfu-util/probe.mjs
cargo run --locked --quiet -p serial-workbench-host --example sign_reference_dfu_util -- .cache/dfu-util/probe.mjs <测试种子> <新归档> acceptance-dfu-util test-key
cargo test --locked -p serial-workbench-host --lib official_dfu_util_query_uses_verified_installation_and_current_local_control -- --ignored --test-threads=1 --nocapture
```

运行时将 `SWB_SIGNED_DFU_UTIL_ARCHIVE` 和 `SWB_SIGNED_DFU_UTIL_RECEIPT` 指向归档和签名 JSON。用正常 Host 查询验证安装、执行信任、本机控制权限、过期 revision、未知探测和来源撤销。无设备时预期成功及空列表。有实际板卡时，切入 ROM DFU 并用现有驱动验证 Host 观察到的 VID/PID、路径、设备地址、接口、备用设置和序列号。用测试输出验证两个备用设置、驱动无法打开、格式异常和位置冲突。另见[烧录与独立读回](#windows-usb-dfu-烧录与独立读回auto-18xfer-07)。 [上游 DFU 模式与选择器](https://dfu-util.sourceforge.net/dfu-util.1.html)

本机操作者也可使用 `serial-workbench-cli --profile <绝对目录> dfu targets --params-json <参数文件> --json` 复查发现结果。参数按 `UsbDfuTargetsParams` 填入已安装包的 ID、安装 revision、归档摘要、`toolId` 和 `probeId`。参考包的工具和探测 ID 分别为 `dfu-util` 与 `swb.reference.dfu-util.stm32-rom`。命令沿用当前 profile 的本机控制凭据。

Windows 本机实测签名包通过版本和空列表核对，并以同一入口验证实际权限、旧 revision、未知探测和来源撤销。程序归档和输入签名摘要见交付记录。 [交付 PR #175](https://github.com/YanChao001/serial-workbench/pull/175)

## 固件配方末页补齐（AUTO-18／XFER-07）

SDK `0.4` 的 Windows 独立签名工具用 `cargo test --locked -p serial-workbench-host --features firmware-e2e --test tool_handoff windows_signed_recipe_counts_staged_padding_and_reports_original_firmware -- --exact` 验证。先给出不足的确认范围，核对无暂存、探测或交出，原串口仍可发送。足量范围写入时，独立进程须读到 17 字节原件和 15 个 `0xff`，并报告 32 字节。Host 回执与原件长度、摘要及确认区间对照。

官方 BOSSA 新包沿用 Windows 签发步骤，版本为 0.3.0，声明 256 字节对齐。指定 `SWB_SIGNED_BOSSAC_ARCHIVE` 和 `SWB_SIGNED_BOSSAC_RECEIPT` 后运行 `official_bossac_probes_and_fails_cleanly_on_an_absent_port`。用 `SWB_SIGNED_LEGACY_BOSSAC_ARCHIVE` 和 `SWB_SIGNED_LEGACY_BOSSAC_RECEIPT` 分别提供原版 0.1.0、0.2.0 归档与收据，运行 `official_legacy_bossac_probes_and_keeps_implicit_padding`。两项为 Windows Host 的 `--lib` 忽略测试，均核对 4 字节原件和补齐后的 256 字节。Linux tty0tty 与两架构 macOS 原生 PTY 核对真实 BOSSA 进程的整片擦除范围、写入、独立读回、取消与交还。

安装兼容验收使用相同隔离配置，以旧 Host 安装并重启读回 SDK `0.3` 原包，再用新 Host 安装 SDK `0.4` 的签名包。旧 Host 应拒绝未来格式并保留原件。用新版卸载 0.4 包后恢复格式 3，旧版须能重启并读出同一份旧安装数据。另用混合签名目录和隔离 HTTPS 检查 SDK 筛选、错标归档拒绝及同代际补齐规则变化后的执行信任。 [配方及分发契约](../contracts/node-extension-v0.md#外部工具与配方)

Windows 候选 `d577a23b5090b140f61c7666753c6f8874dc1527` 的独立签名工具实测 17 字节输入、32 字节暂存与真实子进程验证，拒绝不完整范围时原串口仍可发送。新版 BOSSA 0.3.0 和原签名 0.1.0、0.2.0 均实际探测工具版本，并核对从 4 到 256 字节的暂存结果。SDK `0.3` 的旧 Host 拒绝直接安装实际签名的 BOSSA 0.3.0。新版安装后重启读到格式 4，旧版返回 `FUTURE_FORMAT` 并保留原登记和文件。新版卸载后，格式从 4 回到 3，旧 Host 重启再次读到原登记正文和 109 个相同文件。整个过程的格式为 `3 → 4 → 3`，修订为 `13 → 14 → 15`。收据见 `.cache/signed-firmware-padding/sdk04-proof-b0i1b_tc/receipt.json`。 [交付 PR #368](https://github.com/YanChao001/serial-workbench/pull/368)

候选 `37af9f11131ed0366e36977f07887185eb4c20b7` 的 Apple Silicon 与 Intel macOS 原生 BOSSA 签名包均核对版本 0.3.0、SDK `0.4`、256 字节对齐和 512 KiB 整片范围。实际 PTY 复验 377 字节写入与独立读回、损坏读回以及首个 256 字节提交后取消。独立 SAM-BA 对端检查待提交的末页中有 135 个 `0xff`。三个场景均归还串口。Linux tty0tty 同候选复验了 BOSSA 三个场景、独立 Flash 边界、短确认范围拒绝和旧 esptool 回归。Windows 在此候选之后只调整旧 esptool 专用测试的初始化值。 [Apple Silicon 工件](https://github.com/YanChao001/serial-workbench/actions/runs/48938138033/artifacts/16601825475) · [Intel macOS 工件](https://github.com/YanChao001/serial-workbench/actions/runs/48938138783/artifacts/16601622305) · [Linux 工件](https://github.com/YanChao001/serial-workbench/actions/runs/48938138772/artifacts/16601880634)

签名市场的混合目录、隔离 HTTPS、离线整理和三项安装回归均通过。当签名目录把声明补齐的 SDK `0.4` 归档错标为 `0.3` 时，Host 拒绝安装。补齐规则从无到有、数值变化及移除均清除旧执行信任。五项烧录工作台无头回归通过。实物板卡和正式市场继续验收。

## Windows USB DFU 烧录与独立读回（AUTO-18／XFER-07）

按 [DFU 签名流程](#windows-usb-dfu-目标发现auto-18xfer-07)构建 Windows 参考包。已有的 0.2.0 软件验收在无设备的隔离 Windows profile 运行。采用对应源码参考描述符和实际受监督的签名工具夹具，验证非均匀扇区、无权限及错误固件拒绝、重复请求、同路径独占、写后设备变化、读回摘要不符、截短读回、取消、撤权和确认退出后的租约释放。独立运行已验签的官方程序，验证空列表及目标缺席时写入在派发前被拒绝。夹具模拟 Flash 存储。 [交付 PR #176](https://github.com/YanChao001/serial-workbench/pull/176) · [参考几何](../../packages/plugin-sdk/examples/reference-dfu-util/manifest.json) · [上游 DfuSe 地址选项](https://dfu-util.sourceforge.net/dfuse.html)

```sh
cargo test --locked -p serial-workbench-host --lib transmission::usb_dfu -- --nocapture
cargo test --locked -p serial-workbench-host --lib official_dfu_util_query_uses_verified_installation_and_current_local_control -- --ignored --test-threads=1 --nocapture
```

通过同一隔离 profile 使用 CLI 的 `dfu targets --params-json <探测参数>` 和 `dfu register --firmware <raw BIN>`。将探测选项、完整目标、地址、确认字节长度、确认擦除上界和超时填入 `UsbDfuFlashParams.selection`，把固件登记终态的 `fileRef` 填入 `sourceRef`。地址和范围为字节单位，`timeoutMs` 沿用 Core 的十进制字符串。参考配方从 `0x08000000` 写入 47 字节时，擦除上界是 `0x08004000`。实际操作按已列出设备确认数据和整扇区范围。

```sh
serial-workbench-cli --profile <隔离目录> dfu context --out <新上下文文件>
serial-workbench-cli --profile <隔离目录> dfu flash --params-json <烧录参数> --request-id <UUID> --request-context-json <上下文文件>
serial-workbench-cli --profile <隔离目录> dfu status <操作ID>
serial-workbench-cli --profile <隔离目录> dfu cancel <操作ID>
```

Windows x64 的同一隔离 profile 通过 CLI 固定文件登记、提交、按请求找回、按操作 ID 查询、同请求重试与取消入口。官方工具枚举到 0 个匹配目标。提交缺席目标后保留目标变化的终态，并在写入派发前拒绝。 [交付 PR #176](https://github.com/YanChao001/serial-workbench/pull/176)

## Linux USB DFU 烧录与独立读回（AUTO-18／XFER-07）

候选 `db3f7340c5eb89086273d921982a0b9db1e450e4` 在 Ubuntu x64、内核 `6.8.0-1073-azure` 完成三个 USB 场景和四项进程监护用例。成功写入 16,387 字节并核对 32,768 字节的擦除边界与范围外不变。读回损坏触发 `TOOL_WRITE_UNVERIFIED`。取消场景在已写入 1,024 字节后停止，第二个 Host 尝试同设备时返回 `DEVICE_BUSY`，随后原 Host 能重新提交并完成读回。记录包含构建来源、签名归档摘要及三份 USB 对端轨迹。 [Linux 验收工件](https://github.com/YanChao001/serial-workbench/actions/runs/48585803307/artifacts/16424905305) · [交付 PR #348](https://github.com/YanChao001/serial-workbench/pull/348)

Windows x64 候选 `6639f651340548d851eb656f4f58db1a696c97c5` 通过六项 USB DFU 回归，包含签名工具夹具的发现、确认范围、写入和取消。两项无头工作台 DFU 交互用例也通过，覆盖宽窗确认、窄窗取消和异步扫描结果。 [Windows 回归](https://github.com/YanChao001/serial-workbench/actions/runs/48584725154/artifacts/16424970199) · [无头用例](../../e2e/browser/usb-dfu.spec.ts)

Linux x64 参考包使用 Debian `dfu-util` 0.11-1 的 ELF，运行时由系统提供 `libusb-1.0.so.0`。签名参考工具以 `SWB_DFU_UTIL_LINUX_ELF` 接收该 ELF，以 `SWB_DFU_UTIL_COPYING` 接收上游许可。一个归档可同时包含 Windows 和 Linux 工具。Linux 用户须能访问所选 DFU 设备节点。 [Debian 工具包](https://packages.debian.org/bookworm/dfu-util) · [参考清单](../../packages/plugin-sdk/examples/reference-dfu-util/manifest.json)

在[定向运行时预检](../testing.md#持续集成)选择 Linux x64 和 `linux-usb-dfu`。脚本通过 Dummy HCD 与 Raw Gadget 在独立 runner 上挂接 STM32 DfuSe 仿真设备，由已签名的 `dfu-util` 通过系统 USB 栈通讯。Host 和仿真设备以普通用户运行。验收通过真实 Host IPC 确认 USB 路径与设置、拒绝过期的目标选择、写入跨两个擦除扇区的 16,387 字节、发起独立读回，并以仿真对端的 Flash 核对尾部与相邻区域。损坏读回必须报错。取消路径还验证并发预约拒绝、写入停止及同设备可重试。该流程适用软件验收，实物板卡和正式分发另行取证。 [Linux 脚本](../../scripts/ci-linux-usb-dfu.sh) · [独立 DFU 对端](../../crates/host/tests/support/dummy_usb_dfu.c) · [Host IPC 用例](../../crates/host/tests/support/usb_dfu_peer.rs)

候选 `9dec7e3fe43fb1bfbed2c6196fcf1ef90b3514b5` 在 Ubuntu x64 原生工作台用 GTK 选择签名包与 16,387 字节固件，两次均回焦。确认窗显示 `[0x08000000, 0x08008000)`，Esc 后没有派发烧录。提交后 Host 记录独立操作成功，界面显示写入已验证及 USB 已交还。复核归档的 1 MiB Flash、签名包和原始 USB 轨迹，确认两个 16 KiB 扇区擦除、17 帧写入与后续 17 帧独立读回，以及擦除尾部和范围外字节。确认与结果截图随同一候选保留。Linux OpenOCD 和 Windows 的 USB DFU、OpenOCD 桌面流程也通过同候选复验。 [DFU 原始工件](https://github.com/YanChao001/serial-workbench/actions/runs/48623420838/artifacts/16442992786) · [Linux OpenOCD 回归](https://github.com/YanChao001/serial-workbench/actions/runs/48623413419/artifacts/16444636790) · [Windows 烧录回归](https://github.com/YanChao001/serial-workbench/actions/runs/48623423277/artifacts/16444752144) · [交付 PR #352](https://github.com/YanChao001/serial-workbench/pull/352)

CLI 退出后可以继续查询。若受理回包丢失，用原上下文和 UUID 执行 `dfu status --request-id … --request-context-json …` 找回已接纳的操作。实机用独立测试板、备份数据及现有 USB 驱动，分别验证跨两种扇区大小的写入、摘要一致、缺席或换机、写入期间取消及再次枚举。保留操作终态、擦除范围、实际摘要与设备选择器。真实板卡、其他适用平台和市场发行另行登记。

## USB DFU 签名工具平台准入（AUTO-18／XFER-07）

用 `cargo test --locked -p serial-workbench-host --features firmware-e2e --test node_packages signed_usb_dfu_installation_` 核对已验签的 Windows、Linux 单平台和双平台包。两个错版本方向分别在首次安装和升级时拒绝，并检查安装记录修订、执行信任、原签名 ZIP 及已安装文件。用 `cargo test --locked -p serial-workbench-host --features firmware-e2e --example stage_market_release` 核对签名目录收录混合版本包时整理失败，原目录和归档可继续使用。

以旧 Host 在两个隔离配置中分别安装混合包。新 Host 重启后核对旧安装仍可管理，当前平台满足版本的工具允许只读枚举，当前平台版本错误的工具不显示并拒绝直接查询。检查两种混合包在新版的新装或升级路径被拒绝，旧包可正常卸载，同一配置中的其他签名包及其文件保持一致。复验新签发的 0.3.1 双平台参考包，以及原 Windows 签名包的当前权限和缺席设备处理。 [DFU 准入契约](../contracts/node-extension-v0.md#usb-dfu-探测与烧录)

候选 `f2eb4d243acc9709dd1578fd464caa3b3316e1ed` 在 Ubuntu x64 通过 USB DFU 原生预检。`swb.reference.dfu-util` 0.3.1 使用已签名的 Linux `dfu-util` 0.11，通过系统 USB 栈写入隔离设备。原始 USB 记录中，每次完整操作擦除两个 16 KiB 扇区，以各 17 帧完成 16,387 字节写入和独立读回，尾帧为 3 字节。损坏读回被检出，过期的设备选择在写入前被拒。取消时只写入首帧 1,024 字节，另一 Host 的并发请求被拒绝，随后在同一 USB 路径和序列号上成功重试。工件记录签名收据、原始 USB 请求与独立 Flash 断言。 [Linux 原生 USB 工件](https://github.com/YanChao001/serial-workbench/actions/runs/48940305090/artifacts/16602222087)

同候选的 4 项无头浏览器用例通过，覆盖 USB DFU 和 OpenOCD 的非均匀擦除范围、窄窗口确认、停止等待和晚结果。 [USB DFU 用例](../../e2e/browser/usb-dfu.spec.ts) · [OpenOCD 用例](../../e2e/browser/openocd.spec.ts)

同候选的 Ubuntu x64 原生工作台完成 GTK 归档与固件选择，两次均回焦。按 Esc 退出确认后没有派发。重新确认后，工作台通过 Linux USB 栈枚举隔离设备并完成独立 `usb.dfuFlash`。原始工件包含可独立验签的 0.3.1 Linux 参考包、17 帧写入与 17 帧读回轨迹和 1 MiB Flash 数据。复核了尾部擦除值与相邻范围原值。 [Linux 原生工作台工件](https://github.com/YanChao001/serial-workbench/actions/runs/48940304893/artifacts/16602367373)

同候选的 Windows x64 原生工作台使用独立签名的 `swb.test.firmware-dfu` 0.3.1 测试夹具。归档和固件经过系统文件对话框并回焦。可写接口筛选只保留 alt 0，确认层显示 47 字节固件及 `[0x08000000, 0x08004000)` 擦除范围。进程记录包含写入和独立读回，停止路径在写入后结束且无读回，撤回执行信任后候选消失。 [Windows 工作台工件](https://github.com/YanChao001/serial-workbench/actions/runs/48940304794/artifacts/16602522010)

Windows x64 本机候选 `4bf8191cb17cf4ee2b2e0ea703de5f7b611bcd5c` 通过 2 项签名安装测试、9 项市场整理测试和 7 项 DFU 检查。它和上面的原生候选仅相差测试夹具的版本输出一行。用 0.3.1 双平台归档及原 Windows 0.2.0 签名归档分别运行实际 `dfu-util`，两次均完成只读枚举，并在目标缺席时拒绝派发。双平台包独立验过 Ed25519 签名、全部成员及两份工具摘要，对应归档 `56dc91d822ba9ccd4e3178de813363bd47e68cb88dd8667145d76db39cf4646c`。实物板卡和正式分发继续验收。 [验收汇总](https://github.com/YanChao001/serial-workbench/pull/369)

旧 Host `d577a23b` 在两个隔离配置中安装了版本不一致的签名包，分别将 Windows 和 Linux 的工具版本标为 `0.12`。新版重新打开后，Windows 声明为 `0.11` 的旧包仍可只读枚举，另一包仍可管理，直接查询返回 `UNSUPPORTED_CAPABILITY`。新版拒绝带错版本的新装和升级，安装文件及登记未改变。卸载两份旧包后，逐字节核对了同一配置的其他归档和文件，随后成功安装并用合规双平台包枚举。重启复验收据 SHA-256 为 `c3dda57c15341190fced35440927b81815d4eaee0a78615ed3b92e208b4fbbfe`。 [验收汇总](https://github.com/YanChao001/serial-workbench/pull/369)

## Windows 工作台 USB DFU（AUTO-18／XFER-07）

从工作区菜单打开「文件传输」，切换「固件」中的 USB DFU。保持串口关闭。选择已启用的签名配方，扫描并明确选择设备，再通过系统文件选择器登记 raw BIN。确认层核对设备路径和序列号、固件字节和整扇区擦除范围。按 Esc 退回，焦点回到确认按钮。设备进度和停止在原工具中显示。读回校验通过后检查设备仍处于 DFU 模式。

```sh
pnpm build:web
pnpm exec playwright test e2e/browser/usb-dfu.spec.ts e2e/browser/firmware.spec.ts
cargo test --locked -p serial-workbench-host --lib transmission::usb_dfu
```

无头验收覆盖宽窗英文浅色和窄窗中文深色，确认 65,537 字节跨非均匀扇区时的完整擦除范围，验证首次扫描打不开驱动、选择配方后的晚结果、取消确认焦点、丢失受理回包以及等待实际取消。原生验收复用 `windows-firmware` 流程，使用独立的签名 USB DFU 夹具。Host 同时收到内部 Flash 和只读 OTP 描述，工作台只显示可写接口。取证文件为 `native-usb-dfu-workbench.json`，包括确定的擦除范围、写入及独立读回进程顺序、取消后未读回和撤权后不可选。候选与收据见[交付 PR #177](https://github.com/YanChao001/serial-workbench/pull/177)。物理测试板按 [DFU 烧录专项](#windows-usb-dfu-烧录与独立读回auto-18xfer-07) 另验。

## Windows 工作台 OpenOCD（AUTO-18／XFER-07）

从工作区菜单打开「文件传输」，进入「固件 → OpenOCD」。保持串口关闭，选择已启用且受信的可写配方，扫描并选择一支探针。读取芯片后核对 IDCODE、UID 和容量，选择原始 BIN。确认层应显示探针序列号、USB 位置、芯片身份、固件字节数及覆盖文件的整扇区范围。按 Esc 关闭时，焦点回到「确认烧录」且没有提交。启动后在同一工具观察进度、取消和读回回执。

```sh
pnpm build:web
pnpm exec playwright test e2e/browser/openocd.spec.ts e2e/browser/usb-dfu.spec.ts e2e/browser/firmware.spec.ts
cargo test --locked -p serial-workbench-host --lib transmission::openocd
```

无头场景覆盖宽窗英文浅色及窄窗中文深色。65,537 字节跨非均匀扇区时，核对对齐及未保护起点、完整擦除边界、歧义探针、重扫后的晚读数、确认焦点、丢失受理回包及等待实际取消。Host 专项用签名包复验执行信任、启用状态、旧只读档案、撤权和本机控制。原生桌面回执与实板擦写是独立证据。 [固定固件写入验收](#windows-openocd-固定固件写入auto-18xfer-07)

原生取证使用隔离 Windows CI 的 `windows-firmware` 目标。该流程编译专用验收 Host，生成临时签名 OpenOCD 包，运行真实桌面与系统文件选择器。固定探针由验收夹具提供，Host 走生产的配方筛选、身份复核、权限、设备预留、擦写、读回和取消路径。核对 `native-openocd-workbench.json` 的签名包与输入摘要、精确擦除范围、系统文件选择器焦点、不同写入和读回进程、取消后缺少读回，以及撤权后列表为空。截图与 JSON 随同一候选的原生测试产物保留。 [单目标预检](../testing.md#持续集成)

候选 `ffa5bc28c7c8ba244837adfe3a675a4b0ff85ce6` 的 Windows 原生套件三项通过。OpenOCD 收据记录 65,537 字节的输入、`[0x08010000, 0x08040000)`、写入 PID 1308、读回 PID 4328，以及取消后仅到写入阶段。复核系统文件选择器归还焦点、读回 SHA-256 与输入一致及撤权后列表为空。该候选使用签名模拟工具和固定探针记录。 [原生预检 #46826410528](https://github.com/YanChao001/serial-workbench/actions/runs/46826410528) · [原生收据与截图](https://github.com/YanChao001/serial-workbench/actions/runs/46826410528/artifacts/15578610662)

## Windows OpenOCD 探针发现（AUTO-18／XFER-07）

使用官方 `openocd-v0.12.0-i686-w64-mingw32.tar.gz`。归档 SHA-256 为 `d7168545a6d5df4772b6090d470650f3eb8c9732dbd19b1f9027824c7f4a6fa3`。将打包器列出的文件按相对位置放入 `SWB_OPENOCD_INPUT`，其中 `input/` 对应官方归档的发布目录。其余文件来自列明版本的上游源码许可。打包器逐项验证字节数及摘要。验收使用临时 32 字节测试签名种子，签名后保留来源批准及归档摘要 JSON。 [官方归档](https://github.com/openocd-org/openocd/releases/tag/v0.12.0) · [上游 Windows 构建](https://github.com/openocd-org/openocd/blob/v0.12.0/.github/workflows/snapshot.yml) · [打包输入清单](../../crates/host/examples/sign_reference_openocd.rs) · [参考包](../../packages/plugin-sdk/examples/reference-openocd/manifest.json)

```powershell
pnpm exec esbuild packages/plugin-sdk/examples/reference-openocd/main.ts --bundle --platform=node --format=esm --target=node26 --outfile=.cache/openocd-0.12.0/probe.mjs
cargo run --locked --quiet -p serial-workbench-host --example sign_reference_openocd -- .cache/openocd-0.12.0/probe.mjs <测试种子> <新归档> acceptance-openocd test-key
cargo test --locked -p serial-workbench-host --lib transmission::openocd
cargo test --locked -p serial-workbench-host --lib official_openocd_requires_signed_runtime_and_current_local_control -- --ignored --test-threads=1 --nocapture
```

专项目录使用 `SWB_SIGNED_OPENOCD_ARCHIVE` 和 `SWB_SIGNED_OPENOCD_RECEIPT` 指向已签归档和签名 JSON。测试通过普通 Host 查询核对当前信任、版本、DLL 暂存、非本机控制调用、过期 revision、未知探测及来源撤销。固定数据覆盖复合接口、没有唯一序列号、属性不可取及序列号或位置重复。无探针时，官方程序应通过版本校验，Host 返回空列表。

本机可用 `serial-workbench-cli --profile <绝对目录> openocd adapters --params-json <参数文件> --json` 复核。在该 profile 批准签名来源，安装、确认执行信任并启用参考包。参数按 `OpenOcdAdaptersParams` 填入已安装包 ID、实际安装 revision、归档摘要、工具 `openocd` 和探测 `swb.reference.openocd.stlink-v2-1`。实物验收接入 ST-LINK/V2.1（`0483:374b`），对照 Windows 设备属性及探针实物记录，拔插验证候选变化，记录 USB 位置及序列号。读取芯片 ID、Flash 几何、写入、独立读回和公开签名分发各需对应证据。 [ST-LINK 上游配置](https://github.com/openocd-org/openocd/blob/v0.12.0/tcl/interface/stlink.cfg) · [Windows USB 实例 ID](https://learn.microsoft.com/windows-hardware/drivers/install/device-instance-ids)

## Windows OpenOCD 芯片与 Flash 复核（AUTO-18／XFER-07）

按探针发现专项组装签名参考包 0.2.0。使用实际官方程序验证配置到达 `SWB_CONFIG_READY`，测试在 `init` 前退出。用签名包的本机 Host 入口复验普通客户端拒绝、安装 revision 冲突、选定探针缺席及来源撤销。固定输入覆盖 512 KiB 和 1 MiB 扇区几何、保护位、错误芯片或容量、重复与缺失读数。竞争相同探针应返回忙，工具退出后的候选位置改变应丢弃观察。

实物使用具备有效 USB 唯一序列号的 ST-LINK/V2.1 和 STM32F40x/F41x 对应档案。先查询 `openocd adapters`，确认只连接一支匹配探针。再写入 `OpenOcdTargetParams` JSON，并运行 `serial-workbench-cli --profile <绝对目录> openocd target --params-json <参数> --json`。参数中 `probe` 是原扫描参数，`adapter` 是用户选定的原样扫描对象。复核芯片 ID、96 位 UID、Flash 容量、各扇区位置和已有保护状态。可用 USB 拔插、不同容量的板和双探针复验拒绝路径。记录调试连接期间设备状态及工具退出，区分配置探测、连接和有效芯片读数。 [STM32F407/F417 芯片文档](https://www.st.com/en/microcontrollers-microprocessors/stm32f407-417/documentation.html)

## Windows OpenOCD 固定固件写入（AUTO-18／XFER-07）

使用带 `enableFlash: true` 的签名目标档案、具备唯一序列号的 ST-LINK/V2.1 和允许擦写的 STM32F40x/F41x 板卡。参考包 0.3.0 对应 1 MiB Flash。只读档案仍可复核目标。确认板卡可暂停、选择的扇区内容可覆盖，并提前保存板卡可恢复状态。

1. 用 `openocd target` 获取当前芯片的探针、IDCODE、UID 和扇区。用 `openocd register --firmware <绝对路径>` 从同一 Host 注册原始 BIN。保留文件引用和字节数。
2. 按 `OpenOcdFlashParams` 填写参数。沿用 `OpenOcdTargetParams` 与实际 IDCODE、UID。起始地址必须是扇区起点，`confirmedByteLength` 用固件字节数，`confirmedEraseEnd` 用覆盖固件的最后一个扇区的排他结束地址。
3. 用 `openocd flash --params-json <参数>` 接纳操作，再用 `openocd status <operationId>` 等待终态。可用 `openocd context --out <新文件>` 和显式请求 ID 保存可恢复的查询上下文。取消使用 `openocd cancel <operationId>`，随后继续查终态和回执。
4. 成功回执应包含 `writeCompleted`、独立读回 SHA-256、`writeVerified` 和 `deviceRevalidated`。核对两次工具退出、芯片身份、确认区间和相邻未选择扇区。操作不会自动复位或启动芯片。中断或失败后复核设备、被擦写区间和回执，再决定恢复动作。

软件验证用 `cargo test --locked -p serial-workbench-host --lib transmission::openocd`。指定的签名工具测试会在未初始化硬件的情况下验证 Flash bank 配置和 Tcl 检查分支。签名工具执行、模拟读回与真板读回分别登记证据。 [OpenOCD Flash 命令](https://openocd.org/doc-release/html/Flash-Commands.html)

## OpenOCD 写入前版本探测（AUTO-18／XFER-07）

用 `cargo test --locked -p serial-workbench-host --lib signed_fixture_writes_then_reads_back_with_a_second_process -- --nocapture` 复验直接写入。签名工具清单保持 `0.12.0`，隔离程序先报告 `0.12.1`。核对只有 `--version` 进程、工作目录未暂存固件、写入未派发且无回执，独立对端的模拟 Flash 原样保留。恢复正确版本后检查先探测，再由不同进程写入和独立读回，并复验损坏读回。

候选 `d53dd4b08da4b6ea275a2154742469d2d35b73fb` 在 Windows x64 通过 11 项 OpenOCD 检查，包含上面的错版本回归。官方 0.12.0 归档及五个 DLL 通过已签安装、版本探测和无设备的固定 Tcl 检查。其 Ed25519 签名和 26 个签名成员均经独立复核，归档 SHA-256 为 `f6d2888c1a0cd29126c3df06d885193742a8255af95322b018d4f3a07e9e863a`。同候选通过 4 项无头 OpenOCD 和 USB DFU 用例，覆盖确认范围、窄窗中止和丢弃晚结果。 [交付 PR #371](https://github.com/YanChao001/serial-workbench/pull/371)

同候选在 Ubuntu x64 从固定源码两次构建出字节一致的 0.12.0 程序，并完成签名 ST-LINK/V2.1 原生 USB 专项。隔离对端记录一次 `[0x08000000, 0x08004000)` 擦除、129 次写入请求和 2 次独立读回请求，核对 257 字节固件、擦除余量和相邻范围。身份不符在擦写前被拒，损坏读回被检出。取消时只写入首个 2 字节，并发 Host 未能预约，随后同一探针成功重试。原始 USB 日志记录的是设备请求，版本输出保存在构建收据。 [Linux USB 工件](https://github.com/YanChao001/serial-workbench/actions/runs/48944778167/artifacts/16604054589)

同候选的 Ubuntu x64 原生工作台用 GTK 选择签名包与固件，两次均回焦，按 Esc 关闭确认时没有派发。重新确认后完成独立烧录操作。原始工件中的 0.4.1 签名包及 13 个成员独立验签和验摘要通过，工具为同一固定 ELF。核对了完整 1 MiB 模拟 Flash、257 字节固件、擦除余量及相邻原值。 [Linux 原生工作台工件](https://github.com/YanChao001/serial-workbench/actions/runs/48944778002/artifacts/16603953773)

同候选在 Windows x64 原生工作台以签名 `swb.test.firmware-openocd` 0.4.1 夹具运行 65,537 字节写入。成功轨迹依次记录版本探测、芯片复核、写入前版本探测、写入及独立读回，进程各自独立。取消场景在写入阶段结束，撤权后候选清空。系统选择器回焦、擦除范围和读回摘要均通过。 [Windows 原生工作台工件](https://github.com/YanChao001/serial-workbench/actions/runs/48944777807/artifacts/16603344711)

## Linux OpenOCD 探测与写入读回（AUTO-18／XFER-07）

Ubuntu 22.04 x64 构建候选 `eb5ed4bf08ab5e1ee0ff403d3fcf58540d293f10` 以固定 0.12.0 源码在两个不同目录构建。两个 ELF 逐字节一致，长度 3,679,512 字节，运行时依赖 libc 和系统 libusb。签名参考脚本核对该产物的长度与 SHA-256，并保留 OpenOCD 与随附 JimTcl 的许可。 [构建收据](https://github.com/YanChao001/serial-workbench/actions/runs/48591886169/artifacts/16427895182) · [签名输入](../../packages/plugin-sdk/examples/reference-openocd/build-inputs.json)

候选 `58622a6e00fb7f8991b00f2e354049976f6ddf23` 通过 Windows 的 10 项 OpenOCD 与 6 项 DFU 回归、Linux DFU 的写入、损坏读回与取消，以及四项无头工作台交互。原版 Windows 上游材料通过新的单平台签名流程。工作台保留校验结论与探针复核状态，任务回执保留完整摘要。 [Windows 回归](https://github.com/YanChao001/serial-workbench/actions/runs/48593551032/artifacts/16427559903) · [Linux DFU 回归](https://github.com/YanChao001/serial-workbench/actions/runs/48593570353/artifacts/16429380516) · [交付 PR #349](https://github.com/YanChao001/serial-workbench/pull/349)

`runtime_preflight_suite=linux-openocd` 定向预检用隔离 USB 总线上的 ST-LINK/V2.1 对端运行签名工具。Host IPC 覆盖映射到 USB 拓扑的探针发现、芯片身份复核、确认范围、实际写入、独立读回、读回损坏和取消后的重新预约。对端记录收到的范围，并保留独立 Flash 映像供验收比对。实物板卡和正式分发另行取证。 [预检脚本](../../scripts/ci-linux-openocd.sh) · [ST-Link 对端](../../crates/host/tests/support/dummy_usb_stlink.c) · [Host 用例](../../crates/host/tests/support/openocd_peer.rs)

候选 `29b7a08d30b58875dedf410d3b61990010ece2e2` 在 Ubuntu x64 通过五项探针与目标校验及三个隔离 USB 场景。成功场景写入并独立读回 257 字节，核对 16 KiB 擦除范围和相邻 Flash；错误芯片在擦除前被拒绝，故意损坏读回触发 `TOOL_WRITE_UNVERIFIED`。取消场景在首个 2 字节写入后暂停，第二个 Host 收到 `DEVICE_BUSY`，取消后原 Host 重新提交并完成读回。验收工件包含候选提交、签名包摘要、三个场景的 Flash 映像和 USB 操作轨迹。 [Linux USB 验收工件](https://github.com/YanChao001/serial-workbench/actions/runs/48598029085/artifacts/16428919448)

候选 `089e74577c0e2c6a25ed117afd4d09203e22d103` 通过 Linux 与 Windows 原生工作台复验。Linux 在隔离 X11 桌面用 GTK 选择签名包和 257 字节固件，分别核对回焦。确认窗初始焦点为取消，Esc 关闭时 Host 没有新增烧录操作。提交后工作台显示写入已验证，Host 发布唯一成功终态。下载的 1 MiB Flash 工件与签名收据独立核对通过，USB 轨迹覆盖 16 KiB 擦除与 257 字节写入，两次独立读请求共取回 257 字节，擦除范围外字节保持初值。Windows 同候选通过 65,537 字节写入、独立读回和中途取消，并核对独立的写入和读回进程及工作台回焦。两平台在确认窗稳定后保留截图。 [Linux 原生工件](https://github.com/YanChao001/serial-workbench/actions/runs/48617463694/artifacts/16439504200) · [Windows 原生工件](https://github.com/YanChao001/serial-workbench/actions/runs/48617455164/artifacts/16439152717) · [交付 PR #351](https://github.com/YanChao001/serial-workbench/pull/351)

候选 `094ce1a13cc3f145bfb69137e33cffc9d02a8dca` 使用锁定的 Ubuntu GCC `11.4.0-1ubuntu1~22.04.4` 在两个独立目录重建。ELF 长度 3,679,512，摘要为 `ecd3f07f7eca787bf1a184e2cfcbe9e496ed59e2a14cf5a9003ac4e493c08836`。签发的 OpenOCD 扩展版本为 0.4.1，封存映像通过实际 Host 的 ST-LINK 探测、写入和读回、读回损坏、取消及重新预约。 [OpenOCD 原始工件](https://github.com/YanChao001/serial-workbench/actions/runs/48933495329/artifacts/16599736487) · [签发输入](../../packages/plugin-sdk/examples/reference-openocd/build-inputs.json)

同一候选的隔离 X11 工作台通过两次真实 GTK 选择、回焦和 Esc 取消确认。实际提交后，Host 在没有串口会话的情况下只结算一次成功。对端轨迹和独立 1 MiB Flash 复核了 257 字节写入和读回、16 KiB 擦除范围及邻区初值。桌面加载的 0.4.1 签名包内 ELF 与新锁一致。 [Linux 原生工作台工件](https://github.com/YanChao001/serial-workbench/actions/runs/48933640563/artifacts/16598578674)

## Linux 烧录失联后的串口隔离（AUTO-18／XFER-07）

以 Linux x64 的 `linux-tty0tty` 定向预检运行同一 profile 的真实 Host IPC 场景。签名探针通过私有 Unix socket 报告身份，随后停在第一次打开目标串口之前。验收进程确认旧 Host 已停止，强制结束实际监护及 Host，核对探针仍在运行。新 Host 的实例代次递增，重新枚举得到新的目录标识。查询旧操作得到 `Unknown`，旧请求被拒绝且签名工具未再次启动。提交目标的普通连接，预期 `TOOL_EXIT_UNCONFIRMED` 且独立对端无新增字节。随后连接不同可靠身份的 `/dev/tnt2`，通过 `/dev/tnt3` 核对实际收发。 [崩溃用例](../../crates/host/tests/tool_handoff.rs) · [预检脚本](../../scripts/ci-tty0tty.sh)

同一套件保留签名工具正常交还、失败和取消的实际串口验收。SQLite 回归在不同 Store 实例重开，核对同一启动身份或未知身份时保留预约、有可信新启动身份时清理、损坏记录保护，以及活跃预约期间的旧格式保护。真实系统重启和板卡继续取证。 [持久预约测试](../../crates/host/src/storage/serial_tool_guards.rs)

候选 `e50b95d9e9bc2798324c10da75f4d5072f562d40` 在 Ubuntu 22.04 x64 通过预约已提交后的双故障验收。日志确认旧操作保持未知、原样重发被拒、目标对端收到零字节，而不同端点的独立对端收到 3 字节。同候选通过签名夹具及 AVRDUDE、esptool、BOSSA 的正常交还、失败或取消回归。 [Linux 原始工件](https://github.com/YanChao001/serial-workbench/actions/runs/48632703505/artifacts/16450241993) · [交付 PR #354](https://github.com/YanChao001/serial-workbench/pull/354)

Windows x64 同一候选通过 Host IPC、烧录配方、DFU 和 OpenOCD 的定向回归。 [Windows 原始工件](https://github.com/YanChao001/serial-workbench/actions/runs/48632692552/artifacts/16451016894)

本用例的故障断点在预约提交之后。SQLite 事务在提交中断、回滚日志尚待处理时，按独立启动场景复验。 [Host 数据库提交中断恢复](./host.md#host-数据库提交中断恢复sess-06)

## macOS 受控烧录进程前置验收（AUTO-18／XFER-07）

在 GitHub 托管的 Apple Silicon 和 Intel macOS 上分别运行 `macos-tool-owner`。使用普通用户运行独立 C 夹具。先确认普通探针能创建并回收直接子进程，再仅为受限探针设置 `RLIMIT_NPROC` 软硬上限为零。要求 `fork`、`vfork`、`posix_spawn` 返回 `EAGAIN`，普通用户提高硬上限返回 `EPERM`。最终核对协调进程的上限保持原值。 [运行方式](../testing.md#持续集成) · [工具探针](../../crates/host/tests/support/macos_tool_owner_probe.c)

独立监护进程用私有管道接收取消或 Host 断开，按直接子进程的 PID 回收并发布退出状态。自然退出场景先让工具输出伪终态并保持运行，核对监护进程尚未发布收据，然后允许工具以状态 23 退出。取消、超时和 Host 替身实际被 `SIGKILL` 三种场景均须观察到同一直接子进程被 `SIGKILL` 并由 `waitpid` 回收。工件保留源码提交、系统版本、编译器、两份原生 Mach-O 的架构及每个场景的结果。 [监护夹具](../../crates/host/tests/support/macos_tool_owner_preflight.c) · [预检入口](../../scripts/ci-macos-tool-owner.sh)

Intel macOS 15.7.9 在 `9d89bdf9c8a88f46fac8b820f886825e43814348` 通过。Apple Silicon macOS 26.7.3 在 `58fb85781aa1d0059d28c4d6fbf5d0e7c23fa131` 通过。备用运行只调整 CI 的 runner 和并发分组，编译及执行脚本与探针源码一致。两个工件均核对了原生架构、子进程创建限制及四种进程回收结果。 [Intel 工件](https://github.com/YanChao001/serial-workbench/actions/runs/48627639670/artifacts/16444659315) · [Apple Silicon 工件](https://github.com/YanChao001/serial-workbench/actions/runs/48629285662/artifacts/16445679274)

这份证据适用于固定探针的直接子进程限制和回收。正式 Host 接入前还需验证签名映像身份、监护进程意外退出及 Host 重启后的设备隔离。最低支持系统 macOS 14、原生烧录、实物板卡和正式分发分别验收。

## macOS 签名串口配方（AUTO-18／XFER-07）

在独立托管环境用普通用户为 Apple Silicon 和 Intel 分别运行 `macos-signed-serial` 专项。实际 Host 安装、信任并启用签名夹具包，通过串口配方写入由独立端持有的原生 PTY。核对固件字节、子进程限制、取消后的工具退出与串口交还。另核对未强化 Mach-O 交接拒绝时原会话仍可发送，以及内核签名身份不匹配时工具代码未运行。Host 在工具运行期间意外退出后，同一个 profile 重启须保留原串口预约和未知终态，另一条端点仍可传输。开机 UUID、活动预约数据库格式及回滚恢复另用 Host 单元测试复验。 [专项运行方式](../testing.md#持续集成)

候选 `b7ab4320` 已在 Intel macOS 15.8.3 和 Apple Silicon macOS 15.8.2 通过。Apple Silicon macOS 26.7.3 的 `118a1a61` 复验使用同一产品源码，CI 临时选择对应执行器。三组实际交接均核对 8 字节写入和读回，确认工具不能创建子进程，取消及 Host 意外退出后均完成回收。重启后原设备仍受预约保护，另一条端点传输 3 字节。每组另通过 17 项签名解析、开机 UUID、预约表和 SQLite 回滚恢复检查。 [Intel 原生收据](https://github.com/YanChao001/serial-workbench/actions/runs/48656217121/artifacts/16460156899) · [Apple Silicon macOS 15 收据](https://github.com/YanChao001/serial-workbench/actions/runs/48656230727/artifacts/16472687222) · [Apple Silicon macOS 26 收据](https://github.com/YanChao001/serial-workbench/actions/runs/48683205314/artifacts/16473896443)

macOS 26 的前一轮发现签名预留区残留旧页哈希，已按 SuperBlob 声明长度修复误拒。回归覆盖非零尾部、越界索引和跨界子结构。原始诊断保留原生编译器、加载命令、签名信息和测试映像。 [诊断产物](https://github.com/YanChao001/serial-workbench/actions/runs/48655455397/artifacts/16459663526) · [XNU 签名边界](https://github.com/apple-oss-distributions/xnu/blob/xnu-12377.121.6/bsd/kern/ubc_subr.c)

正式工具包、最低支持系统、真实板卡烧录和发行仍需各自验收。

固件格式变更候选 `563d8c792edb13134b0b9cb71ac78fc35198ee9c` 在两种架构各通过 17 项 Host 检查及 3 项签名串口原生 PTY 用例。实际核对 8 字节写入、独占归还、取消、内核映像拒绝及 Host 意外退出后的预约隔离。Windows 验收候选 `97ebf123` 在此基础上只迁移 Windows 专用测试的夹具调用。 [Apple Silicon 原生工件](https://github.com/YanChao001/serial-workbench/actions/runs/48936112182/artifacts/16600422284) · [Intel 原生工件](https://github.com/YanChao001/serial-workbench/actions/runs/48936114704/artifacts/16600958034)

## macOS AVRDUDE 签名参考包（AUTO-18／XFER-07）

在普通用户的托管 macOS 环境为 Apple Silicon 和 Intel 分别运行 `macos-avrdude` 专项。从固定 AVRDUDE 8.2 提交构建工具，校验源码和许可证摘要，使用 Xcode 16.4、系统动态库及强化运行时签名。两处独立构建目录的可执行文件、配置和构建摘要须完全一致，最终签名包只接收已登记的产物摘要。 [固定构建输入](../../packages/plugin-sdk/examples/reference-avrdude/build-inputs.json) · [构建脚本](../../packages/plugin-sdk/examples/reference-avrdude/build-macos.mjs)

安装并信任该签名包，经实际 Host 和原生 PTY 执行 Uno／Optiboot 配方。独立对端核对两页共 256 字节、读回损坏和第二页确认前取消。比较已写页、保留区、进度及回执，再验证同一会话的新代次可发送。收据保存在 `artifacts/runtime-preflight/macos-avrdude/`，含候选与系统版本、工具链、两轮构建、签名包及 Host 用例日志。最低支持系统、真实 Uno 板卡和正式分发继续验收。

2026-12-11，候选 `7e428edf` 在 Apple Silicon macOS 15.8.3 和 Intel macOS 15.7.9 各通过三项实际工具用例。两处构建的产物逐字节相同。成功和损坏场景各写入 256 字节，取消场景只提交第一页的 128 字节，三个场景均交还原串口并完成后续发送。 [Apple Silicon 收据](https://github.com/YanChao001/serial-workbench/actions/runs/48689239586/artifacts/16476034783) · [Intel 收据](https://github.com/YanChao001/serial-workbench/actions/runs/48689244467/artifacts/16476433685) · [交付 PR #357](https://github.com/YanChao001/serial-workbench/pull/357)

同一候选还通过两架构的签名串口监护回归，涵盖错误映像拒绝、取消回收、设备交还、Host 异常退出后的隔离、预约与数据库恢复。 [Apple Silicon 回归](https://github.com/YanChao001/serial-workbench/actions/runs/48690147424) · [Intel 回归](https://github.com/YanChao001/serial-workbench/actions/runs/48690153998)

## macOS BOSSA 签名参考包（AUTO-18／XFER-07）

在普通用户的托管 macOS 环境为 Apple Silicon 和 Intel 分别运行 `macos-bossac` 专项。沿用 Windows、Linux 的固定 BOSSA 提交，由 Xcode 16.4 编译 POSIX 串口与 macOS 端口枚举实现。构建器核对源码、许可证、目标架构、系统动态库及强化签名，并比较两处独立目录的产物。签名包只接收已固定摘要的本机工具。 [固定输入](../../packages/plugin-sdk/examples/reference-bossac/build-inputs.json) · [构建脚本](../../packages/plugin-sdk/examples/reference-bossac/build.mjs) · [共用签名检查](../../scripts/macos-tool-build.mjs)

专项经实际 Host 安装、信任并启用签名参考包，复用 Linux 的独立 SAM-BA 对端，在原生 PTY 上执行 Due 配方。测试构建仅向目标 PTY 登记固定 Due 测试身份，仍核对两个端点的实际节点及归属。成功场景拒绝不足 512 KiB 的擦除确认后继续用原会话发送，再核对两片擦除、377 字节固件、末页 135 字节填充、两页读回与启动请求。另覆盖读回损坏和第二页确认前取消，三种终态均须交还原会话并用新代次发送。 [原生 Host 用例](../../crates/host/tests/support/macos_serial_peer.rs) · [SAM-BA 对端](../../crates/host/tests/support/sam_ba_peer.rs)

收据保存在 `artifacts/runtime-preflight/macos-bossac/`，包含候选与系统版本、工具链、两轮构建、Mach-O 签名、签名归档、路径拒绝检查、Clippy 和三个 Host 用例。共用签名步骤与交接测试的改动同时复验两架构 AVRDUDE。最低支持系统、真实 Due 的 USB 桥复位、重新枚举、烧录后启动、原生工作台操作和正式市场分发继续验收。

2026-12-11，候选 `6673f505` 在 Apple Silicon macOS 15.8.2 和 Intel macOS 15.8.3 各通过三个实际工具用例、路径检查及 Host tests/examples 严格 Clippy。两处独立构建产物逐字节一致。成功与损坏场景各写入 377 字节，取消时只提交第一页的 256 字节。成功场景还核对了末页的 135 字节填充，两种失败都没有启动请求。三个场景交还同一会话后均发送 3 字节。 [Apple Silicon 收据](https://github.com/YanChao001/serial-workbench/actions/runs/48696235787/artifacts/16478648177) · [Intel 收据](https://github.com/YanChao001/serial-workbench/actions/runs/48696243256/artifacts/16479377256) · [交付 PR #358](https://github.com/YanChao001/serial-workbench/pull/358)

首轮严格 Clippy 在实际写入前检出 Mac 专属写法及共享辅助函数的作用域问题。修正后沿用原有断言通过复验，未放宽告警。 [首轮诊断](https://github.com/YanChao001/serial-workbench/actions/runs/48693981210/artifacts/16478383627) · [辅助函数诊断](https://github.com/YanChao001/serial-workbench/actions/runs/48695334202/artifacts/16480020021)

同一候选在两架构各通过三项 AVRDUDE 实际工具用例，以及三项通用签名串口用例。每架构另通过 17 项签名解析、开机 UUID、预约与数据库回滚恢复检查，核对错误内核身份时工具没有运行、Host 意外退出后回收工具，以及重启后原目标保持隔离、无关端点仍可发送。 [AVRDUDE Apple Silicon 回归](https://github.com/YanChao001/serial-workbench/actions/runs/48697442839/artifacts/16480690043) · [AVRDUDE Intel 回归](https://github.com/YanChao001/serial-workbench/actions/runs/48697454921/artifacts/16480356580) · [监护 Apple Silicon 回归](https://github.com/YanChao001/serial-workbench/actions/runs/48697449136/artifacts/16479233542) · [监护 Intel 回归](https://github.com/YanChao001/serial-workbench/actions/runs/48697460634/artifacts/16479088304)

## 工作台烧录配方发现与确认（AUTO-18／XFER-07）

**键盘确认。** [受控烧录回归](https://github.com/YanChao001/serial-workbench/pull/1222)覆盖串口、USB DFU 和 OpenOCD 共用的确认框。按住 Enter 打开确认框，焦点先到「取消」。按 Tab 到「开始烧录」，重复按键不得取消或开始。松开再按 Enter 才能提交一次。按 Esc 应返回「确认烧录」，提交次数保持为零。输入法组合期间的回车不能确认。

**烧录回执。** 任务结束后展开回执，按操作 ID 核对工具、包与配方、固件字节数、确认擦除范围和固件 SHA-256。改选工具或偏移后回执保持原值。串口交还后核对重开的会话 ID 和代次。交还失败时保留交还错误码，不能显示已交还。分别模拟写入已校验但重开失败、工具失败后重开也失败，核对校验状态和两个阶段各自的错误。所有权未知时不沿用回执中的重开代次。工具启动后取消且未确认写入时，提示核对设备内容。[#1511](https://github.com/YanChao001/serial-workbench/pull/1511)

USB DFU 和 OpenOCD 对照写入、读回退出码和两份摘要。USB DFU 核对 VID:PID、USB 路径和序列号。重新扫描改选同序列号的另一设备后，旧回执仍显示原路径。OpenOCD 核对提交时确认的芯片 UID，同一探针换板后旧回执仍显示原 UID。取消或退出未知时，目标身份不能证明写入成功。退出码均为 0 但摘要不同时仍须提示读回不符。未返回的字段留空不推断，工具退出未知时保留占用提示。确认范围仅代表授权范围，取消后不能据此推断写入量。

**更换工具与文件。** USB DFU 和 OpenOCD 按包 ID、归档摘要、工具 ID 与探测配方 ID 保留当前选择。刷新换序或仅安装修订变化不得改变工具。原项移除或同名包替换后手动重选，再扫描设备。核对刷新不自动探测、读取芯片或提交，键盘焦点留在刷新按钮。用 `pnpm test:ui e2e/browser/usb-dfu.spec.ts e2e/browser/openocd.spec.ts` 验证同名替换、焦点和 375 像素下选中项完整显示。[#1508](https://github.com/YanChao001/serial-workbench/pull/1508) 确认框同时核对工具名称、版本、包与配方、设备、文件和擦除范围。

**停止等待。** [#1765](https://github.com/YanChao001/serial-workbench/pull/1765) [USB DFU](../../e2e/browser/usb-dfu.spec.ts) 和 [OpenOCD](../../e2e/browser/openocd.spec.ts) 分别延迟设备扫描、探针扫描和芯片读取。用回车、鼠标和空格停止等待，焦点回到扫描入口。旧目标不能用于烧录，工具仍可能在后台运行。手动重扫后释放旧应答，旧设备、旧芯片编号或错误都不能替换新结果。焦点在停止按钮时，扫描自行完成也要回到扫描入口。

**扫描与目标切换。** 用上面的两组无头场景延迟扫描返回。按 Enter 启动后焦点留在扫描按钮，等待时显示忙碌状态，重复按 Enter 或空格不新增请求。DFU 换工具后的旧扫描、OpenOCD 重扫前的芯片读取都不得覆盖当前目标。[#1509](https://github.com/YanChao001/serial-workbench/pull/1509)

USB DFU 切换目标或重新扫描时清空文件，起始地址恢复配方基址，即使设备序列号相同或重选原路径也须重新选取文件。文件选择尚未返回时切换目标，旧选择结束后应仍为空且确认不可用。

**退出选取与重试。** [#1766](https://github.com/YanChao001/serial-workbench/pull/1766) [串口固件](../../e2e/browser/firmware.spec.ts)替换文件时停止等待，显示保留的原文件名。若系统文件窗口仍打开，先关闭再重选。新选取未完成时放回旧错误，文件不清空，确认仍不可用。[USB DFU](../../e2e/browser/usb-dfu.spec.ts)切换目标后立即可重新选择，无需等旧文件返回。[组件](../../src/features/workbench/firmware-review.test.tsx)核对取消离开面板后旧选择不能覆盖新文件。窗口关闭与原生焦点另验。

**替换固件。** 三种模式共用文件选择。用 `pnpm test:ui e2e/browser/firmware.spec.ts` 延迟文件返回。等待时显示选择状态，保留按钮焦点，不能重复打开或进入烧录确认。取消选择保留原文件。替换失败或文件来自其他 Host 时清空旧文件，按窗口权限、文件访问或主机不符提示处理，保留错误码。重新选取成功后清除提示。[#1510](https://github.com/YanChao001/serial-workbench/pull/1510)

**串口刷新。** 运行 `pnpm test:ui e2e/browser/firmware.spec.ts -g "refresh before flashing"`。模拟查询失败后重试，返回前不能提交。修订 10 只换序，核对默认工具、已选固件、偏移和刷新按钮焦点。再次选择文件时，令修订 11 移除配方或替换同名归档。重选后再返回旧文件，文件应为空，偏移归零。换包后重新选择文件，取消确认仍未启动，再确认只提交一次新摘要和修订 11。

**串口烧录前核对。** 用两个显示名称和工具版本相同的包，令包 ID 互为前缀并提供同一完整配方 ID。按包和配方区分选项。确认框核对目标端口、工具 ID 与版本、包与配方、固件文件名与字节数、实际确认的擦除范围。固件大小不等于擦除长度。同名端口须能区分。默认聚焦取消，Esc 返回且不提交。确认后只提交一次所选包的归档与配方。切换两个均接受 `0x1000` 偏移的配方，再切回原配方，每次都应清空文件、偏移归零并禁用确认。切换前尚未返回的文件选择不能回填，重新选取前提交次数为零。交还后仅在包 ID、配方 ID 和归档摘要均未变时恢复偏移，文件须重选。移除原配方或同名包更换归档后须主动重选，偏移归零。

**AUTO-18 软件验收通过。** [Windows x64 原生预检](https://github.com/YanChao001/serial-workbench/actions/runs/49840061147)在 `8c570ba9` 使用同一桌面和 Host，核对 [原生收据](https://github.com/YanChao001/serial-workbench/actions/runs/49840061147/artifacts/17019797755)中 `native-firmware-lifecycle.json` 的两个程序摘要与 `candidate.json` 一致。Hex 和 Percent 分属两个签名来源。Hex 1.0.0 校验成功，Percent 1.0.0 返回 `TOOL_FAILED`，同源升级至 2.0.0 后取消。三次交还后均有一条发送和一条接收。停用后只剩升级配方，撤权后列表为空，两包均卸载。

同版 Host 的 `transmission::tool_handoff`、`device::serial::handoff_tests` 和 `storage::serial_tool_guards::tests` 在 Windows 通过 11 项，覆盖写入结算、取消、身份变化、失联隔离和持久预约。进程双故障见下方链接。新增失联提示由 [#813](https://github.com/YanChao001/serial-workbench/pull/813) 的无头用例验证。真实板卡、系统重启和各配方分发另验。

用 `pnpm test:ui e2e/browser/firmware.spec.ts e2e/browser/usb-dfu.spec.ts e2e/browser/openocd.spec.ts --workers=1` 复验失联提示。仅有 `unknown` 时提示核对结果。回执含 `ownershipUnconfirmed` 时按实际工具标明串口、USB 设备或调试探针仍被保留。即使读回一致，也不能据此报告设备已交还。页面只显示回执，资源隔离另按 [Host 失联验收](#linux-烧录失联后的串口隔离auto-18xfer-07)核对。

交付候选通过 Windows 隔离 Host 4 项、无头 Chromium 8 项及相关 Vitest 1,228 项。 [交付 PR #171](https://github.com/YanChao001/serial-workbench/pull/171)

无头 Chromium 使用两种配方摘要模拟桌面命令，从实际文件传输菜单进入烧录页签。核对宽窗英文的范围确认与验证回执，窄窗中文的长文件名、取消和串口交还。核对未对齐的偏移禁用提交、确认层初始焦点为取消，以及关闭面板或丢失接纳回执后仍用原请求 ID 查询终态。测试截图位于 `artifacts/browser-firmware-recipes-final`。

```sh
pnpm test:ui e2e/browser/firmware.spec.ts e2e/browser/device-files.spec.ts --output=artifacts/browser-firmware-recipes-final
cargo test --locked -p serial-workbench-host --lib tool_handoff -- --test-threads=1
```

隔离 Windows Host 使用实际签名安装和模拟独占串口。核对本机控制可查配方、普通客户端和旧会话代次不可查询、停用或来源撤销后配方消失。观察烧录、取消及交还回执时绑定原请求与会话代次。原生生命周期专项另用同一版桌面及 Host，真实选择本地安装包及固件文件，并记录两个独立来源的签名指纹。

通过隔离 Windows CI 的 `windows-firmware` 目标运行 `pnpm e2e:build --firmware-fixture` 与 `pnpm test:e2e --interactive --skip-build --firmware`。核对两个签名包的安装、启用、回显进度、失败或取消后的端口交还、同源升级、停用、撤销及卸载。工具夹具读取确切固件字节并尝试独占同一个模拟设备句柄。每次交还后从原工作台写入并核对回显。安装恢复占用接纳名额时，按同一安装摘要和未派发的忙回执限时复查。共享 Node 仍持有待卸载包的代码时，检查已派发的忙回执并保留已安装快照，然后使用同一个 Host 二进制与隔离配置重启，确认旧进程退出和新代次，再复验卸载。产物保存签名来源和输入摘要、`native-firmware-lifecycle.json`、Host 日志及原生窗口截图。真实板卡、正式工具包和公开市场仍按各自交付范围验收。 [原生预检](../testing.md#持续集成)

Windows x64 原生专项在候选 `f5b0b478` 上通过。两个独立签名的工具分别解析十六进制地址和百分比。原生工作台经过确认、校验通过、工具退出失败和 42% 时取消，工具分别核对 8 字节输入，三次交还后各收发一次。同源升级保留启用和信任，停用与撤销分别移除对应配方，两包最终卸载。同一 Host 实例完成全场景。收据记录未派发的暂时忙、两次卸载操作 ID、桌面和 Host 摘要及来源公钥指纹。 [原生专项产物](https://github.com/YanChao001/serial-workbench/actions/runs/46731795184/artifacts/15532784665) · [交付 PR #172](https://github.com/YanChao001/serial-workbench/pull/172)

取消回执回归用 `pnpm exec vitest run src/features/workbench/use-firmware-task.test.tsx src/pages/overview.test.tsx`，共通过 64 项。用可控返回顺序核对取消时立即采用已完成回执，以及轮询先收到终态时忽略晚到的取消异常。用 `pnpm test:ui e2e/browser/firmware.spec.ts e2e/browser/usb-dfu.spec.ts e2e/browser/openocd.spec.ts` 通过 7 项 Chromium 工作台验收，覆盖收据丢失恢复、取消等待和设备交还的界面反馈。本次使用模拟 Host 回执，实机和正式分发仍按各专项验收。 [交付 PR #257](https://github.com/YanChao001/serial-workbench/pull/257)

配方发现和交接的系统范围通过 `host-ipc` 专项核对。安装、启用并信任一份目标匹配的签名夹具后，支持受监督执行的平台应返回对应配方摘要。其余平台返回同一安装修订的空列表。通过真实 IPC 核对本机控制客户端可查询配方，普通客户端无权查询或交接，缺少执行者的平台在接纳操作前报告能力不可用。每次拒绝后用原会话代次继续发送并核对字节回执。这个专项覆盖平台能力与权限边界，实际工具和板卡沿用上面的生命周期验收。 [预检入口](../testing.md#持续集成)

候选 `24ba5ac0` 在 Windows 本机用隔离 profile 和模拟独占端口执行 `cargo test --locked -p serial-workbench-host --lib transmission::tool_handoff_sim_tests:: -- --test-threads=1`，两项通过。复验签名配方执行和校验、取消、真实终态记录、原串口交还及重连权限撤销。日志保存在 `.cache/serial-tool-platform-gate-20261209-131611/windows-signed-lifecycle.log`，SHA-256 为 `b0439578323a29f65b735539f38307193f5860eabc31d9745168d84dca35412a`。 [交付 PR #341](https://github.com/YanChao001/serial-workbench/pull/341)

同一候选的 Linux 和 Apple Silicon IPC 回归发现，入口的旧平台判断先于本机控制授权，普通客户端收到 `UNSUPPORTED_CAPABILITY`。旧判断也会拦截配方查询。后续候选移除这处分支，接纳调用在验证本机控制身份后复用执行能力检查，配方查询沿用统一的列表服务。 [Linux 首次结果](https://github.com/YanChao001/serial-workbench/actions/runs/48235012291) · [Apple Silicon 首次结果](https://github.com/YanChao001/serial-workbench/actions/runs/48235016432)

修正候选 `33a227d0aa0fc501e3bf13240bc9b5c9ae022135` 本机通过 5 项串口交接单元测试和 1 项真实 IPC 测试。Windows x64、Linux x64、Apple Silicon 和 Intel Mac 的 `host-ipc` 定向步骤通过。逐一核对同一提交的 `tool-handoff-recipes.log` 与 `tool-handoff-ipc.log`，两项各实际执行一次并通过。 [Windows 收据](https://github.com/YanChao001/serial-workbench/actions/runs/48235980328/artifacts/16252374940) · [Linux 收据](https://github.com/YanChao001/serial-workbench/actions/runs/48235965888/artifacts/16251389581) · [Apple Silicon 收据](https://github.com/YanChao001/serial-workbench/actions/runs/48235970706/artifacts/16252680356) · [Intel 收据](https://github.com/YanChao001/serial-workbench/actions/runs/48235975450/artifacts/16252886113)

同一候选在隔离 Windows 原生桌面完成两份签名包的安装和配方发现。用例仍按旧结构查找「选择固件」按钮的可见文本，在文件选择前超时。原生截图确认新控件显示文件输入框与图标按钮，测试统一按共享控件的可访问名称定位。 [原生首次收据](https://github.com/YanChao001/serial-workbench/actions/runs/48236087916/artifacts/16252706105)

修改原生定位器后，本机 Web 预览构建和 `pnpm test:ui e2e/browser/firmware.spec.ts e2e/browser/usb-dfu.spec.ts e2e/browser/openocd.spec.ts --workers=1` 的 7 项 Chromium 场景通过。覆盖选择固件、审阅实际擦除范围、取消、操作接纳和交还反馈。浏览器场景使用 Host 夹具。

候选 `2cba006a3aa13c4e89e5ab9dbb9b49ff56f7b841` 通过隔离 Windows 原生双签名包复验，产品及 Host 定向测试代码与 `33a227d0` 一致。两份独立签名来源通过实际原生选择器安装和启用。签名配方分别完成写入校验、工具失败和取消，三次都核对了实际 8 字节输入、擦除范围及串口交还，交还后各记录一笔 TX 和一笔回显。复验同源升级、停用、撤销和卸载。原生收据 `native-firmware-lifecycle.json` 的 SHA-256 为 `93e71b55af71380d1f066951a224df600a78be44195d96ffd27aa9517bee9284`。板卡与正式市场分发继续按各工具验收。 [原生复验收据](https://github.com/YanChao001/serial-workbench/actions/runs/48237555337/artifacts/16252873832)

Linux 候选 `e17c3b0a` 通过 Ubuntu `host-ipc` 专项。真实进程断言确认回收已另建会话的后代后才报告终态、控制管道关闭后停止运行中的工具、拒绝未封存映像，以及独立转发 stdout 和 stderr。签名配方发现和真实 IPC 拒绝两项各执行一次并通过。独立串口专项首次在工具启动前退出，测试改用正式 Host 初始化程序创建配置及身份钉扎，并保留启动诊断。 [Host 收据](https://github.com/YanChao001/serial-workbench/actions/runs/48242395354/artifacts/16255321999) · [串口专项首次结果](https://github.com/YanChao001/serial-workbench/actions/runs/48242400971)

候选 `e07c29e6` 的签名测试工具已完成写入校验，原生串口在交还阶段收到 `DISCOVERY_STALE`。交接改为使用同次扫描的原生目录。候选 `bd9f7302` 通过 Windows 目录回归和 5 项交接单元测试，以及 Linux 4 项进程监护、配方发现和真实 IPC 拒绝。Linux 原生串口已成功交还。测试客户端缺少新会话的内容读权限，未能检查发送回执中的字节。夹具随后只对新会话补授 `content.read`。 [目录失败收据](https://github.com/YanChao001/serial-workbench/actions/runs/48245195751/artifacts/16256546443) · [Linux Host 收据](https://github.com/YanChao001/serial-workbench/actions/runs/48246088593/artifacts/16255734902) · [交还后回执检查](https://github.com/YanChao001/serial-workbench/actions/runs/48246095094/artifacts/16256213336)

候选 `30cdf9a2fffacf5b4133b3e207bd5d7ec1e484cc` 在 Ubuntu x64 通过独立 `tty0tty` 专项。正式 Host IPC 接纳签名测试配方，工具校验并写出 29 字节，串口交还后 Host 以新会话发送 3 字节。独立对端确认字节与顺序，Host 正常退出，卸载驱动后目录复验通过。隔离构建只为实际 `tty0tty` 端点提供测试身份。`tty0tty-native.log` 的 SHA-256 为 `3a21be8fdd32ed0bee348fbfeae83bdd7bd9e41af59573d738fd96b086b54840`。官方 Linux 工具实际执行、板卡、其余适用平台和正式签名分发继续验收。 [原生串口收据](https://github.com/YanChao001/serial-workbench/actions/runs/48246748470/artifacts/16256549140) · [交付 PR #342](https://github.com/YanChao001/serial-workbench/pull/342)

## 五种烧录工具的离线市场整理（AUTO-18／XFER-07）

Windows x64 在宿主检出 `405e7855` 和市场快照 `4b5f2e29` 上，用实际参考归档验证 esptool 0.2.0、AVRDUDE 0.1.0、BOSSA 0.1.0、dfu-util 0.2.0 和 OpenOCD 0.3.0。按[市场候选整理](../development.md#整理市场发布候选)使用一次性目录签名。匹配协议和运行时的五个版本均可检索，其他运行时的版本被筛除。先后整理序号 1 和 2，逐字节核对签名目录和全部归档，确认低序号、同序号换内容及包签名来源不匹配均被拒绝，失败时无候选残留。

本机收据位于 `.cache/firmware-market-offline-GNjihY/verification.json`，SHA-256 为 `aea910bee2bb95f7845e8c3f0295c513db02c65d8db195f272bae2f65c0130f9`，记录原包摘要、目录和整理器摘要。公开 HTTPS 安装、正式签发与板卡仍按适用专项验收。 [验收 PR #258](https://github.com/YanChao001/serial-workbench/pull/258)
