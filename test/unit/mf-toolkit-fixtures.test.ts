import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { validatePayload } from "../helpers/schema-contract.js";
import { discoverWorkspaceProjects } from "../../src/workspace.js";
import type { ProjectFacts } from "../../src/types.js";

const repository = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

async function readJson<T>(relativePath: string): Promise<T> {
  const text = await fs.readFile(path.join(repository, relativePath), "utf8");
  return JSON.parse(text) as T;
}

describe("mf-toolkit fixtures (offline, #145)", () => {
  it("loads mf-bridge-entry host/remote project facts without network", async () => {
    const host = await readJson<ProjectFacts>(
      "fixtures/mf-bridge-entry/host/.mf/doctor/project.json",
    );
    const remote = await readJson<ProjectFacts>(
      "fixtures/mf-bridge-entry/remote/.mf/doctor/project.json",
    );

    await validatePayload(
      "project.schema.json",
      host,
      "fixtures/mf-bridge-entry/host/.mf/doctor/project.json",
    );
    await validatePayload(
      "project.schema.json",
      remote,
      "fixtures/mf-bridge-entry/remote/.mf/doctor/project.json",
    );
  });

  it("loads mf-ssr-fragment remotes in fragment URL mode (not remoteEntry.js)", async () => {
    const host = await readJson<ProjectFacts>(
      "fixtures/mf-ssr-fragment/host/.mf/doctor/project.json",
    );
    await validatePayload(
      "project.schema.json",
      host,
      "fixtures/mf-ssr-fragment/host/.mf/doctor/project.json",
    );
  });

  it("loads shared-inspector-mf2 shared-array evidence without network", async () => {
    const project = await readJson<ProjectFacts>(
      "fixtures/shared-inspector-mf2/.mf/doctor/project.json",
    );
    await validatePayload(
      "project.schema.json",
      project,
      "fixtures/shared-inspector-mf2/.mf/doctor/project.json",
    );
  });

  it("discovers toolkit golden trees via workspace project.json globs", async () => {
    const bridge = await discoverWorkspaceProjects({
      cwd: repository,
      roots: ["fixtures/mf-bridge-entry"],
    });
    expect(bridge).toHaveLength(2);

    const ssr = await discoverWorkspaceProjects({
      cwd: repository,
      roots: ["fixtures/mf-ssr-fragment"],
    });
    expect(ssr).toHaveLength(2);

    const inspector = await discoverWorkspaceProjects({
      cwd: repository,
      roots: ["fixtures/shared-inspector-mf2"],
    });
    expect(inspector).toHaveLength(1);
  });

  it("keeps classic component expose fixtures analyzable (negative control)", async () => {
    const classic = await readJson<ProjectFacts>(
      "fixtures/workspaces/clean/remote/.mf/doctor/project.json",
    );
    await validatePayload(
      "project.schema.json",
      classic,
      "fixtures/workspaces/clean/remote/.mf/doctor/project.json",
    );
  });
});
