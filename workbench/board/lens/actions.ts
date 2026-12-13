import type { Command } from "../../kernel/index.ts";
import type { ViewProps, useViewRuntime } from "../views/registry.tsx";
import { makeLens, sourceEdit, sceneOf, pinCommand } from "./model.ts";
export function lensActions(
  { object, workspaceId, bindings, presentation }: ViewProps,
  runtime: NonNullable<ReturnType<typeof useViewRuntime>>,
) {
  const objectId = object.id;
  const requireLens = () => {
    if (
      runtime.store.workspaceId !== workspaceId ||
      runtime.store.cache.objects.get(objectId)?.deleted !== false ||
      runtime.store.cache.boardId !== presentation.boardId
    )
      throw Error("视角已离开当前白板。");
    const latest = runtime.store.cache.objects.get(objectId);
    if (
      latest?.version !== object.version ||
      object.migrationError ||
      latest.type !== "base.lens"
    )
      throw Error("视角已变化，请核对后重试。");
  };
  const lens: ViewProps["lens"] =
    object.type === "base.lens"
      ? {
          async addBoard() {
            const result = await bindings.read("subjects", { limit: 200 });
            requireLens();
            const ids = new Set(result.items.map((n) => n.id));
            const commands: Command[] = [];
            for (const p of runtime.store.cache.presentations.values()) {
              if (
                p.boardId !== presentation.boardId ||
                p.deleted ||
                ids.has(p.objectId)
              )
                continue;
              const o = runtime.store.cache.objects.get(p.objectId);
              if (!o || o.deleted || o.type === "base.lens") continue;
              ids.add(o.id);
              commands.push({
                op: "relation.create",
                kind: "base.observes",
                sourceId: objectId,
                targetId: o.id,
                expectedSourceVersion: object.version,
                expectedTargetVersion: o.version,
              });
            }
            if (result.nextCursor || ids.size > 200)
              throw Error("本板内容超过 200 项，请框选一部分创建视角。");
            if (!commands.length)
              throw Error("没有更多对象。先在白板上放入表格或其他组件。");
            await runtime.call("app_edit", { workspaceId, commands });
          },
          async compare(config, label) {
            const result = await bindings.read("subjects", { limit: 200 });
            requireLens();
            if (
              result.nextCursor ||
              result.items.some((n) => n.unavailable || n.migrationError)
            )
              throw Error("部分来源不可用，请先核对观察范围。");
            const siblings = [
              ...runtime.store.cache.presentations.values(),
            ].filter(
              (p) =>
                !p.deleted &&
                p.boardId === presentation.boardId &&
                p.parentId === presentation.parentId,
            );
            let x = presentation.x + presentation.width + 36;
            const y = presentation.y;
            for (const p of siblings.sort((a, b) => a.x - b.x)) {
              if (
                p.x < x + 560 &&
                p.x + p.width > x &&
                p.y < y + 412 &&
                p.y + p.height > y
              )
                x = p.x + p.width + 36;
            }
            const commands = makeLens(
              presentation.boardId,
              x,
              y,
              result.items,
              label,
              config,
              presentation.parentId,
            );
            await runtime.call("app_edit", { workspaceId, commands });
          },
          async selectSubject(id, version, rowKey) {
            requireLens();
            if (!runtime.selectSubject) throw Error("请在白板上选择来源。");
            await runtime.selectSubject(presentation.id, {
              objectId: id,
              version,
              rowKey,
            });
          },
          async pin(id, version, row, mode, point) {
            const result = await bindings.read("subjects", { limit: 200 });
            requireLens();
            const source = sceneOf(result, object.data).nodes.find(
              (n) => n.source.id === id && n.row === row,
            )?.source;
            if (!source || mode !== object.data.layout)
              throw Error("请回到当前视角重试。");
            await runtime.call("app_edit", {
              workspaceId,
              commands: [pinCommand(source, version, row, mode, point)],
            });
          },
          async writeCell(id, version, row, column, value) {
            const result = await bindings.read("subjects", { limit: 200 });
            requireLens();
            const source = sceneOf(result, object.data).nodes.find(
              (n) =>
                n.source.id === id && n.row === row && n.editable === column,
            );
            if (!source) throw Error("这项已离开当前视角或不能修改。");
            await runtime.call("app_edit", {
              workspaceId,
              commands: [
                sourceEdit(source.source, version, row, column, value),
              ],
            });
          },
        }
      : undefined;
  return lens;
}
