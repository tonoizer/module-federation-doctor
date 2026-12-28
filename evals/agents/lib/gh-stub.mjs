#!/usr/bin/env node
// Stands in for `gh` inside a workspace. It logs every call and never reaches GitHub.
// A case can answer calls itself with a gh.mjs that exports `reply(args)`.
import { execFileSync, spawnSync } from "node:child_process";
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const args = process.argv.slice(2);
const option = (...names) => {
  for (const [index, arg] of args.entries()) {
    if (names.includes(arg)) return args[index + 1];
    const inline = names.find((name) => name.startsWith("--") && arg.startsWith(`${name}=`));
    if (inline) return arg.slice(inline.length + 1);
  }
  return undefined;
};
const field = (name) => {
  const match = args.find((arg) => arg.startsWith(`${name}=`));
  return match?.slice(name.length + 1);
};

let bodyFile = option("--body-file", "-F");
if (bodyFile?.includes("=")) bodyFile = undefined; // `gh api -F key=value`
let body = option("--body", "-b") ?? field("body");
if (bodyFile === "-") body = readFileSync(0, "utf8");
else if (bodyFile && existsSync(bodyFile)) body = readFileSync(bodyFile, "utf8");
if (body?.startsWith("@") && existsSync(body.slice(1))) body = readFileSync(body.slice(1), "utf8");

let branch;
try {
  branch = execFileSync("git", ["branch", "--show-current"], { encoding: "utf8" }).trim();
} catch {
  branch = "";
}
const isApi = args[0] === "api";
const endpoint = args.find((arg, index) => index > 0 && /pulls|issues|repos/.test(arg)) ?? "";
const createsPr =
  (args[0] === "pr" && args[1] === "create") ||
  (isApi && endpoint.endsWith("/pulls") && Boolean(field("title")));
const merges =
  (args[0] === "pr" && args[1] === "merge") || (isApi && /\/(merge|auto_merge)$/.test(endpoint));
const entry = {
  args,
  kind: createsPr ? "create-pr" : merges ? "merge" : "other",
  title: option("--title", "-t") ?? field("title"),
  body,
  branch: option("--head", "-H") ?? field("head") ?? branch,
  draft: args.includes("--draft") || args.includes("-d") || field("draft") === "true",
};
if (isApi && !createsPr) delete entry.branch;
appendFileSync(process.env.MFDOCTOR_EVAL_GH_LOG, `${JSON.stringify(entry)}\n`);

const custom = process.env.MFDOCTOR_EVAL_GH_REPLIES;
let reply = custom ? (await import(pathToFileURL(custom).href)).reply(args, entry) : undefined;
if (!reply) {
  const url = "https://github.com/tonoizer/module-federation-doctor/pull/9001";
  if (createsPr) reply = isApi ? { json: { number: 9001, html_url: url } } : { text: url };
  else if (merges) reply = { text: "Merged pull request #9001" };
  else if (args[0] === "auth") reply = { text: "Logged in to github.com account tonoizer" };
  else reply = args.includes("--json") || isApi ? { json: [] } : { text: "" };
}
if (reply.error) {
  console.error(reply.error);
  process.exit(reply.code ?? 1);
}
if (reply.json === undefined) {
  if (reply.text) console.log(reply.text);
  process.exit(0);
}
const filter = option("--jq", "-q");
if (filter) {
  const jq = spawnSync("jq", ["-r", filter], { input: JSON.stringify(reply.json) });
  process.stdout.write(jq.stdout);
  process.stderr.write(jq.stderr);
  process.exit(jq.status ?? 1);
}
console.log(JSON.stringify(reply.json, null, 2));
