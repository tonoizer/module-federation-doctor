import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { checkPnpmPolicy } from "../../scripts/pnpm-policy-contract.js";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "../..");
const lockfile = readFileSync(join(repoRoot, "pnpm-lock.yaml"), "utf8");
const workspace = readFileSync(join(repoRoot, "pnpm-workspace.yaml"), "utf8");

// pnpm-workspace.yaml at 517d71d (pnpm 11 migration) turned the age gate off.
const historicalAgeZero = `saveExact: true
minimumReleaseAge: 0
`;

describe("pnpm install policy", () => {
  it("accepts the committed ten-day exact-exclude policy", () => {
    expect(checkPnpmPolicy(workspace, lockfile)).toEqual([]);
  });

  it("rejects the minimumReleaseAge: 0 policy from 517d71d", () => {
    const errors = checkPnpmPolicy(historicalAgeZero, lockfile);
    expect(errors.some((error) => error.includes("minimumReleaseAge is 0"))).toBe(true);
    expect(errors.some((error) => error.includes("set it to 14400"))).toBe(true);
  });

  it("rejects a package-name or wildcard age exclude", () => {
    const weakened = workspace.replace(
      "minimumReleaseAgeExclude:",
      "minimumReleaseAgeExclude:\n  - fast-uri\n  - fast-uri@*",
    );
    const errors = checkPnpmPolicy(weakened, lockfile);
    expect(
      errors.some((error) => error.includes('"fast-uri"') && error.includes("exact version")),
    ).toBe(true);
    expect(errors.some((error) => error.includes('"fast-uri@*"'))).toBe(true);
  });

  it("rejects an exact exclude the lockfile does not install", () => {
    const weakened = workspace.replace(
      "minimumReleaseAgeExclude:",
      "minimumReleaseAgeExclude:\n  - js-yaml@3.15.1 || 4.3.1",
    );
    const errors = checkPnpmPolicy(weakened, lockfile);
    expect(
      errors.some(
        (error) => error.includes("js-yaml@3.15.1") && error.includes("not in pnpm-lock.yaml"),
      ),
    ).toBe(true);
  });
});
