# T94 在单个展示上框出任意区域交给 AI

| 字段 | 值 |
| --- | --- |
| 执行 | chatgpt |
| 依赖 | T93 |

## 先读

[交付契约](../05-delivery-contracts.md)、[组合](../06-plugin-composition.md)、[复用](../07-plugin-reuse.md)、[指认](../../vision/interaction.md) 与 [观看](../10-viewer-intent.md)。

沿用白板单选、app_view 和 sand_context。初见保持原样，选择展示后可主动框选空白，得到相对展示的矩形。只指认位置，不推断语义、发送截图或授权编辑。项目修订变化后丢弃矩形。不新增依赖。

## 可改文件

- docs/kernel-v3/tasks/{README.md,T94-region-reference.md}、docs/kernel-v3/{02-commands-and-tools,05-delivery-contracts}.md
- workbench/board/{CanvasShell.tsx,RegionPicker.tsx,main.tsx,style.css}
- workbench/kernel/read.ts、workbench/server/{app-tools,core-tools}.ts
- workbench/tests/{lens.test.ts,lens.ts}

## 验收

1. 正式工作台选中展示，能取消、反向拖出局部，AI 直接读出位置。普通浏览、原有来源选择仍可用。
2. 跨板、越界、空框、过期和混用来源均拒绝，修订变化后不再返回区域。无内容写入。
3. 在 workbench 运行 npm run format:check、npm run typecheck、npm run build、npm test 和 npm run test:lens。
