---
name: design-principles
description: >-
  Durable architectural and rule-design principles for mfdoctor. Use when
  choosing a design, adding or changing a built-in rule, or judging whether a
  proposal belongs in this repository.
---

# Design principles

Load this skill before a design choice, a new built-in rule, or a scope
change. Apply the principles in order. When two conflict, the earlier one
wins unless a later principle names an explicit exception.

Success bars live in `.cursor/skills/project-goals/SKILL.md`. A new ask is
checked with `.cursor/skills/empirical-research/SKILL.md`. Consumer diagnosis
stays on `AGENTS.md` (`## Package users`) and `skills/mfdoctor/SKILL.md`.

## 1. Post-emit doctor

mfdoctor is plugin-primary and CLI-complementary. Adapters run after emit in
Node and read public build outputs only: manifests, stats, and documented
Module Federation options. They pass through the public options the app
supplied. They never inject mfdoctor into browser assets. See
`CONTRIBUTING.md` (Adapter contract).

## 2. Zero false positives

A built-in finding must be justified by public config, emit, or a documented
contract. If the evidence is missing or ambiguous, report incomplete analysis
or stay silent. Do not guess.

## 3. Public evidence only

Collect facts from documented config, emitted artifacts, and public schemas.
Do not scrape private Module Federation fields, plugin instance state, or
undocumented internals. Record capabilities honestly when optional evidence
is unavailable.

## 4. Bounded analysis cost

Honor `analysisBudgets`. Hitting a file, byte, artifact, evidence, wall-time,
or RSS limit is incomplete analysis (exit `2` or `doctor/partial-analysis`),
never a silent pass and never a conclusive finding from clipped input.

## 5. Deterministic diagnostics

The same inputs produce the same findings, fingerprints, JSON, and SARIF.
File and artifact selection is sorted. Concurrency must not change order.
Seeded parser and graph invariants in
`test/unit/parser-graph-invariants.test.ts` are the crash, identity, and
fail-closed bar.

## 6. Fail closed

Missing publish times, incomplete analysis, playbook drift, and inventory
drift fail the gate. Exit `2` is incomplete, not green.

## 7. Machine contract

CLI JSON and SARIF stay the machine contract. Prefer those artifacts over
ANSI terminal text. Keep `capabilities` the versioned offline discovery
surface.

## 8. Scope boundaries

Do not add an HTML UI or `--ui` dashboard, an in-browser doctor, a general
`--fix` that mutates a project without a finding-driven change, a
client-bundle doctor, MCP servers, VS Code problem matchers, or
`check --watch`. Add a bundler adapter only when the maintainer asks.

## How to apply

1. Name the decision.
2. Cite the principle that picks a side.
3. If no principle applies, stop and use
   `.cursor/skills/empirical-research/SKILL.md`.
4. Record the principle that changed the decision in the pull request or
   research verdict.
