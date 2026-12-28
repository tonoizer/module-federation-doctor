# `config/external-runtime-with-exposes`

- Category: **correctness**
- Default severity: **error**

## Issue

`@module-federation/enhanced` throws when a runtime provider also exposes modules. `@module-federation/vite` did the same before 1.22.0.

## How to fix it

Move `provideExternalRuntime` to the top consumer or remove exposes. On Vite, upgrade `@module-federation/vite` to >=1.22.0 instead.

Suppress or retarget with `rules["config/external-runtime-with-exposes"]` set to `"off"` or a severity, see [Suppressions and allowlists](../../suppressions.md).

## Sources

- [Official source](https://module-federation.io/configure/experiments.html)
- [Official source](https://github.com/module-federation/vite/pull/1295)
