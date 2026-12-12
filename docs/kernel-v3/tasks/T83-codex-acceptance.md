# T83 让 Codex 验收步骤能从空白环境开始

| 项 | 内容 |
|---|---|
| 执行 | chatgpt |
| 依赖 | T24、T75 |
| 分支 | 沿用已有 PR #121 的 `docs/codex-host-acceptance` |

## 先读

[交付契约](../05-delivery-contracts.md)、[工具表](../02-commands-and-tools.md)、`workbench/local/session.ts`、`workbench/board/data-client/adapter.ts`、`workbench/tests/performance.ts`。

## 范围与可改文件

项目所有者授权整理旧仓库。核对 #121 的原更改，补齐其任务范围和复现步骤。只改根与工作台 README、工作台 QUICKSTART 与 HOST_ACCEPTANCE、`docs/kernel-v3/check_operational_docs.py`、`.github/workflows/operational-docs.yml`、本卡及索引。保持 v3 的权限和运行逻辑。

## 验收

1. 从仓库根目录按手册冷启动独立空间。会话文件位于私有目录，正常关闭后可以按相同配置重开。不要记录令牌。
2. 核对现行入口和浏览器测试的实际测量对象。分开记录 MCP 脚本客户端、真实模型、原生 App 和 DSH。对缺少的人类确认入口明确停止条件。
3. 运行 `python3 docs/kernel-v3/check_plan.py` 和 `python3 docs/kernel-v3/check_operational_docs.py`。临时写入一个夹在中文中的退役工具名应失败，恢复后应通过。
