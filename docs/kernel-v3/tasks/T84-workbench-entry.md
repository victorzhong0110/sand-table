# T84 统一开发入口和交互采样

| 项 | 内容 |
|---|---|
| 执行 | chatgpt |
| 依赖 | T24、T30、T83 |
| 分支 | `task/T84-workbench-entry` |

## 先读

[交付契约](../05-delivery-contracts.md)、[画布](../04-canvas.md)、根启动器、两份 package.json、旧版说明、工作台测试与构建脚本。

## 范围与可改文件

- 按项目所有者要求整理仓库。根构建、测试、类型检查都指向工作台。原 Research OS 的 src、Vite 配置、入口 HTML、TS 配置、包与锁文件、smoke 脚本整体移入 `legacy/research-os/`，保留内容和来源，只改烟测相对路径和旧包启动脚本。保持当前白板、CLI 参数、MCP 和数据库不变。
- 根 package.json、锁文件、scripts/、AGENTS、README、旧版说明、工作台 package.json 与 tests/interaction.ts、任务索引及本卡、对应 CI。新增可重复运行的交互测量，检查拖动、刷新和选区的真实结果，不设置机器相关的帧率硬门槛。

## 验收

1. 干净目录根 `npm run build` 生成工作台，`npm start` 在独立空间打开。旧前端独立完成类型检查与构建。
2. 跑工作台格式、类型、单元测试、空板回归，执行 `npm run test:interaction` 并保留各规模的结果。结果应区分 DOM 采样、存储读回与模型观察，失败时定位到具体规模和动作。
3. 执行任务索引、操作指南、差异检查。不改原界面或存储语义。
