import type { ModuleFederationConfigLike } from "./types.js";

/**
 * Defaults that `@module-federation/vite` writes into its public plugin options.
 * Source: module-federation/vite@f10368d
 * `src/utils/normalizeModuleFederationOptions.ts` (`normalizeModuleFederationOptions`).
 */
const VITE_OPTION_DEFAULTS: Readonly<Record<string, unknown>> = {
  filename: "remoteEntry-[hash]",
  shareStrategy: "version-first",
  virtualModuleDir: "__mf__virtual",
  hostInitInjectLocation: "html",
  moduleParseTimeout: 10,
};

/** Resolved path of the runtime that upstream falls back to when `implementation` is omitted. */
const VITE_DEFAULT_IMPLEMENTATION = /[\\/]@module-federation[\\/]runtime[\\/]/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNormalizedShare(value: unknown): value is Record<string, unknown> & {
  shareConfig: Record<string, unknown>;
} {
  return isRecord(value) && isRecord(value.shareConfig);
}

function declaredShare(value: unknown): unknown {
  if (!isNormalizedShare(value)) return value;
  const { shareConfig, scope, version } = value;
  const share: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(shareConfig)) {
    if (item === undefined || key.startsWith("__mf")) continue;
    share[key] = item;
  }
  // Upstream writes "*" when neither a range nor an installed version is known.
  if (share.requiredVersion === "*") delete share.requiredVersion;
  if (typeof scope === "string" || Array.isArray(scope)) share.shareScope = scope;
  if (typeof version === "string") share.version = version;
  return share;
}

/**
 * Turn the options that `@module-federation/vite` exposes on its public plugin
 * back into the shape the user wrote.
 *
 * Upstream publishes normalized options: shared settings move below
 * `shareConfig`, and omitted fields are filled with defaults. Rules read the
 * declared shape, so the normalized one would lose `singleton` and report
 * upstream defaults as user mistakes. A field that equals an upstream default is
 * treated as omitted, because the two cannot be told apart. Options that are not
 * normalized are returned unchanged.
 */
export function declaredViteFederationConfig(
  config: ModuleFederationConfigLike,
): ModuleFederationConfigLike {
  const source = config as Record<string, unknown>;
  const shared = isRecord(source.shared) ? source.shared : undefined;
  const normalized =
    typeof source.internalName === "string" ||
    (shared !== undefined && Object.values(shared).some(isNormalizedShare));
  if (!normalized) return config;

  const declared: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(source)) {
    if (value === undefined || key === "internalName") continue;
    if (key in VITE_OPTION_DEFAULTS && VITE_OPTION_DEFAULTS[key] === value) continue;
    if (
      key === "implementation" &&
      typeof value === "string" &&
      VITE_DEFAULT_IMPLEMENTATION.test(value)
    )
      continue;
    declared[key] = value;
  }
  if (shared)
    declared.shared = Object.fromEntries(
      Object.entries(shared).map(([key, value]) => [key, declaredShare(value)]),
    );
  return declared as ModuleFederationConfigLike;
}

/** Id under which `@module-federation/rsbuild-plugin` calls `api.expose()`. */
const RSBUILD_FEDERATION_API_ID = "rsbuild:module-federation-enhanced";

/**
 * Read the federation options an Rsbuild project already declares: the API that
 * `@module-federation/rsbuild-plugin` exposes to other plugins, then Rsbuild's
 * own `moduleFederation.options`.
 */
export function declaredRsbuildFederationConfig(
  useExposed: ((id: string) => unknown) | undefined,
  rsbuildConfig: unknown,
): ModuleFederationConfigLike | undefined {
  try {
    const exposed = useExposed?.(RSBUILD_FEDERATION_API_ID);
    if (isRecord(exposed) && typeof exposed.getOptions === "function") {
      const options: unknown = (exposed.getOptions as () => unknown)();
      if (isRecord(options)) return options as ModuleFederationConfigLike;
    }
  } catch {
    // Another plugin's API must never break the build. Try the next source.
  }
  if (!isRecord(rsbuildConfig) || !isRecord(rsbuildConfig.moduleFederation)) return undefined;
  const options = rsbuildConfig.moduleFederation.options;
  return isRecord(options) ? (options as ModuleFederationConfigLike) : undefined;
}
