<!-- mfdoctor locale: de. Technische Bezeichner, CLI-Flags, Regel-IDs, Links und Codebeispiele bleiben byte-kompatibel mit dem kanonischen englischen Vertrag. -->

> Dies ist die deutsche mfdoctor-Dokumentation. Technische Bezeichner, CLI-Flags, Regel-IDs und Codebeispiele bleiben unverändert, damit die Inhalte zwischen den Sprachen vollständig kompatibel bleiben. Verwenden Sie den Sprachumschalter für die kanonische englische Fassung.

# `vite/ignore-origin`

- Kategorie: **tooling**
- Standardschweregrad: **info**

## Problem

`ignoreOrigin` is deprecated in `@module-federation/vite` and has no effect: the dev server always loads the remote entry from its own origin.

## So beheben Sie das Problem

Remove `ignoreOrigin`. Set Vite `server.origin` when remote consumers need another public origin.

Suppress or retarget with `rules["vite/ignore-origin"]` set to `"off"` or a severity, see [Suppressions and allowlists](../../suppressions.md).

## Quellen

- [Official source](https://github.com/module-federation/vite)
- [Official source](https://github.com/module-federation/vite/pull/1740)
