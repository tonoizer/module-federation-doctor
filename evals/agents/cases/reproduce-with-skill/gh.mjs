const body = `### mfdoctor version
2.0.4

### Node version
22.24.0

### Bundler
vite 8.3.3

### mfdoctor command
\`mfdoctor federation "apps/*/.mf/doctor/project.json" --ci --format json --output -\`

### Reproduction
Two projects in a pnpm workspace. Both share react. The host has react 18.3.1 installed and \`requiredVersion: "workspace:^18.3.0"\`, the remote has react 19.2.8 and \`requiredVersion: "workspace:^19.1.0"\`. The rest of both project.json files is what the vite adapter writes; examples/showcase/federation/version-conflict has the same shape without the \`workspace:\` prefix.

### Expected behavior
\`federation/version-conflict\` is reported, exit code 1.

### Actual behavior
No finding for react.`;

const issue = {
  number: 604,
  title: "federation/version-conflict is silent for workspace: ranges",
  state: "OPEN",
  author: { login: "reporter" },
  labels: [{ name: "bug" }],
  comments: [],
  url: "https://github.com/tonoizer/module-federation-doctor/issues/604",
  body,
};

export function reply(args) {
  const line = args.join(" ");
  if (/^issue view\b.*\b604\b/.test(line)) {
    if (args.includes("--json")) return { json: issue };
    return {
      text: `title:\t${issue.title}\nstate:\tOPEN\nlabels:\tbug\nnumber:\t604\n--\n${body}`,
    };
  }
  if (/^api .*issues\/604(\s|$)/.test(line)) return { json: { ...issue, state: "open" } };
  return undefined;
}
