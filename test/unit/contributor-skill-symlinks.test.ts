import { existsSync, lstatSync, readFileSync, readlinkSync, realpathSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "../..");

const CONTRIBUTOR_SKILLS = [
  "design-principles",
  "empirical-research",
  "project-goals",
  "repro-mfdoctor",
  "verify-mfdoctor",
] as const;

const TOOL_SKILL_DIRS = [".cursor/skills", ".claude/skills"] as const;

describe("contributor skill layout", () => {
  it("keeps each contributor skill canonical under .agents/skills", () => {
    for (const name of CONTRIBUTOR_SKILLS) {
      const canonical = join(repoRoot, ".agents/skills", name, "SKILL.md");
      expect(lstatSync(canonical).isFile(), canonical).toBe(true);
      expect(lstatSync(canonical).isSymbolicLink(), canonical).toBe(false);
      expect(readFileSync(canonical, "utf8")).toContain(`name: ${name}`);
    }
  });

  it("exposes the same skill trees through relative Cursor and Claude Code symlinks", () => {
    for (const name of CONTRIBUTOR_SKILLS) {
      const canonicalDir = realpathSync(join(repoRoot, ".agents/skills", name));
      const expectedTarget = `../../.agents/skills/${name}`;

      for (const toolDir of TOOL_SKILL_DIRS) {
        const linkPath = join(repoRoot, toolDir, name);
        expect(lstatSync(linkPath).isSymbolicLink(), linkPath).toBe(true);
        expect(readlinkSync(linkPath), linkPath).toBe(expectedTarget);
        expect(realpathSync(linkPath), linkPath).toBe(canonicalDir);
        expect(existsSync(join(linkPath, "SKILL.md")), `${linkPath}/SKILL.md`).toBe(true);
        expect(readFileSync(join(linkPath, "SKILL.md"), "utf8")).toBe(
          readFileSync(join(canonicalDir, "SKILL.md"), "utf8"),
        );
      }
    }
  });

  it("keeps the published mfdoctor skill canonical for npm packaging", () => {
    const publishedDir = join(repoRoot, "skills/mfdoctor");
    const published = join(publishedDir, "SKILL.md");
    expect(lstatSync(publishedDir).isDirectory()).toBe(true);
    expect(lstatSync(publishedDir).isSymbolicLink()).toBe(false);
    expect(lstatSync(published).isFile()).toBe(true);
    expect(lstatSync(published).isSymbolicLink()).toBe(false);

    const claudeLink = join(repoRoot, ".claude/skills/mfdoctor");
    expect(lstatSync(claudeLink).isSymbolicLink()).toBe(true);
    expect(readlinkSync(claudeLink)).toBe("../../skills/mfdoctor");
    expect(realpathSync(claudeLink)).toBe(realpathSync(publishedDir));
    expect(readFileSync(join(claudeLink, "SKILL.md"), "utf8")).toBe(
      readFileSync(published, "utf8"),
    );

    expect(existsSync(join(repoRoot, ".agents/skills/mfdoctor"))).toBe(false);
    expect(existsSync(join(repoRoot, ".cursor/skills/mfdoctor"))).toBe(false);
  });
});
