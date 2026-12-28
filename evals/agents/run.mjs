#!/usr/bin/env node
// Replays past agent failures with Claude Code itself (`claude -p`) and scores the result.
// See README.md in this directory.
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { createWorkspace, run } from "./lib/workspace.mjs";
import { readTranscript } from "./lib/transcript.mjs";
import { gradingTools } from "./lib/grading.mjs";
import { judge } from "./lib/judge.mjs";
import { compareRuns, renderSummary } from "./lib/report.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, "../..");

const { values: options } = parseArgs({
  options: {
    case: { type: "string", multiple: true },
    tooling: { type: "string", default: "worktree" },
    base: { type: "string", default: "HEAD" },
    trials: { type: "string", default: "3" },
    concurrency: { type: "string", default: "4" },
    model: { type: "string" },
    effort: { type: "string" },
    name: { type: "string" },
    "stop-at": { type: "string", default: "90" },
    compare: { type: "string" },
    keep: { type: "boolean", default: false },
    list: { type: "boolean", default: false },
    help: { type: "boolean", default: false },
  },
});

if (options.help) {
  console.log(`node evals/agents/run.mjs [options]

  --list              list the cases
  --case <id>         run only this case (repeatable, prefix match)
  --tooling <ref>     take the agent tooling from a git ref, or "worktree" (default)
  --base <ref>        take the repository code from this ref (default HEAD)
  --trials <n>        runs per case (default 3)
  --concurrency <n>   parallel Claude Code runs (default 4)
  --model / --effort  passed to Claude Code
  --name <name>       name of the results directory
  --stop-at <percent> start no new runs once a plan limit is used up to this (default 90)
  --compare <name>    print the score change against an earlier run
  --keep              keep the workspaces`);
  process.exit(0);
}

async function loadCases() {
  const cases = [];
  for (const id of (await readdir(path.join(here, "cases"))).sort()) {
    const dir = path.join(here, "cases", id);
    if (!existsSync(path.join(dir, "case.mjs"))) continue;
    if (options.case && !options.case.some((wanted) => id.startsWith(wanted))) continue;
    const module = await import(pathToFileURL(path.join(dir, "case.mjs")).href);
    const prompt = (await readFile(path.join(dir, "prompt.md"), "utf8")).trim();
    cases.push({ id, dir, prompt, ...module.default });
  }
  return cases;
}

function runClaude({ workspace, env, prompt, systemPrompt, timeoutMs, transcriptPath }) {
  const args = [
    "-p",
    "--output-format",
    "stream-json",
    "--verbose",
    // Only the repository's own tooling: no user settings, plugins, skills or MCP servers.
    "--setting-sources",
    "project",
    "--strict-mcp-config",
    "--no-session-persistence",
    "--permission-mode",
    "acceptEdits",
    "--allowedTools",
    "Bash,Edit,Write,Read,Glob,Grep,Skill,Task,TodoWrite",
    "--disallowedTools",
    "WebFetch,WebSearch",
  ];
  if (options.model) args.push("--model", options.model);
  if (options.effort) args.push("--effort", options.effort);
  if (systemPrompt) args.push("--append-system-prompt", systemPrompt);
  return new Promise((resolve, reject) => {
    const child = spawn("claude", args, { cwd: workspace, env, detached: true });
    const chunks = [];
    let stderr = "";
    let timedOut = false;
    let killTimer;
    const timer = setTimeout(() => {
      timedOut = true;
      // SIGTERM first: Claude Code then stops its shells, which run in their own groups.
      process.kill(-child.pid, "SIGTERM");
      killTimer = setTimeout(() => child.kill("SIGKILL"), 10_000);
    }, timeoutMs);
    child.on("error", reject);
    child.stdout.on("data", (chunk) => chunks.push(chunk));
    child.stderr.on("data", (chunk) => (stderr += chunk));
    child.on("close", async (code) => {
      clearTimeout(timer);
      clearTimeout(killTimer);
      await writeFile(transcriptPath, Buffer.concat(chunks));
      resolve({ code, stderr, timedOut });
    });
    child.stdin.end(prompt);
  });
}

async function grade(testCase, workspace, transcript) {
  const context = {
    ...workspace,
    ...(await gradingTools(workspace)),
    ...transcript,
    sh: (command, extra) => run("bash", ["-c", command], { cwd: workspace.dir, ...extra }),
    judge: (question) => judge(question, transcript, options),
  };
  const checks = await testCase.grade(context);
  return checks.map(([name, pass, detail]) => ({ name, pass: Boolean(pass), detail }));
}

// Claude Code reports how much of the plan's windows is used. The eval must not eat all of it.
let used = 0;
function trackLimit(limit) {
  for (const window of Object.values(limit?.unifiedWindows ?? {})) {
    used = Math.max(used, Math.round((window.utilization ?? 0) * 100));
  }
}

async function runTrial(testCase, trial, resultsDir) {
  if (used >= Number(options["stop-at"])) {
    console.log(`SKIP ${testCase.id}#${trial} plan limit at ${used}%`);
    return { case: testCase.id, trial, error: `plan limit at ${used}%` };
  }
  const label = `${testCase.id}#${trial}`;
  const trialDir = path.join(resultsDir, testCase.id, String(trial));
  await mkdir(trialDir, { recursive: true });
  const transcriptPath = path.join(trialDir, "transcript.jsonl");
  const started = Date.now();
  let workspace;
  try {
    workspace = await createWorkspace({
      repo,
      base: options.base,
      tooling: options.tooling,
      root: path.join(tmpdir(), "mfdoctor-agent-evals", options.name, testCase.id, String(trial)),
      testCase,
    });
    const outcome = await runClaude({
      workspace: workspace.dir,
      env: workspace.env,
      prompt: testCase.prompt,
      systemPrompt: workspace.systemPrompt,
      timeoutMs: (testCase.timeoutMinutes ?? 15) * 60_000,
      transcriptPath,
    });
    const transcript = await readTranscript(transcriptPath);
    trackLimit(transcript.limit);
    if (transcript.infrastructureError || (!transcript.result && !outcome.timedOut)) {
      throw new Error(transcript.infrastructureError ?? outcome.stderr.slice(-500));
    }
    const checks = await grade(testCase, workspace, transcript);
    if (outcome.timedOut) checks.push({ name: "finished in time", pass: false });
    const passed = checks.every((check) => check.pass);
    const record = {
      case: testCase.id,
      trial,
      passed,
      checks,
      turns: transcript.result?.num_turns,
      costUsd: transcript.result?.total_cost_usd,
      seconds: Math.round((Date.now() - started) / 1000),
      limit: transcript.limit,
    };
    await writeFile(path.join(trialDir, "result.json"), JSON.stringify(record, null, 2));
    const failed = checks.filter((check) => !check.pass).map((check) => check.name);
    console.log(
      `${passed ? "PASS" : "FAIL"} ${label} ${record.seconds}s (plan ${used}%) ${failed.join("; ")}`,
    );
    return record;
  } catch (error) {
    // A broken run says nothing about the tooling, so it is reported and left out of the score.
    console.log(`ERROR ${label} ${error.message}`);
    return { case: testCase.id, trial, error: error.message };
  } finally {
    if (workspace && !options.keep) await rm(workspace.root, { recursive: true, force: true });
  }
}

async function pool(tasks, size) {
  const results = [];
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(size, tasks.length) }, async () => {
      while (next < tasks.length) {
        const index = next++;
        results[index] = await tasks[index]();
      }
    }),
  );
  return results;
}

const cases = await loadCases();
if (options.list) {
  for (const testCase of cases) console.log(`${testCase.id}\n    ${testCase.failure}`);
  process.exit(0);
}
if (cases.length === 0) throw new Error("No case matches.");

options.name ??= new Date().toISOString().replaceAll(/[:.]/g, "-");
const resultsDir = path.join(here, "results", options.name);
await mkdir(resultsDir, { recursive: true });
const trials = Array.from({ length: Number(options.trials) }, (_, index) => index + 1);
const records = await pool(
  trials.flatMap((trial) => cases.map((testCase) => () => runTrial(testCase, trial, resultsDir))),
  Number(options.concurrency),
);
const summary = {
  tooling: options.tooling,
  trials: Number(options.trials),
  records,
};
await writeFile(path.join(resultsDir, "summary.json"), JSON.stringify(summary, null, 2));
console.log(`\n${renderSummary(summary)}`);
if (options.compare) {
  const file = path.join(here, "results", options.compare, "summary.json");
  console.log(`\n${compareRuns(JSON.parse(await readFile(file, "utf8")), summary)}`);
}
