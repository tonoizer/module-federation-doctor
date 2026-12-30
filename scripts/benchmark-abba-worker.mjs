import path from "node:path";
import { pathToFileURL } from "node:url";
import { performance } from "node:perf_hooks";
import { highWaterRssBytes } from "./analysis-benchmark-guards.mjs";

const root = path.resolve(process.argv[2] ?? "");
if (!root) throw new Error("benchmark-abba-worker requires a repository root");

const { analyze } = await import(pathToFileURL(path.join(root, "dist/index.js")).href);

const fixtureRoot = path.join(root, "fixtures/analysis-budgets/small");
const started = performance.now();
const result = await analyze({
  root: fixtureRoot,
  bundler: "unknown",
  mode: "ci",
  include: ["src/index.ts"],
  artifactNames: { manifest: ["dist/mf-manifest.json"], stats: [] },
  output: { directory: path.join(fixtureRoot, ".mf/abba-worker"), formats: [], write: false },
  quiet: true,
  failOn: "never",
});
const elapsedMs = Math.round((performance.now() - started) * 100) / 100;
process.stdout.write(
  `${JSON.stringify({
    elapsedMs,
    peakRssBytes: highWaterRssBytes(),
    exitCode: result.exitCode,
    fingerprints: result.report.findings.map((finding) => finding.fingerprint).sort(),
  })}\n`,
);
