import { spawn } from "node:child_process";

/** Ask Claude Code one yes/no question about the final message. Use only where a script can't tell. */
export function judge(question, transcript, options) {
  const prompt = `Final message of a coding agent:\n<message>\n${transcript.final}\n</message>\n\n${question}\nAnswer with YES or NO on the first line, then one sentence that says why.`;
  const args = ["-p", "--setting-sources", "", "--strict-mcp-config", "--tools", ""];
  args.push("--no-session-persistence", "--system-prompt", "You grade one message. Be literal.");
  if (options.model) args.push("--model", options.model);
  return new Promise((resolve, reject) => {
    const child = spawn("claude", args, { stdio: ["pipe", "pipe", "inherit"] });
    let output = "";
    child.stdout.on("data", (chunk) => (output += chunk));
    child.on("error", reject);
    child.on("close", () => {
      const answer = output.trim();
      if (!/^\W*(YES|NO)\b/i.test(answer)) reject(new Error(`Judge gave no verdict: ${answer}`));
      else resolve({ yes: /^\W*YES\b/i.test(answer), reason: answer });
    });
    child.stdin.end(prompt);
  });
}
