import type {
  BundlerName,
  ModuleFederationConfigLike,
  NormalizedExposeObject,
  NormalizedMFConfig,
  NormalizedRemote,
  NormalizedShared,
} from "./types.js";

/**
 * Confirmed `ExposesConfig` keys: `import`, `name`, and `layer` from
 * module-federation/core, plus `cssInjection` from @module-federation/vite >=1.25.0.
 * The checked commits are in `fixtures/upstream-baseline.json`. There is no
 * documented don't-expose / filter field.
 */
export const KNOWN_EXPOSE_CONFIG_KEYS = new Set(["import", "name", "layer", "cssInjection"]);

/** Public expose keys after normalize (confirmed `import` targets only). */
export function publicExposeKeys(
  config: Pick<NormalizedMFConfig, "exposes"> | undefined,
): string[] {
  return Object.keys(config?.exposes ?? {});
}

export function packageName(specifier: string): string {
  if (specifier.startsWith("@")) return specifier.split("/").slice(0, 2).join("/");
  return specifier.split("/")[0] ?? specifier;
}

/** Strip pnpm `workspace:` prefixes; treat `*` and `workspace:*` as `*`. */
export function cleanSharedRange(range: string): string {
  return range === "*" || range === "workspace:*" ? "*" : range.replace(/^workspace:/, "");
}

function strings(value: string | string[] | undefined, fallback = "default"): string[] {
  return [
    ...new Set(value === undefined ? [fallback] : Array.isArray(value) ? value : [value]),
  ].sort();
}

/**
 * Shared items and remotes without their own `shareScope` inherit the plugin-level one
 * (webpack, Enhanced, and @module-federation/vite >=1.23.1). Vite inherits a single
 * string only; a plugin-level array keeps the `default` item scope.
 */
function inheritedShareScope(
  shareScope: string | string[] | undefined,
  bundler: BundlerName | undefined,
): string | string[] {
  if (shareScope === undefined || shareScope.length === 0) return "default";
  return Array.isArray(shareScope) && bundler === "vite" ? "default" : shareScope;
}

function jsonSafe(value: unknown, active = new WeakSet<object>()): unknown {
  if (value === null || typeof value === "string" || typeof value === "boolean") return value;
  if (typeof value === "number") return Number.isFinite(value) ? value : undefined;
  if (typeof value !== "object") return undefined;
  if (active.has(value)) return undefined;
  active.add(value);
  if (Array.isArray(value)) {
    const result = value
      .map((item) => jsonSafe(item, active))
      .filter((item): item is Exclude<typeof item, undefined> => item !== undefined);
    active.delete(value);
    return result;
  }
  const result: Record<string, unknown> = {};
  for (const key of Object.keys(value)) {
    const item = jsonSafe((value as Record<string, unknown>)[key], active);
    if (item !== undefined) result[key] = item;
  }
  active.delete(value);
  return result;
}

function jsonSafeRecord(value: Record<string, unknown> | undefined): Record<string, unknown> {
  const safe = jsonSafe(value ?? {});
  return safe && typeof safe === "object" && !Array.isArray(safe)
    ? (safe as Record<string, unknown>)
    : {};
}

function firstString(value: unknown): string | undefined {
  if (typeof value === "string") return value;
  if (Array.isArray(value)) {
    for (const item of value) {
      if (typeof item === "string") return item;
    }
  }
  return undefined;
}

function exposeImportTarget(value: unknown): string | undefined {
  if (typeof value === "string") return value;
  if (Array.isArray(value)) return firstString(value);
  if (typeof value !== "object" || value === null) return undefined;
  return firstString((value as Record<string, unknown>).import);
}

function exposeObjectMeta(value: Record<string, unknown>): NormalizedExposeObject | undefined {
  const unknownFields: Record<string, unknown> = {};
  for (const key of Object.keys(value).sort()) {
    if (KNOWN_EXPOSE_CONFIG_KEYS.has(key)) continue;
    const safe = jsonSafe(value[key]);
    if (safe !== undefined) unknownFields[key] = safe;
  }
  const name = value.name;
  const meta: NormalizedExposeObject = {};
  const imported = firstString(value.import);
  if (imported !== undefined) meta.import = imported;
  if (typeof name === "string" && name) meta.name = name;
  if (typeof value.layer === "string" && value.layer) meta.layer = value.layer;
  if (value.cssInjection === "head" || value.cssInjection === "manual")
    meta.cssInjection = value.cssInjection;
  if (Object.keys(unknownFields).length > 0) meta.unknownFields = unknownFields;
  return Object.keys(meta).some((key) => key !== "import") ? meta : undefined;
}

/**
 * Flatten the collection forms upstream accepts: an object, or an array that
 * mixes names and objects. A bare name stands for itself.
 */
function collectionEntries<T>(
  input: ReadonlyArray<string | Record<string, T>> | Record<string, T> | undefined,
): Array<[string, T | string]> {
  const entries = new Map<string, T | string>();
  for (const item of Array.isArray(input) ? input : [input]) {
    if (typeof item === "string") entries.set(item, item);
    else for (const [key, value] of Object.entries(item ?? {})) entries.set(key, value as T);
  }
  return [...entries].sort(([a], [b]) => a.localeCompare(b));
}

/** Split a `name@entry` or `@scope/name@entry` shorthand. Plain URLs have no name. */
export function splitRemoteEntry(entry: string): { name?: string; url: string } {
  const match = /^((?:@[^\s/@:]+\/)?[^\s/@:]+)@(.+)$/s.exec(entry);
  return match ? { name: match[1]!, url: match[2]! } : { url: entry };
}

/** Same check as upstream `isRequiredVersion`, plus package-manager protocols. */
const SHARED_VERSION = /^(?:[\d^=v<>~]|[*xX]$|(?:workspace|catalog|npm):)/;

function normalizeExposes(input: ModuleFederationConfigLike["exposes"]): {
  exposes: Record<string, string>;
  exposeObjects: Record<string, NormalizedExposeObject>;
} {
  const exposes: Record<string, string> = {};
  const exposeObjects: Record<string, NormalizedExposeObject> = {};
  for (const [key, value] of collectionEntries(input)) {
    const target = exposeImportTarget(value);
    if (target !== undefined) exposes[key] = target;
    if (typeof value === "object" && value !== null && !Array.isArray(value)) {
      const meta = exposeObjectMeta(value);
      if (meta) exposeObjects[key] = meta;
    }
  }
  return { exposes, exposeObjects };
}

function toggle(value: boolean | Record<string, unknown> | undefined, defaultEnabled: boolean) {
  if (typeof value === "boolean") return { enabled: value, options: {} };
  // MF options commonly contain callbacks (for example manifest.additionalData).
  // Facts are cloned before rules run, so keep only the JSON-safe policy data.
  return {
    enabled: value === undefined ? defaultEnabled : true,
    options: jsonSafeRecord(value),
  };
}

function recordWithRemoteTypeUrlsPresence(
  options: Record<string, unknown>,
  urls: unknown,
): Record<string, unknown> {
  if (typeof urls !== "function") return options;
  return { ...options, remoteTypeUrls: true };
}

/** Keep `dts.consumeTypes.remoteTypeUrls` visible when it is an async function. */
function dtsToggle(value: boolean | Record<string, unknown> | undefined) {
  const result = toggle(value, true);
  if (!value || typeof value !== "object") return result;
  const consume = value.consumeTypes;
  if (consume && typeof consume === "object" && !Array.isArray(consume)) {
    const existing =
      result.options.consumeTypes &&
      typeof result.options.consumeTypes === "object" &&
      !Array.isArray(result.options.consumeTypes)
        ? (result.options.consumeTypes as Record<string, unknown>)
        : {};
    return {
      ...result,
      options: {
        ...result.options,
        consumeTypes: recordWithRemoteTypeUrlsPresence(
          existing,
          (consume as Record<string, unknown>).remoteTypeUrls,
        ),
      },
    };
  }
  return {
    ...result,
    options: recordWithRemoteTypeUrlsPresence(result.options, value.remoteTypeUrls),
  };
}

/** Enhanced family emits mf-manifest unless `manifest === false`; Vite omits unless opted in. */
export function defaultManifestEnabled(bundler: BundlerName | undefined): boolean {
  switch (bundler) {
    case "webpack":
    case "rspack":
    case "rsbuild":
    case "modern":
      return true;
    case "vite":
    case "unknown":
    case undefined:
      return false;
  }
}

export function normalizeModuleFederation(
  input: ModuleFederationConfigLike | undefined,
  options?: { bundler?: BundlerName | undefined },
): NormalizedMFConfig | undefined {
  if (!input) return undefined;
  const { exposes, exposeObjects } = normalizeExposes(input.exposes);
  const itemShareScope = inheritedShareScope(input.shareScope, options?.bundler);
  const remotes: Record<string, NormalizedRemote> = {};
  for (const [name, value] of collectionEntries(input.remotes)) {
    if (typeof value === "string" || Array.isArray(value)) {
      const entry = (Array.isArray(value) ? value[0] : value) ?? "";
      remotes[name] = {
        name: splitRemoteEntry(entry).name ?? name,
        entry,
        shareScope: strings(itemShareScope),
      };
      continue;
    }
    const external = Array.isArray(value.external) ? value.external[0] : value.external;
    remotes[name] = {
      name: value.name ?? splitRemoteEntry(external ?? "").name ?? name,
      entry: value.entry ?? external ?? "",
      shareScope: strings(value.shareScope ?? itemShareScope),
      ...(value.alias ? { alias: value.alias } : {}),
      ...(value.type ? { type: value.type } : {}),
      ...(value.version ? { version: value.version } : {}),
      ...(value.entryGlobalName ? { entryGlobalName: value.entryGlobalName } : {}),
    };
  }
  const shared: Record<string, NormalizedShared> = {};
  for (const [name, value] of collectionEntries(input.shared)) {
    // `shared: { react: "react" }` names the module to share, not a version.
    const isVersion = typeof value === "string" && SHARED_VERSION.test(value);
    const requiredVersion =
      typeof value === "string" ? (isVersion ? value : undefined) : value.requiredVersion;
    const treeShaking =
      typeof value === "object" && typeof value.treeShaking === "object"
        ? value.treeShaking
        : typeof value === "object" && value.treeShaking
          ? {}
          : undefined;
    shared[name] = {
      package: name,
      singleton: typeof value === "object" && (value.singleton ?? false),
      eager: typeof value === "object" && (value.eager ?? false),
      strictVersion: typeof value === "object" && (value.strictVersion ?? false),
      shareScope: strings(
        (typeof value === "object" ? value.shareScope : undefined) ?? itemShareScope,
      ),
      ...(requiredVersion !== undefined ? { requiredVersion } : {}),
      ...(typeof value === "object" && value.version !== undefined
        ? { version: value.version }
        : {}),
      ...(typeof value === "string" && !isVersion && value && value !== name
        ? { import: value }
        : {}),
      ...(typeof value === "object" && value.import !== undefined ? { import: value.import } : {}),
      ...(typeof value === "object" && value.shareKey ? { shareKey: value.shareKey } : {}),
      ...(typeof value === "object" && value.request ? { request: value.request } : {}),
      ...(typeof value === "object" && typeof value.packagePath === "string"
        ? { packagePath: value.packagePath }
        : {}),
      ...(typeof value === "object" && typeof value.layer === "string"
        ? { layer: value.layer }
        : {}),
      ...(typeof value === "object" && typeof value.issuerLayer === "string"
        ? { issuerLayer: value.issuerLayer }
        : {}),
      ...(typeof value === "object" && value.allowNodeModulesSuffixMatch !== undefined
        ? { allowNodeModulesSuffixMatch: value.allowNodeModulesSuffixMatch }
        : {}),
      ...(treeShaking ? { treeShaking } : {}),
    };
  }
  // `@module-federation/vite` reads `dev.remoteHmr`; the top-level key is a doctor-only legacy form.
  const devRemoteHmr = typeof input.dev === "object" ? input.dev.remoteHmr : undefined;
  const remoteHmr =
    typeof devRemoteHmr === "boolean" || devRemoteHmr === "full-reload"
      ? devRemoteHmr
      : input.remoteHmr;
  const normalized: NormalizedMFConfig = {
    exposes,
    remotes,
    shared,
    shareScope: strings(input.shareScope),
    runtimePlugins: (input.runtimePlugins ?? []).map((item) =>
      typeof item === "string" ? item : item[0],
    ),
    manifest: toggle(input.manifest, defaultManifestEnabled(options?.bundler)),
    dev: toggle(input.dev, true),
    dts: dtsToggle(input.dts),
    experiments: {
      asyncStartup: input.experiments?.asyncStartup ?? false,
      externalRuntime: input.experiments?.externalRuntime ?? false,
      provideExternalRuntime: input.experiments?.provideExternalRuntime ?? false,
      ...(input.experiments?.hostProvidesAllShared === true ? { hostProvidesAllShared: true } : {}),
      ...(input.experiments?.optimization?.disableSnapshot !== undefined
        ? { disableSnapshot: input.experiments.optimization.disableSnapshot }
        : {}),
      ...(input.experiments?.optimization?.disableRemote !== undefined
        ? { disableRemote: input.experiments.optimization.disableRemote }
        : {}),
      ...(input.experiments?.optimization?.disableShared !== undefined
        ? { disableShared: input.experiments.optimization.disableShared }
        : {}),
      ...(input.experiments?.optimization?.target
        ? { target: input.experiments.optimization.target }
        : {}),
    },
    treeShaking: {
      ...(input.injectTreeShakingUsedExports !== undefined
        ? { injectUsedExports: input.injectTreeShakingUsedExports }
        : {}),
      ...(input.treeShakingDir ? { directory: input.treeShakingDir } : {}),
      plugins: [...(input.treeShakingSharedPlugins ?? [])].sort(),
      excludePlugins: [...(input.treeShakingSharedExcludePlugins ?? [])].sort(),
    },
    vite: {
      ...(typeof input.publicPath === "string" && input.publicPath
        ? { publicPath: input.publicPath }
        : {}),
      bundleAllCSS: input.bundleAllCSS ?? false,
      ignoreOrigin: input.ignoreOrigin ?? false,
      ...(input.virtualModuleDir ? { virtualModuleDir: input.virtualModuleDir } : {}),
      ...(input.hostInitInjectLocation
        ? { hostInitInjectLocation: input.hostInitInjectLocation }
        : {}),
      ...(input.moduleParseTimeout !== undefined
        ? { moduleParseTimeout: input.moduleParseTimeout }
        : {}),
      ...(input.moduleParseIdleTimeout !== undefined
        ? { moduleParseIdleTimeout: input.moduleParseIdleTimeout }
        : {}),
      ...(input.varFilename ? { varFilename: input.varFilename } : {}),
      ...(input.target ? { target: input.target } : {}),
      ...(input.disableRemote !== undefined ? { disableRemote: input.disableRemote } : {}),
      ...(input.disableShared !== undefined ? { disableShared: input.disableShared } : {}),
      ...(input.disableSnapshot !== undefined ? { disableSnapshot: input.disableSnapshot } : {}),
      ssrExternals: [...(input.ssrExternals ?? [])].sort(),
      ...(input.ssrEntryLoader ? { ssrEntryLoader: input.ssrEntryLoader } : {}),
      ...(remoteHmr !== undefined ? { remoteHmr } : {}),
    },
  };
  if (input.name !== undefined) normalized.name = input.name;
  if (input.filename !== undefined) normalized.filename = input.filename;
  // Omitted stays unset so federation compare cannot fake version-first alignment.
  if (input.shareStrategy !== undefined) normalized.shareStrategy = input.shareStrategy;
  if (input.library !== undefined) normalized.library = input.library;
  if (input.remoteType !== undefined) normalized.remoteType = input.remoteType;
  if (input.getPublicPath !== undefined) normalized.getPublicPath = input.getPublicPath;
  if (input.implementation !== undefined) normalized.implementation = input.implementation;
  if (input.virtualRuntimeEntry !== undefined)
    normalized.virtualRuntimeEntry = input.virtualRuntimeEntry;
  if (input.runtime !== undefined) normalized.runtime = input.runtime;
  if (input.async !== undefined) normalized.async = input.async;
  if (input.bridge !== undefined) {
    const bridge: NonNullable<NormalizedMFConfig["bridge"]> = { ...input.bridge };
    if (typeof input.bridge.enableBridgeRouter === "boolean")
      bridge.enableBridgeRouter = input.bridge.enableBridgeRouter;
    normalized.bridge = bridge;
  }
  if (Object.keys(exposeObjects).length > 0) normalized.exposeObjects = exposeObjects;
  return normalized;
}
