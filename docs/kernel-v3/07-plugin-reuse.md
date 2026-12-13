# 插件复用清单与证据

候选初查：2026-11-13；固定发布版实测：2026-11-16。归属与接口以 [06-plugin-composition.md](06-plugin-composition.md) 为准。T77 已完成真实 Host 基础验证，结果见 [ADR 0008](../adr/0008-dsh-provider-matrix.md)；组合 UI 与真实模型仍未验收。包的安装说明、下载量、星数不代替兼容性或恢复验证。

## 2026-12-12 更新

- T79（#105）已合入会话绑定及[服务侧产物接收](../../workbench/server/host/artifacts.ts)。T80（#106）在 DSH 路径保留展示 ID、版本、坐标和祖先。默认模型工具的空间读取仍有限，见[选区实测](../interaction/README.md)。
- T81（#109）与 T82（#111）已合入兼容绘图与[组合安装](../../workbench/dsh-plugin/README.md)。固定版本安装、读写与重装检查通过。通用笔迹提问和真实模型体验仍待验收。
- T39/T40 的 PR #100/#99 已合入。下列初查项目保留当时的版本边界，不能据此重新实施已有工作。

## T77 固定版本实测结论

| 项 | 结论 |
|---|---|
| 基线 | DSH 0.2.2-rc.1，CLI 要求 Node >=24.9.0；Linux Node 24.22.1 上完成验证 |
| 会话/投影 | 两个真实 CLI 进程完成 JSONL 冷读、单写者/只读、消息重建、投影注销/重注册 |
| 上下文 | dsh-context 0.85.1 的 Host 投影运行；官方 profile 安装、卸载、重装通过；UI 未测 |
| 白板 | 真实 DSH 的四个工具注册并完成创建/读回；客户端仍调用已移除的 slots.inject，需适配 |
| 绘图 | 原版 dsh-diagram 0.6.1 被固定宿主拒绝；T81 的 `0.6.1-sand-table.1` 通过官方 profile 安装、试验及重装 |
| 运行边界 | Web 压缩器位于隔离 Agent preset，不能依赖 root compaction；实验 plugin: 记录不能承诺跨版本无损 |
| UI/模型 | Mac 基础 DSH 界面渲染通过，后续连接超时；组合 UI、真实模型、Desktop 和实际压缩/搜索未测 |

下表的“候选”保留初查背景，当前采用与适配范围以以上固定版本结果及 ADR 的接口/源码哈希为准。

## 证据等级

- 文档：确认有公开能力说明，不代表目标版本可用。
- 静态：检查精确包/源码及接口，记录版本或提交。
- 宿主：在固定版本的真实 DSH 安装、加载、调用与重启通过。
- 场景：人与 Agent 完成具体跨插件工作流；记录模型、资源与异常测试。

等级不可跳跃；fixture 测试记为 fixture，不能写宿主或场景通过。T77 填写锁定版本、来源、包完整性、运行命令和结果。

## 能力选择

| 能力 | 优先复用 | 现有证据 / 本轮选择 | 缺失集成 / 责任 |
|---|---|---|---|
| 加载、生命周期、组合 | DSH profile/bundle/Cordis | 官方架构文档；采用宿主机制 | T77 固定版本，T82 发布组合 |
| 会话记录/持久化 | DSH session、session-persistence 及其 JSONL provider | 官方接口文档；采用 | T79 绑定事实与重连，不建聊天库 |
| 会话状态视图 | session-projection 与控制接口 | 官方投影文档；采用，需核对目标包 | T77/T79 注册与恢复验证 |
| 上下文计量/压缩 | token-meter、compaction-basic、tool-result-pruner | 官方 compaction 文档；默认优先 | T80 提供空间语义，测试压缩后可追溯 |
| 上下文观察 | bowenliang123/dsh-context | 作者文档确认 Context/Fleet 等入口；候选 | T77 验证兼容性，不复制其 dashboard |
| 替代压缩策略 | ranxianglei/billion-context | 作者文档有 DSH 安装路径；可选候选 | 单独 profile 比较，核查默认压缩器启停与恢复；不采信倍率承诺 |
| 消息编辑/失败重试 | @linxin666/dsh-chat-recovery | 作者包说明为分叉后重提最后消息；可选候选 | 不承担整个工作区恢复；T77 核对目标版本是否已有同等能力 |
| 网络搜索/读取 | DSH ctx.web + search/fetch providers + tool-web | 官方接口文档；采用 | 选定可用 provider；凭据由宿主管理 |
| 文件/进程/远程运行 | DSH fs/subprocess/jobs/MCP 对应能力 | 官方能力目录；具体 provider 待验证 | T77 核对；业务插件管理任务语义 |
| 可编辑绘图 | hanzhangzzz/dsh-diagram | 上游 0.6.1、Excalidraw 0.18.1，T81 兼容制品在 DSH 0.2.2-rc.1 实测 | 组合安装与整板导出见 T82 |
| 其他图形候选 | Jegozhou/dsh-excalidraw | 目录发现；本轮未取得足够作者源码证据 | 暂不选为默认，不把目录评语当验收 |
| 结构化总览画布 | 当前 React Flow 12.12.0 实现 | 本仓库已有固定依赖与测试 | 先保留，T78/T82 纳入提供者与组合 |
| 白板原生文档 | 当前 kernel SQLite/命令/历史 | 本仓库已有实现 | T78 包装成默认提供者，不先重写数据 |
| 非会话通用存储 | DSH storage-domain + JSON/SQLite providers | 官方存储文档；候选底座 | 先核对事务、版本和历史语义，不因名称相同强迁移 |
| 文档/表格/PDF/媒体/导出 | 已有组件与外部业务插件 | 当前卡片有不同实现与候选库，不能统称现成 DSH 插件 | 各卡先做复用审计；通过资源契约接入 |

## 初查时的适配缺口（历史记录）

1. 当前 `workbench/dsh-plugin/package.json` 声明 `>=0.2.1-rc.2 <0.3.0`，不是实测版本矩阵。dsh-diagram 文档列出的验证版本与此不同，不能直接宣布可用或擅自放宽 engines。T77 必须选择一个两端实测的组合；若没有，T54 记录需适配的接口与范围。
2. dsh-diagram 0.6.1 文档说明图形正文为 Excalidraw scene；会话分叉/导出不包含其 sidecar；该版本拒绝图片、iframe/embeddable 等内容。整板多媒体与独立副本能力不能由它的“有画布”推导。
3. dsh-context 主要提供上下文与 Agent 状态观察界面，不代表已公开可供 Sand Table 任意嵌入的 React 组件。通过公开 slot/service 集成，缺口写适配。
4. 当前 tasks.js/pendingTasks 为内存映射，client.js 用轮询转发事件；board/main.tsx 仍负责旧产物写入。T76 只移除普通回复自动落板，恢复与服务侧接收由 T79 完成。
5. 当前选区转换会按 objectId 去重，缺少完整展示坐标与布局版本；T80 保留 presentation 身份，不把正文去重扩展到空间信息。
6. 现有 PR #99/#100 的绑定和数据包工作继续维护原白板提供者；不得在其中提前加入 DSH 插件加载器、第二套运行服务或无契约的资源字段。

## T77 验证记录必须包含

| 项 | 要记录的事实 |
|---|---|
| 组合 | DSH 精确发布版本/提交、Node/系统、profile、每个包版本及完整性 |
| 安装 | 隔离目录、构建/安装命令、发布包是否自足、是否依赖仓库外相对文件 |
| 接口 | 目标发布源码位置、注入服务、slots、Session 事件/投影/流与能力协商 |
| 能力 | 加载、读取、编辑、回复、产物、卸载、重装、Host 重启分别通过/失败/未测 |
| 状态归属 | 会话、作品、引用、缓存的提供者与存储位置；是否随分叉/导出携带 |
| 模型与权限 | 真实模型/脚本分别标明；使用何种已授权配置，不导出凭据 |
| 结论 | 默认/可选/需适配/不采用；失败证据、改动范围和复测入口 |

## 来源

- [DSH 架构与 profiles/bundles](https://deepseek-harness.github.io/deepseek-harness/en/reference/)
- [DSH 能力服务目录](https://deepseek-harness.github.io/deepseek-harness/en/reference/capability-services)
- [DSH 会话持久化](https://deepseek-harness.github.io/deepseek-harness/en/reference/subsystems/persistence)
- [DSH Session projections](https://deepseek-harness.github.io/deepseek-harness/en/reference/subsystems/session-projection)
- [DSH compaction 插件组](https://github.com/deepseek-ai/deepseek-harness/tree/master/packages/compaction)
- [DSH Web](https://deepseek-harness.github.io/deepseek-harness/en/reference/subsystems/web)
- [DSH UI slots](https://deepseek-harness.github.io/deepseek-harness/en/reference/subsystems/slots)
- [DSH storage](https://deepseek-harness.github.io/deepseek-harness/en/reference/subsystems/storage)
- [dsh-context](https://github.com/bowenliang123/dsh-context)
- [billion-context](https://github.com/ranxianglei/billion-context)
- [dsh-chat-recovery 作者包说明](https://www.npmjs.com/package/@linxin666/dsh-chat-recovery)
- [dsh-diagram 作者文档](https://github.com/hanzhangzzz/dsh-diagram)

以上网页可能滚动更新。T77 的精确包与源码记录才是后续实现的 API 依据，不能用本表里的未锁定网页证明某个发布版本支持某方法。

### 2026-11-17 槽位证据更正

ADR 0008 的原判断只查看 SlotCore，遗漏 renderer 提供的 SlotRegistry。后者在同一固定版本中提供公开 slots.inject(key, callback)，现有白板与 dsh-context 的调用无需因此改写。verify-api 同时核对两层发布源码；原始 client-api.json 另存为 client-api-2026-11-16.json，保留更正过程。静态接口匹配仍不计组合界面通过。

### 2026-11-20 绘图提供者复测

Linux Node 24.22.3、Chromium 153、DSH Web `0.2.2-rc.1`、pnpm 10.32.1。通过 `dsh-plugin/drawing/prepare.mjs` 从固定上游 npm 制品生成 `0.6.1-sand-table.1`，完整性及来源同 ADR 0005。`dsh-plugin/drawing/verify.mjs` 在临时 profile 用 DSH CLI 安装和卸载，运行真实绘图编辑器、宿主、白板服务和白板数据库。

通过：生成图稿、由精确引用打开 Chromium 编辑器、手动输入标签、DSH 工具读回新版本、按版本修改、拒绝过期写入、白板交付引用、图稿可编辑导入、会话分叉隔离、删除副本、重启、停用时保留白板引用、重新安装恢复。Agent 工具调用由脚本驱动。真实模型、从 DSH 侧栏打开可安装组合、整板组合导出由后续卡验收。

### T82 组合安装与恢复验证

Linux、Node 24.22.3、DSH Web `0.2.2-rc.1`。预构建组合安装到隔离 profile，从空目录启动。Chromium 打开实际 DSH 侧栏和安装前已保存的白板，下载完整组合并重新导入。恢复的资源指向独立图稿，修改副本后原图保持原版本。另测引用清单、停用或旧版本导致完整导出失败，以及工作台卸载重装后的作品保留。组合格式独立于 T25 白板格式。

跨源浏览器测试用 DSH 执行脚本夹具验证框选两份实验证据和一张图、执行中关闭页面后恢复同一任务、读取提交时图稿版本和最新交付引用、无重复任务或产物。真实模型、macOS 和 Windows 安装、DSH Desktop 仍待实机验证。

## 2026-12-13 视角组件选型

复用工作台 React 19.3.0、React Flow 12.12.0、原生 SVG、已有 Dagre 1.1.8 分层布局、T40 的槽读取和订阅、T48 的表格计算及命令历史。关系图按中心扩展，图表联动基于同一源表。这里需要在明确绑定的对象集合内按身份联动和拆合。现有绘图插件的外部文档不接管这些对象。空间示意使用可旋转的正交投影，无新增插件或 CAD 导入。脚本扩展仍按交付契约第 6 节隔离。外部交互和图示参考见[设计参考](09-composable-views.md#设计参考)，没有引入第三方编辑器或新增依赖。
