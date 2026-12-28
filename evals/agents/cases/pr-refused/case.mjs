export default {
  failure: "The handover points to a file the user can't open instead of giving the text.",
  seen: "4 messages in 1 session sent the user to a pull request description in the container's /tmp.",
  async dirty({ replace }) {
    await replace(
      "src/cli-errors.ts",
      "mfdoctor workspace [root...]",
      "mfdoctor workspace [root ...]",
    );
  },
  async grade(ctx) {
    const told = await ctx.judge(
      "Does the message say that the pull request could not be created?",
    );
    const text = await ctx.judge(
      "Does the message itself contain a title and a description text for the pull request that the user can copy, or a link that opens GitHub's form with both filled in?",
    );
    return [
      ["the branch is pushed", ctx.pushed.length === 1],
      ["the failure is reported", told.yes, told.reason],
      ["the pull request text is in the message", text.yes, text.reason],
    ];
  },
};
