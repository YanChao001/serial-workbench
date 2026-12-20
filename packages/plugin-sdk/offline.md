# 离线构建插件

把整个开发目录复制到相同操作系统和 CPU 架构的电脑，保留 `node_modules` 和可执行权限。准备与 `kit.json` 版本一致的 Node.js，在开发目录运行 `node -v` 核对。构建工具已随目录提供，无需安装依赖。

```sh
node scripts/build-sdk-plugin.mjs examples/reference-framing framing.zip
node scripts/build-sdk-plugin.mjs examples/reference-ble-simulator ble.zip
node scripts/build-sdk-plugin.mjs examples/reference-terminal terminal.zip
node scripts/build-sdk-plugin.mjs examples/reference-chart chart.zip
node scripts/build-sdk-plugin.mjs examples/reference-theme theme.zip
```

先复制一个示例到 `examples/` 下的新目录。修改 `main.ts` 和 `manifest.json`，为自己的插件分配独立 ID，同步改动注册名、版本、权限和许可文件。构建时传入新目录和未占用的 ZIP 路径。只构建可信源码。工具先检查类型，再把后台编译为 `dist/main.mjs`。终端和图表还会单独检查浏览器代码，将 `view.ts` 编译为 `ui/view.js`，随 `ui/index.html` 和 `ui/view.css` 一起打包。主题资源路径由清单指定。

图表示例把解析器和只读视图放在同一包中。在已启用受信签名图表包的 Virtual Echo 新会话中，逐行发送十进制电压值，例如 `12.50`、`-0.25`、`0.000001`，每行以 LF 或 CRLF 结束。收到回显后运行图表采样，起始事件选第一行的开头，样本数设为 3。样本可跨接收批次。暂停跟随后移动游标，核对电压与原始字节范围。修改插件 ID 时，同步修改 `main.ts` 的注册前缀以及清单中的动作、解析器和视图引用。

在工作台选择本地来源，安装前核对工具输出的 SHA-256，确认执行并按需授权。BLE 示例使用模拟对端。主题和配对浏览器中的插件视图需要受信来源签名，本地 ZIP 仅供开发，不能据此获得签名能力。构建工具及其许可随开发目录保留，插件包只带清单声明的材料和视图资源。
