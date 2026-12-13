# T93 从观看者的角度确定每一层的完整外观

| 项 | 内容 |
|---|---|
| 执行 | chatgpt |
| 依赖 | T91 |
| 分支 | task/T93-viewer-intent |

## 先读

[交付契约](../05-delivery-contracts.md)、[画布与操作](../04-canvas.md)、[插件组合](../06-plugin-composition.md)、[交互提案](../08-interaction.md)、[视角创作](../09-composable-views.md)。

## 范围

把项目所有者确认的观看原则落实到设计、AI 创作、编码与评审。以使用和研究 Sand Table 为对照，再用人体检查同一原则能否在局部和跨部位追踪时成立。记录大改前的讨论与确认要求。本卡只修订文字，不授权功能开发、原型集成、作品迁移或重构。

## 可改文件

- 根目录 `AGENTS.md`、`.github/pull_request_template.md` 和 `docs/README.md`。
- `docs/kernel-v3/` 下的索引、04、05、08、09、新增的 `10-viewer-intent.md`、任务索引及本卡。

## 验收

1. 从 AGENTS 和创作指南都能找到同一份规则。核对首屏、聚焦、主动查看内部、追踪、比较、返回及已有作品重开。写清每一步应保留和不能提前出现的内容。
2. 对照现有导航和视角实现，区分当前能力、待验证的设计与需要所有者确认的改动。复核任务卡和 PR 的审查入口，保留现有编辑、权限和写回约束。
3. 运行 `python3 docs/kernel-v3/check_plan.py`、`python3 docs/kernel-v3/check_operational_docs.py`、`git diff --check` 及工作台的 `npm run format:check`、`npm run typecheck`、`npm run build`、`npm test`。使用 CI 的外部仓库样例时先构建，协议测试会读取 `dist/board.html`。核对变更仅含上述 Markdown。
