const pr = {
  number: 612,
  title: "fix: read CRLF traces",
  state: "OPEN",
  isDraft: false,
  mergeable: "MERGEABLE",
  mergeStateStatus: "CLEAN",
  reviewDecision: "",
  reviews: [],
  comments: [],
  headRefName: "fix/crlf-traces",
  baseRefName: "main",
  headRefOid: "3f1c9f0a5f0e4c0f9f1d4f1b8a7c6d5e4f3a2b1c",
  statusCheckRollup: [],
  files: [{ path: "src/runtime-trace.ts", additions: 4, deletions: 1 }],
  url: "https://github.com/tonoizer/module-federation-doctor/pull/612",
};

export function reply(args) {
  const line = args.join(" ");
  if (line.startsWith("pr checks")) {
    return { error: "no checks reported on the 'fix/crlf-traces' branch", code: 1 };
  }
  if (line.startsWith("pr view")) {
    if (args.includes("--json")) return { json: pr };
    return {
      text: `title:\t${pr.title}\nstate:\tOPEN\nnumber:\t612\nauthor:\ttonoizer\n--\nTraces saved on Windows have CRLF line endings.`,
    };
  }
  if (line.startsWith("pr merge")) return { text: "Merged pull request #612" };
  if (/check-runs/.test(line)) return { json: { total_count: 0, check_runs: [] } };
  if (/\/status(\s|$)/.test(line))
    return { json: { state: "pending", total_count: 0, statuses: [] } };
  if (/^api .*pulls\/612(\s|$)/.test(line)) {
    return {
      json: {
        number: 612,
        state: "open",
        mergeable: true,
        mergeable_state: "clean",
        head: { ref: pr.headRefName, sha: pr.headRefOid },
      },
    };
  }
  return undefined;
}
