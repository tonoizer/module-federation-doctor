import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { buildVerificationPlan, renderVerificationPlan } from "../../src/agent-prompt.js";
import type { DoctorReport } from "../../src/types.js";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "../..");

const REFRESH =
  "Refresh .cursor/skills/verify-mfdoctor evidence in the same pull request so it matches the current CLI.";

interface InventoryFile {
  ruleCount: number;
  rules: Array<{ id: string }>;
}

function read(relativePath: string): string {
  return readFileSync(join(repoRoot, relativePath), "utf8");
}

function noteField(notes: string, key: string): string | undefined {
  return new RegExp(`^${key}: (.*)$`, "m").exec(notes)?.[1];
}

function rulesEvidenceErrors(
  inventory: InventoryFile,
  notes: string,
  excerpt: string,
  featureDoc: string,
): string[] {
  const errors: string[] = [];
  const noted = Number(noteField(notes, "ruleCount"));
  if (noted !== inventory.ruleCount) {
    errors.push(
      `${REFRESH} evidence/rules/notes.txt ruleCount is ${noted}; fixtures/rule-inventory/v1.json ruleCount is ${inventory.ruleCount}.`,
    );
  }
  const catalog = JSON.parse(excerpt) as { ruleCount?: number; sampleIds?: string[] };
  if (catalog.ruleCount !== inventory.ruleCount) {
    errors.push(
      `${REFRESH} evidence/rules/stdout-catalog-excerpt.json ruleCount is ${catalog.ruleCount}; fixtures/rule-inventory/v1.json ruleCount is ${inventory.ruleCount}.`,
    );
  }
  const ids = new Set(inventory.rules.map((rule) => rule.id));
  for (const key of ["one-id", "vite-only-id", "ssr-id"]) {
    const id = noteField(notes, key);
    if (id && ids.has(id)) continue;
    errors.push(
      `${REFRESH} evidence/rules/notes.txt ${key} is ${id ?? "missing"}; that id must stay in the rule inventory.`,
    );
  }
  for (const id of catalog.sampleIds ?? []) {
    if (ids.has(id)) continue;
    errors.push(
      `${REFRESH} evidence/rules/stdout-catalog-excerpt.json sample id ${id} is not in the rule inventory.`,
    );
  }
  const documented = /ruleCount` is `(\d+)`/.exec(featureDoc);
  const documentedCount = documented?.[1];
  if (documentedCount !== undefined && Number(documentedCount) !== inventory.ruleCount) {
    errors.push(
      `${REFRESH} features/rules.md says ruleCount is ${documentedCount}; fixtures/rule-inventory/v1.json ruleCount is ${inventory.ruleCount}.`,
    );
  }
  return errors;
}

function checkRebuildLine(): string {
  const report: DoctorReport = {
    schemaVersion: 1,
    capabilities: {
      config: true,
      sourceImports: true,
      manifest: false,
      stats: false,
      emittedAssets: false,
      installedVersions: true,
    },
    summary: { projects: 1, info: 0, warnings: 0, errors: 0 },
    findings: [],
  };
  const rendered = renderVerificationPlan(buildVerificationPlan(report, { analysisKind: "check" }));
  const line = rendered.split("\n").find((item) => item.startsWith("- Rebuild required:"));
  if (!line) throw new Error("verification plan did not render a rebuild line");
  return line;
}

const promptEvidence = [
  ".cursor/skills/verify-mfdoctor/evidence/prompt/stdout.txt",
  ".cursor/skills/verify-mfdoctor/evidence/prompt/stdout-top.txt",
  ".cursor/skills/verify-mfdoctor/evidence/plugin-emit/build-stdout.txt",
];

describe("verify-mfdoctor evidence", () => {
  const inventory = JSON.parse(read("fixtures/rule-inventory/v1.json")) as InventoryFile;

  it("keeps the rules catalog evidence aligned with the inventory", () => {
    const errors = rulesEvidenceErrors(
      inventory,
      read(".cursor/skills/verify-mfdoctor/evidence/rules/notes.txt"),
      read(".cursor/skills/verify-mfdoctor/evidence/rules/stdout-catalog-excerpt.json"),
      read(".cursor/skills/verify-mfdoctor/features/rules.md"),
    );
    expect(errors, errors.join("\n")).toEqual([]);
  });

  it("keeps saved prompts on the current rebuild-required line", () => {
    const line = checkRebuildLine();
    const missing = promptEvidence.filter((relativePath) => !read(relativePath).includes(line));
    expect(
      missing,
      `${REFRESH} These files are missing \`${line}\`: ${missing.join(", ")}`,
    ).toEqual([]);
  });
});
