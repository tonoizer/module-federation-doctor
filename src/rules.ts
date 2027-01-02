import semver from "semver";
import path from "node:path";
import fs from "node:fs/promises";
import {
  bridgeOptions,
  browserBridgeReactEntries,
  detectedReactMajor,
  detectInvalidBridgeProviderShape,
  hasBridgeReactPlugin,
  hasBridgeServerEntry,
  hasBridgeVueServerEntry,
  hasReactDomPrefixShare,
  hasSharedPackage,
  hasVueBridgeSsrFreshContextHints,
  isBridgeRouterEnabled,
  isNodeOrSsrTarget,
  isReactBridgeProject,
  isVueBridgeProject,
  reactBridgeEntryMajor,
  sharedReactRouterKeys,
  usesVueRouter,
} from "./bridge-detect.js";
import {
  isMfSsrFragmentRemoteEntry,
  shouldSkipBridgeEntryDtsGuidance,
  shouldSkipFragmentRemoteEntryInvalid,
  shouldSkipMf2SharedUnused,
} from "./mf-toolkit-shapes.js";
import { lookupAssetSize } from "./collect.js";
import { buildFederationModel } from "./federation-model.js";
import { ruleGuidance } from "./rule-guidance.js";
import { supportedBundlersFromInventory } from "./rule-inventory.js";
import { collectReactDomServerSignals, isWebClientArtifactTarget } from "./react-dom-server.js";
import {
  consumerRemoteTargetKind,
  hasNodeRuntimePlugin,
  isBrowserOnlyManifestRemoteEntry,
  isSsrNodeEnvApplicable,
  NODE_RUNTIME_PLUGIN,
  nodeLibraryDtsProblems,
  optionSsrMode,
  remoteEntryImpliedTarget,
} from "./ssr-detect.js";
import {
  DEFAULT_ALWAYS_SHARED,
  DEFAULT_DEEP_IMPORT_ALLOWLIST,
  DEFAULT_SHARE_CANDIDATE_PACKAGES,
  DEFAULT_SINGLETON_RISK_PACKAGES,
  isShareKeyUsed,
} from "./shared-policy.js";
import { conflictingSplitChunksCacheGroups, isSplitChunksBundler } from "./split-chunks.js";
import {
  FINDING_DETAILS_SCHEMAS,
  findingDetails,
  type FindingDetailsAttachment,
} from "./finding-details.js";
import {
  cleanSharedRange,
  packageName as npmPackageName,
  publicExposeKeys,
  splitRemoteEntry,
} from "./normalize.js";
import { findShareRewriteOverlaps } from "./share-rewrite.js";
import { duplicateFederationInstanceGroups } from "./federation-instance.js";
import { enhancedRemotesMissingStats } from "./run-status.js";
import type {
  DoctorRule,
  ManifestRemoteEntry,
  NormalizedMFConfig,
  NormalizedRemote,
  NormalizedShared,
  ProjectFacts,
  RuleContext,
  RuleMeta,
  Severity,
} from "./types.js";

export function defineRule(rule: DoctorRule): DoctorRule {
  return rule;
}

async function readCollectedSource(
  context: RuleContext,
  file: string,
): Promise<string | undefined> {
  const cached = context.sourceTexts?.[file];
  if (cached !== undefined) return cached;
  const root = context.root ?? context.facts.project.root;
  try {
    return await fs.readFile(path.join(root, file), "utf8");
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ENOENT" || code === "EISDIR") return undefined;
    throw error;
  }
}

function createRule(
  id: string,
  defaultSeverity: Severity,
  check: (context: RuleContext) => void | Promise<void>,
): DoctorRule {
  const guidance = ruleGuidance[id];
  if (!guidance) throw new Error(`Missing rule guidance for ${id}`);
  return defineRule({
    meta: {
      id,
      defaultSeverity,
      supportedBundlers: supportedBundlersFromInventory(id),
      documentation: `/rules/${id}`,
      ...guidance,
    },
    check,
  });
}

/** Requests `@module-federation/vite` checks as one React family (`reactFamilyCoherence.ts`). */
const REACT_FAMILY_REQUESTS = new Set([
  "react",
  "react/jsx-runtime",
  "react/jsx-dev-runtime",
  "react-dom",
  "react-dom/client",
]);

function viteDefaultVarRemotes(remotes: NormalizedMFConfig["remotes"]) {
  return Object.entries(remotes)
    .filter(([, remote]) => !remote.type || remote.type === "var")
    .map(([name, remote]) => ({
      name,
      type: remote.type ?? "var",
      entry: remote.entry,
    }));
}

const ESM_REMOTE_LOAD_TYPES = new Set(["module", "import", "module-import"]);
/** Public webpack / Enhanced remote `type` values. Unknown strings are ignored. */
const KNOWN_REMOTE_LOAD_TYPES = new Set([
  "var",
  "module",
  "assign",
  "this",
  "window",
  "self",
  "global",
  "commonjs",
  "commonjs2",
  "amd",
  "umd",
  "jsonp",
  "system",
  "promise",
  "import",
  "script",
  "module-import",
]);

function remoteTypeKey(type: unknown): string | undefined {
  if (typeof type !== "string") return undefined;
  const trimmed = type.trim().toLowerCase();
  return trimmed.length > 0 ? trimmed : undefined;
}

function isPromiseRemote(remote: NormalizedRemote): boolean {
  if (remoteTypeKey(remote.type) === "promise") return true;
  if (remote.type) return false;
  return typeof remote.entry === "string" && /^\s*promise\b/i.test(remote.entry);
}

function promiseRemotes(remotes: NormalizedMFConfig["remotes"]) {
  return Object.entries(remotes)
    .filter(([, remote]) => isPromiseRemote(remote))
    .map(([name, remote]) => ({
      name,
      type: remoteTypeKey(remote.type) ?? "promise",
      entry: remote.entry,
    }));
}

function hasBootstrapFile(sourceFiles: string[] | undefined): boolean {
  return (sourceFiles ?? []).some((file) =>
    /(?:^|\/)bootstrap\.[cm]?[jt]sx?$/i.test(file.replaceAll("\\", "/")),
  );
}

function libraryConflictsWithRemoteLoadType(libraryType: string, remoteLoadType: string): boolean {
  const esmRemote = ESM_REMOTE_LOAD_TYPES.has(remoteLoadType);
  return libraryType === "module" ? !esmRemote : esmRemote;
}

function mismatchedLibraryRemotes(
  libraryType: string,
  remotes: NormalizedMFConfig["remotes"],
): Array<{ name: string; type: string; entry: string }> {
  const matches: Array<{ name: string; type: string; entry: string }> = [];
  for (const [name, remote] of Object.entries(remotes)) {
    const type = remoteTypeKey(remote.type);
    if (!type || !KNOWN_REMOTE_LOAD_TYPES.has(type) || type === "promise") continue;
    if (!libraryConflictsWithRemoteLoadType(libraryType, type)) continue;
    matches.push({ name, type, entry: remote.entry });
  }
  return matches;
}

function manifestAssetPath(manifestPath: string, asset: string): string {
  const normalizedAsset = normalizedCollectedAsset(asset);
  const manifestDir = path.posix.dirname(manifestPath);
  if (
    manifestDir === "." ||
    normalizedAsset === manifestDir ||
    normalizedAsset.startsWith(`${manifestDir}/`)
  )
    return normalizedAsset;
  return path.posix.normalize(path.posix.join(manifestDir, normalizedAsset));
}

function buildsForManifest(context: { facts: ProjectFacts }, manifestPath: string) {
  const builds = context.facts.builds ?? [];
  const normalizedManifestPath = normalizedCollectedAsset(manifestPath);
  const linked = builds.filter((build) =>
    build.artifacts.some(
      (artifact) => artifact.path.replaceAll("\\", "/") === normalizedManifestPath,
    ),
  );
  if (linked.length > 0) return linked;
  const rooted = builds.filter((build) => {
    const outputRoot = build.outputRoot
      ?.replaceAll("\\", "/")
      .replace(/^\.\//, "")
      .replace(/\/$/, "");
    return outputRoot && normalizedManifestPath.startsWith(`${outputRoot}/`);
  });
  return rooted.length > 0 ? rooted : builds;
}

function buildScopedAssetPaths(
  context: { facts: ProjectFacts },
  manifestPath: string,
  asset: string,
): string[] {
  // When per-output build records exist, resolve assets against the manifest
  // directory so same-named files in other outputs cannot satisfy the rule.
  if (!context.facts.builds || context.facts.builds.length === 0) return [asset];

  const normalizedAsset = normalizedCollectedAsset(asset);
  const manifestDir = path.posix.dirname(manifestPath);
  const outputRoots = [
    ...new Set(
      buildsForManifest(context, manifestPath)
        .map((build) => build.outputRoot)
        .filter((outputRoot): outputRoot is string => Boolean(outputRoot)),
    ),
  ];
  const candidates = outputRoots.map((outputRoot) =>
    normalizedAsset === outputRoot || normalizedAsset.startsWith(`${outputRoot}/`)
      ? normalizedAsset
      : path.posix.normalize(path.posix.join(outputRoot, normalizedAsset)),
  );
  candidates.push(manifestAssetPath(manifestPath, normalizedAsset));
  // Some adapters serialize the output-directory basename into the manifest
  // remoteEntry name even though the manifest path already contains it.
  const manifestDirectoryName = path.posix.basename(manifestDir);
  const directoryPrefix = `${manifestDirectoryName}/`;
  if (manifestDirectoryName !== "." && normalizedAsset.startsWith(directoryPrefix))
    candidates.push(manifestAssetPath(manifestPath, normalizedAsset.slice(directoryPrefix.length)));
  return [...new Set(candidates)];
}

function lookupScopedAssetSize(
  context: { facts: ProjectFacts },
  manifestPath: string,
  asset: string,
): number | undefined {
  for (const candidate of buildScopedAssetPaths(context, manifestPath, asset)) {
    const bytes = lookupAssetSize(context.facts.artifacts.assetSizes, candidate);
    if (bytes !== undefined) return bytes;
  }
  return undefined;
}

function sumScopedAssetSizes(
  context: { facts: ProjectFacts },
  manifestPath: string,
  assets: readonly string[],
): number | undefined {
  let total = 0;
  let found = 0;
  for (const asset of assets) {
    const bytes = lookupScopedAssetSize(context, manifestPath, asset);
    if (bytes === undefined) continue;
    total += bytes;
    found += 1;
  }
  return found > 0 ? total : undefined;
}

function emittedAssetMatches(
  context: { facts: ProjectFacts },
  manifestPath: string,
  candidate: string,
  asset: string,
): boolean {
  if (context.facts.builds && context.facts.builds.length > 0) {
    const normalizedAsset = normalizedCollectedAsset(asset);
    return buildScopedAssetPaths(context, manifestPath, candidate).some(
      (expected) => normalizedAsset === expected,
    );
  }
  return asset.endsWith(candidate) || asset.endsWith(path.posix.basename(candidate));
}

function normalizedCollectedAsset(asset: string): string {
  return asset.replaceAll("\\", "/").replace(/^\.\//, "");
}

/**
 * SSR entries are often emitted by a separate server/client output. Search every
 * collected emit list, size map, and output root the doctor already knows about.
 * Absence from that union is reportable; missing emit capability stays silent.
 */
function collectedRemoteEntryPresent(
  facts: ProjectFacts,
  entry: ManifestRemoteEntry,
  emittedAssets = facts.artifacts.emittedAssets,
  assetSizes = facts.artifacts.assetSizes,
): boolean {
  const candidate = `${entry.path}${entry.name}`;
  const basename = path.posix.basename(entry.name);
  const names = [...new Set([candidate, entry.name, basename].filter(Boolean))];
  const assets: string[] = [...emittedAssets];
  for (const build of facts.builds ?? []) assets.push(...build.emittedAssets);
  if (assetSizes) assets.push(...Object.keys(assetSizes));
  return assets.some((asset) => {
    const normalized = normalizedCollectedAsset(asset);
    return names.some(
      (name) =>
        normalized === name ||
        normalized.endsWith(`/${name}`) ||
        path.posix.basename(normalized) === path.posix.basename(name),
    );
  });
}

/** @module-federation/vite 1.x advertised ssrRemoteEntry on client-only emits before 1.23.2. */
const VITE_SSR_REMOTE_ENTRY_FIX = "1.23.2";

/** @module-federation/vite accepts `provideExternalRuntime` on exposing containers since this version. */
const VITE_PROVIDE_RUNTIME_WITH_EXPOSES = "1.22.0";

function parseVitePlugin1xVersion(pluginVersion: string | undefined): string | undefined {
  if (!pluginVersion) return undefined;
  const trimmed = pluginVersion.trim();
  const version = semver.valid(trimmed) ?? semver.coerce(trimmed)?.version;
  if (!version || semver.major(version) !== 1) return undefined;
  return version;
}

function vitePluginVersionBelowSsrRemoteEntryFix(pluginVersion: string | undefined): boolean {
  const version = parseVitePlugin1xVersion(pluginVersion);
  return version !== undefined && semver.lt(version, VITE_SSR_REMOTE_ENTRY_FIX);
}

function ssrRemoteEntryMissingSuggestion(pluginVersion: string | undefined): string {
  const upgrade = vitePluginVersionBelowSsrRemoteEntryFix(pluginVersion)
    ? " Upgrade `@module-federation/vite` to >=1.23.2 so client-only builds stop advertising `ssrRemoteEntry` without emitting it."
    : "";
  return `Clean and rebuild; build the SSR environment if this remote has a server entry, then verify filename, output path, and manifest generation use one config.${upgrade}`;
}

const DUAL_ENV_SSR_DEPS = ["nitro", "nitropack", "nuxt", "@nuxt/kit", "@nuxt/schema"] as const;

/**
 * Vite's default `ssr.target` is `node`, so a Nitro *client* close often records
 * `targetKind=node` for `.output/public`. That is not the server environment.
 * Wait until a server output root (or an explicit `targetKind=ssr` build) exists.
 */
function isSsrServerOutputRoot(outputRoot: string | undefined): boolean {
  if (!outputRoot) return false;
  const normalized = outputRoot.replaceAll("\\", "/").replace(/\/$/, "");
  if (normalized === "server" || normalized.endsWith("/server")) return true;
  return /(?:^|\/)node_modules\/\.nitro\/vite\/services\/ssr$/.test(normalized);
}

/**
 * Some Vite SSR integrations intentionally suffix the server container entry
 * (for example `remoteEntry.ssr.js`) while the client build emits the
 * configured `remoteEntry.js`. When a report only contains the server output,
 * the suffixed entry proves that the SSR build ran; it must not be treated as
 * a missing client container.
 */
function hasViteSsrRemoteEntryAlternative(facts: ProjectFacts, expected: string): boolean {
  if (facts.bundler.name !== "vite" || !facts.builds || facts.builds.length === 0) return false;
  if (!facts.builds.every((build) => build.targetKind === "node" || build.targetKind === "ssr"))
    return false;
  const expectedName = path.posix.basename(expected);
  const stem = expectedName.endsWith(".js") ? expectedName.slice(0, -3) : expectedName;
  const alternatives = new Set([
    `${stem}.ssr.js`,
    expectedName.replace("remoteEntry", "remote-entry"),
  ]);
  return facts.artifacts.emittedAssets.some((asset) =>
    [...alternatives].some((candidate) => asset.endsWith(candidate)),
  );
}

function mf(context: RuleContext): NormalizedMFConfig | undefined {
  return context.facts.moduleFederation;
}

function sourceEvidenceIncomplete(facts: ProjectFacts): boolean {
  const analysis = facts.analysis;
  return (
    facts.imports.sourceScope === "partial" ||
    (facts.imports.sourceReadFailures?.length ?? 0) > 0 ||
    (analysis?.exceeded.length ?? 0) > 0 ||
    (analysis !== undefined && analysis.status !== "complete")
  );
}

/**
 * Exclusive floor from the Module Federation config-check skill:
 * `experiments.asyncStartup` requires Rspack greater than 1.7.4.
 * Rspack added the experiment in 1.7.4 (#11899); MF guidance treats that
 * release as insufficient.
 */
const RSPACK_ASYNC_STARTUP_MIN_EXCLUSIVE = "1.7.4";

function parseRspackVersion(version: string | undefined): string | undefined {
  if (!version) return undefined;
  const trimmed = version.trim();
  if (!trimmed) return undefined;
  return semver.valid(trimmed) ?? semver.coerce(trimmed)?.version ?? undefined;
}

function rspackHonorsAsyncStartup(version: string): boolean {
  return semver.gt(version, RSPACK_ASYNC_STARTUP_MIN_EXCLUSIVE);
}

function manifestExplicitlyDisabled(context: RuleContext): boolean {
  const config = mf(context);
  if (!config || config.manifest?.enabled !== false) return false;
  // A normalized disabled manifest is the complete evidence available to the
  // rule. Vite defaults this capability off, so keep it as one actionable
  // manifest warning instead of duplicating it as partial analysis.
  return true;
}

/** Vite/Rsbuild adapter emit without a public publicPath surface. */
function viteOrRsbuildPublicPathUnobserved(facts: ProjectFacts): boolean {
  if (facts.bundler.outputPublicPathKind !== undefined) return false;
  if (facts.bundler.name !== "vite" && facts.bundler.name !== "rsbuild") return false;
  return (facts.builds?.length ?? 0) > 0;
}

function hasFederatedSurface(config: NormalizedMFConfig): boolean {
  return Object.keys(config.exposes).length > 0 || Object.keys(config.remotes).length > 0;
}

/** Webpack-only MF keys commonly pasted onto `@module-federation/vite`. */
type CopiedWebpackOptionHit = {
  key: string;
  /** Vite replacement, or `null` when the option is not applicable on Vite. */
  viteEquivalent: string | null;
};

/**
 * Detect webpack ModuleFederationPlugin-shaped options that Vite ignores or
 * remaps. Normalized `experiments.disable*` / `experiments.target` come from
 * webpack's `experiments.optimization.*`; Vite uses the same names at the
 * top level of the federation options instead.
 */
function copiedWebpackOptionsOnVite(config: NormalizedMFConfig): CopiedWebpackOptionHit[] {
  const hits: CopiedWebpackOptionHit[] = [];
  if (config.remoteType !== undefined)
    hits.push({ key: "remoteType", viteEquivalent: "remotes.<name>.type" });
  if (config.virtualRuntimeEntry !== undefined)
    hits.push({ key: "virtualRuntimeEntry", viteEquivalent: null });
  if (config.runtime !== undefined) hits.push({ key: "runtime", viteEquivalent: null });
  if (config.async !== undefined) hits.push({ key: "async", viteEquivalent: null });
  // Normalize defaults `asyncStartup` to false when omitted; only an explicit
  // true is a copied webpack experiment on Vite (Vite's experiments type omits it).
  if (config.experiments?.asyncStartup === true)
    hits.push({ key: "experiments.asyncStartup", viteEquivalent: null });
  if (config.experiments?.disableRemote !== undefined)
    hits.push({
      key: "experiments.optimization.disableRemote",
      viteEquivalent: "disableRemote",
    });
  if (config.experiments?.disableShared !== undefined)
    hits.push({
      key: "experiments.optimization.disableShared",
      viteEquivalent: "disableShared",
    });
  if (config.experiments?.disableSnapshot !== undefined)
    hits.push({
      key: "experiments.optimization.disableSnapshot",
      viteEquivalent: "disableSnapshot",
    });
  if (config.experiments?.target !== undefined)
    hits.push({ key: "experiments.optimization.target", viteEquivalent: "target" });
  return hits;
}

/** Enhanced / webpack-family bundlers that ignore `@module-federation/vite` option keys. */
function isWebpackFamilyBundler(
  name: ProjectFacts["bundler"]["name"],
): name is "webpack" | "rspack" | "rsbuild" | "modern" {
  return name === "webpack" || name === "rspack" || name === "rsbuild" || name === "modern";
}

/**
 * Vite-only federation keys commonly pasted onto Enhanced / webpack-family
 * configs. Normalized `bundleAllCSS` defaults to false when omitted, so only an
 * explicit true is treated as a copied Vite option.
 */
function copiedViteOptionsOnWebpack(config: NormalizedMFConfig): string[] {
  const vite = config.vite;
  if (!vite) return [];
  const keys: string[] = [];
  if (vite.virtualModuleDir) keys.push("virtualModuleDir");
  if (vite.hostInitInjectLocation) keys.push("hostInitInjectLocation");
  if (vite.bundleAllCSS) keys.push("bundleAllCSS");
  if (vite.remoteHmr !== undefined) keys.push("remoteHmr");
  if (vite.varFilename) keys.push("varFilename");
  return keys;
}

function report(
  context: RuleContext,
  message: string,
  evidence: Record<string, unknown>,
  suggestion?: string,
  typed?: FindingDetailsAttachment,
): void {
  context.report({
    message,
    evidence,
    ...(suggestion ? { suggestion } : {}),
    ...(typed
      ? { detailsSchema: typed.detailsSchema, details: typed.details as Record<string, unknown> }
      : {}),
  });
}

function optionBoolean(options: Record<string, unknown>, key: string): boolean | undefined {
  return typeof options[key] === "boolean" ? options[key] : undefined;
}

function optionString(options: Record<string, unknown>, key: string): string | undefined {
  return typeof options[key] === "string" && options[key].trim().length > 0
    ? options[key].trim()
    : undefined;
}

function optionBytes(options: Record<string, unknown>, key: string, fallback: number): number {
  const value = options[key];
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : fallback;
}

function optionStringList(options: Record<string, unknown>, key: string): string[] {
  const value = options[key];
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === "string");
}

function scopeList(value: string | string[] | undefined): string[] {
  return value === undefined ? ["default"] : Array.isArray(value) ? value : [value];
}

function singletonRiskSet(context: RuleContext): Set<string> {
  return new Set([
    ...(context.sharedPolicy?.singletonRisks ?? DEFAULT_SINGLETON_RISK_PACKAGES),
    ...optionStringList(context.options, "additionalPackages"),
  ]);
}

function shareCandidateSet(context: RuleContext): Set<string> {
  return new Set([
    ...(context.sharedPolicy?.shareCandidates ?? DEFAULT_SHARE_CANDIDATE_PACKAGES),
    ...optionStringList(context.options, "additionalPackages"),
  ]);
}

function reactHostMissingShared(
  context: RuleContext,
  imported = new Set([
    ...(context.facts.imports.packages ?? []),
    ...(context.facts.imports.dynamicPackages ?? []),
  ]),
): string[] {
  const config = mf(context);
  if (!config || Object.keys(config.remotes).length === 0) return [];
  const reactPackages = ["react", "react-dom"];
  return reactPackages.filter(
    (name) => imported.has(name) && !hasSharedPackage(config.shared, name),
  );
}

function alwaysSharedSet(context: RuleContext): Set<string> {
  return new Set([
    ...(context.sharedPolicy?.alwaysShared ?? DEFAULT_ALWAYS_SHARED),
    ...optionStringList(context.options, "alwaysShared"),
  ]);
}

function deepImportAllowlist(context: RuleContext): Set<string> {
  return new Set([
    ...(context.sharedPolicy?.deepImportAllowlist ?? DEFAULT_DEEP_IMPORT_ALLOWLIST),
    ...optionStringList(context.options, "allowlist"),
  ]);
}

/** Bundler entry basenames for RUNTIME-005 async-boundary checks.
 * PascalCase `App.tsx` components are excluded, only lowercase `app.*` counts as an entry.
 */
const APP_ENTRY_BASENAME = /(?:^|\/)(?:index|main|entry|client)(?:\.[^./]+)*\.[cm]?[jt]sx?$/i;
const LOWERCASE_APP_ENTRY = /(?:^|\/)app(?:\.[^./]+)*\.[cm]?[jt]sx?$/;

function isLikelyAppEntryFile(file: string): boolean {
  const normalized = file.replaceAll("\\", "/");
  if (/(?:^|\/)bootstrap\.[cm]?[jt]sx?$/i.test(normalized)) return false;
  return APP_ENTRY_BASENAME.test(normalized) || LOWERCASE_APP_ENTRY.test(normalized);
}

function stripSourceComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
}

function syncSharedPackagesInSource(
  source: string,
  nonEagerShared: Map<string, NormalizedShared>,
): string[] {
  // Remove comments and dynamic `import()` so remaining matches are sync declarations/requires.
  const cleaned = stripSourceComments(source).replace(/\bimport\s*\(\s*[^)]*\)/g, "/*dynamic*/");
  const found = new Set<string>();
  const staticSpecifier =
    /(?:(?:import|export)\s+(?:type\s+)?(?:[^'"\n;]+?\s+from\s+)?|require\s*\(\s*)['"]([^'"]+)['"]/g;
  for (const match of cleaned.matchAll(staticSpecifier)) {
    const specifier = match[1];
    if (!specifier || specifier.startsWith(".") || specifier.startsWith("/")) continue;
    const pkg = npmPackageName(specifier);
    for (const [key, shared] of nonEagerShared) {
      const sharedPkg = shared.package || key.replace(/\/$/, "");
      if (
        pkg === sharedPkg ||
        pkg === key ||
        (key.endsWith("/") && (pkg === key.slice(0, -1) || specifier.startsWith(key)))
      ) {
        found.add(key);
      }
    }
  }
  return [...found].sort();
}

function isLoopbackRemoteUrl(url: string): boolean {
  const candidate = url.startsWith("//") ? `http:${url}` : url;
  try {
    const parsed = new URL(candidate);
    return (
      (parsed.protocol === "http:" || parsed.protocol === "https:") &&
      /^(?:localhost|127\.0\.0\.1|\[::1\])$/i.test(parsed.hostname)
    );
  } catch {
    return false;
  }
}

type DemoRemoteClassification = "known-local" | "external" | "unknown";

function classifyDemoRemote(entry: string): DemoRemoteClassification {
  const url = splitRemoteEntry(entry).url.trim();
  if (!url) return "unknown";
  if (url.startsWith("//")) return isLoopbackRemoteUrl(url) ? "known-local" : "external";
  if (/^[a-z][a-z\d+.-]*:\/\//i.test(url)) {
    try {
      const parsed = new URL(url);
      return isLoopbackRemoteUrl(url) ? "known-local" : parsed.hostname ? "external" : "unknown";
    } catch {
      return "unknown";
    }
  }
  if (/^[a-z][a-z\d+.-]*:/i.test(url)) return "unknown";
  return "known-local";
}

function isDemoLocalRemote(context: RuleContext, entry: string): boolean {
  if (!context.options.localDemoOnly || context.facts.bundler.mode !== "development") return false;
  return classifyDemoRemote(entry) === "known-local";
}

function isLocalDemo(context: RuleContext): boolean {
  return context.options.localDemoOnly === true && context.facts.bundler.mode === "development";
}

/** True when mfdoctor analysis mode or a single unscoped project build reports development. */
function isDevelopmentBuild(context: RuleContext): boolean {
  if (context.facts.bundler.mode === "development") return true;
  const builds = context.facts.builds;
  const unscopedCount = context.options.unscopedProjectBuildCount;
  const buildCount = typeof unscopedCount === "number" ? unscopedCount : (builds?.length ?? 0);
  return buildCount === 1 && builds?.[0]?.effectiveMode === "development";
}

/** Runtime default is version-first. Used by single-project rules, not host compare. */
function isVersionFirstShareStrategy(
  config: NormalizedMFConfig | undefined,
): config is NormalizedMFConfig {
  return config !== undefined && (config.shareStrategy ?? "version-first") === "version-first";
}

/** Detect retry / errorLoadRemote recovery plugins from configured paths. */
function hasRemoteRecoveryPlugin(plugins: string[] | undefined): boolean {
  if (!plugins?.length) return false;
  return plugins.some((plugin) =>
    /(?:^|[/\\@])(?:retry-plugin|error-?load-?remote|shared?-strategy(?:-plugin)?)(?:[/\\@]|$)|errorLoadRemote/i.test(
      plugin,
    ),
  );
}

const OBSERVABILITY_PACKAGE = "@module-federation/observability-plugin";
const OBSERVABILITY_SUPPORT_FLOOR = "2.5.0";
const OBSERVABILITY_SUPPORT_RANGE = `>=${OBSERVABILITY_SUPPORT_FLOOR}`;
const OBSERVABILITY_PACKAGE_PATH = `/node_modules/${OBSERVABILITY_PACKAGE}/`;
const RSBUILD_PLUGIN_PACKAGE = "@module-federation/rsbuild-plugin";
const ENHANCED_MF_PACKAGE = "@module-federation/enhanced";
const NUXT_MF_PACKAGE = "@module-federation/nuxt";
const RSPACK_LEGACY_MF_PACKAGE = "@module-federation/rspack";
/** MF 2.0 generation / enhanced options that Rsbuild `moduleFederation.options` (1.5) ignores. */
const MF2_ONLY_ON_RSBUILD_15 = [
  "dts",
  "manifest",
  "getPublicPath",
  "shareStrategy",
  "virtualRuntimeEntry",
  "experiments",
  "bridge",
  "async",
  "dev",
  "implementation",
  "injectTreeShakingUsedExports",
  "treeShakingDir",
  "treeShakingSharedPlugins",
  "treeShakingSharedExcludePlugins",
] as const;
/** Rsbuild 1.5 nested bag / plugin second-arg keys wrongly placed on the v2 options object. */
const RSBUILD_V2_MISPLACED_KEYS: Record<string, string> = {
  options:
    "Flatten into `pluginModuleFederation({ name, ... })` (Rsbuild 1.5 used `moduleFederation.options`)",
  ssr: 'Pass `{ target: "dual" }` or `{ target: "node" }` as the second argument; `ssr` was removed',
  ssrDir: "Pass `{ ssrDir }` as the second argument to `pluginModuleFederation`",
  environment: "Pass `{ environment }` as the second argument to `pluginModuleFederation`",
};

function declaredRsbuildMfKeys(facts: ProjectFacts): Set<string> {
  const keys = new Set<string>();
  const canonical = facts.canonicalConfig;
  if (!canonical) return keys;
  for (const field of canonical.declared.fields) keys.add(field.key);
  if (canonical.declared.collections.exposes.length > 0) keys.add("exposes");
  if (canonical.declared.collections.remotes.length > 0) keys.add("remotes");
  if (canonical.declared.collections.shared.length > 0) keys.add("shared");
  return keys;
}

const MF2_VERSION_PACKAGES = new Set([
  "@module-federation/enhanced",
  "@module-federation/manifest",
  "@module-federation/modern-js",
  "@module-federation/modern-js-v3",
  "@module-federation/observability-plugin",
  "@module-federation/rsbuild-plugin",
  "@module-federation/rspack",
  "@module-federation/runtime",
  "@module-federation/runtime-tools",
  "@module-federation/vite",
  "@module-federation/webpack-bundler-runtime",
]);

function normalizeDependencyRange(version: string): string {
  return version.trim().replace(/^workspace:/, "");
}

function hasStableSupportedVersion(range: string): boolean {
  const parsed = new semver.Range(range);
  const candidates = new Set<string>([OBSERVABILITY_SUPPORT_FLOOR]);

  for (const comparators of parsed.set) {
    const minimum = semver.minVersion(comparators.map((comparator) => comparator.value).join(" "));
    if (!minimum) continue;
    candidates.add(`${minimum.major}.${minimum.minor}.${minimum.patch}`);
  }

  return [...candidates].some(
    (candidate) =>
      semver.prerelease(candidate) === null &&
      semver.satisfies(candidate, range) &&
      semver.satisfies(candidate, OBSERVABILITY_SUPPORT_RANGE),
  );
}

function isSupportedMfVersion(version: string): boolean {
  try {
    const normalized = normalizeDependencyRange(version);
    if (!normalized || normalized === "*" || normalized.toLowerCase() === "latest") return false;
    const exact = semver.valid(normalized);
    if (exact) return semver.satisfies(exact, OBSERVABILITY_SUPPORT_RANGE);
    const range = semver.validRange(normalized);
    return (
      range !== null &&
      range !== "*" &&
      semver.intersects(range, OBSERVABILITY_SUPPORT_RANGE) &&
      hasStableSupportedVersion(range)
    );
  } catch {
    return false;
  }
}

function supportedMfVersions(
  declared: Record<string, string>,
  installed: Record<string, string>,
): string[] {
  const versions = new Set<string>();
  const packageNames = new Set(
    [...Object.keys(declared), ...Object.keys(installed)].filter((name) =>
      MF2_VERSION_PACKAGES.has(name),
    ),
  );
  for (const name of packageNames) {
    const installedVersion = installed[name];
    const installedExact =
      typeof installedVersion === "string" &&
      semver.valid(normalizeDependencyRange(installedVersion));
    // An exact installed version is stronger evidence than a permissive
    // declared range; do not recommend a feature the resolved package cannot
    // support merely because package.json allows a newer version.
    if (installedExact) {
      if (isSupportedMfVersion(installedVersion!))
        versions.add(`${name}@${normalizeDependencyRange(installedVersion!)}`);
      continue;
    }
    const declaredVersion = declared[name];
    if (typeof declaredVersion === "string" && isSupportedMfVersion(declaredVersion))
      versions.add(`${name}@${normalizeDependencyRange(declaredVersion)}`);
  }
  return [...versions].sort();
}

function observabilityPackagePath(
  value: string,
): { normalized: string; suffix: string } | undefined {
  const normalized = value.replaceAll("\\", "/");
  const marker = normalized.indexOf(OBSERVABILITY_PACKAGE);
  if (marker < 0 || (marker > 0 && !normalized.slice(0, marker).endsWith("/"))) return undefined;
  const suffix = normalized.slice(marker + OBSERVABILITY_PACKAGE.length);
  if (suffix !== "" && !suffix.startsWith("/")) return undefined;
  return { normalized, suffix };
}

function isObservabilitySourceSpecifier(value: string): boolean {
  const match = observabilityPackagePath(value);
  return match !== undefined && (match.suffix === "" || match.suffix === "/node");
}

function isObservabilityRuntimePlugin(value: string): boolean {
  const match = observabilityPackagePath(value);
  if (!match) return false;
  if (match.suffix === "" || match.suffix === "/node") return true;
  const packageMarker = match.normalized.indexOf(OBSERVABILITY_PACKAGE_PATH);
  if (packageMarker < 0) return false;
  const resolvedEntry = match.normalized
    .slice(packageMarker + OBSERVABILITY_PACKAGE_PATH.length)
    .replace(/^\/+/, "");
  return /^(?:dist\/)?(?:index|node)(?:\.[cm]?js)?$/.test(resolvedEntry);
}

function hasObservabilityRuntimeRegistration(
  runtimePlugins: string[] | undefined,
  specifiers: string[],
  deepImports: string[],
): boolean {
  return (
    (runtimePlugins ?? []).some(isObservabilityRuntimePlugin) ||
    specifiers.some(isObservabilitySourceSpecifier) ||
    deepImports.some(isObservabilitySourceSpecifier)
  );
}

function hasDeclaredObservabilityPackage(
  declared: Record<string, string>,
  installed: Record<string, string>,
): boolean {
  return Boolean(declared[OBSERVABILITY_PACKAGE] || installed[OBSERVABILITY_PACKAGE]);
}

function sharedKeysForPackage(
  shared: Record<string, NormalizedMFConfig["shared"][string]>,
  packageName: string,
): Set<string> {
  const keys = new Set<string>();
  for (const [key, entry] of Object.entries(shared)) {
    const names = [key, entry.package, entry.shareKey].filter(
      (name): name is string => typeof name === "string",
    );
    if (names.some((name) => name === packageName || name.startsWith(`${packageName}/`))) {
      keys.add(key);
      keys.add(entry.package);
      if (entry.shareKey) keys.add(entry.shareKey);
    }
  }
  return keys;
}

function reactPrefixAnalysis(
  config: NormalizedMFConfig,
  packageName: "react" | "react-dom",
  deepImports: string[],
): { sharedKeys: Set<string>; observed: string[]; uncovered: string[] } | undefined {
  const sharedKeys = sharedKeysForPackage(config.shared, packageName);
  if (!sharedKeys.has(packageName)) return undefined;
  const observed = [
    ...new Set(deepImports.filter((specifier) => specifier.startsWith(`${packageName}/`))),
  ].sort();
  const uncovered = observed.filter(
    (specifier) => !sharedKeys.has(`${packageName}/`) && !sharedKeys.has(specifier),
  );
  return observed.length > 0 ? { sharedKeys, observed, uncovered } : undefined;
}

function bridgeOwnsReactDomPrefixContract(context: RuleContext): boolean {
  if (!isReactBridgeProject(context.facts)) return false;
  const entry = reactBridgeEntryMajor(context.facts);
  return entry === 18 || entry === 19;
}

/**
 * Trailing-slash prefix keys (`react/`) and exact package subpaths
 * (`react/jsx-runtime`, `@scope/pkg/sub`) are the Vite shared keys that
 * inherit provider `version` from the parent package via normalizeSharedKey /
 * searchPackageVersion. Bare package names are not in scope for this rule.
 */
function isViteSharedSubpathOrPrefixKey(key: string): boolean {
  if (key.endsWith("/")) return key.length > 1;
  return npmPackageName(key) !== key;
}

function parentPackageForViteSharedKey(key: string): string {
  const trimmed = key.endsWith("/") ? key.slice(0, -1) : key;
  return npmPackageName(trimmed);
}

/** Mirror Vite `inferVersionFromRequiredVersion`, concrete semver only. */
function canInferSharedVersionFromRequiredVersion(
  requiredVersion: NormalizedShared["requiredVersion"],
): boolean {
  return (
    typeof requiredVersion === "string" &&
    /\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?/.test(requiredVersion)
  );
}

function viteSharedSubpathVersionResolvable(
  entry: NormalizedShared,
  parentInstalled: string | undefined,
): boolean {
  if (typeof entry.version === "string") return true;
  if (canInferSharedVersionFromRequiredVersion(entry.requiredVersion)) return true;
  return typeof parentInstalled === "string" && parentInstalled.length > 0;
}

const SSR_FRAMEWORK_DEPS = ["nuxt", "nitropack", "@nuxt/kit", "@nuxt/schema"] as const;

function detectNitroSignal(facts: ProjectFacts): boolean {
  const declared = facts.dependencies.declared;
  return SSR_FRAMEWORK_DEPS.some((name) => name in declared);
}

function detectViteSsrSignal(facts: ProjectFacts): { detected: boolean; signals: string[] } {
  const signals: string[] = [];
  // Prefer MF-declared SSR targets and framework deps. Do not treat
  // `builds.targetKind=node` alone as SSR, Vite's default `ssr.target` is
  // `node`, so client builds often record that kind without being SSR apps.
  if (facts.moduleFederation?.vite?.target === "node") signals.push("vite.target=node");
  if (facts.moduleFederation?.experiments?.target === "node")
    signals.push("experiments.target=node");
  for (const build of facts.builds ?? []) {
    if (build.targetKind === "ssr") signals.push("builds.targetKind=ssr");
  }
  if (detectNitroSignal(facts)) signals.push("deps:nitropack|nuxt");
  return { detected: signals.length > 0, signals: [...new Set(signals)].sort() };
}

function dtsOptions(config: NormalizedMFConfig | undefined): Record<string, unknown> {
  return config?.dts?.options ?? {};
}

function generateTypesOptions(config: NormalizedMFConfig | undefined): Record<string, unknown> {
  const options = dtsOptions(config);
  const generateTypes = options.generateTypes;
  if (generateTypes && typeof generateTypes === "object")
    return generateTypes as Record<string, unknown>;
  return options;
}

/** Webpack/Rspack/Vite filename templates that change the remoteEntry URL on rebuild. */
const HASHED_FILENAME_PATTERN = /\[[^\]]*hash[^\]]*\]|contenthash|fullhash/i;

function isHashedFilenamePattern(filename: string): boolean {
  return HASHED_FILENAME_PATTERN.test(filename);
}

function hashedFilenameAllowed(options: RuleContext["options"]): boolean {
  return options["hashedFilenameMode"] === "allow";
}

function consumeTypesOptions(
  config: NormalizedMFConfig | undefined,
): Record<string, unknown> | false {
  if (!config || config.dts?.enabled === false) return false;
  const options = dtsOptions(config);
  if (options.consumeTypes === false) return false;
  if (options.consumeTypes && typeof options.consumeTypes === "object")
    return options.consumeTypes as Record<string, unknown>;
  return options;
}

const JS_REMOTE_ENTRY_RE = /\.[cm]?js(?:[?#]|$)/i;
const MANIFEST_REMOTE_ENTRY_RE = /\.json(?:[?#]|$)/i;

function isDirectJsRemoteEntry(entry: string): boolean {
  const trimmed = entry.trim();
  if (!trimmed || MANIFEST_REMOTE_ENTRY_RE.test(trimmed)) return false;
  return JS_REMOTE_ENTRY_RE.test(trimmed);
}

function remoteTypeUrlCoverage(remoteTypeUrls: unknown): "all" | "none" | Set<string> {
  if (remoteTypeUrls === undefined) return "none";
  if (typeof remoteTypeUrls === "function" || remoteTypeUrls === true) return "all";
  if (
    typeof remoteTypeUrls !== "object" ||
    remoteTypeUrls === null ||
    Array.isArray(remoteTypeUrls)
  )
    return "none";
  const keys = new Set<string>();
  for (const [name, value] of Object.entries(remoteTypeUrls as Record<string, unknown>)) {
    keys.add(name);
    if (value && typeof value === "object" && !Array.isArray(value)) {
      const alias = (value as Record<string, unknown>).alias;
      if (typeof alias === "string" && alias.trim()) keys.add(alias.trim());
    }
  }
  return keys.size === 0 ? "none" : keys;
}

function remoteHasTypeUrls(
  alias: string,
  remoteName: string,
  coverage: "all" | "none" | Set<string>,
): boolean {
  if (coverage === "all") return true;
  if (coverage === "none") return false;
  return coverage.has(alias) || coverage.has(remoteName);
}

const DEFAULT_REMOTE_ENTRY_MAX_BYTES = 524_288;
const DEFAULT_SHARED_MAX_BYTES = 524_288;
const DEFAULT_EXPOSE_MAX_BYTES = 358_400;

function mergeOverlappingAssetGroups(
  groups: Array<{ packages: string[]; assets: string[]; scopedAssets: string[] }>,
  item: { package: string; assets: string[]; scopedAssets: string[] },
): void {
  const overlapping = groups.filter((group) =>
    item.scopedAssets.some((asset) => group.scopedAssets.includes(asset)),
  );
  if (overlapping.length === 0) {
    groups.push({
      packages: [item.package],
      assets: [...item.assets],
      scopedAssets: [...item.scopedAssets],
    });
    return;
  }
  const merged = {
    packages: [
      ...new Set([item.package, ...overlapping.flatMap((group) => group.packages)]),
    ].sort(),
    assets: [...new Set([item.assets, ...overlapping.map((group) => group.assets)].flat())].sort(),
    scopedAssets: [
      ...new Set([item.scopedAssets, ...overlapping.map((group) => group.scopedAssets)].flat()),
    ].sort(),
  };
  for (const group of overlapping) groups.splice(groups.indexOf(group), 1);
  groups.push(merged);
}

function looksLikeUrlPackagePath(value: string): boolean {
  return /^[a-z][a-z\d+.-]*:/i.test(value) && !path.win32.isAbsolute(value);
}

/** Stat a declared shared.packagePath. URL-like and unreadable paths stay unknown. */
async function sharedPackagePathExistence(
  root: string,
  packagePath: string,
): Promise<"yes" | "no" | "unknown"> {
  if (looksLikeUrlPackagePath(packagePath)) return "unknown";
  const resolved = path.isAbsolute(packagePath) ? packagePath : path.resolve(root, packagePath);
  try {
    await fs.stat(resolved);
    return "yes";
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ENOENT" || code === "ENOTDIR") return "no";
    return "unknown";
  }
}

export const builtInRules: DoctorRule[] = [
  createRule("config/name-required", "error", (context) => {
    if (mf(context) && !mf(context)?.name?.trim())
      report(context, "Module Federation config needs a non-empty name.", {}, "Set `name`.");
  }),
  createRule("config/expose-key-invalid", "error", (context) => {
    for (const key of publicExposeKeys(mf(context)))
      if ((!key.startsWith("./") || key === "./") && key !== ".")
        report(context, `Expose key "${key}" must start with "./".`, { key });
  }),
  createRule("config/expose-path-missing", "error", (context) => {
    if (sourceEvidenceIncomplete(context.facts)) return;
    const emittedExposeKeys = new Set(
      (context.facts.artifacts.manifest?.valid
        ? (context.facts.artifacts.manifest.exposes ?? [])
        : []
      ).map((expose) => expose.key),
    );
    for (const [key, target] of Object.entries(mf(context)?.exposes ?? {})) {
      // Some framework collectors only include files that contain imports. A
      // build manifest is stronger evidence that an extensionless expose path
      // resolved successfully (for example, a Vue `.vue` file).
      if (emittedExposeKeys.has(key)) continue;
      const normalized = target.replaceAll("\\", "/").replace(/^\.\/+/, "");
      const sourceFiles = context.facts.imports.sourceFiles;
      const exists = sourceFiles.some(
        (file) =>
          file === normalized ||
          file.startsWith(`${normalized}.`) ||
          file.startsWith(`${normalized}/index.`),
      );
      if (!exists)
        report(
          context,
          `Exposed module "${key}" points to a missing file.`,
          { key, target },
          "Fix the path or create the file.",
        );
    }
  }),
  createRule("config/remote-entry-invalid", "error", (context) => {
    for (const [name, remote] of Object.entries(mf(context)?.remotes ?? {})) {
      // mf-ssr fragment URL/path remotes are intentional toolkit shapes, not broken entries.
      if (shouldSkipFragmentRemoteEntryInvalid(context, remote.entry)) continue;
      // `promise new Promise(...)` is executable code, not an address.
      if (isPromiseRemote(remote)) continue;
      if (
        !remote.version &&
        (!remote.entry ||
          (!remote.entry.includes("@") &&
            !/^https?:\/\//.test(remote.entry) &&
            !/^\/\/[^/\s]/.test(remote.entry)))
      )
        report(
          context,
          `Remote "${name}" has an invalid entry.`,
          {
            name,
            entry: remote.entry,
          },
          undefined,
          findingDetails(FINDING_DETAILS_SCHEMAS.REMOTES_CONFIG, {
            remote: name,
            entry: remote.entry,
          }),
        );
    }
  }),
  createRule("config/filename-invalid", "error", (context) => {
    const filename = mf(context)?.filename;
    if (
      filename &&
      (filename.startsWith("/") ||
        filename.includes("\\") ||
        filename.split("/").includes("..") ||
        !/\.m?js(?:$|\?)/.test(filename))
    )
      report(
        context,
        `Remote entry filename "${filename}" is unsafe or is not JavaScript.`,
        { filename },
        "Use a relative `.js` or `.mjs` filename without `..` path segments.",
      );
  }),
  createRule("config/hashed-remote-filename", "warning", (context) => {
    if (context.facts.bundler.name === "vite") return;
    if (hashedFilenameAllowed(context.options)) return;
    const filename = mf(context)?.filename;
    const outputFilename = context.facts.bundler.outputFilename;
    const hashedMf =
      typeof filename === "string" && filename.length > 0 && isHashedFilenamePattern(filename);
    const hasStableMfFilename =
      typeof filename === "string" && filename.length > 0 && !isHashedFilenamePattern(filename);
    const hashedOutput =
      typeof outputFilename === "string" &&
      isHashedFilenamePattern(outputFilename) &&
      !hasStableMfFilename;
    if (!hashedMf && !hashedOutput) return;
    report(
      context,
      "Hashed remote entry filenames break stable consumer URLs.",
      {
        ...(hashedMf ? { filename } : {}),
        ...(hashedOutput ? { outputFilename } : {}),
      },
      "Use a stable Module Federation `filename` such as `remoteEntry.js`. Keep `[contenthash]` / `[hash]` on chunk filenames, not the container entry. When `filename` is unset, a hashed webpack/rspack `output.filename` also hashes the remote entry.",
    );
  }),
  createRule("config/unique-name-mismatch", "info", (context) => {
    const bundler = context.facts.bundler.name;
    if (bundler !== "webpack" && bundler !== "rspack") return;
    const uniqueName = context.facts.bundler.outputUniqueName;
    if (typeof uniqueName !== "string" || uniqueName.length === 0) return;
    const name = mf(context)?.name?.trim();
    if (!name) return;
    if (uniqueName === name) return;
    // Nuxt sets uniqueName itself, so an app author has nothing to correct.
    if (context.facts.dependencies.declared[NUXT_MF_PACKAGE]) return;
    const pluginCount = context.facts.bundler.moduleFederationPluginCount;
    // uniqueName is compiler-scoped and cannot equal every container on a
    // multi-plugin compiler (webpack smoke registers checkout + catalog).
    if (pluginCount !== undefined && pluginCount > 1) return;
    report(
      context,
      `Bundler \`output.uniqueName\` "${uniqueName}" disagrees with Module Federation \`name\` "${name}".`,
      { uniqueName, name },
      "Set `output.uniqueName` to the same value as Module Federation `name` so webpack/rspack globals and the container id stay aligned. Omit uniqueName when you do not need an override.",
    );
  }),
  createRule("config/remote-http-insecure", "warning", (context) => {
    for (const [name, remote] of Object.entries(mf(context)?.remotes ?? {})) {
      const url = splitRemoteEntry(remote.entry).url;
      if (url.startsWith("http://") && !isLoopbackRemoteUrl(url))
        report(
          context,
          `Remote "${name}" uses plain HTTP outside localhost.`,
          { name, entry: remote.entry },
          "Use HTTPS so remote code cannot be changed in transit.",
          findingDetails(FINDING_DETAILS_SCHEMAS.REMOTES_CONFIG, {
            remote: name,
            entry: remote.entry,
          }),
        );
    }
  }),
  createRule("config/remote-localhost-in-production", "warning", (context) => {
    if (context.facts.bundler.mode !== "ci") return;
    for (const [name, remote] of Object.entries(mf(context)?.remotes ?? {})) {
      const url = splitRemoteEntry(remote.entry).url;
      if (!isLoopbackRemoteUrl(url)) continue;
      report(
        context,
        `Remote "${name}" points at localhost in a CI/production mfdoctor run.`,
        { name, entry: remote.entry, mode: context.facts.bundler.mode },
        "Use deployed remote URLs for CI and production builds; keep localhost for local development mode.",
        findingDetails(FINDING_DETAILS_SCHEMAS.REMOTES_CONFIG, {
          remote: name,
          entry: remote.entry,
          mode: context.facts.bundler.mode,
        }),
      );
    }
  }),
  createRule("config/duplicate-plugin-registration", "error", (context) => {
    const registrations = context.facts.bundler.federationInstances;
    if (registrations?.length) {
      for (const affected of duplicateFederationInstanceGroups(registrations)) {
        // One finding per duplicate registration group keeps the actionable
        // signal stable while the evidence names every affected instance.
        if (
          context.facts.federationInstanceId &&
          affected[0]?.id !== context.facts.federationInstanceId
        )
          continue;
        report(
          context,
          `Module Federation plugin "${affected[0]?.pluginName ?? "ModuleFederationPlugin"}" is registered ${affected.length} times with the same configuration.`,
          {
            moduleFederationPluginCount: registrations.length,
            federationInstanceIds: affected.map((registration) => registration.id),
            registrationGroup: affected[0]?.registrationGroup,
            configDigest: affected[0]?.configDigest,
          },
          "Keep one registration for this federation configuration, or give independently configured federation instances distinct plugin configurations.",
        );
      }
      return;
    }
    const count = context.facts.bundler.moduleFederationPluginCount;
    if (count === undefined || count <= 1) return;
    report(
      context,
      `Module Federation is registered ${count} times on this compiler.`,
      { moduleFederationPluginCount: count },
      "Keep a single Module Federation plugin instance per compiler.",
    );
  }),
  createRule("config/remote-alias-prefix-collision", "error", (context) => {
    const remotes = Object.values(mf(context)?.remotes ?? {});
    for (const remote of remotes) {
      const alias = remote.alias;
      if (!alias) continue;
      const collision = remotes.find(
        (item) =>
          item !== remote &&
          (item.name.startsWith(alias) ||
            (item.alias !== undefined && item.alias.startsWith(alias))),
      );
      if (!collision) continue;
      report(
        context,
        `Remote alias "${alias}" is a prefix of remote "${collision.name}"${collision.alias ? ` (alias "${collision.alias}")` : ""}.`,
        { alias, remote: remote.name, collision: collision.name, collisionAlias: collision.alias },
        "Rename aliases so none is a prefix of another remote name or alias.",
        findingDetails(FINDING_DETAILS_SCHEMAS.REMOTES_CONFIG, {
          remote: remote.name,
          alias,
          collision: collision.name,
          ...(collision.alias !== undefined ? { collisionAlias: collision.alias } : {}),
        }),
      );
    }
  }),
  createRule("config/dts-output-dir-mismatch", "warning", (context) => {
    const config = mf(context);
    if (!config || config.dts?.enabled === false) return;
    const filename = config.filename;
    if (!filename || !filename.includes("/")) return;
    const outputDir = generateTypesOptions(config).outputDir;
    if (typeof outputDir !== "string" || !outputDir.trim()) return;
    const filenameDir = filename.replace(/\/[^/]+$/, "").replace(/^\.\//, "");
    const normalizedOutput = outputDir.replace(/\\/g, "/").replace(/^\.\//, "").replace(/\/$/, "");
    if (
      filenameDir === normalizedOutput ||
      normalizedOutput.endsWith(`/${filenameDir}`) ||
      filenameDir.endsWith(`/${normalizedOutput}`)
    )
      return;
    report(
      context,
      `Remote entry filename directory "${filenameDir}" does not align with dts outputDir "${normalizedOutput}".`,
      { filename, filenameDir, outputDir: normalizedOutput },
      "Align `filename` nesting with `dts.generateTypes.outputDir` so type archives resolve next to the container.",
    );
  }),
  createRule("config/nested-producer-dts-extract", "warning", (context) => {
    if (!mf(context)) return;
    for (const node of buildFederationModel([context.facts]).projects) {
      if (node.exposes.length === 0) continue;
      if (node.remotes.length === 0) continue;
      if (!node.dts.enabled) continue;
      const config = node.instance?.moduleFederation ?? node.project.moduleFederation;
      if (dtsOptions(config).generateTypes === false) continue;
      if (node.dts.extractRemoteTypes) continue;
      const remotes = node.remotes.map((remote) => remote.alias);
      report(
        context,
        `Nested producer "${node.federationName ?? node.projectName}" exposes modules and consumes remotes, but dts.generateTypes.extractRemoteTypes is not enabled.`,
        {
          extractRemoteTypes: false,
          exposes: node.exposes,
          remotes,
        },
        "Enable `dts.generateTypes.extractRemoteTypes` so this producer's type archive includes types from nested remotes.",
      );
    }
  }),
  createRule("config/js-remote-without-type-urls", "warning", (context) => {
    const config = mf(context);
    const consume = consumeTypesOptions(config);
    if (consume === false) return;
    const coverage = remoteTypeUrlCoverage(consume.remoteTypeUrls);
    for (const [alias, remote] of Object.entries(config?.remotes ?? {})) {
      if (!isDirectJsRemoteEntry(remote.entry)) continue;
      if (remoteHasTypeUrls(alias, remote.name, coverage)) continue;
      report(
        context,
        `Remote "${alias}" points at a .js entry while dts consumeTypes is on and remoteTypeUrls does not cover it.`,
        { alias, remote: remote.name, entry: remote.entry },
        "Point the remote at `mf-manifest.json` so type URLs come from the manifest, or set `dts.consumeTypes.remoteTypeUrls` for this remote.",
        findingDetails(FINDING_DETAILS_SCHEMAS.REMOTES_CONFIG, {
          remote: alias,
          entry: remote.entry,
        }),
      );
    }
  }),
  createRule("artifact/public-path-non-string-manifest", "warning", (context) => {
    const config = mf(context);
    if (!config?.manifest?.enabled) return;
    if (context.facts.bundler.outputPublicPathKind !== "non-string") return;
    report(
      context,
      "Manifest generation is skipped because bundler `output.publicPath` is not a string.",
      { outputPublicPathKind: context.facts.bundler.outputPublicPathKind },
      "Set `output.publicPath` to a string URL, root-relative path, or `auto`.",
      findingDetails(FINDING_DETAILS_SCHEMAS.ARTIFACT, {
        outputPublicPathKind: context.facts.bundler.outputPublicPathKind,
      }),
    );
  }),
  createRule("config/remote-manifest-recommended", "info", (context) => {
    for (const [name, remote] of Object.entries(mf(context)?.remotes ?? {}))
      if (
        /remoteEntry(?:\.[cm]?js)?(?:[?#]|$)/i.test(remote.entry) &&
        !isDemoLocalRemote(context, remote.entry)
      )
        report(
          context,
          `Remote "${name}" points straight to a remote entry.`,
          { name, entry: remote.entry },
          "Prefer `mf-manifest.json` when you need dynamic type hints, preloading, and DevTools metadata.",
          findingDetails(FINDING_DETAILS_SCHEMAS.REMOTES_CONFIG, {
            remote: name,
            entry: remote.entry,
          }),
        );
  }),
  createRule("config/observability-plugin-recommended", "info", (context) => {
    const config = mf(context);
    if (!config || !hasFederatedSurface(config)) return;

    const declared = context.facts.dependencies.declared;
    const installed = context.facts.dependencies.installed;
    const supportedVersions = supportedMfVersions(declared, installed);
    if (supportedVersions.length === 0) return;

    const specifiers = context.facts.imports.specifiers;
    const deepImports = context.facts.imports.deepImports ?? [];
    // A bounded or failed source scan cannot prove that a runtime entry is
    // absent. Explicit runtimePlugins are still exact, but source imports may
    // live in files that were not collected.
    if (sourceEvidenceIncomplete(context.facts)) return;
    const hasPackage = hasDeclaredObservabilityPackage(declared, installed);
    const recommendWithoutPackage =
      optionBoolean(context.options, "recommendWithoutPackage") === true;
    // The default nudge is opt-in to avoid recommending a runtime reporting
    // product to every MF build. Production overlays can widen it safely.
    if (!hasPackage && !recommendWithoutPackage) return;
    if (hasObservabilityRuntimeRegistration(config.runtimePlugins, specifiers, deepImports)) return;

    const packageVersions = [declared[OBSERVABILITY_PACKAGE], installed[OBSERVABILITY_PACKAGE]]
      .filter((version): version is string => typeof version === "string")
      .sort();
    report(
      context,
      hasPackage
        ? "The Observability Plugin package is present but no runtime registration was found."
        : "Module Federation is supported by the Observability Plugin, but the plugin is not configured.",
      {
        supportedVersions,
        observabilityPackage: packageVersions,
        runtimePlugins: config.runtimePlugins ?? [],
        runtimeImports: [...new Set([...specifiers, ...deepImports])]
          .filter((specifier) => isObservabilitySourceSpecifier(specifier))
          .sort(),
      },
      hasPackage
        ? `Register "${OBSERVABILITY_PACKAGE}" (or its runtime entry) in runtimePlugins / runtime plugins. A "/build" import is build-only and does not satisfy this check.`
        : `Add "${OBSERVABILITY_PACKAGE}" and register its runtime entry when runtime correlation is part of this environment, or turn this rule off / baseline the finding if it is intentionally not used.`,
    );
  }),
  createRule("config/library-remote-type-mismatch", "warning", (context) => {
    const config = mf(context);
    const libraryType = config?.library?.type;
    if (!config || typeof libraryType !== "string" || libraryType.length === 0) return;

    if (
      typeof config.remoteType === "string" &&
      config.remoteType.length > 0 &&
      libraryConflictsWithRemoteLoadType(libraryType, config.remoteType)
    )
      report(
        context,
        "The container library type and remote loading type may not interoperate.",
        { libraryType, remoteType: config.remoteType },
        "Make the producer library format and consumer remote type agree.",
      );

    const remotes = mismatchedLibraryRemotes(libraryType, config.remotes);
    if (remotes.length === 0) return;
    report(
      context,
      `Remote${remotes.length === 1 ? "" : "s"} ${remotes.map((remote) => `"${remote.name}"`).join(", ")} use a loading type that may not interoperate with library type "${libraryType}".`,
      { libraryType, remotes },
      "Align `library.type` with each remote object's `type`. ESM (`library.type: 'module'`) containers should load remotes as `module`, `import`, or `module-import`; `script` remotes belong with non-module libraries.",
    );
  }),
  createRule("config/promise-remote-async-boundary", "warning", (context) => {
    const config = mf(context);
    if (!config) return;
    const remotes = promiseRemotes(config.remotes);
    if (remotes.length === 0) return;
    if (config.experiments?.asyncStartup) return;
    if (hasBootstrapFile(context.facts.imports.sourceFiles)) return;
    report(
      context,
      `Promise remote${remotes.length === 1 ? "" : "s"} ${remotes.map((remote) => `"${remote.name}"`).join(", ")} load asynchronously without an async startup or bootstrap boundary.`,
      {
        remotes,
        asyncStartup: false,
        bootstrap: false,
      },
      "Enable `experiments.asyncStartup` or move application startup behind `import('./bootstrap')` so promise remotes can initialize before the host runs.",
    );
  }),
  createRule("config/copied-webpack-options-on-vite", "warning", (context) => {
    if (context.facts.bundler.name !== "vite") return;
    const config = mf(context);
    if (!config) return;
    const offending = copiedWebpackOptionsOnVite(config);
    if (offending.length === 0) return;
    const keys = offending.map((item) => item.key);
    const equivalents = Object.fromEntries(
      offending.map((item) => [item.key, item.viteEquivalent]),
    );
    report(
      context,
      `Webpack-only Module Federation options on a Vite config: ${keys.map((key) => `\`${key}\``).join(", ")}.`,
      { keys, equivalents },
      "Remove the listed keys. Use the Vite equivalent when one is listed; otherwise the option is not applicable on `@module-federation/vite`.",
    );
  }),
  createRule("config/copied-vite-options-on-webpack", "warning", (context) => {
    if (!isWebpackFamilyBundler(context.facts.bundler.name)) return;
    const config = mf(context);
    if (!config) return;
    const keys = copiedViteOptionsOnWebpack(config);
    if (keys.length === 0) return;
    report(
      context,
      `Vite-only Module Federation options on a webpack-family config: ${keys.map((key) => `\`${key}\``).join(", ")}.`,
      { keys },
      "Remove the listed keys. They apply to `@module-federation/vite` and are ignored by Enhanced / webpack, Rspack, Rsbuild, and Modern.js.",
    );
  }),
  createRule("config/share-scope-undeclared", "error", (context) => {
    const config = mf(context);
    if (!config) return;
    const declared = new Set(config.shareScope ?? ["default"]);
    for (const [name, shared] of Object.entries(config.shared))
      for (const scope of scopeList(shared.shareScope))
        if (!declared.has(scope))
          report(
            context,
            `Shared package "${name}" uses undeclared scope "${scope}".`,
            { package: name, scope, declaredScopes: [...declared] },
            "Add the scope to the top-level `shareScope` option or use a declared scope.",
          );
  }),
  createRule("config/runtime-plugin-missing", "error", async (context) => {
    if (sourceEvidenceIncomplete(context.facts)) return;
    const files = new Set(context.facts.imports.sourceFiles);
    for (const plugin of mf(context)?.runtimePlugins ?? []) {
      if (!plugin.startsWith(".") && !plugin.startsWith("/")) continue;
      const normalized = plugin.replaceAll("\\", "/").replace(/^\.\/+/, "");
      const candidates = [
        normalized,
        `${normalized}.ts`,
        `${normalized}.tsx`,
        `${normalized}.js`,
        `${normalized}.mjs`,
        `${normalized}/index.ts`,
        `${normalized}/index.js`,
      ];
      const scanned = candidates.some((candidate) => files.has(candidate));
      if (scanned) continue;
      // Bundler runtimePlugins are often resolved from the config root and
      // therefore are not part of the source scanner's include set. Verify a
      // safe on-disk path before claiming that the plugin is missing.
      const root = context.root;
      let onDisk = false;
      if (root && !path.isAbsolute(normalized) && !path.win32.isAbsolute(normalized)) {
        const resolved = path.resolve(root, normalized);
        const relative = path.relative(root, resolved);
        if (relative && !relative.startsWith("..") && !path.isAbsolute(relative)) {
          for (const candidate of candidates) {
            try {
              await fs.stat(path.resolve(root, candidate));
              onDisk = true;
              break;
            } catch {
              // Missing candidate; try the next extension or index path.
            }
          }
        }
      }
      if (!onDisk)
        report(
          context,
          `Runtime plugin "${plugin}" does not resolve to a scanned source file or on-disk plugin file.`,
          { plugin },
          "Fix the runtime plugin path or include that file in mfdoctor's source scan.",
        );
    }
  }),
  createRule("config/get-public-path-invalid", "error", (context) => {
    const source = mf(context)?.getPublicPath;
    if (!source) return;
    const looksValid =
      /^\s*(?:async\s+)?function\b/.test(source) ||
      /^\s*(?:\([^)]*\)|[\w$]+)\s*=>/.test(source) ||
      /^\s*return\b/.test(source);
    if (!looksValid)
      report(
        context,
        "`getPublicPath` is not a stringified function or return statement.",
        { valueLength: source.length },
        "Use `function () { return ... }`, an arrow function, or `return ...`.",
      );
  }),
  createRule("config/get-public-path-unused", "info", (context) => {
    const config = mf(context);
    if (config?.getPublicPath && Object.keys(config.exposes).length === 0)
      report(
        context,
        "`getPublicPath` has no effect because this project exposes no modules.",
        {},
        "Remove it or add exposes.",
      );
  }),
  createRule("security/get-public-path-dynamic-code", "warning", (context) => {
    const source = mf(context)?.getPublicPath;
    if (source)
      report(
        context,
        "`getPublicPath` is executed as dynamic code at runtime.",
        { valueLength: source.length },
        "Keep it static, review it like executable code, and never build it from untrusted input.",
      );
  }),
  // Heuristic package/path check, advisory `info` unless teams elevate it.
  createRule("config/implementation-suspicious", "info", (context) => {
    const implementation = mf(context)?.implementation;
    if (
      implementation &&
      !implementation.includes("@module-federation/runtime-tools") &&
      !implementation.startsWith(".") &&
      !implementation.startsWith("/") &&
      !implementation.startsWith("[external]/")
    )
      report(
        context,
        "The custom runtime implementation is not `@module-federation/runtime-tools` or a local path.",
        { implementation },
        "Verify that the implementation exports the runtime contract required by this plugin version.",
      );
  }),
  createRule("config/external-runtime-with-exposes", "error", (context) => {
    const config = mf(context);
    if (!config?.experiments?.provideExternalRuntime || Object.keys(config.exposes).length === 0)
      return;
    // Enhanced still throws. The Vite plugin accepts it since 1.22.0.
    if (context.facts.bundler.name === "vite") {
      const version = parseVitePlugin1xVersion(
        context.facts.dependencies.installed["@module-federation/vite"],
      );
      if (!version || semver.gte(version, VITE_PROVIDE_RUNTIME_WITH_EXPOSES)) return;
    }
    report(
      context,
      "`provideExternalRuntime` is only valid for a pure consumer.",
      { exposes: Object.keys(config.exposes) },
      context.facts.bundler.name === "vite"
        ? `Upgrade \`@module-federation/vite\` to >=${VITE_PROVIDE_RUNTIME_WITH_EXPOSES}, move the provider flag to the top-level consumer, or remove exposes.`
        : "Move the provider flag to the top-level consumer or remove exposes.",
    );
  }),
  createRule("config/external-runtime-conflict", "error", (context) => {
    const experiments = mf(context)?.experiments;
    if (experiments?.externalRuntime && experiments.provideExternalRuntime)
      report(
        context,
        "One build cannot both externalize and provide the shared runtime.",
        {},
        "Use `provideExternalRuntime` on the pure consumer and `externalRuntime` on its browser remotes.",
      );
  }),
  createRule("config/nextjs-integration-removed", "warning", (context) => {
    const declared = context.facts.dependencies.declared["@module-federation/nextjs-mf"];
    if (declared === undefined) return;
    report(
      context,
      "`@module-federation/nextjs-mf` was removed from Module Federation core.",
      { package: "@module-federation/nextjs-mf", declared },
      "Pin the published `@module-federation/*` versions this app uses, and plan a migration before adopting the next major release.",
    );
  }),
  createRule("config/remote-capability-disabled", "error", (context) => {
    const config = mf(context);
    if (
      (config?.vite?.disableRemote || config?.experiments?.disableRemote) &&
      Object.keys(config.remotes).length > 0
    )
      report(
        context,
        "Remote-consumption runtime code is disabled while remotes are configured.",
        { remotes: Object.keys(config.remotes) },
        "Remove `disableRemote` or remove all consumed remotes.",
        findingDetails(FINDING_DETAILS_SCHEMAS.REMOTES_CONFIG, {
          remotes: Object.keys(config.remotes),
        }),
      );
  }),
  createRule("config/shared-capability-disabled", "error", (context) => {
    const config = mf(context);
    if (
      (config?.vite?.disableShared || config?.experiments?.disableShared) &&
      Object.keys(config.shared).length > 0
    )
      report(
        context,
        "Shared-dependency runtime code is disabled while shared packages are configured.",
        { shared: Object.keys(config.shared) },
        "Remove `disableShared` or remove the shared configuration.",
      );
  }),
  createRule("reliability/snapshot-capability-disabled", "warning", (context) => {
    const config = mf(context);
    const disabled = config?.vite?.disableSnapshot || config?.experiments?.disableSnapshot;
    if (
      disabled &&
      (config.manifest?.enabled ||
        Object.values(config.remotes).some((remote) => /\.json(?:[?#]|$)/.test(remote.entry)))
    )
      report(
        context,
        "Snapshot support is disabled while manifest-powered features are configured.",
        {},
        "Enable snapshots, or accept losing manifest remotes, preload, dynamic types, HMR, and DevTools integration.",
      );
  }),
  createRule("config/eager-tree-shaking-conflict", "error", (context) => {
    for (const [name, shared] of Object.entries(mf(context)?.shared ?? {}))
      if (shared.eager && shared.treeShaking)
        report(
          context,
          `Shared package "${name}" enables both eager loading and tree shaking.`,
          { package: name },
          "Choose eager loading for a small initial dependency or tree shaking for on-demand exports.",
        );
  }),
  createRule("config/async-boundary-missing", "error", async (context) => {
    const config = mf(context);
    if (!config) return;
    // Hosts only, remotes/producers without remotes are out of scope.
    const remotes = Object.keys(config.remotes);
    const sharedEntries = Object.entries(config.shared ?? {});
    if (remotes.length === 0) return;
    if (sharedEntries.length === 0) return;
    // Bundler-owned async startup removes the need for a manual bootstrap boundary.
    if (config.experiments?.asyncStartup) return;
    if (sourceEvidenceIncomplete(context.facts)) return;

    const root = context.root ?? context.facts.project.root;
    const sourceFiles = context.facts.imports.sourceFiles ?? [];
    if (!root || sourceFiles.length === 0) return;

    const entryFiles = sourceFiles.filter(isLikelyAppEntryFile);
    if (entryFiles.length === 0) return;

    const nonEagerShared = new Map(
      sharedEntries
        .filter(([, shared]) => !shared.eager)
        .map(([name, shared]) => [name, shared] as const),
    );
    if (nonEagerShared.size === 0) return;

    for (const file of entryFiles) {
      const source = await readCollectedSource(context, file);
      if (source === undefined) continue;
      const syncShared = syncSharedPackagesInSource(source, nonEagerShared);
      if (syncShared.length === 0) continue;
      report(
        context,
        `Host entry "${file}" synchronously imports shared package${syncShared.length === 1 ? "" : "s"} ${syncShared.map((name) => `"${name}"`).join(", ")}, which can crash with RUNTIME-005 without an async boundary.`,
        {
          errorCode: "RUNTIME-005",
          entry: file,
          packages: syncShared,
          remotes,
          asyncStartup: Boolean(config.experiments?.asyncStartup),
        },
        "Move application startup behind `import('./bootstrap')` (or another dynamic app-shell import), enable `experiments.asyncStartup`, or set `eager: true` on those shared packages when intentional.",
      );
      return;
    }
  }),
  createRule("config/async-startup-rspack-version", "warning", (context) => {
    const bundler = context.facts.bundler.name;
    if (bundler !== "rspack" && bundler !== "rsbuild") return;
    const config = mf(context);
    if (!config?.experiments?.asyncStartup) return;
    const version = parseRspackVersion(
      bundler === "rspack"
        ? (context.facts.bundler.version ?? context.facts.dependencies.installed["@rspack/core"])
        : context.facts.dependencies.installed["@rspack/core"],
    );
    // Missing or unparsable version is unknown (evidence-inconclusive), not a pass.
    if (!version) return;
    if (rspackHonorsAsyncStartup(version)) return;
    report(
      context,
      `\`experiments.asyncStartup\` is enabled, but Rspack ${version} cannot honor it (requires > ${RSPACK_ASYNC_STARTUP_MIN_EXCLUSIVE}).`,
      {
        bundler,
        version,
        package: "@rspack/core",
        minimumExclusive: RSPACK_ASYNC_STARTUP_MIN_EXCLUSIVE,
      },
      `Upgrade \`@rspack/core\` to a version greater than ${RSPACK_ASYNC_STARTUP_MIN_EXCLUSIVE}, or disable \`experiments.asyncStartup\` until the bundler supports it.`,
    );
  }),
  createRule("reliability/external-runtime-provider-unverified", "warning", (context) => {
    if (mf(context)?.experiments?.externalRuntime)
      report(
        context,
        "This build requires `_FEDERATION_RUNTIME_CORE` to exist before its remote graph runs.",
        {},
        "Verify a top-level pure consumer enables `provideExternalRuntime` and loads first.",
      );
  }),
  createRule("reliability/async-startup-library-promise", "warning", (context) => {
    const config = mf(context);
    if (
      config?.experiments?.asyncStartup &&
      config.library?.type &&
      !["module", "commonjs", "commonjs2"].includes(config.library.type)
    )
      report(
        context,
        "Async startup makes this library entry return a Promise.",
        { libraryType: config.library.type },
        "Make consumers await the entry exports, or disable async startup for this library contract.",
      );
  }),
  createRule("performance/version-first-startup", "info", (context) => {
    const config = mf(context);
    const threshold = Number(context.options["remoteThreshold"] ?? 3);
    if (isVersionFirstShareStrategy(config) && Object.keys(config.remotes).length >= threshold)
      report(
        context,
        "`version-first` loads every configured remote entry during startup.",
        { remoteCount: Object.keys(config.remotes).length, threshold },
        "Consider `loaded-first` when on-demand loading matters more than highest-version selection.",
      );
  }),
  createRule("performance/asset-budget", "warning", (context) => {
    const manifest = context.facts.artifacts.manifest;
    const sizes = context.facts.artifacts.assetSizes;
    if (!manifest?.valid || !sizes || Object.keys(sizes).length === 0) return;

    const remoteEntryMax = optionBytes(
      context.options,
      "remoteEntryMaxBytes",
      DEFAULT_REMOTE_ENTRY_MAX_BYTES,
    );
    const sharedMax = optionBytes(context.options, "sharedMaxBytes", DEFAULT_SHARED_MAX_BYTES);
    const exposeMax = optionBytes(context.options, "exposeMaxBytes", DEFAULT_EXPOSE_MAX_BYTES);
    const suggestion =
      "Reduce the oversized assets or raise the matching `remoteEntryMaxBytes`, `sharedMaxBytes`, or `exposeMaxBytes` rule option.";

    if (manifest.remoteEntry?.name) {
      const assets = [manifest.remoteEntry.name];
      const bytes = lookupScopedAssetSize(context, manifest.path, manifest.remoteEntry.name);
      if (bytes !== undefined && bytes > remoteEntryMax)
        report(
          context,
          `Remote entry exceeds the ${remoteEntryMax} byte budget (${bytes} bytes).`,
          {
            class: "remoteEntry",
            target: manifest.remoteEntry.name,
            bytes,
            maxBytes: remoteEntryMax,
            assets,
          },
          suggestion,
        );
    }

    const sharedGroups: Array<{
      packages: string[];
      assets: string[];
      scopedAssets: string[];
    }> = [];
    for (const shared of manifest.shared) {
      const assets = [...new Set(shared.assets)].sort();
      mergeOverlappingAssetGroups(sharedGroups, {
        package: shared.name,
        assets,
        scopedAssets: assets.flatMap((asset) =>
          buildScopedAssetPaths(context, manifest.path, asset),
        ),
      });
    }
    for (const shared of sharedGroups) {
      const bytes = sumScopedAssetSizes(context, manifest.path, shared.assets);
      if (bytes === undefined || bytes <= sharedMax) continue;
      const target =
        shared.packages.length === 1 ? shared.packages[0]! : "shared federation assets";
      report(
        context,
        shared.packages.length === 1
          ? `Shared package "${target}" exceeds the ${sharedMax} byte budget (${bytes} bytes).`
          : `Shared federation assets used by ${shared.packages.map((name) => `"${name}"`).join(", ")} exceed the ${sharedMax} byte budget (${bytes} bytes).`,
        {
          class: "shared",
          target,
          packages: shared.packages,
          bytes,
          maxBytes: sharedMax,
          assets: shared.assets,
        },
        suggestion,
      );
    }

    for (const expose of manifest.exposes) {
      const bytes = sumScopedAssetSizes(context, manifest.path, expose.assets);
      if (bytes === undefined || bytes <= exposeMax) continue;
      report(
        context,
        `Expose "${expose.key}" exceeds the ${exposeMax} byte budget (${bytes} bytes).`,
        {
          class: "expose",
          target: expose.key,
          bytes,
          maxBytes: exposeMax,
          assets: expose.assets,
        },
        suggestion,
      );
    }
  }),
  createRule("reliability/version-first-offline-remotes", "warning", (context) => {
    const config = mf(context);
    if (
      isVersionFirstShareStrategy(config) &&
      Object.keys(config.remotes).length > 0 &&
      !hasRemoteRecoveryPlugin(config.runtimePlugins) &&
      !(
        context.options.localDemoOnly &&
        context.facts.bundler.mode === "development" &&
        Object.values(config.remotes).every((remote) => isDemoLocalRemote(context, remote.entry))
      )
    )
      report(
        context,
        "`version-first` can fail startup when a remote is offline and no retry/`errorLoadRemote` recovery plugin is configured.",
        {
          remoteCount: Object.keys(config.remotes).length,
          runtimePlugins: config.runtimePlugins ?? [],
        },
        "Add `@module-federation/retry-plugin` or an `errorLoadRemote` runtime plugin, or use `loaded-first` when delayed failure is acceptable.",
      );
  }),
  createRule("reliability/shared-import-false", "warning", (context) => {
    const config = mf(context);
    if (!config) return;
    // Discriminate from federation/missing-provider: without exposes or remotes this
    // project is not a federation participant we can attribute a local-fallback advisory
    // to. Workspace-wide absence belongs to missing-provider when sibling evidence proves
    // no provider; a lone shared-only import:false stays quiet here to avoid mis-blame.
    const participates =
      Object.keys(config.exposes).length > 0 || Object.keys(config.remotes).length > 0;
    if (!participates) return;
    for (const [name, shared] of Object.entries(config.shared ?? {}))
      if (shared.import === false)
        report(
          context,
          `Shared package "${name}" has no local fallback.`,
          { package: name, scopes: scopeList(shared.shareScope) },
          "Verify another build always provides it before this project calls `loadShare`.",
        );
  }),
  createRule("config/tree-shaking-server-calc-injection", "warning", (context) => {
    const config = mf(context);
    if (
      config?.treeShaking?.injectUsedExports === true &&
      Object.values(config.shared).some((shared) => shared.treeShaking?.mode === "server-calc")
    )
      report(
        context,
        "`injectTreeShakingUsedExports` should be false with `server-calc` shared tree shaking.",
        {},
        "Disable injection and let the deployment service merge used exports.",
      );
  }),
  createRule("reliability/tree-shaking-server-calc-contract", "warning", (context) => {
    const config = mf(context);
    const packages = Object.entries(config?.shared ?? {})
      .filter(([, shared]) => shared.treeShaking?.mode === "server-calc")
      .map(([name]) => name);
    if (packages.length > 0 && !config?.treeShaking?.directory)
      report(
        context,
        "Server-calculated shared tree shaking has no fallback output directory.",
        { packages },
        "Set `treeShakingDir` and make the deployment service merge metadata and publish secondary artifacts.",
      );
  }),
  createRule("performance/vite-bundle-all-css", "warning", (context) => {
    const config = mf(context);
    if (
      context.facts.bundler.name === "vite" &&
      config?.vite?.bundleAllCSS &&
      Object.keys(config.exposes).length > 1
    )
      report(
        context,
        "Vite will attach all bundle CSS to every exposed module.",
        { exposeCount: Object.keys(config.exposes).length },
        "Disable `bundleAllCSS` unless every expose truly needs the full stylesheet set.",
      );
  }),
  createRule("reliability/vite-fixed-parse-timeout", "info", (context) => {
    const vite = mf(context)?.vite;
    if (
      context.facts.bundler.name === "vite" &&
      vite?.moduleParseTimeout &&
      !vite.moduleParseIdleTimeout
    )
      report(
        context,
        "Vite uses a fixed module-parse timeout.",
        { seconds: vite.moduleParseTimeout },
        "For large builds, prefer `moduleParseIdleTimeout` so active parsing does not end early. Since `@module-federation/vite` 1.25.3 a timeout that leaves the shared map incomplete fails the build.",
      );
  }),
  createRule("vite/remotes-prefer-module", "warning", (context) => {
    if (context.facts.bundler.name !== "vite") return;
    const config = mf(context);
    const remotes = config?.remotes;
    if (!remotes || Object.keys(remotes).length === 0) return;
    if (optionBoolean(context.options, "preferModuleRemotes") === false) return;

    const varFilename = config?.vite?.varFilename;
    const allowVarWithFilename =
      optionBoolean(context.options, "allowVarRemotesWithVarFilename") !== false;
    if (varFilename && allowVarWithFilename) return;

    // Vite string remotes / omitted type default to `var`. Explicit types such as
    // `module` or `global` are intentional and stay quiet.
    const defaultVarRemotes = viteDefaultVarRemotes(remotes);
    if (defaultVarRemotes.length === 0) return;

    report(
      context,
      "Vite remotes use string or default `var` typing without an intentional interop story.",
      {
        remotes: defaultVarRemotes,
        ...(varFilename ? { varFilename } : {}),
      },
      "Prefer object remotes with `type: 'module'` for Vite↔Vite ESM. For webpack/rspack remotes, set an explicit type such as `global`. Keep `varFilename` when this producer intentionally emits a var entry for var hosts.",
    );
  }),
  createRule("vite/var-filename-interop", "info", (context) => {
    if (context.facts.bundler.name !== "vite") return;
    const config = mf(context);
    const varFilename = config?.vite?.varFilename;
    if (!varFilename) return;
    const remotes = config?.remotes ?? {};
    if (Object.keys(remotes).length === 0) return;

    const defaultVarRemotes = viteDefaultVarRemotes(remotes);
    if (defaultVarRemotes.length === 0) return;

    report(
      context,
      "`varFilename` is configured while remotes still use default `var` typing.",
      { varFilename, remotes: defaultVarRemotes },
      "Keep `varFilename` when this producer serves webpack/rspack var hosts. Prefer `type: 'module'` remotes for Vite↔Vite ESM consumers.",
    );
  }),
  createRule("vite/host-init-inject-ssr", "error", (context) => {
    // Vite-only public option (`hostInitInjectLocation`). Rsbuild/Modern SSR
    // hosts inject bootstrap through different public APIs; skip instead of
    // inventing a sibling finding without a documented option and fixture.
    if (context.facts.bundler.name !== "vite") return;
    const config = mf(context);
    if (!config) return;
    if (optionBoolean(context.options, "requireHostInitEntryForSsr") === false) return;
    // Host init is a consumer concern. A server-side producer with no
    // configured remotes does not need the host bootstrap injected into an
    // entry; requiring it there creates noise for SSR remotes.
    if (Object.keys(config.remotes ?? {}).length === 0) return;

    const inject = config.vite?.hostInitInjectLocation;
    const ssr = detectViteSsrSignal(context.facts);
    if (!ssr.detected) {
      // Browser-only / unknown: unset stays silent; explicit `html` is valid for SPA hosts.
      return;
    }
    if (inject === "entry") return;

    report(
      context,
      "SSR Vite apps need `hostInitInjectLocation: 'entry'`.",
      {
        hostInitInjectLocation: inject ?? null,
        signals: ssr.signals,
      },
      "Set `hostInitInjectLocation` to `entry` so federation host init runs without an HTML document.",
    );
  }),
  createRule("vite/ssr-nitro-externals", "warning", (context) => {
    if (context.facts.bundler.name !== "vite") return;
    const config = mf(context);
    if (!config) return;

    const ssr = detectViteSsrSignal(context.facts);
    const nitro = detectNitroSignal(context.facts);
    if (!ssr.detected && !nitro) return;

    const sharedReact = Object.keys(config.shared).filter(
      (name) => name === "react" || name === "react-dom" || name.startsWith("react/"),
    );
    if (sharedReact.length === 0) return;

    const externals = new Set(config.vite?.ssrExternals ?? []);
    const overlapping = sharedReact.filter((name) => {
      if (externals.has(name)) return true;
      if (name === "react" || name.startsWith("react/")) return externals.has("react");
      if (name === "react-dom") return externals.has("react-dom");
      return false;
    });
    const loader = config.vite?.ssrEntryLoader;
    // Honest skip when there is no externals/loader fact to correlate, only
    // Nitro/SSR with shared React and either overlap or an explicit loader.
    if (overlapping.length === 0 && !loader) return;

    report(
      context,
      "Shared React may conflict with Vite SSR / Nitro externals.",
      {
        sharedReact,
        ...(overlapping.length > 0 ? { ssrExternalsOverlap: overlapping } : {}),
        ...(loader ? { ssrEntryLoader: loader } : {}),
        signals: [...ssr.signals, ...(nitro ? ["deps:nitropack|nuxt"] : [])],
      },
      "Align shared React with `ssrExternals` / `ssrEntryLoader`, or remove the share when Nitro owns the server React instance.",
    );
  }),
  createRule("vite/manual-chunks-conflict", "info", (context) => {
    if (context.facts.bundler.name !== "vite") return;
    if (optionBoolean(context.options, "allowManualChunks") === true) return;
    const viteConfig = context.facts.bundler.viteConfig;
    if (!viteConfig) return;
    if (!viteConfig.manualChunks && !viteConfig.codeSplittingGroups) return;
    report(
      context,
      "User manualChunks / codeSplitting.groups can conflict with federation bootstrap chunk ownership.",
      {
        manualChunks: Boolean(viteConfig.manualChunks),
        codeSplittingGroups: Boolean(viteConfig.codeSplittingGroups),
      },
      "Since `@module-federation/vite` 1.21.0 the plugin ignores object-form `manualChunks`, ignores `manualChunks` in Rolldown builds, and clamps `codeSplitting.groups` priorities below its own. Use the function form (Rollup) or `output.codeSplitting.groups` (Rolldown), or set `allowManualChunks: true` when the layout is proven safe.",
    );
  }),
  createRule("config/split-chunks-mf-runtime", "warning", (context) => {
    if (!isSplitChunksBundler(context.facts.bundler.name)) return;
    if (optionBoolean(context.options, "allowSplitChunks") === true) return;
    const splitChunks = context.facts.bundler.splitChunks;
    if (!splitChunks) return;
    const conflicts = conflictingSplitChunksCacheGroups(splitChunks, context.facts);
    if (conflicts.length === 0) return;
    report(
      context,
      "splitChunks cacheGroups target Module Federation runtime chunks.",
      {
        ...(splitChunks.chunks ? { chunks: splitChunks.chunks } : {}),
        cacheGroups: conflicts.map((group) => group.name),
        ...(conflicts.some((group) => group.chunkName)
          ? {
              chunkNames: conflicts
                .map((group) => group.chunkName)
                .filter((name): name is string => Boolean(name)),
            }
          : {}),
      },
      "Keep MF runtime / remoteEntry / shared-runtime chunks out of user cacheGroups. Restrict those groups to app code, or set `allowSplitChunks: true` when the layout is proven safe.",
    );
  }),
  createRule("vite/hashed-remote-filename", "warning", (context) => {
    if (context.facts.bundler.name !== "vite") return;
    const filename = mf(context)?.filename;
    if (!filename) return;
    if (hashedFilenameAllowed(context.options)) return;
    if (!isHashedFilenamePattern(filename)) return;
    report(
      context,
      "Hashed remote entry filenames break stable consumer URLs.",
      { filename },
      "Use a stable remote entry filename (for example `remoteEntry.js`) and keep hashing on chunks instead.",
    );
  }),
  createRule("vite/remote-hmr-dev", "info", (context) => {
    if (context.facts.bundler.name !== "vite") return;
    if (!isDevelopmentBuild(context)) return;
    const config = mf(context);
    if (!config) return;
    // remoteHmr unknown → skip (do not invent). Explicit false or missing after normalize skip.
    if (config.vite?.remoteHmr === undefined) return;
    if (config.vite.remoteHmr) return;
    if (optionBoolean(context.options, "requireRemoteHmrInDev") === false) return;
    if (Object.keys(config.remotes).length === 0 && Object.keys(config.exposes).length === 0)
      return;
    report(
      context,
      "`dev.remoteHmr` is disabled in development.",
      { remoteHmr: false },
      "Set `dev: { remoteHmr: true }` for local Vite remotes when HMR across containers is desired.",
    );
  }),
  createRule("vite/alias-share-bypass", "warning", (context) => {
    if (context.facts.bundler.name !== "vite") return;
    if (context.options["aliasShareBypassMode"] === "off") return;
    const aliases = context.facts.bundler.viteConfig?.resolveAliases;
    if (!aliases) return;
    const sharedKeys = Object.keys(mf(context)?.shared ?? {});
    if (sharedKeys.length === 0) return;
    const overlaps = findShareRewriteOverlaps(
      Object.keys(aliases),
      sharedKeys,
      optionStringList(context.options, "allowPackages"),
    );
    if (overlaps.length === 0) return;
    report(
      context,
      "resolve.alias rewrites packages that are also listed in shared.",
      { overlaps, aliases: Object.fromEntries(overlaps.map((key) => [key, aliases[key]])) },
      "Remove the alias, exclude the package from shared, or allowlist intentional bypasses via `allowPackages`.",
    );
  }),
  createRule("config/alias-share-bypass", "warning", (context) => {
    const bundler = context.facts.bundler.name;
    if (bundler !== "webpack" && bundler !== "rspack" && bundler !== "rsbuild") return;
    if (context.options["aliasShareBypassMode"] === "off") return;
    const functionAlias = context.facts.bundler.resolveAliasFunction === true;
    const aliases = context.facts.bundler.resolveAliases;
    if (functionAlias && aliases === undefined) return;
    if (!aliases) return;
    const sharedKeys = Object.keys(mf(context)?.shared ?? {});
    if (sharedKeys.length === 0) return;
    const overlaps = findShareRewriteOverlaps(
      Object.keys(aliases),
      sharedKeys,
      optionStringList(context.options, "allowPackages"),
    );
    if (overlaps.length === 0) return;
    report(
      context,
      "resolve.alias rewrites packages that are also listed in shared.",
      { overlaps, aliases: Object.fromEntries(overlaps.map((key) => [key, aliases[key]])) },
      "Remove the alias, exclude the package from shared, or allowlist intentional bypasses via `allowPackages`.",
    );
  }),
  createRule("vite/server-origin", "info", (context) => {
    if (context.facts.bundler.name !== "vite") return;
    if (optionBoolean(context.options, "requireServerOrigin") === false) return;
    const remotes = mf(context)?.remotes ?? {};
    if (Object.keys(remotes).length === 0) return;
    const viteConfig = context.facts.bundler.viteConfig;
    // Origin fact absent (CLI partial) → skip.
    if (!viteConfig || !("serverOrigin" in viteConfig)) return;
    if (typeof viteConfig.serverOrigin === "string" && viteConfig.serverOrigin.length > 0) return;
    const serverPort =
      typeof viteConfig.serverPort === "number" && viteConfig.serverPort > 0
        ? viteConfig.serverPort
        : 5173;
    const recommendedOrigin =
      optionString(context.options, "recommendedOrigin") ?? `http://localhost:${serverPort}`;
    report(
      context,
      "`server.origin` is missing while this app consumes remotes.",
      { serverOrigin: viteConfig.serverOrigin ?? null, recommendedOrigin },
      `Set \`server.origin\` to \`${recommendedOrigin}\` (or the public origin remote consumers should use in development). Override the recommendation with the \`recommendedOrigin\` rule option, or set \`requireServerOrigin: false\` when the dev server is intentionally not consumed remotely.`,
    );
  }),
  createRule("vite/virtual-module-dir", "warning", (context) => {
    if (context.facts.bundler.name !== "vite") return;
    const virtualModuleDir = mf(context)?.vite?.virtualModuleDir;
    if (!virtualModuleDir) return;
    if (!/[\\/]/.test(virtualModuleDir)) return;
    report(
      context,
      `Vite \`virtualModuleDir\` "${virtualModuleDir}" is not a simple directory name.`,
      { virtualModuleDir },
      "Use one simple directory name without slashes, for example `__mf__`. Nested paths collide with virtual module IDs.",
    );
  }),
  createRule("vite/css-code-split-exposes", "warning", (context) => {
    if (context.facts.bundler.name !== "vite") return;
    const config = mf(context);
    if (!config || config.vite?.bundleAllCSS || config.experiments?.hostProvidesAllShared) return;
    if (context.facts.bundler.viteConfig?.cssCodeSplit !== false) return;
    const exposes = Object.keys(config.exposes).filter(
      (key) => config.exposeObjects?.[key]?.cssInjection !== "manual",
    );
    if (exposes.length === 0) return;
    // Without emitted CSS there is nothing an expose could lose.
    const stylesheets = context.facts.artifacts.emittedAssets.filter((asset) =>
      asset.endsWith(".css"),
    );
    if (stylesheets.length === 0) return;
    report(
      context,
      "Exposed modules can load without their CSS because `build.cssCodeSplit` is false.",
      { exposes, stylesheets, cssCodeSplit: false },
      "Set `build.cssCodeSplit: true`, or `bundleAllCSS: true` in the federation options. Vite library mode defaults `cssCodeSplit` to false.",
    );
  }),
  createRule("vite/ignore-origin", "info", (context) => {
    if (context.facts.bundler.name !== "vite") return;
    if (mf(context)?.vite?.ignoreOrigin !== true) return;
    report(
      context,
      "`ignoreOrigin` is deprecated and has no effect.",
      { ignoreOrigin: true },
      "Remove `ignoreOrigin`. The Vite dev server always loads the remote entry from its own origin; set Vite `server.origin` when remote consumers need another public origin.",
    );
  }),
  createRule("config/transform-import-share-conflict", "warning", (context) => {
    const libraries = context.facts.bundler.transformImportLibraries;
    if (!libraries || libraries.length === 0) return;
    const sharedKeys = Object.keys(mf(context)?.shared ?? {});
    if (sharedKeys.length === 0) return;
    const overlaps = findShareRewriteOverlaps(
      libraries,
      sharedKeys,
      optionStringList(context.options, "allowPackages"),
    );
    if (overlaps.length === 0) return;
    report(
      context,
      "transformImport rewrites packages that are also listed in shared.",
      { overlaps, transformImport: libraries, shared: sharedKeys },
      "Remove the transformImport entry, exclude the package from shared, or allowlist via `allowPackages`. See also vite/alias-share-bypass for Vite resolve.alias and config/alias-share-bypass for webpack/rspack/rsbuild.",
    );
  }),
  createRule("config/shared-externals-conflict", "warning", (context) => {
    const externals = context.facts.bundler.externals;
    // Unobserved (CLI without `externals` / without an adapter) → silent skip.
    if (externals === undefined) return;
    const sharedKeys = Object.keys(mf(context)?.shared ?? {});
    if (sharedKeys.length === 0) return;
    const overlaps = findShareRewriteOverlaps(
      externals,
      sharedKeys,
      optionStringList(context.options, "allowPackages"),
    );
    if (overlaps.length === 0) return;
    report(
      context,
      "Shared packages are also listed in bundler externals.",
      { overlaps, externals, shared: sharedKeys },
      "Remove the package from `shared` or from bundler `externals`. The same library cannot be excluded from the bundle and declared as shared. Allowlist intentional dual listing via `allowPackages`.",
    );
  }),
  createRule("artifact/manifest-assets-disabled", "warning", (context) => {
    const config = mf(context);
    if (
      config?.manifest?.enabled &&
      optionBoolean(config.manifest.options, "disableAssetsAnalyze") === true &&
      Object.keys(config.exposes).length > 0
    )
      report(
        context,
        "Manifest asset analysis is disabled for a producer.",
        { exposes: Object.keys(config.exposes) },
        "Enable asset analysis for production manifests; disabled analysis omits shared and expose asset detail.",
        findingDetails(FINDING_DETAILS_SCHEMAS.ARTIFACT, {
          exposes: Object.keys(config.exposes),
        }),
      );
  }),
  createRule("artifact/manifest-disabled", "warning", (context) => {
    const config = mf(context);
    if (isLocalDemo(context)) return;
    // Prefer emit evidence over normalized defaults (Enhanced omits → still emits).
    if (
      !manifestExplicitlyDisabled(context) ||
      context.facts.capabilities.manifest ||
      context.facts.artifacts.manifest
    )
      return;
    if (config && hasFederatedSurface(config))
      report(
        context,
        "Manifest generation is disabled for a Module Federation surface.",
        {
          manifest: false,
          exposes: Object.keys(config.exposes),
          remotes: Object.keys(config.remotes),
        },
        'For a producer with exposes, set `manifest: true` to publish metadata for preloading, dynamic type hints, and DevTools. For a consumer, use manifest URLs when the remote publishes them. Set `rules["artifact/manifest-disabled"]` to `"off"` when direct remote entries are intentional.',
        findingDetails(FINDING_DETAILS_SCHEMAS.ARTIFACT, {}),
      );
  }),
  createRule("artifact/dts-disabled", "warning", (context) => {
    const config = mf(context);
    // mf-bridge `./entry`+register producers are not classic component exposes needing DTS.
    if (shouldSkipBridgeEntryDtsGuidance(context)) return;
    if (config && config.dts?.enabled === false && Object.keys(config.exposes).length > 0)
      report(
        context,
        "Federated type generation is disabled for exposed modules.",
        { dts: false, exposes: Object.keys(config.exposes) },
        'Set `dts: true` (or enable `dts.generateTypes`) so consumers get a checked declaration contract. If another declaration path is intentional, document and test it, or set `rules["artifact/dts-disabled"]` to `"off"`.',
        findingDetails(FINDING_DETAILS_SCHEMAS.ARTIFACT, {
          exposes: Object.keys(config.exposes),
        }),
      );
  }),
  createRule("shared/version-unsatisfied", "error", (context) => {
    for (const [name, shared] of Object.entries(mf(context)?.shared ?? {})) {
      const installed =
        context.facts.dependencies.installed[name] ??
        context.facts.dependencies.installed[npmPackageName(name)];
      if (
        installed &&
        typeof shared.requiredVersion === "string" &&
        semver.valid(installed) &&
        semver.validRange(cleanSharedRange(shared.requiredVersion)) &&
        !semver.satisfies(installed, cleanSharedRange(shared.requiredVersion))
      )
        report(
          context,
          `"${name}" does not satisfy its shared version range.`,
          {
            package: name,
            installed,
            requiredVersion: shared.requiredVersion,
          },
          undefined,
          findingDetails(FINDING_DETAILS_SCHEMAS.SHARED_VERSION_MISMATCH, {
            package: name,
            source: "requiredVersion",
            installed,
            requiredVersion: shared.requiredVersion,
          }),
        );
    }
  }),
  createRule("artifact/manifest-invalid", "error", (context) => {
    const manifest = context.facts.artifacts.manifest;
    if (manifest && !manifest.valid)
      report(
        context,
        "Module Federation manifest is not valid JSON or has an invalid shape.",
        {
          path: manifest.path,
        },
        undefined,
        findingDetails(FINDING_DETAILS_SCHEMAS.ARTIFACT, { path: manifest.path }),
      );
  }),
  createRule("artifact/manifest-name-mismatch", "error", (context) => {
    const configName = mf(context)?.name;
    const manifestName = context.facts.artifacts.manifest?.name;
    if (configName && manifestName && configName !== manifestName)
      report(
        context,
        "The emitted manifest belongs to a different federation container name.",
        { configName, manifestName },
        "Clean the output directory and make the plugin and mfdoctor use the same options object.",
        findingDetails(FINDING_DETAILS_SCHEMAS.ARTIFACT, { configName, manifestName }),
      );
  }),
  createRule("artifact/manifest-remote-entry-missing", "error", (context) => {
    const manifest = context.facts.artifacts.manifest;
    const remoteEntry = manifest?.remoteEntry;
    // Enhanced/Webpack hosts may emit a manifest for their remotes while
    // intentionally having no own container. Such manifests use an empty
    // remoteEntry object; there is no producer asset to validate.
    if (!manifest?.valid || !remoteEntry?.name || !context.facts.capabilities.emittedAssets) return;
    const candidate = `${remoteEntry.path}${remoteEntry.name}`;
    const emitted = context.facts.artifacts.emittedAssets.some((asset) =>
      emittedAssetMatches(context, manifest.path, candidate, asset),
    );
    // Vite often leaves remoteEntry.path empty while assetSizes still records the basename.
    const sized =
      remoteEntry.path === ""
        ? lookupAssetSize(context.facts.artifacts.assetSizes, remoteEntry.name) !== undefined
        : context.facts.artifacts.assetSizes?.[candidate] !== undefined;
    if (!emitted && !sized)
      report(
        context,
        "The remote entry named by the manifest was not emitted.",
        { remoteEntry },
        "Clean and rebuild; then verify filename, output path, and manifest generation use one config.",
        findingDetails(FINDING_DETAILS_SCHEMAS.ARTIFACT, { remoteEntry }),
      );
  }),
  createRule("artifact/manifest-ssr-remote-entry-missing", "warning", (context) => {
    const manifest = context.facts.artifacts.manifest;
    const ssrRemoteEntry = manifest?.ssrRemoteEntry;
    if (!manifest?.valid || !ssrRemoteEntry?.name || !context.facts.capabilities.emittedAssets)
      return;
    // Consumer-only hosts advertise no exposes; CSR hosts never load this
    // container's ssrRemoteEntry.
    if (manifest.exposes.length === 0) return;
    // Nitro/Nuxt client close can run before the server environment writes
    // `remoteEntry.ssr.js`. Do not treat `targetKind=node` as that server
    // emit: Vite browser builds often record it from default `ssr.target`.
    const dualEnv = DUAL_ENV_SSR_DEPS.some((name) => name in context.facts.dependencies.declared);
    const sawServerOutput = (context.facts.builds ?? []).some(
      (build) => build.targetKind === "ssr" || isSsrServerOutputRoot(build.outputRoot),
    );
    if (
      (sawServerOutput || !dualEnv) &&
      !collectedRemoteEntryPresent(
        context.facts,
        ssrRemoteEntry,
        context.facts.artifacts.emittedAssets,
        context.facts.artifacts.assetSizes,
      )
    )
      report(
        context,
        "The SSR remote entry named by the manifest was not emitted.",
        {
          ssrRemoteEntry,
          ...(manifest.pluginVersion ? { pluginVersion: manifest.pluginVersion } : {}),
        },
        ssrRemoteEntryMissingSuggestion(manifest.pluginVersion),
        findingDetails(FINDING_DETAILS_SCHEMAS.ARTIFACT, { ssrRemoteEntry }),
      );
  }),
  createRule("artifact/manifest-expose-assets-empty", "warning", (context) => {
    const manifest = context.facts.artifacts.manifest;
    if (!manifest?.valid || mf(context)?.manifest?.options["disableAssetsAnalyze"] === true) return;
    // Vite/Nuxt generators commonly omit nested expose asset lists even when emit succeeded.
    if (
      context.facts.bundler.name === "vite" &&
      manifest.exposes.length > 0 &&
      manifest.exposes.every((expose) => expose.assets.length === 0)
    )
      return;
    for (const expose of manifest.exposes)
      if (expose.assets.length === 0)
        report(
          context,
          `Manifest expose "${expose.key}" has no asset metadata.`,
          { expose: expose.key },
          "Verify the expose was included in the build and asset analysis completed.",
          findingDetails(FINDING_DETAILS_SCHEMAS.ARTIFACT, { expose: expose.key }),
        );
  }),
  createRule("artifact/manifest-shared-version-mismatch", "warning", (context) => {
    const installed = context.facts.dependencies.installed;
    for (const shared of context.facts.artifacts.manifest?.shared ?? []) {
      const local = installed[shared.name];
      if (
        local &&
        shared.version &&
        semver.valid(local) &&
        semver.valid(shared.version) &&
        local !== shared.version
      )
        report(
          context,
          `Manifest metadata for "${shared.name}" does not match the installed version.`,
          { package: shared.name, installed: local, manifestVersion: shared.version },
          "Clean the build and lockfile install; stale manifest metadata can break version negotiation.",
          findingDetails(FINDING_DETAILS_SCHEMAS.SHARED_VERSION_MISMATCH, {
            package: shared.name,
            source: "manifest",
            installed: local,
            manifestVersion: shared.version,
          }),
        );
    }
  }),
  createRule("artifact/types-metadata-missing", "warning", (context) => {
    if (shouldSkipBridgeEntryDtsGuidance(context)) return;
    const manifest = context.facts.artifacts.manifest;
    if (
      manifest?.valid &&
      manifest.exposes.length > 0 &&
      mf(context)?.dts?.enabled !== false &&
      !manifest.types
    )
      report(
        context,
        "Producer manifest has no federated type metadata.",
        {},
        "Check DTS generation errors and ensure the manifest plugin receives type output metadata.",
        findingDetails(FINDING_DETAILS_SCHEMAS.ARTIFACT, {}),
      );
  }),
  createRule("artifact/remote-entry-missing", "error", (context) => {
    const config = mf(context);
    if (!config || !context.facts.capabilities.emittedAssets) return;
    // Import-map mode emits one entry per expose and no remoteEntry.
    if (context.facts.bundler.name === "vite" && config.experiments?.hostProvidesAllShared) return;
    const expected =
      config.filename ?? context.facts.artifacts.manifest?.remoteEntry?.name ?? "remoteEntry.js";
    if (
      Object.keys(config.exposes).length > 0 &&
      !context.facts.artifacts.emittedAssets.some((asset) => asset.endsWith(expected)) &&
      !hasViteSsrRemoteEntryAlternative(context.facts, expected)
    )
      report(
        context,
        `Expected remote entry "${expected}" was not emitted.`,
        { expected },
        undefined,
        findingDetails(FINDING_DETAILS_SCHEMAS.ARTIFACT, { expected }),
      );
  }),
  createRule("artifact/expose-missing", "error", (context) => {
    const config = mf(context);
    const manifest = context.facts.artifacts.manifest;
    if (!config || !manifest?.valid) return;
    const found = new Set(manifest.exposes.map((item) => item.key));
    for (const key of Object.keys(config.exposes))
      if (!found.has(key))
        report(
          context,
          `Expose "${key}" is missing from the manifest.`,
          { key },
          undefined,
          findingDetails(FINDING_DETAILS_SCHEMAS.ARTIFACT, { key }),
        );
  }),
  createRule("doctor/partial-analysis", "warning", (context) => {
    const optionalArtifactDisabled = manifestExplicitlyDisabled(context);
    // Import-map mode writes `mf-manifest.json` only.
    const statsNotEmitted =
      context.facts.bundler.name === "vite" &&
      mf(context)?.experiments?.hostProvidesAllShared === true;
    const missing = Object.entries(context.facts.capabilities)
      .filter(
        ([name, value]) =>
          !value &&
          !(optionalArtifactDisabled && (name === "manifest" || name === "stats")) &&
          !(statsNotEmitted && name === "stats"),
      )
      .map(([name]) => name)
      .sort();
    if (!mf(context)) missing.push("moduleFederation");
    if (viteOrRsbuildPublicPathUnobserved(context.facts)) missing.push("outputPublicPath");
    const unresolvedDynamic = context.facts.imports.unresolvedDynamic ?? [];
    const sourceReadFailures = context.facts.imports.sourceReadFailures ?? [];
    const budget = context.facts.analysis;
    const analysisIncomplete = sourceEvidenceIncomplete(context.facts);
    if (
      missing.length === 0 &&
      unresolvedDynamic.length === 0 &&
      sourceReadFailures.length === 0 &&
      !analysisIncomplete
    )
      return;
    const configMissing = missing.includes("config") || missing.includes("moduleFederation");
    const artifactOnlyMissing =
      !configMissing &&
      missing.length > 0 &&
      missing.every((name) => ["manifest", "stats", "emittedAssets"].includes(name));
    const viteArtifactSuggestion =
      context.facts.bundler.name === "vite" &&
      artifactOnlyMissing &&
      (missing.includes("manifest") || missing.includes("stats"))
        ? "Vite/@module-federation/vite does not emit `mf-manifest.json` / `mf-stats.json` unless `manifest: true` is set. Enable `manifest: true` for those artifacts; webpack-style compilation `stats.json` is not expected on Vite."
        : undefined;
    const enhancedStatsSuggestion = enhancedRemotesMissingStats(context.facts)
      ? "Webpack/Rspack/Rsbuild emit `mf-stats.json` by default when `manifest !== false`. Remotes are configured but stats were not collected. Run the mfdoctor bundler adapter after emit so stats facts exist, or do not set `manifest: false`. Vite without `manifest: true` is a documented opt-in and is not this Enhanced path."
      : undefined;
    report(
      context,
      sourceReadFailures.length > 0
        ? "mfdoctor encountered unreadable source input; analysis is unknown."
        : budget?.status === "unknown"
          ? "mfdoctor completed with unknown input due to an analysis budget."
          : unresolvedDynamic.length > 0 && missing.length === 0
            ? "mfdoctor completed with unresolved dynamic import patterns."
            : "mfdoctor completed with partial input.",
      {
        ...(missing.length > 0 ? { missing } : {}),
        ...(unresolvedDynamic.length > 0 ? { unresolvedDynamic } : {}),
        ...(sourceReadFailures.length > 0 ? { sourceReadFailures } : {}),
        ...(analysisIncomplete && budget ? { analysisBudget: budget } : {}),
        ...(context.facts.imports.evidenceSources
          ? { evidenceSources: context.facts.imports.evidenceSources }
          : {}),
      },
      sourceReadFailures.length > 0
        ? "Restore access to unreadable source input and re-run mfdoctor."
        : unresolvedDynamic.length > 0
          ? "Prefer string-literal `import()` / `loadRemote` / `loadShare`, or pass an opt-in Observability export via `runtimeTrace` / `mfdoctor runtime`."
          : configMissing
            ? "Pass `moduleFederation` options (at least `name`) to the mfdoctor adapter or CLI so config facts exist, then re-run."
            : missing.includes("outputPublicPath")
              ? "Expose public bundler `output.publicPath` (Rsbuild) or Vite MF `publicPath` on the resolved plugin config so mfdoctor can classify it."
              : (enhancedStatsSuggestion ??
                viteArtifactSuggestion ??
                "Run mfdoctor through the bundler adapter after emit, or complete the missing inputs listed in evidence."),
      findingDetails(FINDING_DETAILS_SCHEMAS.DOCTOR_PARTIAL_ANALYSIS, {
        missing,
        ...(unresolvedDynamic.length > 0
          ? {
              unresolvedDynamic: unresolvedDynamic as unknown as Array<Record<string, unknown>>,
            }
          : {}),
        ...(sourceReadFailures.length > 0 ? { sourceReadFailures } : {}),
        ...(analysisIncomplete && budget ? { analysisBudget: budget } : {}),
        ...(context.facts.imports.evidenceSources
          ? { evidenceSources: context.facts.imports.evidenceSources }
          : {}),
      }),
    );
  }),
  createRule("config/rsbuild-mf-api-generation", "error", (context) => {
    if (context.facts.bundler.name !== "rsbuild") return;
    if (!mf(context)) return;
    const declaredKeys = declaredRsbuildMfKeys(context.facts);
    // Without a declared canonical view we cannot tell user-supplied MF 2.0
    // keys from normalize defaults, so pass rather than invent a mismatch.
    if (!context.facts.canonicalConfig || declaredKeys.size === 0) return;

    const usesRsbuildPlugin = Boolean(
      context.facts.dependencies.declared[RSBUILD_PLUGIN_PACKAGE] ||
      context.facts.dependencies.installed[RSBUILD_PLUGIN_PACKAGE],
    );
    if (usesRsbuildPlugin) {
      const offenders = [...declaredKeys]
        .filter((key) => key in RSBUILD_V2_MISPLACED_KEYS)
        .sort((left, right) => left.localeCompare(right));
      if (offenders.length === 0) return;
      report(
        context,
        "Rsbuild Module Federation plugin v2 received Module Federation 1.5 / misplaced option keys that break generate or are ignored.",
        {
          api: "rsbuild-plugin-v2",
          offendingKeys: offenders,
          currentOptions: Object.fromEntries(
            offenders.map((key) => [key, RSBUILD_V2_MISPLACED_KEYS[key]!]),
          ),
        },
        "Pass a flat `pluginModuleFederation({ name, ... })` object. Move `target` / `environment` / `ssrDir` to the second argument; do not nest a Rsbuild `moduleFederation.options` bag.",
      );
      return;
    }

    // Inverse: MF 2.0 generation keys on the built-in Rsbuild 1.5 surface.
    // Require `@rsbuild/core` so CLI fixtures that only set `bundler: "rsbuild"`
    // with MF 2.0-shaped options (and silence plugin-package-mismatch) stay quiet.
    const usesRsbuildCore = Boolean(
      context.facts.dependencies.declared["@rsbuild/core"] ||
      context.facts.dependencies.installed["@rsbuild/core"],
    );
    if (!usesRsbuildCore) return;

    const offenders = [...declaredKeys]
      .filter((key) => (MF2_ONLY_ON_RSBUILD_15 as readonly string[]).includes(key))
      .sort((left, right) => left.localeCompare(right));
    if (offenders.length === 0) return;
    report(
      context,
      "Rsbuild `moduleFederation.options` (Module Federation 1.5) includes Module Federation 2.0 generation options that this surface ignores.",
      {
        api: "rsbuild-moduleFederation-options-1.5",
        offendingKeys: offenders,
        currentOptions: Object.fromEntries(
          offenders.map((key) => [key, `\`${key}\` on \`pluginModuleFederation({ ... })\``]),
        ),
      },
      `Install \`${RSBUILD_PLUGIN_PACKAGE}\` and move these keys onto \`pluginModuleFederation({ ... })\`. Keep \`moduleFederation.options\` only for MF 1.5.`,
    );
  }),
  createRule("config/plugin-package-mismatch", "warning", (context) => {
    const expected: Partial<Record<ProjectFacts["bundler"]["name"], string>> = {
      vite: "@module-federation/vite",
      rspack: ENHANCED_MF_PACKAGE,
      rsbuild: RSBUILD_PLUGIN_PACKAGE,
      webpack: ENHANCED_MF_PACKAGE,
    };
    const bundler = context.facts.bundler.name;
    if (bundler === "modern") {
      const declared = context.facts.dependencies.declared;
      const hasModern =
        Boolean(declared["@module-federation/modern-js"]) ||
        Boolean(declared["@module-federation/modern-js-v3"]);
      if (!hasModern) {
        report(
          context,
          'Expected "@module-federation/modern-js" or "@module-federation/modern-js-v3" for modern.',
          {
            bundler,
            expectedPackage: "@module-federation/modern-js",
          },
        );
      }
      return;
    }
    const packageName = expected[bundler];
    const declared = context.facts.dependencies.declared;
    // Nuxt owns the federation integration through its official module, which
    // brings @module-federation/vite or @module-federation/enhanced itself.
    if ((bundler === "vite" || bundler === "rspack") && declared[NUXT_MF_PACKAGE]) return;
    // Webpack's native ModuleFederationPlugin is a valid integration path even
    // when the MF2 enhanced package is not installed. The compiler probe is
    // stronger evidence than package metadata in this case.
    if (bundler === "webpack" && (context.facts.bundler.moduleFederationPluginCount ?? 0) > 0)
      return;
    // Leftover `@module-federation/rspack` (alone or mixed with Enhanced) is the
    // upgrade footgun: plugin count still matches `RspackModuleFederationPlugin`.
    if (bundler === "rspack" && declared[RSPACK_LEGACY_MF_PACKAGE]) {
      report(
        context,
        declared[ENHANCED_MF_PACKAGE]
          ? `Expected "${ENHANCED_MF_PACKAGE}" for rspack; leftover "${RSPACK_LEGACY_MF_PACKAGE}" is the legacy adapter.`
          : `Expected "${ENHANCED_MF_PACKAGE}" for rspack, not leftover "${RSPACK_LEGACY_MF_PACKAGE}".`,
        {
          bundler,
          expectedPackage: ENHANCED_MF_PACKAGE,
          declaredPackage: RSPACK_LEGACY_MF_PACKAGE,
        },
        `Use \`${ENHANCED_MF_PACKAGE}\` (or \`${ENHANCED_MF_PACKAGE}/rspack\`) and remove leftover \`${RSPACK_LEGACY_MF_PACKAGE}\`.`,
      );
      return;
    }
    if (packageName && !declared[packageName])
      report(context, `Expected "${packageName}" for ${bundler}.`, {
        bundler,
        expectedPackage: packageName,
      });
  }),
  createRule("shared/singleton-risk", "warning", (context) => {
    const risks = singletonRiskSet(context);
    for (const [name, shared] of Object.entries(mf(context)?.shared ?? {}))
      if (risks.has(name) && !shared.singleton)
        report(
          context,
          `"${name}" normally needs singleton sharing.`,
          { package: name },
          undefined,
          findingDetails(FINDING_DETAILS_SCHEMAS.SHARED_SINGLETON, {
            package: name,
            kind: "risk",
          }),
        );
  }),
  createRule("shared/react-family-mismatch", "warning", (context) => {
    // Singleton differences are reported per package by shared/singleton-risk.
    const members = Object.entries(mf(context)?.shared ?? {}).filter(([key, shared]) =>
      REACT_FAMILY_REQUESTS.has((shared.request ?? key).replace(/\/$/, "")),
    );
    if (members.length < 2) return;
    const scopes = Object.fromEntries(
      members.map(([key, shared]) => [key, [...scopeList(shared.shareScope)].sort().join(",")]),
    );
    const providers = Object.fromEntries(
      members.map(([key, shared]) => [key, shared.import === false ? "host-only" : "local"]),
    );
    const differs = (values: Record<string, string>) => new Set(Object.values(values)).size > 1;
    const fields = [
      ...(differs(scopes) ? ["shareScope"] : []),
      ...(differs(providers) ? ["import"] : []),
    ];
    if (fields.length === 0) return;
    report(
      context,
      `React shared entries disagree on ${fields.map((field) => `\`${field}\``).join(" and ")}.`,
      {
        fields,
        ...(differs(scopes) ? { shareScopes: scopes } : {}),
        ...(differs(providers) ? { providers } : {}),
      },
      "Give `react`, `react-dom`, and their shared subpaths the same `shareScope` and `import` setting so the renderer and React come from one provider.",
    );
  }),
  createRule("shared/eager-without-singleton", "warning", (context) => {
    for (const [name, shared] of Object.entries(mf(context)?.shared ?? {}))
      if (shared.eager && !shared.singleton)
        report(
          context,
          `"${name}" is eager but not singleton.`,
          { package: name },
          undefined,
          findingDetails(FINDING_DETAILS_SCHEMAS.SHARED_SINGLETON, {
            package: name,
            kind: "eager-without-singleton",
          }),
        );
  }),
  createRule("shared/unused", "warning", (context) => {
    const alwaysShared = alwaysSharedSet(context);
    // Failed or budget-limited source collection cannot establish unused certainty.
    if (sourceEvidenceIncomplete(context.facts)) return;
    const unresolvedMayHideUsage = (context.facts.imports.unresolvedDynamic ?? []).some((item) =>
      ["import", "loadShare", "loadShareSync"].includes(item.api),
    );
    // Incomplete dynamic evidence → prefer doctor/partial-analysis over false unused certainty.
    if (unresolvedMayHideUsage) return;
    // MF2 shared-array / shared-inspector manifest-only evidence → prefer partial-analysis.
    if (shouldSkipMf2SharedUnused(context)) return;
    for (const name of Object.keys(mf(context)?.shared ?? {}))
      if (
        !isShareKeyUsed(name, {
          packages: context.facts.imports.packages,
          dynamicPackages: context.facts.imports.dynamicPackages,
          specifiers: context.facts.imports.specifiers,
          deepImports: context.facts.imports.deepImports,
        }) &&
        !alwaysShared.has(name)
      )
        report(
          context,
          `Shared package "${name}" is not imported in scanned sources or opt-in runtime evidence.`,
          {
            package: name,
            evidenceSources: context.facts.imports.evidenceSources ?? [],
            dynamicPackages: context.facts.imports.dynamicPackages ?? [],
            importDepth: context.facts.imports.depth ?? context.sharedPolicy?.importDepth,
          },
          undefined,
          findingDetails(FINDING_DETAILS_SCHEMAS.SHARED_UNUSED, {
            package: name,
            evidenceSources: context.facts.imports.evidenceSources ?? [],
            dynamicPackages: context.facts.imports.dynamicPackages ?? [],
            importDepth: context.facts.imports.depth ?? context.sharedPolicy?.importDepth,
          }),
        );
  }),
  createRule("shared/react-host-missing", "warning", (context) => {
    const imported = new Set([
      ...(context.facts.imports.packages ?? []),
      ...(context.facts.imports.dynamicPackages ?? []),
    ]);
    const missing = reactHostMissingShared(context, imported);
    if (missing.length === 0) return;
    const sharedSnippet = missing
      .map((name) => `${JSON.stringify(name)}: { singleton: true }`)
      .join(", ");
    report(
      context,
      `React host imports ${missing.join(" and ")} but does not declare ${missing.length === 1 ? "it" : "them"} in shared.`,
      {
        role: "host",
        remotes: Object.keys(mf(context)?.remotes ?? {}),
        imports: missing,
        missingShared: missing,
      },
      `Add ${sharedSnippet} to Module Federation shared config, or set rules["shared/react-host-missing"] to "off" when intentional.`,
    );
  }),
  // Package-name heuristic, advisory `info` (strict keeps it from becoming a hard error).
  createRule("shared/candidate", "info", (context) => {
    const shared = new Set(Object.keys(mf(context)?.shared ?? {}));
    const candidates = shareCandidateSet(context);
    const reactHostMissing = new Set(reactHostMissingShared(context));
    for (const name of context.facts.imports.packages)
      if (
        context.facts.dependencies.declared[name] &&
        !shared.has(name) &&
        candidates.has(name) &&
        !reactHostMissing.has(name)
      )
        report(context, `"${name}" is a likely shared dependency.`, {
          package: name,
          importDepth: context.facts.imports.depth ?? context.sharedPolicy?.importDepth,
        });
  }),
  createRule("shared/deep-import-bypass", "warning", (context) => {
    const config = mf(context);
    const shared = config?.shared ?? {};
    const sharedKeys = new Set(Object.keys(shared));
    const allowlist = deepImportAllowlist(context);
    const deepImports = context.facts.imports.deepImports ?? [];
    const deepImportFiles = context.facts.imports.deepImportFiles ?? {};
    const byPackage = new Map<string, string[]>();
    for (const specifier of deepImports) {
      if (allowlist.has(specifier)) continue;
      // Exact shared key for the subpath means MF can negotiate that specifier.
      if (sharedKeys.has(specifier)) continue;
      const root = npmPackageName(specifier);
      // React subpaths have a focused error-level prefix rule. Bridge React DOM
      // v18/v19 has its dedicated error rule. Keep the generic warning only when
      // neither focused rule applies (for example a custom package or a non-gap
      // React import).
      const reactPackage = root === "react" || root === "react-dom" ? root : undefined;
      if (
        reactPackage &&
        config &&
        (reactPrefixAnalysis(config, reactPackage, deepImports) ||
          (reactPackage === "react-dom" && bridgeOwnsReactDomPrefixContract(context)))
      )
        continue;
      // Bypass only when the root package is shared but the subpath is not.
      if (!sharedKeys.has(root)) continue;
      const list = byPackage.get(root) ?? [];
      list.push(specifier);
      byPackage.set(root, list);
    }
    for (const [pkg, specifiers] of [...byPackage.entries()].sort(([a], [b]) =>
      a.localeCompare(b),
    )) {
      const files = deepImportFiles[pkg] ?? [];
      report(
        context,
        `Shared package "${pkg}" is bypassed by ${specifiers.length} subpath import(s).`,
        {
          package: pkg,
          specifiers: [...specifiers].sort(),
          files: files.slice(0, 5),
          fileCount: files.length,
          importDepth: context.facts.imports.depth ?? context.sharedPolicy?.importDepth,
        },
        `Replace subpath imports with root imports, or add the exact subpaths to shared (for example "${specifiers[0]}").`,
      );
    }
  }),
  createRule("shared/prefix-share-recommended", "error", (context) => {
    // Bridge has a focused error for the React DOM contract; the package-level
    // loop below suppresses only that duplicate while retaining React advice.
    const config = mf(context);
    if (!config) return;

    const deepImports = context.facts.imports.deepImports ?? [];
    const deepImportFiles = context.facts.imports.deepImportFiles ?? {};
    for (const packageName of ["react", "react-dom"] as const) {
      const analysis = reactPrefixAnalysis(config, packageName, deepImports);
      if (!analysis || analysis.uncovered.length === 0) continue;
      // Bridge owns the react-dom prefix contract. React itself still uses this
      // rule because Bridge has no equivalent for arbitrary React deep imports.
      if (packageName === "react-dom" && bridgeOwnsReactDomPrefixContract(context)) continue;

      const prefixKey = `${packageName}/`;
      report(
        context,
        `Deep imports from "${packageName}" are not covered by a prefix share key.`,
        {
          package: packageName,
          specifiers: analysis.uncovered,
          files: (deepImportFiles[packageName] ?? []).slice(0, 5),
          fileCount: (deepImportFiles[packageName] ?? []).length,
          sharedKeys: [...analysis.sharedKeys].sort(),
        },
        `Add "${prefixKey}" to shared (or add the exact observed subpaths), or set rules["shared/prefix-share-recommended"] to "off" when the deep imports are intentional.`,
      );
    }
  }),
  createRule("shared/subpath-version-unresolved", "error", (context) => {
    // Vite-only: @module-federation/vite resolves provider `version` for
    // prefix/subpath share keys from the parent package (normalizeSharedKey /
    // searchPackageVersion). An unresolved version ships as undefined and can
    // break singleton / requiredVersion matching at runtime.
    if (context.facts.bundler.name !== "vite") return;
    if (!context.facts.capabilities.installedVersions) return;

    const shared = mf(context)?.shared ?? {};
    const installed = context.facts.dependencies.installed;
    for (const [key, entry] of Object.entries(shared)) {
      if (!isViteSharedSubpathOrPrefixKey(key)) continue;
      const parent = parentPackageForViteSharedKey(key);
      if (viteSharedSubpathVersionResolvable(entry, installed[parent])) continue;
      report(
        context,
        `Shared subpath "${key}" has no resolvable version from parent package "${parent}".`,
        {
          package: key,
          parentPackage: parent,
          ...(entry.shareKey ? { shareKey: entry.shareKey } : {}),
        },
        `Set an explicit \`version\` (or a concrete \`requiredVersion\`) on "${key}", or install "${parent}" so Vite can inherit the parent package version.`,
      );
    }
  }),
  createRule("shared/package-path-missing", "error", async (context) => {
    // Unknown bundler means we cannot tell whether packagePath is honored.
    // Skip rather than inventing a disk finding.
    if (context.facts.bundler.name === "unknown") return;
    const shared = mf(context)?.shared ?? {};
    const entries = Object.entries(shared).filter(
      (entry): entry is [string, NormalizedShared & { packagePath: string }] =>
        typeof entry[1].packagePath === "string",
    );
    if (entries.length === 0) return;
    const root = context.root ?? context.facts.project.root;
    if (!root) return;

    for (const [name, entry] of entries) {
      const packagePath = entry.packagePath.trim();
      if (!packagePath) {
        report(
          context,
          `Shared package "${name}" has an empty packagePath.`,
          { package: name, packagePath: entry.packagePath },
          `Set \`shared["${name}"].packagePath\` to an existing package directory or entry file, or omit the field.`,
        );
        continue;
      }
      const existence = await sharedPackagePathExistence(root, packagePath);
      if (existence === "unknown") continue;
      if (existence === "yes") continue;
      report(
        context,
        `Shared package "${name}" packagePath does not exist on disk.`,
        { package: name, packagePath },
        `Point \`shared["${name}"].packagePath\` at an existing path, or remove it so the bundler resolves the package from node_modules.`,
      );
    }
  }),
  createRule("artifact/public-path-suspicious", "warning", (context) => {
    const publicPath = context.facts.artifacts.manifest?.publicPath;
    // Relative `./` (common for Vite/Nuxt) is intentional; flag other opaque relative roots.
    if (publicPath && !/^(auto$|\/|\.\/|https?:\/\/)/.test(publicPath))
      report(
        context,
        `Manifest public path "${publicPath}" may not resolve.`,
        { publicPath },
        undefined,
        findingDetails(FINDING_DETAILS_SCHEMAS.ARTIFACT, { path: publicPath }),
      );
  }),
  createRule("artifact/types-missing", "warning", (context) => {
    if (shouldSkipBridgeEntryDtsGuidance(context)) return;
    const manifest = context.facts.artifacts.manifest;
    if (
      manifest?.valid &&
      manifest.exposes.length > 0 &&
      mf(context)?.dts?.enabled !== false &&
      !context.facts.artifacts.emittedAssets.some((asset) =>
        /(?:\.d\.(ts|mts)|@mf-types\.zip)$/.test(asset),
      )
    )
      report(
        context,
        "No generated federation type files were found.",
        {},
        undefined,
        findingDetails(FINDING_DETAILS_SCHEMAS.ARTIFACT, {}),
      );
  }),
  createRule("artifact/react-dom-server-in-web", "error", (context) => {
    const ssrMode = optionSsrMode(context.options);
    if (!isWebClientArtifactTarget(context.facts, ssrMode)) return;
    const config = mf(context);
    const hits = collectReactDomServerSignals({
      specifiers: context.facts.imports.specifiers,
      deepImports: context.facts.imports.deepImports,
      shared: config?.shared,
      manifest: context.facts.artifacts.manifest,
      emittedAssets: context.facts.artifacts.emittedAssets,
    });
    if (hits.length === 0) return;
    report(
      context,
      "react-dom/server (or a server entry) is present in a web/client Module Federation artifact.",
      {
        entries: hits,
        ssrMode: ssrMode ?? null,
        experimentsTarget: config?.experiments?.target ?? null,
        viteTarget: config?.vite?.target ?? null,
        builds: (context.facts.builds ?? []).map((build) => ({
          id: build.id,
          target: build.target ?? null,
          targetKind: build.targetKind ?? null,
        })),
      },
      'Move `react-dom/server` (and `react-dom/server.*`) behind an SSR/server boundary, or set `ssrMode: "node"` / `experiments.target: "node"` when this build is server-only. Set `rules["artifact/react-dom-server-in-web"]` to `"off"` when intentional.',
      findingDetails(FINDING_DETAILS_SCHEMAS.ARTIFACT, { entries: hits }),
    );
  }),
  createRule("bridge/react-version-entry-prefer", "warning", (context) => {
    if (!isReactBridgeProject(context.facts)) return;
    const entry = reactBridgeEntryMajor(context.facts);
    if (entry !== "bare") return;
    const reactMajor = detectedReactMajor(context.facts);
    if (reactMajor === undefined) return;
    const allowed = optionReactMajors(context.options);
    if (allowed && !allowed.includes(reactMajor)) return;
    report(
      context,
      `Prefer "@module-federation/bridge-react/v${reactMajor}" over the bare Bridge React entry when React ${reactMajor} is detected.`,
      { reactMajor, entry: "@module-federation/bridge-react" },
      `Import "@module-federation/bridge-react/v${reactMajor}" (or set rules["bridge/react-version-entry-prefer"] to "off").`,
    );
  }),
  createRule("bridge/react-dom-prefix-missing", "error", (context) => {
    if (!isReactBridgeProject(context.facts)) return;
    if (optionBoolean(context.options, "requireReactDomPrefix") === false) return;
    const entry = reactBridgeEntryMajor(context.facts);
    if (entry !== 18 && entry !== 19) return;
    if (hasReactDomPrefixShare(mf(context)?.shared)) return;
    report(
      context,
      `Bridge React v${entry} requires "react-dom/" (or "react-dom/client") in shared.`,
      {
        entry: `@module-federation/bridge-react/v${entry}`,
        sharedKeys: Object.keys(mf(context)?.shared ?? {}),
      },
      "Add `'react-dom/': { singleton: true }` (or `react-dom/client`) to `shared`, or set `requireReactDomPrefix: false`.",
    );
  }),
  createRule("bridge/lazy-plugin-unregistered", "error", (context) => {
    if (!isReactBridgeProject(context.facts)) return;
    if (optionBoolean(context.options, "requireRuntimePlugin") === false) return;
    if (hasBridgeReactPlugin(mf(context)?.runtimePlugins)) return;
    report(
      context,
      'Bridge React usage is missing "@module-federation/bridge-react/plugin" in runtimePlugins.',
      { runtimePlugins: mf(context)?.runtimePlugins ?? [] },
      'Add "@module-federation/bridge-react/plugin" to `runtimePlugins`, or set `requireRuntimePlugin: false`.',
    );
  }),
  createRule("bridge/router-implicit-enable", "info", (context) => {
    if (!isReactBridgeProject(context.facts)) return;
    if (isLocalDemo(context)) return;
    if (optionBoolean(context.options, "allowImplicitBridgeRouter") === true) return;
    const options = bridgeOptions(mf(context));
    if (options && typeof options.enableBridgeRouter === "boolean") return;
    report(
      context,
      "`bridge.enableBridgeRouter` is omitted; Rspack may auto-enable Bridge router.",
      { bridge: mf(context)?.bridge ?? null },
      "Set `bridge: { enableBridgeRouter: true }` (or `false`) explicitly, or allow demos with `allowImplicitBridgeRouter: true`.",
    );
  }),
  createRule("bridge/router-shared-conflict", "error", (context) => {
    if (!isReactBridgeProject(context.facts)) return;
    if (!isBridgeRouterEnabled(context.facts)) return;
    const shared = mf(context)?.shared;
    const keys = sharedReactRouterKeys(shared);
    if (keys.length === 0) return;
    report(
      context,
      "Bridge router is enabled while React Router is also declared in `shared`, which can duplicate router runtimes.",
      {
        enableBridgeRouter: bridgeOptions(mf(context))?.enableBridgeRouter ?? "implicit",
        sharedRouterKeys: keys,
      },
      "Remove `react-router` / `react-router-dom` from `shared`, or set `bridge.enableBridgeRouter: false` when sharing the router intentionally.",
    );
  }),
  createRule("bridge/react-version-entry-mismatch", "error", (context) => {
    if (!isReactBridgeProject(context.facts)) return;
    const entry = reactBridgeEntryMajor(context.facts);
    if (entry !== 18 && entry !== 19) return;
    const reactMajor = detectedReactMajor(context.facts);
    if (reactMajor === undefined) return;
    const allowed = optionReactMajors(context.options);
    if (allowed && !allowed.includes(reactMajor)) return;
    if (entry === reactMajor) return;
    report(
      context,
      `Bridge React entry "/v${entry}" does not match detected React ${reactMajor}.`,
      {
        entry: `@module-federation/bridge-react/v${entry}`,
        reactMajor,
      },
      `Import "@module-federation/bridge-react/v${reactMajor}" to match React ${reactMajor}, or set \`reactMajors\` / turn the rule \`"off"\`.`,
    );
  }),
  createRule("bridge/provider-shape-invalid", "error", async (context) => {
    if (!isReactBridgeProject(context.facts)) return;
    const files = context.facts.imports.sourceFiles ?? [];
    if (files.length === 0) return;
    for (const file of files) {
      const source = await readCollectedSource(context, file);
      if (source === undefined) continue;
      if (!source.includes("@module-federation/bridge-react")) continue;
      const problem = detectInvalidBridgeProviderShape(source);
      if (!problem) continue;
      report(
        context,
        `Bridge provider/consumer factory looks incomplete (${problem}).`,
        { file, problem },
        "Pass a complete options object to createRemoteAppComponent / createBridgeComponent (loader/module plus root component as needed).",
      );
      return;
    }
  }),
  createRule("bridge/ssr-server-entry-leak", "error", (context) => {
    if (!isReactBridgeProject(context.facts)) return;
    const ssrMode = optionSsrMode(context.options);
    if (!isNodeOrSsrTarget(context.facts, ssrMode)) return;
    if (ssrMode !== "node" && hasBridgeServerEntry(context.facts)) return;
    const leaks = browserBridgeReactEntries(context.facts);
    if (leaks.length === 0) return;
    report(
      context,
      "Browser-only Bridge React entry is referenced from a node/SSR build.",
      {
        entries: leaks,
        ssrMode: ssrMode ?? null,
        experimentsTarget: mf(context)?.experiments?.target ?? null,
        viteTarget: mf(context)?.vite?.target ?? null,
      },
      'Use the Bridge `/server` entry (or a node-safe Bridge import) in SSR/node builds, or set `ssrMode: "browser-only"` when this build is not SSR.',
    );
  }),
  createRule("bridge/missing-fallback-loading", "warning", async (context) => {
    if (!isReactBridgeProject(context.facts)) return;
    for (const file of context.facts.imports.sourceFiles ?? []) {
      const source = await readCollectedSource(context, file);
      if (source === undefined) continue;
      if (!/createRemoteAppComponent\s*\(/.test(source)) continue;
      if (/\bfallback\b/.test(source) && /\bloading\b/.test(source)) continue;
      report(
        context,
        "Bridge createRemoteAppComponent is missing fallback and/or loading UI.",
        { file },
        'Pass `fallback` and `loading` to createRemoteAppComponent, or set the rule to `"off"`.',
      );
      return;
    }
  }),
  createRule("bridge/consumer-api-manual", "warning", async (context) => {
    if (!isReactBridgeProject(context.facts)) return;
    if (sourceEvidenceIncomplete(context.facts)) return;
    const hasRemotes = Object.keys(mf(context)?.remotes ?? {}).length > 0;
    if (!hasRemotes && (context.facts.imports.remotes?.length ?? 0) === 0) return;
    let sawManual = false;
    let sawHelper = false;
    for (const file of context.facts.imports.sourceFiles ?? []) {
      const source = await readCollectedSource(context, file);
      if (source === undefined) continue;
      if (/\b(?:createRemoteAppComponent|createBridgeComponent|createBridge)\b/.test(source))
        sawHelper = true;
      if (/\bloadRemote\b/.test(source)) sawManual = true;
    }
    if (!sawManual || sawHelper) return;
    report(
      context,
      "React Bridge remotes appear to use manual `loadRemote` instead of Bridge consumer helpers.",
      {
        remotes: Object.keys(mf(context)?.remotes ?? {}),
        importRemotes: context.facts.imports.remotes ?? [],
      },
      'Prefer createRemoteAppComponent / createBridge from `@module-federation/bridge-react`, or set the rule to `"off"`.',
    );
  }),
  createRule("bridge/export-app-missing", "warning", (context) => {
    if (!isReactBridgeProject(context.facts)) return;
    const exposes = mf(context)?.exposes ?? {};
    const keys = Object.keys(exposes);
    if (keys.length === 0) return;
    const hasExportApp = keys.some(
      (key) => key === "./export-app" || key === "export-app" || key.endsWith("/export-app"),
    );
    if (hasExportApp) return;
    report(
      context,
      'Bridge producer exposes modules but is missing the conventional "./export-app" Bridge entry.',
      { exposeKeys: keys },
      'Add `"./export-app"` that returns Bridge `render`/`destroy` (createBridgeComponent), or set the rule to `"off"`.',
    );
  }),
  createRule("bridge/ssr-instanceid-hydration", "info", (context) => {
    if (!isReactBridgeProject(context.facts)) return;
    const ssrMode = optionSsrMode(context.options);
    if (!isNodeOrSsrTarget(context.facts, ssrMode)) return;
    const bridge = mf(context)?.bridge ?? {};
    if (typeof bridge.instanceId === "string" && bridge.instanceId.length > 0) return;
    report(
      context,
      "SSR Bridge builds should set a stable `bridge.instanceId` for hydration registry correlation.",
      { bridge },
      'Set `bridge: { instanceId: "..." }` for SSR hydration, or set `ssrMode: "browser-only"` / the rule to `"off"`.',
    );
  }),
  createRule("bridge/tanstack-router-conflict", "info", (context) => {
    if (!isReactBridgeProject(context.facts)) return;
    if (!isBridgeRouterEnabled(context.facts)) return;
    const signals = [
      ...Object.keys(context.facts.dependencies.declared),
      ...Object.keys(context.facts.dependencies.installed),
      ...(context.facts.imports.packages ?? []),
      ...Object.keys(mf(context)?.shared ?? {}),
    ];
    const tanstack = signals.filter(
      (name) => name === "@tanstack/react-router" || name.startsWith("@tanstack/react-router/"),
    );
    if (tanstack.length === 0) return;
    report(
      context,
      "Bridge router is enabled while `@tanstack/react-router` is also present; routing stacks may conflict.",
      { tanstack },
      'Disable Bridge router or isolate TanStack Router ownership, or set the rule to `"off"`.',
    );
  }),
  createRule("bridge/disable-alias-deprecated", "info", (context) => {
    if (!isReactBridgeProject(context.facts)) return;
    const options = bridgeOptions(mf(context));
    if (options?.disableAlias !== true) return;
    report(
      context,
      "`bridge.disableAlias` is deprecated; prefer an explicit `enableBridgeRouter` setting.",
      { bridge: mf(context)?.bridge ?? null },
      'Replace `disableAlias` with `enableBridgeRouter: false` (or true), or set the rule to `"off"`.',
    );
  }),
  createRule("bridge/vue-share-missing", "error", (context) => {
    if (!isVueBridgeProject(context.facts)) return;
    const shared = mf(context)?.shared ?? {};
    const missing: string[] = [];
    if (!hasSharedPackage(shared, "vue")) missing.push("vue");
    if (usesVueRouter(context.facts) && !hasSharedPackage(shared, "vue-router"))
      missing.push("vue-router");
    if (missing.length === 0) return;
    report(
      context,
      `Vue Bridge projects should share ${missing.map((name) => `\`${name}\``).join(" and ")}.`,
      { missing, sharedKeys: Object.keys(shared) },
      'Add the missing packages to `shared` (singleton recommended), or set the rule to `"off"`.',
    );
  }),
  createRule("bridge/vue-ssr-fresh-context", "warning", async (context) => {
    if (!isVueBridgeProject(context.facts)) return;
    if (sourceEvidenceIncomplete(context.facts)) return;
    const ssrMode = optionSsrMode(context.options);
    if (
      !isSsrNodeEnvApplicable(context.facts, ssrMode) &&
      !isNodeOrSsrTarget(context.facts, ssrMode)
    )
      return;
    const files = context.facts.imports.sourceFiles ?? [];
    if (files.length === 0) return;
    let sawBridge = false;
    let sawFresh = false;
    for (const file of files) {
      const source = await readCollectedSource(context, file);
      if (source === undefined) continue;
      if (
        !source.includes("@module-federation/bridge-vue3") &&
        !/\bcreateBridgeComponent\b/.test(source)
      )
        continue;
      sawBridge = true;
      if (hasVueBridgeSsrFreshContextHints(source)) sawFresh = true;
    }
    if (!sawBridge || sawFresh) return;
    report(
      context,
      "Vue Bridge SSR builds should create a fresh app/router/store context per request (or use documented hydration helpers).",
      { ssrMode: ssrMode ?? null },
      'Use per-request `createSSRApp` / router / store factories (or `provideBridgeHydrationRegistry` when available), set `ssrMode: "browser-only"` when not SSR, or turn the rule `"off"`.',
    );
  }),
  createRule("bridge/vue-server-entry", "warning", (context) => {
    if (!isVueBridgeProject(context.facts)) return;
    if (sourceEvidenceIncomplete(context.facts)) return;
    const ssrMode = optionSsrMode(context.options);
    if (
      !isSsrNodeEnvApplicable(context.facts, ssrMode) &&
      !isNodeOrSsrTarget(context.facts, ssrMode)
    )
      return;
    if (hasBridgeVueServerEntry(context.facts)) return;
    report(
      context,
      "Vue Bridge SSR builds should import the Bridge `/server` entry (or documented SSR helpers).",
      {
        ssrMode: ssrMode ?? null,
        entries: [
          ...(context.facts.imports.specifiers ?? []),
          ...(context.facts.imports.deepImports ?? []),
        ].filter((signal) => signal.startsWith("@module-federation/bridge-vue3")),
      },
      'Import `@module-federation/bridge-vue3/server` (or the documented SSR entry) for node builds, set `ssrMode: "browser-only"` when not SSR, or turn the rule `"off"`.',
    );
  }),
  createRule("bridge/vue-consumer-manual", "warning", async (context) => {
    if (!isVueBridgeProject(context.facts)) return;
    if (sourceEvidenceIncomplete(context.facts)) return;
    const hasRemotes = Object.keys(mf(context)?.remotes ?? {}).length > 0;
    if (!hasRemotes && (context.facts.imports.remotes?.length ?? 0) === 0) return;
    let sawManual = false;
    let sawHelper = false;
    for (const file of context.facts.imports.sourceFiles ?? []) {
      const source = await readCollectedSource(context, file);
      if (source === undefined) continue;
      if (/\b(?:createRemoteAppComponent|createBridgeComponent)\b/.test(source)) sawHelper = true;
      if (/\bloadRemote\b/.test(source)) sawManual = true;
    }
    if (!sawManual || sawHelper) return;
    report(
      context,
      "Vue Bridge remotes appear to use manual `loadRemote` instead of Bridge consumer helpers.",
      {
        remotes: Object.keys(mf(context)?.remotes ?? {}),
        importRemotes: context.facts.imports.remotes ?? [],
      },
      'Prefer createRemoteAppComponent from `@module-federation/bridge-vue3`, or set the rule to `"off"`.',
    );
  }),
  createRule("ssr/node-remote-manifest", "error", (context) => {
    const ssrMode = optionSsrMode(context.options);
    if (!isSsrNodeEnvApplicable(context.facts, ssrMode)) return;
    const remotes = mf(context)?.remotes ?? {};
    const offenders = Object.entries(remotes).filter(
      ([, remote]) =>
        !isMfSsrFragmentRemoteEntry(remote.entry) && isBrowserOnlyManifestRemoteEntry(remote.entry),
    );
    if (offenders.length === 0) return;
    report(
      context,
      "Node/SSR remotes point at a browser `mf-manifest.json` instead of an SSR/env-specific manifest path.",
      {
        remotes: Object.fromEntries(offenders.map(([name, remote]) => [name, remote.entry])),
        ssrMode: ssrMode ?? null,
      },
      'Point node/SSR remotes at `/ssr/mf-manifest.json` (or another env-specific manifest), set `ssrMode: "browser-only"` when not SSR, or turn the rule `"off"`.',
    );
  }),
  createRule("ssr/node-runtime-plugin-missing", "error", (context) => {
    const ssrMode = optionSsrMode(context.options);
    if (!isSsrNodeEnvApplicable(context.facts, ssrMode)) return;
    const runtimePlugins = mf(context)?.runtimePlugins ?? [];
    if (hasNodeRuntimePlugin(runtimePlugins)) return;
    report(
      context,
      `Node/SSR Module Federation builds should include "${NODE_RUNTIME_PLUGIN}" in runtimePlugins.`,
      { runtimePlugins, ssrMode: ssrMode ?? null },
      `Add "${NODE_RUNTIME_PLUGIN}" to \`runtimePlugins\`, set \`ssrMode: "browser-only"\` when not SSR, or turn the rule \`"off"\`.`,
    );
  }),
  createRule("ssr/node-library-dts", "warning", (context) => {
    const ssrMode = optionSsrMode(context.options);
    if (!isSsrNodeEnvApplicable(context.facts, ssrMode)) return;
    const config = mf(context);
    const problems = nodeLibraryDtsProblems(config);
    if (problems.length === 0) return;
    report(
      context,
      "Node/SSR producers should use a commonjs-like `library.type` and typically disable `dts`.",
      {
        problems,
        libraryType: config?.library?.type ?? null,
        dtsEnabled: config?.dts?.enabled ?? null,
        ssrMode: ssrMode ?? null,
      },
      'Set `library: { type: "commonjs-module" }` (or another commonjs-like type) and `dts: false` for node/SSR producers, set `ssrMode: "browser-only"` when not SSR, or turn the rule `"off"`.',
    );
  }),
  createRule("ssr/remote-entry-target-mismatch", "error", (context) => {
    const ssrMode = optionSsrMode(context.options);
    const consumer = consumerRemoteTargetKind(context.facts, ssrMode);
    if (!consumer) return;
    const remotes = mf(context)?.remotes ?? {};
    const offenders = Object.entries(remotes).flatMap(([name, remote]) => {
      if (isMfSsrFragmentRemoteEntry(remote.entry)) return [];
      const impliedTarget = remoteEntryImpliedTarget(remote.entry);
      if (!impliedTarget || impliedTarget === consumer) return [];
      return [{ name, entry: remote.entry, impliedTarget }];
    });
    if (offenders.length === 0) return;
    const browserPointingAtSsr = consumer === "web";
    report(
      context,
      browserPointingAtSsr
        ? "Browser remotes point at an SSR remoteEntry (or SSR-specific path) instead of the client container."
        : "Node/SSR remotes point at a browser remoteEntry instead of an SSR-suffixed entry.",
      {
        consumerTarget: consumer,
        remotes: Object.fromEntries(
          offenders.map((item) => [
            item.name,
            { entry: item.entry, impliedTarget: item.impliedTarget },
          ]),
        ),
        ssrMode: ssrMode ?? null,
      },
      browserPointingAtSsr
        ? 'Point browser remotes at `remoteEntry.js` (or the client `mf-manifest.json`), not `remoteEntry.ssr.js` / `/ssr/` paths. Set `ssrMode: "node"` when this build is server-only, or turn the rule `"off"`.'
        : 'Point node/SSR remotes at `remoteEntry.ssr.js` (or `/ssr/...`). Set `ssrMode: "browser-only"` when not SSR, or turn the rule `"off"`.',
    );
  }),
  createRule("runtime-plugins/invalid-factory", "warning", (context) => {
    for (const item of context.facts.runtimePluginContracts ?? []) {
      if (item.kind !== "invalid-factory") continue;
      const message =
        item.reason === "missing-name"
          ? `Runtime plugin "${item.plugin}" does not expose a usable plugin \`name\` (silent no-op risk).`
          : item.reason === "non-factory-export"
            ? `Runtime plugin "${item.plugin}" default export is not a plugin factory.`
            : `Runtime plugin "${item.plugin}" does not export a usable plugin factory.`;
      report(
        context,
        message,
        {
          plugin: item.plugin,
          reason: item.reason,
          ...(item.file ? { file: item.file } : {}),
        },
        "Export a factory (or plugin object) that returns `{ name, ...hooks }`. Suppress via rules when the module is intentionally opaque.",
      );
    }
  }),
  createRule("runtime-plugins/create-script-cors-parity", "warning", (context) => {
    for (const item of context.facts.runtimePluginContracts ?? []) {
      if (item.kind !== "cors-parity" || item.confidence !== "clear") continue;
      const message =
        item.reason === "cors-mismatch"
          ? `Runtime plugin "${item.plugin}" sets CORS on createScript but createLink lacks matching CORS attributes.`
          : `Runtime plugin "${item.plugin}" customizes createScript with CORS but does not define createLink (preload/cache key mismatch risk).`;
      report(
        context,
        message,
        {
          plugin: item.plugin,
          reason: item.reason,
          confidence: item.confidence,
          ...(item.file ? { file: item.file } : {}),
        },
        "Mirror crossorigin/credentials on createLink (and keep fetch credentials consistent). See Module Federation runtime troubleshooting for CORS preload parity.",
      );
    }
  }),
  createRule("runtime-plugins/create-script-without-link", "info", (context) => {
    for (const item of context.facts.runtimePluginContracts ?? []) {
      if (item.kind !== "cors-parity" || item.confidence !== "heuristic") continue;
      report(
        context,
        `Runtime plugin "${item.plugin}" defines createScript without createLink; preload and load cache keys may diverge.`,
        {
          plugin: item.plugin,
          reason: item.reason,
          confidence: item.confidence,
          ...(item.file ? { file: item.file } : {}),
        },
        "Add a matching createLink hook when preloadRemote or link-based loading is used. Suppress via rules when preload is unused.",
      );
    }
  }),
];

function optionReactMajors(options: Record<string, unknown>): Array<18 | 19> | undefined {
  const value = options.reactMajors;
  if (!Array.isArray(value)) return undefined;
  const majors = value.filter((item): item is 18 | 19 => item === 18 || item === 19);
  return majors.length > 0 ? majors : undefined;
}

export const federationRuleMeta = [
  {
    id: "federation/name-conflict",
    severity: "error",
    ...ruleGuidance["federation/name-conflict"]!,
  },
  {
    id: "federation/version-conflict",
    severity: "error",
    ...ruleGuidance["federation/version-conflict"]!,
  },
  {
    id: "federation/share-scope-mismatch",
    severity: "error",
    ...ruleGuidance["federation/share-scope-mismatch"]!,
  },
  {
    id: "federation/share-strategy-mismatch",
    severity: "warning",
    ...ruleGuidance["federation/share-strategy-mismatch"]!,
  },
  {
    id: "federation/circular-remote-graph",
    severity: "warning",
    ...ruleGuidance["federation/circular-remote-graph"]!,
  },
  {
    id: "federation/missing-provider",
    severity: "error",
    ...ruleGuidance["federation/missing-provider"]!,
  },
  {
    id: "federation/host-gaps",
    severity: "warning",
    ...ruleGuidance["federation/host-gaps"]!,
  },
  {
    id: "federation/ghost-shares",
    severity: "info",
    ...ruleGuidance["federation/ghost-shares"]!,
  },
  {
    id: "shared/singleton-mismatch",
    severity: "warning",
    ...ruleGuidance["shared/singleton-mismatch"]!,
  },
  {
    id: "federation/vite-webpack-nonsingleton-share",
    severity: "error",
    ...ruleGuidance["federation/vite-webpack-nonsingleton-share"]!,
  },
  {
    id: "federation/external-runtime-provider-missing",
    severity: "error",
    ...ruleGuidance["federation/external-runtime-provider-missing"]!,
  },
] as const;

export const runtimeRuleMeta = [
  {
    id: "runtime/remote-load-failed",
    severity: "error",
    ...ruleGuidance["runtime/remote-load-failed"]!,
  },
  {
    id: "runtime/init-failed",
    severity: "error",
    ...ruleGuidance["runtime/init-failed"]!,
  },
  {
    id: "runtime/shared-mismatch",
    severity: "error",
    ...ruleGuidance["runtime/shared-mismatch"]!,
  },
  {
    id: "runtime/remote-unknown",
    severity: "warning",
    ...ruleGuidance["runtime/remote-unknown"]!,
  },
  {
    id: "runtime/error-correlated",
    severity: "error",
    ...ruleGuidance["runtime/error-correlated"]!,
  },
  {
    id: "runtime/bridge-rerender",
    severity: "info",
    ...ruleGuidance["runtime/bridge-rerender"]!,
  },
  {
    id: "runtime/bridge-route-fanout",
    severity: "info",
    ...ruleGuidance["runtime/bridge-route-fanout"]!,
  },
] as const;

function catalogRuleMeta(
  rule: (typeof federationRuleMeta)[number] | (typeof runtimeRuleMeta)[number],
): RuleMeta {
  return {
    id: rule.id,
    defaultSeverity: rule.severity,
    supportedBundlers: supportedBundlersFromInventory(rule.id),
    documentation: `/rules/${rule.id}`,
    category: rule.category,
    impact: rule.impact,
    fix: rule.fix,
    sources: rule.sources,
  };
}

/** Built-in + federation + runtime catalog for `mfdoctor rules`. */
export function ruleCatalog(): RuleMeta[] {
  const catalog: RuleMeta[] = [
    ...builtInRules.map((rule) => rule.meta),
    ...federationRuleMeta.map(catalogRuleMeta),
    ...runtimeRuleMeta.map(catalogRuleMeta),
  ];
  catalog.sort((left, right) => left.id.localeCompare(right.id));
  return catalog;
}
