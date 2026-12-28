<!-- mfdoctor locale: de. Technische Bezeichner, CLI-Flags, Regel-IDs, Links und Codebeispiele bleiben byte-kompatibel mit dem kanonischen englischen Vertrag. -->

> Dies ist die deutsche mfdoctor-Dokumentation. Technische Bezeichner, CLI-Flags, Regel-IDs und Codebeispiele bleiben unverändert, damit die Inhalte zwischen den Sprachen vollständig kompatibel bleiben. Verwenden Sie den Sprachumschalter für die kanonische englische Fassung.

# `vite/manual-chunks-conflict`

- Kategorie: **reliability**
- Standardschweregrad: **info**

## Problem

Custom manualChunks / codeSplitting.groups can fight federation bootstrap chunk ownership and create init-order cycles. This is an advisory signal because static config cannot prove a runtime cycle for every framework.

## So beheben Sie das Problem

Keep federation runtime chunks isolated. Since `@module-federation/vite` 1.21.0 the plugin ignores object-form `manualChunks` and any `manualChunks` in Rolldown builds, so use the function form or `output.codeSplitting.groups`. Treat the finding as informational until a production build or runtime trace confirms an ordering problem.

Suppress or retarget with `rules["vite/manual-chunks-conflict"]` set to `"off"` or a severity, see [Suppressions and allowlists](../../suppressions.md).

## Quellen

- [Official source](https://github.com/module-federation/vite)
- [Official source](https://github.com/module-federation/vite/pull/1136)
