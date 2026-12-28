import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { validateRuntimeCaptureEnvelope } from "../../src/runtime-capture-contract.js";
import {
  captureRuntimeBrowserExport,
  importRuntimeCaptureFallback,
  importRuntimeCaptureNetworkFallback,
} from "../../src/runtime-capture-transports.js";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "../..");

function source(relativePath: string): string {
  return readFileSync(join(repoRoot, relativePath), "utf8");
}

describe("runtime capture file-import vs unused transports", () => {
  it("isolates unused transports with tests and does not inject an in-browser doctor", async () => {
    const transports = source("src/runtime-capture-transports.ts");
    expect(transports).not.toMatch(/evaluate\(|page\.evaluate|addScriptTag|injectScript/);
    expect(typeof captureRuntimeBrowserExport).toBe("function");
    expect(typeof importRuntimeCaptureFallback).toBe("function");
    expect(typeof importRuntimeCaptureNetworkFallback).toBe("function");

    const fallback = importRuntimeCaptureFallback(
      {
        runtimeVersion: "2.5.0",
        moduleInfo: { totalCount: 0, entries: [] },
        instances: [],
      },
      { captureId: "split-fallback" },
    );
    validateRuntimeCaptureEnvelope(fallback);
    expect(fallback.transport).toBe("browser-debug");

    const network = importRuntimeCaptureNetworkFallback(
      { errors: [{ code: "RUNTIME-007", message: "remote entry failed" }] },
      { captureId: "split-network" },
    );
    validateRuntimeCaptureEnvelope(network);
    expect(network.errors).toHaveLength(1);
  });
});
