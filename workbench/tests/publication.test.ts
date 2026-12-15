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
import {
  preview,
  readPublication,
  publicationReader,
  type Decision,
  type Part,
} from "../server/publication.ts";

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

test("助手取自身与委托人的授权交集，项目 AI 独立，旧连接不能换人", (t) => {
  const s = fixture(t);
  const display = { part: "display", approval: s.display.approval };
  const source = { part: "source", approval: s.source.approval };
  const assistant = {
    id: "helper",
    kind: "delegated",
    delegator: "viewer",
    permissions: [display, source],
  };
  const resident = { id: "resident", kind: "project", permissions: [source] };
  const config = { ...s.policy, agents: [assistant, resident] };
  const events: Decision[] = [];
  const connect = (who: string) =>
    publicationReader(
      s.db,
      () => config,
      who,
      (event) => events.push(event),
    );
  const read = connect("helper"),
    project = connect("resident");
  assert.equal(read("display"), s.display.content);
  assert.throws(() => read("source"), /未获批准/);
  assert.equal(project("source"), s.source.content);
  assert.throws(() => project("display"), /未获批准/);
  config.grants = config.grants.filter((g) => g.recipient !== "viewer");
  assert.throws(() => read("display"), /未获批准/);
  assert.equal(project("source"), s.source.content);
  assistant.delegator = "both";
  assistant.permissions = [display];
  assert.throws(() => read("display"), /未获批准/);
  const fresh = connect("helper");
  assert.equal(fresh("display"), s.display.content);
  assert.throws(() => fresh("source"), /未获批准/);
  assistant.permissions = [{ ...display, approval: s.source.approval }];
  assert.throws(() => fresh("display"), /未获批准/);
  assert.deepEqual(
    events.map((e) => e.allowed),
    [true, false, true, false, false, true, false, true, false, false],
  );
  assert.equal(events[0].delegator, "viewer");
  assert.equal(events[2].delegator, null);
  assert.equal(events[7].delegator, "both");
  assert.ok(!JSON.stringify(events).includes(s.display.approval));
  assert.ok(!JSON.stringify(events).includes("保密样本"));
});

test("冲突身份、转委托和审计写入失败均拒绝", (t) => {
  const s = fixture(t);
  const entry = {
    id: "helper",
    kind: "delegated",
    delegator: "viewer",
    permissions: [{ part: "display", approval: s.display.approval }],
  };
  for (const agents of [
    [entry, entry],
    [entry, { ...entry, id: "other", delegator: "helper" }],
    [entry, { ...entry, id: "viewer" }],
    [{ ...entry, delegator: "helper" }],
  ]) {
    assert.throws(
      () =>
        readPublication(
          s.db,
          () => ({ ...s.policy, agents }),
          "helper",
          "display",
        ),
      /未获批准/,
    );
  }
  assert.throws(
    () =>
      readPublication(
        s.db,
        () => s.policy,
        "viewer",
        "display",
        () => {
          throw Error("private path");
        },
      ),
    /未获批准/,
  );
});

test("发布命令以助手身份审计，委托人的撤销在同一 stdio 连接立即生效", async (t) => {
  const s = fixture(t),
    config = join(s.root, "delegated.json");
  const agent = {
    kind: "delegated",
    id: "assistant",
    delegator: "viewer",
    permissions: [{ part: "display", approval: s.display.approval }],
  };
  const save = () =>
    writeFileSync(config, JSON.stringify({ ...s.policy, agents: [agent] }));
  save();
  const client = new Client({ name: "both", version: "1" });
  try {
    await client.connect(
      new StdioClientTransport({
        command: process.execPath,
        args: [
          "--experimental-strip-types",
          "server/publication-cli.ts",
          "serve",
          join(s.root, s.workspace, "workspace.db"),
          config,
          agent.id,
        ],
      }),
    );
    const read = () =>
      client.callTool({
        name: "read_publication",
        arguments: { part: "display" },
      });
    assert.deepEqual((await read()).content, [
      { type: "text", text: s.display.content },
    ]);
    s.policy.grants = [];
    save();
    assert.equal((await read()).isError, true);
    const log = readFileSync(config + ".decisions.jsonl", "utf8")
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line));
    assert.deepEqual(
      log.map((e) => [e.recipient, e.delegator, e.allowed]),
      [
        ["assistant", "viewer", true],
        ["assistant", "viewer", false],
      ],
    );
    assert.ok(!JSON.stringify(log).includes(s.c.source));
  } finally {
    await client.close();
  }
});

test("只发布选中展示的一串批注，跨页保留回复关系，新增回复需要重新批准", (t) => {
  const s = fixture(t);
  const add = (body: string, parent?: string) =>
    s.edit(
      { op: "object.create", ref: "msg", type: "base.comment", data: { body } },
      {
        op: "relation.create",
        kind: parent ? "base.reply_to" : "base.comments_on",
        sourceId: "@msg",
        targetId: parent ?? s.c.chart,
        ...(parent
          ? {}
          : { attributes: { scope: "presentation", presentationId: s.c.a } }),
      },
    ).msg;
  const discussionId = add("这里为什么下降？");
  add("另一串内部讨论");
  for (let i = 0; i < 21; i++) add("解释" + i, discussionId);
  const scope = { ...s.scope, discussionId };
  const { content, approval } = preview(s.db, scope, "discussion");
  assert.equal(preview(s.db, scope, "display").approval, s.display.approval);
  assert.equal(preview(s.db, scope, "source").approval, s.source.approval);
  const rows = JSON.parse(content);
  assert.equal(rows.length, 22);
  const root = rows.find((r: { parent: number | null }) => r.parent === null);
  assert.equal(root.body, "这里为什么下降？");
  for (const r of rows) if (r !== root) assert.equal(r.parent, root.number);
  for (const privateValue of [discussionId, s.c.a, "内部", "human", "保密"])
    assert.ok(!content.includes(privateValue));
  assert.throws(() =>
    preview(s.db, { ...scope, discussionId: s.c.note }, "discussion"),
  );
  assert.throws(() =>
    preview(
      s.db,
      { ...scope, placement: { ...scope.placement, presentationId: s.c.b } },
      "discussion",
    ),
  );
  assert.throws(() => s.read("both", "discussion"));
  const load = () => ({
    ...scope,
    grants: [{ recipient: "guest", part: "discussion", approval }],
  });
  const read = publicationReader(s.db, load, "guest");
  assert.equal(read("discussion"), content);
  for (const p of ["source", "display"] as const)
    assert.throws(() => read(p), /未获批准/);
  add("私下补充", discussionId);
  assert.throws(() => read("discussion"), /未获批准/);
});
test("助手通过只读通道取同一份批注，撤销委托人授权后旧连接失效", async (t) => {
  const s = fixture(t);
  const discussionId = s.edit(
    {
      op: "object.create",
      ref: "question",
      type: "base.comment",
      data: { body: "如何复现？" },
    },
    {
      op: "relation.create",
      kind: "base.comments_on",
      sourceId: "@question",
      targetId: s.c.chart,
      attributes: { scope: "presentation", presentationId: s.c.a },
    },
  ).question;
  const file = join(s.root, s.workspace, "workspace.db"),
    config = join(s.root, "policy.json"),
    out = join(s.root, "thread.json");
  const scope = { ...s.scope, discussionId };
  const save = (grants: unknown[], agents: unknown[] = []) =>
    writeFileSync(config, JSON.stringify({ ...scope, grants, agents }));
  save([]);
  const cmd = ["--experimental-strip-types", "server/publication-cli.ts"];
  const run = (mode: string, ...args: string[]) =>
    execFileSync(process.execPath, [...cmd, mode, file, config, ...args], {
      encoding: "utf8",
    });
  const approval = run("preview", "discussion", out).trim();
  const permission = { part: "discussion", approval };
  const agents = [
    {
      kind: "delegated",
      delegator: "guest",
      id: "helper",
      permissions: [permission],
    },
  ];
  save([{ recipient: "guest", ...permission }], agents);
  run("export", "guest", "discussion", out + ".copy");
  const content = readFileSync(out, "utf8");
  assert.equal(readFileSync(out + ".copy", "utf8"), content);
  const client = new Client({ name: "helper", version: "1" });
  try {
    await client.connect(
      new StdioClientTransport({
        command: process.execPath,
        args: [...cmd, "serve", file, config, "helper"],
      }),
    );
    const read = () =>
      client.callTool({
        name: "read_publication",
        arguments: { part: "discussion" },
      });
    assert.deepEqual((await read()).content, [{ type: "text", text: content }]);
    save([], agents);
    assert.equal((await read()).isError, true);
  } finally {
    await client.close();
  }
});
