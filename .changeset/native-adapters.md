---
"@tonoizer/mfdoctor": minor
---

Make the build adapters work without repeated options and in more build setups.

- Rsbuild: read the federation options from `@module-federation/rsbuild-plugin`, Rsbuild's `moduleFederation.options`, or `tools.rspack`.
- Vite: read normalized `@module-federation/vite` options correctly, so upstream defaults no longer cause false findings such as `config/filename-invalid`.
- Vite: join the client and server environments of an app build into one report instead of overwriting the client result.
- Nuxt: support `builder: "rspack"`, and print client and server findings once.
- Watch mode: keep the watcher running after a policy failure, and print unchanged findings as one line.
- Find manifest and stats files with a custom `manifest.fileName`.
- webpack and Rspack dev servers: read the manifest and stats from the in-memory output, so `serve` no longer reports a false `doctor/partial-analysis` or uses a stale file from `dist`.
