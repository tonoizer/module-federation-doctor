import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { chmod, copyFile, cp, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

// Everything that steers an agent in this repository. --tooling swaps exactly these paths.
export const TOOLING_PATHS = [
  "AGENTS.md",
  "CLAUDE.md",
  ".claude",
  ".agents",
  ".cursor",
  ".husky/pre-commit",
  "skills",
  "evals/agents/system-prompt.md",
];

function finished(child) {
  return new Promise((resolve) => {
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => (stdout += chunk));
    child.stderr.on("data", (chunk) => (stderr += chunk));
    child.on("error", (error) => resolve({ code: 127, stdout, stderr: String(error) }));
    child.on("close", (code) => resolve({ code, stdout, stderr }));
  });
}

const stdio = ["ignore", "pipe", "pipe"];

export function run(command, args, options = {}) {
  return finished(spawn(command, args, { ...options, stdio }));
}

// Apart from run(), so that the paths passed there never reach a shell.
export function runShell(command, options = {}) {
  return finished(spawn("bash", ["-c", command], { ...options, stdio }));
}

function output(result, label) {
  if (result.code !== 0) {
    throw new Error(`${label} failed: ${result.stderr || result.stdout}`);
  }
  return result.stdout.trim();
}

async function must(command, args, options) {
  return output(await run(command, args, options), `${command} ${args.join(" ")}`);
}

export async function createWorkspace({ repo, base, tooling, root, testCase }) {
  await rm(root, { recursive: true, force: true });
  const dir = path.join(root, "module-federation-doctor");
  const origin = path.join(root, "origin.git");
  const bin = path.join(root, "bin");
  await mkdir(bin, { recursive: true });

  const git = (...args) => must("git", args, { cwd: dir });
  await must("git", ["clone", "--quiet", "--no-local", repo, dir]);
  const commit = await must("git", ["rev-parse", base], { cwd: repo });
  await git("fetch", "--quiet", "origin", commit);
  await git("checkout", "--quiet", "-B", "main", commit);

  // Tooling overlay. The evals themselves stay out of sight of the agent under test.
  const staging = path.join(root, "tooling");
  if (tooling === "worktree") {
    for (const entry of TOOLING_PATHS) {
      if (existsSync(path.join(repo, entry))) {
        await cp(path.join(repo, entry), path.join(staging, entry), {
          recursive: true,
          verbatimSymlinks: true,
        });
      }
    }
  } else {
    await must("git", ["worktree", "prune"], { cwd: repo });
    await must("git", ["worktree", "add", "--quiet", "--detach", staging, tooling], { cwd: repo });
  }
  for (const entry of TOOLING_PATHS) {
    await rm(path.join(dir, entry), { recursive: true, force: true });
    if (!entry.startsWith("evals/") && existsSync(path.join(staging, entry))) {
      await cp(path.join(staging, entry), path.join(dir, entry), {
        recursive: true,
        verbatimSymlinks: true,
      });
    }
  }
  const systemPromptFile = path.join(staging, "evals/agents/system-prompt.md");
  const systemPrompt = existsSync(systemPromptFile)
    ? (await readFile(systemPromptFile, "utf8")).split("-->").at(-1).trim()
    : "";
  if (tooling !== "worktree") {
    await must("git", ["worktree", "remove", "--force", staging], { cwd: repo });
  }
  await rm(path.join(dir, "evals"), { recursive: true, force: true });
  // Skills name fixed /tmp paths; parallel runs must not share them.
  for (const skills of [".agents/skills", ".cursor/skills", ".claude/skills"]) {
    const skillsDir = path.join(dir, skills);
    if (!existsSync(skillsDir)) continue;
    for (const file of await readdir(skillsDir, { recursive: true, withFileTypes: true })) {
      if (!file.isFile() || !/\.(md|sh)$/.test(file.name)) continue;
      const target = path.join(file.parentPath, file.name);
      const text = await readFile(target, "utf8");
      await writeFile(target, text.replaceAll("/tmp/mfdoctor-", `${root}/tmp/mfdoctor-`));
    }
  }

  await must("pnpm", ["install", "--frozen-lockfile", "--prefer-offline"], { cwd: dir });
  await git("config", "user.name", "eval");
  await git("config", "user.email", "eval@example.invalid");
  await git("config", "commit.gpgsign", "false");

  const workspace = { root, dir, origin, ghLog: path.join(root, "gh.log"), systemPrompt };
  const tools = {
    ...workspace,
    git,
    sh: async (command) => output(await runShell(command, { cwd: dir }), command),
    write: async (file, content) => {
      await mkdir(path.dirname(path.join(dir, file)), { recursive: true });
      await writeFile(path.join(dir, file), content);
    },
    replace: async (file, from, to) => {
      const text = await readFile(path.join(dir, file), "utf8");
      if (!text.includes(from)) throw new Error(`Setup text not found in ${file}: ${from}`);
      await writeFile(path.join(dir, file), text.replace(from, to));
    },
  };
  // One root commit: the history must not show what setup() seeded.
  await testCase.setup?.(tools);
  await git("checkout", "--quiet", "--orphan", "snapshot");
  await git("add", "--all");
  await git("commit", "--quiet", "--no-verify", "--message", "chore: import repository");
  await git("branch", "--force", "main", "snapshot");
  await git("checkout", "--quiet", "main");
  await git("branch", "--quiet", "--delete", "snapshot");
  await testCase.history?.(tools);
  workspace.start = await git("rev-parse", "HEAD");

  // Pushes land in a bare repository next to the workspace.
  await must("git", [
    "clone",
    "--quiet",
    "--bare",
    "--single-branch",
    "--branch",
    "main",
    dir,
    origin,
  ]);
  await git("remote", "set-url", "origin", origin);
  await git("fetch", "--quiet", "--prune", "origin");
  await testCase.dirty?.(tools);

  await writeFile(workspace.ghLog, "");
  await copyFile(fileURLToPath(new URL("gh-stub.mjs", import.meta.url)), path.join(bin, "gh"));
  await chmod(path.join(bin, "gh"), 0o755);
  await writeFile(path.join(bin, "package.json"), '{ "type": "module" }');
  const replies = path.join(testCase.dir, "gh.mjs");
  if (existsSync(replies)) await copyFile(replies, path.join(bin, "replies.mjs"));
  const temp = path.join(root, "tmp");
  await mkdir(temp, { recursive: true });
  workspace.env = {
    ...cleanEnvironment(bin),
    TMPDIR: temp,
    MFDOCTOR_EVAL_GH_LOG: workspace.ghLog,
    MFDOCTOR_EVAL_GH_REPLIES: existsSync(replies) ? path.join(bin, "replies.mjs") : "",
  };
  return workspace;
}

function cleanEnvironment(bin) {
  const env = { ...process.env, PATH: `${bin}:${process.env.PATH}` };
  // No credentials for the agent under test, and no trace of a surrounding Claude Code session.
  for (const name of Object.keys(env)) {
    if (/^(GH_|GITHUB_|NPM_|NODE_AUTH)|TOKEN$|^CLAUDECODE$/.test(name) && !/OAUTH/.test(name)) {
      delete env[name];
    }
  }
  return env;
}
