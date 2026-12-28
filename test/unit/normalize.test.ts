import { describe, expect, it } from "vitest";
import {
  defaultManifestEnabled,
  normalizeModuleFederation,
  packageName,
  publicExposeKeys,
} from "../../src/normalize.js";
import { builtInRules } from "../../src/rules.js";
import type { DoctorFinding, ProjectFacts } from "../../src/types.js";

describe("normalization", () => {
  it("lets shared items and remotes inherit the plugin-level share scope", () => {
    const config = {
      name: "app",
      shareScope: "shop",
      remotes: { cart: "cart@/remoteEntry.js", own: { entry: "/own.js", shareScope: "own" } },
      shared: { react: { singleton: true }, vue: { shareScope: "vue" } },
    };
    const normalized = normalizeModuleFederation(config, { bundler: "rspack" })!;
    expect(normalized.shared.react!.shareScope).toEqual(["shop"]);
    expect(normalized.shared.vue!.shareScope).toEqual(["vue"]);
    expect(normalized.remotes.cart!.shareScope).toEqual(["shop"]);
    expect(normalized.remotes.own!.shareScope).toEqual(["own"]);

    const scopes = { ...config, shareScope: ["a", "b"] };
    expect(
      normalizeModuleFederation(scopes, { bundler: "rspack" })!.shared.react!.shareScope,
    ).toEqual(["a", "b"]);
    expect(
      normalizeModuleFederation(scopes, { bundler: "vite" })!.shared.react!.shareScope,
    ).toEqual(["default"]);
  });

  it("reads remoteHmr from dev and keeps the legacy top-level key as fallback", () => {
    const remoteHmr = (config: Parameters<typeof normalizeModuleFederation>[0]) =>
      normalizeModuleFederation(config, { bundler: "vite" })!.vite!.remoteHmr;
    expect(remoteHmr({ dev: { remoteHmr: false } })).toBe(false);
    expect(remoteHmr({ dev: { remoteHmr: "full-reload" }, remoteHmr: false })).toBe("full-reload");
    expect(remoteHmr({ dev: true, remoteHmr: false })).toBe(false);
    expect(remoteHmr({})).toBeUndefined();
  });

  it("keeps expose layer and cssInjection as known fields", () => {
    expect(
      normalizeModuleFederation({
        exposes: { "./A": { import: "./a.ts", layer: "ssr", cssInjection: "manual" } },
      })!.exposeObjects,
    ).toEqual({ "./A": { import: "./a.ts", layer: "ssr", cssInjection: "manual" } });
  });

  it("accepts the array and mixed collection forms upstream accepts", () => {
    expect(
      normalizeModuleFederation({
        name: "app",
        exposes: ["./Button", { "./Card": "./src/card.ts" }],
        remotes: [{ shop: "shop@https://example.test/shop.js" }, "legacy"],
        shared: ["lodash", { react: { singleton: true } }],
      }),
    ).toMatchObject({
      exposes: { "./Button": "./Button", "./Card": "./src/card.ts" },
      remotes: {
        shop: { name: "shop", entry: "shop@https://example.test/shop.js" },
        legacy: { name: "legacy", entry: "legacy" },
      },
      shared: {
        lodash: { package: "lodash", singleton: false },
        react: { package: "react", singleton: true },
      },
    });
  });

  it("reads the remote name from the entry shorthand, not from the alias", () => {
    const remotes = normalizeModuleFederation({
      remotes: {
        shop: "checkout@https://example.test/remoteEntry.js",
        list: ["cart@https://example.test/a.js", "cart@https://example.test/b.js"],
        scoped: "@acme/cart@https://example.test/remoteEntry.js",
        external: { external: "orders@https://example.test/remoteEntry.js" },
        named: { name: "kept", external: "other@https://example.test/remoteEntry.js" },
        cdn: "https://unpkg.com/@acme/cart/remoteEntry.js",
        auth: "https://user@example.test/remoteEntry.js",
        promise: "promise new Promise(r => r('a@b'))",
      },
    })?.remotes;
    expect(Object.fromEntries(Object.entries(remotes ?? {}).map(([k, v]) => [k, v.name]))).toEqual({
      shop: "checkout",
      list: "cart",
      scoped: "@acme/cart",
      external: "orders",
      named: "kept",
      cdn: "cdn",
      auth: "auth",
      promise: "promise",
    });
    expect(remotes?.list?.entry).toBe("cart@https://example.test/a.js");
  });

  it("treats a shared string as a module request unless it is a version", () => {
    const shared = normalizeModuleFederation({
      shared: {
        react: "react",
        alias: "./src/alias.ts",
        vue: "^3.0.0",
        local: "workspace:*",
        any: "*",
      },
    })?.shared;
    expect(shared?.react).not.toHaveProperty("requiredVersion");
    expect(shared?.react).not.toHaveProperty("import");
    expect(shared?.alias).toMatchObject({ import: "./src/alias.ts" });
    expect(shared?.alias).not.toHaveProperty("requiredVersion");
    expect(shared?.vue?.requiredVersion).toBe("^3.0.0");
    expect(shared?.local?.requiredVersion).toBe("workspace:*");
    expect(shared?.any?.requiredVersion).toBe("*");
  });

  it("normalizes string and object forms in stable order", () => {
    expect(
      normalizeModuleFederation({
        name: "app",
        exposes: { "./Z": "./z.ts", "./A": { import: "./a.ts" } },
        remotes: {
          shop: "shop@https://example.test/remoteEntry.js",
          cart: { entry: "cart@/remoteEntry.js", shareScope: "cart" },
        },
        shared: {
          react: { singleton: true, requiredVersion: "^19.0.0" },
          "react-dom": "^19.0.0",
        },
      }),
    ).toEqual({
      name: "app",
      exposes: { "./A": "./a.ts", "./Z": "./z.ts" },
      remotes: {
        cart: { name: "cart", entry: "cart@/remoteEntry.js", shareScope: ["cart"] },
        shop: {
          name: "shop",
          entry: "shop@https://example.test/remoteEntry.js",
          shareScope: ["default"],
        },
      },
      shared: {
        react: {
          package: "react",
          singleton: true,
          eager: false,
          requiredVersion: "^19.0.0",
          shareScope: ["default"],
          strictVersion: false,
        },
        "react-dom": {
          package: "react-dom",
          singleton: false,
          eager: false,
          requiredVersion: "^19.0.0",
          shareScope: ["default"],
          strictVersion: false,
        },
      },
      runtimePlugins: [],
      shareScope: ["default"],
      manifest: { enabled: false, options: {} },
      dts: { enabled: true, options: {} },
      dev: { enabled: true, options: {} },
      experiments: {
        asyncStartup: false,
        externalRuntime: false,
        provideExternalRuntime: false,
      },
      treeShaking: { plugins: [], excludePlugins: [] },
      vite: { bundleAllCSS: false, ignoreOrigin: false, ssrExternals: [] },
    });
  });

  it("normalizes runtime plugin tuples to their plugin paths", () => {
    expect(
      normalizeModuleFederation({
        runtimePlugins: [["@module-federation/retry-plugin", { retries: 2 }]],
      })?.runtimePlugins,
    ).toEqual(["@module-federation/retry-plugin"]);
  });

  it("understands scoped packages and deep imports", () => {
    expect(packageName("@scope/pkg/deep")).toBe("@scope/pkg");
    expect(packageName("react/jsx-runtime")).toBe("react");
  });

  it("does not default omitted shareStrategy to version-first", () => {
    expect(normalizeModuleFederation({ name: "host" })?.shareStrategy).toBeUndefined();
    expect(
      normalizeModuleFederation({ name: "host", shareStrategy: "version-first" })?.shareStrategy,
    ).toBe("version-first");
    expect(
      normalizeModuleFederation({ name: "host", shareStrategy: "loaded-first" })?.shareStrategy,
    ).toBe("loaded-first");
  });

  it("defaults omitted manifest by bundler family", () => {
    expect(defaultManifestEnabled("webpack")).toBe(true);
    expect(defaultManifestEnabled("rspack")).toBe(true);
    expect(defaultManifestEnabled("rsbuild")).toBe(true);
    expect(defaultManifestEnabled("modern")).toBe(true);
    expect(defaultManifestEnabled("vite")).toBe(false);
    expect(defaultManifestEnabled("unknown")).toBe(false);
    expect(
      normalizeModuleFederation({ name: "host" }, { bundler: "webpack" })?.manifest?.enabled,
    ).toBe(true);
    expect(
      normalizeModuleFederation({ name: "host" }, { bundler: "vite" })?.manifest?.enabled,
    ).toBe(false);
    expect(
      normalizeModuleFederation({ name: "host", manifest: false }, { bundler: "webpack" })?.manifest
        ?.enabled,
    ).toBe(false);
  });

  it("preserves bridge options on NormalizedMFConfig", () => {
    const normalized = normalizeModuleFederation({
      name: "host",
      bridge: { enableBridgeRouter: true, disableAlias: false },
    });
    expect(normalized?.bridge).toEqual({ enableBridgeRouter: true, disableAlias: false });
    expect(normalizeModuleFederation({ name: "host" })?.bridge).toBeUndefined();
  });

  it("preserves shared.packagePath through normalize", () => {
    const normalized = normalizeModuleFederation({
      name: "host",
      shared: {
        react: {
          singleton: true,
          packagePath: "./vendor/react",
        },
        "react-dom": "^19.0.0",
      },
    });
    expect(normalized?.shared.react).toMatchObject({
      package: "react",
      singleton: true,
      packagePath: "./vendor/react",
    });
    expect(normalized?.shared["react-dom"]?.packagePath).toBeUndefined();
    expect(
      normalizeModuleFederation({
        name: "host",
        shared: ["react"],
      })?.shared.react?.packagePath,
    ).toBeUndefined();
  });

  it("preserves shared.layer and issuerLayer through normalize", () => {
    const normalized = normalizeModuleFederation({
      name: "host",
      shared: {
        react: {
          singleton: true,
          layer: "client",
          issuerLayer: "ssr",
        },
        "react-dom": "^19.0.0",
        lodash: { singleton: false },
      },
    });
    expect(normalized?.shared.react).toMatchObject({
      package: "react",
      singleton: true,
      layer: "client",
      issuerLayer: "ssr",
    });
    expect(normalized?.shared["react-dom"]?.layer).toBeUndefined();
    expect(normalized?.shared["react-dom"]?.issuerLayer).toBeUndefined();
    expect(normalized?.shared.lodash?.layer).toBeUndefined();
    expect(
      normalizeModuleFederation({
        name: "host",
        shared: ["react"],
      })?.shared.react?.layer,
    ).toBeUndefined();
    expect(
      normalizeModuleFederation({
        name: "host",
        shared: { react: { layer: 1 as unknown as string } },
      })?.shared.react?.layer,
    ).toBeUndefined();
  });

  it("preserves consumeTypes.remoteTypeUrls when it is an async function", () => {
    const normalized = normalizeModuleFederation({
      name: "host",
      dts: {
        consumeTypes: {
          remoteTypeUrls: async () => ({
            shop: {
              alias: "shop",
              zip: "https://cdn.example.test/@mf-types.zip",
            },
          }),
        },
      },
    });
    expect(normalized?.dts).toMatchObject({
      enabled: true,
      options: { consumeTypes: { remoteTypeUrls: true } },
    });
  });

  it("preserves webpack-only runtime and async options for Vite dialect detection", () => {
    const normalized = normalizeModuleFederation({
      name: "host",
      runtime: false,
      async: true,
      remoteType: "script",
      virtualRuntimeEntry: true,
      experiments: {
        asyncStartup: true,
        optimization: { disableRemote: true, target: "node" },
      },
    });
    expect(normalized).toMatchObject({
      runtime: false,
      async: true,
      remoteType: "script",
      virtualRuntimeEntry: true,
      experiments: {
        asyncStartup: true,
        disableRemote: true,
        target: "node",
      },
    });
  });

  it("preserves confirmed expose chunk names and records unknown object keys", () => {
    const normalized = normalizeModuleFederation({
      name: "remote",
      exposes: {
        "./Button": {
          import: "./src/Button.tsx",
          name: "button",
          filter: { request: "./internal" },
        },
        "./Plain": "./src/Plain.tsx",
        Hidden: { dontExpose: true },
      },
    });
    expect(normalized?.exposes).toEqual({
      "./Button": "./src/Button.tsx",
      "./Plain": "./src/Plain.tsx",
    });
    expect(publicExposeKeys(normalized)).toEqual(["./Button", "./Plain"]);
    expect(normalized?.exposeObjects).toEqual({
      "./Button": {
        import: "./src/Button.tsx",
        name: "button",
        unknownFields: { filter: { request: "./internal" } },
      },
      Hidden: {
        unknownFields: { dontExpose: true },
      },
    });
  });

  it("keeps unconfirmed extra keys on public exposes that still have import", () => {
    const normalized = normalizeModuleFederation({
      name: "remote",
      exposes: {
        Widget: { import: "./src/Widget.ts", filter: true },
      },
    });
    expect(normalized?.exposes).toEqual({ Widget: "./src/Widget.ts" });
    expect(publicExposeKeys(normalized)).toEqual(["Widget"]);
  });
});

describe("artifact/manifest-disabled evidence", () => {
  async function runRule(facts: ProjectFacts) {
    const findings: Array<
      Omit<DoctorFinding, "schemaVersion" | "ruleId" | "severity" | "project" | "fingerprint">
    > = [];
    const rule = builtInRules.find((item) => item.meta.id === "artifact/manifest-disabled")!;
    await rule.check({ facts, options: {}, report: (finding) => findings.push(finding) });
    return findings;
  }

  const base = (): ProjectFacts => ({
    schemaVersion: 1,
    project: { name: "fixture", root: "." },
    bundler: { name: "webpack", mode: "ci" },
    capabilities: {
      config: true,
      sourceImports: true,
      manifest: false,
      stats: false,
      emittedAssets: false,
      installedVersions: true,
    },
    moduleFederation: {
      name: "fixture",
      exposes: { "./Widget": "src/Widget.ts" },
      remotes: {},
      shared: {},
      manifest: { enabled: false, options: {} },
    },
    dependencies: { declared: {}, installed: {} },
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

  it("does not fire when manifest artifact was collected", async () => {
    const facts = base();
    facts.capabilities.manifest = true;
    facts.artifacts.manifest = {
      path: "dist/mf-manifest.json",
      valid: true,
      exposes: [],
      shared: [],
    };
    expect(await runRule(facts)).toHaveLength(0);
  });

  it("does not fire for Vite omitted manifest without emit", async () => {
    const facts = base();
    facts.bundler.name = "vite";
    delete facts.moduleFederation!.manifest;
    expect(await runRule(facts)).toHaveLength(0);
  });

  it("does not fire for Vite omitted manifest when remotes exist", async () => {
    const facts = base();
    facts.bundler.name = "vite";
    facts.moduleFederation!.exposes = {};
    facts.moduleFederation!.remotes = {
      app1: {
        name: "app1",
        entry: "http://localhost:3001/remoteEntry.js",
        shareScope: "default",
      },
    };
    delete facts.moduleFederation!.manifest;
    expect(await runRule(facts)).toHaveLength(0);
  });

  it("fires for Enhanced remotes with explicit manifest: false", async () => {
    const facts = base();
    facts.bundler.name = "rspack";
    facts.moduleFederation!.exposes = {};
    facts.moduleFederation!.remotes = {
      app1: {
        name: "app1",
        entry: "http://localhost:3001/remoteEntry.js",
        shareScope: "default",
      },
    };
    expect(await runRule(facts)).not.toHaveLength(0);
  });

  it("fires for Vite false manifest without emit", async () => {
    const facts = base();
    facts.bundler.name = "vite";
    expect(await runRule(facts)).not.toHaveLength(0);
  });
});
