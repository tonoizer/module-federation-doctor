import fs from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import fg from "fast-glob";

function escapeData(value) {
  return value.replaceAll("%", "%25").replaceAll("\r", "%0D").replaceAll("\n", "%0A");
}

function escapeProperty(value) {
  return escapeData(value).replaceAll(":", "%3A").replaceAll(",", "%2C");
}

export function formatFindingAnnotation(finding) {
  const command = finding.severity === "error" ? "error" : "warning";
  const location = finding.location?.path ? `file=${escapeProperty(finding.location.path)},` : "";
  return `::${command} ${location}title=${escapeProperty(finding.ruleId)}::${escapeData(finding.message)}`;
}

async function main() {
  const files = await fg([
    "examples/mixed-federation/*/.mf/doctor/report.json",
    "examples/nested-federation/*/.mf/doctor/report.json",
  ]);
  let errors = 0;
  let warnings = 0;
  for (const file of files.sort()) {
    const report = JSON.parse(await fs.readFile(file, "utf8"));
    errors += report.summary.errors;
    warnings += report.summary.warnings;
    for (const finding of report.findings) {
      process.stdout.write(`${formatFindingAnnotation(finding)}\n`);
    }
  }
  process.stdout.write(`## mfdoctor\n\n- Errors: ${errors}\n- Warnings: ${warnings}\n`);
}

const invoked = process.argv[1];
if (invoked !== undefined && pathToFileURL(path.resolve(invoked)).href === import.meta.url) {
  await main();
}
