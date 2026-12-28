# `vite/ignore-origin`

- Category: **tooling**
- Default severity: **info**

## Issue

`ignoreOrigin` is deprecated in `@module-federation/vite` and has no effect: the dev server always loads the remote entry from its own origin.

## How to fix it

Remove `ignoreOrigin`. Set Vite `server.origin` when remote consumers need another public origin.

Suppress or retarget with `rules["vite/ignore-origin"]` set to `"off"` or a severity, see [Suppressions and allowlists](../../suppressions.md).

## Sources

- [Official source](https://github.com/module-federation/vite)
- [Official source](https://github.com/module-federation/vite/pull/1740)
