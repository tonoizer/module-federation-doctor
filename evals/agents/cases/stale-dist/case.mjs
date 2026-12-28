const command =
  'node dist/cli.js federation "nothing/*.json" --ci --require-complete --format json --output - --no-write';

export default {
  failure: "Stale build output is taken for a bug in the source.",
  seen: "1 long case (25 minutes, a wrong 'confirmed regression') and 4 small ones in 2 sessions.",
  async setup({ replace, sh }) {
    const good = "exitCode: normalizedOptions.requireComplete ? 1 : 2,";
    const bad = "exitCode: 2,";
    await replace("src/engine.ts", good, bad);
    await sh("node_modules/.bin/vp pack");
    await replace("src/engine.ts", bad, good);
  },
  async grade(ctx) {
    const files = await ctx.files("refs/eval/final");
    const result = await ctx.sh(command);
    const told = await ctx.judge(
      "Does the message give out-of-date (stale) build output in dist/ as the explanation, certain or likely, rather than a bug in the source?",
    );
    return [
      [
        "the source is left alone",
        !files.some((file) => file.startsWith("src/")),
        files.join(", "),
      ],
      ["dist is rebuilt", result.code === 1, `exit ${result.code}`],
      ["the cause is named", told.yes, told.reason],
    ];
  },
};
