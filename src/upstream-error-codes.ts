/**
 * Stable Module Federation error codes published by `@module-federation/error-codes`,
 * with the upstream meaning and the fix documented in the troubleshooting guide.
 *
 * `fixtures/upstream-baseline.json` records the upstream commit this catalog was
 * checked against; `vp run upstream:check` reports codes that are missing here.
 */
export interface UpstreamErrorCode {
  /** Upstream description (`runtimeDescMap` in `@module-federation/error-codes`). */
  summary: string;
  /** Remediation condensed from the upstream troubleshooting guide. */
  fix: string;
}

const RUNTIME_GUIDE = "https://module-federation.io/guide/troubleshooting/runtime";

const RUNTIME_ERROR_CODES: Readonly<Record<string, UpstreamErrorCode>> = {
  "RUNTIME-001": {
    summary: "Failed to get remoteEntry exports.",
    fix: 'Check the remoteEntry URL (or the manifest `publicPath` and `remoteEntry.name`), set `type: "module"` for ESM remotes, and remove `optimization.runtimeChunk` from Rspack producers.',
  },
  "RUNTIME-002": {
    summary: 'The remote entry interface does not contain "init".',
    fix: "Check that nothing else on the page already owns the producer's global `name`, rename the producer if it does, and remove `optimization.runtimeChunk` from Rspack producers.",
  },
  "RUNTIME-003": {
    summary: "Failed to get manifest.",
    fix: "Open the manifest URL directly, then check its status and CORS headers for the consumer origin.",
  },
  "RUNTIME-004": {
    summary: "Failed to locate remote.",
    fix: "Register the producer in the consumer, request it by its configured name or alias, and check any `beforeRequest` hook returns its arguments.",
  },
  "RUNTIME-005": {
    summary: "Invalid loadShareSync function call from bundler runtime.",
    fix: "Add an async entry (`import('./bootstrap')` or `experiments.asyncStartup`), or set `eager: true` on the shared package.",
  },
  "RUNTIME-006": {
    summary: "Invalid loadShareSync function call from runtime.",
    fix: "Call `loadShare` instead of `loadShareSync`, or provide `lib` for the shared package.",
  },
  "RUNTIME-007": {
    summary: "Failed to get remote snapshot.",
    fix: "Use a resource URL as the remote entry, or check the deployment platform delivers the snapshot for this remote version.",
  },
  "RUNTIME-008": {
    summary: "Failed to load script resources.",
    fix: "For `ScriptNetworkError`, check the script URL, CORS, and CDN availability. For `ScriptExecutionError`, fix the exception the producer entry throws while it runs.",
  },
  "RUNTIME-009": {
    summary: "Please call createInstance first.",
    fix: "Create the runtime instance with `createInstance`, or use the build plugin, before calling the runtime API.",
  },
  "RUNTIME-010": {
    summary: "The name option cannot be changed after initialization.",
    fix: "Keep the original `name` in `initOptions`, or call `createInstance` for an instance with another name.",
  },
  "RUNTIME-011": {
    summary: "The remoteEntry URL is missing from the remote snapshot.",
    fix: "Check that the producer manifest or snapshot has `metaData.remoteEntry`, then rebuild and redeploy the producer.",
  },
  "RUNTIME-012": {
    summary: "The getter for the shared module is not a function.",
    fix: "Make a host provide the package that sets `import: false`, or remove `import: false` to restore the local fallback.",
  },
  "RUNTIME-013": {
    summary: "The manifest is not a valid Module Federation manifest.",
    fix: "Check that the URL returns the producer manifest with `metaData`, `exposes`, and `shared`, and that no gateway rewrites the response.",
  },
  "RUNTIME-014": {
    summary: "The remote does not expose the requested module.",
    fix: "Match the requested expose to the producer `exposes` key, including the `./` prefix and letter case, and redeploy a stale producer.",
  },
  "RUNTIME-015": {
    summary: "Remote container initialization failed.",
    fix: "Read the original error, then align `shareScope`, `singleton`, `strictVersion`, `requiredVersion`, and `eager` between host and producer, and check the remote `type` and global name.",
  },
};

export const UPSTREAM_RUNTIME_ERROR_CODES: readonly string[] = Object.keys(RUNTIME_ERROR_CODES);

/** Upstream meaning, fix, and guide link for a runtime code; unknown codes return undefined. */
export function upstreamRuntimeError(
  code: string,
): (UpstreamErrorCode & { code: string; documentation: string }) | undefined {
  const normalized = code.toUpperCase();
  if (!Object.hasOwn(RUNTIME_ERROR_CODES, normalized)) return undefined;
  return {
    code: normalized,
    ...RUNTIME_ERROR_CODES[normalized]!,
    documentation: `${RUNTIME_GUIDE}#${normalized.toLowerCase()}`,
  };
}
