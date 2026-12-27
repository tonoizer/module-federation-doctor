import { runDemoCommand } from "./demo-command.mjs";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const vitePlus = process.platform === "win32" ? "vp.cmd" : "vp";
const vitePlusArgs = ["run"];

const adapterCases = JSON.parse(
  fs.readFileSync(path.join(root, "fixtures/adapters/cases.json"), "utf8"),
);

/** @type {Array<{ filter: string; dir: string; bundler: string; ruleIds: string[]; findingIds: string[]; summary: { errors: number; warnings: number; info: number }; incompleteReasons: string[] }>} */
const cells = adapterCases.emit ?? [];
if (cells.length === 0) {
  process.stdout.write("FAIL fixtures/adapters/cases.json missing emit cells\n");
  process.exit(1);
}

function assertRules(label, ruleIds, findingIds, findings) {
  const uniqueFindings = [...new Set(findings)].sort();
  const expectedFindings = [...findingIds].sort();
  const missing = ruleIds.filter((ruleId) => !findings.includes(ruleId));
  const unexpected = uniqueFindings.filter((ruleId) => !expectedFindings.includes(ruleId));
  const absent = expectedFindings.filter((ruleId) => !uniqueFindings.includes(ruleId));
  const ok =
    missing.length === 0 &&
    unexpected.length === 0 &&
    absent.length === 0 &&
    uniqueFindings.join("\0") === expectedFindings.join("\0");
  process.stdout.write(`${ok ? "ok" : "FAIL"} ${label}\n`);
  if (!ok) {
    process.stdout.write(`  missing: ${missing.join(", ") || "(none)"}\n`);
    process.stdout.write(`  unexpected: ${unexpected.join(", ") || "(none)"}\n`);
    process.stdout.write(`  absent: ${absent.join(", ") || "(none)"}\n`);
    process.stdout.write(`  found: ${findings.join(", ") || "(none)"}\n`);
  }
  return ok;
}

let failed = false;

for (const cell of cells) {
  const build = runDemoCommand(vitePlus, [...vitePlusArgs, "--filter", cell.filter, "build"], root);
  if (build.exitCode !== 0) {
    process.stdout.write(`FAIL build ${cell.dir}\n${build.output}`);
    failed = true;
    continue;
  }
  process.stdout.write(`ok build ${cell.dir}\n`);

  const reportPath = path.join(root, cell.dir, ".mf/doctor/report.json");
  if (!fs.existsSync(reportPath)) {
    process.stdout.write(`FAIL ${cell.dir} missing ${reportPath}\n`);
    failed = true;
    continue;
  }
  const report = JSON.parse(fs.readFileSync(reportPath, "utf8"));
  const findings = (report.findings ?? []).map((finding) => finding.ruleId);
  if (!assertRules(cell.dir, cell.ruleIds, cell.findingIds, findings)) failed = true;
  const summary = report.summary ?? {};
  if (
    summary.errors !== cell.summary.errors ||
    summary.warnings !== cell.summary.warnings ||
    summary.info !== cell.summary.info
  ) {
    process.stdout.write(
      `FAIL ${cell.dir} summary errors:${summary.errors} warnings:${summary.warnings} info:${summary.info} !== errors:${cell.summary.errors} warnings:${cell.summary.warnings} info:${cell.summary.info}\n`,
    );
    failed = true;
  }

  const projectPath = path.join(root, cell.dir, ".mf/doctor/project.json");
  if (!fs.existsSync(projectPath)) {
    process.stdout.write(`FAIL ${cell.dir} missing ${projectPath}\n`);
    failed = true;
    continue;
  }
  const project = JSON.parse(fs.readFileSync(projectPath, "utf8"));
  const recorded = project.bundler?.name;
  if (recorded !== cell.bundler) {
    process.stdout.write(`FAIL ${cell.dir} bundler ${recorded ?? "(none)"} !== ${cell.bundler}\n`);
    failed = true;
  }
  const expectedIncomplete = [...(cell.incompleteReasons ?? [])].sort();
  const incomplete = [...(report.status?.incompleteReasons ?? [])].sort();
  if (incomplete.join("\0") !== expectedIncomplete.join("\0")) {
    process.stdout.write(
      `FAIL ${cell.dir} incompleteReasons ${incomplete.join(", ") || "none"} !== ${expectedIncomplete.join(", ") || "none"}\n`,
    );
    failed = true;
  }
  const expectComplete = expectedIncomplete.length === 0;
  if (report.status?.complete !== expectComplete) {
    process.stdout.write(
      `FAIL ${cell.dir} status.complete ${String(report.status?.complete)} !== ${String(expectComplete)}\n`,
    );
    failed = true;
  }
}

process.exit(failed ? 1 : 0);
