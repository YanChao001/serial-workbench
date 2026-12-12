# 参与开发

项目开发中。开始前查阅[当前任务与待验条件](./docs/plan.md#当前执行与下一步)，接续早期工作时核对[暂停时的工作树](./docs/plan.md#恢复开发前)。

1. **确认范围。** 功能改动按[优先级与主责](./docs/requirements.md#归属与阶段)核对需求 ID 和[架构分工](./docs/architecture.md#宿主随包和市场插件)，文档、工具或维护任务说明具体问题和预期结果。先核对工作树，保留未提交改动。接续同一任务沿用原分支，新任务按[单任务流程](./docs/conventions.md#主工作区与单任务)开始。
2. **实现与检查。** 遵循[开发规范](./docs/conventions.md)和[开发指南](./docs/development.md)，同步受影响的文档。按[改动范围](./docs/testing.md#日常验证范围)选择检查，纯文档改动走[文档验证](./docs/testing.md#文档验证)。原生界面遵守[桌面边界](./docs/testing.md#桌面边界)。
3. **交付。** 使用 [PR 模板](./.github/pull_request_template.md)，用中文说明变更、候选提交、实测和待验项。阶段或发行候选集中运行[四目标 CI](./docs/testing.md#持续集成)。通过适用检查后按[合入与清理](./docs/conventions.md#合入与清理)完成 squash 和同步。

编码智能体另读 [AGENTS.md](./AGENTS.md)。贡献默认采用 [Apache-2.0](./LICENSE)，保留 [NOTICE](./NOTICE) 和第三方归属。安全问题按 [SECURITY.md](./SECURITY.md) 私密报告。
