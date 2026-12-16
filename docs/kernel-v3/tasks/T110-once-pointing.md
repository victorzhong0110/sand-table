# T110 本地桥单次领取临时指认

| 项 | 内容 |
|---|---|
| 执行 | chatgpt |
| 依赖 | T109 |

## 先读

[共享项目](../../vision/shared-project.md)、[工具](../02-commands-and-tools.md)、[交付契约](../05-delivery-contracts.md)、[组合](../06-plugin-composition.md)、[复用](../07-plugin-reuse.md)、[观看规范](../10-viewer-intent.md)。

## 范围

可信会话沿用 DSH 绑定。无可靠对话身份的本地桥按请求授权，不按连接长期配对。用户核对请求与当前窗口，单独选择是否附带已预览的视角局部。单次领取时复核，拒绝、过期、断线与变更时失效。

## 可改文件

本卡、任务索引、docs/vision/shared-project.md、docs/kernel-v3/02-commands-and-tools.md、workbench 下 README.md、server/server.ts、local/{service,client,pointing,pointing-ui}.ts、board/RegionPicker.tsx、board/lens/RegionPreview.tsx、tests/{lens,context-bridge}.ts。

## 验收

同一连接并发、跨连接、失效、拒绝、过期、重放、正式画面核对和 MCP 图片内容。运行构建、格式、类型、全量单测、本地及视角验收和文档检查。
