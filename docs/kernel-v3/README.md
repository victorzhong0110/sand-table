# 内核 v3 设计

本目录规定内核 v3 与提供者的工程契约。先了解[产品原则](../vision/README.md)，再按任务阅读本目录。遇到旧资料冲突，以当前契约为准。研究目标和样稿不增加可调用接口。

2026-11-13 起，产品采用 DSH 插件组合方向。00–05 规定默认白板文档提供者的机制，06 规定插件组合与迁移边界；07 记录复用候选和验证证据，不把候选写成已实现。

| 文件 | 内容 | 谁需要读 |
|---|---|---|
| [00-decisions.md](00-decisions.md) | 为什么改、改成什么、否决了什么、怎么分工 | 所有人先读 |
| [01-data-model.md](01-data-model.md) | 术语、表结构、修订号、历史、删除语义、不变量、v2 导入映射 | 做内核的人 |
| [02-commands-and-tools.md](02-commands-and-tools.md) | 统一写入 `applyCommands`、读接口、MCP 工具、新旧工具对照 | 做内核和工具的人 |
| [03-types-and-extensions.md](03-types-and-extensions.md) | 类型声明、JSON Schema 规则、关系槽、视图、数据包、内置包清单 | 做包、组件、扩展的人 |
| [04-canvas.md](04-canvas.md) | React Flow 画布、写回规则、快捷键、历史面板（Phase 3） | 做界面的人 |
| [05-delivery-contracts.md](05-delivery-contracts.md) | 跨任务接口、验收、运行与导出边界 | 所有人 |
| [06-plugin-composition.md](06-plugin-composition.md) | 资源权威、宿主恢复、空间上下文与组合迁移 | 所有人 |
| [07-plugin-reuse.md](07-plugin-reuse.md) | 已有插件、复用决定、缺口与证据等级 | 做选型和集成的人 |
| [08-interaction.md](08-interaction.md) | 旧交互提案的可复用场景和验收，尚未排期 | 交互、工具和验收负责人 |
| [09-composable-views.md](09-composable-views.md) | 把同一份内容做成可联动的视角、跨领域示例和验收 | 白板作者与 AI |
| [10-viewer-intent.md](10-viewer-intent.md) | 首次观看与每一层的完整外观、按意图深入和返回的验收规范 | 设计、创作、实现与审查 |
| [tasks/](tasks/README.md) | 任务卡、阶段、分工与流程 | 编码模型按卡执行 |

[仓库审查与样稿](../interaction/README.md)提供当时的证据。[现状和验证](../vision/validation.md)记录 12 月 14 日的能力核对和拟议试验。10 约束作品呈现，08 供后续拆卡时参考。现行 API 以 01–06 及已合并实现为准。

编码模型请从仓库根目录的 `AGENTS.md` 开始。
