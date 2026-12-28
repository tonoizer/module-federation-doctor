---
"@tonoizer/mfdoctor": patch
---

Fix the CLI doing nothing and exiting 0 when npm runs it through its `node_modules/.bin` symlink. CI gates that install mfdoctor with npm now report real results.

- Read the array and mixed forms of `exposes`, `remotes`, and `shared`, and take a remote's name from the `name@entry` shorthand so aliased remotes match their producer.
- Treat `shared: { react: "react" }` as a module request, not a version.
- Stop reporting `promise new Promise(...)` remotes as invalid entries, and check scoped remotes such as `@acme/cart@http://...` for plain HTTP.
- Keep package, expose, and remote names such as `js-cookie` in `project.json` instead of redacting their values.
- Strip the project root only where it is a whole path, so remote URLs such as `https://cdn.example.com/app/` stay intact.
- `probe` and `compare`: apply the timeout to the response body, join the remote entry path and name, report `publicPath: "auto"` as is, and block `[::]`.
- Give every SARIF result a location so GitHub code scanning displays it.
- Point the `capabilities` pinning hint at a tag that exists.
- Stop `baseline update` from duplicating fingerprint-only entries, and reject empty `--baseline=` and `--out=` values.
