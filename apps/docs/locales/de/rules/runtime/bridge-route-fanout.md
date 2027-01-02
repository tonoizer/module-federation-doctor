<!-- mfdoctor locale: de. Technische Bezeichner, CLI-Flags, Regel-IDs, Links und Codebeispiele bleiben byte-kompatibel mit dem kanonischen englischen Vertrag. -->

> Dies ist die deutsche mfdoctor-Dokumentation. Technische Bezeichner, CLI-Flags, Regel-IDs und Codebeispiele bleiben unverändert, damit die Inhalte zwischen den Sprachen vollständig kompatibel bleiben. Verwenden Sie den Sprachumschalter für die kanonische englische Fassung.

# `runtime/bridge-route-fanout`

- Kategorie: **performance**
- Standardschweregrad: **info**

## Problem

Each mounted Bridge remote app sends its own popstate event for a host navigation, and every router on the page handles all of them.

## So beheben Sie das Problem

Mount only the routed remotes the current page needs, so that one navigation sends fewer popstate events.

Suppress or retarget with `rules["runtime/bridge-route-fanout"]` set to `"off"` or a severity, see [Suppressions and allowlists](../../suppressions.md).

## Quellen

- [Official source](https://module-federation.io/plugin/plugins/observability-plugin)
- [Official source](https://github.com/module-federation/core/blob/main/packages/bridge/bridge-react/src/remote/router-component/component.tsx)
