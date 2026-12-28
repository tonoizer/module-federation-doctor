# `config/nextjs-integration-removed`

- Category: **tooling**
- Default severity: **warning**

## Issue

Module Federation core removed the Next.js integration, so `@module-federation/nextjs-mf` gets no new releases with the next major version.

## How to fix it

Stay on the published versions or migrate before adopting the next `@module-federation/*` major release.

Suppress or retarget with `rules["config/nextjs-integration-removed"]` set to `"off"` or a severity, see [Suppressions and allowlists](../../suppressions.md).

## Sources

- [Official source](https://github.com/module-federation/core/pull/5387)
