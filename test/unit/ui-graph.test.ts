import { describe, expect, it } from "vitest";
import { buildUiPayload, reportFromFindings } from "../../src/ui-graph.js";
import type { ProjectFacts } from "../../src/types.js";

function project(
  name: string,
  federation: NonNullable<ProjectFacts["moduleFederation"]>,
): ProjectFacts {
  return {
    schemaVersion: 1,
    project: { name, root: "." },
    bundler: { name: "vite", mode: "production" },
    capabilities: {
      config: true,
      sourceImports: false,
      manifest: false,
      stats: false,
      emittedAssets: false,
      installedVersions: true,
    },
    moduleFederation: federation,
    dependencies: { declared: { react: "^18" }, installed: { react: "18.3.1" } },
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

describe("ui graphs", () => {
  it("builds remotes, shared, and orchestration graphs", () => {
    const host = project("host", {
      name: "host",
      exposes: {},
      remotes: {
        remote: {
          name: "remote",
          entry: "http://localhost:3001/mf-manifest.json",
          shareScope: ["default"],
        },
      },
      shared: {
        react: {
          package: "react",
          singleton: true,
          eager: false,
          shareScope: ["default"],
          requiredVersion: "^18",
        },
      },
      experiments: {
        asyncStartup: false,
        externalRuntime: true,
        provideExternalRuntime: false,
      },
    });
    const remote = project("remote-app", {
      name: "remote",
      exposes: { "./Button": "./src/Button.tsx" },
      remotes: {},
      shared: {
        react: {
          package: "react",
          singleton: true,
          eager: false,
          shareScope: ["default"],
          requiredVersion: "^18",
        },
      },
      experiments: {
        asyncStartup: false,
        externalRuntime: false,
        provideExternalRuntime: true,
      },
    });
    const report = reportFromFindings([host, remote], []);
    const ui = buildUiPayload([host, remote], report);
    expect(ui.graphs.remotes.edges).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ source: "project:host", target: "project:remote-app" }),
      ]),
    );
    expect(ui.graphs.shared.nodes.map((node) => node.id)).toContain("shared:react");
    expect(ui.graphs.orchestration.nodes).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: "expose", id: expect.stringContaining("Button") }),
        expect.objectContaining({ id: "runtime:external" }),
      ]),
    );
  });

  it("keeps explicit federation groups separate in every graph", () => {
    const checkoutHost = project("host", {
      name: "host",
      exposes: {},
      remotes: {},
      shared: {
        react: { package: "react", singleton: true, eager: false, shareScope: ["default"] },
      },
      experiments: { asyncStartup: false, externalRuntime: true, provideExternalRuntime: false },
    });
    checkoutHost.project.federationGroup = "checkout";
    const catalogHost = structuredClone(checkoutHost);
    catalogHost.project.federationGroup = "catalog";

    const ui = buildUiPayload(
      [checkoutHost, catalogHost],
      reportFromFindings([checkoutHost, catalogHost], []),
    );
    const projectIds = ui.graphs.remotes.nodes
      .filter((node) => node.kind === "project")
      .map((node) => node.id);
    expect(new Set(projectIds).size).toBe(2);
    expect(projectIds).toEqual(["project:group:catalog:host", "project:group:checkout:host"]);
    expect(ui.graphs.shared.nodes.map((node) => node.id)).toEqual([
      "project:group:catalog:host",
      "project:group:checkout:host",
      "shared:group:catalog:react",
      "shared:group:checkout:react",
    ]);
    expect(
      ui.graphs.orchestration.nodes
        .filter((node) => node.kind === "runtime")
        .map((node) => node.id),
    ).toEqual(["runtime:external:catalog", "runtime:external:checkout"]);
  });
});
