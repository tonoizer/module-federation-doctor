import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { analyzeFederation } from "../../src/engine.js";
import type { ProjectFacts } from "../../src/types.js";

const roots: string[] = [];

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => fs.rm(root, { recursive: true, force: true })));
});

function projectFacts(
  name: string,
  installed: Record<string, string>,
  requiredVersion: string,
): ProjectFacts {
  return {
    schemaVersion: 1,
    project: { name, root: "." },
    bundler: { name: "vite", mode: "ci" },
    capabilities: {
      config: true,
      sourceImports: true,
      manifest: false,
      stats: false,
      emittedAssets: false,
      installedVersions: true,
    },
    moduleFederation: {
      name,
      exposes: {},
      remotes: {},
      shared: {
        react: {
          package: "react",
          singleton: true,
          eager: false,
          requiredVersion,
          shareScope: ["default"],
        },
      },
    },
    dependencies: {
      declared: { react: requiredVersion },
      installed,
    },
    imports: {
      sourceFiles: [],
      specifiers: [],
      packages: [],
      dynamicPackages: [],
      remotes: [],
      unresolvedDynamic: [],
      evidenceSources: [],
    },
    artifacts: { emittedAssets: [] },
  };
}

async function federationFindings(projects: ProjectFacts[]): Promise<string[]> {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "mfdoctor-version-conflict-"));
  roots.push(root);
  const files: string[] = [];
  for (const project of projects) {
    const file = path.join(root, `${project.project.name}.json`);
    await fs.writeFile(file, JSON.stringify(project));
    files.push(file);
  }
  const result = await analyzeFederation(files);
  return result.findings.map((finding) => finding.ruleId);
}

describe("federation/version-conflict", () => {
  it("reports a conflict when installed versions cannot satisfy every consumer range", async () => {
    await expect(
      federationFindings([
        projectFacts("host", { react: "19.2.8" }, "^19.1.0"),
        projectFacts("remote", { react: "18.3.1" }, "^18.3.0"),
      ]),
    ).resolves.toContain("federation/version-conflict");
  });

  it("stays quiet when every installed version satisfies every consumer range", async () => {
    await expect(
      federationFindings([
        projectFacts("host", { react: "18.3.1" }, "^18.3.0"),
        projectFacts("remote", { react: "18.3.1" }, "^18.0.0"),
      ]),
    ).resolves.not.toContain("federation/version-conflict");
  });

  it("honors a consumer range when that project has no installed version", async () => {
    await expect(
      federationFindings([
        projectFacts("host", { react: "18.3.1" }, "^18.3.0"),
        projectFacts("remote", {}, "^19.1.0"),
      ]),
    ).resolves.toContain("federation/version-conflict");
  });

  it("stays quiet when the only installed version satisfies a consumer with no install", async () => {
    await expect(
      federationFindings([
        projectFacts("host", { react: "18.3.1" }, "^18.3.0"),
        projectFacts("remote", {}, "^18.0.0"),
      ]),
    ).resolves.not.toContain("federation/version-conflict");
  });

  it("strips workspace: prefixes from requiredVersion before comparing ranges", async () => {
    await expect(
      federationFindings([
        projectFacts("host", { react: "18.3.1" }, "workspace:^18.3.0"),
        projectFacts("remote", { react: "19.2.8" }, "workspace:^19.1.0"),
      ]),
    ).resolves.toContain("federation/version-conflict");
  });

  it("stays quiet when workspace: ranges match the installed versions", async () => {
    await expect(
      federationFindings([
        projectFacts("host", { react: "18.3.1" }, "workspace:^18.3.0"),
        projectFacts("remote", { react: "18.3.1" }, "workspace:^18.0.0"),
      ]),
    ).resolves.not.toContain("federation/version-conflict");
  });
});
