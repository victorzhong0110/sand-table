# T93 记录人和 AI 如何共同研究一个项目

| 项 | 内容 |
|---|---|
| 执行 | chatgpt |
| 依赖 | T91 |
| 分支 | task/T93-viewer-intent |

## 先读

[交付契约](../05-delivery-contracts.md)、[画布与操作](../04-canvas.md)、[插件组合](../06-plugin-composition.md)、[交互提案](../08-interaction.md)、[视角创作](../09-composable-views.md)和[观看原则](../10-viewer-intent.md)。

## 范围

首稿记录完整外观、局部浏览、跨部位追踪、返回和大改前确认。2026-12-14 按所有者要求，在同一份文档草稿中继续保存讨论、整理旧理念，记录任意指认、人和 AI 的双向表达、项目连续性、试验与现实、对齐研究及开放复用。保留能核实的原话与样稿，说明缺口。只做文档整理与历史归档。功能开发、原型集成、作品迁移、权限变更、重构与合并都不在本卡范围内。

## 可改文件

- 根目录 README、AGENTS、PR 模板，docs 下的导航、vision、history 和交互样稿说明。按原样归档已有的四张概念图和一份独立 HTML，禁止改写或接入构建。
- docs/kernel-v3 下的索引、00、04–06、08–10、任务索引、本卡与 T86–88、T90 的提案状态。
- 归档早期规划、审阅及 workbench/docs 内退役的交接、协议、实现和试用记录。维护受影响的旧文链接和 workbench/README.md。保留仍有代码引用的架构资料、操作指南、ADR、问题清单和验收证据。

## 验收

1. 从 README、AGENTS、作者指南和核对清单能到达同一份产品原则。以人体和便签验证首屏、停留、主动查看、追踪、比较、返回与已有作品重开。每层可以少显示，缺口可以定位。
2. 用曲线空隙检验无预设对象的指认与纠正，用调度变化检验现实冲突，用换界面和换 AI 检验交接。分开现状、产品目标、设计候选与待验证的研究假设。保留原有编辑、权限、导出和写回约束。
3. 沿原文和样稿回查讨论。标明不全的轮次，排除会话链接、个人环境与内部过程。逐一核对图稿和 HTML 原件及 SHA-256、旧文迁移、相对链接、导航、任务表及提案状态。
4. 运行 python3 docs/kernel-v3/check_plan.py、python3 docs/kernel-v3/check_operational_docs.py、git diff --check，工作台 npm run format:check、npm run typecheck、npm run build、npm test 和原定的 npm run test:lens。先构建，协议测试会读取 dist/board.html。使用 CI 两份外部仓库样例。对照变更范围，工作台可执行文件及依赖应无变化。
