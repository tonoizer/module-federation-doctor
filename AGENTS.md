# mfdoctor

Use this file when installing or running `@tonoizer/mfdoctor`, or when changing
this repository. After `pnpm add -D @tonoizer/mfdoctor`, it ships at
`node_modules/@tonoizer/mfdoctor/AGENTS.md`. The same consumer playbook is
packaged as `skills/mfdoctor/SKILL.md`. `pnpm check` fails when those two drift
on commands, flags, or hard rules.

## Package users

Prefer this package's CLI/plugin JSON over guessing or scraping terminal ANSI.

### Intended loop

1. **capabilities**, discover the versioned CLI contract (no project config, no
   network):

   ```bash
   mfdoctor capabilities
   ```

2. **check (JSON)**, run offline analysis and keep machine-readable artifacts
   on disk (do not scrape ANSI terminal output):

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

### Read remediations

Prefer the written report over engine stderr (a failure that already wrote
`.mf/doctor/report.json` does not repeat a long `mfdoctor could not complete`
dump):

- `findings[].suggestion` — how to fix that rule
- `status.incompleteReasons` plus SARIF
  `runs[0].properties.incompleteReasons[].fix` (and Code Scanning
  `invocations[].toolExecutionNotifications`)
- `mfdoctor prompt --finding <ruleId|fingerprint> .mf/doctor/report.json`
- `.mf/doctor/diagnostics/summary.md` when `--diagnostics-dir` was used

### Hard rules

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

### Evidence v2 stays legacy by default

All 132 built-in rules are `migrated` to the evidence-aware contract, but
default rollout is still `legacy` until #87. Do not treat
`apps/docs/docs/evidence-aware-rules.md` or ADR 0083 as the live report: CLI,
JSON, SARIF, fingerprints, and custom rules remain V1. Do not change env
defaults, promote scopes to `v2-compat`, or merge the dual rule/federation
bridges. See `EVIDENCE_ROLLOUT_V2.md`.

### Exit codes

| Code | Meaning             |
| ---- | ------------------- |
| `0`  | Policy passed       |
| `1`  | Policy failed       |
| `2`  | Analysis incomplete |

### Out of scope (do not invent)

mfdoctor does not ship or expect agents to invent:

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

## Repository contributors

Diagnosing a consumer app stays in the package-user loop above.

### Design principles

- Zero false positives: a built-in finding must be justified by public config,
  emit, or a documented contract.
- Bounded analysis cost: honor analysis budgets. Incomplete analysis is exit
  `2`, never a silent pass.
- Post-emit doctor: adapters read public build outputs only.
- Fail closed: missing publish times, incomplete analysis, and drift checks
  fail the gate.

### Project goals

- `pnpm check` is the single local gate.
- Built-in rules stay inventoried in `src/rule-inventory.ts` with a demo tag.
- CLI JSON and SARIF stay the machine contract.

### Non-goals

Do not add items from the out-of-scope list. A bundler adapter is allowed only
when the maintainer asks. Do not merge pull requests. Keep each pull request to
one purpose.

### Gate

```bash
pnpm install && pnpm build
pnpm check
```

Every `vp run` task needs `dist/`. When `vp` is not found, use `pnpm exec vp`.
`vp run policy:check` keeps the ten-day `minimumReleaseAge` gate (strict, fail
closed when a publish time is missing) and allows only exact excludes that
`pnpm-lock.yaml` already installs. If a version is too new, regenerate the
lockfile onto a version that clears the gate.

Behavior changes need tests. User-visible package changes need a changeset.
See `CONTRIBUTING.md`.

### Skills

- Consumer diagnosis: `skills/mfdoctor/SKILL.md`
- Reproduce a bug, then land the regression test and minimal fix in one
  ready-for-review pull request: `.cursor/skills/repro-mfdoctor/SKILL.md`
- Prove CLI and post-emit behavior: `.cursor/skills/verify-mfdoctor/SKILL.md`

When a CLI output contract changes, refresh the canonical
`.cursor/skills/verify-mfdoctor/evidence/capabilities/` and
`.cursor/skills/verify-mfdoctor/evidence/check/` examples in the same pull
request.

Do not wait for CI in a `sleep`, `while`, or `--watch` command. Read the checks
once. When some are pending, say which, say what you will not do until they
finish, and end the turn, or use a tool that wakes you on CI events.

When a pull request can't be opened, put its full title and description in the
final message. The reader can't open files on your machine.
