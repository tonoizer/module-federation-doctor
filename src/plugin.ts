import { createUnplugin, type UnpluginOptions } from "unplugin";
import fs from "node:fs/promises";
import path from "node:path";
import fg from "fast-glob";
import { extractPublicExternals } from "./bundler-externals.js";
import {
  declaredRsbuildFederationConfig,
  declaredViteFederationConfig,
} from "./declared-federation-config.js";
import { analyzeBuild, type TerminalSession } from "./engine.js";
import type { BuildDiagnostics, EmittedFiles } from "./collect.js";
import type {
  AnalysisResult,
  BuildOutputInput,
  BundlerName,
  DoctorOptions,
  ModuleFederationConfigLike,
  ModuleFederationInstanceInput,
  ModernContextFacts,
  OutputPublicPathKind,
} from "./types.js";
import { callPublicConfig, normalizePath, relativePath } from "./utils.js";
import { detectViteLifecycle, withPostEmitHook, type ViteHookMeta } from "./vite-lifecycle.js";
import {
  observeResolveAlias,
  observeSourceTransformImportFromConfigs,
  type ResolveAliasObservation,
} from "./share-rewrite.js";
import { incompleteReasonRemediations } from "./run-status.js";
import { extractCompilerSplitChunksFacts, extractRsbuildSplitChunksFacts } from "./split-chunks.js";

function policyFailureMessage(result: AnalysisResult): string | undefined {
  if (result.exitCode === 0) return undefined;
  if (result.exitCode === 2) {
    const remediations = incompleteReasonRemediations(result.report.status?.incompleteReasons);
    const reasonText =
      remediations.length > 0
        ? ` Incomplete reasons: ${remediations.map((item) => `${item.code} (${item.fix})`).join("; ")}.`
        : "";
    return `mfdoctor could not complete analysis.${reasonText} Inspect \`.mf/doctor/report.json\` status.incompleteReasons and \`doctor/partial-analysis\`. Rebuild with a mfdoctor adapter so \`.mf/doctor/project.json\` exists, then rerun. Incomplete analysis is not a pass.`;
  }
  const { errors, warnings, info } = result.report.summary;
  const target =
    result.report.findings.find((finding) => finding.severity === "error" && !finding.suppressed)
      ?.ruleId ?? result.report.findings.find((finding) => !finding.suppressed)?.ruleId;
  const details = result.report.findings
    .map((finding) => `  - [${finding.severity}] ${finding.ruleId}: ${finding.message}`)
    .join("\n");
  const prompt = target
    ? ` Run \`mfdoctor prompt --finding ${target} .mf/doctor/report.json\` for a copy-paste repair prompt.`
    : " Run `mfdoctor prompt .mf/doctor/report.json` for copy-paste repair prompts.";
  return `mfdoctor policy failed (${errors} error(s), ${warnings} warning(s), ${info} info). See .mf/doctor/report.json.${prompt}\n${details}`;
}

/**
 * Fail only after every finding has already been collected and reported.
 * The thrown message lists the full finding set so CI never only shows the first error.
 */
export function failAfterCollect(result: AnalysisResult): void {
  const message = policyFailureMessage(result);
  if (message) throw new Error(message);
}

/** Watch builds stay alive after a policy failure, so the next edit can fix it. */
function reportWatchFailure(
  result: AnalysisResult,
  log: (message: string) => void = console.error,
): void {
  const message = policyFailureMessage(result);
  if (message) log(message);
}

type CompilationLike = {
  assets: Record<string, unknown>;
  errors: Error[];
  name?: string;
  hash?: string | null;
  fullHash?: string | null;
};

export type CompilerLike = {
  context: string;
  name?: string;
  /** Public webpack / Rspack flag: true for `watch` and dev-server compilers. */
  watchMode?: boolean;
  /** Public webpack / Rspack property. Dev servers replace it with a memory file system. */
  outputFileSystem?: unknown;
  hooks: {
    afterEmit: {
      tapPromise: (name: string, fn: (compilation: CompilationLike) => Promise<void>) => void;
    };
  };
  webpack?: { WebpackError?: new (message: string) => Error };
  options?: {
    name?: string;
    mode?: string;
    target?: string | string[] | false;
    plugins?: unknown[];
    output?: { path?: string; publicPath?: unknown; filename?: unknown; uniqueName?: unknown };
    externals?: unknown;
    resolve?: { alias?: unknown };
    optimization?: { splitChunks?: unknown };
  };
};

// Public instance names: enhanced webpack sets `.name = "ModuleFederationPlugin"`
// (not "EnhancedModuleFederationPlugin"); rspack sets `"RspackModuleFederationPlugin"`.
// Native webpack often omits `.name`, so fall back to `constructor.name`.
// Legacy `@module-federation/rspack` uses the same public name as Enhanced; leftover
// package mixing is diagnosed by `config/plugin-package-mismatch`, not a count skip.
const MF_PLUGIN_NAMES = new Set(["ModuleFederationPlugin", "RspackModuleFederationPlugin"]);

function moduleFederationPluginName(plugin: object): string | undefined {
  try {
    const named = (plugin as { name?: unknown }).name;
    if (typeof named === "string" && named.length > 0) return named;
    const ctorName = (plugin as { constructor?: { name?: unknown } }).constructor?.name;
    return typeof ctorName === "string" && ctorName.length > 0 ? ctorName : undefined;
  } catch {
    // Treat hostile or not-yet-initialized plugin accessors as opaque. A
    // diagnostics pass must remain conservative and never break the build.
    return undefined;
  }
}

function publicPluginConfig(plugin: object): ModuleFederationConfigLike | undefined {
  // Enhanced Webpack/Rspack exposes the constructor input as `_options`.
  // Keep this as the final fallback after the documented public properties so
  // instance detection works across native and enhanced plugin versions.
  for (const key of ["options", "config", "moduleFederation", "_options"] as const) {
    try {
      const value = (plugin as Record<string, unknown>)[key];
      if (value && typeof value === "object" && !Array.isArray(value))
        return value as ModuleFederationConfigLike;
    } catch {
      // A plugin may expose an accessor that is unavailable during config
      // inspection. Keep the aggregate count and use conservative legacy
      // duplicate detection when the public config cannot be read.
    }
  }
  return undefined;
}

/** Read observable per-plugin configs across native and enhanced adapters. */
export function collectModuleFederationPluginInstances(
  plugins: unknown[] | undefined,
): ModuleFederationInstanceInput[] {
  if (!Array.isArray(plugins)) return [];
  return plugins.flatMap((plugin) => {
    if (!plugin || typeof plugin !== "object") return [];
    const name = moduleFederationPluginName(plugin);
    if (!name || !MF_PLUGIN_NAMES.has(name)) return [];
    const config = publicPluginConfig(plugin);
    return config ? [{ config, pluginName: name }] : [];
  });
}

/**
 * Flatten nested plugin arrays from public Vite/Rsbuild config lists.
 * Resolved Vite plugins are usually already flat; Rsbuild user config may nest.
 */
function flattenPluginList(plugins: unknown[] | undefined): object[] {
  if (!Array.isArray(plugins)) return [];
  const flattened: object[] = [];
  const visit = (item: unknown): void => {
    if (Array.isArray(item)) {
      for (const child of item) visit(child);
      return;
    }
    if (item && typeof item === "object") flattened.push(item);
  };
  for (const item of plugins) visit(item);
  return flattened;
}

function isViteFamilyFederationPluginName(name: string): boolean {
  return /federation/i.test(name) && !/doctor/i.test(name);
}

/**
 * Public top-level Vite/Rsbuild federation plugin names. Internal helper
 * plugins from `@module-federation/vite` also contain "federation" in their
 * name (`vite:module-federation-config`, …) and must not inflate the count.
 */
const VITE_FAMILY_MF_PLUGIN_NAMES = new Set([
  "module-federation-vite",
  "module-federation",
  "@module-federation/vite",
  "rsbuild:module-federation-enhanced",
]);

function isViteFamilyFederationRegistration(plugin: object): boolean {
  const name = moduleFederationPluginName(plugin);
  if (!name || /doctor/i.test(name)) return false;
  if (MF_PLUGIN_NAMES.has(name) || VITE_FAMILY_MF_PLUGIN_NAMES.has(name)) return true;
  return isViteFamilyFederationPluginName(name) && publicPluginConfig(plugin) !== undefined;
}

/**
 * Read Vite-family federation plugin instances from the public resolved
 * plugin list. Vite integrations use a family-specific plugin name rather
 * than webpack's constructor name, so the adapter only accepts names that
 * explicitly contain `federation` and have a readable public config.
 */
export function collectViteModuleFederationPluginInstances(
  plugins: unknown[] | undefined,
): ModuleFederationInstanceInput[] {
  return flattenPluginList(plugins).flatMap((plugin) => {
    const name = moduleFederationPluginName(plugin);
    if (!name || !isViteFamilyFederationPluginName(name)) return [];
    const config = publicPluginConfig(plugin);
    return config ? [{ config: declaredViteFederationConfig(config), pluginName: name }] : [];
  });
}

/**
 * Keep an explicit mfdoctor config authoritative over the Vite plugin's
 * resolved defaults (for example `remoteEntry-[hash]`). Additional plugin
 * instances still retain their independently discovered configuration.
 */
export function resolveViteFederationInstances(
  detected: ModuleFederationInstanceInput[],
  explicitConfig?: ModuleFederationConfigLike,
): ModuleFederationInstanceInput[] {
  if (!explicitConfig || detected.length === 0) return detected;

  const explicitName = typeof explicitConfig.name === "string" ? explicitConfig.name : undefined;
  const matchingIndex = explicitName
    ? detected.findIndex((instance) => instance.config.name === explicitName)
    : -1;
  const replacementIndex =
    matchingIndex >= 0 || detected.length === 1 ? Math.max(matchingIndex, 0) : -1;
  if (replacementIndex < 0) return detected;

  return detected.map((instance, index) =>
    index === replacementIndex ? { ...instance, config: explicitConfig } : instance,
  );
}

/** Count public Module Federation plugin instances on the compiler (core singleton check). */
export function countModuleFederationPlugins(compiler: {
  options?: { plugins?: unknown[] };
}): number {
  const plugins = compiler.options?.plugins;
  if (!Array.isArray(plugins)) return 0;
  return plugins.filter((plugin) => {
    if (!plugin || typeof plugin !== "object") return false;
    const name = moduleFederationPluginName(plugin);
    return typeof name === "string" && MF_PLUGIN_NAMES.has(name);
  }).length;
}

/**
 * Count public Vite/Rsbuild federation plugin registrations.
 *
 * Counts plugins with a known top-level public name, or with `federation` in
 * the public name plus a readable public config. Internal helper plugins and
 * the mfdoctor adapter are excluded so one `federation()` / `pluginModuleFederation()`
 * call stays a single registration.
 */
export function countViteFamilyFederationPlugins(plugins: unknown[] | undefined): number {
  return flattenPluginList(plugins).filter(isViteFamilyFederationRegistration).length;
}

/** Record webpack/rspack `output.filename` only when it is a public string template. */
function readOutputFilename(filename: unknown): string | undefined {
  return typeof filename === "string" && filename.length > 0 ? filename : undefined;
}

/** Classify bundler `output.publicPath` the way MF manifest generation does. */
export function classifyOutputPublicPath(publicPath: unknown): OutputPublicPathKind {
  if (publicPath === undefined) return "unknown";
  if (typeof publicPath !== "string") return "non-string";
  if (publicPath === "auto") return "auto";
  return "string";
}

const OUTPUT_PUBLIC_PATH_KIND_RANK: Record<OutputPublicPathKind, number> = {
  unknown: 0,
  string: 1,
  auto: 2,
  "non-string": 3,
};

function mergeOutputPublicPathKind(
  current: OutputPublicPathKind | undefined,
  next: OutputPublicPathKind,
): OutputPublicPathKind {
  if (!current) return next;
  return OUTPUT_PUBLIC_PATH_KIND_RANK[next] > OUTPUT_PUBLIC_PATH_KIND_RANK[current]
    ? next
    : current;
}

function publicPathField(value: object): { present: boolean; value: unknown } {
  if (!("publicPath" in value)) return { present: false, value: undefined };
  return { present: true, value: (value as { publicPath?: unknown }).publicPath };
}

/** Read Vite MF `publicPath` from public plugin/doctor config objects only. */
function observeMfPublicPathKind(configs: Array<object | undefined | null>): {
  observed: boolean;
  kind?: OutputPublicPathKind;
} {
  let seenConfig = false;
  let kind: OutputPublicPathKind | undefined;
  for (const config of configs) {
    if (!config || typeof config !== "object") continue;
    seenConfig = true;
    const field = publicPathField(config);
    if (!field.present) continue;
    kind = mergeOutputPublicPathKind(kind, classifyOutputPublicPath(field.value));
  }
  if (!seenConfig) return { observed: false };
  return { observed: true, kind: kind ?? "unknown" };
}

function mergePublicPathObservations(
  current: { observed: boolean; kind?: OutputPublicPathKind },
  next: { observed: boolean; kind?: OutputPublicPathKind },
): { observed: boolean; kind?: OutputPublicPathKind } {
  if (!current.observed) return next;
  if (!next.observed) return current;
  return {
    observed: true,
    kind: mergeOutputPublicPathKind(current.kind ?? "unknown", next.kind ?? "unknown"),
  };
}

function doctorOptionMfConfigs(configured: DoctorOptions): object[] {
  const configs: object[] = [];
  if (configured.moduleFederation && typeof configured.moduleFederation === "object") {
    configs.push(configured.moduleFederation);
  }
  for (const instance of configured.moduleFederationInstances ?? []) {
    if (!instance || typeof instance !== "object") continue;
    if ("config" in instance && instance.config && typeof instance.config === "object") {
      configs.push(instance.config);
      continue;
    }
    configs.push(instance);
  }
  return configs;
}

function publicPathDiagnostics(observation: {
  observed: boolean;
  kind?: OutputPublicPathKind;
}): BuildDiagnostics {
  if (!observation.observed) return {};
  return { outputPublicPathKind: observation.kind ?? "unknown" };
}

type RsbuildExternalsObserver = (config: { externals?: unknown }) => { externals?: unknown };

type RsbuildPluginApiLike = {
  context: { rootPath: string };
  onAfterBuild: (
    fn: (args: { stats?: RsbuildStatsLike | null; isWatch?: boolean }) => Promise<void> | void,
  ) => void;
  onAfterCreateCompiler?: (fn: (args: { compiler?: unknown }) => void) => void;
  useExposed?: (id: string) => unknown;
  onBeforeCreateCompiler?: (
    fn: (args: { bundlerConfigs?: Array<{ resolve?: { alias?: unknown } }> }) => void,
  ) => void;
  getNormalizedConfig?: () => unknown;
  getRsbuildConfig?: () => unknown;
  getPlugins?: () => unknown;
  modifyRspackConfig?: (fn: RsbuildExternalsObserver) => void;
  modifyWebpackConfig?: (fn: RsbuildExternalsObserver) => void;
};

function pluginsFromPublicConfig(config: unknown): unknown[] | undefined {
  if (!config || typeof config !== "object") return undefined;
  const plugins = (config as { plugins?: unknown }).plugins;
  return Array.isArray(plugins) ? plugins : undefined;
}

/**
 * Read the public Rsbuild plugin list: `api.getPlugins()` when present, else
 * `plugins` on the public Rsbuild / normalized config. Nested arrays flatten.
 */
function collectRsbuildPluginList(api: RsbuildPluginApiLike): unknown[] | undefined {
  if (typeof api.getPlugins === "function") {
    try {
      const plugins = api.getPlugins();
      if (Array.isArray(plugins)) return plugins;
    } catch {
      // A public getter may throw before the plugin list is ready.
    }
  }
  return (
    pluginsFromPublicConfig(callPublicConfig(api.getRsbuildConfig)) ??
    pluginsFromPublicConfig(callPublicConfig(api.getNormalizedConfig))
  );
}

/**
 * Record the public Vite/Rsbuild federation plugin count. When every
 * registration exposes a public config and the caller did not set
 * `moduleFederationInstances`, keep those instances for duplicate vs
 * intentional multi-instance detection.
 */
function applyViteFamilyPluginDiagnostics(
  plugins: unknown[] | undefined,
  configured: DoctorOptions,
): BuildDiagnostics {
  if (!Array.isArray(plugins)) return {};
  const diagnostics: BuildDiagnostics = {
    moduleFederationPluginCount: countViteFamilyFederationPlugins(plugins),
  };
  const instances = collectViteModuleFederationPluginInstances(plugins);
  if (instances.length > 0 && configured.moduleFederationInstances === undefined) {
    configured.moduleFederationInstances = resolveViteFederationInstances(
      instances,
      configured.moduleFederation,
    );
  }
  return diagnostics;
}

/** Read federation plugins from the created Rspack compiler, for example `tools.rspack` ones. */
function collectRsbuildCompilerInstances(compiler: unknown): ModuleFederationInstanceInput[] {
  if (!compiler || typeof compiler !== "object") return [];
  const children = (compiler as { compilers?: unknown }).compilers;
  const compilers = Array.isArray(children) ? children : [compiler];
  const byName = new Map<unknown, ModuleFederationInstanceInput>();
  for (const item of compilers) {
    const plugins = (item as CompilerLike | undefined)?.options?.plugins;
    for (const instance of collectModuleFederationPluginInstances(plugins)) {
      // Web and node environments register the same container once each.
      if (!byName.has(instance.config.name)) byName.set(instance.config.name, instance);
    }
  }
  return [...byName.values()];
}

/** Fill in the federation config from the Rsbuild project when the user did not repeat it. */
function applyRsbuildFederationConfig(
  api: RsbuildPluginApiLike,
  configured: DoctorOptions,
  compilerInstances: ModuleFederationInstanceInput[],
): void {
  if (configured.moduleFederation || configured.moduleFederationInstances) return;
  const declared = declaredRsbuildFederationConfig(
    (id) => api.useExposed?.(id),
    callPublicConfig(api.getNormalizedConfig) ?? callPublicConfig(api.getRsbuildConfig),
  );
  if (declared) configured.moduleFederation = declared;
  else if (compilerInstances.length === 1)
    configured.moduleFederation = compilerInstances[0]!.config;
  else if (compilerInstances.length > 1) configured.moduleFederationInstances = compilerInstances;
}

function observeRsbuildConfigPublicPath(api: {
  getNormalizedConfig?: () => unknown;
  getRsbuildConfig?: () => unknown;
}): { observed: boolean; kind?: OutputPublicPathKind } {
  const config =
    callPublicConfig(api.getNormalizedConfig) ?? callPublicConfig(api.getRsbuildConfig);
  if (!config || typeof config !== "object") return { observed: false };
  const output = (config as { output?: unknown }).output;
  if (!output || typeof output !== "object") return { observed: true, kind: "unknown" };
  if (!("publicPath" in output)) return { observed: true, kind: "unknown" };
  return {
    observed: true,
    kind: classifyOutputPublicPath((output as { publicPath?: unknown }).publicPath),
  };
}

function observeStatsPublicPathKind(value: unknown): {
  observed: boolean;
  kind?: OutputPublicPathKind;
} {
  let observed = false;
  let kind: OutputPublicPathKind | undefined;
  const visit = (node: unknown): void => {
    if (!node || typeof node !== "object") return;
    const data = node as { publicPath?: unknown; children?: unknown[] };
    if ("publicPath" in data) {
      observed = true;
      kind = mergeOutputPublicPathKind(kind, classifyOutputPublicPath(data.publicPath));
    }
    if (Array.isArray(data.children)) for (const child of data.children) visit(child);
  };
  visit(value);
  if (!observed) return { observed: false };
  return { observed: true, kind: kind ?? "unknown" };
}

function collectRsbuildPublicPathDiagnostics(
  api: {
    getNormalizedConfig?: () => unknown;
    getRsbuildConfig?: () => unknown;
  },
  stats: RsbuildStatsLike | null | undefined,
): BuildDiagnostics {
  let observation = observeRsbuildConfigPublicPath(api);
  if (stats) {
    try {
      observation = mergePublicPathObservations(
        observation,
        observeStatsPublicPathKind(stats.toJson({ assets: true } as never)),
      );
    } catch {
      // Stats serialization is optional evidence; keep config observation.
    }
  }
  return publicPathDiagnostics(observation);
}

function mergeResolveAliasObservation(
  diagnostics: BuildDiagnostics,
  observed: ResolveAliasObservation | undefined,
): void {
  if (!observed) return;
  if (observed.functionAlias) diagnostics.resolveAliasFunction = true;
  if (Object.keys(observed.aliases).length === 0) return;
  diagnostics.resolveAliases = { ...diagnostics.resolveAliases, ...observed.aliases };
}

function attachRsbuildSplitChunks(
  diagnostics: BuildDiagnostics,
  api: {
    getNormalizedConfig?: () => unknown;
    getRsbuildConfig?: () => unknown;
  },
): void {
  const config =
    callPublicConfig(api.getNormalizedConfig) ?? callPublicConfig(api.getRsbuildConfig);
  const splitChunks = extractRsbuildSplitChunksFacts(config);
  if (splitChunks) diagnostics.splitChunks = splitChunks;
  else if (config && typeof config === "object") diagnostics.splitChunks = {};
}

function collectCompilerDiagnostics(compiler: CompilerLike): BuildDiagnostics {
  const diagnostics: BuildDiagnostics = {};
  const count = countModuleFederationPlugins(compiler);
  if (compiler.options?.plugins) diagnostics.moduleFederationPluginCount = count;
  const instances = collectModuleFederationPluginInstances(compiler.options?.plugins);
  if (instances.length > 0 && instances.length === count)
    diagnostics.moduleFederationInstances = instances;
  if (compiler.options?.output && "publicPath" in compiler.options.output)
    diagnostics.outputPublicPathKind = classifyOutputPublicPath(compiler.options.output.publicPath);
  if (compiler.options) diagnostics.externals = extractPublicExternals(compiler.options.externals);
  const outputFilename = readOutputFilename(compiler.options?.output?.filename);
  if (outputFilename) diagnostics.outputFilename = outputFilename;
  const uniqueName = compiler.options?.output?.uniqueName;
  if (typeof uniqueName === "string" && uniqueName.length > 0)
    diagnostics.outputUniqueName = uniqueName;
  mergeResolveAliasObservation(diagnostics, observeResolveAlias(compiler.options?.resolve?.alias));
  if (compiler.options && "optimization" in compiler.options)
    diagnostics.splitChunks = extractCompilerSplitChunksFacts(compiler.options.optimization) ?? {};
  return diagnostics;
}

function compilerTargetKind(
  target: string | string[] | false | undefined,
): BuildOutputInput["targetKind"] {
  if (!target) return undefined;
  const value = (Array.isArray(target) ? target.join(",") : target).toLowerCase();
  if (value.includes("worker")) return "worker";
  if (value.includes("node") || value.includes("async-node") || value.includes("electron"))
    return "node";
  if (value.includes("web")) return "web";
  return "unknown";
}

function prefixedEmittedAssets(output: {
  outputRoot?: string;
  emittedAssets: string[];
  buildWrite?: boolean;
}): string[] {
  if (output.buildWrite === false) return [];
  return output.outputRoot
    ? output.emittedAssets.map((asset) => `${output.outputRoot}/${asset}`)
    : output.emittedAssets;
}

function compilerOutputRoot(compiler: CompilerLike): string | undefined {
  const outputPath = compiler.options?.output?.path;
  if (!outputPath) return undefined;
  const root = path.resolve(compiler.context);
  const absolute = path.resolve(root, outputPath);
  const relative = relativePath(root, absolute);
  return relative.startsWith("[external]/") ? undefined : normalizePath(relative);
}

type OutputFileSystemLike = {
  stat: (
    file: string,
    done: (error: unknown, stat?: { size?: unknown; isFile?: () => boolean }) => void,
  ) => void;
  readFile: (file: string, done: (error: unknown, content?: string | Uint8Array) => void) => void;
};

function compilerEmittedFiles(
  compiler: CompilerLike,
  root: string,
  paths: string[],
): EmittedFiles | undefined {
  const files = compiler.outputFileSystem as Partial<OutputFileSystemLike> | null | undefined;
  if (typeof files?.stat !== "function" || typeof files.readFile !== "function") return undefined;
  const { stat, readFile } = files as OutputFileSystemLike;
  return {
    paths,
    size: (file) =>
      new Promise((resolve) => {
        stat.call(files, path.resolve(root, file), (error, result) => {
          const size = error || result?.isFile?.() !== true ? undefined : Number(result.size);
          resolve(Number.isSafeInteger(size) ? size : undefined);
        });
      }),
    read: (file) =>
      new Promise((resolve) => {
        readFile.call(files, path.resolve(root, file), (error, content) => {
          if (error || content === undefined) resolve(undefined);
          else
            resolve(typeof content === "string" ? content : Buffer.from(content).toString("utf8"));
        });
      }),
  };
}

type RsbuildStatsJsonLike = {
  assets?: Array<{ name?: unknown }>;
  children?: unknown[];
  name?: unknown;
  outputPath?: unknown;
  hash?: unknown;
  fullHash?: unknown;
  mode?: unknown;
  target?: unknown;
};

type RsbuildStatsLike = {
  toJson: (...args: never[]) => unknown;
};

function rsbuildTarget(value: unknown): string | undefined {
  if (typeof value === "string") return value;
  if (Array.isArray(value) && value.every((item) => typeof item === "string"))
    return (value as string[]).join(",");
  return undefined;
}

type RsbuildOutputRoot =
  | { state: "missing" }
  | { state: "unsafe" }
  | { state: "safe"; path: string };

async function rsbuildOutputRoot(root: string, value: unknown): Promise<RsbuildOutputRoot> {
  if (typeof value !== "string" || value.length === 0) return { state: "missing" };
  const safe = await safeOutputRoot(root, value);
  return safe === undefined ? { state: "unsafe" } : { state: "safe", path: safe };
}

function rsbuildAssetName(value: string, outputRoot: string | undefined): string {
  const normalized = normalizePath(value);
  if (outputRoot && outputRoot !== "." && normalized.startsWith(`${outputRoot}/`))
    return normalized.slice(outputRoot.length + 1);
  return normalized;
}

/**
 * Convert public Rsbuild/Rspack stats JSON into one build input per stats node.
 * Children stay separate so parent and child compiler assets cannot be joined.
 */
async function collectRsbuildBuildOutputs(
  stats: RsbuildStatsLike,
  root: string,
): Promise<BuildOutputInput[]> {
  const outputs: BuildOutputInput[] = [];
  const visit = async (value: unknown): Promise<void> => {
    if (!value || typeof value !== "object") return;
    const data = value as RsbuildStatsJsonLike;
    const target = rsbuildTarget(data.target);
    const children = Array.isArray(data.children) ? data.children : [];
    const reportedOutputRoot = await rsbuildOutputRoot(root, data.outputPath);
    const resolvedOutputRoot =
      reportedOutputRoot.state === "safe" ? reportedOutputRoot.path : undefined;
    const emittedAssets = (data.assets ?? [])
      .flatMap((asset) =>
        typeof asset.name === "string" ? [rsbuildAssetName(asset.name, resolvedOutputRoot)] : [],
      )
      .sort();
    // A real MultiStats wrapper can carry an aggregate hash while leaving all
    // useful build data on its children. Do not turn that wrapper into a
    // phantom empty build or let it downgrade emitted-asset capability.
    const isMultiStatsWrapper =
      children.length > 0 &&
      emittedAssets.length === 0 &&
      typeof data.name !== "string" &&
      reportedOutputRoot.state !== "safe" &&
      typeof data.mode !== "string" &&
      target === undefined;
    // Missing outputPath is safe to represent at the project root. An unsafe
    // outputPath stays unknown so artifact matching cannot fall back to root.
    const outputRoot = isMultiStatsWrapper
      ? undefined
      : reportedOutputRoot.state === "safe"
        ? reportedOutputRoot.path
        : reportedOutputRoot.state === "missing"
          ? "."
          : undefined;
    const isBuild =
      !isMultiStatsWrapper &&
      (emittedAssets.length > 0 ||
        (typeof data.name === "string" && data.name.length > 0) ||
        outputRoot !== undefined ||
        (typeof data.fullHash === "string" && data.fullHash.length > 0) ||
        (typeof data.hash === "string" && data.hash.length > 0) ||
        (typeof data.mode === "string" && data.mode.length > 0) ||
        target !== undefined);
    if (isBuild) {
      outputs.push({
        adapter: "rsbuild",
        bundler: "rsbuild",
        ...(typeof data.name === "string" && data.name.length > 0
          ? { compilationName: data.name }
          : {}),
        ...(outputRoot ? { outputRoot } : {}),
        ...(typeof data.fullHash === "string" && data.fullHash.length > 0
          ? { hash: data.fullHash }
          : typeof data.hash === "string" && data.hash.length > 0
            ? { hash: data.hash }
            : {}),
        emittedAssets: [...new Set(emittedAssets)],
        emittedAssetsSource: "bundle",
        sourceHook: "onAfterBuild",
        ...(typeof data.mode === "string" && data.mode.length > 0
          ? { effectiveMode: data.mode }
          : {}),
        ...(target !== undefined
          ? {
              target,
              ...(compilerTargetKind(target) ? { targetKind: compilerTargetKind(target) } : {}),
            }
          : {}),
      });
    }
    for (const child of data.children ?? []) await visit(child);
  };

  await visit(stats.toJson({ assets: true } as never));
  return outputs;
}

export function compilerBuildOutput(
  compiler: CompilerLike,
  compilation: CompilationLike,
  adapter: BundlerName,
  modernContext?: ModernContextFacts,
): BuildOutputInput {
  const compilerName =
    typeof compiler.name === "string" && compiler.name.length > 0
      ? compiler.name
      : typeof compiler.options?.name === "string" && compiler.options.name.length > 0
        ? compiler.options.name
        : undefined;
  const outputRoot = compilerOutputRoot(compiler);
  const hash =
    typeof compilation.fullHash === "string"
      ? compilation.fullHash
      : typeof compilation.hash === "string"
        ? compilation.hash
        : undefined;
  const compilerTarget = compiler.options?.target;
  const target =
    typeof compilerTarget === "string"
      ? compilerTarget
      : Array.isArray(compilerTarget)
        ? compilerTarget.join(",")
        : modernContext?.target;
  const effectiveMode = compiler.options?.mode || modernContext?.env;
  return {
    adapter,
    bundler: adapter,
    ...(compilerName ? { compilerName } : {}),
    ...(typeof compilation.name === "string" && compilation.name.length > 0
      ? { compilationName: compilation.name }
      : {}),
    ...(hash ? { hash } : {}),
    ...(outputRoot ? { outputRoot } : {}),
    emittedAssets: Object.keys(compilation.assets).sort(),
    emittedAssetsSource: "bundle",
    sourceHook: "afterEmit",
    ...(effectiveMode ? { effectiveMode } : {}),
    ...(target ? { target } : {}),
    ...(compilerTargetKind(target) ? { targetKind: compilerTargetKind(target) } : {}),
    ...(modernContext ? { modernContext } : {}),
  };
}

/**
 * Post-emit only: analyze emitted assets, print via the shared terminal reporter
 * inside analyzeBuild, then fail the compilation once if policy requires it.
 * Do not push per-finding warnings, that double-prints with the terminal block.
 * Shared by Rspack, Webpack, and the Modern.js adapter (which composes this hook).
 */
export function attachDoctorAfterEmit(
  compiler: CompilerLike,
  configured: DoctorOptions,
  modernContext?: ModernContextFacts,
  extraDiagnostics?: BuildDiagnostics,
): void {
  if (!configured.root) configured.root = compiler.context;
  const terminal: TerminalSession = { watch: true };
  compiler.hooks.afterEmit.tapPromise("ModuleFederationDoctor", async (compilation) => {
    const diagnostics: BuildDiagnostics = {
      ...collectCompilerDiagnostics(compiler),
      ...extraDiagnostics,
    };
    const output = compilerBuildOutput(
      compiler,
      compilation,
      configured.bundler ?? "webpack",
      modernContext,
    );
    const emittedAssets = prefixedEmittedAssets(output);
    const emittedFiles = output.outputRoot
      ? compilerEmittedFiles(compiler, configured.root ?? compiler.context, emittedAssets)
      : undefined;
    if (emittedFiles) diagnostics.emittedFiles = emittedFiles;
    const watching = compiler.watchMode === true;
    const result = await analyzeBuild(
      configured,
      emittedAssets,
      diagnostics,
      [output],
      watching ? terminal : undefined,
    );
    if (result.exitCode === 0) return;
    if (watching) {
      // A rejected hook ends the watcher, so a dev server would die on the first
      // policy failure. Report a compilation error and keep watching instead.
      const message = policyFailureMessage(result);
      const ErrorCtor = compiler.webpack?.WebpackError ?? Error;
      if (message) compilation.errors.push(new ErrorCtor(message));
      return;
    }
    // Incomplete analysis is exit 2, not a policy failure. failAfterCollect throws that distinction.
    if (result.exitCode !== 2) {
      const ErrorCtor = compiler.webpack?.WebpackError ?? Error;
      // Single policy failure diagnostic, findings already printed by writeReports.
      compilation.errors.push(
        new ErrorCtor(`mfdoctor policy failed. See terminal output and .mf/doctor/report.json.`),
      );
    }
    failAfterCollect(result);
  });
}

type ViteResolvedConfigLike = {
  root?: string;
  command?: string;
  mode?: string;
  build?: {
    outDir?: string;
    write?: boolean;
    /** Vite sets this to an object in watch mode and to null otherwise. */
    watch?: unknown;
    ssr?: boolean;
    target?: string;
    cssCodeSplit?: boolean;
    rollupOptions?: {
      output?: { manualChunks?: unknown } | Array<{ manualChunks?: unknown }>;
    };
    rolldownOptions?: {
      output?: { manualChunks?: unknown } | Array<{ manualChunks?: unknown }>;
    };
    // Rolldown / Vite Plus
    codeSplitting?: { groups?: unknown };
  };
  ssr?: { target?: string };
  configFile?: string;
  /** Present when the project opts into Vite's multi-environment app build. */
  builder?: unknown;
  environments?: Record<string, unknown>;
  logger?: { error: (message: string) => void };
  resolve?: { alias?: unknown };
  server?: { origin?: string; port?: number };
  plugins?: unknown[];
};

type ViteChunkingFacts = Pick<
  import("./types.js").ViteBundlerConfigFacts,
  "manualChunks" | "codeSplittingGroups"
>;

function extractViteChunkingFacts(config: ViteResolvedConfigLike): ViteChunkingFacts {
  const facts: ViteChunkingFacts = {};
  const outputs = [
    config.build?.rollupOptions?.output,
    config.build?.rolldownOptions?.output,
  ].flatMap((output) => (Array.isArray(output) ? output : output ? [output] : []));
  if (outputs.some((item) => item.manualChunks !== undefined)) facts.manualChunks = true;
  if (config.build?.codeSplitting?.groups !== undefined) facts.codeSplittingGroups = true;
  return facts;
}

function extractViteConfigFacts(
  config: ViteResolvedConfigLike,
): import("./types.js").ViteBundlerConfigFacts {
  const facts: import("./types.js").ViteBundlerConfigFacts = {};
  Object.assign(facts, extractViteChunkingFacts(config));
  if (typeof config.build?.cssCodeSplit === "boolean")
    facts.cssCodeSplit = config.build.cssCodeSplit;

  const aliases: Record<string, string> = {};
  const observed = observeResolveAlias(config.resolve?.alias);
  if (observed) Object.assign(aliases, observed.aliases);
  if (Object.keys(aliases).length > 0) facts.resolveAliases = aliases;

  // Record origin observation whenever `server` is present on the resolved config.
  if (config.server) {
    const origin = config.server.origin;
    facts.serverOrigin = typeof origin === "string" && origin.length > 0 ? origin : null;
    if (typeof config.server.port === "number" && Number.isFinite(config.server.port))
      facts.serverPort = config.server.port;
  }

  return facts;
}

/** Public `this` context of Vite 6+ build hooks. */
type ViteHookContext = {
  meta?: ViteHookMeta;
  environment?: {
    name?: string;
    config?: { consumer?: string; build?: { outDir?: string } };
  };
};

type ViteEnvironmentOutputs = {
  outputs: BuildOutputInput[];
  pendingCloseFinalization?: number | undefined;
};

/**
 * State of one Vite app build. Vite resolves the config, and with it the plugin
 * instances, once per environment by default, so the client and server outputs
 * of one app only meet here.
 */
type ViteAppBuild = {
  /** Outputs of every environment that has closed, by environment name. */
  closed: Map<string, BuildOutputInput[]>;
  /** Analysis of server outputs that still waits for the client environment. */
  pending?: (() => Promise<void>) | undefined;
  terminal: TerminalSession;
  /** Serializes report writes when environments build in parallel. */
  queue: Promise<void>;
};

const viteAppBuilds = new Map<string, ViteAppBuild>();

function viteAppBuildFor(root: string, configFile: string | undefined): ViteAppBuild {
  const key = `${path.resolve(root)}\0${configFile ?? ""}`;
  let build = viteAppBuilds.get(key);
  if (!build) {
    build = { closed: new Map(), terminal: {}, queue: Promise.resolve() };
    viteAppBuilds.set(key, build);
  }
  return build;
}

/**
 * Nuxt runs its client and server Vite builds one after the other without an app
 * build. Let the server build print only what the client build did not.
 */
function nuxtTerminal(root: string, outputs: BuildOutputInput[]): TerminalSession | undefined {
  const built = (side: string) =>
    outputs.some((output) => output.outputRoot?.endsWith(`.nuxt/dist/${side}`));
  if (!built("client") && !built("server")) return undefined;
  const app = viteAppBuildFor(root, "nuxt");
  if (built("client")) app.terminal = {};
  return app.terminal;
}

type ViteOutputOptionsLike = { dir?: string; file?: string };

function targetKind(config: ViteResolvedConfigLike): BuildOutputInput["targetKind"] {
  const raw =
    config.build?.ssr || config.ssr?.target ? (config.ssr?.target ?? "ssr") : config.build?.target;
  if (!raw) return undefined;
  const value = String(raw).toLowerCase();
  if (value.includes("node") || value.includes("deno") || value.includes("bun")) return "node";
  if (value.includes("worker")) return "worker";
  if (config.build?.ssr) return "ssr";
  return "web";
}

/** List files under a known safe project-relative output root only. */
async function listBoundedOutputAssets(root: string, outputRoot: string): Promise<string[]> {
  const cwd = path.join(root, outputRoot === "." ? "" : outputRoot);
  const files = await fg(["**/*"], {
    cwd,
    onlyFiles: true,
    followSymbolicLinks: false,
  });
  return files.map((file) => file.replaceAll("\\", "/")).sort();
}

async function safeOutputRoot(
  root: string,
  value: string | undefined,
): Promise<string | undefined> {
  if (!value) return undefined;
  const absolute = path.resolve(root, value);
  const relative = path.relative(root, absolute).replaceAll(path.sep, "/");
  if (relative !== "" && relative.startsWith("..")) return undefined;
  const rootReal = await fs.realpath(root).catch(() => undefined);
  if (!rootReal) return undefined;
  const outputReal = await fs.realpath(absolute).catch(() => undefined);
  const outputStat = await fs.lstat(absolute).catch(() => undefined);
  if (outputStat?.isSymbolicLink() && !outputReal) return undefined;
  let existing = absolute;
  let existingReal = outputReal;
  while (!existingReal && existing !== path.dirname(existing)) {
    const stat = await fs.lstat(existing).catch(() => undefined);
    if (stat?.isSymbolicLink()) {
      const linkTarget = await fs.readlink(existing).catch(() => undefined);
      if (linkTarget) {
        const resolvedTarget = path.resolve(path.dirname(existing), linkTarget);
        const targetReal = await fs.realpath(resolvedTarget).catch(() => undefined);
        const checkedTarget = targetReal ?? resolvedTarget;
        if ((path.relative(rootReal, checkedTarget) || ".").startsWith("..")) return undefined;
      }
    }
    existing = path.dirname(existing);
    existingReal = await fs.realpath(existing).catch(() => undefined);
  }
  if (existingReal && (path.relative(rootReal, existingReal) || ".").startsWith(".."))
    return undefined;
  return relative === "" ? "." : relative;
}

function nuxtClientOutputRoot(outputRoot: string | undefined): string | undefined {
  if (!outputRoot) return undefined;
  const normalized = normalizePath(outputRoot);
  const suffix = ".nuxt/dist/server";
  if (normalized !== suffix && !normalized.endsWith(`/${suffix}`)) return undefined;
  return `${normalized.slice(0, -"/server".length)}/client`;
}

function nitroClientOutputRoot(outputRoot: string | undefined): string | undefined {
  if (!outputRoot) return undefined;
  const normalized = normalizePath(outputRoot);
  const outputSuffix = "/.output/server";
  if (normalized === ".output/server") return ".output/public";
  if (normalized.endsWith(outputSuffix))
    return `${normalized.slice(0, -outputSuffix.length)}/.output/public`;

  // Nitro's internal SSR environment writes a temporary Vite build below
  // node_modules before the final .output/server build. The corresponding
  // browser assets still live in the project-level .output/public directory.
  if (/(?:^|\/)node_modules\/\.nitro\/vite\/services\/ssr$/.test(normalized))
    return ".output/public";
  return undefined;
}

function isNitroPublicOutputRoot(outputRoot: string | undefined): boolean {
  if (!outputRoot) return false;
  const normalized = normalizePath(outputRoot);
  return normalized === ".output/public" || normalized.endsWith("/.output/public");
}

async function hasNitroProjectSignal(root: string): Promise<boolean> {
  const raw = await fs.readFile(path.join(root, "package.json"), "utf8").catch(() => undefined);
  if (!raw) return false;
  try {
    const packageJson = JSON.parse(raw) as Record<string, unknown>;
    return ["dependencies", "devDependencies", "peerDependencies", "optionalDependencies"].some(
      (section) => {
        const dependencies = packageJson[section];
        return (
          dependencies !== null &&
          typeof dependencies === "object" &&
          ["nitro", "nitropack", "nuxt"].some((name) => name in (dependencies as object))
        );
      },
    );
  } catch {
    return false;
  }
}

type SiblingOutputRecoveryOptions = {
  findServer: (output: BuildOutputInput) => boolean;
  resolveClientRoot: (outputRoot: string | undefined) => string | undefined;
  cloneServer?: (server: BuildOutputInput) => BuildOutputInput;
};

async function includeSiblingOutput(
  root: string,
  incoming: BuildOutputInput[],
  options: SiblingOutputRecoveryOptions,
): Promise<BuildOutputInput[]> {
  const server = incoming.find(options.findServer);
  const clientRoot = options.resolveClientRoot(server?.outputRoot);
  if (!server || !clientRoot || incoming.some((output) => output.outputRoot === clientRoot))
    return incoming;
  const emittedAssets = await listBoundedOutputAssets(root, clientRoot);
  if (emittedAssets.length === 0) return incoming;
  return [
    ...incoming,
    {
      ...(options.cloneServer?.(server) ?? server),
      outputRoot: clientRoot,
      emittedAssets,
      emittedAssetsSource: "output-root-scan",
      emittedAssetsComplete: true,
      sourceHook: "closeBundle",
      targetKind: "web",
    },
  ];
}

/**
 * Nuxt can run its client and SSR Vite builds in separate processes. In that
 * case an in-memory output registry cannot carry the client manifest/stats to
 * the SSR close hook. The client directory is a bounded, framework-owned
 * sibling of the observed SSR output, so recover its emitted files when they
 * are present rather than treating the SSR output as the complete build.
 */
async function includeNuxtClientOutput(
  root: string,
  incoming: BuildOutputInput[],
): Promise<BuildOutputInput[]> {
  return includeSiblingOutput(root, incoming, {
    findServer: (output) => output.targetKind === "node" && output.buildWrite !== false,
    resolveClientRoot: nuxtClientOutputRoot,
    cloneServer: (server) => {
      const { target: _serverTarget, ...clientBase } = server;
      return clientBase;
    },
  });
}

/**
 * Nitro's Vite integration finalizes the browser build in `.output/public`
 * and the server build in `.output/server`. A server close hook can therefore
 * observe only the latter even though the client remote entry and manifest
 * were emitted successfully. Recover the sibling public output with the same
 * bounded scan used by the Nuxt adapter so SSR builds do not report a false
 * `artifact/remote-entry-missing` finding.
 */
async function includeNitroClientOutput(
  root: string,
  incoming: BuildOutputInput[],
): Promise<BuildOutputInput[]> {
  if (!(await hasNitroProjectSignal(root))) return incoming;
  return includeSiblingOutput(root, incoming, {
    findServer: (output) =>
      output.buildWrite !== false && !!nitroClientOutputRoot(output.outputRoot),
    resolveClientRoot: nitroClientOutputRoot,
    cloneServer: (server) => {
      const { target: _serverTarget, ...clientBase } = server;
      return clientBase;
    },
  });
}

/**
 * The Nitro client environment can write generated DTS files after the Vite
 * bundle object was assembled. For the framework-owned `.output/public` root,
 * use the complete bounded disk listing at close time so those declarations
 * are not mistaken for missing emitted assets.
 */
async function includeNitroGeneratedOutputAssets(
  root: string,
  incoming: BuildOutputInput[],
): Promise<BuildOutputInput[]> {
  if (!(await hasNitroProjectSignal(root))) return incoming;
  return Promise.all(
    incoming.map(async (output) => {
      if (output.buildWrite === false || !isNitroPublicOutputRoot(output.outputRoot)) return output;
      const emittedAssets = await listBoundedOutputAssets(root, output.outputRoot!);
      if (emittedAssets.length === 0) return output;
      return {
        ...output,
        emittedAssets,
        emittedAssetsSource: "output-root-scan" as const,
        emittedAssetsComplete: true,
        sourceHook: "closeBundle",
      };
    }),
  );
}

/**
 * Vite / Rolldown / Vite Plus post-emit path.
 *
 * Prefer exact `writeBundle` bundle keys when present. When Rolldown/Vite Plus
 * finishes disk writes after an empty `writeBundle`, recover with a bounded
 * scan of the known safe output root at `closeBundle` and mark that evidence
 * partial. Never rescan unrelated project `dist`/`build` trees. Analysis runs
 * once after the output set is finalized.
 */
function createViteFamilyHooks(configured: DoctorOptions) {
  let resolvedConfig: ViteResolvedConfigLike | undefined;
  let userChunkingFacts: ViteChunkingFacts | undefined;
  // One shared plugin instance can build several environments at the same time.
  const environmentOutputs = new Map<string, ViteEnvironmentOutputs>();
  const watchTerminal: TerminalSession = { watch: true };
  let vitePublicPathObservation: { observed: boolean; kind?: OutputPublicPathKind } = {
    observed: false,
  };
  let vitePluginDiagnostics: BuildDiagnostics = {};

  const run = async (
    hook: "writeBundle" | "closeBundle",
    context: ViteHookContext | undefined,
    outputOptions?: ViteOutputOptionsLike,
    bundle?: Record<string, unknown>,
  ): Promise<void> => {
    const root = configured.root ?? process.cwd();
    const environment = context?.environment;
    const environmentName = environment?.name ?? "";
    const isAppBuild =
      resolvedConfig?.builder !== undefined && environmentName !== "" && !isWatchBuild();
    const state = environmentOutputs.get(environmentName) ?? { outputs: [] };
    environmentOutputs.set(environmentName, state);
    const detected = configured.viteLifecycle ?? (await detectViteLifecycle(root, context?.meta));
    const lifecycle = withPostEmitHook(detected, hook);
    configured.viteLifecycle = lifecycle;
    const config = resolvedConfig;
    const requestedOutputRoot =
      outputOptions?.dir ??
      (outputOptions?.file ? path.dirname(outputOptions.file) : undefined) ??
      environment?.config?.build?.outDir ??
      config?.build?.outDir;
    const outputRoot = await safeOutputRoot(root, requestedOutputRoot);
    const emittedAssets = bundle ? Object.keys(bundle).sort() : [];
    // An explicitly supplied unsafe root is not an unavailable root. Drop the
    // whole output so its assets cannot become exact evidence through fallback,
    // but let closeBundle still finalize the current cycle.
    if (!(requestedOutputRoot && !outputRoot)) {
      const kind = isAppBuild
        ? environment?.config?.consumer === "server"
          ? "ssr"
          : "web"
        : targetKind(config ?? {});
      const input: BuildOutputInput = {
        adapter: "vite",
        bundler: "vite",
        ...(outputRoot ? { outputRoot } : {}),
        emittedAssets,
        ...(emittedAssets.length > 0 ? { emittedAssetsSource: "bundle" as const } : {}),
        sourceHook: hook,
        ...(config?.mode ? { effectiveMode: config.mode } : {}),
        ...(config?.ssr?.target
          ? { target: config.ssr.target }
          : config?.build?.target
            ? { target: config.build.target }
            : {}),
        ...(kind ? { targetKind: kind } : {}),
        ...(config?.build?.write !== undefined ? { buildWrite: config.build.write } : {}),
        flavor: lifecycle.flavor,
        engine: lifecycle.engine,
      };
      if (hook === "writeBundle" || state.outputs.length === 0) {
        state.outputs.push(input);
        if (hook === "writeBundle" && lifecycle.engine === "rolldown" && emittedAssets.length === 0)
          state.pendingCloseFinalization = state.outputs.length - 1;
      } else if (lifecycle.engine === "rolldown" && state.pendingCloseFinalization !== undefined) {
        const pending = state.outputs[state.pendingCloseFinalization];
        let recovered: string[] = [];
        if (pending?.outputRoot && pending.buildWrite !== false)
          recovered = await listBoundedOutputAssets(root, pending.outputRoot);
        state.outputs = state.outputs.map((item, index) => {
          if (index !== state.pendingCloseFinalization) return item;
          if (recovered.length === 0) return { ...item, sourceHook: hook };
          return {
            ...item,
            sourceHook: hook,
            emittedAssets: recovered,
            emittedAssetsSource: "output-root-scan" as const,
          };
        });
        state.pendingCloseFinalization = undefined;
      }
    }
    if (hook === "writeBundle") return;
    environmentOutputs.delete(environmentName);
    if (!isAppBuild) {
      await analyzeOutputs(
        root,
        state.outputs,
        isWatchBuild() ? watchTerminal : nuxtTerminal(root, state.outputs),
      );
      return;
    }

    const app = viteAppBuildFor(root, config?.configFile);
    // The same environment closing twice means that a new app build has started.
    if (app.closed.has(environmentName)) {
      app.closed.clear();
      app.pending = undefined;
      app.terminal = {};
    }
    app.closed.set(environmentName, state.outputs);
    const analyzeApp = (terminal: TerminalSession) =>
      analyzeOutputs(root, [...app.closed.values()].flat(), terminal);
    // Server outputs alone lack the browser manifest and remote entry. Keep the
    // report files current, but judge the app only once the client has closed.
    const clientMissing =
      environment?.config?.consumer === "server" &&
      config?.environments?.client !== undefined &&
      !app.closed.has("client");
    app.pending = clientMissing ? () => analyzeApp(app.terminal) : undefined;
    const current = app.queue.then(() =>
      analyzeApp(clientMissing ? { silent: true } : app.terminal),
    );
    app.queue = current.catch(() => undefined);
    await current;
  };

  const isWatchBuild = (): boolean => Boolean(resolvedConfig?.build?.watch);

  const analyzeOutputs = async (
    root: string,
    outputs: BuildOutputInput[],
    terminal: TerminalSession | undefined,
  ): Promise<void> => {
    const withNuxtClient = await includeNuxtClientOutput(root, outputs);
    const withNitroClient = await includeNitroClientOutput(root, withNuxtClient);
    const buildOutputs = await includeNitroGeneratedOutputAssets(root, withNitroClient);
    const allAssets = buildOutputs.flatMap((item) => prefixedEmittedAssets(item));
    const result = await analyzeBuild(
      configured,
      allAssets,
      {
        ...publicPathDiagnostics(
          mergePublicPathObservations(
            vitePublicPathObservation,
            observeMfPublicPathKind(doctorOptionMfConfigs(configured)),
          ),
        ),
        ...vitePluginDiagnostics,
      },
      buildOutputs,
      terminal,
    );
    if (terminal?.silent) return;
    if (isWatchBuild()) reportWatchFailure(result, resolvedConfig?.logger?.error);
    else failAfterCollect(result);
  };

  return {
    // The Module Federation Vite plugin adds an internal manualChunks hook in
    // its own config hook. Capture the user-authored config first so that the
    // advisory rule does not report that federation-owned implementation detail.
    config: {
      order: "pre" as const,
      handler(config: ViteResolvedConfigLike) {
        userChunkingFacts = extractViteChunkingFacts(config);
      },
    },
    configResolved(config: ViteResolvedConfigLike) {
      resolvedConfig = config;
      if (!configured.root && config.root) configured.root = config.root;
      vitePluginDiagnostics = applyViteFamilyPluginDiagnostics(config.plugins, configured);
      const federationInstances = collectViteModuleFederationPluginInstances(config.plugins);
      vitePublicPathObservation = mergePublicPathObservations(
        vitePublicPathObservation,
        observeMfPublicPathKind([
          configured.moduleFederation,
          ...federationInstances.map((instance) => instance.config),
        ]),
      );
      const facts = extractViteConfigFacts(config);
      if (userChunkingFacts) {
        if (userChunkingFacts.manualChunks) facts.manualChunks = true;
        else delete facts.manualChunks;
        if (userChunkingFacts.codeSplittingGroups) facts.codeSplittingGroups = true;
        else delete facts.codeSplittingGroups;
      }
      if (Object.keys(facts).length > 0) configured.viteConfigFacts = facts;
    },
    buildStart(this: unknown) {
      environmentOutputs.delete(
        (this as unknown as ViteHookContext | undefined)?.environment?.name ?? "",
      );
    },
    async writeBundle(
      this: unknown,
      outputOptions?: ViteOutputOptionsLike,
      bundle?: Record<string, unknown>,
    ) {
      // Runtime plugin context may expose public Rolldown/Vite meta on `this`.
      // Unplugin's hook `this` type omits the public Vite/Rolldown `meta` bag.
      const context = this as unknown as ViteHookContext | undefined;
      await run("writeBundle", context, outputOptions, bundle);
    },
    async closeBundle(this: unknown) {
      // Unplugin's hook `this` type omits the public Vite/Rolldown `meta` bag.
      await run("closeBundle", this as unknown as ViteHookContext | undefined);
    },
    // Vite 7+ calls this after a custom app build. It only matters when no client
    // environment was built, so that a server-only app still gets a verdict.
    buildApp: {
      order: "post" as const,
      async handler() {
        const root = configured.root ?? process.cwd();
        const app = viteAppBuildFor(root, resolvedConfig?.configFile);
        const pending = app.pending;
        app.pending = undefined;
        await pending?.();
      },
    },
  } as Pick<UnpluginOptions, "writeBundle"> & {
    config: {
      order: "pre";
      handler: (config: ViteResolvedConfigLike) => void;
    };
    configResolved: (config: ViteResolvedConfigLike) => void;
    buildApp: { order: "post"; handler: () => Promise<void> };
    buildStart: NonNullable<UnpluginOptions["buildStart"]>;
    closeBundle: NonNullable<UnpluginOptions["writeBundle"]>;
  };
}

/**
 * Build/CI-only invariant (#32 / #54): adapters may gather facts from public
 * build hooks (`configResolved` / `buildStart`) and analyze only on post-emit
 * surfaces (`writeBundle` / `closeBundle` / `afterEmit` / `onAfterBuild`).
 * Never register `transform` / `load` / `banner` (or similar) hooks that inject
 * mfdoctor into client assets. Findings print once via the shared terminal
 * reporter at the end of analysis, adapters must not re-emit per-finding
 * bundler logs (#46).
 */
function createDoctorPlugin(bundler: BundlerName) {
  return createUnplugin<DoctorOptions | undefined>((options = {}) => {
    const configured: DoctorOptions = {
      ...options,
      bundler,
    };

    return {
      name: "module-federation-doctor",
      enforce: "post",
      ...(bundler === "vite" ? createViteFamilyHooks(configured) : {}),
      ...(bundler === "rspack"
        ? {
            rspack(compiler) {
              attachDoctorAfterEmit(compiler, configured);
            },
          }
        : {}),
      ...(bundler === "webpack"
        ? {
            webpack(compiler) {
              attachDoctorAfterEmit(compiler, configured);
            },
          }
        : {}),
      ...(bundler === "rsbuild"
        ? {
            rsbuild: {
              setup(api) {
                const rsbuildApi = api as RsbuildPluginApiLike;
                if (!configured.root) configured.root = rsbuildApi.context.rootPath;
                let observedExternals: string[] | undefined;
                const observeExternals: RsbuildExternalsObserver = (config) => {
                  observedExternals = extractPublicExternals(config.externals);
                  return config;
                };
                if (typeof rsbuildApi.modifyRspackConfig === "function")
                  rsbuildApi.modifyRspackConfig(observeExternals);
                if (typeof rsbuildApi.modifyWebpackConfig === "function")
                  rsbuildApi.modifyWebpackConfig(observeExternals);
                const aliasDiagnostics: BuildDiagnostics = {};
                const recordRsbuildAliases = (alias: unknown) => {
                  mergeResolveAliasObservation(aliasDiagnostics, observeResolveAlias(alias));
                };
                const rsbuildConfig = callPublicConfig(rsbuildApi.getRsbuildConfig) as
                  | { source?: { alias?: unknown }; resolve?: { alias?: unknown } }
                  | undefined;
                recordRsbuildAliases(rsbuildConfig?.resolve?.alias);
                recordRsbuildAliases(rsbuildConfig?.source?.alias);
                rsbuildApi.onBeforeCreateCompiler?.(({ bundlerConfigs }) => {
                  for (const bundlerConfig of bundlerConfigs ?? [])
                    recordRsbuildAliases(bundlerConfig.resolve?.alias);
                });
                let compilerInstances: ModuleFederationInstanceInput[] = [];
                rsbuildApi.onAfterCreateCompiler?.(({ compiler }) => {
                  compilerInstances = collectRsbuildCompilerInstances(compiler);
                });
                const terminal: TerminalSession = { watch: true };
                rsbuildApi.onAfterBuild(async ({ stats, isWatch }) => {
                  applyRsbuildFederationConfig(rsbuildApi, configured, compilerInstances);
                  const outputs = stats
                    ? await collectRsbuildBuildOutputs(
                        stats,
                        configured.root ?? rsbuildApi.context.rootPath,
                      )
                    : [];
                  const assets = [
                    ...new Set(outputs.flatMap((output) => prefixedEmittedAssets(output))),
                  ];
                  const transformImportLibraries = observeSourceTransformImportFromConfigs(
                    callPublicConfig(rsbuildApi.getNormalizedConfig),
                    callPublicConfig(rsbuildApi.getRsbuildConfig),
                  );
                  const diagnostics: BuildDiagnostics = {
                    ...collectRsbuildPublicPathDiagnostics(rsbuildApi, stats),
                    ...applyViteFamilyPluginDiagnostics(
                      collectRsbuildPluginList(rsbuildApi),
                      configured,
                    ),
                    ...(observedExternals !== undefined ? { externals: observedExternals } : {}),
                    ...aliasDiagnostics,
                    ...(transformImportLibraries !== undefined ? { transformImportLibraries } : {}),
                  };
                  attachRsbuildSplitChunks(diagnostics, rsbuildApi);
                  const result = await analyzeBuild(
                    configured,
                    assets,
                    diagnostics,
                    outputs.length > 0 ? outputs : undefined,
                    isWatch ? terminal : undefined,
                  );
                  if (isWatch) reportWatchFailure(result);
                  else failAfterCollect(result);
                });
              },
            },
          }
        : {}),
    };
  });
}

export const viteDoctor = createDoctorPlugin("vite");
export const rspackDoctor = createDoctorPlugin("rspack");
export const rsbuildDoctor = createDoctorPlugin("rsbuild");
export const webpackDoctor = createDoctorPlugin("webpack");
