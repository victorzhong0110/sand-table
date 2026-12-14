# T95 共同研究环境的整体开发规划

| 项 | 内容 |
|---|---|
| 执行 | chatgpt |
| 依赖 | T93 |
| 分支 | task/T95-development-plan |

## 先读

[产品原则](../../vision/README.md)、[验证情境](../../vision/validation.md)、[交付契约](../05-delivery-contracts.md)、[插件组合](../06-plugin-composition.md)、[复用证据](../07-plugin-reuse.md)、[观看规范](../10-viewer-intent.md)。

## 范围

按所有者要求审计主线、单列 #127 的增量、比较设计并制定完整开发与验证顺序。可在临时空间复测。交付物供讨论，不能据此更改权限、启动实现、重排旧卡或发布新接口。

## 可改文件

- 本卡与同目录 README.md
- docs/vision/README.md、docs/vision/plan/ 下的规划文档和复测说明

## 验收

1. 对照实际读写路径，区分已合并、在审、仅有契约及建议。用可复核的试验说明取舍。
2. 明确用户场景、能力分工、替代方案、兼容与退出路径。覆盖无热点指认、视角连续性、自由创作、试验、现实、复用与对齐研究。
3. 列出各项依赖、首批范围、完成证据、停下条件和需要所有者确认的决策。区分脚本、模型、真人。
4. 根目录运行 python3 docs/kernel-v3/check_plan.py、python3 docs/kernel-v3/check_operational_docs.py、git diff --check 并核对文档相对链接。workbench 运行 npm run format:check、npm run typecheck、npm run build、npm test、npm run test:lens，验证主线基准，检查工作台与依赖无改动。
