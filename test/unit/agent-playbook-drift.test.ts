import { describe, expect, it } from "vitest";
import { playbookDriftErrors, readPlaybookFiles } from "../../scripts/agent-playbook-drift.mjs";

describe("agent playbook drift", () => {
  it("keeps AGENTS.md and skills/mfdoctor/SKILL.md aligned on commands, flags, and rules", () => {
    const errors = playbookDriftErrors(readPlaybookFiles());
    expect(errors, errors.join("\n")).toEqual([]);
  });

  it("fails when the published skill drops a hard rule", () => {
    const files = readPlaybookFiles();
    const skill = files["skills/mfdoctor/SKILL.md"];
    if (!skill) throw new Error("missing skills/mfdoctor/SKILL.md");
    files["skills/mfdoctor/SKILL.md"] = skill.replace(
      "No suppressions unless the user asked.",
      "Suppressions are optional.",
    );
    const errors = playbookDriftErrors(files);
    expect(errors.some((error) => error.includes("No suppressions unless the user asked."))).toBe(
      true,
    );
  });
});
