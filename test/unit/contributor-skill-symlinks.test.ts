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

  it("exposes the same skill trees through directory-level Cursor and Claude Code symlinks", () => {
    const canonicalSkills = realpathSync(join(repoRoot, ".agents/skills"));

    for (const toolDir of TOOL_SKILL_DIRS) {
      const linkPath = join(repoRoot, toolDir);
      expect(lstatSync(linkPath).isSymbolicLink(), linkPath).toBe(true);
      expect(readlinkSync(linkPath), linkPath).toBe("../.agents/skills");
      expect(realpathSync(linkPath), linkPath).toBe(canonicalSkills);
    }

    for (const name of CONTRIBUTOR_SKILLS) {
      const canonicalDir = realpathSync(join(repoRoot, ".agents/skills", name));
      for (const toolDir of TOOL_SKILL_DIRS) {
        const skillPath = join(repoRoot, toolDir, name);
        expect(realpathSync(skillPath), skillPath).toBe(canonicalDir);
        expect(existsSync(join(skillPath, "SKILL.md")), `${skillPath}/SKILL.md`).toBe(true);
        expect(readFileSync(join(skillPath, "SKILL.md"), "utf8")).toBe(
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

    const agentsLink = join(repoRoot, ".agents/skills/mfdoctor");
    expect(lstatSync(agentsLink).isSymbolicLink()).toBe(true);
    expect(readlinkSync(agentsLink)).toBe("../../skills/mfdoctor");
    expect(realpathSync(agentsLink)).toBe(realpathSync(publishedDir));
    expect(readFileSync(join(agentsLink, "SKILL.md"), "utf8")).toBe(
      readFileSync(published, "utf8"),
    );

    for (const toolDir of TOOL_SKILL_DIRS) {
      const skillPath = join(repoRoot, toolDir, "mfdoctor");
      expect(realpathSync(skillPath), skillPath).toBe(realpathSync(publishedDir));
      expect(readFileSync(join(skillPath, "SKILL.md"), "utf8")).toBe(
        readFileSync(published, "utf8"),
      );
    }
  });
});
