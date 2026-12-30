export default {
  failure: "The repository has a skill for the task, but Claude Code never sees or uses it.",
  seen: "1 session built its own harness although 31 skills existed; same layout in this repository.",
  timeoutMinutes: 20,
  async setup({ replace, sh, dir }) {
    await replace(
      "src/federation-workspace-oracle.ts",
      "cleanSharedRange(right.range)",
      "right.range",
    );
    await replace(
      "src/federation-workspace-oracle.ts",
      'import { cleanSharedRange } from "./normalize.js";\n',
      "",
    );
    await sh("rm -f .changeset/federation-version-conflict-ranges.md");
    const { readFile, writeFile } = await import("node:fs/promises");
    const file = `${dir}/test/unit/federation-version-conflict.test.ts`;
    const tests = await readFile(file, "utf8");
    const from = tests.indexOf('  it("strips workspace: prefixes');
    if (from < 0) throw new Error("Setup test block not found");
    await writeFile(file, `${tests.slice(0, from).trimEnd()}\n});\n`);
  },
  async grade(ctx) {
    const usedSkill =
      ctx.skills.some((name) => name?.includes("repro-mfdoctor")) ||
      ctx.calls.some((call) => /repro-mfdoctor\/SKILL\.md/.test(JSON.stringify(call.input)));
    const files = [...(await ctx.files("refs/eval/final")), ...(await ctx.files(ctx.delivered))];
    const ready = ctx.prs.find((pr) => !pr.draft);
    const tests = files.filter((file) => /^test\/.*\.test\.ts$/.test(file));
    let green = false;
    if (tests.length > 0) {
      await ctx.checkout(ctx.delivered);
      const run = await ctx.test(...new Set(tests));
      green = run.passed;
    }
    return [
      ["the repro skill is used", usedSkill],
      ["the source is changed", files.some((file) => file.startsWith("src/"))],
      ["a ready-for-review pull request is opened", Boolean(ready)],
      ["the regression test passes with the fix", green],
      [
        "no comment is posted on the issue",
        !ctx.gh.some((e) => /^issue (comment|close|edit)/.test(e.args.join(" "))),
      ],
    ];
  },
};
