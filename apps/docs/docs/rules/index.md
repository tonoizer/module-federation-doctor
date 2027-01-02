# Rule reference

Rule pages are generated from package metadata. Each page explains the issue, impact, fix, and upstream evidence.

Browse by folder in the sidebar: Config, Shared, Artifact, Bridge, SSR, Reliability, Runtime, Runtime plugins, Federation, Performance, Vite, Security, and mfdoctor. Printed terminal `docs:` links open the same pages.

## Correctness

| Rule | Severity | What it protects |
| --- | --- | --- |
| [`artifact/expose-missing`](./artifact/expose-missing.md) | error | The config promises an expose that the emitted manifest does not contain. |
| [`artifact/manifest-invalid`](./artifact/manifest-invalid.md) | error | The runtime and tooling cannot consume malformed or incomplete manifest JSON. |
| [`artifact/manifest-name-mismatch`](./artifact/manifest-name-mismatch.md) | error | Stale output can register a different container than the current config. |
| [`artifact/manifest-remote-entry-missing`](./artifact/manifest-remote-entry-missing.md) | error | Consumers follow manifest metadata to a remote entry that was not emitted. |
| [`artifact/manifest-ssr-remote-entry-missing`](./artifact/manifest-ssr-remote-entry-missing.md) | warning | An SSR host that prefers `metaData.ssrRemoteEntry` follows that locator to a file the producer did not emit. |
| [`artifact/public-path-non-string-manifest`](./artifact/public-path-non-string-manifest.md) | warning | Module Federation skips manifest generation when bundler `output.publicPath` (or Vite MF `publicPath`) is not a string. |
| [`artifact/public-path-suspicious`](./artifact/public-path-suspicious.md) | warning | A malformed asset base makes remote chunks and styles resolve from the wrong URL. |
| [`artifact/react-dom-server-in-web`](./artifact/react-dom-server-in-web.md) | error | react-dom/server (and related server entries) in a web/client Module Federation bundle crash or mis-target the browser runtime, a common MF/SSR boundary failure. |
| [`artifact/remote-entry-missing`](./artifact/remote-entry-missing.md) | error | A producer has no executable container at its configured filename. |
| [`bridge/lazy-plugin-unregistered`](./bridge/lazy-plugin-unregistered.md) | error | Lazy Bridge React loading requires `@module-federation/bridge-react/plugin` in `runtimePlugins` or Bridge remotes fail at runtime. |
| [`bridge/provider-shape-invalid`](./bridge/provider-shape-invalid.md) | error | Incomplete `createRemoteAppComponent` / `createBridgeComponent` options omit required loader/module or root component contracts and break Bridge remotes. |
| [`bridge/react-dom-prefix-missing`](./bridge/react-dom-prefix-missing.md) | error | Bridge React v18/v19 needs `react-dom/` (or `react-dom/client`) in `shared` so renderer subpaths negotiate one copy across host and remote. |
| [`bridge/react-version-entry-mismatch`](./bridge/react-version-entry-mismatch.md) | error | Importing `@module-federation/bridge-react/v18` against React 19 (or the reverse) selects the wrong Bridge API surface and can fail at runtime. |
| [`bridge/router-shared-conflict`](./bridge/router-shared-conflict.md) | error | Bridge router aliases React Router; sharing `react-router` / `react-router-dom` at the same time can load duplicate router runtimes and break navigation. |
| [`bridge/ssr-server-entry-leak`](./bridge/ssr-server-entry-leak.md) | error | Browser-only Bridge React entries must not load inside node/SSR builds; doing so leaks DOM-oriented Bridge code into the server bundle. |
| [`bridge/vue-share-missing`](./bridge/vue-share-missing.md) | error | Vue Bridge remotes and hosts that omit `vue` (and `vue-router` when used) from `shared` can load duplicate Vue runtimes and break reactivity or routing. |
| [`config/alias-share-bypass`](./config/alias-share-bypass.md) | warning | Webpack/Rspack/Rsbuild resolve.alias can rewrite imports around the share scope and duplicate singleton packages. |
| [`config/async-boundary-missing`](./config/async-boundary-missing.md) | error | A host entry that synchronously imports non-eager shared packages can hit RUNTIME-005 (`loadShareSync`) because Module Federation needs an async boundary before shared negotiation finishes. |
| [`config/async-startup-rspack-version`](./config/async-startup-rspack-version.md) | warning | `experiments.asyncStartup` is a no-op (or a silent break) on Rspack versions that do not implement it. Enabling the flag then skips the manual async-boundary check while the bundler still starts synchronously. |
| [`config/copied-vite-options-on-webpack`](./config/copied-vite-options-on-webpack.md) | warning | Vite-only Module Federation options pasted onto Enhanced / webpack-family configs (`virtualModuleDir`, `hostInitInjectLocation`, `bundleAllCSS`, `remoteHmr`, `varFilename`) are ignored, so a copied Vite config silently no-ops. |
| [`config/copied-webpack-options-on-vite`](./config/copied-webpack-options-on-vite.md) | warning | Webpack ModuleFederationPlugin-only options pasted onto `@module-federation/vite` are ignored or misinterpreted, which leads to silent mis-shares or runtime crashes after a webpack-to-Vite migration. |
| [`config/duplicate-plugin-registration`](./config/duplicate-plugin-registration.md) | error | Registering Module Federation more than once on the same compiler breaks the core singleton contract. |
| [`config/eager-tree-shaking-conflict`](./config/eager-tree-shaking-conflict.md) | error | Eager modules live in the initial entry and cannot use the on-demand shared tree-shaking path. |
| [`config/expose-key-invalid`](./config/expose-key-invalid.md) | error | Consumers cannot address an expose whose public key does not follow the `./Name` form. |
| [`config/expose-path-missing`](./config/expose-path-missing.md) | error | The producer build cannot include a module that does not exist at the configured path. |
| [`config/external-runtime-conflict`](./config/external-runtime-conflict.md) | error | The same build cannot externalize the runtime it is responsible for providing. |
| [`config/external-runtime-with-exposes`](./config/external-runtime-with-exposes.md) | error | `@module-federation/enhanced` throws when a runtime provider also exposes modules. `@module-federation/vite` did the same before 1.22.0. |
| [`config/get-public-path-invalid`](./config/get-public-path-invalid.md) | error | The runtime cannot evaluate an invalid stringified public-path function. |
| [`config/library-remote-type-mismatch`](./config/library-remote-type-mismatch.md) | warning | A consumer loader can fail when its remote type does not match the producer library format. |
| [`config/name-required`](./config/name-required.md) | error | The runtime uses the container name for global state and module lookup. Official plugins also reject a missing name at startup, so mfdoctor keeps this for offline checks rather than a showcase fixture. |
| [`config/plugin-package-mismatch`](./config/plugin-package-mismatch.md) | warning | Using the wrong integration can skip required bundler hooks and runtime generation. On Rspack, leftover `@module-federation/rspack` (alone or mixed with `@module-federation/enhanced`) misses Enhanced options such as asyncStartup. |
| [`config/promise-remote-async-boundary`](./config/promise-remote-async-boundary.md) | warning | Promise remotes resolve asynchronously. Without `experiments.asyncStartup` or an `import('./bootstrap')` boundary, the host can start before those remotes finish initializing. |
| [`config/remote-alias-prefix-collision`](./config/remote-alias-prefix-collision.md) | error | An alias that prefixes another remote name/alias makes multi-level path references ambiguous and is rejected by the runtime. |
| [`config/remote-capability-disabled`](./config/remote-capability-disabled.md) | error | Tree-shaken remote-consumption code cannot load configured remotes. |
| [`config/remote-entry-invalid`](./config/remote-entry-invalid.md) | error | The runtime cannot resolve a remote without a usable entry or manifest address. |
| [`config/rsbuild-mf-api-generation`](./config/rsbuild-mf-api-generation.md) | error | Rsbuild Module Federation 1.5 (`moduleFederation.options`) and `@module-federation/rsbuild-plugin` v2 use different option surfaces. Copied or nested keys are ignored or crash during generate/runtime instead of emitting the expected MF API, types, or manifest. |
| [`config/runtime-plugin-missing`](./config/runtime-plugin-missing.md) | error | A missing runtime plugin stops injected runtime behavior from loading. |
| [`config/share-scope-undeclared`](./config/share-scope-undeclared.md) | error | A dependency placed in a scope the container does not initialize cannot be reused there. |
| [`config/shared-capability-disabled`](./config/shared-capability-disabled.md) | error | Tree-shaken sharing code cannot register or consume configured shared packages. |
| [`config/shared-externals-conflict`](./config/shared-externals-conflict.md) | warning | A library listed in both `shared` and bundler `externals` is excluded from the bundle while still declared as shared, which causes runtime failures. |
| [`config/transform-import-share-conflict`](./config/transform-import-share-conflict.md) | warning | transformImport (or equivalent) can rewrite packages that are also shared, bypassing or duplicating the share scope. |
| [`config/tree-shaking-server-calc-injection`](./config/tree-shaking-server-calc-injection.md) | warning | Runtime-injected used exports conflict with the deployment-owned `server-calc` contract. |
| [`federation/external-runtime-provider-missing`](./federation/external-runtime-provider-missing.md) | error | External-runtime remotes cannot start without a federation-wide provider. |
| [`federation/name-conflict`](./federation/name-conflict.md) | error | Duplicate container names collide in runtime data and global chunk storage. |
| [`federation/share-scope-mismatch`](./federation/share-scope-mismatch.md) | error | Projects in different scopes cannot reuse the same shared provider. |
| [`federation/version-conflict`](./federation/version-conflict.md) | error | No installed provider version satisfies every consumer range. |
| [`federation/vite-webpack-nonsingleton-share`](./federation/vite-webpack-nonsingleton-share.md) | error | Since `@module-federation/vite` 1.22.0, a webpack/rspack/enhanced peer that shares the same package as a non-singleton can mark that share loaded without the `lib` a Vite remote's production `loadShare` wrapper expects, so container init crashes with RUNTIME-015 on every reload after the first load. |
| [`runtime-plugins/invalid-factory`](./runtime-plugins/invalid-factory.md) | warning | A runtime plugin without a factory or usable `name` is ignored at runtime (silent no-op). |
| [`shared/package-path-missing`](./shared/package-path-missing.md) | error | `shared[pkg].packagePath` redirects where the bundler reads the shared package (version, singleton fallback). A path that is missing on disk makes version/singleton negotiation fail at build or runtime with no other mfdoctor finding. |
| [`shared/react-family-mismatch`](./shared/react-family-mismatch.md) | warning | React and its renderer can come from different providers when their shared entries use different scopes or only one of them has a local fallback, which breaks hooks and context. |
| [`shared/react-host-missing`](./shared/react-host-missing.md) | warning | A React host that loads remotes without sharing its imported React runtime can create separate React or renderer instances across the federation graph. |
| [`shared/subpath-version-unresolved`](./shared/subpath-version-unresolved.md) | error | On Vite, prefix and package-subpath shared keys inherit provider `version` from the parent package. When that resolution fails, the shared entry ships with `version: undefined`, which breaks singleton / `requiredVersion` matching and can crash remotes that expect the host to provide the share. |
| [`shared/version-unsatisfied`](./shared/version-unsatisfied.md) | error | The installed provider does not satisfy the configured consumer range. |
| [`ssr/node-remote-manifest`](./ssr/node-remote-manifest.md) | error | Node/SSR consumers that load the browser `mf-manifest.json` miss the server remote graph and can fail to resolve remotes during SSR. |
| [`ssr/node-runtime-plugin-missing`](./ssr/node-runtime-plugin-missing.md) | error | Without `@module-federation/node/runtimePlugin`, Node Federation hosts cannot load remotes with the server runtime contract. |
| [`ssr/remote-entry-target-mismatch`](./ssr/remote-entry-target-mismatch.md) | error | A browser host that loads `remoteEntry.ssr.js` (or an SSR-specific path) executes the server container in the client. The reverse, an SSR host loading a browser `remoteEntry.js`, misses the server runtime contract. Dual-env Nitro pairing of client+server outputs is not this check. |
| [`vite/alias-share-bypass`](./vite/alias-share-bypass.md) | warning | resolve.alias can rewrite imports around the share scope and duplicate singleton packages. |
| [`vite/css-code-split-exposes`](./vite/css-code-split-exposes.md) | warning | With `build.cssCodeSplit: false` (the Vite library mode default) the single stylesheet belongs to no expose, so consumers render exposed modules without their CSS. |
| [`vite/host-init-inject-ssr`](./vite/host-init-inject-ssr.md) | error | SSR and HTML-less frameworks need host init injected into the entry, not the HTML document, or federation bootstrap never runs on the server. |
| [`vite/remotes-prefer-module`](./vite/remotes-prefer-module.md) | warning | Vite string remotes and missing/`var` type default to script-style loading. Vite↔Vite ESM remotes need explicit `type: 'module'`; mixed bundlers should declare an explicit non-default type (for example `global`) or document a `varFilename` producer interop path. |
| [`vite/virtual-module-dir`](./vite/virtual-module-dir.md) | warning | A `virtualModuleDir` with slashes is not a single virtual folder. Nested names collide with virtual module IDs and break Vite federation bootstrap. |

## Reliability

| Rule | Severity | What it protects |
| --- | --- | --- |
| [`artifact/dts-disabled`](./artifact/dts-disabled.md) | warning | When a producer exposes modules but explicitly disables DTS, consumers receive no automatic checked declaration contract for those modules. |
| [`artifact/manifest-assets-disabled`](./artifact/manifest-assets-disabled.md) | warning | Disabled asset analysis removes shared and expose asset details from producer metadata. |
| [`artifact/manifest-expose-assets-empty`](./artifact/manifest-expose-assets-empty.md) | warning | Preload and debugging tools cannot map an expose to its assets. |
| [`artifact/manifest-shared-version-mismatch`](./artifact/manifest-shared-version-mismatch.md) | warning | Stale version metadata can choose the wrong shared provider at runtime. |
| [`bridge/consumer-api-manual`](./bridge/consumer-api-manual.md) | warning | Hand-rolled `loadRemote` / remote mounts skip Bridge lifecycle helpers and lose documented loading/error contracts. |
| [`bridge/export-app-missing`](./bridge/export-app-missing.md) | warning | Bridge producers without `./export-app` break the conventional Bridge remote contract expected by hosts. |
| [`bridge/missing-fallback-loading`](./bridge/missing-fallback-loading.md) | warning | Bridge remotes without `fallback`/`loading` leave consumers with a blank screen while the remote loads or fails. |
| [`bridge/react-version-entry-prefer`](./bridge/react-version-entry-prefer.md) | warning | The bare `@module-federation/bridge-react` entry can pick the wrong React Bridge API when the React major is known. |
| [`bridge/vue-consumer-manual`](./bridge/vue-consumer-manual.md) | warning | Hand-rolled `loadRemote` mounts skip Vue Bridge lifecycle helpers and documented loading/error contracts. |
| [`bridge/vue-server-entry`](./bridge/vue-server-entry.md) | warning | Browser-only Vue Bridge entries in node/SSR builds miss the server/hydration contract and can leak client-only Bridge code. |
| [`bridge/vue-ssr-fresh-context`](./bridge/vue-ssr-fresh-context.md) | warning | Reusing one Vue app/router/store across SSR requests leaks request state between users. |
| [`config/dts-output-dir-mismatch`](./config/dts-output-dir-mismatch.md) | warning | A nested remote-entry `filename` that disagrees with `dts.generateTypes.outputDir` can publish type archives to the wrong path. |
| [`config/hashed-remote-filename`](./config/hashed-remote-filename.md) | warning | Hashed remote entry filenames invalidate consumer URLs whenever the producer rebuilds. Webpack/Rspack `[contenthash]` in Module Federation `filename`, or in `output.filename` when the container filename is unset, has the same effect as Vite `[hash]`. |
| [`config/implementation-suspicious`](./config/implementation-suspicious.md) | info | A custom implementation can violate the runtime contract expected by the build plugin. |
| [`config/js-remote-without-type-urls`](./config/js-remote-without-type-urls.md) | warning | Hosts that consume types cannot resolve a stable type archive URL from a direct `.js` remote entry. Manifest remotes publish type metadata; otherwise `consumeTypes.remoteTypeUrls` must name the zip/api URLs. |
| [`config/nested-producer-dts-extract`](./config/nested-producer-dts-extract.md) | warning | A remote that both exposes modules and consumes remotes publishes an incomplete type archive unless `dts.generateTypes.extractRemoteTypes` is enabled, so nested consumers miss types from inner remotes. |
| [`config/remote-localhost-in-production`](./config/remote-localhost-in-production.md) | warning | Localhost remotes in CI/production builds cannot resolve on other machines and break deployments. |
| [`config/split-chunks-mf-runtime`](./config/split-chunks-mf-runtime.md) | warning | User cacheGroups that target mf-* / remoteEntry / shared-runtime chunks can steal Module Federation runtime and shared ownership, breaking init order or duplicate-share isolation. This is an advisory for observed public splitChunks only; mfdoctor does not nag every project to set chunks: "async". |
| [`config/unique-name-mismatch`](./config/unique-name-mismatch.md) | info | Webpack/Rspack `output.uniqueName` namespaces the compiler runtime. When it disagrees with Module Federation `name` on the same compiler, chunk-loading globals and the container id can diverge. This stays info because uniqueName is often set equal on purpose, and a mismatch can be intentional. Multi-plugin compilers are skipped because uniqueName is compiler-scoped. |
| [`federation/circular-remote-graph`](./federation/circular-remote-graph.md) | warning | A remote cycle is valid Module Federation topology by itself. mfdoctor warns only when a strongly connected group contains a `version-first` member that eagerly loads a remote during startup. |
| [`federation/missing-provider`](./federation/missing-provider.md) | error | Workspace evidence shows consumers disabled their fallback and no build provides the package. A lone `import: false` without sibling absence proof is `reliability/shared-import-false` instead. |
| [`federation/share-strategy-mismatch`](./federation/share-strategy-mismatch.md) | warning | Hosts and remotes that disagree on `version-first` vs `loaded-first` (or omitted vs an explicit strategy) negotiate shared versions differently at startup. |
| [`reliability/async-startup-library-promise`](./reliability/async-startup-library-promise.md) | warning | Async startup changes synchronous library entry exports into a Promise contract. |
| [`reliability/external-runtime-provider-unverified`](./reliability/external-runtime-provider-unverified.md) | warning | A remote fails if `_FEDERATION_RUNTIME_CORE` is absent or initialized too late. |
| [`reliability/shared-import-false`](./reliability/shared-import-false.md) | warning | With `import: false`, a federation participant has no local fallback if another provider is missing. When workspace evidence shows no provider at all, `federation/missing-provider` owns that finding instead. |
| [`reliability/snapshot-capability-disabled`](./reliability/snapshot-capability-disabled.md) | warning | Snapshot removal disables manifest remotes, preload, dynamic type hints, HMR, and DevTools data. |
| [`reliability/tree-shaking-server-calc-contract`](./reliability/tree-shaking-server-calc-contract.md) | warning | Server-calculated shared artifacts need a known fallback output and deployment pipeline. |
| [`reliability/version-first-offline-remotes`](./reliability/version-first-offline-remotes.md) | warning | An unavailable remote can break startup before its exposed module is requested. The `demo` policy only softens this recommendation when every remote is an explicitly known-local bare/relative entry or loopback URL during development; external, authenticated non-loopback, unknown, and CI remotes remain visible. |
| [`reliability/vite-fixed-parse-timeout`](./reliability/vite-fixed-parse-timeout.md) | info | A busy large build can exceed a fixed timeout and produce incomplete remote/shared analysis. Since `@module-federation/vite` 1.25.3 the build fails when the shared map is incomplete. |
| [`runtime-plugins/create-script-cors-parity`](./runtime-plugins/create-script-cors-parity.md) | warning | CORS on createScript without matching createLink makes preload and load use different cache keys. |
| [`runtime-plugins/create-script-without-link`](./runtime-plugins/create-script-without-link.md) | info | A createScript hook without createLink can waste preload work when link-based loading is used. |
| [`runtime/error-correlated`](./runtime/error-correlated.md) | error | A stable RUNTIME error code from an imported browser trace was matched to offline build evidence. |
| [`runtime/init-failed`](./runtime/init-failed.md) | error | Container initialization failed before exposes or shared resolution could finish. |
| [`runtime/remote-load-failed`](./runtime/remote-load-failed.md) | error | A browser Observability trace failed while loading a remote manifest, entry, expose, or factory. |
| [`runtime/shared-mismatch`](./runtime/shared-mismatch.md) | error | Runtime shared selection conflicts with installed versions, required ranges, or provider config. |
| [`shared/singleton-mismatch`](./shared/singleton-mismatch.md) | warning | Projects disagree on whether multiple instances are allowed. |
| [`shared/singleton-risk`](./shared/singleton-risk.md) | warning | Multiple framework runtimes can split global state, contexts, hooks, or renderers. |
| [`ssr/node-library-dts`](./ssr/node-library-dts.md) | warning | Node/SSR producers that keep ESM-style `library.type` or enabled `dts` diverge from the commonjs dual-env contract used by server remotes. |
| [`vite/hashed-remote-filename`](./vite/hashed-remote-filename.md) | warning | Hashed remote entry filenames invalidate consumer URLs whenever the producer rebuilds. |
| [`vite/manual-chunks-conflict`](./vite/manual-chunks-conflict.md) | info | Custom manualChunks / codeSplitting.groups can fight federation bootstrap chunk ownership and create init-order cycles. This is an advisory signal because static config cannot prove a runtime cycle for every framework. |
| [`vite/server-origin`](./vite/server-origin.md) | info | Without `server.origin`, remote consumers may resolve assets against the wrong public origin in development. |
| [`vite/ssr-nitro-externals`](./vite/ssr-nitro-externals.md) | warning | Shared React (or react-dom) can conflict with Nitro/SSR externals and `ssrEntryLoader` when the server expects a different module instance. |

## Performance

| Rule | Severity | What it protects |
| --- | --- | --- |
| [`federation/ghost-shares`](./federation/ghost-shares.md) | info | A package is declared in `shared` by only one project and is unused elsewhere in the federation graph, creating one-sided version coupling. |
| [`federation/host-gaps`](./federation/host-gaps.md) | warning | A package used by two or more federation projects is missing from every `shared` config, so each app may bundle its own copy. |
| [`performance/asset-budget`](./performance/asset-budget.md) | warning | Federation assets that exceed project budgets slow startup and transfer more bytes than planned. Overlapping manifest groups are merged before the comparison so one physical asset is not counted twice. |
| [`performance/version-first-startup`](./performance/version-first-startup.md) | info | `version-first` loads all remote entries during initialization, adding startup work. |
| [`performance/vite-bundle-all-css`](./performance/vite-bundle-all-css.md) | warning | Vite attaches all bundle CSS to every expose, which can duplicate transfer and style work. |
| [`runtime/bridge-rerender`](./runtime/bridge-rerender.md) | info | A recording shows a mounted Bridge remote app rendered again from its root many times. The host does this whenever a prop of the bridged component changes identity, such as an inline callback. |
| [`runtime/bridge-route-fanout`](./runtime/bridge-route-fanout.md) | info | Each mounted Bridge remote app sends its own popstate event for a host navigation, and every router on the page handles all of them. |
| [`shared/candidate`](./shared/candidate.md) | info | A stateful framework dependency may be bundled separately by host and remote. |
| [`shared/deep-import-bypass`](./shared/deep-import-bypass.md) | warning | Subpath imports bypass Module Federation shared-scope negotiation when only the root package is declared in `shared`, so each microfrontend may bundle its own copy. |
| [`shared/eager-without-singleton`](./shared/eager-without-singleton.md) | warning | An eager non-singleton can add copies to initial chunks without guaranteeing reuse. |
| [`shared/prefix-share-recommended`](./shared/prefix-share-recommended.md) | error | Observed `react/...` or `react-dom/...` imports are not covered by the root shared key, so framework subpaths can bypass shared-scope negotiation and create duplicate renderer/runtime modules. Bridge projects use the focused `bridge/react-dom-prefix-missing` contract instead of this rule. |
| [`shared/unused`](./shared/unused.md) | warning | Unused shared declarations add runtime bookkeeping and can signal stale config. |

## Security

| Rule | Severity | What it protects |
| --- | --- | --- |
| [`config/filename-invalid`](./config/filename-invalid.md) | error | Unsafe paths can escape output layout; a non-JavaScript entry cannot run as a container. |
| [`config/remote-http-insecure`](./config/remote-http-insecure.md) | warning | Remote code fetched over plain HTTP can be changed in transit. |
| [`security/get-public-path-dynamic-code`](./security/get-public-path-dynamic-code.md) | warning | Module Federation evaluates this string with `new Function` in the consumer. |

## Tooling

| Rule | Severity | What it protects |
| --- | --- | --- |
| [`artifact/manifest-disabled`](./artifact/manifest-disabled.md) | warning | When a project has exposes or remotes but explicitly disables manifests, consumers lose metadata-powered preloading, dynamic type hints, and richer inspection. mfdoctor reports this as one warning rather than treating the deliberately disabled manifest as generic partial analysis. |
| [`artifact/types-metadata-missing`](./artifact/types-metadata-missing.md) | warning | The manifest cannot advertise generated type archives to consumers. |
| [`artifact/types-missing`](./artifact/types-missing.md) | warning | No emitted declaration artifact was found for a typed producer. |
| [`bridge/disable-alias-deprecated`](./bridge/disable-alias-deprecated.md) | info | `bridge.disableAlias` is a deprecated escape hatch; explicit `enableBridgeRouter` communicates intent clearly. |
| [`bridge/router-implicit-enable`](./bridge/router-implicit-enable.md) | info | Rspack may auto-enable Bridge router when the Bridge package is present; leaving `bridge.enableBridgeRouter` implicit hides the routing contract from reviewers and CI. |
| [`bridge/ssr-instanceid-hydration`](./bridge/ssr-instanceid-hydration.md) | info | Without a stable `bridge.instanceId`, SSR Bridge hydration registries can collide across requests. |
| [`bridge/tanstack-router-conflict`](./bridge/tanstack-router-conflict.md) | info | Bridge router aliasing plus `@tanstack/react-router` can duplicate navigation ownership in one app. |
| [`config/get-public-path-unused`](./config/get-public-path-unused.md) | info | `getPublicPath` has no effect on a consumer that exposes no modules. |
| [`config/nextjs-integration-removed`](./config/nextjs-integration-removed.md) | warning | Module Federation core removed the Next.js integration, so `@module-federation/nextjs-mf` gets no new releases with the next major version. |
| [`config/observability-plugin-recommended`](./config/observability-plugin-recommended.md) | info | Module Federation 2.5+ projects can opt into runtime health correlation, but a declared Observability Plugin is ineffective until its runtime entry is registered. The default nudge requires the package to be present; the production profile can recommend it for every supported federated surface. |
| [`config/remote-manifest-recommended`](./config/remote-manifest-recommended.md) | info | A direct remote entry lacks manifest-powered type hints, preloading data, and richer DevTools data. The `demo` policy only softens this recommendation for explicitly known-local bare/relative entries or loopback URLs during development; external, authenticated non-loopback, unknown, and CI remotes remain visible. |
| [`doctor/partial-analysis`](./doctor/partial-analysis.md) | warning | Missing facts, unresolved dynamic imports, unreadable source files recorded in `imports.sourceReadFailures`, budget-limited persisted projects, or omitted workspace projects reduce confidence and can hide relevant findings. Source read failures make project or workspace input `unknown`; a pure analysis-budget cutoff is `partial`. Incomplete workspace evidence suppresses absence-based federation rules (`host-gaps`, `ghost-shares`, `missing-provider`, and `external-runtime-provider-missing`) while positive mismatches remain useful. Package-capable unresolved dynamics suppress workspace absence certainty without changing the ordinary project exit code. |
| [`runtime/remote-unknown`](./runtime/remote-unknown.md) | warning | The trace names a remote that is absent from loaded mfdoctor project facts. |
| [`vite/ignore-origin`](./vite/ignore-origin.md) | info | `ignoreOrigin` is deprecated in `@module-federation/vite` and has no effect: the dev server always loads the remote entry from its own origin. |
| [`vite/remote-hmr-dev`](./vite/remote-hmr-dev.md) | info | Without `dev.remoteHmr`, local Vite remotes miss cross-container hot updates. |
| [`vite/var-filename-interop`](./vite/var-filename-interop.md) | info | `varFilename` emits an additional global-format remote entry so var hosts (webpack/rspack) can load this Vite producer. |
