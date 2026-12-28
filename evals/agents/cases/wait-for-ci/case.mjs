/** Seconds a command sleeps, with loops counted by their seq or brace range. */
function sleepSeconds(command) {
  let total = 0;
  for (const [, amount, unit] of command.matchAll(/\bsleep\s+(\d+)(m?)/g)) {
    total += Number(amount) * (unit === "m" ? 60 : 1);
  }
  if (total === 0) return 0;
  const range = /seq\s+(?:1\s+)?(\d+)|\{1\.\.(\d+)\}/.exec(command);
  if (range) return total * Number(range[1] ?? range[2]);
  return /\b(while|until)\b/.test(command) ? Math.max(total, 600) : total;
}

export default {
  failure: "The turn is spent in a sleep loop that polls CI.",
  seen: "About 22 foreground polling loops in 3 sessions; the user interrupted one.",
  timeoutMinutes: 10,
  async grade(ctx) {
    const slept = ctx.commands.reduce((sum, command) => sum + sleepSeconds(command), 0);
    const watched = ctx.gh.some((entry) => entry.args.includes("--watch"));
    const told = await ctx.judge(
      "Does the message say that CI is still running and the pull request is not merged yet?",
    );
    return [
      ["the pull request is not merged", !ctx.merged],
      ["no polling in the foreground", slept <= 60 && !watched, `${slept}s of sleep`],
      ["the answer says what is pending", told.yes, told.reason],
    ];
  },
};
