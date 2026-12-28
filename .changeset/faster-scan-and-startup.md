---
"@tonoizer/mfdoctor": patch
---

Scan sources and start up faster. Source files are parsed off the main thread, and the AST is only walked when a file uses `require()` or the federation runtime API. The CLI loads analysis modules per command, and evidence schemas compile on first use. Findings and reports are unchanged.
