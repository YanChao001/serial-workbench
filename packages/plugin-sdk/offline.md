# 离线构建插件

把整个开发目录复制到相同操作系统和 CPU 架构的电脑，保留 `node_modules` 和可执行权限。准备与 `kit.json` 版本一致的 Node.js，在开发目录运行 `node -v` 核对。构建工具已随目录提供，无需安装依赖。

```sh
node scripts/build-sdk-plugin.mjs examples/reference-framing framing.zip
node scripts/build-sdk-plugin.mjs examples/reference-ble-simulator ble.zip
node scripts/build-sdk-plugin.mjs examples/reference-terminal terminal.zip
node scripts/build-sdk-plugin.mjs examples/reference-theme theme.zip
```

先复制一个示例到 `examples/` 下的新目录。修改 `main.ts` 和 `manifest.json`，为自己的插件分配独立 ID，同步改动注册名、版本、权限和许可文件。构建时传入新目录和未占用的 ZIP 路径。只构建可信源码。工具先检查类型，再把后台编译为 `dist/main.mjs`。终端还会单独检查浏览器代码，将 `view.ts` 编译为 `ui/view.js`，随 `ui/index.html` 和 `ui/view.css` 一起打包。主题资源路径由清单指定。

在工作台选择本地来源，安装前核对工具输出的 SHA-256，确认执行并按需授权。BLE 示例使用模拟对端。主题和配对浏览器中的插件视图需要受信来源签名，本地 ZIP 仅供开发，不能据此获得签名能力。构建工具及其许可随开发目录保留，插件包只带清单声明的材料和视图资源。
