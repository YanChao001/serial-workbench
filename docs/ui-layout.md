# 串口工作台界面入口与需求落位

用[需求 ID](./requirements.md)查主入口、关联操作和反馈位置。表中包含全部 247 项，含排除或延期的 3 项。实际交付情况查[需求账本](./feature-status.json)。

[导航与数据归属](#导航与数据归属) · [工具分组](#工作台工具的分组) · [界面位置](#界面位置) · [按 ID 查找](#需求落位表) · [GUI 规范](./gui-design.md)

## 导航与数据归属

| 稳定入口                     | 用户要完成的事                                 | 内容跟随的对象                                                                   |
| ---------------------------- | ---------------------------------------------- | -------------------------------------------------------------------------------- |
| 收发调试 `/`                 | 连接设备、观察或发送、使用当前会话的工具       | 当前 Host、设备、会话与代次。Raw、字段和图表的同一处选择关联到源事件和字节范围。 |
| 终端 `/terminal`             | 查看 ANSI 屏幕、回滚搜索与键盘交互             | 跟随当前实时会话。离开终端后需重新开启键盘发送。                                 |
| Modbus 主站 `/modbus/master` | 读写寄存器、监视、设置事务时序                 | 跟随当前会话和设备。只读会话仅跟随数据，不开放写入。                             |
| Modbus 从站 `/modbus/slave`  | 编辑设备模型、模拟请求、运行实时从站           | 本地模型可离线验证。实时响应取决于当前会话与插件授权。                           |
| 插件 `/plugins`              | 查看、安装、更新、启用扩展及入口               | 来源、版本、兼容性与执行信任。专业工具可从已授权会话直达。                       |
| 设置 `/settings`             | 调整全局偏好、管理本机对外入口、查看系统与更新 | 现有偏好或本机控制身份。更新、恢复、桌面与诊断沿用既有次级路由。                 |
| 工作台内的工具、任务与活动   | 进入当前会话的专项工具或查已受理动作的结果     | 打开工具时携带目标。任务和活动通过原操作定位，关闭视图后仍按 Host 回执更新。     |
| 平台原生界面                 | 选择文件、处理系统授权、安装与卸载             | 发起动作的客户端和目标。对话框关闭后回到原字段、焦点和结果区。                   |

继承 [AppShell](../src/layouts/app-shell.tsx)、[路由元数据](../src/routes.tsx) 与命令目录。调试页共用顶部连接与会话标签，收发、终端和 Modbus 各自使用完整内容区。功能的配置、预览、确认与结果放在能完成同一个任务的容器。原界面的直接按钮、更多菜单和命令面板可以同时定位到该容器，名称、当前目标和可用条件从同一个入口定义取得。应用级偏好和本机权限在设置与本机确认处处理。

### 工作台工具的分组

下表是后续布局的任务分组草案。当前产品的「工作区菜单」直接列出文件传输、运行脚本等工具。工具内部按任务使用页签与正文分区。命令面板继续从现有命令和 Host 能力发现入口。会话对比使用两个显式数据源。 [现有连接栏与工作区菜单](../src/features/workbench/workbench-connection.tsx) · [命令绑定](../src/features/workbench/workbench-commands.tsx)

| 任务组       | 首选入口及下钻位置                                                                                                                       |
| ------------ | ---------------------------------------------------------------------------------------------------------------------------------------- |
| 连接与会话   | 设备库、会话控制、工作区配置与会话模板。局域网远端连接从当前连接入口选 Host，本机共享权限从设置管理。                                    |
| 观察与协议   | 终端和 Modbus 主从站从侧栏进入。会话对比、指标与分帧沿用会话工具入口。寄存器写回在主站工具内确认。                                       |
| 传输与自动化 | 文件传输、序列、定时发送、广播、规则及测试。立即发送、命令库和发送配置保留在发送区。设备文件管理和烧录共享设备定位，各有操作表单和回执。 |
| 录制与回放   | 录制工具承载写盘配置，打开录制进入只读回放。导出和发送式回放各用明确的预览与确认。                                                       |
| 任务与诊断   | 任务查进度、停止和回执，活动查来源与跟随。当前会话诊断在原目标处打开，系统诊断和更新从设置进入。                                         |

## 界面位置

按区域名称查入口及宽窄窗行为，末列指向实际组件或专项验收。 [GUI 布局模式](./gui-design.md#布局模式) · [验收与证据](./gui-design.md#验收与证据)

<!-- prettier-ignore -->
| 区域 | 入口 | 宽窗 | 窄窗 | 参考 |
| --- | --- | --- | --- | --- |
| 应用外壳／窗口与命令 | 应用标题栏、导航及帮助 | 应用菜单、命令面板、窗口状态 | 原位置保留单行，折叠菜单及侧栏 | [对照](../src/layouts/app-shell.tsx) |
| 工作台／连接栏与会话标签 | 顶部连接栏、下方会话标签 | 工作区、端口、参数、连接、会话及状态 | 次操作进菜单，连接与发送可达，标签独立滚动 | [对照](../src/features/workbench/workbench-connection.tsx) |
| 工作台／设备库 | 端口选择旁的设备管理入口 | 设备清单、最近／收藏、身份明细、重绑定 | 清单与详情分栏滚动，确认保留当前所选目标 | [对照](../src/features/workbench/device-library.tsx) |
| 工作台／连接配置 | 连接栏的参数与连接配置 | 设备后端、基础参数、按类型展开的高级字段、实际读回 | 字段从共享标签列变为标签在上，反馈就近 | [对照](../src/features/workbench/serial-configuration-fields.tsx) |
| 工作台／会话控制 | 当前会话工具 → 会话控制 | 控制线、读入状态、Break、排空、清空、动作回执 | 顶部保留目标和页签，分开应用队列、驱动排空与清理，底部保留取消入口和等待结果 | [对照](../src/features/workbench/session-controls.tsx) |
| 工作台／工作区与视图布局 | 工作区菜单 → 编辑／布局 | 目录随展开更新。点选串口后直接加入视图草稿。文件菜单直达配置导入、两种导出和实验包。窗口及底栏尺寸随视口确定，切换步骤时保持位置。文件和粘贴是并列导入方式，预览后确认。版本冲突时可查看最新版本 | 窄窗把连接预设移到视图后，正文滚动，底部操作常显 | [对照](../src/features/workbench/workspace-editor.tsx) |
| 工作台／原始流 | 中央接收区 → 文本／HEX | 方向时间、字节、查找过滤、选区、跟随、缺口 | 查找使用区内预留位，次动作进菜单，数据区独立滚动 | [对照](../src/features/workbench/stream-view.tsx) |
| 工作台／终端 | 侧栏 → 终端，或接收区的 ANSI 显示 | 屏幕、键盘模式、回滚搜索、连接及安全提示 | 终端保留字号和可用列，模式动作收进同组菜单 | [对照](../src/features/workbench/ansi-screen.tsx) |
| 工作台／会话对比 | 当前会话工具 → 双会话对比 | 左右目标、对齐方式、两份独立数据和差异 | A、B 顺序纵排，各自可聚焦滚动 | [双会话对比](../src/features/workbench/live-session-comparison.tsx) |
| 工作台／字段与寄存器 | 接收区解码结果，写回从 Modbus 主站或协议工具进入 | 字段、值、单位、质量、字节来源，支持从观察跳到对应工具的所选行 | 表格在数据区横滚，写回的目标和确认留在协议工具 | [对照](../src/features/workbench/modbus-register-tool.tsx) |
| 工作台／图表与监控 | 当前会话的图表视图 | 数据源、范围、曲线或仪表、选点、读数、导出 | 保留图表与坐标，统计和来源下移 | [对照](../src/features/workbench/field-chart.tsx) |
| 工作台／发送区 | 常显底栏 | 文本按 Enter 换行，行输入按 Enter 发送非空单行，沿用所选行尾。切到 HEX、更换会话或装载命令后需重新选择行输入。保留草稿、字节数、发送、失败及本次回执 | 次操作入菜单，草稿与主按钮保留可达 | [对照](../src/features/workbench/send-panel.tsx) |
| 工作台／命令库与发送历史 | 发送区 → 命令库／历史 | 分组、搜索、命令条目、正文、变量、预览、使用 | 列表先行，点选后进入编辑，返回保留草稿来源 | [入口](../src/features/workbench/command-library.tsx) · [面板](../src/features/workbench/command-library-panel.tsx) · [模板](../src/features/workbench/command-template-application.tsx) |
| 工作台／发送配置 | 发送区的配置菜单 | 行尾、编码、转义、字符映射、校验及前处理和最终样本 | 步序纵列，错误紧跟单步，预览与回执收进本组 | [发送前处理设置](../src/features/workbench/send-preprocess-settings.tsx) |
| 工作台／分帧与协议定义 | 当前会话工具 → 协议分帧 | 分帧、字段、校验、模板、样本、未解析数据 | 配置先行，原字节与解析结果分别在内部滚动 | [分帧](../src/features/workbench/framing-tool.tsx) · [字段编辑](../src/features/workbench/protocol-field-preview.tsx) |
| 工作台／Modbus | 侧栏 → Modbus 主站或从站，协议分帧与目录直达独立页 | 报文、主站时序、寄存器与监视、从站模拟 | 保留页签顺序，实时写入、模拟和离线输出各有目标 | [主站事务验收](./acceptance/protocols.md#modbus-主站事务参考动作proto-09proto-17proto-20) |
| 工作台／协议候选与草案 | 协议分帧或回放字段图 → 协议学习模式 | 选样、定位证据、按帧长编辑与保存草案 | 宽窗并排显示候选与证据，窄窗纵排。编辑区独立于选样 | [对照](../src/features/workbench/protocol-learning-tool.tsx) |
| 工作台／文件传输 | 工作区菜单 → 文件传输，发送区保留同源快捷入口 | 源文件、字节范围、协议或裸传、速率、预览、进度 | 文件行与范围降列。当前目标、范围和短样本或样本状态与确认一起可见 | [文件拖放验收](./acceptance/transfer.md#文件拖放发送io-18) |
| 工作台／设备文件与烧录 | 工作区菜单 → 文件传输 → 设备文件（当前会话支持时）。本机原生串口在同一工具选择「固件」 | 设备文件选择目录与文件；烧录选择工具、固件及擦除范围，并查看结果 | 各自先显示目标。文件操作在当前列表反馈，烧录回执位于表单上方 | [烧录交接基础](../crates/host/src/transmission/tool_handoff.rs) |
| 工作台／发送任务与自动化 | 当前会话工具 → 定时发送／命令序列／广播／规则／日历 | 目标、触发或步骤、发送预览、逐轮状态和停止 | 条件与结果依序纵排，步骤操作仍可键盘触达 | [对照](../src/features/workbench/command-sequence-tool.tsx) |
| 工作台／脚本编辑与调试 | 工作区菜单 → 运行脚本 | 脚本和运行时、工具权限、编辑、调试结果与输出 | 编辑居首，输出和变量移到正文后或同级切换位 | [对照](../packages/plugin-sdk/README.md) |
| 工作台／测试套件与夹具 | 当前会话工具 → 测试用例与报告 | 用例、样本、输入行、断言、运行、报告与导出 | 用例选择与详情依序显示，长结果本区滚动 | [对照](../src/features/workbench/test-suite-tool.tsx) |
| 工作台／录制 | 当前会话录制入口 → 录制工具 | 来源、文件、容量／分卷、脱敏、写入和验证水位 | 文件行降列，状态在操作下方，停止动作仍可达 | [录制工具](../src/features/workbench/capture-tools.tsx) |
| 工作台／回放与证据导出 | 录制工具 → 打开回放／回放栏 | 录制来源、只读回放、索引、定位、导出与独立发送预览 | 搜索与定位进回放工具菜单，保持回放控制与退出 | [录制内搜索](../src/features/workbench/replay-search-tool.tsx) |
| 工作台／复现实验与共享 | 工作区 → 文件 → 实验包 | 配置与样本、版本依赖、差异和敏感正文预览、导入结果 | 清单、差异及确认按原顺序纵排 | [复现实验包工具](../src/features/workbench/experiment-package-tool.tsx) |
| 工作台／任务与回执 | 任务面板／当前操作的详情 | 目标、接纳、进度、停止等待、终态、真实回执 | 多项按状态与关键词筛选，进行中优先。目标与时间同组，列表独立滚动 | [对照](../src/features/workbench/operation-panel.tsx) |
| 工作台／活动跟随与接管 | 活动面板与任务原入口 | 来源、跟随窗口、输入、过程与结果、暂停及接管 | 进度与控制置于选中活动，层叠详情逐层退出 | [对照](../src/features/workbench/activity-panel.tsx) |
| 工作台／指标与缺口 | 会话状态栏 → 指标详情 | 字节、帧、队列、磁盘、时间源、读者与设备来源 | 常显指标保留少量关键项，分源详情按组折行 | [对照](../src/features/workbench/metrics-panel.tsx) |
| 工作台／诊断与自检 | 当前会话工具 → 诊断／环回自检，也可从设置打开全局诊断 | 目标、检查建议、接线、样本、报告及验证动作 | 按检查步骤纵排，异常靠近原步骤，报告单区滚动 | [环回自检验收](./acceptance/desktop.md#环回自检diag-01line-15) |
| 工作台／UART 波形与仪器 | 工作区菜单 → 离线 UART 波形。仪器联动为规划项 | 文件或仪器、采样率、方向、时间轴、位解码和证据 | 来源在上，波形区独立横滚，位详情顺接 | [对照](../packages/plugin-sdk/examples/uart-gold.ts) |
| 插件／插件列表与详情 | 主导航的插件 | 已安装、可用扩展、详情、来源、版本、信任、能力及管理 | 卡片降为单列，详情使用独立对话框，关闭返回原卡片 | [对照](../src/pages/plugins.tsx) |
| 插件／插件视图与专业分析 | 受信插件详情／当前工作台对应工具 | 插件内容、来源、范围、图表、专业结果与导出 | 插件接管正文后仍保留关闭，统计和报告下移 | [插件视图](../src/features/plugins/browser-plugin-view.tsx) |
| 设置／浏览器访问与接管确认 | 设置 → 窗口与运行 → 浏览器访问。写入接管由本机确认 | 实际授权、下一次配对、一次性码、撤权和目标影响 | 标签、字段和复制纵排，关闭与拒绝始终可达 | [配对工作台验收](./acceptance/lan.md#真实配对工作台专项) |
| 设置／局域网共享与远端连接 | 设置 → 窗口与运行 → 局域网共享。远端用工作区菜单 → 局域网连接 | 本机共享、设备、对端身份、信任、读写租约和断网状态 | 共享与连接顺序纵排，目标及权限各自可读 | [对照](../src/features/lan/lan-access-settings.tsx) |
| 共用行为／权限与来源管理 | 插件 → 管理来源、已安装插件详情，以及相关操作的本机确认 | 当前身份、目标范围、凭据引用、执行信任、授权和撤销 | 用户先看到作用目标及范围，确认前显示实际影响 | [对照](./architecture.md#安全与恢复) |
| 设置／外观、输入与应用偏好 | 设置搜索 → 对应设置项 | 主题、透明度、字体、编码默认值、语言、快捷键、通知、托盘 | 列数随实际容器降，错误和保存状态留在原设置项 | [对照](../src/pages/settings.tsx) |
| 设置／系统状态、恢复与更新 | 设置 → 更新或诊断，启动隔离时直接进入 `/recovery` | 当前版本、就绪状态、回滚、原件、便携目录及接续动作 | 状态先行、操作下排，技术路径断行并提供复制 | [更新与启动恢复用例](../e2e/browser/update-notes.spec.ts) |
| 系统界面／平台原生交互 | 应用触发的系统对话框、通知与安装向导 | 系统目标、文件或操作范围、确认或取消、应用接回结果 | 沿平台缩放与焦点，应用侧的来源、进度与终态仍靠近原入口 | [安装与发行验收](./acceptance/release.md#安装与发行验收) |
| 共用行为／共享契约与可观测行为 | 无独立页面，使用对应入口的状态、结果或证据 | 真实 API 回执、权限拒绝、性能、资源和无障碍证据 | 随所在容器走同一路径 | [对照](./requirements.md#全局要求) |
| 范围边界／范围外 | 保留矩阵中的排除或延期说明 | 在矩阵查出处 | 按后续范围评审安排 | [对照](./requirements.md#范围边界) |

## 界面审查进度

[界面位置](#界面位置)按应用外壳、工作台、插件、设置与系统界面分区，另列共用行为和范围边界。下表按用户操作追踪优先级、结果、证据和接续条件。P0 先查误发、误删、目标错绑、状态失真与焦点阻塞，P1 优先高频操作，P2 补齐专业工具和低频入口。[实测](./gui-design.md#验收与证据)区分无头、配对和原生环境，表中有证据的操作仍可能有平台待验项。

**回扫方法。** 先对照[分区复查队列](#分区复查队列)定位待审条件和历史操作。从根目录运行 `node scripts/ui-inventory.mjs` 查看[入口统计](../scripts/ui-inventory.mjs)和表中缺 PR 的行。加 `--list` 定位到源码行列。清单覆盖主前端、启动页、插件 SDK 示例、桌面壳及配对端脚本。`announcement` 包含状态、警告、日志和 `aria-live` 设置，包括关闭播报的位置。核对实际可见性、焦点与更新频率。另查 [Rust 生成的窗口标记](../src-tauri/src/node_view/protocol.rs)、动态标签、原生菜单和安装包内的实际页面。标签、事件与属性转发可能指向同一个组件，不能相加或计作验收。对照变更新增或移除的入口，沿调用方检查显示条件、权限、键盘、等待、失败与恢复。共用控件抽查不同场景，更新对应行并保留未验条件。

- `layerHandler` 标出 JSX 和对象字面量中的浮层处理，`focusTarget` 标出 JSX 指定的焦点目标。检查组字、长按和连续弹层，确认一次 Esc 只退出当前层，Tab 或外部点击后焦点不会跳回。原入口消失或禁用时检查实际落点。
- `eventProp` 标出对象字面量里的交互属性、简写和方法，含捕获阶段。对照 `spread` 查定义和使用位置。动态属性名、主前端目录之外的插件壳和运行时生成的界面另查。
- `spread` 标出展开属性的标签，包括已识别的弹窗和控件。沿共享函数追到调用方，例如从 `confirmationKeys` 查到局域网授权和命令库冲突确认。仅传样式或数据的展开不算新操作。
- `listener` 标出原生事件监听注册。动态事件名、运行时挂载和系统菜单等另行追踪。

- [10 条路由](../src/routes.tsx)中，4 个调试页、插件、设置、独立诊断和恢复页分别查操作记录。[旧桌面入口](../src/pages/desktop.test.tsx)与[旧更新入口](../e2e/browser/update-navigation.spec.ts)跳转到设置，只验跳转和目标定位，复用设置页结论。另对照[设置搜索项](../src/commands/settings-search.ts)、[全局命令](../src/providers/commands.tsx)和[专用连接表单](../src/features/workbench/connection-transport.ts)。脚本按非测试 TS/TSX 中的源码位置计数，命令对象和注册调用分别列出。一个位置可能动态生成多项操作，封装和调用也可能分别计入。
- 另查[桌面托盘](../src-tauri/src/desktop.rs)、[工作台挂载点](../src/features/workbench/workspace-layout.tsx)、[插件命令](../src/features/plugins/plugin-commands.tsx)、插件 JSON、[协议面板](../src/features/workbench/protocol-fields-tool.tsx)与实际菜单。原生界面、条件分支和运行时来源需要按场景复核。
- 由事件号截断[追查工作区输入](https://github.com/YanChao001/serial-workbench/pull/1609)和[粘贴与长度限制](https://github.com/YanChao001/serial-workbench/pull/1618)，逐项检查超长文本、有效前缀与分行。指针捕获另追到侧栏、分隔条、收发区、仪表格、[会话拖出](https://github.com/YanChao001/serial-workbench/pull/1619)和[按住连发](./acceptance/io.md#一键与热键发送io-08)。

| 优先级 | 入口与操作                                         | 本轮结果及接续                                                                                                                                                                                                                                                                                                                                            |
| ------ | -------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| P0     | 单页渲染失败 → 重试、返回和重载                    | [#1882](https://github.com/YanChao001/serial-workbench/pull/1882) 错误正文曾横向溢出。已验[详情、重复按键和取消重载后保留其他草稿](./acceptance/desktop.md#可访问性矩阵ux-14)。                                                                                                                                                                           |
| P0     | 应用渲染失败 → 查看详情与重载                      | [#1882](https://github.com/YanChao001/serial-workbench/pull/1882) 长错误曾将重载挤出窗口。已验独立显示、可滚动详情和键盘重载。                                                                                                                                                                                                                            |
| P0     | 命令库模板与草稿                                   | [#1382](https://github.com/YanChao001/serial-workbench/pull/1382) 复现变量回车误覆盖，改为预览后显式载入。无头验过选词、普通回车、取消、空稿和替换。                                                                                                                                                                                                      |
| P0     | 发送草稿和混合输入的选区                           | [#1457](https://github.com/YanChao001/serial-workbench/pull/1457) 改绑窗口快捷键后先松修饰键，重复 Enter 曾覆盖选区。混合输入跨焦点和组字也曾误换行。[#1822](https://github.com/YanChao001/serial-workbench/pull/1822) [混合输入](./acceptance/io.md#发送草稿转义io-03)暂停未确认的预览与应用，保留主草稿。原生输入法待复核。                             |
| P0     | 发送区保存、清空、持续发送、快捷键与组字           | [#1380](https://github.com/YanChao001/serial-workbench/pull/1380) 无头复现长按跨焦点误清。保存与清空改为独立按键。[#1821](https://github.com/YanChao001/serial-workbench/pull/1821) [组字时按下](./acceptance/io.md#一键与热键发送io-08)曾误发或保存拼音、清空草稿。已验松手前确认、长按回车与取消，系统输入法待复核。                                    |
| P0     | 启动恢复、未保存确认、通知、关闭与重启             | [#1379](https://github.com/YanChao001/serial-workbench/pull/1379) 忽略过期回执，活动任务缺失仍报错。[#1638](https://github.com/YanChao001/serial-workbench/pull/1638) [连接栏](./acceptance/connections.md#端口枚举与友好名conn-01)保留目标与草稿。[临时选项离开确认](./acceptance/transfer.md#文件传输进度xfer-04)。                                     |
| P0     | 浏览器配对、局域网共享、活动接管、远端撤权         | [#1389](https://github.com/YanChao001/serial-workbench/pull/1389) 浏览器写入接管已区分同名端口，已验长客户端名、目标缺失、拒绝、失败后重试及配对跨窗更新。                                                                                                                                                                                                |
| P0     | 局域网会话权限与写入控制                           | [#1390](https://github.com/YanChao001/serial-workbench/pull/1390) 配对替换、权限变更和目标离线使旧确认失效。已验提交前复查、后台刷新、离线重返与无过期请求。[#1391](https://github.com/YanChao001/serial-workbench/pull/1391) 已验同名共享目标、窄窗计数、Esc 取消、客户端消失后焦点与操作完成。                                                          |
| P0     | 局域网远端串口与连接恢复                           | [#1392](https://github.com/YanChao001/serial-workbench/pull/1392) 已验断线目标、离线编辑、重试焦点与零误发。[#1393](https://github.com/YanChao001/serial-workbench/pull/1393) 已验只读、拒发后改稿、读取撤权、标签和恢复后显式发送。                                                                                                                      |
| P0     | 共享串口文件选择、传输与其他发送入口               | [#1394](https://github.com/YanChao001/serial-workbench/pull/1394) 已验快速发送与传输面板撤权、视图切换、释放旧文件、恢复后重选和窗口内提示。[#1395](https://github.com/YanChao001/serial-workbench/pull/1395) 已验共享发送历史的权限隔离、逐条重发、断线重连和关闭焦点。                                                                                  |
| P0     | 循环、日历与多目标发送                             | [#1396](https://github.com/YanChao001/serial-workbench/pull/1396) 已验两类定时任务在权限检查期间撤权、恢复后零补发、写入受限时的提示、草稿保护与已接纳任务的停止。[#1397](https://github.com/YanChao001/serial-workbench/pull/1397) 已验广播授权期间逐端口撤权、换代、请求关闭、保留原回执和再次发送范围。                                                |
| P0     | 命令序列与测试套件                                 | [#1398](https://github.com/YanChao001/serial-workbench/pull/1398) 序列撤权、关窗、草稿、超限、文件交接与只读停止。[#1399](https://github.com/YanChao001/serial-workbench/pull/1399) 套件超限、关闭、撤权、停止与导出。另验 [JSON 高亮](./acceptance/automation.md#命令序列io-10)。                                                                        |
| P0     | 规则触发与自动应答                                 | [#1400](https://github.com/YanChao001/serial-workbench/pull/1400) 已验规则超限输入、字段预览、启动前撤权与关闭、匹配后停止和延时取消。                                                                                                                                                                                                                    |
| P0     | 发送预处理、校验和行尾                             | [#1403](https://github.com/YanChao001/serial-workbench/pull/1403) 已验定义与偏移超限、跨行分隔、旧预览撤销、示例恢复、移焦回车和最终字节。 [#1805](https://github.com/YanChao001/serial-workbench/pull/1805) 修复 Shift-JIS 切换模式时字节数不变但内容改变的问题，核对原稿、行尾、校验和模拟端收包。                                                      |
| P0     | 主发送草稿、跨工作区保存与退出                     | [#1404](https://github.com/YanChao001/serial-workbench/pull/1404) 已验单条上限、跨工作区同名视图、取消退出和显式发送。[#1405](https://github.com/YanChao001/serial-workbench/pull/1405) 已验关闭视图后找回、129 条时取消和确认移除、容量拒绝后缩短重试。原生多窗共用文件触顶待联验。                                                                      |
| P0     | 长内容粘贴与实际发送范围                           | [#1401](https://github.com/YanChao001/serial-workbench/pull/1401) 已验序列、循环、日历任务六个 HEX 字段的超限与跨行粘贴、无效时零提交。[#1402](https://github.com/YanChao001/serial-workbench/pull/1402) 已验混合输入、命令库正文和变量超限、修正后保存重读与发送。                                                                                       |
| P1     | 命令库、发送历史与发送配置                         | [#1381](https://github.com/YanChao001/serial-workbench/pull/1381) 双栏对齐，备注换行，分页常驻。[#1632](https://github.com/YanChao001/serial-workbench/pull/1632) 区分同前缀名称、移动目标和退出层级。[#1636](https://github.com/YanChao001/serial-workbench/pull/1636) [按页筛选](./acceptance/io.md#命令库归档io-07)保留输入和焦点。                    |
| P0     | 发送历史筛选、固定与重发                           | [#1384](https://github.com/YanChao001/serial-workbench/pull/1384) 预编辑不再隐藏选中项，Esc 先清空，提示未显示的选择。已验重发与停止按键、撤权、固定和恢复。                                                                                                                                                                                              |
| P1     | 连接栏、设备库、配置、会话控制与标签菜单           | [#1383](https://github.com/YanChao001/serial-workbench/pull/1383) 筛选组字。[#1385](https://github.com/YanChao001/serial-workbench/pull/1385) 同名重绑与回焦。[#1386](https://github.com/YanChao001/serial-workbench/pull/1386) 断开、重连及晚回执。[#1871](https://github.com/YanChao001/serial-workbench/pull/1871) 短列表对齐，长端口保留尾号。        |
| P1     | 打开失败、切换目标与插件连接参数                   | [#1387](https://github.com/YanChao001/serial-workbench/pull/1387) 通知注明请求时的设备，已验同名切换、晚到成功与失败、键盘重试和零写入。[#1388](https://github.com/YanChao001/serial-workbench/pull/1388) 已验长草稿、长按、失败重试与放弃确认。[选词与回焦](./acceptance/connections.md#连接类型与能力conn-15)覆盖打开和发现。                           |
| P1     | 侧栏导航与停靠                                     | [#1406](https://github.com/YanChao001/serial-workbench/pull/1406) 已验侧栏中英文标签、小数像素截断、键盘提示、长按 Enter、取消调宽、左右停靠和折叠恢复。                                                                                                                                                                                                  |
| P1     | 标题栏、菜单与窄窗导航                             | [#1407](https://github.com/YanChao001/serial-workbench/pull/1407) 已验跨宽度焦点、隐藏菜单、长按和组字保护。[#1816](https://github.com/YanChao001/serial-workbench/pull/1816) [窄窗大字号](./acceptance/desktop.md#菜单与侧栏布局)下页面名可读，菜单按实际绑定单独提供快捷键。                                                                            |
| P1     | 快速操作与命令搜索                                 | [#1408](https://github.com/YanChao001/serial-workbench/pull/1408) 已验长按、组字、空态、单项、插件长名与跨组选择、执行与回焦。[#1883](https://github.com/YanChao001/serial-workbench/pull/1883) [缩窗保留键盘定位](./acceptance/clients.md#工作台命令搜索ux-01)。                                                                                         |
| P0     | 旧快捷键与固定操作冲突                             | [#1458](https://github.com/YanChao001/serial-workbench/pull/1458) 旧绑定占用 F1 时曾无法进速查。已验中英窗口、只读查看、冲突原因、显式移除或恢复默认、保留无关配置和 ANSI 零误发。                                                                                                                                                                        |
| P1     | 快捷键速查与改键                                   | [#1409](https://github.com/YanChao001/serial-workbench/pull/1409) 已验筛选、窄窗长键位与冲突提示、改键后焦点、长按保存、取消和移除，以及受控全局热键的等待与失败。待平台读屏和真实输入法复验。                                                                                                                                                            |
| P1     | 托盘与退出确认                                     | [#1412](https://github.com/YanChao001/serial-workbench/pull/1412) 已验托盘不可用时的偏好与焦点、关闭和退出范围、双窗取消与草稿。[Windows 单屏](./acceptance/desktop.md#通知与托盘ux-07)已验托盘唤回，多屏、折叠区和通知点击另验。                                                                                                                         |
| P1     | 其他命令与帮助                                     | [#1413](https://github.com/YanChao001/serial-workbench/pull/1413) 已验从菜单、窄窗和快速操作进入关于，切换两份许可材料、重试、导出和返回原控件。[#1414](https://github.com/YanChao001/serial-workbench/pull/1414) 已验设置直达、帮助链接和更新命令。其余仅命令可达的操作随所属界面逐项核对。                                                              |
| P1     | 全屏与窗口                                         | [#1410](https://github.com/YanChao001/serial-workbench/pull/1410) 全屏移焦、Esc、选区、触屏及停靠。[#1411](https://github.com/YanChao001/serial-workbench/pull/1411) 主次窗防重复、重试、会话与草稿。[#1415](https://github.com/YanChao001/serial-workbench/pull/1415) 退出全屏去重、双快捷键、还原和异步竞态。跨屏另验。                                 |
| P0     | 工作区还原与导出                                   | [#1416](https://github.com/YanChao001/serial-workbench/pull/1416) 已验还原确认、过期确认失效、导出范围、等待和回焦。原生文件选择另验。                                                                                                                                                                                                                    |
| P0     | 工作区目录、切换、保存副本与删除                   | [#1417](https://github.com/YanChao001/serial-workbench/pull/1417) 已验同名选择与删除、版本变化、取消与组字、切换后回焦和原件保留。跨窗口同写另验。                                                                                                                                                                                                        |
| P0     | 工作区配置导入                                     | [#1418](https://github.com/YanChao001/serial-workbench/pull/1418) 已验显式导入、换源、取消保留原稿、冲突重试及回焦。原生选取与跨窗退出另验。[#1913](https://github.com/YanChao001/serial-workbench/pull/1913) [图表原文](./acceptance/clients.md#视图图表绑定viz-12)。                                                                                    |
| P0     | 视图选择、复制与移除                               | [#1419](https://github.com/YanChao001/serial-workbench/pull/1419) 移除中间项原会跳回首项。已验同名目标、取消、长按、组字、过期确认失效、相邻选中、末项回焦、独立复制及保留其他修改。                                                                                                                                                                      |
| P1     | 收发区停靠、折叠与草稿框高度                       | [#1420](https://github.com/YanChao001/serial-workbench/pull/1420) 长按回车曾立即展开刚折叠的面板，窄窗左右拖动预览和实际位置不符。已验菜单、拖动取消、回焦、宽窄切换、草稿与布局保存、双页独立偏好。                                                                                                                                                      |
| P1     | 发送工具栏                                         | [#1421](https://github.com/YanChao001/serial-workbench/pull/1421) 400 像素且侧栏收起时，清空按钮曾独占第三行。已验成组换行、侧栏展开与收起、键盘往返、原稿保留、宽窗复原和保存高度。                                                                                                                                                                      |
| P1     | 接收工具栏                                         | [#1422](https://github.com/YanChao001/serial-workbench/pull/1422) 400 像素展开侧栏时曾超出 87 像素，显示和清空被裁切。已验中英文文本和 HEX、键盘返回、分帧定位、录制详情与回放。 [#1624](https://github.com/YanChao001/serial-workbench/pull/1624) 已验短窗编码列表 Home 和 End 全项可见，Esc 返回。                                                      |
| P1     | 连接栏窄窗操作                                     | [#1423](https://github.com/YanChao001/serial-workbench/pull/1423) 320 像素展开侧栏时未连接的工具栏超出 72 像素。已验中英文、未连接和已连接、菜单回焦、会话切换、同名来源和共享设备重试。                                                                                                                                                                  |
| P0     | 回看、冻结和清空接收视图                           | [#1424](https://github.com/YanChao001/serial-workbench/pull/1424) 按住 Enter 冻结后曾恢复显示，移焦还会清空视图。已验独立按键、回焦与新数据、窄窗状态和字节统计、ANSI 键盘隔离。系统输入法另验。                                                                                                                                                          |
| P1     | 接收选区与复制菜单                                 | [#1425](https://github.com/YanChao001/serial-workbench/pull/1425) 高亮曾使复制丢失正文末尾换行。已验正反向选择、跨记录分隔、HEX 偏移和键盘菜单回焦。系统剪贴板另验。                                                                                                                                                                                      |
| P1     | 接收时间与字节数                                   | [#1426](https://github.com/YanChao001/serial-workbench/pull/1426) 展开侧栏曾截断时刻。已验 320、400、720 像素的本地时间和自定义 UTC，窄时按需换行，保留原始精度和字节数。                                                                                                                                                                                 |
| P1     | 原始流查找、筛选与长记录定位                       | [#1427](https://github.com/YanChao001/serial-workbench/pull/1427) 查找曾只滚动，长记录不展开，隐藏结果仍显示序号。已验跨行方向、偏移、命中页、隐藏数、键盘和窄窗。系统输入法另验。[#1802](https://github.com/YanChao001/serial-workbench/pull/1802) [定位长行命中并核对复制](./acceptance/display.md#查找与过滤的录制一致性disp-12)。                     |
| P0     | 发送模式与转义转换                                 | [#1428](https://github.com/YanChao001/serial-workbench/pull/1428) 重复回车曾启用行输入或改写草稿。已验独立按键、组字期间不插入换行、行输入提示、命令覆盖和首次连接重置。[#1822](https://github.com/YanChao001/serial-workbench/pull/1822) 选词中按下转换按钮曾写入拼音字节，现须独立确认。原生选词另验。                                                  |
| P0     | 发送目标与回执                                     | [#1429](https://github.com/YanChao001/serial-workbench/pull/1429) 新提交曾混淆上次结果，撤权后新回执会自动展开。已验设备名、双视图后台回执、撤权、字节范围和 Esc 回焦。                                                                                                                                                                                   |
| P1     | 发送字节预览                                       | [#1431](https://github.com/YanChao001/serial-workbench/pull/1431) 预览页编号曾与校验偏移相差一位，短帧结果也需滚动。已验自动边界、预处理后正文、行尾、校验、跨页预览和模拟端实际写入。                                                                                                                                                                    |
| P1     | 设置搜索与直达                                     | [#1432](https://github.com/YanChao001/serial-workbench/pull/1432) 已验检索、长按与直达。[#1815](https://github.com/YanChao001/serial-workbench/pull/1815) [复查 29 个入口](./acceptance/desktop.md#可访问性矩阵ux-14)，含桌面 3 项和语言切换。[#1884](https://github.com/YanChao001/serial-workbench/pull/1884) 缩窗与重开。                              |
| P0     | 终端排版草稿与预览                                 | [#1433](https://github.com/YanChao001/serial-workbench/pull/1433) 组字和长按回车曾提前保存，复原后焦点丢失。已验模拟写入、分组回焦、切窗交接、文本预览、无效回退和 HEX 列对齐。                                                                                                                                                                           |
| P0     | 设置保存重试与偏好重置                             | [#1434](https://github.com/YanChao001/serial-workbench/pull/1434) 重试发现新版存档曾丢焦，故障时重置可能先改窗口。已验键盘交接、无额外写入、故障解除后重置入口恢复和窄窗常驻说明。                                                                                                                                                                        |
| P0     | 配色方案导入与导出                                 | [#1435](https://github.com/YanChao001/serial-workbench/pull/1435) 长按回车曾误替换插件主题或二次打开文件选择器，Esc 无法取消。已验快捷操作和设置搜索直达、长文件名、替换提示、零误写与正常应用一次。                                                                                                                                                      |
| P0     | 主题色选择器与插件覆盖                             | [#1436](https://github.com/YanChao001/serial-workbench/pull/1436) HEX 输入曾在组字或长按时提交，保存期间导出色与界面不同。已验草稿、取消、回焦、单次确认、基础色与插件色切换及延迟保存。                                                                                                                                                                  |
| P0     | 深浅色与跟随系统                                   | [#1437](https://github.com/YanChao001/serial-workbench/pull/1437) 长按回车移焦会误切换，重复选中曾写入偏好。已验三个选择入口、标题栏切换、跟随系统、快速切换、缓存和中英文窄窗。                                                                                                                                                                          |
| P0     | 自定义壁纸图库的移除与改名                         | [#1438](https://github.com/YanChao001/serial-workbench/pull/1438) 移除曾单击生效，长按回车能提前提交名称。现已验取消、回焦、组字、同条目冲突与重载，保留原背景，复核窄窗中英操作。                                                                                                                                                                        |
| P0     | 壁纸导入与应用                                     | [#1439](https://github.com/YanChao001/serial-workbench/pull/1439) 晚到的导入曾覆盖后选背景，保存失败重试只刷新列表。已验等待、目标切换、同版本重选、失败重试及满库恢复。                                                                                                                                                                                  |
| P1     | 图库缩略图与当前背景                               | [#1440](https://github.com/YanChao001/serial-workbench/pull/1440) 资源失效只剩空白或破图，缺少恢复入口。已验缺失、解码失败、重试不改选择、当前图移出图库后恢复及资源释放。                                                                                                                                                                                |
| P1     | 壁纸可见度与纯色                                   | [#1441](https://github.com/YanChao001/serial-workbench/pull/1441) 旧端点把壁纸最明显的一端标为透明，纯色时未解释禁用。已验中英文新旧名称搜索、读屏语义、11 档实际效果、拖动、键盘与禁用零写入。                                                                                                                                                           |
| P0     | 外观页选择与焦点                                   | [#1442](https://github.com/YanChao001/serial-workbench/pull/1442) 按住 Enter 移焦会误选圆角、字号和动效，也会提前确认语言和字体。已验移焦与重复键零写入、重新按下单次生效、菜单归焦、中英大字窄窗和下拉框等高。                                                                                                                                           |
| P0     | 设置中的菜单与侧栏                                 | [#1443](https://github.com/YanChao001/serial-workbench/pull/1443) 390 px 桌面窗口的 360 px 侧栏曾只给内容留下 30 px。已验临时限宽、放宽与重载恢复、逐像素调节、折叠与紧凑浏览器说明、长按开关和中英搜索直达。 [#1624](https://github.com/YanChao001/serial-workbench/pull/1624) 分端核对可用开关，浏览器解释桌面限制。                                    |
| P0     | 窗口尺寸与启动位置                                 | [#1444](https://github.com/YanChao001/serial-workbench/pull/1444) 移焦长按曾提交尺寸或改变启动位置，写入和跨屏后可能丢焦。已验提交互斥、实际尺寸回读、失败只读重试、跨屏失效档位归焦、启动位置持久化与中英搜索直达。 [#1621](https://github.com/YanChao001/serial-workbench/pull/1621) 已分端核对浏览器说明、桌面预设列数和语言切换。                     |
| P0     | 登录启动与后台运行                                 | [#1445](https://github.com/YanChao001/serial-workbench/pull/1445) 登录启动读取失败曾误禁用托盘选项，隐藏期间写完可能一直锁住。已验独立读取、采用系统回执、长按防重、只读重试、双重失败归焦与缓存返回。                                                                                                                                                    |
| P1     | 通知自检与多窗口入口                               | [#1446](https://github.com/YanChao001/serial-workbench/pull/1446) 启动恢复曾抹去通知定位。已验中英文大字窄窗、组字按键、授权拒绝与晚到、单次触发、标题栏和设置共享等待与移回主屏失败重试。                                                                                                                                                                |
| P0     | 设置中的浏览器配对与撤权                           | [#1447](https://github.com/YanChao001/serial-workbench/pull/1447) 跨窗更新曾让复制按钮失焦，浮条遮挡停用与重新配对。已验失效控件归焦、保留有效焦点、中英文大字号窄短窗行内提示与撤权重试。 [#1792](https://github.com/YanChao001/serial-workbench/pull/1792) 到期后撤下旧码和打开入口，复查权限。已验休眠恢复、重配与迟到的复制结果。                     |
| P0     | 共享设置读取与邀请复制                             | [#1448](https://github.com/YanChao001/serial-workbench/pull/1448) 读取时不能退出，复制可重复提交且回执串到新弹窗。已验慢查询退出、旧结果隔离、失败重试、焦点归还和中英文大字号窄窗。                                                                                                                                                                      |
| P0     | 已配对电脑与解除授权                               | [#1449](https://github.com/YanChao001/serial-workbench/pull/1449) 仅共享录制或没有打开串口时缺少管理入口，解除也曾单击生效。已验窄窗同前缀长名称、取消归焦、重复键零撤权、客户端接管与跨窗口重配保护。                                                                                                                                                    |
| P0     | 网络模式与浏览器只读说明                           | [#1450](https://github.com/YanChao001/serial-workbench/pull/1450) 长按 Enter 曾误存直连，浏览器也会显示桌面代理值。已验组字阻止、键盘单次提交、鼠标切回、窄窗中英文说明和浏览器零写入。                                                                                                                                                                   |
| P1     | 应用版本与运行环境                                 | [#1451](https://github.com/YanChao001/serial-workbench/pull/1451) 去掉重复标题，区分原生与界面版本、浏览器工作台与预览。已验版本读取失败、旧名搜索、定位展开、长按与中英文窄窗。浏览器工作台标识由单测模拟。                                                                                                                                              |
| P0     | 启动时检查更新与更新来源                           | [#1452](https://github.com/YanChao001/serial-workbench/pull/1452) 按住 Enter 再按 Tab 曾误启用启动联网。已验跨焦点零写入、重新按键单次保存、更新来源展开、浏览器只读说明与保存失败后不检查。                                                                                                                                                              |
| P1     | 更新可用性与版本记录                               | [#1453](https://github.com/YanChao001/serial-workbench/pull/1453) 无法检查时曾高亮检查按钮、折叠版本记录。已验设置、帮助和快捷操作，直接显示版本记录，关闭旧偏好后焦点留在原行。已配置场景用受控更新服务模拟。                                                                                                                                            |
| P1     | 浏览器窗口与运行偏好                               | [#1454](https://github.com/YanChao001/serial-workbench/pull/1454) 预览曾保存不会生效的启动位置。五项桌面选项改为只读列表，保留各自的搜索、命令和链接定位。已验窄窗两种语言、浏览器存档不变及桌面尺寸与启动位置回归。                                                                                                                                      |
| P0     | 配对浏览器重置偏好                                 | [#1455](https://github.com/YanChao001/serial-workbench/pull/1455) Host 拒绝重置时曾丢失本地布局。已验只读仍可改侧栏、确认中撤权和焦点归还、重授权后单次写入。拒绝或中断的重置不随重试或重连再次执行。                                                                                                                                                     |
| P1     | 配对端共享外观和终端排版                           | [#1456](https://github.com/YanChao001/serial-workbench/pull/1456) 只读浏览器曾启动主题切换并发送无权保存的请求。设置、标题栏、视图和快捷操作共用权限结果。已验撤权保留排版草稿、本地布局与配色导出可用、中英文及窄窗显示。                                                                                                                                |
| P0     | 同名插件的信任、撤权与卸载                         | [#1459](https://github.com/YanChao001/serial-workbench/pull/1459) 列表和确认框曾无法区分同名同版本插件。已验中英卡片、按 ID 筛选、详情、确认描述、取消零提交、来源指纹与清单刷新失效。                                                                                                                                                                    |
| P1     | 插件执行信任的权限摘要                             | [#1460](https://github.com/YanChao001/serial-workbench/pull/1460) BLE 设备操作曾显示成串口设置。已验中英设备连接、主机信息、会话收发、混合声明去重、展开原始明细和退出零提交。原生主题及参考包窗口待复验。                                                                                                                                                |
| P0     | 启动恢复与重启                                     | [#1461](https://github.com/YanChao001/serial-workbench/pull/1461) 已验取消焦点、失败重试、只读核对与重启独立按键。[#1797](https://github.com/YanChao001/serial-workbench/pull/1797) 恢复与诊断页共享进度，已验切页与无头关窗重开。                                                                                                                        |
| P1     | 更新安装与重启                                     | [#1462](https://github.com/YanChao001/serial-workbench/pull/1462) 下载进度曾提前显示完成，重启请求未返回时能关窗丢失反馈。已验版本核对、进度、安装推迟、重启等待与失败重试。真实安装及跨窗退出另验。                                                                                                                                                      |
| P0     | 市场搜索、分页与安装目标                           | [#1463](https://github.com/YanChao001/serial-workbench/pull/1463) 从卡片长按 Enter 再移焦可误装。已验中英文组字、单次查询、分页与焦点、同名跨页区分、短窗长说明、独立按键安装。                                                                                                                                                                           |
| P0     | 插件卸载及来源管理                                 | [#1464](https://github.com/YanChao001/serial-workbench/pull/1464) 长按移焦曾误卸载或信任来源，超长公钥会按截断值确认。已验中英字段纠错、20 项来源滚动、草稿取消与放弃、独立按键确认和操作后焦点。[#1796](https://github.com/YanChao001/serial-workbench/pull/1796) 卸载时核对来源，签名信任变化后重审，无关来源更新保留确认。                             |
| P0     | 本地插件选取、安装与恢复                           | [#1465](https://github.com/YanChao001/serial-workbench/pull/1465) 已验分步确认、取消重选、长文件名、来源及清单变化、失败重试、后台完成不抢焦点。[#1872](https://github.com/YanChao001/serial-workbench/pull/1872) 重开不沿用来源，旧文件晚到不安装。原生选择器另验。                                                                                      |
| P0     | 插件启停、运行状态与失败恢复                       | [#1466](https://github.com/YanChao001/serial-workbench/pull/1466) 状态读取失败时旧分析工具仍可操作。已验启用但未运行、启停轮询、失败重试与草稿恢复、归档不符时隐藏旧诊断、启停焦点和手动移焦。                                                                                                                                                            |
| P0     | 插件升级与分析草稿                                 | [#1467](https://github.com/YanChao001/serial-workbench/pull/1467) 市场与本地换包曾直接清空未保存输入。已验取消与失败保留输入、换包成功后清空、参数改动、长按、清单变化和卸载提示。                                                                                                                                                                        |
| P1     | 升级信息                                           | [#1467](https://github.com/YanChao001/serial-workbench/pull/1467) 已区分安装与升级，核对版本、发布者和执行信任提示。目录未提供新版完整权限，安装后以当前清单复核。                                                                                                                                                                                        |
| P0     | 插件执行信任与撤销                                 | [#1468](https://github.com/YanChao001/serial-workbench/pull/1468) 曾只显示发布者，换钥后旧确认仍可操作。已验同名来源多密钥、指纹与归档分开核对、升级扩权、来源撤销后的工具隔离和焦点归还。                                                                                                                                                                |
| P0     | 插件详情 → 打开视图与图表导出                      | [#1469](https://github.com/YanChao001/serial-workbench/pull/1469) 重连重选与旧结果隔离。[#1831](https://github.com/YanChao001/serial-workbench/pull/1831) 选词保护。[#1909](https://github.com/YanChao001/serial-workbench/pull/1909) [等待结束后松手不重复打开或导出](./acceptance/extensions.md#图表参考包后台采样)。                                   |
| P1     | 多视图与采样参数                                   | [#1469](https://github.com/YanChao001/serial-workbench/pull/1469) 动作撤下曾让其他视图改名。按钮和标题按完整清单标识视图。中英、窄窗已验，起始序号和样本数分别报错。                                                                                                                                                                                      |
| P1     | 插件视图打开与退出                                 | [#1470](https://github.com/YanChao001/serial-workbench/pull/1470) 区分读取中断、授权拒绝、运行代次失效和主连接断开。[#1814](https://github.com/YanChao001/serial-workbench/pull/1814) [加载中缩窗](./acceptance/extensions.md#终端参考包验收)可重试和关闭，焦点归还。原生独立窗待验。                                                                     |
| P0     | 插件详情 → HTTP 推送                               | [#1471](https://github.com/YanChao001/serial-workbench/pull/1471) 已验找回回执、地址与代次隔离、迟到接纳和满列表。[#1910](https://github.com/YanChao001/serial-workbench/pull/1910) [重新勾选后旧按压不提交，撤权回焦](./acceptance/lan.md#单批-http-推送net-05)。                                                                                        |
| P0     | 工作台 → ANSI 终端输入与粘贴                       | [#1472](https://github.com/YanChao001/serial-workbench/pull/1472) 末尾回车曾只显示字节数。已验中英目标、行数与控制字符、按需查看、模式切换、取消回焦和发送授权变化。真实终端与硬件见[粘贴保护](./acceptance/io.md#大块粘贴与粘贴保护)。                                                                                                                   |
| P0     | 工作台 → ANSI 历史与搜索                           | [#1473](https://github.com/YanChao001/serial-workbench/pull/1473) 已验长按、导出与 12,000 行跳转。[#1837](https://github.com/YanChao001/serial-workbench/pull/1837) 选词时不裁剪或跳转，裁剪提示不再撑宽工具栏。                                                                                                                                          |
| P0     | 工作台 → ANSI 工具栏和 Shell 设置                  | [#1474](https://github.com/YanChao001/serial-workbench/pull/1474) 已验步进和上报授权。[#1836](https://github.com/YanChao001/serial-workbench/pull/1836) 键盘和 Shell 浮层。[#1838](https://github.com/YanChao001/serial-workbench/pull/1838) 尺寸查询在底栏回复，行列不变，长按不重发。                                                                   |
| P2     | 工作台菜单 → 双会话对比                            | [#1475](https://github.com/YanChao001/serial-workbench/pull/1475) 逐条 Tab、长按反复切换联动和短窗看不到详情均已修复。已验交换时位置随来源、按时间／事件／字节定位、513 字节分页、Esc 回焦、单侧撤权与零发送。                                                                                                                                            |
| P2     | 双会话对比 → 设备时间轴                            | [#1476](https://github.com/YanChao001/serial-workbench/pull/1476) 单条记录曾无法固定，移除本机轨道会重置远端游标。已验单条固定、跨机校时失效与迟到、缺口无匹配、同机单侧撤权保留另一侧焦点、返回双会话时恢复两侧位置及零发送。                                                                                                                            |
| P2     | 回放字段曲线 → 会话对比                            | [#1477](https://github.com/YanChao001/serial-workbench/pull/1477) 已验空字段、长定义、单侧帧、键盘跳转、同步翻段、撤权保稿及零发送。[#1858](https://github.com/YanChao001/serial-workbench/pull/1858) 同名录制按实例区分，撤权关闭提示并回焦。[选词保留报告与帧](./acceptance/protocols.md#会话对比proto-11)。                                            |
| P2     | 工作区菜单或会话指标 → 协议分帧                    | [#1478](https://github.com/YanChao001/serial-workbench/pull/1478) 已验五种规则、超长帧头、转义、粘贴、翻页及旧样本隔离。空范围保留手填值，无效输入不扫描。[#1887](https://github.com/YanChao001/serial-workbench/pull/1887) [选词时保留范围与结果](./acceptance/protocols.md#通用分帧proto-01)。                                                          |
| P2     | 协议分帧 → 帧模板 → 拼装、校验并反解               | [#1479](https://github.com/YanChao001/serial-workbench/pull/1479) 超长输入曾被截断，编辑 JSON 后仍可用旧定义反解。已验原文、撤销、跨行粘贴及变量，组帧只填入空反解框。[#1818](https://github.com/YanChao001/serial-workbench/pull/1818) [长帧反解](./acceptance/protocols.md#帧模板io-14)可选中校验字段，显示计算值，按范围返回原文，保持零发送。         |
| P2     | 协议分帧 → 帧模板 → 填入发送草稿                   | [#1480](https://github.com/YanChao001/serial-workbench/pull/1480) 已验空稿填入、只读与撤权、额外处理、退出回焦及受控单发。[#1834](https://github.com/YanChao001/serial-workbench/pull/1834) [模板选词](./acceptance/protocols.md#帧模板io-14)隔离拼装、应用和填入，取消保留结果。                                                                         |
| P2     | 协议分帧或回放字段图 → 协议学习模式                | [#1481](https://github.com/YanChao001/serial-workbench/pull/1481) [帧定位、撤权、换样与组字](./acceptance/protocols.md#协议学习模式proto-12fut-05)。[#1901](https://github.com/YanChao001/serial-workbench/pull/1901) 窄窗依据表。[#1902](https://github.com/YanChao001/serial-workbench/pull/1902) 重复添加保留分析，满额可替换。                        |
| P0     | 字段定义与构造值                                   | [#1482](https://github.com/YanChao001/serial-workbench/pull/1482) 已验超限保留全文、回焦、还原与撤销、替换确认、过期读取、失效源帧与零发送。[#1913](https://github.com/YanChao001/serial-workbench/pull/1913) [草案样本与原文](./acceptance/host.md#外部协议草案fut-01)。                                                                                 |
| P1     | 录制缺口通知与模态工具                             | [#1483](https://github.com/YanChao001/serial-workbench/pull/1483) 历史缺口曾弹出实时告警并遮住样本。回放、录制尾部和断线前记录改为行内标注。核对第二行操作、历史导出、同源实时告警与去重。                                                                                                                                                                |
| P1     | 实时通知与已打开的工具窗                           | [#1484](https://github.com/YanChao001/serial-workbench/pull/1484) 实时缺口提示曾遮住断线前记录，订阅失败提示曾覆盖窄窗故障排查按钮。已验菜单、模态层级、Esc 返回、连续缺口去重与五秒提示时长、缺口日志和后到的错误。                                                                                                                                      |
| P1     | 分帧与回放 → 字段解析、构造预览、协议字节图        | [#1485](https://github.com/YanChao001/serial-workbench/pull/1485) 已验字节来源、校验、标定及 4096 字节末尾定位。[#1839](https://github.com/YanChao001/serial-workbench/pull/1839) 取消选词后保留生成报文与撤销，越界回焦，宽窗并排编辑。                                                                                                                  |
| P0     | Modbus 寄存器表与仪表 → 写入设备                   | [#1486](https://github.com/YanChao001/serial-workbench/pull/1486) 已验地址基准、舍入、取消、回执和回读。[#1828](https://github.com/YanChao001/serial-workbench/pull/1828) 地址与值选词不触发复核，切换设备清除候选。                                                                                                                                      |
| P0     | Modbus 寄存器 → 监视与只读跟随                     | [#1487](https://github.com/YanChao001/serial-workbench/pull/1487) 单元号未填时换基准会改到首地址，读取出错仍显示上轮成功。已验换算后的实际请求、停止等待与焦点、换会话、错误恢复、只读换源零发送及窄窗显示。[#1869](https://github.com/YanChao001/serial-workbench/pull/1869) 修复窄窗截断站号、选词提前更改目标。                                        |
| P0     | 协议模板 → 示例、跨模式载入和恢复模拟模型          | [#1488](https://github.com/YanChao001/serial-workbench/pull/1488) 已验协议示例草稿保护与零发送。[#1874](https://github.com/YanChao001/serial-workbench/pull/1874) AT、NMEA 取消选词保留结果。[#1876](https://github.com/YanChao001/serial-workbench/pull/1876) Modbus 双栏、JSON 着色与跨模式互载。                                                       |
| P0     | Modbus 主站时序 → 写请求与广播                     | [#1489](https://github.com/YanChao001/serial-workbench/pull/1489) 已验写入、广播、TCP 单元 0、长按、撤权与取消。[#1829](https://github.com/YanChao001/serial-workbench/pull/1829) 请求及等待参数选词期间不提交，单站和广播不串用。                                                                                                                        |
| P1     | Modbus 主站时序 → 读取重试与结果                   | [#1490](https://github.com/YanChao001/serial-workbench/pull/1490) 已验超限、重发停止、迟到与发送未确认。[#1830](https://github.com/YanChao001/serial-workbench/pull/1830) 窄窗显示实际目标、结论与耗时，时钟证据按需展开。                                                                                                                                |
| P0     | Modbus 从站模拟 → 离线、实时与会话模板             | [#1491](https://github.com/YanChao001/serial-workbench/pull/1491) 已验启动确认、串行广播、TCP 路由、停机与旧结果隔离。[#1827](https://github.com/YanChao001/serial-workbench/pull/1827) 选词不改变启动站号，取消保留模拟值。[#1868](https://github.com/YanChao001/serial-workbench/pull/1868) 建表与改值隔离候选，松开不误提交。                          |
| P1     | 图表与监控 → 实时字段曲线                          | [#1492](https://github.com/YanChao001/serial-workbench/pull/1492) 报警挤出曲线，窗口外报警染红历史。下移明细，区分事件与游标，标出缺帧。已验中英窄窗、长按启停、百万点、报警定位、撤权与字节交接。[#1628](https://github.com/YanChao001/serial-workbench/pull/1628) 已验单次选帧，跟踪 Orca 偶发重读。                                                    |
| P1     | 图表与监控 → 字段图表与回放区间                    | [#1493](https://github.com/YanChao001/serial-workbench/pull/1493) 已验[百万帧缺口、撤权与导出](./acceptance/charts.md#长录制字段图表viz-02)。[#1629](https://github.com/YanChao001/serial-workbench/pull/1629) 组字或长按回车不提交。[#1856](https://github.com/YanChao001/serial-workbench/pull/1856) 选词保留曲线、目标字节与异常报告。                 |
| P1     | 回放字段图表 → 接收来源与扫描                      | [#1857](https://github.com/YanChao001/serial-workbench/pull/1857) [单来源和同名来源](./acceptance/charts.md#长录制字段图表viz-02)按差异显示，保留实例身份。宽窗同排，窄窗并列偏移与帧长。                                                                                                                                                                 |
| P1     | 图表与监控 → 同帧和跨来源 XY                       | [#1494](https://github.com/YanChao001/serial-workbench/pull/1494) 重合点误跳、精度丢失和超长输入截断。两图共用量程，保留选中样本，标清暂存来源并核对报告。已验中英、窄窗、键盘、替换与回放撤权，见[跨源 XY](./acceptance/analysis.md#专业跨源-xy-与李萨如viz-06)。                                                                                        |
| P2     | 图表与监控 → 工作区图表与仪表板配置                | [#1495](https://github.com/YanChao001/serial-workbench/pull/1495) 配置通栏显示，分开编辑与应用，删除核对目标。已验中英、组字、拖拽、旧目标拒改及保存恢复。[#1804](https://github.com/YanChao001/serial-workbench/pull/1804) [分页仪表](./acceptance/clients.md#分页仪表viz-11)窄窗按格号紧排，显示完整单位、指数与暂停状态。                              |
| P2     | 图表与监控 → 独立插件视图                          | [#1496](https://github.com/YanChao001/serial-workbench/pull/1496) 候选与离线 SDK 切通道会跳样本，暂停时缺口提示与冻结数据不一致。现按序号定位、标明范围，随包 0.1.3 单独提示精度。已验中英、窄窗、缺口移出与重开，见[独立图表](./acceptance/charts.md)。                                                                                                  |
| P2     | 离线 UART 波形                                     | [#1497](https://github.com/YanChao001/serial-workbench/pull/1497) 多路同名后缀误选首路，超长数值截短，低采样率仍可提交。[#1820](https://github.com/YanChao001/serial-workbench/pull/1820) [双路时间轴](./acceptance/analysis.md#离线-uart-波形包diag-08)可缩放和平移，换文件重置游标与详情，取消保留。                                                    |
| P2     | 独立终端监视器与插件视图壳                         | [#1498](https://github.com/YanChao001/serial-workbench/pull/1498) 长按回车会恢复显示并丢失选区。已区分读取状态、可见窗口和后台缓冲，标出会话代次与设备。已验中英、深浅色、截短、错代拒收和连接中断，见[终端参考包](./acceptance/extensions.md#终端参考包验收)。                                                                                           |
| P2     | 文件传输 → 裸发与拖放                              | [#1499](https://github.com/YanChao001/serial-workbench/pull/1499) 高级页缺少来源与目标，浏览器样本未读取就能提交，进度会挤掉表单。已统一范围预览、保留目标和取消入口。已验中英、拖放、晚到样本、撤权及停止回执，见[文件发送](./acceptance/transfer.md#文件发送与原始流传输)。                                                                             |
| P2     | 文件传输 → XMODEM 与 YMODEM                        | [#1500](https://github.com/YanChao001/serial-workbench/pull/1500) 长按回车移焦会启动接收或整批发送，旧任务还会遮住新任务的取消入口。已统一收发目标与操作栏，按会话和任务跟随进度。已验中英窄窗、批量重名、零误提交及连续任务，见[协议收发](./acceptance/transfer.md#xmodem-收发xfer-01)。                                                                 |
| P2     | 文件传输 → ZMODEM 与 Kermit                        | [#1501](https://github.com/YanChao001/serial-workbench/pull/1501) 按住回车移焦可能开始发送或自动接收，读取结果期间会提前显示完成。已统一设备确认和取消，显示前缀大小、等待条件及实际回执。已验中英窄窗、移除回焦、超时和接收进度，见[续传与等待](./acceptance/transfer.md#zmodem-双向与续传xfer-01)。                                                     |
| P2     | 文件传输 → ASCII                                   | [#1502](https://github.com/YanChao001/serial-workbench/pull/1502) 长按回车可能误发，异常字节之前的内容可能先发出。已统一确认栏，拦截首块已知异常，标注检查范围。已验中英、限速、行尾转换、换文件和停止，见[文本文件发送](./acceptance/transfer.md#ascii-文本文件发送xfer-02)。                                                                            |
| P2     | 文件传输 → 回读与校验                              | [#1503](https://github.com/YanChao001/serial-workbench/pull/1503) 重传勾选会跟随算法切换，长按回车可能误提交，记录尾号也会重复。已绑定本次确认，区分同尾号记录。已验撤权恢复、长按、设备目标和结果归属，见[回读重传](./acceptance/transfer.md#kermit-单次重传xfer-05)。                                                                                   |
| P0/P2  | 文件传输 → 设备文件                                | [#1504](https://github.com/YanChao001/serial-workbench/pull/1504) 长按回车移焦会误新建、误删除，撤权恢复沿用旧确认。已标明设备、会话及代次，变更源或目标后重置新建确认，长文件名按行撑开。已验长按、焦点、晚到结果与[单次提交](./acceptance/transfer.md#工作台删除设备文件xfer-06)。                                                                      |
| P2     | 活动记录 → 设备文件                                | [#1505](https://github.com/YanChao001/serial-workbench/pull/1505) 修复定位落到原始传输、异机记录仍能定位、窄窗选中页签隐藏。已验四类操作、代次切换、页签缩放和[主机状态与设备结果区分](./acceptance/transfer.md#设备文件工作台xfer-06)。[#1847](https://github.com/YanChao001/serial-workbench/pull/1847) 按需查看主机详情和完整编号。                    |
| P0     | 文件传输 → 固件 → 确认烧录                         | [#1506](https://github.com/YanChao001/serial-workbench/pull/1506) 文件大小和无标签的地址不便比对。可展开核对同名固件摘要。工具、固件、文件字节、擦除范围分列显示，串口标明会话及代次。已验三种烧录入口、范围变更、取消与[二次确认](./acceptance/firmware.md#烧录二次确认xfer-07)。                                                                        |
| P0     | 文件传输 → 固件 → 运行与取消                       | [#1507](https://github.com/YanChao001/serial-workbench/pull/1507) 暂时查不到任务时仍显示旧进度，取消失败提示会消失。已区分查询中断与取消未确认，限定回执目标和版本，核对[取消重试与晚结果](./acceptance/firmware.md#烧录运行与取消auto-18xfer-07)。                                                                                                       |
| P1     | 文件传输 → 固件 → 烧录工具                         | [#1508](https://github.com/YanChao001/serial-workbench/pull/1508) USB DFU、OpenOCD 刷新后会沿用同名替换包，刷新按钮失焦。统一三种工具选择框，完整展示同名标识，按[归档及工具身份](./acceptance/firmware.md#工作台烧录配方发现与确认auto-18xfer-07)决定保留与重选。                                                                                        |
| P2     | 文件传输 → 固件 → 扫描 USB / 探针                  | [#1509](https://github.com/YanChao001/serial-workbench/pull/1509) 两个入口启动扫描后键盘失焦。等待时保留焦点并拦截重复请求。已查[旧扫描、读芯片和选文件结果隔离](./acceptance/firmware.md#工作台烧录配方发现与确认auto-18xfer-07)，同序列号按 USB 路径核对。                                                                                              |
| P2     | 文件传输 → 固件 → 选择固件                         | [#1510](https://github.com/YanChao001/serial-workbench/pull/1510) 替换等待时失焦，失败只给通用提示与错误码。三个入口共用等待状态和[重选提示](./acceptance/firmware.md#工作台烧录配方发现与确认auto-18xfer-07)，区分文件访问、窗口权限和主机不符。                                                                                                         |
| P1     | 文件传输 → 固件 → 交接和回执                       | [#1511](https://github.com/YanChao001/serial-workbench/pull/1511) 工具与交还先后失败时，回执缺少第二个错误。分列[校验、交还和会话身份](./acceptance/firmware.md#工作台烧录配方发现与确认auto-18xfer-07)。已启动工具但取消前未完成校验时提醒核对设备。                                                                                                     |
| P2     | 故障定位与插件 → 固件崩溃解码                      | [#1512](https://github.com/YanChao001/serial-workbench/pull/1512) 长按 Enter 反复切换记录来源，结果滚动遮住输入。共用按键保护，只滚动到首条反馈，调整路径与行号排版。已查[文件、粘贴、摘要不符与 ESP 回溯](./acceptance/firmware.md#离线固件解码diag-07)。                                                                                                |
| P0     | 工作台 → 运行脚本 → 确认、单步与继续               | [#1513](https://github.com/YanChao001/serial-workbench/pull/1513) [长按与矮窗确认](./acceptance/automation.md#用户脚本调试auto-03)。[#1903](https://github.com/YanChao001/serial-workbench/pull/1903) 暂停版本或可用性变化时撤销旧按压。                                                                                                                  |
| P0     | 工作台 → 运行脚本 → 会话重连                       | [#1514](https://github.com/YanChao001/serial-workbench/pull/1514) 同一会话换代会丢源码，确认只显示端口名。保留同设备会话的草稿与未保存登记，[重开后重新核对主机、会话和代次](./acceptance/automation.md#用户脚本运行auto-01)。                                                                                                                            |
| P1     | 工作台 → 运行脚本 → 编辑器与输出                   | [#1515](https://github.com/YanChao001/serial-workbench/pull/1515) 编辑区与底栏。[#1807](https://github.com/YanChao001/serial-workbench/pull/1807) 重读保留选区。[#1833](https://github.com/YanChao001/serial-workbench/pull/1833) 选词隔离运行与调试。[#1850](https://github.com/YanChao001/serial-workbench/pull/1850) 模板插入与选区。已验 20 位序号。  |
| P0     | 工作台 → 运行脚本 → 断点与变量                     | [#1516](https://github.com/YanChao001/serial-workbench/pull/1516) 隔离[移焦前的续键](./acceptance/automation.md#用户脚本调试auto-03)，移除监视项后归焦。[#1852](https://github.com/YanChao001/serial-workbench/pull/1852) 选词时按断点、行号或语言框保留输入位置。                                                                                        |
| P0     | 工作区菜单 → 测试套件 → 离线应答错误注入           | [#1517](https://github.com/YanChao001/serial-workbench/pull/1517) 重连曾使运行按钮重新可用。离线开关与参数随套件草稿保留，[换代和编辑时继续禁止运行](./acceptance/automation.md#离线应答错误注入proto-13)。                                                                                                                                               |
| P0     | 工作区菜单 → 测试套件 → 运行与停止                 | [#1518](https://github.com/YanChao001/serial-workbench/pull/1518) 窄窗固定目标和执行栏，启停时聚焦状态。[#1787](https://github.com/YanChao001/serial-workbench/pull/1787) 显示进度，停止可重试，重跑隔离旧回执。[#1826](https://github.com/YanChao001/serial-workbench/pull/1826) 选词不运行或导出。                                                      |
| P1     | 工作区菜单 → 测试套件 → 用例结果与运行历史         | [#1519](https://github.com/YanChao001/serial-workbench/pull/1519) 原因码难读，旧报告与离线预览混在一起。显示中英文说明和耗时，保留原码，[模拟时隐藏实际报告与导出](./acceptance/automation.md#测试套件与报告auto-06)。                                                                                                                                    |
| P1     | 工作区菜单 → 测试套件 → 载入与 CSV 输入            | [#1520](https://github.com/YanChao001/serial-workbench/pull/1520) 长名称裁掉按钮，按住回车反复开合，旧错误随编辑残留。用例名换行，替换操作独立，[失败说明保留内容并定位到对应入口](./acceptance/automation.md#参数化与数据驱动auto-09)。                                                                                                                  |
| P0     | 工作区菜单 → 命令序列 → 运行、重新查询和停止       | [#1521](https://github.com/YanChao001/serial-workbench/pull/1521) 已验失联、终态先到、迟到停止回执和窄窗焦点。[#1825](https://github.com/YanChao001/serial-workbench/pull/1825) 候选曾进入运行请求与文件。已验[保留绑定、失联重查和长按隔离](./acceptance/automation.md#命令序列io-10)。                                                                  |
| P0     | 命令序列 → 本次运行参数 → 选择文件、编辑 HEX       | [#1522](https://github.com/YanChao001/serial-workbench/pull/1522) 修复更换文件失败仍能运行旧值。错误关联到对应掩码框，编辑其他参数不会解锁。已验空文件、读取失败、重新绑定与最终提交内容，[证据](./acceptance/automation.md#命令序列io-10)。[#1864](https://github.com/YanChao001/serial-workbench/pull/1864) 选词时保留文件绑定与错误，重新按下才运行。  |
| P1     | 命令序列 → 打开和保存 JSON、编辑、分支预览与回执   | [#1523](https://github.com/YanChao001/serial-workbench/pull/1523) 导入错误曾落在视口外，改写定义后上次完成步数易被当成当前结果。已验原稿保留、错误定位、保存焦点、改写后旧回执可查且无新提交，[证据](./acceptance/automation.md#命令序列io-10)。                                                                                                          |
| P0     | 工作区菜单 → 定时发送 → 启动、重新查询和停止       | [#1524](https://github.com/YanChao001/serial-workbench/pull/1524) 修复等待停止时重查无效、旧回执误报和窄窗停止按钮不可见。已验[重开、交错回执及同名会话隔离](./acceptance/io.md#定时与循环发送io-09)。[#1894](https://github.com/YanChao001/serial-workbench/pull/1894) 后台任务接替不误停。                                                              |
| P1     | 定时发送 → 发送草稿、周期与轮数、条件、每轮预览    | [#1525](https://github.com/YanChao001/serial-workbench/pull/1525) 修复 HEX 错误遮住数值问题、时间错误无法定位和重开时默认参数易被误读。已验动态抖动上限、隐藏超时、长按跨按钮和提交内容，[证据](./acceptance/io.md#定时与循环发送io-09)。                                                                                                                 |
| P0     | 工作区菜单 → 日历定时任务 → 启用、停止、重新查询   | [#1526](https://github.com/YanChao001/serial-workbench/pull/1526) 修复确认停止后又报失败、查询失联仍显示进度和短窗丢失目标。已验[提交前停止、终态先到、失联重查和报告重读](./acceptance/automation.md#日历定时任务auto-08)。                                                                                                                              |
| P0     | 日历定时任务 → 单次、cron、时区和截止时间预览      | [#1527](https://github.com/YanChao001/serial-workbench/pull/1527) 修复长粘贴被截成可启用计划，按字段标明时间、表达式、时区与次数错误。已验错误尾部保留、模式切换、预览失效与零提交，[证据](./acceptance/automation.md#日历定时任务auto-08)。                                                                                                              |
| P0     | 多端口广播 → 逐端口结果 → 停止、重查               | [#1528](https://github.com/YanChao001/serial-workbench/pull/1528) 解决已结算行残留停止错误、按钮消失丢焦点。已验两种返回顺序、目标读屏说明、单路停止和重查零补发，[证据](./acceptance/io.md#多端口广播io-17)。                                                                                                                                            |
| P0     | 多端口广播 → 选端口、载入草稿、再次发送            | [#1529](https://github.com/YanChao001/serial-workbench/pull/1529) 已区分已选和可写数量，移除后回到列表。修复覆盖草稿无法撤销、微调字节后遗漏全组发送提醒。已验不可写恢复、长按、撤销和零提交，[证据](./acceptance/io.md#多端口广播io-17)。                                                                                                                |
| P1     | 工作区菜单 → 规则触发 → 示例、预览和已武装任务     | [#1530](https://github.com/YanChao001/serial-workbench/pull/1530) 载入后聚焦编辑器，已有定义时收起示例。[#1786](https://github.com/YanChao001/serial-workbench/pull/1786) 已验[已提交摘要、草稿、切换与停止](./acceptance/automation.md#规则触发auto-07)。[#1893](https://github.com/YanChao001/serial-workbench/pull/1893) 按住停止再切换任务不误停。    |
| P0     | 工作区菜单 → 离线录制夹具 → 创建、运行和导出       | [#1531](https://github.com/YanChao001/serial-workbench/pull/1531) 已验数字、长按、错误定位。[#1873](https://github.com/YanChao001/serial-workbench/pull/1873) 取消导出保留失败位置。[#1919](https://github.com/YanChao001/serial-workbench/pull/1919) 按内容定高，已验[原生取消与焦点](./acceptance/replay.md#离线录制夹具auto-19)。                      |
| P0     | 录制工具 → 脱敏 → 编辑规则、预览与开始录制         | [#1532](https://github.com/YanChao001/serial-workbench/pull/1532) 修复超长规则和样例截断，按实际字节与行数关联字段提示。已验中英文、完整后缀、跨行输入、超限阻断、晚结果和追加参数，[证据](./acceptance/replay.md#日志脱敏log-07sec-02)。                                                                                                                 |
| P0     | 录制工具 → 写入方式、覆盖确认、高级                | [#1533](https://github.com/YanChao001/serial-workbench/pull/1533) 隔离保存路径与原录制目录，标明覆盖对象和跨页容量错误。已验选取、取消、超限零提交与精确换算，[目标](./acceptance/logging.md#追加与覆盖log-05)及[容量](./acceptance/logging.md#磁盘保护log-11)。                                                                                          |
| P0     | 录制 → 运行状态、停止和重试                        | [#1534](https://github.com/YanChao001/serial-workbench/pull/1534) 修复持续按键移焦后误停，区分过期数据、等待停止与已封存。已验状态读取失败、重试焦点、晚回执和受控共享录制，[证据](./acceptance/logging.md#异步写盘log-06)。                                                                                                                              |
| P0     | 回放与修复 → 校验、恢复前缀与导出位置              | [#1535](https://github.com/YanChao001/serial-workbench/pull/1535) 换源清除所有输出位置，恢复目标跟随验证凭据。故障分卷和前缀靠近另存操作，导出固定在底栏。已验取消、换源、冲突和多尺寸，[证据](./acceptance/logging.md#崩溃安全log-12)。                                                                                                                  |
| P0     | 工作区菜单 → 发送式回放 → 预览与确认               | [#1536](https://github.com/YanChao001/serial-workbench/pull/1536) 重选文件或确认发送后撤销旧预览，阻止跨行拼接速率和事件。[#1643](https://github.com/YanChao001/serial-workbench/pull/1643) 目标失效时收起空列表。已验[取消、拒绝、旧版本、移焦、权限变化、换代和同代恢复后重新选择与预览](./acceptance/replay.md#发送式回放保护log-14)。                 |
| P1     | 只读回放 → 定位、分页、速度与断点                  | [#1537](https://github.com/YanChao001/serial-workbench/pull/1537) 防止长按移焦后重复定位或误设断点，保留输入焦点。已验跨行粘贴、超大记录号、百万条归档越界、倍速与零发送，[证据](./acceptance/replay.md#只读回放控制)。                                                                                                                                   |
| P1     | 回放工具栏 → 搜索录制 → 输入与跳转                 | [#1538](https://github.com/YanChao001/serial-workbench/pull/1538) 防止选词与持续按键重复启动扫描，关联当前输入错误及各跳转按钮对应的记录范围。已验中英、长内容、改写条件、分页、焦点和定位，[证据](./acceptance/replay.md#录制内搜索log-10)。                                                                                                             |
| P1     | 模拟录制对端 → 提交与重读进度                      | [#1539](https://github.com/YanChao001/serial-workbench/pull/1539) 已验长按、超限、只读重试及撤权。[#1809](https://github.com/YanChao001/serial-workbench/pull/1809) [进度读取](./acceptance/replay.md#录制交互模拟log-09)区分初读失败、输入已接收、来源变化和权限拒绝。                                                                                   |
| P0     | 录制工具 → 回放与修复 → 导出录制                   | [#1540](https://github.com/YanChao001/serial-workbench/pull/1540) 修复切换目标、文本选项或插件后旧完成状态残留。结果关联实际文件，运行中防止重复提交。已验中英宽窄窗、回执归属和近期任务淘汰，[证据](./acceptance/logging.md#结构化日志log-03)。                                                                                                          |
| P0     | 录制工具 → 回放与修复 → 恢复已校验前缀             | [#1541](https://github.com/YanChao001/serial-workbench/pull/1541) 任务接纳后锁定恢复目标，失败时从结果重新校验，避免换文件后仍无法提交。已验冲突、重试、校验凭据和零额外写入，[证据](./acceptance/logging.md#崩溃安全log-12)。                                                                                                                            |
| P0     | 工作区 → 文件 → 实验包 → 预览与确认                | [#1542](https://github.com/YanChao001/serial-workbench/pull/1542) 已验版本校验、撤权与回车移焦。[#1789](https://github.com/YanChao001/serial-workbench/pull/1789) 保留原录制关联，确认前复核文件，变更时[回焦选包](./acceptance/clients.md#复现实验包sess-09)。                                                                                           |
| P0     | 工作区菜单 → 任务 → 取消与终态                     | [#1543](https://github.com/YanChao001/serial-workbench/pull/1543) 已验按住回车、同号任务和停止回执。[#1790](https://github.com/YanChao001/serial-workbench/pull/1790) 支持状态与关键词组合筛选，[当前行退出时回焦搜索](./acceptance/transfer.md#文件传输进度xfer-04)，不接续到邻行取消。                                                                  |
| P0     | 工作台 → 活动 → 跟随、定位与人工接管               | [#1544](https://github.com/YanChao001/serial-workbench/pull/1544) 焦点和写权。[#1625](https://github.com/YanChao001/serial-workbench/pull/1625) 空态。[#1791](https://github.com/YanChao001/serial-workbench/pull/1791) [接管隔离与输入摘要](./acceptance/lan.md#本机接管)（含 #1915）。                                                                  |
| P1     | 底栏或工作区菜单 → 运行状态                        | [#1545](https://github.com/YanChao001/serial-workbench/pull/1545) 会话与速率前置，设备、采样时间及主机资源分组。已验慢采样、撤权、换代、恢复与键盘返回，[证据](./acceptance/display.md#状态栏与运行状态ux-06)。                                                                                                                                           |
| P2     | 会话对比 → 设备时间轴 → 缺口定位与恢复跟随         | [#1546](https://github.com/YanChao001/serial-workbench/pull/1546) 修复本机换代丢远端固定、记录移出后无法恢复跟随。已验缺口后首条、独立时钟、校准过期、焦点与零发送，[证据](./acceptance/charts.md#多设备时间轴viz-15)。                                                                                                                                   |
| P2     | 运行状态 → 检查缺口 → 原会话 HEX 或指标            | [#1547](https://github.com/YanChao001/serial-workbench/pull/1547) 长标签曾挤窄结果，首个 Tab 先到共享日志。现已优先显示会话与检查操作。[#1811](https://github.com/YanChao001/serial-workbench/pull/1811) [接续定位](./acceptance/desktop.md#故障向导diag-02)按缺口类型找原会话 RX，已验跨页、订阅更换与焦点。                                             |
| P0     | 设置与独立诊断页、环境摘要、帮助菜单采集与复制诊断 | [#1548](https://github.com/YanChao001/serial-workbench/pull/1548) 长按回车取消后重复弹出保存框，刷新时可误读旧报告。现已保护按键、标记采集时间和日志范围。已验[预览一致性](./acceptance/desktop.md#桌面诊断包diag-06)、帮助命令与运行环境。                                                                                                               |
| P0     | 虚拟环回与实体端口接线确认                         | [#1549](https://github.com/YanChao001/serial-workbench/pull/1549) 修复目标变化沿用旧确认和准备晚到仍提交。[#1812](https://github.com/YanChao001/serial-workbench/pull/1812) [长端口名和接线确认](./acceptance/desktop.md#环回自检diag-01line-15)在短窗同屏，切换虚拟与未接线端口不启动任务。实体接线待验。                                                |
| P0     | 串口网络桥 → TCP 监听、写入与双向转发              | [#1550](https://github.com/YanChao001/serial-workbench/pull/1550) 修复监听范围改变后沿用发送许可、失联仍可操作旧客户端和停止中混入草稿。[#1644](https://github.com/YanChao001/serial-workbench/pull/1644) 标明受限的一端，换设备须重选。已验[目标复核、长按启停、撤权、失联和恢复](./acceptance/network.md#串口网络桥net-07)。                            |
| P0     | 连接配置 → 连接时序                                | [#1551](https://github.com/YanChao001/serial-workbench/pull/1551) 修复长按连续移位、删除后误添加及恢复原内容仍提示未保存。错误关联具体字段。已验[流控、时限、HEX、零提交、取消和会话回执](./acceptance/connections.md#连接时序编排conn-10)。                                                                                                              |
| P1     | 会话模板 → 示例和目标                              | [#1552](https://github.com/YanChao001/serial-workbench/pull/1552) 修复旧配置仍可打开和重复确认，目标与打开操作同排。已验[参数继承、示例预览、插件返回和显式连接](./acceptance/clients.md#会话模板sess-03)。                                                                                                                                               |
| P1     | 收发工具 → 字符重映射                              | [#1553](https://github.com/YanChao001/serial-workbench/pull/1553) 修复超长输入截断仍可应用、长按移除又添加和滚动后方向与操作出屏。已验[单向还原、16 条替换、收发字节与原始 HEX](./acceptance/io.md#字符重映射line-10)。[#1842](https://github.com/YanChao001/serial-workbench/pull/1842) 候选不进入预览，跨行粘贴保留原值。                               |
| P1     | 工作台日志                                         | [#1554](https://github.com/YanChao001/serial-workbench/pull/1554) 修复筛选后误清空隐藏项和设备刷新失败重复入账。已验[搜索、复制、保留新记录与焦点](./acceptance/desktop.md#通知与托盘ux-07)。                                                                                                                                                             |
| P1     | 接收区 → 断线前的收发记录                          | [#1555](https://github.com/YanChao001/serial-workbench/pull/1555) 长按曾重复导出，取消和切卷后残留旧结果。已验旧代次只读、仅发送记录的空态、导出内容、按键与焦点，见[自动重连](./acceptance/connections.md#自动重连conn-07)。                                                                                                                             |
| P0     | 接收记录 → 会话标注                                | [#1556](https://github.com/YanChao001/serial-workbench/pull/1556) 按住换行再移焦曾误共享，放弃确认无法用 Esc 返回编辑。已核对目标、组字、取消、刷新失败、只读、撤权、换代和零串口写入，见[协作调试](./acceptance/lan.md#协作调试fut-06)。[#1697](https://github.com/YanChao001/serial-workbench/pull/1697) 复验满列表、窄窗刷新和共享后的回读失败。       |
| P0     | 会话控制 → 控制线、Break 与清空队列                | [#1557](https://github.com/YanChao001/serial-workbench/pull/1557) 长按曾立即停止队列观察，线路动作和 BREAK 丢焦点。已验会话目标、时长纠错、清理范围、等待清线、切页与换代，见[控制线与回执](./acceptance/connections.md#在线配置恢复conn-16)。                                                                                                            |
| P0     | 连接配置 → 在线改参                                | [#1558](https://github.com/YanChao001/serial-workbench/pull/1558) 编辑时难以判断还原值，窄窗操作在视口外。核对端口与代次、跨视图更新、错误提示、还原焦点、撤权、部分读回和旧回执，见[在线配置恢复](./acceptance/connections.md#在线配置恢复conn-16)。                                                                                                     |
| P0     | 连接配置 → 同步串波特率轮试                        | [#1559](https://github.com/YanChao001/serial-workbench/pull/1559) 权限恢复后旧确认仍有效，长按回车移焦可申请租约。已验重新确认、候选校验、停止结算、配置恢复与手动填入，见[在线轮试](./acceptance/connections.md#同步串波特率测量line-13)。                                                                                                               |
| P0     | 设备库 → 虚拟串口对                                | [#1560](https://github.com/YanChao001/serial-workbench/pull/1560) 释放回执曾夺走页签焦点，长路径使操作错位。已验组字和长按、端点与整对操作、占用重试、同名路径复用与手动打开，见[虚拟串口对](./acceptance/connections.md#虚拟串口对conn-11)。                                                                                                             |
| P0     | 接收区右键 → 准备发送、书签与分屏                  | [#1561](https://github.com/YanChao001/serial-workbench/pull/1561) 发送预览缺少会话身份、来源方向和范围，回执挤走关闭按钮。已验目标失效与撤权、按住移焦、原始事件、部分写入、草稿和回焦，见[选区发送](./acceptance/display.md#接收区右键操作ux-08)。                                                                                                       |
| P1     | 接收区 HEX → 数值解释与显示格式                    | [#1562](https://github.com/YanChao001/serial-workbench/pull/1562) 显示尾部字节，单字节禁改端序。已验反向选区、位宽与端序切换、长偏移、64 位二进制、分组重排与回焦，见[数值解释](./acceptance/display.md#hex-格式与数值解释disp-02disp-03)。[#1630](https://github.com/YanChao001/serial-workbench/pull/1630) 端序列表关闭后立即交还 Esc。                 |
| P1     | 接收区 HEX → 字节选区复制与导出                    | [#1563](https://github.com/YanChao001/serial-workbench/pull/1563) 按住回车移入操作会重复写入，窄窗保存前看不到范围。已验[复制与导出](./acceptance/display.md#接收选区导出disp-20)的字节复核、跨页范围、取消和迟到反馈。系统剪贴板与原生保存另验。                                                                                                         |
| P1     | 接收区长记录与协议分帧 → 展开与翻页                | [#1564](https://github.com/YanChao001/serial-workbench/pull/1564) 长按回车会连续开合，接收区重开后丢失手动页码。统一展开控件，已验[折叠与翻页](./acceptance/display.md#长帧折叠disp-19)、定位覆盖、边界焦点、部分数据与窄窗偏移。                                                                                                                         |
| P1     | 接收区 → 记录编号与原事件定位                      | [#1565](https://github.com/YanChao001/serial-workbench/pull/1565) 超长输入曾跳到错误事件，长按移焦可能误删书签。已验[合并记录、筛选与淘汰、回放、移除回焦](./acceptance/display.md#行号包号与原事件定位disp-14)，核对中英窄窗及显示选项的开关边界。                                                                                                       |
| P1     | 接收区 → 显示选项 → 文本高亮规则                   | [#1566](https://github.com/YanChao001/serial-workbench/pull/1566) 已验规则预览、长按和超限。[#1623](https://github.com/YanChao001/serial-workbench/pull/1623) 超时恢复。[#1634](https://github.com/YanChao001/serial-workbench/pull/1634) 首行着色。[#1841](https://github.com/YanChao001/serial-workbench/pull/1841) 选词不改匹配和顺序。                |
| P1     | 接收区 → 显示选项 → 时间显示                       | [#1567](https://github.com/YanChao001/serial-workbench/pull/1567) 毫秒显示曾补零，超长模板被截断后可能生效。已验[时间格式与精度](./acceptance/display.md#时间格式与精度disp-04perf-11)、中英窄窗、按行查看时钟、回焦和撤权。                                                                                                                              |
| P1     | 接收区 → 显示选项 → 静默分帧                       | [#1568](https://github.com/YanChao001/serial-workbench/pull/1568) 旧包阈值原先仅悬停可查。已验[按包查看静默间隔](./acceptance/display.md#静默分帧disp-09)、键盘取消、边界值、合并行时刻和消息隔离。                                                                                                                                                       |
| P1     | 接收区 → 接收编码                                  | [#1569](https://github.com/YanChao001/serial-workbench/pull/1569) 已验[逐行预览与重解](./acceptance/display.md#编码识别与重解term-07)、键盘确认和取消、延迟与失败。[#1870](https://github.com/YanChao001/serial-workbench/pull/1870) 中英文空列表与字段等宽，首包补入预览时末项保持可见。系统输入法另验。                                                 |
| P1     | 接收区 → 收发方向与发送显示                        | [#1570](https://github.com/YanChao001/serial-workbench/pull/1570) 搜索命中隐藏的 TX 曾高亮空行。已验[收发同文、回执和旧选区](./acceptance/display.md#收发方向和回放来源disp-05)、恢复显示后回焦、窄窗连续定位、ANSI 回显和只读回放。                                                                                                                      |
| P0     | 接收区 → 显示选项 → 接收缓存                       | [#1571](https://github.com/YanChao001/serial-workbench/pull/1571) 已验[双会话缩容](./acceptance/display.md#原始事件缓存perf-07)、取消回焦与冻结恢复。[#1888](https://github.com/YanChao001/serial-workbench/pull/1888) 窄窗提示可读。                                                                                                                     |
| P1     | 接收区 → 显示选项 → 文本 + HEX                     | [#1572](https://github.com/YanChao001/serial-workbench/pull/1572) 文本和 HEX 曾连成一串，切回映射后并排仍显示选中。已验[宽窗分栏与窄窗分行](./acceptance/display.md#文本与-hex-并排disp-01)、长记录分页、ANSI 与映射切换、按键和原始偏移。                                                                                                                |
| P0     | 接收区 → TX 行 → 发送回执                          | [#1573](https://github.com/YanChao001/serial-workbench/pull/1573) 原先四种结果的同文发送行看起来相同。已验[待回执和异常提示](./acceptance/display.md#收发方向和回放来源disp-05)、部分写入与未知范围、迟到回执、独立按键、回焦和只读回放。                                                                                                                 |
| P0     | 接收区 → 实时数据停止 → 错误详情                   | [#1574](https://github.com/YanChao001/serial-workbench/pull/1574) 订阅位置失效曾一律要求重连设备，窄窗箭头单独换行。已验[分类指引和详情回焦](./acceptance/desktop.md#通知与托盘ux-07)、长错误、撤权和草稿保留。                                                                                                                                           |
| P0     | 会话控制 → 操作系统发送队列 → 等待归零             | [#1575](https://github.com/YanChao001/serial-workbench/pull/1575) 开始后入口移位，采样错误只写日志。已验[固定入口、毫秒读数、失败重试](./acceptance/connections.md#队列观察与清理line-16)、停止、超时、撤权与零写入。                                                                                                                                     |
| P0     | 会话控制 → 清理队列 → 延迟回执                     | [#1575](https://github.com/YanChao001/serial-workbench/pull/1575) 确认框先关闭时焦点留在控制页。已验[等待后返回入口与主动切页保留焦点](./acceptance/connections.md#队列观察与清理line-16)，只清理一次。                                                                                                                                                   |
| P1     | 会话控制 → 实际输入采样                            | [#1576](https://github.com/YanChao001/serial-workbench/pull/1576) 详情会改写选中文字，不支持采样时重复通知。已验[两行读数、毫秒、固定快照与回焦](./acceptance/connections.md#信号线面板line-07)，中断后撤下详情，恢复重新计数。                                                                                                                           |
| P0     | 会话控制 → DTR、RTS 手动输出                       | [#1577](https://github.com/YanChao001/serial-workbench/pull/1577) 占用提示未指明线路，返回值相反时回执仍以「已确认」结尾。已验[逐线说明、相反返回值和换代隔离](./acceptance/connections.md#手动输出line-06)，长按只提交一次。                                                                                                                             |
| P0     | 会话控制 → 等待输出排空与等待队列结算              | [#1578](https://github.com/YanChao001/serial-workbench/pull/1578) 只读会话误禁队列等待，受理后缺少取消入口，超时提示遮挡结果。已验[截止位置、只读权限、停止等待和排空未知](./acceptance/connections.md#队列观察与清理line-16)。                                                                                                                           |
| P1     | 会话控制 → 回执与详情                              | [#1579](https://github.com/YanChao001/serial-workbench/pull/1579) 第 13 条回执和近期操作曾遗漏最新项，详情误示停止等待。已验[空态、受理顺序、展开和回焦](./acceptance/connections.md#会话回执列表)，查阅不追加操作。                                                                                                                                      |
| P1     | 工作区菜单 → 任务 → 长列表与详情                   | [#1580](https://github.com/YanChao001/serial-workbench/pull/1580) 更新进度会把查看中的任务移到末尾。已验[同名区分、进度和终态位置、筛选及回焦](./acceptance/transfer.md#文件传输进度xfer-04)，保留已读回执和取消状态。                                                                                                                                    |
| P1     | 工作区菜单 → 任务 → 文件发送回执                   | [#1581](https://github.com/YanChao001/serial-workbench/pull/1581) 末页缺少位置，失败原因会消失，返回首页会丢焦点。现可收起回执，按原页重试，核对条目范围与封存状态。已验[分页、详情、拒绝与回焦](./acceptance/transfer.md#文件传输进度xfer-04)。                                                                                                          |
| P1     | 文件传输与任务 → 源文件读取进度                    | [#1582](https://github.com/YanChao001/serial-workbench/pull/1582) [采样暂停与终态](./acceptance/transfer.md#文件传输进度xfer-04)。[#1907](https://github.com/YanChao001/serial-workbench/pull/1907) 摘要显示来源和字节，未知结果展开。                                                                                                                    |
| P0     | 工作区菜单 → 无线串口与设备选择框                  | [#1583](https://github.com/YanChao001/serial-workbench/pull/1583) 重复按键曾提前切换目标，窄窗子菜单会裁掉端口名。已验[同名长标识、当前项、替换、组字和回焦](./acceptance/connections.md#ble-uart-模拟net-12conn-13)。                                                                                                                                    |
| P1     | 无线串口 → TCP 透传 → 打开                         | [#1584](https://github.com/YanChao001/serial-workbench/pull/1584) 解决新建连接切换角色覆盖草稿、改址残留错误和短窗按钮移出视口。已验[地址与端口分栏、IPv6、长地址、监听和断线重开](./acceptance/connections.md#ble-uart-模拟net-12conn-13)。                                                                                                              |
| P0     | 连接栏 → UDP 连接                                  | [#1585](https://github.com/YanChao001/serial-workbench/pull/1585) [模式、短窗与手动重试](./acceptance/network.md#udpnet-02)。[#1912](https://github.com/YanChao001/serial-workbench/pull/1912) [连接提交绑定完整参数](./acceptance/network.md#签名插件传输)。                                                                                             |
| P1     | 连接栏 → WebSocket 设备                            | [#1586](https://github.com/YanChao001/serial-workbench/pull/1586) 两种角色分别保留发送类型，短窗可核对规范化地址，改址后不再重现旧错误。已验[查询参数、角色切换、指纹草稿与错误重试](./acceptance/network.md#websocket-设备net-03conn-12)。                                                                                                               |
| P1     | 连接栏 → RFC 2217 远程串口                         | [#1587](https://github.com/YanChao001/serial-workbench/pull/1587) 拒绝地址栏夹带端口，参数改动后清除旧协商结果。已验[网关与线路预览、冲突回焦、流控接管和短窗重试](./acceptance/network.md#rfc-2217net-06)。                                                                                                                                              |
| P1     | 连接栏 → MQTT                                      | [#1588](https://github.com/YanChao001/serial-workbench/pull/1588) 修复连接失败时焦点按钮移出视口，按主题归组。已验[认证和 TLS、主题、QoS、遗嘱换行、长按与明确重试](./acceptance/lan.md#mqtt-发布订阅net-04)。                                                                                                                                            |
| P1     | 连接栏 → BLE UART                                  | [#1589](https://github.com/YanChao001/serial-workbench/pull/1589) 修复短窗操作滚出、同名外设难区分和 JSON 显示其他入口错误。已验[服务选择、特征、刷新失效与重试](./acceptance/connections.md#ble-uart-模拟net-12conn-13)。                                                                                                                                |
| P1     | 连接栏 → 本机管道                                  | [#1590](https://github.com/YanChao001/serial-workbench/pull/1590) 修正设备忙误报路径无效、改回原值重现旧错误和大面积留白。已验[平台变化、路径预览、组字与失败恢复](./acceptance/connections.md#连接类型与能力conn-15)。                                                                                                                                   |
| P0     | 发送工具栏 → 发送凭据                              | [#1591](https://github.com/YanChao001/serial-workbench/pull/1591) [拒绝截短，重开清除未提交确认](./acceptance/automation.md#系统密钥槽的录制和重绑)。[#1865](https://github.com/YanChao001/serial-workbench/pull/1865) 选词不误存。[#1880](https://github.com/YanChao001/serial-workbench/pull/1880) 矮窗保留目标，限写不重试。                           |
| P0     | 发送工具栏 → RS-485 手动换向                       | [#1592](https://github.com/YanChao001/serial-workbench/pull/1592) [换向](./acceptance/connections.md#rs-485-方向控制line-09)提示不再被截。[#1622](https://github.com/YanChao001/serial-workbench/pull/1622) 重开聚焦无效值，保持禁发。[#1630](https://github.com/YanChao001/serial-workbench/pull/1630) 关闭不抢焦点。                                    |
| P1     | 设备库 → 串口拓扑                                  | [#1593](https://github.com/YanChao001/serial-workbench/pull/1593) 修复拓扑重名无来源、嵌套横线和移除端口后焦点丢失。已验[深层路径、筛选、重排与键盘选择](./acceptance/connections.md#设备信息来源diag-03)。                                                                                                                                               |
| P1     | 规则触发 → 阈值监控和通知                          | [#1594](https://github.com/YanChao001/serial-workbench/pull/1594) 修复更换方向或字段后沿用帧首确认、恢复读取或静音后失焦。已验[参数、通知和事件定位](./acceptance/automation.md#独立连续监测viz-14)。                                                                                                                                                     |
| P1     | 命令面板 → 会话规则与插件动作                      | [#1595](https://github.com/YanChao001/serial-workbench/pull/1595) 规则命中或视图切换时，回车可能执行替换项或关闭错的视图。已验[重选、同名插件、撤权和焦点](./acceptance/clients.md#工作台命令搜索ux-01)。                                                                                                                                                 |
| P1     | 图表与监控 → 实时报警和试听                        | [#1596](https://github.com/YanChao001/serial-workbench/pull/1596) 首填不再报错，区分试听失败和监测期间的声音故障。已验[静音、超时、撤权和会话换代](./acceptance/charts.md#阈值报警viz-14)。                                                                                                                                                               |
| P2     | 协议分帧 → CRC 识别                                | [#1597](https://github.com/YanChao001/serial-workbench/pull/1597) 修复报文截断、跨行拼接、错误失焦和表头竖排。已验[样本增删、候选歧义和编辑失效](./acceptance/protocols.md#crc-识别与验证proto-03)。[#1886](https://github.com/YanChao001/serial-workbench/pull/1886) 修复选词期间误删样本。                                                              |
| P2     | 协议分帧 → Modbus 报文与跟踪                       | [#1598](https://github.com/YanChao001/serial-workbench/pull/1598) 修复截断后误判匹配、旧快照条件不清。已验[报文与定位](./acceptance/protocols.md#modbus-报文模板proto-04proto-20)、[只读分析与撤权](./acceptance/protocols.md#多在途请求时序proto-09)。                                                                                                   |
| P0     | 协议分帧 → SLIP 与 DLE 帧                          | [#1599](https://github.com/YanChao001/serial-workbench/pull/1599) 修复按住 Enter 定位时覆盖选中字节、导入后失焦。已验[坏转义、边界载荷、取消与保稿](./acceptance/protocols.md#slip-与-dleproto-04)。                                                                                                                                                      |
| P2     | 协议分帧 → MIDI 1.0 字节流                         | [#1599](https://github.com/YanChao001/serial-workbench/pull/1599) 修复窄窗数值列不可见。已验[穿插实时字节、大报文、截断及按范围定位](./acceptance/protocols.md#midi-10-字节流proto-04)。                                                                                                                                                                  |
| P2     | 协议分帧 → DMX512 和 S.Bus                         | [#1599](https://github.com/YanChao001/serial-workbench/pull/1599) 已验末槽与数字通道。[#1875](https://github.com/YanChao001/serial-workbench/pull/1875) [选词保留定位、异常标志与换样本保护](./acceptance/protocols.md#dmx512-与-sbusproto-04)。                                                                                                          |
| P2     | 协议分帧 → NMEA 0183                               | [#1600](https://github.com/YanChao001/serial-workbench/pull/1600) 修复超长截断后仍显示校验成功、原文字段被裁。已验[超限、混合报文和逐错定位](./acceptance/protocols.md#nmea-0183-报文模板proto-04)。                                                                                                                                                      |
| P2     | 协议分帧或会话模板 → AT 响应                       | [#1600](https://github.com/YanChao001/serial-workbench/pull/1600) 修复命令和记录截断后仍分类、切换取消后失焦。已验[在途与上报、短信正文、双入口保稿](./acceptance/protocols.md#at-响应与主动上报模板proto-04)。                                                                                                                                           |
| P2     | 协议字段 → 总线负载                                | [#1601](https://github.com/YanChao001/serial-workbench/pull/1601) 已验[切窗、表格、双缺口和来源失效](./acceptance/protocols.md#总线负载viz-10)。[#1854](https://github.com/YanChao001/serial-workbench/pull/1854) 折叠只响应一次回车。[#1855](https://github.com/YanChao001/serial-workbench/pull/1855) 缩窗保留指标列与选中行，统计口径按需查看。        |
| P1     | 协议分帧与回放 → 帧异常                            | [#1602](https://github.com/YanChao001/serial-workbench/pull/1602) 保留完整序号，已验[实时定位与回放断档](./acceptance/protocols.md#帧异常检查proto-08)。[#1853](https://github.com/YanChao001/serial-workbench/pull/1853) 选词不清报告，按行对齐定位按钮和来源。                                                                                          |
| P2     | 录制尾部和回放 → 录制来源                          | [#1603](https://github.com/YanChao001/serial-workbench/pull/1603) 事件回执曾漏掉接纳范围和未知结果。按编号和类型选记录，区分读取与采集缺口。已验[跨块、切换、时钟精度和两类回执](./acceptance/logging.md#日志来源和时间基准log-13)。                                                                                                                      |
| P2     | 诊断 → SCPI 仪器识别                               | [#1604](https://github.com/YanChao001/serial-workbench/pull/1604) 修复超长查询序号截断，核对[历史身份、同名端口归属和撤权](./acceptance/connections.md#设备信息来源diag-03)。                                                                                                                                                                             |
| P2     | 诊断 → SCPI 直流测量                               | [#1604](https://github.com/YanChao001/serial-workbench/pull/1604) 同步修复序号校验。核对[电压、电流、越限、历史读数精度和零发送](./acceptance/connections.md#设备信息来源diag-03)。                                                                                                                                                                       |
| P2     | 诊断 → AT 状态回放                                 | [#1604](https://github.com/YanChao001/serial-workbench/pull/1604) 最近 TX 为空时清除旧序号。时间线曾误用主按钮底色。已验[键盘逐行、明暗主题、终态和撤权](./acceptance/protocols.md#at-状态回放proto-15)。                                                                                                                                                 |
| P0     | 文件回读 → 同名覆盖重试                            | [#1605](https://github.com/YanChao001/serial-workbench/pull/1605) 对端名原先会截短到 64 字符。已验[完整目标复核、分行拒绝和撤销重试授权](./acceptance/transfer.md#kermit-单次重传xfer-05)。[#1647](https://github.com/YanChao001/serial-workbench/pull/1647) 撤权后曾丢焦且原因不可见。已验只读仍可校验、恢复需重填和移除重传能力时的归焦。               |
| P0     | 传输 → X/Y/ZMODEM 和 Kermit 输入                   | [#1605](https://github.com/YanChao001/serial-workbench/pull/1605) 消除八位长度及 64、255 字符名称截断，错误时禁用操作。已验[收发与恢复](./acceptance/transfer.md#xmodem-收发xfer-01)。                                                                                                                                                                    |
| P0     | 插件 → HTTP 推送输入                               | [#1606](https://github.com/YanChao001/serial-workbench/pull/1606) [校验和按回执补发](./acceptance/lan.md#单批-http-推送net-05)。[#1832](https://github.com/YanChao001/serial-workbench/pull/1832) 选词隔离。[#1911](https://github.com/YanChao001/serial-workbench/pull/1911) 权限参数导出核对完整地址，过期操作不保存。                                  |
| P0     | 远程连接和设置 → 地址与配对信息                    | [#1607](https://github.com/YanChao001/serial-workbench/pull/1607) 错误邀请曾按前缀进入配对。已验[完整邀请、主机 ID、监听与连接的不同限制](./acceptance/lan.md#共享设置与邀请复制)。                                                                                                                                                                       |
| P0     | Modbus → 从站配置、报文与时间线                    | [#1608](https://github.com/YanChao001/serial-workbench/pull/1608) 模型、模拟请求和时间线曾按截断内容处理。已验[聚焦超限段、纠错恢复、无效输入零任务](./acceptance/protocols.md#modbus-从站模拟proto-17proto-20)。                                                                                                                                         |
| P1     | 工作台 → 草稿与工作区命名                          | [#1609](https://github.com/YanChao001/serial-workbench/pull/1609) 另存曾丢掉第 129 位及之后的内容。已验[同前缀名称与固定页脚](./acceptance/clients.md#工作区打开与恢复sess-02)、[超长草稿反缩进和撤销](./acceptance/io.md#发送与命令库的编辑撤销ux-12)。                                                                                                  |
| P1     | 图表与统计 → 规则、窗口统计、频谱                  | [#1614](https://github.com/YanChao001/serial-workbench/pull/1614) [规则](./acceptance/automation.md#规则触发auto-07)保留小数。[#1631](https://github.com/YanChao001/serial-workbench/pull/1631) 选词与长按不计算。[#1914](https://github.com/YanChao001/serial-workbench/pull/1914) [统计表行列定位](./acceptance/analysis.md#高级统计窗口viz-05)。       |
| P2     | 检索 → 插件搜索和 ANSI 搜索                        | [#1618](https://github.com/YanChao001/serial-workbench/pull/1618) [插件](./acceptance/extensions.md#宿主市场目录与归档fut-07)和[ANSI](./acceptance/display.md#ansi-历史与搜索term-15term-16)保留完整搜索词，超长不按前缀匹配。已验更正、分页迟到和输入法。                                                                                                |
| P0     | 会话标签 → 拖出窗口                                | [#1619](https://github.com/YanChao001/serial-workbench/pull/1619) 拖动时删除和方向键曾关闭或切走会话。已验[保持源标签、失焦和 Esc 取消、重新拖动只定位一次](./acceptance/clients.md#跨窗查看会话sess-01)。                                                                                                                                                |
| P1     | 收发区 → 拖动与停靠菜单                            | [#1619](https://github.com/YanChao001/serial-workbench/pull/1619) [停靠手柄](./acceptance/clients.md#收发区停靠ux-05)拖动期间不再弹出菜单。取消后正常进入菜单。                                                                                                                                                                                           |
| P1     | 仪表格 → 位置与选择                                | [#1619](https://github.com/YanChao001/serial-workbench/pull/1619) [仪表格](./acceptance/clients.md#分页仪表viz-11)拖动期间按方向键保留位置和预览，取消后可正常拖放、键盘移动与保存。                                                                                                                                                                      |
| P1     | 侧栏 → 停靠按钮                                    | [#1617](https://github.com/YanChao001/serial-workbench/pull/1617) [拖动停靠](./acceptance/clients.md#工作区打开与恢复sess-02)期间按回车、空格不提前换边，取消与松键不追加操作。核对透明底、手柄和可见焦点。                                                                                                                                               |
| P0     | 传输与录制 → 文件范围、限速和分块                  | [#1610](https://github.com/YanChao001/serial-workbench/pull/1610) [传输参数](./acceptance/transfer.md#文件发送与原始流传输)统一保留分行分隔并逐项关联错误，已核对[录制容量与预留](./acceptance/logging.md#磁盘保护log-11)。                                                                                                                               |
| P0     | 连接 → 端口、超时、重连与线路设置                  | [#1611](https://github.com/YanChao001/serial-workbench/pull/1611) [连接设置](./acceptance/connections.md#自动重连conn-07)保留端口、波特率、时序与重连参数的分行分隔，阻止保存无效草稿，跨视图定位待修正的设备。                                                                                                                                           |
| P0     | 发送与自动化 → 序列、凭据、重复发送和故障注入      | [#1612](https://github.com/YanChao001/serial-workbench/pull/1612) [定时发送](./acceptance/io.md#定时与循环发送io-09)拒绝分行轮数被拼成 12，联查启动时序、凭据等待、[监测](./acceptance/automation.md#独立连续监测viz-14)及[故障注入](./acceptance/automation.md#离线应答错误注入proto-13)。                                                               |
| P0     | 设备与协议 → 设备文件、寄存器、从站、时间线及回环  | [#1613](https://github.com/YanChao001/serial-workbench/pull/1613) [设备文件](./acceptance/transfer.md#设备文件工作台xfer-06)、[寄存器和事务](./acceptance/protocols.md#modbus-寄存器与监视proto-10proto-20)及[环回](./acceptance/desktop.md#环回自检diag-01line-15)分别核对分行数值、越界提示、禁止提交和更正。                                           |
| P1     | 文件传输 → 横向协议标签                            | [#1616](https://github.com/YanChao001/serial-workbench/pull/1616) 窄窗用两端箭头[翻看协议](./acceptance/transfer.md#文件发送与原始流传输)，保留已选任务、输入焦点和路径。宽窗放得下时收起箭头。[#1845](https://github.com/YanChao001/serial-workbench/pull/1845) 固件表单独立滚动，协议和接口保持可见。                                                   |
| P1     | 分析与显示 → 采样、范围、定位、历史和列宽          | [#1615](https://github.com/YanChao001/serial-workbench/pull/1615) [图表和回放](./acceptance/charts.md#长录制字段图表viz-02)、[波形](./acceptance/analysis.md#离线-uart-波形包diag-08)、[终端与定位](./acceptance/display.md#ansi-历史与搜索term-15term-16)校验分行输入，覆盖采样、窗口、列宽、记录和[示例端口](./acceptance/clients.md#会话模板sess-03)。 |
| P0     | 连接栏 → 设备选择与无线菜单                        | [#1620](https://github.com/YanChao001/serial-workbench/pull/1620) 刷新被拒绝时，用户可能把旧列表当成最新结果。已验[菜单内提示、重试、晚返回与草稿保留](./acceptance/connections.md#端口枚举与友好名conn-01)，日志只记一次。[#1639](https://github.com/YanChao001/serial-workbench/pull/1639) 关闭列表后仍区分过期、刷新失败与无设备，录制视图同步复验。   |
| P0     | 收发区 → 超短窗口                                  | [#1624](https://github.com/YanChao001/serial-workbench/pull/1624) 410 × 258 下收发工具栏重叠 46 px。已验分区滚动、键盘往返、编码菜单、放宽后恢复停靠、保留草稿及零发送。                                                                                                                                                                                  |
| P1     | ANSI 终端 → 缩放与全屏重绘                         | [#1626](https://github.com/YanChao001/serial-workbench/pull/1626) 缩小后曾停在 24 行。已验[受控对端与 Linux PTY](./acceptance/display.md#尺寸上报term-03)、原始流短窗、会话菜单及中英下拉列表。                                                                                                                                                           |
| P0     | 浏览器入口 → 首次配对                              | [#1627](https://github.com/YanChao001/serial-workbench/pull/1627) 组字回车曾提交配对，失败后按住可能重试。已验[完整输入和独立按键](./acceptance/lan.md#配对浏览器)、等待与回焦，区分格式、无效码和主机不可用。                                                                                                                                            |
| P1     | 工作区 → 视图图标                                  | [#1635](https://github.com/YanChao001/serial-workbench/pull/1635) [动效分场景复验](./acceptance/clients.md#会话标签sess-04)。减少动效时立即卸载，常规动效退场中可重开。已验 Esc 回焦和保存。                                                                                                                                                              |
| P0     | 工作区 → 添加视图与设备绑定                        | [#1640](https://github.com/YanChao001/serial-workbench/pull/1640) 同名端口原先无法区分，列表打开后换板仍可选。已验[同名来源、序列号、过期、换板、键盘返回与保存](./acceptance/clients.md#工作区打开与恢复sess-02)，联查连接栏与无线选择。                                                                                                                 |
| P1     | 设备库 → 在线、最近、收藏与刷新                    | [#1641](https://github.com/YanChao001/serial-workbench/pull/1641) 过期清单曾被当作无端口或离线。已验[跨页签提示、原位重试、筛选保留、重绑禁用与焦点](./acceptance/connections.md#串口热插拔conn-02)，实际插拔随实机验收。[#1800](https://github.com/YanChao001/serial-workbench/pull/1800) 筛选后刷新重排，键盘焦点、选中和详情跟随同一设备。             |
| P0     | 设备库 → 已保存 → 新设备                           | [#1642](https://github.com/YanChao001/serial-workbench/pull/1642) 同编号换板曾沿用旧选项的焦点。已验[列表内失效、来源区分、重选和显式保存](./acceptance/connections.md#设备身份与重绑定conn-03conn-18)。                                                                                                                                                  |
| P1     | 文件传输 → 裸传 → 发送受限                         | [#1645](https://github.com/YanChao001/serial-workbench/pull/1645) 发送禁用时曾只显示预计耗时。已验[六种限制、参数保留、恢复与零误发](./acceptance/transfer.md#文件发送与原始流传输)。                                                                                                                                                                     |
| P0     | 文件传输 → 协议收发准备                            | [#1646](https://github.com/YanChao001/serial-workbench/pull/1646) [启动复核](./acceptance/transfer.md#文件协议独占会话xfer-10)。[#1905](https://github.com/YanChao001/serial-workbench/pull/1905) 参数或写权变化撤销按压。[#1906](https://github.com/YanChao001/serial-workbench/pull/1906) 重开定位协议及进度。                                          |
| P0     | 自动化 → 同名设备与短窗停止                        | [#1648](https://github.com/YanChao001/serial-workbench/pull/1648) 同名设备仅凭代次无法区分，规则命中后状态和停止按钮曾滚出。已验[命令序列的实际目标](./acceptance/automation.md#命令序列io-10)和[规则缩窗、只读与键盘停止](./acceptance/automation.md#规则触发auto-07)。                                                                                  |
| P0     | 默认标签 → 历史重发与终端粘贴                      | [#1649](https://github.com/YanChao001/serial-workbench/pull/1649) 同名设备曾难以区分，换设备后旧确认仍显示，旧记录还可能误标为新设备。已验[标签与草稿](./acceptance/clients.md#会话标签sess-04)、[历史归属](./acceptance/io.md#发送历史io-06)和[粘贴与键盘撤销](./acceptance/io.md#大块粘贴与粘贴保护)。                                                  |
| P0     | 连接参数 → 控制线与队列清理                        | [#1650](https://github.com/YanChao001/serial-workbench/pull/1650) 换设备可能沿用原设备的编辑，清空确认也难以分辨同名端口。已验[分设备编辑、关闭与还原](./acceptance/connections.md#在线配置恢复conn-16)和[清空目标、撤销与焦点](./acceptance/connections.md#队列观察与清理line-16)。                                                                      |
| P0     | 工作区 → 连接与脚本                                | [#1651](https://github.com/YanChao001/serial-workbench/pull/1651) 同名端口和会话选项难区分，换设备后仍可运行原选择，连接后按钮消失丢焦点。已验[清单与脚本目标、授权晚到和键盘接续](./acceptance/clients.md#工作区打开与恢复sess-02)。                                                                                                                     |
| P1     | 收发区与侧栏 → 拖动中进入快速操作                  | [#1652](https://github.com/YanChao001/serial-workbench/pull/1652) 弹窗已打开时松手仍会改变后台停靠位置。[#1817](https://github.com/YanChao001/serial-workbench/pull/1817) [取消拖动](./acceptance/clients.md#收发区停靠ux-05)曾同时退出全屏，现先释放指针，键盘菜单关闭后回到手柄。                                                                       |
| P0     | 会话标签 → 跨窗拖动期间打开快速操作或换设备        | [#1653](https://github.com/YanChao001/serial-workbench/pull/1653) 标签移焦或切回原设备后，松手仍会使另一窗口跳页。已验[左右边缘撤销、设置页与草稿保留、重新请求](./acceptance/clients.md#跨窗查看会话sess-01)。                                                                                                                                           |
| P1     | 工作区 → 实时图表绑定 → 仪表格拖动中移焦           | [#1654](https://github.com/YanChao001/serial-workbench/pull/1654) Tab 移焦后松手仍改布局，选中格与焦点难区分。失焦取消拖动，短线标识编辑格，虚线标出落点。已验[切页、取消和重新拖放](./acceptance/clients.md#分页仪表viz-11)。                                                                                                                            |
| P0     | 命令库 → 跨页、跨组移动和分组编辑                  | [#1655](https://github.com/YanChao001/serial-workbench/pull/1655) 已验[移动来源、目标提示、撤销与回执后焦点](./acceptance/io.md#命令库归档io-07)。[#1897](https://github.com/YanChao001/serial-workbench/pull/1897) 筛选变化、缩窗和失焦撤销旧拖放。                                                                                                      |
| P1     | 接收区 → Shift+F10 → 复制为                        | [#1657](https://github.com/YanChao001/serial-workbench/pull/1657) 键盘菜单遮住选区，Esc 退出两层，撤权后仍显示复制选项。已验[定位、逐层退出、保持选区和撤权归焦](./acceptance/display.md#接收区右键操作ux-08)。                                                                                                                                           |
| P0     | ANSI 终端 → 按住 Enter 和鼠标时切窗                | [#1658](https://github.com/YanChao001/serial-workbench/pull/1658) 窗口失焦后曾继续发送回车、拖动和松开。已验[后台零写入、回到前台重新按键和点击](./acceptance/display.md#vim鼠标与链接term-02term-11)。                                                                                                                                                   |
| P0     | ANSI 终端 → 粘贴预览时移除粘贴能力                 | [#1659](https://github.com/YanChao001/serial-workbench/pull/1659) 只保留键盘发送时，Ctrl+V 曾写入 `16`。已验[撤销预览、快捷键、恢复和原任务回执](./acceptance/io.md#大块粘贴与粘贴保护)。                                                                                                                                                                 |
| P0     | ANSI 链接、更新说明与浏览器访问地址                | [#1660](https://github.com/YanChao001/serial-workbench/pull/1660) 组字时的回车曾触发外链，终端链接独占一行且 Esc 无法返回。已验[共享控件、折叠布局、长地址与键盘返回](./acceptance/display.md#不可信终端序列sec-08)。                                                                                                                                     |
| P1     | ANSI 正文 → 对端切换链接目标                       | [#1661](https://github.com/YanChao001/serial-workbench/pull/1661) 文件和含用户信息的地址曾带链接下划线。已验[连续切换、拆包、文字样式、零误开与原始字节](./acceptance/display.md#vim鼠标与链接term-02term-11)。                                                                                                                                           |
| P0     | 终端粘贴确认区 → HEX 模式                          | [#1662](https://github.com/YanChao001/serial-workbench/pull/1662) 长按 Enter 移焦曾丢失预览，焦点框被组边框遮挡。已验[跨模式保护、主动退出与草稿归属](./acceptance/display.md#ansi-与原始字节disp-06)，另验[XY 图的方向键和空格](./acceptance/analysis.md#专业跨源-xy-与李萨如viz-06)。                                                                   |
| P1     | 接收区 → 字节查找 → 匹配选项与筛选                 | [#1663](https://github.com/YanChao001/serial-workbench/pull/1663) 长按 Enter 移焦曾误开正则，三个选项在窄窗分行。已验[分组换行、筛选逐层返回、保留查询和零发送](./acceptance/display.md#查找与过滤的录制一致性disp-12)。                                                                                                                                  |
| P1     | 接收区 → 显示选项 → 高亮编辑与缓存设置             | [#1664](https://github.com/YanChao001/serial-workbench/pull/1664) 首屏的三个通栏按钮用途不同，长按 Enter 退出编辑器曾重新打开弹层。已验[模式标记、滚动到底、取消缩容与反向选区](./acceptance/display.md#文本与-hex-并排disp-01)。                                                                                                                         |
| P0     | 发送面板 → 收起后 F6 恢复                          | [#1665](https://github.com/YanChao001/serial-workbench/pull/1665) 发送草稿和混合输入选区曾被跨控件空格替换。已验[原选区、过期热键零写入、新按键发一次](./acceptance/io.md#桌面全局发送热键)。                                                                                                                                                             |
| P1     | 发送区 → 同一会话切换视图                          | [#1666](https://github.com/YanChao001/serial-workbench/pull/1666) 原来切回草稿会跳到末尾。已验[同文异选区、长稿原行、旧热键和独立编辑](./acceptance/io.md#发送与命令库的编辑撤销ux-12)。                                                                                                                                                                  |
| P0     | 连接栏 → 缩窗时辨认当前会话                        | [#1667](https://github.com/YanChao001/serial-workbench/pull/1667) 缩窄后选中标签曾完全移出可见区，同名编号被截断。已验[多视图、侧栏、键盘与草稿选区](./acceptance/clients.md#会话标签sess-04)。[#1799](https://github.com/YanChao001/serial-workbench/pull/1799) 本地长端口与同名标签同时保留工位尾号。                                                   |
| P0     | 命令库 → 变量与正文文件                            | [#1668](https://github.com/YanChao001/serial-workbench/pull/1668) 长按移焦曾覆盖选中的变量，导入的命令末尾多出换行。已验[原文、预览、取消与保存](./acceptance/io.md#命令库变量与行尾io-05io-07)。                                                                                                                                                         |
| P0     | 协议分帧 → 字段示例与撤销丢弃                      | [#1668](https://github.com/YanChao001/serial-workbench/pull/1668) 按住 Enter 曾给 JSON 多加首行，撤销后丢失选区。已验[示例替换](./acceptance/protocols.md#帧字段定义与报文构造proto-02proto-05proto-07proto-19)及[草案反选和滚动](./acceptance/protocols.md#协议学习模式proto-12fut-05)。                                                                 |
| P0     | 命令库 → 变量状态与替换草稿                        | [#1669](https://github.com/YanChao001/serial-workbench/pull/1669) 删光输入曾被当成显式空值，空正文可清掉草稿。已验[待填定位、空参数、空格与双视图发送](./acceptance/io.md#命令库变量与行尾io-05io-07)。                                                                                                                                                   |
| P1     | 发送历史 → 批次顺序与记录定位                      | [#1670](https://github.com/YanChao001/serial-workbench/pull/1670) 列表倒序与重发次序难对照，固定和展开后焦点丢失。已验[跨页、筛选、恢复与选取顺序](./acceptance/io.md#发送历史io-06)。                                                                                                                                                                    |
| P0     | 插件 → 授权、撤销与卸载确认                        | [#1671](https://github.com/YanChao001/serial-workbench/pull/1671) 短窗默认焦点带走目标信息，菜单操作取消后失焦。已验[同名筛选、滚动核对、取消归焦与清单失效](./acceptance/extensions.md#扩展授权sec-07)。                                                                                                                                                 |
| P1     | 插件 → 已安装和市场列表、详情                      | [#1672](https://github.com/YanChao001/serial-workbench/pull/1672) 名称末尾和授权状态被省略，缩窗返回时焦点仅露出一角。已验[长名称区分、目标与键盘归位](./acceptance/extensions.md#宿主市场目录与归档fut-07)。                                                                                                                                             |
| P0     | 插件市场 → 关闭详情后追踪安装                      | [#1673](https://github.com/YanChao001/serial-workbench/pull/1673) 退出详情再改搜会失去取消入口。已验[跨页签追踪原包、取消、终态和焦点](./acceptance/extensions.md#宿主市场目录与归档fut-07)。                                                                                                                                                             |
| P1     | 设置 → 搜索与短窗定位                              | [#1674](https://github.com/YanChao001/serial-workbench/pull/1674) 多行预设居中后标题被裁掉。已查[中英文设置索引和窗口预设](./acceptance/desktop.md#可访问性矩阵ux-14)，定位、移焦和返回均不改尺寸。                                                                                                                                                       |
| P0     | 设置 → 终端排版与自动保存                          | [#1675](https://github.com/YanChao001/serial-workbench/pull/1675) 粘贴混合字符会静默改写字号，非法字体列表可保存却无法预览。已验[输入、失焦、复原与步进](./acceptance/display.md#终端字体与-hex-对齐disp-16term-14)，无效草稿不写入。                                                                                                                     |
| P1     | 设置 → 外观 → 插件主题                             | [#1676](https://github.com/YanChao001/serial-workbench/pull/1676) 按住回车移动选项会误保存，刷新替换控件会失焦，窄窗截断回退说明。已验[中英长名称与恢复](./acceptance/desktop.md#签名主题)。[#1889](https://github.com/YanChao001/serial-workbench/pull/1889) 同名来源可辨，撤回不误选。                                                                  |
| P1     | 设置 → 主题色与配色导入                            | [#1677](https://github.com/YanChao001/serial-workbench/pull/1677) 深色下 12 个预设仍用浅色样本，文件名只露出后缀。已核对[13 组深浅色、跟随系统、原色和实际颜色](./acceptance/desktop.md#配色导入与导出ux-03)，替换预览不改插件选择。                                                                                                                      |
| P0     | 设置 → 图库同名壁纸与连续移除                      | [#1678](https://github.com/YanChao001/serial-workbench/pull/1678) 同名目标和带编号的文件在窄卡片中难以区分。已验[识别、取消与按住回车移除](./acceptance/desktop.md#配色导入与导出ux-03)，刷新后保留正确资源和背景。                                                                                                                                       |
| P0     | 工作台 → 保存布局时再次调宽                        | [#1679](https://github.com/YanChao001/serial-workbench/pull/1679) 原来旧回执会把 216 px 改回 184 px。按工作区保留后一次修改，已验[停靠、焦点、二次保存及重载](./acceptance/desktop.md#菜单与侧栏布局)。[#1801](https://github.com/YanChao001/serial-workbench/pull/1801) 窗口缩放取消旧拖动，左右停靠保留上次确认宽度。                                   |
| P1     | 设置 → 窗口与工作区 → 侧栏宽度                     | [#1680](https://github.com/YanChao001/serial-workbench/pull/1680) 原来拖动 10 步就写入 11 次，Esc 无法还原。改为拖动预览，已验[取消零写入、松手一次与键盘定位](./acceptance/desktop.md#菜单与侧栏布局)。                                                                                                                                                  |
| P1     | 设置 → 壁纸可见度 → 拖动和切页                     | [#1681](https://github.com/YanChao001/serial-workbench/pull/1681) 曾把 20% 到 90% 的 8 个档位逐次写入共享设置。已验[本窗实时预览、Esc 与切页取消、松手单次保存](./acceptance/desktop.md#配色导入与导出ux-03)。                                                                                                                                            |
| P1     | 快速操作 → 菜单栏与侧栏                            | [#1682](https://github.com/YanChao001/serial-workbench/pull/1682) 两项「显示菜单栏」曾分别打开设置和隐藏菜单。已验[定位与直接执行](./acceptance/desktop.md#菜单与侧栏布局)分名、旧搜索词、回焦及零误写。                                                                                                                                                  |
| P1     | 设置 → 登录时启动 → 后台运行帮助                   | [#1682](https://github.com/YanChao001/serial-workbench/pull/1682) Tab 自动滚动曾关闭刚打开的帮助。已验[屏外移入、Esc 与后续滚动](./acceptance/desktop.md#通知与托盘ux-07)。复查登录启动读取失败、重试、缓存返回和托盘不可用，未见新问题。                                                                                                                 |
| P1     | 浏览器 → 窄窗与全屏 → 折叠侧栏                     | [#1683](https://github.com/YanChao001/serial-workbench/pull/1683) 常规窄窗曾显示即时动作，全屏却仍要求加宽。已验[390、720 与 721 px 菜单、快速操作、设置说明和全屏切换](./acceptance/desktop.md#菜单与侧栏布局)。                                                                                                                                         |
| P0     | 系统通知 → 发送测试通知 → 失败后重试               | [#1684](https://github.com/YanChao001/serial-workbench/pull/1684) 两次失败后成功曾保留三条相互矛盾的提示。已验[中英单条反馈](./acceptance/desktop.md#通知与托盘ux-07)、等待授权时切页、规则与阈值监控不重启，实机投递另验。                                                                                                                               |
| P1     | 设置 → 多窗口 → 切页后重试                         | [#1685](https://github.com/YanChao001/serial-workbench/pull/1685) 设置隐藏曾吞掉回执，提示还将各窗口的布局偏好说成共享。已验[中英偏好分流、同时失败、展开和单项重试](./acceptance/desktop.md#可访问性矩阵ux-14)，草稿与焦点保留。                                                                                                                         |
| P1     | 设置与工作台 → 展开通知 → 区分结果                 | [#1686](https://github.com/YanChao001/serial-workbench/pull/1686) 普通消息曾全用中性底。已验[中英深浅主题下的错误、警告、成功与文字对比度](./acceptance/desktop.md#可访问性矩阵ux-14)，覆盖普通消息与自定义通知。                                                                                                                                         |
| P1     | 设置 → 窗口大小 → 失败后重新读取                   | [#1687](https://github.com/YanChao001/serial-workbench/pull/1687) 同一错误曾提示两次，「重试」未说明只读取，适配结果只有读屏能听到。已验[组内外反馈、跨屏适配、禁用说明与启动位置](./acceptance/desktop.md#可访问性矩阵ux-14)，重新读取无额外写入。                                                                                                       |
| P0     | 设置 → 浏览器访问 → 复制配对码与切页               | [#1688](https://github.com/YanChao001/serial-workbench/pull/1688) 等待时连按曾重复写剪贴板，返回设置还会重现旧码。已验[复制互斥、失败重试、停用及跨页清理](./acceptance/lan.md#桌面配对与撤权恢复)，保留访问权限与工作台草稿。                                                                                                                            |
| P0     | 设置 → 局域网共享 → 启停监听与切页                 | [#1689](https://github.com/YanChao001/serial-workbench/pull/1689) 首次读取期间离页再回曾卡在加载，启停时按钮失焦。已验[过期读取、已提交回执、独立按键、失败重试与移焦](./acceptance/lan.md#共享设置与邀请复制)，[#1795](https://github.com/YanChao001/serial-workbench/pull/1795) 启停跨页或回执丢失后重读实际地址，状态未知时只允许重读。                |
| P0     | 设置 → 局域网共享 → 配对、保存与解除               | [#1690](https://github.com/YanChao001/serial-workbench/pull/1690) 核对期间往返设置曾继续提交，已受理的变更却可能丢失反馈。已验[离页中止核对、回执定位、冲突与重试](./acceptance/lan.md#共享设置与邀请复制)，窄窗下结果不遮挡按钮。                                                                                                                        |
| P0     | 设置 → 局域网共享 → 会话权限与录制版本             | [#1691](https://github.com/YanChao001/serial-workbench/pull/1691) 停用再选曾恢复录制许可，核对期间会话重开或版本失效仍会提交旧目标。已验[撤回选择、过期提示、取消与改选](./acceptance/lan.md#固定版本录制共享)，现存的其他授权保持不变。                                                                                                                  |
| P0     | 设置 → 局域网共享 → 客户端接管与恢复操作权         | [#1692](https://github.com/YanChao001/serial-workbench/pull/1692) 切页后旧确认仍有效，未完成的核对可能触发提交，已提交的操作反而丢失回执。已验[离页和换代中止、目标回执、焦点与大字窄窗](./acceptance/lan.md#共享设置与邀请复制)。                                                                                                                        |
| P0     | 工作区菜单 → 局域网连接 → 重试与返回本机           | [#1693](https://github.com/YanChao001/serial-workbench/pull/1693) 断线后仍显示已连接，切换时关闭按钮无效，失败后失焦。已验[中英文窄窗、重选电脑、取消离开、保存草稿与过期切换](./acceptance/lan.md#共享设置与邀请复制)。                                                                                                                                  |
| P0     | 工作区菜单、命令面板、打开回放 → 共享录制          | [#1694](https://github.com/YanChao001/serial-workbench/pull/1694) 重新读取曾丢焦，按住回车移焦后误打开新版本，长列表反向移焦时会看不到名称。已验[完整来源、刷新、版本、打开与回放、断线和晚结果](./acceptance/lan.md#固定版本录制共享)。                                                                                                                  |
| P1     | 工作区、共享录制 → 只读录制标签与详情              | [#1695](https://github.com/YanChao001/serial-workbench/pull/1695) 关闭前一项会改变后续编号，同一录制的不同版本难以分辨，读取失败后仅剩空白。已验[标签与正文对应、键盘切换、版本核对、原目标重试、撤权和草稿](./acceptance/logging.md#只读录制标签与读取恢复)。                                                                                            |
| P1     | 只读录制 → 日志诊断 → 核对样本                     | [#1696](https://github.com/YanChao001/serial-workbench/pull/1696) 等待时曾丢失键盘焦点，超限和样本不符难以区分。已验[输入边界、版本、重读、短窗键盘、关闭重开及撤权](./acceptance/host.md#日志诊断fut-02)。                                                                                                                                               |
| P1     | 工作区菜单 → 故障定位 → 读取共享日志诊断           | [#1697](https://github.com/YanChao001/serial-workbench/pull/1697) 读取时曾丢焦，同事件同作者的建议难以区分。已验[原因摘要、按住回车、样本展开与收起、窗口淘汰和撤权](./acceptance/host.md#日志诊断fut-02)。                                                                                                                                               |
| P1     | 工作区菜单 → 故障定位 → 乱码                       | [#1698](https://github.com/YanChao001/serial-workbench/pull/1698) 自动识别等待或失败时曾丢失当前编码、样本字节数与 HEX 入口。已验[中英窄窗、键盘回原会话、候选应用、撤权、换代与草稿](./acceptance/desktop.md#故障向导diag-02)。                                                                                                                          |
| P0     | 故障定位 → 连接故障、断连 → 错误码、重试与查看绑定 | [#1699](https://github.com/YanChao001/serial-workbench/pull/1699) 退出错误码后按住回车移焦曾再次连接或打开设备绑定。已验[重新按键、撤下失效操作、回焦与零发送](./acceptance/connections.md#连接故障与系统引导conn-08conn-09)。                                                                                                                            |
| P0     | 连接栏 → 停止重连、复核绑定与恢复连接访问          | [#1700](https://github.com/YanChao001/serial-workbench/pull/1700) 按住停止按钮时设备恢复，松手曾关闭新会话。旧菜单还会沿用替换设备。已验[重连状态、操作失效、重新选择与焦点](./acceptance/connections.md#自动重连conn-07)。                                                                                                                               |
| P0     | 工作区 → 连接与脚本 → 同端口换板                   | [#1701](https://github.com/YanChao001/serial-workbench/pull/1701) 松手曾打开替换设备，同编号换板也未取消脚本授权等待。已验[零误连、焦点与参数保留、重选目标](./acceptance/clients.md#工作区打开与恢复sess-02)。                                                                                                                                           |
| P0     | 规则触发 → 武装自动应答、停止后重新启动            | [#1702](https://github.com/YanChao001/serial-workbench/pull/1702) 限写后松手不再武装，清除旧回执。[#1826](https://github.com/YanChao001/serial-workbench/pull/1826) 选词不武装新规则，仍可停止原任务。已验[鼠标、空格、未提交提示和停止目标](./acceptance/automation.md#规则触发auto-07)。                                                                |
| P0     | 定时发送 → 开始定时发送                            | [#1703](https://github.com/YanChao001/serial-workbench/pull/1703) 写入限制解除后松手会意外启动循环。已验[按压中断、保留周期与发送内容、重新确认](./acceptance/io.md#定时与循环发送io-09)。[#1863](https://github.com/YanChao001/serial-workbench/pull/1863) 选词保留每轮预览，启动和加载草稿需重新按下。                                                  |
| P0     | 日历定时任务 → 启用计划与停止                      | [#1703](https://github.com/YanChao001/serial-workbench/pull/1703) 解除限制后松手会启用计划，全部时隙结算后仍提示等待执行。已验[时间保留、停止终态和焦点](./acceptance/automation.md#日历定时任务auto-08)。[#1863](https://github.com/YanChao001/serial-workbench/pull/1863) 拒绝跨行次数，取消选词保留时隙，松手不启用。                                  |
| P0     | 命令序列 → 运行与凭据确认                          | [#1704](https://github.com/YanChao001/serial-workbench/pull/1704) 临时限写后松手会启动序列或重查，丢失凭据回执后返回再确认还会重复写入。已验[取消、焦点和原请求身份](./acceptance/automation.md#命令序列io-10)。[#1879](https://github.com/YanChao001/serial-workbench/pull/1879) 矮窗查看原序列保留目标和重试警告。                                      |
| P0     | 测试套件 → 运行与报告                              | [#1704](https://github.com/YanChao001/serial-workbench/pull/1704) 恢复写入后松手误跑用例并生成报告，重配后焦点丢失。已验[草稿保留、零派发、上次结果与重新启动](./acceptance/automation.md#测试套件与报告auto-06)。                                                                                                                                        |
| P0     | 多端口广播 → 确认并行发送                          | [#1705](https://github.com/YanChao001/serial-workbench/pull/1705) 一端限写恢复、更改波特率或替换发送字节后，松手会直接发往两端。已验[选择和内容保留、回焦摘要、重新确认逐端写入](./acceptance/io.md#多端口广播io-17)。[#1862](https://github.com/YanChao001/serial-workbench/pull/1862) 选词时锁定目标、保留预览与撤销，不触发广播。                      |
| P0     | 发送式回放 → 确认并发送                            | [#1705](https://github.com/YanChao001/serial-workbench/pull/1705) 写权恢复时旧按压直接发出录制字节。已验[保留可读预览、重查目标与速率、再次确认](./acceptance/replay.md#发送式回放保护log-14)。                                                                                                                                                           |
| P0     | 发送历史 → 预览重发与停止                          | [#1706](https://github.com/YanChao001/serial-workbench/pull/1706) 写权限恢复后松手会重发整批。已验[保留选择和预览、重新确认、会话刷新时仍可停止](./acceptance/io.md#发送历史io-06)。                                                                                                                                                                      |
| P0     | 发送区 → RS-485 手动单发                           | [#1706](https://github.com/YanChao001/serial-workbench/pull/1706) 临时限写结束后旧按压会发出草稿。已验[中断提示、回焦、长按与方向参数](./acceptance/connections.md#rs-485-方向控制line-09)。                                                                                                                                                              |
| P0     | 命令序列 → 关闭工具后查询上次运行                  | [#1707](https://github.com/YanChao001/serial-workbench/pull/1707) 原请求随面板丢失，照原稿重填并确认会重复执行。已验[保留原请求、只读查询、回执错配与明确重试](./acceptance/automation.md#命令序列io-10)。                                                                                                                                                |
| P0     | 定时发送 → 编辑周期帧                              | [#1708](https://github.com/YanChao001/serial-workbench/pull/1708) 定时字节改为 `01 FE` 后松手会启动。已验改稿取消、原周期保留及正常收包不打断按压。[改稿复验](./acceptance/automation.md#按住启动期间改稿)                                                                                                                                                |
| P0     | 日历计划 → 启用前改字节                            | [#1708](https://github.com/YanChao001/serial-workbench/pull/1708) 修改两字节仍会启用计划。已验未提交、回车按新值启用一次和停止。[改稿复验](./acceptance/automation.md#按住启动期间改稿)                                                                                                                                                                   |
| P0     | 命令序列 → 编辑执行定义                            | [#1708](https://github.com/YanChao001/serial-workbench/pull/1708) 按住运行改变量后松手会执行。已验保留编辑焦点和新稿，重新确认才运行。[改稿复验](./acceptance/automation.md#按住启动期间改稿)                                                                                                                                                             |
| P0     | 测试套件 → 调整用例帧                              | [#1708](https://github.com/YanChao001/serial-workbench/pull/1708) 修改收发断言后松手会运行并生成结果。已验无误提交、无新报告及按新定义运行。[改稿复验](./acceptance/automation.md#按住启动期间改稿)                                                                                                                                                       |
| P0     | 自动应答 → 修改响应延时                            | [#1708](https://github.com/YanChao001/serial-workbench/pull/1708) 按住启用改延时会直接进入等待匹配。已验显式启用才采用 251 毫秒。[改稿复验](./acceptance/automation.md#按住启动期间改稿)                                                                                                                                                                  |
| P0     | 发送区 → 凭据发送 → 上次发送回执                   | [#1709](https://github.com/YanChao001/serial-workbench/pull/1709) 首次写入后丢回执，返回再确认生成新请求并写入两次。已验[查询与重试分开、只读复查、录制归属](./acceptance/automation.md#系统密钥槽的录制和重绑)。                                                                                                                                         |
| P1     | 命令库 → 按名称或备注筛选 → 跨页编辑               | [#1710](https://github.com/YanChao001/serial-workbench/pull/1710) 修改第二页条目后清空筛选并跳回首页，键盘焦点落到组标题。已验[原位保存、改名、双层分页及回焦](./acceptance/io.md#命令库变量与行尾io-05io-07)。[#1798](https://github.com/YanChao001/serial-workbench/pull/1798) 末页保存标记对应行，工具栏不跳动，重开核对模板。                         |
| P0     | 命令库 → 保存或删除遇到其他窗口更新                | [#1711](https://github.com/YanChao001/serial-workbench/pull/1711) 重载只更新目录，旧稿仍允许保存并反复冲突。已验[撤销保留、拒读恢复、取消确认、无改稿重载和零误写](./acceptance/io.md#命令库编辑冲突)。                                                                                                                                                   |
| P1     | 会话标签 → 选视图 → 次窗与双会话对比               | [#1712](https://github.com/YanChao001/serial-workbench/pull/1712) 同前缀的工位尾号被截掉，只有重名编号可见。已验[首尾辨认、选项换行、并排对齐与次窗草稿隔离](./acceptance/clients.md#会话标签sess-04)。                                                                                                                                                   |
| P0     | 规则触发 → 连续字段监测 → 开始监测                 | [#1713](https://github.com/YanChao001/serial-workbench/pull/1713) 按住时更改提醒或重新确认帧首，松手会误启。预检期间关闭面板也会启动。已验[改参、折叠、撤权、只读、焦点与迟到回执](./acceptance/automation.md#独立连续监测viz-14)。                                                                                                                       |
| P0     | 接收区 → 查找字节 → 组字、清屏与恢复               | [#1714](https://github.com/YanChao001/serial-workbench/pull/1714) 选字前或主动恢复后，未执行的查找冻结了接收画面。已验[候选取消、命中保留、编码切换和重新跟随](./acceptance/display.md#查找与过滤的录制一致性disp-12)。                                                                                                                                   |
| P1     | 设备 → 最近连接、已保存与连接预设                  | [#1715](https://github.com/YanChao001/serial-workbench/pull/1715) 历史隐藏旧端口，已保存将改号误报为离线。同编号换板时还能选到旧预设。已验[原端口、身份匹配、位置候选与冲突](./acceptance/connections.md#收藏与最近连接conn-04)。                                                                                                                         |
| P0     | 设备 → 已保存 → 切换绑定、退出和重试               | [#1716](https://github.com/YanChao001/serial-workbench/pull/1716) 切换后仍登记旧选择，取消后的错误会撤销新一轮确认。已验[保存、放弃、取消、按住切换与回执归属](./acceptance/connections.md#设备身份与重绑定conn-03conn-18)。                                                                                                                              |
| P1     | 连接栏 → 设备列表 → 收藏与最近连接                 | [#1717](https://github.com/YanChao001/serial-workbench/pull/1717) 相同线路摘要下，旧焦点可选入后台更新的等待时间。已验[改名、改参、回滚、跳过失效项和重选](./acceptance/connections.md#收藏与最近连接conn-04)。                                                                                                                                           |
| P0     | 双会话对比 → 交换、联动与权限变化                  | [#1718](https://github.com/YanChao001/serial-workbench/pull/1718) 按下后换代，松手会交换新会话。撤权后浏览中的行丢焦。已验[同侧回焦、换代与正常接收](./acceptance/protocols.md#双会话对比disp-17)。[#1803](https://github.com/YanChao001/serial-workbench/pull/1803) 同名来源不随断开改号，快速交换保留实际阅读位置。                                     |
| P0     | 连接栏 → 打开端口与关闭模拟对端                    | [#1719](https://github.com/YanChao001/serial-workbench/pull/1719) 按住打开时设备目录短暂失效，或按住关闭时用 F8 切到另一录制对端，松手都曾作用于恢复后的目标。现在目标或可用性改变就取消原按压。见[目录恢复](./acceptance/connections.md#串口热插拔conn-02)和[对端切换](./acceptance/replay.md#录制交互模拟log-09)。                                      |
| P0     | 双会话对比 → 设备时间轴 → 固定、缺口与本机监听     | [#1720](https://github.com/YanChao001/serial-workbench/pull/1720) 按住期间新增接收记录曾改写固定目标，新缺口可把取消固定变为跳转。现在按下时记住记录键和动作。远端读流重建不打断本机监听，实际换代取消旧按压。见[时间轴交互与回焦](./acceptance/charts.md#多设备时间轴viz-15)。                                                                           |
| P1     | 工作台 → 设备选择器 → 长视图名与未匹配状态         | [#1721](https://github.com/YanChao001/serial-workbench/pull/1721) 长名会挤掉「未匹配」，悬停也看不到状态。现在给状态独立留位，补回已保存的原端口，目录过期时标明过期。已验[中英文窄窗、F4、切换与零写入](./acceptance/connections.md#设备身份与重绑定conn-03conn-18)。                                                                                    |
| P1     | 连接栏与快捷操作 → 按端口查找重连与访问恢复        | [#1722](https://github.com/YanChao001/serial-workbench/pull/1722) 同一设备从 COM5 换到 COM9 后，停止重连曾显示新端口，按端口名也搜不到旧会话。现在停止、查看绑定与恢复访问分别标明并索引实际目标，Enter 只定位。见[换号与确认](./acceptance/connections.md#自动重连conn-07)。                                                                             |
| P1     | 连接栏 → 局域网设备选择                            | [#1723](https://github.com/YanChao001/serial-workbench/pull/1723) 选择长路径后只看见相同前缀，难以辨别端口。收起时保留尾号和来源，窄窗给当前会话单独留行。共用长标签空间紧张时仍保留工位号。见[原端口、目录状态与远端选择](./acceptance/lan.md#双-host)。                                                                                                 |
| P1     | 侧栏 → 键盘折叠与展开                              | [#1724](https://github.com/YanChao001/serial-workbench/pull/1724) 焦点在停靠手柄或调宽分隔条时，快捷折叠会移除当前控件。只在焦点随之丢失时移交给展开按钮，导航与编辑焦点不变。快速换焦时撤下上一条提示。见[左右停靠复验](./acceptance/clients.md#布局恢复sess-08)。                                                                                       |
| P1     | 插件 → 已安装筛选与市场分页                        | [#1725](https://github.com/YanChao001/serial-workbench/pull/1725) [组字与分页](./acceptance/extensions.md#宿主市场目录与归档fut-07)。[#1899](https://github.com/YanChao001/serial-workbench/pull/1899) 方向键定位当前结果，首尾空格保留续页。                                                                                                             |
| P0     | 接收区 → HEX 查找与按方向过滤                      | [#1726](https://github.com/YanChao001/serial-workbench/pull/1726) 改无关编码曾跳回第一处或让跟随中的画面再次冻结。现在只用当前模式和方向相关的编码，HEX 下文本选项禁用且未选中，切回文本恢复偏好。见[切编码与恢复跟随](./acceptance/display.md#查找与过滤的录制一致性disp-12)。                                                                           |
| P1     | ANSI 终端 → 屏幕搜索                               | [#1727](https://github.com/YanChao001/serial-workbench/pull/1727) 预编辑和取消保留当前命中与在途查找。浅色选区曾与底色同为白色，现用[中英截图对照选区与相邻空白](./acceptance/display.md#ansi-历史与搜索term-15term-16)，提交新词才清除旧结果。                                                                                                           |
| P1     | 关于 → 前端依赖许可                                | [#1728](https://github.com/YanChao001/serial-workbench/pull/1728) [组字、清词及三种入口](./acceptance/release.md#许可清单sec-06)。[#1900](https://github.com/YanChao001/serial-workbench/pull/1900) 收起一致摘要，逐页读到末条原文。                                                                                                                      |
| P1     | 设置 → 搜索与定位                                  | [#1729](https://github.com/YanChao001/serial-workbench/pull/1729) 换词曾保留上一次的列表底部，Enter 却跳到屏外首项。现首项可见，取消选词保留原位置，长按 Esc 不清新词。[中英文窄窗](./acceptance/desktop.md#可访问性矩阵ux-14)。                                                                                                                          |
| P1     | F1 → 快捷键速查筛选                                | [#1729](https://github.com/YanChao001/serial-workbench/pull/1729) 候选期间保留原命中和播报内容，确认换词从首项展示。另验[短窗改键、取消和回焦](./acceptance/desktop.md#快捷键速查diag-05)。                                                                                                                                                               |
| P1     | 协议分帧 → 协议模板目录                            | [#1730](https://github.com/YanChao001/serial-workbench/pull/1730) 核对角色与选词。[#1840](https://github.com/YanChao001/serial-workbench/pull/1840) 折叠保留筛选，按住回车只跳一次。[#1877](https://github.com/YanChao001/serial-workbench/pull/1877) 矮窗直接打开，返回保留筛选与草稿。                                                                  |
| P1     | 脚本调试 → 变量筛选与切帧                          | [#1731](https://github.com/YanChao001/serial-workbench/pull/1731) 预编辑曾改变匹配计数与精确监视名称。现在只按确认的文字筛选，迟到的调用帧清除旧条件，焦点留在原操作区。[中英、撤权与调试命令复验](./acceptance/automation.md#用户脚本调试auto-03)。                                                                                                      |
| P0     | 实时字段图表 → 启停与报警导出                      | [#1732](https://github.com/YanChao001/serial-workbench/pull/1732) 按住空格停止时遇到来源边界，松手曾重启采样并清空报警。启停切换或启动设置变化后必须重新按下。保留报警导出，标明通道改选对旧图的影响。[边界、改参和快照复验](./acceptance/charts.md#实时字段图表viz-02)。                                                                                 |
| P0     | 脚本调试 → 暂停区消失与停止                        | [#1733](https://github.com/YanChao001/serial-workbench/pull/1733) 变量筛选时失去调试权限，后续按键曾误停脚本。失效时焦点转到状态，Tab 可到停止。主动继续且确认运行后保留原快捷操作。[撤权、迟到快照与恢复复验](./acceptance/automation.md#用户脚本调试auto-03)。                                                                                          |
| P0     | 调试变量 → 长名称预览与精确监视                    | [#1734](https://github.com/YanChao001/serial-workbench/pull/1734) 96 与 97 个代码单元的同前缀变量曾被归到同一个名称下。超长名称保留首尾供筛选和查看，只有完整名称可监视。长名称按宽度独占一行。[断点与宽窄窗复验](./acceptance/automation.md#用户脚本调试auto-03)。                                                                                       |
| P0     | 脚本任务 → 停止与切换                              | [#1735](https://github.com/YanChao001/serial-workbench/pull/1735) 同会话新任务接替时，松手曾取消新任务。按压绑定原任务，等待、已请求和已停止分开显示。[按压与迟到授权](./acceptance/automation.md#用户脚本运行auto-01)。                                                                                                                                  |
| P1     | 活动 → 脚本任务详情                                | [#1735](https://github.com/YanChao001/serial-workbench/pull/1735) 其他客户端或缺失详情曾打开空窗。说明定位限制，保留原任务编号及返回入口，撤权后清除输出。[脚本记录与回焦复验](./acceptance/automation.md#用户脚本运行auto-01)。[#1851](https://github.com/YanChao001/serial-workbench/pull/1851) 结束后按需核对编号，运行中保留停止目标。                |
| P0     | 发送式回放 → 停止发送                              | [#1736](https://github.com/YanChao001/serial-workbench/pull/1736) 按住停止后新任务接替，曾向新任务发出取消。停止只作用于所示任务，标明实际会话与代次，历史定位不再同时要求选择发送目标。[回放复验](./acceptance/replay.md#发送式回放保护log-14)。                                                                                                         |
| P0     | 连接时序 → 停止与历史定位                          | [#1736](https://github.com/YanChao001/serial-workbench/pull/1736) 新时序曾接收旧按压。按任务隔离停止和错误，其他客户端只显示回执。定位后先展示设备、任务和来源，可返回活动。[连接时序复验](./acceptance/connections.md#连接时序编排conn-10)。                                                                                                             |
| P0     | 串口网络桥 → 启停切换与按住授权                    | [#1737](https://github.com/YanChao001/serial-workbench/pull/1737) 外部停止后松手曾重新启动，编辑允许列表也能继承旧按压。启停和写入许可绑定当时的范围，客户端进出不打断停止。[轮询、改稿与授权复验](./acceptance/network.md#串口网络桥net-07)。                                                                                                            |
| P0     | 设备文件 → 路径与提交范围                          | [#1738](https://github.com/YanChao001/serial-workbench/pull/1738) 分行文本曾变成含空格的有效路径。拒绝整段输入并撤销确认，保留源文件。按住列目录或读取时改目标，松手不提交。[目录与新建复验](./acceptance/transfer.md#工作台新建设备文件xfer-06)。[#1846](https://github.com/YanChao001/serial-workbench/pull/1846) 取消选词保留偏移、回执和新建确认。    |
| P0     | 设备文件 → 逐字确认删除                            | [#1738](https://github.com/YanChao001/serial-workbench/pull/1738) 按住删除后改错再改回曾提交。旧按压失效，文件名与回执保留连续空格，路径不符时给出核对提示。[中英文窄宽窗复验](./acceptance/transfer.md#工作台删除设备文件xfer-06)。[#1844](https://github.com/YanChao001/serial-workbench/pull/1844) 候选匹配不能提前删除，撤权清空确认。                |
| P0     | 命令库 → 按住移动切换目标分组                      | [#1739](https://github.com/YanChao001/serial-workbench/pull/1739) 按住「放到组末尾」后切组曾立即移动。按压绑定命令和目标，操作说明关联来源与当前分组。[移动复验](./acceptance/io.md#命令库变量与行尾io-05io-07)。                                                                                                                                         |
| P0     | 命令库 → 保存、取消与删除确认                      | [#1739](https://github.com/YanChao001/serial-workbench/pull/1739) 改稿使旧按压失效，离开删除确认后可按原顺序返回。[#1823](https://github.com/YanChao001/serial-workbench/pull/1823) 选词期间阻止误存和替换，取消选词保留重做记录。[编辑复验](./acceptance/io.md#命令库变量与行尾io-05io-07)。                                                             |
| P1     | 命令库 → 新建和编辑分组、空分组                    | [#1740](https://github.com/YanChao001/serial-workbench/pull/1740) [分组编辑与键盘返回](./acceptance/io.md#命令库变量与行尾io-05io-07)。[#1898](https://github.com/YanChao001/serial-workbench/pull/1898) 空库首屏与导入回焦。                                                                                                                             |
| P0     | 连接参数、工作区 → 波特率预设                      | [#1741](https://github.com/YanChao001/serial-workbench/pull/1741) 长按回车重新展开预设曾将自定义值替换为首项，长按 Esc 会关闭新列表。方向键可连续浏览，确认和收起要求重新按键。[离线、在线与工作区复验](./acceptance/connections.md#无硬件配置与设备回归)。                                                                                               |
| P0     | 连接参数 → 数据位、发送 → 行尾                     | [#1743](https://github.com/YanChao001/serial-workbench/pull/1743) 长按回车移焦不再误改数据位或行尾。[参数、行尾、外观与编码复验](./acceptance/desktop.md#可访问性矩阵ux-14)。[#1793](https://github.com/YanChao001/serial-workbench/pull/1793) 角色列表与字段等宽。[#1849](https://github.com/YanChao001/serial-workbench/pull/1849) 缩窗时浮层直接重排。 |
| P0     | 插件市场 → 管理已安装插件 → 卸载确认               | [#1744](https://github.com/YanChao001/serial-workbench/pull/1744) 长按 Esc 曾在取消卸载后继续关闭已安装详情。共享弹窗和下拉统一忽略重复与组字 Esc，逐层回焦。[三层返回和零插件操作](./acceptance/extensions.md#宿主市场目录与归档fut-07)。                                                                                                                |
| P1     | 插件市场 → 切换版本与管理已安装插件                | [#1745](https://github.com/YanChao001/serial-workbench/pull/1745) 同一归档曾重复显示安装状态和禁用的安装按钮。版本旁只留当前操作，保留升级、降级和冲突依据。[#1813](https://github.com/YanChao001/serial-workbench/pull/1813) [所选版本](./acceptance/extensions.md#宿主市场目录与归档fut-07)在切页和续页后保留，已安装列表可按版本筛选。                 |
| P0     | 插件市场 → 核对发布者、工作区 → 视图图标           | [#1746](https://github.com/YanChao001/serial-workbench/pull/1746) 长按 Esc 曾关闭重开的发布者浮层，输入法取消曾关闭图标编辑。共享浮层只接纳独立的 Esc。[发布者、图标、搜索和配色回归](./acceptance/desktop.md#可访问性矩阵ux-14)。                                                                                                                        |
| P1     | 插件市场 → 核对发布者 → 复制指纹                   | [#1747](https://github.com/YanChao001/serial-workbench/pull/1747) 单击指纹曾连同中英文说明一起选中。说明和原值分开，键盘也能复制。与帮助链接共用复制和失败反馈。[窄窗选区及失败重试](./acceptance/extensions.md#宿主市场目录与归档fut-07)。                                                                                                               |
| P0     | 工作区菜单 → 无线串口、全屏应用菜单                | [#1748](https://github.com/YanChao001/serial-workbench/pull/1748) 一次 Esc 曾退出两层，组字取消也会关菜单。统一过滤重复与组字按键，先回无线父项再回工具栏。对照接收区「复制为」，保留设备、选区和草稿。[中英文菜单回归](./acceptance/connections.md#无硬件配置与设备回归)。                                                                               |
| P1     | 工作区菜单 → 工具分区、回放与关闭视图              | [#1749](https://github.com/YanChao001/serial-workbench/pull/1749) 高窗只显示 286 像素，三项工具缺图标。长菜单按可用高度展开，区分定时、日历、回放与真实发送入口。短窗内滚，复验[首尾定位和会话页签回焦](./acceptance/desktop.md#可访问性矩阵ux-14)。                                                                                                      |
| P0     | 工作区菜单、快速操作、接收区复制、设备选择         | [#1750](https://github.com/YanChao001/serial-workbench/pull/1750) 滚轮或缩放曾把关闭操作交给另一项，设备更新后轻移鼠标可能错选新端口。按压跨行失效，保留从按钮拖选。[双视图、复制和命令](./acceptance/desktop.md#可访问性矩阵ux-14) · [设备替换](./acceptance/connections.md#无硬件配置与设备回归)。                                                      |
| P1     | 插件 → 独立视图停止                                | [#1752](https://github.com/YanChao001/serial-workbench/pull/1752) 主动停止再重载曾出现空窗，中断原因也只能靠错误码区分。现分行显示原因、重开步骤和可选取的代码。已验深浅色、中英、窄窗键盘阅读、未知码及[图表重开](./acceptance/extensions.md#终端参考包验收)。原生窗口另验。                                                                             |
| P1     | 配对端 → 插件视图加载与重开                        | [#1753](https://github.com/YanChao001/serial-workbench/pull/1753) [按中断原因提示恢复](./acceptance/extensions.md#终端参考包验收)。[#1881](https://github.com/YanChao001/serial-workbench/pull/1881) 长标题独立滚动，切换语言保留正文与焦点。                                                                                                             |
| P1     | 插件 → 独立视图首次加载和超时                      | [#1754](https://github.com/YanChao001/serial-workbench/pull/1754) 会话未核对就显示图表及等待样本，容易误判设备状态。现逐步显示打开和核对会话，收到快照再开放控件。已验[会话迟到、提前停止、确认超时与焦点](./acceptance/extensions.md#终端参考包验收)。原生窗口另验。                                                                                     |
| P1     | 插件 → 按住回车切换图表折叠项和终端按钮            | [#1755](https://github.com/YanChao001/serial-workbench/pull/1755) 暂停后移焦会意外展开样本和统计，已修[图表候选](./acceptance/extensions.md#图表参考包后台采样)。终端移到停止按钮保持读取。随包与配对端另验宿主保护。                                                                                                                                     |
| P0     | 发送区 → 回执 → 等待失败、下一笔被拒               | [#1757](https://github.com/YanChao001/serial-workbench/pull/1757) 结果未确认时提醒核对设备，保留操作号。上次方向警告与新提交错误分开，详情不重复播报字节表。见[回执验收](./acceptance/io.md#一键与热键发送io-08)。                                                                                                                                        |
| P1     | 接收区 → 回看历史 → 复制为文本                     | [#1758](https://github.com/YanChao001/serial-workbench/pull/1758) 将复制结果短暂显示在接收记录区，统计行保留回看按钮。核对窄窗、焦点、权限撤回和不追加写入，见[接收区右键操作](./acceptance/display.md#接收区右键操作ux-08)。                                                                                                                             |
| P0     | 命令库 → 保存、导出 → 新建、移动与替换草稿         | [#1759](https://github.com/YanChao001/serial-workbench/pull/1759) 新编辑和选落点时清除上一笔成功提示，取消不恢复旧提示。按住替换或使用空值时改动对应输入，松手不覆盖草稿或清空新值。核对[命令库回执与焦点](./acceptance/io.md#命令库变量与行尾io-05io-07)。                                                                                               |
| P0     | 发送历史 → 批次中断 → 重新预览与重发               | [#1760](https://github.com/YanChao001/serial-workbench/pull/1760) 清空选择、重新预览和新提交未接纳时保留中断回执。重发按钮关联上次操作号，恢复写权限不自动续发。见[发送历史](./acceptance/io.md#发送历史io-06)。                                                                                                                                          |
| P0     | 设备文件 → 终态与回执                              | [#1761](https://github.com/YanChao001/serial-workbench/pull/1761) 终态解锁表单，刷新原回执不重发，撤权恢复后重新确认。[中断与恢复](./acceptance/transfer.md#设备文件工作台xfer-06)。[#1848](https://github.com/YanChao001/serial-workbench/pull/1848) 详情标明主机任务状态和本地时间。                                                                    |
| P0     | 设备文件 → 选源与提交前等待                        | [#1762](https://github.com/YanChao001/serial-workbench/pull/1762) 撤权后选源、文件读取或接收游标仍占住表单。准备时可取消，离开或撤权即停止等待。旧响应不改源、不解锁新请求、不发命令。[窄窗与交错返回](./acceptance/transfer.md#设备文件工作台xfer-06)。                                                                                                  |
| P1     | 独立插件与配对端 → 原生折叠项                      | [#1763](https://github.com/YanChao001/serial-workbench/pull/1763) 随包图表长按回车会连开两项，配对端会立即折回。子帧共用保护，保留首次按键和点击，已核对[焦点、组字、方向键与 Esc](./acceptance/extensions.md#图表参考包后台采样)。                                                                                                                       |
| P0     | 固件 → 地址输入与确认范围                          | [#1764](https://github.com/YanChao001/serial-workbench/pull/1764) 按住确认再改偏移，原先松手会打开新范围的核对框。范围改变即撤销原按压，多行地址不给出可执行范围。已验[串口、USB DFU 与 OpenOCD](./acceptance/firmware.md#烧录二次确认xfer-07)。[#1843](https://github.com/YanChao001/serial-workbench/pull/1843) 选词期间保留原范围并禁用核对。          |
| P1     | 固件 → 停止等待扫描与芯片读取                      | [#1765](https://github.com/YanChao001/serial-workbench/pull/1765) 扫描过程中原先只能等结果或离开当前工具。现在可停止等待，重扫后不受旧应答影响。焦点在停止按钮时，即使查询自行结束也回到扫描入口。[USB 与探针复验](./acceptance/firmware.md#工作台烧录配方发现与确认auto-18xfer-07)。                                                                     |
| P1     | 固件 → 选取文件与重试                              | [#1766](https://github.com/YanChao001/serial-workbench/pull/1766) 切换 USB 设备后曾被旧选择锁住。可停止等待并保留原文件，换设备则清除选取。旧文件与错误不再影响新请求。[换目标与交错返回](./acceptance/firmware.md#工作台烧录配方发现与确认auto-18xfer-07)。                                                                                              |
| P0     | 文件传输 → 协议源文件与保存位置                    | [#1767](https://github.com/YanChao001/serial-workbench/pull/1767) 只读恢复后选取曾被旧请求锁住。支持停止等待，离开或会话变化后丢弃旧选择，重选不被旧结果解锁。[源文件、保存位置与零提交](./acceptance/transfer.md#文件协议独占会话xfer-10)。                                                                                                              |
| P0     | 文件传输 → 原始文件选取与拖放                      | [#1768](https://github.com/YanChao001/serial-workbench/pull/1768) [撤权与重选](./acceptance/transfer.md#文件发送与原始流传输)、[同名替换](./acceptance/transfer.md#文件拖放发送io-18)。[#1904](https://github.com/YanChao001/serial-workbench/pull/1904) 换文件或改参数后旧按压不发送。                                                                   |
| P0     | 录制工具 → 录制来源与替换确认                      | [#1769](https://github.com/YanChao001/serial-workbench/pull/1769) 设备、会话或代次变化及只读恢复后清除旧勾选，保留目录和参数。[#1808](https://github.com/YanChao001/serial-workbench/pull/1808) [长录制名](./acceptance/logging.md#追加与覆盖log-05)保留工位号，双会话下从高级页定位确认框。                                                              |
| P0     | 回放与修复 → 选取来源与输出位置                    | [#1770](https://github.com/YanChao001/serial-workbench/pull/1770) 切页曾锁住录制，导出插件重启后可能带回过期路径。选取可停止等待，恢复副本与录制目标分开命名，切页和插件变化中止过期选择。[中英复验](./acceptance/logging.md#结构化日志log-03)。                                                                                                          |
| P1     | 回放与修复 → 读取校验报告                          | [#1771](https://github.com/YanChao001/serial-workbench/pull/1771) 受损录制也只显示任务已完成。校验按钮旁直列容器、来源和恢复结论，保留异常卷、未结算发送及已校验记录数。[中英文与重试](./acceptance/logging.md#崩溃安全log-12)。                                                                                                                          |
| P0     | 发送式回放 → 选录制和生成预览                      | [#1772](https://github.com/YanChao001/serial-workbench/pull/1772) 选源时没有退出等待的入口，目标只读后仍被旧预览锁住。现在可停止等待，失去目标时解锁并引导重选。旧应答不替换新字节，必须重新确认。[实测](./acceptance/replay.md#发送式回放保护log-14)。                                                                                                   |
| P0     | 模拟录制对端 → 跨标签输入与重读                    | [#1773](https://github.com/YanChao001/serial-workbench/pull/1773) 切回时曾清空未提交的 HEX，并把缺失的响应当成空列表。按视图和会话隔离输入，重新核对进度与回执后才允许继续。[#1861](https://github.com/YanChao001/serial-workbench/pull/1861) 选词不提交、不重读，保留读取失败原因。[双标签与中文窄窗复验](./acceptance/replay.md#录制交互模拟log-09)。   |
| P0     | 打开回放、模拟录制对端 → 选取期间切换工作区        | [#1775](https://github.com/YanChao001/serial-workbench/pull/1775) 切换工作区只拦截了抢焦，旧文件仍触发后台打开。已验[选取失效、停止等待、弹窗回焦和重新选取](./acceptance/replay.md#录制交互模拟log-09)。                                                                                                                                                 |
| P0     | 在线改参 → 授权检查、退出与迟到回执                | [#1776](https://github.com/YanChao001/serial-workbench/pull/1776) 未保存确认出现后仍会提交旧参数。现在离开或改写草稿会撤回检查。已验[停止等待、同名设备切换与已提交值](./acceptance/connections.md#在线配置恢复conn-16)。                                                                                                                                 |
| P0     | 清空队列 → 按住确认键期间同端口重连                | [#1776](https://github.com/YanChao001/serial-workbench/pull/1776) 已验[换代撤销确认、松键零清空与回焦](./acceptance/connections.md#队列观察与清理line-16)。                                                                                                                                                                                               |
| P0     | ANSI 终端 → 粘贴确认期间切换会话                   | [#1777](https://github.com/YanChao001/serial-workbench/pull/1777) 在两个同名端口间切换曾丢失 ANSI 显示。按住发送按钮的空格键，用鼠标或快捷键切走再返回，恢复各自的 ANSI 和换行选项，键盘发送关闭，已展开的粘贴正文和确认均清除。核对[焦点、目标和字节](./acceptance/io.md#大块粘贴与粘贴保护)。                                                           |
| P0     | Modbus 寄存器 → 换站号和同名设备                   | [#1778](https://github.com/YanChao001/serial-workbench/pull/1778) 同名设备替换后仍能核对旧值。写入区与确认框共用目标说明。已验换站号、清除旧值、焦点返回、授权检查失效与已接纳操作归属。                                                                                                                                                                  |
| P0     | Modbus 主站 → 取消广播后改回单站                   | [#1778](https://github.com/YanChao001/serial-workbench/pull/1778) 复验共用确认框。更改 RTU 目标和内容后撤下广播提示，恢复等待应答，核对单站地址、实际字节与匹配回执。                                                                                                                                                                                     |
| P0     | 发送区 → RS-485 手动换向跨会话和设备               | [#1779](https://github.com/YanChao001/serial-workbench/pull/1779) 会话号和代次不变时，旧设备的 RTS 极性、延时与回显折叠会沿用。已验[按住空格跨标签与同名设备替换](./acceptance/connections.md#rs-485-方向控制line-09)，换设备后关闭手动控制，新单发无换向参数。                                                                                           |
| P1     | 侧栏 → 跨页拖动与停靠                              | [#1780](https://github.com/YanChao001/serial-workbench/pull/1780) [跨页停靠](./acceptance/clients.md#工作区打开与恢复sess-02)。[#1793](https://github.com/YanChao001/serial-workbench/pull/1793) 标题栏不能停靠。[#1896](https://github.com/YanChao001/serial-workbench/pull/1896) 窗口尺寸变化取消拖动。                                                 |
| P1     | 调试导航 → 收发、终端和 Modbus 主从站              | [#1781](https://github.com/YanChao001/serial-workbench/pull/1781) 终端藏在显示选项中，主从站与其他协议工具挤在分帧弹窗。新增[独立调试页](./acceptance/clients.md#调试页切换)，核对会话复用、输入保留、键盘授权、未连接及窄窗。                                                                                                                            |
| P0     | 协议分帧、目录与模板 → Modbus 独立页               | [#1782](https://github.com/YanChao001/serial-workbench/pull/1782) 原主站页地址 42 在分帧中另开为 0。改为[定位同一工具](./acceptance/clients.md#调试页切换)，核对保留草稿、停止原读取、离开确认和无隐式收发。                                                                                                                                              |
| P1     | 主从站寄存器表与终端工具栏                         | 已验选址、建表、键盘授权、历史与搜索。[#1866](https://github.com/YanChao001/serial-workbench/pull/1866) 右侧停靠。[大字号跨页对齐](./acceptance/protocols.md#modbus-寄存器与监视proto-10proto-20)。[回显与工具栏](./acceptance/display.md#本地回显与彩色导出term-09term-13)。                                                                             |
| P1     | Modbus 数值格与地址分组                            | [#1785](https://github.com/YanChao001/serial-workbench/pull/1785) 主从站共用单行工具栏和按钮浮层，写入前单独核对，从站支持可视化重新建表。见[同屏读数与重建](./acceptance/protocols.md#modbus-寄存器与监视proto-10proto-20)。[#1867](https://github.com/YanChao001/serial-workbench/pull/1867) 修复长读数跨行与末行编辑越界，已验缩窗选址和复核。         |

### 跨界面复验

[#1756](https://github.com/YanChao001/serial-workbench/pull/1756) 原清单只遍历主前端，漏掉了独立页面和脚本创建的控件。[清单测试](../scripts/ui-inventory.test.mjs)核对 HTML 源码位置、模板、脚本控件、焦点与条件公告，不执行插件代码。沿[图表](../e2e/browser/chart-view.spec.ts)复验样本和统计标题、暂停与动态读数，前台只播报缺口等状态变化，失焦后关闭提醒。[终端](../e2e/browser/plugin-view.spec.ts)复验暂停、停止与选区，[配对端](../e2e/browser/paired-view.spec.ts)复验提示与焦点返回。无头测试核对页面状态和无障碍属性，原生读屏另验。

[#1751](https://github.com/YanChao001/serial-workbench/pull/1751) [清单测试](../scripts/ui-inventory.test.mjs)补查共享事件、对象焦点配置及浏览器监听。沿[按住发送](../e2e/browser/hold-send.spec.ts)、[命令库拖放](../e2e/browser/command-library.spec.ts)、[接收选区](../e2e/browser/receive-context.spec.ts)、[侧栏调宽](../e2e/browser/window-layout-settings.spec.ts)和[壁纸预览](../e2e/browser/wallpaper-visibility.spec.ts)核对按压、取消与提交。复验[中键打开终端链接](../e2e/browser/ansi-interactions.spec.ts)、[全屏菜单](../e2e/browser/immersive-focus.spec.ts)、[取消离页保留草稿](../e2e/browser/connection-notice.spec.ts)及[配对端插件消息与退出](../e2e/browser/plugin-view.spec.ts)。[主题同步](../src/hooks/use-theme-switch.test.tsx)用单测核对，原生跨窗另验。

[#1708](https://github.com/YanChao001/serial-workbench/pull/1708) 复验[五个启动入口](./acceptance/automation.md#按住启动期间改稿)，并覆盖[凭据序列重开](../e2e/browser/credential-send.spec.ts)与[局域网自动化任务撤权](../e2e/browser/lan-access.spec.ts)。297 项单测、144 项无头 Chromium 回归通过。按住按钮改稿和权限恢复均无误提交，普通接收不会打断启动。原生输入法和实体设备另验。

[主线 26fe225e](https://github.com/YanChao001/serial-workbench/commit/26fe225e5eb3cd4e079d7ae87e5adf641502daf2) 在收发、查找、命令库、协议草案与会话视图七批改动合流后，复验 26 个文件的 594 项单测、34 项清单和账本检查、67 项无头 Chromium 用例。覆盖[双视图草稿与热键](../e2e/browser/global-send.spec.ts)、[缩窗与窗口交接](../e2e/browser/session-window.spec.ts)、[模板加载目标](../e2e/browser/command-library.spec.ts)、[协议草案撤销](../e2e/browser/protocol-learning.spec.ts)和[配对重发的撤权与迟到回执](../e2e/browser/lan-access.spec.ts)。与各批回归有重叠。原生输入法、多屏缩放与系统窗口仍需独立环境。

[#1662](https://github.com/YanChao001/serial-workbench/pull/1662) 回扫 15 处 [ToggleGroup](../src/components/ui/toggle-group.tsx) 调用，收发、设置和专业 XY 的外层按键处理不同。抽查[中英收发、插件页签、强制颜色下的设置](../e2e/browser/ui-spacing-final.spec.ts)和[连线切散点](../e2e/browser/plugins.spec.ts)。键盘焦点轮廓内收 3 px，横向移动焦点与切换选中项分别验证。其他工具仍按各自操作验收。

[#1656](https://github.com/YanChao001/serial-workbench/pull/1656) 清单补查了键盘捕获、展开属性、事件监听与嵌套菜单。沿新增位置复验[命令分组拖放与跨页取消](../e2e/browser/command-library.spec.ts)、[仪表拖动移焦](../e2e/browser/workspace-configuration.spec.ts)、[接收区复制与时间戳](../e2e/browser/receive-context.spec.ts)共 6 项，均在无头 Chromium 通过。复验只覆盖这些操作。

[主线 f641a76c](https://github.com/YanChao001/serial-workbench/commit/f641a76cbfed0b5d39f7119d85ff69d71f1ccc74) 对应的前端通过 286 个文件中的 4,653 项单测。无头 Chromium 分组核对[命令库](../e2e/browser/command-library.spec.ts) 32 项，[启动](../e2e/browser/workbench-startup.spec.ts)、[断线](../e2e/browser/host-unavailable.spec.ts)和[通知](../e2e/browser/connection-notice.spec.ts) 32 项。另选 41 项交叉复验，含[按住回车跨控件](../e2e/browser/composer-input.spec.ts)、菜单回焦、首行高亮、工作区动效和插件统计。前一轮 488 项中的四处失败已在这组通过。[连接栏调整后](https://github.com/YanChao001/serial-workbench/pull/1638)再验启动与连接 32 项，交叉复验加入中英文局域网重试，43 项通过。各组有重叠，未在本次候选重跑全部浏览器套件。

[网络桥调整后](https://github.com/YanChao001/serial-workbench/pull/1644)用同一份无头预览复验[两端权限与启停](../e2e/browser/serial-bridge.spec.ts) 4 项，另验[广播](../e2e/browser/broadcast-send.spec.ts)、[发送式回放](../e2e/browser/replay-transmit.spec.ts)、ASCII、Kermit、X/Y/ZMODEM、[传输进度](../e2e/browser/transfer-progress.spec.ts)和[文件回读](../e2e/browser/transfer-readback.spec.ts)共 48 项。受控场景均通过，未接入实物设备。

平台记录按各自候选核对。[Windows 虚拟桌面](https://github.com/YanChao001/serial-workbench/actions/runs/52048719645)保留草稿且没有发送，仍需验证系统通知横幅及点击回到原目标。[Linux 终端](./acceptance/display.md#尺寸上报term-03)补验 PTY。[读屏](./acceptance/desktop.md#可访问性矩阵ux-14)保留 Orca 偶发重读的复查条件。原生输入法、系统剪贴板与文件选择、多屏及跨窗口恢复仍按对应行验收。

## 分区复查队列

这张表用于挑选下一次可验证的操作。[界面位置](#界面位置)给出分区，[操作记录](#界面审查进度)保存结论和 PR。**对照操作**用原表的名称查找相关证据。**检查条件**描述本次还需区分的情况。覆盖一个条件不代表整个分区验收完成。

- 先处理用户实测反馈和 P0 的目标、数据与焦点风险，再查 P1 高频操作和整页布局、P2 专业工具。运行 `node scripts/ui-inventory.mjs --queue`，同级先处理待修、待复验，再按表序检查待审项。条件不具备时写明恢复条件，改为待环境，继续可执行项。
- 按入口和用户任务查原 PR 与测试。只有收到新反馈、相关代码变更影响该路径、复现新问题或找到具体漏测证据时，才注明依据并重开原记录。共享缺陷一次核对所有调用方，差异放入同一批验收。仅更换按键、语言、尺寸或输入值的回归不计为新界面。
- 队列可以为空。没有新差异时结束本轮，不为接续追加待审项。待环境项等条件改变再恢复。汇报时分开列首次覆盖、缺陷修复、回归和待环境。
- 待审只表示需要核对。已确认的问题标为待修，修正后待复验。通过后将实测和证据写回操作记录，更新对照名称并标为已验。新入口无历史记录时暂用「新增／入口与动作」。仅回扫新增入口、变动路径和明确缺口。
- 脚本核对分区、重名操作、重复条件、失效引用和已验项的 PR。不同措辞和动态界面仍需人工判断。每批核对 `--list` 与本批变更，沿路由、命令、菜单、弹层、插件挂载和原生窗口检查实际入口，新发现的差异补入本表。队列仅统计已登记条件，不能用来计算全项目完成率。

<!-- prettier-ignore -->
| 分区 | 优先级 | 对照操作 | 检查条件 | 状态 |
| --- | --- | --- | --- | --- |
| 工作台／回放与证据导出 | P0 | 打开回放、模拟录制对端 → 选取期间切换工作区 | 选取录制期间切换工作区，迟到的文件不得替当前工作区打开对端 | 已验 |
| 工作台／连接配置 | P0 | 在线改参 → 授权检查、退出与迟到回执 | 确认在线改参时切到同名会话，核对取消及迟到结果归属 | 已验 |
| 工作台／会话控制 | P0 | 清空队列 → 按住确认键期间同端口重连 | 清队列确认期间设备换代，关闭浮层后核对目标和零误清 | 已验 |
| 工作台／终端 | P0 | ANSI 终端 → 粘贴确认期间切换会话 | 粘贴确认期间切换会话再返回，核对预览和目标是否仍匹配 | 已验 |
| 工作台／字段与寄存器 | P0 | Modbus 寄存器 → 换站号和同名设备 | 寄存器写入确认期间换站号，核对地址和值的归属 | 已验 |
| 工作台／发送区 | P0 | 发送区 → RS-485 手动换向跨会话和设备 | 连续切换半双工和普通会话，确认按下时的方向控制没有沿用 | 已验 |
| 工作台／Modbus | P0 | 协议分帧、目录与模板 → Modbus 独立页 | 返回同一地址、模型和任务，确认离开并核对只发起一次读取 | 已验 |
| 工作台／Modbus | P0 | Modbus 主站 → 取消广播后改回单站 | 广播地址改回单站时核对写入警告、回执期望和确认内容 | 已验 |
| 工作台／设备文件与烧录 | P0 | 文件传输 → 固件 → 确认烧录 | 烧录确认展开时更换同名镜像，核对摘要和确认失效 | 已验 |
| 设置／局域网共享与远端连接 | P0 | 设置 → 局域网共享 → 启停监听与切页 | 监听切换过程中退出设置再返回，核对端口和实际启停状态 | 已验 |
| 共用行为／权限与来源管理 | P0 | 插件卸载及来源管理 | 来源变化时保持卸载确认打开，核对发布者和操作对象 | 已验 |
| 设置／系统状态、恢复与更新 | P0 | 启动恢复与重启 | 恢复失败重试期间在独立桌面关窗，核对原件、按钮和重启提示 | 待环境 |
| 工作台／命令库与发送历史 | P1 | 命令库 → 按名称或备注筛选 → 跨页编辑 | 筛选命中多页时从末页编辑后返回，核对选中行、工具栏和内容预览 | 已验 |
| 工作台／连接栏与会话标签 | P1 | 连接栏 → 缩窗时辨认当前会话 | 长端口别名与同名标签并存时缩窗，核对目标、速率和断开入口 | 已验 |
| 工作台／设备库 | P1 | 设备库 → 在线、最近、收藏与刷新 | 筛选后刷新时设备排序变化，复核详情、焦点和空列表恢复 | 已验 |
| 工作台／工作区与视图布局 | P1 | 工作台 → 保存布局时再次调宽 | 拖动分隔条时缩到最窄再放大，核对可见区域和保存后的布局 | 已验 |
| 工作台／原始流 | P1 | 原始流查找、筛选与长记录定位 | 切换编码后搜索命中长行末尾，检查高亮、横向定位和复制内容 | 已验 |
| 工作台／会话对比 | P1 | 双会话对比 → 交换、联动与权限变化 | 左右名称相同且一侧断开后交换，检查标识、选区和滚动 | 已验 |
| 工作台／图表与监控 | P1 | 图表与监控 → 工作区图表与仪表板配置 | 多图表长单位及大数值在窄窗下检查图例、坐标和暂停反馈 | 已验 |
| 工作台／发送配置 | P1 | 发送预处理、校验和行尾 | 切换文本和 HEX 后比对校验、行尾、预览与实际字节数 | 已验 |
| 工作台／文件传输 | P1 | 文件传输 → 原始文件选取与拖放 | 拖入同名不同长度文件，核对范围、目标和预计耗时是否一同更新 | 已验 |
| 工作台／脚本编辑与调试 | P1 | 工作台 → 运行脚本 → 编辑器与输出 | 编辑器失焦期间长日志返回，检查选区、光标及滚动位置 | 已验 |
| 工作台／录制 | P1 | 录制工具 → 录制来源与替换确认 | 长录制名与多来源同屏时复核覆盖提示、来源和滚动区域 | 已验 |
| 工作台／回放与证据导出 | P1 | 模拟录制对端 → 提交与重读进度 | 初读失败时明确指出进度读取失败，区分文件写入错误与权限变化 | 已验 |
| 工作台／指标与缺口 | P1 | 运行状态 → 检查缺口 → 原会话 HEX 或指标 | 指标列表刷新时定位跨页缺口，核对会话与跳转后的首条记录 | 已验 |
| 工作台／诊断与自检 | P1 | 虚拟环回与实体端口接线确认 | 切换虚拟环回与未接线设备时，对照测试状态和引导文案 | 已验 |
| 插件／插件列表与详情 | P1 | 插件市场 → 切换版本与管理已安装插件 | 按版本筛选后返回已安装列表，核对选中项、按钮层级和版本说明 | 已验 |
| 插件／插件视图与专业分析 | P1 | 插件视图打开与退出 | 内嵌视图加载时折叠侧栏，核对加载、重试和关闭的可达性 | 已验 |
| 设置／外观、输入与应用偏好 | P1 | 设置搜索与直达 | 设置搜索直达折叠项后换语言，核对焦点、滚动与修改反馈 | 已验 |
| 应用外壳／窗口与命令 | P1 | 侧栏 → 跨页拖动与停靠 | 工作台靠右打开插件，拖回左侧并调宽，再核对设置页键盘换边与返回后的布局 | 已验 |
| 设置／浏览器访问与接管确认 | P0 | 设置中的浏览器配对与撤权 | 一次性码过期后复制与重新配对，检查旧授权提示是否撤回 | 已验 |
| 工作台／活动跟随与接管 | P0 | 工作台 → 活动 → 跟随、定位与人工接管 | 跟随窗口退出时接管请求才返回，核对操作权和可编辑状态 | 已验 |
| 工作台／任务与回执 | P0 | 工作区菜单 → 任务 → 取消与终态 | 筛选运行中任务时一项完成并移出列表，核对取消目标与回焦 | 已验 |
| 工作台／复现实验与共享 | P0 | 工作区 → 文件 → 实验包 → 预览与确认 | 预览差异期间替换实验包，再确认不得导入旧内容 | 已验 |
| 工作台／测试套件与夹具 | P0 | 工作区菜单 → 测试套件 → 运行与停止 | 用例重跑与上次停止结果交错，核对按钮与回执的任务身份 | 已验 |
| 工作台／发送任务与自动化 | P0 | 工作区菜单 → 规则触发 → 示例、预览和已武装任务 | 编辑已武装规则时切换工作区，核对实际执行版本与草案 | 已验 |
| 工作台／Modbus | P1 | Modbus 数值格与地址分组 | 64 个读数、跨组键盘移动、取消保留旧值、重建不启动从站 | 已验 |
| 工作台／Modbus | P1 | 主从站寄存器表与终端工具栏 | 主站选址不写入，从站地址表编辑和翻页，终端工具栏与有效面积 | 已验 |
| 应用外壳／窗口与命令 | P1 | 调试导航 → 收发、终端和 Modbus 主从站 | 同一会话切换工具页，核对草稿、表单、键盘授权和订阅数量 | 已验 |
| 应用外壳／窗口与命令 | P1 | 标题栏、菜单与窄窗导航 | 菜单折叠后切换至英文并放大文字，检查导航和快捷键提示 | 已验 |
| 共用行为／共享契约与可观测行为 | P1 | 收发区与侧栏 → 拖动中进入快速操作 | 拖动期间按 Esc，再用键盘打开菜单，核对指针释放和焦点归还 | 已验 |
| 工作台／分帧与协议定义 | P2 | 协议分帧 → 帧模板 → 拼装、校验并反解 | 长帧校验错误和字节定位并存时，核对窄窗滚动与返回编辑 | 已验 |
| 工作台／协议候选与草案 | P2 | 协议分帧或回放字段图 → 协议学习模式 | 对比两个候选后更换样本，核对来源与未应用草案 | 已验 |
| 工作台／UART 波形与仪器 | P2 | 离线 UART 波形 | 离线波形高倍缩放后切换样本，检查游标与位详情 | 已验 |
| 工作台／发送区 | P0 | 发送草稿和混合输入的选区 | Chromium 组字期间打开混合输入或应用候选字节，核对主草稿保留和零发送 | 已验 |
| 工作台／发送区 | P0 | 发送草稿和混合输入的选区 | 原生输入法选词与草稿选区跨焦点 | 待环境 |
| 工作台／发送区 | P0 | 发送区保存、清空、持续发送、快捷键与组字 | Chromium 候选中点击发送、保存或清空，松手前确认选词，检查焦点与零误写 | 已验 |
| 工作台／发送区 | P0 | 发送区保存、清空、持续发送、快捷键与组字 | 真实组字时按住回车切换保存与清空 | 待环境 |
| 工作台／发送区 | P0 | 主发送草稿、跨工作区保存与退出 | 多窗口共用草稿文件达到容量上限 | 待环境 |
| 工作台／工作区与视图布局 | P0 | 工作区还原与导出 | 系统选择器取消还原或导出 | 待环境 |
| 工作台／工作区与视图布局 | P0 | 工作区目录、切换、保存副本与删除 | 两窗同时写入工作区目录 | 待环境 |
| 工作台／工作区与视图布局 | P0 | 工作区配置导入 | 系统文件选取与跨窗退出交错 | 待环境 |
| 工作台／原始流 | P0 | 回看、冻结和清空接收视图 | 系统输入法下切换冻结和清空 | 待环境 |
| 工作台／发送配置 | P0 | 发送模式与转义转换 | Chromium 组字时点击 HEX 和展开转义，先选词后松手再核对字节 | 已验 |
| 工作台／发送配置 | P0 | 发送模式与转义转换 | 原生选词期间切换文本和 HEX | 待环境 |
| 工作台／命令库与发送历史 | P0 | 命令库 → 保存、取消与删除确认 | 编辑命令正文时按下保存，核对未确认的候选和按压期间确认选词是否改写命令 | 已验 |
| 工作台／协议候选与草案 | P0 | 协议分帧或回放字段图 → 协议学习模式 | 选词期间保存或丢弃草案，核对文件中的字段名、撤销和焦点 | 已验 |
| 工作台／发送任务与自动化 | P0 | 工作区菜单 → 命令序列 → 运行、重新查询和停止 | 编辑序列 JSON 时按住运行或保存，核对候选文字、实际提交字节与文件内容 | 已验 |
| 工作台／发送任务与自动化 | P0 | 规则触发 → 武装自动应答、停止后重新启动 | 编辑应答字节时点武装或保存，核对未确认的值与生效规则 | 已验 |
| 工作台／测试套件与夹具 | P0 | 工作区菜单 → 测试套件 → 运行与停止 | 编辑套件定义时确认或取消选词，核对执行用例与导出文件 | 已验 |
| 工作台／Modbus | P0 | Modbus 从站模拟 → 离线、实时与会话模板 | 高级模型选词期间切换寄存器表、模拟或启动，核对模型与实际生效值 | 已验 |
| 工作台／字段与寄存器 | P0 | Modbus 寄存器表与仪表 → 写入设备 | 写入值为合法数字候选时点击复核，核对选中地址、编码字和实际请求 | 已验 |
| 工作台／Modbus | P0 | Modbus 主站时序 → 写请求与广播 | 输入完整可解析的请求帧候选，核对单站、广播复核与直接读取的提交边界 | 已验 |
| 工作台／Modbus | P1 | Modbus 主站时序 → 读取重试与结果 | 窄窗首屏区分匹配、迟到、超时与旧结果，检查时钟标识和纳秒精度的展示层级 | 已验 |
| 插件／插件视图与专业分析 | P0 | 插件详情 → 打开视图与图表导出 | 编辑起点和样本数时按住打开或导出，核对选词期间的采样范围及实际调用 | 已验 |
| 共用行为／权限与来源管理 | P0 | 插件详情 → HTTP 推送 | 目标地址、起点及重试次数选词期间复核或提交，核对实际推送范围与原有确认 | 已验 |
| 工作台／脚本编辑与调试 | P0 | 工作台 → 运行脚本 → 编辑器与输出 | 源码选词时按住运行或调试，核对复核内容、授权与实际调用 | 已验 |
| 工作台／分帧与协议定义 | P0 | 协议分帧 → 帧模板 → 填入发送草稿 | 字段值和模板选词期间拼装或载入，核对既有结果、目标草稿与串口写入 | 已验 |
| 工作台／终端 | P1 | 主从站寄存器表与终端工具栏 | 独立终端在大字号窄短窗切换搜索与历史，核对浮层边界、工具栏对齐、焦点和键盘隔离 | 已验 |
| 工作台／终端 | P1 | 工作台 → ANSI 工具栏和 Shell 设置 | 开启键盘发送后鼠标、尺寸和回显控件换行，核对常用按钮、状态、发送权限及 Shell 设置的可达性 | 已验 |
| 工作台／终端 | P0 | 工作台 → ANSI 历史与搜索 | 调低回滚上限时选词、取消或关闭浮层，核对已保留行、上限与实际保存次数 | 已验 |
| 工作台／终端 | P0 | 工作台 → ANSI 工具栏和 Shell 设置 | 独立终端回复对端尺寸请求，核对单次发送后的焦点、长按重复与撤权后松手 | 已验 |
| 工作台／分帧与协议定义 | P1 | 分帧与回放 → 字段解析、构造预览、协议字节图 | 编辑数值期间切换原始帧与构造预览，核对字段、字节来源和焦点 | 已验 |
| 工作台／分帧与协议定义 | P1 | 协议分帧 → 协议模板目录 | 目录与下方工具折叠时多层边框占位，复验从目录定位到各工具、键盘展开和草稿保留 | 已验 |
| 工作台／原始流 | P1 | 接收区 → 显示选项 → 文本高亮规则 | 用浏览器受控选词更改表达式和试样，核对实时着色、匹配预览、取消和排序 | 已验 |
| 工作台／发送配置 | P0 | 收发工具 → 字符重映射 | 发送替换内容选词中按下应用或切换方向，核对规则归属、草稿与实际发送字节 | 已验 |
| 工作台／设备文件与烧录 | P0 | 固件 → 地址输入与确认范围 | 选词期间按住核对按钮，复验确认范围与实际调用 | 已验 |
| 工作台／设备文件与烧录 | P0 | 设备文件 → 逐字确认删除 | 选词候选恰好匹配原路径时按下删除，复验确认、撤权与实际调用 | 已验 |
| 工作台／设备文件与烧录 | P1 | 文件传输 → 横向协议标签 | 420 像素宽的固件页滚动至核对按钮后，检查协议和烧录方式是否可见、焦点是否被遮挡 | 已验 |
| 工作台／设备文件与烧录 | P0 | 设备文件 → 路径与提交范围 | 选词或取消时检查目录、读取和新建的路径、偏移、回执与提交次数 | 已验 |
| 工作台／设备文件与烧录 | P1 | 活动记录 → 设备文件 | 核对窄窗下长操作编号、结果层级及定位后重新提交的边界 | 已验 |
| 工作台／设备文件与烧录 | P1 | 设备文件 → 终态与回执 | 设备回执未知时核对主机状态含义、详情时间与跨界面日期格式 | 已验 |
| 工作台／连接配置 | P1 | 连接参数 → 数据位、发送 → 行尾 | TCP 角色列表完整动效下缩窗再放大，逐帧核对宽度、左右边缘和回焦 | 已验 |
| 工作台／脚本编辑与调试 | P1 | 工作台 → 运行脚本 → 编辑器与输出 | 编辑器选词期间插入会话或编解码模板，核对选区、撤销和焦点 | 已验 |
| 工作台／脚本编辑与调试 | P1 | 活动 → 脚本任务详情 | 窄窗查看脚本输出，核对会话、任务编号、详情丢失与恢复时的操作对象 | 已验 |
| 工作台／脚本编辑与调试 | P0 | 工作台 → 运行脚本 → 断点与变量 | 编辑源码选词时定位断点或切换语言，检查未确认文本、选区与断点位置 | 已验 |
| 工作台／分帧与协议定义 | P1 | 协议分帧与回放 → 帧异常 | 编辑序号字段和时限时核对检查目标、旧报告保留及结果定位 | 已验 |
| 工作台／分帧与协议定义 | P2 | 协议字段 → 总线负载 | 按住回车展开总线负载和帧异常，核对单次开合、焦点和原有指标 | 已验 |
| 工作台／图表与监控 | P1 | 图表与监控 → 字段图表与回放区间 | 修改回放帧长与起点，核对取消选词后图表、异常规则和已选字节是否保留 | 已验 |
| 工作台／图表与监控 | P1 | 回放字段图表 → 接收来源与扫描 | 核对回放单来源、多来源同名区分、紧凑扫描区与切换后的分析目标 | 已验 |
| 工作台／会话对比 | P1 | 回放字段曲线 → 会话对比 | 选择会话名和代次相同、主机实例不同的两份录制，核对基准与对照来源、撤权及焦点 | 已验 |
| 工作台／会话对比 | P1 | 回放字段曲线 → 会话对比 | 对齐键或协议定义选词时核对旧报告、输入校验、确认与撤权后草稿 | 已验 |
| 工作台／连接配置 | P0 | 打开失败、切换目标与插件连接参数 | 通用 JSON 选词时按住连接、切换发现模式，核对真实请求、校验和草稿 | 已验 |
| 工作台／回放与证据导出 | P0 | 模拟录制对端 → 跨标签输入与重读 | HEX 候选恰好组成合法请求时，核对按压提交、对端进度与切换标签后的草稿 | 已验 |
| 工作台／发送任务与自动化 | P0 | 多端口广播 → 确认并行发送 | HEX 选词时按住广播或载入草稿，核对预览、已选端口、撤销和实际写入 | 已验 |
| 工作台／发送任务与自动化 | P0 | 定时发送 → 开始定时发送 | HEX 与周期选词时核对预览、加载草稿、启动按压与授权请求 | 已验 |
| 工作台／发送任务与自动化 | P0 | 日历定时任务 → 启用计划与停止 | 字节、时区和日期选词时核对计划预览、时隙和启用请求 | 已验 |
| 工作台／发送任务与自动化 | P0 | 命令序列 → 本次运行参数 → 选择文件、编辑 HEX | 掩码参数选词时核对原绑定、读取文件、确认运行与取消后草稿 | 已验 |
| 工作台／发送区 | P0 | 发送工具栏 → 发送凭据 | 用模拟对端核对名称、超时与掩码输入选词时的创建、保存和复核，检查命令序列引用同一控件 | 已验 |
| 工作台／终端 | P1 | 主从站寄存器表与终端工具栏 | 已连接时将导航停靠右侧，从收发调试切到终端再返回，核对工具栏对齐、统计区、焦点和零误写 | 已验 |
| 工作台／Modbus | P1 | Modbus 数值格与地址分组 | 窗口缩窄时核对高地址、长数值和选中单元格的可见性，检查键盘移动和写入目标是否一致 | 已验 |
| 工作台／Modbus | P0 | Modbus 数值格与地址分组 | 从站数值、起始地址与数量选词期间按住应用或重新建表，核对原模型、取消与确认后的生效范围 | 已验 |
| 工作台／Modbus | P1 | Modbus 数值格与地址分组 | 窄窗读数和轮询前能否核对站号、功能码与地址范围，工具栏保持单行，切换设置后摘要跟随目标 | 已验 |
| 工作台／Modbus | P0 | Modbus 寄存器 → 监视与只读跟随 | 站号与地址选词时按住读取或监视，核对摘要、撤销后的读数和写入草稿及零误发 | 已验 |
| 工作台／终端 | P1 | 工作台 → ANSI 工具栏和 Shell 设置 | 开启键盘发送后在窄窗展开编码下拉框，核对宽度、选项、键盘取消和确认后的焦点及零误发 | 已验 |
| 工作台／设备库 | P1 | 连接栏、设备库、配置、会话控制与标签菜单 | 导航靠右且窗口窄时，核对长名称端口和连接类型列表的边界、键盘移动、取消与选中目标 | 已验 |
| 插件／插件列表与详情 | P0 | 本地插件选取、安装与恢复 | 在安装框选定来源并等待文件时取消，重开后核对来源、迟到结果、焦点与零误安装 | 已验 |
| 工作台／测试套件与夹具 | P0 | 工作区菜单 → 离线录制夹具 → 创建、运行和导出 | 断言失败后取消导出副本，核对失败定位、焦点和导出请求次数 | 已验 |
| 工作台／分帧与协议定义 | P0 | 协议模板 → 示例、跨模式载入和恢复模拟模型 | 编辑 AT 与 NMEA 报文时选词并载入示例，核对替换确认、取消回焦与零发送 | 已验 |
| 工作台／分帧与协议定义 | P0 | 协议模板 → 示例、跨模式载入和恢复模拟模型 | 编辑 DMX512、S.Bus 和 MIDI 的 HEX 样本时选词，核对解析、载入示例与取消后的定位 | 已验 |
| 工作台／分帧与协议定义 | P0 | 协议模板 → 示例、跨模式载入和恢复模拟模型 | 离线 Modbus 报文切换 HEX、JSON 与比对模式，复验着色、选词和跨模式替换 | 已验 |
| 工作台／分帧与协议定义 | P1 | 协议分帧 → 协议模板目录 | 矮窗筛选协议并进入工具，核对重置按钮、目标可见范围与返回筛选位置 | 已验 |
| 工作台／脚本编辑与调试 | P0 | 工作台 → 运行脚本 → 确认、单步与继续 | 矮窗展开脚本源码并核对长会话目标，检查取消、焦点与零误执行 | 已验 |
| 工作台／发送任务与自动化 | P0 | 命令序列 → 运行与凭据确认 | 矮窗查看多项模拟凭据引用与原序列预览，核对目标、返回焦点与零误重试 | 已验 |
| 工作台／发送区 | P0 | 发送工具栏 → 发送凭据 | 矮窗直发使用长模拟引用，在丢回执和限写时核对原目标、查询与重试边界 | 已验 |
| 插件／插件视图与专业分析 | P1 | 配对端 → 插件视图加载与重开 | 窄短窗加载长标题插件，核对正文、语言切换、重试与关闭回焦 | 已验 |
| 应用外壳／窗口与命令 | P0 | 单页渲染失败 → 重试、返回和重载 | 长错误信息下的恢复按钮、焦点和重复回车，核对取消重载后其他未保存草稿 | 已验 |
| 应用外壳／窗口与命令 | P0 | 应用渲染失败 → 查看详情与重载 | 整个应用服务不可用时核对长错误详情、重复回车和明确重新加载 | 已验 |
| 应用外壳／窗口与命令 | P0 | 单页渲染失败 → 重试、返回和重载 | 独立原生窗口存在未保存工作时取消重载，核对各平台提示与草稿 | 待环境 |
| 应用外壳／窗口与命令 | P1 | 快速操作与命令搜索 | 矮窗下有多组结果时切换快捷键速查，核对末项定位、滚动和关闭回焦 | 已验 |
| 设置／外观、输入与应用偏好 | P1 | 设置搜索与直达 | 多结果弹层聚焦末项后缩窗，核对可视范围、Esc 回焦与重新打开 | 已验 |
| 工作台／脚本编辑与调试 | P1 | 工作台 → 运行脚本 → 编辑器与输出 | 窄窗填写最长会话事件序号，核对完整读数、选项、插入与撤销，确保零执行 | 已验 |
| 工作台／分帧与协议定义 | P0 | 协议分帧 → CRC 识别 | 报文和校验字节选词时按住移除样本或识别，核对取消、焦点和样本保留 | 已验 |
| 工作台／分帧与协议定义 | P0 | 工作区菜单或会话指标 → 协议分帧 | 编辑扫描范围时按住采用已收范围或扫描，核对选词、取消、目标与实际请求 | 已验 |
| 工作台／原始流 | P0 | 接收区 → 显示选项 → 接收缓存 | 窄窗下同时裁剪本会话和后台会话，核对下拉提示可读性、键盘定位和取消后记录保留 | 已验 |
| 设置／外观、输入与应用偏好 | P1 | 设置 → 外观 → 插件主题 | 下拉展开时撤回聚焦的同名主题，核对焦点、重新选择和零误保存 | 已验 |
| 工作台／终端 | P1 | 主从站寄存器表与终端工具栏 | 开启本地回显后输入长命令，核对工具栏与屏幕边界、回显收起和统计区底色 | 已验 |
| 工作台／发送任务与自动化 | P0 | 工作区菜单 → 定时发送 → 启动、重新查询和停止 | 任务已接纳后切换同名会话，核对重查、停止和迟到回执的目标归属 | 已验 |
| 工作台／发送任务与自动化 | P0 | 工作区菜单 → 日历定时任务 → 启用、停止、重新查询 | 短窗重查和停止关联同一目标，已知终态时重读报告不重复启用 | 已验 |
| 工作台／发送任务与自动化 | P0 | 工作区菜单 → 命令序列 → 运行、重新查询和停止 | 矮窗下任务进度读取失败时，核对重查和停止的目标、顺序、可见范围及零重复执行 | 已验 |
| 工作台／发送任务与自动化 | P0 | 工作区菜单 → 规则触发 → 示例、预览和已武装任务 | 按住停止期间用键盘切换规则任务，核对松手是否误停新任务及再次明确停止的对象 | 已验 |
| 工作台／发送任务与自动化 | P0 | 工作区菜单 → 定时发送 → 启动、重新查询和停止 | 按住停止时，后台同一会话出现替代任务，区分任务接替与原任务进度更新 | 已验 |
| 工作台／发送任务与自动化 | P0 | 工作区菜单 → 日历定时任务 → 启用、停止、重新查询 | 按住停止时切换后台计划或仅更新时隙进度，核对实际取消对象 | 已验 |
| 工作台／发送任务与自动化 | P0 | 工作区菜单 → 命令序列 → 运行、重新查询和停止 | 按住停止时后台序列接替，核对焦点及更新步数后的停止请求 | 已验 |
| 工作台／Modbus | P1 | 主从站寄存器表与终端工具栏 | 英文大字号下切换主站、从站与终端，核对窄窗工具栏对齐、浮层边界和表格有效面积 | 已验 |
| 应用外壳／窗口与命令 | P1 | 侧栏 → 跨页拖动与停靠 | 拖动侧栏标题期间改变窗口宽度，核对两侧预览、实际落点和松手后的停靠边 | 已验 |
| 工作台／连接栏与会话标签 | P0 | 会话标签 → 拖出窗口 | 标签拖出后缩窗，核对旧拖动不切走另一窗口的设置页，新拖动只定位一次 | 已验 |
| 工作台／工作区与视图布局 | P1 | 仪表格 → 位置与选择 | 拖动时缩窗，核对预览撤销、原位置、保存状态和重新拖放 | 已验 |
| 工作台／命令库与发送历史 | P0 | 命令库 → 跨页、跨组移动和分组编辑 | 按住命令条目跨组拖放时改变筛选或窗口宽度，核对来源、落点、草稿与写入 | 已验 |
| 工作台／命令库与发送历史 | P1 | 命令库 → 新建和编辑分组、空分组 | 首次打开尚无分组的命令库，核对首屏有效操作、新建与取消回焦、导入和误写 | 已验 |
| 插件／插件列表与详情 | P1 | 插件 → 已安装筛选与市场分页 | 筛选后用方向键从搜索框进入结果，核对组字、无结果、切换页签和详情返回焦点 | 已验 |
| 设置／系统状态、恢复与更新 | P1 | 关于 → 前端依赖许可 | 通过键盘加载下一页，核对新增条目的可见性、展开原文与末页焦点 | 已验 |
| 工作台／协议候选与草案 | P1 | 协议分帧或回放字段图 → 协议学习模式 | 窄窗对比不同长度的样本，核对切换候选、定位原始字节和返回时的焦点与草案 | 已验 |
| 工作台／协议候选与草案 | P1 | 协议分帧或回放字段图 → 协议学习模式 | 重复添加同一回放区间或更改帧长，核对勾选、结果、草案与满额时的可用操作 | 已验 |
| 工作台／脚本编辑与调试 | P0 | 工作台 → 运行脚本 → 确认、单步与继续 | 按住单步或继续时更换暂停快照，检查松开后是否误操作新暂停点及重新按下的目标 | 已验 |
| 工作台／文件传输 | P0 | 文件传输 → 原始文件选取与拖放 | 按住发送时替换同名文件或编辑字节范围，核对松开后零误发和再次确认的文件与范围 | 已验 |
| 工作台／文件传输 | P0 | 文件传输 → ASCII | 按住发送时调整行尾、速率或行间隔，核对旧按压失效、重新提交参数及其他文件协议共用按钮 | 已验 |
| 工作台／文件传输 | P1 | 文件传输 → 协议收发准备 | 在已有传输时重开面板，核对任务来源、方向、进度和取消目标，避免仅显示内部编号 | 已验 |
| 工作台／文件传输 | P1 | 文件传输与任务 → 源文件读取进度 | 直接发送进度折叠后能否认出正在发送的文件、任务来源与实际进度，核对重开和任务接替时的取消说明 | 已验 |
| 工作台／文件传输 | P0 | 启动恢复、未保存确认、通知、关闭与重启 | 修改文件传输或录制选项后离开，核对名称、保存可用性、取消保留和放弃范围 | 已验 |
| 插件／插件视图与专业分析 | P0 | 插件详情 → 打开视图与图表导出 | 按住停止等待期间采样完成，核对松手是否重复打开视图或导出，重试时保持原会话和采样范围 | 已验 |
| 共用行为／权限与来源管理 | P0 | 插件详情 → HTTP 推送 | 按住发送批次时撤销勾选再确认，检查松手是否推送，以及原回执与再次主动提交的目标 | 已验 |
| 共用行为／权限与来源管理 | P0 | 插件 → HTTP 推送输入 | 导出授权或撤销参数前能否核对完整地址，按住导出时换地址或关闭详情，检查生成文件的目标 | 已验 |
| 工作台／连接配置 | P0 | 连接栏 → UDP 连接 | 专用连接表单与通用插件参数变更时，旧按压不提交，保留编辑焦点和显式重试 | 已验 |
| 工作台／分帧与协议定义 | P1 | 协议字段 → 总线负载 | 窄窗选择帧率后明细首屏看不到帧率列，核对指标列位置、说明占用和横向滚动 | 已验 |
| 插件／插件列表与详情 | P0 | 本地插件选取、安装与恢复 | 原生选择器取消安装与恢复 | 待环境 |
| 工作台／测试套件与夹具 | P0 | 工作区菜单 → 离线录制夹具 → 创建、运行和导出 | 原生选择器取消夹具导出 | 已验 |
| 工作台／诊断与自检 | P0 | 虚拟环回与实体端口接线确认 | 专用设备接线后核对环回目标 | 待环境 |
| 系统界面／平台原生交互 | P0 | 系统通知 → 发送测试通知 → 失败后重试 | 系统通知实际投递和点击定位 | 待环境 |
| 应用外壳／窗口与命令 | P1 | 快捷键速查与改键 | 平台读屏和输入法核对改键反馈 | 待环境 |
| 系统界面／平台原生交互 | P1 | 托盘与退出确认 | 多屏托盘折叠区和通知点击返回 | 待环境 |
| 应用外壳／窗口与命令 | P1 | 全屏与窗口 | 跨屏退出全屏与还原窗口 | 待环境 |
| 工作台／原始流 | P1 | 接收选区与复制菜单 | 复制多条记录到系统剪贴板 | 待环境 |
| 工作台／原始流 | P1 | 原始流查找、筛选与长记录定位 | 系统输入法候选期定位长记录 | 待环境 |
| 共用行为／权限与来源管理 | P1 | 插件执行信任的权限摘要 | 原生主题下打开参考包窗口 | 待环境 |
| 设置／系统状态、恢复与更新 | P1 | 更新安装与重启 | 独立安装环境中更新及跨窗退出 | 待环境 |
| 插件／插件视图与专业分析 | P1 | 插件视图打开与退出 | 用独立原生插件窗口核对关闭和退出 | 待环境 |
| 工作台／原始流 | P1 | 接收区 HEX → 字节选区复制与导出 | 系统剪贴板和原生保存对照 HEX 选区 | 待环境 |
| 工作台／原始流 | P1 | 接收区 → 显示选项 → 文本高亮规则 | 输入法组字期间编辑高亮规则 | 待环境 |
| 工作台／原始流 | P1 | 接收区 → 接收编码 | 系统选词切换接收编码 | 待环境 |
| 工作台／设备库 | P1 | 设备库 → 在线、最近、收藏与刷新 | 设备实际拔插后核对刷新和重绑 | 待环境 |
| 插件／插件视图与专业分析 | P1 | 插件 → 独立视图停止 | 独立窗口停止后核对会话状态 | 待环境 |
| 插件／插件视图与专业分析 | P1 | 插件 → 独立视图首次加载和超时 | 独立窗口加载超时后关闭与重开 | 待环境 |
| 工作台／回放与证据导出 | P0 | 回放与修复 → 选取来源与输出位置 | 停止文件选择、切页和插件重启 | 已验 |
| 工作台／回放与证据导出 | P1 | 回放与修复 → 读取校验报告 | 受损与可恢复范围、重新校验 | 已验 |
| 工作台／回放与证据导出 | P0 | 发送式回放 → 选录制和生成预览 | 预览期间失去目标及旧请求晚到 | 已验 |
| 工作台／回放与证据导出 | P0 | 模拟录制对端 → 跨标签输入与重读 | 半字节草稿、响应不全和再次重读 | 已验 |

## 交互与反馈

通用的焦点、错误和状态反馈见 [GUI 规范](./gui-design.md#交互状态与可访问性)。本页每行记录该需求特有的入口与反馈位置。实际动作与结果按[专项验收](./acceptance.md)核对。

## 需求落位表

[按编号查需求和验收](./README.md#按需求编号找文档) · [交互与反馈](#交互与反馈)

主位置列在最前，随后是快捷入口、前置配置和结果位置。同一需求有多个用途时分别标明，例如 IO-18 的文件发送和命令正文导入。

### 设备与连接（CONN）

<!-- prettier-ignore -->
| 需求 | 主位置及相关位置 | 预留控件、内容与反馈 |
| --- | --- | --- |
| `CONN-01` 端口枚举与友好名 | 设备库 · 连接栏 | 清单按系统端口名定位。所选设备同时显示系统端口、友好名称、制造商和驱动，元数据按系统实际返回显示。 |
| `CONN-02` 热插拔实时刷新 | 设备库 · 连接栏与会话标签 | 设备列表原地增删，行以稳定身份定位。移除的当前设备在原连接位置显示断开和待重连状态。 |
| `CONN-03` 设备指纹与稳定标识 | 设备库 | 「设备身份」浮层显示 VID/PID、序列号、路径与匹配依据。多个候选时保留差异对照和确认。 |
| `CONN-04` 最近使用与收藏 | 设备库 · 连接栏与会话标签 | 端口选择的最近和收藏分组。设备行保留收藏切换和上次配置摘要，失效时进入重绑定。 |
| `CONN-05` 多端口并行 | 连接栏与会话标签 · 工作区与视图布局 | 连接栏下每个物理会话一个标签，打开到新窗从标签菜单进入。切换只更新当前目标，各标签显示各自连通性。 |
| `CONN-06` 会话配置保存与加载 | 工作区与视图布局 · 复现实验与共享 | 编辑器按连接、视图和命令／脚本引用排组。保存修订与加载预览在底部，冲突和缺依赖紧邻对应项。 |
| `CONN-07` 自动重连 | 工作区连接配置 · 连接栏 | 在「自动重连」浮层设置首次间隔、最大间隔和最大重试次数。连接栏在原位置提供重连状态和停止操作。身份变更时直接查看所绑定的设备。 |
| `CONN-08` 端口占用检测与解释 | 连接栏与会话标签 · 诊断与自检 | 连接失败紧挨连接动作，详情显示占用、访问被拒或驱动问题。仅在有证据时展示占用者，保留排查入口。 |
| `CONN-09` 权限与驱动引导 | 诊断与自检 | 无端口时从「设备 → 在线设备 → 找不到串口？」选择系统、手动检查并刷新列表。打开失败时在连接详情按原目标复查。 |
| `CONN-10` 连接时序编排 | 连接配置 · 发送任务与自动化 | 连接配置负责选用和预览该时序。步骤编辑复用自动化的等待、控制线和就绪字节预览，执行详情逐步标记终态。 |
| `CONN-11` 虚拟串口对 | 设备 → 虚拟串口 | Linux 和 macOS 创建后显示两端路径，可复制、选用和释放。选用后回到连接栏，手动打开。外部驱动适配负责后端、命名和权限。 |
| `CONN-12` 远程串口 | 连接配置 | 设备类型和客户端／监听角色置于连接配置顶部。主机、端口或 URL 按类型展开，协商及实际连接结果靠近字段。 |
| `CONN-13` 无线串口 | 工作区菜单 → 无线串口 | 选 SPP 映射串口、TCP 透传、BLE UART 模拟器或兼容的自建插件。焦点回到设备选择框，点「打开」核对参数。自建插件按包 ID 区分，点「选择 UART 服务」才查询。 |
| `CONN-14` USB 接口直连 | 连接配置 · 设备库 | 设备详情显示 USB 接口类别、绑定驱动及权限，配置后只在适用设备上提供直连选项。 |
| `CONN-15` 统一连接抽象 | 连接栏与会话标签 · 共享契约与可观测行为 | 各通道共用连接和会话位置，类型及已声明能力就近标示。只读文件／回放保留观察入口及不可用原因。 |
| `CONN-16` 运行中改参数 | 连接配置 · 会话控制 | 从当前会话选应用参数，在每个修改字段对照请求和实际读回。部分或未知状态留在原处并说明后续 TX 条件。 |
| `CONN-17` 第三方串口旁路采集 | 连接配置 · 连接栏与会话标签 | 连接配置在支持的后端显示旁路监听方式和影响。监听标签显示来源及读写能力，无可用后端时给出原因。 |
| `CONN-18` 设备重绑定确认 | 设备库 · 已保存 | 一次查看一条绑定，原绑定与所选在线候选并排。保存按钮固定在底部，证据变化须重新选定。保存的绑定在下一次连接时生效。 |
| `CONN-19` 移动端连接生命周期 | 范围外 | 移动端连接生命周期排除，桌面与配对浏览器按各自纳入条目落位。 |

### 线路参数与信号（LINE）

<!-- prettier-ignore -->
| 需求 | 主位置及相关位置 | 预留控件、内容与反馈 |
| --- | --- | --- |
| `LINE-01` 波特率预设 + 自定义 | 连接配置 | 基础参数首行复用可输入的波特率组合框，旁边预设。读回及外部测速在结果区分来源。 |
| `LINE-02` 数据位 5/6/7/8 | 连接配置 | 波特率下的「数据位」下拉列有效位宽，组合无效提示贴字段。 |
| `LINE-03` 校验位 None/Even/Odd/Mark/Space | 连接配置 | 同组「校验」下拉完整列出模式，驱动不支持时保持真实拒绝和上次读回。 |
| `LINE-04` 停止位 1/1.5/2 | 连接配置 | 同组「停止位」下拉随位宽展示组合约束，失败紧邻该行。 |
| `LINE-05` 流控 RTS-CTS / XON-XOFF / DSR-DTR / 无 | 连接配置 · 会话控制 | 参数组的「流控」下拉就近显示占用的控制线。控制线动作区域沿用同一说明。 |
| `LINE-06` DTR/RTS 手动控制 | 会话控制 | 打开串口前，悬停或聚焦打开按钮可见复位提示。DTR 和 RTS 各自成组，窄窗分行。流控或驱动占用说明关联同组按钮。回执逐线对照请求与有效值，突出不符。 |
| `LINE-07` 信号线实时状态面板 | 会话控制 | 按信号分列显示实际状态和相邻采样的变化次数。详情固定打开时的样本。输出设定与读入分开显示，边沿只在有对应能力时展示。 |
| `LINE-08` Break 信号收发 | 会话控制 | Break 行提供时长和发送动作，显示置位、清除和未知终态。收到的 Break 在观测事件中可定位。 |
| `LINE-09` RS-485 方向控制 | 发送工具栏 · 会话控制 | [单次发送](./acceptance/connections.md#rs-485-方向控制line-09)可设 RTS 极性与前后延时，能力失效时阻止发送并保留关闭入口。可单独折叠实时文本与 HEX 中的疑似本机回显。驱动自动换向待接入连接配置。 |
| `LINE-10` 字符重映射 | 发送配置 · 原始流 | 发送配置和接收工具各显示自己的映射规则。两区共用规则编辑及前后样本，接收可回原字节，发送预览最终字节。 |
| `LINE-11` 收发模式独立 | 原始流 · 发送区 | 接收栏和发送栏各有模式选择器。转换时保留各自稿件、字节语义和错误位置。 |
| `LINE-12` 输出节流 | 文件传输 · 发送任务与自动化 | 分片任务的高级组放字符／行／块间隔，靠近待写入字节和预计节流。执行按已确认字节与取消回执显示。 |
| `LINE-13` 自动波特率探测 | 连接配置 | 离线测量放在 UART 波形的波特率字段旁，展示通道、同步帧数和边沿范围，手动应用到解码。在线轮试另在连接配置入口确认。 |
| `LINE-14` 线路错误统计 | 指标与缺口 · 会话控制 | 指标详情的线路区列 driver／仪器来源和各错误计数。无事件能力显示原因，协议 CRC 仍留在协议结果。 |
| `LINE-15` 环回与误码自测 | 诊断与自检 | 环回自检显示 TX/RX 接线和来源、种子、帧数及计划发送量。目标、配置或访问状态改变后重新确认接线。逐帧结果可定位实际发送、比较和误码。 |
| `LINE-16` 排空清空与取消 | 会话控制 · 任务与回执 | 分开显示等待应用队列、观察 OS 队列归零、排空和 RX/TX 清空。停止观察保留末次采样和时间，不影响发送。清空回执记录方向、范围和未知结果。 |
| `LINE-17` 多种超时语义 | 连接配置 · 发送任务与自动化 | 串口读取、发送和连接重试放各自配置组。分帧空闲与协议应答分别归对应工具，字段贴明单位和起算点。 |

### 终端（TERM）

<!-- prettier-ignore -->
| 需求 | 主位置及相关位置 | 预留控件、内容与反馈 |
| --- | --- | --- |
| `TERM-01` VT100/ANSI 基础序列 | 终端 | [独立终端](https://github.com/YanChao001/serial-workbench/pull/1794)工具栏与收发调试对齐，[窄窗](./acceptance/display.md#ansi-基础序列term-01)缩短按键发送标签，历史和搜索靠右。屏幕与统计共用底色，保留原始记录入口。 |
| `TERM-02` 全屏应用兼容 | 终端 | 终端正文支持备用屏幕及滚动区域，状态区保留观察尺寸及事件供回放。全屏应用继续使用同一终端。 |
| `TERM-03` 窗口尺寸协商 | 终端 | 终端工具栏的尺寸详情展示当前行列、对端约定及最近结果，在 PTY 或支持的对端协议中通知尺寸。普通 UART 依设备约定展示能力。 |
| `TERM-04` 键盘映射 | 终端 · 窗口与命令 | 终端聚焦后才启用终端键模式。键位帮助从同一工具栏进入，冲突标明当前命令及焦点范围。 |
| `TERM-05` 多字符编码 | 终端 · 原始流 | 接收显示工具条选当前解码，支持的 UTF-16 端序在选项或详情明示。换选后原字节位置可恢复。 |
| `TERM-06` 增量解码 | 终端 · 共享契约与可观测行为 | 增量状态随接收和回放原处工作。非法或不完整序列在解码详情提示，保留对应字节范围。 |
| `TERM-07` 编码自动识别与乱码修复 | 原始流 · 终端 | 编码菜单中的样本识别提供候选、依据、原样本与当前预览，显式更换解码后留存搜索选择。 |
| `TERM-08` 换行策略 | 终端 · 发送配置 | 终端显示区配置接收换行／折行。发送配置单列追加行尾及最终样本，两区保留各自选择。 |
| `TERM-09` 本地回显 | 终端 | 独立终端在输入设置中开启本地回显，仅对当前会话生效。键入与设备 RX 用方向语义区分。 |
| `TERM-10` 粘贴保护 | 终端 · 任务与回执 | 终端粘贴显示目标、发送总字节、正文回车及其他控制字符提示，焦点落在确认区。正文按需展开。执行分片和停止结果进入任务。 |
| `TERM-11` 鼠标与超链接 | 终端 · 权限与来源管理 | 终端菜单按会话接通鼠标模式，聚焦才发送。实时 HTTP(S) 链接仅由用户主动激活，并按宿主外链策略打开。 |
| `TERM-12` 终端类型上报 | 终端 | Shell 设置成组排列颜色、TERM 和行列，自动尺寸有标识。完整展示发送目标和命令。输入无效时解释原因，禁止按截断或拼合的值插入。插入不带回车。 |
| `TERM-13` 真彩色与 256 色 | 终端 · 外观、输入与应用偏好 | 终端屏幕和主题预览共用 ANSI 色板；原样本和选中位置在换主题时保留。 |
| `TERM-14` 可调字体与连字 | 外观、输入与应用偏好 · 终端 | 设置中的终端字体组用实时片段预览字号、行高与连字。终端本地缩放仍走同一设置。 |
| `TERM-15` 回滚缓冲 | 终端 | 终端历史栏显示上限、保留范围、淘汰和返回最新。降低上限时说明对回滚行和录制的影响。 |
| `TERM-16` 会话内搜索 | 终端 | 屏幕搜索按 Enter 定位，显示当前位置和匹配数。上一个和下一个相邻，Esc 清除高亮并返回入口。原始流可独立搜索。 |

### 发送与编辑（IO）

<!-- prettier-ignore -->
| 需求 | 主位置及相关位置 | 预留控件、内容与反馈 |
| --- | --- | --- |
| `IO-01` 多行编辑器 | 发送区 | 发送底栏的草稿占最大宽度，行号缩进与注释在内部，编辑增高有上限，发送键与草稿顶边对齐。 |
| `IO-02` ASCII/HEX/混合输入 | 发送区 | 模式切换保留草稿，编辑区预览 ASCII／HEX／混合语法的最终字节数和选区。 |
| `IO-03` 转义序列 | 发送区 | 转义写法在编辑区选区帮助中可查，解析异常标草稿字符范围与更正方式。 |
| `IO-04` 输入合法性校验 | 发送区 | 在无效 HEX 或转义的那一段显示即时错误，保留输入，发送入口说明不可提交原因。 |
| `IO-05` 行尾自动追加 | 发送配置 · 命令库与发送历史 | 发送配置的行尾组展示默认值和合成顺序。命令详情显式标覆盖值，最终样本就近刷新。 |
| `IO-06` 发送历史 | 命令库与发送历史 | 按端口、时间或操作编号筛选，可固定记录。按勾选顺序预览字节，确认目标后逐条重发，等待完整写入回执。 |
| `IO-07` 预定义命令库 | 命令库与发送历史 | 命令库左侧分组分页，右侧命令标题、备注、正文和变量。排序、导入结果、导出及保存冲突留在所属组。 |
| `IO-08` 一键与热键发送 | 发送区 · 外观、输入与应用偏好 | 单次与按住动作归发送区。全局热键在快捷键配置注册／解决冲突，真实结果回当前草稿及任务。 |
| `IO-09` 定时与循环发送 | 发送任务与自动化 | 定时发送页依序为周期、次数、抖动及起止条件，预览和逐轮应答、实际间隔及停止相邻。 |
| `IO-10` 命令序列 / 脚本化发送 | 发送任务与自动化 | 编辑 JSON 定义，预览展开后的步骤和应答分支。宽窗并排，窄窗先编辑后预览。运行前核对目标和权限，运行后查看进度与写入回执。 |
| `IO-11` 文件发送 | 文件传输 · 任务与回执 | 文件传输选择文件、范围、块及间隔，预览后显式发送，已读与已写范围及停止状态在共享回执可查。 |
| `IO-12` 大块粘贴分片 | 终端 · 任务与回执 | 与 TERM-10 同一粘贴预览和分片任务。分片编号、总量及取消后的真实写入范围置于结果详情。 |
| `IO-13` 校验自动追加 | 发送配置 | 发送配置的校验折叠组放算法、端序、计算范围和是否包含帧尾。计算范围和最终帧页都使用从零开始、含起点不含终点的字节偏移。预览区分自动边界和手填值，显示实际范围与追加字节。 |
| `IO-14` 帧模板拼装 | 分帧与协议定义 · 发送区 | 协议分帧的帧模板区呈现头、长、序号、负载、校验和尾，离线往返结果明确后再显式加入发送草稿。 |
| `IO-15` 发送前预处理 | 发送配置 | 预处理页按执行顺序列启用步骤、参数和所属扩展，显示每步输入／输出及错误。专业扩展可用时进入同组。 |
| `IO-16` 响应匹配与重试 | 发送任务与自动化 · 任务与回执 | 等待应答步骤内放匹配范围、超时、次数与幂等开关。逐次记录真实 TX、迟到应答及停止原因。 |
| `IO-17` 多端口广播 | 发送任务与自动化 · 任务与回执 | 按目标和代次选择端口。不可用的选择保留名称和原因，阻止整组发送。载入发送草稿可撤销。预览共用字节，确认后聚焦逐端口结果，分别停止或重查。 |
| `IO-18` 拖拽发送 | 文件传输 · 命令库与发送历史 | 文件发送从「源文件」行进入，确认旁显示目标、范围和 HEX 样本。正文导入从命令编辑进入，先预览替换、应用到草稿、再保存。两处都保留等价的键盘选取入口。 |

### 显示与检索（DISP）

<!-- prettier-ignore -->
| 需求 | 主位置及相关位置 | 预留控件、内容与反馈 |
| --- | --- | --- |
| `DISP-01` 文本 / HEX 双视图 | 原始流 | 接收工具条固定文本／HEX 切换项，可选同源并排。窄屏保留单视图切换和原偏移。 |
| `DISP-02` HEX 格式化 | 原始流 | HEX 视图菜单放大小写、分组、地址栏、ASCII 和每行宽度。格式变化保持同一选区字节。 |
| `DISP-03` 多进制显示 | 原始流 · 字段与寄存器 | 选区数值解释显示位宽、符号、端序及 DEC/HEX/BIN/OCT，结果可回原区间。 |
| `DISP-04` 时间戳 | 原始流 · 指标与缺口 | 在显示选项中切换本地或 UTC 预设与自定义模板。时间列为字节数留位，悬停查看时间提示，右键或 Shift+F10 →「行时间详情」核对源时钟与分辨率。 |
| `DISP-05` 收发方向标记 | 原始流 | 记录每行先给方向与来源再给字节，主题色只是辅助，复制和朗读也能辨识来源。 |
| `DISP-06` ANSI 颜色透传 | 终端 · 原始流 | 切到终端观察控制序列效果，接收工具条可回到原始视图，保留会话位置。 |
| `DISP-07` 自定义高亮规则 | 原始流 | 高亮规则面板统一编辑模式、顺序和样式，并显示匹配试样和预算错误。 |
| `DISP-08` 协议分色 | 字段与寄存器 · 原始流 | 解析结果字段点击定位原接收字节。颜色、边界和可读名称同屏，选择失败保留未解释数据。 |
| `DISP-09` 静默分帧 | 分帧与协议定义 · 原始流 | 显示选项设置后续分包阈值，行时间详情保留原阈值。协议分帧工具可独立扫描已接收范围。 |
| `DISP-10` 自动与暂停滚动 | 原始流 | 滚动时状态行区别追尾和暂停跟随，「返回最新」在正文外的固定位置。 |
| `DISP-11` 视图冻结 | 原始流 | 接收动作条的冻结独立切换，状态行显示仍在接收／录制和原读点是否淘汰。 |
| `DISP-12` 查找与过滤 | 原始流 | 查找和方向过滤同一区域展开，匹配计数、结果跳转及清除紧邻条件，原录制保持可追溯。 |
| `DISP-13` 多格式复制 | 原始流 | 选区上下文菜单提供复制格式，预览明确所选范围及时间戳。复制失败回同一选区。 |
| `DISP-14` 行号与包号 | 原始流 | 记录首列可显示行、事件、包号及跳转，选择其一时详情保留原事件标识。 |
| `DISP-15` 大缓冲渲染 | 原始流 · 指标与缺口 | 超长会话保持接收区独立滚动，容量、淘汰和搜索进度在辅助状态留位，性能按原基准取证。 |
| `DISP-16` 字体缩放 | 外观、输入与应用偏好 · 原始流 | 共享终端字体设置及会话内缩放控制，实时选区、行号和对齐示例在原流阅读区。 |
| `DISP-17` 拆屏对比 | 会话对比 | 两端可交换，位置跟随会话。Tab 跨记录区，方向键选行，Enter 打开详情，Esc 返回。缺少数据或失去权限时在对应侧说明，保留另一侧位置。 |
| `DISP-18` 结构化表格视图 | 字段与寄存器 | 结构化字段表的首列显示名称，值、单位和质量位置一致。写回从所在行进入确认并显示应答。 |
| `DISP-19` 长帧折叠 | 原始流 · 分帧结果 | 长记录原位显示长度、来源和异常。展开后按页预览，收起后保留阅读上下文。 |
| `DISP-20` 选区导出 | 原始流 | 选区菜单用一处导出入口选择文本、HTML 或图像，预览范围、主题、分页及文件结果。 |

### 录制与回放（LOG）

<!-- prettier-ignore -->
| 需求 | 主位置及相关位置 | 预留控件、内容与反馈 |
| --- | --- | --- |
| `LOG-01` 原始字节日志 | 录制 · 任务与回执 | 选择会话与原始录制目标。状态区区分采集／存储／读者缺口，TX 行能展开写入范围和操作回执。 |
| `LOG-02` 文本日志 | 回放与证据导出 | 在录制导出选 TXT、源编码、时间和方向。日志转义无效字节，标明记录号与原字节范围，可在回放中查回。 |
| `LOG-03` 结构化日志 | 回放与证据导出 · 插件列表与详情 | 同一导出面板切换 CSV、JSONL，SQLite 作为可用扩展选项。字段、批量和失败位置在导出结果内查看。 |
| `LOG-04` 自动命名与分卷 | 录制 | 保存对话框建议 UTC 时间、当前串口、波特率和短标识组成的名称。Host 按大小或录制时长自动分卷，回放使用整份录制的连续序号。 |
| `LOG-05` 追加与覆盖策略 | 录制 | 选择写入策略后指定目标。新建选择保存路径，追加和覆盖选择录制目录。覆盖前确认原指纹，格式、来源和配置冲突由 Host 返回。 |
| `LOG-06` 异步写入 | 录制 · 指标与缺口 | 常显录制进度下展开已写入、已刷新、已同步、独立验证的水位与慢盘终态。 |
| `LOG-07` 日志脱敏 | 录制 · 权限与来源管理 | 录制的脱敏页先给规则、命中字段和样本。另存原件单独选择和授权，进度注明当前录制模式。 |
| `LOG-08` 回放 | 回放与证据导出 | 只读回放工具栏放播放、速度、单步、断点和位置。数据区保留缺口和未知 TX 结果。 |
| `LOG-09` 录制-回放联调 | 回放与证据导出 · 测试套件与夹具 | 工作区菜单分别提供「打开回放」和「模拟录制对端」。交互模式显示录制来源、匹配进度、差异位置和相应字节。 |
| `LOG-10` 日志内搜索 | 回放与证据导出 | 回放工具栏的查找位填写内容与方向。索引建立、取消和重建共用进度位置，结果可跳到源偏移。 |
| `LOG-11` 磁盘保护 | 录制 · 指标与缺口 | 在高级页分别校验容量及磁盘预留，显示写入方式与目标。告警和停止、切卷状态从此处追查，旧证据仍可打开。 |
| `LOG-12` 崩溃安全 | 回放与证据导出 · 系统状态、恢复与更新 | 打开受损录制时展示可验证前缀和失败边界。恢复另存对话框预览目标冲突及原件保留。 |
| `LOG-13` 日志来源和时间基准 | 录制 · 回放与证据导出 | 按编号和类型选记录，核对源身份、方向、配置、时钟与缺口。回执分列请求、后端接纳、结果未知和设备确认。 |
| `LOG-14` 发送式回放保护 | 回放与证据导出 · 任务与回执 | 普通回放继续只读，独立的发送预览列目标、方向、调速与最终字节。显式授权提交后回到任务回执。 |

### 协议（PROTO）

<!-- prettier-ignore -->
| 需求 | 主位置及相关位置 | 预留控件、内容与反馈 |
| --- | --- | --- |
| `PROTO-01` 通用分帧器 | 分帧与协议定义 | 分帧规则编辑区列六种模式及组合顺序。样本结果给帧边界、未识别片段及重同步位置。 |
| `PROTO-02` 字段定义 | 分帧与协议定义 · 字段与寄存器 | 按字段顺序编辑类型、位域、字序、比例、枚举、单位等，结果列同一原字节范围和派生值。 |
| `PROTO-03` CRC 识别与验证 | 分帧与协议定义 | CRC 工具输入候选报文和校验样例，结果表列匹配项、参数和需补样本的理由。 |
| `PROTO-04` 协议模板库 | 分帧与协议定义 · 插件列表与详情 | 协议模板列表按协议、版本、角色、所需硬件或扩展筛选。已选模板在本工具预览示例与能力。 |
| `PROTO-05` 声明式协议描述 | 分帧与协议定义 | 自定义定义页有 JSON/YAML 导入、版本与逐字段错误，确认前在结果区预览解析和构造。 |
| `PROTO-06` 脚本编解码 | 脚本编辑与调试 · 分帧与协议定义 | 解析器编辑用脚本入口的运行时与信任组，编解码样本使用协议结果区，运行失败定位到脚本和字节。 |
| `PROTO-07` 双向编解码 | 分帧与协议定义 | 同一定义下可切「解析／构造」，往返结果并列看字段与字节差异，错误指回原字段。 |
| `PROTO-08` 异常检测 | 分帧与协议定义 · 字段与寄存器 | 核对长度、校验、缺帧、重复或序号跳变的实际值与期望值，按字节和事件范围定位原文。记录中断的区间单独标明。 |
| `PROTO-09` 请求-响应时序图 | 分帧与协议定义 · Modbus | 协议事务结果有可复用的时间线，Modbus 主站时序是已有对照。按请求显示配对、超时和迟到应答，保留会话、时间源与统计口径。 |
| `PROTO-10` 寄存器 / 内存视图 | Modbus · 字段与寄存器 | 首批寄存器操作从 Modbus 工具配置数据区、地址、功能码和字序。观测视图定位到对应行，写回在协议工具明确目标、值和设备确认。 |
| `PROTO-11` 会话对比 | 会话对比 · 回放与证据导出 | 从实时或录制对比选两个源，对齐键同组，结果可单看字节、字段或时间差。 |
| `PROTO-12` 学习模式 | 协议候选与草案 | 内置工作台选择样本、回指依据和编辑草案。已授权的市场推断包提供候选，结果显示实际来源。 |
| `PROTO-13` 错误注入 | 测试套件与夹具 · 诊断与自检 | 在测试套件按轮次、步骤选择预期应答，离线变异时禁用实际运行，重连后保留参数。展示原值、输出帧和相对时间。线级注入按仪器能力呈现，另记设备恢复状态。 |
| `PROTO-14` 自动应答 | 发送任务与自动化 · 分帧与协议定义 | 工作区菜单 → 规则触发 → 载入自动应答示例。核对请求与应答字节、帧起点、观察时限和应答延时，匹配后等待实际写入回执。 |
| `PROTO-15` 状态机视图 | 分帧与协议定义 | 协议结果的状态视图显示当前状态和触发事件。选择状态可定位录制，未知和错误仍有名称及原始证据。 |
| `PROTO-16` 单位换算与标定 | 分帧与协议定义 · 字段与寄存器 | 字段定义的标定组设公式或查表来源、单位和版本，结果同时给原值、转换值及无效状态。 |
| `PROTO-17` 主从模拟器 | Modbus | 用 Modbus 主站／从站已有分区，按角色呈现封装、地址、功能码和延时，启停状态及实际应答就近。 |
| `PROTO-18` 多解析器并行 | 分帧与协议定义 · 字段与寄存器 | 同一数据源下的解析器选择区显示各解析器和预算，结果页签分别显示输出、缺口、失败和重试入口。 |
| `PROTO-19` 数值报文编辑器 | 分帧与协议定义 · 发送区 | 数值字段组件按宽度、符号、浮点和端序编辑，预览显示构造字节及往返差异。向草稿转入须明确动作。 |
| `PROTO-20` 工业协议事务参数 | Modbus · 字段与寄存器 | 各角色共享封装、单元号、地址基准、功能码、字序和等待字段，结果显示广播、异常、重试与源时间。 |

### 可视化与分析（VIZ）

<!-- prettier-ignore -->
| 需求 | 主位置及相关位置 | 预留控件、内容与反馈 |
| --- | --- | --- |
| `VIZ-01` 实时折线 | 图表与监控 | 候选视图按设备输出顺序选择单通道或 2–4 通道轮询。暂停后按轮缩放和读数，显示每路序号、电压及源字节范围。 |
| `VIZ-02` 高采样性能 | 图表与监控 · 指标与缺口 | 图表侧列注明当前采样、降采样、显示窗口和可见延迟。基准与资源实测放性能证据。 |
| `VIZ-03` 仪表与状态控件 | 图表与监控 · 工作区与视图布局 | [寄存器仪表](./acceptance/protocols.md#寄存器仪表viz-03)位于协议分帧。表盘、量程条和状态灯呈现读回值，滑块与按钮共用写入草稿和回执。跟随会话时只读。 |
| `VIZ-04` 频谱与直方图 | 插件视图与专业分析 | 专业分析的频谱结果分频谱、瀑布图和分布，顶部保留源范围、采样率、窗和缺样。 |
| `VIZ-05` 统计指标 | 图表与监控 · 插件视图与专业分析 | 基础统计放图表读数侧列。扩展打开高级窗口，明确指标、样本分母和丢点。 |
| `VIZ-06` XY / 散点 / 李萨如 | 图表与监控 · 插件视图与专业分析 | 图表的分析选择里预留 XY、散点及李萨如。不同源的对齐、误差及插值证据并入专业来源详情。 |
| `VIZ-07` 3D 姿态 | 插件视图与专业分析 | 姿态扩展正文居中放姿态图，来源侧列选坐标系、四元数顺序与单位，读数可追源。 |
| `VIZ-08` 地图轨迹 | 插件视图与专业分析 · 回放与证据导出 | 地图扩展用主画布显示轨迹，侧列设置来源、坐标和离线／用户配置的图源，回放共享时间定位。 |
| `VIZ-09` 图像流 | 插件视图与专业分析 | 图像扩展正文按帧边界展现像素内容。源尺寸、编码、丢帧和滤镜在侧栏，导出紧邻帧。 |
| `VIZ-10` 总线负载 | 指标与缺口 · 图表与监控 | 在实时或回放的协议分帧中展开总线负载，切换趋势指标，改变窗口宽度时保留指标和可见范围内的观测时点。左右键逐窗查看，Home / End 跳至首尾。 |
| `VIZ-11` 拖拽式布局 | 工作区与视图布局 | 在视图的实时图表绑定中管理仪表页。点选格位绑定数值或趋势，拖动或按方向键移动，落到已有控件时交换位置。 |
| `VIZ-12` 工程模板共享 | 复现实验与共享 | 在视图设置中绑定图表。配置包预览按视图展开协议原文和通道，并显示版本、依赖、布局与凭据引用。 |
| `VIZ-13` 图表导出 | 图表与监控 · 插件视图与专业分析 | 图表导出显示所选范围、来源及格式，专业 MDF4 走扩展选项。离屏结果在任务同一回执。 |
| `VIZ-14` 阈值报警 | 图表与监控 · 发送任务与自动化 | 阈值由规则配置条件、滞回及动作。图表显示告警点和可读状态，声音、通知和事件引用同一告警。 |
| `VIZ-15` 多设备同屏 | 图表与监控 · 会话对比 | 在实时会话对比中打开「设备时间轴」，点设备名显隐面板。桌面连接远端时，点「本机」设备名可加入已打开的本机会话。点「固定此条」或移动滑块固定接收记录，无匹配时可固定该轨道最新记录。缺口后首条到达后可直接固定，多处缺口循环定位。点「跟随最新」恢复。异钟默认分开。两端可读指标时，点「校准时钟」查看偏移和误差，点「清除校准」恢复。 |
| `VIZ-16` 字节字段图表联动 | 图表与监控 · 字段与寄存器 · 原始流 | 原始行、字段和图表点共用来源定位。实时图表和长录制回放可按帧号跳转，方向键跨页。过滤或降采样后仍可追溯原始字节，缺口单独呈现。 |

### 传输与烧录（XFER）

<!-- prettier-ignore -->
| 需求 | 主位置及相关位置 | 预留控件、内容与反馈 |
| --- | --- | --- |
| `XFER-01` X/Y/ZMODEM | 文件传输 | 文件传输的协议页按实际支持列 X/Y/ZMODEM，发送与接收分别预览；自动接收先选保存策略，续传显示协商位置。 |
| `XFER-02` Kermit / ASCII 传输 | 文件传输 | 协议或模式下拉提供 Kermit 和 ASCII，按所选项显示对端、行尾、速率和取消。 |
| `XFER-03` 原始流传输 | 文件传输 · 任务与回执 | 与文件发送共用裸传表单、样本和操作。结果明确 Host 已送范围及设备独立校验结果。 |
| `XFER-04` 传输进度与速率 | 文件传输 · 任务与回执 | 范围下方分别呈现读取、送出、确认、速率和剩余时间。取消时保留已发生量。 |
| `XFER-05` 传后校验 | 文件传输 | 按来源列本机与设备回读的摘要及结果。重传分别确认设备、名称和范围，重新回读后核对结果。 |
| `XFER-06` 设备文件系统 | 设备文件与烧录 | 目标设备入口内的文件页选择真实固件和目录，显示读写、删除及逐对象回执，路径标其端点。 |
| `XFER-07` 固件烧录集成 | 文件传输 → 固件 · 任务与回执 | 按已启用的签名包选择工具。串口页可[刷新烧录工具](./development.md#刷新串口烧录工具)，确认前核对目标、文件和擦除范围。来源及发布者在插件管理查看，许可随包提供。任务区显示进度、取消和交还回执。 |
| `XFER-08` ISP / Bootloader 流程 | 设备文件与烧录 · 会话控制 | 烧录配方选型号、Bootloader、接线，预览 DTR/RTS 步骤与目标，提供失败恢复入口。 |
| `XFER-09` 批量烧录 | 设备文件与烧录 · 任务与回执 | 设备列表支持选择多个目标和并发上限。逐设备显示交接、进度、失败及汇总。 |
| `XFER-10` 文件协议独占会话 | 文件传输 · 任务与回执 | 协议传输显示独占原因、冲突任务与暂停状态，释放后恢复观察。需重启的其他任务由用户从其入口确认。 |

### 自动化与测试（AUTO）

<!-- prettier-ignore -->
| 需求 | 主位置及相关位置 | 预留控件、内容与反馈 |
| --- | --- | --- |
| `AUTO-01` 脚本引擎 | 脚本编辑与调试 · 插件列表与详情 | 脚本页明确当前运行时和 SDK，扩展向导展示所需按需包和兼容性。运行前检查真实目标及信任。 |
| `AUTO-02` 脚本编辑器 | 脚本编辑与调试 | 宽窗左侧显示片段，窄窗使用插入菜单。未运行时源码占满余高，运行后为日志和返回值留位。保留补全、错误定位与底部操作。 |
| `AUTO-03` 脚本调试 | 脚本编辑与调试 · 任务与回执 | 调试页编辑器显示断点、单步与当前行。调用栈、变量与暂停状态关联到任务，采集继续。 |
| `AUTO-04` 录制生成脚本 | 发送任务与自动化 · 活动跟随与接管 | 从手工发送区进入显式录制，结束后到命令序列预览所捕获动作和引用，编辑并单独运行。 |
| `AUTO-05` 测试用例与断言 | 测试套件与夹具 | 用例页字段放断言、等待、重试规则。每轮结果列证据及部分写入中止原因。 |
| `AUTO-06` 测试套件与报告 | 测试套件与夹具 | 工作区菜单 → 测试套件。核对目标、代次和权限，编辑 JSON 或载入示例。运行后查看逐项状态、原因、操作 ID 和耗时，历史按最新在前排列，导出 XML 或 HTML。 |
| `AUTO-07` 规则触发 | 发送任务与自动化 | 核对目标与权限。宽窗并排编辑和预览，窄窗纵排。预览列出条件、动作和观察时限，字段条件区分原始值与解码值。按操作 ID 切换和停止，保留本地草稿。重开运行任务优先展示任务状态。 |
| `AUTO-08` 定时任务 | 发送任务与自动化 | 日历页按时区、规则、下次运行及错过策略排列，从同一页核对已安排、漏跑、停用和实际执行。 |
| `AUTO-09` 参数化与数据驱动 | 测试套件与夹具 | 在套件 JSON 中配置 CSV 或变量表的列与类型，展开「CSV 输入」按用例替换文件，查看展开轮数和结果来源行。 |
| `AUTO-10` 长稳与压力测试 | 测试套件与夹具 · 指标与缺口 | 长稳用例有循环、已知序列、采样、资源图和报告。已有截图条件和允许范围在用例中明确。 |
| `AUTO-11` 无头模式 | 共享契约与可观测行为 · 任务与回执 | CLI 自有运行入口。GUI 任务面板可依权限查看同源任务的模式、日志和实际结果。 |
| `AUTO-12` API 控制 | 权限与来源管理 · 共享契约与可观测行为 | 外部访问设置依适配器展示启用、身份与范围，业务回执和能力目录保持共用。 |
| `AUTO-13` 插件 SDK | 插件列表与详情 · 共享契约与可观测行为 | 插件详情列四类能力及后台、视图入口。详情和信任确认框可展开权限声明明细，SDK 示例和文档使用现有帮助链接位置。 |
| `AUTO-14` 事件钩子 | 脚本编辑与调试 · 活动跟随与接管 | 会话事件选择起始序号、连接、断开、RX 和 TX，保留错误处理。插入后收起选项并聚焦源码。输出显示原会话代次、缺口和处理结果。 |
| `AUTO-15` 配置即代码 | 复现实验与共享 · 工作区与视图布局 | 版本化文本的导入预览给版本、环境覆盖、字段差异和密钥引用，未来格式或冲突保留原件。 |
| `AUTO-16` 团队共享 | 复现实验与共享 | 共享清单选择配置、脚本及模板，按版本导出／导入并显示依赖与范围，文件留给用户自行共享。 |
| `AUTO-17` 无头运行退出契约 | 共享契约与可观测行为 · 任务与回执 | CLI 输出保持退出码和机器可读契约。GUI 仅在同源任务记录已披露的超时、取消、部分和未知状态。 |
| `AUTO-18` 端口租借与烧录交接 | 设备文件与烧录 · 任务与回执 | 烧录的交接步骤连续显示冻结、结算、关闭、工具运行、重开及核对身份，每阶段可查失败依据。 |
| `AUTO-19` 离线确定性测试夹具 | 测试套件与夹具 · 复现实验与共享 | 工作区菜单 → 离线录制夹具。创建页校验时钟、种子与断言，定位无效字段后再选择封存录制。夹具文件页运行和导出，显示版本、签名与失败定位。 [离线录制夹具验收](./acceptance/replay.md#离线录制夹具auto-19) |

### 网络（NET）

<!-- prettier-ignore -->
| 需求 | 主位置及相关位置 | 预留控件、内容与反馈 |
| --- | --- | --- |
| `NET-01` TCP 客户端 / 服务端 | 连接配置 | TCP 类型表单按客户端或监听角色展示地址和端口，状态详情区分半关闭及实际连接。 |
| `NET-02` UDP 单播 / 广播 / 组播 | 连接配置 · 原始流 | UDP 表单选接口、单播／组播／广播与可用地址。接收区显示报文边界及来源。 |
| `NET-03` WebSocket | 连接配置 | 设备 WebSocket 表单按角色展示 URL、监听地址和帧模式。浏览器访问仍由独立设置位置配置。 |
| `NET-04` MQTT 发布订阅 | 连接配置 · 发送任务与自动化 | MQTT 按设备网络适配配置 broker、主题、QoS、遗嘱和凭据引用，桥接规则区显示来源及防回环反馈。 |
| `NET-05` HTTP / REST 推送 | 发送任务与自动化 · 权限与来源管理 | 插件详情选择会话、地址、起始事件与重试次数，预览事件范围和摘要后逐批确认。回执区分送达、失败和结果未知。原连接可按原地址找回待核对任务，复查不推进游标。外发与授权按[单批推送](./acceptance/lan.md#单批-http-推送net-05)核验。 |
| `NET-06` RFC2217 | 连接配置 · 会话控制 | RFC 2217 表单正确归类，与裸 TCP 分项。会话控制显示实际协商、逐字段拒绝及线状态。 |
| `NET-07` 串口 ↔ 网络桥 | 局域网共享与远端连接 · 连接配置 | 共享设备设置保留多读与写租约。协议桥配置在目标连接／规则，状态能辨识两侧来源和控制权。 |
| `NET-08` TLS 与证书管理 | 连接配置 · 权限与来源管理 | 加密连接高级组选证书引用、指纹和认证方式，权限页管理引用；连接状态呈现拒绝与更换结果。 |
| `NET-09` IPv6 | 连接配置 · 局域网共享与远端连接 | 地址字段支持 IPv6 带 scope，连接状态标实际地址族和重连路径，表单保留用户原输入。 |
| `NET-10` 数据上云 | 发送任务与自动化 · 插件列表与详情 | 规则的专业外发动作选择已安装的数据或网关适配，凭据引用、批量、重试及失败原因在目标组。 |
| `NET-11` 多客户端写入仲裁 | 局域网共享与远端连接 · 活动跟随与接管 · 任务与回执 | 会话共享详情呈现观察者、有效写租约、控制转移及操作者。事务占用和排队结果进入任务详情。 |
| `NET-12` BLE 服务与特征选择 | 连接配置 · 设备库 | BLE 子表单按发现顺序列服务、特征、通知、写入类型与绑定状态，连接失败保留选定设备。 |
| `NET-13` 浏览器逐站点设备授权 | 范围外 | 零安装 Web Serial 及逐站点设备授权延期。现有配对浏览器沿用 Host 访问设置。 |

### 会话与工作区（SESS）

<!-- prettier-ignore -->
| 需求 | 主位置及相关位置 | 预留控件、内容与反馈 |
| --- | --- | --- |
| `SESS-01` 多标签 / 多窗口 | 连接栏与会话标签 · 窗口与命令 | 本机在线会话可拖出窗口，或用右键、Shift+F10 选择「在另一窗口打开」。保留源标签，目标窗口聚焦会话标签。即使内容未改，焦点留在输入框时也会拒绝定位。先移出焦点，收起菜单、列表或弹窗，再重新发起。窗口位置分别记忆，结束会话需单独操作。 |
| `SESS-02` 工作区 | 工作区与视图布局 | 工作区选择器列名称、视图和连接摘要。恢复配置后由用户分别决定连接和脚本启动。 |
| `SESS-03` 会话模板 | 工作区与视图布局 · 复现实验与共享 | 模板入口按用户用途陈列预设、角色、依赖和示例。缺包反馈指向插件详情和重新打开。 |
| `SESS-04` 标签命名与着色 | 工作区与视图布局 · 连接栏与会话标签 | 视图属性区配置名称、颜色、图标及置顶，标签保留可读名称，保存后由 Host 同步。 |
| `SESS-05` 会话克隆 | 工作区与视图布局 · 连接栏与会话标签 | 标签菜单进入克隆配置，确认设备及视图参数。同物理设备提示附着现有会话并保留独立阅读偏好。 |
| `SESS-06` 崩溃恢复 | 系统状态、恢复与更新 · 回放与证据导出 | 恢复页显示上次配置、缓存边界和原件归档，选择恢复结果和原会话定位。任务启动仍显式操作。 |
| `SESS-07` 只读模式 | 连接栏与会话标签 · 权限与来源管理 | 标签和目标栏持久标示当前只读状态，发送、复位及写入就近说明原因。接管入口按能力出现。 |
| `SESS-08` 布局持久化 | 工作区与视图布局 | 在工作区「字段表列设置」调整实时字段与寄存器表列宽、单位和详情显隐。保存与恢复显示版本、冲突和缺插件的替代位，各窗保留自己的焦点和阅读位置。 |
| `SESS-09` 复现实验包 | 复现实验与共享 | 复现实验包预览工程、依赖、固件、录制引用和结果，显示移除密钥／敏感正文及导入缺项。 |

### 界面交互（UX）

<!-- prettier-ignore -->
| 需求 | 主位置及相关位置 | 预留控件、内容与反馈 |
| --- | --- | --- |
| `UX-01` 命令面板 | 窗口与命令 | 命令面板通过共享注册表搜索页面、设置和工具。结果解释当前目标或权限不可用，确认后聚焦真实入口。 |
| `UX-02` 全键盘操作 | 窗口与命令 · 外观、输入与应用偏好 | 从每个容器首个可操作项建立键盘顺序。改键和冲突在快捷键设置，菜单及弹层返回原入口。 |
| `UX-03` 主题 | 外观、输入与应用偏好 | 外观页上方选浅、深或跟随系统，预览共享语义色。导入、导出及对比度错误留在同组。 |
| `UX-04` 高 DPI 与多屏 | 窗口与命令 · 平台原生交互 | 外壳按可用空间恢复窗口与侧栏位置。系统 DPI 与屏幕移除作为验收场景，在实际窗口查位置与可达性。 |
| `UX-05` 可停靠面板 | 工作区与视图布局 | 拖动侧栏标题或用 Enter / 空格换边，方向键调宽。收发区可拖动手柄到四边，或打开手柄菜单停靠、折叠、重置。展开后焦点回到原手柄。 |
| `UX-06` 状态栏仪表 | 指标与缺口 · 连接栏与会话标签 | 状态栏显示速率、字节、帧、错误及连接时长。点开区分 Host、协议和线路来源。 |
| `UX-07` 通知与托盘 | 外观、输入与应用偏好 · 发送任务与自动化 · 平台原生交互 | 设置里统一管理通知、托盘和系统权限。规则命中沿同一事件发送可听和可读反馈，点击可回所属任务。 |
| `UX-08` 右键上下文 | 原始流 · 发送区 | 按 Enter 进入可见记录，上下键逐行移动，Shift+F10 打开菜单。复制、准备发送、书签和分屏固定原事件、目标和预览范围。 |
| `UX-09` 示例工程 | 工作区菜单 → 会话模板 · 复现实验与共享 · 测试套件与夹具 | 示例入口放可运行工程、所需角色、固件或模拟来源。运行前显式选目标，完成后显示记录与结果。 |
| `UX-10` 无障碍 | 共享契约与可观测行为 | 各区域按共同顺序提供可读标签、控制状态、可见焦点及动态宣告。用原操作链路验证屏读和对比度。 |
| `UX-11` 便携模式 | 系统状态、恢复与更新 · 权限与来源管理 | 系统状态的存储组说明当前数据路径及便携目录可写性。迁移时提示凭据重新授权，结果回到同组。 |
| `UX-12` 撤销重做 | 发送区 · 命令库与发送历史 | 发送草稿和命令编辑分别保留撤销与重做，历史作用于当前编辑器，已提交 TX 仍可查回执。 |
| `UX-13` 中英文与本地化 | 外观、输入与应用偏好 · 插件视图与专业分析 | 语言设置在共用偏好，已开窗口与插件更新标签，用户数据名称和会话解码设置维持原归属。 |
| `UX-14` 可访问性验收矩阵 | 共享契约与可观测行为 · 插件视图与专业分析 | 已开插件和工作台套用同一键盘、可读状态、对比度、缩放与多窗矩阵，证据放各功能专项。 |

### 性能与稳定性（PERF）

<!-- prettier-ignore -->
| 需求 | 主位置及相关位置 | 预留控件、内容与反馈 |
| --- | --- | --- |
| `PERF-01` 高波特率不丢包 | 指标与缺口 · 共享契约与可观测行为 | 高速收发由当前会话的实际速率、源序号及缺口显示。独立发生器、逐字节对照和持久化证据归实机。 |
| `PERF-02` IO 与 UI 解耦 | 指标与缺口 · 共享契约与可观测行为 | 状态详情分设备采集、读者与录制水位。慢视图时连接、停止和任务仍可达，控制延迟按基准取证。 |
| `PERF-03` 有界原始数据留存 | 原始流 · 指标与缺口 | 读取游标、过期或淘汰回退进入原流历史控件。拷贝次数和运行时资源证据进入性能报告。 |
| `PERF-04` 背压与流控 | 指标与缺口 · 录制 | 各消费者的预算及实际水位在同一详情下按源列出。慢盘停止与源端流控原因分别显示。 |
| `PERF-05` 大日志写入 | 录制 · 共享契约与可观测行为 | 录制详情显示写入、刷新、同步、验证四项水位以及卷数、空间和停止原因。批次、索引和故障前缀见[写盘验收](./acceptance/logging.md#异步写盘log-06)。 |
| `PERF-06` 百万行渲染 | 原始流 · 共享契约与可观测行为 | 大日志继续在原流区滚动、搜索和保持位置。并发录制和百万行预算使用同一现场验收。 |
| `PERF-07` 内存上限 | 指标与缺口 · 外观、输入与应用偏好 | 适用缓冲项在设置或工具预算组，详情标配置、占用与淘汰。异常超长帧在数据源保留缺口。 |
| `PERF-08` 长稳运行 | 测试套件与夹具 · 指标与缺口 | 长稳任务报告按时间画 RSS、句柄、队列和重连事件。常态工作台复用指标，验收时长由现有矩阵指定。 |
| `PERF-09` USB 拔插恢复 | 连接栏与会话标签 · 设备库 | 插拔恢复沿用当前会话状态与设备匹配详情，待确认身份清楚可见，恢复后回原接收位置。 |
| `PERF-10` 数据缺口可观测性 | 指标与缺口 · 原始流 | 指标详情列队列水位、丢弃、解析丢帧、写盘失败和恢复点。故障排查按读取与来源、RX 与 TX 分列留存缺口，区分未知和零字节。图表与原流区分降采样和源缺失。 |
| `PERF-11` 时间戳精度分级 | 指标与缺口 · UART 波形与仪器 | 时间详情显示主机读块、设备采样、线级时钟、单位、分辨率与延迟来源。偏差估计及未知同步照实展示。 |

### 安全与合规（SEC）

<!-- prettier-ignore -->
| 需求 | 主位置及相关位置 | 预留控件、内容与反馈 |
| --- | --- | --- |
| `SEC-01` 完全离线 | 外观、输入与应用偏好 · 权限与来源管理 | 有外部出口的设置说明地址、权限与启用动作。离线工作使用现有入口，默认网络行为归实际验证。 |
| `SEC-02` 日志脱敏 | 录制 · 权限与来源管理 | 沿用录制脱敏规则，详情标本次数据可见范围。查询、错误及文件引用在失去权限后反馈失效。 |
| `SEC-03` 可信脚本执行 | 插件列表与详情 · 权限与来源管理 | 首次脚本运行或插件启用前显示执行信任、来源与作用域，停止和进程回收在当前任务及插件详情。 |
| `SEC-04` 更新签名 | 系统状态、恢复与更新 · 平台原生交互 | 更新页显示校验、版本组合、在途任务、等待和失败恢复，安装器保留系统向导交互。 |
| `SEC-05` 密钥与证书加密存储 | 权限与来源管理 · 系统状态、恢复与更新 | 凭据组展示名称、引用、可用性与系统重建入口，不回显秘密。换机导入失败关联原引用。 |
| `SEC-06` 许可合规 | 插件列表与详情 · 系统状态、恢复与更新 | 包详情及发行信息的许可区给归属、工具版本和清单链接。许可评审直接检查发行产物证据。 |
| `SEC-07` 按能力授权扩展 | 权限与来源管理 · 插件列表与详情 · 任务与回执 | 来源签名、执行信任和资源授权各有标签及撤销。停用后在受影响任务核对回收结果。 |
| `SEC-08` 不可信终端序列处理 | 终端 · 权限与来源管理 | 所有来源的 OSC 52 均被拦截。设备序列无剪贴板、下载或文件入口。实时 OSC 8 仅允许用户主动打开经宿主策略校验的 HTTP(S) 链接。录制尾部、回放及导入日志使用安全阅读组件，回放中的链接呈现为文本。 |
| `SEC-09` 解析器资源隔离 | 插件列表与详情 · 指标与缺口 · 任务与回执 | 解析进程详情显示帧、输出、队列、资源与进度。中断、回收或重新打开在原解析器的任务处反馈。 |
| `SEC-10` 完整性与认证分离 | 分帧与协议定义 · 权限与来源管理 · 系统状态、恢复与更新 | 字节校验失败回到协议结果，身份拒绝回到连接授权，签名失败回到包或更新来源。各处用明确原因。 |
| `SEC-11` 可审计更新与依赖版本 | 插件列表与详情 · 系统状态、恢复与更新 | 版本、来源、摘要、许可及签名放紧邻组件记录。更新切换、离线及失败恢复使用同一版本证据。 |
| `SEC-12` Agent 默认只读 | 权限与来源管理 · 活动跟随与接管 | Agent 初始以只读范围呈现。按目标分别授权正文与动作，结果区持续反映撤权和引用失效。 |

### 诊断（DIAG）

<!-- prettier-ignore -->
| 需求 | 主位置及相关位置 | 预留控件、内容与反馈 |
| --- | --- | --- |
| `DIAG-01` 内置自检 | 诊断与自检 | 环回自检页按目标、种子、帧数、发送量、可比较样本及结果顺序显示，虚拟和实物有各自标识。 |
| `DIAG-02` 故障向导 | 诊断与自检 | 故障类型选择器提供打不开、乱码、丢数据和断连路径。先显示目标和检查结果，再提供共享诊断。检查缺口时可回原会话查看 HEX 或运行状态，紧接缺口的 RX 仍保留时可暂停并定位。 |
| `DIAG-03` 设备信息面板 | 设备库 · 诊断与自检 | 所选设备详情列系统、驱动、USB 树和固件信息，供电读数只依实际遥测并附来源。 |
| `DIAG-04` 线路质量报告 | 诊断与自检 · 指标与缺口 | 线路报告预览按样本、接线、时间源和统计口径排组，保留错误、重传、抖动及导出。 |
| `DIAG-05` 快捷键速查 | 窗口与命令 · 外观、输入与应用偏好 | 帮助或命令面板打开可搜索的快捷键速查，标当前模式和冲突，修改后返回原条目。 |
| `DIAG-06` 诊断包导出 | 诊断与自检 | 设置与诊断页显示采集时间、版本、系统、偏好修订和日志状态。复制和保存使用同一份报告。原生对话框选择保存位置，成功后提示。帮助菜单单独采集并复制。 |
| `DIAG-07` 固件符号与崩溃解码 | 诊断与自检 | 故障定位可选择记录文件或粘贴文本。ESP 回溯插件使用已提取的地址。两处在本地核对 ELF 摘要，按地址显示函数、偏移与源码位置。 |
| `DIAG-08` 物理 UART 波形解码 | UART 波形与仪器 | 离线入口选择 VCD 或带采样率数字 CSV，时间轴标 RX/TX 起止位、校验、BREAK 及原样本范围。 |

### 扩展能力（FUT）

<!-- prettier-ignore -->
| 需求 | 主位置及相关位置 | 预留控件、内容与反馈 |
| --- | --- | --- |
| `FUT-01` AI 生成解析器 | 协议候选与草案 · 活动跟随与接管 | 外部建议进入协议草案预览，核对样本、定义或脚本和差异，确认后保存，执行授权单独处理。 |
| `FUT-02` AI 日志诊断 | 诊断与自检 · 活动跟随与接管 | 获准日志的分析结果定位到诊断正文的样本引用与验证步骤。每条建议可跳回证据及动作。 |
| `FUT-03` AI 自然语言操作 | 活动跟随与接管 · 任务与回执 | 活动面板显示当前跟随窗口、会话、动作、进度、结果和人工草稿。暂停导航与接管保持各自动作和反馈。 |
| `FUT-04` MCP / Agent 接口 | 共享契约与可观测行为 · 活动跟随与接管 | MCP 工具由外部客户端入口发现。GUI 活动与权限处呈现可披露的目标、取消和拒绝，与外部 schema 验收关联。 |
| `FUT-05` 协议自动逆向 | 协议候选与草案 | 与 PROTO-12 共用样本和候选工具，加上已匹配边界、枚举和校验依据，含人工采纳和返回源字节。 |
| `FUT-06` 协作调试 | 局域网共享与远端连接 · 活动跟随与接管 | LAN 共享会话详情列观察者、写入者和接管，标注附原事件、创建者和同步状态。 |
| `FUT-07` 插件市场 | 插件列表与详情 | 插件页切换到市场后显式搜索，留空可浏览全部。按已载入结果标注重名，详情核对包 ID、版本、发布者和评价来源。升级状态沿安装回执。 |
| `FUT-08` 浏览器工作台 | 浏览器访问与接管确认 · 窗口与命令 | 从本机设置配对后进入同源工作台，显示当前 Host、角色及权限，使用共用收发和跟随布局。 |
| `FUT-09` 与仪器联动 | 离线 UART 波形 | 可先提取当前会话事件，再导入波形，解码后[手动配对校时](./acceptance/analysis.md#离线-uart-波形包diag-08)。仪器触发和自动采集待接入。 |
| `FUT-10` 移动端 | 范围外 | 移动客户端及 OTG 排除，按矩阵记录。 |

### 局域网共享（LAN）

<!-- prettier-ignore -->
| 需求 | 主位置及相关位置 | 预留控件、内容与反馈 |
| --- | --- | --- |
| `LAN-01` 两台电脑间像本地一样使用共享串口 | 局域网共享与远端连接 · 连接栏与会话标签 | B 在设置选共享串口与权限，A 在连接栏选已配对 Host 和设备。工作台继续复用收发等入口并显示源 Host。 |

## 后续接入

入口变化时同步更新对应行，按[界面验收](./gui-design.md#验收与证据)核对路由、命令发现、焦点返回和会话恢复。范围、权限、契约或验收条件变化按[开发规范](./conventions.md#主工作区与单任务)处理。
