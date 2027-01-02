<!-- mfdoctor locale: de. Technische Bezeichner, CLI-Flags, Regel-IDs, Links und Codebeispiele bleiben byte-kompatibel mit dem kanonischen englischen Vertrag. -->

> Dies ist die deutsche mfdoctor-Dokumentation. Technische Bezeichner, CLI-Flags, Regel-IDs und Codebeispiele bleiben unverändert, damit die Inhalte zwischen den Sprachen vollständig kompatibel bleiben. Verwenden Sie den Sprachumschalter für die kanonische englische Fassung.

# `runtime/bridge-rerender`

- Kategorie: **performance**
- Standardschweregrad: **info**

## Problem

A recording shows a mounted Bridge remote app rendered again from its root many times. The host does this whenever a prop of the bridged component changes identity, such as an inline callback.

## So beheben Sie das Problem

Pass stable props (`useCallback`, `useMemo`, constants) to the bridged component, and keep fast-changing values out of them.

Suppress or retarget with `rules["runtime/bridge-rerender"]` set to `"off"` or a severity, see [Suppressions and allowlists](../../suppressions.md).

## Quellen

- [Official source](https://module-federation.io/plugin/plugins/observability-plugin)
- [Official source](https://github.com/module-federation/core/blob/main/packages/bridge/bridge-react/src/remote/RemoteAppWrapper.tsx)
