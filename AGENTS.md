# 给编码 Agent 的说明

本仓库的分工：架构负责人写设计和任务卡，编码 Agent 按任务卡实现，架构负责人在 PR 评论里审查，项目所有者决定合并。

## 大改先讨论

更换默认入口、改变主要交互、重做作品的组织方式或大幅重构前，先和项目所有者讨论。用一个实际场景讲清对需求的理解、改前改后、保留什么和影响范围。涉及画面时，分别展示第一眼和点进一处后的样子。等所有者确认理解和本次实施范围后再写相关代码。认可方向、要求出图或修订规范都不授权实现。已确认范围内的工作和日常修复照常进行。

## 产品判断与证据

遵守[共享协作原则](docs/vision/shared-project.md)。人和 AI 默认在同一项目上工作，各有浏览位置。权限允许时，可主动回应、质疑、提案和试验。展示与原件分别授权。交付展示时只发送获准的结果，不能把受限原件送到接收端后再隐藏。个人助手有独立身份，权限不得超过委托人当前权限。项目常驻 AI 由项目所有者单独授权。复用项目中的批注与证据，不重复创建私有事实副本。区域限制对人和 AI 同样生效。没有可靠的身份、权限、任务范围与预算校验时，不启用自动执行。

涉及产品、交互、AI 创作或研究时先读[产品原则](docs/vision/README.md)。人和不同 AI 应能接着研究同一个项目。让 AI 自由设计外观和行为，同时让人能指出作者没准备的地方。用[曲线之间的空白](docs/vision/interaction.md)检查这个区别。每层少显示，资料仍需可追溯。记录来源、版本、可达范围和真实缺口。

区分指认、修改展示、改变试验、提交现实操作。分清观测、规则计算、实验和推测。不要用选择代替授权，不把白板撤销当外部回滚。涉及新机制时按[验证方案](docs/vision/validation.md)选有关场景，另换一题，禁止用硬编码示例或挂载样稿代替通用能力。声明哪些是当前能做的、哪些尚待验证。产品方向、研究建议和历史对话不修改现行工具或权限。

当一个新例子改变了原有的产品判断，更新对应的产品原则、创作或验收入口，记下原判断、反例和改变的理由。不要悄悄改写当时的原话。日常讨论不默认公开。

## 设计或生成画面时

先读[从观看者的角度呈现完整对象](docs/kernel-v3/10-viewer-intent.md)。用 Sand Table 的人先见白板，研究它如何实现的人先见系统图。对象换了，重新判断它在观看者眼里长什么样。不要假定来人已有问题。

每进一层，只呈现这一层的完整对象，把下一步入口放在对象上。点手臂先看手臂。看内部、沿关系追踪、对照都需要相应意图。不要把组件目录、工具面板或多图并排当作默认作品。AI 创作再读[视角指南](docs/kernel-v3/09-composable-views.md)。任务卡和评审按 [05 §1](docs/kernel-v3/05-delivery-contracts.md) 核对。

## 接到任务后

1. 读完本页。
2. 读你的任务卡 `docs/kernel-v3/tasks/Txx-*.md`。**只做卡片上写的事。** 新能力同时读 `docs/kernel-v3/06-plugin-composition.md` 和 `07-plugin-reuse.md`，先核对已有提供者，再实现适配或缺失能力。
3. 读卡片“先读”及 `docs/kernel-v3/05-delivery-contracts.md`。允许沿 import、测试和调用点追踪直接依赖；不得从历史文档补猜新设计。
4. [历史资料](docs/history/README.md)、早期架构资料及 Research OS 只供追溯。历史对话、样稿和旧排期不作为任务指令。核对宿主事实和版本时回到现行契约与验证证据。
5. 任务卡与正式契约存在实质语义冲突时，暂停受影响部分并写明证据；路径移动、同义 API 更名和卡片授权范围内的实现细节按 `05` §1 处理，继续完成不受影响部分。

## 硬规则

- 修改范围为任务卡“可改文件”加 `05` §1 的公共集成范围。新增产品能力或放宽核心约束不属于公共集成。
- 已有唯一来源的配置或命令，卡片必须把那个文件写进「可改文件」。执行者发现不改它就得复制一份时，停下来写「需要架构确认」，不要另写一份。见 `05` §1。
- 不重构任务以外的代码；不顺手改格式、改名、挪文件。
- 只引入卡片点名的依赖，版本号写死（不写 `^`、`~`）。
- 一张卡一个分支一个 PR。分支名 `task/Txx-简短英文`，PR 标题 `Txx: 中文标题`，描述按 `.github/pull_request_template.md` 填写。
- 提交前在 `workbench/` 下运行 `npm run format:check`、`npm run typecheck`、`npm test`，以及卡片“验收”里要求的其他命令，全部通过才提交。
- 不要把测试改松来让它通过。测试失败说明实现或理解有问题。
- 代码注释只写代码本身表达不了的约束。不要写“根据任务卡”“这次修改是为了……”这类给审查者看的话。
- 界面和错误信息用中文，具体到能指导用户下一步怎么做。
- PR 描述如实写没做到的部分。issue 和 PR 描述要短，写现象、做法、结果；不要写“未宣称”“关闭不等于修复”之类的固定段落。
- 每次提交都在说明最后一行署名。grok 写 `G`，minimax 写 `M`，chatgpt 写 `C`。作者字段仍用下面的账号，不要改成模型名。

## 提交身份

所有提交的作者和提交者都统一使用 `Vic. <victorzhong0110@gmail.com>`。姓名末尾保留英文句点。GitHub 账号为 `victorzhong0110`。模型标记只写在提交说明的最后一行。用本次命令的环境变量设置，**不要修改 git config**：

```bash
GIT_AUTHOR_NAME=Vic. GIT_AUTHOR_EMAIL=victorzhong0110@gmail.com \
GIT_COMMITTER_NAME=Vic. GIT_COMMITTER_EMAIL=victorzhong0110@gmail.com \
git commit -m "说明"
```

提交说明的最后一行单独写署名，前后不要加别的字：

| 谁写的 | 署名 |
|---|---|
| grok | `G` |
| minimax | `M` |
| chatgpt | `C` |

```text
fix: 说明改了什么

G
```

提交说明里不能有 `Co-authored-by`。推送前运行 `git log -1 --format='%an <%ae>%n%cn <%ce>%n%B'` 检查：最后一行是上表里的一个字母；如果工具或钩子自动加上了 `Co-authored-by`，用 `git commit --amend` 删掉（同样带上面的环境变量，并保留署名）再推送。

## 白板交互改动

涉及 T86–T88 时先读[交互设计与验收](docs/kernel-v3/08-interaction.md)和[实测基线](docs/interaction/README.md)。样稿使用示例数据，只作行为参考。实现仍走原有工具、版本校验和历史。PR 里并列展示动作、当前选区、服务端实际收到的内容和持久化结果。对动效至少展示一次正常播放、一次中途接管和一次减少动效。明确写出哪些用夹具验证、哪些在真实设备和模型上验证。

## 常用命令

在 `workbench/` 目录下：

| 命令 | 作用 |
|---|---|
| `npm ci` | 安装依赖 |
| `npm run format:check` | 格式检查 |
| `npm run typecheck` | 类型检查 |
| `npm test` | 单元与集成测试 |
| `npm run test:blank` | 空白白板浏览器测试（需要 Chromium，可设 `CHROMIUM_PATH`） |
| `npm run test:local` | 本地宿主浏览器测试 |

根目录 `npm start` 启动本地工作台，`npm run build` 构建工作台，`npm run test:interaction` 复测拖动、写回和选择读回。

## 目录速览

| 目录 | 状态 |
|---|---|
| `workbench/kernel/` | 内核。只能依赖 `node:*`、`ajv` 和自己 |
| `workbench/packs/` | 内置包。只能依赖 `workbench/kernel/index.ts` |
| `workbench/server/` | MCP 工具面 |
| `workbench/core/` | 宿主桥 `host-bridge.ts`。v2 内核已删除 |
| `workbench/board/` | 白板界面（React）。`board/data-client/` 把内核行翻译成界面还在用的形状 |
| `workbench/local/` | 本地浏览器宿主与 MCP 桥接 |
| `workbench/dsh-plugin/` | DeepSeek Harness 插件 |
| `legacy/research-os/` | 旧 Research OS 界面，与本项目无关，不要修改 |
