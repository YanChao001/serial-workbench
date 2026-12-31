# 安装、升级与发行

[专项验收目录](../acceptance.md) · [测试环境](../testing.md) · [需求账本](../feature-status.json)

按任务进入[默认离线](#默认离线sec-01)、[许可核对](#许可清单sec-06)、[更新与安装确认](#更新与安装确认)、[Windows 套件切换](#windows-套件切换)、[Windows 断网实装](#windows-断网实装)、[Linux 与 macOS 离线安装](#linux-与-macos-离线安装)、[安装版配对](#安装版配对)、[安装后参考测试](#安装后参考测试)或[发行候选检查](#发行候选检查)。

## 默认离线（SEC-01）

2026-12-22 在 Windows x64 的 `c6a9c676` 上运行 `pnpm test:browser e2e/browser/smoke.spec.ts e2e/browser/update-notes.spec.ts -g "@cold-start|configured update server" --workers=1 --retries=0`，无头 Chromium 三例通过。全新浏览器打开并刷新工作台、设置和插件页，未发现跨源请求或 WebSocket 连接。模拟桌面配置更新源后，默认启动 3.5 秒内检查 0 次，主动开启后 7 秒内只检查 1 次。

上述结果覆盖前端请求和模拟桌面调用。原生安装环境另查[安装后参考测试](#安装后参考测试)、[安装版配对](#安装版配对)和 [Windows 断网实装](#windows-断网实装)。

## 许可清单（SEC-06）

1. 构建后运行 `node scripts/license-inventory.mjs dist`，浏览器预览使用 `dist-web`。保存 JSON。默认离线。Cargo 源清单缺失时，用系统 tar 从匹配锁文件 SHA-256 的本机 `.crate` 读取清单，再核对包名和版本。
2. 可联网时追加 `--registry`。该选项会把缺失项的包名和版本发给 npm 或 crates.io。只补查锁定来源，跳过带补丁及指定其他来源的包。核对 `supplemental` 中的来源、许可与 `issue`。npm 只比对注册表元数据的 `dist.integrity`，Cargo 复核归档字节。原本地统计保留。
3. 保留打包时的 `dist/`，解包或安装后运行 `node scripts/license-inventory.mjs --desktop <资源目录>`。传入同时包含 `NOTICE` 和 `browser-workbench/` 的目录，macOS 使用应用内的 `Contents/Resources`。在 `desktopFiles` 核对桌面材料和内嵌工作台副本。对 `third-party/frontend-licenses.json`，缺少同次构建的原件报 `source-missing`，安装副本缺失或内容不同分别报 `desktop-missing`、`desktop-changed`。保留报告并关联安装包摘要。
4. 核对 `summary` 和命令退出码。源许可、预览或桌面副本、前端清单、随包 Node 插件任一出现缺件或摘要差异时，保留 JSON 并以 1 退出。未指定产物目录时不检查产物副本。锁文件包含开发工具和其他平台依赖，本地缓存缺失单独报告。以候选实际携带的库、工具、字体、插件和运行时为准，复核版本、来源、许可原文、`NOTICE` 与交付目录。签名真实性由 Host 检查。

### 在工作台查阅与导出

在「插件」页按 Enter 展开市场详情的「目录声明许可」。切换版本，归档 SHA-256 应随选中版本变化。已安装相同归档、选择旧版或仅构建标识变化时，安装按钮应禁用并说明原因。版本优先级相同但归档不同时，可展开核对市场和已安装归档的两份摘要。切回更高版本后旧提示消失，仍按原来源授权和 Host 校验安装。仅已安装的插件可导出声明。

在「插件 → 已安装」按 Enter 选择「导出全部插件许可」。即使搜索无匹配项，`installed-plugin-licenses.json` 也应按本次读取的目录修订列出全部插件，含未启用、未授权的包。逐包字段同下方单包声明。读取失败、修订变化或超过 8 MiB 时不导出部分清单。读取期间离开页面应停止后续读取，不再弹出保存框。用 `pnpm test:ui e2e/browser/plugins.spec.ts -g "installed license inventory"` 核对失败后重试和导出内容。

在已安装插件详情中展开「插件包声明许可」，按 Enter 选择「导出插件许可声明」。检查 `plugin-licenses-<归档摘要前 12 位>.json` 中的插件 ID、版本、完整归档 SHA-256、许可、声明文件路径及各依赖的名称、版本、许可和包内路径。未授权执行时也可导出，操作不运行插件或读取声明文件。用 `pnpm test:ui e2e/browser/plugins.spec.ts -g "notice paths"` 复验。分发前仍需逐项核对许可原文和实际随包文件。

从帮助菜单、窄窗菜单和快速操作打开「关于」。用[连续查阅回归](../../e2e/browser/about-navigation.spec.ts)交替展开随包文件和前端依赖，确认只显示当前材料，切回后筛选词与展开的原文仍在。慢请求完成时不重读、不抢焦点。再次按当前入口可收起。关闭后焦点回到原控件，编辑区选区不变。菜单随窗口变窄时回到折叠菜单。

[#1728](https://github.com/YanChao001/serial-workbench/pull/1728) [依赖许可筛选](../../e2e/browser/frontend-licenses.spec.ts)查 `MIT` 后加载第二页并展开第 13 项。列表应露出原文，焦点仍在标题。随包声明也检查导出按钮可见。预编辑、取消、仅改大小写或尾部空格，24 条结果、原文、滚动位置与焦点不动。确认新词后从首屏筛选，整次查阅只读一次清单。[快速操作、菜单和窄窗入口](../../e2e/browser/about-navigation.spec.ts)另验搜索框有词时 Esc 先清空，按住不关闭。空框独立再按或从其他控件按 Esc 关闭并回焦。

在生产构建的「关于 → 前端依赖许可」按包名、版本或许可证查找，按 Enter 展开原文。每次显示 12 项，追加后焦点移到第一条新记录。[#1900](https://github.com/YanChao001/serial-workbench/pull/1900) 在中英文 390 × 460 窗口用键盘逐页查到末条并展开原文。校验一致时只显示结论，Enter 展开 SHA-256，空格收起，保留原文和筛选。筛选后选择「导出完整清单」，核对 `frontend-licenses.json` 与同次构建原文件逐字节相同，页面 SHA-256 与 `frontend.sha256` 一致。在[中英文窄窗测试](../../e2e/browser/frontend-licenses.spec.ts)中，只替换一条许可正文并保持 JSON 有效。页面应提示摘要不符，列出构建和文件摘要，隐藏正文和导出入口。恢复原件后重试，筛选不变。环境无法计算摘要时显示「未核实」，可导出后在本地计算。

在「关于 → 随包许可与归属」核对项目许可、NOTICE、代码高亮声明和五份第三方许可。模拟缺少 LICENSE 和替换 NOTICE，问题只标在对应文件上，摘要不符时对比两个 SHA-256，不能导出替换文件。恢复后重新核对，断网导出 NOTICE.txt，逐字节对照同次构建。无法计算摘要时显示「未核实」，可另行核对原文。

Vite 将打入前端的依赖名、版本、许可标识和原文写入 `third-party/frontend-licenses.json`。核对 `frontend` 中的文件及原文摘要，按包名和版本关联 `pnpm` 的来源与完整性记录。清单缺失、编码损坏（`invalid-utf8`）、JSON 无效、条目为空或重复、缺字段或版本未锁定时，构建目录和 `--desktop` 检查均以 1 退出。检查 `index.html` 的清单标记。缺失、格式错误或重复、与文件不符分别报 `entry-digest-missing`、`entry-digest-invalid`、`entry-digest-mismatch` 并以 1 退出。若入口和清单同时换成另一套完整文件，两者仍可能一致。独立检查安装目录时，另将 `frontend.sha256` 与原构建收据比对。字体、独立归档和原生库仍单独核对。

### 安装材料与构建来源

**运行时材料（SEC-06、SEC-11）。** `--desktop` 根据锁定版本下唯一的目标目录核对 Node 许可、两份发行声明和上游来源材料。目标缺失或不唯一时检查失败。安装预检和 Windows 离线验收包按指定平台核对。Linux 另查 libatomic 版权、GPL 原文、对应源码和来源文件，macOS 另查权限声明。期望摘要取自仓库锁定的描述符或同源文件。两份发行声明按打包器输出格式比对。可执行文件身份与平台签名仍走独立验收。

安装专项在 Debian 安装后、macOS 从 DMG 复制后和 Windows NSIS 暂存后核对材料。下载同一任务的 `desktop-notices.json` 和 `components.json`。将 `source`、`target`、`installerSha256` 与同一候选的提交、平台和安装包摘要比对，逐项查看 `files`。其中 `browser-workbench/third-party/frontend-licenses.json` 的预期摘要取自同次构建的 `dist`。另查 `workbench` 中相对 `browser-workbench/` 的全部文件路径和 SHA-256。安装目录必须与同次 `dist/` 完全一致，涵盖 `index.html`、脚本、样式、动态模块和许可材料。Windows 跨机工具也复核该清单。Windows 的 `nsis-staged` 只覆盖暂存。检查由 runner 在隔离安装步骤之外执行，不能证明应用离线运行。

### 已核对的候选

**2026-12-20 安装预检。** 未签名候选 `b504a10d` 的 [Linux x64](https://github.com/YanChao001/serial-workbench/actions/runs/50627580236)、[Apple Silicon](https://github.com/YanChao001/serial-workbench/actions/runs/50627585600)、[Intel Mac](https://github.com/YanChao001/serial-workbench/actions/runs/50627591019) 和 [Windows x64 暂存](https://github.com/YanChao001/serial-workbench/actions/runs/50627574840)均通过。各平台的安装包摘要与对应收据相符。四份清单中，224 个工作台文件和 20 份共用材料的相对路径与摘要逐项一致。前端清单 SHA-256 为 `90e7b7e8493d4820ef94b4e9292758b95377ef2d47b83348e9befbbfeffb2295`。

另核对平台运行时材料，Debian 17 份（含 libatomic 源码与许可）、两种 Mac 各 6 份（含权限声明）、Windows 5 份，均无缺件或摘要差异。[四类扩展](./extensions.md#四类扩展验收auto-13)另记结果。[许可查阅入口](https://github.com/YanChao001/serial-workbench/pull/1148)已在浏览器离线复验，正式安装后还要核对页面查阅与导出。

**2026-12-22 前端构建。** Windows 在 `1138abe4` 的 `dist` 与 `dist-web` 离线核对 166 个前端包、12 个随包插件及通知材料。两个入口记录的摘要均与实际清单一致。生产副本的 225 个文件与原件一致。页面加载后阻断请求，中英文各导出 8 份随包材料，逐字节一致。[浏览器预检](https://github.com/YanChao001/serial-workbench/actions/runs/50959969407)和[Apple Silicon 补测](https://github.com/YanChao001/serial-workbench/actions/runs/50962419199)已验证清单错配时禁止浏览和导出，恢复同次文件后可重试。正式安装仍须另验。

在 `c6a9c676` 工作区对本地已有的 `dist` 和 `dist-web` 重跑离线清单检查，包数相同，随包插件、前端包和通知材料均无差异。从 `c0817aa7` 到 `c6a9c676` 两个锁文件未变。947 个 pnpm 条目中，本机缺少 15 个包管理器依赖和 92 个其他平台依赖的清单，均未进入前端产物。697 个 Cargo 条目中，47 份清单取自本机归档，4 份本机缺失。上述缺项沿用 2026-12-13 的注册表元数据或官方归档核对记录。本轮未访问注册表。

**可选 BlueZ 包。** [CONN-13](./connections.md#linux-ble-uartbluez) 将 pnpm 锁定条目增至 951。新增 `dbus-native@0.16.3`、`xml2js@0.6.2`、`xmlbuilder@11.0.1`（MIT）和 `sax@2.0.0`（BlueOak-1.0.0）。构建按实际打入独立 ZIP 的依赖收集许可并写入入口文件。Windows 离线复核 `dist-web` 的 166 个前端包、12 个随包插件和通知材料，未发现差异。

开发依赖 `webdriverio@9.32.0` 引入的 `css-value@0.0.1` 在包清单中没有许可字段。其 `Readme.md` 的 License 节标注 MIT，文件 SHA-256 为 `8899717e6304c84d9d45ecc565ef462cb850c47076632f77e16761a3b39560b8`。变更版本后重新核对。

## 安装与发行验收

### 更新与安装确认

快速操作搜索「检查更新」默认定位「应用更新」，不触发检查。桌面端可检查时才提供「立即检查更新」，明确选择后只检查一次，不安装。浏览器和无法检查的桌面版从帮助菜单定位设置，直接显示版本记录。按住 Enter 后移焦不打开外链。未配置的桌面版允许关闭原有启动检查偏好，关闭后焦点留在原行。见[更新可用性回归](../../e2e/browser/update-availability.spec.ts)。

用[受控更新测试](../../e2e/browser/update-notes.spec.ts)和[帮助入口回归](../../e2e/browser/help-command-targets.spec.ts)复验。打开产品文档或源码仓库时保留草稿和焦点，打开失败后手动复制对应的公开链接。

**默认离线（SEC-01）。** 用已配置更新源的构建，在空用户配置下启动。主窗口可见且设置就绪超过 3 秒后，不应发起更新检查。未配置更新地址的开发版不足以验证默认行为。

- 手动检查时按住回车，焦点移到状态区。等待期间不额外读取本机快照，结果返回后不重复联网，松开后可重新检查。手动操作后自动检查仍关闭。
- 开启自动检查，挂起设置保存超过 3 秒，再模拟保存失败。两段均不得发起后台检查。保存成功后延迟 3 秒检查，不移动焦点。在等待期关闭自动检查应取消本次检查。分别重启应用，核对开启和关闭两种偏好。
- 浏览器预览核对冷启动和本地资源。安装版断网按下方平台步骤另验。

**安装前复核（SEC-04）。** 下载前核对确认框中的当前版本、目标版本和保存提示。长版本号在窄窗内换行，安装按钮可达。其他窗口检查出新版本后，原确认框应关闭，重新确认时显示新目标。

用 `pnpm test:ui e2e/browser/update-notes.spec.ts -g "narrow updates keep"` 核对下载和重启。按住回车打开确认框，用 Tab 从取消移到确认。重复键不能提交，松开再按只提交一次。其他窗口取消重启后，焦点回到重启按钮，长按不能重开弹窗。未保存工作弹窗中的丢弃、保存和继续安装同样需要独立确认。

**重启时的未保存工作。** 用 `lifecycle::tests` 模拟主次窗口仍在、原生端尚未收到编辑上报。主窗口同意后仍要等待次窗口，次窗口拒绝则本次重启、显式退出或安装不得执行。用[窗口协商测试](../../src/providers/unsaved-work.test.tsx)同时挂起上报与保存，用[草稿用例](../../e2e/browser/composer-input.spec.ts)核对按 Enter 保存后焦点移到「取消」。长按或组字时的 Esc 无效，松开再按仅拒绝一次并返回草稿。写入稍后成功仍可继续编辑，页面未重载，零发送。实际升级重启另用签名候选复验。

用 `pnpm exec vitest run src/providers/unsaved-work.test.tsx` 核对本机的活动会话、等待重连、已接纳和取消中的任务。操作详情与摘要按新修订去重。任务已结束或无法核实状态时，已要求的确认仍由用户决定。取消回执延迟期间，丢弃、保存和重复取消均无效，草稿自动保存完成也不能触发批准。取消失败保留原草稿并允许重试。其他窗口收到该请求的结束事件后解除等待，清除该次请求的错误。独立的监听或脏状态上报失败仍可重试。没有活动、未保存工作或读取错误时可直接进入后台关停检查。

**本机活动清单。** 在中英文 420 像素窄窗中，初始焦点应在「稍后安装」。按 Shift+Tab、Enter 展开清单，核对本机端口和状态。用 18 个任务验证 Tab 进入、End 到达末项、Esc 只延期一次。展开与滚动不回复安装请求。

同一任务从排队变为运行或请求停止，按最新修订更新读数。会话归属须匹配本机 Host、会话 ID 和代次。旧代次、其他 Host 或缺少定位信息时不展示推测的归属。目录失效时隐藏旧端口名，本机状态不可用时隐藏旧详情。最后一个任务结束后保留当前决定权。用[未保存工作单测](../../src/providers/unsaved-work.test.tsx)与[更新界面测试](../../e2e/browser/update-notes.spec.ts)复验。

**草稿处理期间活动变化。** 挂起保存或丢弃，分别模拟新开会话、短任务开始后结束、Host 不可用、Host 重新连接，以及总数不变的会话替换、设备更换、同一会话换代和活动任务替换。处理完草稿后显示变化提示和最新状态，等待重新确认。选择继续或稍后安装，只回复一次，不重复处理草稿。仅重排列表、推进修订或收到同一任务的重复摘要时，原选择继续有效。

**等待其他窗口。** 用 [原生协商测试](../../src-tauri/src/lifecycle.rs)让主窗口先同意，再登记未保存工作并重复上次答复。次窗口同意时，若主窗口仍有未保存工作，本次安装应取消，保留未保存标记。若主窗口在次窗口答复前已完成保存并上报干净状态，可以继续。

[更新界面测试](../../e2e/browser/update-notes.spec.ts)用模拟 IPC 在下载后发起窗口确认。保留一个活动会话，按 Enter 选择「稍后安装」。挂起原生答复，检查焦点在等待提示上，继续和延期按钮均不可用。按 Esc 不重复回复。恢复后只拒绝这次请求，再次安装需要新的确认。第二次可再次延期，或按 Enter 继续安装。另将首次延期的命令回执延迟到第二次窗口确认出现后，核对新请求只提交一次，旧回执不能关闭新对话框或覆盖下载状态。检查失败的广播先于命令返回时，也应允许手动重试。核对窗口请求编号已更新，仅在安装终态到达后允许重启，模拟过程不发出重启。实际安装器、Host 关停和进程退出证据按下列专项单独核对。

**另一个窗口完成安装。** 在更新页留着旧版本的安装按钮。让另一窗口完成安装，本窗漏收所有安装广播。[更新界面测试](../../e2e/browser/update-notes.spec.ts)分别模拟以下操作。两次均应从本机快照确认新编号已安装，旧安装入口消失，重启按钮可用，安装与重启调用均为零。

- 窗口重新获得焦点，读取一次本机快照，联网检查次数为零。桌面设置页打开或重新可见时也恢复状态。
- 在原窗口按 Enter 主动检查，模拟本机返回 `UPDATE_BUSY`，回读一次快照，焦点留在状态区。

**同一操作漏收后续进度。** 窗口已收到下载或安装进度时，切回窗口应读取一次本机快照。用[状态单测](../../src/lib/updates-store.test.ts)核对下载从 20% 恢复到 75%，总量不丢失。模拟界面停在「安装中」，仅本机快照变为「已安装」，切回后应显示重启入口，状态区保留焦点。检查、安装与重启调用均为零。

首条进度尚未到达时保留手动刷新。自动读取失败不清空进度，读取期间发起新检查时，迟到的结果不得恢复旧的安装确认。

**窗口启动时重新检查。** 分别在订阅前、订阅等待中和读取初始快照时发起检查，旧的可安装结果均不能替换当前检查。用[更新界面测试](../../e2e/browser/update-notes.spec.ts)同时延迟窗口订阅和设置页的初始读取，模拟漏收检查广播。新检查超时后返回两份旧结果，超时原因和「重试」应保留，不能出现旧安装按钮。仅在手动重试后再次检查，安装和重启调用均为零。

**检查失败后重试。** 在[更新界面测试](../../e2e/browser/update-notes.spec.ts)中先显示可用版本，再模拟重新检查超时。只广播检查开始，保存失败快照并让命令返回错误。窗口应自动读一次本机快照，显示超时原因与「重试」，焦点保留在状态区。旧安装入口消失。按 Enter 重试才进行第二次检查，结果为最新版本，无安装或重启。另用[状态测试](../../src/lib/updates-store.test.ts)核对回读失败后手动刷新，以及回读期间开始重试时旧结果不会覆盖新进度。

**手动恢复进度。** 检查、下载或安装期间可按「刷新状态」读取本机快照。按[窗口用例](../../e2e/browser/update-notes.spec.ts)和[并发用例](../../src/lib/updates-store.test.ts)核对以下行为。

- 漏收首条广播时，旧编号不能恢复上次安装确认。下载到 34% 但未广播时，刷新应显示当前进度。刷新中切走页面，读取失败后返回仍可刷新。
- 漏收安装终态且首次回读失败时，让窗口恢复开始读取，再按 Enter 刷新。同一操作只读一次，按钮等待结果。读取失败后展示重试提示，保留进度和操作编号，不能重启。按空格重试，确认已安装且焦点回到状态区，全程没有额外检查、安装或重启。
- 新操作可以立即刷新。旧读取结束不能解除新请求的等待，也不能覆盖其他窗口已经确认的终态。

**推迟重启。** 更新安装完成后选择重启。请求排队后关闭本页确认框，由原有多窗口流程核对未保存工作。若其他窗口取消，返回后可重新确认。用组件与无头浏览器模拟请求被接纳后程序仍在运行，核对每次确认只排队一次。跨窗口取消和进程实际重启仍按原生验收。

**安装回执恢复。** 检查与安装使用不同的操作编号。模拟漏掉最终广播，原生调用结束后按最新快照恢复。Windows 协调程序接手、快照仍为 `installing` 时保持安装中，只有 `installed` 才显示重启。仅有旧检查结果时提示先核对版本。取消后需按新编号重新确认，无法读回新编号时先重新检查。用 `src/lib/updates-store.test.ts` 核对旧快照晚到、跨窗取消和读回失败。

### Windows 套件切换

Windows 更新准备的原生测试用 `cargo test --locked -p serial-workbench --lib updater::host::tests -- --test-threads=1 --nocapture`。用例在独立 profile 启动真实旧进程，观察正常退出、已释放锁时的等待和非零退出。关闭进程句柄后重试，检查原代次的失败仍会拒绝准备。

验证同协议的旧版与候选 Host 进程时，把 `SWB_TEST_UPDATER_LEGACY_HOST_BIN` 和 `SWB_TEST_UPDATER_CURRENT_HOST_BIN` 分别设为旧版和候选 Host 程序的绝对路径，选择 `desktop_install_recovers_through_current_host_after_legacy_shutdown` 并加上 `--ignored`。按 [Rust 与生成](../testing.md#rust-与生成)核对两份程序的构建与摘要。用例验证旧程序退出后提示重开工作台，再用候选启动同一 profile，核对新代次和正常关停。锁交接、替换与失败恢复须用两个实际安装包验证。

如果测试进程所在的 Windows Job 禁止自动启动独立 Host，保留原始结果，并设置 `SWB_TEST_UPDATER_MANUAL_HOST_START=1` 复验手动启动后恢复同一 profile。收据区分两种启动方式，自动启动仍需在允许独立 Host 启动的环境中验证。

**Windows 更新中止（SEC-04、SEC-11）。** 在仓库根目录运行 `cargo test --locked -p serial-workbench-ipc --lib install_switch::tests::pending_install_directory_` 和 `cargo test --locked -p serial-workbench --lib updater::windows_install::tests`。测试使用临时目录。模拟 Host 未就绪和安装策略变更，保留原错误，回收本次已验证的候选和协调器副本。连续三次中止不应累积副本，原安装摘要不变。替换为同内容目录、修改或新增文件、增加外部硬链接时保留异常目录。移交后保留两套材料。该测试不运行安装器，已启动协调器的失败恢复另验。

Windows T14 同卷套件切换的软件专项用 `cargo test --locked -p serial-workbench-ipc --lib install_switch::tests -- --nocapture`。夹具使用独立 profile 和模拟的桌面、Host、CLI、MCP、Node 文件。核对写入意图受阻、归档旧套件后中断、新套件换入后提交前中断、处于 Windows 占用状态的目录无法移动、重新取得锁后可以恢复，以及摘要篡改。收据记录原身份、代次、profile 字节核对结果、两个套件的完整摘要及恢复结果。

安装协调进程先验证两套产物的完整摘要并记录操作 ID 和安装路径，经本机 Rust 接口 `InstallSwitch::open` 持有实例锁并核对旧 Host 退出，再调用 `replace`。重启后用同一操作 ID 和安装路径调用 `recover`。调用方负责在换入前排除其他程序写入安装目录，并在启动任何产品进程前完成恢复。当前用户版 NSIS 的暂存入口只接受同一条 `/S /SWB-STAGE` 参数组合，套件写入安装器自身的 `.swb-stage-<operation>` 目录。启动前该目录仅含协调进程已验签的安装器。实际接入须等待安装器退出，收回该份安装器副本并验证剩余目录摘要，再执行套件切换，覆盖注册表与快捷方式的提交和回滚。用两个真实安装包验证进程监督、锁交接和终态。

#### 暂存与完整性检查

NSIS 暂存预检在[手动 CI](../../.github/workflows/ci.yml)选择 `runtime_preflight=true`、`runtime_preflight_target=x86_64-pc-windows-msvc` 和 `runtime_preflight_suite=windows-nsis-stage`。隔离 runner 编译候选 NSIS，用相同工具链运行 `pnpm test:installer --interactive`。暂存夹具调用生产初始化函数，检查空操作目录写入、已有文件保护和错误目录名拒绝。实际安装器用一次性密钥签名，验证工具在调用暂存入口前拒绝常规签名、版本不符与内容篡改。成功后核对签名安装器副本已收回、Host/CLI/MCP 与 Node 的固定摘要，以及安装相关注册表项的前后状态。核对摘要后，从暂存目录启动 Host，运行六个签名参考包和随包分帧器的八项测试。终端、主题、BLE 模拟器和分帧直接连接暂存版 Host，其他用例复用暂存的运行时和客户端。检查 `installed-reference.log` 中八项均通过，复核安装注册表和原目录未变。

暂存专项使用 `src-tauri/tauri.offline.conf.json`，从同一 NSIS 提取 WebView2 完整安装程序，核对 Microsoft 签名并保留 `webview2.json` 中的版本、大小和两项 SHA-256。暂存测试用当前提交、组件清单目标和实际安装器摘要核对提取记录，在 `installer-layout.log` 中一并输出 `webviewInstallerVersion` 和 `webviewInstallerSha256`。这里记录的是安装程序版本，安装后的运行时版本须在实装时另查。预检保留网络，未执行正式安装。`installer-layout.log` 保留全套件、安装器、桌面程序、卸载器和各组件的摘要。正式签名、持锁换入、回滚与两个版本的实际升级各自验证。

候选 `efce804` 的隔离 Windows 收据覆盖 8.3 短名展开、重定向目录拒绝和真实安装器的组件摘要。原产物下载已失效，保留同一预检作业作为历史记录。 [Windows NSIS 暂存预检](https://github.com/YanChao001/serial-workbench/actions/runs/45162109634/job/137649951330)

本地复验在隔离 Windows 环境准备 Tauri 的 NSIS 编译器缓存，运行 `pnpm test:installer --interactive`。核对夹具使用新目录，原安装和注册信息不变。

#### 两版本切换与中断恢复

在[手动 CI](../../.github/workflows/ci.yml) 选 Windows x64 和 `windows-nsis-switch` 可额外构建两个版本的实际 NSIS，以一次性密钥分别测量并签署完整套件摘要。普通暂存要求 v2 签名声明，安装器退出后重新计算摘要。仅有安装器和版本签名、有效签名声明了错误套件摘要的场景均须拒绝，且无换入收据。成功收据包含 `suiteVerified: true`。

独立验证进程先核对旧安装和新套件摘要，摘要不符时旧 Host 必须继续运行。正确摘要进入真实关停和持锁换入，按原操作 ID 核对已提交终态，并重新运行新套件的 Host。检查原 Host ID、递增实例代次、profile 数据、旧套件摘要及注册表前后状态，保存 `installer-layout.log`。此验收覆盖同源版本号递增的套件和独立 Host，发行密钥、桌面自动重启、安装注册切换及旧版升级仍按实装场景验收。

旧前台进程屏障用旧套件随附的 Node 进程作隔离夹具。错误创建时间或镜像路径会在旧 Host 关停前被拒绝。确认协调器已持有 Host 锁后，核对夹具仍运行、旧套件摘要仍可读。由测试关闭这个进程的 stdin，等待它正常退出，再核对换入收据。真实桌面退出和自动重启另按产品更新流程验收。

同一 Windows 专项把旧套件内实际桌面程序复制到独立目录，向协调模式送入不完整的请求，核对进程退出、Host 保持运行和安装文件保持原样。产品端到端还需用已注册的当前用户版 NSIS，从桌面设置发起签名更新，核对就绪回执、旧进程退出和新桌面自动启动。

`windows-nsis-switch` 运行时预检另在隔离 Windows runner 创建本轮专用卸载项，核对版本、安装容量和稳定注册字段。中断点位于新字段已落盘、套件意图尚未提交时，随后用同一操作收据恢复目录和注册表。`registry-recovery.log` 留存成功与回滚终态。旧版及发行候选的真实注册入口按发行范围核对。

#### 从桌面发起更新

产品路径选择 `windows-nsis-desktop-update` 与 Windows x64 运行时预检。隔离 runner 构建两个实际 NSIS 版本，用一次性签名密钥和回环 HTTPS 发布候选。同提交构建的旧版注册安装后，先打开 `virtual:echo`，再通过「应用更新」下载。第一次选「稍后安装」，核对旧版注册、桌面和 Host 进程未变，原会话 ID、代次和打开状态保持。再次下载，在新请求上选择「继续安装」。核对收据的 `activeSessionReview` 与两次安装包请求。固定历史版本的 `windows-nsis-wire-v1` 仍走一次下载，单验协议升级。核对原进程正常退出、新进程自动启动、目标版本实际呈现、安装文件摘要、Host 身份与代次以及注册项稳定字段。收据放在 `artifacts/windows-desktop-update`。此夹具覆盖正常完成路径，中断恢复和正式发行凭据另行验收。

Host 未换代时，收据记录新旧桌面的进程号及 Host 发现代次。按新桌面进程号查看 `desktop-startup.log` 中的接入阶段和固定错误码。启动配置只记录来源类别，接入日志仅含状态和代次等字段。

专项使用隔离 runner 内的原生启动夹具，让旧桌面、升级协调器和自动重启后的新桌面继承同一个受控 Windows Job。该 Job 允许生产 Host 启动入口显式申请独立运行。收据使用实际旧桌面 PID 和它的退出状态，随后核对新版桌面及 Host 代次。

### Windows 断网实装

[制作离线包](../../scripts/windows-offline-kit.mjs)前，重新核对 Host、CLI、MCP 与首次暂存收据、原始 `components.json`。桌面程序和 Node 必须与暂存检查的摘要一致。替换任一程序或混入另一份清单都不能生成验收包。

`windows-nsis-stage` 在构建机准备 `artifacts/windows-nsis-stage/离线 验收`。从同一次构建另存原 NSIS 安装包和日志中的 `offline_kit manifest_sha256`，按可信构建记录核对候选提交。CI 的验收材料不含安装包，不可混用另一次构建。隔离机无需源码、Git、pnpm 或 Cargo。安装前将材料目录和原安装包的绝对路径赋给 `$kit`、`$installer`，从独立保存的构建记录取得完整提交 `$candidate` 和清单摘要 `$digest`。在 PowerShell 中核对安装包、WebView2 提取收据和全部验收文件。缺件或摘要不符时，先从原构建补齐。

```powershell
$manifest = Join-Path $kit 'manifest.json'
if ((Get-FileHash -LiteralPath $manifest -ErrorAction Stop).Hash -ne $digest) { throw 'manifest' }
$record = Get-Content -LiteralPath $manifest -Raw -Encoding UTF8 | ConvertFrom-Json
if ($record.source -ne $candidate) { throw 'candidate' }
if ((Get-FileHash -LiteralPath $installer -ErrorAction Stop).Hash -ne $record.installerSha256) { throw 'installer' }
foreach ($entry in $record.files.PSObject.Properties) {
    $file = Join-Path $kit $entry.Name
    if ((Get-FileHash -LiteralPath $file -ErrorAction Stop).Hash -ne $entry.Value) { throw $entry.Name }
}
$record | Select-Object source, webviewInstallerVersion, webviewInstallerSha256
```

安装后在同一会话中，将已装程序目录和新的可写结果目录的绝对路径分别赋给 `$root` 和 `$result`。再次核对运行时和脚本后执行参考测试。

```powershell
$node = Join-Path $root $record.nodePath
$runner = Join-Path $kit 'run.mjs'
if ((Get-FileHash -LiteralPath $node -ErrorAction Stop).Hash -ne $record.components.($record.nodePath)) { throw 'Node' }
foreach ($name in ($record.files.PSObject.Properties.Name | Where-Object { $_ -like '*.mjs' })) {
    if ((Get-FileHash -LiteralPath (Join-Path $kit $name) -ErrorAction Stop).Hash -ne $record.files.$name) { throw $name }
}
& $node $runner run $root $installer $result $digest.ToLowerInvariant() 2>&1 | Tee-Object "$result.log"
if ($LASTEXITCODE -ne 0) { throw 'reference tests' }
```

[Windows 暂存候选 `b504a10d`](https://github.com/YanChao001/serial-workbench/actions/runs/50627574840) 通过 8 项参考测试。下载后复核 `manifest.json` 与构建日志、三份结果收据的摘要一致。清单内 17 份文件、25 份许可及运行时材料、224 个工作台文件与对应记录相符。两处 `webview2.json` 内容一致，内嵌安装程序版本为 `1.3.327.25`，大小 295,136,992 字节。暂存保留网络，全新 Windows 断网实装仍待验。

[隔离机入口](../../scripts/windows-offline-run.mjs)复核程序、随包文件、许可和配对工作台目录。缺件、内容变化或混入旧资源时不启动测试。测试进程退出后核对八项全部通过、主题恢复、分帧恢复至三帧 16 字节、BLE 回环 41 字节及 MDF4 文件长度和摘要。

核对 `results/` 下三份收据的候选、安装包和离线包清单摘要一致。`componentsSha256` 必须与随包 `components.json` 的 SHA-256、原 `desktop-notices.json` 的同名字段一致。

- `verified-notices.json` 和 `verified-workbench.json` 分别记录安装后的许可及工作台文件。后者的 `files` 应与清单的 `workbench` 相同。
- `verified-references.json` 只在八项结果全部核对通过后生成。内嵌 WebView2 安装程序版本与摘要来自 `webview2.json`，已装运行时版本另从目标机读取。保留同目录的 `native-roundtrip.mf4`。

仅结果目录里的收据副本改写归档路径。暂存 CI 使用同一入口，保留网络，不能计作断网实装。页面实际加载与配对另验。

M6 用发行候选在预先未安装 WebView2 Runtime 的独立 Windows x64 环境验证 NSIS。将本轮发行候选的安装包和同源验收材料转移到环境中，记录 WebView2 的系统和当前用户注册信息、网络状态及安装前后的版本。断网状态下实际安装并首次启动，使用已安装的程序运行与暂存预检相同的六个签名参考包和随包分帧器。记录系统版本、安装退出码、组件摘要、首次打开窗口及用例结果。历史 M2 和 M3 证据覆盖固定 Node 安装布局与软件参考场景。M6 离线候选须按运行时契约记录生效的 `offlineInstaller` 配置和安装包 SHA-256，再检查其包含的 WebView2 离线材料和实装结果。最低系统和正式发行签名按 M6 矩阵验收。 [Windows 离线分发契约](../contracts/runtime-distribution.md#全新离线环境与-linux-libatomic) · [Microsoft 离线部署](https://learn.microsoft.com/en-us/microsoft-edge/webview2/concepts/distribution#offline-deployment)

### Linux 与 macOS 离线安装

Ubuntu x64 的实际 Debian 离线安装可在[手动 CI](../../.github/workflows/ci.yml)选 `runtime_preflight=true`、`runtime_preflight_target=x86_64-unknown-linux-gnu` 和 `runtime_preflight_suite=linux-offline-installer`。作业在线构建同源 `.deb` 和签名参考包，进入仅有停用 loopback 的隔离网络后执行 `dpkg --install`。普通用户先在回环停用时验证七项，再在同一网络命名空间只启用 `lo`，核对无其他接口和默认路由后运行 BLE 模拟器。终端使用安装后的 Host、CLI 与 MCP，图表、MDF4 和自动化使用安装后的 runtime 和客户端。收据保留 `.deb` 与安装组件摘要、隔离观察、六个参考包签名回执和测试输出。此专项用于 T14 的 Ubuntu 离线软件验收，原生窗口、最低系统和发行安装器另行验收。

macOS 使用 `runtime_preflight_suite=macos-offline-installer`，目标选择 `aarch64-apple-darwin` 或 `x86_64-apple-darwin`。作业检查 Seatbelt 实际拒绝 IPv4 和 IPv6 连接，保留本机 Unix socket。在同一规则下挂载实际 DMG，把 `.app` 复制到本轮独立安装目录，卸载映像后使用副本运行七项。BLE 模拟器和安装版配对另用允许 IPv4 本机回环的沙箱。记录系统、架构、进程隔离、映像与安装组件摘要。签名与公证按正式发行验收执行。

### 安装版配对

生成收据时，按固定安装布局读取 Host、CLI 和 MCP，与 `components.json` 核对目标、架构、项目和协议版本、三个程序名及 SHA-256。按 ID 核对全部内置 Node 包的版本、归档摘要及所属 Host。缺件、重复、错版或混入其他平台的程序均停止。`pairedPrograms` 记录安装后程序的摘要，`componentsSha256` 绑定构建清单原件。启动前和配对结束后各核对一次。平台签名另验。

**2026-12-23 Debian 实装。** [Linux x64 断网实装](https://github.com/YanChao001/serial-workbench/actions/runs/51254755454/job/158322552183)已通过，未签名候选 `2cf2ac29`。三个程序的摘要与安装日志、清单及配对收据一致，12 个内置包、37 份许可和分发材料、228 个工作台文件已核对。断开两条连接后保留原 Host、身份和会话，手工录制和回放各写入两次，取消预览、意外重试均零写入。安装包摘要见同次运行的 `installer.sha256.txt`，原件清单与收据互验。参考插件和原生窗口另验。[上次实装](https://github.com/YanChao001/serial-workbench/actions/runs/50966094654/attempts/2)

只验安装与配对时，在上方 Linux x64 作业选 `runtime_preflight_suite=linux-pairing-offline-installer`。查看 `offline-installer/suite.txt` 确认范围。这条路径构建未签名的 Debian 包，断网安装后核对许可清单、程序和工作台资源，再验证配对。它不生成参考插件密钥，也不计入八项参考测试。完整专项 `linux-offline-installer` 另用临时密钥签署六个参考插件。

两条 Debian 路径都预先装好浏览器，在同一台 runner 上检查许可材料后，另建仅启用回环的网络命名空间，以普通用户运行下方命令。核对 `offline-installer/installed-pairing.log` 里的接口与执行结果，在 `installed-pairing/` 下查看候选和配对回执。若失败，检查 `paired/failure-receipt.json`（如已生成）。

Windows 和 macOS 已接入自动配对，待在独立 runner 实跑。两者均在八项参考测试通过后运行。`windows-nsis-stage` 从暂存目录启动，查看 `windows-nsis-stage/installed-pairing.log` 和同级 `installed-pairing/`，断网实装另验。`macos-offline-installer` 从卸载映像后的应用副本启动，沿用 BLE 的回环限制，证据路径与 Debian 相同。

在独立测试机准备同一候选的干净源码、项目依赖、原生 Rust 工具链及无头 Chromium。使用已核对来源的安装程序，将同一轮 `components.json` 放在 `desktop-notices.json` 旁。只允许回环的环境还需预先备好全部依赖，保留网络隔离记录。旧收据缺少程序或清单摘要时，随下次安装专项重新生成。

```sh
node e2e/paired-workbench-acceptance.mjs <原生目标> <新证据目录> --installed <资源目录> <安装包> <desktop-notices.json>
```

资源目录内应有 `browser-workbench/`。Debian 使用 `/usr/lib/<应用名>`，程序在 `/usr/bin`。macOS 使用复制后的应用内 `Contents/Resources`，程序在相邻的 `MacOS`。Windows 使用已核对的套件目录，保留 `nsis-staged` 来源，断网实装另验。

启动前和结束后核对同一候选、安装包、三个程序与完整工作台资源。从当前源码、锁文件和安装目录重新生成许可清单，与原始收据的 `files` 逐项比对。缺项、重复或内容不符时停止验收。跨机复核不需要复制构建目录。查看 `candidate.json` 的 `installation`、组件和页面摘要，对照 `paired/receipt.json` 检查[配对、手工录制、回显、重连和 MCP 跟随](./lan.md#四目标浏览器工作台验收fut-08)。该流程从安装目录启动 Host，通过继承管道配对。手动运行时单独记录网络隔离。桌面首次启动、设置页撤权与系统签名另验。

### 安装后参考测试

[连接扩展](../../src-tauri/src/host_bridge/node_intents/reference_transport_tests.rs)用签名 BLE 模拟器在安装版 Host 上发现服务和特征，按目录修订建立会话，核对跨通知边界的二进制回环和关闭回执。随后停用同一归档，核对运行时已停止、设备目录已撤回提供方、原服务发现参数再次查询被拒，检查 `ble_installed` 中的 `disabled=true withdrawn=true`。只连接模拟提供方，无需蓝牙适配器，真实 GATT 另验。

Windows 暂存、Linux 和 macOS 离线安装都直接调用[随包分帧器](../../src-tauri/src/host_bridge/node_intents/reference_framing_tests.rs)。核对内嵌归档摘要和运行代次，分两次发送 Virtual Echo 数据，首段接收完成后再发送余下字节。检查跨段帧和后一帧的正文、会话代次及字节区间，保留 `framing_installed` 记录。

Linux 和 macOS 离线安装及 Windows 暂存均用[签名主题](../../src-tauri/src/host_bridge/node_intents/reference_theme_tests.rs)验证安装版 Host。独立目录启动时移除 PATH 和开发运行时覆盖，核对进程身份、签名包摘要、主题配色及后台配置查询。停用后主题从目录消失，先前构造的配置请求应返回 `UNSUPPORTED_CAPABILITY`。按停用回执的修订重新启用，核对原主题只出现一次、配色与来源未变、后台配置可读。将 `theme_installed` 中的归档摘要与 `signed-theme.json` 对照，核实 `stale_denied=true restored=true` 和 `theme_formal_host` 退出记录。窗口配色另按[签名主题](./desktop.md#签名主题)复验。

**安装参考测试收据。** Linux 和 macOS 在断网组跑七项，另在仅回环组跑 BLE。两组结束后，[共用验证器](../../scripts/installed-references.mjs)逐组核对测试名与结果，复算六份插件归档的摘要，检查主题、分帧、BLE 回执和 MDF4 实物。下载 `verified-references.json` 和 `reference-mdf4/native-roundtrip.mf4`，核对候选、目标、安装形式与 `desktop-notices.json` 的安装包摘要，再按 `mdf4` 复算文件长度和 SHA-256。Windows 仍按上面的跨机流程合跑八项。

已从 `b504a10d` 四个目标的归档分别下载 MDF4 文件原件，逐份核对收据并比较文件内容。四份均为 1,891 字节，SHA-256 均为 `9b8af87b353a591fd31d7dcf0f115bfa8db1c1530718a0f411b964b1ebe0d9e6`。

### 发行候选检查

进入 M6 时，按[验收场景映射](../requirements.md#附件验收方案与功能映射)核对发行范围及前序阶段的软件证据。在候选阶段前，有条件的最低系统、实物对端和安装失败路径先做定向预验。阶段结果与正式发行证据分别登记。例如 T04 此时已有能力与配置回执，接线与仪器结果留在 M6 实测。PERF-08 的实际 72 小时在本阶段完成。T14 在 M2 验证离线包，在 M3 验证后台升级，M6 用发行候选核验 Windows 断网实装和最终产物。退出 M6 时逐项核对适用的软件、硬件和发行证据，排除或推迟项沿用账本中的范围决定。

安装升级前先按变更选择数据验证：CAS 冲突、未来格式拒写、读/写/备份失败、替换竞态及中断恢复均核对原件和最终状态。隔离恢复同时检查暂存、明确重启、归档及回滚；只读 fixture 或成功返回不足以确认恢复正确。

按实际系统覆盖安装、首次/重复启动、卸载、系统 WebView、协议关联、自启动与窗口恢复；更新使用两个不同版本核对下载/验签、工作协商、安装、重启和失败恢复。Windows portable 单独验证，macOS 签名/公证、Linux 包格式分别记录。

按[平台目标](../requirements.md#平台目标)在最低支持系统核验安装与运行。Windows 实测目标芯片、接线、流控、BREAK、拔插与休眠，并用两台物理机在 IPv4/IPv6 下互换 LAN 角色。macOS/Linux 做实现与虚拟设备验证。三平台各自用固定 release 和典型负载实际运行 72 小时，记录机器、完整进程树、吞吐、队列、CPU/RSS 和控制延迟。

初始软件参考负载为单会话 11,520 B/s、四会话各 100 KiB/s、八会话各 1 MiB/s。每次正式验收前固定候选摘要、机器与系统、负载和持续时间，登记控制延迟分位数、RSS 与队列预算及允许的资源增长。3/6/12 Mbps 对每种速率单列适配器、对端、流控和缺失、重复、乱序的判定。百万点/60FPS 固定通道、可见区及采样方法，记录帧时间与降采样覆盖。满队列保留实际缺口或停止原因。登记的阈值随候选留证，复跑沿用同一负载与判定。
