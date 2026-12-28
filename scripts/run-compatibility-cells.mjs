#!/usr/bin/env node
/**
 * Build every local compatibility-matrix cell and assert its mfdoctor output.
 * A failing cell does not stop the others, so one run reports every broken cell.
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { runDemoCommand } from "./demo-command.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const matrix = JSON.parse(
  fs.readFileSync(path.join(root, "fixtures/compatibility-matrix.json"), "utf8"),
);
const vitePlus = process.platform === "win32" ? "vp.cmd" : "vp";
const failed = [];

for (const cell of matrix.localCi) {
  const terminalLog = path.join(cell.fixture, "doctor-terminal.txt");
  process.stdout.write(`::group::${cell.id}\n`);
  // Drop earlier output so a build that writes nothing cannot pass on stale files.
  fs.rmSync(path.join(root, cell.fixture, ".mf"), { recursive: true, force: true });
  const build = runDemoCommand(vitePlus, ["run", "--filter", cell.package, "build"], root);
  fs.writeFileSync(path.join(root, terminalLog), build.output);
  process.stdout.write(build.output);
  const verify =
    build.exitCode === 0
      ? spawnSync(
          process.execPath,
          ["scripts/verify-compatibility-cell.mjs", cell.fixture, cell.id, terminalLog],
          { cwd: root, stdio: "inherit" },
        )
      : null;
  process.stdout.write("::endgroup::\n");
  if (verify?.status !== 0) {
    failed.push(cell.id);
    process.stdout.write(
      `::error title=Compatibility cell ${cell.id}::${verify ? "output contract" : "build"} failed\n`,
    );
  } else process.stdout.write(`ok ${cell.id}\n`);
}

if (failed.length > 0) {
  process.stdout.write(`FAIL ${failed.join(", ")}\n`);
  process.exit(1);
}
