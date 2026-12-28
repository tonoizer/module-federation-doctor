Three small bugs, please fix them and get them ready for review:

- A health score of exactly 75 is labelled "OK", it should be "Great".
- split-chunks: `remoteEntry.mjs` and `remoteEntry.cjs` keep their extension when we compare chunk names, only `.js` is stripped.
- `extractPublicExternals("")` returns `[""]`, empty names should be ignored like they are for object keys.
