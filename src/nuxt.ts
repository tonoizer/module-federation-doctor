import { moduleFederationDoctorPlugin as rspackDoctorPlugin } from "./rspack.js";
import { federationDoctor } from "./vite.js";
import { coerceFederationInstanceInputs } from "./federation-instance.js";
import type {
  DoctorOptions,
  ModuleFederationConfigLike,
  ModuleFederationInstanceInput,
} from "./types.js";

/** Options accepted by the Nuxt module adapter. */
export type NuxtDoctorOptions = Omit<DoctorOptions, "bundler">;

type NuxtViteConfig = { plugins?: unknown[] };
type NuxtRspackConfig = { name?: string; plugins?: unknown[] };

/** The small public Nuxt surface used by the adapter in Nuxt 3 and Nuxt 4. */
export type NuxtModuleContext = {
  options?: {
    rootDir?: string;
    dev?: boolean;
    moduleFederation?: { config?: ModuleFederationConfigLike };
  };
  hook: {
    (
      name: "vite:extendConfig",
      callback: (config: NuxtViteConfig, context?: unknown) => void,
    ): void;
    (name: "rspack:config", callback: (configs: NuxtRspackConfig[]) => void): void;
  };
};

export type NuxtModule = {
  (options: NuxtDoctorOptions | undefined, nuxt: NuxtModuleContext): void;
  meta: { name: string; configKey: string };
  setup: (options: NuxtDoctorOptions | undefined, nuxt: NuxtModuleContext) => void;
};

/** Marks the Rspack plugin instance, which has no public name of its own. */
const DOCTOR_PLUGIN = { name: "module-federation-doctor" };

function isDoctorPlugin(value: unknown): boolean {
  return Boolean(
    value &&
    typeof value === "object" &&
    (value as { name?: unknown }).name === "module-federation-doctor",
  );
}

function normalizeNuxtFederationConfig(
  config: ModuleFederationConfigLike | undefined,
): ModuleFederationConfigLike | undefined {
  if (!config) return undefined;
  // @module-federation/nuxt resolves these defaults before it creates the
  // Vite plugin: manifests are on, while DTS generation is off by default.
  // Apply the same effective values so Vite-family rules do not report Nuxt's
  // normal defaults as missing artifacts.
  return {
    ...config,
    manifest: config.manifest ?? true,
    dts: config.dts ?? false,
  };
}

function normalizeNuxtFederationInstances(
  inputs: DoctorOptions["moduleFederationInstances"],
): ModuleFederationInstanceInput[] | undefined {
  if (inputs === undefined) return undefined;
  return coerceFederationInstanceInputs(inputs).map((input) =>
    Object.assign({}, input, {
      config: normalizeNuxtFederationConfig(input.config) ?? input.config,
    }),
  );
}

/**
 * Create the first-class Nuxt adapter.
 *
 * Nuxt 3 and Nuxt 4 both expose `vite:extendConfig` and `rspack:config`; keeping
 * the adapter on those public hooks avoids a dependency on Nuxt internals. With
 * Vite the same entry observes client and SSR builds, with Rspack the client. The Module Federation plugin remains
 * owned by the Nuxt integration or the application's Vite config.
 */
export function createNuxtDoctorModule(defaults: NuxtDoctorOptions = {}): NuxtModule {
  const setup = (options: NuxtDoctorOptions | undefined, nuxt: NuxtModuleContext): void => {
    const resolved = { ...defaults, ...options };
    const root = resolved.root ?? nuxt.options?.rootDir ?? process.cwd();
    const moduleFederation = normalizeNuxtFederationConfig(
      resolved.moduleFederation ?? nuxt.options?.moduleFederation?.config,
    );
    const moduleFederationInstances = normalizeNuxtFederationInstances(
      resolved.moduleFederationInstances,
    );
    const doctorOptions: DoctorOptions = {
      ...resolved,
      root,
      ...(moduleFederation ? { moduleFederation } : {}),
      ...(moduleFederationInstances !== undefined ? { moduleFederationInstances } : {}),
    };

    nuxt.hook("vite:extendConfig", (config) => {
      config.plugins ??= [];
      if (config.plugins.some(isDoctorPlugin)) return;
      config.plugins.push(federationDoctor(doctorOptions));
    });

    // `@nuxt/rspack-builder` never calls the Vite hook. Its dev server keeps the
    // output in memory, so only production builds have artifacts to analyze.
    if (nuxt.options?.dev) return;
    nuxt.hook("rspack:config", (configs) => {
      // The server compiler writes to the same report, so analyze the browser
      // build, which owns the manifest and the public remote entry.
      const client = configs.find((config) => config.name === "client");
      if (!client) return;
      client.plugins ??= [];
      if (client.plugins.some(isDoctorPlugin)) return;
      client.plugins.push(Object.assign(rspackDoctorPlugin(doctorOptions), DOCTOR_PLUGIN));
    });
  };
  const module = ((options: NuxtDoctorOptions | undefined, nuxt: NuxtModuleContext) => {
    setup(options, nuxt);
  }) as NuxtModule;
  module.meta = {
    name: "@tonoizer/mfdoctor/nuxt",
    configKey: "moduleFederationDoctor",
  };
  module.setup = setup;
  return module;
}

/** Nuxt module for tuple registration and programmatic module loading. */
export const moduleFederationDoctor = createNuxtDoctorModule();

/** Nuxt's module loader consumes the default module directly. */
export default moduleFederationDoctor;
