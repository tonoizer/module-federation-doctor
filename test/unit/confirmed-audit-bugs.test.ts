import { spawnSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { asSinglePlugin } from "../helpers/plugin.js";
import { readCanonicalModuleFederationConfig } from "../../src/canonical-config.js";
import { parseArgs } from "../../src/cli.js";
import { collectProjectFacts } from "../../src/collect.js";
import { resolveOptions } from "../../src/config.js";
import { analyze, analyzeFederation } from "../../src/engine.js";
import { migratedFederationEvidenceRules } from "../../src/evidence-federation-bridge.js";
import { createEvidenceRolloutController } from "../../src/evidence-rollout.js";
import { webpackDoctor } from "../../src/plugin.js";
import { writeReports } from "../../src/reporters.js";
import type { RuleReasonCode } from "../../src/rule-contract.js";
import { ruleInventory } from "../../src/rule-inventory.js";
import { builtInRules } from "../../src/rules.js";
import { analyzeRuntime, loadRuntimeTraceFile } from "../../src/runtime-trace.js";
import type { DoctorReport, ProjectFacts, RuleContext } from "../../src/types.js";
import { redact } from "../../src/utils.js";
import { checkPnpmPolicy } from "../../scripts/pnpm-policy-contract.js";

const roots: string[] = [];

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => fs.rm(root, { recursive: true, force: true })));
});

async function tempRoot(prefix: string): Promise<string> {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
  roots.push(root);
  return root;
}

function projectFacts(name: string, overrides: Partial<ProjectFacts> = {}): ProjectFacts {
  return {
    schemaVersion: 1,
    project: { name, root: "." },
    bundler: { name: "vite", mode: "production" },
    capabilities: {
      config: true,
      sourceImports: true,
      manifest: true,
      stats: false,
      emittedAssets: true,
      installedVersions: true,
    },
    moduleFederation: {
      name,
      exposes: {},
      remotes: {},
      shared: {},
    },
    dependencies: { declared: {}, installed: {} },
    imports: {
      sourceFiles: [],
      specifiers: [],
      packages: [],
      dynamicPackages: [],
      remotes: [],
      unresolvedDynamic: [],
      evidenceSources: ["source"],
    },
    artifacts: { emittedAssets: ["remoteEntry.js"] },
    ...overrides,
  };
}

async function runRule(id: string, facts: ProjectFacts) {
  const findings: Array<{ evidence?: Record<string, unknown> }> = [];
  const rule = builtInRules.find((item) => item.meta.id === id);
  if (!rule) throw new Error(`missing rule ${id}`);
  const context: RuleContext = {
    facts,
    options: {},
    report: (finding) => findings.push(finding),
  };
  await rule.check(context);
  return findings;
}

describe("confirmed audit bugs", () => {
  it("redacts signed query values and free-text Bearer tokens", () => {
    expect(
      redact("https://cdn.example.test/remoteEntry.js?sig=abc123&signature=def456&safe=yes"),
    ).toBe("https://cdn.example.test/remoteEntry.js?sig=[REDACTED]&signature=[REDACTED]&safe=yes");
    expect(redact("Authorization failed for Bearer abcdefghijklmnop")).toBe(
      "Authorization failed for Bearer [REDACTED]",
    );
    expect(redact("Bearer authentication is required")).toBe("Bearer authentication is required");
  });

  it("parses TypeScript syntax in .mts and .cts without dropping specifiers", async () => {
    const root = await tempRoot("mfdoctor-mts-");
    await fs.mkdir(path.join(root, "src"));
    await fs.writeFile(path.join(root, "package.json"), JSON.stringify({ name: "mts-fixture" }));
    await fs.writeFile(
      path.join(root, "src/entry.mts"),
      'import type { Demo } from "demo-types";\nimport "react";\nexport type { Demo };\n',
    );
    await fs.writeFile(
      path.join(root, "src/entry.cts"),
      'import type { Demo } from "demo-types";\nimport "lodash";\nexport type { Demo };\n',
    );

    const facts = await collectProjectFacts(
      await resolveOptions({
        root,
        include: ["src/**/*.{mts,cts}"],
      }),
    );

    expect(facts.imports.specifiers).toEqual(expect.arrayContaining(["react", "lodash"]));
    expect(facts.imports.unresolvedDynamic).toEqual([]);
  });

  it("accepts protocol-relative remote entries and still rejects bare names", async () => {
    const valid = projectFacts("host", {
      moduleFederation: {
        name: "host",
        exposes: {},
        remotes: {
          shop: {
            name: "shop",
            entry: "//cdn.example.test/shop/remoteEntry.js",
            shareScope: "default",
          },
        },
        shared: {},
      },
    });
    const invalid = projectFacts("host", {
      moduleFederation: {
        name: "host",
        exposes: {},
        remotes: { shop: { name: "shop", entry: "shop", shareScope: "default" } },
        shared: {},
      },
    });

    expect(await runRule("config/remote-entry-invalid", valid)).toEqual([]);
    expect(await runRule("config/remote-entry-invalid", invalid)).toHaveLength(1);
  });

  it("checks prefix and subpath shared keys against the installed package", async () => {
    const facts = projectFacts("host", {
      dependencies: { declared: { react: "^18.0.0" }, installed: { react: "19.1.1" } },
      moduleFederation: {
        name: "host",
        exposes: {},
        remotes: {},
        shared: {
          "react/": {
            package: "react",
            singleton: true,
            eager: false,
            requiredVersion: "^18.0.0",
            shareScope: "default",
          },
          "react/jsx-runtime": {
            package: "react",
            singleton: true,
            eager: false,
            requiredVersion: "^18.0.0",
            shareScope: "default",
          },
        },
      },
    });

    const findings = await runRule("shared/version-unsatisfied", facts);
    expect(findings).toHaveLength(2);
    expect(findings.map((finding) => finding.evidence?.installed)).toEqual(["19.1.1", "19.1.1"]);
  });

  it("lists every applicable bundler on ssr/remote-entry-target-mismatch", () => {
    const entry = ruleInventory.find((item) => item.id === "ssr/remote-entry-target-mismatch");
    expect(entry?.applicability.bundlers?.map((item) => item.name)).toEqual([
      "vite",
      "rspack",
      "rsbuild",
      "webpack",
      "modern",
    ]);
  });

  it("runs ssr/remote-entry-target-mismatch on webpack", async () => {
    const root = await tempRoot("mfdoctor-ssr-webpack-");
    await fs.mkdir(path.join(root, "src"));
    await fs.writeFile(path.join(root, "package.json"), JSON.stringify({ name: "ssr-webpack" }));
    await fs.writeFile(path.join(root, "src/index.ts"), "export {};\n");
    const result = await analyze({
      root,
      bundler: "webpack",
      mode: "ci",
      output: { formats: [] },
      moduleFederation: {
        name: "ssr_host",
        exposes: {},
        remotes: {
          shop: { name: "shop", entry: "http://x/remoteEntry.ssr.js", shareScope: "default" },
        },
        shared: {},
        experiments: {
          asyncStartup: false,
          externalRuntime: false,
          provideExternalRuntime: false,
          optimization: { target: "web" },
        },
      },
      rules: {
        "artifact/remote-entry-missing": "off",
        "artifact/types-missing": "off",
        "config/plugin-package-mismatch": "off",
        "doctor/partial-analysis": "off",
      },
    });
    expect(result.report.findings.map((finding) => finding.ruleId)).toContain(
      "ssr/remote-entry-target-mismatch",
    );
  });

  it("keeps legacy federation findings in v2-preview", async () => {
    const root = await tempRoot("mfdoctor-v2-preview-");
    const host = projectFacts("host", {
      moduleFederation: {
        name: "shop",
        exposes: {},
        remotes: {},
        shared: {
          react: { package: "react", singleton: true, eager: false, shareScope: "default" },
        },
        shareStrategy: "version-first",
      },
      imports: {
        sourceFiles: [],
        specifiers: [],
        packages: ["react", "lodash"],
        dynamicPackages: [],
        remotes: [],
        unresolvedDynamic: [],
        evidenceSources: ["source"],
      },
    });
    const remote = projectFacts("remote", {
      moduleFederation: {
        name: "catalog",
        exposes: {},
        remotes: {},
        shared: {},
        shareStrategy: "loaded-first",
      },
      imports: {
        sourceFiles: [],
        specifiers: [],
        packages: ["react", "lodash"],
        dynamicPackages: [],
        remotes: [],
        unresolvedDynamic: [],
        evidenceSources: ["source"],
      },
    });
    const files = [path.join(root, "host.json"), path.join(root, "remote.json")];
    await fs.writeFile(files[0]!, JSON.stringify(host));
    await fs.writeFile(files[1]!, JSON.stringify(remote));

    const legacy = await analyzeFederation(files);
    const preview = await analyzeFederation(files, {
      evidenceRollout: createEvidenceRolloutController({
        scopes: { "federation-workspace": "v2-preview" },
      }),
    });

    expect(legacy.findings.map((finding) => finding.ruleId)).toContain(
      "federation/share-strategy-mismatch",
    );
    expect(preview.findings.map((finding) => finding.ruleId)).toEqual(
      legacy.findings.map((finding) => finding.ruleId),
    );
  });

  it("does not label incomplete adapter analysis as a policy failure", async () => {
    const root = await tempRoot("mfdoctor-plugin-incomplete-");
    await fs.mkdir(path.join(root, "src"));
    await fs.mkdir(path.join(root, "dist"));
    await fs.writeFile(path.join(root, "src/a.ts"), "export {};\n");
    await fs.writeFile(path.join(root, "src/b.ts"), "export {};\n");
    await fs.writeFile(path.join(root, "dist/remoteEntry.js"), "export {};\n");
    await fs.writeFile(
      path.join(root, "package.json"),
      JSON.stringify({
        name: "plugin-incomplete",
        dependencies: { "@module-federation/enhanced": "1.0.0" },
      }),
    );
    const taps: Array<
      (compilation: { assets: Record<string, unknown>; errors: Error[] }) => Promise<void>
    > = [];
    const compiler = {
      context: root,
      options: { mode: "production", output: { path: path.join(root, "dist") } },
      hooks: {
        afterEmit: {
          tapPromise(
            _name: string,
            fn: (compilation: {
              assets: Record<string, unknown>;
              errors: Error[];
            }) => Promise<void>,
          ) {
            taps.push(fn);
          },
        },
      },
    };
    const raw = webpackDoctor.raw(
      {
        root,
        moduleFederation: {
          name: "webpack_incomplete",
          filename: "remoteEntry.js",
          exposes: {},
          shared: {},
        },
        mode: "ci",
        output: { formats: ["json"] },
        analysisBudgets: { maxFiles: 1 },
        rules: {
          "artifact/remote-entry-missing": "off",
          "artifact/types-missing": "off",
          "config/plugin-package-mismatch": "off",
        },
      },
      { framework: "webpack", versions: { unplugin: "3.3.0" }, webpack: { compiler } } as never,
    );
    asSinglePlugin(raw).webpack!(compiler as never);
    const compilation = { assets: { "remoteEntry.js": {} }, errors: [] as Error[] };
    await expect(taps[0]!(compilation)).rejects.toThrow(/could not complete analysis/);
    expect(compilation.errors.map((error) => error.message).join("\n")).not.toMatch(
      /mfdoctor policy failed/,
    );
  });

  it("returns exit 2 when runtime correlation is incomplete", async () => {
    const root = await tempRoot("mfdoctor-runtime-incomplete-");
    const tracePath = path.join(root, "trace.json");
    await fs.writeFile(tracePath, JSON.stringify({ traceId: "runtime", outcome: "success" }));
    const projectPath = path.join(root, "project.json");
    await fs.writeFile(
      projectPath,
      JSON.stringify(
        projectFacts("host", {
          capabilities: {
            config: true,
            sourceImports: true,
            manifest: true,
            stats: false,
            emittedAssets: false,
            installedVersions: true,
          },
        }),
      ),
    );

    const result = await analyzeRuntime({
      tracePath,
      projectFiles: [projectPath],
      formats: [],
    });
    expect(result.report.status?.complete).toBe(false);
    expect(result.exitCode).toBe(2);
  });

  it("classifies unreadable runtime traces as read or permission failures", async () => {
    const root = await tempRoot("mfdoctor-runtime-read-");
    const directory = path.join(root, "trace-dir");
    await fs.mkdir(directory);
    await expect(loadRuntimeTraceFile(directory)).rejects.toMatchObject({
      failureCode: "read-failed",
    });

    const privateFile = path.join(root, "private.json");
    await fs.writeFile(privateFile, "{}\n");
    await fs.chmod(privateFile, 0);
    try {
      await expect(loadRuntimeTraceFile(privateFile)).rejects.toMatchObject({
        failureCode: "permission-denied",
      });
    } finally {
      await fs.chmod(privateFile, 0o644);
    }
  });

  it("marks SARIF incomplete when report status is omitted", async () => {
    const output = await tempRoot("mfdoctor-sarif-status-");
    const report = {
      schemaVersion: 1,
      capabilities: {
        config: true,
        sourceImports: false,
        manifest: false,
        stats: false,
        emittedAssets: false,
        installedVersions: false,
      },
      summary: { projects: 1, info: 0, warnings: 0, errors: 0 },
      findings: [],
    } as DoctorReport;
    await writeReports(projectFacts("demo"), report, output, ["sarif"]);
    const sarif = JSON.parse(await fs.readFile(path.join(output, "results.sarif"), "utf8")) as {
      runs: Array<{
        properties: { complete: boolean };
        invocations: Array<{ executionSuccessful: boolean }>;
      }>;
    };
    expect(sarif.runs[0]?.properties.complete).toBe(false);
    expect(sarif.runs[0]?.invocations[0]?.executionSuccessful).toBe(false);
  });

  it("gives every SARIF result a location so code scanning displays it", async () => {
    const output = await tempRoot("mfdoctor-sarif-location-");
    const finding = {
      schemaVersion: 1 as const,
      ruleId: "config/name-required",
      severity: "error" as const,
      message: "missing",
      project: "demo",
      evidence: {},
    };
    const report = {
      schemaVersion: 1,
      summary: { projects: 1, info: 0, warnings: 0, errors: 2 },
      findings: [
        { ...finding, fingerprint: "a" },
        { ...finding, fingerprint: "b", location: { path: "src/a.ts" } },
      ],
    } as unknown as DoctorReport;
    await writeReports(projectFacts("demo"), report, output, ["sarif"]);
    const sarif = JSON.parse(await fs.readFile(path.join(output, "results.sarif"), "utf8")) as {
      runs: Array<{ results: Array<{ locations: unknown[] }> }>;
    };
    const locations = (uri: string) => [
      { physicalLocation: { artifactLocation: { uri }, region: { startLine: 1 } } },
    ];
    expect(sarif.runs[0]?.results.map((item) => item.locations)).toEqual([
      locations("package.json"),
      locations("src/a.ts"),
    ]);
  });

  it("rejects empty --baseline= and --out= values", () => {
    expect(() => parseArgs(["check", "--baseline="])).toThrow("--baseline needs a file path");
    expect(() => parseArgs(["baseline", "generate", "--out="])).toThrow("--out needs a file path");
  });

  it("does not let --glob consume a following flag", () => {
    expect(() => parseArgs(["federation", "--workspace", "--glob", "--format", "json"])).toThrow(
      "--glob needs a pattern",
    );
    expect(
      parseArgs(["federation", "--workspace", "--glob", "**/.mf/doctor/project.json"]).globs,
    ).toEqual(["**/.mf/doctor/project.json"]);
  });

  it("includes evidence-inconclusive in the exported rule reason codes", () => {
    const code: RuleReasonCode = "evidence-inconclusive";
    expect(code).toBe("evidence-inconclusive");
  });

  it("keeps unreadable config arrays opaque instead of empty", () => {
    const exposes = new Proxy(["./button"], {
      getOwnPropertyDescriptor(target, key) {
        if (key === "length") throw new Error("unreadable length");
        return Reflect.getOwnPropertyDescriptor(target, key);
      },
    });
    const config = readCanonicalModuleFederationConfig({ exposes, remotes: {}, shared: {} });
    expect(config?.declared.collections.exposes.map((entry) => entry.key)).toEqual(["[opaque]"]);
    expect(config?.diagnostics.some((item) => item.code === "access-error")).toBe(true);
  });

  it("does not treat a missing federation oracle as a pass", async () => {
    const rule = migratedFederationEvidenceRules.find(
      (item) => item.meta.id === "federation/share-strategy-mismatch",
    );
    if (!rule) throw new Error("missing federation rule");
    const result = await rule.evaluate({
      subject: {
        id: "project:host",
        kind: "project",
        name: "host",
      },
      scope: {},
      evidenceIds: [],
      evidence: {
        assertions: () => [],
        get: () => undefined,
      } as never,
      options: {},
    });
    expect(result).toMatchObject({
      outcome: "unknown",
      reasonCode: "evidence-inconclusive",
    });
  });

  it("anchors lockfile name@version matches", () => {
    const workspace = `minimumReleaseAge: 14400
minimumReleaseAgeStrict: true
minimumReleaseAgeIgnoreMissingTime: false
trustPolicy: no-downgrade
trustLockfile: false
blockExoticSubdeps: true
dangerouslyAllowAllBuilds: false
minimumReleaseAgeExclude:
  - uri@3.1.8
`;
    const errors = checkPnpmPolicy(workspace, "  fast-uri@3.1.8:\n");
    expect(errors.some((error) => error.includes("uri@3.1.8") && error.includes("not in"))).toBe(
      true,
    );
    expect(
      checkPnpmPolicy(workspace.replace("uri@3.1.8", "fast-uri@3.1.8"), "  fast-uri@3.1.8:\n"),
    ).toEqual([]);
  });

  it("keeps release Playwright, pack schemas, benchmark paths, and the homepage count aligned", async () => {
    const workflow = await fs.readFile(".github/workflows/publish-on-release.yml", "utf8");
    const packCheck = await fs.readFile("scripts/pack-check.mjs", "utf8");
    const benchmark = await fs.readFile("scripts/benchmark-analysis-cost.mjs", "utf8");
    const homepage = await fs.readFile("apps/docs/docs/index.md", "utf8");
    const inventory = JSON.parse(await fs.readFile("fixtures/rule-inventory/v1.json", "utf8")) as {
      ruleCount: number;
    };

    expect(workflow).toContain("mcr.microsoft.com/playwright:v1.66.1-noble");
    expect(workflow).not.toContain("playwright:v1.62.1-noble");
    expect(packCheck).toContain('compare: "mfdoctor manifest compare result"');
    expect(packCheck).toContain('"rule-inventory": "mfdoctor rule migration inventory"');
    expect(packCheck).toContain("schemas/compare.schema.json");
    expect(packCheck).toContain("schemas/rule-inventory.schema.json");
    expect(benchmark).toContain("rootInfo.rootRealPath");
    expect(benchmark).not.toContain("realRootPath");
    expect(homepage).toContain(`Explore ${inventory.ruleCount} rules`);
  });

  it("compares German docs against renderGerman output during --check", async () => {
    const generator = await fs.readFile("scripts/generate-german-docs.mjs", "utf8");
    expect(generator).toContain("renderGerman(source)");
    expect(generator).toContain("current !== expected");
    expect(generator).toContain("Generated German doc drift");
    const result = spawnSync(process.execPath, ["scripts/generate-german-docs.mjs", "--check"], {
      encoding: "utf8",
    });
    expect(result.status, result.stderr).toBe(0);
  });
});
