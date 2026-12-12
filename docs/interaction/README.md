# Sand Table 应该先教会人看懂一张图

2026-12-12 · 产品与仓库审查 · [审查基线 0e6bef4](https://github.com/victorzhong0110/sand-table/tree/0e6bef47020e7676992dfa5ab7239522297a0a8e) · [下一轮设计与验收](../kernel-v3/08-interaction.md) · [执行顺序](../kernel-v3/tasks/README.md)

**建议保留 v3，重做画布上的提问与讲解。** 下一次演示只需要三步。用户在自己的对象之间画一条线，白板就地解释这条线改变了什么。用户在解释到一半时动手修改，答案跟着新条件走。先证明人能更快看懂、能提出下一问，再恢复扩展组件的工作。

## 先试 45 秒

下载 [Sand-Table.html](Sand-Table.html)，用浏览器打开。样稿用本地规则计算，数据只在本页内。它展示交互假设，没有接模型、数据库或通用手写识别。

1. 点播放。A 检索论文用 3 秒，B 读取笔记用 2 秒。第 2 秒 B 完成，C 仍在等 A。第 3 秒 C 开始，4 秒后结束。
2. 先猜一下，把 B 从 2 秒拖到 1 秒，能省多少时间？左右拖动绿色的数字试试。B 更快了，总时间仍为 7 秒，白板会告诉你为什么。
3. 复位。拖动 B 的标题，排版变化，答案不变。再从 A 下方的蓝点画到 B，松手前可看到「B 等 A 完成」。答案变成 9 秒，两条原本重叠的时间条随即错开。
4. 播放中随时动手。用画笔绕 B 的中心画个圈，只解释 B。点虚线的 × 恢复并行，或按 ⌘Z / Ctrl+Z。点底部「这次提问包含什么？」核对语义。

这道题假定资源充足、时间已知、C 必须等待 A 与 B。另一种顺序 B → A 也用 9 秒，但开始时间、等待原因不同。只核对最终数字，会漏掉讲反因果的错误。

## 为什么项目能一直合并，却很难接近目标

我以 Git 跟踪的 536 个文件为清点范围，查看 299 个可达提交的历史分布、85 个主线提交、76 张任务卡的依赖和 19 个开放 issue 的边界。按启动、编辑、同步、模型读取、产物返回、重开路径重点读代码并跑测试。生成文件、历史文档、样例和每个测试没有逐行复核。这次评估关注产品和工程可交付性。

最近一批合并中，[#111](https://github.com/victorzhong0110/sand-table/pull/111) 交付宿主组合，#112–#120 相继覆盖表格、关系图、分析与联动、时间轴、批注、比较、交叉情境和媒体。每一项都可以在没有「画一下、问一句、看一遍、再改一下」的情况下验收通过。现有任务按组件划分，人的一次动作却要穿过画布、视图、内核、宿主和回复五处。这是我会优先改变的分工。现有证据不足以把停滞归因于某个编码模型的能力。

| 现场证据 | 用户会遇到什么 | 处置 |
|---|---|---|
| [FlowCanvas 的选区写回](../../workbench/board/canvas/FlowCanvas.tsx#L2604) 等 300 ms，期间处理动画回报、空选区和换板。未指定视图时，[内核](../../workbench/kernel/read.ts#L601)取最近更新的一份视图 | 刚指着 A 说「解释这个」，模型仍可能读到 B。另一个窗口也可能成为最近视图 | 首先让已绑定宿主在发问时锁定选择。外部 Codex 单独处理读取时点和视角，保留直接对话 |
| [选区行](../../workbench/kernel/read.ts#L1246)有身份，[展示行](../../workbench/kernel/read.ts#L1161)只有 ID、白板 ID 和标题。[DSH 组装器](../../workbench/server/host/artifacts.ts#L70)已经会校验版本、展示、祖先和关系 | 「左边那组」「上面这份副本」用默认模型读取很难可靠指明。把整板截成图片又会丢身份 | 让两条路径共用有边界的空间读取。提问包含用户指到的展示及确定关系，明确区分同一内容和不同位置 |
| [内置包](../../workbench/packs/base/index.ts#L1241)有导览和站点，[v2 导入器](../../workbench/kernel/legacy/import-v2.ts#L601)保留顺序、说明、依据。[界面适配器](../../workbench/board/data-client/adapter.ts#L637)仍输出空的旧 guides 和 explanations，实际对象与关系已在新字段中 | 保存的路线到不了旧播放器。[旧面板](../../workbench/board/GuidePanel.tsx#L53)还提示已退役工具，[兼容调用](../../workbench/board/data-client/legacy-calls.ts#L70)拒绝写回焦点。这部分旧入口在常用路径上也可能不可达 | 用 v3 关系直接生成当前站的讲解。冻结可核对的目标，播放只写页面状态。移除退役入口前先用迁移样例覆盖 |
| [旧镜头逻辑](../../workbench/board/canvas/FlowCanvas.tsx#L1013)把所有站点合在一个集合里，再取画布遇到的第一个目标 | 即便补上数组，第二站仍可能把镜头送回第一站 | 当前步按顺序和展示定位。目标已经可见就别动镜头。人一碰立即停 |
| [连线交互](../../workbench/board/canvas/FlowCanvas.tsx#L1174)松手后先后查询两次类型，再开关系对话框。[适配器](../../workbench/board/data-client/adapter.ts#L1068)可填入「在白板上建立的关系」作依据 | 笔迹不能立即表达等待关系。对于「支持」关系，这句话也没有说明证据 | 先画临时线，提供带方向的自然语言预览。技术上允许的关系由类型约束筛选。需要依据的关系不能用通用文案代填 |
| [工作台外壳](../../workbench/board/CanvasShell.tsx)、[工具箱](../../workbench/board/Toolbox.tsx)、[AI 面板](../../workbench/board/ai/WhiteboardAI.tsx)各自掌握部分界面。1440×900 空板显示常驻工具、路径和空板提示，开启设置并选中对象可同时占用两侧 | 面板会遮住正在讨论的对象。窄屏更难一边操作一边读解释 | 首屏留创作、笔和撤销。长组件列表按需展开。选中显示就近操作，显式打开属性才展开检查器。长对话保留在已有宿主 |
| [绘图接入](../adr/0005-design-and-export.md)管理可编辑图形资源。[宿主组合](../../workbench/dsh-plugin/README.md)有安装和资源生命周期 | 能进绘图编辑器，仍不能在现有便签上画圈问一句 | 外部编辑器继续管理作品。主画布新增轻量临时笔迹，落笔不必启动插件或请求模型 |

### 一份真实导览分别能读到什么

先在根目录 `npm run build`，再运行 `node --experimental-strip-types docs/interaction/check-tour.mjs`。[检查脚本](check-tour.mjs)使用隔离的本地工作台，先放三张便签，再一次写入导览、展示和按 3、1、2 顺序插入的三条站点关系。重启服务后按 order 恢复为 1、2、3。一次撤销只移除导览及三站，原便签保留，重做可恢复。

| 路径 | 实际结果 |
|---|---|
| 新界面数据 `objectRelations` | 3 站，标题、顺序和说明正确。[关系转换](../../workbench/board/data-client/adapter.ts#L393)仍未保留原行的版本和证据字段 |
| 旧界面数据 `guides` | 0 条。保存和重启都不会使它出现 |
| 默认模型 `sand_read` | 能看到 3 条关系，只有 id、kind、direction、otherId、otherTitle、status、basis，无法据此重建各站的先后和字幕 |

再看[连线映射](../../workbench/board/data-client/adapter.ts#L605)，它用一个对象 ID 映射一份展示，同一对象出现多次时后者会覆盖前者。讲解必须沿本次选中的展示定位。这个问题和 300 ms 的选区延后是两件事。

### 哪些值得保留

| 范围 | 处理与理由 |
|---|---|
| [内核](../../workbench/kernel/)、[包](../../workbench/packs/)、[资源](../../workbench/resources/) | 保留 SQLite、命令事务、单步撤销、对象与展示分离、迁移、来源、版本检查。举例说，同一段代码在两张板上各出现一次，移动本板展示不该改掉另一个人的布局。这正是空间交流需要的语义 |
| [本机服务](../../workbench/local/)、[模型工具](../../workbench/server/)、[宿主](../../workbench/dsh-plugin/)、[桌面端](../../desktop/) | 保留独立空板、同机 Codex、DSH 会话与 Windows 壳，按宿主能力展示入口。普通问答留在会话，写入作品需明确意图。继续支持不接 AI 使用 |
| [画布](../../workbench/board/canvas/)与[视图](../../workbench/board/views/) | 先留 React Flow 的节点、结构、相机、键盘、布局和表单。逐步拆开手势、临时图层、选择同步、讲解播放。当前 FlowCanvas 约 2,800 行，入口 main 约 1,700 行。先把这条用户路径拆清楚，避免全量换引擎造成迁移风险 |
| [加载与构建](../../workbench/scripts/build-host.ts#L32) | 这次主画布 HTML 压缩后 317,962 字节，距上限 320,000 只余 2,038。播放器和笔迹工具按[已有资源表](../../workbench/core/component-resources.ts)拆包。检查离线、宿主恢复和首用延迟，保留原体积检查 |
| [测试](../../workbench/tests/)、[设备验收](../kernel-v3/tasks/T69-release-acceptance.md) | 自动化适合找错位、丢失、重复保存和视角错误。另测真人能否看懂、能否打断及能否在新题上举一反三。录屏、工具输入输出与观察记录要能互相核对 |
| [旧 Research OS](../LEGACY_RESEARCH_OS.md) | 已隔离到 legacy/research-os，保留源码、锁文件和单独命令。根启动、构建和测试都落在工作台。历史设计只供追溯 |

## 两轮可复测的交互采样

执行 `npm run test:interaction`。详情见[脚本](../../workbench/tests/interaction.ts)。Node 24.24.0，Linux，无头 Chromium 158.0.8127.0，1440×900，临时工作空间，每档在同一块板增量铺设便签。每档 3 次、每次 54 步，水平 72 px、垂直 36 px，交替方向。单次脚本时长包括自动化往返。读取用本机服务的真实工具处理函数，未经过语言模型或远程网络。

| 便签数 | 实际挂载 | 每次拖动耗时中位数，第一轮 / 第二轮 | B 切 A 后首次读到 A，第一轮 / 第二轮 | 重载偏差 |
|---:|---:|---:|---:|---:|
| 12 | 12 | 901 / 900 ms | 535 / 297 ms | 0 px |
| 200 | 200 | 1,662 / 1,799 ms | 604 / 311 ms | 0 px |
| 201 | 20 | 957 / 919 ms | 324 / 292 ms | 0 px |
| 600 | 20 | 911 / 1,949 ms | 322 / 388 ms | 0 px |

- **选择读回**。先确认 B 已被读到，再点 A。8 次立即调用 `sand_context` 均未命中 A。之后每约 25 ms 查询，首次读到 A 约需 292–604 ms，包含调度和轮询时间。代码确有 300 ms 延后写，不能据此推算真实模型答错的比例。`sand_context` 还会推进该调用者的最近编辑游标，产品不应拿它做高频轮询。
- **拖动正确性**。24 次写回都是一个展示版本，逐次水平与垂直位移正确，8 次重开均准确。帧采样没有看到被测卡片或工具箱脱离 DOM。最初探索时曾在 600 项下看到一次松手 750 ms 后偏差约 80.5 px，当时缺少落盘对照，后续未复现。另一次旧脚本使位移累积，邻卡遮住点击位置，已修正夹具。两种现象分开保留。
- **性能**。各组最差的一次帧回调间隔 P95 为 16.7–16.8 ms。200 和 201 的耗时差吻合[超过 200 才按视口渲染](../../workbench/board/canvas/FlowCanvas.tsx#L2693)的边界。第二轮 600 项与其他检查有并发，时长波动明显。这些数字不能换算成触笔延迟。下一次应在同一台目标机控制负载，分开统计输入到绘制、渲染提交和落盘，记录 React 提交与长任务，比较固定阈值、可见比例和保持现状三组。
- [原性能测试](../../workbench/tests/performance.ts#L103)测导入后打开**空板**到标题可见，变量名 firstPaintMs。本次一次观察为 838 ms，索引 120 份文件、略过 383 份。它能发现冷启故障，无法为跟手感背书。另一个待验证点是 [routeIds](../../workbench/board/canvas/FlowCanvas.tsx#L1016) 每次渲染重建，使后面的 memo 依赖变化。先采剖面再处理。

## 验证与仓库状态

| 已执行 | 范围和结果 |
|---|---|
| 基线工作台、整理后的工作台 | 构建、格式、类型、542 项单元与集成测试通过，跳过 0 项。固定外部仓库为 [clsx](https://github.com/lukeed/clsx/tree/925494cf31bcd97d3337aacd34e659e80cae7fe2) 和 [huggingface_hub](https://github.com/huggingface/huggingface_hub/tree/bb2ef7579c3d2dc2eb49b16ccf15a070fe5b7023) |
| 浏览器和交付 | browser、host、blank、local、reopen、full、performance 七组通过。桌面端 5 项 Node 测试通过。固定 DSH 0.2.2-rc.1 安装、工作空间保留、导出导入、停用与重装脚本通过 |
| 仓库清理 | [#121](https://github.com/victorzhong0110/sand-table/pull/121) 修订同机 Codex 验收、会话目录权限及退役工具检查。[#122](https://github.com/victorzhong0110/sand-table/pull/122) 统一命令、隔离旧工程、增加测量。两项均已合并。旧前端单独类型检查、构建已过 |
| issue | [#68](https://github.com/victorzhong0110/sand-table/issues/68) 导入器已交付并复核 35 个相关测试，已关闭。[#28](https://github.com/victorzhong0110/sand-table/issues/28) 重开体验、[#29](https://github.com/victorzhong0110/sand-table/issues/29) 闪烁等待真机。其余按 [#34](https://github.com/victorzhong0110/sand-table/issues/34) 的专题保留，部分合并的功能与整体完成分开判断 |
| 样稿 | 先安装工作台依赖，准备 Chromium，执行 `node docs/interaction/check-demo.mjs`。可用 CHROMIUM_PATH 指定浏览器。覆盖 320、390、768、1280、1440 五档宽度，含键鼠、模拟触控、圈选、连线、时长、撤销、打断与减少动效。样稿独立于产品构建 |
| 尚无证据 | 实体 Mac 触控板、iPad 和 Pencil、实际 Codex/DSH 模型理解、真实用户学习成效、Windows 安装包和旧后端联调。没有据此宣布达到 Apple 的手感或完成真人验收 |

下一步从 [T86](../kernel-v3/tasks/T86-selection-snapshot.md) 开始。三张实施卡共用[同一个验收场景](../kernel-v3/08-interaction.md)，目标是让人直接在原板上问、看、改。
