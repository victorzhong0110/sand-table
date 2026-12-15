import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { mkdtempSync, rmSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import {
  applyCommands,
  createRegistry,
  openWorkspace,
  getMeta,
  type Command,
} from "../kernel/index.ts";
import { basePack } from "../packs/base/index.ts";
import { preview, readPublication, type Part } from "../server/publication.ts";

function fixture(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), "sand-release-")),
    workspace = "lab";
  const registry = createRegistry();
  registry.registerPack(basePack, "builtin");
  const { db } = openWorkspace(root, workspace, registry);
  t.after(() => {
    db.close();
    rmSync(root, { recursive: true, force: true });
  });
  const boardId = getMeta(db, "home_board_id")!;
  const edit = (...commands: Command[]) =>
    applyCommands(db, registry, {
      actor: { id: "human", kind: "human" },
      commands,
    }).created;
  const data = {
    columns: [
      { key: "step", label: "内部编号", type: "number" },
      { key: "loss", label: "损失", type: "number" },
      { key: "private", label: "隐含字段", type: "text" },
    ],
    rows: [9.732, 4.18, 6.32].map((loss, i) => ({
      key: "hidden" + i,
      cells: { step: i, loss, private: "保密样本" },
    })),
  };
  const c = edit(
    {
      op: "object.create",
      type: "base.table",
      ref: "source",
      title: "原始试验",
      data,
    },
    {
      op: "object.create",
      type: "base.chart",
      ref: "chart",
      title: "保密曲线",
      data: { kind: "line", mapping: { x: "step", y: ["loss"] } },
    },
    {
      op: "relation.create",
      kind: "base.data_source",
      sourceId: "@chart",
      targetId: "@source",
    },
    { op: "presentation.create", ref: "a", boardId, objectId: "@chart" },
    { op: "presentation.create", ref: "b", boardId, objectId: "@chart" },
    {
      op: "object.create",
      ref: "note",
      type: "base.comment",
      data: { body: "内部讨论" },
    },
    {
      op: "relation.create",
      kind: "base.comments_on",
      sourceId: "@note",
      targetId: "@chart",
    },
  );
  const scope = {
    workspace,
    sourceId: c.source,
    placement: { boardId, presentationId: c.a, chartId: c.chart },
  };
  const display = preview(db, scope, "display"),
    source = preview(db, scope, "source");
  const grants = [
    { recipient: "viewer", part: "display", approval: display.approval },
    { recipient: "analyst", part: "source", approval: source.approval },
  ];
  const policy = {
    ...scope,
    grants: [...grants, ...grants.map((g) => ({ ...g, recipient: "both" }))],
  };
  const read = (who: string, part: Part) =>
    readPublication(db, () => policy, who, part);
  return {
    db,
    root,
    workspace,
    c,
    data,
    scope,
    policy,
    read,
    display,
    source,
    edit,
  };
}
test("展示与原件独立授权，同一曲线不同展示不能共用批准", (t) => {
  const s = fixture(t);
  for (const who of ["viewer", "analyst", "both", "neither"]) {
    for (const part of ["source", "display"] as const) {
      if (who === "both" || who === (part === "display" ? "viewer" : "analyst"))
        assert.equal(s.read(who, part), s[part].content);
      else assert.throws(() => s.read(who, part), /未获批准/);
    }
  }
  const svg = s.display.content;
  assert.match(svg, /points="40,56 360,296 680,204"/);
  for (const word of [
    ...Object.values(s.c),
    "保密",
    "hidden",
    "内部",
    "原始",
    "9.732",
    "loss",
  ])
    assert.ok(!svg.includes(word));
  assert.match(s.source.content, /保密样本/);
  assert.ok(!s.source.content.includes("内部讨论"));
  s.policy.placement.presentationId = s.c.b;
  assert.throws(() => s.read("viewer", "display"), /未获批准/);
  assert.equal(s.read("analyst", "source"), s.source.content);
});
test("联动筛选阻止整表回退，原件修改使旧批准失效", (t) => {
  const s = fixture(t);
  const x = s.edit(
    { op: "object.create", type: "base.filter", ref: "f" },
    {
      op: "relation.create",
      ref: "link",
      kind: "base.filters",
      sourceId: "@f",
      targetId: s.c.source,
    },
  );
  assert.throws(() => s.read("viewer", "display"), /未获批准/);
  s.edit({ op: "relation.delete", id: x.link });
  assert.equal(s.read("viewer", "display"), s.display.content);
  s.edit({
    op: "object.update",
    id: s.c.source,
    set: { rows: s.data.rows.slice(0, 2) },
  });
  assert.throws(() => s.read("both", "display"), /未获批准/);
  assert.throws(() => s.read("both", "source"), /未获批准/);
  assert.notEqual(preview(s.db, s.scope, "display").content, s.display.content);
});
test("独立 stdio 接收端只有发布读取，撤销即时生效，导出和预览一致", async (t) => {
  const s = fixture(t),
    config = join(s.root, "private.json"),
    file = join(s.root, s.workspace, "workspace.db"),
    out = join(s.root, "curve.svg");
  const command = ["--experimental-strip-types", "server/publication-cli.ts"];
  const save = () => writeFileSync(config, JSON.stringify(s.policy));
  save();
  const run = (mode: string, ...args: string[]) =>
    execFileSync(process.execPath, [...command, mode, file, config, ...args], {
      encoding: "utf8",
    });
  assert.equal(run("preview", "display", out).trim(), s.display.approval);
  run("export", "viewer", "display", out + ".copy");
  assert.equal(readFileSync(out + ".copy", "utf8"), s.display.content);
  const client = new Client({ name: "analyst", version: "1" });
  try {
    await client.connect(
      new StdioClientTransport({
        command: process.execPath,
        args: [...command, "serve", file, config, "viewer"],
      }),
    );
    assert.deepEqual(
      (await client.listTools()).tools.map((x) => x.name),
      ["read_publication"],
    );
    const read = (part: Part) =>
      client.callTool({ name: "read_publication", arguments: { part } });
    assert.deepEqual((await read("display")).content, [
      { type: "text", text: s.display.content },
    ]);
    const denied = await read("source");
    assert.equal(denied.isError, true);
    assert.ok(!JSON.stringify(denied).includes(s.c.source));
    s.policy.grants = [];
    save();
    assert.deepEqual((await read("display")).content, denied.content);
    writeFileSync(config, "{");
    assert.equal((await read("display")).isError, true);
  } finally {
    await client.close();
  }
});
