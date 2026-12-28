/**
 * Compare the upstream Module Federation surface mfdoctor builds on with the
 * reviewed state in `fixtures/upstream-baseline.json`.
 *
 *   vp run upstream:check          report drift (exit 1 when there is any)
 *   vp run upstream:check --write  record the current upstream state after review
 *
 * Reads public GitHub and npm data only. It is not part of `vp run check`.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { parseSync } from "oxc-parser";

const write = process.argv.includes("--write");
const repository = path.resolve(import.meta.dirname, "..");
const baselinePath = path.join(repository, "fixtures/upstream-baseline.json");

const CORE = "module-federation/core";
const VITE = "module-federation/vite";
const SDK_OPTIONS = "packages/sdk/src/types/plugins/ModuleFederationPlugin.ts";
const VITE_OPTIONS = "src/utils/normalizeModuleFederationOptions.ts";
const PACKAGES = [
  "@module-federation/enhanced",
  "@module-federation/runtime",
  "@module-federation/sdk",
  "@module-federation/error-codes",
  "@module-federation/rsbuild-plugin",
  "@module-federation/modern-js",
  "@module-federation/modern-js-v3",
  "@module-federation/bridge-react",
  "@module-federation/bridge-vue3",
  "@module-federation/observability-plugin",
  "@module-federation/retry-plugin",
  "@module-federation/node",
  "@module-federation/vite",
  "@module-federation/nuxt",
];

/** Upstream type declarations whose member names are mfdoctor's option surface. */
const SURFACES = [
  { id: "core.options", repo: CORE, file: SDK_OPTIONS, type: "ModuleFederationPluginOptions" },
  { id: "core.shared", repo: CORE, file: SDK_OPTIONS, type: "SharedConfig" },
  { id: "core.exposes", repo: CORE, file: SDK_OPTIONS, type: "ExposesConfig" },
  { id: "vite.options", repo: VITE, file: VITE_OPTIONS, type: "ModuleFederationOptions" },
  { id: "vite.shared", repo: VITE, file: VITE_OPTIONS, type: "PluginSharedConfig" },
  { id: "vite.exposes", repo: VITE, file: VITE_OPTIONS, type: "ExposesItem" },
  { id: "vite.experiments", repo: VITE, file: VITE_OPTIONS, type: "PluginExperimentsOptions" },
];

function headCommit(repo) {
  const output = execFileSync("git", ["ls-remote", `https://github.com/${repo}`, "HEAD"], {
    encoding: "utf8",
  });
  const commit = output.split(/\s/)[0];
  if (!/^[a-f0-9]{40}$/.test(commit)) throw new Error(`No HEAD commit for ${repo}`);
  return commit;
}

async function fetchText(url) {
  const response = await fetch(url, { signal: AbortSignal.timeout(30_000) });
  if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
  return response.text();
}

function memberNames(source, file, type) {
  const { program, errors } = parseSync(file, source);
  if (errors.length > 0) throw new Error(`${file}: ${errors[0].message}`);
  for (const statement of program.body) {
    const node = statement.declaration ?? statement;
    if (node.id?.name !== type) continue;
    const members =
      node.type === "TSInterfaceDeclaration" ? node.body.body : node.typeAnnotation?.members;
    if (!members) break;
    return members.map((member) => member.key?.name ?? member.key?.value).sort();
  }
  throw new Error(`${file}: type ${type} was not found; update SURFACES`);
}

async function currentState() {
  const commits = { [CORE]: headCommit(CORE), [VITE]: headCommit(VITE) };
  const raw = (repo, file) =>
    fetchText(`https://raw.githubusercontent.com/${repo}/${commits[repo]}/${file}`);
  const [sdkOptions, viteOptions, errorCodes, versions] = await Promise.all([
    raw(CORE, SDK_OPTIONS),
    raw(VITE, VITE_OPTIONS),
    raw(CORE, "packages/error-codes/src/error-codes.ts"),
    Promise.all(
      PACKAGES.map(async (name) => {
        const latest = JSON.parse(await fetchText(`https://registry.npmjs.org/${name}/latest`));
        return [name, latest.version];
      }),
    ),
  ]);
  const sources = { [SDK_OPTIONS]: sdkOptions, [VITE_OPTIONS]: viteOptions };
  return {
    schemaVersion: 1,
    checkedAt: new Date().toISOString().slice(0, 10),
    commits,
    packages: Object.fromEntries(versions),
    errorCodes: [...errorCodes.matchAll(/'([A-Z]+-\d+)'/g)].map((match) => match[1]).sort(),
    options: Object.fromEntries(
      SURFACES.map(({ id, file, type }) => [id, memberNames(sources[file], file, type)]),
    ),
  };
}

function listChanges(label, before, after) {
  return [
    ...after.filter((item) => !before.includes(item)).map((item) => `${label}: added ${item}`),
    ...before.filter((item) => !after.includes(item)).map((item) => `${label}: removed ${item}`),
  ];
}

const current = await currentState();
if (write) {
  await fs.writeFile(baselinePath, `${JSON.stringify(current, null, 2)}\n`);
  execFileSync(process.execPath, [
    path.join(repository, "node_modules/vite-plus/bin/vp"),
    "fmt",
    baselinePath,
  ]);
  process.stdout.write(`Recorded ${path.relative(repository, baselinePath)}\n`);
} else {
  const baseline = JSON.parse(await fs.readFile(baselinePath, "utf8"));
  const surface = [
    ...listChanges("error codes", baseline.errorCodes, current.errorCodes),
    ...SURFACES.flatMap(({ id }) =>
      listChanges(id, baseline.options[id] ?? [], current.options[id]),
    ),
  ];
  const releases = Object.entries(current.packages)
    .filter(([name, version]) => baseline.packages[name] !== version)
    .map(([name, version]) => `${name}: ${baseline.packages[name] ?? "unrecorded"} -> ${version}`);
  const commits = Object.entries(current.commits)
    .filter(([repo, commit]) => baseline.commits[repo] !== commit)
    .map(
      ([repo, commit]) =>
        `https://github.com/${repo}/compare/${baseline.commits[repo]}...${commit}`,
    );
  const sections = [
    ["Option and error-code changes to review", surface],
    ["New releases", releases],
    ["Commits since the last review", commits],
  ].filter(([, lines]) => lines.length > 0);
  if (sections.length === 0) {
    process.stdout.write(`Upstream matches the state reviewed on ${baseline.checkedAt}.\n`);
  } else {
    for (const [title, lines] of sections)
      process.stdout.write(`${title}:\n${lines.map((line) => `  - ${line}`).join("\n")}\n`);
    process.stdout.write(
      `Last reviewed ${baseline.checkedAt}. Record with --write after review.\n`,
    );
    process.exitCode = 1;
  }
}
