<!-- mfdoctor locale: de. Technische Bezeichner, CLI-Flags, Regel-IDs, Links und Codebeispiele bleiben byte-kompatibel mit dem kanonischen englischen Vertrag. -->

> Dies ist die deutsche mfdoctor-Dokumentation. Technische Bezeichner, CLI-Flags, Regel-IDs und Codebeispiele bleiben unverändert, damit die Inhalte zwischen den Sprachen vollständig kompatibel bleiben. Verwenden Sie den Sprachumschalter für die kanonische englische Fassung.

# `config/external-runtime-with-exposes`

- Kategorie: **correctness**
- Standardschweregrad: **error**

## Problem

`@module-federation/enhanced` throws when a runtime provider also exposes modules. `@module-federation/vite` did the same before 1.22.0.

## So beheben Sie das Problem

Move `provideExternalRuntime` to the top consumer or remove exposes. On Vite, upgrade `@module-federation/vite` to >=1.22.0 instead.

Suppress or retarget with `rules["config/external-runtime-with-exposes"]` set to `"off"` or a severity, see [Suppressions and allowlists](../../suppressions.md).

## Quellen

- [Official source](https://module-federation.io/configure/experiments.html)
- [Official source](https://github.com/module-federation/vite/pull/1295)
