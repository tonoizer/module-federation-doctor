<!-- mfdoctor locale: de. Technische Bezeichner, CLI-Flags, Regel-IDs, Links und Codebeispiele bleiben byte-kompatibel mit dem kanonischen englischen Vertrag. -->

> Dies ist die deutsche mfdoctor-Dokumentation. Technische Bezeichner, CLI-Flags, Regel-IDs und Codebeispiele bleiben unverändert, damit die Inhalte zwischen den Sprachen vollständig kompatibel bleiben. Verwenden Sie den Sprachumschalter für die kanonische englische Fassung.

# `shared/react-family-mismatch`

- Kategorie: **correctness**
- Standardschweregrad: **warning**

## Problem

React and its renderer can come from different providers when their shared entries use different scopes or only one of them has a local fallback, which breaks hooks and context.

## So beheben Sie das Problem

Use the same `shareScope` and `import` setting for `react`, `react-dom`, and their shared subpaths.

Suppress or retarget with `rules["shared/react-family-mismatch"]` set to `"off"` or a severity, see [Suppressions and allowlists](../../suppressions.md).

## Quellen

- [Official source](https://module-federation.io/configure/shared.html)
- [Official source](https://github.com/module-federation/vite/pull/1616)
