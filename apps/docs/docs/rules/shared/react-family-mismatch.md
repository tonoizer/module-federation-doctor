# `shared/react-family-mismatch`

- Category: **correctness**
- Default severity: **warning**

## Issue

React and its renderer can come from different providers when their shared entries use different scopes or only one of them has a local fallback, which breaks hooks and context.

## How to fix it

Use the same `shareScope` and `import` setting for `react`, `react-dom`, and their shared subpaths.

Suppress or retarget with `rules["shared/react-family-mismatch"]` set to `"off"` or a severity, see [Suppressions and allowlists](../../suppressions.md).

## Sources

- [Official source](https://module-federation.io/configure/shared.html)
- [Official source](https://github.com/module-federation/vite/pull/1616)
