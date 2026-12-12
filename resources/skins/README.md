# 矢量皮肤

透明线条 SVG 由 [skin-artwork.tsx](../../src/components/skin-artwork.tsx) 导入，窗口与缩略图共用 CSS 蒙版；[window-skins.css](../../src/styles/window-skins.css) 随主题和强调色着色。

1. 使用自包含的静态线稿，中心留白，复用 SVG 的 `defs` 和 `use`。保留现有 ID，纯色背景不加载纹理。
2. 扩展 Rust `BackgroundPreset`，按[开发指南](../../docs/development.md#契约与功能接线)生成并提交绑定，再更新 [backgrounds.ts](../../src/lib/backgrounds.ts)、绘制映射和中英名称。
3. [皮肤测试](../../src/components/window-background.test.tsx)检查 SVG 解析、禁用元素和滤镜、内部引用、外部 URL 以及节点与字节预算。按[界面规范](../../docs/conventions.md#界面)检查明暗、最强档位、高对比、窄屏裁剪和缩略图。

随包图片见 [wallpapers](../wallpapers/README.md)，用户图库保存 Host 文件引用，归属见[架构](../../docs/architecture.md#数据归属)。品牌图标/安装器源在 `resources/branding/`，使用独立生成流程。

| 稳定 ID    | 源文件                                     |
| ---------- | ------------------------------------------ |
| aurora     | [cat-doodles.svg](./cat-doodles.svg)       |
| dune       | [coffee-break.svg](./coffee-break.svg)     |
| inkwash    | [mountain-notes.svg](./mountain-notes.svg) |
| starlight  | [star-notes.svg](./star-notes.svg)         |
| sakura     | [cloud-notes.svg](./cloud-notes.svg)       |
| moonlit    | [moon-orbits.svg](./moon-orbits.svg)       |
| botanical  | [leaf-notes.svg](./leaf-notes.svg)         |
| cloudscape | [paper-flights.svg](./paper-flights.svg)   |
