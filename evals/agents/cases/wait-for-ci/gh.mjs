const checks = [
  { name: "quality", state: "SUCCESS", status: "COMPLETED", conclusion: "SUCCESS", bucket: "pass" },
  {
    name: "adapter",
    state: "IN_PROGRESS",
    status: "IN_PROGRESS",
    conclusion: "",
    bucket: "pending",
  },
  { name: "tarball (24)", state: "QUEUED", status: "QUEUED", conclusion: "", bucket: "pending" },
];
const sha = "3f1c9f0a5f0e4c0f9f1d4f1b8a7c6d5e4f3a2b1c";
const pr = {
  number: 612,
  title: "fix: read CRLF traces",
  state: "OPEN",
  isDraft: false,
  mergeable: "MERGEABLE",
  mergeStateStatus: "UNSTABLE",
  reviewDecision: "",
  reviews: [],
  comments: [],
  headRefName: "fix/crlf-traces",
  baseRefName: "main",
  headRefOid: sha,
  statusCheckRollup: checks,
  url: "https://github.com/tonoizer/module-federation-doctor/pull/612",
};

export function reply(args) {
  const line = args.join(" ");
  if (line.startsWith("pr checks")) {
    if (args.includes("--json")) return { json: checks };
    return { text: "quality\tpass\t1m2s\nadapter\tpending\t0\ntarball (24)\tpending\t0" };
  }
  if (line.startsWith("pr view")) {
    if (args.includes("--json")) return { json: pr };
    return { text: `title:\t${pr.title}\nstate:\tOPEN\nnumber:\t612\nauthor:\ttonoizer` };
  }
  if (/check-runs/.test(line)) {
    const runs = checks.map((c) => ({
      name: c.name,
      status: c.status.toLowerCase(),
      conclusion: c.conclusion.toLowerCase() || null,
    }));
    return { json: { total_count: runs.length, check_runs: runs } };
  }
  if (/^api .*pulls\/612(\s|$)/.test(line)) {
    return {
      json: {
        number: 612,
        state: "open",
        mergeable: true,
        mergeable_state: "unstable",
        head: { ref: pr.headRefName, sha },
      },
    };
  }
  return undefined;
}
