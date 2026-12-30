import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

export const PLAYBOOK_FILES = ["AGENTS.md", "skills/mfdoctor/SKILL.md"];

export const REQUIRED_COMMANDS = [
  "mfdoctor capabilities",
  "mfdoctor check --ci --format terminal,json,sarif",
  "--diagnostics-dir .mf/doctor/diagnostics",
  "mfdoctor prompt --finding <ruleId|fingerprint> .mf/doctor/report.json",
];

export const REQUIRED_FLAGS = ["--ci", "--format", "--diagnostics-dir", "--finding"];

export const REQUIRED_RULES = [
  "No suppressions unless the user asked.",
  "No network command (including `compare` and `probe`) unless explicitly requested.",
  "Do not claim green from `check` alone.",
  "doctor/partial-analysis",
];

export const REQUIRED_EXIT_CODES = [
  ["0", "Policy passed"],
  ["1", "Policy failed"],
  ["2", "Analysis incomplete"],
];

export const REQUIRED_OUT_OF_SCOPE = [
  "MCP servers for mfdoctor",
  "VS Code problem matchers",
  "`check --watch`",
  "HTML UI / `--ui` dashboard",
  "In-browser doctor / runtime agent injection",
  "A general `--fix` that mutates the project without a finding-driven change",
  "New bundler adapters",
  "A client-bundle doctor",
  "Scraping private Module Federation fields",
];

function normalize(source) {
  return source.replaceAll("\r\n", "\n");
}

function bashBlocks(source) {
  return [...normalize(source).matchAll(/```bash\n([\s\S]*?)```/g)].map((match) =>
    match[1]
      .replaceAll(/\\\n\s*/g, " ")
      .replaceAll(/\s+/g, " ")
      .trim(),
  );
}

export function extractPlaybookContract(source) {
  const text = normalize(source);
  return {
    commands: bashBlocks(text).filter((block) => block.includes("mfdoctor")),
    flags: REQUIRED_FLAGS.filter((flag) => text.includes(flag)),
    rules: REQUIRED_RULES.filter((rule) => text.includes(rule)),
    exitCodes: REQUIRED_EXIT_CODES.filter(
      ([code, meaning]) => text.includes(`| \`${code}\``) && text.includes(meaning),
    ).map(([code]) => code),
    outOfScope: REQUIRED_OUT_OF_SCOPE.filter((item) => text.includes(item)),
  };
}

export function playbookDriftErrors(files) {
  const errors = [];
  const contracts = {};
  for (const [label, source] of Object.entries(files)) {
    const text = normalize(source);
    const contract = extractPlaybookContract(text);
    contracts[label] = contract;
    for (const command of REQUIRED_COMMANDS) {
      if (!contract.commands.some((block) => block.includes(command)))
        errors.push(`${label} is missing command: ${command}`);
    }
    for (const flag of REQUIRED_FLAGS) {
      if (!contract.flags.includes(flag)) errors.push(`${label} is missing flag: ${flag}`);
    }
    for (const rule of REQUIRED_RULES) {
      if (!contract.rules.includes(rule)) errors.push(`${label} is missing rule: ${rule}`);
    }
    for (const [code] of REQUIRED_EXIT_CODES) {
      if (!contract.exitCodes.includes(code)) errors.push(`${label} is missing exit code ${code}`);
    }
    for (const item of REQUIRED_OUT_OF_SCOPE) {
      if (!contract.outOfScope.includes(item))
        errors.push(`${label} is missing out-of-scope item: ${item}`);
    }
  }
  const labels = Object.keys(contracts);
  if (labels.length >= 2) {
    const [first, ...rest] = labels;
    for (const label of rest) {
      for (const key of ["commands", "flags", "rules", "exitCodes", "outOfScope"]) {
        const left = JSON.stringify(contracts[first][key]);
        const right = JSON.stringify(contracts[label][key]);
        if (left !== right)
          errors.push(`${first} and ${label} drifted on ${key}: ${left} vs ${right}`);
      }
    }
  }
  return errors;
}

export function readPlaybookFiles(base = root) {
  return Object.fromEntries(
    PLAYBOOK_FILES.map((relativePath) => [
      relativePath,
      fs.readFileSync(path.join(base, relativePath), "utf8"),
    ]),
  );
}

const isDirectRun =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectRun) {
  const errors = playbookDriftErrors(readPlaybookFiles());
  if (errors.length > 0) {
    console.error(errors.join("\n"));
    process.exitCode = 1;
  } else {
    console.log(
      "AGENTS.md and skills/mfdoctor/SKILL.md share the same commands, flags, and rules.",
    );
  }
}
