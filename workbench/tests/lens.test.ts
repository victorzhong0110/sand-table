import assert from "node:assert/strict";
import { mkdtempSync, rmSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import {
  applyCommands,
  createRegistry,
  syncPacks,
  openWorkspaceDb,
  readBindings,
  readView,
  context,
  setView,
  undo,
  type BindingItem,
  type Command,
} from "../kernel/index.ts";
import { builtinPacks } from "../packs/index.ts";
import { layout, W, H } from "../board/lens/geometry.ts";
import {
  compileMarks,
  sceneOf,
  sourceEdit,
  pinCommand,
  trace,
  makeLens,
  modes,
  type Mode,
} from "../board/lens/model.ts";

function setup(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), "sand-views-"));
  const db = openWorkspaceDb(join(dir, "test.db"), {
    create: true,
    workspaceId: "view-test",
  });
  t.after(() => {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const registry = createRegistry();
  for (const p of builtinPacks) registry.registerPack(p, "builtin");
  const actor = { id: "test", kind: "human" } as const;
  syncPacks(db, registry, actor);
  const edit = (commands: Command[]) =>
    applyCommands(db, registry, { actor, commands });
  const read = (objectId: string, ids?: string[]) =>
    readBindings(db, registry, { objectId, slot: "subjects", ids });
  return { db, edit, read, actor, registry };
}
const make = (ref: string, type = "base.note", title = ref): Command => ({
  op: "object.create",
  type,
  title,
  ref,
});
const link = (
  sourceId: string,
  targetId: string,
  kind = "base.related",
): Command => ({ op: "relation.create", sourceId, targetId, kind });

test("仅返回观察范围内的可见关系，区分同名实例、定义和所属，追踪支持循环和反向", (t) => {
  const { edit, read, db, actor } = setup(t);
  const { created: c } = edit([
    make("board", "base.board"),
    make("a", "base.note", "A 型"),
    make("b", "base.note", "A 型"),
    make("design"),
    make("outside"),
    ...makeLens(
      "@board",
      0,
      0,
      ["a", "b", "design"].map((id) => ({ id: "@" + id })),
      "视角",
      { layout: "path" },
    ),
    link("@a", "@design", "base.instance_of"),
    link("@b", "@design", "base.instance_of"),
    link("@outside", "@a"),
    link("@a", "@b"),
    link("@b", "@a"),
    {
      op: "relation.create",
      kind: "base.belongs_to",
      sourceId: "@a",
      targetId: "@design",
      attributes: { label: "安装在" },
    },
  ]);
  const r = read(c.lens);
  assert.equal(r.items.length, 3);
  assert.equal(r.links?.edges.length, 5);
  assert.equal(
    r.links?.edges.find((e) => e.kind === "base.belongs_to")?.label,
    "安装在",
  );
  assert.equal(read(c.lens, [c.a, c.b]).links?.edges.length, 2);
  assert.throws(() => read(c.lens, [c.outside]), /绑定/);
  assert.throws(() => read(c.a));
  const scene = sceneOf(r, {});
  assert.equal(scene.nodes.filter((n) => n.label === "A 型").length, 2);
  assert.equal(scene.nodes.find((n) => n.id === c.a)?.category, "design");
  assert.notEqual(scene.nodes.find((n) => n.id === c.b)?.category, "design");
  assert.equal(trace(scene.edges, c.a, false).found.size, 3);
  assert.equal(trace(scene.edges, c.design, false).found.size, 1);
  assert.equal(trace(scene.edges, c.design, true).found.size, 3);
  assert.equal(sceneOf(r, { relation: "base.instance_of" }).edges.length, 2);
  assert.equal(layout(scene, { layout: "path" }).places.length, 3);
  edit([{ op: "object.delete", id: c.b }]);
  const less = sceneOf(read(c.lens), {});
  assert.equal(less.nodes.length, 2);
  assert.ok(less.warnings.length);
  assert.equal(less.edges.length, 2);
  undo(db, actor);
  assert.equal(read(c.lens).links?.edges.length, 5);
});

test("自由排布只更新观察关系，切换视角不串位。并排视角沿用绑定样式但独立保存", (t) => {
  const { edit, read, db, actor } = setup(t);
  const { created: c } = edit([
    make("board", "base.board"),
    make("s"),
    make("lens", "base.lens"),
    {
      op: "relation.create",
      ref: "obs",
      kind: "base.observes",
      targetId: "@s",
      sourceId: "@lens",
      attributes: { group: "技术", paint: "#589a82" },
    },
  ]);
  const old = read(c.lens).items[0];
  const cmd = pinCommand(old, old.observation!.version, undefined, "free", {
    x: 74,
    y: 97,
  });
  edit([cmd]);
  assert.throws(() => edit([cmd]));
  const scene = sceneOf(read(c.lens), {});
  assert.equal(scene.nodes[0].paint, "#589a82");
  assert.equal(scene.nodes[0].category, "技术");
  assert.equal(layout(scene, { layout: "free" }).places[0].x, 74);
  assert.notEqual(layout(scene, { layout: "path" }).places[0].x, 74);
  const {
    created: { lens: copy },
  } = edit(
    makeLens(c.board, 600, 0, read(c.lens).items, "副视角", { layout: "free" }),
  );
  assert.notEqual(read(copy).items[0].observation?.id, c.obs);
  undo(db, actor);
  undo(db, actor);
  assert.deepEqual(read(c.lens).items[0].data, old.data);
  assert.notEqual(
    layout(sceneOf(read(c.lens), {}), { layout: "free" }).places[0].x,
    74,
  );
  assert.throws(() =>
    makeLens(c.board, 0, 0, Array(199).fill(old), "越界", {}),
  );
});

const table: BindingItem = {
  id: "data",
  title: "样点",
  type: "base.table",
  version: 3,
  typeVersion: 1,
  source: null,
  data: {
    columns: [
      { key: "site", label: "站点", type: "text" },
      { key: "t", label: "温度", type: "number" },
      { key: "h", label: "高度", type: "number" },
    ],
    rows: [
      { key: "one", cells: { site: "河口", t: -5, h: 22 } },
      { key: "two", cells: { site: "山谷", t: 9, h: 98 } },
      { key: "three", cells: { site: "河口", h: 12 } },
    ],
  },
};
test("逐行、缺失、外接筛选、公式和图元共用同一批行。派生量不能写回", () => {
  const r = { revision: 3, nextCursor: null, items: [table] };
  const plain = sceneOf(r, { value: "t" });
  const view = sceneOf(r, { formula: "[t] * 2" });
  assert.equal(plain.nodes[0].editable, "t");
  assert.equal(plain.nodes[2].amount, undefined);
  assert.ok(plain.warnings.length);
  assert.notEqual(plain.nodes[0].id, plain.nodes[2].id);
  assert.equal(view.nodes[0].editable, undefined);
  assert.equal(view.nodes[0].amount, -10);
  assert.equal(view.nodes[0].id, plain.nodes[0].id);
  const mark = compileMarks([
    { shape: "circle", w: "[h] / 2", x: "[$value]+12" },
  ])[0](view.nodes[0]);
  assert.equal(mark.w, 11);
  assert.equal(mark.x, 2);
  assert.throws(() => compileMarks([{ shape: "rect", x: "window.alert()" }]));
  const filtered = sceneOf(
    {
      ...r,
      items: [
        {
          ...table,
          tableFilters: [
            { id: "filter", data: { column: "h", op: "gt", value: 50 } },
          ],
        },
      ],
    },
    {},
  );
  assert.deepEqual(
    filtered.nodes.map((n) => n.row),
    ["two"],
  );
  assert.equal(sceneOf(r, { rows: false }).nodes[0].id, "data");
  assert.equal(
    layout(plain, { layout: "plot", x: "t", y: "h" }).places.length,
    2,
  );
  for (const key of Object.keys(modes) as Mode[]) {
    const draw = layout(plain, { layout: key, spread: 1 });
    for (const p of draw.places) {
      assert.ok(Number.isFinite(p.x) && Number.isFinite(p.y));
      if (p.callout)
        assert.ok(
          p.callout.x < W && p.callout.y <= H - 12 && p.callout.y >= 12,
        );
    }
  }
  assert.throws(() => sourceEdit(table, 2, "two", "t", 12));
  assert.throws(() => sourceEdit(table, 3, "two", "site", 12));
  assert.throws(() => sourceEdit(table, 3, "two", "t", NaN));
  assert.throws(() => sourceEdit(table, 3, "bad", "t", 12));
  assert.equal(sourceEdit(table, 3, "two", "t", 12).op, "object.update");
});

test("指给 AI 的行须属于选中展示所观察的对象，换版本或换选区后旧的细节失效", (t) => {
  const { edit, actor, db } = setup(t);
  const { created: c } = edit([
    make("board", "base.board"),
    make("lens", "base.lens"),
    make("other"),
    make("anotherBoard", "base.board"),
    {
      op: "object.create",
      type: table.type,
      title: table.title,
      ref: "t",
      data: table.data,
    },
    {
      op: "presentation.create",
      ref: "p",
      objectId: "@lens",
      boardId: "@board",
      x: 0,
      y: 0,
      width: 560,
      height: 412,
    },
    link("@lens", "@t", "base.observes"),
  ]);
  const select = { viewId: "a", boardId: c.board, selection: [c.p] };
  const subject = { objectId: c.t, version: 1, rowKey: "two" };
  const chosen = () => context(db, actor, "a").selection[0];
  setView(db, select, 1);
  const revision = context(db, actor, "a").revision;
  const region = { revision, left: 0, top: 0.2, right: 1, bottom: 0.6 };
  for (const invalid of [
    { region, subject },
    { region, boardId: c.anotherBoard },
    { region, selection: [] },
    { region: { ...region, revision: revision - 1 } },
    { region: { ...region, right: 0 } },
    { region: { ...region, top: -1 } },
    { region: { ...region, bottom: NaN } },
  ]) {
    assert.throws(() => setView(db, { ...select, ...invalid }, 1));
  }
  setView(db, { ...select, region }, 1);
  assert.deepEqual(chosen().region, region);
  assert.equal(context(db, actor, "a").revision, revision);
  setView(db, { ...select, viewId: "b", region }, 1);
  assert.throws(() =>
    setView(db, { ...select, subject: { objectId: c.other, version: 1 } }, 1),
  );
  assert.throws(() =>
    setView(db, { ...select, subject: { ...subject, rowKey: "lost" } }, 1),
  );
  setView(db, { ...select, subject }, 1);
  assert.deepEqual(chosen().subject, subject);
  assert.equal(chosen().region, undefined);
  setView(db, select, 2);
  assert.equal(chosen().subject, undefined);
  setView(db, { ...select, subject }, 3);
  edit([{ op: "object.update", id: c.t, title: "更新" }]);
  assert.equal(context(db, actor, "b").selection[0].region, undefined);
  assert.equal(chosen().subject, undefined);
});

test("旧表格可按视角里显示的行键指给 AI，读写选区不改变原表", (t) => {
  const { db, edit, actor, registry, read } = setup(t);
  const { created: c } = edit([
    make("board", "base.board"),
    make("lens", "base.lens"),
    {
      op: "object.create",
      type: table.type,
      title: table.title,
      ref: "old",
      data: table.data,
    },
    {
      op: "presentation.create",
      ref: "p",
      objectId: "@lens",
      boardId: "@board",
      x: 0,
      y: 0,
      width: 560,
      height: 412,
    },
    link("@lens", "@old", "base.observes"),
  ]);
  db.prepare("UPDATE objects SET type_version = 1, data = ? WHERE id = ?").run(
    JSON.stringify({
      columns: ["部件", "克"],
      rows: [
        ["电池", 72],
        ["电池", 53],
      ],
    }),
    c.old,
  );
  const raw = () => db.prepare("SELECT * FROM objects WHERE id = ?").get(c.old);
  const before = raw();
  const nodes = sceneOf(read(c.lens), { label: "c1", value: "c2" }).nodes;
  assert.deepEqual(
    nodes.map((n) => [n.row, n.amount]),
    [
      ["r1", 72],
      ["r2", 53],
    ],
  );
  const subject = {
    objectId: c.old,
    version: nodes[1].source.version,
    rowKey: nodes[1].row!,
  };
  const selected = {
    viewId: "legacy",
    boardId: c.board,
    selection: [c.p],
    subject,
  };
  setView(db, selected, 1, registry);
  assert.deepEqual(
    readView(db, selected.viewId, registry).selection[0].subject,
    subject,
  );
  assert.deepEqual(
    context(db, actor, selected.viewId, registry).selection[0].subject,
    subject,
  );
  assert.throws(() =>
    setView(
      db,
      { ...selected, subject: { ...subject, rowKey: "r3" } },
      2,
      registry,
    ),
  );
  assert.deepEqual(raw(), before);
});

test("不改渲染器加载跨领域示例，发电量与利用小时的排序不同", (t) => {
  const { edit, read } = setup(t);
  const {
    created: { board },
  } = edit([make("board", "base.board")]);
  const example = JSON.parse(
    readFileSync(
      new URL("../examples/linked-energy.json", import.meta.url),
      "utf8",
    ).replaceAll("$BOARD", board),
  );
  const { created } = edit(example.commands);
  const scene = (ref: string) => {
    const config = example.commands.find(
      (c: { ref?: string }) => c.ref === ref,
    ).data;
    const result = sceneOf(read(created[ref]), config);
    return { config, result };
  };
  const raw = scene("total"),
    computed = scene("hours");
  const winner = (items: typeof raw.result.nodes) =>
    [...items].sort((a, b) => b.amount! - a.amount!)[0].label;
  assert.equal(winner(raw.result.nodes), "东港");
  assert.equal(winner(computed.result.nodes), "西湾");
  assert.deepEqual(
    raw.result.nodes.map((n) => n.id),
    computed.result.nodes.map((n) => n.id),
  );
  assert.equal(
    compileMarks(computed.config.marks)[1](computed.result.nodes[0]).w,
    86,
  );
  assert.ok(computed.result.nodes.every((n) => !n.editable));
});
