---
"@tonoizer/mfdoctor": minor
---

Report two hidden Bridge costs from Observability recordings in `mfdoctor runtime`, both as `info`: `runtime/bridge-rerender` when a mounted remote app is rendered again from its root 10 times or more, and `runtime/bridge-route-fanout` when one navigation sends several popstate events. The command also reads the saved output of `divebell eval`.
