import { describe, expect, it } from "vitest";
import { readFile } from "node:fs/promises";

describe("analysis ABBA benchmark mode", () => {
  it("keeps the absolute benchmark entrypoint and adds an optional ABBA flag", async () => {
    const script = await readFile("scripts/benchmark-analysis-cost.mjs", "utf8");
    const pkg = JSON.parse(await readFile("package.json", "utf8")) as {
      scripts: Record<string, string>;
    };
    expect(pkg.scripts["benchmark:analysis"]).toContain("scripts/benchmark-analysis-cost.mjs");
    expect(pkg.scripts["benchmark:analysis"]).not.toContain("--abba");
    expect(pkg.scripts["benchmark:analysis:abba"]).toContain("--abba");
    expect(script).toContain('process.argv.includes("--abba")');
    expect(script).toContain("--baseline-root");
    expect(script).toContain("runAbbaComparison");
  });
});
