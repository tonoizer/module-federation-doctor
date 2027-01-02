# @tonoizer/mfdoctor

## 2.1.1

### Patch Changes

- 49fe4ac: Point the published AGENTS.md contributor section at the canonical `.agents/skills` copies of the repository skills, with Cursor and Claude Code reading those skills through directory symlinks.
- 0dac49e: Point the published AGENTS.md contributor section at the repository design-principles, project-goals, and empirical-research skills.
- a05ec0c: Keep the published AGENTS.md and mfdoctor skill aligned, and document the contributor gate in the same playbook.

## 2.1.0

### Minor Changes

- f62f8a9: Match diagnostics to Module Federation 2.9.7 and `@module-federation/vite` 1.26.3.
  
  Add `vite/css-code-split-exposes`, `shared/react-family-mismatch`, and `config/nextjs-integration-removed`. `runtime/error-correlated` now explains `RUNTIME-001` to `RUNTIME-015` with the upstream meaning and fix.
  
  Stop false errors: shared items and remotes inherit the plugin-level `shareScope`, `config/external-runtime-with-exposes` allows Vite plugin 1.22.0 and newer, and `artifact/remote-entry-missing` and `doctor/partial-analysis` no longer expect a remote entry or stats file from Vite `experiments.hostProvidesAllShared`. Read `dev.remoteHmr` and expose `layer` and `cssInjection`. `vite/ignore-origin` now reports the option as deprecated and without effect.
- 95fbbee: Make the build adapters work without repeated options and in more build setups.
  
  - Rsbuild: read the federation options from `@module-federation/rsbuild-plugin`, Rsbuild's `moduleFederation.options`, or `tools.rspack`.
  - Vite: read normalized `@module-federation/vite` options correctly, so upstream defaults no longer cause false findings such as `config/filename-invalid`.
  - Vite: join the client and server environments of an app build into one report instead of overwriting the client result.
  - Nuxt: support `builder: "rspack"`, and print client and server findings once.
  - Watch mode: keep the watcher running after a policy failure, and print unchanged findings as one line.
  - Find manifest and stats files with a custom `manifest.fileName`.
  - webpack and Rspack dev servers: read the manifest and stats from the in-memory output, so `serve` no longer reports a false `doctor/partial-analysis` or uses a stale file from `dist`.

### Patch Changes

- 1546610: Scan sources and start up faster. Source files are parsed off the main thread, and the AST is only walked when a file uses `require()` or the federation runtime API. The CLI loads analysis modules per command, and evidence schemas compile on first use. Findings and reports are unchanged.
- d61299f: Fix the CLI doing nothing and exiting 0 when npm runs it through its `node_modules/.bin` symlink. CI gates that install mfdoctor with npm now report real results.
  
  - Read the array and mixed forms of `exposes`, `remotes`, and `shared`, and take a remote's name from the `name@entry` shorthand so aliased remotes match their producer.
  - Treat `shared: { react: "react" }` as a module request, not a version.
  - Stop reporting `promise new Promise(...)` remotes as invalid entries, and check scoped remotes such as `@acme/cart@http://...` for plain HTTP.
  - Keep package, expose, and remote names such as `js-cookie` in `project.json` instead of redacting their values.
  - Strip the project root only where it is a whole path, so remote URLs such as `https://cdn.example.com/app/` stay intact.
  - `probe` and `compare`: apply the timeout to the response body, join the remote entry path and name, report `publicPath: "auto"` as is, and block `[::]`.
  - Give every SARIF result a location so GitHub code scanning displays it.
  - Point the `capabilities` pinning hint at a tag that exists.
  - Stop `baseline update` from duplicating fingerprint-only entries, and reject empty `--baseline=` and `--out=` values.
- 4b624ed: Update `semver` to 7.8.6, which fixes a denial-of-service advisory (GHSA-rfgr-cjwv-66j6) that `npm audit` reported for every project that installs mfdoctor. Update `oxc-parser` to 0.163.0 and `unplugin` to 3.8.0.
- 8d0f517: Refresh the Vite compatibility fixtures and keep Vite+ aligned with its bundled
  Vite core. Run the CommonJS and multi-instance compatibility cells on patched
  Vite 6 rather than the unpatched Vite 5 line. The adapter entry points are unchanged.

## 2.0.5

### Patch Changes

- 7799792: Redact signed URL query values (`sig`, `signature`) and free-text Bearer tokens. Parse `.mts` and `.cts` as TypeScript. Accept protocol-relative remote entries. Check shared subpath keys against the installed package version. List every applicable bundler on `ssr/remote-entry-target-mismatch`. Keep federation findings in `v2-preview`. Report incomplete adapter analysis separately from policy failure. Return exit `2` when runtime correlation is incomplete. Treat a SARIF report with omitted status as incomplete. Stop `--glob` from consuming the next flag. Include `evidence-inconclusive` in `RuleReasonCode`. Keep unreadable canonical config arrays opaque instead of empty.
- c06ae09: Report `federation/version-conflict` when a consumer range is unsatisfied even if that project has no installed version, and treat `workspace:` requiredVersion prefixes the same way as project-level shared version checks.
- da5cfdd: Stop scheduling queued analysis work after a worker fails, while preserving the original error and the order of successful results.
- 680aaf3: Drop the empty `builds[].capabilities.patternProperties` object from the published project schema. The field already rejected unknown keys through `additionalProperties: false`.

  Stop listing an unused `moduleFederation` evidence read on `config/split-chunks-mf-runtime`. The rule judges observed splitChunks facts and does not inspect Module Federation config.

## 2.0.4

### Patch Changes

- 4642782: Print structured CLI errors with capabilities error codes and concrete `fix:` / `next:` remediations. Terminal next-action lines and plugin policy failures now point at `mfdoctor prompt --finding <ruleId>`.
- 4a7f1e8: Attach per-rule how-to-fix suggestions on findings, SARIF (`help.text`, `properties.fix`, incomplete-reason remediations), diagnostics dumps, and plugin incomplete failures. Engine stderr stays quiet when a failure report was already written.
- 6298a60: Parse manifest `metaData.ssrRemoteEntry` and report `artifact/manifest-ssr-remote-entry-missing` (warning) when that SSR entry was advertised but not present in any collected emit/output. Split client/server builds stay quiet when the doctor collected the server asset. `artifact/manifest-remote-entry-missing` still only checks the client `remoteEntry`.
- e18317f: Report `federation/vite-webpack-nonsingleton-share` when a Vite container's emitted `@module-federation/vite` version is in `[1.22.0, 1.23.4)` and a webpack/rspack/enhanced peer shares the same package as a non-singleton. That combination crashes Vite remote `loadShare` with RUNTIME-015 on reload (https://github.com/module-federation/vite/issues/1429). Unknown plugin version or missing peer evidence stays quiet. Upgrade `@module-federation/vite` to >=1.23.4.

## 2.0.3

### Patch Changes

- b7aa69e: Normalize the product brand to lowercase `mfdoctor` across CLI output, documentation, integrations, schemas, fixtures, and release metadata without changing the package name, CLI command, or public API identifiers.

## 2.0.2

### Patch Changes

- 575e130: Pin manifest probe and compare requests to their validated DNS addresses to
  prevent public hostnames from rebinding to restricted networks between policy
  checks and socket connection.

## 2.0.1

### Patch Changes

- 8469777: Align terminal policy, completeness, and actionable health output with analysis results.
- 90e208b: Keep the CLI release contract and packaged agent playbooks in sync.
- cfd7c64: Add an opt-in strict completeness gate that fails incomplete analysis while preserving default exit semantics.
- cfd7c64: Validate workspace evidence freshness and analysis benchmark scales, and treat name@url remotes as external instead of local missing participants.

## 2.0.0

### Major Changes

- 0ac5abb: Stop exporting the empty V1 closeout `RULE_COMPATIBILITY_EXCEPTIONS` list and `RuleCompatibilityException` type from `@tonoizer/mfdoctor`. Every current built-in stays `migrated`; closeout tests still prove that without a public empty array. This is a breaking change for anyone who imported those symbols from the public package root.
- 1e0f5c3: Stop re-exporting finding-lineage and governance-waiver helpers (`createFindingLineage`, `defineGovernanceWaiver`, history diffs, and related types) from the `@tonoizer/mfdoctor` root entry. The modules and JSON Schema contracts remain in source for tests and library consumers; the CLI, including `mfdoctor baseline`, is unchanged. This is a breaking change for anyone who imported those symbols from the public package root.
- 118b266: Stop re-exporting unused identity factories (`createOrganizationIdentity`, `createIdentity`, `canonicalIdentityKey`, and the other per-kind helpers) from the `@tonoizer/mfdoctor` root entry. Keep `createApplicationIdentity`, `unknownIdentity`, `IDENTITY_SCHEMA_VERSION`, and `IdentityValidationError` plus the runtime-identity types used by the engine/CLI path. Remaining factories stay in `src/identity.ts` for tests. This is a breaking change for anyone who imported the dropped symbols from the public package root.
- ed8a150: Stop re-exporting unused capability-pack helpers (`queryCapability`, `resolveCapabilityPack`, `BUILT_IN_CAPABILITY_PACKS`, and related types) from the `@tonoizer/mfdoctor` root entry. The tables remain in source for review and unit tests; the engine, CLI, and adapters never queried them. This is a breaking change for anyone who imported those symbols from the public package root.
- 9cf0dd8: Stop re-exporting migrated rule-group id arrays (`MIGRATED_GROUP1_*` … `MIGRATED_GROUP6_RULE_IDS`) from the `@tonoizer/mfdoctor` root entry. The arrays remain in `src/rule-inventory.ts` for evidence bridges and tests. This is a breaking change for anyone who imported those symbols from the public package root.

### Minor Changes

- b163c7b: Add `config/alias-share-bypass` to warn when webpack/rspack/rsbuild `resolve.alias` object entries overlap Module Federation `shared` keys. Function aliases stay unknown. Vite keeps `vite/alias-share-bypass`.
- 075b009: Add `artifact/react-dom-server-in-web` to flag `react-dom/server` (and server entry variants) landing in web/client Module Federation artifacts.
- 266449d: Add `config/async-boundary-missing` to flag host sync entries that import non-eager shared packages (RUNTIME-005).
- ad25374: Add `config/async-startup-rspack-version` to warn when `experiments.asyncStartup` is enabled on Rspack ≤ 1.7.4.
- fdeb8c9: Extend `mfdoctor capabilities` with agent-facing nonGoals, completeness, githubAction, networkPolicy, and a bundler matrix derived from `fixtures/compatibility-matrix.json`.
- 3010ade: Add `mfdoctor compare` to diff deployed Module Federation manifests for name, exposes, shared, publicPath, and remoteEntry using the same probe network safety, with JSON and SARIF output.
- 3380d93: Add `config/copied-webpack-options-on-vite` to flag webpack-only ModuleFederationPlugin options pasted onto a Vite federation config.
- 600aa2d: Allow `--diagnostics-dir` dumps to include more than the default top-3 agent prompts via `--diagnostics-prompts` / `diagnosticsPromptLimit` / `MFDOCTOR_DIAGNOSTICS_PROMPTS`, hard-capped at 25. Terminal top-3 output is unchanged.
- 216fcb7: Add `config/hashed-remote-filename` to warn when webpack/rspack Module Federation `filename` (or observed `output.filename` when the container name is unset) uses `[hash]` / `[contenthash]` templates that break stable remote URLs.
- e8d4dd0: Add `config/js-remote-without-type-urls` to warn when a host consumes types from a direct `.js` remote without `dts.consumeTypes.remoteTypeUrls`. Manifest remotes skip.
- 576d0b5: Warn when Rspack declares leftover `@module-federation/rspack` without `@module-federation/enhanced`, or mixed with it. Enhanced-only stays quiet.
- 7d8a087: Add `config/nested-producer-dts-extract` to warn when a nested remote producer leaves `dts.generateTypes.extractRemoteTypes` off.
- 4b3c96a: Promote `shared/prefix-share-recommended` to error for React and React DOM deep imports, and stop allowlisting `react/jsx-runtime` and `react-dom/client` by default so singleton/version crashes fail CI instead of staying silent.
- c40c810: Preserve unknown expose object keys through normalize and canonical unknown fields. Confirmed SDK `ExposesConfig` remains `import` and `name`; extra keys are not treated as a hide API for `config/expose-key-invalid`.
- 575c1de: Remove unused deprecated `doctor` aliases from the Vite, Rspack, Rsbuild, Webpack, and Modern.js adapters. Use the idiomatic factories (`federationDoctor`, `moduleFederationDoctorPlugin`, `pluginModuleFederationDoctor`, `ModuleFederationDoctorPlugin`) instead.
- 436b023: Remove unused deprecated Nuxt adapter aliases (`nuxtDoctor`, `federationDoctorNuxt`). Use `createNuxtDoctorModule` or the default `moduleFederationDoctor` export instead.
- 8ac5eeb: Remove the deprecated webpack adapter alias `moduleFederationDoctorPlugin`. Import `ModuleFederationDoctorPlugin` from `@tonoizer/mfdoctor/webpack` instead. The Rspack and Modern.js entries still export `moduleFederationDoctorPlugin` as their canonical factory.
- 839737d: Add `config/shared-externals-conflict` to warn when a shared package is also listed in public bundler `externals` (webpack, rspack, rsbuild, modern).
- cfbab11: Preserve Enhanced `shared[pkg].packagePath` through normalize and add `shared/package-path-missing` when the path is absent on disk.
- 6acecde: Warn when webpack/Rspack/Rsbuild `splitChunks` cacheGroups target Module Federation runtime chunks (`config/split-chunks-mf-runtime`).
- dfb1f1e: Collect public `source.transformImport` library names from the Modern.js and Rsbuild adapters so `config/transform-import-share-conflict` can fire on antd/arco-style overlaps instead of skipping when facts are unknown. Function-form transformImport is not invoked.
- 2623b9c: Add `vite/virtual-module-dir` and `vite/ignore-origin` to warn on slashed Vite virtual folders and `ignoreOrigin` without a tested `server.origin`.

### Patch Changes

- f3c5d6b: Write JSON, SARIF, and project report files atomically (temp file then rename) so a crash never leaves a truncated final path.
- 31a7be4: Hide agent fix prompts in CI by default (standard CI env vars / `mode: "ci"`). Local runs still print them; opt in with `--prompt` or dump via `--diagnostics-dir`.
- 569cd5f: Add additive `report.status` with stable `incompleteReasons[]` codes (`missing-emit`, `partial-bundler`, `probe-skipped`, `evidence-unknown`). Complete runs use an empty list. Does not change rule evaluation or exit codes.
- 0b3928c: Document the remaining Modern.js App Tools CI blocker: current `@modern-js/app-tools` releases fail this repo's `trustPolicy: no-downgrade` (last provenance-attested stable is `2.63.3`). Matrix status stays **partial**; the in-repo cell remains the Rspack-under-the-hood smoke.
- 9a35d9e: Add `config/rsbuild-mf-api-generation` to flag Rsbuild Module Federation 1.5 vs `@module-federation/rsbuild-plugin` v2 option mismatches that break generate/runtime.
- 7c33ea8: Do not default omitted `shareStrategy` to `version-first` when comparing federation hosts. Omitted vs omitted stays quiet; omitted vs an explicit strategy is a mismatch. Single-project version-first rules still use the runtime default.
- 0680431: Tighten reliability/shared-import-false vs federation/missing-provider so workspace provider presence and absence map to one attributable finding.
- b23c9b0: Add `shared/subpath-version-unresolved` for Vite prefix/subpath shared keys whose provider version did not resolve from the parent package.
- a047afa: Ship AGENTS.md and skills/mfdoctor playbook in the published package so installed agents get the capabilities → check → prompt → rebuild loop.
- 283f690: Drive `supportedBundlers` in the rule catalog and engine from inventory adapters so Vite-only rules report `["vite"]` from `mfdoctor rules`. Shared rules still run when bundler detection is `unknown`.
- 9347212: Pin workspace-federation-gate docs to a release tag, require or install the mfdoctor CLI in the Action, and fail loudly when SARIF upload lacks `security-events`.

## 1.1.0

### Minor Changes

- 87d3483: Add an opt-in build/artifact/deployment correlation contract with explicit environment links and validated redeploy/rollback relationships.
- 1344775: Add opt-in finding lineage and offline history contracts with stable semantic IDs, separate occurrence IDs, and comparable-evidence diff states.
- 6bee730: Add additive governance waiver validation, scope-aware expiry, injected-clock evaluation, and auditable conflict decisions without changing V1 baselines.
- 2f777a4: Add additive semantic identity correlation, scoped capability edges, and deterministic coverage summaries. Existing V1 reports, fingerprints, CLI output, and exit behavior are unchanged.
- 1768d74: Add additive portable identity governance rules and deterministic ownership resolution with explicit scope, precedence, conflict, and incomplete-evidence handling. Existing V1 reports, fingerprints, CLI output, and exit behavior are unchanged.
- 5639ad8: Add an explicitly approved, read-only browser transport connector for existing Observability and DevTools exports.
- a801a6c: Add safe offline adapters for existing Observability, DevTools, app-owned, and Node/SSR runtime exports.
- 024f3d2: Add a read-only, allowlisted fallback projection for runtime snapshots and runtime-instance state.
- 7465d0b: Add bounded, redacted network and runtime-error fallback metadata with exact and candidate relation semantics, plus atomic validated JSON handoff.
- 1768d74: Add an opt-in runtime identity projection contract for sanitized runtime captures, including explicit realm/instance boundaries, unknown-state preservation, and a published JSON Schema.
- 5d22469: Add an additive semantic graph/query bridge for mixed V1 project facts and V2 identity capability edges while preserving the existing V1 UI graph projection.
- 0d08d91: Add an additive V1 suppression projection that preserves baseline matching while recording governed-waiver provenance and policy relevance.

### Patch Changes

- 921a0a2: Add a machine-readable `mfdoctor capabilities` contract and verify the packed-package repair loop for agent diagnostics.
- c86f3d8: Make README images and documentation links render correctly from the npm package.

## 1.0.0

### Major Changes

- b9e2fa4: Publish the first independently maintained MFDoctor v1 package,
  with staged OIDC releases and public GitHub Pages rule documentation.

### Minor Changes

- b187624: Add copyable agent fix prompts (top-3 terminal handoff, `mfdoctor prompt`,
  and root-contained `--diagnostics-dir` dumps).
- 2ddabab: Add `performance/asset-budget` with overrideable remote entry, shared, and expose size defaults.
- 5a54b5b: Add production diagnostics for Module Federation config, runtime modes,
  manifests, shared modules, and Vite-specific behavior. Add cross-project checks,
  terminal/JSON/SARIF reports, a guarded deployed-manifest probe, richer docs, and
  full Vite, Rspack, and Rsbuild integration coverage.
- d582448: Add a public canonical Module Federation config boundary that preserves collection order, fallback arrays, tuples, false values, extensions, and opaque dynamic values without applying adapter defaults.
- f8c22e6: Add public version-aware capability-pack definitions and queries for the Module Federation core contract.
- ed0a859: Add explicit `demo` and `production` policy overlays for selected recommendation
  nudges. Existing defaults and correctness severities stay unchanged.
- c19b199: Complete v1 dynamic-import analysis: resolve string-literal `import()` /
  `loadRemote` / `loadShare*` / `registerRemotes` patterns, merge opt-in runtime
  trace and manifest remote hints into import facts, prefer
  `doctor/partial-analysis` over false `shared/unused` certainty, and document the
  supported completeness bar.
- 4a69d30: Add the pinned Enhanced Webpack browser capability pack for the reviewed Module Federation core contract.
- b1b7d17: Add the public evidence-aware rule contract, typed evaluation outcomes,
  confidence helpers, and the built-in rule migration inventory.
- 7da740e: Add the smallest evidence-aware rule runner bridge with immutable evidence views, honest unknown/not-applicable states, stable evaluation IDs, and engine-error isolation.
- 8ef3d13: Add deterministic, redacted v1 parity comparison and drift-ledger validation helpers for evidence v2 rollout work.
- e8f5b49: Add the public Evidence Protocol v2 types, schema, deterministic ID helpers,
  redaction rules, and four-outcome evaluation vocabulary. Existing v1 output
  formats remain unchanged.
- 482c44c: Add the internal scoped evidence v2 rollout controller. It defaults to the legacy v1 path, requires all release gates for `v2-compat`, and supports an emergency legacy rollback switch.
- 2b46c52: Keep all discovered manifest and stats files as deterministic artifact records, while preserving the legacy first-artifact compatibility view. MFDoctor options can provide custom artifact names to bound discovery.
- fda3e88: Add fingerprint baselines and suppressions for incremental CI adoption
  (`mfdoctor baseline` generate/update/prune, `DoctorOptions.baseline`,
  suppressed findings in reports without failing policy by default).
- 92a17fd: Record exact Vite-family output assets and bounded artifact evidence from public build hooks.

  Uses an adapter-agnostic build-output seam so later collectors can reuse the same
  normalization path, and recovers Rolldown empty writeBundle cases with a bounded
  output-root scan marked partial.

- e4cdba0: Add the first-class Nuxt 3/4 adapter at `@tonoizer/mfdoctor/nuxt`,
  correct false-positive handling for framework and post-build evidence, and add
  the pinned green/red/nested compatibility matrix with Playwright smoke coverage
  for continuous integration.
- f256b7c: Add offline federation health score (`summary.score` / `scoreLabel`) with
  terminal footer and `--no-score` opt-out.
- 90d14e4: Add opt-in semantic identity types, deterministic identity keys, explicit unknown nodes, and a published identity schema for the v2 correlation contract.
- 0c68db4: Add top-level `demo` / `production` profile resolution plus bounded
  Observability and React prefix-share enablement recommendations. The default
  recommendations remain non-blocking for CI `failOn: "error"`.
- c74ec32: Add a Modern.js-oriented adapter (`@tonoizer/mfdoctor/modern`) that
  composes the same post-emit analysis as the public Rspack/Webpack adapters via
  `modifyBundlerChain`, with docs that keep direct Rspack and Rsbuild first-class.
  Matrix status is **partial** until a real `@modern-js/app-tools` CI smoke lands.
  The Modern.js entry exposes the `moduleFederationDoctorPlugin` factory.
- cd1f35d: Model multiple Module Federation plugin instances as stable, independently analyzed federation scopes across compiler diagnostics, emitted artifacts, build records, workspace findings, and UI graphs. Identical duplicate registrations remain actionable.
- ee9db71: Make the bundler plugins the primary MFDoctor DX with ecosystem-named exports
  (`federationDoctor`, `moduleFederationDoctorPlugin`,
  `pluginModuleFederationDoctor`), collect every finding before failing the
  build, drop the HTML UI, and auto-detect CI mode from common provider env vars
  so plugin configs do not need `mode: "ci"` by default.
- 667d7f1: Add shareable policy packs and built-in `recommended` / `strict` presets via `extends`.
- b06463c: Add the public, pure `readEvidenceDocument` reader plus v1 project/report to v2 evidence graph migration helpers. This is an additive API foundation; CLI output and command paths remain v1.
- a281bbd: Import bounded, validated runtime-capture files through the existing offline runtime analysis path.
- 27637a5: Add the public, pure `readEvidenceDocument` reader plus v1 project/report to v2 evidence graph migration helpers. This is an additive API foundation; CLI output and command paths remain v1.
- 50cdbbf: Extend the Vite adapter for Rolldown and Vite Plus emit lifecycles: detect
  flavor/engine with strong signals only, prefer on-disk assets with
  `closeBundle` fallback, and record honest `doctor/partial-analysis` when emit
  facts are missing. Matrix status stays **partial** until a real smoke build
  lands in CI.
- 8638ec9: Add opt-in `mfdoctor runtime` to import Observability Plugin browser traces,
  redact secrets and private URLs, and correlate remotes, shared packages, and
  init failures with offline project facts.
- 85c2487: Add the versioned, bounded external runtime-capture contract and schema. This is
  the offline handoff boundary for future Observability, DevTools, and safe
  fallback adapters; it does not capture pages or change existing commands.
- e2e669d: Add explicit federation groups for workspace analysis and a `--group` CLI
  scope, so independent fixtures and deliberately separate graphs do not have to
  share federation-wide comparisons. Improve workspace documentation and add a
  machine-readable compatibility matrix for local production cells and pinned
  upstream validation.

  Reduce noisy diagnostics by emitting one actionable manifest warning for
  disabled Vite manifests, making Vite server-origin and manual-chunk guidance
  advisory by default, and deduplicating overlapping shared assets in performance
  budget findings.

- e60f5d1: Bound discovered artifact parsing with the new `analysisBudgets.maxArtifacts`
  option and report partial analysis when the limit is reached.
- 06da119: Add topology and production governance rules for nested remotes, DTS, manifests, and shareStrategy alignment (MFDOCTOR-123).
- a943fa5: Add a public Webpack adapter (`@tonoizer/mfdoctor/webpack`) with the same
  plugin options shape as Vite, Rspack, and Rsbuild, including emit-hook capability
  recording and docs/setup coverage.
- 52d18eb: Add a one-shot workspace federation gate (`mfdoctor workspace` /
  `mfdoctor federation --workspace`) with auto-discovery of
  `.mf/doctor/project.json`, clear 0/1/2 exit codes, fixture coverage, and a
  reusable GitHub Action for CI.

### Patch Changes

- 959eb55: Bound independent source, artifact, asset-size, and workspace validation reads
  with deterministic reduction order, and add an opt-in bounded process-local
  parsed-input cache plus a legacy/shadow/v2-compat analysis benchmark matrix.
- ff32bc0: Bound imported project evidence analysis to eight concurrent workers while preserving deterministic results and existing errors.
- 499d796: Bound source and workspace analysis with deterministic budgets and explicit
  partial or unknown results when collection limits are reached.
- f1aed3e: Adopt the MFDoctor product identity and expose `moduleFederationDoctor` as the canonical Nuxt module name while preserving the prerelease aliases.
- 29f3829: Keep Rsbuild parent and child compiler stats as separate deterministic build records while preserving legacy emitted-asset views.
- fa5f83a: Document and CI-exercise the v1 compatibility matrix (Vite / Rspack / Rsbuild /
  Webpack supported; Node 22+24; pnpm primary; terminal / JSON / SARIF on the CI
  path).
- 836efa3: Bound imported evidence processing before copying, normalization, and hashing
  with shared analysis node and raw UTF-8 serialized-byte budgets. Throw a typed
  reader error with a budget report on overflow, preserve partial/unknown
  semantics in the rule runner, report all exceeded limits, and make optional
  legacy projections atomic without silently truncating v1 output.
- 06667f2: Correct federation topology and DTS findings: valid loaded-first cycles are allowed, federation rule settings are honored, and default remote type inference no longer produces false warnings.
- 90983e7: Normalize current Module Federation Observability runtime reports while keeping legacy v1 trace imports readable.
- ea5cf20: Reduce false-positive noise from soft heuristic rules: default
  `shared/candidate` and `config/implementation-suspicious` to `info`, keep them
  advisory under `strict`, document the suppress path, and add showcase fixtures
  for intentional `"off"` mutes plus unresolved-dynamic `doctor/partial-analysis`
  instead of confident `shared/unused`.
- 7a4a726: Avoid reporting Vite Module Federation's internal `manualChunks` hook as a
  user-authored chunking conflict.
- 0681d84: Close the V1 evidence-aware built-in migration inventory with machine-checked fixtures, author documentation, and recorded release-gate evidence for issue #232.
- 9ea54b8: Improve manifest and DTS enablement guidance when Module Federation config
  explicitly disables those producer capabilities, including profile and
  suppression behavior.
- 3f6f1d2: Use stable workspace application identities, detect stale or conflicting project
  facts, and resolve installed dependency versions through each app's real Node
  package lookup context.
- ed8d6d7: Avoid recommending Module Federation Observability for unconstrained dependency ranges such as `x` and `workspace:x`, prerelease-only ranges, or unsupported exact prerelease versions.
- 9f3cb48: Make the `demo` policy pack hide only local development noise from bare remote
  entries and version-first offline-remotes while keeping external and CI
  findings visible.
- 53665ee: Support Nitro's split Vite output by pairing the generated client assets in `.output/public` with the server build and by recognizing complete Nitro output-root scans as exact artifact evidence.
- 208793e: Record public Webpack and Rspack compiler, compilation, output, mode, target, and hash evidence in lossless per-build records.
- 233229b: Route offline report and baseline imports through the validated evidence reader while keeping the existing v1 report projection and command behavior.
- 9af8a8f: Rename the Webpack adapter export to `ModuleFederationDoctorPlugin` so it
  matches `ModuleFederationPlugin` naming. Keep `moduleFederationDoctorPlugin` as
  a deprecated alias.

## 1.0.0-rc.0

### Major Changes

- b9e2fa4: Publish the first independently maintained MFDoctor v1 package,
  with staged OIDC releases and public GitHub Pages rule documentation.

### Minor Changes

- b187624: Add copyable agent fix prompts (top-3 terminal handoff, `mfdoctor prompt`,
  and root-contained `--diagnostics-dir` dumps).
- 2ddabab: Add `performance/asset-budget` with overrideable remote entry, shared, and expose size defaults.
- 5a54b5b: Add production diagnostics for Module Federation config, runtime modes,
  manifests, shared modules, and Vite-specific behavior. Add cross-project checks,
  terminal/JSON/SARIF reports, a guarded deployed-manifest probe, richer docs, and
  full Vite, Rspack, and Rsbuild integration coverage.
- d582448: Add a public canonical Module Federation config boundary that preserves collection order, fallback arrays, tuples, false values, extensions, and opaque dynamic values without applying adapter defaults.
- f8c22e6: Add public version-aware capability-pack definitions and queries for the Module Federation core contract.
- ed0a859: Add explicit `demo` and `production` policy overlays for selected recommendation
  nudges. Existing defaults and correctness severities stay unchanged.
- c19b199: Complete v1 dynamic-import analysis: resolve string-literal `import()` /
  `loadRemote` / `loadShare*` / `registerRemotes` patterns, merge opt-in runtime
  trace and manifest remote hints into import facts, prefer
  `doctor/partial-analysis` over false `shared/unused` certainty, and document the
  supported completeness bar.
- 4a69d30: Add the pinned Enhanced Webpack browser capability pack for the reviewed Module Federation core contract.
- b1b7d17: Add the public evidence-aware rule contract, typed evaluation outcomes,
  confidence helpers, and the built-in rule migration inventory.
- 7da740e: Add the smallest evidence-aware rule runner bridge with immutable evidence views, honest unknown/not-applicable states, stable evaluation IDs, and engine-error isolation.
- 8ef3d13: Add deterministic, redacted v1 parity comparison and drift-ledger validation helpers for evidence v2 rollout work.
- e8f5b49: Add the public Evidence Protocol v2 types, schema, deterministic ID helpers,
  redaction rules, and four-outcome evaluation vocabulary. Existing v1 output
  formats remain unchanged.
- 482c44c: Add the internal scoped evidence v2 rollout controller. It defaults to the legacy v1 path, requires all release gates for `v2-compat`, and supports an emergency legacy rollback switch.
- 2b46c52: Keep all discovered manifest and stats files as deterministic artifact records, while preserving the legacy first-artifact compatibility view. MFDoctor options can provide custom artifact names to bound discovery.
- fda3e88: Add fingerprint baselines and suppressions for incremental CI adoption
  (`mfdoctor baseline` generate/update/prune, `DoctorOptions.baseline`,
  suppressed findings in reports without failing policy by default).
- 92a17fd: Record exact Vite-family output assets and bounded artifact evidence from public build hooks.

  Uses an adapter-agnostic build-output seam so later collectors can reuse the same
  normalization path, and recovers Rolldown empty writeBundle cases with a bounded
  output-root scan marked partial.

- e4cdba0: Add the first-class Nuxt 3/4 adapter at `@tonoizer/mfdoctor/nuxt`,
  correct false-positive handling for framework and post-build evidence, and add
  the pinned green/red/nested compatibility matrix with Playwright smoke coverage
  for continuous integration.
- f256b7c: Add offline federation health score (`summary.score` / `scoreLabel`) with
  terminal footer and `--no-score` opt-out.
- 90d14e4: Add opt-in semantic identity types, deterministic identity keys, explicit unknown nodes, and a published identity schema for the v2 correlation contract.
- 0c68db4: Add top-level `demo` / `production` profile resolution plus bounded
  Observability and React prefix-share enablement recommendations. The default
  recommendations remain non-blocking for CI `failOn: "error"`.
- c74ec32: Add a Modern.js-oriented adapter (`@tonoizer/mfdoctor/modern`) that
  composes the same post-emit analysis as the public Rspack/Webpack adapters via
  `modifyBundlerChain`, with docs that keep direct Rspack and Rsbuild first-class.
  Matrix status is **partial** until a real `@modern-js/app-tools` CI smoke lands.
  The Modern.js entry exposes the `moduleFederationDoctorPlugin` factory.
- cd1f35d: Model multiple Module Federation plugin instances as stable, independently analyzed federation scopes across compiler diagnostics, emitted artifacts, build records, workspace findings, and UI graphs. Identical duplicate registrations remain actionable.
- ee9db71: Make the bundler plugins the primary MFDoctor DX with ecosystem-named exports
  (`federationDoctor`, `moduleFederationDoctorPlugin`,
  `pluginModuleFederationDoctor`), collect every finding before failing the
  build, drop the HTML UI, and auto-detect CI mode from common provider env vars
  so plugin configs do not need `mode: "ci"` by default.
- 667d7f1: Add shareable policy packs and built-in `recommended` / `strict` presets via `extends`.
- b06463c: Add the public, pure `readEvidenceDocument` reader plus v1 project/report to v2 evidence graph migration helpers. This is an additive API foundation; CLI output and command paths remain v1.
- a281bbd: Import bounded, validated runtime-capture files through the existing offline runtime analysis path.
- 27637a5: Add the public, pure `readEvidenceDocument` reader plus v1 project/report to v2 evidence graph migration helpers. This is an additive API foundation; CLI output and command paths remain v1.
- 50cdbbf: Extend the Vite adapter for Rolldown and Vite Plus emit lifecycles: detect
  flavor/engine with strong signals only, prefer on-disk assets with
  `closeBundle` fallback, and record honest `doctor/partial-analysis` when emit
  facts are missing. Matrix status stays **partial** until a real smoke build
  lands in CI.
- 8638ec9: Add opt-in `mfdoctor runtime` to import Observability Plugin browser traces,
  redact secrets and private URLs, and correlate remotes, shared packages, and
  init failures with offline project facts.
- 85c2487: Add the versioned, bounded external runtime-capture contract and schema. This is
  the offline handoff boundary for future Observability, DevTools, and safe
  fallback adapters; it does not capture pages or change existing commands.
- e2e669d: Add explicit federation groups for workspace analysis and a `--group` CLI
  scope, so independent fixtures and deliberately separate graphs do not have to
  share federation-wide comparisons. Improve workspace documentation and add a
  machine-readable compatibility matrix for local production cells and pinned
  upstream validation.

  Reduce noisy diagnostics by emitting one actionable manifest warning for
  disabled Vite manifests, making Vite server-origin and manual-chunk guidance
  advisory by default, and deduplicating overlapping shared assets in performance
  budget findings.

- e60f5d1: Bound discovered artifact parsing with the new `analysisBudgets.maxArtifacts`
  option and report partial analysis when the limit is reached.
- 06da119: Add topology and production governance rules for nested remotes, DTS, manifests, and shareStrategy alignment (MFDOCTOR-123).
- a943fa5: Add a public Webpack adapter (`@tonoizer/mfdoctor/webpack`) with the same
  plugin options shape as Vite, Rspack, and Rsbuild, including emit-hook capability
  recording and docs/setup coverage.
- 52d18eb: Add a one-shot workspace federation gate (`mfdoctor workspace` /
  `mfdoctor federation --workspace`) with auto-discovery of
  `.mf/doctor/project.json`, clear 0/1/2 exit codes, fixture coverage, and a
  reusable GitHub Action for CI.

### Patch Changes

- 959eb55: Bound independent source, artifact, asset-size, and workspace validation reads
  with deterministic reduction order, and add an opt-in bounded process-local
  parsed-input cache plus a legacy/shadow/v2-compat analysis benchmark matrix.
- ff32bc0: Bound imported project evidence analysis to eight concurrent workers while preserving deterministic results and existing errors.
- 499d796: Bound source and workspace analysis with deterministic budgets and explicit
  partial or unknown results when collection limits are reached.
- f1aed3e: Adopt the MFDoctor product identity and expose `moduleFederationDoctor` as the canonical Nuxt module name while preserving the prerelease aliases.
- 29f3829: Keep Rsbuild parent and child compiler stats as separate deterministic build records while preserving legacy emitted-asset views.
- fa5f83a: Document and CI-exercise the v1 compatibility matrix (Vite / Rspack / Rsbuild /
  Webpack supported; Node 22+24; pnpm primary; terminal / JSON / SARIF on the CI
  path).
- 836efa3: Bound imported evidence processing before copying, normalization, and hashing
  with shared analysis node and raw UTF-8 serialized-byte budgets. Throw a typed
  reader error with a budget report on overflow, preserve partial/unknown
  semantics in the rule runner, report all exceeded limits, and make optional
  legacy projections atomic without silently truncating v1 output.
- 06667f2: Correct federation topology and DTS findings: valid loaded-first cycles are allowed, federation rule settings are honored, and default remote type inference no longer produces false warnings.
- 90983e7: Normalize current Module Federation Observability runtime reports while keeping legacy v1 trace imports readable.
- ea5cf20: Reduce false-positive noise from soft heuristic rules: default
  `shared/candidate` and `config/implementation-suspicious` to `info`, keep them
  advisory under `strict`, document the suppress path, and add showcase fixtures
  for intentional `"off"` mutes plus unresolved-dynamic `doctor/partial-analysis`
  instead of confident `shared/unused`.
- 7a4a726: Avoid reporting Vite Module Federation's internal `manualChunks` hook as a
  user-authored chunking conflict.
- 0681d84: Close the V1 evidence-aware built-in migration inventory with machine-checked fixtures, author documentation, and recorded release-gate evidence for issue #232.
- 9ea54b8: Improve manifest and DTS enablement guidance when Module Federation config
  explicitly disables those producer capabilities, including profile and
  suppression behavior.
- 3f6f1d2: Use stable workspace application identities, detect stale or conflicting project
  facts, and resolve installed dependency versions through each app's real Node
  package lookup context.
- ed8d6d7: Avoid recommending Module Federation Observability for unconstrained dependency ranges such as `x` and `workspace:x`, prerelease-only ranges, or unsupported exact prerelease versions.
- 9f3cb48: Make the `demo` policy pack hide only local development noise from bare remote
  entries and version-first offline-remotes while keeping external and CI
  findings visible.
- 53665ee: Support Nitro's split Vite output by pairing the generated client assets in `.output/public` with the server build and by recognizing complete Nitro output-root scans as exact artifact evidence.
- 208793e: Record public Webpack and Rspack compiler, compilation, output, mode, target, and hash evidence in lossless per-build records.
- 233229b: Route offline report and baseline imports through the validated evidence reader while keeping the existing v1 report projection and command behavior.
- 9af8a8f: Rename the Webpack adapter export to `ModuleFederationDoctorPlugin` so it
  matches `ModuleFederationPlugin` naming. Keep `moduleFederationDoctorPlugin` as
  a deprecated alias.

## Unreleased

### Added

- Optional versioned finding `detailsSchema` + `details` payloads for first-batch
  rule families (`shared/*`, `config/remote-*`, `artifact/*`,
  `doctor/partial-analysis`). Fingerprints/baselines/SARIF stay stable — schema
  version is never written into `evidence`.

## 0.1.0

Initial production foundation with Vite, Rspack, and Rsbuild adapters; local and
federation-wide diagnostics; stable terminal, JSON, and SARIF reports; published
JSON Schemas (including the programmatic federation graph payload); guarded
manifest probes; mixed federation proof; and release validation.
