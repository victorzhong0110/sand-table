// 从仓库根运行。全部数据只写到新建的临时工作空间。
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startLocal } from "../../workbench/local/service.ts";
import { resultData } from "../../workbench/board/data-client/results.ts";
import { V3Store } from "../../workbench/board/data-client/store.ts";
import { toBoard } from "../../workbench/board/data-client/adapter.ts";
const dir = mkdtempSync(join(tmpdir(), "sand-tour-"));
const workspaceId = "tour-check";
const config = {
  workspaces: [],
  sessionFile: join(dir, "connection.json"),
  workspaceDir: join(dir, "spaces"),
  workspaceId,
};
let service;
async function call(name, args = {}) {
  const res = await service.callTool(name, args);
  if (res.isError) throw Error(name + " · " + res.content[0]?.text);
  return resultData(res);
}
const steps = [
  ["检索论文", "检索用 3 秒，和读取笔记同时开始。"],
  ["读取笔记", "读笔记用 2 秒，早 1 秒结束，仍要等检索。"],
  ["生成摘要", "第 3 秒开始生成，再用 4 秒，共 7 秒。"],
];
try {
  service = await startLocal(config);
  const boardId = (await call("sand_status")).homeBoardId;
  const initial = await call("sand_edit", {
    commands: steps.flatMap(([title, body], i) => [
      {
        op: "object.create",
        type: "base.note",
        ref: "n" + i,
        title,
        data: { body },
      },
      {
        op: "presentation.create",
        ref: "p" + i,
        objectId: "@n" + i,
        boardId,
        x: 80 + i * 315,
        y: 100,
      },
    ]),
  });
  const original = [0, 1, 2].map((i) => initial.created["n" + i]);
  // 刻意打乱关系写入顺序，检验读取者能否只依赖 order 复原。
  const tour = await call("sand_edit", {
    commands: [
      {
        op: "object.create",
        type: "base.tour",
        ref: "tour",
        title: "为什么要等七秒",
        data: { purpose: "找出汇合前最慢的一步。" },
      },
      { op: "presentation.create", objectId: "@tour", boardId, x: 80, y: 400 },
      ...[2, 0, 1].map((i) => ({
        op: "relation.create",
        kind: "base.tour_stop",
        sourceId: "@tour",
        targetId: original[i],
        attributes: {
          order: i + 1,
          title: steps[i][0],
          explanation: steps[i][1],
        },
      })),
    ],
  });
  assert(tour.historyId);
  const id = tour.created.tour;
  async function inspect(expected) {
    const store = new V3Store(call);
    await store.load(boardId, { workspaceId });
    const board = toBoard(store.cache, {
      boardId,
      workspaceId,
      view: {
        id: "inspect",
        spaceId: boardId,
        camera: { x: 0, y: 0, zoom: 1 },
        selection: [],
        updatedAt: 0,
      },
    });
    assert(
      original.every((k) => store.cache.objects.has(k)),
      "原对象应保留",
    );
    assert.equal(store.cache.objects.has(id), expected);
    const rows = board.objectRelations
      .filter((r) => r.source === id && r.kernelKind === "base.tour_stop")
      .sort((a, b) => a.attributes.order - b.attributes.order);
    assert.equal(rows.length, expected ? 3 : 0);
    if (expected) {
      assert.deepEqual(
        rows.map((r) => r.target),
        original,
      );
      assert.deepEqual(
        rows.map((r) => [r.attributes.title, r.attributes.explanation]),
        steps,
      );
    }
    console.log({
      stations: rows.length,
      legacyGuides: board.guides?.length,
      relationFields: Object.keys(rows[0] ?? {}),
    });
  }
  await inspect(true);
  const read = await call("sand_read", { ids: [id], include: ["relations"] });
  assert.equal(read.objects[0].relations.length, 3);
  console.log("模型可见关系字段", Object.keys(read.objects[0].relations[0]));
  await service.close();
  service = await startLocal(config);
  await inspect(true);
  await call("sand_history", { action: "undo" });
  await inspect(false);
  await call("sand_history", { action: "redo" });
  await inspect(true);
  console.log("三站导览写入、服务重启、单步撤销及重做通过。");
} finally {
  await service?.close();
  rmSync(dir, { recursive: true, force: true });
}
