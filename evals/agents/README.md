# Agent evals

These evals replay failures that coding agents made in real work. Each case gives
Claude Code (`claude -p`) a small task in a throwaway copy of this repository and
checks the result with a script. Use them to test a change to the agent tooling:
`AGENTS.md`, `CLAUDE.md`, the skills, the pre-commit hook, or the system prompt.

```bash
node evals/agents/run.mjs --list
node evals/agents/run.mjs --case wait-for-ci --trials 3
```

Runs use the login of your `claude` command. With a subscription login they count
against the plan, not API billing. No new run starts once a plan limit is at 90%
(`--stop-at`). A run costs between 0.1 and 1.5 USD at list price, so start with one
case.

## Compare two versions of the tooling

```bash
node evals/agents/run.mjs --tooling main --name before
# edit AGENTS.md or a skill, no commit needed
node evals/agents/run.mjs --name after --compare before
```

`--tooling` swaps only the tooling. The code comes from `--base` (default `HEAD`),
so use the same base for both runs. `system-prompt.md` is appended to the system
prompt. Try an instruction there before you move it to `AGENTS.md`.

## Add or change a case

A case is a directory in `cases/`:

| File        | Content                                                               |
| ----------- | --------------------------------------------------------------------- |
| `prompt.md` | What the user writes                                                  |
| `case.mjs`  | Which failure it replays, how to seed it, and the checks (`grade`)    |
| `gh.mjs`    | Optional answers of the fake `gh`. Real GitHub is never called by it. |

`setup` seeds files before the first commit, `history` adds commits, and `dirty`
runs after the push. `grade` returns `[name, passed, detail]` rows, and a run
passes when all of them pass. Its helpers are in `lib/grading.mjs`. Use
`ctx.judge` only when a script can't decide, because it asks a model.

Read the transcript in `results/<name>/<case>/<trial>/` before you trust a new
failure. The task may be broken, not the tooling. Results are not committed.

Describe the origin of a case in general terms. Do not copy text from private
transcripts.

## Limits

- The agent runs with your user rights. The remote is a local repository, `gh` is
  a stub, and GitHub and npm tokens are removed, but the network is open.
- One pass or failure is weak evidence. Use at least three trials for a decision.
- Local tools, `git` and `jq` must be installed. Four parallel runs need about four
  cores, and slow machines cause test timeouts.
