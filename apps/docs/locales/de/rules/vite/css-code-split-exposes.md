<!-- mfdoctor locale: de. Technische Bezeichner, CLI-Flags, Regel-IDs, Links und Codebeispiele bleiben byte-kompatibel mit dem kanonischen englischen Vertrag. -->

> Dies ist die deutsche mfdoctor-Dokumentation. Technische Bezeichner, CLI-Flags, Regel-IDs und Codebeispiele bleiben unverändert, damit die Inhalte zwischen den Sprachen vollständig kompatibel bleiben. Verwenden Sie den Sprachumschalter für die kanonische englische Fassung.

# `vite/css-code-split-exposes`

- Kategorie: **correctness**
- Standardschweregrad: **warning**

## Problem

With `build.cssCodeSplit: false` (the Vite library mode default) the single stylesheet belongs to no expose, so consumers render exposed modules without their CSS.

## So beheben Sie das Problem

Set `build.cssCodeSplit: true`, or `bundleAllCSS: true` in the federation options.

Suppress or retarget with `rules["vite/css-code-split-exposes"]` set to `"off"` or a severity, see [Suppressions and allowlists](../../suppressions.md).

## Quellen

- [Official source](https://github.com/module-federation/vite)
- [Official source](https://github.com/module-federation/vite/pull/1755)
