/**
 * Error classes and codes shared by the CLI and the analysis modules. Kept free
 * of runtime imports so the CLI can classify failures without loading them.
 */
import type { AnalysisBudgetReport } from "./analysis-budgets.js";

export type EvidenceDocumentKind = "project-facts" | "doctor-report" | "evidence-graph";
export type EvidenceReaderFailureCode =
  | "malformed-json"
  | "not-found"
  | "permission-denied"
  | "read-failed"
  | "wrong-document-kind"
  | "schema-invalid"
  | "unsupported-version"
  | "integrity-invalid"
  | "budget-exceeded";

export interface EvidenceReaderErrorDetails {
  fileLabel?: string;
  detectedDocumentKind: EvidenceDocumentKind | "unknown";
  sourceVersion?: number | string;
  failureCode: EvidenceReaderFailureCode;
  pointer: string;
  report?: AnalysisBudgetReport;
}

export class EvidenceReaderError extends Error {
  readonly details: EvidenceReaderErrorDetails;
  readonly fileLabel: string | undefined;
  readonly detectedDocumentKind: EvidenceDocumentKind | "unknown";
  readonly sourceVersion: number | string | undefined;
  readonly failureCode: EvidenceReaderFailureCode;
  readonly pointer: string;
  readonly report: AnalysisBudgetReport | undefined;

  constructor(details: EvidenceReaderErrorDetails, message: string) {
    super(message);
    this.name = "EvidenceReaderError";
    this.details = details;
    this.fileLabel = details.fileLabel;
    this.detectedDocumentKind = details.detectedDocumentKind;
    this.sourceVersion = details.sourceVersion;
    this.failureCode = details.failureCode;
    this.pointer = details.pointer;
    this.report = details.report;
  }
}

export class ProbeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ProbeError";
  }
}

type RuntimeTraceFailureCode =
  | "malformed-json"
  | "not-found"
  | "permission-denied"
  | "read-failed"
  | "oversized-input"
  | "wrong-document-kind"
  | "unsupported-version"
  | "invalid-field"
  | "unsupported-shape";

interface RuntimeTraceErrorDetails {
  fileLabel?: string;
  failureCode: RuntimeTraceFailureCode;
  pointer: string;
}

export class RuntimeTraceError extends Error {
  readonly details: RuntimeTraceErrorDetails;
  readonly fileLabel: string | undefined;
  readonly failureCode: RuntimeTraceFailureCode;
  readonly pointer: string;

  constructor(message: string, details?: Partial<RuntimeTraceErrorDetails>) {
    super(message);
    this.name = "RuntimeTraceError";
    const pointer =
      details?.pointer ?? message.match(/\/(?:[A-Za-z0-9_~-]+(?:\/[A-Za-z0-9_~-]+)*)?/)?.[0] ?? "/";
    const failureCode =
      details?.failureCode ??
      (message.includes("Wrong runtime trace document kind")
        ? "wrong-document-kind"
        : message.includes("schema version") || message.includes("source contract")
          ? "unsupported-version"
          : message.includes("shape") || message.includes("must be an object")
            ? "unsupported-shape"
            : "invalid-field");
    this.details = {
      ...(details?.fileLabel ? { fileLabel: details.fileLabel } : {}),
      failureCode,
      pointer,
    };
    this.fileLabel = details?.fileLabel;
    this.failureCode = failureCode;
    this.pointer = pointer;
  }
}
