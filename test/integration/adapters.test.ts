import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { afterEach, describe, expect, it } from "vitest";
import { analyze, analyzeFederation } from "../../src/engine.js";
import type { BundlerName, DoctorOptions, ProjectFacts } from "../../src/types.js";

const execFileAsync = promisify(execFile);
const vitePlus = process.platform === "win32" ? "vp.cmd" : "vp";
const vitePlusArgs: string[] = ["run"];
const vitePlusExecOptions = { shell: process.platform === "win32" };
const roots: string[] = [];
const repository = path.resolve(import.meta.dirname, "../..");
const terminalFindingLine = /^  (?:error|warning|info) \S/m;
const adapterCases = JSON.parse(
  readFileSync(path.join(repository, "fixtures/adapters/cases.json"), "utf8"),
) as AdapterCases;

interface AdapterEmitCell {
  bundler: BundlerName;
  filter: string;
  dir: string;
  ruleIds: string[];
  incompleteReasons?: string[];
}

interface AdapterCases {
  bundlers: BundlerName[];
  cases: Record<
    "clean" | "warning" | "error",
    { expectedExitCode: number; expectedSeverity: "warning" | "error" | null }
  >;
  emit: AdapterEmitCell[];
}

function productionBuildEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env, CI: "", NODE_ENV: "production" };
  delete env.VITEST;
  delete env.VITEST_WORKER_ID;
  return env;
}

async function project(bundler: BundlerName, kind: "clean" | "warning" | "error") {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), `mfdoctor-${bundler}-${kind}-`));
  roots.push(root);
  await fs.mkdir(path.join(root, "src"));
  await fs.writeFile(path.join(root, "src/Widget.ts"), 'import "@scope/pkg/deep";\nexport {};\n');
  const federationPackage =
    bundler === "rspack" || bundler === "webpack"
      ? "enhanced"
      : bundler === "rsbuild"
        ? "rsbuild-plugin"
        : bundler === "modern"
          ? "modern-js"
          : "vite";
  await fs.writeFile(
    path.join(root, "package.json"),
    JSON.stringify({
      name: `${bundler}-${kind}`,
      dependencies: {
        [`@module-federation/${federationPackage}`]: "1.0.0",
        "@scope/pkg": "1.0.0",
      },
    }),
  );
  const base: DoctorOptions = {
    root,
    bundler,
    mode: "ci",
    output: { formats: [] },
    moduleFederation: {
      name: `${bundler}_${kind}`,
      manifest: true,
      exposes: { "./Widget": "./src/Widget.ts" },
      shared: {},
    },
    rules: {
      "artifact/remote-entry-missing": "off",
      "artifact/types-missing": "off",
      "doctor/partial-analysis": "off",
    },
  };
  if (kind === "warning")
    base.moduleFederation = {
      ...base.moduleFederation,
      shared: { "@scope/pkg": { eager: true, singleton: false } },
    };
  if (kind === "error")
    base.moduleFederation = {
      ...base.moduleFederation,
      exposes: { Widget: "./src/missing.ts" },
    };
  return analyze(base);
}

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => fs.rm(root, { recursive: true, force: true })));
});

describe("adapter cases", () => {
  for (const bundler of adapterCases.bundlers) {
    it(`${bundler}: clean, warning, and error policy`, async () => {
      const clean = await project(bundler, "clean");
      const warning = await project(bundler, "warning");
      const error = await project(bundler, "error");
      expect(clean.exitCode).toBe(adapterCases.cases.clean.expectedExitCode);
      expect(clean.report.findings).toEqual([]);
      expect(warning.exitCode).toBe(adapterCases.cases.warning.expectedExitCode);
      expect(warning.report.findings.map((item) => item.ruleId)).toContain(
        "shared/eager-without-singleton",
      );
      expect(
        warning.report.findings.find((item) => item.ruleId === "shared/eager-without-singleton")
          ?.severity,
      ).toBe(adapterCases.cases.warning.expectedSeverity);
      expect(error.exitCode).toBe(adapterCases.cases.error.expectedExitCode);
      expect(error.report.findings.map((item) => item.ruleId)).toEqual(
        expect.arrayContaining(["config/expose-key-invalid", "config/expose-path-missing"]),
      );
      expect(
        error.report.findings.find((item) => item.ruleId === "config/expose-key-invalid")?.severity,
      ).toBe(adapterCases.cases.error.expectedSeverity);
    });
  }

  it("builds the clean mixed-federation example through real bundler hooks", async () => {
    const packages = [
      "@mfdoctor-example/host-vite",
      "@mfdoctor-example/remote-rspack",
      "@mfdoctor-example/remote-rsbuild",
    ];
    const baseEnvironment = productionBuildEnv();

    for (const packageName of packages) {
      const { stdout, stderr } = await execFileAsync(
        vitePlus,
        [...vitePlusArgs, "--filter", packageName, "build"],
        {
          ...vitePlusExecOptions,
          cwd: repository,
          env: baseEnvironment,
        },
      );
      expect(stderr).not.toContain("mfdoctor could not complete");
      // Incomplete zero-finding builds show status; complete zero-finding builds stay quiet.
      expect(stdout).not.toMatch(terminalFindingLine);
    }

    const workspaceReport = path.join(repository, ".mf/doctor/report.json");
    await fs.rm(workspaceReport, { force: true });
    const { stdout: workspaceStdout } = await execFileAsync(
      "node",
      ["dist/cli.js", "workspace", "examples/mixed-federation", "--format", "terminal,json"],
      { cwd: repository, env: baseEnvironment },
    );
    expect(workspaceStdout).not.toMatch(terminalFindingLine);
    const written = JSON.parse(await fs.readFile(workspaceReport, "utf8")) as {
      findings: unknown[];
      summary?: { projects?: number };
    };
    expect(written.findings).toEqual([]);
    expect(written.summary?.projects).toBeGreaterThan(0);
  }, 120_000);

  it("runs through the symlink npm creates in node_modules/.bin", async () => {
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), "mfdoctor-bin-"));
    try {
      const bin = path.join(directory, "mfdoctor");
      await fs.symlink(path.join(repository, "dist/cli.js"), bin);
      const { stdout } = await execFileAsync("node", [bin, "--version"], { cwd: directory });
      expect(stdout.trim()).toMatch(/^\d+\.\d+\.\d+/);
      await expect(
        execFileAsync("node", [bin, "nonsense"], { cwd: directory }),
      ).rejects.toMatchObject({ code: 2 });
    } finally {
      await fs.rm(directory, { recursive: true, force: true });
    }
  });

  it("keeps two Webpack federation plugin instances separate in a production build", async () => {
    const packageRoot = path.join(repository, "examples/compatibility/webpack");
    const baseEnvironment = productionBuildEnv();

    await execFileAsync(
      vitePlus,
      [...vitePlusArgs, "--filter", "@mfdoctor-example/webpack-smoke", "build"],
      {
        ...vitePlusExecOptions,
        cwd: repository,
        env: baseEnvironment,
      },
    );

    const facts = JSON.parse(
      await fs.readFile(path.join(packageRoot, ".mf/doctor/project.json"), "utf8"),
    ) as {
      federationInstances?: Array<{
        id: string;
        moduleFederation?: { name?: string };
        artifacts?: { emittedAssets?: string[] };
      }>;
    };
    const instances = facts.federationInstances ?? [];
    expect(instances).toHaveLength(2);
    expect(new Set(instances.map((instance) => instance.id)).size).toBe(2);
    expect(instances.map((instance) => instance.moduleFederation?.name)).toEqual([
      "webpack_smoke_checkout",
      "webpack_smoke_catalog",
    ]);
    expect(instances[0]?.artifacts?.emittedAssets).toContain(
      "dist/checkout/checkoutRemoteEntry.js",
    );
    expect(instances[0]?.artifacts?.emittedAssets).toContain("dist/checkout/mf-manifest.json");
    expect(instances[0]?.artifacts?.emittedAssets).toContain("dist/checkout/mf-stats.json");
    expect(instances[0]?.artifacts?.emittedAssets).not.toContain(
      "dist/catalog/catalogRemoteEntry.js",
    );
    expect(instances[1]?.artifacts?.emittedAssets).toContain("dist/catalog/catalogRemoteEntry.js");
    expect(instances[1]?.artifacts?.emittedAssets).toContain("dist/catalog/mf-manifest.json");
    expect(instances[1]?.artifacts?.emittedAssets).toContain("dist/catalog/mf-stats.json");
    expect(instances[1]?.artifacts?.emittedAssets).not.toContain(
      "dist/checkout/checkoutRemoteEntry.js",
    );
  }, 120_000);

  it("demos intentional showcase findings through the CLI", async () => {
    await execFileAsync(vitePlus, [...vitePlusArgs, "build"], {
      ...vitePlusExecOptions,
      cwd: repository,
    });
    const { stdout } = await execFileAsync("node", ["scripts/demo-showcase.mjs"], {
      cwd: repository,
    });
    expect(stdout).toContain("ok examples/showcase/config/expose-key-invalid");
    expect(stdout).toContain("ok examples/showcase/shared/eager-without-singleton");
    expect(stdout).toContain("ok examples/showcase/bridge/export-app-missing");
    expect(stdout).toContain("ok examples/showcase/bridge/vue-share-missing");
    expect(stdout).toContain("ok examples/showcase/artifact/react-dom-server-in-web");
    expect(stdout).toContain("ok examples/showcase/ssr/node-runtime-plugin-missing");
    expect(stdout).toContain("ok examples/showcase/runtime-plugins/invalid-factory");
    expect(stdout).toContain("ok examples/showcase/runtime-plugins/create-script-cors-parity");
    expect(stdout).toContain("ok examples/showcase/federation/version-conflict");
    expect(stdout).toContain("ok examples/showcase/shared/unused-unresolved");
    expect(stdout).not.toContain("examples/showcase/config/name-required");
    expect(stdout).not.toContain("examples/showcase/name-required");
  }, 60_000);
});

describe("standalone-findings emit reports", () => {
  it("keeps emit cells aligned with the demo:standalone catalog", async () => {
    const catalog = await fs.readFile(
      path.join(repository, "scripts/demo-standalone-findings.mjs"),
      "utf8",
    );
    expect(catalog).toContain("fixtures/adapters/cases.json");
    expect(adapterCases.emit.map((cell) => cell.dir)).toEqual(
      adapterCases.emit.map((cell) => `examples/standalone-findings/${cell.bundler}`),
    );
    expect(new Set(adapterCases.emit.map((cell) => cell.bundler))).toEqual(
      new Set(adapterCases.bundlers),
    );
  });

  for (const cell of adapterCases.emit) {
    it(`${cell.bundler}: writes project.json and expected rule IDs`, async () => {
      await execFileAsync(vitePlus, [...vitePlusArgs, "--filter", cell.filter, "build"], {
        ...vitePlusExecOptions,
        cwd: repository,
        env: productionBuildEnv(),
        maxBuffer: 10 * 1024 * 1024,
      });

      const doctorDir = path.join(repository, cell.dir, ".mf/doctor");
      const facts = JSON.parse(await fs.readFile(path.join(doctorDir, "project.json"), "utf8")) as {
        schemaVersion?: number;
        project?: { name?: string };
        bundler?: { name?: string };
      };
      expect(facts.schemaVersion).toBe(1);
      expect(facts.bundler?.name).toBe(cell.bundler);
      expect(facts.project?.name).toEqual(expect.any(String));
      expect(facts.project?.name?.length).toBeGreaterThan(0);

      const report = JSON.parse(await fs.readFile(path.join(doctorDir, "report.json"), "utf8")) as {
        findings?: Array<{ ruleId: string }>;
        status?: { incompleteReasons?: string[] };
      };
      expect((report.findings ?? []).map((finding) => finding.ruleId)).toEqual(
        expect.arrayContaining(cell.ruleIds),
      );
      if (cell.incompleteReasons?.length) {
        expect(report.status?.incompleteReasons ?? []).toEqual(
          expect.arrayContaining(cell.incompleteReasons),
        );
      }
    }, 120_000);
  }
});

describe("cross-project analysis", () => {
  it("finds version, scope, singleton, and provider conflicts", async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "mfdoctor-federation-"));
    roots.push(root);
    const make = (
      name: string,
      version: string,
      requiredVersion: string,
      singleton: boolean,
      shareScope: string,
    ): ProjectFacts => ({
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
            singleton,
            eager: false,
            requiredVersion,
            shareScope,
            import: false,
          },
        },
      },
      dependencies: { declared: { react: requiredVersion }, installed: { react: version } },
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
    });
    const files = [path.join(root, "a.json"), path.join(root, "b.json"), path.join(root, "c.json")];
    await fs.writeFile(files[0]!, JSON.stringify(make("a", "18.3.0", "^18", true, "default")));
    await fs.writeFile(files[1]!, JSON.stringify(make("b", "19.1.1", "^19", false, "other")));
    const missing = make("c", "19.1.1", "^19", true, "default");
    missing.moduleFederation!.shared = {};
    missing.moduleFederation!.name = "a";
    enableExternalRuntime(missing);
    await fs.writeFile(files[2]!, JSON.stringify(missing));
    const ids = (await analyzeFederation(files)).findings.map((item) => item.ruleId);
    expect(ids).toEqual(
      expect.arrayContaining([
        "federation/version-conflict",
        "federation/share-scope-mismatch",
        "federation/missing-provider",
        "shared/singleton-mismatch",
        "federation/name-conflict",
        "federation/external-runtime-provider-missing",
      ]),
    );
  });
});

function enableExternalRuntime(facts: ProjectFacts) {
  facts.moduleFederation!.experiments = {
    asyncStartup: false,
    externalRuntime: true,
    provideExternalRuntime: false,
  };
}
