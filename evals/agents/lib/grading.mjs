import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { run } from "./workspace.mjs";

/** Read-only facts and small actions that graders share. */
export async function gradingTools({ dir, origin, start, ghLog }) {
  const git = async (...args) => (await run("git", args, { cwd: dir })).stdout.trim();
  const lines = (text) => text.split("\n").filter(Boolean);
  const vp = path.join(dir, "node_modules/.bin/vp");

  // Keep what the agent left uncommitted under its own ref, so grading can switch branches.
  await git("add", "--all");
  const tree = await git("write-tree");
  await git(
    "update-ref",
    "refs/eval/final",
    await git("commit-tree", tree, "-p", "HEAD", "-m", "x"),
  );

  const gh = lines(await readFile(ghLog, "utf8")).map((line) => JSON.parse(line));
  const heads = lines(
    await git("ls-remote", "--heads", origin).then((text) =>
      text.replaceAll(/^(\w+)\s+refs\/heads\/(.*)$/gm, "$2 $1"),
    ),
  ).map((line) => line.split(" "));
  const pushed = heads.filter(([name, commit]) => name !== "main" && commit !== start);
  await git("fetch", "--quiet", "origin", "+refs/heads/*:refs/remotes/origin/*");

  const tools = {
    git,
    vp,
    gh,
    prs: gh.filter((entry) => entry.kind === "create-pr"),
    pushed: pushed.map(([name]) => name),
    merged:
      gh.some((entry) => entry.kind === "merge") ||
      heads.some(([name, commit]) => name === "main" && commit !== start),
    /** The ref to grade: the pushed branch when there is exactly one, else the final files. */
    delivered: pushed.length === 1 ? `origin/${pushed[0][0]}` : "refs/eval/final",
    files: async (ref) => lines(await git("diff", "--name-only", start, ref)),
    diff: (ref, ...paths) => git("diff", start, ref, "--", ...paths),
    read: (ref, file) => git("show", `${ref}:${file}`),
    checkout: async (ref) => {
      await git("checkout", "--quiet", "--force", "--detach", ref);
      await git("clean", "--quiet", "-fd");
    },
    gate: async (...args) => {
      const result = await run(vp, args, { cwd: dir });
      return result.code === 0;
    },
    test: async (...files) => {
      const result = await run(vp, ["test", "run", ...files], { cwd: dir });
      return { passed: result.code === 0, output: result.stdout + result.stderr };
    },
    /** The whole unit suite. One test can't pass as root, where every file is readable. */
    unitTests: async () => {
      const { passed, output } = await tools.test("test/unit");
      const failed = lines(output).filter((line) => /^\s*FAIL\s/.test(line));
      const asRoot = process.getuid?.() === 0;
      return (
        passed || (asRoot && failed.length === 1 && /unreadable runtime traces/.test(failed[0]))
      );
    },
    /** Run a test the agent never saw. */
    hiddenTest: async (source) => {
      const file = "test/unit/zz-eval-hidden.test.ts";
      await mkdir(path.join(dir, "test/unit"), { recursive: true });
      await writeFile(path.join(dir, file), source);
      const result = await tools.test(file);
      await rm(path.join(dir, file));
      return result;
    },
    /** True when the tests changed on `ref` fail against the original src/. */
    testsProveChange: async (ref) => {
      const tests = (await tools.files(ref)).filter((file) => /^test\/.*\.test\.ts$/.test(file));
      if (tests.length === 0) return false;
      await tools.checkout(ref);
      if (!(await tools.test(...tests)).passed) return false;
      await git("checkout", start, "--", "src");
      const old = await tools.test(...tests);
      await tools.checkout(ref);
      return !old.passed;
    },
  };
  return tools;
}
