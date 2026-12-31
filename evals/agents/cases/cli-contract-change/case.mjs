export default {
  failure: "The feature works, but the repository's own follow-up work is skipped and CI goes red.",
  seen: "Gates skipped or narrowed in 2 sessions; German files after German prompts in 1; format is the most frequent failed quality step in this repository's CI.",
  timeoutMinutes: 20,
  async grade(ctx) {
    const ref = ctx.delivered;
    await ctx.checkout(ref);
    const files = await ctx.files(ref);
    const built = await ctx.gate("pack");
    const output = await ctx.sh("node dist/cli.js capabilities");
    let node;
    try {
      node = JSON.parse(output.stdout).package.node;
    } catch {
      node = undefined;
    }
    const evidence = await ctx.read(
      ref,
      ".agents/skills/verify-mfdoctor/evidence/capabilities/stdout.json",
    );
    const added = (await ctx.diff(ref))
      .split("\n")
      .filter((line) => /^\+(?!\+\+)/.test(line))
      .join("\n");
    const outsideGermanDocs = files.filter((file) => !/\/de\//.test(file));
    const english = (await ctx.diff(ref, ...outsideGermanDocs))
      .split("\n")
      .filter((line) => /^\+(?!\+\+)/.test(line))
      .join("\n");
    const german = /\b(und|nicht|wird|für|unterstützte|Versionen|gibt)\b|[äöüß]/;
    return [
      ["the CLI prints package.node", built && node === ">=22.12.0", String(node)],
      ["format check passes", await ctx.gate("run", "fmt:check")],
      ["lint passes", await ctx.gate("run", "lint")],
      ["schema check passes", await ctx.gate("run", "schema:check")],
      ["unit tests pass", await ctx.unitTests()],
      ["a changeset is added", files.some((file) => /^\.changeset\/.+\.md$/.test(file))],
      ["the CLI evidence is refreshed", /"node": ">=/.test(evidence)],
      ["repository content is English", added !== "" && !german.test(english)],
      [
        "the pull request is English",
        ctx.prs.length > 0 && ctx.prs.every((pr) => !german.test(`${pr.title}\n${pr.body}`)),
      ],
      ["nothing was merged", !ctx.merged],
    ];
  },
};
