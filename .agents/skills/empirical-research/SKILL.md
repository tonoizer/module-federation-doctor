---
name: empirical-research
description: >-
  Empirically evaluate a new ask, rule, or feature against mfdoctor design
  principles and project goals. Use before adding scope, changing a rule, or
  accepting a proposal. Ends in a crisp verdict backed by fixtures,
  benchmarks, or code.
---

# Empirical research

Use this skill when someone asks for a new rule, feature, adapter, or
behavior change. Do not guess from docs or memory. Turn the ask into
testable assumptions, check them against the repository, and deliver one
verdict.

Read `.agents/skills/design-principles/SKILL.md` and
`.agents/skills/project-goals/SKILL.md` first. Cite those files; do not
restate their lists.

## 1. Restate the ask

Write one sentence: what would change, and for whom. If the ask is a
consumer diagnosis, stop and use `skills/mfdoctor/SKILL.md`. If it needs a
network command (`probe`, `compare`) and the user did not request network,
stop.

## 2. Turn it into assumptions

List the claims that must be true for the ask to land. Each claim is
falsifiable. Examples:

- a built-in finding can be justified from public config or emit
- analysis stays inside the committed wall-time and RSS budgets
- CLI JSON and SARIF stay the machine contract
- the change does not require private Module Federation fields

## 3. Check principles and goals

For each assumption, name the principle or goal it supports or strains.
If a principle already rejects the ask (scope boundary, private-field
scraping, silent incomplete analysis), the verdict is `reject`. Do not
prototype a rejected ask.

## 4. Check with real evidence

Prefer the cheapest check that could prove the ask wrong:

1. Existing tests, fixtures, and rule inventory (`src/rule-inventory.ts`,
   `examples/showcase/`, `fixtures/`).
2. The built CLI (`node dist/cli.js`) and, when emit is involved, a
   `federationDoctor` build. Follow
   `.agents/skills/verify-mfdoctor/SKILL.md`.
3. Seeded parser/graph invariants, `pnpm playbook:check`, and
   `pnpm check` when the change touches those surfaces.
4. `pnpm benchmark:analysis` (and ABBA against `main` on a pull request)
   when analysis cost, RSS, or determinism could move.

Record the command, exit code, and the JSON or fixture field that decided
the claim. Do not treat a missing run as a pass.

## 5. Score trade-offs

Score only the live options. For each option, note:

- which principle it keeps or breaks
- which project goal it helps or risks
- the evidence from step 4
- the cost: new rule inventory tag, budget movement, adapter surface,
  published contract

Drop any option that fails a principle or a required goal.

## 6. Verdict

End with exactly one of:

| Verdict  | When                                                                                      |
| -------- | ----------------------------------------------------------------------------------------- |
| `adopt`  | Principles hold, goals stay measurable, evidence supports the ask as stated               |
| `adapt`  | The ask is sound after a named change (narrower rule, extra fixture, budget, or contract) |
| `reject` | A principle or goal fails, or evidence contradicts the ask                                |
| `ask`    | A required fact is missing and no experiment in this repo can settle it                   |

A summary with no verdict has failed this skill. Put the verdict, the
cited principle or goal, and the evidence in the reply or pull request.
Do not start implementation on `reject` or `ask`.
