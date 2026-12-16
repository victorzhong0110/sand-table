import { pointingBroker } from "./pointing.ts";
import { createServer, type IncomingMessage } from "node:http";
import {
  readFileSync,
  existsSync,
  unlinkSync,
  writeFileSync,
  renameSync,
} from "node:fs";
import { randomBytes, createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/client";
import {
  getDefaultEnvironment,
  StdioClientTransport,
} from "@modelcontextprotocol/client/stdio";
import { connectionConfig, defaultMcpEntry, type McpEntry } from "./config.ts";
import {
  readConnection,
  writeConnection,
  removeConnection,
} from "./session.ts";
import {
  MAX_BUNDLE_JSON_BYTES,
  type BundleImportReport,
} from "../kernel/index.ts";

/**
 * 桥接由 MCP 客户端启动，它看到的是客户端自己的环境变量。
 * 绑定了文件夹时，生成的条目要把这个目录带上，桥接才能读同一个文件夹。
 * 自定义条目自己的环境变量要留着。
 * 默认命令和参数来自 config.ts，这里不另写一套。
 */
export function bridgeEntry(
  entry: McpEntry | undefined,
  sessionFile: string,
): McpEntry {
  const base = entry ?? defaultMcpEntry(sessionFile);
  const folder = process.env.SAND_FOLDER?.trim();
  if (!folder) return base;
  return {
    command: base.command,
    args: base.args,
    env: {
      ...base.env,
      SAND_FOLDER: folder,
    },
  };
}

export async function startLocal(options: {
  workspaces: string[];
  sessionFile: string;
  port?: number;
  /** 工作空间存储目录。作品落在这里，重启后仍在。 */
  workspaceDir?: string;
  /** 工作空间 ID。 */
  workspaceId?: string;
  embedOrigins?: string[];
  serverEntry?: string;
  composition?: {
    export(mode: "full" | "references", signal: AbortSignal): Promise<string>;
    import(raw: string, signal: AbortSignal): Promise<BundleImportReport>;
  };
  /**
   * 启动 MCP 服务端子进程时附加的环境变量。
   * stdio 传输只继承白名单变量（PATH、HOME 等），自定义变量必须显式传，
   * 否则子进程会在一个没有这些变量的环境里启动。
   */
  serverEnv?: Record<string, string>;
  /** 展示给用户的 MCP 客户端条目；不传时按当前进程推导。 */
  mcpEntry?: McpEntry;
}) {
  const embedOrigins = (options.embedOrigins ?? []).map((value) => {
    const u = new URL(value);
    if (
      !["http:", "https:"].includes(u.protocol) ||
      u.origin !== value ||
      u.username ||
      u.password
    )
      throw Error("--embed-origin must be an exact http(s) origin.");
    return u.origin;
  });
  if (existsSync(options.sessionFile)) {
    const previous = readConnection(options.sessionFile);
    let alive = false;
    try {
      const response = await fetch(new URL("/health", previous.url), {
        headers: { "X-Sand-Token": previous.token },
        signal: AbortSignal.timeout(1000),
        redirect: "error",
      });
      alive = response.ok;
    } catch {}
    if (alive)
      throw Error(
        `Sand Table is already running at ${previous.url}. Stop that process before opening a different workspace.`,
      );
    unlinkSync(options.sessionFile);
  }
  const hostScript = readFileSync(
    new URL("../dist/host.js", import.meta.url),
    "utf8",
  );
  const client = new Client({
    name: "sand-table-local-workbench",
    version: "0.2.0",
  });
  const mcpEntry = bridgeEntry(options.mcpEntry, options.sessionFile);
  const folder = process.env.SAND_FOLDER?.trim();
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: [
        "--experimental-strip-types",
        options.serverEntry ??
          fileURLToPath(new URL("../server/main.ts", import.meta.url)),
        ...options.workspaces.flatMap((w) => ["--workspace", w]),
        ...(options.workspaceDir
          ? ["--workspace-dir", options.workspaceDir]
          : []),
        ...(options.workspaceId ? ["--workspace-id", options.workspaceId] : []),
      ],
      // stdio 传输只继承白名单变量，绑定的文件夹要显式传过去。
      env: {
        ...getDefaultEnvironment(),
        ...options.serverEnv,
        ...(folder ? { SAND_FOLDER: folder } : {}),
      },
    }),
  );
  let primaryBoardId: string | undefined,
    origin = "",
    closed = false;
  const token = randomBytes(24).toString("hex"),
    startedAt = Date.now();
  const connections = new Map<
    string,
    { lastSeen: number; lastTool?: string; observationScope: string }
  >();
  // 浏览器存储按来源隔离。仅续接上次同一来源的主视角，不保存令牌或选择。
  const profileFile = options.sessionFile + ".primary-view";
  let primaryProfile: string | undefined;
  function isPrimary(profile: unknown) {
    if (typeof profile !== "string" || !/^[a-f0-9-]{36}$/.test(profile))
      return false;
    const hash = createHash("sha256")
      .update(origin + "\n" + profile)
      .digest("hex");
    if (primaryProfile === undefined) {
      if (existsSync(profileFile)) {
        const [savedOrigin, savedHash] = readFileSync(
          profileFile,
          "utf8",
        ).split("\n");
        if (savedOrigin === origin) primaryProfile = savedHash ?? "";
      }
      if (primaryProfile === undefined) {
        const temp = profileFile + "." + randomBytes(12).toString("hex");
        writeFileSync(temp, origin + "\n" + hash, { mode: 0o600, flag: "wx" });
        try {
          renameSync(temp, profileFile);
        } catch (error) {
          unlinkSync(temp);
          throw error;
        }
        primaryProfile = hash;
      }
    }
    return hash === primaryProfile;
  }
  const config = connectionConfig(options.sessionFile, mcpEntry);
  // The browser always attaches Origin to same-origin POSTs, so the same
  // comparison that guards /rpc also proves a request came from our own page.
  const sameOrigin = (req: IncomingMessage) => req.headers.origin === origin;
  const pointing = pointingBroker(async (viewId) => {
    const response = await client.callTool({
      name: "sand_context",
      arguments: { inspect: true, viewId },
    });
    if (!response.isError) return (response.structuredContent as any)?.data;
  });
  const dispatch = async (method: string, params: any, scope?: string) => {
    if (method === "tools/call") {
      const args = params?.arguments;
      if (
        scope &&
        params?.name === "sand_context" &&
        args?.pointing !== undefined
      ) {
        if (Object.keys(args).length !== 1)
          throw Error("临时指认请求不能附带其他参数。");
        return pointing.agent(scope, args.pointing);
      }
      if (
        params?.name === "app_view" &&
        args?.action !== "get" &&
        args?.action !== "camera"
      )
        pointing.changed(args?.viewId);
      if (params?.name === "app_workspace" && args?.action === "switch")
        pointing.changed();
    }
    if (
      method === "tools/call" &&
      (params?.name === "sand_context" || params?.name === "app_view")
    ) {
      return client.callTool({
        ...params,
        _meta: { ...params._meta, "sand-table/observationScope": scope },
      });
    }
    if (method === "tools/call") return client.callTool(params);
    if (method === "resources/read") return client.readResource(params);
    throw Error("Unsupported RPC method.");
  };
  const primary = async () => {
    // 工作空间打开时首页白板就已经在，没有「再打开一块板」这一步。
    const r = await client.callTool({
      name: "sand_status",
      arguments: {},
    });
    if (r.isError)
      throw Error(
        (r.content as any)?.[0]?.text ||
          "打不开工作空间。请看上面的原因后再启动。",
      );
    const data = (r as any).structuredContent?.data ?? {};
    primaryBoardId = data.homeBoardId;
    return {
      ...r,
      _meta: {
        ...((r as any)._meta ?? {}),
        data: { ...data, id: data.homeBoardId },
      },
    };
  };
  function pruneConnections() {
    for (const [id, c] of connections)
      if (Date.now() - c.lastSeen >= 45000) {
        pointing.revoke(c.observationScope);
        connections.delete(id);
      }
  }
  const status = () => {
    pruneConnections();
    return {
      pointing: pointing.pending(),
      connections: [...connections.entries()]
        .filter(([, c]) => Date.now() - c.lastSeen < 45000)
        .map(([id, { lastSeen, lastTool }]) => ({ id, lastSeen, lastTool })),
      startedAt,
      boardId: primaryBoardId,
    };
  };
  const http = createServer(async (req, res) => {
    const json = (data: unknown, code = 200) => {
      res.writeHead(code, {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "no-store",
      });
      res.end(JSON.stringify(data));
    };
    try {
      if (req.headers.host !== new URL(origin).host) {
        res.writeHead(403).end();
        return;
      }
      res.setHeader("X-Content-Type-Options", "nosniff");
      res.setHeader("Referrer-Policy", "no-referrer");
      res.setHeader("Cache-Control", "no-store");
      // Routes are matched on the path: a credential may arrive as a query
      // parameter (?session=…), and the query must not change the route.
      const path = (req.url || "/").split("?")[0];
      if (req.method === "GET" && (path === "/" || path === "/embed")) {
        if (path === "/embed" && !embedOrigins.length) {
          json(
            {
              error:
                "Embedding is disabled. Start with --embed-origin <DSH origin>.",
            },
            403,
          );
          return;
        }
        res.setHeader("Content-Type", "text/html; charset=utf-8");
        res.setHeader(
          "Content-Security-Policy",
          `default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'unsafe-inline'; frame-src 'self'; img-src 'self' data:; media-src data:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors ${path === "/embed" ? embedOrigins.join(" ") : "'none'"}`,
        );
        res.end(
          `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Sand Table · 本地工作台</title><style>${css}</style></head><body>${options.composition ? compositionToolbar : ""}<div id="error" role="alert" hidden><span id="error-text"></span><button id="retry" type="button">重新连接</button></div><div id="board-stage"><iframe title="Sand Table 白板" sandbox="allow-scripts"></iframe><p id="opening" role="status" hidden>正在打开白板…</p></div><script src="/host.js"></script></body></html>`,
        );
        return;
      }
      if (req.method === "GET" && path === "/host.js") {
        res
          .writeHead(200, { "Content-Type": "text/javascript; charset=utf-8" })
          .end(hostScript);
        return;
      }
      // Credential self-heal: only a request that our own page issued
      // (same host + same origin) may ask for the current session token.
      if (req.method === "POST" && path === "/session") {
        if (!sameOrigin(req)) {
          json({ error: "Origin rejected" }, 403);
          return;
        }
        json({ token, url: origin + "/" });
        return;
      }
      if (req.headers["x-sand-token"] !== token) {
        json({ error: "Session authorization required." }, 403);
        return;
      }
      if (req.method === "GET" && path === "/health") {
        json({ ok: true });
        return;
      }
      if (req.method !== "POST") {
        json({ error: "Unsupported route" }, 404);
        return;
      }
      const agentRoute = path === "/agent/rpc" || path === "/agent/status";
      if (
        agentRoute
          ? req.headers.origin !== undefined
          : req.headers.origin !== origin
      ) {
        json({ error: "Origin rejected" }, 403);
        return;
      }
      if (path.startsWith("/composition/") && options.composition) {
        const action = path.slice("/composition/".length);
        const controller = new AbortController();
        res.once("close", () => controller.abort());
        if (action === "full" || action === "references") {
          const archive = await options.composition.export(
            action,
            controller.signal,
          );
          res.writeHead(200, {
            "Content-Type": "application/json; charset=utf-8",
          });
          res.end(archive);
          return;
        }
        if (action === "import") {
          const buffers: Buffer[] = [];
          let bytes = 0;
          for await (const chunk of req) {
            bytes += chunk.length;
            if (bytes > MAX_BUNDLE_JSON_BYTES) {
              json({ error: "完整组合超过 300 MiB。" }, 413);
              return;
            }
            buffers.push(chunk);
          }
          json(
            await options.composition.import(
              Buffer.concat(buffers).toString("utf8"),
              controller.signal,
            ),
          );
          return;
        }
        json({ error: "未知的工作台组合操作。" }, 404);
        return;
      }
      let body = "";
      for await (const chunk of req) {
        body += chunk;
        if (Buffer.byteLength(body) > 4_000_000) {
          json({ error: "Request too large" }, 413);
          return;
        }
      }
      const data = JSON.parse(body || "{}");
      if (agentRoute) {
        pruneConnections();
        if (connections.size >= 64 && !connections.has(data.connectionId)) {
          json({ error: "Too many active MCP connections" }, 429);
          return;
        }
        if (
          typeof data.connectionId !== "string" ||
          data.connectionId.length > 80
        ) {
          json({ error: "Invalid connection identity" }, 400);
          return;
        }
        const observationScope =
          connections.get(data.connectionId)?.observationScope ??
          randomBytes(24).toString("hex");
        if (path === "/agent/status") {
          if (data.state === "disconnected") {
            pointing.revoke(observationScope);
            connections.delete(data.connectionId);
          } else
            connections.set(data.connectionId, {
              ...connections.get(data.connectionId),
              observationScope,
              lastSeen: Date.now(),
            });
          json({ ok: true });
          return;
        }
        connections.set(data.connectionId, {
          observationScope,
          lastSeen: Date.now(),
          lastTool:
            typeof data.params?.name === "string"
              ? data.params.name.slice(0, 100)
              : data.method,
        });
        json(await dispatch(data.method, data.params, observationScope));
        return;
      }
      if (path === "/pointing") {
        await pointing.decide(data);
        json({ ok: true });
        return;
      }
      if (path === "/bootstrap") {
        const primaryView = isPrimary(data?.viewProfile);
        json({
          boardResult: await primary(),
          config,
          status: status(),
          primaryView,
        });
        return;
      }
      if (path === "/status") {
        json(status());
        return;
      }
      if (path === "/rpc") {
        json(await dispatch(data.method, data.params));
        return;
      }
      json({ error: "Unsupported route" }, 404);
    } catch (e) {
      json({ error: e instanceof Error ? e.message : "Request failed" }, 400);
    }
  });
  const reap = setInterval(() => {
    pruneConnections();
    pointing.prune();
  }, 5000).unref();
  async function close() {
    if (closed) return;
    closed = true;
    clearInterval(reap);
    pointing.clear();
    removeConnection(options.sessionFile, token);
    http.closeAllConnections();
    await new Promise<void>((resolve) => http.close(() => resolve()));
    await client.close();
  }
  try {
    await new Promise<void>((resolve, reject) => {
      http.once("error", reject);
      http.listen(options.port || 0, "127.0.0.1", () => resolve());
    });
    const address = http.address();
    if (!address || typeof address === "string")
      throw Error("Cannot bind local workbench.");
    origin = `http://127.0.0.1:${address.port}`;
    writeConnection(options.sessionFile, {
      url: origin + "/",
      token,
      link: origin + "/#session=" + token,
      pid: process.pid,
      startedAt,
    });
    await primary();
  } catch (e) {
    await close();
    throw e;
  }
  return {
    url: origin + "/#session=" + token,
    close,
    sessionFile: options.sessionFile,
    callTool: (name: string, args: Record<string, unknown>) =>
      client.callTool({ name, arguments: args }),
  };
}
const compositionToolbar = `<nav aria-label="工作台组合文件"><details id="composition-actions"><summary>组合文件</summary><button id="composition-export" type="button">导出完整组合</button> <button id="composition-references" type="button">导出引用清单</button> <button id="composition-import" type="button">导入组合</button><input id="composition-file" type="file" accept=".json,application/json" hidden></details><span id="composition-status" role="status"></span></nav>`;
const css = `html{scrollbar-width:none}html::-webkit-scrollbar{display:none}body{height:100dvh;overflow:hidden;display:flex;flex-direction:column}body>nav{flex-shrink:0}body>iframe{flex:1;min-height:0;height:auto}#setup-panel{overflow:auto;scrollbar-width:none}#setup-panel::-webkit-scrollbar{display:none}*[hidden]{display:none!important}*{box-sizing:border-box}body{margin:0;background:#f6f1e6;color:#322f28;font:14px/1.6 system-ui,sans-serif}nav{display:flex;align-items:center;gap:16px;padding:10px 20px;background:#fffdf7;color:#322f28;border-bottom:1px solid #ddd5c4;min-height:44px}nav span{flex:1;font-size:12px}button{cursor:pointer;border:1px solid #d9d0be;border-radius:6px;padding:7px 12px;background:#fffdf7;color:#322f28;font:inherit}button:focus-visible,textarea:focus-visible{outline:2px solid #b67547;outline-offset:3px}iframe{border:0;width:100%;height:calc(100vh - 44px);display:block}section{padding:28px;max-width:900px;margin:auto}textarea{display:block;width:100%;min-height:84px;padding:12px;border:1px solid #ddd5c4;border-radius:8px;background:#fffdf7;font:12px/1.6 ui-monospace,monospace;color:inherit;resize:vertical;margin:6px 0 10px}label{display:block;margin-top:18px}details{margin-top:20px}summary{cursor:pointer}.muted{color:#777366;font-size:12px}#error{padding:16px;background:#fbe7e1;color:#833c28;display:flex;gap:12px;align-items:center;flex-wrap:wrap}#error-text{flex:1;white-space:pre-wrap}#setup-status{min-height:24px}h1{font-weight:500;font-size:28px}@media(max-width:600px){nav{flex-wrap:wrap;gap:8px}nav span{flex-basis:70%}iframe{height:calc(100vh - 90px)}section{padding:18px}}#board-stage{position:relative;flex:1;min-height:0;display:flex}#board-stage>iframe{flex:1;min-height:0;width:100%;height:100%}#opening{position:absolute;inset:0;z-index:2;margin:0;display:flex;align-items:center;justify-content:center;background:#f6f1e6;color:#322f28;font-size:16px}`;
