import { createHash } from "node:crypto";
import path from "node:path";
import type { DoctorFinding, SourceLocation } from "./types.js";

const SECRET_KEY = /token|cookie|authorization|password|secret|api[-_]?key/i;
/** Bounded quantifiers keep credential scrubbing linear on untrusted strings. */
const CREDENTIAL_URL = /([a-z][a-z0-9+.-]{0,32}:\/\/)([^/\s:@]{1,256}):([^/\s@]{1,256})@/gi;
const SECRET_QUERY =
  /([?&](?:token|authorization|password|secret|api[-_]?key|signature|sig)=)[^&#\s]{0,2048}/gi;
/** Free-text bearer credentials. Requires a token-shaped value so prose stays intact. */
const BEARER_TOKEN = /\bBearer\s+[A-Za-z0-9._~+/=-]{16,2048}/gi;

export function normalizePath(value: string): string {
  return value.replaceAll("\\", "/").replace(/^\.\/+/, "");
}

/** Compare strings by their UTF-16 code units, independently of the host locale. */
export function compareCodePoint(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

/** Escape one JSON Pointer segment (`~` → `~0`, `/` → `~1`). */
export function escapeJsonPointerSegment(segment: string): string {
  return segment.replaceAll("~", "~0").replaceAll("/", "~1");
}

export function callPublicConfig<T>(fn: (() => T) | undefined): T | undefined {
  if (typeof fn !== "function") return undefined;
  try {
    return fn();
  } catch {
    // Bundler config getters are user code. A throw means the value was not observed.
    return undefined;
  }
}

export function relativePath(root: string, value: string): string {
  const result = normalizePath(path.relative(root, value));
  return result.startsWith("../") ? "[external]/" + path.basename(value) : result || ".";
}

function stableValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stableValue);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .sort(([a], [b]) => compareCodePoint(a, b))
        .map(([key, item]) => [key, stableValue(item)]),
    );
  }
  return value;
}

export function stableStringify(value: unknown, space?: number): string {
  return JSON.stringify(stableValue(value), null, space);
}

/**
 * Project-facts maps whose keys are package names, expose paths, remote aliases,
 * or file paths. A key such as `js-cookie` there names a thing, not a secret.
 */
const NAME_KEYED_FACTS = new Set([
  "assetSizes",
  "declared",
  "deepImportFiles",
  "exposeObjects",
  "exposes",
  "installed",
  "remotes",
  "resolveAliases",
  "shared",
]);

/** Matches `root` only as a whole path, never inside a URL or a longer directory name. */
function rootPattern(root: string): RegExp | undefined {
  const trimmed = root.replace(/[\\/]+$/, "");
  if (!trimmed || /^[A-Za-z]:$/.test(trimmed)) return undefined;
  const escaped = trimmed.replace(/[\\^$.*+?()[\]{}|/]/g, "\\$&");
  return new RegExp(
    `(?<![\\p{L}\\p{N}_.~%\\-\\]]|:\\/)${escaped}(?![\\p{L}\\p{N}_-]|\\.[\\p{L}\\p{N}_])`,
    "gu",
  );
}

let cachedRoot: { root: string; pattern: RegExp | undefined } | undefined;

function stripRoot(value: string, root: string): string {
  if (!value.includes(root)) return value;
  if (cachedRoot?.root !== root) cachedRoot = { root, pattern: rootPattern(root) };
  return cachedRoot.pattern ? value.replace(cachedRoot.pattern, ".") : value;
}

export function redact(value: unknown, root?: string, key = ""): unknown {
  return redactValue(value, root, key, false);
}

/** Redact project facts while keeping package, expose, and remote names readable. */
export function redactFacts<T>(facts: T, root?: string): T {
  return redactValue(facts, root, "", true) as T;
}

function redactValue(
  value: unknown,
  root: string | undefined,
  key: string,
  facts: boolean,
): unknown {
  if (SECRET_KEY.test(key)) return "[REDACTED]";
  if (typeof value === "string") {
    let result = value
      .replace(CREDENTIAL_URL, "$1[REDACTED]@")
      .replace(SECRET_QUERY, "$1[REDACTED]")
      .replace(BEARER_TOKEN, "Bearer [REDACTED]");
    if (root) result = stripRoot(result, root);
    return result;
  }
  if (Array.isArray(value)) return value.map((item) => redactValue(item, root, "", facts));
  if (value && typeof value === "object") {
    const namedChildren = facts && NAME_KEYED_FACTS.has(key);
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([childKey, item]) => [
        childKey,
        redactValue(item, root, namedChildren ? "" : childKey, facts),
      ]),
    );
  }
  return value;
}

/** Strip credentials/query/fragment and collapse private path to origin + basename. */
export function redactRuntimeUrl(value: string): string {
  try {
    const url = new URL(value);
    url.username = "";
    url.password = "";
    url.search = "";
    url.hash = "";
    const parts = url.pathname.split("/").filter(Boolean);
    const basename = parts.at(-1);
    url.pathname = basename ? (parts.length > 1 ? `/.../${basename}` : `/${basename}`) : "/";
    return url.href;
  } catch {
    // Prefer URL parsing above; fall back without the credential regex on junk input.
    return value.replace(SECRET_QUERY, "$1[REDACTED]").replace(BEARER_TOKEN, "Bearer [REDACTED]");
  }
}

export function looksLikeUrl(value: string): boolean {
  if (value.length > 4096) return false;
  return /^[a-z][a-z0-9+.-]{0,32}:\/\//i.test(value);
}

export function fingerprint(input: {
  ruleId: string;
  project: string;
  federationInstanceId?: string;
  location?: SourceLocation;
  evidence: Record<string, unknown>;
}): string {
  return createHash("sha256")
    .update(
      stableStringify({
        ruleId: input.ruleId,
        project: input.project,
        ...(input.federationInstanceId ? { federationInstanceId: input.federationInstanceId } : {}),
        location: input.location,
        evidence: input.evidence,
      }),
    )
    .digest("hex");
}

export function sortFindings(findings: DoctorFinding[]): DoctorFinding[] {
  const rank = { error: 0, warning: 1, info: 2 };
  return [...new Map(findings.map((item) => [item.fingerprint, item])).values()].sort(
    (a, b) =>
      compareCodePoint(a.project, b.project) ||
      rank[a.severity] - rank[b.severity] ||
      compareCodePoint(a.ruleId, b.ruleId) ||
      compareCodePoint(a.location?.path ?? "", b.location?.path ?? "") ||
      compareCodePoint(a.fingerprint, b.fingerprint),
  );
}

export function deepFreeze<T>(value: T): Readonly<T> {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value as Record<string, unknown>)) deepFreeze(child);
  }
  return value;
}
