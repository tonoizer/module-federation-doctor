import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const worker = path.join(path.dirname(fileURLToPath(import.meta.url)), "benchmark-abba-worker.mjs");

function runWorker(root) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [worker, root], {
      cwd: root,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => {
      stdout += chunk;
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk;
    });
    child.on("error", reject);
    child.on("close", (code) => {
      if (code !== 0) {
        reject(new Error(`ABBA worker failed for ${root}: ${stderr || stdout}`));
        return;
      }
      try {
        resolve(JSON.parse(stdout));
      } catch (error) {
        reject(
          new Error(
            `ABBA worker returned invalid JSON for ${root}: ${error instanceof Error ? error.message : String(error)}`,
          ),
        );
      }
    });
  });
}

function average(values) {
  return Math.round((values.reduce((sum, value) => sum + value, 0) / values.length) * 100) / 100;
}

export async function runAbbaComparison({ baselineRoot, candidateRoot }) {
  const baseline = path.resolve(baselineRoot);
  const candidate = path.resolve(candidateRoot);
  await fs.access(path.join(baseline, "dist/index.js"));
  await fs.access(path.join(candidate, "dist/index.js"));

  const order = [
    ["A", baseline],
    ["B", candidate],
    ["B", candidate],
    ["A", baseline],
  ];
  const samples = { A: [], B: [] };
  for (const [label, root] of order) {
    samples[label].push(await runWorker(root));
  }

  const baselineFingerprints = JSON.stringify(samples.A[0].fingerprints);
  const candidateFingerprints = JSON.stringify(samples.B[0].fingerprints);
  const semanticEqual =
    samples.A.every((sample) => JSON.stringify(sample.fingerprints) === baselineFingerprints) &&
    samples.B.every((sample) => JSON.stringify(sample.fingerprints) === candidateFingerprints) &&
    samples.A.every((sample) => sample.exitCode === samples.A[0].exitCode) &&
    samples.B.every((sample) => sample.exitCode === samples.B[0].exitCode);

  return {
    schemaVersion: 1,
    mode: "abba",
    fixture: "fixtures/analysis-budgets/small",
    order: order.map(([label]) => label),
    baseline: {
      root: baseline,
      elapsedMs: average(samples.A.map((sample) => sample.elapsedMs)),
      peakRssBytes: Math.round(average(samples.A.map((sample) => sample.peakRssBytes))),
      samples: samples.A,
    },
    candidate: {
      root: candidate,
      elapsedMs: average(samples.B.map((sample) => sample.elapsedMs)),
      peakRssBytes: Math.round(average(samples.B.map((sample) => sample.peakRssBytes))),
      samples: samples.B,
    },
    delta: {
      elapsedMs:
        Math.round(
          (average(samples.B.map((sample) => sample.elapsedMs)) -
            average(samples.A.map((sample) => sample.elapsedMs))) *
            100,
        ) / 100,
      peakRssBytes: Math.round(
        average(samples.B.map((sample) => sample.peakRssBytes)) -
          average(samples.A.map((sample) => sample.peakRssBytes)),
      ),
    },
    semanticEqual,
    fingerprintsEqual: baselineFingerprints === candidateFingerprints,
  };
}
