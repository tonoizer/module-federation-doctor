import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { parseBaseline } from "../../src/baseline.js";
import { parseArgs } from "../../src/cli.js";
import { analyze, analyzeFederation, isAnalysisIncomplete } from "../../src/engine.js";
import { EvidenceReaderError, readEvidenceDocument } from "../../src/evidence-reader.js";
import { parseRuntimeTraces, RuntimeTraceError } from "../../src/runtime-trace.js";
import { stableStringify } from "../../src/utils.js";
import projectFixture from "../../examples/evidence/v1-project.json";
import reportFixture from "../../examples/evidence/v1-report.json";

const SEED = 0x4d46444f; // "MFDO"
const roots: string[] = [];

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => fs.rm(root, { recursive: true, force: true })));
});

function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let next = Math.imul(state ^ (state >>> 15), 1 | state);
    next ^= next + Math.imul(next ^ (next >>> 7), 61 | next);
    return ((next ^ (next >>> 14)) >>> 0) / 4294967296;
  };
}

function fuzzValue(random: () => number, depth = 0): unknown {
  const pick = Math.floor(random() * 8);
  if (depth > 3 || pick === 0) return null;
  if (pick === 1) return random() > 0.5;
  if (pick === 2) return Math.floor(random() * 1000) - 500;
  if (pick === 3) return `fuzz-${Math.floor(random() * 1e6).toString(16)}`;
  if (pick === 4)
    return Array.from({ length: Math.floor(random() * 4) }, () => fuzzValue(random, depth + 1));
  const object: Record<string, unknown> = {};
  const keys = ["schemaVersion", "entries", "findings", "kind", "reports", "name", ""];
  for (let index = 0; index < Math.floor(random() * 4); index += 1) {
    object[keys[Math.floor(random() * keys.length)] ?? "k"] = fuzzValue(random, depth + 1);
  }
  return object;
}

function expectCaught(run: () => unknown): void {
  try {
    run();
  } catch (error) {
    expect(error).toBeInstanceOf(Error);
    return;
  }
}

async function temporaryProject(contents?: string): Promise<string> {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "mfdoctor-invariants-"));
  roots.push(root);
  await fs.writeFile(path.join(root, "package.json"), contents ?? '{"name":"invariants"}');
  return root;
}

function diagnosticBytes(result: {
  exitCode: number;
  report: unknown;
  findings?: unknown;
}): string {
  return stableStringify({
    exitCode: result.exitCode,
    report: result.report,
    findings: result.findings,
  });
}

describe("seeded parser and graph invariants", () => {
  it("never crashes on malformed or fuzzed parser inputs", () => {
    const random = mulberry32(SEED);
    const seeds: unknown[] = [
      undefined,
      null,
      0,
      "",
      [],
      { schemaVersion: 99 },
      { schemaVersion: 1, entries: "nope" },
      projectFixture,
      reportFixture,
    ];
    for (let index = 0; index < 64; index += 1) seeds.push(fuzzValue(random));

    for (const input of seeds) {
      expectCaught(() => parseBaseline(input));
      expectCaught(() => parseRuntimeTraces(input));
      expectCaught(() => readEvidenceDocument(input));
    }

    for (let index = 0; index < 32; index += 1) {
      const argv = Array.from({ length: Math.floor(random() * 5) }, () =>
        String(fuzzValue(random, 3)),
      );
      expectCaught(() => parseArgs(argv));
    }

    expect(() => parseRuntimeTraces(null)).toThrow(RuntimeTraceError);
    expect(() => readEvidenceDocument(null)).toThrow(EvidenceReaderError);
  });

  it("repeats identical diagnostics for identical inputs", async () => {
    const root = await temporaryProject();
    const options = {
      root,
      mode: "ci" as const,
      failOn: "never" as const,
      output: { formats: [], write: false },
      rules: { "doctor/partial-analysis": "off" as const },
    };
    const first = await analyze(options);
    const second = await analyze(options);
    expect(diagnosticBytes(first)).toBe(diagnosticBytes(second));

    const baseline = parseBaseline({
      schemaVersion: 1,
      entries: [{ fingerprint: "abc", ruleId: "config/name-required" }],
    });
    expect(stableStringify(baseline)).toBe(
      stableStringify(
        parseBaseline({
          schemaVersion: 1,
          entries: [{ fingerprint: "abc", ruleId: "config/name-required" }],
        }),
      ),
    );

    const graph = readEvidenceDocument(structuredClone(projectFixture));
    expect(stableStringify(graph)).toBe(
      stableStringify(readEvidenceDocument(structuredClone(projectFixture))),
    );
  });

  it("never exits green when analysis failed or completeness is required", async () => {
    const missing = path.join(os.tmpdir(), `mfdoctor-missing-${SEED}`);
    const failed = await analyze({
      root: missing,
      mode: "ci",
      output: { formats: [], write: false },
    });
    expect(failed.exitCode).not.toBe(0);

    const incompleteRoot = await temporaryProject();
    const incomplete = await analyze({
      root: incompleteRoot,
      mode: "ci",
      failOn: "never",
      requireComplete: true,
      output: { formats: [], write: false },
      rules: { "doctor/partial-analysis": "off" },
    });
    expect(incomplete.report.status?.complete).toBe(false);
    expect(incomplete.exitCode).not.toBe(0);

    const budgeted = await analyze({
      root: incompleteRoot,
      mode: "ci",
      failOn: "never",
      output: { formats: [], write: false },
      analysisBudgets: { maxFiles: 0, maxWallTimeMs: 1 },
    });
    if (isAnalysisIncomplete(budgeted.facts.analysis) || budgeted.exitCode === 2) {
      expect(budgeted.exitCode).not.toBe(0);
    }

    const federation = await analyzeFederation(["/tmp/mfdoctor-does-not-exist-project.json"], {
      requireComplete: true,
      formats: [],
    });
    expect(federation.exitCode).not.toBe(0);
  });
});
