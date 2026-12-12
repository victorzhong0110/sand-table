import { spawn } from "node:child_process";
import {
  existsSync,
  readFileSync,
  writeFileSync,
  statSync,
  readdirSync,
} from "node:fs";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { join } from "node:path";

const dir = fileURLToPath(new URL("../workbench/", import.meta.url));
const [major, minor] = process.versions.node.split(".").map(Number);
if (major < 22 || (major === 22 && minor < 18)) {
  console.error("Sand Table 需要 Node.js 22.18 或更新版本。请先更新 Node.js。");
  process.exit(1);
}
let active;
for (const signal of ["SIGINT", "SIGTERM"])
  process.on(signal, () => active?.kill(signal));

async function run(command, args) {
  // 使用启动本脚本的 npm CLI，Windows 下无需让 shell 解析 npm.cmd 与用户参数。
  if (command === npm && process.env.npm_execpath) {
    args = [process.env.npm_execpath, ...args];
    command = process.execPath;
  }
  await new Promise((resolve, reject) => {
    active = spawn(command, args, { cwd: dir, stdio: "inherit", shell: false });
    active.on("error", reject);
    active.on("exit", (code, signal) =>
      code === 0
        ? resolve()
        : reject(Error(`${command} exited ${code ?? signal}`)),
    );
  });
}
const npm = process.platform === "win32" ? "npm.cmd" : "npm";

export { dir, npm, run };

export async function ensureDependencies() {
  const lock = createHash("sha256")
      .update(readFileSync(join(dir, "package-lock.json")))
      .digest("hex"),
    marker = join(dir, "node_modules/.sand-lock-sha");
  if (
    !existsSync(join(dir, "node_modules/typescript/package.json")) ||
    !existsSync(marker) ||
    readFileSync(marker, "utf8") !== lock
  ) {
    console.log("正在安装 Sand Table 的固定版本依赖（首次启动需要联网）…");
    await run(npm, ["ci", "--ignore-scripts", "--no-audit", "--no-fund"]);
    writeFileSync(marker, lock);
    return true;
  }
  return false;
}

function newest(path) {
  const stat = statSync(path);
  if (stat.isFile()) return stat.mtimeMs;
  return Math.max(
    stat.mtimeMs,
    ...readdirSync(path).map((name) => newest(join(path, name))),
  );
}
export async function ensureBuild(installed) {
  const output = join(dir, "dist/host.js");
  const inputs = [
    "board",
    "local",
    "core",
    "server",
    "kernel",
    "packs",
    "resources",
    "package-lock.json",
    "tsconfig.json",
    "scripts",
    "board.html",
    "vite.config.ts",
    "package.json",
  ].map((p) => join(dir, p));
  if (
    installed ||
    !existsSync(output) ||
    !existsSync(join(dir, "dist/board.html")) ||
    !existsSync(join(dir, "dist/component-sizes.json")) ||
    Math.max(...inputs.map(newest)) > statSync(output).mtimeMs
  ) {
    console.log("正在构建工作台…");
    await run(npm, ["run", "build"]);
  }
}
