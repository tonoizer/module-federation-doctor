import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { buildVerificationPlan, renderVerificationPlan } from "../../src/agent-prompt.js";
import type { DoctorReport } from "../../src/types.js";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "../..");
const evidenceRoot = join(repoRoot, ".cursor/skills/verify-mfdoctor/evidence");

const REFRESH =
  "Refresh .cursor/skills/verify-mfdoctor/evidence/capabilities and evidence/check in the same pull request so they match the current CLI.";

interface InventoryFile {
  ruleCount: number;
  rules: Array<{ id: string }>;
}

function read(relativePath: string): string {
  return readFileSync(join(repoRoot, relativePath), "utf8");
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

describe("verify-mfdoctor evidence", () => {
  const inventory = JSON.parse(read("fixtures/rule-inventory/v1.json")) as InventoryFile;

  it("keeps only the two canonical committed evidence examples", () => {
    const entries = readdirSync(evidenceRoot, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .sort();
    expect(entries).toEqual(["capabilities", "check"]);
  });

  it("keeps the capabilities example on the current package contract", () => {
    const capabilities = JSON.parse(
      read(".cursor/skills/verify-mfdoctor/evidence/capabilities/stdout.json"),
    ) as { package?: { name?: string }; schemaVersion?: number };
    expect(capabilities.package?.name).toBe("@tonoizer/mfdoctor");
    expect(capabilities.schemaVersion).toBe(1);
    expect(read(".cursor/skills/verify-mfdoctor/evidence/capabilities/exit-code.txt").trim()).toBe(
      "0",
    );
  });

  it("keeps the check example on a real finding and incomplete status", () => {
    const report = JSON.parse(
      read(".cursor/skills/verify-mfdoctor/evidence/check/stdout.json"),
    ) as {
      findings?: Array<{ ruleId?: string }>;
      status?: { complete?: boolean };
    };
    expect(
      report.findings?.some((finding) => finding.ruleId === "config/remote-http-insecure"),
    ).toBe(true);
    expect(report.status?.complete).toBe(false);
    expect(read(".cursor/skills/verify-mfdoctor/evidence/check/notes.txt")).toContain(
      "config/remote-http-insecure",
    );
  });

  it("keeps the rules feature doc aligned with the inventory", () => {
    const featureDoc = read(".cursor/skills/verify-mfdoctor/features/rules.md");
    const documented = /ruleCount` is `(\d+)`/.exec(featureDoc);
    expect(documented?.[1], REFRESH).toBe(String(inventory.ruleCount));
    expect(featureDoc).toContain("artifact/manifest-ssr-remote-entry-missing");
    expect(featureDoc).toContain("federation/vite-webpack-nonsingleton-share");
    const ids = new Set(inventory.rules.map((rule) => rule.id));
    expect(ids.has("artifact/manifest-ssr-remote-entry-missing")).toBe(true);
    expect(ids.has("federation/vite-webpack-nonsingleton-share")).toBe(true);
  });

  it("renders the current rebuild-required line for check verification plans", () => {
    expect(checkRebuildLine()).toMatch(/Rebuild required:/);
  });
});
