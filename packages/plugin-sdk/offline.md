# 离线构建插件

把整个开发目录复制到相同操作系统和 CPU 架构的电脑，保留 `node_modules` 和可执行权限。准备与 `kit.json` 版本一致的 Node.js，在开发目录运行 `node -v` 核对。构建工具已随目录提供，无需安装依赖。

```sh
node scripts/create-sdk-plugin.mjs chart lab.demo.voltage "台架电压"
node scripts/build-sdk-plugin.mjs examples/lab.demo.voltage voltage.zip
```

第一条命令从图表模板创建 `examples/lab.demo.voltage/`。模板可换成 `ble-simulator`（模拟连接）、`framing`（分帧）、`terminal`（终端）、`chart`（图表）或 `theme`（主题）。第二个参数是你的插件 ID，至少两段，用点分隔，段内可用英文字母、数字、下划线和连字符。省略显示名时使用 ID。目录或 ZIP 已存在时不会覆盖。

新项目从 `0.1.0` 开始，清单、后台注册和视图引用已同步使用新 ID。修改项目中的源码与说明，核对权限、依赖和许可，升级已安装的版本时提高 `manifest.json` 中的版本号。也可直接构建原示例，如 `node scripts/build-sdk-plugin.mjs examples/reference-terminal terminal.zip`。

只构建可信源码。工具先检查类型，再把后台编译为 `dist/main.mjs`。终端和图表还会单独检查浏览器代码，将 `view.ts` 编译为 `ui/view.js`，随 `ui/index.html` 和 `ui/view.css` 一起打包。主题资源路径由清单指定。

图表示例把解析器和只读视图放在同一包中。在已启用受信签名图表包的 Virtual Echo 新会话中，逐行发送十进制电压值，例如 `12.50`、`-0.25`、`0.000001`，每行以 LF 或 CRLF 结束。收到回显后运行图表采样，起始事件选第一行的开头，样本数设为 3。样本可跨接收批次。暂停跟随后移动游标，核对电压与原始字节范围。

在「插件」页选择本地来源，安装 ZIP。打开已安装插件的「信任此插件」，展开「核对归档 SHA-256」，将构建工具输出的完整 SHA-256 粘贴到「预期归档 SHA-256」。摘要不符时取消并检查 ZIP。匹配后仍需核对来源和权限，再决定是否信任并启用。

BLE 示例使用模拟对端。主题和配对浏览器中的插件视图需要受信来源签名，本地 ZIP 仅供开发，不能据此获得签名能力。构建工具及其许可随开发目录保留，插件包只带清单声明的材料和视图资源。
