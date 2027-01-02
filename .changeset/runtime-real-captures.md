---
"@tonoizer/mfdoctor": patch
---

Make `mfdoctor runtime` work on real Observability captures: accept the current `shared-registered` outcome, read up to 100 reports instead of 24 and keep load failures ahead of routine share registrations, match the Vite plugin's generated remote names through their alias, and stop `runtime` and `federation` project globs from following `node_modules` symlinks, which could hang in pnpm workspaces.
