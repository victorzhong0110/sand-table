# T100 按本地桥连接隔离核对摘要

| 项 | 内容 |
|---|---|
| 执行 | chatgpt |
| 依赖 | T99 |

## 先读

[交付契约](../05-delivery-contracts.md)、[插件组合](../06-plugin-composition.md)、[复用](../07-plugin-reuse.md)、[工具](../02-commands-and-tools.md)。

## 范围

两个 stdio 桥转发到同一工作台时能核对另一连接取得的摘要。复用连接生命周期与 MCP 元数据隔离核对，不识别会话、不增加权限。让任务检查包含三位数编号。

## 可改文件

本卡、任务索引、docs/kernel-v3 下 check_plan.py 与 02-commands-and-tools.md，workbench 下 local/service.ts、kernel/types.ts、server/server.ts、server/core-tools.ts、tests/context-bridge.ts、package.json（接入 test:local）。

## 验收

构建后运行 node tests/context-bridge.ts。两个同名桥都能读取同一视图，仅原连接可复核自己的摘要。模拟重连与非桥请求，检查三位编号和错误依赖，运行全量单测。
