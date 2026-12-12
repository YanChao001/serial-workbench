# 停用工作流

Pages 和 release 模板存放在本目录，当前不会执行。手动 CI、专项预检与审计见[测试指南](../../docs/testing.md#持续集成)。

按[发布指南](../../docs/development.md#构建与发布)确认身份、域名、Secrets、签名、更新和平台验收后，再将模板移入 `.github/workflows/`。启用前核对 Actions 完整 SHA、输入和实际工具行为。仓库同步器仍维护模板的受管配置。部署和公开发布需取得对应授权。
