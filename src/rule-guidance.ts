export type RuleCategory = "correctness" | "performance" | "reliability" | "security" | "tooling";

export interface RuleGuidance {
  category: RuleCategory;
  impact: string;
  fix: string;
  sources: string[];
}

const configure = "https://module-federation.io/configure/index.html";
const manifest = "https://module-federation.io/configure/manifest.html";
const shared = "https://module-federation.io/configure/shared.html";
const runtimePlugins = "https://module-federation.io/configure/runtimeplugins.html";
const experiments = "https://module-federation.io/configure/experiments.html";
const vite = "https://github.com/module-federation/vite";
const core = "https://github.com/module-federation/core";

export const ruleGuidance: Record<string, RuleGuidance> = {
  "config/name-required": {
    category: "correctness",
    impact:
      "The runtime uses the container name for global state and module lookup. Official plugins also reject a missing name at startup, so mfdoctor keeps this for offline checks rather than a showcase fixture.",
    fix: 'Set `name` to a stable, federation-wide unique id such as "host" or "shop".',
    sources: ["https://module-federation.io/configure/name.html"],
  },
  "config/expose-key-invalid": {
    category: "correctness",
    impact:
      "Consumers cannot address an expose whose public key does not follow the `./Name` form.",
    fix: "Rename the key to start with `./` and update consumer imports.",
    sources: ["https://module-federation.io/configure/exposes.html"],
  },
  "config/expose-path-missing": {
    category: "correctness",
    impact:
      "The producer build cannot include a module that does not exist at the configured path.",
    fix: "Correct the path, including its exact extension, or create the source file.",
    sources: ["https://module-federation.io/configure/exposes.html"],
  },
  "config/remote-entry-invalid": {
    category: "correctness",
    impact: "The runtime cannot resolve a remote without a usable entry or manifest address.",
    fix: "Use a valid URL/object entry or the `name@url` form supported by the bundler.",
    sources: ["https://module-federation.io/configure/remotes.html"],
  },
  "config/filename-invalid": {
    category: "security",
    impact:
      "Unsafe paths can escape output layout; a non-JavaScript entry cannot run as a container.",
    fix: "Use a relative `.js` or `.mjs` filename without absolute or `..` segments.",
    sources: ["https://module-federation.io/configure/filename.html"],
  },
  "config/hashed-remote-filename": {
    category: "reliability",
    impact:
      "Hashed remote entry filenames invalidate consumer URLs whenever the producer rebuilds. Webpack/Rspack `[contenthash]` in Module Federation `filename`, or in `output.filename` when the container filename is unset, has the same effect as Vite `[hash]`.",
    fix: "Use a stable Module Federation `filename` such as `remoteEntry.js`. Keep hashing on chunk filenames instead of the container entry.",
    sources: [
      "https://module-federation.io/configure/filename.html",
      "https://webpack.js.org/configuration/output/#outputfilename",
    ],
  },
  "config/unique-name-mismatch": {
    category: "reliability",
    impact:
      "Webpack/Rspack `output.uniqueName` namespaces the compiler runtime. When it disagrees with Module Federation `name` on the same compiler, chunk-loading globals and the container id can diverge. This stays info because uniqueName is often set equal on purpose, and a mismatch can be intentional. Multi-plugin compilers are skipped because uniqueName is compiler-scoped.",
    fix: "Set `output.uniqueName` to the same value as Module Federation `name`. Omit uniqueName when you do not need an override.",
    sources: [
      "https://module-federation.io/configure/name.html",
      "https://webpack.js.org/configuration/output/#outputuniquename",
      "https://rspack.rs/config/output#outputuniquename",
    ],
  },
  "config/remote-http-insecure": {
    category: "security",
    impact: "Remote code fetched over plain HTTP can be changed in transit.",
    fix: "Serve non-local remotes over HTTPS and keep HTTP only for local development.",
    sources: ["https://module-federation.io/configure/remotes.html"],
  },
  "config/remote-localhost-in-production": {
    category: "reliability",
    impact:
      "Localhost remotes in CI/production builds cannot resolve on other machines and break deployments.",
    fix: "Point remotes at deployed HTTPS (or manifest) URLs for CI and production builds.",
    sources: ["https://module-federation.io/configure/remotes.html"],
  },
  "config/duplicate-plugin-registration": {
    category: "correctness",
    impact:
      "Registering Module Federation more than once on the same compiler breaks the core singleton contract.",
    fix: "Keep a single Module Federation plugin instance per compiler, or give independently configured federation instances distinct plugin configurations.",
    sources: [core, "https://module-federation.io/guide/installation.html"],
  },
  "config/remote-alias-prefix-collision": {
    category: "correctness",
    impact:
      "An alias that prefixes another remote name/alias makes multi-level path references ambiguous and is rejected by the runtime.",
    fix: "Rename aliases so none is a prefix of another remote name or alias.",
    sources: ["https://module-federation.io/configure/remotes.html", core],
  },
  "config/dts-output-dir-mismatch": {
    category: "reliability",
    impact:
      "A nested remote-entry `filename` that disagrees with `dts.generateTypes.outputDir` can publish type archives to the wrong path.",
    fix: "Align `filename` directory layout with `dts.generateTypes.outputDir`, or keep both at the output root.",
    sources: [
      "https://module-federation.io/configure/dts.html",
      "https://module-federation.io/configure/filename.html",
    ],
  },
  "config/nested-producer-dts-extract": {
    category: "reliability",
    impact:
      "A remote that both exposes modules and consumes remotes publishes an incomplete type archive unless `dts.generateTypes.extractRemoteTypes` is enabled, so nested consumers miss types from inner remotes.",
    fix: "Enable `dts.generateTypes.extractRemoteTypes` on nested producers. Host-only consumers do not need this flag.",
    sources: ["https://module-federation.io/configure/dts.html"],
  },
  "config/js-remote-without-type-urls": {
    category: "reliability",
    impact:
      "Hosts that consume types cannot resolve a stable type archive URL from a direct `.js` remote entry. Manifest remotes publish type metadata; otherwise `consumeTypes.remoteTypeUrls` must name the zip/api URLs.",
    fix: "Point remotes at `mf-manifest.json`, or set `dts.consumeTypes.remoteTypeUrls` for each direct `.js` remote. Disable `dts.consumeTypes` when the host does not consume federated types.",
    sources: [
      "https://module-federation.io/configure/dts.html",
      "https://module-federation.io/configure/remotes.html",
    ],
  },
  "artifact/public-path-non-string-manifest": {
    category: "correctness",
    impact:
      "Module Federation skips manifest generation when bundler `output.publicPath` (or Vite MF `publicPath`) is not a string.",
    fix: "Set `output.publicPath` or Vite MF `publicPath` to a string URL, root-relative path, or `auto` when manifests are required.",
    sources: [manifest, core],
  },
  "config/remote-manifest-recommended": {
    category: "tooling",
    impact:
      "A direct remote entry lacks manifest-powered type hints, preloading data, and richer DevTools data. The `demo` policy only softens this recommendation for explicitly known-local bare/relative entries or loopback URLs during development; external, authenticated non-loopback, unknown, and CI remotes remain visible.",
    fix: "Point consumers at `mf-manifest.json` when those capabilities are wanted.",
    sources: ["https://module-federation.io/configure/remotes.html", manifest],
  },
  "config/observability-plugin-recommended": {
    category: "tooling",
    impact:
      "Module Federation 2.5+ projects can opt into runtime health correlation, but a declared Observability Plugin is ineffective until its runtime entry is registered. The default nudge requires the package to be present; the production profile can recommend it for every supported federated surface.",
    fix: "Add `@module-federation/observability-plugin` and register its browser/runtime entry through `runtimePlugins` or the runtime `plugins` option. The build-only `/build` entry does not provide runtime reporting. Use `off` or a fingerprint baseline when this environment intentionally does not collect runtime reports.",
    sources: ["https://module-federation.io/plugin/plugins/observability-plugin", runtimePlugins],
  },
  "config/library-remote-type-mismatch": {
    category: "correctness",
    impact:
      "A consumer loader can fail when its remote type does not match the producer library format.",
    fix: "Align `library.type`, `remoteType`, and each remote object's `type`.",
    sources: [
      "https://module-federation.io/configure/library.html",
      "https://module-federation.io/configure/remotetype.html",
    ],
  },
  "config/promise-remote-async-boundary": {
    category: "correctness",
    impact:
      "Promise remotes resolve asynchronously. Without `experiments.asyncStartup` or an `import('./bootstrap')` boundary, the host can start before those remotes finish initializing.",
    fix: "Enable `experiments.asyncStartup`, or move application startup behind a dynamic `import('./bootstrap')` (or another async app-shell import).",
    sources: [
      "https://module-federation.io/configure/remotes.html",
      experiments,
      "https://module-federation.io/guide/troubleshooting/runtime.html#runtime-005",
    ],
  },
  "config/copied-webpack-options-on-vite": {
    category: "correctness",
    impact:
      "Webpack ModuleFederationPlugin-only options pasted onto `@module-federation/vite` are ignored or misinterpreted, which leads to silent mis-shares or runtime crashes after a webpack-to-Vite migration.",
    fix: "Remove the listed webpack-only keys. Prefer the Vite equivalent when one exists (`remotes.<name>.type` for `remoteType`; top-level `disableRemote` / `disableShared` / `disableSnapshot` / `target` for `experiments.optimization.*`). Keys without a Vite equivalent are not applicable and should be deleted.",
    sources: [
      vite,
      "https://module-federation.io/configure/remotetype.html",
      "https://module-federation.io/configure/experiments.html",
      core,
    ],
  },
  "config/copied-vite-options-on-webpack": {
    category: "correctness",
    impact:
      "Vite-only Module Federation options pasted onto Enhanced / webpack-family configs (`virtualModuleDir`, `hostInitInjectLocation`, `bundleAllCSS`, `remoteHmr`, `varFilename`) are ignored, so a copied Vite config silently no-ops.",
    fix: "Remove the listed Vite-only keys from webpack, Rspack, Rsbuild, or Modern.js federation options. They are `@module-federation/vite` controls and have no Enhanced equivalent.",
    sources: [vite, core, configure],
  },
  "config/share-scope-undeclared": {
    category: "correctness",
    impact:
      "A dependency placed in a scope the container does not initialize cannot be reused there.",
    fix: "Declare the scope at top level or move the shared item into an initialized scope.",
    sources: ["https://module-federation.io/configure/shareScope.html"],
  },
  "config/runtime-plugin-missing": {
    category: "correctness",
    impact: "A missing runtime plugin stops injected runtime behavior from loading.",
    fix: "Correct the path/package and include local plugin files in the mfdoctor scan.",
    sources: [runtimePlugins],
  },
  "runtime-plugins/invalid-factory": {
    category: "correctness",
    impact:
      "A runtime plugin without a factory or usable `name` is ignored at runtime (silent no-op).",
    fix: "Export a factory or plugin object that includes a stable `name` plus the hooks you intend to run.",
    sources: [runtimePlugins, "https://module-federation.io/guide/runtime/runtime-plugins.html"],
  },
  "runtime-plugins/create-script-cors-parity": {
    category: "reliability",
    impact:
      "CORS on createScript without matching createLink makes preload and load use different cache keys.",
    fix: "Mirror crossorigin (and credentials where applicable) on createLink; keep fetch credentials consistent.",
    sources: [
      "https://module-federation.io/guide/troubleshooting/runtime.html",
      "https://module-federation.io/guide/runtime/runtime-hooks.html",
    ],
  },
  "runtime-plugins/create-script-without-link": {
    category: "reliability",
    impact:
      "A createScript hook without createLink can waste preload work when link-based loading is used.",
    fix: "Add createLink when preloadRemote or CSS/JS link loading is in play, or suppress if preload is unused.",
    sources: [
      "https://module-federation.io/guide/troubleshooting/runtime.html",
      "https://module-federation.io/guide/runtime/runtime-hooks.html",
    ],
  },
  "config/get-public-path-invalid": {
    category: "correctness",
    impact: "The runtime cannot evaluate an invalid stringified public-path function.",
    fix: "Use a stringified function, arrow function, or return statement.",
    sources: ["https://module-federation.io/configure/getpublicpath.html"],
  },
  "config/get-public-path-unused": {
    category: "tooling",
    impact: "`getPublicPath` has no effect on a consumer that exposes no modules.",
    fix: "Remove dead config or move it to the producer that owns the assets.",
    sources: ["https://module-federation.io/configure/getpublicpath.html"],
  },
  "security/get-public-path-dynamic-code": {
    category: "security",
    impact: "Module Federation evaluates this string with `new Function` in the consumer.",
    fix: "Keep it static, review it as code, and never concatenate untrusted data.",
    sources: ["https://module-federation.io/configure/getpublicpath.html"],
  },
  "config/implementation-suspicious": {
    category: "reliability",
    impact:
      "A custom implementation can violate the runtime contract expected by the build plugin.",
    fix: "Use a compatible `@module-federation/runtime-tools` path and pin compatible versions.",
    sources: ["https://module-federation.io/configure/implementation.html"],
  },
  "config/external-runtime-with-exposes": {
    category: "correctness",
    impact:
      "`@module-federation/enhanced` throws when a runtime provider also exposes modules. `@module-federation/vite` did the same before 1.22.0.",
    fix: "Move `provideExternalRuntime` to the top consumer or remove exposes. On Vite, upgrade `@module-federation/vite` to >=1.22.0 instead.",
    sources: [experiments, "https://github.com/module-federation/vite/pull/1295"],
  },
  "config/external-runtime-conflict": {
    category: "correctness",
    impact: "The same build cannot externalize the runtime it is responsible for providing.",
    fix: "Provide at the top consumer and externalize only its browser remotes.",
    sources: [experiments],
  },
  "config/nextjs-integration-removed": {
    category: "tooling",
    impact:
      "Module Federation core removed the Next.js integration, so `@module-federation/nextjs-mf` gets no new releases with the next major version.",
    fix: "Stay on the published versions or migrate before adopting the next `@module-federation/*` major release.",
    sources: ["https://github.com/module-federation/core/pull/5387"],
  },
  "config/remote-capability-disabled": {
    category: "correctness",
    impact: "Tree-shaken remote-consumption code cannot load configured remotes.",
    fix: "Remove `disableRemote` or remove all consumed remotes.",
    sources: [vite, core],
  },
  "config/shared-capability-disabled": {
    category: "correctness",
    impact: "Tree-shaken sharing code cannot register or consume configured shared packages.",
    fix: "Remove `disableShared` or remove the shared configuration.",
    sources: [vite, core],
  },
  "reliability/snapshot-capability-disabled": {
    category: "reliability",
    impact:
      "Snapshot removal disables manifest remotes, preload, dynamic type hints, HMR, and DevTools data.",
    fix: "Enable snapshots when those features are part of the deployment contract.",
    sources: [vite, core],
  },
  "config/eager-tree-shaking-conflict": {
    category: "correctness",
    impact:
      "Eager modules live in the initial entry and cannot use the on-demand shared tree-shaking path.",
    fix: "Choose eager loading for small dependencies or tree shaking for larger libraries.",
    sources: [shared, vite],
  },
  "config/async-boundary-missing": {
    category: "correctness",
    impact:
      "A host entry that synchronously imports non-eager shared packages can hit RUNTIME-005 (`loadShareSync`) because Module Federation needs an async boundary before shared negotiation finishes.",
    fix: "Move app startup behind a dynamic import (for example `import('./bootstrap')`), enable `experiments.asyncStartup`, or mark those shared packages `eager: true` when intentional.",
    sources: [
      "https://module-federation.io/guide/troubleshooting/runtime.html#runtime-005",
      experiments,
      shared,
    ],
  },
  "config/async-startup-rspack-version": {
    category: "correctness",
    impact:
      "`experiments.asyncStartup` is a no-op (or a silent break) on Rspack versions that do not implement it. Enabling the flag then skips the manual async-boundary check while the bundler still starts synchronously.",
    fix: "Upgrade `@rspack/core` to a version greater than 1.7.4, or disable `experiments.asyncStartup` until the bundler can honor it.",
    sources: [
      experiments,
      "https://module-federation.io/blog/hoisted-runtime.md",
      "https://github.com/web-infra-dev/rspack/pull/11899",
    ],
  },
  "reliability/external-runtime-provider-unverified": {
    category: "reliability",
    impact: "A remote fails if `_FEDERATION_RUNTIME_CORE` is absent or initialized too late.",
    fix: "Verify a pure top consumer provides the runtime before remote execution.",
    sources: [experiments],
  },
  "reliability/async-startup-library-promise": {
    category: "reliability",
    impact: "Async startup changes synchronous library entry exports into a Promise contract.",
    fix: "Make consumers await it or keep synchronous startup for that library.",
    sources: [experiments],
  },
  "performance/version-first-startup": {
    category: "performance",
    impact: "`version-first` loads all remote entries during initialization, adding startup work.",
    fix: "Use `loaded-first` when on-demand loading is more important than highest-version selection.",
    sources: ["https://module-federation.io/configure/shareStrategy.html"],
  },
  "performance/asset-budget": {
    category: "performance",
    impact:
      "Federation assets that exceed project budgets slow startup and transfer more bytes than planned. Overlapping manifest groups are merged before the comparison so one physical asset is not counted twice.",
    fix: 'Reduce the oversized entry, expose, or shared assets, or raise `rules["performance/asset-budget"]` byte limits. Review the reported asset list before changing the budget.',
    sources: [manifest, "https://module-federation.io/configure/shareStrategy.html"],
  },
  "reliability/version-first-offline-remotes": {
    category: "reliability",
    impact:
      "An unavailable remote can break startup before its exposed module is requested. The `demo` policy only softens this recommendation when every remote is an explicitly known-local bare/relative entry or loopback URL during development; external, authenticated non-loopback, unknown, and CI remotes remain visible.",
    fix: "Use `loaded-first` when delayed remote failure is acceptable, or keep `version-first` and add `@module-federation/retry-plugin` / an `errorLoadRemote` recovery plugin. A runtime plugin that deliberately sets `shareStrategy` to `loaded-first` (including Modern's shared-strategy plugin) is treated as the loaded-first choice.",
    sources: [
      "https://module-federation.io/configure/shareStrategy.html",
      runtimePlugins,
      "https://github.com/module-federation/core/tree/main/packages/retry-plugin",
    ],
  },
  "federation/share-strategy-mismatch": {
    category: "reliability",
    impact:
      "Hosts and remotes that disagree on `version-first` vs `loaded-first` (or omitted vs an explicit strategy) negotiate shared versions differently at startup.",
    fix: "Pick one federation-wide `shareStrategy`, or document intentional per-app exceptions.",
    sources: ["https://module-federation.io/configure/shareStrategy.html"],
  },
  "federation/circular-remote-graph": {
    category: "reliability",
    impact:
      "A remote cycle is valid Module Federation topology by itself. mfdoctor warns only when a strongly connected group contains a `version-first` member that eagerly loads a remote during startup.",
    fix: "Keep valid `loaded-first` bi-directional setups. For a risky cycle, use `loaded-first`, add startup fallback handling, or make the remote edge on the startup path lazy.",
    sources: [
      "https://module-federation.io/configure/shareStrategy.html",
      "https://module-federation.io/configure/remotes.html",
      "https://github.com/module-federation/module-federation-examples/tree/master/bi-directional",
    ],
  },
  "reliability/shared-import-false": {
    category: "reliability",
    impact:
      "With `import: false`, a federation participant has no local fallback if another provider is missing. When workspace evidence shows no provider at all, `federation/missing-provider` owns that finding instead.",
    fix: "Guarantee a provider loads first or restore a local fallback.",
    sources: [shared],
  },
  "config/tree-shaking-server-calc-injection": {
    category: "correctness",
    impact:
      "Runtime-injected used exports conflict with the deployment-owned `server-calc` contract.",
    fix: "Disable injection and let the deployment service merge consumer export metadata.",
    sources: ["https://module-federation.io/configure/injectTreeShakingUsedExports.html"],
  },
  "reliability/tree-shaking-server-calc-contract": {
    category: "reliability",
    impact:
      "Server-calculated shared artifacts need a known fallback output and deployment pipeline.",
    fix: "Set `treeShakingDir`, merge all consumer exports, and publish matching secondary artifacts.",
    sources: [
      "https://module-federation.io/configure/treeShakingDir.html",
      "https://module-federation.io/configure/treeShakingSharedPlugins.html",
    ],
  },
  "performance/vite-bundle-all-css": {
    category: "performance",
    impact:
      "Vite attaches all bundle CSS to every expose, which can duplicate transfer and style work.",
    fix: "Disable `bundleAllCSS` unless every expose needs the complete stylesheet set.",
    sources: [vite],
  },
  "reliability/vite-fixed-parse-timeout": {
    category: "reliability",
    impact:
      "A busy large build can exceed a fixed timeout and produce incomplete remote/shared analysis. Since `@module-federation/vite` 1.25.3 the build fails when the shared map is incomplete.",
    fix: "Prefer `moduleParseIdleTimeout` so only inactivity ends parsing.",
    sources: [vite, "https://github.com/module-federation/vite/pull/1613"],
  },
  "vite/remotes-prefer-module": {
    category: "correctness",
    impact:
      "Vite string remotes and missing/`var` type default to script-style loading. Vite↔Vite ESM remotes need explicit `type: 'module'`; mixed bundlers should declare an explicit non-default type (for example `global`) or document a `varFilename` producer interop path.",
    fix: "Prefer object remotes with `type: 'module'` for Vite↔Vite ESM. For webpack/rspack remotes, set an explicit type such as `global`, or keep `varFilename` when this app intentionally emits a var entry for var hosts.",
    sources: [vite, "https://module-federation.io/configure/remotes.html"],
  },
  "vite/var-filename-interop": {
    category: "tooling",
    impact:
      "`varFilename` emits an additional global-format remote entry so var hosts (webpack/rspack) can load this Vite producer.",
    fix: "Keep `varFilename` when serving webpack/rspack var hosts. Prefer `type: 'module'` remotes when this app is a Vite consumer talking to Vite producers.",
    sources: [vite],
  },
  "vite/host-init-inject-ssr": {
    category: "correctness",
    impact:
      "SSR and HTML-less frameworks need host init injected into the entry, not the HTML document, or federation bootstrap never runs on the server.",
    fix: "Set `hostInitInjectLocation: 'entry'` for SSR / Nitro / Nuxt-style apps.",
    sources: [vite],
  },
  "vite/ssr-nitro-externals": {
    category: "reliability",
    impact:
      "Shared React (or react-dom) can conflict with Nitro/SSR externals and `ssrEntryLoader` when the server expects a different module instance.",
    fix: "Align `shared` React with `ssrExternals` / `ssrEntryLoader` for the SSR runtime, or document an intentional dual-instance path.",
    sources: [vite],
  },
  "vite/manual-chunks-conflict": {
    category: "reliability",
    impact:
      "Custom manualChunks / codeSplitting.groups can fight federation bootstrap chunk ownership and create init-order cycles. This is an advisory signal because static config cannot prove a runtime cycle for every framework.",
    fix: "Keep federation runtime chunks isolated. Since `@module-federation/vite` 1.21.0 the plugin ignores object-form `manualChunks` and any `manualChunks` in Rolldown builds, so use the function form or `output.codeSplitting.groups`. Treat the finding as informational until a production build or runtime trace confirms an ordering problem.",
    sources: [vite, "https://github.com/module-federation/vite/pull/1136"],
  },
  "config/split-chunks-mf-runtime": {
    category: "reliability",
    impact:
      'User cacheGroups that target mf-* / remoteEntry / shared-runtime chunks can steal Module Federation runtime and shared ownership, breaking init order or duplicate-share isolation. This is an advisory for observed public splitChunks only; mfdoctor does not nag every project to set chunks: "async".',
    fix: "Exclude federation runtime chunks from cacheGroups (name, test, and filename). Leave MF-owned remoteEntry and shared-runtime chunks to the federation plugin, or allowlist a proven layout with `allowSplitChunks: true`.",
    sources: [
      "https://webpack.js.org/plugins/split-chunks-plugin/",
      "https://rspack.rs/config/optimization#optimizationsplitchunks",
      "https://rsbuild.rs/config/performance/chunk-split",
    ],
  },
  "vite/hashed-remote-filename": {
    category: "reliability",
    impact:
      "Hashed remote entry filenames invalidate consumer URLs whenever the producer rebuilds.",
    fix: "Use a stable `filename` such as `remoteEntry.js` for the container entry.",
    sources: [vite, "https://module-federation.io/configure/filename.html"],
  },
  "vite/remote-hmr-dev": {
    category: "tooling",
    impact: "Without `dev.remoteHmr`, local Vite remotes miss cross-container hot updates.",
    fix: "Set `dev: { remoteHmr: true }` in development profiles when remotes/exposes are active.",
    sources: [vite],
  },
  "vite/alias-share-bypass": {
    category: "correctness",
    impact:
      "resolve.alias can rewrite imports around the share scope and duplicate singleton packages.",
    fix: "Remove the overlapping alias, drop the package from shared, or allowlist intentional bypasses.",
    sources: [vite, shared],
  },
  "config/alias-share-bypass": {
    category: "correctness",
    impact:
      "Webpack/Rspack/Rsbuild resolve.alias can rewrite imports around the share scope and duplicate singleton packages.",
    fix: "Remove the overlapping alias, drop the package from shared, or allowlist intentional bypasses via `allowPackages`. Function aliases stay unknown.",
    sources: [
      shared,
      "https://webpack.js.org/configuration/resolve/#resolvealias",
      "https://rspack.rs/config/resolve#resolvealias",
      "https://rsbuild.rs/config/resolve/alias",
    ],
  },
  "vite/server-origin": {
    category: "reliability",
    impact:
      "Without `server.origin`, remote consumers may resolve assets against the wrong public origin in development.",
    fix: 'Set Vite `server.origin` to the URL remotes should publish for consumers. mfdoctor recommends `http://localhost:<server.port>` (default port 5173); configure `rules["vite/server-origin"].recommendedOrigin` or turn off `requireServerOrigin` when your topology differs.',
    sources: [vite],
  },
  "vite/virtual-module-dir": {
    category: "correctness",
    impact:
      "A `virtualModuleDir` with slashes is not a single virtual folder. Nested names collide with virtual module IDs and break Vite federation bootstrap.",
    fix: "Use one simple directory name without slashes, for example `__mf__`.",
    sources: [vite],
  },
  "vite/css-code-split-exposes": {
    category: "correctness",
    impact:
      "With `build.cssCodeSplit: false` (the Vite library mode default) the single stylesheet belongs to no expose, so consumers render exposed modules without their CSS.",
    fix: "Set `build.cssCodeSplit: true`, or `bundleAllCSS: true` in the federation options.",
    sources: [vite, "https://github.com/module-federation/vite/pull/1755"],
  },
  "vite/ignore-origin": {
    category: "tooling",
    impact:
      "`ignoreOrigin` is deprecated in `@module-federation/vite` and has no effect: the dev server always loads the remote entry from its own origin.",
    fix: "Remove `ignoreOrigin`. Set Vite `server.origin` when remote consumers need another public origin.",
    sources: [vite, "https://github.com/module-federation/vite/pull/1740"],
  },
  "config/transform-import-share-conflict": {
    category: "correctness",
    impact:
      "transformImport (or equivalent) can rewrite packages that are also shared, bypassing or duplicating the share scope.",
    fix: "Remove the rewrite, exclude the package from shared, or allowlist intentional bypasses via `allowPackages`. Modern.js and Rsbuild adapters collect public `source.transformImport` library names. Function-form transformImport is not invoked and stays unknown, so this rule skips.",
    sources: [
      shared,
      "https://modernjs.dev/configure/app/source/transform-import",
      "https://rsbuild.rs/config/source/transform-import",
    ],
  },
  "config/shared-externals-conflict": {
    category: "correctness",
    impact:
      "A library listed in both `shared` and bundler `externals` is excluded from the bundle while still declared as shared, which causes runtime failures.",
    fix: "Remove the package from `shared` or from bundler `externals` (webpack/rspack `externals`, rsbuild `output.externals`). Functions and regex externals are not compared. When externals were not observed (CLI without `externals` and without an adapter), this rule skips.",
    sources: [
      shared,
      "https://webpack.js.org/configuration/externals/",
      "https://rspack.rs/config/externals",
      "https://rsbuild.rs/config/output/externals",
    ],
  },
  "artifact/manifest-assets-disabled": {
    category: "reliability",
    impact:
      "Disabled asset analysis removes shared and expose asset details from producer metadata.",
    fix: "Enable asset analysis for production producer manifests.",
    sources: [manifest, vite],
  },
  "artifact/manifest-disabled": {
    category: "tooling",
    impact:
      "When a project has exposes or remotes but explicitly disables manifests, consumers lose metadata-powered preloading, dynamic type hints, and richer inspection. mfdoctor reports this as one warning rather than treating the deliberately disabled manifest as generic partial analysis.",
    fix: "For a producer, set `manifest: true` to publish the metadata. For a consumer, point remotes at the producer's `mf-manifest.json` when those capabilities are wanted. If direct `remoteEntry.js` URLs are intentional, document that choice and turn this rule off.",
    sources: [manifest],
  },
  "artifact/dts-disabled": {
    category: "reliability",
    impact:
      "When a producer exposes modules but explicitly disables DTS, consumers receive no automatic checked declaration contract for those modules.",
    fix: "Set `dts: true` (or enable `dts.generateTypes`). If another declaration delivery path is intentional, document and test it, then turn this rule off for that project.",
    sources: ["https://module-federation.io/configure/dts.html"],
  },
  "shared/version-unsatisfied": {
    category: "correctness",
    impact: "The installed provider does not satisfy the configured consumer range.",
    fix: "Align installed versions and `requiredVersion` across the federation.",
    sources: [shared],
  },
  "artifact/manifest-invalid": {
    category: "correctness",
    impact: "The runtime and tooling cannot consume malformed or incomplete manifest JSON.",
    fix: "Rebuild the manifest and verify `metaData`, `exposes`, and `shared` are present.",
    sources: [manifest, core],
  },
  "artifact/manifest-name-mismatch": {
    category: "correctness",
    impact: "Stale output can register a different container than the current config.",
    fix: "Clean output and make the federation plugin and mfdoctor share one options object.",
    sources: [manifest],
  },
  "artifact/manifest-remote-entry-missing": {
    category: "correctness",
    impact: "Consumers follow manifest metadata to a remote entry that was not emitted.",
    fix: "Clean and rebuild; verify output path, filename, and manifest settings.",
    sources: [manifest],
  },
  "artifact/manifest-ssr-remote-entry-missing": {
    category: "correctness",
    impact:
      "An SSR host that prefers `metaData.ssrRemoteEntry` follows that locator to a file the producer did not emit.",
    fix: "Clean and rebuild client and SSR outputs; verify filename, output path, and manifest generation. Build the SSR environment when `ssrRemoteEntry` is advertised. If `@module-federation/vite` is below 1.23.2, upgrade so client-only builds stop advertising an SSR entry that was never emitted.",
    sources: [manifest],
  },
  "artifact/manifest-expose-assets-empty": {
    category: "reliability",
    impact: "Preload and debugging tools cannot map an expose to its assets.",
    fix: "Ensure the expose is built and manifest asset analysis completes.",
    sources: [manifest],
  },
  "artifact/manifest-shared-version-mismatch": {
    category: "reliability",
    impact: "Stale version metadata can choose the wrong shared provider at runtime.",
    fix: "Clean output, reinstall from the lockfile, and rebuild the manifest.",
    sources: [manifest, shared],
  },
  "artifact/types-metadata-missing": {
    category: "tooling",
    impact: "The manifest cannot advertise generated type archives to consumers.",
    fix: "Fix DTS generation and ensure its metadata reaches the manifest.",
    sources: [manifest, "https://module-federation.io/configure/dts.html"],
  },
  "artifact/remote-entry-missing": {
    category: "correctness",
    impact: "A producer has no executable container at its configured filename.",
    fix: "Check output naming and plugin order, then clean and rebuild.",
    sources: ["https://module-federation.io/configure/filename.html"],
  },
  "artifact/expose-missing": {
    category: "correctness",
    impact: "The config promises an expose that the emitted manifest does not contain.",
    fix: "Rebuild the producer so the expose lands in `mf-manifest.json`, or remove the stale `exposes` key from the Module Federation config.",
    sources: ["https://module-federation.io/configure/exposes.html", manifest],
  },
  "doctor/partial-analysis": {
    category: "tooling",
    impact:
      "Missing facts, unresolved dynamic imports, unreadable source files recorded in `imports.sourceReadFailures`, budget-limited persisted projects, or omitted workspace projects reduce confidence and can hide relevant findings. Source read failures make project or workspace input `unknown`; a pure analysis-budget cutoff is `partial`. Incomplete workspace evidence suppresses absence-based federation rules (`host-gaps`, `ghost-shares`, `missing-provider`, and `external-runtime-provider-missing`) while positive mismatches remain useful. Package-capable unresolved dynamics suppress workspace absence certainty without changing the ordinary project exit code.",
    fix: "When MF options are missing, pass them explicitly. On Vite, missing `mf-manifest.json` / `mf-stats.json` usually means enable `manifest: true`, not missing options; an explicit `manifest: false` is reported by `artifact/manifest-disabled` instead. On Webpack/Rspack/Rsbuild, remotes with `capabilities.stats` false after emit is incomplete (`missing-stats` on `status.incompleteReasons`, or this rule): those bundlers emit stats by default (`manifest !== false`). Fix source permissions or transient read races when `imports.sourceReadFailures` is present, or raise the analysis budget when only a budget cutoff made the workspace `partial`. Prefer string-literal dynamic imports or an opt-in runtime trace when analysis is incomplete.",
    sources: [configure],
  },
  "config/plugin-package-mismatch": {
    category: "correctness",
    impact:
      "Using the wrong integration can skip required bundler hooks and runtime generation. On Rspack, leftover `@module-federation/rspack` (alone or mixed with `@module-federation/enhanced`) misses Enhanced options such as asyncStartup.",
    fix: "Use the official package for Vite, Rspack, Rsbuild, Webpack, or Modern.js. For Rspack, depend on `@module-federation/enhanced` (or `@module-federation/enhanced/rspack`) and remove leftover `@module-federation/rspack`.",
    sources: [
      "https://module-federation.io/integrations/index.html",
      "https://module-federation.io/integrations/build-tool/rspack",
    ],
  },
  "config/rsbuild-mf-api-generation": {
    category: "correctness",
    impact:
      "Rsbuild Module Federation 1.5 (`moduleFederation.options`) and `@module-federation/rsbuild-plugin` v2 use different option surfaces. Copied or nested keys are ignored or crash during generate/runtime instead of emitting the expected MF API, types, or manifest.",
    fix: "Use `@module-federation/rsbuild-plugin` with a flat `pluginModuleFederation({ ... })` config for MF 2.0 generation options (`dts`, `manifest`, `getPublicPath`, …). Keep Rsbuild `moduleFederation.options` for MF 1.5 only. Pass `target` / `environment` / `ssrDir` as the plugin second argument, never under a nested `options` bag.",
    sources: [
      "https://module-federation.io/integrations/build-tool/rsbuild",
      "https://rsbuild.rs/guide/advanced/module-federation",
      "https://module-federation.io/configure/index.html",
    ],
  },
  "shared/singleton-risk": {
    category: "reliability",
    impact: "Multiple framework runtimes can split global state, contexts, hooks, or renderers.",
    fix: "Share stateful framework runtimes as singletons and align their versions.",
    sources: [shared],
  },
  "shared/react-family-mismatch": {
    category: "correctness",
    impact:
      "React and its renderer can come from different providers when their shared entries use different scopes or only one of them has a local fallback, which breaks hooks and context.",
    fix: "Use the same `shareScope` and `import` setting for `react`, `react-dom`, and their shared subpaths.",
    sources: [shared, "https://github.com/module-federation/vite/pull/1616"],
  },
  "shared/eager-without-singleton": {
    category: "performance",
    impact: "An eager non-singleton can add copies to initial chunks without guaranteeing reuse.",
    fix: "Set `singleton: true` on that shared package when it holds framework state, or drop `eager: true` so the runtime can load a single copy.",
    sources: [shared],
  },
  "shared/unused": {
    category: "performance",
    impact: "Unused shared declarations add runtime bookkeeping and can signal stale config.",
    fix: "Remove stale entries, or ensure usage is visible via static imports, string-literal `import()` / `loadShare`, or an opt-in Observability runtime trace.",
    sources: [shared],
  },
  "shared/candidate": {
    category: "performance",
    impact: "A stateful framework dependency may be bundled separately by host and remote.",
    fix: "Evaluate sharing it as a singleton across all participating projects.",
    sources: [shared],
  },
  "shared/react-host-missing": {
    category: "correctness",
    impact:
      "A React host that loads remotes without sharing its imported React runtime can create separate React or renderer instances across the federation graph.",
    fix: "Declare imported `react` and `react-dom` packages as singleton shared dependencies, for example `{ singleton: true }`, or suppress the rule when the separate runtime is intentional.",
    sources: [shared],
  },
  "shared/deep-import-bypass": {
    category: "performance",
    impact:
      "Subpath imports bypass Module Federation shared-scope negotiation when only the root package is declared in `shared`, so each microfrontend may bundle its own copy.",
    fix: 'Prefer root imports (for example `import { cloneDeep } from "lodash"`), or add the exact subpath keys to `shared`. For React and React DOM subpaths, use `shared/prefix-share-recommended`. Suppress intentional cases with `rules["shared/deep-import-bypass"]` or `deepImportAllowlist`.',
    sources: [shared],
  },
  "shared/prefix-share-recommended": {
    category: "performance",
    impact:
      "Observed `react/...` or `react-dom/...` imports are not covered by the root shared key, so framework subpaths can bypass shared-scope negotiation and create duplicate renderer/runtime modules. Bridge projects use the focused `bridge/react-dom-prefix-missing` contract instead of this rule.",
    fix: 'Add `"react/"` / `"react-dom/"` to `shared`, or add only the exact observed subpaths. Turn `rules["shared/prefix-share-recommended"]` off or baseline the fingerprint when the import boundary is intentional.',
    sources: [shared, "https://module-federation.io/guide/bridge/react-bridge"],
  },
  "shared/package-path-missing": {
    category: "correctness",
    impact:
      "`shared[pkg].packagePath` redirects where the bundler reads the shared package (version, singleton fallback). A path that is missing on disk makes version/singleton negotiation fail at build or runtime with no other mfdoctor finding.",
    fix: "Point `packagePath` at an existing package directory or entry file (relative to the project root, or an absolute path). Remove the field when Node module resolution should be used instead. Unknown bundlers skip this check rather than inventing a disk finding.",
    sources: [shared, "https://github.com/originjs/vite-plugin-federation/blob/main/README.md"],
  },
  "shared/subpath-version-unresolved": {
    category: "correctness",
    impact:
      "On Vite, prefix and package-subpath shared keys inherit provider `version` from the parent package. When that resolution fails, the shared entry ships with `version: undefined`, which breaks singleton / `requiredVersion` matching and can crash remotes that expect the host to provide the share.",
    fix: 'Set an explicit `version` (or a concrete `requiredVersion` such as `"^19.1.0"`) on the prefix/subpath shared key, or ensure the parent package is installed so `@module-federation/vite` can inherit its version. Non-Vite adapters are out of scope for this rule.',
    sources: [
      shared,
      "https://github.com/module-federation/vite/blob/main/src/utils/normalizeModuleFederationOptions.ts",
    ],
  },
  "artifact/public-path-suspicious": {
    category: "correctness",
    impact: "A malformed asset base makes remote chunks and styles resolve from the wrong URL.",
    fix: "Use `auto`, a root-relative path, HTTPS URL, or reviewed dynamic getter.",
    sources: ["https://module-federation.io/configure/getpublicpath.html"],
  },
  "artifact/types-missing": {
    category: "tooling",
    impact: "No emitted declaration artifact was found for a typed producer.",
    fix: "Enable DTS output and fail CI when type generation fails.",
    sources: ["https://module-federation.io/configure/dts.html"],
  },
  "artifact/react-dom-server-in-web": {
    category: "correctness",
    impact:
      "react-dom/server (and related server entries) in a web/client Module Federation bundle crash or mis-target the browser runtime, a common MF/SSR boundary failure.",
    fix: 'Keep `react-dom/server` (and `react-dom/server.*`) on the SSR/server build only. Use a client entry such as `react-dom/client` for web remotes/hosts, or mark the target with `ssrMode: "node"` / `experiments.target: "node"` when the artifact is server-only. Set `rules["artifact/react-dom-server-in-web"]` to `"off"` when intentional.',
    sources: [
      "https://react.dev/reference/react-dom/server",
      "https://module-federation.io/guide/framework/react",
    ],
  },
  "federation/name-conflict": {
    category: "correctness",
    impact: "Duplicate container names collide in runtime data and global chunk storage.",
    fix: "Give every participating container a unique stable `name` in the Module Federation plugin options.",
    sources: ["https://module-federation.io/configure/name.html"],
  },
  "federation/version-conflict": {
    category: "correctness",
    impact: "No installed provider version satisfies every consumer range.",
    fix: "Align lockfiles and compatible `requiredVersion` ranges.",
    sources: [shared],
  },
  "federation/share-scope-mismatch": {
    category: "correctness",
    impact: "Projects in different scopes cannot reuse the same shared provider.",
    fix: "Align top-level, remote, and shared-item scopes intentionally.",
    sources: ["https://module-federation.io/configure/shareScope.html"],
  },
  "federation/missing-provider": {
    category: "reliability",
    impact:
      "Workspace evidence shows consumers disabled their fallback and no build provides the package. A lone `import: false` without sibling absence proof is `reliability/shared-import-false` instead.",
    fix: "Let at least one build provide the package or restore a local fallback.",
    sources: [shared],
  },
  "federation/host-gaps": {
    category: "performance",
    impact:
      "A package used by two or more federation projects is missing from every `shared` config, so each app may bundle its own copy.",
    fix: "Add the package to `shared` (usually as a singleton) in every participating project that imports it.",
    sources: [shared],
  },
  "federation/ghost-shares": {
    category: "performance",
    impact:
      "A package is declared in `shared` by only one project and is unused elsewhere in the federation graph, creating one-sided version coupling.",
    fix: "Remove the unused shared entry, or add matching `shared` declarations where other projects actually consume the package.",
    sources: [shared],
  },
  "shared/singleton-mismatch": {
    category: "reliability",
    impact: "Projects disagree on whether multiple instances are allowed.",
    fix: "Use one federation-wide singleton policy for stateful packages.",
    sources: [shared],
  },
  "federation/vite-webpack-nonsingleton-share": {
    category: "correctness",
    impact:
      "Since `@module-federation/vite` 1.22.0, a webpack/rspack/enhanced peer that shares the same package as a non-singleton can mark that share loaded without the `lib` a Vite remote's production `loadShare` wrapper expects, so container init crashes with RUNTIME-015 on every reload after the first load.",
    fix: "Upgrade `@module-federation/vite` to >=1.23.4 so Vite remotes seed unbridged webpack non-singleton shares (https://github.com/module-federation/vite/issues/1429).",
    sources: [
      "https://github.com/module-federation/vite/issues/1429",
      "https://github.com/module-federation/vite/pull/1431",
      shared,
      vite,
    ],
  },
  "federation/external-runtime-provider-missing": {
    category: "correctness",
    impact: "External-runtime remotes cannot start without a federation-wide provider.",
    fix: "Enable `provideExternalRuntime` on one top-level pure consumer.",
    sources: [experiments],
  },
  "runtime/remote-load-failed": {
    category: "reliability",
    impact:
      "A browser Observability trace failed while loading a remote manifest, entry, expose, or factory.",
    fix: "Compare the redacted entry URL and manifest metadata with the producer build output.",
    sources: ["https://module-federation.io/plugin/plugins/observability-plugin"],
  },
  "runtime/init-failed": {
    category: "reliability",
    impact: "Container initialization failed before exposes or shared resolution could finish.",
    fix: "Verify async startup, external runtime provider order, and runtime plugins against mfdoctor project facts.",
    sources: ["https://module-federation.io/plugin/plugins/observability-plugin", experiments],
  },
  "runtime/shared-mismatch": {
    category: "reliability",
    impact:
      "Runtime shared selection conflicts with installed versions, required ranges, or provider config.",
    fix: "Align shared versions, singleton/import settings, and providers across hosts and remotes.",
    sources: ["https://module-federation.io/plugin/plugins/observability-plugin", shared],
  },
  "runtime/remote-unknown": {
    category: "tooling",
    impact: "The trace names a remote that is absent from loaded mfdoctor project facts.",
    fix: "Collect project.json for every host and remote, or correct the remote name in the trace source.",
    sources: ["https://module-federation.io/plugin/plugins/observability-plugin"],
  },
  "runtime/error-correlated": {
    category: "reliability",
    impact:
      "A stable RUNTIME error code from an imported browser trace was matched to offline build evidence.",
    fix: "Use the RUNTIME code with the matched build facts; do not infer browser behavior from static analysis alone.",
    sources: ["https://module-federation.io/plugin/plugins/observability-plugin"],
  },
  "runtime/bridge-rerender": {
    category: "performance",
    impact:
      "A recording shows a mounted Bridge remote app rendered again from its root many times. The host does this whenever a prop of the bridged component changes identity, such as an inline callback.",
    fix: "Pass stable props (`useCallback`, `useMemo`, constants) to the bridged component, and keep fast-changing values out of them.",
    sources: [
      "https://module-federation.io/plugin/plugins/observability-plugin",
      "https://github.com/module-federation/core/blob/main/packages/bridge/bridge-react/src/remote/RemoteAppWrapper.tsx",
    ],
  },
  "runtime/bridge-route-fanout": {
    category: "performance",
    impact:
      "Each mounted Bridge remote app sends its own popstate event for a host navigation, and every router on the page handles all of them.",
    fix: "Mount only the routed remotes the current page needs, so that one navigation sends fewer popstate events.",
    sources: [
      "https://module-federation.io/plugin/plugins/observability-plugin",
      "https://github.com/module-federation/core/blob/main/packages/bridge/bridge-react/src/remote/router-component/component.tsx",
    ],
  },
  "bridge/react-version-entry-prefer": {
    category: "reliability",
    impact:
      "The bare `@module-federation/bridge-react` entry can pick the wrong React Bridge API when the React major is known.",
    fix: 'Import `@module-federation/bridge-react/v18` or `/v19` to match your React major. Override majors with `reactMajors`, or set the rule to `"off"` when the bare entry is intentional.',
    sources: ["https://module-federation.io/guide/bridge/react-bridge"],
  },
  "bridge/react-dom-prefix-missing": {
    category: "correctness",
    impact:
      "Bridge React v18/v19 needs `react-dom/` (or `react-dom/client`) in `shared` so renderer subpaths negotiate one copy across host and remote.",
    fix: 'Add `\'react-dom/\': { singleton: true, ... }` (or `react-dom/client`) to `shared`. Disable with `requireReactDomPrefix: false` or `rules["bridge/react-dom-prefix-missing"]: "off"` when intentional.',
    sources: ["https://module-federation.io/guide/bridge/react-bridge", shared],
  },
  "bridge/lazy-plugin-unregistered": {
    category: "correctness",
    impact:
      "Lazy Bridge React loading requires `@module-federation/bridge-react/plugin` in `runtimePlugins` or Bridge remotes fail at runtime.",
    fix: 'Add `@module-federation/bridge-react/plugin` to `runtimePlugins`. Soften with `requireRuntimePlugin: false` or turn the rule `"off"` for non-lazy Bridge setups.',
    sources: ["https://module-federation.io/guide/bridge/react-bridge", runtimePlugins],
  },
  "bridge/router-implicit-enable": {
    category: "tooling",
    impact:
      "Rspack may auto-enable Bridge router when the Bridge package is present; leaving `bridge.enableBridgeRouter` implicit hides the routing contract from reviewers and CI.",
    fix: 'Set `bridge: { enableBridgeRouter: true }` (or `false`) explicitly. Allow demos to stay implicit with `allowImplicitBridgeRouter: true` or set the rule to `"off"`.',
    sources: ["https://module-federation.io/guide/bridge/react-bridge"],
  },
  "bridge/router-shared-conflict": {
    category: "correctness",
    impact:
      "Bridge router aliases React Router; sharing `react-router` / `react-router-dom` at the same time can load duplicate router runtimes and break navigation.",
    fix: 'Remove React Router from `shared`, or disable Bridge router with `bridge.enableBridgeRouter: false`. Soften with `rules["bridge/router-shared-conflict"]: "off"` when intentional.',
    sources: ["https://module-federation.io/guide/bridge/react-bridge", shared],
  },
  "bridge/react-version-entry-mismatch": {
    category: "correctness",
    impact:
      "Importing `@module-federation/bridge-react/v18` against React 19 (or the reverse) selects the wrong Bridge API surface and can fail at runtime.",
    fix: 'Align the Bridge entry with the installed React major (`/v18` or `/v19`). Limit majors with `reactMajors`, or set the rule to `"off"`.',
    sources: ["https://module-federation.io/guide/bridge/react-bridge"],
  },
  "bridge/provider-shape-invalid": {
    category: "correctness",
    impact:
      "Incomplete `createRemoteAppComponent` / `createBridgeComponent` options omit required loader/module or root component contracts and break Bridge remotes.",
    fix: 'Pass a complete options object (loader/module for consumers, or a root component for export-app). Fallback/loading UX is covered by `bridge/missing-fallback-loading`. Turn the rule `"off"` when source facts are too thin or the call shape is dynamic.',
    sources: ["https://module-federation.io/guide/bridge/react-bridge"],
  },
  "bridge/ssr-server-entry-leak": {
    category: "correctness",
    impact:
      "Browser-only Bridge React entries must not load inside node/SSR builds; doing so leaks DOM-oriented Bridge code into the server bundle.",
    fix: 'Import the Bridge `/server` entry (or a node-safe path) for SSR/node targets. Override with `ssrMode: "browser-only"` when the build is not SSR, or set the rule to `"off"`.',
    sources: ["https://module-federation.io/guide/bridge/react-bridge"],
  },
  "bridge/missing-fallback-loading": {
    category: "reliability",
    impact:
      "Bridge remotes without `fallback`/`loading` leave consumers with a blank screen while the remote loads or fails.",
    fix: 'Pass `fallback` and `loading` to `createRemoteAppComponent`, or set `rules["bridge/missing-fallback-loading"]` to `"off"`.',
    sources: ["https://module-federation.io/guide/bridge/react-bridge"],
  },
  "bridge/consumer-api-manual": {
    category: "reliability",
    impact:
      "Hand-rolled `loadRemote` / remote mounts skip Bridge lifecycle helpers and lose documented loading/error contracts.",
    fix: 'Prefer `createRemoteAppComponent` / `createBridge` from `@module-federation/bridge-react`, or set the rule to `"off"`.',
    sources: ["https://module-federation.io/guide/bridge/react-bridge"],
  },
  "bridge/export-app-missing": {
    category: "reliability",
    impact:
      "Bridge producers without `./export-app` break the conventional Bridge remote contract expected by hosts.",
    fix: 'Expose `"./export-app"` via `createBridgeComponent` (render/destroy), or set the rule to `"off"`.',
    sources: ["https://module-federation.io/guide/bridge/react-bridge"],
  },
  "bridge/ssr-instanceid-hydration": {
    category: "tooling",
    impact:
      "Without a stable `bridge.instanceId`, SSR Bridge hydration registries can collide across requests.",
    fix: 'Set `bridge.instanceId` for SSR builds, use `ssrMode: "browser-only"` when not SSR, or set the rule to `"off"`.',
    sources: ["https://module-federation.io/guide/bridge/react-bridge"],
  },
  "bridge/tanstack-router-conflict": {
    category: "tooling",
    impact:
      "Bridge router aliasing plus `@tanstack/react-router` can duplicate navigation ownership in one app.",
    fix: 'Disable Bridge router or isolate TanStack Router, or set `rules["bridge/tanstack-router-conflict"]` to `"off"`.',
    sources: ["https://module-federation.io/guide/bridge/react-bridge"],
  },
  "bridge/disable-alias-deprecated": {
    category: "tooling",
    impact:
      "`bridge.disableAlias` is a deprecated escape hatch; explicit `enableBridgeRouter` communicates intent clearly.",
    fix: 'Prefer `enableBridgeRouter: false` (or true) over `disableAlias`, or set the rule to `"off"`.',
    sources: ["https://module-federation.io/guide/bridge/react-bridge"],
  },
  "ssr/node-remote-manifest": {
    category: "correctness",
    impact:
      "Node/SSR consumers that load the browser `mf-manifest.json` miss the server remote graph and can fail to resolve remotes during SSR.",
    fix: 'Point node/SSR remotes at `/ssr/mf-manifest.json` (or another env-specific path). Set `ssrMode: "browser-only"` when the build is not SSR, or turn the rule `"off"`.',
    sources: [
      "https://module-federation.io/guide/basic/manifest-snapshot.html",
      "https://module-federation.io/integrations/build-tool/rsbuild",
    ],
  },
  "ssr/node-runtime-plugin-missing": {
    category: "correctness",
    impact:
      "Without `@module-federation/node/runtimePlugin`, Node Federation hosts cannot load remotes with the server runtime contract.",
    fix: 'Add `@module-federation/node/runtimePlugin` to `runtimePlugins`. Set `ssrMode: "browser-only"` when not SSR, or turn the rule `"off"`.',
    sources: [
      "https://module-federation.io/plugin/plugins/",
      "https://module-federation.io/blog/node",
    ],
  },
  "ssr/node-library-dts": {
    category: "reliability",
    impact:
      "Node/SSR producers that keep ESM-style `library.type` or enabled `dts` diverge from the commonjs dual-env contract used by server remotes.",
    fix: 'Set `library: { type: "commonjs-module" }` (or another commonjs-like type) and `dts: false` on node/SSR producers. Set `ssrMode: "browser-only"` when not SSR, or turn the rule `"off"`.',
    sources: ["https://module-federation.io/blog/node"],
  },
  "ssr/remote-entry-target-mismatch": {
    category: "correctness",
    impact:
      "A browser host that loads `remoteEntry.ssr.js` (or an SSR-specific path) executes the server container in the client. The reverse, an SSR host loading a browser `remoteEntry.js`, misses the server runtime contract. Dual-env Nitro pairing of client+server outputs is not this check.",
    fix: 'Point browser remotes at `remoteEntry.js` (or the client `mf-manifest.json`) and node/SSR remotes at `remoteEntry.ssr.js` or `/ssr/...`. Requires `experiments.target` / `vite.target` / unambiguous `builds.targetKind` on the consumer; missing targetKind skips. Set `ssrMode: "browser-only"` or `"node"` to force a side, or turn the rule `"off"`.',
    sources: [
      "https://module-federation.io/guide/basic/manifest-snapshot.html",
      "https://module-federation.io/blog/node",
    ],
  },
  "bridge/vue-share-missing": {
    category: "correctness",
    impact:
      "Vue Bridge remotes and hosts that omit `vue` (and `vue-router` when used) from `shared` can load duplicate Vue runtimes and break reactivity or routing.",
    fix: 'Share `vue` (and `vue-router` when imported) as singletons, or set the rule to `"off"`.',
    sources: ["https://module-federation.io/integrations/practice/vue"],
  },
  "bridge/vue-ssr-fresh-context": {
    category: "reliability",
    impact:
      "Reusing one Vue app/router/store across SSR requests leaks request state between users.",
    fix: 'Create per-request app/router/store factories (or use Bridge SSR hydration helpers). Set `ssrMode: "browser-only"` when not SSR, or turn the rule `"off"`.',
    sources: ["https://module-federation.io/integrations/practice/vue"],
  },
  "bridge/vue-server-entry": {
    category: "reliability",
    impact:
      "Browser-only Vue Bridge entries in node/SSR builds miss the server/hydration contract and can leak client-only Bridge code.",
    fix: 'Import `@module-federation/bridge-vue3/server` (or the documented SSR entry). Set `ssrMode: "browser-only"` when not SSR, or turn the rule `"off"`.',
    sources: ["https://module-federation.io/integrations/practice/vue"],
  },
  "bridge/vue-consumer-manual": {
    category: "reliability",
    impact:
      "Hand-rolled `loadRemote` mounts skip Vue Bridge lifecycle helpers and documented loading/error contracts.",
    fix: 'Prefer `createRemoteAppComponent` from `@module-federation/bridge-vue3`, or set the rule to `"off"`.',
    sources: ["https://module-federation.io/integrations/practice/vue"],
  },
};
