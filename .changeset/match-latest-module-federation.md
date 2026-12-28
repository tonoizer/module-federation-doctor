---
"@tonoizer/mfdoctor": minor
---

Match diagnostics to Module Federation 2.9.7 and `@module-federation/vite` 1.26.3.

Add `vite/css-code-split-exposes`, `shared/react-family-mismatch`, and `config/nextjs-integration-removed`. `runtime/error-correlated` now explains `RUNTIME-001` to `RUNTIME-015` with the upstream meaning and fix.

Stop false errors: shared items and remotes inherit the plugin-level `shareScope`, `config/external-runtime-with-exposes` allows Vite plugin 1.22.0 and newer, and `artifact/remote-entry-missing` and `doctor/partial-analysis` no longer expect a remote entry or stats file from Vite `experiments.hostProvidesAllShared`. Read `dev.remoteHmr`, expose `layer` and `cssInjection`, and shared shorthand strings that name an import. `vite/ignore-origin` now reports the option as deprecated and without effect.
