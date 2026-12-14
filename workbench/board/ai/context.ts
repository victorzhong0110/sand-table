import type { Board } from "../data-client/model.ts";
import type { HostTaskRequest } from "../data-client/objects.ts";

export type AIScope = "board" | "selection";
export type AITarget = { objectId: string; version: number; title: string };

function selection(board: Board, viewId: string, scope: AIScope) {
  const view = board.views[viewId];
  if (!view) throw Error("白板视角尚未就绪，请稍后再试。");
  const selected = new Set(view.selection);
  const instances = board.instances.filter(
    (item) =>
      item.spaceId === view.spaceId &&
      (scope === "board" || selected.has(item.id)),
  );
  if (
    scope === "selection" &&
    (!selected.size || instances.length !== selected.size)
  )
    throw Error("选区为空或已变化，请重新选中要讨论的组件。");
  if (instances.length > 200)
    throw Error("一次最多讨论 200 个展示，请缩小选区。");
  return instances;
}

function targetsFor(board: Board, instances: Board["instances"]): AITarget[] {
  const objects = new Map(
    board.contentObjects.map((object) => [object.id, object]),
  );
  const targets = new Map<string, AITarget>();
  for (const instance of instances) {
    const id = instance.binding?.objectId ?? instance.objectId;
    const object = id ? objects.get(id) : undefined;
    if (!object || !Number.isInteger(object.version) || object.version < 1)
      throw Error("部分组件的内容版本尚未读到，请刷新白板后再试。");
    targets.set(object.id, {
      objectId: object.id,
      version: object.version,
      title: object.title,
    });
  }

  return [...targets.values()];
}

export function aiTargets(board: Board, viewId: string, scope: AIScope) {
  return targetsFor(board, selection(board, viewId, scope));
}

export function aiRequest(
  board: Board,
  viewId: string,
  scope: AIScope,
  text: string,
): HostTaskRequest {
  const instruction = text.trim();
  if (!instruction || instruction.length > 8000)
    throw Error("请填写 1–8000 字的请求。");
  const instances = selection(board, viewId, scope);
  const targets = targetsFor(board, instances);
  const { spaceId, region, subject } = board.views[viewId];
  return {
    boardId: spaceId,
    ...(board.workspaceId ? { workspaceId: board.workspaceId } : {}),
    instruction:
      instruction +
      "\n\n白板协作范围：" +
      JSON.stringify({ scope, viewId }) +
      "。先读白板和目标，核对版本后用白板工具操作。修改时检查版本，标明推测。禁止修改外部源码或运行外部任务。",
    targets: targets.map(({ objectId, version }) => ({ objectId, version })),
    selection: {
      scope,
      viewId,
      ...(scope === "selection" && region ? { region: { ...region } } : {}),
      ...(scope === "selection" && subject ? { subject: { ...subject } } : {}),
      presentationIds: instances.map(({ id }) => id),
    },
    contextVersion: board.contentRevision,
  };
}
