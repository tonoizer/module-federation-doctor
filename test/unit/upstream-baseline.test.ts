import fs from "node:fs";
import { describe, expect, it } from "vitest";
import { KNOWN_FIELDS, KNOWN_SHARED_CONFIG_KEYS } from "../../src/canonical-config.js";
import { KNOWN_EXPOSE_CONFIG_KEYS } from "../../src/normalize.js";
import { UPSTREAM_RUNTIME_ERROR_CODES } from "../../src/upstream-error-codes.js";

const baseline = JSON.parse(
  fs.readFileSync(new URL("../../fixtures/upstream-baseline.json", import.meta.url), "utf8"),
) as {
  commits: Record<string, string>;
  packages: Record<string, string>;
  errorCodes: string[];
  options: Record<string, string[]>;
};

function missing(surfaces: string[], known: ReadonlySet<string>): string[] {
  return surfaces
    .flatMap((surface) => {
      const keys = baseline.options[surface];
      if (!keys?.length) throw new Error(`Empty upstream surface: ${surface}`);
      return keys;
    })
    .filter((key) => !known.has(key));
}

describe("upstream baseline", () => {
  it("recognizes every reviewed upstream option", () => {
    expect(missing(["core.options", "vite.options"], KNOWN_FIELDS)).toEqual([]);
    expect(missing(["core.shared", "vite.shared"], KNOWN_SHARED_CONFIG_KEYS)).toEqual([]);
    expect(missing(["core.exposes", "vite.exposes"], KNOWN_EXPOSE_CONFIG_KEYS)).toEqual([]);
  });

  it("documents exactly the reviewed upstream runtime error codes", () => {
    expect([...UPSTREAM_RUNTIME_ERROR_CODES].sort()).toEqual(
      baseline.errorCodes.filter((code) => code.startsWith("RUNTIME-")),
    );
  });

  it("pins immutable commits and exact package versions", () => {
    for (const commit of Object.values(baseline.commits)) expect(commit).toMatch(/^[a-f0-9]{40}$/);
    for (const version of Object.values(baseline.packages))
      expect(version).toMatch(/^\d+\.\d+\.\d+$/);
  });
});
