# `runtime/bridge-rerender`

- Category: **performance**
- Default severity: **info**

## Issue

A recording shows a mounted Bridge remote app rendered again from its root many times. The host does this whenever a prop of the bridged component changes identity, such as an inline callback.

## How to fix it

Pass stable props (`useCallback`, `useMemo`, constants) to the bridged component, and keep fast-changing values out of them.

Suppress or retarget with `rules["runtime/bridge-rerender"]` set to `"off"` or a severity, see [Suppressions and allowlists](../../suppressions.md).

## Sources

- [Official source](https://module-federation.io/plugin/plugins/observability-plugin)
- [Official source](https://github.com/module-federation/core/blob/main/packages/bridge/bridge-react/src/remote/RemoteAppWrapper.tsx)
