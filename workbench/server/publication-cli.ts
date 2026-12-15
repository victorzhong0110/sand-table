import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { StdioServerTransport } from "@modelcontextprotocol/server/stdio";
import {
  type Decision,
  preview,
  publicationServer,
  readPublication,
  policy,
} from "./publication.ts";
const [mode, file, config, who, kind, target, ...extra] = process.argv.slice(2);
if (!file || !config || !who || extra.length)
  throw Error("请按发布指南指定数据库、私有策略和操作参数。");
const load = () => JSON.parse(readFileSync(config, "utf8"));
const audit = (event: Decision) =>
  appendFileSync(config + ".decisions.jsonl", JSON.stringify(event) + "\n", {
    mode: 0o600,
  });
const db = new DatabaseSync(file, { readOnly: true });
if (mode === "serve" && !kind) {
  const server = publicationServer(db, load, who, audit);
  await server.connect(new StdioServerTransport());
} else {
  try {
    if (
      mode === "preview" &&
      (who === "display" || who === "source") &&
      kind &&
      !target
    ) {
      const { grants: _, agents: __, ...scope } = policy.parse(load());
      const result = preview(db, scope, who);
      writeFileSync(kind, result.content, { flag: "wx", mode: 0o600 });
      console.log(result.approval);
    } else if (
      mode === "export" &&
      (kind === "display" || kind === "source") &&
      target
    ) {
      writeFileSync(target, readPublication(db, load, who, kind, audit), {
        flag: "wx",
        mode: 0o600,
      });
    } else throw Error("请检查发布模式、内容种类和输出路径。");
  } finally {
    db.close();
  }
}
