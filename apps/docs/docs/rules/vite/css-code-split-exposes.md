# `vite/css-code-split-exposes`

- Category: **correctness**
- Default severity: **warning**

## Issue

With `build.cssCodeSplit: false` (the Vite library mode default) the single stylesheet belongs to no expose, so consumers render exposed modules without their CSS.

## How to fix it

Set `build.cssCodeSplit: true`, or `bundleAllCSS: true` in the federation options.

Suppress or retarget with `rules["vite/css-code-split-exposes"]` set to `"off"` or a severity, see [Suppressions and allowlists](../../suppressions.md).

## Sources

- [Official source](https://github.com/module-federation/vite)
- [Official source](https://github.com/module-federation/vite/pull/1755)
