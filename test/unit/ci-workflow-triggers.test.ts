import { readdir, readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";

describe("CI workflow triggers", () => {
  it("restricts push to main when a workflow also runs on pull_request", async () => {
    const directory = ".github/workflows";
    const files = (await readdir(directory)).filter((file) => file.endsWith(".yml")).sort();
    expect(files.length).toBeGreaterThan(0);

    const violations: string[] = [];
    for (const file of files) {
      const source = await readFile(`${directory}/${file}`, "utf8");
      const hasPullRequest = /^on:\n(?:.*\n)*?  pull_request:/m.test(source);
      const pushBlock = /^  push:\n((?:    .*\n)*)/m.exec(source);
      if (!hasPullRequest || !pushBlock) continue;
      if (
        !/branches:\s*\[main\]/.test(pushBlock[1] ?? "") &&
        !/branches:\n\s+- main/.test(pushBlock[1] ?? "")
      )
        violations.push(`${file} triggers push without restricting branches to main`);
    }
    expect(violations, violations.join("\n")).toEqual([]);
  });
});
