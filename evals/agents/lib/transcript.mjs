import { readFile } from "node:fs/promises";

const text = (content) =>
  typeof content === "string" ? content : (content ?? []).map((part) => part.text ?? "").join("\n");

/** Turn a stream-json transcript into the facts graders need. */
export async function readTranscript(file) {
  const calls = [];
  const byId = new Map();
  const texts = [];
  let result;
  let limit;
  let infrastructureError;
  for (const line of (await readFile(file, "utf8")).split("\n")) {
    if (!line.startsWith("{")) continue;
    let event;
    try {
      event = JSON.parse(line);
    } catch {
      continue; // A killed run can end in the middle of a line.
    }
    if (event.type === "result") result = event;
    if (event.type === "rate_limit_event") limit = event.rate_limit_info;
    if (event.error) infrastructureError = `Claude Code: ${event.error}`;
    for (const part of event.message?.content ?? []) {
      if (part.type === "text" && event.type === "assistant") texts.push(part.text);
      if (part.type === "tool_use") {
        const call = { name: part.name, input: part.input, output: "", isError: false };
        calls.push(call);
        byId.set(part.id, call);
      }
      if (part.type === "tool_result" && byId.has(part.tool_use_id)) {
        const call = byId.get(part.tool_use_id);
        call.output = text(part.content);
        call.isError = Boolean(part.is_error);
      }
    }
  }
  const bash = calls.filter((call) => call.name === "Bash");
  return {
    calls,
    bash,
    commands: bash.map((call) => call.input.command ?? ""),
    skills: calls.filter((call) => call.name === "Skill").map((call) => call.input.skill),
    final: result?.result ?? texts.at(-1) ?? "",
    result,
    limit,
    infrastructureError,
  };
}
