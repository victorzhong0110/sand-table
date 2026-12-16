import { startLocal } from "../local/service.ts";
import { request } from "../local/session.ts";
import { resultData } from "../board/data-client/results.ts";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";
const dir = mkdtempSync(join(tmpdir(), "inspect-")),
  sessionFile = join(dir, "session.json");
const server = await startLocal({
  workspaces: [],
  workspaceDir: join(dir, "ws"),
  sessionFile,
  workspaceId: "probe",
});
const clients: Client[] = [];
async function invoke(
  c: Client | typeof server,
  name: string,
  args: Record<string, unknown> = {},
) {
  const r = !(c instanceof Client)
    ? await server.callTool(name, args)
    : await c.callTool({ name, arguments: args });
  assert.ok(!r.isError, JSON.stringify(r.content));
  return resultData(r);
}
try {
  for (let i = 0; i < 2; i++) {
    const c = new Client({ name: "probe", version: "1" });
    clients.push(c);
    await c.connect(
      new StdioClientTransport({
        command: process.execPath,
        args: [
          "--experimental-strip-types",
          "local/bridge.ts",
          "--session-file",
          sessionFile,
        ],
      }),
    );
  }
  const boardId = (await invoke(server, "sand_status")).homeBoardId;
  const { created, revision } = await invoke(server, "app_edit", {
    commands: [
      { op: "object.create", type: "base.note", title: "test", ref: "a" },
      { op: "presentation.create", objectId: "@a", ref: "p", boardId },
    ],
  });
  const region = { revision, left: 0, top: 0.2, right: 0.4, bottom: 1 };
  await invoke(server, "app_view", {
    action: "select",
    boardId,
    viewId: "v",
    selection: [created.p],
  });
  const inspect = { viewId: "v", inspect: true };
  const first = await invoke(clients[0], "sand_context", inspect);
  assert.equal(first.selection[0].presentationId, created.p);
  const check = { ...inspect, expectedFingerprint: first.fingerprint };
  assert.deepEqual(await invoke(clients[0], "sand_context", check), first);
  const other = await clients[1].callTool({
    name: "sand_context",
    arguments: check,
  });
  assert.equal(other.isError, true);
  assert.equal(resultData(other).code, "VERSION_CONFLICT");
  const second = await invoke(clients[1], "sand_context", inspect);
  assert.notEqual(first.fingerprint, second.fingerprint);
  assert.deepEqual(second.selection, first.selection);
  assert.deepEqual(
    await invoke(clients[1], "sand_context", {
      ...inspect,
      expectedFingerprint: second.fingerprint,
    }),
    second,
  );
  assert.equal((await server.callTool("sand_context", check)).isError, true);
  const connectionId = "reconnect";
  const rpc = (args: Record<string, unknown>) =>
    request(sessionFile, "/agent/rpc", {
      connectionId,
      method: "tools/call",
      params: { name: "sand_context", arguments: args },
    });
  const prior = resultData(await rpc(inspect)).fingerprint;
  const verify = { ...inspect, expectedFingerprint: prior };
  await request(sessionFile, "/agent/status", {
    connectionId,
    state: "connected",
  });
  assert.equal(resultData(await rpc(verify)).fingerprint, prior);
  await request(sessionFile, "/agent/status", {
    connectionId,
    state: "disconnected",
  });
  assert.equal(resultData(await rpc(verify)).code, "VERSION_CONFLICT");
  assert.deepEqual(await invoke(clients[0], "sand_context", check), first);
  async function hidden() {
    for (const c of clients) {
      for (const args of [{}, { viewId: "v" }]) {
        const result = await invoke(c, "sand_context", args);
        assert.deepEqual(result.selection, []);
      }
      const view = await invoke(c, "app_view", { action: "get", viewId: "v" });
      assert.deepEqual(view.selection, []);
      for (const args of [inspect, check]) {
        const response = await c.callTool({
          name: "sand_context",
          arguments: args,
        });
        assert.equal(response.isError, true);
        assert.equal(resultData(response).code, "VERSION_CONFLICT");
        assert.ok(!JSON.stringify(response).includes(created.p));
      }
    }
  }
  const select = {
    action: "select",
    boardId,
    viewId: "v",
    selection: [created.p],
  };
  await invoke(server, "app_view", { ...select, region });
  assert.deepEqual(
    (await invoke(server, "sand_context", inspect)).selection[0].region,
    region,
  );
  await hidden();
  const { created: more } = await invoke(server, "app_edit", {
    commands: [
      {
        op: "object.create",
        type: "base.comment",
        ref: "comment",
        data: { body: "共享的正式批注" },
      },
      {
        op: "relation.create",
        kind: "base.comments_on",
        sourceId: "@comment",
        targetId: created.a,
        attributes: { scope: "presentation", presentationId: created.p },
      },
      {
        op: "object.create",
        type: "base.lens",
        ref: "lens",
        data: { layout: "structure" },
      },
      { op: "presentation.create", objectId: "@lens", boardId, ref: "lp" },
      {
        op: "relation.create",
        kind: "base.observes",
        sourceId: "@lens",
        targetId: created.a,
      },
    ],
  });
  await hidden();
  for (const c of clients) {
    const discussion = await invoke(c, "sand_read", {
      ids: [created.a],
      discussion: { presentationId: created.p },
    });
    assert.equal(discussion.entries[0].preview, "共享的正式批注");
  }
  const subject = { objectId: created.a, version: 1 };
  await invoke(server, "app_view", {
    ...select,
    selection: [more.lp],
    subject,
  });
  assert.deepEqual(
    (await invoke(server, "sand_context", inspect)).selection[0].subject,
    subject,
  );
  await hidden();
  await invoke(server, "app_view", select);
  assert.equal(
    (await invoke(clients[1], "sand_context", inspect)).selection[0]
      .presentationId,
    created.p,
  );
  console.log("同名双桥、独立核对、心跳、重连和非桥调用通过");
} finally {
  await Promise.all(clients.map((c) => c.close()));
  await server.close();
  rmSync(dir, { recursive: true, force: true });
}
