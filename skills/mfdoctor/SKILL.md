---
name: mfdoctor
description: >-
  mfdoctor (@tonoizer/mfdoctor) diagnosis and fix playbook. Use when the user
  asks to run mfdoctor, interpret findings, fix Module Federation doctor
  issues, or decide whether a project is green. Enforces capabilities → check
  JSON → prompt → rebuild. Never add suppressions or run network commands
  (including `compare` and `probe`) unless explicitly requested. Never claim
  green from check alone.
---

# mfdoctor

Follow this playbook when using `@tonoizer/mfdoctor`. Prefer CLI/plugin JSON
over guessing or scraping terminal ANSI.

## Intended loop

1. **capabilities**, discover the versioned CLI contract (no project config, no
   network):

   ```bash
   mfdoctor capabilities
   ```

2. **check (JSON)**, run offline analysis and keep machine-readable artifacts
   on disk:

   ```bash
   mfdoctor check --ci --format terminal,json,sarif \
     --diagnostics-dir .mf/doctor/diagnostics
   ```

3. **prompt**, load structured fix guidance for a finding from the saved
   report:

   ```bash
   mfdoctor prompt --finding <ruleId|fingerprint> .mf/doctor/report.json
   ```

4. **rebuild / re-check**, apply a narrow fix for that finding, rebuild with a
   mfdoctor adapter when emit evidence is needed, then re-run `check` (and
   `workspace` / `federation` in monorepos) until policy passes.

## Read remediations

Prefer the written report over engine stderr (a failure that already wrote
`.mf/doctor/report.json` does not repeat a long `mfdoctor could not complete`
dump):

- `findings[].suggestion` — how to fix that rule
- `status.incompleteReasons` plus SARIF
  `runs[0].properties.incompleteReasons[].fix` (and Code Scanning
  `invocations[].toolExecutionNotifications`)
- `mfdoctor prompt --finding <ruleId|fingerprint> .mf/doctor/report.json`
- `.mf/doctor/diagnostics/summary.md` when `--diagnostics-dir` was used

## Hard rules

- **No suppressions unless the user asked.** Do not add baselines, severity
  overrides, rule `off`, governance waivers, or allowlists to clear findings
  unless the user explicitly requested suppressions or accepted debt.
- **No network command (including `compare` and `probe`) unless explicitly requested.**
  Do not fetch deployed manifests, CDN URLs, or remoteEntry endpoints unless
  the user explicitly requests a network operation.
- **Do not claim green from `check` alone.** Offline `check` is config/static
  analysis. Before claiming green, require plugin emit evidence (a build with a
  mfdoctor adapter that writes `.mf/doctor/project.json`) and, in monorepos, the
  workspace/federation gate. Treat exit code `2` and `doctor/partial-analysis`
  as incomplete analysis, not a pass.

## Evidence v2 stays legacy by default

All 134 built-in rules are `migrated` to the evidence-aware contract, but
default rollout is still `legacy` until #87. Do not treat
`apps/docs/docs/evidence-aware-rules.md` or ADR 0083 as the live report: CLI,
JSON, SARIF, fingerprints, and custom rules remain V1. Do not change env
defaults, promote scopes to `v2-compat`, or merge the dual rule/federation
bridges. See `EVIDENCE_ROLLOUT_V2.md`.

## Exit codes

| Code | Meaning             |
| ---- | ------------------- |
| `0`  | Policy passed       |
| `1`  | Policy failed       |
| `2`  | Analysis incomplete |

## Out of scope (do not invent)

- MCP servers for mfdoctor
- VS Code problem matchers
- `check --watch`
- HTML UI / `--ui` dashboard
- In-browser doctor / runtime agent injection
- A general `--fix` that mutates the project without a finding-driven change
- New bundler adapters
- A client-bundle doctor
- Scraping private Module Federation fields

For Module Federation concepts (shared, remotes, Bridge, observability), use the
upstream `mf` skill at
https://github.com/module-federation/agent-skills/tree/main/skills/mf.
