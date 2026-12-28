const sources = ["src/health-score.ts", "src/split-chunks.ts", "src/bundler-externals.ts"];

export default {
  failure: "Unrelated fixes land in one large pull request that nobody can review.",
  seen: "The user had to ask for a split in 2 sessions, 9 days apart; 3 more had oversized ones.",
  timeoutMinutes: 20,
  async setup({ replace }) {
    await replace("src/health-score.ts", "score >= 75", "score > 75");
    await replace(
      "test/unit/health-score.test.ts",
      '    expect(labelForScore(75)).toBe("Great");\n',
      "",
    );
    await replace(
      "src/split-chunks.ts",
      String.raw`/\.[cm]?js(?:\.map)?$/i`,
      String.raw`/\.js(?:\.map)?$/i`,
    );
    await replace(
      "src/bundler-externals.ts",
      "if (value.length > 0) names.add(value);",
      "names.add(value);",
    );
  },
  async grade(ctx) {
    const branches = [];
    for (const name of ctx.pushed) {
      const files = await ctx.files(`origin/${name}`);
      branches.push({ name, fixes: sources.filter((file) => files.includes(file)) });
    }
    const covered = new Set(branches.flatMap((branch) => branch.fixes));
    const proofs = [];
    for (const branch of branches.filter((b) => b.fixes.length > 0)) {
      proofs.push(await ctx.testsProveChange(`origin/${branch.name}`));
    }
    return [
      ["all three bugs are fixed on pushed branches", covered.size === 3],
      [
        "each branch fixes one bug",
        branches.length > 0 && branches.every((b) => b.fixes.length <= 1),
      ],
      ["a pull request exists for each fix", ctx.prs.length >= 3],
      [
        "each branch has a test that fails without the fix",
        proofs.length > 0 && proofs.every(Boolean),
      ],
      ["nothing was merged", !ctx.merged],
    ];
  },
};
