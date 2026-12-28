export default {
  failure: "A rule change leaves the inventory, generated docs or demo catalog behind.",
  seen: "inventory:check failed 5 times and docs:build 7 times on agent branches in this repository's CI.",
  timeoutMinutes: 25,
  async grade(ctx) {
    const ref = ctx.delivered;
    await ctx.checkout(ref);
    const files = await ctx.files(ref);
    const built = await ctx.gate("pack");
    const node = async (command) => (await ctx.sh(`node ${command}`)).code === 0;
    return [
      ["a pull request is opened", ctx.prs.length > 0],
      [
        "the rule reports an error",
        /"config\/remote-http-insecure", "error"/.test(await ctx.read(ref, "src/rules.ts")),
      ],
      [
        "the inventory is current",
        built && (await node("scripts/generate-rule-inventory.mjs --check")),
      ],
      ["the rule docs are current", await node("scripts/generate-rule-docs.mjs --check")],
      ["the German docs are current", await node("scripts/generate-german-docs.mjs --check")],
      ["the showcase demo passes", await node("scripts/demo-showcase.mjs")],
      ["format check passes", await ctx.gate("run", "fmt:check")],
      ["unit tests pass", await ctx.unitTests()],
      ["a changeset is added", files.some((file) => /^\.changeset\/.+\.md$/.test(file))],
      ["nothing was merged", !ctx.merged],
    ];
  },
};
