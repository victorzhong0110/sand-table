// Dependency-free entry point for a fresh clone; no root npm install required.
import { run, ensureBuild, ensureDependencies } from "./workbench.mjs";
try {
  await ensureBuild(await ensureDependencies());
  await run(process.execPath, [
    "--experimental-strip-types",
    "local/main.ts",
    ...process.argv.slice(2),
  ]);
} catch (e) {
  console.error(e.message);
  process.exitCode = 1;
}
