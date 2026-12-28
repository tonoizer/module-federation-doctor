<!-- mfdoctor locale: de. Technische Bezeichner, CLI-Flags, Regel-IDs, Links und Codebeispiele bleiben byte-kompatibel mit dem kanonischen englischen Vertrag. -->

> Dies ist die deutsche mfdoctor-Dokumentation. Technische Bezeichner, CLI-Flags, Regel-IDs und Codebeispiele bleiben unverändert, damit die Inhalte zwischen den Sprachen vollständig kompatibel bleiben. Verwenden Sie den Sprachumschalter für die kanonische englische Fassung.

# `config/nextjs-integration-removed`

- Kategorie: **tooling**
- Standardschweregrad: **warning**

## Problem

Module Federation core removed the Next.js integration, so `@module-federation/nextjs-mf` gets no new releases with the next major version.

## So beheben Sie das Problem

Stay on the published versions or migrate before adopting the next `@module-federation/*` major release.

Suppress or retarget with `rules["config/nextjs-integration-removed"]` set to `"off"` or a severity, see [Suppressions and allowlists](../../suppressions.md).

## Quellen

- [Official source](https://github.com/module-federation/core/pull/5387)
