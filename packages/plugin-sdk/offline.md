# 离线构建插件

把整个开发目录复制到相同操作系统和 CPU 架构的电脑，保留 `node_modules` 和可执行权限。准备与 `kit.json` 版本一致的 Node.js，在开发目录运行 `node -v` 核对。构建工具已随目录提供，无需安装依赖。

```sh
node scripts/create-sdk-plugin.mjs chart lab.demo.voltage "台架电压"
node scripts/build-sdk-plugin.mjs examples/lab.demo.voltage voltage.zip
```

第一条命令从图表模板创建 `examples/lab.demo.voltage/`。模板可换成 `ble-simulator`（模拟连接）、`framing`（分帧）、`terminal`（终端）、`chart`（图表）或 `theme`（主题）。第二个参数是你的插件 ID，至少两段，用点分隔，段内可用英文字母、数字、下划线和连字符。省略显示名时使用 ID。目录或 ZIP 已存在时不会覆盖。

新项目从 `0.1.0` 开始，清单、后台注册和视图引用已同步使用新 ID。修改项目中的源码与说明，核对权限、依赖和许可，升级已安装的版本时提高 `manifest.json` 中的版本号。也可直接构建原示例，如 `node scripts/build-sdk-plugin.mjs examples/reference-terminal terminal.zip`。

只构建可信源码。工具先检查类型，再把后台编译为 `dist/main.mjs`。终端和图表还会单独检查浏览器代码，将 `view.ts` 编译为 `ui/view.js`，随 `ui/index.html` 和 `ui/view.css` 一起打包。主题资源路径由清单指定。

在「插件」页选择本地来源，安装 ZIP。打开已安装插件的「信任此插件」，展开「核对归档 SHA-256」，将构建工具输出的完整 SHA-256 粘贴到「预期归档 SHA-256」。摘要不符时取消并检查 ZIP。匹配后仍需核对来源和权限，再决定是否信任并启用。

## 试用插件主题

主题模板的颜色写在 `themes/bench-teal.json` 的 `accent` 中，格式如 `#1A6A73`。离线构建只生成 ZIP。Host 只列出签名来源已验证并已启用的主题，手动信任本地包不能代替来源验证。

在「设置」的「外观」中打开「插件主题」。重名时按包内主题名和包 ID 区分，例如 `Harbor · night (lab.bench)` 对应 `lab.bench.night`。停用主题会回到基础主题色，安装不同归档后需重新选择。

## 试用只读终端

```sh
node scripts/create-sdk-plugin.mjs terminal lab.demo.monitor "Lab Monitor"
node scripts/build-sdk-plugin.mjs examples/lab.demo.monitor monitor.zip
```

安装、核对并启用后，打开 Virtual Echo。在「插件」页展开 Lab Monitor，选择对应的「连接」，点「打开插件」。从工作台发送一行文本，终端应显示带 `[TX]` 标记的发送内容和接收回显。

想复制一段正在滚动的文本时，点「暂停显示」。此时仍会读取新数据，点「显示最新」可回到末尾。「停止读取」会保留当前内容，工作台连接仍可收发。需要继续监听时重新打开插件。

## 试用电压图表

在 Virtual Echo 会话逐行发送十进制电压值，例如 `12.50`、`-0.25`、`0.000001`，每行以 LF 或 CRLF 结束。收到回显后，在「插件」页展开已启用的图表包，选中该连接，填写「起始事件序号」和「样本数」，再打开视图。起点选第一行开头所在的事件，不能用字节偏移代替。默认从事件 1 开始取 3 个样本，最多 128 个。样本可跨接收批次。

视图排队或桌面导出等待样本时，可选「停止等待」，关掉详情，回工作台继续收发。后台任务仍可运行。在同一窗口和连接中重开插件详情，选「继续等待」查询原任务。后台完成后不会自动弹出视图或保存框。更换采样范围后提交会启动新任务。

打开图表后，暂停跟随并移动游标，核对电压与原始字节范围。提供桌面导出的包按当前范围重新采样。

## 试用自建分帧器

```sh
node scripts/create-sdk-plugin.mjs framing lab.demo.frames "Lab Frames"
node scripts/build-sdk-plugin.mjs examples/lab.demo.frames frames.zip
```

1. 按上文安装、核对并启用插件。打开 Virtual Echo，行尾选 LF，分别发送 `A` 和 `B`。
2. 打开「协议分帧」，在「分帧解析器」中选择 `lab.demo.frames.scan`。使用已接收范围，选择分隔符并填入 `0A`。扫描后应能找到 `41 0A` 和 `42 0A` 两帧。
3. 切换解析器后，原分隔符保留，重新扫描才会产生新结果。自建动作撤下后须重新选择。

若没有出现选项，检查当前会话的读取权限、后台登记的动作 ID 和清单。自建动作 ID 要以 `.scan` 结尾，并保留模板的输入输出结构、会话目标、执行位置和只读权限。

## 试用自建 BLE 串口

```sh
node scripts/create-sdk-plugin.mjs ble-simulator lab.demo.uart "Lab UART"
node scripts/build-sdk-plugin.mjs examples/lab.demo.uart uart.zip
```

在桌面端安装、核对并启用后，从「工作区菜单 → 无线串口」选择「BLE UART · lab.demo.uart」。确认连接栏显示 `lab.demo.uart.transport` 后点「打开」。默认显示 JSON，点「选择 UART 服务」才会查询 `lab.demo.uart.discover`。选择服务，核对通知特征、写入特征和写入模式，再点「打开」。刷新后需要重选服务。

也可以直接粘贴 `examples/lab.demo.uart/uart-a.json` 或 `uart-b.json` 的完整内容。切回 JSON 输入会保留草稿。修改查询契约后若无线菜单不再列出插件，从设备列表选择 `lab.demo.uart.transport`，用 JSON 连接。两份参数文件仅供开发，不放进 ZIP。

- UART A 使用请求写入。关闭行尾和校验，发送 21 个 ASCII 字符，应原样回显，模拟对端分为 20 和 1 字节两次通知。
- 断开后切换到 UART B 的参数，使用无响应写入。发送 65 个 ASCII 字符，模拟对端分为 64 和 1 字节两次通知。工作台可能合并显示。

模拟对端不访问蓝牙设备。修改 `catalog.ts` 后，按新目录同步参数文件中的版本、服务、特征及写入模式。

## 签名与视图

自建图表不会自动获得原图表包的桌面文件导出权限。主题和配对浏览器中的插件视图需要受信来源签名，本地 ZIP 仅供开发，不能据此获得签名能力。构建工具及其许可随开发目录保留，插件包只带清单声明的材料和视图资源。
