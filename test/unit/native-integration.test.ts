import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import type { UnpluginContextMeta, UnpluginOptions } from "unplugin";
import {
  declaredRsbuildFederationConfig,
  declaredViteFederationConfig,
} from "../../src/declared-federation-config.js";
import { analyzeBuild } from "../../src/engine.js";
import { rsbuildDoctor, viteDoctor, webpackDoctor } from "../../src/plugin.js";
import type { DoctorOptions, ModuleFederationConfigLike } from "../../src/types.js";
import { asSinglePlugin } from "../helpers/plugin.js";

const roots: string[] = [];
let stdout: MockInstance<typeof process.stdout.write>;

beforeEach(() => {
  stdout = vi.spyOn(process.stdout, "write").mockReturnValue(true);
});

afterEach(async () => {
  vi.restoreAllMocks();
  await Promise.all(roots.splice(0).map((root) => fs.rm(root, { recursive: true, force: true })));
});

const printed = () => stdout.mock.calls.map(([chunk]) => String(chunk)).join("");
/** Each printed report has one line that counts its findings. */
const printedReports = () => printed().match(/\d+ error\(s\), \d+ warning\(s\)/g)?.length ?? 0;

async function makeRoot(files: Record<string, string> = {}): Promise<string> {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "mfdoctor-native-"));
  roots.push(root);
  const all = {
    "package.json": JSON.stringify({ name: "native", dependencies: {} }),
    "src/Widget.ts": "export {};\n",
    ...files,
  };
  for (const [file, content] of Object.entries(all)) {
    await fs.mkdir(path.dirname(path.join(root, file)), { recursive: true });
    await fs.writeFile(path.join(root, file), content);
  }
  return root;
}

function raw(factory: typeof viteDoctor.raw, options: DoctorOptions, framework: string) {
  return asSinglePlugin(
    factory(options, {
      framework,
      versions: { unplugin: "0.0.0" },
    } as unknown as UnpluginContextMeta),
  );
}

async function readReport(root: string) {
  const read = async (file: string) =>
    JSON.parse(await fs.readFile(path.join(root, ".mf/doctor", file), "utf8"));
  return {
    project: (await read("project.json")) as {
      moduleFederation?: { name?: string; filename?: string };
      capabilities: { config: boolean; manifest: boolean; stats: boolean };
      artifacts: { manifest?: { name?: string } };
      builds: Array<{ outputRoot?: string; targetKind?: string }>;
    },
    report: (await read("report.json")) as { findings: Array<{ ruleId: string }> },
  };
}

/** The shape that `@module-federation/vite` 1.23 to 1.26 exposes as `_options`. */
const viteOptions = {
  internalName: "__mfe_internal__host",
  name: "host",
  filename: "remoteEntry-[hash]",
  exposes: { "./Widget": { import: "./src/Widget.ts" } },
  remotes: {},
  implementation: "/app/node_modules/@module-federation/runtime/dist/index.js",
  shareScope: "default",
  shareStrategy: "version-first",
  virtualModuleDir: "__mf__virtual",
  hostInitInjectLocation: "html",
  moduleParseTimeout: 10,
  moduleParseIdleTimeout: undefined,
  shared: {
    react: {
      name: "react",
      from: "",
      version: "19.1.0",
      scope: "default",
      shareConfig: {
        import: undefined,
        singleton: true,
        eager: false,
        strictVersion: false,
        requiredVersion: "^19.0.0",
        __mfConfiguredPackageSubpath: true,
      },
    },
    lodash: {
      name: "lodash",
      from: "",
      version: undefined,
      scope: "utils",
      shareConfig: { singleton: false, requiredVersion: "*" },
    },
  },
} as unknown as ModuleFederationConfigLike;

describe("declared Vite federation config", () => {
  it("restores the declared shape from normalized upstream options", () => {
    const declared = declaredViteFederationConfig(viteOptions);
    expect(declared).toEqual({
      name: "host",
      exposes: { "./Widget": { import: "./src/Widget.ts" } },
      remotes: {},
      shareScope: "default",
      shared: {
        react: {
          singleton: true,
          eager: false,
          strictVersion: false,
          requiredVersion: "^19.0.0",
          shareScope: "default",
          version: "19.1.0",
        },
        lodash: { singleton: false, shareScope: "utils" },
      },
    });
  });

  it("keeps values that differ from the upstream defaults", () => {
    const declared = declaredViteFederationConfig({
      ...viteOptions,
      filename: "remoteEntry.js",
      implementation: "/app/src/runtime.js",
      shareStrategy: "loaded-first",
      moduleParseTimeout: 60,
    });
    expect(declared).toMatchObject({
      filename: "remoteEntry.js",
      implementation: "/app/src/runtime.js",
      shareStrategy: "loaded-first",
      moduleParseTimeout: 60,
    });
  });

  it("returns options that are not normalized unchanged", () => {
    const config: ModuleFederationConfigLike = { name: "host", moduleParseTimeout: 10 };
    expect(declaredViteFederationConfig(config)).toBe(config);
  });
});

describe("declared Rsbuild federation config", () => {
  const options = { name: "remote" };

  it("prefers the API that the federation plugin exposes", () => {
    const useExposed = vi.fn(() => ({ getOptions: () => options }));
    expect(
      declaredRsbuildFederationConfig(useExposed, { moduleFederation: { options: { name: "x" } } }),
    ).toBe(options);
    expect(useExposed).toHaveBeenCalledWith("rsbuild:module-federation-enhanced");
  });

  it("falls back to Rsbuild's own option, also when the exposed API throws", () => {
    const config = { moduleFederation: { options } };
    const failing = () => {
      throw new Error("not ready");
    };
    expect(declaredRsbuildFederationConfig(undefined, config)).toBe(options);
    expect(declaredRsbuildFederationConfig(failing, config)).toBe(options);
    expect(declaredRsbuildFederationConfig(undefined, {})).toBeUndefined();
  });
});

type AfterBuild = (args: { stats: null; isWatch?: boolean }) => Promise<void>;

async function setupRsbuild(options: DoctorOptions, api: Record<string, unknown> = {}) {
  const plugin = raw(rsbuildDoctor.raw, options, "rsbuild");
  let afterBuild: AfterBuild | undefined;
  await plugin.rsbuild!.setup!({
    context: { rootPath: options.root },
    onAfterBuild: (fn: AfterBuild) => {
      afterBuild = fn;
    },
    ...api,
  } as never);
  return afterBuild!;
}

describe("Rsbuild adapter without repeated options", () => {
  it("reads federation plugins from every compiler once", async () => {
    const root = await makeRoot();
    const plugin = { name: "ModuleFederationPlugin", _options: { name: "remote" } };
    const compiler = { compilers: [1, 2].map(() => ({ options: { plugins: [plugin] } })) };
    const afterBuild = await setupRsbuild(
      { root, mode: "development", output: { formats: ["json"] } },
      { onAfterCreateCompiler: (fn: (args: unknown) => void) => fn({ compiler }) },
    );
    await afterBuild({ stats: null });
    const { project } = await readReport(root);
    expect(project.capabilities.config).toBe(true);
    expect(project.moduleFederation?.name).toBe("remote");
  });

  it("does not override explicit options", async () => {
    const root = await makeRoot();
    const afterBuild = await setupRsbuild(
      {
        root,
        mode: "development",
        output: { formats: ["json"] },
        moduleFederation: { name: "explicit" },
      },
      { useExposed: () => ({ getOptions: () => ({ name: "discovered" }) }) },
    );
    await afterBuild({ stats: null });
    expect((await readReport(root)).project.moduleFederation?.name).toBe("explicit");
  });
});

/** An invalid expose key fails the CI policy in every adapter. */
const failing = (root: string): DoctorOptions => ({
  root,
  mode: "ci",
  prompt: false,
  output: { formats: ["terminal", "json"] },
  moduleFederation: { name: "watched", exposes: { Widget: "./src/Widget.ts" } },
});

describe("watch mode", () => {
  it("reports a webpack policy failure without ending the watcher", async () => {
    const root = await makeRoot();
    const plugin = raw(webpackDoctor.raw, failing(root), "webpack");
    let emit: ((compilation: unknown) => Promise<void>) | undefined;
    const compiler = {
      context: root,
      watchMode: true,
      hooks: { afterEmit: { tapPromise: (_: string, fn: typeof emit) => (emit = fn) } },
    };
    plugin.webpack!(compiler as never);

    for (const reports of [1, 1]) {
      const compilation = { assets: {}, errors: [] as Error[] };
      await expect(emit!(compilation)).resolves.toBeUndefined();
      expect(compilation.errors).toHaveLength(1);
      expect(compilation.errors[0]?.message).toContain("config/expose-key-invalid");
      expect(printedReports()).toBe(reports);
    }
    expect(printed()).toMatch(/mfdoctor: \d+ finding\(s\) unchanged since the last build\./);

    compiler.watchMode = false;
    await expect(emit!({ assets: {}, errors: [] })).rejects.toThrow("mfdoctor policy failed");
  });

  it("prints again when a rebuild changes the findings", async () => {
    const root = await makeRoot();
    const session = { watch: true };
    await analyzeBuild(failing(root), [], undefined, undefined, session);
    await analyzeBuild(
      { ...failing(root), moduleFederation: { exposes: { Widget: "./src/Widget.ts" } } },
      [],
      undefined,
      undefined,
      session,
    );
    expect(printedReports()).toBe(2);
  });

  it("keeps an Rsbuild watch build alive, and still fails a normal build", async () => {
    const root = await makeRoot();
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const afterBuild = await setupRsbuild(failing(root));
    await expect(afterBuild({ stats: null, isWatch: true })).resolves.toBeUndefined();
    expect(log).toHaveBeenCalledWith(expect.stringContaining("mfdoctor policy failed"));
    await expect(afterBuild({ stats: null, isWatch: false })).rejects.toThrow(
      "mfdoctor policy failed",
    );
  });
});

type ViteHooks = UnpluginOptions & {
  configResolved: (config: unknown) => void;
  buildStart: (this: unknown) => void;
  writeBundle: (this: unknown, options: unknown, bundle: unknown) => Promise<void>;
  closeBundle: (this: unknown) => Promise<void>;
  buildApp: { order: string; handler: () => Promise<void> };
};

describe("Vite app builds", () => {
  const consumers = { client: "client", ssr: "server" } as const;
  type Name = keyof typeof consumers;
  const context = (name: Name) => ({
    meta: {},
    environment: {
      name,
      config: { consumer: consumers[name], build: { outDir: `dist/${name}` } },
    },
  });

  function vitePlugin(options: DoctorOptions, build: Record<string, unknown> = {}): ViteHooks {
    const plugin = raw(viteDoctor.raw, options, "vite") as ViteHooks;
    plugin.configResolved({
      root: options.root,
      builder: {},
      environments: { client: {}, ssr: {} },
      plugins: [],
      build,
    });
    return plugin;
  }

  const appRoot = () =>
    makeRoot({
      "dist/client/remoteEntry.js": "",
      "dist/client/mf-manifest.json": JSON.stringify({
        id: "app",
        name: "app",
        metaData: { remoteEntry: { name: "remoteEntry.js", path: "" } },
        exposes: [],
        shared: [],
        remotes: [],
      }),
      "dist/ssr/server.js": "",
    });

  const options = (root: string): DoctorOptions => ({
    root,
    mode: "development",
    prompt: false,
    output: { formats: ["terminal", "json"] },
    moduleFederation: { name: "app", filename: "remoteEntry.js", manifest: true },
  });

  const write = async (plugin: ViteHooks, name: Name) => {
    const files = name === "client" ? ["remoteEntry.js", "mf-manifest.json"] : ["server.js"];
    await plugin.writeBundle.call(
      context(name),
      { dir: `dist/${name}` },
      Object.fromEntries(files.map((file) => [file, {}])),
    );
  };

  it.each([
    ["client first", ["client", "ssr"]],
    ["server first", ["ssr", "client"]],
  ] as Array<[string, Name[]]>)(
    "joins separate plugin instances into one report, %s",
    async (_label, order) => {
      const root = await appRoot();
      for (const name of order) {
        const plugin = vitePlugin(options(root));
        plugin.buildStart.call(context(name));
        await write(plugin, name);
        await plugin.closeBundle.call(context(name));
      }
      const { project, report } = await readReport(root);
      expect(project.capabilities.manifest).toBe(true);
      expect(
        project.builds
          .map((build) => [build.outputRoot, build.targetKind])
          .sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
      ).toEqual([
        ["dist/client", "web"],
        ["dist/ssr", "ssr"],
      ]);
      expect(report.findings.map((finding) => finding.ruleId)).not.toContain(
        "artifact/remote-entry-missing",
      );
      expect(printedReports()).toBe(1);
    },
  );

  it("keeps outputs apart when a shared plugin builds in parallel", async () => {
    const root = await appRoot();
    const plugin = vitePlugin(options(root));
    plugin.buildStart.call(context("client"));
    await write(plugin, "client");
    plugin.buildStart.call(context("ssr"));
    await write(plugin, "ssr");
    await Promise.all([
      plugin.closeBundle.call(context("ssr")),
      plugin.closeBundle.call(context("client")),
    ]);
    const { project } = await readReport(root);
    expect(project.builds).toHaveLength(2);
    expect(project.capabilities.manifest).toBe(true);
  });

  it("gives a server-only app its verdict after the app build", async () => {
    const root = await appRoot();
    const plugin = vitePlugin({
      ...options(root),
      mode: "ci",
      moduleFederation: { name: "app", exposes: { Widget: "./src/Widget.ts" } },
    });
    await write(plugin, "ssr");
    await expect(plugin.closeBundle.call(context("ssr"))).resolves.toBeUndefined();
    expect(printedReports()).toBe(0);
    expect(plugin.buildApp.order).toBe("post");
    await expect(plugin.buildApp.handler()).rejects.toThrow("mfdoctor policy failed");
    expect(printedReports()).toBe(1);
  });
});

describe("dev server output in memory", () => {
  const manifest = JSON.stringify({ id: "current", name: "current", exposes: [], shared: [] });

  async function emitFrom(root: string, files: Record<string, string>) {
    const plugin = raw(
      webpackDoctor.raw,
      { root, moduleFederation: { name: "current" }, output: { formats: ["json"] } },
      "webpack",
    );
    let emit: ((compilation: unknown) => Promise<void>) | undefined;
    const content = (file: string) => files[path.relative(path.join(root, "dist"), file)];
    plugin.webpack!({
      context: root,
      watchMode: true,
      options: { output: { path: path.join(root, "dist") } },
      outputFileSystem: {
        stat: (file: string, done: (error: unknown, stat?: unknown) => void) => {
          const value = content(file);
          if (value === undefined) done(new Error("ENOENT"));
          else done(null, { size: Buffer.byteLength(value), isFile: () => true });
        },
        readFile: (file: string, done: (error: unknown, value?: Buffer) => void) =>
          done(null, Buffer.from(content(file)!)),
      },
      hooks: { afterEmit: { tapPromise: (_: string, fn: typeof emit) => (emit = fn) } },
    } as never);
    await emit!({
      assets: { "mf-manifest.json": {}, "mf-stats.json": {}, "main.js": {} },
      errors: [],
    });
    const { project, report } = await readReport(root);
    return { project, rules: report.findings.map((finding) => finding.ruleId) };
  }

  it("reads the manifest and stats through the compiler", async () => {
    const root = await makeRoot();
    const { project, rules } = await emitFrom(root, {
      "mf-manifest.json": manifest,
      "mf-stats.json": "{}",
    });
    expect(rules).not.toContain("doctor/partial-analysis");
    expect(project.capabilities).toMatchObject({ manifest: true, stats: true });
    expect(project.artifacts.manifest?.name).toBe("current");
  });

  it("prefers the current output over a stale file on disk", async () => {
    const root = await makeRoot({
      "dist/mf-manifest.json": manifest.replaceAll("current", "stale"),
    });
    const { project } = await emitFrom(root, {
      "mf-manifest.json": manifest,
      "mf-stats.json": "{}",
    });
    expect(project.artifacts.manifest?.name).toBe("current");
  });

  it("still reports partial analysis when the output has no manifest", async () => {
    const root = await makeRoot();
    const { rules } = await emitFrom(root, {});
    expect(rules).toContain("doctor/partial-analysis");
  });
});

describe("custom manifest file names", () => {
  it("finds the manifest and the stats file that upstream derives from it", async () => {
    const artifact = JSON.stringify({
      id: "app",
      name: "app",
      metaData: { remoteEntry: { name: "remoteEntry.js", path: "" } },
      exposes: [],
      shared: [],
      remotes: [],
    });
    const root = await makeRoot({
      "dist/federation.json": artifact,
      "dist/federation-stats.json": artifact,
    });
    const result = await analyzeBuild(
      {
        root,
        mode: "development",
        output: { formats: [] },
        moduleFederation: { name: "app", manifest: { fileName: "federation" } },
      },
      ["dist/federation.json", "dist/federation-stats.json"],
    );
    expect(result.facts.capabilities).toMatchObject({ manifest: true, stats: true });
  });
});
