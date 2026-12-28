---
title: CLI-Befehlsreferenz
description: mfdoctor lokal und in der CI ausführen, für einen Workspace, gegen Laufzeitspuren oder gegen ein bereitgestelltes Manifest.
---

<!-- mfdoctor locale: de. Technische Bezeichner, CLI-Flags, Regel-IDs, Links und Codebeispiele bleiben byte-kompatibel mit dem kanonischen englischen Vertrag. -->

> Dies ist die deutsche mfdoctor-Dokumentation. Technische Bezeichner, CLI-Flags, Regel-IDs und Codebeispiele bleiben unverändert, damit die Inhalte zwischen den Sprachen vollständig kompatibel bleiben. Verwenden Sie den Sprachumschalter für die kanonische englische Fassung.

# CLI command reference

The **build plugin** is the primary mfdoctor experience. Use the CLI for a local
check, a cross-project federation gate, baseline maintenance, runtime trace
correlation, or a deliberate deployed-manifest probe. mfdoctor is not a CLI-only
source scanner and does not inject an agent into the browser. The build plugin
remains the primary integration; use the CLI for tasks outside a bundler emit.

Agents: `mfdoctor check` is tier 1 (config/static). Do **not** claim green from
check alone, finish plugin emit plus the workspace gate, and never ignore
`doctor/partial-analysis`. See the [agent loop](./agent-loop.md).

After installing `@tonoizer/mfdoctor` as a development dependency, run the
binary through your package manager or a package script:

```bash
pnpm exec mfdoctor check
```

The examples below use the shorter `mfdoctor` form.

## Einen Befehl auswählen

| Command                                      | Use it for                                                                                 | Network access            |
| -------------------------------------------- | ------------------------------------------------------------------------------------------ | ------------------------- |
| [`check`](#check-one-project)                | Analyze one project or checkout (tier 1, not a full green claim alone)                     | No                        |
| [`workspace`](#check-a-workspace)            | Discover built mfdoctor project facts below one or more roots and gate the full federation | No                        |
| [`federation`](#check-a-federation)          | Analyze explicit `project.json` globs, or use workspace discovery explicitly               | No                        |
| [`baseline`](#manage-a-baseline)             | Generate, extend, or prune accepted finding fingerprints                                   | No                        |
| [`runtime`](#correlate-a-runtime-trace)      | Correlate an Observability export with local mfdoctor project facts                        | No                        |
| [`prompt`](#print-agent-fix-prompts)         | Reprint fix prompts from a saved mfdoctor report                                           | No                        |
| [`rules`](#inspect-the-rule-catalog)         | Inspect all built-in rules or one rule's metadata                                          | No                        |
| [`capabilities`](#discover-cli-capabilities) | Print the versioned machine-readable CLI contract                                          | No                        |
| [`probe`](#probe-a-deployed-manifest)        | Validate a deployed manifest and optionally its remote entry                               | **Yes, explicit request** |
| [`compare`](#compare-deployed-manifests)     | Diff two or more deployed manifests (name, exposes, shared, publicPath, remoteEntry)       | **Yes, explicit request** |

mfdoctor loads an optional `mfdoctor.config.ts`; command-line flags override its
values. Use `extends` for [named presets and shareable policy packs](./policy-packs.md).

## CLI-Fähigkeiten ermitteln

```bash
mfdoctor capabilities
```

This command prints a versioned JSON contract without loading project
configuration or accessing the network. Agents and wrappers can use it to
discover supported commands, output formats, public schema paths, exit-code
meanings, noninteractive handoff commands, explicit non-goals, analysis
completeness boundaries, GitHub Action identity, network policy, and the
bundler matrix derived from
[`fixtures/compatibility-matrix.json`](https://github.com/tonoizer/module-federation-doctor/blob/main/fixtures/compatibility-matrix.json).
Validate the payload with the shipped
[`capabilities.schema.json`](https://github.com/tonoizer/module-federation-doctor/blob/main/schemas/capabilities.schema.json)
when integrating across package versions.

## Paketversion ausgeben

```bash
mfdoctor --version
mfdoctor -v
```

Both aliases print the installed `@tonoizer/mfdoctor` package version and exit
without loading project configuration or accessing the network.

## Ein Projekt prüfen

```bash
mfdoctor check
```

Analyzes the current working directory. Use a positional path to analyze a
different project:

```bash
mfdoctor check packages/host --ci
```

`--ci` applies CI policy even when mfdoctor does not detect a CI environment. It
defaults `failOn` to `error` and output to terminal, JSON, and SARIF. Local
development defaults `failOn` to `never`, so findings print without breaking
the build.

### Report-Formate auswählen

```bash
mfdoctor check --format terminal,json,sarif
```

Accepted formats are `terminal`, `json`, and `sarif`. JSON and SARIF artifacts
are written below `.mf/doctor/`. A format list containing only `json` or `sarif`
does not add human-readable terminal output. SARIF includes per-rule
`help.text`, result `properties.fix`, and `runs[0].properties.incompleteReasons`
remediations, see [Report schemas](./report-schemas.md#sarif-remediations).

### Require complete evidence

`--require-complete` is an opt-in gate for `check`, `workspace`, and
`federation`. It returns exit `1` whenever the report is incomplete: missing
post-emit evidence, partial bundler coverage, missing enhanced stats, source or
budget uncertainty, or any workspace discovery diagnostic. Omit the flag to
preserve the legacy behavior, including exit `2` for incomplete workspace
analysis.

```bash
mfdoctor check --require-complete
mfdoctor workspace --require-complete
mfdoctor federation --workspace --require-complete
```

### Emit JSON on stdout without writing files

```bash
mfdoctor check --output -
mfdoctor check --no-write
mfdoctor check --output - --no-write
```

- `--output -` prints the report JSON on stdout. Agent prompts are not written
  to that stream; terminal findings move to stderr.
- `--no-write` skips report artifacts on disk (`project.json`, `report.json`,
  `results.sarif`). When JSON formats are active, the report still goes to
  stdout.
- Default file output under `.mf/doctor/` is unchanged when these flags are
  omitted.

### Akzeptierte technische Schulden anwenden

```bash
mfdoctor check --baseline ./mfdoctor.baseline.json
```

Matching findings remain visible but are marked as suppressed and do not fail
policy by default. Treat the file as tracked debt and shrink it as issues are
fixed. See [Fingerprint baselines](./baselines.md).

### Terminalausgabe steuern

```bash
mfdoctor check --verbose
mfdoctor check --no-score
mfdoctor check --no-prompt
mfdoctor check --prompt
```

- mfdoctor is quiet when a check has no findings and analysis is complete.
  Incomplete empty reports still print their status and next action. `--verbose`
  restores the green success line for complete checks.
- `--no-score` hides the terminal health score. Report JSON still contains
  `summary.score` and `summary.scoreLabel`.
- `--no-prompt` hides the copy-paste fix prompts printed after findings.
- `--prompt` force-enables those prompts, including when config disables them or CI
  would hide them.
- In CI (standard `CI` / provider env vars, or `mode: "ci"`), prompts are hidden by
  default. Local runs still show them. Opt in with `--prompt`, or dump prompts to
  disk with `--diagnostics-dir` without printing them.

When terminal output is shown, its header reports the policy result, analysis
completeness and reason codes, and next required action before the health score.
An incomplete run does not present a numeric score as a complete health claim.

You can also set `MFDOCTOR_QUIET=0` to show successful checks or
`MFDOCTOR_QUIET=1` to force quiet success. Environment configuration wins over
the file configuration.

### Ein Diagnose-Bundle schreiben

```bash
mfdoctor check --diagnostics-dir .mf/doctor/diagnostics
mfdoctor check --diagnostics-dir .mf/doctor/diagnostics --diagnostics-prompts 10
```

Writes `report.json`, `summary.md`, and `prompts/*.md` to a directory inside the
project root. mfdoctor rejects a diagnostics path that escapes the project.

By default the dump includes the same top-3 prompts as the terminal. Pass
`--diagnostics-prompts <n>` (integer `1`–`25`) or set
`MFDOCTOR_DIAGNOSTICS_PROMPTS` to dump more for agent/CI handoff. Values above
`25` are rejected so the dump stays bounded. Terminal output stays at top-3
regardless of this flag. You can also set `diagnosticsPromptLimit` in
DoctorOptions / config; CLI and that option win over the env var.

## Agenten-Lösungsprompts ausgeben

```bash
mfdoctor prompt
mfdoctor prompt --finding config/name-required
mfdoctor prompt --finding <fingerprint> .mf/doctor/report.json
```

`prompt` reads `.mf/doctor/report.json` by default. Without `--finding`, it
prints up to three prompts for the highest-priority non-suppressed findings.
Pass a rule ID or exact finding fingerprint to print one prompt. This command
does not re-run analysis.

## Einen Workspace prüfen

Build each app with its mfdoctor adapter first so it emits
`.mf/doctor/project.json`, then run one cross-project gate:

```bash
mfdoctor workspace
mfdoctor workspace apps packages --format terminal,json,sarif
mfdoctor workspace apps packages --group checkout
mfdoctor workspace apps packages --require-complete
```

- With no roots, `workspace` searches below the current directory.
- Positional values such as `apps packages` are discovery roots.
- Discovery looks for `**/.mf/doctor/project.json` beneath each root.
- `--group checkout` includes only projects assigned to that explicit
  `federationGroup`, which keeps independent federation graphs separate.

Override the discovery layout only when the defaults do not fit:

```bash
mfdoctor workspace --glob "packages/*/.mf/doctor/project.json"
```

Quote globs so the CLI, not the shell, expands them consistently.

## Eine Federation prüfen

Use `federation --workspace` when you want to spell out that workspace
discovery feeds federation analysis. It runs the same discovery and analysis
path as `workspace`:

```bash
mfdoctor federation --workspace
mfdoctor federation --workspace apps packages --format terminal,json,sarif
mfdoctor federation --workspace apps packages --group checkout
mfdoctor federation --workspace apps packages --require-complete
```

For a hand-tuned CI layout, pass one or more quoted `project.json` patterns
without `--workspace`:

```bash
mfdoctor federation ".mf/doctor/**/project.json"
mfdoctor federation ".mf/doctor/**/project.json" --baseline ./mfdoctor.baseline.json
```

Use `workspace` for normal monorepo discovery. Use explicit `federation` globs
when the reports live in a custom location or CI has already selected an exact
set of project files.

## Manage a baseline

All three commands read `.mf/doctor/report.json` and write
`mfdoctor.baseline.json` by default. The explicit forms are:

```bash
mfdoctor baseline generate .mf/doctor/report.json --out mfdoctor.baseline.json
mfdoctor baseline update .mf/doctor/report.json --out mfdoctor.baseline.json
mfdoctor baseline prune .mf/doctor/report.json --out mfdoctor.baseline.json
```

| Action     | Effect                                                                                             |
| ---------- | -------------------------------------------------------------------------------------------------- |
| `generate` | Replace the output with the unique current finding fingerprints.                                   |
| `update`   | Add new current fingerprints while retaining existing entries. A missing output file starts empty. |
| `prune`    | Remove entries that no longer match the current report. It requires an existing baseline.          |

Review baseline changes like code. Do not automatically update the baseline on
every CI run, because that would silently accept new debt.

## Eine Laufzeitspur korrelieren

Feed an Observability export such as `.mf/observability/latest.json` into the
offline CLI. See
[Observability latest.json → mfdoctor runtime](./observability-runtime.md) for
the full path (inputs, CI, and why there is no in-browser agent).

```bash
mfdoctor runtime ./.mf/observability/latest.json
mfdoctor runtime ./.mf/observability/latest.json ".mf/doctor/**/project.json" --format terminal,json
```

`runtime` reads a user-supplied Module Federation Observability export and
correlates it with local mfdoctor project facts. Project files default to
`.mf/doctor/**/project.json`. You may instead set `runtimeTrace` in
`mfdoctor.config` and omit the trace path.

mfdoctor never fetches URLs found in a trace and never executes remote
JavaScript. It collapses trace URLs to origin plus basename and redacts token,
cookie, authorization, password, secret, `sig`, and `signature` query values,
plus free-text Bearer tokens, before emitting findings.
Incomplete correlation, including missing emit evidence on the matched project
facts, exits `2`. There is no HTML doctor UI and no in-browser mfdoctor agent.

## Regelkatalog prüfen

```bash
mfdoctor rules
mfdoctor rules config/name-required
```

With no rule ID, `rules` prints the machine-readable built-in catalog as JSON.
With one ID, it prints that rule's default severity, category, impact, fix,
supported bundlers, docs path, and official sources. An unknown rule exits `2`.

## Ein bereitgestelltes Manifest prüfen

```bash
mfdoctor probe https://cdn.example.com/mf-manifest.json
mfdoctor probe http://localhost:3001/mf-manifest.json --remote-entry
```

`probe` is a network command and must be run only when explicitly requested. It
downloads the manifest, validates that it looks like a federation manifest, and
prints a small JSON summary. Query strings are removed from output so signed URLs
do not leak into logs.

`--remote-entry` sends a `HEAD` request to the entry named by the manifest and
reports its status, content type, and size. mfdoctor does not download or execute
that JavaScript.

Safety defaults:

- HTTPS is required, except for an initial localhost or loopback URL.
- The timeout is 10 seconds; override it with `--timeout 5000`.
- The manifest limit is 2 MiB; override it with `--max-bytes 1000000`.
- Redirects are revalidated at every hop and limited to five.
- Private, link-local, loopback, and cloud-metadata targets are blocked by the
  public CLI probe.
- URLs containing user names or passwords are rejected.

An unreachable or invalid target exits `2`. A valid manifest whose requested
remote entry returns an HTTP error exits `1`.

## Compare deployed manifests

```bash
mfdoctor compare https://cdn.example.com/mf-manifest.json https://canary.example.com/mf-manifest.json
mfdoctor compare https://a.example/mf-manifest.json https://b.example/mf-manifest.json --remote-entry --format json,sarif
```

`compare` is a network command and must be run only when explicitly requested. It
reuses the same network policy as [`probe`](#probe-a-deployed-manifest): HTTPS
(loopback HTTP only for the initial URL), SSRF blocking, redirect revalidation,
timeout, and size limits. It never downloads or executes remote JavaScript.
`--remote-entry` adds a `HEAD` check so remote entry HTTP status is part of the
diff.

The first URL is the baseline. Each remaining URL is a candidate. Diffs cover
`name`, `exposes`, `shared` (name and version), `publicPath`, `remoteEntry`, and
optional `remoteEntryStatus`.

Exit codes: `0` no material diff, `1` diffs found, `2` usage or fetch error.
With `--format`, JSON lands at `.mf/doctor/compare.json` and SARIF at
`.mf/doctor/compare.sarif`. Without `--format`, a human summary prints to
stdout.

## CLI-Fehler

Usage and I/O failures print a structured stderr block and exit `2` (or `1` when
`--require-complete` turns missing project facts into a policy failure). Agents
should parse these keys instead of scraping the full help dump:

```text
error: usage-error
Unknown command: chek
Did you mean: check

fix: Replace `chek` with `check`. Run `mfdoctor --help` or `mfdoctor capabilities` for the command list.
next: mfdoctor check --help

Usage:
  mfdoctor check [root]
```

`error:` is a capabilities `operations.commands.<command>.errorCodes` id
(`usage-error`, `finding-not-found`, `rule-not-found`, `invalid-report`,
`invalid-project-facts`, `ssrf-blocked`, …). `fix:` is the concrete next step.
`next:` is a copy-paste command. `mfdoctor <command> --help` prints focused
usage for that command. Terminal findings still include `fix:` per rule plus a
`Next action:` line that names `mfdoctor prompt --finding <ruleId>` when policy
fails.

## Exit codes

| Code | Meaning                                                                                                                      |
| ---- | ---------------------------------------------------------------------------------------------------------------------------- |
| `0`  | Analysis completed and the active policy passed, or compare found no material diff.                                          |
| `1`  | Findings failed policy, a requested remote entry returned an HTTP error, or compare found diffs.                             |
| `2`  | Usage arguments, missing inputs, incomplete analysis without `--require-complete`, an unknown rule, or another hard failure. |

## GitHub Actions

Host teams copy this consumer workflow, ordinary Node + your package manager.
It does **not** use Vite Plus, `vp`, or this repository's `setup-vp` action.

Run the workspace gate only after every federated app that registers an
mfdoctor adapter has built (so `.mf/doctor/project.json` facts exist). Pin the
Action to a **release tag** (not `@main`) so CI stays reproducible:

```yaml
name: mfdoctor

on:
  push:
    branches: [main]
  pull_request:

permissions:
  contents: read
  security-events: write

jobs:
  federation:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v5

      - uses: pnpm/action-setup@v4
        with:
          version: 9

      - uses: actions/setup-node@v4
        with:
          node-version: 22
          cache: pnpm

      - run: pnpm install --frozen-lockfile
      # Production build for each host/remote that registers an mfdoctor adapter.
      - run: pnpm run build

      - uses: tonoizer/module-federation-doctor/.github/actions/workspace-federation-gate@2.0.5
        with:
          roots: .
          cli: pnpm exec mfdoctor
          formats: terminal,json,sarif
```

npm or Yarn work the same way: install with `npm ci` / `yarn install --frozen-lockfile`,
build with your usual script, then set `cli: npx mfdoctor` or `cli: yarn mfdoctor`.
With npm, use a version newer than 2.0.5. In 2.0.5 and earlier, the command that npm
links exits 0 without running any check.

The Action **requires** a runnable `mfdoctor` / `@tonoizer/mfdoctor` CLI (via the
`cli` input). Missing CLI is a hard failure. If the job has not installed the
package yet, set `install: true` (optionally with `package-spec:
@tonoizer/mfdoctor@<version>`).

`upload-sarif` defaults to `true` and needs `permissions.security-events: write`.
If that permission is missing, the Action fails with an actionable error instead
of a quiet upload miss. Set `upload-sarif: "false"` when you do not want code
scanning upload.

A ready-to-copy file lives at
[`examples/ci/github-actions-mfdoctor.yml`](https://github.com/tonoizer/module-federation-doctor/blob/main/examples/ci/github-actions-mfdoctor.yml).

Optional action inputs are `build-command`, `globs`, `install`, `package-spec`,
`require-complete`, `upload-sarif`, and `upload-artifact`. Set
`require-complete: true` to make incomplete evidence fail the gate. In strict
mode the Action always requests JSON, clears the prior report/SARIF files, and
checks report shape plus current-run freshness before upload. You can also skip
the Action and run the CLI directly:

```bash
pnpm exec mfdoctor workspace --format terminal,json,sarif
```

Upload `.mf/doctor/results.sarif` with `github/codeql-action/upload-sarif` when
code scanning is enabled.
