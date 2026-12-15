# Sand Table

**Sand Table 希望让人和自己的 AI 面对同一个项目，直接指出感兴趣的地方，试着改变它，看见后果，再决定怎样影响现实。**

[为什么做 Sand Table](docs/vision/README.md) · [一块没有名字的空白如何成为研究对象](docs/vision/interaction.md) · [研究与验证](docs/vision/alignment.md) · [完整文档](docs/README.md)

## 把作品带走

安装后可在本机使用白板，无需注册或接入 AI。在「设置 → 工作空间」点「导出工作空间」下载 `.sand`。在另一台已安装工作台的电脑上点「导入」，选文件，再点「切换到导入的工作空间」。旧版 `.json` 也可以导入。编辑保存在本机的工作空间里，文件是导出当时的副本。

**分享前检查整份内容。** 文件可能包含其他白板、批注、附件和外部路径。只分享部分内容时请用[只读发布](workbench/README.md#分开发布趋势图与源表)。导出范围和兼容性见[本地作品文件](docs/kernel-v3/05-delivery-contracts.md#本地作品文件)。

## 今天可以使用的工作台

打开一块可以共同读写的白板。摆出正在想的事情，选中其中几项，直接问已经连接的 AI。一个对象可以出现在不同白板上，内容共享，位置各自独立。任意区域指认、跨程序的隔离试验与现实反馈仍是[待验证的目标](docs/vision/validation.md)。

[上手指南](workbench/docs/QUICKSTART.md) · [自由白板样稿与实测](docs/interaction/README.md) · [两种开场的样稿与设计讨论](docs/history/2026-12/README.md)

两份样稿可以单独下载体验。自由白板演示编辑和依赖试算，《一张便签的去向》演示进入、追踪与返回。样稿使用本地数据和预设规则。下方命令打开正式工作台。

## 打开白板

安装 Node.js 22.18 或更新版本，在终端运行以下命令。首次启动需要联网安装锁定版本的依赖。

```sh
git clone https://github.com/victorzhong0110/sand-table.git
cd sand-table
npm start -- --open
```

只想打印链接可用 `npm start`。保持终端运行。服务只监听本机，**完整链接含有会话凭据，请勿转发**。新空间从空板开始，无需 Git 仓库或模型服务。

1. 点「添加第一张便签」，双击写下问题。从左侧把第二张便签拖到旁边。选中后可移动、调整大小，在「设置」里开启「显示关系」，从把手拖出连线并选择含义。
2. 试试 ⌘D / Ctrl+D，给同一对象再放一份展示。若想独立修改，加按 Shift。双击子白板进入，用上方路径返回。左侧「历史」可撤销、重做或找回分支。
3. 在「帮助」中取得本机 Codex CLI 命令或通用 MCP 配置，只设置一次。新开已连接的同机客户端对话，选中刚才的便签，等选区同步后直接提问。

> 读一下我在 Sand Table 上选中的内容。先复述我选了什么，再解释它们的关系。没有依据的地方请标出来。先别动白板。

不必在白板和 Codex 之间复制每条问题。若读到旧选区，请重新读取并核对标题。只有能接收任务的宿主才在「和 AI 协作」里提供发送框。普通回复保留在会话里，明确要求写回时才创建作品。

## 用同一份内容回答不同问题

右键点一张表或一组选中的组件，选「用视角观察」。点「并排」，两边观察同一份原件。试试左边看组成、右边看走向。点一项，两边同步高亮。点底部名称可以查看字段与来源，点「原件」回到它所在的位置。

- **自己动手**。在走向或自由视角里拖动图形，按方向键微调。用右下角的加减按钮或按住 Ctrl / ⌘ 滚动来缩放，放大后拖空白处平移。空间视角中拖动可旋转，拖滑杆可拆合。
- **试算**。切到数值，拖圆点查看原值与新值。「写回源表」会修改指定行的数值，联动更新其他视角，支持撤销。计算结果要改输入。
- **与 AI 讨论局部**。选中一项，点「指给 AI」，再在已连接的对话里提问。AI 可以从 `sand_context` 读取来源和行键。这个动作只设定选区。
- **自定义**。从「映射」选择数据字段，组合公式与图元。给 AI 看[视角创作指南](docs/kernel-v3/09-composable-views.md)和[电站示例](workbench/examples/linked-energy.json)，可直接复用。

## 当前能力与边界

| 可以用来做什么 | 使用边界 |
|---|---|
| 整理便签、嵌套白板、表格、图表、媒体、关系、评论与比较 | 内容、布局、关系分别保存。移动对象不会自动改写含义。 |
| 用本机 MCP 读选区、查询对象、写回与撤销 | 默认模型工具能读到选中对象和展示身份。单靠选区与对象读取，模型看不到拖动轨迹和完整坐标。 |
| 用支持任务的 DSH 宿主提交带版本的选区和空间上下文 | [安装与组合](workbench/dsh-plugin/README.md)有独立版本要求。脚本演练和真实模型体验分开记录。 |
| 从「组件 → 仓库」导入本机 Git 仓库，用代码包读取源码和指纹 | 命令行工作区参数只用于推导工作空间。要索引源码须明确导入。外部文件修改另需意图、具体提案、人工确认和宿主核对。 |
| 从「设置」切换黑白、暖纸与减少动效 | 现有导览数据可存储。默认画布还没有手绘提问和逐步动画讲解的完整体验。 |

作品默认保存在 `~/.sand-table/workspaces/<ID>/workspace.db`，附件与数据库同属工作空间。关掉浏览器或重启服务不会清空已保存的内容。可用 `npm start -- --workspace-dir /absolute/path --workspace-id my-board` 单独指定空间。升级旧工作空间前保留整个目录的备份。首次导入保留原 `workspace.json`，旧撤销记录不迁移。白板撤销不撤销已经写到外部的文件。

[快速上手与排错](workbench/docs/QUICKSTART.md) · [Codex 同板验收](workbench/docs/HOST_ACCEPTANCE.md) · [Windows 桌面端](desktop/README.md)

## 开发

根目录的默认命令都针对 `workbench/`。启动器和根脚本会按工作台锁文件准备依赖。也可以单独进入该目录按[开发手册](workbench/README.md)运行。注意，工作台子目录里的 `npm start` 启动独立的 stdio 服务器。

| 根目录命令 | 结果 |
|---|---|
| `npm run build` | 类型检查、构建白板与本地宿主，输出到 `workbench/dist/` |
| `npm run format:check`、`npm run typecheck`、`npm test` | 工作台格式、类型与单元集成测试。两套外部仓库夹具见开发手册。 |
| `npm run test:blank` | Chromium 空板创作、编辑、历史和组件回归 |
| `npm run test:interaction` | 在临时空间测试 12、200、201、600 张便签的拖动、写回、选区读回及重载，输出 `workbench/artifacts/interaction.json`。耗时只适合同机对照。 |
| `python3 docs/kernel-v3/check_plan.py`、`python3 docs/kernel-v3/check_operational_docs.py` | 检查任务依赖、文档链接和已退役的工具名 |

浏览器检查可设置 `CHROMIUM_PATH`，或在工作台装好依赖后运行 `npx playwright install chromium`。根目录 `npm run test:browser` 运行独立的浏览器回归。

[当前设计和任务](docs/kernel-v3/README.md) · [参与开发](AGENTS.md) · [验收工具](workbench/acceptance/README.md) · [旧 Research OS 的独立构建](docs/LEGACY_RESEARCH_OS.md)

Apache-2.0 · Copyright 2026 victorzhong0110 · [来源声明](NOTICE)
