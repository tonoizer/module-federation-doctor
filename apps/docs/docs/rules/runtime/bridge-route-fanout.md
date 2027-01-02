# `runtime/bridge-route-fanout`

- Category: **performance**
- Default severity: **info**

## Issue

Each mounted Bridge remote app sends its own popstate event for a host navigation, and every router on the page handles all of them.

## How to fix it

Mount only the routed remotes the current page needs, so that one navigation sends fewer popstate events.

Suppress or retarget with `rules["runtime/bridge-route-fanout"]` set to `"off"` or a severity, see [Suppressions and allowlists](../../suppressions.md).

## Sources

- [Official source](https://module-federation.io/plugin/plugins/observability-plugin)
- [Official source](https://github.com/module-federation/core/blob/main/packages/bridge/bridge-react/src/remote/router-component/component.tsx)
