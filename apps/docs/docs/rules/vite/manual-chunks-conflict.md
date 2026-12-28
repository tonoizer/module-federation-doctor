# `vite/manual-chunks-conflict`

- Category: **reliability**
- Default severity: **info**

## Issue

Custom manualChunks / codeSplitting.groups can fight federation bootstrap chunk ownership and create init-order cycles. This is an advisory signal because static config cannot prove a runtime cycle for every framework.

## How to fix it

Keep federation runtime chunks isolated. Since `@module-federation/vite` 1.21.0 the plugin ignores object-form `manualChunks` and any `manualChunks` in Rolldown builds, so use the function form or `output.codeSplitting.groups`. Treat the finding as informational until a production build or runtime trace confirms an ordering problem.

Suppress or retarget with `rules["vite/manual-chunks-conflict"]` set to `"off"` or a severity, see [Suppressions and allowlists](../../suppressions.md).

## Sources

- [Official source](https://github.com/module-federation/vite)
- [Official source](https://github.com/module-federation/vite/pull/1136)
