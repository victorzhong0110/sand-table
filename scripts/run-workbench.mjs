import { ensureBuild, ensureDependencies, run, npm } from "./workbench.mjs";

const [task, ...args] = process.argv.slice(2);
if (!task) throw Error("请指定工作台脚本。");
try {
  const installed = await ensureDependencies();
  if (task.startsWith("test:")) await ensureBuild(installed);
  await run(npm, ["run", task, ...(args.length ? ["--", ...args] : [])]);
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
