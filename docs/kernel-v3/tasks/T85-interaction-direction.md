# T85 审查交互路径与下一轮验收

| 项 | 内容 |
|---|---|
| 执行 | chatgpt |
| 依赖 | T83、T84 |
| 分支 | `task/T85-interaction-direction` |

## 先读

[交付契约](../05-delivery-contracts.md)、[画布与操作](../04-canvas.md)、[插件组合](../06-plugin-composition.md)、[复用证据](../07-plugin-reuse.md)。复核主线、任务卡、开放 issue、前端、模型工具与现有回归。

## 范围与可改文件

按所有者本次授权整理方向和开发入口。允许修改根 README、AGENTS、docs/README、docs/interaction/、本目录索引及 T85–T88、内核文档索引、07 的历史状态、08 设计。交互示例可以本地执行，不改工作台生产代码和正式数据。对比 Apple 公开行为，标注实测、判断和未验收部分。

## 验收

1. 给出代码入口、可复现采样、保留与更换的依据、阶段退出条件，以及下一步实现和验收卡。
2. 根目录 `npm run build` 后执行 `node --experimental-strip-types docs/interaction/check-tour.mjs`，在临时空间验证三站导览的写入、重开、撤销、重做。运行 `node docs/interaction/check-demo.mjs`，验证样稿的五种宽度与离线行为。按需指定 CHROMIUM_PATH。
3. 工作台格式、类型、测试，以及任务卡检查、现行指南检查和 `git diff --check` 通过。
