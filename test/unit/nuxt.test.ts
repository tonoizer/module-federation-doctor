import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import createNuxtDoctorModuleDefault, {
  createNuxtDoctorModule,
  moduleFederationDoctor,
} from "../../src/nuxt.js";
import type { NuxtModuleContext } from "../../src/nuxt.js";

const repository = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const roots: string[] = [];

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => fs.rm(root, { recursive: true, force: true })));
});

function nuxtContext(version: "3" | "4") {
  const callbacks: Array<(config: { plugins?: unknown[] }) => void> = [];
  const rspackCallbacks: Array<(configs: Array<{ name?: string; plugins?: unknown[] }>) => void> =
    [];
  const hooks: string[] = [];
  const context: NuxtModuleContext = {
    options:
      version === "3"
        ? { rootDir: "C:/fixtures/nuxt-3" }
        : {
            rootDir: "C:/fixtures/nuxt-4",
            moduleFederation: {
              config: {
                name: "nuxt-host",
                remotes: { remote: "http://127.0.0.1:4174/remoteEntry.js" },
              },
            },
          },
    hook: ((name: string, callback: never) => {
      hooks.push(name);
      if (name === "rspack:config") rspackCallbacks.push(callback);
      else callbacks.push(callback);
    }) as NuxtModuleContext["hook"],
  };
  return { context, callbacks, rspackCallbacks, hooks };
}

describe("Nuxt adapter", () => {
  it.each(["3", "4"] as const)("registers one Vite plugin for Nuxt %s", (version) => {
    const { context, callbacks, hooks } = nuxtContext(version);
    const module = createNuxtDoctorModule({
      mode: "ci",
      output: { formats: [] },
      moduleFederation: {
        name: `nuxt-${version}`,
        exposes: { "./Widget": "./src/Widget.ts" },
        remotes: {},
      },
    });

    expect(typeof module).toBe("function");
    module({}, context);
    expect(hooks).toEqual(["vite:extendConfig", "rspack:config"]);
    expect(callbacks).toHaveLength(1);

    const config: { plugins?: unknown[] } = {};
    callbacks[0]!(config);
    expect(config.plugins).toHaveLength(1);
    expect(config.plugins?.[0]).toMatchObject({ name: "module-federation-doctor" });
  });

  it("adds one plugin to the client compiler of the Rspack builder", () => {
    const { context, rspackCallbacks } = nuxtContext("4");
    createNuxtDoctorModule()({}, context);

    const server = { name: "server", plugins: [] as unknown[] };
    const client: { name: string; plugins?: unknown[] } = { name: "client" };
    rspackCallbacks[0]!([client, server]);
    rspackCallbacks[0]!([client, server]);
    expect(client.plugins).toHaveLength(1);
    expect(client.plugins?.[0]).toMatchObject({ name: "module-federation-doctor" });
    expect(server.plugins).toEqual([]);
  });

  it("leaves the in-memory Rspack dev server alone", () => {
    const { context, hooks } = nuxtContext("4");
    createNuxtDoctorModule()({}, { ...context, options: { ...context.options, dev: true } });
    expect(hooks).toEqual(["vite:extendConfig"]);
  });

  it("reads the Nuxt 4 module federation config when no explicit config is passed", async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "mfdoctor-nuxt-"));
    roots.push(root);
    await fs.mkdir(path.join(root, "src"));
    await fs.mkdir(path.join(root, "dist"));
    await fs.writeFile(path.join(root, "src/Widget.ts"), "export {};\n");
    await fs.writeFile(path.join(root, "dist/remoteEntry.js"), "export {};\n");
    await fs.writeFile(
      path.join(root, "package.json"),
      JSON.stringify({
        name: "nuxt-host",
        dependencies: { "@module-federation/vite": "1.0.0", vite: "5.4.0" },
      }),
    );

    const { context, callbacks, hooks } = nuxtContext("4");
    context.options = { ...context.options, rootDir: root };
    moduleFederationDoctor.setup(
      {
        mode: "ci",
        output: { formats: [] },
        root,
        rules: {
          "artifact/remote-entry-missing": "off",
          "artifact/types-missing": "off",
          "config/plugin-package-mismatch": "off",
        },
      },
      context,
    );

    expect(hooks).toEqual(["vite:extendConfig", "rspack:config"]);
    const config: { plugins?: Array<{ name?: string }> } = { plugins: [] };
    callbacks[0]!(config);
    expect(config.plugins).toHaveLength(1);
    expect(config.plugins?.[0]).toMatchObject({ name: "module-federation-doctor" });

    const plugin = config.plugins?.[0] as {
      configResolved?: (config: unknown) => void;
      writeBundle?: (
        this: unknown,
        outputOptions?: { dir?: string },
        bundle?: Record<string, unknown>,
      ) => Promise<void>;
      closeBundle?: (this: unknown) => Promise<void>;
    };
    plugin.configResolved?.({
      root,
      mode: "production",
      build: { outDir: "dist", write: true, rollupOptions: { output: {} } },
    });
    await plugin.writeBundle!.call({}, { dir: path.join(root, "dist") }, { "remoteEntry.js": {} });
    await plugin.closeBundle!.call({});
    const project = JSON.parse(
      await fs.readFile(path.join(root, ".mf/doctor/project.json"), "utf8"),
    ) as {
      moduleFederation?: { name?: string; remotes?: Record<string, unknown> };
    };
    expect(project.moduleFederation?.name).toBe("nuxt-host");
    expect(project.moduleFederation?.remotes).toMatchObject({
      remote: { entry: "http://127.0.0.1:4174/remoteEntry.js" },
    });
  });

  it("exposes one factory and a default module instance", () => {
    expect(typeof createNuxtDoctorModule).toBe("function");
    expect(createNuxtDoctorModuleDefault).toBe(moduleFederationDoctor);
    expect(typeof moduleFederationDoctor.setup).toBe("function");
  });

  it("ships a copyable compatibility smoke that registers the Nuxt module", async () => {
    const loaded = (await import(
      pathToFileURL(path.join(repository, "examples/compatibility/nuxt/nuxt.config.mjs")).href
    )) as {
      mfOptions: { name: string };
      default: {
        modules: Array<[string, { moduleFederation: { name: string } }]>;
        moduleFederation: { config: { name: string } };
      };
    };
    expect(loaded.default.modules[0]?.[0]).toBe("@tonoizer/mfdoctor/nuxt");
    expect(loaded.default.modules[0]?.[1].moduleFederation).toBe(loaded.mfOptions);
    expect(loaded.default.moduleFederation.config).toBe(loaded.mfOptions);
    expect(loaded.mfOptions.name).toBe("nuxt_smoke");
  });

  it("does not duplicate the plugin when Nuxt invokes the hook twice", () => {
    const { context, callbacks } = nuxtContext("3");
    createNuxtDoctorModule({ output: { formats: [] } }).setup({}, context);

    const config: { plugins?: unknown[] } = { plugins: [] };
    callbacks[0]!(config);
    callbacks[0]!(config);
    expect(config.plugins).toHaveLength(1);
  });
});
