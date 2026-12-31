---
name: project-goals
description: >-
  Measurable success criteria and verification bars for mfdoctor and its
  subsystems. Use when judging whether a change is done, whether a gate
  passed, or whether a proposal moves the project toward its goals.
---

# Project goals

A change is done only when the matching bar below is green. Incomplete
analysis is exit `2`, never a pass. Design constraints live in
`.cursor/skills/design-principles/SKILL.md`.

## Project

- `pnpm check` is the single local gate. It must exit `0`.
- `pnpm playbook:check` stays green: `AGENTS.md` and
  `skills/mfdoctor/SKILL.md` share the same commands, flags, hard rules,
  exit codes, and out-of-scope items.
- Built-in rules stay inventoried in `src/rule-inventory.ts` with a demo
  tag (`showcase`, `unit`, or `emit`). `pnpm inventory:check` (via
  `pnpm check`) fails when a tag is missing or mismatched.
- CLI JSON and SARIF stay the machine contract. When that contract
  changes, refresh
  `.cursor/skills/verify-mfdoctor/evidence/capabilities/` and
  `.cursor/skills/verify-mfdoctor/evidence/check/` in the same pull
  request.
- Behavior changes need tests. User-visible package changes need a
  changeset.

## Parser and graph

`test/unit/parser-graph-invariants.test.ts` (`pnpm test:unit`) must keep
holding:

- malformed or fuzzed parser inputs throw `Error` and do not crash
- identical inputs produce byte-identical diagnostics, baselines, and
  evidence graphs
- failed analysis, `--require-complete` incomplete analysis, and unmatched
  federation globs never exit `0`

## Analysis cost

Limits live in `benchmarks/analysis-cost-baseline.json`. Semantic results
live in `benchmarks/analysis-cost-expected.json`. CI never updates those
files automatically.

- Absolute matrix: `pnpm benchmark:analysis` on Node 22, 24, and 26
  (`.github/workflows/analysis-benchmark.yml`). Wall time and high-water
  RSS must stay inside the committed `maxWallTimeMs` and `maxRssBytes`
  ceilings. Repeat-run parity and semantic equality against the expected
  file must hold.
- Pull requests also run ABBA against `main`:
  `pnpm benchmark:analysis:abba`. Semantic output and fingerprints must
  stay equal to `main`.

## Package, dogfood, and E2E

- Tarball: `pnpm pack:check` on Node 22, 24, and 26
  (`.github/workflows/package.yml`). The published archive includes
  `AGENTS.md` and `skills/mfdoctor/SKILL.md`, and an isolated consumer
  can load the packed package.
- Dogfood: `.github/workflows/doctor.yml` builds the mixed and nested
  examples (`pnpm test:examples`, `pnpm test:nested`) and runs the
  workspace/federation gate on those trees.
- E2E: `pnpm test:e2e` (`.github/workflows/e2e.yml`) keeps the healthy
  mixed-federation path green and the intentional issues path red, with
  the expected findings.

Prove CLI and post-emit behavior with
`.cursor/skills/verify-mfdoctor/SKILL.md`. Reproduce a reported bug with
`.cursor/skills/repro-mfdoctor/SKILL.md`.

## Non-goals

Do not add items from the `AGENTS.md` out-of-scope list. A bundler adapter
is allowed only when the maintainer asks. Do not merge pull requests. Keep
each pull request to one purpose.
