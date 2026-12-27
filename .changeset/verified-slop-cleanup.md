---
"@tonoizer/mfdoctor": patch
---

Drop the empty `builds[].capabilities.patternProperties` object from the published project schema. The field already rejected unknown keys through `additionalProperties: false`.

Stop listing an unused `moduleFederation` evidence read on `config/split-chunks-mf-runtime`. The rule judges observed splitChunks facts and does not inspect Module Federation config.
